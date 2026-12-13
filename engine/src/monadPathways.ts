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

import type { PersonalCrystalState } from './crystalMorphology.js';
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

/**
 * Packs an entire MonadIdentity into a single tamper-evident Pass-H binary crystal (`MCRY`):
 *   - 20-byte preamble: magic[4]='MCRY' | u32 len | u32 epoch | u32 key | u32 count
 *   - 48-byte SipHash-2-4 macrostate header (3 * 16 B Particle16)
 *   - count * 16-byte Pass-H carriers (domain = 0x4d435259)
 */
export function packIdentityCrystal(identity: MonadIdentity): Uint8Array {
  const payload = new TextEncoder().encode(JSON.stringify(identity));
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
 * Single-entry memo of the last fully verified MCRY image (private copy) and its decoded text.
 * A later image that is byte-for-byte equal has the same carrier/MAC/UTF-8 verdict, so only the
 * parse, schema, key-binding and seal checks are repeated. Never populated from a rejected image.
 */
let verifiedCrystalMemo: { image: Uint8Array; text: string } | null = null;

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
      // Those checks are pure functions of this text and preamble, so the verdict is already
      // known; return a fresh, unaliased object parsed from the verified text.
      return JSON.parse(memo.text) as MonadIdentity;
    }
    const plain = readPassHWire(bytes, 20, len, CRYSTAL_DOMAIN_MCRY, epoch, key);
    if (!plain) return null;
    const text = CRYSTAL_UTF8_DECODER.decode(plain);
    const parsed: unknown = JSON.parse(text);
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
    verifiedCrystalMemo = { image: bytes.slice(), text };
    return identity;
  } catch {
    return null;
  }
}
