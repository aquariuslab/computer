// Authored by: @greebledmind
/**
 * The Ars Hermetica intention compiler (§§60–72): the restricted instruction algebra on 𝕂,
 * constructive reachability, inverse construction, the three outcomes, linear control,
 * integer relations and nested inheritance. Each case is the paper's own where it gives one.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { K, Q } from '../src/kField.js';
import {
  ConstructionRegistry,
  GENERATORS,
  PHI,
  admissibleInitialStates,
  affineForm,
  applyInstruction,
  arsCoordinates,
  certifyAffineReachability,
  checkFamily,
  checkImpossibility,
  checkIntegerObstruction,
  compileIntention,
  controllabilityMatrix,
  delegate,
  executeExact,
  executeTrace,
  fromArsCoordinates,
  holds,
  interactionFrequency,
  inverseConstruction,
  inverseWord,
  ratioForResonance,
  realizeControl,
  realizeIntegerRelation,
  realizeIntention,
  resonanceWithin,
  simulateControl,
  smithNormalForm,
  solveQuadratic,
  trajectory,
  type Cavity,
  type Intention,
  type Generator,
  type Instruction,
} from '../src/intention.js';

const q = (n: number, d = 1) => Q.of(n, d);
const SQRT2 = K.basis(1);
const SQRT3 = K.basis(2);
const SQRT6 = K.basis(3);
const tr = (n: number, d = 1): Instruction => ({ op: 'translate', q: q(n, d) });
const sc = (r: Generator): Instruction => ({ op: 'scale', r });
const isc = (r: Generator): Instruction => ({ op: 'inverse_scale', r });
const label = (i: Instruction) => (i.op === 'translate' ? `translate ${i.q}` : `${i.op} ${i.r}`);
/** §64: y* = √6 + φ/2 − 1/3. */
const Y64 = SQRT6.add(PHI.scale(q(1, 2))).sub(K.rational(q(1, 3)));
/** An element whose eight coordinates in the paper's basis are all nonzero. */
const FULL = fromArsCoordinates([q(1, 7), q(-2), q(3, 5), q(4), q(-5, 3), q(6), q(7, 2), q(-8, 9)]);

describe('Ars §62: exact representation and the restricted instruction algebra', () => {
  it('φ satisfies c² = c + 1 and is (1 + √5)/2', () => {
    assert.ok(PHI.mul(PHI).eq(PHI.add(K.rational(1))));
    assert.ok(PHI.scale(q(2)).sub(K.rational(1)).eq(K.basis(4)));
  });

  it('coordinates in the basis (1, a, b, ab, c, ac, bc, abc) with c = φ are unique and round-trip', () => {
    assert.deepEqual(arsCoordinates(Y64).map(String), ['-1/3', '0', '0', '1', '1/2', '0', '0', '0']);
    assert.ok(fromArsCoordinates(arsCoordinates(FULL)).eq(FULL));
    // the basis elements themselves: abc = √6·φ
    const e = (i: number) => fromArsCoordinates(Array.from({ length: 8 }, (_, j) => q(i === j ? 1 : 0)));
    assert.ok(e(3).eq(SQRT6));
    assert.ok(e(4).eq(PHI));
    assert.ok(e(7).eq(SQRT6.mul(PHI)));
  });

  it('the generators are 4/3, 3/2, φ, √2 and √3', () => {
    assert.ok(GENERATORS['4/3'].eq(K.rational(q(4, 3))));
    assert.ok(GENERATORS['3/2'].eq(K.rational(q(3, 2))));
    assert.ok(GENERATORS.phi.eq(PHI));
    assert.ok(GENERATORS.sqrt2.eq(SQRT2));
    assert.ok(GENERATORS.sqrt3.eq(SQRT3));
  });

  it('every primitive transformation is a bijection of 𝕂: its inverse instruction undoes it', () => {
    const all: Instruction[] = [tr(5, 7), tr(-3), ...(['4/3', '3/2', 'phi', 'sqrt2', 'sqrt3'] as const).flatMap((r) => [sc(r), isc(r)])];
    for (const ins of all) {
      const [inv] = inverseWord([ins]);
      assert.ok(applyInstruction(inv, applyInstruction(ins, FULL)).eq(FULL), label(ins));
      assert.ok(applyInstruction(ins, applyInstruction(inv, FULL)).eq(FULL), label(ins));
    }
  });
});

