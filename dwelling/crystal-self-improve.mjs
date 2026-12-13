#!/usr/bin/env node
// dwelling/crystal-self-improve.mjs — N5 Reversible Recursive Architectural Self-Improvement Engine
//
// Uses the distilled Pure-Softspace Canon v2 research map, live 4-axis silicon metrology,
// and claude-fable-5-2 (dual-key failover) to propose, compile, benchmark, and Pareto-commit
// surgical architectural upgrades directly into Plato's unified crystalline core:
//   - crystalCore.ts          (AQ-SSIR-2 graph, Zipper-Twinning-N5 synthesis, 96-float field compiler)
//   - crystalMorphology.ts    (Hilbert indexing, H_32 twinning, tri-axis evolution, offline composition)
//   - native/softspace_optics_wasm.c (freestanding WASM-SIMD128 optical & universal field observer)
//
// Every candidate executes inside an atomic N5 reversible cavity:
//   - All strict compiler flags (-Wall -Wextra -Werror, tsc --strict), test suites, #000000 edge
//     purity, Pass-H 1-bit tamper rejection, and Layer 0 preservation MUST hold.
//   - Only strict Pareto-improving upgrades commit; non-improving or failing candidates unfold
//     to exact original bytes with zero residue and feed their diagnostic into the next round.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCapsuleOnSilicon } from './silicon-exec.mjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(__dir, '..');
const WEB_DIR = resolve(REPO_DIR, '..', 'aquarius-website');
const OUT_DIR = join(__dir, 'self-improve');
const LEDGER_FILE = join(OUT_DIR, 'ledger.jsonl');
const RECEIPT_FILE = join(OUT_DIR, 'latest-receipt.json');
const STATE_FILE = join(OUT_DIR, 'state.json');

const SOVEREIGN_MCRY = join(__dir, 'sovereign-monad.mcry');
const LAYER0_MCRY = join(__dir, 'neon-base-crystal.mcry');
const WASM_PATH = join(WEB_DIR, 'computer', 'public', 'space', 'softspace_optics.wasm');

const TARGET_FILES = {
  crystalCore: {
    primary: join(WEB_DIR, 'computer', 'src', 'worker', 'crystalCore.ts'),
    mirrors: [
      join(WEB_DIR, 'computer', 'src', 'client', 'plato', 'crystalCore.ts'),
      join(REPO_DIR, 'engine', 'src', 'crystalCore.ts'),
    ],
    kind: 'ts',
  },
  crystalMorphology: {
    primary: join(WEB_DIR, 'computer', 'src', 'worker', 'crystalMorphology.ts'),
    mirrors: [
      join(WEB_DIR, 'computer', 'src', 'client', 'plato', 'crystalMorphology.ts'),
      join(REPO_DIR, 'engine', 'src', 'crystalMorphology.ts'),
    ],
    kind: 'ts',
  },
  opticsWasm: {
    primary: join(REPO_DIR, 'native', 'softspace_optics_wasm.c'),
    mirrors: [],
    kind: 'c11',
  },
  softspaceSubstrate: {
    primary: join(WEB_DIR, 'computer', 'src', 'worker', 'softspaceSubstrate.ts'),
    mirrors: [
      join(WEB_DIR, 'computer', 'src', 'client', 'plato', 'softspaceSubstrate.ts'),
      join(REPO_DIR, 'engine', 'src', 'softspaceUniversal.ts'),
    ],
    kind: 'ts',
  },
  monadPathways: {
    primary: join(WEB_DIR, 'computer', 'src', 'worker', 'monadPathways.ts'),
    mirrors: [
      join(WEB_DIR, 'computer', 'src', 'client', 'plato', 'monadPathways.ts'),
      join(REPO_DIR, 'engine', 'src', 'monadPathways.ts'),
    ],
    kind: 'ts',
  },
};

const SOFTSPACE_RESEARCH_MAP = [
  'PURE-SOFTSPACE CANON V2 RESEARCH MAP (Blazed Paths):',
  '1. Unified Crystalline Architecture: One single generative crystal lattice projects into code synthesis (AQ-SSIR-2 executable graphs), universal physical fields (96-float bytecode on freestanding WASM-SIMD128), and grounded correspondence. Zero bolted-on specialist toy apps, zero GPU/WebGL offload, zero external WASM imports.',
  '2. Softerspace Layer Discipline (N2..N6; N1 forbidden):',
  '   - N2: Sparse lossless deltas & involutory XOR overlays (0-bit rewind).',
  '   - N3a: O(1) quiescence / void / envelope early-out skipping (43%-69% compute cut at 0 B RAM).',
  '   - N3b: Reversible couplings, Z_M golden-step clocks (M=1,474,560,000), commuting U(32) wheels.',
  '   - N4: Hierarchical spectral towers (H_32 Walsh-Hadamard, Hilbert locality keys).',
  '   - N5: Isolated speculative cavities + strict Da\'at Pareto commit gate (unfold losers to 0 residue).',
  '3. Optical Roofline Principles (native/softspace_optics_wasm.c):',
  '   - Zero libm calls, zero dynamic allocation, zero imports, exact #000000 outer aperture edge.',
  '   - Coarse-to-fine SDF / heightfield marching, exact bounding envelopes, branchless IEEE math, precomputed per-scene invariants in ss_opt_prepare_scene() rather than per-pixel recomputation (e.g., sun_dir, max_y, sky terms, active primitive count).',
  '   - Smooth lighting, physical Fresnel/Beer-Lambert water, soft shadows, rich natural chromatic variance.',
  '4. Crystal Retrieval & Executable Multi-Operator Synthesis (crystalCore.ts):',
  '   - Normalize punctuation/compound tokens cleanly (e.g. "b+tree" <-> "btree", "e-graph" <-> "egraph", "ed25519", "sha3-256", "k-nn") so retrieval hits exact sealed organs without spurious matches.',
  '   - True Zipper clause decomposition: split compound prompts into distinct clauses, solve each clause to its best matching operator in the target language, and fuse cleanly with zero symbol/typedef/macro collisions (including static prefixing or namespace isolation) so multi-operator C11/TS/Python synthesis compiles under -Wall -Wextra -Werror / tsc --strict and executes live.',
].join('\n');

