// Authored by: @greebledmind
/**
 * The native word law: one fixed, reversible transition rule that runs native IR
 * programs stored as data.
 *
 * The gate-level law (nativeLaw.ts, runtime/src/nativeRv32Law.ts) applies the
 * Wolfram lift t ← t + R − 2tR (Wolfram eq. 12) to single cells, and runs a
 * whole processor every cycle. This law uses the same lifts, applied to every
 * lane of a word at once. It runs the program itself, one instruction per step,
 * and uses only three primitives:
 *
 *   lift      t ← t ⊕ R(a, b, c) on all lanes of a word (R a Wolfram rule number,
 *             lanes indexed 4a + 2b + c as in nativeLaw.liftRule)
 *   route     a fixed wire map: lane shifts and fan-out of one lane (no state)
 *   exchange  swap a word with memory, the history or the register file at an
 *             address (the addressing primitive Closure Thm 6.1 assumes)
 *
 * Arithmetic is built from lifts: addition is a Kogge–Stone carry prefix (rules
 * 192, 60, 120) closed by the parity rule 150; multiplication is shift-and-add;
 * division is restoring division, whose division by zero gives the RISC-V
 * results. Each instruction computes its result into blank ancilla words, XORs
 * it into the destination, and runs the same lifts backwards, so every ancilla
 * is blank again (checked) and the step is a bijection.
 *
 * Control is reversible the same way the interpreter is: a step that enters an
 * instruction with more than one possible predecessor pushes where it came from.
 * Calls give the callee a fresh frame above the caller's; a return exchanges the
 * finished frame into the history. `unstep` is the exact inverse of `step`, and
 * it checks every value it consumes.
 *
 * Choosing which instruction runs is done by reading the program word at pc
 * (an exchange with the program store). That is a declared primitive, like
 * memory addressing: a host simulates it here, and a substrate has to supply it.
 */
import { R_AND, R_COPY, R_MUX, R_NOT, R_PARITY, R_XOR, liftRule } from './nativeLaw.ts';
import { layoutGlobals, typeBits, type BinFn, type Instr, type IrFunction, type IrModule, type Operand } from './nativeIr.ts';

export const R_OR = liftRule((a, b) => a | b); // 252
/** a ⊕ (b ∧ c): the carry-prefix combine G ← G ⊕ (P ∧ G≪d) on disjoint G, P. */
export const R_XOR_AND = liftRule((a, b, c) => a ^ (b & c)); // 120

const mask = (w: number) => (1n << BigInt(w)) - 1n;

/**
 * A fixed wire map in canonical form: shift left by l, keep wIn lanes, shift right by r
 * (filling from lane wIn − 1 when arith), keep wOut lanes. Every route the circuits use
 * (shifts, one lane, fan-out of lane 0, sign extension) is one of these, so a route
 * can also be given as data to the universal lift machine's programmable router.
 */
export interface Spec {
  readonly l: number;
  readonly wIn: number;
  readonly r: number;
  readonly arith: boolean;
  readonly wOut: number;
}

/** Wider than any word: "no mask" for logical routes. */
export const WIDE = 127;

export function applySpec(v: bigint, s: Spec): bigint {
  let y = (v << BigInt(s.l)) & mask(s.wIn);
  if (s.arith && (y >> BigInt(s.wIn - 1)) & 1n) y = (y >> BigInt(s.r)) | (mask(s.wIn) ^ (mask(s.wIn) >> BigInt(s.r)));
  else y >>= BigInt(s.r);
  return y & mask(s.wOut);
}

export const specShl = (k: number, w: number): Spec => ({ l: k, wIn: w, r: 0, arith: false, wOut: w });
export const specLshr = (k: number): Spec => ({ l: 0, wIn: WIDE, r: k, arith: false, wOut: WIDE });
export const specAshr = (k: number, w: number): Spec => ({ l: 0, wIn: w, r: k, arith: true, wOut: w });
export const specBit = (i: number): Spec => ({ l: 0, wIn: WIDE, r: i, arith: false, wOut: 1 });
export const specFan = (w: number): Spec => ({ l: w - 1, wIn: w, r: w - 1, arith: true, wOut: w });
export const specSext = (from: number, to: number): Spec => ({ l: to - from, wIn: to, r: to - from, arith: true, wOut: to });

/** Wolfram rule `r` on every lane of three words (any rule; common rules take a direct path). */
export function laneRule(r: number, a: bigint, b: bigint, c: bigint, w: number): bigint {
  const m = mask(w);
  switch (r) {
    case R_COPY: return a & m;
    case R_NOT: return ~a & m;
    case R_AND: return a & b & m;
    case R_OR: return (a | b) & m;
    case R_XOR: return (a ^ b) & m;
    case R_PARITY: return (a ^ b ^ c) & m;
    case R_MUX: return ((a & b) | (~a & c)) & m;
    case R_XOR_AND: return (a ^ (b & c)) & m;
  }
  return laneRuleByMinterms(r, a, b, c, w);
}

/** The definition: the OR of the minterms of r (the Boolean reading of Wolfram eq. 10). */
export function laneRuleByMinterms(r: number, a: bigint, b: bigint, c: bigint, w: number): bigint {
  let out = 0n;
  for (let k = 0; k < 8; k++)
    if ((r >> k) & 1) out |= (k & 4 ? a : ~a) & (k & 2 ? b : ~b) & (k & 1 ? c : ~c);
  return out & mask(w);
}

// ── lift circuits ───────────────────────────────────────────────────────────

interface TapeEntry { readonly t: number; readonly r: number; readonly a: number; readonly b: number; readonly c: number; readonly w: number }

/**
 * Wires for one instruction. Wire 0 is the blank word. `input` and `route` are
 * wiring (no lift); `lift` fills a fresh ancilla. `uncompute` runs the tape
 * backwards and checks that every ancilla is blank again.
 */
