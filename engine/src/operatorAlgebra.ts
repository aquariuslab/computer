// Authored by: @greebledmind
/**
 * Operator algebra and generating functions, computed exactly over ℚ and 𝕂.
 *
 * Sources: Computational Closure, Recursion, and Softspace §§7–10 and
 * Generating Functions and Softspace §§5, 7–9.
 *
 *   Theorem 7.1     ℚ[U] ≅ ℚ[t]/(μ_U),  U^n = r_n(U),  r_n = t^n mod μ_U
 *   Theorem 7.1'    UE = EG  ⇔  (I − zU)^{-1} E = E (I − zG)^{-1}          (resolvent intertwining)
 *   §9.2            boundary elimination by the Schur complement            (eq. 37)
 *   §9.3            minimal realization dimension = Hankel rank
 *   §10.1           4:3:2 multirate synchronization and resolvent sections (eqs. 42–43)
 *   §8.3            subfield selection by the discriminant's square class
 *   §8              the fan-graph worked example in five forms
 *
 * Where a statement holds for all n, it is certified algebraically (μ(U) = 0,
 * UE = EG, or agreement on d1 + d2 terms for two linear realizations), and the
 * certificate is what the checker tests. Traces are reported separately.
 */
import { K, Q, type QMat, qIdentity, qMatEq, qMatMul } from './kField.ts';

// ── exact matrices over ℚ ───────────────────────────────────────────────────

export type QVec = Q[];

export function qMat(rows: readonly (readonly (number | bigint | Q)[])[]): QMat {
  return rows.map((r) => r.map((x) => (x instanceof Q ? x : Q.of(x))));
}

export function qZeros(n: number, m: number): QMat {
  return Array.from({ length: n }, () => Array<Q>(m).fill(Q.ZERO));
}

export function qMatAdd(a: QMat, b: QMat): QMat {
  return a.map((row, i) => row.map((q, j) => q.add(b[i][j])));
}

export function qMatSub(a: QMat, b: QMat): QMat {
  return a.map((row, i) => row.map((q, j) => q.sub(b[i][j])));
}

export function qMatScale(a: QMat, s: Q): QMat {
  return a.map((row) => row.map((q) => q.mul(s)));
}

export function qMatVec(a: QMat, x: QVec): QVec {
  return a.map((row) => row.reduce((s, q, j) => s.add(q.mul(x[j])), Q.ZERO));
}

export function qDot(a: QVec, b: QVec): Q {
  return a.reduce((s, q, i) => s.add(q.mul(b[i])), Q.ZERO);
}

export function qVecEq(a: QVec, b: QVec): boolean {
  return a.length === b.length && a.every((q, i) => q.eq(b[i]));
}

export function qMatPow(a: QMat, n: bigint): QMat {
  let result = qIdentity(a.length);
  let base = a;
  while (n > 0n) {
    if (n & 1n) result = qMatMul(result, base);
    base = qMatMul(base, base);
    n >>= 1n;
  }
  return result;
}

/** Row-reduce a copy; returns the rank and the reduced rows. */
export function qRowReduce(a: QMat): { rank: number; rows: QMat; pivots: number[] } {
  const m = a.map((r) => [...r]);
  const pivots: number[] = [];
  let row = 0;
  const cols = m.length ? m[0].length : 0;
  for (let col = 0; col < cols && row < m.length; col++) {
    let p = row;
    while (p < m.length && m[p][col].isZero()) p++;
    if (p === m.length) continue;
    [m[row], m[p]] = [m[p], m[row]];
    const inv = Q.ONE.div(m[row][col]);
    m[row] = m[row].map((q) => q.mul(inv));
    for (let r = 0; r < m.length; r++) {
      if (r === row || m[r][col].isZero()) continue;
      const f = m[r][col];
      m[r] = m[r].map((q, c) => q.sub(f.mul(m[row][c])));
    }
    pivots.push(col);
    row++;
  }
  return { rank: row, rows: m, pivots };
}

export function qRank(a: QMat): number {
  return qRowReduce(a).rank;
}

