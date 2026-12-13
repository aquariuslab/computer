// Authored by: @greebledmind
/**
 * The common field 𝕂 = ℚ(√2, √3, √5), computed exactly.
 *
 * Source: Computational Closure, Recursion, and Softspace §§3–4 and Generating
 * Functions and Softspace §3 (colony-scribe/papers). Every value here is an exact
 * rational (bigint numerator/denominator); nothing is rounded.
 *
 *   basis      e_j = √2^{u1} √3^{u2} √5^{u3},  j = u1 + 2 u2 + 4 u3
 *              (1, √2, √3, √6, √5, √10, √15, √30)
 *   product    e_u e_v = 2^{u1 v1} 3^{u2 v2} 5^{u3 v3} e_{u ⊕ v}      (eq. 3)
 *   Galois     σ_v(e_u) = (−1)^{u·v} e_u,  Gal(𝕂/ℚ) ≅ (ℤ/2)^3          (eq. 4)
 *   projection Π_j = 1/8 Σ_v (−1)^{j·v} σ_v,  C_j(x) = e_j^{-1} Π_j(x)  (eq. 8)
 *
 * Theorem 3.1 (simultaneous spectral representation) and Theorem 4.1 (field
 * multipliers and automorphisms generate M_8(ℚ)) are exposed as checkable
 * constructions, not as assertions.
 */

// ── exact rationals ─────────────────────────────────────────────────────────

function bigAbs(a: bigint): bigint {
  return a < 0n ? -a : a;
}

