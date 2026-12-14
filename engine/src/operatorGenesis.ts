// operatorGenesis.ts — live operator genesis: a new operator from a specification, verified and grafted
//
// The crystal's operator catalog is not a ceiling. Given a specification the catalog does not hold,
// this module synthesizes an operator, verifies it three independent ways and grafts it into the live
// crystal vault, in one pass with no model call:
//
//   word law      Every operator is a function on one 256-bit slab of eight uint32 words: the coordinates
//                 of an element on the basis of K = Q(sqrt 2, sqrt 3, sqrt 5) (kField.ts: 1, sqrt 2,
//                 sqrt 3, sqrt 6, sqrt 5, sqrt 10, sqrt 15, sqrt 30), each word under arithmetic mod 2^32.
//                 That signature is invariant: `void op(uint32_t k[8])`. Wider arithmetic (a 64-bit add,
//                 a 64-bit rotation, a 256-bit shift) is written out in 32-bit words.
//   synthesis     The specification gives its exact semantics as an oracle. The synthesizer never reads
//                 the oracle's text; it draws reference vectors from it and looks for a composition of
//                 word-law stages (twelve parametric families) that reproduces them, solving each
//                 family's parameters exactly from the vectors.
//   controller    The search is run by an adaptive recursive branching controller with four decisions:
//                   Stop    a hypothesis reproduces the search vectors and then held-out vectors
//                   Retry   a family does not fit: its pocket is unfolded and the next family is tried
//                   Deepen  no single stage fits: a deeper composition is searched (a uniform stage
//                           peeled off the front, the rest solved again)
//                   Split   the specification states its stages, or the depth budget is spent: each
//                           stage becomes a sub-problem with its own vectors, solved on a mounted child
//                           and verified alone, then the composition is verified as a whole
//                 Family preferences are one 64-bit word of shared weights held in an N5 root
//                 (softspaceUniversal.ts): every hypothesis is an isolated N5 pocket, an XOR overlay over
//                 that word, read in place and never copied. A pocket that fails is closed and the root's
//                 carriers are compared with what they were (0 bits leaked); a pocket that verifies is
//                 committed, so later problems try the family that worked first.
//   dso           The synthesized C11 is compiled alone with `-O3 -std=c11 -Wall -Wextra -Werror` into
//                 a shared object, and a separately compiled verifier loads it and runs held-out
//                 reference vectors through it: 0 mismatches and the reference's own output digest, or
//                 the operator is refused.
//   resident      The same source is compiled for RV32 and run in resident softspace under the word law
//                 (softspaceRunEgress.ts): the output leaves under an HWM1 frame that is opened and
//                 verified, the run rewinds exactly, and the bytes are the reference's.
//   graft         The operator and its sealed source enter the crystal's overlay vault
//                 (sovereignOverlayVault.ts over the incremental seal): O(changed) carriers, and the
//                 graft is taken back and applied again with every word of the vault compared.
//
// Where this text names the work of others it follows the specification it was built to: the 8 x uint32
// slab and resident execution are read from the engine's own modules; the controller's four decisions
// and the dso discipline are implemented here to their stated meaning, with no code taken from elsewhere.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { K_BASIS_NAMES } from './kField.js';
import { overlayRecordDigest, stableStringify, type CrystallizedOperator } from './crystalMorphology.js';
import { computeConceptSpectrum, type SavedIrModule } from './monadPathways.js';
import { findToolchain } from './softspaceRun.js';
import { compileRv32SourcesSealed, runRv32ObjectsSealed } from './softspaceRunEgress.js';
import { n5Close, n5Commit, n5Mount, n5Open, n5RootInit, n5RootRead, type N5Root } from './softspaceUniversal.js';
import type { SovereignOverlayVault, OverlayTransaction } from './sovereignOverlayVault.js';

export const SLAB_WORDS = 8;
export const SLAB_BITS = 256;
/** One 256-bit K-basis slab: eight uint32 words, word j the coordinate on K_BASIS_NAMES[j]. */
export type Slab = Uint32Array;

if (K_BASIS_NAMES.length !== SLAB_WORDS) throw new Error('the K basis has eight elements: one uint32 word each');

export interface GenesisStageSpec {
  name: string;
  statement: string;
  /** The stage's exact semantics. Only reference vectors are drawn from it. */
  reference: (k: Slab) => Slab;
}

export interface OperatorSpecification {
  id: string;
  title: string;
  domain: string;
  statement: string;
  /** The operator's exact semantics. Only reference vectors are drawn from it. */
  reference: (k: Slab) => Slab;
  /** The stages the specification states, in order; their composition is the operator. */
  stages?: GenesisStageSpec[];
}

// ── the uint32 word law: twelve families of stages on a slab ─────────────────────────────────

export type StageFamily =
  | 'xor_const' | 'add_const' | 'rotl32' | 'xorshift_right' | 'xorshift_left' | 'mul_odd'
  | 'permute' | 'xor_word' | 'add_word' | 'add64_pairs' | 'rotl64_pairs' | 'shl1_reduce';

export const STAGE_FAMILIES: readonly StageFamily[] = [
  'xor_const', 'add_const', 'rotl32', 'xorshift_right', 'xorshift_left', 'mul_odd',
  'permute', 'xor_word', 'add_word', 'add64_pairs', 'rotl64_pairs', 'shl1_reduce',
];

/** One stage: a family and its solved parameters (one per word, or one per 64-bit pair). */
export interface SynthesizedStage {
  family: StageFamily;
  params: number[];
}

const rotl32 = (x: number, r: number): number => (r === 0 ? x >>> 0 : ((x << r) | (x >>> (32 - r))) >>> 0);

/** Applies a stage to a slab in place, under the word law (this is what the emitted C does). */
export function applyStage(stage: SynthesizedStage, k: Slab): void {
  const p = stage.params;
  switch (stage.family) {
    case 'xor_const': for (let i = 0; i < 8; i++) k[i] = (k[i] ^ p[i]) >>> 0; return;
    case 'add_const': for (let i = 0; i < 8; i++) k[i] = (k[i] + p[i]) >>> 0; return;
    case 'rotl32': for (let i = 0; i < 8; i++) k[i] = rotl32(k[i], p[i]); return;
    case 'xorshift_right': for (let i = 0; i < 8; i++) if (p[i]) k[i] = (k[i] ^ (k[i] >>> p[i])) >>> 0; return;
    case 'xorshift_left': for (let i = 0; i < 8; i++) if (p[i]) k[i] = (k[i] ^ (k[i] << p[i])) >>> 0; return;
    case 'mul_odd': for (let i = 0; i < 8; i++) k[i] = Math.imul(k[i], p[i]) >>> 0; return;
    case 'permute': { const t = k.slice(); for (let i = 0; i < 8; i++) k[i] = t[p[i]]; return; }
    case 'xor_word': { const t = k.slice(); for (let i = 0; i < 8; i++) if (p[i] >= 0) k[i] = (t[i] ^ t[p[i]]) >>> 0; return; }
    case 'add_word': { const t = k.slice(); for (let i = 0; i < 8; i++) if (p[i] >= 0) k[i] = (t[i] + t[p[i]]) >>> 0; return; }
    case 'add64_pairs': {
      const t = k.slice();
      for (let j = 0; j < 4; j++) {
        const m = p[j];
        if (m < 0) continue;
        const lo = (t[2 * j] + t[2 * m]) >>> 0;
        const carry = lo < t[2 * j] ? 1 : 0;
        k[2 * j] = lo;
        k[2 * j + 1] = (t[2 * j + 1] + t[2 * m + 1] + carry) >>> 0;
      }
      return;
    }
    case 'rotl64_pairs': {
      for (let j = 0; j < 4; j++) {
        let r = p[j];
        let lo = k[2 * j], hi = k[2 * j + 1];
        if (r >= 32) { const s = lo; lo = hi; hi = s; r -= 32; }
        if (r > 0) { const nlo = ((lo << r) | (hi >>> (32 - r))) >>> 0; hi = ((hi << r) | (lo >>> (32 - r))) >>> 0; lo = nlo; }
        k[2 * j] = lo; k[2 * j + 1] = hi;
      }
      return;
    }
    case 'shl1_reduce': {
      const carry = k[7] >>> 31;
      for (let i = 7; i > 0; i--) k[i] = ((k[i] << 1) | (k[i - 1] >>> 31)) >>> 0;
      k[0] = (k[0] << 1) >>> 0;
      if (carry) for (let i = 0; i < 8; i++) k[i] = (k[i] ^ p[i]) >>> 0;
      return;
    }
  }
}

