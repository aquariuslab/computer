// Authored by: @greebledmind
// npm test: every compiled test except the original tests that judge softspace by comparing it
// with the host (the RV32 reference simulator, JavaScript's arithmetic, a BigInt reference, the
// host's printf, llvm-objcopy). Those files are kept unchanged and run with `npm run test:all`;
// their softspace-judged versions are the tests/*-aq.test.ts files beside them.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_COMPARED = new Set([
  'softspace-float', 'softspace-math', 'softspace-libc', 'softspace-run', 'softspace-link', 'compile-program-stage', 'rv32-word-law',
].map((n) => `${n}.test.js`));

const dir = join(dirname(fileURLToPath(import.meta.url)), '../dist-tests/tests');
const files = readdirSync(dir).filter((f) => f.endsWith('.test.js') && !HOST_COMPARED.has(f)).sort().map((f) => join(dir, f));
const r = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], { stdio: 'inherit' });
process.exit(r.status ?? 1);
