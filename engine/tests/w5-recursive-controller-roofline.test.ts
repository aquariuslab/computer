// w5-recursive-controller-roofline.test.ts — Wave 5 Win 5B:
//   1. Differential parity vs legacy full-slab snapshot & string-digest controller across Cycle 91 OOD problems
//   2. Bit-exact split-u32 splitmix64Halves parity vs BigInt splitmix64Hash
//   3. IMP-5 coalescing pocket free-list reclamation (> 128 sequential open/unwind cycles inside 16-pocket slab)
//   4. Fail-closed negative_control checks (single-bit altered head weight carrier & unwound pocket carrier)
//   5. Paired interleaved FWER roofline benchmark (N = 16, exact Wilcoxon signed-rank + Holm-Bonferroni p_holm < 0.01)

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import v8 from 'node:v8';
import {
  ArithmeticSettling,
  POCKET_BYTES,
  PocketFreeList,
  SETTLING_SLAB_DOMAIN,
  SettlingSlab,
  flatSixteen,
  policyDecider,
  policyToInt16,
  policyWeightCount,
  settle,
  settleProduct,
  splitmix64Halves,
  splitmix64HalvesInto,
  type Candidate,
  type PocketHandle,
  type Settlement,
  type SettlingPolicy,
} from '../src/recursiveController.js';
import { SoftspaceSealVault, type SealPatch } from '../src/softspaceIncrementalSeal.js';
import { SETTLING_POLICY } from '../src/settlingPolicy.js';
import { splitmix64Hash } from '../src/frozenSolver.js';
import { loadFrozenSolver } from '../src/frozenSolverNode.js';

const KEY = new Uint8Array([1, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53]);

// ── Exact legacy reference implementation (full-slab snapshot() + string headWords()) ────────

const legacyPopcount32 = (x: number): number => {
  let v = x >>> 0;
  let n = 0;
  while (v) { v &= v - 1; n++; }
  return n;
};

const legacyFnv1a32 = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
};

interface LegacyPocketHandle {
  index: number;
  mark: number;
  before: Uint32Array;
  attempts: number;
}

class LegacySettlingSlab {
  readonly vault: SoftspaceSealVault;
  readonly weightBytes: number;
  readonly pockets: number;
  readonly features: number;
  readonly hidden: number;
  readonly audit = { opened: 0, settled: 0, unwound: 0, commits: 0, carriersWritten: 0, leakedBits: 0, weightReads: 0 };
  private journal: SealPatch[] = [];
  private nextPocket = 0;
  private weightCache: Int16Array | null = null;
  private readonly headDigest: string;
  private readonly sealed: Uint32Array;

  constructor(policy: SettlingPolicy, key: Uint8Array, pockets = 48) {
    const w = policyToInt16(policy);
    this.features = policy.features;
    this.hidden = policy.hidden;
    this.weightBytes = Math.ceil((w.length * 2) / 7) * 7;
    this.pockets = pockets;
    const plain = new Uint8Array(this.weightBytes + pockets * POCKET_BYTES);
    const dv = new DataView(plain.buffer);
    for (let i = 0; i < w.length; i++) dv.setInt16(2 * i, w[i], true);
    this.vault = new SoftspaceSealVault(plain, SETTLING_SLAB_DOMAIN, 0, key);
    this.headDigest = this.headWords();
    this.sealed = this.snapshot();
  }

  private headWords(): string {
    const carriers = Math.ceil(this.weightBytes / 7);
    let s = '';
    for (let i = 0; i < carriers; i++) s += this.vault.carrierWords(i).join(',') + ';';
    return s;
  }

  weights(): Int16Array {
    if (this.weightCache) return this.weightCache;
    const bytes = this.vault.readRange(this.vault.epoch, 0, this.weightBytes);
    if (!bytes) throw new Error('the shared weights do not verify');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Int16Array(policyWeightCount({ features: this.features, hidden: this.hidden }));
    for (let i = 0; i < out.length; i++) out[i] = dv.getInt16(2 * i, true);
    this.audit.weightReads++;
    this.weightCache = out;
    return out;
  }

  weightsUntouched(): boolean {
    return this.headWords() === this.headDigest;
  }

  private snapshot(): Uint32Array {
    const out = new Uint32Array(this.vault.particles.length + 16);
    out.set(this.vault.particles, 0);
    out.set(this.vault.header, this.vault.particles.length);
    return out;
  }

