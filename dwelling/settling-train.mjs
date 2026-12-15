#!/usr/bin/env node
// dwelling/settling-train.mjs — fits and measures the settling policy on the frozen base solver
//
// The base solver is frozen (engine/assets: the staged NeonMath-Softspace2 checkpoint, SHA-256 pinned).
// Only the controller's small policy is fitted, from rollouts of the solver itself:
//
//   collect   On each product of the checkpoint's own fitted split, the controller settles the
//             problem and every decision it meets is recorded. From each such state every allowed
//             move (Stop, Retry, Deepen, Split) is then forced once and the branch is carried to its
//             end; its work from that point and whether the branch's own answer is right are kept.
//             A branch is credited for its own answer, whatever its parent goes on to do.
//   fit       A two-layer policy is fitted to choose the move of least cost (work, plus a price
//             when the branch ends wrong), then cut to 16-bit integers. The next round collects
//             under the fitted policy. The round and price that do best on a validation part of
//             the fitted split are kept.
//   evaluate  On the checkpoint's held-out products, which no step above has seen: the standing
//             sixteen-candidate method, the fixed always-split rule and the controller, under the
//             same checker and the same work limit (what the sixteen candidates cost).
//   compare   Several fitted policies against the fixed rules on the held-out products at matched
//             work limits, product by product, with a paired bootstrap over the distinct products
//             (each product's salts move together, so the interval is not narrowed by re-sampling).
//
// The signal a branch is credited with is a choice:
//
//   --signal truth   the branch's answer equals the true product or sum (an answer key outside the organism)
//   --signal self    the branch's answer verifies itself under the checkpoint's own scratchpad checker,
//                    which never sees the true answer; the policy is also selected on validation by
//                    how often it settles, not by how often it is right. Under this signal nothing the
//                    fit or the selection reads depends on the true answer: the true answer is computed
//                    only into an audit (settled-but-wrong counts) that is written to the receipt and
//                    read by nothing else.
//
//   node dwelling/settling-train.mjs --fit [--rounds 3] [--salts 2] [--signal truth|self]
//        [--aggregate all|fresh] [--cap-shares 1] [--decide-first] [--policy-out FILE] [--receipt FILE]
//   node dwelling/settling-train.mjs --evaluate [--salts 5] [--policy-in FILE] [--receipt FILE]
//   node dwelling/settling-train.mjs --compare --policies name=FILE,name=FILE [--shares 0.25,0.5,1]
//        [--roots held-out|validation] [--salts 5] [--boot 10000] [--receipt FILE]
//
// Everything is a function of the checkpoint, the seeds below and this file: the solver evaluates
// its own elementary functions and the policy decides in integers.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const ENGINE = join(__dir, '..', 'engine');
const imp = (name) => import(pathToFileURL(join(ENGINE, 'dist', `${name}.js`)).href);
const POLICY_TS = join(ENGINE, 'src', 'settlingPolicy.ts');

const argVal = (flag, fallback = null) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
};
const hasFlag = (flag) => process.argv.includes(flag);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

const fz = await imp('frozenSolver');
const fsn = await imp('frozenSolverNode');
const rc = await imp('recursiveController');

const HIDDEN = 12;
const PRICES = [8000, 16000, 32000, 64000, 128000];
const FIT_SALT_BASE = 0x5E77_1E00n;
const EVAL_SALT_BASE = 0x0E7A_1000n;

// ── problems ─────────────────────────────────────────────────────────────────────────────────

const { fitted, heldOut } = fz.mulProblems();
const inValidation = ([a, b]) => fz.splitmix64Hash((BigInt(a) << 8n) ^ BigInt(b) ^ 0x7A11Dn) % 5n === 0n;
const trainRoots = fitted.filter((p) => !inValidation(p));
const validationRoots = fitted.filter(inValidation);
// The held-out products split once by hash: a practice half the organism may settle WITHOUT answers
// (--practice, label-free only) and an exam half that no fit, selection or practice ever touches.
const inPractice = ([a, b]) => fz.splitmix64Hash((BigInt(a) << 8n) ^ BigInt(b) ^ 0xE7A3n) % 2n === 0n;
const practiceRoots = heldOut.filter(inPractice);
const examRoots = heldOut.filter((p) => !inPractice(p));

const truthOf = (label) => {
  const m = /^(\d+)([*+])(\d+)$/.exec(label);
  if (!m) return null;
  return String(m[2] === '*' ? Number(m[1]) * Number(m[3]) : Number(m[1]) + Number(m[3]));
};

// ── deterministic generator for exploration and initial weights ─────────────────────────────

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── rollouts ─────────────────────────────────────────────────────────────────────────────────

/**
 * What a finished branch is credited with. 'truth' compares its answer with the true value of its
 * label; 'self' asks only whether its standing answer verifies itself under the solver's own checker.
 */
const creditOf = (signal) => (signal === 'self' ? (s) => s.settled : (s, label) => s.key === truthOf(label));

/**
 * Every decision met while `behave` settles the roots, each with the outcome of every allowed move.
 * `audit` (optional) counts, after the credit is fixed, the branches whose settled answer is wrong:
 * the checker's false positives under the search pressure of the fit. Nothing in the fit reads it.
 */