export function qInverse(a: QMat): QMat {
  const n = a.length;
  const aug = a.map((row, i) => [...row, ...qIdentity(n)[i]]);
  const { rank, rows, pivots } = qRowReduce(aug);
  if (rank < n || pivots[n - 1] !== n - 1) throw new RangeError('matrix is singular');
  return rows.map((r) => r.slice(n));
}

export function qDet(a: QMat): Q {
  const n = a.length;
  const m = a.map((r) => [...r]);
  let det = Q.ONE;
  for (let c = 0; c < n; c++) {
    let p = c;
    while (p < n && m[p][c].isZero()) p++;
    if (p === n) return Q.ZERO;
    if (p !== c) {
      [m[p], m[c]] = [m[c], m[p]];
      det = det.neg();
    }
    det = det.mul(m[c][c]);
    for (let r = c + 1; r < n; r++) {
      if (m[r][c].isZero()) continue;
      const f = m[r][c].div(m[c][c]);
      m[r] = m[r].map((q, k) => q.sub(f.mul(m[c][k])));
    }
  }
  return det;
}

// ── Theorem 7.1: minimal-polynomial compilation ─────────────────────────────

/** Polynomials are coefficient arrays, lowest degree first. */
export type QPoly = Q[];

/** μ_U, monic, found as the first linear dependency among I, U, U^2, … (Krylov on M_n(ℚ)). */
export function minimalPolynomial(u: QMat): QPoly {
  const n = u.length;
  const powers: QMat[] = [qIdentity(n)];
  for (let d = 1; d <= n; d++) {
    powers.push(qMatMul(powers[d - 1], u));
    // columns: vec(U^0..U^{d-1}) ; solve Σ c_k vec(U^k) = −vec(U^d)
    const rows = n * n;
    const sys: QMat = Array.from({ length: rows }, (_, r) => {
      const i = Math.floor(r / n);
      const j = r % n;
      return [...powers.slice(0, d).map((p) => p[i][j]), powers[d][i][j].neg()];
    });
    const { rank, rows: red, pivots } = qRowReduce(sys);
    if (pivots.includes(d)) continue; // inconsistent: U^d not in the span
    if (rank === d) {
      const c: Q[] = Array(d).fill(Q.ZERO);
      pivots.forEach((col, r) => {
        c[col] = red[r][d];
      });
      return [...c, Q.ONE];
    }
  }
  throw new Error('no minimal polynomial found (Cayley–Hamilton violated?)');
}

export function polyEvalMatrix(p: QPoly, u: QMat): QMat {
  let acc = qZeros(u.length, u.length);
  for (let k = p.length - 1; k >= 0; k--) acc = qMatAdd(qMatMul(acc, u), qMatScale(qIdentity(u.length), p[k]));
  return acc;
}

function polyMulMod(a: QPoly, b: QPoly, mu: QPoly): QPoly {
  const d = mu.length - 1;
  const prod: Q[] = Array(a.length + b.length - 1).fill(Q.ZERO);
  a.forEach((x, i) => b.forEach((y, j) => (prod[i + j] = prod[i + j].add(x.mul(y)))));
  for (let k = prod.length - 1; k >= d; k--) {
    const f = prod[k];
    if (f.isZero()) continue;
    for (let i = 0; i <= d; i++) prod[k - d + i] = prod[k - d + i].sub(f.mul(mu[i]));
  }
  const out = prod.slice(0, d);
  while (out.length < d) out.push(Q.ZERO);
  return out;
}

/** r_n = t^n mod μ by binary exponentiation; O(log n) quotient multiplications. */
export function powerRemainder(mu: QPoly, n: bigint): { r: QPoly; multiplications: number } {
  const d = mu.length - 1;
  let result: QPoly = Array(d).fill(Q.ZERO);
  let multiplications = 0;
  if (d === 0) return { r: result, multiplications };
  result[0] = Q.ONE;
  let base: QPoly = Array(d).fill(Q.ZERO);
  if (d === 1) base[0] = mu[0].neg();
  else base[1] = Q.ONE;
  while (n > 0n) {
    if (n & 1n) {
      result = polyMulMod(result, base, mu);
      multiplications++;
    }
    base = polyMulMod(base, base, mu);
    multiplications++;
    n >>= 1n;
  }
  return { r: result, multiplications };
}

