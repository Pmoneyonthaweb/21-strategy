/**
 * ALL DATABASE ACCESS. Every query is parameterised, and every query that touches customer data takes the owning
 * account id as a parameter: the server credential bypasses Row Level Security, so ownership is enforced HERE,
 * in every statement, not by the database.
 */
import type pg from 'pg';
import type { EngineId, GameKind } from '../../../shared/api';
import { withTransaction, type Pool, type Queryable } from './pool';
import { UsageRepo } from './usage';
import { HttpError } from '../services/context';
import { renewedExpiry } from '../access/entitlement';

export type Role = 'customer' | 'owner';
export type DurationKind = 'daily' | 'weekly' | 'custom';
export type ActivationMode = 'first_login' | 'immediate';

export interface AccountRow {
  readonly id: string;
  readonly username: string;
  readonly identity_email: string;
  readonly role: Role;
  readonly enabled: boolean;
  readonly disabled_reason: string | null;
  readonly plan_preset: string;
  readonly duration_kind: DurationKind;
  readonly activation_mode: ActivationMode;
  readonly pending_hours: number | null;
  readonly activated_at: Date | null;
  readonly expires_at: Date | null;
  readonly remaining_ms: number;
  readonly usage_version: number;
  readonly usage_updated_at: Date;
  readonly usage_lease_until: Date | null;
  readonly max_sessions: number | null;
  readonly payment_ref: string | null;
  readonly note: string | null;
  readonly created_by: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

export interface SessionRow {
  readonly id: string;
  readonly account_id: string;
  readonly token_hash: string;
  readonly aal: 'aal1' | 'aal2';
  readonly created_at: Date;
  readonly last_seen_at: Date;
  readonly absolute_expires_at: Date;
  readonly idle_expires_at: Date;
  readonly revoked_at: Date | null;
  readonly revoked_reason: string | null;
  readonly ip: string | null;
  readonly user_agent: string | null;
  readonly device_label: string | null;
}

export interface LoginEventRow {
  readonly id: number;
  readonly account_id: string;
  readonly session_id: string | null;
  readonly at: Date;
  readonly ip: string | null;
  readonly ip_redacted_at: Date | null;
  readonly user_agent: string | null;
  readonly device_label: string | null;
  readonly region: string | null;
}

export interface PlanPresetRow {
  readonly id: string;
  readonly label: string;
  readonly engine_ids: string[];
  readonly sort_order: number;
}

export interface GameRow {
  readonly account_id: string;
  readonly game_id: string;
  readonly revision: number;
  readonly engine_id: string | null;
  readonly game_kind: string;
  readonly outcome: string;
  readonly source: string;
  readonly final_score: number;
  readonly cards_played: number;
  readonly started_at: Date | null;
  readonly ended_at: Date | null;
  readonly saved_at: Date;
  readonly record: unknown;
}

export type GameSummaryRow = Omit<GameRow, 'record'>;

export interface AuditRow {
  readonly id: number;
  readonly at: Date;
  readonly actor_id: string | null;
  readonly action: string;
  readonly target_id: string | null;
  readonly details: unknown;
}

export interface PresenceTab {
  readonly session_id: string;
  readonly tab_id: string;
  readonly account_id: string;
  readonly visible: boolean;
  readonly view: string;
  readonly last_heartbeat_at: Date;
}

export type PresenceStatus = 'connected_visible' | 'connected_background' | 'connection_lost' | 'logged_out';

export interface PresenceSummary {
  readonly accountId: string;
  readonly status: PresenceStatus;
  readonly lastSeenAt: Date | null;
  readonly tabs: number;
  readonly sessions: number;
  readonly views: readonly string[];
}

export interface CreateAccountInput {
  readonly id: string;
  readonly username: string;
  readonly identityEmail: string;
  readonly role: Role;
  readonly planPreset: string;
  readonly engineIds: readonly EngineId[];
  readonly durationKind: DurationKind;
  readonly hours: number;
  readonly activationMode: ActivationMode;
  readonly maxSessions: number | null;
  readonly paymentRef: string | null;
  readonly note: string | null;
  readonly createdBy: string | null;
}

export interface RenewInput {
  readonly idempotencyKey: string;
  readonly hours: number;
  readonly actorId: string | null;
  readonly reference: string | null;
  readonly note: string | null;
}

export interface RenewResult {
  readonly account: AccountRow;
  /** False when the idempotency key had been used before (nothing changed). */
  readonly applied: boolean;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function account(r: Record<string, unknown>): AccountRow {
  return { ...(r as unknown as AccountRow), pending_hours: num(r['pending_hours']), remaining_ms: Number(r['remaining_ms']) };
}

const ACCOUNT_COLS = 'id, username, identity_email, role, enabled, disabled_reason, plan_preset, duration_kind, activation_mode, pending_hours, activated_at, expires_at, remaining_ms, usage_updated_at, usage_lease_until, usage_version, max_sessions, payment_ref, note, created_by, created_at, updated_at';

export class Repo {
  constructor(readonly pool: Pool) {}

