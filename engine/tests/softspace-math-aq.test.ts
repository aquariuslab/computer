// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, SLOW, assertExactOnParticle, assertNestedAgrees, outcome, recorded, softspaceRun } from './aq.js';

// sqrt, sin, cos, log2 and log10 (runtime/softspace/libc/softspace_math.c), run through `aq`
// under the RV32 word law on ParticleMemory. The evidence is softspace's own:
//   - the program checks the functions' laws on itself (tests/fixtures/math/math_laws.c),
//     including that sqrt is correctly rounded, by exact integer arithmetic in the run;
//   - a nested run agrees with the direct run;
//   - the batches reproduce their recorded aq results.
// The comparison with an exact BigInt reference is a cross-check outside this suite:
// scripts/crosscheck/softspace-math.crosscheck.ts.

const clang = findToolchain().clang;
const FIX = join(ENGINE, 'tests/fixtures/math');
const STEPS = 200_000_000;

describe('softspace math functions, run through aq', () => {
  it('the laws of sqrt, sin, cos, log2 and log10 hold, checked by the program itself under the law', { skip: !clang && 'no riscv32 clang' }, () => {
    const run = softspaceRun([join(FIX, 'math_laws.c')], { maxSteps: STEPS });
    assertExactOnParticle(run, 'math_laws');
    assert.equal(run.text, 'math laws: 0 failed\n', run.text);
  });

  it(`each batch of 220 calls reproduces its recorded aq result${SLOW ? '' : ' (batch 0; all with AQ_SLOW_TESTS=1)'}`, { skip: !clang && 'no riscv32 clang' }, () => {
    for (const k of SLOW ? [0, 1, 2, 3] : [0]) {
      const run = softspaceRun([join(FIX, `batch-${k}.c`)], { maxSteps: STEPS });
      assertExactOnParticle(run, `batch ${k}`);
      recorded(`math-batch-${k}`, outcome(run));
    }
  });

  it('nested: a few calls of each function, run inside rv32_nest.c under the law, agree with the direct run', { skip: !clang && 'no riscv32 clang' }, () => {
    const file = join(FIX, 'math_few.c');
    assertNestedAgrees(softspaceRun([file], { maxSteps: STEPS }), softspaceRun([file], { nested: true, maxSteps: STEPS }), 'math_few');
  });
});
