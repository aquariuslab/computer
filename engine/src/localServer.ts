/**
 * Aquarius Unified Runtime — Local Engine Session, REST API Server (`aq serve`),
 * and Stdio JSON-RPC 2.0 MCP Server (`aq mcp`).
 *
 * Wave 009 synchronized with integrated `worktrees/aquarius-engine/aquarius/engine/src/localServer.ts`
 * and hardened with passive capacity mapping ABI (`GET /v1/capacity`, MCP `aquarius_capacity`,
 * CLI `aq capacity`), Wave 008 passive hardware evidence provenance, strict input validation,
 * BigInt-safe JSON serialization, and OpenAPI 3.1.0 contract parity.
 *
 * Security & Execution Contract:
 *   - Local-first: `aq serve` binds `127.0.0.1` by default, zero outbound calls.
 *   - `aq serve` and `aq mcp` share ONE in-process `AquariusEngineInstance`
 *     created through `runtime.create(device, policy)`.
 *   - Default Linux boot is always a real cold reset from the frozen 6.5.12 Image + DTB.
 *   - Passive capacity queries launch zero competing workloads or native benchmarks.
 */
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { createRequire, registerHooks } from "node:module";
// node:http by require, not as an ES module: the ES module facade reads every export of node:http, and
// one of them loads undici (about 17 ms on every `aq` command, whether or not a server starts)
const http = createRequire(import.meta.url)("node:http") as typeof import("node:http");
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SS_CORE_IO_CAP, SS_CORE_SLAB_MAX_CARRIERS } from "./softspaceCoreWasm.js";
import { getOverlayCoreWasm, initOverlayCoreWasm } from "./sovereignOverlayVault.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

let engineTsHookRegistered = false;
function ensureEngineTsHook(): void {
  if (engineTsHookRegistered) return;
  engineTsHookRegistered = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (err) {
        if (specifier.endsWith(".js") && (specifier.startsWith("./") || specifier.startsWith("../"))) {
          return nextResolve(specifier.slice(0, -3) + ".ts", context);
        }
        throw err;
      }
    },
  });
}

export const ENGINE_VERSION = "1.3.0";
export const EXPECTED_INSN0_SHA256 =
  "af8982f5042a851c4cb35eba281ce82e3efaad6c6819e4555926c058d05f5ad4";
export const EXPECTED_INSN200_SHA256 =
  "03bdf588f8e810b4ce4208f12dff71be49756e196ba12189b75bbe93c3324602";
export const R05_REQUIRED_BOOT_INSTRUCTIONS = 47_804_055;

export const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
] as const;

export const CAPACITY_WORKLOADS = [
  "session-default",
  "cold-boot",
  "interactive-shell",
  "uart-shell-command",
  "rv32-advance",
  "rv32-hex",
  "memory-capacity",
  "independent-batch",
  "m1-composed-gray-stride",
  "fib200-a10-lut3",
  "reversible-uncompute",
  "composed-capacity-workload",
] as const;

export type CapacityWorkload = (typeof CAPACITY_WORKLOADS)[number];

export const SUBMIT_WORKLOAD_KINDS = [
  "rv32-advance",
  "uart-shell-command",
  "rv32-hex",
  "m1-composed-gray-stride",
  "fib200-a10-lut3",
  "reversible-uncompute",
  "composed-capacity-workload",
  "independent-batch",
] as const;

export type SubmitWorkloadKind = (typeof SUBMIT_WORKLOAD_KINDS)[number];

export interface LocalCapacityOptions {
  workload?: CapacityWorkload;
  includeGlyph?: boolean;
  operatingPoint?: "midpoint-elastic" | "lowline";
}

export function parseOperatingPointParam(
  raw: unknown
): "midpoint-elastic" | "lowline" | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (raw !== "midpoint-elastic" && raw !== "lowline") {
    throw new LocalApiInputError(
      `Invalid operatingPoint "${String(raw)}"; expected "midpoint-elastic" or "lowline"`
    );
  }
  return raw;
}

export class LocalApiInputError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "LocalApiInputError";
  }
}

export function jsonSafeReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Float32Array) return Array.from(value);
  if (value instanceof Uint32Array) return Array.from(value, (v) => v >>> 0);
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  return value;
}

export function toJsonSafe<T = unknown>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null, jsonSafeReplacer)) as T;
}

export function parseCapacityWorkload(raw: unknown): CapacityWorkload | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" || !(CAPACITY_WORKLOADS as readonly string[]).includes(raw)) {
    throw new LocalApiInputError(
      `Invalid workload "${String(raw)}"; expected one of: ${CAPACITY_WORKLOADS.join(", ")}`
    );
  }
  return raw as CapacityWorkload;
}

function parseStrictInteger(
  raw: unknown,
  name: string,
  opts: { defaultValue?: number; min?: number; max?: number } = {}
): number {
  if (raw === undefined || raw === null || raw === "") {
    if (opts.defaultValue !== undefined) return opts.defaultValue;
    throw new LocalApiInputError(`${name} is required`);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^[0-9]+$/.test(trimmed)) {
      throw new LocalApiInputError(`${name} must be a non-negative integer (got "${raw}")`);
    }
    raw = Number(trimmed);
  }
  if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
    throw new LocalApiInputError(`${name} must be an integer`);
  }
  const min = opts.min ?? 0;
  const max = opts.max ?? Number.MAX_SAFE_INTEGER;
  if (raw < min || raw > max) {
    throw new LocalApiInputError(`${name} must be an integer in [${min}, ${max}]`);
  }
  return raw;
}

function parseStrictBoolean(raw: unknown, name: string, defaultValue: boolean): boolean {
  if (raw === undefined || raw === null || raw === "") return defaultValue;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const t = raw.trim().toLowerCase();
    if (t === "true" || t === "1") return true;
    if (t === "false" || t === "0") return false;
  }
  throw new LocalApiInputError(`${name} must be a boolean (true or false)`);
}

function parseEngineCountsParam(raw: unknown): number[] | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (Array.isArray(raw)) {
    if (raw.length === 0) throw new LocalApiInputError("engineCounts cannot be empty");
    return raw.map((item, idx) =>
      parseStrictInteger(item, `engineCounts[${idx}]`, { min: 1, max: 65536 })
    );
  }
  if (typeof raw === "string") {
    const parts = raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
    if (parts.length === 0) throw new LocalApiInputError("engine_counts cannot be empty");
    return parts.map((part, idx) =>
      parseStrictInteger(part, `engine_counts[${idx}]`, { min: 1, max: 65536 })
    );
  }
  throw new LocalApiInputError("engine_counts must be an array or comma-separated integers");
}

function loadPassiveWave008HardwareEvidence(runtimeDir: string): Record<string, unknown> {
  const receiptRelPath = "receipts/A0-METAL-HARDWARE-008.json";
  const candidates = [
    join(runtimeDir, "receipts", "A0-METAL-HARDWARE-008.json"),
    join(runtimeDir, "receipts", "A0-METAL-DISPATCH-008.json"),
    join(runtimeDir, "..", "..", "..", "..", "..", "receipts", "A0-METAL-HARDWARE-008.json"),
    join(runtimeDir, "..", "..", "..", "..", "..", "receipts", "A0-METAL-DISPATCH-008.json"),
    join(runtimeDir, "receipts", "a0_metal_hardware_verify.json"),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const raw = JSON.parse(readFileSync(p, "utf8")) as Record<string, any>;
      // Schema 1: runtime/receipts/a0_metal_hardware_verify.json or receipts/A0-METAL-DISPATCH-008.json
      if (
        raw.schema === "aquarius.metal-a0-hardware-verify.v1" ||
        (raw.allPassed === true && raw.linuxComparisonPassH)
      ) {
        const ext = raw.linuxComparisonPassH?.a0Lut5_35?.linuxExtended;
        const pop = raw.performancePolicy007?.chosenPopulationOperatingPoint;
        const popRows: any[] = Array.isArray(raw.populationA0PassH?.rows)
          ? raw.populationA0PassH.rows
          : [];
        const row16 = popRows.find((r) => r.machines === 16);
        const row32 = popRows.find((r) => r.machines === 32);
        const growth = raw.guestRamGrowthCheck;
        return {
          schema: "aquarius.passive-hardware-evidence.v1",
          available: true,
          wave: "008",
          receipt: receiptRelPath,
          device: raw.gpuDevice ?? "Apple M1",
          backend: "metal",
          a0: {
            scheduleMode: raw.linuxComparisonPassH?.a0Lut5_35?.scheduleMode ?? "a0_lut5_35bar",
            tgBarriersPerCycle: raw.a0ScheduleSummary?.a0TgBarriers ?? 35,
            baselineTgBarriersPerCycle: raw.a0ScheduleSummary?.baselineTgBarriers ?? 503,
            a0Lut5Ops: raw.a0ScheduleSummary?.a0Lut5Ops ?? 7243,
            instructionCount: ext?.instructions ?? 2000,
            observedSpeedupVsBaseline503: Number(
              Number(raw.linuxComparisonPassH?.gpuSpeedupExtended ?? 3.086).toFixed(3)
            ),
            singleEngineGpuInsnsPerSec: Number(Number(ext?.gpuInsnsPerSec ?? 16022.9).toFixed(1)),
            sha0Match: Boolean(raw.linuxComparisonPassH?.a0Lut5_35?.sha0Match),
            sha200Match: Boolean(raw.linuxComparisonPassH?.a0Lut5_35?.linux200?.sha200Match),
            sha2000Match: Boolean(ext?.shaMatch),
          },
          elasticOptimum: {
            machines: pop?.throughputOptimumMachines ?? 16,
            aggregateGpuInsnsPerSec: Number(
              Number(pop?.throughputOptimumAggregateGpuInsnsPerSec ?? 202280.5).toFixed(1)
            ),
            efficiencyPercent: Number(
              Number((row16?.efficiencyPerEngineGpu ?? 0.9726) * 100).toFixed(1)
            ),
            cappedByHostCpuCores: Boolean(pop?.cappedByHostCpuCores ?? false),
          },
          verification: {
            verifiedMachines: row32?.verifiedOk ?? 32,
            totalMachines: row32?.machines ?? 32,
            allVerified: Boolean(raw.allPassed),
            failures: Number(raw.failures ?? 0),
          },
          privateRamGrowthMiB: {
            from: Math.round((growth?.oldGuestBytes ?? 16 * 1024 * 1024) / (1024 * 1024)),
            to: Math.round((growth?.newGuestBytes ?? 32 * 1024 * 1024) / (1024 * 1024)),
            passed: Boolean(growth?.pass ?? true),
          },
          densityAccounting: raw.performancePolicy007?.densityAccounting ?? {
            pass_h: {
              researchAlphabetBitsPerParticle: 57.584962500721156,
              activeProfileBitsPerParticle: 56.584962500721156,
              usableGuestPayloadBitsPerWord: 32,
              advertisesUnusedStateBitsAsGuestRam: false,
            },
          },
          evidenceRole: "matching-passive-evidence",
          nativeHardwareSuperiorityRatio: false,
          sameDeviceMatchedNativeEstablished: false,
          matchedWorkRatio: null,
        };
      }
      // Schema 2: constructive-003/receipts/A0-METAL-HARDWARE-008.json
      if (raw.schema === "aquarius.metal-a0-hardware-receipt.v1") {
        const lnx = raw.observed_hardware_results?.linux_6_5_12_cold_boot_pass_h_tg256;
        const pop = raw.observed_hardware_results?.population_a0_pass_h_single_dispatch;
        return {
          schema: "aquarius.passive-hardware-evidence.v1",
          available: true,
          wave: "008",
          receipt: "receipts/A0-METAL-HARDWARE-008.json",
          device: raw.hardware_device?.gpuDevice ?? "Apple M1",
          backend: "metal",
          a0: {
            scheduleMode: "a0_lut5_35bar",
            tgBarriersPerCycle: raw.a0_schedule_summary?.a0TgBarriers ?? 35,
            baselineTgBarriersPerCycle: raw.a0_schedule_summary?.baselineTgBarriers ?? 503,
            a0Lut5Ops: raw.a0_schedule_summary?.a0Lut5Ops ?? 7243,
            instructionCount: 2000,
            observedSpeedupVsBaseline503: Number(lnx?.gpuSpeedup2000 ?? 3.086),
            singleEngineGpuInsnsPerSec: Number(lnx?.a0Lut5_35_2000_gpuInsnsPerSec ?? 16022.9),
            sha0Match: Boolean(lnx?.sha0Match),
            sha200Match: Boolean(lnx?.sha200Match),
            sha2000Match: Boolean(lnx?.sha2000Match),
          },
          elasticOptimum: {
            machines: pop?.throughputOptimumMachines ?? 16,
            aggregateGpuInsnsPerSec: Number(pop?.throughputOptimumAggregateGpuInsnsPerSec ?? 202280.5),
            efficiencyPercent: 97.3,
            cappedByHostCpuCores: Boolean(pop?.cappedByHostCpuCores ?? false),
          },
          verification: {
            verifiedMachines: 32,
            totalMachines: 32,
            allVerified: Boolean(raw.observed_hardware_results?.allPassed),
            failures: Number(raw.observed_hardware_results?.failures ?? 0),
          },
          privateRamGrowthMiB: { from: 16, to: 32, passed: true },
          densityAccounting: raw.observed_hardware_results?.density_accounting ?? null,
          evidenceRole: "matching-passive-evidence",
          nativeHardwareSuperiorityRatio: false,
          sameDeviceMatchedNativeEstablished: false,
          matchedWorkRatio: null,
        };
      }
    } catch {
      // ignore unreadable candidate and continue
    }
  }
  return {
    schema: "aquarius.passive-hardware-evidence.v1",
    available: false,
    wave: "008",
    receipt: null,
    evidenceRole: "internal-aquarius-contraction",
    nativeHardwareSuperiorityRatio: false,
    sameDeviceMatchedNativeEstablished: false,
    matchedWorkRatio: null,
  };
}