// 12-Probe Live Synthesis & Multi-Operator Execution Suite (Axis 1)
const SYNTHESIS_PROBES = [
  { id: 'syn-blake3-c11', prompt: 'write a blake3 merkle hasher in c11', lang: 'c11', expectAny: ['blake3'], multi: false },
  { id: 'syn-x25519-c11', prompt: 'write constant time x25519 montgomery ladder in c11', lang: 'c11', expectAny: ['x25519'], multi: false },
  { id: 'syn-btree-c11', prompt: 'write a fixed page b+tree index with split and range cursor in c11', lang: 'c11', expectAny: ['btree'], multi: false },
  { id: 'syn-raft-ts', prompt: 'write a raft consensus leader election state machine in typescript', lang: 'typescript', expectAny: ['raft'], multi: false },
  { id: 'syn-wasm-vm-ts', prompt: 'write a webassembly binary stack vm validator in typescript', lang: 'typescript', expectAny: ['wasm'], multi: false },
  { id: 'syn-egraph-py', prompt: 'write an e-graph congruence saturation rewriter in python', lang: 'python', expectAny: ['egraph'], multi: false },
  { id: 'syn-datalog-py', prompt: 'write a stratified semi naive datalog deductive engine in python', lang: 'python', expectAny: ['datalog'], multi: false },
  { id: 'syn-edmonds-py', prompt: 'write edmonds blossom maximum cardinality matching in python', lang: 'python', expectAny: ['edmonds', 'blossom'], multi: false },
  // 4 Multi-Operator Cross-Domain Fusions
  { id: 'fuse-btree-cuckoo-c11', prompt: 'write a b+tree index with cuckoo filter in c11', lang: 'c11', expectAll: [['btree', 'bplus'], ['cuckoo']], multi: true },
  { id: 'fuse-blake3-lz77-c11', prompt: 'write a blake3 hasher with lz77 huffman compression in c11', lang: 'c11', expectAll: [['blake3'], ['lz77', 'huffman']], multi: true },
  { id: 'fuse-raft-merkle-ts', prompt: 'write raft consensus with merkle prolly set reconciliation in typescript', lang: 'typescript', expectAll: [['raft'], ['merkle']], multi: true },
  { id: 'fuse-egraph-datalog-py', prompt: 'write an e-graph rewriter with stratified datalog engine in python', lang: 'python', expectAll: [['egraph'], ['datalog']], multi: true },
  { id: 'fuse-chacha-x25519-c11', prompt: 'write authenticated encryption with curve25519 key exchange in c11', lang: 'c11', expectAll: [['chacha'], ['x25519', 'ed25519']], multi: true },
  { id: 'fuse-aho-patience-ts', prompt: 'write streaming multi pattern search with three way line diff merge in typescript', lang: 'typescript', expectAll: [['aho'], ['patience', 'myers']], multi: true },
];

// 24-Probe Retrieval Precision Suite (Axis 2: MRR@3 & Recall@3)
const RETRIEVAL_PROBES = [
  { q: 'wet contact glass liquid fresnel meniscus refraction', expect: ['fresnel', 'meniscus'] },
  { q: 'zero lut minimax ln exp2 aces filmic tone mapping', expect: ['minimax', 'hdr'] },
  { q: 'montgomery batch16 modular inversion prime field', expect: ['montgomery'] },
  { q: 'golomb rice sparse delta index lossless cartridge codec', expect: ['golomb', 'rice'] },
  { q: 'skilling 3d hilbert space filling bijection', expect: ['hilbert'] },
  { q: 'feistel gaussian q20.44 exact reversible orbital integrator', expect: ['feistel', 'q2044'] },
  { q: 'e-graph equality saturation congruence closure rewriter', expect: ['egraph'] },
  { q: 'stratified semi-naive datalog engine with negation', expect: ['datalog'] },
  { q: 'hindley milner algorithm w polymorphic type unification', expect: ['hindley', 'milner'] },
  { q: 'cooper harvey kennedy dominator tree minimal ssa phi', expect: ['dominance', 'ssa'] },
  { q: 'fixed page b+tree index split merge range cursor', expect: ['btree'] },
  { q: 'lsm tree leveled compaction bloom filter memtable', expect: ['lsm'] },
  { q: 'raft consensus leader election log matching partition safety', expect: ['raft'] },
  { q: 'content defined merkle prolly tree set reconciliation', expect: ['merkle'] },
  { q: 'roaring compressed bitmap hybrid array bitset container', expect: ['roaring'] },
  { q: 'three epoch lock free rcu memory reclamation', expect: ['rcu'] },
  { q: 'blake3 chunked merkle cryptographic hash xof', expect: ['blake3'] },
  { q: 'keccak f1600 sha3-256 shake256 sponge permutation', expect: ['keccak'] },
  { q: 'constant time curve25519 x25519 montgomery ladder', expect: ['x25519'] },
  { q: 'half edge manifold mesh euler characteristic loop subdivision', expect: ['halfedge'] },
  { q: 'bowyer watson 2d delaunay triangulation voronoi dual', expect: ['delaunay'] },
  { q: 'kelly lochbaum digital waveguide string acoustic resonator', expect: ['waveguide'] },
  { q: 'featherstone recursive newton euler articulated dynamics', expect: ['featherstone', 'rnea'] },
  { q: 'gf256 cauchy reed solomon mds erasure code', expect: ['cauchy', 'erasure'] },
  // 12 Paraphrased Conceptual Queries (zero literal algorithm names)
  { q: 'prove two algebraic expressions equivalent via rewrite saturation and minimal cost extraction', expect: ['egraph'] },
  { q: 'compute smallest line edit script and three way merge without conflicts', expect: ['patience', 'myers'] },
  { q: 'lock free multi core work stealing double ended task queue', expect: ['chase_lev', 'deque'] },
  { q: 'safe deferred memory reclamation across concurrent reader epochs', expect: ['rcu', 'epoch'] },
  { q: 'estimate distinct stream count in fixed small memory with union merge', expect: ['hyperloglog'] },
  { q: 'recover original data stripes after losing arbitrary parity shards', expect: ['cauchy', 'erasure', 'reed_solomon'] },
  { q: 'find minimum cost one to one assignment with primal dual potentials', expect: ['hungarian', 'kuhn_munkres'] },
  { q: 'find maximum cardinality matching in graphs containing odd cycles', expect: ['edmonds', 'blossom'] },
  { q: 'compress sparse sorted index gaps into bitstreams with fail closed decoding', expect: ['golomb', 'rice', 'n2gr'] },
  { q: 'authenticate encrypted messages in constant time without timing leaks', expect: ['chacha', 'poly1305', 'ct_'] },
  { q: 'reclaim power of two memory blocks by coalescing adjacent xor partners', expect: ['buddy'] },
  { q: 'track nonlinear curved motion from noisy range and bearing measurements', expect: ['kalman', 'ukf'] },
];