const hex = (v: number): string => `0x${(v >>> 0).toString(16).padStart(8, '0')}u`;

/** The C11 of a stage on `uint32_t k[8]`: statements only, every operation in 32-bit words. */
export function emitStageC(stage: SynthesizedStage): string[] {
  const p = stage.params;
  const out: string[] = [];
  const snapshot = (): void => { out.push(`const uint32_t t[8] = { k[0], k[1], k[2], k[3], k[4], k[5], k[6], k[7] };`); };
  switch (stage.family) {
    case 'xor_const': for (let i = 0; i < 8; i++) if (p[i]) out.push(`k[${i}] ^= ${hex(p[i])};`); break;
    case 'add_const': for (let i = 0; i < 8; i++) if (p[i]) out.push(`k[${i}] += ${hex(p[i])};`); break;
    case 'rotl32': for (let i = 0; i < 8; i++) if (p[i]) out.push(`k[${i}] = (k[${i}] << ${p[i]}) | (k[${i}] >> ${32 - p[i]});`); break;
    case 'xorshift_right': for (let i = 0; i < 8; i++) if (p[i]) out.push(`k[${i}] ^= k[${i}] >> ${p[i]};`); break;
    case 'xorshift_left': for (let i = 0; i < 8; i++) if (p[i]) out.push(`k[${i}] ^= k[${i}] << ${p[i]};`); break;
    case 'mul_odd': for (let i = 0; i < 8; i++) if (p[i] !== 1) out.push(`k[${i}] *= ${hex(p[i])};`); break;
    case 'permute': snapshot(); for (let i = 0; i < 8; i++) if (p[i] !== i) out.push(`k[${i}] = t[${p[i]}];`); break;
    case 'xor_word': snapshot(); for (let i = 0; i < 8; i++) if (p[i] >= 0) out.push(`k[${i}] = t[${i}] ^ t[${p[i]}];`); break;
    case 'add_word': snapshot(); for (let i = 0; i < 8; i++) if (p[i] >= 0) out.push(`k[${i}] = t[${i}] + t[${p[i]}];`); break;
    case 'add64_pairs':
      snapshot();
      for (let j = 0; j < 4; j++) {
        const m = p[j];
        if (m < 0) continue;
        out.push(`k[${2 * j}] = t[${2 * j}] + t[${2 * m}];`);
        out.push(`k[${2 * j + 1}] = t[${2 * j + 1}] + t[${2 * m + 1}] + (uint32_t)(k[${2 * j}] < t[${2 * j}]);`);
      }
      break;
    case 'rotl64_pairs':
      snapshot();
      for (let j = 0; j < 4; j++) {
        const r = p[j];
        if (r === 0) continue;
        const [lo, hi] = r >= 32 ? [`t[${2 * j + 1}]`, `t[${2 * j}]`] : [`t[${2 * j}]`, `t[${2 * j + 1}]`];
        const s = r % 32;
        if (s === 0) { out.push(`k[${2 * j}] = ${lo};`, `k[${2 * j + 1}] = ${hi};`); continue; }
        out.push(`k[${2 * j}] = (${lo} << ${s}) | (${hi} >> ${32 - s});`, `k[${2 * j + 1}] = (${hi} << ${s}) | (${lo} >> ${32 - s});`);
      }
      break;
    case 'shl1_reduce':
      out.push(`const uint32_t mask = 0u - (k[7] >> 31);`);
      for (let i = 7; i > 0; i--) out.push(`k[${i}] = (k[${i}] << 1) | (k[${i - 1}] >> 31);`);
      out.push(`k[0] <<= 1;`);
      for (let i = 0; i < 8; i++) if (p[i]) out.push(`k[${i}] ^= ${hex(p[i])} & mask;`);
      break;
  }
  return out;
}

export function describeStage(stage: SynthesizedStage): string {
  const p = stage.params;
  const words = (f: (v: number, i: number) => string | null): string => p.map(f).filter((s): s is string => s !== null).join(', ');
  switch (stage.family) {
    case 'xor_const': return `xor constants (${words((v, i) => (v ? `k${i}^=${hex(v)}` : null))})`;
    case 'add_const': return `add constants (${words((v, i) => (v ? `k${i}+=${hex(v)}` : null))})`;
    case 'rotl32': return `rotate words left (${words((v, i) => (v ? `k${i}<<<${v}` : null))})`;
    case 'xorshift_right': return `xorshift right (${words((v, i) => (v ? `k${i}^=k${i}>>${v}` : null))})`;
    case 'xorshift_left': return `xorshift left (${words((v, i) => (v ? `k${i}^=k${i}<<${v}` : null))})`;
    case 'mul_odd': return `multiply by odd constants (${words((v, i) => (v !== 1 ? `k${i}*=${hex(v)}` : null))})`;
    case 'permute': return `permute words (${p.join(' ')})`;
    case 'xor_word': return `xor words (${words((v, i) => (v >= 0 ? `k${i}^=k${v}` : null))})`;
    case 'add_word': return `add words (${words((v, i) => (v >= 0 ? `k${i}+=k${v}` : null))})`;
    case 'add64_pairs': return `64-bit add of word pairs with carry (${words((v, j) => (v >= 0 ? `q${j}+=q${v}` : null))})`;
    case 'rotl64_pairs': return `64-bit rotate of word pairs (${words((v, j) => (v ? `q${j}<<<${v}` : null))})`;
    case 'shl1_reduce': return `256-bit shift left by one with reduction (R = ${p.map((v) => (v >>> 0).toString(16)).reverse().join('_')})`;
  }
}

// ── reference vectors ────────────────────────────────────────────────────────────────────────

export interface VectorSet {
  inputs: Slab[];
  outputs: Slab[];
}

