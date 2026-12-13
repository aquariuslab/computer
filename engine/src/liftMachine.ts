// Authored by: @greebledmind
/**
 * The universal lift machine: the native word law with its two declared primitives,
 * addressing and dispatch, built from lifts and routing.
 *
 * Addressing. Every store (register file, byte memory, history, program) is one wide
 * word of N·w lanes. Reading word a: a decoder (one XNOR lift per address bit
 * against a constant lane pattern, then an AND tree) gives a one-hot select; it is
 * fanned to w lanes per word, ANDed with the store, and XOR-folded down to one word.
 * Writing XORs fan(select) ∧ tile(value) into the store. A fixed schedule cannot do
 * better than touching all N words: a word the schedule never reads cannot
 * influence the result, and any word may be the addressed one. So work is Θ(N) per
 * access; the depth is O(log N).
 *
 * Dispatch. There is nothing to dispatch: every step applies the same lift schedule.
 * The program word supplies the data that a host would otherwise choose by:
 *   rule number r      → a programmable lift: ⊕_k fan(r_k) ∧ minterm_k(a, b, c)
 *   operand addresses  → register reads (absolute, or relative to the frame pointer)
 *   wiring (a Spec)    → a programmable router: barrel shifts and thermometer masks
 *   result width       → a thermometer mask
 *   memory exchange    → reg[x] ↔ M[reg[y] + off] (n bytes), gated by a flag
 *   history exchange   → reg[x] ↔ H[hp], hp += 1, gated by a flag
 *   frame delta        → fp += δ
 * and pc += (BR = 0 ? 1 : BR), with BR an ordinary register (branch register
 * control, as in reversible processors). A jump sets BR; the landing either clears
 * it with the static offset or exchanges it into the history (several predecessors).
 *
 * Each step is a sequence of XOR phases. A phase computes into blank ancillas, XORs
 * its result into one part of the state that it does not read, re-reads the state,
 * and runs its lifts backwards, checking every ancilla is blank. Exchanges are three
 * XOR phases (x ^= y; y ^= x; x ^= y); in-place additions use a scratch word. So the
 * step is a bijection, `unstep` is its inverse, and the number of lifts per step
 * does not depend on the program or the data (the tests check this).
 */
import { R_AND, R_COPY, R_XOR, liftRule } from './nativeLaw.ts';
import { layoutGlobals, typeBits, type Instr, type IrFunction, type IrModule, type Operand } from './nativeIr.ts';
import {
  Circuit, R_OR, WIDE, Z, addCircuit, applySpec, binCircuit, bit, isZero, mulCircuit, mux, not, not1, shl, specFan, specSext,
  type Spec,
} from './nativeWordLaw.ts';

const mask = (w: number) => (1n << BigInt(w)) - 1n;
const R_XNOR = liftRule((a, b) => 1 - (a ^ b)); // 195
const log2 = (n: number) => Math.max(1, Math.ceil(Math.log2(n)));

// ── stores built from lifts ─────────────────────────────────────────────────

const laneBitCache = new Map<string, bigint>();
/** Lanes j (0 ≤ j < 2^k) whose index has bit i set: a constant of the wiring. */
function laneBit(k: number, i: number): bigint {
  const key = `${k}:${i}`;
  let v = laneBitCache.get(key);
  if (v === undefined) {
    v = 0n;
    for (let j = 0; j < 1 << k; j++) if ((j >> i) & 1) v |= 1n << BigInt(j);
    laneBitCache.set(key, v);
  }
  return v;
}
const repunitCache = new Map<string, bigint>();
function repunit(n: number, w: number): bigint {
  const key = `${n}:${w}`;
  let v = repunitCache.get(key);
  if (v === undefined) {
    v = 0n;
    for (let j = 0; j < n; j++) v |= 1n << BigInt(j * w);
    repunitCache.set(key, v);
  }
  return v;
}
const bitLength = (x: bigint) => (x === 0n ? 0 : x.toString(2).length);

/** Lane 0 copied to n lanes (fan-out wiring). */
const fanTo = (C: Circuit, x: number, n: number) => C.route(x, (v) => (v & 1n ? mask(n) : 0n));
/** Each lane of a select word fanned to w lanes (wiring). */
const spread = (C: Circuit, sel: number, w: number) =>
  C.route(sel, (v) => {
    let out = 0n;
    for (let x = v; x; ) {
      const j = bitLength(x) - 1;
      out |= mask(w) << BigInt(j * w);
      x ^= 1n << BigInt(j);
    }
    return out;
  });
/** A w-lane word copied into n consecutive words (wiring). */
const tile = (C: Circuit, x: number, n: number, w: number) => C.route(x, (v) => (v & mask(w)) * repunit(n, w));
const and = (C: Circuit, a: number, b: number, w: number) => C.lift(R_AND, a, b, Z, w);
const xor = (C: Circuit, a: number, b: number, w: number) => C.lift(R_XOR, a, b, Z, w);

/** One-hot select of the 2^k lanes from the low k bits of addr: k XNOR lifts and an AND tree. */
export function decoder(C: Circuit, addr: number, k: number): number {
  const N = 1 << k;
  const terms: number[] = [];
  for (let i = 0; i < k; i++) terms.push(C.lift(R_XNOR, fanTo(C, bit(C, addr, i), N), C.input(laneBit(k, i)), Z, N));
  while (terms.length > 1) {
    const x = terms.shift()!;
    const y = terms.shift()!;
    terms.push(and(C, x, y, N));
  }
  return terms[0];
}

/** XOR-fold n words of w lanes down to `keep` words (the other words must be blank or are summed). */
function fold(C: Circuit, g: number, n: number, w: number, keep = 1): number {
  for (let len = n; len > keep; len /= 2) {
    const half = (len / 2) * w;
    g = xor(C, C.route(g, (v) => v & mask(half)), C.route(g, (v) => v >> BigInt(half)), half);
  }
  return g;
}

