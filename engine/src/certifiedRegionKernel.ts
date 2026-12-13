// Authored by: @greebledmind
/**
 * The certified-region kernel, repaired (roadmap part 5, step 1), beside src/certifiedRegion.ts,
 * which is unchanged and whose proposer and certificate checks this module uses.
 *
 * What changes against CertifiedLibrary:
 *   1. The kernel derives the installed evaluator from the checked certificate. A proposal's own
 *      `evaluate` is never run: a valid certificate attached to an evaluator that returns 42 installs
 *      the certificate's evaluator, which gives the region's value.
 *   2. A reversible realization is required (Principia §8.2: dropping state is not reversible). A
 *      certified form is installed only when U is invertible (over ℚ; for machine arithmetic, det U
 *      odd, so U is invertible mod 2^w), and every installed form also gives the state n steps back.
 *      A singular U keeps only the baseline, whose reversal keeps history, and that history is costed.
 *   3. Lowering in machine arithmetic: for an integer region, a `machine` form computes U^n x mod 2^w
 *      (w = 32 or 64) as r_n(U) x with r_n = t^n mod χ over ℤ/2^w, where χ is an integer monic
 *      polynomial with χ(U) = 0 over ℤ (Cayley–Hamilton), which the kernel checks exactly. A machine
 *      baseline steps U mod 2^w.
 *   4. The cost model counts bit lengths and history (Closure §11.3): rational operands grow with n,
 *      so their products cost about b^1.585 bit operations; machine words cost w per product; a form
 *      whose reversal keeps history pays for those bits.
 */
import { K, Q, type QMat } from './kField.ts';
import { checkCertificate, proposeCandidates, type Candidate, type Certificate, type LinearRegion, type Verdict } from './certifiedRegion.ts';
import { minimalPolynomial, powerRemainder, qDet, qDot, qInverse, qMatVec, type QPoly, type QVec } from './operatorAlgebra.ts';

export const REPAIRED_KERNEL_VERSION = 'certified-region-kernel/2';

export type MachineWidth = 32 | 64;
export type KernelCertificate = Certificate | { readonly kind: 'machine'; readonly width: MachineWidth; readonly chi: readonly bigint[] } | { readonly kind: 'machine-baseline'; readonly width: MachineWidth };

/** A cost in three parts; `total` is what the decision rule compares. */
export interface Cost {
  readonly products: number;
  readonly bitOperations: number;
  readonly historyBits: number;
  readonly total: number;
}

/** An installed form: built by the kernel from its certificate. */
export interface Installed {
  readonly kind: KernelCertificate['kind'];
  readonly certificate: KernelCertificate;
  /** the observable c · x_n (rational forms), or c · x_n mod 2^w (machine forms, as an unsigned bigint) */
  observe(n: bigint): Q | bigint;
  /** the state after n steps */
  state(n: bigint): readonly (Q | bigint)[];
  /** the state n steps before `x` (the reversal); null when the form is not reversible without history */
  back(x: readonly (Q | bigint)[], n: bigint): readonly (Q | bigint)[] | null;
  cost(n: bigint): Cost;
}

const bitLength = (n: bigint) => (n === 0n ? 0 : (n < 0n ? -n : n).toString(2).length);
const qBits = (q: Q) => bitLength(q.n) + bitLength(q.d);
const KARATSUBA = Math.log2(3);

// ── integer helpers ─────────────────────────────────────────────────────────

function isIntegerRegion(r: LinearRegion): boolean {
  return [...r.U.flat(), ...r.x0, ...r.c].every((q) => q.d === 1n);
}
const ints = (v: readonly Q[]) => v.map((q) => q.n);
const mod = (a: bigint, m: bigint) => ((a % m) + m) % m;

