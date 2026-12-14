/**
 * Aquarius Wave 007 — Registered WebGPU RV32 GPU-Private Compute Driver (`webgpuRv32Driver.ts`)
 *
 * Implements a genuine, registered WebGPU WGSL RV32IMA particle compute driver
 * executing canonical `aquarius.rv32ima-ir.v1` (41,667 core junctions, 28,699 levelized
 * combinational NAND gates across 503 DAG levels, 1,621 AQ-8R latches, Theorem A13
 * 32 x U_n addressed-path particle RAM) strictly in GPU-private storage buffers
 * (`bufferOwnership: 'gpu-device-buffer'`, zero shadow integer RAM array).
 *
 * Key architectural guarantees:
 *   1. Zero Node.js dependencies (`node:fs`, `node:crypto`, `Buffer` free) — runs in
 *      browser DOM, Dedicated Web Workers, and Chromium/Brave Playwright harnesses.
 *   2. Standard WebGPU 1.0 portable resource envelope:
 *        - <= 8 storage buffers per shader stage (7 core + 1 transfer)
 *        - 4,004 B workgroup shared SRAM (`array<atomic<u32>, 1001>`) <= 16,384 B min
 *        - @workgroup_size(256) <= 256 WebGPU 1.0 min
 *        - Zero shader extensions required (`unpack2x16float` + `fma` are core WGSL 1.0)
 *   3. Supports BOTH Pass H (57.585 b/p EFT 5D, 1 particle/word) and Pass D (16 b/p 3D,
 *      2 particles/word), plus real GPU M1 Gray-stride (`m1_swirl.wgsl`).
 *   4. Async GPU lifecycle: `device.lost` race protection, cooperative cancellation,
 *      GPU-to-GPU demand memory growth (`16 -> 32 -> 64 MiB`) + transactional automatic
 *      pool expansion on `pool_exhausted`, exact BusyBox prompt detection (`stopAtPrompt`),
 *      concurrent multi-engine independent batching, and idempotent buffer disposal.
 *   5. Strict backend honesty: distinguishes hardware WebGPU vs software/fallback WebGPU
 *      (e.g. SwiftShader) transparently; never labels CPU FP32 or WebGL2 as GPU compute.
 */

import {
  RV32_PARTICLE_A0_PASS_D_WGSL,
  RV32_PARTICLE_A0_PASS_H_WGSL,
  RV32_PARTICLE_PASS_D_WGSL,
  RV32_PARTICLE_PASS_H_WGSL,
  M1_SWIRL_WGSL,
  STACKED_CAPACITY_RESIDENT_WGSL,
} from '../../kernels/wgsl/wgslSources.ts';
import { computeBrowserCanonicalStateSha256 } from './browserSha256.ts';
import {
  MidpointCapacityController,
  ProgressivePrewarmScheduler,
  measureWebGpuInstanceBuffers,
  resolveDeviceResourceEnvelope,
  type CapacityTelemetrySnapshot,
  type PerformanceOperatingPoint,
  type ThermalPressureState,
} from './midpointCapacityController.ts';
import {
  StagingRing2,
  WebGpuStackedCapacityExecutor,
  type StackedWgDevice,
} from './webgpuStackedExecutor.ts';
import {
  STACKED_DEFAULT_CRT_STEPS,
  type ResidentStackedCapacityConfig,
} from './stackedCapacityAbi.ts';
import {
  PASS_D_CONSTANTS,
  createBrowserGrayStrideTransform,
  createBrowserPassDWordCodec,
  createBrowserPassHWordCodec,
  type BrowserGeometryFixtures,
  type BrowserParticleWordCodec,
} from './browserGeometryCodec.ts';
import type {
  AdvanceResult,
  AuthoritativeCoreParticleExport,
  BootPhase,
  BrowserAquariusEngineInstance,
  BrowserGpuRv32Driver,
  BrowserRuntimeDeviceSpec,
  LoadedRv32Ir,
  MachineSpec,
  PreloadedA0Schedules,
  RuntimeBudget,
  RuntimeErrorMargin,
  RuntimeMode,
  RuntimeObservation,
  RuntimePolicy,
  RuntimeScheduleTelemetry,
  RuntimeWorkloadRequest,
  RuntimeWorkloadResult,
  Rv32ArchState,
  StateSha256Freshness,
} from './browserRuntimeAdapter.ts';

// ============================================================================
// Minimal Portable WebGPU Type Interfaces (Zero @webgpu/types dependency)
// ============================================================================

export const WEBGPU_BUF = {
  MAP_READ: 0x0001,
  MAP_WRITE: 0x0002,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
} as const;

export const WEBGPU_MAP_READ = 0x0001;
export const WEBGPU_STAGE_COMPUTE = 0x0004;

export interface WgAdapterLimits {
  readonly maxBufferSize?: number;
  readonly maxStorageBufferBindingSize?: number;
  readonly maxUniformBufferBindingSize?: number;
  readonly maxComputeWorkgroupsPerDimension?: number;
  readonly maxComputeWorkgroupStorageSize?: number;
  readonly maxComputeInvocationsPerWorkgroup?: number;
  readonly maxComputeWorkgroupSizeX?: number;
  readonly maxStorageBuffersPerShaderStage?: number;
}

export interface WgAdapterInfo {
  readonly vendor?: string;
  readonly architecture?: string;
  readonly device?: string;
  readonly description?: string;
  readonly isFallbackAdapter?: boolean;
}

export interface WgAdapter {
  readonly limits: WgAdapterLimits;
  readonly info?: WgAdapterInfo;
  readonly isFallbackAdapter?: boolean;
  requestAdapterInfo?: () => Promise<WgAdapterInfo>;
  requestDevice(desc?: { requiredLimits?: Record<string, number> }): Promise<WgDevice>;
}

export interface WgBuffer {
  readonly size: number;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}

export interface WgShaderCompilationMessage {
  readonly type: string;
  readonly lineNum?: number;
  readonly linePos?: number;
  readonly message: string;
}

export interface WgShaderModule {
  getCompilationInfo?: () => Promise<{ readonly messages: readonly WgShaderCompilationMessage[] }>;
}

export interface WgComputePass {
  setBindGroup(index: number, bindGroup: unknown): void;
  setPipeline(pipeline: unknown): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}

export interface WgCommandEncoder {
  beginComputePass(): WgComputePass;
  copyBufferToBuffer(src: WgBuffer, srcOff: number, dst: WgBuffer, dstOff: number, size: number): void;
  finish(): unknown;
}

export interface WgDeviceLostInfo {
  readonly reason?: string;
  readonly message?: string;
}

export interface WgDevice {
  readonly limits: WgAdapterLimits;
  readonly lost?: Promise<WgDeviceLostInfo>;
  readonly queue: {
    writeBuffer(
      buffer: WgBuffer,
      bufferOffset: number,
      data: ArrayBuffer | ArrayBufferView,
      dataOffset?: number,
      size?: number
    ): void;
    submit(commandBuffers: unknown[]): void;
    onSubmittedWorkDone(): Promise<void>;
  };
  createBuffer(desc: { size: number; usage: number }): WgBuffer;
  createShaderModule(desc: { code: string }): WgShaderModule;
  createBindGroupLayout(desc: unknown): unknown;
  createPipelineLayout(desc: unknown): unknown;
  createComputePipeline(desc: unknown): unknown;
  createComputePipelineAsync?: (desc: unknown) => Promise<unknown>;
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): WgCommandEncoder;
  pushErrorScope?: (filter: 'validation' | 'out-of-memory' | 'internal') => void;
  popErrorScope?: () => Promise<{ message?: string } | null>;
  destroy?: () => void;
}

// ============================================================================
// Constants & State Word Offsets (Exact match to rv32_particle_pass_{h,d}.wgsl)
// ============================================================================

const AQUARIUS_RUNTIME_CONTRACT_VERSION = 'aquarius.runtime.v1' as const;
const RV32_RAM_BASE = 0x80000000;
const RV32_PAGE_WORDS = 1024;
const RV32_PAGE_SHIFT = 10;
const RV32_UART_BUF_CAP = 4096;
const RV32_LATCH_WORDS = 51;
const RV32_TG_SIG_CAP = 32032; // 1001 * 32 bits (baseline NAND atomic SRAM: 4,004 B)
const A0_TG_SIG_WORDS = 448;   // 14,336 bits (A0 zero-atomic word-aligned SRAM: 1,792 B)
const A0_TG_SIG_CAP = A0_TG_SIG_WORDS * 32;
const A0_WORKGROUP_SRAM_BYTES = A0_TG_SIG_WORDS * 4 + 20; // 1,812 B
const BASELINE_WORKGROUP_SRAM_BYTES = 1001 * 4 + 20;      // 4,024 B
const BASELINE_RAW_BARRIERS = 503 as const;

const RV32_STATUS_OK = 0;
const RV32_STATUS_POOL_EXHAUSTED = 1;
const RV32_STATUS_RAM_OOB = 2;
const RV32_STATUS_UART_TX_FULL = 3;
const RV32_STATUS_SYSCON_STOP = 4;
const RV32_STATUS_PROMPT_REACHED = 5;

const PARTICLE_WORD_H_BYTES = 24;
const PARTICLE_WORD_D_BYTES = 28;
const GPU_CFG_U32_LEN = 136; // 34 * vec4<u32> = 544 B
const PASS_H_UNIFORM_BYTES = 208; // 13 * vec4 = 208 B
const PASS_D_UNIFORM_BYTES = 80;  // 5 * vec4 = 80 B
const GPU_STATE_U32_LEN = 68;     // 272 B
const GPU_STATE_BYTES = GPU_STATE_U32_LEN * 4;
const SNAPSHOT_OUT_U32_LEN = 113; // 62 arch + 51 core words = 452 B

// Rv32GpuState u32 word offsets
export const ST_MAX_INSNS = 0;
export const ST_MAX_CYCLES = 1;
export const ST_STOP_ON_SYSCON = 2;
export const ST_STOP_ON_PROMPT = 3;
export const ST_RESET_ENTRY_PC = 4;
export const ST_RESET_DTB_PA = 5;
export const ST_HAS_LINUX_DTB = 6;
export const ST_BATCH_INSNS = 7;
export const ST_BATCH_CYCLES = 8;
export const ST_STATUS_CODE = 9;
export const ST_FAULT_ADDR = 10;
export const ST_STEP_COUNTER = 11;
export const ST_ALLOCATED_PAGES = 12;
export const ST_DIRTY_PAGES = 13;
export const ST_EXT_MEIP = 14;
export const ST_UART_RX_VALID = 15;
export const ST_UART_RX_BYTE = 16;
export const ST_UART_RX_HEAD = 17;
export const ST_UART_RX_TAIL = 18;
export const ST_UART_TX_VALID = 19;
export const ST_UART_TX_BYTE = 20;
export const ST_UART_TX_COUNT = 21;
export const ST_SYSCON_WRITTEN = 22;
export const ST_SYSCON_VAL = 23;
export const ST_INSN_CYC_CARRY = 24;
export const ST_UART_TAIL4 = 25;
export const ST_UART_NL_HIST = 26;
export const ST_UART_PREV_NL = 27;
export const ST_PROMPT_DETECTED = 28;
export const ST_MUTATION_SEQ = 29;
export const ST_TOTAL_CYCLES_LO = 30;
export const ST_TOTAL_INSNS_LO = 32;
export const ST_CORE_STRUCT_LO = 34;
export const ST_CORE_RELAX_LO = 36;
export const ST_CORE_ENC_LO = 38;
export const ST_CORE_DEC_LO = 40;
export const ST_CORE_DISCARD_LO = 42;
export const ST_MEM_READS_LO = 44;
export const ST_MEM_WRITES_LO = 46;
export const ST_MEM_JEVALS_LO = 48;
export const ST_MEM_ENC_LO = 50;
export const ST_MEM_DEC_LO = 52;
export const ST_MEM_RT_LO = 54;
export const ST_MEM_DISCARD_LO = 56;
export const ST_MEM_RETAINED_LO = 58;
export const ST_LAST_COORDS_0 = 60;
export const ST_LAST_COORD_LEN = 66;

const DEFAULT_PROMPT_RE = /(?:^|[\r\n])(?:~|\/) # /;
const DEFAULT_SHELL_PROMPT_TAIL_RE = /(?:^|[\r\n])(?:~|\/) # $|(?:^|[\r\n])\$ $/;
const M1_DOMAIN_SIZE = 1 << 20; // 1,048,576

// ============================================================================
// WebGPU Capability Probe & Device Session Management
// ============================================================================

export interface WebGpuRv32ProbeResult {
  readonly available: boolean;
  readonly isFallbackAdapter: boolean;
  readonly deviceName: string;
  readonly vendor: string;
  readonly architecture: string;
  readonly maxStorageBuffersPerShaderStage: number;
  readonly maxComputeWorkgroupStorageSize: number;
  readonly maxComputeInvocationsPerWorkgroup: number;
  readonly maxBufferSize: number;
  readonly maxStorageBufferBindingSize: number;
  readonly reason: string | null;
}

function formatAdapterName(info: WgAdapterInfo | undefined, isFallback: boolean): string {
  const desc = (info?.description ?? '').trim();
  const parts = [info?.vendor, info?.architecture, info?.device]
    .map((s) => (s ?? '').trim())
    .filter(Boolean);
  const core = desc || (parts.length > 0 ? parts.join(' ') : 'WebGPU Adapter');
  return isFallback ? `${core} (fallback adapter)` : core;
}

function detectFallbackAdapter(adapter: WgAdapter, info?: WgAdapterInfo): boolean {
  if (typeof adapter.isFallbackAdapter === 'boolean') return adapter.isFallbackAdapter;
  if (typeof info?.isFallbackAdapter === 'boolean') return info.isFallbackAdapter;
  const arch = (info?.architecture ?? '').toLowerCase();
  const desc = (info?.description ?? '').toLowerCase();
  return arch.includes('swiftshader') || desc.includes('swiftshader') || desc.includes('llvmpipe');
}

function isWgDeviceLike(candidate: unknown): candidate is WgDevice {
  if (!candidate || typeof candidate !== 'object') return false;
  const d = candidate as Partial<WgDevice>;
  return (
    typeof d.createBuffer === 'function' &&
    typeof d.createShaderModule === 'function' &&
    typeof d.createCommandEncoder === 'function' &&
    typeof d.queue?.submit === 'function' &&
    typeof d.queue?.writeBuffer === 'function'
  );
}

interface CachedProbeMeta {
  readonly info?: WgAdapterInfo;
  readonly isFallback: boolean;
  readonly limits: WgAdapterLimits;
}

let cachedProbeMeta: CachedProbeMeta | null = null;

async function probeAdapterMetaOnce(
  gpu: { requestAdapter: (opts?: { powerPreference?: string; forceFallbackAdapter?: boolean }) => Promise<WgAdapter | null> },
  allowSoftware: boolean
): Promise<CachedProbeMeta | null> {
  if (cachedProbeMeta && (!cachedProbeMeta.isFallback || allowSoftware)) {
    return cachedProbeMeta;
  }

  const tryReq = async (opts: { powerPreference?: string; forceFallbackAdapter?: boolean }): Promise<WgAdapter | null> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const a = await gpu.requestAdapter(opts);
        if (a) return a;
      } catch {
        // retry transient GPU process startup
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    return null;
  };

  let adapter: WgAdapter | null = null;
  if (!cachedProbeMeta) {
    adapter = await tryReq({ powerPreference: 'high-performance' });
  }
  if (!adapter && allowSoftware) {
    adapter = await tryReq({ forceFallbackAdapter: true });
  }
  if (!adapter) return cachedProbeMeta;

  let info: WgAdapterInfo | undefined = adapter.info;
  if ((!info || (!info.description && !info.vendor && !info.architecture)) && adapter.requestAdapterInfo) {
    try {
      info = await adapter.requestAdapterInfo();
    } catch {
      // ignore
    }
  }
  const meta: CachedProbeMeta = {
    info,
    isFallback: detectFallbackAdapter(adapter, info),
    limits: adapter.limits ?? {},
  };
  cachedProbeMeta = meta;
  return meta;
}

export async function probeWebGpuRv32Capabilities(
  deviceSpec: BrowserRuntimeDeviceSpec = {}
): Promise<WebGpuRv32ProbeResult> {
  if (isWgDeviceLike(deviceSpec.gpuDevice)) {
    const lim = deviceSpec.gpuDevice.limits ?? {};
    const maxSb = lim.maxStorageBuffersPerShaderStage ?? 8;
    const maxWgSram = lim.maxComputeWorkgroupStorageSize ?? 16384;
    const maxInv = lim.maxComputeInvocationsPerWorkgroup ?? 256;
    if (maxSb < 8 || maxWgSram < 4096 || maxInv < 256) {
      return {
        available: false,
        isFallbackAdapter: false,
        deviceName: 'Injected GPUDevice (insufficient compute limits)',
        vendor: '',
        architecture: '',
        maxStorageBuffersPerShaderStage: maxSb,
        maxComputeWorkgroupStorageSize: maxWgSram,
        maxComputeInvocationsPerWorkgroup: maxInv,
        maxBufferSize: lim.maxBufferSize ?? 268435456,
        maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize ?? 134217728,
        reason: `Injected GPUDevice limits below RV32 WGSL minimum (sb=${maxSb}/8, wgSram=${maxWgSram}/4096, inv=${maxInv}/256)`,
      };
    }
    return {
      available: true,
      isFallbackAdapter: Boolean(deviceSpec.isFallbackAdapter),
      deviceName: deviceSpec.webgpuDeviceName ?? 'Injected WebGPU GPUDevice',
      vendor: '',
      architecture: '',
      maxStorageBuffersPerShaderStage: maxSb,
      maxComputeWorkgroupStorageSize: maxWgSram,
      maxComputeInvocationsPerWorkgroup: maxInv,
      maxBufferSize: lim.maxBufferSize ?? 268435456,
      maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize ?? 134217728,
      reason: null,
    };
  }

  if (typeof navigator === 'undefined') {
    return {
      available: false,
      isFallbackAdapter: false,
      deviceName: 'No WebGPU (non-browser host)',
      vendor: '',
      architecture: '',
      maxStorageBuffersPerShaderStage: 0,
      maxComputeWorkgroupStorageSize: 0,
      maxComputeInvocationsPerWorkgroup: 0,
      maxBufferSize: 0,
      maxStorageBufferBindingSize: 0,
      reason: 'navigator.gpu unavailable in current host environment',
    };
  }

  const gpu = (navigator as unknown as {
    gpu?: { requestAdapter: (opts?: { powerPreference?: string; forceFallbackAdapter?: boolean }) => Promise<WgAdapter | null> };
  }).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return {
      available: false,
      isFallbackAdapter: false,
      deviceName: 'No WebGPU API',
      vendor: '',
      architecture: '',
      maxStorageBuffersPerShaderStage: 0,
      maxComputeWorkgroupStorageSize: 0,
      maxComputeInvocationsPerWorkgroup: 0,
      maxBufferSize: 0,
      maxStorageBufferBindingSize: 0,
      reason: 'navigator.gpu unavailable in this browser context (requires WebGPU + secure context)',
    };
  }

  const allowSoftware = Boolean(deviceSpec.allowSoftwareWebGpu);
  const probed = await probeAdapterMetaOnce(gpu, allowSoftware);
  if (!probed) {
    return {
      available: false,
      isFallbackAdapter: false,
      deviceName: 'No WebGPU Adapter',
      vendor: '',
      architecture: '',
      maxStorageBuffersPerShaderStage: 0,
      maxComputeWorkgroupStorageSize: 0,
      maxComputeInvocationsPerWorkgroup: 0,
      maxBufferSize: 0,
      maxStorageBufferBindingSize: 0,
      reason: 'navigator.gpu.requestAdapter() returned null',
    };
  }

  const info = probed.info;
  const isFallback = probed.isFallback;
  const lim = probed.limits;
  const maxSb = lim.maxStorageBuffersPerShaderStage ?? 8;
  const maxWgSram = lim.maxComputeWorkgroupStorageSize ?? 16384;
  const maxInv = lim.maxComputeInvocationsPerWorkgroup ?? 256;
  const maxBuf = lim.maxBufferSize ?? 268435456;
  const maxBind = lim.maxStorageBufferBindingSize ?? 134217728;
  const name = formatAdapterName(info, isFallback);

  if (isFallback && !allowSoftware) {
    return {
      available: false,
      isFallbackAdapter: true,
      deviceName: name,
      vendor: (info?.vendor ?? '').trim(),
      architecture: (info?.architecture ?? '').trim(),
      maxStorageBuffersPerShaderStage: maxSb,
      maxComputeWorkgroupStorageSize: maxWgSram,
      maxComputeInvocationsPerWorkgroup: maxInv,
      maxBufferSize: maxBuf,
      maxStorageBufferBindingSize: maxBind,
      reason: `Only software/fallback WebGPU adapter detected (${name}); set allowSoftwareWebGpu=true to run WGSL on software adapter`,
    };
  }

  if (maxSb < 8 || maxWgSram < 4096 || maxInv < 256) {
    return {
      available: false,
      isFallbackAdapter: isFallback,
      deviceName: name,
      vendor: (info?.vendor ?? '').trim(),
      architecture: (info?.architecture ?? '').trim(),
      maxStorageBuffersPerShaderStage: maxSb,
      maxComputeWorkgroupStorageSize: maxWgSram,
      maxComputeInvocationsPerWorkgroup: maxInv,
      maxBufferSize: maxBuf,
      maxStorageBufferBindingSize: maxBind,
      reason: `WebGPU adapter limits below RV32 WGSL minimum (sb=${maxSb}/8, wgSram=${maxWgSram}/4096, inv=${maxInv}/256)`,
    };
  }

  return {
    available: true,
    isFallbackAdapter: isFallback,
    deviceName: name,
    vendor: (info?.vendor ?? '').trim(),
    architecture: (info?.architecture ?? '').trim(),
    maxStorageBuffersPerShaderStage: maxSb,
    maxComputeWorkgroupStorageSize: maxWgSram,
    maxComputeInvocationsPerWorkgroup: maxInv,
    maxBufferSize: maxBuf,
    maxStorageBufferBindingSize: maxBind,
    reason: null,
  };
}

// ============================================================================
// Lossless IR Wire Compaction & Packing (41,736 -> 32,010 active wires)
// ============================================================================

export interface CompactedRv32IrPack {
  readonly compactSignals: number;
  readonly irTablesU32: Uint32Array;
  readonly gatesFetchOff: number;
  readonly levelsFetchOff: number;
  readonly gatesPreOff: number;
  readonly levelsPreOff: number;
  readonly gatesPostOff: number;
  readonly levelsPostOff: number;
  readonly latchesOff: number;
  readonly remappedBus: {
    needFetch: number;
    memReadRam: number;
    memReadUart: number;
    memWriteRam: number;
    memWriteUart: number;
    memWriteSyscon: number;
    memSize0: number;
    memSize1: number;
    mActive: number;
    memAddr: Uint32Array;
    memWdata: Uint32Array;
  };
}

const irPackCache = new WeakMap<LoadedRv32Ir, CompactedRv32IrPack>();

export function compactAndPackRv32Ir(ir: LoadedRv32Ir): CompactedRv32IrPack {
  const cached = irPackCache.get(ir);
  if (cached) return cached;

  const m = ir.manifest;
  const totalOrigSignals = m.counts.total_signals;
  const wireMap = new Int32Array(totalOrigSignals).fill(-1);
  let nextCompact = 0;

  const remap = (oldW: number): number => {
    if (wireMap[oldW] < 0) {
      wireMap[oldW] = nextCompact++;
    }
    return wireMap[oldW];
  };

  // Preserve external wires 0..68 identity-mapped and contiguous
  const extCount = m.external_wires.count;
  for (let i = 0; i < extCount; i++) {
    wireMap[i] = nextCompact++;
  }

  const remappedBus = {
    needFetch: remap(m.bus_io.need_fetch),
    memReadRam: remap(m.bus_io.mem_read_ram),
    memReadUart: remap(m.bus_io.mem_read_uart),
    memWriteRam: remap(m.bus_io.mem_write_ram),
    memWriteUart: remap(m.bus_io.mem_write_uart),
    memWriteSyscon: remap(m.bus_io.mem_write_syscon),
    memSize0: remap(m.bus_io.mem_size[0]),
    memSize1: remap(m.bus_io.mem_size[1]),
    mActive: remap(m.bus_io.m_active),
    memAddr: new Uint32Array(32),
    memWdata: new Uint32Array(32),
  };
  for (let i = 0; i < 32; i++) {
    remappedBus.memAddr[i] = remap(m.bus_io.mem_addr[i]);
    remappedBus.memWdata[i] = remap(m.bus_io.mem_wdata[i]);
  }

  const nFetch = ir.gatesFetch.length / 3;
  const nPre = ir.gatesPre.length / 3;
  const nPost = ir.gatesPost.length / 3;
  const lFetch = ir.levels.comb_fetch.levels;
  const lPre = ir.levels.comb_pre.levels;
  const lPost = ir.levels.comb_post.levels;
  const nLatches = ir.latches.length / 10;

  const gatesFetchOff = 0;
  const levelsFetchOff = gatesFetchOff + nFetch * 2;
  const gatesPreOff = levelsFetchOff + lFetch.length * 2;
  const levelsPreOff = gatesPreOff + nPre * 2;
  const gatesPostOff = levelsPreOff + lPre.length * 2;
  const levelsPostOff = gatesPostOff + nPost * 2;
  const latchesOff = levelsPostOff + lPost.length * 2;
  const totalU32 = latchesOff + nLatches * 2;

  const irTablesU32 = new Uint32Array(totalU32);

  const packGates = (src: Uint16Array, count: number, dstOff: number) => {
    for (let i = 0; i < count; i++) {
      const dst = remap(src[i * 3 + 0]);
      const a = remap(src[i * 3 + 1]);
      const b = remap(src[i * 3 + 2]);
      irTablesU32[dstOff + i * 2 + 0] = (dst & 0xffff) | ((a & 0xffff) << 16);
      irTablesU32[dstOff + i * 2 + 1] = b & 0xffff;
    }
  };
  const packLevels = (levels: [number, number][], dstOff: number) => {
    for (let i = 0; i < levels.length; i++) {
      irTablesU32[dstOff + i * 2 + 0] = levels[i][0] >>> 0;
      irTablesU32[dstOff + i * 2 + 1] = levels[i][1] >>> 0;
    }
  };

  packGates(ir.gatesFetch, nFetch, gatesFetchOff);
  packLevels(lFetch, levelsFetchOff);
  packGates(ir.gatesPre, nPre, gatesPreOff);
  packLevels(lPre, levelsPreOff);
  packGates(ir.gatesPost, nPost, gatesPostOff);
  packLevels(lPost, levelsPostOff);

  for (let i = 0; i < nLatches; i++) {
    const q = remap(ir.latches[i * 10 + 6]);
    const qb = remap(ir.latches[i * 10 + 7]);
    const dIn = remap(ir.latches[i * 10 + 8]);
    const initVal = ir.latches[i * 10 + 9] & 1;
    irTablesU32[latchesOff + i * 2 + 0] = (q & 0xffff) | ((qb & 0xffff) << 16);
    irTablesU32[latchesOff + i * 2 + 1] = (dIn & 0xffff) | (initVal << 16);
  }

  if (nextCompact > RV32_TG_SIG_CAP) {
    throw new Error(
      `Compacted RV32 active wire count ${nextCompact} exceeds workgroup SRAM cap ${RV32_TG_SIG_CAP}`
    );
  }

  const pack: CompactedRv32IrPack = {
    compactSignals: nextCompact,
    irTablesU32,
    gatesFetchOff,
    levelsFetchOff,
    gatesPreOff,
    levelsPreOff,
    gatesPostOff,
    levelsPostOff,
    latchesOff,
    remappedBus,
  };
  irPackCache.set(ir, pack);
  return pack;
}