describe('Ars §§63–65: constructive reachability and compile_intention', () => {
  it('§64: the target √6 + φ/2 − 1/3 is reached exactly from 0', () => {
    const p = compileIntention(K.zero(), Y64);
    assert.ok(executeExact(p, K.zero()).eq(Y64));
    // three nonzero coordinates: 1 (one translation), ab (2 + 1 + 2), c (1 + 1 + 1)
    assert.equal(p.length, 9);
  });

  it("§64: the paper's own word p = T(−1/3) ∘ (D_c T(1/2) D_c⁻¹) ∘ (D_ab T(1) D_ab⁻¹) passes through 0 → √6 → √6 + φ/2 → y*", () => {
    const first: Instruction[] = [isc('sqrt3'), isc('sqrt2'), tr(1), sc('sqrt2'), sc('sqrt3')];
    const second: Instruction[] = [isc('phi'), tr(1, 2), sc('phi')];
    const third: Instruction[] = [tr(-1, 3)];
    const s1 = executeExact(first, K.zero());
    const s2 = executeExact(second, s1);
    const s3 = executeExact(third, s2);
    assert.ok(s1.eq(SQRT6));
    assert.ok(s2.eq(SQRT6.add(PHI.scale(q(1, 2)))));
    assert.ok(s3.eq(Y64));
    // every intermediate state of the full word is an element of 𝕂 (exact, eight rational coordinates)
    assert.equal(executeTrace([...first, ...second, ...third], K.zero()).length, 10);
  });

  it('§63: a displacement with all eight coordinates nonzero compiles in exactly 2·12 + 8 = 32 instructions', () => {
    const p = compileIntention(K.zero(), FULL);
    assert.equal(p.length, 32);
    assert.ok(executeExact(p, K.zero()).eq(FULL));
  });

  it('§63: zero coefficients are omitted, and the word depends only on target − initial', () => {
    assert.equal(compileIntention(FULL, FULL).length, 0);
    const p = compileIntention(FULL, FULL.add(SQRT2));
    assert.equal(p.length, 3);
    assert.ok(executeExact(p, FULL).eq(FULL.add(SQRT2)));
    // the same word is the same translation from any other start
    assert.ok(executeExact(p, Y64).eq(Y64.add(SQRT2)));
  });

  it('a compiled word followed by its inverse word returns the initial state, with nothing stored', () => {
    for (const [x0, y] of [[K.zero(), Y64], [FULL, Y64], [Y64, FULL]] as const) {
      const p = compileIntention(x0, y);
      assert.ok(executeExact(inverseWord(p), executeExact(p, x0)).eq(x0));
      // the inverse word undoes the word from any state, not only the one it was compiled for
      assert.ok(executeExact(inverseWord(p), executeExact(p, SQRT3)).eq(SQRT3));
    }
  });
});

describe('Ars §66: fixed programs and desired endstates', () => {
  it('a compiled word has the affine form x ↦ x + (target − initial)', () => {
    const { A, B } = affineForm(compileIntention(SQRT2, Y64));
    assert.ok(A.eq(K.rational(1)));
    assert.ok(B.eq(Y64.sub(SQRT2)));
  });

  it('x₀ = (y* − B)/A recovers the initial construction from the program and the terminal state alone', () => {
    const word: Instruction[] = [sc('phi'), tr(1, 2), sc('sqrt2'), isc('3/2'), tr(-4, 5)];
    const { A, B } = affineForm(word);
    // F(x) = (2/3)·√2·(φx + 1/2) − 4/5
    assert.ok(A.eq(SQRT2.mul(PHI).scale(q(2, 3))));
    assert.ok(B.eq(SQRT2.scale(q(1, 3)).sub(K.rational(q(4, 5)))));
    for (const y of [Y64, FULL, K.zero()]) {
      const x0 = inverseConstruction(word, y);
      assert.ok(executeExact(word, x0).eq(y));
    }
  });
});

const equals = (value: K) => ({ kind: 'equals', value }) as const;
const free = (fixed: readonly (Q | null)[]) => ({ kind: 'coordinates', fixed }) as const;
const mod = (x: number, m: number) => ((x % m) + m) % m;
const Z16 = Array.from({ length: 16 }, (_, i) => i);

