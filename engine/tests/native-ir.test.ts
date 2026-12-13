// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseLlvmModule } from '../src/llvmFrontend.js';
import { NativeMachine, evalBin, type IrModule } from '../src/nativeIr.js';
import { printC } from '../src/nativeIrToC.js';
import type * as Reference from '../runtime/src/reference.ts';

// C, C++ and Rust → LLVM IR → native IR (word-level, reversible) → C.
// The oracle for the C programs is computer's RV32 reference core running the same
// C compiled to RV32IM machine code (fixtures/native-ir/build.sh builds both).

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const fixture = (f: string) => readFileSync(join(FIX, f), 'utf8');

const RAM = 0x80000000;
const DATA = 0x80004000;
const STACK = 0x80008000;
const HALT = RAM + 0x1000;

const CLANG = [process.env.NATIVE_IR_CLANG, '/opt/homebrew/opt/llvm/bin/clang', '/usr/local/opt/llvm/bin/clang'].find(
  (p) => p && existsSync(p),
);
const words = (a: number[]) => new Uint8Array(new Uint32Array(a).buffer);

/** Everything a run can change: memory, stack pointer and history. */
function machineState(vm: NativeMachine) {
  return { mem: [...vm.mem.entries()].sort((a, b) => a[0] - b[0]), sp: vm.sp, history: vm.history.length };
}

