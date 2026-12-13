// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  compileLiftProgram, decoder, liftMachineFor, progLift, readStore, router, runLiftProgram, storeDelta, type LiftProgram,
} from '../src/liftMachine.js';
import { parseLlvmModule } from '../src/llvmFrontend.js';
import { NativeMachine, type IrModule } from '../src/nativeIr.js';
import { Circuit, applySpec, laneRule } from '../src/nativeWordLaw.js';

// The native word law's two declared primitives, addressing and dispatch, built from
// lifts and routing: the universal lift machine applies one fixed lift schedule per
// step; programs (rule numbers, operand addresses, wiring) are data in its program store.

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const BASE = 0x80000000;
const DATA = BASE + 0x200;
const words = (a: number[]) => new Uint8Array(new Uint32Array(a).buffer);
const text = (s: string) => new TextEncoder().encode(s);
const mask = (w: number) => (1n << BigInt(w)) - 1n;

let seed = 2024;
const rnd = (bits: number) => {
  let x = 0n;
  for (let i = 0; i < bits; i += 16) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    x = (x << 16n) | BigInt(seed >>> 16);
  }
  return x & mask(bits);
};

describe('universal lift machine: addressing and dispatch built from lifts', () => {
  let c: IrModule;
  let rs: IrModule;
  before(() => {
    c = parseLlvmModule(readFileSync(join(FIX, 'programs.ll'), 'utf8'));
    rs = parseLlvmModule(readFileSync(join(FIX, 'programs_rs.ll'), 'utf8'));
  });

  it('addressing from lifts: decoder, read and write equal direct indexing for every address', () => {
    for (const [k, w] of [[1, 8], [3, 8], [5, 33]] as const) {
      const N = 1 << k;
      const store = rnd(N * w);
      for (let a = 0; a < N; a++) {
        const C = new Circuit();
        const addr = C.input(BigInt(a));
        assert.equal(C.v[decoder(C, addr, k)], 1n << BigInt(a));
        const st = C.input(store);
        assert.equal(C.v[readStore(C, st, k, w, addr)], (store >> BigInt(a * w)) & mask(w), `read k=${k} a=${a}`);
        const v = rnd(w);
        const d = storeDelta(C, k, w, addr, C.input(v));
        assert.equal(store ^ C.v[d], store ^ (v << BigInt(a * w)), `write k=${k} a=${a}`);
        C.uncompute();
      }
    }
  });

  it('dispatch from lifts: the programmable lift and router equal the rule and wiring they are given', () => {
    const W = 33;
    for (let r = 0; r < 256; r++) {
      const C = new Circuit();
      const [a, b, cc] = [rnd(W), rnd(W), rnd(W)];
      const out = progLift(C, C.input(BigInt(r)), C.input(a), C.input(b), C.input(cc), W);
      assert.equal(C.v[out], laneRule(r, a, b, cc, W), `rule ${r}`);
      C.uncompute();
    }
    for (let i = 0; i < 400; i++) {
      const wIn = 1 + Number(rnd(8) % BigInt(W));
      const spec = { l: Number(rnd(8) % 40n), wIn, r: Number(rnd(8) % 40n), arith: (rnd(1) & 1n) === 1n, wOut: 1 + Number(rnd(8) % BigInt(W)) };
      const x = rnd(W);
      const C = new Circuit();
      const f = { l: C.input(BigInt(spec.l)), wIn: C.input(BigInt(spec.wIn)), r: C.input(BigInt(spec.r)), arith: C.input(spec.arith ? 1n : 0n), wOut: C.input(BigInt(spec.wOut)) };
      assert.equal(C.v[router(C, C.input(x), f, W)], applySpec(x, spec), JSON.stringify(spec));
      C.uncompute();
    }
  });

  it('a phase that reads what it writes is caught by the uncompute check', () => {
    const C = new Circuit();
    const st = C.input(0x1234n);
    const v = readStore(C, st, 2, 8, C.input(1n)); // word 1 = 0x12
    const d = storeDelta(C, 2, 8, C.input(1n), v); // write into the word just read
    C.rebind(st, 0x1234n ^ C.v[d]);
    assert.throws(() => C.uncompute(), /ancilla not blank/);
  });

  it('runs C and Rust programs with the native IR\'s results, then rewinds exactly; the schedule never changes', () => {
    const cases: [IrModule, string, number[], Uint8Array?][] = [
      [c, 'fib', [5]],
      [c, 'collatz', [6]],
      [c, 'fibr', [4]],
      [c, 'gcd', [12, 8]],
      [c, 'isort', [DATA, 3], words([3, 1, 2])],
      [c, 'checksum', [DATA, 2], text('ab')],
      [rs, 'reverse', [DATA, 4], text('abcd')],
    ];
    for (const [mod, fn, args, data] of cases) {
      const p = compileLiftProgram(mod, fn, args, { data: data ? [{ addr: DATA, bytes: data }] : [] });
      const vm = new NativeMachine(mod, { stackTop: BASE + 0x400, globalBase: BASE });
      if (data) vm.writeBuffer(DATA, data);
      const want = vm.runBennett(fn, args, data ? [{ addr: DATA, len: data.length }] : []);

      const m = liftMachineFor(p);
      const start = m.snapshot();
      const perStep = new Set<number>();
      while (m.pc !== p.haltPc) {
        m.step();
        perStep.add(m.lastStepLifts);
      }
      if (p.retBits) assert.equal(m.reg(p.frameBase) & mask(p.retBits), want.value, `${fn}(${args})`);
      if (data) assert.deepEqual(m.memBytes(DATA, data.length), want.outputs[0], `${fn}: memory`);
      assert.equal(perStep.size, 1, `${fn}: one lift schedule for every step`);
      while (m.stats.steps > 0) {
        m.unstep();
        perStep.add(m.lastStepLifts);
      }
      assert.equal(perStep.size, 1);
      assert.deepEqual(m.snapshot(), start, `${fn}: rewind`);
    }
  });

  it('the program is data: changing one program word changes the run, and the run is still a bijection', () => {
    const p = compileLiftProgram(c, 'fib', [5]);
    assert.equal(runLiftProgram(p), 5n);
    // flip the rule of the first addition's sum lift (rule 150 → 105, its complement)
    const at = p.micros.findIndex((m) => m.rule === 150);
    const W = p.cfg.W;
    const L = liftMachineFor(p).layout;
    const f = L.get('rule');
    const prog = p.prog ^ (0xffn << BigInt(at * L.width + f.off));
    const altered: LiftProgram = { ...p, prog };
    const m = liftMachineFor(altered);
    const start = m.snapshot();
    let n = 0;
    while (m.pc !== p.haltPc && n++ < 1200) m.step(); // the unaltered run takes 517 steps
    assert.notEqual(m.reg(p.frameBase) & mask(W), 5n);
    while (m.stats.steps > 0) m.unstep();
    assert.deepEqual(m.snapshot(), start);
  });

  it('negative_control: memory altered during a run does not rewind to the start', () => {
    const p = compileLiftProgram(c, 'isort', [DATA, 3], { data: [{ addr: DATA, bytes: words([3, 1, 2]) }] });
    const m = liftMachineFor(p);
    const start = m.snapshot();
    runLiftProgram(p, m);
    m.state.mem ^= 0x63n << BigInt(8 * (DATA + 4 - BASE));
    let threw = false;
    try {
      while (m.stats.steps > 0) m.unstep();
    } catch {
      threw = true;
    }
    // the law is a bijection, so a different state cannot rewind to the same start
    if (!threw) assert.notDeepEqual(m.snapshot(), start);
  });
});
