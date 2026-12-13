// Authored by: @greebledmind
import { after, describe, it } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLOAT_C, HOST_CC, check, clang, harness, makeOps, rng, work, type Op } from './floatOps.ts';
import { compileToRv32Objects, runRv32Objects } from '../../src/softspaceRun.ts';
import { FLOAT_BATCHES, floatBatchOps } from './floatFixtures.ts';

// CROSS-CHECK, not part of npm test: the host is not the judge of softspace (tests/aq.ts).
// Run: node --test --experimental-strip-types scripts/crosscheck/softspace-float.crosscheck.ts

after(() => rmSync(work, { recursive: true, force: true }));

describe('cross-check: the recorded aq float results against JavaScript IEEE arithmetic', () => {
  it('each recorded batch (tests/fixtures/aq-recorded/float-batch-N.json) equals JavaScript bit for bit', () => {
    for (let k = 0; k < FLOAT_BATCHES; k++) {
      const rec = JSON.parse(readFileSync(join(import.meta.dirname, `../../tests/fixtures/aq-recorded/float-batch-${k}.json`), 'utf8'));
      check(floatBatchOps(k), rec.output, `recorded batch ${k}`);
    }
  });
});

describe('softspace float: IEEE 754 in integer code', () => {
  it('a wide sweep (the same C, compiled for the host) equals JavaScript bit for bit', { skip: !HOST_CC && 'no C compiler' }, () => {
    const ops = makeOps(40_000, 12345);
    const src = join(work, 'sweep.c');
    writeFileSync(src, harness(ops, true));
    const exe = join(work, 'sweep');
    execFileSync(HOST_CC!, ['-O1', '-w', '-fno-builtin', src, FLOAT_C, '-o', exe]);
    check(ops, execFileSync(exe, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }), 'host sweep');
    assert.ok(ops.length > 500_000);
  });

  // Under the law each image must fit the RAM window, so the operations run in batches of
  // BATCH. By default: every operation once, then random edge-class operations, three batches.
  // AQ_SLOW_TESTS=1: every pair of edge classes and random operands, all batches.
  const BATCH = 240;
  void (null as unknown as Op);
  const slow = !!process.env.AQ_SLOW_TESTS;
  it(`under the RV32 word law on ParticleMemory, ${slow ? 'every edge pair and random operands' : 'a sample'} equals JavaScript bit for bit and each run rewinds exactly`, { skip: !clang && 'no riscv32 clang' }, async () => {
    const all = makeOps(slow ? 600 : 0, 1);
    const r = rng(777);
    const ops = [...new Map(all.map((o) => [`${o.code}`, o])).values()]; // one of each operation first
    if (slow) ops.push(...all);
    else while (ops.length < 3 * BATCH) ops.push(all[r() % all.length]);
    let total = 0;
    for (let at = 0; at < ops.length; at += BATCH) {
      const batch = ops.slice(at, at + BATCH);
      const src = join(work, `law${at}.c`);
      writeFileSync(src, harness(batch, false));
      const run = await runRv32Objects(compileToRv32Objects([src]), { entry: 'main', memory: 'particle' });
      assert.equal(run.end.kind, 'return', JSON.stringify(run.end, (_, v) => (typeof v === 'bigint' ? String(v) : v)));
      check(batch, new TextDecoder().decode(run.output), `word law, batch at ${at}`);
      assert.ok(run.ledger.rewind.exact, `rewind, batch at ${at}`);
      assert.equal(run.ledger.memory, 'ParticleMemory (runtime/src/memory.ts)');
      total += batch.length;
    }
    assert.equal(total, ops.length);
  });
});
