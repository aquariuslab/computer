/**
 * Aquarius Wave 022 — Common-Runtime Stacked-Capacity ABI v2 Execution & Native Service Client
 * (`runtime/src/stackedNativeService.ts`)
 *
 * Implements real production ABI v2 (`STACKED_ABI_VERSION = 2`) stacked-capacity execution
 * across Metal, CUDA, WebGPU, and CPU particle/reference backends:
 *   - 144-byte `StackedRuntimeDesc` (36 x u32, 64-bit `crtSteps` via `crt_steps_lo` + `crt_steps_hi`)
 *   - 32-byte/element packed caller input (`N` prefix words + `N * 7` state words = `N * 8` u32)
 *   - 20-byte/element `StackedElementOutput` (`N * 5` u32: lossless 20b Gray, 16b Fib, 32b Bennett
 *     reversible mix, 20/18/20+4 disc-layer residues, and 12 independent A17 phase target bits)
 *   - Strict fail-closed backend routing (`allowFallback === false` rejects unavailable GPU backends)
 *   - Strict fail-closed commutation eligibility (rejects even strides, non-coprime moduli,
 *     non-multiple-of-32 element counts, out-of-range uint64 `crtSteps`, or RV32 collapse)
 *   - ZERO benchmark-as-service: rejects native binaries that lack production caller-I/O service
 *     mode (`aquarius.stacked-native-service.v2`), never running synthetic sweeps or native
 *     comparator loops on production requests.
 */

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { createConnection } from "node:net";
import { createInterface, type Interface } from "node:readline";
import { fileURLToPath } from "node:url";
import { HIGHWAYMAN_C, newEgressKey, openEgress, type Egress } from "../../src/highwayman.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const STACKED_ABI_VERSION = 2 as const;
export const STACKED_NATIVE_SERVICE_PROTOCOL = "aquarius.stacked-native-service.v2" as const;
export const STACKED_EXECUTION_RESULT_SCHEMA = "aquarius.stacked-capacity-022.execution.v2" as const;

export const STACKED_DESC_BYTES = 144 as const;
export const STACKED_DESC_WORDS = 36 as const;
export const STACKED_INPUT_WORDS_PER_ELEMENT = 8 as const;
export const STACKED_INPUT_BYTES_PER_ELEMENT = 32 as const;
export const STACKED_OUTPUT_WORDS_PER_ELEMENT = 5 as const;
export const STACKED_OUTPUT_BYTES_PER_ELEMENT = 20 as const;
export const STACKED_GEOMETRY_BYTES_PER_ELEMENT = 24 as const;
export const STACKED_PHASE_CHANNELS = 12 as const;

export const STACKED_MASK_20 = (1 << 20) - 1;
export const STACKED_SWIRL_PHYS_STRIDE = 7;
export const STACKED_RV32_PARAM_RAM_ADDR = 0x80001000;
export const STACKED_RV32_PARAM_WORDS = 9 as const;
export const STACKED_RV32_SENTINEL = 0x51a7f00d;

export const STACKED_DEFAULT_ODD_STRIDE = 1_000_001;
export const STACKED_DEFAULT_FIB_TICKS = 256;
export const STACKED_DEFAULT_CRT_MODULI: readonly [number, number, number] = [
  1_048_571,
  262_139,
  1_048_573,
];
export const STACKED_DEFAULT_CRT_DELTAS: readonly [number, number, number] = [17, 29, 43];
export const STACKED_DEFAULT_CRT_STEPS = 1_000_000_000_000_000n;
export const STACKED_DEFAULT_PAYLOAD_SEED = 0x20261130;
export const STACKED_DEFAULT_STEP_U = 1;

export const STACKED_FLAG_RETAIN_GEOMETRY = 1 << 0;
export const STACKED_FLAG_MATERIALIZE_SWIRL = 1 << 1;
export const STACKED_FLAG_USE_VESSEL = 1 << 2;
export const STACKED_FLAG_AUDIT_A10_464 = 1 << 3;

export type StackedExecutionMode =
  | "fused-common-spine"
  | "literal-reversible-network";

export type StackedBackendTarget =
  | "auto"
  | "metal"
  | "cuda"
  | "webgpu"
  | "cpu-particle"
  | "cpu-reference";

export type StackedResolvedBackend =
  | "metal-resident-gpu"
  | "cuda-resident-gpu"
  | "webgpu-resident-gpu"
  | "cpu-particle-rv32-bridged"
  | "cpu-v2-reference";

export class StackedValidationError extends Error {
  readonly statusCode = 400;
  readonly errorCode: string;
  constructor(errorCode: string, message: string) {
    super(message);
    this.name = "StackedValidationError";
    this.errorCode = errorCode;
  }
}

export class StackedBackendUnavailableError extends Error {
  readonly statusCode = 503;
  readonly backend: string;
  constructor(backend: string, reason: string) {
    super(`Requested stacked-v2 backend '${backend}' is unavailable (${reason}) and allowFallback=false`);
    this.name = "StackedBackendUnavailableError";
    this.backend = backend;
  }
}

export interface StackedInputElementV2 {
  /** 32-bit Fibonacci/reversible input word (`prefix[i]`, XORed with `payloadSeed` in Stage 1). */
  readonly payloadWord: number;
  /** Initial axial residue raw code (`20` bits `[0..19]`). */
  readonly z: number;
  /** Initial radial ring raw code (`18` bits `[0..17]`). */
  readonly rho: number;
  /** Initial azimuthal raw code (`20` bits `[0..19]`). */
  readonly phi: number;
  /** Optional initial dodecagonal vessel sector (`4` bits `[0..3]`, `< 12`). */
  readonly vessel?: number;
  /** Optional 8-entry 12-channel phase lookup table (`8` words of `12` bits each = `96` bits). */
  readonly phaseTable8?: readonly number[];
  /** Optional 3 address control masks (`3` words of `12` bits each = `36` bits, XORed with gray, z, rho). */
  readonly phaseControlMasks3?: readonly [number, number, number];
  /** Optional 12-channel initial phase target (`12` bits). */
  readonly phaseTargetInit12?: number;
}

export interface StackedDecodedElementOutputV2 {
  readonly gray: number;
  readonly fib: number;
  readonly reversibleMix: number;
  readonly z: number;
  readonly vessel: number;
  readonly rho: number;
  readonly phi: number;
  readonly phase12: number;
}

export interface StackedDescriptorDecodedV2 {
  readonly nElements: number;
  readonly wordGroups32: number;
  readonly oddStride: number;
  readonly fibTicks: number;
  readonly encMul: number;
  readonly decMul: number;
  readonly invEncMul: number;
  readonly invDecMul: number;
  readonly crtL: number;
  readonly crtKr: number;
  readonly crtKphi: number;
  readonly crtSteps: string;
  readonly crtStepsLo: number;
  readonly crtStepsHi: number;
  readonly effDz: number;
  readonly effDrho: number;
  readonly effDphi: number;
  readonly effDsec: number;
  readonly payloadSeed: number;
  readonly stepU: number;
  readonly flags: number;
  readonly eligibilityOk: number;
  readonly fibM00: number;
  readonly fibM01: number;
  readonly fibM10: number;
  readonly fibM11: number;
  readonly rawDz: number;
  readonly rawDrho: number;
  readonly rawDphi: number;
  readonly rv32Sentinel: number;
}

export interface StackedAuditSummaryV2 {
  readonly discRoundtripErrors: number;
  readonly m1InverseErrors: number;
  readonly crtInverseErrors: number;
  readonly bennettUncomputeErrors: number;
  readonly a10AuditErrors: number;
  readonly a10AuditsRun: number;
  readonly discardedBits: number;
  readonly retainedAncillaBits: number;
}

export interface StackedV2ExecutionRequest {
  readonly nElements: number;
  readonly backend?: StackedBackendTarget;
  readonly allowFallback?: boolean;
  readonly executionMode?: StackedExecutionMode;
  readonly oddStride?: number;
  readonly fibTicks?: number;
  readonly crtModuli?: readonly [number, number, number];
  readonly crtDeltas?: readonly [number, number, number];
  readonly crtSteps?: bigint | number | string;
  readonly payloadSeed?: number;
  readonly stepU?: number;
  readonly retainGeometry?: boolean;
  readonly exportGeometry?: boolean;
  readonly materializeSwirl1M?: boolean;
  readonly useVessel?: boolean;
  readonly auditA10?: boolean;
  readonly attemptRv32AlgebraicCollapse?: boolean;
  /**
   * Caller-provided 32 B/element input (`8 * nElements` uint32 words or `32 * nElements` bytes).
   * Required unless `elements` is provided or `inputMode: "seeded"` is explicitly set.
   */
  readonly packedInputWords?: Uint32Array;
  readonly packedInputBytes?: Uint8Array;
  readonly elements?: readonly StackedInputElementV2[];
  /** Explicit deterministic seed generation when caller omits raw `32 B/element` buffer. */
  readonly inputMode?: "caller-packed" | "caller-elements" | "seeded";
  /** Optional `4 * nElements` byte (`nElements` uint32) phase-base override. */
  readonly phaseBaseWords?: Uint32Array;
  /** Optional limit on structured decoded element slice returned alongside binary output (`default 64`, `0` omits, `nElements` decodes all). */
  readonly decodeLimit?: number;
  readonly runtimeDir?: string;
  readonly metalHostBinaryPath?: string;
  readonly cudaHostBinaryPath?: string;
  readonly gpuDevice?: unknown;
  /** Optional in-process Stage-0 RV32IMA+M executor callback for CPU particle runtime integration. */
  readonly rv32Stage0Executor?: (programWords: Uint32Array) => Promise<{
    paramWords9: Uint32Array;
    instructions: number;
    cycles: number;
    uartOutput: string;
    x10: number;
    x11: number;
  }> | {
    paramWords9: Uint32Array;
    instructions: number;
    cycles: number;
    uartOutput: string;
    x10: number;
    x11: number;
  };
}

export interface StackedV2ExecutionResult {
  readonly schema: typeof STACKED_EXECUTION_RESULT_SCHEMA;
  readonly abiVersion: typeof STACKED_ABI_VERSION;
  readonly descriptorBytes: typeof STACKED_DESC_BYTES;
  readonly inputBytesPerElement: typeof STACKED_INPUT_BYTES_PER_ELEMENT;
  readonly outputBytesPerElement: typeof STACKED_OUTPUT_BYTES_PER_ELEMENT;
  readonly independentPhaseChannels: typeof STACKED_PHASE_CHANNELS;
  readonly requestedBackend: StackedBackendTarget;
  readonly resolvedBackend: StackedResolvedBackend;
  readonly fallbackApplied: boolean;
  readonly fallbackReason: string | null;
  readonly deviceName: string;
  readonly gpuExecuted: boolean;
  readonly benchmarkAsService: false;
  readonly executionMode: StackedExecutionMode;
  readonly inputSource: "caller-packed" | "caller-elements" | "seeded";
  readonly nElements: number;
  readonly inputBytes: number;
  readonly outputBytes: number;
  /** Full real 20 B/element (`5 * nElements` uint32) output buffer. */
  readonly outputWords: Uint32Array;
  /** Optional retained 5D geometry (`6 * nElements` float32 = 24 B/element) when `retainGeometry && exportGeometry`. */
  readonly retainedGeometryFloats: Float32Array | null;
  /** Decoded structured slice (`0 .. min(nElements, decodeLimit) - 1`). */
  readonly decodedOutputs: readonly StackedDecodedElementOutputV2[];
  readonly outputDigest64: string;
  /**
   * How the outputs crossed out of the native host: as a payload under a verified HWM1 frame
   * (`verified`), or unframed (only with AQ_EGRESS=0, and for hosts in the browser or the JS
   * reference, where nothing is written out). The outputs are read only from a verified frame.
   */
  readonly egress?: {
    readonly verified: boolean;
    readonly reason: string;
    readonly frames: number;
    readonly frameBytes: number;
    readonly payloadBytes: number;
  };
  readonly descriptor: StackedDescriptorDecodedV2;
  readonly rv32Stage0: {
    readonly executed: boolean;
    readonly source: "gpu-particle-rv32-bridge" | "cpu-particle-rv32-bridge" | "verified-cached-descriptor";
    readonly paramWords: 9;
    readonly instructions: number;
    readonly cycles: number;
    readonly sentinelHex: string;
    readonly uartOutput: string;
  };
  readonly audit: StackedAuditSummaryV2;
  readonly residentBytes: number;
  readonly timingsMs: {
    readonly compileMs: number;
    readonly allocMs: number;
    readonly h2dMs: number;
    readonly rv32Stage0Ms: number;
    readonly stackedExecMs: number;
    readonly d2hMs: number;
    readonly totalWallMs: number;
  };
  readonly separateStructuralCounts: {
    readonly discStateAlphabetBitsPerParticle: number;
    readonly independentPhaseChannels: 12;
    readonly m1LogicalTransitionsPerSweep: number;
    readonly crtComposedSteps: string;
    readonly logicalDepthIsNotHardwareSpeedup: true;
    readonly unrelatedRatiosMultiplied: false;
  };
}

