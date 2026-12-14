// softspaceSubstrate.ts — Form-Agnostic Universal Softspace Substrate (TypeScript Parity)
//
// Six universal Softspace engine optimizations with zero narrow form constraints:
//   1. Pass-H exact byte vault (7 payload B / 16 B Particle16) + SipHash-2-4 anti-splice macrostate seal
//   2. Involutory N2 bitwise XOR patches for zero-drift forward/backward macrostate flips
//   3. Nested two-carrier N5 speculative branch mounting (parent -> mounted child -> exact unfold)
//   4. Zero-framebuffer 512-carrier block-ring boundary observation
//   5. Exact pairwise-odd reversible integer field lattice + 10^15 integer-partitioned O(1) probing
//   6. Separable quadratic 8x256 LUT + nested N5 IPR scout frontier + Hermite-secant adaptive basis

const PREFIX = 0x3f000000 >>> 0;
const MANTISSA = 0x007fffff >>> 0;
const MASK64 = 0xffffffffffffffffn;
const MASK56 = 0x00ffffffffffffffn;
const Q22_SCALE = 1 << 22;

function ror32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function rol64(x: bigint, n: bigint): bigint {
  return (((x << n) & MASK64) | (x >> (64n - n))) & MASK64;
}

export function splitmix64(x: bigint): bigint {
  let z = (x + 0x9e3779b97f4a7c15n) & MASK64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  return (z ^ (z >> 31n)) & MASK64;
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

export type Particle16Words = [number, number, number, number];

export function packParticle56(bits: bigint, trit: number, idx: number, key: number): Particle16Words {
  const lo = (Number(bits & 0xffffffffn) ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
  const hi = (Number((bits >> 32n) & 0xffffffn) ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
  const parity = (lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff;
  const a = lo & MANTISSA;
  const b = ((lo >>> 23) | ((hi & 0x3fff) << 9)) >>> 0;
  const c = ((hi >>> 14) | ((trit & 3) << 10) | (parity << 12)) >>> 0;
  return [(PREFIX | a) >>> 0, (PREFIX | b) >>> 0, (PREFIX | c) >>> 0, arxMac32(a, b, c, idx, key)];
}

export function extractParticle56(p: Particle16Words, idx: number): bigint {
  const a = p[0] & MANTISSA;
  const b = p[1] & MANTISSA;
  const c = p[2] & MANTISSA;
  const lo = ((a | (b << 23)) ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
  const hi = (((b >>> 9) | ((c & 1023) << 14)) ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
  return BigInt(lo) | (BigInt(hi) << 32n);
}

/**
 * Branchless carrier defect word: 0 iff the three prefix planes, the trit, the 11-bit parity and
 * the ARX MAC all hold. Every term is evaluated for every carrier (no short-circuit), so the
 * work per carrier is independent of which field an alteration touched.
 */
function particleDefect(p: Particle16Words, trit: number, idx: number, key: number): number {
  const a = p[0] & MANTISSA;
  const b = p[1] & MANTISSA;
  const c = p[2] & MANTISSA;
  const lo = (a | (b << 23)) >>> 0;
  const hi = ((b >>> 9) | ((c & 1023) << 14)) >>> 0;
  return (
    ((p[0] & ~MANTISSA) ^ PREFIX) |
    ((p[1] & ~MANTISSA) ^ PREFIX) |
    ((p[2] & ~MANTISSA) ^ PREFIX) |
    (((c >>> 10) & 3) ^ (trit & 3)) |
    ((c >>> 12) ^ ((lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff)) |
    (p[3] ^ arxMac32(a, b, c, idx, key))
  ) | 0;
}

/** Maps 0 -> 1 and any nonzero 32-bit accumulator -> 0 without a branch. */
function isZero32(acc: number): number {
  return (((acc | -acc) >>> 31) ^ 1) >>> 0;
}

export function validParticle56(p: Particle16Words, trit: number, idx: number, key: number): boolean {
  return isZero32(particleDefect(p, trit, idx, key)) === 1;
}

function xorParticle(a: Particle16Words, b: Particle16Words): Particle16Words {
  return [(a[0] ^ b[0]) >>> 0, (a[1] ^ b[1]) >>> 0, (a[2] ^ b[2]) >>> 0, (a[3] ^ b[3]) >>> 0];
}

/**
 * Constant-time word / byte range comparison (TypeScript mirror of `ss_ct_memeq`).
 * Pass 1 OR-accumulates every difference front to back; pass 2 repeats it complemented and back
 * to front. Neither pass branches on data or exits early, and both verdicts must agree before
 * `true` is returned (redundant glitch check). Running time depends on the length only.
 */
export function ctEqualWords(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  const n = a.length;
  let acc = (n ^ b.length) | 0;
  for (let i = 0; i < n; i++) acc |= a[i] ^ b[i];
  let inv = (~n ^ ~b.length) | 0;
  for (let i = n - 1; i >= 0; i--) inv |= ~a[i] ^ ~b[i];
  const pass1 = isZero32(acc);
  const pass2 = isZero32(inv);
  return (pass1 & pass2 & (pass1 ^ pass2 ^ 1)) === 1;
}

export function ctEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  return ctEqualWords(a, b);
}

/** Overwrites a transient buffer with zeros once its contents are no longer needed. */
export function secureZero(buf: Uint8Array | Uint32Array | number[]): void {
  buf.fill(0);
}

function eqHeader(a: Particle16Words[], b: Particle16Words[]): boolean {
  if (a.length !== 3 || b.length !== 3) return false;
  let acc = 0;
  let inv = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) acc |= a[i][j] ^ b[i][j];
  }
  for (let i = 2; i >= 0; i--) {
    for (let j = 3; j >= 0; j--) inv |= ~a[i][j] ^ ~b[i][j];
  }
  const pass1 = isZero32(acc);
  const pass2 = isZero32(inv);
  return (pass1 & pass2 & (pass1 ^ pass2 ^ 1)) === 1;
}

/**
 * SipHash-2-4 over 64-bit words, held as pairs of 32-bit halves so the carrier loop runs on
 * plain integers (bit-identical to the BigInt formulation and to the C11 vault).
 */
class SipHash24 {
  private al: number;
  private ah: number;
  private bl: number;
  private bh: number;
  private cl: number;
  private ch: number;
  private dl: number;
  private dh: number;
  private bytes = 0;

  constructor(key: number) {
    const k0l = (key ^ 0xa511e9b3) >>> 0;
    const k0h = key >>> 0;
    const k1l = Math.imul(key, 0x9e3779b9) >>> 0;
    const k1h = (key ^ 0x63d83595) >>> 0;
    this.al = (k0l ^ 0x70736575) >>> 0;
    this.ah = (k0h ^ 0x736f6d65) >>> 0;
    this.bl = (k1l ^ 0x6e646f6d) >>> 0;
    this.bh = (k1h ^ 0x646f7261) >>> 0;
    this.cl = (k0l ^ 0x6e657261) >>> 0;
    this.ch = (k0h ^ 0x6c796765) >>> 0;
    this.dl = (k1l ^ 0x79746573) >>> 0;
    this.dh = (k1h ^ 0x74656462) >>> 0;
  }

  private round(): void {
    let al = this.al, ah = this.ah, bl = this.bl, bh = this.bh;
    let cl = this.cl, ch = this.ch, dl = this.dl, dh = this.dh;
    let t: number;
    // a += b
    t = al + bl;
    ah = (ah + bh + (t > 0xffffffff ? 1 : 0)) >>> 0;
    al = t >>> 0;
    // b = rotl(b, 13) ^ a
    t = ((bl << 13) | (bh >>> 19)) >>> 0;
    bh = (((bh << 13) | (bl >>> 19)) ^ ah) >>> 0;
    bl = (t ^ al) >>> 0;
    // a = rotl(a, 32)
    t = al;
    al = ah;
    ah = t;
    // c += d
    t = cl + dl;
    ch = (ch + dh + (t > 0xffffffff ? 1 : 0)) >>> 0;
    cl = t >>> 0;
    // d = rotl(d, 16) ^ c
    t = ((dl << 16) | (dh >>> 16)) >>> 0;
    dh = (((dh << 16) | (dl >>> 16)) ^ ch) >>> 0;
    dl = (t ^ cl) >>> 0;
    // a += d
    t = al + dl;
    ah = (ah + dh + (t > 0xffffffff ? 1 : 0)) >>> 0;
    al = t >>> 0;
    // d = rotl(d, 21) ^ a
    t = ((dl << 21) | (dh >>> 11)) >>> 0;
    dh = (((dh << 21) | (dl >>> 11)) ^ ah) >>> 0;
    dl = (t ^ al) >>> 0;
    // c += b
    t = cl + bl;
    ch = (ch + bh + (t > 0xffffffff ? 1 : 0)) >>> 0;
    cl = t >>> 0;
    // b = rotl(b, 17) ^ c
    t = ((bl << 17) | (bh >>> 15)) >>> 0;
    bh = (((bh << 17) | (bl >>> 15)) ^ ch) >>> 0;
    bl = (t ^ cl) >>> 0;
    // c = rotl(c, 32)
    t = cl;
    cl = ch;
    ch = t;
    this.al = al; this.ah = ah; this.bl = bl; this.bh = bh;
    this.cl = cl; this.ch = ch; this.dl = dl; this.dh = dh;
  }

  /** Absorbs one 64-bit word given as its low and high 32-bit halves. */
  private absorb(lo: number, hi: number): void {
    this.dl = (this.dl ^ lo) >>> 0;
    this.dh = (this.dh ^ hi) >>> 0;
    this.round();
    this.round();
    this.al = (this.al ^ lo) >>> 0;
    this.ah = (this.ah ^ hi) >>> 0;
    this.bytes += 8;
  }

  word(w: bigint): void {
    this.absorb(Number(w & 0xffffffffn), Number((w >> 32n) & 0xffffffffn));
  }

  particle(p: Particle16Words): void {
    this.absorb(p[0] >>> 0, p[1] >>> 0);
    this.absorb(p[2] >>> 0, p[3] >>> 0);
  }

  /**
   * Streams `count` Pass-H carriers (4 little-endian words each, starting at `words[start]`) through
   * the hash in one pass: every carrier is checked (prefix planes, trit 0, 11-bit parity, ARX MAC
   * under page key `k`), absorbed as two 64-bit words, and has its 7 payload bytes written to `out`
   * (the last carrier writes `out.length - 7 * (count - 1)` bytes).
   *
   * The whole pass runs on 32-bit integers held in locals: 64-bit additions carry through
   * `((x & y) | ((x | y) & ~sum)) >>> 31`, rotations are half-word shifts. The loop has a fixed
   * trip count and its only branches test the carrier index, so the work depends on `count` alone.
   * Returns the OR of every carrier defect word (0 iff all carriers hold). The absorbed sequence
   * and the resulting state are bit-identical to calling `particle()` on each carrier in order.
   */
  absorbCarriers(words: Uint32Array, start: number, count: number, k: number, out: Uint8Array): number {
    let al = this.al | 0, ah = this.ah | 0, bl = this.bl | 0, bh = this.bh | 0;
    let cl = this.cl | 0, ch = this.ch | 0, dl = this.dl | 0, dh = this.dh | 0;
    const macKeyA = (k + 0x9e3779b9) | 0;
    const tail = out.length - 7 * (count - 1);
    const fullCarriers = tail === 7 ? count : count - 1;
    let defect = 0;
    let wi = start | 0;
    let oi = 0;
    let idxMulA = 0; // Math.imul(i, 2654435761), carried by addition
    let idxMulB = 0; // Math.imul(i, 2246822519), carried by addition
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < count; i++) {
      const p0 = words[wi] | 0;
      const p1 = words[wi + 1] | 0;
      const p2 = words[wi + 2] | 0;
      const p3 = words[wi + 3] | 0;
      wi = (wi + 4) | 0;

      // Carrier defect (trit 0): prefix planes | trit | parity | ARX MAC, no short-circuit.
      const a = p0 & MANTISSA;
      const b = p1 & MANTISSA;
      const c = p2 & MANTISSA;
      const rawLo = a | (b << 23);
      const rawHi = (b >>> 9) | ((c & 1023) << 14);
      let ma = a ^ macKeyA;
      let mb = b ^ ((idxMulA + 0x85ebca6b) | 0);
      let mc = c ^ ((Math.imul(k ^ i, 2246822519) + 0xc2b2ae35) | 0);
      let x = 0;
      ma = (ma + mb) | 0; x = mc ^ ma; mc = (x >>> 13) | (x << 19);
      mb = (mb + mc) | 0; x = ma ^ mb; ma = (x >>> 7) | (x << 25);
      mc = (mc + ma) | 0; x = mb ^ mc; mb = (x >>> 17) | (x << 15);
      ma = (ma + mb) | 0; x = mc ^ ma; mc = (x >>> 11) | (x << 21);
      defect |=
        ((p0 & ~MANTISSA) ^ PREFIX) |
        ((p1 & ~MANTISSA) ^ PREFIX) |
        ((p2 & ~MANTISSA) ^ PREFIX) |
        ((c >>> 10) & 3) |
        ((c >>> 12) ^ ((rawLo ^ rawHi) & 0x7ff)) |
        (p3 ^ Math.imul(ma ^ mb ^ mc, 0x27d4eb2f));

      // Two 64-bit absorptions: (p0, p1) then (p2, p3); two SipRounds each.
      for (let half = 0; half < 2; half++) {
        const mlo = half === 0 ? p0 : p2;
        const mhi = half === 0 ? p1 : p3;
        dl ^= mlo;
        dh ^= mhi;
        for (let r = 0; r < 2; r++) {
          let t = 0;
          // a += b
          t = (al + bl) | 0;
          ah = (ah + bh + ((((al & bl) | ((al | bl) & ~t)) >>> 31))) | 0;
          al = t;
          // b = rotl(b, 13) ^ a
          t = (bl << 13) | (bh >>> 19);
          bh = ((bh << 13) | (bl >>> 19)) ^ ah;
          bl = t ^ al;
          // a = rotl(a, 32)
          t = al; al = ah; ah = t;
          // c += d
          t = (cl + dl) | 0;
          ch = (ch + dh + ((((cl & dl) | ((cl | dl) & ~t)) >>> 31))) | 0;
          cl = t;
          // d = rotl(d, 16) ^ c
          t = (dl << 16) | (dh >>> 16);
          dh = ((dh << 16) | (dl >>> 16)) ^ ch;
          dl = t ^ cl;
          // a += d
          t = (al + dl) | 0;
          ah = (ah + dh + ((((al & dl) | ((al | dl) & ~t)) >>> 31))) | 0;
          al = t;
          // d = rotl(d, 21) ^ a
          t = (dl << 21) | (dh >>> 11);
          dh = ((dh << 21) | (dl >>> 11)) ^ ah;
          dl = t ^ al;
          // c += b
          t = (cl + bl) | 0;
          ch = (ch + bh + ((((cl & bl) | ((cl | bl) & ~t)) >>> 31))) | 0;
          cl = t;
          // b = rotl(b, 17) ^ c
          t = (bl << 17) | (bh >>> 15);
          bh = ((bh << 17) | (bl >>> 15)) ^ ch;
          bl = t ^ cl;
          // c = rotl(c, 32)
          t = cl; cl = ch; ch = t;
        }
        al ^= mlo;
        ah ^= mhi;
      }

      // Exact 7-byte payload of this carrier (index whitening removed).
      lo = rawLo ^ ((idxMulA + 0x9e3779b9) | 0);
      hi = (rawHi ^ ((idxMulB + 0x85ebca6b) | 0)) & 0xffffff;
      idxMulA = (idxMulA + 0x9e3779b1) | 0;
      idxMulB = (idxMulB + 0x85ebca77) | 0;
      if (i < fullCarriers) {
        out[oi] = lo;
        out[oi + 1] = lo >>> 8;
        out[oi + 2] = lo >>> 16;
        out[oi + 3] = lo >>> 24;
        out[oi + 4] = hi;
        out[oi + 5] = hi >>> 8;
        out[oi + 6] = hi >>> 16;
        oi = (oi + 7) | 0;
      }
    }
    if (fullCarriers !== count) {
      // Final short carrier: `tail` bytes (1 .. 6) of the last 56-bit word, low byte first.
      for (let j = 0; j < tail; j++) {
        out[oi + j] = j < 4 ? lo >>> (8 * j) : hi >>> (8 * (j - 4));
      }
    }
    this.al = al >>> 0; this.ah = ah >>> 0; this.bl = bl >>> 0; this.bh = bh >>> 0;
    this.cl = cl >>> 0; this.ch = ch >>> 0; this.dl = dl >>> 0; this.dh = dh >>> 0;
    this.bytes += 16 * count;
    return defect | 0;
  }

  finish(): bigint {
    // length word: (bytes << 56) mod 2^64
    this.absorb(0, ((this.bytes & 0xff) << 24) >>> 0);
    this.cl = (this.cl ^ 0xff) >>> 0;
    for (let i = 0; i < 4; i++) this.round();
    const lo = (this.al ^ this.bl ^ this.cl ^ this.dl) >>> 0;
    const hi = (this.ah ^ this.bh ^ this.ch ^ this.dh) >>> 0;
    return (BigInt(hi) << 32n) | BigInt(lo);
  }
}

function pageKey(key: number, domain: number, epoch: number): number {
  return arxMac32(domain >>> 0, epoch >>> 0, 0x5641554c, 0, key >>> 0);
}

/**
 * The three trit-2 macrostate header carriers of a Pass-H image: payload length, domain, epoch and
 * the 64-bit SipHash-2-4 tag, sealed under the header page key (one definition for the vault and
 * for the streaming wire reader).
 */
function passHMacrostateHeader(
  nbytes: number,
  domain: number,
  epoch: number,
  key: number,
  tag: bigint
): Particle16Words[] {
  const k = (pageKey(key, domain, epoch) ^ 0x438461c5) >>> 0;
  return [
    packParticle56(BigInt(nbytes >>> 0) | (BigInt(domain & 0xffffff) << 32n), 2, 0, k),
    packParticle56(BigInt(domain >>> 24) | (BigInt(epoch >>> 0) << 8n) | ((tag & 0xffffn) << 40n), 2, 1, k),
    packParticle56((tag >> 16n) | (1n << 48n), 2, 2, k),
  ];
}

/** A Uint32Array view decodes the little-endian wire directly only on a little-endian host. */
const HOST_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 0x04;

function load7(buf: Uint8Array, off: number, len: number): bigint {
  let x = 0n;
  for (let i = 0; i < len; i++) x |= BigInt(buf[off + i]) << BigInt(i * 8);
  return x;
}

function store7(buf: Uint8Array, off: number, len: number, val: bigint): void {
  for (let i = 0; i < len; i++) buf[off + i] = Number((val >> BigInt(i * 8)) & 0xffn);
}

export interface PassHN2Patch {
  before: Particle16Words[];
  after: Particle16Words[];
  delta: Particle16Words[];
  nbytes: number;
  domain: number;
  from: number;
  to: number;
}

/**
 * Largest Pass-H payload any wire decoder accepts. A full identity crystal is bounded by its
 * structural maxima (512 pathways of about 2 KB, 256 sealed modules whose sources are cut at
 * 14,000 characters, 128-entry operator / zipper / twinning lists and 64 critics), which stays
 * below 16 MiB; the ceiling leaves a factor of two above that and holds decoders to bounded work.
 */
export const PASS_H_MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;

/** Carriers read from a wire image. Nothing in a mount is trusted until `read()` authenticates it. */
export interface PassHCarrierMount {
  nbytes: number;
  header: Particle16Words[];
  particles: Particle16Words[];
}

/** 1 & 2. Pass-H Exact Byte Vault + SipHash-2-4 Anti-Splice Seal + Involutory N2 Patches */
export class SoftspacePassHVault {
  readonly nbytes: number;
  readonly count: number;
  readonly domain: number;
  readonly key: number;
  epoch: number;
  header: Particle16Words[];
  particles: Particle16Words[];
  traffic = { logicalRead: 0, logicalWritten: 0, carrierRead: 0, carrierWritten: 0 };

  constructor(data: Uint8Array | PassHCarrierMount, domain: number, epoch: number, key: number) {
    this.domain = domain >>> 0;
    this.epoch = epoch >>> 0;
    this.key = key >>> 0;
    if (data instanceof Uint8Array) {
      this.nbytes = data.length;
      this.count = Math.ceil(this.nbytes / 7);
      this.particles = new Array(this.count);
      this.header = [];
      this.header = this.materialize(this.epoch, data, this.particles, false);
    } else {
      this.nbytes = data.nbytes >>> 0;
      this.count = Math.ceil(this.nbytes / 7);
      if (data.nbytes !== this.nbytes || data.header.length !== 3 || data.particles.length !== this.count) {
        throw new RangeError('Pass-H carrier mount geometry');
      }
      this.header = data.header;
      this.particles = data.particles;
    }
  }

  private makeHeader(epoch: number, tag: bigint): Particle16Words[] {
    return passHMacrostateHeader(this.nbytes, this.domain, epoch, this.key, tag);
  }

  private materialize(epoch: number, data: Uint8Array, out: Particle16Words[], asDelta: boolean): Particle16Words[] {
    const k = pageKey(this.key, this.domain, epoch);
    const h = new SipHash24(this.key);
    h.word(BigInt(this.domain) | (BigInt(epoch >>> 0) << 32n));
    h.word(BigInt(this.nbytes));
    for (let i = 0; i < this.count; i++) {
      const len = Math.min(7, this.nbytes - i * 7);
      const p = packParticle56(load7(data, i * 7, len), 0, i, k);
      h.particle(p);
      out[i] = asDelta ? xorParticle(this.particles[i], p) : p;
    }
    this.traffic.logicalWritten += this.nbytes;
    this.traffic.carrierWritten += (this.count + 3) * 16;
    if (asDelta) this.traffic.carrierRead += this.count * 16;
    return this.makeHeader(epoch, h.finish());
  }

  private authentic(epoch: number, header: Particle16Words[], delta?: Particle16Words[]): boolean {
    const k = pageKey(this.key, this.domain, epoch);
    const h = new SipHash24(this.key);
    h.word(BigInt(this.domain) | (BigInt(epoch >>> 0) << 32n));
    h.word(BigInt(this.nbytes));
    // Every carrier is checked and absorbed. The defect accumulator has no early exit, so the
    // running time depends on the carrier count only, never on where an alteration sits.
    let defect = 0;
    for (let i = 0; i < this.count; i++) {
      const p = delta ? xorParticle(this.particles[i], delta[i]) : this.particles[i];
      defect |= particleDefect(p, 0, i, k);
      h.particle(p);
    }
    const exp = this.makeHeader(epoch, h.finish());
    this.traffic.carrierRead += this.count * 16 * (delta ? 2 : 1) + 48;
    const carriersOk = isZero32(defect);
    const headerOk = eqHeader(header, exp) ? 1 : 0;
    // Redundant decision: the header comparison is repeated with swapped operands and has to
    // agree with the first verdict and with the carrier verdict (glitch check, as in the C11 vault).
    const recheck = carriersOk & (eqHeader(exp, header) ? 1 : 0);
    return (carriersOk & headerOk & recheck) === 1;
  }

  read(expectedEpoch: number): Uint8Array | null {
    if (this.epoch !== (expectedEpoch >>> 0) || !this.authentic(this.epoch, this.header)) return null;
    const out = new Uint8Array(this.nbytes);
    for (let i = 0; i < this.count; i++) {
      const len = Math.min(7, this.nbytes - i * 7);
      store7(out, i * 7, len, extractParticle56(this.particles[i], i));
    }
    this.traffic.logicalRead += this.nbytes;
    this.traffic.carrierRead += this.count * 16;
    return out;
  }

  commit(from: number, to: number, nextData: Uint8Array): boolean {
    if (nextData.length !== this.nbytes || this.epoch !== (from >>> 0) || !this.authentic(this.epoch, this.header)) {
      return false;
    }
    const delta: Particle16Words[] = new Array(this.count);
    const nextHdr = this.materialize(to >>> 0, nextData, delta, true);
    for (let i = 0; i < this.count; i++) {
      this.particles[i] = xorParticle(this.particles[i], delta[i]);
    }
    this.header = nextHdr;
    this.epoch = to >>> 0;
    return true;
  }

  makeN2Patch(from: number, to: number, nextData: Uint8Array): PassHN2Patch | null {
    if (nextData.length !== this.nbytes || this.epoch !== (from >>> 0) || !this.authentic(this.epoch, this.header)) {
      return null;
    }
    const delta: Particle16Words[] = new Array(this.count);
    const after = this.materialize(to >>> 0, nextData, delta, true);
    return {
      before: this.header.map((h) => [...h] as Particle16Words),
      after,
      delta,
      nbytes: this.nbytes,
      domain: this.domain,
      from: from >>> 0,
      to: to >>> 0,
    };
  }

  togglePatch(patch: PassHN2Patch): boolean {
    if (patch.nbytes !== this.nbytes || patch.domain !== this.domain) return false;
    let target: Particle16Words[];
    let targetEpoch: number;
    if (this.epoch === patch.from && eqHeader(this.header, patch.before)) {
      target = patch.after;
      targetEpoch = patch.to;
    } else if (this.epoch === patch.to && eqHeader(this.header, patch.after)) {
      target = patch.before;
      targetEpoch = patch.from;
    } else {
      return false;
    }
    if (!this.authentic(this.epoch, this.header) || !this.authentic(targetEpoch, target, patch.delta)) {
      return false;
    }
    for (let i = 0; i < this.count; i++) {
      this.particles[i] = xorParticle(this.particles[i], patch.delta[i]);
    }
    this.header = target.map((h) => [...h] as Particle16Words);
    this.epoch = targetEpoch;
    return true;
  }
}

/**
 * Reads a Pass-H wire image `[3 * 16 B macrostate header][count * 16 B carriers]` that starts at
 * `offset` and runs to the exact end of `bytes`. Geometry is checked before any carrier is
 * touched (payload length in 1 .. PASS_H_MAX_PAYLOAD_BYTES, carrier count = ceil(nbytes / 7),
 * exact total length: a truncated or oversized image never reaches the authenticator), then every
 * carrier and the SipHash-2-4 macrostate header are verified fail-closed. Returns the exact
 * payload bytes, or null.
 *
 * The carriers are streamed once as 4-byte-aligned `Uint32Array` words (a zero-copy view when the
 * image is aligned on a little-endian host, one aligned little-endian copy otherwise). Each
 * carrier is read once and that single read feeds the defect accumulator, the hash and the payload
 * bytes, so the verdict and the returned bytes always describe the same words. The verdict keeps
 * the vault's redundant decision (header comparison in both operand orders, joined with the
 * carrier verdict); on any defect the scratch payload is zeroed and null is returned.
 */
export function readPassHWire(
  bytes: Uint8Array,
  offset: number,
  nbytes: number,
  domain: number,
  epoch: number,
  key: number
): Uint8Array | null {
  if (!(bytes instanceof Uint8Array)) return null;
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(nbytes)) return null;
  if (nbytes < 1 || nbytes > PASS_H_MAX_PAYLOAD_BYTES) return null;
  const count = Math.ceil(nbytes / 7);
  if (bytes.length !== offset + 48 + count * 16) return null;
  const dom = domain >>> 0;
  const ep = epoch >>> 0;
  const k32 = key >>> 0;

  const wordCount = 12 + count * 4;
  const absOffset = bytes.byteOffset + offset;
  let words: Uint32Array;
  if (HOST_LITTLE_ENDIAN && (absOffset & 3) === 0) {
    words = new Uint32Array(bytes.buffer, absOffset, wordCount);
  } else {
    words = new Uint32Array(wordCount);
    if (HOST_LITTLE_ENDIAN) {
      new Uint8Array(words.buffer).set(bytes.subarray(offset, offset + wordCount * 4));
    } else {
      const dv = new DataView(bytes.buffer, absOffset, wordCount * 4);
      for (let w = 0; w < wordCount; w++) words[w] = dv.getUint32(w * 4, true);
    }
  }
  const header: Particle16Words[] = [
    [words[0], words[1], words[2], words[3]],
    [words[4], words[5], words[6], words[7]],
    [words[8], words[9], words[10], words[11]],
  ];

  const h = new SipHash24(k32);
  h.word(BigInt(dom) | (BigInt(ep) << 32n));
  h.word(BigInt(nbytes));
  const out = new Uint8Array(nbytes);
  // Every carrier is checked, absorbed and unpacked; the defect accumulator has no early exit.
  const defect = h.absorbCarriers(words, 12, count, pageKey(k32, dom, ep), out);
  const exp = passHMacrostateHeader(nbytes, dom, ep, k32, h.finish());
  const carriersOk = isZero32(defect);
  const headerOk = eqHeader(header, exp) ? 1 : 0;
  // Redundant decision: the header comparison is repeated with swapped operands and has to agree
  // with the first verdict and with the carrier verdict (glitch check, as in the C11 vault).
  const recheck = carriersOk & (eqHeader(exp, header) ? 1 : 0);
  if ((carriersOk & headerOk & recheck) !== 1) {
    secureZero(out);
    return null;
  }
  return out;
}

/** 3. Nested Two-Carrier N5 Speculative Branch Mounting */
export interface N5Root {
  p: [Particle16Words, Particle16Words];
  key: number;
}

export interface N5Branch {
  overlay: [Particle16Words, Particle16Words];
  id: number;
  tag: number;
  live: boolean;
}

export function n5RootInit(word: bigint, key: number): N5Root {
  const k = key >>> 0;
  const w = word & MASK64;
  return {
    key: k,
    p: [packParticle56(w & MASK56, 2, 0, k), packParticle56(w >> 56n, 2, 1, k)],
  };
}

export function n5RootRead(root: N5Root): bigint | null {
  if (!validParticle56(root.p[0], 2, 0, root.key) || !validParticle56(root.p[1], 2, 1, root.key)) {
    return null;
  }
  const hi = extractParticle56(root.p[1], 1);
  if (hi > 255n) return null;
  return (extractParticle56(root.p[0], 0) | (hi << 56n)) & MASK64;
}

function n5TrialTag(root: N5Root, id: number, word: bigint): number {
  return arxMac32(
    Number(word & 0xffffffffn),
    Number((word >> 32n) & 0xffffffffn),
    (root.p[0][3] ^ root.p[1][3]) >>> 0,
    id >>> 0,
    root.key
  );
}

export function n5Open(root: N5Root, xorDelta: bigint, id: number): N5Branch | null {
  const base = n5RootRead(root);
  if (base === null) return null;
  const propWord = (base ^ xorDelta) & MASK64;
  const prop = n5RootInit(propWord, root.key);
  return {
    overlay: [xorParticle(prop.p[0], root.p[0]), xorParticle(prop.p[1], root.p[1])],
    id: id >>> 0,
    tag: n5TrialTag(root, id, propWord),
    live: true,
  };
}

export function n5Value(root: N5Root, branch: N5Branch): bigint | null {
  if (!branch.live || n5RootRead(root) === null) return null;
  const view: N5Root = {
    key: root.key,
    p: [xorParticle(root.p[0], branch.overlay[0]), xorParticle(root.p[1], branch.overlay[1])],
  };
  const val = n5RootRead(view);
  if (val === null || branch.tag !== n5TrialTag(root, branch.id, val)) return null;
  return val;
}

export function n5Mount(root: N5Root, parent: N5Branch): N5Root | null {
  const val = n5Value(root, parent);
  if (val === null) return null;
  const childKey = arxMac32(root.key, parent.id, parent.tag, 0x4e355049, 0x54494445);
  return n5RootInit(val, childKey);
}

export function n5Close(root: N5Root, branch: N5Branch): boolean {
  const val = n5Value(root, branch);
  if (val === null) return false;
  const restored0 = xorParticle(xorParticle(root.p[0], branch.overlay[0]), branch.overlay[0]);
  const restored1 = xorParticle(xorParticle(root.p[1], branch.overlay[1]), branch.overlay[1]);
  for (let j = 0; j < 4; j++) {
    if (restored0[j] !== root.p[0][j] || restored1[j] !== root.p[1][j]) return false;
  }
  branch.live = false;
  return true;
}

export function n5Commit(root: N5Root, branch: N5Branch): boolean {
  const winner = n5Value(root, branch);
  if (winner === null || !n5Close(root, branch)) return false;
  const next = n5RootInit(winner, root.key);
  const ov0 = xorParticle(root.p[0], next.p[0]);
  const ov1 = xorParticle(root.p[1], next.p[1]);
  root.p[0] = xorParticle(root.p[0], ov0);
  root.p[1] = xorParticle(root.p[1], ov1);
  return true;
}

/** 4. Zero-Framebuffer 512-Carrier Block-Ring Boundary Observation */
export function observeBoundaryRing(
  buf: Uint8Array,
  epoch: number,
  key: number
): { ok: boolean; logicalBytes: number; carrierBytes: number } {
  const BLOCK = 512;
  const k = (pageKey(key, 0x52474232, epoch) ^ (buf.length >>> 0)) >>> 0;
  let start = 0;
  let carrierBytes = 0;
  while (start < buf.length) {
    const bytes = Math.min(7 * BLOCK, buf.length - start);
    const count = Math.ceil(bytes / 7);
    const first = Math.floor(start / 7);
    for (let j = 0; j < count; j++) {
      const len = Math.min(7, bytes - j * 7);
      const idx = first + j;
      const slab = packParticle56(load7(buf, start + j * 7, len), 1, idx, k);
      if (!validParticle56(slab, 1, idx, k)) {
        return { ok: false, logicalBytes: start, carrierBytes };
      }
      store7(buf, start + j * 7, len, extractParticle56(slab, idx));
    }
    carrierBytes += count * 16;
    start += bytes;
  }
  return { ok: true, logicalBytes: buf.length, carrierBytes };
}

export interface CellSurfaceSample {
  height: number;
  dx: number;
  dz: number;
  speed: number;
  compression: number;
}

/** 5. Exact Pairwise-Odd Reversible Integer Lattice + 10^15 O(1) Entity Addressing */
export class ReversibleIntegerLattice {
  readonly nx: number;
  readonly nz: number;
  readonly cells: number;
  readonly population: bigint;
  readonly seed: bigint;
  epoch = 0;
  field: Int32Array;
  momentum: Int32Array;

  constructor(nx: number, nz: number, population = 1_000_000_000_000_000n, seed = 0x4151554152495553n) {
    this.nx = nx;
    this.nz = nz;
    this.cells = nx * nz;
    this.population = population;
    this.seed = seed & MASK64;
    this.field = new Int32Array(this.cells);
    this.momentum = new Int32Array(this.cells);

    const phase = Number((splitmix64(this.seed) >> 40n) & 0xffffffn) * ((Math.PI * 2) / 16777216);
    const baseQ = Math.round(0.285 * Q22_SCALE);
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const u = (x + 0.5) / nx;
        const v = (z + 0.5) / nz;
        const h =
          0.285 +
          0.045 * Math.cos(Math.PI * 2 * u + phase) * Math.cos(Math.PI * 2 * v) +
          0.018 * Math.sin(Math.PI * 4 * (u - v) - 0.5 * phase);
        this.field[z * nx + x] = Math.round(h * Q22_SCALE);
      }
    }
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const i = z * nx + x;
        const imp = Math.trunc((this.field[i] - baseQ) / 3);
        if (x + 1 < nx) {
          this.momentum[i] = (this.momentum[i] - imp) | 0;
          this.momentum[i + 1] = (this.momentum[i + 1] + imp) | 0;
        }
        if (z + 1 < nz) {
          const impZ = Math.trunc(imp / 5);
          this.momentum[i] = (this.momentum[i] - impZ) | 0;
          this.momentum[i + nx] = (this.momentum[i + nx] + impZ) | 0;
        }
      }
    }
  }

  private static oddFlux(neighbor: number, center: number): number {
    return Math.trunc((neighbor - center) / 4) | 0;
  }

  private kick(forward: boolean): void {
    const nx = this.nx;
    const nz = this.nz;
    const f = this.field;
    for (let z = 0; z < nz; z++) {
      const row = z * nx;
      const north = z > 0 ? row - nx : row;
      const south = z + 1 < nz ? row + nx : row;
      for (let x = 0; x < nx; x++) {
        const i = row + x;
        const c = f[i];
        const delta =
          (ReversibleIntegerLattice.oddFlux(f[row + (x > 0 ? x - 1 : x)], c) +
            ReversibleIntegerLattice.oddFlux(f[row + (x + 1 < nx ? x + 1 : x)], c) +
            ReversibleIntegerLattice.oddFlux(f[north + x], c) +
            ReversibleIntegerLattice.oddFlux(f[south + x], c)) |
          0;
        this.momentum[i] = forward ? (this.momentum[i] + delta) | 0 : (this.momentum[i] - delta) | 0;
      }
    }
  }

  private drift(forward: boolean): void {
    for (let i = 0; i < this.cells; i++) {
      this.field[i] = forward ? (this.field[i] + this.momentum[i]) | 0 : (this.field[i] - this.momentum[i]) | 0;
    }
  }

  step(direction: 1 | -1): void {
    for (let sub = 0; sub < 2; sub++) {
      if (direction > 0) {
        this.kick(true);
        this.drift(true);
      } else {
        this.drift(false);
        this.kick(false);
      }
    }
    this.epoch += direction;
  }

  momentumSum(): bigint {
    let s = 0n;
    for (let i = 0; i < this.cells; i++) s += BigInt(this.momentum[i]);
    return s;
  }

  cellFirstId(cell: number): bigint {
    const cellsBig = BigInt(this.cells);
    const base = this.population / cellsBig;
    const rem = this.population % cellsBig;
    const cBig = BigInt(cell);
    return cBig * base + (cBig < rem ? cBig : rem);
  }

  surface(xRaw: number, zRaw: number): CellSurfaceSample {
    const x = Math.max(0, Math.min(this.nx - 1, xRaw | 0));
    const z = Math.max(0, Math.min(this.nz - 1, zRaw | 0));
    const cellM = 1 / this.nz;
    const west = this.field[z * this.nx + Math.max(0, x - 1)];
    const east = this.field[z * this.nx + Math.min(this.nx - 1, x + 1)];
    const north = this.field[Math.max(0, z - 1) * this.nx + x];
    const south = this.field[Math.min(this.nz - 1, z + 1) * this.nx + x];
    const center = this.field[z * this.nx + x];
    const gscale = 0.5 / (cellM * Q22_SCALE);
    const dx = (east - west) * gscale;
    const dz = (south - north) * gscale;
    const crest = (4 * center - west - east - north - south) / (cellM * cellM * Q22_SCALE);
    const speed = Math.abs(this.momentum[z * this.nx + x]) * (60 / Q22_SCALE);
    const compression = Math.min(1, Math.max(0, crest) * (0.025 + 0.015 * (Math.abs(dx) + Math.abs(dz))) + 0.11 * speed);
    return { height: center / Q22_SCALE, dx, dz, speed, compression };
  }

  probe(id: bigint): { id: string; cell: number; x: number; y: number; z: number } | null {
    if (id < 0n || id >= this.population) return null;
    const cellsBig = BigInt(this.cells);
    const base = this.population / cellsBig;
    const rem = this.population % cellsBig;
    const split = (base + 1n) * rem;
    const cell = Number(id < split ? id / (base + 1n) : rem + (id - split) / base);
    const lo = this.cellFirstId(cell);
    const hi = this.cellFirstId(cell + 1);
    // Exact 64-bit BigInt subtraction BEFORE Number conversion preserves sub-micrometre separation at 10^15
    const level = (Number(id - lo) + 0.5) / Number(hi - lo);
    const bits = splitmix64((id ^ this.seed) & MASK64);
    let u = (Number(bits & 0xffffffn) + 0.5) / 16777216;
    let v = (Number((bits >> 24n) & 0xffffffn) + 0.5) / 16777216;
    const cx = cell % this.nx;
    const cz = Math.floor(cell / this.nx);
    const surf = this.surface(cx, cz);
    const sx = surf.dx / (1 + Math.abs(surf.dx));
    const sz = surf.dz / (1 + Math.abs(surf.dz));
    u -= sx * level * u * (1 - u);
    v -= sz * level * v * (1 - v);
    return {
      id: id.toString(),
      cell,
      x: (cx + u) / this.nx,
      y: surf.height * level,
      z: (cz + v) / this.nz,
    };
  }
}

