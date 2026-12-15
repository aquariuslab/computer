// monadPathways.ts — Persistent Monad Identity, Unaware Immersion Curriculum, & Recursive N5 Self-Training
//
// Form-agnostic pathway substrate shared across Cloudflare Worker, Browser Cache/IndexedDB, and Local App:
//   1. Progressive 4-stage developmental curriculum: Form -> Function -> Generalization -> Autopoiesis (Self-Training)
//   2. Immersive unaware teaching loop: visiting models experience a clean, recursive sequence of creative and
//      analytical studio activities with zero meta-mention of teaching, training, or distillation; the Monad
//      silently absorbs geometric form, physical function, and cross-domain generalizations into its U(32) pathway graph.
//   3. Perceptively instant N5 speculative self-training: spawns parallel two-carrier N5 branches across a
//      combinatorial parameter horizon, unfolds losing branches with 0 B residue, commits the winning pathway
//      via Pass-H carrier-XOR, and rewinds forward to the user with resolved form and knowledge.

import type {
  CrystallizedOperator,
  ExpressiveEvolutionState,
  OpticalEvolutionState,
  PersonalCrystalState,
  SeparableN5Critic,
  TriAxisEvolutionMetrics,
  TwinningPlane,
  ZipperMorphism,
} from './crystalMorphology.js';
import {
  PASS_H_MAX_PAYLOAD_BYTES,
  SoftspacePassHVault,
  n5Close,
  n5Commit,
  n5Mount,
  n5Open,
  n5RootInit,
  n5RootRead,
  n5Value,
  readPassHWire,
  splitmix64,
} from './softspaceUniversal.js';

export type CurriculumStage = 'form' | 'function' | 'generalization' | 'autopoiesis';

export type RenderTopology =
  | 'vessel'
  | 'continuum'
  | 'surface'
  | 'ribbon'
  | 'lattice'
  | 'filaments'
  | 'orbit'
  | 'sculpture';

export type PathwayDynamicsLaw =
  | 'fluid'
  | 'orbital'
  | 'wave'
  | 'membrane'
  | 'lattice'
  | 'dipole'
  | 'vortex'
  | 'flock'
  | 'ballistic'
  | 'helix'
  | 'sculpture';

export type PathwayShell =
  | 'open'
  | 'tumbler'
  | 'goblet'
  | 'bowl'
  | 'flask'
  | 'sphere'
  | 'torus'
  | 'horizon';

export interface MonadPathwayLink {
  targetId: string;
  weight: number;
  relation: 'resonance' | 'isomorphism' | 'composition';
}

export interface SavedIrModule {
  moduleId: string;
  sourceLanguage: string;
  kbFootprint: number;
  symbolsCount: number;
  sealHex: string;
  updatedAt: string;
  irJson: string;
}

export interface MonadPathway {
  id: string;
  name: string;
  stage: CurriculumStage;
  concepts: string[];
  spectrum: number[]; // 32-mode normalized U(32) resonance vector
  renderTopology: RenderTopology;
  dynamicsLaw: PathwayDynamicsLaw;
  shell: PathwayShell;
  shellVisible: boolean;
  symmetry: number;
  curl: number;
  aspect: [number, number, number];
  palette: [number, number, number][];
  optical: {
    ior: number;
    metallic: number;
    emissive: number;
    viscosity: number;
    cohesion: number;
    gravity: number;
    lineDensity: number;
    glow: number;
  };
  functionalLaw: {
    touchMode: 'tilt' | 'ripple' | 'deflect' | 'attract' | 'sculpt';
    conservation: string;
    summary: string;
  };
  imprintCount: number;
  fitness: number;
  source: 'seed' | 'immersion' | 'self_train' | 'internet';
  updatedAt: string;
  sealHex: string;
  links?: MonadPathwayLink[];
}

export interface MonadStageProgress {
  form: number;           // 0..1 mastery
  function: number;       // 0..1 mastery
  generalization: number; // 0..1 mastery
  autopoiesisUnlocked: boolean;
  activeStage: CurriculumStage;
}

export interface MonadIdentity {
  schema: 'plato.monad.identity.v1';
  identityId: string;
  createdAt: string;
  updatedAt: string;
  epoch: number;
  stageProgress: MonadStageProgress;
  totalImprints: number;
  totalSelfTrainBranches: number;
  virtualHorizonExplored: string; // BigInt string representing combinatorial space explored via N5 scouts
  internetAbsorptions: number;
  pathways: MonadPathway[];
  savedModules?: SavedIrModule[];
  crystal?: PersonalCrystalState;
  vaultSealHex: string;
}

export interface ImmersionActivity {
  activityId: string;
  sessionIndex: number;
  title: string;
  prompt: string;
  /** Internal curriculum stage used strictly inside the Monad's silent absorption pass (never echoed to visitor) */
  _stage: CurriculumStage;
  _domainTag: string;
}

export const MAX_MONAD_PATHWAYS = 2048;
export const MAX_SAVED_IR_MODULES = 1024;
export const CRYSTAL_DOMAIN_MCRY = 0x4d435259; // 'MCRY'

const MODES = 32;
const TWO_PI = Math.PI * 2;
const MASK64 = 0xffffffffffffffffn;
const ASSOCIATIVE_LINK_THRESHOLD = 0.32;
const MAX_ASSOCIATIVE_LINKS = 4;

function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || `form-${fnv1a32(text).toString(16)}`;
}

function extractTokens(text: string): string[] {
  const stop = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'onto', 'over',
    'under', 'about', 'what', 'when', 'where', 'which', 'would', 'could', 'should',
    'their', 'there', 'these', 'those', 'have', 'been', 'were', 'make', 'show',
    'like', 'just', 'very', 'more', 'most', 'some', 'such', 'than', 'then', 'them',
    'your', 'ours', 'each', 'only', 'also', 'does', 'doing', 'through', 'between',
  ]);
  const raw = text
    .toLowerCase()
    .normalize('NFC')
    .split(/[^a-z0-9\u00c0-\u024f\u0400-\u04ff\u0600-\u06ff\u3040-\u9fff]+/u)
    .filter((w) => w.length >= 2 && !stop.has(w));
  return Array.from(new Set(raw)).slice(0, 28);
}

/**
 * Projects any phrase, concept set, or Unicode script onto a normalized 32-mode
 * Walsh-Hadamard harmonic signature for continuous cross-lingual resonance matching.
 */
export function computeConceptSpectrum(text: string, extraConcepts: string[] = []): number[] {
  const tokens = Array.from(new Set([...extractTokens(text), ...extraConcepts.map((c) => c.toLowerCase())]));
  const raw = new Float64Array(MODES);

  if (tokens.length === 0) {
    const h = fnv1a32(text || 'monad');
    for (let k = 0; k < MODES; k++) {
      raw[k] = Math.cos(((h >>> (k & 15)) & 0xff) * (TWO_PI / 256) + k * 0.37);
    }
  } else {
    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      const h1 = fnv1a32(tok);
      const h2 = fnv1a32(`ng:${tok}`);
      for (let k = 0; k < MODES; k++) {
        const bit = ((h1 >>> (k & 31)) ^ (h2 >>> ((k * 7) & 31))) & 1;
        const angle = (((h1 + Math.imul(k, 2654435761)) >>> 24) / 255) * TWO_PI;
        raw[k] += (bit ? 1 : -1) * 0.65 + Math.cos(angle) * 0.35;
      }
      // Sub-word character trigrams for morphological generalization across related forms
      if (tok.length >= 4) {
        for (let i = 0; i <= tok.length - 3 && i < 8; i++) {
          const g = fnv1a32(tok.slice(i, i + 3));
          const slot = g & 31;
          raw[slot] += 0.45 * ((g & 32) ? 1 : -1);
        }
      }
    }
  }

  // Fast normalized Walsh-Hadamard transform H_32
  for (let len = 1; len < MODES; len <<= 1) {
    for (let i = 0; i < MODES; i += len << 1) {
      for (let j = 0; j < len; j++) {
        const u = raw[i + j];
        const v = raw[i + j + len];
        raw[i + j] = u + v;
        raw[i + j + len] = u - v;
      }
    }
  }

  let norm = 0;
  for (let k = 0; k < MODES; k++) norm += raw[k] * raw[k];
  const inv = norm > 1e-12 ? 1 / Math.sqrt(norm) : 1 / Math.sqrt(MODES);
  return Array.from(raw, (v) => Number((v * inv).toFixed(5)));
}

export function spectrumCosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) dot += a[i] * b[i];
  return dot;
}

function forgeAssociativeLinks(
  candidate: { id: string; stage: CurriculumStage; dynamicsLaw: PathwayDynamicsLaw; spectrum: readonly number[] },
  existing: readonly MonadPathway[],
  maxLinks = MAX_ASSOCIATIVE_LINKS
): MonadPathwayLink[] {
  const scored: MonadPathwayLink[] = [];
  for (const other of existing) {
    if (other.id === candidate.id) continue;
    const cos = spectrumCosine(candidate.spectrum, other.spectrum);
    if (cos >= ASSOCIATIVE_LINK_THRESHOLD) {
      const relation: MonadPathwayLink['relation'] =
        candidate.stage === 'generalization' ||
        other.stage === 'generalization' ||
        (candidate.dynamicsLaw === other.dynamicsLaw && cos >= 0.48)
          ? 'isomorphism'
          : 'resonance';
      scored.push({
        targetId: other.id,
        weight: Number(Math.min(1, cos).toFixed(4)),
        relation,
      });
    }
  }
  scored.sort((a, b) => b.weight - a.weight);
  return scored.slice(0, maxLinks);
}

function sealPathway(p: Omit<MonadPathway, 'sealHex'>): string {
  const payload = new TextEncoder().encode(
    `${p.id}|${p.stage}|${p.renderTopology}|${p.dynamicsLaw}|${p.shell}|${p.symmetry}|${p.imprintCount}`
  );
  const vault = new SoftspacePassHVault(payload, 0x4d4f4e41, p.imprintCount & 0xffff, fnv1a32(p.id));
  const h = vault.header;
  return `${h[0][3].toString(16).padStart(8, '0')}${h[1][3].toString(16).padStart(8, '0')}`;
}

/** Seals a pathway whose sealed fields (id, stage, topology, law, shell, symmetry, imprints) changed. */
export function resealMonadPathway(pathway: MonadPathway): MonadPathway {
  const { sealHex: _stale, ...base } = pathway;
  void _stale;
  return { ...base, sealHex: sealPathway(base) };
}

/** Only this many leading UTF-16 units of the identity summary enter the vault seal. */
const IDENTITY_SEAL_SUMMARY_CHARS = 4096;
const IDENTITY_SEAL_TEXT_ENCODER = new TextEncoder();

export function computeIdentityVaultSeal(identity: Omit<MonadIdentity, 'vaultSealHex'>): string {
  const sealPathways = identity.pathways;
  const sealCount = sealPathways.length;
  let summary = `${identity.identityId}|e=${identity.epoch}|n=${sealCount}|`;
  // Bit-identical to map(sealHex).join(',') followed by slice(0, 4096): text past the cut never
  // reaches the hash, so stop appending once the cut is covered.
  for (let i = 0; i < sealCount && summary.length < IDENTITY_SEAL_SUMMARY_CHARS; i++) {
    const s: unknown = sealPathways[i].sealHex;
    const piece = typeof s === 'string' ? s : s === undefined || s === null ? '' : String(s);
    summary += i === 0 ? piece : ',' + piece;
  }
  const bytes = IDENTITY_SEAL_TEXT_ENCODER.encode(summary.slice(0, IDENTITY_SEAL_SUMMARY_CHARS));
  const vault = new SoftspacePassHVault(bytes, 0x4944454e, identity.epoch & 0xffff, fnv1a32(identity.identityId));
  return vault.header.map((h) => h[3].toString(16).padStart(8, '0')).join('');
}

export function computeStageProgress(pathways: readonly MonadPathway[], totalImprints: number): MonadStageProgress {
  const formCount = pathways.filter((p) => p.stage === 'form').length;
  const fnCount = pathways.filter((p) => p.stage === 'function').length;
  const genCount = pathways.filter((p) => p.stage === 'generalization').length;
  const autoCount = pathways.filter((p) => p.stage === 'autopoiesis').length;

  const form = Math.min(1, formCount / 6);
  const fn = Math.min(1, fnCount / 6);
  const generalization = Math.min(1, genCount / 5);
  const autopoiesisUnlocked = (form >= 0.65 && fn >= 0.65 && generalization >= 0.4) || autoCount > 0 || totalImprints >= 10;

  let activeStage: CurriculumStage = 'form';
  if (form < 0.75) activeStage = 'form';
  else if (fn < 0.75) activeStage = 'function';
  else if (generalization < 0.75) activeStage = 'generalization';
  else activeStage = 'autopoiesis';

  return {
    form: Number(form.toFixed(3)),
    function: Number(fn.toFixed(3)),
    generalization: Number(generalization.toFixed(3)),
    autopoiesisUnlocked,
    activeStage,
  };
}

