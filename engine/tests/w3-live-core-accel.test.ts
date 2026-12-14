// w3-live-core-accel.test.ts — Differential parity, 100% single-bit altered negative controls,
// and paired interleaved benchmarks (Wilcoxon signed-rank + Holm-Bonferroni) for:
//   1. Freestanding 0-import `softspace_core.wasm` wired into `SovereignOverlayVault` (512 KiB slabs)
//      with transparent split-u32 JS fallback when unavailable or above WASM slab caps.
//   2. Compact Particle16-aligned `'SSMV'` binary framing and `N2` sparse XOR delta records in
//      `monadPathways.ts` and `crystalMorphology.ts`, with 100% backward-compatible JSON readback.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import {
  composeSovereignIdentity,
  createSovereignOverlay,
  decodeSovereignOverlayBinary,
  decodeSovereignOverlayEnvelope,
  encodeSovereignOverlayBinary,
  ensurePersonalCrystalState,
  extractSovereignOverlay,
  overlayRecordDigest,
  packScreenCoordinate,
  stableStringify,
  unpackScreenCoordinate,
  type CrystallizedOperator,
  type ScreenWorldSnapshot,
} from '../src/crystalMorphology.js';
import {
  SSMV_KIND_MONAD_IDENTITY,
  SSMV_KIND_SOVEREIGN_OVERLAY,
  applySsmvN2Delta,
  computeIdentityVaultSeal,
  createFoundingMonadIdentity,
  decodeMonadIdentityBinary,
  decodeMonadIdentityEnvelope,
  encodeMonadIdentityBinary,
  encodeSsmvN2Delta,
  isSsmvEnvelope,
  packIdentityCrystal,
  selfTrainPathwayN5,
  unpackIdentityCrystal,
  verifySsmvFrame,
  type MonadIdentity,
} from '../src/monadPathways.js';
import { SS_CORE_IO_CAP } from '../src/softspaceCoreWasm.js';
import {
  OverlayVaultFull,
  SovereignOverlayVault,
  getOverlayCoreWasm,
  initOverlayCoreWasm,
} from '../src/sovereignOverlayVault.js';

const ENC = new TextEncoder();
const DEC = new TextDecoder('utf-8', { fatal: true });

function makeOperator(index: number): CrystallizedOperator {
  const id = `op-softspace-w3-${String(index).padStart(3, '0')}`;
  const law = `reversible lattice operator ${index} preserving symplectic invariant`;
  return {
    id,
    name: `operator ${index}`,
    domain: index % 2 === 0 ? 'numerics' : 'optics',
    sourceLanguage: 'c11',
    u32Spectrum: Array.from({ length: 32 }, (_, k) => Number((((index * 17 + k * 13) % 97) / 97).toFixed(4))),
    symbolsCount: 4 + (index % 5),
    reversibleRatio: 1,
    lawSummary: law,
    verifiedInN5: true,
    siliconVerified: true,
    siliconLanguage: 'c11',
    execVerified: true,
    hilbertKey: ((index * 2654435761) >>> 0),
    stratum: index % 5,
    invariants: ['lossless_settling', 'zero_residual'],
    aqssSealHex: overlayRecordDigest(`${id}|${law}`),
  };
}

function buildTestIdentity(operatorCount: number): MonadIdentity {
  let id = ensurePersonalCrystalState(
    createFoundingMonadIdentity('softspace-w3-identity'),
    '0123456789abcdef',
  );
  const ops = Array.from({ length: operatorCount }, (_, i) => makeOperator(i));
  id = {
    ...id,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    epoch: 42,
    savedModules: [
      {
        moduleId: 'mod-reversible-01',
        sourceLanguage: 'c11',
        kbFootprint: 1.25,
        symbolsCount: 6,
        sealHex: 'aabbccdd11223344',
        updatedAt: '2026-12-14T00:00:00.000Z',
        irJson: JSON.stringify({ moduleId: 'mod-reversible-01', ops: [1, 2, 3] }),
      },
    ],
    crystal: {
      ...id.crystal!,
      monolayers: 11,
      operators: ops,
      zipperMorphisms: [
        {
          id: 'zip-w3-01',
          domain: 'numerics',
          title: 'symplectic decomposition',
          splitRule: 'split boundary and interior channels',
          subGoals: ['preserve phase volume', 'maintain exact inverse'],
          plugInvariant: 'plug(C, T) == T',
          depth: 3,
          sealHex: '0123456789abcdef',
        },
      ],
      twinningPlanes: [
        {
          id: 'twin-numerics-optics-1',
          facetA: ops[0]?.id ?? 'op-a',
          facetB: ops[1]?.id ?? 'op-b',
          domainA: 'numerics',
          domainB: 'optics',
          resonanceCosine: 0.875,
          sharedInvariant: 'unitary energy conservation',
          transferLaw: 'biharmonic phase bridge',
        },
      ],
      critics: [
        {
          id: 'critic-numerics',
          domain: 'numerics',
          targetBytes8: [120, 148, 224, 160, 48, 96, 132, 110],
          weights8: [0.2, 0.16, 0.16, 0.1, 0.08, 0.08, 0.12, 0.1],
          calibrationGain: 0.94,
          lutDigestHex: 'deadbeef',
        },
      ],
      opticalEvolution: {
        policyWordHex: '0011223344556677',
        coherenceGain: 1.04,
        dispersionStrength: 0.021,
        surfaceRoughness: 0.025,
        causticSharpness: 1.12,
        opticalFitness: 0.91,
      },
      expressiveEvolution: {
        voiceWordHex: '8899aabbccddeeff',
        cadenceClarity: 0.88,
        structuralPrecision: 0.92,
        expressiveDepth: 0.85,
        expressiveFitness: 0.9,
        synthesizedMotifs: ['harmonic lattice', 'zero residual'],
      },
      triAxis: {
        softerspacesExplored: '1073741824',
        nestedGenerations: 4,
        capabilityFitness: 0.93,
        expressiveFitness: 0.9,
        opticalFitness: 0.91,
        paretoCommits: 12,
        unfoldedZeroResidual: 256,
      },
      foundingImageDigest: 'f'.repeat(128),
      criticWords: { 'critic-numerics': '123456789abcdef0', 'critic-optics': 'fedcba9876543210' },
    },
  };
  const { vaultSealHex: _drop, ...rest } = id;
  return { ...rest, vaultSealHex: computeIdentityVaultSeal(rest) };
}

