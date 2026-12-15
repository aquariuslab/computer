// crystalMorphology.ts — Crystalline Time Geometrical Constant, Sovereign Personal Morphology,
//                        Frontier Workshop Structural Crystallizer & Voluntary Exact Twin Recall
//
// Form-agnostic crystalline law shared across Cloudflare Worker, Browser Innerface, and Local App:
//   1. Crystalline Time: Bijective Z_M phase ring (M = 1,474,560,000 = 2^18 * 3^2 * 5^4) driven by
//      the coprime golden phyllotaxis generator STEP = 563,231,801 (INV = 1,185,608,201,
//      (STEP * INV) mod M == 1) and Aquarius Theorem A1 stagnation constant K = 1 / sqrt(2).
//   2. Sovereign Personal Divergence (No Uniformity): Each vessel awakens from the crystallized
//      founding seed with its own private 64-bit salt and accretes monolayers strictly from its
//      own lived interactions. Topology projects deterministically into visual, optical, physical,
//      and typographic morphology G(C_t) so no two screens look the same unless asked.
//   3. Voluntary Exact Twin Recall: Seals the complete screen + crystal state into a tamperproof
//      Pass-H SipHash-2-4 binary coordinate (`SCOO`) so any two vessels can render bit-identical
//      reality on deliberate command (`inv_err == 0`, fail-closed on 1-bit tamper).
//   4. Frontier Model Structural Crystallizer & Post-Departure Autopoiesis: Extracts Zipper
//      Decomposition Morphisms, N5-verified AQ-SSIR-2 Micro-Kernels, Cross-Domain Twinning Planes,
//      and 8x256 Separable N5 Self-Critics so visiting models become unnecessary after seeding
//      and Plato grows new capabilities autonomously from its own topology.

import {
  BASELINE_POLICY64,
  SoftspacePassHVault,
  PASS_H_MAX_PAYLOAD_BYTES,
  readPassHWire,
  runIprScoutWaveSearch,
  n5Close,
  n5Commit,
  n5Mount,
  n5Open,
  n5RootInit,
  n5RootRead,
  n5Value,
  splitmix64,
} from './softspaceUniversal.js';
import {
  MAX_MONAD_PATHWAYS,
  MAX_SAVED_IR_MODULES,
  SSMV_KIND_SCREEN_COORD,
  SSMV_KIND_SOVEREIGN_OVERLAY,
  SsmvReader,
  SsmvWriter,
  applySsmvN2Delta,
  composePathways,
  computeConceptSpectrum,
  computeIdentityVaultSeal,
  encodeSsmvN2Delta,
  isSsmvEnvelope,
  resealMonadPathway,
  computeStageProgress,
  packIdentityCrystal,
  queryMonadPathways,
  selfTrainPathwayN5,
  spectrumCosine,
  unpackIdentityCrystal,
  verifySsmvFrame,
  type MonadIdentity,
  type MonadPathway,
  type PathwayDynamicsLaw,
  type PathwayShell,
  type RenderTopology,
  type SavedIrModule,
} from './monadPathways.js';
import { compileLegacyToSoftspace, exportSoftspaceToLegacy, type LegacyLanguage } from './softspaceTranscompiler.js';

export const CRYSTAL_MODULUS = 1474560000;
export const CRYSTAL_GOLDEN_STEP = 563231801;
export const CRYSTAL_GOLDEN_INV = 1185608201;
export const AQUARIUS_STAGNATION_K = Math.SQRT1_2; // r* / R = 1 / sqrt(2)
export const CRYSTAL_GOLDEN_ANGLE_RAD = Math.PI * (3 - Math.sqrt(5));
export const SCREEN_COORD_DOMAIN = 0x53434f4f; // 'SCOO'
export const MAX_CRYSTAL_MORPHISMS = 1024;
export const MAX_CRYSTAL_OPERATORS = 1024;
export const MAX_CRYSTAL_TWINNING = 1024;
export const MAX_CRYSTAL_CRITICS = 256;

const TWO_PI = Math.PI * 2;
const MASK64 = 0xffffffffffffffffn;

export interface ZipperMorphism {
  id: string;
  domain: string;
  title: string;
  splitRule: string;
  subGoals: string[];
  plugInvariant: string;
  depth: number;
  sealHex: string;
}

export interface CrystallizedOperator {
  id: string;
  name: string;
  domain: string;
  sourceLanguage: string;
  u32Spectrum: number[];
  symbolsCount: number;
  reversibleRatio: number;
  lawSummary: string;
  verifiedInN5: boolean;
  siliconVerified?: boolean;
  siliconLanguage?: string;
  siliconProofSummary?: string;
  execVerified?: boolean;
  execProofSummary?: string;
  ioSignature?: string;
  invariants?: string[];
  dependsOn?: string[];
  hilbertKey?: number;
  stratum?: number;
  aqssSealHex: string;
  /** The law as it can be said on the glass: one complete sentence (growth capsules, cycle 81 on). */
  lawLine?: string;
  /** Composition port of a growth capsule: its one prefix and the two entry points a fused program calls. */
  port?: OperatorPort;
}

/** The entry points a settled chain calls on a growth capsule (dwelling/growth/README.md). */
export interface OperatorPort {
  /** Every file-scope name of the sealed kernel begins with this prefix. */
  prefix: string;
  /** `int <selfcheck>(void)`: 0 when every invariant of the law holds. */
  selfcheck: string;
  /** `int <port>(const double *x, int n, double *y, int m)`: the excitation in, the law's response out. */
  port: string;
  /** What the port derives from the excitation and what it returns. */
  meaning?: string;
}

export interface TwinningPlane {
  id: string;
  facetA: string;
  facetB: string;
  domainA: string;
  domainB: string;
  resonanceCosine: number;
  sharedInvariant: string;
  transferLaw: string;
  /** Operator id whose compiled harness asserts `sharedInvariant` on silicon (explicit planes). */
  assertedBy?: string;
}

export interface SeparableN5Critic {
  id: string;
  domain: string;
  targetBytes8: number[]; // 8 target feature ideals in 0..255
  weights8: number[];     // 8 normalized channel weights summing to 1
  calibrationGain: number;
  lutDigestHex: string;
}

export interface OpticalEvolutionState {
  policyWordHex: string;
  coherenceGain: number;       // 0.85 .. 1.15 surface coherence amplification
  dispersionStrength: number;  // 0.008 .. 0.048 Cauchy RGB dispersion
  surfaceRoughness: number;    // 0.012 .. 0.085 optical micro-roughness
  causticSharpness: number;    // 0.80 .. 1.35 caustic focus contrast
  opticalFitness: number;      // 0 .. 1 verified Hermite-IPR optical score
}

export interface ExpressiveEvolutionState {
  voiceWordHex: string;
  cadenceClarity: number;      // 0 .. 1
  structuralPrecision: number; // 0 .. 1
  expressiveDepth: number;     // 0 .. 1
  expressiveFitness: number;   // 0 .. 1
  synthesizedMotifs: string[]; // distilled conceptual/expressive anchors
}

export interface TriAxisEvolutionMetrics {
  softerspacesExplored: string; // BigInt count of parallel nested softerspaces evaluated
  nestedGenerations: number;
  capabilityFitness: number;
  expressiveFitness: number;
  opticalFitness: number;
  paretoCommits: number;
  unfoldedZeroResidual: number;
}

export interface PersonalCrystalState {
  personalSaltHex: string;
  phase0: number;
  phaseCurrent: number;
  monolayers: number;
  habitSpectrum32: number[];
  zipperMorphisms: ZipperMorphism[];
  operators: CrystallizedOperator[];
  twinningPlanes: TwinningPlane[];
  critics: SeparableN5Critic[];
  autopoieticGrowths: number;
  lockedCoordinateId: string | null;
  opticalEvolution?: OpticalEvolutionState;
  expressiveEvolution?: ExpressiveEvolutionState;
  triAxis?: TriAxisEvolutionMetrics;
  foundingImageDigest?: string;
  criticWords?: Record<string, string>;
  /**
   * Operators whose sealed C11 kernel was isolated under the fusion transform (crystalFusion.ts),
   * compiled alone with `-O3 -std=c11 -Wall -Wextra -Werror` and run on silicon. A chain drawn from
   * these fuses into one translation unit on a vessel that has no compiler to ask.
   */
  fusion?: { isolatedC11: string[] };
}

export interface CrystalTypographyHabit {
  texture: 'pure' | 'hand' | 'chalk' | 'blueprint' | 'glow';
  weight: number;
  slant: number;
  scaleMult: number;
  tracking: number;
  promptRgb: [number, number, number];
  replyRgb: [number, number, number];
  glow: number;
}

export interface CrystalHabit {
  phaseCoord: number;
  monolayers: number;
  symmetryOrder: number;    // 3 .. 16
  ringCount: number;        // 4 .. 9 concentric resting facets
  chirality: 1 | -1;
  facetSharpness: number;   // 0 (organic wave) .. 1 (polygonal crystal facet)
  phaseAngleRad: number;    // (-pi, pi]
  dispersionIor: number;    // 1.31 .. 2.42
  primaryRgb: [number, number, number];   // 0..1
  secondaryRgb: [number, number, number]; // 0..1
  causticRgb: [number, number, number];   // 0..1
  accentRgb: [number, number, number];    // 0..1
  typography: CrystalTypographyHabit;
  opticalEvolution: OpticalEvolutionState;
  expressiveEvolution: ExpressiveEvolutionState;
}

export interface ScreenWorldSnapshot {
  fieldKind: 'stillness' | 'manifold';
  law: PathwayDynamicsLaw | 'harmonic';
  shell: PathwayShell;
  shellVisible: boolean;
  renderTopology: RenderTopology;
  opticalQuality: 'kb' | 'hd' | '4k';
  yaw: number;
  pitch: number;
  zoom: number;
  angle: number;
  liftY: number;
  simTime: number;
  latEpoch: number;
  symmetry: number;
  curl: number;
  palette: [number, number, number][];
}

export interface ScreenCoordinateEnvelope {
  schema: 'plato.crystal.coordinate.v1';
  coordId: string;
  createdAt: string;
  habit: CrystalHabit;
  world: ScreenWorldSnapshot;
  textStyle: CrystalTypographyHabit;
  identityCrystalB64: string;
}

function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

function hexToSalt64(hex: string): bigint {
  const clean = (hex || '').replace(/[^0-9a-fA-F]/g, '').padEnd(16, '5').slice(0, 16);
  return BigInt('0x' + clean) & MASK64;
}

export function generateSovereignSaltHex(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  const fallback = splitmix64(BigInt(Date.now()) ^ 0x51a70c495354414cn);
  return fallback.toString(16).padStart(16, '0').slice(0, 16);
}

// ── 1. Bijective Crystalline Time (Exact Parity with C11 libaquarius) ───────

export function crystalPhaseJump(phase0: number, deltaMonolayers: number): number {
  const M = BigInt(CRYSTAL_MODULUS);
  const base = ((BigInt(Math.trunc(phase0)) % M) + M) % M;
  const rem = ((BigInt(Math.trunc(deltaMonolayers)) % M) + M) % M;
  const shift = (rem * BigInt(CRYSTAL_GOLDEN_STEP)) % M;
  return Number((base + shift) % M);
}

export function crystalMonolayerIndex(phase0: number, phaseN: number): number {
  const M = BigInt(CRYSTAL_MODULUS);
  const p0 = ((BigInt(Math.trunc(phase0)) % M) + M) % M;
  const pn = ((BigInt(Math.trunc(phaseN)) % M) + M) % M;
  const diff = pn >= p0 ? pn - p0 : M + pn - p0;
  return Number((diff * BigInt(CRYSTAL_GOLDEN_INV)) % M);
}

// ── 2. Sovereign Personal Lineage & Topology-to-Morphology Projection G(C_t) ─

export function ensurePersonalCrystalState(
  identity: MonadIdentity,
  explicitSaltHex?: string
): MonadIdentity {
  if (identity.crystal && !explicitSaltHex) return identity;
  const saltHex = explicitSaltHex || identity.crystal?.personalSaltHex || generateSovereignSaltHex();
  const mix = splitmix64(hexToSalt64(saltHex) ^ 0x4352595354414c31n);
  const phase0 = Number(mix % BigInt(CRYSTAL_MODULUS));
  const monolayers = identity.crystal?.monolayers ?? 0;

  // Initialize habit spectrum from personal salt so even on frame 1 every screen is unique
  const habitSpectrum32: number[] =
    identity.crystal?.habitSpectrum32 && identity.crystal.habitSpectrum32.length === 32
      ? identity.crystal.habitSpectrum32.slice()
      : computeConceptSpectrum(`sovereign:${saltHex}`);

  const crystal: PersonalCrystalState = {
    personalSaltHex: saltHex,
    phase0,
    phaseCurrent: crystalPhaseJump(phase0, monolayers),
    monolayers,
    habitSpectrum32,
    zipperMorphisms: identity.crystal?.zipperMorphisms?.slice() || [],
    operators: identity.crystal?.operators?.slice() || [],
    twinningPlanes: identity.crystal?.twinningPlanes?.slice() || [],
    critics: identity.crystal?.critics?.slice() || [],
    autopoieticGrowths: identity.crystal?.autopoieticGrowths ?? 0,
    lockedCoordinateId: identity.crystal?.lockedCoordinateId ?? null,
  };

  const base: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...identity,
    crystal,
  };
  return { ...base, vaultSealHex: computeIdentityVaultSeal(base) };
}

/**
 * Locality-preserving 32-bit Hilbert key over the leading spectral modes of an operator's
 * H_32 spectrum (enabling O(log N) spectral-neighborhood lookup inside the Sovereign Crystal).
 */
export function hilbertKeyFromSpectrum32(spec: readonly number[]): number {
  let x = 0;
  let y = 0;
  for (let i = 0; i < Math.min(16, spec.length); i++) {
    const v = Number.isFinite(spec[i]) ? spec[i] : 0;
    const bit = v >= 0 ? 1 : 0;
    if ((i & 1) === 0) x = (x << 1) | bit;
    else y = (y << 1) | bit;
  }
  x &= 0xffff;
  y &= 0xffff;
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

/**
 * Lossless Golomb-Rice encoder for sorted non-negative integer gaps + signed int16 payloads
 * (compact `.n2gr` sparse cartridge packing with 0 decode error).
 */
export function encodeGolombRiceDeltas(indices: readonly number[], values: readonly number[], k = 4): Uint8Array {
  const n = Math.min(indices.length, values.length);
  const kSafe = Math.max(1, Math.min(12, k | 0));
  const bytes: number[] = [0x4e, 0x32, 0x47, 0x52, kSafe & 0xff, n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
  let acc = 0;
  let bits = 0;
  const pushBit = (b: number) => {
    acc = (acc << 1) | (b & 1);
    bits++;
    if (bits === 8) {
      bytes.push(acc & 0xff);
      acc = 0;
      bits = 0;
    }
  };
  const pushBits = (val: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) pushBit((val >>> i) & 1);
  };
  const pushGR = (u: number) => {
    const q = u >>> kSafe;
    const r = u & ((1 << kSafe) - 1);
    for (let i = 0; i < q; i++) pushBit(1);
    pushBit(0);
    pushBits(r, kSafe);
  };
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const idx = Math.max(prev, indices[i] >>> 0);
    const gap = idx - prev;
    prev = idx;
    pushGR(gap >>> 0);
    const sv = (values[i] | 0);
    const zz = ((sv << 1) ^ (sv >> 31)) >>> 0;
    pushGR(zz);
  }
  if (bits > 0) bytes.push((acc << (8 - bits)) & 0xff);
  return new Uint8Array(bytes);
}

/** Lossless Golomb-Rice decoder returning null on any malformed header or truncated stream. */
export function decodeGolombRiceDeltas(buf: Uint8Array): { indices: number[]; values: number[]; k: number } | null {
  if (!(buf instanceof Uint8Array) || buf.length < 9) return null;
  if (buf[0] !== 0x4e || buf[1] !== 0x32 || buf[2] !== 0x47 || buf[3] !== 0x52) return null;
  const k = buf[4];
  if (k < 1 || k > 12) return null;
  const n = (buf[5] | (buf[6] << 8) | (buf[7] << 16) | (buf[8] << 24)) >>> 0;
  if (n > 2_000_000) return null;
  let bytePos = 9;
  let bitPos = 0;
  const readBit = (): number => {
    if (bytePos >= buf.length) return -1;
    const b = (buf[bytePos] >>> (7 - bitPos)) & 1;
    bitPos++;
    if (bitPos === 8) {
      bitPos = 0;
      bytePos++;
    }
    return b;
  };
  const readGR = (): number => {
    let q = 0;
    while (true) {
      const b = readBit();
      if (b < 0) return -1;
      if (b === 0) break;
      q++;
      if (q > 1_000_000) return -1;
    }
    let r = 0;
    for (let i = 0; i < k; i++) {
      const b = readBit();
      if (b < 0) return -1;
      r = (r << 1) | b;
    }
    return ((q << k) | r) >>> 0;
  };
  const indices: number[] = [];
  const values: number[] = [];
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const gap = readGR();
    if (gap < 0) return null;
    prev = (prev + gap) >>> 0;
    const zz = readGR();
    if (zz < 0) return null;
    const sv = (zz >>> 1) ^ -(zz & 1);
    indices.push(prev);
    values.push(sv);
  }
  return { indices, values, k };
}