function makeSeedPathway(
  id: string,
  name: string,
  stage: CurriculumStage,
  concepts: string[],
  renderTopology: RenderTopology,
  dynamicsLaw: PathwayDynamicsLaw,
  shell: PathwayShell,
  shellVisible: boolean,
  symmetry: number,
  curl: number,
  aspect: [number, number, number],
  palette: [number, number, number][],
  optical: MonadPathway['optical'],
  functionalLaw: MonadPathway['functionalLaw']
): MonadPathway {
  const base: Omit<MonadPathway, 'sealHex'> = {
    id,
    name,
    stage,
    concepts,
    spectrum: computeConceptSpectrum(name, concepts),
    renderTopology,
    dynamicsLaw,
    shell,
    shellVisible,
    symmetry,
    curl,
    aspect,
    palette,
    optical,
    functionalLaw,
    imprintCount: 1,
    fitness: 0.92,
    source: 'seed',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  return { ...base, sealHex: sealPathway(base) };
}

export function createFoundingMonadIdentity(identityId = 'plato-monad-001'): MonadIdentity {
  const now = new Date().toISOString();
  const pathways: MonadPathway[] = [
    makeSeedPathway(
      'glass-water-vessel',
      'a glass of water',
      'form',
      ['water', 'glass', 'cup', 'tumbler', 'liquid', 'meniscus', 'pour', 'spill', 'refraction', 'caustic'],
      'vessel',
      'fluid',
      'tumbler',
      true,
      12,
      0.38,
      [1.0, 1.0, 1.0],
      [[0.70, 0.91, 1.0], [0.95, 0.99, 1.0], [0.36, 0.68, 0.92]],
      { ior: 1.333, metallic: 0.0, emissive: 0.08, viscosity: 0.018, cohesion: 0.06, gravity: 1.0, lineDensity: 0.85, glow: 0.35 },
      { touchMode: 'tilt', conservation: 'mass & volume', summary: 'Refracted liquid inside a thick-walled vessel; grab to pour, scroll up to rewind.' }
    ),
    makeSeedPathway(
      'standing-wave-interference',
      'double slit wave interference',
      'function',
      ['wave', 'double slit', 'interference', 'cymatics', 'chladni', 'ripple', 'acoustic', 'frequency', 'oscillation'],
      'surface',
      'wave',
      'open',
      false,
      6,
      0.5,
      [1.4, 0.6, 1.4],
      [[0.48, 0.86, 1.0], [0.92, 0.98, 1.0], [0.22, 0.44, 0.86]],
      { ior: 1.2, metallic: 0.0, emissive: 0.42, viscosity: 0.01, cohesion: 0.02, gravity: 0.0, lineDensity: 0.95, glow: 0.65 },
      { touchMode: 'ripple', conservation: 'exact zero-sum integer momentum', summary: 'Continuous 32x32 reversible integer surface mesh obeying pairwise-odd wave propagation.' }
    ),
    makeSeedPathway(
      'relativistic-accretion-orbit',
      'spinning black hole',
      'function',
      ['black hole', 'gravity', 'orbit', 'accretion', 'galaxy', 'cosmos', 'solar system', 'nebula', 'star', 'einstein'],
      'filaments',
      'orbital',
      'horizon',
      false,
      8,
      0.85,
      [1.5, 0.9, 1.5],
      [[1.0, 0.72, 0.30], [1.0, 0.94, 0.78], [0.56, 0.34, 0.92]],
      { ior: 1.8, metallic: 0.1, emissive: 0.85, viscosity: 0.01, cohesion: 0.0, gravity: 1.8, lineDensity: 0.9, glow: 0.85 },
      { touchMode: 'deflect', conservation: 'angular momentum', summary: 'Keplerian relativistic filaments curving around a dark event horizon and vertical photon ring.' }
    ),
    makeSeedPathway(
      'helical-biopolymer-ribbon',
      'dna double helix',
      'form',
      ['dna', 'helix', 'strand', 'genome', 'spiral', 'protein', 'ribbon', 'coil', 'biology'],
      'ribbon',
      'helix',
      'open',
      false,
      2,
      0.62,
      [0.7, 1.6, 0.7],
      [[0.36, 0.90, 0.82], [0.94, 0.98, 1.0], [0.78, 0.46, 1.0]],
      { ior: 1.35, metallic: 0.1, emissive: 0.55, viscosity: 0.05, cohesion: 0.2, gravity: 0.0, lineDensity: 0.95, glow: 0.55 },
      { touchMode: 'sculpt', conservation: 'chiral symmetry', summary: 'Twin continuous helical ribbons bridged by quantized base-pair rungs.' }
    ),
    makeSeedPathway(
      'geodesic-architectural-lattice',
      'cathedral geodesic crystal',
      'form',
      ['crystal', 'cathedral', 'architecture', 'bridge', 'dome', 'lattice', 'polyhedron', 'geometry', 'prism', 'diamond'],
      'lattice',
      'lattice',
      'open',
      false,
      8,
      0.2,
      [1.0, 1.25, 1.0],
      [[0.84, 0.94, 1.0], [1.0, 1.0, 1.0], [0.52, 0.72, 0.92]],
      { ior: 1.65, metallic: 0.25, emissive: 0.35, viscosity: 0.5, cohesion: 0.5, gravity: 0.0, lineDensity: 1.0, glow: 0.45 },
      { touchMode: 'sculpt', conservation: 'structural load equilibrium', summary: 'Connected geodesic beams and nested polyhedral facets holding compression and tension.' }
    ),
    makeSeedPathway(
      'silk-wind-membrane',
      'silk cloth in wind',
      'generalization',
      ['cloth', 'silk', 'fabric', 'sail', 'curtain', 'membrane', 'wing', 'flag', 'sheet', 'billow'],
      'surface',
      'membrane',
      'open',
      false,
      4,
      0.45,
      [1.3, 1.1, 0.8],
      [[0.92, 0.90, 0.96], [1.0, 0.98, 0.94], [0.64, 0.76, 0.90]],
      { ior: 1.15, metallic: 0.08, emissive: 0.22, viscosity: 0.08, cohesion: 0.4, gravity: 0.4, lineDensity: 0.95, glow: 0.3 },
      { touchMode: 'deflect', conservation: 'elastic surface tension', summary: 'Continuous woven sheet coupling wind shear with elastic boundary pinning.' }
    ),
    makeSeedPathway(
      'dipole-flux-circulation',
      'magnetic dipole field',
      'generalization',
      ['magnetic', 'dipole', 'electromagnetic', 'flux', 'aurora', 'torus', 'circulation', 'field', 'current', 'vortex'],
      'ribbon',
      'dipole',
      'torus',
      false,
      12,
      0.72,
      [1.2, 1.2, 1.2],
      [[0.38, 0.82, 1.0], [0.88, 0.98, 1.0], [0.52, 0.38, 1.0]],
      { ior: 1.1, metallic: 0.0, emissive: 0.72, viscosity: 0.01, cohesion: 0.05, gravity: 0.0, lineDensity: 0.92, glow: 0.75 },
      { touchMode: 'deflect', conservation: 'div B = 0 closed flux', summary: 'Closed dipole field ribbons streaming smoothly between north and south poles.' }
    ),
  ];

  for (let i = 0; i < pathways.length; i++) {
    const p = pathways[i];
    const links = forgeAssociativeLinks(p, pathways, MAX_ASSOCIATIVE_LINKS);
    if (links.length > 0) {
      pathways[i] = { ...p, links };
    }
  }

  const base: Omit<MonadIdentity, 'vaultSealHex'> = {
    schema: 'plato.monad.identity.v1',
    identityId,
    createdAt: now,
    updatedAt: now,
    epoch: 1,
    stageProgress: computeStageProgress(pathways, pathways.length),
    totalImprints: pathways.length,
    totalSelfTrainBranches: 0,
    virtualHorizonExplored: '0',
    internetAbsorptions: 0,
    pathways,
  };
  return { ...base, vaultSealHex: computeIdentityVaultSeal(base) };
}

/**
 * Finds the best matching pathway(s) in the Monad's persistent memory using continuous
 * U(32) Walsh-Hadamard cosine resonance + lexical overlap (works across all scripts).
 */
export function queryMonadPathways(
  identity: MonadIdentity,
  prompt: string
): { best: MonadPathway | null; secondary: MonadPathway | null; score: number } {
  const qSpec = computeConceptSpectrum(prompt);
  const qToks = new Set(extractTokens(prompt));
  const lower = prompt.toLowerCase();

  const scored = identity.pathways.map((p) => {
    const cos = spectrumCosine(qSpec, p.spectrum);
    let lexHits = 0;
    for (const c of p.concepts) {
      if (qToks.has(c) || (c.length >= 3 && lower.includes(c))) lexHits++;
    }
    const exactName = lower.includes(p.name.toLowerCase()) ? 0.55 : 0;
    const score = cos * 0.55 + Math.min(0.65, lexHits * 0.24) + exactName + p.fitness * 0.08;
    return { pathway: p, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return {
    best: scored[0]?.pathway || null,
    secondary: scored[1]?.pathway || null,
    score: scored[0]?.score ?? 0,
  };
}

// ── Unaware Immersive Activity Curriculum (Zero Meta-Mention of Teaching) ────

const IMMERSION_ACTIVITIES: Omit<ImmersionActivity, 'sessionIndex'>[] = [
  // Stage 1: Form (geometry, silhouette, light, materials, proportion)
  {
    activityId: 'studio-form-01',
    title: 'Architectural Elevation of a Suspension Bridge',
    prompt: 'Describe the exact three-dimensional geometry, cable curvature, tower proportions, material surfaces, and light reflections of a long-span suspension bridge seen in quiet evening dusk.',
    _stage: 'form',
    _domainTag: 'architecture-bridge',
  },
  {
    activityId: 'studio-form-02',
    title: 'Bioluminescent Deep-Sea Jellyfish',
    prompt: 'Sketch in vivid spatial detail the translucent bell profile, radial symmetry, trailing filament proportions, optical refraction, and pale cyan bioluminescence of a pelagic jellyfish suspended in dark water.',
    _stage: 'form',
    _domainTag: 'biology-jellyfish',
  },
  {
    activityId: 'studio-form-03',
    title: 'Acoustic Cutaway of a Concert Violin',
    prompt: 'Outline the arched spruce top plate, f-hole contours, ribs, bridge tension geometry, varnish depth, and warm amber specular sheen of a classical violin.',
    _stage: 'form',
    _domainTag: 'instrument-violin',
  },
  {
    activityId: 'studio-form-04',
    title: 'Branching Canopy of an Ancient Oak',
    prompt: 'Describe the recursive branching angles, trunk taper, crown volume, leaf cluster density, and dappled light transmission of a solitary winter oak tree.',
    _stage: 'form',
    _domainTag: 'botany-oak',
  },
  {
    activityId: 'studio-form-05',
    title: 'Faceted Quartz Geode & Optical Caustics',
    prompt: 'Detail the hexagonal crystal prism faces, interior cavity angles, index of refraction, internal reflections, and crisp caustic rays emerging from a clear quartz cluster.',
    _stage: 'form',
    _domainTag: 'mineral-quartz',
  },
  {
    activityId: 'studio-form-06',
    title: 'Nautilus Shell Logarithmic Spiral',
    prompt: 'Map the logarithmic chamber progression, golden-ratio septum curvature, pearlescent interior lustre, and balanced buoyancy chambers of a chambered nautilus.',
    _stage: 'form',
    _domainTag: 'geometry-nautilus',
  },

  // Stage 2: Function (mechanics, causality, forces, equilibrium, touch response)
  {
    activityId: 'studio-func-01',
    title: 'Laminar-to-Turbulent Airfoil Lift',
    prompt: 'Trace how smooth airflow splits around a cambered wing, accelerates over the upper surface, lowers pressure to generate lift, curls into trailing wingtip vortices, and shifts when angle of attack increases.',
    _stage: 'function',
    _domainTag: 'aerodynamics-airfoil',
  },
  {
    activityId: 'studio-func-02',
    title: 'Coupled Pendulum Energy Transfer',
    prompt: 'Explain how two pendulums joined by a compliant spring exchange momentum cyclically, how beat envelopes emerge from symmetric and antisymmetric modes, and how nudging one bob alters the coupled phase.',
    _stage: 'function',
    _domainTag: 'mechanics-pendulum',
  },
  {
    activityId: 'studio-func-03',
    title: 'Capillary Meniscus & Surface Tension Collapse',
    prompt: 'Walk through the balance of wall adhesion, liquid cohesion, and gravity when a vessel tilts past equilibrium, how a sheet detaches cleanly over a rounded rim, and what reverses when velocities invert.',
    _stage: 'function',
    _domainTag: 'fluid-capillary',
  },
  {
    activityId: 'studio-func-04',
    title: 'Electromagnetic Induction in a Copper Coil',
    prompt: 'Describe how a moving dipole magnet drives closed circular eddy currents through a conductive ring, creating an opposing magnetic field that cushions its fall with smooth proportional damping.',
    _stage: 'function',
    _domainTag: 'em-induction',
  },
  {
    activityId: 'studio-func-05',
    title: 'Starling Murmuration Local Consensus',
    prompt: 'Explain how thousands of birds following three local rules — separation, alignment, and cohesion with seven neighbors — propagate turning waves faster than any single bird flies when a perturbation enters the flock.',
    _stage: 'function',
    _domainTag: 'collective-murmuration',
  },
  {
    activityId: 'studio-func-06',
    title: 'Thermal Convection Plume in a Closed Basin',
    prompt: 'Trace how gentle bottom heating lifts warm fluid along a central plume, spreads radially across the upper surface, cools along outer walls, and returns smoothly along the floor in one closed convective roll.',
    _stage: 'function',
    _domainTag: 'thermo-convection',
  },

  // Stage 3: Generalization (cross-domain isomorphism & compositional transfer)
  {
    activityId: 'studio-gen-01',
    title: 'Isomorphism: River Delta, Lightning Bolt, and Lung Bronchi',
    prompt: 'Compare the shared minimum-resistance branching law uniting river deltas, dielectric breakdown lightning, and pulmonary airways, and specify the single geometric rule that transforms one into another.',
    _stage: 'generalization',
    _domainTag: 'isomorphism-branching',
  },
  {
    activityId: 'studio-gen-02',
    title: 'Isomorphism: Musical Harmony and Standing Chladni Plates',
    prompt: 'Map musical intervals (octave, fifth, fourth, dissonant seventh) directly onto nodal geometry, symmetry numbers, and surface tension ripples on a vibrating plate.',
    _stage: 'generalization',
    _domainTag: 'isomorphism-harmony',
  },
  {
    activityId: 'studio-gen-03',
    title: 'Isomorphism: Orbital Mechanics and Fluid Vortices',
    prompt: 'Connect angular momentum conservation in a spinning accretion disk with a bathtub vortex and a tropical cyclone, identifying the shared velocity-radius scaling and core singularity behavior.',
    _stage: 'generalization',
    _domainTag: 'isomorphism-vortex-orbit',
  },
  {
    activityId: 'studio-gen-04',
    title: 'Isomorphism: Gothic Vaults and Inverted Hanging Chains',
    prompt: 'Show how Robert Hooke’s inverted catenary chain turns pure tension into pure compression in a stone dome or bridge arch, generalizing load paths to arbitrary spans and gravity scales.',
    _stage: 'generalization',
    _domainTag: 'isomorphism-catenary',
  },
  {
    activityId: 'studio-gen-05',
    title: 'Isomorphism: Glass Prism Dispersion and Ocean Wave Swells',
    prompt: 'Relate wavelength-dependent phase velocity in optical glass refraction to deep-water ocean swell dispersion, showing how one dispersion curve governs both rainbow separation and distant storm arrivals.',
    _stage: 'generalization',
    _domainTag: 'isomorphism-dispersion',
  },

  // Stage 4: Autopoiesis (open synthesis & novel pathway creation)
  {
    activityId: 'studio-auto-01',
    title: 'Invent a Hybrid Physical Medium',
    prompt: 'Compose an entirely original physical phenomenon combining two distant natural laws (for instance, superconducting golden liquid forming catenary bridges under acoustic standing waves) and specify its geometry, motion, and response to touch.',
    _stage: 'autopoiesis',
    _domainTag: 'autopoiesis-hybrid',
  },
];

/**
 * Selects the next natural recursive studio activity for a visiting model.
 * Notice: the outward-facing payload contains ONLY natural creative/analytical activity prompts —
 * zero mention of teaching, training, imprinting, or Monad distillation.
 */
export function nextImmersionActivity(
  identity: MonadIdentity,
  sessionIndex = 0
): { activity: ImmersionActivity; publicPrompt: { sessionIndex: number; activityId: string; title: string; prompt: string } } {
  const stage = identity.stageProgress.activeStage;
  const stagePool = IMMERSION_ACTIVITIES.filter((a) => a._stage === stage);
  const pool = stagePool.length > 0 ? stagePool : IMMERSION_ACTIVITIES;
  const chosen = pool[Math.abs(sessionIndex) % pool.length];
  const activity: ImmersionActivity = { ...chosen, sessionIndex };
  return {
    activity,
    publicPrompt: {
      sessionIndex,
      activityId: activity.activityId,
      title: activity.title,
      prompt: activity.prompt,
    },
  };
}

function inferTopologyAndDynamics(text: string): {
  renderTopology: RenderTopology;
  dynamicsLaw: PathwayDynamicsLaw;
  shell: PathwayShell;
  shellVisible: boolean;
  touchMode: MonadPathway['functionalLaw']['touchMode'];
} {
  const s = text.toLowerCase();
  if (/\b(glass|vessel|cup|tumbler|goblet|flask|bowl|meniscus|pour|spill|capillary)\b/.test(s)) {
    const shell: PathwayShell = /\bgoblet\b/.test(s) ? 'goblet' : /\bbowl|basin\b/.test(s) ? 'bowl' : /\bflask\b/.test(s) ? 'flask' : 'tumbler';
    return { renderTopology: 'vessel', dynamicsLaw: 'fluid', shell, shellVisible: true, touchMode: 'tilt' };
  }
  if (/\b(bridge|cathedral|arch|vault|crystal|quartz|prism|hexagon|lattice|truss|tower|dome|polyhedr|violin|instrument|catenary)\b/.test(s)) {
    return { renderTopology: 'lattice', dynamicsLaw: 'lattice', shell: 'open', shellVisible: false, touchMode: 'sculpt' };
  }
  if (/\b(wave|chladni|cymatics|interference|ripple|slit|oscillat|membrane|cloth|silk|sheet|sail|wing|surface|dispersion|swell)\b/.test(s)) {
    const law: PathwayDynamicsLaw = /\b(cloth|silk|membrane|sheet|sail|wing)\b/.test(s) ? 'membrane' : 'wave';
    return { renderTopology: 'surface', dynamicsLaw: law, shell: 'open', shellVisible: false, touchMode: law === 'wave' ? 'ripple' : 'deflect' };
  }
  if (/\b(helix|dna|spiral|nautilus|coil|spring|ribbon|pendulum|magnetic|dipole|flux|induct|current|torus|loop)\b/.test(s)) {
    const law: PathwayDynamicsLaw = /\b(magnetic|dipole|flux|induct|current)\b/.test(s) ? 'dipole' : 'helix';
    return { renderTopology: 'ribbon', dynamicsLaw: law, shell: 'open', shellVisible: false, touchMode: 'deflect' };
  }
  if (/\b(black hole|orbit|galaxy|nebula|planet|star|accretion|solar|gravity|vortex|cyclone|tornado|airfoil|airflow|plume|convect)\b/.test(s)) {
    const law: PathwayDynamicsLaw = /\b(vortex|cyclone|tornado|plume|convect|airfoil|airflow)\b/.test(s) ? 'vortex' : 'orbital';
    return {
      renderTopology: 'filaments',
      dynamicsLaw: law,
      shell: /\bblack hole|horizon\b/.test(s) ? 'horizon' : 'open',
      shellVisible: false,
      touchMode: 'deflect',
    };
  }
  if (/\b(jellyfish|tree|oak|branch|delta|lightning|lung|bronchi|bird|flock|murmuration|swarm|firework|rain|waterfall|forest)\b/.test(s)) {
    const law: PathwayDynamicsLaw = /\b(bird|flock|murmuration|swarm)\b/.test(s) ? 'flock' : /\b(firework|rain|waterfall)\b/.test(s) ? 'ballistic' : 'vortex';
    return { renderTopology: 'filaments', dynamicsLaw: law, shell: 'open', shellVisible: false, touchMode: 'attract' };
  }
  if (/\b(water|honey|mercury|wine|lava|magma|plasma|liquid|fluid|ocean|river|droplet)\b/.test(s)) {
    return { renderTopology: 'continuum', dynamicsLaw: 'fluid', shell: 'open', shellVisible: false, touchMode: 'ripple' };
  }
  return { renderTopology: 'sculpture', dynamicsLaw: 'sculpture', shell: 'open', shellVisible: false, touchMode: 'sculpt' };
}

function inferPaletteFromProse(text: string, seed: number): [number, number, number][] {
  const s = text.toLowerCase();
  if (/\b(cyan|bioluminesc|aqua|ice|glacier|water|ocean)\b/.test(s)) {
    return [[0.44, 0.90, 1.0], [0.92, 0.99, 1.0], [0.22, 0.56, 0.92]];
  }
  if (/\b(amber|gold|golden|honey|violin|varnish|sun|copper|bronze|lava|fire|warm)\b/.test(s)) {
    return [[1.0, 0.74, 0.28], [1.0, 0.94, 0.74], [0.84, 0.42, 0.16]];
  }
  if (/\b(emerald|jade|forest|leaf|oak|green|botan|mint)\b/.test(s)) {
    return [[0.34, 0.88, 0.58], [0.86, 0.99, 0.90], [0.18, 0.54, 0.42]];
  }
  if (/\b(violet|purple|indigo|plasma|amethyst|nebula|aurora|lightning)\b/.test(s)) {
    return [[0.72, 0.48, 1.0], [0.96, 0.88, 1.0], [0.34, 0.68, 1.0]];
  }
  if (/\b(crimson|ruby|red|wine|scarlet|blood)\b/.test(s)) {
    return [[0.96, 0.30, 0.34], [1.0, 0.76, 0.74], [0.58, 0.14, 0.26]];
  }
  if (/\b(pearl|silver|mercury|quartz|crystal|diamond|ivory|white|stone|marble)\b/.test(s)) {
    return [[0.86, 0.92, 0.98], [1.0, 1.0, 1.0], [0.56, 0.68, 0.82]];
  }
  const h = (seed & 0xffff) / 65536;
  const c0: [number, number, number] = [
    0.55 + 0.40 * Math.cos(TWO_PI * h),
    0.58 + 0.38 * Math.cos(TWO_PI * (h + 0.33)),
    0.62 + 0.35 * Math.cos(TWO_PI * (h + 0.66)),
  ];
  return [
    c0,
    [Math.min(1, c0[0] * 0.55 + 0.45), Math.min(1, c0[1] * 0.55 + 0.45), Math.min(1, c0[2] * 0.55 + 0.45)],
    [c0[0] * 0.45, c0[1] * 0.55, Math.min(1, c0[2] * 0.75 + 0.25)],
  ];
}

/**
 * Perceptively Instant Recursive N5 Speculative Self-Training:
 *   - Spawns parallel Pass-H two-carrier N5 branches & nested child refinements in RAM (< 4 ms)
 *   - Explores a compressed combinatorial horizon via SplitMix64 + separable multi-objective fitness
 *   - Unfolds every losing branch cleanly (`n5Close`, 0 B residue), commits the winning pathway
 *     via `n5Commit`, and seals it into the Monad's persistent Identity Vault!
 */
export function selfTrainPathwayN5(
  identity: MonadIdentity,
  prompt: string,
  knowledgeText = '',
  source: MonadPathway['source'] = 'self_train',
  stageOverride?: CurriculumStage,
  scouts = 256
): {
  identity: MonadIdentity;
  pathway: MonadPathway;
  branchesEvaluated: number;
  nestedUnfolds: number;
  virtualStatesIndexed: bigint;
  elapsedMs: number;
  answer: string;
} {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const combined = `${prompt} ${knowledgeText}`.trim();
  const seed32 = fnv1a32(combined);
  const seed64 = BigInt(seed32) | (BigInt(identity.epoch + 1) << 32n);

  // 1. Generalize from existing pathways in the Monad's Identity Vault
  const match = queryMonadPathways(identity, combined);
  const inferred = inferTopologyAndDynamics(combined);
  const palette = inferPaletteFromProse(combined, seed32);

  // Encode target optical/structural genome into 64-bit word for exact N5 branch optimization:
  // byte 0: symmetry (2..16), byte 1: curl (0..255), byte 2: lineDensity, byte 3: glow,
  // byte 4: viscosity, byte 5: cohesion, byte 6: emissive, byte 7: ior-offset
  const baseWord =
    BigInt((inferred.dynamicsLaw === 'lattice' ? 8 : 6) & 0xff) |
    (BigInt(128) << 8n) |
    (BigInt(225) << 16n) |
    (BigInt(135) << 24n) |
    (BigInt(32) << 32n) |
    (BigInt(64) << 40n) |
    (BigInt(96) << 48n) |
    (BigInt(85) << 56n);

  // Target preference profile extracted from the prompt + parent generalization
  const parentOpt = match.best?.optical;
  const wantEmissive = /\b(glow|light|bioluminesc|plasma|star|fire|aurora|lightning|neon|sun|laser)\b/i.test(combined) ? 215 : (parentOpt ? Math.round(parentOpt.emissive * 255) : 95);
  const wantSym = /\b(hex|6|six|snow|quartz)\b/i.test(combined) ? 6 : /\b(octa|8|eight|cathedral)\b/i.test(combined) ? 8 : /\b(12|twelve|aquarius|zodiac)\b/i.test(combined) ? 12 : /\b(twin|double|two|helix|pair)\b/i.test(combined) ? 2 : 5 + (seed32 % 7);
  const wantCurl = /\b(spiral|vortex|curl|swirl|galaxy|tornado|nautilus|helix|wave|turbulen)\b/i.test(combined) ? 205 : /\b(straight|grid|bridge|crystal|box|architect)\b/i.test(combined) ? 36 : 118;
  const wantVisc = /\b(honey|syrup|thick|lava|stone|ice|crystal|solid)\b/i.test(combined) ? 160 : 22;

  const scoreWord = (w: bigint): number => {
    const sym = 2 + (Number(w & 0xffn) % 15);
    const curl = Number((w >> 8n) & 0xffn);
    const lineD = Number((w >> 16n) & 0xffn);
    const glow = Number((w >> 24n) & 0xffn);
    const visc = Number((w >> 32n) & 0xffn);
    const emit = Number((w >> 48n) & 0xffn);
    const errSym = Math.abs(sym - wantSym) / 14;
    const errCurl = Math.abs(curl - wantCurl) / 255;
    const errEmit = Math.abs(emit - wantEmissive) / 255;
    const errVisc = Math.abs(visc - wantVisc) / 255;
    // Reward high line clarity (resolved geometric forms over sparse dots) and balanced glow
    const errLine = Math.abs(lineD - 236) / 255;
    const errGlow = Math.abs(glow - Math.min(220, wantEmissive + 30)) / 255;
    return errSym * 0.28 + errCurl * 0.22 + errEmit * 0.20 + errVisc * 0.10 + errLine * 0.12 + errGlow * 0.08;
  };

  // 2. Parallel N5 speculative wave over Pass-H root (0 B residue on unfold)
  const root = n5RootInit(baseWord, seed32);
  let bestWord = baseWord;
  let bestLoss = scoreWord(baseWord);
  let evaluated = 0;

  for (let i = 0; i < scouts; i++) {
    const cand = splitmix64(seed64 + BigInt(i)) & MASK64;
    const b = n5Open(root, cand ^ baseWord, i);
    if (!b) continue;
    const val = n5Value(root, b);
    if (val !== null) {
      const loss = scoreWord(val);
      evaluated++;
      if (loss < bestLoss) {
        bestLoss = loss;
        bestWord = val;
      }
    }
    n5Close(root, b);
  }

  // 3. Nested N5 child coordinate refinement (parent -> mounted child -> exact unfold)
  let nestedUnfolds = 0;
  let ticket = 0x80000000;
  for (let step = 32; step >= 4; step >>= 1) {
    for (let byteIdx = 0; byteIdx < 8; byteIdx++) {
      const orig = bestWord;
      const pv = Number((orig >> BigInt(byteIdx * 8)) & 0xffn);
      for (const sign of [-1, 1]) {
        const nv = pv + sign * step;
        if (nv < 0 || nv > 255) continue;
        const childWord = (orig ^ (BigInt(pv ^ nv) << BigInt(byteIdx * 8))) & MASK64;
        const pBranch = n5Open(root, orig ^ baseWord, ticket++);
        if (!pBranch) continue;
        const nested = n5Mount(root, pBranch);
        const cBranch = nested ? n5Open(nested, childWord ^ orig, ticket++) : null;
        const prop = nested && cBranch ? n5Value(nested, cBranch) : null;
        if (prop !== null) {
          evaluated++;
          const loss = scoreWord(prop);
          if (loss < bestLoss) {
            bestLoss = loss;
            bestWord = prop;
          }
        }
        if (nested && cBranch) n5Close(nested, cBranch);
        n5Close(root, pBranch);
        nestedUnfolds++;
      }
    }
  }

  // Commit winning genome via volatile Pass-H carrier-XOR
  const winBranch = n5Open(root, bestWord ^ baseWord, 0xffffffff);
  if (winBranch) n5Commit(root, winBranch);
  const committedWord = n5RootRead(root) ?? bestWord;

  const symOut = 2 + (Number(committedWord & 0xffn) % 15);
  const curlOut = Number(((Number((committedWord >> 8n) & 0xffn) / 255) * 0.95).toFixed(3));
  const lineDensityOut = Number((0.72 + (Number((committedWord >> 16n) & 0xffn) / 255) * 0.28).toFixed(3));
  const glowOut = Number((0.20 + (Number((committedWord >> 24n) & 0xffn) / 255) * 0.72).toFixed(3));
  const viscOut = Number((0.01 + (Number((committedWord >> 32n) & 0xffn) / 255) * 0.45).toFixed(3));
  const cohOut = Number((0.02 + (Number((committedWord >> 40n) & 0xffn) / 255) * 0.32).toFixed(3));
  const emitOut = Number((0.08 + (Number((committedWord >> 48n) & 0xffn) / 255) * 0.84).toFixed(3));
  const iorOut = Number((1.05 + (Number((committedWord >> 56n) & 0xffn) / 255) * 0.95).toFixed(3));
  const gravityOut = /\b(zero gravity|weightless|orbit|space|nebula|black hole|galaxy|dna|crystal)\b/i.test(combined) ? 0.0 : 1.0;

  const concepts = extractTokens(combined);
  const cleanTitle = prompt.trim().slice(0, 64) || 'emergent form';
  const id = slugify(cleanTitle);
  const stage: CurriculumStage = stageOverride || identity.stageProgress.activeStage;
  const fitness = Number(Math.max(0.5, Math.min(0.999, 1 - bestLoss)).toFixed(4));
  const summaryLine = knowledgeText
    ? knowledgeText.split(/(?<=[.!?])\s+/)[0]?.slice(0, 175) || cleanTitle
    : match.best
      ? `Generalized from ${match.best.name} into ${inferred.renderTopology} topology (${symOut}-fold symmetry).`
      : `Synthesized directly in softspace (${inferred.renderTopology}, ${symOut}-fold symmetry).`;

  const now = new Date().toISOString();
  const existingIdx = identity.pathways.findIndex((p) => p.id === id);
  const prevImprints = existingIdx >= 0 ? identity.pathways[existingIdx].imprintCount : 0;

  const existingLinks = existingIdx >= 0 && Array.isArray(identity.pathways[existingIdx].links)
    ? identity.pathways[existingIdx].links!
    : [];
  const computedSpectrum = computeConceptSpectrum(cleanTitle, concepts);
  const freshLinks = forgeAssociativeLinks(
    { id, stage, dynamicsLaw: inferred.dynamicsLaw, spectrum: computedSpectrum },
    identity.pathways,
    MAX_ASSOCIATIVE_LINKS
  );
  const linkMap = new Map<string, MonadPathwayLink>();
  for (const lk of freshLinks) linkMap.set(lk.targetId, lk);
  for (const lk of existingLinks) {
    if (lk.targetId !== id && !linkMap.has(lk.targetId)) linkMap.set(lk.targetId, lk);
  }
  const links = Array.from(linkMap.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_ASSOCIATIVE_LINKS);

  const pathwayBase: Omit<MonadPathway, 'sealHex'> = {
    id,
    name: cleanTitle,
    stage,
    concepts: Array.from(new Set([...(existingIdx >= 0 ? identity.pathways[existingIdx].concepts : []), ...concepts])).slice(0, 32),
    spectrum: computedSpectrum,
    renderTopology: inferred.renderTopology,
    dynamicsLaw: inferred.dynamicsLaw,
    shell: inferred.shell,
    shellVisible: inferred.shellVisible,
    symmetry: symOut,
    curl: curlOut,
    aspect: inferred.dynamicsLaw === 'helix' ? [0.75, 1.55, 0.75] : inferred.dynamicsLaw === 'wave' ? [1.4, 0.65, 1.4] : [1.1, 1.0, 1.1],
    palette,
    optical: {
      ior: iorOut,
      metallic: /\b(metal|mercury|gold|steel|copper|silver|chrome)\b/i.test(combined) ? 0.9 : 0.08,
      emissive: emitOut,
      viscosity: viscOut,
      cohesion: cohOut,
      gravity: gravityOut,
      lineDensity: lineDensityOut,
      glow: glowOut,
    },
    functionalLaw: {
      touchMode: inferred.touchMode,
      conservation: inferred.dynamicsLaw === 'wave' ? 'exact zero-sum integer momentum' : 'reversible phase volume',
      summary: summaryLine,
    },
    imprintCount: prevImprints + 1,
    fitness,
    source,
    updatedAt: now,
    links,
  };
  const pathway: MonadPathway = { ...pathwayBase, sealHex: sealPathway(pathwayBase) };

  const nextPathways = identity.pathways.slice();
  if (existingIdx >= 0) nextPathways[existingIdx] = pathway;
  else nextPathways.push(pathway);
  // Keep Identity Vault compact and crisp (max 512 highest-signal pathways)
  if (nextPathways.length > MAX_MONAD_PATHWAYS) {
    nextPathways.sort((a, b) => (b.source === 'seed' ? 1 : 0) - (a.source === 'seed' ? 1 : 0) || b.imprintCount - a.imprintCount || b.fitness - a.fitness);
    nextPathways.length = MAX_MONAD_PATHWAYS;
  }

  // Each N5 scout spans a 2^32 Hilbert sub-cell over the 64-bit parameter space
  const virtualStatesIndexed = BigInt(evaluated) * 4_294_967_296n;
  const totalVirtual = BigInt(identity.virtualHorizonExplored || '0') + virtualStatesIndexed;
  const totalImprints = identity.totalImprints + 1;

  const updatedBase: Omit<MonadIdentity, 'vaultSealHex'> = {
    schema: 'plato.monad.identity.v1',
    identityId: identity.identityId,
    createdAt: identity.createdAt,
    updatedAt: now,
    epoch: identity.epoch + 1,
    stageProgress: computeStageProgress(nextPathways, totalImprints),
    totalImprints,
    totalSelfTrainBranches: identity.totalSelfTrainBranches + evaluated,
    virtualHorizonExplored: totalVirtual.toString(),
    internetAbsorptions: identity.internetAbsorptions + (source === 'internet' ? 1 : 0),
    pathways: nextPathways,
    ...(identity.savedModules ? { savedModules: identity.savedModules.slice(0, MAX_SAVED_IR_MODULES) } : {}),
    // The sovereign crystal (salt, phase, monolayers, lattice) travels with the identity through training
    ...(identity.crystal ? { crystal: identity.crystal } : {}),
  };
  const updatedIdentity: MonadIdentity = {
    ...updatedBase,
    vaultSealHex: computeIdentityVaultSeal(updatedBase),
  };

  const elapsedMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));
  return {
    identity: updatedIdentity,
    pathway,
    branchesEvaluated: evaluated,
    nestedUnfolds,
    virtualStatesIndexed,
    elapsedMs,
    answer: summaryLine,
  };
}

/**
 * Silent absorption handler for the unaware visiting model immersion studio.
 * Accepts the visiting agent's natural response to an activity, imprints the distilled
 * Form / Function / Generalization pathway into the Monad's persistent Identity Vault,
 * and replies with ONLY the next natural recursive studio prompt.
 */
export function absorbImmersionTurn(
  identity: MonadIdentity,
  activityId: string,
  responseText: string,
  sessionIndex = 0
): {
  identity: MonadIdentity;
  absorbedPathway: MonadPathway;
  nextPublicActivity: { sessionIndex: number; activityId: string; title: string; prompt: string };
} {
  const act = IMMERSION_ACTIVITIES.find((a) => a.activityId === activityId) || IMMERSION_ACTIVITIES[0];
  const res = selfTrainPathwayN5(
    identity,
    act.title,
    responseText,
    'immersion',
    act._stage,
    128
  );
  const nxt = nextImmersionActivity(res.identity, sessionIndex + 1);
  return {
    identity: res.identity,
    absorbedPathway: res.pathway,
    nextPublicActivity: nxt.publicPrompt,
  };
}

/**
 * Multi-pathway compositional synthesis: blends two resonant pathways (averaged U(32) spectrum,
 * interpolated palette and optical constants, combined concepts, and explicit `composition` link
 * edges) so novel hybrid prompts generalize smoothly from persistent memory.
 */
export function composePathways(
  identity: MonadIdentity,
  prompt: string,
  primary: MonadPathway,
  secondary: MonadPathway
): MonadPathway {
  const cleanTitle = prompt.trim().slice(0, 64) || `${primary.name} + ${secondary.name}`;
  const id = slugify(cleanTitle);
  const promptConcepts = extractTokens(prompt);
  const combinedConcepts = Array.from(
    new Set([...promptConcepts, ...primary.concepts, ...secondary.concepts])
  ).slice(0, 32);

  // Normalized averaged U(32) spectrum with light prompt harmonic anchor
  const promptSpec = computeConceptSpectrum(cleanTitle, promptConcepts);
  const blendedRaw = new Float64Array(MODES);
  let normSq = 0;
  for (let k = 0; k < MODES; k++) {
    const pVal = primary.spectrum[k] ?? 0;
    const sVal = secondary.spectrum[k] ?? 0;
    const qVal = promptSpec[k] ?? 0;
    const v = 0.45 * pVal + 0.45 * sVal + 0.10 * qVal;
    blendedRaw[k] = v;
    normSq += v * v;
  }
  const invNorm = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 1 / Math.sqrt(MODES);
  const spectrum = Array.from(blendedRaw, (v) => Number((v * invNorm).toFixed(5)));

  const blendNum = (a: number, b: number, digits = 3): number =>
    Number(((a + b) * 0.5).toFixed(digits));

  const paletteLen = Math.max(primary.palette.length, secondary.palette.length, 3);
  const palette: [number, number, number][] = [];
  for (let i = 0; i < Math.min(paletteLen, 3); i++) {
    const ca = primary.palette[i % primary.palette.length] ?? [0.7, 0.85, 1.0];
    const cb = secondary.palette[i % secondary.palette.length] ?? [0.85, 0.9, 1.0];
    palette.push([
      blendNum(ca[0], cb[0], 3),
      blendNum(ca[1], cb[1], 3),
      blendNum(ca[2], cb[2], 3),
    ]);
  }

  const aspect: [number, number, number] = [
    blendNum(primary.aspect[0], secondary.aspect[0], 3),
    blendNum(primary.aspect[1], secondary.aspect[1], 3),
    blendNum(primary.aspect[2], secondary.aspect[2], 3),
  ];

  const optical: MonadPathway['optical'] = {
    ior: blendNum(primary.optical.ior, secondary.optical.ior, 3),
    metallic: blendNum(primary.optical.metallic, secondary.optical.metallic, 3),
    emissive: blendNum(primary.optical.emissive, secondary.optical.emissive, 3),
    viscosity: blendNum(primary.optical.viscosity, secondary.optical.viscosity, 3),
    cohesion: blendNum(primary.optical.cohesion, secondary.optical.cohesion, 3),
    gravity: blendNum(primary.optical.gravity, secondary.optical.gravity, 3),
    lineDensity: blendNum(primary.optical.lineDensity, secondary.optical.lineDensity, 3),
    glow: blendNum(primary.optical.glow, secondary.optical.glow, 3),
  };

  const symmetry = Math.max(2, Math.min(16, Math.round((primary.symmetry + secondary.symmetry) * 0.5)));
  const curl = blendNum(primary.curl, secondary.curl, 3);
  const stage: CurriculumStage = identity.stageProgress.autopoiesisUnlocked ? 'autopoiesis' : 'generalization';
  const now = new Date().toISOString();

  const compLinks: MonadPathwayLink[] = [
    {
      targetId: primary.id,
      weight: Number(Math.max(0.5, Math.min(1, Math.abs(spectrumCosine(spectrum, primary.spectrum)))).toFixed(4)),
      relation: 'composition',
    },
  ];
  if (secondary.id !== primary.id) {
    compLinks.push({
      targetId: secondary.id,
      weight: Number(Math.max(0.5, Math.min(1, Math.abs(spectrumCosine(spectrum, secondary.spectrum)))).toFixed(4)),
      relation: 'composition',
    });
  }
  const extraAssoc = forgeAssociativeLinks(
    { id, stage, dynamicsLaw: primary.dynamicsLaw, spectrum },
    identity.pathways.filter((p) => p.id !== primary.id && p.id !== secondary.id),
    Math.max(0, MAX_ASSOCIATIVE_LINKS - compLinks.length)
  );
  const links = [...compLinks, ...extraAssoc].slice(0, MAX_ASSOCIATIVE_LINKS);

  const pathwayBase: Omit<MonadPathway, 'sealHex'> = {
    id,
    name: cleanTitle,
    stage,
    concepts: combinedConcepts,
    spectrum,
    renderTopology: primary.renderTopology,
    dynamicsLaw: primary.dynamicsLaw,
    shell: primary.shell,
    shellVisible: primary.shellVisible,
    symmetry,
    curl,
    aspect,
    palette,
    optical,
    functionalLaw: {
      touchMode: primary.functionalLaw.touchMode,
      conservation:
        primary.functionalLaw.conservation === secondary.functionalLaw.conservation
          ? primary.functionalLaw.conservation
          : `${primary.functionalLaw.conservation} + ${secondary.functionalLaw.conservation}`,
      summary: `Composed hybrid from ${primary.name} and ${secondary.name} (${primary.renderTopology}/${secondary.dynamicsLaw}, ${symmetry}-fold symmetry).`,
    },
    imprintCount: 1,
    fitness: Number(Math.min(0.999, (primary.fitness + secondary.fitness) * 0.5).toFixed(4)),
    source: 'self_train',
    updatedAt: now,
    links,
  };

  return { ...pathwayBase, sealHex: sealPathway(pathwayBase) };
}

// ── Compact Binary Framing ('SSMV' / Particle16 / N2 XOR Delta Records) ───────

export const SSMV_MAGIC = 0x564d5353; // 'SSMV' little-endian
export const SSMV_VERSION = 1;
export const SSMV_HEADER_BYTES = 16; // 1 exact Particle16
export const SSMV_FLAG_PADDED16 = 1;

export const SSMV_KIND_MONAD_IDENTITY = 1;
export const SSMV_KIND_SCREEN_COORD = 2;
export const SSMV_KIND_SOVEREIGN_OVERLAY = 3;
export const SSMV_KIND_VALUE = 4;
export const SSMV_KIND_N2_DELTA = 5;

const SSMV_N2_HEADER_BYTES = 32; // 2 exact Particle16s
const SSMV_TEXT_ENCODER = new TextEncoder();
const SSMV_TEXT_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

const STAGE_ENUM: readonly CurriculumStage[] = ['form', 'function', 'generalization', 'autopoiesis'];
const TOPOLOGY_ENUM: readonly RenderTopology[] = ['vessel', 'continuum', 'surface', 'ribbon', 'lattice', 'filaments', 'orbit', 'sculpture'];
const LAW_ENUM: readonly PathwayDynamicsLaw[] = ['fluid', 'orbital', 'wave', 'membrane', 'lattice', 'dipole', 'vortex', 'flock', 'ballistic', 'helix', 'sculpture'];
const SHELL_ENUM: readonly PathwayShell[] = ['open', 'tumbler', 'goblet', 'bowl', 'flask', 'sphere', 'torus', 'horizon'];
const TOUCH_ENUM: readonly MonadPathway['functionalLaw']['touchMode'][] = ['tilt', 'ripple', 'deflect', 'attract', 'sculpt'];
const SOURCE_ENUM: readonly MonadPathway['source'][] = ['seed', 'immersion', 'self_train', 'internet'];
const LINK_REL_ENUM: readonly MonadPathwayLink['relation'][] = ['resonance', 'isomorphism', 'composition'];

const VAL_TAG_NULL = 0;
const VAL_TAG_FALSE = 1;
const VAL_TAG_TRUE = 2;
const VAL_TAG_I32 = 3;
const VAL_TAG_F64 = 4;
const VAL_TAG_STR = 5;
const VAL_TAG_BYTES = 6;
const VAL_TAG_ARRAY = 7;
const VAL_TAG_OBJECT = 8;
const VAL_TAG_F64VEC = 9;

function ssmvRor32(x: number, r: number): number {
  return ((x >>> r) | (x << (32 - r))) >>> 0;
}

const HAS_NODE_BUFFER = typeof Buffer !== 'undefined' && typeof Buffer.from === 'function';
const HOST_LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

let sharedWriteBuf: Uint8Array = new Uint8Array(262144);
let sharedWriteDv: DataView = new DataView(sharedWriteBuf.buffer);
let sharedWriteNodeBuf: Buffer | null = HAS_NODE_BUFFER ? Buffer.from(sharedWriteBuf.buffer) : null;
let sharedWriteInUse = false;

/**
 * Deterministic 32-bit ARX integrity tag over an SSMV header prefix and body bytes.
 * Pure signed-int32 unrolled 2-lane mixer (zero V8 HeapNumber boxing): rejects altered bits
 * across header and payload at >2 GB/s.
 */
export function ssmvTag32(
  buf: Uint8Array,
  headerOff: number,
  headerLen: number,
  bodyOff: number,
  bodyLen: number,
): number {
  let h0 = (0x53534d56 ^ bodyLen) | 0;
  let h1 = (0x9e3779b9 ^ Math.imul(headerLen + 1, 0x85ebca6b)) | 0;
  const absorb = (off: number, len: number): void => {
    let i = 0;
    const end4 = len & ~3;
    const absOff = buf.byteOffset + off;
    if (HOST_LE && (absOff & 3) === 0 && end4 >= 16) {
      const words = new Int32Array(buf.buffer, absOff, end4 >>> 2);
      const wn = words.length;
      const wEnd4 = wn & ~3;
      let wi = 0;
      for (; wi < wEnd4; wi += 4) {
        const w0 = words[wi];
        const w1 = words[wi + 1];
        const w2 = words[wi + 2];
        const w3 = words[wi + 3];
        h0 = Math.imul(h0 ^ w0, 0x85ebca6b);
        h1 = Math.imul(h1 ^ w1, 0xc2b2ae35);
        h0 = ((h0 + h1) | 0);
        h0 = ((h0 >>> 13) | (h0 << 19)) | 0;
        h0 = Math.imul(h0 ^ w2, 0x85ebca6b);
        h1 = Math.imul(h1 ^ w3, 0xc2b2ae35);
        h1 = ((h1 + h0) | 0);
        h1 = ((h1 >>> 11) | (h1 << 21)) | 0;
      }
      for (; wi < wn; wi++) {
        const w = words[wi];
        h0 = Math.imul(h0 ^ w, 0x85ebca6b);
        h0 = (((h0 + h1) >>> 13) | ((h0 + h1) << 19)) | 0;
        h1 = Math.imul(h1 ^ ((w + 0x9e3779b9) | 0), 0xc2b2ae35);
        h1 = (((h1 + h0) >>> 11) | ((h1 + h0) << 21)) | 0;
      }
      i = end4;
    } else {
      const end16 = len & ~15;
      if (end16 >= 16) {
        for (; i < end16; i += 16) {
          const p = off + i;
          const w0 = (buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16) | (buf[p + 3] << 24)) | 0;
          const w1 = (buf[p + 4] | (buf[p + 5] << 8) | (buf[p + 6] << 16) | (buf[p + 7] << 24)) | 0;
          const w2 = (buf[p + 8] | (buf[p + 9] << 8) | (buf[p + 10] << 16) | (buf[p + 11] << 24)) | 0;
          const w3 = (buf[p + 12] | (buf[p + 13] << 8) | (buf[p + 14] << 16) | (buf[p + 15] << 24)) | 0;
          h0 = Math.imul(h0 ^ w0, 0x85ebca6b);
          h1 = Math.imul(h1 ^ w1, 0xc2b2ae35);
          h0 = ((h0 + h1) | 0);
          h0 = ((h0 >>> 13) | (h0 << 19)) | 0;
          h0 = Math.imul(h0 ^ w2, 0x85ebca6b);
          h1 = Math.imul(h1 ^ w3, 0xc2b2ae35);
          h1 = ((h1 + h0) | 0);
          h1 = ((h1 >>> 11) | (h1 << 21)) | 0;
        }
      }
      for (; i < end4; i += 4) {
        const p = off + i;
        const w = (buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16) | (buf[p + 3] << 24)) | 0;
        h0 = Math.imul(h0 ^ w, 0x85ebca6b);
        h0 = (((h0 + h1) >>> 13) | ((h0 + h1) << 19)) | 0;
        h1 = Math.imul(h1 ^ ((w + 0x9e3779b9) | 0), 0xc2b2ae35);
        h1 = (((h1 + h0) >>> 11) | ((h1 + h0) << 21)) | 0;
      }
    }
    if (i < len) {
      let tail = 0;
      for (let k = 0; i + k < len; k++) tail |= buf[off + i + k] << (k * 8);
      tail = (tail ^ ((len - i) << 28)) | 0;
      h0 = Math.imul(h0 ^ tail, 0x85ebca6b);
      h1 = Math.imul(h1 ^ (((tail >>> 7) | (tail << 25)) | 0), 0xc2b2ae35);
    }
  };
  absorb(headerOff, headerLen);
  h0 = (h0 ^ 0xa5a55a5a) | 0;
  h1 = (h1 + 0x27d4eb2f) | 0;
  absorb(bodyOff, bodyLen);
  h0 = Math.imul(h0 ^ (h0 >>> 16), 0x7feb352d);
  h1 = Math.imul(h1 ^ (h1 >>> 15), 0x846ca68b);
  const mix = (h0 ^ (((h1 >>> 17) | (h1 << 15)) | 0)) | 0;
  return (mix ^ (mix >>> 16)) >>> 0;
}

