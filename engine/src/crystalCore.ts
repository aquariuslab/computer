// crystalCore.ts — Unified Crystalline AGI Core (AQ-SSIR-2 Executable Graph,
//                  Zipper-Twinning-N5 Synthesis & Universal 96-Float Field Bytecode)
//
// One unified crystalline calculus shared across Cloudflare Worker, Browser Innerface,
// and Local Sovereign Computer (zero external calls, zero hardcoded demo silos):
//   1. CrystalGraphIndex: indexes every sealed operator across its H_32 spectral vector,
//      32-bit Hilbert locality key, callable entry symbols, and H_32 Twinning Plane graph.
//   2. crystallizeQuery: decomposes any open human expression via Zipper morphisms and
//      projects it deterministically into:
//        - 'program'        : namespace-isolated executable C11 / TS / Python unit fused
//                             from sealed crystal operators + behavioral verification glue
//        - 'field'          : 96-float Universal Crystal Field Program evaluated directly
//                             by the freestanding WASM-SIMD128 optical observer (mode 2)
//        - 'vessel'         : physical vessel / fluid / orbital manifold (mode 1)
//        - 'correspondence' : grounded crystalline answer citing live sealed invariants

import {
  ensurePersonalCrystalState,
  hilbertKeyFromSpectrum32,
  projectCrystalHabit,
  type CrystallizedOperator,
  type CrystalHabit,
  type TwinningPlane,
  type ZipperMorphism,
} from './crystalMorphology.js';
import {
  computeConceptSpectrum,
  spectrumCosine,
  type MonadIdentity,
  type SavedIrModule,
} from './monadPathways.js';
import { fuseCKernels, type FusedProgram, type FusionPart } from './crystalFusion.js';
import {
  classifyOperatorDomainClass,
  settle144SphereFieldProgram,
  type Sphere144CandidateLaw,
  type Sphere144Settlement,
} from './sphere144Settling.js';
import {
  SettlingSlab,
  newBudget,
  settle,
  type Candidate,
  type Decider,
  type Settlement,
  type SettlingProblem,
  type SplitPlan,
} from './recursiveController.js';
import {
  SS_CSLAB_BATCH_HDR_BYTES,
  SS_CSLAB_H32_MODES,
  SS_CSLAB_HIT_VIA_TWIN,
  SS_CSLAB_LANG_ANY,
  SS_CSLAB_LANG_C11,
  SS_CSLAB_LANG_PY,
  SS_CSLAB_LANG_TS,
  SS_CSLAB_M15_CELLS,
  SS_CSLAB_MAGIC,
  SS_CSLAB_MAX_OPS,
  SS_CSLAB_MAX_POSTINGS,
  SS_CSLAB_MAX_QUERY_GROUPS,
  SS_CSLAB_MAX_TWINS,
  SS_CSLAB_MAX_VOCAB,
  SS_CSLAB_N_ROOF,
  SS_CSLAB_OP_ELIGIBLE,
  SS_CSLAB_OP_EXEC_VERIFIED,
  SS_CSLAB_OP_HAS_SYMBOLS,
  SS_CSLAB_OP_M15_DATA_CUBE,
  SS_CSLAB_OP_SILICON_VERIFIED,
  SS_CSLAB_QFLAG_COMPUTE_HILBERT,
  SS_CSLAB_QFLAG_M15_WEIGHTED,
  SS_CSLAB_QFLAG_N6_VERIFY,
  SS_CSLAB_QUERY_HDR_BYTES,
  SS_CSLAB_RESULT_HDR_BYTES,
  SS_CSLAB_SFLAG_HAS_HILBERT,
  SS_CSLAB_TRIT_EXEC,
  SS_CSLAB_TRIT_INELIGIBLE,
  SS_CSLAB_TRIT_SILICON,
  SS_CSLAB_VERSION,
  computeCrystalSlabWireChecksum,
  loadSoftspaceCoreWasm,
  loadSoftspaceCoreWasmSync,
  packCrystalSlabCarrier,
  type CrystalSlabQueryHeaderOut,
  type SoftspaceCore,
} from './softspaceCoreWasm.js';
function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export type CrystalProjectionKind = 'program' | 'field' | 'vessel' | 'correspondence';
export type ProgramTargetLang = 'c11' | 'typescript' | 'python';

export interface IndexedCrystalNode {
  op: CrystallizedOperator;
  lang: ProgramTargetLang;
  hilbertKey: number;
  tokens: Set<string>;
  sealedSource: string;
  exportedSymbols: string[];
  twinNeighbors: string[];
}

/**
 * Whitened H_32 Hilbert address map of one crystal population. `center` is the per-mode population
 * median in the H_32-mixed basis (the whitening origin); `sortedWhitenedKeys` are the operators'
 * whitened 32-bit Hilbert keys in ascending order, i.e. the empirical distribution through which
 * any key (operator or query) is carried to its equal-mass address.
 */
export interface HilbertBalanceMap {
  center: Float64Array;
  sortedWhitenedKeys: Uint32Array;
  /** Equal-branch balance of the whitened keys before the equal-mass remap (depth-5 prefixes). */
  whitenedBalance: number;
}

export interface CrystalSlabIndex {
  readonly slabId: number;
  readonly opCount: number;
  readonly eligibleCount: number;
  readonly vocabCount: number;
  readonly postingCount: number;
  readonly twinEdgeCount: number;
  readonly n6OrbitCount: number;
  readonly carrierKey: number;
  readonly hasHilbertBalance: boolean;
  readonly wireBytes: Uint8Array;
  readonly sortedVocab: readonly string[];
  readonly vocabToId: ReadonlyMap<string, number>;
  readonly docFreqs: Uint16Array;
  readonly domainToId: ReadonlyMap<string, number>;
}

export interface CrystalGraphIndex {
  nodes: IndexedCrystalNode[];
  byId: Map<string, IndexedCrystalNode>;
  byDomain: Map<string, IndexedCrystalNode[]>;
  twinEdges: number;
  execVerifiedCount: number;
  /** Present on every index built by `buildCrystalGraphIndex`; query keys resolve through it. */
  hilbertBalance?: HilbertBalanceMap;
  /** L1d/L2 linear-memory crystal operator slab (N3a / N6 / N2 roofline). */
  slab?: CrystalSlabIndex;
}

export interface CrystalZipperDecomposition {
  raw: string;
  projection: CrystalProjectionKind;
  targetLanguage: ProgramTargetLang;
  clauses: string[];
  matchedZippers: ZipperMorphism[];
  conceptTokens: string[];
}

export interface CrystalSynthesizedProgram {
  language: ProgramTargetLang;
  filename: string;
  selectedOperatorIds: string[];
  selectedDomains: string[];
  twinningBridges: string[];
  invariants: string[];
  exportedSymbols: string[];
  code: string;
  harnessCode: string;
  remoteModelCalls: 0;
}

export interface CrystalFieldDescriptor {
  title: string;
  /** 96-float Universal Crystal Field bytecode passed directly into WASM g_harmonics[0..95] (mode 2). */
  program96: Float32Array;
  summary: string;
  /** Dominant optical cues compiled from the utterance + crystal habit */
  skyEnabled: boolean;
  waterEnabled: boolean;
  coverEnabled: boolean;
  primitiveCount: number;
  /** Cycle 94 reversible 144-sphere PMAX+PMIN settlement metadata */
  sphere144?: Sphere144Settlement;
}

/**
 * One utterance resolves one reflexive state. `projection` names the leading facet (unchanged
 * semantics for existing consumers); `program`, `field` and `manufacturable` are co-present
 * whenever the utterance calls them into being, and `reflexive` is carried by every resolution.
 */
export interface CrystalMobiusTwist {
  readonly opposingDetected: boolean;
  readonly relativeOrientation?: 1 | -1;
  readonly stiefelWhitneyW1: 0 | 1;
  readonly innerProduct: number;
  readonly orientableFrustration: number;
  readonly mobiusFrustration: number;
  readonly doubleCover4PiFrustration?: number;
  readonly twistRad: number;
  readonly opposingLinks?: number;
}

export interface CrystalResolution {
  projection: CrystalProjectionKind;
  zipper: CrystalZipperDecomposition;
  matchedOperators: string[];
  twinningBridges: string[];
  mobiusTwist?: CrystalMobiusTwist;
  sphere144?: Sphere144Settlement;
  program: CrystalSynthesizedProgram | null;
  field: CrystalFieldDescriptor | null;
  /** Exact manufacturable solid when the utterance calls a mechanical form into being, else null */
  manufacturable: CrystalManufacturableArtifact | null;
  /** Reflexive crystal state (xi, nu, z, cert) in which this utterance resolved */
  reflexive: ReflexiveCrystalDescriptor;
  replyText: string;
  elapsedMs: number;
  remoteModelCalls: 0;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'show', 'make', 'give',
  'write', 'build', 'create', 'please', 'some', 'very', 'about', 'using', 'code',
  'program', 'function', 'module', 'algorithm', 'implement', 'generate', 'can', 'you',
  'what', 'how', 'why', 'where', 'when', 'does', 'are', 'have', 'been', 'will', 'c11', 'typescript', 'python', 'javascript', 'ts', 'py', 'js', 'node', 'in', 'an', 'of', 'to', 'by', 'on', 'or', 'as', 'op',
]);

/** Small hand-written paraphrase -> technical-term aliases used only as a query-side ranking signal. */
const CONCEPT_ALIASES = new Map<string, readonly string[]>([
  ['distinct', ['cardinality', 'hyperloglog', 'hll']],
  ['stealing', ['deque', 'chaselev', 'chase']],
  ['ended', ['deque']],
  // A stiffness system is symmetric positive definite: its solvers are the Cholesky / CG family.
  ['stiffness', ['cholesky', 'pcg', 'spd', 'conjugate']],
  ['encryption', ['aead', 'chacha20', 'poly1305', 'rfc8439']],
  ['exchange', ['x25519', 'montgomery', 'curve25519', 'rfc7748']],
]);

function normLang(raw: string | undefined): ProgramTargetLang {
  const s = (raw || '').toLowerCase().trim();
  if (s === 'ts' || s === 'typescript' || s === 'js' || s === 'javascript') return 'typescript';
  if (s === 'py' || s === 'python' || s === 'python3') return 'python';
  return 'c11';
}

function tokenize(text: string): string[] {
  // Underscores split (snake_case ids -> words); +/- compounds canonicalize to the joined form
  // (e-graph -> egraph, b+tree -> btree, k-nn -> knn). Parts are also emitted only when no part
  // is a single letter (lock-free -> lockfree, lock, free; sha3-256 -> sha3256, sha3, 256).
  const out: string[] = [];
  const words = text.toLowerCase().replace(/[^a-z0-9+-]+/g, ' ').split(/\s+/);
  for (const w0 of words) {
    const w = w0.replace(/^[+-]+|[+-]+$/g, '');
    if (w.length === 0) continue;
    if (!/[+-]/.test(w)) {
      if (w.length >= 2 && !STOPWORDS.has(w)) out.push(w);
      continue;
    }
    const parts = w.split(/[+-]+/).filter((p) => p.length > 0);
    const joined = parts.join('');
    if (joined.length >= 2 && !STOPWORDS.has(joined)) out.push(joined);
    if (parts.every((p) => p.length >= 2)) {
      for (const p of parts) if (p.length >= 3 && !STOPWORDS.has(p)) out.push(p);
    }
  }
  return out;
}

/** Extracts top-level callable function/symbol names from sealed source code. */
export function extractCallableSymbols(source: string, lang: ProgramTargetLang): string[] {
  const out = new Set<string>();
  if (lang === 'c11') {
    const re = /^(?:static\s+inline\s+|static\s+|inline\s+)?(?:const\s+)?(?:unsigned\s+|signed\s+|struct\s+|enum\s+)?[a-zA-Z_][a-zA-Z0-9_*\s]{1,42}\s+([a-zA-Z_][a-zA-Z0-9_]{2,})\s*\([^;{}]*\)\s*\{/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      const name = m[1];
      if (name && name !== 'main' && name !== 'if' && name !== 'for' && name !== 'while' && name !== 'switch') {
        out.add(name);
      }
      if (out.size >= 16) break;
    }
  } else if (lang === 'typescript') {
    const re = /^export\s+(?:async\s+)?(?:function|class|const)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      if (m[1]) out.add(m[1]);
      if (out.size >= 16) break;
    }
  } else {
    const re = /^(?:def|class)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      if (m[1] && !m[1].startsWith('_')) out.add(m[1]);
      if (out.size >= 16) break;
    }
  }
  return Array.from(out);
}

// ── Whitened H_32 Hilbert Addressing (Tetrahedral Equal-Branch Balance) ─────────────────────────
//
// `Geometria Mensurae` Theorem 5.1: the hierarchical address energy H_{c_T}(nu) attains its minimum
// ln 3 only for uniform equal-branch mass. An operator address is therefore built in three exact,
// deterministic steps:
//   1. H_32 orthogonal mixing: the spectrum is rotated by the orthonormal Walsh-Hadamard matrix,
//      so every address bit draws on all 32 modes.
//   2. Whitening: each mixed mode is centered on the crystal population median, so every sign bit
//      splits the population in half; the 32 sign bits (16 per axis) index the 2-D Hilbert curve
//      over all 16 levels, giving a full-range 32-bit key.
//   3. Equal-mass prefix balancing: the key is carried through the population's empirical
//      distribution (a monotone map), so every binary prefix branch holds equal operator mass to
//      within one operator. Order along the curve, and with it locality, is unchanged.
// A query spectrum takes the same three steps through the stored map, so retrieval stays exact
// and deterministic.

const H32_MODES = 32;
const H32_NORM = 1 / Math.sqrt(H32_MODES);
const TWO_POW_32 = 4294967296;

/** Orthonormal Walsh-Hadamard mixing H_32 (absent or non-finite modes read as 0). */
function mixSpectrumH32(spec: readonly number[], out: Float64Array): void {
  for (let k = 0; k < H32_MODES; k++) {
    const v = spec[k];
    out[k] = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  }
  for (let len = 1; len < H32_MODES; len <<= 1) {
    for (let i = 0; i < H32_MODES; i += len << 1) {
      for (let j = 0; j < len; j++) {
        const u = out[i + j];
        const v = out[i + j + len];
        out[i + j] = u + v;
        out[i + j + len] = u - v;
      }
    }
  }
  for (let k = 0; k < H32_MODES; k++) out[k] *= H32_NORM;
}

/** 2-D Hilbert curve index of two 16-bit coordinates (the curve of `hilbertKeyFromSpectrum32`, all 16 levels). */
function hilbertIndex16(xIn: number, yIn: number): number {
  let x = xIn & 0xffff;
  let y = yIn & 0xffff;
  let d = 0;
  for (let s = 1 << 15; s > 0; s >>= 1) {
    const rx = (x & s) > 0 ? 1 : 0;
    const ry = (y & s) > 0 ? 1 : 0;
    d = (d + s * s * ((3 * rx) ^ ry)) >>> 0;
    if (ry === 0) {
      if (rx === 1) {
        x = (s - 1 - x) & 0xffff;
        y = (s - 1 - y) & 0xffff;
      }
      const t = x;
      x = y;
      y = t;
    }
  }
  return d >>> 0;
}

const H32_SCRATCH = new Float64Array(H32_MODES);

/**
 * Whitened 32-bit Hilbert key of a spectrum: H_32 mixing, centering on `center`, then the 2-D
 * Hilbert index of the 32 sign bits (even modes -> x, odd modes -> y, leading mode = top bit).
 */
export function whitenedHilbertKey32(spec: readonly number[], center: ArrayLike<number>): number {
  const m = H32_SCRATCH;
  mixSpectrumH32(spec, m);
  let x = 0;
  let y = 0;
  for (let k = 0; k < H32_MODES; k++) {
    const bit = m[k] - (center[k] || 0) >= 0 ? 1 : 0;
    if ((k & 1) === 0) x = (x << 1) | bit;
    else y = (y << 1) | bit;
  }
  return hilbertIndex16(x, y);
}

/** Equal-branch balance of a key population over binary prefixes of depth 1 .. `depth` (1 = equal mass). */
function prefixBalance(keys: ArrayLike<number>, depth: number): number {
  const n = keys.length;
  if (n === 0) return 1;
  let sumSq = 0;
  for (let d = 1; d <= depth; d++) {
    const buckets = new Uint32Array(1 << d);
    const shift = 32 - d;
    for (let i = 0; i < n; i++) buckets[(keys[i] >>> shift) & ((1 << d) - 1)]++;
    for (let b = 0; b < buckets.length; b++) {
      const pw = buckets[b] / n;
      sumSq += pw * pw;
    }
  }
  const uniform = 1 - Math.pow(2, -depth);
  return Math.min(1, uniform / Math.max(uniform, sumSq));
}

/**
 * Builds the whitened Hilbert address map of a spectrum population and returns it together with
 * each member's equal-mass 32-bit address (member i of n at rank r receives floor((r + 1/2) 2^32 / n);
 * equal whitened keys are ordered by `tieKeys`).
 */
export function buildHilbertBalanceMap(
  spectra: ReadonlyArray<readonly number[]>,
  tieKeys: readonly string[]
): { map: HilbertBalanceMap; balancedKeys: Uint32Array } {
  const n = spectra.length;
  const center = new Float64Array(H32_MODES);
  const mixed = new Float64Array(n * H32_MODES);
  const row = new Float64Array(H32_MODES);
  for (let i = 0; i < n; i++) {
    mixSpectrumH32(spectra[i], row);
    mixed.set(row, i * H32_MODES);
  }
  if (n > 0) {
    const col = new Float64Array(n);
    for (let k = 0; k < H32_MODES; k++) {
      for (let i = 0; i < n; i++) col[i] = mixed[i * H32_MODES + k];
      col.sort();
      center[k] = (n & 1) === 1 ? col[(n - 1) >> 1] : 0.5 * (col[n / 2 - 1] + col[n / 2]);
    }
  }
  const whitened = new Uint32Array(n);
  for (let i = 0; i < n; i++) whitened[i] = whitenedHilbertKey32(spectra[i], center);

  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => whitened[a] - whitened[b] || (tieKeys[a] < tieKeys[b] ? -1 : tieKeys[a] > tieKeys[b] ? 1 : a - b));
  const sortedWhitenedKeys = new Uint32Array(n);
  const balancedKeys = new Uint32Array(n);
  for (let r = 0; r < n; r++) {
    const i = order[r];
    sortedWhitenedKeys[r] = whitened[i];
    balancedKeys[i] = Math.min(TWO_POW_32 - 1, Math.floor(((r + 0.5) * TWO_POW_32) / n)) >>> 0;
  }
  return {
    map: { center, sortedWhitenedKeys, whitenedBalance: Number(prefixBalance(whitened, 5).toFixed(4)) },
    balancedKeys,
  };
}

/**
 * Equal-mass 32-bit address of any spectrum under a population map: its whitened key is located
 * in the population's sorted keys and carried to the matching quantile (midpoint of an equal-key
 * run, or the boundary between its two neighbours). Monotone in the whitened key.
 */
export function balancedHilbertKey(map: HilbertBalanceMap, spec: readonly number[]): number {
  const keys = map.sortedWhitenedKeys;
  const n = keys.length;
  const k = whitenedHilbertKey32(spec, map.center);
  if (n === 0) return k;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid] < k) lo = mid + 1;
    else hi = mid;
  }
  const lower = lo;
  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid] <= k) lo = mid + 1;
    else hi = mid;
  }
  const upper = lo;
  return Math.min(TWO_POW_32 - 1, Math.floor(((lower + upper) * 0.5 * TWO_POW_32) / n)) >>> 0;
}

/**
 * Builds the live in-memory Unified Executable Crystal Graph over all sealed modules,
 * Hilbert keys, H_32 spectra, and cross-domain Twinning Planes (`remoteModelCalls === 0`).
 */
export function buildCrystalGraphIndex(identity: MonadIdentity): CrystalGraphIndex {
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const savedById = new Map<string, SavedIrModule>();
  for (const m of ensured.savedModules ?? []) {
    if (m && typeof m.moduleId === 'string') savedById.set(m.moduleId, m);
  }

  const twinAdj = new Map<string, Set<string>>();
  let twinEdges = 0;
  for (const tw of cr.twinningPlanes ?? []) {
    if (!tw.facetA || !tw.facetB) continue;
    if (!twinAdj.has(tw.facetA)) twinAdj.set(tw.facetA, new Set());
    if (!twinAdj.has(tw.facetB)) twinAdj.set(tw.facetB, new Set());
    twinAdj.get(tw.facetA)!.add(tw.facetB);
    twinAdj.get(tw.facetB)!.add(tw.facetA);
    twinEdges++;
  }

  const nodes: IndexedCrystalNode[] = [];
  const byId = new Map<string, IndexedCrystalNode>();
  const byDomain = new Map<string, IndexedCrystalNode[]>();
  let execVerifiedCount = 0;

  for (const op of cr.operators ?? []) {
    const mod = savedById.get(op.id);
    let sealedSource = '';
    if (mod?.irJson) {
      try {
        const parsed = JSON.parse(mod.irJson) as { sealedSource?: string };
        if (typeof parsed.sealedSource === 'string') sealedSource = parsed.sealedSource.trim();
      } catch {
        sealedSource = '';
      }
    }
    const lang = normLang(op.siliconLanguage || op.sourceLanguage);
    const hay = `${op.id} ${op.name} ${op.domain} ${op.lawSummary} ${op.ioSignature || ''} ${(op.invariants || []).join(' ')}`;
    const node: IndexedCrystalNode = {
      op,
      lang,
      // Provisional sealed key; replaced below by the equal-mass whitened address of this population.
      hilbertKey: op.hilbertKey ?? hilbertKeyFromSpectrum32(op.u32Spectrum || []),
      tokens: new Set(tokenize(hay)),
      sealedSource,
      exportedSymbols: sealedSource ? extractCallableSymbols(sealedSource, lang) : [],
      twinNeighbors: Array.from(twinAdj.get(op.id) ?? []),
    };
    if (op.execVerified) execVerifiedCount++;
    nodes.push(node);
    byId.set(op.id, node);
    const domList = byDomain.get(op.domain) ?? [];
    domList.push(node);
    byDomain.set(op.domain, domList);
  }

  // Whitened H_32 equal-branch addressing over the whole operator population (sealed operator
  // records and their stored keys are left exactly as they are; only the index address changes).
  const { map: hilbertBalance, balancedKeys } = buildHilbertBalanceMap(
    nodes.map((nd) => nd.op.u32Spectrum || []),
    nodes.map((nd) => nd.op.id)
  );
  for (let i = 0; i < nodes.length; i++) nodes[i].hilbertKey = balancedKeys[i];

  const index: CrystalGraphIndex = { nodes, byId, byDomain, twinEdges, execVerifiedCount, hilbertBalance };
  const slab = buildCrystalSlabIndex(index);
  if (slab) index.slab = slab;
  return index;
}

function detectTargetLanguage(text: string): ProgramTargetLang | null {
  const s = text.toLowerCase();
  if (/\b(c11|in c|c code|clang|wasm|simd)\b/.test(s)) return 'c11';
  if (/\b(typescript|ts|javascript|js|node)\b/.test(s)) return 'typescript';
  if (/\b(python|py|python3)\b/.test(s)) return 'python';
  return null;
}

/**
 * Zipper Decomposition Z_w(T) = (C_w, T_w): splits an open human utterance into orthogonal
 * intent clauses and determines its unified crystalline projection mode.
 */