/** store[addr] as a w-lane word (copy; the store is unchanged). */
export function readStore(C: Circuit, store: number, k: number, w: number, addr: number): number {
  const sel = decoder(C, addr, k);
  return fold(C, and(C, spread(C, sel, w), store, (1 << k) * w), 1 << k, w);
}

/** The delta that XORs `value` (gated by lane 0 of `gate`) into store[addr]. */
export function storeDelta(C: Circuit, k: number, w: number, addr: number, value: number, gate?: number): number {
  const sel = decoder(C, addr, k);
  const v = gate === undefined ? value : and(C, value, fanTo(C, gate, w), w);
  return and(C, spread(C, sel, w), tile(C, v, 1 << k, w), (1 << k) * w);
}

/** Programmable shift: `amt` (a wire) selects the stages. */
function barrel(C: Circuit, x: number, amt: number, stages: number, w: number, dir: 'l' | 'r'): number {
  for (let s = 0; s < stages; s++) {
    const d = BigInt(1 << s);
    const moved = C.route(x, dir === 'l' ? (v) => (v << d) & mask(w) : (v) => v >> d);
    x = mux(C, bit(C, amt, s), moved, x, w);
  }
  return x;
}
/** Lanes i < n as a mask (n a wire): ¬(ones ≪ n). */
function thermo(C: Circuit, n: number, stages: number, w: number): number {
  return not(C, barrel(C, C.input(mask(w)), n, stages, w, 'l'), w);
}
function orFold(C: Circuit, x: number, w: number): number {
  for (let d = 1; d < w; d *= 2) x = C.lift(R_OR, x, C.route(x, (v) => v >> BigInt(d)), Z, w);
  return x;
}

/** The programmable router: applySpec with the Spec given as wires. */
export function router(C: Circuit, x: number, f: { l: number; wIn: number; r: number; arith: number; wOut: number }, W: number): number {
  const y1 = barrel(C, x, f.l, 7, W, 'l');
  const m = thermo(C, f.wIn, 7, W);
  const y2 = and(C, y1, m, W);
  const top = and(C, y2, not(C, C.route(m, (v) => v >> 1n), W), W); // lane wIn − 1 only
  const s = and(C, orFold(C, top, W), f.arith, 1);
  const y3 = barrel(C, y2, f.r, 7, W, 'r');
  const fill = and(C, m, not(C, barrel(C, m, f.r, 7, W, 'r'), W), W);
  const y4 = xor(C, y3, and(C, fanTo(C, s, W), fill, W), W);
  return and(C, y4, thermo(C, f.wOut, 7, W), W);
}

/** The programmable lift: rule bits r_k select minterms (each minterm is the Wolfram rule 2^k). */
export function progLift(C: Circuit, rule: number, a: number, b: number, c: number, W: number): number {
  let acc = -1;
  for (let k = 0; k < 8; k++) {
    const term = and(C, fanTo(C, bit(C, rule, k), W), C.lift(1 << k, a, b, c, W), W);
    acc = acc < 0 ? term : xor(C, acc, term, W);
  }
  return acc;
}

// ── microcode ───────────────────────────────────────────────────────────────

export type RegRef = { readonly kind: 'fixed' | 'const' | 'scratch' | 'rel'; readonly idx: number };
export interface MOpnd { readonly ref: RegRef; readonly spec: Spec }
export interface Micro {
  readonly rule: number;
  readonly t: RegRef;
  readonly a: MOpnd;
  readonly b: MOpnd;
  readonly c: MOpnd;
  readonly wRes: number;
  readonly mem: { readonly on: boolean; readonly x: RegRef; readonly y: RegRef; readonly n: number; readonly off: number };
  readonly push: { readonly on: boolean; readonly x: RegRef };
  readonly fpDelta: number;
}

export const FIXED = { ZERO: 0, BR: 1, SP: 2, LS: 3, LS2: 4 } as const;
const fixed = (idx: number): RegRef => ({ kind: 'fixed', idx });
const ZERO = fixed(FIXED.ZERO);
const BR = fixed(FIXED.BR);
const SP = fixed(FIXED.SP);
const LS = fixed(FIXED.LS);
const LS2 = fixed(FIXED.LS2);
const ID: Spec = { l: 0, wIn: WIDE, r: 0, arith: false, wOut: WIDE };
const op = (ref: RegRef, spec: Spec = ID): MOpnd => ({ ref, spec });
const NOOP: Micro = {
  rule: 0, t: ZERO, a: op(ZERO), b: op(ZERO), c: op(ZERO), wRes: 0,
  mem: { on: false, x: ZERO, y: ZERO, n: 0, off: 0 }, push: { on: false, x: ZERO }, fpDelta: 0,
};
const liftM = (rule: number, t: RegRef, a: MOpnd, wRes: number, b: MOpnd = op(ZERO), c: MOpnd = op(ZERO)): Micro => ({ ...NOOP, rule, t, a, b, c, wRes });

/** Field layout of a program word. */
export class Layout {
  readonly fields = new Map<string, { off: number; w: number }>();
  readonly width: number;
  readonly k: number;
  constructor(k: number) {
    this.k = k;
    let off = 0;
    const add = (name: string, w: number) => {
      this.fields.set(name, { off, w });
      off += w;
    };
    add('rule', 8);
    add('t_abs', 1);
    add('t_idx', k);
    for (const p of ['a', 'b', 'c']) {
      add(`${p}_abs`, 1);
      add(`${p}_idx`, k);
      add(`${p}_l`, 7);
      add(`${p}_wIn`, 7);
      add(`${p}_r`, 7);
      add(`${p}_arith`, 1);
      add(`${p}_wOut`, 7);
    }
    add('wRes', 7);
    add('mem_on', 1);
    add('mx_abs', 1);
    add('mx_idx', k);
    add('my_abs', 1);
    add('my_idx', k);
    add('mem_n', 4);
    add('mem_off', 12);
    add('push_on', 1);
    add('px_abs', 1);
    add('px_idx', k);
    add('fp_delta', k);
    this.width = off;
  }
  get(name: string) {
    const f = this.fields.get(name);
    if (!f) throw new RangeError(`no field ${name}`);
    return f;
  }
}