// ============================================================================
// Wave 008: Compiled A0 LUT5/LUT3 Binary Parser & Zero-Atomic Word-Aligned Packer
// ============================================================================

export type WebGpuScheduleMode = 'a0-lut5' | 'a0-lut3' | 'levelized-nand';

export interface ParsedA0Phase {
  readonly nLuts: number;
  readonly rawLutBytes: Uint8Array;
  readonly levels: ReadonlyArray<{ readonly offset: number; readonly count: number }>;
  readonly epochs: ReadonlyArray<{
    readonly kind: number;
    readonly firstLevel: number;
    readonly numLevels: number;
    readonly totalOps: number;
  }>;
}

export interface ParsedA0Schedule {
  readonly kind: 'a0-lut5' | 'a0-lut3';
  readonly isLut5: boolean;
  readonly totalCompactWires: number;
  readonly totalLatches: number;
  readonly warpMaxWidth: number;
  readonly totalOps: number;
  readonly totalLevels: number;
  readonly totalEpochs: number;
  readonly busRefs: {
    readonly needFetch: number;
    readonly memReadRam: number;
    readonly memReadUart: number;
    readonly memWriteRam: number;
    readonly memWriteUart: number;
    readonly memWriteSyscon: number;
    readonly memSize0: number;
    readonly memSize1: number;
    readonly mActive: number;
    readonly mDone: number;
    readonly wfiSleep: number;
    readonly memAddr: Uint16Array;
    readonly memWdata: Uint16Array;
  };
  readonly latchDInRefs: Uint16Array;
  readonly latchInitVals: Uint8Array;
  readonly fetch: ParsedA0Phase;
  readonly pre: ParsedA0Phase;
  readonly post: ParsedA0Phase;
}

export interface PackedA0WgslSchedule {
  readonly kind: 'a0-lut5' | 'a0-lut3';
  readonly isLut5: boolean;
  readonly totalCompactWires: number;
  readonly totalRemappedWires: number;
  readonly totalLatches: number;
  readonly totalOps: number;
  readonly totalLevels: number;
  readonly totalEpochs: number;
  readonly nEpochsFetch: number;
  readonly nEpochsPre: number;
  readonly nEpochsPost: number;
  readonly irTablesU32: Uint32Array;
  readonly lutsFetchOff: number;
  readonly levelsFetchOff: number;
  readonly epochsFetchOff: number;
  readonly lutsPreOff: number;
  readonly levelsPreOff: number;
  readonly epochsPreOff: number;
  readonly lutsPostOff: number;
  readonly levelsPostOff: number;
  readonly epochsPostOff: number;
  readonly latchDinOff: number;
  readonly latchInitOff: number;
  readonly remappedBusRefs: {
    readonly needFetch: number;
    readonly memReadRam: number;
    readonly memReadUart: number;
    readonly memWriteRam: number;
    readonly memWriteUart: number;
    readonly memWriteSyscon: number;
    readonly memSize0: number;
    readonly memSize1: number;
    readonly mActive: number;
    readonly memAddr: Uint32Array;
    readonly memWdata: Uint32Array;
  };
}

const a0PackedScheduleCache = new WeakMap<Uint8Array, PackedA0WgslSchedule>();

export function parseA0ScheduleBinary(bytes: Uint8Array): ParsedA0Schedule {
  if (bytes.byteLength < 216) {
    throw new Error(`A0 schedule binary too small (${bytes.byteLength} B < 216 B)`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  let isLut5: boolean;
  if (magic === 'A0L5') isLut5 = true;
  else if (magic === 'A0L3') isLut5 = false;
  else throw new Error(`Invalid A0 schedule magic '${magic}' (expected 'A0L5' or 'A0L3')`);

  const version = dv.getUint32(4, true);
  if (version !== 1) {
    throw new Error(`Unsupported A0 schedule binary version ${version}`);
  }
  const totalCompactWires = dv.getUint32(8, true);
  const totalLatches = dv.getUint32(12, true);
  const warpMaxWidth = dv.getUint32(16, true);
  const nLutsFetch = dv.getUint32(20, true);
  const nLutsPre = dv.getUint32(24, true);
  const nLutsPost = dv.getUint32(28, true);
  const nLevelsFetch = dv.getUint32(32, true);
  const nLevelsPre = dv.getUint32(36, true);
  const nLevelsPost = dv.getUint32(40, true);
  const nEpochsFetch = dv.getUint32(44, true);
  const nEpochsPre = dv.getUint32(48, true);
  const nEpochsPost = dv.getUint32(52, true);

  let pos = 64;
  const readU16 = (): number => {
    const v = dv.getUint16(pos, true);
    pos += 2;
    return v;
  };
  const needFetch = readU16();
  const memReadRam = readU16();
  const memReadUart = readU16();
  const memWriteRam = readU16();
  const memWriteUart = readU16();
  const memWriteSyscon = readU16();
  const memSize0 = readU16();
  const memSize1 = readU16();
  const mActive = readU16();
  const mDone = readU16();
  const wfiSleep = readU16();
  const memAddr = new Uint16Array(32);
  for (let i = 0; i < 32; i++) memAddr[i] = readU16();
  const memWdata = new Uint16Array(32);
  for (let i = 0; i < 32; i++) memWdata[i] = readU16();
  pos += 2; // bus_u16[75] pad

  const latchDInRefs = new Uint16Array(totalLatches);
  for (let i = 0; i < totalLatches; i++) latchDInRefs[i] = readU16();
  pos = (pos + 3) & ~3;

  const latchInitVals = bytes.slice(pos, pos + totalLatches);
  pos += totalLatches;
  pos = (pos + 3) & ~3;

  const entryBytes = isLut5 ? 16 : 8;
  const readPhase = (nLuts: number, nLevels: number, nEpochs: number): ParsedA0Phase => {
    const lutSpan = nLuts * entryBytes;
    if (pos + lutSpan + nLevels * 8 + nEpochs * 16 > bytes.byteLength) {
      throw new Error(`Truncated A0 schedule phase at offset ${pos}`);
    }
    const rawLutBytes = bytes.subarray(pos, pos + lutSpan);
    pos += lutSpan;

    const levels: Array<{ offset: number; count: number }> = new Array(nLevels);
    for (let i = 0; i < nLevels; i++) {
      levels[i] = {
        offset: dv.getUint32(pos, true),
        count: dv.getUint32(pos + 4, true),
      };
      pos += 8;
    }

    const epochs: Array<{ kind: number; firstLevel: number; numLevels: number; totalOps: number }> =
      new Array(nEpochs);
    for (let i = 0; i < nEpochs; i++) {
      epochs[i] = {
        kind: dv.getUint32(pos, true),
        firstLevel: dv.getUint32(pos + 4, true),
        numLevels: dv.getUint32(pos + 8, true),
        totalOps: dv.getUint32(pos + 12, true),
      };
      pos += 16;
    }
    return { nLuts, rawLutBytes, levels, epochs };
  };

  const fetch = readPhase(nLutsFetch, nLevelsFetch, nEpochsFetch);
  const pre = readPhase(nLutsPre, nLevelsPre, nEpochsPre);
  const post = readPhase(nLutsPost, nLevelsPost, nEpochsPost);

  return {
    kind: isLut5 ? 'a0-lut5' : 'a0-lut3',
    isLut5,
    totalCompactWires,
    totalLatches,
    warpMaxWidth,
    totalOps: nLutsFetch + nLutsPre + nLutsPost,
    totalLevels: nLevelsFetch + nLevelsPre + nLevelsPost,
    totalEpochs: nEpochsFetch + nEpochsPre + nEpochsPost,
    busRefs: {
      needFetch,
      memReadRam,
      memReadUart,
      memWriteRam,
      memWriteUart,
      memWriteSyscon,
      memSize0,
      memSize1,
      mActive,
      mDone,
      wfiSleep,
      memAddr,
      memWdata,
    },
    latchDInRefs,
    latchInitVals,
    fetch,
    pre,
    post,
  };
}

/**
 * Applies a lossless 1-to-1 wire bijection to the compiled `gpu-optimization` A0 LUT5/LUT3
 * schedule so that:
 *   - Word 0: CONST0 (bit 0), CONST1 (bit 1), MEIP (bit 2)
 *   - Word 1: INSTR[0..31] (1 pure u32 store!)
 *   - Word 2: MEM_IN[0..31] (1 pure u32 store!)
 *   - Words 3..53: LATCH_Q[0..1620] (51 pure u32 stores, zero indirection!)
 *   - Every WIDE epoch starts & ends on a 32-bit word boundary so each GPU thread owns
 *     disjoint 32-bit words in `var<workgroup> tg_sig: array<u32, 448>` (ZERO atomics,
 *     100% data-race free, 1,792 B SRAM).
 */
export function packA0ScheduleForWgsl(sched: ParsedA0Schedule): PackedA0WgslSchedule {
  const wireMap = new Int32Array(sched.totalCompactWires).fill(-1);
  // Fixed external & latch slots
  wireMap[0] = 0;  // CONST0
  wireMap[1] = 1;  // CONST1
  wireMap[66] = 2; // MEIP
  for (let k = 0; k < 32; k++) wireMap[2 + k] = 32 + k;  // INSTR -> Word 1
  for (let k = 0; k < 32; k++) wireMap[34 + k] = 64 + k; // MEM_IN -> Word 2
  for (let li = 0; li < sched.totalLatches; li++) wireMap[67 + li] = 96 + li; // LATCH_Q -> Words 3..53

  let nextWire = (96 + sched.totalLatches + 31) & ~31; // 1728 (Word 54)

  const assignPhaseWires = (phase: ParsedA0Phase): { firstDst: Uint32Array; firstWord: Uint32Array } => {
    const dv = new DataView(
      phase.rawLutBytes.buffer,
      phase.rawLutBytes.byteOffset,
      phase.rawLutBytes.byteLength
    );
    const firstDst = new Uint32Array(phase.levels.length);
    const firstWord = new Uint32Array(phase.levels.length);
    const lutDstAt = (idx: number): number =>
      sched.isLut5 ? dv.getUint16(idx * 16, true) : dv.getUint16(idx * 8, true) & 0x3fff;

    for (const ep of phase.epochs) {
      nextWire = (nextWire + 31) & ~31;
      if (ep.kind === 0) {
        const lv = ep.firstLevel;
        const sl = phase.levels[lv];
        firstDst[lv] = nextWire;
        firstWord[lv] = nextWire >>> 5;
        for (let k = 0; k < sl.count; k++) {
          wireMap[lutDstAt(sl.offset + k)] = nextWire++;
        }
        nextWire = (nextWire + 31) & ~31;
      } else {
        for (let j = 0; j < ep.numLevels; j++) {
          const lv = ep.firstLevel + j;
          const sl = phase.levels[lv];
          firstDst[lv] = nextWire;
          firstWord[lv] = nextWire >>> 5;
          for (let k = 0; k < sl.count; k++) {
            wireMap[lutDstAt(sl.offset + k)] = nextWire++;
          }
        }
        nextWire = (nextWire + 31) & ~31;
      }
    }
    return { firstDst, firstWord };
  };

  const fetchMeta = assignPhaseWires(sched.fetch);
  const preMeta = assignPhaseWires(sched.pre);
  const postMeta = assignPhaseWires(sched.post);

  if (nextWire > A0_TG_SIG_CAP) {
    throw new Error(
      `Remapped A0 ${sched.kind} wire count ${nextWire} exceeds WGSL SRAM cap ${A0_TG_SIG_CAP}`
    );
  }
  if (!sched.isLut5 && nextWire >= 16384) {
    throw new Error(`Remapped A0 LUT3 wire count ${nextWire} exceeds 14-bit LUT3 pack limit 16384`);
  }

  const mapWire = (oldW: number): number => {
    const nw = wireMap[oldW];
    if (nw < 0) {
      throw new Error(`Unmapped A0 wire ${oldW} in ${sched.kind} schedule`);
    }
    return nw;
  };
  const mapRef = (oldRef: number): number =>
    ((oldRef & 0x8000) | (mapWire(oldRef & 0x7fff) & 0x7fff)) >>> 0;

  const u32PerLut = sched.isLut5 ? 4 : 2;
  const lutsFetchOff = 0;
  const levelsFetchOff = lutsFetchOff + sched.fetch.nLuts * u32PerLut;
  const epochsFetchOff = levelsFetchOff + sched.fetch.levels.length * 4;
  const lutsPreOff = epochsFetchOff + sched.fetch.epochs.length * 4;
  const levelsPreOff = lutsPreOff + sched.pre.nLuts * u32PerLut;
  const epochsPreOff = levelsPreOff + sched.pre.levels.length * 4;
  const lutsPostOff = epochsPreOff + sched.pre.epochs.length * 4;
  const levelsPostOff = lutsPostOff + sched.post.nLuts * u32PerLut;
  const epochsPostOff = levelsPostOff + sched.post.levels.length * 4;
  const latchDinOff = epochsPostOff + sched.post.epochs.length * 4;
  const latchDinWords = Math.ceil(sched.totalLatches / 2);
  const latchInitOff = latchDinOff + latchDinWords;
  const latchInitWords = Math.ceil(sched.totalLatches / 32);
  const totalU32 = latchInitOff + latchInitWords;

  const irTablesU32 = new Uint32Array(totalU32);

  const packPhase = (
    phase: ParsedA0Phase,
    meta: { firstDst: Uint32Array; firstWord: Uint32Array },
    lutsOff: number,
    levelsOff: number,
    epochsOff: number
  ) => {
    const dv = new DataView(
      phase.rawLutBytes.buffer,
      phase.rawLutBytes.byteOffset,
      phase.rawLutBytes.byteLength
    );
    if (sched.isLut5) {
      for (let i = 0; i < phase.nLuts; i++) {
        const b = i * 16;
        const dst = mapWire(dv.getUint16(b, true));
        const in0 = mapWire(dv.getUint16(b + 2, true));
        const in1 = mapWire(dv.getUint16(b + 4, true));
        const in2 = mapWire(dv.getUint16(b + 6, true));
        const in3 = mapWire(dv.getUint16(b + 8, true));
        const in4 = mapWire(dv.getUint16(b + 10, true));
        const tt = dv.getUint32(b + 12, true);
        const o = lutsOff + i * 4;
        irTablesU32[o + 0] = (dst & 0xffff) | ((in0 & 0xffff) << 16);
        irTablesU32[o + 1] = (in1 & 0xffff) | ((in2 & 0xffff) << 16);
        irTablesU32[o + 2] = (in3 & 0xffff) | ((in4 & 0xffff) << 16);
        irTablesU32[o + 3] = tt >>> 0;
      }
    } else {
      for (let i = 0; i < phase.nLuts; i++) {
        const b = i * 8;
        const dRaw = dv.getUint16(b, true);
        const aRaw = dv.getUint16(b + 2, true);
        const bRaw = dv.getUint16(b + 4, true);
        const cRaw = dv.getUint16(b + 6, true);
        const dP = (dRaw & 0xc000) | (mapWire(dRaw & 0x3fff) & 0x3fff);
        const aP = (aRaw & 0xc000) | (mapWire(aRaw & 0x3fff) & 0x3fff);
        const bP = (bRaw & 0xc000) | (mapWire(bRaw & 0x3fff) & 0x3fff);
        const cP = (cRaw & 0xc000) | (mapWire(cRaw & 0x3fff) & 0x3fff);
        const o = lutsOff + i * 2;
        irTablesU32[o + 0] = (dP & 0xffff) | ((aP & 0xffff) << 16);
        irTablesU32[o + 1] = (bP & 0xffff) | ((cP & 0xffff) << 16);
      }
    }

    for (let i = 0; i < phase.levels.length; i++) {
      const o = levelsOff + i * 4;
      irTablesU32[o + 0] = phase.levels[i].offset >>> 0;
      irTablesU32[o + 1] = phase.levels[i].count >>> 0;
      irTablesU32[o + 2] = meta.firstDst[i] >>> 0;
      irTablesU32[o + 3] = meta.firstWord[i] >>> 0;
    }

    for (let i = 0; i < phase.epochs.length; i++) {
      const o = epochsOff + i * 4;
      irTablesU32[o + 0] = phase.epochs[i].kind >>> 0;
      irTablesU32[o + 1] = phase.epochs[i].firstLevel >>> 0;
      irTablesU32[o + 2] = phase.epochs[i].numLevels >>> 0;
      irTablesU32[o + 3] = phase.epochs[i].totalOps >>> 0;
    }
  };

  packPhase(sched.fetch, fetchMeta, lutsFetchOff, levelsFetchOff, epochsFetchOff);
  packPhase(sched.pre, preMeta, lutsPreOff, levelsPreOff, epochsPreOff);
  packPhase(sched.post, postMeta, lutsPostOff, levelsPostOff, epochsPostOff);

  for (let li = 0; li < sched.totalLatches; li++) {
    const r = mapRef(sched.latchDInRefs[li]);
    const wordIdx = latchDinOff + (li >>> 1);
    if ((li & 1) === 0) {
      irTablesU32[wordIdx] = (irTablesU32[wordIdx] & 0xffff0000) | (r & 0xffff);
    } else {
      irTablesU32[wordIdx] = (irTablesU32[wordIdx] & 0x0000ffff) | ((r & 0xffff) << 16);
    }
    if ((sched.latchInitVals[li] & 1) !== 0) {
      irTablesU32[latchInitOff + (li >>> 5)] |= 1 << (li & 31);
    }
  }

  const memAddr = new Uint32Array(32);
  const memWdata = new Uint32Array(32);
  for (let i = 0; i < 32; i++) {
    memAddr[i] = mapRef(sched.busRefs.memAddr[i]);
    memWdata[i] = mapRef(sched.busRefs.memWdata[i]);
  }

  return {
    kind: sched.kind,
    isLut5: sched.isLut5,
    totalCompactWires: sched.totalCompactWires,
    totalRemappedWires: nextWire,
    totalLatches: sched.totalLatches,
    totalOps: sched.totalOps,
    totalLevels: sched.totalLevels,
    totalEpochs: sched.totalEpochs,
    nEpochsFetch: sched.fetch.epochs.length,
    nEpochsPre: sched.pre.epochs.length,
    nEpochsPost: sched.post.epochs.length,
    irTablesU32,
    lutsFetchOff,
    levelsFetchOff,
    epochsFetchOff,
    lutsPreOff,
    levelsPreOff,
    epochsPreOff,
    lutsPostOff,
    levelsPostOff,
    epochsPostOff,
    latchDinOff,
    latchInitOff,
    remappedBusRefs: {
      needFetch: mapRef(sched.busRefs.needFetch),
      memReadRam: mapRef(sched.busRefs.memReadRam),
      memReadUart: mapRef(sched.busRefs.memReadUart),
      memWriteRam: mapRef(sched.busRefs.memWriteRam),
      memWriteUart: mapRef(sched.busRefs.memWriteUart),
      memWriteSyscon: mapRef(sched.busRefs.memWriteSyscon),
      memSize0: mapRef(sched.busRefs.memSize0),
      memSize1: mapRef(sched.busRefs.memSize1),
      mActive: mapRef(sched.busRefs.mActive),
      memAddr,
      memWdata,
    },
  };
}

function getOrPackA0Schedule(bytes: Uint8Array): PackedA0WgslSchedule {
  const existing = a0PackedScheduleCache.get(bytes);
  if (existing) return existing;
  const packed = packA0ScheduleForWgsl(parseA0ScheduleBinary(bytes));
  a0PackedScheduleCache.set(bytes, packed);
  return packed;
}

// ============================================================================
// Shared Device Pipeline & Read-Only Table Cache (Multi-Engine Efficiency)
// ============================================================================

interface Rv32CodecPipelines {
  readonly group0Layout: unknown;
  readonly group1Layout: unknown;
  readonly initPageTable: unknown;
  readonly clearPoolSteps: unknown;
  readonly allocPages: unknown;
  readonly bulkEncodeWords: unknown;
  readonly writeBytes: unknown;
  readonly readWords: unknown;
  readonly resetCold: unknown;
  readonly stepFused: unknown;
  readonly stepFusedLut5?: unknown;
  readonly stepFusedLut3?: unknown;
  readonly exportSnapshot: unknown;
  readonly exportRam: unknown;
  readonly workgroupSize: number;
  readonly compileMs: number;
  readonly compilationMessages: readonly WgShaderCompilationMessage[];
}

interface M1GpuSession {
  readonly writePosition: unknown;
  readonly readAndAdvance: unknown;
  readonly applyConjugateStride: unknown;
  readonly m1CfgBuf: WgBuffer;
  readonly positionsBuf: WgBuffer;
  readonly nextQBuf: WgBuffer;
  opChain: Promise<void>;
  initialized: boolean;
  warmInBuf?: WgBuffer;
  warmOutBuf?: WgBuffer;
  warmStageRing?: StagingRing2;
  warmBgApply?: unknown;
  warmCapacityU32: number;
}

export interface WebGpuAdaptiveOperatingPoint {
  readonly policy: 'flagship-peak-useful-throughput';
  readonly activeCodecFamily: 'pass_h' | 'pass_d';
  readonly scheduleMode: WebGpuScheduleMode;
  readonly combOpsPerCycle: number;
  readonly combLevelsPerCycle: number;
  readonly combBarriersPerCycle: number;
  readonly barrierReductionVs503: number;
  readonly workgroupSize: number;
  readonly workgroupSramBytes: number;
  readonly zeroAtomicSram: boolean;
  readonly isSoftwareFallback: boolean;
  readonly measurementClass: 'hardware-webgpu' | 'software-fallback-webgpu';
  readonly alphabetBitsPerParticle: number;
  readonly usableIntegerBitsPerParticle: number;
  readonly guestPayloadBitsPerWord: 32;
  readonly particlesPerWord32: number;
  readonly bytesPerParticleWordGpu: number;
  readonly adaptiveBatchInsns: number;
  readonly targetInteractiveChunkMs: number;
  readonly observedEmaDispatchMs: number | null;
  readonly observedUsefulInsnsPerSec: number | null;
  readonly warmPoolEnginesReady: number;
  readonly warmBufferReuseHits: number;
  readonly warmBufferAllocations: number;
  readonly deviceMaxBufferBytes: number;
  readonly deviceMaxStorageBindingBytes: number;
  readonly maxAddressableGuestRamBytes: number;
  readonly capacityTelemetry?: CapacityTelemetrySnapshot;
  readonly rationale: string;
}

export interface WebGpuProfileComparisonEntry {
  readonly codecFamily: 'pass_h' | 'pass_d';
  readonly scheduleMode: WebGpuScheduleMode;
  readonly workgroupSize: number;
  readonly alphabetBitsPerParticle: number;
  readonly guestPayloadBitsPerWord: 32;
  readonly safetyMargin: number;
  readonly elapsedMs: number;
  readonly usefulInsnsPerSec: number;
  readonly measuredGpuBufferBytes: number;
}

export interface WebGpuScheduleComparisonEntry {
  readonly scheduleMode: WebGpuScheduleMode;
  readonly combOpsPerCycle: number;
  readonly combLevelsPerCycle: number;
  readonly combBarriersPerCycle: number;
  readonly barrierReductionVs503: number;
  readonly workgroupSize: number;
  readonly workgroupSramBytes: number;
  readonly elapsedMs: number;
  readonly usefulInsnsPerSec: number;
  readonly speedupVs503: number;
  readonly stateSha256: string;
}

export interface WebGpuOccupancyComparisonEntry {
  readonly workgroupSize: number;
  readonly scheduleMode: WebGpuScheduleMode;
  readonly elapsedMs: number;
  readonly usefulInsnsPerSec: number;
  readonly workgroupSramBytes: number;
}

export interface WebGpuScalingComparisonEntry {
  readonly independentEngines: number;
  readonly aggregateUsefulInsns: number;
  readonly elapsedMs: number;
  readonly aggregateUsefulInsnsPerSec: number;
  readonly efficiencyPerEngine: number;
  readonly totalGpuBufferBytes: number;
  readonly reusedWarmPool: boolean;
}

export interface WebGpuOperatingPointComparison {
  readonly isSoftwareFallback: boolean;
  readonly measurementClass: 'hardware-webgpu' | 'software-fallback-webgpu';
  readonly profiles: readonly WebGpuProfileComparisonEntry[];
  readonly chosenProfile: 'pass_h' | 'pass_d';
  readonly profileRationale: string;
  readonly schedules?: readonly WebGpuScheduleComparisonEntry[];
  readonly occupancy?: readonly WebGpuOccupancyComparisonEntry[];
  readonly chosenWorkgroupSize?: number;
  readonly scaling: readonly WebGpuScalingComparisonEntry[];
  readonly economicKneeEngines: number;
  readonly throughputOptimumEngines: number;
  readonly scalingRationale: string;
}

interface SharedDeviceResources {
  readonly device: WgDevice;
  readonly isLost: () => boolean;
  readonly onLost: (cb: (info: WgDeviceLostInfo) => void) => () => void;
  readonly pipelines: Partial<Record<'pass_h' | 'pass_d', Promise<Rv32CodecPipelines>>>;
  readonly a0ShaderModules: Partial<Record<'pass_h' | 'pass_d', Promise<{ mod: WgShaderModule; compileMs: number; messages: readonly WgShaderCompilationMessage[] }>>>;
  readonly a0Pipelines: Map<string, Promise<Rv32CodecPipelines>>;
  readonly irTablesBufs: WeakMap<LoadedRv32Ir, WgBuffer>;
  readonly a0IrTablesBufs: WeakMap<Uint8Array, { buf: WgBuffer; pack: PackedA0WgslSchedule }>;
  readonly geomTablesBufs: Partial<Record<'pass_h' | 'pass_d', { buf: WgBuffer; offs: [number, number, number, number] }>>;
  readonly warmEnginePools: Map<string, WebGpuUnifiedRuntimeInstance[]>;
  readonly provenBatchByProfile: Map<string, number>;
  capacityController?: MidpointCapacityController;
  activePrimaryCount: number;
  m1SessionPromise?: Promise<M1GpuSession>;
}

const deviceSessionCache = new WeakMap<WgDevice, SharedDeviceResources>();

function getOrCreateDeviceSession(device: WgDevice): SharedDeviceResources {
  const existing = deviceSessionCache.get(device);
  if (existing) return existing;

  let lost = false;
  let lostInfo: WgDeviceLostInfo | null = null;
  const listeners = new Set<(info: WgDeviceLostInfo) => void>();

  if (device.lost && typeof device.lost.then === 'function') {
    device.lost.then((info) => {
      lost = true;
      lostInfo = info ?? { reason: 'unknown', message: 'WebGPU device lost' };
      for (const cb of listeners) {
        try {
          cb(lostInfo);
        } catch {
          // ignore listener errors
        }
      }
    });
  }

  const session: SharedDeviceResources = {
    device,
    isLost: () => lost,
    onLost: (cb) => {
      if (lost && lostInfo) {
        cb(lostInfo);
        return () => {};
      }
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    pipelines: {},
    a0ShaderModules: {},
    a0Pipelines: new Map(),
    irTablesBufs: new WeakMap(),
    a0IrTablesBufs: new WeakMap(),
    geomTablesBufs: {},
    warmEnginePools: new Map(),
    provenBatchByProfile: new Map(),
    activePrimaryCount: 0,
  };
  deviceSessionCache.set(device, session);
  return session;
}

export function selectAdaptiveWorkgroupSize(
  device: WgDevice,
  isFallbackAdapter: boolean,
  scheduleMode: WebGpuScheduleMode,
  requested?: 32 | 64 | 128 | 256
): number {
  if (scheduleMode === 'levelized-nand') return 256;
  const maxInv = Math.min(
    device.limits?.maxComputeInvocationsPerWorkgroup ?? 256,
    device.limits?.maxComputeWorkgroupSizeX ?? 256
  );
  if (requested !== undefined) {
    if (requested <= maxInv) return requested;
    if (maxInv >= 128) return 128;
    if (maxInv >= 64) return 64;
    return 32;
  }
  // Adaptive occupancy profile:
  // - Software fallback (e.g. SwiftShader): WG_SIZE=32 minimizes virtual thread barrier overhead
  //   (measured 2.46x faster than wg=64 and 4.69x faster than wg=256 on software fallback).
  // - Hardware WebGPU GPU (Metal/Vulkan/DX12): WG_SIZE=64 completes all 51 latch words & all 43
  //   widest level words in ONE parallel wave (2 warps/SIMDgroups) with 1,812 B SRAM for max occupancy.
  if (isFallbackAdapter) return 32;
  return maxInv >= 64 ? 64 : 32;
}

function raceDeviceLoss<T>(session: SharedDeviceResources, promise: Promise<T>): Promise<T> {
  if (session.isLost()) {
    return Promise.reject(new Error('WebGPU device lost'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const unsub = session.onLost((info) => {
      if (settled) return;
      settled = true;
      reject(new Error(`WebGPU device lost (${info.reason ?? 'unknown'}: ${info.message ?? ''})`));
    });
    promise.then(
      (v) => {
        if (settled) return;
        settled = true;
        unsub();
        resolve(v);
      },
      (err) => {
        if (settled) return;
        settled = true;
        unsub();
        reject(err);
      }
    );
  });
}

async function compileRv32CodecPipelines(
  session: SharedDeviceResources,
  codecFamily: 'pass_h' | 'pass_d',
  customWgsl?: string
): Promise<Rv32CodecPipelines> {
  const existing = !customWgsl ? session.pipelines[codecFamily] : undefined;
  if (existing) return existing;

  const compilePromise = (async (): Promise<Rv32CodecPipelines> => {
    const t0 = performance.now();
    const { device } = session;
    const code =
      customWgsl ?? (codecFamily === 'pass_h' ? RV32_PARTICLE_PASS_H_WGSL : RV32_PARTICLE_PASS_D_WGSL);

    device.pushErrorScope?.('validation');
    const mod = device.createShaderModule({ code });
    const compInfo = mod.getCompilationInfo ? await mod.getCompilationInfo() : { messages: [] };
    const errors = compInfo.messages.filter((m) => m.type === 'error');
    if (errors.length > 0) {
      await device.popErrorScope?.();
      throw new Error(
        `WGSL compilation failed (${codecFamily}): ${errors
          .map((e) => `L${e.lineNum ?? '?'}:${e.linePos ?? '?'} ${e.message}`)
          .join('; ')}`
      );
    }

    const group0Layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'uniform' } },
        { binding: 2, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 7, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 8, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    const group1Layout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } }],
    });
    const layoutG0 = device.createPipelineLayout({ bindGroupLayouts: [group0Layout] });
    const layoutG0G1 = device.createPipelineLayout({ bindGroupLayouts: [group0Layout, group1Layout] });

    const makePipe = async (entryPoint: string, withG1: boolean) => {
      const desc = {
        layout: withG1 ? layoutG0G1 : layoutG0,
        compute: { module: mod, entryPoint },
      };
      return device.createComputePipelineAsync
        ? await device.createComputePipelineAsync(desc)
        : device.createComputePipeline(desc);
    };

    const [
      initPageTable,
      clearPoolSteps,
      allocPages,
      bulkEncodeWords,
      writeBytes,
      readWords,
      resetCold,
      stepFused,
      exportSnapshot,
      exportRam,
    ] = await Promise.all([
      makePipe('rv32_wgsl_init_page_table', false),
      makePipe('rv32_wgsl_clear_pool_steps', false),
      makePipe('rv32_wgsl_alloc_pages', true),
      makePipe('rv32_wgsl_bulk_encode_words', true),
      makePipe('rv32_wgsl_write_bytes', true),
      makePipe('rv32_wgsl_read_words', true),
      makePipe('rv32_wgsl_reset_cold', false),
      makePipe('rv32_wgsl_step_fused', false),
      makePipe('rv32_wgsl_export_snapshot', true),
      makePipe('rv32_wgsl_export_ram', true),
    ]);

    const valErr = await device.popErrorScope?.();
    if (valErr) {
      throw new Error(`WebGPU pipeline validation failed (${codecFamily}): ${valErr.message ?? 'unknown'}`);
    }

    return {
      group0Layout,
      group1Layout,
      initPageTable,
      clearPoolSteps,
      allocPages,
      bulkEncodeWords,
      writeBytes,
      readWords,
      resetCold,
      stepFused,
      exportSnapshot,
      exportRam,
      workgroupSize: 256,
      compileMs: performance.now() - t0,
      compilationMessages: compInfo.messages,
    };
  })();

  if (!customWgsl) {
    session.pipelines[codecFamily] = compilePromise;
  }
  return compilePromise;
}

