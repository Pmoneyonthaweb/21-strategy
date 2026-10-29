import { playPair, type Candidate } from './engine';
import { setPriority, constants } from 'node:os';
try { setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* Unsupported on some systems; controller reports best effort. */ }
process.on('message', (job: { id: string; candidate: Candidate; seed: number; index: number; live: boolean }) => {
  const cpu = process.cpuUsage(), start = performance.now();
  try {
    const pair = playPair(job.candidate, job.seed, job.index, job.live);
    process.send?.({ id: job.id, pair, rss: process.memoryUsage().rss, cpu: process.cpuUsage(cpu), elapsedMs: performance.now() - start });
  } catch (e) { process.send?.({ id: job.id, error: e instanceof Error ? e.stack : String(e), rss: process.memoryUsage().rss }); }
});
process.on('disconnect', () => process.exit(0));
