// Authored by: @greebledmind
/**
 * The intention compiler of Ars Hermetica Computandi, §§60–72, over 𝕂 = ℚ(√2, √3, √5).
 *
 * An agent states what must hold; the compiler constructs how. The instruction family is
 * the paper's restricted algebra (§62): rational translations T_q(x) = x + q and dilations
 * D_r(x) = rx for r in ℛ^{±1}, ℛ = {4/3, 3/2, φ, √2, √3}. Every instruction is a bijection
 * of 𝕂, so a word is undone by its inverse word and nothing is stored between steps.
 *
 * This module extends `kField.ts`; it adds no second field type. The paper's basis
 * (1, a, b, ab, c, ac, bc, abc) with c = φ is a rational change of basis from kField's
 * (1, √2, √3, √6, √5, √10, √15, √30): `arsCoordinates` and `fromArsCoordinates` map the two.
 */
import { K, Q } from './kField.ts';

// ── §62: the field in the paper's basis, and the instruction family ─────────

/** φ = (1 + √5)/2, with φ² = φ + 1. */
export const PHI: K = new K([Q.of(1, 2), Q.ZERO, Q.ZERO, Q.ZERO, Q.of(1, 2), Q.ZERO, Q.ZERO, Q.ZERO]);

/** The coordinates of x in the paper's basis 𝓑 = (1, a, b, ab, c, ac, bc, abc), a = √2, b = √3, c = φ. */
export function arsCoordinates(x: K): Q[] {
  // r + s√5 = (r − s) + 2s·φ, on each of 1, √2, √3, √6
  const out = Array<Q>(8);
  for (let i = 0; i < 4; i++) {
    out[i] = x.c[i].sub(x.c[i + 4]);
    out[i + 4] = x.c[i + 4].add(x.c[i + 4]);
  }
  return out;
}

/** The element of 𝕂 with the given coordinates in 𝓑. */
export function fromArsCoordinates(b: readonly Q[]): K {
  if (b.length !== 8) throw new RangeError('eight coordinates in the basis (1, a, b, ab, c, ac, bc, abc)');
  const half = Q.of(1, 2);
  const c = Array<Q>(8);
  for (let i = 0; i < 4; i++) {
    c[i + 4] = b[i + 4].mul(half);
    c[i] = b[i].add(c[i + 4]);
  }
  return new K(c);
}

export type Generator = '4/3' | '3/2' | 'phi' | 'sqrt2' | 'sqrt3';

/** ℛ = {4/3, 3/2, φ, √2, √3}. */
export const GENERATORS: Readonly<Record<Generator, K>> = {
  '4/3': K.rational(Q.of(4, 3)),
  '3/2': K.rational(Q.of(3, 2)),
  phi: PHI,
  sqrt2: K.basis(1),
  sqrt3: K.basis(2),
};
const GENERATOR_INVERSES: Readonly<Record<Generator, K>> = Object.fromEntries(
  Object.entries(GENERATORS).map(([name, r]) => [name, r.inv()]),
) as Record<Generator, K>;

/** One primitive transformation: T_q, D_r or D_r⁻¹. Each is a bijection of 𝕂. */
export type Instruction =
  | { readonly op: 'translate'; readonly q: Q }
  | { readonly op: 'scale'; readonly r: Generator }
  | { readonly op: 'inverse_scale'; readonly r: Generator };

export function applyInstruction(ins: Instruction, x: K): K {
  switch (ins.op) {
    case 'translate':
      return x.add(K.rational(ins.q));
    case 'scale':
      return x.mul(GENERATORS[ins.r]);
    case 'inverse_scale':
      return x.mul(GENERATOR_INVERSES[ins.r]);
  }
}

/** The state after each prefix of the word, the initial state first. */
export function executeTrace(program: readonly Instruction[], initial: K): K[] {
  const states = [initial];
  for (const ins of program) states.push(applyInstruction(ins, states[states.length - 1]));
  return states;
}

/** Execute a word exactly: the list order is the order of execution. */
export function executeExact(program: readonly Instruction[], initial: K): K {
  return program.reduce((x, ins) => applyInstruction(ins, x), initial);
}

/** The word that undoes `program` from any state: the inverse instructions in the opposite order. */
export function inverseWord(program: readonly Instruction[]): Instruction[] {
  return [...program].reverse().map((ins): Instruction => {
    if (ins.op === 'translate') return { op: 'translate', q: ins.q.neg() };
    return { op: ins.op === 'scale' ? 'inverse_scale' : 'scale', r: ins.r };
  });
}

// ── §§63–65: constructive reachability ──────────────────────────────────────

/** The generators whose product is each basis element of 𝓑, in the paper's order (§65). */
const BASIS_FACTORS: readonly (readonly Generator[])[] = [
  [], ['sqrt2'], ['sqrt3'], ['sqrt2', 'sqrt3'], ['phi'], ['sqrt2', 'phi'], ['sqrt3', 'phi'], ['sqrt2', 'sqrt3', 'phi'],
];

/**
 * §65 `compile_intention`: the word V_7(q_7) ∘ ⋯ ∘ V_0(q_0), V_i(q) = D_{b_i} T_q D_{b_i}⁻¹,
 * computed from the coordinates of target − initial. It is a construction, not a search;
 * at most 2·12 + 8 = 32 instructions (§63). The result is checked by exact execution.
 */
export function compileIntention(initial: K, target: K): Instruction[] {
  const coefficients = arsCoordinates(target.sub(initial));
  const program: Instruction[] = [];
  BASIS_FACTORS.forEach((factors, i) => {
    const q = coefficients[i];
    if (q.isZero()) return;
    for (const r of [...factors].reverse()) program.push({ op: 'inverse_scale', r });
    program.push({ op: 'translate', q });
    for (const r of factors) program.push({ op: 'scale', r });
  });
  if (!executeExact(program, initial).eq(target)) throw new Error('state_mismatch: the compiled word does not reach the target');
  return program;
}

// ── §66: fixed programs and desired endstates ───────────────────────────────

/** Any word is x ↦ Ax + B with A, B ∈ 𝕂; A is a product of generators and their inverses. */
export function affineForm(program: readonly Instruction[]): { A: K; B: K } {
  let A = K.rational(1);
  let B = K.zero();
  for (const ins of program) {
    if (ins.op === 'translate') B = B.add(K.rational(ins.q));
    else {
      const r = ins.op === 'scale' ? GENERATORS[ins.r] : GENERATOR_INVERSES[ins.r];
      A = A.mul(r);
      B = B.mul(r);
    }
  }
  return { A, B };
}

/** x₀ = (y* − B)/A: the program and the terminal state determine the initial construction. */
export function inverseConstruction(program: readonly Instruction[], target: K): K {
  const { A, B } = affineForm(program);
  return target.sub(B).div(A);
}

// ── exact linear algebra over a field (ℚ or 𝕂) ──────────────────────────────

interface FieldElement<T> {
  add(o: T): T;
  sub(o: T): T;
  mul(o: T): T;
  div(o: T): T;
  neg(): T;
  isZero(): boolean;
}

export interface LinearSolution<T> {
  readonly rank: number;
  /** One solution of Mx = b (free variables zero), or null when there is none. */
  readonly solution: T[] | null;
  /** A basis of {x : Mx = 0}. */
  readonly kernel: T[][];
  /** When there is no solution: a row vector λ with λM = 0 and λ·b ≠ 0. */
  readonly obstruction: T[] | null;
}