  async now(): Promise<Date> {
    return (await this.pool.query<{ now: Date }>('select now() as now')).rows[0]!.now;
  }

  // ---- accounts ---------------------------------------------------------------------------------

  async createAccount(input: CreateAccountInput): Promise<AccountRow> {
    return withTransaction(this.pool, async (c) => {
      const immediate = input.activationMode === 'immediate';
      const res = await c.query(
        `insert into app.accounts (id, username, identity_email, role, plan_preset, duration_kind, activation_mode, pending_hours, activated_at, expires_at, remaining_ms, max_sessions, payment_ref, note, created_by)
         values ($1, $2, $13, $3, $4, $5, $6,
                 case when $7::boolean then null else $8::numeric end,
                 case when $7::boolean then now() else null end,
                 case when $7::boolean then now() + ($8::numeric * interval '1 hour') else null end,
                 round($8::numeric * 3600000), $9, $10, $11, $12)
         returning ${ACCOUNT_COLS}`,
        [input.id, input.username, input.role, input.planPreset, input.durationKind, input.activationMode, immediate, input.hours, input.maxSessions, input.paymentRef, input.note, input.createdBy, input.identityEmail],
      );
      const row = account(res.rows[0] as Record<string, unknown>);
      for (const e of input.engineIds) await c.query('insert into app.account_engines (account_id, engine_id, granted_by) values ($1, $2, $3) on conflict do nothing', [row.id, e, input.createdBy]);
      if (immediate) {
        await c.query(`insert into app.renewals (account_id, idempotency_key, kind, hours, previous_expires_at, new_expires_at, actor_id, note) values ($1, $2, 'activation', $3, null, $4, $5, 'activated immediately at creation')`, [
          row.id,
          `create:${row.id}`,
          input.hours,
          row.expires_at,
          input.createdBy,
        ]);
      }
      return row;
    });
  }

  async getAccount(id: string, q: Queryable = this.pool): Promise<AccountRow | null> {
    const r = await q.query(`select ${ACCOUNT_COLS} from app.accounts where id = $1`, [id]);
    return r.rows[0] ? account(r.rows[0] as Record<string, unknown>) : null;
  }

  async getAccountByUsername(username: string): Promise<AccountRow | null> {
    const r = await this.pool.query(`select ${ACCOUNT_COLS} from app.accounts where username = $1`, [username.toLowerCase()]);
    return r.rows[0] ? account(r.rows[0] as Record<string, unknown>) : null;
  }

  async getAccountByIdentityEmail(identityEmail: string): Promise<AccountRow | null> {
    const r = await this.pool.query(`select ${ACCOUNT_COLS} from app.accounts where lower(identity_email) = $1`, [identityEmail.toLowerCase()]);
    return r.rows[0] ? account(r.rows[0] as Record<string, unknown>) : null;
  }

  async listAccounts(filter: { q?: string; plan?: string; role?: Role } = {}, limit = 500): Promise<AccountRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.q) {
      params.push(`%${filter.q.toLowerCase()}%`);
      where.push(`(username like $${params.length} or coalesce(note, '') ilike $${params.length} or coalesce(payment_ref, '') ilike $${params.length})`);
    }
    if (filter.plan) {
      params.push(filter.plan);
      where.push(`plan_preset = $${params.length}`);
    }
    if (filter.role) {
      params.push(filter.role);
      where.push(`role = $${params.length}`);
    }
    params.push(limit);
    const r = await this.pool.query(`select ${ACCOUNT_COLS} from app.accounts ${where.length ? `where ${where.join(' and ')}` : ''} order by created_at desc limit $${params.length}`, params);
    return r.rows.map((x) => account(x as Record<string, unknown>));
  }

  async countAccounts(): Promise<number> {
    return Number((await this.pool.query<{ n: string }>('select count(*)::text as n from app.accounts')).rows[0]!.n);
  }

  async countOwners(): Promise<number> {
    return Number((await this.pool.query<{ n: string }>(`select count(*)::text as n from app.accounts where role = 'owner'`)).rows[0]!.n);
  }