function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Deterministic vectors of an oracle: edge slabs first (zero, ones, single bits, the top bit), then seeded random slabs. */
export function drawVectors(reference: (k: Slab) => Slab, count: number, seedText: string): VectorSet {
  let state = fnv1a32(seedText) || 1;
  const next = (): number => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  const edges: Slab[] = [
    new Uint32Array(8), new Uint32Array(8).fill(0xffffffff),
    Uint32Array.of(1, 0, 0, 0, 0, 0, 0, 0), Uint32Array.of(0, 0, 0, 0, 0, 0, 0, 0x80000000),
    Uint32Array.of(0xffffffff, 0, 0xffffffff, 0, 0xffffffff, 0, 0xffffffff, 0), Uint32Array.of(0x80000000, 0x7fffffff, 1, 0xfffffffe, 0x55555555, 0xaaaaaaaa, 0x0f0f0f0f, 0xf0f0f0f0),
  ];
  const inputs: Slab[] = [];
  for (let v = 0; v < count; v++) {
    if (v < edges.length) { inputs.push(edges[v].slice()); continue; }
    const k = new Uint32Array(8);
    for (let i = 0; i < 8; i++) k[i] = next();
    inputs.push(k);
  }
  const outputs = inputs.map((k) => {
    const out = reference(k.slice());
    if (!(out instanceof Uint32Array) || out.length !== SLAB_WORDS) throw new Error('a reference returns one slab of eight uint32 words');
    return out.slice();
  });
  return { inputs, outputs };
}

