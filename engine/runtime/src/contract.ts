/**
 * Aquarius Constructive Integration — Unified Runtime Contract (`runtime/src/contract.ts`)
 *
 * Contract version: `aquarius.runtime.v1`
 * Exposes one local-first Aquarius computer interface across native Metal/CUDA/CPU
 * and browser WebGPU/WGSL/CPU backends:
 *   - `runtime.create(device, policy)`
 *   - `allocate(machineSpec, memoryBytes)`
 *   - `loadKernel(image, dtb)`
 *   - `resetCold()`
 *   - `advance(budget)`
 *   - `submit(workload)`
 *   - `readUart()` / `writeUart(bytes)`
 *   - `readMemory(physAddr, length)` / `writeMemory(physAddr, data)`
 *   - `snapshot()`
 *   - `observe()`
 *   - `cancel()`
 *   - `dispose()`
 *
 * Enforces BUILD.md §2 & §4 laws:
 *   - Default Linux route is always a real cold reset from the original kernel image
 *     (never an unlabeled snapshot restore).
 *   - Timing law: `T_boot = T_fetch + T_compile + T_alloc + T_load + T_reset_to_prompt`
 *     including device synchronization overhead.
 *   - Strictly separates Theorem A13 logical junction counts (`671,088,512` at 16 MiB)
 *     from physical host/GPU resident bytes, particle counts, and guest `/proc/meminfo`.
 */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RV32_RAM_BASE,
  Rv32IrReferenceAdapter,
  computeCanonicalStateSha256,
  hasRealUartPrompt,
  loadCanonicalIrFromDir,
  type AdvanceResult,
  type LoadedRv32Ir,
  type RuntimeBudget,
  type Rv32ArchState,
} from "./reference.ts";
import {
  type ErasureMode,
  type ParticleWordCodec,
} from "./memory.ts";
import {
  CudaParticleRv32Adapter,
  type CudaRv32Observation,
} from "./cudaRv32Adapter.ts";
import {
  MetalParticleRv32Adapter,
  type MetalRv32Observation,
} from "./metalRv32Adapter.ts";
import { ParticleRv32Machine } from "./rv32.ts";
// compiled schedules are kept on disk between commands (Node only)
import "./scheduleDiskCache.ts";
import {
  compileContractedRv32Schedule,
  type Rv32ScheduleMode,
} from "./composedSchedule.ts";
import {
  buildCapacityEvidenceReport,
  projectCapacityGlyphState,
  resolvePassiveNativeReferences,
  validateComposedNativeComparator,
  validateFib200NativeComparator,
  validateRv32NativeComparator,
  type CapacityEvidenceReport,
  type CapacityGlyphState,
  type ComparatorValidationAudit,
  type NativeCapacityRealizationContract,
  type PassiveReferenceContext,
  type TypedNativeComposedComparator,
  type TypedNativeFib200Comparator,
  type TypedNativeRv32Comparator,
} from "./capacityEvidence.ts";
import {
  computeGrayStrideInputDigest,
  profileRv32CriticalPathStages,
  runComposedGrayStrideWorkload,
  runContractedFib200SubgraphWorkload,
  runIntegratedComposedCapacityWorkload,
  runReversibleMemoryUncomputeWorkload,
  type ComposedGrayStrideResult,
  type ContractedFib200SubgraphResult,
  type CriticalPathProfileReport,
  type IntegratedComposedCapacityResult,
  type ReversibleMemoryUncomputeResult,
  type SameDeviceMatchedNativeGrayEndpoint,
  type SameDeviceNativeFib200Comparator,
  type SameDeviceSequentialGrayTraceBaseline,
} from "./composedWorkloads.ts";
import {
  createPassDWordCodec,
  createPassHWordCodec,
  loadFixturesFromDir,
} from "../kernels/ts/geometry_runtime.mjs";
import {
  AdaptiveTelemetryTracker,
  AllocationBudgetLedger,
  JobCancelledError,
  JobQueueBackpressureError,
  MidpointCapacityController,
  ProgressivePrewarmScheduler,
  RuntimeJobQueue,
  computeDensityAccounting,
  estimateWebGpuWorkerPrivateBytes,
  matchScopedDeviceRv32Receipt,
  measureWebGpuInstanceBuffers,
  planPrimaryLatencyStrategy,
  resolveDeviceResourceEnvelope,
  selectThroughputOptimumFromSamples,
  selectWorkloadOperatingPlan,
  type AllocationLedgerSnapshot,
  type CapacityTelemetrySnapshot,
  type CeilingProvenanceBasis,
  type DensityAccountingSummary,
  type DeviceMemoryBudgetSource,
  type DeviceResourceEnvelope,
  type EngineBufferFootprintBreakdown,
  type JobPriority,
  type PerformanceOperatingPoint,
  type PrimaryLatencyPlan,
  type RuntimeJobQueueStats,
  type RuntimeQueueJobRecord,
  type ThermalPressureState,
  type WebGpuInstanceBufferSizes,
  type WorkloadKind,
  type WorkloadOperatingPlan,
} from "./browser/runtimePerformanceCore.ts";
import { STACKED_CAPACITY_RESIDENT_WGSL } from "../kernels/wgsl/wgslSources.ts";
import {
  auditStackedCompositionEligibility,
  type StackedEligibilityAudit,
} from "./browser/commutationRegistry.ts";
import {
  STACKED_CAPACITY_ABI_SCHEMA,
  normalizeCrtStepsBigInt,
  verifyStackedOutputsAgainstIndependentOracle,
  type ResidentStackedCapacityConfig,
  type ResidentStackedCapacityResult,
} from "./browser/stackedCapacityAbi.ts";
import {
  WebGpuStackedCapacityExecutor,
  type StackedWgDevice,
} from "./browser/webgpuStackedExecutor.ts";
import {
  STACKED_ABI_VERSION,
  STACKED_DEFAULT_CRT_DELTAS,
  STACKED_DEFAULT_CRT_MODULI,
  STACKED_DEFAULT_CRT_STEPS,
  STACKED_DEFAULT_FIB_TICKS,
  STACKED_DEFAULT_ODD_STRIDE,
  STACKED_DEFAULT_PAYLOAD_SEED,
  STACKED_DESC_BYTES,
  STACKED_INPUT_BYTES_PER_ELEMENT,
  STACKED_INPUT_WORDS_PER_ELEMENT,
  STACKED_NATIVE_SERVICE_PROTOCOL,
  STACKED_OUTPUT_BYTES_PER_ELEMENT,
  STACKED_OUTPUT_WORDS_PER_ELEMENT,
  STACKED_PHASE_CHANNELS,
  StackedBackendUnavailableError,
  StackedValidationError,
  bridgeDescriptorFromRv32Words,
  buildStackedFullPayload,
  buildStackedRv32ProgramWords,
  computeStackedOutputDigest64,
  disposeAllStackedNativeDaemons,
  executeStackedCapacityV2,
  packStackedV2Elements,
  parseCrtStepsStrict64,
  probeNativeStackedService,
  registerWebGpuStackedV2Executor,
  unpackStackedElementOutputV2,
  unpackStackedV2InputElements,
  type NativeStackedServiceProbe,
  type StackedAuditSummaryV2,
  type StackedBackendTarget,
  type StackedDecodedElementOutputV2,
  type StackedDescriptorDecodedV2,
  type StackedExecutionMode,
  type StackedInputElementV2,
  type StackedResolvedBackend,
  type StackedV2ExecutionRequest,
  type StackedV2ExecutionResult,
} from "./stackedNativeService.ts";

registerWebGpuStackedV2Executor(async (job) => {
  const exec = new WebGpuStackedCapacityExecutor({
    device: job.gpuDevice as StackedWgDevice,
    deviceName: "WebGPU Resident Device",
    wgslSource: STACKED_CAPACITY_RESIDENT_WGSL,
  });
  const res = await exec.execute({
    nElements: job.nElements,
    oddStride: job.oddStride,
    fibTicks: job.fibTicks,
    crtModuli: job.crtModuli,
    crtDeltas: job.crtDeltas,
    crtSteps: job.crtSteps,
    payloadSeed: job.payloadSeed,
    payloadWords: job.inputWords,
    executionMode: job.executionMode,
    retainGeometry: job.retainGeometry,
    materializeSwirl1M: job.materializeSwirl1M,
    useVessel: job.useVessel,
    productionSinglePass: true,
    runNativeCounterparts: false,
    confirmGpuCoordinated: true,
  });
  const outWords = res.outputWords ?? new Uint32Array(job.nElements * STACKED_OUTPUT_WORDS_PER_ELEMENT);
  const decodedOutputs: StackedDecodedElementOutputV2[] = [];
  for (let i = 0; i < job.decodeLimit; i++) {
    decodedOutputs.push(unpackStackedElementOutputV2(outWords, i));
  }
  const [rawDz, rawDrho, rawDphi] = job.crtDeltas;
  const { decoded: desc } = bridgeDescriptorFromRv32Words(
    new Uint32Array([
      job.oddStride >>> 0,
      job.fibTicks >>> 0,
      rawDz >>> 0,
      rawDrho >>> 0,
      rawDphi >>> 0,
      Number(job.crtSteps & 0xffff_ffffn) >>> 0,
      job.payloadSeed >>> 0,
      0x51a7f00d,
      Number((job.crtSteps >> 32n) & 0xffff_ffffn) >>> 0,
    ]),
    job
  );
  return {
    schema: "aquarius.stacked-capacity-022.execution.v2",
    abiVersion: STACKED_ABI_VERSION,
    descriptorBytes: STACKED_DESC_BYTES,
    inputBytesPerElement: STACKED_INPUT_BYTES_PER_ELEMENT,
    outputBytesPerElement: STACKED_OUTPUT_BYTES_PER_ELEMENT,
    independentPhaseChannels: STACKED_PHASE_CHANNELS,
    requestedBackend: job.backend,
    resolvedBackend: "webgpu-resident-gpu",
    fallbackApplied: false,
    fallbackReason: null,
    deviceName: res.deviceName,
    gpuExecuted: true,
    benchmarkAsService: false,
    executionMode: res.executionMode,
    inputSource: job.inputSource,
    nElements: res.nElements,
    inputBytes: res.nElements * STACKED_INPUT_BYTES_PER_ELEMENT,
    outputBytes: res.nElements * STACKED_OUTPUT_BYTES_PER_ELEMENT,
    outputWords: outWords,
    retainedGeometryFloats: null,
    decodedOutputs,
    outputDigest64: res.parity.outputDigest64,
    descriptor: desc,
    rv32Stage0: {
      executed: false,
      source: "verified-cached-descriptor",
      paramWords: 9,
      instructions: 0,
      cycles: 0,
      sentinelHex: "0x51a7f00d",
      uartOutput: "",
    },
    audit: {
      discRoundtripErrors: res.parity.discRoundtripErrors,
      m1InverseErrors: res.parity.m1InverseErrors,
      crtInverseErrors: res.parity.crtInverseErrors,
      bennettUncomputeErrors: res.parity.bennettUncomputeErrors,
      a10AuditErrors: res.parity.a10AuditErrors,
      a10AuditsRun: 0,
      discardedBits: 0,
      retainedAncillaBits: 0,
    },
    residentBytes: res.aquariusResidentGpuBytes,
    timingsMs: {
      compileMs: res.aquariusTimings.shaderCompileMs,
      allocMs: res.aquariusTimings.bufferAllocMs,
      h2dMs: res.aquariusTimings.hostToDeviceMs,
      rv32Stage0Ms: 0,
      stackedExecMs: res.aquariusTimings.coldGpuDispatchMs,
      d2hMs: res.aquariusTimings.deviceToHostMs,
      totalWallMs: res.aquariusTimings.coldTotalChargedMs,
    },
    separateStructuralCounts: {
      discStateAlphabetBitsPerParticle: res.separateStructuralAndDepthCounts.discStateAlphabetBitsPerParticle,
      independentPhaseChannels: 12,
      m1LogicalTransitionsPerSweep: res.oddStride,
      crtComposedSteps: res.crtSteps,
      logicalDepthIsNotHardwareSpeedup: true,
      unrelatedRatiosMultiplied: false,
    },
  };
});

export {
  AdaptiveTelemetryTracker,
  AllocationBudgetLedger,
  JobCancelledError,
  JobQueueBackpressureError,
  MidpointCapacityController,
  ProgressivePrewarmScheduler,
  RuntimeJobQueue,
  buildCapacityEvidenceReport,
  compileContractedRv32Schedule,
  computeDensityAccounting,
  computeGrayStrideInputDigest,
  estimateWebGpuWorkerPrivateBytes,
  matchScopedDeviceRv32Receipt,
  measureWebGpuInstanceBuffers,
  planPrimaryLatencyStrategy,
  profileRv32CriticalPathStages,
  projectCapacityGlyphState,
  resolveDeviceResourceEnvelope,
  resolvePassiveNativeReferences,
  runComposedGrayStrideWorkload,
  runContractedFib200SubgraphWorkload,
  runIntegratedComposedCapacityWorkload,
  runReversibleMemoryUncomputeWorkload,
  selectThroughputOptimumFromSamples,
  selectWorkloadOperatingPlan,
  validateComposedNativeComparator,
  validateFib200NativeComparator,
  validateRv32NativeComparator,
  STACKED_ABI_VERSION,
  STACKED_DEFAULT_CRT_DELTAS,
  STACKED_DEFAULT_CRT_MODULI,
  STACKED_DEFAULT_CRT_STEPS,
  STACKED_DEFAULT_FIB_TICKS,
  STACKED_DEFAULT_ODD_STRIDE,
  STACKED_DEFAULT_PAYLOAD_SEED,
  STACKED_DESC_BYTES,
  STACKED_INPUT_BYTES_PER_ELEMENT,
  STACKED_INPUT_WORDS_PER_ELEMENT,
  STACKED_NATIVE_SERVICE_PROTOCOL,
  STACKED_OUTPUT_BYTES_PER_ELEMENT,
  STACKED_OUTPUT_WORDS_PER_ELEMENT,
  STACKED_PHASE_CHANNELS,
  StackedBackendUnavailableError,
  StackedValidationError,
  WebGpuStackedCapacityExecutor,
  auditStackedCompositionEligibility,
  buildStackedFullPayload,
  buildStackedRv32ProgramWords,
  computeStackedOutputDigest64,
  disposeAllStackedNativeDaemons,
  executeStackedCapacityV2,
  normalizeCrtStepsBigInt,
  packStackedV2Elements,
  parseCrtStepsStrict64,
  probeNativeStackedService,
  unpackStackedElementOutputV2,
  unpackStackedV2InputElements,
  verifyStackedOutputsAgainstIndependentOracle,
  type AllocationLedgerSnapshot,
  type NativeStackedServiceProbe,
  type ResidentStackedCapacityConfig,
  type ResidentStackedCapacityResult,
  type StackedAuditSummaryV2,
  type StackedBackendTarget,
  type StackedDecodedElementOutputV2,
  type StackedDescriptorDecodedV2,
  type StackedEligibilityAudit,
  type StackedExecutionMode,
  type StackedInputElementV2,
  type StackedResolvedBackend,
  type StackedV2ExecutionRequest,
  type StackedV2ExecutionResult,
  type CapacityEvidenceReport,
  type CapacityGlyphState,
  type CapacityTelemetrySnapshot,
  type CeilingProvenanceBasis,
  type ComparatorValidationAudit,
  type ComposedGrayStrideResult,
  type ContractedFib200SubgraphResult,
  type CriticalPathProfileReport,
  type DensityAccountingSummary,
  type DeviceMemoryBudgetSource,
  type DeviceResourceEnvelope,
  type EngineBufferFootprintBreakdown,
  type IntegratedComposedCapacityResult,
  type JobPriority,
  type NativeCapacityRealizationContract,
  type PassiveReferenceContext,
  type PerformanceOperatingPoint,
  type PrimaryLatencyPlan,
  type ReversibleMemoryUncomputeResult,
  type RuntimeJobQueueStats,
  type RuntimeQueueJobRecord,
  type Rv32ScheduleMode,
  type SameDeviceMatchedNativeGrayEndpoint,
  type SameDeviceNativeFib200Comparator,
  type SameDeviceSequentialGrayTraceBaseline,
  type ThermalPressureState,
  type TypedNativeComposedComparator,
  type TypedNativeFib200Comparator,
  type TypedNativeRv32Comparator,
  type WebGpuInstanceBufferSizes,
  type WorkloadKind,
  type WorkloadOperatingPlan,
};

