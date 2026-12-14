// Authored by: @greebledmind
/**
 * Highwayman egress for programs that run in softspace.
 *
 * aquarius-ramblings, playbook §4 (Highwayman Minimal-Egress Standard): "No chatty raw logs,
 * intermediate dumps, or unauthenticated JSON may cross the softspace airlock during hot
 * execution (intermediate_egress_bytes == 0, internal_softspace_leak_bytes == 0)". What may
 * cross is a fixed-size authenticated envelope. This module gives the 88-byte minimal HWM1
 * frame, in the layout of `CanonHwm1Min88` (aquarius-ramblings/tools/canon_softspace_audit.c):
 *
 *    0  magic "HWM1"            32  root_lo          64  mac_lo
 *    4  version_flags 0x00020088 40  root_hi          72  mac_hi
 *    8  shard_id                48  payload_digest   80  chain_prev
 *   12  epoch                   56  metric_u64
 *   16  symp_q (signed 64)
 *   24  symp_p (signed 64)
 *
 * The MAC is SipHash-2-4-128 over bytes 0–63 and then chain_prev (72 bytes), as the canon signer
 * computes it. computer's 160-byte HWM1-ORACLE pulse (dwelling/oracle.mjs) uses the same hash.
 *
 * A run writes out exactly: the payload, then one frame. Nothing is written before the commit.
 * How the fields are used here (a choice of this module; the canon fixes the layout, not this):
 *   shard_id        which program and mode wrote the frame
 *   epoch           the number of the run inside one chain of runs
 *   symp_q          the result of the run
 *   symp_p          one count that belongs to it
 *   root            SipHash-2-4-128 of a request, when the sealer binds one
 *   payload_digest  low 64 bits of SipHash-2-4-128 of the payload bytes
 *   metric_u64      the payload length in bytes
 *   chain_prev      mac_lo of the previous frame of the chain, or a value the host chose
 *
 * Two parts:
 *   HIGHWAYMAN_C             C text for code under the word law: the hash, the seal, and the one
 *                            place that writes payload and frame. The run's egress
 *                            (runtime/softspace/libc/softspace_egress.c) is built from it, so
 *                            every program run by aq writes out through it.
 *   sealEgress, openEgress   the host side; openEgress is the only way a result is read
 *
 * The key is 16 bytes. A host that draws a fresh key for each run (newEgressKey) gets a frame
 * that only that run can have written. The key crosses into softspace with the request, so the
 * MAC shows integrity and freshness to the host that made the key; it is not a signature.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const HWM1_MIN_BYTES = 88;
export const HWM1_MIN_VERSION = 0x00020088;

const MASK64 = (1n << 64n) - 1n;
const rotl = (x: bigint, b: bigint): bigint => ((x << b) | (x >> (64n - b))) & MASK64;

/**
 * SipHash-2-4 with 128-bit output: 16 bytes, the low word first, each little-endian.
 *
 * Each 64-bit word is two 32-bit halves in local variables (no BigInt): about 30 times the speed of
 * the BigInt form (measured 2026-12-13: 9 MB/s before), so a frame's payload is verified at the
 * speed the hosts write it. The result is the same function (tests/softspace-highwayman: the
 * published reference outputs).
 */
