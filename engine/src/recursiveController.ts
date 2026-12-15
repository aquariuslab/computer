// recursiveController.ts — the lossless settling controller: Deepen / Retry / Split / Stop
//
// A problem is not answered by one emission. It is excited, candidates are explored, and what does
// not settle is unwound until one state stands that verifies itself. Four moves are open at every
// node of that exploration, and one small policy, shared by every node at every depth, chooses
// among them from what the node can see of itself (its checker verdicts, its confidence, how its
// candidates agree, what compute is left):
//
//   Stop     return the best-supported candidate; the node is settled when that candidate verifies itself
//   Retry    one more candidate of the same problem
//   Deepen   one candidate from a deeper pass (the solver's middle layers repeated once more)
//   Split    hand the problem to smaller problems and settle each with this same controller
//
// Shared N2 state and isolated N5 pockets. The policy's weights lie in the head of one sealed slab
// (softspaceIncrementalSeal.ts, byte-exact with ss_seal_* of the C11 substrate) and are read in place
// by every node, never copied and never written while a problem settles. Behind them every node
// owns one pocket of the same slab and commits its record there in O(changed) carriers. A node that
// does not settle takes its patches back in reverse order: every patch is an involution, so the
// slab returns bit for bit to what it was (the audit counts differing bits and expects 0), and a
// sibling that did settle keeps what it wrote.
//
// Two families of problems are settled through the one interface below: products decomposed into
// verifiable sums over the frozen base solver (frozenSolver.ts), and chains of crystal operators
// (crystalCore.ts). No node import: the worker, the browser and the local computer run this file.

import { SoftspaceSealVault, type SealPatch } from './softspaceIncrementalSeal.js';
import { FrozenSolver, addPrompt, mulPrompt, type CheckerVerdict } from './frozenSolver.js';

export type SettlingAction = 'stop' | 'retry' | 'deepen' | 'split';
export const SETTLING_ACTIONS: readonly SettlingAction[] = ['stop', 'retry', 'deepen', 'split'];

/** Node kinds the shared policy tells apart (one input each). */
export const SETTLING_KINDS = ['product', 'sum', 'part-sum', 'chain', 'clause'] as const;
export type SettlingKind = (typeof SETTLING_KINDS)[number];

export interface Candidate {
  /** What the candidate stands for; candidates with one key support one another. '?' is no answer. */
  key: string;
  /** 2: it verifies itself; 1: nothing to verify, or not all of it; 0: it contradicts itself. */
  gate: CheckerVerdict;
  /** Mean log-probability of its own symbols (<= 0), or the family's equivalent. */
  logp: number;
  work: number;
  calls: number;
  via: 'first' | 'retry' | 'deepen' | 'split';
}

export interface SplitPlan {
  /** The next smaller problem given what has settled so far; null when nothing remains (or the plan cannot go on). */
  next(results: readonly Settlement[]): SettlingProblem | null;
  /** The candidate the settled parts amount to, or null when they do not amount to one. */
  combine(results: readonly Settlement[]): Candidate | null;
}

export interface SettlingProblem {
  readonly kind: number;
  readonly label: string;
  /** 0..1: how large the instance is within its kind. */
  readonly size: number;
  readonly maxRetries: number;
  readonly maxDeepens: number;
  /** Upper bound of the work one candidate of this problem can cost (budget admission). */
  readonly callWorkBound: number;
  /** Optional Cycle 94 pre-attempt 144-sphere resonance probe on a 1/256 grid (0..256). */
  readonly sphere144ResonanceQ8?: number;
  /** Optional Cycle 94 pre-attempt clause coverage gap probe on a 1/256 grid (0..256). */
  readonly clauseCoverageGapQ8?: number;
  first(): Candidate;
  retry(i: number): Candidate;
  deepen(j: number): Candidate;
  split(): SplitPlan | null;
}

export interface Settlement {
  label: string;
  kind: number;
  depth: number;
  /** The answer that stands, or null. */
  key: string | null;
  /** True when the standing candidate verifies itself. */
  settled: boolean;
  work: number;
  calls: number;
  actions: SettlingAction[];
  /** The parts of the split that stood (empty when no split stood). */
  children: Settlement[];
  /** Sub-branches under this node that did not settle and were unwound. */
  unwound: number;
}

export interface SettlingBudget {
  workCap: number;
  workLeft: number;
  callsLeft: number;
}

export const newBudget = (workCap: number, calls = 32): SettlingBudget => ({ workCap, workLeft: workCap, callsLeft: calls });

// ── features and policy ──────────────────────────────────────────────────────────────────────

export const SETTLING_FEATURES = [
  'bias',
  ...SETTLING_KINDS.map((k) => `kind:${k}`),
  'best-verifies', 'last-verifies', 'last-contradicts', 'best-confidence', 'last-confidence',
  'candidates', 'retries', 'deepens', 'agreement', 'compute-left', 'depth', 'size', 'split-open', 'split-unwound',
] as const;
export const SETTLING_FEATURE_COUNT = SETTLING_FEATURES.length;

/** A decision state, as the policy reads it. Integers on a 1/256 grid, so one state has one reading everywhere. */
export interface DecisionState {
  problem: SettlingProblem;
  depth: number;
  candidates: readonly Candidate[];
  retries: number;
  deepens: number;
  splitOpen: boolean;
  splitUnwound: boolean;
  budget: SettlingBudget;
  /** Work and calls this node (with everything under it) has spent so far. */
  spent: { work: number; calls: number };
  /** Optional Cycle 94 pre-attempt 144-sphere resonance probe (0..256, readable before first()). */
  sphere144ResonanceQ8?: number;
  /** Optional Cycle 94 pre-attempt clause coverage gap probe (0..256, readable before first()). */
  clauseCoverageGapQ8?: number;
}

const clampQ = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 256 : Math.round(x * 256));
const confidenceQ = (logp: number): number => clampQ(1 - Math.min(4, Math.max(0, -logp)) / 4);

/**
 * exp(x) for x <= 0 from IEEE add and multiply alone (reduction by ln 2, a thirteen-term series,
 * exact halvings), so one candidate list has one ranking on every engine.
 */
export function exactOrderExp(x: number): number {
  if (!(x > -700)) return 0;
  if (x > 0) return 1;
  const k = Math.round(x * 1.4426950408889634);
  const r = x - k * 6.93147180369123816490e-1 - k * 1.90821492927058770002e-10;
  let p = 1 / 6227020800;
  for (const c of [1 / 479001600, 1 / 39916800, 1 / 3628800, 1 / 362880, 1 / 40320, 1 / 5040, 1 / 720, 1 / 120, 1 / 24, 1 / 6, 0.5, 1, 1]) p = p * r + c;
  for (let i = 0; i > k; i--) p *= 0.5;
  return p;
}

