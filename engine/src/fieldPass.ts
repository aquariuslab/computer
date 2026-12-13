// Authored by: @greebledmind
/**
 * The word-shape form of the pass (src/affinePass.ts): the search for the shortest word over
 * 𝕂 = ℚ(√2, √3, φ), Ars Hermetica §§63–66, with every word shape as one element.
 *
 * A shape is a word with its translation operands left open: a sequence of T (a translation by a
 * rational not yet chosen) and dilations by the permitted generators and their inverses. The
 * shape realizes a pair of pieces (a piece of P, a piece of Q) when
 *
 *     A·x₀ + Σ t_j·ρ_j   meets the piece of Q        (t_j ∈ ℚ, x₀ in the piece of P)
 *
 * where ρ_j is the product of the dilations after translation j and A is the product of them all.
 *
 * The form of the element comes from the field. Every dilation product is one monomial
 * 2^x·3^y·√2^d·√3^e·φ^c, and φ^c = F(c−1) + F(c)·φ. In the basis (1, a, b, ab, c, ac, bc, abc)
 * such a monomial has two coordinates that are not zero: k and k + 4, where k = (d mod 2) + 2·(e mod 2)
 * is its plane, and they are in the ratio F(c−1) : F(c). The rational factor does not matter,
 * because t_j is free. So the system splits into four planes, and in each plane the translations
 * span nothing, one line (one exponent c) or the whole plane. A free coordinate i of the start is
 * one more monomial: plane kA xor (i mod 4), exponent cA + (i div 4).
 *
 * The decision of an element is then at most one equation in each plane, between 32-bit
 * rationals of the statement, powers of 2 and 3, and Fibonacci numbers:
 *     the plane is spanned:        no equation;
 *     nothing is spanned:          D = 0 on each coordinate that Q fixes;
 *     one line (F(c′−1), F(c′)):   D₀·F(c′) − D₁·F(c′−1) = 0 when Q fixes both coordinates;
 *                                  D₀ = 0 (or D₁ = 0) when Q fixes one and the line is zero there;
 * with D = (the piece of Q) − A·(the base of the piece of P) on the plane.
 *
 *   - width: every shape is one element; the lengths of a search are cases of one pass;
 *   - depth: an element does not solve a linear system; it finds its shape from its place (the
 *     counts of the shapes by length are a table), walks it once, and asks its equations;
 *   - exact inside 32-bit words: an equation is asked in residues modulo 19 primes below 2¹⁶, so
 *     every product fits one word. The numerator of an equation is an integer of absolute value
 *     at most `fieldHeightBound()`, and any 19 of the moduli have a larger product: a zero in all
 *     the residues is a zero. One residue that is not zero settles "no solution" at once, so
 *     most elements ask one modulus.
 *
 * The domain: words of at most 32 letters, at most 16 pairs of pieces, numerators and denominators
 * of at most 31 bits. A modulus that divides a denominator of the case is not used; a case that
 * is left with fewer than 19 of the 32 moduli gets no decision, and its answer says so.
 *
 * The host's exact solver (`solveWordShape` in src/intention.ts) and the RV32 kernel (mode 9) are
 * the cross-checks; they decide the same shapes by Gauss elimination over ℚ.
 */

/** A rational of the statement, in lowest terms with d > 0 (kField's Q is one). */
export interface FieldRational { readonly n: bigint; readonly d: bigint }

/** A piece of P: the base in the basis (1, a, b, ab, c, ac, bc, abc), and the coordinates that are free (bit i). */
export interface FieldStart { readonly base: readonly FieldRational[]; readonly free: number }
/** A piece of Q: the coordinates that are fixed (bit i) and their values. */
export interface FieldEnd { readonly rows: number; readonly values: readonly FieldRational[] }

/** A case: the shapes `first` … `first + count − 1` of one length, for one intention. */
export interface FieldCase {
  /** The permitted generators, in the order of the intention: 0 √2, 1 √3, 2 φ, 3 4/3, 4 3/2. */
  readonly generators: readonly number[];
  readonly starts: readonly FieldStart[];
  readonly ends: readonly FieldEnd[];
  readonly length: number;
  /** The place of the first shape among the shapes of the length. */
  readonly first: number;
  readonly count: number;
  /** One answer word and one word of the walk for each element (the tests read them). */
  readonly detail?: boolean;
  /** Claims of the host about single shapes. The pass says whether each holds. A claim is no element. */
  readonly claims?: readonly { readonly index: number; readonly solvable: boolean }[];
}

export interface FieldRequest {
  readonly field: true;
  readonly cases: readonly FieldCase[];
}

