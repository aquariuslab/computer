import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, aq } from './aq.js';

// The check of a translation is bound to the library that was checked (src/softspaceRunTranslate.ts).
// Evidence from runs through `aq`: the `.checked` marker holds the SHA-256 of the library's bytes; a
// library whose bytes are not the checked ones (rebuilt with another behavior, or with one byte changed)
// is moved aside and not loaded, and the run gives the interpreter's result; a marker that binds no
// digest gives no trust, so its library is checked again.

const clang = findToolchain().clang;
const CC = process.env.AQ_HOST_CC ?? '/usr/bin/cc';
const file = join(ENGINE, 'tests/fixtures/alloc/pairs.c');
const dirs: string[] = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

type Ledger = { instructions: number; rewind: { exact: boolean }; translated?: { instructions: number; checkedAgainstInterpreter?: boolean }; translationAltered?: { reason: string; quarantined: string } };
interface Run { status: number; stderr: string; json?: { end: unknown; output: number[]; ledger: Ledger } }
function runIn(dir: string, env: Record<string, string>): Run {
  const r = aq(['softspace', 'run', '--isa', 'rv32', '--json', '--contract', 'final', file], { env: { AQ_TRANSLATE_DIR: dir, ...env } });
  return { status: r.status, stderr: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout.toString('utf8')) : undefined };
}
/** A cache directory in which the program's translation was built and checked, and the names of its files. */
function checkedCache(): { dir: string; lib: string; src: string; first: Run; off: Run } {
  const dir = mkdtempSync(join(tmpdir(), 'aq-translate-checked-'));
  dirs.push(dir);
  const first = runIn(dir, { AQ_TRANSLATE: 'sync' });
  assert.equal(first.status, 0, first.stderr);
  const built = readdirSync(dir).filter((f) => f.endsWith('.c'));
  assert.equal(built.length, 1);
  const src = join(dir, built[0]);
  return { dir, lib: src.replace(/\.c$/, '.dylib'), src, first, off: runIn(dir, { AQ_TRANSLATE: 'off' }) };
}
const sameResult = (a: Run, b: Run, what: string) => {
  assert.deepEqual(a.json!.end, b.json!.end, `${what}: the result`);
  assert.deepEqual(a.json!.output, b.json!.output, `${what}: the output`);
  assert.equal(a.json!.ledger.instructions, b.json!.ledger.instructions, `${what}: the instruction count`);
};