/** Support of each key among the candidates: verifying candidates count 25, unverifiable 1, contradicting 1/200, each weighted by its probability. */
export function bestSupported(candidates: readonly Candidate[]): { key: string | null; settled: boolean; best: Candidate | null } {
  const support = new Map<string, number>();
  const verified = new Map<string, Candidate>();
  for (const c of candidates) {
    if (c.key === '?') continue;
    const w = exactOrderExp(Math.max(-40, c.logp)) * (c.gate === 2 ? 25 : c.gate === 1 ? 1 : 0.005);
    support.set(c.key, (support.get(c.key) ?? 0) + w);
    if (c.gate === 2 && !verified.has(c.key)) verified.set(c.key, c);
  }
  // a candidate that verifies itself stands before any amount of unverified agreement
  if (verified.size > 0) {
    let top: string | null = null;
    for (const key of verified.keys()) if (top === null || (support.get(key) ?? 0) > (support.get(top) ?? 0)) top = key;
    return { key: top, settled: true, best: verified.get(top as string) ?? null };
  }
  let top: string | null = null;
  for (const [key, w] of support) if (top === null || w > (support.get(top) ?? 0)) top = key;
  return { key: top, settled: false, best: top === null ? null : candidates.find((c) => c.key === top) ?? null };
}

export function settlingFeatures(s: DecisionState): Int32Array {
  const f = new Int32Array(SETTLING_FEATURE_COUNT);
  const n = s.candidates.length;
  const last = n > 0 ? s.candidates[n - 1] : null;
  let i = 0;
  f[i++] = 256;
  for (let k = 0; k < SETTLING_KINDS.length; k++) f[i++] = s.problem.kind === k ? 256 : 0;
  let bestLogp = -4;
  let bestVerifies = false;
  const votes = new Map<string, number>();
  for (const c of s.candidates) {
    if (c.gate === 2) bestVerifies = true;
    if (c.logp > bestLogp) bestLogp = c.logp;
    if (c.key !== '?') votes.set(c.key, (votes.get(c.key) ?? 0) + 1);
  }
  let plurality = 0;
  for (const v of votes.values()) if (v > plurality) plurality = v;
  f[i++] = bestVerifies ? 256 : 0;
  f[i++] = last && last.gate === 2 ? 256 : 0;
  f[i++] = last && last.gate === 0 ? 256 : 0;
  f[i++] = confidenceQ(bestLogp);
  f[i++] = last ? confidenceQ(last.logp) : 0;
  f[i++] = clampQ(n / 8);
  f[i++] = clampQ(s.retries / 8);
  f[i++] = clampQ(s.deepens / 2);
  f[i++] = n > 0 ? clampQ(plurality / n) : 0;
  f[i++] = clampQ(s.budget.workCap > 0 ? Math.max(0, s.budget.workLeft) / s.budget.workCap : 0);
  f[i++] = clampQ(s.depth / 2);
  f[i++] = clampQ(s.problem.size);
  f[i++] = s.splitOpen ? 256 : 0;
  f[i++] = s.splitUnwound ? 256 : 0;
  return f;
}

export const SETTLING_EXTENDED_FEATURES = [
  ...SETTLING_FEATURES,
  'sphere144-resonance',
  'clause-coverage-gap',
] as const;
export const SETTLING_EXTENDED_FEATURE_COUNT = SETTLING_EXTENDED_FEATURES.length;

/**
 * Extended 22-feature vector appending Cycle 94 pre-attempt `sphere144ResonanceQ8` and
 * `clauseCoverageGapQ8` probes while keeping the 20-feature `SETTLING_FEATURES` / `SETTLING_POLICY`
 * ABI 100% backward compatible.
 */
export function settlingFeaturesWithPreAttempt(s: DecisionState): Int32Array {
  const base = settlingFeatures(s);
  const ext = new Int32Array(SETTLING_EXTENDED_FEATURE_COUNT);
  ext.set(base, 0);
  const resQ8 = s.sphere144ResonanceQ8 ?? s.problem.sphere144ResonanceQ8 ?? 0;
  const gapQ8 = s.clauseCoverageGapQ8 ?? s.problem.clauseCoverageGapQ8 ?? 0;
  ext[SETTLING_FEATURE_COUNT] = Math.max(0, Math.min(256, Math.round(resQ8)));
  ext[SETTLING_FEATURE_COUNT + 1] = Math.max(0, Math.min(256, Math.round(gapQ8)));
  return ext;
}

/** A two-layer policy in integers: hidden = relu((w1 f + b1) >> 8), score = w2 hidden + b2. */
export interface SettlingPolicy {
  schema: 'plato.settling.policy.v1';
  features: number;
  hidden: number;
  /** hidden x features, row-major, Q8.8 */
  w1: number[];
  b1: number[];
  /** 4 x hidden (stop, retry, deepen, split), Q8.8 */
  w2: number[];
  b2: number[];
  /** The policy was fitted to be asked before a node's first candidate (SettleOptions.decideFirst). */
  decideFirst?: boolean;
}

export const policyWeightCount = (p: Pick<SettlingPolicy, 'features' | 'hidden'>): number => p.hidden * p.features + p.hidden + 4 * p.hidden + 4;

export function policyToInt16(p: SettlingPolicy): Int16Array {
  const out = new Int16Array(policyWeightCount(p));
  let o = 0;
  for (const part of [p.w1, p.b1, p.w2, p.b2]) for (const v of part) out[o++] = Math.max(-32768, Math.min(32767, Math.round(v)));
  return out;
}

export type ActionMask = readonly [boolean, boolean, boolean, boolean];

/** The four scores of a state under weights laid out as policyToInt16 lays them out. */
export function policyScores(weights: Int16Array, features: number, hidden: number, f: Int32Array): Int32Array {
  const h = new Int32Array(hidden);
  let o = 0;
  for (let j = 0; j < hidden; j++) {
    let acc = 0;
    for (let i = 0; i < features; i++) acc += weights[o++] * f[i];
    h[j] = acc;
  }
  for (let j = 0; j < hidden; j++) {
    const v = Math.floor(h[j] / 256) + weights[o++];
    h[j] = v > 0 ? v : 0;
  }
  const scores = new Int32Array(4);
  for (let a = 0; a < 4; a++) {
    let acc = 0;
    for (let j = 0; j < hidden; j++) acc += weights[o++] * h[j];
    scores[a] = Math.max(-0x40000000, Math.min(0x3fffffff, Math.floor(acc / 256)));
  }
  for (let a = 0; a < 4; a++) scores[a] += weights[o++];
  return scores;
}

/** The allowed action of highest score (the earlier action on a tie). Stop is always allowed. */
export function decideAction(weights: Int16Array, features: number, hidden: number, f: Int32Array, allowed: ActionMask): SettlingAction {
  const scores = policyScores(weights, features, hidden, f);
  let best = 0;
  for (let a = 1; a < 4; a++) if (allowed[a] && (!allowed[best] || scores[a] > scores[best])) best = a;
  return SETTLING_ACTIONS[best];
}

export type Decider = (state: DecisionState, allowed: ActionMask) => SettlingAction;

// ── the slab: shared N2 weights, isolated N5 pockets ─────────────────────────────────────────

/** One pocket is exactly eight 7-byte carriers: no carrier is shared between two pockets or with the weights. */
export const POCKET_BYTES = 56;
const POCKET_ATTEMPTS = 5;
export const SETTLING_SLAB_DOMAIN = 0x5345544c; // 'SETL'

export interface PocketHandle {
  index: number;
  /** Journal height when the pocket was opened: unwinding returns the journal to it. */
  mark: number;
  /** Sealed 16-word vault header as it was when the pocket/mark was opened (O(1)). */
  before: Uint32Array;
  attempts: number;
  /** Allocation log height when opened/marked: unwinding reclaims pockets down to it. */
  readonly allocMark: number;
  /** Vault epoch at open/mark. */
  readonly beforeEpoch: number;
  /** Vault 128-bit additive digest sum at open/mark. */
  readonly beforeSumLo: bigint;
  readonly beforeSumHi: bigint;
  /** True for mark() checkpoints without a pocket allocation, false for open(). */
  readonly isMark: boolean;
}