function collect(solver, roots, salts, continuation, epsilon, seed, { signal = 'truth', capShares = [1], audit = null, decideFirst = false } = {}) {
  const rand = mulberry32(seed);
  const credit = creditOf(signal);
  const samples = [];
  for (const salt of salts) {
    const memo = new Map();
    const arith = new rc.ArithmeticSettling(solver, { salt, memo });
    for (const [a, b] of roots) {
      const share = capShares.length === 1 ? capShares[0] : capShares[Math.floor(rand() * capShares.length)];
      const cap = Math.floor(rc.flatSixteen(solver, a, b, salt).work * share);
      const met = [];
      const prefixes = new Map();
      const behave = (state, allowed) => {
        let action = continuation(state, allowed);
        if (rand() < epsilon) {
          const open = rc.SETTLING_ACTIONS.filter((_, i) => allowed[i]);
          action = open[Math.floor(rand() * open.length)];
        }
        return action;
      };
      rc.settle(arith.product(a, b), {
        decide: behave,
        budget: rc.newBudget(cap),
        maxSplitDepth: 1,
        decideFirst,
        onDecision: (state, allowed, action, path) => {
          const prefix = prefixes.get(path) ?? [];
          met.push({
            problem: state.problem,
            depth: state.depth,
            prefix: prefix.slice(),
            allowed: allowed.slice(),
            features: Array.from(rc.settlingFeatures(state)),
            startWork: state.budget.workLeft + state.spent.work,
            startCalls: state.budget.callsLeft + state.spent.calls,
            spentWork: state.spent.work,
            workCap: state.budget.workCap,
          });
          prefix.push(action);
          prefixes.set(path, prefix);
        },
      });
      for (const d of met) {
        const outcomes = [null, null, null, null];
        for (let ai = 0; ai < 4; ai++) {
          if (!d.allowed[ai]) continue;
          let k = 0;
          const decide = (state, allowed) => {
            if (state.problem === d.problem && state.depth === d.depth) {
              const i = k++;
              if (i < d.prefix.length) return d.prefix[i];
              if (i === d.prefix.length) return rc.SETTLING_ACTIONS[ai];
            }
            return continuation(state, allowed);
          };
          const s = rc.settle(d.problem, { decide, budget: { workCap: d.workCap, workLeft: d.startWork, callsLeft: d.startCalls }, maxSplitDepth: 1, decideFirst }, d.depth, 'r');
          outcomes[ai] = { work: Math.max(0, s.work - d.spentWork), right: credit(s, d.problem.label) };
          if (audit) {
            audit.branches++;
            if (s.settled) {
              audit.settled++;
              if (s.key !== truthOf(d.problem.label)) audit.settledWrong++;
            }
          }
        }
        samples.push({ f: d.features, allowed: d.allowed, outcomes, kind: d.problem.kind, depth: d.depth });
      }
    }
  }
  return samples;
}

// ── fitting ──────────────────────────────────────────────────────────────────────────────────

function costsOf(sample, price) {
  return sample.outcomes.map((o) => (o ? o.work + (o.right ? 0 : price) : Infinity));
}

/** Fits the policy to the move of least expected cost, balanced evenly across problem kinds (product, sum, part-sum). */
function fit(samples, price, seed, decideFirst = false) {
  const F = rc.SETTLING_FEATURE_COUNT;
  const rand = mulberry32(seed);
  const init = (n, s) => Float64Array.from({ length: n }, () => (rand() * 2 - 1) * s);
  const P = { w1: init(HIDDEN * F, 0.3), b1: new Float64Array(HIDDEN), w2: init(4 * HIDDEN, 0.3), b2: new Float64Array(4) };
  const names = ['w1', 'b1', 'w2', 'b2'];
  const m = Object.fromEntries(names.map((n) => [n, new Float64Array(P[n].length)]));
  const v = Object.fromEntries(names.map((n) => [n, new Float64Array(P[n].length)]));
  const X = samples.map((s) => Float64Array.from(s.f, (q) => q / 256));
  const kindCounts = new Array(rc.SETTLING_KINDS.length).fill(0);
  for (const s of samples) kindCounts[s.kind] = (kindCounts[s.kind] || 0) + 1;
  const activeKinds = kindCounts.filter((c) => c > 0).length || 1;
  const sampleWeights = samples.map((s) => samples.length / (activeKinds * Math.max(1, kindCounts[s.kind] || 1)));
  const totalWeight = sampleWeights.reduce((a, b) => a + b, 0) || samples.length;
  const R = samples.map((s) => {
    const c = costsOf(s, price);
    const lo = Math.min(...c);
    // Pure expected-cost regret avoids single-rollout argmin collapse onto Stop when an unverified root fails to verify.
    const regret = c.map((x) => (Number.isFinite(x) ? Math.min(3, (x - lo) / price) : 0));
    const anyRight = s.outcomes.some((o) => o && o.right);
    return { regret, best: c.indexOf(lo), anyRight };
  });
  const h = new Float64Array(HIDDEN);
  const z = new Float64Array(4);
  const p = new Float64Array(4);
  const lr = 0.02;
  for (let epoch = 1; epoch <= 750; epoch++) {
    const g = Object.fromEntries(names.map((n) => [n, new Float64Array(P[n].length)]));
    for (let si = 0; si < samples.length; si++) {
      const x = X[si];
      const allowed = samples[si].allowed;
      const sw = sampleWeights[si];
      for (let j = 0; j < HIDDEN; j++) {
        let acc = P.b1[j];
        for (let i = 0; i < F; i++) acc += P.w1[j * F + i] * x[i];
        h[j] = acc > 0 ? acc : 0;
      }
      let zmax = -Infinity;
      for (let a = 0; a < 4; a++) {
        let acc = P.b2[a];
        for (let j = 0; j < HIDDEN; j++) acc += P.w2[a * HIDDEN + j] * h[j];
        z[a] = acc;
        if (allowed[a] && acc > zmax) zmax = acc;
      }
      let sum = 0;
      for (let a = 0; a < 4; a++) { p[a] = allowed[a] ? Math.exp(z[a] - zmax) : 0; sum += p[a]; }
      let expected = 0;
      for (let a = 0; a < 4; a++) { p[a] /= sum; expected += p[a] * R[si].regret[a]; }
      // Kind-balanced expected regret + cross-entropy ONLY on states where at least one move actually settled right
      const ceWeight = R[si].anyRight ? 0.15 : 0.0;
      for (let a = 0; a < 4; a++) {
        if (!allowed[a]) continue;
        const dz = sw * (p[a] * (R[si].regret[a] - expected) + ceWeight * (p[a] - (a === R[si].best ? 1 : 0)));
        g.b2[a] += dz;
        for (let j = 0; j < HIDDEN; j++) g.w2[a * HIDDEN + j] += dz * h[j];
      }
      for (let j = 0; j < HIDDEN; j++) {
        if (h[j] <= 0) continue;
        let dh = 0;
        for (let a = 0; a < 4; a++) {
          if (!allowed[a]) continue;
          dh += sw * (p[a] * (R[si].regret[a] - expected) + ceWeight * (p[a] - (a === R[si].best ? 1 : 0))) * P.w2[a * HIDDEN + j];
        }
        g.b1[j] += dh;
        for (let i = 0; i < F; i++) g.w1[j * F + i] += dh * x[i];
      }
    }
    for (const n of names) {
      const w = P[n];
      for (let i = 0; i < w.length; i++) {
        const gi = g[n][i] / totalWeight + 1e-4 * w[i];
        m[n][i] = 0.9 * m[n][i] + 0.1 * gi;
        v[n][i] = 0.999 * v[n][i] + 0.001 * gi * gi;
        const mh = m[n][i] / (1 - Math.pow(0.9, epoch));
        const vh = v[n][i] / (1 - Math.pow(0.999, epoch));
        w[i] -= (lr * mh) / (Math.sqrt(vh) + 1e-8);
      }
    }
  }
  const q = (arr) => Array.from(arr, (x) => Math.max(-4095, Math.min(4095, Math.round(x * 256))));
  const policy = { schema: 'plato.settling.policy.v1', features: F, hidden: HIDDEN, w1: q(P.w1), b1: q(P.b1), w2: q(P.w2), b2: q(P.b2) };
  if (decideFirst) policy.decideFirst = true;
  return policy;
}