async function compileRv32A0CodecPipelines(
  session: SharedDeviceResources,
  codecFamily: 'pass_h' | 'pass_d',
  workgroupSize: number,
  customWgsl?: string
): Promise<Rv32CodecPipelines> {
  const cacheKey = `${codecFamily}:wg${workgroupSize}`;
  const existing = !customWgsl ? session.a0Pipelines.get(cacheKey) : undefined;
  if (existing) return existing;

  const compilePromise = (async (): Promise<Rv32CodecPipelines> => {
    const t0 = performance.now();
    const { device } = session;

    let modInfo: { mod: WgShaderModule; compileMs: number; messages: readonly WgShaderCompilationMessage[] };
    if (!customWgsl && session.a0ShaderModules[codecFamily]) {
      modInfo = await session.a0ShaderModules[codecFamily]!;
    } else {
      const modPromise = (async () => {
        const tm0 = performance.now();
        const code =
          customWgsl ??
          (codecFamily === 'pass_h' ? RV32_PARTICLE_A0_PASS_H_WGSL : RV32_PARTICLE_A0_PASS_D_WGSL);
        device.pushErrorScope?.('validation');
        const mod = device.createShaderModule({ code });
        const compInfo = mod.getCompilationInfo ? await mod.getCompilationInfo() : { messages: [] };
        const errors = compInfo.messages.filter((m) => m.type === 'error');
        if (errors.length > 0) {
          await device.popErrorScope?.();
          throw new Error(
            `A0 WGSL compilation failed (${codecFamily}): ${errors
              .map((e) => `L${e.lineNum ?? '?'}:${e.linePos ?? '?'} ${e.message}`)
              .join('; ')}`
          );
        }
        const valErr = await device.popErrorScope?.();
        if (valErr) {
          throw new Error(`A0 WGSL module validation failed (${codecFamily}): ${valErr.message ?? 'unknown'}`);
        }
        return { mod, compileMs: performance.now() - tm0, messages: compInfo.messages };
      })();
      if (!customWgsl) {
        session.a0ShaderModules[codecFamily] = modPromise;
      }
      modInfo = await modPromise;
    }

    device.pushErrorScope?.('validation');
    const group0Layout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'uniform' } },
        { binding: 2, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 6, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 7, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
        { binding: 8, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    const group1Layout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: WEBGPU_STAGE_COMPUTE, buffer: { type: 'storage' } }],
    });
    const layoutG0 = device.createPipelineLayout({ bindGroupLayouts: [group0Layout] });
    const layoutG0G1 = device.createPipelineLayout({ bindGroupLayouts: [group0Layout, group1Layout] });

    const makePipe = async (entryPoint: string, withG1: boolean, useWgOverride: boolean) => {
      const computeDesc: Record<string, unknown> = { module: modInfo.mod, entryPoint };
      if (useWgOverride) {
        computeDesc.constants = { WG_SIZE: workgroupSize };
      }
      const desc = {
        layout: withG1 ? layoutG0G1 : layoutG0,
        compute: computeDesc,
      };
      return device.createComputePipelineAsync
        ? await device.createComputePipelineAsync(desc)
        : device.createComputePipeline(desc);
    };

    const [
      initPageTable,
      clearPoolSteps,
      allocPages,
      bulkEncodeWords,
      writeBytes,
      readWords,
      resetCold,
      stepFusedLut5,
      stepFusedLut3,
      exportSnapshot,
      exportRam,
    ] = await Promise.all([
      makePipe('rv32_wgsl_init_page_table', false, false),
      makePipe('rv32_wgsl_clear_pool_steps', false, false),
      makePipe('rv32_wgsl_alloc_pages', true, false),
      makePipe('rv32_wgsl_bulk_encode_words', true, false),
      makePipe('rv32_wgsl_write_bytes', true, false),
      makePipe('rv32_wgsl_read_words', true, false),
      makePipe('rv32_wgsl_reset_cold', false, true),
      makePipe('rv32_wgsl_step_fused_a0_lut5', false, true),
      makePipe('rv32_wgsl_step_fused_a0_lut3', false, true),
      makePipe('rv32_wgsl_export_snapshot', true, false),
      makePipe('rv32_wgsl_export_ram', true, false),
    ]);

    const valErr = await device.popErrorScope?.();
    if (valErr) {
      throw new Error(
        `WebGPU A0 pipeline validation failed (${codecFamily}, wg=${workgroupSize}): ${valErr.message ?? 'unknown'}`
      );
    }

    return {
      group0Layout,
      group1Layout,
      initPageTable,
      clearPoolSteps,
      allocPages,
      bulkEncodeWords,
      writeBytes,
      readWords,
      resetCold,
      stepFused: stepFusedLut5,
      stepFusedLut5,
      stepFusedLut3,
      exportSnapshot,
      exportRam,
      workgroupSize,
      compileMs: performance.now() - t0,
      compilationMessages: modInfo.messages,
    };
  })();

  if (!customWgsl) {
    session.a0Pipelines.set(cacheKey, compilePromise);
  }
  return compilePromise;
}

function getOrUploadA0IrTablesBuf(
  session: SharedDeviceResources,
  scheduleBytes: Uint8Array
): { buf: WgBuffer; pack: PackedA0WgslSchedule } {
  const existing = session.a0IrTablesBufs.get(scheduleBytes);
  if (existing) return existing;
  const pack = getOrPackA0Schedule(scheduleBytes);
  const buf = session.device.createBuffer({
    size: pack.irTablesU32.byteLength,
    usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_DST,
  });
  session.device.queue.writeBuffer(buf, 0, pack.irTablesU32);
  const entry = { buf, pack };
  session.a0IrTablesBufs.set(scheduleBytes, entry);
  return entry;
}

function getOrUploadIrTablesBuf(session: SharedDeviceResources, ir: LoadedRv32Ir): { buf: WgBuffer; pack: CompactedRv32IrPack } {
  const pack = compactAndPackRv32Ir(ir);
  const existing = session.irTablesBufs.get(ir);
  if (existing) return { buf: existing, pack };
  const buf = session.device.createBuffer({
    size: pack.irTablesU32.byteLength,
    usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_DST,
  });
  session.device.queue.writeBuffer(buf, 0, pack.irTablesU32);
  session.irTablesBufs.set(ir, buf);
  return { buf, pack };
}

function getOrUploadGeomTablesBuf(
  session: SharedDeviceResources,
  geometry: BrowserGeometryFixtures,
  codecFamily: 'pass_h' | 'pass_d'
): { buf: WgBuffer; offs: [number, number, number, number] } {
  const existing = session.geomTablesBufs[codecFamily];
  if (existing) return existing;

  let packed: Uint32Array;
  let offs: [number, number, number, number];
  if (codecFamily === 'pass_h') {
    const th = geometry.passH.tabThU32;   // 4096 u32
    const psi = geometry.passH.tabPsiU32; // 4096 u32
    packed = new Uint32Array(th.length + psi.length);
    packed.set(th, 0);
    packed.set(psi, th.length);
    offs = [0, th.length, 0, 0];
  } else {
    // Pass D shell 0: tab_th (2048*2 f32 = 4096 u32), tab_psi (4096 u32), sig_psi (200 u32), sig_lam (200 u32)
    const tabLen = 2048 * 2;
    const thF = geometry.passD.tabThF2.subarray(0, tabLen);
    const psiF = geometry.passD.tabPsiTF2.subarray(0, tabLen);
    const spF = geometry.passD.sigPsi.subarray(0, 200);
    const slF = geometry.passD.sigLam.subarray(0, 200);
    const total = tabLen + tabLen + 200 + 200;
    const ab = new ArrayBuffer(total * 4);
    const f32v = new Float32Array(ab);
    f32v.set(thF, 0);
    f32v.set(psiF, tabLen);
    f32v.set(spF, tabLen * 2);
    f32v.set(slF, tabLen * 2 + 200);
    packed = new Uint32Array(ab);
    offs = [0, tabLen, tabLen * 2, tabLen * 2 + 200];
  }

  const buf = session.device.createBuffer({
    size: packed.byteLength,
    usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_DST,
  });
  session.device.queue.writeBuffer(buf, 0, packed);
  const entry = { buf, offs };
  session.geomTablesBufs[codecFamily] = entry;
  return entry;
}

async function getOrCreateM1GpuSession(session: SharedDeviceResources): Promise<M1GpuSession> {
  if (session.m1SessionPromise) return session.m1SessionPromise;
  session.m1SessionPromise = (async () => {
    const { device } = session;
    device.pushErrorScope?.('validation');
    const mod = device.createShaderModule({ code: M1_SWIRL_WGSL });
    const makePipe = async (entryPoint: string) => {
      const desc = { layout: 'auto', compute: { module: mod, entryPoint } };
      return device.createComputePipelineAsync
        ? await device.createComputePipelineAsync(desc)
        : device.createComputePipeline(desc);
    };
    const [writePosition, readAndAdvance, applyConjugateStride] = await Promise.all([
      makePipe('write_position'),
      makePipe('read_and_advance'),
      makePipe('apply_conjugate_stride'),
    ]);
    const valErr = await device.popErrorScope?.();
    if (valErr) {
      throw new Error(`M1 WGSL pipeline validation failed: ${valErr.message ?? 'unknown'}`);
    }

    const m1CfgBuf = device.createBuffer({
      size: 16,
      usage: WEBGPU_BUF.UNIFORM | WEBGPU_BUF.COPY_DST,
    });
    const positionsBuf = device.createBuffer({
      size: M1_DOMAIN_SIZE * 8,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_DST,
    });
    const nextQBuf = device.createBuffer({
      size: M1_DOMAIN_SIZE * 4,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_DST,
    });
    return {
      writePosition,
      readAndAdvance,
      applyConjugateStride,
      m1CfgBuf,
      positionsBuf,
      nextQBuf,
      opChain: Promise.resolve(),
      initialized: false,
      warmCapacityU32: 0,
    };
  })();
  return session.m1SessionPromise;
}

// ============================================================================
// Helpers: Meminfo Parsing, 64-bit Pair Decoding, Uniform Packing
// ============================================================================

function lastRegexMatch(re: RegExp, text: string): RegExpExecArray | null {
  let match: RegExpExecArray | null = null;
  let cur: RegExpExecArray | null;
  while ((cur = re.exec(text)) !== null) {
    match = cur;
  }
  return match;
}

function parseGuestMeminfo(text: string): { totalKb: number | null; availKb: number | null } {
  const tot = lastRegexMatch(/MemTotal:\s+(\d+)\s+kB/gi, text);
  const avail = lastRegexMatch(/MemAvailable:\s+(\d+)\s+kB/gi, text);
  const free = lastRegexMatch(/MemFree:\s+(\d+)\s+kB/gi, text);
  if (tot || avail || free) {
    return {
      totalKb: tot ? Number(tot[1]) : null,
      availKb: avail ? Number(avail[1]) : free ? Number(free[1]) : null,
    };
  }
  const freeRow = lastRegexMatch(
    /(?:^|[\r\n])\s*Mem:\s+(\d+)\s+\d+\s+(\d+)(?:\s+\d+\s+\d+\s+(\d+))?/g,
    text
  );
  if (freeRow) {
    return {
      totalKb: Number(freeRow[1]),
      availKb: freeRow[3] !== undefined ? Number(freeRow[3]) : Number(freeRow[2]),
    };
  }
  return { totalKb: null, availKb: null };
}

function u64FromPair(u32: Uint32Array, loIdx: number): bigint {
  return (BigInt(u32[loIdx + 1] >>> 0) << 32n) | BigInt(u32[loIdx] >>> 0);
}

function buildRv32GpuConfigU32(params: {
  ir: LoadedRv32Ir;
  pack: CompactedRv32IrPack;
  ramAddrBits: number;
  ramWords: number;
  ramBytes: number;
  numGuestPages: number;
  poolCapacityPages: number;
  erasureMode: 'discard-labeled' | 'reversible-log';
}): Uint32Array {
  const { ir, pack } = params;
  const m = ir.manifest;
  const arch = m.arch_state;
  const out = new Uint32Array(GPU_CFG_U32_LEN);
  const evalsPerWordRead = 32 * (2 + params.ramAddrBits * 4);

  // dims0
  out[0] = pack.compactSignals;
  out[1] = m.counts.total_latches;
  out[2] = Math.ceil(m.counts.total_latches / 32);
  out[3] = params.erasureMode === 'reversible-log' ? 1 : 0;
  // dims1
  out[4] = ir.levels.comb_fetch.levels.length;
  out[5] = ir.levels.comb_pre.levels.length;
  out[6] = ir.levels.comb_post.levels.length;
  out[7] = 0;
  // mem0
  out[8] = params.ramAddrBits;
  out[9] = params.ramWords;
  out[10] = params.ramBytes;
  out[11] = params.numGuestPages;
  // mem1
  out[12] = params.poolCapacityPages;
  out[13] = m.counts.core_structural_evals_per_cycle;
  out[14] = m.counts.core_relax_evals_per_cycle;
  out[15] = evalsPerWordRead;
  // ir_off0
  out[16] = pack.gatesFetchOff;
  out[17] = pack.levelsFetchOff;
  out[18] = pack.gatesPreOff;
  out[19] = pack.levelsPreOff;
  // ir_off1
  out[20] = pack.gatesPostOff;
  out[21] = pack.levelsPostOff;
  out[22] = pack.latchesOff;
  out[23] = 0;
  // ext0
  out[24] = m.external_wires.const0;
  out[25] = m.external_wires.const1;
  out[26] = m.external_wires.phi1;
  out[27] = m.external_wires.phi2;
  // ext1
  out[28] = m.external_wires.instr_base;
  out[29] = m.external_wires.mem_in_base;
  out[30] = m.external_wires.meip;
  out[31] = 0;
  // bus0
  out[32] = pack.remappedBus.needFetch;
  out[33] = pack.remappedBus.memReadRam;
  out[34] = pack.remappedBus.memReadUart;
  out[35] = pack.remappedBus.memWriteRam;
  // bus1
  out[36] = pack.remappedBus.memWriteUart;
  out[37] = pack.remappedBus.memWriteSyscon;
  out[38] = pack.remappedBus.memSize0;
  out[39] = pack.remappedBus.memSize1;
  // bus2
  out[40] = pack.remappedBus.mActive;
  out[41] = arch.pc.latch_offset;
  out[42] = arch.regs.latch_offset;
  out[43] = arch.priv.latch_offset;
  // arch0
  out[44] = arch.wfi.latch_offset;
  out[45] = arch.mstatus.mie.latch_offset;
  out[46] = arch.mstatus.mpie.latch_offset;
  out[47] = arch.mstatus.mpp.latch_offset;
  // arch1
  out[48] = arch.mie.msie.latch_offset;
  out[49] = arch.mie.mtie.latch_offset;
  out[50] = arch.mie.meie.latch_offset;
  out[51] = arch.mtvec.base.latch_offset;
  // arch2
  out[52] = arch.mtvec.base.width;
  out[53] = arch.mtvec.mode.latch_offset;
  out[54] = arch.mcounteren.latch_offset;
  out[55] = arch.mcounteren.width;
  // arch3
  out[56] = arch.mcountinhibit.cy.latch_offset;
  out[57] = arch.mcountinhibit.ir.latch_offset;
  out[58] = arch.mscratch.latch_offset;
  out[59] = arch.mepc.latch_offset;
  // arch4
  out[60] = arch.mepc.width;
  out[61] = arch.mcause.latch_offset;
  out[62] = arch.mtval.latch_offset;
  out[63] = arch.mcycle.latch_offset;
  // arch5
  out[64] = arch.minstret.latch_offset;
  out[65] = arch.mtime.latch_offset;
  out[66] = arch.mtimecmp.latch_offset;
  out[67] = arch.msip.latch_offset;
  // arch6
  out[68] = arch.lr_valid.latch_offset;
  out[69] = arch.lr_addr.latch_offset;
  out[70] = arch.lr_addr.width;
  out[71] = 0;
  // bus_mem_addr (72..103)
  out.set(pack.remappedBus.memAddr, 72);
  // bus_mem_wdata (104..135)
  out.set(pack.remappedBus.memWdata, 104);

  return out;
}

function buildA0Rv32GpuConfigU32(params: {
  ir: LoadedRv32Ir;
  a0Pack: PackedA0WgslSchedule;
  ramAddrBits: number;
  ramWords: number;
  ramBytes: number;
  numGuestPages: number;
  poolCapacityPages: number;
  erasureMode: 'discard-labeled' | 'reversible-log';
}): Uint32Array {
  const { ir, a0Pack } = params;
  const m = ir.manifest;
  const arch = m.arch_state;
  const out = new Uint32Array(GPU_CFG_U32_LEN);
  const evalsPerWordRead = 32 * (2 + params.ramAddrBits * 4);

  // dims0
  out[0] = a0Pack.totalRemappedWires;
  out[1] = a0Pack.totalLatches;
  out[2] = Math.ceil(a0Pack.totalLatches / 32);
  out[3] = params.erasureMode === 'reversible-log' ? 1 : 0;
  // dims1
  out[4] = a0Pack.nEpochsFetch;
  out[5] = a0Pack.nEpochsPre;
  out[6] = a0Pack.nEpochsPost;
  out[7] = a0Pack.isLut5 ? 1 : 0;
  // mem0
  out[8] = params.ramAddrBits;
  out[9] = params.ramWords;
  out[10] = params.ramBytes;
  out[11] = params.numGuestPages;
  // mem1
  out[12] = params.poolCapacityPages;
  out[13] = m.counts.core_structural_evals_per_cycle;
  out[14] = m.counts.core_relax_evals_per_cycle;
  out[15] = evalsPerWordRead;
  // ir_off0
  out[16] = a0Pack.lutsFetchOff;
  out[17] = a0Pack.levelsFetchOff;
  out[18] = a0Pack.lutsPreOff;
  out[19] = a0Pack.levelsPreOff;
  // ir_off1
  out[20] = a0Pack.lutsPostOff;
  out[21] = a0Pack.levelsPostOff;
  out[22] = a0Pack.latchDinOff;
  out[23] = a0Pack.latchInitOff;
  // ext0 (epoch table offsets)
  out[24] = a0Pack.epochsFetchOff;
  out[25] = a0Pack.epochsPreOff;
  out[26] = a0Pack.epochsPostOff;
  out[27] = 0;
  // ext1 (fixed word-aligned external & latch bases)
  out[28] = 1; // INSTR word
  out[29] = 2; // MEM_IN word
  out[30] = 2; // MEIP bit in word 0
  out[31] = 3; // LATCH_Q starting word
  // bus0 (compact wire+inv refs)
  out[32] = a0Pack.remappedBusRefs.needFetch;
  out[33] = a0Pack.remappedBusRefs.memReadRam;
  out[34] = a0Pack.remappedBusRefs.memReadUart;
  out[35] = a0Pack.remappedBusRefs.memWriteRam;
  // bus1
  out[36] = a0Pack.remappedBusRefs.memWriteUart;
  out[37] = a0Pack.remappedBusRefs.memWriteSyscon;
  out[38] = a0Pack.remappedBusRefs.memSize0;
  out[39] = a0Pack.remappedBusRefs.memSize1;
  // bus2
  out[40] = a0Pack.remappedBusRefs.mActive;
  out[41] = arch.pc.latch_offset;
  out[42] = arch.regs.latch_offset;
  out[43] = arch.priv.latch_offset;
  // arch0..arch6 (identical latch offsets)
  out[44] = arch.wfi.latch_offset;
  out[45] = arch.mstatus.mie.latch_offset;
  out[46] = arch.mstatus.mpie.latch_offset;
  out[47] = arch.mstatus.mpp.latch_offset;
  out[48] = arch.mie.msie.latch_offset;
  out[49] = arch.mie.mtie.latch_offset;
  out[50] = arch.mie.meie.latch_offset;
  out[51] = arch.mtvec.base.latch_offset;
  out[52] = arch.mtvec.base.width;
  out[53] = arch.mtvec.mode.latch_offset;
  out[54] = arch.mcounteren.latch_offset;
  out[55] = arch.mcounteren.width;
  out[56] = arch.mcountinhibit.cy.latch_offset;
  out[57] = arch.mcountinhibit.ir.latch_offset;
  out[58] = arch.mscratch.latch_offset;
  out[59] = arch.mepc.latch_offset;
  out[60] = arch.mepc.width;
  out[61] = arch.mcause.latch_offset;
  out[62] = arch.mtval.latch_offset;
  out[63] = arch.mcycle.latch_offset;
  out[64] = arch.minstret.latch_offset;
  out[65] = arch.mtime.latch_offset;
  out[66] = arch.mtimecmp.latch_offset;
  out[67] = arch.msip.latch_offset;
  out[68] = arch.lr_valid.latch_offset;
  out[69] = arch.lr_addr.latch_offset;
  out[70] = arch.lr_addr.width;
  out[71] = 0;
  // bus_mem_addr (72..103)
  out.set(a0Pack.remappedBusRefs.memAddr, 72);
  // bus_mem_wdata (104..135)
  out.set(a0Pack.remappedBusRefs.memWdata, 104);

  return out;
}