/** 6. Hermite-Secant Adaptive Reconstruction Basis + Separable-LUT Nested-N5 IPR Scout Search */
export interface HermiteReconBasis {
  dx: number;
  dz: number;
  dxSpan: number;
  dzSpan: number;
  roughness: number;
  roughnessSpan: number;
  context: number; // 0..3 variation regime
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hermiteSlope(h0: number, h1: number, m0: number, m1: number, t: number, spacing: number): number {
  const secant = (h1 - h0) / spacing;
  return 6 * t * (1 - t) * secant + (1 - 4 * t + 3 * t * t) * m0 + (3 * t * t - 2 * t) * m1;
}

export function hermiteReconBasis(
  q: readonly [CellSurfaceSample, CellSurfaceSample, CellSurfaceSample, CellSurfaceSample],
  u: number,
  v: number,
  dxM: number,
  dzM: number
): HermiteReconBasis {
  const sx = lerp(lerp(q[0].dx, q[1].dx, u), lerp(q[2].dx, q[3].dx, u), v);
  const sz = lerp(lerp(q[0].dz, q[1].dz, u), lerp(q[2].dz, q[3].dz, u), v);
  const hx = lerp(
    hermiteSlope(q[0].height, q[1].height, q[0].dx, q[1].dx, u, dxM),
    hermiteSlope(q[2].height, q[3].height, q[2].dx, q[3].dx, u, dxM),
    v
  );
  const hz = lerp(
    hermiteSlope(q[0].height, q[2].height, q[0].dz, q[2].dz, v, dzM),
    hermiteSlope(q[1].height, q[3].height, q[1].dz, q[3].dz, v, dzM),
    u
  );
  let energy = 0;
  for (let i = 0; i < 4; i++) {
    const ex = q[i].dx - sx;
    const ez = q[i].dz - sz;
    energy += 0.25 * (ex * ex + ez * ez);
  }
  const variation = Math.sqrt(energy);
  const context = (variation > 0.025 ? 1 : 0) + (variation > 0.10 ? 1 : 0) + (variation > 0.35 ? 1 : 0);
  return {
    dx: sx,
    dz: sz,
    dxSpan: 1.25 * (hx - sx),
    dzSpan: 1.25 * (hz - sz),
    roughness: 0.05 * variation,
    roughnessSpan: 1.15 * variation,
    context,
  };
}

export const BASELINE_POLICY64 = 0x6400640064006400n; // [0,100, 0,100, 0,100, 0,100]

export function applyPolicy64(
  policyWord: bigint,
  b: HermiteReconBasis
): { dx: number; dz: number; roughness: number } {
  const shift = BigInt(b.context * 16);
  const blend = Number((policyWord >> shift) & 0xffn) / 255;
  const width = Number((policyWord >> (shift + 8n)) & 0xffn) / 255;
  return {
    dx: b.dx + blend * b.dxSpan,
    dz: b.dz + blend * b.dzSpan,
    roughness: b.roughness + width * b.roughnessSpan,
  };
}

export function runIprScoutWaveSearch(
  seed = 0x51a70f10n,
  wave = 32,
  totalScouts = 512
): {
  ok: boolean;
  policyWord: bigint;
  scouts: number;
  nestedUnfolds: number;
  frontierCommits: number;
  baseValLoss: number;
  winnerValLoss: number;
} {
  const SAMPLES = 48;
  interface Obs {
    basis: HermiteReconBasis;
    dx: number;
    dz: number;
    width: number;
  }
  const splits: [Obs[], Obs[]] = [[], []]; // TRAIN, VAL
  for (let sp = 0; sp < 2; sp++) {
    const sc = splitmix64(seed + BigInt(sp) * 0x9e3779b97f4a7c15n);
    const lat = new ReversibleIntegerLattice(32, 16, 1_000_000_000_000_000n, sc);
    for (let e = 0; e < 6 + sp * 4; e++) lat.step(1);
    const cellM = 1 / lat.nz;
    for (let i = 0; i < SAMPLES; i++) {
      const rnd = splitmix64(sc ^ BigInt(i + 0x10000));
      const stride = 2 << Number((rnd >> 40n) % 2n);
      const x0 = 2 + (Number(rnd & 0xffffn) % (lat.nx - stride - 4));
      const z0 = 1 + (Number((rnd >> 16n) & 0xffffn) % (lat.nz - stride - 2));
      const ox = 1 + (Number((rnd >> 32n) & 0xffn) % (stride - 1));
      const oz = 1 + (Number((rnd >> 44n) & 0xffn) % (stride - 1));
      const q: [CellSurfaceSample, CellSurfaceSample, CellSurfaceSample, CellSurfaceSample] = [
        lat.surface(x0, z0),
        lat.surface(x0 + stride, z0),
        lat.surface(x0, z0 + stride),
        lat.surface(x0 + stride, z0 + stride),
      ];
      const center = lat.surface(x0 + ox, z0 + oz);
      let sx = 0, sz = 0, n2 = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ob = lat.surface(x0 + ox + dx, z0 + oz + dz);
          sx += ob.dx;
          sz += ob.dz;
          n2 += ob.dx * ob.dx + ob.dz * ob.dz;
        }
      }
      splits[sp].push({
        basis: hermiteReconBasis(q, ox / stride, oz / stride, stride * cellM, stride * cellM),
        dx: center.dx,
        dz: center.dz,
        width: Math.sqrt(Math.max(0, n2 / 9 - (sx * sx + sz * sz) / 81)),
      });
    }
  }

  // Build exact 8 x 256 separable quadratic LUT over TRAIN
  const coeff = Array.from({ length: 8 }, () => [0, 0, 0]);
  for (const s of splits[0]) {
    const b = s.basis;
    const ch = 2 * b.context;
    const ex = b.dx - s.dx, ez = b.dz - s.dz, er = b.roughness - s.width;
    coeff[ch][0] += ex * ex + ez * ez;
    coeff[ch][1] += ex * b.dxSpan + ez * b.dzSpan;
    coeff[ch][2] += b.dxSpan * b.dxSpan + b.dzSpan * b.dzSpan;
    coeff[ch + 1][0] += er * er;
    coeff[ch + 1][1] += er * b.roughnessSpan;
    coeff[ch + 1][2] += b.roughnessSpan * b.roughnessSpan;
  }
  const lut: Float64Array[] = Array.from({ length: 8 }, (_, ch) => {
    const arr = new Float64Array(256);
    const [A, B, C] = coeff[ch];
    for (let v = 0; v < 256; v++) {
      const t = v / 255;
      arr[v] = Math.max(0, A + t * (2 * B + t * C));
    }
    return arr;
  });

  const lutLoss = (w: bigint): number => {
    let sum = 0;
    let cur = w;
    for (let c = 0; c < 8; c++) {
      sum += lut[c][Number(cur & 0xffn)];
      cur >>= 8n;
    }
    return sum;
  };

  const directLoss = (sp: 0 | 1, w: bigint): number => {
    let sum = 0;
    for (const a of splits[sp]) {
      const r = applyPolicy64(w, a.basis);
      const ex = r.dx - a.dx, ez = r.dz - a.dz, er = r.roughness - a.width;
      sum += ex * ex + ez * ez + er * er;
    }
    return sum / splits[sp].length;
  };

  const root = n5RootInit(BASELINE_POLICY64, Number(splitmix64(seed) & 0xffffffffn));
  let bestScout = BASELINE_POLICY64;
  let bestLutScore = lutLoss(BASELINE_POLICY64);

  // Seal frontier word into an authenticated Pass-H vault between scout waves
  const frontierBuf = new Uint8Array(8);
  store7(frontierBuf, 0, 7, bestScout & MASK56);
  frontierBuf[7] = Number((bestScout >> 56n) & 0xffn);
  const frontierVault = new SoftspacePassHVault(frontierBuf, 0x49505246, 0, root.key);
  let fEpoch = 0;

  for (let first = 0; first < totalScouts; first += wave) {
    if (!frontierVault.read(fEpoch)) return { ok: false, policyWord: BASELINE_POLICY64, scouts: 0, nestedUnfolds: 0, frontierCommits: fEpoch, baseValLoss: 0, winnerValLoss: 0 };
    const n = Math.min(wave, totalScouts - first);
    for (let k = 0; k < n; k++) {
      const id = first + k;
      const cand = splitmix64(seed + BigInt(id));
      const b = n5Open(root, cand ^ BASELINE_POLICY64, id);
      if (!b) continue;
      const val = n5Value(root, b);
      if (val !== null) {
        const sc = lutLoss(val);
        if (sc < bestLutScore) {
          bestLutScore = sc;
          bestScout = val;
        }
      }
      n5Close(root, b);
    }
    store7(frontierBuf, 0, 7, bestScout & MASK56);
    frontierBuf[7] = Number((bestScout >> 56n) & 0xffn);
    if (!frontierVault.commit(fEpoch, fEpoch + 1, frontierBuf)) break;
    fEpoch++;
  }

  // Nested-N5 local coordinate refinement on direct observations
  let best = bestScout;
  let bestTrain = directLoss(0, best);
  let nestedUnfolds = 0;
  let ticket = 0x80000000;
  for (let step = 32; step >= 4; step >>= 1) {
    for (let j = 0; j < 8; j++) {
      const orig = best;
      const pv = Number((orig >> BigInt(8 * j)) & 0xffn);
      for (const sign of [-1, 1]) {
        const v = pv + sign * step;
        if (v < 0 || v > 255) continue;
        const childWord = (orig ^ (BigInt(pv ^ v) << BigInt(8 * j))) & MASK64;
        const pBranch = n5Open(root, orig ^ BASELINE_POLICY64, ticket++);
        if (!pBranch) continue;
        const nested = n5Mount(root, pBranch);
        const cBranch = nested ? n5Open(nested, childWord ^ orig, ticket++) : null;
        const prop = nested && cBranch ? n5Value(nested, cBranch) : null;
        if (prop !== null) {
          const l = directLoss(0, prop);
          if (l < bestTrain) {
            bestTrain = l;
            best = prop;
          }
        }
        if (nested && cBranch) n5Close(nested, cBranch);
        n5Close(root, pBranch);
        nestedUnfolds++;
      }
    }
  }

  const baseValLoss = directLoss(1, BASELINE_POLICY64);
  let winnerValLoss = directLoss(1, best);
  if (bestTrain < directLoss(0, BASELINE_POLICY64) && winnerValLoss < baseValLoss) {
    const winBranch = n5Open(root, best ^ BASELINE_POLICY64, 0xffffffff);
    if (winBranch) n5Commit(root, winBranch);
  } else {
    best = BASELINE_POLICY64;
    winnerValLoss = baseValLoss;
  }

  return {
    ok: n5RootRead(root) === best,
    policyWord: best,
    scouts: totalScouts,
    nestedUnfolds,
    frontierCommits: fEpoch,
    baseValLoss,
    winnerValLoss,
  };
}