/** The certificate for "U^n = r_n(U) for every n": μ(U) = 0 exactly. */
export function certifyAnnihilator(u: QMat, mu: QPoly): boolean {
  return mu.length > 0 && mu[mu.length - 1].eq(Q.ONE) && qMatEq(polyEvalMatrix(mu, u), qZeros(u.length, u.length));
}

/** U^n x via the quotient, certified by μ(U) = 0. */
export function quotientPower(u: QMat, x: QVec, n: bigint): { value: QVec; certified: boolean; multiplications: number } {
  const mu = minimalPolynomial(u);
  const { r, multiplications } = powerRemainder(mu, n);
  // Horner on vectors: Σ_k r_k U^k x
  let v: QVec = x.map(() => Q.ZERO);
  for (let k = r.length - 1; k >= 0; k--) v = qMatVec(u, v).map((q, i) => q.add(r[k].mul(x[i])));
  return { value: v, certified: certifyAnnihilator(u, mu), multiplications };
}

// ── resolvent intertwining (Generating Functions Theorem 7.1) ───────────────

/** Coefficients U^0 E, U^1 E, … of (I − zU)^{-1} E. */
export function resolventCoefficients(u: QMat, e: QMat, terms: number): QMat[] {
  const out: QMat[] = [e];
  for (let t = 1; t < terms; t++) out.push(qMatMul(u, out[t - 1]));
  return out;
}

export interface IntertwiningReport {
  /** UE = EG exactly: the hypothesis of the theorem, and its certificate. */
  readonly stepIntertwines: boolean;
  /** (I − zU)^{-1}E and E(I − zG)^{-1} agree on the requested coefficients. */
  readonly resolventAgrees: boolean;
  /** e^{zU}E and Ee^{zG} agree on the requested coefficients (U^t/t! weights). */
  readonly exponentialAgrees: boolean;
  /** Converse: the z^1 coefficients agree iff UE = EG. */
  readonly converseFromFirstCoefficient: boolean;
}

export function checkIntertwining(u: QMat, g: QMat, e: QMat, terms = 12): IntertwiningReport {
  const left = resolventCoefficients(u, e, terms);
  const right: QMat[] = [];
  let gt = qIdentity(g.length);
  for (let t = 0; t < terms; t++) {
    right.push(qMatMul(e, gt));
    gt = qMatMul(gt, g);
  }
  const resolventAgrees = left.every((m, t) => qMatEq(m, right[t]));
  let fact = Q.ONE;
  let exponentialAgrees = true;
  for (let t = 0; t < terms; t++) {
    if (t > 0) fact = fact.mul(Q.of(t));
    const s = Q.ONE.div(fact);
    exponentialAgrees &&= qMatEq(qMatScale(left[t], s), qMatScale(right[t], s));
  }
  const stepIntertwines = qMatEq(qMatMul(u, e), qMatMul(e, g));
  return {
    stepIntertwines,
    resolventAgrees,
    exponentialAgrees,
    converseFromFirstCoefficient: qMatEq(left[1], right[1]) === stepIntertwines,
  };
}

// ── §9.3 Hankel rank and minimal realization ────────────────────────────────

export interface LinearRealization {
  readonly a: QMat;
  readonly b: QVec;
  readonly c: QVec;
}

export function realizationSequence(r: LinearRealization, terms: number): Q[] {
  const out: Q[] = [];
  let x = r.b;
  for (let n = 0; n < terms; n++) {
    out.push(qDot(r.c, x));
    x = qMatVec(r.a, x);
  }
  return out;
}

export function hankelMatrix(seq: readonly Q[], size: number): QMat {
  if (seq.length < 2 * size - 1) throw new RangeError('sequence too short for this Hankel block');
  return Array.from({ length: size }, (_, i) => Array.from({ length: size }, (_, j) => seq[i + j]));
}

/**
 * Build a realization of dimension rank(H) from the shift on Hankel columns:
 * A = H0^{-1} H1, b = e_0, c = (a_0, …, a_{r−1}). The result is a proposal; use
 * `certifyEquivalent` against a known realization to prove it for every n.
 */
