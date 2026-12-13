// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, SLOW, aq, assertExactOnParticle, assertNestedAgrees, outcome, recorded, softspaceRun } from './aq.js';

// The small C library (runtime/softspace/libc): printf and the string, memory and 64-bit
// helpers, linked by the native linker, run through `aq` under the RV32 word law on
// ParticleMemory. Evidence: the exit status the program computes, the exact rewind, a nested
// run that agrees with the direct one, and the recorded aq results. The comparison with the
// host's printf is a cross-check outside this suite: scripts/crosscheck/softspace-libc.crosscheck.ts.

const clang = findToolchain().clang;
const LIBC_FIX = join(ENGINE, 'tests/fixtures/libc');

describe('softspace C library, run through aq', () => {
  it('output leaves only as a Highwayman frame: the payload verifies under the run\'s key; negative_control: a byte stored to the UART directly is refused', { skip: !clang && 'no riscv32 clang' }, () => {
    const ok = softspaceRun([join(ENGINE, 'tests/fixtures/libc/formats.c')]);
    const e = ok.egress;
    assert.ok(e.sealed && e.verified, 'the frame verifies');
    assert.equal(e.frameBytes, 88);
    assert.equal(e.payloadBytes, Buffer.byteLength(ok.text));
    assert.equal(e.intermediateEgressBytes, 0);
    const raw = aq(['softspace', 'run', '--isa', 'rv32', join(ENGINE, 'tests/fixtures/libc/raw_uart.c')]);
    assert.equal(raw.status, 1);
    assert.match(raw.stderr, /egress refused: 1 intermediate egress byte/);
    assert.equal(raw.stdout.toString('utf8'), '', 'nothing is released from a refused run');
  });

  it('printf, snprintf and the string, memory and 64-bit helpers: status 3 and the recorded aq output', { skip: !clang && 'no riscv32 clang' }, () => {
    const run = softspaceRun([join(LIBC_FIX, 'formats.c')]);
    assertExactOnParticle(run, 'formats.c');
    assert.equal(run.status, 3);
    recorded('libc-formats', outcome(run));
  });

  it('nested: formats.c run inside rv32_nest.c under the law agrees with the direct run', { skip: !clang && 'no riscv32 clang' }, () => {
    const file = join(LIBC_FIX, 'formats.c');
    assertNestedAgrees(softspaceRun([file]), softspaceRun([file], { nested: true }), 'formats.c');
  });

  it('%f and %e: exact decimal values, rounded once; the recorded aq output', { skip: !clang && 'no riscv32 clang' }, () => {
    const run = softspaceRun([join(LIBC_FIX, 'float_formats.c')], { maxSteps: 20_000_000 });
    assertExactOnParticle(run, 'float_formats.c');
    assert.equal(run.status, 0);
    recorded('libc-float-formats', outcome(run));
  });

  // the training examples: tests/fixtures/training-examples
  const examples = resolve(ENGINE, 'tests/fixtures/training-examples');
  const names = existsSync(examples) ? readdirSync(examples).filter((f) => /^0[1-46]_.*\.c$/.test(f)).sort() : [];
  for (const name of names) {
    const slow = false; // example 04 (19 million instructions) was slow under the JavaScript law; the native law runs it in milliseconds
    it(`training example ${name}: the recorded aq output and an exact rewind`, { skip: !clang ? 'no riscv32 clang' : slow && !SLOW ? 'slow (AQ_SLOW_TESTS=1)' : false }, () => {
      const run = softspaceRun([join(examples, name)]);
      assertExactOnParticle(run, name);
      assert.equal(run.end.kind, 'return');
      recorded(`example-${name.replace(/\.c$/, '')}`, outcome(run));
    });
  }
});