describe('a translation\'s check is bound to the SHA-256 of the library that was checked, run through aq', { skip: !clang && 'no riscv32 clang' }, () => {
  it('the first use checks the library against the interpreter and the marker records the digest of its bytes; the next use loads it on that digest', () => {
    const c = checkedCache();
    assert.equal(c.first.json!.ledger.translated?.checkedAgainstInterpreter, true);
    const mark = readFileSync(`${c.lib}.checked`, 'utf8');
    assert.match(mark, /^sha256:[0-9a-f]{64}$/m);
    assert.equal(/^sha256:([0-9a-f]{64})$/m.exec(mark)![1], sha256(c.lib));
    const next = runIn(c.dir, { AQ_TRANSLATE: 'auto' });
    assert.equal(next.status, 0, next.stderr);
    assert.ok(next.json!.ledger.translated, 'the checked library is loaded');
    assert.equal(next.json!.ledger.translated!.checkedAgainstInterpreter, undefined, 'and not checked again');
    assert.equal(next.json!.ledger.translationAltered, undefined);
    sameResult(next, c.off, 'the checked translation');
    assert.equal(sha256(c.lib), /^sha256:([0-9a-f]{64})$/m.exec(readFileSync(`${c.lib}.checked`, 'utf8'))![1]);
  });

  it('negative_control: a library rebuilt with another behavior after its check (every register addition made a subtraction) is not loaded; the run gives the interpreter\'s result', () => {
    const c = checkedCache();
    const original = readFileSync(c.src, 'utf8');
    const alteredSource = original.replace(/= x\[(\d+)\] \+ x\[/g, '= x[$1] - x[');
    assert.notEqual(alteredSource, original, 'the translation has register additions to alter');
    const alteredC = join(c.dir, 'altered-build.c');
    writeFileSync(alteredC, alteredSource);
    // the marker of the checked library stays where it is: only the library's bytes change
    assert.equal(spawnSync(CC, ['-O1', '-shared', '-fPIC', '-o', c.lib, alteredC]).status, 0);
    const bound = /^sha256:([0-9a-f]{64})$/m.exec(readFileSync(`${c.lib}.checked`, 'utf8'))![1];
    assert.notEqual(sha256(c.lib), bound);

    const run = runIn(c.dir, { AQ_TRANSLATE: 'auto' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.json!.ledger.translated, undefined, 'the altered library was not loaded');
    assert.match(run.json!.ledger.translationAltered?.reason ?? '', /not the library its check was made on \(SHA-256 differs\): it was not loaded/);
    sameResult(run, c.off, 'the run beside an altered library');
    assert.ok(run.json!.ledger.rewind.exact);
    assert.ok(!existsSync(c.lib), 'the altered library is gone from its place');
    assert.ok(!existsSync(`${c.lib}.checked`), 'and so is the marker that no longer binds anything');
    assert.ok(existsSync(`${c.lib}.altered`), 'it was moved aside');
    assert.notEqual(sha256(`${c.lib}.altered`), bound);

    const again = runIn(c.dir, { AQ_TRANSLATE: 'auto' });
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.json!.ledger.translated, undefined);
    assert.equal(again.json!.ledger.translationAltered, undefined);
    sameResult(again, c.off, 'the next run');

    // a build asked for now is made from the image, not from a source left in the cache, and is checked before it is trusted
    writeFileSync(c.src, alteredSource);
    const rebuilt = runIn(c.dir, { AQ_TRANSLATE: 'sync' });
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    assert.equal(rebuilt.json!.ledger.translated?.checkedAgainstInterpreter, true);
    assert.equal(readFileSync(c.src, 'utf8'), original, 'the source was written again from the image');
    sameResult(rebuilt, c.off, 'the rebuilt translation');
  });

  it('negative_control: one changed byte in a checked library is enough: it is never loaded', () => {
    const c = checkedCache();
    const bytes = readFileSync(c.lib);
    bytes[bytes.length >> 1] ^= 0x01;
    writeFileSync(c.lib, bytes);
    const run = runIn(c.dir, { AQ_TRANSLATE: 'auto', AQ_TRANSLATE_CHECK: 'always' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.json!.ledger.translated, undefined);
    assert.match(run.json!.ledger.translationAltered?.reason ?? '', /SHA-256 differs/);
    sameResult(run, c.off, 'the run beside a damaged library');
    assert.ok(existsSync(`${c.lib}.altered`) && !existsSync(c.lib) && !existsSync(`${c.lib}.checked`));
  });

  it('a marker that binds no digest gives no trust: the library is checked again and the marker rewritten with its digest', () => {
    const c = checkedCache();
    writeFileSync(`${c.lib}.checked`, `${new Date().toISOString()}\n`); // the earlier format: a date
    const run = runIn(c.dir, { AQ_TRANSLATE: 'auto' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.json!.ledger.translated?.checkedAgainstInterpreter, true, 'checked again before it is trusted');
    assert.equal(/^sha256:([0-9a-f]{64})$/m.exec(readFileSync(`${c.lib}.checked`, 'utf8'))![1], sha256(c.lib));
    sameResult(run, c.off, 'the library under a re-made check');
    // and an altered library under an unbound marker is caught by that check (the behavior differs)
    const alteredC = join(c.dir, 'altered-build.c');
    writeFileSync(alteredC, readFileSync(c.src, 'utf8').replace(/= x\[(\d+)\] \+ x\[/g, '= x[$1] - x['));
    assert.equal(spawnSync(CC, ['-O1', '-shared', '-fPIC', '-o', c.lib, alteredC]).status, 0);
    writeFileSync(`${c.lib}.checked`, `${new Date().toISOString()}\n`);
    const refused = runIn(c.dir, { AQ_TRANSLATE: 'auto' });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /different end states: the translation is refused/);
    const after = runIn(c.dir, { AQ_TRANSLATE: 'auto' });
    assert.equal(after.status, 0, after.stderr);
    assert.equal(after.json!.ledger.translated, undefined, 'a refused translation is not loaded again');
  });
});