export function siphash24_128(message: Uint8Array, key: Uint8Array): Uint8Array {
  if (key.length !== 16) throw new RangeError('a Highwayman key is 16 bytes');
  const kv = new DataView(key.buffer, key.byteOffset, 16);
  const k0l = kv.getUint32(0, true), k0h = kv.getUint32(4, true), k1l = kv.getUint32(8, true), k1h = kv.getUint32(12, true);
  let v0l = (0x70736575 ^ k0l) >>> 0, v0h = (0x736f6d65 ^ k0h) >>> 0;
  let v1l = (0x6e646f6d ^ k1l ^ 0xee) >>> 0, v1h = (0x646f7261 ^ k1h) >>> 0;
  let v2l = (0x6e657261 ^ k0l) >>> 0, v2h = (0x6c796765 ^ k0h) >>> 0;
  let v3l = (0x79746573 ^ k1l) >>> 0, v3h = (0x74656462 ^ k1h) >>> 0;
  let t = 0, u = 0;
  const n = message.length;
  const whole = n & ~7;
  // the message as 32-bit words (a copy when it is not 4-byte aligned), then the last block
  const w32 = (message.byteOffset & 3) === 0 ? new Uint32Array(message.buffer, message.byteOffset, whole >>> 2) : new Uint32Array(message.slice(0, whole).buffer);
  let ll = 0, lh = ((n & 0xff) << 24) >>> 0;
  for (let i = whole; i < n; i++) {
    const k = i - whole;
    if (k < 4) ll = (ll | (message[i] << (8 * k))) >>> 0;
    else lh = (lh | (message[i] << (8 * (k - 4)))) >>> 0;
  }
  const blocks = (whole >>> 3) + 1;
  for (let j = 0; j < blocks; j++) {
    const last = j === blocks - 1;
    const ml = last ? ll : w32[2 * j], mh = last ? lh : w32[2 * j + 1];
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
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  v2l = (v2l ^ 0xee) >>> 0;
  for (let half = 0; half < 2; half++) {
    if (half === 1) v1l = (v1l ^ 0xdd) >>> 0;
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
    ov.setUint32(8 * half, (v0l ^ v1l ^ v2l ^ v3l) >>> 0, true);
    ov.setUint32(8 * half + 4, (v0h ^ v1h ^ v2h ^ v3h) >>> 0, true);
  }
  return out;
}

/** The BigInt form of siphash24_128, kept as the reference the 32-bit form is checked against. */
export function siphash24_128Reference(message: Uint8Array, key: Uint8Array): Uint8Array {
  if (key.length !== 16) throw new RangeError('a Highwayman key is 16 bytes');
  const kv = new DataView(key.buffer, key.byteOffset, 16);
  const k0 = kv.getBigUint64(0, true);
  const k1 = kv.getBigUint64(8, true);
  let v0 = 0x736f6d6570736575n ^ k0;
  let v1 = 0x646f72616e646f6dn ^ k1 ^ 0xeen;
  let v2 = 0x6c7967656e657261n ^ k0;
  let v3 = 0x7465646279746573n ^ k1;
  const round = () => {
    v0 = (v0 + v1) & MASK64; v1 = rotl(v1, 13n) ^ v0; v0 = rotl(v0, 32n);
    v2 = (v2 + v3) & MASK64; v3 = rotl(v3, 16n) ^ v2;
    v0 = (v0 + v3) & MASK64; v3 = rotl(v3, 21n) ^ v0;
    v2 = (v2 + v1) & MASK64; v1 = rotl(v1, 17n) ^ v2; v2 = rotl(v2, 32n);
  };
  const block = (m: bigint) => {
    v3 ^= m; round(); round(); v0 ^= m;
  };
  const whole = message.length & ~7;
  const mv = new DataView(message.buffer, message.byteOffset, message.length);
  for (let i = 0; i < whole; i += 8) block(mv.getBigUint64(i, true));
  let last = BigInt(message.length & 0xff) << 56n;
  for (let i = whole; i < message.length; i++) last |= BigInt(message[i]) << BigInt(8 * (i - whole));
  block(last);
  v2 ^= 0xeen;
  for (let i = 0; i < 4; i++) round();
  const lo = v0 ^ v1 ^ v2 ^ v3;
  v1 ^= 0xddn;
  for (let i = 0; i < 4; i++) round();
  const hi = v0 ^ v1 ^ v2 ^ v3;
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setBigUint64(0, lo, true);
  ov.setBigUint64(8, hi, true);
  return out;
}

const lo64 = (digest: Uint8Array): bigint => new DataView(digest.buffer, digest.byteOffset, 16).getBigUint64(0, true);
const hi64 = (digest: Uint8Array): bigint => new DataView(digest.buffer, digest.byteOffset, 16).getBigUint64(8, true);

/** What the two sides of the boundary share for one run. */
export interface EgressContext {
  /** 16 bytes. */
  readonly key: Uint8Array;
  readonly epoch: number;
  readonly chainPrev: bigint;
}

/** A fresh key for one run. */
export const newEgressKey = (): Uint8Array => new Uint8Array(randomBytes(16));

/** The fields of an 88-byte HWM1 frame. */
export interface Hwm1Min88 {
  readonly shard: number;
  readonly epoch: number;
  readonly q: bigint;
  readonly p: bigint;
  readonly rootLo: bigint;
  readonly rootHi: bigint;
  readonly payloadDigest: bigint;
  /** The payload length in bytes. */
  readonly metric: bigint;
  readonly macLo: bigint;
  readonly macHi: bigint;
  readonly chainPrev: bigint;
}

function frameMac(frame: Uint8Array, key: Uint8Array): Uint8Array {
  const covered = new Uint8Array(72);
  covered.set(frame.subarray(0, 64));
  covered.set(frame.subarray(80, 88), 64);
  return siphash24_128(covered, key);
}

/** The host-side seal: payload followed by its frame. A softspace program does the same with HIGHWAYMAN_C. */
export function sealEgress(payload: Uint8Array, s: EgressContext & { shard: number; q: bigint; p: bigint; request?: Uint8Array }): Uint8Array {
  const out = new Uint8Array(payload.length + HWM1_MIN_BYTES);
  out.set(payload);
  const frame = out.subarray(payload.length);
  const v = new DataView(out.buffer, payload.length, HWM1_MIN_BYTES);
  frame.set([0x48, 0x57, 0x4d, 0x31]);
  v.setUint32(4, HWM1_MIN_VERSION, true);
  v.setUint32(8, s.shard >>> 0, true);
  v.setUint32(12, s.epoch >>> 0, true);
  v.setBigInt64(16, s.q, true);
  v.setBigInt64(24, s.p, true);
  frame.set(siphash24_128(s.request ?? new Uint8Array(0), s.key), 32);
  v.setBigUint64(48, lo64(siphash24_128(payload, s.key)), true);
  v.setBigUint64(56, BigInt(payload.length), true);
  v.setBigUint64(80, s.chainPrev & MASK64, true);
  frame.set(frameMac(frame, s.key), 64);
  return out;
}

/** Read the fields of a frame, or null when the bytes are not an 88-byte HWM1 frame. Nothing is verified here. */
export function readHwm1Min88(frame: Uint8Array): Hwm1Min88 | null {
  if (frame.length !== HWM1_MIN_BYTES) return null;
  const v = new DataView(frame.buffer, frame.byteOffset, HWM1_MIN_BYTES);
  if (v.getUint32(0, true) !== 0x314d5748 || v.getUint32(4, true) !== HWM1_MIN_VERSION) return null;
  return {
    shard: v.getUint32(8, true),
    epoch: v.getUint32(12, true),
    q: v.getBigInt64(16, true),
    p: v.getBigInt64(24, true),
    rootLo: v.getBigUint64(32, true),
    rootHi: v.getBigUint64(40, true),
    payloadDigest: v.getBigUint64(48, true),
    metric: v.getBigUint64(56, true),
    macLo: v.getBigUint64(64, true),
    macHi: v.getBigUint64(72, true),
    chainPrev: v.getBigUint64(80, true),
  };
}

/** What crossed the boundary in one run, as the receiving side judges it. */
export interface Egress {
  /** True only when the frame and everything it binds verify. A result is read only then. */
  readonly verified: boolean;
  readonly reason: string;
  readonly frame: Hwm1Min88 | null;
  /** The bound payload; empty unless verified. */
  readonly payload: Uint8Array;
  readonly frameBytes: number;
  readonly payloadBytes: number;
  /** Bytes written out that are neither the frame nor the payload it binds. The standard requires 0. */
  readonly intermediateEgressBytes: number;
}

/**
 * Open the output of a run. `request`, when given, is the bytes the program was asked to judge:
 * the frame's root must be their digest, unless symp_q is negative (a sealer that stopped before
 * it read the whole request).
 */
export function openEgress(output: Uint8Array, expect: EgressContext & { request?: Uint8Array }): Egress {
  const none = new Uint8Array(0);
  const refuse = (reason: string, frame: Hwm1Min88 | null = null, payloadBytes = 0, intermediate = output.length - (frame ? HWM1_MIN_BYTES : 0) - payloadBytes): Egress =>
    ({ verified: false, reason, frame, payload: none, frameBytes: frame ? HWM1_MIN_BYTES : 0, payloadBytes, intermediateEgressBytes: Math.max(0, intermediate) });
  if (output.length < HWM1_MIN_BYTES) return refuse('the output holds no HWM1 frame');
  const frameBytes = output.subarray(output.length - HWM1_MIN_BYTES);
  const frame = readHwm1Min88(frameBytes);
  if (!frame) return refuse('the output does not end in an HWM1 frame');
  const mac = frameMac(frameBytes, expect.key);
  if (lo64(mac) !== frame.macLo || hi64(mac) !== frame.macHi) return refuse('the frame is altered: its MAC does not verify', frame);
  if (frame.epoch !== expect.epoch >>> 0) return refuse('the frame is from another epoch', frame);
  if (frame.chainPrev !== (expect.chainPrev & MASK64)) return refuse('the frame does not continue the chain', frame);
  const body = output.length - HWM1_MIN_BYTES;
  if (frame.metric > BigInt(body)) return refuse('the frame binds more payload than was written', frame);
  const payloadBytes = Number(frame.metric);
  const payload = output.subarray(body - payloadBytes, body);
  const intermediate = body - payloadBytes;
  if (lo64(siphash24_128(payload, expect.key)) !== frame.payloadDigest) return refuse('the payload is altered: its digest does not verify', frame, payloadBytes, intermediate);
  if (intermediate !== 0) return refuse(`${intermediate} intermediate egress byte${intermediate === 1 ? '' : 's'} outside the frame and its payload`, frame, payloadBytes, intermediate);
  if (expect.request && frame.q >= 0n) {
    const root = siphash24_128(expect.request, expect.key);
    if (lo64(root) !== frame.rootLo || hi64(root) !== frame.rootHi) return refuse('the frame is for another request', frame, payloadBytes, 0);
  }
  return { verified: true, reason: 'the frame, its payload and its request verify', frame, payload: payload.slice(), frameBytes: HWM1_MIN_BYTES, payloadBytes, intermediateEgressBytes: 0 };
}

/**
 * C text for code under the word law, after softspace.h: SipHash-2-4-128, the seal of an 88-byte
 * frame, and the one place that writes out. The run's egress is built from it.
 *
 * Shaped for 32-bit words and for a law that records what a step overwrites:
 *   - the four 64-bit state words are locals of one function for the whole message, so they stay
 *     in registers and no step stores them to memory;
 *   - an aligned message is read a word at a time; only a tail shorter than 8 bytes goes by bytes;
 *   - the second four rounds, which give the high half, run only when the caller wants it (the
 *     payload digest uses the low half).
 * The 64-bit words use additions, exclusive-ors and shifts by constants, which RV32 code does inline.
 */
export const HIGHWAYMAN_C = String.raw`
/* ---- Highwayman egress: SipHash-2-4-128 and the 88-byte HWM1 frame ---- */
typedef unsigned long long hwm_u64;
typedef unsigned hwm_u32;
typedef hwm_u32 __attribute__((may_alias)) hwm_word;
#define HWM_ROTL(x, b) (((x) << (b)) | ((x) >> (64 - (b))))
#define HWM_MIN_WORDS 22
#define HWM_ROUND(v0, v1, v2, v3) do { \
  v0 += v1; v1 = HWM_ROTL(v1, 13); v1 ^= v0; v0 = HWM_ROTL(v0, 32); \
  v2 += v3; v3 = HWM_ROTL(v3, 16); v3 ^= v2; \
  v0 += v3; v3 = HWM_ROTL(v3, 21); v3 ^= v0; \
  v2 += v1; v1 = HWM_ROTL(v1, 17); v1 ^= v2; v2 = HWM_ROTL(v2, 32); \
} while (0)
#define HWM_BLOCK(m) do { v3 ^= (m); HWM_ROUND(v0, v1, v2, v3); HWM_ROUND(v0, v1, v2, v3); v0 ^= (m); } while (0)

/* SipHash-2-4-128 of n bytes. The low half goes to *lo; the high half to *hi when hi is not 0. */
static void hwm_sip(hwm_u64 k0, hwm_u64 k1, const unsigned char *in, hwm_u32 n, hwm_u64 *lo, hwm_u64 *hi) {
  hwm_u64 v0 = 0x736f6d6570736575ULL ^ k0;
  hwm_u64 v1 = 0x646f72616e646f6dULL ^ k1 ^ 0xeeULL;
  hwm_u64 v2 = 0x6c7967656e657261ULL ^ k0;
  hwm_u64 v3 = 0x7465646279746573ULL ^ k1;
  hwm_u32 i = 0;
  if (((hwm_u32)(unsigned long)in & 3u) == 0) {
    const hwm_word *w = (const hwm_word *)in;
    for (; i + 8 <= n; i += 8, w += 2) {
      hwm_u64 m = ((hwm_u64)w[1] << 32) | w[0];
      HWM_BLOCK(m);
    }
  } else {
    for (; i + 8 <= n; i += 8) {
      hwm_u32 a = in[i] | ((hwm_u32)in[i + 1] << 8) | ((hwm_u32)in[i + 2] << 16) | ((hwm_u32)in[i + 3] << 24);
      hwm_u32 b = in[i + 4] | ((hwm_u32)in[i + 5] << 8) | ((hwm_u32)in[i + 6] << 16) | ((hwm_u32)in[i + 7] << 24);
      hwm_u64 m = ((hwm_u64)b << 32) | a;
      HWM_BLOCK(m);
    }
  }
  hwm_u32 tl = 0, th = (n & 0xffu) << 24;
  for (hwm_u32 k = 0; i + k < n; k++) {
    if (k < 4) tl |= (hwm_u32)in[i + k] << (8 * k);
    else th |= (hwm_u32)in[i + k] << (8 * (k - 4));
  }
  hwm_u64 last = ((hwm_u64)th << 32) | tl;
  HWM_BLOCK(last);
  v2 ^= 0xeeULL;
  for (int r = 0; r < 4; r++) HWM_ROUND(v0, v1, v2, v3);
  *lo = v0 ^ v1 ^ v2 ^ v3;
  if (hi) {
    v1 ^= 0xddULL;
    for (int r = 0; r < 4; r++) HWM_ROUND(v0, v1, v2, v3);
    *hi = v0 ^ v1 ^ v2 ^ v3;
  }
}
static void hwm_store(hwm_u32 *frame, int at, hwm_u64 v) {
  frame[at] = (hwm_u32)v;
  frame[at + 1] = (hwm_u32)(v >> 32);
}
/* Fill the 22 words of a frame for a payload held in memory. */
static void hwm_seal(hwm_u32 *frame, hwm_u64 k0, hwm_u64 k1, hwm_u32 shard, hwm_u32 epoch, hwm_u64 q, hwm_u64 p,
                     hwm_u64 root_lo, hwm_u64 root_hi, const unsigned char *payload, hwm_u32 payload_bytes, hwm_u64 chain_prev) {
  hwm_u64 lo, hi;
  hwm_u32 covered[18];
  hwm_sip(k0, k1, payload, payload_bytes, &lo, 0);
  frame[0] = 0x314d5748u;          /* "HWM1" */
  frame[1] = 0x00020088u;
  frame[2] = shard;
  frame[3] = epoch;
  hwm_store(frame, 4, q);
  hwm_store(frame, 6, p);
  hwm_store(frame, 8, root_lo);
  hwm_store(frame, 10, root_hi);
  hwm_store(frame, 12, lo);
  hwm_store(frame, 14, payload_bytes);
  hwm_store(frame, 20, chain_prev);
  /* the MAC covers bytes 0-63 and then chain_prev */
  for (int i = 0; i < 16; i++) covered[i] = frame[i];
  covered[16] = frame[20];
  covered[17] = frame[21];
  hwm_sip(k0, k1, (const unsigned char *)covered, 72, &lo, &hi);
  hwm_store(frame, 16, lo);
  hwm_store(frame, 18, hi);
}
/* The one place that writes out: the payload, then its frame. */
static void hwm_write(const unsigned char *payload, hwm_u32 payload_bytes, const hwm_u32 *frame) {
  for (hwm_u32 i = 0; i < payload_bytes; i++) softspace_out(payload[i]);
  for (int i = 0; i < HWM_MIN_WORDS; i++)
    for (int k = 0; k < 4; k++) softspace_out((int)((frame[i] >> (8 * k)) & 0xffu));
}
`;

// ── Canonical Highwayman Quartet & GPU<->CPU softspace Tunnel (C11 Parity) ───
// Byte-exact TypeScript mirror of include/softspace_highwayman_tunnel.h &
// native/softspace_highwayman_tunnel.c using split-u32 siphash24_128.

export const DAAT20_BYTES = 20;
export const HWM1_SL2_BYTES = 88;
export const HWM1_ORACLE160_BYTES = 160;
export const SSZ2_728_BYTES = 728;
export const SL2_PRIME = 65521;

export const MAGIC_DAAT20 = 0xda02;
export const MAGIC_HWM1 = 0x314d5748; // "HWM1" LE
export const MAGIC_HWMO = 0x4f4d5748; // "HWMO" LE
export const MAGIC_SSZ2 = 0x325a5353; // "SSZ2" LE
export const MAGIC_TUNNEL_N2 = 0x324e5453; // "STN2" LE
export const MAGIC_TUNNEL_N4 = 0x344e5453; // "STN4" LE

export const TUNNEL_N4_FLAG_FROZEN_OUTER = 0x0001;
export const TUNNEL_N4_FLAG_FINALIST_PROMOTED = 0x0002;

function sha256Bytes(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(data).digest());
}

function ctEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** IMP-3 64-bit ARX mixer matching C11 ss_hwm_arx_mix64. */
export function arxMix64(x: bigint, k: bigint): bigint {
  let v = (x ^ k) & MASK64;
  v = (v * 0xbf58476d1ce4e5b9n) & MASK64;
  v = (v ^ (v >> 30n)) & MASK64;
  v = (v * 0x94d049bb133111ebn) & MASK64;
  v = (v ^ (v >> 31n)) & MASK64;
  return v;
}

/** IMP-3 keyed ARX MAC32 matching C11 ss_hwm_arx_mac32. */
export function arxMac32(k0: bigint, k1: bigint, pay56: bigint, tag8: number): number {
  const in0 = (pay56 & 0x00ffffffffffffffn) ^ (BigInt(tag8 & 0xff) << 56n);
  let x = arxMix64(in0, k0 & MASK64);
  x = arxMix64(x ^ rotl(k1 & MASK64, 17n), (k1 & MASK64) ^ 0x9e3779b97f4a7c15n);
  return Number((x ^ (x >> 32n)) & 0xffffffffn) >>> 0;
}

/** 16-shard parallel Merkle-SHA256 matching C11 ss_hwm_merkle16_sha256. */
export function merkle16Sha256(payload: Uint8Array): Uint8Array {
  const len = payload.length;
  const chunk = Math.ceil(len / 16);
  const lv: Uint8Array[] = new Array(16);
  for (let i = 0; i < 16; i++) {
    const off = i * chunk;
    const take = off < len ? Math.min(chunk, len - off) : 0;
    lv[i] = sha256Bytes(take > 0 ? payload.subarray(off, off + take) : new Uint8Array(0));
  }
  const pair = new Uint8Array(64);
  for (let n = 16; n > 1; n >>= 1) {
    for (let i = 0; i < (n >> 1); i++) {
      pair.set(lv[2 * i], 0);
      pair.set(lv[2 * i + 1], 32);
      lv[i] = sha256Bytes(pair);
    }
  }
  return lv[0];
}

