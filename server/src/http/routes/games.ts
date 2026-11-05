/**
 * Per-account game history. Every query is scoped to the authenticated account; a record's owner is the session,
 * never a field in the body. Writes are revision-guarded (an older write never replaces a newer one) and retry-safe
 * (the same revision twice is a no-op answered with CONFLICT + the stored revision).
 */
import { Router } from 'express';
import { z } from 'zod';
import type { GameSummaryDto, PutGameResponse } from '../../../../shared/api';
import { sanitiseRecord } from '../../../../shared/sanitise';
import type { GameSummaryRow } from '../../db/repo';
import { engineNames } from '../../services/me';
import { HttpError, type ServerContext } from '../../services/context';
import { auth, rateLimited, requireActiveAccess, requireCsrf, requireSession } from '../middleware';

const GameId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const PutBody = z.object({ revision: z.number().int().min(1).max(1_000_000), record: z.unknown() });
/** Records per import request; the client batches larger imports (and keeps each batch under the body limit). */
export const IMPORT_MAX_RECORDS = 100;
const ImportBody = z.object({ records: z.array(z.unknown()).min(1).max(IMPORT_MAX_RECORDS) });

function summary(row: GameSummaryRow): GameSummaryDto {
  return {
    gameId: row.game_id,
    revision: row.revision,
    engineId: (row.engine_id as GameSummaryDto['engineId']) ?? null,
    gameKind: row.game_kind === 'blitz' ? 'blitz' : 'triumph',
    outcome: row.outcome,
    source: row.source,
    finalScore: row.final_score,
    cardsPlayed: row.cards_played,
    startedAt: row.started_at ? row.started_at.toISOString() : null,
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
    savedAt: row.saved_at.toISOString(),
  };
}

