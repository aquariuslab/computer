// Authored by: @greebledmind
/**
 * The affine-composition pass: a native kernel form beside the CRT translation pass.
 *
 * A case is an evolution U(x) = a·x + b on ℤ/m, run τ times. The pass composes U^τ = A·x + B once
 * (Closure eq. 46) and applies it to every start of ℤ/m as one element each; each element also
 * derives the inverse (or the common divisor of A and m) and checks it on its own state. All the
 * cases of a command are elements of one pass, and one HWM1 frame carries the answers out.
 *
 * The same answers must come from the resident GPU pass (Metal) and from the reference pass.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  affineDomainCases,
  metalAffinePassAvailable,
  passHostStarts,
  runAffinePass,
  type AffineDetail,
  type AffineSummary,
  type PassRequest,
  type TableAnswer,
  type TableCase,
} from '../src/affinePass.js';

const BACKENDS: readonly ('reference' | 'metal')[] = metalAffinePassAvailable().available ? ['reference', 'metal'] : ['reference'];

/** A small generator with a fixed seed, so that the oracle cases are the same in every run. */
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
/** The stepping oracle: U applied τ times, one step at a time. It shares no code with the pass. */
const stepOnce = (step: readonly number[], m: number, x: number): number => step.reduceRight((v, c) => (v * x + c) % m, 0);
function stepped(step: readonly number[], m: number, tau: number, x: number): number {
  for (let t = 0; t < tau; t++) x = stepOnce(step, m, x);
  return x;
}
/** U^τ(x) for a τ too large to step: the walk from x enters a cycle; the end is found from the tail and the cycle. */
function byCycle(step: readonly number[], m: number, tau: number, x: number): number {
  const seenAt = new Map<number, number>();
  const walk: number[] = [];
  for (let v = x; !seenAt.has(v); v = stepOnce(step, m, v)) { seenAt.set(v, walk.length); walk.push(v); }
  if (tau < walk.length) return walk[tau];
  const tail = seenAt.get(stepOnce(step, m, walk[walk.length - 1]))!;
  return walk[tail + ((tau - tail) % (walk.length - tail))];
}
const inSet = (s: readonly number[] | 'any', x: number): boolean => s === 'any' || s.includes(x);