export const AQUARIUS_RUNTIME_CONTRACT_VERSION = "aquarius.runtime.v1" as const;

export type MaybePromise<T> = T | Promise<T>;

export type RuntimeMode =
  | "coordinate"
  | "packed-coordinate-roundtrip"
  | "bit-sliced-reference"
  | "exact-float-reference";

export type BufferOwnership =
  | "metal-gpu-private"
  | "cuda-gpu-private"
  | "metal-shared-buffer"
  | "gpu-device-buffer"
  | "host-typed-array";

export type BootPhase =
  | "fetch"
  | "compile"
  | "allocate"
  | "load"
  | "reset"
  | "guest-execution-to-prompt"
  | "interactive";

export type RuntimeBackendName =
  | "auto"
  | "metal"
  | "webgpu"
  | "cuda"
  | "cpu-particle"
  | "cpu-reference";

export interface RuntimeDeviceSpec {
  /** Preferred execution substrate (`auto` probes Metal/CUDA/WebGPU first, then host coordinate). */
  backend?: RuntimeBackendName;
  /** Geometric encoding family (`pass_h` 57.585 b/p or `pass_d` 16 b/p; auto-selected per workload when omitted). */
  codecFamily?: "pass_h" | "pass_d";
  /** Workload profile hint driving adaptive density & engine sizing (`PERFORMANCE-POLICY-007`). */
  workloadKind?: WorkloadKind;
  /** Explicit representation mode (`coordinate` persistent coordinates default). */
  mode?: RuntimeMode;
  /** Combinational schedule mode (`a0-contracted-lut3` default, or `levelized-nand`). */
  scheduleMode?: Rv32ScheduleMode;
  /** Optional path override for runtime directory (`runtime/`). */
  runtimeDir?: string;
  /** Optional WebGPU device handle when invoked inside a browser context. */
  gpuDevice?: unknown;
  /** Optional Metal host daemon path override. */
  metalHostBinaryPath?: string;
  /** Optional Metal RV32 kernel source path override. */
  metalKernelPath?: string;
  /** Optional Metal threadgroup size override (default 512). */
  metalTgSize?: number;
  /** Optional initial Metal GPU-private page pool capacity (default 1536, auto-grows). */
  metalPoolPages?: number;
  /** Optional CUDA host daemon path override. */
  cudaHostBinaryPath?: string;
  /** Optional CUDA thread block size override (default 512). */
  cudaBlockSize?: number;
  /** Optional CUDA GPU-private page pool capacity (default 4096). */
  cudaPoolPages?: number;
  /** Optional CUDA device ordinal (default 0). */
  cudaDeviceId?: number;
}

export interface RuntimePolicy {
  erasureMode?: ErasureMode;
  defaultGuestRamBytes?: number;
  maxGuestRamBytes?: number;
  maxIndependentEngines?: number;
  stepBudgetMs?: number;
  allowFallback?: boolean;
  /** Optional restore is disabled in default cold-boot path unless explicitly labeled. */
  allowLabeledRestore?: boolean;
  /** Optional bounded queue depth for async job queue (default 1024). */
  maxQueueDepth?: number;
  /** Backpressure policy when queue reaches maxQueueDepth (`reject` default or `await`). */
  backpressureMode?: "reject" | "await";
  /** Explicit worker prewarm override; when omitted, defaults to midpoint progressive prewarm off boot path. */
  prewarmWorkers?: number;
  /** Default `'midpoint-elastic'` (~half validated useful capacity warm + elastic load scaling); `'lowline'` is opt-in. */
  operatingPoint?: PerformanceOperatingPoint;
  /** Run midpoint prewarm asynchronously off the critical boot path (default true when prewarmWorkers is omitted). */
  progressivePrewarm?: boolean;
  /** Optional explicit total resident budget override in bytes (`0` / omitted uses host resource envelope). */
  callerBudgetBytes?: number;
}

export interface MachineSpec {
  isa: "rv32ima" | "aq8r" | "fib200" | "m1-gray-stride";
  independentEngines?: number;
  intraMachineWorkgroups?: number;
  pageWords?: number;
}

export interface BootPhaseTimings {
  fetchMs: number;
  compileMs: number;
  allocateMs: number;
  loadMs: number;
  resetMs: number;
  resetToPrefixMs: number;
  resetToPromptMs: number | null;
  syncOverheadMs: number;
  /** `T_boot = T_fetch + T_compile + T_alloc + T_load + T_reset_to_prompt` */
  clickToPrefixMs: number;
  clickToPromptMs: number | null;
}

export interface RuntimeMemoryReport {
  requestedGuestBytes: number;
  committedGuestBytes: number;
  availableGuestBytes: number;
  guestMeminfoTotalKb: number | null;
  guestMeminfoAvailableKb: number | null;
  addrBits: number;
  allocatedPages: number;
  dirtyPages: number;
  allocatedParticles: number;
  bitsPerParticle: number;
  usableIntegerBitsPerParticle: number;
  logicalEncodedBits: number;
  /** Logical Theorem A13 MUX-tree junction count — NOT physical host bytes. */
  logicalRamJunctions: bigint;
  evalsPerWordRead: bigint;
  measuredResidentHostBytes: number;
  measuredGpuBufferBytes: number;
  allocatedGpuPoolBytes?: number;
  sharedTableBytes: number;
  erasureMode: ErasureMode;
  retainedAncillaBits: bigint;
  discardedBits: bigint;
  bandwidthBytesPerSec: number | null;
}

export interface RuntimeErrorMargin {
  minSafetyMargin: number;
  marginPsi: number;
  marginLam: number;
  marginShell: number;
  observedErrors: number;
}

export interface RuntimeObservation {
  contractVersion: typeof AQUARIUS_RUNTIME_CONTRACT_VERSION;
  adapter: string;
  backend: string;
  deviceName: string;
  actualMode: RuntimeMode;
  bufferOwnership: BufferOwnership;
  bootPhase: BootPhase;
  coldBootDefault: true;
  promptReached: boolean;
  fallbackReason: string | null;
  allocation: {
    isa: MachineSpec["isa"];
    independentEngines: number;
    intraMachineWorkgroups: number;
  };
  counts: {
    coreLogicalJunctions: number;
    ramLogicalJunctions: bigint;
    totalLogicalJunctions: bigint;
    dagCriticalPathLevels: number;
    instructions: bigint;
    cycles: bigint;
    coreStructuralEvals: bigint;
    coreRelaxEvals: bigint;
    ramJunctionEvals: bigint;
    coreAllocatedParticles: number;
    totalAllocatedParticles: number;
    particleEncodeOps: bigint;
    particleDecodeOps: bigint;
    particleRoundtripOps: bigint;
    totalParticleOps: bigint;
    coreDiscardedBits: bigint;
  };
  memory: RuntimeMemoryReport;
  timings: BootPhaseTimings & {
    totalExecMs: number;
  };
  errorMargin: RuntimeErrorMargin;
  sampleCoords: Float32Array | null;
  schedule?: {
    mode: string;
    rawBarriersPerCycle: number;
    contractedBarriersPerCycle: number;
    barrierReductionRatio: number;
    setupCompileMs: number;
    scheduleTableBytes: number;
    rawCombGates?: number;
    contractedLut3Count?: number;
  };
  operatingPolicy?: {
    policy: "peak-sustained-useful-throughput";
    workloadKind: WorkloadKind;
    chosenProfileId: string;
    codecFamily: "pass_h" | "pass_d";
    economicKneeEngines: number;
    throughputOptimumEngines: number;
    warmPoolWorkers: number;
    idleBackgroundLoops: 0;
    fakeSeedWorkItems: 0;
    densitySelectionReason: string;
    queueStats: RuntimeJobQueueStats;
    capacityTelemetry?: CapacityTelemetrySnapshot;
  };
}

export interface RuntimeWorkloadRequest {
  kind:
    | "uart-shell-command"
    | "rv32-advance"
    | "m1-composed-gray-stride"
    | "fib200-a10-lut3"
    | "reversible-uncompute"
    | "composed-capacity-workload"
    | "independent-batch";
  command?: string;
  budget?: RuntimeBudget;
  promptPattern?: RegExp;
  m1LogicalStride?: number;
  m1Inputs?: Uint32Array;
  m1FullRing?: boolean;
  fibWordGroups32?: number;
  fibTicks?: number;
  reversibleWords?: number;
  batchCommands?: string[];
  /** Wave 022 ABI v2 GPU-resident composed-capacity configuration (optional; backward-compatible). */
  residentGpuConfig?: ResidentStackedCapacityConfig;
  /** Wave 022 ABI v2 typed production execution request (32B/elem caller input -> 20B/elem output). */
  stackedRequest?: StackedV2ExecutionRequest;
  rv32Programs?: Array<{
    id: string;
    programBytes: Uint8Array;
    entryPc?: number;
    maxInstructions: number;
    expectedX10?: number;
  }>;
}

export interface RuntimeWorkloadResult {
  kind: RuntimeWorkloadRequest["kind"];
  elapsedMs: number;
  syncMs: number;
  instructions: number;
  cycles: number;
  uartOutput?: string;
  m1Outputs?: Uint32Array;
  composedGrayStride?: Omit<ComposedGrayStrideResult, "outputs">;
  composedFib200?: ContractedFib200SubgraphResult;
  reversibleUncompute?: ReversibleMemoryUncomputeResult;
  composedCapacity?: IntegratedComposedCapacityResult;
  /** Wave 022 ABI v2 real 20 B/element (`5 * nElements` uint32) output buffer. */
  stackedOutputs?: Uint32Array;
  /** Wave 022 ABI v2 production execution result with decoded elements, descriptor, & audit. */
  stackedExecution?: StackedV2ExecutionResult;
  /** Wave 022 ABI v2 resident stacked capacity result. */
  residentStackedCapacity?: ResidentStackedCapacityResult;
  batchOutputs?: Array<{ index: number; command: string; output: string; elapsedMs: number }>;
  rv32BatchOutputs?: Array<{
    id: string;
    engineIndex: number;
    x10: number;
    instructions: number;
    cycles: number;
    elapsedMs: number;
    matchedExpectation: boolean;
    stateSha256: string;
  }>;
  stateSha256?: string;
}

export interface AquariusEngineInstance {
  readonly contractVersion: typeof AQUARIUS_RUNTIME_CONTRACT_VERSION;
  allocate(
    machineSpec: MachineSpec,
    memoryBytes: number
  ): MaybePromise<{
    allocatedEngines: number;
    guestRamBytes: number;
    addrBits: number;
    allocateMs: number;
  }>;
  loadKernel(
    image: Uint8Array,
    dtb: Uint8Array,
    fetchMs?: number
  ): MaybePromise<{
    entryPc: number;
    dtbPa: number;
    loadMs: number;
  }>;
  resetCold(entryPc?: number): MaybePromise<void>;
  advance(budget: RuntimeBudget): MaybePromise<AdvanceResult>;
  submit(workload: RuntimeWorkloadRequest): Promise<RuntimeWorkloadResult>;
  readUart(): MaybePromise<Uint8Array>;
  writeUart(bytes: Uint8Array | string): MaybePromise<void>;
  readMemory(physAddr: number, length: number): MaybePromise<Uint8Array>;
  writeMemory(physAddr: number, data: Uint8Array): MaybePromise<void>;
  growMemory(
    newGuestBytes: number
  ): MaybePromise<{ oldBytes: number; newBytes: number; addrBits: number }>;
  snapshot(): MaybePromise<Rv32ArchState>;
  computeStateSha256(): MaybePromise<string>;
  observe(): RuntimeObservation;
  enqueueWorkload?(
    workload: RuntimeWorkloadRequest,
    opts?: { id?: string; priority?: JobPriority; signal?: AbortSignal }
  ): Promise<{ jobId: string; ticket: Promise<RuntimeQueueJobRecord<RuntimeWorkloadResult>> }>;
  getJobQueueStats?(): RuntimeJobQueueStats;
  getOperatingPlan?(workloadKind?: WorkloadKind, queuedJobs?: number): WorkloadOperatingPlan;
  getCapacityTelemetry?(): CapacityTelemetrySnapshot;
  setOperatingPoint?(point: PerformanceOperatingPoint): MaybePromise<CapacityTelemetrySnapshot>;
  setThermalState?(thermalState: ThermalPressureState): MaybePromise<CapacityTelemetrySnapshot>;
  reclaimIdleWorkers?(opts?: { idlePressure?: boolean }): MaybePromise<{
    reclaimed: number;
    remainingWarmWorkers: number;
    snapshot: CapacityTelemetrySnapshot;
  }>;
  cancel(): void;
  dispose(): MaybePromise<void>;
}

export interface SyncAquariusEngineInstance extends AquariusEngineInstance {
  allocate(
    machineSpec: MachineSpec,
    memoryBytes: number
  ): {
    allocatedEngines: number;
    guestRamBytes: number;
    addrBits: number;
    allocateMs: number;
  };
  loadKernel(
    image: Uint8Array,
    dtb: Uint8Array,
    fetchMs?: number
  ): {
    entryPc: number;
    dtbPa: number;
    loadMs: number;
  };
  resetCold(entryPc?: number): void;
  advance(budget: RuntimeBudget): AdvanceResult;
  readUart(): Uint8Array;
  writeUart(bytes: Uint8Array | string): void;
  readMemory(physAddr: number, length: number): Uint8Array;
  writeMemory(physAddr: number, data: Uint8Array): void;
  growMemory(newGuestBytes: number): { oldBytes: number; newBytes: number; addrBits: number };
  snapshot(): Rv32ArchState;
  computeStateSha256(): string;
  observe(): RuntimeObservation;
  cancel(): void;
  dispose(): void;
}

/**
 * Pluggable GPU/accelerated backend driver interface so R04 Metal/WGSL/CUDA RV32
 * kernels attach cleanly under the same `AquariusEngineInstance` contract.
 */
export interface AcceleratedRv32BackendDriver {
  readonly name: string;
  readonly backend: "metal" | "webgpu" | "cuda";
  readonly deviceName: string;
  readonly bufferOwnership: BufferOwnership;
  isSupported(device: RuntimeDeviceSpec): MaybePromise<boolean>;
  probeReason?(device: RuntimeDeviceSpec, runtimeDir: string): string | null;
  createInstance(
    device: RuntimeDeviceSpec,
    policy: RuntimePolicy,
    ir: LoadedRv32Ir,
    runtimeDir: string,
    compileMs: number
  ): Promise<AquariusEngineInstance> | AquariusEngineInstance;
}

const registeredDrivers: AcceleratedRv32BackendDriver[] = [];

export function registerAcceleratedBackendDriver(driver: AcceleratedRv32BackendDriver): void {
  const existingIdx = registeredDrivers.findIndex((d) => d.name === driver.name);
  if (existingIdx >= 0) {
    registeredDrivers[existingIdx] = driver;
  } else {
    registeredDrivers.push(driver);
  }
}

export function listRegisteredDrivers(): readonly AcceleratedRv32BackendDriver[] {
  return registeredDrivers;
}

function defaultRuntimeDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "..");
}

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
  // BusyBox `free` table row: `Mem: 14456 1772 11484 0 1200 10788`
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

const DEFAULT_SHELL_PROMPT_TAIL_RE = /(?:^|[\r\n])(?:~|\/) # $|(?:^|[\r\n])\$ $/;

let nextHostWorkerLedgerSeq = 0;

class HostUnifiedRuntimeInstance implements SyncAquariusEngineInstance {
  readonly contractVersion = AQUARIUS_RUNTIME_CONTRACT_VERSION;

  private readonly runtimeDir: string;
  private readonly ir: LoadedRv32Ir;
  private readonly policy: Required<RuntimePolicy>;
  private readonly codecFamily: "pass_h" | "pass_d";
  private readonly requestedMode: RuntimeMode;
  private readonly fallbackReason: string | null;

  private codec: ParticleWordCodec | null;
  private readonly scheduleMode: Rv32ScheduleMode;
  private readonly telemetry = new AdaptiveTelemetryTracker();
  private readonly capacityController: MidpointCapacityController;
  private readonly prewarmScheduler: ProgressivePrewarmScheduler;
  private readonly perWorkerEstimatedBytes: number;
  private readonly hostDeviceName: string;
  private operatingPlan: WorkloadOperatingPlan;
  readonly jobQueue: RuntimeJobQueue<RuntimeWorkloadRequest, RuntimeWorkloadResult>;
  private particleMachine: ParticleRv32Machine | null = null;
  private workerPool: Array<{ machine: ParticleRv32Machine; ledgerId: string }> = [];
  private refMachine: Rv32IrReferenceAdapter | null = null;
  private spec: MachineSpec = { isa: "rv32ima", independentEngines: 1, intraMachineWorkgroups: 1 };
  private bootPhase: BootPhase = "compile";
  private primaryBusy = false;

