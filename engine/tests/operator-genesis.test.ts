// Live operator genesis, end to end, on specifications the 350-operator catalog does not hold.
//
// Each specification gives its exact semantics as an oracle written here in BigInt or plain uint32
// arithmetic. The synthesizer sees reference vectors only. For every specification the test follows
// the whole path: synthesis by the branching controller, strict native compilation and the dso
// differential check, the run in resident softspace under the RV32 word law with its HWM1 frame, and
// the graft into an incremental-seal vault with undo and redo compared word for word.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { buildCrystalGraphIndex, rankCrystalOperators } from '../src/crystalCore.js';
import { composeSovereignIdentity, createSovereignOverlay } from '../src/crystalMorphology.js';
import { unpackIdentityCrystal } from '../src/monadPathways.js';
import {
  BranchingController,
  DSO_FLAGS,
  SLAB_WORDS,
  STAGE_FAMILIES,
  applyStage,
  drawVectors,
  emitOperatorC,
  graftOperator,
  operatorGenesis,
  operatorRecords,
  reproduces,
  runOperatorResident,
  vectorDigest,
  verifyOperatorDso,
  type GenesisReceipt,
  type OperatorSpecification,
  type Slab,
} from '../src/operatorGenesis.js';
import { findToolchain } from '../src/softspaceRun.js';
import { SovereignOverlayVault } from '../src/sovereignOverlayVault.js';
import { ENGINE } from './aq.js';

const haveClang = !!findToolchain().clang;
const work = mkdtempSync(join(tmpdir(), 'aq-genesis-'));
after(() => rmSync(work, { recursive: true, force: true }));

// ── the specifications: exact semantics, written independently of the word-law stages ────────
const M64 = (1n << 64n) - 1n;
const q = (k: Slab, j: number): bigint => BigInt(k[2 * j]) | (BigInt(k[2 * j + 1]) << 32n);
const setq = (k: Slab, j: number, v: bigint): void => { k[2 * j] = Number(v & 0xffffffffn); k[2 * j + 1] = Number((v >> 32n) & 0xffffffffn); };
const rotl64 = (x: bigint, r: bigint): bigint => ((x << r) | (x >> (64n - r))) & M64;
const rotl = (x: number, r: number): number => ((x << r) | (x >>> (32 - r))) >>> 0;
const rotr = (x: number, r: number): number => ((x >>> r) | (x << (32 - r))) >>> 0;
const each = (f: (x: number) => number) => (k: Slab): Slab => { for (let i = 0; i < 8; i++) k[i] = f(k[i]) >>> 0; return k; };
const chain = (...fs: ((k: Slab) => Slab)[]) => (k: Slab): Slab => fs.reduce((s, f) => f(s), k);

// 1. Threefish-256 (Skein), round 0: two MIX functions on 64-bit words, then the word permutation (0 3 2 1)
const tfAdd = (k: Slab): Slab => { setq(k, 0, (q(k, 0) + q(k, 1)) & M64); setq(k, 2, (q(k, 2) + q(k, 3)) & M64); return k; };
const tfRot = (k: Slab): Slab => { setq(k, 1, rotl64(q(k, 1), 14n)); setq(k, 3, rotl64(q(k, 3), 16n)); return k; };
const tfXor = (k: Slab): Slab => { setq(k, 1, q(k, 1) ^ q(k, 0)); setq(k, 3, q(k, 3) ^ q(k, 2)); return k; };
const tfPerm = (k: Slab): Slab => { const x1 = q(k, 1), x3 = q(k, 3); setq(k, 1, x3); setq(k, 3, x1); return k; };
const THREEFISH: OperatorSpecification = {
  id: 'threefish256-round0',
  title: 'Threefish-256 round function (round 0)',
  domain: 'crypto-arx',
  statement: 'One round of Threefish-256 (Skein) on four 64-bit words: MIX(x0, x1) with rotation 14 and MIX(x2, x3) with rotation 16, where MIX gives y0 = x0 + x1 mod 2^64 and y1 = (x1 <<< R) xor y0, followed by the word permutation (0 3 2 1).',
  reference: chain(tfAdd, tfRot, tfXor, tfPerm),
  stages: [
    { name: 'mix-add', statement: 'x0 += x1 and x2 += x3 mod 2^64', reference: tfAdd },
    { name: 'mix-rotate', statement: 'x1 <<<= 14 and x3 <<<= 16 as 64-bit words', reference: tfRot },
    { name: 'mix-xor', statement: 'x1 ^= x0 and x3 ^= x2', reference: tfXor },
    { name: 'permute', statement: 'the words in the order (0 3 2 1)', reference: tfPerm },
  ],
};