const deciderOf = (policy) => rc.policyDecider({ weights: rc.policyToInt16(policy), features: policy.features, hidden: policy.hidden });

/** How often the integer policy takes the least-cost move, and its mean regret in work units. */
function agreement(policy, samples, price) {
  const w = rc.policyToInt16(policy);
  let best = 0;
  let regret = 0;
  for (const s of samples) {
    const action = rc.SETTLING_ACTIONS.indexOf(rc.decideAction(w, policy.features, policy.hidden, Int32Array.from(s.f), s.allowed));
    const c = costsOf(s, price);
    const lo = Math.min(...c);
    if (c[action] === lo) best++;
    regret += c[action] - lo;
  }
  return { leastCostShare: Number((best / samples.length).toFixed(4)), meanRegret: Number((regret / samples.length).toFixed(1)) };
}

// ── measurement ──────────────────────────────────────────────────────────────────────────────

function measure(solver, roots, salts, decide, opts = {}) {
  const rows = [];
  for (const salt of salts) {
    const memo = new Map();
    const arith = new rc.ArithmeticSettling(solver, { salt, memo });
    const row = { salt: `0x${salt.toString(16)}`, n: roots.length, right: 0, work: 0, calls: 0, settled: 0, settledWrong: 0, unwound: 0, leakedBits: 0, weightsUntouched: true };
    for (const [a, b] of roots) {
      const cap = Math.floor(rc.flatSixteen(solver, a, b, salt).work * (opts.capShare ?? 1));
      const s = opts.alwaysSplit ? rc.alwaysSplit(arith, a, b, cap, opts.slab) : rc.settleProduct(arith, a, b, decide, cap, opts.slab, { decideFirst: Boolean(opts.decideFirst) });
      const right = s.key === String(a * b);
      row.right += right ? 1 : 0;
      row.work += s.work;
      row.calls += s.calls;
      row.settled += s.settled ? 1 : 0;
      row.settledWrong += s.settled && !right ? 1 : 0;
      row.unwound += s.unwound;
      if (opts.slab) {
        if (s.key !== null && /^\d+$/.test(s.key) && opts.slab.answerOf(0) !== Number(s.key)) throw new Error('the root pocket does not hold the answer');
        row.leakedBits += opts.slab.reset();
        row.weightsUntouched = row.weightsUntouched && opts.slab.weightsUntouched();
      }
      if (opts.perProblem) opts.perProblem(a, b, salt, s, right);
    }
    rows.push(row);
  }
  return rows;
}

function measureFlat(solver, roots, salts, perProblem) {
  return salts.map((salt) => {
    const row = { salt: `0x${salt.toString(16)}`, n: roots.length, right: 0, work: 0, calls: 0, settled: 0, settledWrong: 0 };
    for (const [a, b] of roots) {
      const f = rc.flatSixteen(solver, a, b, salt);
      const right = f.answer === String(a * b);
      row.right += right ? 1 : 0;
      row.work += f.work;
      row.calls += f.calls;
      row.settled += f.settled ? 1 : 0;
      row.settledWrong += f.settled && !right ? 1 : 0;
      if (perProblem) perProblem(a, b, salt, f, right);
    }
    return row;
  });
}

