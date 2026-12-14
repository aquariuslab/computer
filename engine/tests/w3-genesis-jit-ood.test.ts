// Wave 3 Win #2: T4 W^X JIT + 4 New Lossless-Settling Stage Families + Adaptive BranchingController + OOD Differential Suite
//
// Measures BEFORE (basal12 / naive enumeration) vs AFTER (all16 + adaptive N2/N5 policy + T4 W^X JIT)
// across 6 brand-new unseen OOD specifications outside the original 12 stage families:
//   1. gf32-crc32c-field-mul     (Carryless GF(2^32) multiply-reduce mod Castagnoli x^32 + 0x1edc6f41)
//   2. speck128-dual-round       (64-bit ARX Speck128/128 dual-lane round with round keys)
//   3. skilling-hilbert3d-slab   (3D Skilling Hilbert + 3D Morton bit-interleave bijection)
//   4. ntt-butterfly-sl2-65521   (Invertible Cooley-Tukey NTT butterfly mod 65521, stride 2)
//   5. ntt-butterfly-m31-radix2  (Invertible Cooley-Tukey NTT butterfly mod 2^31 - 1, stride 4)
//   6. compound-ood-lattice-mix  (4-stage compound combining all 4 new families end-to-end)
//
// Every accepted OOD specification clears:
//   specification -> synthesis (leakedBits == 0) -> native T4 W^X JIT screening (256/256)
//   -> strict cc -O3 -std=c11 -Wall -Wextra -Werror DSO oracle (256/256, 0 mismatches)
//   -> resident RV32 softspace + HWM1 frame + exact rewind -> incremental-seal vault graft + undo/redo
//   -> negative_control refusal on altered C11 / altered T4 stage / out-of-basis specs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createSovereignOverlay } from '../src/crystalMorphology.js';
import { unpackIdentityCrystal } from '../src/monadPathways.js';
import {
  ALL_STAGE_FAMILIES,
  BranchingController,
  DSO_FLAGS,
  EXTENDED_STAGE_FAMILIES,
  N3A_TRIT_VERIFIED,
  STAGE_FAMILIES,
  applyStage,
  createBranchingControllerAdapter,
  drawVectors,
  emitOperatorC,
  hilbert3dWord,
  operatorGenesis,
  reproduces,
  runOperatorResident,
  screenOperatorT4Jit,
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
const work = mkdtempSync(join(tmpdir(), 'aq-w3-genesis-jit-'));
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const prevT4Env = process.env.AQ_T4_JIT_BIN;

// Self-contained native T4 W^X JIT screener: if bin/t4_test has not been built yet on a fresh
// checkout, compile native/softspace_t4_jit.c under strict C11 directly into the temp workdir.
if (!process.env.AQ_T4_JIT_BIN && !existsSync(join(REPO_ROOT, 'bin/t4_test'))) {
  const builtT4 = join(work, 't4_test');
  const args = [
    '-O3', '-std=c11', '-Wall', '-Wextra', '-Werror',
    '-DSS_T4_JIT_TEST_MAIN',
    `-I${join(REPO_ROOT, 'include')}`,
    join(REPO_ROOT, 'native/softspace_t4_jit.c'),
    ...(process.platform === 'linux' ? ['-ldl'] : []),
    '-o', builtT4,
  ];
  execFileSync(process.env.CC ?? 'cc', args, { stdio: 'pipe' });
  process.env.AQ_T4_JIT_BIN = builtT4;
}

after(() => {
  if (prevT4Env === undefined) delete process.env.AQ_T4_JIT_BIN;
  else process.env.AQ_T4_JIT_BIN = prevT4Env;
  rmSync(work, { recursive: true, force: true });
});

// ── Independent BigInt / mathematical oracle definitions (never reusing operatorGenesis internals) ──

const M64 = (1n << 64n) - 1n;
const q64 = (k: Slab, j: number): bigint => BigInt(k[2 * j] >>> 0) | (BigInt(k[2 * j + 1] >>> 0) << 32n);
const setq64 = (k: Slab, j: number, v: bigint): void => {
  k[2 * j] = Number(v & 0xffffffffn) >>> 0;
  k[2 * j + 1] = Number((v >> 32n) & 0xffffffffn) >>> 0;
};
const rotr64 = (x: bigint, r: bigint): bigint => ((x >> r) | (x << (64n - r))) & M64;
const rotl64 = (x: bigint, r: bigint): bigint => ((x << r) | (x >> (64n - r))) & M64;
const chain = (...fs: ((k: Slab) => Slab)[]) => (k: Slab): Slab => fs.reduce((s, f) => f(s), k);

// Independent GF(2^32) polynomial multiply modulo P = x^32 + poly via pure BigInt shift-xor
function oracleGf32Mul(a: number, b: number, poly: bigint): number {
  let prod = 0n;
  let aa = BigInt(a >>> 0);
  let bb = BigInt(b >>> 0);
  while (bb !== 0n) {
    if (bb & 1n) prod ^= aa;
    aa <<= 1n;
    bb >>= 1n;
  }
  const fullMod = (1n << 32n) | poly;
  for (let bit = 63; bit >= 32; bit--) {
    if ((prod >> BigInt(bit)) & 1n) prod ^= fullMod << BigInt(bit - 32);
  }
  return Number(prod & 0xffffffffn) >>> 0;
}

// 1. Carryless GF(2^32) multiply-reduce modulo primitive polynomial x^32 + x^22 + x^2 + x + 1 (0x00400007)
const GF32_PRIM_POLY = 0x00400007n;
const GF32_MULTS = [0x00000003, 0x0000001b, 0x01010101, 0x07050301, 0x11223345, 0x5a5a5a5b, 0x80000005, 0xdeadbeef];
const gf32Ref = (k: Slab): Slab => {
  for (let i = 0; i < 8; i++) k[i] = oracleGf32Mul(k[i], GF32_MULTS[i], GF32_PRIM_POLY);
  return k;
};
const SPEC_GF32_FIELD: OperatorSpecification = {
  id: 'gf32-clmul-field-mul',
  title: 'GF(2^32) carryless multiply-reduce modulo x^32 + x^22 + x^2 + x + 1',
  domain: 'finite-field-clmul',
  statement: 'Multiply each of the eight 32-bit words as a polynomial over GF(2) by an independent nonzero field element modulo primitive polynomial x^32 + x^22 + x^2 + x + 1 (0x00400007).',
  reference: gf32Ref,
};

// 2. Dual-lane 64-bit ARX Speck128/128 round with distinct 64-bit round keys
const SPECK128_K0 = 0x0f0e0d0c07060504n;
const SPECK128_K1 = 0x1f1e1d1c17161514n;
const speck128Ref = (k: Slab): Slab => {
  const keys = [SPECK128_K0, SPECK128_K1];
  for (let b = 0; b < 2; b++) {
    let x = q64(k, 2 * b);
    let y = q64(k, 2 * b + 1);
    x = ((rotr64(x, 8n) + y) & M64) ^ keys[b];
    y = rotl64(y, 3n) ^ x;
    setq64(k, 2 * b, x);
    setq64(k, 2 * b + 1, y);
  }
  return k;
};
const SPEC_SPECK128: OperatorSpecification = {
  id: 'speck128-dual-round',
  title: 'Speck128/128 dual-lane 64-bit ARX round',
  domain: 'crypto-arx64',
  statement: 'Apply one 64-bit ARX Speck128 round independently to both 128-bit lanes (q0,q1) and (q2,q3): x = ((x >>> 8) + y) xor key_b; y = (y <<< 3) xor x.',
  reference: speck128Ref,
};

// 3. Independent 3D Skilling Hilbert + 3D Morton bit-interleave reference (does not reuse operatorGenesis internals)
function independentMorton3dEncode(x: number, y: number, z: number): number {
  let out = 0;
  for (let b = 0; b < 10; b++) {
    out |= ((x >>> b) & 1) << (3 * b);
    out |= ((y >>> b) & 1) << (3 * b + 1);
    out |= ((z >>> b) & 1) << (3 * b + 2);
  }
  return out >>> 0;
}
function independentSkilling3dEncode(x0: number, y0: number, z0: number): number {
  const c = [x0 & 0x3ff, y0 & 0x3ff, z0 & 0x3ff];
  for (let q = 512; q > 1; q >>>= 1) {
    const p = q - 1;
    for (let i = 0; i < 3; i++) {
      if (c[i] & q) {
        c[0] ^= p;
      } else {
        const t = (c[0] ^ c[i]) & p;
        c[0] ^= t;
        c[i] ^= t;
      }
    }
  }
  c[1] ^= c[0];
  c[2] ^= c[1];
  let t = 0;
  for (let q = 512; q > 1; q >>>= 1) {
    if (c[2] & q) t ^= q - 1;
  }
  c[0] ^= t; c[1] ^= t; c[2] ^= t;
  let idx = 0;
  for (let b = 9; b >= 0; b--) {
    idx = ((idx << 3) | (((c[0] >>> b) & 1) << 2) | (((c[1] >>> b) & 1) << 1) | ((c[2] >>> b) & 1)) >>> 0;
  }
  return idx >>> 0;
}
const hilbertMortonRef = (k: Slab): Slab => {
  for (let i = 0; i < 4; i++) {
    const w = k[i] >>> 0;
    const tag = w & 0xc0000000;
    k[i] = (tag | independentSkilling3dEncode(w & 0x3ff, (w >>> 10) & 0x3ff, (w >>> 20) & 0x3ff)) >>> 0;
  }
  for (let i = 4; i < 8; i++) {
    const w = k[i] >>> 0;
    const tag = w & 0xc0000000;
    k[i] = (tag | independentMorton3dEncode(w & 0x3ff, (w >>> 10) & 0x3ff, (w >>> 20) & 0x3ff)) >>> 0;
  }
  return k;
};
const SPEC_HILBERT3D: OperatorSpecification = {
  id: 'skilling-hilbert3d-slab',
  title: '3D Skilling Hilbert and Morton bit-interleave coordinate mapping',
  domain: 'spatial-sfc3d',
  statement: 'Bijective 3D voxel coordinate transform across all eight words preserving top 2 stratum bits: Skilling 3D Hilbert encode on k[0..3] and 3D Morton bit-interleave encode on k[4..7].',
  reference: hilbertMortonRef,
};

// 4. Invertible Cooley-Tukey NTT butterfly mod 65521 (stride 2, preserving high 16-bit lane tags)
const NTT65521_TW = [17, 257, 4099, 32749];
const ntt65521Ref = (k: Slab): Slab => {
  const pairs: readonly [number, number][] = [[0, 2], [1, 3], [4, 6], [5, 7]];
  for (let j = 0; j < 4; j++) {
    const [ia, ib] = pairs[j];
    const wa = k[ia] >>> 0, wb = k[ib] >>> 0;
    const a = wa & 0xffff, b = wb & 0xffff;
    if (a < 65521 && b < 65521) {
      const t = Number((BigInt(b) * BigInt(NTT65521_TW[j])) % 65521n);
      const u = (a + t) % 65521;
      const v = (a + 65521 - t) % 65521;
      k[ia] = ((wa & 0xffff0000) | u) >>> 0;
      k[ib] = ((wb & 0xffff0000) | v) >>> 0;
    }
  }
  return k;
};
const SPEC_NTT_65521: OperatorSpecification = {
  id: 'ntt-butterfly-sl2-65521',
  title: 'Cooley-Tukey radix-2 NTT butterfly modulo 65521',
  domain: 'modular-ntt',
  statement: 'Invertible radix-2 NTT butterfly modulo P = 65521 across stride-2 pairs (0,2),(1,3),(4,6),(5,7) with twiddles [17, 257, 4099, 32749], preserving upper 16-bit lane tags.',
  reference: ntt65521Ref,
};

// 5. Invertible Cooley-Tukey NTT butterfly mod Mersenne-31 (2^31 - 1, stride 4)
const M31 = 0x7fffffffn;
const NTT_M31_TW = [1234567, 7654321, 9999991, 314159265];
const nttM31Ref = (k: Slab): Slab => {
  const pairs: readonly [number, number][] = [[0, 4], [1, 5], [2, 6], [3, 7]];
  for (let j = 0; j < 4; j++) {
    const [ia, ib] = pairs[j];
    const wa = k[ia] >>> 0, wb = k[ib] >>> 0;
    const a = BigInt(wa & 0x7fffffff), b = BigInt(wb & 0x7fffffff);
    if (a < M31 && b < M31) {
      const t = (b * BigInt(NTT_M31_TW[j])) % M31;
      const u = Number((a + t) % M31);
      const v = Number((a + M31 - t) % M31);
      k[ia] = ((wa & 0x80000000) | u) >>> 0;
      k[ib] = ((wb & 0x80000000) | v) >>> 0;
    }
  }
  return k;
};
const SPEC_NTT_M31: OperatorSpecification = {
  id: 'ntt-butterfly-m31-radix2',
  title: 'Cooley-Tukey radix-2 NTT butterfly modulo 2^31 - 1',
  domain: 'modular-ntt',
  statement: 'Invertible radix-2 NTT butterfly modulo Mersenne prime 2^31 - 1 across stride-4 pairs (0,4),(1,5),(2,6),(3,7), preserving bit-31 sign/tag.',
  reference: nttM31Ref,
};

// 6. Brand-new 4-stage compound OOD specification uniting all 4 new stage families
const SPEC_COMPOUND_OOD: OperatorSpecification = {
  id: 'compound-ood-lattice-mix',
  title: 'Four-stage GF32 + Speck128 + Skilling Hilbert3D + NTT-65521 lattice cipher',
  domain: 'compound-lattice',
  statement: 'Compose GF(2^32) carryless multiply-reduce, dual-lane Speck128 64-bit ARX, 3D Skilling Hilbert/Morton bijection, and radix-2 NTT butterfly mod 65521.',
  reference: chain(gf32Ref, speck128Ref, hilbertMortonRef, ntt65521Ref),
  stages: [
    { name: 'gf32-clmul', statement: 'GF(2^32) multiply-reduce mod 0x00400007', reference: gf32Ref },
    { name: 'speck128-arx', statement: 'Dual-lane Speck128 64-bit ARX round', reference: speck128Ref },
    { name: 'hilbert3d-sfc', statement: '3D Skilling Hilbert + Morton bijection', reference: hilbertMortonRef },
    { name: 'ntt-65521', statement: 'Radix-2 NTT butterfly mod 65521', reference: ntt65521Ref },
  ],
};

// Existing-style compound spec for adaptive vs naive unfolded-pocket comparison
const SPECK32_KEYS = [0x03020100, 0x0b0a0908, 0x13121110, 0x1b1a1918];
const rotl32 = (x: number, r: number): number => ((x << r) | (x >>> (32 - r))) >>> 0;
const rotr32 = (x: number, r: number): number => ((x >>> r) | (x << (32 - r))) >>> 0;
const SPEC_BENCH_COMPOUND: OperatorSpecification = {
  id: 'bench-speck64-compound',
  title: 'Speck64 5-stage compound for adaptive vs naive controller comparison',
  domain: 'crypto-arx',
  statement: '5-stage Speck64 round across four lanes.',
  reference: chain(
    (k) => { for (let j = 0; j < 4; j++) k[2 * j + 1] = rotr32(k[2 * j + 1], 8); return k; },
    (k) => { for (let j = 0; j < 4; j++) k[2 * j + 1] = (k[2 * j + 1] + k[2 * j]) >>> 0; return k; },
    (k) => { for (let j = 0; j < 4; j++) k[2 * j + 1] = (k[2 * j + 1] ^ SPECK32_KEYS[j]) >>> 0; return k; },
    (k) => { for (let j = 0; j < 4; j++) k[2 * j] = rotl32(k[2 * j], 3); return k; },
    (k) => { for (let j = 0; j < 4; j++) k[2 * j] = (k[2 * j] ^ k[2 * j + 1]) >>> 0; return k; },
  ),
  stages: [
    { name: 'rx', statement: 'x >>>= 8', reference: (k) => { for (let j = 0; j < 4; j++) k[2 * j + 1] = rotr32(k[2 * j + 1], 8); return k; } },
    { name: 'add', statement: 'x += y', reference: (k) => { for (let j = 0; j < 4; j++) k[2 * j + 1] = (k[2 * j + 1] + k[2 * j]) >>> 0; return k; } },
    { name: 'key', statement: 'x ^= k', reference: (k) => { for (let j = 0; j < 4; j++) k[2 * j + 1] = (k[2 * j + 1] ^ SPECK32_KEYS[j]) >>> 0; return k; } },
    { name: 'ry', statement: 'y <<<= 3', reference: (k) => { for (let j = 0; j < 4; j++) k[2 * j] = rotl32(k[2 * j], 3); return k; } },
    { name: 'xor', statement: 'y ^= x', reference: (k) => { for (let j = 0; j < 4; j++) k[2 * j] = (k[2 * j] ^ k[2 * j + 1]) >>> 0; return k; } },
  ],
};

const OOD_SPECS: readonly OperatorSpecification[] = [
  SPEC_GF32_FIELD,
  SPEC_SPECK128,
  SPEC_HILBERT3D,
  SPEC_NTT_65521,
  SPEC_NTT_M31,
  SPEC_COMPOUND_OOD,
];

const CATALOG = resolve(ENGINE, '../app/web/dwelling/founding-crystal.mcry');
const canonical = existsSync(CATALOG) ? unpackIdentityCrystal(new Uint8Array(readFileSync(CATALOG))) : null;

describe('Wave 3 Win #2: 16-family lossless-settling basis & exact mathematical bijectivity', () => {
  it('expands the 12 basal families to 16 exact families fitting 16x4 = 64 bits of N5Root', () => {
    assert.equal(STAGE_FAMILIES.length, 12);
    assert.equal(EXTENDED_STAGE_FAMILIES.length, 4);
    assert.equal(ALL_STAGE_FAMILIES.length, 16);
    assert.equal(new Set(ALL_STAGE_FAMILIES).size, 16);
    if (canonical?.crystal) {
      const ids = new Set(canonical.crystal.operators.map((o) => o.id));
      for (const spec of OOD_SPECS) {
        assert.equal(ids.has(`op_genesis_${spec.id.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`), false);
      }
      const text = canonical.crystal.operators.map((o) => `${o.id} ${o.name} ${o.lawSummary}`.toLowerCase());
      for (const kw of [/gf\(2\^32\)|\bclmul\b/, /\bspeck128\b/, /\bntt_butterfly_mod\b/]) {
        assert.deepEqual(text.filter((t) => kw.test(t)), []);
      }
    }
  });

  it('3D Skilling Hilbert and 3D Morton are exact bijections with L1 Manhattan distance == 1', () => {
    for (let h = 0; h < 1024; h++) {
      const tagged = (h | 0x80000000) >>> 0;
      const p0 = hilbert3dWord(tagged, 4);
      const rt = hilbert3dWord(p0, 3);
      assert.equal(rt, tagged, `Hilbert round-trip mismatch at h=${h}`);
      const p1 = hilbert3dWord(((h + 1) | 0x80000000) >>> 0, 4);
      const dx = Math.abs((p0 & 0x3ff) - (p1 & 0x3ff));
      const dy = Math.abs(((p0 >>> 10) & 0x3ff) - ((p1 >>> 10) & 0x3ff));
      const dz = Math.abs(((p0 >>> 20) & 0x3ff) - ((p1 >>> 20) & 0x3ff));
      assert.equal(dx + dy + dz, 1, `Hilbert adjacency L1 must be 1 at h=${h}`);

      const mEnc = hilbert3dWord(p0, 1);
      assert.equal(hilbert3dWord(mEnc, 2), p0, `Morton round-trip mismatch at h=${h}`);
    }
  });
});

describe('Wave 3 Win #2: BEFORE vs AFTER OOD movement & adaptive BranchingController reduction', () => {
  it('BEFORE (basal12) resolves 0/6 unseen OOD specs; AFTER (all16 + adaptive policy) resolves 6/6 with leakedBits == 0', () => {
    const beforeCtrl = new BranchingController();
    let beforeResolved = 0;
    for (const spec of OOD_SPECS) {
      const out = beforeCtrl.synthesize(spec, { basis: 'basal12', adaptivePolicy: false });
      if (out.resolved) beforeResolved++;
      assert.equal(out.ledger.leakedBits, 0);
    }
    assert.equal(beforeResolved, 0, 'BEFORE basal12 must resolve 0/6 unseen OOD specs');
    assert.equal(beforeCtrl.weightWord, 0n, 'BEFORE failed branches must unfold without leaking weights');

    const adapter = createBranchingControllerAdapter(new BranchingController(), { adaptivePolicy: true, basis: 'all16' });
    let afterResolved = 0;
    for (const spec of OOD_SPECS) {
      const out = adapter.synthesize(spec);
      assert.equal(out.resolved, true, `AFTER must resolve ${spec.id}: ${out.reason}`);
      assert.equal(out.ledger.leakedBits, 0);
      assert.ok(reproduces(out.stages, drawVectors(spec.reference, 256, `${spec.id}:ood-verify`)));
      afterResolved++;
    }
    assert.equal(afterResolved, OOD_SPECS.length);
    // All 4 extended family nibbles (bits 48..63) in the 64-bit N5 weightWord must be non-zero
    assert.notEqual(adapter.weightWord() >> 48n, 0n, 'extended family weights committed into top 16 bits of N5 root');
  });

  it('adaptive BranchingControllerAdapter measurably reduces unfolded pockets and wasted deepen/retries vs naive enumeration', () => {
    const workload = [...OOD_SPECS, SPEC_BENCH_COMPOUND];

    const naive = new BranchingController();
    let naiveUnfolded = 0;
    let naiveDeepens = 0;
    let naiveRetries = 0;
    for (const spec of workload) {
      const r = naive.synthesize(spec, { adaptivePolicy: false, basis: 'all16' });
      assert.equal(r.resolved, true, `naive failed ${spec.id}`);
      assert.equal(r.ledger.leakedBits, 0);
    }
    naiveUnfolded = naive.ledger.pockets.unfolded;
    naiveDeepens = naive.ledger.counts.deepen;
    naiveRetries = naive.ledger.counts.retry;

    const adaptive = createBranchingControllerAdapter(new BranchingController(), { adaptivePolicy: true, basis: 'all16' });
    for (const spec of workload) {
      const r = adaptive.synthesize(spec);
      assert.equal(r.resolved, true, `adaptive failed ${spec.id}`);
      assert.equal(r.ledger.leakedBits, 0);
    }
    const adaptiveUnfolded = adaptive.ledger().pockets.unfolded;
    const adaptiveDeepens = adaptive.ledger().counts.deepen;
    const adaptiveRetries = adaptive.ledger().counts.retry;

    assert.ok(
      adaptiveUnfolded < naiveUnfolded * 0.5,
      `expected >50% unfolded pocket reduction: adaptive=${adaptiveUnfolded} vs naive=${naiveUnfolded}`,
    );
    assert.ok(
      adaptiveRetries < naiveRetries * 0.5,
      `expected >50% retry reduction: adaptive=${adaptiveRetries} vs naive=${naiveRetries}`,
    );
    assert.ok(
      adaptiveDeepens < naiveDeepens,
      `expected fewer wasted deepens: adaptive=${adaptiveDeepens} vs naive=${naiveDeepens}`,
    );
    // Emit crisp telemetry line for verification logs
    console.log(
      `[w3-genesis-jit] adaptive_vs_naive: unfolded ${naiveUnfolded} -> ${adaptiveUnfolded} (-${(
        ((naiveUnfolded - adaptiveUnfolded) / naiveUnfolded) *
        100
      ).toFixed(1)}%), retries ${naiveRetries} -> ${adaptiveRetries}, deepens ${naiveDeepens} -> ${adaptiveDeepens}`,
    );
  });
});

describe('Wave 3 Win #2: end-to-end OOD synthesis -> T4 W^X JIT -> strict DSO -> RV32 HWM1 -> graft & negative controls', { timeout: 600_000 }, () => {
  const key = new Uint8Array(randomBytes(16));
  const vault = SovereignOverlayVault.create(key, 1 << 18);
  vault.applyOverlay(createSovereignOverlay('1122334455667788', '2026-12-14T00:00:00.000Z'));
  const controller = new BranchingController();
  const adapter = createBranchingControllerAdapter(controller, { adaptivePolicy: true, basis: 'all16' });
  const receipts: GenesisReceipt[] = [];

  for (const spec of OOD_SPECS) {
    it(`${spec.id}: end-to-end synthesis, T4 W^X JIT, strict C11 DSO (256/256), RV32 HWM1 rewind, and vault graft`, async () => {
      const liveBefore = vault.stats.live;
      const r = await operatorGenesis(spec, {
        controller,
        vault,
        workDir: join(work, `ood-${spec.id}`),
        nowIso: '2026-12-14T00:00:00.000Z',
        synthesisOptions: { adaptivePolicy: true, basis: 'all16' },
      });
      receipts.push(r);
      assert.equal(r.accepted, true, `refused at ${r.refusedAt}: ${r.synthesis.reason} ${r.t4Screen?.diagnostic ?? ''} ${r.dso?.diagnostic ?? ''} ${r.resident?.reason ?? ''}`);
      assert.equal(r.synthesis.ledger.leakedBits, 0);

      // Emitted C11 honors strict 32-bit word law (zero uint64_t / long long, only stdint.h)
      assert.doesNotMatch(r.source, /uint64_t|long long|#include <(?!stdint\.h)/);

      // Native T4 W^X JIT screening parity (256/256, 0 mismatches, exact digest)
      assert.ok(r.t4Screen && r.t4Screen.available, 'native bin/t4_test screener must be available');
      assert.equal(r.t4Screen.equivalent, true, r.t4Screen.diagnostic);
      assert.deepEqual([r.t4Screen.vectors, r.t4Screen.mismatches], [256, 0]);
      if (process.arch === 'x64') assert.equal(r.t4Screen.backend, 'x86_64');

      // Independent strict cc -O3 -std=c11 -Wall -Wextra -Werror DSO oracle (INV-003 promotion gate)
      assert.deepEqual([...DSO_FLAGS], ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror']);
      assert.ok(r.dso && r.dso.compiled && r.dso.equivalent, r.dso?.diagnostic);
      assert.deepEqual([r.dso.vectors, r.dso.mismatches], [256, 0]);
      assert.equal(r.dso.digest, r.dso.referenceDigest);
      assert.equal(r.t4Screen.digest, r.dso.digest, 'T4 W^X JIT digest must equal strict cc -O3 DSO digest');

      // Resident RV32 softspace execution under HWM1 frame + exact rewind
      if (haveClang) {
        assert.ok(r.resident && r.resident.available, 'riscv32 clang resident run');
        assert.equal(r.resident.equivalent, true, r.resident.reason);
        assert.equal(r.resident.frameVerified, true, 'HWM1 frame verified');
        assert.equal(r.resident.rewindExact, true, 'RV32 exact rewind');
      }

      // Incremental-seal vault graft + undo/redo exactness
      assert.ok(r.graft && r.graft.undoExact && r.graft.redoExact);
      assert.ok(r.graft.touchedCarriers < r.graft.vaultCarriers / 20);
      assert.equal(vault.stats.live, liveBefore + 2);
      assert.ok(vault.vault.verify(vault.epoch));

      // Verify TS applyStage == reference on 64 fresh vectors
      const fresh = drawVectors(spec.reference, 64, `${spec.id}:ts-stage-check`);
      for (let v = 0; v < fresh.inputs.length; v++) {
        const k = fresh.inputs[v].slice();
        for (const s of r.synthesis.stages) applyStage(s, k);
        assert.deepEqual(k, fresh.outputs[v]);
      }

      const ledgerReceipt = adapter.receipt(true, true);
      assert.equal(ledgerReceipt.n3aTrit, N3A_TRIT_VERIFIED);
      assert.equal(ledgerReceipt.leakedBits, 0);
    });
  }

  it('negative_control: altered T4 stage, altered C11 DSO, altered RV32, and out-of-basis spec are all refused cleanly', async () => {
    const liveBefore = vault.stats.live;
    const wBefore = controller.weightWord;

    // 1. Altered T4 stage (flip 1 bit of GF32 reduction poly) -> refused by native T4 W^X JIT
    const gf = adapter.synthesize(SPEC_GF32_FIELD);
    assert.equal(gf.resolved, true);
    const alteredStages = gf.stages.map((s) => ({ family: s.family, params: [...s.params] }));
    alteredStages[0].params[0] ^= 0x02;
    const vecs = drawVectors(SPEC_GF32_FIELD.reference, 256, 't4-neg-ctrl');
    const t4Neg = screenOperatorT4Jit(alteredStages, vecs);
    assert.equal(t4Neg.available, true);
    assert.equal(t4Neg.equivalent, false);
    assert.ok(t4Neg.mismatches > 100, `expected >100 T4 mismatches on altered GF32 poly, got ${t4Neg.mismatches}`);
    assert.notEqual(t4Neg.digest, t4Neg.referenceDigest);

    // 2. Altered C11 DSO (change Speck128 rotation 8 -> 9) -> compiles cleanly, refused by DSO & RV32
    const sp = adapter.synthesize(SPEC_SPECK128);
    const { source, symbol } = emitOperatorC(SPEC_SPECK128, sp.stages);
    const alteredC = source.replace('>> 8) | (xhi << 24)', '>> 9) | (xhi << 23)');
    assert.notEqual(alteredC, source);
    const spVecs = drawVectors(SPEC_SPECK128.reference, 256, 'dso-neg-ctrl');
    const dsoNeg = verifyOperatorDso(alteredC, symbol, spVecs, join(work, 'neg-dso'));
    assert.equal(dsoNeg.compiled, true);
    assert.equal(dsoNeg.equivalent, false);
    assert.ok(dsoNeg.mismatches > 200);
    assert.notEqual(dsoNeg.digest, vectorDigest(spVecs.outputs));

    if (haveClang) {
      const rvNeg = await runOperatorResident(alteredC, symbol, {
        inputs: spVecs.inputs.slice(0, 16),
        outputs: spVecs.outputs.slice(0, 16),
      });
      assert.equal(rvNeg.available, true);
      assert.equal(rvNeg.equivalent, false);
    }

    // 3. Out-of-basis non-bijective spec -> refused at synthesis, 0 leaked bits, weights unchanged, vault untouched
    const wAfterAccepts = controller.weightWord;
    assert.ok(wAfterAccepts >= wBefore);
    const nonBijective: OperatorSpecification = {
      id: 'non-bijective-square-mix',
      title: 'Non-bijective squaring mix',
      domain: 'negative-control',
      statement: 'Non-invertible per-word x -> (x * x) xor (x >>> 7).',
      reference: (k) => {
        for (let i = 0; i < 8; i++) k[i] = ((Math.imul(k[i], k[i]) >>> 0) ^ (k[i] >>> 7)) >>> 0;
        return k;
      },
    };
    const refused = await operatorGenesis(nonBijective, {
      controller,
      vault,
      workDir: join(work, 'neg-synth'),
      synthesisOptions: { adaptivePolicy: true, basis: 'all16' },
    });
    assert.equal(refused.accepted, false);
    assert.equal(refused.refusedAt, 'synthesis');
    assert.equal(refused.synthesis.ledger.leakedBits, 0);
    assert.equal(controller.weightWord, wAfterAccepts, 'failed synthesis must leave N5 weights bit-identical');
    assert.equal(vault.stats.live, liveBefore, 'refused operators must not touch the sovereign vault');
  });

  it('paired T4 W^X JIT compile+eval is dramatically faster than cc -O3 DSO spawn on OOD operators', () => {
    const sp = receipts.find((r) => r.specId === SPEC_COMPOUND_OOD.id)!;
    assert.ok(sp && sp.accepted);
    const vecs = drawVectors(SPEC_COMPOUND_OOD.reference, 256, 'paired-speed');

    const t0 = performance.now();
    const dso = verifyOperatorDso(sp.source, sp.symbol, vecs, join(work, 'paired-cc'));
    const ccTotalMs = performance.now() - t0;
    assert.equal(dso.equivalent, true);

    const t4Wall0 = performance.now();
    const t4 = screenOperatorT4Jit(sp.synthesis.stages, vecs);
    const t4WallMs = performance.now() - t4Wall0;
    assert.equal(t4.available, true);
    assert.equal(t4.equivalent, true);
    assert.equal(t4.digest, dso.digest);

    const t4InProcessMs = (t4.compileUs + t4.evalUs) / 1000;
    const inProcessSpeedup = ccTotalMs / Math.max(t4InProcessMs, 1e-6);
    const wallSpeedup = ccTotalMs / Math.max(t4WallMs, 1e-6);
    assert.ok(inProcessSpeedup > 100, `expected T4 W^X JIT in-process > 100x faster than cc -O3 DSO, got ${inProcessSpeedup.toFixed(1)}x`);
    assert.ok(wallSpeedup > 1.5, `expected T4 W^X JIT wall > 1.5x faster than cc -O3 DSO, got ${wallSpeedup.toFixed(1)}x`);
    console.log(
      `[w3-genesis-jit] paired_compound_ood: T4_inproc=${(t4.compileUs + t4.evalUs).toFixed(2)}us (compile=${t4.compileUs.toFixed(2)}us, eval=${t4.evalUs.toFixed(2)}us, ${inProcessSpeedup.toFixed(1)}x) | T4_wall=${t4WallMs.toFixed(2)}ms (${wallSpeedup.toFixed(1)}x) vs cc_DSO=${ccTotalMs.toFixed(2)}ms`,
    );
  });
});