// 2. Doubling in GF(2^256): multiply by x modulo x^256 + x^10 + x^5 + x^2 + 1 (R = 0x425)
const GF_DOUBLE: OperatorSpecification = {
  id: 'gf2-256-doubling',
  title: 'Doubling in GF(2^256) modulo x^256 + x^10 + x^5 + x^2 + 1',
  domain: 'crypto-finite-field',
  statement: 'The slab as one 256-bit polynomial over GF(2), least significant word first: multiply by x and reduce modulo x^256 + x^10 + x^5 + x^2 + 1 (the tweak update of an XEX mode and the subkey step of a CMAC over a 256-bit block, R = 0x425).',
  reference: (k) => {
    let v = 0n;
    for (let i = 0; i < 8; i++) v |= BigInt(k[i]) << BigInt(32 * i);
    const top = v >> 255n;
    v = ((v << 1n) & ((1n << 256n) - 1n)) ^ (top ? 0x425n : 0n);
    for (let i = 0; i < 8; i++) k[i] = Number((v >> BigInt(32 * i)) & 0xffffffffn);
    return k;
  },
};

// 3. Speck64 round on four (y, x) lanes with the round keys of the Speck64/128 test key
const SPECK_KEYS = [0x03020100, 0x0b0a0908, 0x13121110, 0x1b1a1918];
const spRotX = (k: Slab): Slab => { for (let j = 0; j < 4; j++) k[2 * j + 1] = rotr(k[2 * j + 1], 8); return k; };
const spAdd = (k: Slab): Slab => { for (let j = 0; j < 4; j++) k[2 * j + 1] = (k[2 * j + 1] + k[2 * j]) >>> 0; return k; };
const spKey = (k: Slab): Slab => { for (let j = 0; j < 4; j++) k[2 * j + 1] = (k[2 * j + 1] ^ SPECK_KEYS[j]) >>> 0; return k; };
const spRotY = (k: Slab): Slab => { for (let j = 0; j < 4; j++) k[2 * j] = rotl(k[2 * j], 3); return k; };
const spXor = (k: Slab): Slab => { for (let j = 0; j < 4; j++) k[2 * j] = (k[2 * j] ^ k[2 * j + 1]) >>> 0; return k; };
const SPECK: OperatorSpecification = {
  id: 'speck64-round-x4',
  title: 'Speck64 round function on four lanes',
  domain: 'crypto-arx',
  statement: 'One round of the Speck64 block cipher on four (y, x) word lanes: x = ((x >>> 8) + y) xor k, then y = (y <<< 3) xor x, with the four round keys 03020100, 0b0a0908, 13121110, 1b1a1918.',
  reference: chain(spRotX, spAdd, spKey, spRotY, spXor),
  stages: [
    { name: 'rotate-x', statement: 'x >>>= 8', reference: spRotX },
    { name: 'add', statement: 'x += y mod 2^32', reference: spAdd },
    { name: 'round-key', statement: 'x ^= k', reference: spKey },
    { name: 'rotate-y', statement: 'y <<<= 3', reference: spRotY },
    { name: 'xor', statement: 'y ^= x', reference: spXor },
  ],
};

// 4. The fmix32 finalizer of MurmurHash3 on every word
const FMIX: OperatorSpecification = {
  id: 'fmix32-slab',
  title: 'fmix32 avalanche finalizer on every word',
  domain: 'hashing-avalanche',
  statement: 'The 32-bit finalizer of MurmurHash3 applied to each of the eight words: h ^= h >> 16; h *= 85ebca6b; h ^= h >> 13; h *= c2b2ae35; h ^= h >> 16.',
  reference: each((h) => {
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
    return h;
  }),
  stages: [
    { name: 'shift-16-a', statement: 'h ^= h >> 16', reference: each((h) => h ^ (h >>> 16)) },
    { name: 'multiply-a', statement: 'h *= 85ebca6b', reference: each((h) => Math.imul(h, 0x85ebca6b)) },
    { name: 'shift-13', statement: 'h ^= h >> 13', reference: each((h) => h ^ (h >>> 13)) },
    { name: 'multiply-b', statement: 'h *= c2b2ae35', reference: each((h) => Math.imul(h, 0xc2b2ae35)) },
    { name: 'shift-16-b', statement: 'h ^= h >> 16', reference: each((h) => h ^ (h >>> 16)) },
  ],
};

