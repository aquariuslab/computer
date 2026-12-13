// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileToRv32Objects, findToolchain, runRv32Objects } from '../../src/softspaceRun.ts';

// CROSS-CHECK, not part of npm test: the host is not the judge of softspace (tests/aq.ts).
// Run: node --test --experimental-strip-types scripts/crosscheck/softspace-libc.crosscheck.ts
// It also compares each recorded aq result (tests/fixtures/aq-recorded/libc-*.json) with the host's output.
//
// The small C library (runtime/softspace/libc): printf and the string, memory and 64-bit
// helpers, linked by the native linker, under the RV32 word law; output equal to the host's.

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const clang = findToolchain().clang;
const HOST_CC = ['/usr/bin/cc', clang].find((c) => !!c && existsSync(c));
const work = mkdtempSync(join(tmpdir(), 'aq-libc-'));
after(() => rmSync(work, { recursive: true, force: true }));

/** The program's output on the host (the reference for what its source defines). */
function hostRun(file: string): { out: string; status: number } {
  const exe = join(work, file.split('/').pop()!.replace(/\.c$/, ''));
  execFileSync(HOST_CC!, ['-O1', '-std=c11', '-w', file, '-o', exe]);
  const r = spawnSync(exe, { encoding: 'utf8' });
  return { out: r.stdout, status: r.status ?? -1 };
}

async function lawRun(file: string, opts: { memory?: 'map' | 'particle'; maxSteps?: number } = {}) {
  const r = await runRv32Objects(compileToRv32Objects([file]), { entry: 'main', ...opts });
  if (r.end.kind !== 'return') throw new Error(`the program did not return: ${JSON.stringify(r.end, (_, v) => (typeof v === 'bigint' ? String(v) : v))}`);
  return { out: new TextDecoder().decode(r.output), status: r.end.kind === 'return' ? r.end.value & 0xff : -1, ledger: r.ledger };
}

describe('cross-check: recorded aq libc results against the host build', () => {
  for (const [rec, fix] of [['libc-formats', 'formats.c'], ['libc-float-formats', 'float_formats.c']]) {
    it(`${rec} equals the host's output`, { skip: !HOST_CC && 'no compiler' }, () => {
      const r = JSON.parse(readFileSync(join(ENGINE, `tests/fixtures/aq-recorded/${rec}.json`), 'utf8'));
      const host = hostRun(join(ENGINE, 'tests/fixtures/libc', fix));
      assert.equal(r.output, host.out);
      assert.equal(r.status, host.status);
    });
  }
});

describe('softspace C library under the RV32 word law', () => {
  it('printf, snprintf and the string, memory and 64-bit helpers give the host\'s output', { skip: (!clang || !HOST_CC) && 'no compiler' }, async () => {
    const file = join(ENGINE, 'tests/fixtures/libc/formats.c');
    const host = hostRun(file);
    const law = await lawRun(file);
    assert.equal(law.out, host.out);
    assert.equal(law.status, 3);
    assert.ok(law.ledger.rewind.exact);
  });

  it('%f and %e equal the host printf: exact decimal values, rounded once', { skip: (!clang || !HOST_CC) && 'no compiler' }, async () => {
    const file = join(ENGINE, 'tests/fixtures/libc/float_formats.c');
    const host = hostRun(file);
    const law = await lawRun(file, { memory: 'map', maxSteps: 2e7 });
    assert.equal(law.out, host.out);
    assert.equal(law.status, 0);
    assert.ok(law.ledger.rewind.exact);
  });

  // the training examples: tests/fixtures/training-examples
  const examples = resolve(ENGINE, 'tests/fixtures/training-examples');
  const names = existsSync(examples) ? readdirSync(examples).filter((f) => /^0[1-46]_.*\.c$/.test(f)).sort() : [];
  for (const name of names) {
    const slow = name.startsWith('04'); // 19 million instructions: run with AQ_SLOW_TESTS=1
    it(`training example ${name} prints what its source defines and rewinds exactly`, { skip: (!clang || !HOST_CC) ? 'no compiler' : slow && !process.env.AQ_SLOW_TESTS ? 'slow (AQ_SLOW_TESTS=1)' : false }, async () => {
      const file = join(examples, name);
      const host = hostRun(file);
      const law = await lawRun(file);
      assert.equal(law.out, host.out);
      assert.equal(law.status, host.status);
      assert.ok(law.ledger.rewind.exact);
    });
  }
});
