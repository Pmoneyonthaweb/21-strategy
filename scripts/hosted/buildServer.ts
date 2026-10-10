/**
 * Bundle the server and its engine worker with esbuild: server/dist/index.js + server/dist/engineWorker.js.
 * Node built-ins and npm packages stay external (installed on the host); the engine code under src/ is bundled in.
 *
 *   npx tsx scripts/hosted/buildServer.ts
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync, cpSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
const out = path.join(root, 'server', 'dist');
mkdirSync(out, { recursive: true });

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
// runtime dependencies stay external (installed on the host); embedded-postgres is a dev-only dynamic import (DEV_INMEMORY)
const external = [...Object.keys(pkg.dependencies ?? {}), 'embedded-postgres', '@embedded-postgres/*'];

const common = {
  bundle: true,
  platform: 'node' as const,
  format: 'esm' as const,
  target: 'node22',
  sourcemap: false,
  minify: false,
  legalComments: 'none' as const,
  external,
  logLevel: 'info' as const,
  define: { 'import.meta.env.PROD': 'true', 'import.meta.env.DEV': 'false' },
};

await build({ ...common, entryPoints: [path.join(root, 'server', 'src', 'index.ts')], outfile: path.join(out, 'index.js') });
await build({ ...common, entryPoints: [path.join(root, 'server', 'src', 'engine', 'worker.ts')], outfile: path.join(out, 'engineWorker.js') });
await build({ ...common, entryPoints: [path.join(root, 'server', 'src', 'cli', 'bootstrapOwner.ts')], outfile: path.join(out, 'bootstrapOwner.js') });
await build({ ...common, entryPoints: [path.join(root, 'server', 'src', 'cli', 'migrate.ts')], outfile: path.join(out, 'migrate.js') });

// the SQL migrations ship next to the bundle (the runner reads them from disk)
cpSync(path.join(root, 'server', 'src', 'db', 'migrations'), path.join(out, 'migrations'), { recursive: true });
writeFileSync(path.join(out, 'package.json'), JSON.stringify({ type: 'module', private: true }, null, 2));
console.log(`server bundle written to ${out}`);