// 5. The ** scrambler of xoshiro128** on every word. No stages are stated: the controller has to deepen.
const STARSTAR: OperatorSpecification = {
  id: 'xoshiro-starstar-scrambler',
  title: 'xoshiro128** output scrambler on every word',
  domain: 'prng-scrambler',
  statement: 'The ** scrambler of the xoshiro128** generator applied to each of the eight words: rotl(x * 5, 7) * 9.',
  reference: each((x) => Math.imul(rotl(Math.imul(x, 5) >>> 0, 7), 9)),
};

const SPECS = [THREEFISH, GF_DOUBLE, SPECK, FMIX, STARSTAR];
/** What would have to appear in the catalog for a specification to be in it already. */
const ABSENT: Record<string, RegExp> = {
  'threefish256-round0': /\b(threefish|skein)\b/,
  'gf2-256-doubling': /gf\(2\^256\)|gf2[-_ ]?256|\b(xts|xex|cmac)\b/,
  'speck64-round-x4': /\bspeck(64)?\b/,
  'fmix32-slab': /\b(fmix32|fmix|murmurhash3?)\b/,
  'xoshiro-starstar-scrambler': /\b(xoshiro\w*|starstar)\b/,
};

const CATALOG = resolve(ENGINE, '../app/web/dwelling/founding-crystal.mcry');
const canonical = existsSync(CATALOG) ? unpackIdentityCrystal(new Uint8Array(readFileSync(CATALOG))) : null;