describe('Ars §60: intention as a freely selected boundary (finite state space)', () => {
  const U = (x: number) => mod(3 * x + 1, 16);

  it('Ω = P⁻¹(1) ∩ (U^τ)⁻¹(Q⁻¹(1)) for U(x) = 3x + 1 mod 16, τ = 2, terminal value 7 is {11}', () => {
    const omega = admissibleInitialStates({ states: Z16, step: U, horizon: 2, P: () => true, Q: (x) => x === 7 });
    assert.deepEqual(omega, [11]);
    assert.deepEqual(trajectory(U, 11, 2), [11, 2, 7]);
  });

  it('an initial predicate restricts Ω, and several elements leave freedom of construction', () => {
    const even = admissibleInitialStates({ states: Z16, step: U, horizon: 2, P: () => true, Q: (x) => x % 2 === 0 });
    assert.equal(even.length, 8);
    const none = admissibleInitialStates({ states: Z16, step: U, horizon: 2, P: (x) => x < 8, Q: (x) => x === 7 });
    assert.deepEqual(none, []);
  });

  it('an empty Ω is an unrealizable intention: 2x mod 16 never ends on an odd value', () => {
    const omega = admissibleInitialStates({ states: Z16, step: (x) => mod(2 * x, 16), horizon: 3, P: () => true, Q: (x) => x === 5 });
    assert.deepEqual(omega, []);
  });
});

describe('Ars §61: from individual solutions to construction principles', () => {
  const U2 = (x: number) => mod(3 * mod(3 * x + 1, 16) + 1, 16);

  it('x₀(y) = 9(y − 4) mod 16 solves the whole sixteen-element family', () => {
    const v = checkFamily(Z16, (y, x: number) => U2(x) === y, (y) => mod(9 * (y - 4), 16));
    assert.deepEqual(v, { accepted: true, checked: 16 });
    assert.equal(mod(9 * (7 - 4), 16), 11);
  });

  it('negative_control: a construction that is wrong on part of the family is refused with the first parameter it fails on', () => {
    const v = checkFamily(Z16, (y, x: number) => U2(x) === y, (y) => mod(9 * (y - 3), 16));
    assert.equal(v.accepted, false);
    assert.equal(v.checked, 1);
    assert.equal(v.accepted === false && v.counterexample, 0);
  });
});