/** Row reduction of [M | b | I]: decides Mx = b, and returns a solution, the kernel, or a checkable obstruction. */
export function solveLinear<T extends FieldElement<T>>(M: readonly (readonly T[])[], b: readonly T[], zero: T, one: T): LinearSolution<T> {
  const m = M.length;
  const n = m === 0 ? 0 : M[0].length;
  const R = M.map((row, i) => [...row, b[i], ...Array.from({ length: m }, (_, j) => (i === j ? one : zero))]);
  const pivots: number[] = [];
  let r = 0;
  for (let c = 0; c < n && r < m; c++) {
    const p = R.findIndex((row, i) => i >= r && !row[c].isZero());
    if (p < 0) continue;
    [R[r], R[p]] = [R[p], R[r]];
    const lead = R[r][c];
    R[r] = R[r].map((x) => x.div(lead));
    for (let i = 0; i < m; i++) {
      if (i === r || R[i][c].isZero()) continue;
      const f = R[i][c];
      R[i] = R[i].map((x, j) => x.sub(f.mul(R[r][j])));
    }
    pivots.push(c);
    r++;
  }
  const rank = pivots.length;
  const isPivot = new Set(pivots);
  const kernel: T[][] = [];
  for (let f = 0; f < n; f++) {
    if (isPivot.has(f)) continue;
    const v = Array<T>(n).fill(zero);
    v[f] = one;
    pivots.forEach((c, i) => (v[c] = R[i][f].neg()));
    kernel.push(v);
  }
  for (let i = rank; i < m; i++) {
    if (!R[i][n].isZero()) return { rank, solution: null, kernel, obstruction: R[i].slice(n + 1) };
  }
  const solution = Array<T>(n).fill(zero);
  pivots.forEach((c, i) => (solution[c] = R[i][n]));
  return { rank, solution, kernel, obstruction: null };
}

// ── §60: intention on a finite state space; §61: construction principles ────

/** A fixed evolution U on a finite state space, with initial and terminal predicates and a horizon τ. */
export interface FiniteIntention<S> {
  readonly states: Iterable<S>;
  readonly step: (x: S) => S;
  readonly horizon: number;
  readonly P: (x: S) => boolean;
  readonly Q: (x: S) => boolean;
}

/** x, U(x), …, U^τ(x). */
export function trajectory<S>(step: (x: S) => S, x0: S, horizon: number): S[] {
  const out = [x0];
  for (let t = 0; t < horizon; t++) out.push(step(out[out.length - 1]));
  return out;
}

/** Ω = P⁻¹(1) ∩ (U^τ)⁻¹(Q⁻¹(1)). Empty: the intention is unrealizable. Several elements: freedom of construction remains. */
export function admissibleInitialStates<S>(i: FiniteIntention<S>): S[] {
  const omega: S[] = [];
  for (const x of i.states) {
    if (!i.P(x)) continue;
    const end = trajectory(i.step, x, i.horizon);
    if (i.Q(end[end.length - 1])) omega.push(x);
  }
  return omega;
}

export type FamilyVerdict<A> =
  | { readonly accepted: true; readonly checked: number }
  | { readonly accepted: false; readonly checked: number; readonly counterexample: A };

/** §61: does the construction function S solve the whole family, ∀a ∈ D: R(a, S(a))? Decided by checking every parameter. */
export function checkFamily<A, X>(domain: Iterable<A>, R: (a: A, x: X) => boolean, S: (a: A) => X): FamilyVerdict<A> {
  let checked = 0;
  for (const a of domain) {
    checked++;
    if (!R(a, S(a))) return { accepted: false, checked, counterexample: a };
  }
  return { accepted: true, checked };
}

// ── §§60, 66, 71: the intention (P, Q, 𝒜, B) over 𝕂 and its three outcomes ──

/** A supported predicate on 𝕂: one value, one of finitely many, or fixed coordinates in 𝓑 (null = free). */
export type StatePredicate =
  | { readonly kind: 'equals'; readonly value: K }
  | { readonly kind: 'any_of'; readonly values: readonly K[] }
  | { readonly kind: 'coordinates'; readonly fixed: readonly (Q | null)[] };

/** Exact verification of a supported predicate: an observation, not a state mutation (§62). */
export function holds(p: StatePredicate, x: K): boolean {
  switch (p.kind) {
    case 'equals':
      return x.eq(p.value);
    case 'any_of':
      return p.values.some((v) => x.eq(v));
    case 'coordinates': {
      const c = arsCoordinates(x);
      return p.fixed.every((f, i) => f === null || f.eq(c[i]));
    }
  }
}

/**
 * ℑ = (P, Q, 𝒜, B). 𝒜 is the rational translations with the dilations by `generators`
 * and their inverses (all five when omitted). The cost C(x₀, p) is the length of the word.
 */
export interface Intention {
  readonly P: StatePredicate;
  readonly Q: StatePredicate;
  readonly generators?: readonly Generator[];
  readonly budget: number;
}

export type ImpossibilityCertificate =
  /** Every word of length ≤ budget was examined, with its translation operands solved exactly, and none realizes the intention. */
  | { readonly kind: 'exhaustive_search'; readonly budget: number; readonly shapesExamined: number }
  /** For each piece of P: a ℚ-subspace that holds 1 and that piece, is closed under 𝒜, and misses Q. Holds at any budget. */
  | { readonly kind: 'invariant_subspace'; readonly subspaces: readonly (readonly K[])[] };

/** §71: a verified construction, a certified impossibility, and an unresolved search are three different answers. */
export type Realization =
  | {
      readonly outcome: 'verified_construction';
      readonly x0: K;
      readonly program: Instruction[];
      readonly cost: number;
      /** True when every shorter word was examined: the cost is the minimum (§66). */
      readonly minimal: boolean;
      readonly method: 'construction' | 'search';
      readonly shapesExamined: number;
    }
  | { readonly outcome: 'certified_impossibility'; readonly certificate: ImpossibilityCertificate }
  | { readonly outcome: 'unresolved_search'; readonly shapesExamined: number; readonly reason: string };

export interface RealizeOptions {
  /** The most word shapes the search may examine (default 20,000, DEFAULT_SEARCH_LIMIT). */
  readonly searchLimit?: number;
}

/** ℛ, in the order used when an intention names no generators. */
export const ALL_GENERATORS: readonly Generator[] = ['4/3', '3/2', 'phi', 'sqrt2', 'sqrt3'];
const ARS_BASIS: readonly K[] = Array.from({ length: 8 }, (_, i) =>
  fromArsCoordinates(Array.from({ length: 8 }, (_, j) => (i === j ? Q.ONE : Q.ZERO))),
);

/** A piece of P: the states base + span_ℚ(dirs). */
export interface StartPiece { base: K; dirs: K[] }
/** A piece of Q: the states whose coordinates at `rows` equal `values`. */
export interface EndPiece { rows: number[]; values: Q[] }

export function startPieces(p: StatePredicate): StartPiece[] {
  if (p.kind === 'equals') return [{ base: p.value, dirs: [] }];
  if (p.kind === 'any_of') return p.values.map((v) => ({ base: v, dirs: [] }));
  return [{
    base: fromArsCoordinates(p.fixed.map((f) => f ?? Q.ZERO)),
    dirs: ARS_BASIS.filter((_, i) => p.fixed[i] === null),
  }];
}

export function endPieces(p: StatePredicate): EndPiece[] {
  const all = [0, 1, 2, 3, 4, 5, 6, 7];
  if (p.kind === 'equals') return [{ rows: all, values: arsCoordinates(p.value) }];
  if (p.kind === 'any_of') return p.values.map((v) => ({ rows: all, values: arsCoordinates(v) }));
  const rows = all.filter((i) => p.fixed[i] !== null);
  return [{ rows, values: rows.map((i) => p.fixed[i] as Q) }];
}