export class Circuit {
  readonly v: bigint[] = [0n];
  readonly tape: TapeEntry[] = [];
  /** Route wires in creation order, so they can be recomputed after `rebind`. */
  readonly routes: { readonly t: number; readonly src: number; readonly f: (v: bigint) => bigint; readonly spec?: Spec }[] = [];

  input(x: bigint): number {
    this.v.push(x);
    return this.v.length - 1;
  }
  route(x: number, f: Spec | ((v: bigint) => bigint)): number {
    const fn = typeof f === 'function' ? f : (v: bigint) => applySpec(v, f);
    const t = this.input(fn(this.v[x]));
    this.routes.push({ t, src: x, f: fn, spec: typeof f === 'function' ? undefined : f });
    return t;
  }
  /**
   * Replace an input wire's value with the state as it is now (after the phase wrote
   * to it) and recompute every route. `uncompute` then checks, lift by lift, that no
   * ancilla depended on what changed.
   */
  rebind(w: number, value: bigint): void {
    this.v[w] = value;
    for (const r of this.routes) this.v[r.t] = r.f(this.v[r.src]);
  }
  lift(r: number, a: number, b: number, c: number, w: number): number {
    const t = this.v.length;
    this.v.push(laneRule(r, this.v[a], this.v[b], this.v[c], w));
    this.tape.push({ t, r, a, b, c, w });
    return t;
  }
  uncompute(): void {
    for (let i = this.tape.length - 1; i >= 0; i--) {
      const e = this.tape[i];
      this.v[e.t] ^= laneRule(e.r, this.v[e.a], this.v[e.b], this.v[e.c], e.w);
      if (this.v[e.t] !== 0n) throw new Error('ancilla not blank after uncompute');
    }
  }
}

export const Z = 0;
export const shl = (C: Circuit, x: number, k: number, w: number) => C.route(x, specShl(k, w));
export const lshr = (C: Circuit, x: number, k: number) => C.route(x, specLshr(k));
export const ashr = (C: Circuit, x: number, k: number, w: number) => C.route(x, specAshr(k, w));
export const bit = (C: Circuit, x: number, i: number) => C.route(x, specBit(i));
export const fan = (C: Circuit, x: number, w: number) => C.route(x, specFan(w));
export const not1 = (C: Circuit, x: number) => C.lift(R_NOT, x, Z, Z, 1);
export const not = (C: Circuit, x: number, w: number) => C.lift(R_NOT, x, Z, Z, w);
export const mux = (C: Circuit, s: number, x: number, y: number, w: number) => C.lift(R_MUX, fan(C, s, w), x, y, w);

/** a + b + cin on w lanes: Kogge–Stone generate/propagate prefix, then parity. */
export function addCircuit(C: Circuit, a: number, b: number, w: number, cin: boolean): { sum: number; cout: number } {
  const g = C.lift(R_AND, a, b, Z, w);
  const p = C.lift(R_XOR, a, b, Z, w);
  const one = C.input(1n);
  // Fold cin into lane 0's generate and clear lane 0's propagate: G and P stay disjoint, so ⊕ is ∨.
  let G = cin ? C.lift(R_XOR_AND, g, p, one, w) : g;
  let P = C.lift(R_AND, p, C.input(mask(w) ^ 1n), Z, w);
  for (let d = 1; d < w; d *= 2) {
    const G2 = C.lift(R_XOR_AND, G, P, shl(C, G, d, w), w);
    if (d * 2 < w) P = C.lift(R_AND, P, shl(C, P, d, w), Z, w);
    G = G2;
  }
  const sum = C.lift(R_PARITY, p, shl(C, G, 1, w), cin ? one : Z, w);
  return { sum, cout: bit(C, G, w - 1) };
}

export const neg = (C: Circuit, x: number, w: number) => addCircuit(C, not(C, x, w), Z, w, true).sum;
/** Unsigned a < b: no carry out of a + ¬b + 1. */
const ult = (C: Circuit, a: number, b: number, w: number) => not1(C, addCircuit(C, a, not(C, b, w), w, true).cout);
const flipSign = (C: Circuit, x: number, w: number) => C.lift(R_XOR, x, C.input(1n << BigInt(w - 1)), Z, w);
/** 1 when every lane is 0 (OR-fold by halving shifts). */
export function isZero(C: Circuit, x: number, w: number): number {
  let y = x;
  for (let d = 1; d < w; d *= 2) y = C.lift(R_OR, y, lshr(C, y, d), Z, w);
  return not1(C, y);
}

function shiftCircuit(C: Circuit, kind: 'shl' | 'lshr' | 'ashr', a: number, b: number, w: number): number {
  if (w & (w - 1)) throw new RangeError(`variable shift on i${w}`);
  let x = C.lift(R_COPY, a, Z, Z, w);
  for (let k = 0; 1 << k < w; k++) {
    const d = 1 << k;
    const moved = kind === 'shl' ? shl(C, x, d, w) : kind === 'lshr' ? lshr(C, x, d) : ashr(C, x, d, w);
    x = mux(C, bit(C, b, k), moved, x, w);
  }
  return x;
}

/** Shift-and-add; a known multiplier (program data) keeps only its set bits. */
export function mulCircuit(C: Circuit, a: number, b: number, w: number, bConst?: bigint): number {
  let acc = -1;
  for (let i = 0; i < w; i++) {
    if (bConst !== undefined && !((bConst >> BigInt(i)) & 1n)) continue;
    const part = bConst !== undefined ? shl(C, a, i, w) : C.lift(R_AND, shl(C, a, i, w), fan(C, bit(C, b, i), w), Z, w);
    acc = acc < 0 ? part : addCircuit(C, acc, part, w, false).sum;
  }
  return acc < 0 ? Z : acc;
}