/** TESLA delayed key disclosure chain step: SHA-256("DKCH" || key32). */
export function dkChainAdvance32(key32: Uint8Array): Uint8Array {
  if (key32.length !== 32) throw new RangeError('dkChainAdvance32 requires a 32-byte key');
  const dom = new Uint8Array(36);
  dom[0] = 0x44; dom[1] = 0x4b; dom[2] = 0x43; dom[3] = 0x48; // "DKCH"
  dom.set(key32, 4);
  return sha256Bytes(dom);
}

// ── Frame 1: 20 B SsDaatSep20 ────────────────────────────────────────────────

export interface SsDaatSep20Fields {
  readonly tag: number;
  readonly arity: number;
  readonly refId: number;
  readonly epoch: number;
  readonly relCode: number;
  readonly mac32?: number;
}

export function sealDaat20(fields: SsDaatSep20Fields, k0: bigint, k1: bigint): Uint8Array {
  const buf = new Uint8Array(DAAT20_BYTES);
  const v = new DataView(buf.buffer);
  v.setUint16(0, MAGIC_DAAT20, true);
  v.setUint8(2, fields.tag & 0xff);
  v.setUint8(3, fields.arity & 0xff);
  v.setUint32(4, fields.refId >>> 0, true);
  v.setUint32(8, fields.epoch >>> 0, true);
  v.setUint32(12, fields.relCode >>> 0, true);
  const w0 = v.getBigUint64(0, true);
  const w1 = v.getBigUint64(8, true);
  const mix = arxMix64(w0 ^ (k0 & MASK64), w1 ^ (k1 & MASK64));
  const mac32 = Number((mix ^ (mix >> 32n)) & 0xffffffffn) >>> 0;
  v.setUint32(16, mac32, true);
  return buf;
}

export function readDaat20(buf: Uint8Array): (SsDaatSep20Fields & { readonly magic: number; readonly mac32: number }) | null {
  if (buf.length !== DAAT20_BYTES) return null;
  const v = new DataView(buf.buffer, buf.byteOffset, DAAT20_BYTES);
  const magic = v.getUint16(0, true);
  if (magic !== MAGIC_DAAT20) return null;
  return {
    magic,
    tag: v.getUint8(2),
    arity: v.getUint8(3),
    refId: v.getUint32(4, true),
    epoch: v.getUint32(8, true),
    relCode: v.getUint32(12, true),
    mac32: v.getUint32(16, true),
  };
}

export function verifyDaat20(buf: Uint8Array, k0: bigint, k1: bigint): boolean {
  const f = readDaat20(buf);
  if (!f) return false;
  const expected = sealDaat20(f, k0, k1);
  return ctEqual(expected.subarray(16, 20), buf.subarray(16, 20));
}

export function packScalarReductionDaat20(
  arr: Uint32Array,
  shardId: number,
  epoch: number,
  k0: bigint,
  k1: bigint,
): { readonly frame: Uint8Array; readonly sum: number; readonly rawD2hBytesSaved: number } {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum = (sum + arr[i]) >>> 0;
  const frame = sealDaat20({ tag: 0x52, arity: 1, refId: shardId >>> 0, epoch: epoch >>> 0, relCode: sum }, k0, k1);
  const rawBytes = arr.length * 4;
  return { frame, sum, rawD2hBytesSaved: Math.max(0, rawBytes - DAAT20_BYTES) };
}

export function verifyScalarReductionDaat20(buf: Uint8Array, k0: bigint, k1: bigint): { readonly ok: boolean; readonly sum: number } {
  const f = readDaat20(buf);
  if (!f || f.tag !== 0x52 || !verifyDaat20(buf, k0, k1)) return { ok: false, sum: 0 };
  return { ok: true, sum: f.relCode };
}

// ── Frame 2: 88 B SsHwm1Sl2_88 (SL(2, Z/65521Z), t < 0 reverse check) ───────

export interface SsHwm1Sl2Fields {
  readonly signedEpoch: number;
  readonly sl2Q: number;
  readonly sl2P: number;
  readonly sl2A: number;
  readonly sl2B: number;
  readonly sl2C: number;
  readonly sl2D: number;
  readonly mac32: number;
  readonly policyU64: bigint;
  readonly waveId: bigint;
  readonly stateRoot: Uint8Array;
  readonly siphash128: Uint8Array;
}

function sl2DetModP(a: number, b: number, c: number, d: number): number {
  const ad = (a * d) % SL2_PRIME;
  const bc = (b * c) % SL2_PRIME;
  return (ad + SL2_PRIME - bc) % SL2_PRIME;
}

function signHwm1Sl2Buffer(buf: Uint8Array, sipKey: Uint8Array, k0: bigint, k1: bigint): Uint8Array {
  const v = new DataView(buf.buffer, buf.byteOffset, HWM1_SL2_BYTES);
  v.setUint32(0, MAGIC_HWM1, true);
  const signedEpoch = v.getInt32(4, true);
  const q = v.getUint16(8, true);
  const p = v.getUint16(10, true);
  const policyU64 = v.getBigUint64(24, true);
  const pay = (policyU64 ^ (BigInt(q) << 16n) ^ BigInt(p)) & 0x00ffffffffffffffn;
  const mac32 = arxMac32(k0, k1, pay, signedEpoch & 0xff);
  v.setUint32(20, mac32, true);
  const sip = siphash24_128(buf.subarray(0, 72), sipKey);
  buf.set(sip, 72);
  return buf;
}