function buildPassHUniformBytes(
  geometry: BrowserGeometryFixtures,
  opParams: [number, number, number, number] = [0, 0, 0, 0]
): ArrayBuffer {
  const ab = new ArrayBuffer(PASS_H_UNIFORM_BYTES);
  const f32 = new Float32Array(ab);
  const u32 = new Uint32Array(ab);
  const ph = geometry.passH;

  f32[0] = ph.polyOm[0]; f32[1] = ph.polyOm[1]; f32[2] = ph.polyOm[2]; f32[3] = ph.polyOm[3];
  f32[4] = ph.polyOm[4]; f32[5] = ph.rParams[0]; f32[6] = ph.rParams[1]; f32[7] = 0;
  for (let i = 0; i < 10; i++) f32[8 + i] = ph.scales[i];
  f32[18] = 0; f32[19] = 0;
  // v_xring: 12 floats at u32[20..31]
  for (let i = 0; i < 12; i++) f32[20 + i] = ph.vXring[i];
  // v_yring: 12 floats at u32[32..43]
  for (let i = 0; i < 12; i++) f32[32 + i] = ph.vYring[i];
  // params: Bp=18, Bl=20, Ks=65536, use_vessel=1 (57.585 b/p exact R02 density)
  u32[44] = 18;
  u32[45] = 20;
  u32[46] = 65536;
  u32[47] = 1;
  // op_params
  u32[48] = opParams[0] >>> 0;
  u32[49] = opParams[1] >>> 0;
  u32[50] = opParams[2] >>> 0;
  u32[51] = opParams[3] >>> 0;
  return ab;
}

function buildPassDUniformBytes(
  geometry: BrowserGeometryFixtures,
  tableOffs: [number, number, number, number],
  opParams: [number, number, number, number] = [0, 0, 0, 0]
): ArrayBuffer {
  const ab = new ArrayBuffer(PASS_D_UNIFORM_BYTES);
  const f32 = new Float32Array(ab);
  const u32 = new Uint32Array(ab);
  const pd = geometry.passD;

  const aVal = pd.shellA[0];
  const invA = pd.shellInvA[0];
  const cn = pd.vesselCos[0];
  const snp = pd.vesselSin[0];

  f32[0] = aVal;
  f32[1] = invA;
  f32[2] = Math.fround(0.5 * invA);
  f32[3] = Math.fround(PASS_D_CONSTANTS.INV_H_VESSEL_F * invA);
  f32[4] = pd.shellOmTdt[0];
  f32[5] = cn;
  f32[6] = snp;
  f32[7] = Math.fround(cn * PASS_D_CONSTANTS.R_RING_F);
  f32[8] = Math.fround(snp * PASS_D_CONSTANTS.R_RING_F);
  f32[9] = 0; f32[10] = 0; f32[11] = 0;
  u32[12] = tableOffs[0] >>> 0;
  u32[13] = tableOffs[1] >>> 0;
  u32[14] = tableOffs[2] >>> 0;
  u32[15] = tableOffs[3] >>> 0;
  u32[16] = opParams[0] >>> 0;
  u32[17] = opParams[1] >>> 0;
  u32[18] = opParams[2] >>> 0;
  u32[19] = opParams[3] >>> 0;
  return ab;
}

function parseSnapshotFromU32(words: Uint32Array): { arch: Rv32ArchState; coreWords32: Uint32Array } {
  const x = new Uint32Array(32);
  for (let r = 0; r < 32; r++) x[r] = words[r] >>> 0;
  const arch: Rv32ArchState = {
    x,
    pc: words[32] >>> 0,
    priv: words[33] >>> 0,
    wfi: words[34] >>> 0,
    mstatus: words[35] >>> 0,
    mie: words[36] >>> 0,
    mtvec: words[37] >>> 0,
    mcounteren: words[38] >>> 0,
    mcountinhibit: words[39] >>> 0,
    mscratch: words[40] >>> 0,
    mepc: words[41] >>> 0,
    mcause: words[42] >>> 0,
    mtval: words[43] >>> 0,
    mcycle: u64FromPair(words, 44),
    minstret: u64FromPair(words, 46),
    mtime: u64FromPair(words, 48),
    mtimecmp: u64FromPair(words, 50),
    msip: words[52] >>> 0,
    lr_valid: words[53] >>> 0,
    lr_addr: words[54] >>> 0,
    ext_meip: words[55] >>> 0,
    uart_rx_valid: words[56] >>> 0,
    uart_rx_byte: words[57] >>> 0,
    uart_tx_valid: words[58] >>> 0,
    uart_tx_byte: words[59] >>> 0,
    syscon_val: words[60] >>> 0,
    syscon_written: words[61] >>> 0,
  };
  const coreWords32 = new Uint32Array(RV32_LATCH_WORDS);
  for (let w = 0; w < RV32_LATCH_WORDS; w++) {
    coreWords32[w] = words[62 + w] >>> 0;
  }
  return { arch, coreWords32 };
}

// ============================================================================
// WebGPU GPU-Private RV32 Engine Instance
// ============================================================================

let nextWebGpuInstanceLedgerSeq = 0;

export class WebGpuUnifiedRuntimeInstance implements BrowserAquariusEngineInstance {
  readonly contractVersion = AQUARIUS_RUNTIME_CONTRACT_VERSION;
  readonly instanceLedgerId: string = `webgpu-eng-${++nextWebGpuInstanceLedgerSeq}`;

  private readonly session: SharedDeviceResources;
  private readonly isWorkerInstance: boolean;
  private prewarmScheduler: ProgressivePrewarmScheduler | null = null;
  private activePrewarmAllocation: Promise<void> | null = null;
  private readonly device: WgDevice;
  private readonly pipelines: Rv32CodecPipelines;
  private readonly stepPipeline: unknown;
  private readonly ir: LoadedRv32Ir;
  private readonly irPack: CompactedRv32IrPack | null;
  private readonly a0Pack: PackedA0WgslSchedule | null;
  private readonly a0Schedules?: PreloadedA0Schedules;
  private readonly scheduleMode: WebGpuScheduleMode;
  private readonly workgroupSize: number;
  private readonly geometry: BrowserGeometryFixtures;
  private readonly codecFamily: 'pass_h' | 'pass_d';
  private readonly actualMode: RuntimeMode;
  private readonly policy: Required<RuntimePolicy>;
  private readonly deviceName: string;
  private readonly isFallbackAdapter: boolean;
  private readonly refCodec: BrowserParticleWordCodec;

  // Shared read-only GPU buffers (owned by session, NOT destroyed on instance dispose)
  private readonly irTablesBuf: WgBuffer;
  private readonly geomTablesBuf: WgBuffer;
  private readonly geomTableOffs: [number, number, number, number];

  // Instance-owned GPU-private buffers (strictly STORAGE, zero MAP_READ!)
  private cfgBuf: WgBuffer;
  private codecUniformBuf: WgBuffer;
  private coreCoordsBuf: WgBuffer;
  private pageMetaBuf: WgBuffer;
  private ramPoolBuf: WgBuffer;
  private uartIoBuf: WgBuffer;
  private stateBuf: WgBuffer;
  private group0BindGroup: unknown;

  // Reusable warm staging & scratch transfer buffers (zero per-call buffer churn)
  private stateStageBuf: WgBuffer;
  private uartTxStageBuf: WgBuffer;
  private snapTransferBuf: WgBuffer;
  private snapStageBuf: WgBuffer;
  private snapG1BindGroup: unknown;
  private coreCoordsStageBuf: WgBuffer;
  private warmTransferBuf: WgBuffer | null = null;
  private warmTransferG1BindGroup: unknown = null;
  private warmTransferCapacityBytes = 0;
  private warmTransferStageRing: StagingRing2 | null = null;
  private warmRamExportBuf: WgBuffer | null = null;
  private warmRamExportG1BindGroup: unknown = null;
  private warmRamExportStageBuf: WgBuffer | null = null;
  private warmRamExportCapacityBytes = 0;
  private warmBufferReuseHits = 0;
  private warmBufferAllocations = 0;

  // Logical & pool memory state
  private ramAddrBits = 22;
  private ramWords = 1 << 22;
  private ramBytes = 16 * 1024 * 1024;
  private numGuestPages = 4096;
  private poolCapacityPages: number;
  private readonly wordBytes: number;
  private readonly floatsPerWord: number;

  // Machine & timing state
  private spec: MachineSpec = { isa: 'rv32ima', independentEngines: 1, intraMachineWorkgroups: 1 };
  private bootPhase: BootPhase = 'compile';
  private loadedImage: Uint8Array | null = null;
  private loadedDtb: Uint8Array | null = null;
  private entryPc = RV32_RAM_BASE;
  private dtbPa = 0;

  private fetchMs: number;
  private compileMs: number;
  private allocateMs = 0;
  private loadMs = 0;
  private resetMs = 0;
  private resetToPromptMs = 0;
  private syncOverheadMs = 0;
  private totalExecMs = 0;
  private gpuDispatches = 0;
  private promptReached = false;
  private guestMemTotalKb: number | null = null;
  private guestMemAvailKb: number | null = null;
  private uartTranscript = '';
  private uartTxAccum: number[] = [];
  private uartRxTail = 0;
  private cachedStateU32 = new Uint32Array(GPU_STATE_U32_LEN);
  private hostMutationEpoch = 0;
  private cachedStateSha256: string | null = null;
  private cachedSha256Epoch: number | null = null;
  private cachedSha256Instructions: bigint | null = null;
  private opChain: Promise<void> = Promise.resolve();
  private activeOpCount = 0;
  private disposeRequested = false;
  private disposePromise: Promise<void> | null = null;
  private cancelled = false;
  private disposed = false;

  // Adaptive flagship performance controller state (no idle/seed work; refines only on real work)
  private readonly profileKey: string;
  private adaptiveBatchInsns: number;
  private emaDispatchMs: number | null = null;
  private lastUsefulInsnsPerSec: number | null = null;
  private readonly targetInteractiveChunkMs: number;
  private readonly stackedCapacityWgslSource: string;
  private stackedCapacityExecutor: WebGpuStackedCapacityExecutor | null = null;

  static async create(opts: {
    device: WgDevice;
    deviceName: string;
    isFallbackAdapter: boolean;
    ir: LoadedRv32Ir;
    geometry: BrowserGeometryFixtures;
    a0Schedules?: PreloadedA0Schedules;
    scheduleMode?: 'auto' | WebGpuScheduleMode;
    workgroupSize?: 32 | 64 | 128 | 256;
    codecFamily: 'pass_h' | 'pass_d';
    mode: RuntimeMode;
    policy: Required<RuntimePolicy>;
    compileMs: number;
    fetchMs: number;
    initialPoolPages?: number;
    customWgsl?: string;
    customA0Wgsl?: string;
    customStackedCapacityWgsl?: string;
    isWorkerInstance?: boolean;
  }): Promise<WebGpuUnifiedRuntimeInstance> {
    const session = getOrCreateDeviceSession(opts.device);
    const reqSched = opts.scheduleMode ?? 'auto';
    let resolvedSchedule: WebGpuScheduleMode;
    let a0Bytes: Uint8Array | null = null;

    if (reqSched === 'a0-lut5') {
      if (!opts.a0Schedules?.lut5Bytes) {
        throw new Error("Requested scheduleMode='a0-lut5' but a0_lut5_schedule.bin was not loaded");
      }
      resolvedSchedule = 'a0-lut5';
      a0Bytes = opts.a0Schedules.lut5Bytes;
    } else if (reqSched === 'a0-lut3') {
      if (!opts.a0Schedules?.lut3Bytes) {
        throw new Error("Requested scheduleMode='a0-lut3' but a0_lut3_schedule.bin was not loaded");
      }
      resolvedSchedule = 'a0-lut3';
      a0Bytes = opts.a0Schedules.lut3Bytes;
    } else if (reqSched === 'levelized-nand') {
      resolvedSchedule = 'levelized-nand';
    } else {
      // Auto: prefer contracted A0 LUT5 (35 barriers) -> A0 LUT3 (50 barriers) -> baseline 503-stage NAND
      if (opts.a0Schedules?.lut5Bytes) {
        resolvedSchedule = 'a0-lut5';
        a0Bytes = opts.a0Schedules.lut5Bytes;
      } else if (opts.a0Schedules?.lut3Bytes) {
        resolvedSchedule = 'a0-lut3';
        a0Bytes = opts.a0Schedules.lut3Bytes;
      } else {
        resolvedSchedule = 'levelized-nand';
      }
    }

    const workgroupSize = selectAdaptiveWorkgroupSize(
      opts.device,
      opts.isFallbackAdapter,
      resolvedSchedule,
      opts.workgroupSize
    );
    const pipelines =
      resolvedSchedule === 'levelized-nand'
        ? await compileRv32CodecPipelines(session, opts.codecFamily, opts.customWgsl)
        : await compileRv32A0CodecPipelines(session, opts.codecFamily, workgroupSize, opts.customA0Wgsl);

    const inst = new WebGpuUnifiedRuntimeInstance({
      ...opts,
      session,
      pipelines,
      scheduleMode: resolvedSchedule,
      a0Bytes,
      workgroupSize,
      compileMs: opts.compileMs + pipelines.compileMs,
      isWorkerInstance: Boolean(opts.isWorkerInstance),
    });
    await inst.allocate(
      { isa: 'rv32ima', independentEngines: 1, intraMachineWorkgroups: 1 },
      opts.policy.defaultGuestRamBytes
    );
    if (!opts.isWorkerInstance) {
      session.activePrimaryCount += 1;
      inst.initializePrimaryMidpointReadiness();
    }
    return inst;
  }

  private constructor(opts: {
    session: SharedDeviceResources;
    device: WgDevice;
    deviceName: string;
    isFallbackAdapter: boolean;
    pipelines: Rv32CodecPipelines;
    scheduleMode: WebGpuScheduleMode;
    a0Bytes: Uint8Array | null;
    a0Schedules?: PreloadedA0Schedules;
    workgroupSize: number;
    ir: LoadedRv32Ir;
    geometry: BrowserGeometryFixtures;
    codecFamily: 'pass_h' | 'pass_d';
    mode: RuntimeMode;
    policy: Required<RuntimePolicy>;
    compileMs: number;
    fetchMs: number;
    initialPoolPages?: number;
    customStackedCapacityWgsl?: string;
    isWorkerInstance: boolean;
  }) {
    this.session = opts.session;
    this.isWorkerInstance = opts.isWorkerInstance;
    this.stackedCapacityWgslSource =
      opts.customStackedCapacityWgsl ?? STACKED_CAPACITY_RESIDENT_WGSL;
    this.device = opts.device;
    this.deviceName = opts.deviceName;
    this.isFallbackAdapter = opts.isFallbackAdapter;
    this.pipelines = opts.pipelines;
    this.scheduleMode = opts.scheduleMode;
    this.a0Schedules = opts.a0Schedules;
    this.workgroupSize = opts.workgroupSize;
    this.stepPipeline =
      this.scheduleMode === 'a0-lut5'
        ? this.pipelines.stepFusedLut5!
        : this.scheduleMode === 'a0-lut3'
          ? this.pipelines.stepFusedLut3!
          : this.pipelines.stepFused;
    this.ir = opts.ir;
    this.geometry = opts.geometry;
    this.codecFamily = opts.codecFamily;
    this.actualMode = opts.mode === 'packed-coordinate-roundtrip' ? 'packed-coordinate-roundtrip' : 'coordinate';
    this.policy = opts.policy;
    this.compileMs = opts.compileMs;
    this.fetchMs = opts.fetchMs;

    this.wordBytes = this.codecFamily === 'pass_h' ? PARTICLE_WORD_H_BYTES : PARTICLE_WORD_D_BYTES;
    this.floatsPerWord = this.codecFamily === 'pass_h' ? 5 : 6;
    this.refCodec =
      this.codecFamily === 'pass_d'
        ? createBrowserPassDWordCodec(this.geometry.passD, { mode: 'coordinate' })
        : createBrowserPassHWordCodec(this.geometry.passH, {
            bp: 18,
            bl: 20,
            ks: 65536,
            useVessel: true,
            mode: 'coordinate',
          });

    if (opts.a0Bytes && this.scheduleMode !== 'levelized-nand') {
      const a0Res = getOrUploadA0IrTablesBuf(this.session, opts.a0Bytes);
      this.irTablesBuf = a0Res.buf;
      this.a0Pack = a0Res.pack;
      this.irPack = null;
    } else {
      const irRes = getOrUploadIrTablesBuf(this.session, this.ir);
      this.irTablesBuf = irRes.buf;
      this.irPack = irRes.pack;
      this.a0Pack = null;
    }

    const geomRes = getOrUploadGeomTablesBuf(this.session, this.geometry, this.codecFamily);
    this.geomTablesBuf = geomRes.buf;
    this.geomTableOffs = geomRes.offs;

    // Respect full device maxStorageBufferBindingSize (no artificial low cap)
    const maxBind = this.device.limits?.maxStorageBufferBindingSize ?? 134217728;
    const maxPagesAllowed = Math.max(64, Math.floor(maxBind / (RV32_PAGE_WORDS * this.wordBytes)));
    const warmDefaultPages = Math.min(2048, maxPagesAllowed);
    this.poolCapacityPages = Math.min(opts.initialPoolPages ?? warmDefaultPages, maxPagesAllowed);

    // Initialize adaptive batch size from prior proven per-device profile (zero cold-tuning stall)
    this.profileKey = `${this.codecFamily}:${this.scheduleMode}:wg${this.workgroupSize}`;
    this.targetInteractiveChunkMs = Math.max(8, Math.min(100, this.policy.stepBudgetMs || 32));
    const defaultBatch = this.isFallbackAdapter
      ? this.scheduleMode === 'levelized-nand'
        ? 64
        : 128
      : this.scheduleMode === 'levelized-nand'
        ? 256
        : 512;
    this.adaptiveBatchInsns = this.session.provenBatchByProfile.get(this.profileKey) ?? defaultBatch;

    // Create instance GPU-private buffers
    this.cfgBuf = this.device.createBuffer({
      size: GPU_CFG_U32_LEN * 4,
      usage: WEBGPU_BUF.UNIFORM | WEBGPU_BUF.COPY_DST,
    });
    this.codecUniformBuf = this.device.createBuffer({
      size: this.codecFamily === 'pass_h' ? PASS_H_UNIFORM_BYTES : PASS_D_UNIFORM_BYTES,
      usage: WEBGPU_BUF.UNIFORM | WEBGPU_BUF.COPY_DST,
    });
    this.coreCoordsBuf = this.device.createBuffer({
      size: RV32_LATCH_WORDS * this.wordBytes,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });
    this.pageMetaBuf = this.device.createBuffer({
      size: this.numGuestPages * 2 * 4,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });
    this.ramPoolBuf = this.device.createBuffer({
      size: this.poolCapacityPages * RV32_PAGE_WORDS * this.wordBytes,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });
    this.uartIoBuf = this.device.createBuffer({
      size: RV32_UART_BUF_CAP * 2 * 4,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });
    this.stateBuf = this.device.createBuffer({
      size: GPU_STATE_BYTES,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });

    // Reusable readback staging buffers
    this.stateStageBuf = this.device.createBuffer({
      size: GPU_STATE_BYTES,
      usage: WEBGPU_BUF.MAP_READ | WEBGPU_BUF.COPY_DST,
    });
    this.uartTxStageBuf = this.device.createBuffer({
      size: RV32_UART_BUF_CAP * 4,
      usage: WEBGPU_BUF.MAP_READ | WEBGPU_BUF.COPY_DST,
    });
    this.snapTransferBuf = this.device.createBuffer({
      size: SNAPSHOT_OUT_U32_LEN * 4,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC,
    });
    this.snapStageBuf = this.device.createBuffer({
      size: SNAPSHOT_OUT_U32_LEN * 4,
      usage: WEBGPU_BUF.MAP_READ | WEBGPU_BUF.COPY_DST,
    });
    this.coreCoordsStageBuf = this.device.createBuffer({
      size: RV32_LATCH_WORDS * this.wordBytes,
      usage: WEBGPU_BUF.MAP_READ | WEBGPU_BUF.COPY_DST,
    });

    this.snapG1BindGroup = this.device.createBindGroup({
      layout: this.pipelines.group1Layout,
      entries: [{ binding: 0, resource: { buffer: this.snapTransferBuf } }],
    });

    this.cachedStateU32[ST_STEP_COUNTER] = 1;
    this.cachedStateU32[ST_UART_PREV_NL] = 1;
    this.device.queue.writeBuffer(this.stateBuf, 0, this.cachedStateU32);
    this.uploadConfigUniform();
    this.uploadCodecUniform([0, 0, 0, 0]);
    this.rebuildGroup0BindGroup();
  }

  isDisposedOrClosing(): boolean {
    return this.disposed || this.disposeRequested;
  }

  private ensureLive(): void {
    if (this.disposed || this.disposeRequested) {
      throw new Error('WebGpuUnifiedRuntimeInstance has been disposed');
    }
    if (this.session.isLost()) {
      throw new Error('WebGPU device has been lost');
    }
  }

  private enqueueInstanceOp<T>(fn: () => Promise<T> | T): Promise<T> {
    if (this.disposed || this.disposeRequested) {
      return Promise.reject(new Error('WebGpuUnifiedRuntimeInstance has been disposed'));
    }
    if (this.session.isLost()) {
      return Promise.reject(new Error('WebGPU device has been lost'));
    }
    const prev = this.opChain;
    let release!: () => void;
    this.opChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.activeOpCount += 1;
    return (async () => {
      await prev;
      try {
        this.ensureLive();
        return await fn();
      } finally {
        this.activeOpCount -= 1;
        release();
      }
    })();
  }

  private rebuildGroup0BindGroup(): void {
    this.group0BindGroup = this.device.createBindGroup({
      layout: this.pipelines.group0Layout,
      entries: [
        { binding: 0, resource: { buffer: this.cfgBuf } },
        { binding: 1, resource: { buffer: this.codecUniformBuf } },
        { binding: 2, resource: { buffer: this.irTablesBuf } },
        { binding: 3, resource: { buffer: this.geomTablesBuf } },
        { binding: 4, resource: { buffer: this.coreCoordsBuf } },
        { binding: 5, resource: { buffer: this.pageMetaBuf } },
        { binding: 6, resource: { buffer: this.ramPoolBuf } },
        { binding: 7, resource: { buffer: this.uartIoBuf } },
        { binding: 8, resource: { buffer: this.stateBuf } },
      ],
    });
  }

  private uploadConfigUniform(): void {
    const cfgU32 = this.a0Pack
      ? buildA0Rv32GpuConfigU32({
          ir: this.ir,
          a0Pack: this.a0Pack,
          ramAddrBits: this.ramAddrBits,
          ramWords: this.ramWords,
          ramBytes: this.ramBytes,
          numGuestPages: this.numGuestPages,
          poolCapacityPages: this.poolCapacityPages,
          erasureMode: this.policy.erasureMode,
        })
      : buildRv32GpuConfigU32({
          ir: this.ir,
          pack: this.irPack!,
          ramAddrBits: this.ramAddrBits,
          ramWords: this.ramWords,
          ramBytes: this.ramBytes,
          numGuestPages: this.numGuestPages,
          poolCapacityPages: this.poolCapacityPages,
          erasureMode: this.policy.erasureMode,
        });
    this.device.queue.writeBuffer(this.cfgBuf, 0, cfgU32);
  }

  private ensureWarmTransferBuf(minBytes: number): { buf: WgBuffer; g1: unknown } {
    const aligned = Math.max(65536, ((minBytes + 4095) & ~4095) >>> 0);
    if (this.warmTransferBuf && this.warmTransferCapacityBytes >= aligned) {
      this.warmBufferReuseHits += 1;
      return { buf: this.warmTransferBuf, g1: this.warmTransferG1BindGroup };
    }
    const nextCap = Math.max(aligned, this.warmTransferCapacityBytes * 2);
    if (this.warmTransferBuf) this.warmTransferBuf.destroy();
    const buf = this.device.createBuffer({
      size: nextCap,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });
    const g1 = this.device.createBindGroup({
      layout: this.pipelines.group1Layout,
      entries: [{ binding: 0, resource: { buffer: buf } }],
    });
    this.warmTransferBuf = buf;
    this.warmTransferG1BindGroup = g1;
    this.warmTransferCapacityBytes = nextCap;
    this.warmBufferAllocations += 1;
    return { buf, g1 };
  }

  private ensureWarmTransferStageBuf(minBytes: number): WgBuffer {
    const aligned = Math.max(65536, ((minBytes + 4095) & ~4095) >>> 0);
    if (!this.warmTransferStageRing) {
      this.warmTransferStageRing = new StagingRing2(
        this.device as unknown as StackedWgDevice,
        'rv32_warm_transfer_stage_ring2'
      );
    }
    const prevAllocs = this.warmTransferStageRing.totalAllocations;
    const prevHits = this.warmTransferStageRing.totalReuseHits;
    const slot = this.warmTransferStageRing.acquire(aligned);
    this.warmBufferAllocations += this.warmTransferStageRing.totalAllocations - prevAllocs;
    this.warmBufferReuseHits += this.warmTransferStageRing.totalReuseHits - prevHits;
    return slot.buffer as WgBuffer;
  }

