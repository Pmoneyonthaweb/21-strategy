import { Router } from 'express';
import { z } from 'zod';
import { DENOMINATIONS, LOBBY_GAMES, LOBBY_POLL_SECONDS, PLAY_LEASE_SECONDS, type LobbySnapshot } from '../../../../shared/lobby';
import { LobbyRepo } from '../../db/lobby';
import { engineRegistry } from '../../engine/registry';
import { HttpError, type ServerContext } from '../../services/context';
import { siteInfo } from '../../services/me';
import { auth, rateLimited, requireActiveAccess, requireCsrf, requireSession } from '../middleware';

const game = z.enum(['triumph', 'blitz']);
const tab = z.string().regex(/^[A-Za-z0-9_-]{4,64}$/);
const revision = z.number().int().min(0).max(2147483646);
const Change = z.object({ game, denomination: z.number().int().refine(n => (DENOMINATIONS as readonly number[]).includes(n)), tabId: tab, revision, allowOverlap: z.boolean().optional() }).strict();
const Stop = z.object({ game: game.nullable(), revision }).strict();
const Renew = z.object({ tabId: tab, leases: z.array(z.object({ game, token: z.string().uuid() }).strict()).max(LOBBY_GAMES.length) }).strict();

export function lobbyRoutes(ctx: ServerContext): Router {
  const r = Router();
  const repo = async () => new LobbyRepo(ctx.repo.pool, Object.values(engineRegistry()).filter(e => e.available).map(e => e.id), (await siteInfo(ctx)).staleSeconds);
  r.get('/', rateLimited(ctx, req => `lobby:read:${req.ip}`, 120, 60_000), async (_req, res) => {
    const lobby = await repo();
    const result: LobbySnapshot = { serverNow: (await ctx.repo.now()).toISOString(), pollSeconds: LOBBY_POLL_SECONDS, leaseSeconds: PLAY_LEASE_SECONDS, players: await lobby.players() };
    res.json(result);
  });
  r.use(requireSession);
  r.get('/mine', async (_req, res) => {
    const lobby = await repo();
    await lobby.ensureProfile(auth(res).account.id);
    res.json(await lobby.mine(auth(res).account.id));
  });
  r.use(requireCsrf(ctx), requireActiveAccess(), rateLimited(ctx, (_req,res) => `lobby:write:${auth(res).account.id}`, 90, 60_000));
  r.put('/profile', async (req,res) => {
    const parsed = z.object({ alias: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{2,23}$/), revision }).strict().safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'INVALID_REQUEST', 'Use a public nickname of 3–24 letters, numbers, spaces, hyphens or underscores');
    const a = auth(res), lobby = await repo();
    if (!a.account.enabled) throw new HttpError(403, 'ACCESS_DISABLED', 'This account is suspended');
    await lobby.rename(a.account.id, parsed.data.alias, parsed.data.revision);
    res.json(await lobby.mine(a.account.id));
  });
  r.put('/playing', async (req,res) => {
    const parsed = Change.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'INVALID_REQUEST', 'Choose a game and one of the listed denominations');
    const a = auth(res), lobby = await repo();
    const result = await lobby.change(a.account, a.session, parsed.data);
    res.json({ ...result, mine: await lobby.mine(a.account.id) });
  });
  r.post('/stop', async (req,res) => {
    const parsed = Stop.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'INVALID_REQUEST', 'Invalid playing status');
    const a = auth(res), lobby = await repo();
    const result = await lobby.change(a.account, a.session, parsed.data);
    res.json({ ...result, mine: await lobby.mine(a.account.id) });
  });
  r.post('/heartbeat', async (req,res) => {
    const parsed = Renew.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'INVALID_REQUEST', 'Invalid playing heartbeat');
    const a = auth(res), lobby = await repo();
    res.json({ games: await lobby.renew(a.account.id, a.session.id, parsed.data.tabId, parsed.data.leases) });
  });
  return r;
}