for (const backend of BACKENDS) {
  describe(`affine-composition pass (${backend})`, () => {
    it('U(x) = 3x + 1 mod 16, twice: composes 9x + 4, derives S(y) = 9y + 12, checks all sixteen starts, and gives 11 for the target 7', async () => {
      const r = await runAffinePass([{ detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7 }] }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      assert.deepEqual([r.egress.frames, r.egress.frameBytes, r.egress.intermediateEgressBytes], [1, 88, 0]);
      assert.equal(r.elements, 16);
      const [d] = r.answers[0] as AffineDetail[];
      assert.deepEqual(d, { kind: 'unit', A: 9, B: 4, alpha: 9, beta: 12, start: 11, elements: 16, passed: 16 });
    });

    it('U(x) = 2x + 1 mod 4096, three times: A = 8 is not a unit; every end is 7 modulo 8, so no start reaches 0', async () => {
      const r = await runAffinePass([{ detail: true, cases: [{ modulus: 4096, a: 2, b: 1, horizon: 3, target: 5 }] }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      const [d] = r.answers[0] as AffineDetail[];
      assert.deepEqual(d, { kind: 'non_unit', A: 8, B: 7, divisor: 8, noStartFor: 0, elements: 4096, passed: 4096 });
    });

    it('a horizon of a thousand million steps is one composition: 7x + 123 mod 1000', async () => {
      const r = await runAffinePass([{ detail: true, cases: [{ modulus: 1000, a: 7, b: 123, horizon: 1_000_000_000, target: 42 }] }], { backend });
      const [d] = r.answers[0] as AffineDetail[];
      assert.equal(d.kind, 'unit');
      // 7 has order 20 modulo 1000 and 10⁹ is a multiple of 20: A = 1
      assert.equal(d.A, 1);
      assert.equal((d.A * d.start! + d.B) % 1000, 42);
      assert.equal(d.passed, 1000);
    });

    it('the general compiler on every (m, A, B) with m up to 8: 203 cases, 1295 elements, in one pass', async () => {
      const cases = affineDomainCases(8);
      assert.equal(cases.length, 203);
      const r = await runAffinePass([{ detail: false, cases }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      assert.equal(r.elements, 1295);
      assert.deepEqual(r.answers[0] as AffineSummary, { cases: 203, units: 122, nonUnits: 81, failed: 0, elements: 1295 });
    });

    it('all the requests of a command are elements of one pass with one frame', async () => {
      const r = await runAffinePass([
        { detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7 }] },
        { detail: true, cases: [{ modulus: 10, a: 3, b: 7, horizon: 1 }] },
        { detail: false, cases: affineDomainCases(8) },
      ], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      assert.deepEqual([r.requests, r.cases, r.elements, r.egress.frames], [3, 205, 16 + 10 + 1295, 1]);
      assert.equal((r.answers[1] as AffineDetail[])[0].alpha, 7);   // 3·7 = 21 = 1 modulo 10
      assert.equal((r.answers[2] as AffineSummary).units, 122);
    });

    it('negative_control: a claimed start that does not reach the target is refused by the pass', async () => {
      const good = await runAffinePass([{ detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7, claimedStart: 11 }] }], { backend });
      assert.equal((good.answers[0] as AffineDetail[])[0].claimedStartHolds, true);
      const bad = await runAffinePass([{ detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7, claimedStart: 12 }] }], { backend });
      assert.equal((bad.answers[0] as AffineDetail[])[0].claimedStartHolds, false);
    });

    it('negative_control: one altered bit of what the pass wrote out is refused, and no answer is read', async () => {
      const r = await runAffinePass([{ detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7 }] }], {
        backend,
        alterEgress: (raw) => { raw[raw.length - 89] ^= 1; return raw; },
      });
      assert.equal(r.egress.verified, false);
      assert.match(r.egress.reason, /payload is altered/);
      assert.deepEqual(r.answers, []);
    });

    it('a modulus above 65,536 is outside the domain of the pass: the product A·x + B must fit a 32-bit word', async () => {
      const r = await runAffinePass([{ detail: true, cases: [{ modulus: 65_537, a: 3, b: 1, horizon: 2 }] }], { backend });
      assert.equal(r.outsideDomain, 'case 1: the modulus 65537 is outside 2 … 65536');
      assert.deepEqual(r.answers, []);
      const top = await runAffinePass([{ detail: true, cases: [{ modulus: 65_536, a: 65_535, b: 65_535, horizon: 1 }] }], { backend });
      const [d] = top.answers[0] as AffineDetail[];
      assert.deepEqual([d.kind, d.A, d.B, d.alpha, d.passed], ['unit', 65_535, 65_535, 65_535, 65_536]);
    });

    it('stepping oracle: A·x + B, the start for a target and the state that no start reaches agree with 60 evolutions stepped one step at a time', async () => {
      const rnd = seeded(60);
      const cases = Array.from({ length: 60 }, () => {
        const modulus = 2 + rnd(199);
        return { modulus, a: rnd(modulus), b: rnd(modulus), horizon: rnd(41), target: rnd(modulus) };
      });
      const r = await runAffinePass([{ detail: true, cases }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      const details = r.answers[0] as AffineDetail[];
      let units = 0;
      for (const [i, c] of cases.entries()) {
        const d = details[i];
        const ends = Array.from({ length: c.modulus }, (_, x) => stepped([c.b, c.a], c.modulus, c.horizon, x));
        assert.deepEqual(Array.from({ length: c.modulus }, (_, x) => (d.A * x + d.B) % c.modulus), ends, `case ${i}: the composed evolution`);
        if (d.kind === 'unit') {
          units++;
          assert.equal(ends[d.start!], c.target, `case ${i}: the start reaches the target`);
          assert.equal(ends.filter((e) => e === c.target).length, 1, `case ${i}: one start reaches the target`);
        } else {
          assert.equal(d.kind, 'non_unit', `case ${i}`);
          assert.equal(ends.includes(d.noStartFor!), false, `case ${i}: no start reaches ${d.noStartFor}`);
        }
      }
      assert.ok(units > 10 && units < 50, `${units} units of 60`);
    });

    it('a summary carries the counts the host claims: the true counts hold, and a count moved by 1 does not', async () => {
      const r = await runAffinePass([{ detail: false, cases: affineDomainCases(8), claims: [{ units: 122, nonUnits: 81 }, { units: 123, nonUnits: 80 }] }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      assert.deepEqual(r.answers[0] as AffineSummary, { cases: 203, units: 122, nonUnits: 81, failed: 0, elements: 1295, claimsHold: [true, false] });
      assert.equal(r.elements, 1295, 'a claim is no element');
    });
  });

  describe(`table-composition form of the pass (${backend})`, () => {
    const doubling = (horizon: number, terminal: number[]): TableCase => ({ modulus: 16, step: [1, 2], horizon, initial: 'any', terminal });

    it('U(x) = 2x + 1 mod 16: the even starts are at 7 after three steps; none is at 7 after four; all are at 15 after four', async () => {
      const r = await runAffinePass([{ table: true, cases: [doubling(3, [7]), doubling(4, [7]), doubling(4, [15])] }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      assert.deepEqual([r.egress.frames, r.egress.frameBytes, r.egress.intermediateEgressBytes], [1, 88, 0]);
      assert.deepEqual([r.cases, r.elements], [3, 48]);
      const [three, four7, four15] = r.answers[0] as TableAnswer[];
      assert.deepEqual(three, { kind: 'composed', omega: [0, 2, 4, 6, 8, 10, 12, 14], elements: 16, passed: 16, rounds: 2 });
      assert.deepEqual(four7, { kind: 'composed', omega: [], elements: 16, passed: 16, rounds: 3 });
      assert.deepEqual(four15.omega, Array.from({ length: 16 }, (_, x) => x));
    });

    it('P restricts the starts, and a horizon of 0 is the identity', async () => {
      const r = await runAffinePass([{ table: true, cases: [
        { modulus: 16, step: [1, 2], horizon: 3, initial: [1, 2, 3, 4], terminal: [7] },
        { modulus: 10, step: [3, 0, 1], horizon: 0, initial: 'any', terminal: [4, 9] },
      ] }], { backend });
      const [restricted, identity] = r.answers[0] as TableAnswer[];
      assert.deepEqual(restricted.omega, [2, 4]);
      assert.deepEqual([identity.omega, identity.rounds, identity.passed], [[4, 9], 0, 10]);
    });

    it('stepping oracle: Ω agrees with 80 evolutions of degree up to 8 stepped one step at a time', async () => {
      const rnd = seeded(80);
      const some = (m: number): number[] | 'any' => (rnd(4) === 0 ? 'any' : [...new Set(Array.from({ length: 1 + rnd(m) }, () => rnd(m)))].sort((a, b) => a - b));
      const cases: TableCase[] = Array.from({ length: 80 }, () => {
        const modulus = 2 + rnd(299);
        return { modulus, step: Array.from({ length: 1 + rnd(9) }, () => rnd(modulus)), horizon: rnd(71), initial: some(modulus), terminal: some(modulus) };
      });
      const r = await runAffinePass([{ table: true, cases }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      const answers = r.answers[0] as TableAnswer[];
      for (const [i, c] of cases.entries()) {
        const omega = Array.from({ length: c.modulus }, (_, x) => x).filter((x) => inSet(c.initial, x) && inSet(c.terminal, stepped(c.step, c.modulus, c.horizon, x)));
        assert.deepEqual([answers[i].kind, answers[i].passed], ['composed', c.modulus], `case ${i}`);
        assert.deepEqual(answers[i].omega, omega, `case ${i}: ${JSON.stringify(c)}`);
      }
    });

    it('three thousand million steps of x² + 1 mod 4096 are 32 squarings of a table: the ends agree with the tail and cycle of each walk', async () => {
      const m = 4096, step = [1, 0, 1], horizon = 3_000_000_000;
      const ends = Array.from({ length: m }, (_, x) => byCycle(step, m, horizon, x));
      const targets = [...new Set(ends)].slice(0, 6);
      const r = await runAffinePass([{ table: true, cases: targets.map((y) => ({ modulus: m, step, horizon, initial: 'any' as const, terminal: [y] })) }], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      for (const [i, a] of (r.answers[0] as TableAnswer[]).entries()) {
        assert.deepEqual([a.kind, a.passed, a.rounds], ['composed', m, 32]);
        assert.deepEqual(a.omega, ends.flatMap((e, x) => (e === targets[i] ? [x] : [])), `the starts that end in ${targets[i]}`);
      }
    });

    it('an affine step as a table gives the start that the affine form gives: 3x + 1 mod 65536, 3,000,000,001 steps, target 7', async () => {
      const r = await runAffinePass([
        { table: true, cases: [{ modulus: 65_536, step: [1, 3], horizon: 3_000_000_001, initial: 'any', terminal: [7] }] },
        { detail: true, cases: [{ modulus: 65_536, a: 3, b: 1, horizon: 3_000_000_001, target: 7 }] },
      ], { backend });
      assert.equal(r.egress.verified, true, r.egress.reason);
      assert.deepEqual([r.requests, r.cases, r.elements, r.egress.frames], [2, 2, 131_072, 1]);
      const start = (r.answers[1] as AffineDetail[])[0].start!;
      assert.equal(start, 1026);
      assert.deepEqual((r.answers[0] as TableAnswer[])[0].omega, [start]);
    });

    it('negative_control: a claim about one start is decided by the pass: 2 is in Ω, 3 is not, and the reversed claims do not hold', async () => {
      const r = await runAffinePass([{ table: true, cases: [{ ...doubling(3, [7]), claims: [{ start: 2, inOmega: true }, { start: 3, inOmega: false }, { start: 2, inOmega: false }, { start: 3, inOmega: true }] }] }], { backend });
      assert.deepEqual((r.answers[0] as TableAnswer[])[0].claimsHold, [true, true, false, false]);
    });

    it('a step with ten coefficients, or a state that is not in ℤ/m, is outside the domain of the pass', async () => {
      const long = await runAffinePass([{ table: true, cases: [{ modulus: 16, step: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1], horizon: 1, initial: 'any', terminal: [0] }] }], { backend });
      assert.match(long.outsideDomain!, /case 1: .*9 coefficients/);
      const stray = await runAffinePass([{ table: true, cases: [{ modulus: 16, step: [1, 2], horizon: 1, initial: 'any', terminal: [16] }] }], { backend });
      assert.match(stray.outsideDomain!, /case 1: .*16 is not a state of ℤ\/16/);
      assert.deepEqual([long.answers, stray.answers], [[], []]);
    });
  });
}

describe('affine-composition pass: the resident GPU pass against the reference pass', () => {
  it('gives the same payload, word for word, after the timing words', { skip: !metalAffinePassAvailable().available && 'no Metal host on this machine' }, async () => {
    const requests: PassRequest[] = [
      { detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7 }, { modulus: 4096, a: 2, b: 1, horizon: 3 }] },
      { table: true, cases: [
        { modulus: 4096, step: [1, 0, 1], horizon: 3_000_000_000, initial: 'any', terminal: [5, 26, 677], claims: [{ start: 0, inOmega: true }] },
        { modulus: 33, step: [4, 0, 0, 2], horizon: 77, initial: [1, 2, 3, 30], terminal: 'any' },
      ] },
      { detail: false, cases: affineDomainCases(12), claims: [{ units: 1, nonUnits: 2 }] },
    ];
    const [gpu, ref] = await Promise.all([runAffinePass(requests, { backend: 'metal' }), runAffinePass(requests, { backend: 'reference' })]);
    assert.equal(gpu.backend, 'metal-resident-gpu');
    assert.equal(ref.backend, 'cpu-reference');
    assert.equal(gpu.egress.verified && ref.egress.verified, true);
    assert.deepEqual(gpu.answers, ref.answers);
    assert.deepEqual([...gpu.resultWords], [...ref.resultWords]);
  });

  it('auto takes the GPU pass when the machine has one, and says why when it does not', async () => {
    const r = await runAffinePass([{ detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2 }] }]);
    const probe = metalAffinePassAvailable();
    assert.equal(r.backend, probe.available ? 'metal-resident-gpu' : 'cpu-reference');
    assert.equal(r.fallbackReason, probe.available ? null : probe.reason);
  });

  it('the host program of the pass stays resident: every GPU pass of this process ran on one host, and a later pass is warm', { skip: !metalAffinePassAvailable().available && 'no Metal host on this machine' }, async () => {
    const one: PassRequest[] = [{ detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7 }] }];
    const first = await runAffinePass(one, { backend: 'metal' });
    const second = await runAffinePass(one, { backend: 'metal' });
    assert.equal(passHostStarts(), 1, 'one host program for all the passes above and these two');
    assert.equal(second.warm, true);
    assert.deepEqual(second.answers, first.answers);
    assert.equal(second.egress.verified, true);
    // a warm pass makes no device and compiles no kernel
    assert.ok(second.setupMs < 10, `${second.setupMs} ms of setup in a warm pass`);
  });
});