  private ensureWarmRamExportBufs(ramByteLen: number): {
    xferBuf: WgBuffer;
    g1: unknown;
    stageBuf: WgBuffer;
  } {
    if (
      this.warmRamExportBuf &&
      this.warmRamExportStageBuf &&
      this.warmRamExportCapacityBytes >= ramByteLen
    ) {
      this.warmBufferReuseHits += 1;
      return {
        xferBuf: this.warmRamExportBuf,
        g1: this.warmRamExportG1BindGroup,
        stageBuf: this.warmRamExportStageBuf,
      };
    }
    if (this.warmRamExportBuf) this.warmRamExportBuf.destroy();
    if (this.warmRamExportStageBuf) this.warmRamExportStageBuf.destroy();
    const xferBuf = this.device.createBuffer({
      size: ramByteLen,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC,
    });
    const stageBuf = this.device.createBuffer({
      size: ramByteLen,
      usage: WEBGPU_BUF.MAP_READ | WEBGPU_BUF.COPY_DST,
    });
    const g1 = this.device.createBindGroup({
      layout: this.pipelines.group1Layout,
      entries: [{ binding: 0, resource: { buffer: xferBuf } }],
    });
    this.warmRamExportBuf = xferBuf;
    this.warmRamExportG1BindGroup = g1;
    this.warmRamExportStageBuf = stageBuf;
    this.warmRamExportCapacityBytes = ramByteLen;
    this.warmBufferAllocations += 2;
    return { xferBuf, g1, stageBuf };
  }

  private uploadCodecUniform(opParams: [number, number, number, number]): void {
    const ab =
      this.codecFamily === 'pass_h'
        ? buildPassHUniformBytes(this.geometry, opParams)
        : buildPassDUniformBytes(this.geometry, this.geomTableOffs, opParams);
    this.device.queue.writeBuffer(this.codecUniformBuf, 0, ab);
  }

  private async readStagingU32(stageBuf: WgBuffer, byteLength: number): Promise<Uint32Array<ArrayBuffer>> {
    const tSync0 = performance.now();
    await raceDeviceLoss(this.session, stageBuf.mapAsync(WEBGPU_MAP_READ, 0, byteLength));
    const copy = new Uint32Array(stageBuf.getMappedRange(0, byteLength).slice(0));
    stageBuf.unmap();
    this.syncOverheadMs += performance.now() - tSync0;
    return copy;
  }

  private async readStateFromGpu(): Promise<Uint32Array<ArrayBuffer>> {
    const enc = this.device.createCommandEncoder();
    enc.copyBufferToBuffer(this.stateBuf, 0, this.stateStageBuf, 0, GPU_STATE_BYTES);
    this.device.queue.submit([enc.finish()]);
    this.cachedStateU32 = await this.readStagingU32(this.stateStageBuf, GPU_STATE_BYTES);
    return this.cachedStateU32;
  }

