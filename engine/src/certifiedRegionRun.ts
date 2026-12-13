// Authored by: @greebledmind
/**
 * Certified optimization connected to programs (roadmap part 5, steps 2–4).
 *
 * Closure §11.2: compile_region(region, contract, budget) starts from extract_linear_model(region).
 * Here a region is a counted loop found in the linked RV32 image: a backward `bne rc, x0, head`
 * whose body is straight-line register arithmetic. The body is executed symbolically over ℤ/2^32;
 * the result is the linear model x ↦ U x of the loop-carried registers, which is exact (it is what
 * the instructions compute, not a fit to samples). The repaired kernel (certifiedRegionKernel.ts)
 * then checks the machine certificate: χ integer, monic, χ(U) = 0 over ℤ, det U odd (so U is
 * invertible mod 2^32 and the realization is reversible). χ of U^{-1} mod 2^32 is checked the same
 * way, by evaluation, for the reversal.
 *
 * Installed in a run (the native law, contract `final`): on arrival at the head with the counter
 * at n ≥ 2, the substrate sets the state to r_{n−1}(U) x with r = t^{n−1} mod χ (O(log n)
 * products), the counter to 1, and runs the last iteration as written, so temporaries, the
 * counter and the exit are exactly the loop's. The undo log keeps n − 1 (32 bits), and the rewind
 * applies r_{n−1}(U^{-1}). Under the contract `history` (every intermediate state observable,
 * Generating Functions §11) nothing is installed and the loop runs as written.
 *
 * Refused, with the reason in the ledger: a body with a load, a store, a call or a device access
 * (its effects are observable), a counter that feeds the state, a step with a constant term, det U
 * even.
 */
import { Q, type QMat } from './kField.ts';
import { characteristicPolynomial, kernelInstall, type MachineWidth } from './certifiedRegionKernel.ts';

export type RunContract = 'final' | 'history';

export interface LoopRegion {
  readonly head: number;
  readonly branch: number;
  readonly counter: number;
  /** the loop-carried registers, in the order of U's rows */
  readonly vars: readonly number[];
  readonly U: readonly (readonly number[])[];
}
export interface CertifiedRegionPlan extends LoopRegion {
  readonly width: MachineWidth;
  readonly chi: readonly number[];
  readonly Uinv: readonly (readonly number[])[];
  readonly chiInv: readonly number[];
  readonly verdict: string;
}
export interface RegionRefusal {
  readonly head: number;
  readonly branch: number;
  readonly reason: string;
}

const M32 = 1n << 32n;
const mod32 = (v: bigint) => Number(((v % M32) + M32) % M32);

/** Counted loops in [lo, hi): a backward `bne rc, x0, head` with a straight-line body. */
export function findLoopRegions(read32: (addr: number) => number, code: { lo: number; hi: number }): { regions: LoopRegion[]; refused: RegionRefusal[] } {
  const regions: LoopRegion[] = [];
  const refused: RegionRefusal[] = [];
  for (let b = code.lo; b + 4 <= code.hi; b += 4) {
    const w = read32(b);
    if ((w & 0x7f) !== 0x63) continue;
    const f3 = (w >>> 12) & 7, rs1 = (w >>> 15) & 31, rs2 = (w >>> 20) & 31;
    const imm = ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1);
    if (f3 !== 1 || imm >= 0 || (rs1 !== 0) === (rs2 !== 0)) continue; // bne rc, x0 backwards
    const head = b + imm, counter = rs1 || rs2;
    const r = extractLinearModel(read32, head, b, counter);
    if ('reason' in r) refused.push({ head, branch: b, reason: r.reason });
    else regions.push(r);
  }
  return { regions, refused };
}

/** extract_linear_model: symbolic execution of the body over ℤ/2^32. */
export function extractLinearModel(read32: (addr: number) => number, head: number, branch: number, counter: number): LoopRegion | { reason: string } {
  // a register's value as coefficients over the live-in registers (index = register number)
  const val = new Map<number, bigint[]>();
  const liveIn: number[] = [];
  let counterSteps = 0;
  const read = (r: number): bigint[] => {
    if (r === 0) return Array(32).fill(0n);
    const v = val.get(r);
    if (v) return v;
    if (!liveIn.includes(r)) liveIn.push(r);
    const e = Array(32).fill(0n);
    e[r] = 1n;
    return e;
  };
  for (let p = head; p < branch; p += 4) {
    const w = read32(p);
    const op = w & 0x7f, rd = (w >>> 7) & 31, f3 = (w >>> 12) & 7, rs1 = (w >>> 15) & 31, rs2 = (w >>> 20) & 31, f7 = w >>> 25;
    const at = `0x${p.toString(16)}`;
    if (op === 0x03 || op === 0x23) return { reason: `the ${op === 0x23 ? 'store' : 'load'} at ${at} is an observable effect: the loop keeps the baseline` };
    if (op === 0x6f || op === 0x67 || op === 0x63) return { reason: `the transfer at ${at} leaves the straight-line body` };
    if (rd === counter) {
      if (op === 0x13 && f3 === 0 && rs1 === counter && (w >> 20) === -1 && counterSteps === 0) { counterSteps++; continue; }
      return { reason: `the counter x${counter} is written at ${at} other than by one addi -1` };
    }
    if ((op === 0x13 && rs1 === counter) || (op === 0x33 && (rs1 === counter || rs2 === counter))) return { reason: `the counter feeds the state at ${at}: no linear model in the iteration` };
    let v: bigint[];
    if (op === 0x33 && f3 === 0 && (f7 === 0 || f7 === 32)) {
      const a = read(rs1), c = read(rs2);
      v = a.map((x, i) => (f7 === 0 ? x + c[i] : x - c[i]));
    } else if (op === 0x13 && f3 === 0 && (w >> 20) === 0) v = read(rs1); // mv
    else if (op === 0x13 && f3 === 1 && f7 === 0) v = read(rs1).map((x) => x << BigInt(rs2)); // slli: times 2^k
    else return { reason: `the instruction 0x${(w >>> 0).toString(16)} at ${at} is not linear without a constant term` };
    if (rd) val.set(rd, v.map((x) => BigInt(mod32(x))));
  }
  if (counterSteps !== 1) return { reason: `the counter x${counter} is not stepped by -1 once per iteration` };
  const vars = liveIn.filter((r) => r !== counter).sort((a, b) => a - b);
  if (!vars.length) return { reason: 'the body carries no state' };
  // every register the body writes must be a variable or a temporary the next iteration rewrites before reading
  const U = vars.map((r) => {
    const v = val.get(r) ?? read(r);
    return vars.map((s) => mod32(v[s]));
  });
  return { head, branch, counter, vars, U };
}