export function minimalRealizationFromSequence(seq: readonly Q[], maxDim: number): LinearRealization {
  const size = Math.min(maxDim, Math.floor((seq.length - 1) / 2));
  const r = qRank(hankelMatrix(seq, size));
  if (r === 0) return { a: [[Q.ZERO]], b: [Q.ONE], c: [Q.ZERO] };
  const h0 = Array.from({ length: r }, (_, i) => Array.from({ length: r }, (_, j) => seq[i + j]));
  const h1 = Array.from({ length: r }, (_, i) => Array.from({ length: r }, (_, j) => seq[i + j + 1]));
  const a = qMatMul(qInverse(h0), h1);
  const b = Array.from({ length: r }, (_, i) => (i === 0 ? Q.ONE : Q.ZERO));
  const c = Array.from({ length: r }, (_, j) => seq[j]);
  return { a, b, c };
}

/**
 * Two linear realizations of dimensions d1, d2 produce the same sequence for every
 * n iff they agree on the first d1 + d2 terms (the difference satisfies a linear
 * recurrence of order ≤ d1 + d2 given by the product of characteristic polynomials).
 */
export function certifyEquivalent(p: LinearRealization, q: LinearRealization): boolean {
  const n = p.a.length + q.a.length;
  const s1 = realizationSequence(p, n);
  const s2 = realizationSequence(q, n);
  return s1.every((x, i) => x.eq(s2[i]));
}

// ── §9.2 boundary elimination by the Schur complement ───────────────────────

export interface CavityBlocks {
  readonly A: QMat;
  readonly B: QMat;
  readonly C: QMat;
  readonly D: QMat;
  readonly x0: QVec;
  readonly y0: QVec;
}

/** Direct evolution of the visible part x_t of [x; y]_{t+1} = [[A, B], [C, D]] [x; y]_t. */
export function cavityDirect(cv: CavityBlocks, steps: number): QVec[] {
  const xs: QVec[] = [cv.x0];
  let x = cv.x0;
  let y = cv.y0;
  for (let t = 1; t < steps; t++) {
    const nx = qMatVec(cv.A, x).map((q, i) => q.add(qMatVec(cv.B, y)[i]));
    const ny = qMatVec(cv.C, x).map((q, i) => q.add(qMatVec(cv.D, y)[i]));
    x = nx;
    y = ny;
    xs.push(x);
  }
  return xs;
}

/**
 * The boundary-only form of eq. 37: [I − zA − z²B(I − zD)^{-1}C] X = x0 + zB(I − zD)^{-1} y0,
 * read coefficientwise:
 *   x_t = A x_{t−1} + Σ_{k=0}^{t−2} B D^k C x_{t−2−k} + B D^{t−1} y0.
 * The hidden state enters only through the memory kernel B D^k C and the forcing term.
 */
export function cavityBoundary(cv: CavityBlocks, steps: number, includeHiddenInitial = true): QVec[] {
  const kernel: QMat[] = []; // B D^k C
  const forcing: QVec[] = []; // B D^k y0
  let dk = qIdentity(cv.D.length);
  for (let k = 0; k < steps; k++) {
    kernel.push(qMatMul(qMatMul(cv.B, dk), cv.C));
    forcing.push(qMatVec(qMatMul(cv.B, dk), cv.y0));
    dk = qMatMul(dk, cv.D);
  }
  const xs: QVec[] = [cv.x0];
  for (let t = 1; t < steps; t++) {
    let acc = qMatVec(cv.A, xs[t - 1]);
    for (let k = 0; k <= t - 2; k++) acc = acc.map((q, i) => q.add(qMatVec(kernel[k], xs[t - 2 - k])[i]));
    if (includeHiddenInitial) acc = acc.map((q, i) => q.add(forcing[t - 1][i]));
    xs.push(acc);
  }
  return xs;
}

// ── §10.1 multirate synchronization ─────────────────────────────────────────

/** Section S_m: keep every m-th coefficient. */
export function section<T>(coeffs: readonly T[], m: number, r = 0): T[] {
  return coeffs.filter((_, n) => n % m === r);
}

export interface MultirateReport {
  readonly macroStepsIntertwine: boolean;
  readonly sectionsAgree: boolean;
}

/**
 * Check U0^4 E0 = E0 U1^3, U1^3 E1 = E1 U2^2 and the resolvent-section identity
 * S_4(R_{U0}) E0 E1 = E0 E1 S_2(R_{U2}) on `macros` synchronization boundaries.
 */
