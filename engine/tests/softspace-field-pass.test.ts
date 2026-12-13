// Authored by: @greebledmind
/**
 * The word-shape form of the pass: the search of `aq intention` for the shortest word over
 * 𝕂 = ℚ(√2, √3, φ), with every word shape as one element.
 *
 * A shape is a word with its translation operands left open. It realizes (P, Q) when a rational
 * linear system has a solution. The pass decides that for each shape by the structure of the
 * field: each dilation product is 2^x·3^y·√2^d·√3^e·φ^c, so the system splits into four planes,
 * and each plane asks at most one equation between 32-bit rationals. An equation is decided
 * exactly by its residues modulo 19 primes below 2¹⁶ (every product fits a 32-bit word).
 *
 * The oracle here is the host's own solver (`solveWordShape`): Gauss elimination over ℚ with
 * unbounded integers, on the shapes of the host's own generator. It shares no code with the pass.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { metalAffinePassAvailable, runAffinePass, type PassRequest } from '../src/affinePass.js';
import {
  FIELD_MODULI,
  FIELD_MODULI_USED,
  FIELD_PASS_MAX_LENGTH,
  fieldHeightBound,
  fieldShapeAt,
  fieldShapeCounts,
  fieldShapeTotal,
  type FieldAnswer,
  type FieldCase,
} from '../src/fieldPass.js';
import { ALL_GENERATORS, endPieces, fromArsCoordinates, solveWordShape, startPieces, wordShapes, type EndPiece, type Generator, type ShapeLetter, type StartPiece, type StatePredicate } from '../src/intention.js';
import { fieldCase } from '../src/intentionPass.js';
import { Q } from '../src/kField.js';

const BACKENDS: readonly ('reference' | 'metal')[] = metalAffinePassAvailable().available ? ['reference', 'metal'] : ['reference'];

function seeded(seed: number): (below: number) => number {
  let a = seed >>> 0;
  return (below) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

/** An element of 𝕂 from its coordinates in (1, a, b, ab, c, ac, bc, abc), each "n/d" or an integer. */
const el = (...c: (number | string)[]) =>
  fromArsCoordinates(Array.from({ length: 8 }, (_, i) => {
    const v = c[i] ?? 0;
    if (typeof v === 'number') return Q.of(v, 1);
    const [n, d] = v.split('/');
    return Q.of(BigInt(n), BigInt(d ?? '1'));
  }));
const equals = (...c: (number | string)[]): StatePredicate => ({ kind: 'equals', value: el(...c) });
const coords = (...c: (number | string | null)[]): StatePredicate => ({
  kind: 'coordinates',
  fixed: Array.from({ length: 8 }, (_, i) => {
    const v = c[i];
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Q.of(v, 1);
    const [n, d] = v.split('/');
    return Q.of(BigInt(n), BigInt(d ?? '1'));
  }),
});

interface Statement { readonly name: string; readonly P: StatePredicate; readonly Q: StatePredicate; readonly gens: readonly Generator[] }

/** The host's decision for one shape: the first pair of pieces that has a rational solution, or null. */
function hostPair(shape: readonly ShapeLetter[], gens: readonly Generator[], starts: readonly StartPiece[], ends: readonly EndPiece[]): number | null {
  for (let s = 0; s < starts.length; s++) for (let e = 0; e < ends.length; e++) if (solveWordShape(shape, gens, starts[s], ends[e])) return s * ends.length + e;
  return null;
}
const letters = (codes: readonly number[]): ShapeLetter[] => codes.map((c) => (c < 0 ? 'T' : { g: c >> 1, inverse: (c & 1) === 1 }));
const codesOf = (shape: readonly ShapeLetter[]): number[] => shape.map((s) => (s === 'T' ? -1 : s.g * 2 + (s.inverse ? 1 : 0)));

/** The place of a shape among the shapes of its length, from the counts alone. */
function rank(counts: Uint32Array, G: number, codes: readonly number[]): number {
  let index = 0;
  let state = 0;
  codes.forEach((code, pos) => {
    const rem = codes.length - pos - 1;
    const order: number[] = [];
    if (state !== 1) order.push(-1);
    for (let c = state >= 2 ? (state - 2) & ~1 : 0; c < 2 * G; c++) if (!(state >= 2 && c >> 1 === (state - 2) >> 1 && c !== state - 2)) order.push(c);
    for (const c of order) {
      if (c === code) break;
      index += counts[(c < 0 ? 1 : 2 + c) * 33 + rem];
    }
    state = code < 0 ? 1 : 2 + code;
  });
  return index;
}