/** Solve Σ t_k·v_k = target on the given coordinates; t is null when no combination fits. */
function combine(vectors: readonly K[], rows: readonly number[], values: readonly Q[]): Q[] | null {
  if (rows.length === 0) return vectors.map(() => Q.ZERO);
  const cols = vectors.map(arsCoordinates);
  const M = rows.map((r) => cols.map((c) => c[r]));
  return solveLinear(M, values, Q.ZERO, Q.ONE).solution;
}

const inSpan = (basis: readonly K[], x: K): boolean => combine(basis, [0, 1, 2, 3, 4, 5, 6, 7], arsCoordinates(x)) !== null;

/** The smallest ℚ-subspace that holds 1 and the piece and is closed under the permitted dilations: every word maps it into itself. */
function invariantSubspace(piece: StartPiece, generators: readonly Generator[]): K[] {
  const basis: K[] = [];
  const pending = [K.rational(1), piece.base, ...piece.dirs];
  while (pending.length > 0) {
    const v = pending.pop() as K;
    if (v.isZero() || inSpan(basis, v)) continue;
    basis.push(v);
    for (const g of generators) pending.push(v.mul(GENERATORS[g]));
  }
  return basis;
}

const meets = (basis: readonly K[], end: EndPiece): boolean => combine(basis, end.rows, end.values) !== null;

/** One position of a word shape: a translation with its operand left open, or a dilation. */
export type ShapeLetter = 'T' | { readonly g: number; readonly inverse: boolean };
type Letter = ShapeLetter;

/** Every word of the given length, up to equality as a function: no adjacent translations, dilation runs sorted and reduced. */
export function* wordShapes(length: number, generatorCount: number, prefix: Letter[] = []): IterableIterator<Letter[]> {
  if (prefix.length === length) {
    yield prefix;
    return;
  }
  const prev = prefix[prefix.length - 1];
  if (prev !== 'T') yield* shapes(length, generatorCount, [...prefix, 'T']);
  for (let g = prev === undefined || prev === 'T' ? 0 : prev.g; g < generatorCount; g++) {
    for (const inverse of [false, true]) {
      if (prev !== undefined && prev !== 'T' && prev.g === g && prev.inverse !== inverse) continue;
      yield* shapes(length, generatorCount, [...prefix, { g, inverse }]);
    }
  }
}
const shapes = wordShapes;

/** Solve one shape exactly: the translation operands and the free part of the start are the unknowns of a rational linear system. */
export function solveWordShape(shape: readonly Letter[], gens: readonly Generator[], start: StartPiece, end: EndPiece): { x0: K; program: Instruction[] } | null {
  // ρ_j: the product of the dilations after translation j; A: the product of all the dilations
  let suffix = K.rational(1);
  const rho: K[] = [];
  for (let i = shape.length - 1; i >= 0; i--) {
    const s = shape[i];
    if (s === 'T') rho.unshift(suffix);
    else suffix = suffix.mul(s.inverse ? GENERATOR_INVERSES[gens[s.g]] : GENERATORS[gens[s.g]]);
  }
  const A = suffix;
  const fixed = arsCoordinates(A.mul(start.base));
  const unknowns = [...start.dirs.map((d) => A.mul(d)), ...rho];
  const t = combine(unknowns, end.rows, end.rows.map((r, i) => end.values[i].sub(fixed[r])));
  if (t === null) return null;
  const x0 = start.dirs.reduce((x, d, i) => x.add(d.scale(t[i])), start.base);
  let j = start.dirs.length;
  const program = shape.map((s): Instruction =>
    s === 'T' ? { op: 'translate', q: t[j++] } : { op: s.inverse ? 'inverse_scale' : 'scale', r: gens[s.g] });
  return { x0, program };
}
const solveShape = solveWordShape;

/** The §65 construction for one pair of pieces, with the free coordinates chosen so that the displacement is as small as possible. */
function construct(start: StartPiece, end: EndPiece, startFixed: readonly (Q | null)[], gens: readonly Generator[]): { x0: K; program: Instruction[] } | null {
  const endAt = new Map(end.rows.map((r, i) => [r, end.values[i]]));
  const x0c = startFixed.map((f, i) => f ?? endAt.get(i) ?? Q.ZERO);
  const yc = x0c.map((c, i) => endAt.get(i) ?? c);
  const needed = BASIS_FACTORS.filter((_, i) => !yc[i].eq(x0c[i])).flat();
  if (needed.some((g) => !gens.includes(g))) return null;
  const x0 = fromArsCoordinates(x0c);
  return { x0, program: compileIntention(x0, fromArsCoordinates(yc)) };
}

/** The most word shapes a search examines when the intention names no limit. */
export const DEFAULT_SEARCH_LIMIT = 20_000;

/** What is settled before the search of the shorter words. */
export interface IntentionPlan {
  readonly gens: readonly Generator[];
  readonly starts: StartPiece[];
  readonly ends: EndPiece[];
  /** The shortest §65 construction over the pairs of pieces, when one is within the budget. It is confirmed by exact execution. */
  readonly constructed: { x0: K; program: Instruction[] } | null;
  /** The greatest length the search has to examine: one less than the construction, or the budget. */
  readonly top: number;
}

/** A proposed realization is returned only when exact execution confirms it. */
export function confirmRealization(intention: Intention, c: { x0: K; program: Instruction[] }): { x0: K; program: Instruction[] } {
  if (!holds(intention.P, c.x0) || !holds(intention.Q, executeExact(c.program, c.x0))) {
    throw new Error('state_mismatch: a proposed realization does not satisfy the intention');
  }
  return c;
}

/**
 * The part of `realizeIntention` before the search: an impossibility by invariant subspaces, or
 * the pieces, the §65 construction and the lengths that a search has to examine. The search
 * itself is the host's (`realizeIntention`) or the pass's (src/intentionPass.ts).
 */
export function planIntention(intention: Intention): { certificate: ImpossibilityCertificate } | IntentionPlan {
  const gens = intention.generators ?? ALL_GENERATORS;
  const starts = startPieces(intention.P);
  const ends = endPieces(intention.Q);

  const subspaces = starts.map((s) => invariantSubspace(s, gens));
  if (subspaces.every((V) => ends.every((e) => !meets(V, e)))) {
    return { certificate: { kind: 'invariant_subspace', subspaces } };
  }

  let constructed: { x0: K; program: Instruction[] } | null = null;
  for (const s of starts) {
    const fixed = intention.P.kind === 'coordinates' ? intention.P.fixed : arsCoordinates(s.base);
    for (const e of ends) {
      const c = construct(s, e, fixed, gens);
      if (c && c.program.length <= intention.budget && (!constructed || c.program.length < constructed.program.length)) constructed = confirmRealization(intention, c);
    }
  }
  return { gens, starts, ends, constructed, top: constructed ? constructed.program.length - 1 : intention.budget };
}

/**
 * Realize ℑ = (P, Q, 𝒜, B): find x₀ and p with P(x₀), Q(p(x₀)) and |p| ≤ B.
 * A construction is returned only after exact execution confirms it; an impossibility only with a
 * certificate; anything else is an unresolved search.
 */