export interface SlabFinalCheck {
  ok: boolean;
  leakedBits: number;
  weightsUntouched: boolean;
  leakedSlots: number;
  freeListFragments: number;
  vaultVerified: boolean;
}

const popcount32 = (x: number): number => {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

const popcount64Diff = (a: bigint, b: bigint): number => {
  const x = (a ^ b) & 0xffffffffffffffffn;
  if (x === 0n) return 0;
  return popcount32(Number(x & 0xffffffffn)) + popcount32(Number((x >> 32n) & 0xffffffffn));
};

const fnv1a32 = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
};

/**
 * Exact 64-bit unsigned multiply modulo 2^64 in pure 32-bit integer arithmetic (zero BigInt).
 * Writes [lo, hi] into `out` at offsets 0 and 1.
 */
function mul64HalvesInto(aLo: number, aHi: number, bLo: number, bHi: number, out: Uint32Array): void {
  const a0 = aLo & 0xffff;
  const a1 = aLo >>> 16;
  const b0 = bLo & 0xffff;
  const b1 = bLo >>> 16;
  const p00 = a0 * b0;
  const p01 = a0 * b1;
  const p10 = a1 * b0;
  const p11 = a1 * b1;
  const mid = (p00 >>> 16) + (p01 & 0xffff) + (p10 & 0xffff);
  const lo = ((p00 & 0xffff) | ((mid & 0xffff) << 16)) >>> 0;
  const carry = (mid >>> 16) + (p01 >>> 16) + (p10 >>> 16) + p11;
  const hi = (carry + Math.imul(aLo, bHi) + Math.imul(aHi, bLo)) >>> 0;
  out[0] = lo;
  out[1] = hi;
}

/**
 * Bit-exact split-u32 splitmix64 finalizer (zero BigInt allocations in hot loops).
 * Writes [lo, hi] into `out` at indices 0 and 1.
 */
export function splitmix64HalvesInto(xLo: number, xHi: number, out: Uint32Array): void {
  const zLo0 = ((xLo >>> 0) + 0x7f4a7c15) >>> 0;
  let zHi = ((xHi >>> 0) + 0x9e3779b9 + (zLo0 < (xLo >>> 0) ? 1 : 0)) >>> 0;
  let zLo = zLo0;

  zLo = (zLo ^ ((zLo >>> 30) | (zHi << 2))) >>> 0;
  zHi = (zHi ^ (zHi >>> 30)) >>> 0;
  mul64HalvesInto(zLo, zHi, 0x1ce4e5b9, 0xbf58476d, out);
  zLo = out[0];
  zHi = out[1];

  zLo = (zLo ^ ((zLo >>> 27) | (zHi << 5))) >>> 0;
  zHi = (zHi ^ (zHi >>> 27)) >>> 0;
  mul64HalvesInto(zLo, zHi, 0x133111eb, 0x94d049bb, out);
  zLo = out[0];
  zHi = out[1];

  out[0] = (zLo ^ ((zLo >>> 31) | (zHi << 1))) >>> 0;
  out[1] = (zHi ^ (zHi >>> 31)) >>> 0;
}

/** Bit-exact split-u32 splitmix64 returning [lo, hi] uint32 halves. */
export function splitmix64Halves(xLo: number, xHi: number): [number, number] {
  const out = new Uint32Array(2);
  splitmix64HalvesInto(xLo, xHi, out);
  return [out[0], out[1]];
}

/**
 * IMP-5 coalescing pocket free-list (matching `SsFreeList` discipline in the C11 substrate).
 * Maintains sorted disjoint free intervals [start, start + len) with fail-closed overlap/double-free
 * checks and zero heap allocations during alloc/free/reset.
 */
export class PocketFreeList {
  readonly totalSlots: number;
  private readonly starts: Uint32Array;
  private readonly lens: Uint32Array;
  private count: number;
  private allocated: number;

  constructor(totalSlots: number) {
    if (!Number.isInteger(totalSlots) || totalSlots <= 0) throw new RangeError('free list requires positive totalSlots');
    this.totalSlots = totalSlots;
    const cap = Math.max(16, totalSlots);
    this.starts = new Uint32Array(cap);
    this.lens = new Uint32Array(cap);
    this.count = 1;
    this.starts[0] = 0;
    this.lens[0] = totalSlots;
    this.allocated = 0;
  }

  get allocatedSlots(): number {
    return this.allocated;
  }

  get leakedSlots(): number {
    return this.allocated;
  }

  get fragments(): number {
    return this.count;
  }

  /** First-fit allocation of `count` contiguous slots; returns start index or -1 when full. */
  alloc(count = 1): number {
    if (!Number.isInteger(count) || count <= 0) return -1;
    const starts = this.starts;
    const lens = this.lens;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      if (lens[i] >= count) {
        const s = starts[i];
        starts[i] = s + count;
        lens[i] -= count;
        if (lens[i] === 0) {
          for (let j = i; j + 1 < n; j++) {
            starts[j] = starts[j + 1];
            lens[j] = lens[j + 1];
          }
          this.count = n - 1;
        }
        this.allocated += count;
        return s;
      }
    }
    return -1;
  }

  /** Returns [start, start + count) to the free list with immediate left/right coalescing. Fail-closed. */
  free(start: number, count = 1): boolean {
    if (!Number.isInteger(start) || !Number.isInteger(count) || count <= 0) return false;
    if (start < 0 || start > this.totalSlots || count > this.totalSlots - start) return false;
    if (count > this.allocated) return false;
    const starts = this.starts;
    const lens = this.lens;
    const n = this.count;
    let pos = 0;
    while (pos < n && starts[pos] < start) pos++;
    // Fail-closed overlap / double-free check
    if (pos > 0 && starts[pos - 1] + lens[pos - 1] > start) return false;
    if (pos < n && start + count > starts[pos]) return false;

    const mergeLeft = pos > 0 && starts[pos - 1] + lens[pos - 1] === start;
    const mergeRight = pos < n && start + count === starts[pos];
    if (mergeLeft && mergeRight) {
      lens[pos - 1] += count + lens[pos];
      for (let j = pos; j + 1 < n; j++) {
        starts[j] = starts[j + 1];
        lens[j] = lens[j + 1];
      }
      this.count = n - 1;
    } else if (mergeLeft) {
      lens[pos - 1] += count;
    } else if (mergeRight) {
      starts[pos] = start;
      lens[pos] += count;
    } else {
      if (n >= starts.length) return false;
      for (let j = n; j > pos; j--) {
        starts[j] = starts[j - 1];
        lens[j] = lens[j - 1];
      }
      starts[pos] = start;
      lens[pos] = count;
      this.count = n + 1;
    }
    this.allocated -= count;
    return true;
  }

  forEachFreeInterval(fn: (start: number, len: number) => void): void {
    for (let i = 0; i < this.count; i++) fn(this.starts[i], this.lens[i]);
  }

  reset(): void {
    this.count = 1;
    this.starts[0] = 0;
    this.lens[0] = this.totalSlots;
    this.allocated = 0;
  }
}