// ── the machine ─────────────────────────────────────────────────────────────

export interface LiftMachineConfig {
  readonly W: number;
  readonly k: number;
  readonly memBits: number;
  readonly memBase: number;
  readonly histBits: number;
  readonly progBits: number;
  readonly pcBits: number;
  readonly ptrBits: number;
}

type StateName = 'reg' | 'mem' | 'hist' | 'prog' | 'pc' | 'fp' | 'hp' | 'ir' | 'tmp';

export interface LiftMachineStats {
  steps: number;
  lifts: number;
  /** Σ lanes over all lifts: the work. */
  laneWork: number;
}

export class UniversalLiftMachine {
  readonly cfg: LiftMachineConfig;
  readonly layout: Layout;
  readonly state: Record<StateName, bigint>;
  readonly stats: LiftMachineStats = { steps: 0, lifts: 0, laneWork: 0 };
  /** Lifts of the most recent step (constant over steps: the schedule is fixed). */
  lastStepLifts = 0;
  private phaseLifts = 0;

  constructor(cfg: LiftMachineConfig, init: { reg: bigint; mem: bigint; prog: bigint; pc: number; fp: number }) {
    this.cfg = cfg;
    this.layout = new Layout(cfg.k);
    this.state = { reg: init.reg, mem: init.mem, hist: 0n, prog: init.prog, pc: BigInt(init.pc), fp: BigInt(init.fp), hp: 0n, ir: 0n, tmp: 0n };
  }

  /** One XOR phase: compute, XOR into `target`, re-read the state, uncompute (checked). */
  private phase(build: (C: Circuit, I: (s: StateName) => number) => { target: StateName; delta: number }): void {
    const C = new Circuit();
    const wires = new Map<StateName, number>();
    const I = (s: StateName) => {
      let w = wires.get(s);
      if (w === undefined) {
        w = C.input(this.state[s]);
        wires.set(s, w);
      }
      return w;
    };
    const { target, delta } = build(C, I);
    this.state[target] ^= C.v[delta];
    const tw = wires.get(target);
    if (tw !== undefined) C.rebind(tw, this.state[target]);
    let work = 0;
    for (const e of C.tape) work += e.w;
    C.uncompute();
    this.phaseLifts += 2 * C.tape.length + 1;
    this.stats.laneWork += 2 * work;
  }

  private F(C: Circuit, ir: number, name: string): number {
    const f = this.layout.get(name);
    return C.route(ir, (v) => (v >> BigInt(f.off)) & mask(f.w));
  }

  private addr(C: Circuit, ir: number, fp: number, p: string): number {
    const k = this.cfg.k;
    const idx = this.F(C, ir, `${p}_idx`);
    const rel = addCircuit(C, fp, idx, k, false).sum;
    return mux(C, this.F(C, ir, `${p}_abs`), idx, rel, k);
  }

  private ne(C: Circuit, x: number, y: number, w: number): number {
    return not1(C, isZero(C, xor(C, x, y, w), w));
  }

  // phases
  private fetch = () =>
    this.phase((C, I) => {
      const pcLow = C.route(I('pc'), (v) => v & mask(this.cfg.progBits));
      return { target: 'ir', delta: readStore(C, I('prog'), this.cfg.progBits, this.layout.width, pcLow) };
    });

  private liftPhase = () =>
    this.phase((C, I) => {
      const { W, k } = this.cfg;
      const ir = I('ir');
      const opnd = (p: string) => {
        const a = this.addr(C, ir, I('fp'), p);
        const v = readStore(C, I('reg'), k, W, a);
        const y = router(C, v, {
          l: this.F(C, ir, `${p}_l`), wIn: this.F(C, ir, `${p}_wIn`), r: this.F(C, ir, `${p}_r`),
          arith: this.F(C, ir, `${p}_arith`), wOut: this.F(C, ir, `${p}_wOut`),
        }, W);
        return { a, y };
      };
      const A = opnd('a');
      const B = opnd('b');
      const Cc = opnd('c');
      const t = this.addr(C, ir, I('fp'), 't');
      const R = and(C, progLift(C, this.F(C, ir, 'rule'), A.y, B.y, Cc.y, W), thermo(C, this.F(C, ir, 'wRes'), 7, W), W);
      // writing an operand would not be invertible: such a lift does nothing
      const gate = and(C, and(C, this.ne(C, t, A.a, k), this.ne(C, t, B.a, k), 1), this.ne(C, t, Cc.a, k), 1);
      return { target: 'reg', delta: storeDelta(C, k, W, t, R, gate) };
    });

  private memAddr(C: Circuit, I: (s: StateName) => number) {
    const { W, k, ptrBits, memBits } = this.cfg;
    const ir = I('ir');
    const x = this.addr(C, ir, I('fp'), 'mx');
    const y = this.addr(C, ir, I('fp'), 'my');
    const base = readStore(C, I('reg'), k, W, y);
    const off = C.route(this.F(C, ir, 'mem_off'), specSext(12, ptrBits));
    const a = addCircuit(C, base, off, ptrBits, false).sum;
    const on = this.F(C, ir, 'mem_on');
    const n = this.F(C, ir, 'mem_n');
    if (C.v[on] === 1n) {
      const at = Number(C.v[a]);
      const nb = Number(C.v[n]);
      if (((at - this.cfg.memBase) >>> 0) + nb > 1 << memBits) throw new RangeError(`address 0x${at.toString(16)} outside the memory window`);
    }
    const gate = and(C, on, this.ne(C, x, y, k), 1);
    const low = C.route(a, (v) => v & mask(memBits));
    const nm = thermo(C, n, 4, 8); // byte lanes k < n
    const N = 1 << memBits;
    const sel = decoder(C, low, memBits);
    let multi = -1;
    for (let j = 0; j < 8; j++) {
      const t = and(C, fanTo(C, bit(C, nm, j), N), C.route(sel, (v) => (v << BigInt(j)) & mask(N)), N);
      multi = multi < 0 ? t : xor(C, multi, t, N);
    }
    return { x, gate, low, nm, multi, N };
  }