/** χ_U by Faddeev–LeVerrier: integer and monic for an integer U (lowest degree first). */
export function characteristicPolynomial(U: QMat): QPoly {
  const n = U.length;
  const I = (i: number, j: number) => (i === j ? Q.ONE : Q.ZERO);
  let M: QMat = U.map((r, i) => r.map((_, j) => I(i, j)));
  const c: Q[] = Array(n + 1).fill(Q.ZERO);
  c[n] = Q.ONE;
  for (let k = 1; k <= n; k++) {
    const AM = U.map((row) => M[0].map((_, j) => row.reduce((s, a, t) => s.add(a.mul(M[t][j])), Q.ZERO)));
    const tr = AM.reduce((s, row, i) => s.add(row[i]), Q.ZERO);
    c[n - k] = tr.neg().div(Q.of(k));
    M = AM.map((row, i) => row.map((v, j) => (i === j ? v.add(c[n - k]) : v)));
  }
  return c;
}

/** The kernel's exact check: χ integer, monic, and χ(U) = 0 over ℤ. */
function checkIntegerAnnihilator(U: QMat, chi: readonly bigint[]): boolean {
  const n = U.length;
  if (!chi.length || chi[chi.length - 1] !== 1n || !isIntegerRegion({ name: '', U, x0: [], c: [] })) return false;
  const Ui = U.map((r) => ints(r));
  let acc: bigint[][] = Array.from({ length: n }, () => Array(n).fill(0n));
  for (let k = chi.length - 1; k >= 0; k--) {
    acc = acc.map((row) => row.map((_, j) => row.reduce((s, a, t) => s + a * Ui[t][j], 0n)));
    for (let i = 0; i < n; i++) acc[i][i] += chi[k];
  }
  return acc.every((r) => r.every((v) => v === 0n));
}

function matVecMod(U: bigint[][], x: bigint[], m: bigint): bigint[] {
  return U.map((row) => mod(row.reduce((s, a, j) => s + a * x[j], 0n), m));
}
/** t^n mod χ over ℤ/m (χ monic): coefficients of r_n, lowest first. */
function powerRemainderMod(chi: readonly bigint[], n: bigint, m: bigint): { r: bigint[]; products: number } {
  const d = chi.length - 1;
  const mulMod = (a: bigint[], b: bigint[]) => {
    const p: bigint[] = Array(2 * d).fill(0n);
    a.forEach((x, i) => b.forEach((y, j) => (p[i + j] = mod(p[i + j] + x * y, m))));
    for (let k = p.length - 1; k >= d; k--) {
      const f = p[k];
      if (!f) continue;
      for (let i = 0; i <= d; i++) p[k - d + i] = mod(p[k - d + i] - f * chi[i], m);
    }
    return p.slice(0, d);
  };
  let result: bigint[] = Array(d).fill(0n);
  let base: bigint[] = Array(d).fill(0n);
  let products = 0;
  if (d === 0) return { r: result, products };
  result[0] = 1n;
  if (d === 1) base[0] = mod(-chi[0], m);
  else base[1] = 1n;
  for (let e = n; e > 0n; e >>= 1n) {
    if (e & 1n) { result = mulMod(result, base); products += d * d; }
    base = mulMod(base, base);
    products += d * d;
  }
  return { r: result, products };
}
/** U^{-1} mod 2^w for det U odd (adjugate times det^{-1}), by exact rational inversion. */
function inverseMod(U: QMat, m: bigint): bigint[][] | null {
  const det = qDet(U);
  if (det.d !== 1n || (det.n & 1n) === 0n) return null;
  const inv = qInverse(U);
  // inv = adj / det; adj is integer
  const dInv = modInverse(mod(det.n, m), m);
  return inv.map((row) => row.map((q) => mod(q.mul(det).n * dInv, m)));
}
function modInverse(a: bigint, m: bigint): bigint {
  let [r0, r1, s0, s1] = [m, a, 0n, 1n];
  while (r1) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  return mod(s0, m);
}

// ── the kernel: evaluators from certificates ────────────────────────────────

