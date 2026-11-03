/** Server clock, one row lock per account, and the union of live connections: never charge per tab. */
import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import type { AccountRow } from './repo';
import { withTransaction, type Pool } from './pool';
import { accessStatus, remainingMs } from '../access/entitlement';
import { HttpError } from '../services/context';

export const USAGE_LEASE_MS = 45_000;
export const USAGE_TICK_MS = 10_000;
export const MAX_BALANCE_MS = 315_360_000_000;
function row(r: Record<string, unknown>): AccountRow {
  return { ...r, pending_hours: r['pending_hours'] === null ? null : Number(r['pending_hours']), remaining_ms: Number(r['remaining_ms']) } as unknown as AccountRow;
}

export class UsageRepo {
  constructor(private readonly pool: Pool, private readonly clock?: () => Date) {}

  /** Clock read AFTER the lock: concurrent transactions cannot settle an account backwards in time. */
  async locked<T>(id: string, fn: (c: pg.PoolClient, account: AccountRow, now: Date) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, async c => {
      const result = await c.query('select * from app.accounts where id=$1 for update', [id]);
      if (!result.rows[0]) throw new HttpError(404, 'NOT_FOUND', 'No such account');
      const now = this.clock?.() ?? (await c.query<{ now: Date }>('select clock_timestamp() as now')).rows[0]!.now;
      const account = row(result.rows[0] as Record<string, unknown>);
      const left = remainingMs(account, now);
      await c.query('update app.accounts set remaining_ms=$2, usage_updated_at=$3, usage_version=usage_version+1 where id=$1', [id, left, now]);
      return fn(c, { ...account, remaining_ms: left, usage_updated_at: now, usage_version: account.usage_version+1 }, now);
    });
  }

  async refreshLease(c: pg.PoolClient, accountId: string): Promise<void> {
    await c.query(`update app.accounts set usage_lease_until=(
      select max(least(u.lease_until,s.absolute_expires_at,s.idle_expires_at)) from app.usage_connections u
      join app.sessions s on s.id=u.session_id and s.account_id=u.account_id
      where u.account_id=$1 and s.revoked_at is null) where id=$1`, [accountId]);
  }

  async open(accountId: string, sessionId: string, tabId: string): Promise<string> {
    const id = randomUUID();
    await this.locked(accountId, async (c, account, now) => {
      if (account.role !== 'owner' && accessStatus(account, now) !== 'active') throw new HttpError(403, 'ACCESS_EXPIRED', 'No hours remaining');
      const live = await c.query('select 1 from app.sessions where id=$1 and account_id=$2 and revoked_at is null and absolute_expires_at>$3 and idle_expires_at>$3', [sessionId, accountId, now]);
      if (!live.rows.length || !account.enabled) throw new HttpError(401, 'SESSION_REVOKED', 'Sign in again');
      await c.query('delete from app.usage_connections where account_id=$1 and (lease_until<$2 or (session_id=$3 and tab_id=$4))', [accountId, now, sessionId, tabId]);
      await c.query('insert into app.usage_connections(id,account_id,session_id,tab_id,lease_until) values($1,$2,$3,$4,$5)', [id, accountId, sessionId, tabId, new Date(now.getTime()+USAGE_LEASE_MS)]);
      await this.refreshLease(c, accountId);
    });
    return id;
  }

  async tick(accountId: string, connectionId: string): Promise<AccountRow | null> {
    return this.locked(accountId, async (c, account, now) => {
      const status = accessStatus(account, now);
      const r = await c.query(`update app.usage_connections u set lease_until=$3 from app.sessions s
        where u.id=$2 and u.account_id=$1 and s.id=u.session_id and s.revoked_at is null
        and s.absolute_expires_at>$4 and s.idle_expires_at>$4 and $5::boolean returning u.id`,
      [accountId, connectionId, new Date(now.getTime()+USAGE_LEASE_MS), now, account.enabled && (account.role === 'owner' || status === 'active')]);
      if (!r.rowCount) await c.query('delete from app.usage_connections where id=$1 and account_id=$2', [connectionId, accountId]);
      await this.refreshLease(c, accountId);
      const latest = row((await c.query('select * from app.accounts where id=$1', [accountId])).rows[0]);
      return r.rowCount ? latest : null;
    });
  }

  async close(accountId: string, connectionId: string): Promise<void> {
    try {
      await this.locked(accountId, async c => {
        await c.query('delete from app.usage_connections where id=$1 and account_id=$2', [connectionId, accountId]);
        await this.refreshLease(c, accountId);
      });
    } catch (e) { if (!(e instanceof HttpError && e.status === 404)) throw e; }
  }

  async adjust(accountId: string, deltaHours: number, key: string, actorId: string): Promise<{ account: AccountRow; applied: boolean }> {
    const delta = Math.round(deltaHours * 3_600_000);
    if (!Number.isSafeInteger(delta) || delta === 0 || Math.abs(delta)>MAX_BALANCE_MS) throw new HttpError(400, 'INVALID_REQUEST', 'Enter a valid number of hours');
    return this.locked(accountId, async (c, account) => {
      if (account.role === 'owner') throw new HttpError(400, 'INVALID_REQUEST', 'Owner access is unlimited');
      // Serializes both same-account retries and keys used concurrently for different accounts.
      await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [key]);
      const receipt = (await c.query('select account_id,requested_ms from app.hour_adjustments where idempotency_key=$1', [key])).rows[0];
      if (receipt) {
        if (receipt.account_id!==accountId || Number(receipt.requested_ms)!==delta) throw new HttpError(409, 'CONFLICT', 'This adjustment key was already used for a different change');
        return { account, applied: false };
      }
      const next = Math.max(0, account.remaining_ms+delta);
      if (next>MAX_BALANCE_MS) throw new HttpError(400, 'INVALID_REQUEST', 'The hour balance is too large');
      const updated = row((await c.query(`update app.accounts set remaining_ms=$2,
        pending_hours=case when activated_at is null then ($2::double precision/3600000)::numeric else null end,
        updated_at=clock_timestamp() where id=$1 returning *`, [accountId, next])).rows[0]);
      await c.query('insert into app.hour_adjustments(idempotency_key,account_id,requested_ms,previous_ms,new_ms,actor_id) values($1,$2,$3,$4,$5,$6)', [key, accountId, delta, account.remaining_ms, next, actorId]);
      await c.query(`insert into app.audit_log(actor_id,action,target_id,details) values($1,'account.hours',$2,$3::jsonb)`, [actorId, accountId, JSON.stringify({ deltaHours, previousMs:account.remaining_ms, remainingMs:next, idempotencyKey:key })]);
      return { account:updated, applied:true };
    });
  }
}