export function checkMultirate(u0: QMat, u1: QMat, u2: QMat, e0: QMat, e1: QMat, macros = 6): MultirateReport {
  const macroStepsIntertwine =
    qMatEq(qMatMul(qMatPow(u0, 4n), e0), qMatMul(e0, qMatPow(u1, 3n))) &&
    qMatEq(qMatMul(qMatPow(u1, 3n), e1), qMatMul(e1, qMatPow(u2, 2n)));
  const e01 = qMatMul(e0, e1);
  const left = section(resolventCoefficients(u0, e01, 4 * macros), 4);
  const r2 = resolventCoefficients(u2, qIdentity(u2.length), 2 * macros);
  const right = section(r2, 2).map((m) => qMatMul(e01, m));
  return { macroStepsIntertwine, sectionsAgree: left.every((m, i) => qMatEq(m, right[i])) };
}

// ── §8.3 subfield selection ─────────────────────────────────────────────────

/** Square-free part of a nonzero rational (the square class representative in ℤ). */
export function squareClass(q: Q): bigint {
  if (q.isZero()) throw new RangeError('zero has no square class');
  let n = q.n * q.d; // same class as n/d
  const sign = n < 0n ? -1n : 1n;
  n *= sign;
  let out = 1n;
  for (let p = 2n; p * p <= n; p++) {
    let e = 0;
    while (n % p === 0n) {
      n /= p;
      e++;
    }
    if (e % 2) out *= p;
  }
  return sign * out * n;
}

const K_SQUARE_CLASSES = new Map<bigint, number>([
  [1n, 0], [2n, 1], [3n, 2], [6n, 3], [5n, 4], [10n, 5], [15n, 6], [30n, 7],
]);

export interface SubfieldSelection {
  readonly discriminant: Q;
  readonly squareClass: bigint;
  /** Basis index j with √Δ ∈ ℚ e_j, or null if the eigenvalues lie outside 𝕂. */
  readonly radicalIndex: number | null;
  readonly eigenvalues: readonly K[] | null;
}

/** A rational 2×2 matrix with distinct eigenvalues diagonalizes over 𝕂 iff Δ's class is in {1,2,3,5,6,10,15,30}. */
export function selectSubfield(a: QMat): SubfieldSelection {
  const tr = a[0][0].add(a[1][1]);
  const det = qDet(a);
  const disc = tr.mul(tr).sub(Q.of(4).mul(det));
  if (disc.isZero()) throw new RangeError('repeated eigenvalue');
  const cls = squareClass(disc);
  const j = K_SQUARE_CLASSES.get(cls) ?? null;
  if (j === null) return { discriminant: disc, squareClass: cls, radicalIndex: null, eigenvalues: null };
  // √Δ = m e_j with m² = Δ / cls
  const m2 = disc.div(Q.of(cls));
  const m = rationalSqrt(m2);
  const root = K.basis(j, m);
  const half = Q.of(1, 2);
  const eig = [K.rational(tr).add(root).scale(half), K.rational(tr).sub(root).scale(half)];
  return { discriminant: disc, squareClass: cls, radicalIndex: j, eigenvalues: eig };
}

function bigSqrt(n: bigint): bigint {
  if (n < 0n) throw new RangeError('negative');
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (x * x > n) x--;
  while ((x + 1n) * (x + 1n) <= n) x++;
  return x;
}

export function rationalSqrt(q: Q): Q {
  const a = bigSqrt(q.n);
  const b = bigSqrt(q.d);
  if (a * a !== q.n || b * b !== q.d) throw new RangeError(`${q} is not a rational square`);
  return Q.of(a, b);
}

// ── §8: the fan graph worked example ────────────────────────────────────────

/** Form 1: the literal history-dependent recurrence f_n = f_{n−1} + Σ_{k<n} f_k + 1 (eq. 26). */
export function fanLiteral(n: number): bigint {
  const f: bigint[] = [0n];
  for (let i = 1; i <= n; i++) f.push(f[i - 1] + f.slice(0, i).reduce((s, x) => s + x, 0n) + 1n);
  return f[n];
}

