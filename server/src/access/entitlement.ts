/**
 * ACCESS RULES – pure functions over an account row and the (server) clock. Every protected request runs
 * through `accessStatus`; the countdown in the browser is a display of `expiresAt`, never the authorisation.
 */
import type { AccessState, AccessStatus } from '../../../shared/api';

export interface AccessRow {
  readonly enabled: boolean;
  readonly activation_mode: 'first_login' | 'immediate';
  readonly activated_at: Date | null;
  readonly expires_at: Date | null;
  readonly pending_hours: number | null;
}

export function accessStatus(row: AccessRow, now: Date): AccessStatus {
  if (!row.enabled) return 'disabled';
  if (row.activated_at === null || row.expires_at === null) return 'pending_activation';
  return row.expires_at.getTime() > now.getTime() ? 'active' : 'expired';
}

export function accessState(row: AccessRow, now: Date): AccessState {
  return {
    status: accessStatus(row, now),
    activatedAt: row.activated_at ? row.activated_at.toISOString() : null,
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    serverNow: now.toISOString(),
  };
}

/** Hours of a duration kind; custom durations carry their own hours. */
export function durationHours(kind: 'daily' | 'weekly' | 'custom', customHours: number | null): number {
  if (kind === 'daily') return 24;
  if (kind === 'weekly') return 168;
  if (customHours === null || !Number.isFinite(customHours) || customHours <= 0) throw new Error('A custom duration needs a positive number of hours');
  return customHours;
}

/** Renewal rule: purchased time is added to the LATER of the current expiration and now. */
export function renewedExpiry(currentExpiresAt: Date | null, now: Date, hours: number): Date {
  const base = currentExpiresAt && currentExpiresAt.getTime() > now.getTime() ? currentExpiresAt : now;
  return new Date(base.getTime() + Math.round(hours * 3_600_000));
}
