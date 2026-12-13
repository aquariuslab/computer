// Authored by: @greebledmind
/**
 * A fixed native transition law U made of reversible rule lifts.
 *
 * Source: Native Softspace Execution through Wolfram Rule Derivation §§3–4 and
 * §6 (the machine contract), and Computational Closure, Recursion, and Softspace
 * §§5–6.
 *
 * State: N cells of 𝕂, stored as their 8N rational coordinates (cell = port >> 3,
 * coordinate = port & 7), plus a phase u. One step applies lift Φ_u and advances
 * the phase:
 *
 *     U(x, u) = (Φ_u(x), u + 1 mod P)
 *     Φ_u:  t ← t + R − 2tR,   R = Σ_v q_v(ρ) Π_h [v_h x_h + (1 − v_h)(1 − x_h)]   (eqs. 10, 12)
 *
 * The coefficients q_v(ρ) come from `ruleObject`, i.e. from the Galois
 * projection of ρ = E_8(r) ∈ 𝕂, not from the integer r. The schedule is a
 * template of L lifts repeated over `slots` history periods (P = L · slots): a
 * template port may name a slot-relative bit, which in period c resolves into
 * history slot c. The schedule is fixed before any program is loaded, has no
 * data-dependent branch, and every lift is an involution on Boolean states, so
 * U^{-1}(x, u) = (Φ_{u−1}(x), u − 1).
 *
 * Execution model: coordinates are held as integers (a subset of ℚ). The
 * loader only writes Boolean coordinates, and on Boolean states eq. 10 and the
 * lift stay Boolean; `step` checks that every written value is 0 or 1.
 */
import { ruleObject } from './wolframRules.ts';

/** A port is a flat coordinate index ≥ 0, or a slot-relative history bit −(i + 1). */
export type Port = number;

export interface Lift {
  readonly rule: number;
  readonly a: Port;
  readonly b: Port;
  readonly c: Port;
  readonly t: Port;
}

/** Rule number r = Σ 2^{4a+2b+c} R(a,b,c)   (Wolfram paper eq. 7). */
export function liftRule(f: (a: number, b: number, c: number) => number): number {
  let r = 0;
  for (let j = 0; j < 8; j++) if (f((j >> 2) & 1, (j >> 1) & 1, j & 1)) r |= 1 << j;
  return r;
}

export const R_COPY = liftRule((a) => a); // 240
export const R_NOT = liftRule((a) => 1 - a); // 15
export const R_AND = liftRule((a, b) => a & b); // 192
export const R_AND3 = liftRule((a, b, c) => a & b & c); // 128
export const R_XOR = liftRule((a, b) => a ^ b); // 60
export const R_NAND = liftRule((a, b) => 1 - (a & b)); // 63
export const R_MUX = liftRule((a, b, c) => (a ? b : c)); // 202
export const R_PARITY = liftRule((a, b, c) => a ^ b ^ c); // 150
export const R_MAJORITY = liftRule((a, b, c) => (a + b + c >= 2 ? 1 : 0)); // 232

// ── the law ─────────────────────────────────────────────────────────────────

/** Per-rule eq. 10 terms (v1, v2, v3, q_v) with q_v ≠ 0, from the Galois projection of ρ (built on first use, not at import). */
let termsTable: Int32Array[] | undefined;
const termsOf = (r: number): Int32Array => (termsTable ??= buildTerms())[r];
const buildTerms = (): Int32Array[] => Array.from({ length: 256 }, (_, r) => {
  const q = ruleObject(r).q;
  const out: number[] = [];
  for (let v = 0; v < 8; v++) {
    if (q[v].isZero()) continue;
    if (!q[v].isInteger()) throw new Error('rule coefficient is not integral');
    out.push((v >> 2) & 1, (v >> 1) & 1, v & 1, Number(q[v].n));
  }
  return Int32Array.from(out);
});

export class NativeLaw {
  readonly L: number;
  readonly slots: number;
  readonly period: number;
  readonly fixedBits: number;
  readonly slotBits: number;
  readonly totalBits: number;
  /** The lift template, as given (kept for inspection and fault-injection tests). */
  readonly template: readonly Lift[];

  private readonly rule: Uint8Array;
  private readonly ports: Int32Array; // 4 per lift: a, b, c, t

