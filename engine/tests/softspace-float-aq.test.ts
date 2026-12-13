// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, SLOW, assertExactOnParticle, assertNestedAgrees, outcome, recorded, softspaceRun } from './aq.js';

// IEEE 754 binary32/binary64 in integer code (runtime/softspace/libc/softspace_float.c), run
// through `aq` under the RV32 word law on ParticleMemory. The evidence is softspace's own:
//   - the program checks laws of IEEE arithmetic on itself (tests/fixtures/float/float_laws.c);
//   - a nested run (the program inside rv32_nest.c, itself under the law) agrees with the direct run;
//   - the operation batches reproduce their recorded aq results.
// A comparison with the host's IEEE arithmetic is a cross-check outside this suite:
// scripts/crosscheck/softspace-float.crosscheck.ts.

const clang = findToolchain().clang;
const FIX = join(ENGINE, 'tests/fixtures/float');

describe('softspace float: IEEE 754 in integer code, run through aq', () => {
  it('the laws of IEEE arithmetic hold, checked by the program itself under the law', { skip: !clang && 'no riscv32 clang' }, () => {
    const run = softspaceRun([join(FIX, 'float_laws.c')]);
    assertExactOnParticle(run, 'float_laws');
    assert.equal(run.text, 'float laws: 0 failed\n', run.text);
    assert.deepEqual(run.end, { kind: 'return', value: 0, signed: 0 });
  });

  it('every operation once (one-of-each.c) reproduces its recorded aq result', { skip: !clang && 'no riscv32 clang' }, () => {
    const run = softspaceRun([join(FIX, 'one-of-each.c')]);
    assertExactOnParticle(run, 'one-of-each');
    recorded('float-one-of-each', outcome(run));
  });

  it(`each batch of 240 operations reproduces its recorded aq result${SLOW ? '' : ' (batch 0; all with AQ_SLOW_TESTS=1)'}`, { skip: !clang && 'no riscv32 clang' }, () => {
    for (const k of SLOW ? [0, 1, 2] : [0]) {
      const run = softspaceRun([join(FIX, `batch-${k}.c`)]);
      assertExactOnParticle(run, `batch ${k}`);
      assert.equal(run.text.trim().split('\n').length, 240, 'one result per operation');
      recorded(`float-batch-${k}`, outcome(run));
    }
  });

  it('nested: every operation once, run inside rv32_nest.c under the law, agrees with the direct run', { skip: !clang && 'no riscv32 clang' }, () => {
    const file = join(FIX, 'one-of-each.c');
    assertNestedAgrees(softspaceRun([file]), softspaceRun([file], { nested: true }), 'one-of-each');
  });

  it('negative_control: a recording with one result bit changed is refused', { skip: !clang && 'no riscv32 clang' }, () => {
    const run = softspaceRun([join(FIX, 'one-of-each.c')]);
    const o = outcome(run);
    const flipped = { ...o, output: o.output.replace(/^(.{15})(.)/, (_, a: string, c: string) => a + (c === '0' ? '1' : '0')) };
    assert.notEqual(flipped.output, o.output);
    if (!process.env.AQ_RECORD) assert.throws(() => recorded('float-one-of-each', flipped), /differs from its recorded result/);
  });
});
