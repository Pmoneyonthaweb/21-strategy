/**
 * POST /api/engine/recommend – the only path from a customer to an engine. Checks, in order: session, account
 * enabled, subscription active, engine permitted and available, request shape, legal position; then the worker
 * pool; then – before answering – the access checks AGAIN against the database, so a result computed for an
 * account that was disabled, expired or signed out meanwhile is withheld.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { RecommendResponse } from '../../../../shared/api';
import { isEngineId } from '../../../../shared/api';
import { RANKS } from '../../../../src/types/game';
import { accessState, accessStatus } from '../../access/entitlement';
import { EngineFailure } from '../../engine/pool';
import { engineRegistry } from '../../engine/registry';
import { HttpError, type ServerContext } from '../../services/context';
import { auth, rateLimited, requireActiveAccess, requireCsrf, requireSession } from '../middleware';

const Rank = z.enum(RANKS);
const Move = z.union([
  z.object({ type: z.literal('PLAY'), column: z.number().int().min(0).max(7) }),
  z.object({ type: z.literal('HOLD_AND_PLAY'), column: z.number().int().min(0).max(7), holdColumn: z.number().int().min(0).max(7) }),
]);
const StateDto = z.object({
  columns: z.array(z.array(Rank).max(6)).max(8),
  remainingDeck: z.array(z.number().int().min(0).max(32)).max(11),
  cardsProcessed: z.number().int().min(0).max(60),
  currentScore: z.number().int().min(0).max(1_000_000),
  currentStreak: z.number().int().min(0).max(60),
  livesRemaining: z.number().int().min(0).max(9),
  bustsUsed: z.number().int().min(0).max(9),
  holdsRemaining: z.number().int().min(0).max(9),
  holdsUsed: z.number().int().min(0).max(9),
  gameOver: z.boolean(),
  perfectRunStillPossible: z.boolean(),
});
const Body = z.object({
  engine: z.string().max(32),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  gameId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  revision: z.number().int().min(0).max(1_000_000),
  card: Rank,
  knownNext: Rank.nullable().optional(),
  state: StateDto,
  recovery: z.object({ prevState: StateDto, prevCard: Rank, prevMove: Move }).nullable().optional(),
});

export function engineRoutes(ctx: ServerContext): Router {
  const r = Router();

  r.post(
    '/recommend',
    requireSession,
    requireCsrf(ctx),
    requireActiveAccess(),
    rateLimited(ctx, (_req, res) => `engine:${res.locals.auth!.account.id}`, 240, 60_000),
    async (req, res) => {
      const a = auth(res);
      if (a.account.role !== 'owner' && !accessState(a.account, await ctx.repo.now()).counting) throw new HttpError(409, 'ACCESS_TIMER_OFFLINE', 'Reconnect the access timer before playing; refresh this page if needed');
      const body = Body.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'malformed recommendation request');
      const { engine } = body.data;
      if (!isEngineId(engine)) throw new HttpError(403, 'ENGINE_FORBIDDEN', 'that engine is not available to this account');
      const granted = await ctx.repo.getEngines(a.account.id);
      if (!granted.includes(engine)) throw new HttpError(403, 'ENGINE_FORBIDDEN', 'that engine is not available to this account');
      const def = engineRegistry()[engine];
      if (!def.available) throw new HttpError(503, 'ENGINE_UNAVAILABLE', 'that engine is currently unavailable');

      let result;
      try {
        result = await ctx.engines.run(
          {
            engine,
            state: body.data.state,
            card: body.data.card,
            knownNext: body.data.knownNext ?? null,
            recovery: body.data.recovery ?? null,
            timeBudgetMs: ctx.config.ENGINE_TIME_BUDGET_MS,
            endgameBudgetMs: ctx.config.ENGINE_ENDGAME_BUDGET_MS,
          },
          a.account.id,
        );
      } catch (error) {
        if (error instanceof EngineFailure) {
          await ctx.repo.audit(null, 'engine.recommendation_failed', a.account.id, {
            engine,
            gameId: body.data.gameId,
            requestId: body.data.requestId,
            revision: body.data.revision,
            failureCode: error.code,
          }).catch(e => ctx.log.error('engine failure audit write failed', { accountId: a.account.id, message: String(e) }));
          if (error.code === 'INVALID_STATE') throw new HttpError(400, 'INVALID_REQUEST', `impossible position: ${error.message}`);
          if (error.code === 'ENGINE_UNAVAILABLE') throw new HttpError(503, 'ENGINE_UNAVAILABLE', 'that engine is currently unavailable');
          if (error.code === 'ENGINE_BUSY') throw new HttpError(503, 'ENGINE_BUSY', error.message);
          if (error.code === 'ENGINE_TIMEOUT') throw new HttpError(504, 'ENGINE_TIMEOUT', 'the engine did not answer in time – try again');
          ctx.log.error('engine failure', { accountId: a.account.id, message: error.message });
          throw new HttpError(500, 'INTERNAL', 'engine error');
        }
        throw error;
      }

      // RE-CHECK before releasing the answer: the computation may have outlived the customer's access.
      const [fresh, liveSession] = await Promise.all([ctx.repo.getAccount(a.account.id), ctx.repo.findLiveSession(a.session.id)]);
      if (!liveSession) throw new HttpError(401, 'SESSION_REVOKED', 'This session was signed out');
      if (!fresh || !fresh.enabled) throw new HttpError(403, 'ACCESS_DISABLED', 'This account is suspended');
      if (fresh.role !== 'owner' && !accessState(fresh, await ctx.repo.now()).counting && accessStatus(fresh, await ctx.repo.now()) === 'active') throw new HttpError(409, 'ACCESS_TIMER_OFFLINE', 'Reconnect the access timer before playing');
      if (fresh.role !== 'owner' && accessStatus(fresh, await ctx.repo.now()) !== 'active') throw new HttpError(403, 'ACCESS_EXPIRED', 'Your access has expired');
      if (!(await ctx.repo.getEngines(fresh.id)).includes(engine)) throw new HttpError(403, 'ENGINE_FORBIDDEN', 'that engine is not available to this account');

      ctx.log.debug('recommendation', { accountId: a.account.id, engine, ms: Math.round(result.telemetry.decisionMs * 10) / 10, fellBack: result.telemetry.fellBack });
      const reply: RecommendResponse = {
        requestId: body.data.requestId,
        revision: body.data.revision,
        action: result.action,
        column: result.column,
        holdColumn: result.holdColumn,
        busts: result.busts,
        recovery: result.recovery,
        serverNow: new Date().toISOString(),
      };
      res.json(reply);
    },
  );

  return r;
}