const total = (rows) => {
  const t = { n: 0, right: 0, work: 0, calls: 0, settled: 0, settledWrong: 0, unwound: 0, leakedBits: 0 };
  for (const r of rows) for (const k of Object.keys(t)) t[k] += r[k] ?? 0;
  return { ...t, accuracy: Number((t.right / t.n).toFixed(4)), meanWork: Number((t.work / t.n).toFixed(1)), meanCalls: Number((t.calls / t.n).toFixed(2)) };
};

// ── modes ────────────────────────────────────────────────────────────────────────────────────

function readPolicy(file = POLICY_TS) {
  if (!existsSync(file)) throw new Error(`${file} is not written yet: run --fit`);
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) return JSON.parse(text);
  const m = /export const SETTLING_POLICY: SettlingPolicy = (\{[\s\S]*?\n\});/.exec(text);
  if (!m) throw new Error(`${file} does not hold a policy`);
  return JSON.parse(m[1]);
}

function writePolicy(policy, provenance, file = POLICY_TS) {
  const body = JSON.stringify(policy, null, 2);
  const text = `// settlingPolicy.ts — the fitted settling policy (written by dwelling/settling-train.mjs --fit)
//
// ${rc.policyWeightCount(policy)} 16-bit integers: ${policy.features} inputs, ${policy.hidden} hidden units, 4 moves
// (Stop, Retry, Deepen, Split). Fitted on rollouts of the frozen base solver over its own fitted
// split; the held-out products were not used. Provenance:
//   checkpoint  ${provenance.checkpoint}
//   signal      ${provenance.signal}
//   rollouts    work limits drawn per product from ${provenance.capShares.join(', ')} x flat sixteen's work${provenance.decideFirst ? ', asked before the first candidate' : ''}
//   samples     ${provenance.samples} decision states, rounds ${provenance.rounds}, price ${provenance.price}
//   validation  ${provenance.validation}

import type { SettlingPolicy } from './recursiveController.js';

export const SETTLING_POLICY_SHA256 = '${sha256(JSON.stringify(policy))}';

export const SETTLING_POLICY: SettlingPolicy = ${body};
`;
  writeFileSync(file, text, 'utf8');
}