/**
 * One sealed slab. Its head holds the policy weights (N2: read in place by every node); behind
 * the head lie the pockets (N5: one per node, managed by an IMP-5 coalescing free-list). Every
 * commit is a sparse involutory patch on a journal with O(k) pre-mutation carrier baselines, so any
 * suffix of the work can be taken back bit-for-bit with zero full-slab heap copies.
 */
export class SettlingSlab {
  readonly vault: SoftspaceSealVault;
  readonly weightBytes: number;
  readonly pockets: number;
  readonly features: number;
  readonly hidden: number;
  readonly audit = { opened: 0, settled: 0, unwound: 0, reclaimed: 0, commits: 0, carriersWritten: 0, leakedBits: 0, weightReads: 0 };
  private journal: SealPatch[] = [];
  private readonly freeList: PocketFreeList;
  private readonly allocLog: number[] = [];
  private weightCache: Int16Array | null = null;
  private readonly headCarriers: number;
  private readonly headWordsCount: number;
  private readonly sealedHeadWords: Uint32Array;
  private readonly sealedHeader: Uint32Array;
  private readonly sealedParticles: Uint32Array;
  private readonly sealedEpoch: number;
  private readonly sealedSumLo: bigint;
  private readonly sealedSumHi: bigint;
  /** Growable flat stack of exact O(k) pre-commit carrier words (4 uint32s per touched carrier). */
  private preWordStack: Uint32Array;
  private preWordTop = 0;
  /** Reusable commit scratch buffers (zero heap allocation on begin/record/settle). */
  private readonly scratch6 = new Uint8Array(6);
  private readonly scratch8 = new Uint8Array(8);
  private readonly scratch10 = new Uint8Array(10);

  constructor(policy: SettlingPolicy, key: Uint8Array, pockets = 48) {
    const w = policyToInt16(policy);
    this.features = policy.features;
    this.hidden = policy.hidden;
    // the head is padded to a whole number of carriers, so the first pocket starts on its own carrier
    this.weightBytes = Math.ceil((w.length * 2) / 7) * 7;
    this.pockets = pockets;
    const plain = new Uint8Array(this.weightBytes + pockets * POCKET_BYTES);
    const dv = new DataView(plain.buffer);
    for (let i = 0; i < w.length; i++) dv.setInt16(2 * i, w[i], true);
    this.vault = new SoftspaceSealVault(plain, SETTLING_SLAB_DOMAIN, 0, key);
    this.headCarriers = Math.ceil(this.weightBytes / 7);
    this.headWordsCount = this.headCarriers * 4;
    this.sealedHeadWords = this.vault.particles.slice(0, this.headWordsCount);
    this.sealedHeader = this.vault.header.slice();
    this.sealedParticles = this.vault.particles.slice();
    this.sealedEpoch = this.vault.epoch;
    this.sealedSumLo = this.vault.sum.lo;
    this.sealedSumHi = this.vault.sum.hi;
    this.freeList = new PocketFreeList(pockets);
    this.preWordStack = new Uint32Array(Math.max(256, pockets * 32));
  }

  /** Number of currently allocated (unreclaimed) pocket slots. */
  get leakedSlots(): number {
    return this.freeList.allocatedSlots;
  }

  /** Number of disjoint free intervals in the IMP-5 pocket free-list (1 when fully coalesced). */
  get freeListFragments(): number {
    return this.freeList.fragments;
  }

  /** The weights, read in place from the head of the slab (every touched carrier's MAC is checked). */
  weights(): Int16Array {
    if (this.weightCache) {
      if (!this.weightsUntouched()) throw new Error('the shared weights do not verify');
      return this.weightCache;
    }
    const bytes = this.vault.readRange(this.vault.epoch, 0, this.weightBytes);
    if (!bytes) throw new Error('the shared weights do not verify');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Int16Array(policyWeightCount({ features: this.features, hidden: this.hidden }));
    for (let i = 0; i < out.length; i++) out[i] = dv.getInt16(2 * i, true);
    this.audit.weightReads++;
    this.weightCache = out;
    return out;
  }