describe('native IR: C, C++ and Rust compiled to word-level reversible code', () => {
  let c: IrModule;
  let cpp: IrModule;
  let rs: IrModule;
  let work: string;

  before(() => {
    c = parseLlvmModule(fixture('programs.ll'));
    cpp = parseLlvmModule(fixture('programs_cpp.ll'));
    rs = parseLlvmModule(fixture('programs_rs.ll'));
    work = mkdtempSync(join(tmpdir(), 'native-ir-'));
  });
  after(() => rmSync(work, { recursive: true, force: true }));

  it('the LLVM front end reads C, C++ (riscv32) and Rust (64-bit host) output', () => {
    assert.equal(c.pointerBits, 32);
    assert.equal(rs.pointerBits, 64);
    assert.deepEqual(
      [...c.functions.keys()].sort(),
      ['calls', 'checksum', 'collatz', 'fact', 'fib', 'fibr', 'gcd', 'isort', 'local_array', 'mixed'],
    );
    assert.ok(cpp.functions.has('ring_sum'));
    assert.ok(['count_primes', 'isqrt', 'reverse'].every((f) => rs.functions.has(f)));
    // purity decides which calls may be uncomputed: isort writes through its argument
    assert.equal(c.functions.get('fibr')!.pure, true);
    assert.equal(c.functions.get('checksum')!.pure, true);
    assert.equal(c.functions.get('isort')!.pure, false);
    assert.equal(c.functions.get('local_array')!.pure, false, 'calls isort');
    // Rust panic paths are traps, not calls
    const traps = [...rs.functions.get('reverse')!.blocks].filter((b) => b.term.op === 'unreachable');
    assert.ok(traps.length >= 1 && traps.every((b) => b.term.op === 'unreachable' && b.term.reason?.includes('panic')));
  });

  it('arithmetic follows RISC-V where C leaves it undefined', () => {
    const M = 0xffffffffn;
    assert.equal(evalBin('udiv', 7n, 0n, 32), M);
    assert.equal(evalBin('urem', 7n, 0n, 32), 7n);
    assert.equal(evalBin('sdiv', 0x80000000n, M, 32), 0x80000000n);
    assert.equal(evalBin('srem', 0x80000000n, M, 32), 0n);
    assert.equal(evalBin('sdiv', (-7n) & M, 2n, 32), (-3n) & M, 'rounds toward zero');
    assert.equal(evalBin('shl', 1n, 33n, 32), 2n, 'shift amount mod 32');
    assert.equal(evalBin('ashr', 0x80000000n, 31n, 32), M);
    assert.equal(evalBin('slt', M, 0n, 32), 1n);
  });

  it('equals computer\'s RV32 reference on the same C (return values and memory)', async () => {
    const ref: typeof Reference = await import(pathToFileURL(join(ENGINE, 'runtime/src/reference.ts')).href);
    const ir = ref.loadCanonicalIrFromDir(join(ENGINE, 'runtime/fixtures/rv32-ir'), true);
    const bin = readFileSync(join(FIX, 'programs.rv32.bin'));
    const syms: Record<string, number> = JSON.parse(fixture('programs.rv32.json'));

    const onReference = (fn: string, args: number[], data?: Uint8Array) => {
      const core = new ref.Rv32IrReferenceAdapter(ir);
      core.resetCold(RAM + syms[fn]);
      core.writeMemory(RAM, new Uint8Array(bin));
      core.writeMemory(HALT, words([0x0000006f])); // j .
      if (data) core.writeMemory(DATA, data);
      core.setRegister(1, HALT);
      core.setRegister(2, STACK);
      args.forEach((a, i) => core.setRegister(10 + i, a >>> 0));
      for (let n = 0; core.snapshot().pc !== HALT; n++) {
        assert.ok(n < 100_000, `${fn} did not return`);
        core.stepInstruction();
      }
      return { value: BigInt(core.snapshot().x[10] >>> 0), out: data ? core.readMemory(DATA, data.length) : undefined };
    };

    const cases: [string, number[], Uint8Array?][] = [
      ['gcd', [1071, 462]],
      ['fib', [25]],
      ['fact', [12]],
      ['collatz', [27]],
      ['mixed', [-37, 5]],
      ['mixed', [-2147483648, -1]],
      ['mixed', [9, 0]],
      ['calls', [9]],
      ['local_array', [7]],
      ['isort', [DATA, 7], words([5, 3, 9, 1, 0xffffffff, 1, 0])],
      ['checksum', [DATA, 9], new TextEncoder().encode('softspace')],
    ];
    for (const [fn, args, data] of cases) {
      const want = onReference(fn, args, data);
      const vm = new NativeMachine(c);
      if (data) vm.writeBuffer(DATA, data);
      const got = vm.runBennett(fn, args, data ? [{ addr: DATA, len: data.length }] : []);
      if (c.functions.get(fn)!.ret.kind !== 'void') assert.equal(got.value, want.value, `${fn}(${args})`);
      if (data) assert.deepEqual(got.outputs[0], want.out, `${fn}: memory`);
    }
  });

  it('C++ and Rust run with their source semantics', () => {
    const ring = (n: number) => {
      const xs: number[] = [];
      let x = 1;
      for (let i = 0; i < n; i++) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        xs.push(Math.min(3000, Math.max(100, x >>> 20)));
      }
      return BigInt(xs.slice(-5).reduce((a, b) => a + b, 0));
    };
    const vm = new NativeMachine(cpp);
    for (const n of [0, 1, 4, 5, 6, 37]) assert.equal(vm.runBennett('ring_sum', [n]).value, ring(n));

    const r = new NativeMachine(rs);
    const isqrt = (n: number) => BigInt(Math.floor(Math.sqrt(n)));
    for (const n of [0, 1, 2, 3, 15, 16, 17, 1_000_000, 4294967295]) assert.equal(r.runBennett('isqrt', [n]).value, isqrt(n));
    assert.deepEqual([10, 100, 256, 1000].map((n) => r.runBennett('count_primes', [n]).value), [4n, 25n, 54n, 54n]);
    r.writeBuffer(DATA, new TextEncoder().encode('softspace'));
    const out = r.runBennett('reverse', [DATA, 9], [{ addr: DATA, len: 9 }]).outputs[0];
    assert.equal(new TextDecoder().decode(out), 'ecapstfos');
  });

  it('every run reverses exactly: memory, stack and history return to the start', () => {
    const vm = new NativeMachine(c);
    vm.writeBuffer(DATA, words([9, 8, 7, 6, 5, 4, 3, 2]));
    const start = machineState(vm);
    vm.call('isort', [DATA, 8]);
    assert.deepEqual(Array.from(new Uint32Array(vm.readBuffer(DATA, 32).buffer)), [2, 3, 4, 5, 6, 7, 8, 9]);
    vm.call('local_array', [7]);
    vm.call('calls', [10]);
    assert.ok(vm.history.length > 0);
    vm.uncallLast();
    vm.uncallLast();
    vm.uncallLast();
    assert.deepEqual(machineState(vm), start);

    const r = new NativeMachine(rs); // memset, byte stores, 64-bit pointers
    const s0 = machineState(r);
    r.call('count_primes', [200]);
    r.uncallLast();
    assert.deepEqual(machineState(r), s0);
  });

  it('Bennett mode uncomputes pure calls: no history kept for them, at the price of more steps', () => {
    const keep = new NativeMachine(c);
    const bennett = new NativeMachine(c, { uncomputePureCalls: true });
    const a = keep.runBennett('calls', [12]);
    const b = bennett.runBennett('calls', [12]);
    assert.equal(a.value, 9n);
    assert.equal(b.value, a.value);
    assert.ok(b.peakHistory * 10 < a.peakHistory, `peak history ${b.peakHistory} vs ${a.peakHistory}`);
    assert.ok(b.totalSteps > a.totalSteps);
  });

  it('negative_control cases: altered memory, unsupported input and traps are reported', () => {
    const vm = new NativeMachine(c);
    vm.writeBuffer(DATA, words([3, 1, 2]));
    vm.call('isort', [DATA, 3]);
    vm.writeBytes(DATA + 8, 4, 99n); // alter what the store wrote
    assert.throws(() => vm.uncallLast(), /store reversal found different memory/);

    assert.throws(
      () => parseLlvmModule('target datalayout = "e-p:32:32"\ndefine float @f(float %x) {\n  %y = fadd float %x, %x\n  ret float %y\n}\n'),
      /unsupported type 'float'/,
    );
    assert.throws(
      () => parseLlvmModule('target datalayout = "e-p:32:32"\ndefine i32 @f(i32 %x) {\n  %y = call i32 @nowhere(i32 %x)\n  ret i32 %y\n}\n'),
      /call to unknown function nowhere/,
    );

    const trap = parseLlvmModule(
      'target datalayout = "e-p:32:32"\ndeclare void @abort()\ndefine i32 @f(i32 %x) {\n  %z = icmp eq i32 %x, 0\n  br i1 %z, label %bad, label %ok\nbad:\n  call void @abort()\n  unreachable\nok:\n  ret i32 %x\n}\n',
    );
    const t = new NativeMachine(trap);
    assert.equal(t.runBennett('f', [5]).value, 5n);
    assert.throws(() => t.runBennett('f', [0]), /trap in f: call to abort/);
  });

  it('globals: constant tables and strings are laid out and read back', () => {
    const m = parseLlvmModule(
      [
        'target datalayout = "e-p:32:32"',
        '@squares = private constant [5 x i32] [i32 0, i32 1, i32 4, i32 9, i32 16], align 4',
        '@msg = private constant [4 x i8] c"a;b\\00", align 1',
        'define i32 @f(i32 %i) {',
        '  %p = getelementptr inbounds [5 x i32], ptr @squares, i32 0, i32 %i',
        '  %v = load i32, ptr %p, align 4',
        '  %q = getelementptr inbounds i8, ptr @msg, i32 1',
        '  %c = load i8, ptr %q, align 1',
        '  %w = zext i8 %c to i32',
        '  %r = add i32 %v, %w',
        '  ret i32 %r',
        '}',
      ].join('\n'),
    );
    const vm = new NativeMachine(m);
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => vm.runBennett('f', [i]).value), [59n, 60n, 63n, 68n, 75n]);
    assert.match(printC(m), /G_squares\[20\] = \{ 0x00, 0x00, 0x00, 0x00, 0x01,/);
  });

  it('written-out C compiles back through clang to the same behavior (C → IR → C → IR)', { skip: !CLANG && 'LLVM clang not found' }, () => {
    const src = join(work, 'roundtrip.c');
    writeFileSync(src, printC(c));
    const out = join(work, 'roundtrip.ll');
    execFileSync(CLANG!, [
      '--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-O1', '-ffreestanding', '-fno-builtin',
      '-fno-unroll-loops', '-fno-vectorize', '-fno-slp-vectorize', '-Werror', '-Wno-unused-label', '-Wno-unused-but-set-variable',
      '-S', '-emit-llvm', src, '-o', out,
    ]);
    const back = parseLlvmModule(readFileSync(out, 'utf8'));
    assert.deepEqual([...back.functions.keys()].sort(), [...c.functions.keys()].sort());
    let seed = 7;
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0);
    for (let i = 0; i < 25; i++) {
      const a = rnd();
      const b = rnd() >>> (rnd() % 32);
      for (const [fn, args] of [
        ['gcd', [a % 100000, b % 100000]], ['mixed', [a | 0, i % 5 === 0 ? 0 : i % 7 === 0 ? -1 : b | 0]],
        ['collatz', [1 + (a % 3000)]], ['fibr', [a % 14]], ['calls', [a % 12]], ['local_array', [a]],
      ] as [string, number[]][]) {
        assert.equal(new NativeMachine(back).runBennett(fn, args).value, new NativeMachine(c).runBennett(fn, args).value, `${fn}(${args})`);
      }
    }
  });

  it('written-out C runs natively with the native IR\'s results (C and Rust sources)', { skip: !CLANG && 'LLVM clang not found' }, () => {
    const cases: [IrModule, string, number[]][] = [];
    for (const n of [0, 1, 2, 27, 97, 1000]) cases.push([c, 'collatz', [n || 1]], [c, 'fib', [n % 48]], [c, 'local_array', [n]]);
    for (const [a, b] of [[-37, 5], [-2147483648, -1], [9, 0], [123456, -789]]) cases.push([c, 'mixed', [a, b]]);
    for (const n of [0, 3, 17, 4294967295]) cases.push([rs, 'isqrt', [n]]);
    for (const n of [0, 30, 256]) cases.push([rs, 'count_primes', [n]]);
    for (const [mod, name] of [[c, 'c'], [rs, 'rs']] as const) {
      const mine = cases.filter((k) => k[0] === mod);
      const src = join(work, `host_${name}.c`);
      const calls = mine.map(([, fn, args]) => `  printf("%llu\\n", (unsigned long long)${fn}(${args.map((x) => `${x >>> 0}u`).join(', ')}));`);
      writeFileSync(src, `#include <stdio.h>\n${printC(mod)}\nint main(void) {\n${calls.join('\n')}\n  return 0;\n}\n`);
      const exe = join(work, `host_${name}`);
      execFileSync(CLANG!, ['-O2', '-std=c11', '-Werror', '-Wall', '-Wno-unused-label', '-Wno-unused-but-set-variable', src, '-o', exe]);
      const lines = execFileSync(exe, { encoding: 'utf8' }).trim().split('\n').map(BigInt);
      mine.forEach(([m, fn, args], i) => assert.equal(lines[i], new NativeMachine(m).runBennett(fn, args).value, `${name} ${fn}(${args})`));
    }
  });
});