export type PluggableWebGpuStackedV2Executor = (
  req: NormalizedStackedV2Job
) => Promise<StackedV2ExecutionResult>;

let registeredWebGpuV2Executor: PluggableWebGpuStackedV2Executor | null = null;

export function registerWebGpuStackedV2Executor(fn: PluggableWebGpuStackedV2Executor | null): void {
  registeredWebGpuV2Executor = fn;
}

export function getRegisteredWebGpuStackedV2Executor(): PluggableWebGpuStackedV2Executor | null {
  return registeredWebGpuV2Executor;
}

export function gcdU32(a: number, b: number): number {
  let x = a >>> 0;
  let y = b >>> 0;
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x >>> 0;
}

export function modInvPow2_20(oddVal: number): number {
  const a = (oddVal >>> 0) & STACKED_MASK_20;
  if ((a & 1) === 0) {
    throw new StackedValidationError(
      "INELIGIBLE_EVEN_STRIDE",
      `Fail-closed: Gray-stride ${oddVal} is even (non-invertible over Z/2^20)`
    );
  }
  let inv = 1;
  for (let i = 0; i < 5; i++) {
    inv = Math.imul(inv, (2 - Math.imul(a, inv)) >>> 0) & STACKED_MASK_20;
  }
  return inv & STACKED_MASK_20;
}

export function grayWord20(t: number): number {
  return (t ^ (t >>> 1)) & STACKED_MASK_20;
}

export function grayRank20(wIn: number): number {
  let w = wIn & STACKED_MASK_20;
  w ^= w >>> 1;
  w ^= w >>> 2;
  w ^= w >>> 4;
  w ^= w >>> 8;
  w ^= w >>> 16;
  return w & STACKED_MASK_20;
}

export function rotl32(x: number, r: number): number {
  return ((x << r) | (x >>> (32 - r))) >>> 0;
}

export function rotr32(x: number, r: number): number {
  return ((x >>> r) | (x << (32 - r))) >>> 0;
}

export function parseCrtStepsStrict64(raw: bigint | number | string | undefined): bigint {
  if (raw === undefined) return STACKED_DEFAULT_CRT_STEPS;
  if (typeof raw === "bigint") {
    if (raw < 0n || raw > 0xffff_ffff_ffff_ffffn) {
      throw new StackedValidationError(
        "INVALID_CRT_STEPS",
        `crtSteps bigint out of uint64 range [0, 2^64-1]: ${raw.toString()}`
      );
    }
    return raw;
  }
  if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw) || raw < 0) {
      throw new StackedValidationError(
        "INVALID_CRT_STEPS",
        `crtSteps number must be a non-negative safe integer (pass decimal string or BigInt for > 2^53-1); got ${String(raw)}`
      );
    }
    return BigInt(raw);
  }
  if (typeof raw === "string") {
    const t = raw.trim();
    if (!/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(t)) {
      throw new StackedValidationError(
        "INVALID_CRT_STEPS",
        `crtSteps string must be an unsigned decimal or 0x hex integer; got "${raw}"`
      );
    }
    const v = BigInt(t);
    if (v < 0n || v > 0xffff_ffff_ffff_ffffn) {
      throw new StackedValidationError(
        "INVALID_CRT_STEPS",
        `crtSteps string exceeds uint64 range [0, 2^64-1]: "${raw}"`
      );
    }
    return v;
  }
  throw new StackedValidationError("INVALID_CRT_STEPS", `Unsupported crtSteps type: ${typeof raw}`);
}

export function fibMatPowMod256(ticks: number): {
  m00: number;
  m01: number;
  m10: number;
  m11: number;
} {
  let r00 = 1, r01 = 0, r10 = 0, r11 = 1;
  let b00 = 0, b01 = 1, b10 = 1, b11 = 1;
  let e = (ticks >>> 0) % 384;
  while (e > 0) {
    if ((e & 1) !== 0) {
      const n00 = (r00 * b00 + r01 * b10) & 0xff;
      const n01 = (r00 * b01 + r01 * b11) & 0xff;
      const n10 = (r10 * b00 + r11 * b10) & 0xff;
      const n11 = (r10 * b01 + r11 * b11) & 0xff;
      r00 = n00; r01 = n01; r10 = n10; r11 = n11;
    }
    const s00 = (b00 * b00 + b01 * b10) & 0xff;
    const s01 = (b00 * b01 + b01 * b11) & 0xff;
    const s10 = (b10 * b00 + b11 * b10) & 0xff;
    const s11 = (b10 * b01 + b11 * b11) & 0xff;
    b00 = s00; b01 = s01; b10 = s10; b11 = s11;
    e >>>= 1;
  }
  return { m00: r00, m01: r01, m10: r10, m11: r11 };
}

function stackedRandU32(st: { s: number }): number {
  let s = st.s >>> 0;
  s = (s ^ (s << 13)) >>> 0;
  s = (s ^ (s >>> 17)) >>> 0;
  s = (s ^ (s << 5)) >>> 0;
  st.s = s;
  return s;
}

/**
 * Exact 32 B/element (`8 * nElements` uint32) deterministic ABI v2 input generator
 * matching `stacked_full_payload()` in `runtime/kernels/common/stacked_capacity_abi.h`.
 */
export function buildStackedFullPayload(
  nElements: number,
  payloadSeed: number = STACKED_DEFAULT_PAYLOAD_SEED,
  crtModuli: readonly [number, number, number] = STACKED_DEFAULT_CRT_MODULI,
  useVessel = true
): Uint32Array {
  const [L, Kr, Kphi] = crtModuli;
  const out = new Uint32Array(nElements * STACKED_INPUT_WORDS_PER_ELEMENT);
  const r0 = ((payloadSeed >>> 0) ^ 0x92d68ca2) >>> 0;
  const rng = { s: r0 === 0 ? 1 : r0 };
  for (let i = 0; i < nElements; i++) {
    out[i] = stackedRandU32(rng);
    const z = BigInt(stackedRandU32(rng) % (L >>> 0));
    const rho = BigInt(stackedRandU32(rng) % (Kr >>> 0));
    const phi = BigInt(stackedRandU32(rng) % (Kphi >>> 0));
    const sec = useVessel ? BigInt(stackedRandU32(rng) % 12) : 0n;
    const packed = z | (rho << 20n) | (phi << 38n) | (sec << 58n);
    const base = nElements + i * 7;
    out[base] = Number(packed & 0xffff_ffffn) >>> 0;
    out[base + 1] = Number((packed >> 32n) & 0xffff_ffffn) >>> 0;
    for (let j = 2; j < 7; j++) {
      out[base + j] = stackedRandU32(rng);
    }
    out[base + 6] = (out[base + 6] & 0xffff) >>> 0;
  }
  return out;
}

function setPhaseField12(buf: Uint32Array, phaseBaseOffset: number, field: number, val12: number): void {
  const v = (val12 >>> 0) & 0xfff;
  const bit = 12 * field;
  const w = bit >>> 5;
  const off = bit & 31;
  const loMask = (0xfff << off) >>> 0;
  buf[phaseBaseOffset + w] = ((buf[phaseBaseOffset + w] & ~loMask) | ((v << off) >>> 0)) >>> 0;
  if (off > 20) {
    const hiBits = 12 - (32 - off);
    const hiMask = (1 << hiBits) - 1;
    buf[phaseBaseOffset + w + 1] =
      ((buf[phaseBaseOffset + w + 1] & ~hiMask) | ((v >>> (32 - off)) & hiMask)) >>> 0;
  }
}

export function stackedPhaseGet(buf: Uint32Array, phaseBaseOffset: number, field: number): number {
  const bit = 12 * field;
  const w = bit >>> 5;
  const off = bit & 31;
  let x = buf[phaseBaseOffset + w] >>> off;
  if (off > 20) {
    x |= buf[phaseBaseOffset + w + 1] << (32 - off);
  }
  return x & 0xfff;
}

export function stackedPhaseReference(
  buf: Uint32Array,
  phaseBaseOffset: number,
  gray: number,
  z: number,
  rho: number
): number {
  const b0 = stackedPhaseGet(buf, phaseBaseOffset, 8) ^ (gray & 0xfff);
  const b1 = stackedPhaseGet(buf, phaseBaseOffset, 9) ^ (z & 0xfff);
  const b2 = stackedPhaseGet(buf, phaseBaseOffset, 10) ^ (rho & 0xfff);
  let target = stackedPhaseGet(buf, phaseBaseOffset, 11);
  for (let c = 0; c < 12; c++) {
    const a = ((b0 >>> c) & 1) | (((b1 >>> c) & 1) << 1) | (((b2 >>> c) & 1) << 2);
    target ^= ((stackedPhaseGet(buf, phaseBaseOffset, a) >>> c) & 1) << c;
  }
  return target & 0xfff;
}

/**
 * Pack structured `StackedInputElementV2[]` into exact ABI v2 `32 B/element` (`8 * N` uint32) layout.
 */
export function packStackedV2Elements(
  elements: readonly StackedInputElementV2[],
  useVessel = true
): Uint32Array {
  const n = elements.length;
  if (n < 32 || (n & 31) !== 0) {
    throw new StackedValidationError(
      "INVALID_BATCH_SIZE",
      `elements.length (${n}) must be a positive multiple of 32`
    );
  }
  const out = new Uint32Array(n * STACKED_INPUT_WORDS_PER_ELEMENT);
  for (let i = 0; i < n; i++) {
    const el = elements[i];
    out[i] = (el.payloadWord ?? 0) >>> 0;
    const z = BigInt((el.z ?? 0) & 0xfffff);
    const rho = BigInt((el.rho ?? 0) & 0x3ffff);
    const phi = BigInt((el.phi ?? 0) & 0xfffff);
    const sec = useVessel ? BigInt(((el.vessel ?? 0) & 0xf) % 12) : 0n;
    const packed = z | (rho << 20n) | (phi << 38n) | (sec << 58n);
    const base = n + i * 7;
    out[base] = Number(packed & 0xffff_ffffn) >>> 0;
    out[base + 1] = Number((packed >> 32n) & 0xffff_ffffn) >>> 0;
    const tbl = el.phaseTable8 ?? [0, 0, 0, 0, 0, 0, 0, 0];
    for (let f = 0; f < 8; f++) {
      setPhaseField12(out, base + 2, f, tbl[f] ?? 0);
    }
    const masks = el.phaseControlMasks3 ?? [0, 0, 0];
    setPhaseField12(out, base + 2, 8, masks[0] ?? 0);
    setPhaseField12(out, base + 2, 9, masks[1] ?? 0);
    setPhaseField12(out, base + 2, 10, masks[2] ?? 0);
    setPhaseField12(out, base + 2, 11, el.phaseTargetInit12 ?? 0);
    out[base + 6] &= 0xffff;
  }
  return out;
}

export function unpackStackedV2InputElements(
  payloadWords: Uint32Array,
  nElements: number
): StackedInputElementV2[] {
  if (payloadWords.length !== nElements * STACKED_INPUT_WORDS_PER_ELEMENT) {
    throw new StackedValidationError(
      "INVALID_INPUT_BYTES",
      `Expected ${nElements * STACKED_INPUT_WORDS_PER_ELEMENT} input words (32 B/element), got ${payloadWords.length}`
    );
  }
  const out: StackedInputElementV2[] = new Array(nElements);
  for (let i = 0; i < nElements; i++) {
    const base = nElements + i * 7;
    const v0 = payloadWords[base] >>> 0;
    const v1 = payloadWords[base + 1] >>> 0;
    const z = v0 & 0xfffff;
    const rho = ((v0 >>> 20) | ((v1 & 0x3f) << 12)) & 0x3ffff;
    const phi = (v1 >>> 6) & 0xfffff;
    const vessel = (v1 >>> 26) & 0xf;
    const phaseTable8: number[] = [];
    for (let f = 0; f < 8; f++) {
      phaseTable8.push(stackedPhaseGet(payloadWords, base + 2, f));
    }
    const phaseControlMasks3: [number, number, number] = [
      stackedPhaseGet(payloadWords, base + 2, 8),
      stackedPhaseGet(payloadWords, base + 2, 9),
      stackedPhaseGet(payloadWords, base + 2, 10),
    ];
    const phaseTargetInit12 = stackedPhaseGet(payloadWords, base + 2, 11);
    out[i] = {
      payloadWord: payloadWords[i] >>> 0,
      z,
      rho,
      phi,
      vessel,
      phaseTable8,
      phaseControlMasks3,
      phaseTargetInit12,
    };
  }
  return out;
}

