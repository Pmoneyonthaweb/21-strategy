import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
if (+process.versions.node.split('.')[0] < 24) throw new Error('Install Node 24.15 or newer (built-in SQLite required).');
if (!existsSync(new URL('./dist/server.mjs', import.meta.url))) execFileSync(process.execPath, ['lab/build.mjs'], { cwd: root, stdio: 'inherit' });
const child = spawn(process.execPath, ['lab/dist/server.mjs'], { cwd: root, stdio: 'inherit', env: process.env });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', code => { process.exitCode = code ?? 1; });