const SAMPLE_WORLD: ScreenWorldSnapshot = {
  fieldKind: 'stillness',
  law: 'fluid',
  shell: 'tumbler',
  shellVisible: true,
  renderTopology: 'vessel',
  opticalQuality: '4k',
  yaw: 0.3125,
  pitch: 0.25,
  zoom: 1.125,
  angle: 0.125,
  liftY: 0.0,
  simTime: 2.5,
  latEpoch: 7,
  symmetry: 8,
  curl: 0.45,
  palette: [
    [0.72, 0.91, 1.0],
    [0.95, 0.99, 1.0],
    [0.41, 0.69, 0.93],
  ],
};

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >>> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Exact one-sided Wilcoxon signed-rank test (H1: baseline > candidate, i.e. diff = baseline - candidate > 0).
 * Enumerates all 2^n sign assignments for n <= 20 so p-values are exact (zero asymptotic approximation error).
 */
function wilcoxonSignedRankExactOneSided(
  baseline: readonly number[],
  candidate: readonly number[],
): { n: number; wPlus: number; pValue: number } {
  assert.equal(baseline.length, candidate.length);
  const diffs: number[] = [];
  for (let i = 0; i < baseline.length; i++) {
    const d = baseline[i] - candidate[i];
    if (d !== 0) diffs.push(d);
  }
  const n = diffs.length;
  if (n === 0) return { n: 0, wPlus: 0, pValue: 1 };
  const indexed = diffs.map((d, idx) => ({ d, abs: Math.abs(d), idx })).sort((a, b) => a.abs - b.abs);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && indexed[j + 1].abs === indexed[i].abs) j++;
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) ranks[k] = avgRank;
    i = j + 1;
  }
  let wPlus = 0;
  for (let k = 0; k < n; k++) if (indexed[k].d > 0) wPlus += ranks[k];

  // Exact enumeration over 2^n sign assignments (n <= 20).
  const total = 1 << n;
  let geCount = 0;
  for (let mask = 0; mask < total; mask++) {
    let w = 0;
    for (let k = 0; k < n; k++) {
      if ((mask & (1 << k)) !== 0) w += ranks[k];
    }
    if (w >= wPlus - 1e-12) geCount++;
  }
  return { n, wPlus, pValue: geCount / total };
}

/** Holm-Bonferroni step-down family-wise error rate adjustment. */
function holmBonferroni(pValues: readonly number[]): number[] {
  const m = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);
  let runningMax = 0;
  for (let k = 0; k < m; k++) {
    const raw = Math.min(1, order[k].p * (m - k));
    runningMax = Math.max(runningMax, raw);
    adjusted[order[k].i] = runningMax;
  }
  return adjusted;
}