  private fetchMs = 0;
  private compileMs = 0;
  private allocateMs = 0;
  private loadMs = 0;
  private resetMs = 0;
  private resetToPromptMs = 0;
  private syncOverheadMs = 0;
  private totalExecMs = 0;
  private promptReached = false;
  private guestMemTotalKb: number | null = null;
  private guestMemAvailKb: number | null = null;
  private uartTranscript = "";
  private disposed = false;

  constructor(opts: {
    runtimeDir: string;
    ir: LoadedRv32Ir;
    codec: ParticleWordCodec | null;
    codecFamily: "pass_h" | "pass_d";
    mode: RuntimeMode;
    scheduleMode?: Rv32ScheduleMode;
    initialWorkloadKind?: WorkloadKind;
    operatingPlan?: WorkloadOperatingPlan;
    policy: Required<RuntimePolicy>;
    compileMs: number;
    fallbackReason: string | null;
  }) {
    this.runtimeDir = opts.runtimeDir;
    this.ir = opts.ir;
    this.codec = opts.codec;
    this.codecFamily = opts.codecFamily;
    this.requestedMode = opts.mode;
    this.scheduleMode = opts.scheduleMode ?? "a0-contracted-lut3";
    this.policy = opts.policy;
    this.compileMs = opts.compileMs;
    this.fallbackReason = opts.fallbackReason;
    const cpuCores = Math.max(1, os.cpus().length);
    this.hostDeviceName = os.cpus()[0]?.model ?? `Host FP32 (${process.arch})`;
    const density = computeDensityAccounting(
      opts.codecFamily,
      "cpu-particle",
      opts.policy.defaultGuestRamBytes,
      0.25
    );
    this.perWorkerEstimatedBytes =
      (51 + 32 * 1024) * density.totalResidentBytesPerWord32 + Math.round(1.5 * 1024 * 1024);
    const callerBudget =
      opts.policy.callerBudgetBytes > 0
        ? opts.policy.callerBudgetBytes
        : Math.max(64 * 1024 * 1024, Math.floor(os.totalmem() * 0.6));
    const envelope = resolveDeviceResourceEnvelope({
      backend: "cpu-particle",
      isGpuBackend: false,
      deviceName: this.hostDeviceName,
      logicalCpuCores: cpuCores,
      callerBudgetBytes: callerBudget,
    });
    this.capacityController = new MidpointCapacityController({
      envelope,
      operatingPoint: opts.policy.operatingPoint,
      primaryWorkingSetReserveBytes: Math.max(
        24 * 1024 * 1024,
        Math.round(density.estimatedWorkingSetBufferBytes * 1.25)
      ),
      perWorkerEstimatedBytes: this.perWorkerEstimatedBytes,
      sharedTablesBytes: density.sharedTableBytes,
      targetInteractiveChunkMs: Math.min(16, opts.policy.stepBudgetMs),
    });
    this.operatingPlan =
      opts.operatingPlan ??
      selectWorkloadOperatingPlan({
        workloadKind: opts.initialWorkloadKind ?? "session-default",
        operatingPoint: opts.policy.operatingPoint,
        availableBackends: ["cpu-particle"],
        explicitCodecFamily: opts.codecFamily,
        explicitScheduleMode: this.scheduleMode,
        requestedGuestRamBytes: opts.policy.defaultGuestRamBytes,
        logicalCpuCores: cpuCores,
        deviceName: this.hostDeviceName,
        capacityController: this.capacityController,
      });

    // Critical boot path allocates ONLY primary engine 0; midpoint warm workers prewarm off boot path unless prewarmWorkers explicitly set.
    this.allocate(
      {
        isa: "rv32ima",
        independentEngines: 1,
        intraMachineWorkgroups: 1,
      },
      opts.policy.defaultGuestRamBytes
    );

    this.jobQueue = new RuntimeJobQueue<RuntimeWorkloadRequest, RuntimeWorkloadResult>({
      maxQueueDepth: opts.policy.maxQueueDepth,
      backpressureMode: opts.policy.backpressureMode,
      interactiveSliceBudgetMs: Math.min(16, opts.policy.stepBudgetMs),
      throughputOptimumEngines: Math.min(
        this.policy.maxIndependentEngines,
        this.operatingPlan.engineSizing.throughputOptimumEngines
      ),
      economicKneeEngines: this.operatingPlan.engineSizing.economicKneeEngines,
      capacityController: this.capacityController,
      getWarmPoolSize: () => this.workerPool.length,
      ensureWarmPool: (targetWorkers) => {
        if (!this.codec) return 0;
        const capped = Math.min(targetWorkers, this.policy.maxIndependentEngines);
        while (this.workerPool.length < capped) {
          if (!this.tryAllocateOneWarmWorker("warm-worker")) break;
        }
        this.capacityController.setLiveCounts({ readyWorkers: this.workerPool.length });
        return this.workerPool.length;
      },
      reclaimIdleWorkers: (count) => this.reclaimWorkerCount(count),
      executeJob: async (jobSpec, ctx) => {
        // Independent single RV32 program routed directly onto assigned reusable secondary worker slot
        if (
          jobSpec.payload.kind === "independent-batch" &&
          jobSpec.payload.rv32Programs &&
          jobSpec.payload.rv32Programs.length === 1 &&
          this.codec
        ) {
          const p = jobSpec.payload.rv32Programs[0];
          const wIdx = Math.max(0, ctx.slotIndex - 1);
          while (this.workerPool.length <= wIdx) {
            if (!this.tryAllocateOneWarmWorker("active-worker")) {
              if (this.workerPool.length === 0) {
                throw new Error("Host CPU worker allocation denied by memory budget");
              }
              break;
            }
          }
          const slotEntry = this.workerPool[Math.min(wIdx, this.workerPool.length - 1)];
          const wm = slotEntry.machine;
          const entryPc = (p.entryPc ?? RV32_RAM_BASE) >>> 0;
          wm.mem.reset();
          wm.writeMemory(entryPc, p.programBytes);
          wm.resetCold(entryPc);
          const tw0 = performance.now();
          let insns = 0;
          let cycs = 0;
          while (insns < p.maxInstructions) {
            if (ctx.signal.aborted) {
              throw new JobCancelledError(ctx.jobId);
            }
            const chunk = Math.min(64, p.maxInstructions - insns);
            const step = wm.advance({ maxInstructions: chunk, stopOnSyscon: true });
            insns += step.instructions;
            cycs += step.cycles;
            if (step.sysconWritten || step.cancelled || step.instructions === 0) break;
          }
          const wElapsed = Math.max(0.01, performance.now() - tw0);
          const actualBytes = wm.observe().memory.measuredResidentHostBytes;
          this.capacityController.getLedger().commitActual(slotEntry.ledgerId, actualBytes);
          const x10 = wm.snapshot().x[10] >>> 0;
          const assignedIdx = Math.min(wIdx, this.workerPool.length - 1) + 1;
          const outItem = {
            id: p.id,
            engineIndex: assignedIdx,
            x10,
            instructions: insns,
            cycles: cycs,
            elapsedMs: wElapsed,
            matchedExpectation: p.expectedX10 === undefined || x10 === (p.expectedX10 >>> 0),
            stateSha256: wm.computeStateSha256(),
          };
          return {
            result: {
              kind: "independent-batch",
              elapsedMs: wElapsed,
              syncMs: 0,
              instructions: insns,
              cycles: cycs,
              rv32BatchOutputs: [outItem],
              stateSha256: this.computeStateSha256(),
            },
            usefulWorkUnits: insns,
            cycles: cycs,
            engineIndex: assignedIdx,
            residentBytes: actualBytes,
            selectedProfileId: `cpu-particle:${this.codecFamily}:${this.scheduleMode}`,
          };
        }

        const res = await this.submit(jobSpec.payload);
        return {
          result: res,
          usefulWorkUnits: res.instructions,
          cycles: res.cycles,
          engineIndex: ctx.slotIndex,
          selectedProfileId: `cpu-particle:${this.codecFamily}:${this.scheduleMode}`,
        };
      },
    });

    this.prewarmScheduler = new ProgressivePrewarmScheduler({
      controller: this.capacityController,
      batchSize: 2,
      yieldDelayMs: 6,
      getReadyWorkerCount: () => this.workerPool.length,
      isInteractivePrimaryBusy: () =>
        this.primaryBusy || this.disposed || this.jobQueue.isPrimaryOrInteractiveBusy(),
      allocateOneWarmWorker: async (signal) => {
        if (this.disposed || signal.aborted || !this.codec) {
          return { ok: false, reason: "cancelled" };
        }
        const ok = this.tryAllocateOneWarmWorker("warm-worker");
        if (!ok) return { ok: false, reason: "budget_exhausted" };
        this.capacityController.setLiveCounts({ readyWorkers: this.workerPool.length });
        return { ok: true };
      },
    });

    if (opts.policy.prewarmWorkers > 0 && this.codec) {
      for (let i = 0; i < opts.policy.prewarmWorkers; i++) {
        if (!this.tryAllocateOneWarmWorker("warm-worker")) break;
      }
      this.spec = { ...this.spec, independentEngines: 1 + this.workerPool.length };
      this.capacityController.setLiveCounts({ readyWorkers: this.workerPool.length });
    } else if (
      opts.policy.progressivePrewarm &&
      opts.policy.operatingPoint !== "lowline" &&
      this.codec
    ) {
      void this.prewarmScheduler.start();
    }
  }

  private tryAllocateOneWarmWorker(
    role: "warm-worker" | "active-worker" = "warm-worker",
    pageWords = 1024
  ): boolean {
    if (!this.codec) return false;
    const ledgerId = `host-worker-${++nextHostWorkerLedgerSeq}`;
    const res = this.capacityController.getLedger().tryReserve({
      engineId: ledgerId,
      role,
      bytes: this.perWorkerEstimatedBytes,
    });
    if (!res.granted) return false;
    try {
      const machine = new ParticleRv32Machine({
        ir: this.ir,
        coreCodec: this.codec,
        memoryCodec: this.codec,
        erasureMode: this.policy.erasureMode,
        pageWords,
        scheduleMode: this.scheduleMode,
      });
      this.capacityController
        .getLedger()
        .commitActual(ledgerId, machine.observe().memory.measuredResidentHostBytes);
      this.workerPool.push({ machine, ledgerId });
      return true;
    } catch {
      this.capacityController.getLedger().release(ledgerId);
      this.capacityController.recordAllocationFailure(
        this.perWorkerEstimatedBytes,
        1 + this.workerPool.length
      );
      return false;
    }
  }

  private reclaimWorkerCount(count: number): number {
    let reclaimed = 0;
    while (this.workerPool.length > 0 && reclaimed < count) {
      const entry = this.workerPool.pop()!;
      this.capacityController.getLedger().release(entry.ledgerId);
      entry.machine.dispose();
      reclaimed += 1;
    }
    this.capacityController.setLiveCounts({ readyWorkers: this.workerPool.length });
    return reclaimed;
  }

  getOperatingPlan(
    workloadKind: WorkloadKind = "session-default",
    queuedJobs = 1
  ): WorkloadOperatingPlan {
    this.operatingPlan = selectWorkloadOperatingPlan({
      workloadKind,
      operatingPoint: this.capacityController.getOperatingPoint(),
      availableBackends: ["cpu-particle"],
      explicitCodecFamily: this.codecFamily,
      explicitScheduleMode: this.scheduleMode,
      requestedGuestRamBytes: this.particleMachine
        ? this.particleMachine.mem.ramBytes
        : this.policy.defaultGuestRamBytes,
      queuedIndependentJobs: queuedJobs,
      logicalCpuCores: Math.max(1, os.cpus().length),
      deviceName: this.hostDeviceName,
      capacityController: this.capacityController,
      measuredThroughputByProfileId: this.telemetry.getMeasuredThroughputMap(),
      measuredScalingSamples: this.telemetry.getMeasuredScalingSamples(),
    });
    this.jobQueue.updateOperatingLimits({
      throughputOptimumEngines: Math.min(
        this.policy.maxIndependentEngines,
        this.operatingPlan.engineSizing.throughputOptimumEngines
      ),
      economicKneeEngines: this.operatingPlan.engineSizing.economicKneeEngines,
    });
    return this.operatingPlan;
  }

  enqueueWorkload(
    workload: RuntimeWorkloadRequest,
    opts?: { id?: string; priority?: JobPriority; signal?: AbortSignal }
  ): Promise<{ jobId: string; ticket: Promise<RuntimeQueueJobRecord<RuntimeWorkloadResult>> }> {
    this.ensureLive();
    const wk: WorkloadKind = workload.kind;
    this.getOperatingPlan(wk, 1 + this.jobQueue.stats().queuedCount);
    const serialPrimaryState =
      workload.kind === "uart-shell-command" || workload.kind === "rv32-advance";
    return this.jobQueue.enqueue({
      id: opts?.id,
      workloadKind: wk,
      priority: opts?.priority ?? (serialPrimaryState ? "interactive" : "normal"),
      serialPrimaryState,
      estimatedWorkUnits: workload.budget?.maxInstructions ?? 200,
      payload: workload,
      signal: opts?.signal,
    });
  }

  getJobQueueStats(): RuntimeJobQueueStats {
    return this.jobQueue.stats();
  }

  allocate(
    machineSpec: MachineSpec,
    memoryBytes: number
  ): { allocatedEngines: number; guestRamBytes: number; addrBits: number; allocateMs: number } {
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

    if (
      this.requestedMode === "bit-sliced-reference" ||
      this.requestedMode === "exact-float-reference" ||
      !this.codec
    ) {
      const refMode =
        this.requestedMode === "exact-float-reference"
          ? "exact-float-reference"
          : "bit-sliced-reference";
      this.refMachine = new Rv32IrReferenceAdapter(this.ir, {
        exactFloatMode: refMode === "exact-float-reference",
      });
      this.particleMachine = null;
      this.allocateMs = performance.now() - t0;
      this.bootPhase = "allocate";
      return {
        allocatedEngines: engines,
        guestRamBytes: this.ir.manifest.memory.ram_bytes,
        addrBits: this.ir.manifest.memory.ram_addr_bits,
        allocateMs: this.allocateMs,
      };
    }

    if (!this.particleMachine) {
      this.particleMachine = new ParticleRv32Machine({
        ir: this.ir,
        coreCodec: this.codec,
        memoryCodec: this.codec,
        erasureMode: this.policy.erasureMode,
        pageWords: machineSpec.pageWords ?? 1024,
        scheduleMode: this.scheduleMode,
      });
    }
    if (clampedBytes > this.particleMachine.mem.ramBytes) {
      this.particleMachine.mem.growGuestRam(clampedBytes);
    }

    // Scale warm secondary worker machines (`engines - 1`) without mutating primary engine 0
    const targetWorkers = Math.max(0, engines - 1);
    while (this.workerPool.length > targetWorkers) {
      const entry = this.workerPool.pop()!;
      this.capacityController.getLedger().release(entry.ledgerId);
      entry.machine.dispose();
    }
    while (this.workerPool.length < targetWorkers) {
      if (!this.tryAllocateOneWarmWorker("warm-worker", machineSpec.pageWords ?? 1024)) break;
    }
    this.capacityController.setLiveCounts({
      requestedEngines: engines,
      readyWorkers: this.workerPool.length,
    });

    this.refMachine = null;
    this.allocateMs = performance.now() - t0;
    this.bootPhase = "allocate";
    return {
      allocatedEngines: 1 + this.workerPool.length,
      guestRamBytes: this.particleMachine.mem.ramBytes,
      addrBits: this.particleMachine.mem.ramAddrBits,
      allocateMs: this.allocateMs,
    };
  }

  loadKernel(
    image: Uint8Array,
    dtb: Uint8Array,
    fetchMs = 0
  ): { entryPc: number; dtbPa: number; loadMs: number } {
    this.ensureLive();
    this.fetchMs = fetchMs;
    const res = this.particleMachine
      ? this.particleMachine.loadKernel(image, dtb)
      : this.refMachine!.loadKernel(image, dtb);
    this.loadMs = res.loadMs;
    this.bootPhase = "load";
    return res;
  }