// ── 7. 3D Lorenzo Reversible Predictor & Adaptive Sparse/Delta Field Codec ───

export type FieldCodingMode = 0 | 1; // 0 = 3D Lorenzo delta, 1 = LEB128 gap sparse

/** Largest grid a field codec addresses (typed-array length ceiling). */
const MAX_FIELD_CELLS = 2 ** 31 - 1;

/**
 * Checked grid size (mirror of `ss_grid_cells`): positive 32-bit integer dimensions whose
 * product is an exact integer within MAX_FIELD_CELLS. Returns 0 for every other input.
 */
function gridCells(gx: number, gy: number, gz: number): number {
  if (!Number.isInteger(gx) || !Number.isInteger(gy) || !Number.isInteger(gz)) return 0;
  if (gx < 1 || gy < 1 || gz < 1 || gx > 0xffffffff || gy > 0xffffffff || gz > 0xffffffff) return 0;
  const plane = gx * gy;
  if (plane > MAX_FIELD_CELLS) return 0;
  const n = plane * gz;
  return n > MAX_FIELD_CELLS ? 0 : n;
}

function varintLen(v: bigint): number {
  let n = 1;
  let cur = v;
  while (cur >= 0x80n) {
    cur >>= 7n;
    n++;
  }
  return n;
}