function gcd(a: bigint, b: bigint): bigint {
  a = bigAbs(a);
  b = bigAbs(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

export class Q {
  readonly n: bigint;
  readonly d: bigint;

  private constructor(n: bigint, d: bigint) {
    this.n = n;
    this.d = d;
  }

  static of(n: bigint | number, d: bigint | number = 1n): Q {
    let nn = BigInt(n);
    let dd = BigInt(d);
    if (dd === 0n) throw new RangeError('rational with zero denominator');
    if (dd < 0n) {
      nn = -nn;
      dd = -dd;
    }
    const g = gcd(nn, dd) || 1n;
    return new Q(nn / g, dd / g);
  }

  static readonly ZERO = Q.of(0);
  static readonly ONE = Q.of(1);

  add(o: Q): Q {
    return Q.of(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  sub(o: Q): Q {
    return Q.of(this.n * o.d - o.n * this.d, this.d * o.d);
  }
  mul(o: Q): Q {
    return Q.of(this.n * o.n, this.d * o.d);
  }
  div(o: Q): Q {
    if (o.n === 0n) throw new RangeError('division by zero');
    return Q.of(this.n * o.d, this.d * o.n);
  }
  neg(): Q {
    return new Q(-this.n, this.d);
  }
  isZero(): boolean {
    return this.n === 0n;
  }
  eq(o: Q): boolean {
    return this.n === o.n && this.d === o.d;
  }
  isInteger(): boolean {
    return this.d === 1n;
  }
  toString(): string {
    return this.d === 1n ? `${this.n}` : `${this.n}/${this.d}`;
  }
}

// ── the field ───────────────────────────────────────────────────────────────

export const K_PRIMES = [2n, 3n, 5n] as const;
export const K_BASIS_NAMES = ['1', '√2', '√3', '√6', '√5', '√10', '√15', '√30'] as const;

function popParity(x: number): number {
  x ^= x >> 2;
  x ^= x >> 1;
  return x & 1;
}

/** Weight w(u, v) of e_u e_v = w e_{u⊕v}: the product of primes on shared radicals. */
export function basisWeight(u: number, v: number): bigint {
  const both = u & v;
  let w = 1n;
  for (let b = 0; b < 3; b++) if ((both >> b) & 1) w *= K_PRIMES[b];
  return w;
}

/** e_j^2 ∈ ℚ: the product of the primes under the radical. */
export function basisSquare(j: number): bigint {
  return basisWeight(j, j);
}

/** The Galois character (−1)^{u·v}. */
export function character(u: number, v: number): 1 | -1 {
  return popParity(u & v) ? -1 : 1;
}

export class K {
  readonly c: readonly Q[];

  constructor(c: readonly Q[]) {
    if (c.length !== 8) throw new RangeError('an element of 𝕂 has eight rational coordinates');
    this.c = c;
  }

  static zero(): K {
    return new K(Array(8).fill(Q.ZERO));
  }
  static rational(q: Q | number | bigint): K {
    const c = Array<Q>(8).fill(Q.ZERO);
    c[0] = q instanceof Q ? q : Q.of(q);
    return new K(c);
  }
  static basis(j: number, coeff: Q = Q.ONE): K {
    const c = Array<Q>(8).fill(Q.ZERO);
    c[j] = coeff;
    return new K(c);
  }
  static fromInts(xs: readonly (number | bigint)[]): K {
    return new K(xs.map((x) => Q.of(x)));
  }

  add(o: K): K {
    return new K(this.c.map((q, j) => q.add(o.c[j])));
  }
  sub(o: K): K {
    return new K(this.c.map((q, j) => q.sub(o.c[j])));
  }
  neg(): K {
    return new K(this.c.map((q) => q.neg()));
  }
  scale(q: Q): K {
    return new K(this.c.map((x) => x.mul(q)));
  }

  /** Field product: the weighted XOR convolution of eq. 3. */
  mul(o: K): K {
    const out: Q[] = Array(8).fill(Q.ZERO);
    for (let u = 0; u < 8; u++) {
      if (this.c[u].isZero()) continue;
      for (let v = 0; v < 8; v++) {
        if (o.c[v].isZero()) continue;
        out[u ^ v] = out[u ^ v].add(this.c[u].mul(o.c[v]).mul(Q.of(basisWeight(u, v))));
      }
    }
    return new K(out);
  }

  /** σ_v: negate the coordinates whose radical address meets v an odd number of times. */
  sigma(v: number): K {
    return new K(this.c.map((q, u) => (character(u, v) === 1 ? q : q.neg())));
  }

  /** N(x) = Π_v σ_v(x) ∈ ℚ. */
  norm(): Q {
    let p: K = K.rational(1);
    for (let v = 0; v < 8; v++) p = p.mul(this.sigma(v));
    if (!p.isRational()) throw new Error('norm left ℚ: field arithmetic is inconsistent');
    return p.c[0];
  }

  inv(): K {
    if (this.isZero()) throw new RangeError('zero has no inverse');
    let p: K = K.rational(1);
    for (let v = 1; v < 8; v++) p = p.mul(this.sigma(v));
    return p.scale(Q.ONE.div(this.norm()));
  }

  div(o: K): K {
    return this.mul(o.inv());
  }

  isZero(): boolean {
    return this.c.every((q) => q.isZero());
  }
  isRational(): boolean {
    return this.c.every((q, j) => j === 0 || q.isZero());
  }
  eq(o: K): boolean {
    return this.c.every((q, j) => q.eq(o.c[j]));
  }
  toString(): string {
    const parts = this.c.flatMap((q, j) => (q.isZero() ? [] : [`${q}${j ? K_BASIS_NAMES[j] : ''}`]));
    return parts.length ? parts.join(' + ') : '0';
  }
}

/** Tr_{𝕂/ℚ}(x) = Σ_v σ_v(x), computed as a sum of conjugates and checked rational. */
export function trace(x: K): Q {
  let s = K.zero();
  for (let v = 0; v < 8; v++) s = s.add(x.sigma(v));
  if (!s.isRational()) throw new Error('trace left ℚ');
  return s.c[0];
}

/** Π_j(x) = 1/8 Σ_v (−1)^{j·v} σ_v(x)   (eq. 8). */
export function project(x: K, j: number): K {
  let s = K.zero();
  for (let v = 0; v < 8; v++) {
    const t = x.sigma(v);
    s = character(j, v) === 1 ? s.add(t) : s.sub(t);
  }
  return s.scale(Q.of(1, 8));
}

/** C_j(x) = 1/8 Tr(x / e_j): the j-th rational coordinate, read through the Galois group. */
export function coordinate(x: K, j: number): Q {
  return trace(x.div(K.basis(j))).mul(Q.of(1, 8));
}

/** E_8: a byte as the field element Σ b_j e_j (eq. 13). */
export function encodeByte(b: number): K {
  if (!Number.isInteger(b) || b < 0 || b > 255) throw new RangeError('byte out of range');
  return new K(Array.from({ length: 8 }, (_, j) => Q.of((b >> j) & 1)));
}

/** Inverse of E_8, read through C_j; rejects any element outside the Boolean subset B_8. */
export function decodeByte(x: K): number {
  let b = 0;
  for (let j = 0; j < 8; j++) {
    const q = coordinate(x, j);
    if (!(q.isZero() || q.eq(Q.ONE))) throw new RangeError(`coordinate ${j} = ${q} is not a bit`);
    if (!q.isZero()) b |= 1 << j;
  }
  return b;
}

// ── matrices over ℚ and 𝕂 ───────────────────────────────────────────────────

export type QMat = Q[][];
export type KMat = K[][];

export function qIdentity(n: number): QMat {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? Q.ONE : Q.ZERO)));
}

export function qMatMul(a: QMat, b: QMat): QMat {
  const n = a.length;
  const m = b[0].length;
  const k = b.length;
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: m }, (_, j) => {
      let s = Q.ZERO;
      for (let t = 0; t < k; t++) if (!a[i][t].isZero() && !b[t][j].isZero()) s = s.add(a[i][t].mul(b[t][j]));
      return s;
    }),
  );
}

export function qMatEq(a: QMat, b: QMat): boolean {
  return a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((q, j) => q.eq(b[i][j])));
}

export function kMatMul(a: KMat, b: KMat): KMat {
  const n = a.length;
  const m = b[0].length;
  const k = b.length;
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: m }, (_, j) => {
      let s = K.zero();
      for (let t = 0; t < k; t++) if (!a[i][t].isZero() && !b[t][j].isZero()) s = s.add(a[i][t].mul(b[t][j]));
      return s;
    }),
  );
}

