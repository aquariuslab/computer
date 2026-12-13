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
import { randomBytes } from 'node:crypto';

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
