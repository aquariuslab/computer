// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Q } from '../src/kField.js';
import { parseLlvmModule } from '../src/llvmFrontend.js';
import { NativeMachine, evalBin, type BinFn, type IrModule } from '../src/nativeIr.js';
import {
  Circuit, NativeWordLaw, addCircuit, binCircuit, compileWordProgram, laneRule, laneRuleByMinterms, type WordProgram,
} from '../src/nativeWordLaw.js';
import { evaluateRule, ruleObject } from '../src/wolframRules.js';

// The native word law: one fixed reversible rule (lane-parallel Wolfram lifts, routing,
// exchange by address) that runs native IR programs stored as data. Its oracle is the
// native IR interpreter, which tests/native-ir.test.ts checks against computer's RV32 core.

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const DATA = 0x80004000;
const GATE_LAW_LIFTS_PER_CYCLE = 153_352; // runtime/src/nativeRv32Law.ts, measured
const words = (a: number[]) => new Uint8Array(new Uint32Array(a).buffer);
const text = (s: string) => new TextEncoder().encode(s);
const snap = (law: NativeWordLaw) => JSON.stringify(law.snapshot(), (_, v) => (typeof v === 'bigint' ? v.toString() : v));

const BIN_FNS: BinFn[] = [
  'add', 'sub', 'mul', 'udiv', 'sdiv', 'urem', 'srem', 'shl', 'lshr', 'ashr', 'and', 'or', 'xor',
  'eq', 'ne', 'ult', 'ule', 'ugt', 'uge', 'slt', 'sle', 'sgt', 'sge', 'smin', 'smax', 'umin', 'umax',
];