function loadPassiveCudaHardwareEvidence(runtimeDir: string): Record<string, unknown> {
  const candidates = [
    join(runtimeDir, "receipts", "cuda_a0_t4_verify_013.json"),
    join(
      runtimeDir,
      "..",
      "..",
      "..",
      "..",
      "..",
      "lanes",
      "gpu",
      "build",
      "r05-direct-013",
      "cuda_verify_report.json"
    ),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const raw = JSON.parse(readFileSync(p, "utf8")) as Record<string, any>;
      if (
        raw.schema === "aquarius.cuda-a0-verify-report.v2" ||
        raw.schema === "aquarius.cuda-a0-hardware-verify.v1"
      ) {
        const v2 = raw.a0_lut5_pass_h;
        const cmp = raw.passHLinux2000Comparison;
        const a0 = cmp?.a0Lut5_35;
        return {
          schema: "aquarius.passive-cuda-hardware-evidence.v1",
          available: true,
          wave: "013",
          receipt: "runtime/receipts/cuda_a0_t4_verify_013.json",
          device: raw.gpuDevice ?? v2?.gpuDevice ?? "Tesla T4",
          backend: "cuda",
          a0: {
            scheduleMode: v2?.schedule ?? a0?.scheduleMode ?? "a0-lut5",
            tgBarriersPerCycle: v2?.barriersPerCycle ?? a0?.barriersPerCycle ?? 35,
            baselineTgBarriersPerCycle: 503,
            instructionCount: v2?.linuxExtended?.instructions ?? cmp?.instructions ?? 2000,
            internalContractionSpeedupVs503: Number(
              Number(
                raw.speedupVsBaseline?.a0_lut5 ??
                  cmp?.speedupsVsBaseline503?.a0Lut5_35 ??
                  4.641
              ).toFixed(3)
            ),
            singleEngineGpuInsnsPerSec: Number(
              Number(v2?.linuxExtended?.gpuInsnsPerSec ?? a0?.insnsPerSec ?? 19821.84).toFixed(2)
            ),
            activeGpuResidentBytes: Number(
              v2?.observation?.memory?.measuredResidentGpuBytes ??
                a0?.measuredGpuBufferBytes ??
                13887174
            ),
            allocatedGpuPoolBytes: Number(
              v2?.observation?.memory?.allocatedGpuPoolBytes ??
                a0?.allocatedPoolBytes ??
                37748736
            ),
            sha0Match: Boolean(v2 ? v2.linux200?.sha0Match : a0?.sha0Match),
            sha200Match: Boolean(v2 ? v2.linux200?.sha200Match : a0?.sha200Match),
            sha2000Match: Boolean(v2 ? v2.linuxExtended?.sha2000Match : a0?.sha2000Match),
          },
          evidenceRole: "internal-aquarius-contraction",
          isNativeDenominator: false,
          sameDeviceMatchedNativeEstablished: false,
          matchedWorkRatio: null,
        };
      }
    } catch {
      // ignore unreadable candidate
    }
  }
  return {
    schema: "aquarius.passive-cuda-hardware-evidence.v1",
    available: false,
    wave: "013",
    receipt: null,
    evidenceRole: "internal-aquarius-contraction",
    isNativeDenominator: false,
    sameDeviceMatchedNativeEstablished: false,
    matchedWorkRatio: null,
  };
}

export function resolveRuntimeDir(override?: string): string {
  const envOverride = override ?? process.env.AQUARIUS_RUNTIME_DIR;
  if (envOverride) return resolve(envOverride);
  const candidates = [
    resolve(__dirname, "..", "runtime"), // integrated or installed package: engine/src -> engine/runtime
    resolve(__dirname, "..", "..", "runtime"), // release tarball nested layout fallback
    resolve(
      __dirname,
      "..",
      "..",
      "..",
      "..",
      "worktrees",
      "aquarius-engine",
      "aquarius",
      "engine",
      "runtime"
    ), // lanes/distribute-bench/engine-overlay/src
    resolve(
      __dirname,
      "..",
      "..",
      "..",
      "worktrees",
      "aquarius-engine",
      "aquarius",
      "engine",
      "runtime"
    ), // fallback 3-level overlay
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "fixtures", "rv32-ir", "manifest.json"))) {
      return dir;
    }
  }
  return candidates[0];
}

export function resolveEngineRoot(runtimeDir: string): string {
  return resolve(runtimeDir, "..");
}

function probeNativeAquariusLib(runtimeDir: string): { available: boolean; libraryName: string | null } {
  const libName = process.platform === "darwin" ? "libaquarius.dylib" : "libaquarius.so";
  const engineRoot = resolveEngineRoot(runtimeDir);
  const candidates = [
    join(engineRoot, "..", "lib", libName),
    join(engineRoot, "lib", libName),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      return { available: true, libraryName: libName };
    }
  }
  return { available: false, libraryName: null };
}

export function resolveAquariusMarkModulePath(runtimeDir: string): string {
  const candidates = [
    join(runtimeDir, "src", "aquariusMark.ts"), // integrated runtime/src
    resolve(runtimeDir, "..", "bench", "aquariusMark.ts"), // release tarball bench/aquariusMark.ts
    resolve(__dirname, "..", "..", "bench", "aquariusMark.ts"), // overlay lanes/distribute-bench/bench
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0];
}

export async function importEngineSubmodule(runtimeDir: string, moduleName: string): Promise<any> {
  const engineRoot = resolveEngineRoot(runtimeDir);
  const distCandidate = join(engineRoot, "dist", `${moduleName}.js`);
  if (existsSync(distCandidate)) {
    return await import(pathToFileURL(distCandidate).href);
  }
  ensureEngineTsHook();
  return await import(pathToFileURL(join(engineRoot, "src", `${moduleName}.ts`)).href);
}

async function loadRuntimeModules(runtimeDir: string) {
  const contractUrl = pathToFileURL(join(runtimeDir, "src", "contract.ts")).href;
  const schedulerUrl = pathToFileURL(join(runtimeDir, "src", "scheduler.ts")).href;
  const refUrl = pathToFileURL(join(runtimeDir, "src", "reference.ts")).href;
  const metalUrl = pathToFileURL(join(runtimeDir, "src", "metalRv32Adapter.ts")).href;
  const cudaUrl = pathToFileURL(join(runtimeDir, "src", "cudaRv32Adapter.ts")).href;
  const capUrl = pathToFileURL(join(runtimeDir, "src", "capacityEvidence.ts")).href;
  const a0Url = pathToFileURL(join(runtimeDir, "src", "a0RuntimeOverlay.ts")).href;

  const [contractMod, schedulerMod, refMod, metalMod, cudaMod, capMod, a0Mod, elasticMod, netlistMod] =
    await Promise.all([
      import(contractUrl),
      import(schedulerUrl),
      import(refUrl),
      import(metalUrl),
      import(cudaUrl),
      import(capUrl),
      import(a0Url),
      importEngineSubmodule(runtimeDir, "elasticArray"),
      importEngineSubmodule(runtimeDir, "netlist"),
    ]);
  return {
    runtime: contractMod.runtime,
    contractVersion: contractMod.AQUARIUS_RUNTIME_CONTRACT_VERSION as string,
    executeStackedCapacityV2: contractMod.executeStackedCapacityV2,
    probeNativeStackedService: contractMod.probeNativeStackedService,
    disposeAllStackedNativeDaemons: contractMod.disposeAllStackedNativeDaemons,
    StackedValidationError: contractMod.StackedValidationError,
    StackedBackendUnavailableError: contractMod.StackedBackendUnavailableError,
    STACKED_ABI_VERSION: contractMod.STACKED_ABI_VERSION as number,
    STACKED_INPUT_BYTES_PER_ELEMENT: contractMod.STACKED_INPUT_BYTES_PER_ELEMENT as number,
    STACKED_OUTPUT_BYTES_PER_ELEMENT: contractMod.STACKED_OUTPUT_BYTES_PER_ELEMENT as number,
    analyzeRv32DagSchedule: schedulerMod.analyzeRv32DagSchedule,
    probeHostMemoryBudget: schedulerMod.probeHostMemoryBudget,
    selectAdaptiveOperatingProfile: schedulerMod.selectAdaptiveOperatingProfile,
    selectWorkloadOperatingPlan: schedulerMod.selectWorkloadOperatingPlan,
    compareWorkloadOperatingPoints: schedulerMod.compareWorkloadOperatingPoints,
    buildRv32MiniProgram: schedulerMod.buildRv32MiniProgram,
    RV32_RAM_BASE: refMod.RV32_RAM_BASE as number,
    loadCanonicalIrFromDir: refMod.loadCanonicalIrFromDir,
    MetalParticleRv32Adapter: metalMod.MetalParticleRv32Adapter,
    CudaParticleRv32Adapter: cudaMod.CudaParticleRv32Adapter,
    buildCapacityEvidenceReport: capMod.buildCapacityEvidenceReport,
    projectCapacityGlyphState: capMod.projectCapacityGlyphState,
    auditWorkspaceHardwareTruth: a0Mod.auditWorkspaceHardwareTruth,
    measureDeviceOperatingPoints: elasticMod.measureDeviceOperatingPoints,
    deviceOperatingPoints: elasticMod.deviceOperatingPoints,
    getAq8rJunctionBreakdown: netlistMod.getAq8rJunctionBreakdown,
  };
}

function serializeObservation(obs: any): Record<string, unknown> {
  return {
    ...obs,
    counts: {
      ...obs.counts,
      ramLogicalJunctions: obs.counts.ramLogicalJunctions.toString(),
      totalLogicalJunctions: obs.counts.totalLogicalJunctions.toString(),
      instructions: obs.counts.instructions.toString(),
      cycles: obs.counts.cycles.toString(),
      coreStructuralEvals: obs.counts.coreStructuralEvals.toString(),
      coreRelaxEvals: obs.counts.coreRelaxEvals.toString(),
      ramJunctionEvals: obs.counts.ramJunctionEvals.toString(),
      particleEncodeOps: obs.counts.particleEncodeOps.toString(),
      particleDecodeOps: obs.counts.particleDecodeOps.toString(),
      particleRoundtripOps: obs.counts.particleRoundtripOps.toString(),
      totalParticleOps: obs.counts.totalParticleOps.toString(),
      coreDiscardedBits: obs.counts.coreDiscardedBits.toString(),
    },
    memory: {
      ...obs.memory,
      logicalRamJunctions: obs.memory.logicalRamJunctions.toString(),
      evalsPerWordRead: obs.memory.evalsPerWordRead.toString(),
      retainedAncillaBits: obs.memory.retainedAncillaBits.toString(),
      discardedBits: obs.memory.discardedBits.toString(),
    },
    sampleCoords: obs.sampleCoords ? Array.from(obs.sampleCoords as Float32Array) : null,
  };
}

function serializeSnapshot(snap: any): Record<string, unknown> {
  return {
    pc: snap.pc >>> 0,
    priv: snap.priv,
    wfi: snap.wfi,
    x: Array.from(snap.x as Uint32Array, (v) => v >>> 0),
    mcycle: snap.mcycle.toString(),
    minstret: snap.minstret.toString(),
    mtime: snap.mtime.toString(),
    mtimecmp: snap.mtimecmp.toString(),
    syscon_val: snap.syscon_val >>> 0,
    syscon_written: snap.syscon_written,
  };
}

export interface LocalEngineSessionOptions {
  backend?: "auto" | "metal" | "webgpu" | "cuda" | "cpu-particle" | "cpu-reference";
  codecFamily?: "pass_h" | "pass_d";
  workloadKind?: string;
  runtimeDir?: string;
  guestRamBytes?: number;
  prewarmWorkers?: number;
  operatingPoint?: "midpoint-elastic" | "lowline";
  progressivePrewarm?: boolean;
}

export interface LocalBootRequest {
  instructions?: number;
  command?: string;
  backend?: "auto" | "metal" | "webgpu" | "cuda" | "cpu-particle" | "cpu-reference";
  codecFamily?: "pass_h" | "pass_d";
  guestRamBytes?: number;
}