export function realizeIntention(intention: Intention, opts: RealizeOptions = {}): Realization {
  const limit = opts.searchLimit ?? DEFAULT_SEARCH_LIMIT;
  const plan = planIntention(intention);
  if ('certificate' in plan) return { outcome: 'certified_impossibility', certificate: plan.certificate };
  const { gens, starts, ends, constructed, top } = plan;
  const confirm = (c: { x0: K; program: Instruction[] }) => confirmRealization(intention, c);

  // search the shorter words, shortest first
  let examined = 0;
  for (let length = 0; length <= top; length++) {
    for (const shape of shapes(length, gens.length)) {
      if (examined >= limit) {
        if (constructed) return { outcome: 'verified_construction', ...constructed, cost: constructed.program.length, minimal: false, method: 'construction', shapesExamined: examined };
        return { outcome: 'unresolved_search', shapesExamined: examined, reason: `the search limit of ${limit} word shapes was reached at length ${length} of ${intention.budget}` };
      }
      examined++;
      for (const s of starts) for (const e of ends) {
        const found = solveShape(shape, gens, s, e);
        if (found) return { outcome: 'verified_construction', ...confirm(found), cost: length, minimal: true, method: 'search', shapesExamined: examined };
      }
    }
  }
  if (constructed) return { outcome: 'verified_construction', ...constructed, cost: constructed.program.length, minimal: true, method: 'construction', shapesExamined: examined };
  return { outcome: 'certified_impossibility', certificate: { kind: 'exhaustive_search', budget: intention.budget, shapesExamined: examined } };
}

/** The independent check of an impossibility certificate: it uses the certificate and the intention, not the search that produced it. */
export function checkImpossibility(intention: Intention, cert: ImpossibilityCertificate): { accepted: boolean; reason: string } {
  const gens = intention.generators ?? ALL_GENERATORS;
  const starts = startPieces(intention.P);
  const ends = endPieces(intention.Q);
  if (cert.kind === 'invariant_subspace') {
    if (cert.subspaces.length !== starts.length) return { accepted: false, reason: 'one subspace is required for each piece of P' };
    for (let i = 0; i < starts.length; i++) {
      const V = cert.subspaces[i];
      const members = [K.rational(1), starts[i].base, ...starts[i].dirs];
      if (!members.every((x) => inSpan(V, x))) return { accepted: false, reason: 'the subspace does not hold 1 and the initial states' };
      if (!V.every((v) => gens.every((g) => inSpan(V, v.mul(GENERATORS[g]))))) return { accepted: false, reason: 'the subspace is not closed under the permitted dilations' };
      if (ends.some((e) => meets(V, e))) return { accepted: false, reason: 'the subspace holds a state that satisfies Q' };
    }
    return { accepted: true, reason: 'every word maps the subspace into itself, and no state in it satisfies Q' };
  }
  if (cert.budget !== intention.budget) return { accepted: false, reason: 'the certificate is for another budget' };
  let examined = 0;
  for (let length = 0; length <= intention.budget; length++) {
    for (const shape of shapes(length, gens.length)) {
      examined++;
      if (examined > cert.shapesExamined) return { accepted: false, reason: 'the certificate examined fewer shapes than the budget has' };
      for (const s of starts) for (const e of ends) if (solveShape(shape, gens, s, e)) return { accepted: false, reason: 'a word within the budget realizes the intention' };
    }
  }
  return { accepted: examined === cert.shapesExamined, reason: `all ${examined} word shapes of length ≤ ${intention.budget} examined again` };
}

// ── §67: linear control over the field ──────────────────────────────────────

type KVec = K[];
type KMatrix = readonly (readonly K[])[];

const kMatVec = (M: KMatrix, v: readonly K[]): KVec => M.map((row) => row.reduce((s, x, j) => s.add(x.mul(v[j])), K.zero()));
const kMatMat = (X: KMatrix, Y: KMatrix): K[][] => X.map((row) => Y[0].map((_, j) => row.reduce((s, x, k) => s.add(x.mul(Y[k][j])), K.zero())));

/** 𝒞_T = [A^{T−1}B  A^{T−2}B  ⋯  B], an n × mT matrix over 𝕂. */
export function controllabilityMatrix(A: KMatrix, B: KMatrix, T: number): K[][] {
  const blocks: K[][][] = [];
  let block = B.map((row) => [...row]);
  for (let t = 0; t < T; t++) {
    blocks.unshift(block);
    block = kMatMat(A, block);
  }
  return A.map((_, i) => blocks.flatMap((bl) => bl[i]));
}

/** x_T for x_{t+1} = A x_t + B u_t. */
export function simulateControl(A: KMatrix, B: KMatrix, x0: readonly K[], u: readonly (readonly K[])[]): KVec {
  return u.reduce<KVec>((x, ut) => kMatVec(A, x).map((v, i) => v.add(kMatVec(B, ut)[i])), [...x0]);
}

export type ControlRealization =
  | {
      readonly outcome: 'verified_construction';
      /** One control history u_0, …, u_{T−1}. */
      readonly controls: K[][];
      /** A basis of ker 𝒞_T, each element shaped like `controls`: what may vary with the endstate unchanged. */
      readonly kernel: K[][][];
      readonly rank: number;
      /** mT − rank: the dimension of the affine fiber of realizations. */
      readonly fiberDimension: number;
    }
  | { readonly outcome: 'certified_impossibility'; readonly certificate: { readonly kind: 'left_annihilator'; readonly lambda: K[] } };

/** Solve 𝒞_T u = y* − A^T x₀ by row reduction over 𝕂. Controls range freely over 𝕂. */
export function realizeControl(A: KMatrix, B: KMatrix, x0: readonly K[], target: readonly K[], T: number): ControlRealization {
  const m = B[0].length;
  const drift = simulateControl(A, B, x0, Array.from({ length: T }, () => Array<K>(m).fill(K.zero())));
  const rhs = target.map((y, i) => y.sub(drift[i]));
  const s = solveLinear(controllabilityMatrix(A, B, T), rhs, K.zero(), K.rational(1));
  if (s.solution === null) return { outcome: 'certified_impossibility', certificate: { kind: 'left_annihilator', lambda: s.obstruction as K[] } };
  const shape = (v: readonly K[]) => Array.from({ length: T }, (_, t) => v.slice(t * m, (t + 1) * m));
  const controls = shape(s.solution);
  const end = simulateControl(A, B, x0, controls);
  if (!end.every((x, i) => x.eq(target[i]))) throw new Error('state_mismatch: the control history does not reach the target');
  return { outcome: 'verified_construction', controls, kernel: s.kernel.map(shape), rank: s.rank, fiberDimension: m * T - s.rank };
}

// ── §68: exact integer relations among clock frequencies ────────────────────

const abs = (x: bigint) => (x < 0n ? -x : x);
const gcdBig = (a: bigint, b: bigint): bigint => (b === 0n ? abs(a) : gcdBig(b, a % b));
const identityBig = (n: number): bigint[][] => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1n : 0n)));