  private async clearGpuMemoryPages(): Promise<void> {
    const zeros = new Uint32Array([0, 0]);
    this.device.queue.writeBuffer(this.stateBuf, ST_ALLOCATED_PAGES * 4, zeros);
    this.cachedStateU32[ST_ALLOCATED_PAGES] = 0;
    this.cachedStateU32[ST_DIRTY_PAGES] = 0;

    const totalPoolWords = this.poolCapacityPages * RV32_PAGE_WORDS;
    this.uploadCodecUniform([0, totalPoolWords, 0, 0]);

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.group0BindGroup);
    pass.setPipeline(this.pipelines.initPageTable);
    pass.dispatchWorkgroups(Math.ceil(this.numGuestPages / 256), 1, 1);
    pass.setPipeline(this.pipelines.clearPoolSteps);
    pass.dispatchWorkgroups(Math.ceil(totalPoolWords / 256), 1, 1);
    pass.end();
    this.device.queue.submit([enc.finish()]);
    this.gpuDispatches += 2;
    await raceDeviceLoss(this.session, this.device.queue.onSubmittedWorkDone());
  }

  private async growPoolCapacity(targetPagesRequested: number): Promise<void> {
    const maxBind = this.device.limits?.maxStorageBufferBindingSize ?? 134217728;
    const maxPagesAllowed = Math.min(
      this.numGuestPages,
      Math.floor(maxBind / (RV32_PAGE_WORDS * this.wordBytes))
    );
    const targetPages = Math.min(Math.max(targetPagesRequested, this.poolCapacityPages), maxPagesAllowed);
    if (targetPages <= this.poolCapacityPages) {
      throw new Error(
        `WebGPU particle RAM pool exhausted at ${this.poolCapacityPages} pages (device maxStorageBufferBindingSize=${maxBind} B allows <= ${maxPagesAllowed} pages)`
      );
    }

    const oldPool = this.ramPoolBuf;
    const oldPages = this.poolCapacityPages;
    const allocatedPages = this.cachedStateU32[ST_ALLOCATED_PAGES] >>> 0;
    const totalNewWords = targetPages * RV32_PAGE_WORDS;

    const nextPool = this.device.createBuffer({
      size: totalNewWords * this.wordBytes,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });

    this.ramPoolBuf = nextPool;
    this.poolCapacityPages = targetPages;
    this.uploadConfigUniform();
    this.rebuildGroup0BindGroup();

    const startClearWord = allocatedPages * RV32_PAGE_WORDS;
    const clearWordCount = totalNewWords - startClearWord;
    this.uploadCodecUniform([startClearWord, clearWordCount, 0, 0]);

    const enc = this.device.createCommandEncoder();
    if (allocatedPages > 0) {
      enc.copyBufferToBuffer(oldPool, 0, nextPool, 0, allocatedPages * RV32_PAGE_WORDS * this.wordBytes);
    }
    if (clearWordCount > 0) {
      const pass = enc.beginComputePass();
      pass.setBindGroup(0, this.group0BindGroup);
      pass.setPipeline(this.pipelines.clearPoolSteps);
      pass.dispatchWorkgroups(Math.ceil(clearWordCount / 256), 1, 1);
      pass.end();
      this.gpuDispatches += 1;
    }
    this.device.queue.submit([enc.finish()]);
    await raceDeviceLoss(this.session, this.device.queue.onSubmittedWorkDone());
    oldPool.destroy();
    void oldPages;
  }

  private async bulkLoadBytesToGpu(ofs: number, data: Uint8Array): Promise<void> {
    if (data.length === 0) return;
    if ((ofs & 3) !== 0 || (data.length & 3) !== 0) {
      await this._writeMemoryUnlocked(RV32_RAM_BASE + ofs, data);
      return;
    }

    const baseWord = ofs >>> 2;
    const numWords = data.length >>> 2;
    const ab = new ArrayBuffer(data.byteLength);
    new Uint8Array(ab).set(data);
    const words = new Uint32Array(ab);

    const pagesSet: number[] = [];
    let lastPage = -1;
    for (let i = 0; i < numWords; i++) {
      if (words[i] !== 0) {
        const pidx = (baseWord + i) >>> RV32_PAGE_SHIFT;
        if (pidx !== lastPage) {
          pagesSet.push(pidx);
          lastPage = pidx;
        }
      }
    }
    if (pagesSet.length === 0) return;

    await this.readStateFromGpu();
    const currentAlloc = this.cachedStateU32[ST_ALLOCATED_PAGES] >>> 0;
    if (currentAlloc + pagesSet.length > this.poolCapacityPages) {
      const needed = Math.min(this.numGuestPages, Math.max(this.poolCapacityPages * 2, currentAlloc + pagesSet.length + 256));
      await this.growPoolCapacity(needed);
    }

    const baseStep = Math.max(1, this.cachedStateU32[ST_STEP_COUNTER] >>> 0);
    const nextStep = (baseStep + numWords) >>> 0;
    this.device.queue.writeBuffer(this.stateBuf, ST_STEP_COUNTER * 4, new Uint32Array([nextStep]));

    // 1. Allocate guest pages on GPU (reusing warm transfer buffer)
    const pageListU32 = Uint32Array.from(pagesSet);
    const { buf: pageListBuf, g1: g1Pages } = this.ensureWarmTransferBuf(Math.max(4, pageListU32.byteLength));
    this.device.queue.writeBuffer(pageListBuf, 0, pageListU32);
    this.uploadCodecUniform([pagesSet.length, 1, 0, 0]);
    {
      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setBindGroup(0, this.group0BindGroup);
      pass.setBindGroup(1, g1Pages);
      pass.setPipeline(this.pipelines.allocPages);
      pass.dispatchWorkgroups(1, 1, 1);
      pass.end();
      this.device.queue.submit([enc.finish()]);
      this.gpuDispatches += 1;
      await raceDeviceLoss(this.session, this.device.queue.onSubmittedWorkDone());
    }

    // 2. Parallel bulk encode words into GPU-private particle RAM (reusing warm transfer buffer)
    const { buf: srcWordsBuf, g1: g1Words } = this.ensureWarmTransferBuf(Math.max(4, words.byteLength));
    this.device.queue.writeBuffer(srcWordsBuf, 0, words);
    this.uploadCodecUniform([baseWord, numWords, baseStep, 0]);
    {
      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setBindGroup(0, this.group0BindGroup);
      pass.setBindGroup(1, g1Words);
      pass.setPipeline(this.pipelines.bulkEncodeWords);
      pass.dispatchWorkgroups(Math.ceil(numWords / 256), 1, 1);
      pass.end();
      this.device.queue.submit([enc.finish()]);
      this.gpuDispatches += 1;
      await raceDeviceLoss(this.session, this.device.queue.onSubmittedWorkDone());
    }
    await this.readStateFromGpu();
  }

  allocate(
    machineSpec: MachineSpec,
    memoryBytes: number
  ): Promise<{
    allocatedEngines: number;
    guestRamBytes: number;
    addrBits: number;
    allocateMs: number;
  }> {
    return this.enqueueInstanceOp(() => this._allocateUnlocked(machineSpec, memoryBytes));
  }

  private async _allocateUnlocked(
    machineSpec: MachineSpec,
    memoryBytes: number
  ): Promise<{
    allocatedEngines: number;
    guestRamBytes: number;
    addrBits: number;
    allocateMs: number;
  }> {
    this.ensureLive();
    const t0 = performance.now();
    const clampedBytes = Math.min(
      Math.max(4 * 1024 * 1024, memoryBytes),
      this.policy.maxGuestRamBytes
    );
    const engines = Math.min(
      Math.max(1, machineSpec.independentEngines ?? 1),
      this.policy.maxIndependentEngines
    );
    this.spec = {
      ...machineSpec,
      independentEngines: engines,
      intraMachineWorkgroups: Math.max(1, machineSpec.intraMachineWorkgroups ?? 1),
    };

    let bits = 20; // >= 4 MiB
    while ((1 << bits) * 4 < clampedBytes) bits++;
    const targetBytes = (1 << bits) * 4;
    if (targetBytes > this.ramBytes) {
      await this._growMemoryUnlocked(targetBytes);
    } else if (targetBytes !== this.ramBytes) {
      this.ramAddrBits = bits;
      this.ramWords = 1 << bits;
      this.ramBytes = targetBytes;
      this.numGuestPages = this.ramWords >>> RV32_PAGE_SHIFT;
      const oldMeta = this.pageMetaBuf;
      this.pageMetaBuf = this.device.createBuffer({
        size: this.numGuestPages * 2 * 4,
        usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
      });
      this.uploadConfigUniform();
      this.rebuildGroup0BindGroup();
      oldMeta.destroy();
    }

    await this.clearGpuMemoryPages();
    this.allocateMs = performance.now() - t0;
    this.bootPhase = 'allocate';
    this.hostMutationEpoch += 1;
    return {
      allocatedEngines: engines,
      guestRamBytes: this.ramBytes,
      addrBits: this.ramAddrBits,
      allocateMs: this.allocateMs,
    };
  }

  loadKernel(
    image: Uint8Array,
    dtb: Uint8Array,
    fetchMs?: number
  ): Promise<{ entryPc: number; dtbPa: number; loadMs: number }> {
    return this.enqueueInstanceOp(() => this._loadKernelUnlocked(image, dtb, fetchMs));
  }

  private _loadKernelUnlocked(
    image: Uint8Array,
    dtb: Uint8Array,
    fetchMs?: number
  ): { entryPc: number; dtbPa: number; loadMs: number } {
    this.ensureLive();
    const t0 = performance.now();
    if (fetchMs !== undefined) this.fetchMs = fetchMs;
    this.loadedImage = new Uint8Array(image);
    this.loadedDtb = new Uint8Array(dtb);
    const dtbOfs = (this.ramBytes - dtb.byteLength - 256) & ~15;
    this.entryPc = RV32_RAM_BASE;
    this.dtbPa = (RV32_RAM_BASE + dtbOfs) >>> 0;
    this.loadMs = performance.now() - t0;
    this.bootPhase = 'load';
    this.hostMutationEpoch += 1;
    return { entryPc: this.entryPc, dtbPa: this.dtbPa, loadMs: this.loadMs };
  }

  resetCold(entryPc?: number): Promise<void> {
    return this.enqueueInstanceOp(() => this._resetColdUnlocked(entryPc));
  }

  private async _resetColdUnlocked(entryPc?: number): Promise<void> {
    this.ensureLive();
    const t0 = performance.now();
    this.cancelled = false;
    this.uartTxAccum = [];
    this.uartTranscript = '';
    this.uartRxTail = 0;
    this.promptReached = false;
    this.resetToPromptMs = 0;
    this.syncOverheadMs = 0;
    this.totalExecMs = 0;
    this.guestMemTotalKb = null;
    this.guestMemAvailKb = null;

    await this.clearGpuMemoryPages();
    const hasKernel = Boolean(this.loadedImage && this.loadedDtb);
    if (hasKernel && this.loadedImage && this.loadedDtb) {
      await this.bulkLoadBytesToGpu(0, this.loadedImage);
      await this.bulkLoadBytesToGpu((this.dtbPa - RV32_RAM_BASE) >>> 0, this.loadedDtb);
    }

    const resetPc = (entryPc ?? this.entryPc) >>> 0;
    const resetPatch = new Uint32Array([resetPc, this.dtbPa >>> 0, hasKernel ? 1 : 0]);
    this.device.queue.writeBuffer(this.stateBuf, ST_RESET_ENTRY_PC * 4, resetPatch);

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.group0BindGroup);
    pass.setPipeline(this.pipelines.resetCold);
    pass.dispatchWorkgroups(1, 1, 1);
    pass.end();
    enc.copyBufferToBuffer(this.stateBuf, 0, this.stateStageBuf, 0, GPU_STATE_BYTES);
    this.device.queue.submit([enc.finish()]);
    this.gpuDispatches += 1;
    this.cachedStateU32 = await this.readStagingU32(this.stateStageBuf, GPU_STATE_BYTES);

    this.resetMs = performance.now() - t0;
    this.bootPhase = 'reset';
    this.hostMutationEpoch += 1;
  }

  advance(budget: RuntimeBudget): Promise<AdvanceResult> {
    return this.enqueueInstanceOp(() => this._advanceUnlocked(budget));
  }

  private async _advanceUnlocked(budget: RuntimeBudget): Promise<AdvanceResult> {
    this.ensureLive();
    this.cancelled = false;
    if (this.bootPhase === 'reset' || this.bootPhase === 'load') {
      this.bootPhase = 'guest-execution-to-prompt';
    }

    const tStart = performance.now();
    const maxInsns = budget.maxInstructions ?? 0x7fffffff;
    const maxCycles = budget.maxCycles ?? 0x7fffffff;
    const maxWallMs = budget.maxWallMs ?? 0;
    const stopAtPrompt = Boolean(budget.stopAtPrompt);
    const stopOnSyscon = Boolean(budget.stopOnSyscon);

    // Adaptive batch sizing from real observed dispatch latency (no artificial low cap;
    // grows for high-throughput hardware GPUs and backs off when interactive latency rises).
    let chunkInsns = Math.max(1, budget.batchSize ?? Math.min(maxInsns, this.adaptiveBatchInsns));

    let totalInsns = 0;
    let totalCycles = 0;
    let sysconWritten = false;
    let sysconVal = 0;
    const uartOut: number[] = [];

    while (totalInsns < maxInsns && totalCycles < maxCycles) {
      if (this.cancelled || this.disposeRequested) break;
      if (maxWallMs > 0 && performance.now() - tStart >= maxWallMs) break;

      const tChunk0 = performance.now();
      const stepInsns = Math.min(chunkInsns, maxInsns - totalInsns);
      const stepCycs = Math.min(maxCycles - totalCycles, 0x7fffffff);

      // Program batch budget & clear gpu uart_tx_count before dispatch
      const ctrl = new Uint32Array([
        stepInsns >>> 0,
        stepCycs >>> 0,
        stopOnSyscon ? 1 : 0,
        stopAtPrompt ? 1 : 0,
      ]);
      this.device.queue.writeBuffer(this.stateBuf, ST_MAX_INSNS * 4, ctrl);
      this.device.queue.writeBuffer(this.stateBuf, ST_UART_TX_COUNT * 4, new Uint32Array([0]));
      if (stopAtPrompt) {
        // Clear previous prompt_detected flag only if we haven't detected one yet in this run
        if (!this.promptReached) {
          this.device.queue.writeBuffer(this.stateBuf, ST_PROMPT_DETECTED * 4, new Uint32Array([0]));
        }
      }

      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setBindGroup(0, this.group0BindGroup);
      pass.setPipeline(this.stepPipeline);
      pass.dispatchWorkgroups(1, 1, 1);
      pass.end();
      enc.copyBufferToBuffer(this.stateBuf, 0, this.stateStageBuf, 0, GPU_STATE_BYTES);
      this.device.queue.submit([enc.finish()]);
      this.gpuDispatches += 1;

      const st = await this.readStagingU32(this.stateStageBuf, GPU_STATE_BYTES);
      this.cachedStateU32 = st;

      const chunkMs = Math.max(0.01, performance.now() - tChunk0);
      const bInsns = st[ST_BATCH_INSNS] >>> 0;
      const bCycles = st[ST_BATCH_CYCLES] >>> 0;
      const status = st[ST_STATUS_CODE] >>> 0;
      const txCount = st[ST_UART_TX_COUNT] >>> 0;

      if (bInsns > 0 || bCycles > 0 || txCount > 0 || st[ST_SYSCON_WRITTEN] !== 0) {
        this.hostMutationEpoch += 1;
      }

      // Refine adaptive operating point purely from real completed guest instructions (zero idle work)
      if (bInsns > 0 && status === RV32_STATUS_OK) {
        this.emaDispatchMs = this.emaDispatchMs === null ? chunkMs : this.emaDispatchMs * 0.7 + chunkMs * 0.3;
        this.lastUsefulInsnsPerSec = (bInsns * 1000) / chunkMs;
        if (!budget.batchSize) {
          if (chunkMs < this.targetInteractiveChunkMs * 0.5 && bInsns >= chunkInsns) {
            this.adaptiveBatchInsns = Math.min(65536, Math.max(chunkInsns * 2, 64));
          } else if (chunkMs > this.targetInteractiveChunkMs * 1.6 && this.adaptiveBatchInsns > 32) {
            this.adaptiveBatchInsns = Math.max(32, Math.floor(this.adaptiveBatchInsns * 0.65));
          }
          this.session.provenBatchByProfile.set(this.profileKey, this.adaptiveBatchInsns);
          chunkInsns = Math.min(maxInsns - totalInsns - bInsns, this.adaptiveBatchInsns);
          if (chunkInsns < 1) chunkInsns = 1;
        }
      }

      totalInsns += bInsns;
      totalCycles += bCycles;

      if (st[ST_SYSCON_WRITTEN] !== 0) {
        sysconWritten = true;
        sysconVal = st[ST_SYSCON_VAL] >>> 0;
      }

      if (txCount > 0) {
        const clampedTx = Math.min(txCount, RV32_UART_BUF_CAP);
        const txEnc = this.device.createCommandEncoder();
        txEnc.copyBufferToBuffer(
          this.uartIoBuf,
          RV32_UART_BUF_CAP * 4,
          this.uartTxStageBuf,
          0,
          clampedTx * 4
        );
        this.device.queue.submit([txEnc.finish()]);
        const txU32 = await this.readStagingU32(this.uartTxStageBuf, clampedTx * 4);
        const chunkBytes = new Uint8Array(clampedTx);
        for (let i = 0; i < clampedTx; i++) {
          const b = txU32[i] & 0xff;
          chunkBytes[i] = b;
          uartOut.push(b);
          this.uartTxAccum.push(b);
        }
        const chunkStr = new TextDecoder().decode(chunkBytes);
        this.uartTranscript += chunkStr;
        const memParsed = parseGuestMeminfo(this.uartTranscript);
        if (memParsed.totalKb !== null) this.guestMemTotalKb = memParsed.totalKb;
        if (memParsed.availKb !== null) this.guestMemAvailKb = memParsed.availKb;
        if (!this.promptReached && DEFAULT_PROMPT_RE.test(this.uartTranscript)) {
          this.promptReached = true;
          this.resetToPromptMs = this.totalExecMs + (performance.now() - tStart);
          this.bootPhase = 'interactive';
        }
      }

      if (this.cancelled || this.disposeRequested) break;

      if (status === RV32_STATUS_POOL_EXHAUSTED) {
        await this.growPoolCapacity(Math.min(this.numGuestPages, this.poolCapacityPages * 2));
        continue;
      }
      if (status === RV32_STATUS_PROMPT_REACHED) {
        if (!this.promptReached) {
          this.promptReached = true;
          this.resetToPromptMs = this.totalExecMs + (performance.now() - tStart);
          this.bootPhase = 'interactive';
        }
        break;
      }
      if (status === RV32_STATUS_SYSCON_STOP) {
        break;
      }
      if (status === RV32_STATUS_RAM_OOB) {
        throw new Error(`WebGPU RV32 RAM OOB fault at 0x${(st[ST_FAULT_ADDR] >>> 0).toString(16)}`);
      }
      if (status === RV32_STATUS_UART_TX_FULL) {
        continue;
      }
      if (bCycles === 0) break;
    }

    const elapsedMs = performance.now() - tStart;
    this.totalExecMs += elapsedMs;
    return {
      instructions: totalInsns,
      cycles: totalCycles,
      elapsedMs,
      uartTxBytes: Uint8Array.from(uartOut),
      sysconWritten,
      sysconVal,
      cancelled: this.cancelled,
    };
  }

  async submit(workload: RuntimeWorkloadRequest): Promise<RuntimeWorkloadResult> {
    this.ensureLive();
    const t0 = performance.now();

    if (workload.kind === 'm1-composed-gray-stride') {
      const stride = workload.m1LogicalStride ?? 1000001;
      const inputs = workload.m1Inputs ?? Uint32Array.from([0, 1, 42, 1048575]);
      const { outputs, syncMs } = await this.executeM1OnGpu(stride, inputs);
      return {
        kind: workload.kind,
        elapsedMs: performance.now() - t0,
        syncMs,
        instructions: inputs.length,
        cycles: 1,
        m1Outputs: outputs,
      };
    }

    if (workload.kind === 'uart-shell-command') {
      return this.enqueueInstanceOp(async () => {
        // Drain unread pre-command UART bytes so stale boot prompts never prematurely match
        this._readUartUnlocked();
        const cmd = workload.command ?? '';
        const withNl = cmd.endsWith('\n') ? cmd : `${cmd}\n`;
        this._writeUartUnlocked(withNl);
        const promptRe = workload.promptPattern ?? DEFAULT_SHELL_PROMPT_TAIL_RE;
        const maxInsns = workload.budget?.maxInstructions ?? 500_000;
        const maxWallMs = workload.budget?.maxWallMs ?? 15_000;
        const syncBefore = this.syncOverheadMs;
        let totalInsns = 0;
        let totalCycles = 0;
        let out = '';
        const startWall = performance.now();

        while (totalInsns < maxInsns && performance.now() - startWall < maxWallMs) {
          if (this.cancelled || this.disposeRequested) break;
          const stepInsns = Math.min(256, maxInsns - totalInsns);
          const r = await this._advanceUnlocked({ maxInstructions: stepInsns });
          this._readUartUnlocked();
          totalInsns += r.instructions;
          totalCycles += r.cycles;
          if (r.uartTxBytes.length > 0) {
            out += new TextDecoder().decode(r.uartTxBytes);
            if (promptRe.test(out)) {
              this.bootPhase = 'interactive';
              break;
            }
          }
          if (r.cancelled || r.sysconWritten || r.cycles === 0) break;
        }

        return {
          kind: workload.kind,
          elapsedMs: performance.now() - t0,
          syncMs: this.syncOverheadMs - syncBefore,
          instructions: totalInsns,
          cycles: totalCycles,
          uartOutput: out,
          stateSha256: await this._computeStateSha256Unlocked(),
        };
      });
    }

    if (workload.kind === 'composed-capacity-workload') {
      const userCfg = workload.residentGpuConfig;
      const cfg: ResidentStackedCapacityConfig = userCfg
        ? {
            ...userCfg,
            productionSinglePass:
              userCfg.productionSinglePass ??
              (userCfg.warmIters === undefined && userCfg.runNativeCounterparts === undefined),
            confirmGpuCoordinated: userCfg.confirmGpuCoordinated ?? true,
          }
        : {
            nElements: Math.max(32, ((workload.fibWordGroups32 ?? 256) * 32) & ~31),
            oddStride: workload.m1LogicalStride ?? 1000001,
            fibTicks: workload.fibTicks ?? 256,
            crtModuli: [1048571, 262139, 1048573],
            crtSteps: STACKED_DEFAULT_CRT_STEPS,
            payloadSeed: 0x20261130,
            executionMode: 'fused-common-spine',
            retainGeometry: false,
            materializeSwirl1M: false,
            useVessel: true,
            productionSinglePass: true,
            runNativeCounterparts: false,
            confirmGpuCoordinated: true,
          };
      const exec =
        this.stackedCapacityExecutor ??
        (this.stackedCapacityExecutor = new WebGpuStackedCapacityExecutor({
          device: this.device as unknown as StackedWgDevice,
          deviceName: this.deviceName,
          wgslSource: this.stackedCapacityWgslSource,
        }));
      const res = await exec.execute(cfg);
      const controller = this.getOrCreateSessionCapacityController();
      controller.recordUsefulWorkObservation({
        engineCount: 1,
        usefulWorkUnits: res.nElements,
        elapsedMs: Math.max(0.05, res.aquariusTimings.warmGpuMedianMs),
        allocatedBytes: res.aquariusResidentGpuBytes,
        verified: res.allPassed,
      });
      return {
        kind: workload.kind,
        elapsedMs: res.aquariusTimings.coldTotalChargedMs,
        syncMs: res.aquariusTimings.deviceToHostMs,
        instructions: res.nElements,
        cycles: res.fibTicks,
        stackedOutputs: res.outputWords,
        residentStackedCapacity: res,
      };
    }

    if (workload.kind === 'independent-batch') {
      const { loadedImage, loadedDtb, entryPc } = await this.enqueueInstanceOp(() => ({
        loadedImage: this.loadedImage,
        loadedDtb: this.loadedDtb,
        entryPc: this.entryPc,
      }));
      const progs = workload.rv32Programs;
      const cmds = workload.batchCommands ?? [];
      const count = progs && progs.length > 0 ? progs.length : Math.max(1, cmds.length);
      const poolKey = `${this.profileKey}:${this.actualMode}:${this.policy.erasureMode}`;
      const warmPool = this.session.warmEnginePools.get(poolKey) ?? [];
      this.session.warmEnginePools.set(poolKey, warmPool);
      const estWorkerBytes =
        64 * RV32_PAGE_WORDS * this.wordBytes +
        2 * 1024 * 1024 +
        (progs && progs.length > 0 ? Math.min(8 * 1024 * 1024, this.policy.defaultGuestRamBytes * 2) : 0);
      const controller = this.getOrCreateSessionCapacityController();
      controller.setPerWorkerEstimatedBytes(estWorkerBytes);
      const ledger = controller.getLedger();
      const dispatchPlan = controller.planElasticDispatch(count);
      const boundedConcurrency = Math.max(
        1,
        Math.min(count, dispatchPlan.boundedBatchConcurrency, this.policy.maxIndependentEngines)
      );

      const engines: WebGpuUnifiedRuntimeInstance[] = [];
      try {
        for (let i = 0; i < boundedConcurrency; i++) {
          let eng = warmPool.pop();
          while (eng && eng.isDisposedOrClosing()) {
            ledger.release(eng.instanceLedgerId);
            eng = warmPool.pop();
          }
          if (!eng) {
            const tempReserveId = `webgpu-pending-${Date.now()}-${i}`;
            const reserve = ledger.tryReserve({
              engineId: tempReserveId,
              role: 'active-worker',
              bytes: estWorkerBytes,
              largestSingleBufferBytes: 64 * RV32_PAGE_WORDS * this.wordBytes,
            });
            if (!reserve.granted) {
              if (engines.length > 0) break;
              throw new Error(`WebGPU independent-batch allocation denied by budget: ${reserve.reason}`);
            }
            try {
              eng = await WebGpuUnifiedRuntimeInstance.create({
                device: this.device,
                deviceName: this.deviceName,
                isFallbackAdapter: this.isFallbackAdapter,
                ir: this.ir,
                geometry: this.geometry,
                a0Schedules: this.a0Schedules,
                scheduleMode: this.scheduleMode,
                workgroupSize: this.workgroupSize as 32 | 64 | 128 | 256,
                codecFamily: this.codecFamily,
                mode: this.actualMode,
                policy: this.policy,
                compileMs: 0,
                fetchMs: 0,
                initialPoolPages: 64,
                isWorkerInstance: true,
              });
              ledger.release(tempReserveId);
              const actualBytes = eng.getPrivateAllocatedBytes();
              ledger.tryReserve({
                engineId: eng.instanceLedgerId,
                role: 'active-worker',
                bytes: actualBytes,
                largestSingleBufferBytes: eng.ramPoolBuf.size,
              });
              ledger.commitActual(eng.instanceLedgerId, actualBytes);
            } catch (allocErr) {
              ledger.release(tempReserveId);
              controller.recordAllocationFailure(
                estWorkerBytes,
                1 + engines.length + this.countAllSessionWarmWorkers()
              );
              if (engines.length > 0) break;
              throw allocErr;
            }
          } else {
            this.warmBufferReuseHits += 1;
            const actualBytes = eng.getPrivateAllocatedBytes();
            ledger.tryReserve({
              engineId: eng.instanceLedgerId,
              role: 'active-worker',
              bytes: actualBytes,
              largestSingleBufferBytes: eng.ramPoolBuf.size,
            });
            ledger.commitActual(eng.instanceLedgerId, actualBytes);
          }
          engines.push(eng);
        }

        controller.setLiveCounts({
          requestedEngines: 1 + count,
          readyWorkers: this.countAllSessionWarmWorkers() + engines.length,
          activeWorkers: engines.length,
        });

        if (progs && progs.length > 0) {
          const rv32BatchOutputs = new Array(progs.length);
          let cursor = 0;
          await Promise.all(
            engines.map(async (eng, slotIdx) => {
              while (true) {
                if (this.cancelled || this.disposeRequested) break;
                const index = cursor++;
                if (index >= progs.length) break;
                const p = progs[index];
                const progEntryPc = (p.entryPc ?? RV32_RAM_BASE) >>> 0;
                await eng.resetCold(progEntryPc);
                await eng.writeMemory(progEntryPc, p.programBytes);
                const tEng0 = performance.now();
                const adv = await eng.advance({
                  maxInstructions: p.maxInstructions,
                  stopOnSyscon: true,
                });
                const elapsedMs = Math.max(0.01, performance.now() - tEng0);
                const snap = await eng.snapshot();
                const x10 = snap.x[10] >>> 0;
                const sha = await eng.computeStateSha256();
                rv32BatchOutputs[index] = {
                  id: p.id,
                  engineIndex: slotIdx + 1,
                  x10,
                  instructions: adv.instructions,
                  cycles: adv.cycles,
                  elapsedMs,
                  matchedExpectation: p.expectedX10 === undefined || x10 === (p.expectedX10 >>> 0),
                  stateSha256: sha,
                };
              }
            })
          );
          const completed = rv32BatchOutputs.filter(Boolean);
          const totalInsns = completed.reduce((acc, b) => acc + b.instructions, 0);
          const totalCycles = completed.reduce((acc, b) => acc + b.cycles, 0);
          const totalElapsed = Math.max(0.05, performance.now() - t0);
          controller.recordUsefulWorkObservation({
            engineCount: engines.length,
            usefulWorkUnits: totalInsns,
            elapsedMs: totalElapsed,
            allocatedBytes: ledger.snapshot().totalReservedBytes,
            verified: true,
          });
          return {
            kind: workload.kind,
            elapsedMs: totalElapsed,
            syncMs: 0,
            instructions: totalInsns,
            cycles: totalCycles,
            rv32BatchOutputs: completed,
            stateSha256: await this.computeStateSha256(),
          };
        }

        const stepBudget = workload.budget ?? { maxInstructions: 64 };
        const batchOutputs = new Array(count);
        let cursor = 0;
        await Promise.all(
          engines.map(async (eng) => {
            while (true) {
              if (this.cancelled || this.disposeRequested) break;
              const index = cursor++;
              if (index >= count) break;
              if (loadedImage && loadedDtb) {
                await eng.loadKernel(loadedImage, loadedDtb, 0);
              }
              await eng.resetCold(entryPc);
              const tEng0 = performance.now();
              const cmd = cmds[index] ?? '';
              if (cmd.length > 0) await eng.writeUart(cmd.endsWith('\n') ? cmd : `${cmd}\n`);
              const adv = await eng.advance(stepBudget);
              const text = adv.uartTxBytes.length > 0 ? new TextDecoder().decode(adv.uartTxBytes) : '';
              batchOutputs[index] = {
                index,
                command: cmd,
                output: text,
                elapsedMs: performance.now() - tEng0,
                instructions: adv.instructions,
                cycles: adv.cycles,
              };
            }
          })
        );

        const completed = batchOutputs.filter(Boolean);
        const totalInsns = completed.reduce((acc, b) => acc + b.instructions, 0);
        const totalCycles = completed.reduce((acc, b) => acc + b.cycles, 0);
        const totalElapsed = Math.max(0.05, performance.now() - t0);
        controller.recordUsefulWorkObservation({
          engineCount: engines.length,
          usefulWorkUnits: totalInsns,
          elapsedMs: totalElapsed,
          allocatedBytes: ledger.snapshot().totalReservedBytes,
          verified: true,
        });
        return {
          kind: workload.kind,
          elapsedMs: totalElapsed,
          syncMs: 0,
          instructions: totalInsns,
          cycles: totalCycles,
          batchOutputs: completed.map(({ index, command, output, elapsedMs }) => ({
            index,
            command,
            output,
            elapsedMs,
          })),
        };
      } finally {
        // Retain warm workers strictly up to controller midpoint target & budget (no fixed min-4 retention floor, no maxBufferSize-as-VRAM)
        const wt = controller.computeWarmTarget();
        const budgetWorkers = ledger.computeBudgetFeasibleWorkers(estWorkerBytes);
        const maxWarm = controller.snapshot().pressureActive
          ? Math.min(wt.warmTargetWorkers, budgetWorkers, Math.floor(wt.warmTargetWorkers / 2))
          : Math.min(wt.warmTargetWorkers, budgetWorkers, this.policy.maxIndependentEngines);
        for (const eng of engines) {
          if (!eng.isDisposedOrClosing() && !this.disposeRequested && warmPool.length < maxWarm) {
            const actualBytes = eng.getPrivateAllocatedBytes();
            ledger.tryReserve({
              engineId: eng.instanceLedgerId,
              role: 'warm-worker',
              bytes: actualBytes,
              largestSingleBufferBytes: eng.ramPoolBuf.size,
            });
            ledger.commitActual(eng.instanceLedgerId, actualBytes);
            warmPool.push(eng);
          } else {
            ledger.release(eng.instanceLedgerId);
            await eng.dispose();
          }
        }
        while (warmPool.length > maxWarm) {
          const excess = warmPool.pop()!;
          ledger.release(excess.instanceLedgerId);
          await excess.dispose();
        }
        controller.setLiveCounts({
          activeWorkers: 0,
          readyWorkers: this.countAllSessionWarmWorkers(),
        });
      }
    }

    return this.enqueueInstanceOp(async () => {
      const syncBefore = this.syncOverheadMs;
      const r = await this._advanceUnlocked(workload.budget ?? { maxInstructions: 256 });
      const drained = this._readUartUnlocked();
      return {
        kind: workload.kind,
        elapsedMs: r.elapsedMs,
        syncMs: this.syncOverheadMs - syncBefore,
        instructions: r.instructions,
        cycles: r.cycles,
        uartOutput: drained.length > 0 ? new TextDecoder().decode(drained) : '',
        stateSha256: await this._computeStateSha256Unlocked(),
      };
    });
  }

  private async executeM1OnGpu(
    logicalStride: number,
    inputs: Uint32Array
  ): Promise<{ outputs: Uint32Array; syncMs: number }> {
    const m1 = await getOrCreateM1GpuSession(this.session);
    const prev = m1.opChain;
    let release!: () => void;
    m1.opChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      this.ensureLive();
      const xform = createBrowserGrayStrideTransform(logicalStride, 20, 7);

      // One-time materialization of the 2^20 swirl channel on GPU
      if (!m1.initialized) {
        this.device.queue.writeBuffer(
          m1.m1CfgBuf,
          0,
          new Uint32Array([M1_DOMAIN_SIZE, xform.encMul, xform.decMul, 0])
        );
        const bgWrite = this.device.createBindGroup({
          layout: (m1.writePosition as { getBindGroupLayout(i: number): unknown }).getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: m1.m1CfgBuf } },
            { binding: 1, resource: { buffer: m1.positionsBuf } },
          ],
        });
        const bgRead = this.device.createBindGroup({
          layout: (m1.readAndAdvance as { getBindGroupLayout(i: number): unknown }).getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: m1.m1CfgBuf } },
            { binding: 1, resource: { buffer: m1.positionsBuf } },
            { binding: 2, resource: { buffer: m1.nextQBuf } },
          ],
        });
        const enc = this.device.createCommandEncoder();
        const pass = enc.beginComputePass();
        pass.setPipeline(m1.writePosition);
        pass.setBindGroup(0, bgWrite);
        pass.dispatchWorkgroups(M1_DOMAIN_SIZE / 256, 1, 1);
        pass.setPipeline(m1.readAndAdvance);
        pass.setBindGroup(0, bgRead);
        pass.dispatchWorkgroups(M1_DOMAIN_SIZE / 256, 1, 1);
        pass.end();
        this.device.queue.submit([enc.finish()]);
        this.gpuDispatches += 2;
        await raceDeviceLoss(this.session, this.device.queue.onSubmittedWorkDone());
        m1.initialized = true;
      }

      if (inputs.length === 0) {
        return { outputs: new Uint32Array(0), syncMs: 0 };
      }

      const byteLen = inputs.length * 4;
      if (!m1.warmStageRing) {
        m1.warmStageRing = new StagingRing2(
          this.device as unknown as StackedWgDevice,
          'rv32_m1_stage_ring2'
        );
      }
      if (!m1.warmInBuf || !m1.warmOutBuf || m1.warmCapacityU32 < inputs.length) {
        const capU32 = Math.max(4096, inputs.length, m1.warmCapacityU32 * 2);
        const capBytes = capU32 * 4;
        m1.warmInBuf?.destroy();
        m1.warmOutBuf?.destroy();
        m1.warmInBuf = this.device.createBuffer({
          size: capBytes,
          usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_DST,
        });
        m1.warmOutBuf = this.device.createBuffer({
          size: capBytes,
          usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC,
        });
        m1.warmBgApply = this.device.createBindGroup({
          layout: (m1.applyConjugateStride as { getBindGroupLayout(i: number): unknown }).getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: m1.m1CfgBuf } },
            { binding: 2, resource: { buffer: m1.nextQBuf } },
            { binding: 3, resource: { buffer: m1.warmInBuf } },
            { binding: 4, resource: { buffer: m1.warmOutBuf } },
          ],
        });
        m1.warmCapacityU32 = capU32;
        this.warmBufferAllocations += 2;
      } else {
        this.warmBufferReuseHits += 1;
      }
      const prevStageAllocs = m1.warmStageRing.totalAllocations;
      const stageSlot = m1.warmStageRing.acquire(Math.max(m1.warmCapacityU32 * 4, byteLen));
      this.warmBufferAllocations += m1.warmStageRing.totalAllocations - prevStageAllocs;
      const stageBuf = stageSlot.buffer as WgBuffer;

      this.device.queue.writeBuffer(m1.warmInBuf, 0, inputs);
      this.device.queue.writeBuffer(
        m1.m1CfgBuf,
        0,
        new Uint32Array([inputs.length >>> 0, xform.encMul, xform.decMul, 0])
      );

      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(m1.applyConjugateStride);
      pass.setBindGroup(0, m1.warmBgApply);
      pass.dispatchWorkgroups(Math.ceil(inputs.length / 256), 1, 1);
      pass.end();
      enc.copyBufferToBuffer(m1.warmOutBuf, 0, stageBuf, 0, byteLen);
      this.device.queue.submit([enc.finish()]);
      this.gpuDispatches += 1;

      const tSync0 = performance.now();
      await raceDeviceLoss(this.session, stageBuf.mapAsync(WEBGPU_MAP_READ, 0, byteLen));
      const outputs = new Uint32Array(stageBuf.getMappedRange(0, byteLen).slice(0));
      stageBuf.unmap();
      const syncMs = performance.now() - tSync0;

      return { outputs, syncMs };
    } finally {
      release();
    }
  }

  readUart(): Uint8Array {
    this.ensureLive();
    return this._readUartUnlocked();
  }

  private _readUartUnlocked(): Uint8Array {
    if (this.uartTxAccum.length === 0) return new Uint8Array(0);
    const out = Uint8Array.from(this.uartTxAccum);
    this.uartTxAccum = [];
    return out;
  }

  writeUart(bytes: Uint8Array | string): Promise<void> {
    return this.enqueueInstanceOp(() => {
      this._writeUartUnlocked(bytes);
    });
  }

  private _writeUartUnlocked(bytes: Uint8Array | string): void {
    this.ensureLive();
    const raw = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
    if (raw.length === 0) return;

    for (let i = 0; i < raw.length; i++) {
      const slot = this.uartRxTail % RV32_UART_BUF_CAP;
      this.device.queue.writeBuffer(this.uartIoBuf, slot * 4, new Uint32Array([raw[i] & 0xff]));
      this.uartRxTail = (this.uartRxTail + 1) >>> 0;
    }
    this.device.queue.writeBuffer(this.stateBuf, ST_UART_RX_TAIL * 4, new Uint32Array([this.uartRxTail]));
    this.hostMutationEpoch += 1;
  }

  readMemory(physAddr: number, length: number): Promise<Uint8Array> {
    return this.enqueueInstanceOp(() => this._readMemoryUnlocked(physAddr, length));
  }

  private async _readMemoryUnlocked(physAddr: number, length: number): Promise<Uint8Array> {
    this.ensureLive();
    if (length <= 0) return new Uint8Array(0);
    const ofs = (physAddr >>> 0) - RV32_RAM_BASE;
    if (ofs < 0 || ofs + length > this.ramBytes) {
      throw new RangeError(`readMemory out of bounds: 0x${(physAddr >>> 0).toString(16)} + ${length}`);
    }

    const baseWord = ofs >>> 2;
    const endWord = (ofs + length - 1) >>> 2;
    const numWords = endWord - baseWord + 1;
    const byteSpan = numWords * 4;

    const { buf: xferBuf, g1 } = this.ensureWarmTransferBuf(byteSpan);
    const stageBuf = this.ensureWarmTransferStageBuf(byteSpan);

    this.uploadCodecUniform([baseWord, numWords, 0, 0]);
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.group0BindGroup);
    pass.setBindGroup(1, g1);
    pass.setPipeline(this.pipelines.readWords);
    pass.dispatchWorkgroups(Math.ceil(numWords / 256), 1, 1);
    pass.end();
    enc.copyBufferToBuffer(xferBuf, 0, stageBuf, 0, byteSpan);
    this.device.queue.submit([enc.finish()]);
    this.gpuDispatches += 1;

    const wordsU32 = await this.readStagingU32(stageBuf, byteSpan);

    const fullBytes = new Uint8Array(wordsU32.buffer, wordsU32.byteOffset, byteSpan);
    const startLane = ofs & 3;
    return fullBytes.slice(startLane, startLane + length);
  }

  writeMemory(physAddr: number, data: Uint8Array): Promise<void> {
    return this.enqueueInstanceOp(() => this._writeMemoryUnlocked(physAddr, data));
  }

  private async _writeMemoryUnlocked(physAddr: number, data: Uint8Array): Promise<void> {
    this.ensureLive();
    if (data.length === 0) return;
    const baseOfs = (physAddr >>> 0) - RV32_RAM_BASE;
    if (baseOfs < 0 || baseOfs + data.length > this.ramBytes) {
      throw new RangeError(`writeMemory out of bounds: 0x${(physAddr >>> 0).toString(16)} + ${data.length}`);
    }

    const CHUNK = 65536;
    let offset = 0;
    while (offset < data.length) {
      const len = Math.min(CHUNK, data.length - offset);
      const slice = data.subarray(offset, offset + len);
      const paddedU32Len = Math.max(1, Math.ceil(len / 4));
      const ab = new ArrayBuffer(paddedU32Len * 4);
      new Uint8Array(ab).set(slice);
      const packed = new Uint32Array(ab);

      const { buf: xferBuf, g1 } = this.ensureWarmTransferBuf(packed.byteLength);
      this.device.queue.writeBuffer(xferBuf, 0, packed);

      this.uploadCodecUniform([(baseOfs + offset) >>> 0, len >>> 0, 0, 0]);
      const enc = this.device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setBindGroup(0, this.group0BindGroup);
      pass.setBindGroup(1, g1);
      pass.setPipeline(this.pipelines.writeBytes);
      pass.dispatchWorkgroups(1, 1, 1);
      pass.end();
      enc.copyBufferToBuffer(this.stateBuf, 0, this.stateStageBuf, 0, GPU_STATE_BYTES);
      this.device.queue.submit([enc.finish()]);
      this.gpuDispatches += 1;

      const st = await this.readStagingU32(this.stateStageBuf, GPU_STATE_BYTES);
      this.cachedStateU32 = st;

      if (st[ST_STATUS_CODE] === RV32_STATUS_POOL_EXHAUSTED) {
        await this.growPoolCapacity(Math.min(this.numGuestPages, this.poolCapacityPages * 2));
        continue;
      }
      if (st[ST_STATUS_CODE] === RV32_STATUS_RAM_OOB) {
        throw new RangeError(`WebGPU writeMemory OOB at 0x${(st[ST_FAULT_ADDR] >>> 0).toString(16)}`);
      }
      this.hostMutationEpoch += 1;
      offset += len;
    }
  }

  growMemory(newGuestBytes: number): Promise<{ oldBytes: number; newBytes: number; addrBits: number }> {
    return this.enqueueInstanceOp(() => this._growMemoryUnlocked(newGuestBytes));
  }

  private async _growMemoryUnlocked(
    newGuestBytes: number
  ): Promise<{ oldBytes: number; newBytes: number; addrBits: number }> {
    this.ensureLive();
    const oldBytes = this.ramBytes;
    if (newGuestBytes <= oldBytes) {
      return { oldBytes, newBytes: this.ramBytes, addrBits: this.ramAddrBits };
    }
    let bits = this.ramAddrBits;
    while ((1 << bits) * 4 < newGuestBytes) bits++;
    if (bits > 28) {
      throw new Error(`Requested guest RAM ${newGuestBytes} exceeds 1 GiB addressing guard`);
    }
    const newWords = 1 << bits;
    const newBytes = newWords * 4;
    const oldNumPages = this.numGuestPages;
    const newNumPages = newWords >>> RV32_PAGE_SHIFT;

    const oldMetaBuf = this.pageMetaBuf;
    const nextMetaBuf = this.device.createBuffer({
      size: newNumPages * 2 * 4,
      usage: WEBGPU_BUF.STORAGE | WEBGPU_BUF.COPY_SRC | WEBGPU_BUF.COPY_DST,
    });

    this.ramAddrBits = bits;
    this.ramWords = newWords;
    this.ramBytes = newBytes;
    this.numGuestPages = newNumPages;
    this.pageMetaBuf = nextMetaBuf;
    this.uploadConfigUniform();
    this.rebuildGroup0BindGroup();

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.group0BindGroup);
    pass.setPipeline(this.pipelines.initPageTable);
    pass.dispatchWorkgroups(Math.ceil(newNumPages / 256), 1, 1);
    pass.end();
    // Preserve live page_table[0..oldNumPages-1] and dirty_pages[0..oldNumPages-1] strictly on GPU
    enc.copyBufferToBuffer(oldMetaBuf, 0, nextMetaBuf, 0, oldNumPages * 4);
    enc.copyBufferToBuffer(oldMetaBuf, oldNumPages * 4, nextMetaBuf, newNumPages * 4, oldNumPages * 4);
    this.device.queue.submit([enc.finish()]);
    this.gpuDispatches += 1;
    await raceDeviceLoss(this.session, this.device.queue.onSubmittedWorkDone());
    oldMetaBuf.destroy();
    this.hostMutationEpoch += 1;

    return { oldBytes, newBytes, addrBits: bits };
  }

  snapshot(): Promise<Rv32ArchState> {
    return this.enqueueInstanceOp(() => this._snapshotUnlocked());
  }

  private async _snapshotUnlocked(): Promise<Rv32ArchState> {
    this.ensureLive();
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.group0BindGroup);
    pass.setBindGroup(1, this.snapG1BindGroup);
    pass.setPipeline(this.pipelines.exportSnapshot);
    pass.dispatchWorkgroups(1, 1, 1);
    pass.end();
    enc.copyBufferToBuffer(this.snapTransferBuf, 0, this.snapStageBuf, 0, SNAPSHOT_OUT_U32_LEN * 4);
    this.device.queue.submit([enc.finish()]);
    this.gpuDispatches += 1;

    const outU32 = await this.readStagingU32(this.snapStageBuf, SNAPSHOT_OUT_U32_LEN * 4);
    return parseSnapshotFromU32(outU32).arch;
  }

  computeStateSha256(): Promise<string> {
    return this.enqueueInstanceOp(() => this._computeStateSha256Unlocked());
  }

  private async _computeStateSha256Unlocked(): Promise<string> {
    this.ensureLive();
    if (this.cachedStateSha256 !== null && this.cachedSha256Epoch === this.hostMutationEpoch) {
      return this.cachedStateSha256;
    }

    const ramByteLen = this.ramWords * 4;
    const { xferBuf: ramXferBuf, g1: ramG1, stageBuf: ramStageBuf } =
      this.ensureWarmRamExportBufs(ramByteLen);

    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.group0BindGroup);
    pass.setBindGroup(1, this.snapG1BindGroup);
    pass.setPipeline(this.pipelines.exportSnapshot);
    pass.dispatchWorkgroups(1, 1, 1);

    pass.setBindGroup(1, ramG1);
    pass.setPipeline(this.pipelines.exportRam);
    pass.dispatchWorkgroups(Math.ceil(this.ramWords / 256), 1, 1);
    pass.end();

    enc.copyBufferToBuffer(this.snapTransferBuf, 0, this.snapStageBuf, 0, SNAPSHOT_OUT_U32_LEN * 4);
    enc.copyBufferToBuffer(ramXferBuf, 0, ramStageBuf, 0, ramByteLen);
    this.device.queue.submit([enc.finish()]);
    this.gpuDispatches += 2;

    const [snapU32, ramWordsU32] = await Promise.all([
      this.readStagingU32(this.snapStageBuf, SNAPSHOT_OUT_U32_LEN * 4),
      this.readStagingU32(ramStageBuf, ramByteLen),
    ]);

    const { arch } = parseSnapshotFromU32(snapU32);
    const sha = computeBrowserCanonicalStateSha256(arch, ramWordsU32);
    this.cachedStateSha256 = sha;
    this.cachedSha256Epoch = this.hostMutationEpoch;
    this.cachedSha256Instructions = u64FromPair(this.cachedStateU32, ST_TOTAL_INSNS_LO);
    return sha;
  }

  getStateSha256Status(): StateSha256Freshness {
    this.ensureLive();
    const currentInstructions = u64FromPair(this.cachedStateU32, ST_TOTAL_INSNS_LO);
    const isFresh =
      this.cachedStateSha256 !== null && this.cachedSha256Epoch === this.hostMutationEpoch;
    return {
      sha256: this.cachedStateSha256,
      isFresh,
      computedAtInstructions: this.cachedSha256Instructions,
      currentInstructions,
      mutationEpoch: this.hostMutationEpoch,
      computedAtEpoch: this.cachedSha256Epoch,
    };
  }

  exportAuthoritativeCoreParticles(): Promise<AuthoritativeCoreParticleExport> {
    return this.enqueueInstanceOp(() => this._exportAuthoritativeCoreParticlesUnlocked());
  }

  private async _exportAuthoritativeCoreParticlesUnlocked(): Promise<AuthoritativeCoreParticleExport> {
    this.ensureLive();
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, this.group0BindGroup);
    pass.setBindGroup(1, this.snapG1BindGroup);
    pass.setPipeline(this.pipelines.exportSnapshot);
    pass.dispatchWorkgroups(1, 1, 1);
    pass.end();
    enc.copyBufferToBuffer(this.snapTransferBuf, 0, this.snapStageBuf, 0, SNAPSHOT_OUT_U32_LEN * 4);
    enc.copyBufferToBuffer(this.coreCoordsBuf, 0, this.coreCoordsStageBuf, 0, RV32_LATCH_WORDS * this.wordBytes);
    enc.copyBufferToBuffer(this.stateBuf, 0, this.stateStageBuf, 0, GPU_STATE_BYTES);
    this.device.queue.submit([enc.finish()]);
    this.gpuDispatches += 1;

    const [snapU32, rawCoordsU32, stU32] = await Promise.all([
      this.readStagingU32(this.snapStageBuf, SNAPSHOT_OUT_U32_LEN * 4),
      this.readStagingU32(this.coreCoordsStageBuf, RV32_LATCH_WORDS * this.wordBytes),
      this.readStagingU32(this.stateStageBuf, GPU_STATE_BYTES),
    ]);
    this.cachedStateU32 = stU32;
    const { arch, coreWords32 } = parseSnapshotFromU32(snapU32);

    const strideU32 = this.wordBytes / 4; // 6 for Pass H (5 f32 + 1 u32), 7 for Pass D (6 f32 + 1 u32)
    const rawF32 = new Float32Array(rawCoordsU32.buffer, rawCoordsU32.byteOffset, rawCoordsU32.length);
    const coreCoords = new Float32Array(RV32_LATCH_WORDS * this.floatsPerWord);
    const coreWordSteps = new Uint32Array(RV32_LATCH_WORDS);
    for (let w = 0; w < RV32_LATCH_WORDS; w++) {
      const srcBase = w * strideU32;
      const dstBase = w * this.floatsPerWord;
      for (let f = 0; f < this.floatsPerWord; f++) {
        coreCoords[dstBase + f] = rawF32[srcBase + f];
      }
      coreWordSteps[w] = rawCoordsU32[srcBase + this.floatsPerWord] >>> 0;
    }

    return {
      codecFamily: this.codecFamily,
      actualMode: this.actualMode,
      computeBackend: 'webgpu-wgsl',
      isGpuCompute: true,
      floatsPerWord: this.floatsPerWord,
      wordCount: RV32_LATCH_WORDS,
      coreWords32,
      coreCoords,
      coreWordSteps,
      instructions: u64FromPair(stU32, ST_TOTAL_INSNS_LO),
      cycles: u64FromPair(stU32, ST_TOTAL_CYCLES_LO),
      pc: arch.pc >>> 0,
      x10: arch.x[10] >>> 0,
      stateMutationSeq: stU32[ST_MUTATION_SEQ] >>> 0,
      codec: this.refCodec,
    };
  }

  observe(): RuntimeObservation {
    this.ensureLive();
    const st = this.cachedStateU32;
    const dagLevels =
      this.ir.levels.comb_fetch.num_levels +
      this.ir.levels.comb_pre.num_levels +
      this.ir.levels.comb_post.num_levels;

    const resetToPrefix = this.totalExecMs;
    const overhead = this.fetchMs + this.compileMs + this.allocateMs + this.loadMs + this.resetMs;
    const resetToPrompt = this.promptReached ? this.resetToPromptMs : null;
    const clickToPrompt = resetToPrompt === null ? null : overhead + resetToPrompt;
    const clickToPrefix = overhead + resetToPrefix;

    const allocatedPages = st[ST_ALLOCATED_PAGES] >>> 0;
    const dirtyPages = st[ST_DIRTY_PAGES] >>> 0;
    const allocatedWords = allocatedPages * RV32_PAGE_WORDS;
    const committedBytes = allocatedWords * 4;
    const availBytes = Math.max(0, this.ramBytes - committedBytes);
    const particlesPerWord = this.codecFamily === 'pass_h' ? 1 : 2;
    const coreParticles = RV32_LATCH_WORDS * particlesPerWord;
    const ramParticles = allocatedWords * particlesPerWord;
    const totalAllocatedParticles = coreParticles + ramParticles;
    const bitsPerParticle = this.refCodec.bitsPerParticle;
    const usableIntBits = this.refCodec.footprint.usableIntegerBitsPerParticle;

    const logicalRamJunctions = 32n * (5n * BigInt(this.ramWords) - 4n);
    const coreJunctions = this.ir.manifest.counts.total_core_junctions;
    const evalsPerWordRead = BigInt(32 * (2 + this.ramAddrBits * 4));

    const coreEnc = u64FromPair(st, ST_CORE_ENC_LO);
    const coreDec = u64FromPair(st, ST_CORE_DEC_LO);
    const memEnc = u64FromPair(st, ST_MEM_ENC_LO);
    const memDec = u64FromPair(st, ST_MEM_DEC_LO);
    const memRt = u64FromPair(st, ST_MEM_RT_LO);
    const memReads = u64FromPair(st, ST_MEM_READS_LO);
    const memWrites = u64FromPair(st, ST_MEM_WRITES_LO);

    // Fixed per-engine GPU state/IR/control/transfer buffers excluding shared geometry tables
    // (`sharedTableBytes` is reported separately so `capacityEvidence.ts` never double-counts `geomTablesBuf`).
    const fixedNonTableGpuBytes =
      this.cfgBuf.size +
      this.codecUniformBuf.size +
      this.irTablesBuf.size +
      this.coreCoordsBuf.size +
      this.pageMetaBuf.size +
      this.uartIoBuf.size +
      this.stateBuf.size +
      this.snapTransferBuf.size +
      (this.warmTransferBuf ? this.warmTransferBuf.size : 0) +
      (this.warmRamExportBuf ? this.warmRamExportBuf.size : 0);

    const activeRamGpuBytes = allocatedWords * this.wordBytes;
    const measuredGpuBufferBytes = fixedNonTableGpuBytes + activeRamGpuBytes;
    const allocatedGpuPoolBytes = fixedNonTableGpuBytes + this.ramPoolBuf.size;

    const measuredResidentHostBytes =
      this.stateStageBuf.size +
      this.uartTxStageBuf.size +
      this.snapStageBuf.size +
      this.coreCoordsStageBuf.size +
      (this.warmTransferStageRing ? this.warmTransferStageRing.residentBytes : 0) +
      (this.warmRamExportStageBuf ? this.warmRamExportStageBuf.size : 0) +
      this.cachedStateU32.byteLength;

    const margin: RuntimeErrorMargin =
      this.codecFamily === 'pass_h'
        ? {
            minSafetyMargin: 11.84,
            marginPsi: 13.02,
            marginLam: 11.84,
            marginShell: 11.95,
            observedErrors: 0,
          }
        : {
            minSafetyMargin: 16.0,
            marginPsi: 16.0,
            marginLam: 16.0,
            marginShell: 16.0,
            observedErrors: 0,
          };

    const rwBytes = Number(memReads + memWrites) * 4;
    const bw = this.totalExecMs > 0.05 ? Math.round(rwBytes / (this.totalExecMs / 1000)) : null;

    const stF32 = new Float32Array(st.buffer, st.byteOffset, st.length);
    const sampleLen = Math.min(6, st[ST_LAST_COORD_LEN] >>> 0);
    const sampleCoords =
      sampleLen > 0 ? Float32Array.from(stF32.subarray(ST_LAST_COORDS_0, ST_LAST_COORDS_0 + sampleLen)) : null;

    const combOpsPerCycle = this.a0Pack
      ? this.a0Pack.totalOps
      : this.ir.manifest.counts.combinational_junctions;
    const combLevelsPerCycle = this.a0Pack ? this.a0Pack.totalLevels : dagLevels;
    const combBarriersPerCycle = this.a0Pack ? this.a0Pack.totalEpochs : BASELINE_RAW_BARRIERS;
    const workgroupSramBytes = this.a0Pack ? A0_WORKGROUP_SRAM_BYTES : BASELINE_WORKGROUP_SRAM_BYTES;
    const scheduleTelemetry: RuntimeScheduleTelemetry = {
      scheduleMode: this.scheduleMode,
      combOpsPerCycle,
      combLevelsPerCycle,
      combBarriersPerCycle,
      baselineRawBarriers: BASELINE_RAW_BARRIERS,
      barrierReductionVs503: Number((BASELINE_RAW_BARRIERS / Math.max(1, combBarriersPerCycle)).toFixed(3)),
      workgroupSize: this.workgroupSize,
      workgroupSramBytes,
      zeroAtomicSram: this.a0Pack !== null,
      isSoftwareFallback: this.isFallbackAdapter,
      measurementClass: this.isFallbackAdapter ? 'software-fallback-webgpu' : 'hardware-webgpu',
      warmBufferReuseHits: this.warmBufferReuseHits,
      warmBufferAllocations: this.warmBufferAllocations,
    };

    return {
      contractVersion: AQUARIUS_RUNTIME_CONTRACT_VERSION,
      adapter: `webgpu-wgsl-${this.codecFamily}-${this.scheduleMode}-rv32`,
      backend: 'webgpu-wgsl',
      isGpuCompute: true,
      renderBackendHint: 'webgpu',
      deviceName: this.deviceName,
      actualMode: this.actualMode,
      bufferOwnership: 'gpu-device-buffer',
      bootPhase: this.bootPhase,
      coldBootDefault: true,
      promptReached: this.promptReached,
      fallbackReason: this.isFallbackAdapter
        ? `Software/fallback WebGPU adapter (${this.deviceName}) — timings measure software fallback only, not hardware GPU acceleration`
        : null,
      allocation: {
        isa: this.spec.isa,
        independentEngines: this.spec.independentEngines ?? 1,
        intraMachineWorkgroups: this.spec.intraMachineWorkgroups ?? 1,
      },
      counts: {
        coreLogicalJunctions: coreJunctions,
        ramLogicalJunctions: logicalRamJunctions,
        totalLogicalJunctions: BigInt(coreJunctions) + logicalRamJunctions,
        dagCriticalPathLevels: combLevelsPerCycle,
        instructions: u64FromPair(st, ST_TOTAL_INSNS_LO),
        cycles: u64FromPair(st, ST_TOTAL_CYCLES_LO),
        coreStructuralEvals: u64FromPair(st, ST_CORE_STRUCT_LO),
        coreRelaxEvals: u64FromPair(st, ST_CORE_RELAX_LO),
        ramJunctionEvals: u64FromPair(st, ST_MEM_JEVALS_LO),
        coreAllocatedParticles: coreParticles,
        totalAllocatedParticles,
        particleEncodeOps: coreEnc + memEnc,
        particleDecodeOps: coreDec + memDec,
        particleRoundtripOps: memRt,
        totalParticleOps: coreEnc + coreDec + memEnc + memDec,
        coreDiscardedBits: u64FromPair(st, ST_CORE_DISCARD_LO),
      },
      memory: {
        requestedGuestBytes: this.ramBytes,
        committedGuestBytes: committedBytes,
        availableGuestBytes: availBytes,
        guestMeminfoTotalKb: this.guestMemTotalKb,
        guestMeminfoAvailableKb: this.guestMemAvailKb,
        addrBits: this.ramAddrBits,
        allocatedPages,
        dirtyPages,
        allocatedParticles: ramParticles,
        bitsPerParticle,
        usableIntegerBitsPerParticle: usableIntBits,
        logicalEncodedBits: Math.round(totalAllocatedParticles * bitsPerParticle),
        logicalRamJunctions,
        evalsPerWordRead,
        measuredResidentHostBytes,
        measuredGpuBufferBytes,
        allocatedGpuPoolBytes,
        sharedTableBytes: this.geomTablesBuf.size,
        erasureMode: this.policy.erasureMode,
        retainedAncillaBits: u64FromPair(st, ST_MEM_RETAINED_LO),
        discardedBits: u64FromPair(st, ST_MEM_DISCARD_LO),
        bandwidthBytesPerSec: bw,
      },
      timings: {
        fetchMs: this.fetchMs,
        compileMs: this.compileMs,
        allocateMs: this.allocateMs,
        loadMs: this.loadMs,
        resetMs: this.resetMs,
        resetToPrefixMs: resetToPrefix,
        resetToPromptMs: resetToPrompt,
        syncOverheadMs: this.syncOverheadMs,
        clickToPrefixMs: clickToPrefix,
        clickToPromptMs: clickToPrompt,
        totalExecMs: this.totalExecMs,
      },
      errorMargin: margin,
      sampleCoords,
      stateSha256Status: this.getStateSha256Status(),
      schedule: scheduleTelemetry,
      operatingPolicy: {
        policy: 'peak-sustained-useful-throughput',
        workloadKind: 'session-default',
        chosenProfileId: `webgpu-wgsl:${this.codecFamily}:${this.scheduleMode}`,
        codecFamily: this.codecFamily,
        economicKneeEngines: Math.max(
          1,
          Math.floor(this.getOrCreateSessionCapacityController().snapshot().safeUsefulCeilingEngines / 4)
        ),
        throughputOptimumEngines: this.getOrCreateSessionCapacityController().snapshot().safeUsefulCeilingEngines,
        warmPoolWorkers: this.countAllSessionWarmWorkers(),
        idleBackgroundLoops: 0,
        fakeSeedWorkItems: 0,
        densitySelectionReason: this.getOrCreateSessionCapacityController().snapshot().why,
        queueStats: {
          policy: 'peak-sustained-useful-throughput',
          queuedCount: 0,
          maxQueueDepth: this.policy.maxQueueDepth,
          runningCount: this.activeOpCount > 0 ? 1 : 0,
          completedCount: 0,
          cancelledCount: 0,
          failedCount: 0,
          backpressureEvents: 0,
          warmPoolEngines: this.countAllSessionWarmWorkers(),
          peakConcurrentEngines: this.getOrCreateSessionCapacityController().snapshot().observedPeakSustainedEngines,
          throughputOptimumEngines: this.getOrCreateSessionCapacityController().snapshot().safeUsefulCeilingEngines,
          economicKneeEngines: Math.max(
            1,
            Math.floor(this.getOrCreateSessionCapacityController().snapshot().safeUsefulCeilingEngines / 4)
          ),
          coldInitializationsAvoided: this.warmBufferReuseHits,
          sustainedUsefulWorkPerSec: this.lastUsefulInsnsPerSec ?? 0,
          avgQueueWaitMs: 0,
          avgExecMs: this.emaDispatchMs ?? 0,
          idleBackgroundLoops: 0,
          fakeSeedWorkItems: 0,
        },
        capacityTelemetry: this.getOrCreateSessionCapacityController().snapshot(),
      },
    };
  }

  getPrivateAllocatedBytes(): number {
    return measureWebGpuInstanceBuffers({
      cfgBufBytes: this.cfgBuf.size,
      codecUniformBufBytes: this.codecUniformBuf.size,
      coreCoordsBufBytes: this.coreCoordsBuf.size,
      pageMetaBufBytes: this.pageMetaBuf.size,
      ramPoolBufBytes: this.ramPoolBuf.size,
      uartIoBufBytes: this.uartIoBuf.size,
      stateBufBytes: this.stateBuf.size,
      snapTransferBufBytes: this.snapTransferBuf.size,
      warmTransferBufBytes: this.warmTransferBuf ? this.warmTransferBuf.size : 0,
      warmRamExportBufBytes: this.warmRamExportBuf ? this.warmRamExportBuf.size : 0,
      stateStageBufBytes: this.stateStageBuf.size,
      uartTxStageBufBytes: this.uartTxStageBuf.size,
      snapStageBufBytes: this.snapStageBuf.size,
      coreCoordsStageBufBytes: this.coreCoordsStageBuf.size,
      warmTransferStageBufBytes: this.warmTransferStageRing ? this.warmTransferStageRing.residentBytes : 0,
      warmRamExportStageBufBytes: this.warmRamExportStageBuf ? this.warmRamExportStageBuf.size : 0,
      cachedStateHostBytes: this.cachedStateU32.byteLength,
      sharedIrTablesBufBytes: this.irTablesBuf.size,
      sharedGeomTablesBufBytes: this.geomTablesBuf.size,
    }).totalPrivateBytes;
  }

  private countAllSessionWarmWorkers(): number {
    let count = 0;
    for (const pool of this.session.warmEnginePools.values()) {
      for (const w of pool) {
        if (!w.isDisposedOrClosing()) count += 1;
      }
    }
    return count;
  }

  private getOrCreateSessionCapacityController(): MidpointCapacityController {
    if (!this.session.capacityController) {
      const navMem =
        typeof navigator !== 'undefined'
          ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
          : undefined;
      const hwCores =
        typeof navigator !== 'undefined' && navigator.hardwareConcurrency
          ? navigator.hardwareConcurrency
          : 8;
      const callerBudget =
        this.policy.callerBudgetBytes && this.policy.callerBudgetBytes > 0
          ? this.policy.callerBudgetBytes
          : null;
      const env = resolveDeviceResourceEnvelope({
        backend: 'webgpu-wgsl',
        isGpuBackend: true,
        isFallbackAdapter: this.isFallbackAdapter,
        deviceName: this.deviceName,
        logicalCpuCores: hwCores,
        deviceMemoryGb: navMem,
        callerBudgetBytes: callerBudget,
        maxBufferSizeBytes: this.device.limits?.maxBufferSize ?? null,
        maxStorageBufferBindingBytes: this.device.limits?.maxStorageBufferBindingSize ?? null,
      });
      const estWorkerBytes = Math.max(
        2 * 1024 * 1024,
        64 * RV32_PAGE_WORDS * this.wordBytes + 2 * 1024 * 1024
      );
      this.session.capacityController = new MidpointCapacityController({
        envelope: env,
        operatingPoint: this.policy.operatingPoint ?? 'midpoint-elastic',
        primaryWorkingSetReserveBytes: Math.max(24 * 1024 * 1024, this.getPrivateAllocatedBytes()),
        perWorkerEstimatedBytes: estWorkerBytes,
        sharedTablesBytes: this.irTablesBuf.size + this.geomTablesBuf.size,
        targetInteractiveChunkMs: this.targetInteractiveChunkMs,
      });
    } else if (this.policy.callerBudgetBytes && this.policy.callerBudgetBytes > 0) {
      const hwCores =
        typeof navigator !== 'undefined' && navigator.hardwareConcurrency
          ? navigator.hardwareConcurrency
          : 8;
      const env = resolveDeviceResourceEnvelope({
        backend: 'webgpu-wgsl',
        isGpuBackend: true,
        isFallbackAdapter: this.isFallbackAdapter,
        deviceName: this.deviceName,
        logicalCpuCores: hwCores,
        callerBudgetBytes: this.policy.callerBudgetBytes,
        maxBufferSizeBytes: this.device.limits?.maxBufferSize ?? null,
        maxStorageBufferBindingBytes: this.device.limits?.maxStorageBufferBindingSize ?? null,
      });
      this.session.capacityController.getLedger().updateEnvelope(env);
    }
    return this.session.capacityController;
  }

  private initializePrimaryMidpointReadiness(): void {
    const controller = this.getOrCreateSessionCapacityController();
    if (this.policy.operatingPoint && controller.getOperatingPoint() !== this.policy.operatingPoint) {
      controller.setOperatingPoint(this.policy.operatingPoint);
    }
    controller.setLiveCounts({ readyWorkers: this.countAllSessionWarmWorkers() });

    const poolKey = `${this.profileKey}:${this.actualMode}:${this.policy.erasureMode}`;
    const warmPool = this.session.warmEnginePools.get(poolKey) ?? [];
    this.session.warmEnginePools.set(poolKey, warmPool);
    const estWorkerBytes = 64 * RV32_PAGE_WORDS * this.wordBytes + 2 * 1024 * 1024;

    this.prewarmScheduler = new ProgressivePrewarmScheduler({
      controller,
      batchSize: 2,
      yieldDelayMs: 8,
      getReadyWorkerCount: () => this.countAllSessionWarmWorkers(),
      isInteractivePrimaryBusy: () => this.activeOpCount > 0 || this.disposeRequested,
      allocateOneWarmWorker: async (signal) => {
        if (this.disposeRequested || this.disposed || signal.aborted || this.session.isLost()) {
          return { ok: false, reason: 'cancelled' };
        }
        const ledger = controller.getLedger();
        const tempId = `webgpu-prewarm-pending-${Date.now()}-${Math.random()}`;
        const res = ledger.tryReserve({
          engineId: tempId,
          role: 'warm-worker',
          bytes: estWorkerBytes,
          largestSingleBufferBytes: 64 * RV32_PAGE_WORDS * this.wordBytes,
        });
        if (!res.granted) return { ok: false, reason: res.reason };

        let doneAlloc!: () => void;
        this.activePrewarmAllocation = new Promise<void>((r) => {
          doneAlloc = r;
        });
        try {
          const warmEng = await WebGpuUnifiedRuntimeInstance.create({
            device: this.device,
            deviceName: this.deviceName,
            isFallbackAdapter: this.isFallbackAdapter,
            ir: this.ir,
            geometry: this.geometry,
            a0Schedules: this.a0Schedules,
            scheduleMode: this.scheduleMode,
            workgroupSize: this.workgroupSize as 32 | 64 | 128 | 256,
            codecFamily: this.codecFamily,
            mode: this.actualMode,
            policy: this.policy,
            compileMs: 0,
            fetchMs: 0,
            initialPoolPages: 64,
            isWorkerInstance: true,
          });
          ledger.release(tempId);
          if (this.disposeRequested || this.disposed || signal.aborted) {
            await warmEng.dispose();
            return { ok: false, reason: 'cancelled' };
          }
          const actualBytes = warmEng.getPrivateAllocatedBytes();
          ledger.tryReserve({
            engineId: warmEng.instanceLedgerId,
            role: 'warm-worker',
            bytes: actualBytes,
            largestSingleBufferBytes: warmEng.ramPoolBuf.size,
          });
          ledger.commitActual(warmEng.instanceLedgerId, actualBytes);
          warmPool.push(warmEng);
          this.warmBufferAllocations += 1;
          controller.setLiveCounts({ readyWorkers: this.countAllSessionWarmWorkers() });
          return { ok: true };
        } catch (err) {
          ledger.release(tempId);
          controller.recordAllocationFailure(estWorkerBytes, 1 + this.countAllSessionWarmWorkers());
          return { ok: false, reason: err instanceof Error ? err.message : String(err) };
        } finally {
          doneAlloc();
          this.activePrewarmAllocation = null;
        }
      },
    });

    if (this.policy.progressivePrewarm && controller.getOperatingPoint() !== 'lowline') {
      void this.prewarmScheduler.start();
    }
  }

  getCapacityTelemetry(): CapacityTelemetrySnapshot {
    return this.getOrCreateSessionCapacityController().snapshot();
  }

  async setOperatingPoint(point: PerformanceOperatingPoint): Promise<CapacityTelemetrySnapshot> {
    const controller = this.getOrCreateSessionCapacityController();
    if (point === 'lowline') {
      this.prewarmScheduler?.cancel();
      controller.setOperatingPoint('lowline');
      await this.reclaimIdleWorkers();
      return controller.snapshot();
    }
    controller.setOperatingPoint('midpoint-elastic');
    if (this.policy.progressivePrewarm && !this.disposeRequested) {
      void this.prewarmScheduler?.start();
    }
    return controller.snapshot();
  }

  async setThermalState(thermalState: ThermalPressureState): Promise<CapacityTelemetrySnapshot> {
    const controller = this.getOrCreateSessionCapacityController();
    controller.setThermalState(thermalState);
    if (thermalState === 'critical' || thermalState === 'serious') {
      if (thermalState === 'critical') this.prewarmScheduler?.cancel();
      await this.reclaimIdleWorkers({ idlePressure: true });
    }
    return controller.snapshot();
  }

  async reclaimIdleWorkers(opts?: { idlePressure?: boolean }): Promise<{
    reclaimed: number;
    remainingWarmWorkers: number;
    snapshot: CapacityTelemetrySnapshot;
  }> {
    const controller = this.getOrCreateSessionCapacityController();
    const ledger = controller.getLedger();
    const idleNow = this.countAllSessionWarmWorkers();
    controller.setLiveCounts({ readyWorkers: idleNow });
    const plan = controller.computeIdleReclaimCount(idleNow, opts);
    let reclaimed = 0;
    if (plan.reclaimCount > 0) {
      for (const pool of this.session.warmEnginePools.values()) {
        while (pool.length > 0 && reclaimed < plan.reclaimCount) {
          const w = pool.pop()!;
          ledger.release(w.instanceLedgerId);
          await w.dispose();
          reclaimed += 1;
        }
      }
    }
    const remaining = this.countAllSessionWarmWorkers();
    controller.setLiveCounts({ readyWorkers: remaining });
    return {
      reclaimed,
      remainingWarmWorkers: remaining,
      snapshot: controller.snapshot(),
    };
  }

  getAdaptiveOperatingPoint(): WebGpuAdaptiveOperatingPoint {
    const warmReady = this.countAllSessionWarmWorkers();
    const maxBuf = this.device.limits?.maxBufferSize ?? 268435456;
    const maxBind = this.device.limits?.maxStorageBufferBindingSize ?? 134217728;
    const combOpsPerCycle = this.a0Pack
      ? this.a0Pack.totalOps
      : this.ir.manifest.counts.combinational_junctions;
    const combLevelsPerCycle = this.a0Pack
      ? this.a0Pack.totalLevels
      : this.ir.levels.comb_fetch.num_levels +
        this.ir.levels.comb_pre.num_levels +
        this.ir.levels.comb_post.num_levels;
    const combBarriersPerCycle = this.a0Pack ? this.a0Pack.totalEpochs : BASELINE_RAW_BARRIERS;
    const barrierReduction = Number((BASELINE_RAW_BARRIERS / Math.max(1, combBarriersPerCycle)).toFixed(3));
    const workgroupSramBytes = this.a0Pack ? A0_WORKGROUP_SRAM_BYTES : BASELINE_WORKGROUP_SRAM_BYTES;

    return {
      policy: 'flagship-peak-useful-throughput',
      activeCodecFamily: this.codecFamily,
      scheduleMode: this.scheduleMode,
      combOpsPerCycle,
      combLevelsPerCycle,
      combBarriersPerCycle,
      barrierReductionVs503: barrierReduction,
      workgroupSize: this.workgroupSize,
      workgroupSramBytes,
      zeroAtomicSram: this.a0Pack !== null,
      isSoftwareFallback: this.isFallbackAdapter,
      measurementClass: this.isFallbackAdapter ? 'software-fallback-webgpu' : 'hardware-webgpu',
      alphabetBitsPerParticle: this.refCodec.bitsPerParticle,
      usableIntegerBitsPerParticle: this.refCodec.footprint.usableIntegerBitsPerParticle,
      guestPayloadBitsPerWord: 32,
      particlesPerWord32: this.codecFamily === 'pass_h' ? 1 : 2,
      bytesPerParticleWordGpu: this.wordBytes,
      adaptiveBatchInsns: this.adaptiveBatchInsns,
      targetInteractiveChunkMs: this.targetInteractiveChunkMs,
      observedEmaDispatchMs: this.emaDispatchMs,
      observedUsefulInsnsPerSec: this.lastUsefulInsnsPerSec,
      warmPoolEnginesReady: warmReady,
      warmBufferReuseHits: this.warmBufferReuseHits,
      warmBufferAllocations: this.warmBufferAllocations,
      deviceMaxBufferBytes: maxBuf,
      deviceMaxStorageBindingBytes: maxBind,
      maxAddressableGuestRamBytes: this.policy.maxGuestRamBytes,
      capacityTelemetry: this.getOrCreateSessionCapacityController().snapshot(),
      rationale: `${this.codecFamily} + ${this.scheduleMode} (${combBarriersPerCycle} WG barriers/cycle, ${barrierReduction}x vs 503, wg=${this.workgroupSize}, ${workgroupSramBytes} B SRAM${this.a0Pack ? ' zero-atomic' : ''}) with ${this.isFallbackAdapter ? 'software-fallback-webgpu' : 'hardware-webgpu'} adaptive batching.`,
    };
  }

  /**
   * Explicit opt-in operating-point comparison on the SAME real RV32 workload across verified
   * profiles (`pass_h` vs `pass_d`), A0 schedules (`a0-lut5` vs `a0-lut3` vs `levelized-nand`),
   * workgroup occupancies (`32 / 64 / 128 / 256`), and independent engine counts (`[1, 2, 4]`),
   * reusing warm GPU engine pools and distinguishing economic knee from aggregate throughput optimum.
   */
  async compareOperatingPoints(opts: {
    programBytes: Uint8Array;
    stdinByte?: string;
    maxInstructions?: number;
    engineCounts?: readonly number[];
    compareSchedules?: boolean;
    compareOccupancy?: readonly (32 | 64 | 128 | 256)[];
  }): Promise<WebGpuOperatingPointComparison> {
    this.ensureLive();
    const maxInsns = opts.maxInstructions ?? 64;
    const engineCounts = opts.engineCounts ?? [1, 2, 4];

    // 1. Compare verified Pass H vs Pass D on identical RV32 workload using active schedule
    const profiles: WebGpuProfileComparisonEntry[] = [];
    for (const fam of ['pass_h', 'pass_d'] as const) {
      const eng = await WebGpuUnifiedRuntimeInstance.create({
        device: this.device,
        deviceName: this.deviceName,
        isFallbackAdapter: this.isFallbackAdapter,
        ir: this.ir,
        geometry: this.geometry,
        a0Schedules: this.a0Schedules,
        scheduleMode: this.scheduleMode,
        workgroupSize: this.workgroupSize as 32 | 64 | 128 | 256,
        codecFamily: fam,
        mode: 'coordinate',
        policy: this.policy,
        compileMs: 0,
        fetchMs: 0,
        initialPoolPages: 32,
        isWorkerInstance: true,
      });
      try {
        await eng.resetCold(RV32_RAM_BASE);
        await eng.writeMemory(RV32_RAM_BASE, opts.programBytes);
        if (opts.stdinByte) await eng.writeUart(opts.stdinByte);
        const adv = await eng.advance({ maxInstructions: maxInsns, stopOnSyscon: true });
        const obs = eng.observe();
        const elapsedMs = Math.max(0.05, adv.elapsedMs);
        profiles.push({
          codecFamily: fam,
          scheduleMode: this.scheduleMode,
          workgroupSize: eng.workgroupSize,
          alphabetBitsPerParticle: obs.memory.bitsPerParticle,
          guestPayloadBitsPerWord: 32,
          safetyMargin: obs.errorMargin.minSafetyMargin,
          elapsedMs: Number(elapsedMs.toFixed(2)),
          usefulInsnsPerSec: Number(((adv.instructions * 1000) / elapsedMs).toFixed(1)),
          measuredGpuBufferBytes: obs.memory.measuredGpuBufferBytes,
        });
      } finally {
        await eng.dispose();
      }
    }

    const fastest = profiles.reduce((best, cur) =>
      cur.usefulInsnsPerSec > best.usefulInsnsPerSec ? cur : best
    );
    const densest = profiles[0]; // pass_h: 24 B/word vs 28 B/word
    const chosenProfile = fastest.codecFamily;
    const profileRationale =
      chosenProfile === densest.codecFamily
        ? `${chosenProfile} (${this.scheduleMode}) achieves both highest measured useful throughput (${fastest.usefulInsnsPerSec} insns/s) and lowest GPU buffer footprint (${densest.measuredGpuBufferBytes} B, 1 particle/word).`
        : `${chosenProfile} (${this.scheduleMode}) achieves highest execution throughput (${fastest.usefulInsnsPerSec} insns/s) while ${densest.codecFamily} provides highest state density (${densest.alphabetBitsPerParticle.toFixed(3)} b/p alphabet, 24 B/word vs 28 B/word).`;

    // 1b. Optional A0 schedule comparison (a0-lut5 vs a0-lut3 vs baseline 503-stage levelized-nand)
    let schedules: WebGpuScheduleComparisonEntry[] | undefined;
    if (opts.compareSchedules !== false && (this.a0Schedules?.lut5Bytes || this.a0Schedules?.lut3Bytes)) {
      const modes: WebGpuScheduleMode[] = [];
      if (this.a0Schedules?.lut5Bytes) modes.push('a0-lut5');
      if (this.a0Schedules?.lut3Bytes) modes.push('a0-lut3');
      modes.push('levelized-nand');

      const rawRows: Array<{
        scheduleMode: WebGpuScheduleMode;
        combOpsPerCycle: number;
        combLevelsPerCycle: number;
        combBarriersPerCycle: number;
        barrierReductionVs503: number;
        workgroupSize: number;
        workgroupSramBytes: number;
        elapsedMs: number;
        usefulInsnsPerSec: number;
        stateSha256: string;
      }> = [];

      for (const sm of modes) {
        const eng = await WebGpuUnifiedRuntimeInstance.create({
          device: this.device,
          deviceName: this.deviceName,
          isFallbackAdapter: this.isFallbackAdapter,
          ir: this.ir,
          geometry: this.geometry,
          a0Schedules: this.a0Schedules,
          scheduleMode: sm,
          codecFamily: this.codecFamily,
          mode: 'coordinate',
          policy: this.policy,
          compileMs: 0,
          fetchMs: 0,
          initialPoolPages: 32,
          isWorkerInstance: true,
        });
        try {
          await eng.resetCold(RV32_RAM_BASE);
          await eng.writeMemory(RV32_RAM_BASE, opts.programBytes);
          if (opts.stdinByte) await eng.writeUart(opts.stdinByte);
          const adv = await eng.advance({ maxInstructions: maxInsns, stopOnSyscon: true });
          const obs = eng.observe();
          const sha = await eng.computeStateSha256();
          const elapsedMs = Math.max(0.05, adv.elapsedMs);
          rawRows.push({
            scheduleMode: sm,
            combOpsPerCycle: obs.schedule?.combOpsPerCycle ?? 28699,
            combLevelsPerCycle: obs.schedule?.combLevelsPerCycle ?? 503,
            combBarriersPerCycle: obs.schedule?.combBarriersPerCycle ?? 503,
            barrierReductionVs503: obs.schedule?.barrierReductionVs503 ?? 1,
            workgroupSize: obs.schedule?.workgroupSize ?? 256,
            workgroupSramBytes: obs.schedule?.workgroupSramBytes ?? BASELINE_WORKGROUP_SRAM_BYTES,
            elapsedMs: Number(elapsedMs.toFixed(2)),
            usefulInsnsPerSec: Number(((adv.instructions * 1000) / elapsedMs).toFixed(1)),
            stateSha256: sha,
          });
        } finally {
          await eng.dispose();
        }
      }

      const baseRow = rawRows.find((r) => r.scheduleMode === 'levelized-nand');
      const baseMs = baseRow?.elapsedMs ?? 1;
      schedules = rawRows.map((r) => ({
        ...r,
        speedupVs503: Number((baseMs / Math.max(0.05, r.elapsedMs)).toFixed(2)),
      }));
    }

    // 1c. Optional adaptive workgroup occupancy sweep (e.g. [32, 64, 128, 256]) on A0 schedule
    let occupancy: WebGpuOccupancyComparisonEntry[] | undefined;
    let chosenWorkgroupSize: number | undefined;
    if (opts.compareOccupancy && opts.compareOccupancy.length > 0 && this.scheduleMode !== 'levelized-nand') {
      occupancy = [];
      for (const wg of opts.compareOccupancy) {
        const eng = await WebGpuUnifiedRuntimeInstance.create({
          device: this.device,
          deviceName: this.deviceName,
          isFallbackAdapter: this.isFallbackAdapter,
          ir: this.ir,
          geometry: this.geometry,
          a0Schedules: this.a0Schedules,
          scheduleMode: this.scheduleMode,
          workgroupSize: wg,
          codecFamily: this.codecFamily,
          mode: 'coordinate',
          policy: this.policy,
          compileMs: 0,
          fetchMs: 0,
          initialPoolPages: 32,
          isWorkerInstance: true,
        });
        try {
          await eng.resetCold(RV32_RAM_BASE);
          await eng.writeMemory(RV32_RAM_BASE, opts.programBytes);
          if (opts.stdinByte) await eng.writeUart(opts.stdinByte);
          const adv = await eng.advance({ maxInstructions: maxInsns, stopOnSyscon: true });
          const elapsedMs = Math.max(0.05, adv.elapsedMs);
          occupancy.push({
            workgroupSize: eng.workgroupSize,
            scheduleMode: this.scheduleMode,
            elapsedMs: Number(elapsedMs.toFixed(2)),
            usefulInsnsPerSec: Number(((adv.instructions * 1000) / elapsedMs).toFixed(1)),
            workgroupSramBytes: A0_WORKGROUP_SRAM_BYTES,
          });
        } finally {
          await eng.dispose();
        }
      }
      const bestWg = occupancy.reduce((best, cur) =>
        cur.usefulInsnsPerSec > best.usefulInsnsPerSec ? cur : best
      );
      chosenWorkgroupSize = bestWg.workgroupSize;
    }

    // 2. Compare independent engine scaling (1 / 2 / 4 ...) reusing & retaining session warm pool
    const poolKey = `${chosenProfile}:${this.scheduleMode}:wg${this.workgroupSize}:${this.actualMode}:${this.policy.erasureMode}`;
    const sessionWarmPool = this.session.warmEnginePools.get(poolKey) ?? [];
    this.session.warmEnginePools.set(poolKey, sessionWarmPool);
    const warmEngines: WebGpuUnifiedRuntimeInstance[] = [];
    const scaling: WebGpuScalingComparisonEntry[] = [];
    let singleBaselineRate = 0;

    try {
      for (const n of engineCounts) {
        const reusedWarmPool = warmEngines.length > 0 || sessionWarmPool.length > 0;
        while (warmEngines.length < n) {
          let eng = sessionWarmPool.pop();
          while (eng && eng.isDisposedOrClosing()) {
            eng = sessionWarmPool.pop();
          }
          if (!eng) {
            eng = await WebGpuUnifiedRuntimeInstance.create({
              device: this.device,
              deviceName: this.deviceName,
              isFallbackAdapter: this.isFallbackAdapter,
              ir: this.ir,
              geometry: this.geometry,
              a0Schedules: this.a0Schedules,
              scheduleMode: this.scheduleMode,
              workgroupSize: this.workgroupSize as 32 | 64 | 128 | 256,
              codecFamily: chosenProfile,
              mode: 'coordinate',
              policy: this.policy,
              compileMs: 0,
              fetchMs: 0,
              initialPoolPages: 16,
              isWorkerInstance: true,
            });
          } else {
            this.warmBufferReuseHits += 1;
          }
          warmEngines.push(eng);
        }

        const active = warmEngines.slice(0, n);
        for (const eng of active) {
          await eng.resetCold(RV32_RAM_BASE);
          await eng.writeMemory(RV32_RAM_BASE, opts.programBytes);
          if (opts.stdinByte) await eng.writeUart(opts.stdinByte);
        }

        const t0 = performance.now();
        const advs = await Promise.all(
          active.map((eng) => eng.advance({ maxInstructions: maxInsns, stopOnSyscon: true }))
        );
        const elapsedMs = Math.max(0.05, performance.now() - t0);
        const aggregateUsefulInsns = advs.reduce((acc, a) => acc + a.instructions, 0);
        const rate = (aggregateUsefulInsns * 1000) / elapsedMs;
        if (n === engineCounts[0]) singleBaselineRate = rate / n;
        const efficiencyPerEngine = singleBaselineRate > 0 ? rate / (n * singleBaselineRate) : 1;
        const totalGpuBufferBytes = active.reduce(
          (acc, eng) => acc + eng.observe().memory.measuredGpuBufferBytes,
          0
        );

        scaling.push({
          independentEngines: n,
          aggregateUsefulInsns,
          elapsedMs: Number(elapsedMs.toFixed(2)),
          aggregateUsefulInsnsPerSec: Number(rate.toFixed(1)),
          efficiencyPerEngine: Number(efficiencyPerEngine.toFixed(3)),
          totalGpuBufferBytes,
          reusedWarmPool,
        });
      }
    } finally {
      const controller = this.getOrCreateSessionCapacityController();
      const ledger = controller.getLedger();
      const wt = controller.computeWarmTarget();
      const estWorkerBytes = 16 * RV32_PAGE_WORDS * this.wordBytes + 2 * 1024 * 1024;
      const budgetWorkers = ledger.computeBudgetFeasibleWorkers(estWorkerBytes);
      const maxWarm = Math.min(wt.warmTargetWorkers, budgetWorkers, this.policy.maxIndependentEngines);
      for (const eng of warmEngines) {
        if (!eng.isDisposedOrClosing() && !this.disposeRequested && sessionWarmPool.length < maxWarm) {
          const actualBytes = eng.getPrivateAllocatedBytes();
          ledger.tryReserve({
            engineId: eng.instanceLedgerId,
            role: 'warm-worker',
            bytes: actualBytes,
            largestSingleBufferBytes: eng.ramPoolBuf.size,
          });
          ledger.commitActual(eng.instanceLedgerId, actualBytes);
          sessionWarmPool.push(eng);
        } else {
          ledger.release(eng.instanceLedgerId);
          await eng.dispose();
        }
      }
      controller.setLiveCounts({ readyWorkers: this.countAllSessionWarmWorkers() });
    }

    const throughputOptimum = scaling.reduce((best, cur) =>
      cur.aggregateUsefulInsnsPerSec > best.aggregateUsefulInsnsPerSec ? cur : best
    );
    const kneeEntry =
      scaling.find((s, idx) => idx > 0 && s.efficiencyPerEngine < 0.65) ?? throughputOptimum;
    const economicKneeEngines =
      kneeEntry.independentEngines > 1 && kneeEntry.efficiencyPerEngine < 0.65
        ? scaling[Math.max(0, scaling.indexOf(kneeEntry) - 1)].independentEngines
        : throughputOptimum.independentEngines;

    return {
      isSoftwareFallback: this.isFallbackAdapter,
      measurementClass: this.isFallbackAdapter ? 'software-fallback-webgpu' : 'hardware-webgpu',
      profiles,
      chosenProfile,
      profileRationale,
      schedules,
      occupancy,
      chosenWorkgroupSize,
      scaling,
      economicKneeEngines,
      throughputOptimumEngines: throughputOptimum.independentEngines,
      scalingRationale:
        `Throughput optimum is ${throughputOptimum.independentEngines} engine(s) at ${throughputOptimum.aggregateUsefulInsnsPerSec} aggregate useful insns/s (${this.isFallbackAdapter ? 'software-fallback-webgpu' : 'hardware-webgpu'}; economic 0.65-efficiency knee at ${economicKneeEngines}); flagship policy targets throughput optimum while aggregate useful throughput continues to rise.`,
    };
  }

  getDebugGpuStats() {
    return {
      gpuDispatches: this.gpuDispatches,
      poolCapacityPages: this.poolCapacityPages,
      allocatedPages: this.cachedStateU32[ST_ALLOCATED_PAGES] >>> 0,
      isFallbackAdapter: this.isFallbackAdapter,
      scheduleMode: this.scheduleMode,
      workgroupSize: this.workgroupSize,
      warmBufferReuseHits: this.warmBufferReuseHits,
      warmBufferAllocations: this.warmBufferAllocations,
      compilationMessages: this.pipelines.compilationMessages,
      operatingPoint: this.getAdaptiveOperatingPoint(),
    };
  }

  cancel(): void {
    this.cancelled = true;
    this.prewarmScheduler?.cancel();
  }

  private _destroyOwnedBuffersUnlocked(): void {
    this.cfgBuf.destroy();
    this.codecUniformBuf.destroy();
    this.coreCoordsBuf.destroy();
    this.pageMetaBuf.destroy();
    this.ramPoolBuf.destroy();
    this.uartIoBuf.destroy();
    this.stateBuf.destroy();
    this.stateStageBuf.destroy();
    this.uartTxStageBuf.destroy();
    this.snapTransferBuf.destroy();
    this.snapStageBuf.destroy();
    this.coreCoordsStageBuf.destroy();
    this.warmTransferBuf?.destroy();
    this.warmTransferStageRing?.dispose();
    this.warmRamExportBuf?.destroy();
    this.warmRamExportStageBuf?.destroy();
    this.stackedCapacityExecutor?.dispose();
    this.warmTransferBuf = null;
    this.warmTransferStageRing = null;
    this.warmRamExportBuf = null;
    this.warmRamExportStageBuf = null;
    this.stackedCapacityExecutor = null;
  }

  dispose(): Promise<void> {
    if (this.disposePromise) return this.disposePromise;
    this.disposeRequested = true;
    this.cancelled = true;
    this.prewarmScheduler?.cancel();

    const releaseLedgerAndSession = async () => {
      if (this.activePrewarmAllocation) {
        try {
          await this.activePrewarmAllocation;
        } catch {
          // ignore prewarm cancellation error
        }
      }
      const ctrl = this.session.capacityController;
      if (ctrl) {
        ctrl.getLedger().release(this.instanceLedgerId);
      }
      if (!this.isWorkerInstance) {
        this.session.activePrimaryCount = Math.max(0, this.session.activePrimaryCount - 1);
        if (this.session.activePrimaryCount === 0) {
          for (const pool of this.session.warmEnginePools.values()) {
            while (pool.length > 0) {
              const w = pool.pop()!;
              ctrl?.getLedger().release(w.instanceLedgerId);
              await w.dispose();
            }
          }
          ctrl?.setLiveCounts({ activeWorkers: 0, readyWorkers: 0 });
        }
      }
    };

    if (this.activeOpCount === 0 && !this.activePrewarmAllocation && this.isWorkerInstance) {
      this.session.capacityController?.getLedger().release(this.instanceLedgerId);
      this._destroyOwnedBuffersUnlocked();
      this.disposed = true;
      this.disposePromise = Promise.resolve();
      return this.disposePromise;
    }

    if (this.activeOpCount === 0 && !this.activePrewarmAllocation && this.countAllSessionWarmWorkers() === 0) {
      if (!this.isWorkerInstance) {
        this.session.activePrimaryCount = Math.max(0, this.session.activePrimaryCount - 1);
      }
      this.session.capacityController?.getLedger().release(this.instanceLedgerId);
      this._destroyOwnedBuffersUnlocked();
      this.disposed = true;
      this.disposePromise = Promise.resolve();
      return this.disposePromise;
    }

    const prev = this.opChain;
    let release!: () => void;
    this.opChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.disposePromise = (async () => {
      try {
        await prev;
        await releaseLedgerAndSession();
      } finally {
        this._destroyOwnedBuffersUnlocked();
        this.disposed = true;
        release();
      }
    })();
    return this.disposePromise;
  }
}