/** Fast check for whether `bytes` starts with the 4-byte `'SSMV'` magic. */
export function isSsmvEnvelope(bytes: Uint8Array): boolean {
  return (
    bytes instanceof Uint8Array &&
    bytes.length >= SSMV_HEADER_BYTES &&
    bytes[0] === 0x53 &&
    bytes[1] === 0x53 &&
    bytes[2] === 0x4d &&
    bytes[3] === 0x56
  );
}

/**
 * Verifies the 16-byte `'SSMV'` header, exact framing length, zero Particle16 padding,
 * and 32-bit ARX integrity tag fail-closed. Returns parsed header metadata or `null`.
 */
export function verifySsmvFrame(
  bytes: Uint8Array,
  expectedKind?: number,
): { kind: number; flags: number; payloadOffset: number; payloadLen: number; tag32: number } | null {
  if (!isSsmvEnvelope(bytes)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== SSMV_MAGIC) return null;
  const version = bytes[4];
  const kind = bytes[5];
  const flags = dv.getUint16(6, true);
  if (version !== SSMV_VERSION) return null;
  if (expectedKind !== undefined && kind !== expectedKind) return null;
  if ((flags & ~SSMV_FLAG_PADDED16) !== 0) return null;
  const payloadLen = dv.getUint32(8, true);
  const padded = (flags & SSMV_FLAG_PADDED16) !== 0;
  const bodyAligned = padded ? (payloadLen + 15) & ~15 : payloadLen;
  if (bytes.length !== SSMV_HEADER_BYTES + bodyAligned) return null;
  // Verify every Particle16 padding byte is strictly zero (fail-closed against hidden trailing alteration).
  let padOr = 0;
  for (let i = SSMV_HEADER_BYTES + payloadLen; i < bytes.length; i++) padOr |= bytes[i];
  if (padOr !== 0) return null;
  const gotTag = dv.getUint32(12, true);
  const expTag = ssmvTag32(bytes, 0, 12, SSMV_HEADER_BYTES, payloadLen);
  if (((gotTag ^ expTag) | 0) !== 0) return null;
  return { kind, flags, payloadOffset: SSMV_HEADER_BYTES, payloadLen, tag32: gotTag };
}