/** Restoring division on w + 1 lanes; b = 0 gives q = all ones and r = a (RISC-V). */
function udivremCircuit(C: Circuit, a: number, b: number, w: number): { q: number; r: number } {
  const W = w + 1;
  const nb = not(C, b, W);
  let R = Z;
  let q = Z;
  for (let i = w - 1; i >= 0; i--) {
    const R1 = C.lift(R_XOR, shl(C, R, 1, W), bit(C, a, i), Z, W);
    const t = addCircuit(C, R1, nb, W, true);
    R = mux(C, t.cout, t.sum, R1, W);
    q = C.lift(R_XOR, q, shl(C, t.cout, i, w), Z, w);
  }
  return { q, r: R };
}

function sdivremCircuit(C: Circuit, a: number, b: number, w: number): { q: number; r: number } {
  const sa = bit(C, a, w - 1);
  const sb = bit(C, b, w - 1);
  const absA = mux(C, sa, neg(C, a, w), a, w);
  const absB = mux(C, sb, neg(C, b, w), b, w);
  const { q, r } = udivremCircuit(C, absA, absB, w);
  const qNeg = C.lift(R_XOR, sa, sb, Z, 1);
  const qs = mux(C, qNeg, neg(C, q, w), q, w);
  const rs = mux(C, sa, neg(C, r, w), r, w);
  return { q: mux(C, isZero(C, b, w), C.input(mask(w)), qs, w), r: rs };
}

/** The lift circuit for one native IR binary operation. Results of comparisons use lane 0. */
export function binCircuit(C: Circuit, fn: BinFn, a: number, b: number, w: number, bConst?: bigint): number {
  const cmp = (lt: (x: number, y: number) => number, signed: boolean) => {
    const x = signed ? flipSign(C, a, w) : a;
    const y = signed ? flipSign(C, b, w) : b;
    return lt(x, y);
  };
  const lt = (x: number, y: number) => ult(C, x, y, w);
  switch (fn) {
    case 'add': return addCircuit(C, a, b, w, false).sum;
    case 'sub': return addCircuit(C, a, not(C, b, w), w, true).sum;
    case 'mul': return mulCircuit(C, a, b, w, bConst);
    case 'and': return C.lift(R_AND, a, b, Z, w);
    case 'or': return C.lift(R_OR, a, b, Z, w);
    case 'xor': return C.lift(R_XOR, a, b, Z, w);
    case 'shl': case 'lshr': case 'ashr': return shiftCircuit(C, fn, a, b, w);
    case 'udiv': return udivremCircuit(C, a, b, w).q;
    case 'urem': return udivremCircuit(C, a, b, w).r;
    case 'sdiv': return sdivremCircuit(C, a, b, w).q;
    case 'srem': return sdivremCircuit(C, a, b, w).r;
    case 'eq': return isZero(C, C.lift(R_XOR, a, b, Z, w), w);
    case 'ne': return not1(C, isZero(C, C.lift(R_XOR, a, b, Z, w), w));
    case 'ult': return cmp((x, y) => lt(x, y), false);
    case 'ugt': return cmp((x, y) => lt(y, x), false);
    case 'ule': return cmp((x, y) => not1(C, lt(y, x)), false);
    case 'uge': return cmp((x, y) => not1(C, lt(x, y)), false);
    case 'slt': return cmp((x, y) => lt(x, y), true);
    case 'sgt': return cmp((x, y) => lt(y, x), true);
    case 'sle': return cmp((x, y) => not1(C, lt(y, x)), true);
    case 'sge': return cmp((x, y) => not1(C, lt(x, y)), true);
    case 'umin': return mux(C, cmp((x, y) => not1(C, lt(y, x)), false), a, b, w);
    case 'umax': return mux(C, cmp((x, y) => not1(C, lt(x, y)), false), a, b, w);
    case 'smin': return mux(C, cmp((x, y) => not1(C, lt(y, x)), true), a, b, w);
    case 'smax': return mux(C, cmp((x, y) => not1(C, lt(x, y)), true), a, b, w);
  }
}

// ── the program: native IR laid out as word code ────────────────────────────

export type WordIns =
  | { readonly k: 'save'; readonly r: number }
  | { readonly k: 'op'; readonly ins: Exclude<Instr, { op: 'call' }> }
  | { readonly k: 'pcopy'; readonly moves: readonly { dst: number; src: Operand; temp: number }[]; readonly save: boolean }
  | { readonly k: 'jmp'; readonly t: number }
  | { readonly k: 'br'; readonly c: Operand; readonly t: number; readonly f: number }
  | { readonly k: 'switch'; readonly v: Operand; readonly cases: readonly { value: bigint; target: number }[]; readonly def: number }
  | { readonly k: 'call'; readonly fn: string; readonly entry: number; readonly dst: number | null; readonly args: readonly Operand[]; readonly callerSize: number }
  | { readonly k: 'ret'; readonly value: Operand | null; readonly frameSize: number }
  | { readonly k: 'trap'; readonly reason: string }
  | { readonly k: 'halt' };

/**
 * The devices of computer's RV32 platform (runtime/src/reference.ts: RV32_UART_BASE,
 * RV32_SYSCON_ADDR), so one compiled program runs on the reference and under the law.
 * A store to the UART writes the output tape; a load reads the input tape, with the line
 * status register at +5 (bit 0: a byte is waiting). A store to syscon ends the run.
 */
export const DEVICE = { UART_BASE: 0x10000000, UART_LSR: 0x10000005, SYSCON: 0x11100000 } as const;

export interface WordSlot {
  readonly ins: WordIns;
  /** The only possible predecessor, or 'join': the step that enters pushes where it came from. */
  pred: number | 'join';
  /** How many steps can lead here (sizes the came-from entry in bits). */
  predCount?: number;
}

export interface WordFunction {
  readonly name: string;
  readonly entry: number;
  readonly frameSize: number;
  readonly link: number;
  readonly params: readonly number[];
  readonly paramBits: readonly number[];
  readonly retBits: number;
}

