// Authored by: @greebledmind
/**
 * liftCircuitReuse: a lift circuit that is built once and run again on new inputs.
 *
 * An addition beside nativeWordLaw.ts, which it does not change. `ReusableCircuit` is a
 * `Circuit`: the circuit builders (binCircuit, mux, addCircuit, ...) build it exactly as they
 * build any circuit, with the same wires, routes and lifts. It differs in two ways:
 *   - its lanes are masked from a table of 2^w − 1, and shift amounts come from a table, where
 *     nativeWordLaw computes them on every lift and route (the same values);
 *   - `reeval` runs the built circuit again on new input values, route by route and lift by
 *     lift in creation order, so a caller that needs the same circuit for every instruction
 *     builds it once. `uncompute` checks every lift as before.
 * `reeval` is right only for circuits whose wiring does not depend on their input values; the
 * word law uses it for the arithmetic, comparison and mux circuits, and a test compares each of
 * them with a freshly built circuit (tests/rv32-word-law.test.ts).
 */
import { R_AND, R_COPY, R_MUX, R_NOT, R_PARITY, R_XOR } from './nativeLaw.ts';
import { Circuit, R_OR, R_XOR_AND, laneRuleByMinterms, type Spec } from './nativeWordLaw.ts';

const MASKS: bigint[] = Array.from({ length: 257 }, (_, w) => (1n << BigInt(w)) - 1n);
const BIGS: bigint[] = Array.from({ length: 257 }, (_, k) => BigInt(k));
const mask = (w: number): bigint => (w >= 0 && w <= 256 ? MASKS[w] : (1n << BigInt(w)) - 1n);
const big = (k: number): bigint => (k >= 0 && k <= 256 ? BIGS[k] : BigInt(k));

/** nativeWordLaw's applySpec, with its masks and shift amounts from the tables. */
export function applySpecFast(v: bigint, s: Spec): bigint {
  const mIn = mask(s.wIn), r = big(s.r);
  let y = (v << big(s.l)) & mIn;
  if (s.arith && (y >> big(s.wIn - 1)) & 1n) y = (y >> r) | (mIn ^ (mIn >> r));
  else y >>= r;
  return y & mask(s.wOut);
}

/** nativeWordLaw's laneRule, with its mask from the table. */
export function laneRuleFast(r: number, a: bigint, b: bigint, c: bigint, w: number): bigint {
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

export class ReusableCircuit extends Circuit {
  override route(x: number, f: Spec | ((v: bigint) => bigint)): number {
    if (typeof f === 'function') return super.route(x, f);
    const t = this.input(applySpecFast(this.v[x], f));
    this.routes.push({ t, src: x, f: (v: bigint) => applySpecFast(v, f), spec: f });
    return t;
  }
  override lift(r: number, a: number, b: number, c: number, w: number): number {
    const t = this.v.length;
    this.v.push(laneRuleFast(r, this.v[a], this.v[b], this.v[c], w));
    this.tape.push({ t, r, a, b, c, w });
    return t;
  }
  override uncompute(): void {
    for (let i = this.tape.length - 1; i >= 0; i--) {
      const e = this.tape[i];
      this.v[e.t] ^= laneRuleFast(e.r, this.v[e.a], this.v[e.b], this.v[e.c], e.w);
      if (this.v[e.t] !== 0n) throw new Error('ancilla not blank after uncompute');
    }
  }
  /** Run the built circuit again on new input values: every route and lift in creation order. */
  reeval(inputs: readonly (readonly [number, bigint])[]): void {
    for (const [w, x] of inputs) this.v[w] = x;
    const R = this.routes, T = this.tape;
    let i = 0, j = 0;
    while (i < R.length || j < T.length) {
      if (j >= T.length || (i < R.length && R[i].t < T[j].t)) {
        const r = R[i++];
        this.v[r.t] = r.spec ? applySpecFast(this.v[r.src], r.spec) : r.f(this.v[r.src]);
      } else {
        const e = T[j++];
        this.v[e.t] = laneRuleFast(e.r, this.v[e.a], this.v[e.b], this.v[e.c], e.w);
      }
    }
  }
}