  open(): LegacyPocketHandle {
    if (this.nextPocket >= this.pockets) throw new Error('the slab has no free pocket');
    this.audit.opened++;
    return { index: this.nextPocket++, mark: this.journal.length, before: this.snapshot(), attempts: 0 };
  }

  mark(): LegacyPocketHandle {
    return { index: this.nextPocket, mark: this.journal.length, before: this.snapshot(), attempts: 0 };
  }

  private commit(h: LegacyPocketHandle, offset: number, data: Uint8Array): void {
    const at = this.weightBytes + h.index * POCKET_BYTES + offset;
    const patch = this.vault.commitRange(this.vault.epoch, (this.vault.epoch + 1) >>> 0, at, data);
    if (!patch) throw new Error('a pocket commit was refused: the slab does not verify');
    this.journal.push(patch);
    this.audit.commits++;
    this.audit.carriersWritten += patch.entries.length;
  }

  begin(h: LegacyPocketHandle, kind: number, depth: number, label: string): void {
    const b = new Uint8Array(6);
    b[0] = kind + 1;
    b[1] = depth;
    new DataView(b.buffer).setUint32(2, legacyFnv1a32(label), true);
    this.commit(h, 0, b);
  }

  record(h: LegacyPocketHandle, c: Candidate): void {
    const slot = Math.min(h.attempts, 4);
    const b = new Uint8Array(8);
    const dv = new DataView(b.buffer);
    b[0] = c.gate;
    b[1] = c.via === 'first' ? 1 : c.via === 'retry' ? 2 : c.via === 'deepen' ? 3 : 4;
    b[2] = Math.min(255, Math.round(Math.min(7.9, Math.max(0, -c.logp)) * 32));
    b[3] = Math.min(255, c.calls);
    dv.setUint16(4, Math.min(65535, c.work), true);
    dv.setUint16(6, legacyFnv1a32(c.key) & 0xffff, true);
    this.commit(h, 16 + slot * 8, b);
    h.attempts++;
  }

  settle(h: LegacyPocketHandle, s: Pick<Settlement, 'key' | 'settled' | 'work' | 'calls'>): void {
    const b = new Uint8Array(10);
    const dv = new DataView(b.buffer);
    b[0] = s.settled ? 1 : 2;
    b[1] = Math.min(255, h.attempts);
    dv.setUint32(2, s.work >>> 0, true);
    const numeric = s.key !== null && /^\d{1,9}$/.test(s.key) ? Number(s.key) : 0xffffffff;
    dv.setUint32(6, numeric >>> 0, true);
    this.commit(h, 6, b);
    this.audit.settled++;
  }

  answerOf(index: number): number {
    const at = this.weightBytes + index * POCKET_BYTES + 12;
    const bytes = this.vault.readRange(this.vault.epoch, at, 4);
    if (!bytes) throw new Error('the pocket does not verify');
    return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  }

  unwind(h: LegacyPocketHandle): number {
    while (this.journal.length > h.mark) {
      const patch = this.journal.pop() as SealPatch;
      if (!this.vault.togglePatch(patch)) throw new Error('a patch could not be taken back: the slab does not verify');
    }
    this.nextPocket = h.index;
    const now = this.snapshot();
    let leaked = 0;
    for (let i = 0; i < now.length; i++) leaked += legacyPopcount32(now[i] ^ h.before[i]);
    this.audit.unwound++;
    this.audit.leakedBits += leaked;
    return leaked;
  }

  reset(): number {
    while (this.journal.length > 0) {
      const patch = this.journal.pop() as SealPatch;
      if (!this.vault.togglePatch(patch)) throw new Error('a patch could not be taken back: the slab does not verify');
    }
    this.nextPocket = 0;
    const now = this.snapshot();
    let leaked = 0;
    for (let i = 0; i < now.length; i++) leaked += legacyPopcount32(now[i] ^ this.sealed[i]);
    this.audit.leakedBits += leaked;
    return leaked;
  }
}

// ── Exact two-sided Wilcoxon signed-rank test + Holm-Bonferroni FWER ─────────────────────────

