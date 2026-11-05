/**
 * OWNER DASHBOARD API. Every route: session + owner role (server-side, from the account row) + MFA at AAL2 when
 * required + CSRF for mutations. Credentials are returned exactly once, in the response of the call that set them.
 */
import { Router } from 'express';
import { z } from 'zod';
import { isEngineId, type EngineId } from '../../../../shared/api';
import { UsageRepo } from '../../db/usage';
import { deleteCustomer } from '../../services/accounts';
import { accessState, durationHours } from '../../access/entitlement';
import { changeUsername, createCustomer, resetPassword, validateEngineIds } from '../../services/accounts';
import { HttpError, type ServerContext } from '../../services/context';
import { engineNames, siteInfo } from '../../services/me';
import { engineAvailability, engineRegistry } from '../../engine/registry';
import { diagnostics } from './health';
import type { AccountRow, PresenceStatus } from '../../db/repo';
import { auth, rateLimited, requireCsrf, requireOwner, requireSession } from '../middleware';

const Uuid = z.string().uuid();
/**
 * The pilot form sends username, password (optional), engineIds and hours; the rest defaults to a custom plan,
 * custom duration and activation on the first login. The older fields stay accepted.
 */
const CreateBody = z.object({
  username: z.string().min(1).max(64),
  password: z.string().max(256).optional().nullable(),
  /** Private Supabase Auth identity; required when the server has no identity domain (see overview.identityEmailRequired). */
  identityEmail: z.string().max(254).optional().nullable(),
  planPreset: z.string().min(1).max(32).default('custom'),
  engineIds: z.array(z.string().max(32)).max(8).optional().nullable(),
  durationKind: z.enum(['daily', 'weekly', 'custom']).default('custom'),
  hours: z.number().positive().max(24 * 3650).optional().nullable(),
  activationMode: z.enum(['first_login', 'immediate']).default('first_login'),
  maxSessions: z.number().int().min(1).max(50).optional().nullable(),
  paymentRef: z.string().max(200).optional().nullable(),
  note: z.string().max(2000).optional().nullable(),
});
const PatchBody = z.object({
  username: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
  disabledReason: z.string().max(300).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  paymentRef: z.string().max(200).nullable().optional(),
  maxSessions: z.number().int().min(1).max(50).nullable().optional(),
  planPreset: z.string().min(1).max(32).optional(),
  durationKind: z.enum(['daily', 'weekly', 'custom']).optional(),
});
const RenewBody = z.object({
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
  durationKind: z.enum(['daily', 'weekly', 'custom']),
  hours: z.number().positive().max(24 * 3650).optional().nullable(),
  reference: z.string().max(200).optional().nullable(),
  note: z.string().max(2000).optional().nullable(),
});
const ExpirationBody = z.object({
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/),
  expiresAt: z.string().datetime({ offset: true }),
  note: z.string().max(2000).optional().nullable(),
});
const ConfigBody = z.object({
  site: z.object({ name: z.string().min(1).max(60) }).optional(),
  instagram: z.object({ handle: z.string().max(60), url: z.string().max(200) }).optional(),
  engine_names: z.record(z.string().max(32), z.string().min(1).max(40)).optional(),
  retention: z.object({ login_ip_days: z.number().int().min(1).max(3650), presence_rows_days: z.number().int().min(1).max(365).optional(), audit_days: z.number().int().min(30).max(3650).optional() }).optional(),
  presence: z.object({ heartbeat_seconds: z.number().int().min(5).max(600), stale_seconds: z.number().int().min(10).max(3600) }).optional(),
});
const MfaPassword = z.object({ password: z.string().min(1).max(256) });

function accountView<E extends Record<string, unknown>>(a: AccountRow, now: Date, extra: E = {} as E) {
  const access = accessState(a, now);
  const remainingMs = a.role === 'owner' ? null : access.remainingMs ?? 0;
  return {
    id: a.id,
    username: a.username,
    role: a.role,
    enabled: a.enabled,
    disabledReason: a.disabled_reason,
    planPreset: a.plan_preset,
    durationKind: a.duration_kind,
    activationMode: a.activation_mode,
    pendingHours: a.pending_hours,
    activatedAt: a.activated_at ? a.activated_at.toISOString() : null,
    expiresAt: a.expires_at ? a.expires_at.toISOString() : null,
    access: access.status,
    remainingMs,
    counting: access.counting ?? false,
    maxSessions: a.max_sessions,
    paymentRef: a.payment_ref,
    note: a.note,
    createdAt: a.created_at.toISOString(),
    ...extra,
  };
}