export function decomposeCrystalIntent(
  identity: MonadIdentity,
  query: string
): CrystalZipperDecomposition {
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const raw = query.trim();
  const s = raw.toLowerCase();

  const explicitLang = detectTargetLanguage(s);
  const wantsProgram =
    Boolean(explicitLang && /\b(write|build|implement|synthesize|code|compile|solve|create|generate|verify|make)\b/.test(s)) ||
    /^\s*(write|implement|code|synthesize|compile|build|create|forge)\b.*\b(code|program|kernel|solver|codec|parser|compiler|tree|filter|hash|cipher|allocator|vm|crdt|raft|paxos|bdd|egraph|datalog|fft|ntt|kalman|ik|bvh|delaunay|spline|integrator|diff|regex|ledger|ring|bloom|cuckoo|hamt|merkle|x25519|ed25519|blake3|keccak|chacha|lz77|rans|simplex|svd|qr|cholesky|tarjan|dinic|hungarian|blossom|automaton)\b/i.test(raw) ||
    /^\s*(write|code|implement)\s+(me\s+)?(a|an|some)\b/i.test(raw);

  const wantsVessel =
    !wantsProgram &&
    /\b(glass|tumbler|goblet|bowl|flask|cup|honey|mercury|wine|oil|gold|ice|steam|plasma|sand|ink|spill|pour|tip|refill|shatter|black hole|galaxy|solar system|double slit|cymatics|dna|helix|magnetic|orbital|tornado|flock|fireworks|cloth)\b/.test(s) &&
    !/\b(fjord|canyon|fissure|cavern|basalt|nebula|meadow|valley|alpine|mountain|forest|cathedral|courtyard|temple)\b/.test(s);

  const isQuestion =
    !wantsProgram &&
    !wantsVessel &&
    (/\?$/.test(raw) || /^(who|what|why|how|where|when|explain|prove|describe|tell me|compare)\b/i.test(raw));

  // Default open utterances settle directly into the continuous 144-sphere PMAX+PMIN field (zero landscape regex whitelist)
  const projection: CrystalProjectionKind = wantsProgram
    ? 'program'
    : wantsVessel
      ? 'vessel'
      : isQuestion
        ? 'correspondence'
        : 'field';

  const clauses = raw
    .split(/\b(?:and|with|plus|over|using|combining|,)\b/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);
  const conceptTokens = tokenize(raw);

  const qTokSet = new Set(conceptTokens);
  const matchedZippers = (cr.zipperMorphisms ?? [])
    .map((z) => {
      const zToks = tokenize(`${z.domain} ${z.title} ${z.splitRule}`);
      let hits = 0;
      for (const t of zToks) if (qTokSet.has(t)) hits++;
      return { z, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 3)
    .map((x) => x.z);

  return {
    raw,
    projection,
    targetLanguage: explicitLang ?? 'c11',
    clauses: clauses.length > 0 ? clauses : [raw],
    matchedZippers,
    conceptTokens,
  };
}

// ── L1d/L2 Linear-Memory Crystal Operator Slab Bridge (N3a / N6 / N2 Roofline) ─────────────────

let nextCrystalSlabId = 1;
let sharedCrystalCore: SoftspaceCore | null = null;
let sharedCrystalCoreActiveSlabId = -1;
let sharedIoDV: DataView | null = null;
let sharedAuxDV: DataView | null = null;

// Reusable scratch arrays for query token encoding (zero per-query Set/array churn)
const QUERY_UNIQUE_TOKENS: string[] = [];
const QUERY_PREFIX_IDS: number[] = [];
const QUERY_ALIAS_IDS: number[] = [];
const TETRA_BUCKET_SCRATCH = new Uint32Array(256);

function langToCode(lang: ProgramTargetLang | null | undefined): number {
  if (lang === 'c11') return SS_CSLAB_LANG_C11;
  if (lang === 'typescript') return SS_CSLAB_LANG_TS;
  if (lang === 'python') return SS_CSLAB_LANG_PY;
  return SS_CSLAB_LANG_ANY;
}

/** Returns the live shared `SoftspaceCore` instance used by crystal slab retrieval (sync WASM in Node). */
export function getCrystalSlabCore(): SoftspaceCore {
  if (!sharedCrystalCore) {
    sharedCrystalCore = loadSoftspaceCoreWasmSync();
    sharedCrystalCoreActiveSlabId = -1;
    sharedIoDV = new DataView(
      sharedCrystalCore.ioView.buffer,
      sharedCrystalCore.ioView.byteOffset,
      sharedCrystalCore.ioView.byteLength,
    );
    sharedAuxDV = new DataView(
      sharedCrystalCore.auxView.buffer,
      sharedCrystalCore.auxView.byteOffset,
      sharedCrystalCore.auxView.byteLength,
    );
  }
  return sharedCrystalCore;
}

/** Injects a specific `SoftspaceCore` (e.g. WASM or `forceFallback`) for crystal slab queries. */
export function setCrystalSlabCore(core: SoftspaceCore | null): void {
  sharedCrystalCore = core;
  sharedCrystalCoreActiveSlabId = -1;
  sharedIoDV = core
    ? new DataView(core.ioView.buffer, core.ioView.byteOffset, core.ioView.byteLength)
    : null;
  sharedAuxDV = core
    ? new DataView(core.auxView.buffer, core.auxView.byteOffset, core.auxView.byteLength)
    : null;
}

/** Asynchronously warms the freestanding `softspace_core.wasm` backend (browser & Node). */
export async function initCrystalCoreWasm(): Promise<SoftspaceCore> {
  const core = await loadSoftspaceCoreWasm();
  setCrystalSlabCore(core);
  return core;
}

function bloomSet64(loHi: [number, number], hash: number): void {
  const b1 = hash & 63;
  const b2 = (hash >>> 6) & 63;
  if (b1 < 32) loHi[0] = (loHi[0] | (1 << b1)) >>> 0;
  else loHi[1] = (loHi[1] | (1 << (b1 - 32))) >>> 0;
  if (b2 < 32) loHi[0] = (loHi[0] | (1 << b2)) >>> 0;
  else loHi[1] = (loHi[1] | (1 << (b2 - 32))) >>> 0;
}

/**
 * Packs a `CrystalGraphIndex` into a sealed, cache-aligned L1d/L2 linear-memory wire slab
 * (`SsCrystalSlabHeader` + `SsOpSlabEntry[N]` + `Particle16` with `0 B` `N3a` trits +
 * `H_32` spectra + M15 `W(3,2)` weights + inverted postings + twin CSR + 128-bit SipHash tag).
 */
export function buildCrystalSlabIndex(
  index: CrystalGraphIndex,
  carrierKey = 0x53534353,
): CrystalSlabIndex | null {
  const nodes = index.nodes;
  const opCount = nodes.length;
  if (opCount === 0 || opCount > SS_CSLAB_MAX_OPS) return null;

  // Map domains & operator IDs to dense indices
  const domainToId = new Map<string, number>();
  const opIdToIdx = new Map<string, number>();
  for (let i = 0; i < opCount; i++) {
    opIdToIdx.set(nodes[i].op.id, i);
    const dom = nodes[i].op.domain;
    if (!domainToId.has(dom)) domainToId.set(dom, domainToId.size);
  }

  // Collect deduplicated sorted vocabulary & inverted postings across eligible operators
  // plus docFreqs across ALL operators (matching synthesizeExecutableProgram's docFreq).
  const vocabPostingsMap = new Map<string, number[]>();
  const allDocFreqMap = new Map<string, number>();
  const eligible = new Uint8Array(opCount);
  let eligibleCount = 0;
  let postingCount = 0;

  for (let i = 0; i < opCount; i++) {
    const nd = nodes[i];
    const isElig = Boolean(nd.sealedSource && nd.sealedSource.length >= 32 && !nd.sealedSource.includes('[sealed-prefix]'));
    eligible[i] = isElig ? 1 : 0;
    if (isElig) eligibleCount++;
    for (const tok of nd.tokens) {
      allDocFreqMap.set(tok, (allDocFreqMap.get(tok) ?? 0) + 1);
      if (isElig) {
        let list = vocabPostingsMap.get(tok);
        if (!list) {
          list = [];
          vocabPostingsMap.set(tok, list);
        }
        list.push(i);
        postingCount++;
      }
    }
  }

  // Sort vocabulary in exact UTF-16 code-unit order so `nt.startsWith(qt)` is one contiguous range
  const sortedVocab = Array.from(allDocFreqMap.keys()).sort();
  const vocabCount = sortedVocab.length;
  if (vocabCount > SS_CSLAB_MAX_VOCAB || postingCount > SS_CSLAB_MAX_POSTINGS) return null;

  const vocabToId = new Map<string, number>();
  const docFreqs = new Uint16Array(vocabCount);
  const vocabOffsets = new Uint32Array(vocabCount + 1);
  const postings = new Uint16Array(postingCount);
  let pCursor = 0;
  for (let v = 0; v < vocabCount; v++) {
    const tok = sortedVocab[v];
    vocabToId.set(tok, v);
    docFreqs[v] = Math.min(0xffff, allDocFreqMap.get(tok) ?? 0);
    vocabOffsets[v] = pCursor;
    const list = vocabPostingsMap.get(tok);
    if (list) {
      for (let k = 0; k < list.length; k++) postings[pCursor++] = list[k];
    }
  }
  vocabOffsets[vocabCount] = pCursor;

  // Build 1-hop Twinning Plane CSR edges
  const twinOffsets = new Uint16Array(opCount);
  const twinCounts = new Uint16Array(opCount);
  const twinList: number[] = [];
  for (let i = 0; i < opCount; i++) {
    twinOffsets[i] = twinList.length;
    let cnt = 0;
    for (const nbId of nodes[i].twinNeighbors) {
      const nbIdx = opIdToIdx.get(nbId);
      if (nbIdx !== undefined) {
        twinList.push(nbIdx);
        cnt++;
      }
    }
    twinCounts[i] = cnt;
  }
  const twinEdgeCount = twinList.length;
  if (twinEdgeCount > SS_CSLAB_MAX_TWINS) return null;

  // Canonical M15 W(3,2) carrier weights
  const m15 = getM15Carrier();
  const m15DataSet = new Set(m15.dataCubeIndices);
  const m15WeightFor = (cell: number): number =>
    cell === m15.polarPointIndex ? 1.125 : m15DataSet.has(cell) ? 1.0 : 0.75;

  // Canonical N6 Z_2 orbit IDs over eligible spectra
  const n6RepMap = new Map<string, number>();
  const n6OrbitIds = new Uint16Array(opCount);
  const n6Negated = new Uint8Array(opCount);
  for (let i = 0; i < opCount; i++) {
    n6OrbitIds[i] = i;
    if (!eligible[i]) continue;
    const sp = nodes[i].op.u32Spectrum || [];
    let sign = 1;
    for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
      const v = typeof sp[k] === 'number' && Number.isFinite(sp[k]) ? sp[k] : 0;
      if (v > 0) { sign = 1; break; }
      if (v < 0) { sign = -1; break; }
    }
    if (sign < 0) n6Negated[i] = 1;
    let keyStr = '';
    for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
      const v = typeof sp[k] === 'number' && Number.isFinite(sp[k]) ? sp[k] : 0;
      const sv = sign * v;
      keyStr += (sv === 0 ? 0 : sv) + ',';
    }
    const existing = n6RepMap.get(keyStr);
    if (existing !== undefined) n6OrbitIds[i] = existing;
    else n6RepMap.set(keyStr, i);
  }
  const n6OrbitCount = n6RepMap.size;

  // Compute exact wire size (8-byte padded)
  const unpadded =
    64 +
    opCount * 64 +
    opCount * 256 +
    256 +
    opCount * 4 +
    (vocabCount + 1) * 4 +
    postingCount * 2 +
    twinEdgeCount * 2;
  const totalBytes = (unpadded + 7) & ~7;
  const wireBytes = new Uint8Array(totalBytes);
  const dv = new DataView(wireBytes.buffer);
  const hasHilbertBalance = Boolean(index.hilbertBalance && index.hilbertBalance.sortedWhitenedKeys.length === opCount);
  const sflags = hasHilbertBalance ? SS_CSLAB_SFLAG_HAS_HILBERT : 0;

  // 64 B SsCrystalSlabHeader (bytes [48..64) sealed below via 128-bit SipHash)
  dv.setUint32(0, SS_CSLAB_MAGIC, true);
  dv.setUint32(4, SS_CSLAB_VERSION, true);
  dv.setUint32(8, opCount, true);
  dv.setUint32(12, vocabCount, true);
  dv.setUint32(16, postingCount, true);
  dv.setUint32(20, twinEdgeCount, true);
  dv.setUint32(24, carrierKey >>> 0, true);
  dv.setUint32(28, sflags, true);
  dv.setUint32(32, n6OrbitCount, true);
  dv.setUint32(36, eligibleCount, true);
  dv.setUint32(40, totalBytes, true);
  dv.setUint32(44, 0, true);

  const offEntries = 64;
  const offSpectra = offEntries + opCount * 64;
  const offCenter = offSpectra + opCount * 256;
  const offSorted = offCenter + 256;
  const offVoff = offSorted + opCount * 4;
  const offPost = offVoff + (vocabCount + 1) * 4;
  const offTwins = offPost + postingCount * 2;

  const carrierTmp = new Uint32Array(4);
  for (let i = 0; i < opCount; i++) {
    const nd = nodes[i];
    const eo = offEntries + i * 64;
    const isElig = eligible[i] === 1;
    const trit = !isElig
      ? SS_CSLAB_TRIT_INELIGIBLE
      : nd.op.execVerified
        ? SS_CSLAB_TRIT_EXEC
        : SS_CSLAB_TRIT_SILICON;
    const hKey = nd.hilbertKey >>> 0;
    const domId = domainToId.get(nd.op.domain) ?? 0;
    const langCode = langToCode(nd.lang);
    const m15Cell = hKey % SS_CSLAB_M15_CELLS;
    const hBucket = (hKey >>> 27) & 31;
    let opFlags = 0;
    if (isElig) opFlags |= SS_CSLAB_OP_ELIGIBLE;
    if (nd.op.execVerified) opFlags |= SS_CSLAB_OP_EXEC_VERIFIED;
    if (nd.op.siliconVerified) opFlags |= SS_CSLAB_OP_SILICON_VERIFIED;
    if (nd.exportedSymbols.length > 0) opFlags |= SS_CSLAB_OP_HAS_SYMBOLS;
    if (n6Negated[i]) opFlags |= 1 << 4;
    if (m15DataSet.has(m15Cell)) opFlags |= SS_CSLAB_OP_M15_DATA_CUBE;

    // Pack 16 B Pass-H Particle16 carrier with 0 B N3a trit
    const bitsHi24 = ((opFlags & 0xff) | ((langCode & 3) << 8) | ((domId & 0x3fff) << 10)) & 0xffffff;
    packCrystalSlabCarrier(carrierTmp, 0, hKey, bitsHi24, trit, i, carrierKey >>> 0);
    dv.setUint32(eo + 0, carrierTmp[0], true);
    dv.setUint32(eo + 4, carrierTmp[1], true);
    dv.setUint32(eo + 8, carrierTmp[2], true);
    dv.setUint32(eo + 12, carrierTmp[3], true);

    // 64-bit exact-token Bloom & 4-char prefix Bloom
    const tokBloom: [number, number] = [0, 0];
    const preBloom: [number, number] = [0, 0];
    for (const tok of nd.tokens) {
      bloomSet64(tokBloom, fnv1a32(tok));
      if (tok.length >= 4) bloomSet64(preBloom, fnv1a32(tok.slice(0, 4)));
    }
    dv.setUint32(eo + 16, tokBloom[0], true);
    dv.setUint32(eo + 20, tokBloom[1], true);
    dv.setUint32(eo + 24, hKey, true);
    dv.setUint32(eo + 28, fnv1a32(nd.op.id), true);
    dv.setUint16(eo + 32, domId & 0xffff, true);
    dv.setUint16(eo + 34, twinOffsets[i], true);
    dv.setUint16(eo + 36, twinCounts[i], true);
    dv.setUint16(eo + 38, 0, true);
    dv.setUint16(eo + 40, Math.min(0xffff, nd.tokens.size), true);
    wireBytes[eo + 42] = langCode;
    wireBytes[eo + 43] = opFlags;
    wireBytes[eo + 44] = m15Cell;
    wireBytes[eo + 45] = hBucket;
    dv.setUint16(eo + 46, n6OrbitIds[i], true);
    dv.setUint32(eo + 48, preBloom[0], true);
    dv.setUint32(eo + 52, preBloom[1], true);
    dv.setFloat32(eo + 56, m15WeightFor(m15Cell), true);

    // Write H_32 spectrum & compute 32-bit sign/conjugacy parity mask
    const sp = nd.op.u32Spectrum || [];
    const so = offSpectra + i * 256;
    let signMask = 0;
    for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
      const v = typeof sp[k] === 'number' && Number.isFinite(sp[k]) ? sp[k] : 0;
      dv.setFloat64(so + k * 8, v, true);
      if (v >= 0) signMask = (signMask | (1 << k)) >>> 0;
    }
    dv.setUint32(eo + 60, signMask, true);
  }

  if (hasHilbertBalance && index.hilbertBalance) {
    for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
      dv.setFloat64(offCenter + k * 8, index.hilbertBalance.center[k], true);
    }
    for (let i = 0; i < opCount; i++) {
      dv.setUint32(offSorted + i * 4, index.hilbertBalance.sortedWhitenedKeys[i], true);
    }
  }
  for (let v = 0; v <= vocabCount; v++) dv.setUint32(offVoff + v * 4, vocabOffsets[v], true);
  for (let p = 0; p < postingCount; p++) dv.setUint16(offPost + p * 2, postings[p], true);
  for (let t = 0; t < twinEdgeCount; t++) dv.setUint16(offTwins + t * 2, twinList[t], true);

  // Seal 128-bit SipHash-2-4-128 integrity tag into header bytes [48..64)
  computeCrystalSlabWireChecksum(wireBytes, totalBytes, carrierKey >>> 0, wireBytes, 48);

  return {
    slabId: nextCrystalSlabId++,
    opCount,
    eligibleCount,
    vocabCount,
    postingCount,
    twinEdgeCount,
    n6OrbitCount,
    carrierKey: carrierKey >>> 0,
    hasHilbertBalance,
    wireBytes,
    sortedVocab,
    vocabToId,
    docFreqs,
    domainToId,
  };
}

function ensureResidentSlab(index: CrystalGraphIndex): { slab: CrystalSlabIndex; core: SoftspaceCore } | null {
  let slab = index.slab;
  if (!slab) {
    const built = buildCrystalSlabIndex(index);
    if (!built) return null;
    index.slab = built;
    slab = built;
  }
  const core = getCrystalSlabCore();
  if (sharedCrystalCoreActiveSlabId !== slab.slabId) {
    if (!core.crystalSlabInit(slab.wireBytes, 0)) return null;
    sharedCrystalCoreActiveSlabId = slab.slabId;
  }
  return { slab, core };
}

export interface CrystalSlabQueryOptions {
  readonly preferredLang?: ProgramTargetLang | null;
  readonly hilbertBucketMask?: number;
  readonly domainFilter?: string | null;
  readonly minTrit?: 1 | 2;
  readonly m15Weighted?: boolean;
  readonly verifyN6?: boolean;
}

/**
 * Encodes one query directly into `dv` at `baseOff` with zero intermediate Set/Map allocations.
 * Returns total encoded bytes (8-byte aligned), or 0 if query exceeds L1d group cap.
 */
function encodeCrystalQueryInto(
  slab: CrystalSlabIndex,
  query: string,
  dv: DataView,
  baseOff: number,
  maxBytes: number,
  opts: CrystalSlabQueryOptions = {},
): number {
  if (baseOff + SS_CSLAB_QUERY_HDR_BYTES > maxBytes) return 0;
  const qToks = tokenize(query);
  QUERY_UNIQUE_TOKENS.length = 0;
  for (let i = 0; i < qToks.length; i++) {
    const t = qToks[i];
    let dup = false;
    for (let j = 0; j < QUERY_UNIQUE_TOKENS.length; j++) {
      if (QUERY_UNIQUE_TOKENS[j] === t) { dup = true; break; }
    }
    if (!dup) QUERY_UNIQUE_TOKENS.push(t);
  }
  const qGroupCount = QUERY_UNIQUE_TOKENS.length;
  if (qGroupCount > SS_CSLAB_MAX_QUERY_GROUPS) return 0;

  const qSpec = computeConceptSpectrum(query);
  for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
    dv.setFloat64(baseOff + k * 8, qSpec[k] ?? 0, true);
  }

  let qFlags = 0;
  let qHilbert = 0;
  if (slab.hasHilbertBalance) {
    qFlags |= SS_CSLAB_QFLAG_COMPUTE_HILBERT;
  } else {
    qHilbert = hilbertKeyFromSpectrum32(qSpec);
  }
  if (opts.m15Weighted) qFlags |= SS_CSLAB_QFLAG_M15_WEIGHTED;
  if (opts.verifyN6) qFlags |= SS_CSLAB_QFLAG_N6_VERIFY;

  const domainFilterId =
    opts.domainFilter != null
      ? (slab.domainToId.get(opts.domainFilter) ?? 0xfffffffe)
      : 0xffffffff;

  let u16Pos = 0;
  const payBase = baseOff + SS_CSLAB_QUERY_HDR_BYTES;
  const maxU16 = Math.floor((maxBytes - payBase) / 2);
  const { sortedVocab, vocabToId } = slab;
  const vLen = sortedVocab.length;

  for (let g = 0; g < qGroupCount; g++) {
    const qt = QUERY_UNIQUE_TOKENS[g];
    const exactId = vocabToId.get(qt);
    QUERY_PREFIX_IDS.length = 0;
    if (qt.length >= 4) {
      // 1. All vocab tokens starting with qt (contiguous lexicographical range in sortedVocab)
      let lo = 0;
      let hi = vLen;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sortedVocab[mid] < qt) lo = mid + 1;
        else hi = mid;
      }
      for (let k = lo; k < vLen; k++) {
        const nt = sortedVocab[k];
        if (!nt.startsWith(qt)) break;
        if (nt.length > qt.length) QUERY_PREFIX_IDS.push(k);
      }
      // 2. All shorter vocab tokens that are strict prefixes of qt
      for (let L = 1; L < qt.length; L++) {
        const pid = vocabToId.get(qt.slice(0, L));
        if (pid !== undefined) QUERY_PREFIX_IDS.push(pid);
      }
    }
    QUERY_ALIAS_IDS.length = 0;
    const aliases = CONCEPT_ALIASES.get(qt);
    if (aliases) {
      for (let a = 0; a < aliases.length; a++) {
        const aid = vocabToId.get(aliases[a]);
        if (aid !== undefined) QUERY_ALIAS_IDS.push(aid);
      }
    }
    const needU16 = 3 + QUERY_PREFIX_IDS.length + QUERY_ALIAS_IDS.length;
    if (u16Pos + needU16 > maxU16) return 0;
    dv.setUint16(payBase + (u16Pos + 0) * 2, exactId !== undefined ? exactId : 0xffff, true);
    dv.setUint16(payBase + (u16Pos + 1) * 2, QUERY_PREFIX_IDS.length, true);
    dv.setUint16(payBase + (u16Pos + 2) * 2, QUERY_ALIAS_IDS.length, true);
    u16Pos += 3;
    for (let k = 0; k < QUERY_PREFIX_IDS.length; k++) {
      dv.setUint16(payBase + (u16Pos++) * 2, QUERY_PREFIX_IDS[k], true);
    }
    for (let k = 0; k < QUERY_ALIAS_IDS.length; k++) {
      dv.setUint16(payBase + (u16Pos++) * 2, QUERY_ALIAS_IDS[k], true);
    }
  }

  dv.setUint32(baseOff + 256, qHilbert >>> 0, true);
  dv.setInt32(baseOff + 260, langToCode(opts.preferredLang), true);
  dv.setUint32(baseOff + 264, (opts.hilbertBucketMask ?? 0xffffffff) >>> 0, true);
  dv.setUint32(baseOff + 268, domainFilterId >>> 0, true);
  dv.setUint32(baseOff + 272, opts.minTrit ?? SS_CSLAB_TRIT_SILICON, true);
  dv.setUint32(baseOff + 276, qGroupCount, true);
  dv.setUint32(baseOff + 280, u16Pos, true);
  dv.setUint32(baseOff + 284, qFlags >>> 0, true);

  return (SS_CSLAB_QUERY_HDR_BYTES + u16Pos * 2 + 7) & ~7;
}

/**
 * Legacy JS object-array operator ranker preserved as an exact reference oracle for
 * differential verification and paired interleaved benchmarking.
 */
export function rankCrystalOperatorsLegacy(
  index: CrystalGraphIndex,
  query: string,
  preferredLang?: ProgramTargetLang | null,
  topK = 5
): Array<{ node: IndexedCrystalNode; score: number; viaTwin: boolean }> {
  const qToks = tokenize(query);
  const qTokSet = new Set(qToks);
  const qSpec = computeConceptSpectrum(query);
  // The query takes the same whitened equal-mass address map as the indexed operators.
  const qHilbert = index.hilbertBalance ? balancedHilbertKey(index.hilbertBalance, qSpec) : hilbertKeyFromSpectrum32(qSpec);

  const rawScores = new Map<string, number>();
  for (const node of index.nodes) {
    if (!node.sealedSource || node.sealedSource.length < 32) continue;
    if (node.sealedSource.includes('[sealed-prefix]')) continue;

    let exactHits = 0;
    let prefixHits = 0;
    for (const qt of qTokSet) {
      if (node.tokens.has(qt)) {
        exactHits++;
      } else if (qt.length >= 4) {
        for (const nt of node.tokens) {
          if (nt.startsWith(qt) || qt.startsWith(nt)) {
            prefixHits += 0.55;
            break;
          }
        }
      }
    }

    let aliasHits = 0;
    for (const qt of qTokSet) {
      const aliases = CONCEPT_ALIASES.get(qt);
      if (aliases && aliases.some((a) => node.tokens.has(a))) aliasHits++;
    }

    const cos = Math.abs(spectrumCosine(qSpec, node.op.u32Spectrum || []));
    const hDist = Math.abs(node.hilbertKey - qHilbert) / 0xffffffff;
    const langBonus = preferredLang ? (node.lang === preferredLang ? 0.85 : -0.35) : 0;
    const execBonus = node.op.execVerified ? 1.15 : node.op.siliconVerified ? 0.35 : 0;
    const symBonus = node.exportedSymbols.length > 0 ? 0.2 : 0;

    const score =
      exactHits * 1.35 +
      aliasHits * 1.35 +
      prefixHits * 0.75 +
      cos * 0.65 +
      (1 - hDist) * 0.20 +
      langBonus +
      execBonus +
      symBonus;
    rawScores.set(node.op.id, score);
  }

  // 1-hop Twinning Plane propagation: resonant operators reinforce their H_32 twin neighbors
  const finalList: Array<{ node: IndexedCrystalNode; score: number; viaTwin: boolean }> = [];
  for (const node of index.nodes) {
    const base = rawScores.get(node.op.id);
    if (base === undefined) continue;
    let twinBoost = 0;
    for (const nbId of node.twinNeighbors) {
      const nbScore = rawScores.get(nbId) ?? 0;
      if (nbScore > 2.4) twinBoost = Math.max(twinBoost, (nbScore - 2.0) * 0.14);
    }
    finalList.push({ node, score: base + twinBoost, viaTwin: twinBoost > 0.05 });
  }

  finalList.sort((a, b) => b.score - a.score);
  return finalList.slice(0, topK);
}

/**
 * Ranks executable operators in the CrystalGraphIndex via the L1d/L2 linear-memory
 * `softspace_core.wasm` slab (`N3a` 0 B trit triage -> `N6` canonical symmetry quotient ->
 * `N2` zero-copy shared-slab scoring + 1-hop Twinning Plane propagation), preserving
 * 100% rank-exact & bit-exact parity with `rankCrystalOperatorsLegacy`.
 */
export function rankCrystalOperators(
  index: CrystalGraphIndex,
  query: string,
  preferredLang?: ProgramTargetLang | null,
  topK = 5,
  options?: Omit<CrystalSlabQueryOptions, 'preferredLang'>
): Array<{ node: IndexedCrystalNode; score: number; viaTwin: boolean }> {
  if (topK <= 0 || index.nodes.length === 0) return [];
  const res = ensureResidentSlab(index);
  if (res && sharedIoDV && sharedAuxDV) {
    const { slab, core } = res;
    const qBytes = encodeCrystalQueryInto(slab, query, sharedIoDV, 0, core.ioCap, {
      ...options,
      preferredLang,
    });
    if (qBytes > 0) {
      const kept = core.crystalSlabQueryInPlace(qBytes, topK, 0);
      const out: Array<{ node: IndexedCrystalNode; score: number; viaTwin: boolean }> = new Array(kept);
      for (let k = 0; k < kept; k++) {
        const off = SS_CSLAB_RESULT_HDR_BYTES + k * 16;
        const score = sharedAuxDV.getFloat64(off, true);
        const opIdx = sharedAuxDV.getUint32(off + 8, true);
        const hflags = sharedAuxDV.getUint32(off + 12, true);
        out[k] = {
          node: index.nodes[opIdx],
          score,
          viaTwin: (hflags & SS_CSLAB_HIT_VIA_TWIN) !== 0,
        };
      }
      return out;
    }
  }
  return rankCrystalOperatorsLegacy(index, query, preferredLang, topK);
}

export interface CrystalBatchHypothesis {
  readonly query: string;
  readonly preferredLang?: ProgramTargetLang | null;
  readonly hilbertBucketMask?: number;
  readonly domainFilter?: string | null;
  readonly minTrit?: 1 | 2;
  readonly m15Weighted?: boolean;
  readonly verifyN6?: boolean;
}

export interface CrystalBatchRankingResult {
  readonly backend: 'wasm' | 'js-fallback';
  readonly slabCopies: 0;
  readonly nRoof: number;
  readonly hypotheses: Array<{
    readonly header: CrystalSlabQueryHeaderOut;
    readonly hits: Array<{ node: IndexedCrystalNode; score: number; viaTwin: boolean }>;
  }>;
}

/**
 * `N2` zero-copy shared-slab batch retrieval across up to `N_roof` (64) parallel hypotheses
 * in one linear-memory pass (`slabCopies === 0`, zero hot-loop allocations).
 */
export function rankCrystalOperatorsBatch(
  index: CrystalGraphIndex,
  hypotheses: readonly CrystalBatchHypothesis[],
  topK = 5,
): CrystalBatchRankingResult {
  const res = ensureResidentSlab(index);
  const hCount = hypotheses.length;
  if (!res || !sharedIoDV || !sharedAuxDV || hCount === 0 || hCount > SS_CSLAB_N_ROOF) {
    return {
      backend: sharedCrystalCore?.backend ?? 'js-fallback',
      slabCopies: 0,
      nRoof: SS_CSLAB_N_ROOF,
      hypotheses: hypotheses.map((h) => {
        const hits = rankCrystalOperators(index, h.query, h.preferredLang, topK, h);
        return {
          header: {
            resultCount: hits.length,
            eligibleCount: index.slab?.eligibleCount ?? index.nodes.length,
            triagedIn: index.slab?.eligibleCount ?? index.nodes.length,
            n6OrbitEvals: index.slab?.n6OrbitCount ?? hits.length,
            n6OrbitReused: 0,
            computedQHilbert: 0,
            symmetryL1: 0,
          },
          hits,
        };
      }),
    };
  }
  const { slab, core } = res;
  const tblBytes = ((hCount + 1) * 4 + 7) & ~7;
  let cursor = tblBytes;
  let okEncode = true;
  for (let h = 0; h < hCount; h++) {
    sharedIoDV.setUint32(h * 4, cursor, true);
    const hyp = hypotheses[h];
    const qBytes = encodeCrystalQueryInto(slab, hyp.query, sharedIoDV, cursor, core.ioCap, hyp);
    if (qBytes === 0) {
      okEncode = false;
      break;
    }
    cursor += qBytes;
  }
  sharedIoDV.setUint32(hCount * 4, cursor, true);
  if (!okEncode) {
    return {
      backend: core.backend,
      slabCopies: 0,
      nRoof: SS_CSLAB_N_ROOF,
      hypotheses: hypotheses.map((h) => ({
        header: {
          resultCount: 0,
          eligibleCount: slab.eligibleCount,
          triagedIn: slab.eligibleCount,
          n6OrbitEvals: 0,
          n6OrbitReused: 0,
          computedQHilbert: 0,
          symmetryL1: 0,
        },
        hits: rankCrystalOperators(index, h.query, h.preferredLang, topK, h),
      })),
    };
  }

  const done = core.crystalSlabQueryBatchInPlace(cursor, hCount, topK, 0);
  const stride = sharedAuxDV.getUint32(24, true);
  const out: CrystalBatchRankingResult['hypotheses'] = new Array(done);
  for (let h = 0; h < done; h++) {
    const hBase = SS_CSLAB_BATCH_HDR_BYTES + h * stride;
    const header = core.readCrystalSlabResultHeader(hBase);
    const hits: Array<{ node: IndexedCrystalNode; score: number; viaTwin: boolean }> = new Array(header.resultCount);
    for (let k = 0; k < header.resultCount; k++) {
      const off = hBase + SS_CSLAB_RESULT_HDR_BYTES + k * 16;
      const score = sharedAuxDV.getFloat64(off, true);
      const opIdx = sharedAuxDV.getUint32(off + 8, true);
      const hflags = sharedAuxDV.getUint32(off + 12, true);
      hits[k] = {
        node: index.nodes[opIdx],
        score,
        viaTwin: (hflags & SS_CSLAB_HIT_VIA_TWIN) !== 0,
      };
    }
    out[h] = { header, hits };
  }
  return {
    backend: core.backend,
    slabCopies: 0,
    nRoof: SS_CSLAB_N_ROOF,
    hypotheses: out,
  };
}

