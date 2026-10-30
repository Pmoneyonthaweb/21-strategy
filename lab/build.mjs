import { buildSync } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const inputs = [];
function sourceFiles(path) { for (const entry of readdirSync(path, { withFileTypes: true })) { const p = path + '/' + entry.name; if (entry.isDirectory()) { if (!entry.name.startsWith('runtime') && !['dist', '.verify', 'desktop', 'evidence', 'tests'].includes(entry.name)) sourceFiles(p); } else if (/\.(ts|tsx|mjs)$/.test(p) || (p.endsWith('.json') && !p.endsWith('/WORK_LEDGER.json'))) inputs.push(p); } }
for (const path of ['lab', 'src', 'scripts']) sourceFiles(path);
const sourceHash = createHash('sha256');
for (const path of inputs.sort()) sourceHash.update(path + '\0').update(readFileSync(path)).update('\0');
const fingerprint = sourceHash.digest('hex');
const out = 'lab/dist';
mkdirSync(out + '/ui', { recursive: true });
for (const name of ['server', 'worker', 'verify', 'upgrade']) buildSync({ absWorkingDir: process.cwd(), entryPoints: [`lab/${name}.ts`], outfile: `${out}/${name}.mjs`, bundle: true, tsconfigRaw: { compilerOptions: { jsx: 'react-jsx', target: 'ES2022' } }, platform: 'node', format: 'esm', target: 'node24', sourcemap: false, define: { __LAB_SOURCE_HASH__: JSON.stringify(fingerprint) } });
buildSync({ absWorkingDir: process.cwd(), entryPoints: ['lab/ui/main.tsx'], outfile: `${out}/ui/main.js`, bundle: true, tsconfigRaw: { compilerOptions: { jsx: 'react-jsx', target: 'ES2022' } }, platform: 'browser', format: 'esm', target: 'es2022', minify: true, define: { 'process.env.NODE_ENV': '"production"' } });
copyFileSync('lab/ui/index.html', out + '/ui/index.html');
writeFileSync(out + '/build.json', JSON.stringify({ app: '52 Research Lab', version: '0.2.0', sourceHash: fingerprint, workingTreeDirty: !!execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(), sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), builtAt: new Date().toISOString(), node: process.version }));
console.log('Built standalone local backend, worker, verifier and dashboard. No network runtime dependencies.');