function varintPut(out: Uint8Array, pos: number, v: bigint): number {
  let cur = v;
  let p = pos;
  while (cur >= 0x80n) {
    out[p++] = Number((cur & 0x7fn) | 0x80n);
    cur >>= 7n;
  }
  out[p++] = Number(cur & 0x7fn);
  return p;
}

function varintGet(
  buf: Uint8Array,
  pos: number
): { value: bigint; next: number } | null {
  let out = 0n;
  let shift = 0n;
  let p = pos;
  for (let i = 0; i < 7; i++) {
    if (p >= buf.length) return null;
    const b = buf[p++];
    // Fail-closed: reject non-minimal trailing zero byte after a continuation byte
    if (i > 0 && b === 0) return null;
    out |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value: out, next: p };
    shift += 7n;
  }
  return null;
}

export function lorenzo3dEncode(
  field: Uint8Array,
  gx: number,
  gy: number,
  gz: number
): Uint8Array {
  const cells = gridCells(gx, gy, gz);
  if (cells === 0 || !(field instanceof Uint8Array) || field.length !== cells) {
    throw new RangeError('lorenzo3dEncode: field length differs from the grid');
  }
  const sy = gx;
  const sz = gx * gy;
  const out = new Uint8Array(sz * gz);
  for (let k = 0; k < gz; k++) {
    for (let j = 0; j < gy; j++) {
      const row = k * sz + j * sy;
      for (let i = 0; i < gx; i++) {
        const idx = row + i;
        let p = 0;
        if (i > 0) p += field[idx - 1];
        if (j > 0) p += field[idx - sy];
        if (k > 0) p += field[idx - sz];
        if (i > 0 && j > 0) p -= field[idx - 1 - sy];
        if (i > 0 && k > 0) p -= field[idx - 1 - sz];
        if (j > 0 && k > 0) p -= field[idx - sy - sz];
        if (i > 0 && j > 0 && k > 0) p += field[idx - 1 - sy - sz];
        out[idx] = (field[idx] - p) & 0xff;
      }
    }
  }
  return out;
}