  /** Whether the head of the slab is, word for word, what it was when the slab was sealed (zero allocations). */
  weightsUntouched(): boolean {
    const particles = this.vault.particles;
    const expected = this.sealedHeadWords;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) {
      diff |= particles[i] ^ expected[i];
    }
    return diff === 0;
  }

  open(): PocketHandle {
    const idx = this.freeList.alloc(1);
    if (idx < 0) throw new Error('the slab has no free pocket');
    const allocMark = this.allocLog.length;
    this.allocLog.push(idx);
    this.audit.opened++;
    return {
      index: idx,
      mark: this.journal.length,
      before: this.vault.header.slice(),
      attempts: 0,
      allocMark,
      beforeEpoch: this.vault.epoch,
      beforeSumLo: this.vault.sum.lo,
      beforeSumHi: this.vault.sum.hi,
      isMark: false,
    };
  }

  /** A point to unwind to, without a pocket of its own (the start of a split). */
  mark(): PocketHandle {
    return {
      index: this.freeList.allocatedSlots,
      mark: this.journal.length,
      before: this.vault.header.slice(),
      attempts: 0,
      allocMark: this.allocLog.length,
      beforeEpoch: this.vault.epoch,
      beforeSumLo: this.vault.sum.lo,
      beforeSumHi: this.vault.sum.hi,
      isMark: true,
    };
  }

  private ensurePreWordCapacity(needed: number): void {
    if (needed <= this.preWordStack.length) return;
    let nextLen = this.preWordStack.length;
    while (nextLen < needed) nextLen *= 2;
    const grown = new Uint32Array(nextLen);
    grown.set(this.preWordStack.subarray(0, this.preWordTop), 0);
    this.preWordStack = grown;
  }

  private commit(h: PocketHandle, offset: number, data: Uint8Array): void {
    if (!this.weightsUntouched()) throw new Error('a pocket commit was refused: the shared weights do not verify');
    const at = this.weightBytes + h.index * POCKET_BYTES + offset;
    const patch = this.vault.commitRange(this.vault.epoch, (this.vault.epoch + 1) >>> 0, at, data);
    if (!patch) throw new Error('a pocket commit was refused: the slab does not verify');
    const entries = patch.entries;
    const words = entries.length * 4;
    if (words > 0) {
      this.ensurePreWordCapacity(this.preWordTop + words);
      const particles = this.vault.particles;
      const stack = this.preWordStack;
      let dst = this.preWordTop;
      for (let j = 0; j < entries.length; j++) {
        const e = entries[j];
        const o = e.index << 2;
        const x = e.x;
        // Exact pre-commit carrier words recovered via involution: old = new ^ (old ^ new)
        stack[dst] = (particles[o] ^ x[0]) >>> 0;
        stack[dst + 1] = (particles[o + 1] ^ x[1]) >>> 0;
        stack[dst + 2] = (particles[o + 2] ^ x[2]) >>> 0;
        stack[dst + 3] = (particles[o + 3] ^ x[3]) >>> 0;
        dst += 4;
      }
      this.preWordTop = dst;
    }
    this.journal.push(patch);
    this.audit.commits++;
    this.audit.carriersWritten += entries.length;
  }

  // pocket layout: [0] kind + 1, [1] depth, [2..5] label hash, [6] 1 settled / 2 returned unsettled,
  // [7] candidates, [8..11] work, [12..15] answer, [16..55] five candidate records of 8 bytes

  /** The node's identity, at the start of its pocket. */
  begin(h: PocketHandle, kind: number, depth: number, label: string): void {
    const b = this.scratch6;
    b[0] = kind + 1;
    b[1] = depth;
    const lh = fnv1a32(label);
    b[2] = lh & 0xff;
    b[3] = (lh >>> 8) & 0xff;
    b[4] = (lh >>> 16) & 0xff;
    b[5] = (lh >>> 24) & 0xff;
    this.commit(h, 0, b);
  }

  /** One candidate, appended to the pocket (the last slot is rewritten when the pocket is full). */
  record(h: PocketHandle, c: Candidate): void {
    const slot = Math.min(h.attempts, POCKET_ATTEMPTS - 1);
    const b = this.scratch8;
    b[0] = c.gate;
    b[1] = c.via === 'first' ? 1 : c.via === 'retry' ? 2 : c.via === 'deepen' ? 3 : 4;
    b[2] = Math.min(255, Math.round(Math.min(7.9, Math.max(0, -c.logp)) * 32));
    b[3] = Math.min(255, c.calls);
    const work = Math.min(65535, c.work) >>> 0;
    b[4] = work & 0xff;
    b[5] = (work >>> 8) & 0xff;
    const kh = fnv1a32(c.key) & 0xffff;
    b[6] = kh & 0xff;
    b[7] = (kh >>> 8) & 0xff;
    this.commit(h, 16 + slot * 8, b);
    h.attempts++;
  }

  /** The node's outcome, then the pocket stays as written. */
  settle(h: PocketHandle, s: Pick<Settlement, 'key' | 'settled' | 'work' | 'calls'>): void {
    const b = this.scratch10;
    b[0] = s.settled ? 1 : 2;
    b[1] = Math.min(255, h.attempts);
    const work = s.work >>> 0;
    b[2] = work & 0xff;
    b[3] = (work >>> 8) & 0xff;
    b[4] = (work >>> 16) & 0xff;
    b[5] = (work >>> 24) & 0xff;
    const numeric = (s.key !== null && /^\d{1,9}$/.test(s.key) ? Number(s.key) : 0xffffffff) >>> 0;
    b[6] = numeric & 0xff;
    b[7] = (numeric >>> 8) & 0xff;
    b[8] = (numeric >>> 16) & 0xff;
    b[9] = (numeric >>> 24) & 0xff;
    this.commit(h, 6, b);
    this.audit.settled++;
  }

  /** The answer a settled pocket holds (0xffffffff when it is not a number), read back through the seal. */
  answerOf(index: number): number {
    const at = this.weightBytes + index * POCKET_BYTES + 12;
    const bytes = this.vault.readRange(this.vault.epoch, at, 4);
    if (!bytes) throw new Error('the pocket does not verify');
    return (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
  }

  private pocketDiffBits(pocketIndex: number): number {
    const particles = this.vault.particles;
    const sealed = this.sealedParticles;
    const base = (this.headCarriers + pocketIndex * 8) << 2;
    let leaked = 0;
    for (let w = 0; w < 32; w++) {
      const d = (particles[base + w] ^ sealed[base + w]) >>> 0;
      if (d !== 0) leaked += popcount32(d);
    }
    return leaked;
  }

  /**
   * Takes back everything committed since the pocket was opened, newest first, reclaims unwound
   * pockets into the IMP-5 coalescing free-list, and verifies header + O(k) touched carriers +
   * reclaimed pocket carriers bit-for-bit with zero heap allocations.
   */
  unwind(h: PocketHandle): number {
    const particles = this.vault.particles;
    const stack = this.preWordStack;
    let leaked = 0;
    while (this.journal.length > h.mark) {
      const patch = this.journal.pop() as SealPatch;
      const entries = patch.entries;
      const base = this.preWordTop - entries.length * 4;
      if (!this.vault.togglePatch(patch)) throw new Error('a patch could not be taken back: the slab does not verify');
      for (let j = 0; j < entries.length; j++) {
        const o = entries[j].index << 2;
        const s = base + (j << 2);
        const d0 = (particles[o] ^ stack[s]) >>> 0;
        const d1 = (particles[o + 1] ^ stack[s + 1]) >>> 0;
        const d2 = (particles[o + 2] ^ stack[s + 2]) >>> 0;
        const d3 = (particles[o + 3] ^ stack[s + 3]) >>> 0;
        if ((d0 | d1 | d2 | d3) !== 0) {
          leaked += popcount32(d0) + popcount32(d1) + popcount32(d2) + popcount32(d3);
        }
      }
      this.preWordTop = base;
    }
    while (this.allocLog.length > h.allocMark) {
      const idx = this.allocLog.pop() as number;
      if (!this.freeList.free(idx, 1)) throw new Error('pocket free-list invariant violation: double free or out of bounds');
      this.audit.reclaimed++;
      leaked += this.pocketDiffBits(idx);
    }
    const header = this.vault.header;
    for (let i = 0; i < 16; i++) {
      const d = (header[i] ^ h.before[i]) >>> 0;
      if (d !== 0) leaked += popcount32(d);
    }
    if (this.vault.epoch !== h.beforeEpoch) leaked += popcount32(this.vault.epoch ^ h.beforeEpoch);
    if (this.vault.sum.lo !== h.beforeSumLo) leaked += popcount64Diff(this.vault.sum.lo, h.beforeSumLo);
    if (this.vault.sum.hi !== h.beforeSumHi) leaked += popcount64Diff(this.vault.sum.hi, h.beforeSumHi);
    this.audit.unwound++;
    this.audit.leakedBits += leaked;
    return leaked;
  }

  /**
   * Takes back every commit on the journal (between problems), reclaims all pockets so the IMP-5
   * free-list coalesces to 1 contiguous block, and checks every word of the slab with zero heap allocations.
   */
  reset(): number {
    const particles = this.vault.particles;
    const stack = this.preWordStack;
    let leaked = 0;
    while (this.journal.length > 0) {
      const patch = this.journal.pop() as SealPatch;
      const entries = patch.entries;
      const base = this.preWordTop - entries.length * 4;
      if (!this.vault.togglePatch(patch)) throw new Error('a patch could not be taken back: the slab does not verify');
      for (let j = 0; j < entries.length; j++) {
        const o = entries[j].index << 2;
        const s = base + (j << 2);
        const d0 = (particles[o] ^ stack[s]) >>> 0;
        const d1 = (particles[o + 1] ^ stack[s + 1]) >>> 0;
        const d2 = (particles[o + 2] ^ stack[s + 2]) >>> 0;
        const d3 = (particles[o + 3] ^ stack[s + 3]) >>> 0;
        if ((d0 | d1 | d2 | d3) !== 0) {
          leaked += popcount32(d0) + popcount32(d1) + popcount32(d2) + popcount32(d3);
        }
      }
      this.preWordTop = base;
    }
    while (this.allocLog.length > 0) {
      const idx = this.allocLog.pop() as number;
      if (!this.freeList.free(idx, 1)) throw new Error('pocket free-list invariant violation during reset');
      this.audit.reclaimed++;
    }
    const sealed = this.sealedParticles;
    for (let i = 0; i < particles.length; i++) {
      const d = (particles[i] ^ sealed[i]) >>> 0;
      if (d !== 0) leaked += popcount32(d);
    }
    const header = this.vault.header;
    const sealedHdr = this.sealedHeader;
    for (let i = 0; i < 16; i++) {
      const d = (header[i] ^ sealedHdr[i]) >>> 0;
      if (d !== 0) leaked += popcount32(d);
    }
    if (this.vault.epoch !== this.sealedEpoch) leaked += popcount32(this.vault.epoch ^ this.sealedEpoch);
    if (this.vault.sum.lo !== this.sealedSumLo) leaked += popcount64Diff(this.vault.sum.lo, this.sealedSumLo);
    if (this.vault.sum.hi !== this.sealedSumHi) leaked += popcount64Diff(this.vault.sum.hi, this.sealedSumHi);
    this.audit.leakedBits += leaked;
    return leaked;
  }

  /**
   * Full end-of-run slab audit without heap churn: checks vault MACs & incremental digest sum,
   * head-weight immutability, free-list integrity, and bit-exact zero leakage across free/unwound carriers.
   */
  finalCheck(): SlabFinalCheck {
    const weightsUntouched = this.weightsUntouched();
    const vaultVerified = this.vault.verify(this.vault.epoch);
    const leakedSlots = this.freeList.allocatedSlots;
    const freeListFragments = this.freeList.fragments;
    const particles = this.vault.particles;
    const sealed = this.sealedParticles;
    let leakedBits = this.audit.leakedBits;
    if (this.journal.length === 0) {
      for (let i = 0; i < particles.length; i++) {
        const d = (particles[i] ^ sealed[i]) >>> 0;
        if (d !== 0) leakedBits += popcount32(d);
      }
      const header = this.vault.header;
      const sealedHdr = this.sealedHeader;
      for (let i = 0; i < 16; i++) {
        const d = (header[i] ^ sealedHdr[i]) >>> 0;
        if (d !== 0) leakedBits += popcount32(d);
      }
    } else {
      for (let i = 0; i < this.headWordsCount; i++) {
        const d = (particles[i] ^ sealed[i]) >>> 0;
        if (d !== 0) leakedBits += popcount32(d);
      }
      this.freeList.forEachFreeInterval((start, len) => {
        for (let p = start; p < start + len; p++) {
          leakedBits += this.pocketDiffBits(p);
        }
      });
    }
    const cleanFreeList = this.journal.length > 0 || (leakedSlots === 0 && freeListFragments === 1);
    const ok = vaultVerified && weightsUntouched && leakedBits === 0 && cleanFreeList;
    return { ok, leakedBits, weightsUntouched, leakedSlots, freeListFragments, vaultVerified };
  }
}