const STATEMENTS: readonly Statement[] = [
  { name: 'a rational start to a rational end', P: equals(1), Q: equals('3/2'), gens: ALL_GENERATORS },
  { name: '0 to √6 + φ/2 − 1/3', P: equals(0), Q: equals('-1/3', 0, 0, 1, '1/2'), gens: ALL_GENERATORS },
  { name: '√2 to 3√2 + 1', P: equals(0, 1), Q: equals(1, 3), gens: ALL_GENERATORS },
  { name: 'φ to 2 + 3φ', P: equals(0, 0, 0, 0, 1), Q: equals(2, 0, 0, 0, 3), gens: ALL_GENERATORS },
  { name: '1 + √3 to φ + φ√3 + 7/4, with φ, √3 and 3/2', P: equals(1, 0, 1), Q: equals('7/4', 0, 0, 0, 1, 0, 1), gens: ['phi', 'sqrt3', '3/2'] },
  { name: 'a start with two free coordinates', P: coords(1, null, 0, 0, null, 0, 0, 0), Q: equals(4, 6, 0, 0, 2), gens: ALL_GENERATORS },
  { name: 'an end that fixes three coordinates', P: equals(1, 1), Q: coords('5/2', null, null, 0, 3), gens: ALL_GENERATORS },
  { name: 'an end that fixes one coordinate of a plane', P: equals(0, 0, 0, 0, 1), Q: coords(null, null, null, null, 2), gens: ['phi', 'sqrt2'] },
  { name: 'an end that fixes only the rational coordinate', P: equals(0, 0, 0, 0, 1), Q: coords(7), gens: ['phi', '4/3'] },
  { name: 'free coordinates on both sides', P: coords(null, 1, null, 0, 0, null, 0, 1), Q: coords(null, 2, 1, null, 0, 0, 3, null), gens: ['sqrt2', 'sqrt3', 'phi'] },
  { name: 'two starts and two ends', P: { kind: 'any_of', values: [el(1), el(0, 1)] }, Q: { kind: 'any_of', values: [el(0, 0, 1), el(0, 2)] }, gens: ALL_GENERATORS },
  { name: 'no generator', P: equals(1), Q: equals('9/7'), gens: [] },
  { name: 'only 4/3', P: equals(3), Q: equals('64/9'), gens: ['4/3'] },
  { name: 'only φ, to φ⁵', P: equals(1), Q: equals(3, 0, 0, 0, 5), gens: ['phi'] },
];

/** One case for each length up to `top`, with every shape of the length and one answer word for each. */
function allShapes(st: Statement, top: number): { cases: FieldCase[]; starts: StartPiece[]; ends: EndPiece[] } {
  const starts = startPieces(st.P);
  const ends = endPieces(st.Q);
  const counts = fieldShapeCounts(st.gens.length);
  const cases: FieldCase[] = [];
  for (let length = 0; length <= top; length++) {
    const total = fieldShapeTotal(counts, length);
    if (total === 0) break;
    cases.push({ ...fieldCase(st.gens, starts, ends, length, 0, total), detail: true });
  }
  return { cases, starts, ends };
}

describe('word shapes: the order and the counts', () => {
  it('a shape is found from its place: the same shapes in the same order as the host generator, for 0 to 5 generators', () => {
    for (let G = 0; G <= 5; G++) {
      const counts = fieldShapeCounts(G);
      for (let length = 0; length <= (G >= 4 ? 4 : 6); length++) {
        const host = [...wordShapes(length, G)].map(codesOf);
        assert.equal(fieldShapeTotal(counts, length), host.length, `G=${G}, length ${length}`);
        for (const [i, codes] of host.entries()) {
          if (i % 7 !== 0 && i !== host.length - 1) continue;
          assert.deepEqual(fieldShapeAt(counts, G, length, i), codes, `G=${G}, length ${length}, place ${i}`);
          assert.equal(rank(counts, G, codes), i);
        }
        assert.equal(fieldShapeAt(counts, G, length, host.length), null);
      }
    }
  });

  it('the counts saturate at one 32-bit word: with five generators the shapes of length 32 are more than a word counts', () => {
    const counts = fieldShapeCounts(5);
    assert.equal(fieldShapeTotal(counts, 7) > 100_000, true);
    assert.equal(fieldShapeTotal(counts, FIELD_PASS_MAX_LENGTH), 0xffffffff);
    // one generator: 3·2^(n−1) shapes of length n
    const one = fieldShapeCounts(1);
    assert.equal(fieldShapeTotal(one, 10), 3 * 2 ** 9);
  });
});