export function initHwm1Sl2(
  opts: {
    signedEpoch: number;
    sl2Q: number;
    sl2P: number;
    sl2A: number;
    sl2B: number;
    sl2C: number;
    sl2D: number;
    policyU64: bigint;
    waveId: bigint;
    stateRoot?: Uint8Array;
  },
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): Uint8Array {
  const a = ((opts.sl2A % SL2_PRIME) + SL2_PRIME) % SL2_PRIME;
  const b = ((opts.sl2B % SL2_PRIME) + SL2_PRIME) % SL2_PRIME;
  const c = ((opts.sl2C % SL2_PRIME) + SL2_PRIME) % SL2_PRIME;
  const d = ((opts.sl2D % SL2_PRIME) + SL2_PRIME) % SL2_PRIME;
  if (sl2DetModP(a, b, c, d) !== 1) throw new RangeError('SL(2, Z/65521Z) requires ad - bc == 1 mod 65521');
  const buf = new Uint8Array(HWM1_SL2_BYTES);
  const v = new DataView(buf.buffer);
  v.setUint32(0, MAGIC_HWM1, true);
  v.setInt32(4, opts.signedEpoch | 0, true);
  v.setUint16(8, ((opts.sl2Q % SL2_PRIME) + SL2_PRIME) % SL2_PRIME, true);
  v.setUint16(10, ((opts.sl2P % SL2_PRIME) + SL2_PRIME) % SL2_PRIME, true);
  v.setUint16(12, a, true);
  v.setUint16(14, b, true);
  v.setUint16(16, c, true);
  v.setUint16(18, d, true);
  v.setBigUint64(24, opts.policyU64 & MASK64, true);
  v.setBigUint64(32, opts.waveId & MASK64, true);
  if (opts.stateRoot) {
    if (opts.stateRoot.length !== 32) throw new RangeError('stateRoot must be 32 bytes');
    buf.set(opts.stateRoot, 40);
  }
  return signHwm1Sl2Buffer(buf, sipKey, k0, k1);
}

export function stepHwm1Sl2(
  frame: Uint8Array,
  forward: boolean,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
  nextStateRoot?: Uint8Array,
): Uint8Array {
  if (frame.length !== HWM1_SL2_BYTES) throw new RangeError('SsHwm1Sl2_88 must be 88 bytes');
  const out = frame.slice();
  const v = new DataView(out.buffer);
  const q = v.getUint16(8, true) % SL2_PRIME;
  const p = v.getUint16(10, true) % SL2_PRIME;
  const a = v.getUint16(12, true) % SL2_PRIME;
  const b = v.getUint16(14, true) % SL2_PRIME;
  const c = v.getUint16(16, true) % SL2_PRIME;
  const d = v.getUint16(18, true) % SL2_PRIME;
  const epoch = v.getInt32(4, true);
  if (forward) {
    v.setUint16(8, (a * q + b * p) % SL2_PRIME, true);
    v.setUint16(10, (c * q + d * p) % SL2_PRIME, true);
    v.setInt32(4, (epoch + 1) | 0, true);
  } else {
    v.setUint16(8, (d * q + (SL2_PRIME - b) * p) % SL2_PRIME, true);
    v.setUint16(10, ((SL2_PRIME - c) * q + a * p) % SL2_PRIME, true);
    v.setInt32(4, (epoch - 1) | 0, true);
  }
  if (nextStateRoot) {
    if (nextStateRoot.length !== 32) throw new RangeError('stateRoot must be 32 bytes');
    out.set(nextStateRoot, 40);
  }
  return signHwm1Sl2Buffer(out, sipKey, k0, k1);
}

export function readHwm1Sl2(frame: Uint8Array): SsHwm1Sl2Fields | null {
  if (frame.length !== HWM1_SL2_BYTES) return null;
  const v = new DataView(frame.buffer, frame.byteOffset, HWM1_SL2_BYTES);
  if (v.getUint32(0, true) !== MAGIC_HWM1) return null;
  return {
    signedEpoch: v.getInt32(4, true),
    sl2Q: v.getUint16(8, true),
    sl2P: v.getUint16(10, true),
    sl2A: v.getUint16(12, true),
    sl2B: v.getUint16(14, true),
    sl2C: v.getUint16(16, true),
    sl2D: v.getUint16(18, true),
    mac32: v.getUint32(20, true),
    policyU64: v.getBigUint64(24, true),
    waveId: v.getBigUint64(32, true),
    stateRoot: frame.slice(40, 72),
    siphash128: frame.slice(72, 88),
  };
}

export function verifyHwm1Sl2(frame: Uint8Array, sipKey: Uint8Array, k0: bigint, k1: bigint): boolean {
  const f = readHwm1Sl2(frame);
  if (!f) return false;
  if (f.sl2Q >= SL2_PRIME || f.sl2P >= SL2_PRIME ||
      f.sl2A >= SL2_PRIME || f.sl2B >= SL2_PRIME ||
      f.sl2C >= SL2_PRIME || f.sl2D >= SL2_PRIME) return false;
  if (sl2DetModP(f.sl2A, f.sl2B, f.sl2C, f.sl2D) !== 1) return false;
  const pay = (f.policyU64 ^ (BigInt(f.sl2Q) << 16n) ^ BigInt(f.sl2P)) & 0x00ffffffffffffffn;
  const expMac = arxMac32(k0, k1, pay, f.signedEpoch & 0xff);
  if (expMac !== f.mac32) return false;
  const expSip = siphash24_128(frame.subarray(0, 72), sipKey);
  return ctEqual(expSip, frame.subarray(72, 88));
}

// ── Frame 3: 160 B SsHwm1Oracle160 ───────────────────────────────────────────

export interface SsHwm1Oracle160Fields {
  readonly flags: number;
  readonly epoch: bigint;
  readonly dkChain: Uint8Array;
  readonly prevHash: Uint8Array;
  readonly worldRoot: Uint8Array;
  readonly payloadMerkle16: Uint8Array;
  readonly siphash128: Uint8Array;
}

export function sealHwm1Oracle160(
  opts: { flags: number; epoch: bigint; dkChain: Uint8Array; prevHash: Uint8Array; worldRoot: Uint8Array },
  payload: Uint8Array,
  sipKey: Uint8Array,
): Uint8Array {
  if (opts.dkChain.length !== 32 || opts.prevHash.length !== 32 || opts.worldRoot.length !== 32) {
    throw new RangeError('dkChain, prevHash, and worldRoot must each be 32 bytes');
  }
  const buf = new Uint8Array(HWM1_ORACLE160_BYTES);
  const v = new DataView(buf.buffer);
  v.setUint32(0, MAGIC_HWMO, true);
  v.setUint32(4, opts.flags >>> 0, true);
  v.setBigUint64(8, opts.epoch & MASK64, true);
  buf.set(opts.dkChain, 16);
  buf.set(opts.prevHash, 48);
  buf.set(opts.worldRoot, 80);
  buf.set(merkle16Sha256(payload), 112);
  buf.set(siphash24_128(buf.subarray(0, 144), sipKey), 144);
  return buf;
}