/** The matrix of a ℚ-linear map 𝕂 → 𝕂 in the rational basis (column u = image of e_u). */
export function linearMapMatrix(f: (x: K) => K): QMat {
  const cols = Array.from({ length: 8 }, (_, u) => f(K.basis(u)).c);
  return Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, u) => cols[u][i]));
}

/** M_a: regular multiplication x ↦ a x. */
export function regularMatrix(a: K): QMat {
  return linearMapMatrix((x) => a.mul(x));
}

/** Apply a rational 8×8 matrix to the coordinates of x. */
export function applyQMat(m: QMat, x: K): K {
  return new K(m.map((row) => row.reduce((s, q, u) => s.add(q.mul(x.c[u])), Q.ZERO)));
}

/**
 * Theorem 3.1: with T = H D_e and T^{-1} = 1/8 D_e^{-1} H,
 *   T M_a T^{-1} = diag(σ_v(a))_v
 * for every a ∈ 𝕂. Returns the conjugated matrix so callers can check it.
 */
export function spectralConjugate(a: K): KMat {
  const T: KMat = Array.from({ length: 8 }, (_, v) =>
    Array.from({ length: 8 }, (_, u) => (character(u, v) === 1 ? K.basis(u) : K.basis(u).neg())),
  );
  const Tinv: KMat = Array.from({ length: 8 }, (_, u) =>
    Array.from({ length: 8 }, (_, v) => {
      const e = K.basis(u).inv().scale(Q.of(1, 8));
      return character(u, v) === 1 ? e : e.neg();
    }),
  );
  const Ma: KMat = regularMatrix(a).map((row) => row.map((q) => K.rational(q)));
  return kMatMul(kMatMul(T, Ma), Tinv);
}

export function isSpectralDiagonal(a: K, m: KMat): boolean {
  return m.every((row, v) => row.every((x, w) => (v === w ? x.eq(a.sigma(v)) : x.isZero())));
}

/**
 * Theorem 4.1: L_ij = M_{e_i / e_j} Π_j sends x = Σ q_k e_k to q_j e_i, so the 64
 * maps are the matrix units of M_8(ℚ). The map is built only from a field
 * multiplier and Galois automorphisms; its matrix is then read off.
 */
export function matrixUnit(i: number, j: number): QMat {
  const m = K.basis(i).div(K.basis(j));
  return linearMapMatrix((x) => m.mul(project(x, j)));
}

/** Realize an arbitrary A ∈ M_8(ℚ) as Σ a_ij L_ij. */
export function realizeMatrix(a: QMat): QMat {
  let out: QMat = Array.from({ length: 8 }, () => Array(8).fill(Q.ZERO));
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      if (a[i][j].isZero()) continue;
      const L = matrixUnit(i, j);
      out = out.map((row, r) => row.map((q, s) => q.add(a[i][j].mul(L[r][s]))));
    }
  return out;
}

/** Reversible shear S_ij(a) = I + a L_ij (i ≠ j), inverse I − a L_ij   (eq. 12). */
export function shear(i: number, j: number, a: Q): { forward: (x: K) => K; inverse: (x: K) => K } {
  if (i === j) throw new RangeError('a shear needs distinct coordinates');
  const L = matrixUnit(i, j);
  return {
    forward: (x) => x.add(applyQMat(L, x).scale(a)),
    inverse: (x) => x.sub(applyQMat(L, x).scale(a)),
  };
}

// ── stream packing (Generating Functions and Softspace, Theorem 3.1) ────────

export interface PackedStream {
  /** Number of original coefficients; trailing zeros are not inferred. */
  readonly length: number;
  /** Coefficient n is Σ_j g_{8n+j} e_j   (eq. 8). */
  readonly coeffs: readonly K[];
}

export function packStream(g: readonly (Q | number)[]): PackedStream {
  const coeffs: K[] = [];
  for (let n = 0; 8 * n < g.length; n++) {
    coeffs.push(
      new K(
        Array.from({ length: 8 }, (_, j) => {
          const v = g[8 * n + j];
          return v === undefined ? Q.ZERO : v instanceof Q ? v : Q.of(v);
        }),
      ),
    );
  }
  return { length: g.length, coeffs };
}

/** D(H)(z) = Σ_j z^j C_j(H(z^8)), with C_j read through the trace   (eq. 9). */
export function unpackStream(p: PackedStream): Q[] {
  const out: Q[] = [];
  for (let n = 0; n < p.coeffs.length; n++)
    for (let j = 0; j < 8 && 8 * n + j < p.length; j++) out.push(coordinate(p.coeffs[n], j));
  for (let i = p.length; i < 8 * p.coeffs.length; i++) {
    const x = p.coeffs[i >> 3];
    if (!coordinate(x, i & 7).isZero()) throw new RangeError('nonzero coefficient past the declared length');
  }
  return out;
}