  async updateAccount(id: string, patch: { username?: string; enabled?: boolean; disabledReason?: string | null; note?: string | null; paymentRef?: string | null; maxSessions?: number | null; planPreset?: string; durationKind?: DurationKind; activationMode?: ActivationMode }): Promise<AccountRow | null> {
    const sets: string[] = ['updated_at = now()'];
    const params: unknown[] = [id];
    const add = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if (patch.username !== undefined) add('username', patch.username);
    if (patch.enabled !== undefined) add('enabled', patch.enabled);
    if (patch.disabledReason !== undefined) add('disabled_reason', patch.disabledReason);
    if (patch.note !== undefined) add('note', patch.note);
    if (patch.paymentRef !== undefined) add('payment_ref', patch.paymentRef);
    if (patch.maxSessions !== undefined) add('max_sessions', patch.maxSessions);
    if (patch.planPreset !== undefined) add('plan_preset', patch.planPreset);
    if (patch.durationKind !== undefined) add('duration_kind', patch.durationKind);
    if (patch.activationMode !== undefined) add('activation_mode', patch.activationMode);
    return new UsageRepo(this.pool).locked(id, async (c) => {
      if (patch.enabled === false) {
        await c.query('delete from app.usage_connections where account_id=$1', [id]);
        sets.push('usage_lease_until = null');
      }
      const r = await c.query(`update app.accounts set ${sets.join(', ')} where id = $1 returning ${ACCOUNT_COLS}`, params);
      return r.rows[0] ? account(r.rows[0] as Record<string, unknown>) : null;
    });
  }

  async deleteAccount(id: string): Promise<void> {
    await this.pool.query('delete from app.accounts where id = $1', [id]);
  }

  async getEngines(accountId: string, q: Queryable = this.pool): Promise<EngineId[]> {
    const r = await q.query<{ engine_id: EngineId }>('select engine_id from app.account_engines where account_id = $1 order by engine_id', [accountId]);
    return r.rows.map((x) => x.engine_id);
  }

  async getEnginesForMany(accountIds: readonly string[]): Promise<Map<string, EngineId[]>> {
    const out = new Map<string, EngineId[]>();
    if (accountIds.length === 0) return out;
    const r = await this.pool.query<{ account_id: string; engine_id: EngineId }>('select account_id, engine_id from app.account_engines where account_id = any($1::uuid[]) order by engine_id', [accountIds]);
    for (const row of r.rows) out.set(row.account_id, [...(out.get(row.account_id) ?? []), row.engine_id]);
    return out;
  }

  async setEngines(accountId: string, engineIds: readonly EngineId[], actorId: string | null): Promise<void> {
    await withTransaction(this.pool, async (c) => {
      await c.query('delete from app.account_engines where account_id = $1 and not (engine_id = any($2::text[]))', [accountId, engineIds]);
      for (const e of engineIds) await c.query('insert into app.account_engines (account_id, engine_id, granted_by) values ($1, $2, $3) on conflict do nothing', [accountId, e, actorId]);
    });
  }

  // ---- plan presets -----------------------------------------------------------------------------

  async listPresets(): Promise<PlanPresetRow[]> {
    return (await this.pool.query<PlanPresetRow>('select id, label, engine_ids, sort_order from app.plan_presets order by sort_order, id')).rows;
  }

  async getPreset(id: string): Promise<PlanPresetRow | null> {
    return (await this.pool.query<PlanPresetRow>('select id, label, engine_ids, sort_order from app.plan_presets where id = $1', [id])).rows[0] ?? null;
  }

  async updatePreset(id: string, patch: { label?: string; engineIds?: readonly EngineId[] }): Promise<PlanPresetRow | null> {
    const r = await this.pool.query<PlanPresetRow>(
      'update app.plan_presets set label = coalesce($2, label), engine_ids = coalesce($3::text[], engine_ids), updated_at = now() where id = $1 returning id, label, engine_ids, sort_order',
      [id, patch.label ?? null, patch.engineIds ? [...patch.engineIds] : null],
    );
    return r.rows[0] ?? null;
  }

  // ---- subscription -------------------------------------------------------------------------------