/** FNV-1a 64 over the output slabs, words little-endian: the digest the dso verifier prints. */
export function vectorDigest(slabs: readonly Slab[]): string {
  let h = 0xcbf29ce484222325n;
  for (const k of slabs) for (let i = 0; i < 8; i++) for (let b = 0; b < 4; b++) {
    h ^= BigInt((k[i] >>> (8 * b)) & 0xff);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

// ── exact solvers: the parameters of a family from vectors alone, or null ────────────────────

type Solver = (ins: readonly Slab[], outs: readonly Slab[]) => number[] | null;

const every = (ins: readonly Slab[], f: (v: number) => boolean): boolean => { for (let v = 0; v < ins.length; v++) if (!f(v)) return false; return true; };

function perWord(ins: readonly Slab[], outs: readonly Slab[], candidates: readonly number[], fit: (x: number, c: number) => number, identity: number): number[] | null {
  const params: number[] = [];
  let moved = false;
  for (let i = 0; i < 8; i++) {
    let found: number | null = null;
    for (const c of candidates) {
      if (every(ins, (v) => fit(ins[v][i], c) === outs[v][i])) { found = c; break; }
    }
    if (found === null) return null;
    if (found !== identity) moved = true;
    params.push(found);
  }
  return moved ? params : null;
}

const RANGE32 = Array.from({ length: 32 }, (_, r) => r);
const RANGE64 = Array.from({ length: 64 }, (_, r) => r);

function inverseOdd(x: number): number {
  let inv = x;
  for (let i = 0; i < 5; i++) inv = Math.imul(inv, 2 - Math.imul(x, inv));
  return inv >>> 0;
}

const SOLVERS: Record<StageFamily, Solver> = {
  xor_const: (ins, outs) => {
    const c = Array.from({ length: 8 }, (_, i) => (ins[0][i] ^ outs[0][i]) >>> 0);
    if (c.every((v) => v === 0)) return null;
    return every(ins, (v) => c.every((ci, i) => ((ins[v][i] ^ ci) >>> 0) === outs[v][i])) ? c : null;
  },
  add_const: (ins, outs) => {
    const c = Array.from({ length: 8 }, (_, i) => (outs[0][i] - ins[0][i]) >>> 0);
    if (c.every((v) => v === 0)) return null;
    return every(ins, (v) => c.every((ci, i) => ((ins[v][i] + ci) >>> 0) === outs[v][i])) ? c : null;
  },
  rotl32: (ins, outs) => perWord(ins, outs, RANGE32, rotl32, 0),
  xorshift_right: (ins, outs) => perWord(ins, outs, RANGE32, (x, s) => (s ? (x ^ (x >>> s)) >>> 0 : x), 0),
  xorshift_left: (ins, outs) => perWord(ins, outs, RANGE32, (x, s) => (s ? (x ^ (x << s)) >>> 0 : x), 0),
  mul_odd: (ins, outs) => {
    const params: number[] = [];
    for (let i = 0; i < 8; i++) {
      const v0 = ins.findIndex((k) => (k[i] & 1) === 1);
      if (v0 < 0) return null;
      const c = Math.imul(outs[v0][i], inverseOdd(ins[v0][i])) >>> 0;
      if ((c & 1) === 0 || !every(ins, (v) => (Math.imul(ins[v][i], c) >>> 0) === outs[v][i])) return null;
      params.push(c);
    }
    return params.every((c) => c === 1) ? null : params;
  },
  permute: (ins, outs) => {
    const params: number[] = [];
    const used = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let found = -1;
      for (let j = 0; j < 8; j++) if (!used.has(j) && every(ins, (v) => outs[v][i] === ins[v][j])) { found = j; break; }
      if (found < 0) return null;
      used.add(found);
      params.push(found);
    }
    return params.every((j, i) => j === i) ? null : params;
  },
  xor_word: (ins, outs) => wordPair(ins, outs, (a, b) => (a ^ b) >>> 0),
  add_word: (ins, outs) => wordPair(ins, outs, (a, b) => (a + b) >>> 0),
  add64_pairs: (ins, outs) => {
    const params: number[] = [];
    let moved = false;
    for (let j = 0; j < 4; j++) {
      if (every(ins, (v) => outs[v][2 * j] === ins[v][2 * j] && outs[v][2 * j + 1] === ins[v][2 * j + 1])) { params.push(-1); continue; }
      let found = -1;
      for (let m = 0; m < 4 && found < 0; m++) {
        if (m === j) continue;
        if (every(ins, (v) => {
          const lo = (ins[v][2 * j] + ins[v][2 * m]) >>> 0;
          const hi = (ins[v][2 * j + 1] + ins[v][2 * m + 1] + (lo < ins[v][2 * j] ? 1 : 0)) >>> 0;
          return lo === outs[v][2 * j] && hi === outs[v][2 * j + 1];
        })) found = m;
      }
      if (found < 0) return null;
      moved = true;
      params.push(found);
    }
    return moved ? params : null;
  },
  rotl64_pairs: (ins, outs) => {
    const params: number[] = [];
    let moved = false;
    for (let j = 0; j < 4; j++) {
      let found = -1;
      for (const r of RANGE64) {
        if (every(ins, (v) => {
          let lo = ins[v][2 * j], hi = ins[v][2 * j + 1], s = r;
          if (s >= 32) { const t = lo; lo = hi; hi = t; s -= 32; }
          if (s > 0) { const nlo = ((lo << s) | (hi >>> (32 - s))) >>> 0; hi = ((hi << s) | (lo >>> (32 - s))) >>> 0; lo = nlo; }
          return lo === outs[v][2 * j] && hi === outs[v][2 * j + 1];
        })) { found = r; break; }
      }
      if (found < 0) return null;
      if (found !== 0) moved = true;
      params.push(found);
    }
    return moved ? params : null;
  },
  shl1_reduce: (ins, outs) => {
    let R: number[] | null = null;
    let sawClear = false;
    for (let v = 0; v < ins.length; v++) {
      const k = ins[v];
      const shifted = new Uint32Array(8);
      for (let i = 7; i > 0; i--) shifted[i] = ((k[i] << 1) | (k[i - 1] >>> 31)) >>> 0;
      shifted[0] = (k[0] << 1) >>> 0;
      if (k[7] >>> 31) {
        const r = Array.from({ length: 8 }, (_, i) => (shifted[i] ^ outs[v][i]) >>> 0);
        if (R === null) R = r;
        else if (!R.every((x, i) => x === r[i])) return null;
      } else {
        sawClear = true;
        for (let i = 0; i < 8; i++) if (shifted[i] !== outs[v][i]) return null;
      }
    }
    return R !== null && sawClear ? R : null;
  },
};

function wordPair(ins: readonly Slab[], outs: readonly Slab[], op: (a: number, b: number) => number): number[] | null {
  const params: number[] = [];
  let moved = false;
  for (let i = 0; i < 8; i++) {
    if (every(ins, (v) => outs[v][i] === ins[v][i])) { params.push(-1); continue; }
    let found = -1;
    for (let j = 0; j < 8 && found < 0; j++) {
      if (j !== i && every(ins, (v) => op(ins[v][i], ins[v][j]) === outs[v][i])) found = j;
    }
    if (found < 0) return null;
    moved = true;
    params.push(found);
  }
  return moved ? params : null;
}

/** Uniform stages a deeper search peels off the front of a composition (the same parameter on every word). */
function peelCandidates(): SynthesizedStage[] {
  const out: SynthesizedStage[] = [];
  for (let r = 1; r < 32; r++) out.push({ family: 'rotl32', params: new Array(8).fill(r) });
  for (let s = 1; s < 32; s++) out.push({ family: 'xorshift_right', params: new Array(8).fill(s) });
  for (let s = 1; s < 32; s++) out.push({ family: 'xorshift_left', params: new Array(8).fill(s) });
  for (const c of [3, 5, 7, 9, 11, 13, 15, 17]) out.push({ family: 'mul_odd', params: new Array(8).fill(c) });
  return out;
}
const PEEL = peelCandidates();

// ── the adaptive recursive branching controller ──────────────────────────────────────────────

export type ControllerAction = 'deepen' | 'retry' | 'split' | 'stop';

export interface ControllerDecision {
  action: ControllerAction;
  /** The problem the decision was taken on (the operator's id, or `<id>/<stage name>`). */
  task: string;
  depth: number;
  family?: StageFamily;
  detail: string;
}

export interface ControllerLedger {
  decisions: ControllerDecision[];
  counts: Record<ControllerAction, number>;
  pockets: { opened: number; unfolded: number; committed: number; mounted: number };
  /** Bits of the shared weight carriers that differed from their value before a pocket that was unfolded. */
  leakedBits: number;
}

export interface SynthesisOutcome {
  resolved: boolean;
  stages: SynthesizedStage[];
  /** Names of the sub-problems, when the operator was split. */
  split: string[];
  ledger: ControllerLedger;
  /** The shared weight word before and after (hex). */
  weights: { before: string; after: string };
  searchVectors: number;
  heldOutVectors: number;
  reason: string;
}

const WEIGHT_KEY = 0x47454e53; // 'GENS'

const carriersOf = (root: N5Root): number[] => [...root.p[0], ...root.p[1]];
const popcount32 = (x: number): number => { let v = x >>> 0, n = 0; while (v) { v &= v - 1; n++; } return n; };

/**
 * The controller. Its only state is the shared weight word (four bits a family, in an N5 root) and
 * its ledger. One instance solves many problems: what one problem commits, the next one reads.
 */
export class BranchingController {
  readonly ledger: ControllerLedger = {
    decisions: [], counts: { deepen: 0, retry: 0, split: 0, stop: 0 }, pockets: { opened: 0, unfolded: 0, committed: 0, mounted: 0 }, leakedBits: 0,
  };
  private root: N5Root;
  private pocketId = 1;

  constructor(weightWord: bigint = 0n) {
    this.root = n5RootInit(weightWord, WEIGHT_KEY);
  }

  get weightWord(): bigint {
    const w = n5RootRead(this.root);
    if (w === null) throw new Error('the shared weight carriers do not verify');
    return w;
  }

  private note(d: ControllerDecision): void {
    this.ledger.decisions.push(d);
    this.ledger.counts[d.action]++;
  }

  private order(root: N5Root): StageFamily[] {
    const w = n5RootRead(root) ?? 0n;
    const weight = (f: StageFamily): number => Number((w >> BigInt(4 * STAGE_FAMILIES.indexOf(f))) & 15n);
    return [...STAGE_FAMILIES].sort((a, b) => weight(b) - weight(a) || STAGE_FAMILIES.indexOf(a) - STAGE_FAMILIES.indexOf(b));
  }

  /** The XOR delta that raises one family's weight by one (saturating at 15). */
  private raise(root: N5Root, family: StageFamily): bigint {
    const w = n5RootRead(root) ?? 0n;
    const at = BigInt(4 * STAGE_FAMILIES.indexOf(family));
    const cur = (w >> at) & 15n;
    const next = cur < 15n ? cur + 1n : 15n;
    return (cur ^ next) << at;
  }

  /** Runs `attempt` in an isolated pocket over `root`: committed when it returns stages, unfolded with a leak check otherwise. */
  private pocket(root: N5Root, delta: (stages: SynthesizedStage[]) => bigint, attempt: () => SynthesizedStage[] | null): SynthesizedStage[] | null {
    const before = carriersOf(root);
    const probe = n5Open(root, 0n, this.pocketId++);
    if (!probe) throw new Error('an N5 pocket could not be opened: the weight carriers do not verify');
    this.ledger.pockets.opened++;
    const stages = attempt();
    // the probe pocket held the hypothesis; it is unfolded either way, and a verified one is re-opened with its delta
    if (!n5Close(root, probe)) throw new Error('an N5 pocket did not unfold');
    const after = carriersOf(root);
    for (let i = 0; i < before.length; i++) this.ledger.leakedBits += popcount32(before[i] ^ after[i]);
    if (!stages) {
      this.ledger.pockets.unfolded++;
      return null;
    }
    const win = n5Open(root, delta(stages), this.pocketId++);
    if (!win || !n5Commit(root, win)) throw new Error('an N5 pocket did not commit');
    this.ledger.pockets.committed++;
    return stages;
  }

  /** One stage at depth 1: every family in weight order, each in its own pocket. */
  private single(root: N5Root, task: string, search: VectorSet, held: VectorSet, depth: number): SynthesizedStage[] | null {
    for (const family of this.order(root)) {
      const found = this.pocket(root, () => this.raise(root, family), () => {
        const params = SOLVERS[family](search.inputs, search.outputs);
        if (!params) return null;
        const stage: SynthesizedStage = { family, params };
        return reproduces([stage], held) ? [stage] : null;
      });
      if (found) {
        this.note({ action: 'stop', task, depth, family, detail: describeStage(found[found.length - 1]) });
        return found;
      }
      this.note({ action: 'retry', task, depth, family, detail: `${family} does not reproduce the vectors: pocket unfolded` });
    }
    return null;
  }

  /** A composition of `depth` stages: uniform stages peeled off the front, the last stage solved exactly. */
  private deep(root: N5Root, task: string, search: VectorSet, held: VectorSet, depth: number): SynthesizedStage[] | null {
    this.note({ action: 'deepen', task, depth, detail: `no composition of ${depth - 1} stage${depth === 2 ? '' : 's'} fits: searching ${depth}` });
    // a short prefix of the search vectors decides most candidates; survivors are checked on all of them
    const quick: VectorSet = { inputs: search.inputs.slice(6, 12), outputs: search.outputs.slice(6, 12) };
    const walk = (prefix: SynthesizedStage[], ins: Slab[], level: number): SynthesizedStage[] | null => {
      if (level === depth) {
        for (const family of this.order(root)) {
          const params = SOLVERS[family](ins, quick.outputs);
          if (!params) continue;
          const stages = [...prefix, { family, params }];
          if (reproduces(stages, search) && reproduces(stages, held)) return stages;
        }
        return null;
      }
      for (const cand of PEEL) {
        const next = ins.map((k) => { const c = k.slice(); applyStage(cand, c); return c; });
        const found = walk([...prefix, cand], next, level + 1);
        if (found) return found;
      }
      return null;
    };
    const found = this.pocket(
      root,
      (stages) => stages.reduce((d, s) => d ^ this.raise(root, s.family), 0n),
      () => walk([], quick.inputs.map((k) => k.slice()), 1)
    );
    if (found) this.note({ action: 'stop', task, depth, detail: found.map(describeStage).join(' ; ') });
    return found;
  }

  /**
   * Solves one problem on `root`. Depth 1, then deeper compositions up to the budget, then a split into
   * the stated stages on a mounted child. Returns the stages, or null with the root as it was.
   */
  private solve(root: N5Root, task: string, reference: (k: Slab) => Slab, stated: GenesisStageSpec[] | undefined, split: string[]): SynthesizedStage[] | null {
    const search = drawVectors(reference, 24, `${task}:search`);
    const held = drawVectors(reference, 96, `${task}:held-out`);
    const one = this.single(root, task, search, held, 1);
    if (one) return one;
    // a problem with stated stages is probed one level deeper before it is split; an unstated one two
    const budget = stated && stated.length > 0 ? 2 : 3;
    for (let depth = 2; depth <= budget; depth++) {
      const found = this.deep(root, task, search, held, depth);
      if (found) return found;
    }
    if (!stated || stated.length === 0) return null;

    this.note({ action: 'split', task, depth: budget, detail: `into ${stated.length} stated stages: ${stated.map((s) => s.name).join(', ')}` });
    const before = carriersOf(root);
    const parent = n5Open(root, 0n, this.pocketId++);
    const child = parent ? n5Mount(root, parent) : null;
    if (!parent || !child) throw new Error('a child could not be mounted for the split');
    this.ledger.pockets.opened++;
    this.ledger.pockets.mounted++;
    const stages: SynthesizedStage[] = [];
    let failed: string | null = null;
    for (const s of stated) {
      const name = `${task}/${s.name}`;
      const sub = this.solve(child, name, s.reference, undefined, split);
      if (!sub) { failed = name; break; }
      split.push(name);
      stages.push(...sub);
    }
    const whole = failed === null && reproduces(stages, search) && reproduces(stages, held);
    const learned = (n5RootRead(child) ?? 0n) ^ (n5RootRead(root) ?? 0n);
    if (!n5Close(root, parent)) throw new Error('the split pocket did not unfold');
    const after = carriersOf(root);
    for (let i = 0; i < before.length; i++) this.ledger.leakedBits += popcount32(before[i] ^ after[i]);
    if (!whole) {
      // a failed sub-branch takes the whole split with it: what its siblings committed lived in the child
      this.ledger.pockets.unfolded++;
      this.note({ action: 'retry', task, depth: budget, detail: failed ? `${failed} was not resolved: the split is unfolded` : 'the composed stages do not reproduce the whole: the split is unfolded' });
      return null;
    }
    const win = n5Open(root, learned, this.pocketId++);
    if (!win || !n5Commit(root, win)) throw new Error('the split did not commit');
    this.ledger.pockets.committed++;
    this.note({ action: 'stop', task, depth: stages.length, detail: `the ${stated.length} stages compose to the operator on every held-out vector` });
    return stages;
  }

  /** Synthesizes an operator for a specification from reference vectors alone. */
  synthesize(spec: OperatorSpecification): SynthesisOutcome {
    const before = this.weightWord;
    const split: string[] = [];
    const first = this.ledger.decisions.length;
    const stages = this.solve(this.root, spec.id, spec.reference, spec.stages, split);
    const decisions = this.ledger.decisions.slice(first);
    const counts: Record<ControllerAction, number> = { deepen: 0, retry: 0, split: 0, stop: 0 };
    for (const d of decisions) counts[d.action]++;
    return {
      resolved: stages !== null,
      stages: stages ?? [],
      split,
      ledger: { decisions, counts, pockets: { ...this.ledger.pockets }, leakedBits: this.ledger.leakedBits },
      weights: { before: before.toString(16).padStart(16, '0'), after: this.weightWord.toString(16).padStart(16, '0') },
      searchVectors: 24,
      heldOutVectors: 96,
      reason: stages ? `${stages.length} stage${stages.length === 1 ? '' : 's'} reproduce the reference on every search and held-out vector` : 'no composition of word-law stages within the budget reproduces the reference',
    };
  }

  /** Exports an interoperable controller receipt (compatible with Morpheus <-> Plato adapters). */
  exportReceipt(resolved = true, verified = false): BranchingControllerLedgerReceipt {
    return {
      schema: 'aquarius.softspace.branching-controller.v1',
      invariantSignature: 'void op(uint32_t k[8])',
      n3aTrit: verified ? N3A_TRIT_VERIFIED : resolved ? N3A_TRIT_PROPOSED : N3A_TRIT_BASE,
      weightWordHex: this.weightWord.toString(16).padStart(16, '0'),
      counts: { ...this.ledger.counts },
      pockets: { ...this.ledger.pockets },
      leakedBits: this.ledger.leakedBits,
    };
  }

  /** Returns a clean adapter surface over this controller for cross-substrate orchestration. */
  toAdapter(): BranchingControllerAdapter {
    return createBranchingControllerAdapter(this);
  }
}

/** N3a 0-byte ternary provenance trit (parity with SS_N3A_TRIT_* in softspace_universal_substrate.h). */
export const N3A_TRIT_BASE = 0 as const;
export const N3A_TRIT_PROPOSED = 1 as const;
export const N3A_TRIT_VERIFIED = 2 as const;
export type N3aTrit = typeof N3A_TRIT_BASE | typeof N3A_TRIT_PROPOSED | typeof N3A_TRIT_VERIFIED;

export interface BranchingControllerLedgerReceipt {
  readonly schema: 'aquarius.softspace.branching-controller.v1';
  readonly invariantSignature: 'void op(uint32_t k[8])';
  readonly n3aTrit: N3aTrit;
  readonly weightWordHex: string;
  readonly counts: Readonly<Record<ControllerAction, number>>;
  readonly pockets: Readonly<ControllerLedger['pockets']>;
  readonly leakedBits: number;
}

/**
 * Clean adapter interface over `BranchingController`, preserving the `void op(uint32_t k[8])`
 * word-law signature, Deepen/Retry/Split/Stop ledger accounting, N3a 0-byte trit provenance,
 * and strict `leakedBits === 0` N5 pocket isolation.
 */
export interface BranchingControllerAdapter {
  readonly invariantSignature: 'void op(uint32_t k[8])';
  readonly controller: BranchingController;
  synthesize(spec: OperatorSpecification): SynthesisOutcome;
  weightWord(): bigint;
  ledger(): ControllerLedger;
  n3aTritFor(resolved: boolean, verified: boolean): N3aTrit;
  receipt(resolved?: boolean, verified?: boolean): BranchingControllerLedgerReceipt;
}

export function createBranchingControllerAdapter(
  controller: BranchingController = new BranchingController(),
): BranchingControllerAdapter {
  return {
    invariantSignature: 'void op(uint32_t k[8])',
    controller,
    synthesize: (spec) => controller.synthesize(spec),
    weightWord: () => controller.weightWord,
    ledger: () => controller.ledger,
    n3aTritFor: (resolved, verified) => (verified ? N3A_TRIT_VERIFIED : resolved ? N3A_TRIT_PROPOSED : N3A_TRIT_BASE),
    receipt: (resolved = true, verified = false) => controller.exportReceipt(resolved, verified),
  };
}

/** Whether a composition reproduces every vector of a set. */
export function reproduces(stages: readonly SynthesizedStage[], vectors: VectorSet): boolean {
  for (let v = 0; v < vectors.inputs.length; v++) {
    const k = vectors.inputs[v].slice();
    for (const s of stages) applyStage(s, k);
    const want = vectors.outputs[v];
    for (let i = 0; i < 8; i++) if (k[i] !== want[i]) return false;
  }
  return true;
}

// ── C11 emission ─────────────────────────────────────────────────────────────────────────────

export const operatorSymbol = (specId: string): string => `genesis_${specId.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`;

/** The operator as one freestanding C11 translation unit: `void <symbol>(uint32_t k[8])`. */
export function emitOperatorC(spec: Pick<OperatorSpecification, 'id' | 'title'>, stages: readonly SynthesizedStage[]): { source: string; symbol: string } {
  const symbol = operatorSymbol(spec.id);
  const body = stages
    .map((s, n) => `  /* stage ${n + 1}: ${describeStage(s)} */\n  {\n${emitStageC(s).map((l) => `    ${l}`).join('\n')}\n  }`)
    .join('\n');
  const source = `/* ${spec.id}: ${spec.title}
 * Synthesized by operator genesis (engine/src/operatorGenesis.ts) from reference vectors.
 * One 256-bit K-basis slab of eight uint32 words, in place, under the word law (arithmetic mod 2^32).
 */
#include <stdint.h>

void ${symbol}(uint32_t k[8]);

void ${symbol}(uint32_t k[8]) {
${body}
}
`;
  return { source, symbol };
}

// ── dso verification: independent strict native compilation and a differential check ─────────

export const DSO_FLAGS = ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror'] as const;

const DSO_VERIFIER_C = `/* dso_verify: loads one operator from a shared object and runs reference vectors through it.
 * usage: dso_verify <shared object> <symbol> <vectors file>
 * vectors file: uint32 count, then count * (8 input words, 8 expected output words), little-endian.
 * prints: vectors <n> mismatches <m> digest <fnv1a64 of the operator's outputs>; exit 0 iff m == 0. */
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

typedef void (*slab_fn)(uint32_t k[8]);

static int read_word(FILE *f, uint32_t *v) {
  unsigned char b[4];
  if (fread(b, 1, 4, f) != 4) return 0;
  *v = (uint32_t)b[0] | ((uint32_t)b[1] << 8) | ((uint32_t)b[2] << 16) | ((uint32_t)b[3] << 24);
  return 1;
}

int main(int argc, char **argv) {
  if (argc != 4) {
    fprintf(stderr, "usage: dso_verify <shared object> <symbol> <vectors file>\\n");
    return 2;
  }
  void *handle = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!handle) {
    fprintf(stderr, "dso_verify: the shared object did not load\\n");
    return 3;
  }
  void *sym = dlsym(handle, argv[2]);
  if (!sym) {
    fprintf(stderr, "dso_verify: the symbol is not exported\\n");
    return 3;
  }
  slab_fn fn;
  memcpy(&fn, &sym, sizeof fn);
  int use_stdin = (strcmp(argv[3], "-") == 0);
  FILE *f = use_stdin ? stdin : fopen(argv[3], "rb");
  uint32_t count = 0;
  if (!f || !read_word(f, &count)) {
    if (!use_stdin && f) fclose(f);
    fprintf(stderr, "dso_verify: the vectors stream could not be read\\n");
    return 4;
  }
  uint64_t digest = 0xcbf29ce484222325ull;
  uint32_t mismatches = 0;
  for (uint32_t v = 0; v < count; v++) {
    uint32_t k[8], want[8];
    for (int i = 0; i < 8; i++) if (!read_word(f, &k[i])) { if (!use_stdin) fclose(f); return 4; }
    for (int i = 0; i < 8; i++) if (!read_word(f, &want[i])) { if (!use_stdin) fclose(f); return 4; }
    fn(k);
    uint32_t differs = 0;
    for (int i = 0; i < 8; i++) {
      differs |= k[i] ^ want[i];
      for (int b = 0; b < 4; b++) {
        digest ^= (uint64_t)((k[i] >> (8 * b)) & 0xffu);
        digest *= 0x100000001b3ull;
      }
    }
    if (differs) mismatches++;
  }
  if (!use_stdin) fclose(f);
  printf("vectors %u mismatches %u digest %016llx\\n", (unsigned)count, (unsigned)mismatches, (unsigned long long)digest);
  return mismatches == 0 ? 0 : 1;
}
`;

const DSO_VERIFIER_HASH = createHash('sha256').update(DSO_VERIFIER_C).digest('hex').slice(0, 16);
const dsoVerifierCache = new Map<string, string>();

function cachedDsoVerifier(cc: string): { path: string | null; diagnostic: string } {
  const key = `${cc}|${process.platform}|${DSO_VERIFIER_HASH}`;
  const hit = dsoVerifierCache.get(key);
  if (hit && existsSync(hit)) return { path: hit, diagnostic: '' };
  const ccTag = createHash('sha256').update(key).digest('hex').slice(0, 12);
  const cacheDir = join(tmpdir(), `aq-dso-verify-${DSO_VERIFIER_HASH}`);
  mkdirSync(cacheDir, { recursive: true });
  const verifier = join(cacheDir, `dso_verify_${ccTag}`);
  if (!existsSync(verifier)) {
    const tmpSrc = join(cacheDir, `dso_verify_${ccTag}_${process.pid}.c`);
    const tmpBin = join(cacheDir, `dso_verify_${ccTag}_${process.pid}.bin`);
    writeFileSync(tmpSrc, DSO_VERIFIER_C);
    const vb = spawnSync(
      cc,
      [...DSO_FLAGS, tmpSrc, '-o', tmpBin, ...(process.platform === 'linux' ? ['-ldl'] : [])],
      { encoding: 'utf8', timeout: 120_000 },
    );
    if (vb.status !== 0) {
      return { path: null, diagnostic: `the dso verifier did not compile: ${(vb.stderr || vb.error?.message || '').trim().slice(0, 2000)}` };
    }
    try {
      renameSync(tmpBin, verifier);
    } catch {
      if (!existsSync(verifier)) return { path: tmpBin, diagnostic: '' };
    }
  }
  dsoVerifierCache.set(key, verifier);
  return { path: verifier, diagnostic: '' };
}

export interface DsoVerdict {
  /** The operator compiled alone under the strict flags. */
  compiled: boolean;
  /** Every reference vector agreed and the output digest is the reference's. */
  equivalent: boolean;
  vectors: number;
  mismatches: number;
  digest: string;
  referenceDigest: string;
  compiler: string;
  flags: string;
  /** SHA-256 of the shared object that was checked. */
  dsoSha256: string;
  diagnostic: string;
}

const hostCompiler = (): string => process.env.AQ_HOST_CC ?? '/usr/bin/cc';

function vectorsFile(v: VectorSet): Uint8Array {
  const out = new Uint8Array(4 + v.inputs.length * 64);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, v.inputs.length, true);
  let at = 4;
  for (let n = 0; n < v.inputs.length; n++) {
    for (let i = 0; i < 8; i++, at += 4) dv.setUint32(at, v.inputs[n][i], true);
    for (let i = 0; i < 8; i++, at += 4) dv.setUint32(at, v.outputs[n][i], true);
  }
  return out;
}