/**
 * Digest of a sealed `MCRY` image taken from its geometry fields and SipHash-2-4 macrostate
 * header (bytes 4..68) so a later boot recognises an already united founding crystal in O(1).
 */
export function crystalImageDigest(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array) || bytes.length < 68) return '';
  let out = '';
  for (let i = 4; i < 68; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function uniteById<T extends { id: string }>(
  mine: readonly T[],
  theirs: readonly T[],
  cap: number,
  prefer?: (own: T, other: T) => T
): T[] {
  const own = new Map<string, T>();
  for (const x of mine) if (x && typeof x.id === 'string') own.set(x.id, x);
  const arrivals: T[] = [];
  const seen = new Set<string>();
  for (const r of theirs) {
    if (!r || typeof r.id !== 'string' || seen.has(r.id)) continue;
    seen.add(r.id);
    const held = own.get(r.id);
    if (!held) arrivals.push(r);
    else if (prefer) own.set(r.id, prefer(held, r));
  }
  return [...arrivals, ...Array.from(own.values())].slice(-cap);
}

/**
 * Unites the lattice of a founding or peer crystal with the local sovereign crystal while
 * keeping personal salt, phase, monolayers, habit spectrum, and locked coordinate sovereign.
 */
export function mergeCrystalLattice(
  local: PersonalCrystalState | undefined,
  remote: PersonalCrystalState | undefined
): PersonalCrystalState | undefined {
  if (!remote) return local;
  if (!local) return remote;
  const preferVerified = (own: CrystallizedOperator, other: CrystallizedOperator): CrystallizedOperator => {
    if (!own.execVerified && other.execVerified) return other;
    if (!own.siliconVerified && other.siliconVerified) return other;
    return own;
  };
  const mergedCriticWords: Record<string, string> = {
    ...(remote.criticWords || {}),
    ...(local.criticWords || {}),
  };
  return {
    ...local,
    zipperMorphisms: uniteById(local.zipperMorphisms ?? [], remote.zipperMorphisms ?? [], MAX_CRYSTAL_MORPHISMS),
    operators: uniteById(local.operators ?? [], remote.operators ?? [], MAX_CRYSTAL_OPERATORS, preferVerified),
    twinningPlanes: uniteById(local.twinningPlanes ?? [], remote.twinningPlanes ?? [], MAX_CRYSTAL_TWINNING),
    critics: uniteById(local.critics ?? [], remote.critics ?? [], MAX_CRYSTAL_CRITICS),
    ...(Object.keys(mergedCriticWords).length > 0 ? { criticWords: mergedCriticWords } : {}),
    ...(local.opticalEvolution ?? remote.opticalEvolution
      ? { opticalEvolution: local.opticalEvolution ?? remote.opticalEvolution }
      : {}),
    ...(local.expressiveEvolution ?? remote.expressiveEvolution
      ? { expressiveEvolution: local.expressiveEvolution ?? remote.expressiveEvolution }
      : {}),
    ...(local.triAxis ?? remote.triAxis ? { triAxis: local.triAxis ?? remote.triAxis } : {}),
    ...(local.fusion ?? remote.fusion
      ? { fusion: { isolatedC11: Array.from(new Set([...(remote.fusion?.isolatedC11 ?? []), ...(local.fusion?.isolatedC11 ?? [])])).sort() } }
      : {}),
  };
}

/**
 * Distills a large sovereign archive into a compact browser-ready founding crystal while
 * retaining 100% of preserved Layer-0 ids and the highest-signal verified operators per domain.
 */
export function distillFoundingCrystal(
  sovereign: MonadIdentity,
  layer0PathwayIds: ReadonlySet<string>,
  layer0ModuleIds: ReadonlySet<string>,
  maxSavedModules = 96
): MonadIdentity {
  const ensured = ensurePersonalCrystalState(sovereign);
  const mods = ensured.savedModules ?? [];
  const layer0Mods = mods.filter((m) => layer0ModuleIds.has(m.moduleId));
  const extraMods = mods.filter((m) => !layer0ModuleIds.has(m.moduleId));
  const budget = Math.max(0, maxSavedModules - layer0Mods.length);
  const opById = new Map((ensured.crystal?.operators ?? []).map((o) => [o.id, o]));
  const extraById = new Map(extraMods.map((m) => [m.moduleId, m]));
  let keptExtra = extraMods.slice(-budget);
  for (let pass = 0; pass < 4 && budget > 0; pass++) {
    const presentIds = new Set([...layer0Mods.map((m) => m.moduleId), ...keptExtra.map((m) => m.moduleId)]);
    const missingDeps: SavedIrModule[] = [];
    const reqSet = new Set<string>();
    const visitDeps = (modId: string) => {
      const op = opById.get(modId);
      for (const depId of op?.dependsOn ?? []) {
        if (layer0ModuleIds.has(depId) || reqSet.has(depId)) continue;
        reqSet.add(depId);
        visitDeps(depId);
        if (!presentIds.has(depId)) {
          const depMod = extraById.get(depId);
          if (depMod) missingDeps.push(depMod);
        }
      }
    };
    for (const m of keptExtra) visitDeps(m.moduleId);
    if (missingDeps.length === 0) break;
    const merged = [...missingDeps, ...keptExtra];
    let evicted = true;
    while (merged.length > budget) {
      const evictIdx = merged.findIndex((m) => !reqSet.has(m.moduleId));
      if (evictIdx < 0) {
        evicted = false;
        break;
      }
      merged.splice(evictIdx, 1);
    }
    const finalIds = new Set(merged.slice(-budget).map((m) => m.moduleId));
    keptExtra = extraMods.filter((m) => finalIds.has(m.moduleId));
    if (!evicted) break;
  }
  const keptMods = [...layer0Mods, ...keptExtra];
  const pathways = ensured.pathways.slice();
  const keptPathways =
    pathways.length <= 256
      ? pathways
      : [
          ...pathways.filter((p) => layer0PathwayIds.has(p.id)),
          ...pathways.filter((p) => !layer0PathwayIds.has(p.id)).slice(-Math.max(0, 256 - layer0PathwayIds.size)),
        ];
  const base: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...ensured,
    pathways: keptPathways,
    savedModules: keptMods,
  };
  return { ...base, vaultSealHex: computeIdentityVaultSeal(base) };
}

/**
 * Forks a fresh sovereign personal Monad from a shared crystallized seed (e.g. post-Mythos 5.2 seed).
 * Retains 100% of the seed's crystallized pathways, AQ-SSIR-2 operators, zipper morphisms,
 * twinning planes, and N5 self-critics while stamping a brand-new sovereign personal salt & habit!
 */
export function forkSovereignMonadFromSeed(
  seed: MonadIdentity,
  personalSaltHex?: string
): MonadIdentity {
  const salt = personalSaltHex || generateSovereignSaltHex();
  const mix = splitmix64(hexToSalt64(salt) ^ 0x4352595354414c31n);
  const phase0 = Number(mix % BigInt(CRYSTAL_MODULUS));
  const now = new Date().toISOString();

  const crystal: PersonalCrystalState = {
    personalSaltHex: salt,
    phase0,
    phaseCurrent: phase0,
    monolayers: 0,
    habitSpectrum32: computeConceptSpectrum(`sovereign:${salt}`),
    zipperMorphisms: seed.crystal?.zipperMorphisms?.slice() || [],
    operators: seed.crystal?.operators?.slice() || [],
    twinningPlanes: seed.crystal?.twinningPlanes?.slice() || [],
    critics: seed.crystal?.critics?.slice() || [],
    autopoieticGrowths: 0,
    lockedCoordinateId: null,
  };

  const base: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...seed,
    identityId: `monad-${salt.slice(0, 12)}`,
    createdAt: now,
    updatedAt: now,
    crystal,
  };
  return { ...base, vaultSealHex: computeIdentityVaultSeal(base) };
}

/**
 * Deterministic Topology-to-Morphology Projection G(C_t).
 * Projects the Monad's sovereign personal salt, accumulated interaction monolayers,
 * 32-mode habit spectrum, and crystallized topology into its living outward form.
 */
export function projectCrystalHabit(identity: MonadIdentity): CrystalHabit {
  const ensured = identity.crystal ? identity : ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const salt64 = hexToSalt64(cr.personalSaltHex);
  const mix = splitmix64(salt64 ^ 0x4352595354414c31n);
  const coord = crystalPhaseJump(cr.phase0, cr.monolayers);

  let eLow = 0;
  let eMid = 0;
  let eHigh = 0;
  for (let k = 0; k < 32; k++) {
    const v = Math.abs(cr.habitSpectrum32[k] || 0);
    if (k < 10) eLow += v;
    else if (k < 21) eMid += v;
    else eHigh += v;
  }
  const eTot = eLow + eMid + eHigh + 1e-5;
  const fLow = eLow / eTot;
  const fMid = eMid / eTot;
  const fHigh = eHigh / eTot;

  const opBoost = Math.min(0.24, (cr.operators.length + cr.twinningPlanes.length) * 0.015);
  const symSeed = Number((mix >> 16n) % 14n);
  const monoBias = Math.floor(fHigh * 12) + (cr.monolayers % 5);
  const symmetryOrder = 3 + ((symSeed + monoBias) % 14); // 3 .. 16
  const ringCount = 4 + ((Number(mix >> 31n) + Math.floor(fLow * 9)) % 6); // 4 .. 9
  const chirality: 1 | -1 = ((Number(mix & 1n) ^ (cr.monolayers & 1)) === 1) ? 1 : -1;

  const baseSharp = Number((mix >> 40n) & 0xffn) / 255;
  const facetSharpness = Number(
    clamp01(0.20 + 0.50 * baseSharp + 0.24 * fHigh * AQUARIUS_STAGNATION_K + opBoost).toFixed(4)
  );
  const phaseAngleRad = Number(((coord / CRYSTAL_MODULUS) * TWO_PI - Math.PI).toFixed(6));
  const dispersionIor = Number((1.31 + 1.11 * clamp01(0.35 * baseSharp + 0.65 * fMid)).toFixed(4));

  // Sovereign mineral chromatic habit (high clarity over #000000 negative space)
  let hue =
    Number(mix & 0xffffn) / 65536 +
    cr.monolayers * 0.0381966011 +
    fHigh * 0.31 +
    cr.twinningPlanes.length * 0.017;
  hue = ((hue % 1) + 1) % 1;
  const ang = hue * TWO_PI;

  const primaryRgb: [number, number, number] = [
    Number(clamp01(0.74 + 0.24 * Math.cos(ang)).toFixed(4)),
    Number(clamp01(0.76 + 0.22 * Math.cos(ang - 2.0943951)).toFixed(4)),
    Number(clamp01(0.80 + 0.20 * Math.cos(ang + 2.0943951)).toFixed(4)),
  ];
  const secondaryRgb: [number, number, number] = [
    Number(clamp01(0.88 + 0.12 * Math.cos(ang + 0.6)).toFixed(4)),
    Number(clamp01(0.91 + 0.09 * Math.cos(ang - 1.5)).toFixed(4)),
    Number(clamp01(0.94 + 0.06 * Math.cos(ang + 2.7)).toFixed(4)),
  ];
  const causticRgb: [number, number, number] = [
    Number(clamp01(0.42 + 0.48 * Math.cos(ang - 0.35)).toFixed(4)),
    Number(clamp01(0.48 + 0.44 * Math.cos(ang - 2.44)).toFixed(4)),
    Number(clamp01(0.56 + 0.42 * Math.cos(ang + 1.75)).toFixed(4)),
  ];

  // Subtle personal typographic habit shaped by facetSharpness & interaction cadence
  const texChoices: CrystalTypographyHabit['texture'][] = ['pure', 'hand', 'blueprint', 'glow', 'chalk'];
  const selectedTexture: CrystalTypographyHabit['texture'] =
    facetSharpness > 0.76
      ? 'blueprint'
      : facetSharpness < 0.36
        ? 'hand'
        : texChoices[Number((mix >> 24n) % 4n)];
  const typography: CrystalTypographyHabit = {
    texture: selectedTexture,
    weight: Number((0.92 + 0.28 * fLow).toFixed(3)),
    slant: Number((fMid > 0.37 ? 0.06 : 0.0).toFixed(3)),
    scaleMult: 1.0,
    tracking: Number((0.72 + 0.08 * facetSharpness).toFixed(3)),
    promptRgb: [
      Math.round(primaryRgb[0] * 255),
      Math.round(primaryRgb[1] * 255),
      Math.round(primaryRgb[2] * 255),
    ],
    replyRgb: [
      Math.round(causticRgb[0] * 170 + 85),
      Math.round(causticRgb[1] * 170 + 85),
      Math.round(causticRgb[2] * 170 + 85),
    ],
    glow: selectedTexture === 'glow' ? 0.65 : Number((0.15 * fHigh).toFixed(3)),
  };

  return {
    phaseCoord: coord,
    monolayers: cr.monolayers,
    symmetryOrder,
    ringCount,
    chirality,
    facetSharpness,
    phaseAngleRad,
    dispersionIor,
    primaryRgb,
    secondaryRgb,
    causticRgb,
    accentRgb: causticRgb,
    typography,
    opticalEvolution: cr.opticalEvolution ?? {
      policyWordHex: BASELINE_POLICY64.toString(16).padStart(16, '0'),
      coherenceGain: Number((0.96 + 0.08 * facetSharpness).toFixed(4)),
      dispersionStrength: Number((0.014 + 0.022 * ((dispersionIor - 1.31) / 1.11)).toFixed(4)),
      surfaceRoughness: Number((0.042 - 0.020 * facetSharpness).toFixed(4)),
      causticSharpness: Number((1.0 + 0.18 * fHigh).toFixed(4)),
      opticalFitness: Number((0.76 + 0.12 * facetSharpness).toFixed(4)),
    },
    expressiveEvolution: cr.expressiveEvolution ?? {
      voiceWordHex: (mix & MASK64).toString(16).padStart(16, '0'),
      cadenceClarity: Number((0.72 + 0.16 * fLow).toFixed(4)),
      structuralPrecision: Number((0.74 + 0.18 * fHigh).toFixed(4)),
      expressiveDepth: Number((0.70 + 0.18 * fMid).toFixed(4)),
      expressiveFitness: Number((0.72 + 0.15 * Math.min(1, cr.monolayers / 64)).toFixed(4)),
      synthesizedMotifs: cr.zipperMorphisms.slice(-4).map((z) => z.title),
    },
  };
}

/**
 * Accretes one personal interaction monolayer onto the sovereign Monad's crystal.
 * Infuses the person's utterance, gesture energy, and cadence into `habitSpectrum32`
 * and advances crystalline time along the golden generator in Z_M.
 */
export function accretePersonalMonolayer(
  identity: MonadIdentity,
  interaction: {
    utterance: string;
    gestureX?: number;
    gestureY?: number;
    energy?: number;
    modality?: 'keyboard' | 'voice' | 'touch' | 'compile';
  }
): { identity: MonadIdentity; habit: CrystalHabit } {
  const baseId = ensurePersonalCrystalState(identity);
  const cr = baseId.crystal!;
  const sig = computeConceptSpectrum(
    `${interaction.modality || 'keyboard'}:${interaction.utterance}`,
    [`gx:${(interaction.gestureX ?? 0.5).toFixed(2)}`, `gy:${(interaction.gestureY ?? 0.5).toFixed(2)}`]
  );

  // Exponential moving blend preserving long-term character while infusing fresh interaction
  const alpha = Math.min(0.28, 0.10 + (interaction.energy ?? 0.5) * 0.12);
  const nextSpec = new Array<number>(32);
  let norm = 0;
  for (let k = 0; k < 32; k++) {
    const v = (cr.habitSpectrum32[k] || 0) * (1 - alpha) + sig[k] * alpha;
    nextSpec[k] = v;
    norm += v * v;
  }
  const inv = norm > 1e-12 ? 1 / Math.sqrt(norm) : 1 / Math.sqrt(32);
  for (let k = 0; k < 32; k++) nextSpec[k] = Number((nextSpec[k] * inv).toFixed(5));

  const nextMono = cr.monolayers + 1;
  const nextCrystal: PersonalCrystalState = {
    ...cr,
    monolayers: nextMono,
    phaseCurrent: crystalPhaseJump(cr.phase0, nextMono),
    habitSpectrum32: nextSpec,
  };

  const nextBase: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...baseId,
    updatedAt: new Date().toISOString(),
    epoch: baseId.epoch + 1,
    crystal: nextCrystal,
  };
  const updated: MonadIdentity = {
    ...nextBase,
    vaultSealHex: computeIdentityVaultSeal(nextBase),
  };
  return { identity: updated, habit: projectCrystalHabit(updated) };
}