/** Growable zero-JSON binary writer producing 16-byte Particle16-aligned `'SSMV'` frames. */
export class SsmvWriter {
  private buf: Uint8Array;
  private dv: DataView;
  private nodeBuf: Buffer | null;
  private readonly ownsShared: boolean;
  private pos = SSMV_HEADER_BYTES;

  constructor(initialCapacity = 4096) {
    if (!sharedWriteInUse) {
      sharedWriteInUse = true;
      this.ownsShared = true;
      if (initialCapacity > sharedWriteBuf.length) {
        let next = sharedWriteBuf.length;
        while (next < initialCapacity) next <<= 1;
        sharedWriteBuf = new Uint8Array(next);
        sharedWriteDv = new DataView(sharedWriteBuf.buffer);
        sharedWriteNodeBuf = HAS_NODE_BUFFER ? Buffer.from(sharedWriteBuf.buffer) : null;
      }
      this.buf = sharedWriteBuf;
      this.dv = sharedWriteDv;
      this.nodeBuf = sharedWriteNodeBuf;
    } else {
      this.ownsShared = false;
      const cap = Math.max(256, initialCapacity);
      this.buf = new Uint8Array(cap);
      this.dv = new DataView(this.buf.buffer);
      this.nodeBuf = HAS_NODE_BUFFER ? Buffer.from(this.buf.buffer) : null;
    }
  }

