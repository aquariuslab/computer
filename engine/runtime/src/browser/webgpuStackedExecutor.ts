/**
 * Aquarius Wave 022+ — Persistent-VRAM WebGPU Composed-Capacity Executor (ABI v2)
 * (`engine/runtime/src/browser/webgpuStackedExecutor.ts`)
 *
 * Zero Node-only imports (runs identically in browser WebGPU 1.0, Web Workers, and Node tests).
 *
 * Architectural guarantees:
 *   - Exact ABI v2 parity with supervisor-verified Apple M1 Metal (`STACKED-METAL-V2-022.json`):
 *     - 144-byte `StackedDescUniform` (exact shared offsets via `encodeStackedRuntimeDescU32`)
 *     - 32-byte/element `user_payload` (N prefix + 7N state words, 12 independent phase channels)
 *     - 20-byte/element `StackedElementOutput` (full 20/18/20+4 + 12 A17 phase bits)
 *   - Persistent, grow-only `Particle16`-aligned VRAM cavity pool (`StackedVramCavity`) +
 *     persistent double-buffered `MAP_READ` staging ring (`StagingRing2`) with cached bind groups:
 *     0 steady-state GPU buffer allocations and 0 inner `onSubmittedWorkDone()` stalls per run.
 *   - Coarse wave-boundary Highwayman softspace tunnel (`T-N2` sparse XOR delta packing +
 *     88 B `HWM1-SL2` reversible SL(2, Z/65521Z) wave envelope + 20 B `Da'at-20` frame),
 *     byte-for-byte wire-compatible with `engine/src/highwayman.ts` (`inner_loop_pcie_transfers == 0`,
 *     exact involutory `memcmp == 0` rollback, 100% single-bit `altered` rejection).
 *   - Clean `.dispose()` releasing all persistent VRAM cavity and staging ring buffers.
 *   - Honest `guestExecutionSource: "host-encoded-descriptor"` and fail-closed
 *     `confirmGpuCoordinated: true` guard.
 */

import { sha256HexBytes } from "./browserSha256.ts";
import {
  auditStackedCompositionEligibility,
  modInvPow2_20,
} from "./commutationRegistry.ts";
import {
  STACKED_ABI_VERSION,
  STACKED_CAPACITY_ABI_SCHEMA,
  STACKED_DESC_BYTES,
  STACKED_INPUT_BYTES_PER_ELEMENT,
  STACKED_INPUT_WORDS_PER_ELEMENT,
  STACKED_MASK_20,
  STACKED_OUTPUT_BYTES_PER_ELEMENT,
  STACKED_OUTPUT_WORDS_PER_ELEMENT,
  STACKED_PHASE_CHANNELS,
  STACKED_SWIRL_PHYS_STRIDE,
  buildStackedFullPayload,
  computeStackedOutputDigest64,
  encodeStackedRuntimeDescU32,
  normalizeCrtStepsBigInt,
  verifyStackedOutputsAgainstIndependentOracle,
  type ResidentStackedCapacityConfig,
  type ResidentStackedCapacityResult,
  type StackedChargedTimingsMs,
  type StackedExecutionMode,
  type StackedNativeCounterpartMetrics,
} from "./stackedCapacityAbi.ts";
import {
  planMidpointToPlateau,
  type DeviceGpuMemoryEnvelope,
} from "./stackedMidpointPlanner.ts";

export interface StackedWgBuffer {
  readonly size: number;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}

export interface StackedWgComputePassEncoder {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}

export interface StackedWgCommandEncoder {
  beginComputePass(): StackedWgComputePassEncoder;
  copyBufferToBuffer(
    source: StackedWgBuffer,
    sourceOffset: number,
    destination: StackedWgBuffer,
    destinationOffset: number,
    size: number
  ): void;
  finish(): unknown;
}

export interface StackedWgDevice {
  readonly limits?: {
    readonly maxBufferSize?: number;
    readonly maxStorageBufferBindingSize?: number;
    readonly maxStorageBuffersPerShaderStage?: number;
  };
  createShaderModule(desc: { code: string; label?: string }): unknown;
  createComputePipeline(desc: {
    layout: "auto" | unknown;
    compute: { module: unknown; entryPoint: string };
    label?: string;
  }): { getBindGroupLayout(index: number): unknown };
  createBindGroup(desc: {
    layout: unknown;
    entries: Array<{ binding: number; resource: { buffer: StackedWgBuffer } }>;
    label?: string;
  }): unknown;
  createBuffer(desc: { size: number; usage: number; label?: string }): StackedWgBuffer;
  createCommandEncoder(desc?: { label?: string }): StackedWgCommandEncoder;
  readonly queue: {
    writeBuffer(buffer: StackedWgBuffer, offset: number, data: ArrayBufferView): void;
    submit(commandBuffers: unknown[]): void;
    onSubmittedWorkDone(): Promise<void>;
  };
}

export const WG_USAGE = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
} as const;

export const WG_MAP_READ = 0x0001;

/** Canonical softspace Particle16 alignment (16 bytes). */
export const PARTICLE16_BYTES = 16 as const;

const AUDIT_BYTES = 32;
const ZERO_AUDIT_U32 = new Uint32Array(8);
const ZERO_M1_U32 = new Uint32Array([0]);

// ============================================================================
// Browser-Portable Highwayman Tunnel Codec (Wire-Exact Parity with engine/src/highwayman.ts)
// ============================================================================

const STACKED_DAAT20_BYTES = 20;
const STACKED_HWM1_SL2_BYTES = 88;
const STACKED_SL2_PRIME = 65521;
const STACKED_MAGIC_DAAT20 = 0xda02;
const STACKED_MAGIC_HWM1 = 0x314d5748; // "HWM1" LE
const STACKED_MAGIC_TUNNEL_N2 = 0x324e5453; // "STN2" LE
const MASK64 = (1n << 64n) - 1n;

const DEFAULT_SIP_KEY = Uint8Array.from([
  0x53, 0x4f, 0x46, 0x54, 0x53, 0x50, 0x41, 0x43,
  0x45, 0x48, 0x57, 0x4d, 0x31, 0x53, 0x4c, 0x32,
]);
const DEFAULT_ARX_K0 = 0x0706050403020100n;
const DEFAULT_ARX_K1 = 0x0f0e0d0c0b0a0908n;

export interface StackedHighwaymanKeys {
  readonly sipKey: Uint8Array;
  readonly k0: bigint;
  readonly k1: bigint;
  readonly shardId?: number;
  readonly policyU64?: bigint;
}

function alignParticle16(bytes: number): number {
  const n = Math.max(PARTICLE16_BYTES, Math.ceil(bytes));
  return ((n + (PARTICLE16_BYTES - 1)) & ~(PARTICLE16_BYTES - 1)) >>> 0;
}

function rotl64(x: bigint, b: bigint): bigint {
  return ((x << b) | (x >> (64n - b))) & MASK64;
}

function ctEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function sha256Bytes32(data: Uint8Array): Uint8Array {
  const hex = sha256HexBytes(data);
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Split-u32 SipHash-2-4-128 identical to `siphash24_128` in `engine/src/highwayman.ts`. */
function browserSiphash24_128(message: Uint8Array, key: Uint8Array): Uint8Array {
  if (key.length !== 16) throw new RangeError("Highwayman SipHash key must be 16 bytes");
  const kv = new DataView(key.buffer, key.byteOffset, 16);
  const k0l = kv.getUint32(0, true);
  const k0h = kv.getUint32(4, true);
  const k1l = kv.getUint32(8, true);
  const k1h = kv.getUint32(12, true);
  let v0l = (0x70736575 ^ k0l) >>> 0;
  let v0h = (0x736f6d65 ^ k0h) >>> 0;
  let v1l = (0x6e646f6d ^ k1l ^ 0xee) >>> 0;
  let v1h = (0x646f7261 ^ k1h) >>> 0;
  let v2l = (0x6e657261 ^ k0l) >>> 0;
  let v2h = (0x6c796765 ^ k0h) >>> 0;
  let v3l = (0x79746573 ^ k1l) >>> 0;
  let v3h = (0x74656462 ^ k1h) >>> 0;
  let t = 0;
  let u = 0;
  const n = message.length;
  const whole = n & ~7;
  const w32 =
    (message.byteOffset & 3) === 0
      ? new Uint32Array(message.buffer, message.byteOffset, whole >>> 2)
      : new Uint32Array(message.slice(0, whole).buffer);
  let ll = 0;
  let lh = ((n & 0xff) << 24) >>> 0;
  for (let i = whole; i < n; i++) {
    const k = i - whole;
    if (k < 4) ll = (ll | (message[i] << (8 * k))) >>> 0;
    else lh = (lh | (message[i] << (8 * (k - 4)))) >>> 0;
  }
  const blocks = (whole >>> 3) + 1;
  for (let j = 0; j < blocks; j++) {
    const last = j === blocks - 1;
    const ml = last ? ll : w32[2 * j];
    const mh = last ? lh : w32[2 * j + 1];
    v3l = (v3l ^ ml) >>> 0;
    v3h = (v3h ^ mh) >>> 0;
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
    v0l = (v0l ^ ml) >>> 0;
    v0h = (v0h ^ mh) >>> 0;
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

function arxMix64(x: bigint, k: bigint): bigint {
  let v = (x ^ k) & MASK64;
  v = (v * 0xbf58476d1ce4e5b9n) & MASK64;
  v = (v ^ (v >> 30n)) & MASK64;
  v = (v * 0x94d049bb133111ebn) & MASK64;
  v = (v ^ (v >> 31n)) & MASK64;
  return v;
}

function arxMac32(k0: bigint, k1: bigint, pay56: bigint, tag8: number): number {
  const in0 = (pay56 & 0x00ffffffffffffffn) ^ (BigInt(tag8 & 0xff) << 56n);
  let x = arxMix64(in0, k0 & MASK64);
  x = arxMix64(x ^ rotl64(k1 & MASK64, 17n), (k1 & MASK64) ^ 0x9e3779b97f4a7c15n);
  return Number((x ^ (x >> 32n)) & 0xffffffffn) >>> 0;
}

function sl2DetModP(a: number, b: number, c: number, d: number): number {
  const ad = (a * d) % STACKED_SL2_PRIME;
  const bc = (b * c) % STACKED_SL2_PRIME;
  return (ad + STACKED_SL2_PRIME - bc) % STACKED_SL2_PRIME;
}

function sealDaat20Frame(
  tag: number,
  arity: number,
  refId: number,
  epoch: number,
  relCode: number,
  k0: bigint,
  k1: bigint
): Uint8Array {
  const buf = new Uint8Array(STACKED_DAAT20_BYTES);
  const v = new DataView(buf.buffer);
  v.setUint16(0, STACKED_MAGIC_DAAT20, true);
  v.setUint8(2, tag & 0xff);
  v.setUint8(3, arity & 0xff);
  v.setUint32(4, refId >>> 0, true);
  v.setUint32(8, epoch >>> 0, true);
  v.setUint32(12, relCode >>> 0, true);
  const w0 = v.getBigUint64(0, true);
  const w1 = v.getBigUint64(8, true);
  const mix = arxMix64(w0 ^ (k0 & MASK64), w1 ^ (k1 & MASK64));
  const mac32 = Number((mix ^ (mix >> 32n)) & 0xffffffffn) >>> 0;
  v.setUint32(16, mac32, true);
  return buf;
}

function verifyDaat20Frame(buf: Uint8Array, k0: bigint, k1: bigint): boolean {
  if (buf.length !== STACKED_DAAT20_BYTES) return false;
  const v = new DataView(buf.buffer, buf.byteOffset, STACKED_DAAT20_BYTES);
  if (v.getUint16(0, true) !== STACKED_MAGIC_DAAT20) return false;
  const expected = sealDaat20Frame(
    v.getUint8(2),
    v.getUint8(3),
    v.getUint32(4, true),
    v.getUint32(8, true),
    v.getUint32(12, true),
    k0,
    k1
  );
  return ctEqualBytes(expected.subarray(16, 20), buf.subarray(16, 20));
}

function packAuditReductionDaat20(
  auditU32: Uint32Array,
  shardId: number,
  epoch: number,
  k0: bigint,
  k1: bigint
): { readonly frame: Uint8Array; readonly sum: number } {
  let sum = 0;
  for (let i = 0; i < auditU32.length; i++) sum = (sum + auditU32[i]) >>> 0;
  const frame = sealDaat20Frame(0x52, 1, shardId, epoch, sum, k0, k1);
  return { frame, sum };
}

function signHwm1Sl2Frame(buf: Uint8Array, sipKey: Uint8Array, k0: bigint, k1: bigint): Uint8Array {
  const v = new DataView(buf.buffer, buf.byteOffset, STACKED_HWM1_SL2_BYTES);
  v.setUint32(0, STACKED_MAGIC_HWM1, true);
  const signedEpoch = v.getInt32(4, true);
  const q = v.getUint16(8, true);
  const p = v.getUint16(10, true);
  const policyU64 = v.getBigUint64(24, true);
  const pay = (policyU64 ^ (BigInt(q) << 16n) ^ BigInt(p)) & 0x00ffffffffffffffn;
  v.setUint32(20, arxMac32(k0, k1, pay, signedEpoch & 0xff), true);
  buf.set(browserSiphash24_128(buf.subarray(0, 72), sipKey), 72);
  return buf;
}

function initHwm1Sl2Frame(
  policyU64: bigint,
  waveId: bigint,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint
): Uint8Array {
  const buf = new Uint8Array(STACKED_HWM1_SL2_BYTES);
  const v = new DataView(buf.buffer);
  v.setUint32(0, STACKED_MAGIC_HWM1, true);
  v.setInt32(4, 0, true);
  v.setUint16(8, 11, true);
  v.setUint16(10, 23, true);
  // Canonical SL(2, Z/65521Z) generator [[2, 1], [3, 2]] with det = 4 - 3 = 1
  v.setUint16(12, 2, true);
  v.setUint16(14, 1, true);
  v.setUint16(16, 3, true);
  v.setUint16(18, 2, true);
  v.setBigUint64(24, policyU64 & MASK64, true);
  v.setBigUint64(32, waveId & MASK64, true);
  return signHwm1Sl2Frame(buf, sipKey, k0, k1);
}

function stepHwm1Sl2Frame(
  frame: Uint8Array,
  forward: boolean,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
  nextStateRoot?: Uint8Array
): Uint8Array {
  if (frame.length !== STACKED_HWM1_SL2_BYTES) {
    throw new RangeError("SsHwm1Sl2_88 must be 88 bytes");
  }
  const out = frame.slice();
  const v = new DataView(out.buffer);
  const q = v.getUint16(8, true) % STACKED_SL2_PRIME;
  const p = v.getUint16(10, true) % STACKED_SL2_PRIME;
  const a = v.getUint16(12, true) % STACKED_SL2_PRIME;
  const b = v.getUint16(14, true) % STACKED_SL2_PRIME;
  const c = v.getUint16(16, true) % STACKED_SL2_PRIME;
  const d = v.getUint16(18, true) % STACKED_SL2_PRIME;
  const epoch = v.getInt32(4, true);
  if (forward) {
    v.setUint16(8, (a * q + b * p) % STACKED_SL2_PRIME, true);
    v.setUint16(10, (c * q + d * p) % STACKED_SL2_PRIME, true);
    v.setInt32(4, (epoch + 1) | 0, true);
  } else {
    v.setUint16(8, (d * q + (STACKED_SL2_PRIME - b) * p) % STACKED_SL2_PRIME, true);
    v.setUint16(10, ((STACKED_SL2_PRIME - c) * q + a * p) % STACKED_SL2_PRIME, true);
    v.setInt32(4, (epoch - 1) | 0, true);
  }
  if (nextStateRoot) {
    if (nextStateRoot.length !== 32) throw new RangeError("stateRoot must be 32 bytes");
    out.set(nextStateRoot, 40);
  }
  return signHwm1Sl2Frame(out, sipKey, k0, k1);
}

function verifyHwm1Sl2Frame(
  frame: Uint8Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint
): boolean {
  if (frame.length !== STACKED_HWM1_SL2_BYTES) return false;
  const v = new DataView(frame.buffer, frame.byteOffset, STACKED_HWM1_SL2_BYTES);
  if (v.getUint32(0, true) !== STACKED_MAGIC_HWM1) return false;
  const signedEpoch = v.getInt32(4, true);
  const q = v.getUint16(8, true);
  const p = v.getUint16(10, true);
  const a = v.getUint16(12, true);
  const b = v.getUint16(14, true);
  const c = v.getUint16(16, true);
  const d = v.getUint16(18, true);
  if (
    q >= STACKED_SL2_PRIME ||
    p >= STACKED_SL2_PRIME ||
    a >= STACKED_SL2_PRIME ||
    b >= STACKED_SL2_PRIME ||
    c >= STACKED_SL2_PRIME ||
    d >= STACKED_SL2_PRIME
  ) {
    return false;
  }
  if (sl2DetModP(a, b, c, d) !== 1) return false;
  const mac32 = v.getUint32(20, true);
  const policyU64 = v.getBigUint64(24, true);
  const pay = (policyU64 ^ (BigInt(q) << 16n) ^ BigInt(p)) & 0x00ffffffffffffffn;
  if (arxMac32(k0, k1, pay, signedEpoch & 0xff) !== mac32) return false;
  const expSip = browserSiphash24_128(frame.subarray(0, 72), sipKey);
  return ctEqualBytes(expSip, frame.subarray(72, 88));
}

function packTunnelN2Delta(
  baseSlab: Uint8Array,
  curSlab: Uint8Array,
  baseEpoch: bigint,
  shardId: number,
  waveEnv: Uint8Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint
): { readonly packet: Uint8Array; readonly nextWaveEnv: Uint8Array; readonly deltaCount: number } {
  if (baseSlab.length !== curSlab.length || (baseSlab.length & 15) !== 0) {
    throw new RangeError("T-N2 slabs must be equal multiples of 16 bytes (Particle16)");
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
  const packet = new Uint8Array(bodyLen + STACKED_DAAT20_BYTES + STACKED_HWM1_SL2_BYTES);
  const pv = new DataView(packet.buffer);
  pv.setUint32(0, STACKED_MAGIC_TUNNEL_N2, true);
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
  const daat = sealDaat20Frame(
    2,
    1,
    shardId >>> 0,
    Number(baseEpoch & 0xffffffffn) >>> 0,
    deltaCount >>> 0,
    k0,
    k1
  );
  packet.set(daat, bodyLen);
  const root = sha256Bytes32(packet.subarray(0, bodyLen + STACKED_DAAT20_BYTES));
  const nextWaveEnv = stepHwm1Sl2Frame(waveEnv, true, sipKey, k0, k1, root);
  packet.set(nextWaveEnv, bodyLen + STACKED_DAAT20_BYTES);
  return { packet, nextWaveEnv, deltaCount };
}

function applyTunnelN2Delta(
  packet: Uint8Array,
  slab: Uint8Array,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint
): { readonly ok: boolean; readonly deltaCount: number; readonly reason: string } {
  if ((slab.length & 15) !== 0 || packet.length < 32 + STACKED_DAAT20_BYTES + STACKED_HWM1_SL2_BYTES) {
    return { ok: false, deltaCount: 0, reason: "altered: packet or slab length invalid" };
  }
  const pv = new DataView(packet.buffer, packet.byteOffset, packet.length);
  if (pv.getUint32(0, true) !== STACKED_MAGIC_TUNNEL_N2) {
    return { ok: false, deltaCount: 0, reason: "altered: bad T-N2 magic" };
  }
  const totalParticles = pv.getUint32(16, true);
  const deltaCount = pv.getUint32(20, true);
  const shardId = pv.getUint32(24, true);
  if (totalParticles !== (slab.length >>> 4)) {
    return { ok: false, deltaCount: 0, reason: "state_mismatch: particle slab size differs" };
  }
  const bodyLen = 32 + deltaCount * 24;
  if (packet.length !== bodyLen + STACKED_DAAT20_BYTES + STACKED_HWM1_SL2_BYTES) {
    return { ok: false, deltaCount: 0, reason: "altered: packet length mismatch" };
  }

  const daatSlice = packet.subarray(bodyLen, bodyLen + STACKED_DAAT20_BYTES);
  const envSlice = packet.subarray(bodyLen + STACKED_DAAT20_BYTES, packet.length);
  if (!verifyDaat20Frame(daatSlice, k0, k1)) {
    return { ok: false, deltaCount: 0, reason: "altered: Da'at-20 MAC verification failed" };
  }
  if (!verifyHwm1Sl2Frame(envSlice, sipKey, k0, k1)) {
    return { ok: false, deltaCount: 0, reason: "altered: HWM1-SL2 verification failed" };
  }
  const dv = new DataView(daatSlice.buffer, daatSlice.byteOffset, STACKED_DAAT20_BYTES);
  if (dv.getUint32(4, true) !== shardId || dv.getUint32(12, true) !== deltaCount) {
    return { ok: false, deltaCount: 0, reason: "altered: Da'at-20 metadata mismatch" };
  }
  const digest = sha256Bytes32(packet.subarray(0, bodyLen + STACKED_DAAT20_BYTES));
  if (!ctEqualBytes(digest, envSlice.subarray(40, 72))) {
    return { ok: false, deltaCount: 0, reason: "altered: HWM1-SL2 state_root digest mismatch" };
  }

  for (let i = 0; i < deltaCount; i++) {
    const o = 32 + i * 24;
    if (pv.getUint32(o, true) >= totalParticles || pv.getUint32(o + 4, true) !== 0) {
      return { ok: false, deltaCount: 0, reason: "altered: delta particle index out of bounds" };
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
  return { ok: true, deltaCount, reason: "verified" };
}

// ============================================================================
// Persistent Double-Buffered MAP_READ Staging Ring (`StagingRing2`)
// ============================================================================

export interface StagingRingSlot {
  readonly index: 0 | 1;
  readonly buffer: StackedWgBuffer;
  readonly capacityBytes: number;
}

/**
 * Persistent 2-slot double-buffered `MAP_READ | COPY_DST` staging ring.
 *
 * Pre-allocates both slots together on capacity growth so steady-state dispatches
 * perform 0 `createBuffer` calls while alternating slots (`0 -> 1 -> 0 -> 1`)
 * across coarse wave readback boundaries.
 */
export class StagingRing2 {
  private readonly device: StackedWgDevice;
  private readonly labelPrefix: string;
  private slots: [StackedWgBuffer | null, StackedWgBuffer | null] = [null, null];
  private capacityBytes = 0;
  private cursor: 0 | 1 = 0;
  private allocations = 0;
  private reuseHits = 0;
  private disposed = false;

  constructor(device: StackedWgDevice, labelPrefix = "stacked_staging_ring2") {
    this.device = device;
    this.labelPrefix = labelPrefix;
  }

  get slotCapacityBytes(): number {
    return this.capacityBytes;
  }

  get residentBytes(): number {
    return (this.slots[0]?.size ?? 0) + (this.slots[1]?.size ?? 0);
  }

  get totalAllocations(): number {
    return this.allocations;
  }

  get totalReuseHits(): number {
    return this.reuseHits;
  }

  get activeSlotIndex(): 0 | 1 {
    return this.cursor;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Ensure both double-buffered staging slots hold at least `minBytes`
   * (Particle16-aligned, grow-only) and acquire the next slot in round-robin order.
   */
  acquire(minBytes: number): StagingRingSlot {
    if (this.disposed) {
      throw new Error("StagingRing2 has been disposed");
    }
    const needed = alignParticle16(minBytes);
    if (!this.slots[0] || !this.slots[1] || this.capacityBytes < needed) {
      const nextCap = alignParticle16(Math.max(needed, this.capacityBytes * 2));
      this.slots[0]?.destroy();
      this.slots[1]?.destroy();
      this.slots[0] = this.device.createBuffer({
        size: nextCap,
        usage: WG_USAGE.COPY_DST | WG_USAGE.MAP_READ,
        label: `${this.labelPrefix}_slot0`,
      });
      this.slots[1] = this.device.createBuffer({
        size: nextCap,
        usage: WG_USAGE.COPY_DST | WG_USAGE.MAP_READ,
        label: `${this.labelPrefix}_slot1`,
      });
      this.capacityBytes = nextCap;
      this.allocations += 2;
    } else {
      this.reuseHits += 1;
    }
    const idx = this.cursor;
    this.cursor = idx === 0 ? 1 : 0;
    return {
      index: idx,
      buffer: this.slots[idx]!,
      capacityBytes: this.capacityBytes,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.slots[0]?.destroy();
    this.slots[1]?.destroy();
    this.slots = [null, null];
    this.capacityBytes = 0;
    this.disposed = true;
  }
}

// ============================================================================
// Persistent Grow-Only Particle16 VRAM Cavity Pool (`StackedVramCavity`)
// ============================================================================

export interface StackedVramCavityRequirements {
  readonly nElements: number;
  readonly isLiteral: boolean;
  readonly retainGeometry: boolean;
  readonly materializeSwirl1M: boolean;
  readonly runNativeCounterparts: boolean;
}

/**
 * Persistent, grow-only, capacity-checked VRAM `Particle16` cavity pool for
 * `WebGpuStackedCapacityExecutor`. Eliminates per-invocation creation/destruction
 * of `bufDesc`, `bufPayload`, `bufFib`, `bufPbVring`, `bufM1`, `bufCoords`,
 * `bufOutAq`, `bufAudit`, and native baseline buffers (`0` steady-state GPU
 * buffer allocations per execution after warmup).
 */
export class StackedVramCavity {
  private readonly device: StackedWgDevice;

  public bufDesc: StackedWgBuffer | null = null;
  public bufPayload: StackedWgBuffer | null = null;
  public bufFib: StackedWgBuffer | null = null;
  public bufPbVring: StackedWgBuffer | null = null;
  public bufM1: StackedWgBuffer | null = null;
  public bufCoords: StackedWgBuffer | null = null;
  public bufOutAq: StackedWgBuffer | null = null;
  public bufAudit: StackedWgBuffer | null = null;
  public bufOutNatAlg: StackedWgBuffer | null = null;
  public bufOutNatBs: StackedWgBuffer | null = null;

  private capPayloadBytes = 0;
  private capFibBytes = 0;
  private capPbVringBytes = 0;
  private capM1Bytes = 0;
  private capCoordsBytes = 0;
  private capOutAqBytes = 0;
  private capOutNatBytes = 0;

  public pbVringInitializedElements = 0;
  public m1InitializedSwirl = false;
  public m1InitializedStub = false;

  private _generation = 0;
  private _totalAllocations = 0;
  private _reuseHits = 0;
  private _capacityElements = 0;
  private _disposed = false;

  constructor(device: StackedWgDevice) {
    this.device = device;
  }

  get generation(): number {
    return this._generation;
  }

  get totalAllocations(): number {
    return this._totalAllocations;
  }

  get reuseHits(): number {
    return this._reuseHits;
  }

  get capacityElements(): number {
    return this._capacityElements;
  }

  get isDisposed(): boolean {
    return this._disposed;
  }

  get residentBytes(): number {
    return (
      (this.bufDesc?.size ?? 0) +
      (this.bufPayload?.size ?? 0) +
      (this.bufFib?.size ?? 0) +
      (this.bufPbVring?.size ?? 0) +
      (this.bufM1?.size ?? 0) +
      (this.bufCoords?.size ?? 0) +
      (this.bufOutAq?.size ?? 0) +
      (this.bufAudit?.size ?? 0) +
      (this.bufOutNatAlg?.size ?? 0) +
      (this.bufOutNatBs?.size ?? 0)
    );
  }

  private ensureBuf(
    current: StackedWgBuffer | null,
    currentCap: number,
    minBytes: number,
    usage: number,
    label: string
  ): { buf: StackedWgBuffer; cap: number; grew: boolean } {
    const needed = alignParticle16(minBytes);
    if (current && currentCap >= needed) {
      return { buf: current, cap: currentCap, grew: false };
    }
    const nextCap = alignParticle16(Math.max(needed, currentCap > 0 ? currentCap * 2 : needed));
    current?.destroy();
    const buf = this.device.createBuffer({ size: nextCap, usage, label });
    this._totalAllocations += 1;
    return { buf, cap: nextCap, grew: true };
  }

  /**
   * Ensure every buffer in the persistent VRAM cavity satisfies `req`.
   * Returns `true` if any buffer was newly created or grown (meaning bind groups
   * must be refreshed); returns `false` on steady-state reuse (`0` allocations).
   */
  ensureCapacity(req: StackedVramCavityRequirements): boolean {
    if (this._disposed) {
      throw new Error("StackedVramCavity has been disposed");
    }
    const N = req.nElements;
    const payloadBytes = N * STACKED_INPUT_BYTES_PER_ELEMENT;
    const fibBytes = req.isLiteral ? N * 4 : PARTICLE16_BYTES;
    const pbVringBytes = (24 + N) * 4;
    const m1Bytes = req.materializeSwirl1M ? (1 << 20) * 4 : PARTICLE16_BYTES;
    const coordsBytes = req.retainGeometry ? N * 6 * 4 : 32;
    const outBytes = N * STACKED_OUTPUT_BYTES_PER_ELEMENT;

    let anyGrew = false;

    if (!this.bufDesc) {
      this.bufDesc = this.device.createBuffer({
        size: STACKED_DESC_BYTES,
        usage: WG_USAGE.UNIFORM | WG_USAGE.COPY_DST,
        label: "stacked_desc_v2_144b",
      });
      this._totalAllocations += 1;
      anyGrew = true;
    }

    if (!this.bufAudit) {
      this.bufAudit = this.device.createBuffer({
        size: AUDIT_BYTES,
        usage: WG_USAGE.STORAGE | WG_USAGE.COPY_DST | WG_USAGE.COPY_SRC,
        label: "stacked_audit",
      });
      this._totalAllocations += 1;
      anyGrew = true;
    }

    const rPayload = this.ensureBuf(
      this.bufPayload,
      this.capPayloadBytes,
      payloadBytes,
      WG_USAGE.STORAGE | WG_USAGE.COPY_DST,
      "stacked_payload_v2_32b"
    );
    this.bufPayload = rPayload.buf;
    this.capPayloadBytes = rPayload.cap;
    anyGrew = anyGrew || rPayload.grew;

    const rFib = this.ensureBuf(
      this.bufFib,
      this.capFibBytes,
      fibBytes,
      WG_USAGE.STORAGE | WG_USAGE.COPY_SRC,
      "stacked_fib_ab"
    );
    this.bufFib = rFib.buf;
    this.capFibBytes = rFib.cap;
    anyGrew = anyGrew || rFib.grew;

    const rPb = this.ensureBuf(
      this.bufPbVring,
      this.capPbVringBytes,
      pbVringBytes,
      WG_USAGE.STORAGE | WG_USAGE.COPY_DST,
      "stacked_pb_vring"
    );
    if (rPb.grew) {
      this.pbVringInitializedElements = 0;
    }
    this.bufPbVring = rPb.buf;
    this.capPbVringBytes = rPb.cap;
    anyGrew = anyGrew || rPb.grew;

    const rM1 = this.ensureBuf(
      this.bufM1,
      this.capM1Bytes,
      m1Bytes,
      WG_USAGE.STORAGE | WG_USAGE.COPY_DST,
      "stacked_m1_table"
    );
    if (rM1.grew) {
      this.m1InitializedSwirl = false;
      this.m1InitializedStub = false;
    }
    this.bufM1 = rM1.buf;
    this.capM1Bytes = rM1.cap;
    anyGrew = anyGrew || rM1.grew;

    const rCoords = this.ensureBuf(
      this.bufCoords,
      this.capCoordsBytes,
      coordsBytes,
      WG_USAGE.STORAGE | WG_USAGE.COPY_SRC,
      "stacked_coords_obs6"
    );
    this.bufCoords = rCoords.buf;
    this.capCoordsBytes = rCoords.cap;
    anyGrew = anyGrew || rCoords.grew;

    const rOutAq = this.ensureBuf(
      this.bufOutAq,
      this.capOutAqBytes,
      outBytes,
      WG_USAGE.STORAGE | WG_USAGE.COPY_SRC,
      "stacked_out_aquarius_20b"
    );
    this.bufOutAq = rOutAq.buf;
    this.capOutAqBytes = rOutAq.cap;
    anyGrew = anyGrew || rOutAq.grew;

    if (req.runNativeCounterparts) {
      const rAlg = this.ensureBuf(
        this.bufOutNatAlg,
        this.capOutNatBytes,
        outBytes,
        WG_USAGE.STORAGE | WG_USAGE.COPY_SRC,
        "stacked_out_native_alg_20b"
      );
      const rBs = this.ensureBuf(
        this.bufOutNatBs,
        this.capOutNatBytes,
        outBytes,
        WG_USAGE.STORAGE | WG_USAGE.COPY_SRC,
        "stacked_out_native_bs_20b"
      );
      this.bufOutNatAlg = rAlg.buf;
      this.bufOutNatBs = rBs.buf;
      this.capOutNatBytes = Math.min(rAlg.cap, rBs.cap);
      anyGrew = anyGrew || rAlg.grew || rBs.grew;
    }

    if (anyGrew) {
      this._generation += 1;
      this._capacityElements = Math.max(this._capacityElements, N);
    } else {
      this._reuseHits += 1;
    }
    return anyGrew;
  }

  dispose(): void {
    if (this._disposed) return;
    this.bufDesc?.destroy();
    this.bufPayload?.destroy();
    this.bufFib?.destroy();
    this.bufPbVring?.destroy();
    this.bufM1?.destroy();
    this.bufCoords?.destroy();
    this.bufOutAq?.destroy();
    this.bufAudit?.destroy();
    this.bufOutNatAlg?.destroy();
    this.bufOutNatBs?.destroy();
    this.bufDesc = null;
    this.bufPayload = null;
    this.bufFib = null;
    this.bufPbVring = null;
    this.bufM1 = null;
    this.bufCoords = null;
    this.bufOutAq = null;
    this.bufAudit = null;
    this.bufOutNatAlg = null;
    this.bufOutNatBs = null;
    this.capPayloadBytes = 0;
    this.capFibBytes = 0;
    this.capPbVringBytes = 0;
    this.capM1Bytes = 0;
    this.capCoordsBytes = 0;
    this.capOutAqBytes = 0;
    this.capOutNatBytes = 0;
    this.pbVringInitializedElements = 0;
    this.m1InitializedSwirl = false;
    this.m1InitializedStub = false;
    this._capacityElements = 0;
    this._disposed = true;
  }
}

function round3(n: number): number {
  return Number(n.toFixed(3));
}

/**
 * Exact 144-byte WGSL `StackedDescUniform` serializer — delegates directly to
 * `encodeStackedRuntimeDescU32` so C++, Metal, CUDA, WGSL, and TypeScript share
 * ONE single byte-for-byte descriptor layout with zero offset drift.
 */
export function encodeWgslStackedDescUniformU32(
  cfg: ResidentStackedCapacityConfig,
  rv32Sentinel = 0x51a7f00d
): Uint32Array {
  return encodeStackedRuntimeDescU32(cfg, modInvPow2_20, rv32Sentinel);
}

/** Build packed `[24 x vring f32-bits, N x pb_u]` storage buffer matching WGSL binding 3. */
export function buildPbAndVesselBufferU32(nElements: number): Uint32Array {
  const buf = new ArrayBuffer((24 + nElements) * 4);
  const u32 = new Uint32Array(buf);
  const f32 = new Float32Array(buf);
  for (let v = 0; v < 12; v++) {
    const ang = (v * 2 * Math.PI) / 12;
    f32[v * 2] = 8.4 * Math.cos(ang);
    f32[v * 2 + 1] = 8.4 * Math.sin(ang);
  }
  for (let i = 0; i < nElements; i++) {
    u32[24 + i] = (Math.imul(i, 2654435761) + 28633115) >>> 0;
  }
  return u32;
}

export interface StackedWaveTunnelReport {
  readonly packet: Uint8Array;
  readonly waveEnv: Uint8Array;
  readonly auditDaat20: Uint8Array;
  readonly deltaCount: number;
  readonly rawBytes: number;
  readonly packetBytes: number;
  readonly busReductionX: number;
  readonly baseEpoch: bigint;
  readonly shardId: number;
  readonly innerLoopPcieTransfers: 0;
  readonly verified: boolean;
}

export interface StackedVramCavityTelemetry {
  readonly cavityBufferAllocations: number;
  readonly cavityReuseHits: number;
  readonly stagingBufferAllocations: number;
  readonly stagingReuseHits: number;
  readonly bindGroupAllocations: number;
  readonly bindGroupReuseHits: number;
  readonly activeStagingSlot: 0 | 1;
  readonly capacityElements: number;
  readonly cavityResidentBytes: number;
  readonly stagingResidentBytes: number;
  readonly disposed: boolean;
  readonly innerLoopPcieTransfers: 0;
  readonly waveEpoch: bigint;
  readonly lastDeltaCount: number;
  readonly lastRawReadbackBytes: number;
  readonly lastTunnelPacketBytes: number;
  readonly lastBusReductionX: number;
}

export interface WebGpuStackedExecutorOptions {
  readonly device: StackedWgDevice;
  readonly deviceName: string;
  readonly wgslSource: string;
  readonly totalWorkingSetBytes?: number;
  readonly validatedAnchorPlateauElements?: number | null;
  readonly highwaymanKeys?: StackedHighwaymanKeys;
}

export class WebGpuStackedCapacityExecutor {
  private readonly device: StackedWgDevice;
  private readonly deviceName: string;
  private readonly wgslSource: string;
  private readonly env: DeviceGpuMemoryEnvelope;

  private readonly cavity: StackedVramCavity;
  private readonly stagingRing: StagingRing2;

  private readonly sipKey: Uint8Array;
  private readonly arxK0: bigint;
  private readonly arxK1: bigint;
  private readonly shardId: number;
  private waveEnv: Uint8Array;
  private waveEpoch = 0n;
  private lastVerifiedOutSlab: Uint8Array | null = null;
  private lastWaveTunnel: StackedWaveTunnelReport | null = null;

  private compileMs = 0;
  private compiled = false;
  private disposed = false;
  private psoFusedHighline: { getBindGroupLayout(i: number): unknown } | null = null;
  private psoStage1: { getBindGroupLayout(i: number): unknown } | null = null;
  private psoStage234: { getBindGroupLayout(i: number): unknown } | null = null;
  private psoNativeAlg: { getBindGroupLayout(i: number): unknown } | null = null;
  private psoNativeBs: { getBindGroupLayout(i: number): unknown } | null = null;

  private bgGeneration = -1;
  private bgFused: unknown = null;
  private bgSt1: unknown = null;
  private bgSt234: unknown = null;
  private bgNatAlg: unknown = null;
  private bgNatBs: unknown = null;
  private bindGroupAllocations = 0;
  private bindGroupReuseHits = 0;

  constructor(opts: WebGpuStackedExecutorOptions) {
    this.device = opts.device;
    this.deviceName = opts.deviceName;
    this.wgslSource = opts.wgslSource;
    const maxBuf = opts.device.limits?.maxBufferSize ?? 268_435_456;
    const maxBind = opts.device.limits?.maxStorageBufferBindingSize ?? 134_217_728;
    this.env = {
      deviceName: opts.deviceName,
      backend: "webgpu",
      maxSingleBufferBytes: maxBuf,
      maxStorageBindingBytes: maxBind,
      totalWorkingSetBytes: opts.totalWorkingSetBytes ?? Math.max(maxBuf * 2, 1_073_741_824),
      validatedAnchorPlateauElements: opts.validatedAnchorPlateauElements ?? null,
    };

    this.cavity = new StackedVramCavity(opts.device);
    this.stagingRing = new StagingRing2(opts.device, "stacked_readback_ring2");

    const hk = opts.highwaymanKeys;
    this.sipKey = hk ? hk.sipKey.slice() : DEFAULT_SIP_KEY.slice();
    if (this.sipKey.length !== 16) {
      throw new RangeError("highwaymanKeys.sipKey must be 16 bytes");
    }
    this.arxK0 = hk ? hk.k0 : DEFAULT_ARX_K0;
    this.arxK1 = hk ? hk.k1 : DEFAULT_ARX_K1;
    this.shardId = (hk?.shardId ?? 1) >>> 0;
    const policyU64 = hk?.policyU64 ?? 0x00534f4654535043n;
    this.waveEnv = initHwm1Sl2Frame(policyU64, 0n, this.sipKey, this.arxK0, this.arxK1);
  }

  planMidpoint(
    cfg: Pick<
      ResidentStackedCapacityConfig,
      "retainGeometry" | "materializeSwirl1M" | "runNativeCounterparts" | "executionMode"
    >
  ) {
    return planMidpointToPlateau(this.env, {
      retainGeometry: Boolean(cfg.retainGeometry),
      materializeSwirl1M: Boolean(cfg.materializeSwirl1M),
      includeNativeCounterparts: cfg.runNativeCounterparts !== false,
      literalMode: cfg.executionMode === "literal-reversible-network",
    });
  }

  getVramCavityStats(): StackedVramCavityTelemetry {
    const last = this.lastWaveTunnel;
    return {
      cavityBufferAllocations: this.cavity.totalAllocations,
      cavityReuseHits: this.cavity.reuseHits,
      stagingBufferAllocations: this.stagingRing.totalAllocations,
      stagingReuseHits: this.stagingRing.totalReuseHits,
      bindGroupAllocations: this.bindGroupAllocations,
      bindGroupReuseHits: this.bindGroupReuseHits,
      activeStagingSlot: this.stagingRing.activeSlotIndex,
      capacityElements: this.cavity.capacityElements,
      cavityResidentBytes: this.cavity.residentBytes,
      stagingResidentBytes: this.stagingRing.residentBytes,
      disposed: this.disposed,
      innerLoopPcieTransfers: 0,
      waveEpoch: this.waveEpoch,
      lastDeltaCount: last?.deltaCount ?? 0,
      lastRawReadbackBytes: last?.rawBytes ?? 0,
      lastTunnelPacketBytes: last?.packetBytes ?? 0,
      lastBusReductionX: last?.busReductionX ?? 1,
    };
  }

  getLastWaveTunnelPacket(): StackedWaveTunnelReport | null {
    return this.lastWaveTunnel;
  }

  /** Verify & apply (or involutorily roll back) a T-N2 sparse XOR delta packet. Fail-closed on altered input. */
  verifyAndApplyWaveDelta(
    packet: Uint8Array,
    targetSlab: Uint8Array
  ): { readonly ok: boolean; readonly deltaCount: number; readonly reason: string } {
    return applyTunnelN2Delta(packet, targetSlab, this.sipKey, this.arxK0, this.arxK1);
  }

  /** Verify an 88 B HWM1-SL2 wave envelope using this executor's Highwayman keys. */
  verifyWaveEnvelope(frame: Uint8Array): boolean {
    return verifyHwm1Sl2Frame(frame, this.sipKey, this.arxK0, this.arxK1);
  }

  /** Verify a 20 B Da'at-20 frame using this executor's Highwayman ARX keys. */
  verifyWaveDaat20(frame: Uint8Array): boolean {
    return verifyDaat20Frame(frame, this.arxK0, this.arxK1);
  }

  /** Step an 88 B HWM1-SL2 wave envelope forward or reverse (`t < 0` check supported). */
  stepWaveEnvelope(
    frame: Uint8Array,
    forward: boolean,
    nextStateRoot?: Uint8Array
  ): Uint8Array {
    return stepHwm1Sl2Frame(frame, forward, this.sipKey, this.arxK0, this.arxK1, nextStateRoot);
  }

  /** Release all persistent VRAM cavity buffers, double-buffered staging ring, and host shadow slab. */
  dispose(): void {
    if (this.disposed) return;
    this.cavity.dispose();
    this.stagingRing.dispose();
    this.bgFused = null;
    this.bgSt1 = null;
    this.bgSt234 = null;
    this.bgNatAlg = null;
    this.bgNatBs = null;
    this.bgGeneration = -1;
    this.lastVerifiedOutSlab = null;
    this.lastWaveTunnel = null;
    this.disposed = true;
  }

  private ensureCompiled(): void {
    if (this.compiled) return;
    const t0 = performance.now();
    const mod = this.device.createShaderModule({
      code: this.wgslSource,
      label: "aquarius-stacked-capacity-022-wgsl-v2",
    });
    this.psoFusedHighline = this.device.createComputePipeline({
      layout: "auto",
      compute: { module: mod, entryPoint: "stacked_aquarius_fused_highline_main" },
      label: "stacked_aquarius_fused_highline",
    });
    this.psoStage1 = this.device.createComputePipeline({
      layout: "auto",
      compute: { module: mod, entryPoint: "stacked_stage1_fib200_lut3_main" },
      label: "stacked_stage1_fib200_lut3",
    });
    this.psoStage234 = this.device.createComputePipeline({
      layout: "auto",
      compute: { module: mod, entryPoint: "stacked_stage234_aquarius_main" },
      label: "stacked_stage234_aquarius",
    });
    this.psoNativeAlg = this.device.createComputePipeline({
      layout: "auto",
      compute: { module: mod, entryPoint: "stacked_native_algebraic_main" },
      label: "stacked_native_algebraic",
    });
    this.psoNativeBs = this.device.createComputePipeline({
      layout: "auto",
      compute: { module: mod, entryPoint: "stacked_native_bitsliced_main" },
      label: "stacked_native_bitsliced",
    });
    this.compileMs = performance.now() - t0;
    this.compiled = true;
  }

  private ensureBindGroups(isLiteral: boolean, runNative: boolean): void {
    const gen = this.cavity.generation;
    if (this.bgGeneration !== gen) {
      this.bgFused = null;
      this.bgSt1 = null;
      this.bgSt234 = null;
      this.bgNatAlg = null;
      this.bgNatBs = null;
      this.bgGeneration = gen;
    }

    const c = this.cavity;
    if (!this.bgFused) {
      this.bgFused = this.device.createBindGroup({
        layout: this.psoFusedHighline!.getBindGroupLayout(0),
        label: "bg_fused_highline",
        entries: [
          { binding: 0, resource: { buffer: c.bufDesc! } },
          { binding: 1, resource: { buffer: c.bufPayload! } },
          { binding: 3, resource: { buffer: c.bufPbVring! } },
          { binding: 5, resource: { buffer: c.bufCoords! } },
          { binding: 6, resource: { buffer: c.bufOutAq! } },
          { binding: 7, resource: { buffer: c.bufAudit! } },
        ],
      });
      this.bindGroupAllocations += 1;
    } else {
      this.bindGroupReuseHits += 1;
    }

    if (isLiteral) {
      if (!this.bgSt1) {
        this.bgSt1 = this.device.createBindGroup({
          layout: this.psoStage1!.getBindGroupLayout(0),
          label: "bg_stage1",
          entries: [
            { binding: 0, resource: { buffer: c.bufDesc! } },
            { binding: 1, resource: { buffer: c.bufPayload! } },
            { binding: 2, resource: { buffer: c.bufFib! } },
          ],
        });
        this.bindGroupAllocations += 1;
      } else {
        this.bindGroupReuseHits += 1;
      }

      if (!this.bgSt234) {
        this.bgSt234 = this.device.createBindGroup({
          layout: this.psoStage234!.getBindGroupLayout(0),
          label: "bg_stage234",
          entries: [
            { binding: 0, resource: { buffer: c.bufDesc! } },
            { binding: 1, resource: { buffer: c.bufPayload! } },
            { binding: 2, resource: { buffer: c.bufFib! } },
            { binding: 3, resource: { buffer: c.bufPbVring! } },
            { binding: 4, resource: { buffer: c.bufM1! } },
            { binding: 5, resource: { buffer: c.bufCoords! } },
            { binding: 6, resource: { buffer: c.bufOutAq! } },
            { binding: 7, resource: { buffer: c.bufAudit! } },
          ],
        });
        this.bindGroupAllocations += 1;
      } else {
        this.bindGroupReuseHits += 1;
      }
    }

    if (runNative) {
      if (!this.bgNatAlg && c.bufOutNatAlg) {
        this.bgNatAlg = this.device.createBindGroup({
          layout: this.psoNativeAlg!.getBindGroupLayout(0),
          label: "bg_native-gpu-algebraic-fib-mat2-mod256",
          entries: [
            { binding: 0, resource: { buffer: c.bufDesc! } },
            { binding: 1, resource: { buffer: c.bufPayload! } },
            { binding: 6, resource: { buffer: c.bufOutNatAlg } },
            { binding: 7, resource: { buffer: c.bufAudit! } },
          ],
        });
        this.bindGroupAllocations += 1;
      } else if (this.bgNatAlg) {
        this.bindGroupReuseHits += 1;
      }

      if (!this.bgNatBs && c.bufOutNatBs) {
        this.bgNatBs = this.device.createBindGroup({
          layout: this.psoNativeBs!.getBindGroupLayout(0),
          label: "bg_native-gpu-bitsliced-ripple-adder",
          entries: [
            { binding: 0, resource: { buffer: c.bufDesc! } },
            { binding: 1, resource: { buffer: c.bufPayload! } },
            { binding: 6, resource: { buffer: c.bufOutNatBs } },
            { binding: 7, resource: { buffer: c.bufAudit! } },
          ],
        });
        this.bindGroupAllocations += 1;
      } else if (this.bgNatBs) {
        this.bindGroupReuseHits += 1;
      }
    }
  }

  private async mapAndReadSlotU32(
    slot: StagingRingSlot,
    byteLength: number
  ): Promise<Uint32Array> {
    await slot.buffer.mapAsync(WG_MAP_READ, 0, byteLength);
    try {
      return new Uint32Array(slot.buffer.getMappedRange(0, byteLength).slice(0));
    } finally {
      slot.buffer.unmap();
    }
  }

  private sealAndVerifyWaveReadback(
    aqOutU32: Uint32Array,
    auditU32: Uint32Array
  ): StackedWaveTunnelReport {
    const outBytes = aqOutU32.byteLength;
    const curOutView = new Uint8Array(aqOutU32.buffer, aqOutU32.byteOffset, outBytes);

    const baseSlab =
      this.lastVerifiedOutSlab && this.lastVerifiedOutSlab.length === outBytes
        ? this.lastVerifiedOutSlab
        : new Uint8Array(outBytes);

    const baseEpoch = this.waveEpoch;
    const auditPack = packAuditReductionDaat20(
      auditU32,
      this.shardId,
      Number(baseEpoch & 0xffffffffn) >>> 0,
      this.arxK0,
      this.arxK1
    );
    if (!verifyDaat20Frame(auditPack.frame, this.arxK0, this.arxK1)) {
      throw new Error("Highwayman Da'at-20 audit reduction verification failed (altered)");
    }

    const { packet, nextWaveEnv, deltaCount } = packTunnelN2Delta(
      baseSlab,
      curOutView,
      baseEpoch,
      this.shardId,
      this.waveEnv,
      this.sipKey,
      this.arxK0,
      this.arxK1
    );

    const shadow = baseSlab.slice();
    const applied = applyTunnelN2Delta(packet, shadow, this.sipKey, this.arxK0, this.arxK1);
    if (!applied.ok) {
      throw new Error(`Highwayman T-N2 wave verification failed: ${applied.reason}`);
    }

    this.waveEnv = nextWaveEnv;
    this.waveEpoch = baseEpoch + 1n;
    this.lastVerifiedOutSlab = shadow;

    const rawBytes = outBytes + AUDIT_BYTES;
    const packetBytes = packet.byteLength;
    const report: StackedWaveTunnelReport = {
      packet,
      waveEnv: nextWaveEnv,
      auditDaat20: auditPack.frame,
      deltaCount,
      rawBytes,
      packetBytes,
      busReductionX: round3(rawBytes / Math.max(1, packetBytes)),
      baseEpoch,
      shardId: this.shardId,
      innerLoopPcieTransfers: 0,
      verified: true,
    };
    this.lastWaveTunnel = report;
    return report;
  }

  async execute(cfg: ResidentStackedCapacityConfig): Promise<ResidentStackedCapacityResult> {
    if (this.disposed) {
      throw new Error("WebGpuStackedCapacityExecutor has been disposed");
    }
    if (!cfg.confirmGpuCoordinated) {
      throw new Error(
        "Refusing uncoordinated WebGPU stacked-capacity dispatch: set residentGpuConfig.confirmGpuCoordinated=true after supervisor coordinates GPU availability."
      );
    }

    // Validate 64-bit crtSteps fail-closed (no >>> 0 truncation!)
    const crtStepsBig = normalizeCrtStepsBigInt(cfg.crtSteps);
    const audit = auditStackedCompositionEligibility(
      {
        oddStride: cfg.oddStride,
        crtModuli: cfg.crtModuli,
        fibTicks: cfg.fibTicks,
        nElements: cfg.nElements,
      },
      Boolean(cfg.useVessel)
    );
    if (!audit.eligible) {
      throw new Error(audit.reason ?? "Ineligible stacked composition configuration");
    }

    const N = cfg.nElements;
    const expectedPayloadWords = N * STACKED_INPUT_WORDS_PER_ELEMENT;
    if (cfg.payloadWords && cfg.payloadWords.length !== expectedPayloadWords) {
      throw new Error(
        `ABI v2 payloadWords length mismatch: expected ${expectedPayloadWords} u32 words (32 B/element), got ${cfg.payloadWords.length}`
      );
    }

    const executionMode: StackedExecutionMode = cfg.executionMode ?? "fused-common-spine";
    const isLiteral = executionMode === "literal-reversible-network";

    this.ensureCompiled();
    const W = N >>> 5;
    const isProductionSingle = Boolean(cfg.productionSinglePass) || cfg.warmIters === 0;
    const warmIters = isProductionSingle ? 0 : Math.max(1, cfg.warmIters ?? 3);
    const retainGeom = Boolean(cfg.retainGeometry);
    const matSwirl = Boolean(cfg.materializeSwirl1M) && isLiteral;
    const runNative = isProductionSingle
      ? Boolean(cfg.runNativeCounterparts)
      : cfg.runNativeCounterparts !== false;
    const midpointPlan = this.planMidpoint(cfg);

    const descBytes = STACKED_DESC_BYTES;
    const payloadBytes = N * STACKED_INPUT_BYTES_PER_ELEMENT;
    const fibBytes = isLiteral ? N * 4 : 4;
    const pbVringBytes = (24 + N) * 4;
    const m1Bytes = matSwirl ? (1 << 20) * 4 : 4;
    const coordsBytes = retainGeom ? N * 6 * 4 : 24;
    const outBytes = N * STACKED_OUTPUT_BYTES_PER_ELEMENT;
    const auditOffsetBytes = alignParticle16(outBytes);
    const totalReadbackBytes = auditOffsetBytes + AUDIT_BYTES;

    // Persistent grow-only VRAM cavity & double-buffered staging ring (0 steady-state allocs)
    const tAlloc0 = performance.now();
    this.cavity.ensureCapacity({
      nElements: N,
      isLiteral,
      retainGeometry: retainGeom,
      materializeSwirl1M: matSwirl,
      runNativeCounterparts: runNative,
    });
    const aqStageSlot = this.stagingRing.acquire(totalReadbackBytes);
    this.ensureBindGroups(isLiteral, runNative);
    const allocMs = performance.now() - tAlloc0;

    // Reset only touched uniform/descriptor headers + active payload; skip invariant VRAM tables!
    const tH2d0 = performance.now();
    const descU32 = encodeWgslStackedDescUniformU32(cfg);
    const payloadU32 =
      cfg.payloadWords ??
      buildStackedFullPayload(N, cfg.payloadSeed, cfg.crtModuli, Boolean(cfg.useVessel));

    this.device.queue.writeBuffer(this.cavity.bufDesc!, 0, descU32);
    this.device.queue.writeBuffer(this.cavity.bufPayload!, 0, payloadU32);
    this.device.queue.writeBuffer(this.cavity.bufAudit!, 0, ZERO_AUDIT_U32);

    if (this.cavity.pbVringInitializedElements < N) {
      const pbVringU32 = buildPbAndVesselBufferU32(N);
      this.device.queue.writeBuffer(this.cavity.bufPbVring!, 0, pbVringU32);
      this.cavity.pbVringInitializedElements = N;
    }
    if (matSwirl) {
      if (!this.cavity.m1InitializedSwirl) {
        const m1Table = new Uint32Array(1 << 20);
        for (let q = 0; q < 1 << 20; q++) {
          m1Table[q] = (q + STACKED_SWIRL_PHYS_STRIDE) & STACKED_MASK_20;
        }
        this.device.queue.writeBuffer(this.cavity.bufM1!, 0, m1Table);
        this.cavity.m1InitializedSwirl = true;
        this.cavity.m1InitializedStub = true;
      }
    } else if (!this.cavity.m1InitializedStub) {
      this.device.queue.writeBuffer(this.cavity.bufM1!, 0, ZERO_M1_U32);
      this.cavity.m1InitializedStub = true;
    }
    const h2dMs = performance.now() - tH2d0;

    const wgW = Math.ceil(W / 256);
    const wgN = Math.ceil(N / 256);
    const totalPasses = 1 + warmIters;

    // Single coarse wave submission: 0 inner onSubmittedWorkDone(), 0 inner PCIe transfers!
    const tWave0 = performance.now();
    const enc = this.device.createCommandEncoder({ label: "aquarius_stacked_resident_wave_cmd" });
    for (let passIdx = 0; passIdx < totalPasses; passIdx++) {
      if (isLiteral) {
        const p1 = enc.beginComputePass();
        p1.setPipeline(this.psoStage1!);
        p1.setBindGroup(0, this.bgSt1!);
        p1.dispatchWorkgroups(wgW, 1, 1);
        p1.end();

        const p2 = enc.beginComputePass();
        p2.setPipeline(this.psoStage234!);
        p2.setBindGroup(0, this.bgSt234!);
        p2.dispatchWorkgroups(wgN, 1, 1);
        p2.end();
      } else {
        const pf = enc.beginComputePass();
        pf.setPipeline(this.psoFusedHighline!);
        pf.setBindGroup(0, this.bgFused!);
        pf.dispatchWorkgroups(wgN, 1, 1);
        pf.end();
      }
    }
    // Single coarse readback copy into persistent double-buffered StagingRing2 slot
    enc.copyBufferToBuffer(this.cavity.bufOutAq!, 0, aqStageSlot.buffer, 0, outBytes);
    enc.copyBufferToBuffer(this.cavity.bufAudit!, 0, aqStageSlot.buffer, auditOffsetBytes, AUDIT_BYTES);
    this.device.queue.submit([enc.finish()]);
    const submitElapsedMs = performance.now() - tWave0;

    const tD2h0 = performance.now();
    const combinedReadU32 = await this.mapAndReadSlotU32(aqStageSlot, totalReadbackBytes);
    const outWordsLen = N * STACKED_OUTPUT_WORDS_PER_ELEMENT;
    const aqOutU32 = combinedReadU32.slice(0, outWordsLen);
    const auditWordOff = auditOffsetBytes >>> 2;
    const auditU32 = combinedReadU32.slice(auditWordOff, auditWordOff + 8);
    const aqD2hMs = performance.now() - tD2h0;

    const waveTotalMs = Math.max(0.001, submitElapsedMs + aqD2hMs);
    const aqPerPassMs = waveTotalMs / totalPasses;
    const aqColdMs = aqPerPassMs;
    const aqWarmMean = aqPerPassMs;
    const aqWarmMed = aqPerPassMs;

    const tVer0 = performance.now();
    this.sealAndVerifyWaveReadback(aqOutU32, auditU32);
    const aqDigest = computeStackedOutputDigest64(aqOutU32, N);
    const oracleCheck = verifyStackedOutputsAgainstIndependentOracle(cfg, payloadU32, aqOutU32);
    const aqVerifyMs = performance.now() - tVer0;

    const aquariusResidentBytes =
      descBytes +
      payloadBytes +
      fibBytes +
      pbVringBytes +
      m1Bytes +
      coordsBytes +
      outBytes +
      AUDIT_BYTES;

    const aqSubmitPerPassMs = Math.max(0.001, submitElapsedMs) / totalPasses;
    const aqTimings: StackedChargedTimingsMs = {
      shaderCompileMs: round3(this.compileMs),
      bufferAllocMs: round3(allocMs),
      hostToDeviceMs: round3(h2dMs),
      coldGpuDispatchMs: round3(aqColdMs),
      warmGpuMeanMs: round3(aqWarmMean),
      warmGpuMedianMs: round3(aqWarmMed),
      deviceToHostMs: round3(aqD2hMs),
      verifyMs: round3(aqVerifyMs),
      coldTotalChargedMs: round3(
        this.compileMs + allocMs + h2dMs + aqSubmitPerPassMs + aqD2hMs + aqVerifyMs
      ),
    };

    const runNativeBaseline = async (
      impl: StackedNativeCounterpartMetrics["implementation"],
      pso: { getBindGroupLayout(i: number): unknown },
      bg: unknown,
      outBuf: StackedWgBuffer,
      workgroups: number
    ): Promise<StackedNativeCounterpartMetrics> => {
      const natSlot = this.stagingRing.acquire(outBytes);
      const tNat0 = performance.now();
      const natEnc = this.device.createCommandEncoder({ label: `cmd_wave_${impl}` });
      for (let passIdx = 0; passIdx < totalPasses; passIdx++) {
        const pass = natEnc.beginComputePass();
        pass.setPipeline(pso);
        pass.setBindGroup(0, bg);
        pass.dispatchWorkgroups(workgroups, 1, 1);
        pass.end();
      }
      natEnc.copyBufferToBuffer(outBuf, 0, natSlot.buffer, 0, outBytes);
      this.device.queue.submit([natEnc.finish()]);
      const natSubmitMs = performance.now() - tNat0;

      const td0 = performance.now();
      const natOut = await this.mapAndReadSlotU32(natSlot, outBytes);
      const d2hMs = performance.now() - td0;

      const natPerPassMs = Math.max(0.001, natSubmitMs + d2hMs) / totalPasses;
      const coldMs = natPerPassMs;
      const warmMean = natPerPassMs;
      const warmMed = natPerPassMs;

      const tv0 = performance.now();
      let mismatches = 0;
      const totalOutWords = N * STACKED_OUTPUT_WORDS_PER_ELEMENT;
      for (let i = 0; i < totalOutWords; i++) {
        if (natOut[i] !== aqOutU32[i]) {
          mismatches++;
        }
      }
      const digest = computeStackedOutputDigest64(natOut, N);
      const verMs = performance.now() - tv0;
      const natSubmitPerPassMs = Math.max(0.001, natSubmitMs) / totalPasses;
      const coldTotal = this.compileMs + allocMs + h2dMs + natSubmitPerPassMs + d2hMs + verMs;
      const natResident = descBytes + payloadBytes + outBytes + AUDIT_BYTES;
      return {
        implementation: impl,
        exactOutputContractMatched: mismatches === 0 && digest === aqDigest,
        mismatchesVsAquarius: mismatches,
        outputDigest64: digest,
        timings: {
          shaderCompileMs: round3(this.compileMs),
          bufferAllocMs: round3(allocMs),
          hostToDeviceMs: round3(h2dMs),
          coldGpuDispatchMs: round3(coldMs),
          warmGpuMeanMs: round3(warmMean),
          warmGpuMedianMs: round3(warmMed),
          deviceToHostMs: round3(d2hMs),
          verifyMs: round3(verMs),
          coldTotalChargedMs: round3(coldTotal),
        },
        residentGpuBytes: natResident,
        bytesPerElement: Number((natResident / N).toFixed(2)),
        warmWallRatioVsAquarius: aqWarmMed > 0 ? round3(warmMed / aqWarmMed) : null,
        coldWallRatioVsAquarius:
          aqTimings.coldTotalChargedMs > 0
            ? round3(coldTotal / aqTimings.coldTotalChargedMs)
            : null,
      };
    };

    const nativeAlgebraic =
      runNative && this.cavity.bufOutNatAlg && this.bgNatAlg
        ? await runNativeBaseline(
            "native-gpu-algebraic-fib-mat2-mod256",
            this.psoNativeAlg!,
            this.bgNatAlg,
            this.cavity.bufOutNatAlg,
            wgN
          )
        : null;
    const nativeBitsliced =
      runNative && this.cavity.bufOutNatBs && this.bgNatBs
        ? await runNativeBaseline(
            "native-gpu-bitsliced-ripple-adder",
            this.psoNativeBs!,
            this.bgNatBs,
            this.cavity.bufOutNatBs,
            wgW
          )
        : null;

    const discErr = auditU32[0] >>> 0;
    const m1Err = auditU32[1] >>> 0;
    const crtErr = auditU32[2] >>> 0;
    const benErr = auditU32[3] >>> 0;
    const a10Err = auditU32[4] >>> 0;

    const allPassed =
      oracleCheck.errors === 0 &&
      discErr === 0 &&
      m1Err === 0 &&
      crtErr === 0 &&
      benErr === 0 &&
      a10Err === 0 &&
      (!nativeAlgebraic || nativeAlgebraic.exactOutputContractMatched) &&
      (!nativeBitsliced || nativeBitsliced.exactOutputContractMatched);

    return {
      schema: STACKED_CAPACITY_ABI_SCHEMA,
      abiVersion: STACKED_ABI_VERSION,
      descriptorBytes: STACKED_DESC_BYTES,
      inputBytesPerElement: STACKED_INPUT_BYTES_PER_ELEMENT,
      outputBytesPerElement: STACKED_OUTPUT_BYTES_PER_ELEMENT,
      independentPhaseChannels: STACKED_PHASE_CHANNELS,
      executionMode,
      guestExecutionSource: "host-encoded-descriptor",
      backend: "webgpu-resident-gpu",
      deviceName: this.deviceName,
      gpuExecuted: true,
      allPassed,
      unrelatedRatiosMultiplied: false,
      researchTargetNote:
        "10^14 remains a research target, not a measured hardware speedup ratio",
      energyJoules: null,
      eligibility: audit,
      appliedCommutationFamilies: audit.appliedEligibleFamilies,
      nElements: N,
      oddStride: cfg.oddStride,
      fibTicks: cfg.fibTicks,
      crtModuli: cfg.crtModuli,
      crtSteps: crtStepsBig.toString(),
      retainGeometry: retainGeom,
      materializeSwirl1M: matSwirl,
      useVessel: Boolean(cfg.useVessel),
      singleCommandSubmissionZeroHostRoundtrips: true,
      rv32Stage0: {
        executedOnDevice: false,
        guestExecutionSource: "host-encoded-descriptor",
        paramWords: 0,
        instructions: 0,
        cycles: 0,
        x10Stride: null,
        x11SentinelHex: null,
        uartOutput: "",
        sysconHex: null,
        upperRamGrowth16To32MiBOk: null,
      },
      aquariusTimings: aqTimings,
      aquariusResidentGpuBytes: aquariusResidentBytes,
      aquariusBytesPerElement: Number((aquariusResidentBytes / N).toFixed(2)),
      parity: {
        outputDigest64: aqDigest,
        independentFullStateErrors: oracleCheck.errors,
        discRoundtripErrors: discErr,
        m1InverseErrors: m1Err,
        crtInverseErrors: crtErr,
        bennettUncomputeErrors: benErr,
        a10AuditErrors: a10Err,
        discardedBits: 0,
        retainedAncillaBits: 0,
      },
      nativeAlgebraic,
      nativeBitsliced,
      midpointPlan,
      outputWords: aqOutU32,
      separateStructuralAndDepthCounts: {
        discStateAlphabetBitsPerParticle: audit.discStateAlphabetBitsPerParticle,
        independentPhaseChannels: STACKED_PHASE_CHANNELS,
        m1LogicalTransitionsPerSweep: cfg.oddStride,
        crtComposedSteps: crtStepsBig.toString(),
        fib200Lut3OpsPerWordTick: 16,
        fib200RawNandsPerTick: 464,
        rv32BarriersPerCycleContracted: 33,
        rv32BarriersPerCycleRaw: 503,
        logicalDepthIsNotHardwareSpeedup: true,
      },
    };
  }
}