  private rot(C: Circuit, x: number, amt: number, dir: 'l' | 'r'): number {
    for (let s = 0; s < 3; s++) {
      const d = BigInt(8 << s);
      const moved = C.route(x, dir === 'r' ? (v) => ((v >> d) | (v << (64n - d))) & mask(64) : (v) => ((v << d) | (v >> (64n - d))) & mask(64));
      x = mux(C, bit(C, amt, s), moved, x, 64);
    }
    return x;
  }

  /** reg[x] ^= M[a .. a+n) (phases 1 and 3 of the exchange). */
  private memToReg = () =>
    this.phase((C, I) => {
      const { W, k } = this.cfg;
      const m = this.memAddr(C, I);
      const g = and(C, spread(C, m.multi, 8), I('mem'), m.N * 8);
      const bytes = this.rot(C, fold(C, g, m.N / 8, 64), m.low, 'r');
      const v = C.route(and(C, bytes, spread(C, m.nm, 8), 64), (x) => x & mask(W));
      return { target: 'reg', delta: storeDelta(C, k, W, m.x, v, m.gate) };
    });

  /** M[a .. a+n) ^= reg[x] (phase 2). */
  private regToMem = () =>
    this.phase((C, I) => {
      const { W, k } = this.cfg;
      const m = this.memAddr(C, I);
      const v = and(C, C.route(readStore(C, I('reg'), k, W, m.x), (x) => x & mask(64)), spread(C, m.nm, 8), 64);
      const d = and(C, this.rot(C, v, m.low, 'l'), fanTo(C, m.gate, 64), 64);
      return { target: 'mem', delta: and(C, spread(C, m.multi, 8), tile(C, d, m.N / 8, 64), m.N * 8) };
    });

  private histToReg = () =>
    this.phase((C, I) => {
      const { W, k, histBits } = this.cfg;
      const ir = I('ir');
      const x = this.addr(C, ir, I('fp'), 'px');
      const h = readStore(C, I('hist'), histBits, W, I('hp'));
      return { target: 'reg', delta: storeDelta(C, k, W, x, h, this.F(C, ir, 'push_on')) };
    });

  private regToHist = () =>
    this.phase((C, I) => {
      const { W, k, histBits } = this.cfg;
      const ir = I('ir');
      const x = this.addr(C, ir, I('fp'), 'px');
      const v = readStore(C, I('reg'), k, W, x);
      return { target: 'hist', delta: storeDelta(C, histBits, W, I('hp'), v, this.F(C, ir, 'push_on')) };
    });

  /** X += f in place, with the scratch word: tmp ^= X+f; X ^= tmp; tmp ^= X; X ^= tmp; tmp ^= X−f. */
  private inPlaceAdd(X: 'pc' | 'fp' | 'hp', w: number, f: (C: Circuit, I: (s: StateName) => number) => number, inverse: boolean): void {
    const parts: (() => void)[] = [
      () => this.phase((C, I) => ({ target: 'tmp', delta: addCircuit(C, I(X), f(C, I), w, false).sum })),
      () => this.phase((C, I) => ({ target: X, delta: C.route(I('tmp'), (v) => v) })),
      () => this.phase((C, I) => ({ target: 'tmp', delta: C.route(I(X), (v) => v) })),
      () => this.phase((C, I) => ({ target: X, delta: C.route(I('tmp'), (v) => v) })),
      () => this.phase((C, I) => ({ target: 'tmp', delta: addCircuit(C, I(X), not(C, f(C, I), w), w, true).sum })),
    ];
    for (const p of inverse ? parts.reverse() : parts) p();
  }
  private hpAdd = (inv: boolean) => this.inPlaceAdd('hp', this.cfg.histBits, (C, I) => this.F(C, I('ir'), 'push_on'), inv);
  private fpAdd = (inv: boolean) => this.inPlaceAdd('fp', this.cfg.k, (C, I) => this.F(C, I('ir'), 'fp_delta'), inv);
  private pcAdd = (inv: boolean) =>
    this.inPlaceAdd('pc', this.cfg.pcBits, (C, I) => {
      const { W, pcBits } = this.cfg;
      const br = C.route(I('reg'), (v) => (v >> BigInt(FIXED.BR * W)) & mask(pcBits)); // a fixed register: wiring
      return mux(C, isZero(C, br, pcBits), C.input(1n), br, pcBits);
    }, inv);

  private begin(): void {
    this.phaseLifts = 0;
  }
  private end(): void {
    if (this.state.ir !== 0n || this.state.tmp !== 0n) throw new Error('state_mismatch: scratch not blank between steps');
    this.lastStepLifts = this.phaseLifts;
    this.stats.lifts += this.phaseLifts;
  }

  /** One application of the law: the same lift schedule every time. */
  step(): void {
    this.begin();
    this.fetch();
    this.liftPhase();
    this.memToReg();
    this.regToMem();
    this.memToReg();
    this.histToReg();
    this.regToHist();
    this.histToReg();
    this.hpAdd(false);
    this.fpAdd(false);
    this.fetch();
    this.pcAdd(false);
    this.end();
    this.stats.steps++;
  }