export function lorenzo3dDecode(
  residuals: Uint8Array,
  gx: number,
  gy: number,
  gz: number
): Uint8Array {
  const cells = gridCells(gx, gy, gz);
  if (cells === 0 || !(residuals instanceof Uint8Array) || residuals.length !== cells) {
    throw new RangeError('lorenzo3dDecode: residual length differs from the grid');
  }
  const sy = gx;
  const sz = gx * gy;
  const out = residuals.slice();
  for (let k = 0; k < gz; k++) {
    for (let j = 0; j < gy; j++) {
      const row = k * sz + j * sy;
      let acc = 0;
      for (let i = 0; i < gx; i++) {
        acc = (acc + out[row + i]) & 0xff;
        out[row + i] = acc;
      }
    }
  }
  for (let k = 0; k < gz; k++) {
    const plane = k * sz;
    for (let j = 1; j < gy; j++) {
      const cur = plane + j * sy;
      const prev = cur - sy;
      for (let i = 0; i < gx; i++) {
        out[cur + i] = (out[cur + i] + out[prev + i]) & 0xff;
      }
    }
  }
  for (let k = 1; k < gz; k++) {
    const cur = k * sz;
    const prev = cur - sz;
    for (let idx = 0; idx < sz; idx++) {
      out[cur + idx] = (out[cur + idx] + out[prev + idx]) & 0xff;
    }
  }
  return out;
}