/** Smith normal form over ℤ: U·A·V = D, U and V unimodular, D diagonal with d₁ | d₂ | ⋯ and d_i ≥ 0. */
export function smithNormalForm(A: readonly (readonly bigint[])[]): { U: bigint[][]; D: bigint[][]; V: bigint[][] } {
  const m = A.length;
  const n = m === 0 ? 0 : A[0].length;
  const D = A.map((row) => [...row]);
  const U = identityBig(m);
  const V = identityBig(n);
  const swapRows = (i: number, j: number) => {
    [D[i], D[j]] = [D[j], D[i]];
    [U[i], U[j]] = [U[j], U[i]];
  };
  const swapCols = (i: number, j: number) => {
    for (const M of [D, V]) for (const row of M) [row[i], row[j]] = [row[j], row[i]];
  };
  const addRow = (i: number, t: number, f: bigint) => {
    D[i] = D[i].map((x, c) => x + f * D[t][c]);
    U[i] = U[i].map((x, c) => x + f * U[t][c]);
  };
  const addCol = (j: number, t: number, f: bigint) => {
    for (const M of [D, V]) for (const row of M) row[j] += f * row[t];
  };
  for (let t = 0; t < Math.min(m, n); t++) {
    for (;;) {
      let pi = -1;
      let pj = -1;
      for (let i = t; i < m; i++)
        for (let j = t; j < n; j++) if (D[i][j] !== 0n && (pi < 0 || abs(D[i][j]) < abs(D[pi][pj]))) [pi, pj] = [i, j];
      if (pi < 0) return { U, D, V };
      swapRows(t, pi);
      swapCols(t, pj);
      for (let i = t + 1; i < m; i++) if (D[i][t] !== 0n) addRow(i, t, -(D[i][t] / D[t][t]));
      for (let j = t + 1; j < n; j++) if (D[t][j] !== 0n) addCol(j, t, -(D[t][j] / D[t][t]));
      if (D.some((row, i) => i > t && row[t] !== 0n) || D[t].some((x, j) => j > t && x !== 0n)) continue;
      const odd = D.findIndex((row, i) => i > t && row.some((x, j) => j > t && x % D[t][t] !== 0n));
      if (odd < 0) break;
      addRow(t, odd, 1n);
    }
    if (D[t][t] < 0n) {
      D[t] = D[t].map((x) => -x);
      U[t] = U[t].map((x) => -x);
    }
  }
  return { U, D, V };
}

/** Σ m_i f_i, exact in 𝕂. The frequencies are the ratios f_i / f₀. */
export function interactionFrequency(freqs: readonly K[], m: readonly bigint[]): K {
  return freqs.reduce((s, f, i) => s.add(f.scale(Q.of(m[i]))), K.zero());
}

export type IntegerRelation =
  | {
      readonly outcome: 'verified_construction';
      /** One vector of integer phase coefficients with Σ m_i f_i = f*. */
      readonly m: bigint[];
      /** A basis of the integer kernel: every solution is m plus an integer combination of these. */
      readonly lattice: bigint[][];
    }
  /** λ ∈ ℚ⁸ with λ·M integral and λ·v* not an integer: no integer m has M m = v*. */
  | { readonly outcome: 'certified_impossibility'; readonly certificate: { readonly kind: 'integrality'; readonly lambda: Q[] } };

const frequencyMatrix = (freqs: readonly K[]): Q[][] => {
  const cols = freqs.map(arsCoordinates);
  return Array.from({ length: 8 }, (_, j) => cols.map((c) => c[j]));
};
const dotQ = (a: readonly Q[], b: readonly Q[]): Q => a.reduce((s, x, i) => s.add(x.mul(b[i])), Q.ZERO);

/** Solve M m = v* over ℤ by clearing denominators and Smith normal form. */
/**
 * A solution of the same relation with small coefficients: m moved by whole multiples of the
 * kernel vectors until no single move makes it shorter. Every solution is as good as another for
 * the relation; small coefficients are the ones that fit the 32-bit words of softspace.
 */
function shortestRepresentative(m: readonly bigint[], lattice: readonly (readonly bigint[])[]): bigint[] {
  const dot = (a: readonly bigint[], b: readonly bigint[]) => a.reduce((s, x, i) => s + x * b[i], 0n);
  const out = [...m];
  for (let pass = 0; pass < 64; pass++) {
    let moved = false;
    for (const v of lattice) {
      const vv = dot(v, v);
      if (vv === 0n) continue;
      // k = round(m·v / v·v)
      const num = 2n * dot(out, v) + vv;
      const den = 2n * vv;
      const k = num >= 0n ? num / den : -((-num + den - 1n) / den);
      if (k === 0n) continue;
      v.forEach((x, i) => (out[i] -= k * x));
      moved = true;
    }
    if (!moved) break;
  }
  return out;
}

export function realizeIntegerRelation(freqs: readonly K[], target: K): IntegerRelation {
  const N = freqs.length;
  const M = frequencyMatrix(freqs);
  const v = arsCoordinates(target);
  const L = M.map((row, j) => [...row, v[j]].reduce((l, x) => (l * x.d) / gcdBig(l, x.d), 1n));
  const A = M.map((row, j) => row.map((x) => (x.n * L[j]) / x.d));
  const b = v.map((x, j) => (x.n * L[j]) / x.d);
  const { U, D, V } = smithNormalForm(A);
  const c = U.map((row) => row.reduce((s, x, j) => s + x * b[j], 0n));
  const y = Array<bigint>(N).fill(0n);
  let rank = 0;
  for (let i = 0; i < 8; i++) {
    const d = i < N ? D[i][i] : 0n;
    if (d !== 0n) rank = i + 1;
    if (d !== 0n && c[i] % d === 0n) y[i] = c[i] / d;
    else if (c[i] !== 0n) {
      const lambda = U[i].map((x, j) => Q.of(x * L[j], d !== 0n ? d : 2n * c[i]));
      return { outcome: 'certified_impossibility', certificate: { kind: 'integrality', lambda } };
    }
  }
  const m = V.map((row) => row.reduce((s, x, j) => s + x * y[j], 0n));
  if (!interactionFrequency(freqs, m).eq(target)) throw new Error('state_mismatch: the integer relation does not give the target frequency');
  const lattice = Array.from({ length: N - rank }, (_, k) => V.map((row) => row[rank + k]));
  return { outcome: 'verified_construction', m: shortestRepresentative(m, lattice), lattice };
}

/** The independent check of an integrality certificate. */
export function checkIntegerObstruction(freqs: readonly K[], target: K, lambda: readonly Q[]): { accepted: boolean; reason: string } {
  const M = frequencyMatrix(freqs);
  const integral = freqs.every((_, i) => dotQ(lambda, M.map((row) => row[i])).isInteger());
  if (!integral) return { accepted: false, reason: 'λ·M is not integral' };
  if (dotQ(lambda, arsCoordinates(target)).isInteger()) return { accepted: false, reason: 'λ·v* is an integer' };
  return { accepted: true, reason: 'λ·M is integral and λ·v* is not: M m = v* has no integer solution' };
}

/** A nonzero integer resonance Σ m_i f_i = 0 with every |m_i| ≤ bound, or null when the bound excludes all of them. */
export function resonanceWithin(freqs: readonly K[], bound: number): bigint[] | null {
  const N = freqs.length;
  if ((2 * bound + 1) ** N > 2_000_000) throw new RangeError('too many coefficient vectors to examine');
  const m = Array<bigint>(N).fill(BigInt(-bound));
  for (;;) {
    if (m.some((x) => x !== 0n) && interactionFrequency(freqs, m).isZero()) return [...m];
    let i = 0;
    while (i < N && m[i] === BigInt(bound)) m[i++] = BigInt(-bound);
    if (i === N) return null;
    m[i] += 1n;
  }
}

// ── §69: choosing geometry from the desired invariant; §71: x² = 7 ──────────