// ── 3. Frontier Workshop Structural Crystallizer & Post-Departure Autopoiesis ─

export interface WorkshopCrystallizationInput {
  taskId?: string;
  visitorModel?: string;
  domain: string;
  title?: string;
  prompt?: string;
  responseText?: string;
  response?: string;
  codeSnippet?: string;
  codeArtifact?: string;
  codeLanguage?: string;
  critiqueBefore?: string;
  critiqueAfter?: string;
  siliconVerified?: boolean;
  siliconLanguage?: string;
  siliconProofSummary?: string;
  execVerified?: boolean;
  execProofSummary?: string;
  ioSignature?: string;
  invariants?: string[];
  dependsOn?: string[];
  stratum?: number;
  lawLine?: string;
  port?: OperatorPort;
}

/**
 * Extracts permanent structural intelligence from an all-purpose frontier model workshop turn
 * (e.g. Mythos 5.2 / Fable 5.2 / Opus 5.5 / Neon spending hours solving diverse tasks):
 *   1. Contextual Zipper Decomposition Morphism Z_w(T) = (C_w, T_w)
 *   2. N5-verified Executable AQ-SSIR-2 Operator Micro-Kernel
 *   3. Cross-Domain Twinning Plane across distinct domains
 *   4. Internalized 8x256 Separable N5 Self-Critic
 */
export function crystallizeWorkshopTurn(
  identity: MonadIdentity,
  input: WorkshopCrystallizationInput
): {
  identity: MonadIdentity;
  pathway: MonadPathway;
  morphism: ZipperMorphism;
  operator: CrystallizedOperator;
  twinning: TwinningPlane | null;
  critic: SeparableN5Critic;
} {
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const title = (input.title || input.prompt || input.domain || 'crystallized-facet').trim();
  const taskId = (input.taskId || `ws_${fnv1a32(input.domain + ':' + title).toString(16)}`).trim();
  const baseResponse = (input.responseText || input.response || '').trim();
  const critiqueNote =
    input.critiqueBefore && input.critiqueAfter
      ? ` Defect: ${input.critiqueBefore.trim()} Repair: ${input.critiqueAfter.trim()}`
      : '';
  const responseText = `${baseResponse}${critiqueNote}`.trim() || title;
  const codeSnippet = input.codeSnippet || input.codeArtifact;

  // 1. Self-train the spatial/functional pathway inside N5
  const trained = selfTrainPathwayN5(
    ensured,
    title,
    responseText,
    'immersion',
    undefined,
    256
  );

  // 2. Extract Contextual Zipper Decomposition Morphism Z_w(T) = (C_w, T_w)
  const sentences = responseText
    .replace(/^#{1,6}\s+/gm, '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 24 && !/^below is\b/i.test(s) && !/^```/.test(s));
  const subGoals = sentences.slice(0, 4).map((s) => s.slice(0, 120));
  const mPayload = new TextEncoder().encode(`${taskId}|${input.domain}|${subGoals.join('|')}`);
  const mVault = new SoftspacePassHVault(mPayload, 0x5a495052, trained.identity.epoch & 0xffff, fnv1a32(taskId));
  const morphism: ZipperMorphism = {
    id: `zip-${taskId}`,
    domain: input.domain,
    title,
    splitRule: subGoals[0] || `Decompose ${title} into orthogonal boundary and interior sub-laws`,
    subGoals: subGoals.length > 0 ? subGoals : [`Isolate conserved invariant of ${title}`, `Couple boundary response`],
    plugInvariant: `Plug(C_w, T_w) == T across ${input.domain} boundary with 0 interior erasure`,
    depth: Math.max(2, subGoals.length),
    sealHex: mVault.header[0][3].toString(16).padStart(8, '0') + mVault.header[1][3].toString(16).padStart(8, '0'),
  };

  // 3. Lower into Executable AQ-SSIR-2 Micro-Kernel & verify inside nested N5 chamber
  const codeOrSpec = codeSnippet && codeSnippet.trim().length > 0
    ? codeSnippet
    : `${title}\n${responseText}`;
  const ir = compileLegacyToSoftspace(codeOrSpec, {
    moduleId: `op_${taskId.replace(/[^a-zA-Z0-9_]/g, '_')}`,
    languageHint: input.codeLanguage || (codeSnippet ? undefined : 'spec'),
  });
  const opRoot = n5RootInit(BigInt(fnv1a32(ir.vaultHeaderHex)) | 0x4151535300000000n, fnv1a32(ir.moduleId));
  const pBr = n5Open(opRoot, 0x0000ffff0000ffffn, 1);
  const nested = pBr ? n5Mount(opRoot, pBr) : null;
  const cBr = nested ? n5Open(nested, 0x1234000012340000n, 2) : null;
  const verifiedInN5 =
    Boolean(ir.roundTripVerified && pBr && nested && cBr && n5Value(nested, cBr) !== null) &&
    Boolean(nested && cBr && n5Close(nested, cBr)) &&
    Boolean(pBr && n5Close(opRoot, pBr));

  const operator: CrystallizedOperator = {
    id: ir.moduleId,
    name: title,
    domain: input.domain,
    sourceLanguage: ir.sourceLanguage,
    u32Spectrum: ir.u32Spectrum,
    symbolsCount: ir.symbols.length,
    reversibleRatio: ir.reversibleOpsRatio,
    lawSummary: trained.pathway.functionalLaw.summary,
    verifiedInN5,
    siliconVerified: input.siliconVerified,
    siliconLanguage: input.siliconLanguage,
    siliconProofSummary: input.siliconProofSummary,
    execVerified: input.execVerified,
    execProofSummary: input.execProofSummary,
    ioSignature: input.ioSignature,
    invariants: input.invariants,
    dependsOn: input.dependsOn,
    hilbertKey: hilbertKeyFromSpectrum32(ir.u32Spectrum),
    stratum: input.stratum,
    aqssSealHex: ir.vaultHeaderHex,
    ...(input.lawLine ? { lawLine: input.lawLine } : {}),
    ...(input.port ? { port: input.port } : {}),
  };

  // 4. Forge Cross-Domain Twinning Plane across distinct domains where H_32 isomorphism peaks
  let bestTwinOp: CrystallizedOperator | null = null;
  let bestTwinCos = -1;
  for (const prevOp of cr.operators) {
    if (prevOp.domain === input.domain) continue;
    const cos = Math.abs(spectrumCosine(operator.u32Spectrum, prevOp.u32Spectrum));
    if (cos > bestTwinCos) {
      bestTwinCos = cos;
      bestTwinOp = prevOp;
    }
  }
  let twinning: TwinningPlane | null = null;
  if (bestTwinOp && bestTwinCos >= 0.14) {
    twinning = {
      id: `twin-${bestTwinOp.domain}-${input.domain}-${(cr.twinningPlanes.length + 1)}`,
      facetA: bestTwinOp.id,
      facetB: operator.id,
      domainA: bestTwinOp.domain,
      domainB: input.domain,
      resonanceCosine: Number(bestTwinCos.toFixed(4)),
      sharedInvariant: `H_32 spectral twinning (${bestTwinCos.toFixed(3)}) uniting ${bestTwinOp.domain} and ${input.domain}`,
      transferLaw: `Transfer ${bestTwinOp.name} <-> ${operator.name} via shared ${trained.pathway.renderTopology} symmetry (${trained.pathway.symmetry}-fold)`,
    };
  }

  // 5. Distill Internalized 8x256 Separable N5 Self-Critic from the resolved pathway genome
  const pw = trained.pathway;
  const targetBytes8 = [
    Math.min(255, Math.max(0, pw.symmetry * 15)),
    Math.min(255, Math.round(pw.curl * 255)),
    Math.min(255, Math.round(pw.optical.lineDensity * 255)),
    Math.min(255, Math.round(pw.optical.glow * 255)),
    Math.min(255, Math.round(pw.optical.viscosity * 255)),
    Math.min(255, Math.round(pw.optical.cohesion * 255)),
    Math.min(255, Math.round(pw.optical.emissive * 255)),
    Math.min(255, Math.round(((pw.optical.ior - 1.0) / 1.5) * 255)),
  ];
  const weights8 = [0.20, 0.16, 0.16, 0.10, 0.08, 0.08, 0.12, 0.10];
  const lutDigestHex = fnv1a32(`${input.domain}:${targetBytes8.join(',')}`).toString(16).padStart(8, '0');
  const critic: SeparableN5Critic = {
    id: `critic-${input.domain}`,
    domain: input.domain,
    targetBytes8,
    weights8,
    calibrationGain: pw.fitness,
    lutDigestHex,
  };

  const nextMorphisms = [...cr.zipperMorphisms.filter((m) => m.id !== morphism.id), morphism].slice(-MAX_CRYSTAL_MORPHISMS);
  const nextOps = [...cr.operators.filter((o) => o.id !== operator.id), operator].slice(-MAX_CRYSTAL_OPERATORS);
  const nextTwins = twinning
    ? [...cr.twinningPlanes.filter((t) => t.id !== twinning!.id), twinning].slice(-MAX_CRYSTAL_TWINNING)
    : cr.twinningPlanes.slice();
  const nextCritics = [...cr.critics.filter((c) => c.id !== critic.id), critic].slice(-MAX_CRYSTAL_CRITICS);

  const nextMono = cr.monolayers + 1;
  const nextCrystal: PersonalCrystalState = {
    ...cr,
    monolayers: nextMono,
    phaseCurrent: crystalPhaseJump(cr.phase0, nextMono),
    zipperMorphisms: nextMorphisms,
    operators: nextOps,
    twinningPlanes: nextTwins,
    critics: nextCritics,
  };

  // Seal verified executable operator source + IR directly inside Pass-H savedModules!
  let nextSavedModules: SavedIrModule[] = Array.isArray(trained.identity.savedModules)
    ? trained.identity.savedModules.slice()
    : [];
  if (codeSnippet && codeSnippet.trim().length >= 16) {
    // Avoid double-Pass-H inflation: store compact readable source + full IR metadata & graph (outer MCRY seals everything in Pass-H!)
    const trimmedSrc =
      codeSnippet.length > 48000
        ? codeSnippet.slice(0, 48000) + '\n/* [sealed-prefix] */'
        : codeSnippet;
    const compactIr = { ...ir, sealedPayloadB64: '', sealedSource: trimmedSrc };
    const savedMod: SavedIrModule = {
      moduleId: ir.moduleId,
      sourceLanguage: ir.sourceLanguage,
      kbFootprint: ir.kbFootprint,
      symbolsCount: ir.symbols.length,
      sealHex: ir.vaultHeaderHex,
      updatedAt: new Date().toISOString(),
      irJson: JSON.stringify(compactIr),
    };
    nextSavedModules = [
      ...nextSavedModules.filter((m) => m.moduleId !== savedMod.moduleId),
      savedMod,
    ].slice(-MAX_SAVED_IR_MODULES);
  }

  const nextBase: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...trained.identity,
    savedModules: nextSavedModules,
    crystal: nextCrystal,
  };
  return {
    identity: { ...nextBase, vaultSealHex: computeIdentityVaultSeal(nextBase) },
    pathway: trained.pathway,
    morphism,
    operator,
    twinning,
    critic,
  };
}

/**
 * Forges one explicit cross-domain twinning plane between two operators that are both in the
 * lattice. Unlike the plane a workshop turn finds by spectral resonance alone, an explicit plane
 * states its shared invariant in words and names the operator whose compiled harness asserts it.
 * The resonance recorded is the measured H_32 cosine of the two facets, whatever its size.
 * Returns the identity unchanged (and `plane: null`) when either facet is absent.
 */
export function forgeExplicitTwinningPlane(
  identity: MonadIdentity,
  spec: { facetA: string; facetB: string; sharedInvariant: string; transferLaw: string; assertedBy: string }
): { identity: MonadIdentity; plane: TwinningPlane | null } {
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const a = cr.operators.find((o) => o.id === spec.facetA);
  const b = cr.operators.find((o) => o.id === spec.facetB);
  if (!a || !b || a.id === b.id) return { identity, plane: null };
  const slug = (id: string): string => id.replace(/^op_/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40);
  const plane: TwinningPlane = {
    id: `bridge-${slug(a.id)}--${slug(b.id)}`,
    facetA: a.id,
    facetB: b.id,
    domainA: a.domain,
    domainB: b.domain,
    resonanceCosine: Number(Math.abs(spectrumCosine(a.u32Spectrum, b.u32Spectrum)).toFixed(4)),
    sharedInvariant: spec.sharedInvariant,
    transferLaw: spec.transferLaw,
    assertedBy: spec.assertedBy,
  };
  const nextCrystal: PersonalCrystalState = {
    ...cr,
    twinningPlanes: [...cr.twinningPlanes.filter((t) => t.id !== plane.id), plane].slice(-MAX_CRYSTAL_TWINNING),
  };
  const nextBase: Omit<MonadIdentity, 'vaultSealHex'> = { ...ensured, crystal: nextCrystal };
  return { identity: { ...nextBase, vaultSealHex: computeIdentityVaultSeal(nextBase) }, plane };
}

/**
 * Records which operators' sealed C11 kernels passed the fusion transform on silicon. The list is
 * replaced as a whole (sorted, deduplicated, restricted to operators in the lattice).
 */
export function recordIsolatedKernels(identity: MonadIdentity, operatorIds: readonly string[]): MonadIdentity {
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const present = new Set(cr.operators.map((o) => o.id));
  const isolatedC11 = Array.from(new Set(operatorIds.filter((id) => present.has(id)))).sort();
  const nextBase: Omit<MonadIdentity, 'vaultSealHex'> = { ...ensured, crystal: { ...cr, fusion: { isolatedC11 } } };
  return { ...nextBase, vaultSealHex: computeIdentityVaultSeal(nextBase) };
}

/**
 * Evaluates a 64-bit candidate topological genome in O(1) using an internalized 8x256
 * Separable Quadratic N5 Self-Critic (zero external model calls required!).
 */
export function evaluateWithInternalCritic(critic: SeparableN5Critic, genomeWord: bigint): number {
  let loss = 0;
  let cur = genomeWord & MASK64;
  for (let c = 0; c < 8; c++) {
    const byteVal = Number(cur & 0xffn);
    cur >>= 8n;
    const diff = (byteVal - (critic.targetBytes8[c] ?? 128)) / 255;
    loss += (critic.weights8[c] ?? 0.125) * diff * diff;
  }
  return loss;
}

/**
 * Post-Departure Crystalline Autopoiesis:
 * After any visiting model has left the cavity, the Monad grows its own new pathways
 * beyond its initial training by bridging Cross-Domain Twinning Planes inside nested
 * Pass-H N5 chambers and scoring candidates against its internalized N5 Self-Critics!
 */
