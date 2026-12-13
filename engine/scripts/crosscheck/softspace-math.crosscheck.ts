// Authored by: @greebledmind
import { after, describe, it } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOST_CC, LIBC, MATH_ENGINE, OPS, check, clang, harness, cases, mathBatches, report, slow, work, type Stats } from './mathOps.ts';
import { compileToRv32Objects, runRv32Objects } from '../../src/softspaceRun.ts';

// CROSS-CHECK, not part of npm test: the host is not the judge of softspace (tests/aq.ts).
// Run: node --test --experimental-strip-types scripts/crosscheck/softspace-math.crosscheck.ts
// It compares the recorded aq results of tests/fixtures/math with an exact BigInt reference
// computed here; a difference is a question to investigate by a run, not a failing test.

after(() => rmSync(work, { recursive: true, force: true }));

describe('cross-check: the recorded aq math results against an exact BigInt reference', () => {
  it('each recorded batch is within 0.5 + 2^-8 ulp (sqrt bit for bit)', () => {
    mathBatches().forEach((b, k) => {
      const rec = JSON.parse(readFileSync(join(MATH_ENGINE, `tests/fixtures/aq-recorded/math-batch-${k}.json`), 'utf8'));
      report(`recorded batch ${k}`, check(b, rec.output, `recorded batch ${k}`));
    });
  });
});

describe('softspace math functions', () => {
  it('host build of the same C (cross-check): every result within the promise', { skip: !HOST_CC && 'no C compiler' }, () => {
    const cs = cases(slow ? 20_000 : 2_000, 4242);
    const src = join(work, 'host.c');
    writeFileSync(src, harness(cs));
    const exe = join(work, 'host');
    execFileSync(HOST_CC!, ['-O1', '-w', '-fno-builtin', src, join(LIBC, 'softspace_math.c'), '-o', exe]);
    report('host', check(cs, execFileSync(exe, { encoding: 'utf8', maxBuffer: 64 << 20 }), 'host build'));
  });

  const BATCH = 220;
  it(`under the RV32 word law on ParticleMemory: ${slow ? 'all edge cases and random operands' : 'edge cases and a random sample'}, each run rewinding exactly`, { skip: !clang && 'no riscv32 clang' }, async () => {
    const cs = cases(slow ? 400 : 40, 99);
    const totals: Stats[] = OPS.map(() => ({ n: 0, max: 0, at: 0, correctlyRounded: 0 }));
    for (let at = 0; at < cs.length; at += BATCH) {
      const batch = cs.slice(at, at + BATCH);
      const src = join(work, `law${at}.c`);
      writeFileSync(src, harness(batch));
      const run = await runRv32Objects(compileToRv32Objects([src]), { entry: 'main', memory: 'particle', maxSteps: 2e7 });
      assert.equal(run.end.kind, 'return');
      assert.ok(run.ledger.rewind.exact, `rewind, batch at ${at}`);
      check(batch, new TextDecoder().decode(run.output), `word law, batch at ${at}`).forEach((s, i) => {
        const t = totals[i];
        t.n += s.n; t.correctlyRounded += s.correctlyRounded;
        if (s.max > t.max) { t.max = s.max; t.at = s.at; }
      });
    }
    report('word law', totals);
  });
});
