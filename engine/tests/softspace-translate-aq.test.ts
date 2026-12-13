// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, aq } from './aq.js';

// The binary translated to native (src/softspaceRunTranslate.ts; Wolfram eq. 23) under the contract final:
// the inputs are retained (SsVault epoch 1), no history of steps is kept, and the code runs as compiled
// blocks loaded from the cache. Evidence from runs through `aq`: on its first use the host runs the program
// twice, translated and then interpreted, and the end states (window, registers, pc), outputs and
// instruction counts must be equal; the same run with the translation off gives the same result; and an
// altered translation is refused.

const clang = findToolchain().clang;
const EX = resolve(ENGINE, 'tests/fixtures/training-examples');
const dir = mkdtempSync(join(tmpdir(), 'aq-translate-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));
type Ledger = { instructions: number; peakHistoryBits: number; rewind: { exact: boolean }; reversal?: string; translated?: { instructions: number; interpreted: number; checkedAgainstInterpreter?: boolean }; forwardMs?: number };
const run = (file: string, env: Record<string, string>) => {
  const r = aq(['softspace', 'run', '--isa', 'rv32', '--json', '--contract', 'final', file], { env: { AQ_TRANSLATE_DIR: dir, ...env } });
  return { status: r.status, stderr: r.stderr, json: r.status === 0 ? (JSON.parse(r.stdout.toString('utf8')) as { end: unknown; output: number[]; ledger: Ledger }) : undefined };
};

describe('the binary translated to native, run through aq', { skip: !clang && 'no riscv32 clang' }, () => {
  it('training example 04 (19.3 million instructions): translated, checked against the interpreter, the same result as the translation off, no history kept, the inputs restored exactly', () => {
    const file = join(EX, '04_reversible_feistel_ledger.c');
    const tx = run(file, { AQ_TRANSLATE: 'sync', AQ_TRANSLATE_CHECK: 'always' });
    assert.equal(tx.status, 0, tx.stderr);
    const off = run(file, { AQ_TRANSLATE: 'off' });
    const t = tx.json!.ledger.translated!;
    assert.equal(t.checkedAgainstInterpreter, true, 'the interpreter reached the same end state');
    assert.ok(t.instructions > 0.99 * tx.json!.ledger.instructions, `${t.instructions} of ${tx.json!.ledger.instructions} translated`);
    assert.deepEqual(tx.json!.end, off.json!.end);
    assert.deepEqual(tx.json!.output, off.json!.output);
    assert.equal(tx.json!.ledger.instructions, off.json!.ledger.instructions);
    assert.equal(tx.json!.ledger.peakHistoryBits, 0, 'the inputs are kept instead of a history of steps');
    assert.ok(tx.json!.ledger.rewind.exact);
    assert.match(tx.json!.ledger.reversal ?? '', /inputs are retained/);
  });

  it('negative_control: a translation altered after it was built (every register addition made a subtraction) is refused by the check', () => {
    const file = join(ENGINE, 'tests/fixtures/alloc/pairs.c');
    // The cache directory is shared with the test above and already holds that program's translation,
    // which has register additions too. The translation altered here has to be this program's own:
    // the one source its first run adds to the directory.
    const before = new Set(readdirSync(dir));
    const first = run(file, { AQ_TRANSLATE: 'sync' });
    assert.equal(first.status, 0, first.stderr);
    assert.ok(first.json!.ledger.translated, 'the first run used its translation');
    const built = readdirSync(dir).filter((f) => f.endsWith('.c') && !before.has(f));
    assert.equal(built.length, 1, `the first run builds one translation source (found: ${built.join(', ') || 'none'})`);
    const src = built[0];
    const lib = join(dir, src.replace(/\.c$/, '.dylib'));
    const original = readFileSync(join(dir, src), 'utf8');
    const alteredSource = original.replace(/= x\[(\d+)\] \+ x\[/g, '= x[$1] - x[');
    assert.notEqual(alteredSource, original, 'the translation has register additions to alter');
    writeFileSync(join(dir, src), alteredSource);
    rmSync(`${lib}.checked`, { force: true });
    assert.equal(spawnSync(process.env.AQ_HOST_CC ?? '/usr/bin/cc', ['-O1', '-shared', '-fPIC', '-o', lib, join(dir, src)]).status, 0);
    const altered = run(file, { AQ_TRANSLATE: 'auto' });
    assert.notEqual(altered.status, 0);
    assert.match(altered.stderr, /different end states: the translation is refused/);
    const again = run(file, { AQ_TRANSLATE: 'auto' });
    assert.equal(again.status, 0, 'a refused translation is not loaded again');
    assert.equal(again.json!.ledger.translated, undefined);
  });
});