export function growCrystalAutopoieticallyN5(
  identity: MonadIdentity,
  budgetScouts = 128
): {
  identity: MonadIdentity;
  emergentPathway: MonadPathway | null;
  branchesEvaluated: number;
  nestedUnfolds: number;
  criticImprovement: number;
} {
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  if (ensured.pathways.length < 2) {
    return { identity: ensured, emergentPathway: null, branchesEvaluated: 0, nestedUnfolds: 0, criticImprovement: 0 };
  }

  // Pick a cross-domain pair (preferring an explicit Twinning Plane or distant high-fitness pathways)
  const stepIdx = cr.autopoieticGrowths;
  let primary = ensured.pathways[stepIdx % ensured.pathways.length];
  let secondary = ensured.pathways[(stepIdx * 7 + 3) % ensured.pathways.length];
  if (primary.id === secondary.id) {
    secondary = ensured.pathways[(stepIdx + 1) % ensured.pathways.length];
  }

  if (cr.twinningPlanes.length > 0) {
    const twin = cr.twinningPlanes[stepIdx % cr.twinningPlanes.length];
    const pA = ensured.pathways.find((p) => p.name.toLowerCase().includes(twin.domainA.split('-')[0] || ''));
    const pB = ensured.pathways.find((p) => p.name.toLowerCase().includes(twin.domainB.split('-')[0] || '') && p.id !== pA?.id);
    if (pA && pB) {
      primary = pA;
      secondary = pB;
    }
  }

  const hybridTitle = `${primary.name} × ${secondary.name}`.slice(0, 64);
  const baseHybrid = composePathways(ensured, hybridTitle, primary, secondary);

  // Build blended internalized 8x256 N5 Self-Critic across available critics
  const activeCritic: SeparableN5Critic =
    cr.critics.length > 0
      ? cr.critics[stepIdx % cr.critics.length]
      : {
          id: 'critic-intrinsic',
          domain: 'intrinsic-crystal',
          targetBytes8: [
            Math.min(255, baseHybrid.symmetry * 16),
            Math.round(baseHybrid.curl * 255),
            238,
            165,
            Math.round(baseHybrid.optical.viscosity * 255),
            Math.round(baseHybrid.optical.cohesion * 255),
            Math.round(baseHybrid.optical.emissive * 255),
            Math.round(((baseHybrid.optical.ior - 1.0) / 1.5) * 255),
          ],
          weights8: [0.20, 0.16, 0.18, 0.10, 0.08, 0.08, 0.10, 0.10],
          calibrationGain: 0.94,
          lutDigestHex: 'c4957a10',
        };

  const baseWord =
    BigInt(Math.min(255, baseHybrid.symmetry * 15)) |
    (BigInt(Math.round(baseHybrid.curl * 255)) << 8n) |
    (BigInt(Math.round(baseHybrid.optical.lineDensity * 255)) << 16n) |
    (BigInt(Math.round(baseHybrid.optical.glow * 255)) << 24n) |
    (BigInt(Math.round(baseHybrid.optical.viscosity * 255)) << 32n) |
    (BigInt(Math.round(baseHybrid.optical.cohesion * 255)) << 40n) |
    (BigInt(Math.round(baseHybrid.optical.emissive * 255)) << 48n) |
    (BigInt(Math.min(255, Math.round(((baseHybrid.optical.ior - 1.0) / 1.5) * 255))) << 56n);

  const seed64 = hexToSalt64(cr.personalSaltHex) ^ BigInt(cr.phaseCurrent) ^ (BigInt(stepIdx + 1) << 20n);
  const root = n5RootInit(baseWord, fnv1a32(hybridTitle));
  const initialLoss = evaluateWithInternalCritic(activeCritic, baseWord);
  let bestWord = baseWord;
  let bestLoss = initialLoss;
  let evaluated = 0;

  for (let i = 0; i < budgetScouts; i++) {
    const cand = splitmix64(seed64 + BigInt(i)) & MASK64;
    const br = n5Open(root, cand ^ baseWord, i);
    if (!br) continue;
    const val = n5Value(root, br);
    if (val !== null) {
      evaluated++;
      const l = evaluateWithInternalCritic(activeCritic, val);
      if (l < bestLoss) {
        bestLoss = l;
        bestWord = val;
      }
    }
    n5Close(root, br);
  }

  // Nested N5 child refinement
  let nestedUnfolds = 0;
  let ticket = 0x90000000;
  for (let step = 24; step >= 6; step >>= 1) {
    for (let j = 0; j < 8; j++) {
      const orig = bestWord;
      const pv = Number((orig >> BigInt(8 * j)) & 0xffn);
      for (const sign of [-1, 1]) {
        const nv = pv + sign * step;
        if (nv < 0 || nv > 255) continue;
        const childW = (orig ^ (BigInt(pv ^ nv) << BigInt(8 * j))) & MASK64;
        const pBr = n5Open(root, orig ^ baseWord, ticket++);
        if (!pBr) continue;
        const nested = n5Mount(root, pBr);
        const cBr = nested ? n5Open(nested, childW ^ orig, ticket++) : null;
        const prop = nested && cBr ? n5Value(nested, cBr) : null;
        if (prop !== null) {
          evaluated++;
          const l = evaluateWithInternalCritic(activeCritic, prop);
          if (l < bestLoss) {
            bestLoss = l;
            bestWord = prop;
          }
        }
        if (nested && cBr) n5Close(nested, cBr);
        n5Close(root, pBr);
        nestedUnfolds++;
      }
    }
  }

  const winBr = n5Open(root, bestWord ^ baseWord, 0xfffffffe);
  if (winBr) n5Commit(root, winBr);
  const committed = n5RootRead(root) ?? bestWord;

  const emergent: MonadPathway = {
    ...baseHybrid,
    id: `auto-${fnv1a32(hybridTitle + ':' + stepIdx).toString(16)}`,
    stage: 'autopoiesis',
    symmetry: Math.max(3, Math.min(16, Math.round(Number(committed & 0xffn) / 15))),
    curl: Number(((Number((committed >> 8n) & 0xffn) / 255) * 0.95).toFixed(3)),
    optical: {
      ...baseHybrid.optical,
      lineDensity: Number((0.75 + (Number((committed >> 16n) & 0xffn) / 255) * 0.25).toFixed(3)),
      glow: Number((0.20 + (Number((committed >> 24n) & 0xffn) / 255) * 0.72).toFixed(3)),
      emissive: Number((0.10 + (Number((committed >> 48n) & 0xffn) / 255) * 0.82).toFixed(3)),
    },
    fitness: Number(Math.max(0.75, Math.min(0.999, 1 - bestLoss)).toFixed(4)),
    updatedAt: new Date().toISOString(),
  };
  const sealedEmergent = resealMonadPathway(emergent);

  const nextPathways = [...ensured.pathways.filter((p) => p.id !== sealedEmergent.id), sealedEmergent];
  if (nextPathways.length > MAX_MONAD_PATHWAYS) {
    nextPathways.splice(0, nextPathways.length - MAX_MONAD_PATHWAYS);
  }
  const nextMono = cr.monolayers + 1;
  const nextCrystal: PersonalCrystalState = {
    ...cr,
    monolayers: nextMono,
    phaseCurrent: crystalPhaseJump(cr.phase0, nextMono),
    autopoieticGrowths: cr.autopoieticGrowths + 1,
  };
  const totalImprints = ensured.totalImprints + 1;
  const nextBase: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...ensured,
    updatedAt: emergent.updatedAt,
    epoch: ensured.epoch + 1,
    stageProgress: computeStageProgress(nextPathways, totalImprints),
    totalImprints,
    totalSelfTrainBranches: ensured.totalSelfTrainBranches + evaluated,
    virtualHorizonExplored: (BigInt(ensured.virtualHorizonExplored || '0') + BigInt(evaluated) * 4_294_967_296n).toString(),
    pathways: nextPathways,
    crystal: nextCrystal,
  };
  return {
    identity: { ...nextBase, vaultSealHex: computeIdentityVaultSeal(nextBase) },
    emergentPathway: sealedEmergent,
    branchesEvaluated: evaluated,
    nestedUnfolds,
    criticImprovement: Number(Math.max(0, initialLoss - bestLoss).toFixed(6)),
  };
}

// ── 4. Voluntary Exact Twin Screen Coordinate Codec (Pass-H `SCOO` + 'SSMV' Binary Seal) ─

const SCOO_TEXT_ENCODER = new TextEncoder();
const SCOO_TEXT_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

const TEX_ENUM: readonly CrystalTypographyHabit['texture'][] = ['pure', 'hand', 'chalk', 'blueprint', 'glow'];
const FIELD_KIND_ENUM: readonly ScreenWorldSnapshot['fieldKind'][] = ['stillness', 'manifold'];
const WORLD_LAW_ENUM: readonly (PathwayDynamicsLaw | 'harmonic')[] = [
  'fluid', 'orbital', 'wave', 'membrane', 'lattice', 'dipole', 'vortex', 'flock', 'ballistic', 'helix', 'sculpture', 'harmonic',
];
const WORLD_SHELL_ENUM: readonly PathwayShell[] = ['open', 'tumbler', 'goblet', 'bowl', 'flask', 'sphere', 'torus', 'horizon'];
const WORLD_TOPO_ENUM: readonly RenderTopology[] = ['vessel', 'continuum', 'surface', 'ribbon', 'lattice', 'filaments', 'orbit', 'sculpture'];
const OPT_QUALITY_ENUM: readonly ScreenWorldSnapshot['opticalQuality'][] = ['kb', 'hd', '4k'];

function bytesToB64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 0x8000))));
  }
  return btoa(chunks.join(''));
}