export const FAN_U: QMat = qMat([[1, 1], [1, 2]]);
export const FAN_U_INV: QMat = qMat([[2, -1], [-1, 1]]);
export const FAN_X0: QVec = [Q.ZERO, Q.ONE];

/** Form 2: the two-coordinate reversible machine f ← f + s, s ← s + f (eq. 28). */
export function fanMachine(n: number): { f: bigint; restored: boolean } {
  let f = 0n;
  let s = 1n;
  for (let i = 0; i < n; i++) {
    f += s;
    s += f;
  }
  const out = f;
  for (let i = 0; i < n; i++) {
    s -= f;
    f -= s;
  }
  return { f: out, restored: f === 0n && s === 1n };
}

/** Form 3: quotient powering in ℚ[U] ≅ ℚ[t]/(t² − 3t + 1) with (a,b)⋆(c,d) = (ac − bd, ad + bc + 3bd) (eq. 33). */
export function fanQuotient(n: bigint): { f: bigint; multiplications: number } {
  const star = (x: [bigint, bigint], y: [bigint, bigint]): [bigint, bigint] => [
    x[0] * y[0] - x[1] * y[1],
    x[0] * y[1] + x[1] * y[0] + 3n * x[1] * y[1],
  ];
  let result: [bigint, bigint] = [1n, 0n];
  let base: [bigint, bigint] = [0n, 1n];
  let multiplications = 0;
  while (n > 0n) {
    if (n & 1n) {
      result = star(result, base);
      multiplications++;
    }
    base = star(base, base);
    multiplications++;
    n >>= 1n;
  }
  return { f: result[1], multiplications };
}

/** φ = (1 + √5)/2 as an element of 𝕂 (√5 is basis index 4). */
export const PHI: K = new K([Q.of(1, 2), Q.ZERO, Q.ZERO, Q.ZERO, Q.of(1, 2), Q.ZERO, Q.ZERO, Q.ZERO]);

/** Form 4: golden spectral evolution f_n = (φ^{2n} − φ^{−2n}) / √5, exactly in 𝕂 (eq. 31). */
export function fanGolden(n: number): bigint {
  const phi2 = PHI.mul(PHI);
  let up = K.rational(1);
  for (let i = 0; i < n; i++) up = up.mul(phi2);
  const down = up.inv();
  const f = up.sub(down).div(K.basis(4));
  if (!f.isRational() || !f.c[0].isInteger()) throw new Error(`golden form left ℤ: ${f}`);
  return f.c[0].n;
}

/** Form 5: the reduced C loop under uint64_t semantics (Closure §8.4). */
export function fanUint64(n: bigint): bigint {
  let f = 0n;
  let s = 1n;
  while (n !== 0n) {
    f = BigInt.asUintN(64, f + s);
    s = BigInt.asUintN(64, s + f);
    n--;
  }
  return f;
}

/** The exact change of basis UE = EG with G = diag(φ², φ^{−2})   (eq. 30). */
export function fanGoldenIntertwining(): boolean {
  const phi2 = PHI.mul(PHI);
  const E = [
    [K.rational(1), K.rational(1)],
    [PHI, PHI.inv().neg()],
  ];
  const U = FAN_U.map((r) => r.map((q) => K.rational(q)));
  const G = [
    [phi2, K.zero()],
    [K.zero(), phi2.inv()],
  ];
  const mul = (a: K[][], b: K[][]) =>
    a.map((row, i) => b[0].map((_, j) => row.reduce((s, x, t) => s.add(x.mul(b[t][j])), K.zero())));
  const UE = mul(U, E);
  const EG = mul(E, G);
  return UE.every((row, i) => row.every((x, j) => x.eq(EG[i][j])));
}

/** Spanning trees of the fan graph by Kirchhoff's matrix-tree theorem (an independent count). */
export function fanSpanningTreesKirchhoff(n: number): bigint {
  if (n === 0) return 0n;
  const v = n + 1;
  const lap = qZeros(v, v);
  const edge = (a: number, b: number) => {
    lap[a][a] = lap[a][a].add(Q.ONE);
    lap[b][b] = lap[b][b].add(Q.ONE);
    lap[a][b] = lap[a][b].sub(Q.ONE);
    lap[b][a] = lap[b][a].sub(Q.ONE);
  };
  for (let i = 1; i <= n; i++) edge(0, i);
  for (let i = 1; i < n; i++) edge(i, i + 1);
  const minor = lap.slice(1).map((r) => r.slice(1));
  return qDet(minor).n;
}

