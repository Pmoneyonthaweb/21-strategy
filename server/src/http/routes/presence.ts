/**
 * Presence heartbeats – one per open tab every HEARTBEAT_SECONDS (and on visibility changes). Visibility is a
 * client-reported hint. `leave` is sent with sendBeacon when a tab closes (no custom header possible), so it only
 * relies on the SameSite cookie and the origin check; it can only remove the caller's own tab row.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { HeartbeatResponse } from '../../../../shared/api';
import { accessState } from '../../access/entitlement';
import { LobbyRepo } from '../../db/lobby';
import { HttpError, type ServerContext } from '../../services/context';
import { auth, rateLimited, requireCsrf, requireSession } from '../middleware';

const Body = z.object({ tabId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/), visible: z.boolean(), view: z.string().regex(/^[a-z_]{1,32}$/) });

export function presenceRoutes(ctx: ServerContext): Router {
  const r = Router();

  r.post('/heartbeat', requireSession, requireCsrf(ctx), rateLimited(ctx, (_req, res) => `hb:${res.locals.auth!.session.id}`, 60, 60_000), async (req, res) => {
    const a = auth(res);
    const body = Body.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad heartbeat');
    if (a.account.enabled) {
      await new LobbyRepo(ctx.repo.pool, [], 90).ensureProfile(a.account.id);
      const previous = (await ctx.repo.presenceTabs([a.account.id])).find((tab) => tab.session_id === a.session.id && tab.tab_id === body.data.tabId);
      await ctx.repo.heartbeat({ sessionId: a.session.id, tabId: body.data.tabId, accountId: a.account.id, visible: body.data.visible, view: body.data.view });
      if (!previous) {
        await ctx.repo.audit(null, 'tab.heartbeat_started', a.account.id, { sessionId: a.session.id, tabId: body.data.tabId, visible: body.data.visible, view: body.data.view });
      } else if (previous.visible !== body.data.visible || previous.view !== body.data.view) {
        await ctx.repo.audit(null, 'tab.state_changed', a.account.id, { sessionId: a.session.id, tabId: body.data.tabId, wasVisible: previous.visible, visible: body.data.visible, previousView: previous.view, view: body.data.view });
      }
    }
    const now = await ctx.repo.now();
    const reply: HeartbeatResponse = { access: a.account.role === 'owner' ? { status: 'active', activatedAt: null, expiresAt: null, serverNow: now.toISOString() } : accessState(a.account, now) };
    res.json(reply);
  });

  r.post('/leave', requireSession, requireCsrf(ctx, { skipHeader: true }), async (req, res) => {
    const a = auth(res);
    const raw = typeof req.body === 'string' ? safeJson(req.body) : req.body;
    const body = z.object({ tabId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/) }).safeParse(raw);
    if (body.success) {
      const previous = (await ctx.repo.presenceTabs([a.account.id])).find((tab) => tab.session_id === a.session.id && tab.tab_id === body.data.tabId);
      await ctx.repo.removePresenceTab(a.session.id, body.data.tabId);
      await ctx.repo.audit(null, 'tab.leave_beacon_received', a.account.id, {
        sessionId: a.session.id,
        tabId: body.data.tabId,
        knownTab: Boolean(previous),
        visible: previous?.visible ?? null,
        view: previous?.view ?? null,
      });
    }
    res.status(204).end();
  });

  return r;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

