/** Retention jobs: raw login / session IPs are nulled after the configured days; stale presence and dead sessions are pruned. */
import type { ServerContext } from './services/context';

export async function runCleanup(ctx: ServerContext): Promise<{ ipsRedacted: number; presenceDeleted: number; sessionsDeleted: number }> {
  const retention = (await ctx.repo.getConfig<{ login_ip_days?: number; presence_rows_days?: number }>('retention')) ?? {};
  const days = retention.login_ip_days ?? ctx.config.LOGIN_IP_RETENTION_DAYS;
  const ipsRedacted = (await ctx.repo.redactOldLoginIps(days)) + (await ctx.repo.redactOldSessionIps(days));
  const presenceDeleted = await ctx.repo.deleteStalePresence(retention.presence_rows_days ?? 7);
  const sessionsDeleted = await ctx.repo.deleteDeadSessions(days);
  if (ipsRedacted || presenceDeleted || sessionsDeleted) ctx.log.info('cleanup', { ipsRedacted, presenceDeleted, sessionsDeleted, retentionDays: days });
  return { ipsRedacted, presenceDeleted, sessionsDeleted };
}

export function scheduleCleanup(ctx: ServerContext, everyMs = 60 * 60_000): () => void {
  const timer = setInterval(() => void runCleanup(ctx).catch((e: unknown) => ctx.log.warn('cleanup failed', { message: String(e) })), everyMs);
  timer.unref();
  void runCleanup(ctx).catch((e: unknown) => ctx.log.warn('cleanup failed', { message: String(e) }));
  return () => clearInterval(timer);
}