export interface FieldAnswer {
  /** `outside`: fewer than 19 moduli are left for the denominators of the case; nothing is decided. */
  readonly kind: 'decided' | 'outside';
  readonly elements: number;
  /** How many of the elements have a rational solution. */
  readonly solvable: number;
  /** The place, in its length, of the first shape with a solution; and its pair (piece of P, piece of Q). */
  readonly first: number | null;
  readonly pair: readonly [number, number] | null;
  /** How many shapes the length has (0xffffffff: more than a word counts). */
  readonly total: number;
  readonly claimsHold?: readonly boolean[];
  /** With `detail`: two words an element; bit 0 of the first is set for a solution, and the pair is above bit 8. */
  readonly detail?: Uint32Array;
}

export const FIELD_PASS_MAX_LENGTH = 32;
export const FIELD_PASS_MAX_PAIRS = 16;
/** How many moduli decide an equation. */
export const FIELD_MODULI_USED = 19;
/** The 32 largest primes below 2¹⁶. */
export const FIELD_MODULI: readonly number[] = (() => {
  const out: number[] = [];
  for (let p = 65535; out.length < 32; p -= 2) {
    let prime = true;
    for (let d = 3; d * d <= p; d += 2) if (p % d === 0) { prime = false; break; }
    if (prime) out.push(p);
  }
  return out;
})();

/**
 * The largest absolute value of the numerator of an equation of the form, over the whole domain:
 * 2·F₃₃·N⁴·S·(1 + 2·F₃₃) with N = 2³¹ (a numerator or a denominator of the statement) and
 * S = 2⁶⁵·3³³ (the rational factor of a product of 32 dilations, with the factor of a plane).
 */
export function fieldHeightBound(): bigint {
  const F33 = 3524578n;
  return 2n * F33 * (2n ** 31n) ** 4n * 2n ** 65n * 3n ** 33n * (1n + 2n * F33);
}

const NONE = 0xffffffff;
const STATES = 12;          // the start, after T, after each of 5 dilations and their inverses
const REMS = 33;            // 0 … 32 letters to come
const COUNT_WORDS = STATES * REMS;
const POW2_AT = 1;          // 2^x for x = −64 … 65
const POW3_AT = 131;        // 3^y for y = −32 … 33
const FIB_AT = 197;         // F(n) for n = −33 … 34
const MODULUS_WORDS = 265;
const FIELD_WORDS = 6;      // kind, elements, solvable, first, pair, total; then the claims and the detail
/** √2, √3, φ, 4/3, 3/2 as half-exponents of 2 and 3 and the exponent of φ. */
const D2 = [1, 0, 0, 4, -2];
const D3 = [0, 1, 0, -2, 2];
const DC = [0, 0, 1, 0, 0];

function powmod(b: number, e: number, p: number): number {
  let r = 1;
  let s = b % p;
  for (; e > 0; e = Math.floor(e / 2)) {
    if (e % 2 === 1) r = (r * s) % p;
    s = (s * s) % p;
  }
  return r;
}

let moduliTable: Uint32Array | null = null;
/** For each modulus: p, then 2^x, 3^y and F(n) modulo p. */
export function fieldModuliTable(): Uint32Array {
  if (moduliTable) return moduliTable;
  const t = new Uint32Array(FIELD_MODULI.length * MODULUS_WORDS);
  FIELD_MODULI.forEach((p, i) => {
    const m = i * MODULUS_WORDS;
    t[m] = p;
    let v = powmod((p + 1) / 2, 64, p);
    for (let k = 0; k < 130; k++) { t[m + POW2_AT + k] = v; v = (v * 2) % p; }
    v = powmod(powmod(3, p - 2, p), 32, p);
    for (let k = 0; k < 66; k++) { t[m + POW3_AT + k] = v; v = (v * 3) % p; }
    // F(−33) = F(33) and F(−32) = −F(32); then F(n + 1) = F(n) + F(n − 1)
    let a = 3524578 % p;
    let b = (p - (2178309 % p)) % p;
    for (let k = 0; k < 68; k++) { t[m + FIB_AT + k] = a; const n = (a + b) % p; a = b; b = n; }
  });
  return (moduliTable = t);
}

const countTables = new Map<number, Uint32Array>();
/**
 * How many shapes there are: entry [state·33 + n] is the number of ways to go on for n letters
 * after `state` (0: the start; 1: after T; 2 + 2g + i: after generator g, inverse when i = 1).
 * No two translations are adjacent; a run of dilations has its generators in order, and a
 * generator is not beside its own inverse. A count above one word is 0xffffffff.
 */
