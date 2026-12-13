// Authored by: @greebledmind
/**
 * Wolfram rules as field objects, packed reversible rule operations, and the
 * Rule 90 spacetime generating function.
 *
 * Sources: Native Softspace Execution through Wolfram Rule Derivation §§3–4;
 * Computational Closure, Recursion, and Softspace §5; Generating Functions and
 * Softspace §4.
 *
 *   rule object      ρ = E_8(r),  R_ρ(a,b,c) = C_{4a+2b+c}(ρ)                      (eq. 15)
 *   evaluator        R_ρ(x) = Σ_v C_{4v1+2v2+v3}(ρ) Π_h [v_h x_h + (1−v_h)(1−x_h)]   (eq. 16)
 *   packed lift      R_{ρ;ijkℓ}(x) = x + e_ℓ (1 − 2 C_ℓ(x)) R_ρ(C_i x, C_j x, C_k x)  (eq. 17)
 *   Toffoli          T_{ijk}(x) = x + e_k C_i(x) C_j(x) (1 − 2 C_k(x))                (eq. 18)
 */
import { K, Q, coordinate, encodeByte } from './kField.ts';

// ── rule objects and the universal evaluator ────────────────────────────────

export interface RuleObject {
  readonly r: number;
  /** ρ = E_8(r) ∈ 𝕂. */
  readonly rho: K;
  /** q_j = C_j(ρ), read through the Galois projection, never through the integer r. */
  readonly q: readonly Q[];
}

export function ruleObject(r: number): RuleObject {
  if (!Number.isInteger(r) || r < 0 || r > 255) throw new RangeError('rule number out of range');
  const rho = encodeByte(r);
  return { r, rho, q: Array.from({ length: 8 }, (_, j) => coordinate(rho, j)) };
}

/** Rule number of a Boolean function under the neighbourhood index 4a + 2b + c. */
export function ruleNumber(f: (a: number, b: number, c: number) => number): number {
  let r = 0;
  for (let j = 0; j < 8; j++) if (f((j >> 2) & 1, (j >> 1) & 1, j & 1)) r |= 1 << j;
  return r;
}

const one = Q.ONE;

/** Eq. 16 over ℚ: the selector-free multilinear extension of the truth table. */
export function evaluateRule(rule: RuleObject, x1: Q, x2: Q, x3: Q): Q {
  let total = Q.ZERO;
  for (let v = 0; v < 8; v++) {
    const qv = rule.q[v];
    if (qv.isZero()) continue;
    const s1 = (v >> 2) & 1 ? x1 : one.sub(x1);
    const s2 = (v >> 1) & 1 ? x2 : one.sub(x2);
    const s3 = v & 1 ? x3 : one.sub(x3);
    total = total.add(qv.mul(s1).mul(s2).mul(s3));
  }
  return total;
}

// ── packed reversible operations on one 𝕂 cell (Theorem 5.1) ────────────────

function requireBooleanCell(x: K): void {
  for (let j = 0; j < 8; j++) {
    const q = coordinate(x, j);
    if (!(q.isZero() || q.eq(one))) throw new RangeError(`packed operation outside B_8: C_${j} = ${q}`);
  }
}

/** Eq. 17: XOR R_ρ(C_i x, C_j x, C_k x) into coordinate ℓ. An involution on B_8. */
export function packedRule(rule: RuleObject, i: number, j: number, k: number, l: number, x: K): K {
  if (new Set([i, j, k, l]).size !== 4) throw new RangeError('eq. 17 needs four distinct coordinates');
  requireBooleanCell(x);
  const r = evaluateRule(rule, coordinate(x, i), coordinate(x, j), coordinate(x, k));
  const flip = one.sub(Q.of(2).mul(coordinate(x, l)));
  return x.add(K.basis(l, flip.mul(r)));
}

/** Eq. 18: the packed Toffoli gate. */
export function packedToffoli(i: number, j: number, k: number, x: K): K {
  if (new Set([i, j, k]).size !== 3) throw new RangeError('Toffoli needs distinct controls and target');
  requireBooleanCell(x);
  const amp = coordinate(x, i).mul(coordinate(x, j)).mul(one.sub(Q.of(2).mul(coordinate(x, k))));
  return x.add(K.basis(k, amp));
}