function growthBits(region: LinearRegion): number {
  // a bound on the bits a step adds: log2 of the largest absolute row sum of U (at least 1 bit per step for safety of the estimate)
  const rows = region.U.map((r) => r.reduce((s, q) => s + Math.abs(Number(q.n) / Number(q.d)), 0));
  return Math.max(0, Math.log2(Math.max(1, ...rows)));
}

function rationalForm(region: LinearRegion, cert: Certificate, reversible: boolean): Installed {
  const d = region.U.length;
  const b0 = Math.max(1, ...region.x0.map(qBits));
  const g = growthBits(region);
  const Uinv = reversible ? qInverse(region.U) : null;
  const step = (U: QMat, x: QVec, n: bigint) => { let v = x; for (let i = 0n; i < n; i++) v = qMatVec(U, v); return v; };
  const viaQuotient = (mu: QPoly, x: QVec, n: bigint, U: QMat) => {
    const { r } = powerRemainder(mu, n);
    let v = x.map(() => Q.ZERO);
    for (let k = r.length - 1; k >= 0; k--) v = qMatVec(U, v).map((q, i) => q.add(r[k].mul(x[i])));
    return v;
  };
  let state: (n: bigint) => QVec;
  let back: (x: QVec, n: bigint) => QVec | null;
  let products: (n: bigint) => number;
  let bitsAt: (n: bigint) => number = (n) => b0 + Number(n) * g;
  switch (cert.kind) {
    case 'baseline':
      state = (n) => step(region.U, region.x0, n);
      back = (x, n) => (Uinv ? step(Uinv, x, n) : null);
      products = (n) => Number(n) * d * d;
      break;
    case 'quotient': {
      const muInv = Uinv ? minimalPolynomial(Uinv) : null;
      state = (n) => viaQuotient(cert.mu, region.x0, n, region.U);
      back = (x, n) => (Uinv && muInv ? viaQuotient(muInv, x, n, Uinv) : null);
      products = (n) => 2 * Math.max(1, bitLength(n)) * (cert.mu.length - 1) ** 2 + (cert.mu.length - 1) * d * d;
      break;
    }
    case 'minimal': {
      const R = cert.realization;
      state = (n) => step(R.a, R.b, n);
      back = () => null; // the minimal realization keeps the observable only, not the state
      products = (n) => Number(n) * R.a.length ** 2;
      break;
    }
    case 'spectral': {
      const { E, G } = cert;
      const det = E[0][0].mul(E[1][1]).sub(E[0][1].mul(E[1][0]));
      const inv = [[E[1][1].div(det), E[0][1].neg().div(det)], [E[1][0].neg().div(det), E[0][0].div(det)]];
      const pw = (g0: K, e: bigint) => { let p = K.rational(1), base = g0; for (; e > 0n; e >>= 1n) { if (e & 1n) p = p.mul(base); base = base.mul(base); } return p; };
      const at = (x: QVec, n: bigint, sign: 1 | -1) => {
        const xk = x.map((q) => K.rational(q));
        const y = inv.map((row) => row[0].mul(xk[0]).add(row[1].mul(xk[1])));
        const gy = [0, 1].map((i) => (sign === 1 ? pw(G[i], n) : K.rational(1).div(pw(G[i], n))).mul(y[i]));
        const xn = E.map((row) => row[0].mul(gy[0]).add(row[1].mul(gy[1])));
        if (!xn.every((v) => v.isRational())) throw new Error('the spectral state left ℚ');
        return xn.map((v) => v.c[0]);
      };
      state = (n) => at(region.x0, n, 1);
      back = (x, n) => (Uinv ? at(x, n, -1) : null);
      products = (n) => (2 * 2 * Math.max(1, bitLength(n)) + 40) * 64;
      bitsAt = (n) => b0 + Number(n) * g;
      break;
    }
  }
  return {
    kind: cert.kind, certificate: cert,
    state, back: (x, n) => back(x as QVec, n),
    observe: (n) => qDot(cert.kind === 'minimal' ? cert.realization.c : region.c, state(n)),
    cost(n) {
      const p = products(n);
      const B = bitsAt(n);
      // stepping multiplies operands that grow from b0 to B: the mean product costs about ((b0 + B) / 2)^1.585
      const bitOperations = cert.kind === 'baseline' || cert.kind === 'minimal' ? p * ((b0 + B) / 2) ** KARATSUBA : p * B ** KARATSUBA;
      // a form with no reversal keeps the state it overwrites: n steps of its dimension at B bits
      const dim = cert.kind === 'minimal' ? cert.realization.a.length : d;
      const historyBits = back(region.x0, 0n) === null ? Number(n) * dim * B : 0;
      return { products: p, bitOperations, historyBits, total: bitOperations + historyBits };
    },
  };
}