export function fieldShapeCounts(generators: number): Uint32Array {
  const hit = countTables.get(generators);
  if (hit) return hit;
  const c = new Uint32Array(COUNT_WORDS);
  for (let s = 0; s < STATES; s++) c[s * REMS] = 1;
  for (let r = 1; r < REMS; r++) {
    for (let s = 0; s < 2 + 2 * generators; s++) {
      let sum = 0;
      if (s !== 1) sum += c[REMS + r - 1];
      for (let code = s >= 2 ? (s - 2) & ~1 : 0; code < 2 * generators; code++) {
        if (s >= 2 && code >> 1 === (s - 2) >> 1 && code !== s - 2) continue;
        sum += c[(2 + code) * REMS + r - 1];
      }
      c[s * REMS + r] = Math.min(sum, NONE);
    }
  }
  countTables.set(generators, c);
  return c;
}

/** The number of shapes of a length (0xffffffff: more than a word counts). */
export const fieldShapeTotal = (counts: Uint32Array, length: number): number => (length < REMS ? counts[length] : NONE);

/** The shape at a place of its length: −1 for T, 2g + i for generator g (inverse when i = 1). Null when the length has no such place. */
export function fieldShapeAt(counts: Uint32Array, generators: number, length: number, index: number): number[] | null {
  const letters = new Int32Array(FIELD_PASS_MAX_LENGTH);
  return unrank(counts, generators, length, index, letters) ? Array.from(letters.subarray(0, length)) : null;
}

function unrank(counts: Uint32Array, G: number, length: number, index: number, letters: Int32Array): boolean {
  let idx = index;
  let state = 0;
  for (let pos = 0; pos < length; pos++) {
    const rem = length - pos - 1;
    let chosen = -2;
    if (state !== 1) {
      const n = counts[REMS + rem];
      if (idx < n) chosen = -1;
      else idx -= n;
    }
    if (chosen === -2) {
      const prev = state >= 2 ? state - 2 : 0;
      for (let code = state >= 2 ? prev & ~1 : 0; code < 2 * G; code++) {
        if (state >= 2 && code >> 1 === prev >> 1 && code !== prev) continue;
        const n = counts[(2 + code) * REMS + rem];
        if (idx < n) { chosen = code; break; }
        idx -= n;
      }
    }
    if (chosen === -2) return false;
    letters[pos] = chosen;
    state = chosen < 0 ? 1 : 2 + chosen;
  }
  return idx === 0;
}

const MAX31 = 2147483647n;
const rationals = (c: FieldCase): FieldRational[] => [...c.starts.flatMap((s) => [...s.base]), ...c.ends.flatMap((e) => [...e.values])];

/** Why a case is outside the domain of the form, or null. */
export function fieldCaseOutsideDomain(c: FieldCase): string | null {
  const whole = (v: number) => Number.isInteger(v) && v >= 0 && v <= NONE;
  const G = c.generators.length;
  if (G > 5 || c.generators.some((g) => !Number.isInteger(g) || g < 0 || g > 4) || new Set(c.generators).size !== G) return 'the generators are not different ones of the five';
  if (!Number.isInteger(c.length) || c.length < 0 || c.length > FIELD_PASS_MAX_LENGTH) return `a word of length ${c.length} is outside 0 … ${FIELD_PASS_MAX_LENGTH}`;
  const pairs = c.starts.length * c.ends.length;
  if (pairs < 1) return 'P or Q has no piece';
  if (pairs > FIELD_PASS_MAX_PAIRS) return `${pairs} pairs of pieces are more than ${FIELD_PASS_MAX_PAIRS}`;
  if (c.starts.some((s) => s.base.length !== 8 || !whole(s.free) || s.free > 255) || c.ends.some((e) => e.values.length !== 8 || !whole(e.rows) || e.rows > 255)) return 'a piece does not have eight coordinates';
  if (rationals(c).some((q) => q.d < 1n || q.d > MAX31 || q.n > MAX31 || q.n < -MAX31)) return 'a numerator or a denominator is outside a 32-bit word';
  const total = fieldShapeTotal(fieldShapeCounts(G), c.length);
  if (!whole(c.first) || !whole(c.count) || c.count < 1 || c.first + c.count > total) return `the length ${c.length} has ${total === NONE ? 'more than 4294967294' : total} shapes, and the case asks ${c.count} from place ${c.first}`;
  if (c.claims?.some((k) => !whole(k.index) || k.index < c.first || k.index >= c.first + c.count)) return 'a claim is about a shape that is not an element of the case';
  return null;
}

/**
 * The case as the pass reads it: the number of generators and the generators; the length, the
 * first place, the number of shapes, the detail bit; the pieces of P (counted; a mask of the free
 * coordinates and eight rationals each), the pieces of Q (counted; a mask of the fixed
 * coordinates and eight rationals each); the claims (counted; a place and 0 or 1 each).
 */