export type QuadraticRealization =
  | { readonly outcome: 'verified_construction'; readonly roots: K[]; readonly positive: K[] }
  | {
      readonly outcome: 'certified_impossibility';
      readonly certificate:
        /** discriminant = factor²·squarefree, and the squarefree part has a prime other than 2, 3, 5: no square root in 𝕂. */
        | { readonly kind: 'square_class'; readonly discriminant: Q; readonly factor: Q; readonly squarefree: bigint }
        /** 𝕂 is a subfield of the reals. */
        | { readonly kind: 'negative_discriminant'; readonly discriminant: Q };
    }
  | { readonly outcome: 'unresolved_search'; readonly reason: string };

/** The sign of p + s·√d as a real number, for a squarefree d > 1 or d = 1. */
function signOf(p: Q, s: Q, d: bigint): number {
  const sgn = (x: Q) => (x.n > 0n ? 1 : x.n < 0n ? -1 : 0);
  if (d === 1n) return sgn(p.add(s));
  if (sgn(p) * sgn(s) >= 0) return sgn(p) || sgn(s);
  const diff = p.mul(p).sub(s.mul(s).mul(Q.of(d)));
  return sgn(diff) > 0 ? sgn(p) : sgn(s);
}

/** The roots of a·x² + b·x + c in 𝕂 for rational a ≠ 0, b, c. */
export function solveQuadratic(a: Q, b: Q, c: Q): QuadraticRealization {
  if (a.isZero()) throw new RangeError('the leading coefficient is zero');
  const disc = b.mul(b).sub(a.mul(c).mul(Q.of(4)));
  if (disc.n < 0n) return { outcome: 'certified_impossibility', certificate: { kind: 'negative_discriminant', discriminant: disc } };
  // disc = n/d = (n·d)/d², and n·d = k²·squarefree
  let rest = disc.n * disc.d;
  let k = 1n;
  let squarefree = 1n;
  for (let p = 2n; p * p <= rest; p++) {
    while (rest % (p * p) === 0n) {
      rest /= p * p;
      k *= p;
    }
    if (rest % p === 0n) {
      rest /= p;
      squarefree *= p;
    }
  }
  squarefree *= rest === 0n ? 1n : rest;
  const factor = Q.of(k, disc.d);
  if (!disc.isZero() && 30n % squarefree !== 0n) {
    return { outcome: 'certified_impossibility', certificate: { kind: 'square_class', discriminant: disc, factor, squarefree } };
  }
  const index = disc.isZero() ? 0 : (squarefree % 2n === 0n ? 1 : 0) + (squarefree % 3n === 0n ? 2 : 0) + (squarefree % 5n === 0n ? 4 : 0);
  const half = Q.ONE.div(a.add(a));
  const centre = b.neg().mul(half);
  const spread = disc.isZero() ? Q.ZERO : factor.mul(half);
  const candidates = disc.isZero() ? [Q.ZERO] : [spread, spread.neg()];
  const roots = candidates.map((s) => K.rational(centre).add(K.basis(index, s)));
  for (const r of roots) {
    if (!r.mul(r).scale(a).add(r.scale(b)).add(K.rational(c)).isZero()) throw new Error('state_mismatch: a proposed root does not satisfy the equation');
  }
  const positive = roots.filter((_, i) => signOf(centre, candidates[i], disc.isZero() ? 1n : squarefree) > 0);
  return { outcome: 'verified_construction', roots, positive };
}

/**
 * Inverse design (§69): for frequencies (1, r⁻¹, r⁻², …) and integer coefficients m, the ratio r with Σ m_i r⁻ⁱ = 0.
 * Three frequencies give a quadratic, which is solved in 𝕂; more is outside this solver.
 */
export function ratioForResonance(m: readonly bigint[]): QuadraticRealization {
  if (m.length !== 3) return { outcome: 'unresolved_search', reason: 'only three frequencies (a quadratic in the ratio) have a solver here' };
  return solveQuadratic(Q.of(m[0]), Q.of(m[1]), Q.of(m[2]));
}

// ── §70: constraint inheritance and recursive specialization ────────────────

/** A cavity: a finite intention at an address in the nesting. */
export interface Cavity<S> extends FiniteIntention<S> {
  readonly address: string;
  readonly states: readonly S[];
}

export interface Delegation<C, P> {
  readonly cavity: Cavity<C>;
  /** E_wv : X_wv → X_w. */
  readonly interpret: (x: C) => P;
  /** True when E_wv ∘ U_wv = U_w ∘ E_wv on every child state: the two computations answer to the same referent. */
  readonly synchronized: boolean;
}

/**
 * The parent at address w delegates to a child at address wv. The child inherits the parent's predicates
 * through the interpretation map, Q_wv = Q_w ∘ E_wv (and the initial predicate likewise), and the parent's horizon.
 */
export function delegate<P, C>(
  parent: Cavity<P>,
  child: { readonly label: string; readonly states: readonly C[]; readonly step: (x: C) => C; readonly interpret: (x: C) => P },
  same: (a: P, b: P) => boolean = Object.is,
): Delegation<C, P> {
  const E = child.interpret;
  return {
    cavity: {
      address: parent.address + child.label,
      states: child.states,
      step: child.step,
      horizon: parent.horizon,
      P: (x) => parent.P(E(x)),
      Q: (x) => parent.Q(E(x)),
    },
    interpret: E,
    synchronized: child.states.every((x) => same(E(child.step(x)), parent.step(E(x)))),
  };
}

// ── §§70–71: the registry of certified, reusable constructions ──────────────

export const INTENTION_KERNEL = 'intention-kernel/1';

export interface RegistryEntry {
  readonly name: string;
  /** How many cases the check examined. */
  readonly checked: number;
  readonly domain: string;
  readonly kernel: string;
}

interface Installed {
  readonly entry: RegistryEntry;
  readonly inDomain: (a: unknown) => boolean;
  readonly relation: (a: never, x: never) => boolean;
  readonly construction: (a: never) => unknown;
}

/** §63 as a certificate: for each of the eight basis elements, the compiled word V_i(1) is exactly the translation by b_i. */
export function certifyAffineReachability(): { accepted: boolean; checked: number } {
  const accepted = ARS_BASIS.every((b) => {
    const { A, B } = affineForm(compileIntention(K.zero(), b));
    return A.eq(K.rational(1)) && B.eq(b);
  });
  return { accepted, checked: ARS_BASIS.length };
}

/**
 * Certified constructions that later intentions reuse without a search. The construction that is
 * installed is the one that was checked; each use is confirmed against the relation again.
 */
export class ConstructionRegistry {
  private readonly installed = new Map<string, Installed>();

  get size(): number {
    return this.installed.size;
  }
  has(name: string): boolean {
    return this.installed.has(name);
  }
  entries(): RegistryEntry[] {
    return [...this.installed.values()].map((i) => i.entry);
  }

  /** §61, §71: install S for the finite family D when ∀a ∈ D: R(a, S(a)). */
  admitFamily<A, X>(name: string, domain: Iterable<A>, R: (a: A, x: X) => boolean, S: (a: A) => X, key: (a: A) => string = String): FamilyVerdict<A> {
    const members = [...domain];
    const verdict = checkFamily(members, R, S);
    if (verdict.accepted) {
      const keys = new Set(members.map(key));
      this.installed.set(name, {
        entry: { name, checked: verdict.checked, domain: `${members.length} parameters, each checked`, kernel: INTENTION_KERNEL },
        inDomain: (a) => keys.has(key(a as A)),
        relation: R as Installed['relation'],
        construction: S as Installed['construction'],
      });
    }
    return verdict;
  }