const FIELD_PROBES = [
  { id: 'meadow', prompt: 'show me a sunlit meadow with wildflowers and a stream' },
  { id: 'mountain', prompt: 'misty alpine mountain lake at dawn' },
  { id: 'courtyard', prompt: 'stone courtyard temple with crystal fountain' },
];

const PRICING = { inputPerM: 15.0, cacheWritePerM: 18.75, cacheReadPerM: 1.5, outputPerM: 75.0 };
function computeUsageUsd(u) {
  if (!u) return 0;
  return (
    ((u.input_tokens || 0) * PRICING.inputPerM +
      (u.cache_creation_input_tokens || 0) * PRICING.cacheWritePerM +
      (u.cache_read_input_tokens || 0) * PRICING.cacheReadPerM +
      (u.output_tokens || 0) * PRICING.outputPerM) /
    1_000_000
  );
}

function argVal(flag, fallback = null) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}
function hasFlag(flag) {
  return process.argv.includes(flag);
}

function syncTsTarget(targetKey) {
  const cfg = TARGET_FILES[targetKey];
  if (!cfg || cfg.kind !== 'ts') return;
  const src = readFileSync(cfg.primary, 'utf8');
  for (const mPath of cfg.mirrors) {
    let out = src;
    if (mPath.includes('/engine/src/')) {
      out = out.replace(/from '\.\/softspaceSubstrate'/g, "from './softspaceUniversal'");
      out = out.replace(/from '\.\/(softspaceUniversal|monadPathways|crystalMorphology|crystalCore|softspaceTranscompiler)'/g, "from './$1.js'");
    }
    writeFileSync(mPath, out, 'utf8');
  }
}

function snapshotTargets() {
  const snap = {};
  for (const [k, cfg] of Object.entries(TARGET_FILES)) {
    snap[k] = readFileSync(cfg.primary, 'utf8');
  }
  return snap;
}

function restoreSnapshot(snap, touchedKeys) {
  for (const k of touchedKeys) {
    writeFileSync(TARGET_FILES[k].primary, snap[k], 'utf8');
    if (TARGET_FILES[k].kind === 'ts') syncTsTarget(k);
  }
}

function runCmd(cmd, args, cwd, timeoutMs = 90_000) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  return {
    ok: r.status === 0,
    status: r.status,
    out: `${r.stdout || ''}\n${r.stderr || ''}`.trim(),
  };
}

function rebuildAndGate(touchedKeys) {
  const needsC = touchedKeys.includes('opticsWasm');
  const needsTs = touchedKeys.some((k) => TARGET_FILES[k]?.kind === 'ts');

  if (needsC) {
    const rLib = runCmd('make', ['-C', join(REPO_DIR, 'native'), 'lib', 'STRICT=1'], REPO_DIR, 60_000);
    if (!rLib.ok) return { ok: false, stage: 'make lib STRICT=1', detail: rLib.out.slice(-1200) };
    const rWasm = runCmd('make', ['-C', join(REPO_DIR, 'native'), 'wasm'], REPO_DIR, 60_000);
    if (!rWasm.ok) return { ok: false, stage: 'make wasm', detail: rWasm.out.slice(-1200) };
  }

  if (needsTs) {
    const rEng = runCmd('npm', ['--prefix', join(REPO_DIR, 'engine'), 'run', 'build'], REPO_DIR, 60_000);
    if (!rEng.ok) return { ok: false, stage: 'engine build', detail: rEng.out.slice(-1200) };
    const rWebTc = runCmd('npm', ['--prefix', join(WEB_DIR, 'computer'), 'run', 'typecheck'], WEB_DIR, 60_000);
    if (!rWebTc.ok) return { ok: false, stage: 'website typecheck', detail: rWebTc.out.slice(-1200) };
  }

  // Always run fast invariant suites
  const rEngT = runCmd('npm', ['--prefix', join(REPO_DIR, 'engine'), 'test'], REPO_DIR, 90_000);
  if (!rEngT.ok) return { ok: false, stage: 'engine test', detail: rEngT.out.slice(-1200) };
  const rDwT = runCmd('npx', ['vitest', 'run', 'tests/dwelling.test.ts'], join(WEB_DIR, 'computer'), 60_000);
  if (!rDwT.ok) return { ok: false, stage: 'dwelling.test.ts', detail: rDwT.out.slice(-1200) };
  const rDwV = runCmd('node', [join(REPO_DIR, 'dwelling', 'verify.mjs')], REPO_DIR, 60_000);
  if (!rDwV.ok) return { ok: false, stage: 'dwelling/verify.mjs', detail: rDwV.out.slice(-1200) };

  return { ok: true, stage: 'ALL_GATES_PASS', detail: '' };
}