export function fieldCaseWords(c: FieldCase): number[] {
  const rat = (q: FieldRational) => [Number(BigInt.asUintN(32, q.n)), Number(q.d)];
  const claims = c.claims ?? [];
  return [
    c.generators.length, ...c.generators, c.length, c.first, c.count, c.detail ? 1 : 0,
    c.starts.length, ...c.starts.flatMap((s) => [s.free, ...s.base.flatMap(rat)]),
    c.ends.length, ...c.ends.flatMap((e) => [e.rows, ...e.values.flatMap(rat)]),
    claims.length, ...claims.flatMap((k) => [k.index, k.solvable ? 1 : 0]),
  ];
}

/** The moduli of a case (the first 19 that divide none of its denominators) and its residues: for each modulus, eight for each piece. Null when fewer than 19 are left. */
function residues(c: FieldCase): { moduli: number[]; res: Uint32Array } | null {
  const all = rationals(c);
  const moduli: number[] = [];
  for (let i = 0; i < FIELD_MODULI.length && moduli.length < FIELD_MODULI_USED; i++) {
    const p = BigInt(FIELD_MODULI[i]);
    if (all.every((q) => q.d % p !== 0n)) moduli.push(i);
  }
  if (moduli.length < FIELD_MODULI_USED) return null;
  const res = new Uint32Array(FIELD_MODULI_USED * all.length);
  moduli.forEach((mi, k) => {
    const p = FIELD_MODULI[mi];
    const P = BigInt(p);
    all.forEach((q, j) => {
      const n = Number(((q.n % P) + P) % P);
      res[k * all.length + j] = (n * powmod(Number(q.d % P), p - 2, p)) % p;
    });
  });
  return { moduli, res };
}

/** The elements of one case, as FIELD_PASS_METAL computes them: two words each. `ok` is false when the case has too few moduli. */
export function referenceFieldCase(c: FieldCase): { ok: boolean; out: Uint32Array } {
  const out = new Uint32Array(2 * c.count);
  const setup = residues(c);
  if (!setup) return { ok: false, out };
  const { moduli, res } = setup;
  const G = c.generators.length;
  const S = c.starts.length;
  const E = c.ends.length;
  const per = (S + E) * 8;
  const counts = fieldShapeCounts(G);
  const M = fieldModuliTable();
  const letters = new Int32Array(FIELD_PASS_MAX_LENGTH);
  const st = new Int32Array(4);
  const ce = new Int32Array(4);
  const st2 = new Int32Array(4);
  const ce2 = new Int32Array(4);
  const gens = c.generators;
  const len = c.length;
  for (let x = 0; x < c.count; x++) {
    if (!unrank(counts, G, len, c.first + x, letters)) continue;
    let e2 = 0, e3 = 0, ec = 0;
    st.fill(0);
    ce.fill(0);
    for (let i = len - 1; i >= 0; i--) {
      const L = letters[i];
      if (L < 0) {
        const k = (e2 & 1) | ((e3 & 1) << 1);
        if (st[k] === 0) { st[k] = 1; ce[k] = ec; } else if (st[k] === 1 && ce[k] !== ec) st[k] = 2;
      } else {
        const g = gens[L >> 1];
        const sg = L & 1 ? -1 : 1;
        e2 += sg * D2[g]; e3 += sg * D3[g]; ec += sg * DC[g];
      }
    }
    const kA = (e2 & 1) | ((e3 & 1) << 1);
    const X = (e2 - (e2 & 1)) / 2;
    const Y = (e3 - (e3 & 1)) / 2;
    let found = NONE;
    for (let s = 0; s < S && found === NONE; s++) {
      st2.set(st);
      ce2.set(ce);
      const free = c.starts[s].free;
      for (let i = 0; i < 8; i++) {
        if (!((free >> i) & 1)) continue;
        const k = kA ^ (i & 3);
        const cc = ec + (i >> 2);
        if (st2[k] === 0) { st2[k] = 1; ce2[k] = cc; } else if (st2[k] === 1 && ce2[k] !== cc) st2[k] = 2;
      }
      for (let e = 0; e < E && found === NONE; e++) {
        const rows = c.ends[e].rows;
        let ok = true;
        for (let q = 0; q < FIELD_MODULI_USED && ok; q++) {
          const m = moduli[q] * MODULUS_WORDS;
          const p = M[m];
          const bs = q * per + s * 8;
          const tv = q * per + (S + e) * 8;
          const fa = M[m + FIB_AT + 33 + ec - 1], fb = M[m + FIB_AT + 33 + ec], fc = M[m + FIB_AT + 33 + ec + 1];
          for (let k = 0; k < 4 && ok; k++) {
            if (st2[k] === 2) continue;
            const r0 = (rows >> k) & 1, r1 = (rows >> (k + 4)) & 1;
            if (!r0 && !r1) continue;
            if (st2[k] === 1 && !(r0 && r1) && ((r0 && ce2[k] !== 1) || (r1 && ce2[k] !== 0))) continue;
            const j = k ^ kA;
            const u = res[bs + j], v = res[bs + j + 4];
            const sc = (M[m + POW2_AT + 64 + X + (j & kA & 1)] * M[m + POW3_AT + 32 + Y + ((j & kA) >> 1)]) % p;
            const d0 = (res[tv + k] + p - ((sc * ((((u * fa) % p) + ((v * fb) % p)) % p)) % p)) % p;
            const d1 = (res[tv + k + 4] + p - ((sc * ((((u * fb) % p) + ((v * fc) % p)) % p)) % p)) % p;
            if (st2[k] === 1 && r0 && r1) {
              const g0 = M[m + FIB_AT + 33 + ce2[k] - 1], g1 = M[m + FIB_AT + 33 + ce2[k]];
              if ((((d0 * g1) % p) + p - ((d1 * g0) % p)) % p !== 0) ok = false;
            } else if ((r0 && d0 !== 0) || (r1 && d1 !== 0)) ok = false;
          }
        }
        if (ok) found = s * E + e;
      }
    }
    out[2 * x] = found === NONE ? 0 : (1 | (found << 8)) >>> 0;
    out[2 * x + 1] = ((e2 + 128) | ((e3 + 64) << 9) | ((ec + 32) << 17) | ((st[0] | (st[1] << 2) | (st[2] << 4) | (st[3] << 6)) << 24)) >>> 0;
  }
  return { ok: true, out };
}