  resetCold(entryPc?: number): void {
    this.ensureLive();
    const t0 = performance.now();
    if (this.particleMachine) {
      this.particleMachine.resetCold(entryPc);
    } else {
      this.refMachine!.resetCold(entryPc);
    }
    this.resetMs = performance.now() - t0;
    this.resetToPromptMs = 0;
    this.syncOverheadMs = 0;
    this.totalExecMs = 0;
    this.promptReached = false;
    this.guestMemTotalKb = null;
    this.guestMemAvailKb = null;
    this.uartTranscript = "";
    this.bootPhase = "reset";
  }

  advance(budget: RuntimeBudget): AdvanceResult {
    this.ensureLive();
    if (this.bootPhase === "reset" || this.bootPhase === "load") {
      this.bootPhase = "guest-execution-to-prompt";
    }
    this.primaryBusy = true;
    this.capacityController.setLiveCounts({ primaryActive: true });
    let res: AdvanceResult;
    try {
      res = this.particleMachine
        ? this.particleMachine.advance(budget)
        : this.refMachine!.advance(budget);
    } finally {
      this.primaryBusy = false;
      this.capacityController.setLiveCounts({ primaryActive: false });
    }
    this.totalExecMs += res.elapsedMs;
    if (res.instructions > 0 && res.elapsedMs > 0) {
      this.capacityController.recordUsefulWorkObservation({
        engineCount: 1,
        usefulWorkUnits: res.instructions,
        elapsedMs: res.elapsedMs,
        allocatedBytes: this.particleMachine
          ? this.particleMachine.observe().memory.measuredResidentHostBytes
          : 0,
        isPrimarySerial: true,
        verified: true,
      });
    }
    if (res.uartTxBytes.length > 0) {
      const chunk = Buffer.from(res.uartTxBytes).toString("utf8");
      this.uartTranscript += chunk;
      const memParsed = parseGuestMeminfo(this.uartTranscript);
      if (memParsed.totalKb !== null) this.guestMemTotalKb = memParsed.totalKb;
      if (memParsed.availKb !== null) this.guestMemAvailKb = memParsed.availKb;
      if (!this.promptReached && hasRealUartPrompt(this.uartTranscript)) {
        this.promptReached = true;
        this.resetToPromptMs = this.totalExecMs;
        this.bootPhase = "interactive";
      }
    }
    return res;
  }

  async submit(workload: RuntimeWorkloadRequest): Promise<RuntimeWorkloadResult> {
    this.ensureLive();
    const t0 = performance.now();
    if (workload.kind === "m1-composed-gray-stride") {
      const m1Res = runComposedGrayStrideWorkload({
        logicalStride: workload.m1LogicalStride ?? 1000001,
        inputs: workload.m1Inputs,
        fullRing: workload.m1Inputs ? false : Boolean(workload.m1FullRing),
        codec: this.codec,
      });
      const { outputs, ...metrics } = m1Res;
      return {
        kind: workload.kind,
        elapsedMs: m1Res.totalChargedMs,
        syncMs: 0,
        instructions: m1Res.inputsProcessed,
        cycles: 1, // Composed single-sweep M1 depth contraction on Z/2^20!
        m1Outputs: outputs,
        composedGrayStride: metrics,
      };
    }

    if (workload.kind === "fib200-a10-lut3") {
      const fibRes = runContractedFib200SubgraphWorkload({
        wordGroups32: workload.fibWordGroups32 ?? 512,
        ticks: workload.fibTicks ?? 256,
        codec: this.codec,
      });
      return {
        kind: workload.kind,
        elapsedMs: fibRes.totalChargedMs,
        syncMs: 0,
        instructions: fibRes.machines * fibRes.ticks,
        cycles: fibRes.ticks,
        composedFib200: fibRes,
      };
    }

    if (workload.kind === "reversible-uncompute") {
      if (!this.codec) {
        throw new Error("reversible-uncompute requires a ParticleWordCodec-backed instance");
      }
      const revRes = runReversibleMemoryUncomputeWorkload(
        this.codec,
        workload.reversibleWords ?? 256
      );
      return {
        kind: workload.kind,
        elapsedMs: revRes.elapsedMs,
        syncMs: 0,
        instructions: revRes.wordsTransformed,
        cycles: revRes.wordsTransformed,
        reversibleUncompute: revRes,
      };
    }

    if (workload.kind === "composed-capacity-workload") {
      if (workload.stackedRequest || workload.residentGpuConfig) {
        const cfg = workload.residentGpuConfig;
        const codec = this.codec;
        const ir = this.ir;
        const scheduleMode = this.scheduleMode;
        const erasureMode = this.policy.erasureMode;
        const execRes = await executeStackedCapacityV2(
          workload.stackedRequest
            ? {
                ...workload.stackedRequest,
                backend:
                  workload.stackedRequest.backend ??
                  (codec ? "cpu-particle" : "cpu-reference"),
                runtimeDir: workload.stackedRequest.runtimeDir ?? this.runtimeDir,
                rv32Stage0Executor:
                  workload.stackedRequest.rv32Stage0Executor ??
                  (codec
                    ? (progWords: Uint32Array) => {
                        const stage0Machine = new ParticleRv32Machine({
                          ir,
                          coreCodec: codec,
                          memoryCodec: codec,
                          erasureMode,
                          pageWords: 1024,
                          scheduleMode,
                        });
                        try {
                          stage0Machine.resetCold(RV32_RAM_BASE);
                          stage0Machine.writeMemory(
                            RV32_RAM_BASE,
                            new Uint8Array(
                              progWords.buffer,
                              progWords.byteOffset,
                              progWords.byteLength
                            )
                          );
                          const adv = stage0Machine.advance({
                            maxInstructions: progWords.length + 8,
                            stopOnSyscon: true,
                          });
                          const paramWords9 = new Uint32Array(9);
                          for (let k = 0; k < 9; k++) {
                            paramWords9[k] = stage0Machine.mem.loadBytes(0x1000 + k * 4, 4) >>> 0;
                          }
                          const snap = stage0Machine.snapshot();
                          return {
                            paramWords9,
                            instructions: adv.instructions,
                            cycles: adv.cycles,
                            uartOutput:
                              adv.uartTxBytes.length > 0
                                ? Buffer.from(adv.uartTxBytes).toString("utf8")
                                : "",
                            x10: snap.x[10] >>> 0,
                            x11: snap.x[11] >>> 0,
                          };
                        } finally {
                          stage0Machine.dispose();
                        }
                      }
                    : undefined),
              }
            : {
                nElements: cfg!.nElements,
                backend: codec ? "cpu-particle" : "cpu-reference",
                executionMode: cfg!.executionMode ?? "fused-common-spine",
                oddStride: cfg!.oddStride,
                fibTicks: cfg!.fibTicks,
                crtModuli: cfg!.crtModuli,
                crtDeltas: cfg!.crtDeltas,
                crtSteps: cfg!.crtSteps,
                payloadSeed: cfg!.payloadSeed,
                retainGeometry: cfg!.retainGeometry,
                materializeSwirl1M: cfg!.materializeSwirl1M,
                useVessel: cfg!.useVessel !== undefined ? Boolean(cfg!.useVessel) : true,
                packedInputWords: cfg!.payloadWords,
                inputMode: cfg!.payloadWords ? "caller-packed" : "seeded",
                runtimeDir: this.runtimeDir,
                rv32Stage0Executor: codec
                  ? (progWords: Uint32Array) => {
                      const stage0Machine = new ParticleRv32Machine({
                        ir,
                        coreCodec: codec,
                        memoryCodec: codec,
                        erasureMode,
                        pageWords: 1024,
                        scheduleMode,
                      });
                      try {
                        stage0Machine.resetCold(RV32_RAM_BASE);
                        stage0Machine.writeMemory(
                          RV32_RAM_BASE,
                          new Uint8Array(
                            progWords.buffer,
                            progWords.byteOffset,
                            progWords.byteLength
                          )
                        );
                        const adv = stage0Machine.advance({
                          maxInstructions: progWords.length + 8,
                          stopOnSyscon: true,
                        });
                        const paramWords9 = new Uint32Array(9);
                        for (let k = 0; k < 9; k++) {
                          paramWords9[k] = stage0Machine.mem.loadBytes(0x1000 + k * 4, 4) >>> 0;
                        }
                        const snap = stage0Machine.snapshot();
                        return {
                          paramWords9,
                          instructions: adv.instructions,
                          cycles: adv.cycles,
                          uartOutput:
                            adv.uartTxBytes.length > 0
                              ? Buffer.from(adv.uartTxBytes).toString("utf8")
                              : "",
                          x10: snap.x[10] >>> 0,
                          x11: snap.x[11] >>> 0,
                        };
                      } finally {
                        stage0Machine.dispose();
                      }
                    }
                  : undefined,
              }
        );
        return {
          kind: workload.kind,
          elapsedMs: execRes.timingsMs.totalWallMs,
          syncMs: execRes.timingsMs.d2hMs,
          instructions: execRes.nElements,
          cycles: execRes.descriptor.fibTicks,
          stackedOutputs: execRes.outputWords,
          stackedExecution: execRes,
        };
      }
      if (!this.codec) {
        throw new Error("composed-capacity-workload requires a ParticleWordCodec-backed instance");
      }
      const capRes = runIntegratedComposedCapacityWorkload({
        ir: this.ir,
        codec: this.codec,
        fullM1Ring: workload.m1FullRing ?? true,
        fibWordGroups32: workload.fibWordGroups32 ?? 512,
        fibTicks: workload.fibTicks ?? 256,
      });
      return {
        kind: workload.kind,
        elapsedMs: capRes.totalWallMs,
        syncMs: 0,
        instructions: capRes.rv32Orchestrator.instructionsRetired,
        cycles: capRes.rv32Orchestrator.cyclesExecuted,
        composedCapacity: capRes,
        stateSha256: capRes.rv32Orchestrator.stateSha256,
      };
    }

    if (workload.kind === "independent-batch") {
      if (workload.rv32Programs && workload.rv32Programs.length > 0 && this.codec) {
        const progs = workload.rv32Programs;
        const plan = this.getOperatingPlan("independent-batch", progs.length);
        const targetWorkers = Math.min(
          Math.max(1, progs.length),
          plan.engineSizing.throughputOptimumEngines,
          this.policy.maxIndependentEngines
        );
        const batchSpecs = progs.map((p) => ({
          id: p.id,
          workloadKind: "independent-batch" as const,
          priority: "normal" as const,
          serialPrimaryState: false,
          estimatedWorkUnits: p.maxInstructions,
          payload: {
            kind: "independent-batch" as const,
            rv32Programs: [p],
          },
        }));
        const batchOut = await this.jobQueue.submitBatch(batchSpecs);
        this.spec = {
          ...this.spec,
          independentEngines: 1 + Math.max(targetWorkers, this.workerPool.length),
        };
        const rv32BatchOutputs: NonNullable<RuntimeWorkloadResult["rv32BatchOutputs"]> = [];
        let totalInsns = 0;
        let totalCycles = 0;
        for (const rec of batchOut.records) {
          const item = rec.result?.rv32BatchOutputs?.[0];
          if (item) {
            totalInsns += item.instructions;
            totalCycles += item.cycles;
            rv32BatchOutputs.push(item);
          }
        }
        const elapsed = performance.now() - t0;
        this.telemetry.recordRealWork({
          backend: "cpu-particle",
          codecFamily: this.codecFamily,
          scheduleMode: this.scheduleMode,
          workloadKind: "independent-batch",
          engineCount: Math.max(1, batchOut.peakConcurrentEngines),
          usefulWorkUnits: totalInsns,
          elapsedMs: elapsed,
        });
        this.capacityController.recordUsefulWorkObservation({
          engineCount: Math.max(1, batchOut.peakConcurrentEngines),
          usefulWorkUnits: totalInsns,
          elapsedMs: Math.max(0.05, elapsed),
          allocatedBytes: this.capacityController.getLedger().snapshot().totalReservedBytes,
          verified: true,
        });
        return {
          kind: workload.kind,
          elapsedMs: elapsed,
          syncMs: 0,
          instructions: totalInsns,
          cycles: totalCycles,
          rv32BatchOutputs,
          stateSha256: this.computeStateSha256(),
        };
      }

      const cmds = workload.batchCommands ?? [];
      const batchOutputs: Array<{ index: number; command: string; output: string; elapsedMs: number }> = [];
      let totalInsns = 0;
      let totalCycles = 0;
      for (let i = 0; i < cmds.length; i++) {
        const sub = await this.submit({
          kind: "uart-shell-command",
          command: cmds[i],
          budget: workload.budget,
          promptPattern: workload.promptPattern,
        });
        totalInsns += sub.instructions;
        totalCycles += sub.cycles;
        batchOutputs.push({
          index: i,
          command: cmds[i],
          output: sub.uartOutput ?? "",
          elapsedMs: sub.elapsedMs,
        });
      }
      return {
        kind: workload.kind,
        elapsedMs: performance.now() - t0,
        syncMs: 0,
        instructions: totalInsns,
        cycles: totalCycles,
        batchOutputs,
        stateSha256: this.computeStateSha256(),
      };
    }

    if (workload.kind === "uart-shell-command") {
      // Drain any unread pre-command UART bytes so stale boot prompts never false-match
      this.readUart();
      const cmd = workload.command ?? "";
      const withNl = cmd.endsWith("\n") ? cmd : `${cmd}\n`;
      this.writeUart(withNl);
      const useDefaultPrompt = !workload.promptPattern;
      const promptRe = workload.promptPattern ?? DEFAULT_SHELL_PROMPT_TAIL_RE;
      const maxInsns = workload.budget?.maxInstructions ?? 5_000_000;
      const maxWallMs = workload.budget?.maxWallMs ?? 30_000;
      let totalInsns = 0;
      let totalCycles = 0;
      let out = "";
      const startWall = performance.now();
      while (totalInsns < maxInsns && performance.now() - startWall < maxWallMs) {
        const remWallMs = Math.max(1, maxWallMs - (performance.now() - startWall));
        const stepInsns = Math.min(4096, maxInsns - totalInsns);
        const r = this.advance({
          maxInstructions: stepInsns,
          maxWallMs: remWallMs,
          stopAtPrompt: useDefaultPrompt,
        });
        // Keep internal unread buffer drained while collecting exact delta from `r.uartTxBytes`
        this.readUart();
        totalInsns += r.instructions;
        totalCycles += r.cycles;
        if (r.uartTxBytes.length > 0) {
          out += Buffer.from(r.uartTxBytes).toString("utf8");
          if (promptRe.test(out)) {
            this.bootPhase = "interactive";
            break;
          }
        }
        if (r.cancelled || r.sysconWritten || r.cycles === 0) break;
      }
      return {
        kind: workload.kind,
        elapsedMs: performance.now() - t0,
        syncMs: 0,
        instructions: totalInsns,
        cycles: totalCycles,
        uartOutput: out,
        stateSha256: this.computeStateSha256(),
      };
    }

    this.readUart();
    const r = this.advance(workload.budget ?? { maxInstructions: 1000 });
    this.readUart();
    return {
      kind: workload.kind,
      elapsedMs: r.elapsedMs,
      syncMs: 0,
      instructions: r.instructions,
      cycles: r.cycles,
      uartOutput: r.uartTxBytes.length > 0 ? Buffer.from(r.uartTxBytes).toString("utf8") : "",
      stateSha256: this.computeStateSha256(),
    };
  }

  readUart(): Uint8Array {
    this.ensureLive();
    return this.particleMachine ? this.particleMachine.readUart() : this.refMachine!.readUart();
  }

  writeUart(bytes: Uint8Array | string): void {
    this.ensureLive();
    const raw = typeof bytes === "string" ? new Uint8Array(Buffer.from(bytes, "utf8")) : bytes;
    if (this.particleMachine) {
      this.particleMachine.writeUart(raw);
    } else {
      this.refMachine!.writeUart(raw);
    }
  }

  readMemory(physAddr: number, length: number): Uint8Array {
    this.ensureLive();
    const out = new Uint8Array(length);
    const ofsBase = (physAddr >>> 0) - RV32_RAM_BASE;
    if (this.particleMachine) {
      for (let i = 0; i < length; i++) {
        out[i] = this.particleMachine.mem.loadBytes(ofsBase + i, 1) & 0xff;
      }
      return out;
    }
    for (let i = 0; i < length; i++) {
      out[i] = this.refMachine!.mem.loadBytes(ofsBase + i, 1) & 0xff;
    }
    return out;
  }