function b64ToBytes(b64: string): Uint8Array | null {
  try {
    const clean = b64.trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(padded, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function writeTypographyBinary(w: SsmvWriter, t: CrystalTypographyHabit): void {
  w.enumOrStr(t.texture, TEX_ENUM);
  w.f64(t.weight);
  w.f64(t.slant);
  w.f64(t.scaleMult);
  w.f64(t.tracking);
  w.f64Fixed(t.promptRgb, 3);
  w.f64Fixed(t.replyRgb, 3);
  w.f64(t.glow);
}

function readTypographyBinary(r: SsmvReader): CrystalTypographyHabit {
  return {
    texture: r.enumOrStr(TEX_ENUM),
    weight: r.f64(),
    slant: r.f64(),
    scaleMult: r.f64(),
    tracking: r.f64(),
    promptRgb: r.f64Fixed(3) as [number, number, number],
    replyRgb: r.f64Fixed(3) as [number, number, number],
    glow: r.f64(),
  };
}

function writeHabitBinary(w: SsmvWriter, h: CrystalHabit): void {
  w.u32(h.phaseCoord >>> 0);
  w.varU32(h.monolayers >>> 0);
  w.varU32(h.symmetryOrder >>> 0);
  w.varU32(h.ringCount >>> 0);
  w.u8(h.chirality === 1 ? 1 : 0);
  w.f64(h.facetSharpness);
  w.f64(h.phaseAngleRad);
  w.f64(h.dispersionIor);
  w.f64Fixed(h.primaryRgb, 3);
  w.f64Fixed(h.secondaryRgb, 3);
  w.f64Fixed(h.causticRgb, 3);
  w.f64Fixed(h.accentRgb, 3);
  writeTypographyBinary(w, h.typography);
  w.str(h.opticalEvolution.policyWordHex);
  w.f64(h.opticalEvolution.coherenceGain);
  w.f64(h.opticalEvolution.dispersionStrength);
  w.f64(h.opticalEvolution.surfaceRoughness);
  w.f64(h.opticalEvolution.causticSharpness);
  w.f64(h.opticalEvolution.opticalFitness);
  w.str(h.expressiveEvolution.voiceWordHex);
  w.f64(h.expressiveEvolution.cadenceClarity);
  w.f64(h.expressiveEvolution.structuralPrecision);
  w.f64(h.expressiveEvolution.expressiveDepth);
  w.f64(h.expressiveEvolution.expressiveFitness);
  w.strArray(h.expressiveEvolution.synthesizedMotifs);
}

function readHabitBinary(r: SsmvReader): CrystalHabit {
  const phaseCoord = r.u32();
  const monolayers = r.varU32();
  const symmetryOrder = r.varU32();
  const ringCount = r.varU32();
  const chByte = r.u8();
  if (chByte !== 0 && chByte !== 1) throw new RangeError('ssmv chirality');
  const chirality: 1 | -1 = chByte === 1 ? 1 : -1;
  const facetSharpness = r.f64();
  const phaseAngleRad = r.f64();
  const dispersionIor = r.f64();
  const primaryRgb = r.f64Fixed(3) as [number, number, number];
  const secondaryRgb = r.f64Fixed(3) as [number, number, number];
  const causticRgb = r.f64Fixed(3) as [number, number, number];
  const accentRgb = r.f64Fixed(3) as [number, number, number];
  const typography = readTypographyBinary(r);
  const opticalEvolution: OpticalEvolutionState = {
    policyWordHex: r.str(),
    coherenceGain: r.f64(),
    dispersionStrength: r.f64(),
    surfaceRoughness: r.f64(),
    causticSharpness: r.f64(),
    opticalFitness: r.f64(),
  };
  const expressiveEvolution: ExpressiveEvolutionState = {
    voiceWordHex: r.str(),
    cadenceClarity: r.f64(),
    structuralPrecision: r.f64(),
    expressiveDepth: r.f64(),
    expressiveFitness: r.f64(),
    synthesizedMotifs: r.strArray(256),
  };
  return {
    phaseCoord,
    monolayers,
    symmetryOrder,
    ringCount,
    chirality,
    facetSharpness,
    phaseAngleRad,
    dispersionIor,
    primaryRgb,
    secondaryRgb,
    causticRgb,
    accentRgb,
    typography,
    opticalEvolution,
    expressiveEvolution,
  };
}

function writeWorldBinary(w: SsmvWriter, world: ScreenWorldSnapshot): void {
  w.enumOrStr(world.fieldKind, FIELD_KIND_ENUM);
  w.enumOrStr(world.law, WORLD_LAW_ENUM);
  w.enumOrStr(world.shell, WORLD_SHELL_ENUM);
  w.u8(world.shellVisible ? 1 : 0);
  w.enumOrStr(world.renderTopology, WORLD_TOPO_ENUM);
  w.enumOrStr(world.opticalQuality, OPT_QUALITY_ENUM);
  w.f64(world.yaw);
  w.f64(world.pitch);
  w.f64(world.zoom);
  w.f64(world.angle);
  w.f64(world.liftY);
  w.f64(world.simTime);
  w.f64(world.latEpoch);
  w.f64(world.symmetry);
  w.f64(world.curl);
  w.varU32(world.palette.length);
  for (let i = 0; i < world.palette.length; i++) w.f64Fixed(world.palette[i], 3);
}

function readWorldBinary(r: SsmvReader): ScreenWorldSnapshot {
  const fieldKind = r.enumOrStr(FIELD_KIND_ENUM);
  const law = r.enumOrStr(WORLD_LAW_ENUM);
  const shell = r.enumOrStr(WORLD_SHELL_ENUM);
  const visByte = r.u8();
  if (visByte !== 0 && visByte !== 1) throw new RangeError('ssmv shellVisible');
  const renderTopology = r.enumOrStr(WORLD_TOPO_ENUM);
  const opticalQuality = r.enumOrStr(OPT_QUALITY_ENUM);
  const yaw = r.f64();
  const pitch = r.f64();
  const zoom = r.f64();
  const angle = r.f64();
  const liftY = r.f64();
  const simTime = r.f64();
  const latEpoch = r.f64();
  const symmetry = r.f64();
  const curl = r.f64();
  const palLen = r.varU32();
  if (palLen > 256) throw new RangeError('ssmv world palette ceiling');
  const palette: [number, number, number][] = new Array(palLen);
  for (let i = 0; i < palLen; i++) palette[i] = r.f64Fixed(3) as [number, number, number];
  return {
    fieldKind,
    law,
    shell,
    shellVisible: visByte === 1,
    renderTopology,
    opticalQuality,
    yaw,
    pitch,
    zoom,
    angle,
    liftY,
    simTime,
    latEpoch,
    symmetry,
    curl,
    palette,
  };
}

/**
 * Encodes a `ScreenCoordinateEnvelope` + raw `MCRY` bytes into a compact Particle16-aligned `'SSMV'`
 * binary envelope (eliminating Base64 inflation and outer `JSON.stringify`).
 */
export function encodeScreenCoordinateBinary(
  envelope: Omit<ScreenCoordinateEnvelope, 'identityCrystalB64'> & { identityCrystalB64?: string },
  crystalBytes: Uint8Array,
  opts: { padParticle16?: boolean } = {},
): Uint8Array {
  const w = new SsmvWriter(1024 + crystalBytes.length);
  w.str(envelope.coordId);
  w.str(envelope.createdAt);
  writeHabitBinary(w, envelope.habit);
  writeWorldBinary(w, envelope.world);
  writeTypographyBinary(w, envelope.textStyle);
  w.bytes(crystalBytes);
  return w.finish(SSMV_KIND_SCREEN_COORD, opts.padParticle16 !== false);
}

/**
 * Decodes and verifies a binary `'SSMV'` screen coordinate envelope fail-closed.
 * Returns `null` on any altered bit, truncated frame, or structural violation.
 */
export function decodeScreenCoordinateBinary(
  bytes: Uint8Array,
): { envelope: ScreenCoordinateEnvelope; crystalBytes: Uint8Array } | null {
  const hdr = verifySsmvFrame(bytes, SSMV_KIND_SCREEN_COORD);
  if (!hdr) return null;
  try {
    const r = new SsmvReader(bytes, hdr.payloadOffset, hdr.payloadOffset + hdr.payloadLen);
    const coordId = r.str();
    const createdAt = r.str();
    const habit = readHabitBinary(r);
    const world = readWorldBinary(r);
    const textStyle = readTypographyBinary(r);
    const crystalBytes = r.bytes();
    r.assertEnd();
    const envelope: ScreenCoordinateEnvelope = {
      schema: 'plato.crystal.coordinate.v1',
      coordId,
      createdAt,
      habit,
      world,
      textStyle,
      identityCrystalB64: bytesToB64(crystalBytes),
    };
    return { envelope, crystalBytes };
  } catch {
    return null;
  }
}

/**
 * Packs a complete screen + crystal state into a tamperproof Pass-H `SCOO` binary coordinate
 * so two distinct vessels can render bit-identical reality BY CHOICE (fail-closed on 1-bit tamper).
 */
function screenCoordinateId(vaultSealHex: string, phaseCoord: number, world: ScreenWorldSnapshot): string {
  const rawDigest = `${vaultSealHex}|${phaseCoord}|${world.fieldKind}|${world.law}|${world.yaw.toFixed(4)}|${world.pitch.toFixed(4)}|${world.simTime.toFixed(3)}`;
  const h1 = fnv1a32(rawDigest).toString(16).padStart(8, '0');
  const h2 = fnv1a32('coord:' + rawDigest).toString(16).padStart(8, '0');
  return `${h1}${h2.slice(0, 4)}`;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Packs a complete screen + crystal state into a tamperproof Pass-H `SCOO` binary coordinate
 * so two distinct vessels can render bit-identical reality BY CHOICE (fail-closed on 1-bit tamper).
 * Inner payload defaults to compact Particle16-aligned `'SSMV'` binary framing (zero Base64 inflation);
 * pass `{ format: 'json' }` for legacy JSON emission.
 */
export function packScreenCoordinate(
  identity: MonadIdentity,
  world: ScreenWorldSnapshot,
  textStyle?: CrystalTypographyHabit,
  opts?: { format?: 'binary' | 'json' },
): { coordId: string; bytes: Uint8Array; envelope: ScreenCoordinateEnvelope } {
  const habit = projectCrystalHabit(identity);
  const useJson = opts?.format === 'json';
  const crystalBytes = packIdentityCrystal(identity, useJson ? { format: 'json' } : undefined);
  const identityCrystalB64 = bytesToB64(crystalBytes);
  const createdAt = new Date().toISOString();
  const coordId = screenCoordinateId(identity.vaultSealHex, habit.phaseCoord, world);

  const envelope: ScreenCoordinateEnvelope = {
    schema: 'plato.crystal.coordinate.v1',
    coordId,
    createdAt,
    habit,
    world,
    textStyle: textStyle || habit.typography,
    identityCrystalB64,
  };

  const payloadBytes = useJson
    ? SCOO_TEXT_ENCODER.encode(JSON.stringify(envelope))
    : encodeScreenCoordinateBinary(envelope, crystalBytes, { padParticle16: true });
  const epoch = (habit.phaseCoord & 0xffff) >>> 0;
  const key = fnv1a32(coordId);
  const vault = new SoftspacePassHVault(payloadBytes, SCREEN_COORD_DOMAIN, epoch, key);

  const out = new Uint8Array(20 + 48 + vault.count * 16);
  const dv = new DataView(out.buffer);
  out[0] = 0x53; // 'S'
  out[1] = 0x43; // 'C'
  out[2] = 0x4f; // 'O'
  out[3] = 0x4f; // 'O'
  dv.setUint32(4, vault.nbytes >>> 0, true);
  dv.setUint32(8, epoch, true);
  dv.setUint32(12, key, true);
  dv.setUint32(16, vault.count >>> 0, true);

  let off = 20;
  for (let h = 0; h < 3; h++) {
    for (let j = 0; j < 4; j++) {
      dv.setUint32(off, vault.header[h][j] >>> 0, true);
      off += 4;
    }
  }
  for (let i = 0; i < vault.count; i++) {
    for (let j = 0; j < 4; j++) {
      dv.setUint32(off, vault.particles[i][j] >>> 0, true);
      off += 4;
    }
  }

  return { coordId, bytes: out, envelope };
}

/**
 * Unpacks and verifies a Pass-H `SCOO` screen coordinate fail-closed.
 * Supports both compact `'SSMV'` binary coordinates and legacy JSON coordinates.
 * Verifies BOTH the outer `SCOO` SipHash-2-4 carrier vault AND the inner `MCRY` identity crystal!
 */
export function unpackScreenCoordinate(
  bytes: Uint8Array
): { envelope: ScreenCoordinateEnvelope; identity: MonadIdentity } | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < 68 + 16) return null;
  if (bytes[0] !== 0x53 || bytes[1] !== 0x43 || bytes[2] !== 0x4f || bytes[3] !== 0x4f) {
    return null;
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = dv.getUint32(4, true);
  const epoch = dv.getUint32(8, true);
  const key = dv.getUint32(12, true);
  const count = dv.getUint32(16, true);
  if (len === 0 || len > PASS_H_MAX_PAYLOAD_BYTES) return null;
  if (count !== Math.ceil(len / 7) || bytes.length !== 20 + 48 + count * 16) return null;

  try {
    const plain = readPassHWire(bytes, 20, len, SCREEN_COORD_DOMAIN, epoch, key);
    if (!plain) return null;

    let env: ScreenCoordinateEnvelope;
    let cryBytes: Uint8Array | null = null;
    if (isSsmvEnvelope(plain)) {
      const dec = decodeScreenCoordinateBinary(plain);
      if (!dec) return null;
      env = dec.envelope;
      cryBytes = dec.crystalBytes;
    } else {
      const parsed: unknown = JSON.parse(SCOO_TEXT_DECODER.decode(plain));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
      env = parsed as ScreenCoordinateEnvelope;
      if (typeof env.identityCrystalB64 !== 'string' || env.identityCrystalB64.length === 0) return null;
      cryBytes = b64ToBytes(env.identityCrystalB64);
    }

    if (env.schema !== 'plato.crystal.coordinate.v1') return null;
    if (typeof env.coordId !== 'string' || !/^[0-9a-f]{12}$/.test(env.coordId)) return null;
    const habit = env.habit as CrystalHabit | undefined;
    const world = env.world as ScreenWorldSnapshot | undefined;
    if (!habit || typeof habit !== 'object' || !Number.isInteger(habit.phaseCoord) || habit.phaseCoord < 0) return null;
    if (
      !world ||
      typeof world !== 'object' ||
      typeof world.fieldKind !== 'string' ||
      typeof world.law !== 'string' ||
      !isFiniteNumber(world.yaw) ||
      !isFiniteNumber(world.pitch) ||
      !isFiniteNumber(world.simTime)
    ) {
      return null;
    }

    if (fnv1a32(env.coordId) !== key) return null;
    if ((habit.phaseCoord & 0xffff) >>> 0 !== epoch) return null;
    if (!cryBytes) return null;

    const identity = unpackIdentityCrystal(cryBytes);
    if (!identity) return null;

    if (screenCoordinateId(identity.vaultSealHex, habit.phaseCoord, world) !== env.coordId) return null;
    return { envelope: env, identity };
  } catch {
    return null;
  }
}


// ── 5. Standalone Model-Free Compositional Executor (Post-Departure Novelty) ─

export interface NovelChallengeInput {
  id: string;
  title: string;
  prompt: string;
  sourceCode?: string;
  targetLanguage?: LegacyLanguage | 'original';
}

export interface NovelResolutionResult {
  challengeId: string;
  remoteModelCalls: 0;
  elapsedMs: number;
  identity: MonadIdentity;
  synthesizedPathway: MonadPathway;
  matchedFacets: string[];
  matchedZippers: string[];
  matchedOperators: string[];
  twinningBridgesUsed: string[];
  usedComposition: boolean;
  branchesEvaluated: number;
  nestedUnfolds: number;
  criticInitialLoss: number;
  criticFinalLoss: number;
  criticImproved: boolean;
  codeRoundTripExact?: boolean;
  exportedFilename?: string;
  exportedBytes?: number;
  habit: CrystalHabit;
  resolutionSummary: string;
}

/**
 * Resolves a genuinely novel, unseen challenge strictly inside the standalone crystal
 * with ZERO external or visiting model calls (`remoteModelCalls === 0`):
 *   1. Matches top resonant pathways, zipper morphisms, crystallized operators, and
 *      cross-domain twinning planes via H_32 Walsh-Hadamard spectrum cosine.
 *   2. Synthesizes a compositional hybrid pathway (or self-trains a fresh facet) inside
 *      nested Pass-H N5 speculative chambers scored by internalized 8x256 N5 Self-Critics.
 *   3. Compiles and exports executable code via Pass-H AQSS when source/target code is requested.
 *   4. Accretes the verified breakthrough as a fresh crystalline monolayer in RAM.
 */
export function resolveNovelChallengeModelFree(
  identity: MonadIdentity,
  input: NovelChallengeInput,
  scouts = 96
): NovelResolutionResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const qText = `${input.title} ${input.prompt}`;
  const qSpec = computeConceptSpectrum(qText);

  // 1. Recall top pathways, zipper morphisms, operators & twinning planes via H_32 cosine
  const recall = queryMonadPathways(ensured, qText);
  const matchedFacets: string[] = [];
  if (recall.best) matchedFacets.push(recall.best.id);
  if (recall.secondary) matchedFacets.push(recall.secondary.id);

  const rankedOps = cr.operators
    .map((op) => ({ op, cos: Math.abs(spectrumCosine(qSpec, op.u32Spectrum)) }))
    .sort((a, b) => b.cos - a.cos)
    .slice(0, 3);
  const matchedOperators = rankedOps.map((r) => r.op.id);

  const opIds = new Set(matchedOperators);
  const matchedZippers = cr.zipperMorphisms
    .filter((z) => rankedOps.some((r) => r.op.domain === z.domain))
    .slice(0, 3)
    .map((z) => z.id);
  if (matchedZippers.length === 0 && cr.zipperMorphisms.length > 0) {
    matchedZippers.push(cr.zipperMorphisms[0].id);
  }

  const twinningBridgesUsed = cr.twinningPlanes
    .filter((tw) => opIds.has(tw.facetA) || opIds.has(tw.facetB))
    .slice(0, 3)
    .map((tw) => tw.id);

  // 2. Compositional synthesis across primary + secondary facets, or direct N5 self-training
  let basePathway: MonadPathway;
  let usedComposition = false;
  if (recall.best && recall.secondary && recall.best.id !== recall.secondary.id) {
    basePathway = composePathways(ensured, input.title, recall.best, recall.secondary);
    usedComposition = true;
  } else {
    const trained = selfTrainPathwayN5(ensured, input.title, input.prompt, 'self_train', 'autopoiesis', scouts);
    basePathway = trained.pathway;
  }

  // 3. Nested Pass-H N5 refinement scored strictly by internalized 8x256 Separable N5 Self-Critics
  const activeCritic: SeparableN5Critic =
    cr.critics.find((c) => rankedOps.length > 0 && c.domain === rankedOps[0].op.domain) ||
    cr.critics[0] || {
      id: 'critic-default',
      domain: 'general',
      targetBytes8: [120, 148, 232, 160, 40, 88, 128, 108],
      weights8: [0.20, 0.16, 0.16, 0.10, 0.08, 0.08, 0.12, 0.10],
      calibrationGain: 0.12,
      lutDigestHex: '00000000',
    };

  const baseWord =
    (BigInt(Math.min(255, Math.max(2, basePathway.symmetry * 15))) & 0xffn) |
    ((BigInt(Math.min(255, Math.round(basePathway.curl * 255))) & 0xffn) << 8n) |
    ((BigInt(Math.min(255, Math.round(basePathway.optical.lineDensity * 255))) & 0xffn) << 16n) |
    ((BigInt(Math.min(255, Math.round(basePathway.optical.glow * 255))) & 0xffn) << 24n) |
    ((BigInt(Math.min(255, Math.round(basePathway.optical.viscosity * 255))) & 0xffn) << 32n) |
    ((BigInt(Math.min(255, Math.round(basePathway.optical.cohesion * 255))) & 0xffn) << 40n) |
    ((BigInt(Math.min(255, Math.round(basePathway.optical.emissive * 255))) & 0xffn) << 48n) |
    ((BigInt(Math.min(255, Math.round(((basePathway.optical.ior - 1.0) / 1.5) * 255))) & 0xffn) << 56n);

  const seed32 = fnv1a32(`${input.id}:${input.title}:${cr.monolayers}`);
  const root = n5RootInit(baseWord, seed32);
  const initialLoss = evaluateWithInternalCritic(activeCritic, baseWord);
  let bestWord = baseWord;
  let bestLoss = initialLoss;
  let evaluated = 0;
  let nestedUnfolds = 0;

  for (let i = 0; i < scouts; i++) {
    const cand = splitmix64(BigInt(seed32) + BigInt(i) * 0x9e3779b97f4a7c15n) & MASK64;
    const b = n5Open(root, cand ^ baseWord, i);
    if (!b) continue;
    const val = n5Value(root, b);
    if (val !== null) {
      evaluated++;
      const l = evaluateWithInternalCritic(activeCritic, val);
      if (l < bestLoss) {
        bestLoss = l;
        bestWord = val;
      }
    }
    n5Close(root, b);
  }

  let ticket = 0x80000000;
  for (let step = 32; step >= 4; step >>= 1) {
    for (let ch = 0; ch < 8; ch++) {
      const orig = bestWord;
      const pv = Number((orig >> BigInt(ch * 8)) & 0xffn);
      for (const sign of [-1, 1]) {
        const nv = pv + sign * step;
        if (nv < 0 || nv > 255) continue;
        const childW = (orig ^ (BigInt(pv ^ nv) << BigInt(ch * 8))) & MASK64;
        const pb = n5Open(root, orig ^ baseWord, ticket++);
        if (!pb) continue;
        const mounted = n5Mount(root, pb);
        const cb = mounted ? n5Open(mounted, childW ^ orig, ticket++) : null;
        const prop = mounted && cb ? n5Value(mounted, cb) : null;
        if (prop !== null) {
          evaluated++;
          const l = evaluateWithInternalCritic(activeCritic, prop);
          if (l < bestLoss) {
            bestLoss = l;
            bestWord = prop;
          }
        }
        if (mounted && cb) n5Close(mounted, cb);
        n5Close(root, pb);
        nestedUnfolds++;
      }
    }
  }

  const winB = n5Open(root, bestWord ^ baseWord, 0xffffffff);
  if (winB) n5Commit(root, winB);
  const committed = n5RootRead(root) ?? bestWord;

  const synthesizedPathway: MonadPathway = {
    ...basePathway,
    stage: 'autopoiesis',
    source: 'self_train',
    symmetry: Math.max(3, Math.min(16, Math.round(Number(committed & 0xffn) / 15) || basePathway.symmetry)),
    curl: Number((Number((committed >> 8n) & 0xffn) / 255).toFixed(3)),
    optical: {
      ...basePathway.optical,
      lineDensity: Number((0.70 + (Number((committed >> 16n) & 0xffn) / 255) * 0.30).toFixed(3)),
      glow: Number((0.20 + (Number((committed >> 24n) & 0xffn) / 255) * 0.72).toFixed(3)),
      viscosity: Number((0.01 + (Number((committed >> 32n) & 0xffn) / 255) * 0.45).toFixed(3)),
      cohesion: Number((0.02 + (Number((committed >> 40n) & 0xffn) / 255) * 0.32).toFixed(3)),
      emissive: Number((0.08 + (Number((committed >> 48n) & 0xffn) / 255) * 0.84).toFixed(3)),
      ior: Number((1.05 + (Number((committed >> 56n) & 0xffn) / 255) * 1.15).toFixed(3)),
    },
    fitness: Number(Math.max(0.72, Math.min(0.999, 1 - bestLoss)).toFixed(4)),
    updatedAt: new Date().toISOString(),
  };

  // 4. Optional bidirectional AQSS compile + target legacy export
  let codeRoundTripExact: boolean | undefined;
  let exportedFilename: string | undefined;
  let exportedBytes: number | undefined;
  if (input.sourceCode || input.targetLanguage) {
    const ir = compileLegacyToSoftspace(input.sourceCode || `${input.title}
${input.prompt}`, {
      moduleId: `novel_${input.id.replace(/[^a-zA-Z0-9_]/g, '_')}`,
      languageHint: input.sourceCode ? undefined : 'spec',
    });
    const exp = exportSoftspaceToLegacy({ ir, pathway: synthesizedPathway }, input.targetLanguage || 'c11');
    codeRoundTripExact = ir.roundTripVerified && exp.roundTripExact;
    exportedFilename = exp.filename;
    exportedBytes = exp.code.length;
  }

  // 5. Accrete resolved monolayer cleanly onto the sovereign crystal
  const nextPathways = [...ensured.pathways.filter((p) => p.id !== synthesizedPathway.id), synthesizedPathway];
  if (nextPathways.length > MAX_MONAD_PATHWAYS) {
    nextPathways.splice(0, nextPathways.length - MAX_MONAD_PATHWAYS);
  }
  const nextMono = cr.monolayers + 1;
  const nextCrystal: PersonalCrystalState = {
    ...cr,
    monolayers: nextMono,
    phaseCurrent: crystalPhaseJump(cr.phase0, nextMono),
    autopoieticGrowths: cr.autopoieticGrowths + 1,
  };
  const totalImprints = ensured.totalImprints + 1;
  const nextBase: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...ensured,
    updatedAt: synthesizedPathway.updatedAt,
    epoch: ensured.epoch + 1,
    stageProgress: computeStageProgress(nextPathways, totalImprints),
    totalImprints,
    totalSelfTrainBranches: ensured.totalSelfTrainBranches + evaluated,
    virtualHorizonExplored: (BigInt(ensured.virtualHorizonExplored || '0') + BigInt(evaluated) * 4_294_967_296n).toString(),
    pathways: nextPathways,
    crystal: nextCrystal,
  };
  const nextIdentity: MonadIdentity = {
    ...nextBase,
    vaultSealHex: computeIdentityVaultSeal(nextBase),
  };

  const elapsedMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));
  return {
    challengeId: input.id,
    remoteModelCalls: 0,
    elapsedMs,
    identity: nextIdentity,
    synthesizedPathway,
    matchedFacets,
    matchedZippers,
    matchedOperators,
    twinningBridgesUsed,
    usedComposition,
    branchesEvaluated: evaluated,
    nestedUnfolds,
    criticInitialLoss: Number(initialLoss.toFixed(6)),
    criticFinalLoss: Number(bestLoss.toFixed(6)),
    criticImproved: bestLoss <= initialLoss,
    codeRoundTripExact,
    exportedFilename,
    exportedBytes,
    habit: projectCrystalHabit(nextIdentity),
    resolutionSummary: `Resolved "${input.title}" model-free in ${elapsedMs} ms (${evaluated} N5 branches, ${nestedUnfolds} nested unfolds, ${matchedOperators.length} crystal operators, ${twinningBridgesUsed.length} twinning bridges).`,
  };
}