describe('Ars §§60, 66, 71: realizing an intention (P, Q, 𝒜, B) over 𝕂 with three distinct outcomes', () => {
  const check = (i: Intention, r: ReturnType<typeof realizeIntention>) => {
    assert.equal(r.outcome, 'verified_construction');
    if (r.outcome !== 'verified_construction') throw new Error('unreachable');
    assert.ok(holds(i.P, r.x0), 'P(x₀)');
    assert.ok(holds(i.Q, executeExact(r.program, r.x0)), 'Q(p(x₀))');
    assert.equal(r.cost, r.program.length);
    assert.ok(r.cost <= i.budget, 'C(x₀, p) ≤ B');
    return r;
  };

  it('verified construction: the §64 intention within the §63 bound', () => {
    const i: Intention = { P: equals(K.zero()), Q: equals(Y64), budget: 32 };
    const r = check(i, realizeIntention(i, { searchLimit: 200 }));
    assert.ok(r.cost <= 9);
  });

  it('§64 again: the shortest word for √6 + φ/2 − 1/3 has 7 instructions, two fewer than the construction, and no word is shorter', () => {
    const i: Intention = { P: equals(K.zero()), Q: equals(Y64), budget: 32 };
    const r = check(i, realizeIntention(i, { searchLimit: 500_000 }));
    assert.equal(r.cost, 7);
    assert.equal(r.minimal, true);
    assert.equal(r.method, 'search');
    // one such word: 0 → 1 → φ → √6·φ → √6·φ + 1/2 → √6 + φ/2 − 1/2 → √6 + φ/2 − 1/3
    const byHand: Instruction[] = [tr(1), sc('phi'), sc('sqrt2'), sc('sqrt3'), tr(1, 2), isc('phi'), tr(1, 6)];
    assert.ok(executeExact(byHand, K.zero()).eq(Y64));
  });

  it('the search finds a word shorter than the conjugation construction: 1 → √2 is one dilation', () => {
    const i: Intention = { P: equals(K.rational(1)), Q: equals(SQRT2), budget: 32 };
    const r = check(i, realizeIntention(i));
    assert.equal(compileIntention(K.rational(1), SQRT2).length, 4);
    assert.deepEqual(r.program, [{ op: 'scale', r: 'sqrt2' }]);
    assert.equal(r.minimal, true);
  });

  it('initial construction and program are selected jointly: a free rational start needs no program', () => {
    const rationalOnly = free([null, q(0), q(0), q(0), q(0), q(0), q(0), q(0)]);
    const i: Intention = { P: rationalOnly, Q: equals(K.rational(q(5, 7))), budget: 4 };
    const r = check(i, realizeIntention(i));
    assert.equal(r.cost, 0);
    assert.ok(r.x0.eq(K.rational(q(5, 7))));
  });

  it('a terminal predicate that is a set: "the √6 coordinate is 1" is reached from 0 in three instructions and no fewer', () => {
    const i: Intention = { P: equals(K.zero()), Q: free([null, null, null, q(1), null, null, null, null]), budget: 32 };
    const r = check(i, realizeIntention(i));
    assert.equal(r.cost, 3);
    assert.equal(r.minimal, true);
  });

  it('certified impossibility by exhaustion: no word of length ≤ 1 takes 0 to √2, and length 2 does', () => {
    const one = realizeIntention({ P: equals(K.zero()), Q: equals(SQRT2), budget: 1 });
    assert.equal(one.outcome, 'certified_impossibility');
    assert.ok(one.outcome === 'certified_impossibility' && one.certificate.kind === 'exhaustive_search');
    const i2: Intention = { P: equals(K.zero()), Q: equals(SQRT2), budget: 2 };
    assert.equal(check(i2, realizeIntention(i2)).cost, 2);
  });

  it('§63: restricting the instruction family reduces the reachable set — √3 is unreachable from 0 with only √2 dilations, at any budget', () => {
    const i: Intention = { P: equals(K.zero()), Q: equals(SQRT3), generators: ['sqrt2', '3/2'], budget: 1000 };
    const r = realizeIntention(i);
    assert.equal(r.outcome, 'certified_impossibility');
    if (r.outcome !== 'certified_impossibility') throw new Error('unreachable');
    assert.equal(r.certificate.kind, 'invariant_subspace');
    assert.equal(checkImpossibility(i, r.certificate).accepted, true);
    // negative_control: the same certificate does not certify an intention it does not fit
    const reachable: Intention = { ...i, Q: equals(SQRT2) };
    assert.equal(checkImpossibility(reachable, r.certificate).accepted, false);
    // and with √3 permitted again the intention is realized
    const again: Intention = { ...i, generators: ['sqrt2', 'sqrt3'], budget: 32 };
    check(again, realizeIntention(again));
  });

  it('unresolved search: under the construction length with the search limit reached, the answer is neither of the other two', () => {
    const r = realizeIntention({ P: equals(K.zero()), Q: equals(FULL), budget: 31 }, { searchLimit: 50 });
    assert.equal(r.outcome, 'unresolved_search');
    assert.ok(r.outcome === 'unresolved_search' && r.shapesExamined >= 50);
  });
});