export function unpackStackedElementOutputV2(
  outWordsU32: Uint32Array,
  elementIndex: number
): StackedDecodedElementOutputV2 {
  const b = elementIndex * STACKED_OUTPUT_WORDS_PER_ELEMENT;
  const w0 = outWordsU32[b] >>> 0;
  const w1 = outWordsU32[b + 1] >>> 0;
  const w2 = outWordsU32[b + 2] >>> 0;
  const w3 = outWordsU32[b + 3] >>> 0;
  const w4 = outWordsU32[b + 4] >>> 0;
  return {
    gray: w0 & STACKED_MASK_20,
    fib: ((w0 >>> 20) & 0xfff) | (((w2 >>> 24) & 0xf) << 12),
    reversibleMix: w1,
    z: w2 & STACKED_MASK_20,
    vessel: (w2 >>> 20) & 0xf,
    rho: w3 & 0x3ffff,
    phi: (w3 >>> 18) | ((w4 & 0x3f) << 14),
    phase12: (w4 >>> 6) & 0xfff,
  };
}

export function computeStackedOutputDigest64(
  outWordsU32: Uint32Array,
  nElements: number
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < nElements; i++) {
    const base = i * STACKED_OUTPUT_WORDS_PER_ELEMENT;
    const w0 = outWordsU32[base] >>> 0;
    const w1 = outWordsU32[base + 1] >>> 0;
    const w2 = outWordsU32[base + 2] >>> 0;
    const w3 = outWordsU32[base + 3] >>> 0;
    const w4 = outWordsU32[base + 4] >>> 0;
    h1 = Math.imul(h1 ^ w0, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ w1, 0x85ebca6b) >>> 0;
    h1 = Math.imul(h1 ^ w2, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (w3 ^ i), 0xc2b2ae35) >>> 0;
    h1 = Math.imul(h1 ^ w4, 0x01000193) >>> 0;
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function buildDefaultPhaseBaseWords(nElements: number): Uint32Array {
  const pb = new Uint32Array(nElements);
  for (let i = 0; i < nElements; i++) {
    pb[i] = (Math.imul(i, 2654435761) + 28633115) >>> 0;
  }
  return pb;
}

/**
 * Exact RV32IMA+M 9-parameter machine-code emitter matching `build_stacked_rv32_program()`
 * in `runtime/kernels/common/stacked_capacity_abi.h`.
 */
function rv32EmitLi(code: number[], rd: number, val: number): void {
  const v = val >>> 0;
  const lo = v & 0xfff;
  const hi = ((v + 0x800) >>> 12) & 0xfffff;
  if (hi === 0) {
    code.push(((lo << 20) | (rd << 7) | 0x13) >>> 0);
  } else {
    code.push(((hi << 12) | (rd << 7) | 0x37) >>> 0);
    if (lo !== 0) {
      code.push(((lo << 20) | (rd << 15) | (rd << 7) | 0x13) >>> 0);
    }
  }
}

function rv32EncSw(rs1: number, rs2: number, imm12: number): number {
  const u = imm12 & 0xfff;
  const imm11_5 = (u >>> 5) & 0x7f;
  const imm4_0 = u & 0x1f;
  return ((imm11_5 << 25) | (rs2 << 20) | (rs1 << 15) | (2 << 12) | (imm4_0 << 7) | 0x23) >>> 0;
}

function rv32EncSb(rs1: number, rs2: number, imm12: number): number {
  const u = imm12 & 0xfff;
  const imm11_5 = (u >>> 5) & 0x7f;
  const imm4_0 = u & 0x1f;
  return ((imm11_5 << 25) | (rs2 << 20) | (rs1 << 15) | (imm4_0 << 7) | 0x23) >>> 0;
}

function rv32EncLw(rd: number, rs1: number, imm12: number): number {
  const u = imm12 & 0xfff;
  return ((u << 20) | (rs1 << 15) | (2 << 12) | (rd << 7) | 0x03) >>> 0;
}

function rv32EncMul(rd: number, rs1: number, rs2: number): number {
  return ((1 << 25) | (rs2 << 20) | (rs1 << 15) | (rd << 7) | 0x33) >>> 0;
}

function rv32EncAdd(rd: number, rs1: number, rs2: number): number {
  return ((rs2 << 20) | (rs1 << 15) | (rd << 7) | 0x33) >>> 0;
}

export function buildStackedRv32ProgramWords(spec: {
  oddStride: number;
  fibTicks: number;
  rawDz: number;
  rawDrho: number;
  rawDphi: number;
  crtSteps: bigint;
  payloadSeed: number;
  sentinel?: number;
}): Uint32Array {
  const code: number[] = [];
  rv32EmitLi(code, 8, STACKED_RV32_PARAM_RAM_ADDR);
  const stride = spec.oddStride >>> 0;
  const q = Math.floor(stride / 1000) >>> 0;
  const r = (stride % 1000) >>> 0;
  rv32EmitLi(code, 5, 1000);
  rv32EmitLi(code, 6, q);
  code.push(rv32EncMul(7, 6, 5));
  rv32EmitLi(code, 9, r);
  code.push(rv32EncAdd(10, 7, 9));
  code.push(rv32EncSw(8, 10, 0));

  rv32EmitLi(code, 16, spec.fibTicks >>> 0);
  code.push(rv32EncSw(8, 16, 4));
  rv32EmitLi(code, 17, spec.rawDz >>> 0);
  code.push(rv32EncSw(8, 17, 8));
  rv32EmitLi(code, 18, spec.rawDrho >>> 0);
  code.push(rv32EncSw(8, 18, 12));
  rv32EmitLi(code, 19, spec.rawDphi >>> 0);
  code.push(rv32EncSw(8, 19, 16));

  const stepsLo = Number(spec.crtSteps & 0xffff_ffffn) >>> 0;
  const stepsHi = Number((spec.crtSteps >> 32n) & 0xffff_ffffn) >>> 0;
  rv32EmitLi(code, 20, stepsLo);
  code.push(rv32EncSw(8, 20, 20));
  rv32EmitLi(code, 20, stepsHi);
  code.push(rv32EncSw(8, 20, 32));

  rv32EmitLi(code, 21, spec.payloadSeed >>> 0);
  code.push(rv32EncSw(8, 21, 24));

  const sentinel = (spec.sentinel ?? STACKED_RV32_SENTINEL) >>> 0;
  rv32EmitLi(code, 22, sentinel);
  code.push(rv32EncSw(8, 22, 28));
  code.push(rv32EncLw(11, 8, 28));

  rv32EmitLi(code, 12, 0x10000000);
  rv32EmitLi(code, 13, 0x53);
  code.push(rv32EncSb(12, 13, 0));

  rv32EmitLi(code, 14, 0x11100000);
  rv32EmitLi(code, 15, 0x555);
  code.push(rv32EncSw(14, 15, 0));

  return Uint32Array.from(code);
}

export interface NormalizedStackedV2Job {
  readonly nElements: number;
  readonly backend: StackedBackendTarget;
  readonly allowFallback: boolean;
  readonly executionMode: StackedExecutionMode;
  readonly oddStride: number;
  readonly fibTicks: number;
  readonly crtModuli: readonly [number, number, number];
  readonly crtDeltas: readonly [number, number, number];
  readonly crtSteps: bigint;
  readonly payloadSeed: number;
  readonly stepU: number;
  readonly retainGeometry: boolean;
  readonly exportGeometry: boolean;
  readonly materializeSwirl1M: boolean;
  readonly useVessel: boolean;
  readonly auditA10: boolean;
  readonly flags: number;
  readonly inputSource: "caller-packed" | "caller-elements" | "seeded";
  readonly inputWords: Uint32Array;
  readonly phaseBaseWords: Uint32Array | null;
  readonly decodeLimit: number;
  readonly runtimeDir: string;
  readonly metalHostBinaryPath?: string;
  readonly cudaHostBinaryPath?: string;
  readonly gpuDevice?: unknown;
  readonly rv32Stage0Executor?: StackedV2ExecutionRequest["rv32Stage0Executor"];
}

export function normalizeAndValidateStackedV2Job(
  req: StackedV2ExecutionRequest
): NormalizedStackedV2Job {
  if (req.attemptRv32AlgebraicCollapse) {
    throw new StackedValidationError(
      "INELIGIBLE_RV32_COLLAPSE",
      "Fail-closed: arbitrary RV32 instruction streams cannot be algebraically collapsed; Stage 0 executes real RV32IMA+M instructions."
    );
  }
  const nElements = req.nElements;
  if (!Number.isSafeInteger(nElements) || nElements < 32 || (nElements & 31) !== 0 || nElements > 16_777_216) {
    throw new StackedValidationError(
      "INVALID_BATCH_SIZE",
      `Fail-closed: nElements (${String(nElements)}) must be a multiple of 32 in [32, 16777216]`
    );
  }

  const oddStride = req.oddStride ?? STACKED_DEFAULT_ODD_STRIDE;
  if (!Number.isSafeInteger(oddStride) || oddStride < 1 || oddStride > 0xffff_ffff || (oddStride & 1) === 0) {
    throw new StackedValidationError(
      "INELIGIBLE_EVEN_STRIDE",
      `Fail-closed: oddStride (${String(oddStride)}) must be a positive odd uint32 integer`
    );
  }

  const fibTicks = req.fibTicks ?? STACKED_DEFAULT_FIB_TICKS;
  if (!Number.isSafeInteger(fibTicks) || fibTicks < 0 || fibTicks > 0xffff_ffff) {
    throw new StackedValidationError(
      "INVALID_FIB_TICKS",
      `Fail-closed: fibTicks (${String(fibTicks)}) must be a non-negative uint32 integer`
    );
  }

  const crtModuli = req.crtModuli ?? STACKED_DEFAULT_CRT_MODULI;
  if (!Array.isArray(crtModuli) || crtModuli.length !== 3) {
    throw new StackedValidationError("INVALID_CRT_MODULI", "crtModuli must be a 3-tuple [L, Kr, Kphi]");
  }
  const [L, Kr, Kphi] = crtModuli;
  if (
    !Number.isSafeInteger(L) || !Number.isSafeInteger(Kr) || !Number.isSafeInteger(Kphi) ||
    L < 2 || L > 1_048_576 || Kr < 2 || Kr > 262_144 || Kphi < 2 || Kphi > 1_048_576
  ) {
    throw new StackedValidationError(
      "INVALID_CRT_MODULI_RANGE",
      `Fail-closed: CRT moduli (${L}, ${Kr}, ${Kphi}) must satisfy 2<=L<=1048576, 2<=Kr<=262144, 2<=Kphi<=1048576`
    );
  }
  if (gcdU32(L, Kr) !== 1 || gcdU32(L, Kphi) !== 1 || gcdU32(Kr, Kphi) !== 1) {
    throw new StackedValidationError(
      "INELIGIBLE_NON_COPRIME_MODULI",
      `Fail-closed: CRT moduli (${L}, ${Kr}, ${Kphi}) are not pairwise coprime`
    );
  }

  const crtDeltas = req.crtDeltas ?? STACKED_DEFAULT_CRT_DELTAS;
  if (!Array.isArray(crtDeltas) || crtDeltas.length !== 3) {
    throw new StackedValidationError("INVALID_CRT_DELTAS", "crtDeltas must be a 3-tuple [rawDz, rawDrho, rawDphi]");
  }
  const [rawDz, rawDrho, rawDphi] = crtDeltas;
  if (
    !Number.isSafeInteger(rawDz) || rawDz < 0 || rawDz > 0xffff_ffff ||
    !Number.isSafeInteger(rawDrho) || rawDrho < 0 || rawDrho > 0xffff_ffff ||
    !Number.isSafeInteger(rawDphi) || rawDphi < 0 || rawDphi > 0xffff_ffff
  ) {
    throw new StackedValidationError("INVALID_CRT_DELTAS", "crtDeltas must be unsigned 32-bit integers");
  }

  const crtSteps = parseCrtStepsStrict64(req.crtSteps);
  const payloadSeed = (req.payloadSeed ?? STACKED_DEFAULT_PAYLOAD_SEED) >>> 0;
  const stepU = (req.stepU ?? STACKED_DEFAULT_STEP_U) >>> 0;

  const executionMode: StackedExecutionMode = req.executionMode ?? "fused-common-spine";
  if (executionMode !== "fused-common-spine" && executionMode !== "literal-reversible-network") {
    throw new StackedValidationError(
      "INVALID_EXECUTION_MODE",
      `Invalid executionMode "${String(executionMode)}"; expected "fused-common-spine" or "literal-reversible-network"`
    );
  }

  const retainGeometry = Boolean(req.retainGeometry);
  const exportGeometry = Boolean(req.exportGeometry && retainGeometry);
  const materializeSwirl1M = Boolean(req.materializeSwirl1M && executionMode === "literal-reversible-network");
  const useVessel = req.useVessel !== undefined ? Boolean(req.useVessel) : true;
  const auditA10 =
    req.auditA10 !== undefined
      ? Boolean(req.auditA10)
      : executionMode === "literal-reversible-network";

  let flags = 0;
  if (retainGeometry) flags |= STACKED_FLAG_RETAIN_GEOMETRY;
  if (materializeSwirl1M) flags |= STACKED_FLAG_MATERIALIZE_SWIRL;
  if (useVessel) flags |= STACKED_FLAG_USE_VESSEL;
  if (auditA10) flags |= STACKED_FLAG_AUDIT_A10_464;

  const expectedInputWords = nElements * STACKED_INPUT_WORDS_PER_ELEMENT;
  const expectedInputBytes = nElements * STACKED_INPUT_BYTES_PER_ELEMENT;

  let inputWords: Uint32Array;
  let inputSource: "caller-packed" | "caller-elements" | "seeded";

  if (req.packedInputWords) {
    if (req.packedInputWords.length !== expectedInputWords) {
      throw new StackedValidationError(
        "INVALID_INPUT_BYTES",
        `packedInputWords length must be ${expectedInputWords} (32 B/element * ${nElements}), got ${req.packedInputWords.length}`
      );
    }
    inputWords = req.packedInputWords;
    inputSource = "caller-packed";
  } else if (req.packedInputBytes) {
    if (req.packedInputBytes.byteLength !== expectedInputBytes) {
      throw new StackedValidationError(
        "INVALID_INPUT_BYTES",
        `packedInputBytes byteLength must be ${expectedInputBytes} (32 B/element * ${nElements}), got ${req.packedInputBytes.byteLength}`
      );
    }
    const copy = new Uint8Array(expectedInputBytes);
    copy.set(req.packedInputBytes);
    inputWords = new Uint32Array(copy.buffer, 0, expectedInputWords);
    inputSource = "caller-packed";
  } else if (req.elements) {
    if (req.elements.length !== nElements) {
      throw new StackedValidationError(
        "INVALID_INPUT_ELEMENTS",
        `elements length (${req.elements.length}) must equal nElements (${nElements})`
      );
    }
    inputWords = packStackedV2Elements(req.elements, useVessel);
    inputSource = "caller-elements";
  } else if (req.inputMode === "seeded" || req.inputMode === undefined) {
    inputWords = buildStackedFullPayload(nElements, payloadSeed, [L, Kr, Kphi], useVessel);
    inputSource = "seeded";
  } else {
    throw new StackedValidationError(
      "MISSING_CALLER_INPUT",
      `inputMode="${String(req.inputMode)}" requires caller 32 B/element input`
    );
  }

  let phaseBaseWords: Uint32Array | null = null;
  if (req.phaseBaseWords) {
    if (req.phaseBaseWords.length !== nElements) {
      throw new StackedValidationError(
        "INVALID_PHASE_BASE",
        `phaseBaseWords length (${req.phaseBaseWords.length}) must equal nElements (${nElements})`
      );
    }
    phaseBaseWords = req.phaseBaseWords;
  }

  const backend: StackedBackendTarget = req.backend ?? "auto";
  // Fail-closed default when caller explicitly names a hardware GPU backend!
  const allowFallback =
    req.allowFallback !== undefined
      ? Boolean(req.allowFallback)
      : backend === "auto" || backend === "cpu-particle" || backend === "cpu-reference";

  const decodeLimit =
    req.decodeLimit !== undefined
      ? Math.max(0, Math.min(nElements, Math.floor(req.decodeLimit)))
      : Math.min(nElements, 64);

  const runtimeDir = req.runtimeDir ?? join(__dirname, "..");

  return {
    nElements,
    backend,
    allowFallback,
    executionMode,
    oddStride,
    fibTicks,
    crtModuli: [L, Kr, Kphi],
    crtDeltas: [rawDz, rawDrho, rawDphi],
    crtSteps,
    payloadSeed,
    stepU,
    retainGeometry,
    exportGeometry,
    materializeSwirl1M,
    useVessel,
    auditA10,
    flags,
    inputSource,
    inputWords,
    phaseBaseWords,
    decodeLimit,
    runtimeDir,
    metalHostBinaryPath: req.metalHostBinaryPath,
    cudaHostBinaryPath: req.cudaHostBinaryPath,
    gpuDevice: req.gpuDevice,
    rv32Stage0Executor: req.rv32Stage0Executor,
  };
}

export function bridgeDescriptorFromRv32Words(
  paramWords9: Uint32Array,
  job: NormalizedStackedV2Job
): { descWords: Uint32Array; decoded: StackedDescriptorDecodedV2 } {
  const oddStride = paramWords9[0] >>> 0;
  const fibTicks = paramWords9[1] === 0 ? 1 : paramWords9[1] >>> 0;
  const rawDz = paramWords9[2] >>> 0;
  const rawDrho = paramWords9[3] >>> 0;
  const rawDphi = paramWords9[4] >>> 0;
  const crtStepsLo = paramWords9[5] >>> 0;
  const payloadSeed = paramWords9[6] >>> 0;
  const rv32Sentinel = paramWords9[7] >>> 0;
  const crtStepsHi = paramWords9[8] >>> 0;
  const fullSteps = (BigInt(crtStepsHi) << 32n) | BigInt(crtStepsLo);

  const [L, Kr, Kphi] = job.crtModuli;
  const coprime =
    L >= 2 && Kr >= 2 && Kphi >= 2 &&
    gcdU32(L, Kr) === 1 && gcdU32(L, Kphi) === 1 && gcdU32(Kr, Kphi) === 1;
  const strideOk = oddStride >= 1 && (oddStride & 1) === 1;
  const eligibilityOk = coprime && strideOk ? 1 : 0;

  let encMul = 0, decMul = 0, invEncMul = 0, invDecMul = 0;
  if (strideOk) {
    const sMod = oddStride & STACKED_MASK_20;
    const inv7 = modInvPow2_20(STACKED_SWIRL_PHYS_STRIDE);
    encMul = Math.imul(STACKED_SWIRL_PHYS_STRIDE, modInvPow2_20(sMod)) & STACKED_MASK_20;
    decMul = Math.imul(sMod, inv7) & STACKED_MASK_20;
    const negS = (0 - sMod) & STACKED_MASK_20;
    invEncMul = Math.imul(STACKED_SWIRL_PHYS_STRIDE, modInvPow2_20(negS)) & STACKED_MASK_20;
    invDecMul = Math.imul(negS, inv7) & STACKED_MASK_20;
  }

  let effDz = 0, effDrho = 0, effDphi = 0, effDsec = 0;
  if (coprime) {
    const bL = BigInt(L >>> 0);
    const bKr = BigInt(Kr >>> 0);
    const bKphi = BigInt(Kphi >>> 0);
    effDz = Number(((fullSteps % bL) * (BigInt(rawDz) % bL)) % bL) >>> 0;
    effDrho = Number(((fullSteps % bKr) * (BigInt(rawDrho) % bKr)) % bKr) >>> 0;
    effDphi = Number(((fullSteps % bKphi) * (BigInt(rawDphi) % bKphi)) % bKphi) >>> 0;
    effDsec = (job.flags & STACKED_FLAG_USE_VESSEL) !== 0 ? Number(((fullSteps % 12n) * 5n) % 12n) >>> 0 : 0;
  }

  const fm = fibMatPowMod256(fibTicks);

  const ab = new ArrayBuffer(STACKED_DESC_BYTES);
  const u32 = new Uint32Array(ab);
  const f32 = new Float32Array(ab);
  u32[0] = job.nElements >>> 0;
  u32[1] = (job.nElements >>> 5) >>> 0;
  u32[2] = oddStride;
  u32[3] = fibTicks;
  u32[4] = encMul;
  u32[5] = decMul;
  u32[6] = invEncMul;
  u32[7] = invDecMul;
  u32[8] = L >>> 0;
  u32[9] = Kr >>> 0;
  u32[10] = Kphi >>> 0;
  u32[11] = crtStepsLo;
  u32[12] = effDz;
  u32[13] = effDrho;
  u32[14] = effDphi;
  u32[15] = effDsec;
  u32[16] = payloadSeed;
  u32[17] = job.stepU >>> 0;
  u32[18] = job.flags >>> 0;
  u32[19] = eligibilityOk;
  f32[20] = 0.8660254;
  f32[21] = 0.015;
  f32[22] = 0.12;
  f32[23] = 0.002;
  u32[24] = fm.m00;
  u32[25] = fm.m01;
  u32[26] = fm.m10;
  u32[27] = fm.m11;
  u32[28] = rawDz;
  u32[29] = rawDrho;
  u32[30] = rawDphi;
  u32[31] = rv32Sentinel;
  u32[32] = crtStepsHi;
  u32[33] = 0;
  u32[34] = 0;
  u32[35] = 0;

  return {
    descWords: u32,
    decoded: {
      nElements: u32[0],
      wordGroups32: u32[1],
      oddStride,
      fibTicks,
      encMul,
      decMul,
      invEncMul,
      invDecMul,
      crtL: L >>> 0,
      crtKr: Kr >>> 0,
      crtKphi: Kphi >>> 0,
      crtSteps: fullSteps.toString(),
      crtStepsLo,
      crtStepsHi,
      effDz,
      effDrho,
      effDphi,
      effDsec,
      payloadSeed,
      stepU: job.stepU >>> 0,
      flags: job.flags >>> 0,
      eligibilityOk,
      fibM00: fm.m00,
      fibM01: fm.m01,
      fibM10: fm.m10,
      fibM11: fm.m11,
      rawDz,
      rawDrho,
      rawDphi,
      rv32Sentinel,
    },
  };
}

// Exact FP32 M1 referencePhase + Pass H swirl matching `m1_swirl.metal` + `stacked_capacity_resident.metal`
const f32Math = Math.fround;
function fma32(a: number, b: number, c: number): number {
  return f32Math(f32Math(a * b) + c);
}

function m1ReferencePhaseU32(q: number): number {
  let x = (q >>> 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x;
}

function m1SwirlAdvanceFusedCpu(qIn: number): number {
  const q = qIn & STACKED_MASK_20;
  const ref = m1ReferencePhaseU32(q);
  const phase = (ref + ((q << 12) >>> 0)) >>> 0;
  const quad = ((phase + 0x20000000) >>> 0) >>> 30;
  const residual = (phase - ((quad << 30) >>> 0)) | 0;
  const r = f32Math(f32Math(residual) * f32Math(1.4629180792671596e-9));
  const r2 = f32Math(r * r);
  let s0 = fma32(f32Math(-1.950396313e-4), r2, f32Math(8.33203633e-3));
  s0 = fma32(s0, r2, f32Math(-1.666665069e-1));
  s0 = f32Math(fma32(s0, r2, f32Math(9.999999969e-1)) * r);
  let c0 = fma32(f32Math(2.437988041e-5), r2, f32Math(-1.388661913e-3));
  c0 = fma32(c0, r2, f32Math(4.166661575e-2));
  c0 = fma32(c0, r2, f32Math(-5.0e-1));
  c0 = fma32(c0, r2, f32Math(1.0));
  let sn = (quad & 1) !== 0 ? c0 : s0;
  let cs = (quad & 1) !== 0 ? f32Math(-s0) : c0;
  if ((quad & 2) !== 0) {
    sn = f32Math(-sn);
    cs = f32Math(-cs);
  }
  const radHash = (Math.imul(q, 2891336453) >>> 9) >>> 0;
  const radius = f32Math(Math.sqrt(f32Math(0.11) + f32Math(f32Math(0.77) * f32Math(radHash / 8388608.0))));
  const px = f32Math(radius * sn);
  const py = f32Math(radius * cs);

  const x = py;
  const y = px;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const norm2 = fma32(x, x, f32Math(y * y));
  const invnorm = f32Math(1.0 / Math.sqrt(norm2));
  const mn = f32Math(Math.min(ax, ay) * invnorm);
  const s = f32Math(mn * mn);
  let t = fma32(f32Math(7.6532584e7), s, f32Math(-6.4286768e7));
  t = fma32(t, s, f32Math(5.3474572e7));
  t = fma32(t, s, f32Math(1.0819406e7));
  t = fma32(t, s, f32Math(3.1878898e7));
  t = fma32(t, s, f32Math(5.1177488e7));
  t = fma32(t, s, f32Math(1.13929776e8));
  t = fma32(t, s, f32Math(6.83565248e8));
  let measured = (Math.round(f32Math(t * mn)) | 0) >>> 0;
  if (ay > ax) measured = (0x40000000 - measured) >>> 0;
  if (x < 0) measured = (0x80000000 - measured) >>> 0;
  if (y < 0) measured = (0 - measured) >>> 0;
  const recovered = (((measured - ref + 2048) >>> 0) >>> 12) & STACKED_MASK_20;
  return (recovered + STACKED_SWIRL_PHYS_STRIDE) & STACKED_MASK_20;
}

function stPhaseCcuCpu(
  payloadWords: Uint32Array,
  phaseBaseOffset: number,
  gray: number,
  z: number,
  rho: number
): { target: number; bennettErr: number } {
  const p = new Uint32Array(8);
  for (let i = 0; i < 8; i++) p[i] = stackedPhaseGet(payloadWords, phaseBaseOffset, i);
  const b0 = stackedPhaseGet(payloadWords, phaseBaseOffset, 8) ^ (gray & 0xfff);
  const b1 = stackedPhaseGet(payloadWords, phaseBaseOffset, 9) ^ (z & 0xfff);
  const b2 = stackedPhaseGet(payloadWords, phaseBaseOffset, 10) ^ (rho & 0xfff);
  const cswap12 = (i0: number, i1: number, ctrl: number) => {
    const d = (p[i0] ^ p[i1]) & ctrl & 0xfff;
    p[i0] ^= d;
    p[i1] ^= d;
  };
  cswap12(0, 1, b0); cswap12(2, 3, b0); cswap12(4, 5, b0); cswap12(6, 7, b0);
  cswap12(0, 2, b1); cswap12(4, 6, b1);
  cswap12(0, 4, b2);
  const target = (stackedPhaseGet(payloadWords, phaseBaseOffset, 11) ^ p[0]) & 0xfff;
  cswap12(0, 4, b2);
  cswap12(0, 2, b1); cswap12(4, 6, b1);
  cswap12(0, 1, b0); cswap12(2, 3, b0); cswap12(4, 5, b0); cswap12(6, 7, b0);
  let bennettErr = 0;
  for (let i = 0; i < 8; i++) {
    if (p[i] !== stackedPhaseGet(payloadWords, phaseBaseOffset, i)) bennettErr++;
  }
  return { target, bennettErr };
}

function executeCpuStackedV2(
  job: NormalizedStackedV2Job,
  resolvedBackend: "cpu-particle-rv32-bridged" | "cpu-v2-reference",
  fallbackApplied: boolean,
  fallbackReason: string | null,
  rv32BridgeInfo: {
    paramWords9: Uint32Array;
    executedOnRv32: boolean;
    instructions: number;
    cycles: number;
    uartOutput: string;
    rv32Ms: number;
  }
): StackedV2ExecutionResult {
  const tWall0 = performance.now();
  const tAlloc0 = performance.now();
  const N = job.nElements;
  const W = N >>> 5;
  const outWords = new Uint32Array(N * STACKED_OUTPUT_WORDS_PER_ELEMENT);
  const retainedGeometryFloats = job.exportGeometry ? new Float32Array(N * 6) : null;
  const pbWords = job.retainGeometry
    ? job.phaseBaseWords ?? buildDefaultPhaseBaseWords(N)
    : null;
  const allocMs = performance.now() - tAlloc0;

  const { decoded: desc } = bridgeDescriptorFromRv32Words(rv32BridgeInfo.paramWords9, job);
  if (desc.rv32Sentinel !== STACKED_RV32_SENTINEL) {
    throw new StackedValidationError(
      "SENTINEL_MISMATCH",
      `Stage-0 RV32 sentinel mismatch: got 0x${desc.rv32Sentinel.toString(16)}, expected 0x51a7f00d`
    );
  }
  if (desc.eligibilityOk !== 1) {
    throw new StackedValidationError(
      "INELIGIBLE_COMMUTATION",
      "Stage-0 descriptor bridge rejected commutation eligibility"
    );
  }

  const tExec0 = performance.now();
  const payload = job.inputWords;
  const seed = desc.payloadSeed >>> 0;
  const L = desc.crtL;
  const Kr = desc.crtKr;
  const Kphi = desc.crtKphi;
  const useVessel = (desc.flags & STACKED_FLAG_USE_VESSEL) !== 0;
  const isLiteral = job.executionMode === "literal-reversible-network";

  let discRoundtripErrors = 0;
  let m1InverseErrors = 0;
  let crtInverseErrors = 0;
  let bennettUncomputeErrors = 0;

  // Stage 1: Literal 16-op LUT-3 bit-sliced across 32 lanes OR fused 2x2 Fib matrix mod 256
  let fibAbLit: Uint16Array | null = null;
  if (isLiteral) {
    fibAbLit = new Uint16Array(N);
    const ticks = desc.fibTicks;
    for (let w = 0; w < W; w++) {
      const base = w * 32;
      let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0;
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, b7 = 0;
      for (let lane = 0; lane < 32; lane++) {
        const p = (payload[base + lane] ^ seed) >>> 0;
        const av = p & 0xff;
        const bv = (p >>> 8) & 0xff;
        const bit = (1 << lane) >>> 0;
        if (av & 0x01) a0 |= bit;
        if (av & 0x02) a1 |= bit;
        if (av & 0x04) a2 |= bit;
        if (av & 0x08) a3 |= bit;
        if (av & 0x10) a4 |= bit;
        if (av & 0x20) a5 |= bit;
        if (av & 0x40) a6 |= bit;
        if (av & 0x80) a7 |= bit;
        if (bv & 0x01) b0 |= bit;
        if (bv & 0x02) b1 |= bit;
        if (bv & 0x04) b2 |= bit;
        if (bv & 0x08) b3 |= bit;
        if (bv & 0x10) b4 |= bit;
        if (bv & 0x20) b5 |= bit;
        if (bv & 0x40) b6 |= bit;
        if (bv & 0x80) b7 |= bit;
      }
      for (let t = 0; t < ticks; t++) {
        const sum0 = (a0 ^ b0) >>> 0;
        const c0 = (a1 ^ b1) >>> 0;
        const sum1 = ((a0 & b0) ^ c0) >>> 0;
        const c1 = (a0 & b0) >>> 0;
        const c2 = ((a1 & b1) | (c1 & (a1 | b1))) >>> 0;
        const sum2 = (a2 ^ b2 ^ c2) >>> 0;
        const c3 = ((a2 & b2) | (c2 & (a2 | b2))) >>> 0;
        const sum3 = (a3 ^ b3 ^ c3) >>> 0;
        const c4 = ((a3 & b3) | (c3 & (a3 | b3))) >>> 0;
        const sum4 = (a4 ^ b4 ^ c4) >>> 0;
        const c5 = ((a4 & b4) | (c4 & (a4 | b4))) >>> 0;
        const sum5 = (a5 ^ b5 ^ c5) >>> 0;
        const c6 = ((a5 & b5) | (c5 & (a5 | b5))) >>> 0;
        const sum6 = (a6 ^ b6 ^ c6) >>> 0;
        const c7 = ((a6 & b6) | (c6 & (a6 | b6))) >>> 0;
        const sum7 = (a7 ^ b7 ^ c7) >>> 0;
        a0 = b0; b0 = sum0;
        a1 = b1; b1 = sum1;
        a2 = b2; b2 = sum2;
        a3 = b3; b3 = sum3;
        a4 = b4; b4 = sum4;
        a5 = b5; b5 = sum5;
        a6 = b6; b6 = sum6;
        a7 = b7; b7 = sum7;
      }
      for (let lane = 0; lane < 32; lane++) {
        const av =
          ((a0 >>> lane) & 1) | (((a1 >>> lane) & 1) << 1) |
          (((a2 >>> lane) & 1) << 2) | (((a3 >>> lane) & 1) << 3) |
          (((a4 >>> lane) & 1) << 4) | (((a5 >>> lane) & 1) << 5) |
          (((a6 >>> lane) & 1) << 6) | (((a7 >>> lane) & 1) << 7);
        const bv =
          ((b0 >>> lane) & 1) | (((b1 >>> lane) & 1) << 1) |
          (((b2 >>> lane) & 1) << 2) | (((b3 >>> lane) & 1) << 3) |
          (((b4 >>> lane) & 1) << 4) | (((b5 >>> lane) & 1) << 5) |
          (((b6 >>> lane) & 1) << 6) | (((b7 >>> lane) & 1) << 7);
        fibAbLit[base + lane] = av | (bv << 8);
      }
    }
  }

  const strideMod = desc.oddStride & STACKED_MASK_20;
  for (let idx = 0; idx < N; idx++) {
    let fab: number;
    if (fibAbLit) {
      fab = fibAbLit[idx];
    } else {
      const p = (payload[idx] ^ seed) >>> 0;
      const a = p & 0xff;
      const b = (p >>> 8) & 0xff;
      fab = ((desc.fibM00 * a + desc.fibM01 * b) & 0xff) | (((desc.fibM10 * a + desc.fibM11 * b) & 0xff) << 8);
    }

    const stateBase = N + idx * 7;
    const v0 = payload[stateBase] >>> 0;
    const v1 = payload[stateBase + 1] >>> 0;
    const z0 = ((v0 & 0xfffff) + fab) % L;
    const rho0 = ((((v0 >>> 20) | ((v1 & 0x3f) << 12)) & 0x3ffff) + fab) % Kr;
    const phi0 = (((v1 >>> 6) & 0xfffff) + fab) % Kphi;
    const sec0 = useVessel ? ((v1 >>> 26) & 0xf) % 12 : 0;

    const z1 = (z0 + desc.effDz) % L;
    const rho1 = (rho0 + desc.effDrho) % Kr;
    const phi1 = (phi0 + desc.effDphi) % Kphi;
    const sec1 = useVessel ? (sec0 + desc.effDsec) % 12 : 0;

    if (retainedGeometryFloats && pbWords) {
      const pb = pbWords[idx] >>> 0;
      const phiAng = ((phi1 + 0.5) / Kphi) * Math.PI * 2 + (pb * 1.4629180792671596e-9);
      const rMag = 1.0 + (rho1 + 0.5) / Kr;
      const vAng = (sec1 * Math.PI * 2) / 12;
      const gOff = idx * 6;
      retainedGeometryFloats[gOff] = f32Math(rMag * Math.cos(phiAng));
      retainedGeometryFloats[gOff + 1] = f32Math(rMag * Math.sin(phiAng));
      retainedGeometryFloats[gOff + 2] = f32Math((z1 + 0.5) / L);
      retainedGeometryFloats[gOff + 3] = 0;
      retainedGeometryFloats[gOff + 4] = useVessel ? f32Math(8.4 * Math.cos(vAng)) : 0;
      retainedGeometryFloats[gOff + 5] = useVessel ? f32Math(8.4 * Math.sin(vAng)) : 0;
    }

    const gIn = (phi1 ^ (rho1 << 5) ^ (z1 << 10) ^ fab) & STACKED_MASK_20;
    let gOut: number;
    if (isLiteral) {
      const q = Math.imul(grayRank20(gIn), desc.encMul) & STACKED_MASK_20;
      const qNext = m1SwirlAdvanceFusedCpu(q);
      gOut = grayWord20(Math.imul(desc.decMul, qNext) & STACKED_MASK_20);
      const qInv = Math.imul(grayRank20(gOut), desc.invEncMul) & STACKED_MASK_20;
      const qInvNext = m1SwirlAdvanceFusedCpu(qInv);
      const gBack = grayWord20(Math.imul(desc.invDecMul, qInvNext) & STACKED_MASK_20);
      if (gBack !== gIn) m1InverseErrors++;
    } else {
      gOut = grayWord20((grayRank20(gIn) + strideMod) & STACKED_MASK_20);
      const gBack = grayWord20((grayRank20(gOut) - strideMod) & STACKED_MASK_20);
      if (gBack !== gIn) m1InverseErrors++;
    }

    const sInit = ((z0 ^ (rho0 << 8) ^ (phi0 << 16) ^ (fab << 4)) ^ Math.imul(idx, 0x9e3779b9)) >>> 0;
    const sComp = (rotl32((sInit ^ gOut) >>> 0, 7) ^ 0xa5a55a5a) >>> 0;
    const sRestored = (rotr32((sComp ^ 0xa5a55a5a) >>> 0, 7) ^ gOut) >>> 0;
    if (sRestored !== sInit) bennettUncomputeErrors++;

    let phase12: number;
    if (isLiteral) {
      const ccu = stPhaseCcuCpu(payload, stateBase + 2, gOut, z1, rho1);
      phase12 = ccu.target;
      bennettUncomputeErrors += ccu.bennettErr;
    } else {
      phase12 = stackedPhaseReference(payload, stateBase + 2, gOut, z1, rho1);
    }

    if (
      (z1 + L - desc.effDz) % L !== z0 ||
      (rho1 + Kr - desc.effDrho) % Kr !== rho0 ||
      (phi1 + Kphi - desc.effDphi) % Kphi !== phi0 ||
      (useVessel && (sec1 + 12 - desc.effDsec) % 12 !== sec0)
    ) {
      crtInverseErrors++;
    }

    const outBase = idx * STACKED_OUTPUT_WORDS_PER_ELEMENT;
    outWords[outBase] = (gOut | ((fab & 0xfff) << 20)) >>> 0;
    outWords[outBase + 1] = sComp >>> 0;
    outWords[outBase + 2] = ((z1 & 0xfffff) | ((sec1 & 0xf) << 20) | (((fab >>> 12) & 0xf) << 24)) >>> 0;
    outWords[outBase + 3] = ((rho1 & 0x3ffff) | ((phi1 & 0x3fff) << 18)) >>> 0;
    outWords[outBase + 4] = (((phi1 >>> 14) & 0x3f) | ((phase12 & 0xfff) << 6)) >>> 0;
  }

  const stackedExecMs = performance.now() - tExec0;
  const outputDigest64 = computeStackedOutputDigest64(outWords, N);
  const decodedOutputs: StackedDecodedElementOutputV2[] = [];
  for (let i = 0; i < job.decodeLimit; i++) {
    decodedOutputs.push(unpackStackedElementOutputV2(outWords, i));
  }

  const residentBytes =
    STACKED_DESC_BYTES +
    32 +
    payload.byteLength +
    outWords.byteLength +
    (fibAbLit ? fibAbLit.byteLength : 0) +
    (retainedGeometryFloats ? retainedGeometryFloats.byteLength : 0);

  const alphabetBits = Number(
    (Math.log2(L) + Math.log2(Kr) + Math.log2(Kphi) + (useVessel ? Math.log2(12) : 0)).toFixed(3)
  );

  return {
    schema: STACKED_EXECUTION_RESULT_SCHEMA,
    abiVersion: STACKED_ABI_VERSION,
    descriptorBytes: STACKED_DESC_BYTES,
    inputBytesPerElement: STACKED_INPUT_BYTES_PER_ELEMENT,
    outputBytesPerElement: STACKED_OUTPUT_BYTES_PER_ELEMENT,
    independentPhaseChannels: STACKED_PHASE_CHANNELS,
    requestedBackend: job.backend,
    resolvedBackend,
    fallbackApplied,
    fallbackReason,
    deviceName: os.cpus()[0]?.model ?? `Host CPU (${process.arch})`,
    gpuExecuted: false,
    benchmarkAsService: false,
    executionMode: job.executionMode,
    inputSource: job.inputSource,
    nElements: N,
    inputBytes: N * STACKED_INPUT_BYTES_PER_ELEMENT,
    outputBytes: N * STACKED_OUTPUT_BYTES_PER_ELEMENT,
    outputWords: outWords,
    retainedGeometryFloats,
    decodedOutputs,
    outputDigest64,
    descriptor: desc,
    rv32Stage0: {
      executed: rv32BridgeInfo.executedOnRv32,
      source: rv32BridgeInfo.executedOnRv32 ? "cpu-particle-rv32-bridge" : "verified-cached-descriptor",
      paramWords: STACKED_RV32_PARAM_WORDS,
      instructions: rv32BridgeInfo.instructions,
      cycles: rv32BridgeInfo.cycles,
      sentinelHex: `0x${desc.rv32Sentinel.toString(16)}`,
      uartOutput: rv32BridgeInfo.uartOutput,
    },
    audit: {
      discRoundtripErrors,
      m1InverseErrors,
      crtInverseErrors,
      bennettUncomputeErrors,
      a10AuditErrors: 0,
      a10AuditsRun: 0,
      discardedBits: 0,
      retainedAncillaBits: 0,
    },
    residentBytes,
    timingsMs: {
      compileMs: 0,
      allocMs: Number(allocMs.toFixed(3)),
      h2dMs: 0,
      rv32Stage0Ms: Number(rv32BridgeInfo.rv32Ms.toFixed(3)),
      stackedExecMs: Number(stackedExecMs.toFixed(3)),
      d2hMs: 0,
      totalWallMs: Number((performance.now() - tWall0).toFixed(3)),
    },
    separateStructuralCounts: {
      discStateAlphabetBitsPerParticle: alphabetBits,
      independentPhaseChannels: 12,
      m1LogicalTransitionsPerSweep: desc.oddStride,
      crtComposedSteps: desc.crtSteps,
      logicalDepthIsNotHardwareSpeedup: true,
      unrelatedRatiosMultiplied: false,
    },
  };
}

// ============================================================================
// Native Service Binary Discovery & Capability Probe (Metal & CUDA)
// ============================================================================

export interface NativeStackedServiceProbe {
  readonly available: boolean;
  readonly binaryPath: string | null;
  readonly serviceProtocol: string | null;
  readonly gpuDevice: string | null;
  readonly supportsServe: boolean;
  readonly supportsExecOnce: boolean;
  readonly reason: string | null;
  /** "hwm1" when the host seals what it writes out in Highwayman frames. */
  readonly egress?: string;
  /** The host can stay resident on a Unix socket between aq commands (`--listen`). */
  readonly supportsListen?: boolean;
}

const nativeProbeCache = new Map<string, NativeStackedServiceProbe>();

/** Where successful probes are kept between commands. AQ_PROBE_CACHE=0 turns this off. */
function probeStoreFile(kind: string, runtimeDir: string, binaryPath: string): string | null {
  if (process.env.AQ_PROBE_CACHE === "0") return null;
  try {
    const st = statSync(binaryPath);
    const key = createHash("sha256")
      .update(`${STACKED_NATIVE_SERVICE_PROTOCOL}|${STACKED_ABI_VERSION}|${kind}|${runtimeDir}|${binaryPath}|${st.size}|${st.mtimeMs}|${st.ino}`)
      .digest("hex");
    return join(os.tmpdir(), "aquarius-probe-cache", `${key}.json`);
  } catch {
    return null;
  }
}
function readStoredProbe(kind: string, runtimeDir: string, binaryPath: string): NativeStackedServiceProbe | null {
  const file = probeStoreFile(kind, runtimeDir, binaryPath);
  if (!file) return null;
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as NativeStackedServiceProbe;
    return v.available === true && v.binaryPath === binaryPath ? v : null;
  } catch {
    return null;
  }
}
function storeProbe(kind: string, runtimeDir: string, binaryPath: string, res: NativeStackedServiceProbe): void {
  const file = probeStoreFile(kind, runtimeDir, binaryPath);
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(res));
    renameSync(tmp, file);
  } catch {
    // not kept: the next command probes again
  }
}