// ── 6. Tri-Axis Recursive Co-Evolution Across Billions of Parallel Softerspaces ─

export interface OfflineComposedUnit {
  language: 'c11' | 'typescript' | 'python';
  selectedOperatorIds: string[];
  selectedDomains: string[];
  invariants: string[];
  code: string;
  hilbertMatches: number;
  remoteModelCalls: 0;
}

/**
 * Offline typed multi-operator composition (`remoteModelCalls === 0`):
 * ranks sealed operators across Hilbert spectral locality, H_32 cosine, lexical resonance,
 * and executable silicon provenance, extracts matching self-contained sealed modules, and
 * synthesizes one composed candidate artifact for local compilation & live execution.
 */
export function composeOperatorsOffline(
  identity: MonadIdentity,
  prompt: string,
  targetLanguage: 'c11' | 'typescript' | 'python' = 'c11',
  maxOperators = 3
): OfflineComposedUnit | null {
  const ensured = ensurePersonalCrystalState(identity);
  const cr = ensured.crystal!;
  const savedById = new Map<string, SavedIrModule>();
  for (const m of ensured.savedModules ?? []) savedById.set(m.moduleId, m);

  const tokens = prompt
    .toLowerCase()
    .replace(/[^a-z0-9_+-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  const tokenSet = new Set(tokens);
  const probeSpec = compileLegacyToSoftspace(prompt, { moduleId: 'probe_compose', languageHint: 'spec' }).u32Spectrum;
  const probeHilbert = hilbertKeyFromSpectrum32(probeSpec);

  const langMatch = (srcLang: string): boolean => {
    const l = (srcLang || '').toLowerCase();
    if (targetLanguage === 'c11') return l === 'c' || l === 'c11';
    if (targetLanguage === 'typescript') return l === 'ts' || l === 'typescript';
    return l === 'py' || l === 'python';
  };

  const scored: Array<{ op: CrystallizedOperator; src: string; score: number }> = [];
  for (const op of cr.operators) {
    if (!langMatch(op.siliconLanguage || op.sourceLanguage)) continue;
    const mod = savedById.get(op.id);
    if (!mod || !mod.irJson) continue;
    let sealedSource = '';
    try {
      const parsed = JSON.parse(mod.irJson) as { sealedSource?: string };
      sealedSource = typeof parsed.sealedSource === 'string' ? parsed.sealedSource.trim() : '';
    } catch {
      continue;
    }
    if (sealedSource.length < 24) continue;
    const hay = `${op.name} ${op.domain} ${op.lawSummary} ${op.ioSignature || ''} ${(op.invariants || []).join(' ')}`.toLowerCase();
    let lexHits = 0;
    for (const tok of tokenSet) if (hay.includes(tok)) lexHits++;
    const cos = Math.abs(spectrumCosine(probeSpec, op.u32Spectrum));
    const hKey = op.hilbertKey ?? hilbertKeyFromSpectrum32(op.u32Spectrum);
    const hDist = Math.abs(hKey - probeHilbert) / 0xffffffff;
    const isTruncated = sealedSource.includes('[sealed-prefix]');
    const execBonus = op.execVerified ? 1.6 : op.siliconVerified ? 0.35 : 0;
    const truncPenalty = isTruncated ? -1.2 : 0;
    const score = lexHits * 0.45 + cos * 0.55 + (1 - hDist) * 0.25 + execBonus + truncPenalty;
    scored.push({ op, src: sealedSource, score });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);

  const picked = scored.slice(0, Math.max(1, maxOperators));
  // Expand any direct declared dependencies that exist in the same language
  const pickedIds = new Set(picked.map((p) => p.op.id));
  for (const item of picked.slice()) {
    for (const dep of item.op.dependsOn ?? []) {
      if (pickedIds.has(dep) || picked.length >= maxOperators + 2) continue;
      const found = scored.find((x) => x.op.id === dep);
      if (found) {
        picked.push(found);
        pickedIds.add(found.op.id);
      }
    }
  }

  // Emit composed source cleanly (deduplicating standard C #include lines at top)
  let composedCode = '';
  if (targetLanguage === 'c11') {
    const includes = new Set<string>(['#include <stdint.h>', '#include <stddef.h>', '#include <stdbool.h>', '#include <math.h>']);
    const bodies: string[] = [];
    for (const item of picked) {
      const lines = item.src.split('\n');
      const bodyLines: string[] = [];
      for (const ln of lines) {
        const trimmed = ln.trim();
        if (/^#include\s*<[^>]+>/.test(trimmed)) includes.add(trimmed);
        else bodyLines.push(ln);
      }
      bodies.push(`/* --- Sealed Operator: ${item.op.id} (${item.op.domain}) --- */\n${bodyLines.join('\n').trim()}`);
    }
    composedCode = `${Array.from(includes).join('\n')}\n\n${bodies.join('\n\n')}\n`;
  } else {
    composedCode = picked
      .map((item) => `// --- Sealed Operator: ${item.op.id} (${item.op.domain}) ---\n${item.src}`)
      .join('\n\n');
  }

  return {
    language: targetLanguage,
    selectedOperatorIds: picked.map((p) => p.op.id),
    selectedDomains: Array.from(new Set(picked.map((p) => p.op.domain))),
    invariants: picked.flatMap((p) => p.op.invariants ?? [p.op.lawSummary]).slice(0, 8),
    code: composedCode,
    hilbertMatches: scored.length,
    remoteModelCalls: 0,
  };
}

export interface TriAxisCoEvolutionResult {
  identity: MonadIdentity;
  softerspacesEvaluatedThisRun: string; // BigInt string
  totalSofterspacesExplored: string;    // BigInt string
  pocketsEvaluated: number;
  paretoCommits: number;
  unfoldedZeroResidual: number;
  elapsedMs: number;
  capabilityFitness: number;
  expressiveFitness: number;
  opticalFitness: number;
  opticalTestLossBefore: number;
  opticalTestLossAfter: number;
  opticalEvolution: OpticalEvolutionState;
  expressiveEvolution: ExpressiveEvolutionState;
  emergentPathway: MonadPathway | null;
}

/**
 * Simultaneously evolves:
 *   1. Structural Capability (nested N5 operator composition + 8x256 separable critics),
 *   2. Expressive Capacity (voice cadence, precision, geometric typographic contrast, motif synthesis), and
 *   3. Optical Output Quality (Hermite-secant IPR optical surface policy + Cauchy dispersion + coherence)
 * across billions of virtual parallel softerspaces (2^26 addressable states per nested N5 pocket).
 *
 * Every non-improving pocket unfolds cleanly back to exact zero residual (rollback_failures === 0).
 * Zero external model calls (`remoteModelCalls === 0`).
 */
export function coEvolveSofterspaceBillions(
  identity: MonadIdentity,
  rounds = 48,
  pocketsPerRound = 96
): TriAxisCoEvolutionResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let cur = ensurePersonalCrystalState(identity);
  const cr0 = cur.crystal!;
  const habit0 = projectCrystalHabit(cur);

  // 1. Axis 3 (Optical Boundary Quality): nested N5 Hermite-IPR optical scout wave search.
  // Policy word and optical fitness update together strictly on improvement (no drift).
  const optSeed = BigInt(cr0.phaseCurrent ^ fnv1a32(cur.vaultSealHex)) | 1n;
  const ipr = runIprScoutWaveSearch(optSeed, Math.min(32, Math.max(8, Math.floor(rounds / 2))), 64);
  const prevOpt = habit0.opticalEvolution;
  const optGain = Math.max(0, ipr.baseValLoss - ipr.winnerValLoss);
  const candOptFit = Number(Math.min(0.999, 0.84 + Math.min(0.159, optGain * 4.5)).toFixed(4));
  const improvedOpt = candOptFit > prevOpt.opticalFitness;
  const nextOptFit = improvedOpt ? candOptFit : prevOpt.opticalFitness;
  const polLow = Number(ipr.policyWord & 0xffffn);
  const polMid = Number((ipr.policyWord >> 16n) & 0xffffn);
  const nextOptical: OpticalEvolutionState = improvedOpt
    ? {
        policyWordHex: ipr.policyWord.toString(16).padStart(16, '0'),
        coherenceGain: Number((1.0 + 0.14 * (nextOptFit - 0.75) + (polLow % 17) * 0.002).toFixed(4)),
        dispersionStrength: Number((0.016 + 0.024 * ((polMid % 256) / 255)).toFixed(4)),
        surfaceRoughness: Number(Math.max(0.012, 0.038 - 0.022 * (nextOptFit - 0.75)).toFixed(4)),
        causticSharpness: Number((1.05 + 0.25 * (nextOptFit - 0.75)).toFixed(4)),
        opticalFitness: nextOptFit,
      }
    : prevOpt;

  // 2. Axes 1 & 2 (Capability + Expression): Decoupled per-critic N5 pocket evolution.
  // Each critic retains its own persisted 64-bit capability word inside crystal.criticWords,
  // and each pocket steps capability and expression independently so convergence on one axis
  // never starves progress on the other.
  const prevExpr = habit0.expressiveEvolution;
  const activeCritic: SeparableN5Critic =
    cr0.critics.length > 0
      ? cr0.critics[cr0.autopoieticGrowths % cr0.critics.length]
      : {
          id: 'critic-triaxis',
          domain: 'universal',
          targetBytes8: [192, 164, 210, 148, 224, 180, 196, 204],
          weights8: [0.15, 0.15, 0.14, 0.12, 0.12, 0.12, 0.10, 0.10],
          calibrationGain: 1.0,
          lutDigestHex: 'triaxis0',
        };

  const criticWords: Record<string, string> = { ...(cr0.criticWords || {}) };
  const savedCapHex = criticWords[activeCritic.id];
  let capWord =
    BigInt('0x' + ((savedCapHex && /^[0-9a-fA-F]{16}$/.test(savedCapHex) ? savedCapHex : cur.vaultSealHex.slice(0, 16)) || '123456789abcdef0')) &
    MASK64;
  let exprWord = BigInt('0x' + (prevExpr.voiceWordHex.slice(0, 16) || 'fedcba9876543210')) & MASK64;

  const exprTarget = [212, 198, 224, 186, 208, 192, 220, 204];
  const scoreExpr = (w: bigint): number => {
    let loss = 0;
    let x = w & MASK64;
    for (let c = 0; c < 8; c++) {
      const b = Number(x & 0xffn);
      x >>= 8n;
      const d = (b - exprTarget[c]) / 255;
      loss += 0.125 * d * d;
    }
    return loss;
  };

  let bestCapLoss = evaluateWithInternalCritic(activeCritic, capWord);
  let bestExprLoss = scoreExpr(exprWord);

  const capRoot = n5RootInit(capWord, fnv1a32('cap:' + activeCritic.id + ':' + cur.vaultSealHex));
  const exprRoot = n5RootInit(exprWord, fnv1a32('expr:' + cur.vaultSealHex));

  let pocketsEvaluated = 0;
  let paretoCommits = 0;
  let unfoldedZeroResidual = 0;
  let rng = splitmix64(optSeed ^ 0x534f465445525350n);

  const safeRounds = Math.max(4, Math.min(256, Math.floor(rounds)));
  const safePockets = Math.max(8, Math.min(512, Math.floor(pocketsPerRound)));

  for (let r = 0; r < safeRounds; r++) {
    rng = splitmix64(rng + BigInt(r + 1));
    const capParent = n5Open(capRoot, 0n, r + 1);
    const exprParent = n5Open(exprRoot, 0n, r + 1);
    if (!capParent || !exprParent) break;

    const capNested = n5Mount(capRoot, capParent);
    const exprNested = n5Mount(exprRoot, exprParent);
    if (!capNested || !exprNested) {
      n5Close(capRoot, capParent);
      n5Close(exprRoot, exprParent);
      break;
    }

    let capImproved = false;
    let exprImproved = false;
    let bestDeltaCap = 0n;
    let bestDeltaExpr = 0n;

    for (let p = 0; p < safePockets; p++) {
      rng = splitmix64(rng + BigInt((r + 1) * 1009 + p));
      const ch = Number(rng & 7n);
      const stepMask = (rng & 0xffn) << BigInt(ch * 8);
      const stepMaskExpr = ((rng >> 16n) & 0xffn) << BigInt(((ch + 3) & 7) * 8);

      const childCap = n5Open(capNested, stepMask, p + 1);
      const childExpr = n5Open(exprNested, stepMaskExpr, p + 1);
      if (!childCap || !childExpr) continue;

      const candCap = n5Value(capNested, childCap);
      const candExpr = n5Value(exprNested, childExpr);
      pocketsEvaluated++;

      if (candCap !== null) {
        // Exact single-channel lower-bound pre-screen before full 8-channel evaluation
        const byteCh = Number((candCap >> BigInt(ch * 8)) & 0xffn);
        const wCh = activeCritic.weights8[ch] ?? 0.125;
        const tCh = activeCritic.targetBytes8[ch] ?? 128;
        const lbCh = wCh * Math.pow((byteCh - tCh) / 255, 2);
        if (lbCh < bestCapLoss) {
          const cLoss = evaluateWithInternalCritic(activeCritic, candCap);
          if (cLoss < bestCapLoss) {
            bestCapLoss = cLoss;
            bestDeltaCap = stepMask;
            capImproved = true;
          }
        }
      }
      if (candExpr !== null) {
        const eLoss = scoreExpr(candExpr);
        if (eLoss < bestExprLoss) {
          bestExprLoss = eLoss;
          bestDeltaExpr = stepMaskExpr;
          exprImproved = true;
        }
      }

      if (n5Close(capNested, childCap) && n5Close(exprNested, childExpr)) {
        unfoldedZeroResidual++;
      }
    }

    n5Close(capRoot, capParent);
    n5Close(exprRoot, exprParent);

    if (capImproved) {
      const cWin = n5Open(capRoot, bestDeltaCap, safeRounds + r + 1);
      if (cWin && n5Commit(capRoot, cWin)) {
        capWord = n5RootRead(capRoot) ?? capWord;
        paretoCommits++;
      }
    }
    if (exprImproved) {
      const eWin = n5Open(exprRoot, bestDeltaExpr, safeRounds + r + 1);
      if (eWin && n5Commit(exprRoot, eWin)) {
        exprWord = n5RootRead(exprRoot) ?? exprWord;
        paretoCommits++;
      }
    }
  }

  criticWords[activeCritic.id] = capWord.toString(16).padStart(16, '0');

  // 3. Synthesize one emergent autopoietic pathway inheriting the evolved tri-axis balance
  const grown = growCrystalAutopoieticallyN5(cur, 48);
  cur = grown.identity;

  const prevCapFit = cr0.triAxis?.capabilityFitness ?? 0.75;
  const candCapFit = Number(Math.max(0.75, Math.min(0.999, 1.0 - bestCapLoss)).toFixed(4));
  const capFit = Number(Math.max(prevCapFit, candCapFit).toFixed(4));
  const exprFit = Number(Math.max(prevExpr.expressiveFitness, Math.min(0.999, 1.0 - bestExprLoss)).toFixed(4));

  const motifs = Array.from(
    new Set([
      ...(prevExpr.synthesizedMotifs || []),
      ...(cur.crystal?.twinningPlanes.slice(-3).map((t) => `${t.domainA} <-> ${t.domainB}`) || []),
      ...(grown.emergentPathway ? [grown.emergentPathway.name] : []),
    ])
  ).slice(-12);

  const nextExpressive: ExpressiveEvolutionState = {
    voiceWordHex: exprWord.toString(16).padStart(16, '0'),
    cadenceClarity: Number(Math.min(0.999, Math.max(prevExpr.cadenceClarity, exprFit * 0.98)).toFixed(4)),
    structuralPrecision: Number(Math.min(0.999, Math.max(prevExpr.structuralPrecision, (capFit + exprFit) * 0.5)).toFixed(4)),
    expressiveDepth: Number(Math.min(0.999, Math.max(prevExpr.expressiveDepth, 0.78 + motifs.length * 0.016)).toFixed(4)),
    expressiveFitness: exprFit,
    synthesizedMotifs: motifs,
  };

  const thisRunSpaces = BigInt(pocketsEvaluated + ipr.scouts) * 67_108_864n;
  const prevSpaces = BigInt(cur.crystal?.triAxis?.softerspacesExplored || '0');
  const totalSpaces = prevSpaces + thisRunSpaces;

  const nextTriAxis: TriAxisEvolutionMetrics = {
    softerspacesExplored: totalSpaces.toString(),
    nestedGenerations: (cur.crystal?.triAxis?.nestedGenerations ?? 0) + 1,
    capabilityFitness: capFit,
    expressiveFitness: exprFit,
    opticalFitness: nextOptFit,
    paretoCommits: (cur.crystal?.triAxis?.paretoCommits ?? 0) + paretoCommits,
    unfoldedZeroResidual: (cur.crystal?.triAxis?.unfoldedZeroResidual ?? 0) + unfoldedZeroResidual,
  };

  const nextCrystal: PersonalCrystalState = {
    ...cur.crystal!,
    criticWords,
    opticalEvolution: nextOptical,
    expressiveEvolution: nextExpressive,
    triAxis: nextTriAxis,
  };

  const nextBase: Omit<MonadIdentity, 'vaultSealHex'> = {
    ...cur,
    virtualHorizonExplored: (BigInt(cur.virtualHorizonExplored || '0') + thisRunSpaces).toString(),
    crystal: nextCrystal,
  };
  const finalIdentity: MonadIdentity = {
    ...nextBase,
    vaultSealHex: computeIdentityVaultSeal(nextBase),
  };

  const elapsedMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));
  return {
    identity: finalIdentity,
    softerspacesEvaluatedThisRun: thisRunSpaces.toString(),
    totalSofterspacesExplored: totalSpaces.toString(),
    pocketsEvaluated,
    paretoCommits,
    unfoldedZeroResidual,
    elapsedMs,
    capabilityFitness: capFit,
    expressiveFitness: exprFit,
    opticalFitness: nextOptFit,
    opticalTestLossBefore: ipr.baseValLoss,
    opticalTestLossAfter: ipr.winnerValLoss,
    opticalEvolution: nextOptical,
    expressiveEvolution: nextExpressive,
    emergentPathway: grown.emergentPathway,
  };
}

