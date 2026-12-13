// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, aq, recorded } from './aq.js';

// Stage A: `aq softspace run` compiles a program to the native format, runs it under the
// word law with the RV32 platform's devices (UART tapes, syscon) and a C heap, and rewinds
// it exactly. Every run here goes through the aquarius binary; expected values are the
// program's own (exit status, literal platform facts) or recorded aq results. Comparisons
// with the RV32 reference simulator and with BigInt arithmetic are a cross-check outside
// this suite: scripts/crosscheck/softspace-run.crosscheck.ts.

const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const REPO = resolve(ENGINE, '..');
const CLANG = findToolchain().clang;

/** `aq softspace <argv>` through the binary: exit status, standard output, ledger text. */
function cli(argv: string[]) {
  const r = aq(['softspace', ...argv]);
  return { code: r.status, out: r.stdout.toString('utf8'), err: r.stderr };
}
/** `aq softspace run --json`: the parsed result */
function runJson(file: string, entry: string, args: readonly string[] = [], extra: string[] = []) {
  const r = aq(['softspace', 'run', file, '--entry', entry, '--json', ...extra, '--', ...args]);
  const j = JSON.parse(r.stdout.toString('utf8'));
  return { ...j, status: r.status, text: Buffer.from(j.output).toString('utf8') } as {
    end: { kind: string; value?: string; reason?: string }; output: number[]; text: string; status: number;
    ledger: { steps: number; lifts: number; exchanges: number; peakHistoryWords: number; peakHistoryBits: number; rewind: { exact: boolean } };
  };
}