export interface WordProgram {
  readonly module: IrModule;
  /** code[0] is the boot call (filled by `boot`), code[1] is halt. */
  readonly code: WordSlot[];
  readonly functions: Map<string, WordFunction>;
}

type Target = { block: number } | { stub: number };

/** Lays out every function of a native IR module as word code. */
export function compileWordProgram(mod: IrModule): WordProgram {
  const code: WordSlot[] = [
    { ins: { k: 'trap', reason: 'not booted' }, pred: 'join' },
    { ins: { k: 'halt' }, pred: 'join' },
  ];
  const functions = new Map<string, WordFunction>();
  const pending: { slot: number; fix: (resolve: (t: Target) => number) => WordIns }[] = [];
  const calls: { slot: number; fn: string; dst: number | null; args: Operand[]; callerSize: number }[] = [];

  for (const f of mod.functions.values()) {
    const maxPhis = Math.max(0, ...f.blocks.map((b) => b.phis.length));
    const frameSize = f.regTypes.length + maxPhis + 1;
    const temp0 = f.regTypes.length;
    const link = frameSize - 1;
    const blockStart: number[] = [];
    const stubs: { from: number; to: number; at: number }[] = [];
    const edge = (from: number, to: number): Target => {
      if (!f.blocks[to].phis.length) return { block: to };
      stubs.push({ from, to, at: -1 });
      return { stub: stubs.length - 1 };
    };
    f.blocks.forEach((b, bi) => {
      blockStart[bi] = code.length;
      for (const ins of b.body) {
        if ('save' in ins && ins.save && ins.dst !== null) code.push({ ins: { k: 'save', r: ins.dst }, pred: 'join' });
        if (ins.op === 'call') {
          calls.push({ slot: code.length, fn: ins.fn, dst: ins.dst, args: [...ins.args], callerSize: frameSize });
          code.push({ ins: { k: 'trap', reason: 'unresolved call' }, pred: 'join' });
        } else code.push({ ins: { k: 'op', ins }, pred: 'join' });
      }
      const t = b.term;
      const slot = code.length;
      code.push({ ins: { k: 'trap', reason: 'unresolved' }, pred: 'join' });
      if (t.op === 'ret') code[slot] = { ins: { k: 'ret', value: t.value, frameSize }, pred: 'join' };
      else if (t.op === 'unreachable') code[slot] = { ins: { k: 'trap', reason: `trap in ${f.name}${t.reason ? `: ${t.reason}` : ''}` }, pred: 'join' };
      else if (t.op === 'jmp') {
        const to = edge(bi, t.target);
        pending.push({ slot, fix: (L) => ({ k: 'jmp', t: L(to) }) });
      } else if (t.op === 'br') {
        const tt = edge(bi, t.t);
        const ff = edge(bi, t.f);
        pending.push({ slot, fix: (L) => ({ k: 'br', c: t.cond, t: L(tt), f: L(ff) }) });
      } else {
        const cs = t.cases.map((c) => ({ value: c.value, to: edge(bi, c.target) }));
        const d = edge(bi, t.def);
        pending.push({ slot, fix: (L) => ({ k: 'switch', v: t.value, cases: cs.map((c) => ({ value: c.value, target: L(c.to) })), def: L(d) }) });
      }
    });
    // edge stubs: the phi parallel copy, then a jump to the block
    for (const s of stubs) {
      s.at = code.length;
      const blk = f.blocks[s.to];
      code.push({
        ins: { k: 'pcopy', moves: blk.phis.map((p, i) => ({ dst: p.dst, src: p.sources.get(s.from)!, temp: temp0 + i })), save: blk.inCycle },
        pred: 'join',
      });
      code.push({ ins: { k: 'jmp', t: blockStart[s.to] }, pred: 'join' });
    }
    const resolve = (t: Target) => ('block' in t ? blockStart[t.block] : stubs[t.stub].at);
    for (const p of pending.splice(0)) code[p.slot] = { ins: p.fix(resolve), pred: 'join' };
    functions.set(f.name, {
      name: f.name, entry: blockStart[0], frameSize, link, params: f.params,
      paramBits: f.params.map((r) => typeBits(f.regTypes[r], mod.pointerBits)),
      retBits: f.ret.kind === 'void' ? 0 : typeBits(f.ret, mod.pointerBits),
    });
  }
  for (const c of calls) {
    const callee = functions.get(c.fn);
    code[c.slot] = callee
      ? { ins: { k: 'call', fn: c.fn, entry: callee.entry, dst: c.dst, args: c.args, callerSize: c.callerSize }, pred: 'join' }
      : { ins: { k: 'trap', reason: `call to undefined function ${c.fn}` }, pred: 'join' };
  }
  computePreds(code, functions);
  return { module: mod, code, functions };
}

function computePreds(code: WordSlot[], functions: Map<string, WordFunction>): void {
  const preds: number[][] = code.map(() => []);
  code.forEach((s, p) => {
    const I = s.ins;
    if (I.k === 'save' || I.k === 'op' || I.k === 'pcopy') preds[p + 1]?.push(p);
    else if (I.k === 'jmp') preds[I.t].push(p);
    else if (I.k === 'br') new Set([I.t, I.f]).forEach((t) => preds[t].push(p));
    else if (I.k === 'switch') new Set([I.def, ...I.cases.map((c) => c.target)]).forEach((t) => preds[t].push(p));
  });
  const joins = new Set<number>([0, 1]);
  const count = code.map((_, p) => preds[p].length);
  for (const f of functions.values()) joins.add(f.entry); // entered by calls
  code.forEach((s, p) => {
    if (s.ins.k !== 'call') return;
    joins.add(p + 1); // entered by returns
    count[s.ins.entry]++;
  });
  // a return point is entered from the callee's returns
  const retsOf = new Map<number, number>();
  const fnList = [...functions.values()].sort((a, b) => a.entry - b.entry);
  code.forEach((s, p) => {
    if (s.ins.k !== 'ret') return;
    let f = fnList[0];
    for (const g of fnList) if (g.entry <= p) f = g;
    retsOf.set(f.entry, (retsOf.get(f.entry) ?? 0) + 1);
  });
  code.forEach((s, p) => s.ins.k === 'call' && (count[p + 1] += retsOf.get(s.ins.entry) ?? 0));
  code.forEach((s, p) => {
    s.pred = joins.has(p) || preds[p].length !== 1 ? 'join' : preds[p][0];
    s.predCount = count[p];
  });
}