  /**
   * First-login activation, atomic: the single UPDATE only matches a not-yet-activated account, so two simultaneous
   * logins cannot both start the clock. Returns the account either way.
   */
  async activateOnFirstLogin(id: string): Promise<{ account: AccountRow; activatedNow: boolean }> {
    return withTransaction(this.pool, async (c) => {
      const r = await c.query(
        `update app.accounts
            set activated_at = now(), expires_at = now() + (coalesce(pending_hours, 0) * interval '1 hour'), pending_hours = null, updated_at = now()
          where id = $1 and enabled and activation_mode = 'first_login' and activated_at is null
          returning ${ACCOUNT_COLS}`,
        [id],
      );
      if (r.rows[0]) {
        const row = account(r.rows[0] as Record<string, unknown>);
        await c.query(`insert into app.renewals (account_id, idempotency_key, kind, hours, previous_expires_at, new_expires_at, note) values ($1, $2, 'activation', extract(epoch from ($3::timestamptz - $4::timestamptz)) / 3600, null, $3, 'activated on first login')`, [
          id,
          `first-login:${id}`,
          row.expires_at,
          row.activated_at,
        ]);
        return { account: row, activatedNow: true };
      }
      const current = await this.getAccount(id, c);
      if (!current) throw new Error('account vanished');
      return { account: current, activatedNow: false };
    });
  }

