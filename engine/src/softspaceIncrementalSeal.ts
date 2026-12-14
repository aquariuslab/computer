// softspaceIncrementalSeal.ts — Incremental Seal (TypeScript parity of substrate section 11)
//
// A sealed slab of Pass-H carriers whose macrostate digest is a keyed, position-bound additive sum
//   D = sum_i PRF_k(i, carrier_i)   (two 64-bit lanes, 128 bits)
// Changing carrier i updates D with one subtraction and one addition, so a commit costs what it
// changes, and the update is an exact add/sub pair: undo restores the seal bit for bit. Carriers
// are tagged under a vault key that stays fixed across epochs; the four-carrier header seals
// (D, nbytes, domain, epoch) under a 128-bit key. Byte-exact with `ss_seal_*` in
// native/softspace_universal_substrate.c (shared vectors: tests/fixtures/incremental-seal-vectors.json).

import {
  type Particle16Words,
  ctEqualWords,
  extractParticle56,
  packParticle56,
  validParticle56,
} from './softspaceUniversal.js';

const MASK64 = 0xffffffffffffffffn;
const MASK56 = 0x00ffffffffffffffn;

type Sip = [bigint, bigint, bigint, bigint];

function rol(x: bigint, n: bigint): bigint {
  return ((x << n) | (x >> (64n - n))) & MASK64;
}

function sipStart(k0: bigint, k1: bigint): Sip {
  return [
    k0 ^ 0x736f6d6570736575n,
    k1 ^ 0x646f72616e646f6dn,
    k0 ^ 0x6c7967656e657261n,
    k1 ^ 0x7465646279746573n,
  ];
}

function sipRound(h: Sip): void {
  let [a, b, c, d] = h;
  a = (a + b) & MASK64; b = rol(b, 13n) ^ a; a = rol(a, 32n);
  c = (c + d) & MASK64; d = rol(d, 16n) ^ c;
  a = (a + d) & MASK64; d = rol(d, 21n) ^ a;
  c = (c + b) & MASK64; b = rol(b, 17n) ^ c; c = rol(c, 32n);
  h[0] = a; h[1] = b; h[2] = c; h[3] = d;
}

function sipWord(h: Sip, w: bigint): void {
  h[3] ^= w;
  sipRound(h);
  sipRound(h);
  h[0] ^= w;
}

/** Absorbs the length word for `words` 64-bit words, then runs the four finalization rounds. */
function sipFinish(h: Sip, words: number, mark: bigint): bigint {
  sipWord(h, (BigInt(words * 8) << 56n) & MASK64);
  h[2] ^= mark;
  for (let i = 0; i < 4; i++) sipRound(h);
  return h[0] ^ h[1] ^ h[2] ^ h[3];
}

function prf(k0: bigint, k1: bigint, a: bigint, b: bigint, c: bigint): bigint {
  const h = sipStart(k0, k1);
  sipWord(h, a);
  sipWord(h, b);
  sipWord(h, c);
  return sipFinish(h, 3, 0xffn);
}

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

function load7(buf: Uint8Array, off: number, len: number): bigint {
  let x = 0n;
  for (let i = 0; i < len; i++) x |= BigInt(buf[off + i]) << BigInt(i * 8);
  return x;
}