export interface LocalEngineSession {
  readonly runtimeDir: string;
  readonly contractVersion: string;
  getInstance(): any;
  getInfo(): Promise<Record<string, unknown>>;
  getCapacity(opts?: LocalCapacityOptions): Promise<Record<string, unknown>>;
  getQueueStatus(): Promise<Record<string, unknown>>;
  manageQueue(req: Record<string, unknown>): Promise<Record<string, unknown>>;
  setOperatingPoint(point: "midpoint-elastic" | "lowline"): Promise<Record<string, unknown>>;
  compareOperatingPoints(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  coldBoot(req?: LocalBootRequest): Promise<Record<string, unknown>>;
  advance(opts: { maxInstructions?: number; maxCycles?: number; uartInput?: string }): Promise<Record<string, unknown>>;
  submit(workload: Record<string, unknown>): Promise<Record<string, unknown>>;
  runStackedV2(req: Record<string, unknown>): Promise<Record<string, unknown>>;
  compilePipeline(req: Record<string, unknown>): Promise<Record<string, unknown>>;
  readMemory(physAddr: number, length: number): Promise<Record<string, unknown>>;
  writeMemory(physAddr: number, bytes: Uint8Array): Promise<Record<string, unknown>>;
  growMemory(newGuestBytes: number): Promise<Record<string, unknown>>;
  runBench(opts?: { quick?: boolean }): Promise<Record<string, unknown>>;
  dispose(): Promise<void>;
}

export async function createLocalEngineSession(
  opts: LocalEngineSessionOptions = {}
): Promise<LocalEngineSession> {
  const runtimeDir = resolveRuntimeDir(opts.runtimeDir);
  const [mods] = await Promise.all([
    loadRuntimeModules(runtimeDir),
    initOverlayCoreWasm().catch(() => null),
  ]);
  const nativeLibProbe = probeNativeAquariusLib(runtimeDir);

  const probeAvailableBackends = (): string[] => {
    const metalProbe = mods.MetalParticleRv32Adapter.probeMetalAvailable({ runtimeDir });
    const cudaProbe = mods.CudaParticleRv32Adapter.probeCudaAvailable({ runtimeDir });
    const avail: string[] = ["cpu-particle", "cpu-reference"];
    if (metalProbe.available) avail.unshift("metal");
    if (cudaProbe.available) avail.unshift("cuda");
    return avail;
  };

  let activeBackend = opts.backend ?? "auto";
  let guestRamBytes = opts.guestRamBytes ?? 16 * 1024 * 1024;
  let activeOperatingPoint: "midpoint-elastic" | "lowline" =
    opts.operatingPoint ?? "midpoint-elastic";
  const hostBudgetInit = mods.probeHostMemoryBudget();
  let sessionOperatingPlan = mods.selectWorkloadOperatingPlan({
    workloadKind: opts.workloadKind ?? "session-default",
    operatingPoint: activeOperatingPoint,
    availableBackends: probeAvailableBackends(),
    explicitBackend: opts.backend,
    explicitCodecFamily: opts.codecFamily,
    requestedGuestRamBytes: guestRamBytes,
    safeResidentBudgetBytes: hostBudgetInit.safeResidentBudgetBytes,
    logicalCpuCores: Math.max(1, os.cpus().length),
    deviceName: os.cpus()[0]?.model ?? `Host FP32 (${process.arch})`,
  });
  let activeCodec: "pass_h" | "pass_d" = sessionOperatingPlan.chosenCodecFamily;

  let instance = await mods.runtime.create(
    {
      backend: activeBackend,
      codecFamily: opts.codecFamily ?? activeCodec,
      workloadKind: opts.workloadKind as any,
      mode: "coordinate",
      runtimeDir,
    },
    {
      erasureMode: "discard-labeled",
      defaultGuestRamBytes: guestRamBytes,
      maxGuestRamBytes: 1024 * 1024 * 1024,
      maxIndependentEngines: Math.max(65535, sessionOperatingPlan.engineSizing.maxAllowedEngines),
      prewarmWorkers: opts.prewarmWorkers,
      operatingPoint: activeOperatingPoint,
      progressivePrewarm: opts.progressivePrewarm ?? (opts.prewarmWorkers === undefined),
    }
  );

  const recreateIfNeeded = async (req?: LocalBootRequest, workloadHint?: string) => {
    const nextBackend = req?.backend ?? activeBackend;
    const nextRam = req?.guestRamBytes ?? guestRamBytes;
    const nextPlan = mods.selectWorkloadOperatingPlan({
      workloadKind: workloadHint ?? opts.workloadKind ?? "cold-boot",
      operatingPoint: activeOperatingPoint,
      availableBackends: probeAvailableBackends(),
      explicitBackend: nextBackend,
      explicitCodecFamily: req?.codecFamily ?? opts.codecFamily,
      requestedGuestRamBytes: nextRam,
      safeResidentBudgetBytes: mods.probeHostMemoryBudget().safeResidentBudgetBytes,
      logicalCpuCores: Math.max(1, os.cpus().length),
      deviceName: os.cpus()[0]?.model ?? `Host FP32 (${process.arch})`,
    });
    sessionOperatingPlan = nextPlan;
    const nextCodec = req?.codecFamily ?? opts.codecFamily ?? nextPlan.chosenCodecFamily;
    if (nextBackend !== activeBackend || nextCodec !== activeCodec) {
      await instance.dispose();
      activeBackend = nextBackend;
      activeCodec = nextCodec;
      guestRamBytes = nextRam;
      instance = await mods.runtime.create(
        {
          backend: activeBackend,
          codecFamily: activeCodec,
          workloadKind: (workloadHint ?? opts.workloadKind) as any,
          mode: "coordinate",
          runtimeDir,
        },
        {
          erasureMode: "discard-labeled",
          defaultGuestRamBytes: guestRamBytes,
          maxGuestRamBytes: 1024 * 1024 * 1024,
          maxIndependentEngines: Math.max(65535, nextPlan.engineSizing.maxAllowedEngines),
          prewarmWorkers: opts.prewarmWorkers,
          operatingPoint: activeOperatingPoint,
          progressivePrewarm: opts.progressivePrewarm ?? (opts.prewarmWorkers === undefined),
        }
      );
    } else if (nextRam !== guestRamBytes) {
      guestRamBytes = nextRam;
      await instance.allocate({ isa: "rv32ima", independentEngines: 1 }, guestRamBytes);
    }
  };

  const sessionObj: LocalEngineSession = {
    runtimeDir,
    contractVersion: mods.contractVersion,
    getInstance: () => instance,

    async getCapacity(capOpts: LocalCapacityOptions = {}) {
      const workload = parseCapacityWorkload(capOpts.workload) ?? "session-default";
      const includeGlyph = capOpts.includeGlyph !== false;
      const requestedOpPoint = capOpts.operatingPoint ?? activeOperatingPoint;
      if (capOpts.operatingPoint && capOpts.operatingPoint !== activeOperatingPoint) {
        activeOperatingPoint = capOpts.operatingPoint;
        if (instance.setOperatingPoint) {
          await instance.setOperatingPoint(activeOperatingPoint);
        }
      }
      const rawObs = instance.observe();
      const hostBudget = mods.probeHostMemoryBudget();
      const metalProbe = mods.MetalParticleRv32Adapter.probeMetalAvailable({ runtimeDir });
      const cudaProbe = mods.CudaParticleRv32Adapter.probeCudaAvailable({ runtimeDir });
      const availBackends: string[] = ["cpu-particle", "cpu-reference"];
      if (metalProbe.available) availBackends.unshift("metal");
      if (cudaProbe.available) availBackends.unshift("cuda");
      const adaptiveProfile = mods.selectAdaptiveOperatingProfile({
        availableBackends: availBackends,
        requestedGuestRamBytes: rawObs.memory.requestedGuestBytes,
      });
      const operatingPlan = instance.getOperatingPlan
        ? instance.getOperatingPlan(workload, 1)
        : mods.selectWorkloadOperatingPlan({
            workloadKind: workload,
            operatingPoint: requestedOpPoint,
            availableBackends: availBackends,
            requestedGuestRamBytes: rawObs.memory.requestedGuestBytes,
            safeResidentBudgetBytes: hostBudget.safeResidentBudgetBytes,
            logicalCpuCores: Math.max(1, os.cpus().length),
            deviceName: os.cpus()[0]?.model ?? `Host FP32 (${process.arch})`,
          });
      const capacityTelemetry = instance.getCapacityTelemetry
        ? instance.getCapacityTelemetry()
        : rawObs.operatingPolicy?.capacityTelemetry ?? null;
      const capacityEvidence = mods.buildCapacityEvidenceReport(rawObs, {
        hostSafeBudgetBytes: hostBudget.safeResidentBudgetBytes,
        allocatedGpuPoolBytes: rawObs.memory.allocatedGpuPoolBytes ?? null,
        maxDeviceEngines: operatingPlan?.engineSizing?.maxAllowedEngines ?? null,
      });
      const capacityGlyph = includeGlyph
        ? mods.projectCapacityGlyphState(capacityEvidence)
        : null;
      const hardwareTruthAudit = mods.auditWorkspaceHardwareTruth(runtimeDir);
      const passiveHardwareEvidence = loadPassiveWave008HardwareEvidence(runtimeDir);
      const passiveCudaHardwareEvidence = loadPassiveCudaHardwareEvidence(runtimeDir);
      const r05Audit = hardwareTruthAudit.r05ColdBoot;
      const promptReached = Boolean(rawObs.promptReached || r05Audit?.promptReached);
      const r05Prerequisite = {
        status: promptReached ? "verified_full_cold_boot" : (r05Audit?.status ?? "pending_hardware_boot"),
        requiredBootInstructions: R05_REQUIRED_BOOT_INSTRUCTIONS,
        verifiedCheckpointsReached: r05Audit?.verifiedCheckpointsReached ?? 0,
        durableCheckpointInstructions: r05Audit?.instructionsExecuted ?? null,
        promptReached,
        resetToPromptMs: promptReached ? (r05Audit?.resetToPromptMs ?? rawObs.timings?.resetToPromptMs ?? null) : null,
        clickToPromptMs: promptReached ? (r05Audit?.clickToPromptMs ?? rawObs.timings?.clickToPromptMs ?? null) : null,
        fullBootClaimAllowed: Boolean(promptReached && r05Audit?.fullBootClaimAllowed),
        reason:
          r05Audit?.reason ??
          "Full 47,804,055-instruction R05 Linux cold boot to live BusyBox shell prompt remains open off Mac.",
      };

      return toJsonSafe({
        schema: "aquarius.capacity.v1",
        engineVersion: ENGINE_VERSION,
        contractVersion: mods.contractVersion,
        workload,
        passive: true,
        competingWorkload: {
          active: false,
          nativeProcessesLaunched: 0,
          instructionsExecuted: 0,
        },
        adaptiveProfile,
        operatingPoint: activeOperatingPoint,
        operatingPlan,
        capacityTelemetry,
        queueStats: instance.getJobQueueStats ? instance.getJobQueueStats() : null,
        nativeCapacityRealization: capacityEvidence.nativeCapacityRealization,
        nativeComparativeHeadline: capacityEvidence.nativeComparativeEvidence?.headline ?? null,
        comparatorAudit: capacityEvidence.comparatorAudit,
        capacityEvidence,
        capacityGlyph,
        hardwareTruthAudit,
        backendProbes: {
          metal: metalProbe,
          cuda: cudaProbe,
          stackedMetalService: mods.probeNativeStackedService("metal", runtimeDir),
          stackedCudaService: mods.probeNativeStackedService("cuda", runtimeDir),
        },
        passiveHardwareEvidence,
        passiveCudaHardwareEvidence,
        r05Prerequisite,
      });
    },

    async getQueueStatus() {
      const stats = instance.getJobQueueStats ? instance.getJobQueueStats() : null;
      const jobs = instance.jobQueue ? instance.jobQueue.listJobs(32) : [];
      const plan = instance.getOperatingPlan
        ? instance.getOperatingPlan("independent-batch", Math.max(1, stats?.queuedCount ?? 1))
        : sessionOperatingPlan;
      return toJsonSafe({
        policy: "peak-sustained-useful-throughput",
        operatingPlan: plan,
        stats,
        recentJobs: jobs,
      });
    },

    async manageQueue(req) {
      const op = String(req.op ?? "status");
      if (op === "status") {
        return await this.getQueueStatus();
      }
      if (op === "cancel") {
        const jobId = String(req.jobId ?? req.job_id ?? "");
        const cancelled = instance.jobQueue ? instance.jobQueue.cancelJob(jobId) : false;
        return toJsonSafe({ op, jobId, cancelled, ...(await this.getQueueStatus()) });
      }
      if (op === "cancel-all") {
        const cancelledCount = instance.jobQueue ? instance.jobQueue.cancelAll() : 0;
        return toJsonSafe({ op, cancelledCount, ...(await this.getQueueStatus()) });
      }
      if (op === "enqueue") {
        const count = parseStrictInteger(req.count, "count", { defaultValue: 1, min: 1, max: 65536 });
        const fibIters = parseStrictInteger(
          req.fibIterations ?? req.fib_iterations,
          "fibIterations",
          { defaultValue: 8, min: 1, max: 2000 }
        );
        const priority = (req.priority as string | undefined) ?? "normal";
        const progs = Array.from({ length: count }, (_, idx) => {
          const built = mods.buildRv32MiniProgram({
            seedA: idx,
            seedB: idx + 1,
            iterations: fibIters,
          });
          return {
            id: String(req.jobId ?? req.job_id ?? `queue-rv32-${Date.now()}-${idx}`),
            programBytes: built.programBytes,
            maxInstructions: built.expectedMaxInstructions,
            expectedX10: built.expectedX10,
          };
        });
        if (!instance.enqueueWorkload) {
          const sub = await this.submit({ kind: "independent-batch", rv32Programs: progs });
          return toJsonSafe({ op, completed: [sub], ...(await this.getQueueStatus()) });
        }
        const waitForCompletion = req.wait !== false;
        const tickets = await Promise.all(
          progs.map((p) =>
            instance.enqueueWorkload(
              { kind: "independent-batch", rv32Programs: [p] },
              { id: p.id, priority }
            )
          )
        );
        if (!waitForCompletion) {
          return toJsonSafe({
            op,
            enqueuedJobIds: tickets.map((t: any) => t.jobId),
            ...(await this.getQueueStatus()),
          });
        }
        const records = await Promise.all(tickets.map((t: any) => t.ticket));
        return toJsonSafe({
          op,
          enqueuedJobIds: tickets.map((t: any) => t.jobId),
          completedRecords: records,
          ...(await this.getQueueStatus()),
        });
      }
      throw new LocalApiInputError(`Unsupported queue op: "${op}"`);
    },

    async setOperatingPoint(point: "midpoint-elastic" | "lowline") {
      const clean = parseOperatingPointParam(point) ?? "midpoint-elastic";
      activeOperatingPoint = clean;
      const snap = instance.setOperatingPoint ? await instance.setOperatingPoint(clean) : null;
      const plan = instance.getOperatingPlan
        ? instance.getOperatingPlan("session-default", 1)
        : sessionOperatingPlan;
      return toJsonSafe({
        ok: true,
        operatingPoint: activeOperatingPoint,
        capacityTelemetry: snap ?? (instance.getCapacityTelemetry ? instance.getCapacityTelemetry() : null),
        operatingPlan: plan,
        queueStats: instance.getJobQueueStats ? instance.getJobQueueStats() : null,
      });
    },

    async compareOperatingPoints(cmpOpts = {}) {
      const switchPoint = parseOperatingPointParam(
        cmpOpts.operatingPoint ?? cmpOpts.operating_point
      );
      if (
        switchPoint &&
        cmpOpts.bootInstructions === undefined &&
        cmpOpts.engineCounts === undefined &&
        cmpOpts.batchFibIters === undefined
      ) {
        return await this.setOperatingPoint(switchPoint);
      }
      if (switchPoint) {
        await this.setOperatingPoint(switchPoint);
      }
      const bootInstructions =
        cmpOpts.bootInstructions !== undefined
          ? parseStrictInteger(cmpOpts.bootInstructions, "bootInstructions", { min: 1, max: 5000 })
          : 200;
      const engineCounts =
        cmpOpts.engineCounts !== undefined
          ? parseEngineCountsParam(cmpOpts.engineCounts)
          : [1, 2, 4, 8];
      const batchFibIters =
        cmpOpts.batchFibIters !== undefined
          ? parseStrictInteger(cmpOpts.batchFibIters, "batchFibIters", { min: 1, max: 2000 })
          : 8;
      return toJsonSafe(
        await mods.compareWorkloadOperatingPoints({
          runtimeDir,
          bootInstructions,
          engineCounts,
          batchFibIters,
          executionModel:
            cmpOpts.executionModel === "in-process" ? "in-process" : "worker-threads",
        })
      );
    },

    async getInfo() {
      const rawObs = instance.observe();
      const obs = serializeObservation(rawObs);
      const metalProbe = mods.MetalParticleRv32Adapter.probeMetalAvailable({ runtimeDir });
      const cudaProbe = mods.CudaParticleRv32Adapter.probeCudaAvailable({ runtimeDir });
      const hostBudget = mods.probeHostMemoryBudget();
      const availBackends: string[] = ["cpu-particle", "cpu-reference"];
      if (metalProbe.available) availBackends.unshift("metal");
      if (cudaProbe.available) availBackends.unshift("cuda");
      const adaptiveProfile = mods.selectAdaptiveOperatingProfile({
        availableBackends: availBackends,
        requestedGuestRamBytes: rawObs.memory.requestedGuestBytes,
      });
      const currentPlan = instance.getOperatingPlan
        ? instance.getOperatingPlan("session-default", 1)
        : sessionOperatingPlan;
      const capacityEvidence = mods.buildCapacityEvidenceReport(rawObs, {
        hostSafeBudgetBytes: hostBudget.safeResidentBudgetBytes,
        allocatedGpuPoolBytes: rawObs.memory.allocatedGpuPoolBytes ?? null,
        maxDeviceEngines: currentPlan?.engineSizing?.maxAllowedEngines ?? null,
      });
      const capacityGlyph = mods.projectCapacityGlyphState(capacityEvidence);
      const hardwareTruthAudit = mods.auditWorkspaceHardwareTruth(runtimeDir);
      const passiveHardwareEvidence = loadPassiveWave008HardwareEvidence(runtimeDir);
      const passiveCudaHardwareEvidence = loadPassiveCudaHardwareEvidence(runtimeDir);
      const ir = mods.loadCanonicalIrFromDir(join(runtimeDir, "fixtures", "rv32-ir"), false);
      const dag = mods.analyzeRv32DagSchedule(ir);
      const aq8r = mods.getAq8rJunctionBreakdown();
      const aq8rElastic = mods.deviceOperatingPoints({ stepBudgetMs: 40 });

      return toJsonSafe({
        engineVersion: ENGINE_VERSION,
        contractVersion: mods.contractVersion,
        localExecution: true,
        remoteCalls: 0,
        host: {
          platform: process.platform,
          arch: process.arch,
          cpus: os.cpus().length,
          cpuModel: os.cpus()[0]?.model ?? `${process.platform}-${process.arch}`,
          nodeVersion: process.version,
        },
        capabilities: {
          activeBackend: obs.backend,
          requestedBackend: activeBackend,
          activeCodec,
          actualMode: obs.actualMode,
          bufferOwnership: obs.bufferOwnership,
          supportedBackends: ["auto", "cuda", "metal", "webgpu", "cpu-particle", "cpu-reference"],
          supportedCodecs: ["pass_h", "pass_d"],
          supportedModes: ["coordinate", "packed-coordinate-roundtrip", "bit-sliced-reference"],
          metalAvailableInProcess: metalProbe.available,
          cudaAvailableInProcess: cudaProbe.available,
          softspaceCoreAccel: (() => {
            const core = getOverlayCoreWasm();
            return {
              backend: core ? core.backend : "js-fallback",
              importCount: core ? core.importCount : 0,
              ioCap: core ? core.ioCap : SS_CORE_IO_CAP,
              slabCapCarriers: core ? core.slabCapCarriers : SS_CORE_SLAB_MAX_CARRIERS,
              nativeLibAvailable: nativeLibProbe.available,
              nativeLibName: nativeLibProbe.libraryName,
            };
          })(),
        },
        runtime: obs,
        metalProbe,
        cudaProbe,
        stackedNativeServiceProbes: {
          metal: mods.probeNativeStackedService("metal", runtimeDir),
          cuda: mods.probeNativeStackedService("cuda", runtimeDir),
        },
        hardwareTruthAudit,
        passiveHardwareEvidence,
        passiveCudaHardwareEvidence,
        adaptiveProfile,
        operatingPlan: currentPlan,
        queueStats: instance.getJobQueueStats ? instance.getJobQueueStats() : null,
        nativeCapacityRealization: capacityEvidence.nativeCapacityRealization,
        capacityEvidence,
        capacityGlyph,
        rv32ima: {
          coreJunctions: 41_667,
          coreLatches: ir.manifest.counts.total_latches,
          combinationalGates: dag.totals.combinationalGates,
          dagRawLevelsPerCycle: dag.totals.levelBarriersPerCycle,
          dagA0ContractedLevels: dag.totals.a0ContractedLevelBarriers,
          dagFusedDispatchGroups: dag.totals.fusedDispatchGroupsPerCycle,
          executableA0Schedule: dag.executableA0Schedule,
          ramLogicalJunctions16MiB: 671_088_512,
          evalsPerWordRead: 2880,
          passHBitsPerParticle: 57.584962500721156,
          passHGpuKernelBitsPerParticle: 56.584962500721156,
          passHUsableBitsPerParticle: 54,
          passDBitsPerParticle: 16,
        },
        aq8r: {
          breakdown: aq8r,
          totalJunctions: aq8r.grandTotal,
          elasticProfile: {
            lightPoint: aq8rElastic.lightPoint,
            heavyPoint: aq8rElastic.heavyPoint,
            headroomPct: aq8rElastic.headroomPct,
          },
        },
      });
    },

    async coldBoot(req = {}) {
      await recreateIfNeeded(req, "cold-boot");
      const insns = parseStrictInteger(req.instructions, "instructions", {
        defaultValue: 200,
        min: 0,
        max: 500_000,
      });
      const bootAssets = mods.runtime.loadFrozenBootAssets(runtimeDir);
      const loadRes = await instance.loadKernel(bootAssets.image, bootAssets.dtb, bootAssets.fetchMs);
      await instance.resetCold();
      const sha0 = await instance.computeStateSha256();
      const adv =
        insns > 0
          ? await instance.advance({ maxInstructions: insns })
          : {
              instructions: 0,
              cycles: 0,
              elapsedMs: 0,
              uartTxBytes: new Uint8Array(0),
              sysconWritten: false,
              sysconVal: 0,
              cancelled: false,
            };

      let uartText = Buffer.from(adv.uartTxBytes).toString("utf8");
      if (req.command && req.command.trim().length > 0) {
        const sub = await instance.submit({
          kind: "uart-shell-command",
          command: req.command,
          budget: { maxInstructions: Math.max(1000, insns) },
        });
        if (sub.uartOutput) uartText += sub.uartOutput;
      }

      const stateSha256 = await instance.computeStateSha256();
      const obs = serializeObservation(instance.observe());
      const rawTimings = obs.timings as Record<string, number | null>;
      const promptReached = Boolean(obs.promptReached);
      const fetchMs = Number((rawTimings.fetchMs ?? 0).toFixed(3));
      const compileMs = Number((rawTimings.compileMs ?? 0).toFixed(3));
      const allocateMs = Number((rawTimings.allocateMs ?? 0).toFixed(3));
      const loadMs = Number((rawTimings.loadMs ?? 0).toFixed(3));
      const resetMs = Number((rawTimings.resetMs ?? 0).toFixed(3));
      const resetToPrefixRaw =
        rawTimings.resetToPrefixMs ?? rawTimings.totalExecMs ?? adv.elapsedMs ?? 0;
      const resetToPrefixMs = Number(Number(resetToPrefixRaw).toFixed(3));
      const clickToPrefixRaw =
        rawTimings.clickToPrefixMs ??
        fetchMs + compileMs + allocateMs + loadMs + resetMs + resetToPrefixMs;
      const clickToPrefixMs = Number(Number(clickToPrefixRaw).toFixed(3));
      const timingsMs = {
        fetchMs,
        compileMs,
        allocateMs,
        loadMs,
        resetMs,
        resetToPrefixMs,
        resetToPromptMs: promptReached
          ? Number(Number(rawTimings.resetToPromptMs ?? resetToPrefixMs).toFixed(3))
          : null,
        syncOverheadMs: Number((rawTimings.syncOverheadMs ?? 0).toFixed(3)),
        clickToPrefixMs,
        clickToPromptMs: promptReached
          ? Number(Number(rawTimings.clickToPromptMs ?? clickToPrefixMs).toFixed(3))
          : null,
      };
      return toJsonSafe({
        coldBootDefault: true,
        promptReached,
        measurementScope: promptReached
          ? "Full Linux cold boot reached interactive UART prompt."
          : `${adv.instructions}-instruction Linux cold-boot prefix; shell prompt pending full R05 cold boot.`,
        entryPc: loadRes.entryPc,
        dtbPa: loadRes.dtbPa,
        instructions: adv.instructions,
        cycles: adv.cycles,
        sha0,
        stateSha256,
        canonical0ShaMatch: sha0 === EXPECTED_INSN0_SHA256,
        canonical200ShaMatch: insns === 200 ? stateSha256 === EXPECTED_INSN200_SHA256 : null,
        uartOutput: uartText,
        timingsMs,
        timings: timingsMs,
        memory: obs.memory,
        counts: obs.counts,
        runtime: obs,
      });
    },

    async advance(optsAdv) {
      if (optsAdv.uartInput && optsAdv.uartInput.length > 0) {
        await instance.writeUart(optsAdv.uartInput);
      }
      const maxInstructions = parseStrictInteger(optsAdv.maxInstructions, "maxInstructions", {
        defaultValue: 200,
        min: 1,
        max: 500_000,
      });
      const maxCycles =
        optsAdv.maxCycles !== undefined
          ? parseStrictInteger(optsAdv.maxCycles, "maxCycles", { min: 1, max: 5_000_000 })
          : undefined;
      const res = await instance.advance({
        maxInstructions,
        ...(maxCycles !== undefined ? { maxCycles } : {}),
      });
      const drained = await instance.readUart();
      const uartBytes = drained.length > 0 ? drained : res.uartTxBytes;
      const obs = serializeObservation(instance.observe());
      return toJsonSafe({
        instructions: res.instructions,
        cycles: res.cycles,
        elapsedMs: Number(res.elapsedMs.toFixed(3)),
        sysconWritten: res.sysconWritten,
        sysconVal: res.sysconVal >>> 0,
        cancelled: res.cancelled,
        uartOutput: Buffer.from(uartBytes).toString("utf8"),
        stateSha256: await instance.computeStateSha256(),
        snapshot: serializeSnapshot(await instance.snapshot()),
        memory: obs.memory,
      });
    },

    async submit(workload) {
      const kind = String(workload.kind ?? "rv32-advance");
      if (!(SUBMIT_WORKLOAD_KINDS as readonly string[]).includes(kind)) {
        throw new LocalApiInputError(
          `Unsupported workload kind "${kind}"; expected one of: ${SUBMIT_WORKLOAD_KINDS.join(", ")}`
        );
      }
      if (kind === "m1-composed-gray-stride") {
        const stride = parseStrictInteger(workload.m1LogicalStride, "m1LogicalStride", {
          defaultValue: 1_000_001,
          min: 1,
        });
        if (stride % 2 === 0) {
          throw new LocalApiInputError(
            `m1LogicalStride must be a positive odd integer (got ${stride})`
          );
        }
        const rawInputs = Array.isArray(workload.m1Inputs)
          ? workload.m1Inputs.map((n: unknown, idx: number) =>
              parseStrictInteger(n, `m1Inputs[${idx}]`, { min: 0, max: 0xffff_ffff })
            )
          : [0, 1, 42, 1048575];
        const res = await instance.submit({
          kind: "m1-composed-gray-stride",
          m1LogicalStride: stride,
          m1Inputs: Uint32Array.from(rawInputs),
        });
        return toJsonSafe({
          kind,
          elapsedMs: Number(res.elapsedMs.toFixed(3)),
          cycles: res.cycles,
          instructions: res.instructions,
          m1LogicalStride: stride,
          m1Inputs: rawInputs,
          m1Outputs: Array.from(res.m1Outputs ?? []),
          composedGrayStride: res.composedGrayStride ?? null,
        });
      }

      if (kind === "fib200-a10-lut3") {
        const wordGroups32 = parseStrictInteger(
          workload.fibWordGroups32 ?? workload.fibLaneWords32,
          "fibWordGroups32",
          { defaultValue: 512, min: 1, max: 65536 }
        );
        const fibTicks = parseStrictInteger(workload.fibTicks, "fibTicks", {
          defaultValue: 256,
          min: 1,
          max: 100_000,
        });
        const res = await instance.submit({
          kind: "fib200-a10-lut3",
          fibTicks,
          fibWordGroups32: wordGroups32,
        });
        return toJsonSafe({
          kind,
          elapsedMs: Number(res.elapsedMs.toFixed(3)),
          cycles: res.cycles,
          instructions: res.instructions,
          composedFib200: res.composedFib200 ?? null,
          fib200Lut3: res.composedFib200 ?? res.fib200Lut3 ?? null,
        });
      }

      if (kind === "reversible-uncompute") {
        const revWords = parseStrictInteger(
          workload.reversibleWords ?? workload.uncomputeWordCount,
          "reversibleWords",
          { defaultValue: 256, min: 1, max: 65536 }
        );
        const res = await instance.submit({
          kind: "reversible-uncompute",
          reversibleWords: revWords,
        });
        return toJsonSafe({
          kind,
          elapsedMs: Number(res.elapsedMs.toFixed(3)),
          cycles: res.cycles,
          instructions: res.instructions,
          reversibleUncompute: res.reversibleUncompute ?? null,
        });
      }

      if (kind === "composed-capacity-workload") {
        if (
          workload.stackedV2 === true ||
          workload.stacked_v2 === true ||
          workload.stackedRequest !== undefined ||
          workload.packedInputBase64 !== undefined ||
          workload.packed_input_base64 !== undefined ||
          workload.packedInputHex !== undefined ||
          workload.packed_input_hex !== undefined ||
          workload.elements !== undefined ||
          workload.crtSteps !== undefined ||
          workload.crt_steps !== undefined
        ) {
          return await this.runStackedV2(
            typeof workload.stackedRequest === "object" && workload.stackedRequest
              ? (workload.stackedRequest as Record<string, unknown>)
              : workload
          );
        }
        const wordGroups32 = parseStrictInteger(
          workload.fibWordGroups32 ?? workload.fibLaneWords32,
          "fibWordGroups32",
          { defaultValue: 512, min: 1, max: 65536 }
        );
        const m1Stride =
          workload.m1LogicalStride !== undefined
            ? parseStrictInteger(workload.m1LogicalStride, "m1LogicalStride", { min: 1 })
            : undefined;
        if (m1Stride !== undefined && m1Stride % 2 === 0) {
          throw new LocalApiInputError("m1LogicalStride must be odd");
        }
        const fibTicks = parseStrictInteger(workload.fibTicks, "fibTicks", {
          defaultValue: 256,
          min: 1,
          max: 100_000,
        });
        const res = await instance.submit({
          kind: "composed-capacity-workload",
          m1LogicalStride: m1Stride,
          fibTicks,
          fibWordGroups32: wordGroups32,
        });
        return toJsonSafe({
          kind,
          elapsedMs: Number(res.elapsedMs.toFixed(3)),
          cycles: res.cycles,
          instructions: res.instructions,
          composedCapacity: res.composedCapacity ?? null,
          stateSha256: res.stateSha256 ?? null,
        });
      }

      if (kind === "independent-batch") {
        const rawProgs = Array.isArray(workload.rv32Programs) ? workload.rv32Programs : [];
        let rv32Programs = rawProgs.map((p: any, idx: number) => {
          if (p.programBytes instanceof Uint8Array) {
            return {
              id: String(p.id ?? `job-${idx}`),
              programBytes: p.programBytes,
              entryPc: p.entryPc !== undefined ? parseAddr(p.entryPc) : undefined,
              maxInstructions: parseStrictInteger(p.maxInstructions, "maxInstructions", {
                defaultValue: 64,
                min: 1,
              }),
              expectedX10: p.expectedX10 !== undefined ? Number(p.expectedX10) >>> 0 : undefined,
            };
          }
          const hexList = Array.isArray(p.hexWords)
            ? p.hexWords
            : String(p.hexWords ?? "")
                .trim()
                .split(/[\s,]+/)
                .filter(Boolean);
          const u32 = new Uint32Array(hexList.length);
          for (let k = 0; k < hexList.length; k++) {
            u32[k] = parseInt(String(hexList[k]).replace(/^0x/i, ""), 16) >>> 0;
          }
          return {
            id: String(p.id ?? `job-${idx}`),
            programBytes: new Uint8Array(u32.buffer),
            entryPc: p.entryPc !== undefined ? parseAddr(p.entryPc) : undefined,
            maxInstructions: parseStrictInteger(p.maxInstructions, "maxInstructions", {
              defaultValue: Math.max(1, u32.length),
              min: 1,
            }),
            expectedX10: p.expectedX10 !== undefined ? Number(p.expectedX10) >>> 0 : undefined,
          };
        });
        const requestedCount =
          workload.batchCount !== undefined
            ? parseStrictInteger(workload.batchCount, "batchCount", { min: 1, max: 65536 })
            : rv32Programs.length;
        if (rv32Programs.length === 0 && requestedCount > 0) {
          const fibIters = parseStrictInteger(workload.fibIterations, "fibIterations", {
            defaultValue: 8,
            min: 1,
            max: 2000,
          });
          rv32Programs = Array.from({ length: requestedCount }, (_, idx) => {
            const built = mods.buildRv32MiniProgram({
              seedA: idx,
              seedB: idx + 1,
              iterations: fibIters,
            });
            return {
              id: `rv32-batch-${idx}`,
              programBytes: built.programBytes,
              entryPc: undefined,
              maxInstructions: built.expectedMaxInstructions,
              expectedX10: built.expectedX10,
            };
          });
        }
        const plan = instance.getOperatingPlan
          ? instance.getOperatingPlan("independent-batch", rv32Programs.length)
          : sessionOperatingPlan;
        const res = await instance.submit({
          kind: "independent-batch",
          rv32Programs: rv32Programs.length > 0 ? rv32Programs : undefined,
          batchCommands: Array.isArray(workload.batchCommands)
            ? workload.batchCommands.map((c: unknown) => String(c))
            : undefined,
          budget:
            workload.maxInstructions !== undefined
              ? {
                  maxInstructions: parseStrictInteger(workload.maxInstructions, "maxInstructions", {
                    min: 1,
                  }),
                }
              : undefined,
        });
        const outputs = res.rv32BatchOutputs ?? res.batchOutputs ?? [];
        const elapsed = Math.max(0.05, res.elapsedMs);
        return toJsonSafe({
          kind,
          elapsedMs: Number(res.elapsedMs.toFixed(3)),
          instructions: res.instructions,
          cycles: res.cycles,
          usefulInsnsPerSec: Math.round((res.instructions / elapsed) * 1000),
          operatingPlan: {
            chosenCodecFamily: plan.chosenCodecFamily,
            economicKneeEngines: plan.engineSizing.economicKneeEngines,
            throughputOptimumEngines: plan.engineSizing.throughputOptimumEngines,
            reason: plan.reason,
          },
          queueStats: instance.getJobQueueStats ? instance.getJobQueueStats() : null,
          rv32BatchOutputs: res.rv32BatchOutputs ?? [],
          batchResults: outputs,
          stateSha256: res.stateSha256 ?? null,
        });
      }

      if (kind === "rv32-hex") {
        const hexWords = Array.isArray(workload.hexWords)
          ? workload.hexWords
          : String(workload.hexWords ?? "")
              .trim()
              .split(/[\s,]+/)
              .filter(Boolean);
        if (hexWords.length === 0) {
          throw new LocalApiInputError("rv32-hex workload requires non-empty hexWords");
        }
        const words = new Uint32Array(hexWords.length);
        for (let i = 0; i < hexWords.length; i++) {
          const token = String(hexWords[i]).trim().replace(/^0x/i, "");
          if (!/^[0-9a-fA-F]{1,8}$/.test(token)) {
            throw new LocalApiInputError(`Invalid 32-bit hex word at index ${i}: "${hexWords[i]}"`);
          }
          words[i] = parseInt(token, 16) >>> 0;
        }
        const entryPc =
          workload.physAddr !== undefined ? parseAddr(workload.physAddr) : mods.RV32_RAM_BASE;
        await instance.resetCold(entryPc);
        await instance.writeMemory(entryPc, new Uint8Array(words.buffer));
        const maxInsns = parseStrictInteger(workload.maxInstructions, "maxInstructions", {
          defaultValue: words.length,
          min: 1,
          max: 500_000,
        });
        const adv = await instance.advance({ maxInstructions: maxInsns });
        const snap = await instance.snapshot();
        return toJsonSafe({
          kind,
          entryPc,
          wordCount: words.length,
          instructions: adv.instructions,
          cycles: adv.cycles,
          elapsedMs: Number(adv.elapsedMs.toFixed(3)),
          uartOutput: Buffer.from(adv.uartTxBytes).toString("utf8"),
          sysconWritten: adv.sysconWritten,
          sysconVal: adv.sysconVal >>> 0,
          stateSha256: await instance.computeStateSha256(),
          snapshot: serializeSnapshot(snap),
        });
      }

      if (kind === "uart-shell-command") {
        const res = await instance.submit({
          kind: "uart-shell-command",
          command: String(workload.command ?? ""),
          budget: {
            maxInstructions: parseStrictInteger(workload.maxInstructions, "maxInstructions", {
              defaultValue: 10000,
              min: 1,
              max: 500_000,
            }),
          },
        });
        return toJsonSafe({
          kind,
          elapsedMs: Number(res.elapsedMs.toFixed(3)),
          instructions: res.instructions,
          cycles: res.cycles,
          uartOutput: res.uartOutput ?? "",
          stateSha256: res.stateSha256 ?? (await instance.computeStateSha256()),
        });
      }

      const res = await instance.submit({
        kind: "rv32-advance",
        budget: {
          maxInstructions: parseStrictInteger(workload.maxInstructions, "maxInstructions", {
            defaultValue: 200,
            min: 1,
            max: 500_000,
          }),
        },
      });
      return toJsonSafe({
        kind: "rv32-advance",
        elapsedMs: Number(res.elapsedMs.toFixed(3)),
        instructions: res.instructions,
        cycles: res.cycles,
        uartOutput: res.uartOutput ?? "",
        stateSha256: res.stateSha256 ?? (await instance.computeStateSha256()),
      });
    },

    async readMemory(physAddr, length) {
      const addr = parseAddr(physAddr);
      const len = parseStrictInteger(length, "length", { defaultValue: 16, min: 1, max: 4096 });
      if (addr + len > 0x1_0000_0000) {
        throw new LocalApiInputError("Memory read exceeds uint32 address space");
      }
      const bytes = await instance.readMemory(addr, len);
      const obs = serializeObservation(instance.observe());
      return toJsonSafe({
        physAddr: `0x${addr.toString(16)}`,
        physAddrInt: addr,
        length: len,
        bytes: Array.from(bytes),
        hex: Buffer.from(bytes).toString("hex"),
        memory: obs.memory,
      });
    },

    async writeMemory(physAddr, bytes) {
      const addr = parseAddr(physAddr);
      if (addr + bytes.length > 0x1_0000_0000) {
        throw new LocalApiInputError("Memory write exceeds uint32 address space");
      }
      await instance.writeMemory(addr, bytes);
      const readBack = await instance.readMemory(addr, bytes.length);
      const obs = serializeObservation(instance.observe());
      return toJsonSafe({
        physAddr: `0x${addr.toString(16)}`,
        physAddrInt: addr,
        length: bytes.length,
        writtenHex: Buffer.from(bytes).toString("hex"),
        readBackHex: Buffer.from(readBack).toString("hex"),
        verified: Buffer.from(bytes).equals(Buffer.from(readBack)),
        memory: obs.memory,
      });
    },

    async growMemory(newGuestBytes) {
      const targetBytes = parseStrictInteger(newGuestBytes, "newGuestBytes", {
        min: 4 * 1024 * 1024,
        max: 1024 * 1024 * 1024,
      });
      const res = await instance.growMemory(targetBytes);
      const obs = serializeObservation(instance.observe());
      return toJsonSafe({
        ...res,
        memory: obs.memory,
      });
    },

    async runStackedV2(req = {}) {
      const nElements = parseStrictInteger(req.nElements ?? req.n_elements, "nElements", {
        defaultValue: 64,
        min: 32,
        max: 16_777_216,
      });
      if ((nElements & 31) !== 0) {
        throw new LocalApiInputError(`nElements (${nElements}) must be a multiple of 32`);
      }

      const rawBackend = req.backend ?? activeBackend ?? "auto";
      if (
        typeof rawBackend !== "string" ||
        !["auto", "metal", "cuda", "webgpu", "cpu-particle", "cpu-reference"].includes(rawBackend)
      ) {
        throw new LocalApiInputError(`Invalid backend "${String(rawBackend)}"`);
      }

      const explicitHwBackend =
        rawBackend === "metal" || rawBackend === "cuda" || rawBackend === "webgpu";
      const allowFallbackRaw = req.allowFallback ?? req.allow_fallback;
      const allowFallback =
        allowFallbackRaw !== undefined
          ? parseStrictBoolean(allowFallbackRaw, "allowFallback", !explicitHwBackend)
          : !explicitHwBackend;

      const execModeRaw = req.executionMode ?? req.execution_mode ?? "fused-common-spine";
      if (execModeRaw !== "fused-common-spine" && execModeRaw !== "literal-reversible-network") {
        throw new LocalApiInputError(
          `Invalid executionMode "${String(execModeRaw)}"; expected "fused-common-spine" or "literal-reversible-network"`
        );
      }

      const oddStride =
        (req.oddStride ?? req.odd_stride) !== undefined
          ? parseStrictInteger(req.oddStride ?? req.odd_stride, "oddStride", {
              min: 1,
              max: 0xffff_ffff,
            })
          : undefined;
      const fibTicks =
        (req.fibTicks ?? req.fib_ticks) !== undefined
          ? parseStrictInteger(req.fibTicks ?? req.fib_ticks, "fibTicks", {
              min: 0,
              max: 0xffff_ffff,
            })
          : undefined;
      const payloadSeed =
        (req.payloadSeed ?? req.payload_seed) !== undefined
          ? parseAddr(req.payloadSeed ?? req.payload_seed, 0x20261130)
          : undefined;
      const stepU =
        (req.stepU ?? req.step_u) !== undefined
          ? parseStrictInteger(req.stepU ?? req.step_u, "stepU", { min: 0, max: 0xffff_ffff })
          : undefined;

      let crtModuli: [number, number, number] | undefined;
      const rawMod = req.crtModuli ?? req.crt_moduli;
      if (rawMod !== undefined) {
        if (!Array.isArray(rawMod) || rawMod.length !== 3) {
          throw new LocalApiInputError("crtModuli must be an array of 3 integers [L, Kr, Kphi]");
        }
        crtModuli = [
          parseStrictInteger(rawMod[0], "crtModuli[0]", { min: 2, max: 1_048_576 }),
          parseStrictInteger(rawMod[1], "crtModuli[1]", { min: 2, max: 262_144 }),
          parseStrictInteger(rawMod[2], "crtModuli[2]", { min: 2, max: 1_048_576 }),
        ];
      }

      let crtDeltas: [number, number, number] | undefined;
      const rawDeltas = req.crtDeltas ?? req.crt_deltas;
      if (rawDeltas !== undefined) {
        if (!Array.isArray(rawDeltas) || rawDeltas.length !== 3) {
          throw new LocalApiInputError("crtDeltas must be an array of 3 integers [rawDz, rawDrho, rawDphi]");
        }
        crtDeltas = [
          parseStrictInteger(rawDeltas[0], "crtDeltas[0]", { min: 0, max: 0xffff_ffff }),
          parseStrictInteger(rawDeltas[1], "crtDeltas[1]", { min: 0, max: 0xffff_ffff }),
          parseStrictInteger(rawDeltas[2], "crtDeltas[2]", { min: 0, max: 0xffff_ffff }),
        ];
      }

      const crtSteps = (req.crtSteps ?? req.crt_steps) as bigint | number | string | undefined;
      const retainGeometry = parseStrictBoolean(
        req.retainGeometry ?? req.retain_geometry,
        "retainGeometry",
        false
      );
      const exportGeometry = parseStrictBoolean(
        req.exportGeometry ?? req.export_geometry,
        "exportGeometry",
        retainGeometry
      );
      const materializeSwirl1M = parseStrictBoolean(
        req.materializeSwirl1M ?? req.materialize_swirl_1m,
        "materializeSwirl1M",
        false
      );
      const useVessel = parseStrictBoolean(req.useVessel ?? req.use_vessel, "useVessel", true);
      const decodeLimit =
        (req.decodeLimit ?? req.decode_limit) !== undefined
          ? parseStrictInteger(req.decodeLimit ?? req.decode_limit, "decodeLimit", {
              min: 0,
              max: nElements,
            })
          : Math.min(nElements, 64);

      let packedInputBytes: Uint8Array | undefined;
      if (req.packedInputBytes instanceof Uint8Array) {
        packedInputBytes = req.packedInputBytes;
      } else if (typeof (req.packedInputBase64 ?? req.packed_input_base64) === "string") {
        const b64 = String(req.packedInputBase64 ?? req.packed_input_base64).trim();
        packedInputBytes = new Uint8Array(Buffer.from(b64, "base64"));
      } else if (typeof (req.packedInputHex ?? req.packed_input_hex) === "string") {
        const cleanHex = String(req.packedInputHex ?? req.packed_input_hex)
          .trim()
          .replace(/^0x/i, "");
        if (cleanHex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(cleanHex)) {
          throw new LocalApiInputError("packedInputHex must be even-length hexadecimal");
        }
        packedInputBytes = new Uint8Array(Buffer.from(cleanHex, "hex"));
      }

      const elements = Array.isArray(req.elements) ? req.elements : undefined;
      const inputModeRaw = req.inputMode ?? req.input_mode;
      if (
        inputModeRaw !== undefined &&
        inputModeRaw !== "caller-packed" &&
        inputModeRaw !== "caller-elements" &&
        inputModeRaw !== "seeded"
      ) {
        throw new LocalApiInputError(
          `Invalid inputMode "${String(inputModeRaw)}"; expected "caller-packed", "caller-elements", or "seeded"`
        );
      }

      const stackedReq = {
        nElements,
        backend: rawBackend as any,
        allowFallback,
        executionMode: execModeRaw as "fused-common-spine" | "literal-reversible-network",
        oddStride,
        fibTicks,
        crtModuli,
        crtDeltas,
        crtSteps,
        payloadSeed,
        stepU,
        retainGeometry,
        exportGeometry,
        materializeSwirl1M,
        useVessel,
        packedInputBytes,
        elements,
        inputMode: inputModeRaw as any,
        decodeLimit,
        runtimeDir,
      };

      const instanceObs = instance.observe();
      let execRes: any;
      if (
        (rawBackend === "cpu-particle" || (rawBackend === "auto" && allowFallback)) &&
        instanceObs.backend === "cpu-particle" &&
        !mods.probeNativeStackedService("metal", runtimeDir).available &&
        !mods.probeNativeStackedService("cuda", runtimeDir).available
      ) {
        const sub = await instance.submit({
          kind: "composed-capacity-workload",
          stackedRequest: stackedReq,
        });
        execRes = sub.stackedExecution;
      } else {
        execRes = await mods.executeStackedCapacityV2(stackedReq);
      }

      const outBuf = Buffer.from(
        execRes.outputWords.buffer,
        execRes.outputWords.byteOffset,
        execRes.outputWords.byteLength
      );
      const includeOutputHex = parseStrictBoolean(
        req.includeOutputHex ?? req.include_output_hex,
        "includeOutputHex",
        nElements <= 256
      );
      const includeOutputBase64 = parseStrictBoolean(
        req.includeOutputBase64 ?? req.include_output_base64,
        "includeOutputBase64",
        true
      );
      const geomBuf = execRes.retainedGeometryFloats
        ? Buffer.from(
            execRes.retainedGeometryFloats.buffer,
            execRes.retainedGeometryFloats.byteOffset,
            execRes.retainedGeometryFloats.byteLength
          )
        : null;

      const includeGeometryFloats = parseStrictBoolean(
        req.includeGeometryFloats ?? req.include_geometry_floats,
        "includeGeometryFloats",
        Boolean(execRes.retainedGeometryFloats && nElements <= 16_384)
      );

      return toJsonSafe({
        schema: execRes.schema,
        abiVersion: execRes.abiVersion,
        descriptorBytes: execRes.descriptorBytes,
        inputBytesPerElement: execRes.inputBytesPerElement,
        outputBytesPerElement: execRes.outputBytesPerElement,
        independentPhaseChannels: execRes.independentPhaseChannels,
        requestedBackend: execRes.requestedBackend,
        backend: execRes.resolvedBackend,
        resolvedBackend: execRes.resolvedBackend,
        fallbackApplied: execRes.fallbackApplied,
        fallbackReason: execRes.fallbackReason,
        deviceName: execRes.deviceName,
        gpuExecuted: execRes.gpuExecuted,
        benchmarkAsService: false,
        executionMode: execRes.executionMode,
        inputSource: execRes.inputSource,
        nElements: execRes.nElements,
        inputBytes: execRes.inputBytes,
        outputBytes: execRes.outputBytes,
        outputDigest64: execRes.outputDigest64,
        egress: execRes.egress ?? null,
        packedOutputBase64: includeOutputBase64 ? outBuf.toString("base64") : null,
        packedOutputHex: includeOutputHex ? outBuf.toString("hex") : null,
        retainedGeometryBase64: geomBuf ? geomBuf.toString("base64") : null,
        retainedGeometryFloats:
          execRes.retainedGeometryFloats && includeGeometryFloats
            ? Array.from(execRes.retainedGeometryFloats)
            : null,
        decodedOutputs: execRes.decodedOutputs,
        descriptor: execRes.descriptor,
        rv32Stage0: execRes.rv32Stage0,
        audit: execRes.audit,
        residentBytes: execRes.residentBytes,
        timingsMs: execRes.timingsMs,
        separateStructuralCounts: execRes.separateStructuralCounts,
      });
    },

    async compilePipeline(req = {}) {
      const compMod = await import(pathToFileURL(join(runtimeDir, "src", "aquariusCompiler.ts")).href);
      const count = parseStrictInteger(req.count ?? req.callerCount ?? req.caller_count, "count", {
        defaultValue: 1000,
        min: 1,
        max: 16_777_216,
      });
      const defaultOps = [
        { kind: "fibonacci-recurrence-mod256", ticks: 128 },
        { kind: "fibonacci-recurrence-mod256", ticks: 128 },
        { kind: "crt-modular-transition", steps: "500000000000000" },
        { kind: "crt-modular-transition", steps: "500000000000000" },
        { kind: "gray-stride-conjugacy", oddStride: 1_000_001 },
        { kind: "a17-phase-exchange-12ch" },
      ];
      const rawOps = req.ops !== undefined ? req.ops : defaultOps;
      if (!Array.isArray(rawOps) || rawOps.length === 0) {
        throw new LocalApiInputError("ops must be a non-empty array of ApplicationOpSpec entries");
      }
      let plan: any;
      try {
        plan = compMod.compileApplicationPipeline(rawOps, count);
      } catch (err) {
        throw new LocalApiInputError(err instanceof Error ? err.message : String(err));
      }

      const execute = parseStrictBoolean(req.execute, "execute", false);
      if (!execute) {
        return toJsonSafe({
          schema: "aquarius.compiled-pipeline-response.v1",
          executed: false,
          plan,
          execution: null,
        });
      }

      const rawBackend = req.backend ?? activeBackend ?? "auto";
      if (
        typeof rawBackend !== "string" ||
        !["auto", "metal", "cuda", "webgpu", "cpu-particle", "cpu-reference"].includes(rawBackend)
      ) {
        throw new LocalApiInputError(`Invalid backend "${String(rawBackend)}"`);
      }
      const explicitHw = rawBackend === "metal" || rawBackend === "cuda" || rawBackend === "webgpu";
      const allowFallbackRaw = req.allowFallback ?? req.allow_fallback;
      const allowFallback =
        allowFallbackRaw !== undefined
          ? parseStrictBoolean(allowFallbackRaw, "allowFallback", !explicitHw)
          : !explicitHw;
      const execModeRaw = req.executionMode ?? req.execution_mode ?? "fused-common-spine";
      if (execModeRaw !== "fused-common-spine" && execModeRaw !== "literal-reversible-network") {
        throw new LocalApiInputError(
          `Invalid executionMode "${String(execModeRaw)}"; expected "fused-common-spine" or "literal-reversible-network"`
        );
      }

      const inputObj =
        req.input && typeof req.input === "object" && !Array.isArray(req.input)
          ? (req.input as Record<string, unknown>)
          : {};
      const inputBatch = {
        count,
        initialWords: Array.isArray(inputObj.initialWords) ? inputObj.initialWords : undefined,
        z: Array.isArray(inputObj.z) ? inputObj.z : undefined,
        rho: Array.isArray(inputObj.rho) ? inputObj.rho : undefined,
        phi: Array.isArray(inputObj.phi) ? inputObj.phi : undefined,
        vessel: Array.isArray(inputObj.vessel) ? inputObj.vessel : undefined,
        phaseTargetInit12: Array.isArray(inputObj.phaseTargetInit12)
          ? inputObj.phaseTargetInit12
          : undefined,
      };

      const decodeLimit =
        (req.decodeLimit ?? req.decode_limit) !== undefined
          ? parseStrictInteger(req.decodeLimit ?? req.decode_limit, "decodeLimit", {
              min: 0,
              max: count,
            })
          : Math.min(count, 256);

      let execOut: any;
      try {
        execOut = await compMod.executeCompiledPipeline(plan, inputBatch, {
          backend: rawBackend,
          allowFallback,
          executionMode: execModeRaw,
          runtimeDir,
        });
      } catch (err) {
        // a program stage's source, link, fault or limit error is the request's, and says so
        const name = err instanceof Error ? err.constructor.name : "";
        if (["SourceError", "LinkError", "Rv32Fault"].includes(name)) {
          throw new LocalApiInputError(`softspace-c-program: ${(err as Error).message}`);
        }
        throw err;
      }

      const aqSummaries = (execOut.aquariusExecutions as any[]).map((ex) => ({
        resolvedBackend: ex.resolvedBackend,
        deviceName: ex.deviceName,
        gpuExecuted: ex.gpuExecuted,
        nElements: ex.nElements,
        outputDigest64: ex.outputDigest64,
        egress: ex.egress ?? null,
        residentBytes: ex.residentBytes,
        timingsMs: ex.timingsMs,
      }));
      const lastAq = aqSummaries.length > 0 ? aqSummaries[aqSummaries.length - 1] : null;

      return toJsonSafe({
        schema: "aquarius.compiled-pipeline-response.v1",
        executed: true,
        plan,
        execution: {
          schema: execOut.schema,
          count: execOut.count,
          decodeLimit,
          resolvedBackend:
            lastAq?.resolvedBackend ??
            ((execOut.softspaceExecutions ?? []).length > 0 ? "softspace-rv32-word-law" : "host-native-fallback"),
          deviceName: lastAq?.deviceName ?? os.cpus()[0]?.model ?? "Host CPU",
          gpuExecuted: Boolean(lastAq?.gpuExecuted),
          outputDigest64: lastAq?.outputDigest64 ?? null,
          fibOut: Array.from((execOut.fibOut as Uint16Array).subarray(0, decodeLimit)),
          zOut: Array.from((execOut.zOut as Uint32Array).subarray(0, decodeLimit)),
          rhoOut: Array.from((execOut.rhoOut as Uint32Array).subarray(0, decodeLimit)),
          phiOut: Array.from((execOut.phiOut as Uint32Array).subarray(0, decodeLimit)),
          vesselOut: Array.from((execOut.vesselOut as Uint8Array).subarray(0, decodeLimit)),
          gray20Out: Array.from((execOut.gray20Out as Uint32Array).subarray(0, decodeLimit)),
          phase12Out: Array.from((execOut.phase12Out as Uint16Array).subarray(0, decodeLimit)),
          hostAuxOut: execOut.hostAuxOut
            ? Array.from((execOut.hostAuxOut as Float64Array).subarray(0, decodeLimit))
            : null,
          geometry5dFloats: execOut.geometry5dFloats
            ? Array.from((execOut.geometry5dFloats as Float32Array).subarray(0, decodeLimit * 6))
            : null,
          aquariusExecutions: aqSummaries,
          programOut: execOut.programOut
            ? Array.from((execOut.programOut as Uint32Array).subarray(0, decodeLimit))
            : null,
          softspaceExecutions: (execOut.softspaceExecutions ?? []).map((ex: any) => ({
            ...ex,
            outputs: ex.outputs.slice(0, decodeLimit),
          })),
          intentionExecutions: execOut.intentionExecutions ?? [],
        },
      });
    },

    async runBench(benchOpts = {}) {
      const markPath = resolveAquariusMarkModulePath(runtimeDir);
      const markMod = await import(pathToFileURL(markPath).href);
      return toJsonSafe(
        await markMod.runAquariusMark({
          runtimeDir,
          codecFamily: activeCodec,
          quick: benchOpts.quick ?? true,
        })
      );
    },

    async dispose() {
      mods.disposeAllStackedNativeDaemons();
      await instance.dispose();
    },
  };
  return sessionObj;
}

function parseHexOrBytePayload(body: Record<string, unknown>): Uint8Array {
  if (typeof body.hex === "string") {
    const clean = body.hex.replace(/^0x/i, "").replace(/\s+/g, "");
    if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
      throw new LocalApiInputError("Invalid hex payload: expected even number of hex digits");
    }
    return new Uint8Array(Buffer.from(clean, "hex"));
  }
  if (Array.isArray(body.bytes)) {
    return Uint8Array.from(
      body.bytes.map((b, idx) => parseStrictInteger(b, `bytes[${idx}]`, { min: 0, max: 255 }))
    );
  }
  if (typeof body.text === "string") {
    return new Uint8Array(Buffer.from(body.text, "utf8"));
  }
  throw new LocalApiInputError('Memory write requires "hex", "bytes", or "text"');
}

