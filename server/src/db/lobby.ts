/** Shared lobby queries. Every private operation takes the authenticated account and session. */
import type { GameKind } from '../../../shared/api';
import { LOBBY_GAMES, PLAY_LEASE_SECONDS, type LobbyEntry, type LobbyLease, type LobbyMine, type LobbyPlayer } from '../../../shared/lobby';
import { HttpError } from '../services/context';
import type { AccountRow, SessionRow } from './repo';
import { withTransaction, type Pool, type Queryable } from './pool';

const liveAccount = `a.enabled and (a.role = 'owner' or (a.activated_at is not null and a.remaining_ms > greatest(0, extract(epoch from (least(now(),coalesce(a.usage_lease_until,a.usage_updated_at))-a.usage_updated_at))*1000)))`;
const liveSession = `s.revoked_at is null and s.absolute_expires_at > now() and s.idle_expires_at > now()`;
// Both account grants AND current engine availability are required. Callers supply available engine IDs.
const granted = `exists(select 1 from app.account_engines ae where ae.account_id = a.id and ae.engine_id = any($2::text[])
  and ((e.game = 'triumph' and ae.engine_id in ('engine_a','engine_b','engine_c')) or (e.game = 'blitz' and ae.engine_id = 'engine_blitz')))`;
const freshEntry = `${liveAccount} and ${liveSession} and e.refreshed_at > now() - (${PLAY_LEASE_SECONDS} * interval '1 second') and ${granted}
  and exists(select 1 from app.presence p where p.session_id = e.session_id and p.tab_id = e.tab_id and p.last_heartbeat_at > now() - ($1::int * interval '1 second'))`;

export class LobbyRepo {
  constructor(readonly pool: Pool, readonly available: readonly string[], readonly staleSeconds: number) {}

  async ensureProfile(accountId: string): Promise<void> {
    await this.pool.query('insert into app.lobby_profiles(account_id) values ($1) on conflict do nothing', [accountId]);
  }

  async players(q: Queryable = this.pool): Promise<LobbyPlayer[]> {
    const online = await q.query<{ public_alias: string; last_seen: Date }>(
      `select lp.public_alias, max(p.last_heartbeat_at) as last_seen from app.presence p
       join app.sessions s on s.id = p.session_id join app.accounts a on a.id = p.account_id
       join app.lobby_profiles lp on lp.account_id = a.id
       where ${liveAccount} and ${liveSession} and p.last_heartbeat_at > now() - ($1::int * interval '1 second')
       group by lp.public_alias order by lp.public_alias`, [this.staleSeconds]);
    const active = await q.query<{ public_alias: string; game: GameKind; denomination: number }>(
      `select lp.public_alias, e.game, e.denomination from app.lobby_entries e
       join app.accounts a on a.id = e.account_id join app.sessions s on s.id = e.session_id
       join app.lobby_profiles lp on lp.account_id = a.id where ${freshEntry} order by e.game`, [this.staleSeconds, this.available]);
    return online.rows.map(p => ({ alias: p.public_alias, lastSeenAt: p.last_seen.toISOString(), games: active.rows.filter(e => e.public_alias === p.public_alias).map(e => ({ game: e.game, denomination: e.denomination })) }));
  }

  async mine(accountId: string, q: Queryable = this.pool): Promise<LobbyMine> {
    const profile = (await q.query<{ public_alias: string; revision: number }>('select public_alias, revision from app.lobby_profiles where account_id = $1', [accountId])).rows[0]!;
    const rows = await q.query<LobbyEntry>(`select e.game, e.denomination from app.lobby_entries e
      join app.accounts a on a.id = e.account_id join app.sessions s on s.id = e.session_id
      where ${freshEntry} and e.account_id = $3 order by e.game`, [this.staleSeconds, this.available, accountId]);
    const grants = (await q.query<{ engine_id: string }>('select engine_id from app.account_engines where account_id = $1', [accountId])).rows.map(r => r.engine_id);
    return { alias: profile.public_alias, revision: profile.revision, entries: rows.rows,
      games: LOBBY_GAMES.filter(g => g.engines.some(e => this.available.includes(e) && grants.includes(e))).map(g => g.id) };
  }