// ── the law ─────────────────────────────────────────────────────────────────

export interface WordLawOptions {
  readonly stackTop?: number;
  readonly globalBase?: number;
  readonly maxSteps?: number;
  /** The input tape, read through the UART. */
  readonly input?: Uint8Array;
}

export interface WordLawStats {
  steps: number;
  lifts: number;
  exchanges: number;
  /** Largest history seen, in entries and in bits (each entry sized by what it can hold). */
  peakHistoryWords: number;
  peakHistoryBits: number;
}

export class NativeWordLaw {
  readonly program: WordProgram;
  readonly code: WordSlot[];
  readonly mem = new Map<number, number>();
  readonly globalAddr: Map<string, number>;
  /** Register file, addressed relative to fp. */
  readonly R: bigint[] = [];
  /** The history: an exchange with a blank cell pushes, the reverse exchange pops. */
  readonly H: bigint[] = [];
  /** The width in bits of each history entry. */
  private readonly HB: number[] = [];
  private historyBits = 0;
  /** The output tape: bytes stored to the UART, erased by the rewind. */
  readonly output: number[] = [];
  /** The input tape (read only) and the read position. */
  readonly input: Uint8Array;
  inPos = 0;
  /** The value stored to syscon, which ends the run (null while running). */
  syscon: bigint | null = null;
  pc = 1;
  fp = 0;
  sp: number;
  readonly stats: WordLawStats = { steps: 0, lifts: 0, exchanges: 0, peakHistoryWords: 0, peakHistoryBits: 0 };
  private readonly pcBits: number;
  private readonly pointerBits: number;
  private readonly maxSteps: number;

  constructor(program: WordProgram, opts: WordLawOptions = {}) {
    this.program = program;
    this.code = program.code.slice();
    this.pointerBits = program.module.pointerBits;
    this.sp = opts.stackTop ?? 0x80008000;
    this.maxSteps = opts.maxSteps ?? 20_000_000;
    this.input = opts.input ?? new Uint8Array();
    this.pcBits = Math.max(1, Math.ceil(Math.log2(program.code.length)));
    const image = layoutGlobals(program.module, opts.globalBase ?? 0x80100000);
    this.globalAddr = image.addr;
    for (const [a, b] of image.bytes) this.mem.set(a, b);
  }

  // ── primitives ──
  private reg(r: number): bigint {
    return this.R[this.fp + r] ?? 0n;
  }
  private xorReg(r: number, v: bigint, at = this.fp): void {
    this.R[at + r] = (this.R[at + r] ?? 0n) ^ v;
    this.stats.lifts++;
  }
  private push(v: bigint, bits: number): void {
    this.H.push(v);
    this.HB.push(bits);
    this.historyBits += bits;
    this.stats.exchanges++;
    if (this.H.length > this.stats.peakHistoryWords) this.stats.peakHistoryWords = this.H.length;
    if (this.historyBits > this.stats.peakHistoryBits) this.stats.peakHistoryBits = this.historyBits;
  }
  private pop(): bigint {
    const v = this.H.pop();
    if (v === undefined) throw new Error('state_mismatch: history empty');
    this.historyBits -= this.HB.pop()!;
    this.stats.exchanges++;
    return v;
  }
  private regBits(r: number): number {
    const f = this.fnOf(this.pc);
    return r < f.frameSize - 1 ? this.widthOfReg(r) : this.pcBits;
  }
  private widthOfReg(r: number): number {
    const f = this.currentFunction();
    return r < f.regTypes.length ? typeBits(f.regTypes[r], this.pointerBits) : 0; // phi temps are blank at return
  }
  /** Exchange the low n bytes of `word` with memory at `addr`; returns the bytes that were there. */
  private exchange(addr: number, n: number, word: bigint): bigint {
    if (word >> BigInt(8 * n)) throw new Error('exchange word wider than its bytes');
    let old = 0n;
    for (let i = n - 1; i >= 0; i--) old = (old << 8n) | BigInt(this.mem.get((addr + i) >>> 0) ?? 0);
    for (let i = 0; i < n; i++) {
      const b = Number((word >> BigInt(8 * i)) & 0xffn);
      if (b) this.mem.set((addr + i) >>> 0, b);
      else this.mem.delete((addr + i) >>> 0);
    }
    this.stats.exchanges++;
    return old;
  }
  readBytes(addr: number, n: number): Uint8Array {
    return Uint8Array.from({ length: n }, (_, i) => this.mem.get((addr + i) >>> 0) ?? 0);
  }
  writeBytes(addr: number, data: Uint8Array): void {
    data.forEach((b, i) => (b ? this.mem.set((addr + i) >>> 0, b) : this.mem.delete((addr + i) >>> 0)));
  }

  private val(o: Operand): bigint {
    if ('reg' in o) return this.reg(o.reg);
    if ('imm' in o) return o.imm;
    const a = this.globalAddr.get(o.glob);
    if (a === undefined) throw new RangeError(`unknown global ${o.glob}`);
    return BigInt(a);
  }

  /** dst ⊕= f(inputs): build the lift circuit, XOR its result in, uncompute every ancilla. */
  private xorCircuit(dst: number, w: number, build: (C: Circuit) => number): void {
    const C = new Circuit();
    const out = build(C);
    this.xorReg(dst, C.v[out] & mask(w));
    this.stats.lifts += 2 * C.tape.length;
    C.uncompute();
  }