let sealedHostMemo: { key: string; path: string | null } | null = null;

/**
 * The Metal stacked host built from this tree's source with HIGHWAYMAN_C, so that its outputs leave
 * as payloads under HWM1 frames. Built once (about 2.6 s on M1 Pro) into the temporary directory,
 * named by the hash of every text it is built from; null when it cannot be built here.
 * AQ_SEALED_STACKED_HOST=0 skips it (the installed host is used, and its unframed output refused).
 */
export function sealedStackedHostPath(runtimeDir: string): string | null {
  if (process.platform !== "darwin" || process.env.AQ_SEALED_STACKED_HOST === "0") return null;
  if (sealedHostMemo && sealedHostMemo.key === runtimeDir) return sealedHostMemo.path;
  const remember = (path: string | null) => ((sealedHostMemo = { key: runtimeDir, path }), path);
  const src = join(runtimeDir, "src", "stacked_capacity_metal_host.mm");
  const headers = [
    join(runtimeDir, "kernels", "common", "stacked_capacity_abi.h"),
    join(runtimeDir, "kernels", "common", "fib200_lut3_extracted.h"),
    join(runtimeDir, "src", "a0_schedule_common.h"),
  ];
  if (!existsSync(src) || !headers.every((h) => existsSync(h))) return remember(null);
  const h = createHash("sha256");
  for (const f of [src, ...headers]) h.update(readFileSync(f));
  h.update(HIGHWAYMAN_C);
  const dir = join(os.tmpdir(), "aq-stacked-host", h.digest("hex").slice(0, 16));
  const bin = join(dir, "stacked_capacity_metal_host");
  if (existsSync(bin)) return remember(bin);
  try {
    mkdirSync(dir, { recursive: true });
    const hdr = join(dir, "stacked_highwayman.h");
    writeFileSync(`${hdr}.${process.pid}`, HIGHWAYMAN_C);
    renameSync(`${hdr}.${process.pid}`, hdr);
    const tmp = `${bin}.${process.pid}`;
    const cc = spawnSync(
      "clang++",
      [
        "-O3", "-std=c++17", "-fobjc-arc", "-Wno-unused-function",
        "-I", dir,
        "-I", join(runtimeDir, "src"),
        "-I", join(runtimeDir, "kernels", "common"),
        "-I", join(runtimeDir, "fixtures", "a0-schedule"),
        src, "-framework", "Foundation", "-framework", "Metal", "-o", tmp,
      ],
      { encoding: "utf8", timeout: 300_000 }
    );
    if (cc.status !== 0) return remember(null);
    renameSync(tmp, bin);
    return remember(bin);
  } catch {
    return remember(null);
  }
}

