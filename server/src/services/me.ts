/** The `/api/me` document: what the signed-in person may do, and the site's public configuration. */
import type { EngineInfo, MeResponse, SiteInfo } from '../../../shared/api';
import { accessState } from '../access/entitlement';
import type { AccountRow, SessionRow } from '../db/repo';
import { engineRegistry } from '../engine/registry';
import type { ServerContext } from './context';

export async function siteInfo(ctx: ServerContext): Promise<SiteInfo> {
  const cfg = await ctx.repo.allConfig();
  const site = (cfg['site'] as { name?: string } | undefined) ?? {};
  const ig = (cfg['instagram'] as { handle?: string; url?: string } | undefined) ?? {};
  const presence = (cfg['presence'] as { heartbeat_seconds?: number; stale_seconds?: number } | undefined) ?? {};
  const retention = (cfg['retention'] as { login_ip_days?: number } | undefined) ?? {};
  return {
    name: site.name || ctx.config.SITE_NAME,
    instagram: { handle: ig.handle ?? '', url: ig.url ?? '' },
    heartbeatSeconds: presence.heartbeat_seconds ?? ctx.config.HEARTBEAT_SECONDS,
    staleSeconds: presence.stale_seconds ?? ctx.config.PRESENCE_STALE_SECONDS,
    loginIpRetentionDays: retention.login_ip_days ?? ctx.config.LOGIN_IP_RETENTION_DAYS,
  };
}

export async function engineNames(ctx: ServerContext): Promise<Record<string, string>> {
  const names = (await ctx.repo.getConfig<Record<string, string>>('engine_names')) ?? {};
  return { engine_a: 'Regular', engine_b: 'Premium', engine_c: 'Experimental', engine_blitz: 'Blitz', ...names };
}

/** The engines an account may use right now: granted AND available on this server. */
export async function permittedEngines(ctx: ServerContext, accountId: string): Promise<EngineInfo[]> {
  const granted = await ctx.repo.getEngines(accountId);
  const names = await engineNames(ctx);
  const registry = engineRegistry();
  return granted.filter((id) => registry[id]?.available).map((id) => ({ id, name: names[id] ?? id, game: registry[id].game }));
}

export async function buildMe(ctx: ServerContext, account: AccountRow, session: SessionRow, mfaEnrolled: boolean | null = null): Promise<MeResponse> {
  const now = await ctx.repo.now();
  const access = account.role === 'owner' ? { status: 'active' as const, activatedAt: null, expiresAt: null, serverNow: now.toISOString() } : accessState(account, now);
  const me: MeResponse = {
    account: { id: account.id, username: account.username, role: account.role },
    access,
    engines: await permittedEngines(ctx, account.id),
    site: await siteInfo(ctx),
  };
  if (account.role === 'owner') {
    return { ...me, adminPath: ctx.config.adminPath, mfa: { required: ctx.config.adminMfaRequired, enrolled: mfaEnrolled ?? session.aal === 'aal2', verified: session.aal === 'aal2' } };
  }
  return me;
}