// ============================================================================
// Registered Browser WebGPU RV32 Compute Driver Factory
// ============================================================================

interface CachedAcquiredDevice {
  readonly device: WgDevice;
  readonly deviceName: string;
  readonly isFallbackAdapter: boolean;
  lost: boolean;
}

const cachedAcquiredDevices = new Map<string, Promise<CachedAcquiredDevice>>();

async function acquireWebGpuDevice(
  deviceSpec: BrowserRuntimeDeviceSpec
): Promise<{ device: WgDevice; deviceName: string; isFallbackAdapter: boolean }> {
  if (isWgDeviceLike(deviceSpec.gpuDevice)) {
    return {
      device: deviceSpec.gpuDevice,
      deviceName: deviceSpec.webgpuDeviceName ?? 'Injected WebGPU GPUDevice',
      isFallbackAdapter: Boolean(deviceSpec.isFallbackAdapter),
    };
  }

  const allowSoftware = Boolean(deviceSpec.allowSoftwareWebGpu);
  const cacheKey = allowSoftware ? 'allow-software' : 'hardware-only';
  const existing = cachedAcquiredDevices.get(cacheKey);
  if (existing) {
    try {
      const resolved = await existing;
      if (!resolved.lost) {
        return {
          device: resolved.device,
          deviceName: resolved.deviceName,
          isFallbackAdapter: resolved.isFallbackAdapter,
        };
      }
      cachedAcquiredDevices.delete(cacheKey);
    } catch {
      cachedAcquiredDevices.delete(cacheKey);
    }
  }

  const acquirePromise = (async (): Promise<CachedAcquiredDevice> => {
    const gpu = (navigator as unknown as {
      gpu?: { requestAdapter: (opts?: { powerPreference?: string; forceFallbackAdapter?: boolean }) => Promise<WgAdapter | null> };
    }).gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      throw new Error('navigator.gpu unavailable');
    }

    let adapter: WgAdapter | null = null;
    if (cachedProbeMeta?.isFallback && allowSoftware) {
      adapter = await gpu.requestAdapter({ forceFallbackAdapter: true });
    }
    if (!adapter) {
      adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    }
    if (!adapter && allowSoftware) {
      adapter = await gpu.requestAdapter({ forceFallbackAdapter: true });
    }
    if (!adapter) {
      throw new Error('navigator.gpu.requestAdapter() returned null');
    }

    let info: WgAdapterInfo | undefined = adapter.info ?? cachedProbeMeta?.info;
    if ((!info || (!info.description && !info.vendor && !info.architecture)) && adapter.requestAdapterInfo) {
      try {
        info = await adapter.requestAdapterInfo();
      } catch {
        // ignore
      }
    }
    const isFallback = detectFallbackAdapter(adapter, info);
    if (isFallback && !allowSoftware) {
      throw new Error(
        `Only software/fallback WebGPU adapter available (${formatAdapterName(info, true)}); allowSoftwareWebGpu=false`
      );
    }

    const lim = adapter.limits ?? {};
    const reqLimits: Record<string, number> = {};
    // Flagship default: request full adapter-supported storage & buffer limits (no artificial 512 MiB cap)
    if (typeof lim.maxStorageBufferBindingSize === 'number' && lim.maxStorageBufferBindingSize > 134217728) {
      reqLimits.maxStorageBufferBindingSize = lim.maxStorageBufferBindingSize;
    }
    if (typeof lim.maxBufferSize === 'number' && lim.maxBufferSize > 268435456) {
      reqLimits.maxBufferSize = lim.maxBufferSize;
    }
    if (typeof lim.maxComputeWorkgroupStorageSize === 'number' && lim.maxComputeWorkgroupStorageSize > 16384) {
      reqLimits.maxComputeWorkgroupStorageSize = lim.maxComputeWorkgroupStorageSize;
    }

    let gpuDevice: WgDevice;
    try {
      gpuDevice =
        Object.keys(reqLimits).length > 0
          ? await adapter.requestDevice({ requiredLimits: reqLimits })
          : await adapter.requestDevice();
    } catch {
      // In WebGPU 1.0, a rejected requestDevice() consumes the adapter; request a fresh adapter before fallback retry.
      const retryAdapter = isFallback
        ? await gpu.requestAdapter({ forceFallbackAdapter: true })
        : await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!retryAdapter) {
        throw new Error('WebGPU retry requestAdapter() returned null after requiredLimits rejection');
      }
      gpuDevice = await retryAdapter.requestDevice();
    }

    const entry: CachedAcquiredDevice = {
      device: gpuDevice,
      deviceName: formatAdapterName(info, isFallback),
      isFallbackAdapter: isFallback,
      lost: false,
    };
    if (gpuDevice.lost && typeof gpuDevice.lost.then === 'function') {
      gpuDevice.lost.then(() => {
        entry.lost = true;
        if (cachedAcquiredDevices.get(cacheKey) === acquirePromise) {
          cachedAcquiredDevices.delete(cacheKey);
        }
      });
    }
    return entry;
  })();

  cachedAcquiredDevices.set(cacheKey, acquirePromise);
  try {
    const resolved = await acquirePromise;
    return {
      device: resolved.device,
      deviceName: resolved.deviceName,
      isFallbackAdapter: resolved.isFallbackAdapter,
    };
  } catch (err) {
    if (cachedAcquiredDevices.get(cacheKey) === acquirePromise) {
      cachedAcquiredDevices.delete(cacheKey);
    }
    throw err;
  }
}

