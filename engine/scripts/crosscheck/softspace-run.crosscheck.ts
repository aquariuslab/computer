// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseLlvmModule } from '../../src/llvmFrontend.ts';
import type { IrModule } from '../../src/nativeIr.ts';
import { DEVICE } from '../../src/nativeWordLaw.ts';
import { censusFile, findToolchain, runSoftspace, softspaceCli } from '../../src/softspaceRun.ts';
import type * as Reference from '../../runtime/src/reference.ts';

// CROSS-CHECK, not part of npm test: the host is not the judge of softspace (tests/aq.ts).
// Run: node --test --experimental-strip-types scripts/crosscheck/softspace-run.crosscheck.ts
// It compares stage A runs with the RV32 reference simulator and with BigInt arithmetic.
//
// Stage A: `aq softspace run` compiles a program to the native format, runs it under the
// word law with the RV32 platform's devices (UART tapes, syscon) and a C heap, and
// rewinds it exactly.

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const REPO = resolve(ENGINE, '..');
const RAM = 0x80000000;
const HALT = RAM + 0x1000;
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const CLANG = findToolchain().clang;

/** Calls the CLI with captured streams. */
async function cli(argv: string[]) {
  const out: Uint8Array[] = [];
  let err = '';
  const code = await softspaceCli(argv, { out: (s) => out.push(typeof s === 'string' ? enc(s) : s), err: (s) => (err += s) });
  return { code, out: dec(Uint8Array.from(out.flatMap((b) => [...b]))), err };
}