  writeMemory(physAddr: number, data: Uint8Array): void {
    this.ensureLive();
    if (this.particleMachine) {
      this.particleMachine.writeMemory(physAddr, data);
    } else {
      this.refMachine!.writeMemory(physAddr, data);
    }
  }

  growMemory(newGuestBytes: number): { oldBytes: number; newBytes: number; addrBits: number } {
    this.ensureLive();
    if (!this.particleMachine) {
      throw new Error("Dynamic guest RAM grow requires ParticleMemory-backed instance");
    }
    return this.particleMachine.mem.growGuestRam(newGuestBytes);
  }

  snapshot(): Rv32ArchState {
    this.ensureLive();
    return this.particleMachine ? this.particleMachine.snapshot() : this.refMachine!.snapshot();
  }

  computeStateSha256(): string {
    this.ensureLive();
    if (this.particleMachine) {
      return this.particleMachine.computeStateSha256();
    }
    return computeCanonicalStateSha256(this.refMachine!.snapshot(), this.refMachine!.mem.words);
  }

  observe(): RuntimeObservation {
    this.ensureLive();
    const dagLevels =
      this.ir.levels.comb_fetch.num_levels +
      this.ir.levels.comb_pre.num_levels +
      this.ir.levels.comb_post.num_levels;

    const resetToPrefix = this.totalExecMs;
    const overhead = this.fetchMs + this.compileMs + this.allocateMs + this.loadMs + this.resetMs;
    const resetToPrompt = this.promptReached ? this.resetToPromptMs : null;
    const clickToPrompt = resetToPrompt === null ? null : overhead + resetToPrompt;
    const clickToPrefix = overhead + resetToPrefix;

    if (this.particleMachine) {
      const pObs = this.particleMachine.observe();
      const mem = pObs.memory;
      const committedBytes = mem.allocatedWords * 4;
      const availBytes = Math.max(0, mem.logicalGuestBytes - committedBytes);
      const totalAllocatedParticles = pObs.counts.coreAllocatedParticles + mem.allocatedParticles;
      const margin: RuntimeErrorMargin =
        this.codecFamily === "pass_h"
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

      const rwBytes = Number(mem.totalWordReads + mem.totalWordWrites) * 4;
      const bw =
        this.totalExecMs > 0.05 ? Math.round(rwBytes / (this.totalExecMs / 1000)) : null;

      return {
        contractVersion: AQUARIUS_RUNTIME_CONTRACT_VERSION,
        adapter: pObs.adapter,
        backend: "cpu-fp32-particle",
        deviceName: `Host FP32 (${process.arch})`,
        actualMode: pObs.actualMode as RuntimeMode,
        bufferOwnership: "host-typed-array",
        bootPhase: this.bootPhase,
        coldBootDefault: true,
        promptReached: this.promptReached,
        fallbackReason: this.fallbackReason,
        allocation: {
          isa: this.spec.isa,
          independentEngines: this.spec.independentEngines ?? 1,
          intraMachineWorkgroups: this.spec.intraMachineWorkgroups ?? 1,
        },
        counts: {
          coreLogicalJunctions: pObs.counts.coreJunctions,
          ramLogicalJunctions: pObs.counts.ramLogicalJunctions,
          totalLogicalJunctions: pObs.counts.totalLogicalJunctions,
          dagCriticalPathLevels: dagLevels,
          instructions: pObs.counts.instructions,
          cycles: pObs.counts.cycles,
          coreStructuralEvals: pObs.counts.coreStructuralEvals,
          coreRelaxEvals: pObs.counts.coreRelaxEvals,
          ramJunctionEvals: mem.totalJunctionEvals,
          coreAllocatedParticles: pObs.counts.coreAllocatedParticles,
          totalAllocatedParticles,
          particleEncodeOps: pObs.counts.coreParticleEncodeOps + mem.particleEncodeOps,
          particleDecodeOps: pObs.counts.coreParticleDecodeOps + mem.particleDecodeOps,
          particleRoundtripOps: pObs.counts.coreParticleRoundtripOps + mem.particleRoundtripOps,
          totalParticleOps: pObs.counts.totalParticleOps,
          coreDiscardedBits: pObs.counts.coreDiscardedBits,
        },
        memory: {
          requestedGuestBytes: mem.logicalGuestBytes,
          committedGuestBytes: committedBytes,
          availableGuestBytes: availBytes,
          guestMeminfoTotalKb: this.guestMemTotalKb,
          guestMeminfoAvailableKb: this.guestMemAvailKb,
          addrBits: mem.addrBits,
          allocatedPages: mem.allocatedPages,
          dirtyPages: mem.dirtyPages,
          allocatedParticles: mem.allocatedParticles,
          bitsPerParticle: mem.bitsPerParticle,
          usableIntegerBitsPerParticle: mem.usableIntegerBitsPerParticle,
          logicalEncodedBits: Math.round(totalAllocatedParticles * mem.bitsPerParticle),
          logicalRamJunctions: mem.logicalRamJunctions,
          evalsPerWordRead: mem.evalsPerWordRead,
          measuredResidentHostBytes: mem.measuredResidentHostBytes,
          measuredGpuBufferBytes: 0,
          sharedTableBytes: mem.sharedTableBytes,
          erasureMode: mem.erasureMode,
          retainedAncillaBits: mem.retainedAncillaBits,
          discardedBits: mem.discardedBits,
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
        sampleCoords: pObs.lastCoreCoords,
        schedule: {
          mode: pObs.schedule.mode,
          rawBarriersPerCycle: pObs.counts.rawBarriersPerCycle,
          contractedBarriersPerCycle: pObs.counts.contractedBarriersPerCycle,
          barrierReductionRatio: pObs.schedule.barrierReductionRatio,
          setupCompileMs: pObs.schedule.setupCompileMs,
          scheduleTableBytes: pObs.schedule.scheduleTableBytes,
          rawCombGates: pObs.schedule.rawCombGates,
          contractedLut3Count: pObs.schedule.contractedLut3Count,
        },
        operatingPolicy: {
          policy: "peak-sustained-useful-throughput",
          workloadKind: this.operatingPlan.workloadKind,
          chosenProfileId: `cpu-particle:${this.codecFamily}:${this.scheduleMode}`,
          codecFamily: this.codecFamily,
          economicKneeEngines: this.operatingPlan.engineSizing.economicKneeEngines,
          throughputOptimumEngines: this.operatingPlan.engineSizing.throughputOptimumEngines,
          warmPoolWorkers: this.workerPool.length,
          idleBackgroundLoops: 0,
          fakeSeedWorkItems: 0,
          densitySelectionReason: this.operatingPlan.reason,
          queueStats: this.jobQueue.stats(),
          capacityTelemetry: this.capacityController.snapshot(),
        },
      };
    }

    const rObs = this.refMachine!.observe();
    const guestRamBytes = rObs.memoryBytes.requestedGuestBytes;
    const rwBytesRef = Number(rObs.counts.ramWordReads + rObs.counts.ramWordWrites) * 4;
    const bwRef =
      this.totalExecMs > 0.05 ? Math.round(rwBytesRef / (this.totalExecMs / 1000)) : null;

    return {
      contractVersion: AQUARIUS_RUNTIME_CONTRACT_VERSION,
      adapter: rObs.adapter,
      backend: "cpu-ir-reference",
      deviceName: `Host Reference (${process.arch})`,
      actualMode: rObs.actualMode,
      bufferOwnership: "host-typed-array",
      bootPhase: this.bootPhase,
      coldBootDefault: true,
      promptReached: this.promptReached,
      fallbackReason: this.fallbackReason,
      allocation: {
        isa: this.spec.isa,
        independentEngines: this.spec.independentEngines ?? 1,
        intraMachineWorkgroups: this.spec.intraMachineWorkgroups ?? 1,
      },
      counts: {
        coreLogicalJunctions: rObs.counts.coreJunctions,
        ramLogicalJunctions: BigInt(rObs.counts.ramLogicalJunctions),
        totalLogicalJunctions:
          BigInt(rObs.counts.coreJunctions) + BigInt(rObs.counts.ramLogicalJunctions),
        dagCriticalPathLevels: dagLevels,
        instructions: rObs.counts.instructions,
        cycles: rObs.counts.cycles,
        coreStructuralEvals: rObs.counts.coreStructuralEvals,
        coreRelaxEvals: rObs.counts.coreRelaxEvals,
        ramJunctionEvals: rObs.counts.ramJunctionEvals,
        coreAllocatedParticles: 0,
        totalAllocatedParticles: 0,
        particleEncodeOps: 0n,
        particleDecodeOps: 0n,
        particleRoundtripOps: 0n,
        totalParticleOps: 0n,
        coreDiscardedBits: 0n,
      },
      memory: {
        requestedGuestBytes: guestRamBytes,
        committedGuestBytes: rObs.memoryBytes.committedGuestBytes,
        availableGuestBytes: 0,
        guestMeminfoTotalKb: this.guestMemTotalKb,
        guestMeminfoAvailableKb: this.guestMemAvailKb,
        addrBits: this.ir.manifest.memory.ram_addr_bits,
        allocatedPages: guestRamBytes / 4096,
        dirtyPages: 0,
        allocatedParticles: 0,
        bitsPerParticle: 0,
        usableIntegerBitsPerParticle: 0,
        logicalEncodedBits: guestRamBytes * 8,
        logicalRamJunctions: BigInt(rObs.counts.ramLogicalJunctions),
        evalsPerWordRead: BigInt(this.ir.manifest.memory.evals_per_word_read),
        measuredResidentHostBytes: rObs.memoryBytes.measuredResidentBytes,
        measuredGpuBufferBytes: 0,
        sharedTableBytes: 0,
        erasureMode: "discard-labeled",
        retainedAncillaBits: 0n,
        discardedBits: 0n,
        bandwidthBytesPerSec: bwRef,
      },
      timings: {
        fetchMs: this.fetchMs,
        compileMs: this.compileMs,
        allocateMs: this.allocateMs,
        loadMs: this.loadMs,
        resetMs: this.resetMs,
        resetToPrefixMs: resetToPrefix,
        resetToPromptMs: resetToPrompt,
        syncOverheadMs: 0,
        clickToPrefixMs: clickToPrefix,
        clickToPromptMs: clickToPrompt,
        totalExecMs: this.totalExecMs,
      },
      errorMargin: {
        minSafetyMargin: Infinity,
        marginPsi: Infinity,
        marginLam: Infinity,
        marginShell: Infinity,
        observedErrors: 0,
      },
      sampleCoords: null,
    };
  }

  getCapacityTelemetry(): CapacityTelemetrySnapshot {
    return this.capacityController.snapshot();
  }

  setOperatingPoint(point: PerformanceOperatingPoint): CapacityTelemetrySnapshot {
    if (point === "lowline") {
      this.prewarmScheduler.cancel();
      this.capacityController.setOperatingPoint("lowline");
      this.reclaimIdleWorkers();
      this.getOperatingPlan("session-default", 1);
      return this.capacityController.snapshot();
    }
    this.capacityController.setOperatingPoint("midpoint-elastic");
    this.getOperatingPlan("session-default", 1);
    if (this.policy.progressivePrewarm && !this.disposed && this.codec) {
      void this.prewarmScheduler.start();
    }
    return this.capacityController.snapshot();
  }

  setThermalState(thermalState: ThermalPressureState): CapacityTelemetrySnapshot {
    this.capacityController.setThermalState(thermalState);
    if (thermalState === "critical" || thermalState === "serious") {
      if (thermalState === "critical") this.prewarmScheduler.cancel();
      this.reclaimIdleWorkers({ idlePressure: true });
    }
    this.getOperatingPlan("session-default", 1);
    return this.capacityController.snapshot();
  }

  reclaimIdleWorkers(opts?: { idlePressure?: boolean }): {
    reclaimed: number;
    remainingWarmWorkers: number;
    snapshot: CapacityTelemetrySnapshot;
  } {
    this.capacityController.setLiveCounts({ readyWorkers: this.workerPool.length });
    const plan = this.capacityController.computeIdleReclaimCount(this.workerPool.length, opts);
    const reclaimed = plan.reclaimCount > 0 ? this.reclaimWorkerCount(plan.reclaimCount) : 0;
    return {
      reclaimed,
      remainingWarmWorkers: this.workerPool.length,
      snapshot: this.capacityController.snapshot(),
    };
  }

  cancel(): void {
    if (!this.disposed) {
      this.prewarmScheduler.cancel();
      this.jobQueue.cancelAll();
      if (this.particleMachine) this.particleMachine.cancel();
      else this.refMachine?.cancel();
      for (const w of this.workerPool) w.machine.cancel();
    }
  }

  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.prewarmScheduler.cancel();
      this.jobQueue.dispose();
      for (const w of this.workerPool) {
        this.capacityController.getLedger().release(w.ledgerId);
        w.machine.dispose();
      }
      this.workerPool.length = 0;
      this.capacityController.setLiveCounts({ activeWorkers: 0, readyWorkers: 0 });
      this.particleMachine?.dispose();
      this.refMachine?.dispose();
    }
  }

  private ensureLive(): void {
    if (this.disposed) {
      throw new Error("AquariusEngineInstance has been disposed");
    }
  }
}

export class MetalUnifiedRuntimeInstance implements AquariusEngineInstance {
  readonly contractVersion = AQUARIUS_RUNTIME_CONTRACT_VERSION;

  private readonly adapter: MetalParticleRv32Adapter;
  private readonly ir: LoadedRv32Ir;
  private readonly policy: Required<RuntimePolicy>;
  private readonly codecFamily: "pass_h" | "pass_d";
  private cachedObs: MetalRv32Observation;

  private spec: MachineSpec = { isa: "rv32ima", independentEngines: 1, intraMachineWorkgroups: 1 };
  private bootPhase: BootPhase = "allocate";

  private fetchMs = 0;
  private compileMs = 0;
  private allocateMs = 0;
  private loadMs = 0;
  private resetMs = 0;
  private resetToPromptMs = 0;
  private syncOverheadMs = 0;
  private totalExecMs = 0;
  private promptReached = false;
  private guestMemTotalKb: number | null = null;
  private guestMemAvailKb: number | null = null;
  private uartTranscript = "";
  private disposed = false;

  constructor(opts: {
    adapter: MetalParticleRv32Adapter;
    initialObservation: MetalRv32Observation;
    ir: LoadedRv32Ir;
    codecFamily: "pass_h" | "pass_d";
    policy: Required<RuntimePolicy>;
    compileMs: number;
    allocateMs: number;
  }) {
    this.adapter = opts.adapter;
    this.cachedObs = opts.initialObservation;
    this.ir = opts.ir;
    this.codecFamily = opts.codecFamily;
    this.policy = opts.policy;
    this.compileMs = opts.compileMs;
    this.allocateMs = opts.allocateMs;
    this.spec = {
      isa: "rv32ima",
      independentEngines: 1,
      intraMachineWorkgroups: opts.initialObservation.threadgroupSize,
    };
  }

  async allocate(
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
      intraMachineWorkgroups: Math.max(
        1,
        machineSpec.intraMachineWorkgroups ?? this.cachedObs.threadgroupSize
      ),
    };

    if (clampedBytes > this.cachedObs.memory.logicalGuestBytes) {
      await this.adapter.growMemory(clampedBytes);
      this.cachedObs = await this.adapter.observe();
    }