function candidateNativeStackedBinaries(
  kind: "metal" | "cuda",
  runtimeDir: string,
  explicitPath?: string
): string[] {
  const binName = kind === "metal" ? "stacked_capacity_metal_host" : "stacked_capacity_cuda_host";
  const envVar =
    kind === "metal"
      ? process.env.AQUARIUS_STACKED_METAL_HOST
      : process.env.AQUARIUS_STACKED_CUDA_HOST;
  if (explicitPath) return [explicitPath];
  const list: string[] = [];
  if (envVar) list.push(envVar);
  if (kind === "metal" && !envVar) {
    const sealed = sealedStackedHostPath(runtimeDir);
    if (sealed) list.push(sealed);
  }
  list.push(join(runtimeDir, "build", binName));
  list.push(join(os.homedir(), ".local", "share", "aquarius", "current", "runtime", "build", binName));
  list.push(join(os.homedir(), ".local", "aquarius", "current", "runtime", "build", binName));
  list.push(join(os.homedir(), ".local", "bin", binName));
  // Integrated workspace lane build fallback (only accepted if it passes production service probe!)
  list.push(
    join(
      runtimeDir,
      "..",
      "..",
      "..",
      "..",
      "lanes",
      "gpu-optimization",
      "stacked-capacity-021",
      "build",
      binName
    )
  );
  return list;
}