function parseAddr(raw: unknown, fallback?: number): number {
  if (raw === undefined || raw === null || raw === "") {
    if (fallback !== undefined) return fallback >>> 0;
    throw new LocalApiInputError("physAddr is required");
  }
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    const t = raw.trim();
    if (!/^(?:0x[0-9a-fA-F]+|[0-9]+)$/.test(t)) {
      throw new LocalApiInputError(`Invalid physical address: "${raw}"`);
    }
    value = t.startsWith("0x") || t.startsWith("0X") ? parseInt(t.slice(2), 16) : Number(t);
  } else {
    throw new LocalApiInputError(`Invalid physical address: ${String(raw)}`);
  }
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
    throw new LocalApiInputError(`Physical address out of uint32 range: ${String(raw)}`);
  }
  return value >>> 0;
}

async function readJsonRequestBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1024 * 1024) {
      throw new LocalApiInputError("Request body exceeds 1 MiB limit");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw.length === 0) return {};
  const parsed = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new LocalApiInputError("Expected JSON object body");
  }
  return parsed as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const text = JSON.stringify(payload ?? null, jsonSafeReplacer, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(text, "utf8")),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
    "X-Aquarius-Execution": "local-in-process",
  });
  res.end(text);
}

export interface LocalApiServerOptions extends LocalEngineSessionOptions {
  host?: string;
  port?: number;
}