describe('Ars §67: linear control over the field', () => {
  const k = (n: number, d = 1) => K.rational(q(n, d));
  const dot = (a: readonly K[], b: readonly K[]) => a.reduce((s, x, i) => s.add(x.mul(b[i])), K.zero());

  it("the paper's example x(t+1) = x(t) + u(t), two controls: all realizations are (v, y* − v)", () => {
    const A = [[k(1)]];
    const B = [[k(1)]];
    const r = realizeControl(A, B, [K.zero()], [Y64], 2);
    assert.equal(r.outcome, 'verified_construction');
    if (r.outcome !== 'verified_construction') throw new Error('unreachable');
    assert.equal(r.rank, 1);
    assert.equal(r.fiberDimension, 1); // mT − rank
    assert.equal(r.kernel.length, 1);
    for (const v of [K.zero(), SQRT2, PHI, FULL]) {
      const u = r.controls.map((ut, t) => ut.map((x, j) => x.add(v.mul(r.kernel[0][t][j]))));
      assert.ok(u[0][0].add(u[1][0]).eq(Y64));
      assert.ok(simulateControl(A, B, [K.zero()], u)[0].eq(Y64));
    }
  });

  it('rank n: every field-valued endstate is reachable, also with field-valued coefficients', () => {
    const A = [[K.zero(), k(1)], [SQRT2, PHI]];
    const B = [[K.zero()], [k(1)]];
    const C = controllabilityMatrix(A, B, 2);
    assert.ok(C[0][0].eq(k(1)) && C[0][1].isZero() && C[1][0].eq(PHI) && C[1][1].eq(k(1)));
    const x0 = [SQRT3, k(-2, 3)];
    for (const target of [[Y64, FULL], [K.zero(), K.zero()], [SQRT6, PHI]]) {
      const r = realizeControl(A, B, x0, target, 2);
      assert.equal(r.outcome, 'verified_construction');
      if (r.outcome !== 'verified_construction') throw new Error('unreachable');
      assert.equal(r.rank, 2);
      assert.equal(r.fiberDimension, 0);
      const end = simulateControl(A, B, x0, r.controls);
      assert.ok(end[0].eq(target[0]) && end[1].eq(target[1]));
    }
  });

  it('certified impossibility: an uncontrolled coordinate, with a left vector λ, λ·C = 0 and λ·(y* − Aᵀx₀) ≠ 0', () => {
    const A = [[k(1), K.zero()], [K.zero(), k(1)]];
    const B = [[k(1)], [K.zero()]];
    const x0 = [K.zero(), K.zero()];
    const target = [SQRT2, PHI];
    const r = realizeControl(A, B, x0, target, 3);
    assert.equal(r.outcome, 'certified_impossibility');
    if (r.outcome !== 'certified_impossibility') throw new Error('unreachable');
    const lambda = r.certificate.lambda;
    const C = controllabilityMatrix(A, B, 3);
    for (let j = 0; j < C[0].length; j++) assert.ok(dot(lambda, C.map((row) => row[j])).isZero());
    assert.ok(!dot(lambda, target).isZero());
    // the same system reaches a target whose second coordinate is the uncontrolled start
    assert.equal(realizeControl(A, B, x0, [SQRT2, K.zero()], 3).outcome, 'verified_construction');
  });
});