// ── the settling loop ────────────────────────────────────────────────────────────────────────

export interface SettleOptions {
  decide: Decider;
  budget: SettlingBudget;
  slab?: SettlingSlab;
  /** Deepest node that may still split (0 = only the root). */
  maxSplitDepth?: number;
  /** The root goes straight to its split, without a candidate of its own (the fixed always-split rule). */
  rootSkipsFirst?: boolean;
  /**
   * Every node is decided before it draws a candidate of its own: from that first state (no
   * candidates yet) Retry draws the node's first candidate and Split hands the problem to its parts
   * without paying for one. Off, every node draws its first candidate before the policy is asked.
   */
  decideFirst?: boolean;
  /** Called at every decision, with the action taken (rollout collection). */
  onDecision?: (state: DecisionState, allowed: ActionMask, action: SettlingAction, path: string) => void;
}

function admit(budget: SettlingBudget, bound: number): boolean {
  return budget.callsLeft > 0 && budget.workLeft >= bound;
}

function charge(budget: SettlingBudget, c: Candidate): void {
  budget.callsLeft -= c.calls;
  budget.workLeft -= c.work;
}

/**
 * Settles one problem: candidates are drawn, the policy chooses the next move, and a split hands
 * smaller problems to this same function. A sub-branch that does not settle is unwound and its
 * parent goes on from where it stood.
 */
export function settle(problem: SettlingProblem, opts: SettleOptions, depth = 0, path = '0'): Settlement {
  const { budget, slab } = opts;
  const maxSplitDepth = opts.maxSplitDepth ?? 1;
  const pocket = slab ? slab.open() : null;
  if (slab && pocket) slab.begin(pocket, problem.kind, depth, problem.label);
  const out: Settlement = { label: problem.label, kind: problem.kind, depth, key: null, settled: false, work: 0, calls: 0, actions: [], children: [], unwound: 0 };
  const candidates: Candidate[] = [];
  let retries = 0;
  let deepens = 0;
  let splitOpen = depth <= maxSplitDepth;
  let splitUnwound = false;
  let plan: SplitPlan | null | undefined;

  const take = (c: Candidate): void => {
    candidates.push(c);
    charge(budget, c);
    out.work += c.work;
    out.calls += c.calls;
    if (slab && pocket) slab.record(pocket, c);
  };

  const runSplit = (): void => {
    if (plan === undefined) plan = problem.split();
    splitOpen = false;
    if (!plan) return;
    const mark = slab ? slab.mark() : null;
    const parts: Settlement[] = [];
    let whole = true;
    for (;;) {
      const next = plan.next(parts);
      if (!next) break;
      const part = settle(next, opts, depth + 1, `${path}.${parts.length}`);
      out.work += part.work;
      out.calls += part.calls;
      out.unwound += part.unwound;
      parts.push(part);
      if (!part.settled) { whole = false; break; }
    }
    const combined = whole ? plan.combine(parts) : null;
    if (!combined) {
      // the split did not settle: everything its parts committed is taken back, bit for bit
      if (slab && mark) slab.unwind(mark);
      out.unwound += 1;
      splitUnwound = true;
      return;
    }
    out.children = parts;
    candidates.push(combined);
    if (slab && pocket) slab.record(pocket, combined);
  };

  // under decideFirst the node's first candidate is not yet drawn: the policy's first Retry draws it
  let firstPending = false;
  if (depth === 0 && opts.rootSkipsFirst) {
    out.actions.push('split');
    runSplit();
  } else if (opts.decideFirst) {
    firstPending = true;
  } else if (admit(budget, problem.callWorkBound)) {
    take({ ...problem.first(), via: 'first' });
  }

  for (;;) {
    const state: DecisionState = {
      problem,
      depth,
      candidates,
      retries,
      deepens,
      splitOpen,
      splitUnwound,
      budget,
      spent: { work: out.work, calls: out.calls },
      ...(problem.sphere144ResonanceQ8 !== undefined ? { sphere144ResonanceQ8: problem.sphere144ResonanceQ8 } : {}),
      ...(problem.clauseCoverageGapQ8 !== undefined ? { clauseCoverageGapQ8: problem.clauseCoverageGapQ8 } : {}),
    };
    const canCall = admit(budget, problem.callWorkBound);
    const allowed: ActionMask = firstPending
      ? [true, canCall, false, splitOpen && budget.callsLeft > 0 && budget.workLeft > 0]
      : [
          true,
          canCall && retries < problem.maxRetries,
          canCall && deepens < problem.maxDeepens && admit(budget, Math.ceil(problem.callWorkBound * 1.7)),
          splitOpen && budget.callsLeft > 0 && budget.workLeft > 0,
        ];
    let action: SettlingAction = candidates.length === 0 && !allowed[1] && !allowed[2] && !allowed[3] ? 'stop' : opts.decide(state, allowed);
    if (!allowed[SETTLING_ACTIONS.indexOf(action)]) action = 'stop';
    if (opts.onDecision) opts.onDecision(state, allowed, action, path);
    out.actions.push(action);
    if (action === 'stop') break;
    if (action === 'retry' && firstPending) {
      firstPending = false;
      take({ ...problem.first(), via: 'first' });
    } else if (action === 'retry') take({ ...problem.retry(++retries), via: 'retry' });
    else if (action === 'deepen') take({ ...problem.deepen(++deepens), via: 'deepen' });
    else runSplit();
    if (out.actions.length > 64) break;
  }

  const stand = bestSupported(candidates);
  out.key = stand.key;
  out.settled = stand.settled;
  if (slab && pocket) slab.settle(pocket, out);
  return out;
}