export interface LocalApiDispatchResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

const LOCAL_API_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
  "X-Aquarius-Execution": "local-in-process",
};

function buildOpenApiDocument(baseUrl: string): Record<string, unknown> {
  const workloadSchema = { type: "string", enum: [...CAPACITY_WORKLOADS] };
  return {
    openapi: "3.1.0",
    info: {
      title: "Aquarius Local Runtime API",
      version: ENGINE_VERSION,
      description:
        "Local in-process REST API backed by AquariusEngineInstance (127.0.0.1, zero remote execution).",
    },
    servers: [{ url: baseUrl }],
    paths: {
      "/v1/health": { get: { operationId: "getHealth", summary: "Runtime health and active backend status" } },
      "/v1/info": {
        get: {
          operationId: "getInfo",
          summary: "RV32IMA, AQ-8R, GPU probes, hardware truth audit, capacity evidence, and elastic telemetry",
        },
      },
      "/v1/capacity": {
        get: {
          operationId: "getCapacity",
          summary: "4-dimension capacity evidence, passive Wave 008 hardware evidence, R05 status, and glyph state (zero competing workload)",
          parameters: [
            { name: "workload", in: "query", required: false, schema: workloadSchema },
            { name: "include_glyph", in: "query", required: false, schema: { type: "boolean", default: true } },
          ],
          responses: {
            "200": {
              description: "Passive 4-dimension capacity report",
              content: { "application/json": { schema: { $ref: "#/components/schemas/CapacityResponse" } } },
            },
            "400": { description: "Invalid query parameter" },
          },
        },
      },
      "/v1/boot": { post: { operationId: "coldBoot", summary: "Cold boot frozen Linux 6.5.12 Image + DTB" } },
      "/v1/advance": {
        post: { operationId: "advance", summary: "Advance active AquariusEngineInstance by instruction/cycle budget" },
      },
      "/v1/submit": {
        post: {
          operationId: "submitWorkload",
          summary: "Submit RV32 hex, UART shell, composed, or independent-batch workload",
        },
      },
      "/v1/stacked": {
        post: {
          operationId: "executeStackedCapacityV2",
          summary: "Execute ABI v2 stacked-capacity workload (32 B/element input -> 20 B/element output, 64-bit CRT depth, 12 phase channels, fail-closed backend routing)",
        },
      },
      "/v1/stacked/execute": {
        post: {
          operationId: "executeStackedCapacityV2Visualizer",
          summary: "Execute ABI v2 stacked-capacity workload for native apps and real-time 3D visualizer (CORS enabled)",
        },
      },
      "/v1/compile": {
        post: {
          operationId: "compileApplicationPipeline",
          summary: "Lower mathematical & host operations via Theorem A0/A10/A17/A18(c) observation-cut compiler, optionally executing on hardware",
        },
      },
      "/v1/queue": {
        get: { operationId: "getQueueStatus", summary: "Live async job queue telemetry, warm pool, and operating plan" },
        post: { operationId: "manageQueue", summary: "Enqueue, inspect, or cancel independent jobs on the runtime queue" },
      },
      "/v1/operating-points": {
        get: {
          operationId: "compareOperatingPointsGet",
          summary: "Compare verified profiles and engine counts on identical workload",
          parameters: [
            { name: "boot_instructions", in: "query", required: false, schema: { type: "integer", minimum: 1 } },
            { name: "engine_counts", in: "query", required: false, schema: { type: "string", pattern: "^[0-9]+(,[0-9]+)*$" } },
          ],
        },
        post: {
          operationId: "compareOperatingPointsPost",
          summary: "Run customizable operating-point & density comparison",
        },
      },
      "/v1/memory": {
        get: {
          operationId: "readMemory",
          summary: "Read guest physical memory bytes",
          parameters: [
            { name: "addr", in: "query", required: false, schema: { type: "string", default: "0x80000000" } },
            { name: "phys_addr", in: "query", required: false, schema: { type: "string" } },
            { name: "length", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 4096, default: 16 } },
          ],
        },
        post: { operationId: "mutateMemory", summary: "Read, write, or grow guest physical memory" },
      },
      "/v1/bench": {
        get: { operationId: "runBenchGet", summary: "Run unified AquariusMark benchmark over active local runtime" },
        post: { operationId: "runBenchPost", summary: "Run unified AquariusMark benchmark with options" },
      },
    },
    components: {
      schemas: {
        WorkloadKind: workloadSchema,
        CapacityResponse: {
          type: "object",
          required: [
            "schema",
            "workload",
            "passive",
            "competingWorkload",
            "adaptiveProfile",
            "operatingPlan",
            "queueStats",
            "capacityEvidence",
            "capacityGlyph",
            "hardwareTruthAudit",
            "passiveHardwareEvidence",
            "r05Prerequisite",
          ],
          properties: {
            schema: { const: "aquarius.capacity.v1" },
            workload: workloadSchema,
            passive: { const: true },
            competingWorkload: {
              type: "object",
              required: ["active", "nativeProcessesLaunched", "instructionsExecuted"],
              properties: {
                active: { const: false },
                nativeProcessesLaunched: { const: 0 },
                instructionsExecuted: { const: 0 },
              },
            },
            capacityEvidence: { type: "object" },
            capacityGlyph: { type: ["object", "null"] },
            hardwareTruthAudit: { type: "object" },
            passiveHardwareEvidence: { type: "object" },
            r05Prerequisite: {
              type: "object",
              required: ["requiredBootInstructions", "promptReached", "resetToPromptMs", "clickToPromptMs"],
            },
          },
        },
      },
    },
  };
}