export function encodeFieldAdaptive(
  field: Uint8Array,
  gx: number,
  gy: number,
  gz: number
): { coding: FieldCodingMode; bytes: Uint8Array } {
  const n = gridCells(gx, gy, gz);
  if (n === 0 || !(field instanceof Uint8Array) || field.length !== n) {
    throw new RangeError('encodeFieldAdaptive: field length differs from the grid');
  }
  let nonzero = 0;
  let gapBytes = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    if (field[i] !== 0) {
      const gap = nonzero === 0 ? i : i - prev - 1;
      gapBytes += varintLen(BigInt(gap));
      prev = i;
      nonzero++;
    }
  }
  const sparseLen = varintLen(BigInt(nonzero)) + gapBytes + nonzero;
  if (sparseLen < Math.floor(n / 4)) {
    const out = new Uint8Array(sparseLen);
    let pos = varintPut(out, 0, BigInt(nonzero));
    prev = 0;
    let seen = 0;
    for (let i = 0; i < n; i++) {
      if (field[i] !== 0) {
        const gap = seen === 0 ? i : i - prev - 1;
        pos = varintPut(out, pos, BigInt(gap));
        prev = i;
        seen++;
      }
    }
    for (let i = 0; i < n; i++) {
      if (field[i] !== 0) out[pos++] = field[i];
    }
    return { coding: 1, bytes: out };
  }
  return { coding: 0, bytes: lorenzo3dEncode(field, gx, gy, gz) };
}

export function decodeFieldAdaptive(
  bytes: Uint8Array,
  coding: FieldCodingMode,
  gx: number,
  gy: number,
  gz: number
): Uint8Array | null {
  const n = gridCells(gx, gy, gz);
  if (n === 0 || !(bytes instanceof Uint8Array)) return null;
  if (coding === 0) {
    if (bytes.length !== n) return null;
    return lorenzo3dDecode(bytes, gx, gy, gz);
  }
  if (coding !== 1) return null;

  // Pass 1 validates the whole stream before any output exists: count, every gap, exact length
  // and nonzero values. Pass 2 replays the gaps and writes (same order as the C11 decoder).
  const cells = BigInt(n);
  const kRead = varintGet(bytes, 0);
  if (!kRead || kRead.value > cells) return null;
  const k = Number(kRead.value);
  const gapsAt = kRead.next;
  let pos = gapsAt;
  let cur = 0n;
  for (let i = 0; i < k; i++) {
    const gRead = varintGet(bytes, pos);
    if (!gRead || gRead.value >= cells) return null;
    pos = gRead.next;
    const idx = i === 0 ? gRead.value : cur + 1n + gRead.value;
    if (idx >= cells) return null;
    cur = idx;
  }
  if (bytes.length - pos !== k) return null;
  const valuesAt = pos;
  for (let i = 0; i < k; i++) {
    if (bytes[valuesAt + i] === 0) return null;
  }

  const out = new Uint8Array(n);
  pos = gapsAt;
  cur = 0n;
  for (let i = 0; i < k; i++) {
    const gRead = varintGet(bytes, pos);
    if (!gRead) return null;
    pos = gRead.next;
    cur = i === 0 ? gRead.value : cur + 1n + gRead.value;
    out[Number(cur)] = bytes[valuesAt + i];
  }
  return out;
}

// ── 8. 48-Bit Branch-Free Skilling 3D Hilbert Delta-Varint Cloud Codec ───────

function spread3(vIn: number): bigint {
  let v = BigInt(vIn & 0xffff);
  v = (v | (v << 32n)) & 0x001f00000000ffffn;
  v = (v | (v << 16n)) & 0x001f0000ff0000ffn;
  v = (v | (v << 8n)) & 0x100f00f00f00f00fn;
  v = (v | (v << 4n)) & 0x10c30c30c30c30c3n;
  v = (v | (v << 2n)) & 0x1249249249249249n;
  return v;
}

function compact3(vIn: bigint): number {
  let v = vIn & 0x1249249249249249n;
  v = (v | (v >> 2n)) & 0x10c30c30c30c30c3n;
  v = (v | (v >> 4n)) & 0x100f00f00f00f00fn;
  v = (v | (v >> 8n)) & 0x001f0000ff0000ffn;
  v = (v | (v >> 16n)) & 0x001f00000000ffffn;
  v = (v | (v >> 32n)) & 0x000000000000ffffn;
  return Number(v);
}

export function hilbert48Encode(qx: number, qy: number, qz: number): bigint {
  let x0 = qx & 0xffff;
  let x1 = qy & 0xffff;
  let x2 = qz & 0xffff;
  const x = [x0, x1, x2];
  for (let q = 1 << 15; q > 1; q >>>= 1) {
    const p = q - 1;
    for (let i = 0; i < 3; i++) {
      const set = (x[i] & q) !== 0 ? -1 : 0;
      const t = (x[0] ^ x[i]) & p & ~set;
      x[0] = (x[0] ^ (t ^ (p & set))) >>> 0;
      x[i] = (x[i] ^ t) >>> 0;
    }
  }
  x[1] ^= x[0];
  x[2] ^= x[1];
  let t = 0;
  for (let q = 1 << 15; q > 1; q >>>= 1) {
    if ((x[2] & q) !== 0) t ^= q - 1;
  }
  x[0] ^= t;
  x[1] ^= t;
  x[2] ^= t;
  return (spread3(x[0]) << 2n) | (spread3(x[1]) << 1n) | spread3(x[2]);
}

export function hilbert48Decode(key48: bigint): [number, number, number] {
  const x = [compact3(key48 >> 2n), compact3(key48 >> 1n), compact3(key48)];
  const t = x[2] >>> 1;
  x[2] ^= x[1];
  x[1] ^= x[0];
  x[0] ^= t;
  for (let q = 2; q !== 1 << 16; q <<= 1) {
    const p = q - 1;
    for (let i = 2; i >= 0; i--) {
      const set = (x[i] & q) !== 0 ? -1 : 0;
      const sw = (x[0] ^ x[i]) & p & ~set;
      x[0] = (x[0] ^ (sw ^ (p & set))) >>> 0;
      x[i] = (x[i] ^ sw) >>> 0;
    }
  }
  return [x[0] & 0xffff, x[1] & 0xffff, x[2] & 0xffff];
}

function quantizeUnit16(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1) return 65535;
  return Math.min(65535, Math.floor(v * 65535 + 0.5));
}

export function encodePointCloudHilbert(xyzUnit: Float32Array): Uint8Array {
  const count = Math.floor(xyzUnit.length / 3);
  if (count === 0) return new Uint8Array(0);
  const keys: bigint[] = new Array(count);
  for (let i = 0; i < count; i++) {
    keys[i] = hilbert48Encode(
      quantizeUnit16(xyzUnit[i * 3]),
      quantizeUnit16(xyzUnit[i * 3 + 1]),
      quantizeUnit16(xyzUnit[i * 3 + 2])
    );
  }
  keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let totalBytes = 0;
  let prev = 0n;
  for (let i = 0; i < count; i++) {
    const diff = i === 0 ? keys[0] : keys[i] - prev;
    totalBytes += varintLen(diff);
    prev = keys[i];
  }
  const out = new Uint8Array(totalBytes);
  let pos = 0;
  prev = 0n;
  for (let i = 0; i < count; i++) {
    const diff = i === 0 ? keys[0] : keys[i] - prev;
    pos = varintPut(out, pos, diff);
    prev = keys[i];
  }
  return out;
}

export function decodePointCloudHilbert(
  wire: Uint8Array,
  expectedCount: number
): Float32Array | null {
  // Every key occupies at least one wire byte, so a count above the wire length is unsatisfiable;
  // rejecting it here keeps the output allocation proportional to the input.
  if (!(wire instanceof Uint8Array) || !Number.isInteger(expectedCount)) return null;
  if (expectedCount < 0 || expectedCount > wire.length) return null;
  const out = new Float32Array(expectedCount * 3);
  let pos = 0;
  let key = 0n;
  const limit48 = 1n << 48n;
  for (let i = 0; i < expectedCount; i++) {
    const r = varintGet(wire, pos);
    if (!r) return null;
    pos = r.next;
    key = i === 0 ? r.value : key + r.value;
    if (key >= limit48) return null;
    const [qx, qy, qz] = hilbert48Decode(key);
    out[i * 3] = qx / 65535;
    out[i * 3 + 1] = qy / 65535;
    out[i * 3 + 2] = qz / 65535;
  }
  return pos === wire.length ? out : null;
}

// ── 9. Cubic Kernel + Largest-Remainder Apportionment + 99p Quantization ─────

export const ISO_PARTICLE_SHARE = 0.2;

export function cubicKernelWeight(u: number): number {
  const a = Math.abs(u);
  if (a >= 1) return 0;
  const t = 1 - a * a;
  return t * t * t;
}

export function scaleInvariantIsoThreshold(scale: number): number {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return ISO_PARTICLE_SHARE / s / 255;
}