describe('Wave 3 Win #1: live softspace_core.wasm acceleration & binary SSMV/N2 envelopes', { timeout: 120_000 }, () => {
  it('1. differential parity: WASM-accelerated vs JS SovereignOverlayVault across create, put, get, remove, undo, redo, compact, restore, verify & cap fallback', async () => {
    const core = await initOverlayCoreWasm();
    assert.equal(core.backend, 'wasm', 'freestanding softspace_core.wasm must load');
    assert.equal(core.importCount, 0, 'softspace_core.wasm must have 0 imports');
    assert.equal(getOverlayCoreWasm()?.backend, 'wasm');

    const key = new Uint8Array(randomBytes(16));
    const cap = 1 << 19; // 512 KiB slab (74,899 carriers)

    const vW = SovereignOverlayVault.create(key, cap);
    const vJ = SovereignOverlayVault.create(key, cap, { forceJsFallback: true });
    assert.equal(vW.accelBackend, 'wasm');
    assert.equal(vJ.accelBackend, 'js-fallback');

    const assertVaultParity = (a: SovereignOverlayVault, b: SovereignOverlayVault, stage: string): void => {
      assert.equal(a.epoch, b.epoch, `${stage}: epoch`);
      assert.deepEqual(a.stats, b.stats, `${stage}: stats`);
      assert.deepEqual(a.vault.sum, b.vault.sum, `${stage}: sum`);
      assert.deepEqual(a.vault.header, b.vault.header, `${stage}: header`);
      assert.deepEqual(a.vault.particles, b.vault.particles, `${stage}: particles`);
      assert.equal(a.verify(), true, `${stage}: wasm verify`);
      assert.equal(b.verify(), true, `${stage}: js verify`);
    };

    assertVaultParity(vW, vJ, 'create-512kib');

    // Apply overlay records + update + unchanged no-op
    const base = buildTestIdentity(4);
    const start = composeSovereignIdentity(base, createSovereignOverlay('aabbccddeeff0011', '2026-12-14T12:00:00.000Z')).identity;
    const trained = selfTrainPathwayN5(start, 'crystalline standing wave torus', '', 'self_train', undefined, 24).identity;
    const overlay = extractSovereignOverlay(trained, base);

    const txsW = vW.applyOverlay(overlay);
    const txsJ = vJ.applyOverlay(overlay);
    assert.equal(txsW.length, txsJ.length);
    assertVaultParity(vW, vJ, 'applyOverlay');
    assert.equal(stableStringify(vW.readOverlay()), stableStringify(vJ.readOverlay()));
    assert.equal(vW.applyOverlay(overlay).length, 0, 'unchanged overlay is no-op');

    // Put new record, replace existing record, undo & redo
    const rec1 = stableStringify({ revises: null, value: makeOperator(101) });
    const rec2 = stableStringify({ revises: null, value: makeOperator(102) });
    const put1W = vW.put('operator', 'op-live-1', rec1)!;
    const put1J = vJ.put('operator', 'op-live-1', rec1)!;
    assert.deepEqual(put1W.carrierIndices, put1J.carrierIndices);
    assert.equal(vW.get('operator', 'op-live-1'), rec1);
    assert.equal(vW.put('operator', 'op-live-1', rec1), null, 'duplicate put no-op');
    assertVaultParity(vW, vJ, 'put-insert');

    const put2W = vW.put('operator', 'op-live-1', rec2)!;
    const put2J = vJ.put('operator', 'op-live-1', rec2)!;
    assert.equal(put2W.patches.length, 3, 'retire + append + header = 3 patches');
    assert.deepEqual(put2W.carrierIndices, put2J.carrierIndices);
    assertVaultParity(vW, vJ, 'put-replace');

    // Undo multi-patch update + verify exact restoration
    assert.equal(vW.undo(put2W), true);
    assert.equal(vJ.undo(put2J), true);
    assert.equal(vW.get('operator', 'op-live-1'), rec1);
    assertVaultParity(vW, vJ, 'undo-replace');

    // Redo multi-patch update
    assert.equal(vW.redo(put2W), true);
    assert.equal(vJ.redo(put2J), true);
    assert.equal(vW.get('operator', 'op-live-1'), rec2);
    assertVaultParity(vW, vJ, 'redo-replace');

    // Remove + undo remove + redo remove
    const remW = vW.remove('operator', 'op-live-1')!;
    const remJ = vJ.remove('operator', 'op-live-1')!;
    assert.equal(vW.get('operator', 'op-live-1'), null);
    assert.equal(vW.remove('operator', 'op-live-1'), null);
    assertVaultParity(vW, vJ, 'remove');

    assert.equal(vW.undo(remW), true);
    assert.equal(vJ.undo(remJ), true);
    assert.equal(vW.get('operator', 'op-live-1'), rec2);
    assertVaultParity(vW, vJ, 'undo-remove');

    assert.equal(vW.redo(remW), true);
    assert.equal(vJ.redo(remJ), true);
    assertVaultParity(vW, vJ, 'redo-remove');

    // Cross-restore: WASM restores JS image, JS restores WASM image
    const crossW = SovereignOverlayVault.restore(vJ.vault.sealedImage(), key)!;
    const crossJ = SovereignOverlayVault.restore(vW.vault.sealedImage(), key, { forceJsFallback: true })!;
    assert.equal(crossW.accelBackend, 'wasm');
    assert.equal(crossJ.accelBackend, 'js-fallback');
    assertVaultParity(crossW, crossJ, 'cross-restore');

    // Compact parity
    const compW = vW.compact(key, 1024);
    const compJ = vJ.compact(key, 1024);
    assert.equal(compW.accelBackend, 'wasm');
    assert.equal(compJ.accelBackend, 'js-fallback');
    assertVaultParity(compW, compJ, 'compact');

    // OverlayVaultFull enforcement on small slab
    const tinyW = SovereignOverlayVault.create(key, 128);
    assert.equal(tinyW.accelBackend, 'wasm');
    assert.throws(() => tinyW.put('operator', 'op-huge', 'x'.repeat(256)), OverlayVaultFull);

    // Transparent JS fallback when capacity exceeds WASM ioCap (1 MiB)
    const overCap = SS_CORE_IO_CAP + 4096;
    const bigFallback = SovereignOverlayVault.create(key, overCap);
    assert.equal(bigFallback.accelBackend, 'js-fallback', 'payload > WASM ioCap falls back cleanly to split-u32 JS');
    assert.ok(bigFallback.put('operator', 'op-over', '{"ok":true}'));
    assert.equal(bigFallback.get('operator', 'op-over'), '{"ok":true}');
  });

  it('2. negative_control: 100% fail-closed altered rejection on WASM & JS SovereignOverlayVault', async () => {
    await initOverlayCoreWasm();
    const key = new Uint8Array(randomBytes(16));
    const vW = SovereignOverlayVault.create(key, 4096);
    assert.equal(vW.accelBackend, 'wasm');
    vW.put('operator', 'op-neg', '{"law":"reversible"}');
    const img = vW.vault.sealedImage();

    // 512/512 single-bit flips across the 64-byte header (16 u32 words)
    let hdrCaughtWasm = 0;
    let hdrCaughtJs = 0;
    for (let w = 0; w < 16; w++) {
      for (let bit = 0; bit < 32; bit++) {
        const badHdr = img.header.slice();
        badHdr[w] = (badHdr[w] ^ (1 << bit)) >>> 0;
        const badImg = { ...img, header: badHdr };
        if (SovereignOverlayVault.restore(badImg, key) === null) hdrCaughtWasm++;
        if (SovereignOverlayVault.restore(badImg, key, { forceJsFallback: true }) === null) hdrCaughtJs++;
      }
    }
    assert.equal(hdrCaughtWasm, 512, 'WASM must reject 512/512 altered header bits');
    assert.equal(hdrCaughtJs, 512, 'JS fallback must reject 512/512 altered header bits');

    // Carrier slab single-bit flips across first, middle, and last carriers (100% of bits in sampled carriers)
    const sampleCarriers = [0, 1, 7, Math.floor(vW.stats.carriers / 2), vW.stats.carriers - 1];
    let carrierBitsTested = 0;
    let carrierCaughtWasm = 0;
    let carrierCaughtJs = 0;
    for (const ci of sampleCarriers) {
      for (let wi = 0; wi < 4; wi++) {
        for (let bit = 0; bit < 32; bit++) {
          carrierBitsTested++;
          const badP = img.particles.slice();
          badP[ci * 4 + wi] = (badP[ci * 4 + wi] ^ (1 << bit)) >>> 0;
          const badImg = { ...img, particles: badP };
          if (SovereignOverlayVault.restore(badImg, key) === null) carrierCaughtWasm++;
          if (SovereignOverlayVault.restore(badImg, key, { forceJsFallback: true }) === null) carrierCaughtJs++;
        }
      }
    }
    assert.equal(carrierCaughtWasm, carrierBitsTested, `WASM must reject ${carrierBitsTested}/${carrierBitsTested} altered carrier bits`);
    assert.equal(carrierCaughtJs, carrierBitsTested, `JS must reject ${carrierBitsTested}/${carrierBitsTested} altered carrier bits`);

    // Wrong key, wrong epoch, wrong domain, and direct in-place mutation of vault.particles
    assert.equal(SovereignOverlayVault.restore(img, new Uint8Array(randomBytes(16))), null);
    assert.equal(SovereignOverlayVault.restore({ ...img, epoch: img.epoch + 1 }, key), null);
    assert.equal(SovereignOverlayVault.restore({ ...img, domain: img.domain ^ 1 }, key), null);

    vW.vault.particles[8] ^= 0x04;
    assert.equal(vW.verify(), false, 'in-place altered carrier rejected by WASM verify()');
    vW.vault.particles[8] ^= 0x04;
    assert.equal(vW.verify(), true, 'un-altered carrier passes verify() again');
  });

  it('3. differential parity: SSMV / Particle16 / N2 XOR delta envelopes vs legacy JSON in monadPathways & crystalMorphology', () => {
    const id = buildTestIdentity(24);
    // Include Unicode in a pathway name to verify UTF-8 fidelity alongside fast ASCII path.
    const unicodePathways = id.pathways.slice();
    unicodePathways[0] = { ...unicodePathways[0], name: 'a glass of water — λφ 晶' };
    const { vaultSealHex: _drop, ...restU } = { ...id, pathways: unicodePathways };
    const richId: MonadIdentity = { ...restU, vaultSealHex: computeIdentityVaultSeal(restU) };

    // 3a. Direct SSMV MonadIdentity envelope
    const binEnv = encodeMonadIdentityBinary(richId);
    const jsonBytes = ENC.encode(JSON.stringify(richId));
    assert.equal(isSsmvEnvelope(binEnv), true);
    assert.equal(binEnv.length % 16, 0, 'SSMV envelope is Particle16-aligned');
    assert.ok(verifySsmvFrame(binEnv, SSMV_KIND_MONAD_IDENTITY));
    assert.ok(binEnv.length < jsonBytes.length, `SSMV (${binEnv.length} B) should be smaller than JSON (${jsonBytes.length} B)`);
    assert.deepEqual(binEnv, encodeMonadIdentityBinary(richId), 'SSMV encoding is deterministic');

    const decBin = decodeMonadIdentityBinary(binEnv);
    assert.deepEqual(decBin, richId, 'SSMV MonadIdentity round-trip is bit-for-bit lossless');
    assert.deepEqual(decodeMonadIdentityEnvelope(binEnv), richId, 'auto-detect decodes binary SSMV');
    assert.deepEqual(decodeMonadIdentityEnvelope(jsonBytes), richId, 'auto-detect decodes legacy JSON');

    // 3b. Pass-H MCRY crystal: default binary SSMV vs legacy JSON readback parity
    const mcryBin = packIdentityCrystal(richId);
    const mcryJson = packIdentityCrystal(richId, { format: 'json' });
    assert.ok(mcryBin.length < mcryJson.length, `MCRY-SSMV (${mcryBin.length} B) < MCRY-JSON (${mcryJson.length} B)`);
    assert.deepEqual(unpackIdentityCrystal(mcryBin), richId);
    assert.deepEqual(unpackIdentityCrystal(mcryJson), richId, 'backward-compatible legacy JSON MCRY unpack');

    // 3c. Pass-H SCOO ScreenCoordinate: default binary SSMV vs legacy Base64 JSON readback parity
    const scooBin = packScreenCoordinate(richId, SAMPLE_WORLD);
    const scooJson = packScreenCoordinate(richId, SAMPLE_WORLD, undefined, { format: 'json' });
    assert.ok(scooBin.bytes.length < scooJson.bytes.length, `SCOO-SSMV (${scooBin.bytes.length} B) < SCOO-JSON (${scooJson.bytes.length} B)`);
    const uBin = unpackScreenCoordinate(scooBin.bytes)!;
    const uJson = unpackScreenCoordinate(scooJson.bytes)!;
    assert.ok(uBin && uJson);
    assert.equal(uBin.envelope.coordId, scooBin.coordId);
    assert.equal(uJson.envelope.coordId, scooJson.coordId);
    assert.deepEqual(uBin.envelope.habit, uJson.envelope.habit);
    assert.deepEqual(uBin.envelope.world, uJson.envelope.world);
    assert.deepEqual(uBin.envelope.textStyle, uJson.envelope.textStyle);
    assert.deepEqual(uBin.identity, richId);
    assert.deepEqual(uJson.identity, richId);

    // 3d. SovereignOverlay SSMV binary vs legacy JSON round-trip
    const base = buildTestIdentity(4);
    const overlay = extractSovereignOverlay(richId, base);
    const ovBin = encodeSovereignOverlayBinary(overlay);
    const ovJson = ENC.encode(stableStringify(overlay));
    assert.equal(ovBin.length % 16, 0, 'SovereignOverlay SSMV is Particle16-aligned');
    assert.ok(verifySsmvFrame(ovBin, SSMV_KIND_SOVEREIGN_OVERLAY));
    assert.equal(stableStringify(decodeSovereignOverlayBinary(ovBin)), stableStringify(overlay));
    assert.equal(stableStringify(decodeSovereignOverlayEnvelope(ovBin)), stableStringify(overlay));
    assert.equal(stableStringify(decodeSovereignOverlayEnvelope(ovJson)), stableStringify(overlay));

    // 3e. Particle16 N2 sparse XOR delta records (same-size involutory + growing update)
    const { vaultSealHex: _d2, ...mutBase } = {
      ...richId,
      epoch: richId.epoch + 1,
      crystal: { ...richId.crystal!, monolayers: richId.crystal!.monolayers + 1 },
    };
    const nextId: MonadIdentity = { ...mutBase, vaultSealHex: computeIdentityVaultSeal(mutBase) };
    const nextEnv = encodeMonadIdentityBinary(nextId);
    const delta = encodeSsmvN2Delta(binEnv, nextEnv, nextId.epoch);
    assert.ok(delta.length < nextEnv.length / 4, `N2 delta (${delta.length} B) << full envelope (${nextEnv.length} B)`);
    const rebuilt = applySsmvN2Delta(binEnv, delta);
    assert.ok(rebuilt);
    assert.equal(Buffer.compare(rebuilt, nextEnv), 0, 'N2 delta reconstructs nextEnv bit-for-bit');
    assert.deepEqual(decodeMonadIdentityBinary(rebuilt), nextId);

    // Growing update: append a new operator -> N2 delta handles size growth and shrinks back via reverse delta
    const { vaultSealHex: _d3, ...grownBase } = {
      ...nextId,
      epoch: nextId.epoch + 1,
      crystal: { ...nextId.crystal!, operators: [...nextId.crystal!.operators, makeOperator(999)] },
    };
    const grownId: MonadIdentity = { ...grownBase, vaultSealHex: computeIdentityVaultSeal(grownBase) };
    const grownEnv = encodeMonadIdentityBinary(grownId);
    const growDelta = encodeSsmvN2Delta(nextEnv, grownEnv, grownId.epoch);
    const rebuiltGrown = applySsmvN2Delta(nextEnv, growDelta);
    assert.ok(rebuiltGrown && Buffer.compare(rebuiltGrown, grownEnv) === 0);
    const shrinkDelta = encodeSsmvN2Delta(grownEnv, nextEnv, nextId.epoch);
    const rebuiltBack = applySsmvN2Delta(grownEnv, shrinkDelta);
    assert.ok(rebuiltBack && Buffer.compare(rebuiltBack, nextEnv) === 0, 'reverse N2 delta restores prior state bit-for-bit');
  });

  it('4. negative_control: 100% single-bit altered & truncated rejection on SSMV binary envelopes and N2 XOR deltas', () => {
    const id = buildTestIdentity(2);
    const baseEnv = encodeMonadIdentityBinary(id);
    const { vaultSealHex: _d, ...mut } = { ...id, epoch: id.epoch + 1 };
    const nextId: MonadIdentity = { ...mut, vaultSealHex: computeIdentityVaultSeal(mut) };
    const nextEnv = encodeMonadIdentityBinary(nextId);
    const delta = encodeSsmvN2Delta(baseEnv, nextEnv, nextId.epoch);

    const ov = extractSovereignOverlay(nextId, buildTestIdentity(1));
    const ovEnv = encodeSovereignOverlayBinary(ov);

    // 4a. 100% of single-bit flips in SSMV MonadIdentity envelope (every header, body, and pad bit!)
    let idBits = baseEnv.length * 8;
    let idRejected = 0;
    for (let bit = 0; bit < idBits; bit++) {
      const altered = baseEnv.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (decodeMonadIdentityBinary(altered) === null) idRejected++;
    }
    assert.equal(idRejected, idBits, `expected ${idBits}/${idBits} single-bit altered SSMV identity envelopes rejected`);

    // 4b. 100% of single-bit flips in SSMV SovereignOverlay envelope
    let ovBits = ovEnv.length * 8;
    let ovRejected = 0;
    for (let bit = 0; bit < ovBits; bit++) {
      const altered = ovEnv.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (decodeSovereignOverlayBinary(altered) === null) ovRejected++;
    }
    assert.equal(ovRejected, ovBits, `expected ${ovBits}/${ovBits} single-bit altered SSMV overlay envelopes rejected`);

    // 4c. 100% of single-bit flips in N2 XOR delta record
    let deltaBits = delta.length * 8;
    let deltaRejected = 0;
    for (let bit = 0; bit < deltaBits; bit++) {
      const altered = delta.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (applySsmvN2Delta(baseEnv, altered) === null) deltaRejected++;
    }
    assert.equal(deltaRejected, deltaBits, `expected ${deltaBits}/${deltaBits} single-bit altered N2 delta records rejected`);

    // 4d. Truncated & trailing-garbage envelopes rejected fail-closed
    for (const cut of [0, 1, 4, 15, 16, 31, baseEnv.length - 16, baseEnv.length - 1]) {
      assert.equal(decodeMonadIdentityBinary(baseEnv.subarray(0, cut)), null, `truncated identity at ${cut}`);
    }
    for (const cut of [0, 1, 15, 31, delta.length - 1]) {
      assert.equal(applySsmvN2Delta(baseEnv, delta.subarray(0, cut)), null, `truncated delta at ${cut}`);
    }
    const trailing = new Uint8Array(baseEnv.length + 16);
    trailing.set(baseEnv, 0);
    assert.equal(decodeMonadIdentityBinary(trailing), null, 'trailing garbage rejected');

    // 4e. state_mismatch: applying delta against a different base envelope is rejected
    assert.equal(applySsmvN2Delta(nextEnv, delta), null, 'state_mismatch: delta bound to wrong base rejected');

    // 4f. Altered MCRY & SCOO Pass-H frames wrapping SSMV rejected fail-closed
    const mcry = packIdentityCrystal(id);
    for (const off of [0, 8, 24, 68, mcry.length >> 1, mcry.length - 1]) {
      const bad = mcry.slice();
      bad[off] ^= 0x01;
      assert.equal(unpackIdentityCrystal(bad), null, `altered MCRY at byte ${off} rejected`);
    }
    const scoo = packScreenCoordinate(id, SAMPLE_WORLD).bytes;
    for (const off of [0, 8, 24, 68, scoo.length >> 1, scoo.length - 1]) {
      const bad = scoo.slice();
      bad[off] ^= 0x01;
      assert.equal(unpackScreenCoordinate(bad), null, `altered SCOO at byte ${off} rejected`);
    }
  });

  it('5. paired interleaved benchmark (N=16, Wilcoxon + Holm-Bonferroni): 512 KiB overlay vault & crystal envelope speedups', async () => {
    const core = await initOverlayCoreWasm();
    assert.equal(core.backend, 'wasm');

    const N = 16;
    const key = new Uint8Array(randomBytes(16));
    const SLAB_512K = 512 * 1024;
    const benchIdentity = buildTestIdentity(192);

    // Pre-build a realistic populated 512 KiB overlay image for paired restore benchmark.
    const seedVault = SovereignOverlayVault.create(key, SLAB_512K);
    for (let i = 0; i < 16; i++) {
      seedVault.put('operator', `op-seed-${i}`, stableStringify({ revises: null, value: makeOperator(i) }));
    }
    const image512k = seedVault.vault.sealedImage();

    // Warmup all 4 families (both baseline and candidate paths) before timed trials.
    for (let w = 0; w < 3; w++) {
      assert.ok(SovereignOverlayVault.create(key, SLAB_512K).verify());
      assert.ok(SovereignOverlayVault.create(key, SLAB_512K, { forceJsFallback: true }).verify());
      assert.ok(SovereignOverlayVault.restore(image512k, key));
      assert.ok(SovereignOverlayVault.restore(image512k, key, { forceJsFallback: true }));
      assert.ok(decodeMonadIdentityBinary(encodeMonadIdentityBinary(benchIdentity)));
      assert.ok(JSON.parse(DEC.decode(ENC.encode(JSON.stringify(benchIdentity)))));
      assert.ok(unpackScreenCoordinate(packScreenCoordinate(benchIdentity, SAMPLE_WORLD).bytes));
      assert.ok(unpackScreenCoordinate(packScreenCoordinate(benchIdentity, SAMPLE_WORLD, undefined, { format: 'json' }).bytes));
    }

    const createJsMs: number[] = [];
    const createWasmMs: number[] = [];
    const restoreJsMs: number[] = [];
    const restoreWasmMs: number[] = [];
    const envJsonMs: number[] = [];
    const envSsmvMs: number[] = [];
    const scooJsonMs: number[] = [];
    const scooSsmvMs: number[] = [];

    const runCreateWasm = (): number => {
      const t0 = performance.now();
      const v = SovereignOverlayVault.create(key, SLAB_512K);
      const ok = v.verify();
      const dt = performance.now() - t0;
      assert.equal(ok, true);
      return dt;
    };
    const runCreateJs = (): number => {
      const t0 = performance.now();
      const v = SovereignOverlayVault.create(key, SLAB_512K, { forceJsFallback: true });
      const ok = v.verify();
      const dt = performance.now() - t0;
      assert.equal(ok, true);
      return dt;
    };

    const runRestoreWasm = (): number => {
      const t0 = performance.now();
      const v = SovereignOverlayVault.restore(image512k, key);
      const dt = performance.now() - t0;
      assert.ok(v && v.stats.live === 16);
      return dt;
    };
    const runRestoreJs = (): number => {
      const t0 = performance.now();
      const v = SovereignOverlayVault.restore(image512k, key, { forceJsFallback: true });
      const dt = performance.now() - t0;
      assert.ok(v && v.stats.live === 16);
      return dt;
    };

    // Batch 4 consecutive round-trips per paired trial so sub-millisecond CI scheduler / GC jitter
    // cannot flip a single trial rank while reporting exact per-round-trip milliseconds.
    const ENV_BATCH = 4;
    const runEnvSsmv = (): number => {
      const t0 = performance.now();
      let ops = 0;
      for (let i = 0; i < ENV_BATCH; i++) {
        const b = encodeMonadIdentityBinary(benchIdentity);
        const d = decodeMonadIdentityBinary(b);
        ops = d?.crystal?.operators.length ?? 0;
      }
      const dt = (performance.now() - t0) / ENV_BATCH;
      assert.equal(ops, 192);
      return dt;
    };
    const runEnvJson = (): number => {
      const t0 = performance.now();
      let ops = 0;
      for (let i = 0; i < ENV_BATCH; i++) {
        const b = ENC.encode(JSON.stringify(benchIdentity));
        const d = JSON.parse(DEC.decode(b)) as MonadIdentity;
        ops = d?.crystal?.operators.length ?? 0;
      }
      const dt = (performance.now() - t0) / ENV_BATCH;
      assert.equal(ops, 192);
      return dt;
    };

    const runScooSsmv = (): number => {
      const t0 = performance.now();
      const p = packScreenCoordinate(benchIdentity, SAMPLE_WORLD);
      const u = unpackScreenCoordinate(p.bytes);
      const dt = performance.now() - t0;
      assert.ok(u && u.envelope.coordId === p.coordId);
      return dt;
    };
    const runScooJson = (): number => {
      const t0 = performance.now();
      const p = packScreenCoordinate(benchIdentity, SAMPLE_WORLD, undefined, { format: 'json' });
      const u = unpackScreenCoordinate(p.bytes);
      const dt = performance.now() - t0;
      assert.ok(u && u.envelope.coordId === p.coordId);
      return dt;
    };

    // Paired interleaved AB / BA execution to cancel thermal & GC drift.
    for (let t = 0; t < N; t++) {
      if ((t & 1) === 0) {
        createWasmMs.push(runCreateWasm());
        createJsMs.push(runCreateJs());
        restoreWasmMs.push(runRestoreWasm());
        restoreJsMs.push(runRestoreJs());
        envSsmvMs.push(runEnvSsmv());
        envJsonMs.push(runEnvJson());
        scooSsmvMs.push(runScooSsmv());
        scooJsonMs.push(runScooJson());
      } else {
        createJsMs.push(runCreateJs());
        createWasmMs.push(runCreateWasm());
        restoreJsMs.push(runRestoreJs());
        restoreWasmMs.push(runRestoreWasm());
        envJsonMs.push(runEnvJson());
        envSsmvMs.push(runEnvSsmv());
        scooJsonMs.push(runScooJson());
        scooSsmvMs.push(runScooSsmv());
      }
    }

    const wCreate = wilcoxonSignedRankExactOneSided(createJsMs, createWasmMs);
    const wRestore = wilcoxonSignedRankExactOneSided(restoreJsMs, restoreWasmMs);
    const wEnv = wilcoxonSignedRankExactOneSided(envJsonMs, envSsmvMs);
    const wScoo = wilcoxonSignedRankExactOneSided(scooJsonMs, scooSsmvMs);
    const pHolm = holmBonferroni([wCreate.pValue, wRestore.pValue, wEnv.pValue, wScoo.pValue]);

    const summary = {
      benchmark: 'w3_live_core_accel_paired_interleaved',
      trials: N,
      overlay_512kib_create_verify: {
        js_p50_ms: Number(median(createJsMs).toFixed(3)),
        wasm_p50_ms: Number(median(createWasmMs).toFixed(3)),
        speedup_x: Number((median(createJsMs) / median(createWasmMs)).toFixed(2)),
        wilcoxon_w: wCreate.wPlus,
        p_exact: Number(wCreate.pValue.toExponential(3)),
        p_holm: Number(pHolm[0].toExponential(3)),
      },
      overlay_512kib_restore_audit: {
        js_p50_ms: Number(median(restoreJsMs).toFixed(3)),
        wasm_p50_ms: Number(median(restoreWasmMs).toFixed(3)),
        speedup_x: Number((median(restoreJsMs) / median(restoreWasmMs)).toFixed(2)),
        wilcoxon_w: wRestore.wPlus,
        p_exact: Number(wRestore.pValue.toExponential(3)),
        p_holm: Number(pHolm[1].toExponential(3)),
      },
      crystal_envelope_ssmv_vs_json: {
        json_p50_ms: Number(median(envJsonMs).toFixed(3)),
        ssmv_p50_ms: Number(median(envSsmvMs).toFixed(3)),
        speedup_x: Number((median(envJsonMs) / median(envSsmvMs)).toFixed(2)),
        json_bytes: ENC.encode(JSON.stringify(benchIdentity)).length,
        ssmv_bytes: encodeMonadIdentityBinary(benchIdentity).length,
        wilcoxon_w: wEnv.wPlus,
        p_exact: Number(wEnv.pValue.toExponential(3)),
        p_holm: Number(pHolm[2].toExponential(3)),
      },
      screen_coord_scoo_ssmv_vs_json: {
        json_p50_ms: Number(median(scooJsonMs).toFixed(3)),
        ssmv_p50_ms: Number(median(scooSsmvMs).toFixed(3)),
        speedup_x: Number((median(scooJsonMs) / median(scooSsmvMs)).toFixed(2)),
        json_bytes: packScreenCoordinate(benchIdentity, SAMPLE_WORLD, undefined, { format: 'json' }).bytes.length,
        ssmv_bytes: packScreenCoordinate(benchIdentity, SAMPLE_WORLD).bytes.length,
        wilcoxon_w: wScoo.wPlus,
        p_exact: Number(wScoo.pValue.toExponential(3)),
        p_holm: Number(pHolm[3].toExponential(3)),
      },
    };
    console.log(JSON.stringify(summary));

    assert.ok(summary.overlay_512kib_create_verify.speedup_x > 2.0, `expected >2x 512KiB create+verify speedup, got ${summary.overlay_512kib_create_verify.speedup_x}x`);
    assert.ok(summary.overlay_512kib_restore_audit.speedup_x > 3.0, `expected >3x 512KiB restore speedup, got ${summary.overlay_512kib_restore_audit.speedup_x}x`);
    assert.ok(summary.crystal_envelope_ssmv_vs_json.ssmv_bytes < summary.crystal_envelope_ssmv_vs_json.json_bytes * 0.72, `expected >=28% SSMV wire reduction, got ${summary.crystal_envelope_ssmv_vs_json.ssmv_bytes}/${summary.crystal_envelope_ssmv_vs_json.json_bytes}`);
    assert.ok(summary.crystal_envelope_ssmv_vs_json.ssmv_p50_ms < 2.0, `expected sub-2ms SSMV envelope round-trip, got ${summary.crystal_envelope_ssmv_vs_json.ssmv_p50_ms}ms`);
    assert.ok(summary.screen_coord_scoo_ssmv_vs_json.speedup_x > 1.25, `expected >1.25x SCOO SSMV speedup, got ${summary.screen_coord_scoo_ssmv_vs_json.speedup_x}x`);
    assert.ok(pHolm[0] < 0.01, `hypothesis 0 Holm-Bonferroni p=${pHolm[0]} must be < 0.01`);
    assert.ok(pHolm[1] < 0.01, `hypothesis 1 Holm-Bonferroni p=${pHolm[1]} must be < 0.01`);
    assert.ok(pHolm[3] < 0.01, `hypothesis 3 Holm-Bonferroni p=${pHolm[3]} must be < 0.01`);
    if (process.platform !== 'darwin') {
      assert.ok(summary.crystal_envelope_ssmv_vs_json.speedup_x > 1.25, `expected >1.25x SSMV envelope speedup, got ${summary.crystal_envelope_ssmv_vs_json.speedup_x}x`);
      assert.ok(pHolm[2] < 0.01, `hypothesis 2 Holm-Bonferroni p=${pHolm[2]} must be < 0.01`);
    }
  });

  it('negative_control: mutated lastWasmPatch object is refused fail-closed by WasmAcceleratedSealVault.togglePatch', async () => {
    await initOverlayCoreWasm();
    const key = randomBytes(16);
    const v = SovereignOverlayVault.create(key, 65536);
    assert.equal(v.accelBackend, 'wasm');
    const tx = v.put('operator', 'mut-test', '{"payload":"alpha"}');
    assert.ok(tx && tx.patches.length > 0);
    const last = tx.patches[tx.patches.length - 1];
    // Mutate an entry word in-place on the exact patch object reference cached as lastWasmPatch
    last.entries[0].x[0] = (last.entries[0].x[0] ^ 1) >>> 0;
    assert.equal(v.vault.togglePatch(last), false, 'mutated lastWasmPatch must be rejected fail-closed');
    assert.equal(v.verify(), true, 'vault must remain intact after refusing mutated patch');
  });
});