describe('the moduli of the word-shape form', () => {
  it('32 different primes below 2^16, so that every product of two residues fits a 32-bit word', () => {
    assert.equal(FIELD_MODULI.length, 32);
    assert.equal(new Set(FIELD_MODULI).size, 32);
    for (const p of FIELD_MODULI) {
      assert.equal(p < 65536 && p > 3, true);
      for (let d = 2; d * d <= p; d++) assert.notEqual(p % d, 0, `${p} is not a prime`);
    }
  });

  it('any 19 of them have a product above the largest value an equation of the form can take, so a zero in all residues is a zero', () => {
    // an equation between 32-bit rationals, with a word of 32 letters: |numerator| ≤ 2·F₃₃·(2³¹)⁴·2⁶⁵·3³³·(1 + 2·F₃₃)
    const F33 = 3524578n;
    const bound = 2n * F33 * (2n ** 31n) ** 4n * 2n ** 65n * 3n ** 33n * (1n + 2n * F33);
    assert.equal(fieldHeightBound(), bound);
    const least = [...FIELD_MODULI].sort((a, b) => a - b).slice(0, FIELD_MODULI_USED).reduce((m, p) => m * BigInt(p), 1n);
    assert.equal(least > bound, true);
    // the margin is more than one modulus: the product is above 2^16 times the bound
    assert.equal(least > bound * 65536n, true);
  });
});