  private widthOf(r: number, f: IrFunction): number {
    return typeBits(f.regTypes[r], this.pointerBits);
  }

  private currentFunction(): IrFunction {
    // the function whose code holds pc is found from the frame's link slot owner
    return this.fnAt(this.pc);
  }
  private fnAt(pc: number): IrFunction {
    let best: WordFunction | undefined;
    for (const f of this.program.functions.values()) if (f.entry <= pc && (!best || f.entry > best.entry)) best = f;
    return this.program.module.functions.get(best!.name)!;
  }

  /** The value an op XORs into its destination (bin, cast, select, lea). */
  private compute(ins: Exclude<Instr, { op: 'call' }>, f: IrFunction): { dst: number; w: number; build: (C: Circuit) => number } | null {
    const P = this.pointerBits;
    switch (ins.op) {
      case 'bin': {
        const bConst = 'reg' in ins.b ? undefined : this.val(ins.b) & mask(ins.w);
        return {
          dst: ins.dst, w: this.widthOf(ins.dst, f),
          build: (C) => binCircuit(C, ins.fn, C.input(this.val(ins.a) & mask(ins.w)), C.input(this.val(ins.b) & mask(ins.w)), ins.w, bConst),
        };
      }
      case 'cast':
        return {
          dst: ins.dst, w: ins.to,
          build: (C) => {
            const a = C.input(this.val(ins.a) & mask(ins.from));
            if (ins.kind !== 'sext') return C.lift(R_COPY, a, Z, Z, Math.min(ins.from, ins.to));
            const s = C.route(a, specSext(ins.from, ins.to));
            return C.lift(R_COPY, s, Z, Z, ins.to);
          },
        };
      case 'select': {
        const w = this.widthOf(ins.dst, f);
        return { dst: ins.dst, w, build: (C) => mux(C, C.input(this.val(ins.c) & 1n), C.input(this.val(ins.a)), C.input(this.val(ins.b)), w) };
      }
      case 'lea':
        return {
          dst: ins.dst, w: P,
          build: (C) => {
            let acc = C.lift(R_COPY, C.input(this.val(ins.base)), Z, Z, P);
            for (const t of ins.terms) {
              const raw = this.val(t.idx) & mask(t.bits);
              const x = C.input((raw >> BigInt(t.bits - 1)) & 1n ? raw | (mask(P) ^ mask(t.bits)) : raw);
              const scale = t.scale & mask(P);
              const scaled = scale & (scale - 1n) ? mulCircuit(C, x, Z, P, scale) : shl(C, x, scale.toString(2).length - 1, P);
              acc = addCircuit(C, acc, scaled, P, false).sum;
            }
            if (ins.offset) acc = addCircuit(C, acc, C.input(ins.offset & mask(P)), P, false).sum;
            return acc;
          },
        };
      default:
        return null;
    }
  }

  private alignedSp(C: Circuit, sp: bigint, size: number, align: number): number {
    const P = this.pointerBits;
    const d = addCircuit(C, C.input(sp), not(C, C.input(BigInt(size)), P), P, true).sum;
    return C.lift(R_AND, d, C.input(mask(P) ^ BigInt(align - 1)), Z, P);
  }

  private opForward(ins: Exclude<Instr, { op: 'call' }>, f: IrFunction): void {
    const c = this.compute(ins, f);
    if (c) return this.xorCircuit(c.dst, c.w, c.build);
    if ((ins.op === 'load' || ins.op === 'store') && this.isDevice(Number(this.val(ins.addr)), ins.bytes)) return this.deviceForward(ins);
    switch (ins.op) {
      case 'load': {
        const a = Number(this.val(ins.addr));
        const s = this.exchange(a, ins.bytes, 0n);
        this.xorReg(ins.dst, s);
        this.exchange(a, ins.bytes, s);
        return;
      }
      case 'store': {
        const a = Number(this.val(ins.addr));
        const s = this.val(ins.value) & mask(8 * ins.bytes);
        this.stats.lifts++;
        this.push(this.exchange(a, ins.bytes, s), 8 * ins.bytes);
        return;
      }
      case 'alloca': {
        this.xorCircuit(ins.dst, this.pointerBits, (C) => this.alignedSp(C, BigInt(this.sp), ins.size, ins.align));
        this.push(BigInt(this.sp), this.pointerBits);
        this.sp = Number(this.reg(ins.dst));
        this.stats.lifts++;
        return;
      }
      case 'memset': case 'memcpy': {
        for (const [dst, byte] of this.blockBytes(ins)) {
          this.stats.lifts++;
          this.push(this.exchange(dst, 1, byte()), 8);
        }
        return;
      }
    }
  }

  private opBackward(ins: Exclude<Instr, { op: 'call' }>, f: IrFunction): void {
    const c = this.compute(ins, f);
    if (c) return this.xorCircuit(c.dst, c.w, c.build);
    if ((ins.op === 'load' || ins.op === 'store') && this.isDevice(Number(this.val(ins.addr)), ins.bytes)) return this.deviceBackward(ins);
    switch (ins.op) {
      case 'load':
        return this.opForward(ins, f); // an involution
      case 'store': {
        const a = Number(this.val(ins.addr));
        const s = this.exchange(a, ins.bytes, this.pop());
        if (s !== (this.val(ins.value) & mask(8 * ins.bytes))) throw new Error('state_mismatch: store reversal found different memory');
        this.stats.lifts++;
        return;
      }
      case 'alloca': {
        if (BigInt(this.sp) !== this.reg(ins.dst)) throw new Error('state_mismatch: stack pointer');
        this.sp = Number(this.pop());
        this.stats.lifts++;
        this.xorCircuit(ins.dst, this.pointerBits, (C) => this.alignedSp(C, BigInt(this.sp), ins.size, ins.align));
        return;
      }
      case 'memset': case 'memcpy': {
        const bytes = [...this.blockBytes(ins)].reverse();
        for (const [dst, byte] of bytes) {
          const s = this.exchange(dst, 1, this.pop());
          if (s !== byte()) throw new Error(`state_mismatch: ${ins.op} reversal found different memory`);
          this.stats.lifts++;
        }
        return;
      }
    }
  }

