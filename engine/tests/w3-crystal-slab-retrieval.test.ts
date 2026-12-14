// w3-crystal-slab-retrieval.test.ts — Wave 3 Win #3 Verification Suite
//   1. Native C11 (GCC -pedantic + Clang ASan/UBSan) == WASM == JS-fallback == Legacy JS reference (0 mismatches)
//   2. Stage 1 N3a 0 B trit triage, Stage 2 N6 canonical symmetry quotient (symmetry_l1 == 0.0),
//      Stage 3 N2 zero-copy shared-slab batch below N_roof & intentionKernel slab dispatch
//   3. negative_control fail-closed rejection of altered slab header/checksum/carrier/postings (100% 64/64 header bytes)
//   4. Paired interleaved benchmark (N = 16 >= 12, exact Wilcoxon signed-rank + Holm-Bonferroni)
//      proving real latency + allocation reduction and peak_rss_ratio <= 1.05
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildCrystalGraphIndex,
  buildCrystalSlabIndex,
  getCrystalSlabCore,
  rankCrystalOperators,
  rankCrystalOperatorsBatch,
  rankCrystalOperatorsLegacy,
  setCrystalSlabCore,
  type CrystalGraphIndex,
} from '../src/crystalCore.js';
import { ensurePersonalCrystalState, type CrystallizedOperator, type TwinningPlane } from '../src/crystalMorphology.js';
import { encodeIntentionRequestSlab, rankIntentionHypothesesSlab } from '../src/intentionKernel.js';
import {
  computeConceptSpectrum,
  createFoundingMonadIdentity,
  unpackIdentityCrystal,
  type MonadIdentity,
  type SavedIrModule,
} from '../src/monadPathways.js';
import {
  SS_CSLAB_H32_MODES,
  SS_CSLAB_N_ROOF,
  SS_CSLAB_QFLAG_COMPUTE_HILBERT,
  SS_CSLAB_QFLAG_N6_VERIFY,
  SS_CSLAB_QUERY_HDR_BYTES,
  SS_CSLAB_RESULT_HDR_BYTES,
  loadSoftspaceCoreWasm,
  loadSoftspaceCoreWasmSync,
} from '../src/softspaceCoreWasm.js';
import {
  CRYSTAL_SLAB_ROOFLINE_CONTRACT,
  canonicalizeH32SpectrumN6,
  classifyN3aTrit,
  computeN6SymmetryL1,
} from '../src/softspaceUniversal.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = existsSync(resolve(HERE, '../../app/web/space/softspace_core.wasm'))
  ? resolve(HERE, '../..')
  : resolve(HERE, '../../..');