  constructor(template: readonly Lift[], fixedBits: number, slotBits: number, slots: number) {
    if (template.length === 0) throw new RangeError('empty schedule');
    this.template = template;
    this.L = template.length;
    this.slots = slots;
    this.period = this.L * slots;
    this.fixedBits = fixedBits;
    this.slotBits = slotBits;
    this.totalBits = fixedBits + slotBits * slots;
    this.rule = new Uint8Array(this.L);
    this.ports = new Int32Array(4 * this.L);
    template.forEach((op, i) => {
      if (op.t === op.a || op.t === op.b || op.t === op.c) throw new RangeError(`lift ${i}: target aliases an input`);
      if (!(op.rule >= 0 && op.rule < 256)) throw new RangeError(`lift ${i}: rule out of range`);
      [op.a, op.b, op.c, op.t].forEach((p, k) => {
        if (p >= fixedBits || -p - 1 >= slotBits) throw new RangeError(`lift ${i}: port ${p} out of range`);
        this.ports[4 * i + k] = p;
      });
      this.rule[i] = op.rule;
    });
  }

  blankState(): NativeState {
    return { v: new Int32Array(this.totalBits), phase: 0 };
  }

  private apply(v: Int32Array, u: number): void {
    const i = u % this.L;
    const base = this.fixedBits + this.slotBits * Math.floor(u / this.L);
    const P = this.ports;
    const pa = P[4 * i];
    const pb = P[4 * i + 1];
    const pc = P[4 * i + 2];
    const pt = P[4 * i + 3];
    const ia = pa >= 0 ? pa : base - pa - 1;
    const ib = pb >= 0 ? pb : base - pb - 1;
    const ic = pc >= 0 ? pc : base - pc - 1;
    const it = pt >= 0 ? pt : base - pt - 1;
    const x1 = v[ia];
    const x2 = v[ib];
    const x3 = v[ic];
    const terms = termsOf(this.rule[i]);
    let r = 0;
    for (let k = 0; k < terms.length; k += 4) {
      r += terms[k + 3] * (terms[k] ? x1 : 1 - x1) * (terms[k + 1] ? x2 : 1 - x2) * (terms[k + 2] ? x3 : 1 - x3);
    }
    const t = v[it];
    const next = t + r - 2 * t * r;
    if (next !== 0 && next !== 1) throw new RangeError(`lift ${i} left the Boolean subset (${next})`);
    v[it] = next;
  }

  step(s: NativeState, n = 1): void {
    // Same law as `apply`, unrolled for speed: within one history period the slot base is fixed.
    const v = s.v;
    const P = this.ports;
    const R = this.rule;
    while (n > 0) {
      const period = Math.floor(s.phase / this.L);
      const base = this.fixedBits + this.slotBits * period - 1;
      let i = s.phase % this.L;
      const end = Math.min(this.L, i + n);
      for (; i < end; i++) {
        const pa = P[4 * i];
        const pb = P[4 * i + 1];
        const pc = P[4 * i + 2];
        const pt = P[4 * i + 3];
        const x1 = v[pa >= 0 ? pa : base - pa];
        const x2 = v[pb >= 0 ? pb : base - pb];
        const x3 = v[pc >= 0 ? pc : base - pc];
        const it = pt >= 0 ? pt : base - pt;
        const terms = termsOf(R[i]);
        let r = 0;
        for (let k = 0; k < terms.length; k += 4) {
          r += terms[k + 3] * (terms[k] ? x1 : 1 - x1) * (terms[k + 1] ? x2 : 1 - x2) * (terms[k + 2] ? x3 : 1 - x3);
        }
        const t = v[it];
        const next = t + r - 2 * t * r;
        if (next !== 0 && next !== 1) throw new RangeError(`lift ${i} left the Boolean subset (${next})`);
        v[it] = next;
      }
      const done = end - (s.phase % this.L);
      n -= done;
      s.phase = (s.phase + done) % this.period;
    }
  }

  unstep(s: NativeState, n = 1): void {
    for (let k = 0; k < n; k++) {
      s.phase = (s.phase - 1 + this.period) % this.period;
      this.apply(s.v, s.phase);
    }
  }

  /** Flat index of slot-relative bit `p` (negative) in history period `c`. */
  slotIndex(p: Port, c: number): number {
    return this.fixedBits + this.slotBits * c - p - 1;
  }
}

export interface NativeState {
  readonly v: Int32Array;
  phase: number;
}

export function statesEqual(a: NativeState, b: NativeState): boolean {
  if (a.phase !== b.phase || a.v.length !== b.v.length) return false;
  for (let i = 0; i < a.v.length; i++) if (a.v[i] !== b.v[i]) return false;
  return true;
}