/** The answer of one case as the pass writes it: six words, the claims, and the elements when `detail` is set. */
export function fieldRecord(c: FieldCase, ok: boolean, out: Uint32Array): number[] {
  let solvable = 0, first = NONE, pair = NONE;
  for (let x = 0; x < c.count; x++) {
    if (!(out[2 * x] & 1)) continue;
    if (first === NONE) { first = c.first + x; pair = out[2 * x] >>> 8; }
    solvable++;
  }
  const rec = [ok ? 1 : 0, c.count, solvable, first, pair, fieldShapeTotal(fieldShapeCounts(c.generators.length), c.length)];
  for (const k of c.claims ?? []) rec.push(ok && ((out[2 * (k.index - c.first)] & 1) === 1) === k.solvable ? 1 : 0);
  if (c.detail) for (const v of out) rec.push(v);
  return rec;
}

/** Read the answer of one case from the words of the payload at `at`. Null when the words are not an answer of the case. */
export function readFieldAnswer(c: FieldCase, words: Uint32Array, at: number): { answer: FieldAnswer; next: number } | null {
  const claims = c.claims?.length ?? 0;
  const detail = c.detail ? 2 * c.count : 0;
  if (at + FIELD_WORDS + claims + detail > words.length) return null;
  const [kind, elements, solvable, first, pair, total] = words.subarray(at, at + FIELD_WORDS);
  if (elements !== c.count || kind > 1 || (first === NONE) !== (solvable === 0)) return null;
  const E = c.ends.length;
  const answer: FieldAnswer = {
    kind: kind === 1 ? 'decided' : 'outside', elements, solvable,
    first: first === NONE ? null : first,
    pair: first === NONE ? null : [Math.floor(pair / E), pair % E],
    total,
    ...(c.claims ? { claimsHold: Array.from(words.subarray(at + FIELD_WORDS, at + FIELD_WORDS + claims), (v) => v === 1) } : {}),
    ...(c.detail ? { detail: words.slice(at + FIELD_WORDS + claims, at + FIELD_WORDS + claims + detail) } : {}),
  };
  return { answer, next: at + FIELD_WORDS + claims + detail };
}