describe('Ars §68: exact integer relations among clock frequencies', () => {
  const k = (n: number, d = 1) => K.rational(q(n, d));
  const golden = [k(1), PHI.inv(), PHI.inv().mul(PHI.inv())];
  const harmonic = [k(1), k(2, 3), k(4, 9)];
  const matMul = (X: bigint[][], Y: bigint[][]) => X.map((row) => Y[0].map((_, j) => row.reduce((s, x, i) => s + x * Y[i][j], 0n)));
  const det3 = (M: bigint[][]) =>
    M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);

  it('Smith normal form: U·A·V = D with unimodular U and V and d₁ | d₂ | d₃', () => {
    const A = [[2n, 4n, 4n], [-6n, 6n, 12n], [10n, -4n, -16n]];
    const { U, D, V } = smithNormalForm(A);
    assert.deepEqual(matMul(matMul(U, A), V), D);
    assert.deepEqual(D, [[2n, 0n, 0n], [0n, 6n, 0n], [0n, 0n, 12n]]);
    assert.ok([1n, -1n].includes(det3(U)) && [1n, -1n].includes(det3(V)));
  });

  it('a target frequency is realized by integer phase coefficients: 3 + 2√2 from (1, √2) is m = (3, 2)', () => {
    const r = realizeIntegerRelation([k(1), SQRT2], k(3).add(SQRT2.scale(q(2))));
    assert.equal(r.outcome, 'verified_construction');
    assert.ok(r.outcome === 'verified_construction');
    assert.deepEqual(r.m, [3n, 2n]);
    assert.deepEqual(r.lattice, []);
  });

  it('target zero: a nonzero integer kernel vector certifies an exact resonance; the golden kernel is ±(1, −1, −1)', () => {
    const r = realizeIntegerRelation(golden, K.zero());
    assert.ok(r.outcome === 'verified_construction');
    assert.equal(r.lattice.length, 1);
    const [v] = r.lattice;
    assert.deepEqual(v[0] > 0n ? v : v.map((x) => -x), [1n, -1n, -1n]);
    assert.ok(interactionFrequency(golden, v).isZero());
  });

  it('every solution is the particular one plus the kernel lattice', () => {
    const target = k(5).add(PHI.inv().scale(q(-2)));
    const r = realizeIntegerRelation(golden, target);
    assert.ok(r.outcome === 'verified_construction');
    assert.ok(interactionFrequency(golden, r.m).eq(target));
    for (const t of [-3n, 1n, 7n]) {
      const m = r.m.map((x, i) => x + t * r.lattice[0][i]);
      assert.ok(interactionFrequency(golden, m).eq(target));
    }
  });

  it('certified impossibility: 1/2 is not an integer combination of (1, √2), and √3 is not a rational one', () => {
    for (const target of [k(1, 2), SQRT3, k(1).add(SQRT2.scale(q(1, 3)))]) {
      const freqs = [k(1), SQRT2];
      const r = realizeIntegerRelation(freqs, target);
      assert.equal(r.outcome, 'certified_impossibility');
      assert.ok(r.outcome === 'certified_impossibility');
      assert.equal(checkIntegerObstruction(freqs, target, r.certificate.lambda).accepted, true);
      // negative_control: the same λ does not refuse a target that is realizable
      assert.equal(checkIntegerObstruction(freqs, k(3).add(SQRT2), r.certificate.lambda).accepted, false);
    }
  });

  it('with more than eight frequencies a nonzero integer resonance always exists', () => {
    const nine = [k(1), SQRT2, SQRT3, SQRT6, PHI, SQRT2.mul(PHI), SQRT3.mul(PHI), SQRT6.mul(PHI), FULL];
    const r = realizeIntegerRelation(nine, K.zero());
    assert.ok(r.outcome === 'verified_construction');
    assert.ok(r.lattice.length >= 1);
    for (const v of r.lattice) {
      assert.ok(v.some((x) => x !== 0n));
      assert.ok(interactionFrequency(nine, v).isZero());
    }
  });

  it('a bound on the phase coefficients can exclude a resonance from the permitted domain', () => {
    assert.equal(resonanceWithin(harmonic, 1), null);
    const m = resonanceWithin(harmonic, 3);
    assert.ok(m !== null && m.some((x) => x !== 0n) && interactionFrequency(harmonic, m).isZero());
    assert.ok(resonanceWithin(golden, 1) !== null);
  });
});

describe('Ars §69: choosing geometry from the desired invariant', () => {
  const k = (n: number, d = 1) => K.rational(q(n, d));

  it('the intention f₀ − f₁ − f₂ = 0 for (1, r⁻¹, r⁻²) constructs r = φ, the unique positive root of r² − r − 1', () => {
    const r = ratioForResonance([1n, -1n, -1n]);
    assert.ok(r.outcome === 'verified_construction');
    assert.equal(r.positive.length, 1);
    assert.ok(r.positive[0].eq(PHI));
    const f = [k(1), PHI.inv(), PHI.inv().mul(PHI.inv())];
    assert.ok(interactionFrequency(f, [1n, -1n, -1n]).isZero());
  });

  it('under r = 3/2 the residual is 1 − 2/3 − 4/9 = −1/9: that configuration does not realize the invariant', () => {
    assert.ok(interactionFrequency([k(1), k(2, 3), k(4, 9)], [1n, -1n, -1n]).eq(k(-1, 9)));
  });

  it('§71: x² = 7 has no solution in 𝕂 — a certified impossibility; x² = 6 and x² = 8 have solutions', () => {
    const seven = solveQuadratic(q(1), q(0), q(-7));
    assert.ok(seven.outcome === 'certified_impossibility' && seven.certificate.kind === 'square_class');
    assert.equal(seven.certificate.squarefree, 7n);
    assert.ok(seven.certificate.factor.mul(seven.certificate.factor).mul(q(7)).eq(q(28))); // discriminant 28 = 2²·7
    const six = solveQuadratic(q(1), q(0), q(-6));
    assert.ok(six.outcome === 'verified_construction' && six.positive[0].eq(SQRT6));
    const eight = solveQuadratic(q(1), q(0), q(-8));
    assert.ok(eight.outcome === 'verified_construction' && eight.positive[0].eq(SQRT2.scale(q(2))));
    assert.equal(solveQuadratic(q(1), q(0), q(1)).outcome, 'certified_impossibility'); // 𝕂 is a real field
  });

  it('a ratio intention of higher degree is an unresolved search, not an impossibility', () => {
    assert.equal(ratioForResonance([1n, -1n, -1n, -1n]).outcome, 'unresolved_search');
  });
});