export function gameRoutes(ctx: ServerContext): Router {
  const r = Router();
  // READS (list, restore, replay, export) keep working after expiry – the history is the customer's and is kept for
  // the renewal. WRITES (save, delete, import) need an active subscription, like recommendations. Nothing works when
  // suspended. The client keeps an unsaved write in its account-scoped local mirror and replays it after renewal.
  const read = requireActiveAccess({ allowExpired: true });
  const write = requireActiveAccess();
  const access = read;

  r.get('/', requireSession, access, async (_req, res) => {
    const a = auth(res);
    res.json({ games: (await ctx.repo.listGames(a.account.id)).map(summary) });
  });

  r.get('/active', requireSession, access, async (req, res) => {
    const a = auth(res);
    const kind = req.query['kind'] === 'blitz' ? 'blitz' : 'triumph';
    const row = await ctx.repo.activeGame(a.account.id, kind);
    res.json({ game: row ? { ...summary(row), record: row.record } : null });
  });

  r.get('/export', requireSession, access, async (_req, res) => {
    const a = auth(res);
    const rows = await ctx.repo.listGameRecords(a.account.id);
    res.setHeader('Content-Disposition', `attachment; filename="52-private-history-${a.account.username}.json"`);
    res.json({ exportedAt: new Date().toISOString(), username: a.account.username, records: rows.map((x) => x.record) });
  });

  r.get('/:id', requireSession, access, async (req, res) => {
    const a = auth(res);
    const id = GameId.safeParse(req.params['id']);
    if (!id.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad game id');
    const row = await ctx.repo.getGame(a.account.id, id.data);
    if (!row) throw new HttpError(404, 'NOT_FOUND', 'no such game');
    res.json({ game: { ...summary(row), record: row.record } });
  });

  r.put('/:id', requireSession, requireCsrf(ctx), write, rateLimited(ctx, (_req, res) => `games:${res.locals.auth!.account.id}`, 600, 60_000), async (req, res) => {
    const a = auth(res);
    const id = GameId.safeParse(req.params['id']);
    const body = PutBody.safeParse(req.body);
    if (!id.success || !body.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad game write');
    const clean = sanitiseRecord(body.data.record, { engineNames: await engineNames(ctx), maxBytes: ctx.config.MAX_GAME_RECORD_BYTES });
    if (!clean || clean.record.gameId !== id.data) throw new HttpError(400, 'INVALID_REQUEST', 'the record is not a usable replay');
    const rec = clean.record;
    const previous = await ctx.repo.getGame(a.account.id, id.data);
    const result = await ctx.repo.putGame({
      accountId: a.account.id,
      gameId: id.data,
      revision: body.data.revision,
      engineId: clean.engineId,
      gameKind: clean.gameKind,
      outcome: rec.outcome,
      source: rec.source,
      finalScore: Math.round(rec.summary.finalScore),
      cardsPlayed: Math.round(rec.summary.cardsPlayed),
      startedAt: rec.startedAt ? new Date(rec.startedAt) : null,
      endedAt: rec.endedAt ? new Date(rec.endedAt) : null,
      record: { ...rec, revision: body.data.revision },
    });
    if (result.ok && (!previous || previous.outcome !== rec.outcome)) {
      await ctx.repo.audit(null, 'game.recorded', a.account.id, {
        gameId: id.data,
        revision: result.revision,
        engineId: clean.engineId,
        gameKind: clean.gameKind,
        outcome: rec.outcome,
        source: rec.source,
        finalScore: Math.round(rec.summary.finalScore),
        cardsPlayed: Math.round(rec.summary.cardsPlayed),
        startedAt: rec.startedAt ?? null,
        endedAt: rec.endedAt ?? null,
      });
    }
    const reply: PutGameResponse = result.ok ? { ok: true, revision: result.revision, savedAt: result.savedAt.toISOString() } : { ok: false, conflict: true, storedRevision: result.storedRevision };
    res.status(result.ok ? 200 : 409).json(reply);
  });

  r.delete('/:id', requireSession, requireCsrf(ctx), write, async (req, res) => {
    const a = auth(res);
    const id = GameId.safeParse(req.params['id']);
    if (!id.success) throw new HttpError(400, 'INVALID_REQUEST', 'bad game id');
    const existing = await ctx.repo.getGame(a.account.id, id.data);
    const deleted = await ctx.repo.deleteGame(a.account.id, id.data);
    if (deleted) await ctx.repo.audit(null, 'game.deleted', a.account.id, { gameId: id.data, outcome: existing?.outcome ?? null, finalScore: existing?.final_score ?? null, cardsPlayed: existing?.cards_played ?? null });
    res.json({ ok: deleted });
  });

  /** Import replay files (the app's own JSON export or ZIP contents, parsed in the browser). Owner = the session. */
  r.post('/import', requireSession, requireCsrf(ctx), write, rateLimited(ctx, (_req, res) => `import:${res.locals.auth!.account.id}`, 20, 60_000), async (req, res) => {
    const a = auth(res);
    const body = ImportBody.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'INVALID_REQUEST', 'records[] required');
    const names = await engineNames(ctx);
    let imported = 0;
    let skipped = 0;
    const rejected: string[] = [];
    for (const raw of body.data.records) {
      const clean = sanitiseRecord(raw, { engineNames: names, maxBytes: ctx.config.MAX_GAME_RECORD_BYTES });
      if (!clean) {
        rejected.push(typeof raw === 'object' && raw && typeof (raw as { gameId?: unknown }).gameId === 'string' ? (raw as { gameId: string }).gameId : 'unreadable');
        continue;
      }
      const rec = { ...clean.record, source: 'imported' as const, provenance: `imported by ${a.account.username}` };
      const existing = await ctx.repo.getGame(a.account.id, rec.gameId);
      if (existing) {
        skipped++;
        continue;
      }
      await ctx.repo.putGame({
        accountId: a.account.id,
        gameId: rec.gameId,
        revision: Math.max(1, rec.revision),
        engineId: clean.engineId,
        gameKind: clean.gameKind,
        outcome: rec.outcome,
        source: 'imported',
        finalScore: Math.round(rec.summary.finalScore),
        cardsPlayed: Math.round(rec.summary.cardsPlayed),
        startedAt: rec.startedAt ? new Date(rec.startedAt) : null,
        endedAt: rec.endedAt ? new Date(rec.endedAt) : null,
        record: rec,
      });
      imported++;
    }
    if (imported || skipped || rejected.length) await ctx.repo.audit(null, 'games.imported', a.account.id, { imported, skipped, rejected: rejected.length });
    res.json({ imported, skipped, rejected });
  });

  return r;
}