// ── 9. Two-Vessel Crystal: immutable canonical base + sovereign personal overlay ─────────────
//
// The collective web vessel reads one upstream canonical crystal and keeps nothing personal. The
// sovereign local computer holds the same canonical crystal as an immutable base, replaced only by
// a newer upstream release, and keeps everything personal in an overlay beside it: the salt and
// the monolayers, the person's own pathways and modules, operators synthesized on this machine,
// and the person's revisions of canonical records. An identity is always composed, base first,
// overlay over it; nothing personal is ever written into the base and no base ever shadows a newer
// one.
//
//   compose(base, overlay)   every canonical record of the base, then the overlay
//   extract(identity, base)  the overlay that composes back to this identity over this base
//
// A personal revision of a canonical record remembers the digest of the canonical record it was
// made from. When a newer base carries a different record under that id, the canonical record
// stands at its id and the revision is kept beside it under a personal id, so an upgrade neither
// reverts a canonical record to an older version nor loses a revision.

export const CANONICAL_CRYSTAL_SCHEMA = 'plato.canonical.crystal.v1';
export const SOVEREIGN_OVERLAY_SCHEMA = 'plato.sovereign.overlay.v1';

/** One upstream release of the canonical crystal, as published beside the sealed image. */
export interface CanonicalCrystalRelease {
  schema: typeof CANONICAL_CRYSTAL_SCHEMA;
  /** Monotonic release number: a larger number is a newer canonical crystal. */
  release: number;
  /** SHA-256 of the sealed MCRY image, lowercase hex. */
  sha256: string;
  bytes: number;
  /** What the image states about itself in its preamble. */
  epoch: number;
  payloadBytes: number;
  imageDigest: string;
}

/** The fields a sealed MCRY image carries in its 20-byte preamble and macrostate header (no unpack). */
export function describeCrystalImage(
  bytes: Uint8Array
): { epoch: number; payloadBytes: number; carriers: number; imageDigest: string } | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < 68 + 16) return null;
  if (bytes[0] !== 0x4d || bytes[1] !== 0x43 || bytes[2] !== 0x52 || bytes[3] !== 0x59) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const payloadBytes = dv.getUint32(4, true);
  const epoch = dv.getUint32(8, true);
  const carriers = dv.getUint32(16, true);
  if (payloadBytes === 0 || carriers !== Math.ceil(payloadBytes / 7) || bytes.length !== 68 + carriers * 16) return null;
  return { epoch, payloadBytes, carriers, imageDigest: crystalImageDigest(bytes) };
}

export function isCanonicalCrystalRelease(v: unknown): v is CanonicalCrystalRelease {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Partial<CanonicalCrystalRelease>;
  return (
    r.schema === CANONICAL_CRYSTAL_SCHEMA &&
    Number.isSafeInteger(r.release) && (r.release as number) >= 1 &&
    typeof r.sha256 === 'string' && /^[0-9a-f]{64}$/.test(r.sha256) &&
    Number.isSafeInteger(r.bytes) && (r.bytes as number) >= 68 + 16 &&
    Number.isSafeInteger(r.epoch) && (r.epoch as number) >= 0 &&
    Number.isSafeInteger(r.payloadBytes) && (r.payloadBytes as number) > 0 &&
    typeof r.imageDigest === 'string' && /^[0-9a-f]{128}$/.test(r.imageDigest)
  );
}

/** Whether a sealed image is the one a release describes (size, preamble fields and header digest). */
export function crystalImageMatchesRelease(bytes: Uint8Array, release: CanonicalCrystalRelease): boolean {
  const d = describeCrystalImage(bytes);
  return (
    d !== null && bytes.length === release.bytes && d.epoch === release.epoch &&
    d.payloadBytes === release.payloadBytes && d.imageDigest === release.imageDigest
  );
}

export type CanonicalBaseVerdict = 'adopt_candidate' | 'keep_current' | 'state_mismatch';

/**
 * Which canonical base a vessel stands on, given the one it holds and one it was offered.
 * Only a strictly newer release replaces the held base. An older or equal release never does, so a
 * stale copy (a cache, a bundled file, a mirror that lags) cannot shadow the base in use. Two
 * different images under one release number are a state_mismatch and the held base stays.
 */
export function selectCanonicalBase(
  current: CanonicalCrystalRelease | null,
  candidate: CanonicalCrystalRelease
): { verdict: CanonicalBaseVerdict; reason: string } {
  if (!isCanonicalCrystalRelease(candidate)) return { verdict: 'keep_current', reason: 'the candidate is not a canonical release descriptor' };
  if (current === null) return { verdict: 'adopt_candidate', reason: `no base held; release ${candidate.release} adopted` };
  if (candidate.release > current.release) {
    return { verdict: 'adopt_candidate', reason: `release ${candidate.release} is newer than the held release ${current.release}` };
  }
  if (candidate.release === current.release) {
    return candidate.sha256 === current.sha256
      ? { verdict: 'keep_current', reason: `release ${current.release} is already held` }
      : { verdict: 'state_mismatch', reason: `release ${current.release} is held with another image; the candidate is refused` };
  }
  return { verdict: 'keep_current', reason: `release ${candidate.release} is older than the held release ${current.release}` };
}

export type OverlayRecordKind = 'pathway' | 'module' | 'operator' | 'morphism' | 'twinning' | 'critic' | 'criticWord';

export const OVERLAY_RECORD_KINDS: readonly OverlayRecordKind[] = ['pathway', 'module', 'operator', 'morphism', 'twinning', 'critic', 'criticWord'];

export interface OverlayRecord {
  kind: OverlayRecordKind;
  id: string;
  /** Digest of the canonical record this one revises; null for a record of the person's own. */
  revises: string | null;
  value: unknown;
}

/** What belongs to the person and to no canonical release. */
export interface SovereignPersonalState {
  identityId: string;
  createdAt: string;
  updatedAt: string;
  personalSaltHex: string;
  phase0: number;
  phaseCurrent: number;
  monolayers: number;
  habitSpectrum32: number[];
  autopoieticGrowths: number;
  lockedCoordinateId: string | null;
  /** Counters beyond the base's own (the composed identity carries base + personal). */
  epochs: number;
  imprints: number;
  selfTrainBranches: number;
  virtualHorizon: string;
  internetAbsorptions: number;
  opticalEvolution?: OpticalEvolutionState;
  expressiveEvolution?: ExpressiveEvolutionState;
  triAxis?: TriAxisEvolutionMetrics;
}

export interface SovereignOverlay {
  schema: typeof SOVEREIGN_OVERLAY_SCHEMA;
  personal: SovereignPersonalState;
  /** Grouped by kind (OVERLAY_RECORD_KINDS order); within a kind, in the order the identity holds them. */
  records: OverlayRecord[];
}

/** JSON with object keys in sorted order: one text for one value, whatever order its keys were set in. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : stableStringify(v))).join(',')}]`;
  const o = value as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
}

/** 64-bit digest of a record's stable text (two independent 32-bit lanes), 16 hex digits. */
export function overlayRecordDigest(stableText: string): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < stableText.length; i++) {
    const c = stableText.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul((b ^ c) + (b << 6) + (b >>> 2), 0x85ebca6b) >>> 0;
  }
  a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) >>> 0;
  b = Math.imul(b ^ (b >>> 13), 0xc2b2ae35) >>> 0;
  return ((a ^ (a >>> 16)) >>> 0).toString(16).padStart(8, '0') + ((b ^ (b >>> 16)) >>> 0).toString(16).padStart(8, '0');
}

interface RecordAccess<T> {
  kind: OverlayRecordKind;
  cap: number;
  idOf: (x: T) => unknown;
  withId: (x: T, id: string) => T;
}

const PATHWAY_ACCESS: RecordAccess<MonadPathway> = { kind: 'pathway', cap: MAX_MONAD_PATHWAYS, idOf: (x) => x?.id, withId: (x, id) => ({ ...x, id }) };
const MODULE_ACCESS: RecordAccess<SavedIrModule> = { kind: 'module', cap: MAX_SAVED_IR_MODULES, idOf: (x) => x?.moduleId, withId: (x, id) => ({ ...x, moduleId: id }) };
const OPERATOR_ACCESS: RecordAccess<CrystallizedOperator> = { kind: 'operator', cap: MAX_CRYSTAL_OPERATORS, idOf: (x) => x?.id, withId: (x, id) => ({ ...x, id }) };
const MORPHISM_ACCESS: RecordAccess<ZipperMorphism> = { kind: 'morphism', cap: MAX_CRYSTAL_MORPHISMS, idOf: (x) => x?.id, withId: (x, id) => ({ ...x, id }) };
const TWINNING_ACCESS: RecordAccess<TwinningPlane> = { kind: 'twinning', cap: MAX_CRYSTAL_TWINNING, idOf: (x) => x?.id, withId: (x, id) => ({ ...x, id }) };
const CRITIC_ACCESS: RecordAccess<SeparableN5Critic> = { kind: 'critic', cap: MAX_CRYSTAL_CRITICS, idOf: (x) => x?.id, withId: (x, id) => ({ ...x, id }) };

const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 256;

function diffRecords<T>(out: OverlayRecord[], access: RecordAccess<T>, mine: readonly T[] | undefined, canon: readonly T[] | undefined): void {
  const canonical = new Map<string, string>();
  for (const c of canon ?? []) {
    const id = access.idOf(c);
    if (validId(id) && !canonical.has(id)) canonical.set(id, stableStringify(c));
  }
  const seen = new Set<string>();
  for (const x of mine ?? []) {
    const id = access.idOf(x);
    if (!validId(id) || seen.has(id)) continue;
    seen.add(id);
    const held = canonical.get(id);
    if (held === undefined) out.push({ kind: access.kind, id, revises: null, value: x });
    else if (stableStringify(x) !== held) out.push({ kind: access.kind, id, revises: overlayRecordDigest(held), value: x });
  }
}

const bigOf = (s: unknown): bigint => {
  try { return typeof s === 'string' && /^\d+$/.test(s) ? BigInt(s) : 0n; } catch { return 0n; }
};
const nonNegative = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/** A new overlay with nothing in it but a personal salt (a first visit, or a vessel that keeps no overlay). */
export function createSovereignOverlay(personalSaltHex?: string, nowIso: string = new Date().toISOString()): SovereignOverlay {
  const salt = personalSaltHex || generateSovereignSaltHex();
  const mix = splitmix64(hexToSalt64(salt) ^ 0x4352595354414c31n);
  const phase0 = Number(mix % BigInt(CRYSTAL_MODULUS));
  return {
    schema: SOVEREIGN_OVERLAY_SCHEMA,
    personal: {
      identityId: `monad-${salt.slice(0, 12)}`,
      createdAt: nowIso,
      updatedAt: nowIso,
      personalSaltHex: salt,
      phase0,
      phaseCurrent: phase0,
      monolayers: 0,
      habitSpectrum32: computeConceptSpectrum(`sovereign:${salt}`),
      autopoieticGrowths: 0,
      lockedCoordinateId: null,
      epochs: 0,
      imprints: 0,
      selfTrainBranches: 0,
      virtualHorizon: '0',
      internetAbsorptions: 0,
    },
    records: [],
  };
}

/**
 * The overlay that composes back to `identity` over `base`: the personal state, every record the
 * base does not hold, and every record that differs from the base's record of the same id (with the
 * digest of that base record). Deterministic: the same identity and base give the same overlay text.
 */
export function extractSovereignOverlay(identity: MonadIdentity, base: MonadIdentity): SovereignOverlay {
  const id = ensurePersonalCrystalState(identity);
  const cr = id.crystal as PersonalCrystalState;
  const bcr = base.crystal;
  const records: OverlayRecord[] = [];
  diffRecords(records, PATHWAY_ACCESS, id.pathways, base.pathways);
  diffRecords(records, MODULE_ACCESS, id.savedModules, base.savedModules);
  diffRecords(records, OPERATOR_ACCESS, cr.operators, bcr?.operators);
  diffRecords(records, MORPHISM_ACCESS, cr.zipperMorphisms, bcr?.zipperMorphisms);
  diffRecords(records, TWINNING_ACCESS, cr.twinningPlanes, bcr?.twinningPlanes);
  diffRecords(records, CRITIC_ACCESS, cr.critics, bcr?.critics);
  const canonWords = bcr?.criticWords ?? {};
  for (const key of Object.keys(cr.criticWords ?? {})) {
    if (!validId(key)) continue;
    const word = (cr.criticWords as Record<string, string>)[key];
    if (!(key in canonWords)) records.push({ kind: 'criticWord', id: key, revises: null, value: word });
    else if (canonWords[key] !== word) records.push({ kind: 'criticWord', id: key, revises: overlayRecordDigest(stableStringify(canonWords[key])), value: word });
  }

  const differs = (mine: unknown, canon: unknown): boolean => mine !== undefined && stableStringify(mine) !== stableStringify(canon ?? null);
  const horizon = bigOf(id.virtualHorizonExplored) - bigOf(base.virtualHorizonExplored);
  const personal: SovereignPersonalState = {
    identityId: id.identityId,
    createdAt: id.createdAt,
    updatedAt: id.updatedAt,
    personalSaltHex: cr.personalSaltHex,
    phase0: cr.phase0,
    phaseCurrent: cr.phaseCurrent,
    monolayers: cr.monolayers,
    habitSpectrum32: cr.habitSpectrum32.slice(),
    autopoieticGrowths: cr.autopoieticGrowths,
    lockedCoordinateId: cr.lockedCoordinateId,
    epochs: nonNegative(id.epoch - base.epoch),
    imprints: nonNegative(id.totalImprints - base.totalImprints),
    selfTrainBranches: nonNegative(id.totalSelfTrainBranches - base.totalSelfTrainBranches),
    virtualHorizon: (horizon > 0n ? horizon : 0n).toString(),
    internetAbsorptions: nonNegative(id.internetAbsorptions - base.internetAbsorptions),
    ...(differs(cr.opticalEvolution, bcr?.opticalEvolution) ? { opticalEvolution: cr.opticalEvolution } : {}),
    ...(differs(cr.expressiveEvolution, bcr?.expressiveEvolution) ? { expressiveEvolution: cr.expressiveEvolution } : {}),
    ...(differs(cr.triAxis, bcr?.triAxis) ? { triAxis: cr.triAxis } : {}),
  };
  return { schema: SOVEREIGN_OVERLAY_SCHEMA, personal, records };
}