function exactWilcoxonTwoSidedP(baseline: readonly number[], candidate: readonly number[]): { p: number; wPlus: number; wMinus: number; nNonZero: number } {
  assert.equal(baseline.length, candidate.length);
  const diffs: Array<{ abs: number; sign: number }> = [];
  for (let i = 0; i < baseline.length; i++) {
    const d = baseline[i] - candidate[i];
    if (d !== 0) diffs.push({ abs: Math.abs(d), sign: d > 0 ? 1 : -1 });
  }
  const m = diffs.length;
  if (m === 0) return { p: 1, wPlus: 0, wMinus: 0, nNonZero: 0 };
  diffs.sort((a, b) => a.abs - b.abs);
  let wPlus = 0;
  let wMinus = 0;
  let idx = 0;
  while (idx < m) {
    let end = idx + 1;
    while (end < m && diffs[end].abs === diffs[idx].abs) end++;
    const avgRank = (idx + 1 + end) / 2;
    for (let j = idx; j < end; j++) {
      if (diffs[j].sign > 0) wPlus += avgRank;
      else wMinus += avgRank;
    }
    idx = end;
  }
  const wObs = Math.min(wPlus, wMinus);
  // Exact DP over integer doubled-ranks (supports half-integer tie ranks exactly)
  const maxSum2 = m * (m + 1);
  const target2 = Math.floor(wObs * 2 + 1e-9);
  const dp = new Float64Array(maxSum2 + 1);
  dp[0] = 1;
  for (let r = 1; r <= m; r++) {
    const step = r * 2;
    for (let s = maxSum2; s >= step; s--) {
      dp[s] += dp[s - step];
    }
  }
  let tailCount = 0;
  for (let s = 0; s <= Math.min(target2, maxSum2); s++) tailCount += dp[s];
  const total = Math.pow(2, m);
  return { p: Math.min(1, (2 * tailCount) / total), wPlus, wMinus, nNonZero: m };
}

function holmBonferroni(pValues: readonly number[]): number[] {
  const k = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(k);
  let runningMax = 0;
  for (let rank = 0; rank < k; rank++) {
    const val = Math.min(1, (k - rank) * order[rank].p);
    runningMax = Math.max(runningMax, val);
    adjusted[order[rank].i] = runningMax;
  }
  return adjusted;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
};

const memcmpUint32 = (a: Uint32Array, b: Uint32Array): number => {
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return (a[i] >>> 0) - (b[i] >>> 0);
  }
  return 0;
};