/** A decider that reads the shared weights from the slab (or from an array, when no slab is used). */
export function policyDecider(source: SettlingSlab | { weights: Int16Array; features: number; hidden: number }): Decider {
  if (source instanceof SettlingSlab) {
    return (state, allowed) => decideAction(source.weights(), source.features, source.hidden, settlingFeatures(state), allowed);
  }
  return (state, allowed) => decideAction(source.weights, source.features, source.hidden, settlingFeatures(state), allowed);
}

/** The hand rule the first rollouts follow: stop on a verified candidate, split a product or a high-gap multi-clause pre-attempt state, re-pose a sum before re-associating it. */
export const handRule: Decider = (state, allowed) => {
  if (state.candidates.some((c) => c.gate === 2)) return 'stop';
  if (state.problem.kind === 0) return allowed[3] ? 'split' : 'stop';
  if (state.candidates.length === 0 && (state.clauseCoverageGapQ8 ?? state.problem.clauseCoverageGapQ8 ?? 0) >= 96 && allowed[3]) {
    return 'split';
  }
  if (allowed[1] && state.retries < 3) return 'retry';
  if (allowed[3]) return 'split';
  if (allowed[1]) return 'retry';
  return 'stop';
};

/** The fixed rule of the comparison: never anything but a retry until a sum verifies itself. */
export const retryUntilVerified: Decider = (state, allowed) => {
  if (state.candidates.some((c) => c.gate === 2)) return 'stop';
  return allowed[1] ? 'retry' : 'stop';
};

// ── products over the frozen solver ──────────────────────────────────────────────────────────

/** Temperatures of the standing sixteen-candidate method, after its two candidates at temperature 0. */
export const SAMPLING_TEMPERATURES: readonly number[] = [0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9];
const SUM_RETRY_TEMPERATURES: readonly number[] = [0, 0.3, 0.3, 0.5, 0.5, 0.7, 0.7];

const numericKey = (answer: string): string => (/^\d{1,7}$/.test(answer) ? String(Number(answer)) : '?');

/**
 * The sums a product is made of. With m1 = a, the doublings m2 = m1 + m1, m4 = m2 + m2, m8 = m4 + m4
 * that the digits of b call for, then the terms (a multiple for each set bit of the ones digit, ten
 * times a multiple for each set bit of the tens digit) added smallest first. Every operand stays
 * below 1000, the range the solver reads. The runtime only shifts by ten and orders the terms; every
 * addition is the solver's.
 */
export function additionChain(b: number): { doublings: number[]; terms: Array<{ multiple: number; tens: boolean }> } {
  const ones = b % 10;
  const tens = Math.floor(b / 10);
  const need = new Set<number>();
  const terms: Array<{ multiple: number; tens: boolean }> = [];
  for (const m of [8, 4, 2, 1]) if (ones & m) { terms.push({ multiple: m, tens: false }); need.add(m); }
  for (const m of [2, 1]) if (tens & m) { terms.push({ multiple: m, tens: true }); need.add(m); }
  const doublings: number[] = [];
  const top = Math.max(1, ...need);
  for (let m = 2; m <= top; m *= 2) doublings.push(m);
  return { doublings, terms };
}

export const chainLength = (b: number): number => {
  const c = additionChain(b);
  return c.doublings.length + Math.max(0, c.terms.length - 1);
};

export interface ArithmeticOptions {
  /** Mixed into every seed: another salt, another draw of every sampled candidate. */
  salt: bigint;
  /** Candidates by (prompt, ticks, temperature, seed): the solver is a function of these. */
  memo?: Map<string, { answer: string; gate: CheckerVerdict; logp: number; work: number }>;
}

/** Products and sums as settling problems over one frozen solver. */
export class ArithmeticSettling {
  private readonly saltLo: number;
  private readonly saltHi: number;
  private readonly seedScratch = new Uint32Array(2);

  constructor(private readonly solver: FrozenSolver, private readonly opts: ArithmeticOptions) {
    this.saltLo = Number(opts.salt & 0xffffffffn) >>> 0;
    this.saltHi = Number((opts.salt >> 32n) & 0xffffffffn) >>> 0;
  }

  private think(prompt: string, ticks: number, temp: number, label: string, i: number): { answer: string; gate: CheckerVerdict; logp: number; work: number } {
    const h = fnv1a32(label);
    const xLo = (this.saltLo ^ ((h << 20) >>> 0) ^ ((i + 1) >>> 0)) >>> 0;
    const xHi = (this.saltHi ^ (h >>> 12)) >>> 0;
    splitmix64HalvesInto(xLo, xHi, this.seedScratch);
    const lo = this.seedScratch[0];
    const hi = this.seedScratch[1];
    const key = `${prompt}|${ticks}|${temp}|${hi}:${lo}`;
    const held = this.opts.memo?.get(key);
    if (held) return held;
    const seed = (BigInt(hi) << 32n) | BigInt(lo);
    const t = this.solver.think(prompt, { seed, ticks, temp });
    const got = { answer: t.answer, gate: t.gate, logp: t.logp, work: t.work };
    this.opts.memo?.set(key, got);
    return got;
  }

  /** a * b as the solver's own product format poses it (3 <= a, b <= 39). */
  product(a: number, b: number): SettlingProblem {
    const prompt = mulPrompt(a, b);
    const label = `${a}*${b}`;
    const fitted = this.solver.fittedTicks;
    const cand = (ticks: number, temp: number, i: number): Candidate => {
      const t = this.think(prompt, ticks, temp, label, i);
      return { key: numericKey(t.answer), gate: t.gate, logp: t.logp, work: t.work, calls: 1, via: 'first' };
    };
    // the factor whose digits make the shorter chain is the one taken apart
    const along = chainLength(a) < chainLength(b) ? { base: b, digits: a } : { base: a, digits: b };
    return {
      kind: 0,
      label,
      size: Math.min(1, (a * b) / 1521),
      maxRetries: SAMPLING_TEMPERATURES.length,
      maxDeepens: 2,
      callWorkBound: 64 * (2 + 2 * fitted),
      first: () => cand(fitted, 0, 0),
      retry: (i) => cand(fitted, SAMPLING_TEMPERATURES[(i - 1) % SAMPLING_TEMPERATURES.length], i),
      deepen: (j) => cand(fitted + j, 0, 100 + j),
      split: () => this.chainPlan(along.base, along.digits),
    };
  }

