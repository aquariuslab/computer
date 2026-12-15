// settling-self-verified.test.ts — the settling loop asked before a node's first candidate, and the
// label-free credit the policy is fitted from (a settled answer is one that verifies itself under the
// frozen solver's own scratchpad checker, which never sees the true answer).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ArithmeticSettling,
  SettlingSlab,
  flatSixteen,
  newBudget,
  policyDecider,
  retryUntilVerified,
  settle,
  settleProduct,
  type Decider,
} from '../src/recursiveController.js';
import { SETTLING_POLICY } from '../src/settlingPolicy.js';
import { mulProblems } from '../src/frozenSolver.js';
import { loadFrozenSolver } from '../src/frozenSolverNode.js';

const KEY = new Uint8Array([2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53]);
const EVAL_SALT = 0x0e7a1000n;

/** Split a product at once (before or after its first candidate), retry a sum until it verifies. */
const splitProductsRetrySums: Decider = (state, allowed) => {
  if (state.problem.kind === 0 && allowed[3]) return 'split';
  return retryUntilVerified(state, allowed);
};

describe('settling: decide before the first candidate, credit from the checker alone', () => {
  const solver = loadFrozenSolver();

  it('leaves every existing caller unchanged when decideFirst is off', () => {
    const products: Array<[number, number]> = [[13, 17], [23, 37], [31, 38], [9, 27]];
    for (const [a, b] of products) {
      const arith = new ArithmeticSettling(solver, { salt: EVAL_SALT, memo: new Map() });
      const cap = flatSixteen(solver, a, b, EVAL_SALT).work;
      const slabA = new SettlingSlab(SETTLING_POLICY, KEY, 48);
      const slabB = new SettlingSlab(SETTLING_POLICY, KEY, 48);
      const viaProduct = settleProduct(arith, a, b, policyDecider(slabA), cap, slabA);
      const viaOff = settleProduct(arith, a, b, policyDecider(slabB), cap, slabB, { decideFirst: false });
      const viaSettle = settle(arith.product(a, b), { decide: policyDecider(slabB), budget: newBudget(cap), maxSplitDepth: 1 });
      assert.deepEqual(viaOff, viaProduct, `${a}*${b}: decideFirst:false moved a decision`);
      assert.deepEqual(viaSettle, viaProduct, `${a}*${b}: settleProduct is no longer settle()`);
      assert.equal(slabA.reset(), 0);
      assert.equal(slabB.reset(), 0);
    }
  });

  it('splits a product without paying for its own candidate, and unwinds its pockets bit for bit', () => {
    let saved = 0;
    let compared = 0;
    for (const [a, b] of [[23, 37], [17, 29], [31, 38], [27, 33], [19, 36]] as Array<[number, number]>) {
      const cap = flatSixteen(solver, a, b, EVAL_SALT).work;
      const arith = new ArithmeticSettling(solver, { salt: EVAL_SALT, memo: new Map() });
      const slab = new SettlingSlab(SETTLING_POLICY, KEY, 48);
      const first = settleProduct(arith, a, b, splitProductsRetrySums, cap, slab, { decideFirst: true });
      assert.equal(first.actions[0], 'split', `${a}*${b}: the root was not asked before its first candidate`);
      assert.equal(slab.reset(), 0, `${a}*${b}: pockets leaked`);
      assert.ok(slab.weightsUntouched());
      const after = settleProduct(arith, a, b, splitProductsRetrySums, cap, undefined, { decideFirst: false });
      if (first.settled && after.settled && first.children.length > 0 && after.children.length > 0) {
        // the same parts settle either way (their seeds do not depend on the root): only the root's own candidate differs
        const partsWork = (s: typeof first) => s.children.reduce((w, c) => w + c.work, 0);
        assert.equal(partsWork(first), partsWork(after));
        assert.equal(first.key, after.key);
        assert.equal(first.work, partsWork(first), `${a}*${b}: a root that split first spent work of its own`);
        assert.ok(after.work > first.work);
        saved += after.work - first.work;
        compared++;
      }
    }
    assert.ok(compared >= 2, `only ${compared} products settled through their split both ways`);
    assert.ok(saved > 0);
  });

  it('every answer the shipped policy settles on held-out products is right (the credit it was fitted from is sound)', () => {
    const { heldOut } = mulProblems();
    const sample = heldOut.filter((_, i) => i % 5 === 0);
    let settled = 0;
    let settledWrong = 0;
    for (const [a, b] of sample) {
      const arith = new ArithmeticSettling(solver, { salt: EVAL_SALT, memo: new Map() });
      const cap = flatSixteen(solver, a, b, EVAL_SALT).work;
      const slab = new SettlingSlab(SETTLING_POLICY, KEY, 48);
      const s = settleProduct(arith, a, b, policyDecider(slab), cap, slab, { decideFirst: Boolean(SETTLING_POLICY.decideFirst) });
      const ok = s.key === String(a * b);
      if (s.settled) settled++;
      if (s.settled && !ok) settledWrong++;
      assert.equal(slab.reset(), 0);
    }
    assert.equal(settledWrong, 0, `${settledWrong} settled answers were wrong: the checker credited a wrong answer`);
    assert.ok(settled >= Math.ceil(sample.length / 3), `only ${settled}/${sample.length} settled`);
  });
});