/**
 * The dso discipline: the operator's source is compiled by itself with -O3 -std=c11 -Wall -Wextra -Werror
 * into a shared object; a verifier compiled the same way, which shares no code with the synthesizer, loads
 * it and runs the reference vectors. `workDir` receives the source, the object, the verifier and the vectors.
 */
export function verifyOperatorDso(source: string, symbol: string, vectors: VectorSet, workDir: string, name = symbol): DsoVerdict {
  mkdirSync(workDir, { recursive: true });
  const cc = hostCompiler();
  const referenceDigest = vectorDigest(vectors.outputs);
  const flags = DSO_FLAGS.join(' ');
  const verdict = (over: Partial<DsoVerdict>): DsoVerdict => ({
    compiled: false, equivalent: false, vectors: vectors.inputs.length, mismatches: -1, digest: '', referenceDigest, compiler: cc, flags, dsoSha256: '', diagnostic: '', ...over,
  });
  const src = join(workDir, `${name}.c`);
  const dso = join(workDir, `${name}.dso`);
  writeFileSync(src, source);
  const build = spawnSync(cc, [...DSO_FLAGS, '-fPIC', '-shared', src, '-o', dso], { encoding: 'utf8', timeout: 120_000 });
  if (build.status !== 0) return verdict({ diagnostic: (build.stderr || build.error?.message || 'the operator did not compile').trim().slice(0, 2000) });

  const { path: verifier, diagnostic: verifierDiag } = cachedDsoVerifier(cc);
  if (!verifier) return verdict({ compiled: true, diagnostic: verifierDiag });
  const dsoSha256 = createHash('sha256').update(readFileSync(dso)).digest('hex');
  const run = spawnSync(verifier, [dso, symbol, '-'], {
    input: Buffer.from(vectorsFile(vectors)),
    encoding: 'utf8',
    timeout: 120_000,
  });
  const m = /^vectors (\d+) mismatches (\d+) digest ([0-9a-f]{16})$/m.exec(run.stdout || '');
  if (!m) return verdict({ compiled: true, dsoSha256, diagnostic: (run.stderr || 'the dso verifier gave no verdict').trim().slice(0, 2000) });
  const mismatches = Number(m[2]);
  const equivalent = run.status === 0 && Number(m[1]) === vectors.inputs.length && mismatches === 0 && m[3] === referenceDigest;
  return verdict({ compiled: true, equivalent, mismatches, digest: m[3], dsoSha256, diagnostic: equivalent ? '' : `${mismatches} of ${m[1]} vectors differ from the reference` });
}