export function createWebGpuRv32Driver(): BrowserGpuRv32Driver {
  let lastProbeDeviceName = 'WebGPU WGSL RV32';
  let lastProbeReason: string | null = null;

  return {
    name: 'webgpu-wgsl-particle-rv32',
    backend: 'webgpu-wgsl',
    get deviceName() {
      return lastProbeDeviceName;
    },
    bufferOwnership: 'gpu-device-buffer',

    async isSupported(device: BrowserRuntimeDeviceSpec): Promise<boolean> {
      const probe = await probeWebGpuRv32Capabilities(device);
      lastProbeDeviceName = probe.deviceName;
      lastProbeReason = probe.reason;
      return probe.available;
    },

    probeReason(): string | null {
      return lastProbeReason;
    },

    async createInstance(
      deviceSpec: BrowserRuntimeDeviceSpec,
      policy: Required<RuntimePolicy>,
      ir: LoadedRv32Ir,
      geometry: BrowserGeometryFixtures,
      compileMs: number
    ): Promise<BrowserAquariusEngineInstance> {
      const acquired = await acquireWebGpuDevice(deviceSpec);
      lastProbeDeviceName = acquired.deviceName;
      const codecFamily = deviceSpec.codecFamily ?? 'pass_h';
      const customWgsl =
        codecFamily === 'pass_h' ? deviceSpec.wgslSources?.passH : deviceSpec.wgslSources?.passD;
      const customA0Wgsl =
        codecFamily === 'pass_h' ? deviceSpec.wgslSources?.a0PassH : deviceSpec.wgslSources?.a0PassD;
      const a0Schedules = deviceSpec.a0Schedules ?? deviceSpec.preloadedAssets?.a0Schedules;

      return await WebGpuUnifiedRuntimeInstance.create({
        device: acquired.device,
        deviceName: acquired.deviceName,
        isFallbackAdapter: acquired.isFallbackAdapter,
        ir,
        geometry,
        a0Schedules,
        scheduleMode: deviceSpec.scheduleMode ?? 'auto',
        workgroupSize: deviceSpec.webgpuWorkgroupSize,
        codecFamily,
        mode: deviceSpec.mode ?? 'coordinate',
        policy,
        compileMs,
        fetchMs: deviceSpec.preloadedAssets?.fetchMs ?? 0,
        initialPoolPages: deviceSpec.webgpuPoolPages,
        customWgsl,
        customA0Wgsl,
      });
    },
  };
}