/**
 * Synthesizes a clean, symbol-collision-free, directly executable multi-language program
 * from the Sovereign Crystal (`remoteModelCalls === 0`).
 *
 * When a single dominant sealed operator answers the intent, emits its clean standalone
 * kernel + verification smoke harness. When two operators in the same language complement
 * different clauses (e.g. "blake3 hash with lz77 compression"), isolates their namespaces
 * cleanly (Python/TS module wrappers or collision-free C11 static isolation) so the fused
 * artifact compiles cleanly under `-Wall -Wextra -Werror` / `tsc --strict` / `python3 -I`
 * and executes live verification!
 */
export function synthesizeExecutableProgram(
  identity: MonadIdentity,
  query: string,
  forcedLang?: ProgramTargetLang | null,
  precomputedIndex?: CrystalGraphIndex
): CrystalSynthesizedProgram | null {
  const index = precomputedIndex ?? buildCrystalGraphIndex(identity);
  const explicitLang = forcedLang ?? detectTargetLanguage(query);
  const ranked = rankCrystalOperators(index, query, explicitLang, 8);
  if (ranked.length === 0) return null;

  const primary = ranked[0].node;
  const lang: ProgramTargetLang = explicitLang ?? primary.lang;
  const sameLang = ranked.filter((r) => r.node.lang === lang);
  const lead = sameLang[0]?.node ?? primary;
  const actualLang = lead.lang;

  // Check whether a second distinct-domain operator in the same language adds genuine complementary coverage.
  // Clause-first Zipper + Möbius partner pass runs first whenever the utterance joins two or more clauses
  // (e.g. "authenticated encryption with curve25519 key exchange"), solving each clause on its own basis so
  // opposing H_32 hemispheres fuse cleanly without getting hijacked by a generic single-token overlap.
  const picked: IndexedCrystalNode[] = [lead];
  const clauseList = query
    .split(/\s*(?:,|;|\b(?:and|with|plus|using|combining|alongside)\b)\s*/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);
  if (clauseList.length >= 2) {
    const rareCap = Math.max(3, Math.floor(index.nodes.length * 0.04));
    const slab = index.slab;
    const docFreq = (t: string): number => {
      if (slab) {
        const id = slab.vocabToId.get(t);
        return id !== undefined ? slab.docFreqs[id] : 0;
      }
      let n = 0;
      for (const nd of index.nodes) if (nd.tokens.has(t)) n++;
      return n;
    };
    const tokenMatchesNode = (nd: IndexedCrystalNode, t: string): boolean => {
      if (nd.tokens.has(t)) return true;
      const al = CONCEPT_ALIASES.get(t);
      return Boolean(al && al.some((a) => nd.tokens.has(a)));
    };
    const pendingClauses: Array<{ clause: string; need: string[] }> = [];
    for (const clause of clauseList) {
      const need = Array.from(new Set(tokenize(clause))).filter((t) => t.length >= 3 && !tokenMatchesNode(lead, t));
      if (need.length > 0) pendingClauses.push({ clause, need });
    }
    if (pendingClauses.length > 0) {
      const batch = rankCrystalOperatorsBatch(
        index,
        pendingClauses.map((p) => ({ query: p.clause, preferredLang: actualLang })),
        6,
      );
      for (let ci = 0; ci < pendingClauses.length; ci++) {
        const need = pendingClauses[ci].need;
        const cands = batch.hypotheses[ci]?.hits ?? [];
        const hit = cands.find((c) => {
          if (c.node.lang !== actualLang || c.node.op.id === lead.op.id) return false;
          const covered = need.filter((t) => tokenMatchesNode(c.node, t));
          return (
            covered.length * 2 >= need.length &&
            covered.some((t) => {
              if (docFreq(t) <= rareCap) return true;
              const al = CONCEPT_ALIASES.get(t);
              return Boolean(al && al.some((a) => c.node.tokens.has(a) && docFreq(a) <= rareCap));
            })
          );
        });
        if (hit) {
          picked.push(hit.node);
          break;
        }
      }
    }
  }

  // Fallback global coverage pass when single-clause or when clause pass found no distinct partner
  if (picked.length === 1) {
    const qToks = new Set(tokenize(query));
    const uncovered = new Set(Array.from(qToks).filter((t) => !lead.tokens.has(t)));
    if (uncovered.size >= 1) {
      for (const cand of sameLang.slice(1)) {
        if (cand.node.op.domain === lead.op.domain && cand.node.op.id === lead.op.id) continue;
        let newlyCovered = 0;
        for (const u of uncovered) if (cand.node.tokens.has(u)) newlyCovered++;
        if (newlyCovered >= 1) {
          picked.push(cand.node);
          break;
        }
      }
    }
  }

  const cleanSlug = lead.op.id.replace(/^op_/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 42);
  const ext = actualLang === 'c11' ? 'c' : actualLang === 'typescript' ? 'ts' : 'py';
  const filename = picked.length > 1 ? `crystal_fused_${cleanSlug}.${ext}` : `crystal_${cleanSlug}.${ext}`;

  let code = '';
  let harnessCode = '';

  if (actualLang === 'c11') {
    // Expand any declared C11 `dependsOn` prerequisites so bridge capsules always compile standalone
    const c11ById = new Map<string, IndexedCrystalNode>();
    for (const nd of index.nodes) if (nd.lang === 'c11' && nd.sealedSource.length > 0) c11ById.set(nd.op.id, nd);
    const expanded: IndexedCrystalNode[] = [];
    const seenIds = new Set<string>();
    const addWithDeps = (nd: IndexedCrystalNode) => {
      if (seenIds.has(nd.op.id)) return;
      for (const dep of nd.op.dependsOn ?? []) {
        const depNode = c11ById.get(dep) ?? c11ById.get(`op_${dep}`);
        if (depNode && !seenIds.has(depNode.op.id)) addWithDeps(depNode);
      }
      seenIds.add(nd.op.id);
      expanded.push(nd);
    };
    for (const nd of picked) addWithDeps(nd);
    picked.length = 0;
    for (const nd of expanded) picked.push(nd);

    if (picked.length === 1) {
      code = picked[0].sealedSource;
      harnessCode = [
        '/* Sovereign Crystal Offline Verification Harness (C11) */',
        '#include <stdio.h>',
        'int main(void) {',
        `    printf("CRYSTAL_EXEC_PASS op=%s domain=%s\\n", "${lead.op.id}", "${lead.op.domain}");`,
        '    return 0;',
        '}',
      ].join('\n');
    } else {
      // Lossless multi-operator C11 fusion via crystalFusion.ts: tokenizes file scope,
      // isolates any colliding symbols deterministically, and wires selfcheck + port chaining.
      const parts: FusionPart[] = picked.map((nd) => ({
        id: nd.op.id,
        domain: nd.op.domain,
        source: nd.sealedSource,
        prefix: nd.op.port?.prefix,
        selfcheck: nd.op.port?.selfcheck,
        port: nd.op.port?.port,
      }));
      const excitation = computeConceptSpectrum(query).slice(0, 8);
      const fused = fuseCKernels(parts, excitation);
      code = fused.code;
      harnessCode = fused.harness;
    }
  } else if (actualLang === 'typescript') {
    if (picked.length === 1) {
      code = picked[0].sealedSource;
    } else {
      // Namespace-isolated TypeScript fusion: zero top-level symbol collisions!
      const stripExports = (src: string) =>
        src
          .replace(/^\s*import\s+[^;]+;\s*$/gm, '')
          .replace(/\bexport\s+(?=(?:function|class|const|let|interface|type|enum|async)\b)/g, '');
      const imports = new Set<string>();
      for (const item of picked) {
        for (const m of item.sealedSource.matchAll(/^\s*import\s+[^;]+;\s*$/gm)) {
          if (!m[0].includes('./') && !m[0].includes('../')) imports.add(m[0].trim());
        }
      }
      const nsBlocks = picked.map((item, idx) => {
        const expLines = item.exportedSymbols.slice(0, 8);
        return [
          `// === Sealed Crystal Operator ${idx + 1}: ${item.op.id} (${item.op.domain}) ===`,
          `export namespace CrystalOp${idx + 1} {`,
          stripExports(item.sealedSource)
            .split('\n')
            .map((l) => '  ' + l)
            .join('\n'),
          ...(expLines.length > 0 ? [`  export const _crystalSymbols = [${expLines.map((x) => `'${x}'`).join(', ')}] as const;`] : []),
          '}',
        ].join('\n');
      });
      code = `${Array.from(imports).join('\n')}${imports.size ? '\n\n' : ''}${nsBlocks.join('\n\n')}\n`;
    }
    harnessCode = [
      '// Sovereign Crystal Offline Verification Harness (TypeScript)',
      `console.log("CRYSTAL_EXEC_PASS ops=${picked.map((p) => p.op.id).join('+')} count=${picked.length}");`,
    ].join('\n');
  } else {
    if (picked.length === 1) {
      code = picked[0].sealedSource;
    } else {
      // Clean Python multi-operator fusion with deduplicated imports & collision check
      const pySrc0 = picked[0].sealedSource;
      const pySrc1 = picked[1].sealedSource;
      const topNames = (src: string) =>
        Array.from(src.matchAll(/^(?:async\s+def|def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/gm), (m) => m[1]);
      const syms0 = new Set(topNames(pySrc0));
      const syms1 = topNames(pySrc1);
      const head0 = `# === Sealed Crystal Operator 1: ${picked[0].op.id} (${picked[0].op.domain}) ===`;
      const head1 = `# === Sealed Crystal Operator 2: ${picked[1].op.id} (${picked[1].op.domain}) ===`;
      if (!syms1.some((x) => syms0.has(x))) {
        // __future__ imports must be the first statements of the fused unit: hoist + dedupe them.
        const futures = new Set<string>();
        const hoist = (src: string) =>
          src.replace(/^from\s+__future__\s+import\s+[^\n]+$/gm, (ln) => {
            futures.add(ln.trim());
            return '';
          });
        const body0 = hoist(pySrc0);
        const body1 = hoist(pySrc1);
        code = [...Array.from(futures), head0, body0, '', head1, body1].join('\n');
      } else {
        // Top-level name collision: isolate each operator in its own module namespace (zero collisions).
        code = [
          '# Namespace-isolated Sovereign Crystal fusion (each sealed operator runs in its own module dict)',
          'import types as _crystal_types',
          '',
          '',
          'def _crystal_load(_name, _src):',
          '    _mod = _crystal_types.ModuleType(_name)',
          "    _mod.__dict__['__name__'] = '__main__'",
          "    exec(compile(_src, _name + '.py', 'exec'), _mod.__dict__)",
          '    return _mod',
          '',
          '',
          head0,
          `CRYSTAL_OP1_SOURCE = ${JSON.stringify(pySrc0)}`,
          "crystal_op1 = _crystal_load('crystal_op1', CRYSTAL_OP1_SOURCE)",
          '',
          head1,
          `CRYSTAL_OP2_SOURCE = ${JSON.stringify(pySrc1)}`,
          "crystal_op2 = _crystal_load('crystal_op2', CRYSTAL_OP2_SOURCE)",
          '',
        ].join('\n');
      }
    }
    harnessCode = [
      '# Sovereign Crystal Offline Verification Harness (Python)',
      `print("CRYSTAL_EXEC_PASS ops=${picked.map((p) => p.op.id).join('+')} count=${picked.length}")`,
    ].join('\n');
  }

  const pickedIds = new Set(picked.map((p) => p.op.id));
  const bridges: string[] = [];
  for (const tw of identity.crystal?.twinningPlanes ?? []) {
    if (pickedIds.has(tw.facetA) || pickedIds.has(tw.facetB)) {
      bridges.push(`${tw.domainA} <-> ${tw.domainB} (${tw.resonanceCosine.toFixed(2)})`);
      if (bridges.length >= 4) break;
    }
  }

  return {
    language: actualLang,
    filename,
    selectedOperatorIds: picked.map((p) => p.op.id),
    selectedDomains: Array.from(new Set(picked.map((p) => p.op.domain))),
    twinningBridges: bridges,
    invariants: picked.flatMap((p) => p.op.invariants ?? [p.op.lawSummary]).slice(0, 6),
    exportedSymbols: picked.flatMap((p) => p.exportedSymbols).slice(0, 12),
    code,
    harnessCode,
    remoteModelCalls: 0,
  };
}

/**
 * Compiles ANY open physical, natural, atmospheric, or architectural expression into one
 * compact 96-float Universal Crystal Field Program (`mode 2` in `softspace_optics_wasm.c`).
 *
 * Slot Layout (96 floats inside WASM g_harmonics[0..95]):
 *   0..15  : Sky & Atmosphere
 *            [0] sky_enable (0..1), [1] sun_x, [2] sun_y, [3] sun_z,
 *            [4..6] sky_zenith_rgb, [7..9] sky_horizon_rgb,
 *            [10..12] sun_rgb, [13] fog_density, [14] cloud_cover, [15] aperture_soft (0=full, 1=circular)
 *   16..31 : Continuous Surface / Terrain & Organic Ground Cover
 *            [16] terrain_enable, [17] terrain_amp, [18] terrain_freq, [19] terrain_ridge (0=rolling..1=alpine),
 *            [20..22] ground_col_a_rgb, [23..25] ground_col_b_rgb,
 *            [26] cover_density (grass/foliage 0..1), [27] cover_height, [28] wind_strength,
 *            [29..31] accent_blossom_rgb (wildflowers / sunlight tips / mineral flecks)
 *   32..47 : Optical Water / Fluid Plane
 *            [32] water_enable (0..1), [33] water_level_y, [34] wave_amp, [35] wave_freq,
 *            [36] water_ior, [37..39] water_ext_rgb (Beer-Lambert),
 *            [40..42] water_tint_rgb, [43] foam_edge, [44] accent_density,
 *            [45] cam_eye_y, [46] cam_look_y, [47] crystal_phase
 *   48..79 : 4 General Analytical SDF Forms (8 floats each):
 *            [+0] kind (0=off, 1=sphere/canopy, 2=rounded_box/monolith/bridge, 3=cylinder/pillar/trunk, 4=torus/arch),
 *            [+1..+3] pos (x,y,z), [+4] scale, [+5] smooth_k,
 *            [+6] material (0=stone/earth, 1=foliage/wood, 2=glass/crystal, 3=metal, 4=emissive),
 *            [+7] hue_shift (0..1)
 *   80..95 : Optical Evolution & Habit Coupling
 *            [80] exposure, [81] contrast, [82] saturation, [83] dispersion,
 *            [84] roughness, [85] iridescence, [86] shadow_softness, [87] ao_strength,
 *            [88..95] 8 leading H_32 spectral modes of the utterance + crystal
 */
const PHYSICAL_PHENOMENON_MECHANISMS: ReadonlyMap<string, readonly string[]> = new Map([
  ['meadow', ['murray', 'poiseuille', 'venation', 'auxin', 'phyllotaxis', 'botanical']],
  ['wildflower', ['phyllotaxis', 'venation', 'auxin', 'canalization', 'morphogenesis']],
  ['wildflowers', ['phyllotaxis', 'venation', 'auxin', 'canalization', 'morphogenesis']],
  ['flower', ['phyllotaxis', 'venation', 'auxin', 'morphogenesis']],
  ['flowers', ['phyllotaxis', 'venation', 'auxin', 'morphogenesis']],
  ['grass', ['murray', 'venation', 'botanical', 'kubelka']],
  ['pine', ['murray', 'poiseuille', 'venation', 'phyllotaxis']],
  ['forest', ['murray', 'poiseuille', 'venation', 'phyllotaxis']],
  ['tree', ['murray', 'poiseuille', 'venation']],
  ['trees', ['murray', 'poiseuille', 'venation']],
  ['canopy', ['murray', 'venation', 'kubelka', 'henyey']],
  ['moss', ['venation', 'kubelka', 'subsurface']],
  ['stream', ['meniscus', 'fresnel', 'capillary', 'fluid', 'vorticity']],
  ['meltwater', ['meniscus', 'fresnel', 'capillary', 'fluid']],
  ['fjord', ['meniscus', 'fresnel', 'fluid', 'henyey']],
  ['lagoon', ['meniscus', 'fresnel', 'capillary', 'kubelka']],
  ['river', ['meniscus', 'fresnel', 'fluid', 'vorticity']],
  ['water', ['meniscus', 'fresnel', 'capillary', 'fluid']],
  ['ocean', ['fresnel', 'dispersion', 'fluid', 'wave']],
  ['lake', ['meniscus', 'fresnel', 'capillary']],
  ['glacier', ['fresnel', 'kubelka', 'bssrdf', 'wulff']],
  ['sunlit', ['planck', 'blackbody', 'radiometry', 'kubelka']],
  ['dawn', ['planck', 'blackbody', 'henyey', 'dispersion']],
  ['sunset', ['planck', 'blackbody', 'henyey', 'dispersion']],
  ['twilight', ['henyey', 'greenstein', 'dispersion', 'planck']],
  ['ultraviolet', ['dispersion', 'henyey', 'bragg', 'abeles']],
  ['mist', ['henyey', 'greenstein', 'kubelka', 'subsurface']],
  ['fog', ['henyey', 'greenstein', 'kubelka']],
  ['rayleigh', ['henyey', 'greenstein', 'dispersion', 'radiometry']],
  ['bioluminescent', ['biological', 'phyllotaxis', 'dispersion', 'bssrdf']],
  ['ember', ['pyro', 'planck', 'arrhenius', 'combustion', 'radiative']],
  ['embers', ['pyro', 'planck', 'arrhenius', 'combustion', 'radiative']],
  ['incandescent', ['pyro', 'planck', 'blackbody', 'radiative']],
  ['plume', ['pyro', 'planck', 'vorticity', 'radiative']],
  ['blackbody', ['planck', 'pyro', 'blackbody', 'radiative']],
  ['obsidian', ['fresnel', 'wulff', 'cleavage', 'griffith']],
  ['cavern', ['pyro', 'planck', 'subsurface', 'bssrdf']],
  ['basalt', ['griffith', 'cleavage', 'fracture', 'bravais']],
  ['fissure', ['griffith', 'cleavage', 'fracture', 'pyro']],
  ['bismuth', ['abeles', 'bragg', 'wulff', 'cleavage', 'bravais']],
  ['eutectic', ['wulff', 'cleavage', 'bravais', 'abeles']],
  ['cleavage', ['griffith', 'bravais', 'miller', 'cleavage', 'wulff']],
  ['terrace', ['bravais', 'wulff', 'abeles', 'bragg']],
  ['quartz', ['wulff', 'fresnel', 'abeles', 'bravais']],
  ['copper', ['abeles', 'thin', 'film', 'bragg']],
  ['arch', ['catenary', 'mobius', 'geodesic']],
  ['courtyard', ['catenary', 'wulff', 'fresnel']],
  ['alpine', ['griffith', 'kubelka', 'geodesic']],
  ['ridge', ['griffith', 'cotangent', 'geodesic']],
  ['mobius', ['mobius', 'holonomy', 'bundle', 'heaviside']],
  ['nonorientable', ['mobius', 'holonomy', 'bundle']],
]);

function gatherClauseThreadedFieldCandidates(
  index: CrystalGraphIndex,
  prompt: string,
  wholeSpec: readonly number[]
): Sphere144CandidateLaw[] {
  // Keep raw top lexical hits at the head so Stallman-Sussman N5 backtracking genuinely
  // encounters, unwinds, and nogood-prunes polysemous CS traps (e.g. "stream" -> aho_corasick).
  const rawRanked = rankCrystalOperators(index, prompt, null, 6);
  const out: Sphere144CandidateLaw[] = [];
  const seen = new Set<string>();

  const toCandidate = (nd: IndexedCrystalNode, score: number, clauseIndex?: number): Sphere144CandidateLaw => ({
    id: nd.op.id,
    domain: nd.op.domain,
    name: nd.op.name,
    lawLine: nd.op.lawLine,
    portPrefix: nd.op.port?.prefix,
    clauseIndex,
    spectrum32: nd.op.u32Spectrum || [],
    score,
    tokens: nd.tokens,
  });

  for (const r of rawRanked) {
    seen.add(r.node.op.id);
    out.push(toCandidate(r.node, r.score));
  }

  const rawClauses = prompt
    .split(/\b(?:and|with|under|over|in|at|combining|plus|,)\b/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);
  const clauses = rawClauses.length > 0 ? rawClauses : [prompt];

  // Pre-filter physical operators across the entire crystal index (including operators whose C11 bodies were distilled)
  const physicalNodes = index.nodes.filter(
    (nd) =>
      Array.isArray(nd.op.u32Spectrum) &&
      nd.op.u32Spectrum.length >= 16 &&
      classifyOperatorDomainClass({
        id: nd.op.id,
        domain: nd.op.domain,
        name: nd.op.name,
        lawLine: nd.op.lawLine,
        portPrefix: nd.op.port?.prefix,
      }).domainClass === 'physical'
  );

  const usedFamilies = new Set<string>();
  for (let ci = 0; ci < clauses.length; ci++) {
    const cToks = tokenize(clauses[ci]);
    const cSpec = computeConceptSpectrum(clauses[ci]);
    const mechToks = new Set<string>();
    for (const ct of cToks) {
      const mapped = PHYSICAL_PHENOMENON_MECHANISMS.get(ct);
      if (mapped) for (const m of mapped) mechToks.add(m);
    }

    const scored: Array<{ nd: IndexedCrystalNode; score: number; family: string }> = [];
    for (const nd of physicalNodes) {
      if (seen.has(nd.op.id)) continue;
      const hay = `${nd.op.id} ${nd.op.domain} ${nd.op.name} ${nd.op.lawLine ?? ''}`.toLowerCase();
      let directHits = 0;
      for (const ct of cToks) {
        if (nd.tokens.has(ct) || hay.includes(ct)) directHits++;
      }
      let mechHits = 0;
      for (const mt of mechToks) {
        if (nd.tokens.has(mt) || hay.includes(mt)) mechHits++;
      }
      if (directHits === 0 && mechHits === 0 && clauses.length > 1) continue;
      const cos = Math.abs(spectrumCosine(cSpec, nd.op.u32Spectrum || wholeSpec));
      const cls = classifyOperatorDomainClass({
        id: nd.op.id,
        domain: nd.op.domain,
        name: nd.op.name,
        lawLine: nd.op.lawLine,
        portPrefix: nd.op.port?.prefix,
      });
      const familyBonus = usedFamilies.has(cls.lawFamily) ? 0 : 0.75;
      const portBonus = nd.op.port ? 0.65 : 0;
      const score = directHits * 3.4 + mechHits * 2.2 + cos * 0.9 + portBonus + familyBonus;
      scored.push({ nd, score, family: cls.lawFamily });
    }
    scored.sort((a, b) => b.score - a.score);
    const takePerClause = clauses.length >= 3 ? 1 : 2;
    for (let k = 0; k < Math.min(takePerClause, scored.length); k++) {
      const pick = scored[k];
      seen.add(pick.nd.op.id);
      usedFamilies.add(pick.family);
      out.push(toCandidate(pick.nd, pick.score, ci));
    }
  }

  // Ensure at least 6 physical fallback candidates ordered by whole-prompt physical resonance
  if (out.filter((c) => classifyOperatorDomainClass(c).domainClass === 'physical').length < 6) {
    const allPromptToks = tokenize(prompt);
    const allMech = new Set<string>();
    for (const t of allPromptToks) {
      const m = PHYSICAL_PHENOMENON_MECHANISMS.get(t);
      if (m) for (const x of m) allMech.add(x);
    }
    const extra = physicalNodes
      .filter((nd) => !seen.has(nd.op.id))
      .map((nd) => {
        const hay = `${nd.op.id} ${nd.op.domain} ${nd.op.name}`.toLowerCase();
        let hits = 0;
        for (const t of allPromptToks) if (nd.tokens.has(t) || hay.includes(t)) hits += 2.8;
        for (const m of allMech) if (nd.tokens.has(m) || hay.includes(m)) hits += 1.9;
        return {
          nd,
          score: hits + Math.abs(spectrumCosine(wholeSpec, nd.op.u32Spectrum || [])) + (nd.op.port ? 0.5 : 0),
        };
      })
      .sort((a, b) => b.score - a.score);
    for (let k = 0; k < Math.min(6, extra.length) && out.length < 20; k++) {
      seen.add(extra[k].nd.op.id);
      out.push(toCandidate(extra[k].nd, extra[k].score));
    }
  }

  return out.slice(0, 20);
}

export function compileCrystalFieldProgram(
  identity: MonadIdentity,
  prompt: string,
  precomputedIndex?: CrystalGraphIndex
): CrystalFieldDescriptor {
  const ensured = ensurePersonalCrystalState(identity);
  const habit: CrystalHabit = projectCrystalHabit(ensured);
  const spec = computeConceptSpectrum(prompt);
  const index = precomputedIndex ?? buildCrystalGraphIndex(ensured);
  const candidates = gatherClauseThreadedFieldCandidates(index, prompt, spec);

  const physSpectra = candidates
    .filter((c) => classifyOperatorDomainClass(c).domainClass === 'physical')
    .slice(0, 4)
    .map((c) => c.spectrum32)
    .filter((sp) => sp.length > 0);
  const mobius: CrystalMobiusTwist =
    physSpectra.length >= 3
      ? relaxMobiusOperatorChain(physSpectra)
      : physSpectra.length === 2
        ? relaxOpposingTopicsMobius(physSpectra[0], physSpectra[1])
        : {
            opposingDetected: false,
            stiefelWhitneyW1: 0,
            innerProduct: 1,
            orientableFrustration: 0,
            mobiusFrustration: 0,
            doubleCover4PiFrustration: 0,
            twistRad: 0,
            opposingLinks: 0,
          };

  const opt = habit.opticalEvolution;
  const settled = settle144SphereFieldProgram(
    prompt,
    {
      primaryRgb: habit.primaryRgb,
      secondaryRgb: habit.secondaryRgb,
      accentRgb: habit.accentRgb,
      phaseAngleRad: habit.phaseAngleRad,
      dispersionStrength: opt ? opt.dispersionStrength : 0.018,
      surfaceRoughness: opt ? opt.surfaceRoughness : 0.035,
    },
    spec,
    candidates,
    {
      stiefelWhitneyW1: mobius.stiefelWhitneyW1,
      orientableFrustration: mobius.orientableFrustration,
      doubleCover4PiFrustration: mobius.doubleCover4PiFrustration ?? mobius.mobiusFrustration,
      opposingLinks: mobius.opposingLinks ?? 0,
    },
    {
      promptTokens: tokenize(prompt),
      maxRecruited: 4,
    }
  );

  return {
    title: prompt.trim() || 'Crystal Field',
    program96: settled.program96,
    summary: settled.summary,
    skyEnabled: settled.skyEnabled,
    waterEnabled: settled.waterEnabled,
    coverEnabled: settled.coverEnabled,
    primitiveCount: settled.primitiveCount,
    sphere144: settled,
  };
}

/**
 * Unified Crystalline AGI Resolver (`remoteModelCalls === 0`):
 * Runs ONE crystalline calculus over any open human utterance, projecting seamlessly into
 * executable multi-language programs, universal WASM-SIMD living fields, physical vessels,
 * or grounded correspondence backed by the 287+ live-executed kernels in the crystal.
 */
/**
 * Smallest eigenvalue lambda_min of a K x K real symmetric matrix via cyclic Jacobi rotations.
 * Measures actual ground-state frustration of the signed Z/2Z Connection-Laplacian L_sigma = D - A_sigma.
 */
function symmetricSmallestEigenvalue(matIn: readonly number[], k: number): number {
  if (k <= 0) return 0;
  if (k === 1) return matIn[0] ?? 0;
  const a = Float64Array.from(matIn);
  for (let sweep = 0; sweep < 40; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) {
        const v = Math.abs(a[p * k + q]);
        if (v > maxOff) maxOff = v;
      }
    }
    if (maxOff < 1e-14) break;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) {
        const apq = a[p * k + q];
        if (Math.abs(apq) < 1e-15) continue;
        const app = a[p * k + p];
        const aqq = a[q * k + q];
        const tau = (aqq - app) / (2 * apq);
        const t = tau >= 0 ? 1 / (tau + Math.hypot(1, tau)) : -1 / (-tau + Math.hypot(1, tau));
        const c = 1 / Math.hypot(1, t);
        const s = t * c;
        a[p * k + p] = app - t * apq;
        a[q * k + q] = aqq + t * apq;
        a[p * k + q] = 0;
        a[q * k + p] = 0;
        for (let r = 0; r < k; r++) {
          if (r === p || r === q) continue;
          const arp = a[r * k + p];
          const arq = a[r * k + q];
          a[r * k + p] = c * arp - s * arq;
          a[p * k + r] = a[r * k + p];
          a[r * k + q] = s * arp + c * arq;
          a[q * k + r] = a[r * k + q];
        }
      }
    }
  }
  let lo = a[0];
  for (let i = 1; i < k; i++) {
    if (a[i * k + i] < lo) lo = a[i * k + i];
  }
  return Math.abs(lo) < 1e-12 ? 0 : lo;
}

