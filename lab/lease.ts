import { mkdirSync, readFileSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';

/** Local-filesystem lease. A live/reused PID is never stolen, even if its heartbeat is old.
 * Not a distributed/network-filesystem lock. Missing/corrupt owners require manual review. */
export class Lease {
  readonly token = randomUUID();
  readonly path: string;
  readonly owner = { pid: process.pid, host: hostname(), token: this.token, started: new Date().toISOString() };
  private timer?: ReturnType<typeof setInterval>;
  constructor(directory: string) {
    this.path = join(directory, 'controller.lock');
    try { mkdirSync(this.path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let prior: { pid: number; host: string; token: string };
      try { prior = JSON.parse(readFileSync(join(this.path, 'owner.json'), 'utf8')); }
      catch { throw new Error('Controller lock incomplete/corrupt; inspect owner before removing controller.lock'); }
      if (prior.host !== hostname() || !Number.isInteger(prior.pid) || prior.pid <= 0) throw new Error('Controller lease belongs to another/unknown host; manual review required');
      let dead = false;
      try { process.kill(prior.pid, 0); } catch (e) { dead = (e as NodeJS.ErrnoException).code === 'ESRCH'; }
      if (!dead) throw new Error(`Controller already owns database (PID ${prior.pid}); live or reused PIDs are never stolen`);
      const reclaim = this.path + '.reclaim';
      mkdirSync(reclaim); // Competing reclaimers fail closed; crashed reclaim requires manual review.
      try {
        const observed = JSON.parse(readFileSync(join(this.path, 'owner.json'), 'utf8'));
        if (observed.token !== prior.token) throw new Error('Controller lease changed; retry');
        const stale = this.path + '.stale-' + prior.token;
        renameSync(this.path, stale);
        mkdirSync(this.path);
        rmSync(stale, { recursive: true });
      } finally { rmSync(reclaim, { recursive: true }); }
    }
    writeFileSync(join(this.path, 'owner.json'), JSON.stringify(this.owner), { flag: 'wx' });
    this.beat();
    this.timer = setInterval(() => this.beat(), 2000); this.timer.unref();
  }
  beat() { writeFileSync(join(this.path, 'heartbeat.json'), JSON.stringify({ ...this.owner, heartbeat: new Date().toISOString() })); }
  close() {
    if (this.timer) clearInterval(this.timer);
    const owner = JSON.parse(readFileSync(join(this.path, 'owner.json'), 'utf8'));
    if (owner.token !== this.token) throw new Error('Lost controller lease; refusing removal');
    rmSync(this.path, { recursive: true });
  }
}