const WASM_PATH = join(REPO_ROOT, 'app', 'web', 'space', 'softspace_core.wasm');
const FOUNDING_CRYSTAL_PATH = join(REPO_ROOT, 'app', 'web', 'dwelling', 'founding-crystal.mcry');

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'ss-w3-cslab-'));
  tmpDirs.push(d);
  return d;
}
after(() => {
  setCrystalSlabCore(null);
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

const SAMPLE_QUERIES = [
  'chacha poly1305 authenticated encryption in c11',
  'blake3 merkle hash with lz77 compression',
  'design a titanium flexure stage stiffness solver',
  'hyperloglog distinct cardinality streaming estimator',
  'work stealing lock-free deque in c11',
  'b+tree range cursor with roaring bitmap',
  'raft consensus log replication state machine',
  'delaunay voronoi mesh triangulation solver',
];

const SYNTH_TOPICS = [
  'blake3 merkle hash digest', 'raft consensus log replication', 'b+tree range cursor index',
  'e-graph congruence rewrite', 'datalog stratified negation', 'kalman sigma tracker filter',
  'delaunay voronoi mesh geometry', 'reed solomon erasure codec', 'lz77 huffman entropy codec',
  'fresnel meniscus refraction optics', 'hyperloglog cardinality sketch', 'cuckoo filter bucket table',
  'chacha poly1305 aead cipher', 'x25519 montgomery curve ladder', 'keccak sponge permutation',
  'wasm stack validator verifier', 'hindley milner type unifier', 'dominator ssa phi graph',
  'roaring bitmap container set', 'rcu epoch reclamation lock-free', 'cholesky spd stiffness solver',
  'chaselev work stealing deque', 'tarjan strongly connected graph', 'dinic maxflow residual network',
];

/** Builds a dense all-eligible synthetic crystal including exact conjugate (-s) & duplicate spectra for N6 testing. */
function buildDenseSyntheticCrystal(count: number, includeConjugates = true): MonadIdentity {
  const base = ensurePersonalCrystalState(createFoundingMonadIdentity('w3-cslab-dense'), 'fedcba9876543210');
  const operators: CrystallizedOperator[] = [];
  const savedModules: SavedIrModule[] = [];
  const twinningPlanes: TwinningPlane[] = [];
  const langs = ['c11', 'typescript', 'python'] as const;

  for (let i = 0; i < count; i++) {
    const id = `op_slab_${String(i).padStart(4, '0')}`;
    const lang = langs[i % 3];
    const topic = SYNTH_TOPICS[i % SYNTH_TOPICS.length];
    const name = `${topic} kernel v${Math.floor(i / SYNTH_TOPICS.length)}`;
    let spec = computeConceptSpectrum(name);
    // Inject exact conjugate (-s) and exact duplicate (+s) orbits so N6 canonical quotient collapses real orbits
    if (includeConjugates && i >= 24 && i < 48) {
      const refSpec = operators[i - 24].u32Spectrum;
      spec = i % 2 === 0 ? refSpec.map((v) => -v) : refSpec.slice();
    }
    const execVerified = (i % 3) !== 2;
    const siliconVerified = true;
    operators.push({
      id,
      name,
      domain: `domain_${i % 16}`,
      sourceLanguage: lang,
      siliconLanguage: lang,
      u32Spectrum: spec,
      symbolsCount: 3,
      reversibleRatio: 1,
      lawSummary: `lossless ${topic} settling invariant ${i}`,
      verifiedInN5: true,
      siliconVerified,
      execVerified,
      ioSignature: `in_${i} -> out_${i}`,
      invariants: [`exact_invariant_${i}`, `bijective_${topic.split(' ')[0]}`],
      aqssSealHex: '00',
    });
    const src =
      lang === 'c11'
        ? `static int op_fn_${i}(int x) { return x ^ ${i}; }\n/* sealed operator body ${id} */`
        : lang === 'typescript'
          ? `export function opFn${i}(x: number): number { return x ^ ${i}; }\n// sealed operator body ${id}`
          : `def op_fn_${i}(x: int) -> int:\n    return x ^ ${i}\n# sealed operator body ${id}`;
    savedModules.push({
      moduleId: id,
      sourceLanguage: lang,
      kbFootprint: 1,
      symbolsCount: 1,
      sealHex: '00',
      updatedAt: '2026-01-01T00:00:00Z',
      irJson: JSON.stringify({ sealedSource: src }),
    });
    if (i > 0 && i % 4 === 0) {
      twinningPlanes.push({
        id: `tw_${i}`,
        facetA: id,
        facetB: operators[i - 1].id,
        domainA: `domain_${i % 16}`,
        domainB: `domain_${(i - 1) % 16}`,
        resonanceCosine: 0.91,
        sharedInvariant: 'conjugate-twin',
        transferLaw: 'h32-bridge',
      });
    }
  }
  return {
    ...base,
    savedModules,
    crystal: {
      ...base.crystal!,
      operators,
      twinningPlanes,
    },
  };
}

/** Exact one-sided Wilcoxon signed-rank p-value (H1: diffs > 0, i.e. slab faster than legacy). */
function wilcoxonSignedRankOneSidedP(diffs: readonly number[]): { wPlus: number; pValue: number; nNonZero: number } {
  const nz = diffs.filter((d) => d !== 0);
  const n = nz.length;
  if (n === 0) return { wPlus: 0, pValue: 1, nNonZero: 0 };
  const ranked = nz
    .map((d) => ({ abs: Math.abs(d), sign: d > 0 ? 1 : -1 }))
    .sort((a, b) => a.abs - b.abs);
  const ranks = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && ranked[j + 1].abs === ranked[i].abs) j++;
    const avgRank = (i + j + 2) / 2;
    for (let k = i; k <= j; k++) ranks[k] = avgRank;
    i = j + 1;
  }
  let wPlus = 0;
  for (let k = 0; k < n; k++) if (ranked[k].sign > 0) wPlus += ranks[k];
  // Exact permutation over 2^n sign assignments (n <= 20)
  const total = 1 << n;
  let geCount = 0;
  for (let mask = 0; mask < total; mask++) {
    let s = 0;
    for (let k = 0; k < n; k++) if ((mask >>> k) & 1) s += ranks[k];
    if (s >= wPlus - 1e-12) geCount++;
  }
  return { wPlus, pValue: geCount / total, nNonZero: n };
}

/** Holm-Bonferroni step-down adjusted p-values for m hypotheses. */
function holmBonferroni(pValues: readonly number[]): number[] {
  const m = pValues.length;
  const order = Array.from({ length: m }, (_, i) => i).sort((a, b) => pValues[a] - pValues[b]);
  const adj = new Array<number>(m);
  let runMax = 0;
  for (let rank = 0; rank < m; rank++) {
    const idx = order[rank];
    const scaled = Math.min(1, pValues[idx] * (m - rank));
    runMax = Math.max(runMax, scaled);
    adj[idx] = runMax;
  }
  return adj;
}