/** The element of the form. It follows the kernels of AFFINE_PASS_METAL in one library. */
export const FIELD_PASS_METAL = String.raw`
/* The word-shape form: one element is one word shape of one intention (src/fieldPass.ts).
 * Every residue is below 2^16, so every product fits one word. */
kernel void field_shapes(const device uint *cases [[buffer(0)]],    /* 16 words a case */
                         const device uint *elems [[buffer(1)]],    /* (case, place − first) */
                         const device uint *counts [[buffer(2)]],   /* 12 × 33 words a case */
                         const device uint *data [[buffer(3)]],     /* the moduli, the masks and the residues of a case */
                         const device uint *moduli [[buffer(4)]],   /* 265 words a modulus: p, 2^x, 3^y, F(n) */
                         device uint *out [[buffer(5)]],            /* two words an element */
                         constant uint &count [[buffer(6)]],
                         uint gid [[thread_position_in_grid]]) {
  if (gid >= count) return;
  const device uint *c = cases + 16u * elems[2u * gid];
  const uint G = c[0], len = c[6], S = c[8], E = c[9], cntAt = c[10], dataAt = c[11];
  uint idx = c[7] + elems[2u * gid + 1u];
  out[2u * gid] = 0u;
  out[2u * gid + 1u] = 0u;
  if (c[12] == 0u) return;

  /* the shape from its place */
  int letters[32];
  uint state = 0u;
  for (uint pos = 0u; pos < len; pos++) {
    const uint rem = len - pos - 1u;
    int chosen = -2;
    if (state != 1u) {
      const uint n = counts[cntAt + 33u + rem];
      if (idx < n) chosen = -1; else idx -= n;
    }
    if (chosen == -2) {
      const uint prev = state >= 2u ? state - 2u : 0u;
      for (uint code = state >= 2u ? (prev & ~1u) : 0u; code < 2u * G; code++) {
        if (state >= 2u && (code >> 1) == (prev >> 1) && code != prev) continue;
        const uint n = counts[cntAt + (2u + code) * 33u + rem];
        if (idx < n) { chosen = (int)code; break; }
        idx -= n;
      }
    }
    if (chosen == -2) return;
    letters[pos] = chosen;
    state = chosen < 0 ? 1u : 2u + (uint)chosen;
  }
  if (idx != 0u) return;

  /* one walk from the end: the monomial after each translation, and the monomial of the word */
  const int D2[5] = {1, 0, 0, 4, -2};
  const int D3[5] = {0, 1, 0, -2, 2};
  const int DC[5] = {0, 0, 1, 0, 0};
  int e2 = 0, e3 = 0, ec = 0;
  int st[4] = {0, 0, 0, 0};
  int ce[4] = {0, 0, 0, 0};
  for (int i = (int)len - 1; i >= 0; i--) {
    const int L = letters[i];
    if (L < 0) {
      const int k = (e2 & 1) | ((e3 & 1) << 1);
      if (st[k] == 0) { st[k] = 1; ce[k] = ec; } else if (st[k] == 1 && ce[k] != ec) st[k] = 2;
    } else {
      const uint g = c[1 + (L >> 1)];
      const int sg = (L & 1) ? -1 : 1;
      e2 += sg * D2[g]; e3 += sg * D3[g]; ec += sg * DC[g];
    }
  }
  const int kA = (e2 & 1) | ((e3 & 1) << 1);
  const int X = (e2 - (e2 & 1)) / 2;
  const int Y = (e3 - (e3 & 1)) / 2;

  uint found = 0xffffffffu;
  const uint mAt = dataAt + 19u;
  const uint rAt = mAt + S + E;
  const uint per = (S + E) * 8u;
  for (uint s = 0u; s < S && found == 0xffffffffu; s++) {
    int st2[4] = {st[0], st[1], st[2], st[3]};
    int ce2[4] = {ce[0], ce[1], ce[2], ce[3]};
    const uint fm = data[mAt + s];
    for (int i = 0; i < 8; i++) {
      if (((fm >> (uint)i) & 1u) == 0u) continue;
      const int k = kA ^ (i & 3);
      const int cc = ec + (i >> 2);
      if (st2[k] == 0) { st2[k] = 1; ce2[k] = cc; } else if (st2[k] == 1 && ce2[k] != cc) st2[k] = 2;
    }
    for (uint e = 0u; e < E && found == 0xffffffffu; e++) {
      const uint rows = data[mAt + S + e];
      bool ok = true;
      for (uint q = 0u; q < 19u && ok; q++) {
        const device uint *M = moduli + 265u * data[dataAt + q];
        const uint p = M[0];
        const device uint *bs = data + rAt + q * per + s * 8u;
        const device uint *tv = data + rAt + q * per + (S + e) * 8u;
        const uint fa = M[197 + 33 + ec - 1], fb = M[197 + 33 + ec], fc = M[197 + 33 + ec + 1];
        for (int k = 0; k < 4 && ok; k++) {
          if (st2[k] == 2) continue;
          const bool r0 = ((rows >> (uint)k) & 1u) != 0u, r1 = ((rows >> (uint)(k + 4)) & 1u) != 0u;
          if (!r0 && !r1) continue;
          if (st2[k] == 1 && !(r0 && r1) && ((r0 && ce2[k] != 1) || (r1 && ce2[k] != 0))) continue;
          const int j = k ^ kA;
          const uint u = bs[j], v = bs[j + 4];
          const uint sc = (M[1 + 64 + X + (j & kA & 1)] * M[131 + 32 + Y + ((j & kA) >> 1)]) % p;
          const uint d0 = (tv[k] + p - (sc * ((u * fa % p + v * fb % p) % p)) % p) % p;
          const uint d1 = (tv[k + 4] + p - (sc * ((u * fb % p + v * fc % p) % p)) % p) % p;
          if (st2[k] == 1 && r0 && r1) {
            const uint g0 = M[197 + 33 + ce2[k] - 1], g1 = M[197 + 33 + ce2[k]];
            if ((d0 * g1 % p + p - d1 * g0 % p) % p != 0u) ok = false;
          } else if ((r0 && d0 != 0u) || (r1 && d1 != 0u)) ok = false;
        }
      }
      if (ok) found = s * E + e;
    }
  }
  out[2u * gid] = found == 0xffffffffu ? 0u : (1u | (found << 8));
  out[2u * gid + 1u] = (uint)(e2 + 128) | ((uint)(e3 + 64) << 9) | ((uint)(ec + 32) << 17) | ((uint)(st[0] | (st[1] << 2) | (st[2] << 4) | (st[3] << 6)) << 24);
}
`;