/** Spanning trees of the fan graph counted by hub degree, by enumerating edge subsets. */
export function fanTreesByHubDegree(n: number): bigint[] {
  const edges: [number, number][] = [];
  for (let i = 1; i <= n; i++) edges.push([0, i]);
  for (let i = 1; i < n; i++) edges.push([i, i + 1]);
  const counts: bigint[] = Array(n + 1).fill(0n);
  const total = 1 << edges.length;
  for (let mask = 0; mask < total; mask++) {
    let bits = 0;
    for (let m = mask; m; m &= m - 1) bits++;
    if (bits !== n) continue;
    const parent = Array.from({ length: n + 1 }, (_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    let acyclic = true;
    let hub = 0;
    edges.forEach(([a, b], k) => {
      if (!((mask >> k) & 1) || !acyclic) return;
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) acyclic = false;
      else parent[ra] = rb;
      if (a === 0) hub++;
    });
    if (acyclic) counts[hub]++;
  }
  return counts;
}

export function binomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  let r = 1n;
  for (let i = 1; i <= k; i++) r = (r * BigInt(n - k + i)) / BigInt(i);
  return r;
}

/** [z^n w^m] wz / ((1 − z)² − wz) = C(n + m − 1, 2m − 1)   (eq. 41). */
export function fanHubDegreeCount(n: number, m: number): bigint {
  return m >= 1 && m <= n ? binomial(n + m - 1, 2 * m - 1) : 0n;
}

// ── §8.3 (GenFun) special-number enumerators ────────────────────────────────

/** T_{m,n} = Σ_{0≤k<n} C(k,m) / (n − k), by the literal nested sum (eq. 40). */
export function harmonicConvolutionLiteral(m: number, n: number): Q {
  let s = Q.ZERO;
  for (let k = 0; k < n; k++) s = s.add(Q.of(binomial(k, m)).div(Q.of(n - k)));
  return s;
}

/** The closed form C(n,m)(H_n − H_m)   (eq. 42). */
export function harmonicConvolutionClosed(m: number, n: number): Q {
  const H = (x: number) => {
    let h = Q.ZERO;
    for (let j = 1; j <= x; j++) h = h.add(Q.of(1, j));
    return h;
  };
  return Q.of(binomial(n, m)).mul(H(n).sub(H(m)));
}

/** Bell numbers from the coefficients of exp(e^z − 1), computed as an exact power series. */
export function bellFromEgf(nMax: number): bigint[] {
  // g = e^z − 1 ; f = exp(g) satisfies f' = g' f
  const g1: Q[] = Array.from({ length: nMax + 1 }, (_, k) => {
    let fact = 1n;
    for (let i = 2; i <= k; i++) fact *= BigInt(i);
    return Q.of(1n, fact); // coefficient of z^k in g' = e^z
  });
  const f: Q[] = [Q.ONE];
  for (let n = 0; n < nMax; n++) {
    let s = Q.ZERO;
    for (let k = 0; k <= n; k++) s = s.add(g1[k].mul(f[n - k]));
    f.push(s.div(Q.of(n + 1)));
  }
  return f.map((q, n) => {
    let fact = 1n;
    for (let i = 2; i <= n; i++) fact *= BigInt(i);
    const v = q.mul(Q.of(fact));
    if (!v.isInteger()) throw new Error('non-integer Bell coefficient');
    return v.n;
  });
}

/** Bell numbers from Stirling numbers of the second kind (an independent recurrence). */
export function bellFromStirling(nMax: number): bigint[] {
  const S: bigint[][] = [[1n]];
  for (let n = 1; n <= nMax; n++) {
    S.push(Array(n + 1).fill(0n));
    for (let k = 1; k <= n; k++) S[n][k] = BigInt(k) * (S[n - 1][k] ?? 0n) + (S[n - 1][k - 1] ?? 0n);
  }
  return S.map((row) => row.reduce((s, x) => s + x, 0n));
}