function machineForm(region: LinearRegion, cert: Extract<KernelCertificate, { kind: 'machine' | 'machine-baseline' }>): Installed | null {
  const m = 1n << BigInt(cert.width);
  const U = region.U.map((r) => ints(r).map((v) => mod(v, m)));
  const x0 = ints(region.x0).map((v) => mod(v, m));
  const c = ints(region.c).map((v) => mod(v, m));
  const d = U.length;
  const Uinv = inverseMod(region.U, m);
  if (!Uinv) return null; // det U even: no reversible machine realization
  const apply = (r: bigint[], A: bigint[][], x: bigint[]) => {
    let v = x.map(() => 0n);
    for (let k = r.length - 1; k >= 0; k--) v = matVecMod(A, v, m).map((q, i) => mod(q + r[k] * x[i], m));
    return v;
  };
  const step = (A: bigint[][], x: bigint[], n: bigint) => { let v = x; for (let i = 0n; i < n; i++) v = matVecMod(A, v, m); return v; };
  const chiInv = cert.kind === 'machine' ? ints(characteristicPolynomial(Uinv.map((r) => r.map((v) => Q.of(v))))) : [];
  const state = (n: bigint) => (cert.kind === 'machine' ? apply(powerRemainderMod(cert.chi, n, m).r, U, x0) : step(U, x0, n));
  const back = (x: readonly (Q | bigint)[], n: bigint) => {
    const xv = x.map((v) => (typeof v === 'bigint' ? v : v.n));
    return cert.kind === 'machine' ? apply(powerRemainderMod(chiInv, n, m).r, Uinv, xv) : step(Uinv, xv, n);
  };
  return {
    kind: cert.kind, certificate: cert, state, back,
    observe: (n) => mod(state(n).reduce((s, v, i) => s + v * c[i], 0n), m),
    cost(n) {
      const deg = cert.kind === 'machine' ? cert.chi.length - 1 : 0;
      const products = cert.kind === 'machine' ? 2 * Math.max(1, bitLength(n)) * deg * deg + deg * d * d : Number(n) * d * d;
      return { products, bitOperations: products * cert.width, historyBits: 0, total: products * cert.width };
    },
  };
}