export function readHwm1Oracle160(frame: Uint8Array): SsHwm1Oracle160Fields | null {
  if (frame.length !== HWM1_ORACLE160_BYTES) return null;
  const v = new DataView(frame.buffer, frame.byteOffset, HWM1_ORACLE160_BYTES);
  if (v.getUint32(0, true) !== MAGIC_HWMO) return null;
  return {
    flags: v.getUint32(4, true),
    epoch: v.getBigUint64(8, true),
    dkChain: frame.slice(16, 48),
    prevHash: frame.slice(48, 80),
    worldRoot: frame.slice(80, 112),
    payloadMerkle16: frame.slice(112, 144),
    siphash128: frame.slice(144, 160),
  };
}

export function verifyHwm1Oracle160(frame: Uint8Array, payload: Uint8Array, sipKey: Uint8Array): boolean {
  const f = readHwm1Oracle160(frame);
  if (!f) return false;
  const m32 = merkle16Sha256(payload);
  if (!ctEqual(m32, frame.subarray(112, 144))) return false;
  const expSip = siphash24_128(frame.subarray(0, 144), sipKey);
  return ctEqual(expSip, frame.subarray(144, 160));
}

// ── Frame 4: 728 B SsSsz2_728 ────────────────────────────────────────────────

export interface SsSsz2Fields {
  readonly shardGroups: number;
  readonly addressableAgents: bigint;
  readonly prunedAgents: bigint;
  readonly collapsedAgents: bigint;
  readonly evaluatedAgents: bigint;
  readonly shardRoots: readonly Uint8Array[];
  readonly globalRoot: Uint8Array;
  readonly trackDigest: Uint8Array;
  readonly modelRoot: Uint8Array;
  readonly safetyTag: Uint8Array;
  readonly merkleMeta: Uint8Array;
  readonly siphash128: Uint8Array;
}

function fold16ShardRoots(shardRoots: readonly Uint8Array[]): Uint8Array {
  if (shardRoots.length !== 16) throw new RangeError('SsSsz2_728 requires exactly 16 shardRoots');
  const lv: Uint8Array[] = shardRoots.map((r) => {
    if (r.length !== 32) throw new RangeError('each shardRoot must be 32 bytes');
    return r.slice();
  });
  const pair = new Uint8Array(64);
  for (let n = 16; n > 1; n >>= 1) {
    for (let i = 0; i < (n >> 1); i++) {
      pair.set(lv[2 * i], 0);
      pair.set(lv[2 * i + 1], 32);
      lv[i] = sha256Bytes(pair);
    }
  }
  return lv[0];
}

export function finalizeSsz2_728(
  opts: {
    addressableAgents: bigint;
    prunedAgents: bigint;
    collapsedAgents: bigint;
    evaluatedAgents: bigint;
    shardRoots: readonly Uint8Array[];
    trackDigest?: Uint8Array;
    modelRoot?: Uint8Array;
    safetyTag?: Uint8Array;
    merkleMeta?: Uint8Array;
  },
  sipKey: Uint8Array,
): Uint8Array {
  const buf = new Uint8Array(SSZ2_728_BYTES);
  const v = new DataView(buf.buffer);
  v.setUint32(0, MAGIC_SSZ2, true);
  v.setUint32(4, 16, true);
  v.setBigUint64(8, opts.addressableAgents & MASK64, true);
  v.setBigUint64(16, opts.prunedAgents & MASK64, true);
  v.setBigUint64(24, opts.collapsedAgents & MASK64, true);
  v.setBigUint64(32, opts.evaluatedAgents & MASK64, true);
  for (let i = 0; i < 16; i++) buf.set(opts.shardRoots[i], 40 + i * 32);
  buf.set(fold16ShardRoots(opts.shardRoots), 552);
  if (opts.trackDigest) buf.set(opts.trackDigest.subarray(0, 32), 584);
  if (opts.modelRoot) buf.set(opts.modelRoot.subarray(0, 32), 616);
  if (opts.safetyTag) buf.set(opts.safetyTag.subarray(0, 32), 648);
  if (opts.merkleMeta) buf.set(opts.merkleMeta.subarray(0, 32), 680);
  buf.set(siphash24_128(buf.subarray(0, SSZ2_728_BYTES - 16), sipKey), SSZ2_728_BYTES - 16);
  return buf;
}

export function readSsz2_728(frame: Uint8Array): SsSsz2Fields | null {
  if (frame.length !== SSZ2_728_BYTES) return null;
  const v = new DataView(frame.buffer, frame.byteOffset, SSZ2_728_BYTES);
  if (v.getUint32(0, true) !== MAGIC_SSZ2 || v.getUint32(4, true) !== 16) return null;
  const shardRoots: Uint8Array[] = [];
  for (let i = 0; i < 16; i++) shardRoots.push(frame.slice(40 + i * 32, 40 + (i + 1) * 32));
  return {
    shardGroups: 16,
    addressableAgents: v.getBigUint64(8, true),
    prunedAgents: v.getBigUint64(16, true),
    collapsedAgents: v.getBigUint64(24, true),
    evaluatedAgents: v.getBigUint64(32, true),
    shardRoots,
    globalRoot: frame.slice(552, 584),
    trackDigest: frame.slice(584, 616),
    modelRoot: frame.slice(616, 648),
    safetyTag: frame.slice(648, 680),
    merkleMeta: frame.slice(680, 712),
    siphash128: frame.slice(712, 728),
  };
}

export function verifySsz2_728(frame: Uint8Array, sipKey: Uint8Array): boolean {
  const f = readSsz2_728(frame);
  if (!f) return false;
  const g32 = fold16ShardRoots(f.shardRoots);
  if (!ctEqual(g32, frame.subarray(552, 584))) return false;
  const expSip = siphash24_128(frame.subarray(0, SSZ2_728_BYTES - 16), sipKey);
  return ctEqual(expSip, frame.subarray(SSZ2_728_BYTES - 16, SSZ2_728_BYTES));
}

// ── GPU<->CPU softspace Tunnel: T-N2, T-N4 & Roofline Bus-Skip Rule ─────────

export type TunnelBusMode =
  | 'stay_local'
  | 'stay_local_cpu'
  | 'tunnel_t_n2'
  | 'tunnel_t_n4'
  | 'tunnel_scalar_daat20';

export interface TunnelWorkloadSpec {
  readonly workingSetBytes: number;
  readonly cpuL2Bytes?: number;
  readonly batchSize?: number;
  readonly coldWeightBytes?: number;
  readonly sparseDirtyFraction?: number;
  readonly isInnerLoop?: boolean;
  readonly scalarReductionOnly?: boolean;
  readonly hierarchicalResidual?: boolean;
}

export interface TunnelBusDecision {
  readonly mode: TunnelBusMode;
  readonly innerLoopPcieTransfers: 0;
  readonly pcieLogitsBytes: 0;
  readonly intermediateEgressBytes: 0;
  readonly estimatedBusReductionX: number;
}