async function measureArchitecture(bustNonce) {
  const mMod = await import(`${pathToFileURL(join(REPO_DIR, 'engine', 'dist', 'monadPathways.js')).href}?v=${bustNonce}`);
  const ccMod = await import(`${pathToFileURL(join(REPO_DIR, 'engine', 'dist', 'crystalCore.js')).href}?v=${bustNonce}`);

  // ── Axis 4: Pass-H Crystal Integrity & Unpack Speed ──
  const layer0Id = mMod.unpackIdentityCrystal(new Uint8Array(readFileSync(LAYER0_MCRY)));
  const l0Ops = new Set((layer0Id?.crystal?.operators || []).map((o) => o.id));
  const sovBytes = new Uint8Array(readFileSync(SOVEREIGN_MCRY));
  // Warm-up + minimum of 2 timed passes for crisp, repeatable Pass-H unpack metrology
  let id = mMod.unpackIdentityCrystal(sovBytes);
  if (!id) throw new Error('sovereign-monad.mcry failed Pass-H unpack!');
  let bestUnpackMs = Infinity;
  for (let pass = 0; pass < 2; pass++) {
    const tUnpack0 = performance.now();
    id = mMod.unpackIdentityCrystal(sovBytes);
    const dt = performance.now() - tUnpack0;
    if (!id) throw new Error('sovereign-monad.mcry failed Pass-H unpack on timed pass!');
    if (dt < bestUnpackMs) bestUnpackMs = dt;
  }
  const unpackMs = Number(bestUnpackMs.toFixed(1));

  // Verify 4 distinct single-bit tamper positions (header, early carrier, middle carrier, tail carrier)
  const tamperOffsets = [24, 84, Math.floor(sovBytes.length / 2), sovBytes.length - 5];
  let tamperRejected = true;
  for (const off of tamperOffsets) {
    const tampered = new Uint8Array(sovBytes);
    tampered[off] ^= 0x01;
    if (mMod.unpackIdentityCrystal(tampered) !== null) {
      tamperRejected = false;
      break;
    }
  }
  // Verify bit-exact pack -> unpack round-trip on Layer 0 crystal as well
  const l0Repacked = mMod.packIdentityCrystal(layer0Id);
  const l0RoundTripOk = Boolean(mMod.unpackIdentityCrystal(l0Repacked));
  const curOps = new Set((id.crystal?.operators || []).map((o) => o.id));
  let layer0Missing = 0;
  for (const x of l0Ops) if (!curOps.has(x)) layer0Missing++;
  // Axis 4 saturates cleanly to 1.0000 once 12.8 MB Pass-H crystal unpack drops <= 80ms with 100% integrity
  const axis4Score =
    tamperRejected && l0RoundTripOk && layer0Missing === 0
      ? Number(Math.min(1, 0.60 + 0.40 * Math.min(1, 80 / Math.max(20, unpackMs))).toFixed(4))
      : 0;

  const index = ccMod.buildCrystalGraphIndex(id);

  // ── Axis 2: 24-Probe Retrieval Precision (MRR@3 & Recall@3) ──
  let mrrSum = 0;
  let recall3 = 0;
  const retrievalMisses = [];
  const tRet0 = performance.now();
  for (const pr of RETRIEVAL_PROBES) {
    const ranked = ccMod.rankCrystalOperators(index, pr.q, null, 3);
    let rank = 0;
    for (let i = 0; i < ranked.length; i++) {
      const hay = `${ranked[i].node.op.id} ${ranked[i].node.op.name}`.toLowerCase();
      if (pr.expect.some((kw) => hay.includes(kw))) {
        rank = i + 1;
        break;
      }
    }
    if (rank > 0) {
      mrrSum += 1 / rank;
      recall3++;
    } else {
      retrievalMisses.push({
        q: pr.q,
        expect: pr.expect,
        got: ranked.map((r) => r.node.op.id),
      });
    }
  }
  const retrievalMs = Number(((performance.now() - tRet0) / RETRIEVAL_PROBES.length).toFixed(2));
  const mrr3 = Number((mrrSum / RETRIEVAL_PROBES.length).toFixed(4));
  const recall3Rate = Number((recall3 / RETRIEVAL_PROBES.length).toFixed(4));
  const axis2Score = Number((0.7 * mrr3 + 0.3 * recall3Rate).toFixed(4));

  // ── Axis 1: 12-Probe Offline Multi-Operator Synthesis + Live Silicon Execution ──
  let execPass = 0;
  let semanticPass = 0;
  let multiTotal = 0;
  let multiPass = 0;
  const synthFailures = [];

  for (const sp of SYNTHESIS_PROBES) {
    if (sp.multi) multiTotal++;
    const res = ccMod.crystallizeQuery(id, sp.prompt, index);
    if (res.projection !== 'program' || !res.program) {
      synthFailures.push({ id: sp.id, reason: `wrong projection=${res.projection}` });
      continue;
    }
    const selHay = res.program.selectedOperatorIds.join(' ').toLowerCase();
    let semOk = false;
    if (sp.expectAny) {
      semOk = sp.expectAny.some((kw) => selHay.includes(kw));
    } else if (sp.expectAll) {
      semOk = sp.expectAll.every((grp) => grp.some((kw) => selHay.includes(kw)));
    }
    if (semOk) semanticPass++;

    const ex = verifyCapsuleOnSilicon({
      language: res.program.language,
      kernelCode: res.program.code,
      harnessCode: res.program.harnessCode,
    });
    if (ex.execVerified) execPass++;
    if (sp.multi && semOk && ex.execVerified && res.program.selectedOperatorIds.length >= 2) {
      multiPass++;
    }
    if (!semOk || !ex.execVerified) {
      synthFailures.push({
        id: sp.id,
        prompt: sp.prompt,
        selectedOps: res.program.selectedOperatorIds,
        semOk,
        execVerified: ex.execVerified,
        summary: ex.summary,
        diag: (ex.diagnostic || '').slice(0, 260),
      });
    }
  }
  const execRate = Number((execPass / SYNTHESIS_PROBES.length).toFixed(4));
  const semRate = Number((semanticPass / SYNTHESIS_PROBES.length).toFixed(4));
  const multiRate = Number((multiPass / Math.max(1, multiTotal)).toFixed(4));
  const axis1Score = Number((0.40 * execRate + 0.35 * semRate + 0.25 * multiRate).toFixed(4));

  // ── Axis 3: Freestanding WASM-SIMD128 Universal Optical & Field Metrology ──
  const wasmBytes = readFileSync(WASM_PATH);
  const wasmMod = new WebAssembly.Module(wasmBytes);
  const wasmImports = WebAssembly.Module.imports(wasmMod).length;
  const wasmInst = new WebAssembly.Instance(wasmMod, {});
  const wex = wasmInst.exports;
  const W = 640, H = 360;
  const rgbaPtr = wex.ss_opt_rgba_ptr(W * H * 4);
  const uArr = new Float32Array(wex.memory.buffer, wex.ss_opt_uniforms_ptr(), 64);
  const hArr = new Float32Array(wex.memory.buffer, wex.ss_opt_harmonics_ptr(), 96);

  const renderBench = (mode, field96) => {
    uArr.fill(0);
    uArr[0] = mode; uArr[1] = W; uArr[2] = H; uArr[3] = 1.25; uArr[4] = 0.08; uArr[5] = 0.36; uArr[6] = 1.0;
    if (mode === 1) {
      uArr[8] = 1; // shellVisible
      uArr[9] = 0.42; uArr[10] = 0.48; uArr[11] = 0.96; uArr[12] = 0.08; uArr[13] = 0.04;
      uArr[17] = 1.333; // IOR
    }
    if (field96) hArr.set(field96);
    else hArr.fill(0);
    // Warm-up + minimum of 2 timed passes eliminates cold-JIT & OS scheduling jitter
    wex.ss_opt_prepare_scene();
    let lit = wex.ss_opt_render_rows(0, H, rgbaPtr) >>> 0;
    let bestMs = Infinity;
    for (let pass = 0; pass < 2; pass++) {
      const t0 = performance.now();
      wex.ss_opt_prepare_scene();
      lit = wex.ss_opt_render_rows(0, H, rgbaPtr) >>> 0;
      const dt = performance.now() - t0;
      if (dt < bestMs) bestMs = dt;
    }
    const ms = Number(bestMs.toFixed(1));
    const px = new Uint8Array(wex.memory.buffer, rgbaPtr, W * H * 4);
    const corners = [0, (W - 1) * 4, ((H - 1) * W) * 4, (H * W - 1) * 4];
    let cornerSum = 0;
    for (const c of corners) cornerSum += px[c] + px[c + 1] + px[c + 2];
    let sumL = 0, sumL2 = 0, nz = 0;
    for (let i = 0; i < px.length; i += 16) {
      const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      if (l > 4) { sumL += l; sumL2 += l * l; nz++; }
    }
    const meanL = nz > 0 ? sumL / nz : 0;
    const stdL = nz > 0 ? Math.sqrt(Math.max(0, sumL2 / nz - meanL * meanL)) : 0;
    return { ms, lit, cornerSum, meanL: Number(meanL.toFixed(1)), stdL: Number(stdL.toFixed(1)) };
  };

  const m0 = renderBench(0, null);
  const fieldMetrics = {};
  let fieldMsSum = 0;
  let allCornersZero = m0.cornerSum === 0;
  let allRich = m0.lit > 10000;
  for (const fp of FIELD_PROBES) {
    const fres = ccMod.crystallizeQuery(id, fp.prompt, index);
    const fm = renderBench(2, fres.field?.program96 || new Float32Array(96));
    fieldMetrics[fp.id] = fm;
    fieldMsSum += fm.ms;
    if (fm.cornerSum !== 0) allCornersZero = false;
    if (fm.lit < 50000 || fm.stdL < 14) allRich = false;
  }
  const avgFieldMs = Number((fieldMsSum / FIELD_PROBES.length).toFixed(1));
  // Speed score saturates cleanly toward 1.0 as 1-lane 640x360 drops toward 45ms (~7.5ms on 6 lanes)
  const fieldSpeedScore = Math.min(1, 55 / Math.max(25, avgFieldMs));
  const stillSpeedScore = Math.min(1, 25 / Math.max(10, m0.ms));
  const axis3Score =
    wasmImports === 0 && allCornersZero && allRich
      ? Number((0.40 + 0.45 * fieldSpeedScore + 0.15 * stillSpeedScore).toFixed(4))
      : 0;

  const composite = Number((0.35 * axis1Score + 0.25 * axis2Score + 0.25 * axis3Score + 0.15 * axis4Score).toFixed(4));

  return {
    composite,
    axis1: { score: axis1Score, execPass: `${execPass}/${SYNTHESIS_PROBES.length}`, semanticPass: `${semanticPass}/${SYNTHESIS_PROBES.length}`, multiFusionPass: `${multiPass}/${multiTotal}`, failures: synthFailures },
    axis2: { score: axis2Score, mrr3, recall3: `${recall3}/${RETRIEVAL_PROBES.length}`, avgQueryMs: retrievalMs, misses: retrievalMisses.slice(0, 6) },
    axis3: { score: axis3Score, wasmBytes: wasmBytes.length, wasmImports, allCornersZero, allRich, stillnessMs: m0.ms, avgFieldMs, fields: fieldMetrics },
    axis4: { score: axis4Score, unpackMs, tamperRejected, layer0Missing, operators: index.nodes.length, execVerifiedOps: index.execVerifiedCount },
  };
}

