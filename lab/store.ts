import { DatabaseSync, backup } from 'node:sqlite';
import { mkdirSync, writeFileSync, renameSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { hash, baseline, registry, identity, type Candidate, type Pair } from './engine';
import { methods, type Method, type Observation } from './search';
import { finalAlpha } from './stats';
export interface Settings { workers: number; cpuTarget: number; ramMB: number; storageMB: number; maxTemperature: number; lowPower: boolean; experimentSeconds: number; runMinutes: number; checkpointSeconds: number; autoResume: boolean }
export const defaults: Settings = { workers: 2, cpuTarget: 60, ramMB: 2048, storageMB: 4096, maxTemperature: 85, lowPower: false, experimentSeconds: 1800, runMinutes: 0, checkpointSeconds: 30, autoResume: false };
export interface Campaign { id: string; name: string; parent: string; objective: string; method: Method | 'portfolio'; games: number; validationGames: number; finalGames: number; practical: number; seed: number; next: number; enabled: number; created: string }
export interface Experiment { id: string; campaign: string; candidate: Candidate; stage: string; status: string; dataset: string; seed: number; budget: number; completed: number; attempt: number; alpha: number; sourceCommit: string; created: string; updated: string; result: any; error: string | null }
export class Store {
  db: DatabaseSync;
  private transactionDepth = 0;
  constructor(public directory: string, public sourceCommit: string) {
    mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(join(directory, 'research.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
    const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
    if (version > 1) throw new Error('Database newer than application; refusing downgrade');
    if (version === 0) this.db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE kv(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE campaigns(id TEXT PRIMARY KEY,payload TEXT NOT NULL);
      CREATE TABLE datasets(id TEXT PRIMARY KEY,stage TEXT NOT NULL,seed INTEGER NOT NULL UNIQUE,budget INTEGER NOT NULL,manifestHash TEXT NOT NULL,retired INTEGER NOT NULL DEFAULT 0,frozenCandidate TEXT NOT NULL);
      CREATE TABLE experiments(id TEXT PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),candidate TEXT NOT NULL,stage TEXT NOT NULL,status TEXT NOT NULL,dataset TEXT NOT NULL UNIQUE REFERENCES datasets(id),seed INTEGER NOT NULL,budget INTEGER NOT NULL,completed INTEGER NOT NULL DEFAULT 0,attempt INTEGER NOT NULL DEFAULT 0,alpha REAL NOT NULL,sourceCommit TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,result TEXT,error TEXT);
      CREATE TABLE games(experiment TEXT NOT NULL REFERENCES experiments(id),idx INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(experiment,idx));
      CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT,time TEXT NOT NULL,kind TEXT NOT NULL,message TEXT NOT NULL,experiment TEXT);
      CREATE TABLE champions(id INTEGER PRIMARY KEY AUTOINCREMENT,engine TEXT NOT NULL,experiment TEXT NOT NULL,time TEXT NOT NULL);
      CREATE INDEX status_idx ON experiments(status,created);
      PRAGMA user_version=1; COMMIT;`);
    if (this.db.prepare('PRAGMA quick_check').get()!.quick_check !== 'ok') throw new Error('Database integrity failure; restore backup');
    if (!this.get('settings')) this.set('settings', defaults);
    if (!this.get('datasetSalt')) this.set('datasetSalt', randomBytes(16).toString('hex'));
    this.db.exec("UPDATE experiments SET status='QUEUED' WHERE status='RUNNING'");
    this.event('RECOVERY', 'Restart: interrupted experiments requeued; committed paired games retained, primary keys prevent duplication.');
  }
  transaction<T>(fn: () => T): T {
    if (this.transactionDepth) return fn();
    this.db.exec('BEGIN IMMEDIATE'); this.transactionDepth++;
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
    finally { this.transactionDepth--; }
  }
  get<T>(key: string): T | undefined { const r = this.db.prepare('SELECT value FROM kv WHERE key=?').get(key); return r ? JSON.parse(String(r.value)) as T : undefined; }
  set(key: string, value: unknown) { this.db.prepare('INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value)); }
  settings(): Settings { return { ...defaults, ...this.get<Settings>('settings') }; }
  event(kind: string, message: string, experiment: string | null = null) { this.db.prepare('INSERT INTO events(time,kind,message,experiment) VALUES(?,?,?,?)').run(new Date().toISOString(), kind, message, experiment); }
  events(limit = 100) { return this.db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(limit); }
  campaigns(): Campaign[] { return this.db.prepare('SELECT payload FROM campaigns').all().map(r => JSON.parse(String(r.payload))); }
  saveCampaign(c: Campaign) { this.db.prepare('INSERT INTO campaigns VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(c.id, JSON.stringify(c)); }
  createCampaign(input: Partial<Campaign> = {}) {
    const parent = input.parent ?? 'maze-lin-v1c', method = input.method ?? 'portfolio';
    if (!registry.includes(parent) || (method !== 'portfolio' && !methods.includes(method)) || method === 'td') throw new Error('Invalid/unimplemented campaign engine or method');
    const games = input.games ?? 32, validationGames = input.validationGames ?? 256, finalGames = input.finalGames ?? 2048;
    for (const n of [games, validationGames, finalGames]) if (!Number.isInteger(n) || n < 2 || n > 100000) throw new Error('Game budget must be integer 2..100000');
    const practical = input.practical ?? 20;
    if (!Number.isFinite(practical) || practical < 0 || practical > 1000) throw new Error('Invalid practical improvement');
    const objective = input.objective ?? 'mean';
    if (!['mean', 'tail', 'latency', 'endgame', 'value'].includes(objective)) throw new Error('Unknown objective');
    const c: Campaign = { id: randomUUID(), name: String(input.name ?? 'Expected-score research').slice(0, 120), parent, objective, method, games, validationGames, finalGames, practical, seed: 520000, next: 0, enabled: 1, created: new Date().toISOString() };
    this.saveCampaign(c); this.event('CAMPAIGN', `Created ${c.name}; objective=${objective}, parent=${parent}, practical threshold=${practical}`); return c;
  }
  experiments(limit = 250): Experiment[] { return this.db.prepare('SELECT * FROM experiments ORDER BY created DESC LIMIT ?').all(limit).map(r => this.decode(r)); }
  decode(r: any): Experiment { return { ...r, candidate: JSON.parse(r.candidate), result: r.result ? JSON.parse(r.result) : null }; }
  experiment(id: string): Experiment { const r = this.db.prepare('SELECT * FROM experiments WHERE id=?').get(id); if (!r) throw new Error('Unknown experiment'); return this.decode(r); }
  observations(campaign: string): Observation[] { return this.db.prepare("SELECT candidate,result FROM experiments WHERE campaign=? AND stage='screening' AND status='COMPLETED' ORDER BY created").all(campaign).map(r => { const result = JSON.parse(String(r.result)); return { candidate: JSON.parse(String(r.candidate)), fitness: result.comparison.mean, uncertainty: result.comparison.standardError }; }); }
  seen(campaign: string, c: Candidate) { return this.db.prepare('SELECT candidate FROM experiments WHERE campaign=?').all(campaign).some(r => JSON.parse(String(r.candidate)).id === c.id); }
  enqueue(campaign: Campaign, candidate: Candidate, stage = 'screening'): Experiment {
    const id = randomUUID(), dataset = randomUUID(), now = new Date().toISOString();
    const budget = stage === 'screening' ? campaign.games : stage === 'validation' ? campaign.validationGames : stage === 'latency' ? 3 : campaign.finalGames;
    identity(candidate); // Validate before committing a preregistration.
    return this.transaction(() => {
      const allocation = (this.get<number>('datasetCounter') ?? 0) + 1;
      this.set('datasetCounter', allocation);
      // Domain-separated, uniquely allocated streams unrelated to historical reserved seed ranges.
      let seed = parseInt(hash([this.get('datasetSalt'), stage, allocation]).slice(0, 8), 16) >>> 0;
      while (this.db.prepare('SELECT id FROM datasets WHERE seed=?').get(seed)) seed = (seed + 1) >>> 0;
      const manifest = { generator: 'repository deriveSeed + shuffledDeckIndices; reset memo per deck', stage, seed, budget, rules: identity(candidate).rules };
      const attempt = stage === 'final' ? Number(this.db.prepare("SELECT COUNT(*) AS n FROM experiments WHERE stage='final'").get()!.n) + 1 : 0;
      const alpha = stage === 'final' ? finalAlpha(attempt) : .05;
      this.db.prepare('INSERT INTO datasets VALUES(?,?,?,?,?,0,?)').run(dataset, stage, seed, budget, hash(manifest), hash(candidate));
      this.db.prepare('INSERT INTO experiments VALUES(?,?,?,?,?,?,?,?,0,0,?,?,?,?,NULL,NULL)').run(id, campaign.id, JSON.stringify(candidate), stage, 'QUEUED', dataset, seed, budget, alpha, this.sourceCommit, now, now);
      if (stage === 'final') this.set(`preregistration-${id}`, { ...manifest, candidate: identity(candidate), practical: campaign.practical, alpha, acceptance: 'fixed N; lower paired CI > practical; p10 no worse by 100; below6000 no worse by .005; 0 avoidable busts, all replays verified; live p95<=78ms, max<=150ms. Final retired on first dispatch. No interim inference or final feedback to generator.' });
      this.event('PREREGISTERED', `${stage}: ${candidate.id}, fixed N=${budget}, dataset=${dataset}, alpha=${alpha}; ${candidate.hypothesis}`, id);
      return this.experiment(id);
    });
  }
  next(): Experiment | undefined { const r = this.db.prepare("SELECT * FROM experiments WHERE status='QUEUED' ORDER BY CASE stage WHEN 'latency' THEN 0 WHEN 'final' THEN 1 WHEN 'validation' THEN 2 ELSE 3 END,created LIMIT 1").get(); return r ? this.decode(r) : undefined; }
  start(id: string) { this.transaction(() => { const e = this.experiment(id); if (e.status !== 'QUEUED') throw new Error('Experiment already claimed'); this.db.prepare("UPDATE experiments SET status='RUNNING',attempt=attempt+1,updated=? WHERE id=?").run(new Date().toISOString(), id); if (e.stage === 'final') this.db.prepare('UPDATE datasets SET retired=1 WHERE id=?').run(e.dataset); }); }
  savePair(id: string, pair: Pair) {
    this.transaction(() => {
      const e = this.experiment(id);
      if (e.status !== 'RUNNING' || pair.seed !== e.seed || pair.index < 0 || pair.index >= e.budget) throw new Error('Invalid checkpoint');
      this.db.prepare('INSERT INTO games VALUES(?,?,?)').run(id, pair.index, JSON.stringify(pair));
      this.db.prepare('UPDATE experiments SET completed=completed+1,updated=? WHERE id=?').run(new Date().toISOString(), id);
      this.set('lastCheckpoint', new Date().toISOString());
    });
  }
  pairs(id: string): Pair[] { return this.db.prepare('SELECT payload FROM games WHERE experiment=? ORDER BY idx').all(id).map(r => JSON.parse(String(r.payload))); }
  indices(id: string): Set<number> { return new Set(this.db.prepare('SELECT idx FROM games WHERE experiment=?').all(id).map(r => Number(r.idx))); }
  finish(id: string, status: string, result: unknown = null, error: string | null = null) { this.db.prepare('UPDATE experiments SET status=?,result=?,error=?,updated=? WHERE id=?').run(status, result === null ? null : JSON.stringify(result), error, new Date().toISOString(), id); this.event(status, error ?? String((result as any)?.decision ?? 'Experiment checkpoint retained'), id); }
  champion() { return this.db.prepare('SELECT * FROM champions ORDER BY id DESC LIMIT 1').get() ?? { engine: JSON.stringify(baseline()), experiment: null }; }
  promote(e: Experiment) { this.db.prepare('INSERT INTO champions(engine,experiment,time) VALUES(?,?,?)').run(JSON.stringify(e.candidate), e.id, new Date().toISOString()); this.event('CHAMPION', `${e.candidate.id}: research only; production is never modified.`, e.id); }
  rollback() { const previous = this.db.prepare('SELECT * FROM champions ORDER BY id DESC LIMIT 1 OFFSET 1').get(); this.db.prepare('INSERT INTO champions(engine,experiment,time) VALUES(?,?,?)').run(String(previous?.engine ?? JSON.stringify(baseline())), String(previous?.experiment ?? 'manual-baseline'), new Date().toISOString()); this.event('ROLLBACK', 'Research champion rolled back; production unchanged.'); }
  checkpoint() { this.db.exec('PRAGMA wal_checkpoint(PASSIVE)'); }
  async backup() { const target = join(this.directory, 'backup.sqlite'); await backup(this.db, target); this.event('BACKUP', 'Consistent SQLite backup created'); return target; }
  export() { const output = { version: 1, exported: new Date().toISOString(), sourceCommit: this.sourceCommit, settings: this.settings(), campaigns: this.campaigns(), experiments: this.experiments(100000).map(e => ({ ...e, datasetManifest: this.db.prepare('SELECT * FROM datasets WHERE id=?').get(e.dataset), preregistration: this.get(`preregistration-${e.id}`), games: e.stage === 'final' && e.status !== 'COMPLETED' ? 'SEALED UNTIL FIXED SAMPLE COMPLETE' : this.pairs(e.id) })), events: this.events(100000), champion: this.champion() }; const path = join(this.directory, 'export.json'); writeFileSync(path + '.tmp', JSON.stringify(output)); renameSync(path + '.tmp', path); return output; }
  close() { this.checkpoint(); this.db.close(); }
}
export function readLedger(path: string) { return JSON.parse(readFileSync(path, 'utf8')); }