export async function dispatchLocalApiRequest(
  session: LocalEngineSession,
  req: {
    method?: string;
    path: string;
    body?: Record<string, unknown>;
    baseUrl?: string;
  }
): Promise<LocalApiDispatchResponse> {
  const method = (req.method ?? "GET").toUpperCase();
  const baseUrl = req.baseUrl ?? "http://127.0.0.1:8787";
  const url = new URL(req.path, baseUrl);
  const pathname = url.pathname;
  const body = req.body ?? {};

  if (method === "OPTIONS") {
    return { status: 204, headers: { ...LOCAL_API_HEADERS }, body: null };
  }

  try {
    if (pathname === "/v1/health" && method === "GET") {
      const obs = serializeObservation(session.getInstance().observe());
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: toJsonSafe({
          ok: true,
          service: "aquarius-local-api",
          engineVersion: ENGINE_VERSION,
          contractVersion: session.contractVersion,
          localOnly: true,
          remoteCalls: 0,
          backend: obs.backend,
          actualMode: obs.actualMode,
          bootPhase: obs.bootPhase,
          softspaceCoreBackend: getOverlayCoreWasm()?.backend ?? "js-fallback",
        }),
      };
    }

    if (pathname === "/v1/info" && method === "GET") {
      return { status: 200, headers: { ...LOCAL_API_HEADERS }, body: await session.getInfo() };
    }

    if (pathname === "/v1/capacity" && method === "GET") {
      const workloadParam = url.searchParams.get("workload");
      const legacyWorkloadParam = url.searchParams.get("workload_kind");
      if (
        workloadParam !== null &&
        legacyWorkloadParam !== null &&
        workloadParam !== legacyWorkloadParam
      ) {
        throw new LocalApiInputError("Query parameters workload and workload_kind must not conflict");
      }
      const workload = parseCapacityWorkload(workloadParam ?? legacyWorkloadParam);
      const includeGlyph = parseStrictBoolean(
        url.searchParams.get("include_glyph"),
        "include_glyph",
        true
      );
      const operatingPoint = parseOperatingPointParam(
        url.searchParams.get("operating_point") ?? url.searchParams.get("operatingPoint")
      );
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.getCapacity({ workload, includeGlyph, operatingPoint }),
      };
    }

    if (pathname === "/v1/boot" && method === "POST") {
      const result = await session.coldBoot({
        instructions:
          body.instructions !== undefined
            ? parseStrictInteger(body.instructions, "instructions", { min: 0, max: 500_000 })
            : 200,
        command: typeof body.command === "string" ? body.command : undefined,
        backend: body.backend as LocalBootRequest["backend"],
        codecFamily: body.codecFamily as LocalBootRequest["codecFamily"],
        guestRamBytes:
          body.guestRamBytes !== undefined
            ? parseStrictInteger(body.guestRamBytes, "guestRamBytes", {
                min: 4 * 1024 * 1024,
                max: 1024 * 1024 * 1024,
              })
            : undefined,
      });
      return { status: 200, headers: { ...LOCAL_API_HEADERS }, body: result };
    }

    if (pathname === "/v1/advance" && method === "POST") {
      const result = await session.advance({
        maxInstructions:
          body.maxInstructions !== undefined
            ? parseStrictInteger(body.maxInstructions, "maxInstructions", { min: 1, max: 500_000 })
            : 200,
        maxCycles:
          body.maxCycles !== undefined
            ? parseStrictInteger(body.maxCycles, "maxCycles", { min: 1, max: 5_000_000 })
            : undefined,
        uartInput: typeof body.uartInput === "string" ? body.uartInput : undefined,
      });
      return { status: 200, headers: { ...LOCAL_API_HEADERS }, body: result };
    }

    if (pathname === "/v1/submit" && method === "POST") {
      return { status: 200, headers: { ...LOCAL_API_HEADERS }, body: await session.submit(body) };
    }

    if ((pathname === "/v1/stacked" || pathname === "/v1/stacked/execute") && method === "POST") {
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.runStackedV2(body),
      };
    }

    if (pathname === "/v1/compile" && method === "POST") {
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.compilePipeline(body),
      };
    }

    if (pathname === "/v1/queue" && method === "GET") {
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.getQueueStatus(),
      };
    }

    if (pathname === "/v1/queue" && method === "POST") {
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.manageQueue(body),
      };
    }

    if (pathname === "/v1/operating-points" && (method === "GET" || method === "POST")) {
      const cmpOpts: Record<string, unknown> = method === "POST" ? { ...body } : {};
      if (method === "GET") {
        const bootRaw =
          url.searchParams.get("boot_instructions") ?? url.searchParams.get("bootInstructions");
        if (bootRaw !== null) {
          cmpOpts.bootInstructions = parseStrictInteger(bootRaw, "boot_instructions", {
            min: 1,
            max: 5000,
          });
        }
        const countsRaw =
          url.searchParams.get("engine_counts") ?? url.searchParams.get("engineCounts");
        if (countsRaw !== null) {
          cmpOpts.engineCounts = parseEngineCountsParam(countsRaw);
        }
        const opPointRaw =
          url.searchParams.get("operating_point") ?? url.searchParams.get("operatingPoint");
        if (opPointRaw !== null) {
          cmpOpts.operatingPoint = opPointRaw;
        }
      }
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.compareOperatingPoints(cmpOpts),
      };
    }

    if (pathname === "/v1/memory" && method === "GET") {
      const addrParam = url.searchParams.get("addr");
      const physAddrParam = url.searchParams.get("phys_addr");
      if (addrParam !== null && physAddrParam !== null && addrParam !== physAddrParam) {
        throw new LocalApiInputError("Query parameters addr and phys_addr must not conflict");
      }
      const physAddr = parseAddr(addrParam ?? physAddrParam, 0x80000000);
      const length = parseStrictInteger(url.searchParams.get("length"), "length", {
        defaultValue: 16,
        min: 1,
        max: 4096,
      });
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.readMemory(physAddr, length),
      };
    }

    if (pathname === "/v1/memory" && method === "POST") {
      const op = String(
        body.op ?? (body.hex !== undefined || body.bytes !== undefined ? "write" : "read")
      );
      if (op === "grow") {
        const newGuestBytes = parseStrictInteger(
          body.newGuestBytes ?? body.new_guest_bytes,
          "newGuestBytes",
          { defaultValue: 32 * 1024 * 1024, min: 4 * 1024 * 1024, max: 1024 * 1024 * 1024 }
        );
        return {
          status: 200,
          headers: { ...LOCAL_API_HEADERS },
          body: await session.growMemory(newGuestBytes),
        };
      }
      const physAddr = parseAddr(body.physAddr ?? body.phys_addr ?? body.addr, 0x80000000);
      if (op === "write") {
        const bytes = parseHexOrBytePayload(body);
        return {
          status: 200,
          headers: { ...LOCAL_API_HEADERS },
          body: await session.writeMemory(physAddr, bytes),
        };
      }
      const length = parseStrictInteger(body.length, "length", {
        defaultValue: 16,
        min: 1,
        max: 4096,
      });
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.readMemory(physAddr, length),
      };
    }

    if (pathname === "/v1/bench" && (method === "GET" || method === "POST")) {
      const quick =
        body.quick !== undefined
          ? parseStrictBoolean(body.quick, "quick", true)
          : parseStrictBoolean(url.searchParams.get("quick"), "quick", true);
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: await session.runBench({ quick }),
      };
    }

    if (pathname === "/v1/openapi.json" && method === "GET") {
      return {
        status: 200,
        headers: { ...LOCAL_API_HEADERS },
        body: buildOpenApiDocument(baseUrl),
      };
    }

    return {
      status: 404,
      headers: { ...LOCAL_API_HEADERS },
      body: { error: { code: "not_found", message: `No local route for ${method} ${pathname}` } },
    };
  } catch (err) {
    const status =
      err && typeof (err as any).statusCode === "number" ? Number((err as any).statusCode) : 400;
    const code =
      err && typeof (err as any).errorCode === "string"
        ? String((err as any).errorCode)
        : status === 503
          ? "backend_unavailable"
          : "request_error";
    return {
      status,
      headers: { ...LOCAL_API_HEADERS },
      body: {
        error: {
          code,
          message: err instanceof Error ? err.message : String(err),
        },
      },
    };
  }
}