  private chainPlan(base: number, digits: number): SplitPlan {
    const chain = additionChain(digits);
    const nDoublings = chain.doublings.length;
    const multiples = new Map<number, number>([[1, base]]);
    let order: number[] | null = null;
    const valueOf = (results: readonly Settlement[], idx: number): number => Number(results[idx].key);
    return {
      next: (results) => {
        // doublings first: m2, m4, m8
        if (results.length < nDoublings) {
          const m = chain.doublings[results.length];
          if (results.length > 0) multiples.set(chain.doublings[results.length - 1], valueOf(results, results.length - 1));
          const half = multiples.get(m / 2) as number;
          return this.sum(half, half);
        }
        if (nDoublings > 0) multiples.set(chain.doublings[nDoublings - 1], valueOf(results, nDoublings - 1));
        if (!order) {
          order = chain.terms.map((t) => (multiples.get(t.multiple) as number) * (t.tens ? 10 : 1)).sort((x, y) => x - y);
        }
        const folds = results.length - nDoublings;
        if (folds >= order.length - 1) return null;
        const acc = folds === 0 ? order[0] : valueOf(results, results.length - 1);
        return this.sum(acc, order[folds + 1]);
      },
      combine: (results) => {
        if (results.length !== nDoublings + Math.max(0, chain.terms.length - 1)) return null;
        if (nDoublings > 0) multiples.set(chain.doublings[nDoublings - 1], valueOf(results, nDoublings - 1));
        const terms = order ?? chain.terms.map((t) => (multiples.get(t.multiple) as number) * (t.tens ? 10 : 1));
        const value = terms.length === 1 ? terms[0] : valueOf(results, results.length - 1);
        return { key: String(value), gate: results.every((r) => r.settled) ? 2 : 1, logp: 0, work: 0, calls: 0, via: 'split' };
      },
    };
  }

  /**
   * x + y for operands below 1000. Both are shifted by a power of ten so that the larger has three
   * digits (the range the solver adds reliably) and the shift is taken off the answer. A retry poses
   * the sum again, the other way round on odd retries.
   */
  sum(x: number, y: number, depth = 1): SettlingProblem {
    const label = `${x}+${y}`;
    const fitted = this.solver.fittedTicks;
    const big = Math.max(x, y);
    const scale = big >= 100 ? 1 : big >= 10 ? 10 : 100;
    const posable = x >= 0 && y >= 0 && big <= 999 && Number.isInteger(x) && Number.isInteger(y);
    const structural = (value: number): Candidate => ({ key: String(value), gate: 2, logp: 0, work: 0, calls: 0, via: 'first' });
    const pose = (swapped: boolean, ticks: number, temp: number, i: number): Candidate => {
      if (!posable) return { key: '?', gate: 0, logp: -4, work: 0, calls: 0, via: 'first' };
      if (x === 0) return structural(y);
      if (y === 0) return structural(x);
      const [p, q] = swapped ? [y * scale, x * scale] : [x * scale, y * scale];
      const t = this.think(addPrompt(p, q), ticks, temp, swapped ? `${label}~` : label, i);
      const n = /^\d{1,7}$/.test(t.answer) ? Number(t.answer) : NaN;
      const whole = Number.isFinite(n) && n % scale === 0;
      return { key: whole ? String(n / scale) : '?', gate: whole ? t.gate : (Math.min(t.gate, 1) as CheckerVerdict), logp: t.logp, work: t.work, calls: 1, via: 'first' };
    };
    return {
      kind: depth >= 2 ? 2 : 1,
      label,
      size: Math.min(1, (x + y) / 1998),
      maxRetries: x === 0 || y === 0 || !posable ? 0 : SUM_RETRY_TEMPERATURES.length,
      maxDeepens: x === 0 || y === 0 || !posable ? 0 : 2,
      callWorkBound: 64 * (2 + 2 * fitted),
      first: () => pose(false, fitted, 0, 0),
      retry: (i) => pose(i % 2 === 1, fitted, SUM_RETRY_TEMPERATURES[(i - 1) % SUM_RETRY_TEMPERATURES.length], i),
      deepen: (j) => pose(j % 2 === 0, fitted + 1, 0, 100 + j),
      split: () => this.reassociate(x * scale, y * scale, scale, depth),
    };
  }

  /** x + y as (x + part of y) + rest of y, the parts taken by place value, each sum below 1000 on its way in. */
  private reassociate(x: number, y: number, scale: number, depth: number): SplitPlan | null {
    const parts = (v: number): [number, number] | null => {
      const hundreds = Math.floor(v / 100) * 100;
      const rest = v % 100;
      if (hundreds > 0 && rest > 0) return [rest, hundreds];
      const tens = Math.floor(v / 10) * 10;
      const ones = v % 10;
      return tens > 0 && ones > 0 ? [ones, tens] : null;
    };
    const py = parts(y);
    const px = py ? null : parts(x);
    if (!py && !px) return null;
    const [u, [lo, hi]] = py ? [x, py] : [y, px as [number, number]];
    // first (u + lo) + hi; when u + lo leaves the range the solver reads, (u + hi) + lo instead
    let second = false;
    return {
      next: (results) => {
        if (results.length === 0) return this.sum(u, lo, depth + 1);
        if (results.length === 1) {
          const s1 = Number(results[0].key);
          if (s1 <= 999) return this.sum(s1, hi, depth + 1);
          second = true;
          return this.sum(u, hi, depth + 1);
        }
        if (results.length === 2 && second) {
          const s1 = Number(results[1].key);
          return s1 <= 999 ? this.sum(s1, lo, depth + 1) : null;
        }
        return null;
      },
      combine: (results) => {
        if (results.length !== (second ? 3 : 2) || !results.every((r) => r.settled)) return null;
        const n = Number(results[results.length - 1].key);
        if (!Number.isFinite(n) || n % scale !== 0) return null;
        return { key: String(n / scale), gate: 2, logp: 0, work: 0, calls: 0, via: 'split' };
      },
    };
  }
}

// ── the three methods of the comparison ──────────────────────────────────────────────────────

export interface MethodOutcome {
  answer: string | null;
  settled: boolean;
  work: number;
  calls: number;
}

const FLAT16_SEED_SCRATCH = new Uint32Array(2);

/** The standing method on a product: sixteen candidates, the checker's vote. */
export function flatSixteen(solver: FrozenSolver, a: number, b: number, salt: bigint): MethodOutcome {
  const xLo = (Number(salt & 0xffffffffn) ^ (b >>> 0)) >>> 0;
  const xHi = (Number((salt >> 32n) & 0xffffffffn) ^ (a >>> 0)) >>> 0;
  splitmix64HalvesInto(xLo, xHi, FLAT16_SEED_SCRATCH);
  const seed = (BigInt(FLAT16_SEED_SCRATCH[1]) << 32n) | BigInt(FLAT16_SEED_SCRATCH[0]);
  const r = solver.flat16(mulPrompt(a, b), seed);
  return { answer: numericKey(r.answer) === '?' ? null : numericKey(r.answer), settled: r.gate === 2, work: r.work, calls: 16 };
}

/** The fixed rule: split at once, retry every sum until it verifies itself, nothing else. */
export function alwaysSplit(arith: ArithmeticSettling, a: number, b: number, workCap: number, slab?: SettlingSlab): Settlement {
  return settle(arith.product(a, b), { decide: retryUntilVerified, budget: newBudget(workCap), rootSkipsFirst: true, maxSplitDepth: 0, slab });
}

/** The controller: one policy at every node. */
export function settleProduct(
  arith: ArithmeticSettling,
  a: number,
  b: number,
  decide: Decider,
  workCap: number,
  slab?: SettlingSlab,
  options: Pick<SettleOptions, 'decideFirst'> = {},
): Settlement {
  return settle(arith.product(a, b), { decide, budget: newBudget(workCap), maxSplitDepth: 1, slab, decideFirst: options.decideFirst });
}