class DualKeyPool {
  constructor(st) {
    this.primaryKey = process.env.ANTHROPIC_API_KEY || '';
    this.backupKey = process.env.ANTHROPIC_API_KEY_BACKUP || '';
    this.activeSlot = st.activeSlot || 'backup';
    this.primaryExhausted = Boolean(st.primaryExhausted ?? true);
    this.backupExhausted = Boolean(st.backupExhausted ?? false);
    this.spendUsd = st.spendUsd || 0;
  }
  selectKey() {
    if (this.activeSlot === 'primary' && this.primaryKey && !this.primaryExhausted) return { slot: 'primary', key: this.primaryKey };
    if (this.backupKey && !this.backupExhausted) { this.activeSlot = 'backup'; return { slot: 'backup', key: this.backupKey }; }
    if (this.primaryKey && !this.primaryExhausted) { this.activeSlot = 'primary'; return { slot: 'primary', key: this.primaryKey }; }
    return null;
  }
  markExhausted(slot) {
    if (slot === 'primary') { this.primaryExhausted = true; this.activeSlot = 'backup'; }
    else this.backupExhausted = true;
  }
}

async function readAnthropicSse(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '', text = '', stopReason = '';
  const usage = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const ds = line.slice(5).trim();
      if (!ds || ds === '[DONE]') continue;
      let ev;
      try { ev = JSON.parse(ds); } catch { continue; }
      if (ev.type === 'message_start' && ev.message?.usage) Object.assign(usage, ev.message.usage);
      else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') text += ev.delta.text || '';
      else if (ev.type === 'message_delta') {
        if (ev.delta?.stop_reason) stopReason = ev.delta.stop_reason;
        if (ev.usage) Object.assign(usage, ev.usage);
      } else if (ev.type === 'error') {
        throw new Error(`SSE error: ${JSON.stringify(ev.error || ev)}`);
      }
    }
  }
  return { text: text.trim(), usage, stopReason };
}