for (const backend of BACKENDS) {
  describe(`word-shape form of the pass (${backend})`, () => {
    const run = async (requests: PassRequest[]) => {
      const r = await runAffinePass(requests, { backend });
      assert.equal(r.outsideDomain, null);
      assert.equal(r.egress.verified, true, r.egress.reason);
      assert.deepEqual([r.egress.frames, r.egress.frameBytes, r.egress.intermediateEgressBytes], [1, 88, 0]);
      return r;
    };

    for (const st of STATEMENTS) {
      it(`${st.name}: every shape up to length 4 gets the decision of the host solver`, async () => {
        const { cases, starts, ends } = allShapes(st, 4);
        const r = await run([{ field: true, cases }]);
        const answers = r.answers[0] as FieldAnswer[];
        assert.equal(answers.length, cases.length);
        let solvable = 0;
        for (const [length, a] of answers.entries()) {
          assert.equal(a.kind, 'decided');
          const host = [...wordShapes(length, st.gens.length)].map((shape) => hostPair(shape, st.gens, starts, ends));
          assert.equal(a.elements, host.length);
          assert.equal(a.total, host.length);
          const got = Array.from({ length: host.length }, (_, i) => ((a.detail![2 * i] & 1) === 1 ? a.detail![2 * i] >>> 8 : null));
          assert.deepEqual(got, host, `length ${length}`);
          const first = host.findIndex((h) => h !== null);
          assert.equal(a.first, first < 0 ? null : first);
          assert.deepEqual(a.pair, first < 0 ? null : [Math.floor(host[first]! / ends.length), host[first]! % ends.length]);
          assert.equal(a.solvable, host.filter((h) => h !== null).length);
          solvable += a.solvable;
        }
        // the statements are chosen so that the oracle sees both answers (the second one has its first word at length 7)
        if (st.name !== '0 to √6 + φ/2 − 1/3' && st.name !== 'no generator') assert.equal(solvable > 0, true, 'no solvable shape in the oracle');
      });
    }

    it('60 seeded statements with free and fixed coordinates: every shape up to length 3 gets the decision of the host solver', async () => {
      const next = seeded(20261212);
      const rational = () => (next(3) === 0 ? 0 : `${next(9) - 4}/${1 + next(4)}`);
      const cases: FieldCase[] = [];
      const want: (number | null)[][] = [];
      for (let k = 0; k < 60; k++) {
        const gens = ALL_GENERATORS.filter(() => next(2) === 1);
        // few fixed coordinates in Q and some free ones in P, so that many shapes have a solution
        const P = next(2) === 0 ? coords(...Array.from({ length: 8 }, () => (next(2) === 0 ? null : rational()))) : equals(...Array.from({ length: 8 }, rational));
        const terminal = next(5) !== 0 ? coords(...Array.from({ length: 8 }, () => (next(3) !== 0 ? null : rational()))) : equals(...Array.from({ length: 8 }, rational));
        const starts = startPieces(P);
        const ends = endPieces(terminal);
        const counts = fieldShapeCounts(gens.length);
        for (let length = 0; length <= 3; length++) {
          const total = fieldShapeTotal(counts, length);
          if (total === 0) break;
          cases.push({ ...fieldCase(gens, starts, ends, length, 0, total), detail: true });
          want.push([...wordShapes(length, gens.length)].map((shape) => hostPair(shape, gens, starts, ends)));
        }
      }
      const r = await run([{ field: true, cases }]);
      const answers = r.answers[0] as FieldAnswer[];
      let yes = 0;
      for (const [i, a] of answers.entries()) {
        const got = Array.from({ length: want[i].length }, (_, x) => ((a.detail![2 * x] & 1) === 1 ? a.detail![2 * x] >>> 8 : null));
        assert.deepEqual(got, want[i], `case ${i}`);
        yes += a.solvable;
      }
      const no = want.reduce((s, w) => s + w.length, 0) - yes;
      assert.equal(yes > 500 && no > 500, true, `${yes} solvable shapes and ${no} others in the oracle`);
      assert.equal(r.elements, want.reduce((s, w) => s + w.length, 0));
    });

    it('long words: 400 seeded shapes of length 20 to 32 get the decision of the host solver', async () => {
      const next = seeded(77);
      const statements: Statement[] = [
        { name: 'φ', P: equals(1), Q: coords(4181, null, null, null, 6765), gens: ['phi'] },
        { name: '4/3', P: equals('3/7', 1), Q: coords('5/9'), gens: ['4/3'] },
        { name: '3/2 and √2', P: equals(1, 1), Q: coords(null, 3), gens: ['3/2', 'sqrt2'] },
        { name: 'φ and √3', P: coords(null, 0, 1, 0, 0, 0, 0, 0), Q: equals(2, 0, 5, 0, 0, 0, 8), gens: ['phi', 'sqrt3'] },
      ];
      const cases: FieldCase[] = [];
      const want: (number | null)[] = [];
      for (let k = 0; k < 400; k++) {
        const st = statements[k % statements.length];
        const starts = startPieces(st.P);
        const ends = endPieces(st.Q);
        const counts = fieldShapeCounts(st.gens.length);
        const length = 20 + next(13);
        const total = fieldShapeTotal(counts, length);
        const index = total === 0xffffffff ? next(0xffffffff) : next(total);
        cases.push({ ...fieldCase(st.gens, starts, ends, length, index, 1), detail: true });
        want.push(hostPair(letters(fieldShapeAt(counts, st.gens.length, length, index)!), st.gens, starts, ends));
      }
      const r = await run([{ field: true, cases }]);
      const got = (r.answers[0] as FieldAnswer[]).map((a) => ((a.detail![0] & 1) === 1 ? a.detail![0] >>> 8 : null));
      assert.deepEqual(got, want);
      assert.equal(want.some((w) => w !== null) && want.some((w) => w === null), true, 'the oracle sees both answers');
    });

    it('the ends of the domain: a translation before φ^±31, and (4/3)^±31 and (3/2)^±31 alone, are decided as the host solver decides them', async () => {
      const cases: FieldCase[] = [];
      const want: (number | null)[] = [];
      const ask = (st: Statement, codes: number[]) => {
        const starts = startPieces(st.P);
        const ends = endPieces(st.Q);
        const counts = fieldShapeCounts(st.gens.length);
        const index = rank(counts, st.gens.length, codes);
        assert.deepEqual(fieldShapeAt(counts, st.gens.length, codes.length, index), codes);
        cases.push({ ...fieldCase(st.gens, starts, ends, codes.length, index, 1), detail: true });
        want.push(hostPair(letters(codes), st.gens, starts, ends));
      };
      const power = (inverse: boolean, n: number) => Array.from({ length: n }, () => (inverse ? 1 : 0));
      // φ³¹ = F₃₀ + F₃₁·φ and φ⁻³¹ = F₃₂ − F₃₁·φ: the translation is before the dilations, so the plane holds one line
      const F = [832040, 1346269, 2178309];
      ask({ name: '', P: equals(0), Q: equals(F[0], 0, 0, 0, F[1]), gens: ['phi'] }, [-1, ...power(false, 31)]);
      ask({ name: '', P: equals(0), Q: equals(F[0] + 1, 0, 0, 0, F[1]), gens: ['phi'] }, [-1, ...power(false, 31)]);
      ask({ name: '', P: equals(0), Q: equals(F[2], 0, 0, 0, -F[1]), gens: ['phi'] }, [-1, ...power(true, 31)]);
      ask({ name: '', P: equals(0), Q: equals(F[2], 0, 0, 0, F[1]), gens: ['phi'] }, [-1, ...power(true, 31)]);
      // 31 dilations and no translation: the end is (4/3)^±31 or (3/2)^±31 times the start; only 0 stays in place
      for (const g of ['4/3', '3/2'] as const) for (const inverse of [false, true]) {
        ask({ name: '', P: equals('1/3', 1), Q: equals('1/3', 1), gens: [g] }, power(inverse, 31));
        ask({ name: '', P: equals(0, 0, 0, 0, 0, 0, 0, '2147483647/2147483646'), Q: equals(0, 0, 0, 0, 0, 0, 0, '-2147483647/2147483645'), gens: [g] }, power(inverse, 31));
        ask({ name: '', P: equals(0), Q: equals(0), gens: [g] }, power(inverse, 31));
      }
      const r = await run([{ field: true, cases }]);
      const got = (r.answers[0] as FieldAnswer[]).map((a) => ((a.detail![0] & 1) === 1 ? a.detail![0] >>> 8 : null));
      assert.deepEqual(got, want);
      assert.deepEqual(want.slice(0, 4), [0, null, 0, null]);
    });

    it('a summary: the number of solvable shapes, the first one and its pair; no answer word for each shape leaves', async () => {
      const st = STATEMENTS[10];
      const starts = startPieces(st.P);
      const ends = endPieces(st.Q);
      const counts = fieldShapeCounts(5);
      const cases = [0, 1, 2, 3].map((length) => fieldCase(st.gens, starts, ends, length, 0, fieldShapeTotal(counts, length)));
      const r = await run([{ field: true, cases }]);
      const answers = r.answers[0] as FieldAnswer[];
      for (const [length, a] of answers.entries()) {
        const host = [...wordShapes(length, 5)].map((shape) => hostPair(shape, st.gens, starts, ends));
        const first = host.findIndex((h) => h !== null);
        assert.equal(a.detail, undefined);
        assert.deepEqual([a.kind, a.elements, a.solvable, a.first], ['decided', host.length, host.filter((h) => h !== null).length, first < 0 ? null : first]);
      }
      // six words a case, and the header
      assert.equal(r.resultWords.length, 6 * cases.length);
    });

    it('a part of a length: the elements are the shapes from `first` on, and the first solvable shape is given by its place in the length', async () => {
      const st = STATEMENTS[0];
      const starts = startPieces(st.P);
      const ends = endPieces(st.Q);
      const host = [...wordShapes(3, 5)].map((shape) => hostPair(shape, st.gens, starts, ends));
      const from = 100;
      const r = await run([{ field: true, cases: [fieldCase(st.gens, starts, ends, 3, from, 200)] }]);
      const [a] = r.answers[0] as FieldAnswer[];
      const first = host.findIndex((h, i) => i >= from && h !== null);
      assert.equal(host.length, 380);
      assert.deepEqual([a.elements, a.first, a.solvable], [200, first, host.slice(from, from + 200).filter((h) => h !== null).length]);
      assert.equal(first > from, true, 'the first solvable shape of the part is not its first shape');
    });

    it('claims of the host about single shapes: a true claim holds, the opposite claim does not; a claim is no element', async () => {
      const st = STATEMENTS[0];
      const starts = startPieces(st.P);
      const ends = endPieces(st.Q);
      const total = fieldShapeTotal(fieldShapeCounts(5), 2);
      const host = [...wordShapes(2, 5)].map((shape) => hostPair(shape, st.gens, starts, ends) !== null);
      const yes = host.indexOf(true);
      const no = host.indexOf(false);
      const claims = [{ index: yes, solvable: true }, { index: yes, solvable: false }, { index: no, solvable: false }, { index: no, solvable: true }];
      const r = await run([{ field: true, cases: [{ ...fieldCase(st.gens, starts, ends, 2, 0, total), claims }] }]);
      const [a] = r.answers[0] as FieldAnswer[];
      assert.deepEqual(a.claimsHold, [true, false, true, false]);
      assert.equal(r.elements, total);
    });

    it('denominators that leave fewer than 19 of the moduli: the case gets no decision, and says so', async () => {
      // fourteen denominators, each one of the moduli: 18 moduli are left
      const P = equals(...FIELD_MODULI.slice(0, 8).map((p) => `1/${p}`));
      const terminal = equals(...FIELD_MODULI.slice(8, 14).map((p) => `1/${p}`));
      const r = await run([{ field: true, cases: [fieldCase(ALL_GENERATORS, startPieces(P), endPieces(terminal), 1, 0, 11)] }]);
      const [a] = r.answers[0] as FieldAnswer[];
      assert.deepEqual([a.kind, a.solvable, a.first], ['outside', 0, null]);
      // thirteen denominators leave 19: decided
      const fewer = equals(...FIELD_MODULI.slice(8, 13).map((p) => `1/${p}`));
      const r2 = await run([{ field: true, cases: [fieldCase(ALL_GENERATORS, startPieces(P), endPieces(fewer), 1, 0, 11)] }]);
      assert.equal((r2.answers[0] as FieldAnswer[])[0].kind, 'decided');
    });

    it('one pass holds word-shape cases beside the cases on ℤ/m', async () => {
      const st = STATEMENTS[0];
      const field = fieldCase(st.gens, startPieces(st.P), endPieces(st.Q), 1, 0, 11);
      const r = await run([
        { detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7 }] },
        { field: true, cases: [field] },
        { table: true, cases: [{ modulus: 8, step: [1, 0, 1], horizon: 5, initial: 'any', terminal: [2] }] },
      ]);
      assert.equal(r.elements, 16 + 11 + 8);
      assert.equal(r.cases, 3);
      assert.equal((r.answers[1] as FieldAnswer[])[0].first, 0);   // T alone: 1 + 1/2
    });

    it('outside the domain: a length above 32, more than 16 pairs of pieces, a number outside a 32-bit word, a shape that the length does not have', async () => {
      const st = STATEMENTS[0];
      const starts = startPieces(st.P);
      const ends = endPieces(st.Q);
      const outside = async (c: FieldCase) => (await runAffinePass([{ field: true, cases: [c] }], { backend })).outsideDomain;
      assert.match((await outside(fieldCase(st.gens, starts, ends, 33, 0, 1)))!, /length 33/);
      const many = startPieces({ kind: 'any_of', values: [1, 2, 3, 4, 5].map((v) => el(v)) });
      const manyEnds = endPieces({ kind: 'any_of', values: [1, 2, 3, 4].map((v) => el(0, v)) });
      assert.match((await outside(fieldCase(st.gens, many, manyEnds, 1, 0, 1)))!, /20 pairs/);
      assert.match((await outside(fieldCase(st.gens, startPieces(equals('2147483648/3')), ends, 1, 0, 1)))!, /32-bit/);
      assert.match((await outside(fieldCase(st.gens, starts, ends, 1, 5, 7)))!, /11 shapes/);
    });
  });
}