export function apportionAndQuantizeField(
  density: Float64Array,
  targetMass: number
): {
  ok: boolean;
  counts: Uint32Array;
  fieldU8: Uint8Array;
  apportionedMass: number;
  maxCount: number;
  p99Count: number;
  scale: number;
  isoThreshold: number;
  usedP99: boolean;
} {
  const cells = density.length;
  const counts = new Uint32Array(cells);
  const fieldU8 = new Uint8Array(cells);
  if (cells === 0 || targetMass === 0) {
    return {
      ok: true,
      counts,
      fieldU8,
      apportionedMass: 0,
      maxCount: 0,
      p99Count: 0,
      scale: 1,
      isoThreshold: scaleInvariantIsoThreshold(1),
      usedP99: true,
    };
  }
  let sumD = 0;
  for (let i = 0; i < cells; i++) {
    if (!Number.isFinite(density[i]) || density[i] < 0) {
      return { ok: false, counts, fieldU8, apportionedMass: 0, maxCount: 0, p99Count: 0, scale: 1, isoThreshold: 0, usedP99: false };
    }
    sumD += density[i];
  }
  if (sumD <= 0) {
    return { ok: false, counts, fieldU8, apportionedMass: 0, maxCount: 0, p99Count: 0, scale: 1, isoThreshold: 0, usedP99: false };
  }

  const FRAC_BINS = 65536;
  const bins = new Uint32Array(FRAC_BINS);
  const cellBin = new Uint16Array(cells);
  const norm = targetMass / sumD;
  let floorSum = 0;
  for (let i = 0; i < cells; i++) {
    const sc = density[i] * norm;
    const fl = Math.floor(sc);
    counts[i] = fl;
    floorSum += fl;
    const frac = sc - fl;
    if (frac > 0) {
      const b = Math.min(FRAC_BINS - 1, Math.floor(frac * (FRAC_BINS - 1)) + 1);
      bins[b]++;
      cellBin[i] = b;
    }
  }
  const rem = targetMass - floorSum;
  let threshBin = FRAC_BINS;
  let above = 0;
  if (rem > 0) {
    for (let b = FRAC_BINS - 1; b >= 1; b--) {
      if (above + bins[b] >= rem) {
        threshBin = b;
        break;
      }
      above += bins[b];
    }
  }
  let takeAtThresh = Math.max(0, rem - above);
  let apportionedMass = 0;
  let maxCount = 0;
  const occ: number[] = [];
  for (let i = 0; i < cells; i++) {
    const b = cellBin[i];
    if (rem > 0 && (b > threshBin || (b === threshBin && takeAtThresh > 0))) {
      counts[i] += 1;
      if (b === threshBin) takeAtThresh--;
    }
    const c = counts[i];
    apportionedMass += c;
    if (c > maxCount) maxCount = c;
    if (c > 0) occ.push(c);
  }
  occ.sort((a, b) => a - b);
  const p99Count = occ.length > 0 ? occ[Math.min(occ.length - 1, Math.floor((occ.length * 990) / 1000))] : 0;

  let scale = p99Count <= 255 ? 1 : p99Count / 255;
  let usedP99 = true;
  let quantSum = 0;
  for (let i = 0; i < cells; i++) {
    const v = Math.min(255, Math.floor(counts[i] / scale + 0.5));
    fieldU8[i] = v;
    quantSum += v * scale;
  }
  let bound = 0.5 * cells * scale;
  if (Math.abs(quantSum - targetMass) > bound) {
    scale = maxCount <= 255 ? 1 : maxCount / 255;
    usedP99 = false;
    quantSum = 0;
    for (let i = 0; i < cells; i++) {
      const v = Math.min(255, Math.floor(counts[i] / scale + 0.5));
      fieldU8[i] = v;
      quantSum += v * scale;
    }
    bound = 0.5 * cells * scale;
  }

  return {
    ok: apportionedMass === targetMass && Math.abs(quantSum - targetMass) <= bound + 1e-6,
    counts,
    fieldU8,
    apportionedMass,
    maxCount,
    p99Count,
    scale,
    isoThreshold: scaleInvariantIsoThreshold(scale),
    usedP99,
  };
}

// ── 10. Newest-Frame-Wins Stream Hub, Coalescing Control Queue & RateMeter ──

export type StreamMsgKind = 'hello' | 'state' | 'frame' | 'pulse' | 'fatal';

export interface StreamEnvelope<T = unknown> {
  kind: StreamMsgKind;
  payload: T;
  dropFrame?: boolean; // e.g. state transitioning to initialising/reset clears stale retained frame
}

export interface StreamSubscriber<T = unknown> {
  id: number;
  queue: StreamEnvelope<T>[];
  frameIndex: number;
  undroppable: number;
  closed: boolean;
}

/**
 * Newest-frame-wins, never-drop-control pub/sub hub with fixed initial-state retention.
 * Slow readers never stall producers or sibling subscribers and never miss state/pulse messages.
 */
export class SoftspaceStreamHub<T = unknown> {
  private retained: Partial<Record<StreamMsgKind, StreamEnvelope<T>>> = {};
  private subs = new Map<number, StreamSubscriber<T>>();
  private nextId = 1;
  readonly maxUndroppable: number;

  constructor(maxUndroppable = 64) {
    this.maxUndroppable = maxUndroppable;
  }

  subscribe(): StreamSubscriber<T> {
    const sub: StreamSubscriber<T> = {
      id: this.nextId++,
      queue: [],
      frameIndex: -1,
      undroppable: 0,
      closed: false,
    };
    for (const kind of ['hello', 'state', 'frame', 'pulse', 'fatal'] as const) {
      const msg = this.retained[kind];
      if (msg) this.enqueue(sub, msg);
    }
    this.subs.set(sub.id, sub);
    return sub;
  }

  unsubscribe(sub: StreamSubscriber<T>): void {
    sub.closed = true;
    this.subs.delete(sub.id);
  }

  private enqueue(sub: StreamSubscriber<T>, msg: StreamEnvelope<T>): boolean {
    if (msg.kind === 'frame') {
      if (sub.frameIndex >= 0) {
        sub.queue.splice(sub.frameIndex, 1);
      }
      sub.queue.push(msg);
      sub.frameIndex = sub.queue.length - 1;
      return true;
    }
    if (sub.undroppable >= this.maxUndroppable) {
      sub.closed = true;
      sub.queue.length = 0;
      return false;
    }
    sub.queue.push(msg);
    sub.undroppable++;
    return true;
  }

  publish(msg: StreamEnvelope<T>): void {
    if (msg.kind === 'hello') {
      this.retained.hello = msg;
      delete this.retained.fatal;
    } else if (msg.kind === 'state') {
      this.retained.state = msg;
      if (msg.dropFrame) delete this.retained.frame;
    } else if (msg.kind === 'frame') {
      this.retained.frame = msg;
      delete this.retained.fatal;
    } else if (msg.kind === 'pulse') {
      this.retained.pulse = msg;
    } else if (msg.kind === 'fatal') {
      this.retained.fatal = msg;
      delete this.retained.frame;
    }

    for (const sub of Array.from(this.subs.values())) {
      if (!this.enqueue(sub, msg)) {
        this.subs.delete(sub.id);
      }
    }
  }

  take(sub: StreamSubscriber<T>): StreamEnvelope<T>[] {
    const out = sub.queue;
    sub.queue = [];
    sub.frameIndex = -1;
    sub.undroppable = 0;
    return out;
  }
}

/**
 * Serializes controls one-at-a-time and coalesces pending continuous controls of the same key
 * so only the newest pending update crosses the wire; replaced callers settle with its result.
 */
export class CoalescingControlQueue<TReq, TRes = void> {
  private queue: {
    coalesceKey?: string;
    payload: TReq;
    waiters: Array<{ resolve: (r: TRes) => void; reject: (e: unknown) => void }>;
  }[] = [];
  private draining = false;
  private sender: (req: TReq) => Promise<TRes>;

  constructor(sender: (req: TReq) => Promise<TRes>) {
    this.sender = sender;
  }

  send(payload: TReq, coalesceKey?: string): Promise<TRes> {
    return new Promise<TRes>((resolve, reject) => {
      if (coalesceKey) {
        const idx = this.queue.findIndex((e) => e.coalesceKey === coalesceKey);
        if (idx >= 0) {
          this.queue[idx].payload = payload;
          this.queue[idx].waiters.push({ resolve, reject });
          return;
        }
      }
      this.queue.push({ coalesceKey, payload, waiters: [{ resolve, reject }] });
      if (!this.draining) void this.drain();
    });
  }

  private async drain(): Promise<void> {
    this.draining = true;
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      try {
        const res = await this.sender(next.payload);
        for (const w of next.waiters) w.resolve(res);
      } catch (err) {
        for (const w of next.waiters) w.reject(err);
      }
    }
    this.draining = false;
  }
}

/** Zero-allocation monotonic 1-second sliding-window RateMeter. */
export class RateMeter {
  private times: Float64Array;
  private next = 0;
  private filled = 0;

  constructor(capacity = 256) {
    this.times = new Float64Array(capacity);
  }

  mark(nowMs: number): void {
    this.times[this.next] = nowMs;
    this.next = (this.next + 1) % this.times.length;
    if (this.filled < this.times.length) this.filled++;
  }

  rate(nowMs: number): number {
    let count = 0;
    for (let i = 0; i < this.filled; i++) {
      const age = nowMs - this.times[i];
      if (age >= 0 && age < 1000) count++;
    }
    return count;
  }

  reset(): void {
    this.next = 0;
    this.filled = 0;
  }
}