  /** Install the §65 compiler for every pair (initial, target) in 𝕂. The eight basis words are checked; the rest is the §63 proof. */
  admitAffineReachability(): { accepted: boolean; checked: number } {
    const verdict = certifyAffineReachability();
    if (verdict.accepted) {
      type Pair = { initial: K; target: K };
      this.installed.set('affine-reachability', {
        entry: { name: 'affine-reachability', checked: verdict.checked, domain: 'every pair of elements of 𝕂: eight basis words checked, extended by the §63 proof', kernel: INTENTION_KERNEL },
        inDomain: (a) => (a as Pair).initial instanceof K && (a as Pair).target instanceof K,
        relation: ((a: Pair, p: Instruction[]) => executeExact(p, a.initial).eq(a.target)) as Installed['relation'],
        construction: ((a: Pair) => compileIntention(a.initial, a.target)) as Installed['construction'],
      });
    }
    return verdict;
  }

  /** §71: install the general compiler that an investigation derived. Nothing is installed when the investigation found none. */
  admitGeneralization(investigation: Investigation): { accepted: boolean; checked: number } {
    if (investigation.outcome !== 'verified_construction') return { accepted: false, checked: 0 };
    const { general, certifiedDomain } = investigation;
    type Request = { ring: Ring<unknown>; evolution: AffineMap<unknown>; target: unknown };
    const instance = (a: Request) => general.instantiate(a.ring, a.evolution);
    this.installed.set('affine-inverse', {
      entry: { name: 'affine-inverse', checked: certifiedDomain.exhaustive.instances, domain: certifiedDomain.rule, kernel: INTENTION_KERNEL },
      inDomain: (a) => instance(a as Request).outcome === 'verified_construction',
      relation: ((a: Request, x: unknown) => a.ring.eq(a.ring.add(a.ring.mul(a.evolution.A, x), a.evolution.B), a.target)) as Installed['relation'],
      construction: ((a: Request) => {
        const inst = instance(a);
        if (inst.outcome !== 'verified_construction') throw new RangeError('the parameter is outside the certified domain of affine-inverse');
        return inst.construct(a.target);
      }) as Installed['construction'],
    });
    return { accepted: true, checked: certifiedDomain.exhaustive.instances };
  }

  /** Use an installed construction for one parameter. */
  construct<A, X>(name: string, a: A): X {
    const i = this.installed.get(name);
    if (!i) throw new RangeError(`${name} is not in the registry`);
    if (!i.inDomain(a)) throw new RangeError(`the parameter is outside the certified domain of ${name}`);
    const x = (i.construction as (a: A) => X)(a);
    if (!(i.relation as (a: A, x: X) => boolean)(a, x)) throw new Error(`state_mismatch: ${name} does not satisfy its relation on this parameter`);
    return x;
  }
}

// ── §71: the higher-order step ──────────────────────────────────────────────
//
// "A higher-order cavity can investigate multiple such compilers, discover their shared
// structure and derive more general certified domains of applicability."
//
// The investigation here tests one hypothesis class, the affine one: each compiler's evolution
// is F(x) = Ax + B over its ring and its construction is S(y) = A⁻¹(y − B). It does not invent
// hypothesis classes. What it derives is a compiler for every affine evolution over every
// commutative ring where A is a unit, which holds ℤ/m for every m and the field 𝕂.

/** A commutative ring given by its operations. `elements` lists every element of a finite ring. */
export interface Ring<R> {
  readonly name: string;
  readonly zero: R;
  readonly one: R;
  readonly add: (a: R, b: R) => R;
  readonly sub: (a: R, b: R) => R;
  readonly mul: (a: R, b: R) => R;
  readonly eq: (a: R, b: R) => boolean;
  /** The multiplicative inverse, or null when the element is not a unit. */
  readonly inverse: (a: R) => R | null;
  readonly elements?: readonly R[];
}

/** ℤ/m for 2 ≤ m ≤ 2²⁶ (products stay exact in a double). */
export function integersMod(m: number): Ring<number> {
  if (!Number.isInteger(m) || m < 2 || m > 2 ** 26) throw new RangeError('the modulus is an integer from 2 to 2^26');
  const norm = (x: number) => ((x % m) + m) % m;
  return {
    name: `ℤ/${m}`,
    zero: 0,
    one: 1 % m,
    add: (a, b) => norm(a + b),
    sub: (a, b) => norm(a - b),
    mul: (a, b) => norm(a * b),
    eq: (a, b) => norm(a) === norm(b),
    inverse: (a) => {
      let [r0, r1, s0, s1] = [m, norm(a), 0, 1];
      while (r1 !== 0) {
        const q = Math.floor(r0 / r1);
        [r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1];
      }
      return r0 === 1 ? norm(s0) : null;
    },
    elements: Array.from({ length: m }, (_, i) => i),
  };
}

/** The field 𝕂 = ℚ(√2, √3, √5) as a ring: every nonzero element is a unit. */
export const FIELD_K: Ring<K> = {
  name: '𝕂',
  zero: K.zero(),
  one: K.rational(1),
  add: (a, b) => a.add(b),
  sub: (a, b) => a.sub(b),
  mul: (a, b) => a.mul(b),
  eq: (a, b) => a.eq(b),
  inverse: (a) => (a.isZero() ? null : a.inv()),
};

/** x ↦ A·x + B. */
export interface AffineMap<R> {
  readonly A: R;
  readonly B: R;
}

const applyAffine = <R>(ring: Ring<R>, F: AffineMap<R>, x: R): R => ring.add(ring.mul(F.A, x), F.B);

/** U^τ for an affine U: (A^τ, B·(1 + A + ⋯ + A^{τ−1})). */
export function composeAffine<R>(ring: Ring<R>, U: AffineMap<R>, horizon: number): AffineMap<R> {
  let F: AffineMap<R> = { A: ring.one, B: ring.zero };
  for (let t = 0; t < horizon; t++) F = { A: ring.mul(U.A, F.A), B: ring.add(ring.mul(U.A, F.B), U.B) };
  return F;
}

export type AffineInstance<R> =
  | {
      readonly outcome: 'verified_construction';
      /** S(y) = α·y + β with α = A⁻¹ and β = −A⁻¹·B. */
      readonly construction: AffineMap<R>;
      readonly construct: (y: R) => R;
      /** A·inverse = 1: then F(S(y)) = y by the ring laws, for every y. */
      readonly certificate: { readonly kind: 'unit'; readonly inverse: R };
    }
  /** A target that no start reaches: there is no construction for the whole family. */
  | { readonly outcome: 'certified_impossibility'; readonly certificate: { readonly kind: 'no_preimage'; readonly target: R } }
  | { readonly outcome: 'unresolved_search'; readonly reason: string };

/** The compiler the investigation derives: for any ring and any affine evolution on it. */
export interface GeneralAffineCompiler {
  readonly law: string;
  instantiate<R>(ring: Ring<R>, F: AffineMap<R>): AffineInstance<R>;
}

const GENERAL_AFFINE: GeneralAffineCompiler = {
  law: 'for F(x) = A·x + B with A a unit, the construction is S(y) = A⁻¹·(y − B)',
  instantiate<R>(ring: Ring<R>, F: AffineMap<R>): AffineInstance<R> {
    const inverse = ring.inverse(F.A);
    if (inverse !== null) {
      const construction = { A: inverse, B: ring.sub(ring.zero, ring.mul(inverse, F.B)) };
      return { outcome: 'verified_construction', construction, construct: (y) => applyAffine(ring, construction, y), certificate: { kind: 'unit', inverse } };
    }
    if (ring.elements) {
      const image = ring.elements.map((x) => applyAffine(ring, F, x));
      const target = ring.elements.find((y) => !image.some((v) => ring.eq(v, y)));
      if (target !== undefined) return { outcome: 'certified_impossibility', certificate: { kind: 'no_preimage', target } };
    } else if (ring.eq(F.A, ring.zero)) {
      return { outcome: 'certified_impossibility', certificate: { kind: 'no_preimage', target: ring.add(F.B, ring.one) } };
    }
    return { outcome: 'unresolved_search', reason: `A is not a unit of ${ring.name}, and no target without a start was found` };
  },
};