  /** The exact inverse of `step`. */
  unstep(): void {
    this.begin();
    this.pcAdd(true);
    this.fetch();
    this.fpAdd(true);
    this.hpAdd(true);
    this.histToReg();
    this.regToHist();
    this.histToReg();
    this.memToReg();
    this.regToMem();
    this.memToReg();
    this.liftPhase();
    this.fetch();
    this.end();
    this.stats.steps--;
  }

  get pc(): number {
    return Number(this.state.pc);
  }
  get fp(): number {
    return Number(this.state.fp);
  }
  get hp(): number {
    return Number(this.state.hp);
  }
  reg(i: number): bigint {
    return (this.state.reg >> BigInt(i * this.cfg.W)) & mask(this.cfg.W);
  }
  memBytes(addr: number, n: number): Uint8Array {
    const o = (addr - this.cfg.memBase) >>> 0;
    return Uint8Array.from({ length: n }, (_, i) => Number((this.state.mem >> BigInt(8 * (o + i))) & 0xffn));
  }
  snapshot() {
    const s = this.state;
    return { reg: s.reg, mem: s.mem, hist: s.hist, pc: s.pc, fp: s.fp, hp: s.hp, ir: s.ir, tmp: s.tmp };
  }
}

// ── compiling native IR to microcode ────────────────────────────────────────

type WireMeta =
  | { readonly kind: 'zero' }
  | { readonly kind: 'const'; readonly value: bigint }
  | { readonly kind: 'opnd'; readonly ref: RegRef }
  | { readonly kind: 'lift' }
  | { readonly kind: 'route'; readonly src: number; readonly spec: Spec };

/** A circuit that records its structure, so it can be emitted as microcode. */
class SymCircuit extends Circuit {
  readonly meta: WireMeta[] = [{ kind: 'zero' }];
  input(x: bigint): number {
    const w = super.input(x);
    this.meta[w] = { kind: 'const', value: x };
    return w;
  }
  operand(ref: RegRef): number {
    const w = super.input(0n);
    this.meta[w] = { kind: 'opnd', ref };
    return w;
  }
  route(x: number, f: Spec | ((v: bigint) => bigint)): number {
    if (typeof f === 'function') throw new Error('microcode routes must be Specs');
    const w = super.route(x, f);
    this.meta[w] = { kind: 'route', src: x, spec: f };
    return w;
  }
  lift(r: number, a: number, b: number, c: number, w: number): number {
    const t = super.lift(r, a, b, c, w);
    this.meta[t] = { kind: 'lift' };
    return t;
  }
}

class Label {
  pc = -1;
  readonly jumps: number[] = [];
  preds: () => number[] = () => this.jumps;
  fpDelta = 0;
}

interface FnInfo {
  readonly f: IrFunction;
  readonly entry: Label;
  readonly frameSize: number;
  readonly retJumps: number[];
  readonly slot: (r: number) => RegRef;
}

const RV = 0;
const LINK = 1;
const OFF = 2;

export interface LiftProgram {
  readonly cfg: LiftMachineConfig;
  readonly micros: readonly Micro[];
  readonly prog: bigint;
  readonly reg: bigint;
  readonly mem: bigint;
  readonly fp: number;
  readonly frameBase: number;
  readonly haltPc: number;
  readonly traps: ReadonlyMap<number, string>;
  readonly retBits: number;
  readonly counts: { readonly constants: number; readonly scratch: number; readonly code: number };
}

export interface LiftCompileOptions {
  readonly memBase?: number;
  readonly memBits?: number;
  readonly stackTop?: number;
  readonly globalBase?: number;
  readonly histBits?: number;
  readonly frameWords?: number;
  /** Bytes to place in memory before the run. */
  readonly data?: readonly { addr: number; bytes: Uint8Array }[];
}