describe('Ars §70: constraint inheritance and recursive specialization', () => {
  const affine = (m: number) => (x: number) => mod(3 * x + 1, m);
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);
  const root: Cavity<number> = { address: 'w', states: Z16, step: affine(16), horizon: 2, P: () => true, Q: (x) => x === 7 };

  it('the child predicate is the parent predicate after the interpretation map: Q_wv = Q_w ∘ E_wv', () => {
    const child = delegate(root, { label: 'v', states: range(32), step: affine(32), interpret: (x) => x % 16 });
    assert.equal(child.cavity.address, 'wv');
    for (const x of range(32)) assert.equal(child.cavity.Q(x), root.Q(x % 16));
  });

  it('when the map preserves the dynamics, every child realization interprets to a parent realization, at any depth', () => {
    const child = delegate(root, { label: 'v', states: range(32), step: affine(32), interpret: (x) => x % 16 });
    const grandchild = delegate(child.cavity, { label: 'u', states: range(64), step: affine(64), interpret: (x) => x % 32 });
    assert.equal(child.synchronized, true);
    assert.equal(grandchild.synchronized, true);
    assert.equal(grandchild.cavity.address, 'wvu');
    assert.deepEqual(admissibleInitialStates(root), [11]);
    assert.deepEqual(admissibleInitialStates(child.cavity), [11, 27]);
    assert.deepEqual(admissibleInitialStates(grandchild.cavity), [11, 27, 43, 59]);
    for (const x of admissibleInitialStates(grandchild.cavity)) assert.equal(child.interpret(grandchild.interpret(x)), 11);
  });

  it('negative_control: a map that does not preserve the dynamics is reported, and its realizations do not transfer', () => {
    const skew = delegate(root, { label: 'x', states: range(32), step: affine(32), interpret: (x) => (x + 1) % 16 });
    assert.equal(skew.synchronized, false);
    const omega = admissibleInitialStates(skew.cavity);
    assert.ok(omega.length > 0 && omega.every((x) => skew.interpret(x) !== 11));
  });
});

describe('Ars §§70–71: a registry of certified, reusable constructions', () => {
  const U2 = (x: number) => mod(9 * x + 4, 16);

  it('a construction is installed only after the check accepts it, and is then reused without a search', () => {
    const reg = new ConstructionRegistry();
    const bad = reg.admitFamily('two-step-mod-16', Z16, (y, x: number) => U2(x) === y, (y) => mod(9 * (y - 3), 16));
    assert.equal(bad.accepted, false);
    assert.equal(reg.has('two-step-mod-16'), false);
    const good = reg.admitFamily('two-step-mod-16', Z16, (y, x: number) => U2(x) === y, (y) => mod(9 * (y - 4), 16));
    assert.equal(good.accepted, true);
    assert.equal(reg.size, 1);
    assert.equal(reg.construct<number, number>('two-step-mod-16', 7), 11);
    assert.deepEqual(reg.entries().map((e) => [e.name, e.checked]), [['two-step-mod-16', 16]]);
  });

  it('a parameter outside the certified domain is refused: the certificate does not cover it', () => {
    const reg = new ConstructionRegistry();
    reg.admitFamily('two-step-mod-16', Z16, (y, x: number) => U2(x) === y, (y) => mod(9 * (y - 4), 16));
    assert.throws(() => reg.construct('two-step-mod-16', 23), /certified domain/);
    assert.throws(() => reg.construct('unknown-family', 1), /not in the registry/);
  });

  it('§63 as a registered compiler: the eight basis words are checked exactly, V_i(1) = translation by b_i', () => {
    const cert = certifyAffineReachability();
    assert.equal(cert.accepted, true);
    assert.equal(cert.checked, 8);
    const reg = new ConstructionRegistry();
    assert.equal(reg.admitAffineReachability().accepted, true);
    const p = reg.construct<{ initial: K; target: K }, Instruction[]>('affine-reachability', { initial: SQRT3, target: Y64 });
    assert.ok(executeExact(p, SQRT3).eq(Y64));
  });
});