describe('Wave 3 Win #3: L1d/L2 Linear-Memory Crystal Operator Slab (N3a / N6 / N2)', () => {
  it('(a) Native C11 (GCC -pedantic + Clang ASan/UBSan) == WASM == JS-fallback == Legacy JS reference (0 rank/score mismatches)', async () => {
    assert.ok(existsSync(WASM_PATH), `missing ${WASM_PATH}`);
    assert.equal(statSync(WASM_PATH).mode & 0o777, 0o644, 'softspace_core.wasm must have mode 0644');
    const wasmMod = new WebAssembly.Module(readFileSync(WASM_PATH));
    assert.equal(WebAssembly.Module.imports(wasmMod).length, 0, 'WASM must have strictly 0 imports');
    const exportNames = new Set(WebAssembly.Module.exports(wasmMod).map((e) => e.name));
    for (const fn of [
      'ss_core_crystal_slab_init',
      'ss_core_crystal_slab_verify',
      'ss_core_crystal_slab_query',
      'ss_core_crystal_slab_query_batch',
    ]) {
      assert.ok(exportNames.has(fn), `missing WASM export ${fn}`);
    }

    // Load real 350-operator founding crystal
    const rawCrystal = new Uint8Array(readFileSync(FOUNDING_CRYSTAL_PATH));
    const foundingId = unpackIdentityCrystal(rawCrystal);
    assert.ok(foundingId, 'founding crystal unpack');
    const index: CrystalGraphIndex = buildCrystalGraphIndex(foundingId);
    assert.ok(index.nodes.length >= 350, `expected >= 350 operators, got ${index.nodes.length}`);
    assert.ok(index.slab, 'index.slab constructed');
    const slab = index.slab!;

    // 1. Differential parity: WASM vs JS-fallback vs Legacy JS across all 4 preferredLang modes
    const wasmCore = await loadSoftspaceCoreWasm();
    assert.equal(wasmCore.backend, 'wasm');
    const fbCore = await loadSoftspaceCoreWasm({ forceFallback: true });
    assert.equal(fbCore.backend, 'js-fallback');

    const topK = 12;
    const langs = [null, 'c11', 'typescript', 'python'] as const;
    for (const core of [wasmCore, fbCore]) {
      setCrystalSlabCore(core);
      for (const lang of langs) {
        for (const q of SAMPLE_QUERIES) {
          const got = rankCrystalOperators(index, q, lang, topK);
          const ref = rankCrystalOperatorsLegacy(index, q, lang, topK);
          assert.equal(got.length, ref.length, `${core.backend} len mismatch on "${q}" (${lang})`);
          for (let i = 0; i < ref.length; i++) {
            assert.equal(got[i].node.op.id, ref[i].node.op.id, `${core.backend} rank ${i} id mismatch on "${q}"`);
            assert.equal(got[i].viaTwin, ref[i].viaTwin, `${core.backend} rank ${i} viaTwin mismatch on "${q}"`);
            assert.equal(got[i].score, ref[i].score, `${core.backend} rank ${i} bit-exact score mismatch on "${q}"`);
          }
        }
      }
    }

    // 2. Native C11 differential parity under BOTH GCC -pedantic AND Clang-18 ASan/UBSan
    const workDir = makeTmpDir();
    const wirePath = join(workDir, 'founding_slab.bin');
    writeFileSync(wirePath, slab.wireBytes);

    // Capture exact query packets from live WASM core ioView for the 8 queries
    setCrystalSlabCore(wasmCore);
    const queryFiles: string[] = [];
    const expectedHexes: string[] = [];
    for (let qi = 0; qi < SAMPLE_QUERIES.length; qi++) {
      const q = SAMPLE_QUERIES[qi];
      const lang = langs[qi % langs.length];
      // Run once to populate ioView with exact encoded query packet (and auxView with results)
      const ref = rankCrystalOperators(index, q, lang, topK, { verifyN6: true });
      const qDV = new DataView(wasmCore.ioView.buffer, wasmCore.ioView.byteOffset, wasmCore.ioView.byteLength);
      const u16Cnt = qDV.getUint32(280, true);
      const qBytesLen = (SS_CSLAB_QUERY_HDR_BYTES + u16Cnt * 2 + 7) & ~7;
      const qPath = join(workDir, `query_${qi}.bin`);
      writeFileSync(qPath, wasmCore.ioView.subarray(0, qBytesLen));
      queryFiles.push(qPath);

      const hdr = wasmCore.readCrystalSlabResultHeader(0);
      assert.equal(hdr.symmetryL1, 0.0, `WASM N6 symmetry_l1 must be 0.0 on query ${qi}`);
      assert.equal(hdr.resultCount, ref.length);
      const outBytes = wasmCore.auxView.subarray(0, SS_CSLAB_RESULT_HDR_BYTES + ref.length * 16);
      expectedHexes.push(Buffer.from(outBytes).toString('hex'));
    }

    const driverC = join(workDir, 'cslab_native_driver.c');
    writeFileSync(
      driverC,
      `#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include "softspace_crystal_slab.h"

static SsCrystalSlab g_slab;
static SsCrystalL1dTile g_tile;
static uint8_t g_wire[1048576];
static uint8_t g_qbuf[65536];
static uint8_t g_out[65536];

static uint32_t read_all(const char *path, uint8_t *dst, uint32_t cap) {
    FILE *f = fopen(path, "rb");
    if (!f) return 0u;
    size_t n = fread(dst, 1u, cap, f);
    fclose(f);
    return (uint32_t)n;
}

int main(int argc, char **argv) {
    if (argc < 3) return 2;
    /* Verify compile-time slab & L1d tile bounds at runtime too */
    if (sizeof(SsOpSlabEntry) > 64u || sizeof(SsCrystalParticle16) != 16u || sizeof(SsCrystalL1dTile) > 16384u) {
        return 3;
    }
    uint32_t wlen = read_all(argv[1], g_wire, sizeof(g_wire));
    if (wlen < 64u) return 4;
    if (!ss_crystal_slab_init_wire(&g_slab, &g_tile, g_wire, wlen, 0u)) return 5;
    if (!ss_crystal_slab_verify_resident(&g_slab)) return 6;

    printf("META:%u:%u:%u:%u\\n",
           (unsigned)sizeof(SsOpSlabEntry),
           (unsigned)sizeof(SsCrystalL1dTile),
           (unsigned)g_slab.header.op_count,
           (unsigned)g_slab.header.eligible_count);

    for (int i = 2; i < argc; ++i) {
        uint32_t qlen = read_all(argv[i], g_qbuf, sizeof(g_qbuf));
        if (qlen < SS_CSLAB_QUERY_HDR_BYTES) return 7;
        uint32_t kept = ss_crystal_slab_query_wire(
            &g_slab, &g_tile, g_qbuf, qlen, ${topK}u, SS_CSLAB_QFLAG_N6_VERIFY, g_out, sizeof(g_out));
        uint32_t total_out = SS_CSLAB_RESULT_HDR_BYTES + kept * 16u;
        printf("Q%d:", i - 2);
        for (uint32_t b = 0u; b < total_out; ++b) printf("%02x", g_out[b]);
        printf("\\n");
    }

    /* Native negative_control: flip 1 bit in resident slab header -> verify_resident MUST return 0 */
    g_slab.header.checksum_lo ^= 1ull;
    uint32_t bad_hdr = ss_crystal_slab_verify_resident(&g_slab);
    g_slab.header.checksum_lo ^= 1ull;
    /* Flip 1 bit in resident Particle16 carrier -> verify_resident MUST return 0 */
    g_slab.entries[0].carrier.w[2] ^= 0x0400u;
    uint32_t bad_trit = ss_crystal_slab_verify_resident(&g_slab);
    g_slab.entries[0].carrier.w[2] ^= 0x0400u;
    uint32_t restored = ss_crystal_slab_verify_resident(&g_slab);
    printf("NC:%u:%u:%u\\n", bad_hdr, bad_trit, restored);
    return (bad_hdr == 0u && bad_trit == 0u && restored == 1u) ? 0 : 9;
}
`,
    );

    const slabC = join(REPO_ROOT, 'native', 'softspace_crystal_slab.c');
    const incDir = join(REPO_ROOT, 'include');
    const gccBin = join(workDir, 'cslab_gcc');
    const clangBin = join(workDir, 'cslab_clang_asan');

    const pickTool = (names: readonly string[]): string => {
      for (const n of names) {
        try {
          execFileSync(n, ['--version'], { stdio: 'ignore' });
          return n;
        } catch { /* try next */ }
      }
      return 'cc';
    };
    const pedanticCc = pickTool(['gcc', 'cc']);
    const asanCc = pickTool(['clang-18', 'clang', 'cc']);

    execFileSync(pedanticCc, [
      '-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic', '-ffp-contract=off',
      `-I${incDir}`, slabC, driverC, '-o', gccBin,
    ]);
    execFileSync(asanCc, [
      '-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic', '-fsanitize=address,undefined',
      `-I${incDir}`, slabC, driverC, '-o', clangBin,
    ]);

    for (const [label, bin] of [['gcc-pedantic', gccBin], ['clang-asan-ubsan', clangBin]] as const) {
      const stdout = execFileSync(bin, [wirePath, ...queryFiles], { encoding: 'utf8' }).trim();
      const lines = stdout.split('\n');
      const meta = lines[0].split(':');
      assert.equal(meta[0], 'META');
      assert.ok(Number(meta[1]) <= CRYSTAL_SLAB_ROOFLINE_CONTRACT.entryBytes, `${label}: sizeof(SsOpSlabEntry) <= 64`);
      assert.ok(Number(meta[2]) <= CRYSTAL_SLAB_ROOFLINE_CONTRACT.l1dHotTileMaxBytes, `${label}: L1d tile <= 16384`);
      for (let qi = 0; qi < SAMPLE_QUERIES.length; qi++) {
        const line = lines[qi + 1];
        assert.equal(line, `Q${qi}:${expectedHexes[qi]}`, `${label} vs WASM bit-exact result mismatch on query ${qi}`);
      }
      assert.equal(lines[lines.length - 1], 'NC:0:0:1', `${label}: resident negative_control failed`);
    }
    setCrystalSlabCore(wasmCore);
  });

  it('(b) Stage 1 N3a 0 B trit triage, Stage 2 N6 canonical symmetry quotient (symmetry_l1 == 0.0), & Stage 3 N2 batch below N_roof', async () => {
    const denseId = buildDenseSyntheticCrystal(384, true);
    const index = buildCrystalGraphIndex(denseId);
    assert.ok(index.slab);
    const slab = index.slab!;

    // Verify N6 canonical symmetry collapsed our 24 duplicate + sign-conjugate spectra
    assert.ok(
      slab.n6OrbitCount <= slab.eligibleCount - 24,
      `expected N6 to collapse >= 24 conjugate/duplicate orbits, got ${slab.n6OrbitCount} of ${slab.eligibleCount}`,
    );

    const wasmCore = loadSoftspaceCoreWasmSync();
    assert.equal(wasmCore.backend, 'wasm');
    setCrystalSlabCore(wasmCore);

    // 1. N2 zero-copy shared-slab batch across 16 parallel hypotheses below N_roof
    const hyps = Array.from({ length: 16 }, (_, h) => ({
      query: SAMPLE_QUERIES[h % SAMPLE_QUERIES.length],
      preferredLang: (['c11', 'typescript', 'python', null] as const)[h % 4],
      verifyN6: true,
    }));
    const batch = rankCrystalOperatorsBatch(index, hyps, 8);
    assert.equal(batch.backend, 'wasm');
    assert.equal(batch.slabCopies, 0, 'N2 batch must perform 0 slab copies');
    assert.equal(batch.nRoof, SS_CSLAB_N_ROOF);
    assert.equal(batch.hypotheses.length, hyps.length);

    for (let h = 0; h < hyps.length; h++) {
      const res = batch.hypotheses[h];
      assert.equal(res.header.symmetryL1, 0.0, `hypothesis ${h}: N6 symmetry_l1 must be exactly 0.0`);
      assert.ok(res.header.n6OrbitReused >= 24, `hypothesis ${h}: expected >= 24 N6 orbit reuses, got ${res.header.n6OrbitReused}`);
      const ref = rankCrystalOperatorsLegacy(index, hyps[h].query, hyps[h].preferredLang, 8);
      assert.equal(res.hits.length, ref.length);
      for (let k = 0; k < ref.length; k++) {
        assert.equal(res.hits[k].node.op.id, ref[k].node.op.id);
        assert.equal(res.hits[k].score, ref[k].score);
        assert.equal(res.hits[k].viaTwin, ref[k].viaTwin);
      }
    }

    // 2. Stage 1 N3a trit triage (minTrit = 2 -> execVerified ONLY) + domainFilter + hilbertBucketMask
    const execOnly = rankCrystalOperators(index, 'blake3 merkle hash', 'c11', 20, { minTrit: 2 });
    assert.ok(execOnly.length > 0);
    assert.ok(execOnly.every((r) => r.node.op.execVerified === true), 'N3a minTrit=2 must return only execVerified ops');
    assert.equal(classifyN3aTrit(false, false), 0);
    assert.equal(classifyN3aTrit(true, false), 1);
    assert.equal(classifyN3aTrit(true, true), 2);

    const domOnly = rankCrystalOperators(index, 'raft consensus', null, 20, { domainFilter: 'domain_1' });
    assert.ok(domOnly.length > 0);
    assert.ok(domOnly.every((r) => r.node.op.domain === 'domain_1'), 'Stage 1 domainFilter triage exact');

    const bucketMask = 0x0000000f; // buckets 0..3 only
    const bucketOnly = rankCrystalOperators(index, 'chacha cipher', null, 20, { hilbertBucketMask: bucketMask });
    assert.ok(bucketOnly.length > 0);
    assert.ok(
      bucketOnly.every((r) => (((r.node.hilbertKey >>> 27) & 31) < 4)),
      'Stage 1 Hilbert-bucket bitmask triage exact',
    );

    // 3. Universal substrate canonicalizeH32SpectrumN6 & computeN6SymmetryL1 == 0.0
    const qSpec = computeConceptSpectrum('cholesky spd stiffness solver');
    const canonA = new Float64Array(SS_CSLAB_H32_MODES);
    const canonB = new Float64Array(SS_CSLAB_H32_MODES);
    canonicalizeH32SpectrumN6(qSpec, canonA);
    canonicalizeH32SpectrumN6(qSpec.map((v) => -v), canonB);
    assert.deepEqual(Array.from(canonA), Array.from(canonB), 'N6 canonicalization maps +s and -s bit-identically');

    const flatSpectra = new Float64Array(index.nodes.length * 32);
    const orbitReps = new Uint16Array(index.nodes.length);
    const eligMask = new Uint8Array(index.nodes.length);
    for (let i = 0; i < index.nodes.length; i++) {
      eligMask[i] = 1;
      orbitReps[i] = i >= 24 && i < 48 ? i - 24 : i;
      const sp = index.nodes[i].op.u32Spectrum;
      for (let k = 0; k < 32; k++) flatSpectra[i * 32 + k] = sp[k] ?? 0;
    }
    assert.equal(computeN6SymmetryL1(qSpec, flatSpectra, orbitReps, eligMask, index.nodes.length), 0.0);

    // 4. intentionKernel.ts slab dispatch & flat Int32Array request tape
    const intBatch = rankIntentionHypothesesSlab(index, SAMPLE_QUERIES.slice(0, 6), {
      preferredLang: 'c11',
      execVerifiedOnly: true,
      topK: 4,
      verifyN6: true,
    });
    assert.equal(intBatch.slabCopies, 0);
    assert.equal(intBatch.hypotheses.length, 6);
    for (const hyp of intBatch.hypotheses) {
      assert.equal(hyp.header.symmetryL1, 0.0);
      assert.ok(hyp.hits.every((h) => h.node.op.execVerified === true));
    }

    const tape = encodeIntentionRequestSlab([[10n, 7, 1, 2, 3], [12, 8]]);
    assert.ok(tape instanceof Int32Array);
    assert.deepEqual(Array.from(tape), [2, 10, 7, 1, 2, 3, 12, 8]);
    assert.equal(encodeIntentionRequestSlab([[3000000000n]]), null, 'negative_control: out-of-range i32 refused');
  });

  it('(c) negative_control rejects 100% of altered slab headers, checksums, N3a carriers, spectra & bounds', async () => {
    const denseId = buildDenseSyntheticCrystal(64, true);
    const index = buildCrystalGraphIndex(denseId);
    const slab = buildCrystalSlabIndex(index);
    assert.ok(slab);
    const validWire = slab!.wireBytes;

    for (const forceFallback of [false, true]) {
      const core = await loadSoftspaceCoreWasm({ forceFallback });
      assert.equal(core.crystalSlabVerifyWire(validWire), true, `${core.backend}: valid wire verifies`);
      assert.equal(core.crystalSlabInit(validWire), true, `${core.backend}: valid wire loads`);
      assert.equal(core.crystalSlabVerifyResident(), true, `${core.backend}: resident slab verifies`);

      // 1. Exhaustive 64/64 single-byte header & checksum alteration check
      let headerRejected = 0;
      for (let b = 0; b < 64; b++) {
        const altered = validWire.slice();
        altered[b] ^= 0x01;
        const okV = core.crystalSlabVerifyWire(altered);
        const okI = core.crystalSlabInit(altered);
        if (!okV && !okI) headerRejected++;
      }
      assert.equal(headerRejected, 64, `${core.backend}: negative_control must reject 64/64 altered header/checksum bytes`);
      // Failed init leaves slab inactive (fail-closed)
      assert.equal(core.crystalSlabVerifyResident(), false, `${core.backend}: failed init leaves slab inactive`);
      assert.equal(
        core.crystalSlabQueryInPlace(SS_CSLAB_QUERY_HDR_BYTES, 5, SS_CSLAB_QFLAG_COMPUTE_HILBERT),
        0,
        `${core.backend}: inactive slab refuses queries`,
      );

      // 2. Altered Pass-H Particle16 carrier / N3a trit byte, altered spectrum, altered posting, truncated wire
      const payloadOffsets: number[] = [
        64 + 8,                                      // entry[0] Particle16 w[2] (N3a trit + parity)
        64 + 12,                                     // entry[0] Particle16 w[3] (ARX MAC32)
        64 + slab.opCount * 64 + 16,                 // spectra[0][2]
        validWire.length - 10,                       // twin/posting tail
      ];
      for (const off of payloadOffsets) {
        const altered = validWire.slice();
        altered[off] ^= 0x40;
        assert.equal(core.crystalSlabVerifyWire(altered), false, `${core.backend}: altered payload at ${off} rejected`);
        assert.equal(core.crystalSlabInit(altered), false, `${core.backend}: init rejects altered payload at ${off}`);
      }
      assert.equal(core.crystalSlabVerifyWire(validWire.subarray(0, validWire.length - 8)), false, 'truncated wire rejected');

      // Re-init with valid wire succeeds cleanly
      assert.equal(core.crystalSlabInit(validWire), true);
      assert.equal(core.crystalSlabVerifyResident(), true);
    }
  });

  it('(d) Paired interleaved benchmark (N = 16, Wilcoxon + Holm-Bonferroni): latency, allocation & peak_rss_ratio <= 1.05', async () => {
    const wasmCore = await loadSoftspaceCoreWasm();
    assert.equal(wasmCore.backend, 'wasm');
    setCrystalSlabCore(wasmCore);

    const foundingId = unpackIdentityCrystal(new Uint8Array(readFileSync(FOUNDING_CRYSTAL_PATH)))!;
    const foundingIdx = buildCrystalGraphIndex(foundingId);
    const denseIdx = buildCrystalGraphIndex(buildDenseSyntheticCrystal(384, true));

    const batchHyps = Array.from({ length: 16 }, (_, i) => ({
      query: SAMPLE_QUERIES[i % SAMPLE_QUERIES.length],
      preferredLang: (['c11', 'typescript', 'python', null] as const)[i % 4],
    }));

    // Warm up JIT & WASM tiers on all 3 workloads
    for (let w = 0; w < 60; w++) {
      const q = SAMPLE_QUERIES[w & 7];
      rankCrystalOperators(foundingIdx, q, 'c11', 5);
      rankCrystalOperatorsLegacy(foundingIdx, q, 'c11', 5);
      rankCrystalOperators(denseIdx, q, 'c11', 5);
      rankCrystalOperatorsLegacy(denseIdx, q, 'c11', 5);
    }
    rankCrystalOperatorsBatch(denseIdx, batchHyps, 5);

    const N_TRIALS = 16;
    const ITERS_SINGLE = 64;
    const ITERS_BATCH = 6;

    const foundingDiffs: number[] = [];
    const denseDiffs: number[] = [];
    const batchDiffs: number[] = [];
    let foundingSlabMs = 0, foundingLegacyMs = 0;
    let denseSlabMs = 0, denseLegacyMs = 0;
    let batchSlabMs = 0, batchLegacyMs = 0;

    const rssBefore = process.memoryUsage().rss;

    // Interleaved AB / BA trials to eliminate thermal / JIT / GC order bias
    for (let t = 0; t < N_TRIALS; t++) {
      const slabFirst = (t & 1) === 0;

      // Workload 1: Founding crystal (350 ops, 85 eligible)
      const runFoundingSlab = (): number => {
        const t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < ITERS_SINGLE; i++) {
          const r = rankCrystalOperators(foundingIdx, SAMPLE_QUERIES[i & 7], 'c11', 5);
          acc += r.length;
        }
        const dt = performance.now() - t0;
        assert.ok(acc > 0);
        return dt;
      };
      const runFoundingLegacy = (): number => {
        const t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < ITERS_SINGLE; i++) {
          const r = rankCrystalOperatorsLegacy(foundingIdx, SAMPLE_QUERIES[i & 7], 'c11', 5);
          acc += r.length;
        }
        const dt = performance.now() - t0;
        assert.ok(acc > 0);
        return dt;
      };
      let fSlab = 0, fLeg = 0;
      if (slabFirst) { fSlab = runFoundingSlab(); fLeg = runFoundingLegacy(); }
      else { fLeg = runFoundingLegacy(); fSlab = runFoundingSlab(); }
      foundingSlabMs += fSlab;
      foundingLegacyMs += fLeg;
      foundingDiffs.push(fLeg - fSlab);

      // Workload 2: Dense catalog (384 ops, 384 eligible)
      const runDenseSlab = (): number => {
        const t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < ITERS_SINGLE; i++) {
          const r = rankCrystalOperators(denseIdx, SAMPLE_QUERIES[i & 7], 'c11', 5);
          acc += r.length;
        }
        const dt = performance.now() - t0;
        assert.ok(acc > 0);
        return dt;
      };
      const runDenseLegacy = (): number => {
        const t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < ITERS_SINGLE; i++) {
          const r = rankCrystalOperatorsLegacy(denseIdx, SAMPLE_QUERIES[i & 7], 'c11', 5);
          acc += r.length;
        }
        const dt = performance.now() - t0;
        assert.ok(acc > 0);
        return dt;
      };
      let dSlab = 0, dLeg = 0;
      if (slabFirst) { dSlab = runDenseSlab(); dLeg = runDenseLegacy(); }
      else { dLeg = runDenseLegacy(); dSlab = runDenseSlab(); }
      denseSlabMs += dSlab;
      denseLegacyMs += dLeg;
      denseDiffs.push(dLeg - dSlab);

      // Workload 3: N2 zero-copy shared-slab 16-hypothesis batch on 384-op catalog
      const runBatchSlab = (): number => {
        const t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < ITERS_BATCH; i++) {
          const b = rankCrystalOperatorsBatch(denseIdx, batchHyps, 5);
          acc += b.hypotheses.length;
        }
        const dt = performance.now() - t0;
        assert.equal(acc, ITERS_BATCH * batchHyps.length);
        return dt;
      };
      const runBatchLegacy = (): number => {
        const t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < ITERS_BATCH; i++) {
          for (let h = 0; h < batchHyps.length; h++) {
            const r = rankCrystalOperatorsLegacy(denseIdx, batchHyps[h].query, batchHyps[h].preferredLang, 5);
            acc += r.length;
          }
        }
        const dt = performance.now() - t0;
        assert.ok(acc > 0);
        return dt;
      };
      let bSlab = 0, bLeg = 0;
      if (slabFirst) { bSlab = runBatchSlab(); bLeg = runBatchLegacy(); }
      else { bLeg = runBatchLegacy(); bSlab = runBatchSlab(); }
      batchSlabMs += bSlab;
      batchLegacyMs += bLeg;
      batchDiffs.push(bLeg - bSlab);
    }

    // Measure peak RSS ratio & per-query heap allocation reduction (zero hot-loop malloc)
    const rssAfterBench = process.memoryUsage().rss;
    const waveRssBefore = process.memoryUsage().rss;
    let peakRss = waveRssBefore;
    for (let i = 0; i < 400; i++) {
      rankCrystalOperators(denseIdx, SAMPLE_QUERIES[i & 7], 'c11', 5);
      if ((i & 63) === 63) {
        const r = process.memoryUsage().rss;
        if (r > peakRss) peakRss = r;
      }
    }
    const peakRssRatio = peakRss / waveRssBefore;

    // Measure heap bytes allocated per query across 5 bursts of 32 queries (median of positive deltas)
    const measureHeapBytesPerQuery = (fn: () => void): number => {
      const samples: number[] = [];
      for (let rep = 0; rep < 7; rep++) {
        const h0 = process.memoryUsage().heapUsed;
        for (let k = 0; k < 32; k++) fn();
        const dh = process.memoryUsage().heapUsed - h0;
        if (dh > 0) samples.push(dh / 32);
      }
      if (samples.length === 0) return 0;
      samples.sort((a, b) => a - b);
      return samples[Math.floor(samples.length / 2)];
    };
    const slabAllocBytesPerQuery = measureHeapBytesPerQuery(() => {
      rankCrystalOperators(denseIdx, SAMPLE_QUERIES[0], 'c11', 5);
    });
    const legacyAllocBytesPerQuery = measureHeapBytesPerQuery(() => {
      rankCrystalOperatorsLegacy(denseIdx, SAMPLE_QUERIES[0], 'c11', 5);
    });
    const allocReductionRatio =
      slabAllocBytesPerQuery > 0 ? legacyAllocBytesPerQuery / slabAllocBytesPerQuery : 0;

    const wFounding = wilcoxonSignedRankOneSidedP(foundingDiffs);
    const wDense = wilcoxonSignedRankOneSidedP(denseDiffs);
    const wBatch = wilcoxonSignedRankOneSidedP(batchDiffs);
    const holmP = holmBonferroni([wFounding.pValue, wDense.pValue, wBatch.pValue]);

    const foundingSpeedup = foundingLegacyMs / foundingSlabMs;
    const denseSpeedup = denseLegacyMs / denseSlabMs;
    const batchSpeedup = batchLegacyMs / batchSlabMs;

    console.log(
      JSON.stringify({
        benchmark: 'w3_crystal_slab_paired_interleaved',
        trials: N_TRIALS,
        founding_350ops: {
          slab_us_per_query: Number(((foundingSlabMs * 1000) / (N_TRIALS * ITERS_SINGLE)).toFixed(2)),
          legacy_us_per_query: Number(((foundingLegacyMs * 1000) / (N_TRIALS * ITERS_SINGLE)).toFixed(2)),
          speedup_x: Number(foundingSpeedup.toFixed(2)),
          wilcoxon_p: Number(wFounding.pValue.toExponential(3)),
          holm_p: Number(holmP[0].toExponential(3)),
        },
        dense_384ops: {
          slab_us_per_query: Number(((denseSlabMs * 1000) / (N_TRIALS * ITERS_SINGLE)).toFixed(2)),
          legacy_us_per_query: Number(((denseLegacyMs * 1000) / (N_TRIALS * ITERS_SINGLE)).toFixed(2)),
          speedup_x: Number(denseSpeedup.toFixed(2)),
          wilcoxon_p: Number(wDense.pValue.toExponential(3)),
          holm_p: Number(holmP[1].toExponential(3)),
        },
        n2_batch_16x384ops: {
          slab_ms_per_batch: Number((batchSlabMs / (N_TRIALS * ITERS_BATCH)).toFixed(3)),
          legacy_ms_per_batch: Number((batchLegacyMs / (N_TRIALS * ITERS_BATCH)).toFixed(3)),
          speedup_x: Number(batchSpeedup.toFixed(2)),
          wilcoxon_p: Number(wBatch.pValue.toExponential(3)),
          holm_p: Number(holmP[2].toExponential(3)),
        },
        memory: {
          rss_before_mb: Number((rssBefore / 1048576).toFixed(2)),
          rss_after_mb: Number((rssAfterBench / 1048576).toFixed(2)),
          peak_rss_ratio: Number(peakRssRatio.toFixed(4)),
          slab_alloc_bytes_per_query: Math.round(slabAllocBytesPerQuery),
          legacy_alloc_bytes_per_query: Math.round(legacyAllocBytesPerQuery),
          alloc_reduction_x: Number(allocReductionRatio.toFixed(2)),
        },
      }),
    );

    assert.ok(foundingSpeedup >= 3.0, `expected >= 3.0x speedup on founding 350-op crystal, got ${foundingSpeedup.toFixed(2)}x`);
    assert.ok(denseSpeedup >= 5.0, `expected >= 5.0x speedup on dense 384-op crystal, got ${denseSpeedup.toFixed(2)}x`);
    assert.ok(batchSpeedup >= 5.0, `expected >= 5.0x speedup on N2 16-hypothesis batch, got ${batchSpeedup.toFixed(2)}x`);
    assert.ok(holmP[0] < 0.01, `founding Holm-Bonferroni p=${holmP[0]} must be < 0.01`);
    assert.ok(holmP[1] < 0.01, `dense Holm-Bonferroni p=${holmP[1]} must be < 0.01`);
    assert.ok(holmP[2] < 0.01, `batch Holm-Bonferroni p=${holmP[2]} must be < 0.01`);
    assert.ok(
      peakRssRatio <= CRYSTAL_SLAB_ROOFLINE_CONTRACT.maxPeakRssRatio,
      `expected peak_rss_ratio <= 1.05, got ${peakRssRatio.toFixed(4)}`,
    );
    assert.ok(
      allocReductionRatio >= 3.0,
      `expected >= 3.0x per-query heap allocation reduction, got ${allocReductionRatio.toFixed(2)}x`,
    );
  });

  it('negative_control: crystal slab rejects uint32 payload overflow, trailing slab bytes, and malformed batch sub-queries', async () => {
    const wasmBytes = new Uint8Array(readFileSync(WASM_PATH));
    const wasmCore = await loadSoftspaceCoreWasm({ wasmBytes });
    const jsCore = await loadSoftspaceCoreWasm({ forceFallback: true });
    const unpacked = unpackIdentityCrystal(new Uint8Array(readFileSync(FOUNDING_CRYSTAL_PATH)));
    assert.ok(unpacked);
    const graph = buildCrystalGraphIndex(unpacked);
    const slabIdx = buildCrystalSlabIndex(graph);
    assert.ok(slabIdx);
    const wire = slabIdx.wireBytes;

    for (const core of [wasmCore, jsCore]) {
      // M5: trailing unauthenticated byte on wire must be rejected
      const trailed = new Uint8Array(wire.length + 1);
      trailed.set(wire, 0);
      assert.equal(core.crystalSlabInit(trailed), false, `trailing byte must fail (${core.backend})`);
      assert.equal(core.crystalSlabInit(wire), true, `valid wire must load (${core.backend})`);

      // MAJOR-1: payload_u16_count = 0x80000000 (uint32 * 2 wraparound) must fail closed
      const qOverflow = new Uint8Array(SS_CSLAB_QUERY_HDR_BYTES);
      const qdv = new DataView(qOverflow.buffer);
      qdv.setUint32(276, 1, true);           // q_group_count = 1
      qdv.setUint32(280, 0x80000000, true);  // payload_u16_count * 2 wraps uint32 to 0!
      core.ioView.set(qOverflow, 0);
      assert.equal(core.crystalSlabQueryInPlace(qOverflow.length, 5, 0), 0, `uint32 overflow query must fail (${core.backend})`);

      // MAJOR-3: batch containing one valid query + one truncated malformed sub-query must fail closed (return 0)
      const qValid = new Uint8Array(SS_CSLAB_QUERY_HDR_BYTES);
      new DataView(qValid.buffer).setUint32(264, 0xffffffff, true);
      new DataView(qValid.buffer).setUint32(268, 0xffffffff, true);
      const qBad = new Uint8Array(64); // < 288 B header
      const tblBytes = 12; // 3 * uint32 for 2 hypotheses
      const batch = new Uint8Array(tblBytes + qValid.length + qBad.length);
      const bdv = new DataView(batch.buffer);
      bdv.setUint32(0, tblBytes, true);
      bdv.setUint32(4, tblBytes + qValid.length, true);
      bdv.setUint32(8, tblBytes + qValid.length + qBad.length, true);
      batch.set(qValid, tblBytes);
      batch.set(qBad, tblBytes + qValid.length);
      core.ioView.set(batch, 0);
      assert.equal(core.crystalSlabQueryBatchInPlace(batch.length, 2, 5, 0), 0, `malformed sub-query batch must fail closed (${core.backend})`);
    }
  });
});