/** Compile `entry(args)` and the functions it reaches into a program for the universal lift machine. */
export function compileLiftProgram(mod: IrModule, entry: string, args: readonly (bigint | number)[], opts: LiftCompileOptions = {}): LiftProgram {
  const P = mod.pointerBits;
  const pcBits = 20;
  const memBits = opts.memBits ?? 10;
  const memBase = opts.memBase ?? 0x80000000;
  const stackTop = opts.stackTop ?? memBase + (1 << memBits);
  const globals = layoutGlobals(mod, opts.globalBase ?? memBase);

  // functions reachable from the entry
  const reach: string[] = [];
  const visit = (name: string) => {
    if (reach.includes(name) || !mod.functions.has(name)) return;
    reach.push(name);
    for (const b of mod.functions.get(name)!.blocks) for (const ins of b.body) if (ins.op === 'call') visit(ins.fn);
  };
  visit(entry);
  if (!reach.length) throw new RangeError(`unknown function ${entry}`);

  let maxW = P;
  for (const n of reach)
    for (const t of mod.functions.get(n)!.regTypes) if (t.kind === 'int' || t.kind === 'ptr') maxW = Math.max(maxW, typeBits(t, P));
  const W = Math.max(maxW + 1, pcBits + 1);

  const code: (Micro | (() => Micro))[] = [];
  const constIdx = new Map<bigint, number>();
  const constVals: (bigint | (() => bigint))[] = [];
  const traps = new Map<number, string>();
  let maxScratch = 0;
  const constRef = (v: bigint): RegRef => {
    const x = v & mask(W);
    let i = constIdx.get(x);
    if (i === undefined) {
      i = constVals.length;
      constVals.push(x);
      constIdx.set(x, i);
    }
    return { kind: 'const', idx: i };
  };
  const constSym = (f: () => bigint): RegRef => {
    constVals.push(f);
    return { kind: 'const', idx: constVals.length - 1 };
  };
  const emit = (m: Micro | (() => Micro)) => code.push(m) - 1;
  const pcMod = (v: number) => BigInt(((v % (1 << pcBits)) + (1 << pcBits)) % (1 << pcBits));

  const placeLabel = (L: Label) => {
    L.pc = code.length;
    emit(() => {
      const preds = L.preds();
      if (preds.length === 1) return { ...liftM(R_COPY, BR, op(constRef(pcMod(L.pc - preds[0]))), pcBits), fpDelta: L.fpDelta };
      return { ...NOOP, push: { on: true, x: BR }, fpDelta: L.fpDelta };
    });
  };
  const jump = (L: Label, cond?: RegRef, fpDelta = 0) => {
    const s = code.length;
    L.jumps.push(s);
    emit(() => {
      const off = op(constRef(pcMod(L.pc - s)));
      const m = cond ? liftM(R_AND, BR, op(cond, specFan(W)), W, off) : liftM(R_COPY, BR, off, pcBits);
      return { ...m, fpDelta };
    });
  };

  /** Emit a circuit: forward lifts into scratch, dst ⊕= result, the lifts backwards. */
  const emitCircuit = (build: (C: SymCircuit) => number, dst: RegRef, w: number) => {
    const C = new SymCircuit();
    const out = build(C);
    const fwd: Micro[] = [];
    const refOf = new Map<number, RegRef>();
    let scratch = 0;
    const fresh = (): RegRef => ({ kind: 'scratch', idx: scratch++ });
    const resolve = (wire: number): MOpnd => {
      const known = refOf.get(wire);
      if (known) return op(known);
      const m = C.meta[wire];
      switch (m.kind) {
        case 'zero': return op(ZERO);
        case 'const': return op(constRef(m.value));
        case 'opnd': return op(m.ref);
        case 'lift': throw new Error('lift used before it was emitted');
        case 'route': {
          const srcMeta = C.meta[m.src];
          if (srcMeta.kind === 'route' && !refOf.has(m.src)) {
            const inner = resolve(m.src); // a route of a route: materialize the inner one
            const t = fresh();
            fwd.push(liftM(R_COPY, t, inner, W));
            refOf.set(m.src, t);
          }
          return op(resolve(m.src).ref, m.spec);
        }
      }
    };
    for (const e of C.tape) {
      const a = resolve(e.a);
      const b = resolve(e.b);
      const c = resolve(e.c);
      const t = fresh();
      fwd.push(liftM(e.r, t, a, Math.min(e.w, W), b, c));
      refOf.set(e.t, t);
    }
    const outOp = resolve(out);
    maxScratch = Math.max(maxScratch, scratch);
    for (const m of fwd) emit(m);
    emit(liftM(R_COPY, dst, outOp, w));
    for (let i = fwd.length - 1; i >= 0; i--) emit(fwd[i]);
  };

  // frames
  const infos = new Map<string, FnInfo>();
  for (const name of reach) {
    const f = mod.functions.get(name)!;
    const maxPhis = Math.max(0, ...f.blocks.map((b) => b.phis.length));
    infos.set(name, { f, entry: new Label(), frameSize: 3 + f.regTypes.length + maxPhis, retJumps: [], slot: (r) => ({ kind: 'rel', idx: 3 + r }) });
  }
  const rel = (idx: number): RegRef => ({ kind: 'rel', idx });

  const emitCall = (calleeName: string, args: readonly MOpnd[], callerSize: number, after: (S: number) => void) => {
    const ci = infos.get(calleeName)!;
    const S = callerSize;
    ci.f.params.forEach((r, i) => emit(liftM(R_COPY, rel(S + 3 + r), args[i], typeBits(ci.f.regTypes[r], P))));
    const L = new Label();
    L.fpDelta = -S;
    L.preds = () => ci.retJumps;
    emit(liftM(R_COPY, rel(S + LINK), op(constSym(() => BigInt(L.pc))), pcBits));
    jump(ci.entry, undefined, S);
    placeLabel(L);
    after(S);
    for (let i = 0; i < ci.frameSize; i++) emit({ ...NOOP, push: { on: true, x: rel(S + i) } });
  };

  const compileFunction = (info: FnInfo) => {
    const { f } = info;
    const S = info.frameSize;
    const slot = info.slot;
    const width = (r: number) => typeBits(f.regTypes[r], P);
    const opndRef = (o: Operand, w: number): RegRef =>
      'reg' in o ? slot(o.reg) : 'imm' in o ? constRef(o.imm & mask(w)) : constRef(BigInt(globals.addr.get(o.glob)!));
    const wire = (C: SymCircuit, o: Operand, w: number) => ('reg' in o ? C.operand(slot(o.reg)) : C.operand(opndRef(o, w)));
    const labels = f.blocks.map((_, i) => (i === 0 ? info.entry : new Label()));
    const stubs: { label: Label; from: number; to: number }[] = [];
    const edge = (from: number, to: number): Label => {
      if (!f.blocks[to].phis.length) return labels[to];
      const label = new Label();
      stubs.push({ label, from, to });
      return label;
    };

    const compileInstr = (ins: Instr) => {
      if ('save' in ins && ins.save && ins.dst !== null) emit({ ...NOOP, push: { on: true, x: slot(ins.dst) } });
      switch (ins.op) {
        case 'bin': {
          const bConst = 'reg' in ins.b ? undefined : ('imm' in ins.b ? ins.b.imm : BigInt(globals.addr.get(ins.b.glob)!)) & mask(ins.w);
          emitCircuit((C) => binCircuit(C, ins.fn, wire(C, ins.a, ins.w), wire(C, ins.b, ins.w), ins.w, bConst), slot(ins.dst), width(ins.dst));
          return;
        }
        case 'cast':
          emitCircuit((C) => {
            const a = wire(C, ins.a, ins.from);
            if (ins.kind !== 'sext') return C.lift(R_COPY, a, Z, Z, Math.min(ins.from, ins.to));
            return C.lift(R_COPY, C.route(a, specSext(ins.from, ins.to)), Z, Z, ins.to);
          }, slot(ins.dst), ins.to);
          return;
        case 'select':
          emitCircuit((C) => mux(C, wire(C, ins.c, 1), wire(C, ins.a, width(ins.dst)), wire(C, ins.b, width(ins.dst)), width(ins.dst)), slot(ins.dst), width(ins.dst));
          return;
        case 'lea':
          emitCircuit((C) => {
            let acc = C.lift(R_COPY, wire(C, ins.base, P), Z, Z, P);
            for (const t of ins.terms) {
              const raw = wire(C, t.idx, t.bits);
              const x = t.bits < P ? C.route(raw, specSext(t.bits, P)) : raw;
              const scale = t.scale & mask(P);
              const scaled = scale & (scale - 1n) ? mulCircuit(C, x, Z, P, scale) : shl(C, x, scale.toString(2).length - 1, P);
              acc = addCircuit(C, acc, scaled, P, false).sum;
            }
            if (ins.offset) acc = addCircuit(C, acc, C.input(ins.offset & mask(P)), P, false).sum;
            return acc;
          }, slot(ins.dst), P);
          return;
        case 'load': {
          const y = opndRef(ins.addr, P);
          const mem = { on: true, x: LS, y, n: ins.bytes, off: 0 };
          emit({ ...NOOP, mem });
          emit({ ...liftM(R_COPY, slot(ins.dst), op(LS), width(ins.dst)), mem });
          return;
        }
        case 'store': {
          const y = opndRef(ins.addr, P);
          emit({ ...liftM(R_COPY, LS, op(opndRef(ins.value, 8 * ins.bytes)), 8 * ins.bytes), mem: { on: true, x: LS, y, n: ins.bytes, off: 0 } });
          emit({ ...NOOP, push: { on: true, x: LS } });
          return;
        }
        case 'alloca':
          emitCircuit((C) => {
            const d = addCircuit(C, C.operand(SP), not(C, C.input(BigInt(ins.size)), P), P, true).sum;
            return C.lift(R_AND, d, C.input(mask(P) ^ BigInt(ins.align - 1)), Z, P);
          }, slot(ins.dst), P);
          emit({ ...NOOP, push: { on: true, x: SP } });
          emit(liftM(R_COPY, SP, op(slot(ins.dst)), P));
          return;
        case 'memset': case 'memcpy': {
          if (!('imm' in ins.len)) throw new RangeError(`${ins.op} with a run-time length is not supported by the lift machine yet`);
          const len = Number(ins.len.imm);
          if (len > 2047) throw new RangeError(`${ins.op} of ${len} bytes exceeds the offset field`);
          for (let i = 0; i < len; i++) {
            if (ins.op === 'memset') {
              const y = opndRef(ins.addr, P);
              emit({ ...liftM(R_COPY, LS, op(opndRef(ins.value, 8)), 8), mem: { on: true, x: LS, y, n: 1, off: i } });
            } else {
              const src = { on: true, x: LS2, y: opndRef(ins.src, P), n: 1, off: i };
              emit({ ...NOOP, mem: src });
              emit({ ...liftM(R_COPY, LS, op(LS2), 8), mem: src });
              emit({ ...NOOP, mem: { on: true, x: LS, y: opndRef(ins.dst, P), n: 1, off: i } });
            }
            emit({ ...NOOP, push: { on: true, x: LS } });
          }
          return;
        }
        case 'call': {
          const ci = infos.get(ins.fn);
          if (!ci) {
            traps.set(code.length, `call to undefined function ${ins.fn}`);
            emit(NOOP);
            return;
          }
          const args = ins.args.map((a, i) => op(opndRef(a, typeBits(ci.f.regTypes[ci.f.params[i]], P))));
          emitCall(ins.fn, args, S, (S2) => {
            if (ins.dst !== null) emit(liftM(R_COPY, slot(ins.dst), op(rel(S2 + RV)), width(ins.dst)));
          });
          return;
        }
      }
    };

    f.blocks.forEach((b, bi) => {
      placeLabel(labels[bi]);
      for (const ins of b.body) compileInstr(ins);
      const t = b.term;
      if (t.op === 'ret') {
        const rw = f.ret.kind === 'void' ? 0 : typeBits(f.ret, P);
        if (t.value) emit(liftM(R_COPY, rel(RV), op(opndRef(t.value, rw)), rw));
        const J = new Label();
        const negJ = constSym(() => pcMod(-J.pc));
        emitCircuit((C) => addCircuit(C, C.operand(rel(LINK)), C.operand(negJ), pcBits, false).sum, rel(OFF), pcBits);
        J.pc = emit(liftM(R_COPY, BR, op(rel(OFF)), pcBits));
        info.retJumps.push(J.pc);
      } else if (t.op === 'unreachable') {
        traps.set(code.length, `trap in ${f.name}${t.reason ? `: ${t.reason}` : ''}`);
        emit(NOOP);
      } else if (t.op === 'jmp') jump(edge(bi, t.target));
      else if (t.op === 'br') {
        if ('imm' in t.cond) jump(edge(bi, t.cond.imm & 1n ? t.t : t.f));
        else {
          jump(edge(bi, t.t), opndRef(t.cond, 1));
          jump(edge(bi, t.f));
        }
      } else throw new RangeError('switch is not supported by the lift machine yet');
    });
    for (const s of stubs) {
      placeLabel(s.label);
      const phis = f.blocks[s.to].phis;
      const save = f.blocks[s.to].inCycle;
      const temp = (i: number) => rel(3 + f.regTypes.length + i);
      phis.forEach((p, i) => emit(liftM(R_COPY, temp(i), op(opndRef(p.sources.get(s.from)!, width(p.dst))), width(p.dst))));
      phis.forEach((p, i) => {
        if (save) emit({ ...NOOP, push: { on: true, x: slot(p.dst) } });
        emit(liftM(R_COPY, slot(p.dst), op(temp(i)), width(p.dst)));
        emit(liftM(R_COPY, temp(i), op(slot(p.dst)), width(p.dst)));
      });
      jump(labels[s.to]);
    }
  };

  // boot: entry(args) from a one-word frame, then halt
  const main = infos.get(entry)!;
  const retBits = main.f.ret.kind === 'void' ? 0 : typeBits(main.f.ret, P);
  emitCall(entry, args.map((a, i) => op(constRef(BigInt(a) & mask(typeBits(main.f.regTypes[main.f.params[i]], P))))), 1, (S) => {
    if (retBits) emit(liftM(R_COPY, rel(0), op(rel(S + RV)), retBits));
  });
  const haltPc = emit(NOOP);
  for (const name of reach) compileFunction(infos.get(name)!);

  // resolve, then place registers: fixed | constants | scratch | frames
  const micros = code.map((m) => (typeof m === 'function' ? m() : m));
  const nFixed = 5;
  const constBase = nFixed;
  const scratchBase = constBase + constVals.length;
  const frameBase = scratchBase + maxScratch;
  const maxFrame = Math.max(...[...infos.values()].map((i) => i.frameSize));
  const k = log2(frameBase + (opts.frameWords ?? 16 * maxFrame) + 1);
  const progBits = log2(micros.length + 1);
  const cfg: LiftMachineConfig = { W, k, memBits, memBase, histBits: opts.histBits ?? 12, progBits, pcBits, ptrBits: P };
  const layout = new Layout(k);
  const phys = (r: RegRef): { abs: number; idx: number } =>
    r.kind === 'fixed' ? { abs: 1, idx: r.idx } : r.kind === 'const' ? { abs: 1, idx: constBase + r.idx } : r.kind === 'scratch' ? { abs: 1, idx: scratchBase + r.idx } : { abs: 0, idx: r.idx };
  const clampSpec = (s: Spec): Spec => {
    if (s.arith && (s.wIn > W || s.wOut > W)) throw new RangeError('arithmetic route wider than the register');
    return { ...s, wIn: Math.min(s.wIn, W), wOut: Math.min(s.wOut, W) };
  };
  const encode = (m: Micro): bigint => {
    let v = 0n;
    const put = (name: string, x: number | bigint) => {
      const f = layout.get(name);
      const val = BigInt(x) & mask(f.w);
      v |= val << BigInt(f.off);
    };
    put('rule', m.rule);
    const t = phys(m.t);
    put('t_abs', t.abs);
    put('t_idx', t.idx);
    for (const [p, o] of [['a', m.a], ['b', m.b], ['c', m.c]] as const) {
      const r = phys(o.ref);
      const s = clampSpec(o.spec);
      put(`${p}_abs`, r.abs);
      put(`${p}_idx`, r.idx);
      put(`${p}_l`, s.l);
      put(`${p}_wIn`, s.wIn);
      put(`${p}_r`, s.r);
      put(`${p}_arith`, s.arith ? 1 : 0);
      put(`${p}_wOut`, s.wOut);
    }
    put('wRes', Math.min(m.wRes, W));
    const x = phys(m.mem.x);
    const y = phys(m.mem.y);
    put('mem_on', m.mem.on ? 1 : 0);
    put('mx_abs', x.abs);
    put('mx_idx', x.idx);
    put('my_abs', y.abs);
    put('my_idx', y.idx);
    put('mem_n', m.mem.n);
    put('mem_off', m.mem.off);
    const px = phys(m.push.x);
    put('push_on', m.push.on ? 1 : 0);
    put('px_abs', px.abs);
    put('px_idx', px.idx);
    put('fp_delta', m.fpDelta);
    return v;
  };
  let prog = 0n;
  micros.forEach((m, i) => (prog |= encode(m) << BigInt(i * layout.width)));
  let reg = 0n;
  constVals.forEach((c, i) => (reg |= ((typeof c === 'function' ? c() : c) & mask(W)) << BigInt((constBase + i) * W)));
  reg |= (BigInt(stackTop) & mask(W)) << BigInt(FIXED.SP * W);
  let mem = 0n;
  const put = (a: number, b: number) => {
    const o = (a - memBase) >>> 0;
    if (o >= 1 << memBits) throw new RangeError(`byte at 0x${a.toString(16)} outside the memory window`);
    mem |= BigInt(b) << BigInt(8 * o);
  };
  for (const [a, b] of globals.bytes) put(a, b);
  for (const d of opts.data ?? []) d.bytes.forEach((b, i) => put(d.addr + i, b));
  return {
    cfg, micros, prog, reg, mem, fp: frameBase, frameBase, haltPc, traps, retBits,
    counts: { constants: constVals.length, scratch: maxScratch, code: micros.length },
  };
}

/** Load a compiled program into a fresh machine. */
export function liftMachineFor(p: LiftProgram): UniversalLiftMachine {
  return new UniversalLiftMachine(p.cfg, { reg: p.reg, mem: p.mem, prog: p.prog, pc: 0, fp: p.fp });
}

/** Run to the halt instruction (or a trap); returns the result. */
export function runLiftProgram(p: LiftProgram, m = liftMachineFor(p), maxSteps = 1_000_000): bigint {
  while (m.pc !== p.haltPc) {
    const trap = p.traps.get(m.pc);
    if (trap) throw new Error(trap);
    if (m.stats.steps >= maxSteps) throw new Error('step limit reached');
    m.step();
    if (m.hp >= 1 << p.cfg.histBits) throw new RangeError('history store full');
    if (m.fp >= (1 << p.cfg.k) - 64) throw new RangeError('register file full');
  }
  return p.retBits ? m.reg(p.frameBase) & mask(p.retBits) : 0n;
}