describe('Wave 5 Win 5B: pure-softerspace recursiveController roofline, IMP-5 reclamation & negative controls', () => {
  it('split-u32 splitmix64Halves matches BigInt splitmix64Hash bit-for-bit across edge cases and 2,048 inputs', () => {
    const edgeCases: bigint[] = [
      0n,
      1n,
      0xffffffffn,
      0x100000000n,
      0x7fffffffn,
      0x80000000n,
      0xffffffffffffffffn,
      0x9e3779b97f4a7c15n,
      0xbf58476d1ce4e5b9n,
      0x94d049bb133111ebn,
    ];
    for (let bit = 0; bit < 64; bit++) edgeCases.push(1n << BigInt(bit));
    let state = 0x123456789abcdef0n;
    for (let i = 0; i < 2048; i++) {
      state = splitmix64Hash(state);
      edgeCases.push(state);
    }
    const scratch = new Uint32Array(2);
    for (const x of edgeCases) {
      const xLo = Number(x & 0xffffffffn) >>> 0;
      const xHi = Number((x >> 32n) & 0xffffffffn) >>> 0;
      const ref = splitmix64Hash(x);
      const [lo, hi] = splitmix64Halves(xLo, xHi);
      splitmix64HalvesInto(xLo, xHi, scratch);
      assert.equal(scratch[0], lo);
      assert.equal(scratch[1], hi);
      const got = (BigInt(hi) << 32n) | BigInt(lo);
      assert.equal(got, ref, `splitmix64 mismatch at 0x${x.toString(16)}`);
    }
  });

  it('differential parity: upgraded SettlingSlab produces 100% identical settling decisions, zero leakedBits, and weightsUntouched vs legacy across Cycle 91 OOD problems', () => {
    const solver = loadFrozenSolver();
    const heldOut: Array<[number, number]> = [
      [13, 17],
      [19, 23],
      [27, 31],
      [29, 37],
      [33, 35],
      [31, 38],
      [17, 29],
      [23, 34],
    ];
    const upgradedSlab = new SettlingSlab(SETTLING_POLICY, KEY, 48);
    const legacySlab = new LegacySettlingSlab(SETTLING_POLICY, KEY, 48);
    const upgradedDecide = policyDecider(upgradedSlab);
    const legacyDecide = policyDecider({
      weights: legacySlab.weights(),
      features: legacySlab.features,
      hidden: legacySlab.hidden,
    });

    for (let i = 0; i < heldOut.length; i++) {
      const [a, b] = heldOut[i];
      const salt = BigInt(0x9100 + i);
      const cap = flatSixteen(solver, a, b, salt).work;

      const arithUp = new ArithmeticSettling(solver, { salt, memo: new Map() });
      const arithLeg = new ArithmeticSettling(solver, { salt, memo: new Map() });

      const resUp = settleProduct(arithUp, a, b, upgradedDecide, cap, upgradedSlab);
      const resLeg = settle(arithLeg.product(a, b), {
        decide: legacyDecide,
        budget: { workCap: cap, workLeft: cap, callsLeft: 32 },
        maxSplitDepth: 1,
        slab: legacySlab as unknown as SettlingSlab,
      });

      assert.deepEqual(resUp, resLeg, `settlement tree mismatch on ${a}*${b}`);
      assert.equal(upgradedSlab.answerOf(0), legacySlab.answerOf(0), `root pocket answer mismatch on ${a}*${b}`);
      assert.equal(upgradedSlab.weightsUntouched(), true, `weightsUntouched must remain true on ${a}*${b}`);
      assert.equal(legacySlab.weightsUntouched(), true);
      assert.equal(upgradedSlab.audit.leakedBits, 0);
      assert.equal(upgradedSlab.finalCheck().ok, true, `finalCheck must pass while settled on ${a}*${b}`);

      const leakedUp = upgradedSlab.reset();
      const leakedLeg = legacySlab.reset();
      assert.equal(leakedUp, 0, `reset leaked bits on ${a}*${b}`);
      assert.equal(leakedLeg, 0);
      assert.equal(upgradedSlab.leakedSlots, 0, `leakedSlots must be 0 after reset on ${a}*${b}`);
      assert.equal(upgradedSlab.freeListFragments, 1, `freeListFragments must coalesce to 1 after reset on ${a}*${b}`);
      assert.equal(upgradedSlab.finalCheck().ok, true, `finalCheck must pass after reset on ${a}*${b}`);
    }

    assert.equal(upgradedSlab.audit.opened, legacySlab.audit.opened);
    assert.equal(upgradedSlab.audit.settled, legacySlab.audit.settled);
    assert.equal(upgradedSlab.audit.unwound, legacySlab.audit.unwound);
    assert.equal(upgradedSlab.audit.commits, legacySlab.audit.commits);
    assert.equal(upgradedSlab.audit.carriersWritten, legacySlab.audit.carriersWritten);
    assert.equal(upgradedSlab.audit.leakedBits, 0);
    assert.equal(upgradedSlab.audit.weightReads, 1);
  });

  it('IMP-5 reclamation: > 128 sequential open/commit/unwind cycles & out-of-order coalescing succeed inside a 16-pocket slab with leakedSlots === 0, freeListFragments === 1, and memcmp == 0', () => {
    // 1. Direct PocketFreeList out-of-order coalescing + fail-closed double-free check
    const fl = new PocketFreeList(16);
    assert.equal(fl.fragments, 1);
    assert.equal(fl.leakedSlots, 0);
    const s0 = fl.alloc(1);
    const s1 = fl.alloc(1);
    const s2 = fl.alloc(1);
    const s3 = fl.alloc(1);
    assert.deepEqual([s0, s1, s2, s3], [0, 1, 2, 3]);
    assert.equal(fl.leakedSlots, 4);
    assert.equal(fl.fragments, 1);
    assert.equal(fl.free(0, 1), true);
    assert.equal(fl.free(2, 1), true);
    assert.equal(fl.fragments, 3, 'disjoint free slots [0], [2], [4..15] yield 3 fragments');
    assert.equal(fl.free(0, 1), false, 'double-free must fail closed');
    assert.equal(fl.free(16, 1), false, 'out-of-bounds free must fail closed');
    assert.equal(fl.free(1, 1), true, 'freeing 1 coalesces left [0] and right [2] into [0..2]');
    assert.equal(fl.fragments, 2);
    assert.equal(fl.free(3, 1), true, 'freeing 3 coalesces [0..2] and [4..15] into [0..15]');
    assert.equal(fl.fragments, 1);
    assert.equal(fl.leakedSlots, 0);

    // 2. SettlingSlab IMP-5 reclamation across 160 sequential cycles inside a 16-pocket slab
    const slab = new SettlingSlab(SETTLING_POLICY, KEY, 16);
    const initialParticles = slab.vault.particles.slice();
    const initialHeader = slab.vault.header.slice();
    const cand: Candidate = { key: '42', gate: 1, logp: -0.35, work: 320, calls: 1, via: 'first' };

    for (let cycle = 0; cycle < 160; cycle++) {
      const root = slab.open();
      slab.begin(root, 0, 0, `cycle-${cycle}`);
      slab.record(root, cand);
      const m = slab.mark();
      const childA = slab.open();
      slab.begin(childA, 1, 1, `childA-${cycle}`);
      slab.record(childA, { ...cand, key: String(cycle), via: 'retry' });
      const childB = slab.open();
      slab.begin(childB, 1, 1, `childB-${cycle}`);
      slab.record(childB, { ...cand, key: String(cycle + 1), via: 'deepen' });

      assert.equal(slab.leakedSlots, 3);
      assert.equal(slab.unwind(m), 0, `nested mark unwind leaked bits on cycle ${cycle}`);
      assert.equal(slab.leakedSlots, 1);
      assert.equal(slab.freeListFragments, 1);

      assert.equal(slab.unwind(root), 0, `root unwind leaked bits on cycle ${cycle}`);
      assert.equal(slab.leakedSlots, 0);
      assert.equal(slab.freeListFragments, 1);
    }

    assert.equal(slab.audit.opened, 480, '480 total pocket opens succeeded inside a 16-pocket slab');
    assert.equal(slab.audit.reclaimed, 480);
    assert.equal(slab.audit.leakedBits, 0);
    assert.equal(slab.leakedSlots, 0);
    assert.equal(slab.freeListFragments, 1);
    assert.equal(slab.weightsUntouched(), true);
    assert.equal(memcmpUint32(slab.vault.particles, initialParticles), 0, 'unwound slab particles must satisfy memcmp == 0');
    assert.equal(memcmpUint32(slab.vault.header, initialHeader), 0, 'unwound slab header must satisfy memcmp == 0');
    assert.equal(slab.finalCheck().ok, true);
  });

  it('negative_control: single-bit altered head weight carrier or altered unwound pocket carrier is caught fail-closed', () => {
    // Control A: single-bit flip in head weight carrier after weight cache warm-up
    const slabHead = new SettlingSlab(SETTLING_POLICY, KEY, 16);
    const wBefore = slabHead.weights();
    assert.ok(wBefore.length > 0);
    assert.equal(slabHead.weightsUntouched(), true);
    const pHead = slabHead.open();
    slabHead.begin(pHead, 0, 0, 'neg-head');

    // Flip 1 single bit in carrier 0 (head weight region)
    slabHead.vault.particles[0] = (slabHead.vault.particles[0] ^ 0x00000001) >>> 0;
    assert.equal(slabHead.weightsUntouched(), false, 'negative_control: single-bit altered head carrier must set weightsUntouched() === false');
    assert.throws(() => slabHead.weights(), /weights do not verify/, 'negative_control: weights() must refuse altered head carrier');
    assert.throws(
      () => slabHead.record(pHead, { key: '7', gate: 2, logp: -0.1, work: 64, calls: 1, via: 'first' }),
      /weights do not verify/,
      'negative_control: commit must refuse altered head carrier',
    );
    const headCheck = slabHead.finalCheck();
    assert.equal(headCheck.ok, false);
    assert.equal(headCheck.weightsUntouched, false);
    assert.equal(headCheck.vaultVerified, false);
    assert.ok(headCheck.leakedBits > 0);

    // Control B: single-bit flip in a touched pocket carrier before unwind() -> fail-closed throw
    const slabTouched = new SettlingSlab(SETTLING_POLICY, KEY, 16);
    const pTouched = slabTouched.open();
    slabTouched.begin(pTouched, 0, 0, 'neg-touched');
    const firstPocketCarrierWord = Math.ceil(slabTouched.weightBytes / 7) * 4;
    slabTouched.vault.particles[firstPocketCarrierWord] = (slabTouched.vault.particles[firstPocketCarrierWord] ^ 0x00000004) >>> 0;
    assert.throws(
      () => slabTouched.unwind(pTouched),
      /slab does not verify/,
      'negative_control: unwind must fail closed on single-bit altered touched pocket carrier',
    );

    // Control C: single-bit flip in an untouched carrier of an unwound pocket -> detected as leakedBits > 0 + finalCheck failure
    const slabUntouchedPocket = new SettlingSlab(SETTLING_POLICY, KEY, 16);
    const pUntouched = slabUntouchedPocket.open();
    slabUntouchedPocket.begin(pUntouched, 0, 0, 'neg-pocket-tail');
    // Carrier 7 of pocket 0 was not written by begin(), flip 1 bit in it
    const pocketTailWord = (Math.ceil(slabUntouchedPocket.weightBytes / 7) + 7) * 4;
    slabUntouchedPocket.vault.particles[pocketTailWord] = (slabUntouchedPocket.vault.particles[pocketTailWord] ^ 0x00000010) >>> 0;
    const leakedOnUnwind = slabUntouchedPocket.unwind(pUntouched);
    assert.ok(leakedOnUnwind > 0, `negative_control: altered unwound pocket carrier must report leakedBits > 0 (got ${leakedOnUnwind})`);
    assert.ok(slabUntouchedPocket.audit.leakedBits > 0);
    const tailCheck = slabUntouchedPocket.finalCheck();
    assert.equal(tailCheck.ok, false);
    assert.equal(tailCheck.vaultVerified, false);
    assert.ok(tailCheck.leakedBits > 0);

    // Control D: single-bit flip in a settled pocket answer carrier -> answerOf() refuses fail-closed
    const slabRead = new SettlingSlab(SETTLING_POLICY, KEY, 16);
    const pRead = slabRead.open();
    slabRead.begin(pRead, 0, 0, 'neg-read');
    slabRead.settle(pRead, { key: '221', settled: true, work: 128, calls: 1 });
    assert.equal(slabRead.answerOf(0), 221);
    const answerCarrierWord = (Math.ceil(slabRead.weightBytes / 7) + 1) * 4;
    slabRead.vault.particles[answerCarrierWord] = (slabRead.vault.particles[answerCarrierWord] ^ 0x00000002) >>> 0;
    assert.throws(() => slabRead.answerOf(0), /pocket does not verify/, 'negative_control: answerOf must refuse altered pocket carrier');
  });

  it('paired interleaved FWER roofline benchmark (N = 20, Wilcoxon + Holm-Bonferroni p_holm < 0.01): speedup and heap allocation reduction vs legacy', () => {
    const N = 20;
    const POCKETS = 128;
    const CYCLES_PER_PAIR = 64;
    const WEIGHT_CHECKS_PER_PAIR = 1500;
    const HASH_ITERS_PER_PAIR = 12000;
    const cand: Candidate = { key: '391', gate: 1, logp: -0.4, work: 256, calls: 1, via: 'first' };

    const upSlab = new SettlingSlab(SETTLING_POLICY, KEY, POCKETS);
    const legSlab = new LegacySettlingSlab(SETTLING_POLICY, KEY, POCKETS);
    const hashScratch = new Uint32Array(2);

    const runUnwindUp = (): { ms: number; retainedBeforeBytes: number } => {
      let retained = 0;
      const t0 = performance.now();
      for (let c = 0; c < CYCLES_PER_PAIR; c++) {
        const root = upSlab.open();
        retained += root.before.byteLength;
        upSlab.begin(root, 0, 0, `p-${c}`);
        upSlab.record(root, cand);
        const m = upSlab.mark();
        retained += m.before.byteLength;
        const ch = upSlab.open();
        retained += ch.before.byteLength;
        upSlab.begin(ch, 1, 1, `c-${c}`);
        upSlab.record(ch, cand);
        assert.equal(upSlab.unwind(m), 0);
        assert.equal(upSlab.unwind(root), 0);
      }
      return { ms: performance.now() - t0, retainedBeforeBytes: retained };
    };

    const runUnwindLeg = (): { ms: number; retainedBeforeBytes: number } => {
      let retained = 0;
      const t0 = performance.now();
      for (let c = 0; c < CYCLES_PER_PAIR; c++) {
        const root = legSlab.open();
        retained += root.before.byteLength;
        legSlab.begin(root, 0, 0, `p-${c}`);
        legSlab.record(root, cand);
        const m = legSlab.mark();
        retained += m.before.byteLength;
        const ch = legSlab.open();
        retained += ch.before.byteLength;
        legSlab.begin(ch, 1, 1, `c-${c}`);
        legSlab.record(ch, cand);
        assert.equal(legSlab.unwind(m), 0);
        assert.equal(legSlab.unwind(root), 0);
      }
      return { ms: performance.now() - t0, retainedBeforeBytes: retained };
    };

    const runWeightsUp = (): { ms: number; heapBytes: number } => {
      const h0 = v8.getHeapStatistics().used_heap_size;
      const t0 = performance.now();
      let okCount = 0;
      for (let i = 0; i < WEIGHT_CHECKS_PER_PAIR; i++) {
        if (upSlab.weightsUntouched()) okCount++;
      }
      const ms = performance.now() - t0;
      const h1 = v8.getHeapStatistics().used_heap_size;
      assert.equal(okCount, WEIGHT_CHECKS_PER_PAIR);
      return { ms, heapBytes: Math.max(0, h1 - h0) };
    };

    const runWeightsLeg = (): { ms: number; heapBytes: number } => {
      const h0 = v8.getHeapStatistics().used_heap_size;
      const t0 = performance.now();
      let okCount = 0;
      for (let i = 0; i < WEIGHT_CHECKS_PER_PAIR; i++) {
        if (legSlab.weightsUntouched()) okCount++;
      }
      const ms = performance.now() - t0;
      const h1 = v8.getHeapStatistics().used_heap_size;
      assert.equal(okCount, WEIGHT_CHECKS_PER_PAIR);
      return { ms, heapBytes: Math.max(0, h1 - h0) };
    };

    const runHashUp = (): number => {
      const t0 = performance.now();
      let acc = 0;
      for (let i = 0; i < HASH_ITERS_PER_PAIR; i++) {
        splitmix64HalvesInto(i >>> 0, 0x9100, hashScratch);
        acc = (acc ^ hashScratch[0] ^ hashScratch[1]) >>> 0;
      }
      assert.ok(acc >= 0);
      return performance.now() - t0;
    };

    const runHashLeg = (): number => {
      const t0 = performance.now();
      let acc = 0n;
      for (let i = 0; i < HASH_ITERS_PER_PAIR; i++) {
        acc ^= splitmix64Hash((0x9100n << 32n) | BigInt(i));
      }
      assert.ok(acc >= 0n);
      return performance.now() - t0;
    };

    // JIT warmup before paired interleaved sampling (reach V8 TurboFan steady state)
    for (let w = 0; w < 16; w++) {
      runUnwindUp();
      runUnwindLeg();
      runWeightsUp();
      runWeightsLeg();
      runHashUp();
      runHashLeg();
    }

    const legUnwindMs: number[] = [];
    const upUnwindMs: number[] = [];
    const legSnapshotBytes: number[] = [];
    const upSnapshotBytes: number[] = [];
    const legWeightsMs: number[] = [];
    const upWeightsMs: number[] = [];
    const legHashMs: number[] = [];
    const upHashMs: number[] = [];

    for (let p = 0; p < N; p++) {
      // Interleaved AB / BA order to eliminate order/thermal drift
      if (p % 2 === 0) {
        const l1 = runUnwindLeg();
        const u1 = runUnwindUp();
        legUnwindMs.push(l1.ms);
        upUnwindMs.push(u1.ms);
        legSnapshotBytes.push(l1.retainedBeforeBytes);
        upSnapshotBytes.push(u1.retainedBeforeBytes);

        const l2 = runWeightsLeg();
        const u2 = runWeightsUp();
        legWeightsMs.push(l2.ms);
        upWeightsMs.push(u2.ms);

        legHashMs.push(runHashLeg());
        upHashMs.push(runHashUp());
      } else {
        const u1 = runUnwindUp();
        const l1 = runUnwindLeg();
        legUnwindMs.push(l1.ms);
        upUnwindMs.push(u1.ms);
        legSnapshotBytes.push(l1.retainedBeforeBytes);
        upSnapshotBytes.push(u1.retainedBeforeBytes);

        const u2 = runWeightsUp();
        const l2 = runWeightsLeg();
        legWeightsMs.push(l2.ms);
        upWeightsMs.push(u2.ms);

        upHashMs.push(runHashUp());
        legHashMs.push(runHashLeg());
      }
    }

    // Also measure live retained handle footprint on 32 open handles (immune to GC scavenge noise)
    const liveHandlesLeg: LegacyPocketHandle[] = [];
    const liveHandlesUp: PocketHandle[] = [];
    const hBeforeLeg = v8.getHeapStatistics();
    for (let i = 0; i < 32; i++) liveHandlesLeg.push(legSlab.open());
    const hAfterLeg = v8.getHeapStatistics();
    const legLiveBytes = liveHandlesLeg.reduce((s, h) => s + h.before.byteLength, 0);
    const legV8Delta = (hAfterLeg.used_heap_size + hAfterLeg.external_memory) - (hBeforeLeg.used_heap_size + hBeforeLeg.external_memory);

    const hBeforeUp = v8.getHeapStatistics();
    for (let i = 0; i < 32; i++) liveHandlesUp.push(upSlab.open());
    const hAfterUp = v8.getHeapStatistics();
    const upLiveBytes = liveHandlesUp.reduce((s, h) => s + h.before.byteLength, 0);
    const upV8Delta = (hAfterUp.used_heap_size + hAfterUp.external_memory) - (hBeforeUp.used_heap_size + hBeforeUp.external_memory);

    assert.equal(legSlab.reset(), 0);
    assert.equal(upSlab.reset(), 0);

    const wUnwind = exactWilcoxonTwoSidedP(legUnwindMs, upUnwindMs);
    const wSnapshotBytes = exactWilcoxonTwoSidedP(legSnapshotBytes, upSnapshotBytes);
    const wWeights = exactWilcoxonTwoSidedP(legWeightsMs, upWeightsMs);
    const wHash = exactWilcoxonTwoSidedP(legHashMs, upHashMs);
    const pHolm = holmBonferroni([wUnwind.p, wSnapshotBytes.p, wWeights.p, wHash.p]);

    const unwindSpeedup = median(legUnwindMs) / median(upUnwindMs);
    const snapshotBytesReduction = median(legSnapshotBytes) / median(upSnapshotBytes);
    const weightsSpeedup = median(legWeightsMs) / median(upWeightsMs);
    const hashSpeedup = median(legHashMs) / median(upHashMs);

    console.log(JSON.stringify({
      benchmark: 'w5-recursive-controller-roofline',
      N,
      pockets: POCKETS,
      openCommitUnwind: {
        legacyMedianMs: Number(median(legUnwindMs).toFixed(3)),
        upgradedMedianMs: Number(median(upUnwindMs).toFixed(3)),
        speedup: Number(unwindSpeedup.toFixed(2)),
        pRaw: wUnwind.p,
        pHolm: pHolm[0],
      },
      snapshotHeapBytes: {
        legacyBytesPerSample: legSnapshotBytes[0],
        upgradedBytesPerSample: upSnapshotBytes[0],
        reductionFactor: Number(snapshotBytesReduction.toFixed(1)),
        live32LegacyBytes: legLiveBytes,
        live32UpgradedBytes: upLiveBytes,
        live32LegacyV8Delta: legV8Delta,
        live32UpgradedV8Delta: upV8Delta,
        pRaw: wSnapshotBytes.p,
        pHolm: pHolm[1],
      },
      weightsUntouched: {
        legacyMedianMs: Number(median(legWeightsMs).toFixed(3)),
        upgradedMedianMs: Number(median(upWeightsMs).toFixed(3)),
        speedup: Number(weightsSpeedup.toFixed(2)),
        pRaw: wWeights.p,
        pHolm: pHolm[2],
      },
      splitmix64Halves: {
        legacyMedianMs: Number(median(legHashMs).toFixed(3)),
        upgradedMedianMs: Number(median(upHashMs).toFixed(3)),
        speedup: Number(hashSpeedup.toFixed(2)),
        pRaw: wHash.p,
        pHolm: pHolm[3],
      },
    }, null, 2));

    assert.ok(unwindSpeedup > 1.25, `expected open/commit/unwind speedup > 1.25x, got ${unwindSpeedup.toFixed(2)}x`);
    assert.ok(snapshotBytesReduction >= 100, `expected >= 100x snapshot allocation reduction, got ${snapshotBytesReduction.toFixed(1)}x`);
    assert.ok(weightsSpeedup >= 10, `expected weightsUntouched() speedup >= 10x, got ${weightsSpeedup.toFixed(2)}x`);
    assert.ok(hashSpeedup > 1.2, `expected split-u32 splitmix64 speedup > 1.2x, got ${hashSpeedup.toFixed(2)}x`);
    for (let i = 0; i < pHolm.length; i++) {
      assert.ok(pHolm[i] < 0.01, `expected Holm-Bonferroni p_holm[${i}] < 0.01, got ${pHolm[i]}`);
    }
  });
});