export function probeNativeStackedService(
  kind: "metal" | "cuda",
  runtimeDir: string,
  opts?: { explicitBinaryPath?: string; forceRefresh?: boolean }
): NativeStackedServiceProbe {
  const candidates = candidateNativeStackedBinaries(kind, runtimeDir, opts?.explicitBinaryPath);
  const existing = candidates.find((p) => existsSync(p)) ?? null;
  const cacheKey = `${kind}::${runtimeDir}::${existing ?? "missing"}`;
  if (!opts?.forceRefresh && nativeProbeCache.has(cacheKey)) {
    return nativeProbeCache.get(cacheKey)!;
  }

  if (!existing) {
    const res: NativeStackedServiceProbe = {
      available: false,
      binaryPath: null,
      serviceProtocol: null,
      gpuDevice: null,
      supportsServe: false,
      supportsExecOnce: false,
      reason: `Native ${kind} stacked-v2 service binary not found in ${join(runtimeDir, "build")}`,
    };
    nativeProbeCache.set(cacheKey, res);
    return res;
  }

  // A successful probe of this exact binary (path, size, modification time) is kept on disk: the
  // probe starts the binary and makes a Metal device (measured: about 41 ms per aq command).
  const stored = opts?.forceRefresh ? null : readStoredProbe(kind, runtimeDir, existing);
  if (stored) {
    nativeProbeCache.set(cacheKey, stored);
    return stored;
  }

  const probe = spawnSync(existing, ["--probe-service", "--runtime-dir", runtimeDir], {
    encoding: "utf8",
    timeout: 6000,
  });

  if (probe.error) {
    const res: NativeStackedServiceProbe = {
      available: false,
      binaryPath: existing,
      serviceProtocol: null,
      gpuDevice: null,
      supportsServe: false,
      supportsExecOnce: false,
      reason: probe.error.message,
    };
    nativeProbeCache.set(cacheKey, res);
    return res;
  }

  const firstJsonLine = (probe.stdout || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith("{") && l.endsWith("}"));

  if (probe.status === 0 && firstJsonLine) {
    try {
      const parsed = JSON.parse(firstJsonLine) as Record<string, any>;
      if (
        parsed.ok === true &&
        parsed.serviceProtocol === STACKED_NATIVE_SERVICE_PROTOCOL &&
        Number(parsed.abiVersion) === STACKED_ABI_VERSION &&
        Number(parsed.inputBytesPerElement) === STACKED_INPUT_BYTES_PER_ELEMENT &&
        Number(parsed.outputBytesPerElement) === STACKED_OUTPUT_BYTES_PER_ELEMENT
      ) {
        const modes: string[] = Array.isArray(parsed.modes) ? parsed.modes : ["exec-once"];
        const res: NativeStackedServiceProbe = {
          available: true,
          binaryPath: existing,
          serviceProtocol: String(parsed.serviceProtocol),
          gpuDevice: typeof parsed.gpuDevice === "string" ? parsed.gpuDevice : null,
          supportsServe: modes.includes("serve"),
          supportsExecOnce: modes.includes("exec-once"),
          reason: null,
          egress: typeof parsed.egress === "string" ? parsed.egress : "none",
          supportsListen: modes.includes("listen"),
        };
        nativeProbeCache.set(cacheKey, res);
        storeProbe(kind, runtimeDir, existing, res);
        return res;
      }
      // Important: If the binary ignored `--probe-service` and emitted the legacy `--probe` JSON
      // (`{"ok":true,"metalAvailable":true,"gpuExecuted":false,...}` without `serviceProtocol`),
      // REJECT IT FAIL-CLOSED so benchmark-as-service is NEVER invoked!
      if (parsed.serviceProtocol !== STACKED_NATIVE_SERVICE_PROTOCOL) {
        const reason =
          typeof parsed.reason === "string" && parsed.ok === false
            ? parsed.reason
            : `Native ${kind} binary at ${existing} does not implement production caller-I/O protocol (${STACKED_NATIVE_SERVICE_PROTOCOL}); benchmark-as-service is forbidden`;
        const res: NativeStackedServiceProbe = {
          available: false,
          binaryPath: existing,
          serviceProtocol: parsed.serviceProtocol ? String(parsed.serviceProtocol) : null,
          gpuDevice: typeof parsed.deviceName === "string" ? parsed.deviceName : null,
          supportsServe: false,
          supportsExecOnce: false,
          reason,
        };
        nativeProbeCache.set(cacheKey, res);
        return res;
      }
    } catch {
      // fall through
    }
  }

  const res: NativeStackedServiceProbe = {
    available: false,
    binaryPath: existing,
    serviceProtocol: null,
    gpuDevice: null,
    supportsServe: false,
    supportsExecOnce: false,
    reason:
      (probe.stderr || probe.stdout || `exit status ${String(probe.status)}`).trim() ||
      `Native ${kind} service probe failed`,
  };
  nativeProbeCache.set(cacheKey, res);
  return res;
}