  /** The (address, byte) writes of memset/memcpy, in an order that never reads a byte after writing it. */
  private *blockBytes(ins: Extract<Instr, { op: 'memset' | 'memcpy' }>): Generator<[number, () => bigint]> {
    const len = Number(this.val(ins.len));
    if (ins.op === 'memset') {
      const a = Number(this.val(ins.addr));
      const b = this.val(ins.value) & 0xffn;
      for (let i = 0; i < len; i++) yield [a + i, () => b];
      return;
    }
    const d = Number(this.val(ins.dst));
    const s = Number(this.val(ins.src));
    const read = (a: number) => {
      const v = this.exchange(a, 1, 0n); // read by exchange and exchange back
      this.exchange(a, 1, v);
      return v;
    };
    for (let k = 0; k < len; k++) {
      const i = d <= s ? k : len - 1 - k;
      yield [d + i, () => read(s + i)];
    }
  }

  private target(I: WordIns): number {
    switch (I.k) {
      case 'jmp': return I.t;
      case 'br': return this.val(I.c) & 1n ? I.t : I.f;
      case 'switch': {
        const v = this.val(I.v);
        return I.cases.find((c) => c.value === v)?.target ?? I.def;
      }
      default: throw new Error(`no target for ${I.k}`);
    }
  }

  /** Put the boot call `name(args)` at code[0] and pc on it. */
  boot(name: string, args: readonly (bigint | number)[]): void {
    const f = this.program.functions.get(name);
    if (!f) throw new RangeError(`unknown function ${name}`);
    this.code[0] = { ins: { k: 'call', fn: name, entry: f.entry, dst: f.retBits ? 0 : null, args: args.map((a) => ({ imm: BigInt(a) })), callerSize: 1 }, pred: 'join' };
    this.pc = 0;
    this.fp = 0;
  }

  get halted(): boolean {
    return this.code[this.pc].ins.k === 'halt';
  }

  /** Halted, or ended by a store to syscon. */
  get stopped(): boolean {
    return this.syscon !== null || this.halted;
  }

  /** One application of the law. */
  step(): void {
    const p = this.pc;
    const I = this.code[p].ins;
    // faults change nothing: check before acting
    if (I.k === 'trap') throw new Error(I.reason);
    if (I.k === 'halt') throw new Error('halted');
    if (this.stats.steps >= this.maxSteps) throw new Error('step limit reached');
    if (I.k === 'pcopy') for (const m of I.moves) if (this.reg(m.temp) !== 0n) throw new Error('state_mismatch: phi temp');
    this.stats.steps++;
    let q = p + 1;
    switch (I.k) {
      case 'save':
        this.push(this.reg(I.r), this.widthOfReg(I.r));
        this.R[this.fp + I.r] = 0n;
        break;
      case 'op':
        this.opForward(I.ins, this.currentFunction());
        break;
      case 'pcopy':
        for (const m of I.moves) this.xorReg(m.temp, this.val(m.src));
        for (const m of I.moves) {
          if (I.save) {
            this.push(this.reg(m.dst), this.widthOfReg(m.dst));
            this.R[this.fp + m.dst] = 0n;
          }
          this.xorReg(m.dst, this.reg(m.temp));
          this.xorReg(m.temp, this.reg(m.dst));
        }
        break;
      case 'jmp': case 'br': case 'switch':
        q = this.target(I);
        break;
      case 'call': {
        const callee = this.program.functions.get(I.fn)!;
        const fp = this.fp + I.callerSize;
        for (let i = 0; i < callee.frameSize; i++) if ((this.R[fp + i] ?? 0n) !== 0n) throw new Error('state_mismatch: callee frame not blank');
        this.xorReg(callee.link, BigInt(p + 1), fp);
        I.args.forEach((a, i) => this.xorReg(callee.params[i], this.val(a) & mask(callee.paramBits[i]), fp));
        this.fp = fp;
        q = I.entry;
        break;
      }
      case 'ret': {
        const link = Number(this.reg(this.fnOf(p).link));
        const call = this.code[link - 1].ins;
        if (call.k !== 'call') throw new Error('state_mismatch: return link');
        const v = I.value ? this.val(I.value) : 0n;
        if (call.dst !== null) this.xorReg(call.dst, v, this.fp - call.callerSize);
        for (let i = 0; i < I.frameSize; i++) {
          this.push(this.reg(i), this.regBits(i));
          this.R[this.fp + i] = 0n;
        }
        this.fp -= call.callerSize;
        q = link;
        break;
      }
    }
    const slot = this.code[q];
    if (slot.pred === 'join') this.push(BigInt(p), Math.ceil(Math.log2(Math.max(1, slot.predCount ?? this.code.length))));
    this.pc = q;
  }