async function runFit() {
  const solver = fsn.loadFrozenSolver();
  const rounds = Number.parseInt(argVal('--rounds', '3'), 10);
  const nSalts = Number.parseInt(argVal('--salts', '2'), 10);
  const signal = argVal('--signal', 'truth');
  if (signal !== 'truth' && signal !== 'self') throw new Error('--signal is truth or self');
  const aggregate = argVal('--aggregate', 'all');
  if (aggregate !== 'all' && aggregate !== 'fresh') throw new Error('--aggregate is all or fresh');
  const capShares = argVal('--cap-shares', '1').split(',').map(Number);
  if (!capShares.every((x) => x > 0 && x <= 1)) throw new Error('--cap-shares are in (0, 1]');
  const policyOut = argVal('--policy-out', POLICY_TS);
  const decideFirst = hasFlag('--decide-first');
  const practice = hasFlag('--practice');
  if (practice && signal !== 'self') throw new Error('--practice settles held-out products without their answers: it needs --signal self');
  const fitRoots = practice ? trainRoots.concat(practiceRoots) : trainRoots;
  const salts = Array.from({ length: nSalts }, (_, i) => FIT_SALT_BASE + BigInt(i));
  const valSalts = [FIT_SALT_BASE + 0x100n];
  // the score a policy is selected by on validation: right answers under 'truth', settled answers under 'self'
  const scoreOf = (t) => (signal === 'self' ? t.settled : t.right) / t.n;
  const audit = { branches: 0, settled: 0, settledWrong: 0 };
  const log = [];
  let samples = [];
  let continuation = rc.handRule;
  let best = null;
  const hand = total(measure(solver, validationRoots, valSalts, rc.handRule));
  console.error(`[fit] signal ${signal}, aggregate ${aggregate}, cap shares ${capShares.join(',')}, decide first ${decideFirst}, practice ${practice ? `${practiceRoots.length} unlabeled held-out products (exam half: ${examRoots.length}, untouched)` : 'none'}`);
  console.error(`[fit] train roots ${trainRoots.length}, validation roots ${validationRoots.length}, held-out roots ${heldOut.length} (untouched)`);
  console.error(`[fit] hand rule on validation: score ${scoreOf(hand).toFixed(4)}, accuracy ${hand.accuracy}, mean work ${hand.meanWork}`);
  for (let round = 1; round <= rounds; round++) {
    const fresh = collect(solver, fitRoots, salts, continuation, round === 1 ? 0.35 : 0.2, 1000 + round, { signal, capShares, audit, decideFirst });
    samples = aggregate === 'fresh' ? fresh : samples.concat(fresh);
    console.error(`[fit] round ${round}: ${fresh.length} decision states collected (${samples.length} fitted on) · audit: ${audit.settledWrong} settled-but-wrong of ${audit.settled} settled branches`);
    for (const price of PRICES) {
      const policy = fit(samples, price, 77 + round, decideFirst);
      const val = total(measure(solver, validationRoots, valSalts, deciderOf(policy), { decideFirst }));
      const agr = agreement(policy, samples, price);
      const score = scoreOf(val);
      const entry = { round, price, samples: samples.length, validation: { score: Number(score.toFixed(4)), settledRate: Number((val.settled / val.n).toFixed(4)), accuracy: val.accuracy, meanWork: val.meanWork, settledWrong: val.settledWrong }, onSamples: agr };
      log.push(entry);
      console.error(`[fit]   price ${price}: validation score ${score.toFixed(4)} (accuracy ${val.accuracy}, settled ${val.settled}/${val.n}), mean work ${val.meanWork} · least-cost share ${agr.leastCostShare}, mean regret ${agr.meanRegret}`);
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && val.meanWork < best.val.meanWork)) best = { policy, val, score, round, price, samples: samples.length };
    }
    continuation = deciderOf(best.policy);
  }
  const byKind = {};
  for (const s of samples) {
    const k = rc.SETTLING_KINDS[s.kind];
    byKind[k] ??= { states: 0, leastCost: { stop: 0, retry: 0, deepen: 0, split: 0 } };
    byKind[k].states++;
    const c = costsOf(s, best.price);
    byKind[k].leastCost[rc.SETTLING_ACTIONS[c.indexOf(Math.min(...c))]]++;
  }
  writePolicy(best.policy, {
    checkpoint: fz.FROZEN_CHECKPOINT_SHA256,
    signal: signal === 'self' ? 'self (credit and selection from the checker alone; the true answer is not read)' : 'truth (credit and selection from the true answer)',
    capShares,
    decideFirst,
    samples: best.samples,
    rounds: best.round,
    price: best.price,
    validation: `accuracy ${best.val.accuracy}, settled ${best.val.settled}/${best.val.n}, mean work ${best.val.meanWork} on ${validationRoots.length} fitted-split products (hand rule: ${hand.accuracy}, ${hand.meanWork})`,
  }, policyOut);
  const out = {
    schema: 'plato.settling.fit.v1',
    checkpointSha256: fz.FROZEN_CHECKPOINT_SHA256,
    signal,
    aggregate,
    capShares,
    decideFirst,
    practice: practice ? { products: practiceRoots.length, examUntouched: examRoots.length, rule: 'splitmix64((a << 8) ^ b ^ 0xE7A3) % 2 == 0' } : null,
    policyOut,
    trainRoots: trainRoots.length,
    validationRoots: validationRoots.length,
    heldOutRootsUntouched: heldOut.length,
    salts: salts.map((s) => `0x${s.toString(16)}`),
    hidden: HIDDEN,
    features: rc.SETTLING_FEATURES,
    handRuleOnValidation: { score: Number(scoreOf(hand).toFixed(4)), accuracy: hand.accuracy, settled: hand.settled, meanWork: hand.meanWork },
    log,
    chosen: { round: best.round, price: best.price, samples: best.samples, validation: best.val, policySha256: sha256(JSON.stringify(best.policy)) },
    leastCostMovesByKind: byKind,
    // computed from the true answers after every credit was fixed; the fit and the selection never read it
    checkerAuditOnTrainingBranches: audit,
    solverMeter: solver.meter,
  };
  const receipt = argVal('--receipt');
  if (receipt) writeFileSync(receipt, `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
}

/** p-value of the exact two-sided sign test on discordant pairs (McNemar). */
function mcnemarExact(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let tail = 0;
  let term = Math.pow(0.5, n);
  for (let i = 0; i <= k; i++) {
    tail += term;
    term = (term * (n - i)) / (i + 1);
  }
  return Math.min(1, 2 * tail);
}

async function runEvaluate() {
  const solver = fsn.loadFrozenSolver();
  const policy = readPolicy(argVal('--policy-in', POLICY_TS));
  const nSalts = Number.parseInt(argVal('--salts', '5'), 10);
  const salts = Array.from({ length: nSalts }, (_, i) => EVAL_SALT_BASE + BigInt(i));
  const slab = new rc.SettlingSlab(policy, Uint8Array.from({ length: 16 }, (_, i) => (i * 37 + 11) & 0xff));
  const decide = rc.policyDecider(slab);

  const flatRight = new Map();
  const flat = measureFlat(solver, heldOut, salts, (a, b, salt, f, right) => flatRight.set(`${a}*${b}|${salt}`, right));
  let both = 0, onlyController = 0, onlyFlat = 0, neither = 0, cheaper = 0;
  const flatWorkOf = new Map();
  for (const salt of salts) for (const [a, b] of heldOut) flatWorkOf.set(`${a}*${b}|${salt}`, rc.flatSixteen(solver, a, b, salt).work);
  const actionCounts = { product: { stop: 0, retry: 0, deepen: 0, split: 0 }, sum: { stop: 0, retry: 0, deepen: 0, split: 0 }, 'part-sum': { stop: 0, retry: 0, deepen: 0, split: 0 } };
  const tally = (s) => {
    for (const act of s.actions) actionCounts[rc.SETTLING_KINDS[s.kind]][act]++;
    for (const c of s.children) tally(c);
  };
  const controller = measure(solver, heldOut, salts, decide, {
    decideFirst: Boolean(policy.decideFirst),
    slab,
    perProblem: (a, b, salt, s, right) => {
      const fr = flatRight.get(`${a}*${b}|${salt}`);
      if (right && fr) both++; else if (right) onlyController++; else if (fr) onlyFlat++; else neither++;
      if (s.work < flatWorkOf.get(`${a}*${b}|${salt}`)) cheaper++;
      tally(s);
    },
  });
  const split = measure(solver, heldOut, salts, null, { alwaysSplit: true });
  const hand = measure(solver, heldOut, salts, rc.handRule);
  // the same decisions without a slab: the pockets record and unwind, they do not decide
  const bare = measure(solver, heldOut, salts.slice(0, 1), deciderOf(policy), { decideFirst: Boolean(policy.decideFirst) });

  // curves: accuracy against the work allowed, as a share of what sixteen candidates cost
  const shares = [0.125, 0.25, 0.375, 0.5, 0.75, 1];
  const curveSalts = salts;
  const curves = {
    controller: shares.map((share) => ({ share, ...pick(total(measure(solver, heldOut, curveSalts, deciderOf(policy), { capShare: share, decideFirst: Boolean(policy.decideFirst) }))) })),
    alwaysSplit: shares.map((share) => ({ share, ...pick(total(measure(solver, heldOut, curveSalts, null, { alwaysSplit: true, capShare: share }))) })),
    flat: [1, 2, 4, 8, 16].map((k) => ({ candidates: k, ...pick(flatK(solver, heldOut, curveSalts, k)) })),
  };

  const tf = total(flat), tc = total(controller), ts = total(split), th = total(hand);
  const out = {
    schema: 'plato.settling.receipt.v1',
    date: new Date().toISOString(),
    baseSolver: {
      checkpoint: 'NeonMath-PureSS-0.76M@e50e352 models/neonmath_softspace2.n4ss',
      checkpointSha256: fz.FROZEN_CHECKPOINT_SHA256,
      parameters: solver.parameters,
      fittedTicks: solver.fittedTicks,
      kernel: 'native/softspace_frozen_solver.c as engine/assets/softspace_frozen_solver.wasm',
      kernelWasmSha256: sha256(readFileSync(join(ENGINE, 'assets', 'softspace_frozen_solver.wasm'))),
      frozen: 'the weights are decoded once from the checkpoint and never written',
    },
    policy: { sha256: sha256(JSON.stringify(policy)), weights: rc.policyWeightCount(policy), features: policy.features, hidden: policy.hidden },
    problems: {
      heldOut: heldOut.length,
      rule: 'every product a*b with 3 <= a, b <= 39 that the checkpoint authors hash-held-out of fitting (splitmix64((a << 16) ^ b ^ 0x3333) % 10 == 0); none was used to fit or select the policy',
      salts: salts.map((s) => `0x${s.toString(16)}`),
      checker: 'the checkpoint authors\' scratchpad self-consistency check, the same for every method; it never sees the true answer',
      workUnit: 'positions times executed layers, every candidate of every method counted',
      workLimit: 'each method may spend on a product at most what the sixteen candidates cost on that product',
    },
    BEFORE_flatSixteen: { ...tf, perSalt: flat },
    AFTER_controller: { ...tc, perSalt: controller, movesTaken: actionCounts },
    alwaysSplitRule: { ...ts, perSalt: split },
    handRule: { ...th, perSalt: hand },
    controllerAgainstFlat: {
      accuracyGain: Number((tc.accuracy - tf.accuracy).toFixed(4)),
      workRatio: Number((tc.meanWork / tf.meanWork).toFixed(4)),
      bothRight: both, onlyControllerRight: onlyController, onlyFlatRight: onlyFlat, neitherRight: neither,
      mcnemarExactP: mcnemarExact(onlyController, onlyFlat),
      productsWhereControllerSpentLess: cheaper,
      productsCompared: both + onlyController + onlyFlat + neither,
      beatsFlatInAccuracy: tc.accuracy > tf.accuracy,
      beatsFlatInWork: tc.meanWork < tf.meanWork,
    },
    controllerAgainstAlwaysSplit: {
      accuracyGain: Number((tc.accuracy - ts.accuracy).toFixed(4)),
      workRatio: Number((tc.meanWork / ts.meanWork).toFixed(4)),
      keepRule: 'keep the controller only if it beats both rules at the same cost, or matches the better rule\'s accuracy with less work',
      keeps: (tc.accuracy > ts.accuracy && tc.accuracy > tf.accuracy && tc.meanWork <= Math.max(ts.meanWork, tf.meanWork)) || (tc.accuracy >= Math.max(ts.accuracy, tf.accuracy) && tc.meanWork < (ts.accuracy >= tf.accuracy ? ts.meanWork : tf.meanWork)),
    },
    pockets: {
      slabBytes: slab.vault.nbytes,
      carriers: slab.vault.count,
      ...slab.audit,
      leakedBitsAfterEveryProblem: tc.leakedBits,
      weightsUntouched: controller.every((r) => r.weightsUntouched),
      sameOutcomeWithoutSlab: bare[0].right === controller[0].right && bare[0].work === controller[0].work,
    },
    curves,
    solverMeter: solver.meter,
  };
  const receipt = argVal('--receipt');
  if (receipt) writeFileSync(receipt, `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
}