/** The part of the host program for this form: the case from the request words, its tables, and its answer. */
export const FIELD_PASS_HOST_H = String.raw`
/* The word-shape form of the pass (src/fieldPass.ts): what the host program does around the kernel. */
static const uint32_t FIELD_MODULI[32] = {${FIELD_MODULI.join(', ')}};
static const uint32_t FIELD_NONE = 0xffffffffu;

struct FieldCase {
  uint32_t G, gens[5], length, first, count, detail, S, E, cntAt, dataAt, firstElem, ok;
  std::vector<uint32_t> claims;
};

static uint32_t field_pow(uint32_t b, uint32_t e, uint32_t p) {
  uint64_t r = 1, s = b % p;
  for (; e; e >>= 1) {
    if (e & 1u) r = r * s % p;
    s = s * s % p;
  }
  return (uint32_t)r;
}

/* for each modulus: p, 2^x (x = -64 … 65), 3^y (y = -32 … 33), F(n) (n = -33 … 34) */
static const std::vector<uint32_t> &field_table() {
  static std::vector<uint32_t> t;
  if (!t.empty()) return t;
  t.resize(32 * 265);
  for (int i = 0; i < 32; i++) {
    uint32_t *m = &t[(size_t)i * 265];
    const uint32_t p = FIELD_MODULI[i];
    m[0] = p;
    uint64_t v = field_pow((p + 1) / 2, 64, p);
    for (int k = 0; k < 130; k++) { m[1 + k] = (uint32_t)v; v = v * 2 % p; }
    v = field_pow(field_pow(3, p - 2, p), 32, p);
    for (int k = 0; k < 66; k++) { m[131 + k] = (uint32_t)v; v = v * 3 % p; }
    uint64_t a = 3524578u % p, b = (p - 2178309u % p) % p;
    for (int k = 0; k < 68; k++) { m[197 + k] = (uint32_t)a; const uint64_t n = (a + b) % p; a = b; b = n; }
  }
  return t;
}

/* the numbers of shapes: [state * 33 + n] ways to go on for n letters after the state */
static void field_counts(uint32_t G, std::vector<uint32_t> &out) {
  const size_t at = out.size();
  out.resize(at + 12 * 33, 0u);
  uint32_t *c = &out[at];
  for (int s = 0; s < 12; s++) c[s * 33] = 1;
  for (int r = 1; r < 33; r++)
    for (uint32_t s = 0; s < 2 + 2 * G; s++) {
      uint64_t sum = 0;
      if (s != 1) sum += c[33 + r - 1];
      for (uint32_t code = s >= 2 ? ((s - 2) & ~1u) : 0u; code < 2 * G; code++) {
        if (s >= 2 && (code >> 1) == ((s - 2) >> 1) && code != s - 2) continue;
        sum += c[(2 + code) * 33 + r - 1];
      }
      c[s * 33 + r] = sum > 0xffffffffull ? 0xffffffffu : (uint32_t)sum;
    }
}

/* One case from the request words at 'at'. Its counts and its data (19 moduli, the masks, the residues) are appended. */
static bool field_parse(const std::vector<uint32_t> &w, size_t &at, FieldCase &f, std::vector<uint32_t> &counts, std::vector<uint32_t> &data, std::string &why) {
  const char *early = "the request ended early", *outside = "a case is outside the domain of the pass";
  if (w.size() - at < 1) { why = early; return false; }
  f.G = w[at++];
  if (f.G > 5) { why = outside; return false; }
  if (w.size() - at < (size_t)f.G + 5) { why = early; return false; }
  uint32_t seen = 0;
  for (uint32_t g = 0; g < 5; g++) f.gens[g] = 0;
  for (uint32_t g = 0; g < f.G; g++) {
    const uint32_t id = w[at++];
    if (id > 4 || ((seen >> id) & 1u)) { why = outside; return false; }
    seen |= 1u << id;
    f.gens[g] = id;
  }
  f.length = w[at++]; f.first = w[at++]; f.count = w[at++]; f.detail = w[at++]; f.S = w[at++];
  if (f.length > 32 || f.detail > 1 || f.S < 1 || f.S > 16) { why = outside; return false; }
  std::vector<uint32_t> masks, rats;
  if (w.size() - at < (size_t)f.S * 17 + 1) { why = early; return false; }
  for (uint32_t s = 0; s < f.S; s++, at += 17) { masks.push_back(w[at]); rats.insert(rats.end(), w.begin() + at + 1, w.begin() + at + 17); }
  f.E = w[at++];
  if (f.E < 1 || f.S * f.E > 16) { why = outside; return false; }
  if (w.size() - at < (size_t)f.E * 17 + 1) { why = early; return false; }
  for (uint32_t e = 0; e < f.E; e++, at += 17) { masks.push_back(w[at]); rats.insert(rats.end(), w.begin() + at + 1, w.begin() + at + 17); }
  const uint32_t nclaims = w[at++];
  if (nclaims > (w.size() - at) / 2) { why = early; return false; }
  f.claims.assign(w.begin() + at, w.begin() + at + 2 * (size_t)nclaims);
  at += 2 * (size_t)nclaims;
  for (uint32_t m : masks) if (m > 255u) { why = outside; return false; }
  for (size_t k = 0; k < rats.size(); k += 2)
    if (rats[k] == 0x80000000u || rats[k + 1] < 1u || rats[k + 1] > 0x7fffffffu) { why = outside; return false; }
  f.cntAt = (uint32_t)counts.size();
  field_counts(f.G, counts);
  const uint32_t total = counts[f.cntAt + f.length];
  if (f.count < 1 || (uint64_t)f.first + f.count > total) { why = outside; return false; }
  for (size_t k = 0; k + 1 < f.claims.size(); k += 2)
    if (f.claims[k] < f.first || f.claims[k] - f.first >= f.count || f.claims[k + 1] > 1u) { why = outside; return false; }
  /* the first 19 moduli that divide no denominator of the case */
  uint32_t chosen[19], n = 0;
  for (uint32_t i = 0; i < 32 && n < 19; i++) {
    bool ok = true;
    for (size_t k = 0; k < rats.size() && ok; k += 2) ok = rats[k + 1] % FIELD_MODULI[i] != 0;
    if (ok) chosen[n++] = i;
  }
  f.ok = n == 19 ? 1u : 0u;
  f.dataAt = (uint32_t)data.size();
  for (uint32_t q = 0; q < 19; q++) data.push_back(f.ok ? chosen[q] : 0u);
  data.insert(data.end(), masks.begin(), masks.end());
  for (uint32_t q = 0; q < 19; q++) {
    const uint32_t p = FIELD_MODULI[data[f.dataAt + q]];
    for (size_t k = 0; k < rats.size(); k += 2) {
      const int64_t num = (int32_t)rats[k];
      const uint64_t r = (uint64_t)((num % (int64_t)p + (int64_t)p) % (int64_t)p);
      data.push_back((uint32_t)(r * field_pow(rats[k + 1] % p, p - 2, p) % p));
    }
  }
  return true;
}

/* the answer of a case: kind, elements, solvable, first, pair, total; the claims; the elements with the detail bit */
static void field_answer(const FieldCase &f, const uint32_t *res, uint32_t total, std::vector<uint32_t> &P) {
  const uint32_t *e0 = res + 2 * (size_t)f.firstElem;
  uint32_t solvable = 0, first = FIELD_NONE, pair = FIELD_NONE;
  for (uint32_t x = 0; x < f.count; x++) {
    if ((e0[2 * (size_t)x] & 1u) == 0u) continue;
    if (first == FIELD_NONE) { first = f.first + x; pair = e0[2 * (size_t)x] >> 8; }
    solvable++;
  }
  const uint32_t rec[6] = {f.ok, f.count, solvable, first, pair, total};
  P.insert(P.end(), rec, rec + 6);
  for (size_t k = 0; k + 1 < f.claims.size(); k += 2)
    P.push_back((f.ok && (e0[2 * (size_t)(f.claims[k] - f.first)] & 1u) == f.claims[k + 1]) ? 1u : 0u);
  if (f.detail) P.insert(P.end(), e0, e0 + 2 * (size_t)f.count);
}
`;