// ── resident softspace: the operator under the RV32 word law, HWM1-framed ────────────────────

export interface ResidentVerdict {
  /** A riscv32 clang is present and the run took place. */
  available: boolean;
  /** The bytes that left the run are the reference outputs. */
  equivalent: boolean;
  /** The run's HWM1 frame was sealed by the program's egress and verified on this side. */
  frameVerified: boolean;
  rewindExact: boolean;
  law: string;
  instructions: number;
  vectors: number;
  reason: string;
}

/** A program for resident softspace: the operator, its input slabs, and the outputs written out byte by byte. */
export function residentProgram(source: string, symbol: string, inputs: readonly Slab[]): string {
  const rows = inputs.map((k) => `  { ${Array.from(k, hex).join(', ')} },`).join('\n');
  return `#include "softspace.h"
${source}
static const uint32_t GENESIS_IN[${inputs.length}][8] = {
${rows}
};

int main(void) {
  for (unsigned v = 0; v < ${inputs.length}u; v++) {
    uint32_t k[8];
    for (unsigned i = 0; i < 8u; i++) k[i] = GENESIS_IN[v][i];
    ${symbol}(k);
    for (unsigned i = 0; i < 8u; i++)
      for (unsigned b = 0; b < 4u; b++) softspace_out((int)((k[i] >> (8u * b)) & 0xffu));
  }
  return 0;
}
`;
}

