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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

// ── the uint32 word law: twelve basal + four extended lossless-settling stage families ───────

export type BasalStageFamily =
  | 'xor_const' | 'add_const' | 'rotl32' | 'xorshift_right' | 'xorshift_left' | 'mul_odd'
  | 'permute' | 'xor_word' | 'add_word' | 'add64_pairs' | 'rotl64_pairs' | 'shl1_reduce';

export type ExtendedStageFamily =
  | 'gf32_clmul_reduce' | 'arx64_speck_mix' | 'hilbert3d_morton' | 'ntt_butterfly_mod';

export type StageFamily = BasalStageFamily | ExtendedStageFamily;

/** The 12 basal word-law stage families (indices 0..11 in the 64-bit N5 weight word). */
export const STAGE_FAMILIES: readonly BasalStageFamily[] = [
  'xor_const', 'add_const', 'rotl32', 'xorshift_right', 'xorshift_left', 'mul_odd',
  'permute', 'xor_word', 'add_word', 'add64_pairs', 'rotl64_pairs', 'shl1_reduce',
];

/** The 4 extended lossless-settling stage families (indices 12..15 in the 64-bit N5 weight word). */
export const EXTENDED_STAGE_FAMILIES: readonly ExtendedStageFamily[] = [
  'gf32_clmul_reduce', 'arx64_speck_mix', 'hilbert3d_morton', 'ntt_butterfly_mod',
];

/** All 16 stage families (16 x 4-bit nibbles = exact 64-bit N5 weight word). */
export const ALL_STAGE_FAMILIES: readonly StageFamily[] = [
  ...STAGE_FAMILIES,
  ...EXTENDED_STAGE_FAMILIES,
];

/** One stage: a family and its solved parameters (one per word, pair, or family descriptor). */
export interface SynthesizedStage {
  family: StageFamily;
  params: number[];
}

const rotl32 = (x: number, r: number): number => (r === 0 ? x >>> 0 : ((x << r) | (x >>> (32 - r))) >>> 0);

const PRIME_65521 = 65521;
const PRIME_M31 = 0x7fffffff;
const NTT_PAIRS: readonly (readonly [number, number])[][] = [
  [[0, 1], [2, 3], [4, 5], [6, 7]], // stride 1
  [[0, 2], [1, 3], [4, 6], [5, 7]], // stride 2
  [[0, 4], [1, 5], [2, 6], [3, 7]], // stride 4
];

function gf32Mul(aIn: number, bIn: number, polyIn: number): number {
  let a = aIn >>> 0;
  let b = bIn >>> 0;
  const poly = polyIn >>> 0;
  let acc = 0;
  for (let bit = 0; bit < 32; bit++) {
    acc = (acc ^ (a & (-(b & 1)))) >>> 0;
    const hi = -(a >>> 31);
    a = ((a << 1) ^ (poly & hi)) >>> 0;
    b >>>= 1;
  }
  return acc >>> 0;
}

function part1by2(xIn: number): number {
  let x = xIn & 0x3ff;
  x = (x | (x << 16)) & 0x030000ff;
  x = (x | (x << 8)) & 0x0300f00f;
  x = (x | (x << 4)) & 0x030c30c3;
  x = (x | (x << 2)) & 0x09249249;
  return x >>> 0;
}

function compact1by2(xIn: number): number {
  let x = xIn & 0x09249249;
  x = (x ^ (x >>> 2)) & 0x030c30c3;
  x = (x ^ (x >>> 4)) & 0x0300f00f;
  x = (x ^ (x >>> 8)) & 0x030000ff;
  x = (x ^ (x >>> 16)) & 0x000003ff;
  return x >>> 0;
}

/** Exact 3D Morton & Skilling (2004) 3D Hilbert bijection on 10-bit (x,y,z) + 2-bit stratum tag. */
export function hilbert3dWord(wIn: number, mode: number): number {
  const w = wIn >>> 0;
  const tag = (w & 0xc0000000) >>> 0;
  const body = (w & 0x3fffffff) >>> 0;
  if (mode === 0) return w;
  if (mode === 1) {
    const x = body & 0x3ff;
    const y = (body >>> 10) & 0x3ff;
    const z = (body >>> 20) & 0x3ff;
    return (tag | part1by2(x) | (part1by2(y) << 1) | (part1by2(z) << 2)) >>> 0;
  }
  if (mode === 2) {
    const x = compact1by2(body);
    const y = compact1by2(body >>> 1);
    const z = compact1by2(body >>> 2);
    return (tag | x | (y << 10) | (z << 20)) >>> 0;
  }
  if (mode === 3) {
    const X = [body & 0x3ff, (body >>> 10) & 0x3ff, (body >>> 20) & 0x3ff];
    for (let Q = 512; Q > 1; Q >>>= 1) {
      const P = Q - 1;
      for (let d = 0; d < 3; d++) {
        if (X[d] & Q) {
          X[0] ^= P;
        } else {
          const t = (X[0] ^ X[d]) & P;
          X[0] ^= t;
          X[d] ^= t;
        }
      }
    }
    X[1] ^= X[0];
    X[2] ^= X[1];
    let t = 0;
    for (let Q = 512; Q > 1; Q >>>= 1) if (X[2] & Q) t ^= Q - 1;
    X[0] ^= t; X[1] ^= t; X[2] ^= t;
    return (tag | (part1by2(X[0]) << 2) | (part1by2(X[1]) << 1) | part1by2(X[2])) >>> 0;
  }
  if (mode === 4) {
    const X = [compact1by2(body >>> 2), compact1by2(body >>> 1), compact1by2(body)];
    const t = X[2] >>> 1;
    X[2] ^= X[1];
    X[1] ^= X[0];
    X[0] ^= t;
    for (let Q = 2; Q !== 1024; Q <<= 1) {
      const P = Q - 1;
      for (let d = 2; d >= 0; d--) {
        if (X[d] & Q) {
          X[0] ^= P;
        } else {
          const s = (X[0] ^ X[d]) & P;
          X[0] ^= s;
          X[d] ^= s;
        }
      }
    }
    return (tag | (X[0] & 0x3ff) | ((X[1] & 0x3ff) << 10) | ((X[2] & 0x3ff) << 20)) >>> 0;
  }
  return w;
}

function m31Add(a: number, b: number): number {
  let s = (a + b) >>> 0;
  s = ((s & PRIME_M31) + (s >>> 31)) >>> 0;
  if (s >= PRIME_M31) s = (s - PRIME_M31) >>> 0;
  return s;
}

function m31Sub(a: number, b: number): number {
  return a >= b ? (a - b) >>> 0 : (PRIME_M31 - (b - a)) >>> 0;
}