export function adminRoutes(ctx: ServerContext): Router {
  const r = Router();
  const guard = [requireSession, requireOwner(ctx)];
  const mutate = [requireSession, requireOwner(ctx), requireCsrf(ctx), rateLimited(ctx, (_req, res) => `admin:${res.locals.auth!.account.id}`, 120, 60_000)];

  // ---- overview ------------------------------------------------------------------------------------
  r.get('/overview', ...guard, async (_req, res) => {
    const [accounts, now] = await Promise.all([ctx.repo.listAccounts({}, 5000), ctx.repo.now()]);
    const presence = await ctx.repo.presenceSummary(null, (await siteInfo(ctx)).staleSeconds);
    const connected = [...presence.values()].filter((p) => p.status === 'connected_visible' || p.status === 'connected_background');
    const byPlan: Record<string, number> = {};
    for (const p of connected) {
      const acc = accounts.find((a) => a.id === p.accountId);
      const plan = acc?.plan_preset ?? 'unknown';
      byPlan[plan] = (byPlan[plan] ?? 0) + 1;
    }
    res.json({
      serverNow: now.toISOString(),
      customers: accounts.filter((a) => a.role === 'customer').length,
      active: accounts.filter((a) => a.role === 'customer' && accessState(a, now).status === 'active').length,
      connected: connected.length,
      connectedByPlan: byPlan,
      engines: engineAvailability(),
      engineNames: await engineNames(ctx),
      pool: ctx.engines.stats(),
      mfa: { required: ctx.config.adminMfaRequired },
      /** No identity domain on this server: the create form must collect a private identity e-mail per account. */
      identityEmailRequired: ctx.config.identityDomain === null,
    });
  });

  // ---- accounts ------------------------------------------------------------------------------------
  r.get('/accounts', ...guard, async (req, res) => {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].slice(0, 64) : undefined;
    const plan = typeof req.query['plan'] === 'string' ? req.query['plan'].slice(0, 32) : undefined;
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
    const presenceFilter = typeof req.query['presence'] === 'string' ? req.query['presence'] : undefined;
    const now = await ctx.repo.now();
    let rows = await ctx.repo.listAccounts({ q, plan }, 2000);
    if (status) rows = rows.filter((a) => accessState(a, now).status === status);
    const ids = rows.map((a) => a.id);
    const site = await siteInfo(ctx);
    const [engines, presence, lastLogins, games] = await Promise.all([ctx.repo.getEnginesForMany(ids), ctx.repo.presenceSummary(ids, site.staleSeconds), ctx.repo.lastLogins(ids), ctx.repo.countGames(ids)]);
    let out = rows.map((a) => {
      const p = presence.get(a.id);
      const last = lastLogins.get(a.id);
      return accountView(a, now, {
        engines: engines.get(a.id) ?? [],
        presence: p ? { status: p.status, lastSeenAt: p.lastSeenAt ? p.lastSeenAt.toISOString() : null, tabs: p.tabs, sessions: p.sessions, views: p.views } : { status: 'logged_out' as PresenceStatus, lastSeenAt: null, tabs: 0, sessions: 0, views: [] },
        lastLogin: last ? { at: last.at.toISOString(), ip: last.ip, device: last.device_label } : null,
        games: games.get(a.id) ?? 0,
      });
    });
    if (presenceFilter) out = out.filter((a) => (presenceFilter === 'connected' ? a.presence.status.startsWith('connected') : a.presence.status === presenceFilter));
    res.json({ serverNow: now.toISOString(), accounts: out });
  });

  r.post('/accounts', ...mutate, async (req, res) => {
    const a = auth(res);
    const body = CreateBody.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const created = await createCustomer(ctx, { ...body.data, password: body.data.password || null }, a.account.id);
    const now = await ctx.repo.now();
    res.status(201).json({ account: accountView(created.account, now, { engines: created.engines }), password: created.password });
  });

  r.get('/accounts/:id', ...guard, async (req, res) => {
    const id = Uuid.safeParse(req.params['id']);
    if (!id.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad id');
    const acc = await ctx.repo.getAccount(id.data);
    if (!acc) throw new HttpError(404, 'NOT_FOUND', 'no such account');
    const now = await ctx.repo.now();
    const site = await siteInfo(ctx);
    const [engines, sessions, logins, renewals, presence, audit, games] = await Promise.all([
      ctx.repo.getEngines(acc.id),
      ctx.repo.listSessions(acc.id, 30),
      ctx.repo.listLoginEvents(acc.id, 50),
      ctx.repo.listRenewals(acc.id, 50),
      ctx.repo.presenceSummary([acc.id], site.staleSeconds),
      ctx.repo.listAudit({ targetId: acc.id, limit: 500 }),
      ctx.repo.countGames([acc.id]),
    ]);
    const tabs = await ctx.repo.presenceTabs([acc.id]);
    const p = presence.get(acc.id);
    res.json({
      serverNow: now.toISOString(),
      account: accountView(acc, now, { engines, games: games.get(acc.id) ?? 0 }),
      presence: p ? { ...p, lastSeenAt: p.lastSeenAt ? p.lastSeenAt.toISOString() : null } : null,
      tabs: tabs.map((t) => ({ sessionId: t.session_id, tabId: t.tab_id, visible: t.visible, view: t.view, lastHeartbeatAt: t.last_heartbeat_at.toISOString() })),
      sessions: sessions.map((s) => ({
        id: s.id,
        createdAt: s.created_at.toISOString(),
        lastSeenAt: s.last_seen_at.toISOString(),
        live: s.revoked_at === null && s.absolute_expires_at > now && s.idle_expires_at > now,
        revokedAt: s.revoked_at ? s.revoked_at.toISOString() : null,
        revokedReason: s.revoked_reason,
        ip: s.ip,
        device: s.device_label,
        aal: s.aal,
      })),
      logins: logins.map((l) => ({ at: l.at.toISOString(), ip: l.ip, ipRedactedAt: l.ip_redacted_at ? l.ip_redacted_at.toISOString() : null, device: l.device_label, region: l.region, sessionId: l.session_id })),
      renewals,
      audit: audit.map((x) => ({ id: x.id, at: x.at.toISOString(), actorId: x.actor_id, action: x.action, details: x.details })),
    });
  });

  r.patch('/accounts/:id', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    const body = PatchBody.safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad account update');
    const existing = await ctx.repo.getAccount(id.data);
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'no such account');
    if (existing.role === 'owner' && body.data.enabled === false && existing.id === a.account.id) throw new HttpError(400, 'INVALID_REQUEST', 'you cannot suspend yourself');
    if (body.data.planPreset && !(await ctx.repo.getPreset(body.data.planPreset))) throw new HttpError(400, 'INVALID_REQUEST', 'unknown plan preset');
    const { username, ...patch } = body.data;
    if (username !== undefined) await changeUsername(ctx, id.data, username, a.account.id);
    const updated = Object.keys(patch).length > 0 ? await ctx.repo.updateAccount(id.data, patch) : await ctx.repo.getAccount(id.data);
    if (patch.enabled === false) await ctx.repo.revokeAllSessions(id.data, 'account suspended');
    if (Object.keys(patch).length > 0) await ctx.repo.audit(a.account.id, 'account.update', id.data, patch as Record<string, unknown>);
    res.json({ account: accountView(updated!, await ctx.repo.now(), { engines: await ctx.repo.getEngines(id.data) }) });
  });

  r.put('/accounts/:id/engines', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    const body = z.object({ engineIds: z.array(z.string().max(32)).max(8) }).safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'engineIds[] required');
    if (!(await ctx.repo.getAccount(id.data))) throw new HttpError(404, 'NOT_FOUND', 'no such account');
    const engines = validateEngineIds(body.data.engineIds);
    await ctx.repo.setEngines(id.data, engines, a.account.id);
    await ctx.repo.audit(a.account.id, 'account.engines', id.data, { engines });
    res.json({ engines });
  });

  /** Apply a preset's current engines to ONE account (explicit – editing the preset never does this). */
  r.post('/accounts/:id/apply-preset', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    const body = z.object({ planPreset: z.string().min(1).max(32) }).safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'planPreset required');
    const preset = await ctx.repo.getPreset(body.data.planPreset);
    if (!preset) throw new HttpError(400, 'INVALID_REQUEST', 'unknown plan preset');
    if (!(await ctx.repo.getAccount(id.data))) throw new HttpError(404, 'NOT_FOUND', 'no such account');
    const engines = validateEngineIds(preset.engine_ids);
    await ctx.repo.setEngines(id.data, engines, a.account.id);
    await ctx.repo.updateAccount(id.data, { planPreset: preset.id });
    await ctx.repo.audit(a.account.id, 'account.apply_preset', id.data, { planPreset: preset.id, engines });
    res.json({ planPreset: preset.id, engines });
  });

  r.post('/accounts/:id/hours', ...mutate, async (req,res) => {
    const id=Uuid.safeParse(req.params['id']);
    const body=z.object({deltaHours:z.number().finite().refine(n=>n!==0 && Math.abs(n)<=24*3650),idempotencyKey:z.string().regex(/^[A-Za-z0-9_-]{8,80}$/)}).safeParse(req.body);
    if(!id.success||!body.success)throw new HttpError(400,'INVALID_REQUEST','Enter hours to add or remove');
    const result=await new UsageRepo(ctx.repo.pool).adjust(id.data,body.data.deltaHours,body.data.idempotencyKey,auth(res).account.id);
    res.json({applied:result.applied,account:accountView(result.account,await ctx.repo.now())});
  });
  r.post('/accounts/:id/delete', ...mutate, async (req,res) => {
    const id=Uuid.safeParse(req.params['id']);
    const body=z.object({username:z.string().min(1).max(32)}).safeParse(req.body);
    if(!id.success||!body.success)throw new HttpError(400,'INVALID_REQUEST','Confirm the account username');
    await deleteCustomer(ctx,id.data,body.data.username,auth(res).account.id);
    res.json({ok:true});
  });

  r.post('/accounts/:id/renew', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    const body = RenewBody.safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad renewal');
    if (!(await ctx.repo.getAccount(id.data))) throw new HttpError(404, 'NOT_FOUND', 'no such account');
    const hours = durationHours(body.data.durationKind, body.data.hours ?? null);
    const result = await ctx.repo.renew(id.data, { idempotencyKey: body.data.idempotencyKey, hours, actorId: a.account.id, reference: body.data.reference ?? null, note: body.data.note ?? null });
    if (result.applied) await ctx.repo.audit(a.account.id, 'account.renew', id.data, { hours, durationKind: body.data.durationKind, reference: body.data.reference ?? null, idempotencyKey: body.data.idempotencyKey });
    res.json({ applied: result.applied, account: accountView(result.account, await ctx.repo.now()) });
  });

  r.post('/accounts/:id/expiration', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    const body = ExpirationBody.safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad expiration');
    if (!(await ctx.repo.getAccount(id.data))) throw new HttpError(404, 'NOT_FOUND', 'no such account');
    const result = await ctx.repo.setExpiration(id.data, { idempotencyKey: body.data.idempotencyKey, expiresAt: new Date(body.data.expiresAt), actorId: a.account.id, note: body.data.note ?? null });
    if (result.applied) await ctx.repo.audit(a.account.id, 'account.set_expiration', id.data, { expiresAt: body.data.expiresAt });
    res.json({ applied: result.applied, account: accountView(result.account, await ctx.repo.now()) });
  });

  /** Activate a first-login account now (its pending hours start immediately). */
  r.post('/accounts/:id/activate-now', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    const body = z.object({ idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/) }).safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad request');
    const result = await new UsageRepo(ctx.repo.pool).locked(id.data, async (c, account, now) => {
      if(account.activated_at!==null)throw new HttpError(409,'CONFLICT','already activated');
      const expiresAt=new Date(now.getTime()+account.remaining_ms);
      await c.query('update app.accounts set activated_at=$2,expires_at=$3,pending_hours=null where id=$1',[id.data,now,expiresAt]);
      await c.query("insert into app.renewals(account_id,idempotency_key,kind,hours,new_expires_at,actor_id) values($1,$2,'activation',$3,$4,$5)",[id.data,body.data.idempotencyKey,account.remaining_ms/3600000,expiresAt,a.account.id]);
      return (await ctx.repo.getAccount(id.data,c))!;
    });
    await ctx.repo.audit(a.account.id,'account.activate_now',id.data,{});
    res.json({applied:true,account:accountView(result,await ctx.repo.now())});
  });

  r.post('/accounts/:id/password', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    const body = z.object({ password: z.string().max(256).optional().nullable() }).safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad request');
    const password = await resetPassword(ctx, id.data, body.data.password || null, a.account.id);
    res.json({ password });
  });

  r.post('/accounts/:id/sessions/revoke-all', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = Uuid.safeParse(req.params['id']);
    if (!id.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad id');
    const n = await ctx.repo.revokeAllSessions(id.data, 'revoked by the owner', id.data === a.account.id ? a.session.id : null);
    await ctx.repo.audit(a.account.id, 'account.revoke_all_sessions', id.data, { revoked: n });
    res.json({ revoked: n });
  });

  r.post('/sessions/:sid/revoke', ...mutate, async (req, res) => {
    const a = auth(res);
    const sid = Uuid.safeParse(req.params['sid']);
    if (!sid.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad id');
    const s = await ctx.repo.findSession(sid.data);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'no such session');
    await ctx.repo.revokeSession(s.id, 'revoked by the owner');
    await ctx.repo.audit(a.account.id, 'session.revoke', s.account_id, { sessionId: s.id });
    res.json({ ok: true });
  });

  // ---- presence / audit / config / presets ---------------------------------------------------------
  /** Detailed server diagnostics (engine pool, budgets, memory, uptime) – owner + MFA only; never on /readyz. */
  r.get('/diagnostics', ...guard, async (_req, res) => {
    res.json({ serverNow: (await ctx.repo.now()).toISOString(), available: engineAvailability(), ...diagnostics(ctx) });
  });

  r.get('/presence', ...guard, async (req, res) => {
    const site = await siteInfo(ctx);
    const plan = typeof req.query['plan'] === 'string' ? req.query['plan'] : undefined;
    const accounts = await ctx.repo.listAccounts(plan ? { plan } : {}, 5000);
    const summary = await ctx.repo.presenceSummary(accounts.map((x) => x.id), site.staleSeconds);
    const rows = accounts.map((acc) => {
      const p = summary.get(acc.id)!;
      return { id: acc.id, username: acc.username, planPreset: acc.plan_preset, status: p.status, lastSeenAt: p.lastSeenAt ? p.lastSeenAt.toISOString() : null, tabs: p.tabs, sessions: p.sessions, views: p.views };
    });
    res.json({ serverNow: (await ctx.repo.now()).toISOString(), staleSeconds: site.staleSeconds, connected: rows.filter((x) => x.status.startsWith('connected')).length, rows });
  });

  r.get('/audit', ...guard, async (req, res) => {
    const target = typeof req.query['target'] === 'string' && Uuid.safeParse(req.query['target']).success ? req.query['target'] : undefined;
    const rows = await ctx.repo.listAudit({ targetId: target, limit: 300 });
    res.json({ entries: rows.map((x) => ({ id: x.id, at: x.at.toISOString(), actorId: x.actor_id, action: x.action, targetId: x.target_id, details: x.details })) });
  });

  r.get('/config', ...guard, async (_req, res) => {
    res.json({ config: await ctx.repo.allConfig() });
  });

  r.put('/config', ...mutate, async (req, res) => {
    const a = auth(res);
    const body = ConfigBody.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    if (body.data.instagram && body.data.instagram.url && !/^https:\/\/(www\.)?instagram\.com\//.test(body.data.instagram.url)) throw new HttpError(400, 'INVALID_REQUEST', 'instagram.url must start with https://instagram.com/');
    for (const [key, value] of Object.entries(body.data)) if (value !== undefined) await ctx.repo.setConfig(key, value);
    await ctx.repo.audit(a.account.id, 'config.update', null, body.data as Record<string, unknown>);
    res.json({ config: await ctx.repo.allConfig() });
  });

  r.get('/presets', ...guard, async (_req, res) => {
    res.json({ presets: await ctx.repo.listPresets(), engines: engineAvailability(), engineNames: await engineNames(ctx) });
  });

  r.put('/presets/:id', ...mutate, async (req, res) => {
    const a = auth(res);
    const id = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).safeParse(req.params['id']);
    const body = z.object({ label: z.string().min(1).max(40).optional(), engineIds: z.array(z.string().max(32)).max(8).optional() }).safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad preset update');
    // presets may NAME unavailable engines (Experimental lists C); assignment to accounts is what is validated
    const engineIds = body.data.engineIds?.filter(isEngineId) as EngineId[] | undefined;
    const updated = await ctx.repo.updatePreset(id.data, { label: body.data.label, engineIds });
    if (!updated) throw new HttpError(404, 'NOT_FOUND', 'no such preset');
    await ctx.repo.audit(a.account.id, 'preset.update', null, { preset: id.data, ...body.data });
    res.json({ preset: updated, note: 'Existing accounts keep their engines until you apply the preset to them.' });
  });

  // ---- owner MFA (Supabase TOTP factor). Each call re-verifies the password: the server keeps no provider tokens.
  const mfaSession = async (res: Parameters<typeof auth>[0], password: string) => {
    const a = auth(res);
    const s = await ctx.auth.signIn(a.account.identity_email, password);
    if (!s) throw new HttpError(401, 'UNAUTHENTICATED', 'password incorrect');
    return { a, s };
  };

  r.post('/mfa/status', requireSession, requireOwner(ctx, { allowWithoutMfa: true }), requireCsrf(ctx), async (req, res) => {
    const body = MfaPassword.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'password required');
    const { s } = await mfaSession(res, body.data.password);
    res.json({ status: await ctx.auth.mfaStatus(s), required: ctx.config.adminMfaRequired });
  });

  r.post('/mfa/enroll', requireSession, requireOwner(ctx, { allowWithoutMfa: true }), requireCsrf(ctx), async (req, res) => {
    const body = MfaPassword.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'password required');
    const { a, s } = await mfaSession(res, body.data.password);
    const status = await ctx.auth.mfaStatus(s);
    if (status.enrolled) throw new HttpError(409, 'CONFLICT', 'a factor is already enrolled');
    if (status.pendingFactorId) await ctx.auth.mfaUnenroll(s, status.pendingFactorId).catch(() => undefined);
    const f = await ctx.auth.mfaEnroll(s, `${ctx.config.SITE_NAME} owner (${a.account.username})`);
    res.json({ factorId: f.factorId, secret: f.secret, uri: f.uri });
  });

  r.post('/mfa/verify', requireSession, requireOwner(ctx, { allowWithoutMfa: true }), requireCsrf(ctx), async (req, res) => {
    const body = MfaPassword.extend({ factorId: z.string().min(1).max(80), code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'password, factorId and a 6-digit code required');
    const { a, s } = await mfaSession(res, body.data.password);
    const ok = await ctx.auth.mfaVerify(s, body.data.factorId, body.data.code);
    if (!ok) throw new HttpError(401, 'UNAUTHENTICATED', 'that code was not accepted');
    await ctx.repo.setSessionAal(a.session.id, 'aal2');
    await ctx.repo.audit(a.account.id, 'owner.mfa_verified', a.account.id, {});
    res.json({ ok: true });
  });

  r.post('/mfa/unenroll', requireSession, requireOwner(ctx), requireCsrf(ctx), async (req, res) => {
    const body = MfaPassword.extend({ factorId: z.string().min(1).max(80) }).safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'password and factorId required');
    const { a, s } = await mfaSession(res, body.data.password);
    await ctx.auth.mfaUnenroll(s, body.data.factorId);
    await ctx.repo.audit(a.account.id, 'owner.mfa_unenrolled', a.account.id, {});
    res.json({ ok: true });
  });

  r.get('/engines', ...guard, async (_req, res) => {
    res.json({ engines: Object.values(engineRegistry()).map((e) => ({ id: e.id, game: e.game, available: e.available, reason: e.unavailableReason })), names: await engineNames(ctx) });
  });

  return r;
}