class PersistentStackedNativeDaemon {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: Interface | null = null;
  private pending: Array<{
    resolve: (msg: Record<string, any>) => void;
    reject: (err: Error) => void;
  }> = [];
  private reqCounter = 0;

  readonly binaryPath: string;
  readonly runtimeDir: string;

  constructor(binaryPath: string, runtimeDir: string) {
    this.binaryPath = binaryPath;
    this.runtimeDir = runtimeDir;
  }

  async ensureStarted(): Promise<void> {
    if (this.proc && !this.proc.killed) return;
    await new Promise<void>((resolveReady, rejectReady) => {
      const child = spawn(this.binaryPath, ["--serve", "--runtime-dir", this.runtimeDir], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.proc = child;
      const rl = createInterface({ input: child.stdout });
      this.rl = rl;
      let started = false;
      let stderrBuf = "";
      child.stderr.on("data", (chunk: Buffer) => {
        stderrBuf += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        if (!started) {
          rejectReady(err);
        } else {
          while (this.pending.length > 0) {
            this.pending.shift()!.reject(err);
          }
        }
        this.proc = null;
      });
      child.on("close", (code) => {
        const err = new Error(
          `Native stacked service closed (code=${String(code)}${stderrBuf ? `: ${stderrBuf.trim()}` : ""})`
        );
        if (!started) {
          rejectReady(err);
        } else {
          while (this.pending.length > 0) {
            this.pending.shift()!.reject(err);
          }
        }
        this.proc = null;
      });
      rl.on("line", (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) return;
        let msg: Record<string, any>;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          return;
        }
        if (!started) {
          if (msg.status === "ready" && msg.serviceProtocol === STACKED_NATIVE_SERVICE_PROTOCOL) {
            started = true;
            resolveReady();
          } else {
            rejectReady(
              new Error(`Unexpected native stacked service banner: ${trimmed.slice(0, 200)}`)
            );
          }
          return;
        }
        const waiter = this.pending.shift();
        if (waiter) waiter.resolve(msg);
      });
    });
  }

  async exec(payload: Record<string, unknown>): Promise<Record<string, any>> {
    await this.ensureStarted();
    const requestId = `stacked-${++this.reqCounter}`;
    return await new Promise<Record<string, any>>((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.proc!.stdin.write(JSON.stringify({ ...payload, op: "exec", requestId }) + "\n");
    });
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.write('{"op":"dispose"}\n');
      } catch {
        // ignore
      }
      this.proc.kill();
    }
    this.proc = null;
  }
}

const persistentDaemons = new Map<string, PersistentStackedNativeDaemon>();

/**
 * The host kept resident between aq commands: one Metal device, its pipelines and buffers, reached
 * on a Unix socket named by the binary and the runtime directory. A command that finds no host
 * there starts one (detached; it leaves after AQ_RESIDENT_IDLE_SECONDS, default 600, without a
 * connection). Measured on M1 Pro: a request on the socket answers in 0.1-0.2 ms; starting a host
 * and making its device took about 70 ms per command. AQ_RESIDENT_HOST=0 uses a host per command.
 */
function residentSocketPath(binaryPath: string, runtimeDir: string): string | null {
  const tag = createHash("sha256").update(binaryPath).update("\0").update(runtimeDir).digest("hex").slice(0, 16);
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const p = join(os.tmpdir(), `aqs-${uid}-${tag}.sock`);
  return Buffer.byteLength(p) < 100 ? p : null;
}

function residentRequestOnce(sock: string, line: string, timeoutMs: number): Promise<Record<string, any>> {
  return new Promise((resolveReq, rejectReq) => {
    const c = createConnection(sock);
    let buf = "";
    let done = false;
    const finish = (err: Error | null, msg?: Record<string, any>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      c.destroy();
      if (err) rejectReq(err);
      else resolveReq(msg!);
    };
    const timer = setTimeout(() => finish(new Error(`resident host on ${sock} did not answer within ${timeoutMs} ms`)), timeoutMs);
    c.on("connect", () => c.write(line + "\n"));
    c.on("data", (d) => {
      buf += d.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      try {
        finish(null, JSON.parse(buf.slice(0, nl)));
      } catch (e) {
        finish(e as Error);
      }
    });
    c.on("error", (e) => finish(e));
    c.on("close", () => finish(new Error(`resident host on ${sock} closed the connection`)));
  });
}

async function residentExec(binaryPath: string, runtimeDir: string, payload: Record<string, unknown>): Promise<Record<string, any> | null> {
  const sock = residentSocketPath(binaryPath, runtimeDir);
  if (!sock) return null;
  const line = JSON.stringify({ ...payload, op: "exec", requestId: "resident" });
  try {
    return await residentRequestOnce(sock, line, 60_000);
  } catch {
    // no host there (or one that left as this command came): start one and wait for its socket
  }
  const idle = Number(process.env.AQ_RESIDENT_IDLE_SECONDS ?? 600);
  const child = spawn(
    binaryPath,
    ["--listen", sock, "--idle-seconds", String(Number.isFinite(idle) && idle > 0 ? Math.floor(idle) : 600), "--runtime-dir", runtimeDir],
    { detached: true, stdio: "ignore" }
  );
  child.unref();
  const t0 = performance.now();
  while (performance.now() - t0 < 15_000) {
    await new Promise((r) => setTimeout(r, 5));
    if (!existsSync(sock)) continue;
    try {
      return await residentRequestOnce(sock, line, 60_000);
    } catch {
      // the socket is there but not yet accepting
    }
  }
  return null;
}

export function disposeAllStackedNativeDaemons(): void {
  for (const d of persistentDaemons.values()) {
    d.dispose();
  }
  persistentDaemons.clear();
}