export function packedNot(k: number, x: K): K {
  requireBooleanCell(x);
  return x.add(K.basis(k, one.sub(Q.of(2).mul(coordinate(x, k)))));
}

export function packedCnot(i: number, k: number, x: K): K {
  if (i === k) throw new RangeError('CNOT needs distinct control and target');
  requireBooleanCell(x);
  return x.add(K.basis(k, coordinate(x, i).mul(one.sub(Q.of(2).mul(coordinate(x, k))))));
}

// ── word arithmetic: Rules 150 and 232 ──────────────────────────────────────

export const RULE_PARITY = 150;
export const RULE_MAJORITY = 232;

/** Eqs. 19–20 as polynomials over ℚ. */
export function fullAdderPolynomials(a: Q, b: Q, c: Q): { s: Q; carry: Q } {
  const ab = a.mul(b);
  const ac = a.mul(c);
  const bc = b.mul(c);
  const abc = ab.mul(c);
  const pairs = ab.add(ac).add(bc);
  return {
    s: a.add(b).add(c).sub(Q.of(2).mul(pairs)).add(Q.of(4).mul(abc)),
    carry: pairs.sub(Q.of(2).mul(abc)),
  };
}

/** A carry map (p, g): c_out = g + p c_in. */
export interface CarryMap {
  readonly p: number;
  readonly g: number;
}

/** (p2, g2) ∘ (p1, g1) = (p2 p1, g2 + p2 g1), associative   (GenFun eq. 16). */
export function composeCarry(outer: CarryMap, inner: CarryMap): CarryMap {
  return { p: outer.p & inner.p, g: outer.g | (outer.p & inner.g) };
}

/** Parallel-prefix carries via balanced composition; returns c_1..c_n for carry-in c0. */
export function prefixCarries(a: number[], b: number[], c0: number): number[] {
  const n = a.length;
  let maps: CarryMap[] = a.map((ai, i) => ({ p: ai ^ b[i], g: ai & b[i] }));
  // Hillis–Steele scan: after round d, maps[i] summarizes positions max(0, i − 2^d + 1)..i
  for (let d = 1; d < n; d <<= 1) {
    maps = maps.map((m, i) => (i >= d ? composeCarry(m, maps[i - d]) : m));
  }
  return maps.map((m) => m.g | (m.p & c0));
}

// ── Rule 90 spacetime generating function over 𝔽_2 ──────────────────────────

/** A finitely supported Laurent polynomial over 𝔽_2: the set of exponents with coefficient 1. */
export type F2Laurent = ReadonlySet<number>;

export function f2Mul(a: F2Laurent, b: F2Laurent): Set<number> {
  const out = new Set<number>();
  for (const i of a)
    for (const j of b) {
      const k = i + j;
      if (out.has(k)) out.delete(k);
      else out.add(k);
    }
  return out;
}

/** One Rule 90 step, from the cellular rule itself: x_i(t+1) = x_{i−1}(t) ⊕ x_{i+1}(t). */
export function rule90Step(x: F2Laurent): Set<number> {
  const out = new Set<number>();
  const toggle = (k: number) => (out.has(k) ? out.delete(k) : out.add(k));
  for (const i of x) {
    toggle(i - 1);
    toggle(i + 1);
  }
  return out;
}

/**
 * X_t = (z + z^{-1})^t X_0. By the Frobenius identity in characteristic two,
 * (z + z^{-1})^{2^k} = z^{2^k} + z^{-2^k}, so X_t is a product of popcount(t)
 * two-term factors instead of t steps   (GenFun eq. 17).
 */
export function rule90Jump(x0: F2Laurent, t: number): { state: Set<number>; multiplications: number } {
  if (!Number.isInteger(t) || t < 0) throw new RangeError('time must be a non-negative integer');
  let state = new Set(x0);
  let multiplications = 0;
  for (let k = 0; 2 ** k <= t; k++) {
    if (Math.floor(t / 2 ** k) % 2) {
      const p = 2 ** k;
      state = f2Mul(state, new Set([p, -p]));
      multiplications++;
    }
  }
  return { state, multiplications };
}
