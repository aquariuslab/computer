// softspaceIncrementalSeal.ts — Incremental Seal (TypeScript parity of substrate section 11)
//
// A sealed slab of Pass-H carriers whose macrostate digest is a keyed, position-bound additive sum
//   D = sum_i PRF_k(i, carrier_i)   (two 64-bit lanes, 128 bits)
// Changing carrier i updates D with one subtraction and one addition, so a commit costs what it
// changes, and the update is an exact add/sub pair: undo restores the seal bit for bit. Carriers
// are tagged under a vault key that stays fixed across epochs; the four-carrier header seals
// (D, nbytes, domain, epoch) under a 128-bit key. Byte-exact with `ss_seal_*` in
// native/softspace_universal_substrate.c (shared vectors: tests/fixtures/incremental-seal-vectors.json).
//
// Hot carrier loops use split 32-bit unsigned arithmetic (no BigInt heap allocations per carrier),
// matching the highwayman split-u32 SipHash-2-4-128 implementation bit for bit.

import {
  type Particle16Words,
  ctEqualWords,
} from './softspaceUniversal.js';

const PREFIX = 0x3f000000 >>> 0;
const MANTISSA = 0x007fffff >>> 0;
const MASK64 = 0xffffffffffffffffn;

export interface SealDigest128 {
  lo: bigint;
  hi: bigint;
}

export interface SealPatchEntry {
  index: number;
  x: Particle16Words;
}

/** Sparse involutory patch: ascending (index, XOR carrier) entries plus the digest delta. */
export interface SealPatch {
  before: Uint32Array;
  after: Uint32Array;
  entries: SealPatchEntry[];
  nbytes: number;
  delta: SealDigest128;
  domain: number;
  from: number;
  to: number;
}

/**
 * A sealed vault as it rests in storage: the geometry, the four header carriers and the carrier slab.
 * Nothing in it is secret and nothing in it is trusted: SoftspaceSealVault.restore audits every carrier
 * and the header under the key before the vault is used.
 */
export interface SealedVaultImage {
  nbytes: number;
  domain: number;
  epoch: number;
  /** 16 words */
  header: Uint32Array;
  /** 4 words per carrier, ceil(nbytes / 7) carriers */
  particles: Uint32Array;
}