const pick = (t) => ({ accuracy: t.accuracy, meanWork: t.meanWork, meanCalls: t.meanCalls });

// ── compare: several policies at matched work limits, paired by product ─────────────────────

/**
 * One method on every held-out product and salt at one work limit, product by product. `memos`
 * holds one solver memo per salt shared by every method: the solver is a pure function of
 * (prompt, ticks, temperature, seed), so sharing it changes no candidate, only the wall time.
 */
function perProduct(solver, roots, salts, method, share, memos, capOf) {
  const rows = [];
  for (const salt of salts) {
    const memo = memos.get(salt);
    const arith = new rc.ArithmeticSettling(solver, { salt, memo });
    for (const [a, b] of roots) {
      const cap = Math.floor(capOf(a, b, salt) * share);
      const s = method.alwaysSplit ? rc.alwaysSplit(arith, a, b, cap) : rc.settleProduct(arith, a, b, method.decide, cap, undefined, { decideFirst: Boolean(method.decideFirst) });
      rows.push({ a, b, salt, right: s.key === String(a * b), settled: s.settled, work: s.work, calls: s.calls });
    }
  }
  return rows;
}

/** The standing method cut to its first k candidates, product by product (k = 16 is flat sixteen's budget). */
function perProductFlatK(solver, roots, salts, k) {
  const temps = [0, 0, ...rc.SAMPLING_TEMPERATURES];
  const rows = [];
  for (const salt of salts) {
    for (const [a, b] of roots) {
      const prompt = fz.mulPrompt(a, b);
      let rng = fz.splitmix64Hash(salt ^ (BigInt(a) << 32n) ^ BigInt(b));
      const support = new Map();
      const verifies = new Set();
      const cands = [];
      let work = 0;
      for (let i = 0; i < k; i++) {
        const th = solver.think(prompt, { seed: rng, temp: temps[i], which: i === 1 ? 1 : 0 });
        rng = th.rng;
        work += th.work;
        cands.push(th.answer);
        support.set(th.answer, (support.get(th.answer) ?? 0) + rc.exactOrderExp(th.logp) * (th.gate === 2 ? 25 : th.gate === 1 ? 1 : 0.005));
        if (th.gate === 2) verifies.add(th.answer);
      }
      // the method's own vote, as flatK above casts it: support by probability and checker
      let top = null;
      for (const c of cands) if (top === null || support.get(c) > support.get(top)) top = c;
      rows.push({ a, b, salt, right: top === String(a * b), settled: verifies.has(top), work, calls: k });
    }
  }
  return rows;
}

