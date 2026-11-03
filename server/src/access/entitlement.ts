/** Server-owned online-time balance. Legacy dates remain purchase metadata, never the access authority. */
import type { AccessState, AccessStatus } from '../../../shared/api';
export interface AccessRow {
  readonly enabled: boolean;
  readonly activation_mode: 'first_login' | 'immediate';
  readonly activated_at: Date | null;
  readonly expires_at: Date | null;
  readonly pending_hours: number | null;
  readonly remaining_ms?: number;
  readonly usage_updated_at?: Date;
  readonly usage_lease_until?: Date | null;
  readonly role?: string;
  readonly usage_version?: number;
}
export function remainingMs(row: AccessRow, now: Date): number {
  if (row.remaining_ms === undefined) return Math.max(0, row.expires_at ? row.expires_at.getTime()-now.getTime() : (row.pending_hours??0)*3_600_000);
  const elapsed = row.enabled && row.role !== 'owner' && row.activated_at && row.usage_lease_until && row.usage_updated_at
    ? Math.max(0, Math.min(now.getTime(),row.usage_lease_until.getTime())-row.usage_updated_at.getTime()) : 0;
  return Math.max(0,row.remaining_ms-elapsed);
}
export function accessStatus(row: AccessRow, now: Date): AccessStatus {
  if (!row.enabled) return 'disabled';
  if (row.activated_at===null) return 'pending_activation';
  return remainingMs(row,now)>0 ? 'active' : 'expired';
}
export function accessState(row: AccessRow, now: Date): AccessState {
  const left=remainingMs(row,now);
  const counting=!!(row.enabled && row.activated_at && left>0 && row.usage_lease_until && row.usage_lease_until>now);
  return { status:accessStatus(row,now), activatedAt:row.activated_at?.toISOString()??null,
    expiresAt:counting ? new Date(now.getTime()+left).toISOString() : null,
    remainingMs:left, counting, countingUntil:counting ? row.usage_lease_until!.toISOString() : null,
    billingMode:'online', version:row.usage_version ?? 0, serverNow:now.toISOString() };
}
export function durationHours(kind: 'daily'|'weekly'|'custom', customHours:number|null):number {
  if(kind==='daily')return 24;
  if(kind==='weekly')return 168;
  if(customHours===null || !Number.isFinite(customHours)||customHours<=0)throw new Error('A custom duration needs a positive number of hours');
  return customHours;
}
/** Kept for historical purchase metadata. */
export function renewedExpiry(currentExpiresAt:Date|null,now:Date,hours:number):Date {
  return new Date(Math.max(currentExpiresAt?.getTime()??0,now.getTime())+Math.round(hours*3_600_000));
}
