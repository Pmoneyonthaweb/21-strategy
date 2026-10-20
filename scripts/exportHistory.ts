/**
 * Back up the app's disk history (server/historyStore.ts) from the command line – the same ZIP as History →
 * "Back up all history", plus a short summary of the games played.
 *
 *   npx tsx scripts/exportHistory.ts [--dir <history dir>] [--out <folder>]
 *
 * Read-only: nothing in the history folder is changed. The ZIP can be restored with History → Restore from backup.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultHistoryDir } from '../server/historyStore';
import { buildExportBundle } from '../src/replay/exportBundle';
import { normaliseReplay, type ReplayRecord } from '../src/replay/schema';

const arg = (k: string, d: string) => (process.argv.includes(`--${k}`) ? process.argv[process.argv.indexOf(`--${k}`) + 1]! : d);
const dir = arg('dir', defaultHistoryDir());
const out = arg('out', 'results/play-history');
const files = readdirSync(join(dir, 'games')).filter((f) => f.endsWith('.json'));
const records: ReplayRecord[] = [];
for (const f of files) {
  const rec = normaliseReplay(JSON.parse(readFileSync(join(dir, 'games', f), 'utf8')));
  if (rec) records.push(rec);
  else console.warn(`unreadable, left out: ${f}`);
}
records.sort((a, b) => (a.startedAt ?? a.savedAt ?? 0) - (b.startedAt ?? b.savedAt ?? 0));
const bundle = await buildExportBundle(records);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, bundle.fileName), bundle.bytes);

const done = (r: ReplayRecord) => r.outcome === 'DECK_COMPLETE' || r.outcome === 'OUT_OF_LIVES';
const stats = (rs: ReplayRecord[]) => {
  const s = rs.map((r) => r.summary.finalScore).sort((a, b) => a - b);
  const n = s.length;
  return { games: n, mean: n ? Math.round(s.reduce((a, b) => a + b, 0) / n) : null, median: n ? s[(n - 1) >> 1] : null, min: s[0] ?? null, max: s[n - 1] ?? null, atLeast9000: n ? +((100 * s.filter((x) => x >= 9000).length) / n).toFixed(1) : null, perfect: n ? +((100 * rs.filter((r) => r.summary.perfectBonusAwarded).length) / n).toFixed(1) : null };
};
const by = <K extends string>(rs: ReplayRecord[], key: (r: ReplayRecord) => K) => {
  const m: Record<string, ReplayRecord[]> = {};
  for (const r of rs) (m[key(r)] ??= []).push(r);
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, stats(v)]));
};
const completed = records.filter(done);
const summary = {
  exportedAt: new Date().toISOString(),
  historyDir: dir,
  archive: bundle.fileName,
  games: records.length,
  byOutcome: Object.fromEntries(Object.entries(records.reduce<Record<string, number>>((m, r) => ((m[r.outcome] = (m[r.outcome] ?? 0) + 1), m), {}))),
  firstGame: records[0]?.startedAt ? new Date(records[0].startedAt).toISOString() : null,
  lastGame: records.at(-1)?.savedAt ? new Date(records.at(-1)!.savedAt!).toISOString() : null,
  completedGames: stats(completed),
  completedBySource: by(completed, (r) => r.source),
  completedByEngine: by(completed, (r) => r.environment.engineId ?? 'unknown'),
  omitted: bundle.omitted,
};
writeFileSync(join(out, 'SUMMARY.json'), JSON.stringify(summary, null, 1) + '\n');
console.log(JSON.stringify(summary, null, 1));