/** Runs the operator in resident softspace on the given vectors and compares what leaves the run with the reference. */
export async function runOperatorResident(source: string, symbol: string, vectors: VectorSet): Promise<ResidentVerdict> {
  const base: ResidentVerdict = { available: false, equivalent: false, frameVerified: false, rewindExact: false, law: '', instructions: 0, vectors: vectors.inputs.length, reason: '' };
  if (!findToolchain().clang) return { ...base, reason: 'no clang that targets riscv32 on this machine' };
  try {
    const objects = compileRv32SourcesSealed([{ name: `${symbol}.c`, source: residentProgram(source, symbol, vectors.inputs) }]);
    const run = await runRv32ObjectsSealed(objects, { maxSteps: 20_000_000 });
    const want = new Uint8Array(vectors.outputs.length * 32);
    vectors.outputs.forEach((k, n) => { for (let i = 0; i < 8; i++) for (let b = 0; b < 4; b++) want[n * 32 + i * 4 + b] = (k[i] >>> (8 * b)) & 0xff; });
    const got = run.output;
    const same = got.length === want.length && got.every((x, i) => x === want[i]);
    const ended = run.end.kind === 'return' && run.end.value === 0;
    return {
      available: true,
      equivalent: same && ended,
      frameVerified: run.egress.sealed && run.egress.verified,
      rewindExact: run.ledger.rewind.done && run.ledger.rewind.exact,
      law: run.ledger.law,
      instructions: run.ledger.instructions,
      vectors: vectors.inputs.length,
      reason: !ended ? `the run ended with ${run.end.kind}` : same ? '' : 'the bytes that left the run are not the reference outputs',
    };
  } catch (err) {
    return { ...base, available: true, reason: err instanceof Error ? err.message.slice(0, 500) : String(err) };
  }
}

// ── graft into the crystal vault ─────────────────────────────────────────────────────────────

export interface GraftProof {
  operatorId: string;
  transactions: OverlayTransaction[];
  touchedCarriers: number;
  vaultCarriers: number;
  bytes: number;
  /** The vault after undo is word for word the vault before the graft. */
  undoExact: boolean;
  /** The vault after redo is word for word the vault after the graft. */
  redoExact: boolean;
  epochBefore: number;
  epochAfter: number;
}

const sameImage = (a: { header: Uint32Array; particles: Uint32Array; epoch: number }, b: { header: Uint32Array; particles: Uint32Array; epoch: number }): boolean =>
  a.epoch === b.epoch && a.header.length === b.header.length && a.particles.length === b.particles.length &&
  a.header.every((w, i) => w === b.header[i]) && a.particles.every((w, i) => w === b.particles[i]);