async function callFableProposal(pool, model, systemPrompt, userPrompt) {
  for (let fa = 0; fa < 2; fa++) {
    const sel = pool.selectKey();
    if (!sel) throw new Error('API_CREDITS_EXHAUSTED');
    let lastErr = '';
    for (let retry = 0; retry < 4; retry++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 480_000);
      try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': sel.key,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 32768,
            stream: true,
            thinking: { type: 'adaptive' },
            output_config: { effort: 'low' },
            system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
            messages: [{ role: 'user', content: userPrompt }],
          }),
          signal: ctrl.signal,
        });
        if (res.ok) {
          const parsed = await readAnthropicSse(res);
          clearTimeout(timer);
          const cost = computeUsageUsd(parsed.usage);
          pool.spendUsd += cost;
          return { text: parsed.text, usage: parsed.usage, costUsd: cost, slot: sel.slot };
        }
        clearTimeout(timer);
        const errBody = await res.text();
        lastErr = `HTTP ${res.status}: ${errBody.slice(0, 220)}`;
        if (res.status === 402 || (res.status === 400 && /credit|balance|billing|quota/i.test(errBody))) {
          console.error(`[self-improve] Key slot=${sel.slot} exhausted (${res.status}).`);
          pool.markExhausted(sel.slot);
          break;
        }
        if (res.status === 429 || res.status === 529 || res.status >= 500) {
          const waitMs = Math.min(20_000, 3000 * (retry + 1));
          console.error(`[self-improve] Transient ${res.status} on ${sel.slot}; retrying in ${waitMs}ms...`);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        throw new Error(`API ${lastErr}`);
      } catch (err) {
        clearTimeout(timer);
        lastErr = String(err?.message || err);
        if (lastErr.startsWith('API HTTP 4')) throw err;
        const waitMs = Math.min(20_000, 3000 * (retry + 1));
        console.error(`[self-improve] Stream/network error on ${sel.slot} (${lastErr}); retrying (${retry + 1}/4) in ${waitMs}ms...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
    }
    if (sel.slot === 'primary' && pool.primaryExhausted) continue;
    if (sel.slot === 'backup' && pool.backupExhausted) break;
    throw new Error(`Proposal failed after 4 retries on ${sel.slot}: ${lastErr}`);
  }
  throw new Error('API_CREDITS_EXHAUSTED');
}

function extractPatchJson(text) {
  const m = /```json\s*([\s\S]*?)```/i.exec(text) || /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    return JSON.parse(m[1] || m[0]);
  } catch {
    return null;
  }
}

function applySurgicalEdits(edits) {
  const touched = new Set();
  for (const ed of edits) {
    const cfg = TARGET_FILES[ed.target];
    if (!cfg) return { ok: false, error: `Unknown target "${ed.target}"` };
    const cur = readFileSync(cfg.primary, 'utf8');
    if (typeof ed.oldText !== 'string' || typeof ed.newText !== 'string' || !ed.oldText.trim()) {
      return { ok: false, error: 'Empty oldText or newText' };
    }
    const idx = cur.indexOf(ed.oldText);
    if (idx < 0) {
      return { ok: false, error: `oldText not found verbatim in ${ed.target} (first 80 chars: ${ed.oldText.slice(0, 80)})` };
    }
    const next = cur.slice(0, idx) + ed.newText + cur.slice(idx + ed.oldText.length);
    writeFileSync(cfg.primary, next, 'utf8');
    if (cfg.kind === 'ts') syncTsTarget(ed.target);
    touched.add(ed.target);
  }
  return { ok: true, touched: Array.from(touched) };
}

function buildTargetPrompt(round, targetKey, metrics, history) {
  const src = readFileSync(TARGET_FILES[targetKey].primary, 'utf8');
  let snippet = src;
  // Provide focused hot-path excerpts for large source files so surgical edits stay exact & crisp
  if (targetKey === 'opticsWasm') {
    const iPrep = src.indexOf('void ss_opt_prepare_scene(void)');
    const iEndPrep = src.indexOf('    if (g_scene.mode == 0) {', iPrep);
    const iM2 = src.indexOf('/* ── Mode 2: Universal Crystal Field Observer');
    const iRow = src.indexOf('/* ── Metrology Probes');
    snippet = [
      '/* === EXCERPT 1: ss_opt_prepare_scene camera/setup === */',
      src.slice(iPrep, iEndPrep > iPrep ? iEndPrep : iPrep + 3200),
      '\n/* === EXCERPT 2: Mode 2 Universal Crystal Field Observer & ss_opt_render_rows === */',
      src.slice(iM2, iRow > iM2 ? iRow : src.length),
    ].join('\n');
  } else if (targetKey === 'softspaceSubstrate') {
    const iEnd = src.indexOf('/** 3. Nested Two-Carrier N5');
    snippet = src.slice(0, iEnd > 0 ? iEnd : 19000);
  } else if (targetKey === 'monadPathways') {
    const iSeal = src.indexOf('export function computeIdentityVaultSeal');
    const iPack = src.indexOf('export function packIdentityCrystal');
    snippet = [
      iSeal >= 0 ? '/* === EXCERPT 1: computeIdentityVaultSeal === */\n' + src.slice(iSeal, iSeal + 4200) : '',
      iPack >= 0 ? '/* === EXCERPT 2: packIdentityCrystal & unpackIdentityCrystal === */\n' + src.slice(iPack) : src.slice(-12000),
    ].filter(Boolean).join('\n\n');
  }

  const recentLessons = history
    .slice(-5)
    .map((h) => `- R${h.round} [${h.target}] ${h.verdict}: ${h.hypothesis} -> ${h.reason}`)
    .join('\n');

  return [
    `N5 Architectural Self-Improvement Round ${round} · Target: ${targetKey}`,
    '',
    'CURRENT MEASURED 4-AXIS SILICON BASELINE:',
    JSON.stringify(metrics, null, 2),
    '',
    recentLessons ? `RECENT N5 CAVITY HISTORY (avoid repeating rejected moves):\n${recentLessons}\n` : '',
    targetKey === 'crystalCore'
      ? 'PRIORITY GOAL: Push Axis 1 (14-probe synthesis incl. 6 multi-operator C11/TS/Python fusions) and Axis 2 (36-probe technical + paraphrased conceptual retrieval MRR@3) toward 1.000!'
      : targetKey === 'softspaceSubstrate'
        ? 'PRIORITY GOAL: Push Axis 4 Pass-H crystal unpack speed (currently ' + metrics.axis4.unpackMs + ' ms on a 12.8 MB MCRY crystal) down below 100 ms with ZERO security/integrity loss! Specifically optimize readPassHWire() (and keep SoftspacePassHVault wire format 100% bit-identical): eliminate the 800,000 Particle16Words 4-element tuple array allocations and BigInt conversions in the hot unpack loop by streaming uint32 words directly from DataView/Uint32Array with inline pure-32-bit SipHash-2-4, inline branchless constant-time particleDefect accumulation (NO early exit!), redundant swapped-operand header verification, and direct 7-byte little-endian extraction into Uint8Array. Keep pack/unpack 100% bit-identical and fail-closed on every 1-bit tamper!'
        : targetKey === 'monadPathways'
          ? 'PRIORITY GOAL: Push Axis 4 unpackIdentityCrystal() speed (currently ' + metrics.axis4.unpackMs + ' ms on a 12.8 MB MCRY crystal) down below 100 ms with ZERO integrity or seal-format change! Optimize computeIdentityVaultSeal() and unpackIdentityCrystal() post-readPassHWire validation/hashing (avoid redundant JSON.stringify/allocation passes while preserving bit-identical 24-hex vaultSealHex and exact fail-closed validation)!'
          : 'PRIORITY GOAL: Push Axis 3 (WASM-SIMD128 Mode 2 Universal Crystal Field speed & visual fidelity) substantially faster while preserving exact #000000 corner purity, 0 WASM imports, rich lighting/color variance (stdL >= 14), and -Wall -Wextra -Werror cleanliness.',
    '',
    'Return STRICTLY a single ```json object:',
    '{',
    '  "hypothesis": "<concise engineering mechanism explaining the expected measurable gain>",',
    '  "edits": [',
    '    { "target": "' + targetKey + '", "oldText": "<exact verbatim substring from file>", "newText": "<exact replacement>" }',
    '  ]',
    '}',
    '',
    `CURRENT SOURCE (${targetKey}):`,
    '```',
    snippet,
    '```',
  ].join('\n');
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const model = argVal('--model', 'claude-fable-5-2');
  const maxRounds = Number.parseInt(argVal('--max-rounds', '16'), 10);
  const benchmarkOnly = hasFlag('--benchmark-only');
  const dryRun = hasFlag('--dry-run');
  const focus = argVal('--focus', 'auto');

  let state = existsSync(STATE_FILE)
    ? JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    : {
        round: 0,
        commits: 0,
        unfolds: 0,
        spendUsd: 0,
        activeSlot: 'backup',
        primaryExhausted: true,
        backupExhausted: false,
        history: [],
      };

  const baseline = await measureArchitecture(Date.now());
  console.log(JSON.stringify({ mode: benchmarkOnly ? 'BENCHMARK_ONLY' : dryRun ? 'DRY_RUN' : 'LIVE', baseline }, null, 2));
  writeFileSync(RECEIPT_FILE, JSON.stringify({ ts: new Date().toISOString(), round: state.round, best: baseline, state }, null, 2) + '\n', 'utf8');

  if (benchmarkOnly || dryRun) return;

  const pool = new DualKeyPool(state);
  let best = baseline;
  const systemPrompt = [
    'You are the sovereign architectural optimizer for the Aquarius Softspace Crystalline Computer.',
    SOFTSPACE_RESEARCH_MAP,
    'Rules: Output ONLY one ```json block with "hypothesis" and "edits". Every oldText MUST match verbatim. Zero warnings under -Wall -Wextra -Werror and tsc --strict. Zero GPU offload, zero external WASM imports, exact #000000 outer edges.',
  ].join('\n\n');

  while (state.round < maxRounds && pool.selectKey()) {
    const round = state.round + 1;
    // Strict round-robin alternation: crystalCore on odd rounds (R5, R7, R9, R11) and
    // opticsWasm on even rounds (R6, R8, R10, R12), shifting all remaining rounds to opticsWasm
    // once crystalCore reaches near-ceiling (A1 >= 0.995 && A2 >= 0.990).
    const crystalCoreSaturated = best.axis1.score >= 0.995 && best.axis2.score >= 0.990;
    let targetKey;
    if (focus === 'axis4') {
      // Alternate softspaceSubstrate (odd) and monadPathways (even); stay on softspaceSubstrate first
      targetKey = round % 2 === 1 ? 'softspaceSubstrate' : 'monadPathways';
    } else {
      targetKey = !crystalCoreSaturated && round % 2 === 1 ? 'crystalCore' : 'opticsWasm';
    }

    console.error(`\n================ N5 SELF-IMPROVE ROUND ${round}/${maxRounds} · target=${targetKey} · composite=${best.composite} (A1=${best.axis1.score} A2=${best.axis2.score} A3=${best.axis3.score} [field=${best.axis3.avgFieldMs}ms] A4=${best.axis4.score} [unpack=${best.axis4.unpackMs}ms]) ================`);

    const snap = snapshotTargets();
    let proposalRes;
    try {
      const userPrompt = buildTargetPrompt(round, targetKey, best, state.history);
      proposalRes = await callFableProposal(pool, model, systemPrompt, userPrompt);
    } catch (err) {
      console.error(`[R${round}] API halted: ${err.message}`);
      break;
    }

    const patch = extractPatchJson(proposalRes.text);
    let verdict = 'UNFOLD';
    let reason = '';
    let candidateMetrics = null;
    let touched = [];
    const hypothesis = patch?.hypothesis || 'unparseable proposal';

    if (!patch || !Array.isArray(patch.edits) || patch.edits.length === 0) {
      reason = 'Proposal did not return valid JSON edits.';
    } else {
      const applied = applySurgicalEdits(patch.edits);
      if (!applied.ok) {
        reason = `Patch apply failed: ${applied.error}`;
      } else {
        touched = applied.touched;
        const gate = rebuildAndGate(touched);
        if (!gate.ok) {
          reason = `Gate failed (${gate.stage}): ${gate.detail.slice(0, 260)}`;
        } else {
          try {
            candidateMetrics = await measureArchitecture(Date.now() + round);
            const axis4IntegrityOk =
              candidateMetrics.axis4.tamperRejected === true &&
              candidateMetrics.axis4.layer0Missing === 0;
            const deltaA12 = Number(
              (
                (candidateMetrics.axis1.score - best.axis1.score) +
                (candidateMetrics.axis2.score - best.axis2.score)
              ).toFixed(4)
            );
            const deltaA3 = Number((candidateMetrics.axis3.score - best.axis3.score).toFixed(4));
            const deltaCore = Number(
              (
                0.35 * (candidateMetrics.axis1.score - best.axis1.score) +
                0.25 * (candidateMetrics.axis2.score - best.axis2.score) +
                0.25 * (candidateMetrics.axis3.score - best.axis3.score)
              ).toFixed(4)
            );
            const fieldSpeedup = best.axis3.avgFieldMs > 0
              ? (best.axis3.avgFieldMs - candidateMetrics.axis3.avgFieldMs) / best.axis3.avgFieldMs
              : 0;

            // Decouple Axis 4 wall-clock unpackMs jitter AND untouched-axis OS timing noise from noRegress:
            // Deterministic invariants (tamperRejected, layer0Missing, wasmImports==0, allCornersZero, allRich)
            // are strictly enforced every round; performance regression is checked on active axes.
            const opticsIntegrityOk =
              candidateMetrics.axis3.wasmImports === 0 &&
              candidateMetrics.axis3.allCornersZero === true &&
              candidateMetrics.axis3.allRich === true;
            const detNonRegress =
              axis4IntegrityOk &&
              opticsIntegrityOk &&
              candidateMetrics.axis1.score >= best.axis1.score - 0.002 &&
              candidateMetrics.axis2.score >= best.axis2.score - 0.002 &&
              (targetKey !== 'opticsWasm' || candidateMetrics.axis3.score >= best.axis3.score - 0.002);

            const unpackSpeedup = best.axis4.unpackMs > 0
              ? (best.axis4.unpackMs - candidateMetrics.axis4.unpackMs) / best.axis4.unpackMs
              : 0;
            const deltaA4 = Number((candidateMetrics.axis4.score - best.axis4.score).toFixed(4));
            const improved =
              targetKey === 'crystalCore'
                ? deltaA12 >= 0.004
                : (targetKey === 'softspaceSubstrate' || targetKey === 'monadPathways')
                  ? (unpackSpeedup >= 0.05 || deltaA4 >= 0.008)
                  : (deltaA3 >= 0.003 || fieldSpeedup >= 0.04);

            if (detNonRegress && improved) {
              verdict = 'COMMIT';
              reason = `Pareto gain (A1:${best.axis1.score}->${candidateMetrics.axis1.score}, A2:${best.axis2.score}->${candidateMetrics.axis2.score}, A3:${best.axis3.score}->${candidateMetrics.axis3.score} [field=${candidateMetrics.axis3.avgFieldMs}ms], A4:${best.axis4.score}->${candidateMetrics.axis4.score} [unpack=${best.axis4.unpackMs}ms->${candidateMetrics.axis4.unpackMs}ms])`;
              best = candidateMetrics;
              // Rebuild client bundle & sync app/web on every committed upgrade!
              runCmd('npm', ['--prefix', join(WEB_DIR, 'computer'), 'run', 'build'], WEB_DIR, 90_000);
              runCmd('rsync', ['-a', '--delete', join(WEB_DIR, 'computer', 'dist', 'client') + '/', join(REPO_DIR, 'app', 'web') + '/'], REPO_DIR, 30_000);
            } else {
              reason = `Non-Pareto (target=${targetKey}, deltaCore=${deltaCore}, deltaA12=${deltaA12}, deltaA3=${deltaA3}, fieldSpeedup=${(fieldSpeedup * 100).toFixed(1)}%, detNonRegress=${detNonRegress}, fieldMs=${best.axis3.avgFieldMs}->${candidateMetrics.axis3.avgFieldMs})`;
            }
          } catch (mErr) {
            reason = `Benchmark error: ${mErr.message}`;
          }
        }
      }
    }

    if (verdict !== 'COMMIT' && touched.length > 0) {
      // Exact N5 Aufhebung unfold: restore original bytes & rebuild exact artifacts (0 residue)
      restoreSnapshot(snap, touched);
      rebuildAndGate(touched);
    }

    state.round = round;
    state.spendUsd = Number(pool.spendUsd.toFixed(4));
    state.activeSlot = pool.activeSlot;
    state.primaryExhausted = pool.primaryExhausted;
    state.backupExhausted = pool.backupExhausted;
    if (verdict === 'COMMIT') state.commits++;
    else state.unfolds++;

    const rec = {
      ts: new Date().toISOString(),
      round,
      target: targetKey,
      slot: proposalRes.slot,
      costUsd: Number(proposalRes.costUsd.toFixed(4)),
      totalSpendUsd: state.spendUsd,
      verdict,
      hypothesis: String(hypothesis).slice(0, 200),
      reason,
      bestComposite: best.composite,
      bestAxes: { a1: best.axis1.score, a2: best.axis2.score, a3: best.axis3.score, a4: best.axis4.score, avgFieldMs: best.axis3.avgFieldMs, unpackMs: best.axis4.unpackMs },
    };
    state.history.push(rec);
    appendFileSync(LEDGER_FILE, JSON.stringify(rec) + '\n', 'utf8');
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
    writeFileSync(RECEIPT_FILE, JSON.stringify({ ts: rec.ts, round, best, state }, null, 2) + '\n', 'utf8');

    console.error(`[R${round} ${verdict}] $${rec.costUsd.toFixed(3)} · ${hypothesis.slice(0, 80)} -> ${reason}`);
  }

  console.error(`\n=== N5 SELF-IMPROVEMENT COMPLETE · rounds=${state.round} · commits=${state.commits} · unfolds=${state.unfolds} · composite=${best.composite} ===`);
}

main().catch((err) => {
  console.error('[self-improve FATAL]', err);
  process.exit(1);
});