  async rename(accountId: string, alias: string, revision: number): Promise<void> {
    await this.ensureProfile(accountId);
    try {
      const r = await this.pool.query(`update app.lobby_profiles set public_alias = $2, revision = revision + 1
        where account_id = $1 and revision = $3`, [accountId, alias, revision]);
      if (!r.rowCount) throw new HttpError(409, 'CONFLICT', 'Your profile changed in another tab. Try again.');
    } catch (error) {
      if ((error as {code?: string}).code === '23505') throw new HttpError(409, 'CONFLICT', 'That public nickname is already in use.');
      throw error;
    }
  }

  async change(a: AccountRow, s: SessionRow, input: { revision: number; game: GameKind | null; denomination?: number; tabId?: string; allowOverlap?: boolean }): Promise<{ lease?: LobbyLease; conflicts: string[] }> {
    await this.ensureProfile(a.id);
    return withTransaction(this.pool, async c => {
      const profile = (await c.query<{ revision: number; public_alias: string }>('select revision, public_alias from app.lobby_profiles where account_id = $1 for update', [a.id])).rows[0]!;
      if (input.revision !== profile.revision) throw new HttpError(409, 'CONFLICT', 'Your playing status changed in another tab. Refresh and try again.');
      // Recheck inside the transaction; request middleware may have read an older account/session.
      const valid = await c.query(`select a.id from app.accounts a join app.sessions s on s.account_id = a.id
        where a.id = $1 and s.id = $2 and ${liveAccount} and ${liveSession} for share of a, s`, [a.id, s.id]);
      if (!valid.rowCount) throw new HttpError(403, 'FORBIDDEN', 'Active account and session required');
      let lease: LobbyLease | undefined;
      let conflicts: string[] = [];
      if (input.denomination !== undefined && input.game && input.tabId) {
        const allowed = (await this.mine(a.id, c)).games.includes(input.game);
        if (!allowed) throw new HttpError(403, 'ENGINE_FORBIDDEN', 'This game is not available on your account');
        conflicts = (await this.players(c)).filter(p => p.alias !== profile.public_alias && p.games.some(e => e.game === input.game && e.denomination === input.denomination)).map(p => p.alias);
        if (conflicts.length && !input.allowOverlap) throw new HttpError(409, 'CONFLICT', 'Another player is using this game and denomination. Choose another or continue anyway.', { conflicts });
        const row = (await c.query<{ lease_token: string }>(`insert into app.lobby_entries(account_id, game, denomination, session_id, tab_id)
          values ($1,$2,$3,$4,$5) on conflict (account_id, game) do update set denomination = excluded.denomination,
          session_id = excluded.session_id, tab_id = excluded.tab_id, lease_token = gen_random_uuid(), refreshed_at = now() returning lease_token`,
          [a.id, input.game, input.denomination, s.id, input.tabId])).rows[0]!;
        // Starting play makes this tab connected immediately, without racing the next normal heartbeat.
        await c.query(`insert into app.presence(session_id,tab_id,account_id,visible,view) values ($1,$2,$3,true,'game')
          on conflict(session_id,tab_id) do update set last_heartbeat_at = now()`, [s.id, input.tabId, a.id]);
        lease = { game: input.game, denomination: input.denomination, token: row.lease_token };
      } else {
        await c.query('delete from app.lobby_entries where account_id = $1 and ($2::text is null or game = $2)', [a.id, input.game]);
      }
      await c.query('update app.lobby_profiles set revision = revision + 1 where account_id = $1', [a.id]);
      return { lease, conflicts };
    });
  }

  async renew(accountId: string, sessionId: string, tabId: string, leases: readonly { game: GameKind; token: string }[]): Promise<GameKind[]> {
    // Renew existing, still-fresh leases only. Tokens rotate on every edit; stop/delete is never an upsert.
    const r = await this.pool.query<{ game: GameKind }>(`update app.lobby_entries e set refreshed_at = now()
      from app.accounts a, app.sessions s, jsonb_to_recordset($6::jsonb) as l(game text, token uuid)
      where e.account_id = $3 and a.id = e.account_id and s.id = e.session_id and e.session_id = $4 and e.tab_id = $5
      and e.game = l.game and e.lease_token = l.token and ${freshEntry} returning e.game`,
      [this.staleSeconds, this.available, accountId, sessionId, tabId, JSON.stringify(leases)]);
    return r.rows.map(row => row.game);
  }
}