describe('aq softspace run: compile, run under the word law, rewind', () => {
  let tape: IrModule;
  let dir: string;
  before(() => {
    tape = parseLlvmModule(readFileSync(join(FIX, 'tape.ll'), 'utf8'));
    dir = mkdtempSync(join(tmpdir(), 'softspace-run-'));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  it('runs gcd(12, 8) from programs.c and prints 4; the ledger names the law and its assumed primitives', async () => {
    const r = await cli(['run', join(FIX, 'programs.ll'), '--entry', 'gcd', '--', '12', '8']);
    assert.equal(r.code, 0);
    assert.equal(r.out, '4\n');
    for (const field of ['native word law', 'assumed primitives', 'exchange by address', 'instruction dispatch', 'steps', 'lifts', 'exchanges', 'peak history', 'bits', 'rewind             exact'])
      assert.ok(r.err.includes(field), `ledger shows ${field}`);
    const j = JSON.parse((await cli(['run', join(FIX, 'programs.ll'), '--entry', 'gcd', '--json', '--', '12', '8'])).out);
    assert.equal(j.end.value, '4');
    assert.ok(j.ledger.steps > 0 && j.ledger.lifts > 0 && j.ledger.exchanges > 0);
    assert.ok(j.ledger.peakHistoryWords > 0 && j.ledger.peakHistoryBits > 0);
    assert.ok(j.ledger.peakHistoryBits < 32 * j.ledger.peakHistoryWords, 'came-from entries count their bits, not a whole word');
    assert.deepEqual(j.ledger.rewind.exact, true);
  });

  it('the output tape equals the RV32 reference\'s UART bytes for the same C, with and without an input tape', async () => {
    const ref: typeof Reference = await import(pathToFileURL(join(ENGINE, 'runtime/src/reference.ts')).href);
    const ir = ref.loadCanonicalIrFromDir(join(ENGINE, 'runtime/fixtures/rv32-ir'), true);
    const bin = readFileSync(join(FIX, 'tape.rv32.bin'));
    const syms: Record<string, number> = JSON.parse(readFileSync(join(FIX, 'tape.rv32.json'), 'utf8'));
    const onReference = (fn: string, args: number[], input?: string) => {
      const core = new ref.Rv32IrReferenceAdapter(ir);
      core.resetCold(RAM + syms[fn]);
      core.writeMemory(RAM, new Uint8Array(bin));
      core.writeMemory(HALT, new Uint8Array(new Uint32Array([0x6f]).buffer)); // j .
      core.setRegister(1, HALT);
      core.setRegister(2, 0x80008000);
      args.forEach((a, i) => core.setRegister(10 + i, a >>> 0));
      if (input) core.writeUart(enc(input));
      for (let n = 0; core.snapshot().pc !== HALT; n++) {
        assert.ok(n < 500_000, `${fn} did not return`);
        core.stepInstruction();
      }
      return { out: dec(core.readUart()), value: BigInt(core.snapshot().x[10] >>> 0) };
    };
    for (const [fn, args, input] of [['report', [3]], ['report', [-11]], ['echo_upper', [], 'hello, softspace 0-9!'], ['echo_upper', []]] as const) {
      const want = onReference(fn, [...args], input);
      const got = runSoftspace(tape, { entry: fn, args: args.map(String), input: input === undefined ? undefined : enc(input) });
      assert.equal(dec(got.output), want.out, `${fn}(${args}) tape`);
      assert.equal(got.end.kind === 'return' && got.end.value, want.value, `${fn}(${args}) result`);
      assert.ok(got.ledger.rewind.exact, `${fn}: rewind`);
    }
  });

  it('computer\'s own device program memory_probe.c runs unchanged: its UART bytes and syscon value equal the gate-level law\'s', async () => {
    const ref: typeof Reference = await import(pathToFileURL(join(ENGINE, 'runtime/src/reference.ts')).href);
    assert.equal(DEVICE.UART_BASE, ref.RV32_UART_BASE);
    assert.equal(DEVICE.SYSCON, ref.RV32_SYSCON_ADDR);
    const probe = parseLlvmModule(readFileSync(join(FIX, 'memory_probe.ll'), 'utf8'));
    const r = runSoftspace(probe, { entry: '_start' });
    // the values tests/native-rv32-law.test.ts records for the gate-level law and the reference
    assert.equal(dec(r.output), 'ok f9ae830a 003feb23 00000252 ffffebe8 000000f3 f7f61234 0000000d \n');
    assert.deepEqual(r.end, { kind: 'syscon', value: 0x5555n });
    assert.ok(r.ledger.rewind.exact);
    const c = await cli(['run', join(FIX, 'memory_probe.ll'), '--entry', '_start']);
    assert.equal(c.code, 0);
    const f = await cli(['run', join(FIX, 'tape.ll'), '--entry', 'finish', '--', '4']);
    assert.equal(f.out, 'bye\n');
    assert.equal(f.code, 4, 'syscon (4 << 16) | 0x3333 is exit status 4');
    assert.ok(f.err.includes('syscon 0x43333') && f.err.includes('exact'));
  });

  it('device access widths: a word store to the UART writes its low byte, as on the reference; an access overlapping a device faults and changes nothing', async () => {
    const ref: typeof Reference = await import(pathToFileURL(join(ENGINE, 'runtime/src/reference.ts')).href);
    const core = new ref.Rv32IrReferenceAdapter(ref.loadCanonicalIrFromDir(join(ENGINE, 'runtime/fixtures/rv32-ir'), true));
    // lui a1, 0x10000 ; sw a0, 0(a1) ; j .
    core.resetCold(RAM);
    core.writeMemory(RAM, new Uint8Array(new Uint32Array([0x100005b7, 0x00a5a023, 0x0000006f]).buffer));
    core.setRegister(10, 0x12345641);
    for (let i = 0; i < 3; i++) core.stepInstruction();
    const want = [...core.readUart()];
    const mod = parseLlvmModule([
      'define void @word(i32 %v) {', '  store volatile i32 %v, ptr inttoptr (i32 268435456 to ptr), align 4', '  ret void', '}',
      'define void @straddle(i32 %v) {', '  store i32 %v, ptr inttoptr (i32 268435454 to ptr), align 2', '  ret void', '}',
      'define i32 @syscon_load() {', '  %v = load volatile i32, ptr inttoptr (i32 286261248 to ptr), align 4', '  ret i32 %v', '}',
    ].join('\n'));
    const w = runSoftspace(mod, { entry: 'word', args: [String(0x12345641)] });
    assert.deepEqual([...w.output], want);
    assert.deepEqual(want, [0x41]);
    for (const entry of ['straddle', 'syscon_load']) {
      const r = runSoftspace(mod, { entry, args: entry === 'straddle' ? ['7'] : [] });
      assert.equal(r.end.kind, 'trap', entry);
      assert.ok(r.end.kind === 'trap' && /device/.test(r.end.reason) || (r.end.kind === 'trap' && /syscon/.test(r.end.reason)), entry);
      assert.ok(r.ledger.rewind.exact, `${entry}: the fault changed nothing`);
    }
  });

  it('main(argc, argv) gets its arguments, the C heap works, and main\'s result is the exit status', async () => {
    const r = await cli(['run', join(FIX, 'tape.ll'), '--', 'one', 'two']);
    assert.equal(r.out, 'args: one two\nsum of squares 0..15 = 1240\n');
    assert.equal(r.code, 3);
    assert.ok(r.err.includes('exact'), r.err);
  });

  it('a run that ends in a trap still rewinds to the start state, with blank tapes and history', async () => {
    const r = runSoftspace(tape, { entry: 'trap_above', args: ['5', '3'] });
    assert.equal(r.end.kind, 'trap');
    assert.ok(r.ledger.rewind.exact);
    const ok = runSoftspace(tape, { entry: 'trap_above', args: ['2', '3'] });
    assert.equal(ok.end.kind === 'return' && ok.end.value, 2n);
    const c = await cli(['run', join(FIX, 'tape.ll'), '--entry', 'trap_above', '--', '5', '3']);
    assert.equal(c.code, 134);
    assert.ok(/trap/.test(c.err));
  });

  it('negative_control: unsupported input exits 2 and names the line; bad arguments are refused', async () => {
    const ll = join(dir, 'float.ll');
    writeFileSync(ll, 'define double @half(double %x) {\n  %y = fmul double %x, 5.000000e-01\n  ret double %y\n}\n');
    const r = await cli(['run', ll, '--entry', 'half', '--', '1']);
    assert.equal(r.code, 2);
    assert.ok(r.err.includes("unsupported type 'double'") && r.err.includes('define double @half'), r.err);
    await assert.rejects(cli(['run', join(FIX, 'programs.ll'), '--entry', 'gcd', '--', '12']), /takes 2 argument/);
    await assert.rejects(cli(['run', join(FIX, 'programs.ll'), '--entry', 'nothing']), /no function nothing/);
  });

  it('census: lists what each program is rejected for and what the accepted part is', () => {
    const ll = join(dir, 'mixed.ll');
    writeFileSync(ll, [
      'define i32 @good(i32 %x) {', '  %y = add i32 %x, 1', '  ret i32 %y', '}',
      'define float @bad(float %x) {', '  %y = fadd float %x, 1.000000e+00', '  ret float %y', '}',
      'declare i32 @printf(ptr, ...)',
      'define i32 @calls_printf(ptr %s) {', '  %r = call i32 (ptr, ...) @printf(ptr %s)', '  ret i32 %r', '}',
    ].join('\n'));
    const c = censusFile(ll);
    assert.deepEqual(c.accepted, ['good']);
    assert.ok(c.rejected.some((r) => r.function === 'bad' && /float/.test(r.message)));
    assert.ok(c.constructs['floating point'] > 0 && c.constructs.varargs > 0);
    assert.deepEqual(c.externalCalls, ['printf']);
    assert.ok(c.rejected.some((r) => r.function === 'calls_printf' && /varargs/.test(r.message)));
  });

  it('rotates and population count are lowered to ordinary operations, exact for every shift; struct types may be used before they are defined', () => {
    const ll = [
      '%struct.Outer = type { %struct.Inner, i32 }',
      '%struct.Inner = type { i8, i32 }',
      'define i32 @rotl(i32 %a, i32 %s) {', '  %r = call i32 @llvm.fshl.i32(i32 %a, i32 %a, i32 %s)', '  ret i32 %r', '}',
      'define i32 @funnel_r(i32 %a, i32 %b, i32 %s) {', '  %r = call i32 @llvm.fshr.i32(i32 %a, i32 %b, i32 %s)', '  ret i32 %r', '}',
      'define i64 @rotl64_19(i64 %a) {', '  %r = call i64 @llvm.fshl.i64(i64 %a, i64 %a, i64 19)', '  ret i64 %r', '}',
      'define i32 @pop32(i32 %x) {', '  %r = call i32 @llvm.ctpop.i32(i32 %x)', '  ret i32 %r', '}',
      'define i8 @pop8(i8 %x) {', '  %r = call i8 @llvm.ctpop.i8(i8 %x)', '  ret i8 %r', '}',
      'define i32 @second(ptr %p) {', '  %q = getelementptr inbounds %struct.Outer, ptr %p, i32 0, i32 1', '  %v = load i32, ptr %q, align 4', '  ret i32 %v', '}',
    ].join('\n');
    const mod = parseLlvmModule(ll);
    const M32 = 0xffffffffn;
    const rotl = (a: bigint, s: bigint) => ((a << (s & 31n)) | (a >> ((32n - (s & 31n)) & 31n))) & M32;
    const fshr = (a: bigint, b: bigint, s: bigint) => (s & 31n ? ((b >> (s & 31n)) | (a << (32n - (s & 31n)))) & M32 : b);
    const pop = (x: bigint) => BigInt([...x.toString(2)].filter((c) => c === '1').length);
    const run = (entry: string, args: bigint[]) => {
      const r = runSoftspace(mod, { entry, args: args.map(String) });
      assert.ok(r.ledger.rewind.exact);
      return r.end.kind === 'return' ? r.end.value : -1n;
    };
    let seed = 7n;
    const rnd = () => (seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n)) >> 32n;
    for (let s = 0n; s < 40n; s++) {
      const a = rnd();
      const b = rnd();
      assert.equal(run('rotl', [a, s]), rotl(a, s), `rotl ${a} ${s}`);
      assert.equal(run('funnel_r', [a, b, s]), fshr(a, b, s), `fshr ${a} ${b} ${s}`);
      assert.equal(run('pop32', [a]), pop(a));
    }
    for (const x of [0n, 1n, 0xffn, 0x80n, 0x5an]) assert.equal(run('pop8', [x]), pop(x));
    const a64 = 0x0123456789abcdefn;
    assert.equal(run('rotl64_19', [a64]), ((a64 << 19n) | (a64 >> 45n)) & ((1n << 64n) - 1n));
    assert.ok(mod.functions.has('second'));
  });

  it('census of the repo\'s own softspace C (monad_cup.c)', { skip: (!CLANG || !existsSync(join(REPO, 'dwelling/native/monad_cup.c'))) && 'LLVM clang or monad_cup.c not found' }, () => {
    const c = censusFile(join(REPO, 'dwelling/native/monad_cup.c'));
    assert.equal(c.compileError, undefined);
    assert.ok(c.missingHeaders.includes('math.h'));
    assert.ok(c.constructs['floating point'] > 0);
    assert.ok(c.rejected.length > 0);
  });

  it('compiles C source directly and writes it back out as C', { skip: !CLANG && 'LLVM clang not found' }, async () => {
    const r = await cli(['run', join(FIX, 'programs.c'), '--entry', 'gcd', '--', '1071', '462']);
    assert.equal(r.out, '21\n');
    const t = await cli(['run', join(FIX, 'tape.c'), '--entry', 'echo_upper', '--input', 'abc']);
    assert.equal(t.out, 'ABC3\n');
    const c = await cli(['emit-c', join(FIX, 'programs.c'), '--only', 'gcd']);
    assert.ok(c.out.includes('gcd(') && c.out.includes('#include <stdint.h>'));
  });
});
