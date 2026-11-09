/**
 * Discovery campaign command line.
 *
 *   start   --config <file> --out <dir>   create and run a new campaign
 *   run     --out <dir>                   continue a running campaign
 *   resume  --out <dir>                   continue a stopped campaign
 *   status  --out <dir>                   print progress, spend and champion
 *   stop    --out <dir>                   write a stop marker; checkpoints stay
 *
 * Everything is offline: the default engine, the live app and the archived
 * evidence are not touched.
 */
import { requestResume, resumeCampaign, runCampaign, startCampaign, statusCampaign, stopCampaign } from './campaign';
import { supervisorPid } from './runner';

function usage(): void {
  console.log(
    [
      'usage: tsx lab/research/discovery/cli.ts <command> [args]',
      '',
      'commands:',
      '  start   --config <file> --out <dir>   create a campaign and run it',
      '  run     --out <dir>                   continue a running campaign',
      '  resume  --out <dir>                   continue a stopped campaign',
      '  status  --out <dir>                   progress, spend, generations, champion',
      '  stop    --out <dir>                   stop before the next job; checkpoints stay',
    ].join('\n'),
  );
}

function main(): void {
  const argv = process.argv.slice(2);
  const command = argv[0] ?? 'help';
  const args: Record<string, string | boolean> = {};
  for (let i = 1; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith('--')) throw new Error(`Unexpected argument "${token}"`);
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i++;
    }
  }
  const str = (key: string): string => {
    const v = args[key];
    if (typeof v !== 'string') throw new Error(`Missing --${key}`);
    return v;
  };
  switch (command) {
    case 'start': {
      const state = startCampaign(str('config'), str('out'));
      console.log(`[discover] status ${state.status} phase ${state.phase}`);
      return;
    }
    case 'run': {
      const state = runCampaign(str('out'));
      console.log(`[discover] status ${state.status} phase ${state.phase}`);
      return;
    }
    case 'resume': {
      const out = str('out');
      const pid = supervisorPid(out);
      if (pid !== null) {
        // A launchd supervisor owns the directory; hand the campaign back to it
        // instead of starting a second runner that could share shard files.
        const state = requestResume(out);
        console.log(`[discover] resume requested; supervisor pid ${pid} will continue within its poll interval`);
        console.log(`[discover] status ${state.status} phase ${state.phase}`);
        return;
      }
      const state = resumeCampaign(out);
      console.log(`[discover] status ${state.status} phase ${state.phase}`);
      return;
    }
    case 'status':
      statusCampaign(str('out'));
      return;
    case 'stop':
      stopCampaign(str('out'));
      return;
    case 'help':
    case '--help':
      usage();
      return;
    default:
      usage();
      process.exitCode = 1;
  }
}

main();
