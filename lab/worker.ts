import { playPair, type Candidate } from './engine';
import { train, type TrainingPlan } from './training';
import { setPriority, constants } from 'node:os';
try { setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* Unsupported on some systems; controller reports best effort. */ }
const heartbeat = () => process.send?.({ heartbeat: true, rss: process.memoryUsage().rss, cumulativeCpu: process.cpuUsage(), at: Date.now() });
setInterval(heartbeat, 2000).unref();
process.on('message', (job: { id: string; candidate: Candidate; seed: number; index: number; live: boolean; training?: TrainingPlan }) => {
  const cpu = process.cpuUsage(), start = performance.now();
  try {
    if (job.training) { const training = train(job.training, heartbeat); process.send?.({ id: job.id, training, rss: process.memoryUsage().rss, cumulativeCpu: process.cpuUsage(), cpu: process.cpuUsage(cpu), elapsedMs: performance.now() - start }); return; }
    const pair = playPair(job.candidate, job.seed, job.index, job.live, heartbeat);
    process.send?.({ id: job.id, index: job.index, pair, rss: process.memoryUsage().rss, cumulativeCpu: process.cpuUsage(), cpu: process.cpuUsage(cpu), elapsedMs: performance.now() - start });
  } catch (e) { process.send?.({ id: job.id, index: job.index, error: e instanceof Error ? e.stack : String(e), rss: process.memoryUsage().rss, cumulativeCpu: process.cpuUsage() }); }
});
process.on('disconnect', () => process.exit(0));