if (BACKENDS.includes('metal')) {
  describe('word-shape form: the resident GPU pass and the reference pass', () => {
    it('the same payload, word for word, for every shape up to length 5 of four statements and for 4,000 long shapes', async () => {
      const next = seeded(5);
      const cases: FieldCase[] = [];
      for (const st of [STATEMENTS[0], STATEMENTS[5], STATEMENTS[9], STATEMENTS[10]]) cases.push(...allShapes(st, 5).cases);
      for (let k = 0; k < 4000; k++) {
        const st = STATEMENTS[k % STATEMENTS.length];
        if (st.gens.length === 0) continue;
        const counts = fieldShapeCounts(st.gens.length);
        const length = 6 + next(27);
        const total = fieldShapeTotal(counts, length);
        const index = total === 0xffffffff ? next(0xffffffff) : next(total);
        cases.push({ ...fieldCase(st.gens, startPieces(st.P), endPieces(st.Q), length, index, Math.min(3, total - index)), detail: true });
      }
      const [a, b] = await Promise.all([runAffinePass([{ field: true, cases }], { backend: 'reference' }), runAffinePass([{ field: true, cases }], { backend: 'metal' })]);
      assert.equal(a.egress.verified && b.egress.verified, true);
      assert.equal(b.backend, 'metal-resident-gpu');
      assert.deepEqual(b.resultWords, a.resultWords);
    });
  });
}