const toQ = (U: readonly (readonly number[])[]): QMat => U.map((r) => r.map((v) => Q.of(v >= 2 ** 31 ? v - 2 ** 32 : v)));

function matMod(A: bigint[][], B: bigint[][]): bigint[][] {
  return A.map((r) => B[0].map((_, j) => r.reduce((s, a, t) => (s + a * B[t][j]) % M32, 0n)));
}
function polyAtMatrixIsZero(chi: readonly bigint[], A: bigint[][]): boolean {
  const n = A.length;
  let acc: bigint[][] = A.map(() => Array(n).fill(0n));
  for (let k = chi.length - 1; k >= 0; k--) {
    acc = matMod(acc, A);
    for (let i = 0; i < n; i++) acc[i][i] = (acc[i][i] + chi[k]) % M32;
  }
  return acc.every((r) => r.every((v) => v % M32 === 0n));
}

/** The kernel's verdict for one region under a contract; a plan to install, or the reason it keeps the baseline. */
export function certifyLoop(region: LoopRegion, contract: RunContract): CertifiedRegionPlan | RegionRefusal {
  const { head, branch } = region;
  if (contract === 'history') return { head, branch, reason: 'the contract observes every intermediate state: the loop runs as written' };
  const U = toQ(region.U);
  const chiQ = characteristicPolynomial(U);
  const chi = chiQ.map((q) => q.n);
  const d = U.length;
  const zero = Array(d).fill(Q.ZERO);
  const k = kernelInstall({ name: `loop@0x${head.toString(16)}`, U, x0: zero, c: zero }, { kind: 'machine', width: 32, chi });
  if (!k.installed) return { head, branch, reason: k.verdict.reason };
  // U^{-1} mod 2^32 and its χ, checked by evaluation mod 2^32
  const Uinv = inverseMod32(region.U);
  if (!Uinv) return { head, branch, reason: 'U is not invertible mod 2^32' };
  const chiInv = characteristicPolynomial(toQ(Uinv)).map((q) => q.n);
  const UinvB = Uinv.map((r) => r.map((v) => BigInt(v)));
  const UB = region.U.map((r) => r.map((v) => BigInt(v)));
  const I = UB.map((r, i) => r.map((_, j) => (i === j ? 1n : 0n)));
  if (!polyAtMatrixIsZero(chiInv.map((c) => ((c % M32) + M32) % M32), UinvB) || !matMod(UB, UinvB).every((r, i) => r.every((v, j) => v === I[i][j])))
    return { head, branch, reason: 'the reversal does not check: χ(U^{-1}) ≠ 0 or U·U^{-1} ≠ I mod 2^32' };
  return { ...region, width: 32, chi: chi.map(mod32), Uinv, chiInv: chiInv.map(mod32), verdict: k.verdict.reason };
}

function inverseMod32(U: readonly (readonly number[])[]): number[][] | null {
  // Gauss–Jordan over ℤ/2^32: pivots must be odd
  const n = U.length;
  const a = U.map((r, i) => [...r.map((v) => BigInt(v)), ...r.map((_, j) => (i === j ? 1n : 0n))]);
  const inv = (x: bigint) => { let y = x; for (let i = 0; i < 5; i++) y = (y * (2n - x * y)) % M32; return (y + M32) % M32; };
  for (let c = 0; c < n; c++) {
    const p = a.findIndex((r, i) => i >= c && (r[c] & 1n) === 1n);
    if (p < 0) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const s = inv(a[c][c]);
    a[c] = a[c].map((v) => (v * s) % M32);
    for (let i = 0; i < n; i++) if (i !== c && a[i][c]) { const f = a[i][c]; a[i] = a[i].map((v, j) => (((v - f * a[c][j]) % M32) + M32) % M32); }
  }
  return a.map((r) => r.slice(n).map((v) => Number(v)));
}

/** All regions of an image under a contract: the plans to install and the refusals. */
export function planRegions(read32: (addr: number) => number, code: { lo: number; hi: number }, contract: RunContract): { plans: CertifiedRegionPlan[]; refused: RegionRefusal[] } {
  const found = findLoopRegions(read32, code);
  const plans: CertifiedRegionPlan[] = [];
  const refused = [...found.refused];
  for (const r of found.regions) {
    const c = certifyLoop(r, contract);
    if ('reason' in c) refused.push(c);
    else plans.push(c);
  }
  return { plans, refused };
}