describe('native word law: the softspace law runs native IR programs', () => {
  const mods: Record<'c' | 'cpp' | 'rs', IrModule> = {} as never;
  const progs: Record<'c' | 'cpp' | 'rs', WordProgram> = {} as never;

  before(() => {
    mods.c = parseLlvmModule(readFileSync(join(FIX, 'programs.ll'), 'utf8'));
    mods.cpp = parseLlvmModule(readFileSync(join(FIX, 'programs_cpp.ll'), 'utf8'));
    mods.rs = parseLlvmModule(readFileSync(join(FIX, 'programs_rs.ll'), 'utf8'));
    for (const k of ['c', 'cpp', 'rs'] as const) progs[k] = compileWordProgram(mods[k]);
  });

  it('lane rules are Wolfram eq. 10 on every lane, for all 256 rules', () => {
    const one = Q.of(1);
    const zero = Q.of(0);
    // lanes 0..7 of (a, b, c) hold every input triple
    const A = 0b11110000n;
    const B = 0b11001100n;
    const C = 0b10101010n;
    for (let r = 0; r < 256; r++) {
      const rule = ruleObject(r);
      let want = 0n;
      for (let lane = 0; lane < 8; lane++) {
        const bitOf = (x: bigint) => ((x >> BigInt(lane)) & 1n ? one : zero);
        const v = evaluateRule(rule, bitOf(A), bitOf(B), bitOf(C));
        assert.ok(v.eq(zero) || v.eq(one));
        if (v.eq(one)) want |= 1n << BigInt(lane);
      }
      assert.equal(laneRuleByMinterms(r, A, B, C, 8), want, `rule ${r}`);
      assert.equal(laneRule(r, A, B, C, 8), want, `rule ${r} (direct path)`);
    }
  });

  it('the lift circuits compute every native IR operation at every width, and uncompute to blank', () => {
    let seed = 99;
    const rnd = (w: number) => {
      let x = 0n;
      for (let i = 0; i < w; i += 16) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        x = (x << 16n) | BigInt(seed >>> 16);
      }
      return x & ((1n << BigInt(w)) - 1n);
    };
    for (const w of [1, 8, 16, 32, 64]) {
      const m = (1n << BigInt(w)) - 1n;
      const edge = [0n, 1n, m, m >> 1n, (m >> 1n) + 1n, 2n & m, 3n & m];
      const pairs: [bigint, bigint][] = [];
      for (const a of edge) for (const b of edge) pairs.push([a, b]);
      for (let i = 0; i < 12; i++) pairs.push([rnd(w), rnd(w)], [rnd(w), rnd(w) >> BigInt(i % w)]);
      for (const fn of BIN_FNS)
        for (const [a, b] of pairs) {
          for (const known of [false, true]) {
            const C = new Circuit();
            const out = binCircuit(C, fn, C.input(a), C.input(b), w, known ? b : undefined);
            const width = ['eq', 'ne', 'ult', 'ule', 'ugt', 'uge', 'slt', 'sle', 'sgt', 'sge'].includes(fn) ? 1 : w;
            assert.equal(C.v[out] & ((1n << BigInt(width)) - 1n), evalBin(fn, a, b, w), `${fn} i${w} ${a} ${b}`);
            C.uncompute();
          }
        }
    }
    // the adder exhaustively on 4 lanes, with and without carry in
    for (let a = 0n; a < 16n; a++)
      for (let b = 0n; b < 16n; b++)
        for (const cin of [false, true]) {
          const C = new Circuit();
          const r = addCircuit(C, C.input(a), C.input(b), 4, cin);
          const s = a + b + (cin ? 1n : 0n);
          assert.equal(C.v[r.sum], s & 15n);
          assert.equal(C.v[r.cout], s >> 4n);
        }
  });

  it('runs C, C++ and Rust with the native IR\'s results, then rewinds to the exact initial state', () => {
    const cases: ['c' | 'cpp' | 'rs', string, number[], Uint8Array?][] = [
      ['c', 'gcd', [1071, 462]], ['c', 'fib', [25]], ['c', 'fact', [12]], ['c', 'collatz', [27]],
      ['c', 'mixed', [-37, 5]], ['c', 'mixed', [-2147483648, -1]], ['c', 'mixed', [9, 0]],
      ['c', 'fibr', [10]], ['c', 'calls', [9]], ['c', 'local_array', [7]],
      ['c', 'isort', [DATA, 7], words([5, 3, 9, 1, 0xffffffff, 1, 0])], ['c', 'checksum', [DATA, 9], text('softspace')],
      ['cpp', 'ring_sum', [37]],
      ['rs', 'isqrt', [1_000_000]], ['rs', 'count_primes', [100]], ['rs', 'reverse', [DATA, 9], text('softspace')],
    ];
    for (const [m, fn, args, data] of cases) {
      const vm = new NativeMachine(mods[m]);
      if (data) vm.writeBuffer(DATA, data);
      const want = vm.runBennett(fn, args, data ? [{ addr: DATA, len: data.length }] : []);

      const law = new NativeWordLaw(progs[m]);
      if (data) law.writeBytes(DATA, data);
      const start = snap(law);
      const got = law.run(fn, args);
      if (mods[m].functions.get(fn)!.ret.kind !== 'void') assert.equal(got, want.value, `${m} ${fn}(${args})`);
      if (data) assert.deepEqual(law.readBytes(DATA, data.length), want.outputs[0], `${fn}: memory`);
      assert.ok(law.H.length > 0);
      law.rewind();
      assert.equal(snap(law), start, `${fn}: rewind`);
      assert.equal(law.stats.steps, 0);
    }
  });

  it('one law for every program: the program is data, and changing it changes the run', () => {
    // the same class and the same step function run every program; only code differs
    const law = new NativeWordLaw(progs.c);
    assert.equal(law.run('fib', [20]), 6765n);
    const prog = compileWordProgram(mods.c);
    const fibEntry = prog.functions.get('fib')!.entry;
    const at = prog.code.findIndex((s, i) => i >= fibEntry && s.ins.k === 'op' && s.ins.ins.op === 'bin' && s.ins.ins.fn === 'add' && 'reg' in s.ins.ins.b);
    const slot = prog.code[at];
    assert.ok(slot.ins.k === 'op' && slot.ins.ins.op === 'bin');
    prog.code[at] = { ...slot, ins: { k: 'op', ins: { ...slot.ins.ins, fn: 'sub' } } };
    const altered = new NativeWordLaw(prog);
    assert.notEqual(altered.run('fib', [20]), 6765n);
    altered.rewind(); // the altered program is still a bijection
    assert.equal(altered.H.length, 0);
  });

  it('negative_control cases: altered memory, an altered register and a disturbed ancilla are reported', () => {
    const a = new NativeWordLaw(progs.c);
    a.writeBytes(DATA, words([3, 1, 2]));
    a.run('isort', [DATA, 3]);
    a.writeBytes(DATA + 4, words([99]));
    assert.throws(() => a.rewind(), /state_mismatch: store reversal found different memory/);

    const b = new NativeWordLaw(progs.c);
    b.boot('collatz', [27]);
    for (let i = 0; i < 300; i++) b.step();
    const live = b.R.findIndex((v, i) => i > 1 && v !== undefined && v > 1n);
    b.R[live] ^= 4n;
    assert.throws(() => b.rewind(), /state_mismatch|not blank|history/);

    const C = new Circuit();
    const s = addCircuit(C, C.input(5n), C.input(9n), 8, false);
    assert.equal(C.v[s.sum], 14n);
    C.v[C.tape[2].t] ^= 1n;
    assert.throws(() => C.uncompute(), /ancilla not blank/);
  });

  it('memory is addressed: a load is two exchanges, and a step costs tens of lifts, not a processor cycle', () => {
    const law = new NativeWordLaw(progs.c);
    law.writeBytes(DATA, text('abc'));
    law.boot('checksum', [DATA, 3]);
    while (!law.halted) {
      const slot = law.code[law.pc];
      const before = law.stats.exchanges;
      law.step();
      if (slot.ins.k === 'op' && slot.ins.ins.op === 'load') assert.ok(law.stats.exchanges - before <= 3, 'load: 2 exchanges (+1 if it is a join)');
    }
    const l2 = new NativeWordLaw(progs.c);
    l2.run('collatz', [27]);
    const perStep = l2.stats.lifts / l2.stats.steps;
    assert.ok(perStep < 50, `${perStep.toFixed(1)} lifts per step`);
    assert.ok(perStep * 1000 < GATE_LAW_LIFTS_PER_CYCLE);
  });
});