/** The kernel's verdict on one certificate, and the form it installs (built from the certificate alone). */
export function kernelInstall(region: LinearRegion, cert: KernelCertificate): { verdict: Verdict | { kind: KernelCertificate['kind']; accepted: boolean; reason: string }; installed: Installed | null } {
  const det = qDet(region.U);
  const reversible = !det.isZero();
  if (cert.kind === 'machine' || cert.kind === 'machine-baseline') {
    if (!isIntegerRegion(region)) return { verdict: { kind: cert.kind, accepted: false, reason: 'machine arithmetic needs an integer region' }, installed: null };
    if (cert.kind === 'machine' && !checkIntegerAnnihilator(region.U, cert.chi)) return { verdict: { kind: cert.kind, accepted: false, reason: 'χ is not integer and monic, or χ(U) ≠ 0 over ℤ' }, installed: null };
    const f = machineForm(region, cert);
    if (!f) return { verdict: { kind: cert.kind, accepted: false, reason: `det U is even: U is not invertible mod 2^${cert.width}, so no reversible realization` }, installed: null };
    return { verdict: { kind: cert.kind, accepted: true, reason: cert.kind === 'machine' ? `χ(U) = 0 over ℤ, monic: U^n = r_n(U) mod 2^${cert.width}; det U odd: reversible` : `stepping mod 2^${cert.width}; det U odd: reversible` }, installed: f };
  }
  const v = checkCertificate(region, cert);
  if (!v.accepted) return { verdict: v, installed: null };
  if (cert.kind !== 'baseline' && !reversible) return { verdict: { ...v, accepted: false, reason: `${v.reason}; but U is singular: no reversible realization, so only the baseline (with its history) is kept` }, installed: null };
  return { verdict: v, installed: rationalForm(region, cert, reversible) };
}

/** Machine proposals for an integer region: χ_U powering and stepping, at width w. */
export function proposeMachine(region: LinearRegion, width: MachineWidth): KernelCertificate[] {
  if (!isIntegerRegion(region)) return [];
  return [{ kind: 'machine', width, chi: ints(characteristicPolynomial(region.U)) }, { kind: 'machine-baseline', width }];
}

/** What the region's caller may observe: exact rationals, or words mod 2^w. */
export type Contract = { readonly kind: 'exact' } | { readonly kind: 'machine'; readonly width: MachineWidth };
export function admits(contract: Contract, f: Installed): boolean {
  const c = f.certificate;
  if (c.kind === 'machine' || c.kind === 'machine-baseline') return contract.kind === 'machine' && contract.width === c.width;
  return contract.kind === 'exact';
}

export interface KernelEntry {
  readonly region: string;
  readonly installed: Installed[];
  readonly verdicts: { kind: string; accepted: boolean; reason: string }[];
  readonly kernel: string;
  readonly reversible: boolean;
}

/** L_{n+1} = L_n ∪ Certified(R_n), with evaluators derived from certificates and reversibility required. */
export class RepairedCertifiedLibrary {
  private readonly entries = new Map<string, KernelEntry>();
  get size(): number { return this.entries.size; }

  admit(region: LinearRegion, proposals: readonly (Candidate | KernelCertificate)[] = [...proposeCandidates(region), ...proposeMachine(region, 32)]): KernelEntry {
    const certs = proposals.map((p) => ('certificate' in p ? p.certificate : p) as KernelCertificate);
    const results = certs.map((c) => kernelInstall(region, c));
    const installed = results.flatMap((r) => (r.installed ? [r.installed] : []));
    if (!installed.some((f) => f.kind === 'baseline')) installed.unshift(rationalForm(region, { kind: 'baseline' }, !qDet(region.U).isZero()));
    const entry = { region: region.name, installed, verdicts: results.map((r) => r.verdict), kernel: REPAIRED_KERNEL_VERSION, reversible: !qDet(region.U).isZero() };
    this.entries.set(region.name, entry);
    return entry;
  }
  get(name: string): KernelEntry | undefined { return this.entries.get(name); }

  /**
   * The installed form with the lowest total cost at horizon n, among the forms the contract admits:
   * the exact contract (the default) admits the rational forms; a machine contract of width w admits
   * only the forms that compute mod 2^w.
   */
  choose(name: string, n: bigint, contract: Contract = { kind: 'exact' }): Installed {
    const e = this.entries.get(name);
    if (!e) throw new RangeError(`region ${name} is not in the library`);
    const pool = e.installed.filter((f) => admits(contract, f));
    if (!pool.length) throw new RangeError(`region ${name} has no installed form for this contract`);
    return pool.reduce((best, f) => (f.cost(n).total < best.cost(n).total ? f : best));
  }
}