const summarize = (rows) => {
  const n = rows.length;
  let right = 0, settled = 0, settledWrong = 0, work = 0, calls = 0;
  for (const r of rows) { right += r.right; settled += r.settled; settledWrong += r.settled && !r.right; work += r.work; calls += r.calls; }
  return { n, right, settled, settledWrong, accuracy: Number((right / n).toFixed(4)), settledRate: Number((settled / n).toFixed(4)), meanWork: Number((work / n).toFixed(1)), meanCalls: Number((calls / n).toFixed(2)) };
};

/**
 * Paired comparison of method X against method Y over the same products and salts. The salts of one
 * product move together: the bootstrap resamples the distinct products, and the sign-flip test
 * exchanges X and Y within a product. Both are seeded, so the receipt is reproducible.
 */
function pairedByProduct(rowsX, rowsY, nBoot, seed) {
  const key = (r) => `${r.a}*${r.b}`;
  const byProduct = new Map();
  for (let i = 0; i < rowsX.length; i++) {
    const x = rowsX[i], y = rowsY[i];
    if (key(x) !== key(y) || x.salt !== y.salt) throw new Error('paired rows are not aligned');
    const d = byProduct.get(key(x)) ?? { dRight: 0, workX: 0, workY: 0, m: 0 };
    d.dRight += (x.right ? 1 : 0) - (y.right ? 1 : 0);
    d.workX += x.work;
    d.workY += y.work;
    d.m++;
    byProduct.set(key(x), d);
  }
  const ds = Array.from(byProduct.values());
  const P = ds.length;
  const m = ds[0].m;
  const meanOf = (idx) => { let s = 0; for (const i of idx) s += ds[i].dRight; return s / (idx.length * m); };
  const ratioOf = (idx) => { let wx = 0, wy = 0; for (const i of idx) { wx += ds[i].workX; wy += ds[i].workY; } return wx / wy; };
  const all = ds.map((_, i) => i);
  const rand = mulberry32(seed);
  const boots = new Float64Array(nBoot);
  const ratios = new Float64Array(nBoot);
  const idx = new Array(P);
  for (let t = 0; t < nBoot; t++) {
    for (let i = 0; i < P; i++) idx[i] = Math.floor(rand() * P);
    boots[t] = meanOf(idx);
    ratios[t] = ratioOf(idx);
  }
  boots.sort();
  ratios.sort();
  const q = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(p * arr.length)))];
  const observed = meanOf(all);
  let extreme = 0;
  for (let t = 0; t < nBoot; t++) {
    let s = 0;
    for (let i = 0; i < P; i++) s += rand() < 0.5 ? ds[i].dRight : -ds[i].dRight;
    if (Math.abs(s / (P * m)) >= Math.abs(observed) - 1e-12) extreme++;
  }
  let onlyX = 0, onlyY = 0;
  for (let i = 0; i < rowsX.length; i++) { if (rowsX[i].right && !rowsY[i].right) onlyX++; else if (!rowsX[i].right && rowsY[i].right) onlyY++; }
  return {
    products: P,
    saltsPerProduct: m,
    accuracyGain: Number(observed.toFixed(4)),
    accuracyGainCI95: [Number(q(boots, 0.025).toFixed(4)), Number(q(boots, 0.975).toFixed(4))],
    workRatio: Number(ratioOf(all).toFixed(4)),
    workRatioCI95: [Number(q(ratios, 0.025).toFixed(4)), Number(q(ratios, 0.975).toFixed(4))],
    signFlipP: Number(((extreme + 1) / (nBoot + 1)).toPrecision(3)),
    discordant: { onlyX, onlyY },
  };
}