function u64FromHalves(lo: number, hi: number): bigint {
  return (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
}

function ror32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function arxMac32(m0: number, m1: number, m2: number, idx: number, key: number): number {
  let a = (m0 ^ ((key + 0x9e3779b9) >>> 0)) >>> 0;
  let b = (m1 ^ ((Math.imul(idx, 2654435761) + 0x85ebca6b) >>> 0)) >>> 0;
  let c = (m2 ^ ((Math.imul((key ^ idx) >>> 0, 2246822519) + 0xc2b2ae35) >>> 0)) >>> 0;
  a = (a + b) >>> 0; c = ror32((c ^ a) >>> 0, 13);
  b = (b + c) >>> 0; a = ror32((a ^ b) >>> 0, 7);
  c = (c + a) >>> 0; b = ror32((b ^ c) >>> 0, 17);
  a = (a + b) >>> 0; c = ror32((c ^ a) >>> 0, 11);
  return Math.imul((a ^ b ^ c) >>> 0, 0x27d4eb2f) >>> 0;
}

function packCarrierInto(
  dst: Uint32Array,
  o: number,
  bitsLo: number,
  bitsHi: number,
  trit: number,
  idx: number,
  key: number,
): void {
  const lo = (bitsLo ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
  const hi = (bitsHi ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
  const parity = (lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff;
  const a = lo & MANTISSA;
  const b = ((lo >>> 23) | ((hi & 0x3fff) << 9)) >>> 0;
  const c = ((hi >>> 14) | ((trit & 3) << 10) | (parity << 12)) >>> 0;
  dst[o] = (PREFIX | a) >>> 0;
  dst[o + 1] = (PREFIX | b) >>> 0;
  dst[o + 2] = (PREFIX | c) >>> 0;
  dst[o + 3] = arxMac32(a, b, c, idx, key);
}

/** Branchless carrier defect check (returns 0 when valid, non-zero otherwise). */
function carrierDefectAt(
  src: Uint32Array,
  o: number,
  trit: number,
  idx: number,
  key: number,
): number {
  const p0 = src[o];
  const p1 = src[o + 1];
  const p2 = src[o + 2];
  const p3 = src[o + 3];
  const a = p0 & MANTISSA;
  const b = p1 & MANTISSA;
  const c = p2 & MANTISSA;
  const lo = (a | (b << 23)) >>> 0;
  const hi = ((b >>> 9) | ((c & 1023) << 14)) >>> 0;
  return (
    ((p0 & ~MANTISSA) ^ PREFIX) |
    ((p1 & ~MANTISSA) ^ PREFIX) |
    ((p2 & ~MANTISSA) ^ PREFIX) |
    (((c >>> 10) & 3) ^ (trit & 3)) |
    ((c >>> 12) ^ ((lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff)) |
    (p3 ^ arxMac32(a, b, c, idx, key))
  ) | 0;
}

function carrierDefectWords(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  trit: number,
  idx: number,
  key: number,
): number {
  const a = p0 & MANTISSA;
  const b = p1 & MANTISSA;
  const c = p2 & MANTISSA;
  const lo = (a | (b << 23)) >>> 0;
  const hi = ((b >>> 9) | ((c & 1023) << 14)) >>> 0;
  return (
    ((p0 & ~MANTISSA) ^ PREFIX) |
    ((p1 & ~MANTISSA) ^ PREFIX) |
    ((p2 & ~MANTISSA) ^ PREFIX) |
    (((c >>> 10) & 3) ^ (trit & 3)) |
    ((c >>> 12) ^ ((lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff)) |
    (p3 ^ arxMac32(a, b, c, idx, key))
  ) | 0;
}

function isZero32(acc: number): number {
  return (((acc | -acc) >>> 31) ^ 1) >>> 0;
}

function extractCarrierLo(p0: number, p1: number, idx: number): number {
  const a = p0 & MANTISSA;
  const b = p1 & MANTISSA;
  return ((a | (b << 23)) ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
}

function extractCarrierHi(p1: number, p2: number, idx: number): number {
  const b = p1 & MANTISSA;
  const c = p2 & MANTISSA;
  return (((b >>> 9) | ((c & 1023) << 14)) ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
}

function load7Lo(buf: Uint8Array, off: number, len: number): number {
  if (len >= 4) {
    return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
  }
  let x = 0;
  for (let i = 0; i < len; i++) x |= buf[off + i] << (i * 8);
  return x >>> 0;
}

function load7Hi(buf: Uint8Array, off: number, len: number): number {
  if (len === 7) {
    return (buf[off + 4] | (buf[off + 5] << 8) | (buf[off + 6] << 16)) >>> 0;
  }
  let x = 0;
  for (let i = 4; i < len; i++) x |= buf[off + i] << ((i - 4) * 8);
  return x >>> 0;
}

function store7Halves(buf: Uint8Array, off: number, len: number, lo: number, hi: number): void {
  if (len === 7) {
    buf[off] = lo & 0xff;
    buf[off + 1] = (lo >>> 8) & 0xff;
    buf[off + 2] = (lo >>> 16) & 0xff;
    buf[off + 3] = (lo >>> 24) & 0xff;
    buf[off + 4] = hi & 0xff;
    buf[off + 5] = (hi >>> 8) & 0xff;
    buf[off + 6] = (hi >>> 16) & 0xff;
    return;
  }
  for (let i = 0; i < len; i++) {
    buf[off + i] = i < 4 ? ((lo >>> (i * 8)) & 0xff) : ((hi >>> ((i - 4) * 8)) & 0xff);
  }
}

/** Split-u32 SipHash-2-4 PRF over 3 64-bit words (key derivation & header helpers). */
function sipPrf3(
  k0l: number, k0h: number, k1l: number, k1h: number,
  w0l: number, w0h: number,
  w1l: number, w1h: number,
  w2l: number, w2h: number,
): [number, number] {
  let v0l = (k0l ^ 0x70736575) >>> 0, v0h = (k0h ^ 0x736f6d65) >>> 0;
  let v1l = (k1l ^ 0x6e646f6d) >>> 0, v1h = (k1h ^ 0x646f7261) >>> 0;
  let v2l = (k0l ^ 0x6e657261) >>> 0, v2h = (k0h ^ 0x6c796765) >>> 0;
  let v3l = (k1l ^ 0x79746573) >>> 0, v3h = (k1h ^ 0x74656462) >>> 0;
  let t = 0, u = 0;

  for (let w = 0; w < 4; w++) {
    let ml = 0, mh = 0;
    if (w === 0) { ml = w0l; mh = w0h; }
    else if (w === 1) { ml = w1l; mh = w1h; }
    else if (w === 2) { ml = w2l; mh = w2h; }
    else { ml = 0; mh = 0x18000000; }
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    for (let r = 0; r < 2; r++) {
      t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
      t = v0l; v0l = v0h; v0h = t;
      t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
      t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
      t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
      t = v2l; v2l = v2h; v2h = t;
    }
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  }
  v2l = (v2l ^ 0xff) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  return [(v0l ^ v1l ^ v2l ^ v3l) >>> 0, (v0h ^ v1h ^ v2h ^ v3h) >>> 0];
}

/** Split-u32 SipHash-2-4 PRF over 4 64-bit words (header lanes). */
function sipPrf4(
  k0l: number, k0h: number, k1l: number, k1h: number,
  w0l: number, w0h: number,
  w1l: number, w1h: number,
  w2l: number, w2h: number,
  w3l: number, w3h: number,
): [number, number] {
  let v0l = (k0l ^ 0x70736575) >>> 0, v0h = (k0h ^ 0x736f6d65) >>> 0;
  let v1l = (k1l ^ 0x6e646f6d) >>> 0, v1h = (k1h ^ 0x646f7261) >>> 0;
  let v2l = (k0l ^ 0x6e657261) >>> 0, v2h = (k0h ^ 0x6c796765) >>> 0;
  let v3l = (k1l ^ 0x79746573) >>> 0, v3h = (k1h ^ 0x74656462) >>> 0;
  let t = 0, u = 0;

  for (let w = 0; w < 5; w++) {
    let ml = 0, mh = 0;
    if (w === 0) { ml = w0l; mh = w0h; }
    else if (w === 1) { ml = w1l; mh = w1h; }
    else if (w === 2) { ml = w2l; mh = w2h; }
    else if (w === 3) { ml = w3l; mh = w3h; }
    else { ml = 0; mh = 0x20000000; }
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    for (let r = 0; r < 2; r++) {
      t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
      t = v0l; v0l = v0h; v0h = t;
      t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
      t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
      t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
      t = v2l; v2l = v2h; v2h = t;
    }
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  }
  v2l = (v2l ^ 0xff) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  return [(v0l ^ v1l ^ v2l ^ v3l) >>> 0, (v0h ^ v1h ^ v2h ^ v3h) >>> 0];
}

/**
 * Evaluates one carrier's keyed 128-bit digest term using split-u32 SipHash-2-4-128
 * and writes [loL, loH, hiL, hiH] into `out4` (zero heap allocation).
 */
function sipTermInto(
  t0l: number, t0h: number,
  t1l: number, t1h: number,
  t2l: number, t2h: number,
  t3l: number, t3h: number,
  idx: number,
  p0: number, p1: number, p2: number, p3: number,
  out4: Uint32Array,
): void {
  let v0l = t0l, v0h = t0h;
  let v1l = t1l, v1h = t1h;
  let v2l = t2l, v2h = t2h;
  let v3l = t3l, v3h = t3h;
  let t = 0, u = 0;

  // Word 0: idx (lo = idx >>> 0, hi = 0)
  v3l = (v3l ^ (idx >>> 0)) >>> 0;
  for (let r = 0; r < 2; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  v0l = (v0l ^ (idx >>> 0)) >>> 0;

  // Word 1: p0 | (p1 << 32)
  v3l = (v3l ^ p0) >>> 0; v3h = (v3h ^ p1) >>> 0;
  for (let r = 0; r < 2; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  v0l = (v0l ^ p0) >>> 0; v0h = (v0h ^ p1) >>> 0;

  // Word 2: p2 | (p3 << 32)
  v3l = (v3l ^ p2) >>> 0; v3h = (v3h ^ p3) >>> 0;
  for (let r = 0; r < 2; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  v0l = (v0l ^ p2) >>> 0; v0h = (v0h ^ p3) >>> 0;

  // Word 3: length word (24 << 56 => ml = 0, mh = 0x18000000)
  v3h = (v3h ^ 0x18000000) >>> 0;
  for (let r = 0; r < 2; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  v0h = (v0h ^ 0x18000000) >>> 0;

  // Finalize lane 0 (lo)
  v2l = (v2l ^ 0xee) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  out4[0] = (v0l ^ v1l ^ v2l ^ v3l) >>> 0;
  out4[1] = (v0h ^ v1h ^ v2h ^ v3h) >>> 0;

  // Finalize lane 1 (hi)
  v1l = (v1l ^ 0xdd) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  out4[2] = (v0l ^ v1l ^ v2l ^ v3l) >>> 0;
  out4[3] = (v0h ^ v1h ^ v2h ^ v3h) >>> 0;
}

const SCRATCH_TERM_A = new Uint32Array(4);
const SCRATCH_TERM_B = new Uint32Array(4);

export class SoftspaceSealVault {
  readonly nbytes: number;
  readonly count: number;
  readonly domain: number;
  epoch: number;
  /** Four header carriers (16 words). */
  header: Uint32Array;
  /** Carrier slab, four 32-bit words per carrier. */
  particles: Uint32Array;
  sum: SealDigest128;
  traffic = { logicalRead: 0, logicalWritten: 0, carrierRead: 0, carrierWritten: 0 };
  private readonly k0l: number;
  private readonly k0h: number;
  private readonly k1l: number;
  private readonly k1h: number;
  private readonly k2l: number;
  private readonly k2h: number;
  private readonly k3l: number;
  private readonly k3h: number;
  // Pre-XORed initial SipHash-2-4-128 state for per-carrier terms (k[0], k[1], v1 ^= 0xee)
  private readonly t0l: number;
  private readonly t0h: number;
  private readonly t1l: number;
  private readonly t1h: number;
  private readonly t2l: number;
  private readonly t2h: number;
  private readonly t3l: number;
  private readonly t3h: number;
  private readonly carrierKey: number;

  constructor(data: Uint8Array | SealedVaultImage, domain: number, epoch: number, key: Uint8Array) {
    if (key.length !== 16) throw new RangeError('incremental seal key is 16 bytes');
    const image = data instanceof Uint8Array ? null : data;
    const payloadBytes = image ? image.nbytes : (data as Uint8Array).length;
    if (!Number.isInteger(payloadBytes) || payloadBytes <= 0 || payloadBytes > 0xffffffff) throw new RangeError('incremental seal payload size');
    const kv = new DataView(key.buffer, key.byteOffset, 16);
    const rk0l = kv.getUint32(0, true);
    const rk0h = kv.getUint32(4, true);
    const rk1l = kv.getUint32(8, true);
    const rk1h = kv.getUint32(12, true);
    this.domain = domain >>> 0;
    this.epoch = epoch >>> 0;
    const dom = this.domain;
    // Domain-separated subkeys: the digest lanes, the header lanes and the fixed carrier MAC key.
    const sk0 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4530, 0x4c, dom, 0, 0, 0);
    const sk1 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4531, 0x4c, dom, 0, 0, 0);
    const sk2 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4532, 0x4c, dom, 0, 0, 0);
    const sk3 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4533, 0x4c, dom, 0, 0, 0);
    const ck = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x43415252, 0, dom, 0, 0, 0);
    this.k0l = sk0[0]; this.k0h = sk0[1];
    this.k1l = sk1[0]; this.k1h = sk1[1];
    this.k2l = sk2[0]; this.k2h = sk2[1];
    this.k3l = sk3[0]; this.k3h = sk3[1];
    this.t0l = (this.k0l ^ 0x70736575) >>> 0; this.t0h = (this.k0h ^ 0x736f6d65) >>> 0;
    this.t1l = (this.k1l ^ 0x6e646f6d ^ 0xee) >>> 0; this.t1h = (this.k1h ^ 0x646f7261) >>> 0;
    this.t2l = (this.k0l ^ 0x6e657261) >>> 0; this.t2h = (this.k0h ^ 0x6c796765) >>> 0;
    this.t3l = (this.k1l ^ 0x79746573) >>> 0; this.t3h = (this.k1h ^ 0x74656462) >>> 0;
    this.carrierKey = ck[0];
    this.nbytes = payloadBytes;
    this.count = Math.ceil(this.nbytes / 7);

    const t0l = this.t0l, t0h = this.t0h;
    const t1l = this.t1l, t1h = this.t1h;
    const t2l = this.t2l, t2h = this.t2h;
    const t3l = this.t3l, t3h = this.t3h;
    const term = SCRATCH_TERM_A;

    if (image) {
      // A sealed image from storage: the slab and the header are taken as they are and the digest sum
      // is derived from the carriers. Nothing here vouches for them; restore() runs the full audit.
      if (image.particles.length !== this.count * 4 || image.header.length !== 16) throw new RangeError('incremental seal image geometry');
      this.particles = image.particles.slice();
      const particles = this.particles;
      let sloL = 0, sloH = 0, shiL = 0, shiH = 0;
      for (let i = 0; i < this.count; i++) {
        const o = i << 2;
        sipTermInto(t0l, t0h, t1l, t1h, t2l, t2h, t3l, t3h, i,
          particles[o], particles[o + 1], particles[o + 2], particles[o + 3], term);
        const nl = (sloL + term[0]) >>> 0;
        sloH = (sloH + term[1] + (nl < sloL ? 1 : 0)) >>> 0;
        sloL = nl;
        const nh = (shiL + term[2]) >>> 0;
        shiH = (shiH + term[3] + (nh < shiL ? 1 : 0)) >>> 0;
        shiL = nh;
      }
      this.sum = { lo: u64FromHalves(sloL, sloH), hi: u64FromHalves(shiL, shiH) };
      this.header = image.header.slice();
      return;
    }

    const plain = data as Uint8Array;
    const particles = new Uint32Array(this.count * 4);
    this.particles = particles;
    const ckey = this.carrierKey;
    const fullCount = Math.floor(this.nbytes / 7);
    let sloL = 0, sloH = 0, shiL = 0, shiH = 0;
    for (let i = 0; i < this.count; i++) {
      const off = 7 * i;
      const gLen = i < fullCount ? 7 : this.nbytes - off;
      const o = i << 2;
      packCarrierInto(particles, o, load7Lo(plain, off, gLen), load7Hi(plain, off, gLen), 0, i, ckey);
      sipTermInto(t0l, t0h, t1l, t1h, t2l, t2h, t3l, t3h, i,
        particles[o], particles[o + 1], particles[o + 2], particles[o + 3], term);
      const nl = (sloL + term[0]) >>> 0;
      sloH = (sloH + term[1] + (nl < sloL ? 1 : 0)) >>> 0;
      sloL = nl;
      const nh = (shiL + term[2]) >>> 0;
      shiH = (shiH + term[3] + (nh < shiL ? 1 : 0)) >>> 0;
      shiL = nh;
    }
    this.sum = { lo: u64FromHalves(sloL, sloH), hi: u64FromHalves(shiL, shiH) };
    this.header = this.makeHeaderHalves(this.epoch, sloL, sloH, shiL, shiH);
    this.traffic.logicalWritten = this.nbytes;
    this.traffic.carrierWritten = (this.count + 4) * 16;
  }

  /**
   * A vault from its sealed image, or null: every carrier MAC, the digest sum and the header are audited
   * under the key first (O(n)), so an image that was altered at rest, or sealed under another key,
   * domain or epoch, never becomes a vault.
   */
  static restore(image: SealedVaultImage, key: Uint8Array): SoftspaceSealVault | null {
    try {
      const v = new SoftspaceSealVault(image, image.domain, image.epoch, key);
      return v.verify(image.epoch) ? v : null;
    } catch {
      return null;
    }
  }

  /** The vault as it rests in storage (copies). */
  sealedImage(): SealedVaultImage {
    return { nbytes: this.nbytes, domain: this.domain, epoch: this.epoch, header: this.header.slice(), particles: this.particles.slice() };
  }

  /** The four words of carrier `i` (what a store writes for a carrier a patch touched). */
  carrierWords(i: number): [number, number, number, number] {
    const o = i << 2;
    return [this.particles[o], this.particles[o + 1], this.particles[o + 2], this.particles[o + 3]];
  }

  private groupLen(i: number): number {
    const left = this.nbytes - 7 * i;
    return left < 7 ? left : 7;
  }

  private makeHeaderHalves(
    epoch: number,
    sumLoL: number, sumLoH: number,
    sumHiL: number, sumHiH: number,
  ): Uint32Array {
    const ep = epoch >>> 0;
    const t0 = sipPrf4(
      (this.k0l ^ 0x45523031) >>> 0, (this.k0h ^ 0x48454144) >>> 0,
      this.k3l, this.k3h,
      sumLoL, sumLoH,
      sumHiL, sumHiH,
      this.nbytes >>> 0, 0,
      this.domain, ep,
    );
    const t1 = sipPrf4(
      (this.k2l ^ 0x45523032) >>> 0, (this.k2h ^ 0x48454144) >>> 0,
      this.k1l, this.k1h,
      sumLoL, sumLoH,
      sumHiL, sumHiH,
      this.nbytes >>> 0, 0,
      this.domain, ep,
    );
    const t0l = t0[0], t0h = t0[1];
    const t1l = t1[0], t1h = t1[1];
    const key = (this.carrierKey ^ 0x5345414c) >>> 0;
    const out = new Uint32Array(16);
    packCarrierInto(out, 0, this.nbytes >>> 0, this.domain & 0xffffff, 2, 0, key);
    packCarrierInto(
      out, 4,
      ((this.domain >>> 24) | ((ep & 0xffffff) << 8)) >>> 0,
      ((ep >>> 24) | ((t0l & 0xffff) << 8)) & 0xffffff,
      2, 1, key,
    );
    packCarrierInto(
      out, 8,
      ((t0l >>> 16) | (t0h << 16)) >>> 0,
      ((t0h >>> 16) | ((t1l & 0xff) << 16)) & 0xffffff,
      2, 2, key,
    );
    packCarrierInto(
      out, 12,
      ((t1l >>> 8) | (t1h << 24)) >>> 0,
      (t1h >>> 8) & 0xffffff,
      2, 3, key,
    );
    return out;
  }

  private makeHeader(epoch: number, sum: SealDigest128): Uint32Array {
    return this.makeHeaderHalves(
      epoch,
      Number(sum.lo & 0xffffffffn),
      Number((sum.lo >> 32n) & 0xffffffffn),
      Number(sum.hi & 0xffffffffn),
      Number((sum.hi >> 32n) & 0xffffffffn),
    );
  }

  private headerOk(epoch: number): boolean {
    return ctEqualWords(this.header, this.makeHeader(epoch, this.sum));
  }

  private rangeOk(offset: number, len: number): boolean {
    return Number.isInteger(offset) && Number.isInteger(len) && len > 0 && offset >= 0
      && offset < this.nbytes && len <= this.nbytes - offset;
  }

  /** Full audit: every carrier MAC, the re-derived sum, and the header. O(n). */
  verify(expectedEpoch: number): boolean {
    if (this.epoch !== expectedEpoch >>> 0) return false;
    const particles = this.particles;
    const ckey = this.carrierKey;
    const t0l = this.t0l, t0h = this.t0h;
    const t1l = this.t1l, t1h = this.t1h;
    const t2l = this.t2l, t2h = this.t2h;
    const t3l = this.t3l, t3h = this.t3h;
    const term = SCRATCH_TERM_A;
    let sloL = 0, sloH = 0, shiL = 0, shiH = 0;
    let defects = 0;
    for (let i = 0; i < this.count; i++) {
      const o = i << 2;
      // No early exit: every carrier is audited whichever one is altered.
      defects |= carrierDefectAt(particles, o, 0, i, ckey);
      sipTermInto(t0l, t0h, t1l, t1h, t2l, t2h, t3l, t3h, i,
        particles[o], particles[o + 1], particles[o + 2], particles[o + 3], term);
      const nl = (sloL + term[0]) >>> 0;
      sloH = (sloH + term[1] + (nl < sloL ? 1 : 0)) >>> 0;
      sloL = nl;
      const nh = (shiL + term[2]) >>> 0;
      shiH = (shiH + term[3] + (nh < shiL ? 1 : 0)) >>> 0;
      shiL = nh;
    }
    this.traffic.carrierRead += (this.count + 4) * 16;
    const sumOk = u64FromHalves(sloL, sloH) === this.sum.lo && u64FromHalves(shiL, shiH) === this.sum.hi;
    const valid = isZero32(defects) === 1;
    return this.headerOk(expectedEpoch) && sumOk && valid;
  }

  /** Full audit followed by payload decode; null unless the whole audit passes. */
  read(expectedEpoch: number): Uint8Array | null {
    if (!this.verify(expectedEpoch)) return null;
    const out = new Uint8Array(this.nbytes);
    const particles = this.particles;
    const fullCount = Math.floor(this.nbytes / 7);
    for (let i = 0; i < this.count; i++) {
      const o = i << 2;
      const p0 = particles[o], p1 = particles[o + 1], p2 = particles[o + 2];
      const off = 7 * i;
      const gLen = i < fullCount ? 7 : this.nbytes - off;
      store7Halves(out, off, gLen, extractCarrierLo(p0, p1, i), extractCarrierHi(p1, p2, i));
    }
    this.traffic.logicalRead += this.nbytes;
    this.traffic.carrierRead += this.count * 16;
    return out;
  }

  /** Header check plus MAC check of the touched carriers only. O(len). */
  readRange(expectedEpoch: number, offset: number, len: number): Uint8Array | null {
    if (this.epoch !== expectedEpoch >>> 0 || !this.rangeOk(offset, len) || !this.headerOk(expectedEpoch)) return null;
    const out = new Uint8Array(len);
    const first = Math.floor(offset / 7);
    const last = Math.floor((offset + len - 1) / 7);
    const group = new Uint8Array(7);
    const particles = this.particles;
    const ckey = this.carrierKey;
    let defects = 0;
    for (let i = first; i <= last; i++) {
      const o = i << 2;
      defects |= carrierDefectAt(particles, o, 0, i, ckey);
      const p0 = particles[o], p1 = particles[o + 1], p2 = particles[o + 2];
      store7Halves(group, 0, 7, extractCarrierLo(p0, p1, i), extractCarrierHi(p1, p2, i));
      const base = 7 * i;
      const from = offset > base ? offset - base : 0;
      const to = offset + len < base + 7 ? offset + len - base : 7;
      out.set(group.subarray(from, to), base + from - offset);
    }
    this.traffic.carrierRead += (last - first + 1 + 4) * 16;
    if (isZero32(defects) !== 1) {
      out.fill(0);
      return null;
    }
    this.traffic.logicalRead += len;
    return out;
  }

  private replaceHalves(
    i: number,
    bitsLo: number,
    bitsHi: number,
    delta: SealDigest128,
    entries: SealPatchEntry[],
  ): void {
    const o = i << 2;
    const particles = this.particles;
    const old0 = particles[o], old1 = particles[o + 1], old2 = particles[o + 2], old3 = particles[o + 3];
    sipTermInto(
      this.t0l, this.t0h, this.t1l, this.t1h, this.t2l, this.t2h, this.t3l, this.t3h,
      i, old0, old1, old2, old3, SCRATCH_TERM_A,
    );
    packCarrierInto(particles, o, bitsLo, bitsHi, 0, i, this.carrierKey);
    const new0 = particles[o], new1 = particles[o + 1], new2 = particles[o + 2], new3 = particles[o + 3];
    sipTermInto(
      this.t0l, this.t0h, this.t1l, this.t1h, this.t2l, this.t2h, this.t3l, this.t3h,
      i, new0, new1, new2, new3, SCRATCH_TERM_B,
    );
    const aLo = u64FromHalves(SCRATCH_TERM_A[0], SCRATCH_TERM_A[1]);
    const aHi = u64FromHalves(SCRATCH_TERM_A[2], SCRATCH_TERM_A[3]);
    const bLo = u64FromHalves(SCRATCH_TERM_B[0], SCRATCH_TERM_B[1]);
    const bHi = u64FromHalves(SCRATCH_TERM_B[2], SCRATCH_TERM_B[3]);
    delta.lo = (delta.lo + bLo - aLo) & MASK64;
    delta.hi = (delta.hi + bHi - aHi) & MASK64;
    entries.push({
      index: i,
      x: [(old0 ^ new0) >>> 0, (old1 ^ new1) >>> 0, (old2 ^ new2) >>> 0, (old3 ^ new3) >>> 0],
    });
  }

  private finishCommit(to: number, delta: SealDigest128, entries: SealPatchEntry[]): SealPatch {
    const before = this.header;
    const from = this.epoch;
    this.sum = { lo: (this.sum.lo + delta.lo) & MASK64, hi: (this.sum.hi + delta.hi) & MASK64 };
    this.epoch = to >>> 0;
    this.header = this.makeHeader(this.epoch, this.sum);
    this.traffic.carrierWritten += (entries.length + 4) * 16;
    return {
      before, after: this.header.slice(), entries, nbytes: this.nbytes, delta,
      domain: this.domain, from, to: this.epoch,
    };
  }

  /** Writes `data` at `offset` and advances from -> to. O(len). Returns the sparse patch, or null. */
  commitRange(from: number, to: number, offset: number, data: Uint8Array): SealPatch | null {
    const len = data.length;
    if (this.epoch !== from >>> 0 || !this.rangeOk(offset, len) || !this.headerOk(from)) return null;
    const first = Math.floor(offset / 7);
    const last = Math.floor((offset + len - 1) / 7);
    const particles = this.particles;
    const ckey = this.carrierKey;
    // Authenticate every touched carrier before any write (fail closed, no partial commit).
    let defects = 0;
    for (let i = first; i <= last; i++) defects |= carrierDefectAt(particles, i << 2, 0, i, ckey);
    if (isZero32(defects) !== 1) return null;
    const delta: SealDigest128 = { lo: 0n, hi: 0n };
    const entries: SealPatchEntry[] = [];
    const group = new Uint8Array(7);
    for (let i = first; i <= last; i++) {
      const o = i << 2;
      const beforeLo = extractCarrierLo(particles[o], particles[o + 1], i);
      const beforeHi = extractCarrierHi(particles[o + 1], particles[o + 2], i);
      store7Halves(group, 0, 7, beforeLo, beforeHi);
      const base = 7 * i;
      const lo = offset > base ? offset - base : 0;
      const hi = offset + len < base + 7 ? offset + len - base : 7;
      group.set(data.subarray(base + lo - offset, base + hi - offset), lo);
      const bitsLo = load7Lo(group, 0, 7);
      const bitsHi = load7Hi(group, 0, 7);
      if (bitsLo !== beforeLo || bitsHi !== beforeHi) {
        this.replaceHalves(i, bitsLo, bitsHi, delta, entries);
      }
    }
    this.traffic.carrierRead += (last - first + 1 + 4) * 16;
    this.traffic.logicalWritten += len;
    return this.finishCommit(to, delta, entries);
  }

  /** Whole-buffer commit: re-seals only the carriers that differ. */
  commit(from: number, to: number, data: Uint8Array): SealPatch | null {
    if (data.length !== this.nbytes || this.epoch !== from >>> 0 || !this.headerOk(from)) return null;
    const particles = this.particles;
    const ckey = this.carrierKey;
    const changed: number[] = [];
    let defects = 0;
    for (let i = 0; i < this.count; i++) {
      const o = i << 2;
      const gLen = this.groupLen(i);
      const dLo = load7Lo(data, 7 * i, gLen);
      const dHi = load7Hi(data, 7 * i, gLen);
      if (dLo !== extractCarrierLo(particles[o], particles[o + 1], i)
        || dHi !== extractCarrierHi(particles[o + 1], particles[o + 2], i)) {
        defects |= carrierDefectAt(particles, o, 0, i, ckey);
        changed.push(i);
      }
    }
    if (isZero32(defects) !== 1) return null;
    const delta: SealDigest128 = { lo: 0n, hi: 0n };
    const entries: SealPatchEntry[] = [];
    for (const i of changed) {
      const gLen = this.groupLen(i);
      this.replaceHalves(i, load7Lo(data, 7 * i, gLen), load7Hi(data, 7 * i, gLen), delta, entries);
    }
    this.traffic.carrierRead += (this.count + 4) * 16;
    this.traffic.logicalWritten += this.nbytes;
    return this.finishCommit(to, delta, entries);
  }

  /** Applies the patch at `from` or exactly undoes it at `to`. Fails closed and leaves the vault intact. */
  togglePatch(p: SealPatch): boolean {
    if (p.nbytes !== this.nbytes || p.domain !== this.domain) return false;
    let target: Uint32Array;
    let epoch: number;
    let forward: boolean;
    if (this.epoch === p.from && ctEqualWords(this.header, p.before)) {
      target = p.after; epoch = p.to; forward = true;
    } else if (this.epoch === p.to && ctEqualWords(this.header, p.after)) {
      target = p.before; epoch = p.from; forward = false;
    } else {
      return false;
    }
    if (!this.headerOk(this.epoch)) return false;
    const sign = forward ? 1n : -1n;
    const sum: SealDigest128 = {
      lo: (this.sum.lo + sign * p.delta.lo) & MASK64,
      hi: (this.sum.hi + sign * p.delta.hi) & MASK64,
    };
    const headerOk = ctEqualWords(this.makeHeader(epoch, sum), target);
    // Authenticate the destination before publishing: every patched carrier is valid before and
    // after the XOR, indices ascend strictly, and the entries reproduce the stated digest delta.
    const particles = this.particles;
    const ckey = this.carrierKey;
    const t0l = this.t0l, t0h = this.t0h;
    const t1l = this.t1l, t1h = this.t1h;
    const t2l = this.t2l, t2h = this.t2h;
    const t3l = this.t3l, t3h = this.t3h;
    let lo = 0n;
    let hi = 0n;
    let valid = true;
    const fresh = new Uint32Array(p.entries.length * 4);
    for (let j = 0; j < p.entries.length; j++) {
      const i = p.entries[j].index;
      if (!Number.isInteger(i) || i < 0 || i >= this.count || (j > 0 && i <= p.entries[j - 1].index)) {
        valid = false;
        continue;
      }
      const o = i << 2;
      const old0 = particles[o], old1 = particles[o + 1], old2 = particles[o + 2], old3 = particles[o + 3];
      const x = p.entries[j].x;
      const n0 = (old0 ^ x[0]) >>> 0;
      const n1 = (old1 ^ x[1]) >>> 0;
      const n2 = (old2 ^ x[2]) >>> 0;
      const n3 = (old3 ^ x[3]) >>> 0;
      const def = carrierDefectWords(old0, old1, old2, old3, 0, i, ckey)
        | carrierDefectWords(n0, n1, n2, n3, 0, i, ckey);
      if (isZero32(def) !== 1) valid = false;
      sipTermInto(t0l, t0h, t1l, t1h, t2l, t2h, t3l, t3h, i, old0, old1, old2, old3, SCRATCH_TERM_A);
      sipTermInto(t0l, t0h, t1l, t1h, t2l, t2h, t3l, t3h, i, n0, n1, n2, n3, SCRATCH_TERM_B);
      const aLo = u64FromHalves(SCRATCH_TERM_A[0], SCRATCH_TERM_A[1]);
      const aHi = u64FromHalves(SCRATCH_TERM_A[2], SCRATCH_TERM_A[3]);
      const bLo = u64FromHalves(SCRATCH_TERM_B[0], SCRATCH_TERM_B[1]);
      const bHi = u64FromHalves(SCRATCH_TERM_B[2], SCRATCH_TERM_B[3]);
      lo += bLo - aLo;
      hi += bHi - aHi;
      const fo = j << 2;
      fresh[fo] = n0; fresh[fo + 1] = n1; fresh[fo + 2] = n2; fresh[fo + 3] = n3;
    }
    const deltaOk = (lo & MASK64) === ((sign * p.delta.lo) & MASK64) && (hi & MASK64) === ((sign * p.delta.hi) & MASK64);
    if (!valid || !deltaOk || !headerOk) return false;
    for (let j = 0; j < p.entries.length; j++) {
      const o = p.entries[j].index << 2;
      const fo = j << 2;
      particles[o] = fresh[fo];
      particles[o + 1] = fresh[fo + 1];
      particles[o + 2] = fresh[fo + 2];
      particles[o + 3] = fresh[fo + 3];
    }
    this.sum = sum;
    this.epoch = epoch;
    this.header = target.slice();
    this.traffic.carrierRead += (p.entries.length * 2 + 4) * 16;
    this.traffic.carrierWritten += (p.entries.length + 4) * 16;
    return true;
  }
}
