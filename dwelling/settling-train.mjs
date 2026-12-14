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
//
//   node dwelling/settling-train.mjs --fit [--rounds 3] [--salts 2]
//   node dwelling/settling-train.mjs --evaluate [--salts 5] [--receipt FILE]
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
const PRICES = [4000, 8000, 16000, 32000];
const FIT_SALT_BASE = 0x5E77_1E00n;
const EVAL_SALT_BASE = 0x0E7A_1000n;

// ── problems ─────────────────────────────────────────────────────────────────────────────────

const { fitted, heldOut } = fz.mulProblems();
const inValidation = ([a, b]) => fz.splitmix64Hash((BigInt(a) << 8n) ^ BigInt(b) ^ 0x7A11Dn) % 5n === 0n;
const trainRoots = fitted.filter((p) => !inValidation(p));
const validationRoots = fitted.filter(inValidation);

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

/** Every decision met while `behave` settles the roots, each with the outcome of every allowed move. */
function collect(solver, roots, salts, continuation, epsilon, seed) {
  const rand = mulberry32(seed);
  const samples = [];
  for (const salt of salts) {
    const memo = new Map();
    const arith = new rc.ArithmeticSettling(solver, { salt, memo });
    for (const [a, b] of roots) {
      const cap = rc.flatSixteen(solver, a, b, salt).work;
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
        const truth = truthOf(d.problem.label);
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
          const s = rc.settle(d.problem, { decide, budget: { workCap: d.workCap, workLeft: d.startWork, callsLeft: d.startCalls }, maxSplitDepth: 1 }, d.depth, 'r');
          outcomes[ai] = { work: Math.max(0, s.work - d.spentWork), right: s.key === truth };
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

/** Fits the policy to the move of least cost: expected regret under the masked softmax plus a little cross-entropy to the best move. */
function fit(samples, price, seed) {
  const F = rc.SETTLING_FEATURE_COUNT;
  const rand = mulberry32(seed);
  const init = (n, s) => Float64Array.from({ length: n }, () => (rand() * 2 - 1) * s);
  const P = { w1: init(HIDDEN * F, 0.3), b1: new Float64Array(HIDDEN), w2: init(4 * HIDDEN, 0.3), b2: new Float64Array(4) };
  const names = ['w1', 'b1', 'w2', 'b2'];
  const m = Object.fromEntries(names.map((n) => [n, new Float64Array(P[n].length)]));
  const v = Object.fromEntries(names.map((n) => [n, new Float64Array(P[n].length)]));
  const X = samples.map((s) => Float64Array.from(s.f, (q) => q / 256));
  const R = samples.map((s) => {
    const c = costsOf(s, price);
    const lo = Math.min(...c);
    return { regret: c.map((x) => (Number.isFinite(x) ? Math.min(3, (x - lo) / price) : 0)), best: c.indexOf(lo) };
  });
  const h = new Float64Array(HIDDEN);
  const z = new Float64Array(4);
  const p = new Float64Array(4);
  const lr = 0.02;
  for (let epoch = 1; epoch <= 700; epoch++) {
    const g = Object.fromEntries(names.map((n) => [n, new Float64Array(P[n].length)]));
    for (let si = 0; si < samples.length; si++) {
      const x = X[si];
      const allowed = samples[si].allowed;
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
      // d/dz of expected regret + 0.2 * cross-entropy to the least-cost move
      for (let a = 0; a < 4; a++) {
        if (!allowed[a]) continue;
        const dz = p[a] * (R[si].regret[a] - expected) + 0.2 * (p[a] - (a === R[si].best ? 1 : 0));
        g.b2[a] += dz;
        for (let j = 0; j < HIDDEN; j++) g.w2[a * HIDDEN + j] += dz * h[j];
      }
      for (let j = 0; j < HIDDEN; j++) {
        if (h[j] <= 0) continue;
        let dh = 0;
        for (let a = 0; a < 4; a++) {
          if (!allowed[a]) continue;
          dh += (p[a] * (R[si].regret[a] - expected) + 0.2 * (p[a] - (a === R[si].best ? 1 : 0))) * P.w2[a * HIDDEN + j];
        }
        g.b1[j] += dh;
        for (let i = 0; i < F; i++) g.w1[j * F + i] += dh * x[i];
      }
    }
    for (const n of names) {
      const w = P[n];
      for (let i = 0; i < w.length; i++) {
        const gi = g[n][i] / samples.length + 1e-4 * w[i];
        m[n][i] = 0.9 * m[n][i] + 0.1 * gi;
        v[n][i] = 0.999 * v[n][i] + 0.001 * gi * gi;
        const mh = m[n][i] / (1 - Math.pow(0.9, epoch));
        const vh = v[n][i] / (1 - Math.pow(0.999, epoch));
        w[i] -= (lr * mh) / (Math.sqrt(vh) + 1e-8);
      }
    }
  }
  const q = (arr) => Array.from(arr, (x) => Math.max(-4095, Math.min(4095, Math.round(x * 256))));
  return { schema: 'plato.settling.policy.v1', features: F, hidden: HIDDEN, w1: q(P.w1), b1: q(P.b1), w2: q(P.w2), b2: q(P.b2) };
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
      const s = opts.alwaysSplit ? rc.alwaysSplit(arith, a, b, cap, opts.slab) : rc.settleProduct(arith, a, b, decide, cap, opts.slab);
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

function readPolicy() {
  if (!existsSync(POLICY_TS)) throw new Error('engine/src/settlingPolicy.ts is not written yet: run --fit');
  const m = /export const SETTLING_POLICY: SettlingPolicy = (\{[\s\S]*?\n\});/.exec(readFileSync(POLICY_TS, 'utf8'));
  if (!m) throw new Error('settlingPolicy.ts does not hold a policy');
  return JSON.parse(m[1]);
}

function writePolicy(policy, provenance) {
  const body = JSON.stringify(policy, null, 2);
  const text = `// settlingPolicy.ts — the fitted settling policy (written by dwelling/settling-train.mjs --fit)
//
// ${rc.policyWeightCount(policy)} 16-bit integers: ${policy.features} inputs, ${policy.hidden} hidden units, 4 moves
// (Stop, Retry, Deepen, Split). Fitted on rollouts of the frozen base solver over its own fitted
// split; the held-out products were not used. Provenance:
//   checkpoint  ${provenance.checkpoint}
//   samples     ${provenance.samples} decision states, rounds ${provenance.rounds}, price ${provenance.price}
//   validation  ${provenance.validation}

import type { SettlingPolicy } from './recursiveController.js';

export const SETTLING_POLICY_SHA256 = '${sha256(JSON.stringify(policy))}';

export const SETTLING_POLICY: SettlingPolicy = ${body};
`;
  writeFileSync(POLICY_TS, text, 'utf8');
}

async function runFit() {
  const solver = fsn.loadFrozenSolver();
  const rounds = Number.parseInt(argVal('--rounds', '3'), 10);
  const nSalts = Number.parseInt(argVal('--salts', '2'), 10);
  const salts = Array.from({ length: nSalts }, (_, i) => FIT_SALT_BASE + BigInt(i));
  const valSalts = [FIT_SALT_BASE + 0x100n];
  const log = [];
  let samples = [];
  let continuation = rc.handRule;
  let best = null;
  const hand = total(measure(solver, validationRoots, valSalts, rc.handRule));
  console.error(`[fit] train roots ${trainRoots.length}, validation roots ${validationRoots.length}, held-out roots ${heldOut.length} (untouched)`);
  console.error(`[fit] hand rule on validation: accuracy ${hand.accuracy}, mean work ${hand.meanWork}`);
  for (let round = 1; round <= rounds; round++) {
    const fresh = collect(solver, trainRoots, salts, continuation, round === 1 ? 0.35 : 0.2, 1000 + round);
    samples = samples.concat(fresh);
    console.error(`[fit] round ${round}: ${fresh.length} decision states collected (${samples.length} in all)`);
    for (const price of PRICES) {
      const policy = fit(samples, price, 77 + round);
      const val = total(measure(solver, validationRoots, valSalts, deciderOf(policy)));
      const agr = agreement(policy, samples, price);
      const entry = { round, price, samples: samples.length, validation: { accuracy: val.accuracy, meanWork: val.meanWork, settledWrong: val.settledWrong }, onSamples: agr };
      log.push(entry);
      console.error(`[fit]   price ${price}: validation accuracy ${val.accuracy}, mean work ${val.meanWork} · least-cost share ${agr.leastCostShare}, mean regret ${agr.meanRegret}`);
      if (!best || val.accuracy > best.val.accuracy + 1e-9 || (Math.abs(val.accuracy - best.val.accuracy) <= 1e-9 && val.meanWork < best.val.meanWork)) best = { policy, val, round, price, samples: samples.length };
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
    samples: best.samples,
    rounds: best.round,
    price: best.price,
    validation: `accuracy ${best.val.accuracy}, mean work ${best.val.meanWork} on ${validationRoots.length} fitted-split products (hand rule: ${hand.accuracy}, ${hand.meanWork})`,
  });
  const out = {
    schema: 'plato.settling.fit.v1',
    checkpointSha256: fz.FROZEN_CHECKPOINT_SHA256,
    trainRoots: trainRoots.length,
    validationRoots: validationRoots.length,
    heldOutRootsUntouched: heldOut.length,
    salts: salts.map((s) => `0x${s.toString(16)}`),
    hidden: HIDDEN,
    features: rc.SETTLING_FEATURES,
    handRuleOnValidation: { accuracy: hand.accuracy, meanWork: hand.meanWork },
    log,
    chosen: { round: best.round, price: best.price, samples: best.samples, validation: best.val, policySha256: sha256(JSON.stringify(best.policy)) },
    leastCostMovesByKind: byKind,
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
  const policy = readPolicy();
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
  const bare = measure(solver, heldOut, salts.slice(0, 1), deciderOf(policy));

  // curves: accuracy against the work allowed, as a share of what sixteen candidates cost
  const shares = [0.125, 0.25, 0.375, 0.5, 0.75, 1];
  const curveSalts = salts;
  const curves = {
    controller: shares.map((share) => ({ share, ...pick(total(measure(solver, heldOut, curveSalts, deciderOf(policy), { capShare: share }))) })),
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
else {
  console.error('usage: settling-train.mjs --fit [--rounds N] [--salts N] [--receipt FILE] | --evaluate [--salts N] [--receipt FILE]');
  process.exit(2);
}