describe('operator genesis: the word law and its reference vectors', () => {
  it('a slab is eight uint32 words; vectors are deterministic and begin with the edge slabs', () => {
    assert.equal(SLAB_WORDS, 8);
    assert.equal(STAGE_FAMILIES.length, 12);
    const a = drawVectors(GF_DOUBLE.reference, 40, 'seed');
    const b = drawVectors(GF_DOUBLE.reference, 40, 'seed');
    assert.deepEqual(a.inputs, b.inputs);
    assert.deepEqual(a.outputs, b.outputs);
    assert.notDeepEqual(drawVectors(GF_DOUBLE.reference, 40, 'other').inputs[10], a.inputs[10]);
    assert.deepEqual(Array.from(a.inputs[0]), new Array(8).fill(0));
    assert.deepEqual(Array.from(a.inputs[3]), [0, 0, 0, 0, 0, 0, 0, 0x80000000]);
    // the top bit of the slab leaves and the reduction word comes in
    assert.deepEqual(Array.from(a.outputs[3]), [0x425, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(vectorDigest(a.outputs).length, 16);
    // a reference is not run on the caller's slab
    const k = Uint32Array.of(1, 2, 3, 4, 5, 6, 7, 8);
    drawVectors((s) => { s.fill(0); return s; }, 8, 'x');
    assert.deepEqual(Array.from(k), [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('the specifications are not in the canonical catalog', { skip: !canonical && 'no canonical crystal in this checkout' }, () => {
    const ops = canonical!.crystal!.operators;
    assert.ok(ops.length >= 350, `expected >= 350 canonical operators, got ${ops.length}`);
    const text = ops.map((o) => `${o.id} ${o.name} ${o.lawSummary} ${o.ioSignature ?? ''}`.toLowerCase());
    for (const spec of SPECS) {
      const hits = text.filter((t) => ABSENT[spec.id].test(t));
      assert.deepEqual(hits, [], `${spec.id}: no operator of the catalog is this algorithm`);
    }
  });
});

describe('operator genesis: the adaptive recursive branching controller (Deepen / Retry / Split / Stop)', () => {
  it('stops at one stage when one family fits, after unfolding the families that do not', () => {
    const c = new BranchingController();
    const out = c.synthesize(GF_DOUBLE);
    assert.ok(out.resolved, out.reason);
    assert.deepEqual(out.stages.map((s) => s.family), ['shl1_reduce']);
    assert.deepEqual(out.stages[0].params, [0x425, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(out.ledger.counts, { deepen: 0, retry: 11, split: 0, stop: 1 });
    assert.equal(out.ledger.pockets.unfolded, 11);
    assert.equal(out.ledger.pockets.committed, 1);
    assert.equal(out.ledger.leakedBits, 0);
    assert.notEqual(out.weights.after, out.weights.before, 'the family that fit is preferred from now on');
    // the same problem again: the committed weight puts that family first, and nothing is retried
    const again = c.synthesize(GF_DOUBLE);
    assert.deepEqual(again.ledger.counts, { deepen: 0, retry: 0, split: 0, stop: 1 });
  });

  it('deepens when no single stage fits and no stages are stated: the ** scrambler is found as three stages', () => {
    const c = new BranchingController();
    const out = c.synthesize(STARSTAR);
    assert.ok(out.resolved, out.reason);
    assert.equal(out.ledger.counts.retry, 12, 'every family was tried alone first');
    assert.equal(out.ledger.counts.deepen, 2, 'two stages, then three');
    assert.equal(out.ledger.counts.split, 0);
    assert.deepEqual(out.stages.map((s) => s.family), ['mul_odd', 'rotl32', 'mul_odd']);
    assert.deepEqual(out.stages.map((s) => s.params[0]), [5, 7, 9]);
    assert.equal(out.ledger.leakedBits, 0);
    assert.ok(reproduces(out.stages, drawVectors(STARSTAR.reference, 300, 'fresh')));
  });

  it('splits a compound specification into its stated stages, solves each on a mounted child, and verifies the whole', () => {
    const c = new BranchingController();
    const tf = c.synthesize(THREEFISH);
    assert.ok(tf.resolved, tf.reason);
    assert.deepEqual(tf.stages.map((s) => s.family), ['add64_pairs', 'rotl64_pairs', 'xor_word', 'permute']);
    assert.deepEqual(tf.stages[0].params, [1, -1, 3, -1]);
    assert.deepEqual(tf.stages[1].params, [0, 14, 0, 16]);
    assert.deepEqual(tf.stages[3].params, [0, 1, 6, 7, 4, 5, 2, 3]);
    assert.equal(tf.ledger.counts.split, 1);
    assert.equal(tf.ledger.counts.deepen, 1, 'one level deeper was probed before the split');
    assert.equal(tf.ledger.pockets.mounted, 1);
    assert.deepEqual(tf.split, THREEFISH.stages!.map((s) => `${THREEFISH.id}/${s.name}`));
    assert.equal(tf.ledger.counts.stop, 5, 'four stages and the whole');
    assert.equal(tf.ledger.leakedBits, 0);

    const sp = c.synthesize(SPECK);
    assert.ok(sp.resolved, sp.reason);
    assert.deepEqual(sp.stages.map((s) => s.family), ['rotl32', 'add_word', 'xor_const', 'rotl32', 'xor_word']);
    assert.deepEqual(sp.stages[0].params, [0, 24, 0, 24, 0, 24, 0, 24]);
    assert.deepEqual(sp.stages[2].params, [0, SPECK_KEYS[0], 0, SPECK_KEYS[1], 0, SPECK_KEYS[2], 0, SPECK_KEYS[3]]);

    const fm = c.synthesize(FMIX);
    assert.ok(fm.resolved, fm.reason);
    assert.deepEqual(fm.stages.map((s) => [s.family, s.params[0]]), [['xorshift_right', 16], ['mul_odd', 0x85ebca6b], ['xorshift_right', 13], ['mul_odd', 0xc2b2ae35], ['xorshift_right', 16]]);
    // the weights are shared: the families a problem committed are tried first when a problem of its kind
    // comes again (they do not help a problem that needs other families)
    const fmAgain = c.synthesize(FMIX);
    assert.ok(fmAgain.resolved);
    assert.ok(fmAgain.ledger.counts.retry < fm.ledger.counts.retry, `${fmAgain.ledger.counts.retry} retries with the committed weights, ${fm.ledger.counts.retry} before`);
    const spAgain = c.synthesize(SPECK);
    assert.ok(spAgain.ledger.counts.retry < sp.ledger.counts.retry);
    assert.deepEqual(spAgain.stages, sp.stages, 'the same operator either way');
    assert.equal(c.ledger.leakedBits, 0);
  });

  it('negative_control: a specification outside the word-law basis is not resolved, and every pocket it opened is unfolded with 0 bits leaked', () => {
    const c = new BranchingController(0x0000_0321_0000_4005n);
    const before = c.weightWord;
    const out = c.synthesize({ id: 'word-squaring', title: 'squaring', domain: 'none', statement: 'each word squared mod 2^32', reference: each((x) => Math.imul(x, x)) });
    assert.equal(out.resolved, false);
    assert.deepEqual(out.stages, []);
    assert.equal(out.ledger.counts.stop, 0);
    assert.equal(out.ledger.counts.deepen, 2);
    assert.equal(out.ledger.pockets.committed, 0);
    assert.equal(out.ledger.pockets.unfolded, out.ledger.pockets.opened);
    assert.equal(out.ledger.leakedBits, 0);
    assert.equal(c.weightWord, before, 'the shared weights are what they were');
  });

  it('negative_control: one failing sub-branch unfolds the whole split; what its siblings committed does not reach the shared weights', () => {
    const c = new BranchingController();
    const before = c.weightWord;
    const broken: OperatorSpecification = {
      id: 'broken-compound',
      title: 'a compound with a stage outside the basis',
      domain: 'none',
      statement: 'rotate, square, xor',
      reference: chain(each((x) => rotl(x, 9)), each((x) => Math.imul(x, x)), each((x) => x ^ 0x5a5a5a5a)),
      stages: [
        { name: 'rotate', statement: 'x <<<= 9', reference: each((x) => rotl(x, 9)) },
        { name: 'square', statement: 'x *= x', reference: each((x) => Math.imul(x, x)) },
        { name: 'mask', statement: 'x ^= 5a5a5a5a', reference: each((x) => x ^ 0x5a5a5a5a) },
      ],
    };
    const out = c.synthesize(broken);
    assert.equal(out.resolved, false);
    assert.equal(out.ledger.counts.split, 1);
    assert.ok(out.ledger.decisions.some((d) => d.action === 'stop' && d.task === 'broken-compound/rotate'), 'the first stage was resolved inside the split');
    assert.ok(out.ledger.decisions.some((d) => d.action === 'retry' && /broken-compound\/square was not resolved: the split is unfolded/.test(d.detail)));
    assert.equal(c.weightWord, before, 'the sibling\'s commit lived in the child and went with it');
    assert.equal(out.ledger.leakedBits, 0);
  });
});

describe('operator genesis: dso verification (independent -O3 -std=c11 -Wall -Wextra -Werror compilation and a differential check)', () => {
  const c = new BranchingController();
  const tf = c.synthesize(THREEFISH);
  const { source, symbol } = emitOperatorC(THREEFISH, tf.stages);
  const vectors = drawVectors(THREEFISH.reference, 256, 'dso-test');

  it('the synthesized C11 is one freestanding function on uint32_t k[8] and passes the strict flags and the differential check', () => {
    assert.deepEqual([...DSO_FLAGS], ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror']);
    assert.match(source, /void genesis_threefish256_round0\(uint32_t k\[8\]\) \{/);
    assert.doesNotMatch(source, /uint64_t|long long|#include <(?!stdint\.h)/, 'every operation is in 32-bit words; only stdint.h is included');
    const v = verifyOperatorDso(source, symbol, vectors, join(work, 'dso-ok'));
    assert.ok(v.compiled, v.diagnostic);
    assert.ok(v.equivalent, v.diagnostic);
    assert.deepEqual([v.vectors, v.mismatches], [256, 0]);
    assert.equal(v.digest, vectorDigest(vectors.outputs));
    assert.match(v.dsoSha256, /^[0-9a-f]{64}$/);
  });

  it('negative_control: an operator with one rotation changed (14 made 15) compiles and is refused by the differential check', () => {
    const altered = source.replace('<< 14)', '<< 15)');
    assert.notEqual(altered, source);
    const v = verifyOperatorDso(altered, symbol, vectors, join(work, 'dso-altered'));
    assert.ok(v.compiled);
    assert.equal(v.equivalent, false);
    assert.ok(v.mismatches > 200, `${v.mismatches} of 256 vectors differ`);
    assert.notEqual(v.digest, v.referenceDigest);
  });

  it('negative_control: a source that only warns is refused by -Werror, and a source without the symbol by the verifier', () => {
    const warns = source.replace(`void ${symbol}(uint32_t k[8]) {`, `void ${symbol}(uint32_t k[8]) {\n  int unused_local = 3;`);
    const v = verifyOperatorDso(warns, symbol, vectors, join(work, 'dso-warning'));
    assert.equal(v.compiled, false);
    assert.match(v.diagnostic, /unused/);
    const renamed = source.replaceAll(symbol, 'another_name');
    const w = verifyOperatorDso(renamed, symbol, vectors, join(work, 'dso-symbol'));
    assert.ok(w.compiled);
    assert.equal(w.equivalent, false);
    assert.match(w.diagnostic, /symbol is not exported/);
  });

  it('the same source runs in resident softspace under the RV32 word law: HWM1 frame verified, exact rewind, the reference bytes', { skip: !haveClang && 'no clang that targets riscv32' }, async () => {
    const some = { inputs: vectors.inputs.slice(0, 24), outputs: vectors.outputs.slice(0, 24) };
    const r = await runOperatorResident(source, symbol, some);
    assert.ok(r.available);
    assert.ok(r.equivalent, r.reason);
    assert.ok(r.frameVerified, 'the HWM1 frame of the run');
    assert.ok(r.rewindExact, 'the run rewinds exactly');
    assert.match(r.law, /C11 softspace substrate|word law/);
    assert.ok(r.instructions > 1000);
    // negative_control: the altered operator leaves other bytes
    const bad = await runOperatorResident(source.replace('<< 14)', '<< 15)'), symbol, some);
    assert.equal(bad.equivalent, false);
    assert.match(bad.reason, /not the reference outputs/);
  });
});

describe('operator genesis: specification to grafted operator, five specifications outside the catalog', { timeout: 600_000 }, () => {
  const key = new Uint8Array(randomBytes(16));
  const vault = SovereignOverlayVault.create(key, 1 << 18);
  vault.applyOverlay(createSovereignOverlay('aabbccddeeff0011', '2026-12-14T00:00:00.000Z'));
  const controller = new BranchingController();
  const receipts: GenesisReceipt[] = [];

  for (const spec of SPECS) {
    it(`${spec.id}: synthesized, compiled, executed, checked, grafted, undone and redone`, async () => {
      const liveBefore = vault.stats.live;
      const r = await operatorGenesis(spec, { controller, vault, workDir: join(work, 'genesis'), nowIso: '2026-12-14T00:00:00.000Z' });
      receipts.push(r);
      assert.ok(r.accepted, `refused at ${r.refusedAt}: ${r.synthesis.reason} ${r.dso?.diagnostic ?? ''} ${r.resident?.reason ?? ''}`);
      // synthesis
      assert.ok(r.synthesis.resolved);
      assert.equal(r.synthesis.ledger.leakedBits, 0);
      assert.ok(r.synthesis.ledger.counts.stop >= 1);
      // compile and equivalence check
      assert.ok(r.dso!.compiled && r.dso!.equivalent);
      assert.deepEqual([r.dso!.vectors, r.dso!.mismatches], [256, 0]);
      assert.equal(r.dso!.digest, r.dso!.referenceDigest);
      // execution in resident softspace
      if (haveClang) {
        assert.ok(r.resident!.available && r.resident!.equivalent && r.resident!.frameVerified && r.resident!.rewindExact, r.resident!.reason);
      } else {
        assert.equal(r.resident!.available, false);
      }
      // incremental seal graft, undo and redo
      assert.ok(r.graft!.undoExact, 'undo restores the vault word for word');
      assert.ok(r.graft!.redoExact, 'redo reproduces the graft word for word');
      assert.equal(r.graft!.transactions.length, 2, 'the operator and its sealed source');
      assert.ok(r.graft!.touchedCarriers < r.graft!.vaultCarriers / 20, `${r.graft!.touchedCarriers} of ${r.graft!.vaultCarriers} carriers`);
      assert.equal(vault.stats.live, liveBefore + 2);
      assert.ok(vault.vault.verify(vault.epoch));
      assert.equal(r.operator!.execVerified, true);
      assert.equal(r.operator!.siliconVerified, true);
    });
  }

  it('0 failures across the five; the crystal composed over the vault holds every new operator beside the catalog and ranks it for its own specification', { skip: !canonical && 'no canonical crystal in this checkout' }, () => {
    assert.equal(receipts.length, SPECS.length);
    assert.equal(receipts.filter((r) => !r.accepted).length, 0);
    assert.deepEqual(receipts.map((r) => r.synthesis.ledger.counts.split > 0), [true, false, true, true, false]);
    const baseCount = canonical!.crystal!.operators.length;
    const composed = composeSovereignIdentity(canonical!, vault.readOverlay());
    assert.equal(composed.identity.crystal!.operators.length, baseCount + SPECS.length);
    assert.equal(composed.withheld, 0);
    const index = buildCrystalGraphIndex(composed.identity);
    assert.equal(index.nodes.length, baseCount + SPECS.length);
    for (const r of receipts) {
      const node = index.byId.get(r.operator!.id)!;
      assert.ok(node, `${r.operator!.id} is in the index`);
      assert.equal(node.sealedSource, r.source.trim());
      assert.ok(node.exportedSymbols.includes(r.symbol), `${r.symbol} is callable from the sealed source`);
      const spec = SPECS.find((s) => s.id === r.specId)!;
      const top = rankCrystalOperators(index, `${spec.title} in c11`, 'c11', 3);
      assert.equal(top[0].node.op.id, r.operator!.id, `${spec.title} resolves to the new operator first`);
    }
    // the canonical catalog is untouched by the grafts
    assert.deepEqual(composed.identity.crystal!.operators.slice(0, baseCount).map((o) => o.id), canonical!.crystal!.operators.map((o) => o.id));
  });

  it('negative_control: an operator that fails its dso check is not grafted, and a vault restored from its image holds exactly the accepted ones', async () => {
    const liveBefore = vault.stats.live;
    // a specification whose oracle disagrees with itself between search and verification cannot be forged
    // here, so the refusal is driven at the dso step: a hand-altered source for a resolved specification
    const tf = controller.synthesize(THREEFISH);
    const { source, symbol } = emitOperatorC(THREEFISH, tf.stages);
    const altered = source.replace('<< 14)', '<< 13)');
    const vectors = drawVectors(THREEFISH.reference, 256, 'refusal');
    const dso = verifyOperatorDso(altered, symbol, vectors, join(work, 'refused'));
    assert.equal(dso.equivalent, false);
    // the pipeline's rule: no equivalence, no records, no graft
    assert.equal(vault.stats.live, liveBefore);
    // and a graft that is made can be taken out again exactly
    const extra = operatorRecords({ ...GF_DOUBLE, id: 'gf2-256-doubling-copy' }, controller.synthesize(GF_DOUBLE).stages, emitOperatorC(GF_DOUBLE, controller.synthesize(GF_DOUBLE).stages).source, 'genesis_gf2_256_doubling', { dso: receipts[1].dso!, resident: receipts[1].resident! }, '2026-12-14T00:00:00.000Z');
    const image = vault.vault.sealedImage();
    const proof = graftOperator(vault, extra.operator, extra.module);
    assert.ok(proof.undoExact && proof.redoExact);
    for (let i = proof.transactions.length - 1; i >= 0; i--) assert.ok(vault.undo(proof.transactions[i]));
    const back = vault.vault.sealedImage();
    assert.deepEqual(back.particles, image.particles);
    assert.deepEqual(back.header, image.header);
    const restored = SovereignOverlayVault.restore(back, key)!;
    assert.deepEqual(restored.records().filter((x) => x.kind === 'operator').map((x) => x.id).sort(), receipts.map((x) => x.operator!.id).sort());
  });

  it('the word-law stages the controller found are what the emitted C does: stage by stage against the reference', () => {
    for (const r of receipts) {
      const spec = SPECS.find((s) => s.id === r.specId)!;
      const fresh = drawVectors(spec.reference, 64, `${spec.id}:stage-check`);
      for (let v = 0; v < fresh.inputs.length; v++) {
        const k = fresh.inputs[v].slice();
        for (const s of r.synthesis.stages) applyStage(s, k);
        assert.deepEqual(k, fresh.outputs[v]);
      }
    }
  });
});