function store7(buf: Uint8Array, off: number, len: number, val: bigint): void {
  for (let i = 0; i < len; i++) buf[off + i] = Number((val >> BigInt(i * 8)) & 0xffn);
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
  private readonly k: [bigint, bigint, bigint, bigint];
  private readonly carrierKey: number;

  constructor(data: Uint8Array | SealedVaultImage, domain: number, epoch: number, key: Uint8Array) {
    if (key.length !== 16) throw new RangeError('incremental seal key is 16 bytes');
    const image = data instanceof Uint8Array ? null : data;
    const payloadBytes = image ? image.nbytes : (data as Uint8Array).length;
    if (!Number.isInteger(payloadBytes) || payloadBytes <= 0 || payloadBytes > 0xffffffff) throw new RangeError('incremental seal payload size');
    const k0 = load7(key, 0, 7) | (BigInt(key[7]) << 56n);
    const k1 = load7(key, 8, 7) | (BigInt(key[15]) << 56n);
    this.domain = domain >>> 0;
    this.epoch = epoch >>> 0;
    const dom = BigInt(this.domain);
    // Domain-separated subkeys: the digest lanes, the header lanes and the fixed carrier MAC key.
    this.k = [
      prf(k0, k1, 0x4c414e4530n, dom, 0n),
      prf(k0, k1, 0x4c414e4531n, dom, 0n),
      prf(k0, k1, 0x4c414e4532n, dom, 0n),
      prf(k0, k1, 0x4c414e4533n, dom, 0n),
    ];
    this.carrierKey = Number(prf(k0, k1, 0x43415252n, dom, 0n) & 0xffffffffn);
    this.nbytes = payloadBytes;
    this.count = Math.ceil(this.nbytes / 7);
    if (image) {
      // A sealed image from storage: the slab and the header are taken as they are and the digest sum
      // is derived from the carriers. Nothing here vouches for them; restore() runs the full audit.
      if (image.particles.length !== this.count * 4 || image.header.length !== 16) throw new RangeError('incremental seal image geometry');
      this.particles = image.particles.slice();
      let slo = 0n;
      let shi = 0n;
      for (let i = 0; i < this.count; i++) {
        const t = this.term(i, this.get(i));
        slo += t.lo;
        shi += t.hi;
      }
      this.sum = { lo: slo & MASK64, hi: shi & MASK64 };
      this.header = image.header.slice();
      return;
    }
    const plain = data as Uint8Array;
    this.particles = new Uint32Array(this.count * 4);
    let lo = 0n;
    let hi = 0n;
    for (let i = 0; i < this.count; i++) {
      const p = packParticle56(load7(plain, 7 * i, this.groupLen(i)), 0, i, this.carrierKey);
      this.put(i, p);
      const t = this.term(i, p);
      lo += t.lo;
      hi += t.hi;
    }
    this.sum = { lo: lo & MASK64, hi: hi & MASK64 };
    this.header = this.makeHeader(this.epoch, this.sum);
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
    const o = 4 * i;
    return [this.particles[o], this.particles[o + 1], this.particles[o + 2], this.particles[o + 3]];
  }

  private groupLen(i: number): number {
    const left = this.nbytes - 7 * i;
    return left < 7 ? left : 7;
  }

  private get(i: number): Particle16Words {
    const o = 4 * i;
    return [this.particles[o], this.particles[o + 1], this.particles[o + 2], this.particles[o + 3]];
  }

  private put(i: number, p: Particle16Words): void {
    this.particles.set(p, 4 * i);
  }

  /** Keyed, position-bound 128-bit digest term of one carrier (double-width SipHash-2-4 finalization). */
  private term(idx: number, p: Particle16Words): SealDigest128 {
    const h = sipStart(this.k[0], this.k[1]);
    h[1] ^= 0xeen;
    sipWord(h, BigInt(idx));
    sipWord(h, BigInt(p[0] >>> 0) | (BigInt(p[1] >>> 0) << 32n));
    sipWord(h, BigInt(p[2] >>> 0) | (BigInt(p[3] >>> 0) << 32n));
    const lo = sipFinish(h, 3, 0xeen);
    h[1] ^= 0xddn;
    for (let i = 0; i < 4; i++) sipRound(h);
    return { lo, hi: h[0] ^ h[1] ^ h[2] ^ h[3] };
  }

  private makeHeader(epoch: number, sum: SealDigest128): Uint32Array {
    const meta = BigInt(this.domain) | (BigInt(epoch >>> 0) << 32n);
    const a = sipStart(this.k[0] ^ 0x4845414445523031n, this.k[3]);
    const b = sipStart(this.k[2] ^ 0x4845414445523032n, this.k[1]);
    for (const h of [a, b]) {
      sipWord(h, sum.lo);
      sipWord(h, sum.hi);
      sipWord(h, BigInt(this.nbytes));
      sipWord(h, meta);
    }
    const t0 = sipFinish(a, 4, 0xffn);
    const t1 = sipFinish(b, 4, 0xffn);
    const key = (this.carrierKey ^ 0x5345414c) >>> 0;
    const out = new Uint32Array(16);
    out.set(packParticle56(BigInt(this.nbytes) | (BigInt(this.domain & 0xffffff) << 32n), 2, 0, key), 0);
    out.set(packParticle56(BigInt(this.domain >>> 24) | (BigInt(epoch >>> 0) << 8n) | ((t0 & 0xffffn) << 40n), 2, 1, key), 4);
    out.set(packParticle56(((t0 >> 16n) | (t1 << 48n)) & MASK56, 2, 2, key), 8);
    out.set(packParticle56(t1 >> 8n, 2, 3, key), 12);
    return out;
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
    let lo = 0n;
    let hi = 0n;
    let valid = true;
    for (let i = 0; i < this.count; i++) {
      const p = this.get(i);
      // No early exit: every carrier is audited whichever one is altered.
      valid = validParticle56(p, 0, i, this.carrierKey) && valid;
      const t = this.term(i, p);
      lo += t.lo;
      hi += t.hi;
    }
    this.traffic.carrierRead += (this.count + 4) * 16;
    const sumOk = (lo & MASK64) === this.sum.lo && (hi & MASK64) === this.sum.hi;
    return this.headerOk(expectedEpoch) && sumOk && valid;
  }

  /** Full audit followed by payload decode; null unless the whole audit passes. */
  read(expectedEpoch: number): Uint8Array | null {
    if (!this.verify(expectedEpoch)) return null;
    const out = new Uint8Array(this.nbytes);
    for (let i = 0; i < this.count; i++) {
      store7(out, 7 * i, this.groupLen(i), extractParticle56(this.get(i), i));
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
    let valid = true;
    for (let i = first; i <= last; i++) {
      const p = this.get(i);
      valid = validParticle56(p, 0, i, this.carrierKey) && valid;
      store7(group, 0, 7, extractParticle56(p, i));
      const base = 7 * i;
      const from = offset > base ? offset - base : 0;
      const to = offset + len < base + 7 ? offset + len - base : 7;
      out.set(group.subarray(from, to), base + from - offset);
    }
    this.traffic.carrierRead += (last - first + 1 + 4) * 16;
    if (!valid) {
      out.fill(0);
      return null;
    }
    this.traffic.logicalRead += len;
    return out;
  }

  private replace(i: number, bits: bigint, delta: SealDigest128, entries: SealPatchEntry[]): void {
    const old = this.get(i);
    const fresh = packParticle56(bits, 0, i, this.carrierKey);
    const a = this.term(i, old);
    const b = this.term(i, fresh);
    delta.lo = (delta.lo + b.lo - a.lo) & MASK64;
    delta.hi = (delta.hi + b.hi - a.hi) & MASK64;
    entries.push({
      index: i,
      x: [(old[0] ^ fresh[0]) >>> 0, (old[1] ^ fresh[1]) >>> 0, (old[2] ^ fresh[2]) >>> 0, (old[3] ^ fresh[3]) >>> 0],
    });
    this.put(i, fresh);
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
    // Authenticate every touched carrier before any write (fail closed, no partial commit).
    let valid = true;
    for (let i = first; i <= last; i++) valid = validParticle56(this.get(i), 0, i, this.carrierKey) && valid;
    if (!valid) return null;
    const delta: SealDigest128 = { lo: 0n, hi: 0n };
    const entries: SealPatchEntry[] = [];
    const group = new Uint8Array(7);
    for (let i = first; i <= last; i++) {
      const before = extractParticle56(this.get(i), i);
      store7(group, 0, 7, before);
      const base = 7 * i;
      const lo = offset > base ? offset - base : 0;
      const hi = offset + len < base + 7 ? offset + len - base : 7;
      group.set(data.subarray(base + lo - offset, base + hi - offset), lo);
      const bits = load7(group, 0, 7);
      if (bits !== before) this.replace(i, bits, delta, entries);
    }
    this.traffic.carrierRead += (last - first + 1 + 4) * 16;
    this.traffic.logicalWritten += len;
    return this.finishCommit(to, delta, entries);
  }

  /** Whole-buffer commit: re-seals only the carriers that differ. */
  commit(from: number, to: number, data: Uint8Array): SealPatch | null {
    if (data.length !== this.nbytes || this.epoch !== from >>> 0 || !this.headerOk(from)) return null;
    const changed: number[] = [];
    let valid = true;
    for (let i = 0; i < this.count; i++) {
      const p = this.get(i);
      if (load7(data, 7 * i, this.groupLen(i)) !== extractParticle56(p, i)) {
        valid = validParticle56(p, 0, i, this.carrierKey) && valid;
        changed.push(i);
      }
    }
    if (!valid) return null;
    const delta: SealDigest128 = { lo: 0n, hi: 0n };
    const entries: SealPatchEntry[] = [];
    for (const i of changed) this.replace(i, load7(data, 7 * i, this.groupLen(i)), delta, entries);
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
    let lo = 0n;
    let hi = 0n;
    let valid = true;
    const fresh: Particle16Words[] = [];
    for (let j = 0; j < p.entries.length; j++) {
      const i = p.entries[j].index;
      if (!Number.isInteger(i) || i < 0 || i >= this.count || (j > 0 && i <= p.entries[j - 1].index)) {
        valid = false;
        continue;
      }
      const old = this.get(i);
      const x = p.entries[j].x;
      const next: Particle16Words = [(old[0] ^ x[0]) >>> 0, (old[1] ^ x[1]) >>> 0, (old[2] ^ x[2]) >>> 0, (old[3] ^ x[3]) >>> 0];
      valid = validParticle56(old, 0, i, this.carrierKey) && validParticle56(next, 0, i, this.carrierKey) && valid;
      const a = this.term(i, old);
      const b = this.term(i, next);
      lo += b.lo - a.lo;
      hi += b.hi - a.hi;
      fresh.push(next);
    }
    const deltaOk = (lo & MASK64) === ((sign * p.delta.lo) & MASK64) && (hi & MASK64) === ((sign * p.delta.hi) & MASK64);
    if (!valid || !deltaOk || !headerOk) return false;
    for (let j = 0; j < p.entries.length; j++) this.put(p.entries[j].index, fresh[j]);
    this.sum = sum;
    this.epoch = epoch;
    this.header = target.slice();
    this.traffic.carrierRead += (p.entries.length * 2 + 4) * 16;
    this.traffic.carrierWritten += (p.entries.length + 4) * 16;
    return true;
  }
}