/** The independent check of one instance's certificate. */
export function checkAffineInstance<R>(ring: Ring<R>, F: AffineMap<R>, instance: AffineInstance<R>): { accepted: boolean; reason: string } {
  if (instance.outcome === 'verified_construction') {
    const { inverse } = instance.certificate;
    if (!ring.eq(ring.mul(F.A, inverse), ring.one)) return { accepted: false, reason: 'A·inverse is not 1' };
    const beta = ring.sub(ring.zero, ring.mul(inverse, F.B));
    const same = ring.eq(instance.construction.A, inverse) && ring.eq(instance.construction.B, beta);
    return same ? { accepted: true, reason: 'A·A⁻¹ = 1, so F(A⁻¹(y − B)) = y for every y' } : { accepted: false, reason: 'the construction is not A⁻¹(y − B)' };
  }
  if (instance.outcome === 'certified_impossibility') {
    const { target } = instance.certificate;
    if (ring.elements) {
      const reached = ring.elements.some((x) => ring.eq(applyAffine(ring, F, x), target));
      return reached ? { accepted: false, reason: 'a start reaches the target' } : { accepted: true, reason: `none of the ${ring.elements.length} starts reaches the target` };
    }
    const constant = ring.eq(F.A, ring.zero) && !ring.eq(F.B, target);
    return constant ? { accepted: true, reason: 'the evolution is constant and the target is another value' } : { accepted: false, reason: 'the evolution is not a constant that misses the target' };
  }
  return { accepted: false, reason: 'an unresolved search carries no certificate' };
}

export interface AffineDomainCertificate {
  readonly accepted: boolean;
  readonly maxModulus: number;
  /** The rings ℤ/m, m = 2 … maxModulus. */
  readonly rings: number;
  /** Every (A, B) on every ring. */
  readonly instances: number;
  readonly constructions: number;
  readonly impossibilities: number;
  /** Single evaluations F(S(y)) = y, plus certificate checks. */
  readonly checks: number;
}

/** Certify the general compiler by exhaustion on every affine evolution over every ℤ/m up to the bound. */
export function certifyAffineDomain(maxModulus: number): AffineDomainCertificate {
  let [instances, constructions, impossibilities, checks] = [0, 0, 0, 0];
  let accepted = true;
  for (let m = 2; m <= maxModulus; m++) {
    const ring = integersMod(m);
    for (let A = 0; A < m; A++) {
      for (let B = 0; B < m; B++) {
        const F = { A, B };
        const inst = GENERAL_AFFINE.instantiate(ring, F);
        instances++;
        checks++;
        accepted &&= checkAffineInstance(ring, F, inst).accepted;
        if (inst.outcome === 'verified_construction') {
          constructions++;
          for (let y = 0; y < m; y++) {
            checks++;
            accepted &&= applyAffine(ring, F, inst.construct(y)) === y;
          }
        } else if (inst.outcome === 'certified_impossibility') impossibilities++;
        else accepted = false;
      }
    }
  }
  return { accepted, maxModulus, rings: Math.max(0, maxModulus - 1), instances, constructions, impossibilities, checks };
}

/** One compiler as the investigation sees it: an evolution and its construction over a finite ring, both as black boxes. */
export interface ObservedCompiler<R> {
  readonly name: string;
  readonly ring: Ring<R>;
  readonly evolution: (x: R) => R;
  readonly construction: (y: R) => R;
}

export type Investigation =
  | {
      readonly outcome: 'verified_construction';
      readonly shared: 'affine_inverse';
      /** What was found in each compiler, with the number of ring elements each finding was checked on. */
      readonly observed: { readonly name: string; readonly ring: string; readonly evolution: AffineMap<unknown>; readonly construction: AffineMap<unknown>; readonly checked: number }[];
      readonly general: GeneralAffineCompiler;
      readonly certifiedDomain: { readonly exhaustive: AffineDomainCertificate; readonly rule: string };
    }
  | { readonly outcome: 'unresolved_search'; readonly reason: string };

/** Read a black-box function on a finite ring as an affine map, or report the element where it is not one. */
function interpolateAffine<R>(ring: Ring<R>, f: (x: R) => R): { map: AffineMap<R> } | { failsAt: R } {
  const B = f(ring.zero);
  const map = { A: ring.sub(f(ring.one), B), B };
  const failsAt = (ring.elements as readonly R[]).find((x) => !ring.eq(f(x), applyAffine(ring, map, x)));
  return failsAt === undefined ? { map } : { failsAt };
}

/**
 * The higher-order step. For each compiler: confirm it is a compiler (F(S(y)) = y on its whole ring),
 * read F and S as affine maps, and confirm S is A⁻¹(y − B). If every compiler fits, return the
 * general compiler and its certified domain. Anything else is an unresolved search that names the compiler.
 */
export function investigateCompilers(compilers: readonly ObservedCompiler<any>[], opts: { maxModulus?: number } = {}): Investigation {
  if (compilers.length < 2) return { outcome: 'unresolved_search', reason: 'at least two compilers are needed to show a shared structure' };
  const observed = [];
  for (const c of compilers) {
    const ring: Ring<unknown> = c.ring;
    if (!ring.elements) return { outcome: 'unresolved_search', reason: `${c.name}: a black-box compiler can be examined only on a finite ring` };
    const broken = ring.elements.find((y) => !ring.eq(c.evolution(c.construction(y)), y));
    if (broken !== undefined) return { outcome: 'unresolved_search', reason: `${c.name} is not a certified compiler: its construction does not reach the target ${String(broken)}` };
    const F = interpolateAffine(ring, c.evolution);
    if ('failsAt' in F) return { outcome: 'unresolved_search', reason: `${c.name}: the evolution is not affine (at ${String(F.failsAt)})` };
    const S = interpolateAffine(ring, c.construction);
    if ('failsAt' in S) return { outcome: 'unresolved_search', reason: `${c.name}: the construction is not affine (at ${String(S.failsAt)})` };
    const inst = GENERAL_AFFINE.instantiate(ring, F.map);
    if (inst.outcome !== 'verified_construction' || !ring.eq(inst.construction.A, S.map.A) || !ring.eq(inst.construction.B, S.map.B)) {
      return { outcome: 'unresolved_search', reason: `${c.name}: the construction is not A⁻¹(y − B)` };
    }
    observed.push({ name: c.name, ring: ring.name, evolution: F.map, construction: S.map, checked: ring.elements.length });
  }
  const exhaustive = certifyAffineDomain(opts.maxModulus ?? 16);
  if (!exhaustive.accepted) return { outcome: 'unresolved_search', reason: 'the general compiler did not pass its exhaustive check' };
  return {
    outcome: 'verified_construction',
    shared: 'affine_inverse',
    observed,
    general: GENERAL_AFFINE,
    certifiedDomain: {
      exhaustive,
      rule: `every affine evolution F(x) = A·x + B over a commutative ring where A is a unit: checked on every case in ℤ/2 … ℤ/${exhaustive.maxModulus}, and beyond that by A·A⁻¹ = 1`,
    },
  };
}