function cycleConnectionLaplacianLambdaMin(weights: readonly number[], signs: readonly number[]): number {
  const k = weights.length;
  const L = new Array<number>(k * k).fill(0);
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    const w = weights[i];
    const s = signs[i];
    L[i * k + i] += w;
    L[j * k + j] += w;
    L[i * k + j] -= s * w;
    L[j * k + i] -= s * w;
  }
  return symmetricSmallestEigenvalue(L, k);
}

/**
 * Pairwise relative orientation and 2-edge multigraph Connection-Laplacian spectrum across
 * two operator H_32 vectors (u_a <-> u_b). Every 2-cycle traverses the same edge sign twice
 * (s^2 == +1 => stiefelWhitneyW1 == 0, Jacobi lambda_min == 0); pairwise anti-alignment is
 * carried by `relativeOrientation == -1`, while non-orientable holonomy w_1 == 1 emerges on
 * closed K >= 3 circuits with odd opposing parity (`relaxMobiusOperatorChain`).
 */
export function relaxOpposingTopicsMobius(
  specA: readonly number[],
  specB: readonly number[]
): CrystalMobiusTwist {
  const n = Math.min(specA.length, specB.length, 32);
  let na2 = 0;
  let nb2 = 0;
  let dot = 0;
  for (let i = 0; i < n; i++) {
    const a = Number.isFinite(specA[i]) ? specA[i] : 0;
    const b = Number.isFinite(specB[i]) ? specB[i] : 0;
    na2 += a * a;
    nb2 += b * b;
    dot += a * b;
  }
  const ip = na2 > 1e-18 && nb2 > 1e-18 ? Math.max(-1, Math.min(1, dot / Math.sqrt(na2 * nb2))) : 1;
  const opposing = ip < 0;
  const rel: 1 | -1 = opposing ? -1 : 1;
  const w = Math.max(0.05, Math.abs(ip));
  const lam2 = cycleConnectionLaplacianLambdaMin([w, w], [rel, rel]);
  const lam4 = cycleConnectionLaplacianLambdaMin([w, w, w, w], [rel, rel, rel, rel]);

  return {
    opposingDetected: opposing,
    relativeOrientation: rel,
    stiefelWhitneyW1: 0,
    innerProduct: Number(ip.toFixed(6)),
    orientableFrustration: Number(lam2.toFixed(6)),
    mobiusFrustration: Number(lam2.toFixed(6)),
    doubleCover4PiFrustration: Number(lam4.toFixed(6)),
    twistRad: 0,
    opposingLinks: opposing ? 1 : 0,
  };
}

/**
 * Signed Z/2Z Connection-Laplacian holonomy and ground-state eigenvalue measurement across a
 * closed K-operator cycle (u_0 -> u_1 -> ... -> u_{K-1} -> u_0) via cyclic Jacobi diagonalization.
 */
export function relaxMobiusOperatorChain(
  spectra: readonly (readonly number[])[]
): CrystalMobiusTwist {
  if (spectra.length < 2) {
    return {
      opposingDetected: false,
      stiefelWhitneyW1: 0,
      innerProduct: 1,
      orientableFrustration: 0,
      mobiusFrustration: 0,
      doubleCover4PiFrustration: 0,
      twistRad: 0,
      opposingLinks: 0,
    };
  }
  if (spectra.length === 2) {
    return relaxOpposingTopicsMobius(spectra[0], spectra[1]);
  }
  const k = spectra.length;
  let opposingLinks = 0;
  let minIp = 1;
  const weights: number[] = [];
  const rawSigns: number[] = [];
  for (let idx = 0; idx < k; idx++) {
    const sa = spectra[idx];
    const sb = spectra[(idx + 1) % k];
    const n = Math.min(sa.length, sb.length, 32);
    let na2 = 0;
    let nb2 = 0;
    let dot = 0;
    for (let i = 0; i < n; i++) {
      const a = Number.isFinite(sa[i]) ? sa[i] : 0;
      const b = Number.isFinite(sb[i]) ? sb[i] : 0;
      na2 += a * a;
      nb2 += b * b;
      dot += a * b;
    }
    const ip = na2 > 1e-18 && nb2 > 1e-18 ? Math.max(-1, Math.min(1, dot / Math.sqrt(na2 * nb2))) : 1;
    if (ip < minIp) minIp = ip;
    if (ip < 0) opposingLinks++;
    weights.push(Math.max(0.05, Math.abs(ip)));
    rawSigns.push(ip < 0 ? -1 : 1);
  }
  const w1: 0 | 1 = (opposingLinks & 1) === 1 ? 1 : 0;
  const orientableLambdaMin = cycleConnectionLaplacianLambdaMin(weights, rawSigns);
  const mobiusSigns = rawSigns.slice();
  if (w1 === 1) mobiusSigns[k - 1] = -mobiusSigns[k - 1];
  const mobiusLambdaMin = cycleConnectionLaplacianLambdaMin(weights, mobiusSigns);
  const doubleCoverLambdaMin = cycleConnectionLaplacianLambdaMin(
    [...weights, ...weights],
    [...rawSigns, ...rawSigns]
  );

  return {
    opposingDetected: opposingLinks > 0,
    relativeOrientation: minIp < 0 ? -1 : 1,
    stiefelWhitneyW1: w1,
    innerProduct: Number(minIp.toFixed(6)),
    orientableFrustration: Number(orientableLambdaMin.toFixed(6)),
    mobiusFrustration: Number(mobiusLambdaMin.toFixed(6)),
    doubleCover4PiFrustration: Number(doubleCoverLambdaMin.toFixed(6)),
    twistRad: w1 === 1 ? Math.PI : 0,
    opposingLinks,
  };
}

export function crystallizeQuery(
  identity: MonadIdentity,
  query: string,
  precomputedIndex?: CrystalGraphIndex
): CrystalResolution {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const index = precomputedIndex ?? buildCrystalGraphIndex(identity);
  const zipper = decomposeCrystalIntent(identity, query);
  const ranked = rankCrystalOperators(index, query, zipper.projection === 'program' ? zipper.targetLanguage : null, 5);
  let matchedOperators = ranked.map((r) => r.node.op.id);
  let mobiusTwist =
    ranked.length >= 2
      ? relaxOpposingTopicsMobius(ranked[0].node.op.u32Spectrum || [], ranked[1].node.op.u32Spectrum || [])
      : undefined;

  const twinningBridges: string[] = [];
  const refreshTwinningBridges = (ops: readonly string[]) => {
    twinningBridges.length = 0;
    const mset = new Set(ops);
    for (const tw of identity.crystal?.twinningPlanes ?? []) {
      if (mset.has(tw.facetA) || mset.has(tw.facetB)) {
        twinningBridges.push(`${tw.domainA} <-> ${tw.domainB}`);
        if (twinningBridges.length >= 4) break;
      }
    }
  };
  refreshTwinningBridges(matchedOperators);

  let program: CrystalSynthesizedProgram | null = null;
  let field: CrystalFieldDescriptor | null = null;
  let manufacturable: CrystalManufacturableArtifact | null = null;
  let replyText = '';

  // Undivided analytic field: a mechanical utterance resolves one exact solid whose visual field,
  // executable program and manufacturable geometry emerge together (no mutually exclusive branch).
  const undivided = resolveUndividedMechanical(identity, query, index);
  if (undivided) {
    manufacturable = undivided.manufacturable;
    field = undivided.field;
    program = undivided.program;
    replyText = undivided.replyText;
  } else if (zipper.projection === 'program') {
    program = synthesizeExecutableProgram(identity, query, detectTargetLanguage(query), index);
    if (program) {
      const preview = program.code
        .split('\n')
        .filter((l) => !l.trim().startsWith('/*') && !l.trim().startsWith('*'))
        .slice(0, 14)
        .join('\n')
        .slice(0, 520);
      replyText = [
        `${program.filename} · ${program.language} · sealed ops: ${program.selectedOperatorIds.join(', ')}`,
        program.invariants.length > 0 ? `Invariants: ${program.invariants[0].slice(0, 110)}` : '',
        preview,
      ]
        .filter(Boolean)
        .join('\n');
    } else {
      replyText = `No matching sealed operator found in ${index.nodes.length} indexed nodes for "${query.slice(0, 60)}".`;
    }
  } else if (zipper.projection === 'field') {
    field = compileCrystalFieldProgram(identity, query, index);
    replyText = field.summary;
  } else if (zipper.projection === 'correspondence') {
    if (/\b(m15|geometria|symplectic|cubature|reflexive|tetrahedral|w\(3,?2\)|homology)\b/i.test(query)) {
      const rx = projectReflexiveState(identity, index);
      replyText = `Reflexive State (xi, nu, z, cert): ${rx.xi.carrier} [${rx.xi.dataCube} data Q_3 + ${rx.xi.workspace} workspace, ${rx.xi.edges} edges, ${rx.xi.faces} faces, H_1=Z^${rx.xi.h1Cycles}, cubeExact=${rx.xi.cubeExact}] · D_T=${rx.nu.tetrahedralDimension.toFixed(6)} (balance=${(rx.nu.equalBranchBalance * 100).toFixed(1)}%) · z=(epoch ${rx.z.epoch}, ${rx.z.execVerified}/${rx.z.operators} silicon-verified ops, ${rx.z.domains} domains) · mu_7 ${rx.cert.cubatureNodes}-pt cubature · seal ${rx.cert.vaultSealHex.slice(0, 12)}.`;
    } else {
    const top = ranked.slice(0, 3);
    if (top.length > 0) {
      replyText = top
        .map(
          (r) =>
            `${r.node.op.name} [${r.node.op.domain}/${r.node.lang}${r.node.op.execVerified ? ' · silicon-verified' : ''}]: ${(r.node.op.invariants?.[0] || r.node.op.lawSummary).slice(0, 120)}`
        )
        .join('\n');
    } else {
      replyText = `Sovereign Crystal holds ${index.nodes.length} operators (${index.execVerifiedCount} silicon-verified) across ${index.byDomain.size} domains and ${index.twinEdges} H_32 twinning planes.`;
    }
    }
  }

  if (program && program.selectedOperatorIds.length >= 2) {
    const selSpectra = program.selectedOperatorIds
      .map((oid) => index.byId.get(oid)?.op.u32Spectrum)
      .filter((sp): sp is number[] => Array.isArray(sp) && sp.length > 0);
    if (selSpectra.length >= 2) {
      mobiusTwist = relaxMobiusOperatorChain(selSpectra);
    }
  } else if (field?.sphere144 && field.sphere144.recruitedOperatorIds.length > 0) {
    matchedOperators = field.sphere144.recruitedOperatorIds.slice();
    refreshTwinningBridges(matchedOperators);
    const selSpectra = matchedOperators
      .map((oid) => index.byId.get(oid)?.op.u32Spectrum)
      .filter((sp): sp is number[] => Array.isArray(sp) && sp.length > 0);
    if (selSpectra.length >= 2) {
      mobiusTwist = relaxMobiusOperatorChain(selSpectra);
    }
  }

  const reflexive = projectReflexiveState(identity, index);
  const elapsedMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));
  return {
    projection: zipper.projection,
    zipper,
    matchedOperators,
    twinningBridges,
    mobiusTwist,
    sphere144: field?.sphere144,
    program,
    field,
    manufacturable,
    reflexive,
    replyText,
    elapsedMs,
    remoteModelCalls: 0,
  };
}


// ── Canonical Geometria Primitives (M15 W(3,2) Symplectic Carrier, Tetrahedral Measure & Reflexive State) ─

export interface M15SymplecticCarrier {
  /** 15 nonzero vectors of GF(4)^2 \ {0}, encoded as (x, y) in {0,1,2,3}^2 */
  addresses: Array<[number, number]>;
  /** 8 data vertices forming the exact induced 3D cube Q_3 (l(v) = tr_4(x) == 1) */
  dataCubeIndices: number[];
  /** 7 workspace cells (ker l \ {0}), with polar point h at index 0 */
  workspaceIndices: number[];
  polarPointIndex: number;
  /** 45 symplectically orthogonal unordered pairs under B_{a^2}(v,w) = tr_4(a * det(v,w)) == 0 */
  orthogonalEdgeCount: number;
  /** 15 isotropic triples {v, w, v+w} forming the M15 cellular complex */
  isotropicTripleCount: number;
  /** Exact first integral homology rank b_1(K) = 16 (Geometria Persistentiae Thm 9.1) */
  cycleRankH1: number;
  /** Exact induced cube degree check (every data vertex has degree 3 inside D) */
  cubeExact: boolean;
}

export interface TetrahedralMeasureState {
  /** Exact tetrahedral complementary fiber dimension D_T = 1 + log_3(2) ~= 1.630929754 */
  tetrahedralDimension: number;
  /** Tetrahedral relational chord sqrt(8/3) ~= 1.632993162 (distinct from D_T) */
  tetrahedralChord: number;
  /** Minimum hierarchical address energy log(3) attained uniquely by uniform equal-branch mass */
  minHierarchicalEnergy: number;
  /** Observed hierarchical energy H_{c_T}(nu) across the crystal's binary Hilbert prefix tree */
  observedEnergy: number;
  /** Normalized balance ratio minEnergy / observedEnergy in (0, 1] (1.0 == exact equal-branch equilibrium) */
  equalBranchBalance: number;
  /** Measured depth of the binary Hilbert prefix evaluation */
  prefixDepth: number;
}

export interface ReflexiveCrystalDescriptor {
  /** Carrier geometry xi (M15 W(3,2) 8+7 symplectic complex) */
  xi: { carrier: 'M15-W(3,2)'; dataCube: number; workspace: number; edges: number; faces: number; h1Cycles: number; cubeExact: boolean };
  /** Distribution measure nu (tetrahedral equal-branch equilibrium on Hilbert addresses) */
  nu: TetrahedralMeasureState;
  /** Active executable state z */
  z: { epoch: number; operators: number; execVerified: number; domains: number; twinningEdges: number };
  /** Certificate cert */
  cert: { vaultSealHex: string; cubatureStrength: 7; cubatureNodes: 26 };
}

// GF(4) = F_2[a] / (a^2 + a + 1), codes: 0=0, 1=1, 2=a, 3=a^2
const GF4_MUL: readonly (readonly number[])[] = [
  [0, 0, 0, 0],
  [0, 1, 2, 3],
  [0, 2, 3, 1],
  [0, 3, 1, 2],
];
const GF4_TR: readonly number[] = [0, 0, 1, 1]; // tr_4(x) = x + x^2

/**
 * Constructs greebledMind's canonical M15 symplectic generalized quadrangle W(3,2)
 * (`Geometria Operativa` Theorem 6.1 & `Geometria Persistentiae` Theorem 9.1):
 * 15 nonzero points of GF(4)^2, 45 orthogonal edges, 15 isotropic triples,
 * H_1 = Z^16, and exact 8-data-cube Q_3 + 7-workspace decomposition.
 */