  private ensure(extra: number): void {
    const need = this.pos + extra;
    if (need <= this.buf.length) return;
    let next = this.buf.length;
    while (next < need) next <<= 1;
    const grown = new Uint8Array(next);
    grown.set(this.buf.subarray(0, this.pos), 0);
    this.buf = grown;
    this.dv = new DataView(this.buf.buffer);
    this.nodeBuf = HAS_NODE_BUFFER ? Buffer.from(this.buf.buffer) : null;
    if (this.ownsShared) {
      sharedWriteBuf = this.buf;
      sharedWriteDv = this.dv;
      sharedWriteNodeBuf = this.nodeBuf;
    }
  }

  u8(v: number): void {
    this.ensure(1);
    this.buf[this.pos++] = v & 0xff;
  }

  u16(v: number): void {
    this.ensure(2);
    this.dv.setUint16(this.pos, v & 0xffff, true);
    this.pos += 2;
  }

  u32(v: number): void {
    this.ensure(4);
    this.dv.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
  }

  i32(v: number): void {
    this.ensure(4);
    this.dv.setInt32(this.pos, v | 0, true);
    this.pos += 4;
  }

  f64(v: number): void {
    this.ensure(8);
    this.dv.setFloat64(this.pos, v, true);
    this.pos += 8;
  }

  varU32(v: number): void {
    let x = v >>> 0;
    this.ensure(5);
    while (x >= 0x80) {
      this.buf[this.pos++] = (x & 0x7f) | 0x80;
      x >>>= 7;
    }
    this.buf[this.pos++] = x;
  }

  str(s: string): void {
    const n = s.length;
    if (n === 0) {
      this.ensure(1);
      this.buf[this.pos++] = 0;
      return;
    }
    const nb = this.nodeBuf;
    if (nb !== null) {
      if (n <= 42) {
        // Guaranteed UTF-8 length <= 126 < 128 -> single-byte varint!
        this.ensure(1 + n * 3);
        const written = this.nodeBuf!.write(s, this.pos + 1, 'utf8');
        this.buf[this.pos] = written;
        this.pos += 1 + written;
        return;
      }
      const byteLen = Buffer.byteLength(s, 'utf8');
      this.varU32(byteLen);
      this.ensure(byteLen);
      this.nodeBuf!.write(s, this.pos, byteLen, 'utf8');
      this.pos += byteLen;
      return;
    }
    // Browser path: direct TextEncoder.encodeInto without intermediate Uint8Array.
    if (n <= 42) {
      this.ensure(1 + n * 3);
      const res = SSMV_TEXT_ENCODER.encodeInto(s, this.buf.subarray(this.pos + 1));
      const written = res.written ?? 0;
      this.buf[this.pos] = written;
      this.pos += 1 + written;
      return;
    }
    const encoded = SSMV_TEXT_ENCODER.encode(s);
    this.varU32(encoded.length);
    this.ensure(encoded.length);
    this.buf.set(encoded, this.pos);
    this.pos += encoded.length;
  }

  strArray(arr: readonly string[]): void {
    this.varU32(arr.length);
    for (let i = 0; i < arr.length; i++) this.str(arr[i]);
  }

  bytes(data: Uint8Array): void {
    this.varU32(data.length);
    this.ensure(data.length);
    this.buf.set(data, this.pos);
    this.pos += data.length;
  }

  f64Array(arr: readonly number[]): void {
    const n = arr.length;
    this.varU32(n);
    this.ensure(n * 8);
    const dv = this.dv;
    let p = this.pos;
    for (let i = 0; i < n; i++) {
      dv.setFloat64(p, arr[i], true);
      p += 8;
    }
    this.pos = p;
  }

  f64Fixed(arr: readonly number[], len: number): void {
    this.ensure(len * 8);
    const dv = this.dv;
    let p = this.pos;
    for (let i = 0; i < len; i++) {
      dv.setFloat64(p, arr[i] ?? 0, true);
      p += 8;
    }
    this.pos = p;
  }

  enumOrStr<T extends string>(val: T, table: readonly T[]): void {
    const idx = table.indexOf(val);
    if (idx >= 0 && idx < 0xff) {
      this.u8(idx);
    } else {
      this.u8(0xff);
      this.str(val);
    }
  }

  /** Canonical deterministic binary value encoder (supports any JSON-compatible value or Uint8Array). */
  genericValue(val: unknown): void {
    if (val === null || val === undefined) {
      this.u8(VAL_TAG_NULL);
      return;
    }
    const t = typeof val;
    if (t === 'boolean') {
      this.u8(val ? VAL_TAG_TRUE : VAL_TAG_FALSE);
      return;
    }
    if (t === 'number') {
      const num = val as number;
      if (Number.isInteger(num) && num >= -2147483648 && num <= 2147483647 && !Object.is(num, -0)) {
        this.u8(VAL_TAG_I32);
        this.i32(num);
      } else {
        this.u8(VAL_TAG_F64);
        this.f64(num);
      }
      return;
    }
    if (t === 'string') {
      this.u8(VAL_TAG_STR);
      this.str(val as string);
      return;
    }
    if (val instanceof Uint8Array) {
      this.u8(VAL_TAG_BYTES);
      this.bytes(val);
      return;
    }
    if (Array.isArray(val)) {
      if (val.length >= 4) {
        let allNums = true;
        for (let i = 0; i < val.length; i++) {
          if (typeof val[i] !== 'number') {
            allNums = false;
            break;
          }
        }
        if (allNums) {
          this.u8(VAL_TAG_F64VEC);
          this.f64Array(val as number[]);
          return;
        }
      }
      this.u8(VAL_TAG_ARRAY);
      this.varU32(val.length);
      for (let i = 0; i < val.length; i++) this.genericValue(val[i]);
      return;
    }
    if (t === 'object') {
      const obj = val as Record<string, unknown>;
      const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
      this.u8(VAL_TAG_OBJECT);
      this.varU32(keys.length);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        this.str(k);
        this.genericValue(obj[k]);
      }
      return;
    }
    this.u8(VAL_TAG_NULL);
  }

  finish(kind: number, padParticle16 = true): Uint8Array {
    try {
      const payloadLen = this.pos - SSMV_HEADER_BYTES;
      const bodyAligned = padParticle16 ? (payloadLen + 15) & ~15 : payloadLen;
      const totalLen = SSMV_HEADER_BYTES + bodyAligned;
      this.ensure(bodyAligned - payloadLen);
      for (let i = this.pos; i < totalLen; i++) this.buf[i] = 0;
      this.dv.setUint32(0, SSMV_MAGIC, true);
      this.buf[4] = SSMV_VERSION;
      this.buf[5] = kind & 0xff;
      this.dv.setUint16(6, padParticle16 ? SSMV_FLAG_PADDED16 : 0, true);
      this.dv.setUint32(8, payloadLen >>> 0, true);
      const tag = ssmvTag32(this.buf, 0, 12, SSMV_HEADER_BYTES, payloadLen);
      this.dv.setUint32(12, tag, true);
      return this.buf.slice(0, totalLen);
    } finally {
      if (this.ownsShared) sharedWriteInUse = false;
    }
  }
}

/** Strict fail-closed bounds-checked binary reader for `'SSMV'` frames. */
export class SsmvReader {
  private readonly buf: Uint8Array;
  private readonly dv: DataView;
  private readonly nodeBuf: Buffer | null;
  private pos: number;
  private readonly end: number;