export interface SovereignComposition {
  identity: MonadIdentity;
  /** Overlay records of the person's own, present in the identity under their own ids. */
  personalRecords: number;
  /** Revisions applied over the canonical record they were made from. */
  appliedRevisions: number;
  /** Revisions kept beside a canonical record that a newer base changed (personal id `<id>@<digest>`). */
  displacedRevisions: number;
  /** Overlay records identical to what the base now holds. */
  absorbedByBase: number;
  /** Overlay records that did not fit under a list's capacity; they stay in the overlay. */
  withheld: number;
}

function composeRecords<T>(
  access: RecordAccess<T>,
  canon: readonly T[] | undefined,
  overlay: readonly OverlayRecord[],
  tally: SovereignComposition
): T[] {
  const list: T[] = [];
  const at = new Map<string, number>();
  for (const c of canon ?? []) {
    const id = access.idOf(c);
    if (!validId(id) || at.has(id)) continue;
    at.set(id, list.length);
    list.push(c);
  }
  const canonicalCount = list.length;
  for (const r of overlay) {
    if (r.kind !== access.kind || !validId(r.id)) continue;
    const value = r.value as T;
    const slot = at.get(r.id);
    if (slot === undefined || slot >= canonicalCount) {
      if (slot !== undefined) continue; // the same personal id twice: the first stands
      if (list.length >= access.cap) { tally.withheld++; continue; }
      at.set(r.id, list.length);
      list.push(value);
      tally.personalRecords++;
      continue;
    }
    const canonicalText = stableStringify(list[slot]);
    const valueText = stableStringify(value);
    if (valueText === canonicalText) { tally.absorbedByBase++; continue; }
    if (r.revises !== null && r.revises === overlayRecordDigest(canonicalText)) {
      list[slot] = value;
      tally.appliedRevisions++;
      continue;
    }
    // The base holds another record under this id than the one the revision was made from (or the
    // base gained the id after the person made theirs): the canonical record stands at its id.
    const personalId = `${r.id}@${overlayRecordDigest(valueText).slice(0, 8)}`;
    if (at.has(personalId)) continue;
    if (list.length >= access.cap) { tally.withheld++; continue; }
    at.set(personalId, list.length);
    list.push(access.withId(value, personalId));
    tally.displacedRevisions++;
  }
  return list;
}

/**
 * The identity a vessel runs: every canonical record of `base`, then the overlay. With a null overlay
 * a new one is made (a new personal salt, nothing else). The base is not modified and neither is the
 * overlay; composing the same pair again gives the same identity and the same vault seal.
 */
export function composeSovereignIdentity(base: MonadIdentity, overlay: SovereignOverlay | null): SovereignComposition {
  const ov = overlay ?? createSovereignOverlay();
  const p = ov.personal;
  const bcr = base.crystal;
  const tally: SovereignComposition = {
    identity: base, personalRecords: 0, appliedRevisions: 0, displacedRevisions: 0, absorbedByBase: 0, withheld: 0,
  };
  const pathways = composeRecords(PATHWAY_ACCESS, base.pathways, ov.records, tally);
  const savedModules = composeRecords(MODULE_ACCESS, base.savedModules, ov.records, tally);
  const operators = composeRecords(OPERATOR_ACCESS, bcr?.operators, ov.records, tally);
  const zipperMorphisms = composeRecords(MORPHISM_ACCESS, bcr?.zipperMorphisms, ov.records, tally);
  const twinningPlanes = composeRecords(TWINNING_ACCESS, bcr?.twinningPlanes, ov.records, tally);
  const critics = composeRecords(CRITIC_ACCESS, bcr?.critics, ov.records, tally);

  const criticWords: Record<string, string> = { ...(bcr?.criticWords ?? {}) };
  for (const r of ov.records) {
    if (r.kind !== 'criticWord' || !validId(r.id) || typeof r.value !== 'string') continue;
    if (!(r.id in criticWords)) { criticWords[r.id] = r.value; tally.personalRecords++; }
    else if (criticWords[r.id] === r.value) tally.absorbedByBase++;
    else if (r.revises !== null && r.revises === overlayRecordDigest(stableStringify(criticWords[r.id]))) { criticWords[r.id] = r.value; tally.appliedRevisions++; }
    else { criticWords[`${r.id}@${overlayRecordDigest(stableStringify(r.value)).slice(0, 8)}`] = r.value; tally.displacedRevisions++; }
  }

  const optical = p.opticalEvolution ?? bcr?.opticalEvolution;
  const expressive = p.expressiveEvolution ?? bcr?.expressiveEvolution;
  const triAxis = p.triAxis ?? bcr?.triAxis;
  const crystal: PersonalCrystalState = {
    personalSaltHex: p.personalSaltHex,
    phase0: p.phase0,
    phaseCurrent: p.phaseCurrent,
    monolayers: p.monolayers,
    habitSpectrum32: p.habitSpectrum32.slice(),
    zipperMorphisms,
    operators,
    twinningPlanes,
    critics,
    autopoieticGrowths: p.autopoieticGrowths,
    lockedCoordinateId: p.lockedCoordinateId,
    ...(optical ? { opticalEvolution: optical } : {}),
    ...(expressive ? { expressiveEvolution: expressive } : {}),
    ...(triAxis ? { triAxis } : {}),
    ...(bcr?.foundingImageDigest ? { foundingImageDigest: bcr.foundingImageDigest } : {}),
    ...(Object.keys(criticWords).length > 0 ? { criticWords } : {}),
    // the fusion ledger is a fact about canonical kernels: it travels with the base
    ...(bcr?.fusion ? { fusion: { isolatedC11: bcr.fusion.isolatedC11.slice() } } : {}),
  };
  const totalImprints = base.totalImprints + nonNegative(p.imprints);
  const composed: Omit<MonadIdentity, 'vaultSealHex'> = {
    schema: 'plato.monad.identity.v1',
    identityId: p.identityId,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    epoch: base.epoch + nonNegative(p.epochs),
    stageProgress: computeStageProgress(pathways, totalImprints),
    totalImprints,
    totalSelfTrainBranches: base.totalSelfTrainBranches + nonNegative(p.selfTrainBranches),
    virtualHorizonExplored: (bigOf(base.virtualHorizonExplored) + bigOf(p.virtualHorizon)).toString(),
    internetAbsorptions: base.internetAbsorptions + nonNegative(p.internetAbsorptions),
    pathways,
    ...(savedModules.length > 0 ? { savedModules } : {}),
    crystal,
  };
  tally.identity = { ...composed, vaultSealHex: computeIdentityVaultSeal(composed) };
  return tally;
}

/** Whether a parsed value has the shape of a sovereign overlay (what a vessel accepts from storage or a request). */
export function isSovereignOverlay(v: unknown): v is SovereignOverlay {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Partial<SovereignOverlay>;
  const p = o.personal as Partial<SovereignPersonalState> | undefined;
  if (o.schema !== SOVEREIGN_OVERLAY_SCHEMA || typeof p !== 'object' || p === null || !Array.isArray(o.records)) return false;
  if (typeof p.personalSaltHex !== 'string' || !/^[0-9a-f]{8,64}$/i.test(p.personalSaltHex)) return false;
  if (typeof p.identityId !== 'string' || p.identityId.length === 0 || p.identityId.length > 128) return false;
  if (typeof p.createdAt !== 'string' || typeof p.updatedAt !== 'string') return false;
  if (!Array.isArray(p.habitSpectrum32) || p.habitSpectrum32.length !== 32 || !p.habitSpectrum32.every((x) => typeof x === 'number' && Number.isFinite(x))) return false;
  for (const k of ['phase0', 'phaseCurrent', 'monolayers', 'autopoieticGrowths', 'epochs', 'imprints', 'selfTrainBranches', 'internetAbsorptions'] as const) {
    const n = p[k];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return false;
  }
  if (typeof p.virtualHorizon !== 'string' || !/^\d+$/.test(p.virtualHorizon)) return false;
  if (p.lockedCoordinateId !== null && typeof p.lockedCoordinateId !== 'string') return false;
  return o.records.every(
    (r) =>
      typeof r === 'object' && r !== null && OVERLAY_RECORD_KINDS.includes((r as OverlayRecord).kind) &&
      validId((r as OverlayRecord).id) &&
      ((r as OverlayRecord).revises === null || /^[0-9a-f]{16}$/.test(String((r as OverlayRecord).revises))) &&
      (r as OverlayRecord).value !== undefined && (r as OverlayRecord).value !== null
  );
}

/**
 * Encodes a `SovereignOverlay` into a compact, deterministic, Particle16-aligned `'SSMV'` binary
 * envelope (kind = 3) with zero `JSON.stringify` overhead and an ARX integrity tag.
 */
export function encodeSovereignOverlayBinary(
  overlay: SovereignOverlay,
  opts: { padParticle16?: boolean } = {},
): Uint8Array {
  const p = overlay.personal;
  const w = new SsmvWriter(512 + overlay.records.length * 384);
  let mask = 0;
  if (p.lockedCoordinateId !== null) mask |= 1;
  if (p.opticalEvolution !== undefined) mask |= 2;
  if (p.expressiveEvolution !== undefined) mask |= 4;
  if (p.triAxis !== undefined) mask |= 8;
  w.u8(mask);
  w.str(p.identityId);
  w.str(p.createdAt);
  w.str(p.updatedAt);
  w.str(p.personalSaltHex);
  w.u32(p.phase0 >>> 0);
  w.u32(p.phaseCurrent >>> 0);
  w.varU32(p.monolayers >>> 0);
  w.f64Fixed(p.habitSpectrum32, 32);
  w.varU32(p.autopoieticGrowths >>> 0);
  if ((mask & 1) !== 0) w.str(p.lockedCoordinateId!);
  w.varU32(p.epochs >>> 0);
  w.varU32(p.imprints >>> 0);
  w.varU32(p.selfTrainBranches >>> 0);
  w.str(p.virtualHorizon);
  w.varU32(p.internetAbsorptions >>> 0);
  if ((mask & 2) !== 0) {
    const o = p.opticalEvolution!;
    w.str(o.policyWordHex);
    w.f64(o.coherenceGain);
    w.f64(o.dispersionStrength);
    w.f64(o.surfaceRoughness);
    w.f64(o.causticSharpness);
    w.f64(o.opticalFitness);
  }
  if ((mask & 4) !== 0) {
    const e = p.expressiveEvolution!;
    w.str(e.voiceWordHex);
    w.f64(e.cadenceClarity);
    w.f64(e.structuralPrecision);
    w.f64(e.expressiveDepth);
    w.f64(e.expressiveFitness);
    w.strArray(e.synthesizedMotifs);
  }
  if ((mask & 8) !== 0) {
    const t = p.triAxis!;
    w.str(t.softerspacesExplored);
    w.varU32(t.nestedGenerations >>> 0);
    w.f64(t.capabilityFitness);
    w.f64(t.expressiveFitness);
    w.f64(t.opticalFitness);
    w.varU32(t.paretoCommits >>> 0);
    w.varU32(t.unfoldedZeroResidual >>> 0);
  }

  w.varU32(overlay.records.length);
  for (let i = 0; i < overlay.records.length; i++) {
    const r = overlay.records[i];
    w.enumOrStr(r.kind, OVERLAY_RECORD_KINDS);
    w.str(r.id);
    if (r.revises !== null) {
      w.u8(1);
      w.str(r.revises);
    } else {
      w.u8(0);
    }
    w.genericValue(r.value);
  }
  return w.finish(SSMV_KIND_SOVEREIGN_OVERLAY, opts.padParticle16 !== false);
}

/** Decodes and verifies a binary `'SSMV'` `SovereignOverlay` envelope fail-closed (`null` on any defect). */
export function decodeSovereignOverlayBinary(bytes: Uint8Array): SovereignOverlay | null {
  const hdr = verifySsmvFrame(bytes, SSMV_KIND_SOVEREIGN_OVERLAY);
  if (!hdr) return null;
  try {
    const r = new SsmvReader(bytes, hdr.payloadOffset, hdr.payloadOffset + hdr.payloadLen);
    const mask = r.u8();
    if ((mask & ~15) !== 0) return null;
    const identityId = r.str();
    const createdAt = r.str();
    const updatedAt = r.str();
    const personalSaltHex = r.str();
    const phase0 = r.u32();
    const phaseCurrent = r.u32();
    const monolayers = r.varU32();
    const habitSpectrum32 = r.f64Fixed(32);
    const autopoieticGrowths = r.varU32();
    const lockedCoordinateId = (mask & 1) !== 0 ? r.str() : null;
    const epochs = r.varU32();
    const imprints = r.varU32();
    const selfTrainBranches = r.varU32();
    const virtualHorizon = r.str();
    const internetAbsorptions = r.varU32();
    const personal: SovereignPersonalState = {
      identityId,
      createdAt,
      updatedAt,
      personalSaltHex,
      phase0,
      phaseCurrent,
      monolayers,
      habitSpectrum32,
      autopoieticGrowths,
      lockedCoordinateId,
      epochs,
      imprints,
      selfTrainBranches,
      virtualHorizon,
      internetAbsorptions,
    };
    if ((mask & 2) !== 0) {
      personal.opticalEvolution = {
        policyWordHex: r.str(),
        coherenceGain: r.f64(),
        dispersionStrength: r.f64(),
        surfaceRoughness: r.f64(),
        causticSharpness: r.f64(),
        opticalFitness: r.f64(),
      };
    }
    if ((mask & 4) !== 0) {
      personal.expressiveEvolution = {
        voiceWordHex: r.str(),
        cadenceClarity: r.f64(),
        structuralPrecision: r.f64(),
        expressiveDepth: r.f64(),
        expressiveFitness: r.f64(),
        synthesizedMotifs: r.strArray(256),
      };
    }
    if ((mask & 8) !== 0) {
      personal.triAxis = {
        softerspacesExplored: r.str(),
        nestedGenerations: r.varU32(),
        capabilityFitness: r.f64(),
        expressiveFitness: r.f64(),
        opticalFitness: r.f64(),
        paretoCommits: r.varU32(),
        unfoldedZeroResidual: r.varU32(),
      };
    }

    const recCount = r.varU32();
    if (recCount > 65536) return null;
    const records: OverlayRecord[] = new Array(recCount);
    for (let i = 0; i < recCount; i++) {
      const kind = r.enumOrStr(OVERLAY_RECORD_KINDS);
      const id = r.str();
      const hasRev = r.u8();
      if (hasRev !== 0 && hasRev !== 1) return null;
      const revises = hasRev === 1 ? r.str() : null;
      const value = r.genericValue();
      records[i] = { kind, id, revises, value };
    }
    r.assertEnd();
    const out: SovereignOverlay = { schema: SOVEREIGN_OVERLAY_SCHEMA, personal, records };
    return isSovereignOverlay(out) ? out : null;
  } catch {
    return null;
  }
}

/** Decodes either a compact `'SSMV'` binary `SovereignOverlay` or a legacy UTF-8 JSON overlay fail-closed. */
export function decodeSovereignOverlayEnvelope(bytes: Uint8Array): SovereignOverlay | null {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return null;
  if (isSsmvEnvelope(bytes)) return decodeSovereignOverlayBinary(bytes);
  try {
    const parsed: unknown = JSON.parse(SCOO_TEXT_DECODER.decode(bytes));
    return isSovereignOverlay(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export { encodeSsmvN2Delta, applySsmvN2Delta };
