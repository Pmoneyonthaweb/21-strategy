/**
 * Persistent supervisor for an unattended discovery campaign.
 *
 * Start it once (normally through launchd) and it owns the output directory:
 *
 *   - no campaign state      -> start the configured campaign
 *   - status running         -> run/resume; the runner skips completed pairs
 *   - status stopped         -> wait for `cli.ts resume` (does not exit, so the
 *                               launchd service can pick the campaign back up)
 *   - complete/champion/     -> terminal; exit 0 and let the service pause
 *     budget-exhausted
 *   - runner error           -> retry with exponential backoff; checkpoints are
 *                               per pair, so a crash loses at most one pair
 *
 * The supervisor writes `runner.lock` while alive and `runner.json` with its
 * own status. The campaign writes `heartbeat.json` on every transition.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { loadState, runCampaign, startCampaign, statePath } from './campaign';
import { acquireRunnerLock, releaseRunnerLock, writeRunnerState } from './runner';

const TERMINAL = new Set(['complete', 'champion', 'budget-exhausted']);

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function flag(argv: string[], name: string): boolean {
  return argv.includes(`--${name}`);
}

function log(message: string): void {
  console.log(`[supervisor ${new Date().toISOString()}] ${message}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const configPath = resolve(arg(argv, 'config') ?? 'lab/experiments/discovery-continuous-24h.json');
  const outDir = resolve(arg(argv, 'out') ?? 'lab/runtime/discovery-continuous-24h');
  const pollMs = Math.max(1_000, Number(arg(argv, 'poll-seconds') ?? 15) * 1_000);
  const maxBackoffMs = Math.max(pollMs, Number(arg(argv, 'max-backoff-seconds') ?? 300) * 1_000);
  const once = flag(argv, 'once');
  if (!existsSync(configPath)) throw new Error(`Config not found: ${configPath}`);

  mkdirSync(outDir, { recursive: true });
  const lock = acquireRunnerLock(outDir, configPath);
  log(`supervisor pid ${process.pid} on ${hostname()} for ${outDir}`);
  log(`campaign config ${configPath}`);

  let attempt = 0;
  const startedAt = lock.startedAt;
  const writeState = (status: 'running' | 'paused' | 'error' | 'terminal', lastError?: string): void => {
    const state = {
      schema: 'decision-lab-runner-state-v1' as const,
      pid: process.pid,
      host: hostname(),
      startedAt,
      updatedAt: new Date().toISOString(),
      status,
      configPath,
      outDir,
      attempt,
      ...(lastError ? { lastError } : {}),
    };
    writeRunnerState(outDir, state);
  };

  try {
    for (;;) {
      writeState('running');
      try {
        if (!existsSync(statePath(outDir))) {
          log('no campaign state; starting');
          startCampaign(configPath, outDir);
        } else {
          const state = loadState(outDir);
          if (state.status === 'stopped') {
            log('campaign stopped; waiting for resume (service stays loaded)');
            writeState('paused');
            if (once) return;
            await sleep(pollMs);
            continue;
          }
          if (TERMINAL.has(state.status)) {
            log(`campaign is ${state.status}; supervisor pausing`);
            writeState('terminal');
            return;
          }
          log(`campaign ${state.id} is ${state.status} in ${state.phase}; running`);
          runCampaign(outDir);
        }
        attempt = 0;
      } catch (error) {
        attempt += 1;
        const message = error instanceof Error ? error.message : String(error);
        const backoff = Math.min(maxBackoffMs, pollMs * 2 ** Math.min(attempt, 6));
        log(`error (attempt ${attempt}): ${message}; retrying in ${(backoff / 1_000).toFixed(0)} s`);
        writeState('error', message);
        if (once) throw error;
        await sleep(backoff);
        continue;
      }
      if (once) return;
      // A normal return means the campaign stopped or finished; loop so the
      // next state transition (stopped -> running after resume) is observed.
      await sleep(pollMs);
    }
  } finally {
    releaseRunnerLock(outDir);
  }
}

main().catch((error) => {
  console.error(`[supervisor] fatal: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