export function decideTunnelBus(spec: TunnelWorkloadSpec): TunnelBusDecision {
  const base = { innerLoopPcieTransfers: 0 as const, pcieLogitsBytes: 0 as const, intermediateEgressBytes: 0 as const };
  const l2 = spec.cpuL2Bytes ?? 524288;
  if (spec.isInnerLoop) return { ...base, mode: 'stay_local', estimatedBusReductionX: 1.0 };
  if (spec.scalarReductionOnly) {
    return { ...base, mode: 'tunnel_scalar_daat20', estimatedBusReductionX: Math.max(20, spec.workingSetBytes) / 20 };
  }
  if (spec.workingSetBytes <= l2 && !(spec.coldWeightBytes ?? 0)) {
    return { ...base, mode: 'stay_local', estimatedBusReductionX: 1.0 };
  }
  if ((spec.coldWeightBytes ?? 0) > 0 && (spec.batchSize ?? 0) > 0 && (spec.batchSize ?? 0) <= 4 && !spec.hierarchicalResidual) {
    return { ...base, mode: 'stay_local_cpu', estimatedBusReductionX: 1.0 };
  }
  if (spec.hierarchicalResidual) {
    return { ...base, mode: 'tunnel_t_n4', estimatedBusReductionX: 4.0 / 1.1 };
  }
  const df = spec.sparseDirtyFraction ?? 0;
  if (df > 0 && df <= 0.1) {
    return { ...base, mode: 'tunnel_t_n2', estimatedBusReductionX: 1.0 / Math.max(1e-6, df * 1.5) };
  }
  return { ...base, mode: 'stay_local', estimatedBusReductionX: 1.0 };
}

/** Pack a T-N2 sparse XOR delta tunnel packet (32 B hdr + 24*k entries + 20 B Da'at-20 + 88 B HWM1-SL2). */
export function packTunnelN2(
  baseSlab: Uint8Array,
  curSlab: Uint8Array,
  baseEpoch: bigint,
  shardId: number,
  waveEnv: Uint8Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): { readonly packet: Uint8Array; readonly nextWaveEnv: Uint8Array; readonly deltaCount: number } {
  if (baseSlab.length !== curSlab.length || (baseSlab.length & 15) !== 0) {
    throw new RangeError('T-N2 slabs must be equal multiples of 16 bytes');
  }
  const totalParticles = baseSlab.length >>> 4;
  const bv = new DataView(baseSlab.buffer, baseSlab.byteOffset, baseSlab.length);
  const cv = new DataView(curSlab.buffer, curSlab.byteOffset, curSlab.length);
  const idxs: number[] = [];
  const dlos: bigint[] = [];
  const dhis: bigint[] = [];
  for (let i = 0; i < totalParticles; i++) {
    const off = i * 16;
    const dlo = bv.getBigUint64(off, true) ^ cv.getBigUint64(off, true);
    const dhi = bv.getBigUint64(off + 8, true) ^ cv.getBigUint64(off + 8, true);
    if ((dlo | dhi) !== 0n) {
      idxs.push(i);
      dlos.push(dlo);
      dhis.push(dhi);
    }
  }
  const deltaCount = idxs.length;
  const bodyLen = 32 + deltaCount * 24;
  const packet = new Uint8Array(bodyLen + DAAT20_BYTES + HWM1_SL2_BYTES);
  const pv = new DataView(packet.buffer);
  pv.setUint32(0, MAGIC_TUNNEL_N2, true);
  pv.setUint32(4, 0, true);
  pv.setBigUint64(8, baseEpoch & MASK64, true);
  pv.setUint32(16, totalParticles >>> 0, true);
  pv.setUint32(20, deltaCount >>> 0, true);
  pv.setUint32(24, shardId >>> 0, true);
  pv.setUint32(28, 0, true);
  for (let i = 0; i < deltaCount; i++) {
    const o = 32 + i * 24;
    pv.setUint32(o, idxs[i] >>> 0, true);
    pv.setUint32(o + 4, 0, true);
    pv.setBigUint64(o + 8, dlos[i], true);
    pv.setBigUint64(o + 16, dhis[i], true);
  }
  const daat = sealDaat20(
    { tag: 2, arity: 1, refId: shardId >>> 0, epoch: Number(baseEpoch & 0xffffffffn) >>> 0, relCode: deltaCount >>> 0 },
    k0,
    k1,
  );
  packet.set(daat, bodyLen);
  const root = sha256Bytes(packet.subarray(0, bodyLen + DAAT20_BYTES));
  const nextWaveEnv = stepHwm1Sl2(waveEnv, true, sipKey, k0, k1, root);
  packet.set(nextWaveEnv, bodyLen + DAAT20_BYTES);
  return { packet, nextWaveEnv, deltaCount };
}

/** Verify & apply (or involutorily unfold) a T-N2 sparse XOR delta tunnel packet. Fail-closed on altered input. */
export function applyTunnelN2(
  packet: Uint8Array,
  slab: Uint8Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): { readonly ok: boolean; readonly deltaCount: number } {
  if ((slab.length & 15) !== 0 || packet.length < 32 + DAAT20_BYTES + HWM1_SL2_BYTES) {
    return { ok: false, deltaCount: 0 };
  }
  const pv = new DataView(packet.buffer, packet.byteOffset, packet.length);
  if (pv.getUint32(0, true) !== MAGIC_TUNNEL_N2) return { ok: false, deltaCount: 0 };
  const totalParticles = pv.getUint32(16, true);
  const deltaCount = pv.getUint32(20, true);
  const shardId = pv.getUint32(24, true);
  if (totalParticles !== (slab.length >>> 4)) return { ok: false, deltaCount: 0 };
  const bodyLen = 32 + deltaCount * 24;
  if (packet.length !== bodyLen + DAAT20_BYTES + HWM1_SL2_BYTES) return { ok: false, deltaCount: 0 };

  const daatSlice = packet.subarray(bodyLen, bodyLen + DAAT20_BYTES);
  const envSlice = packet.subarray(bodyLen + DAAT20_BYTES, packet.length);
  const daat = readDaat20(daatSlice);
  const env = readHwm1Sl2(envSlice);
  if (!daat || !env || !verifyDaat20(daatSlice, k0, k1) || !verifyHwm1Sl2(envSlice, sipKey, k0, k1)) {
    return { ok: false, deltaCount: 0 };
  }
  if (daat.refId !== shardId || daat.relCode !== deltaCount) return { ok: false, deltaCount: 0 };
  const digest = sha256Bytes(packet.subarray(0, bodyLen + DAAT20_BYTES));
  if (!ctEqual(digest, env.stateRoot)) return { ok: false, deltaCount: 0 };

  for (let i = 0; i < deltaCount; i++) {
    const o = 32 + i * 24;
    if (pv.getUint32(o, true) >= totalParticles || pv.getUint32(o + 4, true) !== 0) {
      return { ok: false, deltaCount: 0 };
    }
  }
  const sv = new DataView(slab.buffer, slab.byteOffset, slab.length);
  for (let i = 0; i < deltaCount; i++) {
    const o = 32 + i * 24;
    const idx = pv.getUint32(o, true);
    const so = idx * 16;
    sv.setBigUint64(so, sv.getBigUint64(so, true) ^ pv.getBigUint64(o + 8, true), true);
    sv.setBigUint64(so + 8, sv.getBigUint64(so + 8, true) ^ pv.getBigUint64(o + 16, true), true);
  }
  return { ok: true, deltaCount };
}

export interface TunnelN4Header {
  readonly depth: number;
  readonly flags: number;
  readonly elemCount: number;
  readonly shardId: number;
  readonly epoch: bigint;
  readonly coarseShift: number;
  readonly payloadBytes: number;
}

/** Clause 2 hard ban #2: frozen 1.00x Depth-1 outer slab is never micro-updated directly. */
export function allowTunnelN4MicroUpdate(hdr: TunnelN4Header): boolean {
  if (hdr.depth === 1 || (hdr.flags & TUNNEL_N4_FLAG_FROZEN_OUTER) !== 0) return false;
  return hdr.depth === 2;
}