describe('aq softspace run: compile, run under the word law, rewind (through the aquarius binary)', () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'softspace-run-'));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it('runs gcd(12, 8) from programs.c and prints 4; the ledger names the law and its assumed primitives', () => {
    const r = cli(['run', join(FIX, 'programs.ll'), '--entry', 'gcd', '--', '12', '8']);
    assert.equal(r.code, 0);
    assert.equal(r.out, '4\n');
    for (const field of ['native word law', 'assumed primitives', 'exchange by address', 'instruction dispatch', 'steps', 'lifts', 'exchanges', 'peak history', 'bits', 'rewind             exact'])
      assert.ok(r.err.includes(field), `ledger shows ${field}`);
    const j = runJson(join(FIX, 'programs.ll'), 'gcd', ['12', '8']);
    assert.equal(j.end.value, '4');
    assert.ok(j.ledger.steps > 0 && j.ledger.lifts > 0 && j.ledger.exchanges > 0);
    assert.ok(j.ledger.peakHistoryWords > 0 && j.ledger.peakHistoryBits > 0);
    assert.ok(j.ledger.peakHistoryBits < 32 * j.ledger.peakHistoryWords, 'came-from entries count their bits, not a whole word');
    assert.equal(j.ledger.rewind.exact, true);
  });

  it('the output tape, with and without an input tape: the recorded aq results', () => {
    const cases = [['report', ['3']], ['report', ['-11']], ['echo_upper', [], 'hello, softspace 0-9!'], ['echo_upper', []]] as const;
    const got = cases.map(([fn, args, input]) => {
      const j = runJson(join(FIX, 'tape.ll'), fn, args, input === undefined ? [] : ['--input', input]);
      assert.ok(j.ledger.rewind.exact, `${fn}: rewind`);
      return { fn, args, input: input ?? null, output: j.text, end: j.end };
    });
    recorded('stage-a-tape', got);
    assert.equal(got[2].output, 'HELLO, SOFTSPACE 0-9!', 'echo_upper upper-cases its input');
  });

  it('computer\'s own device program memory_probe.c runs unchanged: its UART bytes and syscon value are the ones the gate-level law records', () => {
    const j = runJson(join(FIX, 'memory_probe.ll'), '_start');
    // the values tests/native-rv32-law.test.ts records for the gate-level law
    assert.equal(j.text, 'ok f9ae830a 003feb23 00000252 ffffebe8 000000f3 f7f61234 0000000d \n');
    assert.deepEqual(j.end, { kind: 'syscon', value: String(0x5555) });
    assert.ok(j.ledger.rewind.exact);
    assert.equal(cli(['run', join(FIX, 'memory_probe.ll'), '--entry', '_start']).code, 0);
    const f = cli(['run', join(FIX, 'tape.ll'), '--entry', 'finish', '--', '4']);
    assert.equal(f.out, 'bye\n');
    assert.equal(f.code, 4, 'syscon (4 << 16) | 0x3333 is exit status 4');
    assert.ok(f.err.includes('syscon 0x43333') && f.err.includes('exact'));
  });

  it('device access widths: a word store to the UART writes its low byte; an access overlapping a device faults and changes nothing', () => {
    const ll = join(dir, 'devices.ll');
    writeFileSync(ll, [
      'define void @word(i32 %v) {', '  store volatile i32 %v, ptr inttoptr (i32 268435456 to ptr), align 4', '  ret void', '}',
      'define void @straddle(i32 %v) {', '  store i32 %v, ptr inttoptr (i32 268435454 to ptr), align 2', '  ret void', '}',
      'define i32 @syscon_load() {', '  %v = load volatile i32, ptr inttoptr (i32 286261248 to ptr), align 4', '  ret i32 %v', '}',
    ].join('\n'));
    const w = runJson(ll, 'word', [String(0x12345641)]);
    assert.deepEqual(w.output, [0x41], 'the low byte of the word');
    for (const entry of ['straddle', 'syscon_load']) {
      const r = runJson(ll, entry, entry === 'straddle' ? ['7'] : []);
      assert.equal(r.end.kind, 'trap', entry);
      assert.match(r.end.reason ?? '', /device|syscon/, entry);
      assert.ok(r.ledger.rewind.exact, `${entry}: the fault changed nothing`);
    }
  });

  it('main(argc, argv) gets its arguments, the C heap works, and main\'s result is the exit status', () => {
    const r = cli(['run', join(FIX, 'tape.ll'), '--', 'one', 'two']);
    assert.equal(r.out, 'args: one two\nsum of squares 0..15 = 1240\n');
    assert.equal(r.code, 3);
    assert.ok(r.err.includes('exact'), r.err);
  });

  it('a run that ends in a trap still rewinds to the start state, with blank tapes and history', () => {
    const r = runJson(join(FIX, 'tape.ll'), 'trap_above', ['5', '3']);
    assert.equal(r.end.kind, 'trap');
    assert.ok(r.ledger.rewind.exact);
    assert.equal(runJson(join(FIX, 'tape.ll'), 'trap_above', ['2', '3']).end.value, '2');
    const c = cli(['run', join(FIX, 'tape.ll'), '--entry', 'trap_above', '--', '5', '3']);
    assert.equal(c.code, 134);
    assert.ok(/trap/.test(c.err));
  });

  it('negative_control: unsupported input exits 2 and names the line; bad arguments are refused', () => {
    const ll = join(dir, 'float.ll');
    writeFileSync(ll, 'define double @half(double %x) {\n  %y = fmul double %x, 5.000000e-01\n  ret double %y\n}\n');
    const r = cli(['run', ll, '--entry', 'half', '--', '1']);
    assert.equal(r.code, 2);
    assert.ok(r.err.includes("unsupported type 'double'") && r.err.includes('define double @half'), r.err);
    const a = cli(['run', join(FIX, 'programs.ll'), '--entry', 'gcd', '--', '12']);
    assert.notEqual(a.code, 0);
    assert.match(a.err, /takes 2 argument/);
    const b = cli(['run', join(FIX, 'programs.ll'), '--entry', 'nothing']);
    assert.notEqual(b.code, 0);
    assert.match(b.err, /no function nothing/);
  });

  it('census: lists what each program is rejected for and what the accepted part is', () => {
    const ll = join(dir, 'mixed.ll');
    writeFileSync(ll, [
      'define i32 @good(i32 %x) {', '  %y = add i32 %x, 1', '  ret i32 %y', '}',
      'define float @bad(float %x) {', '  %y = fadd float %x, 1.000000e+00', '  ret float %y', '}',
      'declare i32 @printf(ptr, ...)',
      'define i32 @calls_printf(ptr %s) {', '  %r = call i32 (ptr, ...) @printf(ptr %s)', '  ret i32 %r', '}',
    ].join('\n'));
    const [c] = JSON.parse(cli(['census', '--json', ll]).out);
    assert.deepEqual(c.accepted, ['good']);
    assert.ok(c.rejected.some((r: { function: string; message: string }) => r.function === 'bad' && /float/.test(r.message)));
    assert.ok(c.constructs['floating point'] > 0 && c.constructs.varargs > 0);
    assert.deepEqual(c.externalCalls, ['printf']);
    assert.ok(c.rejected.some((r: { function: string; message: string }) => r.function === 'calls_printf' && /varargs/.test(r.message)));
  });

  it('rotates and population count are lowered to ordinary operations: the recorded aq results for every shift; struct types may be used before they are defined', () => {
    const ll = join(dir, 'rot.ll');
    writeFileSync(ll, [
      '%struct.Outer = type { %struct.Inner, i32 }',
      '%struct.Inner = type { i8, i32 }',
      'define i32 @rotl(i32 %a, i32 %s) {', '  %r = call i32 @llvm.fshl.i32(i32 %a, i32 %a, i32 %s)', '  ret i32 %r', '}',
      'define i32 @funnel_r(i32 %a, i32 %b, i32 %s) {', '  %r = call i32 @llvm.fshr.i32(i32 %a, i32 %b, i32 %s)', '  ret i32 %r', '}',
      'define i64 @rotl64_19(i64 %a) {', '  %r = call i64 @llvm.fshl.i64(i64 %a, i64 %a, i64 19)', '  ret i64 %r', '}',
      'define i32 @pop32(i32 %x) {', '  %r = call i32 @llvm.ctpop.i32(i32 %x)', '  ret i32 %r', '}',
      'define i8 @pop8(i8 %x) {', '  %r = call i8 @llvm.ctpop.i8(i8 %x)', '  ret i8 %r', '}',
      'define i32 @second(ptr %p) {', '  %q = getelementptr inbounds %struct.Outer, ptr %p, i32 0, i32 1', '  %v = load i32, ptr %q, align 4', '  ret i32 %v', '}',
    ].join('\n'));
    const run = (entry: string, args: bigint[]) => {
      const r = runJson(ll, entry, args.map(String));
      assert.ok(r.ledger.rewind.exact);
      return r.end.value!;
    };
    let seed = 7n;
    const rnd = () => (seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n)) >> 32n;
    const results: string[] = [];
    for (let s = 0n; s < 40n; s++) {
      const a = rnd();
      const b = rnd();
      const r = run('rotl', [a, s]);
      results.push(`rotl ${a} ${s} = ${r}`, `funnel_r ${a} ${b} ${s} = ${run('funnel_r', [a, b, s])}`, `pop32 ${a} = ${run('pop32', [a])}`);
      // a rotation by s and then by 32 - s is the identity, in softspace
      assert.equal(run('rotl', [BigInt(r), (32n - s) & 31n]), String(a), `rotl ${a} by ${s} and back`);
    }
    for (const x of [0n, 1n, 0xffn, 0x80n, 0x5an]) results.push(`pop8 ${x} = ${run('pop8', [x])}`);
    results.push(`rotl64_19 = ${run('rotl64_19', [0x0123456789abcdefn])}`);
    recorded('stage-a-rotates', results);
    const [c] = JSON.parse(cli(['census', '--json', ll]).out);
    assert.ok(c.accepted.includes('second'));
  });

  it('census of the repo\'s own softspace C (monad_cup.c)', { skip: (!CLANG || !existsSync(join(REPO, 'dwelling/native/monad_cup.c'))) && 'LLVM clang or monad_cup.c not found' }, () => {
    const [c] = JSON.parse(cli(['census', '--json', join(REPO, 'dwelling/native/monad_cup.c')]).out);
    assert.equal(c.compileError, undefined);
    assert.ok(c.missingHeaders.includes('math.h'));
    assert.ok(c.constructs['floating point'] > 0);
    assert.ok(c.rejected.length > 0);
  });

  it('compiles C source directly and writes it back out as C', { skip: !CLANG && 'LLVM clang not found' }, () => {
    const r = cli(['run', join(FIX, 'programs.c'), '--entry', 'gcd', '--', '1071', '462']);
    assert.equal(r.out, '21\n');
    const t = cli(['run', join(FIX, 'tape.c'), '--entry', 'echo_upper', '--input', 'abc']);
    assert.equal(t.out, 'ABC3\n');
    const c = cli(['emit-c', join(FIX, 'programs.c'), '--only', 'gcd']);
    assert.ok(c.out.includes('gcd(') && c.out.includes('#include <stdint.h>'));
  });
});