export function runUniversalSubstrateSelfAudit(population = 1_000_000_000_000_000n) {
  const a = new Uint8Array(96);
  const b = new Uint8Array(96);
  for (let i = 0; i < 96; i++) {
    a[i] = (i * 37 + 11) & 0xff;
    b[i] = (i * 73 + 193) & 0xff;
  }
  const v1 = new SoftspacePassHVault(a, 0x504c4154, 0, 0x51a70123);
  const v2 = new SoftspacePassHVault(b, 0x504c4154, 0, 0x51a70123);
  const patch = v1.makeN2Patch(0, 1, b);
  const toggledFwd = patch ? v1.togglePatch(patch) : false;
  const readB = v1.read(1);
  const toggledBack = patch ? v1.togglePatch(patch) : false;
  const readA = v1.read(0);
  const saved = v1.particles[3];
  v1.particles[3] = v2.particles[3];
  const spliceRejected = v1.read(0) === null;
  v1.particles[3] = saved;

  // Nested N5 mount & exact unfold
  const root = n5RootInit(0x0102030405060708n, 0x13579bdf);
  const parent = n5Open(root, 0x00ff00ff00ff00ffn, 11);
  const nested = parent ? n5Mount(root, parent) : null;
  const child = nested ? n5Open(nested, 0x1111000011110000n, 22) : null;
  const childVal = nested && child ? n5Value(nested, child) : null;
  const nestedOk =
    Boolean(parent && nested && child) &&
    childVal === (0x0102030405060708n ^ 0x00ff00ff00ff00ffn ^ 0x1111000011110000n) &&
    n5Close(nested!, child!) &&
    n5Close(root, parent!) &&
    n5RootRead(root) === 0x0102030405060708n;

  // Block-ring observation
  const ringBuf = new Uint8Array(1024);
  for (let i = 0; i < ringBuf.length; i++) ringBuf[i] = (i * 19) & 0xff;
  const ringRes = observeBoundaryRing(ringBuf, 7, 0x99887766);

  // Reversible integer lattice + 10^15 probe + exact 64-epoch rewind
  const lat = new ReversibleIntegerLattice(48, 24, population, 0x4151554152495553n);
  const initField = lat.field.slice();
  const initMom = lat.momentum.slice();
  const mom0 = lat.momentumSum();
  for (let e = 0; e < 64; e++) lat.step(1);
  const mom64 = lat.momentumSum();
  const lastProbe = lat.probe(population - 1n);
  const prevProbe = lat.probe(population - 2n);
  for (let e = 0; e < 64; e++) lat.step(-1);
  let rewindErr = 0;
  for (let i = 0; i < lat.cells; i++) {
    if (lat.field[i] !== initField[i] || lat.momentum[i] !== initMom[i]) rewindErr++;
  }

  // Separable-LUT + Nested-N5 IPR Scout Search
  const ipr = runIprScoutWaveSearch(0x51a70f10n, 32, 256);

  // 3D Lorenzo + Adaptive Sparse/Delta Codec + Fail-Closed negative_control
  const fgx = 8, fgy = 8, fgz = 4;
  const fn = fgx * fgy * fgz;
  const denseF = new Uint8Array(fn);
  for (let k = 0; k < fgz; k++) {
    for (let j = 0; j < fgy; j++) {
      for (let i = 0; i < fgx; i++) {
        denseF[k * 64 + j * 8 + i] = (100 + i * 5 + j * 3 - k * 7) & 0xff;
      }
    }
  }
  const sparseF = new Uint8Array(fn);
  sparseF[3] = 29;
  sparseF[91] = 210;
  sparseF[255] = 255;
  const encDense = encodeFieldAdaptive(denseF, fgx, fgy, fgz);
  const decDense = decodeFieldAdaptive(encDense.bytes, encDense.coding, fgx, fgy, fgz);
  const encSparse = encodeFieldAdaptive(sparseF, fgx, fgy, fgz);
  const decSparse = decodeFieldAdaptive(encSparse.bytes, encSparse.coding, fgx, fgy, fgz);
  const lorenzoOk =
    encDense.coding === 0 &&
    decDense !== null &&
    denseF.every((v, idx) => decDense[idx] === v);
  const sparseOk =
    encSparse.coding === 1 &&
    encSparse.bytes.length < Math.floor(fn / 4) &&
    decSparse !== null &&
    sparseF.every((v, idx) => decSparse[idx] === v);
  const failClosedNcOk =
    decodeFieldAdaptive(new Uint8Array([0x81, 0x00, 0x03, 0x1d]), 1, fgx, fgy, fgz) === null &&
    decodeFieldAdaptive(new Uint8Array([0x01, 0x03, 0x00]), 1, fgx, fgy, fgz) === null;

  // 48-Bit Skilling 3D Hilbert Golden Vectors (exact cross-language parity with C11)
  const goldenHilbert: Array<[number, number, number, bigint]> = [
    [0, 0, 0, 0n],
    [1, 0, 0, 7n],
    [0, 1, 0, 3n],
    [0, 0, 1, 1n],
    [4096, 8192, 1234, 4092343964842n],
    [40959, 8191, 4071, 265463338598473n],
    [65535, 65535, 65535, 201053554793325n],
  ];
  let hilbertGoldenOk = true;
  for (const [qx, qy, qz, exp] of goldenHilbert) {
    const k = hilbert48Encode(qx, qy, qz);
    const [dx, dy, dz] = hilbert48Decode(k);
    if (k !== exp || dx !== qx || dy !== qy || dz !== qz) hilbertGoldenOk = false;
  }
  const cloudIn = new Float32Array(64 * 3);
  for (let i = 0; i < 64; i++) {
    cloudIn[i * 3] = ((i * 37) % 64) / 63;
    cloudIn[i * 3 + 1] = ((i * 73) % 64) / 63;
    cloudIn[i * 3 + 2] = ((i * 19) % 64) / 63;
  }
  const cloudWire = encodePointCloudHilbert(cloudIn);
  const cloudOut = decodePointCloudHilbert(cloudWire, 64);
  const hilbertCloudOk = hilbertGoldenOk && cloudOut !== null && cloudWire.length < cloudIn.byteLength;

  // Cubic Kernel + Exact Largest-Remainder Apportionment + 99p Spike Immunity
  const dens = new Float64Array(512);
  for (let i = 0; i < 512; i++) {
    dens[i] = 2 + 3 * cubicKernelWeight(((i % 16) - 7.5) / 8);
  }
  dens[256] = 390;
  const qRes = apportionAndQuantizeField(dens, 2200);
  const massQuantOk =
    qRes.ok &&
    qRes.apportionedMass === 2200 &&
    qRes.usedP99 &&
    qRes.fieldU8[256] === 255 &&
    qRes.fieldU8[5] > 0;

  // Newest-Frame-Wins Stream Hub & Zero-Alloc RateMeter check
  const hub = new SoftspaceStreamHub<number>(16);
  hub.publish({ kind: 'hello', payload: 1 });
  hub.publish({ kind: 'frame', payload: 10 });
  hub.publish({ kind: 'frame', payload: 20 });
  const sub = hub.subscribe();
  hub.publish({ kind: 'frame', payload: 30 });
  hub.publish({ kind: 'frame', payload: 40 });
  hub.publish({ kind: 'pulse', payload: 99 });
  const drained = hub.take(sub);
  const framesDrained = drained.filter((m) => m.kind === 'frame');
  const streamHubOk =
    framesDrained.length === 1 &&
    framesDrained[0].payload === 40 &&
    drained.some((m) => m.kind === 'hello' && m.payload === 1) &&
    drained.some((m) => m.kind === 'pulse' && m.payload === 99);

  const rm = new RateMeter(64);
  rm.mark(1000);
  rm.mark(1200);
  rm.mark(1500);
  const rateOk = rm.rate(1600) === 3 && rm.rate(2100) === 2;

  return {
    schema: 'aquarius.softspace.universal_substrate.v2',
    ok:
      toggledFwd &&
      toggledBack &&
      readB !== null &&
      readA !== null &&
      spliceRejected &&
      nestedOk &&
      ringRes.ok &&
      mom0 === 0n &&
      mom64 === 0n &&
      rewindErr === 0 &&
      lastProbe !== null &&
      prevProbe !== null &&
      lastProbe.y > prevProbe.y &&
      ipr.ok &&
      ipr.winnerValLoss <= ipr.baseValLoss &&
      lorenzoOk &&
      sparseOk &&
      failClosedNcOk &&
      hilbertCloudOk &&
      massQuantOk &&
      streamHubOk &&
      rateOk,
    passHVault: { toggledFwd, toggledBack, spliceRejected },
    nestedN5: { ok: nestedOk },
    boundaryRing: ringRes,
    quadrillionLattice: {
      population: population.toString(),
      cells: lat.cells,
      momentumSum0: mom0.toString(),
      momentumSum64: mom64.toString(),
      rewindBitMismatches: rewindErr,
      lastEntityProbe: lastProbe,
    },
    iprScoutSearch: {
      ok: ipr.ok,
      policyHex: '0x' + ipr.policyWord.toString(16).padStart(16, '0'),
      scouts: ipr.scouts,
      nestedUnfolds: ipr.nestedUnfolds,
      frontierCommits: ipr.frontierCommits,
      baseValLoss: Number(ipr.baseValLoss.toFixed(6)),
      winnerValLoss: Number(ipr.winnerValLoss.toFixed(6)),
    },
    lorenzoAdaptiveCodec: {
      lorenzoOk,
      sparseOk,
      sparseBytes: encSparse.bytes.length,
      failClosedNcOk,
    },
    hilbert48Cloud: {
      goldenVectors7Ok: hilbertGoldenOk,
      cloud64Ok: hilbertCloudOk,
      wireBytes: cloudWire.length,
    },
    cubicMassQuantize: {
      ok: massQuantOk,
      apportionedMass: qRes.apportionedMass,
      p99Count: qRes.p99Count,
      maxCount: qRes.maxCount,
      scale: Number(qRes.scale.toFixed(4)),
      isoThreshold: Number(qRes.isoThreshold.toFixed(6)),
      usedP99: qRes.usedP99,
    },
    streamHubAndRate: {
      streamHubOk,
      rateOk,
    },
  };
}

// ── 11. L1d/L2 Linear-Memory Crystal Operator Slab Contract (N3a / N6 / N2) ──

export const CRYSTAL_SLAB_ROOFLINE_CONTRACT = {
  entryBytes: 64,
  particleBytes: 16,
  l1dHotTileMaxBytes: 16384,
  nRoofMaxHypotheses: 64,
  h32Modes: 32,
  m15Cells: 15,
  maxPeakRssRatio: 1.05,
} as const;

/** Maps operator verification state to its 0 B N3a status trit embedded in Particle16. */
export function classifyN3aTrit(eligible: boolean, execVerified: boolean): 0 | 1 | 2 {
  if (!eligible) return 0;
  return execVerified ? 2 : 1;
}

/**
 * Canonicalizes a 32-mode H_32 spectrum under Z_2 sign symmetry (N6 quotienting)
 * into a preallocated `Float64Array` with exact `symmetry_l1 == 0.0` (IEEE-754 sign flip only).
 */
export function canonicalizeH32SpectrumN6(spec: ArrayLike<number>, out: Float64Array): 1 | -1 {
  let sign: 1 | -1 = 1;
  const n = Math.min(32, spec.length);
  for (let k = 0; k < n; k++) {
    const v = spec[k];
    if (v > 0) { sign = 1; break; }
    if (v < 0) { sign = -1; break; }
  }
  for (let k = 0; k < 32; k++) {
    const v = k < n ? spec[k] : 0;
    const sv = sign * (Number.isFinite(v) ? v : 0);
    out[k] = sv === 0 ? 0 : sv;
  }
  return sign;
}

/**
 * Measures the exact N6 canonical symmetry quotient residual L1 error between a query spectrum,
 * its conjugate (-q), and canonical orbit representatives (must equal 0.0 bit-for-bit).
 */
export function computeN6SymmetryL1(
  qSpec: ArrayLike<number>,
  spectra: Float64Array,
  orbitReps: Uint16Array,
  eligibleMask: Uint8Array,
  opCount: number,
): number {
  let l1 = 0;
  for (let i = 0; i < opCount; i++) {
    if (!eligibleMask[i]) continue;
    const rep = orbitReps[i];
    const baseI = i * 32;
    const baseR = rep * 32;
    let dDirect = 0;
    let dQuot = 0;
    let dConj = 0;
    for (let k = 0; k < 32; k++) {
      const qk = qSpec[k] || 0;
      dDirect += qk * spectra[baseI + k];
      dQuot += qk * spectra[baseR + k];
      dConj += -qk * spectra[baseI + k];
    }
    l1 += Math.abs(Math.abs(dDirect) - Math.abs(dQuot)) + Math.abs(Math.abs(dDirect) - Math.abs(dConj));
  }
  return l1;
}