function m31Mul(a: number, b: number): number {
  const a0 = a & 0x7fff, a1 = a >>> 15;
  const b0 = b & 0x7fff, b1 = b >>> 15;
  const p0 = Math.imul(a0, b0) >>> 0;
  const p1 = Math.imul(a1, b0) >>> 0;
  const p2 = Math.imul(a0, b1) >>> 0;
  const p3 = Math.imul(a1, b1) >>> 0;
  let r = m31Add(p0, m31Add(((p1 & 0xffff) << 15) >>> 0, p1 >>> 16));
  r = m31Add(r, m31Add(((p2 & 0xffff) << 15) >>> 0, p2 >>> 16));
  return m31Add(r, m31Add(((p3 & 1) << 30) >>> 0, p3 >>> 1));
}

function nttStrideIndex(stride: number): number {
  return stride === 1 ? 0 : stride === 2 ? 1 : stride === 4 ? 2 : -1;
}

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
    case 'gf32_clmul_reduce': {
      const poly = p[0] >>> 0;
      for (let i = 0; i < 8; i++) {
        const m = p[1 + i] >>> 0;
        if (m !== 1) k[i] = gf32Mul(k[i], m, poly);
      }
      return;
    }
    case 'arx64_speck_mix': {
      for (let b = 0; b < 2; b++) {
        let alpha = p[4 * b] & 63;
        let beta = p[4 * b + 1] & 63;
        const klo = p[4 * b + 2] >>> 0, khi = p[4 * b + 3] >>> 0;
        let xlo = k[4 * b] >>> 0, xhi = k[4 * b + 1] >>> 0;
        let ylo = k[4 * b + 2] >>> 0, yhi = k[4 * b + 3] >>> 0;
        if (alpha >= 32) { const s = xlo; xlo = xhi; xhi = s; alpha -= 32; }
        if (alpha > 0) {
          const nlo = ((xlo >>> alpha) | (xhi << (32 - alpha))) >>> 0;
          xhi = ((xhi >>> alpha) | (xlo << (32 - alpha))) >>> 0;
          xlo = nlo;
        }
        const slo = (xlo + ylo) >>> 0;
        const carry = slo < xlo ? 1 : 0;
        const shi = (xhi + yhi + carry) >>> 0;
        xlo = (slo ^ klo) >>> 0;
        xhi = (shi ^ khi) >>> 0;
        if (beta >= 32) { const s = ylo; ylo = yhi; yhi = s; beta -= 32; }
        if (beta > 0) {
          const nlo = ((ylo << beta) | (yhi >>> (32 - beta))) >>> 0;
          yhi = ((yhi << beta) | (ylo >>> (32 - beta))) >>> 0;
          ylo = nlo;
        }
        k[4 * b] = xlo;
        k[4 * b + 1] = xhi;
        k[4 * b + 2] = (ylo ^ xlo) >>> 0;
        k[4 * b + 3] = (yhi ^ xhi) >>> 0;
      }
      return;
    }
    case 'hilbert3d_morton': {
      for (let i = 0; i < 8; i++) if (p[i]) k[i] = hilbert3dWord(k[i], p[i]);
      return;
    }
    case 'ntt_butterfly_mod': {
      const mode = p[0] & 1;
      const sidx = nttStrideIndex(p[1]);
      if (sidx < 0) return;
      const pairs = NTT_PAIRS[sidx];
      for (let j = 0; j < 4; j++) {
        const [ia, ib] = pairs[j];
        const wa = k[ia] >>> 0, wb = k[ib] >>> 0;
        if (mode === 0) {
          const a = wa & 0xffff, b = wb & 0xffff;
          const w = (p[2 + j] >>> 0) % PRIME_65521;
          if (w !== 0 && a < PRIME_65521 && b < PRIME_65521) {
            const t = (Math.imul(b, w) >>> 0) % PRIME_65521;
            let u = a + t;
            if (u >= PRIME_65521) u -= PRIME_65521;
            const v = a >= t ? a - t : a + PRIME_65521 - t;
            k[ia] = ((wa & 0xffff0000) | u) >>> 0;
            k[ib] = ((wb & 0xffff0000) | v) >>> 0;
          }
        } else {
          const a = wa & PRIME_M31, b = wb & PRIME_M31;
          const w = (p[2 + j] >>> 0) % PRIME_M31;
          if (w !== 0 && a < PRIME_M31 && b < PRIME_M31) {
            const t = m31Mul(b, w);
            k[ia] = ((wa & 0x80000000) | m31Add(a, t)) >>> 0;
            k[ib] = ((wb & 0x80000000) | m31Sub(a, t)) >>> 0;
          }
        }
      }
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
    case 'gf32_clmul_reduce':
      out.push(`static const uint32_t M[8] = { ${p.slice(1, 9).map(hex).join(', ')} };`);
      out.push(`for (uint32_t i = 0u; i < 8u; i++) {`);
      out.push(`  uint32_t a = k[i], b = M[i], acc = 0u;`);
      out.push(`  for (uint32_t bit = 0u; bit < 32u; bit++) {`);
      out.push(`    acc ^= a & (0u - (b & 1u));`);
      out.push(`    a = (a << 1) ^ (${hex(p[0])} & (0u - (a >> 31)));`);
      out.push(`    b >>= 1;`);
      out.push(`  }`);
      out.push(`  k[i] = acc;`);
      out.push(`}`);
      break;
    case 'arx64_speck_mix':
      for (let b = 0; b < 2; b++) {
        let a = p[4 * b] & 63;
        let bt = p[4 * b + 1] & 63;
        const klo = p[4 * b + 2] >>> 0, khi = p[4 * b + 3] >>> 0;
        out.push(`{`);
        out.push(`  uint32_t xlo = k[${4 * b}], xhi = k[${4 * b + 1}], ylo = k[${4 * b + 2}], yhi = k[${4 * b + 3}];`);
        if (a >= 32) { out.push(`  { uint32_t s = xlo; xlo = xhi; xhi = s; }`); a -= 32; }
        if (a > 0) out.push(`  { uint32_t nl = (xlo >> ${a}) | (xhi << ${32 - a}); xhi = (xhi >> ${a}) | (xlo << ${32 - a}); xlo = nl; }`);
        out.push(`  uint32_t slo = xlo + ylo;`);
        out.push(`  uint32_t shi = xhi + yhi + (uint32_t)(slo < xlo);`);
        out.push(`  xlo = slo${klo ? ` ^ ${hex(klo)}` : ''}; xhi = shi${khi ? ` ^ ${hex(khi)}` : ''};`);
        if (bt >= 32) { out.push(`  { uint32_t s = ylo; ylo = yhi; yhi = s; }`); bt -= 32; }
        if (bt > 0) out.push(`  { uint32_t nl = (ylo << ${bt}) | (yhi >> ${32 - bt}); yhi = (yhi << ${bt}) | (ylo >> ${32 - bt}); ylo = nl; }`);
        out.push(`  k[${4 * b}] = xlo; k[${4 * b + 1}] = xhi; k[${4 * b + 2}] = ylo ^ xlo; k[${4 * b + 3}] = yhi ^ xhi;`);
        out.push(`}`);
      }
      break;
    case 'hilbert3d_morton': {
      const partInline = (v: string, dst: string): string =>
        `uint32_t ${dst} = (${v}) & 0x3ffu; ${dst} = (${dst} | (${dst} << 16)) & 0x030000ffu; ${dst} = (${dst} | (${dst} << 8)) & 0x0300f00fu; ${dst} = (${dst} | (${dst} << 4)) & 0x030c30c3u; ${dst} = (${dst} | (${dst} << 2)) & 0x09249249u;`;
      const compInline = (v: string, dst: string): string =>
        `uint32_t ${dst} = (${v}) & 0x09249249u; ${dst} = (${dst} ^ (${dst} >> 2)) & 0x030c30c3u; ${dst} = (${dst} ^ (${dst} >> 4)) & 0x0300f00fu; ${dst} = (${dst} ^ (${dst} >> 8)) & 0x030000ffu; ${dst} = (${dst} ^ (${dst} >> 16)) & 0x3ffu;`;
      const activeModes = new Set(p.filter((m) => m > 0));
      out.push(`static const uint32_t MD[8] = { ${p.map((m) => `${m >>> 0}u`).join(', ')} };`);
      out.push(`for (uint32_t i = 0u; i < 8u; i++) {`);
      out.push(`  uint32_t m = MD[i];`);
      out.push(`  if (m == 0u) continue;`);
      out.push(`  uint32_t tag = k[i] & 0xc0000000u, b = k[i] & 0x3fffffffu;`);
      if (activeModes.has(1)) {
        out.push(`  if (m == 1u) { ${partInline('b', 'px')} ${partInline('b >> 10', 'py')} ${partInline('b >> 20', 'pz')} k[i] = tag | px | (py << 1) | (pz << 2); }`);
      }
      if (activeModes.has(2)) {
        out.push(`  if (m == 2u) { ${compInline('b', 'cx')} ${compInline('b >> 1', 'cy')} ${compInline('b >> 2', 'cz')} k[i] = tag | cx | (cy << 10) | (cz << 20); }`);
      }
      if (activeModes.has(3)) {
        out.push(`  if (m == 3u) {`);
        out.push(`    uint32_t X[3] = { b & 0x3ffu, (b >> 10) & 0x3ffu, (b >> 20) & 0x3ffu };`);
        out.push(`    for (uint32_t Q = 512u; Q > 1u; Q >>= 1) { uint32_t P = Q - 1u; for (uint32_t d = 0u; d < 3u; d++) { if (X[d] & Q) X[0] ^= P; else { uint32_t t = (X[0] ^ X[d]) & P; X[0] ^= t; X[d] ^= t; } } }`);
        out.push(`    X[1] ^= X[0]; X[2] ^= X[1]; uint32_t t = 0u; for (uint32_t Q = 512u; Q > 1u; Q >>= 1) if (X[2] & Q) t ^= (Q - 1u);`);
        out.push(`    X[0] ^= t; X[1] ^= t; X[2] ^= t;`);
        out.push(`    ${partInline('X[0]', 'p0')} ${partInline('X[1]', 'p1')} ${partInline('X[2]', 'p2')}`);
        out.push(`    k[i] = tag | (p0 << 2) | (p1 << 1) | p2;`);
        out.push(`  }`);
      }
      if (activeModes.has(4)) {
        out.push(`  if (m == 4u) {`);
        out.push(`    ${compInline('b >> 2', 'x0')} ${compInline('b >> 1', 'x1')} ${compInline('b', 'x2')}`);
        out.push(`    uint32_t X[3] = { x0, x1, x2 }; uint32_t t = X[2] >> 1; X[2] ^= X[1]; X[1] ^= X[0]; X[0] ^= t;`);
        out.push(`    for (uint32_t Q = 2u; Q != 1024u; Q <<= 1) { uint32_t P = Q - 1u; for (int d = 2; d >= 0; d--) { if (X[d] & Q) X[0] ^= P; else { uint32_t s = (X[0] ^ X[d]) & P; X[0] ^= s; X[d] ^= s; } } }`);
        out.push(`    k[i] = tag | (X[0] & 0x3ffu) | ((X[1] & 0x3ffu) << 10) | ((X[2] & 0x3ffu) << 20);`);
        out.push(`  }`);
      }
      out.push(`}`);
      break;
    }
    case 'ntt_butterfly_mod': {
      const mode = p[0] & 1;
      const sidx = nttStrideIndex(p[1]);
      const pairs = NTT_PAIRS[Math.max(0, sidx)];
      out.push(`static const uint32_t IA[4] = { ${pairs.map((q) => `${q[0]}u`).join(', ')} };`);
      out.push(`static const uint32_t IB[4] = { ${pairs.map((q) => `${q[1]}u`).join(', ')} };`);
      out.push(`static const uint32_t TW[4] = { ${p.slice(2, 6).map(hex).join(', ')} };`);
      out.push(`for (uint32_t j = 0u; j < 4u; j++) {`);
      out.push(`  uint32_t ia = IA[j], ib = IB[j], wa = k[ia], wb = k[ib];`);
      if (mode === 0) {
        out.push(`  uint32_t a = wa & 0xffffu, b = wb & 0xffffu, w = TW[j] % 65521u;`);
        out.push(`  if (w != 0u && a < 65521u && b < 65521u) {`);
        out.push(`    uint32_t t = (b * w) % 65521u;`);
        out.push(`    uint32_t u = a + t; if (u >= 65521u) u -= 65521u;`);
        out.push(`    uint32_t v = a >= t ? (a - t) : (a + 65521u - t);`);
        out.push(`    k[ia] = (wa & 0xffff0000u) | u; k[ib] = (wb & 0xffff0000u) | v;`);
        out.push(`  }`);
      } else {
        out.push(`  uint32_t a = wa & 0x7fffffffu, b = wb & 0x7fffffffu, w = TW[j] % 0x7fffffffu;`);
        out.push(`  if (w != 0u && a < 0x7fffffffu && b < 0x7fffffffu) {`);
        out.push(`    uint32_t a0 = b & 0x7fffu, a1 = b >> 15, b0 = w & 0x7fffu, b1 = w >> 15;`);
        out.push(`    uint32_t p0 = a0 * b0, p1 = a1 * b0, p2 = a0 * b1, p3 = a1 * b1;`);
        out.push(`    uint32_t t1 = ((p1 & 0xffffu) << 15) + (p1 >> 16); t1 = (t1 & 0x7fffffffu) + (t1 >> 31); if (t1 >= 0x7fffffffu) t1 -= 0x7fffffffu;`);
        out.push(`    uint32_t t2 = ((p2 & 0xffffu) << 15) + (p2 >> 16); t2 = (t2 & 0x7fffffffu) + (t2 >> 31); if (t2 >= 0x7fffffffu) t2 -= 0x7fffffffu;`);
        out.push(`    uint32_t t3 = ((p3 & 1u) << 30) + (p3 >> 1); t3 = (t3 & 0x7fffffffu) + (t3 >> 31); if (t3 >= 0x7fffffffu) t3 -= 0x7fffffffu;`);
        out.push(`    uint32_t t = p0 + t1; t = (t & 0x7fffffffu) + (t >> 31); if (t >= 0x7fffffffu) t -= 0x7fffffffu;`);
        out.push(`    t = t + t2; t = (t & 0x7fffffffu) + (t >> 31); if (t >= 0x7fffffffu) t -= 0x7fffffffu;`);
        out.push(`    t = t + t3; t = (t & 0x7fffffffu) + (t >> 31); if (t >= 0x7fffffffu) t -= 0x7fffffffu;`);
        out.push(`    uint32_t u = a + t; u = (u & 0x7fffffffu) + (u >> 31); if (u >= 0x7fffffffu) u -= 0x7fffffffu;`);
        out.push(`    uint32_t v = a >= t ? (a - t) : (0x7fffffffu - (t - a));`);
        out.push(`    k[ia] = (wa & 0x80000000u) | u; k[ib] = (wb & 0x80000000u) | v;`);
        out.push(`  }`);
      }
      out.push(`}`);
      break;
    }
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
    case 'gf32_clmul_reduce': return `GF(2^32) carryless multiply-reduce (poly=${hex(p[0])}, m0=${hex(p[1])})`;
    case 'arx64_speck_mix': return `64-bit ARX/Speck128 lane mix (b0: ror${p[0]}/rol${p[1]}, b1: ror${p[4]}/rol${p[5]})`;
    case 'hilbert3d_morton': return `3D Skilling Hilbert/Morton bijection (modes=${p.join(' ')})`;
    case 'ntt_butterfly_mod': return `NTT butterfly mod ${p[0] === 0 ? '65521' : '2^31-1'} (stride=${p[1]}, w=${p.slice(2, 6).map(hex).join(',')})`;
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

function clmul64(a: bigint, b: bigint): bigint {
  let res = 0n;
  let aa = a;
  let bb = b;
  while (bb !== 0n) {
    if (bb & 1n) res ^= aa;
    aa <<= 1n;
    bb >>= 1n;
  }
  return res;
}

function polyDeg(p: bigint): number {
  return p === 0n ? -1 : p.toString(2).length - 1;
}

function polyMod(a: bigint, b: bigint): bigint {
  const db = polyDeg(b);
  if (db < 0) return 0n;
  let r = a;
  while (true) {
    const dr = polyDeg(r);
    if (dr < db) return r;
    r ^= b << BigInt(dr - db);
  }
}

function polyGcd(a: bigint, b: bigint): bigint {
  let x = a, y = b;
  while (y !== 0n) {
    const r = polyMod(x, y);
    x = y;
    y = r;
  }
  return x;
}

function polyInvMod(a: bigint, mod: bigint): bigint | null {
  let r0 = mod, r1 = a;
  let t0 = 0n, t1 = 1n;
  while (r1 !== 0n) {
    const dr1 = polyDeg(r1);
    let q = 0n;
    let rem = r0;
    while (polyDeg(rem) >= dr1) {
      const shift = BigInt(polyDeg(rem) - dr1);
      q ^= 1n << shift;
      rem ^= r1 << shift;
    }
    r0 = r1; r1 = rem;
    const nt = t0 ^ clmul64(q, t1);
    t0 = t1; t1 = nt;
  }
  return r0 === 1n ? polyMod(t0, mod) : null;
}

function modInvPrime(aIn: number, pNum: number): number {
  let base = BigInt(aIn >>> 0) % BigInt(pNum);
  let exp = BigInt(pNum - 2);
  const p = BigInt(pNum);
  let acc = 1n;
  while (exp > 0n) {
    if (exp & 1n) acc = (acc * base) % p;
    base = (base * base) % p;
    exp >>= 1n;
  }
  return Number(acc);
}

const M64_BIG = 0xffffffffffffffffn;
const readU64 = (k: Slab, wordOffset: number): bigint =>
  BigInt(k[wordOffset] >>> 0) | (BigInt(k[wordOffset + 1] >>> 0) << 32n);
const rotl64Big = (x: bigint, r: number): bigint =>
  r === 0 ? x & M64_BIG : ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M64_BIG;
const rotr64Big = (x: bigint, r: number): bigint =>
  r === 0 ? x & M64_BIG : ((x >> BigInt(r)) | (x << BigInt(64 - r))) & M64_BIG;

const HILBERT_MODES = [0, 1, 2, 3, 4] as const;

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
  gf32_clmul_reduce: (ins, outs) => {
    // Quick zero-preservation filter: f(0) must be 0 in GF(2^32)
    for (let v = 0; v < ins.length; v++) {
      for (let i = 0; i < 8; i++) if (ins[v][i] === 0 && outs[v][i] !== 0) return null;
    }
    // Recover reduction polynomial P(x) = x^32 + poly via GF(2)[x] polynomial GCD:
    // For any two samples (x1, y1), (x2, y2) with y = x * m mod P, P divides (x2*y1 ^ x1*y2).
    let g = 0n;
    for (let i = 0; i < 8; i++) {
      const samples: Array<[bigint, bigint]> = [];
      for (let v = 0; v < ins.length && samples.length < 10; v++) {
        if (ins[v][i] !== 0 && ins[v][i] !== outs[v][i]) {
          samples.push([BigInt(ins[v][i] >>> 0), BigInt(outs[v][i] >>> 0)]);
        }
      }
      if (samples.length < 2) continue;
      const [x0, y0] = samples[0];
      for (let s = 1; s < samples.length; s++) {
        const [xs, ys] = samples[s];
        const d = clmul64(xs, y0) ^ clmul64(x0, ys);
        if (d !== 0n) {
          g = g === 0n ? d : polyGcd(g, d);
          if (polyDeg(g) < 32) return null;
        }
      }
    }
    if (polyDeg(g) !== 32) return null;
    const poly = Number(g & 0xffffffffn) >>> 0;
    const params: number[] = [poly];
    let moved = false;
    for (let i = 0; i < 8; i++) {
      if (every(ins, (v) => ins[v][i] === outs[v][i])) {
        params.push(1);
        continue;
      }
      let m = 0;
      for (let v = 0; v < ins.length; v++) {
        const x = ins[v][i] >>> 0;
        if (x === 0) continue;
        const inv = polyInvMod(BigInt(x), g);
        if (inv === null) continue;
        m = Number(polyMod(clmul64(BigInt(outs[v][i] >>> 0), inv), g)) >>> 0;
        break;
      }
      if (m === 0 || !every(ins, (v) => gf32Mul(ins[v][i], m, poly) === outs[v][i])) return null;
      if (m !== 1) moved = true;
      params.push(m);
    }
    return moved ? params : null;
  },
  arx64_speck_mix: (ins, outs) => {
    const params: number[] = [];
    let moved = false;
    for (let b = 0; b < 2; b++) {
      const xOff = 4 * b;
      const yOff = 4 * b + 2;
      let foundBeta = -1;
      for (let beta = 0; beta < 64; beta++) {
        if (every(ins, (v) => {
          const yIn = readU64(ins[v], yOff);
          const xOut = readU64(outs[v], xOff);
          const yOut = readU64(outs[v], yOff);
          return rotl64Big(yIn, beta) === (yOut ^ xOut);
        })) { foundBeta = beta; break; }
      }
      if (foundBeta < 0) return null;
      let foundAlpha = -1;
      let foundKey = 0n;
      for (let alpha = 0; alpha < 64; alpha++) {
        const x0 = readU64(ins[0], xOff);
        const y0 = readU64(ins[0], yOff);
        const xOut0 = readU64(outs[0], xOff);
        const candKey = xOut0 ^ ((rotr64Big(x0, alpha) + y0) & M64_BIG);
        if (every(ins, (v) => {
          const xv = readU64(ins[v], xOff);
          const yv = readU64(ins[v], yOff);
          const xOut = readU64(outs[v], xOff);
          return (((rotr64Big(xv, alpha) + yv) & M64_BIG) ^ candKey) === xOut;
        })) {
          foundAlpha = alpha;
          foundKey = candKey;
          break;
        }
      }
      if (foundAlpha < 0) return null;
      if (foundAlpha !== 0 || foundBeta !== 0 || foundKey !== 0n || !every(ins, (v) => readU64(ins[v], xOff) === readU64(outs[v], xOff))) {
        moved = true;
      }
      params.push(
        foundAlpha,
        foundBeta,
        Number(foundKey & 0xffffffffn) >>> 0,
        Number((foundKey >> 32n) & 0xffffffffn) >>> 0,
      );
    }
    return moved ? params : null;
  },
  hilbert3d_morton: (ins, outs) => perWord(ins, outs, HILBERT_MODES, hilbert3dWord, 0),
  ntt_butterfly_mod: (ins, outs) => {
    for (const mode of [0, 1] as const) {
      const P = mode === 0 ? PRIME_65521 : PRIME_M31;
      const mask = mode === 0 ? 0xffff : PRIME_M31;
      const hiMask = (~mask) >>> 0;
      if (!every(ins, (v) => {
        for (let i = 0; i < 8; i++) {
          if (((ins[v][i] & hiMask) >>> 0) !== ((outs[v][i] & hiMask) >>> 0)) return false;
        }
        return true;
      })) continue;
      for (const stride of [1, 2, 4] as const) {
        const pairs = NTT_PAIRS[nttStrideIndex(stride)];
        const twiddles: number[] = [];
        let ok = true;
        for (let j = 0; j < 4; j++) {
          const [ia, ib] = pairs[j];
          let w = 0;
          for (let v = 0; v < ins.length; v++) {
            const a = (ins[v][ia] & mask) >>> 0;
            const b = (ins[v][ib] & mask) >>> 0;
            if (a >= P || b >= P || b === 0) continue;
            const u = (outs[v][ia] & mask) >>> 0;
            const vo = (outs[v][ib] & mask) >>> 0;
            if (u >= P || vo >= P) { ok = false; break; }
            if ((u + vo) % P !== (2 * a) % P) { ok = false; break; }
            const t = u >= a ? u - a : u + P - a;
            const invB = modInvPrime(b, P);
            w = Number((BigInt(t) * BigInt(invB)) % BigInt(P));
            break;
          }
          if (!ok || w === 0) { ok = false; break; }
          const validPair = every(ins, (v) => {
            const wa = ins[v][ia] >>> 0, wb = ins[v][ib] >>> 0;
            const a = (wa & mask) >>> 0, b = (wb & mask) >>> 0;
            if (a >= P || b >= P) return outs[v][ia] === wa && outs[v][ib] === wb;
            const t = mode === 0 ? (Math.imul(b, w) >>> 0) % PRIME_65521 : m31Mul(b, w);
            const u = mode === 0 ? (a + t >= P ? a + t - P : a + t) : m31Add(a, t);
            const vo = mode === 0 ? (a >= t ? a - t : a + P - t) : m31Sub(a, t);
            return outs[v][ia] === (((wa & hiMask) | u) >>> 0) && outs[v][ib] === (((wb & hiMask) | vo) >>> 0);
          });
          if (!validPair) { ok = false; break; }
          twiddles.push(w);
        }
        if (ok) return [mode, stride, ...twiddles];
      }
    }
    return null;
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

export interface SynthesisOptions {
  /**
   * Enable N2 structural vector policy scoring + early Split routing over all 16 stage families
   * to minimize unfolded N5 pockets vs naive sequential/BFS enumeration.
   */
  adaptivePolicy?: boolean;
  /** Restrict basis ('basal12' for BEFORE baseline measurement; default 'all16'). */
  basis?: 'basal12' | 'all16';
}

export interface AdaptivePolicyScore {
  family: StageFamily;
  score: number;
  n5Weight: number;
}

/**
 * Pure read-only N2 structural telemetry over search vectors: scores every family in `families`
 * using algebraic invariants (zero-preservation, word-locality, bit-tag preservation, prime
 * residue range, bit-popcount conservation, 64-bit block coupling) combined with the shared
 * 64-bit N5 `weightWord` (16 families x 4 bits). Zero N5 mutations, zero allocations in hot path.
 */
export function scoreFamiliesAdaptive(
  ins: readonly Slab[],
  outs: readonly Slab[],
  weightWord: bigint,
  families: readonly StageFamily[] = ALL_STAGE_FAMILIES,
): { ranked: AdaptivePolicyScore[]; preferEarlySplit: boolean } {
  const zeroFixed = ins.length > 0 && ins[0].every((w) => w === 0) && outs[0].every((w) => w === 0);
  // Word-locality check from edge vectors [1,0..0] (index 2) and [0..0, 0x80000000] (index 3)
  let wordLocal = false;
  if (ins.length >= 4 && ins[0].every((w) => w === 0) && ins[2][0] === 1 && ins[3][7] === 0x80000000) {
    let localOk = true;
    for (let i = 1; i < 8; i++) if (outs[2][i] !== outs[0][i]) { localOk = false; break; }
    for (let i = 0; i < 7 && localOk; i++) if (outs[3][i] !== outs[0][i]) { localOk = false; break; }
    wordLocal = localOk;
  }
  const hi2Preserved = every(ins, (v) => {
    for (let i = 0; i < 8; i++) if (((ins[v][i] ^ outs[v][i]) & 0xc0000000) !== 0) return false;
    return true;
  });
  const hi16Preserved = every(ins, (v) => {
    for (let i = 0; i < 8; i++) if (((ins[v][i] ^ outs[v][i]) & 0xffff0000) !== 0) return false;
    return true;
  });
  const msb1Preserved = every(ins, (v) => {
    for (let i = 0; i < 8; i++) if (((ins[v][i] ^ outs[v][i]) & 0x80000000) !== 0) return false;
    return true;
  });
  const popPreserved = every(ins, (v) => {
    let pi = 0, po = 0;
    for (let i = 0; i < 8; i++) { pi += popcount32(ins[v][i]); po += popcount32(outs[v][i]); }
    return pi === po;
  });
  const wordPopPreserved = every(ins, (v) => {
    for (let i = 0; i < 8; i++) if (popcount32(ins[v][i]) !== popcount32(outs[v][i])) return false;
    return true;
  });
  // Exact 128-bit lane locality check (words 0..3 independent of 4..7): matches arx64_speck_mix / paired ops
  let lane128Local = false;
  if (ins.length >= 4 && ins[0].every((w) => w === 0) && ins[2][0] === 1 && ins[3][7] === 0x80000000) {
    let ok128 = true;
    for (let i = 4; i < 8; i++) if (outs[2][i] !== outs[0][i]) { ok128 = false; break; }
    for (let i = 0; i < 4 && ok128; i++) if (outs[3][i] !== outs[0][i]) { ok128 = false; break; }
    lane128Local = ok128;
  }
  const constXorCand = ins.length >= 2 && every(ins, (v) => {
    for (let i = 0; i < 8; i++) if (((ins[v][i] ^ outs[v][i]) >>> 0) !== ((ins[0][i] ^ outs[0][i]) >>> 0)) return false;
    return true;
  });
  const constAddCand = ins.length >= 2 && every(ins, (v) => {
    for (let i = 0; i < 8; i++) if (((outs[v][i] - ins[v][i]) >>> 0) !== ((outs[0][i] - ins[0][i]) >>> 0)) return false;
    return true;
  });
  // Check top-bit shift carry signature for shl1_reduce
  const shl1Hint = ins.length >= 4 && ins[2][0] === 1 && outs[2][0] === 2 && outs[2][1] === 0 && ins[3][7] === 0x80000000 && outs[3][7] === 0;

  const ranked: AdaptivePolicyScore[] = families.map((family) => {
    const idx = ALL_STAGE_FAMILIES.indexOf(family);
    const n5Weight = Number((weightWord >> BigInt(4 * idx)) & 15n);
    let score = n5Weight * 3;
    switch (family) {
      case 'xor_const':
        score += constXorCand ? 120 : (!zeroFixed && wordLocal ? 18 : -40);
        break;
      case 'add_const':
        score += constAddCand ? 120 : (!zeroFixed && wordLocal ? 16 : -40);
        break;
      case 'rotl32':
        score += (zeroFixed && wordLocal && wordPopPreserved) ? 95 : -35;
        break;
      case 'xorshift_right':
      case 'xorshift_left':
        score += (zeroFixed && wordLocal && !wordPopPreserved) ? 55 : -35;
        break;
      case 'mul_odd':
        score += (zeroFixed && wordLocal && !wordPopPreserved) ? 50 : -35;
        break;
      case 'permute':
        score += (zeroFixed && !wordLocal && popPreserved) ? 90 : -35;
        break;
      case 'xor_word':
      case 'add_word':
        score += (zeroFixed && !wordLocal) ? 45 : -30;
        break;
      case 'add64_pairs':
        score += (zeroFixed && !wordLocal) ? 48 : -30;
        break;
      case 'rotl64_pairs':
        score += (zeroFixed && !wordLocal && popPreserved) ? 85 : -30;
        break;
      case 'shl1_reduce':
        score += shl1Hint ? 115 : (zeroFixed && !wordLocal ? 20 : -35);
        break;
      case 'gf32_clmul_reduce':
        score += (zeroFixed && wordLocal && !wordPopPreserved) ? 65 : -40;
        break;
      case 'arx64_speck_mix':
        score += (!wordLocal && lane128Local) ? 88 : -30;
        break;
      case 'hilbert3d_morton':
        score += (zeroFixed && wordLocal && hi2Preserved) ? 105 : -40;
        break;
      case 'ntt_butterfly_mod':
        score += (zeroFixed && !wordLocal && (hi16Preserved || msb1Preserved)) ? 105 : -40;
        break;
    }
    return { family, score, n5Weight };
  });

  ranked.sort((a, b) => b.score - a.score || ALL_STAGE_FAMILIES.indexOf(a.family) - ALL_STAGE_FAMILIES.indexOf(b.family));
  // Prefer early split when top score is weak or compound mixing spans lanes/words non-trivially
  const topScore = ranked[0]?.score ?? -100;
  const preferEarlySplit = topScore < 75;
  return { ranked, preferEarlySplit };
}

/**
 * The controller. Its only state is the shared weight word (four bits a family, 16 x 4 = 64 bits
 * in an N5 root) and its ledger. One instance solves many problems: what one problem commits,
 * the next one reads.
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

  private familyWeight(root: N5Root, f: StageFamily): number {
    const w = n5RootRead(root) ?? 0n;
    return Number((w >> BigInt(4 * ALL_STAGE_FAMILIES.indexOf(f))) & 15n);
  }

  private order(root: N5Root, families: readonly StageFamily[] = STAGE_FAMILIES): StageFamily[] {
    const w = n5RootRead(root) ?? 0n;
    const weight = (f: StageFamily): number => Number((w >> BigInt(4 * ALL_STAGE_FAMILIES.indexOf(f))) & 15n);
    return [...families].sort((a, b) => weight(b) - weight(a) || ALL_STAGE_FAMILIES.indexOf(a) - ALL_STAGE_FAMILIES.indexOf(b));
  }

  /** The XOR delta that raises one family's weight by one (saturating at 15) in the 64-bit N5 root. */
  private raise(root: N5Root, family: StageFamily): bigint {
    const w = n5RootRead(root) ?? 0n;
    const at = BigInt(4 * ALL_STAGE_FAMILIES.indexOf(family));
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

  /** One stage at depth 1 over the given family list, each in its own isolated N5 pocket. */
  private singleFamilies(
    root: N5Root,
    task: string,
    search: VectorSet,
    held: VectorSet,
    depth: number,
    families: readonly StageFamily[],
  ): SynthesizedStage[] | null {
    for (const family of families) {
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

  /** One stage at depth 1: basal12 (plus any pre-weighted extended family) in weight order. */
  private single(root: N5Root, task: string, search: VectorSet, held: VectorSet, depth: number, basis: 'basal12' | 'all16'): SynthesizedStage[] | null {
    const active: StageFamily[] = [...STAGE_FAMILIES];
    if (basis === 'all16') {
      for (const ext of EXTENDED_STAGE_FAMILIES) {
        if (this.familyWeight(root, ext) > 0) active.push(ext);
      }
    }
    return this.singleFamilies(root, task, search, held, depth, this.order(root, active));
  }

  /** A composition of `depth` stages: uniform stages peeled off the front, the last stage solved exactly. */
  private deep(root: N5Root, task: string, search: VectorSet, held: VectorSet, depth: number, basis: 'basal12' | 'all16'): SynthesizedStage[] | null {
    this.note({ action: 'deepen', task, depth, detail: `no composition of ${depth - 1} stage${depth === 2 ? '' : 's'} fits: searching ${depth}` });
    // a short prefix of the search vectors decides most candidates; survivors are checked on all of them
    const quick: VectorSet = { inputs: search.inputs.slice(6, 12), outputs: search.outputs.slice(6, 12) };
    const tailFamilies = this.order(root, basis === 'basal12' ? STAGE_FAMILIES : STAGE_FAMILIES);
    const walk = (prefix: SynthesizedStage[], ins: Slab[], level: number): SynthesizedStage[] | null => {
      if (level === depth) {
        for (const family of tailFamilies) {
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
   * Solves one problem on `root`.
   * - In default mode: basal12 depth 1 -> deepen -> extended4 depth 1 (if basis==='all16') -> split.
   * - In adaptivePolicy mode: N2 structural scoring ranks all active families, prunes incompatible
   *   single-stage retries, and routes compound stated specs directly to Split when appropriate.
   */
  private solve(
    root: N5Root,
    task: string,
    reference: (k: Slab) => Slab,
    stated: GenesisStageSpec[] | undefined,
    split: string[],
    opts: Required<SynthesisOptions>,
  ): SynthesizedStage[] | null {
    const search = drawVectors(reference, 24, `${task}:search`);
    const held = drawVectors(reference, 96, `${task}:held-out`);
    const activeBasis = opts.basis === 'basal12' ? STAGE_FAMILIES : ALL_STAGE_FAMILIES;

    if (opts.adaptivePolicy) {
      const w = n5RootRead(root) ?? 0n;
      const { ranked } = scoreFamiliesAdaptive(search.inputs, search.outputs, w, activeBasis);
      // Probe only positive-scoring compatible families first (eliminating futile unfolded pockets)
      const viable = ranked.filter((r) => r.score >= 0).map((r) => r.family);
      const probeList = viable.length > 0 ? viable : ranked.slice(0, 4).map((r) => r.family);
      const one = this.singleFamilies(root, task, search, held, 1, probeList);
      if (one) return one;

      // If stated stages exist, split immediately rather than wasting a brute-force deep(2) peel
      if (stated && stated.length > 0) {
        return this.solveSplit(root, task, search, held, stated, split, 1, opts);
      }

      // Unstated multi-stage problem: try remaining negative-scored families only if no deepen fits
      for (let depth = 2; depth <= 3; depth++) {
        const found = this.deep(root, task, search, held, depth, opts.basis);
        if (found) return found;
      }
      const rest = ranked.filter((r) => !probeList.includes(r.family)).map((r) => r.family);
      if (rest.length > 0) {
        const fallback = this.singleFamilies(root, task, search, held, 1, rest);
        if (fallback) return fallback;
      }
      return null;
    }

    const one = this.single(root, task, search, held, 1, opts.basis);
    if (one) return one;
    // a problem with stated stages is probed one level deeper before it is split; an unstated one two
    const budget = stated && stated.length > 0 ? 2 : 3;
    for (let depth = 2; depth <= budget; depth++) {
      const found = this.deep(root, task, search, held, depth, opts.basis);
      if (found) return found;
    }
    if (opts.basis === 'all16') {
      const untriedExt = this.order(root, EXTENDED_STAGE_FAMILIES).filter((f) => this.familyWeight(root, f) === 0);
      if (untriedExt.length > 0) {
        const extFound = this.singleFamilies(root, task, search, held, 1, untriedExt);
        if (extFound) return extFound;
      }
    }
    if (!stated || stated.length === 0) return null;
    return this.solveSplit(root, task, search, held, stated, split, budget, opts);
  }

  private solveSplit(
    root: N5Root,
    task: string,
    search: VectorSet,
    held: VectorSet,
    stated: GenesisStageSpec[],
    split: string[],
    budget: number,
    opts: Required<SynthesisOptions>,
  ): SynthesizedStage[] | null {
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
      const sub = this.solve(child, name, s.reference, undefined, split, opts);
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
  synthesize(spec: OperatorSpecification, options?: SynthesisOptions): SynthesisOutcome {
    const opts: Required<SynthesisOptions> = {
      adaptivePolicy: options?.adaptivePolicy ?? false,
      basis: options?.basis ?? 'all16',
    };
    const before = this.weightWord;
    const split: string[] = [];
    const first = this.ledger.decisions.length;
    const stages = this.solve(this.root, spec.id, spec.reference, spec.stages, split, opts);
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
  toAdapter(options?: SynthesisOptions): BranchingControllerAdapter {
    return createBranchingControllerAdapter(this, options);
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
 * adaptive N2 policy scoring, and strict `leakedBits === 0` N5 pocket isolation.
 */
export interface BranchingControllerAdapter {
  readonly invariantSignature: 'void op(uint32_t k[8])';
  readonly controller: BranchingController;
  readonly adaptivePolicy: boolean;
  synthesize(spec: OperatorSpecification, options?: SynthesisOptions): SynthesisOutcome;
  scoreFamilies(spec: Pick<OperatorSpecification, 'id' | 'reference'>, basis?: 'basal12' | 'all16'): AdaptivePolicyScore[];
  weightWord(): bigint;
  ledger(): ControllerLedger;
  n3aTritFor(resolved: boolean, verified: boolean): N3aTrit;
  receipt(resolved?: boolean, verified?: boolean): BranchingControllerLedgerReceipt;
}

export function createBranchingControllerAdapter(
  controller: BranchingController = new BranchingController(),
  defaultOptions?: SynthesisOptions,
): BranchingControllerAdapter {
  const adaptive = defaultOptions?.adaptivePolicy ?? true;
  const defaultBasis = defaultOptions?.basis ?? 'all16';
  return {
    invariantSignature: 'void op(uint32_t k[8])',
    controller,
    adaptivePolicy: adaptive,
    synthesize: (spec, options) =>
      controller.synthesize(spec, {
        adaptivePolicy: options?.adaptivePolicy ?? adaptive,
        basis: options?.basis ?? defaultBasis,
      }),
    scoreFamilies: (spec, basis = defaultBasis) => {
      const search = drawVectors(spec.reference, 24, `${spec.id}:search`);
      const fams = basis === 'basal12' ? STAGE_FAMILIES : ALL_STAGE_FAMILIES;
      return scoreFamiliesAdaptive(search.inputs, search.outputs, controller.weightWord, fams).ranked;
    },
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

// ── T4 W^X JIT pre-DSO screening bridge ──────────────────────────────────────────────────────

export interface T4ScreenVerdict {
  available: boolean;
  equivalent: boolean;
  vectors: number;
  mismatches: number;
  digest: string;
  referenceDigest: string;
  compileUs: number;
  evalUs: number;
  backend: 'x86_64' | 'arm64' | 'interp' | 'unavailable';
  diagnostic: string;
}

const THIS_DIR = dirname(fileURLToPath(import.meta.url));

function findT4ScreenBinary(overridePath?: string): string | null {
  const cands = [
    overridePath,
    process.env.AQ_T4_JIT_BIN,
    resolve(THIS_DIR, '../../bin/t4_test'),
    resolve(THIS_DIR, '../../../bin/t4_test'),
  ];
  for (const c of cands) {
    if (c && existsSync(c)) return c;
  }
  return null;
}

/**
 * Screens a synthesized stage program using the native C11 T4 W^X JIT engine (`bin/t4_test --screen`).
 * Independent strict `cc -O3 -std=c11 -Wall -Wextra -Werror` DSO remains the mandatory final INV-003 oracle.
 */
export function screenOperatorT4Jit(
  stages: readonly SynthesizedStage[],
  vectors: VectorSet,
  binaryPath?: string,
): T4ScreenVerdict {
  const referenceDigest = vectorDigest(vectors.outputs);
  const base: T4ScreenVerdict = {
    available: false,
    equivalent: false,
    vectors: vectors.inputs.length,
    mismatches: -1,
    digest: '',
    referenceDigest,
    compileUs: 0,
    evalUs: 0,
    backend: 'unavailable',
    diagnostic: '',
  };
  const bin = findT4ScreenBinary(binaryPath);
  if (!bin) return { ...base, diagnostic: 'native t4_test binary not built (run make -C native t4-test)' };
  if (stages.length > 16) return { ...base, available: true, diagnostic: 'stage count exceeds T4 max (16)' };

  const headerBytes = 4 + stages.length * (2 + 10) * 4;
  const vecBytes = 4 + vectors.inputs.length * 64;
  const payload = new Uint8Array(headerBytes + vecBytes);
  const dv = new DataView(payload.buffer);
  let at = 0;
  dv.setUint32(at, stages.length, true); at += 4;
  for (const st of stages) {
    const fam = ALL_STAGE_FAMILIES.indexOf(st.family);
    if (fam < 0) return { ...base, available: true, diagnostic: `unknown stage family ${st.family}` };
    dv.setUint32(at, fam, true); at += 4;
    dv.setUint32(at, 10, true); at += 4;
    for (let i = 0; i < 10; i++, at += 4) {
      dv.setInt32(at, i < st.params.length ? (st.params[i] | 0) : 0, true);
    }
  }
  dv.setUint32(at, vectors.inputs.length, true); at += 4;
  for (let v = 0; v < vectors.inputs.length; v++) {
    for (let i = 0; i < 8; i++, at += 4) dv.setUint32(at, vectors.inputs[v][i] >>> 0, true);
    for (let i = 0; i < 8; i++, at += 4) dv.setUint32(at, vectors.outputs[v][i] >>> 0, true);
  }

  const run = spawnSync(bin, ['--screen'], {
    input: Buffer.from(payload),
    encoding: 'utf8',
    timeout: 30_000,
  });
  const m = /^vectors (\d+) mismatches (\d+) digest ([0-9a-f]{16}) compile_us ([0-9.]+) eval_us ([0-9.]+) backend (x86_64|arm64|interp)$/m.exec(run.stdout || '');
  if (!m) {
    return { ...base, available: true, diagnostic: (run.stderr || 't4_test --screen gave no verdict').trim().slice(0, 1000) };
  }
  const mismatches = Number(m[2]);
  const digest = m[3];
  const equivalent = run.status === 0 && Number(m[1]) === vectors.inputs.length && mismatches === 0 && digest === referenceDigest;
  return {
    available: true,
    equivalent,
    vectors: Number(m[1]),
    mismatches,
    digest,
    referenceDigest,
    compileUs: Number(m[4]),
    evalUs: Number(m[5]),
    backend: m[6] as 'x86_64' | 'arm64' | 'interp',
    diagnostic: equivalent ? '' : `${mismatches} of ${m[1]} vectors differ under T4 W^X JIT`,
  };
}

// ── genesis, end to end ──────────────────────────────────────────────────────────────────────

export interface GenesisReceipt {
  specId: string;
  accepted: boolean;
  /** Where the pipeline stopped when it did not accept. */
  refusedAt: 'synthesis' | 't4_screen' | 'dso' | 'resident' | 'graft' | null;
  synthesis: SynthesisOutcome;
  symbol: string;
  source: string;
  t4Screen: T4ScreenVerdict | null;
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
  /** Optional synthesis policy overrides (e.g. adaptivePolicy: true). */
  synthesisOptions?: SynthesisOptions;
  /** Optional native T4 W^X JIT binary path for pre-DSO screening. */
  t4BinaryPath?: string;
}

/**
 * Specification to grafted operator. Each step has to pass for the next to run: synthesis from reference
 * vectors, optional native T4 W^X JIT pre-screening, strict native compilation with the dso differential
 * check (mandatory INV-003 promotion oracle), the resident softspace run, and the graft with its undo /
 * redo proof. An operator that fails any of them is not in the vault afterwards.
 */
export async function operatorGenesis(spec: OperatorSpecification, opts: GenesisOptions): Promise<GenesisReceipt> {
  const t0 = performance.now();
  const synthesis = opts.controller.synthesize(spec, opts.synthesisOptions);
  const receipt: GenesisReceipt = { specId: spec.id, accepted: false, refusedAt: 'synthesis', synthesis, symbol: operatorSymbol(spec.id), source: '', t4Screen: null, dso: null, resident: null, graft: null, operator: null, elapsedMs: 0 };
  const done = (): GenesisReceipt => ({ ...receipt, elapsedMs: Number((performance.now() - t0).toFixed(2)) });
  if (!synthesis.resolved) return done();

  const { source, symbol } = emitOperatorC(spec, synthesis.stages);
  receipt.source = source;
  receipt.symbol = symbol;
  // vectors the search never saw
  const verification = drawVectors(spec.reference, 256, `${spec.id}:dso-verification`);

  // Fast T4 W^X JIT pre-screening when native binary is present; strict DSO oracle still mandatory
  receipt.t4Screen = screenOperatorT4Jit(synthesis.stages, verification, opts.t4BinaryPath);
  if (receipt.t4Screen.available && !receipt.t4Screen.equivalent) {
    receipt.refusedAt = 't4_screen';
    return done();
  }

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