async function runCompare() {
  const solver = fsn.loadFrozenSolver();
  const specs = (argVal('--policies', '') ?? '').split(',').filter(Boolean).map((x) => {
    const [name, file] = x.split('=');
    const policy = readPolicy(file);
    return { name, file, sha256: sha256(JSON.stringify(policy)), decideFirst: Boolean(policy.decideFirst), policy };
  });
  const shares = argVal('--shares', '0.25,0.5,1').split(',').map(Number);
  const nSalts = Number.parseInt(argVal('--salts', '5'), 10);
  const nBoot = Number.parseInt(argVal('--boot', '10000'), 10);
  const rootsArg = argVal('--roots', 'held-out');
  const onValidation = rootsArg === 'validation';
  // validation draws its salts where the fit's validation does; the held-out products keep theirs
  const roots = onValidation ? validationRoots : rootsArg === 'exam' ? examRoots : rootsArg === 'practice' ? practiceRoots : heldOut;
  const salts = Array.from({ length: nSalts }, (_, i) => (onValidation ? FIT_SALT_BASE + 0x100n : EVAL_SALT_BASE) + BigInt(i));
  const memos = new Map(salts.map((s) => [s, new Map()]));
  const caps = new Map();
  const capOf = (a, b, salt) => {
    const k = `${a}*${b}|${salt}`;
    if (!caps.has(k)) caps.set(k, rc.flatSixteen(solver, a, b, salt).work);
    return caps.get(k);
  };
  const methods = [
    { name: 'alwaysSplit', alwaysSplit: true },
    { name: 'handRule', decide: rc.handRule },
    ...specs.map((s) => ({ name: s.name, decide: deciderOf(s.policy), decideFirst: Boolean(s.policy.decideFirst) })),
  ];
  const results = {};
  for (const share of shares) {
    const rows = {};
    for (const mth of methods) {
      const t0 = Date.now();
      rows[mth.name] = perProduct(solver, roots, salts, mth, share, memos, capOf);
      console.error(`[compare] share ${share} ${mth.name}: ${JSON.stringify(summarize(rows[mth.name]))} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    }
    const k = Math.max(1, Math.round(16 * share));
    rows[`flat${k}`] = perProductFlatK(solver, roots, salts, k);
    const summary = Object.fromEntries(Object.entries(rows).map(([n, r]) => [n, summarize(r)]));
    const pairs = {};
    let seed = 0x5eed;
    for (const s of specs) {
      for (const base of ['alwaysSplit', 'handRule', ...specs.map((o) => o.name).filter((o) => o !== s.name)]) {
        pairs[`${s.name} vs ${base}`] = pairedByProduct(rows[s.name], rows[base], nBoot, seed++);
      }
    }
    pairs['handRule vs alwaysSplit'] = pairedByProduct(rows.handRule, rows.alwaysSplit, nBoot, seed++);
    results[String(share)] = { summary, pairs };
  }
  const out = {
    schema: 'plato.settling.compare.v1',
    date: new Date().toISOString(),
    checkpointSha256: fz.FROZEN_CHECKPOINT_SHA256,
    kernelWasmSha256: sha256(readFileSync(join(ENGINE, 'assets', 'softspace_frozen_solver.wasm'))),
    policies: specs.map(({ name, file, sha256: h, decideFirst }) => ({ name, file, sha256: h, decideFirst })),
    problems: { roots: rootsArg, count: roots.length, salts: salts.map((s) => `0x${s.toString(16)}`), workLimit: 'share x what the sixteen candidates cost on that product and salt' },
    statistics: `paired by product: ${nBoot} bootstrap resamples of the ${roots.length} distinct products (95% percentile interval) and ${nBoot} within-product sign flips (two-sided); a product's salts move together`,
    results,
    solverMeter: solver.meter,
  };
  const receipt = argVal('--receipt');
  if (receipt) writeFileSync(receipt, `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
}


/** The standing method cut to its first k candidates (k = 16 is the method itself). */
function flatK(solver, roots, salts, k) {
  const temps = [0, 0, ...rc.SAMPLING_TEMPERATURES];
  const t = { n: 0, right: 0, work: 0, calls: 0, settled: 0, settledWrong: 0, unwound: 0, leakedBits: 0 };
  for (const salt of salts) {
    for (const [a, b] of roots) {
      const prompt = fz.mulPrompt(a, b);
      let rng = fz.splitmix64Hash(salt ^ (BigInt(a) << 32n) ^ BigInt(b));
      const cands = [];
      for (let i = 0; i < k; i++) {
        const th = solver.think(prompt, { seed: rng, temp: temps[i], which: i === 1 ? 1 : 0 });
        rng = th.rng;
        cands.push({ key: th.answer, gate: th.gate, logp: th.logp, work: th.work, calls: 1, via: 'first' });
        t.work += th.work;
      }
      // the method's own vote: support by probability and checker, no precedence for a verified candidate
      const support = new Map();
      for (const c of cands) support.set(c.key, (support.get(c.key) ?? 0) + rc.exactOrderExp(c.logp) * (c.gate === 2 ? 25 : c.gate === 1 ? 1 : 0.005));
      let top = null;
      for (const c of cands) if (top === null || support.get(c.key) > support.get(top)) top = c.key;
      t.n++;
      t.calls += k;
      t.right += top === String(a * b) ? 1 : 0;
    }
  }
  return { ...t, accuracy: Number((t.right / t.n).toFixed(4)), meanWork: Number((t.work / t.n).toFixed(1)), meanCalls: k };
}

if (hasFlag('--fit')) await runFit();
else if (hasFlag('--evaluate')) await runEvaluate();
else if (hasFlag('--compare')) await runCompare();
else {
  console.error('usage: settling-train.mjs --fit [--rounds N] [--salts N] [--signal truth|self] [--aggregate all|fresh] [--cap-shares S,..] [--policy-out FILE] [--receipt FILE] | --evaluate [--salts N] [--policy-in FILE] [--receipt FILE] | --compare --policies name=FILE,.. [--shares S,..] [--salts N] [--boot N] [--receipt FILE]');
  process.exit(2);
}