function quantizeOuterI8(val: number, scale: number): number {
  let q = Math.trunc(val / scale);
  if (q > 127) q = 127;
  if (q < -128) q = -128;
  return q;
}

export function packTunnelN4Depth1(
  master: Int32Array,
  coarseShift: number,
  shardId: number,
  epoch: bigint,
  waveEnv: Uint8Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): { readonly packet: Uint8Array; readonly nextWaveEnv: Uint8Array } {
  if (coarseShift < 0 || coarseShift > 15) throw new RangeError('coarseShift must be in 0..15');
  const elemCount = master.length;
  const scale = 1 << coarseShift;
  const bodyLen = 32 + elemCount;
  const packet = new Uint8Array(bodyLen + DAAT20_BYTES + HWM1_SL2_BYTES);
  const pv = new DataView(packet.buffer);
  pv.setUint32(0, MAGIC_TUNNEL_N4, true);
  pv.setUint16(4, 1, true);
  pv.setUint16(6, TUNNEL_N4_FLAG_FROZEN_OUTER, true);
  pv.setUint32(8, elemCount >>> 0, true);
  pv.setUint32(12, shardId >>> 0, true);
  pv.setBigUint64(16, epoch & MASK64, true);
  pv.setInt32(24, coarseShift | 0, true);
  pv.setUint32(28, elemCount >>> 0, true);
  for (let i = 0; i < elemCount; i++) {
    pv.setInt8(32 + i, quantizeOuterI8(master[i], scale));
  }
  const daat = sealDaat20(
    { tag: 4, arity: 1, refId: shardId >>> 0, epoch: Number(epoch & 0xffffffffn) >>> 0, relCode: elemCount >>> 0 },
    k0,
    k1,
  );
  packet.set(daat, bodyLen);
  const root = sha256Bytes(packet.subarray(0, bodyLen + DAAT20_BYTES));
  const nextWaveEnv = stepHwm1Sl2(waveEnv, true, sipKey, k0, k1, root);
  packet.set(nextWaveEnv, bodyLen + DAAT20_BYTES);
  return { packet, nextWaveEnv };
}

export function packTunnelN4Depth2(
  master: Int32Array,
  coarseShift: number,
  shardId: number,
  epoch: bigint,
  waveEnv: Uint8Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): { readonly packet: Uint8Array; readonly nextWaveEnv: Uint8Array } {
  if (coarseShift < 0 || coarseShift > 15) throw new RangeError('coarseShift must be in 0..15');
  const elemCount = master.length;
  const scale = 1 << coarseShift;
  const payloadBytes = elemCount * 2;
  const bodyLen = 32 + payloadBytes;
  const packet = new Uint8Array(bodyLen + DAAT20_BYTES + HWM1_SL2_BYTES);
  const pv = new DataView(packet.buffer);
  pv.setUint32(0, MAGIC_TUNNEL_N4, true);
  pv.setUint16(4, 2, true);
  pv.setUint16(6, TUNNEL_N4_FLAG_FINALIST_PROMOTED, true);
  pv.setUint32(8, elemCount >>> 0, true);
  pv.setUint32(12, shardId >>> 0, true);
  pv.setBigUint64(16, epoch & MASK64, true);
  pv.setInt32(24, coarseShift | 0, true);
  pv.setUint32(28, payloadBytes >>> 0, true);
  for (let i = 0; i < elemCount; i++) {
    const q = quantizeOuterI8(master[i], scale);
    const rem = master[i] - q * scale;
    if (rem < -32768 || rem > 32767) throw new RangeError(`T-N4 Depth-2 residual out of int16 range at ${i}`);
    pv.setInt16(32 + i * 2, rem, true);
  }
  const daat = sealDaat20(
    { tag: 4, arity: 2, refId: shardId >>> 0, epoch: Number(epoch & 0xffffffffn) >>> 0, relCode: elemCount >>> 0 },
    k0,
    k1,
  );
  packet.set(daat, bodyLen);
  const root = sha256Bytes(packet.subarray(0, bodyLen + DAAT20_BYTES));
  const nextWaveEnv = stepHwm1Sl2(waveEnv, true, sipKey, k0, k1, root);
  packet.set(nextWaveEnv, bodyLen + DAAT20_BYTES);
  return { packet, nextWaveEnv };
}

function verifyTunnelN4Envelope(
  packet: Uint8Array,
  wantDepth: 1 | 2,
  elemCount: number,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): TunnelN4Header | null {
  const payloadBytes = wantDepth === 1 ? elemCount : elemCount * 2;
  const bodyLen = 32 + payloadBytes;
  if (packet.length !== bodyLen + DAAT20_BYTES + HWM1_SL2_BYTES) return null;
  const pv = new DataView(packet.buffer, packet.byteOffset, packet.length);
  if (pv.getUint32(0, true) !== MAGIC_TUNNEL_N4) return null;
  const depth = pv.getUint16(4, true);
  const flags = pv.getUint16(6, true);
  const count = pv.getUint32(8, true);
  const shardId = pv.getUint32(12, true);
  const epoch = pv.getBigUint64(16, true);
  const coarseShift = pv.getInt32(24, true);
  const pBytes = pv.getUint32(28, true);
  if (depth !== wantDepth || count !== elemCount || pBytes !== payloadBytes || coarseShift < 0 || coarseShift > 15) {
    return null;
  }
  const daatSlice = packet.subarray(bodyLen, bodyLen + DAAT20_BYTES);
  const envSlice = packet.subarray(bodyLen + DAAT20_BYTES, packet.length);
  const daat = readDaat20(daatSlice);
  const env = readHwm1Sl2(envSlice);
  if (!daat || !env || !verifyDaat20(daatSlice, k0, k1) || !verifyHwm1Sl2(envSlice, sipKey, k0, k1)) return null;
  if (daat.refId !== shardId || daat.relCode !== elemCount || daat.arity !== wantDepth) return null;
  const digest = sha256Bytes(packet.subarray(0, bodyLen + DAAT20_BYTES));
  if (!ctEqual(digest, env.stateRoot)) return null;
  return { depth, flags, elemCount: count, shardId, epoch, coarseShift, payloadBytes: pBytes };
}

export function unpackTunnelN4Depth1(
  packet: Uint8Array,
  coarseOut: Int32Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): TunnelN4Header | null {
  const hdr = verifyTunnelN4Envelope(packet, 1, coarseOut.length, sipKey, k0, k1);
  if (!hdr) return null;
  const pv = new DataView(packet.buffer, packet.byteOffset, packet.length);
  const scale = 1 << hdr.coarseShift;
  for (let i = 0; i < coarseOut.length; i++) {
    coarseOut[i] = pv.getInt8(32 + i) * scale;
  }
  return hdr;
}

export function applyTunnelN4Depth2(
  packet: Uint8Array,
  stateInOut: Int32Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
): TunnelN4Header | null {
  const hdr = verifyTunnelN4Envelope(packet, 2, stateInOut.length, sipKey, k0, k1);
  if (!hdr) return null;
  const pv = new DataView(packet.buffer, packet.byteOffset, packet.length);
  for (let i = 0; i < stateInOut.length; i++) {
    stateInOut[i] = (stateInOut[i] + pv.getInt16(32 + i * 2, true)) | 0;
  }
  return hdr;
}