  /**
   * Renewal: `hours` added to the later of the current expiry and now, under the account's row lock, with an
   * idempotency key so a retried request never adds the hours twice. A not-yet-activated (first-login) account
   * gets the hours added to its pending grant. Disabled accounts stay disabled.
   */
  async renew(id: string, input: RenewInput): Promise<RenewResult> {
    return new UsageRepo(this.pool).locked(id, async (c, acc, now) => {
      await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [input.idempotencyKey]);
      const existing = await c.query('select account_id,hours from app.renewals where idempotency_key = $1', [input.idempotencyKey]);
      if (existing.rows.length > 0) {
        if(existing.rows[0].account_id!==id || Number(existing.rows[0].hours)!==input.hours)throw new HttpError(409,'CONFLICT','Renewal key already used for a different change');
        const acc = await this.getAccount(id, c);
        if (!acc) throw new Error('no such account');
        return { account: acc, applied: false };
      }
      if(acc.remaining_ms+Math.round(input.hours*3600000)>315360000000)throw new HttpError(400,'INVALID_REQUEST','The hour balance is too large');
      let updated: AccountRow;
      if (acc.activated_at === null) {
        const r = await c.query(`update app.accounts set pending_hours = coalesce(pending_hours, 0) + $2::numeric, remaining_ms = remaining_ms + round($2::numeric * 3600000), updated_at = now() where id = $1 returning ${ACCOUNT_COLS}`, [id, input.hours]);
        updated = account(r.rows[0] as Record<string, unknown>);
      } else {
        const next = renewedExpiry(acc.expires_at, now, input.hours);
        const r = await c.query(`update app.accounts set expires_at = $2, remaining_ms = remaining_ms + $3, updated_at = now() where id = $1 returning ${ACCOUNT_COLS}`, [id, next, Math.round(input.hours * 3_600_000)]);
        updated = account(r.rows[0] as Record<string, unknown>);
      }
      await c.query(`insert into app.renewals (account_id, idempotency_key, kind, hours, previous_expires_at, new_expires_at, actor_id, reference, note) values ($1, $2, 'renewal', $3, $4, $5, $6, $7, $8)`, [
        id,
        input.idempotencyKey,
        input.hours,
        acc.expires_at,
        updated.expires_at,
        input.actorId,
        input.reference,
        input.note,
      ]);
      return { account: updated, applied: true };
    });
  }

  /** Set an explicit expiration timestamp (activating the account if needed). Idempotent per key. */
  async setExpiration(id: string, input: { idempotencyKey: string; expiresAt: Date; actorId: string | null; note: string | null }): Promise<RenewResult> {
    return new UsageRepo(this.pool).locked(id, async (c, acc) => {
      await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[input.idempotencyKey]);
      const existing = await c.query('select 1 from app.renewals where idempotency_key = $1', [input.idempotencyKey]);
      if (existing.rows.length > 0) {
        const acc = await this.getAccount(id, c);
        if (!acc) throw new Error('no such account');
        return { account: acc, applied: false };
      }
      const r = await c.query(`update app.accounts set activated_at = coalesce(activated_at, now()), expires_at = $2, remaining_ms = greatest(0, extract(epoch from ($2::timestamptz - clock_timestamp()))*1000), usage_updated_at=clock_timestamp(), pending_hours = null, updated_at = now() where id = $1 returning ${ACCOUNT_COLS}`, [id, input.expiresAt]);
      const updated = account(r.rows[0] as Record<string, unknown>);
      await c.query(`insert into app.renewals (account_id, idempotency_key, kind, hours, previous_expires_at, new_expires_at, actor_id, note) values ($1, $2, 'set_expiration', null, $3, $4, $5, $6)`, [
        id,
        input.idempotencyKey,
        acc.expires_at,
        updated.expires_at,
        input.actorId,
        input.note,
      ]);
      return { account: updated, applied: true };
    });
  }

  async listRenewals(accountId: string, limit = 50): Promise<Record<string, unknown>[]> {
    return (await this.pool.query('select id, kind, hours, previous_expires_at, new_expires_at, actor_id, reference, note, applied_at from app.renewals where account_id = $1 order by applied_at desc limit $2', [accountId, limit])).rows as Record<string, unknown>[];
  }

  // ---- sessions -----------------------------------------------------------------------------------

  async createSession(input: { accountId: string; tokenHash: string; aal: 'aal1' | 'aal2'; ip: string | null; userAgent: string | null; deviceLabel: string | null; absoluteHours: number; idleHours: number }): Promise<SessionRow> {
    const r = await this.pool.query<SessionRow>(
      `insert into app.sessions (account_id, token_hash, aal, ip, user_agent, device_label, absolute_expires_at, idle_expires_at)
       values ($1, $2, $3, $4::inet, $5, $6, now() + ($7::numeric * interval '1 hour'), now() + ($8::numeric * interval '1 hour'))
       returning *`,
      [input.accountId, input.tokenHash, input.aal, input.ip, input.userAgent, input.deviceLabel, input.absoluteHours, input.idleHours],
    );
    return r.rows[0]!;
  }

  /**
   * Open a session ATOMICALLY under the account's device limit: one transaction locks the account row, counts the
   * live sessions, revokes the oldest excess ones and inserts the new session. Two simultaneous logins therefore
   * serialise on the row lock and can never both slip under the limit. Nothing external happens inside the lock –
   * the password / MFA checks are done before. The limit is read from the locked row (the authoritative value).
   */
  async openSession(input: { id: string; accountId: string; tokenHash: string; aal: 'aal1' | 'aal2'; ip: string | null; userAgent: string | null; deviceLabel: string | null; absoluteHours: number; idleHours: number }): Promise<{ session: SessionRow; revoked: number }> {
    return new UsageRepo(this.pool).locked(input.accountId, async (c) => {
      const locked = await c.query<{ max_sessions: number | null }>('select max_sessions from app.accounts where id = $1 for update', [input.accountId]);
      if (!locked.rows[0]) throw new Error('no such account');
      const limit = locked.rows[0].max_sessions;
      let revoked = 0;
      if (limit !== null) {
        const live = await c.query<{ id: string }>('select id from app.sessions where account_id = $1 and revoked_at is null and absolute_expires_at > now() and idle_expires_at > now() order by created_at asc, id asc', [input.accountId]);
        const excess = live.rows.length - limit + 1;
        for (let i = 0; i < excess; i++) {
          const id = live.rows[i]!.id;
          await c.query(`update app.sessions set revoked_at = now(), revoked_reason = 'device limit' where id = $1 and revoked_at is null`, [id]);
          await c.query('delete from app.presence where session_id = $1', [id]);
          await c.query('delete from app.usage_connections where session_id = $1', [id]);
          revoked++;
        }
      }
      const r = await c.query<SessionRow>(
        `insert into app.sessions (id, account_id, token_hash, aal, ip, user_agent, device_label, absolute_expires_at, idle_expires_at)
         values ($1, $2, $3, $4, $5::inet, $6, $7, now() + ($8::numeric * interval '1 hour'), now() + ($9::numeric * interval '1 hour'))
         returning *`,
        [input.id, input.accountId, input.tokenHash, input.aal, input.ip, input.userAgent, input.deviceLabel, input.absoluteHours, input.idleHours],
      );
      await new UsageRepo(this.pool).refreshLease(c,input.accountId);
      return { session: r.rows[0]!, revoked };
    });
  }

  /** A session that is live right now (not revoked, inside both expiry windows), by id – or null. */
  async findLiveSession(id: string): Promise<SessionRow | null> {
    const r = await this.pool.query<SessionRow>('select * from app.sessions where id = $1 and revoked_at is null and absolute_expires_at > now() and idle_expires_at > now()', [id]);
    return r.rows[0] ?? null;
  }

  async findSession(id: string): Promise<SessionRow | null> {
    return (await this.pool.query<SessionRow>('select * from app.sessions where id = $1', [id])).rows[0] ?? null;
  }

  /** Sliding renewal: push the idle window forward (called at most once a minute per session by the middleware). */
  async touchSession(id: string, idleHours: number): Promise<void> {
    await this.pool.query('update app.sessions set last_seen_at = now(), idle_expires_at = now() + ($2::numeric * interval \'1 hour\') where id = $1 and revoked_at is null', [id, idleHours]);
  }

  async setSessionAal(id: string, aal: 'aal1' | 'aal2'): Promise<void> {
    await this.pool.query('update app.sessions set aal = $2 where id = $1', [id, aal]);
  }

  async revokeSession(id: string, reason: string): Promise<void> {
    const session = await this.findSession(id);
    if (!session) return;
    await new UsageRepo(this.pool).locked(session.account_id, async c => {
      await c.query('update app.sessions set revoked_at=clock_timestamp(), revoked_reason=$2 where id=$1 and revoked_at is null',[id,reason]);
      await c.query('delete from app.presence where session_id=$1',[id]);
      await c.query('delete from app.usage_connections where session_id=$1',[id]);
      await new UsageRepo(this.pool).refreshLease(c,session.account_id);
    });
  }
  async revokeAllSessions(accountId: string, reason: string, exceptId: string | null = null): Promise<number> {
    return new UsageRepo(this.pool).locked(accountId, async c => {
      const r=await c.query('update app.sessions set revoked_at=clock_timestamp(), revoked_reason=$2 where account_id=$1 and revoked_at is null and ($3::uuid is null or id<>$3::uuid)',[accountId,reason,exceptId]);
      await c.query('delete from app.presence where account_id=$1 and ($2::uuid is null or session_id<>$2::uuid)',[accountId,exceptId]);
      await c.query('delete from app.usage_connections where account_id=$1 and ($2::uuid is null or session_id<>$2::uuid)',[accountId,exceptId]);
      await new UsageRepo(this.pool).refreshLease(c,accountId);
      return r.rowCount??0;
    });
  }

  async listLiveSessions(accountId: string): Promise<SessionRow[]> {
    return (await this.pool.query<SessionRow>('select * from app.sessions where account_id = $1 and revoked_at is null and absolute_expires_at > now() and idle_expires_at > now() order by created_at asc', [accountId])).rows;
  }

  async listSessions(accountId: string, limit = 50): Promise<SessionRow[]> {
    return (await this.pool.query<SessionRow>('select * from app.sessions where account_id = $1 order by created_at desc limit $2', [accountId, limit])).rows;
  }

  // ---- presence -----------------------------------------------------------------------------------

  async heartbeat(input: { sessionId: string; tabId: string; accountId: string; visible: boolean; view: string }): Promise<void> {
    await this.pool.query(
      `insert into app.presence (session_id, tab_id, account_id, visible, view, last_heartbeat_at) values ($1, $2, $3, $4, $5, now())
       on conflict (session_id, tab_id) do update set visible = excluded.visible, view = excluded.view, last_heartbeat_at = now()`,
      [input.sessionId, input.tabId, input.accountId, input.visible, input.view],
    );
  }

  async removePresenceTab(sessionId: string, tabId: string): Promise<void> {
    await this.pool.query('delete from app.presence where session_id = $1 and tab_id = $2', [sessionId, tabId]);
  }

  async presenceTabs(accountIds: readonly string[] | null): Promise<PresenceTab[]> {
    const r =
      accountIds === null
        ? await this.pool.query<PresenceTab>('select p.* from app.presence p join app.sessions s on s.id = p.session_id where s.revoked_at is null and s.absolute_expires_at > now() and s.idle_expires_at > now()')
        : await this.pool.query<PresenceTab>('select p.* from app.presence p join app.sessions s on s.id = p.session_id where p.account_id = any($1::uuid[]) and s.revoked_at is null and s.absolute_expires_at > now() and s.idle_expires_at > now()', [accountIds]);
    return r.rows;
  }

  /** Per-account presence, aggregated over every live tab and session. */
  async presenceSummary(accountIds: readonly string[] | null, staleSeconds: number): Promise<Map<string, PresenceSummary>> {
    const now = await this.now();
    const tabs = await this.presenceTabs(accountIds);
    const liveSessions = await this.pool.query<{ account_id: string; n: string }>(
      accountIds === null
        ? 'select account_id, count(*)::text as n from app.sessions where revoked_at is null and absolute_expires_at > now() and idle_expires_at > now() group by account_id'
        : 'select account_id, count(*)::text as n from app.sessions where account_id = any($1::uuid[]) and revoked_at is null and absolute_expires_at > now() and idle_expires_at > now() group by account_id',
      accountIds === null ? [] : [accountIds],
    );
    const sessionsByAccount = new Map(liveSessions.rows.map((r) => [r.account_id, Number(r.n)]));
    const byAccount = new Map<string, PresenceTab[]>();
    for (const t of tabs) byAccount.set(t.account_id, [...(byAccount.get(t.account_id) ?? []), t]);
    const ids = accountIds ?? [...new Set([...byAccount.keys(), ...sessionsByAccount.keys()])];
    const out = new Map<string, PresenceSummary>();
    for (const id of ids) {
      const list = byAccount.get(id) ?? [];
      const fresh = list.filter((t) => now.getTime() - t.last_heartbeat_at.getTime() <= staleSeconds * 1000);
      const sessions = sessionsByAccount.get(id) ?? 0;
      const lastSeen = list.reduce<Date | null>((a, t) => (a === null || t.last_heartbeat_at > a ? t.last_heartbeat_at : a), null);
      let status: PresenceStatus;
      if (fresh.length > 0) status = fresh.some((t) => t.visible) ? 'connected_visible' : 'connected_background';
      else if (sessions > 0) status = 'connection_lost';
      else status = 'logged_out';
      out.set(id, { accountId: id, status, lastSeenAt: lastSeen, tabs: fresh.length, sessions, views: [...new Set(fresh.map((t) => t.view))] });
    }
    return out;
  }

  async lastSeen(accountIds: readonly string[]): Promise<Map<string, Date>> {
    if (accountIds.length === 0) return new Map();
    const r = await this.pool.query<{ account_id: string; at: Date }>('select account_id, max(last_heartbeat_at) as at from app.presence where account_id = any($1::uuid[]) group by account_id', [accountIds]);
    return new Map(r.rows.map((x) => [x.account_id, x.at]));
  }

  // ---- login events -------------------------------------------------------------------------------

  async recordLogin(input: { accountId: string; sessionId: string; ip: string | null; userAgent: string | null; deviceLabel: string | null; region: string | null }): Promise<void> {
    await this.pool.query('insert into app.login_events (account_id, session_id, ip, user_agent, device_label, region) values ($1, $2, $3::inet, $4, $5, $6)', [
      input.accountId,
      input.sessionId,
      input.ip,
      input.userAgent,
      input.deviceLabel,
      input.region,
    ]);
  }

  async listLoginEvents(accountId: string, limit = 50): Promise<LoginEventRow[]> {
    return (await this.pool.query<LoginEventRow>('select id, account_id, session_id, at, host(ip) as ip, ip_redacted_at, user_agent, device_label, region from app.login_events where account_id = $1 order by at desc limit $2', [accountId, limit])).rows;
  }

  async lastLogins(accountIds: readonly string[]): Promise<Map<string, LoginEventRow>> {
    if (accountIds.length === 0) return new Map();
    const r = await this.pool.query<LoginEventRow>(
      'select distinct on (account_id) id, account_id, session_id, at, host(ip) as ip, ip_redacted_at, user_agent, device_label, region from app.login_events where account_id = any($1::uuid[]) order by account_id, at desc',
      [accountIds],
    );
    return new Map(r.rows.map((x) => [x.account_id, x]));
  }

  // ---- retention / cleanup -------------------------------------------------------------------------

  /** Null every raw IP older than `days` (the login event itself is kept). Returns the number redacted. */
  async redactOldLoginIps(days: number): Promise<number> {
    const r = await this.pool.query('update app.login_events set ip = null, ip_redacted_at = now() where ip is not null and at < now() - ($1::numeric * interval \'1 day\')', [days]);
    return r.rowCount ?? 0;
  }

  async redactOldSessionIps(days: number): Promise<number> {
    const r = await this.pool.query('update app.sessions set ip = null where ip is not null and created_at < now() - ($1::numeric * interval \'1 day\')', [days]);
    return r.rowCount ?? 0;
  }

  async deleteStalePresence(days: number): Promise<number> {
    const r = await this.pool.query('delete from app.presence where last_heartbeat_at < now() - ($1::numeric * interval \'1 day\')', [days]);
    return r.rowCount ?? 0;
  }

  async deleteDeadSessions(days: number): Promise<number> {
    const r = await this.pool.query('delete from app.sessions where (revoked_at is not null or absolute_expires_at < now() or idle_expires_at < now()) and greatest(coalesce(revoked_at, created_at), idle_expires_at) < now() - ($1::numeric * interval \'1 day\')', [days]);
    return r.rowCount ?? 0;
  }

  // ---- games ------------------------------------------------------------------------------------

  /** Insert or replace the record, only if the revision is NEWER than what is stored. */
  async putGame(input: { accountId: string; gameId: string; revision: number; engineId: string | null; gameKind: GameKind; outcome: string; source: string; finalScore: number; cardsPlayed: number; startedAt: Date | null; endedAt: Date | null; record: unknown }): Promise<{ ok: true; revision: number; savedAt: Date } | { ok: false; storedRevision: number }> {
    const r = await this.pool.query<{ revision: number; saved_at: Date }>(
      `insert into app.games (account_id, game_id, revision, engine_id, game_kind, outcome, source, final_score, cards_played, started_at, ended_at, saved_at, record)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), $12::jsonb)
       on conflict (account_id, game_id) do update
         set revision = excluded.revision, engine_id = excluded.engine_id, game_kind = excluded.game_kind, outcome = excluded.outcome, source = excluded.source,
             final_score = excluded.final_score, cards_played = excluded.cards_played, started_at = excluded.started_at, ended_at = excluded.ended_at,
             saved_at = now(), record = excluded.record
         where app.games.revision < excluded.revision
       returning revision, saved_at`,
      [input.accountId, input.gameId, input.revision, input.engineId, input.gameKind, input.outcome, input.source, input.finalScore, input.cardsPlayed, input.startedAt, input.endedAt, JSON.stringify(input.record)],
    );
    if (r.rows[0]) return { ok: true, revision: r.rows[0].revision, savedAt: r.rows[0].saved_at };
    const stored = await this.pool.query<{ revision: number }>('select revision from app.games where account_id = $1 and game_id = $2', [input.accountId, input.gameId]);
    return { ok: false, storedRevision: stored.rows[0]?.revision ?? 0 };
  }

  async getGame(accountId: string, gameId: string): Promise<GameRow | null> {
    return (await this.pool.query<GameRow>('select * from app.games where account_id = $1 and game_id = $2', [accountId, gameId])).rows[0] ?? null;
  }

  async listGames(accountId: string, limit = 500): Promise<GameSummaryRow[]> {
    return (await this.pool.query<GameSummaryRow>('select account_id, game_id, revision, engine_id, game_kind, outcome, source, final_score, cards_played, started_at, ended_at, saved_at from app.games where account_id = $1 order by saved_at desc limit $2', [accountId, limit])).rows;
  }

  async listGameRecords(accountId: string, limit = 2000): Promise<GameRow[]> {
    return (await this.pool.query<GameRow>('select * from app.games where account_id = $1 order by saved_at desc limit $2', [accountId, limit])).rows;
  }

  /** The most recently saved unfinished game of a kind, for session restore. */
  async activeGame(accountId: string, gameKind: GameKind): Promise<GameRow | null> {
    return (await this.pool.query<GameRow>(`select * from app.games where account_id = $1 and game_kind = $2 and outcome = 'IN_PROGRESS' order by saved_at desc limit 1`, [accountId, gameKind])).rows[0] ?? null;
  }

  async deleteGame(accountId: string, gameId: string): Promise<boolean> {
    const r = await this.pool.query('delete from app.games where account_id = $1 and game_id = $2', [accountId, gameId]);
    return (r.rowCount ?? 0) > 0;
  }

  async countGames(accountIds: readonly string[]): Promise<Map<string, number>> {
    if (accountIds.length === 0) return new Map();
    const r = await this.pool.query<{ account_id: string; n: string }>('select account_id, count(*)::text as n from app.games where account_id = any($1::uuid[]) group by account_id', [accountIds]);
    return new Map(r.rows.map((x) => [x.account_id, Number(x.n)]));
  }

  // ---- audit + config ------------------------------------------------------------------------------

  async audit(actorId: string | null, action: string, targetId: string | null, details: Record<string, unknown> = {}): Promise<void> {
    await this.pool.query('insert into app.audit_log (actor_id, action, target_id, details) values ($1, $2, $3, $4::jsonb)', [actorId, action, targetId, JSON.stringify(details)]);
  }

  async listAudit(options: { targetId?: string; limit?: number } = {}): Promise<AuditRow[]> {
    const limit = options.limit ?? 200;
    if (options.targetId) return (await this.pool.query<AuditRow>('select * from app.audit_log where target_id = $1 order by at desc limit $2', [options.targetId, limit])).rows;
    return (await this.pool.query<AuditRow>('select * from app.audit_log order by at desc limit $1', [limit])).rows;
  }

  async getConfig<T = unknown>(key: string): Promise<T | null> {
    const r = await this.pool.query<{ value: T }>('select value from app.site_config where key = $1', [key]);
    return r.rows[0]?.value ?? null;
  }

  async allConfig(): Promise<Record<string, unknown>> {
    const r = await this.pool.query<{ key: string; value: unknown }>('select key, value from app.site_config');
    return Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
  }

  async setConfig(key: string, value: unknown): Promise<void> {
    await this.pool.query('insert into app.site_config (key, value, updated_at) values ($1, $2::jsonb, now()) on conflict (key) do update set value = excluded.value, updated_at = now()', [key, JSON.stringify(value)]);
  }
}

export type { pg };