    const guestRamBytes = this.cachedObs.memory.logicalGuestBytes;
    const addrBits = Math.round(Math.log2(guestRamBytes / 4));
    this.allocateMs = performance.now() - t0;
    this.bootPhase = "allocate";
    return {
      allocatedEngines: engines,
      guestRamBytes,
      addrBits,
      allocateMs: this.allocateMs,
    };
  }

  async loadKernel(
    image: Uint8Array,
    dtb: Uint8Array,
    fetchMs = 0
  ): Promise<{ entryPc: number; dtbPa: number; loadMs: number }> {
    this.ensureLive();
    this.fetchMs = fetchMs;
    const res = await this.adapter.loadKernel(image, dtb);
    this.loadMs = res.loadMs;
    this.cachedObs = await this.adapter.observe();
    this.bootPhase = "load";
    return res;
  }

  async resetCold(entryPc?: number): Promise<void> {
    this.ensureLive();
    const r = await this.adapter.resetCold(entryPc);
    this.resetMs = r.resetMs;
    this.resetToPromptMs = 0;
    this.syncOverheadMs = 0;
    this.totalExecMs = 0;
    this.promptReached = false;
    this.guestMemTotalKb = null;
    this.guestMemAvailKb = null;
    this.uartTranscript = "";
    this.cachedObs = await this.adapter.observe();
    this.bootPhase = "reset";
  }

  async advance(budget: RuntimeBudget): Promise<AdvanceResult> {
    this.ensureLive();
    if (this.bootPhase === "reset" || this.bootPhase === "load") {
      this.bootPhase = "guest-execution-to-prompt";
    }
    const res = await this.adapter.advance(budget);
    this.totalExecMs += res.elapsedMs;
    this.syncOverheadMs += res.hostOrchestrationMs;
    if (res.uartTxBytes.length > 0) {
      const chunk = Buffer.from(res.uartTxBytes).toString("utf8");
      this.uartTranscript += chunk;
      const memParsed = parseGuestMeminfo(this.uartTranscript);
      if (memParsed.totalKb !== null) this.guestMemTotalKb = memParsed.totalKb;
      if (memParsed.availKb !== null) this.guestMemAvailKb = memParsed.availKb;
      if (!this.promptReached && (res.promptReached || hasRealUartPrompt(this.uartTranscript))) {
        this.promptReached = true;
        this.resetToPromptMs = this.totalExecMs;
        this.bootPhase = "interactive";
      }
    }
    this.cachedObs = await this.adapter.observe();
    return {
      instructions: res.instructions,
      cycles: res.cycles,
      elapsedMs: res.elapsedMs,
      uartTxBytes: res.uartTxBytes,
      sysconWritten: res.sysconWritten,
      sysconVal: res.sysconVal,
      cancelled: res.cancelled,
    };
  }

  async submit(workload: RuntimeWorkloadRequest): Promise<RuntimeWorkloadResult> {
    this.ensureLive();
    const t0 = performance.now();
    if (workload.kind === "m1-composed-gray-stride") {
      const m1Res = runComposedGrayStrideWorkload({
        logicalStride: workload.m1LogicalStride ?? 1000001,
        inputs: workload.m1Inputs,
        fullRing: workload.m1Inputs ? false : Boolean(workload.m1FullRing),
      });
      const { outputs, ...metrics } = m1Res;
      return {
        kind: workload.kind,
        elapsedMs: m1Res.totalChargedMs,
        syncMs: 0,
        instructions: m1Res.inputsProcessed,
        cycles: 1,
        m1Outputs: outputs,
        composedGrayStride: metrics,
      };
    }

    if (workload.kind === "fib200-a10-lut3") {
      const fibRes = runContractedFib200SubgraphWorkload({
        wordGroups32: workload.fibWordGroups32 ?? 512,
        ticks: workload.fibTicks ?? 256,
      });
      return {
        kind: workload.kind,
        elapsedMs: fibRes.totalChargedMs,
        syncMs: 0,
        instructions: fibRes.machines * fibRes.ticks,
        cycles: fibRes.ticks,
        composedFib200: fibRes,
      };
    }

    if (workload.kind === "composed-capacity-workload") {
      if (workload.stackedRequest) {
        const execRes = await executeStackedCapacityV2({
          ...workload.stackedRequest,
          backend: "metal",
          allowFallback: false,
        });
        return {
          kind: workload.kind,
          elapsedMs: execRes.timingsMs.totalWallMs,
          syncMs: execRes.timingsMs.d2hMs,
          instructions: execRes.nElements,
          cycles: execRes.descriptor.fibTicks,
          stackedOutputs: execRes.outputWords,
          stackedExecution: execRes,
        };
      }
      const cfg: ResidentStackedCapacityConfig = workload.residentGpuConfig ?? {
        nElements: Math.max(32, ((workload.fibWordGroups32 ?? 256) * 32) & ~31),
        oddStride: workload.m1LogicalStride ?? 1000001,
        fibTicks: workload.fibTicks ?? 256,
        crtModuli: [1048571, 262139, 1048573],
        crtSteps: STACKED_DEFAULT_CRT_STEPS,
        payloadSeed: 0x20261130,
        executionMode: "fused-common-spine",
        retainGeometry: false,
        materializeSwirl1M: false,
        useVessel: true,
      };
      const res = await this.adapter.runResidentStackedCapacity(cfg);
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

    if (workload.kind === "independent-batch") {
      if (workload.rv32Programs && workload.rv32Programs.length > 0) {
        const rv32BatchOutputs: NonNullable<RuntimeWorkloadResult["rv32BatchOutputs"]> = [];
        let totalInsns = 0;
        let totalCycles = 0;
        for (let i = 0; i < workload.rv32Programs.length; i++) {
          const p = workload.rv32Programs[i];
          const tw0 = performance.now();
          const entryPc = (p.entryPc ?? RV32_RAM_BASE) >>> 0;
          await this.adapter.resetCold(entryPc, 0);
          await this.adapter.writeMemory(entryPc, p.programBytes);
          const step = await this.adapter.advance({
            maxInstructions: p.maxInstructions,
            stopOnSyscon: true,
          });
          const snap = await this.adapter.snapshot();
          const sha = await this.adapter.computeStateSha256();
          const x10 = snap.x[10] >>> 0;
          const wElapsed = Math.max(0.01, performance.now() - tw0);
          totalInsns += step.instructions;
          totalCycles += step.cycles;
          rv32BatchOutputs.push({
            id: p.id,
            engineIndex: i + 1,
            x10,
            instructions: step.instructions,
            cycles: step.cycles,
            elapsedMs: wElapsed,
            matchedExpectation: p.expectedX10 === undefined || x10 === (p.expectedX10 >>> 0),
            stateSha256: sha,
          });
        }
        this.cachedObs = await this.adapter.observe();
        return {
          kind: workload.kind,
          elapsedMs: performance.now() - t0,
          syncMs: 0,
          instructions: totalInsns,
          cycles: totalCycles,
          rv32BatchOutputs,
          stateSha256: rv32BatchOutputs[rv32BatchOutputs.length - 1]?.stateSha256,
        };
      }
      const cmds = workload.batchCommands ?? [];
      const batchOutputs: Array<{ index: number; command: string; output: string; elapsedMs: number }> = [];
      let totalInsns = 0;
      let totalCycles = 0;
      let totalSyncMs = 0;
      for (let i = 0; i < cmds.length; i++) {
        const sub = await this.submit({
          kind: "uart-shell-command",
          command: cmds[i],
          budget: workload.budget,
          promptPattern: workload.promptPattern,
        });
        totalInsns += sub.instructions;
        totalCycles += sub.cycles;
        totalSyncMs += sub.syncMs;
        batchOutputs.push({
          index: i,
          command: cmds[i],
          output: sub.uartOutput ?? "",
          elapsedMs: sub.elapsedMs,
        });
      }
      const tSync0 = performance.now();
      const stateSha256 = await this.computeStateSha256();
      totalSyncMs += performance.now() - tSync0;
      return {
        kind: workload.kind,
        elapsedMs: performance.now() - t0,
        syncMs: totalSyncMs,
        instructions: totalInsns,
        cycles: totalCycles,
        batchOutputs,
        stateSha256,
      };
    }

    if (workload.kind === "uart-shell-command") {
      // Drain any unread pre-command UART bytes so stale boot prompts never false-match
      await this.adapter.readUart();
      const cmd = workload.command ?? "";
      const withNl = cmd.endsWith("\n") ? cmd : `${cmd}\n`;
      await this.writeUart(withNl);
      const useDefaultPrompt = !workload.promptPattern;
      const promptRe = workload.promptPattern ?? DEFAULT_SHELL_PROMPT_TAIL_RE;
      const maxInsns = workload.budget?.maxInstructions ?? 5_000_000;
      const maxWallMs = workload.budget?.maxWallMs ?? 30_000;
      let totalInsns = 0;
      let totalCycles = 0;
      let syncMs = 0;
      let out = "";
      const startWall = performance.now();
      const prevSyncMs = this.syncOverheadMs;
      while (totalInsns < maxInsns && performance.now() - startWall < maxWallMs) {
        const remWallMs = Math.max(1, maxWallMs - (performance.now() - startWall));
        const stepInsns = Math.min(4096, maxInsns - totalInsns);
        const r = await this.advance({
          maxInstructions: stepInsns,
          maxWallMs: remWallMs,
          stopAtPrompt: useDefaultPrompt,
        });
        await this.adapter.readUart();
        totalInsns += r.instructions;
        totalCycles += r.cycles;
        if (r.uartTxBytes.length > 0) {
          out += Buffer.from(r.uartTxBytes).toString("utf8");
          if (promptRe.test(out)) {
            this.bootPhase = "interactive";
            break;
          }
        }
        if (r.cancelled || r.sysconWritten || r.cycles === 0) break;
      }
      syncMs += Math.max(0, this.syncOverheadMs - prevSyncMs);
      const tSyncSha = performance.now();
      const stateSha256 = await this.computeStateSha256();
      syncMs += performance.now() - tSyncSha;
      return {
        kind: workload.kind,
        elapsedMs: performance.now() - t0,
        syncMs,
        instructions: totalInsns,
        cycles: totalCycles,
        uartOutput: out,
        stateSha256,
      };
    }

    await this.adapter.readUart();
    const prevSync = this.syncOverheadMs;
    const r = await this.advance(workload.budget ?? { maxInstructions: 1000 });
    await this.adapter.readUart();
    const tSha0 = performance.now();
    const stateSha256 = await this.computeStateSha256();
    const syncMs = Math.max(0, this.syncOverheadMs - prevSync) + (performance.now() - tSha0);
    return {
      kind: workload.kind,
      elapsedMs: r.elapsedMs,
      syncMs,
      instructions: r.instructions,
      cycles: r.cycles,
      uartOutput: r.uartTxBytes.length > 0 ? Buffer.from(r.uartTxBytes).toString("utf8") : "",
      stateSha256,
    };
  }

  readUart(): Promise<Uint8Array> {
    this.ensureLive();
    return this.adapter.readUart();
  }

  writeUart(bytes: Uint8Array | string): Promise<void> {
    this.ensureLive();
    const raw = typeof bytes === "string" ? new Uint8Array(Buffer.from(bytes, "utf8")) : bytes;
    return this.adapter.writeUart(raw);
  }

  readMemory(physAddr: number, length: number): Promise<Uint8Array> {
    this.ensureLive();
    return this.adapter.readMemory(physAddr, length);
  }

  async writeMemory(physAddr: number, data: Uint8Array): Promise<void> {
    this.ensureLive();
    await this.adapter.writeMemory(physAddr, data);
    this.cachedObs = await this.adapter.observe();
  }

  async growMemory(
    newGuestBytes: number
  ): Promise<{ oldBytes: number; newBytes: number; addrBits: number }> {
    this.ensureLive();
    const grown = await this.adapter.growMemory(newGuestBytes);
    this.cachedObs = await this.adapter.observe();
    return grown;
  }

  snapshot(): Promise<Rv32ArchState> {
    this.ensureLive();
    return this.adapter.snapshot();
  }

  computeStateSha256(): Promise<string> {
    this.ensureLive();
    return this.adapter.computeStateSha256();
  }

  observe(): RuntimeObservation {
    this.ensureLive();
    const mObs = this.cachedObs;
    const dagLevels =
      this.ir.levels.comb_fetch.num_levels +
      this.ir.levels.comb_pre.num_levels +
      this.ir.levels.comb_post.num_levels;

    const resetToPrefix = this.totalExecMs;
    const overhead = this.fetchMs + this.compileMs + this.allocateMs + this.loadMs + this.resetMs;
    const resetToPrompt = this.promptReached ? this.resetToPromptMs : null;
    const clickToPrompt = resetToPrompt === null ? null : overhead + resetToPrompt;
    const clickToPrefix = overhead + resetToPrefix;

    const mem = mObs.memory;
    const committedBytes = mem.allocatedWords * 4;
    const availBytes = Math.max(0, mem.logicalGuestBytes - committedBytes);
    const totalAllocatedParticles = mObs.counts.coreAllocatedParticles + mem.allocatedParticles;
    const addrBits = Math.round(Math.log2(mem.logicalGuestBytes / 4));
    const sharedTableBytes = this.codecFamily === "pass_h" ? 32768 + 164 : 163840 + 1756;

    const margin: RuntimeErrorMargin =
      this.codecFamily === "pass_h"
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

    const rwBytes = Number(mObs.counts.ramWordReads + mObs.counts.ramWordWrites) * 4;
    const bw =
      this.totalExecMs > 0.05 ? Math.round(rwBytes / (this.totalExecMs / 1000)) : null;

    return {
      contractVersion: AQUARIUS_RUNTIME_CONTRACT_VERSION,
      adapter: mObs.adapter,
      backend: "metal",
      deviceName: mObs.gpuDevice,
      actualMode: mObs.actualMode,
      bufferOwnership: mObs.bufferOwnership,
      bootPhase: this.bootPhase,
      coldBootDefault: true,
      promptReached: this.promptReached,
      fallbackReason: null,
      allocation: {
        isa: this.spec.isa,
        independentEngines: this.spec.independentEngines ?? 1,
        intraMachineWorkgroups: this.spec.intraMachineWorkgroups ?? mObs.threadgroupSize,
      },
      counts: {
        coreLogicalJunctions: mObs.counts.coreJunctions,
        ramLogicalJunctions: mObs.counts.ramLogicalJunctions,
        totalLogicalJunctions: mObs.counts.totalLogicalJunctions,
        dagCriticalPathLevels: dagLevels,
        instructions: mObs.counts.instructions,
        cycles: mObs.counts.cycles,
        coreStructuralEvals: mObs.counts.coreStructuralEvals,
        coreRelaxEvals: mObs.counts.coreRelaxEvals,
        ramJunctionEvals: mObs.counts.ramJunctionEvals,
        coreAllocatedParticles: mObs.counts.coreAllocatedParticles,
        totalAllocatedParticles,
        particleEncodeOps:
          mObs.counts.coreParticleEncodeOps + mObs.counts.ramParticleEncodeOps,
        particleDecodeOps:
          mObs.counts.coreParticleDecodeOps + mObs.counts.ramParticleDecodeOps,
        particleRoundtripOps: mObs.counts.ramParticleRoundtripOps,
        totalParticleOps: mObs.counts.totalParticleOps,
        coreDiscardedBits: mObs.counts.coreDiscardedBits,
      },
      memory: {
        requestedGuestBytes: mem.logicalGuestBytes,
        committedGuestBytes: committedBytes,
        availableGuestBytes: availBytes,
        guestMeminfoTotalKb: this.guestMemTotalKb,
        guestMeminfoAvailableKb: this.guestMemAvailKb,
        addrBits,
        allocatedPages: mem.allocatedPages,
        dirtyPages: mem.dirtyPages,
        allocatedParticles: mem.allocatedParticles,
        bitsPerParticle: mem.bitsPerParticle,
        usableIntegerBitsPerParticle: this.codecFamily === "pass_h" ? 54 : 16,
        logicalEncodedBits: Math.round(totalAllocatedParticles * mem.bitsPerParticle),
        logicalRamJunctions: mObs.counts.ramLogicalJunctions,
        evalsPerWordRead: BigInt(this.ir.manifest.memory.evals_per_word_read),
        measuredResidentHostBytes: 0,
        measuredGpuBufferBytes: mem.measuredResidentGpuBytes,
        sharedTableBytes,
        erasureMode: mObs.erasureMode,
        retainedAncillaBits: mObs.counts.ramRetainedAncillaBits,
        discardedBits: mObs.counts.ramDiscardedBits,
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
      sampleCoords: mObs.lastCoreCoords,
    };
  }

  cancel(): void {
    if (!this.disposed) {
      this.adapter.cancel();
    }
  }

  async dispose(): Promise<void> {
    if (!this.disposed) {
      this.disposed = true;
      await this.adapter.dispose();
    }
  }

  private ensureLive(): void {
    if (this.disposed) {
      throw new Error("AquariusEngineInstance has been disposed");
    }
  }
}

export function createMetalBackendDriver(): AcceleratedRv32BackendDriver {
  return {
    name: "metal-particle-rv32",
    backend: "metal",
    deviceName: "Apple Metal GPU",
    bufferOwnership: "metal-gpu-private",

    isSupported(device: RuntimeDeviceSpec): boolean {
      if (process.platform !== "darwin" && !device.metalHostBinaryPath) {
        return false;
      }
      if (device.mode && device.mode !== "coordinate") {
        return false;
      }
      const runtimeDir = device.runtimeDir ?? defaultRuntimeDir();
      const probe = MetalParticleRv32Adapter.probeMetalAvailable({
        runtimeDir,
        hostBinaryPath: device.metalHostBinaryPath,
        metalKernelPath: device.metalKernelPath,
      });
      return probe.available;
    },

    probeReason(device: RuntimeDeviceSpec, runtimeDir: string): string | null {
      if (process.platform !== "darwin" && !device.metalHostBinaryPath) {
        return `Metal GPU backend requires macOS (current platform: ${process.platform})`;
      }
      if (device.mode && device.mode !== "coordinate") {
        return `Metal GPU backend supports 'coordinate' mode (requested '${device.mode}')`;
      }
      const probe = MetalParticleRv32Adapter.probeMetalAvailable({
        runtimeDir,
        hostBinaryPath: device.metalHostBinaryPath,
        metalKernelPath: device.metalKernelPath,
      });
      return probe.available ? null : (probe.reason ?? "Metal GPU device unavailable");
    },

    async createInstance(
      device: RuntimeDeviceSpec,
      policy: RuntimePolicy,
      ir: LoadedRv32Ir,
      runtimeDir: string,
      hostCompileMs: number
    ): Promise<AquariusEngineInstance> {
      const tAlloc0 = performance.now();
      const plan = selectWorkloadOperatingPlan({
        workloadKind: device.workloadKind ?? "session-default",
        availableBackends: ["metal", "cpu-particle"],
        explicitBackend: "metal",
        explicitCodecFamily: device.codecFamily,
        requestedGuestRamBytes: policy.defaultGuestRamBytes ?? 16 * 1024 * 1024,
        safeResidentBudgetBytes: Math.max(256 * 1024 * 1024, Math.floor(os.totalmem() * 0.6)),
      });
      const codecFamily = plan.chosenCodecFamily;
      const fullPolicy: Required<RuntimePolicy> = {
        erasureMode: policy.erasureMode ?? "discard-labeled",
        defaultGuestRamBytes: policy.defaultGuestRamBytes ?? 16 * 1024 * 1024,
        maxGuestRamBytes: policy.maxGuestRamBytes ?? 1024 * 1024 * 1024,
        maxIndependentEngines: policy.maxIndependentEngines ?? 4096,
        stepBudgetMs: policy.stepBudgetMs ?? 40,
        allowFallback: policy.allowFallback ?? true,
        allowLabeledRestore: policy.allowLabeledRestore ?? false,
        maxQueueDepth: policy.maxQueueDepth ?? 1024,
        backpressureMode: policy.backpressureMode ?? "reject",
        prewarmWorkers: policy.prewarmWorkers ?? -1,
        operatingPoint: policy.operatingPoint ?? "midpoint-elastic",
        progressivePrewarm: policy.progressivePrewarm ?? (policy.prewarmWorkers === undefined),
        callerBudgetBytes: policy.callerBudgetBytes ?? 0,
      };

      const adapter = await MetalParticleRv32Adapter.create({
        codec: codecFamily,
        tgSize: device.metalTgSize,
        poolPages: device.metalPoolPages ?? 1536,
        runtimeDir,
        metalKernelPath: device.metalKernelPath,
        hostBinaryPath: device.metalHostBinaryPath,
      });

      try {
        const ready = await adapter.waitUntilReady();
        let obs = ready.observation;
        const clampedBytes = Math.min(
          Math.max(4 * 1024 * 1024, fullPolicy.defaultGuestRamBytes),
          fullPolicy.maxGuestRamBytes
        );
        if (clampedBytes > obs.memory.logicalGuestBytes) {
          await adapter.growMemory(clampedBytes);
          obs = await adapter.observe();
        }
        const allocateMs = performance.now() - tAlloc0;
        return new MetalUnifiedRuntimeInstance({
          adapter,
          initialObservation: obs,
          ir,
          codecFamily,
          policy: fullPolicy,
          compileMs: hostCompileMs + ready.compileMs,
          allocateMs,
        });
      } catch (err) {
        await adapter.dispose();
        throw err;
      }
    },
  };
}

export class CudaUnifiedRuntimeInstance implements AquariusEngineInstance {
  readonly contractVersion = AQUARIUS_RUNTIME_CONTRACT_VERSION;

  private readonly adapter: CudaParticleRv32Adapter;
  private readonly ir: LoadedRv32Ir;
  private readonly policy: Required<RuntimePolicy>;
  private readonly codecFamily: "pass_h" | "pass_d";
  private cachedObs: CudaRv32Observation;

  private spec: MachineSpec = { isa: "rv32ima", independentEngines: 1, intraMachineWorkgroups: 1 };
  private bootPhase: BootPhase = "allocate";

  private fetchMs = 0;
  private compileMs = 0;
  private allocateMs = 0;
  private loadMs = 0;
  private resetMs = 0;
  private resetToPromptMs = 0;
  private syncOverheadMs = 0;
  private totalExecMs = 0;
  private promptReached = false;
  private guestMemTotalKb: number | null = null;
  private guestMemAvailKb: number | null = null;
  private uartTranscript = "";
  private disposed = false;

  constructor(opts: {
    adapter: CudaParticleRv32Adapter;
    initialObservation: CudaRv32Observation;
    ir: LoadedRv32Ir;
    codecFamily: "pass_h" | "pass_d";
    policy: Required<RuntimePolicy>;
    compileMs: number;
    allocateMs: number;
  }) {
    this.adapter = opts.adapter;
    this.cachedObs = opts.initialObservation;
    this.ir = opts.ir;
    this.codecFamily = opts.codecFamily;
    this.policy = opts.policy;
    this.compileMs = opts.compileMs;
    this.allocateMs = opts.allocateMs;
    this.spec = {
      isa: "rv32ima",
      independentEngines: 1,
      intraMachineWorkgroups: opts.initialObservation.blockSize,
    };
  }

  async allocate(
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
      intraMachineWorkgroups: Math.max(
        1,
        machineSpec.intraMachineWorkgroups ?? this.cachedObs.blockSize
      ),
    };
    if (clampedBytes > this.cachedObs.memory.logicalGuestBytes) {
      await this.adapter.growMemory(clampedBytes);
      this.cachedObs = await this.adapter.observe();
    }
    const guestRamBytes = this.cachedObs.memory.logicalGuestBytes;
    const addrBits = Math.round(Math.log2(guestRamBytes / 4));
    this.allocateMs = performance.now() - t0;
    this.bootPhase = "allocate";
    return {
      allocatedEngines: engines,
      guestRamBytes,
      addrBits,
      allocateMs: this.allocateMs,
    };
  }

  async loadKernel(
    image: Uint8Array,
    dtb: Uint8Array,
    fetchMs = 0
  ): Promise<{ entryPc: number; dtbPa: number; loadMs: number }> {
    this.ensureLive();
    this.fetchMs = fetchMs;
    const res = await this.adapter.loadKernel(image, dtb);
    this.loadMs = res.loadMs;
    this.cachedObs = await this.adapter.observe();
    this.bootPhase = "load";
    return { entryPc: res.entryPc, dtbPa: res.dtbPa, loadMs: res.loadMs };
  }

  async resetCold(entryPc?: number): Promise<void> {
    this.ensureLive();
    const r = await this.adapter.resetCold(entryPc);
    this.resetMs = r.resetMs;
    this.resetToPromptMs = 0;
    this.syncOverheadMs = 0;
    this.totalExecMs = 0;
    this.promptReached = false;
    this.guestMemTotalKb = null;
    this.guestMemAvailKb = null;
    this.uartTranscript = "";
    this.cachedObs = await this.adapter.observe();
    this.bootPhase = "reset";
  }

  async advance(budget: RuntimeBudget): Promise<AdvanceResult> {
    this.ensureLive();
    if (this.bootPhase === "reset" || this.bootPhase === "load") {
      this.bootPhase = "guest-execution-to-prompt";
    }
    const res = await this.adapter.advance({
      ...budget,
      stopOnPrompt: Boolean(budget.stopAtPrompt),
    });
    this.totalExecMs += res.elapsedMs;
    this.syncOverheadMs += res.hostOrchestrationMs;
    if (res.uartTxBytes.length > 0) {
      const chunk = Buffer.from(res.uartTxBytes).toString("utf8");
      this.uartTranscript += chunk;
      const memParsed = parseGuestMeminfo(this.uartTranscript);
      if (memParsed.totalKb !== null) this.guestMemTotalKb = memParsed.totalKb;
      if (memParsed.availKb !== null) this.guestMemAvailKb = memParsed.availKb;
      if (!this.promptReached && (res.promptReached || hasRealUartPrompt(this.uartTranscript))) {
        this.promptReached = true;
        this.resetToPromptMs = this.totalExecMs;
        this.bootPhase = "interactive";
      }
    }
    this.cachedObs = await this.adapter.observe();
    return {
      instructions: res.instructions,
      cycles: res.cycles,
      elapsedMs: res.elapsedMs,
      uartTxBytes: res.uartTxBytes,
      sysconWritten: res.sysconWritten,
      sysconVal: res.sysconVal,
      cancelled: res.cancelled,
    };
  }

  async submit(workload: RuntimeWorkloadRequest): Promise<RuntimeWorkloadResult> {
    this.ensureLive();
    const t0 = performance.now();
    if (workload.kind === "m1-composed-gray-stride") {
      const m1Res = runComposedGrayStrideWorkload({
        logicalStride: workload.m1LogicalStride ?? 1000001,
        inputs: workload.m1Inputs,
        fullRing: workload.m1Inputs ? false : Boolean(workload.m1FullRing),
      });
      const { outputs, ...metrics } = m1Res;
      return {
        kind: workload.kind,
        elapsedMs: m1Res.totalChargedMs,
        syncMs: 0,
        instructions: m1Res.inputsProcessed,
        cycles: 1,
        m1Outputs: outputs,
        composedGrayStride: metrics,
      };
    }

    if (workload.kind === "composed-capacity-workload") {
      const execRes = await executeStackedCapacityV2(
        workload.stackedRequest
          ? {
              ...workload.stackedRequest,
              backend: "cuda",
              allowFallback: false,
            }
          : {
              nElements: workload.residentGpuConfig?.nElements ?? Math.max(32, ((workload.fibWordGroups32 ?? 256) * 32) & ~31),
              backend: "cuda",
              allowFallback: false,
              executionMode: workload.residentGpuConfig?.executionMode ?? "fused-common-spine",
              oddStride: workload.residentGpuConfig?.oddStride ?? workload.m1LogicalStride ?? 1000001,
              fibTicks: workload.residentGpuConfig?.fibTicks ?? workload.fibTicks ?? 256,
              crtModuli: workload.residentGpuConfig?.crtModuli ?? [1048571, 262139, 1048573],
              crtDeltas: workload.residentGpuConfig?.crtDeltas,
              crtSteps: workload.residentGpuConfig?.crtSteps ?? STACKED_DEFAULT_CRT_STEPS,
              payloadSeed: workload.residentGpuConfig?.payloadSeed ?? 0x20261130,
              retainGeometry: workload.residentGpuConfig?.retainGeometry,
              materializeSwirl1M: workload.residentGpuConfig?.materializeSwirl1M,
              useVessel: workload.residentGpuConfig?.useVessel !== undefined ? Boolean(workload.residentGpuConfig.useVessel) : true,
              packedInputWords: workload.residentGpuConfig?.payloadWords,
              inputMode: workload.residentGpuConfig?.payloadWords ? "caller-packed" : "seeded",
            }
      );
      return {
        kind: workload.kind,
        elapsedMs: execRes.timingsMs.totalWallMs,
        syncMs: execRes.timingsMs.d2hMs,
        instructions: execRes.nElements,
        cycles: execRes.descriptor.fibTicks,
        stackedOutputs: execRes.outputWords,
        stackedExecution: execRes,
      };
    }

    if (workload.kind === "uart-shell-command") {
      await this.adapter.readUart();
      const cmd = workload.command ?? "";
      const withNl = cmd.endsWith("\n") ? cmd : `${cmd}\n`;
      await this.writeUart(withNl);
      const useDefaultPrompt = !workload.promptPattern;
      const promptRe = workload.promptPattern ?? DEFAULT_SHELL_PROMPT_TAIL_RE;
      const maxInsns = workload.budget?.maxInstructions ?? 5_000_000;
      const maxWallMs = workload.budget?.maxWallMs ?? 30_000;
      let totalInsns = 0;
      let totalCycles = 0;
      let out = "";
      const startWall = performance.now();
      const prevSync = this.syncOverheadMs;
      while (totalInsns < maxInsns && performance.now() - startWall < maxWallMs) {
        const remWallMs = Math.max(1, maxWallMs - (performance.now() - startWall));
        const stepInsns = Math.min(4096, maxInsns - totalInsns);
        const r = await this.advance({
          maxInstructions: stepInsns,
          maxWallMs: remWallMs,
          stopAtPrompt: useDefaultPrompt,
        });
        await this.adapter.readUart();
        totalInsns += r.instructions;
        totalCycles += r.cycles;
        if (r.uartTxBytes.length > 0) {
          out += Buffer.from(r.uartTxBytes).toString("utf8");
          if (promptRe.test(out)) {
            this.bootPhase = "interactive";
            break;
          }
        }
        if (r.cancelled || r.sysconWritten || r.cycles === 0) break;
      }
      const tSha = performance.now();
      const stateSha256 = await this.computeStateSha256();
      const syncMs = Math.max(0, this.syncOverheadMs - prevSync) + (performance.now() - tSha);
      return {
        kind: workload.kind,
        elapsedMs: performance.now() - t0,
        syncMs,
        instructions: totalInsns,
        cycles: totalCycles,
        uartOutput: out,
        stateSha256,
      };
    }

    await this.adapter.readUart();
    const prevSync = this.syncOverheadMs;
    const r = await this.advance(workload.budget ?? { maxInstructions: 1000 });
    await this.adapter.readUart();
    const tSha0 = performance.now();
    const stateSha256 = await this.computeStateSha256();
    const syncMs = Math.max(0, this.syncOverheadMs - prevSync) + (performance.now() - tSha0);
    return {
      kind: workload.kind,
      elapsedMs: r.elapsedMs,
      syncMs,
      instructions: r.instructions,
      cycles: r.cycles,
      uartOutput: r.uartTxBytes.length > 0 ? Buffer.from(r.uartTxBytes).toString("utf8") : "",
      stateSha256,
    };
  }

  readUart(): Promise<Uint8Array> {
    this.ensureLive();
    return this.adapter.readUart();
  }

  writeUart(bytes: Uint8Array | string): Promise<void> {
    this.ensureLive();
    return this.adapter.writeUart(bytes);
  }

  readMemory(physAddr: number, length: number): Promise<Uint8Array> {
    this.ensureLive();
    return this.adapter.readMemory(physAddr, length);
  }

  async writeMemory(physAddr: number, data: Uint8Array): Promise<void> {
    this.ensureLive();
    await this.adapter.writeMemory(physAddr, data);
    this.cachedObs = await this.adapter.observe();
  }

  async growMemory(
    newGuestBytes: number
  ): Promise<{ oldBytes: number; newBytes: number; addrBits: number }> {
    this.ensureLive();
    const grown = await this.adapter.growMemory(newGuestBytes);
    this.cachedObs = await this.adapter.observe();
    return grown;
  }

  snapshot(): Promise<Rv32ArchState> {
    this.ensureLive();
    return this.adapter.snapshot();
  }

  computeStateSha256(): Promise<string> {
    this.ensureLive();
    return this.adapter.computeStateSha256();
  }

  observe(): RuntimeObservation {
    this.ensureLive();
    const cObs = this.cachedObs;
    const dagLevels =
      this.ir.levels.comb_fetch.num_levels +
      this.ir.levels.comb_pre.num_levels +
      this.ir.levels.comb_post.num_levels;

    const resetToPrefix = this.totalExecMs;
    const overhead = this.fetchMs + this.compileMs + this.allocateMs + this.loadMs + this.resetMs;
    const resetToPrompt = this.promptReached ? this.resetToPromptMs : null;
    const clickToPrompt = resetToPrompt === null ? null : overhead + resetToPrompt;
    const clickToPrefix = overhead + resetToPrefix;

    const mem = cObs.memory;
    const committedBytes = mem.allocatedWords * 4;
    const availBytes = Math.max(0, mem.logicalGuestBytes - committedBytes);
    const totalAllocatedParticles = cObs.counts.coreAllocatedParticles + mem.allocatedParticles;
    const addrBits = Math.round(Math.log2(mem.logicalGuestBytes / 4));
    const sharedTableBytes = this.codecFamily === "pass_h" ? 32768 + 164 : 163840 + 1756;

    const margin: RuntimeErrorMargin =
      this.codecFamily === "pass_h"
        ? {
            minSafetyMargin: 9.51,
            marginPsi: 9.51,
            marginLam: 9.85,
            marginShell: 10.24,
            observedErrors: 0,
          }
        : {
            minSafetyMargin: 16.0,
            marginPsi: 16.0,
            marginLam: 16.0,
            marginShell: 16.0,
            observedErrors: 0,
          };

    const rwBytes = Number(cObs.counts.ramWordReads + cObs.counts.ramWordWrites) * 4;
    const bw =
      this.totalExecMs > 0.05 ? Math.round(rwBytes / (this.totalExecMs / 1000)) : null;

    return {
      contractVersion: AQUARIUS_RUNTIME_CONTRACT_VERSION,
      adapter: cObs.adapter,
      backend: "cuda",
      deviceName: cObs.gpuDevice,
      actualMode: cObs.actualMode,
      bufferOwnership: cObs.bufferOwnership,
      bootPhase: this.bootPhase,
      coldBootDefault: true,
      promptReached: this.promptReached,
      fallbackReason: null,
      allocation: {
        isa: this.spec.isa,
        independentEngines: this.spec.independentEngines ?? 1,
        intraMachineWorkgroups: this.spec.intraMachineWorkgroups ?? cObs.blockSize,
      },
      counts: {
        coreLogicalJunctions: cObs.counts.coreJunctions,
        ramLogicalJunctions: cObs.counts.ramLogicalJunctions,
        totalLogicalJunctions: cObs.counts.totalLogicalJunctions,
        dagCriticalPathLevels: dagLevels,
        instructions: cObs.counts.instructions,
        cycles: cObs.counts.cycles,
        coreStructuralEvals: cObs.counts.coreStructuralEvals,
        coreRelaxEvals: cObs.counts.coreRelaxEvals,
        ramJunctionEvals: cObs.counts.ramJunctionEvals,
        coreAllocatedParticles: cObs.counts.coreAllocatedParticles,
        totalAllocatedParticles,
        particleEncodeOps:
          cObs.counts.coreParticleEncodeOps + cObs.counts.ramParticleEncodeOps,
        particleDecodeOps:
          cObs.counts.coreParticleDecodeOps + cObs.counts.ramParticleDecodeOps,
        particleRoundtripOps: cObs.counts.ramParticleRoundtripOps,
        totalParticleOps: cObs.counts.totalParticleOps,
        coreDiscardedBits: cObs.counts.coreDiscardedBits,
      },
      memory: {
        requestedGuestBytes: mem.logicalGuestBytes,
        committedGuestBytes: committedBytes,
        availableGuestBytes: availBytes,
        guestMeminfoTotalKb: this.guestMemTotalKb,
        guestMeminfoAvailableKb: this.guestMemAvailKb,
        addrBits,
        allocatedPages: mem.allocatedPages,
        dirtyPages: mem.dirtyPages,
        allocatedParticles: mem.allocatedParticles,
        bitsPerParticle: mem.bitsPerParticle,
        usableIntegerBitsPerParticle: this.codecFamily === "pass_h" ? 53 : 16,
        logicalEncodedBits: Math.round(totalAllocatedParticles * mem.bitsPerParticle),
        logicalRamJunctions: cObs.counts.ramLogicalJunctions,
        evalsPerWordRead: BigInt(this.ir.manifest.memory.evals_per_word_read),
        measuredResidentHostBytes: 0,
        measuredGpuBufferBytes: mem.measuredResidentGpuBytes,
        sharedTableBytes,
        erasureMode: cObs.erasureMode,
        retainedAncillaBits: cObs.counts.ramRetainedAncillaBits,
        discardedBits: cObs.counts.ramDiscardedBits,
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
      sampleCoords: cObs.lastCoreCoords,
    };
  }

  cancel(): void {
    if (!this.disposed) this.adapter.cancel();
  }

  async dispose(): Promise<void> {
    if (!this.disposed) {
      this.disposed = true;
      await this.adapter.dispose();
    }
  }

  private ensureLive(): void {
    if (this.disposed) {
      throw new Error("AquariusEngineInstance has been disposed");
    }
  }
}

export function createCudaBackendDriver(): AcceleratedRv32BackendDriver {
  return {
    name: "cuda-particle-rv32",
    backend: "cuda",
    deviceName: "NVIDIA CUDA GPU",
    bufferOwnership: "cuda-gpu-private",

    isSupported(device: RuntimeDeviceSpec): boolean {
      if (device.mode && device.mode !== "coordinate") return false;
      const runtimeDir = device.runtimeDir ?? defaultRuntimeDir();
      const probe = CudaParticleRv32Adapter.probeCudaAvailable({
        runtimeDir,
        hostBinaryPath: device.cudaHostBinaryPath,
      });
      return probe.available;
    },

    probeReason(device: RuntimeDeviceSpec, runtimeDir: string): string | null {
      if (device.mode && device.mode !== "coordinate") {
        return `CUDA GPU backend supports 'coordinate' mode (requested '${device.mode}')`;
      }
      const probe = CudaParticleRv32Adapter.probeCudaAvailable({
        runtimeDir,
        hostBinaryPath: device.cudaHostBinaryPath,
      });
      return probe.available ? null : (probe.reason ?? "CUDA GPU device unavailable");
    },

    async createInstance(
      device: RuntimeDeviceSpec,
      policy: RuntimePolicy,
      ir: LoadedRv32Ir,
      runtimeDir: string,
      hostCompileMs: number
    ): Promise<AquariusEngineInstance> {
      const tAlloc0 = performance.now();
      const plan = selectWorkloadOperatingPlan({
        workloadKind: device.workloadKind ?? "session-default",
        availableBackends: ["cuda", "cpu-particle"],
        explicitBackend: "cuda",
        explicitCodecFamily: device.codecFamily,
        requestedGuestRamBytes: policy.defaultGuestRamBytes ?? 16 * 1024 * 1024,
        safeResidentBudgetBytes: 8 * 1024 * 1024 * 1024,
      });
      const codecFamily = plan.chosenCodecFamily;
      const fullPolicy: Required<RuntimePolicy> = {
        erasureMode: policy.erasureMode ?? "discard-labeled",
        defaultGuestRamBytes: policy.defaultGuestRamBytes ?? 16 * 1024 * 1024,
        maxGuestRamBytes: policy.maxGuestRamBytes ?? 1024 * 1024 * 1024,
        maxIndependentEngines: policy.maxIndependentEngines ?? 4096,
        stepBudgetMs: policy.stepBudgetMs ?? 40,
        allowFallback: policy.allowFallback ?? true,
        allowLabeledRestore: policy.allowLabeledRestore ?? false,
        maxQueueDepth: policy.maxQueueDepth ?? 1024,
        backpressureMode: policy.backpressureMode ?? "reject",
        prewarmWorkers: policy.prewarmWorkers ?? -1,
        operatingPoint: policy.operatingPoint ?? "midpoint-elastic",
        progressivePrewarm: policy.progressivePrewarm ?? (policy.prewarmWorkers === undefined),
        callerBudgetBytes: policy.callerBudgetBytes ?? 0,
      };
      const adapter = await CudaParticleRv32Adapter.create({
        codec: codecFamily,
        blockSize: device.cudaBlockSize,
        poolPages: device.cudaPoolPages ?? 4096,
        deviceId: device.cudaDeviceId ?? 0,
        runtimeDir,
        hostBinaryPath: device.cudaHostBinaryPath,
      });
      try {
        let obs = await adapter.observe();
        const clampedBytes = Math.min(
          Math.max(4 * 1024 * 1024, fullPolicy.defaultGuestRamBytes),
          fullPolicy.maxGuestRamBytes
        );
        if (clampedBytes > obs.memory.logicalGuestBytes) {
          await adapter.growMemory(clampedBytes);
          obs = await adapter.observe();
        }
        const allocateMs = performance.now() - tAlloc0;
        return new CudaUnifiedRuntimeInstance({
          adapter,
          initialObservation: obs,
          ir,
          codecFamily,
          policy: fullPolicy,
          compileMs: hostCompileMs + (obs.time?.compileMs ?? 0),
          allocateMs,
        });
      } catch (err) {
        await adapter.dispose();
        throw err;
      }
    },
  };
}

registerAcceleratedBackendDriver(createMetalBackendDriver());
registerAcceleratedBackendDriver(createCudaBackendDriver());

export interface AquariusRuntimeFactory {
  readonly version: typeof AQUARIUS_RUNTIME_CONTRACT_VERSION;
  create(
    device: RuntimeDeviceSpec & { backend: "cpu-particle" | "cpu-reference" },
    policy?: RuntimePolicy
  ): Promise<SyncAquariusEngineInstance>;
  create(device?: RuntimeDeviceSpec, policy?: RuntimePolicy): Promise<AquariusEngineInstance>;
  loadFrozenBootAssets(runtimeDir?: string): {
    image: Uint8Array;
    dtb: Uint8Array;
    fetchMs: number;
  };
}

export const runtime: AquariusRuntimeFactory = {
  version: AQUARIUS_RUNTIME_CONTRACT_VERSION,

  async create(
    device: RuntimeDeviceSpec = {},
    policy: RuntimePolicy = {}
  ): Promise<any> {
    const tCompile0 = performance.now();
    const runtimeDir = device.runtimeDir ?? defaultRuntimeDir();
    const irDir = join(runtimeDir, "fixtures", "rv32-ir");
    const geomDir = join(runtimeDir, "fixtures", "geometry");

    if (!existsSync(irDir)) {
      throw new Error(`Canonical RV32 IR directory missing: ${irDir}`);
    }

    const ir = loadCanonicalIrFromDir(irDir, true);
    const defaultGuestRamBytes = policy.defaultGuestRamBytes ?? 16 * 1024 * 1024;
    const hostSafeBudgetBytes =
      policy.callerBudgetBytes && policy.callerBudgetBytes > 0
        ? policy.callerBudgetBytes
        : Math.max(64 * 1024 * 1024, Math.floor(os.totalmem() * 0.6));
    const hostOperatingPlan = selectWorkloadOperatingPlan({
      workloadKind: device.workloadKind ?? "session-default",
      operatingPoint: policy.operatingPoint ?? "midpoint-elastic",
      availableBackends: ["cpu-particle"],
      explicitCodecFamily: device.codecFamily,
      explicitScheduleMode: device.scheduleMode,
      requestedGuestRamBytes: defaultGuestRamBytes,
      safeResidentBudgetBytes: hostSafeBudgetBytes,
      logicalCpuCores: Math.max(1, os.cpus().length),
      deviceName: os.cpus()[0]?.model ?? `Host FP32 (${process.arch})`,
    });
    const fullPolicy: Required<RuntimePolicy> = {
      erasureMode: policy.erasureMode ?? "discard-labeled",
      defaultGuestRamBytes,
      // Flagship high-performance policy (PERFORMANCE-POLICY-007 & Midpoint-019): 1 GiB guest RAM & dynamic memory/GPU engine ceiling
      maxGuestRamBytes: policy.maxGuestRamBytes ?? 1024 * 1024 * 1024,
      maxIndependentEngines:
        policy.maxIndependentEngines ??
        Math.max(65535, hostOperatingPlan.engineSizing.maxAllowedEngines),
      stepBudgetMs: policy.stepBudgetMs ?? 40,
      allowFallback: policy.allowFallback ?? true,
      allowLabeledRestore: policy.allowLabeledRestore ?? false,
      maxQueueDepth: policy.maxQueueDepth ?? 1024,
      backpressureMode: policy.backpressureMode ?? "reject",
      prewarmWorkers: policy.prewarmWorkers ?? -1,
      operatingPoint: policy.operatingPoint ?? "midpoint-elastic",
      progressivePrewarm: policy.progressivePrewarm ?? (policy.prewarmWorkers === undefined),
      callerBudgetBytes: policy.callerBudgetBytes ?? 0,
    };

    const backendPref = device.backend ?? "auto";
    let driverFailureDetail: string | null = null;

    // 1. Check registered GPU drivers first when requested (`auto`, `metal`, `webgpu`, `cuda`)
    if (
      backendPref === "auto" ||
      backendPref === "metal" ||
      backendPref === "webgpu" ||
      backendPref === "cuda"
    ) {
      for (const drv of registeredDrivers) {
        if (backendPref !== "auto" && drv.backend !== backendPref) {
          continue;
        }
        let supported = false;
        try {
          supported = await drv.isSupported(device);
        } catch (err) {
          driverFailureDetail = err instanceof Error ? err.message : String(err);
          supported = false;
        }
        if (!supported) {
          if (backendPref !== "auto" && drv.probeReason) {
            driverFailureDetail = drv.probeReason(device, runtimeDir);
          }
          continue;
        }
        try {
          const compileMs = performance.now() - tCompile0;
          return await drv.createInstance(device, fullPolicy, ir, runtimeDir, compileMs);
        } catch (err) {
          driverFailureDetail = err instanceof Error ? err.message : String(err);
          if (backendPref !== "auto" && !fullPolicy.allowFallback) {
            throw err;
          }
        }
      }
      if (backendPref !== "auto" && !fullPolicy.allowFallback) {
        throw new Error(
          `Requested GPU backend '${backendPref}' is unavailable${
            driverFailureDetail ? ` (${driverFailureDetail})` : ""
          } and allowFallback=false`
        );
      }
    }

    const fallbackReason =
      backendPref === "metal" || backendPref === "webgpu" || backendPref === "cuda"
        ? `Requested '${backendPref}' driver not active${
            driverFailureDetail ? ` (${driverFailureDetail})` : ""
          }; fell back to verified host coordinate particle execution`
        : driverFailureDetail
          ? `Auto GPU driver fallback (${driverFailureDetail}); using verified host coordinate particle execution`
          : null;

    // 2. Reference mode if explicitly requested
    const mode: RuntimeMode =
      device.mode ??
      (backendPref === "cpu-reference" ? "bit-sliced-reference" : "coordinate");

    if (
      backendPref === "cpu-reference" ||
      mode === "bit-sliced-reference" ||
      mode === "exact-float-reference"
    ) {
      const compileMs = performance.now() - tCompile0;
      return new HostUnifiedRuntimeInstance({
        runtimeDir,
        ir,
        codec: null,
        codecFamily: device.codecFamily ?? "pass_h",
        mode,
        scheduleMode: device.scheduleMode,
        initialWorkloadKind: device.workloadKind ?? "session-default",
        policy: fullPolicy,
        compileMs,
        fallbackReason,
      });
    }

    // 3. Host coordinate / packed-roundtrip Particle RV32 consuming workload-selected profile & R02 codecs
    const geom = loadFixturesFromDir(geomDir);
    const codecFamily = hostOperatingPlan.chosenCodecFamily;
    const scheduleMode: Rv32ScheduleMode =
      device.scheduleMode ??
      (hostOperatingPlan.chosenScheduleMode === "levelized-nand"
        ? "levelized-nand"
        : "a0-contracted-lut3");
    const codecMode = mode === "packed-coordinate-roundtrip" ? "packed-coordinate-roundtrip" : "coordinate";
    const codec: ParticleWordCodec =
      codecFamily === "pass_d"
        ? (createPassDWordCodec(geom.passD, { mode: codecMode }) as ParticleWordCodec)
        : (createPassHWordCodec(geom.passH, {
            bp: 18,
            bl: 20,
            ks: 65536,
            useVessel: true,
            mode: codecMode,
          }) as ParticleWordCodec);

    const compileMs = performance.now() - tCompile0;
    return new HostUnifiedRuntimeInstance({
      runtimeDir,
      ir,
      codec,
      codecFamily,
      mode: codecMode,
      scheduleMode,
      initialWorkloadKind: device.workloadKind ?? "session-default",
      policy: fullPolicy,
      compileMs,
      fallbackReason,
    });
  },

  loadFrozenBootAssets(runtimeDir?: string): {
    image: Uint8Array;
    dtb: Uint8Array;
    fetchMs: number;
  } {
    const t0 = performance.now();
    const root = runtimeDir ?? defaultRuntimeDir();
    const bootDir = join(root, "fixtures", "boot");
    const image = new Uint8Array(readFileSync(join(bootDir, "Image")));
    const dtb = new Uint8Array(readFileSync(join(bootDir, "aquarius_16mb.dtb")));
    return { image, dtb, fetchMs: performance.now() - t0 };
  },
};