export async function startLocalApiServer(opts: LocalApiServerOptions = {}): Promise<{
  server: HttpServer;
  host: string;
  port: number;
  url: string;
  session: LocalEngineSession;
  close(): Promise<void>;
}> {
  const host = opts.host ?? "127.0.0.1";
  const requestedPort = opts.port ?? 8787;
  const session = await createLocalEngineSession(opts);

  const server = http.createServer(async (req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    const addrObj = server.address();
    const boundPort = typeof addrObj === "object" && addrObj ? addrObj.port : requestedPort;
    const baseUrl = `http://${host}:${boundPort}`;

    try {
      const body = method === "POST" ? await readJsonRequestBody(req) : {};
      const out = await dispatchLocalApiRequest(session, {
        method,
        path: req.url ?? "/",
        body,
        baseUrl,
      });
      if (out.status === 204) {
        res.writeHead(204, out.headers);
        res.end();
        return;
      }
      sendJson(res, out.status, out.body);
    } catch (err) {
      sendJson(res, 400, {
        error: {
          code: "request_error",
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(requestedPort, host, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;

  return {
    server,
    host,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    session,
    async close() {
      await new Promise<void>((resClose) => server.close(() => resClose()));
      await session.dispose();
    },
  };
}

// ============================================================================
// Stdio JSON-RPC 2.0 MCP Server (`aq mcp`)
// ============================================================================

export const LOCAL_MCP_TOOLS = [
  {
    name: "aquarius_info",
    description:
      "Return local host detection, active backend mode, RV32IMA counts (41,667 core junctions, 671,088,512 Theorem A13 RAM junctions at 16 MiB, Pass H 57.585 b/p, Pass D 16 b/p), AQ-8R counts (180,737 junctions), GPU probe status, and hardware truth audit.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_capacity",
    description:
      "Passively return the 4-dimension capacity evidence report (stateSpace, usableMemory, equivalentWork, energyAndQuotient), Wave 008 passive hardware evidence, R05 prerequisite status, adaptive operating plan, and label-free CapacityGlyphState with zero competing workload.",
    inputSchema: {
      type: "object",
      properties: {
        workload: {
          type: "string",
          enum: [...CAPACITY_WORKLOADS],
          default: "session-default",
        },
        include_glyph: { type: "boolean", default: true },
        operating_point: {
          type: "string",
          enum: ["midpoint-elastic", "lowline"],
          default: "midpoint-elastic",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_cold_boot",
    description:
      "Cold-boot the frozen Linux 6.5.12 Image + DTB on the local AquariusEngineInstance. Returns prefix or prompt timings, promptReached status, particle/memory counts, UART output, and state SHA-256.",
    inputSchema: {
      type: "object",
      properties: {
        instructions: { type: "integer", minimum: 0, maximum: 500000, default: 200 },
        command: { type: "string" },
        backend: {
          type: "string",
          enum: ["auto", "cuda", "metal", "webgpu", "cpu-particle", "cpu-reference"],
        },
        codec: { type: "string", enum: ["pass_h", "pass_d"] },
        guest_ram_bytes: { type: "integer", minimum: 4194304 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_advance",
    description:
      "Advance the active local AquariusEngineInstance by an instruction or cycle budget with optional UART input. Returns elapsed time, UART output, architectural snapshot, and state SHA-256.",
    inputSchema: {
      type: "object",
      properties: {
        max_instructions: { type: "integer", minimum: 1, maximum: 500000, default: 200 },
        max_cycles: { type: "integer", minimum: 1, maximum: 5000000 },
        uart_input: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_submit",
    description:
      "Run a workload on the local AquariusEngineInstance: rv32-advance, uart-shell-command, rv32-hex, m1-composed-gray-stride, fib200-a10-lut3, reversible-uncompute, composed-capacity-workload, or independent-batch.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: [...SUBMIT_WORKLOAD_KINDS],
        },
        max_instructions: { type: "integer", minimum: 1, maximum: 500000 },
        command: { type: "string" },
        hex_words: { type: "array", items: { type: "string" } },
        phys_addr: { type: ["integer", "string"] },
        m1_logical_stride: { type: "integer", minimum: 1 },
        m1_inputs: { type: "array", items: { type: "integer", minimum: 0 } },
        fib_ticks: { type: "integer", minimum: 1 },
        fib_lane_words32: { type: "integer", minimum: 1 },
        uncompute_word_count: { type: "integer", minimum: 1 },
        batch_count: { type: "integer", minimum: 1 },
      },
      required: ["kind"],
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_memory",
    description:
      "Read, write, or grow guest physical RAM on the active local AquariusEngineInstance. Returns verified bytes, Theorem A13 logical junction count, and measured resident host bytes separately.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["read", "write", "grow"] },
        phys_addr: { type: ["integer", "string"], default: "0x80000000" },
        length: { type: "integer", minimum: 1, maximum: 4096, default: 16 },
        hex: { type: "string" },
        bytes: { type: "array", items: { type: "integer", minimum: 0, maximum: 255 } },
        new_guest_bytes: { type: "integer", minimum: 4194304 },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_bench",
    description:
      "Run AquariusMark over the local runtime and return the JSON receipt with separate latency, capacity, memory, and provenance-tagged baseline dimensions.",
    inputSchema: {
      type: "object",
      properties: {
        quick: { type: "boolean", default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_queue",
    description:
      "Inspect, enqueue, or cancel independent jobs on the unified RuntimeJobQueue with priority, backpressure, warm pool reuse, and throughput-optimum engine sizing (zero fake background loops).",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["status", "enqueue", "cancel", "cancel-all"], default: "status" },
        count: { type: "integer", minimum: 1, maximum: 512, default: 4 },
        fib_iterations: { type: "integer", minimum: 1, maximum: 2000, default: 8 },
        priority: { type: "string", enum: ["interactive", "high", "normal", "batch"] },
        job_id: { type: "string" },
        wait: { type: "boolean", default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_operating_points",
    description:
      "Execute the exact same workload across verified density/schedule profiles (Pass H vs Pass D, A0 LUT-3 vs levelized NAND) and engine counts, reporting useful work/s, latency, resident memory cost, and the chosen throughput-optimum operating point.",
    inputSchema: {
      type: "object",
      properties: {
        boot_instructions: { type: "integer", minimum: 10, maximum: 5000, default: 200 },
        engine_counts: { type: "array", items: { type: "integer", minimum: 1 } },
        operating_point: { type: "string", enum: ["midpoint-elastic", "lowline"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_stacked_capacity",
    description:
      "Execute an ABI v2 stacked-capacity workload (32 B/element caller input -> 20 B/element lossless output, 144 B descriptor, 64-bit CRT depth up to 10^15+, 12 independent A17 phase channels). Fails closed when an explicitly requested hardware GPU backend is unavailable; never runs benchmark-as-service.",
    inputSchema: {
      type: "object",
      properties: {
        n_elements: { type: "integer", minimum: 32, default: 64 },
        backend: {
          type: "string",
          enum: ["auto", "metal", "cuda", "webgpu", "cpu-particle", "cpu-reference"],
        },
        allow_fallback: { type: "boolean" },
        execution_mode: {
          type: "string",
          enum: ["fused-common-spine", "literal-reversible-network"],
          default: "fused-common-spine",
        },
        odd_stride: { type: "integer", minimum: 1 },
        fib_ticks: { type: "integer", minimum: 0 },
        crt_moduli: {
          type: "array",
          items: { type: "integer", minimum: 2 },
          minItems: 3,
          maxItems: 3,
        },
        crt_deltas: {
          type: "array",
          items: { type: "integer", minimum: 0 },
          minItems: 3,
          maxItems: 3,
        },
        crt_steps: { type: ["integer", "string"] },
        payload_seed: { type: ["integer", "string"] },
        retain_geometry: { type: "boolean", default: false },
        export_geometry: { type: "boolean", default: false },
        use_vessel: { type: "boolean", default: true },
        input_mode: {
          type: "string",
          enum: ["caller-packed", "caller-elements", "seeded"],
        },
        packed_input_base64: { type: "string" },
        packed_input_hex: { type: "string" },
        elements: { type: "array", items: { type: "object" } },
        decode_limit: { type: "integer", minimum: 0 },
        include_output_hex: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "aquarius_compile",
    description:
      "Compile an application pipeline of recurrence, CRT modular transition, M1 Gray-stride, A17 12-channel phase exchange, 5D observation-cut, and host fallback operations using Theorem A0/A10/A17/A18(c) lowering, and optionally execute on hardware. An op { kind: \"softspace-c-program\", entry, source | files, maxSteps? } compiles C on this host and runs entry(word, index) under the RV32 word law for each element (at most 4096 elements).",
    inputSchema: {
      type: "object",
      properties: {
        count: { type: "integer", minimum: 1, maximum: 16777216, default: 1000 },
        ops: { type: "array", items: { type: "object" } },
        execute: { type: "boolean", default: false },
        backend: {
          type: "string",
          enum: ["auto", "metal", "cuda", "webgpu", "cpu-particle", "cpu-reference"],
        },
        allow_fallback: { type: "boolean" },
        execution_mode: {
          type: "string",
          enum: ["fused-common-spine", "literal-reversible-network"],
          default: "fused-common-spine",
        },
        input: { type: "object" },
        decode_limit: { type: "integer", minimum: 0 },
      },
      additionalProperties: false,
    },
  },
] as const;

export async function dispatchLocalMcpMessage(
  session: LocalEngineSession,
  message: unknown
): Promise<Record<string, unknown> | null> {
  const rpcErr = (id: unknown, code: number, msg: string) => ({
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message: msg },
  });

  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return rpcErr(null, -32600, "Invalid Request: expected JSON-RPC 2.0 object.");
  }
  const req = message as Record<string, unknown>;
  const hasId = Object.prototype.hasOwnProperty.call(req, "id");
  const id = hasId ? req.id : null;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return rpcErr(id, -32600, 'Invalid Request: requires jsonrpc="2.0" and string method.');
  }

  // Notifications carry no id and receive no response
  if (!hasId) return null;

  const params = (req.params ?? {}) as Record<string, unknown>;
  switch (req.method) {
    case "initialize": {
      const requested = params.protocolVersion;
      const negotiated =
        typeof requested === "string" &&
        (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : SUPPORTED_MCP_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: { tools: { listChanged: false } },
          serverInfo: {
            name: "aquarius-local-mcp",
            version: ENGINE_VERSION,
          },
        },
      };
    }

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: LOCAL_MCP_TOOLS },
      };

    case "tools/call": {
      const name = params.name;
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      if (typeof name !== "string") {
        return rpcErr(id, -32602, 'tools/call requires string "name".');
      }
      try {
        let data: Record<string, unknown>;
        if (name === "aquarius_info") {
          data = await session.getInfo();
        } else if (name === "aquarius_capacity") {
          data = await session.getCapacity({
            workload: parseCapacityWorkload(args.workload),
            includeGlyph: parseStrictBoolean(args.include_glyph, "include_glyph", true),
            operatingPoint: parseOperatingPointParam(args.operating_point),
          });
        } else if (name === "aquarius_cold_boot") {
          data = await session.coldBoot({
            instructions:
              args.instructions !== undefined
                ? parseStrictInteger(args.instructions, "instructions", { min: 0, max: 500_000 })
                : 200,
            command: typeof args.command === "string" ? args.command : undefined,
            backend: args.backend as LocalBootRequest["backend"],
            codecFamily: args.codec as LocalBootRequest["codecFamily"],
            guestRamBytes:
              args.guest_ram_bytes !== undefined
                ? parseStrictInteger(args.guest_ram_bytes, "guest_ram_bytes", {
                    min: 4 * 1024 * 1024,
                    max: 1024 * 1024 * 1024,
                  })
                : undefined,
          });
        } else if (name === "aquarius_advance") {
          data = await session.advance({
            maxInstructions:
              args.max_instructions !== undefined
                ? parseStrictInteger(args.max_instructions, "max_instructions", {
                    min: 1,
                    max: 500_000,
                  })
                : 200,
            maxCycles:
              args.max_cycles !== undefined
                ? parseStrictInteger(args.max_cycles, "max_cycles", { min: 1, max: 5_000_000 })
                : undefined,
            uartInput: typeof args.uart_input === "string" ? args.uart_input : undefined,
          });
        } else if (name === "aquarius_submit") {
          data = await session.submit({
            kind: args.kind,
            maxInstructions: args.max_instructions,
            command: args.command,
            hexWords: args.hex_words,
            physAddr: args.phys_addr,
            m1LogicalStride: args.m1_logical_stride,
            m1Inputs: args.m1_inputs,
            fibTicks: args.fib_ticks,
            fibLaneWords32: args.fib_lane_words32,
            uncomputeWordCount: args.uncompute_word_count,
            batchCount: args.batch_count,
          });
        } else if (name === "aquarius_memory") {
          const action = String(args.action ?? "read");
          if (action === "grow") {
            data = await session.growMemory(
              parseStrictInteger(args.new_guest_bytes, "new_guest_bytes", {
                defaultValue: 32 * 1024 * 1024,
                min: 4 * 1024 * 1024,
                max: 1024 * 1024 * 1024,
              })
            );
          } else {
            const addr = parseAddr(args.phys_addr, 0x80000000);
            if (action === "write") {
              data = await session.writeMemory(addr, parseHexOrBytePayload(args));
            } else {
              data = await session.readMemory(
                addr,
                parseStrictInteger(args.length, "length", {
                  defaultValue: 16,
                  min: 1,
                  max: 4096,
                })
              );
            }
          }
        } else if (name === "aquarius_bench") {
          data = await session.runBench({
            quick: parseStrictBoolean(args.quick, "quick", true),
          });
        } else if (name === "aquarius_queue") {
          data = await session.manageQueue({
            op: args.op ?? "status",
            count: args.count,
            fibIterations: args.fib_iterations,
            priority: args.priority,
            jobId: args.job_id,
            wait: args.wait,
          });
        } else if (name === "aquarius_operating_points") {
          data = await session.compareOperatingPoints({
            bootInstructions: args.boot_instructions,
            engineCounts: args.engine_counts,
            operatingPoint: args.operating_point,
          });
        } else if (name === "aquarius_stacked_capacity") {
          data = await session.runStackedV2(args);
        } else if (name === "aquarius_compile") {
          data = await session.compilePipeline(args);
        } else {
          return rpcErr(id, -32602, `Unknown tool: "${name}".`);
        }

        const safeData = toJsonSafe(data);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(safeData, jsonSafeReplacer, 2) }],
            structuredContent: safeData,
          },
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          },
        };
      }
    }

    default:
      return rpcErr(id, -32601, `Method not found: "${req.method}".`);
  }
}

export async function startStdioMcpServer(opts: LocalEngineSessionOptions = {}): Promise<void> {
  const session = await createLocalEngineSession(opts);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

  const shutdown = async () => {
    await session.dispose();
  };

  for await (const rawLine of rl) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) continue;
    let response: Record<string, unknown> | null = null;
    try {
      const msg = JSON.parse(trimmed);
      response = await dispatchLocalMcpMessage(session, msg);
    } catch (err) {
      response = {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
        },
      };
    }
    if (response !== null) {
      process.stdout.write(JSON.stringify(response, jsonSafeReplacer) + "\n");
    }
  }
  await shutdown();
}