// ── the same compiler, written in C and run under the RV32 word law on particle memory ──

import { findToolchain } from '../src/softspaceRun.js';
import { INTENTION_COMPILER_C, compileIntentionInSoftspace, executeWordInSoftspace, formatWord } from '../src/softspaceIntention.js';

const haveClang = !!findToolchain().clang;

describe('Ars §65 in softspace: compile_intention as a program under the RV32 word law', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('§64: the word constructed in softspace is the word constructed on the host, and it reaches the target', async () => {
    const r = await compileIntentionInSoftspace(K.zero(), Y64);
    assert.ok(r.inDomain);
    assert.equal(formatWord(r.program), formatWord(compileIntention(K.zero(), Y64)));
    assert.ok(r.final.eq(Y64));
    assert.ok(r.returned.eq(K.zero()), 'the inverse word, run in softspace, returns the initial state');
    // Highwayman: the word leaves softspace as a payload bound by one verified 88-byte frame
    assert.equal(r.egress.verified, true, r.egress.reason);
    assert.equal(r.egress.frameBytes, 88);
    assert.equal(r.egress.intermediateEgressBytes, 0);
    assert.equal(r.run.output.length, r.egress.payloadBytes);
    // softspace storage: ParticleMemory under the word law, or the Pass-H vault of the native substrate law
    assert.match(r.run.ledger.memory, /ParticleMemory|SsVault: \d+ Particle16 carriers at rest/);
    assert.equal(r.run.ledger.rewind.exact, true);
  });

  it('§63: all eight coordinates, 32 instructions, from a start that is not zero', async () => {
    const r = await compileIntentionInSoftspace(Y64, FULL);
    assert.ok(r.inDomain);
    assert.equal(r.program.length, 32);
    assert.equal(formatWord(r.program), formatWord(compileIntention(Y64, FULL)));
    assert.ok(r.final.eq(FULL));
    assert.ok(r.returned.eq(Y64));
    assert.equal(r.run.ledger.rewind.exact, true);
  });

  it('any word of the instruction family runs in softspace with the result of exact execution on the host', async () => {
    const word: Instruction[] = [sc('phi'), tr(1, 2), sc('sqrt2'), isc('3/2'), tr(-4, 5), isc('phi'), sc('4/3'), isc('sqrt3'), sc('3/2'), isc('4/3'), isc('sqrt2'), sc('sqrt3')];
    const r = await executeWordInSoftspace(word, FULL);
    assert.ok(r.inDomain);
    assert.ok(r.final.eq(executeExact(word, FULL)));
    assert.ok(r.returned.eq(FULL));
    assert.equal(r.run.ledger.rewind.exact, true);
  });

  it('the softspace program is 32-bit only (owner, 2026-12-12); the 64-bit words of the frame\'s hash are in the run\'s egress, not in the program', () => {
    assert.doesNotMatch(INTENTION_COMPILER_C, /long long|i64|int64|hwm_u64/);
  });

  it('32-bit words are the domain of the program: work outside it gets the answer "outside the domain" in a verified frame, and nothing wraps', async () => {
    const big = K.rational(Q.of(2_000_000_000));
    // the request fits, a step of the work does not: softspace itself says so, in a frame
    const a = await compileIntentionInSoftspace(big.neg(), big);
    assert.ok(!a.inDomain);
    assert.equal(a.where, 'run');
    assert.equal(a.egress?.verified, true);
    assert.equal(a.run?.ledger.rewind.exact, true);
    const b = await executeWordInSoftspace([tr(2_000_000_000), sc('3/2')], big);
    assert.ok(!b.inDomain);
    assert.equal(b.where, 'run');
    // the request does not fit a word: it is not sent
    const c = await compileIntentionInSoftspace(K.zero(), K.rational(Q.of(2n ** 40n)));
    assert.ok(!c.inDomain);
    assert.equal(c.where, 'request');
    assert.match(c.reason, /32-bit domain/);
  });
});