// ── the builder (compiler side; nothing here runs at execution time) ────────

export class LiftBuilder {
  readonly ops: Lift[] = [];
  private bits = 0;
  private slot = 0;
  private readonly ancillaRanges: [number, number][] = [];
  private ancCursor = -1;
  private ancEnd = -1;
  /** Constant 0: never written. */
  readonly Z: Port;
  /** Constant 1: written once by the loader, never by a lift. */
  readonly ONE: Port;
  private readonly readOnly: Set<Port>;

  constructor() {
    const consts = this.region(8);
    this.Z = consts;
    this.ONE = consts + 1;
    this.readOnly = new Set([this.Z, this.ONE]);
  }

  get fixedBits(): number {
    return this.bits;
  }
  get slotBits(): number {
    return this.slot;
  }

  /** Reserve whole 𝕂 cells for n bits; returns the first port. */
  region(n: number): Port {
    const first = this.bits;
    this.bits += Math.ceil(n / 8) * 8;
    return first;
  }

  word(n: number): Port[] {
    const first = this.region(n);
    return Array.from({ length: n }, (_, i) => first + i);
  }

  slotWord(n: number): Port[] {
    const first = this.slot;
    this.slot += n;
    return Array.from({ length: n }, (_, i) => -(first + i) - 1);
  }

  anc(): Port {
    if (this.ancCursor === this.ancEnd) {
      const first = this.region(8 * 64);
      this.ancCursor = first;
      this.ancEnd = first + 8 * 64;
      this.ancillaRanges.push([first, this.ancEnd]);
    }
    return this.ancCursor++;
  }

  ancs(n: number): Port[] {
    return Array.from({ length: n }, () => this.anc());
  }

  /** Every ancilla port allocated so far (blank at every boundary). */
  ancillaPorts(): Port[] {
    return this.ancillaRanges.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i));
  }

  lift(rule: number, a: Port, b: Port, c: Port, t: Port): void {
    if (this.readOnly.has(t)) throw new RangeError('constant ports are read-only');
    this.ops.push({ rule, a, b, c, t });
  }

  mark(): number {
    return this.ops.length;
  }

  block(start: number): Lift[] {
    return this.ops.slice(start);
  }

  /** Every lift is an involution, so the reversed block inverts it. */
  emitReversed(blk: readonly Lift[]): void {
    for (let i = blk.length - 1; i >= 0; i--) this.ops.push(blk[i]);
  }

  f(rule: number, a: Port, b: Port = this.Z, c: Port = this.Z, t: Port = this.anc()): Port {
    this.lift(rule, a, b, c, t);
    return t;
  }

  cnot(a: Port, t: Port): void {
    this.f(R_COPY, a, this.Z, this.Z, t);
  }

  and2(a: Port, b: Port, t?: Port): Port {
    return this.f(R_AND, a, b, this.Z, t);
  }

  /** AND of literals (port, polarity), three per lift. */
  literalsAnd(lits: [Port, number][]): Port {
    if (lits.length === 0) return this.f(R_COPY, this.ONE);
    let rest = [...lits];
    for (;;) {
      const group = rest.slice(0, 3);
      rest = rest.slice(3);
      while (group.length < 3) group.push([this.Z, 0]);
      const [[p1, v1], [p2, v2], [p3, v3]] = group;
      const rule = liftRule((a, b, c) => (a === v1 && b === v2 && c === v3 ? 1 : 0));
      const t = this.f(rule, p1, p2, p3);
      if (rest.length === 0) return t;
      rest = [[t, 1], ...rest];
    }
  }

  equalsConst(bits: readonly Port[], value: number): Port {
    return this.literalsAnd(bits.map((p, i) => [p, Math.floor(value / 2 ** i) % 2]));
  }

  /** One-hot word select over 2^bits.length values, built as a binary tree of ANDs. */
  decoder(bits: readonly Port[]): Port[] {
    let level: Port[] = [this.f(R_COPY, this.ONE)];
    for (let i = bits.length - 1; i >= 0; i--) {
      const next: Port[] = [];
      for (const p of level) {
        next.push(this.f(liftRule((a, b) => a & (1 - b)), p, bits[i]));
        next.push(this.and2(p, bits[i]));
      }
      level = next;
    }
    // level index is MSB-first over bits[n−1..0], which equals the binary value
    return level;
  }
}