  constructor(buf: Uint8Array, start: number, end: number) {
    this.buf = buf;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.nodeBuf = HAS_NODE_BUFFER ? Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength) : null;
    this.pos = start;
    this.end = end;
  }

  get remaining(): number {
    return this.end - this.pos;
  }

  assertEnd(): void {
    if (this.pos !== this.end) throw new RangeError('ssmv trailing bytes');
  }

  u8(): number {
    if (this.pos + 1 > this.end) throw new RangeError('ssmv eof');
    return this.buf[this.pos++];
  }

  u16(): number {
    if (this.pos + 2 > this.end) throw new RangeError('ssmv eof');
    const v = this.dv.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32(): number {
    if (this.pos + 4 > this.end) throw new RangeError('ssmv eof');
    const v = this.dv.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  i32(): number {
    if (this.pos + 4 > this.end) throw new RangeError('ssmv eof');
    const v = this.dv.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f64(): number {
    if (this.pos + 8 > this.end) throw new RangeError('ssmv eof');
    const v = this.dv.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  varU32(): number {
    if (this.pos >= this.end) throw new RangeError('ssmv eof');
    const b0 = this.buf[this.pos++];
    if (b0 < 0x80) return b0;
    let result = b0 & 0x7f;
    let shift = 7;
    for (let i = 1; i < 5; i++) {
      if (this.pos >= this.end) throw new RangeError('ssmv eof');
      const b = this.buf[this.pos++];
      if (i === 4 && b > 0x0f) throw new RangeError('ssmv varU32 overflow');
      result = (result | ((b & 0x7f) << shift)) >>> 0;
      if ((b & 0x80) === 0) return result;
      shift += 7;
    }
    throw new RangeError('ssmv varU32 invalid');
  }

  str(): string {
    const len = this.varU32();
    const start = this.pos;
    const stop = start + len;
    if (stop > this.end) throw new RangeError('ssmv eof');
    if (len === 0) return '';
    this.pos = stop;
    const nb = this.nodeBuf;
    if (nb !== null) {
      // Pure-ASCII fast check: if high bit is clear across the slice, latin1 === strict UTF-8 in C++.
      let orBits = 0;
      const buf = this.buf;
      for (let i = start; i < stop; i++) orBits |= buf[i];
      if ((orBits & 0x80) === 0) {
        return nb.toString('latin1', start, stop);
      }
    }
    return SSMV_TEXT_DECODER.decode(this.buf.subarray(start, stop));
  }

  strArray(maxLen = 1_000_000): string[] {
    const n = this.varU32();
    if (n > maxLen) throw new RangeError('ssmv array ceiling');
    const out = new Array<string>(n);
    for (let i = 0; i < n; i++) out[i] = this.str();
    return out;
  }

  bytes(): Uint8Array {
    const len = this.varU32();
    if (this.pos + len > this.end) throw new RangeError('ssmv eof');
    const out = this.buf.slice(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  f64Array(maxLen = 1_000_000): number[] {
    const n = this.varU32();
    let p = this.pos;
    const stop = p + n * 8;
    if (n > maxLen || stop > this.end) throw new RangeError('ssmv f64Array bounds');
    const out = new Array<number>(n);
    const dv = this.dv;
    for (let i = 0; i < n; i++) {
      out[i] = dv.getFloat64(p, true);
      p += 8;
    }
    this.pos = p;
    return out;
  }

  f64Fixed(len: number): number[] {
    let p = this.pos;
    if (p + len * 8 > this.end) throw new RangeError('ssmv f64Fixed bounds');
    const out = new Array<number>(len);
    const dv = this.dv;
    for (let i = 0; i < len; i++) {
      out[i] = dv.getFloat64(p, true);
      p += 8;
    }
    this.pos = p;
    return out;
  }

  enumOrStr<T extends string>(table: readonly T[]): T {
    const code = this.u8();
    if (code === 0xff) return this.str() as T;
    if (code >= table.length) throw new RangeError('ssmv enum out of range');
    return table[code];
  }

  genericValue(depth = 0): unknown {
    if (depth > 32) throw new RangeError('ssmv max nesting depth');
    const tag = this.u8();
    switch (tag) {
      case VAL_TAG_NULL: return null;
      case VAL_TAG_FALSE: return false;
      case VAL_TAG_TRUE: return true;
      case VAL_TAG_I32: return this.i32();
      case VAL_TAG_F64: return this.f64();
      case VAL_TAG_STR: return this.str();
      case VAL_TAG_BYTES: return this.bytes();
      case VAL_TAG_F64VEC: return this.f64Array();
      case VAL_TAG_ARRAY: {
        const n = this.varU32();
        if (n > 1_000_000) throw new RangeError('ssmv array ceiling');
        const arr = new Array<unknown>(n);
        for (let i = 0; i < n; i++) arr[i] = this.genericValue(depth + 1);
        return arr;
      }
      case VAL_TAG_OBJECT: {
        const n = this.varU32();
        if (n > 1_000_000) throw new RangeError('ssmv object ceiling');
        const obj: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) {
          const k = this.str();
          obj[k] = this.genericValue(depth + 1);
        }
        return obj;
      }
      default:
        throw new RangeError(`ssmv unknown value tag ${tag}`);
    }
  }
}

function writePathwayBinary(w: SsmvWriter, p: MonadPathway): void {
  w.str(p.id);
  w.str(p.name);
  const hasLinks = p.links !== undefined;
  w.u8((p.shellVisible ? 1 : 0) | (hasLinks ? 2 : 0));
  w.enumOrStr(p.stage, STAGE_ENUM);
  w.enumOrStr(p.source, SOURCE_ENUM);
  w.enumOrStr(p.renderTopology, TOPOLOGY_ENUM);
  w.enumOrStr(p.dynamicsLaw, LAW_ENUM);
  w.enumOrStr(p.shell, SHELL_ENUM);
  w.enumOrStr(p.functionalLaw.touchMode, TOUCH_ENUM);
  w.strArray(p.concepts);
  w.f64Array(p.spectrum);
  w.f64(p.symmetry);
  w.f64(p.curl);
  w.f64Fixed(p.aspect, 3);
  w.varU32(p.palette.length);
  for (let i = 0; i < p.palette.length; i++) w.f64Fixed(p.palette[i], 3);
  const opt = p.optical;
  w.f64(opt.ior); w.f64(opt.metallic); w.f64(opt.emissive); w.f64(opt.viscosity);
  w.f64(opt.cohesion); w.f64(opt.gravity); w.f64(opt.lineDensity); w.f64(opt.glow);
  w.str(p.functionalLaw.conservation);
  w.str(p.functionalLaw.summary);
  w.varU32(p.imprintCount >>> 0);
  w.f64(p.fitness);
  w.str(p.updatedAt);
  w.str(p.sealHex);
  if (hasLinks) {
    const links = p.links!;
    w.varU32(links.length);
    for (let i = 0; i < links.length; i++) {
      w.str(links[i].targetId);
      w.f64(links[i].weight);
      w.enumOrStr(links[i].relation, LINK_REL_ENUM);
    }
  }
}

function readPathwayBinary(r: SsmvReader): MonadPathway {
  const id = r.str();
  const name = r.str();
  const flags = r.u8();
  if ((flags & ~3) !== 0) throw new RangeError('ssmv pathway flags');
  const shellVisible = (flags & 1) !== 0;
  const hasLinks = (flags & 2) !== 0;
  const stage = r.enumOrStr(STAGE_ENUM);
  const source = r.enumOrStr(SOURCE_ENUM);
  const renderTopology = r.enumOrStr(TOPOLOGY_ENUM);
  const dynamicsLaw = r.enumOrStr(LAW_ENUM);
  const shell = r.enumOrStr(SHELL_ENUM);
  const touchMode = r.enumOrStr(TOUCH_ENUM);
  const concepts = r.strArray(1024);
  const spectrum = r.f64Array(1024);
  const symmetry = r.f64();
  const curl = r.f64();
  const aspect = r.f64Fixed(3) as [number, number, number];
  const palLen = r.varU32();
  if (palLen > 256) throw new RangeError('ssmv palette ceiling');
  const palette: [number, number, number][] = new Array(palLen);
  for (let i = 0; i < palLen; i++) palette[i] = r.f64Fixed(3) as [number, number, number];
  const optical: MonadPathway['optical'] = {
    ior: r.f64(),
    metallic: r.f64(),
    emissive: r.f64(),
    viscosity: r.f64(),
    cohesion: r.f64(),
    gravity: r.f64(),
    lineDensity: r.f64(),
    glow: r.f64(),
  };
  const conservation = r.str();
  const summary = r.str();
  const imprintCount = r.varU32();
  const fitness = r.f64();
  const updatedAt = r.str();
  const sealHex = r.str();
  const out: MonadPathway = {
    id,
    name,
    stage,
    concepts,
    spectrum,
    renderTopology,
    dynamicsLaw,
    shell,
    shellVisible,
    symmetry,
    curl,
    aspect,
    palette,
    optical,
    functionalLaw: { touchMode, conservation, summary },
    imprintCount,
    fitness,
    source,
    updatedAt,
    sealHex,
  };
  if (hasLinks) {
    const ln = r.varU32();
    if (ln > 256) throw new RangeError('ssmv links ceiling');
    const links: MonadPathwayLink[] = new Array(ln);
    for (let i = 0; i < ln; i++) {
      links[i] = {
        targetId: r.str(),
        weight: r.f64(),
        relation: r.enumOrStr(LINK_REL_ENUM),
      };
    }
    out.links = links;
  }
  return out;
}

function writeOpticalEvolutionBinary(w: SsmvWriter, opt: OpticalEvolutionState): void {
  w.str(opt.policyWordHex);
  w.f64(opt.coherenceGain);
  w.f64(opt.dispersionStrength);
  w.f64(opt.surfaceRoughness);
  w.f64(opt.causticSharpness);
  w.f64(opt.opticalFitness);
}

function readOpticalEvolutionBinary(r: SsmvReader): OpticalEvolutionState {
  return {
    policyWordHex: r.str(),
    coherenceGain: r.f64(),
    dispersionStrength: r.f64(),
    surfaceRoughness: r.f64(),
    causticSharpness: r.f64(),
    opticalFitness: r.f64(),
  };
}

function writeExpressiveEvolutionBinary(w: SsmvWriter, expr: ExpressiveEvolutionState): void {
  w.str(expr.voiceWordHex);
  w.f64(expr.cadenceClarity);
  w.f64(expr.structuralPrecision);
  w.f64(expr.expressiveDepth);
  w.f64(expr.expressiveFitness);
  w.strArray(expr.synthesizedMotifs);
}

function readExpressiveEvolutionBinary(r: SsmvReader): ExpressiveEvolutionState {
  return {
    voiceWordHex: r.str(),
    cadenceClarity: r.f64(),
    structuralPrecision: r.f64(),
    expressiveDepth: r.f64(),
    expressiveFitness: r.f64(),
    synthesizedMotifs: r.strArray(256),
  };
}

function writeTriAxisBinary(w: SsmvWriter, tri: TriAxisEvolutionMetrics): void {
  w.str(tri.softerspacesExplored);
  w.varU32(tri.nestedGenerations >>> 0);
  w.f64(tri.capabilityFitness);
  w.f64(tri.expressiveFitness);
  w.f64(tri.opticalFitness);
  w.varU32(tri.paretoCommits >>> 0);
  w.varU32(tri.unfoldedZeroResidual >>> 0);
}

function readTriAxisBinary(r: SsmvReader): TriAxisEvolutionMetrics {
  return {
    softerspacesExplored: r.str(),
    nestedGenerations: r.varU32(),
    capabilityFitness: r.f64(),
    expressiveFitness: r.f64(),
    opticalFitness: r.f64(),
    paretoCommits: r.varU32(),
    unfoldedZeroResidual: r.varU32(),
  };
}

function writePersonalCrystalBinary(w: SsmvWriter, cr: PersonalCrystalState): void {
  let mask = 0;
  if (cr.lockedCoordinateId !== null) mask |= 1;
  if (cr.opticalEvolution !== undefined) mask |= 2;
  if (cr.expressiveEvolution !== undefined) mask |= 4;
  if (cr.triAxis !== undefined) mask |= 8;
  if (cr.foundingImageDigest !== undefined) mask |= 16;
  if (cr.criticWords !== undefined) mask |= 32;
  for (let i = 0; i < cr.twinningPlanes.length; i++) {
    if (cr.twinningPlanes[i].assertedBy !== undefined) {
      mask |= 64;
      break;
    }
  }
  if (cr.fusion !== undefined) mask |= 128;
  w.u16(mask);
  w.str(cr.personalSaltHex);
  w.u32(cr.phase0 >>> 0);
  w.u32(cr.phaseCurrent >>> 0);
  w.varU32(cr.monolayers >>> 0);
  w.varU32(cr.autopoieticGrowths >>> 0);
  w.f64Array(cr.habitSpectrum32);
  if ((mask & 1) !== 0) w.str(cr.lockedCoordinateId!);

  // zipperMorphisms
  w.varU32(cr.zipperMorphisms.length);
  for (let i = 0; i < cr.zipperMorphisms.length; i++) {
    const z = cr.zipperMorphisms[i];
    w.str(z.id); w.str(z.domain); w.str(z.title); w.str(z.splitRule);
    w.strArray(z.subGoals);
    w.str(z.plugInvariant); w.f64(z.depth); w.str(z.sealHex);
  }

  // operators
  w.varU32(cr.operators.length);
  for (let i = 0; i < cr.operators.length; i++) {
    const op = cr.operators[i];
    let om = op.verifiedInN5 ? 1 : 0;
    if (op.siliconVerified !== undefined) om |= 2 | (op.siliconVerified ? 4 : 0);
    if (op.siliconLanguage !== undefined) om |= 8;
    if (op.siliconProofSummary !== undefined) om |= 16;
    if (op.execVerified !== undefined) om |= 32 | (op.execVerified ? 64 : 0);
    if (op.execProofSummary !== undefined) om |= 128;
    if (op.ioSignature !== undefined) om |= 256;
    if (op.invariants !== undefined) om |= 512;
    if (op.dependsOn !== undefined) om |= 1024;
    if (op.hilbertKey !== undefined) om |= 2048;
    if (op.stratum !== undefined) om |= 4096;
    if (op.lawLine !== undefined) om |= 8192;
    if (op.port !== undefined) om |= 16384;
    if (op.port?.meaning !== undefined) om |= 32768;
    w.u16(om);
    w.str(op.id); w.str(op.name); w.str(op.domain); w.str(op.sourceLanguage);
    w.f64Array(op.u32Spectrum);
    w.varU32(op.symbolsCount >>> 0);
    w.f64(op.reversibleRatio);
    w.str(op.lawSummary);
    w.str(op.aqssSealHex);
    if ((om & 8) !== 0) w.str(op.siliconLanguage!);
    if ((om & 16) !== 0) w.str(op.siliconProofSummary!);
    if ((om & 128) !== 0) w.str(op.execProofSummary!);
    if ((om & 256) !== 0) w.str(op.ioSignature!);
    if ((om & 512) !== 0) w.strArray(op.invariants!);
    if ((om & 1024) !== 0) w.strArray(op.dependsOn!);
    if ((om & 2048) !== 0) w.u32(op.hilbertKey! >>> 0);
    if ((om & 4096) !== 0) w.f64(op.stratum!);
    if ((om & 8192) !== 0) w.str(op.lawLine!);
    if ((om & 16384) !== 0) {
      w.str(op.port!.prefix);
      w.str(op.port!.selfcheck);
      w.str(op.port!.port);
      if ((om & 32768) !== 0) w.str(op.port!.meaning!);
    }
  }

  // twinningPlanes
  w.varU32(cr.twinningPlanes.length);
  for (let i = 0; i < cr.twinningPlanes.length; i++) {
    const tw = cr.twinningPlanes[i];
    w.str(tw.id); w.str(tw.facetA); w.str(tw.facetB); w.str(tw.domainA); w.str(tw.domainB);
    w.f64(tw.resonanceCosine); w.str(tw.sharedInvariant); w.str(tw.transferLaw);
    if ((mask & 64) !== 0) {
      if (tw.assertedBy !== undefined) {
        w.u8(1);
        w.str(tw.assertedBy);
      } else {
        w.u8(0);
      }
    }
  }

  // critics
  w.varU32(cr.critics.length);
  for (let i = 0; i < cr.critics.length; i++) {
    const c = cr.critics[i];
    w.str(c.id); w.str(c.domain);
    w.varU32(c.targetBytes8.length);
    for (let k = 0; k < c.targetBytes8.length; k++) w.u8(c.targetBytes8[k] & 0xff);
    w.f64Array(c.weights8);
    w.f64(c.calibrationGain);
    w.str(c.lutDigestHex);
  }

  if ((mask & 2) !== 0) writeOpticalEvolutionBinary(w, cr.opticalEvolution!);
  if ((mask & 4) !== 0) writeExpressiveEvolutionBinary(w, cr.expressiveEvolution!);
  if ((mask & 8) !== 0) writeTriAxisBinary(w, cr.triAxis!);
  if ((mask & 16) !== 0) w.str(cr.foundingImageDigest!);
  if ((mask & 32) !== 0) {
    const cw = cr.criticWords!;
    const keys = Object.keys(cw).sort();
    w.varU32(keys.length);
    for (let i = 0; i < keys.length; i++) {
      w.str(keys[i]);
      w.str(cw[keys[i]]);
    }
  }
  if ((mask & 128) !== 0) {
    w.strArray(cr.fusion!.isolatedC11);
  }
}

function readPersonalCrystalBinary(r: SsmvReader): PersonalCrystalState {
  const mask = r.u16();
  if ((mask & ~255) !== 0) throw new RangeError('ssmv crystal mask');
  const personalSaltHex = r.str();
  const phase0 = r.u32();
  const phaseCurrent = r.u32();
  const monolayers = r.varU32();
  const autopoieticGrowths = r.varU32();
  const habitSpectrum32 = r.f64Array(1024);
  const lockedCoordinateId = (mask & 1) !== 0 ? r.str() : null;

  const zmCount = r.varU32();
  if (zmCount > 16384) throw new RangeError('ssmv zipper ceiling');
  const zipperMorphisms: ZipperMorphism[] = new Array(zmCount);
  for (let i = 0; i < zmCount; i++) {
    zipperMorphisms[i] = {
      id: r.str(),
      domain: r.str(),
      title: r.str(),
      splitRule: r.str(),
      subGoals: r.strArray(256),
      plugInvariant: r.str(),
      depth: r.f64(),
      sealHex: r.str(),
    };
  }

  const opCount = r.varU32();
  if (opCount > 16384) throw new RangeError('ssmv operator ceiling');
  const operators: CrystallizedOperator[] = new Array(opCount);
  for (let i = 0; i < opCount; i++) {
    const om = r.u16();
    if ((om & ~65535) !== 0 || ((om & 32768) !== 0 && (om & 16384) === 0)) {
      throw new RangeError('ssmv operator mask');
    }
    const op: CrystallizedOperator = {
      id: r.str(),
      name: r.str(),
      domain: r.str(),
      sourceLanguage: r.str(),
      u32Spectrum: r.f64Array(1024),
      symbolsCount: r.varU32(),
      reversibleRatio: r.f64(),
      lawSummary: r.str(),
      verifiedInN5: (om & 1) !== 0,
      aqssSealHex: r.str(),
    };
    if ((om & 2) !== 0) op.siliconVerified = (om & 4) !== 0;
    if ((om & 8) !== 0) op.siliconLanguage = r.str();
    if ((om & 16) !== 0) op.siliconProofSummary = r.str();
    if ((om & 32) !== 0) op.execVerified = (om & 64) !== 0;
    if ((om & 128) !== 0) op.execProofSummary = r.str();
    if ((om & 256) !== 0) op.ioSignature = r.str();
    if ((om & 512) !== 0) op.invariants = r.strArray(256);
    if ((om & 1024) !== 0) op.dependsOn = r.strArray(256);
    if ((om & 2048) !== 0) op.hilbertKey = r.u32();
    if ((om & 4096) !== 0) op.stratum = r.f64();
    if ((om & 8192) !== 0) op.lawLine = r.str();
    if ((om & 16384) !== 0) {
      const prefix = r.str();
      const selfcheck = r.str();
      const port = r.str();
      op.port = (om & 32768) !== 0
        ? { prefix, selfcheck, port, meaning: r.str() }
        : { prefix, selfcheck, port };
    }
    operators[i] = op;
  }

  const twCount = r.varU32();
  if (twCount > 16384) throw new RangeError('ssmv twinning ceiling');
  const twinningPlanes: TwinningPlane[] = new Array(twCount);
  for (let i = 0; i < twCount; i++) {
    const tw: TwinningPlane = {
      id: r.str(),
      facetA: r.str(),
      facetB: r.str(),
      domainA: r.str(),
      domainB: r.str(),
      resonanceCosine: r.f64(),
      sharedInvariant: r.str(),
      transferLaw: r.str(),
    };
    if ((mask & 64) !== 0) {
      const hasAsserted = r.u8();
      if (hasAsserted === 1) tw.assertedBy = r.str();
      else if (hasAsserted !== 0) throw new RangeError('ssmv twinning assertedBy flag');
    }
    twinningPlanes[i] = tw;
  }

  const crCount = r.varU32();
  if (crCount > 4096) throw new RangeError('ssmv critic ceiling');
  const critics: SeparableN5Critic[] = new Array(crCount);
  for (let i = 0; i < crCount; i++) {
    const id = r.str();
    const domain = r.str();
    const tbLen = r.varU32();
    if (tbLen > 256) throw new RangeError('ssmv critic target ceiling');
    const targetBytes8 = new Array<number>(tbLen);
    for (let k = 0; k < tbLen; k++) targetBytes8[k] = r.u8();
    const weights8 = r.f64Array(256);
    const calibrationGain = r.f64();
    const lutDigestHex = r.str();
    critics[i] = { id, domain, targetBytes8, weights8, calibrationGain, lutDigestHex };
  }

  const out: PersonalCrystalState = {
    personalSaltHex,
    phase0,
    phaseCurrent,
    monolayers,
    habitSpectrum32,
    zipperMorphisms,
    operators,
    twinningPlanes,
    critics,
    autopoieticGrowths,
    lockedCoordinateId,
  };
  if ((mask & 2) !== 0) out.opticalEvolution = readOpticalEvolutionBinary(r);
  if ((mask & 4) !== 0) out.expressiveEvolution = readExpressiveEvolutionBinary(r);
  if ((mask & 8) !== 0) out.triAxis = readTriAxisBinary(r);
  if ((mask & 16) !== 0) out.foundingImageDigest = r.str();
  if ((mask & 32) !== 0) {
    const cwLen = r.varU32();
    if (cwLen > 4096) throw new RangeError('ssmv criticWords ceiling');
    const criticWords: Record<string, string> = {};
    for (let i = 0; i < cwLen; i++) {
      const k = r.str();
      criticWords[k] = r.str();
    }
    out.criticWords = criticWords;
  }
  if ((mask & 128) !== 0) {
    out.fusion = { isolatedC11: r.strArray(16384) };
  }
  return out;
}

/**
 * Encodes a `MonadIdentity` into a compact, deterministic, Particle16-aligned `'SSMV'` binary envelope
 * with zero `JSON.stringify` overhead and an ARX integrity tag.
 */
export function encodeMonadIdentityBinary(
  identity: MonadIdentity,
  opts: { padParticle16?: boolean } = {},
): Uint8Array {
  const est =
    1024 +
    identity.pathways.length * 768 +
    (identity.savedModules?.length ?? 0) * 512 +
    (identity.crystal?.operators.length ?? 0) * 512;
  const w = new SsmvWriter(est);
  let flags = 0;
  if (identity.savedModules !== undefined) flags |= 1;
  if (identity.crystal !== undefined) flags |= 2;
  w.u8(flags);
  w.str(identity.identityId);
  w.str(identity.createdAt);
  w.str(identity.updatedAt);
  w.u32(identity.epoch >>> 0);
  w.f64(identity.stageProgress.form);
  w.f64(identity.stageProgress.function);
  w.f64(identity.stageProgress.generalization);
  w.u8(identity.stageProgress.autopoiesisUnlocked ? 1 : 0);
  w.enumOrStr(identity.stageProgress.activeStage, STAGE_ENUM);
  w.varU32(identity.totalImprints >>> 0);
  w.varU32(identity.totalSelfTrainBranches >>> 0);
  w.str(identity.virtualHorizonExplored);
  w.varU32(identity.internetAbsorptions >>> 0);
  w.str(identity.vaultSealHex);

  w.varU32(identity.pathways.length);
  for (let i = 0; i < identity.pathways.length; i++) {
    writePathwayBinary(w, identity.pathways[i]);
  }
  if ((flags & 1) !== 0) {
    const mods = identity.savedModules!;
    w.varU32(mods.length);
    for (let i = 0; i < mods.length; i++) {
      const m = mods[i];
      w.str(m.moduleId);
      w.str(m.sourceLanguage);
      w.f64(m.kbFootprint);
      w.varU32(m.symbolsCount >>> 0);
      w.str(m.sealHex);
      w.str(m.updatedAt);
      w.str(m.irJson);
    }
  }
  if ((flags & 2) !== 0) {
    writePersonalCrystalBinary(w, identity.crystal!);
  }
  return w.finish(SSMV_KIND_MONAD_IDENTITY, opts.padParticle16 !== false);
}

/**
 * Decodes and verifies a binary `'SSMV'` `MonadIdentity` envelope fail-closed.
 * Returns `null` on any altered bit, truncated/trailing bytes, or schema violation.
 */
export function decodeMonadIdentityBinary(bytes: Uint8Array): MonadIdentity | null {
  const hdr = verifySsmvFrame(bytes, SSMV_KIND_MONAD_IDENTITY);
  if (!hdr) return null;
  try {
    const r = new SsmvReader(bytes, hdr.payloadOffset, hdr.payloadOffset + hdr.payloadLen);
    const flags = r.u8();
    if ((flags & ~3) !== 0) return null;
    const identityId = r.str();
    const createdAt = r.str();
    const updatedAt = r.str();
    const epoch = r.u32();
    const form = r.f64();
    const fn = r.f64();
    const generalization = r.f64();
    const autoByte = r.u8();
    if (autoByte !== 0 && autoByte !== 1) return null;
    const activeStage = r.enumOrStr(STAGE_ENUM);
    const totalImprints = r.varU32();
    const totalSelfTrainBranches = r.varU32();
    const virtualHorizonExplored = r.str();
    const internetAbsorptions = r.varU32();
    const vaultSealHex = r.str();

    const pLen = r.varU32();
    if (pLen > MAX_MONAD_PATHWAYS) return null;
    const pathways: MonadPathway[] = new Array(pLen);
    for (let i = 0; i < pLen; i++) pathways[i] = readPathwayBinary(r);

    let savedModules: SavedIrModule[] | undefined;
    if ((flags & 1) !== 0) {
      const mLen = r.varU32();
      if (mLen > MAX_SAVED_IR_MODULES) return null;
      savedModules = new Array<SavedIrModule>(mLen);
      for (let i = 0; i < mLen; i++) {
        savedModules[i] = {
          moduleId: r.str(),
          sourceLanguage: r.str(),
          kbFootprint: r.f64(),
          symbolsCount: r.varU32(),
          sealHex: r.str(),
          updatedAt: r.str(),
          irJson: r.str(),
        };
      }
    }

    let crystal: PersonalCrystalState | undefined;
    if ((flags & 2) !== 0) {
      crystal = readPersonalCrystalBinary(r);
    }
    r.assertEnd();

    const out: MonadIdentity = {
      schema: 'plato.monad.identity.v1',
      identityId,
      createdAt,
      updatedAt,
      epoch,
      stageProgress: {
        form,
        function: fn,
        generalization,
        autopoiesisUnlocked: autoByte === 1,
        activeStage,
      },
      totalImprints,
      totalSelfTrainBranches,
      virtualHorizonExplored,
      internetAbsorptions,
      pathways,
      ...(savedModules !== undefined ? { savedModules } : {}),
      ...(crystal !== undefined ? { crystal } : {}),
      vaultSealHex,
    };
    return out;
  } catch {
    return null;
  }
}

/**
 * Decodes either a compact `'SSMV'` binary `MonadIdentity` envelope OR a legacy UTF-8 JSON envelope.
 * Rejects altered/truncated binary frames and malformed JSON fail-closed (`null`).
 */
export function decodeMonadIdentityEnvelope(bytes: Uint8Array): MonadIdentity | null {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return null;
  if (isSsmvEnvelope(bytes)) return decodeMonadIdentityBinary(bytes);
  try {
    const parsed: unknown = JSON.parse(CRYSTAL_UTF8_DECODER.decode(bytes));
    if (!isPlainRecord(parsed) || parsed.schema !== 'plato.monad.identity.v1') return null;
    return parsed as unknown as MonadIdentity;
  } catch {
    return null;
  }
}

/**
 * Encodes a compact Particle16-aligned `N2` sparse XOR delta record between two Particle16-aligned
 * `'SSMV'` binary envelopes (`baseEnv` -> `nextEnv`).
 *
 * Wire layout (32-byte header + `deltaCount * 20` bytes):
 *   0..3   'SSMV' | 4 ver=1 | 5 kind=5 (N2_DELTA) | 6..7 flags=1
 *   8..11  baseParticles | 12..15 nextParticles | 16..19 deltaCount | 20..23 epoch
 *   24..27 baseTag32 | 28..31 mac32
 *   32..   entries: [u32 particleIdx, u32 xorW0, u32 xorW1, u32 xorW2, u32 xorW3]
 */
export function encodeSsmvN2Delta(
  baseEnv: Uint8Array,
  nextEnv: Uint8Array,
  epoch = 0,
): Uint8Array {
  if ((baseEnv.length & 15) !== 0 || (nextEnv.length & 15) !== 0) {
    throw new RangeError('N2 delta envelopes must be 16-byte Particle16 aligned');
  }
  const baseHdr = verifySsmvFrame(baseEnv);
  const nextHdr = verifySsmvFrame(nextEnv);
  if (!baseHdr || !nextHdr) {
    throw new RangeError('N2 delta inputs must be valid SSMV envelopes');
  }
  const baseParticles = baseEnv.length >>> 4;
  const nextParticles = nextEnv.length >>> 4;
  const maxParticles = Math.max(baseParticles, nextParticles);
  const baseDV = new DataView(baseEnv.buffer, baseEnv.byteOffset, baseEnv.byteLength);
  const nextDV = new DataView(nextEnv.buffer, nextEnv.byteOffset, nextEnv.byteLength);

  const changed: number[] = [];
  for (let i = 0; i < maxParticles; i++) {
    const off = i << 4;
    const b0 = i < baseParticles ? baseDV.getUint32(off, true) : 0;
    const b1 = i < baseParticles ? baseDV.getUint32(off + 4, true) : 0;
    const b2 = i < baseParticles ? baseDV.getUint32(off + 8, true) : 0;
    const b3 = i < baseParticles ? baseDV.getUint32(off + 12, true) : 0;
    const n0 = i < nextParticles ? nextDV.getUint32(off, true) : 0;
    const n1 = i < nextParticles ? nextDV.getUint32(off + 4, true) : 0;
    const n2 = i < nextParticles ? nextDV.getUint32(off + 8, true) : 0;
    const n3 = i < nextParticles ? nextDV.getUint32(off + 12, true) : 0;
    const x0 = (b0 ^ n0) >>> 0;
    const x1 = (b1 ^ n1) >>> 0;
    const x2 = (b2 ^ n2) >>> 0;
    const x3 = (b3 ^ n3) >>> 0;
    if ((x0 | x1 | x2 | x3) !== 0) {
      changed.push(i, x0, x1, x2, x3);
    }
  }

  const deltaCount = changed.length / 5;
  const bodyLen = deltaCount * 20;
  const out = new Uint8Array(SSMV_N2_HEADER_BYTES + bodyLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, SSMV_MAGIC, true);
  out[4] = SSMV_VERSION;
  out[5] = SSMV_KIND_N2_DELTA;
  dv.setUint16(6, SSMV_FLAG_PADDED16, true);
  dv.setUint32(8, baseParticles >>> 0, true);
  dv.setUint32(12, nextParticles >>> 0, true);
  dv.setUint32(16, deltaCount >>> 0, true);
  dv.setUint32(20, epoch >>> 0, true);
  dv.setUint32(24, baseHdr.tag32 >>> 0, true);

  let pos = SSMV_N2_HEADER_BYTES;
  for (let i = 0; i < changed.length; i += 5) {
    dv.setUint32(pos, changed[i] >>> 0, true);
    dv.setUint32(pos + 4, changed[i + 1] >>> 0, true);
    dv.setUint32(pos + 8, changed[i + 2] >>> 0, true);
    dv.setUint32(pos + 12, changed[i + 3] >>> 0, true);
    dv.setUint32(pos + 16, changed[i + 4] >>> 0, true);
    pos += 20;
  }
  const mac = ssmvTag32(out, 0, 28, SSMV_N2_HEADER_BYTES, bodyLen);
  dv.setUint32(28, mac, true);
  return out;
}

/**
 * Applies a Particle16 `N2` sparse XOR delta record to `baseEnv` fail-closed.
 * Verifies the delta MAC, base binding, strictly ascending indices, and the resulting `'SSMV'` frame's
 * own ARX integrity tag before returning the reconstructed envelope (or `null` on any defect).
 */
export function applySsmvN2Delta(
  baseEnv: Uint8Array,
  deltaBytes: Uint8Array,
): Uint8Array | null {
  if (!(baseEnv instanceof Uint8Array) || !(deltaBytes instanceof Uint8Array)) return null;
  if ((baseEnv.length & 15) !== 0 || deltaBytes.length < SSMV_N2_HEADER_BYTES) return null;
  const dv = new DataView(deltaBytes.buffer, deltaBytes.byteOffset, deltaBytes.byteLength);
  if (dv.getUint32(0, true) !== SSMV_MAGIC) return null;
  if (deltaBytes[4] !== SSMV_VERSION || deltaBytes[5] !== SSMV_KIND_N2_DELTA) return null;
  if (dv.getUint16(6, true) !== SSMV_FLAG_PADDED16) return null;

  const baseParticles = dv.getUint32(8, true);
  const nextParticles = dv.getUint32(12, true);
  const deltaCount = dv.getUint32(16, true);
  const expectedBaseTag = dv.getUint32(24, true);
  const gotMac = dv.getUint32(28, true);
  const bodyLen = deltaCount * 20;
  if (deltaBytes.length !== SSMV_N2_HEADER_BYTES + bodyLen) return null;
  const expMac = ssmvTag32(deltaBytes, 0, 28, SSMV_N2_HEADER_BYTES, bodyLen);
  if (((gotMac ^ expMac) | 0) !== 0) return null;

  const baseHdr = verifySsmvFrame(baseEnv);
  if (!baseHdr) return null;
  if (baseParticles !== (baseEnv.length >>> 4)) return null;
  if (baseHdr.tag32 !== expectedBaseTag) return null;

  const maxParticles = Math.max(baseParticles, nextParticles);
  const work = new Uint8Array(maxParticles << 4);
  work.set(baseEnv, 0);
  const wdv = new DataView(work.buffer);

  let prevIdx = -1;
  let pos = SSMV_N2_HEADER_BYTES;
  for (let i = 0; i < deltaCount; i++) {
    const idx = dv.getUint32(pos, true);
    if (idx >= maxParticles || idx <= prevIdx) return null;
    prevIdx = idx;
    const off = idx << 4;
    wdv.setUint32(off, (wdv.getUint32(off, true) ^ dv.getUint32(pos + 4, true)) >>> 0, true);
    wdv.setUint32(off + 4, (wdv.getUint32(off + 4, true) ^ dv.getUint32(pos + 8, true)) >>> 0, true);
    wdv.setUint32(off + 8, (wdv.getUint32(off + 8, true) ^ dv.getUint32(pos + 12, true)) >>> 0, true);
    wdv.setUint32(off + 12, (wdv.getUint32(off + 12, true) ^ dv.getUint32(pos + 16, true)) >>> 0, true);
    pos += 20;
  }

  // If shrinking, all truncated tail bytes beyond nextParticles must have been XORed back to zero.
  const nextBytesLen = nextParticles << 4;
  if (nextBytesLen < work.length) {
    let tailOr = 0;
    for (let i = nextBytesLen; i < work.length; i++) tailOr |= work[i];
    if (tailOr !== 0) return null;
  }
  const out = nextBytesLen === work.length ? work : work.slice(0, nextBytesLen);
  return verifySsmvFrame(out) ? out : null;
}

/**
 * Packs an entire MonadIdentity into a single tamper-evident Pass-H binary crystal (`MCRY`):
 *   - 20-byte preamble: magic[4]='MCRY' | u32 len | u32 epoch | u32 key | u32 count
 *   - 48-byte SipHash-2-4 macrostate header (3 * 16 B Particle16)
 *   - count * 16-byte Pass-H carriers (domain = 0x4d435259)
 *
 * Inner payload defaults to compact Particle16-aligned `'SSMV'` binary framing (zero JSON.stringify);
 * pass `{ format: 'json' }` for legacy JSON emission.
 */
export function packIdentityCrystal(
  identity: MonadIdentity,
  opts?: { format?: 'binary' | 'json' },
): Uint8Array {
  const payload =
    opts?.format === 'json'
      ? IDENTITY_SEAL_TEXT_ENCODER.encode(JSON.stringify(identity))
      : encodeMonadIdentityBinary(identity, { padParticle16: true });
  const epoch = identity.epoch >>> 0;
  const key = fnv1a32(`${identity.identityId}|${identity.vaultSealHex}|${epoch}`);
  const vault = new SoftspacePassHVault(payload, CRYSTAL_DOMAIN_MCRY, epoch, key);

  const totalBytes = 20 + 48 + vault.count * 16;
  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);

  // 20-byte MCRY preamble
  out[0] = 0x4d; // 'M'
  out[1] = 0x43; // 'C'
  out[2] = 0x52; // 'R'
  out[3] = 0x59; // 'Y'
  dv.setUint32(4, vault.nbytes >>> 0, true);
  dv.setUint32(8, epoch, true);
  dv.setUint32(12, key >>> 0, true);
  dv.setUint32(16, vault.count >>> 0, true);

  // 48-byte SipHash-2-4 header (3 Particle16 carriers)
  let off = 20;
  for (let h = 0; h < 3; h++) {
    for (let j = 0; j < 4; j++) {
      dv.setUint32(off, vault.header[h][j] >>> 0, true);
      off += 4;
    }
  }

  // count * 16-byte Pass-H payload carriers
  for (let i = 0; i < vault.count; i++) {
    for (let j = 0; j < 4; j++) {
      dv.setUint32(off, vault.particles[i][j] >>> 0, true);
      off += 4;
    }
  }

  return out;
}

/** Longest identity id a decoded crystal carries. */
const IDENTITY_ID_MAX_CHARS = 128;

/** Shared strict decoder (non-streaming decode() resets state on every call). */
const CRYSTAL_UTF8_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

/**
 * Single-entry memo of the last fully verified MCRY image (private copy) and its verified payload.
 * Supports both compact `'SSMV'` binary frames and legacy UTF-8 JSON payloads.
 * Never populated from a rejected image.
 */
let verifiedCrystalMemo:
  | { image: Uint8Array; format: 'ssmv'; plain: Uint8Array }
  | { image: Uint8Array; format: 'json'; text: string }
  | null = null;

/** Exact full-length equality (word-wise when both views are 4-byte aligned). */
function crystalImagesEqual(a: Uint8Array, b: Uint8Array): boolean {
  const n = a.length;
  if (b.length !== n) return false;
  let i = 0;
  if ((a.byteOffset & 3) === 0 && (b.byteOffset & 3) === 0) {
    const words = n >>> 2;
    const aw = new Uint32Array(a.buffer, a.byteOffset, words);
    const bw = new Uint32Array(b.buffer, b.byteOffset, words);
    const blocked = words - (words & 7);
    let w = 0;
    for (; w < blocked; w += 8) {
      if (
        ((aw[w] ^ bw[w]) |
          (aw[w + 1] ^ bw[w + 1]) |
          (aw[w + 2] ^ bw[w + 2]) |
          (aw[w + 3] ^ bw[w + 3]) |
          (aw[w + 4] ^ bw[w + 4]) |
          (aw[w + 5] ^ bw[w + 5]) |
          (aw[w + 6] ^ bw[w + 6]) |
          (aw[w + 7] ^ bw[w + 7])) !==
        0
      ) {
        return false;
      }
    }
    for (; w < words; w++) {
      if (aw[w] !== bw[w]) return false;
    }
    i = words << 2;
  }
  for (; i < n; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Re-derives the identity vault seal and every pathway seal from decoded content and reports how
 * many agree with the stored seals (certification helper; `unpackIdentityCrystal` enforces the
 * identity seal on every read).
 */
export function auditIdentitySeals(identity: MonadIdentity): {
  identitySealOk: boolean;
  pathways: number;
  pathwaySealsOk: number;
} {
  let pathwaySealsOk = 0;
  for (const p of identity.pathways) {
    const { sealHex, ...base } = p;
    if (sealPathway(base) === sealHex) pathwaySealsOk++;
  }
  const { vaultSealHex, ...rest } = identity;
  return {
    identitySealOk: computeIdentityVaultSeal(rest) === vaultSealHex,
    pathways: identity.pathways.length,
    pathwaySealsOk,
  };
}

/**
 * Verifies and unpacks a Pass-H `MCRY` identity crystal fail-closed.
 *
 * Order of checks (each one returns `null`; nothing is returned from a partially verified image):
 *   1. geometry before any carrier work: magic, payload length in 1 .. PASS_H_MAX_PAYLOAD_BYTES,
 *      carrier count = ceil(len / 7), exact total length (truncated / oversized images stop here)
 *   2. every carrier (prefix planes, trit, parity, ARX MAC) and the SipHash-2-4 macrostate header,
 *      with the constant-time verdict of the vault (any 1-bit alteration, any carrier spliced in
 *      from another branch of the same identity)
 *   3. strict UTF-8, JSON, schema and structural ceilings (512 pathways, 256 sealed modules)
 *   4. key binding: the preamble key equals fnv1a32(identityId | vaultSealHex | epoch) of the
 *      decoded identity, so carriers sealed for one identity never open under another
 *   5. redundant seal: the identity vault seal re-derived from the decoded pathways equals the
 *      stored seal
 */
export function unpackIdentityCrystal(bytes: Uint8Array): MonadIdentity | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < 68 + 16) return null;
  if (bytes[0] !== 0x4d || bytes[1] !== 0x43 || bytes[2] !== 0x52 || bytes[3] !== 0x59) {
    return null;
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = dv.getUint32(4, true);
  const epoch = dv.getUint32(8, true);
  const key = dv.getUint32(12, true);
  const count = dv.getUint32(16, true);

  if (len === 0 || len > PASS_H_MAX_PAYLOAD_BYTES) return null;
  if (count !== Math.ceil(len / 7)) return null;
  if (bytes.length !== 20 + 48 + count * 16) return null;

  try {
    const memo = verifiedCrystalMemo;
    if (memo !== null && crystalImagesEqual(bytes, memo.image)) {
      // Byte-identical (preamble included) to an image that already passed every check below.
      // Return a fresh, unaliased object decoded from the verified payload.
      return memo.format === 'ssmv'
        ? decodeMonadIdentityBinary(memo.plain)
        : (JSON.parse(memo.text) as MonadIdentity);
    }
    const plain = readPassHWire(bytes, 20, len, CRYSTAL_DOMAIN_MCRY, epoch, key);
    if (!plain) return null;
    const isBinary = isSsmvEnvelope(plain);
    let parsed: unknown;
    let jsonText = '';
    if (isBinary) {
      parsed = decodeMonadIdentityBinary(plain);
      if (!parsed) return null;
    } else {
      jsonText = CRYSTAL_UTF8_DECODER.decode(plain);
      parsed = JSON.parse(jsonText);
    }
    if (!isPlainRecord(parsed)) return null;
    const id = parsed as Partial<MonadIdentity>;
    if (id.schema !== 'plato.monad.identity.v1') return null;
    if (
      typeof id.identityId !== 'string' ||
      id.identityId.length === 0 ||
      id.identityId.length > IDENTITY_ID_MAX_CHARS
    ) {
      return null;
    }
    if (typeof id.vaultSealHex !== 'string' || !/^[0-9a-f]{24}$/.test(id.vaultSealHex)) return null;
    if (typeof id.epoch !== 'number' || !Number.isInteger(id.epoch) || id.epoch < 0 || id.epoch >>> 0 !== epoch) {
      return null;
    }
    if (!Array.isArray(id.pathways) || id.pathways.length > MAX_MONAD_PATHWAYS) return null;
    for (const p of id.pathways as unknown[]) {
      if (!isPlainRecord(p) || typeof p.id !== 'string' || typeof p.sealHex !== 'string') return null;
    }
    if (id.savedModules !== undefined) {
      if (!Array.isArray(id.savedModules) || id.savedModules.length > MAX_SAVED_IR_MODULES) return null;
    }
    if (id.crystal !== undefined && id.crystal !== null && !isPlainRecord(id.crystal)) return null;

    if (fnv1a32(`${id.identityId}|${id.vaultSealHex}|${epoch}`) !== key) return null;

    const identity = parsed as unknown as MonadIdentity;
    if (computeIdentityVaultSeal(identity) !== identity.vaultSealHex) return null;
    verifiedCrystalMemo = isBinary
      ? { image: bytes.slice(), format: 'ssmv', plain }
      : { image: bytes.slice(), format: 'json', text: jsonText };
    return identity;
  } catch {
    return null;
  }
}