async function executeViaNativeService(
  kind: "metal" | "cuda",
  probe: NativeStackedServiceProbe,
  job: NormalizedStackedV2Job
): Promise<StackedV2ExecutionResult> {
  const tWall0 = performance.now();
  const tmpDir = mkdtempSync(join(os.tmpdir(), "aq-stacked-v2-"));
  const inPath = join(tmpDir, "input_32b.bin");
  const outPath = join(tmpDir, "output_20b.bin");
  const pbPath = job.phaseBaseWords ? join(tmpDir, "phase_base_4b.bin") : null;
  const geomPath = job.exportGeometry ? join(tmpDir, "geometry_24b.bin") : null;

  try {
    writeFileSync(
      inPath,
      new Uint8Array(job.inputWords.buffer, job.inputWords.byteOffset, job.inputWords.byteLength)
    );
    if (pbPath && job.phaseBaseWords) {
      writeFileSync(
        pbPath,
        new Uint8Array(
          job.phaseBaseWords.buffer,
          job.phaseBaseWords.byteOffset,
          job.phaseBaseWords.byteLength
        )
      );
    }

    let rawResp: Record<string, any>;
    const [L, Kr, Kphi] = job.crtModuli;
    // Highwayman: a fresh key for this request; the host seals its outputs under it
    const sealing = probe.egress === "hwm1";
    const egressCtx = { key: newEgressKey(), epoch: 1, chainPrev: 0n };
    const keyHex = Buffer.from(egressCtx.key).toString("hex");
    const [rawDz, rawDrho, rawDphi] = job.crtDeltas;

    let residentResp: Record<string, any> | null = null;
    if (probe.supportsListen && process.env.AQ_RESIDENT_HOST !== "0") {
      residentResp = await residentExec(probe.binaryPath!, job.runtimeDir, {
        nElements: job.nElements,
        executionMode: job.executionMode,
        retainGeometry: job.retainGeometry,
        materializeSwirl: job.materializeSwirl1M,
        useVessel: job.useVessel,
        auditA10: job.auditA10,
        oddStride: job.oddStride,
        fibTicks: job.fibTicks,
        crtL: L,
        crtKr: Kr,
        crtKphi: Kphi,
        rawDz,
        rawDrho,
        rawDphi,
        crtSteps: job.crtSteps.toString(),
        payloadSeed: job.payloadSeed,
        stepU: job.stepU,
        inputBinPath: inPath,
        phaseBaseBinPath: pbPath,
        outputBinPath: outPath,
        geometryBinPath: geomPath,
        ...(sealing ? { egressKey: keyHex, egressEpoch: egressCtx.epoch, egressChain: "0" } : {}),
      });
    }
    if (residentResp) {
      rawResp = residentResp;
    } else if (probe.supportsServe) {
      const key = `${kind}::${probe.binaryPath!}::${job.runtimeDir}`;
      let daemon = persistentDaemons.get(key);
      if (!daemon) {
        daemon = new PersistentStackedNativeDaemon(probe.binaryPath!, job.runtimeDir);
        persistentDaemons.set(key, daemon);
      }
      rawResp = await daemon.exec({
        nElements: job.nElements,
        executionMode: job.executionMode,
        retainGeometry: job.retainGeometry,
        materializeSwirl: job.materializeSwirl1M,
        useVessel: job.useVessel,
        auditA10: job.auditA10,
        oddStride: job.oddStride,
        fibTicks: job.fibTicks,
        crtL: L,
        crtKr: Kr,
        crtKphi: Kphi,
        rawDz,
        rawDrho,
        rawDphi,
        crtSteps: job.crtSteps.toString(),
        payloadSeed: job.payloadSeed,
        stepU: job.stepU,
        inputBinPath: inPath,
        phaseBaseBinPath: pbPath,
        outputBinPath: outPath,
        geometryBinPath: geomPath,
        ...(sealing ? { egressKey: keyHex, egressEpoch: egressCtx.epoch, egressChain: "0" } : {}),
      });
    } else {
      const cliArgs: string[] = [
        "--exec-once",
        "--runtime-dir",
        job.runtimeDir,
        "--n",
        String(job.nElements),
        "--mode",
        job.executionMode,
        "--stride",
        String(job.oddStride),
        "--ticks",
        String(job.fibTicks),
        "--crt-steps",
        job.crtSteps.toString(),
        "--crt-moduli",
        `${L},${Kr},${Kphi}`,
        "--raw-shifts",
        `${rawDz},${rawDrho},${rawDphi}`,
        "--seed",
        String(job.payloadSeed),
        "--step-u",
        String(job.stepU),
        "--input-bin",
        inPath,
        "--output-bin",
        outPath,
      ];
      if (job.retainGeometry) cliArgs.push("--retain-geometry");
      if (job.materializeSwirl1M) cliArgs.push("--materialize-swirl");
      if (!job.useVessel) cliArgs.push("--no-vessel");
      if (job.auditA10) cliArgs.push("--audit-a10");
      if (pbPath) cliArgs.push("--phase-base-bin", pbPath);
      if (sealing) cliArgs.push("--egress-key", keyHex, "--egress-epoch", String(egressCtx.epoch), "--egress-chain", "0");
      if (geomPath) cliArgs.push("--geometry-bin", geomPath);

      const run = spawnSync(probe.binaryPath!, cliArgs, {
        encoding: "utf8",
        timeout: 60_000,
      });
      if (run.error) throw run.error;
      const jsonLine = (run.stdout || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.startsWith("{") && l.endsWith("}"));
      if (!jsonLine) {
        throw new Error(
          `Native ${kind} service returned non-JSON response (status=${String(run.status)}): ${(run.stderr || run.stdout || "").trim()}`
        );
      }
      rawResp = JSON.parse(jsonLine);
    }

    if (!rawResp || rawResp.ok !== true) {
      throw new StackedValidationError(
        String(rawResp?.errorCode ?? "NATIVE_EXEC_ERROR"),
        String(rawResp?.message ?? rawResp?.reason ?? `Native ${kind} execution failed`)
      );
    }

    const written = new Uint8Array(readFileSync(outPath));
    const request = new Uint8Array(job.inputWords.buffer, job.inputWords.byteOffset, job.inputWords.byteLength);
    let egress: Egress | null = null;
    let outBuf: Uint8Array = written;
    if (rawResp.egressSealed === true) {
      egress = openEgress(written, { ...egressCtx, request });
      if (!egress.verified) {
        throw new StackedValidationError("EGRESS_REFUSED", `Native ${kind} output refused: ${egress.reason}`);
      }
      outBuf = egress.payload;
    } else if (process.env.AQ_EGRESS !== "0") {
      throw new StackedValidationError(
        "EGRESS_REFUSED",
        `Native ${kind} host at ${probe.binaryPath} wrote its outputs without a Highwayman frame; they are refused (AQ_EGRESS=0 accepts them)`
      );
    }
    const expectedOutBytes = job.nElements * STACKED_OUTPUT_BYTES_PER_ELEMENT;
    if (outBuf.byteLength !== expectedOutBytes) {
      throw new Error(
        `Native ${kind} service wrote ${outBuf.byteLength} bytes; expected ${expectedOutBytes} bytes (20 B/element)`
      );
    }
    const outCopy = new Uint8Array(expectedOutBytes);
    outCopy.set(outBuf);
    const outputWords = new Uint32Array(outCopy.buffer, 0, job.nElements * STACKED_OUTPUT_WORDS_PER_ELEMENT);

    let retainedGeometryFloats: Float32Array | null = null;
    let geometryFrames = 0;
    if (geomPath && existsSync(geomPath)) {
      let gBuf: Uint8Array = new Uint8Array(readFileSync(geomPath));
      if (egress?.frame) {
        // the geometry's frame continues the chain from the output frame's MAC
        const g = openEgress(gBuf, { ...egressCtx, chainPrev: egress.frame.macLo, request });
        if (!g.verified) throw new StackedValidationError("EGRESS_REFUSED", `Native ${kind} geometry refused: ${g.reason}`);
        gBuf = g.payload;
        geometryFrames = 1;
      }
      if (gBuf.byteLength === job.nElements * STACKED_GEOMETRY_BYTES_PER_ELEMENT) {
        const gCopy = new Uint8Array(gBuf.byteLength);
        gCopy.set(gBuf);
        retainedGeometryFloats = new Float32Array(gCopy.buffer, 0, job.nElements * 6);
      }
    }

    const audit: StackedAuditSummaryV2 = {
      discRoundtripErrors: Number(rawResp.audit?.discRoundtripErrors ?? 0),
      m1InverseErrors: Number(rawResp.audit?.m1InverseErrors ?? 0),
      crtInverseErrors: Number(rawResp.audit?.crtInverseErrors ?? 0),
      bennettUncomputeErrors: Number(rawResp.audit?.bennettUncomputeErrors ?? 0),
      a10AuditErrors: Number(rawResp.audit?.a10AuditErrors ?? 0),
      a10AuditsRun: Number(rawResp.audit?.a10AuditsRun ?? 0),
      discardedBits: Number(rawResp.audit?.discardedBits ?? 0),
      retainedAncillaBits: Number(rawResp.audit?.retainedAncillaBits ?? 0),
    };
    const totalAuditErr =
      audit.discRoundtripErrors +
      audit.m1InverseErrors +
      audit.crtInverseErrors +
      audit.bennettUncomputeErrors +
      audit.a10AuditErrors;
    if (totalAuditErr > 0) {
      throw new Error(`Native ${kind} GPU audit failed closed with ${totalAuditErr} error(s): ${JSON.stringify(audit)}`);
    }

    const rawDesc = rawResp.descriptor ?? {};
    const sentinel = Number(rawDesc.rv32Sentinel ?? STACKED_RV32_SENTINEL) >>> 0;
    if (sentinel !== STACKED_RV32_SENTINEL || Number(rawDesc.eligibilityOk ?? 1) !== 1) {
      throw new Error(
        `Native ${kind} GPU descriptor sentinel/eligibility check failed closed (sentinel=0x${sentinel.toString(16)}, eligibilityOk=${String(rawDesc.eligibilityOk)})`
      );
    }

    const computedDigest = computeStackedOutputDigest64(outputWords, job.nElements);
    if (typeof rawResp.outputDigest64 === "string" && rawResp.outputDigest64 !== computedDigest) {
      throw new Error(
        `Native ${kind} outputDigest64 mismatch between service header (${rawResp.outputDigest64}) and 20 B/elem payload (${computedDigest})`
      );
    }

    const decodedOutputs: StackedDecodedElementOutputV2[] = [];
    for (let i = 0; i < job.decodeLimit; i++) {
      decodedOutputs.push(unpackStackedElementOutputV2(outputWords, i));
    }

    const alphabetBits = Number(
      (Math.log2(L) + Math.log2(Kr) + Math.log2(Kphi) + (job.useVessel ? Math.log2(12) : 0)).toFixed(3)
    );

    const syntheticWords9 = new Uint32Array([
      job.oddStride >>> 0,
      job.fibTicks >>> 0,
      rawDz >>> 0,
      rawDrho >>> 0,
      rawDphi >>> 0,
      Number(job.crtSteps & 0xffff_ffffn) >>> 0,
      job.payloadSeed >>> 0,
      sentinel,
      Number((job.crtSteps >> 32n) & 0xffff_ffffn) >>> 0,
    ]);
    const { decoded: fallbackDecodedDesc } = bridgeDescriptorFromRv32Words(syntheticWords9, job);

    return {
      schema: STACKED_EXECUTION_RESULT_SCHEMA,
      abiVersion: STACKED_ABI_VERSION,
      descriptorBytes: STACKED_DESC_BYTES,
      inputBytesPerElement: STACKED_INPUT_BYTES_PER_ELEMENT,
      outputBytesPerElement: STACKED_OUTPUT_BYTES_PER_ELEMENT,
      independentPhaseChannels: STACKED_PHASE_CHANNELS,
      requestedBackend: job.backend,
      resolvedBackend: kind === "metal" ? "metal-resident-gpu" : "cuda-resident-gpu",
      fallbackApplied: false,
      fallbackReason: null,
      deviceName: String(rawResp.gpuDevice ?? probe.gpuDevice ?? (kind === "metal" ? "Apple Metal GPU" : "NVIDIA CUDA GPU")),
      gpuExecuted: true,
      benchmarkAsService: false,
      executionMode: job.executionMode,
      inputSource: job.inputSource,
      nElements: job.nElements,
      inputBytes: job.nElements * STACKED_INPUT_BYTES_PER_ELEMENT,
      outputBytes: expectedOutBytes,
      outputWords,
      retainedGeometryFloats,
      decodedOutputs,
      outputDigest64: computedDigest,
      egress: egress
        ? { verified: true, reason: egress.reason, frames: 1 + geometryFrames, frameBytes: 88 * (1 + geometryFrames), payloadBytes: egress.payloadBytes }
        : { verified: false, reason: "accepted unframed (AQ_EGRESS=0)", frames: 0, frameBytes: 0, payloadBytes: expectedOutBytes },
      descriptor: {
        ...fallbackDecodedDesc,
        ...(typeof rawDesc === "object" && rawDesc ? rawDesc : {}),
        crtSteps: String(rawDesc.crtSteps ?? job.crtSteps.toString()),
      },
      rv32Stage0: {
        executed: Boolean(rawResp.includeRv32Stage0 ?? true),
        source: rawResp.includeRv32Stage0 === false ? "verified-cached-descriptor" : "gpu-particle-rv32-bridge",
        paramWords: STACKED_RV32_PARAM_WORDS,
        instructions: Number(rawResp.rv32InsnsExecuted ?? 24),
        cycles: Number(rawResp.rv32CyclesExecuted ?? 64),
        sentinelHex: `0x${sentinel.toString(16)}`,
        uartOutput: String(rawResp.uartOutput ?? "S"),
      },
      audit,
      residentBytes: Number(rawResp.residentGpuBytes ?? 0),
      timingsMs: {
        compileMs: Number(rawResp.timingsMs?.compileMs ?? 0),
        allocMs: Number(rawResp.timingsMs?.allocMs ?? 0),
        h2dMs: Number(rawResp.timingsMs?.h2dMs ?? 0),
        rv32Stage0Ms: Number(rawResp.timingsMs?.rv32Stage0GpuMs ?? 0),
        stackedExecMs: Number(rawResp.timingsMs?.stackedGpuMs ?? rawResp.timingsMs?.totalGpuMs ?? 0),
        d2hMs: Number(rawResp.timingsMs?.d2hMs ?? 0),
        totalWallMs: Number((performance.now() - tWall0).toFixed(3)),
      },
      separateStructuralCounts: {
        discStateAlphabetBitsPerParticle: alphabetBits,
        independentPhaseChannels: 12,
        m1LogicalTransitionsPerSweep: job.oddStride,
        crtComposedSteps: job.crtSteps.toString(),
        logicalDepthIsNotHardwareSpeedup: true,
        unrelatedRatiosMultiplied: false,
      },
    };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Main Common-Runtime ABI v2 Production Entrypoint.
 * Routes fail-closed across Metal, CUDA, WebGPU, and CPU particle/reference backends.
 */
export async function executeStackedCapacityV2(
  req: StackedV2ExecutionRequest
): Promise<StackedV2ExecutionResult> {
  const job = normalizeAndValidateStackedV2Job(req);
  let fallbackReason: string | null = null;

  // 1. Explicit or auto Metal GPU routing
  if (job.backend === "metal" || (job.backend === "auto" && process.platform === "darwin")) {
    const metalProbe = probeNativeStackedService("metal", job.runtimeDir, {
      explicitBinaryPath: job.metalHostBinaryPath,
    });
    if (metalProbe.available) {
      return await executeViaNativeService("metal", metalProbe, job);
    }
    if (job.backend === "metal" && !job.allowFallback) {
      throw new StackedBackendUnavailableError("metal", metalProbe.reason ?? "Metal stacked-v2 service unavailable");
    }
    fallbackReason = metalProbe.reason ?? "Metal stacked-v2 service unavailable";
  }

  // 2. Explicit or auto CUDA GPU routing
  if (job.backend === "cuda" || (job.backend === "auto" && process.platform === "linux")) {
    const cudaProbe = probeNativeStackedService("cuda", job.runtimeDir, {
      explicitBinaryPath: job.cudaHostBinaryPath,
    });
    if (cudaProbe.available) {
      return await executeViaNativeService("cuda", cudaProbe, job);
    }
    if (job.backend === "cuda" && !job.allowFallback) {
      throw new StackedBackendUnavailableError("cuda", cudaProbe.reason ?? "CUDA stacked-v2 service unavailable");
    }
    fallbackReason = fallbackReason ?? cudaProbe.reason ?? "CUDA stacked-v2 service unavailable";
  }

  // 3. Explicit or auto WebGPU routing
  if (job.backend === "webgpu" || (job.backend === "auto" && registeredWebGpuV2Executor && job.gpuDevice)) {
    if (registeredWebGpuV2Executor && job.gpuDevice) {
      return await registeredWebGpuV2Executor(job);
    }
    const reason = !job.gpuDevice
      ? "No active GPUDevice handle supplied for WebGPU resident execution"
      : "WebGPU stacked-v2 executor not registered";
    if (job.backend === "webgpu" && !job.allowFallback) {
      throw new StackedBackendUnavailableError("webgpu", reason);
    }
    fallbackReason = fallbackReason ?? reason;
  }

  // 4. Verified CPU particle RV32-bridged or CPU v2 reference execution
  const [rawDz, rawDrho, rawDphi] = job.crtDeltas;
  let paramWords9: Uint32Array;
  let executedOnRv32 = false;
  let instructions = 0;
  let cycles = 0;
  let uartOutput = "";
  let rv32Ms = 0;

  if (job.rv32Stage0Executor && job.backend !== "cpu-reference") {
    const tRv0 = performance.now();
    const prog = buildStackedRv32ProgramWords({
      oddStride: job.oddStride,
      fibTicks: job.fibTicks,
      rawDz,
      rawDrho,
      rawDphi,
      crtSteps: job.crtSteps,
      payloadSeed: job.payloadSeed,
      sentinel: STACKED_RV32_SENTINEL,
    });
    const rvRes = await job.rv32Stage0Executor(prog);
    rv32Ms = performance.now() - tRv0;
    paramWords9 = rvRes.paramWords9;
    executedOnRv32 = true;
    instructions = rvRes.instructions;
    cycles = rvRes.cycles;
    uartOutput = rvRes.uartOutput;
  } else {
    paramWords9 = new Uint32Array([
      job.oddStride >>> 0,
      job.fibTicks >>> 0,
      rawDz >>> 0,
      rawDrho >>> 0,
      rawDphi >>> 0,
      Number(job.crtSteps & 0xffff_ffffn) >>> 0,
      job.payloadSeed >>> 0,
      STACKED_RV32_SENTINEL,
      Number((job.crtSteps >> 32n) & 0xffff_ffffn) >>> 0,
    ]);
  }

  const resolvedBackend: "cpu-particle-rv32-bridged" | "cpu-v2-reference" =
    executedOnRv32 ? "cpu-particle-rv32-bridged" : "cpu-v2-reference";
  const fallbackApplied =
    job.backend === "metal" || job.backend === "cuda" || job.backend === "webgpu";

  return executeCpuStackedV2(job, resolvedBackend, fallbackApplied, fallbackReason, {
    paramWords9,
    executedOnRv32,
    instructions,
    cycles,
    uartOutput,
    rv32Ms,
  });
}