  /** The exact inverse of `step`. */
  unstep(): void {
    const q = this.pc;
    const pred = this.code[q].pred;
    const p = pred === 'join' ? Number(this.pop()) : pred;
    const I = this.code[p].ins;
    switch (I.k) {
      case 'save':
        if (this.reg(I.r) !== 0n) throw new Error('state_mismatch: saved register not cleared');
        this.R[this.fp + I.r] = this.pop();
        break;
      case 'op':
        this.pc = p;
        this.opBackward(I.ins, this.currentFunction());
        break;
      case 'pcopy':
        for (let i = I.moves.length - 1; i >= 0; i--) {
          const m = I.moves[i];
          this.xorReg(m.temp, this.reg(m.dst));
          this.xorReg(m.dst, this.reg(m.temp));
          if (I.save) {
            if (this.reg(m.dst) !== 0n) throw new Error('state_mismatch: phi');
            this.R[this.fp + m.dst] = this.pop();
          }
        }
        for (let i = I.moves.length - 1; i >= 0; i--) {
          const m = I.moves[i];
          this.xorReg(m.temp, this.val(m.src));
          if (this.reg(m.temp) !== 0n) throw new Error('state_mismatch: phi temp');
        }
        break;
      case 'jmp': case 'br': case 'switch':
        this.pc = p;
        if (this.target(I) !== q) throw new Error('state_mismatch: branch does not lead here');
        break;
      case 'call': {
        const callee = this.program.functions.get(I.fn)!;
        const fpCaller = this.fp - I.callerSize;
        I.args.forEach((a, i) => {
          const fpCallee = this.fp;
          this.fp = fpCaller;
          const v = this.val(a) & mask(callee.paramBits[i]);
          this.fp = fpCallee;
          this.xorReg(callee.params[i], v);
        });
        this.xorReg(callee.link, BigInt(p + 1));
        for (let i = 0; i < callee.frameSize; i++) if (this.reg(i) !== 0n) throw new Error('state_mismatch: callee frame not blank on reversal');
        this.fp = fpCaller;
        break;
      }
      case 'ret': {
        const call = this.code[q - 1].ins;
        if (call.k !== 'call') throw new Error('state_mismatch: return point');
        const fpCaller = this.fp;
        this.fp += call.callerSize;
        for (let i = I.frameSize - 1; i >= 0; i--) {
          if (this.reg(i) !== 0n) throw new Error('state_mismatch: frame');
          this.R[this.fp + i] = this.pop();
        }
        if (this.reg(this.fnOf(p).link) !== BigInt(q)) throw new Error('state_mismatch: return link');
        const v = I.value ? this.val(I.value) : 0n;
        if (call.dst !== null) this.xorReg(call.dst, v, fpCaller);
        break;
      }
      default:
        throw new Error(`cannot reverse ${I.k}`);
    }
    this.pc = p;
    this.stats.steps--;
  }

  // ── devices ──
  /**
   * Whether an n-byte access at `a` is a device access. Only whole registers are devices:
   * the UART data register and line status register (any width, as on the reference, which
   * keeps the low byte) and syscon. An access that only overlaps a device range faults.
   */
  private isDevice(a: number, n: number): boolean {
    if (a === DEVICE.UART_BASE || a === DEVICE.UART_LSR || a === DEVICE.SYSCON) return true;
    const ranges: [number, number][] = [[DEVICE.UART_BASE, 8], [DEVICE.SYSCON, 4]];
    for (const [base, len] of ranges)
      if (a < base + len && a + n > base) throw new RangeError(`${n}-byte access at 0x${a.toString(16)} overlaps a device register`);
    return false;
  }
  private lsr(): bigint {
    return 0x60n | (this.inPos < this.input.length ? 1n : 0n);
  }
  private deviceForward(ins: Extract<Instr, { op: 'load' | 'store' }>): void {
    const a = Number(this.val(ins.addr));
    // check before acting: a fault changes nothing
    if (ins.op === 'store' && a === DEVICE.UART_LSR) throw new RangeError('store to the UART line status register is not supported');
    if (ins.op === 'store' && a === DEVICE.SYSCON && this.syscon !== null) throw new Error('syscon written twice');
    if (ins.op === 'load' && a === DEVICE.SYSCON) throw new RangeError('load from syscon is not supported');
    this.stats.lifts++;
    if (ins.op === 'store') {
      const v = this.val(ins.value) & mask(8 * ins.bytes);
      if (a === DEVICE.UART_BASE) {
        this.output.push(Number(v & 0xffn));
        this.stats.exchanges++; // exchange with the blank cell at the end of the tape
      } else this.syscon = v;
      return;
    }
    if (a === DEVICE.UART_LSR) return this.xorReg(ins.dst, this.lsr());
    // reading with no byte waiting gives 0 and consumes nothing; one history bit records which
    const has = this.inPos < this.input.length;
    if (has) this.xorReg(ins.dst, BigInt(this.input[this.inPos++]));
    this.push(has ? 1n : 0n, 1);
  }
  private deviceBackward(ins: Extract<Instr, { op: 'load' | 'store' }>): void {
    const a = Number(this.val(ins.addr));
    this.stats.lifts++;
    if (ins.op === 'store') {
      const v = this.val(ins.value) & mask(8 * ins.bytes);
      if (a === DEVICE.UART_BASE) {
        if (this.output.pop() !== Number(v & 0xffn)) throw new Error('state_mismatch: output tape');
        this.stats.exchanges++;
      } else {
        if (this.syscon !== v) throw new Error('state_mismatch: syscon');
        this.syscon = null;
      }
      return;
    }
    if (a === DEVICE.UART_LSR) return this.xorReg(ins.dst, this.lsr());
    if (this.pop() === 1n) this.xorReg(ins.dst, BigInt(this.input[--this.inPos]));
  }

  private fnOf(pc: number): WordFunction {
    return this.program.functions.get(this.fnAt(pc).name)!;
  }

  /** Run `name(args)` to halt; returns the result (0 for void). */
  run(name: string, args: readonly (bigint | number)[]): bigint {
    this.boot(name, args);
    while (!this.halted) this.step();
    const f = this.program.functions.get(name)!;
    return f.retBits ? this.R[0] & mask(f.retBits) : 0n;
  }

  /** Run backwards to the boot instruction. */
  rewind(): void {
    while (this.pc !== 0) this.unstep();
  }

  /** Everything the law can change (blank registers are left out). */
  snapshot() {
    return {
      mem: [...this.mem.entries()].sort((a, b) => a[0] - b[0]),
      regs: this.R.map((v, i) => [i, v] as const).filter(([, v]) => v !== undefined && v !== 0n),
      history: this.H.length,
      sp: this.sp,
      fp: this.fp,
      output: this.output.length,
      inPos: this.inPos,
      syscon: this.syscon,
    };
  }
}