/** The crystal record of a synthesized operator and the module that holds its sealed source. */
export function operatorRecords(spec: OperatorSpecification, stages: readonly SynthesizedStage[], source: string, symbol: string, proofs: { dso: DsoVerdict; resident: ResidentVerdict }, nowIso: string): { operator: CrystallizedOperator; module: SavedIrModule } {
  const id = `op_genesis_${spec.id.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`;
  const sealHex = overlayRecordDigest(source);
  const operator: CrystallizedOperator = {
    id,
    name: spec.title,
    domain: spec.domain,
    sourceLanguage: 'c11',
    u32Spectrum: computeConceptSpectrum(`${spec.title} ${spec.statement}`),
    symbolsCount: 1,
    reversibleRatio: 1,
    lawSummary: `${spec.statement} Word-law stages: ${stages.map(describeStage).join(' ; ')}.`,
    verifiedInN5: true,
    siliconVerified: proofs.dso.compiled && proofs.dso.equivalent,
    siliconLanguage: 'c11',
    siliconProofSummary: `${proofs.dso.compiler.split('/').pop()} ${proofs.dso.flags} PASS; dso differential ${proofs.dso.vectors - Math.max(0, proofs.dso.mismatches)}/${proofs.dso.vectors}, digest ${proofs.dso.digest}`,
    execVerified: proofs.resident.available ? proofs.resident.equivalent && proofs.resident.frameVerified && proofs.resident.rewindExact : proofs.dso.equivalent,
    execProofSummary: proofs.resident.available
      ? `resident softspace, RV32 word law: ${proofs.resident.instructions} instructions, HWM1 frame verified, exact rewind, ${proofs.resident.vectors}/${proofs.resident.vectors} slabs`
      : 'native dso execution (no riscv32 clang on the synthesizing machine)',
    ioSignature: `void ${symbol}(uint32_t k[8]) : one 256-bit K-basis slab (${K_BASIS_NAMES.join(', ')}), in place`,
    invariants: ['uint32 word law: every operation mod 2^32 on eight words', `${stages.length} word-law stage${stages.length === 1 ? '' : 's'}`, 'synthesized from reference vectors; held-out vectors reproduced'],
    stratum: 7,
    aqssSealHex: sealHex,
  };
  const module: SavedIrModule = {
    moduleId: id,
    sourceLanguage: 'c11',
    kbFootprint: Number((source.length / 1024).toFixed(3)),
    symbolsCount: 1,
    sealHex,
    updatedAt: nowIso,
    irJson: JSON.stringify({ schema: 'aquarius.softspace.ir.v1', moduleId: id, sourceLanguage: 'c11', sourceBytes: source.length, sealedSource: source, genesis: { stages, symbol } }),
  };
  return { operator, module };
}

/**
 * Grafts an operator and its module into the vault, then proves the graft involutory: it is taken back
 * (the vault must be word for word what it was) and applied again (word for word what the graft made it).
 * The vault is left with the operator in it.
 */
export function graftOperator(vault: SovereignOverlayVault, operator: CrystallizedOperator, module: SavedIrModule): GraftProof {
  const before = vault.vault.sealedImage();
  const transactions: OverlayTransaction[] = [];
  const a = vault.put('operator', operator.id, stableStringify({ revises: null, value: operator }));
  if (a) transactions.push(a);
  const b = vault.put('module', module.moduleId, stableStringify({ revises: null, value: module }));
  if (b) transactions.push(b);
  const after = vault.vault.sealedImage();
  let undoExact = true;
  for (let i = transactions.length - 1; i >= 0; i--) undoExact = vault.undo(transactions[i]) && undoExact;
  undoExact = undoExact && sameImage(vault.vault.sealedImage(), before) && vault.vault.verify(before.epoch);
  let redoExact = true;
  for (const tx of transactions) redoExact = vault.redo(tx) && redoExact;
  redoExact = redoExact && sameImage(vault.vault.sealedImage(), after) && vault.vault.verify(after.epoch);
  const carriers = new Set<number>();
  for (const tx of transactions) for (const i of tx.carrierIndices) carriers.add(i);
  return {
    operatorId: operator.id,
    transactions,
    touchedCarriers: carriers.size,
    vaultCarriers: vault.stats.carriers,
    bytes: transactions.reduce((n, t) => n + t.bytes, 0),
    undoExact,
    redoExact,
    epochBefore: before.epoch,
    epochAfter: after.epoch,
  };
}

// ── genesis, end to end ──────────────────────────────────────────────────────────────────────

export interface GenesisReceipt {
  specId: string;
  accepted: boolean;
  /** Where the pipeline stopped when it did not accept. */
  refusedAt: 'synthesis' | 'dso' | 'resident' | 'graft' | null;
  synthesis: SynthesisOutcome;
  symbol: string;
  source: string;
  dso: DsoVerdict | null;
  resident: ResidentVerdict | null;
  graft: GraftProof | null;
  operator: CrystallizedOperator | null;
  elapsedMs: number;
}

export interface GenesisOptions {
  controller: BranchingController;
  vault: SovereignOverlayVault;
  /** Scratch directory for the dso build. */
  workDir: string;
  nowIso?: string;
  /** Slabs run in resident softspace (the dso check runs all held-out vectors). */
  residentVectors?: number;
}

/**
 * Specification to grafted operator. Each step has to pass for the next to run: synthesis from reference
 * vectors, strict native compilation with the dso differential check, the resident softspace run, the
 * graft with its undo / redo proof. An operator that fails any of them is not in the vault afterwards.
 */
export async function operatorGenesis(spec: OperatorSpecification, opts: GenesisOptions): Promise<GenesisReceipt> {
  const t0 = performance.now();
  const synthesis = opts.controller.synthesize(spec);
  const receipt: GenesisReceipt = { specId: spec.id, accepted: false, refusedAt: 'synthesis', synthesis, symbol: operatorSymbol(spec.id), source: '', dso: null, resident: null, graft: null, operator: null, elapsedMs: 0 };
  const done = (): GenesisReceipt => ({ ...receipt, elapsedMs: Number((performance.now() - t0).toFixed(2)) });
  if (!synthesis.resolved) return done();

  const { source, symbol } = emitOperatorC(spec, synthesis.stages);
  receipt.source = source;
  receipt.symbol = symbol;
  // vectors the search never saw
  const verification = drawVectors(spec.reference, 256, `${spec.id}:dso-verification`);
  receipt.dso = verifyOperatorDso(source, symbol, verification, opts.workDir);
  receipt.refusedAt = 'dso';
  if (!receipt.dso.compiled || !receipt.dso.equivalent) return done();

  const residentCount = Math.max(1, Math.min(opts.residentVectors ?? 24, verification.inputs.length));
  receipt.resident = await runOperatorResident(source, symbol, { inputs: verification.inputs.slice(0, residentCount), outputs: verification.outputs.slice(0, residentCount) });
  receipt.refusedAt = 'resident';
  if (receipt.resident.available && !(receipt.resident.equivalent && receipt.resident.frameVerified && receipt.resident.rewindExact)) return done();

  const records = operatorRecords(spec, synthesis.stages, source, symbol, { dso: receipt.dso, resident: receipt.resident }, opts.nowIso ?? new Date().toISOString());
  receipt.graft = graftOperator(opts.vault, records.operator, records.module);
  receipt.refusedAt = 'graft';
  if (!receipt.graft.undoExact || !receipt.graft.redoExact) {
    for (let i = receipt.graft.transactions.length - 1; i >= 0; i--) opts.vault.undo(receipt.graft.transactions[i]);
    return done();
  }
  receipt.operator = records.operator;
  receipt.accepted = true;
  receipt.refusedAt = null;
  return done();
}