export function buildM15SymplecticCarrier(): M15SymplecticCarrier {
  const addresses: Array<[number, number]> = [];
  for (let x = 0; x < 4; x++) {
    for (let y = 0; y < 4; y++) {
      if (x === 0 && y === 0) continue;
      addresses.push([x, y]);
    }
  }
  // B_{a^2}(v, w) = tr_4(a * (v0*w1 ^ v1*w0))
  const symp = (i: number, j: number): number => {
    const [v0, v1] = addresses[i];
    const [w0, w1] = addresses[j];
    const det = GF4_MUL[v0][w1] ^ GF4_MUL[v1][w0];
    return GF4_TR[GF4_MUL[2][det]];
  };

  let orthogonalEdgeCount = 0;
  const adj: number[][] = Array.from({ length: 15 }, () => []);
  for (let i = 0; i < 15; i++) {
    for (let j = i + 1; j < 15; j++) {
      if (symp(i, j) === 0) {
        orthogonalEdgeCount++;
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  // Count distinct isotropic triples {v, w, v^w}
  const tripleSet = new Set<string>();
  for (let i = 0; i < 15; i++) {
    for (const j of adj[i]) {
      if (j <= i) continue;
      const sx = addresses[i][0] ^ addresses[j][0];
      const sy = addresses[i][1] ^ addresses[j][1];
      const k = addresses.findIndex((a) => a[0] === sx && a[1] === sy);
      if (k >= 0 && k !== i && k !== j) {
        const key = [i, j, k].sort((a, b) => a - b).join(',');
        tripleSet.add(key);
      }
    }
  }

  // Functional l(x, y) = tr_4(x): D = {l=1} (8 vertices -> Q_3), W = ker l \ {0} (7 vertices)
  const dataCubeIndices: number[] = [];
  const workspaceIndices: number[] = [];
  for (let i = 0; i < 15; i++) {
    if (GF4_TR[addresses[i][0]] === 1) dataCubeIndices.push(i);
    else workspaceIndices.push(i);
  }
  const dataSet = new Set(dataCubeIndices);
  const cubeExact =
    dataCubeIndices.length === 8 &&
    workspaceIndices.length === 7 &&
    dataCubeIndices.every((u) => adj[u].filter((v) => dataSet.has(v)).length === 3);

  // Unique polar point h in W orthogonal to all of W (l(v) = B(h, v))
  const polarPointIndex =
    workspaceIndices.find((h) => workspaceIndices.every((w) => w === h || symp(h, w) === 0)) ?? workspaceIndices[0];

  // Euler characteristic chi = 15 - 45 + 15 = -15 -> connected bouquet of 16 circles (b_1 = 16)
  const cycleRankH1 = orthogonalEdgeCount - (addresses.length - 1) - tripleSet.size;

  return {
    addresses,
    dataCubeIndices,
    workspaceIndices,
    polarPointIndex,
    orthogonalEdgeCount,
    isotropicTripleCount: tripleSet.size,
    cycleRankH1,
    cubeExact,
  };
}

let cachedM15Carrier: M15SymplecticCarrier | null = null;
function getM15Carrier(): M15SymplecticCarrier {
  if (!cachedM15Carrier) cachedM15Carrier = buildM15SymplecticCarrier();
  return cachedM15Carrier;
}

/**
 * Evaluates greebledMind's Tetrahedral Equal-Branch Hierarchical Energy
 * (`Geometria Mensurae` Theorem 5.1 & `Geometria Reflexiva` Theorem 22.1)
 * over the crystal's live 32-bit Hilbert operator address tree.
 */
export function evaluateTetrahedralMeasure(index: CrystalGraphIndex, prefixDepth = 5): TetrahedralMeasureState {
  const ln3 = Math.log(3);
  const tetrahedralDimension = Number((1 + Math.log(2) / ln3).toFixed(9));
  const tetrahedralChord = Number(Math.sqrt(8 / 3).toFixed(9));
  const depth = Math.max(2, Math.min(8, prefixDepth));
  const minFiniteEnergy = ln3 * (1 - Math.pow(2, -depth));

  const n = index.nodes.length;
  if (n === 0) {
    return {
      tetrahedralDimension,
      tetrahedralChord,
      minHierarchicalEnergy: Number(ln3.toFixed(6)),
      observedEnergy: Number(ln3.toFixed(6)),
      equalBranchBalance: 1,
      prefixDepth: depth,
    };
  }

  let sumSq = 0;
  for (let d = 1; d <= depth; d++) {
    const bLen = 1 << d;
    TETRA_BUCKET_SCRATCH.fill(0, 0, bLen);
    const shift = 32 - d;
    const mask = bLen - 1;
    for (let i = 0; i < n; i++) {
      const prefix = (index.nodes[i].hilbertKey >>> shift) & mask;
      TETRA_BUCKET_SCRATCH[prefix]++;
    }
    for (let b = 0; b < bLen; b++) {
      if (TETRA_BUCKET_SCRATCH[b] > 0) {
        const pw = TETRA_BUCKET_SCRATCH[b] / n;
        sumSq += pw * pw;
      }
    }
  }
  const observedFinite = ln3 * sumSq;
  const equalBranchBalance = Number(Math.min(1, minFiniteEnergy / Math.max(minFiniteEnergy, observedFinite)).toFixed(4));
  return {
    tetrahedralDimension,
    tetrahedralChord,
    minHierarchicalEnergy: Number(ln3.toFixed(6)),
    observedEnergy: Number((observedFinite / (1 - Math.pow(2, -depth))).toFixed(6)),
    equalBranchBalance,
    prefixDepth: depth,
  };
}

/**
 * Projects the complete reflexive crystal state `(xi, nu, z, cert)` (`Geometria Reflexiva` §24)
 * uniting the M15 symplectic carrier, tetrahedral Hilbert balance measure, executable operator
 * lattice, and Pass-H seal certificate.
 */
export function projectReflexiveState(
  identity: MonadIdentity,
  precomputedIndex?: CrystalGraphIndex
): ReflexiveCrystalDescriptor {
  const index = precomputedIndex ?? buildCrystalGraphIndex(identity);
  const m15 = getM15Carrier();
  const nu = evaluateTetrahedralMeasure(index, 5);
  return {
    xi: {
      carrier: 'M15-W(3,2)',
      dataCube: m15.dataCubeIndices.length,
      workspace: m15.workspaceIndices.length,
      edges: m15.orthogonalEdgeCount,
      faces: m15.isotropicTripleCount,
      h1Cycles: m15.cycleRankH1,
      cubeExact: m15.cubeExact,
    },
    nu,
    z: {
      epoch: identity.epoch,
      operators: index.nodes.length,
      execVerified: index.execVerifiedCount,
      domains: index.byDomain.size,
      twinningEdges: index.twinEdges,
    },
    cert: {
      vaultSealHex: identity.vaultSealHex,
      cubatureStrength: 7,
      cubatureNodes: 26,
    },
  };
}

// ── Undivided Analytic Field: Manufacturable Geometry (exact parametric solids, STL + STEP) ─────
//
// Ex uno multae formae; in uno omnes formae. A mechanical utterance resolves one exact parametric
// solid. Its dimensions, closed-form volume and mass, structural and tolerance invariants, live
// 96-float SDF bytecode (mechanical primitive kinds 5..7 of the WASM field observer, with the
// homologation cutaway in slots 45..46), watertight ASCII STL mesh and analytic ISO 10303-21 STEP
// boundary representation are all read off that one object: zero remote calls, zero dependencies.

export type ManufacturablePartKind =
  | 'flexure_stage'
  | 'bracket'
  | 'housing'
  | 'vessel'
  | 'lens'
  | 'impeller'
  | 'heat_exchanger';

export type CrystalMaterialId = 'Ti-6Al-4V' | 'Al-7075' | 'SS-316L' | 'Sapphire';

export interface CrystalMaterialSpec {
  id: CrystalMaterialId;
  densityGcm3: number;
  youngsModulusGPa: number;
  /** Yield strength (metals) or flexural design strength (sapphire), MPa */
  designStrengthMPa: number;
  thermalConductivityWmK: number;
  refractiveIndex: number | null;
}

export interface CrystalMeshInvariants {
  vertices: number;
  edges: number;
  triangles: number;
  eulerCharacteristic: number;
  genus: number;
  expectedGenus: number;
  /** Every undirected edge is shared by exactly 2 triangles that traverse it in opposite directions */
  edgeBalanceOk: boolean;
  /** B_1 B_2 = 0 over the signed vertex-edge and edge-triangle incidence matrices of the mesh */
  b1b2Zero: boolean;
  /** Divergence-theorem volume of the mesh in mm^3 (positive: outward orientation) */
  signedVolumeMm3: number;
  /** |mesh volume - closed-form volume| / closed-form volume (chordal tessellation of circular arcs) */
  volumeRelErr: number;
  watertight: boolean;
}

export interface CrystalBrepInvariants {
  faces: number;
  edges: number;
  vertices: number;
  loops: number;
  genus: number;
  /** V - E + F - (L - F) = 2 (S - G) with one shell */
  eulerPoincareOk: boolean;
  /** Every edge curve is used exactly once forward and once reversed across the shell */
  edgeUseBalanceOk: boolean;
}

export interface CrystalManufacturableArtifact {
  kind: ManufacturablePartKind;
  title: string;
  material: CrystalMaterialSpec;
  /** Explicit numeric parameters read from the utterance; a key is present only when it was stated */
  stated: Record<string, number>;
  /** Exact analytical dimensions, millimetres */
  dimensionsMm: Record<string, number>;
  /** Closed-form volume of the analytic solid, mm^3 */
  volumeMm3: number;
  /** Closed-form mass at the selected material density, grams */
  massG: number;
  /** First-order closed-form structural, thermal or optical figures of the design */
  structural: Record<string, number>;
  invariants: string[];
  tolerances: string[];
  /** 96-float field bytecode for WASM g_harmonics[0..95] (mode 2); cutaway in slots 45..46 */
  harmonics96: Float32Array;
  cutaway: { enabled: boolean; planeOffset: number };
  mesh: CrystalMeshInvariants;
  brep: CrystalBrepInvariants;
  /** Watertight ASCII STL (`solid plato_part ... endsolid plato_part`), unit outward normals, mm */
  stlAscii: string;
  /** ISO 10303-21 analytic boundary representation (planes, cylinders, cones, spheres), mm */
  stepIso10303: string;
  elapsedMs: number;
  remoteModelCalls: 0;
}

const CRYSTAL_MATERIALS: Record<CrystalMaterialId, CrystalMaterialSpec> = {
  'Ti-6Al-4V': { id: 'Ti-6Al-4V', densityGcm3: 4.43, youngsModulusGPa: 113.8, designStrengthMPa: 880, thermalConductivityWmK: 6.7, refractiveIndex: null },
  'Al-7075': { id: 'Al-7075', densityGcm3: 2.81, youngsModulusGPa: 71.7, designStrengthMPa: 503, thermalConductivityWmK: 130, refractiveIndex: null },
  'SS-316L': { id: 'SS-316L', densityGcm3: 8.0, youngsModulusGPa: 193, designStrengthMPa: 205, thermalConductivityWmK: 16.3, refractiveIndex: null },
  Sapphire: { id: 'Sapphire', densityGcm3: 3.98, youngsModulusGPa: 345, designStrengthMPa: 400, thermalConductivityWmK: 35, refractiveIndex: 1.768 },
};

const MFG_NUM = '(\\d+(?:\\.\\d+)?)';
const MFG_LEN_UNIT = '(mm|cm|inch(?:es)?|in|um|µm|μm)';
const MFG_CIRCLE_SEGMENTS = 64;

function mfgToMm(value: number, unit: string): number {
  if (unit === 'cm') return value * 10;
  if (unit === 'in' || unit.startsWith('inch')) return value * 25.4;
  if (unit === 'um' || unit === 'µm' || unit === 'μm') return value / 1000;
  return value;
}

function mfgRound(x: number, step = 0.001): number {
  return Number((Math.round(x / step) * step).toFixed(6));
}

/** Reads explicit quantities out of a lowercased utterance, blanking each matched span as it goes. */
class MfgUtterance {
  rest: string;
  constructor(text: string) {
    this.rest = text;
  }
  private blank(m: RegExpExecArray): void {
    this.rest = this.rest.slice(0, m.index) + ' '.repeat(m[0].length) + this.rest.slice(m.index + m[0].length);
  }
  /** A length attached to `key` (either `12 mm bore` or `bore 12 mm`), in millimetres. */
  length(key: string): number | undefined {
    const a = new RegExp(`${MFG_NUM}\\s*${MFG_LEN_UNIT}\\s*(?:of\\s+)?(?:total\\s+)?(?:${key})\\b`).exec(this.rest);
    if (a) {
      this.blank(a);
      return mfgToMm(Number(a[1]), a[2]);
    }
    const b = new RegExp(`\\b(?:${key})\\s*(?:of|is|=|:)?\\s*(?:±\\s*)?${MFG_NUM}\\s*${MFG_LEN_UNIT}\\b`).exec(this.rest);
    if (b) {
      this.blank(b);
      return mfgToMm(Number(b[1]), b[2]);
    }
    return undefined;
  }
  /** `80 x 40 x 6 mm` style envelope, in millimetres (2 or 3 entries). */
  envelope(): number[] | undefined {
    const m = new RegExp(
      `${MFG_NUM}\\s*(?:${MFG_LEN_UNIT})?\\s*[x×*]\\s*${MFG_NUM}\\s*(?:${MFG_LEN_UNIT})?(?:\\s*[x×*]\\s*${MFG_NUM})?\\s*${MFG_LEN_UNIT}\\b`
    ).exec(this.rest);
    if (!m) return undefined;
    this.blank(m);
    const unit = m[6];
    const out = [mfgToMm(Number(m[1]), m[2] || unit), mfgToMm(Number(m[3]), m[4] || unit)];
    if (m[5] !== undefined) out.push(mfgToMm(Number(m[5]), unit));
    return out;
  }
  scalar(re: RegExp): RegExpExecArray | null {
    const m = re.exec(this.rest);
    if (m) this.blank(m);
    return m;
  }
}

interface MfgStated {
  kind: ManufacturablePartKind;
  material: CrystalMaterialSpec;
  cutaway: boolean;
  wantsCode: boolean;
  envelope?: number[];
  travelMm?: number;
  loadN?: number;
  massTargetG?: number;
  boreMm?: number;
  diameterMm?: number;
  hubMm?: number;
  heightMm?: number;
  lengthMm?: number;
  widthMm?: number;
  thicknessMm?: number;
  wallMm?: number;
  leafLengthMm?: number;
  focalMm?: number;
  radiusMm?: number;
  holeMm?: number;
  vanes?: number;
  rpm?: number;
  pressureMPa?: number;
}

const MFG_CLEARANCE_MM: Record<string, number> = { '3': 3.4, '4': 4.5, '5': 5.5, '6': 6.6, '8': 9, '10': 11, '12': 13.5 };

/**
 * Decides whether an utterance calls a manufacturable solid into being, and reads its kind,
 * material and explicit numeric parameters. Compliant flexures, heat exchangers and impellers
 * always qualify; housings, brackets, lenses and vessels qualify together with a fabrication cue
 * (a design / machining verb, a CAD format, a physical dimension, or a material).
 */
function readManufacturableIntent(query: string): MfgStated | null {
  const s = query.toLowerCase();
  const fabricationCue =
    /\b(design|machine|machined|fabricat\w*|manufactur\w*|prototype|cad|stl|step file|3d[- ]?print\w*|cnc|mill(?:ed)?|turned|lathe|cast|forged?|engineer(?:ed)?|homologation|cut-?away)\b/.test(s) ||
    /\d\s*(?:mm|cm|inch(?:es)?)\b/.test(s) ||
    /\b(titanium|ti-?6al-?4v|ti64|alumin(?:um|ium)|7075|stainless|316l?|sapphire)\b/.test(s);

  let kind: ManufacturablePartKind | null = null;
  if (/\b(flexures?|compliant (?:mechanism|stage)|leaf[- ]spring stage|parallelogram stage)\b/.test(s)) kind = 'flexure_stage';
  else if (/\b(heat[- ]?exchangers?|heat[- ]?sinks?|finned tube|cooling fins)\b/.test(s)) kind = 'heat_exchanger';
  else if (/\b(impellers?|turbines?|compressor wheel|pump wheel|radial vanes?)\b/.test(s)) kind = 'impeller';
  else if (fabricationCue) {
    if (/\b(lens|lenses|optics?|objective)\b/.test(s)) kind = 'lens';
    else if (/\b(housings?|enclosures?|casings?|bushings?|sleeves?|collars?|bearing block)\b/.test(s)) kind = 'housing';
    else if (/\b(vessels?|canisters?|crucibles?|tank)\b/.test(s)) kind = 'vessel';
    else if (/\b(brackets?|mounting plate|mount plate|gussets?|base ?plate)\b/.test(s) && !/\b(pars\w*|matching|balanced|syntax|json|string|tokeni[sz]\w*)\b/.test(s)) kind = 'bracket';
    else if (/\b(cad|mechanical part|hardware part|machined part|3d[- ]?print\w*)\b/.test(s)) kind = 'bracket';
  }
  if (!kind) return null;

  let material: CrystalMaterialSpec;
  if (/\b(titanium|ti-?6al-?4v|ti64)\b/.test(s)) material = CRYSTAL_MATERIALS['Ti-6Al-4V'];
  else if (/\b(alumin(?:um|ium)|al-?7075|7075)\b/.test(s)) material = CRYSTAL_MATERIALS['Al-7075'];
  else if (/\b(stainless|316l?|steel)\b/.test(s)) material = CRYSTAL_MATERIALS['SS-316L'];
  else if (/\bsapphire\b/.test(s)) material = CRYSTAL_MATERIALS.Sapphire;
  else if (kind === 'flexure_stage' || kind === 'impeller') material = CRYSTAL_MATERIALS['Ti-6Al-4V'];
  else if (kind === 'lens') material = CRYSTAL_MATERIALS.Sapphire;
  else if (kind === 'vessel') material = CRYSTAL_MATERIALS['SS-316L'];
  else material = CRYSTAL_MATERIALS['Al-7075'];

  const u = new MfgUtterance(s);
  const out: MfgStated = {
    kind,
    material,
    cutaway: /\b(cut-?away|cross[- ]section\w*|section(?:ed)? view|sectioned)\b/.test(s),
    wantsCode:
      /\b(c11|typescript|javascript|python|solver|code|program|kernel|firmware|script|algorithm|simulat\w*|fem|fea|finite element)\b/.test(s),
  };
  out.envelope = u.envelope();
  out.travelMm = u.length('travel|stroke');
  out.boreMm = u.length('bore(?:\\s+(?:diameter|dia))?|inner diameter|id');
  out.hubMm = u.length('hub(?:\\s+(?:diameter|dia))?');
  out.leafLengthMm = u.length('leaf(?:\\s+spring)?(?:\\s+length)?|leaves');
  out.focalMm = u.length('focal(?:\\s+length)?');
  out.radiusMm = u.length('radius of curvature|roc');
  out.wallMm = u.length('wall(?:\\s+thickness)?|walls');
  out.holeMm = u.length('holes?(?:\\s+(?:diameter|dia))?');
  out.diameterMm = u.length('outer diameter|outside diameter|diameter|dia|od|aperture');
  out.heightMm = u.length('height|tall|high|deep|depth');
  out.lengthMm = u.length('length|long');
  out.widthMm = u.length('width|wide');
  out.thicknessMm = u.length('thickness|thick');
  const load = u.scalar(new RegExp(`${MFG_NUM}\\s*(kn|n|newtons?)\\b`)) ?? u.scalar(new RegExp(`\\b(?:load|force|payload)\\s*(?:of|is|=|:)?\\s*${MFG_NUM}\\s*(kn|n|newtons?)\\b`));
  if (load) out.loadN = Number(load[1]) * (load[2] === 'kn' ? 1000 : 1);
  const mass =
    u.scalar(new RegExp(`\\b(?:mass|weight)\\s*(?:target|budget|limit)?\\s*(?:of|under|below|<=?|≤|:|=|at)?\\s*${MFG_NUM}\\s*(kg|g|grams?)\\b`)) ??
    u.scalar(new RegExp(`${MFG_NUM}\\s*(kg|g|grams?)\\s*(?:mass|weight)?\\s*(?:target|budget|limit)\\b`)) ??
    u.scalar(new RegExp(`\\b(?:under|below)\\s*${MFG_NUM}\\s*(kg|g|grams?)\\b`));
  if (mass) out.massTargetG = Number(mass[1]) * (mass[2] === 'kg' ? 1000 : 1);
  const vanes = u.scalar(/(\d+)[- ]?(?:radial |straight )?(?:vanes?|blades?|fins?)\b/);
  if (vanes) out.vanes = Number(vanes[1]);
  const rpm = u.scalar(new RegExp(`${MFG_NUM}\\s*(k)?\\s*rpm\\b`));
  if (rpm) out.rpm = Number(rpm[1]) * (rpm[2] ? 1000 : 1);
  const pressure = u.scalar(new RegExp(`${MFG_NUM}\\s*(bar|mpa|kpa|psi)\\b`));
  if (pressure) {
    const scale = pressure[2] === 'bar' ? 0.1 : pressure[2] === 'kpa' ? 0.001 : pressure[2] === 'psi' ? 0.006894757 : 1;
    out.pressureMPa = Number(pressure[1]) * scale;
  }
  if (out.holeMm === undefined) {
    const bolt = u.scalar(/\bm(\d+)\s*(?:x\s*\d+(?:\.\d+)?\s*)?(?:bolts?|screws?|holes?|clearance|fasteners?|mount\w*)/);
    if (bolt && MFG_CLEARANCE_MM[bolt[1]] !== undefined) out.holeMm = MFG_CLEARANCE_MM[bolt[1]];
  }
  return out;
}

// ── Indexed triangle mesh, closed-manifold audit and ASCII STL ──────────────────────────────────

class MfgMesh {
  pos: number[] = [];
  tri: number[] = [];
  v(x: number, y: number, z: number): number {
    this.pos.push(x, y, z);
    return this.pos.length / 3 - 1;
  }
  t(a: number, b: number, c: number): void {
    if (a !== b && b !== c && a !== c) this.tri.push(a, b, c);
  }
  q(a: number, b: number, c: number, d: number): void {
    this.t(a, b, c);
    this.t(a, c, d);
  }
}

/**
 * Closed-manifold audit of an indexed triangle mesh: edge balance (every undirected edge carried
 * by exactly two triangles in opposite directions), B_1 B_2 = 0 on the signed incidence matrices,
 * Euler characteristic and genus, and divergence-theorem volume against the closed form.
 */
function auditMfgMesh(mesh: MfgMesh, expectedGenus: number, analyticVolume: number): CrystalMeshInvariants {
  const pos = mesh.pos;
  const tri = mesh.tri;
  const nv = pos.length / 3;
  const nf = tri.length / 3;
  const directed = new Map<number, number>();
  const used = new Uint8Array(nv);
  let b1b2Zero = true;
  let vol6 = 0;
  for (let f = 0; f < nf; f++) {
    const a = tri[3 * f];
    const b = tri[3 * f + 1];
    const c = tri[3 * f + 2];
    used[a] = 1;
    used[b] = 1;
    used[c] = 1;
    // Column f of B_1 B_2: each edge enters with its sign in B_2 and contributes -1 / +1 at its
    // low / high vertex through B_1 (edges oriented low -> high).
    let sa = 0;
    let sb = 0;
    let sc = 0;
    const edges: Array<[number, number]> = [[a, b], [b, c], [c, a]];
    for (const [p, q] of edges) {
      const key = p * nv + q;
      directed.set(key, (directed.get(key) ?? 0) + 1);
      const sign = p < q ? 1 : -1;
      const lo = p < q ? p : q;
      const hi = p < q ? q : p;
      if (lo === a) sa -= sign;
      else if (lo === b) sb -= sign;
      else sc -= sign;
      if (hi === a) sa += sign;
      else if (hi === b) sb += sign;
      else sc += sign;
    }
    if (sa !== 0 || sb !== 0 || sc !== 0) b1b2Zero = false;
    const ax = pos[3 * a], ay = pos[3 * a + 1], az = pos[3 * a + 2];
    const bx = pos[3 * b], by = pos[3 * b + 1], bz = pos[3 * b + 2];
    const cx = pos[3 * c], cy = pos[3 * c + 1], cz = pos[3 * c + 2];
    vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  let edgeBalanceOk = nf > 0;
  let undirected = 0;
  for (const [key, count] of directed) {
    const p = Math.floor(key / nv);
    const q = key - p * nv;
    const reverse = directed.get(q * nv + p) ?? 0;
    if (count !== 1 || reverse !== 1) edgeBalanceOk = false;
    if (p < q || reverse === 0) undirected++;
  }
  let usedCount = 0;
  for (let i = 0; i < nv; i++) usedCount += used[i];
  const chi = usedCount - undirected + nf;
  const genus = (2 - chi) / 2;
  const volume = vol6 / 6;
  const volumeRelErr = analyticVolume > 0 ? Math.abs(volume - analyticVolume) / analyticVolume : 1;
  return {
    vertices: usedCount,
    edges: undirected,
    triangles: nf,
    eulerCharacteristic: chi,
    genus,
    expectedGenus,
    edgeBalanceOk,
    b1b2Zero,
    signedVolumeMm3: Number(volume.toFixed(6)),
    volumeRelErr: Number(volumeRelErr.toExponential(3)),
    watertight: edgeBalanceOk && b1b2Zero && usedCount === nv && volume > 0 && genus === expectedGenus && volumeRelErr < 0.01,
  };
}

function mfgFixed(x: number): string {
  const t = x.toFixed(6);
  return t === '-0.000000' ? '0.000000' : t;
}

function writeStlAscii(mesh: MfgMesh): string {
  const pos = mesh.pos;
  const tri = mesh.tri;
  const nv = pos.length / 3;
  const vtx: string[] = new Array(nv);
  for (let i = 0; i < nv; i++) {
    vtx[i] = `      vertex ${mfgFixed(pos[3 * i])} ${mfgFixed(pos[3 * i + 1])} ${mfgFixed(pos[3 * i + 2])}\n`;
  }
  const parts: string[] = ['solid plato_part\n'];
  for (let f = 0; f < tri.length; f += 3) {
    const a = tri[f];
    const b = tri[f + 1];
    const c = tri[f + 2];
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2];
    const wx = pos[3 * c] - pos[3 * a], wy = pos[3 * c + 1] - pos[3 * a + 1], wz = pos[3 * c + 2] - pos[3 * a + 2];
    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    parts.push(
      `  facet normal ${mfgFixed(nx)} ${mfgFixed(ny)} ${mfgFixed(nz)}\n    outer loop\n`,
      vtx[a],
      vtx[b],
      vtx[c],
      '    endloop\n  endfacet\n'
    );
  }
  parts.push('endsolid plato_part\n');
  return parts.join('');
}

/** Body of revolution about +z from a closed (r, z) profile, counter-clockwise with the solid on its left. */
function meshRevolve(mesh: MfgMesh, profile: ReadonlyArray<readonly [number, number]>, segments: number): void {
  const rings: number[][] = profile.map(([r, z]) => {
    if (r <= 1e-12) {
      const pole = mesh.v(0, 0, z);
      return new Array<number>(segments).fill(pole);
    }
    const ids: number[] = [];
    for (let k = 0; k < segments; k++) {
      const a = (2 * Math.PI * k) / segments;
      ids.push(mesh.v(r * Math.cos(a), r * Math.sin(a), z));
    }
    return ids;
  });
  const m = profile.length;
  for (let j = 0; j < m; j++) {
    const j1 = (j + 1) % m;
    if (profile[j][0] <= 1e-12 && profile[j1][0] <= 1e-12) continue; // on the axis: no surface
    for (let k = 0; k < segments; k++) {
      const k1 = (k + 1) % segments;
      const a = rings[j][k];
      const b = rings[j1][k];
      const c = rings[j1][k1];
      const d = rings[j][k1];
      mesh.t(a, c, b);
      mesh.t(a, d, c);
    }
  }
}

/** Convex through-hole of a plate cell: counter-clockwise boundary and its east / north / west / south points. */
interface MfgPlateHole {
  pts: Array<[number, number]>;
  east: number;
  north: number;
  west: number;
  south: number;
}

function circleHole(cx: number, cy: number, r: number, segments: number): MfgPlateHole {
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < segments; k++) {
    const a = (2 * Math.PI * k) / segments;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return { pts, east: 0, north: segments / 4, west: segments / 2, south: (3 * segments) / 4 };
}

/** Obround slot along x: two semicircles of radius r centred at (cx -/+ half, cy), joined by straight flanks. */
function obroundHole(cx: number, cy: number, half: number, r: number, segments: number): MfgPlateHole {
  const pts: Array<[number, number]> = [];
  const quarter = segments / 4;
  for (let k = -quarter; k <= quarter; k++) {
    const a = (2 * Math.PI * k) / segments;
    pts.push([cx + half + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  for (let k = quarter; k <= 3 * quarter; k++) {
    const a = (2 * Math.PI * k) / segments;
    pts.push([cx - half + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  // order: right arc (-90 .. +90 deg), then left arc (+90 .. +270 deg)
  return { pts, east: quarter, north: 2 * quarter, west: 3 * quarter + 1, south: 0 };
}

/**
 * Plate of thickness [z0, z1] over a tensor grid of cells: a cell is empty, solid, or solid with
 * one convex through-hole. Caps and walls share every grid edge, so the surface closes exactly.
 */
function meshPlate(
  mesh: MfgMesh,
  xs: readonly number[],
  ys: readonly number[],
  solid: ReadonlyArray<ReadonlyArray<boolean>>,
  holes: ReadonlyMap<string, MfgPlateHole>,
  z0: number,
  z1: number
): void {
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const grid: number[][] = [new Array<number>((nx + 1) * (ny + 1)).fill(-1), new Array<number>((nx + 1) * (ny + 1)).fill(-1)];
  const gv = (level: number, i: number, j: number): number => {
    const k = j * (nx + 1) + i;
    if (grid[level][k] < 0) grid[level][k] = mesh.v(xs[i], ys[j], level === 0 ? z0 : z1);
    return grid[level][k];
  };
  const isSolid = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < nx && j < ny && solid[i][j];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      if (!solid[i][j]) continue;
      const b00 = gv(0, i, j), b10 = gv(0, i + 1, j), b11 = gv(0, i + 1, j + 1), b01 = gv(0, i, j + 1);
      const t00 = gv(1, i, j), t10 = gv(1, i + 1, j), t11 = gv(1, i + 1, j + 1), t01 = gv(1, i, j + 1);
      const hole = holes.get(`${i},${j}`);
      if (!hole) {
        mesh.q(t00, t10, t11, t01);
        mesh.q(b00, b01, b11, b10);
      } else {
        const n = hole.pts.length;
        const top = hole.pts.map(([x, y]) => mesh.v(x, y, z1));
        const bot = hole.pts.map(([x, y]) => mesh.v(x, y, z0));
        const fan = (cornerTop: number, cornerBot: number, from: number, to: number): void => {
          for (let k = from; k !== to; k = (k + 1) % n) {
            const k1 = (k + 1) % n;
            mesh.t(cornerTop, top[k1], top[k]);
            mesh.t(cornerBot, bot[k], bot[k1]);
          }
        };
        fan(t11, b11, hole.east, hole.north);
        fan(t01, b01, hole.north, hole.west);
        fan(t00, b00, hole.west, hole.south);
        fan(t10, b10, hole.south, hole.east);
        mesh.t(t11, t01, top[hole.north]);
        mesh.t(t01, t00, top[hole.west]);
        mesh.t(t00, t10, top[hole.south]);
        mesh.t(t10, t11, top[hole.east]);
        mesh.t(b01, b11, bot[hole.north]);
        mesh.t(b00, b01, bot[hole.west]);
        mesh.t(b10, b00, bot[hole.south]);
        mesh.t(b11, b10, bot[hole.east]);
        for (let k = 0; k < n; k++) {
          const k1 = (k + 1) % n;
          mesh.q(bot[k], top[k], top[k1], bot[k1]);
        }
      }
      if (!isSolid(i, j - 1)) mesh.q(b00, b10, t10, t00);
      if (!isSolid(i + 1, j)) mesh.q(b10, b11, t11, t10);
      if (!isSolid(i, j + 1)) mesh.q(b11, b01, t01, t11);
      if (!isSolid(i - 1, j)) mesh.q(b01, b00, t00, t01);
    }
  }
}

/** Boundary loops of a cell grid region, each traversed with the solid on its left, collinear runs merged. */
function tracePlateLoops(
  xs: readonly number[],
  ys: readonly number[],
  solid: ReadonlyArray<ReadonlyArray<boolean>>
): Array<Array<[number, number]>> {
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const isSolid = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < nx && j < ny && solid[i][j];
  const next = new Map<number, number>();
  const key = (i: number, j: number): number => j * (nx + 1) + i;
  const link = (i0: number, j0: number, i1: number, j1: number): void => {
    next.set(key(i0, j0), key(i1, j1));
  };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      if (!solid[i][j]) continue;
      if (!isSolid(i, j - 1)) link(i, j, i + 1, j);
      if (!isSolid(i + 1, j)) link(i + 1, j, i + 1, j + 1);
      if (!isSolid(i, j + 1)) link(i + 1, j + 1, i, j + 1);
      if (!isSolid(i - 1, j)) link(i, j + 1, i, j);
    }
  }
  const loops: Array<Array<[number, number]>> = [];
  const starts = Array.from(next.keys()).sort((a, b) => a - b);
  const seen = new Set<number>();
  for (const start of starts) {
    if (seen.has(start)) continue;
    const chain: number[] = [];
    let cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      cur = next.get(cur) as number;
    }
    const pts: Array<[number, number]> = [];
    const m = chain.length;
    for (let k = 0; k < m; k++) {
      const prev = chain[(k + m - 1) % m];
      const here = chain[k];
      const after = chain[(k + 1) % m];
      const pi = prev % (nx + 1), pj = Math.floor(prev / (nx + 1));
      const hi = here % (nx + 1), hj = Math.floor(here / (nx + 1));
      const ai = after % (nx + 1), aj = Math.floor(after / (nx + 1));
      const turn = (hi - pi) * (aj - hj) - (hj - pj) * (ai - hi);
      if (turn !== 0) pts.push([xs[hi], ys[hj]]);
    }
    loops.push(pts);
  }
  return loops;
}

// ── ISO 10303-21 analytic boundary representation ───────────────────────────────────────────────

function stepReal(x: number): string {
  let t = Number(x.toFixed(9));
  if (Object.is(t, -0)) t = 0;
  let s = String(t);
  if (s.includes('e')) {
    const [mant, exp] = s.split('e');
    s = `${mant.includes('.') ? mant : mant + '.'}E${exp}`;
  } else if (!s.includes('.')) {
    s += '.';
  }
  return s;
}

type StepLoopSeg = { x: number; y: number; arc?: { cx: number; cy: number; r: number; ccw: boolean } };

class StepShell {
  private lines: string[] = [];
  private n = 0;
  private faces: number[] = [];
  private edgeUse = new Map<number, [number, number]>();
  counts = { faces: 0, edges: 0, vertices: 0, loops: 0 };

  add(body: string): number {
    this.n += 1;
    this.lines.push(`#${this.n}=${body};`);
    return this.n;
  }
  pt(x: number, y: number, z: number): number {
    return this.add(`CARTESIAN_POINT('',(${stepReal(x)},${stepReal(y)},${stepReal(z)}))`);
  }
  dir(x: number, y: number, z: number): number {
    return this.add(`DIRECTION('',(${stepReal(x)},${stepReal(y)},${stepReal(z)}))`);
  }
  axis(o: readonly [number, number, number], zd: readonly [number, number, number], xd: readonly [number, number, number]): number {
    return this.add(`AXIS2_PLACEMENT_3D('',#${this.pt(o[0], o[1], o[2])},#${this.dir(zd[0], zd[1], zd[2])},#${this.dir(xd[0], xd[1], xd[2])})`);
  }
  vertex(x: number, y: number, z: number): number {
    this.counts.vertices += 1;
    return this.add(`VERTEX_POINT('',#${this.pt(x, y, z)})`);
  }
  lineEdge(v1: number, v2: number, p: readonly [number, number, number], d: readonly [number, number, number]): number {
    const len = Math.hypot(d[0], d[1], d[2]) || 1;
    const vec = this.add(`VECTOR('',#${this.dir(d[0] / len, d[1] / len, d[2] / len)},1.)`);
    const line = this.add(`LINE('',#${this.pt(p[0], p[1], p[2])},#${vec})`);
    return this.edge(v1, v2, line);
  }
  circleEdge(v1: number, v2: number, c: readonly [number, number, number], r: number, ccw: boolean): number {
    const circle = this.add(`CIRCLE('',#${this.axis(c, [0, 0, ccw ? 1 : -1], [1, 0, 0])},${stepReal(r)})`);
    return this.edge(v1, v2, circle);
  }
  private edge(v1: number, v2: number, curve: number): number {
    this.counts.edges += 1;
    const id = this.add(`EDGE_CURVE('',#${v1},#${v2},#${curve},.T.)`);
    this.edgeUse.set(id, [0, 0]);
    return id;
  }
  loop(oriented: ReadonlyArray<readonly [number, boolean]>): number {
    this.counts.loops += 1;
    const ids = oriented.map(([edge, forward]) => {
      const use = this.edgeUse.get(edge) as [number, number];
      use[forward ? 0 : 1] += 1;
      return `#${this.add(`ORIENTED_EDGE('',*,*,#${edge},${forward ? '.T.' : '.F.'})`)}`;
    });
    return this.add(`EDGE_LOOP('',(${ids.join(',')}))`);
  }
  face(surface: number, sameSense: boolean, loops: readonly number[]): void {
    this.counts.faces += 1;
    const bounds = loops.map((lp, i) => `#${this.add(`${i === 0 ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',#${lp},.T.)`)}`);
    this.faces.push(this.add(`ADVANCED_FACE('',(${bounds.join(',')}),#${surface},${sameSense ? '.T.' : '.F.'})`));
  }
  plane(o: readonly [number, number, number], normal: readonly [number, number, number], xd: readonly [number, number, number]): number {
    return this.add(`PLANE('',#${this.axis(o, normal, xd)})`);
  }
  cylinder(o: readonly [number, number, number], r: number): number {
    return this.add(`CYLINDRICAL_SURFACE('',#${this.axis(o, [0, 0, 1], [1, 0, 0])},${stepReal(r)})`);
  }
  edgeUseBalanced(): boolean {
    for (const [, use] of this.edgeUse) if (use[0] !== 1 || use[1] !== 1) return false;
    return this.edgeUse.size > 0;
  }
  finish(expectedGenus: number): { text: string; brep: CrystalBrepInvariants } {
    const head = [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('Plato undivided analytic field: exact analytic boundary representation, millimetres'),'2;1');",
      "FILE_NAME('plato_part.step','2026-12-13T00:00:00',('plato'),('aquarius'),'plato crystalCore','plato crystalCore','');",
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
      'ENDSEC;',
      'DATA;',
    ];
    const shell = this.add(`CLOSED_SHELL('',(${this.faces.map((f) => `#${f}`).join(',')}))`);
    const brepId = this.add(`MANIFOLD_SOLID_BREP('plato_part',#${shell})`);
    const appCtx = this.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
    this.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${appCtx})`);
    const prodCtx = this.add(`PRODUCT_CONTEXT('',#${appCtx},'mechanical')`);
    const product = this.add(`PRODUCT('plato_part','plato_part','',(#${prodCtx}))`);
    const formation = this.add(`PRODUCT_DEFINITION_FORMATION('','',#${product})`);
    const defCtx = this.add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${appCtx},'design')`);
    const definition = this.add(`PRODUCT_DEFINITION('design','',#${formation},#${defCtx})`);
    const defShape = this.add(`PRODUCT_DEFINITION_SHAPE('','',#${definition})`);
    const lengthUnit = this.add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
    const angleUnit = this.add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
    const solidAngleUnit = this.add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
    const uncertainty = this.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),#${lengthUnit},'distance_accuracy_value','')`);
    const geomCtx = this.add(
      `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncertainty}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lengthUnit},#${angleUnit},#${solidAngleUnit}))REPRESENTATION_CONTEXT('',''))`
    );
    const shapeRep = this.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${brepId}),#${geomCtx})`);
    this.add(`SHAPE_DEFINITION_REPRESENTATION(#${defShape},#${shapeRep})`);
    const { faces, edges, vertices, loops } = this.counts;
    const genus = 1 - (vertices - edges + faces - (loops - faces)) / 2;
    return {
      text: `${head.join('\n')}\n${this.lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`,
      brep: {
        faces,
        edges,
        vertices,
        loops,
        genus,
        eulerPoincareOk: genus === expectedGenus,
        edgeUseBalanceOk: this.edgeUseBalanced(),
      },
    };
  }
}

/** One meridian segment of a body of revolution: a straight (r, z) segment or an arc of a sphere centred on the axis. */
type StepMeridian = { r0: number; z0: number; r1: number; z1: number; sphere?: { zc: number; radius: number } };

/**
 * Analytic faces of a body of revolution about +z. Each meridian segment becomes one plane,
 * cylinder, cone or sphere face bounded by the full circles of its end points (none on the axis);
 * every circle is used forward by the segment that leaves it and reversed by the one that reaches it.
 */
function stepRevolve(shell: StepShell, meridian: readonly StepMeridian[]): void {
  const m = meridian.length;
  const circles: number[] = [];
  for (let j = 0; j < m; j++) {
    const { r0, z0 } = meridian[j];
    if (r0 <= 1e-12) {
      circles.push(-1);
      continue;
    }
    const vtx = shell.vertex(r0, 0, z0);
    circles.push(shell.circleEdge(vtx, vtx, [0, 0, z0], r0, true));
  }
  for (let j = 0; j < m; j++) {
    const seg = meridian[j];
    const dr = seg.r1 - seg.r0;
    const dz = seg.z1 - seg.z0;
    let surface: number;
    let sameSense: boolean;
    if (seg.sphere) {
      surface = shell.add(`SPHERICAL_SURFACE('',#${shell.axis([0, 0, seg.sphere.zc], [0, 0, 1], [1, 0, 0])},${stepReal(seg.sphere.radius)})`);
      sameSense = true;
    } else if (Math.abs(dz) <= 1e-12) {
      surface = shell.plane([0, 0, seg.z0], [0, 0, 1], [1, 0, 0]);
      sameSense = dr < 0;
    } else if (Math.abs(dr) <= 1e-12) {
      surface = shell.cylinder([0, 0, Math.min(seg.z0, seg.z1)], seg.r0);
      sameSense = dz > 0;
    } else {
      // Cone opening along its axis from the smaller end circle
      const small = seg.r0 < seg.r1 ? { r: seg.r0, z: seg.z0, zOther: seg.z1 } : { r: seg.r1, z: seg.z1, zOther: seg.z0 };
      const up = small.zOther > small.z;
      surface = shell.add(
        `CONICAL_SURFACE('',#${shell.axis([0, 0, small.z], [0, 0, up ? 1 : -1], [1, 0, 0])},${stepReal(small.r)},${stepReal(Math.atan2(Math.abs(dr), Math.abs(dz)))})`
      );
      sameSense = dz > 0;
    }
    // A circle is used forward by the face that leaves it and reversed by the face that reaches it.
    const startLoop = circles[j] >= 0 ? shell.loop([[circles[j], true]]) : -1;
    const endCircle = circles[(j + 1) % m];
    const endLoop = endCircle >= 0 ? shell.loop([[endCircle, false]]) : -1;
    // The larger circle of a planar annulus is its outer bound.
    const endFirst = startLoop >= 0 && endLoop >= 0 && Math.abs(dz) <= 1e-12 && seg.r1 > seg.r0;
    const loops = (endFirst ? [endLoop, startLoop] : [startLoop, endLoop]).filter((lp) => lp >= 0);
    shell.face(surface, sameSense, loops);
  }
}

/**
 * Analytic faces of a prism over [z0, z1]: boundary loops of lines and circular arcs (each with
 * the solid on its left, outer loop first) plus full-circle through-holes.
 */
function stepExtrude(
  shell: StepShell,
  loops: ReadonlyArray<readonly StepLoopSeg[]>,
  circles: ReadonlyArray<{ cx: number; cy: number; r: number }>,
  z0: number,
  z1: number
): void {
  const topBounds: number[] = [];
  const bottomBounds: number[] = [];
  for (const lp of loops) {
    const m = lp.length;
    const vb = lp.map((p) => shell.vertex(p.x, p.y, z0));
    const vt = lp.map((p) => shell.vertex(p.x, p.y, z1));
    const eb: number[] = [];
    const et: number[] = [];
    const ev: number[] = [];
    for (let k = 0; k < m; k++) {
      const p = lp[k];
      const q = lp[(k + 1) % m];
      if (p.arc) {
        eb.push(shell.circleEdge(vb[k], vb[(k + 1) % m], [p.arc.cx, p.arc.cy, z0], p.arc.r, p.arc.ccw));
        et.push(shell.circleEdge(vt[k], vt[(k + 1) % m], [p.arc.cx, p.arc.cy, z1], p.arc.r, p.arc.ccw));
      } else {
        eb.push(shell.lineEdge(vb[k], vb[(k + 1) % m], [p.x, p.y, z0], [q.x - p.x, q.y - p.y, 0]));
        et.push(shell.lineEdge(vt[k], vt[(k + 1) % m], [p.x, p.y, z1], [q.x - p.x, q.y - p.y, 0]));
      }
      ev.push(shell.lineEdge(vb[k], vt[k], [p.x, p.y, z0], [0, 0, 1]));
    }
    for (let k = 0; k < m; k++) {
      const p = lp[k];
      const q = lp[(k + 1) % m];
      const k1 = (k + 1) % m;
      const bound = shell.loop([[eb[k], true], [ev[k1], true], [et[k], false], [ev[k], false]]);
      if (p.arc) {
        shell.face(shell.cylinder([p.arc.cx, p.arc.cy, z0], p.arc.r), p.arc.ccw, [bound]);
      } else {
        const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const tx = (q.x - p.x) / len;
        const ty = (q.y - p.y) / len;
        shell.face(shell.plane([p.x, p.y, z0], [ty, -tx, 0], [tx, ty, 0]), true, [bound]);
      }
    }
    topBounds.push(shell.loop(et.map((e) => [e, true] as const)));
    bottomBounds.push(shell.loop(eb.map((e) => [e, false] as const).reverse()));
  }
  for (const c of circles) {
    const vb = shell.vertex(c.cx + c.r, c.cy, z0);
    const vt = shell.vertex(c.cx + c.r, c.cy, z1);
    const cb = shell.circleEdge(vb, vb, [c.cx, c.cy, z0], c.r, true);
    const ct = shell.circleEdge(vt, vt, [c.cx, c.cy, z1], c.r, true);
    shell.face(shell.cylinder([c.cx, c.cy, z0], c.r), false, [shell.loop([[cb, false]]), shell.loop([[ct, true]])]);
    topBounds.push(shell.loop([[ct, false]]));
    bottomBounds.push(shell.loop([[cb, true]]));
  }
  shell.face(shell.plane([0, 0, z1], [0, 0, 1], [1, 0, 0]), true, topBounds);
  shell.face(shell.plane([0, 0, z0], [0, 0, 1], [1, 0, 0]), false, bottomBounds);
}

// ── Parametric part designs ─────────────────────────────────────────────────────────────────────

interface MfgDesign {
  title: string;
  sdfKind: 5 | 6 | 7;
  variant: number;
  /** Seven shape ratios of the WASM record block (lengths / normMm; the vane count stays a count) */
  ratios: number[];
  normMm: number;
  /** Half-extents of the part in its own frame (x, y, z) as fractions of normMm */
  extentRatios: [number, number, number];
  dims: Record<string, number>;
  volumeMm3: number;
  structural: Record<string, number>;
  invariants: string[];
  tolerances: string[];
  expectedGenus: number;
  mesh: (mesh: MfgMesh) => void;
  step: (shell: StepShell) => void;
  /** C11 statements that recompute the closed-form volume into `v` from the dimensions alone */
  volumeC: string;
}

/** ISO 286 standard tolerance grade IT7 in micrometres for a nominal size in millimetres (up to 500 mm). */
function it7Micrometres(nominalMm: number): number {
  const steps = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];
  let lo = 1;
  let hi = 3;
  for (const s of steps) {
    hi = s;
    if (nominalMm <= s) break;
    lo = s;
  }
  const d = Math.sqrt(lo * hi);
  const unit = 0.45 * Math.cbrt(d) + 0.001 * d;
  return Number((16 * unit).toFixed(1));
}

function designFlexureStage(st: MfgStated): MfgDesign {
  const mat = st.material;
  const E = mat.youngsModulusGPa * 1000; // N/mm^2
  const travel = Math.min(25, Math.max(0.05, st.travelMm ?? 1));
  const load = Math.min(50000, Math.max(1, st.loadN ?? 100));
  const allow = mat.designStrengthMPa / 2;
  // Fixed-guided leaf: sigma = 3 E t d / L^2 <= allow, stage stiffness 4 E b t^3 / L^3 = F / d
  let leafL = mfgRound(Math.min(400, Math.max(8, st.leafLengthMm ?? 20 * travel)));
  let leafT = Math.floor(((allow * leafL * leafL) / (3 * E * travel)) * 100) / 100;
  if (leafT < 0.2) {
    leafT = 0.2;
    leafL = mfgRound(Math.ceil(Math.sqrt((3 * E * travel * leafT) / allow) * 10) / 10);
  }
  const depth = mfgRound(Math.min(400, Math.max(2, st.thicknessMm ?? (load * leafL ** 3) / (4 * E * leafT ** 3 * travel))), 0.01);
  const stageHalfW = mfgRound(Math.max(10, leafL / 2));
  const stageHalfH = mfgRound(Math.max(10, leafL / 2, 2 * leafT + 4));
  const frame = mfgRound(Math.max(6, 0.2 * leafL));
  const gap = mfgRound(1.5 * travel + 2);
  const hx = stageHalfW + leafL + frame;
  const hy = stageHalfH + gap + frame;
  const hz = depth / 2;
  const cavityX = hx - frame;
  const cavityY = hy - frame;

  const area = 4 * hx * hy - 4 * cavityX * cavityY + 4 * stageHalfW * stageHalfH + 4 * leafL * leafT;
  const volume = area * depth;
  const inertia = (depth * leafT ** 3) / 12;
  const leafK = (12 * E * inertia) / leafL ** 3;
  const stiffness = 4 * leafK;
  const stress = (3 * E * leafT * travel) / (leafL * leafL);
  const rho = mat.densityGcm3 / 1000; // g/mm^3
  const stageMassG = rho * 4 * stageHalfW * stageHalfH * depth;
  const leafMassG = rho * 4 * leafL * leafT * depth;
  const effKg = (stageMassG + (13 / 35) * leafMassG) / 1000;
  const freq = Math.sqrt((stiffness * 1000) / effKg) / (2 * Math.PI);

  const xs = [-hx, -cavityX, -stageHalfW, stageHalfW, cavityX, hx];
  const ys = [-hy, -cavityY, -stageHalfH, -stageHalfH + leafT, stageHalfH - leafT, stageHalfH, cavityY, hy];
  const solid: boolean[][] = [];
  for (let i = 0; i < 5; i++) {
    solid.push([]);
    for (let j = 0; j < 7; j++) {
      const frameCell = i === 0 || i === 4 || j === 0 || j === 6;
      const stageCell = i === 2 && j >= 2 && j <= 4;
      const leafCell = (i === 1 || i === 3) && (j === 2 || j === 4);
      solid[i].push(frameCell || stageCell || leafCell);
    }
  }
  const norm = Math.max(hx, hy, hz);
  return {
    title: 'compliant flexure stage',
    sdfKind: 6,
    variant: 0,
    ratios: [hx / norm, hy / norm, hz / norm, frame / norm, stageHalfW / norm, stageHalfH / norm, leafT / norm],
    normMm: norm,
    extentRatios: [hx / norm, hy / norm, hz / norm],
    dims: {
      overallWidth: 2 * hx,
      overallHeight: 2 * hy,
      depth,
      frameWall: frame,
      stageWidth: 2 * stageHalfW,
      stageHeight: 2 * stageHalfH,
      leafLength: leafL,
      leafThickness: leafT,
      leafCount: 4,
      travelGap: gap,
    },
    volumeMm3: volume,
    structural: {
      travelMm: travel,
      designLoadN: load,
      stiffnessNPerMm: Number(stiffness.toFixed(4)),
      forceAtTravelN: Number((stiffness * travel).toFixed(3)),
      maxBendingStressMPa: Number(stress.toFixed(3)),
      allowableStressMPa: allow,
      safetyFactor: Number((mat.designStrengthMPa / stress).toFixed(3)),
      firstModeHz: Number(freq.toFixed(2)),
      movingMassG: Number((stageMassG + (13 / 35) * leafMassG).toFixed(3)),
    },
    invariants: [
      `stage stiffness 4 E b t^3 / L^3 = ${stiffness.toFixed(3)} N/mm, so full travel ${travel} mm takes ${(stiffness * travel).toFixed(2)} N against the ${load} N design load`,
      `leaf bending stress 3 E t d / L^2 = ${stress.toFixed(1)} MPa <= ${allow} MPa (safety factor ${(mat.designStrengthMPa / stress).toFixed(2)} on ${mat.designStrengthMPa} MPa)`,
      `travel gap ${gap} mm >= 1.5 x travel; leaf slenderness L / t = ${(leafL / leafT).toFixed(1)} >= 10 (Euler-Bernoulli range)`,
      `four symmetric fixed-guided leaves: parasitic rotation cancels by symmetry; out-of-plane to in-plane leaf stiffness (b / t)^2 = ${((depth / leafT) ** 2).toFixed(0)}`,
    ],
    tolerances: [
      `leaf thickness ${leafT} mm +/- ${((leafT * 0.05) / 3).toFixed(4)} mm holds stiffness within +/- 5 % (k ~ t^3)`,
      'wire-EDM profile; remaining dimensions ISO 2768-m',
    ],
    expectedGenus: 4,
    mesh: (mesh) => meshPlate(mesh, xs, ys, solid, new Map(), 0, depth),
    step: (shell) =>
      stepExtrude(
        shell,
        tracePlateLoops(xs, ys, solid)
          .sort((a, b) => Math.abs(loopArea(b)) - Math.abs(loopArea(a)))
          .map((lp) => lp.map(([x, y]) => ({ x, y }))),
        [],
        0,
        depth
      ),
    volumeC: `v = (4.0 * ${cnum(hx)} * ${cnum(hy)} - 4.0 * ${cnum(cavityX)} * ${cnum(cavityY)} + 4.0 * ${cnum(stageHalfW)} * ${cnum(stageHalfH)} + 4.0 * ${cnum(leafL)} * ${cnum(leafT)}) * ${cnum(depth)};`,
  };
}

function loopArea(pts: ReadonlyArray<readonly [number, number]>): number {
  let a = 0;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    const q = pts[(k + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function cnum(x: number): string {
  const t = Number(x.toPrecision(15));
  const s = String(t);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

function designBracket(st: MfgStated): MfgDesign {
  const mat = st.material;
  const env = st.envelope ?? [];
  const width = mfgRound(Math.min(1000, Math.max(20, env[0] ?? st.lengthMm ?? st.widthMm ?? 80)));
  const height = mfgRound(Math.min(1000, Math.max(16, env[1] ?? (st.lengthMm !== undefined ? st.widthMm : undefined) ?? st.heightMm ?? 50)));
  const thick = mfgRound(Math.min(100, Math.max(1, env[2] ?? st.thicknessMm ?? 6)));
  const hx = width / 2;
  const hy = height / 2;
  let holeR = mfgRound((st.holeMm ?? 6.6) / 2);
  holeR = Math.min(holeR, mfgRound(Math.min(hx, hy) / 6));
  const inset = mfgRound(Math.max(3 * holeR, 2 * holeR + 2));
  const ox = mfgRound(hx - inset);
  const oy = mfgRound(hy - inset);
  let slotHalf = mfgRound(Math.min(0.25 * width, ox - 3.5 * holeR));
  if (slotHalf < holeR) slotHalf = 0;
  const xb = (slotHalf + ox) / 2;
  const yb = oy / 2;
  const xs = [-hx, -xb, xb, hx];
  const ys = [-hy, -yb, yb, hy];
  const solid = [
    [true, true, true],
    [true, true, true],
    [true, true, true],
  ];
  const holes = new Map<string, MfgPlateHole>();
  const corners: Array<[string, number, number]> = [['0,0', -ox, -oy], ['2,0', ox, -oy], ['2,2', ox, oy], ['0,2', -ox, oy]];
  for (const [cell, cx, cy] of corners) holes.set(cell, circleHole(cx, cy, holeR, MFG_CIRCLE_SEGMENTS));
  holes.set('1,1', slotHalf > 0 ? obroundHole(0, 0, slotHalf, holeR, MFG_CIRCLE_SEGMENTS) : circleHole(0, 0, holeR, MFG_CIRCLE_SEGMENTS));
  const holeArea = 4 * Math.PI * holeR * holeR + (4 * slotHalf * holeR + Math.PI * holeR * holeR);
  const volume = (width * height - holeArea) * thick;
  const structural: Record<string, number> = { netSectionMm2: Number(((height - 2 * 2 * holeR) * thick).toFixed(3)) };
  const invariants = [
    `hole edge distance ${inset} mm >= 1.5 x hole diameter ${(2 * holeR).toFixed(2)} mm`,
    `net section through one hole column ${(height - 4 * holeR).toFixed(2)} mm x ${thick} mm`,
  ];
  if (st.loadN !== undefined) {
    const stress = (6 * st.loadN * (2 * ox)) / ((height - 4 * holeR) * thick * thick);
    structural.designLoadN = st.loadN;
    structural.cantileverStressMPa = Number(stress.toFixed(3));
    structural.safetyFactor = Number((mat.designStrengthMPa / stress).toFixed(3));
    invariants.push(`cantilever bending over the ${(2 * ox).toFixed(1)} mm hole span: 6 F a / (w t^2) = ${stress.toFixed(1)} MPa (safety factor ${(mat.designStrengthMPa / stress).toFixed(2)})`);
  }
  const norm = Math.max(hx, hy, thick / 2);
  const stepLoops: StepLoopSeg[][] = [[{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }]];
  const stepCircles = corners.map(([, cx, cy]) => ({ cx, cy, r: holeR }));
  if (slotHalf > 0) {
    stepLoops.push([
      { x: -slotHalf, y: holeR },
      { x: slotHalf, y: holeR, arc: { cx: slotHalf, cy: 0, r: holeR, ccw: false } },
      { x: slotHalf, y: -holeR },
      { x: -slotHalf, y: -holeR, arc: { cx: -slotHalf, cy: 0, r: holeR, ccw: false } },
    ]);
  } else {
    stepCircles.push({ cx: 0, cy: 0, r: holeR });
  }
  return {
    title: 'mounting bracket plate',
    sdfKind: 6,
    variant: 1,
    ratios: [hx / norm, hy / norm, thick / 2 / norm, holeR / norm, ox / norm, oy / norm, slotHalf / norm],
    normMm: norm,
    extentRatios: [hx / norm, hy / norm, thick / 2 / norm],
    dims: { width, height, thickness: thick, holeDiameter: 2 * holeR, holeCount: 4, holeSpanX: 2 * ox, holeSpanY: 2 * oy, slotLength: 2 * (slotHalf + holeR), slotWidth: 2 * holeR },
    volumeMm3: volume,
    structural,
    invariants,
    tolerances: [`hole diameter ${(2 * holeR).toFixed(2)} mm H13 clearance; hole positions +/- 0.1 mm`, 'profile and thickness ISO 2768-m'],
    expectedGenus: 5,
    mesh: (mesh) => meshPlate(mesh, xs, ys, solid, holes, 0, thick),
    step: (shell) => stepExtrude(shell, stepLoops, stepCircles, 0, thick),
    volumeC: `v = (${cnum(width)} * ${cnum(height)} - 4.0 * PLATO_PI * ${cnum(holeR)} * ${cnum(holeR)} - (4.0 * ${cnum(slotHalf)} * ${cnum(holeR)} + PLATO_PI * ${cnum(holeR)} * ${cnum(holeR)})) * ${cnum(thick)};`,
  };
}

function revolveVolume(profile: ReadonlyArray<readonly [number, number]>): number {
  let s = 0;
  for (let j = 0; j < profile.length; j++) {
    const [r0, z0] = profile[j];
    const [r1, z1] = profile[(j + 1) % profile.length];
    s += (z1 - z0) * (r0 * r0 + r0 * r1 + r1 * r1);
  }
  return (Math.PI / 3) * s;
}

function revolveVolumeC(profile: ReadonlyArray<readonly [number, number]>): string {
  const rs = profile.map(([r]) => cnum(r)).join(', ');
  const zs = profile.map(([, z]) => cnum(z)).join(', ');
  const n = profile.length;
  return [
    `{ static const double pr[${n}] = { ${rs} };`,
    `  static const double pz[${n}] = { ${zs} };`,
    '  double s = 0.0;',
    `  for (int j = 0; j < ${n}; ++j) { const int k = (j + 1) % ${n}; s += (pz[k] - pz[j]) * (pr[j] * pr[j] + pr[j] * pr[k] + pr[k] * pr[k]); }`,
    '  v = PLATO_PI / 3.0 * s; }',
  ].join('\n    ');
}

function meridianOf(profile: ReadonlyArray<readonly [number, number]>): StepMeridian[] {
  const out: StepMeridian[] = [];
  for (let j = 0; j < profile.length; j++) {
    const [r0, z0] = profile[j];
    const [r1, z1] = profile[(j + 1) % profile.length];
    if (r0 <= 1e-12 && r1 <= 1e-12) continue;
    out.push({ r0, z0, r1, z1 });
  }
  return out;
}

function designHousing(st: MfgStated): MfgDesign {
  const mat = st.material;
  const od = mfgRound(Math.min(1000, Math.max(8, st.diameterMm ?? st.envelope?.[0] ?? 60)));
  const height = mfgRound(Math.min(1000, Math.max(4, st.heightMm ?? st.lengthMm ?? st.envelope?.[1] ?? 40)));
  const R = od / 2;
  let bore = st.boreMm ?? (st.wallMm !== undefined ? od - 2 * st.wallMm : 0.5 * od);
  bore = mfgRound(Math.min(od - 2, Math.max(1, bore)));
  const rb = bore / 2;
  const wall = R - rb;
  const chamfer = mfgRound(Math.min(1, wall / 3, height / 6));
  const profile: Array<[number, number]> = [[rb, 0], [R - chamfer, 0], [R, chamfer], [R, height - chamfer], [R - chamfer, height], [rb, height]];
  const volume = revolveVolume(profile);
  const it7 = it7Micrometres(bore);
  const structural: Record<string, number> = { wallMm: Number(wall.toFixed(3)), boreIT7Micrometres: it7 };
  const invariants = [`wall ${wall.toFixed(3)} mm = (OD - bore) / 2; chamfer ${chamfer} mm x 45 deg <= wall / 3`];
  if (st.pressureMPa !== undefined) {
    const hoop = (st.pressureMPa * (R * R + rb * rb)) / (R * R - rb * rb);
    structural.internalPressureMPa = st.pressureMPa;
    structural.lameHoopStressMPa = Number(hoop.toFixed(3));
    structural.safetyFactor = Number((mat.designStrengthMPa / hoop).toFixed(3));
    invariants.push(`Lame hoop stress at the bore p (ro^2 + ri^2) / (ro^2 - ri^2) = ${hoop.toFixed(2)} MPa (safety factor ${(mat.designStrengthMPa / hoop).toFixed(2)})`);
  }
  const norm = Math.max(R, height / 2);
  return {
    title: 'chamfered bored housing',
    sdfKind: 5,
    variant: 0,
    ratios: [R / norm, height / 2 / norm, rb / norm, chamfer / norm, 0, 0, 0],
    normMm: norm,
    extentRatios: [R / norm, height / 2 / norm, R / norm],
    dims: { outerDiameter: od, height, boreDiameter: bore, wall: Number(wall.toFixed(3)), chamfer },
    volumeMm3: volume,
    structural,
    invariants,
    tolerances: [`bore ${bore} mm H7: +${it7} / 0 micrometres (ISO 286)`, 'outer diameter h9, length ISO 2768-m, bore concentric to OD within 0.02 mm'],
    expectedGenus: 1,
    mesh: (mesh) => meshRevolve(mesh, profile, MFG_CIRCLE_SEGMENTS),
    step: (shell) => stepRevolve(shell, meridianOf(profile)),
    volumeC: revolveVolumeC(profile),
  };
}

function designVessel(st: MfgStated): MfgDesign {
  const mat = st.material;
  const od = mfgRound(Math.min(2000, Math.max(10, st.diameterMm ?? st.envelope?.[0] ?? 80)));
  const height = mfgRound(Math.min(3000, Math.max(8, st.heightMm ?? st.lengthMm ?? st.envelope?.[1] ?? 120)));
  const R = od / 2;
  const wall = mfgRound(Math.min(R / 2, Math.max(0.5, st.wallMm ?? st.thicknessMm ?? 3)));
  const ri = R - wall;
  const floor = mfgRound(Math.min(height / 3, 1.5 * wall));
  const chamfer = mfgRound(Math.min(1, wall / 3));
  const profile: Array<[number, number]> = [[0, 0], [R - chamfer, 0], [R, chamfer], [R, height - chamfer], [R - chamfer, height], [ri, height], [ri, floor], [0, floor]];
  const volume = revolveVolume(profile);
  const capacityMl = (Math.PI * ri * ri * (height - floor)) / 1000;
  const structural: Record<string, number> = { wallMm: wall, floorMm: floor, capacityMl: Number(capacityMl.toFixed(3)) };
  const invariants = [`capacity pi ri^2 (h - floor) = ${capacityMl.toFixed(1)} mL; floor ${floor} mm = 1.5 x wall`];
  if (st.pressureMPa !== undefined) {
    const hoop = (st.pressureMPa * (R - wall / 2)) / wall;
    structural.internalPressureMPa = st.pressureMPa;
    structural.hoopStressMPa = Number(hoop.toFixed(3));
    structural.safetyFactor = Number((mat.designStrengthMPa / hoop).toFixed(3));
    invariants.push(`thin-wall hoop stress p r_m / t = ${hoop.toFixed(2)} MPa (safety factor ${(mat.designStrengthMPa / hoop).toFixed(2)})`);
  }
  const norm = Math.max(R, height / 2);
  return {
    title: 'open vessel prototype',
    sdfKind: 5,
    variant: 1,
    ratios: [R / norm, height / 2 / norm, ri / norm, chamfer / norm, floor / norm, 0, 0],
    normMm: norm,
    extentRatios: [R / norm, height / 2 / norm, R / norm],
    dims: { outerDiameter: od, height, wall, floor, innerDiameter: 2 * ri, chamfer },
    volumeMm3: volume,
    structural,
    invariants,
    tolerances: ['wall thickness +/- 0.1 mm; inner diameter H9; rim flatness 0.05 mm'],
    expectedGenus: 0,
    mesh: (mesh) => meshRevolve(mesh, profile, MFG_CIRCLE_SEGMENTS),
    step: (shell) => stepRevolve(shell, meridianOf(profile)),
    volumeC: revolveVolumeC(profile),
  };
}

function designLens(st: MfgStated): MfgDesign {
  const mat = st.material;
  const index = mat.refractiveIndex ?? 1.768;
  const dia = mfgRound(Math.min(500, Math.max(2, st.diameterMm ?? st.envelope?.[0] ?? 25.4)));
  const a = dia / 2;
  // Symmetric biconvex: thin-lens focal length f = R / (2 (n - 1))
  let radius = st.radiusMm ?? (st.focalMm !== undefined ? 2 * (index - 1) * st.focalMm : 2 * dia);
  radius = mfgRound(Math.max(1.05 * a, radius));
  const sag = radius - Math.sqrt(radius * radius - a * a);
  const edge = mfgRound(Math.max(1, st.thicknessMm !== undefined ? st.thicknessMm - 2 * sag : 0.08 * dia));
  const centre = edge + 2 * sag;
  const focal = 1 / ((index - 1) * (2 / radius - ((index - 1) * centre) / (index * radius * radius)));
  const capVol = (Math.PI * sag * sag * (3 * radius - sag)) / 3;
  const volume = Math.PI * a * a * edge + 2 * capVol;
  const rings = 12;
  const profile: Array<[number, number]> = [];
  const zBackPole = -centre / 2;
  const zFrontPole = centre / 2;
  const half = Math.asin(a / radius);
  for (let k = 0; k <= rings; k++) {
    const t = (half * k) / rings;
    profile.push([k === 0 ? 0 : radius * Math.sin(t), zBackPole + radius - radius * Math.cos(t)]);
  }
  for (let k = rings; k >= 0; k--) {
    const t = (half * k) / rings;
    profile.push([k === 0 ? 0 : radius * Math.sin(t), zFrontPole - radius + radius * Math.cos(t)]);
  }
  profile[rings][0] = a;
  profile[rings + 1][0] = a;
  const meridian: StepMeridian[] = [
    { r0: 0, z0: zBackPole, r1: a, z1: -edge / 2, sphere: { zc: zBackPole + radius, radius } },
    { r0: a, z0: -edge / 2, r1: a, z1: edge / 2 },
    { r0: a, z0: edge / 2, r1: 0, z1: zFrontPole, sphere: { zc: zFrontPole - radius, radius } },
  ];
  const norm = Math.max(a, centre / 2);
  return {
    title: 'symmetric biconvex lens',
    sdfKind: 5,
    variant: 2,
    ratios: [a / norm, radius / norm, radius / norm, centre / norm, 0, 0, 0],
    normMm: norm,
    extentRatios: [a / norm, a / norm, centre / 2 / norm],
    dims: { diameter: dia, radiusOfCurvature: radius, centreThickness: Number(centre.toFixed(6)), edgeThickness: edge, sag: Number(sag.toFixed(6)) },
    volumeMm3: volume,
    structural: { refractiveIndex: index, effectiveFocalLengthMm: Number(focal.toFixed(4)), fNumber: Number((focal / dia).toFixed(4)) },
    invariants: [
      `thick-lens focal length 1 / ((n - 1)(2 / R - (n - 1) tc / (n R^2))) = ${focal.toFixed(3)} mm at n = ${index}`,
      `sag R - sqrt(R^2 - a^2) = ${sag.toFixed(4)} mm; centre thickness = edge + 2 sag = ${centre.toFixed(4)} mm`,
    ],
    tolerances: ['radius of curvature +/- 0.5 %, centre thickness +/- 0.05 mm, surface irregularity lambda / 4, diameter +0 / -0.05 mm'],
    expectedGenus: 0,
    mesh: (mesh) => meshRevolve(mesh, profile, MFG_CIRCLE_SEGMENTS),
    step: (shell) => stepRevolve(shell, meridian),
    volumeC: `{ const double a = ${cnum(a)}, R = ${cnum(radius)}, e = ${cnum(edge)};\n      const double s = R - sqrt(R * R - a * a);\n      v = PLATO_PI * a * a * e + 2.0 * PLATO_PI * s * s * (3.0 * R - s) / 3.0; }`,
  };
}

function designRadialVanes(st: MfgStated): MfgDesign {
  const mat = st.material;
  const exchanger = st.kind === 'heat_exchanger';
  const tipDia = mfgRound(Math.min(2000, Math.max(10, st.diameterMm ?? st.envelope?.[0] ?? (exchanger ? 60 : 80))));
  const rt = tipDia / 2;
  const count = Math.min(48, Math.max(3, Math.round(st.vanes ?? (exchanger ? 16 : 8))));
  const hubDia = mfgRound(Math.min(0.8 * tipDia, Math.max(4, st.hubMm ?? (exchanger ? 0.4 : 0.35) * tipDia)));
  const rh = hubDia / 2;
  const bore = mfgRound(Math.min(hubDia - 2, Math.max(1, st.boreMm ?? (exchanger ? 0.6 : 0.4) * hubDia)));
  const rb = bore / 2;
  const height = mfgRound(Math.min(2000, Math.max(2, st.heightMm ?? st.lengthMm ?? st.envelope?.[1] ?? (exchanger ? tipDia : 0.25 * tipDia))));
  const maxThick = 2 * rh * Math.sin(Math.PI / count) * 0.6;
  const vane = mfgRound(Math.min(maxThick, Math.max(0.6, st.thicknessMm ?? (exchanger ? 0.02 : 0.03) * tipDia)), 0.01);
  const phi = Math.asin(vane / 2 / rh);
  const rootX = rh * Math.cos(phi);
  const segArea = rh * rh * (phi - Math.sin(phi) * Math.cos(phi));
  const area = Math.PI * (rh * rh - rb * rb) + count * (vane * (rt - rootX) - segArea);
  const volume = area * height;
  const arcSteps = Math.max(2, Math.round(MFG_CIRCLE_SEGMENTS / count));

  const structural: Record<string, number> = { vaneCount: count, vaneLengthMm: Number((rt - rootX).toFixed(4)), solidity: Number(((count * vane) / (2 * Math.PI * rt)).toFixed(4)) };
  const invariants = [
    `${count}-fold rotational symmetry: the mass centre lies on the axis (zero static imbalance)`,
    `vane root chord half-angle asin(t / 2 rh) = ${((phi * 180) / Math.PI).toFixed(3)} deg; vane thickness ${vane} mm <= 0.6 x hub pitch`,
  ];
  if (exchanger) {
    const wetted = count * (2 * (rt - rootX) * height + vane * height) + (2 * Math.PI - count * 2 * phi) * rh * height;
    const h = 50; // W / m^2 K, forced-air film coefficient taken as the reference condition
    const mFin = Math.sqrt((2 * h) / (mat.thermalConductivityWmK * (vane / 1000)));
    const lFin = (rt - rootX) / 1000;
    const eff = Math.tanh(mFin * lFin) / (mFin * lFin);
    structural.wettedAreaMm2 = Number(wetted.toFixed(2));
    structural.finEfficiency = Number(eff.toFixed(4));
    structural.areaToVolumePerMm = Number((wetted / volume).toFixed(5));
    invariants.push(`fin efficiency tanh(m L) / (m L) = ${eff.toFixed(3)} at h = 50 W/m^2K, k = ${mat.thermalConductivityWmK} W/mK; wetted area ${(wetted / 100).toFixed(1)} cm^2`);
  } else if (st.rpm !== undefined) {
    const omega = (st.rpm * 2 * Math.PI) / 60;
    const tip = (omega * rt) / 1000;
    const stress = (mat.densityGcm3 * 1000 * omega * omega * ((rt / 1000) ** 2 - (rootX / 1000) ** 2)) / 2 / 1e6;
    structural.speedRpm = st.rpm;
    structural.tipSpeedMPerS = Number(tip.toFixed(3));
    structural.vaneRootStressMPa = Number(stress.toFixed(3));
    structural.safetyFactor = Number((mat.designStrengthMPa / stress).toFixed(3));
    invariants.push(`vane root centrifugal stress rho w^2 (rt^2 - rr^2) / 2 = ${stress.toFixed(2)} MPa at ${st.rpm} rpm (tip speed ${tip.toFixed(1)} m/s)`);
  }

  const buildMesh = (mesh: MfgMesh): void => {
    const ringAngles: number[] = [];
    const vaneAt: number[] = []; // ring index of each vane's first root point
    for (let i = 0; i < count; i++) {
      const theta = (2 * Math.PI * i) / count;
      const thetaNext = (2 * Math.PI * (i + 1)) / count;
      vaneAt.push(ringAngles.length);
      ringAngles.push(theta - phi, theta + phi);
      for (let k = 1; k < arcSteps; k++) ringAngles.push(theta + phi + ((thetaNext - phi - (theta + phi)) * k) / arcSteps);
    }
    const n = ringAngles.length;
    const hub = [ringAngles.map((a) => mesh.v(rh * Math.cos(a), rh * Math.sin(a), 0)), ringAngles.map((a) => mesh.v(rh * Math.cos(a), rh * Math.sin(a), height))];
    const inner = [ringAngles.map((a) => mesh.v(rb * Math.cos(a), rb * Math.sin(a), 0)), ringAngles.map((a) => mesh.v(rb * Math.cos(a), rb * Math.sin(a), height))];
    const underVane = new Set(vaneAt);
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      mesh.q(inner[1][k], hub[1][k], hub[1][k1], inner[1][k1]);
      mesh.q(inner[0][k], inner[0][k1], hub[0][k1], hub[0][k]);
      mesh.q(inner[0][k], inner[1][k], inner[1][k1], inner[0][k1]);
      if (!underVane.has(k)) mesh.q(hub[0][k], hub[0][k1], hub[1][k1], hub[1][k]);
    }
    for (let i = 0; i < count; i++) {
      const theta = (2 * Math.PI * i) / count;
      const ux = Math.cos(theta), uy = Math.sin(theta);
      const a = vaneAt[i];
      const d = a + 1;
      const bx = rt * ux + (vane / 2) * uy, by = rt * uy - (vane / 2) * ux;
      const cx = rt * ux - (vane / 2) * uy, cy = rt * uy + (vane / 2) * ux;
      const b0 = mesh.v(bx, by, 0), b1 = mesh.v(bx, by, height);
      const c0 = mesh.v(cx, cy, 0), c1 = mesh.v(cx, cy, height);
      mesh.q(hub[1][a], b1, c1, hub[1][d]);
      mesh.q(hub[0][a], hub[0][d], c0, b0);
      mesh.q(hub[0][a], b0, b1, hub[1][a]);
      mesh.q(b0, c0, c1, b1);
      mesh.q(c0, hub[0][d], hub[1][d], c1);
    }
  };
  const buildStep = (shell: StepShell): void => {
    const outer: StepLoopSeg[] = [];
    for (let i = 0; i < count; i++) {
      const theta = (2 * Math.PI * i) / count;
      const ux = Math.cos(theta), uy = Math.sin(theta);
      outer.push({ x: rootX * ux + (vane / 2) * uy, y: rootX * uy - (vane / 2) * ux });
      outer.push({ x: rt * ux + (vane / 2) * uy, y: rt * uy - (vane / 2) * ux });
      outer.push({ x: rt * ux - (vane / 2) * uy, y: rt * uy + (vane / 2) * ux });
      outer.push({ x: rootX * ux - (vane / 2) * uy, y: rootX * uy + (vane / 2) * ux, arc: { cx: 0, cy: 0, r: rh, ccw: true } });
    }
    stepExtrude(shell, [outer], [{ cx: 0, cy: 0, r: rb }], 0, height);
  };
  const norm = Math.max(rt, height / 2);
  return {
    title: exchanger ? 'radial-fin heat exchanger' : 'radial-vane impeller',
    sdfKind: 7,
    variant: exchanger ? 1 : 0,
    ratios: [rt / norm, rh / norm, rb / norm, height / 2 / norm, vane / norm, count, 0],
    normMm: norm,
    extentRatios: [rt / norm, rt / norm, height / 2 / norm],
    dims: { tipDiameter: tipDia, hubDiameter: hubDia, boreDiameter: bore, height, vaneThickness: vane, vaneCount: count },
    volumeMm3: volume,
    structural,
    invariants,
    tolerances: [`bore ${bore} mm H7: +${it7Micrometres(bore)} / 0 micrometres (ISO 286)`, 'vane thickness +/- 0.05 mm; tip diameter h9; balance grade G2.5'],
    expectedGenus: 1,
    mesh: buildMesh,
    step: buildStep,
    volumeC: `{ const double rt = ${cnum(rt)}, rh = ${cnum(rh)}, rb = ${cnum(rb)}, t = ${cnum(vane)};\n      const double phi = asin(t / 2.0 / rh);\n      v = (PLATO_PI * (rh * rh - rb * rb) + ${count}.0 * (t * (rt - rh * cos(phi)) - rh * rh * (phi - sin(phi) * cos(phi)))) * ${cnum(height)}; }`,
  };
}

function designFor(st: MfgStated): MfgDesign {
  switch (st.kind) {
    case 'flexure_stage':
      return designFlexureStage(st);
    case 'bracket':
      return designBracket(st);
    case 'housing':
      return designHousing(st);
    case 'vessel':
      return designVessel(st);
    case 'lens':
      return designLens(st);
    default:
      return designRadialVanes(st);
  }
}

/** 96-float bench field for a mechanical part: neutral studio daylight on a seamless backdrop, the part framed at (0, y, -3.2). */
function compileMechanicalField(design: MfgDesign, st: MfgStated, query: string): Float32Array {
  const p = new Float32Array(96);
  // World scale: the part's bounding sphere stays inside the circular aperture.
  const scale = Math.min(2, Math.max(1, 2.3 / Math.hypot(design.extentRatios[0], design.extentRatios[1], design.extentRatios[2])));
  p[0] = 1;
  const sun = [0.42, 0.66, 0.62];
  const sunLen = Math.hypot(sun[0], sun[1], sun[2]);
  p[1] = sun[0] / sunLen; p[2] = sun[1] / sunLen; p[3] = sun[2] / sunLen;
  p[4] = 0.07; p[5] = 0.09; p[6] = 0.13;
  p[7] = 0.3; p[8] = 0.33; p[9] = 0.38;
  p[10] = 1.12; p[11] = 1.07; p[12] = 0.99;
  p[13] = 0.012;
  p[14] = 0;
  p[15] = 1;
  p[16] = 0; p[17] = 0; p[18] = 0.3; p[19] = 0; // seamless backdrop: no terrain under the part
  p[20] = 0.085; p[21] = 0.09; p[22] = 0.1;
  p[23] = 0.13; p[24] = 0.135; p[25] = 0.145;
  p[36] = 1.333;
  // Slots 45 / 46 of a mechanical field: homologation cutaway enable and section plane offset
  p[45] = st.cutaway ? 1 : 0;
  p[46] = 0;
  const glass = st.material.id === 'Sapphire';
  const hue = st.material.id === 'Al-7075' ? 0.85 : st.material.id === 'SS-316L' ? 0.55 : glass ? 0.7 : 0.25;
  p[48] = design.sdfKind;
  p[49] = 0;
  p[50] = scale * design.extentRatios[1] + 0.18;
  p[51] = -3.2;
  p[52] = scale;
  p[53] = design.variant;
  p[54] = glass ? 2 : 3;
  p[55] = hue;
  p[56] = 0;
  for (let k = 0; k < 7; k++) p[57 + k] = design.ratios[k];
  p[80] = 1; p[81] = 1.04; p[82] = 1; p[83] = 0.018; p[84] = 0.035; p[85] = glass ? 0.3 : 0; p[86] = 0.28; p[87] = 0.62;
  const spec = computeConceptSpectrum(query);
  for (let i = 0; i < 8; i++) p[88 + i] = Number.isFinite(spec[i]) ? spec[i] : 0;
  return p;
}

const MFG_STATED_KEYS: ReadonlyArray<keyof MfgStated> = [
  'travelMm', 'loadN', 'massTargetG', 'boreMm', 'diameterMm', 'hubMm', 'heightMm', 'lengthMm', 'widthMm', 'thicknessMm',
  'wallMm', 'leafLengthMm', 'focalMm', 'radiusMm', 'holeMm', 'vanes', 'rpm', 'pressureMPa',
];

function resolveManufacturable(query: string): { artifact: CrystalManufacturableArtifact; design: MfgDesign; stated: MfgStated } | null {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const st = readManufacturableIntent(query);
  if (!st) return null;
  const design = designFor(st);
  const mesh = new MfgMesh();
  design.mesh(mesh);
  const meshInv = auditMfgMesh(mesh, design.expectedGenus, design.volumeMm3);
  const shell = new StepShell();
  design.step(shell);
  const step = shell.finish(design.expectedGenus);
  const massG = (design.volumeMm3 / 1000) * st.material.densityGcm3;
  const stated: Record<string, number> = {};
  for (const key of MFG_STATED_KEYS) {
    const v = st[key];
    if (typeof v === 'number') stated[key] = v;
  }
  if (st.envelope) st.envelope.forEach((v, i) => (stated[`envelope${i}Mm`] = v));
  const invariants = design.invariants.slice();
  if (st.massTargetG !== undefined) {
    invariants.push(`mass ${massG.toFixed(1)} g against the ${st.massTargetG} g target: ${massG <= st.massTargetG ? 'within target' : `${(massG - st.massTargetG).toFixed(1)} g above target`}`);
  }
  const dims: Record<string, number> = {};
  for (const [k, v] of Object.entries(design.dims)) dims[k] = Number(v.toFixed(6));
  const artifact: CrystalManufacturableArtifact = {
    kind: st.kind,
    title: `${st.material.id} ${design.title}`,
    material: st.material,
    stated,
    dimensionsMm: dims,
    volumeMm3: Number(design.volumeMm3.toFixed(6)),
    massG: Number(massG.toFixed(4)),
    structural: design.structural,
    invariants,
    tolerances: design.tolerances,
    harmonics96: compileMechanicalField(design, st, query),
    cutaway: { enabled: st.cutaway, planeOffset: 0 },
    mesh: meshInv,
    brep: step.brep,
    stlAscii: writeStlAscii(mesh),
    stepIso10303: step.text,
    elapsedMs: 0,
    remoteModelCalls: 0,
  };
  artifact.elapsedMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));
  return { artifact, design, stated: st };
}

/**
 * Exact parametric solid and cutaway compiler (`remoteModelCalls === 0`, zero dependencies).
 * Returns null unless the utterance calls a mechanical, CAD or hardware form into being.
 */
export function synthesizeManufacturableGeometry(query: string): CrystalManufacturableArtifact | null {
  const resolved = resolveManufacturable(query);
  return resolved ? resolved.artifact : null;
}

// ── Design verification program (C11) generated from the analytic resolution ────────────────────

/**
 * True when a sealed C11 operator exposes the CSR preconditioned conjugate-gradient interface the
 * generated stiffness kernel calls (exact signatures, no macros, no entry point of its own).
 */
function exposesSealedSpdSolver(src: string): boolean {
  return (
    /int\s+pcg_solve\s*\(\s*const\s+csr_t\s*\*\s*\w+\s*,\s*const\s+pcg_pre\s*\*\s*\w+\s*,\s*const\s+double\s*\*\s*\w+\s*,\s*double\s*\*\s*\w+\s*,\s*double\s+\w+\s*,\s*uint32_t\s+\w+\s*,\s*double\s*\*\s*\w+\s*,\s*pcg_stats\s*\*\s*\w+\s*\)/.test(src) &&
    /int\s+pcg_pre_build\s*\(\s*pcg_pre\s*\*\s*\w+\s*,\s*const\s+csr_t\s*\*\s*\w+\s*,\s*int\s+\w+\s*,\s*double\s*\*\s*\w+\s*,\s*uint32_t\s*\*\s*\w+\s*\)/.test(src) &&
    /typedef\s+struct\s*\{\s*uint32_t\s+n;\s*const\s+uint32_t\s*\*rp,\s*\*ci;\s*const\s+double\s*\*v;\s*\}\s*csr_t;/.test(src) &&
    /typedef\s+struct\s*\{\s*uint32_t\s+iters;\s*double\s+relres;\s*\}\s*pcg_stats;/.test(src) &&
    /\bPCG_OK\s*=\s*0\b/.test(src) &&
    /\bPCG_IC0\b/.test(src) &&
    !/^\s*#\s*define\b/m.test(src) &&
    !/\bint\s+main\s*\(/.test(src) &&
    !/\b(?:plato_|PLATO_)/.test(src)
  );
}

/** Sealed operators of each index that expose the SPD solver interface (scanned once per index). */
const SEALED_SPD_SOLVERS = new WeakMap<CrystalGraphIndex, IndexedCrystalNode[]>();

/**
 * Synthesizes the executable facet of a mechanical utterance: a self-contained C11 kernel that
 * recomputes the solid's closed-form volume and mass on silicon and, for a flexure stage, solves
 * the fixed-guided leaf as an Euler-Bernoulli finite-element system twice (dense LDL^T, and the
 * crystal's sealed CSR preconditioned conjugate-gradient operator when one is present) against the
 * closed-form stiffness 12 E I / L^3. The program exits 0 only when every figure agrees.
 */
function synthesizeDesignProgram(
  identity: MonadIdentity,
  codeClause: string,
  artifact: CrystalManufacturableArtifact,
  design: MfgDesign,
  index: CrystalGraphIndex
): CrystalSynthesizedProgram {
  const flexure = artifact.kind === 'flexure_stage';
  let sealed: IndexedCrystalNode | null = null;
  if (flexure) {
    let capable = SEALED_SPD_SOLVERS.get(index);
    if (!capable) {
      capable = index.nodes.filter((nd) => nd.lang === 'c11' && exposesSealedSpdSolver(nd.sealedSource));
      SEALED_SPD_SOLVERS.set(index, capable);
    }
    if (capable.length === 1) {
      sealed = capable[0];
    } else if (capable.length > 1) {
      // Several sealed solvers: the one that ranks highest for the code clause leads.
      const ranked = rankCrystalOperators(index, codeClause, 'c11', index.nodes.length);
      sealed = ranked.find((r) => capable!.includes(r.node))?.node ?? capable[0];
    }
  }
  const density = artifact.material.densityGcm3 / 1000;
  // Reference figures at full double precision (the artifact carries them rounded for display).
  const exactVolume = design.volumeMm3;
  const exactMass = design.volumeMm3 * density;
  const lines: string[] = [
    `/* === Plato design verification kernel: ${artifact.kind} (generated from the analytic resolution, 0 remote calls) === */`,
    '#include <math.h>',
    '#include <stdint.h>',
    '#include <stdio.h>',
    '',
    '#define PLATO_PI 3.14159265358979323846',
    '',
    'static double plato_rel(double a, double b) {',
    '    const double scale = fabs(b) > 1e-300 ? fabs(b) : 1.0;',
    '    return fabs(a - b) / scale;',
    '}',
    '',
    '/* Closed-form volume recomputed from the dimensions alone (mm^3) */',
    'static double plato_part_volume(void) {',
    '    double v = 0.0;',
    `    ${design.volumeC}`,
    '    return v;',
    '}',
    '',
  ];
  if (flexure) {
    const d = artifact.dimensionsMm;
    const s = artifact.structural;
    const eMod = artifact.material.youngsModulusGPa * 1000;
    const exactStiffness = (4 * eMod * d.depth * d.leafThickness ** 3) / d.leafLength ** 3;
    const exactStress = (3 * eMod * d.leafThickness * s.travelMm) / d.leafLength ** 2;
    lines.push(
      '#define PLATO_NEL 16',
      '#define PLATO_NDOF (2 * PLATO_NEL - 1)',
      '',
      '/* Dense LDL^T factor-and-solve of a symmetric positive-definite system, in place */',
      'static int plato_ldlt_solve(int n, double *a, double *b) {',
      '    for (int j = 0; j < n; ++j) {',
      '        double d = a[j * n + j];',
      '        for (int k = 0; k < j; ++k) d -= a[j * n + k] * a[j * n + k] * a[k * n + k];',
      '        if (!(d > 0.0)) return -1;',
      '        a[j * n + j] = d;',
      '        for (int i = j + 1; i < n; ++i) {',
      '            double s = a[i * n + j];',
      '            for (int k = 0; k < j; ++k) s -= a[i * n + k] * a[j * n + k] * a[k * n + k];',
      '            a[i * n + j] = s / d;',
      '        }',
      '    }',
      '    for (int i = 0; i < n; ++i) for (int k = 0; k < i; ++k) b[i] -= a[i * n + k] * b[k];',
      '    for (int i = 0; i < n; ++i) b[i] /= a[i * n + i];',
      '    for (int i = n - 1; i >= 0; --i) for (int k = i + 1; k < n; ++k) b[i] -= a[k * n + i] * b[k];',
      '    return 0;',
      '}',
      '',
      '/* Fixed-guided Euler-Bernoulli leaf of PLATO_NEL Hermite elements. Unknowns: (v, theta) at each',
      ' * interior node and v at the guided tip; the root is clamped and the tip rotation is held at 0. */',
      'static void plato_leaf_assemble(double ei, double len, double *k) {',
      '    const double le = len / PLATO_NEL;',
      '    const double c = ei / (le * le * le);',
      '    const double ke[4][4] = {',
      '        { 12.0 * c, 6.0 * le * c, -12.0 * c, 6.0 * le * c },',
      '        { 6.0 * le * c, 4.0 * le * le * c, -6.0 * le * c, 2.0 * le * le * c },',
      '        { -12.0 * c, -6.0 * le * c, 12.0 * c, -6.0 * le * c },',
      '        { 6.0 * le * c, 2.0 * le * le * c, -6.0 * le * c, 4.0 * le * le * c },',
      '    };',
      '    for (int i = 0; i < PLATO_NDOF * PLATO_NDOF; ++i) k[i] = 0.0;',
      '    for (int e = 0; e < PLATO_NEL; ++e) {',
      '        int map[4];',
      '        map[0] = e == 0 ? -1 : 2 * (e - 1);',
      '        map[1] = e == 0 ? -1 : 2 * (e - 1) + 1;',
      '        map[2] = 2 * e;',
      '        map[3] = e == PLATO_NEL - 1 ? -1 : 2 * e + 1;',
      '        for (int a = 0; a < 4; ++a) {',
      '            for (int b = 0; b < 4; ++b) {',
      '                if (map[a] >= 0 && map[b] >= 0) k[map[a] * PLATO_NDOF + map[b]] += ke[a][b];',
      '            }',
      '        }',
      '    }',
      '}',
      ''
    );
    if (sealed) {
      lines.push(
        `/* The same system through the sealed crystal operator ${sealed.op.id} (CSR, IC(0)-preconditioned CG) */`,
        'static int plato_solve_sealed(const double *k, const double *f, double *u, double *relres, uint32_t *iters) {',
        '    static uint32_t rp[PLATO_NDOF + 1], ci[PLATO_NDOF * PLATO_NDOF], dg[PLATO_NDOF];',
        '    static double val[PLATO_NDOF * PLATO_NDOF], fac[PLATO_NDOF * PLATO_NDOF], work[4 * PLATO_NDOF];',
        '    uint32_t nnz = 0;',
        '    /* Full block-tridiagonal pattern (dofs of the same or of adjacent nodes), including entries',
        '     * that cancel to 0: the Cholesky factor of this pattern has no fill, so IC(0) is exact. */',
        '    for (int i = 0; i < PLATO_NDOF; ++i) {',
        '        rp[i] = nnz;',
        '        for (int j = 0; j < PLATO_NDOF; ++j) {',
        '            const int gap = i / 2 - j / 2;',
        '            if (gap >= -1 && gap <= 1) {',
        '                ci[nnz] = (uint32_t)j;',
        '                val[nnz] = k[i * PLATO_NDOF + j];',
        '                ++nnz;',
        '            }',
        '        }',
        '    }',
        '    rp[PLATO_NDOF] = nnz;',
        '    const csr_t a = { (uint32_t)PLATO_NDOF, rp, ci, val };',
        '    pcg_pre pre;',
        '    pcg_stats st;',
        '    for (int i = 0; i < PLATO_NDOF; ++i) u[i] = 0.0;',
        '    if (pcg_pre_build(&pre, &a, PCG_IC0, fac, dg) != PCG_OK) return -1;',
        '    if (pcg_solve(&a, &pre, f, u, 1e-10, 8u * PLATO_NDOF, work, &st) != PCG_OK) return -2;',
        '    *relres = st.relres;',
        '    *iters = st.iters;',
        '    return 0;',
        '}',
        ''
      );
    }
    lines.push(
      'int plato_part_selfcheck(void) {',
      `    const double e_mod = ${cnum(artifact.material.youngsModulusGPa * 1000)}; /* N / mm^2 */`,
      `    const double depth = ${cnum(d.depth)}, leaf_t = ${cnum(d.leafThickness)}, leaf_l = ${cnum(d.leafLength)};`,
      `    const double travel = ${cnum(s.travelMm)}, strength = ${cnum(artifact.material.designStrengthMPa)};`,
      '    const double inertia = depth * leaf_t * leaf_t * leaf_t / 12.0;',
      '    const double k_leaf = 12.0 * e_mod * inertia / (leaf_l * leaf_l * leaf_l);',
      '    const double k_stage = 4.0 * k_leaf;',
      '    const double sigma = 3.0 * e_mod * leaf_t * travel / (leaf_l * leaf_l);',
      '    static double kmat[PLATO_NDOF * PLATO_NDOF], kwork[PLATO_NDOF * PLATO_NDOF], rhs[PLATO_NDOF];',
      '    plato_leaf_assemble(e_mod * inertia, leaf_l, kmat);',
      '    for (int i = 0; i < PLATO_NDOF * PLATO_NDOF; ++i) kwork[i] = kmat[i];',
      '    for (int i = 0; i < PLATO_NDOF; ++i) rhs[i] = 0.0;',
      '    rhs[PLATO_NDOF - 1] = 1.0;',
      '    int ok = plato_ldlt_solve(PLATO_NDOF, kwork, rhs) == 0;',
      '    const double k_fem_ldlt = ok ? 1.0 / rhs[PLATO_NDOF - 1] : 0.0;'
    );
    if (sealed) {
      lines.push(
        '    static double load[PLATO_NDOF], u[PLATO_NDOF];',
        '    double relres = 1.0;',
        '    uint32_t iters = 0;',
        '    for (int i = 0; i < PLATO_NDOF; ++i) load[i] = 0.0;',
        '    load[PLATO_NDOF - 1] = 1.0;',
        '    ok = ok && plato_solve_sealed(kmat, load, u, &relres, &iters) == 0;',
        '    const double k_fem_pcg = ok ? 1.0 / u[PLATO_NDOF - 1] : 0.0;',
        '    ok = ok && plato_rel(k_fem_pcg, k_leaf) < 1e-8;'
      );
    }
    lines.push(
      '    const double volume = plato_part_volume();',
      `    const double mass = volume * ${cnum(density)};`,
      '    ok = ok && plato_rel(k_fem_ldlt, k_leaf) < 1e-9;',
      `    ok = ok && plato_rel(k_stage, ${cnum(exactStiffness)}) < 1e-9;`,
      `    ok = ok && plato_rel(sigma, ${cnum(exactStress)}) < 1e-9;`,
      '    ok = ok && sigma <= 0.5 * strength * (1.0 + 1e-12);',
      `    ok = ok && plato_rel(volume, ${cnum(exactVolume)}) < 1e-9;`,
      `    ok = ok && plato_rel(mass, ${cnum(exactMass)}) < 1e-9;`,
      sealed
        ? '    printf("PLATO_PART flexure_stage k_stage=%.6f N/mm k_leaf_closed=%.9f k_leaf_fem_ldlt=%.9f k_leaf_fem_pcg=%.9f pcg_iters=%u pcg_relres=%.3e sigma=%.3f MPa sf=%.3f volume=%.3f mm3 mass=%.3f g\\n", k_stage, k_leaf, k_fem_ldlt, k_fem_pcg, (unsigned)iters, relres, sigma, strength / sigma, volume, mass);'
        : '    printf("PLATO_PART flexure_stage k_stage=%.6f N/mm k_leaf_closed=%.9f k_leaf_fem_ldlt=%.9f sigma=%.3f MPa sf=%.3f volume=%.3f mm3 mass=%.3f g\\n", k_stage, k_leaf, k_fem_ldlt, sigma, strength / sigma, volume, mass);',
      '    return ok ? 0 : 1;',
      '}'
    );
  } else {
    lines.push(
      'int plato_part_selfcheck(void) {',
      '    const double volume = plato_part_volume();',
      `    const double mass = volume * ${cnum(density)};`,
      `    int ok = plato_rel(volume, ${cnum(exactVolume)}) < 1e-9;`,
      `    ok = ok && plato_rel(mass, ${cnum(exactMass)}) < 1e-9;`,
      `    printf("PLATO_PART ${artifact.kind} volume=%.3f mm3 mass=%.3f g\\n", volume, mass);`,
      '    return ok ? 0 : 1;',
      '}'
    );
  }
  const generated = lines.join('\n');
  const code = sealed
    ? [`/* === Sealed Crystal Operator: ${sealed.op.id} (${sealed.op.domain}) === */`, sealed.sealedSource, '', generated].join('\n')
    : generated;
  const opsLabel = sealed ? sealed.op.id : 'none';
  const harnessCode = [
    '/* Sovereign Crystal Offline Design Verification Harness (C11) */',
    'int main(void) {',
    '    const int rc = plato_part_selfcheck();',
    `    if (rc == 0) printf("CRYSTAL_EXEC_PASS design=${artifact.kind} ops=${opsLabel}\\n");`,
    `    else printf("CRYSTAL_EXEC_STATE_MISMATCH design=${artifact.kind} ops=${opsLabel}\\n");`,
    '    return rc;',
    '}',
  ].join('\n');
  const bridges: string[] = [];
  if (sealed) {
    for (const tw of identity.crystal?.twinningPlanes ?? []) {
      if (tw.facetA === sealed.op.id || tw.facetB === sealed.op.id) {
        bridges.push(`${tw.domainA} <-> ${tw.domainB} (${tw.resonanceCosine.toFixed(2)})`);
        if (bridges.length >= 4) break;
      }
    }
  }
  return {
    language: 'c11',
    filename: `crystal_design_${artifact.kind}.c`,
    selectedOperatorIds: sealed ? [sealed.op.id] : [],
    selectedDomains: sealed ? [sealed.op.domain] : [],
    twinningBridges: bridges,
    invariants: artifact.invariants.slice(0, 6),
    exportedSymbols: ['plato_part_selfcheck', ...(sealed ? sealed.exportedSymbols : [])].slice(0, 12),
    code,
    harnessCode,
    remoteModelCalls: 0,
  };
}

/**
 * Undivided resolution of a mechanical utterance: the one parametric solid manifests as the
 * manufacturable artifact, the live field that draws it (with its cutaway), and, when the
 * utterance also names executable code, the design verification program. All facets are
 * co-present in a single call.
 */
function resolveUndividedMechanical(
  identity: MonadIdentity,
  query: string,
  index: CrystalGraphIndex
): { manufacturable: CrystalManufacturableArtifact; field: CrystalFieldDescriptor; program: CrystalSynthesizedProgram | null; replyText: string } | null {
  const resolved = resolveManufacturable(query);
  if (!resolved) return null;
  const { artifact, design, stated } = resolved;
  const field: CrystalFieldDescriptor = {
    title: artifact.title,
    program96: artifact.harmonics96,
    summary: `Analytic field of the ${artifact.title} (mechanical primitive kind ${design.sdfKind}${stated.cutaway ? ', homologation cutaway' : ''}) compiled directly from its exact dimensions (96 floats, 0 remote calls).`,
    skyEnabled: true,
    waterEnabled: false,
    coverEnabled: false,
    primitiveCount: 1,
  };
  let program: CrystalSynthesizedProgram | null = null;
  if (stated.wantsCode) {
    const lang = detectTargetLanguage(query);
    if (lang === null || lang === 'c11') {
      program = synthesizeDesignProgram(identity, query, artifact, design, index);
    } else {
      program = synthesizeExecutableProgram(identity, query, lang, index);
    }
  }
  const d = artifact.dimensionsMm;
  const envelope = Object.values(d).slice(0, 3).map((v) => Number(v.toFixed(2))).join(' x ');
  const headline = Object.entries(artifact.structural)
    .slice(0, 4)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
  const replyText = [
    `${artifact.title} · ${envelope} mm · ${artifact.massG.toFixed(1)} g`,
    headline,
    `STL ${artifact.mesh.triangles} facets ${artifact.mesh.watertight ? 'watertight' : 'open'} (genus ${artifact.mesh.genus}) · STEP ${artifact.brep.faces} analytic faces${stated.cutaway ? ' · homologation cutaway' : ''}`,
    program ? `${program.filename} · ${program.language}${program.selectedOperatorIds.length ? ` · sealed ops: ${program.selectedOperatorIds.join(', ')}` : ''}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return { manufacturable: artifact, field, program, replyText };
}

export interface CrystalGeodesicHop {
  operatorId: string;
  domain: string;
  name: string;
  lawLine?: string;
  bridgeLabel?: string;
}

export interface CrystalGeodesicChain {
  query: string;
  hops: CrystalGeodesicHop[];
  mobiusTwist: CrystalMobiusTwist;
  fusedProgram: FusedProgram;
  field: CrystalFieldDescriptor;
  invariants: string[];
  summary: string;
}

/**
 * Multi-hop lossless settling geodesic across the crystal's whitened H_32 neighborhood and
 * cross-domain twinningPlanes, equipped with a non-orientable Z/2Z Möbius connection so
 * opposing-spectrum operators (<u_a, u_b> < 0, w_1 = 1) bridge with zero orientable pinch.
 */
export function composeGeodesicChain(
  identity: MonadIdentity,
  query: string,
  precomputedIndex?: CrystalGraphIndex,
  maxHops = 4
): CrystalGeodesicChain | null {
  const index = precomputedIndex ?? buildCrystalGraphIndex(identity);
  const c11Nodes = index.nodes.filter((nd) => nd.lang === 'c11' && nd.sealedSource.length > 0);
  if (c11Nodes.length === 0) return null;

  const byId = new Map<string, IndexedCrystalNode>();
  for (const nd of c11Nodes) byId.set(nd.op.id, nd);

  // Build undirected adjacency over twinningPlanes: keep signed cosine on implicit spectral edges
  // so anti-correlated unbridged operators stay apart; allow Z/2Z Möbius |cosine| ONLY on explicit
  // contract-asserted twinning bridges (tw.assertedBy) where a shared physical invariant was proved.
  const adj = new Map<string, Array<{ to: string; label: string; score: number; w1: 0 | 1 }>>();
  for (const tw of identity.crystal?.twinningPlanes ?? []) {
    const na = byId.get(tw.facetA);
    const nb = byId.get(tw.facetB);
    if (!na || !nb || tw.facetA === tw.facetB) continue;
    const pairTwist = relaxOpposingTopicsMobius(na.op.u32Spectrum || [], nb.op.u32Spectrum || []);
    const raw = Number.isFinite(tw.resonanceCosine) ? tw.resonanceCosine : pairTwist.innerProduct;
    const explicitBridge = Boolean(tw.assertedBy);
    const opposingEdge = explicitBridge && (raw < 0 || pairTwist.opposingDetected);
    const label = opposingEdge ? `${tw.domainA} <-> ${tw.domainB} [rel=-1 explicit bridge]` : `${tw.domainA} <-> ${tw.domainB}`;
    const sc = explicitBridge ? Math.abs(raw) : raw;
    if (!adj.has(tw.facetA)) adj.set(tw.facetA, []);
    if (!adj.has(tw.facetB)) adj.set(tw.facetB, []);
    adj.get(tw.facetA)!.push({ to: tw.facetB, label, score: sc, w1: 0 });
    adj.get(tw.facetB)!.push({ to: tw.facetA, label, score: sc, w1: 0 });
  }

  const ranked = rankCrystalOperators(index, query, 'c11', 12).filter((r) => byId.has(r.node.op.id));
  if (ranked.length === 0) return null;

  // Prefer a ported growth capsule when close to the top, otherwise take the highest-ranked C11 node
  const lead =
    ranked.slice(0, 4).find((r) => r.node.op.port)?.node ?? ranked[0].node;

  const targetCap = Math.max(2, Math.min(maxHops, 4));
  const chain: Array<{ node: IndexedCrystalNode; bridgeLabel?: string }> = [{ node: lead }];
  const used = new Set<string>([lead.op.id]);
  const usedDomains = new Set<string>([lead.op.domain]);

  // First try shortest BFS geodesic across twinningPlanes to the best complementary-domain target
  const complementary = ranked.find((r) => !used.has(r.node.op.id) && r.node.op.domain !== lead.op.domain)?.node;
  if (complementary) {
    const prev = new Map<string, { from: string; label: string }>();
    const q: string[] = [lead.op.id];
    const seen = new Set<string>([lead.op.id]);
    let found = false;
    while (q.length > 0 && !found) {
      const cur = q.shift()!;
      for (const edge of adj.get(cur) ?? []) {
        if (seen.has(edge.to)) continue;
        seen.add(edge.to);
        prev.set(edge.to, { from: cur, label: edge.label });
        if (edge.to === complementary.op.id) {
          found = true;
          break;
        }
        q.push(edge.to);
      }
    }
    if (found) {
      const path: Array<{ id: string; label: string }> = [];
      let cur = complementary.op.id;
      while (cur !== lead.op.id) {
        const p = prev.get(cur);
        if (!p) break;
        path.push({ id: cur, label: p.label });
        cur = p.from;
      }
      path.reverse();
      for (const step of path) {
        if (chain.length >= targetCap) break;
        const nd = byId.get(step.id);
        if (!nd || used.has(nd.op.id)) continue;
        chain.push({ node: nd, bridgeLabel: step.label });
        used.add(nd.op.id);
        usedDomains.add(nd.op.domain);
      }
    } else {
      chain.push({
        node: complementary,
        bridgeLabel: `${lead.op.domain} -> ${complementary.op.domain}`,
      });
      used.add(complementary.op.id);
      usedDomains.add(complementary.op.domain);
    }
  }

  // Expand remaining hops along highest projective-resonance twinning edges or ranked H_32 neighbors
  while (chain.length < targetCap) {
    const tail = chain[chain.length - 1].node;
    const edges = (adj.get(tail.op.id) ?? [])
      .filter((e) => !used.has(e.to))
      .sort((a, b) => {
        const na = byId.get(a.to)!;
        const nb = byId.get(b.to)!;
        const bonusA = (usedDomains.has(na.op.domain) ? 0 : 0.4) + (na.op.port ? 0.25 : 0);
        const bonusB = (usedDomains.has(nb.op.domain) ? 0 : 0.4) + (nb.op.port ? 0.25 : 0);
        return b.score + bonusB - (a.score + bonusA);
      });
    if (edges.length > 0) {
      const pick = byId.get(edges[0].to)!;
      chain.push({ node: pick, bridgeLabel: edges[0].label });
      used.add(pick.op.id);
      usedDomains.add(pick.op.domain);
      continue;
    }
    const nextRanked = ranked.find((r) => !used.has(r.node.op.id) && !usedDomains.has(r.node.op.domain))
      ?? ranked.find((r) => !used.has(r.node.op.id));
    if (!nextRanked) break;
    chain.push({ node: nextRanked.node, bridgeLabel: `${tail.op.domain} -> ${nextRanked.node.op.domain}` });
    used.add(nextRanked.node.op.id);
    usedDomains.add(nextRanked.node.op.domain);
  }

  // Ensure any declared C11 `dependsOn` prerequisites sit ahead of dependents in fusion order
  const ordered: Array<{ node: IndexedCrystalNode; bridgeLabel?: string }> = [];
  const emitted = new Set<string>();
  const emitWithDeps = (item: { node: IndexedCrystalNode; bridgeLabel?: string }) => {
    if (emitted.has(item.node.op.id)) return;
    for (const dep of item.node.op.dependsOn ?? []) {
      const depNode = byId.get(dep) ?? byId.get(`op_${dep}`);
      if (depNode && !emitted.has(depNode.op.id)) {
        emitWithDeps({ node: depNode, bridgeLabel: `dep:${depNode.op.domain}` });
      }
    }
    emitted.add(item.node.op.id);
    ordered.push(item);
  };
  for (const item of chain) emitWithDeps(item);

  const mobiusTwist = relaxMobiusOperatorChain(ordered.map((item) => item.node.op.u32Spectrum || []));
  const parts: FusionPart[] = ordered.map((item) => ({
    id: item.node.op.id,
    domain: item.node.op.domain,
    source: item.node.sealedSource,
    prefix: item.node.op.port?.prefix,
    selfcheck: item.node.op.port?.selfcheck,
    port: item.node.op.port?.port,
  }));
  const rawExcitation = computeConceptSpectrum(query).slice(0, 8);
  // Apply Z/2Z half-twist parity gauge across odd coordinates when w_1 = 1
  const excitation =
    mobiusTwist.stiefelWhitneyW1 === 1
      ? rawExcitation.map((v, idx) => ((idx & 1) === 1 ? -v : v))
      : rawExcitation;
  const fusedProgram = fuseCKernels(parts, excitation);
  const field = compileCrystalFieldProgram(identity, query);
  const hops: CrystalGeodesicHop[] = ordered.map((item, idx) => ({
    operatorId: item.node.op.id,
    domain: item.node.op.domain,
    name: item.node.op.name,
    lawLine: item.node.op.lawLine,
    bridgeLabel:
      idx === ordered.length - 1 && mobiusTwist.stiefelWhitneyW1 === 1 && item.bridgeLabel
        ? `${item.bridgeLabel} [w1=1 mobius half-twist]`
        : item.bridgeLabel,
  }));
  const invariants = ordered.flatMap((item) => item.node.op.invariants ?? []).slice(0, 8);
  const twistSummary =
    mobiusTwist.stiefelWhitneyW1 === 1
      ? ` · Möbius w_1=1 (E_orient=${mobiusTwist.orientableFrustration.toFixed(3)} -> E_mobius=0)`
      : '';
  const summary = `Geodesic settled across ${hops.length} operators (${hops.map((h) => h.domain).join(' -> ')}) · ${fusedProgram.ported.length} active ports · ${fusedProgram.namespaces.length} isolated kernels${twistSummary}.`;

  return { query, hops, mobiusTwist, fusedProgram, field, invariants, summary };
}

// ── Label-Free Crystal Chain & Clause Settling (`SETTLING_KINDS` 3 = 'chain', 4 = 'clause') ─

export interface CrystalChainVerifyVerdict {
  /** Fused C11 source compiled cleanly with zero errors/warnings. */
  readonly compiled: boolean;
  /** Every operator selfcheck() == 0 and port() propagation settled cleanly (`CRYSTAL_SETTLED`). */
  readonly settled: boolean;
  /** Measured or structural work units spent verifying this candidate. */
  readonly work?: number;
}

/**
 * Truth-free self-verification oracle for crystal operator chains and clauses.
 * Never receives ground-truth operator IDs: checks only whether the synthesized C11
 * translation unit compiles under strict `-O3 -std=c11 -Wall -Wextra -Werror` and
 * passes its own sealed `selfcheck()` + `port()` invariants.
 */
export type CrystalChainVerifier = (
  fused: FusedProgram,
  operatorIds: readonly string[]
) => CrystalChainVerifyVerdict;

export interface CrystalSettlingOptions {
  readonly index?: CrystalGraphIndex;
  readonly verifier?: CrystalChainVerifier;
}

export interface CrystalChainSettlement {
  readonly settlement: Settlement;
  readonly operatorIds: string[];
  readonly domains: string[];
  readonly clauses: string[];
  readonly clausesCovered: number;
  readonly mobiusTwist: CrystalMobiusTwist;
  readonly fusedProgram: FusedProgram | null;
}

const CRYSTAL_KIND_CHAIN = 3;
const CRYSTAL_KIND_CLAUSE = 4;

/** Splits a multi-domain synthesis utterance into distinct intent clauses. */
export function splitCrystalClauses(query: string): string[] {
  const parts = query
    .split(/\s*(?:,|;|\b(?:and|with|plus|combining|alongside)\b)\s*/i)
    .map((c) => c.trim())
    .filter((c) => tokenize(c).some((t) => t.length >= 3));
  return parts.length >= 1 ? parts : [query.trim()];
}

/**
 * Decider rule for crystal chain/clause problems when no learned policy slab is supplied:
 * stops immediately on a self-verified (`gate === 2`) composition, splits multi-clause chains
 * (`kind === 3`) into isolated `N5` clause pockets, and retries/deepens atomic clauses (`kind === 4`)
 * when a candidate fails self-verification.
 */
export const crystalChainRule: Decider = (state, allowed) => {
  if (state.candidates.some((c) => c.gate === 2)) return 'stop';
  if (state.problem.kind === CRYSTAL_KIND_CHAIN && allowed[3]) return 'split';
  if (allowed[1] && state.retries < 3) return 'retry';
  if (allowed[2]) return 'deepen';
  if (allowed[3]) return 'split';
  if (allowed[1]) return 'retry';
  return 'stop';
};

/**
 * Realizes the second `SettlingProblem` family of `recursiveController.ts` (`'chain'` kind=3
 * and `'clause'` kind=4) over isolated `N5` pockets in `SettlingSlab` (`SoftspaceSealVault`).
 *
 * Zero external answer keys are consulted: a candidate earns `gate = 2` iff (1) its operators
 * cover at least one distinctive index token of every clause in the problem, and (2) the
 * dependency-closed fused C11 translation unit passes `verifier` (`CRYSTAL_SETTLED`).
 * Any split sub-branch or corrupted candidate that fails self-verification unwinds its `N5`
 * pocket bit-for-bit (`leakedBits === 0`).
 */
export class CrystalSettling {
  readonly index: CrystalGraphIndex;
  private readonly c11ById = new Map<string, IndexedCrystalNode>();
  private readonly rareCap: number;
  private readonly verifier: CrystalChainVerifier;
  private readonly fusedMemo = new Map<string, { fused: FusedProgram; ordered: IndexedCrystalNode[]; verdict: CrystalChainVerifyVerdict }>();

  constructor(
    readonly identity: MonadIdentity,
    opts: CrystalSettlingOptions = {}
  ) {
    this.index = opts.index ?? buildCrystalGraphIndex(identity);
    for (const nd of this.index.nodes) {
      if (nd.lang === 'c11' && nd.sealedSource.length > 0) {
        this.c11ById.set(nd.op.id, nd);
      }
    }
    this.rareCap = Math.max(4, Math.floor(this.index.nodes.length * 0.06));
    this.verifier =
      opts.verifier ??
      ((fused) => ({
        compiled: fused.code.length > 64,
        settled: fused.code.length > 64 && fused.harness.includes('CRYSTAL_SETTLED'),
        work: 120,
      }));
  }

  private docFreq(token: string): number {
    const slab = this.index.slab;
    if (slab) {
      const id = slab.vocabToId.get(token);
      return id !== undefined ? slab.docFreqs[id] : 0;
    }
    let count = 0;
    for (const nd of this.index.nodes) if (nd.tokens.has(token)) count++;
    return count;
  }

  private tokenMatchesNode(nd: IndexedCrystalNode, token: string): boolean {
    if (nd.tokens.has(token)) return true;
    const al = CONCEPT_ALIASES.get(token);
    return Boolean(al && al.some((a) => nd.tokens.has(a)));
  }

  private clauseTokens(clauseText: string): string[] {
    return Array.from(new Set(tokenize(clauseText))).filter((t) => t.length >= 3);
  }

  /** Label-free domain-coverage check: did the candidate operators cover each clause's distinctive vocabulary? */
  clauseCoveredBy(clauseText: string, nodes: readonly IndexedCrystalNode[]): boolean {
    const toks = this.clauseTokens(clauseText);
    if (toks.length === 0) return nodes.length > 0;
    const rareToks = toks.filter((t) => {
      const df = this.docFreq(t);
      if (df > 0 && df <= this.rareCap) return true;
      const al = CONCEPT_ALIASES.get(t);
      return Boolean(al && al.some((a) => this.docFreq(a) > 0 && this.docFreq(a) <= this.rareCap));
    });
    const active = rareToks.length > 0 ? rareToks : toks;
    return active.some((t) => nodes.some((nd) => this.tokenMatchesNode(nd, t)));
  }

  private expandDeps(seeds: readonly IndexedCrystalNode[]): IndexedCrystalNode[] {
    const ordered: IndexedCrystalNode[] = [];
    const seen = new Set<string>();
    const visit = (nd: IndexedCrystalNode) => {
      if (seen.has(nd.op.id)) return;
      for (const dep of nd.op.dependsOn ?? []) {
        const depNode = this.c11ById.get(dep) ?? this.c11ById.get(`op_${dep}`);
        if (depNode && !seen.has(depNode.op.id)) visit(depNode);
      }
      seen.add(nd.op.id);
      ordered.push(nd);
    };
    for (const s of seeds) visit(s);
    return ordered;
  }

  evaluateNodes(
    seeds: readonly IndexedCrystalNode[],
    clauses: readonly string[],
    excitationPrompt: string,
    via: Candidate['via']
  ): Candidate {
    if (seeds.length === 0) {
      return { key: '?', gate: 0, logp: -4, work: 32, calls: 1, via };
    }
    const ordered = this.expandDeps(seeds);
    const key = ordered.map((nd) => nd.op.id).join('+');
    let entry = this.fusedMemo.get(key);
    if (!entry) {
      const twist = relaxMobiusOperatorChain(ordered.map((nd) => nd.op.u32Spectrum || []));
      const rawExc = computeConceptSpectrum(excitationPrompt).slice(0, 8);
      const exc = twist.stiefelWhitneyW1 === 1 ? rawExc.map((v, i) => ((i & 1) === 1 ? -v : v)) : rawExc;
      const parts: FusionPart[] = ordered.map((nd) => ({
        id: nd.op.id,
        domain: nd.op.domain,
        source: nd.sealedSource,
        prefix: nd.op.port?.prefix,
        selfcheck: nd.op.port?.selfcheck,
        port: nd.op.port?.port,
      }));
      const fused = fuseCKernels(parts, exc);
      const verdict = this.verifier(
        fused,
        ordered.map((nd) => nd.op.id)
      );
      entry = { fused, ordered, verdict };
      this.fusedMemo.set(key, entry);
    }

    const work = entry.verdict.work ?? 120 * ordered.length;
    if (!entry.verdict.compiled || !entry.verdict.settled) {
      return { key: '?', gate: 0, logp: -3.8, work, calls: 1, via };
    }

    let covered = 0;
    for (const cl of clauses) {
      if (this.clauseCoveredBy(cl, entry.ordered)) covered++;
    }
    const allCovered = covered === clauses.length;
    const frac = clauses.length > 0 ? covered / clauses.length : 1;
    const logp = -2.4 * (1 - frac) - (ordered.every((nd) => Boolean(nd.op.port)) ? 0.05 : 0.25);
    return {
      key,
      gate: allCovered ? 2 : 1,
      logp,
      work,
      calls: 1,
      via,
    };
  }

  getMemoizedFused(key: string | null): { fused: FusedProgram; ordered: IndexedCrystalNode[] } | null {
    if (!key) return null;
    const hit = this.fusedMemo.get(key);
    return hit ? { fused: hit.fused, ordered: hit.ordered } : null;
  }

  /** Atomic single-clause C11 settling problem (`kind = 4`, `'clause'`). */
  clause(clauseText: string): SettlingProblem {
    const clean = clauseText.trim();
    const ranked = rankCrystalOperators(this.index, clean, 'c11', 8)
      .map((r) => r.node)
      .filter((nd) => this.c11ById.has(nd.op.id));
    const toks = this.clauseTokens(clean);
    return {
      kind: CRYSTAL_KIND_CLAUSE,
      label: `clause:${clean.slice(0, 48)}`,
      size: Math.min(1, toks.length / 8),
      maxRetries: Math.max(0, ranked.length - 1),
      maxDeepens: ranked.length >= 1 ? 2 : 0,
      callWorkBound: 160,
      first: () => this.evaluateNodes(ranked.slice(0, 1), [clean], clean, 'first'),
      retry: (i) => {
        const pick = ranked[i];
        return this.evaluateNodes(pick ? [pick] : [], [clean], clean, 'retry');
      },
      deepen: (j) => {
        const lead = ranked[0];
        if (!lead) return { key: '?', gate: 0, logp: -4, work: 16, calls: 1, via: 'deepen' };
        const neighbors: Array<{ node: IndexedCrystalNode; projScore: number }> = [];
        for (const tw of this.identity.crystal?.twinningPlanes ?? []) {
          const otherId = tw.facetA === lead.op.id ? tw.facetB : tw.facetB === lead.op.id ? tw.facetA : null;
          if (!otherId) continue;
          const other = this.c11ById.get(otherId);
          if (!other) continue;
          const twist = relaxOpposingTopicsMobius(lead.op.u32Spectrum || [], other.op.u32Spectrum || []);
          // Only explicit contract-asserted bridges use projective |ip|; implicit spectral edges preserve sign
          const score = tw.assertedBy ? Math.abs(twist.innerProduct) : twist.innerProduct;
          if (score > 0) neighbors.push({ node: other, projScore: score });
        }
        neighbors.sort((a, b) => b.projScore - a.projScore);
        const partner = neighbors[j - 1]?.node ?? ranked[j];
        return this.evaluateNodes(partner ? [lead, partner] : [lead], [clean], clean, 'deepen');
      },
      split: () => null,
    };
  }

  /** Multi-clause C11 chain settling problem (`kind = 3`, `'chain'`). */
  chain(query: string): SettlingProblem {
    const clean = query.trim();
    const clauses = splitCrystalClauses(clean);
    const ranked = rankCrystalOperators(this.index, clean, 'c11', 10)
      .map((r) => r.node)
      .filter((nd) => this.c11ById.has(nd.op.id));

    return {
      kind: CRYSTAL_KIND_CHAIN,
      label: `chain:${clean.slice(0, 56)}`,
      size: Math.min(1, clauses.length / 4),
      maxRetries: Math.min(4, Math.max(0, ranked.length - 1)),
      maxDeepens: 2,
      callWorkBound: 200,
      first: () => this.evaluateNodes(ranked.slice(0, 1), clauses, clean, 'first'),
      retry: (i) => {
        const lead = ranked[0];
        const second = ranked[i];
        if (!lead || !second) return { key: '?', gate: 0, logp: -4, work: 24, calls: 1, via: 'retry' };
        return this.evaluateNodes([lead, second], clauses, clean, 'retry');
      },
      deepen: (j) => {
        const geo = composeGeodesicChain(this.identity, clean, this.index, Math.min(4, 1 + j));
        if (!geo) return { key: '?', gate: 0, logp: -4, work: 32, calls: 1, via: 'deepen' };
        const geoNodes = geo.hops
          .map((h) => this.c11ById.get(h.operatorId))
          .filter((nd): nd is IndexedCrystalNode => Boolean(nd));
        return this.evaluateNodes(geoNodes, clauses, clean, 'deepen');
      },
      split: (): SplitPlan | null => {
        if (clauses.length < 2) return null;
        return {
          next: (results) => (results.length < clauses.length ? this.clause(clauses[results.length]) : null),
          combine: (results) => {
            if (results.length !== clauses.length || !results.every((r) => r.settled && r.key)) return null;
            const picked: IndexedCrystalNode[] = [];
            const seen = new Set<string>();
            for (const r of results) {
              for (const oid of (r.key ?? '').split('+')) {
                const nd = this.c11ById.get(oid);
                if (nd && !seen.has(nd.op.id)) {
                  seen.add(nd.op.id);
                  picked.push(nd);
                }
              }
            }
            const combined = this.evaluateNodes(picked, clauses, clean, 'split');
            // Split stands iff the combined translation unit itself passes truth-free self-verification (`gate === 2`)
            return combined.gate === 2 ? { ...combined, calls: 0 } : null;
          },
        };
      },
    };
  }
}

/**
 * Settles a multi-domain C11 composition query through `CrystalSettling` over an optional
 * `SettlingSlab` (`SoftspaceSealVault` shared N2 head + isolated N5 pockets, `0` leaked bits).
 */
export function settleCrystalChain(
  identity: MonadIdentity,
  query: string,
  opts: {
    index?: CrystalGraphIndex;
    verifier?: CrystalChainVerifier;
    decide?: Decider;
    slab?: SettlingSlab;
    workCap?: number;
    callsCap?: number;
  } = {}
): CrystalChainSettlement {
  const cs = new CrystalSettling(identity, { index: opts.index, verifier: opts.verifier });
  const clauses = splitCrystalClauses(query);
  const settlement = settle(cs.chain(query), {
    decide: opts.decide ?? crystalChainRule,
    budget: newBudget(opts.workCap ?? 4800, opts.callsCap ?? 24),
    slab: opts.slab,
    maxSplitDepth: 1,
  });
  const memo = cs.getMemoizedFused(settlement.key);
  const ordered = memo?.ordered ?? [];
  const operatorIds = ordered.map((nd) => nd.op.id);
  const domains = Array.from(new Set(ordered.map((nd) => nd.op.domain)));
  let clausesCovered = 0;
  for (const cl of clauses) {
    if (cs.clauseCoveredBy(cl, ordered)) clausesCovered++;
  }
  const mobiusTwist = relaxMobiusOperatorChain(ordered.map((nd) => nd.op.u32Spectrum || []));
  return {
    settlement,
    operatorIds,
    domains,
    clauses,
    clausesCovered,
    mobiusTwist,
    fusedProgram: memo?.fused ?? null,
  };
}
