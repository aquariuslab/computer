#!/usr/bin/env node
/**
 * Aquarius Unified Native CLI (`aq` / `aquarius`)
 *
 * Exposes the unified local Aquarius runtime (`aq boot`, `aq info`, `aq capacity`,
 * `aq run`, `aq bench`, `aq serve`, `aq mcp`) alongside existing AQ-8R commands
 * (`monitor`, `fib`, `assemble`, `reversible`).
 *
 * Execution runs locally in-process on the host hardware. No remote execution.
 */
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  CAPACITY_WORKLOADS,
  ENGINE_VERSION,
  createLocalEngineSession,
  importEngineSubmodule,
  jsonSafeReplacer,
  parseCapacityWorkload,
  resolveAquariusMarkModulePath,
  resolveRuntimeDir,
  startLocalApiServer,
  startStdioMcpServer,
  type CapacityWorkload,
  type LocalBootRequest,
  type LocalEngineSessionOptions,
} from "./localServer.ts";

const DEFAULT_CYCLE_LIMIT = 100_000;
const MONITOR_BOOT_LIMIT = 20_000;
const MONITOR_CMD_LIMIT = 250_000;

function printHelp(): void {
  process.stdout.write(
    [
      `aquarius ${ENGINE_VERSION} (aq) — local native softspace & softerspace particle engine`,
      "",
      "Grounded in Paper 2.2.0 (290 Lean 4.35.0 proofs, Theorems A0-A26) and IETF draft-lmtlssss-softspace-01.",
      "All commands execute locally on host hardware with Section 4 ledger-column separation.",
      "",
      "Native Pass H / softerspace commands (primary):",
      "  aq run --stacked-v2 [opts]         Execute ABI v2 native Pass H / softerspace trajectory (32B -> 20B)",
      "  aq capacity [opts]                 Show passive 4-dimension capacity evidence and R05 status",
      "  aq info [opts]                     Show host detection, backend mode, Pass H, RV32IMA + AQ-8R counts",
      "  aq run --m1-stride <odd>           Run M1 single-sweep Gray-stride transform (2^20 ring)",
      "  aq run --fib200-lut3               Run A10/A0 contracted LUT-3 Fib200 workload",
      "  aq run --reversible-uncompute      Run Bennett compute-copy-uncompute particle RAM pass",
      "  aq run --composed-capacity         Run integrated native + RAM grow + M1 + LUT-3 + uncompute pass",
      "  aq compile [opts]                  Compile & optionally execute mixed math/host pipeline (S03)",
      "  aq softspace run <file> [-- args]  Compile C/C++/Rust/LLVM IR to the native format, run it under the",
      "                                     softspace word law, then rewind it (see aq softspace --help)",
      "  aq softspace link -o NAME <obj>... Native linker: sections in Pass-H vaults, linked by one N2 patch,",
      "                                     committed through an N5 branch; image, patch and records as AQSS",
      "  aq intention <file>                State what must hold; the compiler constructs how, and a kernel",
      "                                     checks it in softspace (Ars §§60–72; see aq intention --help)",
      "  aq run --compare-operating-points  Compare profiles & engine counts on identical workload",
      "  aq bench [opts]                    Run AquariusMark over the actual local runtime",
      "  aq serve [opts]                    Start local REST API server on 127.0.0.1 (in-process engine)",
      "  aq mcp [opts]                      Start stdio JSON-RPC 2.0 MCP server (in-process engine)",
      "",
      "Legacy binary ISA equivalence commands (RV32IMA & AQ-8R):",
      "  aq boot [opts]                     Cold-boot frozen Linux 6.5.12 Image + DTB on local runtime",
      "  aq run --rv32-hex <w0,w1,...>      Execute RV32IMA hex words on the particle runtime",
      "  aq run --rv32-hex <w...> --law word  Run RV32IM words under the softspace word law, then rewind them",
      "  aq run --batch-rv32 <count>        Dispatch N independent RV32 particle jobs via RuntimeJobQueue",
      "  aq run --uart-cmd <cmd>            Send a UART command to the local RV32 runtime",
      "  aq monitor [--verify]              Open the interactive 180,737-junction AQ-8R monitor",
      "  aq fib [N] [--machines M]          Run fib N on the elastic AQ-8R array (default N=10)",
      "  aq run <file.asm> [opts]           Assemble and run an AQ-8R assembly program",
      "  aq run --batch IN1 IN2 ...         Run a batch on the elastic AQ-8R array",
      "  aq assemble <file.asm>             Assemble AQ-8R source to 16-bit hex words",
      "  aq reversible [opts]               Run compute, copy, and uncompute on the cswap network",
      "  aq --help | --version              Show usage or version",
      "",
      "Common runtime options (boot, info, capacity, run, serve, mcp):",
      "  --backend <name>   auto | cuda | metal | webgpu | cpu-particle | cpu-reference (default: auto)",
      "  --codec <name>     pass_h (57.585 b/p) | pass_d (16 b/p) (default: pass_h)",
      "  --operating-point  midpoint-elastic (default ~half ceiling warm + elastic) | lowline (0 warm)",
      "  --workload <kind>  Workload profile hint for adaptive capacity & operating plan",
      "  --runtime-dir <p>  Override runtime directory path",
      "  --json             Emit structured JSON output",
      "",
      "Options for capacity:",
      `  --workload <kind>  ${CAPACITY_WORKLOADS.join(" | ")}`,
      "  --no-glyph         Omit projected CapacityGlyphState payload",
      "",
      "Options for boot:",
      "  --instructions <n> Instruction budget from cold reset (default: 200)",
      "  --ram-mb <n>       Initial guest RAM in MiB (default: 16)",
      "  --command <text>   Optional UART command after boot budget",
      "",
      "Options for bench:",
      "  --quick            Run quick AquariusMark profile (default)",
      "  --full             Run full AquariusMark profile",
      "  --aq8r [cycles]    Run legacy AQ-8R elastic array benchmark only",
      "  --out <file>       Write AquariusMark JSON receipt to file",
      "",
      "Options for serve:",
      "  --host <addr>      Bind address (default: 127.0.0.1)",
      "  --port <num>       Bind port (default: 8787)",
      "",
    ].join("\n")
  );
}

function parseCommonRuntimeOpts(args: string[]): {
  opts: LocalEngineSessionOptions;
  json: boolean;
  rest: string[];
} {
  const opts: LocalEngineSessionOptions = {};
  let json = false;
  const rest: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") {
      json = true;
    } else if (a === "--backend" && i + 1 < args.length) {
      const b = args[++i];
      if (!["auto", "metal", "webgpu", "cuda", "cpu-particle", "cpu-reference"].includes(b)) {
        throw new Error(`Invalid --backend value: "${b}"`);
      }
      opts.backend = b as LocalEngineSessionOptions["backend"];
    } else if (a === "--codec" && i + 1 < args.length) {
      const c = args[++i];
      if (c !== "pass_h" && c !== "pass_d") {
        throw new Error(`Invalid --codec value: "${c}"`);
      }
      opts.codecFamily = c;
    } else if (a === "--operating-point" && i + 1 < args.length) {
      const op = args[++i];
      if (op !== "midpoint-elastic" && op !== "lowline") {
        throw new Error(`Invalid --operating-point value: "${op}" (expected midpoint-elastic or lowline)`);
      }
      opts.operatingPoint = op;
    } else if (a === "--workload" && i + 1 < args.length) {
      opts.workloadKind = args[++i];
    } else if (a === "--runtime-dir" && i + 1 < args.length) {
      opts.runtimeDir = args[++i];
    } else {
      rest.push(a);
    }
  }
  return { opts, json, rest };
}

async function cmdInfo(args: string[]): Promise<void> {
  const { opts, json, rest } = parseCommonRuntimeOpts(args);
  if (rest.length > 0) {
    throw new Error(`Unknown option for info: "${rest[0]}"`);
  }
  const session = await createLocalEngineSession({ ...opts, prewarmWorkers: 0 });
  try {
    const info = await session.getInfo();
    if (json) {
      process.stdout.write(JSON.stringify(info, jsonSafeReplacer, 2) + "\n");
      return;
    }
    const host = info.host as Record<string, unknown>;
    const cap = info.capabilities as Record<string, unknown>;
    const rv = info.rv32ima as Record<string, unknown>;
    const aq = info.aq8r as Record<string, any>;
    const metal = info.metalProbe as Record<string, unknown>;
    const cuda = info.cudaProbe as Record<string, unknown>;
    process.stdout.write(
      [
        `Aquarius ${ENGINE_VERSION} (${String(info.contractVersion)}) — local execution`,
        `  host:             ${host.platform}/${host.arch} · ${host.cpus} CPUs (${host.cpuModel}) · Node ${host.nodeVersion}`,
        `  active backend:   ${cap.activeBackend} · mode=${cap.actualMode} · buffer=${cap.bufferOwnership} · codec=${cap.activeCodec}`,
        `  supported modes:  ${(cap.supportedModes as string[]).join(", ")}`,
        `  metal probe:      available=${metal.available}${metal.reason ? ` (${metal.reason})` : ""}`,
        `  cuda probe:       available=${cuda.available}${cuda.reason ? ` (${cuda.reason})` : ""}`,
        `  RV32IMA core:     ${Number(rv.coreJunctions).toLocaleString("en-US")} junctions (${rv.coreLatches} latches, ${rv.combinationalGates} comb gates)`,
        `  RV32IMA DAG:      ${rv.dagRawLevelsPerCycle} raw levels -> ${rv.dagA0ContractedLevels} A0 -> ${rv.dagFusedDispatchGroups} fused groups/cycle`,
        `  RV32IMA RAM:      ${Number(rv.ramLogicalJunctions16MiB).toLocaleString("en-US")} Theorem A13 logical junctions (16 MiB, ${rv.evalsPerWordRead} evals/word read)`,
        `  particle density: Pass H ${Number(rv.passHBitsPerParticle).toFixed(3)} b/p research / ${Number(rv.passHGpuKernelBitsPerParticle).toFixed(3)} b/p GPU RV32 (${rv.passHUsableBitsPerParticle} usable int bits, 32-bit guest word) · Pass D ${rv.passDBitsPerParticle} b/p`,
        `  AQ-8R machine:    ${Number(aq.totalJunctions).toLocaleString("en-US")} junctions · elastic ${aq.elasticProfile.lightPoint.machineCount} -> ${aq.elasticProfile.heavyPoint.machineCount} machines (headroom ${aq.elasticProfile.headroomPct}%)`,
        `  sized to demand:  ${aq.elasticProfile.lightPoint.machineCount} machines (light) -> ${aq.elasticProfile.heavyPoint.machineCount} machines (heavy), headroom ${aq.elasticProfile.headroomPct}%`,
        "",
      ].join("\n")
    );
  } finally {
    await session.dispose();
  }
}

async function cmdCapacity(args: string[]): Promise<void> {
  const { opts, json, rest } = parseCommonRuntimeOpts(args);
  let includeGlyph = true;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--no-glyph") {
      includeGlyph = false;
    } else if (a === "-h" || a === "--help") {
      process.stdout.write(
        [
          "Usage: aq capacity [--json] [--workload <kind>] [--no-glyph] [--backend <name>] [--codec <name>]",
          "",
          "Passively reports 4-dimension capacity evidence, operating plan, Wave 008 passive hardware receipt,",
          "and R05 prerequisite status. Launches zero competing workloads or native benchmarks.",
          `Workloads: ${CAPACITY_WORKLOADS.join(", ")}`,
          "",
        ].join("\n")
      );
      return;
    } else {
      throw new Error(`Unknown option for capacity: "${a}"`);
    }
  }
  const workload: CapacityWorkload | undefined = parseCapacityWorkload(opts.workloadKind);
  const session = await createLocalEngineSession({ ...opts, prewarmWorkers: 0 });
  try {
    const res = await session.getCapacity({ workload, includeGlyph });
    if (json) {
      process.stdout.write(JSON.stringify(res, jsonSafeReplacer, 2) + "\n");
      return;
    }
    const ev = res.capacityEvidence as Record<string, any>;
    const ncr = (res.nativeCapacityRealization ?? ev.nativeCapacityRealization) as Record<string, any>;
    const low = ncr?.lowline as Record<string, any>;
    const high = ncr?.highline as Record<string, any>;
    const dims = ev.dimensions as Record<string, any>;
    const hw = res.passiveHardwareEvidence as Record<string, any>;
    const cudaHw = res.passiveCudaHardwareEvidence as Record<string, any>;
    const r05 = res.r05Prerequisite as Record<string, any>;
    const plan = res.operatingPlan as Record<string, any>;
    const lines = [
      `Aquarius ${ENGINE_VERSION} Passive Native-Capacity Report (${String(res.schema)})`,
      `  workload:         ${String(res.workload)} · passive=${String(res.passive)} · competingWorkload=${String((res.competingWorkload as any).active)}`,
      `  policy plan:      codec=${String(plan?.chosenCodecFamily ?? "pass_h")} · economicKnee=${String(plan?.engineSizing?.economicKneeEngines ?? "n/a")} · throughputOptimum=${String(plan?.engineSizing?.throughputOptimumEngines ?? "n/a")} · maxEngines=${String(plan?.engineSizing?.maxAllowedEngines ?? "n/a")} (idleLoops=0)`,
      `  LOWLINE (fixed workload -> min physical resources vs same-device native):`,
      `    footprint:      host=${Number(low.physicalFootprint.residentHostBytes).toLocaleString("en-US")} B · gpuActive=${Number(low.physicalFootprint.activeResidentGpuBytes).toLocaleString("en-US")} B · gpuPool=${Number(low.physicalFootprint.allocatedGpuPoolBytes).toLocaleString("en-US")} B · totalResident=${Number(low.physicalFootprint.totalPhysicalResidentBytes).toLocaleString("en-US")} B · util=${String(low.physicalFootprint.activeDeviceMemoryUtilizationFraction)}`,
      `    word bytes:     ${low.guestWordPhysicalByteAccounting.aquariusPhysicalBytesPerDirtyWord32} B/word (${low.guestWordPhysicalByteAccounting.codecFamily}) vs ${low.guestWordPhysicalByteAccounting.packedNativeU32BytesPerWord32} B/word packed uint32 (${low.guestWordPhysicalByteAccounting.physicalBytesRatioVsPackedNativeU32}x)`,
      `    native lowline: status=${low.sameDeviceNativeLowlineComparison.comparatorStatus} · verifiedSpeedRatio=${String(low.sameDeviceNativeLowlineComparison.verifiedHardwareSpeedRatio)} · verifiedMemSavings=${String(low.sameDeviceNativeLowlineComparison.verifiedHardwareMemorySavingsRatio)}`,
      `  HIGHLINE (fixed device/budget -> saturated useful capacity vs strong native):`,
      `    compiled logic: EPFL LUT-6 ${high.compiledLogicVsNative.epflLut6StructuralContraction.sixteen.gateReductionRatio}x (sixteen) / ${high.compiledLogicVsNative.epflLut6StructuralContraction.twenty.gateReductionRatio}x (twenty) · T4 Fib200 LUT-3 ${high.compiledLogicVsNative.fib200Lut3VsNativeBitwiseGpu.singleT4.speedRatioVsNativeBitwise}x-${high.compiledLogicVsNative.fib200Lut3VsNativeBitwiseGpu.dualT4.speedRatioVsNativeBitwise}x native bitwise speed (${high.compiledLogicVsNative.fib200Lut3VsNativeBitwiseGpu.dualT4.energyRatioVsNativeBitwise}x net ticks/J)`,
      `    state density:  Pass G 52.00 b/p ${high.multiChannelStateDensityVsNative.passG52bpEfficiencyPeak.ratioVsMatchedNativeUint8Dram2xT4}x uint8 DRAM / ${high.multiChannelStateDensityVsNative.passG52bpEfficiencyPeak.ratioVsPackedNativeUint32Dram1xT4}x packed uint32 DRAM · Pass H 57.585 b/p ${high.multiChannelStateDensityVsNative.passH57_585bpAlphabetCeiling.ratioVsMatchedNativeUint8Dram2xT4}x uint8 DRAM / ${high.multiChannelStateDensityVsNative.passH57_585bpAlphabetCeiling.ratioVsPackedNativeUint32Dram1xT4}x packed uint32 DRAM`,
      `    composed M1:    logicalDepth=${Number(high.eligibleComposedEndpointVsNative.logicalTransitionDepthPerSweep).toLocaleString("en-US")} steps/sweep (notHardwareSpeedup=true) · vsMatchedNativeEndpoint=${String(high.eligibleComposedEndpointVsNative.vsMatchedAlgebraicNativeEndpointRatio)} (${high.eligibleComposedEndpointVsNative.gpuNativeEndpointComparatorStatus})`,
      `    sapphire sim:   ${high.physicalSapphireCoreSimulation.simulatedCswapPerJoule.toExponential(3)} CSWAP/J (${high.physicalSapphireCoreSimulation.simulatedVsSiliconGpuEnergyRatio.toExponential(2)}x T4 NAND, status=${high.physicalSapphireCoreSimulation.status})`,
      `  stateSpace:       research=${Number(dims.stateSpace.researchAlphabetBitsPerParticle).toFixed(3)} b/p · active=${Number(dims.stateSpace.activeProfileBitsPerParticle).toFixed(3)} b/p · guestWord=${dims.stateSpace.guestWordPayloadBits} bits (unusedStateBitsNeverAdvertisedAsGuestRam=${dims.stateSpace.unusedStateBitsNeverAdvertisedAsGuestRam})`,
      `  usableMemory:     resident=${Number(dims.usableMemory.totalPhysicalResidentBytes).toLocaleString("en-US")} B · requestedGuest=${Number(dims.usableMemory.requestedGuestBytes).toLocaleString("en-US")} B · committedGuest=${Number(dims.usableMemory.committedGuestBytes).toLocaleString("en-US")} B · A13=${String(dims.usableMemory.logicalA13RamJunctions)} logical junctions`,
      `  equivalentWork:   backend=${dims.equivalentWork.rv32Sequential.backend} · matchedWorkRatio=${String(dims.equivalentWork.rv32Sequential.matchedWorkRatio)} · parallelNative=${String(ev.passiveReferenceContract.parallelNativeWorkloadLaunched)}`,
      `  energy:           hostPowerCountersAvailable=${String(dims.energyAndQuotient.hostPowerCountersAvailable)} · measuredHostBoardWatts=${String(dims.energyAndQuotient.measuredHostBoardWatts)}`,
    ];
    if (hw?.available) {
      lines.push(
        `  internal M1 A0:   ${hw.a0.observedSpeedupVsBaseline503}x vs 503-stage baseline @ ${hw.a0.instructionCount} insns (${hw.a0.singleEngineGpuInsnsPerSec} insns/s) · ${hw.elasticOptimum.machines}-machine optimum ${hw.elasticOptimum.aggregateGpuInsnsPerSec} insns/s (${hw.elasticOptimum.efficiencyPercent}% eff) [internal contraction, not native denominator]`
      );
    }
    if (cudaHw?.available) {
      lines.push(
        `  internal T4 A0:   ${cudaHw.a0.internalContractionSpeedupVs503}x vs 503-stage baseline @ ${cudaHw.a0.instructionCount} insns (${cudaHw.a0.singleEngineGpuInsnsPerSec} insns/s · gpuActive=${Number(cudaHw.a0.activeGpuResidentBytes).toLocaleString("en-US")} B · gpuPool=${Number(cudaHw.a0.allocatedGpuPoolBytes).toLocaleString("en-US")} B) [internal contraction, not native denominator]`
      );
    }
    lines.push(
      `  prerequisite R05: status=${String(r05.status)} · checkpoints=${String(r05.verifiedCheckpointsReached ?? 0)}/7 · durableInsns=${String(r05.durableCheckpointInstructions ?? "n/a")} · promptReached=${String(r05.promptReached)} (required=${Number(r05.requiredBootInstructions).toLocaleString("en-US")} insns)`,
      ""
    );
    process.stdout.write(lines.join("\n"));
  } finally {
    await session.dispose();
  }
}

async function cmdBoot(args: string[]): Promise<void> {
  const { opts, json, rest } = parseCommonRuntimeOpts(args);
  let instructions = 200;
  let command: string | undefined;
  let ramMb: number | undefined;

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if ((a === "--instructions" || a === "-n") && i + 1 < rest.length) {
      instructions = Number(rest[++i]);
      if (!Number.isInteger(instructions) || instructions < 0) {
        throw new Error(`Invalid --instructions value: "${rest[i]}"`);
      }
    } else if (a === "--command" && i + 1 < rest.length) {
      command = rest[++i];
    } else if (a === "--ram-mb" && i + 1 < rest.length) {
      ramMb = Number(rest[++i]);
      if (!Number.isFinite(ramMb) || ramMb < 4) {
        throw new Error(`Invalid --ram-mb value: "${rest[i]}"`);
      }
    } else {
      throw new Error(`Unknown option for boot: "${a}"`);
    }
  }

  const req: LocalBootRequest = {
    instructions,
    command,
    backend: opts.backend,
    codecFamily: opts.codecFamily,
    guestRamBytes: ramMb !== undefined ? Math.round(ramMb) * 1024 * 1024 : undefined,
  };

  const session = await createLocalEngineSession({
    ...opts,
    guestRamBytes: req.guestRamBytes,
  });
  try {
    const res = await session.coldBoot(req);
    if (json) {
      process.stdout.write(JSON.stringify(res, jsonSafeReplacer, 2) + "\n");
      return;
    }
    const t = res.timingsMs as Record<string, number | null>;
    const mem = res.memory as Record<string, unknown>;
    process.stdout.write(
      [
        `Aquarius cold boot (${res.instructions} instructions, ${res.cycles} cycles)`,
        `  scope:          ${String(res.measurementScope)}`,
        `  promptReached:  ${String(res.promptReached)}`,
        `  sha0:           ${String(res.sha0)} (match=${String(res.canonical0ShaMatch)})`,
        `  stateSha256:    ${String(res.stateSha256)}${res.canonical200ShaMatch !== null ? ` (canonical200=${String(res.canonical200ShaMatch)})` : ""}`,
        `  timings (ms):   fetch=${t.fetchMs} compile=${t.compileMs} alloc=${t.allocateMs} load=${t.loadMs} reset=${t.resetMs}`,
        `  prefix timers:  resetToPrefix=${t.resetToPrefixMs}ms clickToPrefix=${t.clickToPrefixMs}ms (resetToPrompt=${String(t.resetToPromptMs)} clickToPrompt=${String(t.clickToPromptMs)})`,
        `  guest memory:   requested=${Number(mem.requestedGuestBytes).toLocaleString("en-US")} B · committed=${Number(mem.committedGuestBytes).toLocaleString("en-US")} B · resident=${Number(mem.measuredResidentHostBytes).toLocaleString("en-US")} B · A13=${String(mem.logicalRamJunctions)} junctions`,
        ...(String(res.uartOutput ?? "").length > 0 ? [`  uart:           ${JSON.stringify(res.uartOutput)}`] : []),
        "",
      ].join("\n")
    );
  } finally {
    await session.dispose();
  }
}

async function cmdBench(args: string[]): Promise<void> {
  if (
    args.includes("--aq8r") ||
    args.includes("--budget") ||
    (args.length > 0 && /^[0-9]+$/.test(args[0]))
  ) {
    await cmdLegacyAq8rBench(args.filter((a) => a !== "--aq8r"));
    return;
  }

  const { opts, json, rest } = parseCommonRuntimeOpts(args);
  let quick = true;
  let outPath: string | undefined;

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--quick") quick = true;
    else if (a === "--full") quick = false;
    else if (a === "--out" && i + 1 < rest.length) outPath = rest[++i];
    else throw new Error(`Unknown option for bench: "${a}"`);
  }

  const runtimeDir = resolveRuntimeDir(opts.runtimeDir);
  const markPath = resolveAquariusMarkModulePath(runtimeDir);
  const markMod = await import(pathToFileURL(markPath).href);
  const receipt = await markMod.runAquariusMark({
    runtimeDir,
    codecFamily: opts.codecFamily ?? "pass_h",
    quick,
    outPath,
  });

  if (json) {
    process.stdout.write(JSON.stringify(receipt, jsonSafeReplacer, 2) + "\n");
  } else {
    process.stdout.write(markMod.formatAquariusMarkSummary(receipt));
  }
  if (!receipt.summary.allPassed) process.exitCode = 1;
}

async function cmdServe(args: string[]): Promise<void> {
  const { opts, rest } = parseCommonRuntimeOpts(args);
  let host = "127.0.0.1";
  let port = 8787;

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--host" && i + 1 < rest.length) {
      host = rest[++i];
    } else if (a === "--port" && i + 1 < rest.length) {
      port = Number(rest[++i]);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid --port value: "${rest[i]}"`);
      }
    } else {
      throw new Error(`Unknown option for serve: "${a}"`);
    }
  }

  const started = await startLocalApiServer({ ...opts, host, port });
  process.stdout.write(
    [
      `Aquarius local API listening at ${started.url} (in-process engine, zero remote calls)`,
      "  routes: GET /v1/health, GET /v1/info, GET /v1/capacity, POST /v1/boot, POST /v1/advance, POST /v1/submit, POST /v1/stacked, POST /v1/stacked/execute, POST /v1/compile, GET|POST /v1/queue, GET|POST /v1/operating-points, GET|POST /v1/memory, GET|POST /v1/bench, GET /v1/openapi.json",
      "",
    ].join("\n")
  );

  const shutdown = () => {
    started.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function cmdMcp(args: string[]): Promise<void> {
  const { opts, rest } = parseCommonRuntimeOpts(args);
  if (rest.length > 0) {
    throw new Error(`Unknown option for mcp: "${rest[0]}"`);
  }
  await startStdioMcpServer(opts);
}

async function cmdCompile(args: string[]): Promise<void> {
  const { opts, json, rest } = parseCommonRuntimeOpts(args);
  let count = 1000;
  let execute = false;
  let opsSpecRaw: string | undefined;
  let inputSpecRaw: string | undefined;
  let outPath: string | undefined;
  let allowFallback: boolean | undefined;
  let executionMode: "fused-common-spine" | "literal-reversible-network" = "fused-common-spine";
  let observeGeometry = false;
  let hostPost = false;
  let customTicks: number | undefined;
  let customSteps: string | undefined;
  let customStride: number | undefined;

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--execute") execute = true;
    else if ((a === "--count" || a === "--n") && i + 1 < rest.length) count = Number(rest[++i]);
    else if (a === "--ops" && i + 1 < rest.length) opsSpecRaw = rest[++i];
    else if (a === "--input" && i + 1 < rest.length) inputSpecRaw = rest[++i];
    else if (a === "--out" && i + 1 < rest.length) outPath = rest[++i];
    else if (a === "--no-fallback") allowFallback = false;
    else if (a === "--allow-fallback") allowFallback = true;
    else if (a === "--literal") executionMode = "literal-reversible-network";
    else if (a === "--observe-geometry") observeGeometry = true;
    else if (a === "--host-post") hostPost = true;
    else if (a === "--ticks" && i + 1 < rest.length) customTicks = Number(rest[++i]);
    else if (a === "--crt-steps" && i + 1 < rest.length) customSteps = rest[++i];
    else if (a === "--stride" && i + 1 < rest.length) customStride = Number(rest[++i]);
    else if (a === "-h" || a === "--help") {
      process.stdout.write(
        [
          "Usage: aq compile [--ops <json|file>] [--count <n>] [--execute] [--input <json|file>] [--observe-geometry] [--host-post] [--json]",
          "",
          "Lowers eligible recurrence, CRT, Gray-stride, and A17 12-channel operations onto Aquarius ABI v2",
          "using Theorem A0 observation-cut contraction while preserving host execution for unsupported ops.",
          "",
          "An op {\"kind\":\"softspace-c-program\",\"entry\":\"f\",\"source\":\"...C...\"} (or \"files\": [{name, source}])",
          "compiles C with a riscv32 clang on this host and runs f(word, index) under the RV32 word law",
          "for each element (at most 4096); f's return value feeds the next stage.",
          "An op {\"kind\":\"intention\",\"spec\":\"...aq intention text...\"} is a gate: the spec is one aq intention run;",
          "the pipeline goes on only when every statement is decided in softspace (negativeControl, allowUnresolved optional).",
          "",
        ].join("\n")
      );
      return;
    } else {
      throw new Error(`Unknown option for compile: "${a}"`);
    }
  }

  let ops: unknown[] | undefined;
  if (opsSpecRaw !== undefined) {
    const trimmed = opsSpecRaw.trim();
    const rawJson = trimmed.startsWith("[") ? trimmed : readFileSync(resolve(trimmed), "utf8");
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) throw new Error("--ops must be a JSON array of ApplicationOpSpec");
    ops = parsed;
  } else {
    const built: Record<string, unknown>[] = [];
    if (customTicks !== undefined) {
      built.push({ kind: "fibonacci-recurrence-mod256", ticks: customTicks });
    } else {
      built.push({ kind: "fibonacci-recurrence-mod256", ticks: 128 });
      built.push({ kind: "fibonacci-recurrence-mod256", ticks: 128 });
    }
    if (customSteps !== undefined) {
      built.push({ kind: "crt-modular-transition", steps: customSteps });
    } else {
      built.push({ kind: "crt-modular-transition", steps: "500000000000000" });
      built.push({ kind: "crt-modular-transition", steps: "500000000000000" });
    }
    built.push({ kind: "gray-stride-conjugacy", oddStride: customStride ?? 1_000_001 });
    built.push({ kind: "a17-phase-exchange-12ch" });
    if (observeGeometry) built.push({ kind: "observe-5d-geometry" });
    if (hostPost) built.push({ kind: "host-scalar-map", name: "post_mix_sin" });
    ops = built;
  }

  let inputObj: Record<string, unknown> | undefined;
  if (inputSpecRaw !== undefined) {
    const trimmed = inputSpecRaw.trim();
    const rawJson = trimmed.startsWith("{") ? trimmed : readFileSync(resolve(trimmed), "utf8");
    inputObj = JSON.parse(rawJson);
  }

  const session = await createLocalEngineSession({ ...opts, prewarmWorkers: 0 });
  try {
    const res = await session.compilePipeline({
      count,
      ops,
      execute,
      backend: opts.backend,
      allowFallback,
      executionMode,
      input: inputObj,
    });
    const text = JSON.stringify(res, jsonSafeReplacer, 2) + "\n";
    if (outPath) {
      writeFileSync(resolve(outPath), text, "utf8");
    }
    if (json || !execute) {
      process.stdout.write(text);
      return;
    }
    const plan = res.plan as Record<string, any>;
    const ex = res.execution as Record<string, any>;
    process.stdout.write(
      [
        `Aquarius compiled pipeline executed (${ex.count} elements -> ${plan.paddedElementCount} padded)`,
        `  stages:    ${plan.stages.length} (${plan.fusedDispatchCount} fused Aquarius v2, ${plan.fallbackHostOpCount} host fallback)`,
        `  backend:   ${ex.resolvedBackend} (${ex.deviceName}, gpuExecuted=${ex.gpuExecuted})`,
        ...((ex.softspaceExecutions ?? []) as any[]).map(
          (sx) =>
            `  program:   stage ${sx.stageIndex} ${sx.entry}() under ${/C11 softspace substrate/.test(sx.ledger.law) ? "the native softspace law (C11 substrate, one process)" : `the rv32 word law on ${sx.ledger.memory}`}: ${sx.ledger.elements} elements, ${sx.ledger.instructions} instructions, ${sx.ledger.lifts} measured + ${sx.ledger.nominalLifts} nominal lifts, peak history ${sx.ledger.peakHistoryBits} bits, rewind ${sx.ledger.rewindExact ? "exact" : "state_mismatch"}${sx.ledger.egress ? `; egress: ${sx.ledger.egress.frames} HWM1 frame${sx.ledger.egress.frames === 1 ? "" : "s"} verified, ${sx.ledger.egress.instructions} seal instructions` : ""}`
        ),
        ...((ex.intentionExecutions ?? []) as any[]).map(
          (ix) =>
            `  intention: stage ${ix.stageIndex} gate open: ${ix.statements.map((st: any) => `${st.kind} ${st.name} ${st.outcome}`).join(", ")}; ${ix.frames} HWM1 frame${ix.frames === 1 ? "" : "s"} verified, ${ix.ms.toFixed(1)} ms`
        ),
        ...(ex.programOut ? [`  programOut: ${(ex.programOut as number[]).slice(0, 8).join(", ")}${ex.programOut.length > 8 ? ", ..." : ""}`] : []),
        `  digest64:  ${ex.outputDigest64 ?? "n/a"}`,
        ...((ex.aquariusExecutions ?? []) as any[]).filter((a) => a.egress).map(
          (a) => `  egress:    ${a.egress.verified ? `${a.egress.frames} HWM1 frame${a.egress.frames === 1 ? "" : "s"} verified, ${a.egress.payloadBytes} payload bytes` : a.egress.reason}`
        ),
        "",
      ].join("\n")
    );
  } finally {
    await session.dispose();
  }
}

async function cmdUnifiedRun(args: string[]): Promise<boolean> {
  const isUnified =
    args.includes("--rv32-hex") ||
    args.includes("--m1-stride") ||
    args.includes("--fib200-lut3") ||
    args.includes("--reversible-uncompute") ||
    args.includes("--composed-capacity") ||
    args.includes("--stacked-v2") ||
    args.includes("--batch-rv32") ||
    args.includes("--compare-operating-points") ||
    args.includes("--uart-cmd");
  if (!isUnified) return false;

  const { opts, rest } = parseCommonRuntimeOpts(args);
  let rv32Hex: string | undefined;
  let m1Stride: number | undefined;
  let m1Inputs: number[] | undefined;
  let fib200Lut3 = false;
  let reversibleUncompute = false;
  let composedCapacity = false;
  let stackedV2 = false;
  let stackedN: number | undefined;
  let stackedInputBin: string | undefined;
  let stackedOutBin: string | undefined;
  let stackedSeed: string | undefined;
  let stackedCrtSteps: string | undefined;
  let stackedStride: number | undefined;
  let stackedTicks: number | undefined;
  let stackedModuli: number[] | undefined;
  let stackedDeltas: number[] | undefined;
  let stackedLiteral = false;
  let stackedRetainGeom = false;
  let stackedUseVessel = true;
  let stackedAllowFallback: boolean | undefined;
  let stackedDecodeLimit: number | undefined;
  let batchRv32Count: number | undefined;
  let compareOperatingPoints = false;
  let uartCmd: string | undefined;
  let maxInstructions: number | undefined;
  let physAddr: string | undefined;
  let law: string | undefined;

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--rv32-hex" && i + 1 < rest.length) rv32Hex = rest[++i];
    else if (a === "--law" && i + 1 < rest.length) law = rest[++i];
    else if (a === "--m1-stride" && i + 1 < rest.length) m1Stride = Number(rest[++i]);
    else if (a === "--fib200-lut3") fib200Lut3 = true;
    else if (a === "--reversible-uncompute") reversibleUncompute = true;
    else if (a === "--composed-capacity") composedCapacity = true;
    else if (a === "--stacked-v2") stackedV2 = true;
    else if (a === "--n" && i + 1 < rest.length) stackedN = Number(rest[++i]);
    else if (a === "--input-bin" && i + 1 < rest.length) stackedInputBin = rest[++i];
    else if (a === "--out-bin" && i + 1 < rest.length) stackedOutBin = rest[++i];
    else if (a === "--seed" && i + 1 < rest.length) stackedSeed = rest[++i];
    else if (a === "--crt-steps" && i + 1 < rest.length) stackedCrtSteps = rest[++i];
    else if (a === "--stride" && i + 1 < rest.length) stackedStride = Number(rest[++i]);
    else if (a === "--ticks" && i + 1 < rest.length) stackedTicks = Number(rest[++i]);
    else if (a === "--crt-moduli" && i + 1 < rest.length) {
      stackedModuli = rest[++i].split(",").map((x) => Number(x.trim()));
    } else if (a === "--raw-shifts" && i + 1 < rest.length) {
      stackedDeltas = rest[++i].split(",").map((x) => Number(x.trim()));
    } else if (a === "--literal") stackedLiteral = true;
    else if (a === "--retain-geometry") stackedRetainGeom = true;
    else if (a === "--no-vessel") stackedUseVessel = false;
    else if (a === "--no-fallback") stackedAllowFallback = false;
    else if (a === "--allow-fallback") stackedAllowFallback = true;
    else if (a === "--decode-limit" && i + 1 < rest.length) stackedDecodeLimit = Number(rest[++i]);
    else if (a === "--batch-rv32" && i + 1 < rest.length) batchRv32Count = Number(rest[++i]);
    else if (a === "--compare-operating-points") compareOperatingPoints = true;
    else if (a === "--inputs" && i + 1 < rest.length) {
      m1Inputs = rest[++i]
        .split(",")
        .map((x) => Number(x.trim()))
        .filter((x) => Number.isFinite(x));
    } else if (a === "--uart-cmd" && i + 1 < rest.length) uartCmd = rest[++i];
    else if (a === "--max-instructions" && i + 1 < rest.length) {
      maxInstructions = Number(rest[++i]);
    } else if (a === "--phys-addr" && i + 1 < rest.length) {
      physAddr = rest[++i];
    } else {
      throw new Error(`Unknown option for unified run: "${a}"`);
    }
  }

  if (law !== undefined) {
    if (law !== "word") throw new Error(`--law ${law}: the only law is "word" (omit --law for the particle runtime)`);
    if (rv32Hex === undefined) throw new Error("--law word runs --rv32-hex words");
    const { runRv32HexUnderLaw } = await import("./softspaceRun.ts");
    const result = await runRv32HexUnderLaw(rv32Hex, {
      physAddr: physAddr !== undefined ? Number(physAddr) : undefined,
      maxInstructions,
      memory: args.includes("--map-memory") ? "map" : "particle",
    });
    process.stdout.write(JSON.stringify(result, jsonSafeReplacer, 2) + "\n");
    return true;
  }
  const session = await createLocalEngineSession({
    ...opts,
    ...(batchRv32Count === undefined && !compareOperatingPoints && opts.operatingPoint === undefined
      ? { prewarmWorkers: 0 }
      : {}),
  });
  try {
    let result: Record<string, unknown>;
    if (compareOperatingPoints) {
      result = await session.compareOperatingPoints({
        bootInstructions: maxInstructions ?? 200,
      });
    } else if (batchRv32Count !== undefined) {
      result = await session.submit({
        kind: "independent-batch",
        batchCount: batchRv32Count,
      });
    } else if (stackedV2) {
      let packedInputBytes: Uint8Array | undefined;
      if (stackedInputBin) {
        const buf = readFileSync(resolve(stackedInputBin));
        packedInputBytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
      result = await session.runStackedV2({
        nElements: stackedN ?? (packedInputBytes ? packedInputBytes.byteLength / 32 : 64),
        backend: opts.backend,
        allowFallback: stackedAllowFallback,
        executionMode: stackedLiteral ? "literal-reversible-network" : "fused-common-spine",
        oddStride: stackedStride ?? m1Stride,
        fibTicks: stackedTicks,
        crtModuli: stackedModuli,
        crtDeltas: stackedDeltas,
        crtSteps: stackedCrtSteps,
        payloadSeed: stackedSeed,
        retainGeometry: stackedRetainGeom,
        useVessel: stackedUseVessel,
        packedInputBytes,
        inputMode: packedInputBytes ? "caller-packed" : "seeded",
        decodeLimit: stackedDecodeLimit,
      });
      if (stackedOutBin && typeof result.packedOutputBase64 === "string") {
        writeFileSync(resolve(stackedOutBin), Buffer.from(result.packedOutputBase64, "base64"));
      }
    } else if (composedCapacity) {
      result = await session.submit({
        kind: "composed-capacity-workload",
        m1LogicalStride: m1Stride,
      });
    } else if (fib200Lut3) {
      result = await session.submit({
        kind: "fib200-a10-lut3",
      });
    } else if (reversibleUncompute) {
      result = await session.submit({
        kind: "reversible-uncompute",
      });
    } else if (rv32Hex !== undefined) {
      result = await session.submit({
        kind: "rv32-hex",
        hexWords: rv32Hex,
        physAddr,
        maxInstructions,
      });
    } else if (m1Stride !== undefined) {
      result = await session.submit({
        kind: "m1-composed-gray-stride",
        m1LogicalStride: m1Stride,
        m1Inputs,
      });
    } else {
      result = await session.submit({
        kind: "uart-shell-command",
        command: uartCmd ?? "",
        maxInstructions,
      });
    }

    process.stdout.write(JSON.stringify(result, jsonSafeReplacer, 2) + "\n");
  } finally {
    await session.dispose();
  }
  return true;
}

// ============================================================================
// Preserved AQ-8R Subcommands (resolved from engine src/ or dist/)
// ============================================================================

async function loadAq8rModules(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const [assembler, isa, monitorRom, netlist, reversible, elasticArray] = await Promise.all([
    importEngineSubmodule(runtimeDir, "assembler"),
    importEngineSubmodule(runtimeDir, "isa"),
    importEngineSubmodule(runtimeDir, "monitorRom"),
    importEngineSubmodule(runtimeDir, "netlist"),
    importEngineSubmodule(runtimeDir, "reversible"),
    importEngineSubmodule(runtimeDir, "elasticArray"),
  ]);
  return { assembler, isa, monitorRom, netlist, reversible, elasticArray };
}

function readSourceArg(filePath: string): string {
  if (filePath === "-") return readFileSync(0, "utf8");
  return readFileSync(filePath, "utf8");
}

function readPc(machine: any): number {
  let pc = 0;
  for (let i = 0; i < machine.net.pcQ.length; i++) {
    if (machine.signals[machine.net.pcQ[i]]) pc |= 1 << i;
  }
  return pc;
}

function assertLockstep(jn: any, ref: any, cycle: number): void {
  const j = jn.snapshot();
  const r = ref.snapshot();
  if (j.pc !== r.pc) throw new Error(`Cycle ${cycle}: PC mismatch (junction=${j.pc}, ref=${r.pc})`);
  for (let i = 0; i < 4; i++) {
    if (j.regs[i] !== r.regs[i]) {
      throw new Error(`Cycle ${cycle}: R${i} mismatch (junction=${j.regs[i]}, ref=${r.regs[i]})`);
    }
    if (j.stack[i] !== r.stack[i]) {
      throw new Error(`Cycle ${cycle}: stack[${i}] mismatch (junction=${j.stack[i]}, ref=${r.stack[i]})`);
    }
  }
  if (j.z !== r.z || j.c !== r.c || j.halt !== r.halt) {
    throw new Error(`Cycle ${cycle}: flag mismatch`);
  }
  for (let i = 0; i < r.ram.length; i++) {
    if (j.ram[i] !== r.ram[i]) {
      throw new Error(`Cycle ${cycle}: RAM[0x${i.toString(16)}] mismatch`);
    }
  }
}

async function cmdLegacyAq8rBench(args: string[]): Promise<void> {
  const { isa, monitorRom, elasticArray } = await loadAq8rModules();
  let cycles = 16;
  let stepBudgetMs = 40;
  let cycSeen = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--budget" && i + 1 < args.length) {
      stepBudgetMs = Number(args[++i]);
    } else if (!arg.startsWith("-") && !cycSeen) {
      cycles = Number(arg);
      cycSeen = true;
    } else {
      throw new Error(`Unknown option for bench --aq8r: "${arg}"`);
    }
  }
  const profile = elasticArray.measureDeviceOperatingPoints({ stepBudgetMs });
  const chosenM = profile.heavyPoint.machineCount;
  const arr = new elasticArray.BitSlicedAq8rArray(chosenM);
  arr.resetSharedRom(monitorRom.MONITOR_ROM_WORDS);
  arr.enqueueRxAll("fib 10\n");
  arr.stepCycles(4);
  const t0 = performance.now();
  arr.stepCycles(cycles);
  const elapsedMs = Math.max(0.05, performance.now() - t0);

  const ref = new isa.Aq8rRefMachine(monitorRom.MONITOR_ROM_WORDS);
  const cmd = "fib 10\n";
  for (let i = 0; i < cmd.length; i++) ref.bus.rxQueue.push(cmd.charCodeAt(i) & 0xff);
  for (let i = 0; i < 4 + cycles; i++) ref.step();
  const rSnap = ref.snapshot();
  const snaps = arr.readSnapshots(Array.from({ length: chosenM }, (_, i) => i));
  let verifiedMachines = 0;
  for (const s of snaps) {
    if (
      s.pc === rSnap.pc &&
      s.z === rSnap.z &&
      s.c === rSnap.c &&
      s.halt === rSnap.halt &&
      s.regs[0] === rSnap.regs[0] &&
      s.regs[1] === rSnap.regs[1] &&
      s.regs[2] === rSnap.regs[2] &&
      s.regs[3] === rSnap.regs[3]
    ) {
      verifiedMachines++;
    }
  }
  const exact = verifiedMachines === chosenM;
  const totalJunctions = chosenM * cycles * elasticArray.TOTAL_JUNCTIONS_PER_MACHINE;
  const jps = Math.round(totalJunctions / (elapsedMs / 1000));
  const cps = Math.round((cycles / elapsedMs) * 1000);
  const ladder = profile.growthSteps
    .map((s: any) => `${s.machineCount}${s.accepted ? "" : "!"}`)
    .join(" -> ");
  process.stdout.write(
    [
      `sized to demand: ${chosenM} machines, headroom ${profile.headroomPct}% (${profile.heavyPoint.elapsedMs}ms/${profile.stepBudgetMs}ms budget)`,
      `light point:     ${profile.lightPoint.machineCount} machines @ ${profile.lightPoint.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine (${elasticArray.formatJunctionRateAscii(profile.lightPoint.aggregateJunctionEvalsPerSec)}, verified ${profile.lightPoint.verifiedMachines}/${profile.lightPoint.machineCount})`,
      `heavy point:     ${profile.heavyPoint.machineCount} machines @ ${elasticArray.formatJunctionRateAscii(profile.heavyPoint.aggregateJunctionEvalsPerSec)} (${profile.heavyPoint.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine, verified ${profile.heavyPoint.verifiedMachines}/${profile.heavyPoint.machineCount})`,
      `growth curve:    ${ladder}`,
      `sustained run:   ${chosenM} machines x ${cycles} cycles = ${totalJunctions.toLocaleString("en-US")} junctions in ${elapsedMs.toFixed(2)} ms`,
      `rate:            ${exact ? `${elasticArray.formatJunctionRateAscii(jps)} (${cps.toLocaleString("en-US")} cycles/s/machine)` : "withheld (verification failed)"}`,
      `verified:        ${verifiedMachines}/${chosenM} machines matched (exact against AQ-8R ISA reference)`,
      "",
    ].join("\n")
  );
  if (!exact) process.exitCode = 1;
}

async function cmdAq8rRun(args: string[]): Promise<void> {
  const { assembler, isa, netlist, elasticArray } = await loadAq8rModules();
  if (args.includes("--batch") || args.includes("-b")) {
    let requestedMachines: number | undefined;
    const commands: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--batch" || arg === "-b") continue;
      if ((arg === "--machines" || arg === "-m") && i + 1 < args.length) {
        requestedMachines = Number(args[++i]);
      } else if (arg.startsWith("-")) {
        throw new Error(`Unknown option for run --batch: "${arg}"`);
      } else {
        commands.push(arg);
      }
    }
    if (commands.length === 0) {
      throw new Error("Missing batch inputs. Usage: aq run --batch IN1 IN2 ...");
    }
    const res = elasticArray.runElasticMonitorWorkload(commands, { requestedMachines });
    for (const item of res.items.slice(0, 32)) {
      const tag = item.matched ? "ok" : `MISMATCH (expected ${item.expected})`;
      process.stdout.write(`m[${item.index}] (${item.input}): ${item.output} [${tag}]\n`);
    }
    process.stdout.write(
      [
        `chosen:       ${res.chosenMachineCount} AQ-8R machines (${res.mode} demand, ${res.queuedItems} queued, ${res.waves} wave${res.waves === 1 ? "" : "s"})`,
        `light point:  ${res.lightPoint.machineCount} machines @ ${res.lightPoint.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine (${elasticArray.formatJunctionRateAscii(res.lightPoint.aggregateJunctionEvalsPerSec)}, verified ${res.lightPoint.verifiedMachines}/${res.lightPoint.machineCount})`,
        `heavy point:  ${res.heavyPoint.machineCount} machines @ ${elasticArray.formatJunctionRateAscii(res.heavyPoint.aggregateJunctionEvalsPerSec)} (${res.heavyPoint.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine, verified ${res.heavyPoint.verifiedMachines}/${res.heavyPoint.machineCount})`,
        `points:       measured ${res.pointsMeasuredAt ?? "now"}${res.pointsStored ? " (kept from an earlier command; AQ_REMEASURE=1 measures again)" : ""}`,
        `rate:         ${elasticArray.formatJunctionRateAscii(res.junctionEvalsPerSec)} (${res.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine, ${res.elapsedMs} ms)`,
        `verified:     ${res.matchedCount}/${res.totalVerified} machines matched (exact against AQ-8R ISA reference)`,
        "",
      ].join("\n")
    );
    if (!res.exactMatch) process.exitCode = 1;
    return;
  }

  let filePath: string | null = null;
  let cycleLimit = DEFAULT_CYCLE_LIMIT;
  let inputText = "";
  let verify = false;
  let showRegs = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--cycles" && i + 1 < args.length) cycleLimit = Number(args[++i]);
    else if (arg === "--input" && i + 1 < args.length) inputText = args[++i];
    else if (arg === "--verify") verify = true;
    else if (arg === "--regs") showRegs = true;
    else if (arg.startsWith("-")) throw new Error(`Unknown option: "${arg}"`);
    else if (!filePath) filePath = arg;
    else throw new Error(`Unexpected extra argument: "${arg}"`);
  }
  if (!filePath) {
    throw new Error("Missing program path. Usage: aq run <file.asm> or aq run --rv32-hex <words>");
  }
  const source = readSourceArg(filePath);
  const { words } = assembler.assembleAq8r(source, 0);
  const machine = new netlist.Aq8rJunctionMachine(words, netlist.AQ8R_NETLIST);
  const ref = verify ? new isa.Aq8rRefMachine(words) : null;
  for (let i = 0; i < inputText.length; i++) {
    const code = inputText.charCodeAt(i) & 0xff;
    machine.bus.rxQueue.push(code);
    ref?.bus.rxQueue.push(code);
  }
  let txCount = 0;
  machine.bus.onTxByte = (byte: number) => {
    txCount++;
    process.stdout.write(Buffer.from([byte]));
  };
  for (let c = 0; c < cycleLimit; c++) {
    if (machine.signals[machine.net.flagHalt] === 1) break;
    machine.stepCycle();
    if (ref) {
      ref.step();
      assertLockstep(machine, ref, machine.cycles);
    }
  }
  const snap = machine.snapshot();
  if (verify) {
    assertLockstep(machine, ref!, machine.cycles);
    const audit = machine.verifyAllJunctionsA10();
    if (!audit.passed) throw new Error(`A10 audit failed: mismatches=${audit.mismatches}`);
  }
  if (showRegs || verify || txCount === 0) {
    process.stderr.write(
      `aq-8r: ${snap.halt ? "halted" : "cycle_limit"} cycles=${snap.cycles} PC=0x${snap.pc.toString(16)}\n`
    );
  }
}

async function cmdFib(args: string[]): Promise<void> {
  const { elasticArray } = await loadAq8rModules();
  let n = 10;
  let requestedMachines: number | undefined;
  let nSeen = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if ((arg === "--machines" || arg === "-m") && i + 1 < args.length) {
      requestedMachines = Number(args[++i]);
    } else if (!arg.startsWith("-") && !nSeen) {
      n = Number(arg);
      nSeen = true;
    } else {
      throw new Error(`Unknown option for fib: "${arg}"`);
    }
  }
  const res = elasticArray.runElasticMonitorWorkload([`fib ${n}`], { requestedMachines });
  process.stdout.write(
    [
      res.items[0]?.output ?? "",
      `chosen:       ${res.chosenMachineCount} AQ-8R machines (${res.mode} demand)`,
      `light point:  ${res.lightPoint.machineCount} machines @ ${res.lightPoint.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine (${elasticArray.formatJunctionRateAscii(res.lightPoint.aggregateJunctionEvalsPerSec)}, verified ${res.lightPoint.verifiedMachines}/${res.lightPoint.machineCount})`,
      `heavy point:  ${res.heavyPoint.machineCount} machines @ ${elasticArray.formatJunctionRateAscii(res.heavyPoint.aggregateJunctionEvalsPerSec)} (${res.heavyPoint.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine, verified ${res.heavyPoint.verifiedMachines}/${res.heavyPoint.machineCount})`,
      `points:       measured ${res.pointsMeasuredAt ?? "now"}${res.pointsStored ? " (kept from an earlier command; AQ_REMEASURE=1 measures again)" : ""}`,
      `rate:         ${elasticArray.formatJunctionRateAscii(res.junctionEvalsPerSec)} (${res.perMachineCyclesPerSec.toLocaleString("en-US")} cycles/s/machine, ${res.elapsedMs} ms)`,
      `verified:     ${res.matchedCount}/${res.totalVerified} machines matched (exact against AQ-8R ISA reference)`,
      "",
    ].join("\n")
  );
  if (!res.exactMatch) process.exitCode = 1;
}

async function cmdAssemble(args: string[]): Promise<void> {
  const { assembler } = await loadAq8rModules();
  const inline = args.includes("--inline");
  const filePath = args.find((a) => !a.startsWith("-"));
  if (!filePath) throw new Error("Missing source path. Usage: aq assemble <file.asm> [--inline]");
  const source = readSourceArg(filePath);
  const { words } = assembler.assembleAq8r(source, 0);
  const hexWords = Array.from(words as Uint16Array).map((w) =>
    w.toString(16).toUpperCase().padStart(4, "0")
  );
  process.stdout.write(inline ? `${hexWords.join(" ")}\n` : `${hexWords.join("\n")}\n`);
}

async function cmdReversible(args: string[]): Promise<void> {
  const { reversible } = await loadAq8rModules();
  let tableStr = "00010111";
  let inputIdx = 5;
  let targetBit: 0 | 1 = 0;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--table" && i + 1 < args.length) tableStr = args[++i].trim();
    else if (arg === "--input" && i + 1 < args.length) inputIdx = Number(args[++i]);
    else if (arg === "--target" && i + 1 < args.length) targetBit = (Number(args[++i]) ? 1 : 0) as 0 | 1;
    else throw new Error(`Unknown option for reversible: "${arg}"`);
  }
  const len = tableStr.length;
  const n = Math.round(Math.log2(len));
  const program = Array.from(tableStr, (ch) => (ch === "1" ? 1 : 0));
  const inputs = Array.from({ length: n }, (_, k) => (inputIdx >> k) & 1);
  const step1 = reversible.computeCopyUncompute(n, inputs, program, targetBit);
  const step2 = reversible.computeCopyUncompute(n, inputs, step1.program, step1.target);
  const fmt = (bits: readonly number[]) => bits.join("");
  const restoredOk = fmt(step1.program) === fmt(program);
  const involutiveOk = fmt(step2.program) === fmt(program) && step2.target === targetBit;
  process.stdout.write(
    [
      `Aquarius reversible controlled-swap network (n=${n}, ${step1.swapsPerPass} cswaps/pass)`,
      `  program leaves p:        ${fmt(program)}  (ones=${reversible.leafOnes(program)})`,
      `  input a (LSB..MSB):      ${inputs.join("")}  (index=${inputIdx}, p(a)=${program[inputIdx]})`,
      `  target y (before):       ${targetBit}`,
      `  1. compute (forward):    ${fmt(step1.forwardWires)}  (root=${step1.root}, ones=${reversible.leafOnes(step1.forwardWires)}, ${step1.swapsPerPass} cswaps)`,
      `  2. copy (y xor root):    ${step1.target}`,
      `  3. uncompute (backward): ${fmt(step1.program)}  (restored=${restoredOk}, ones=${reversible.leafOnes(step1.program)}, ${step1.swapsPerPass} cswaps)`,
      `  involution check (2x):   p=${fmt(step2.program)} y=${step2.target} (exact=${involutiveOk})`,
      "",
    ].join("\n")
  );
}

async function cmdMonitor(verify: boolean): Promise<void> {
  const { assembler, isa, monitorRom, netlist } = await loadAq8rModules();
  const rlWaitPc = monitorRom.MONITOR_ROM_ASSEMBLED.labels.rl_wait;
  const machine = new netlist.Aq8rJunctionMachine(monitorRom.MONITOR_ROM_WORDS, netlist.AQ8R_NETLIST);
  const ref = verify ? new isa.Aq8rRefMachine(monitorRom.MONITOR_ROM_WORDS) : null;
  let txBuf = "";
  machine.bus.onTxByte = (byte: number) => {
    txBuf += String.fromCharCode(byte);
  };
  const stepUntilPrompt = (maxCycles: number): string => {
    txBuf = "";
    for (let i = 0; i < maxCycles; i++) {
      if (machine.signals[machine.net.flagHalt] === 1) break;
      if (machine.bus.rxQueue.length === 0 && readPc(machine) === rlWaitPc) break;
      machine.stepCycle();
      if (ref) {
        ref.step();
        if (machine.cycles % 16 === 0 || machine.bus.rxQueue.length === 0) {
          assertLockstep(machine, ref, machine.cycles);
        }
      }
    }
    if (ref) assertLockstep(machine, ref, machine.cycles);
    const out = txBuf;
    txBuf = "";
    return out;
  };
  const prepareLine = (rawLine: string): { line: string; error?: string } => {
    const trimmed = rawLine.trim();
    const runMatch = /^(?:run|asm)\s+(.+)$/i.exec(trimmed);
    if (runMatch) {
      const arg = runMatch[1].trim();
      const isPureHex = /^[0-9a-fA-F]{4}(\s+[0-9a-fA-F]{4})*$/.test(arg);
      if (!isPureHex) {
        try {
          const normalized = arg
            .split(";")
            .map((s) => s.trim())
            .filter((s) => s.length > 0)
            .join("\n");
          const { words } = assembler.assembleAq8r(normalized, isa.USER_CODE_BASE);
          const hex = Array.from(words as Uint16Array)
            .map((w) => w.toString(16).toUpperCase().padStart(4, "0"))
            .join(" ");
          return { line: `run ${hex}` };
        } catch (err) {
          return { line: "", error: err instanceof Error ? err.message : String(err) };
        }
      }
    }
    return { line: rawLine };
  };
  process.stdout.write(stepUntilPrompt(MONITOR_BOOT_LIMIT));
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const rawLine of rl) {
    const trimmed = rawLine.trim();
    if (trimmed === "exit" || trimmed === "quit") break;
    const prepared = prepareLine(rawLine);
    if (prepared.error) {
      process.stdout.write(`asm err: ${prepared.error}\n> `);
      continue;
    }
    const sent = `${prepared.line}\n`;
    for (let i = 0; i < sent.length; i++) {
      const code = sent.charCodeAt(i) & 0xff;
      machine.bus.rxQueue.push(code);
      ref?.bus.rxQueue.push(code);
    }
    process.stdout.write(stepUntilPrompt(MONITOR_CMD_LIMIT));
    if (machine.signals[machine.net.flagHalt] === 1) break;
  }
  rl.close();
  if (verify) {
    const audit = machine.verifyAllJunctionsA10();
    if (!audit.passed) {
      process.stderr.write(`A10 junction audit failed: mismatches=${audit.mismatches}\n`);
      process.exitCode = 1;
    }
  }
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const cmd = argv[0];
  if (!cmd && process.stdin.isTTY && !String(process.argv[1] ?? "").endsWith("/aq")) {
    await cmdMonitor(false);
    return;
  }
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    printHelp();
    return;
  }
  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    process.stdout.write(`${ENGINE_VERSION}\n`);
    return;
  }
  if (cmd === "info") {
    await cmdInfo(argv.slice(1));
    return;
  }
  if (cmd === "capacity") {
    await cmdCapacity(argv.slice(1));
    return;
  }
  if (cmd === "boot") {
    await cmdBoot(argv.slice(1));
    return;
  }
  if (cmd === "bench") {
    await cmdBench(argv.slice(1));
    return;
  }
  if (cmd === "serve") {
    await cmdServe(argv.slice(1));
    return;
  }
  if (cmd === "mcp") {
    await cmdMcp(argv.slice(1));
    return;
  }
  if (cmd === "compile") {
    await cmdCompile(argv.slice(1));
    return;
  }
  if (cmd === "run") {
    const handled = await cmdUnifiedRun(argv.slice(1));
    if (!handled) await cmdAq8rRun(argv.slice(1));
    return;
  }
  if (cmd === "softspace") {
    const { softspaceCli } = await import("./softspaceRun.ts");
    process.exitCode = await softspaceCli(argv.slice(1));
    return;
  }
  if (cmd === "intention") {
    // the host program of the pass makes its device and its kernel while the modules of the command load
    const { warmForIntention } = await import("./intentionWarm.ts");
    warmForIntention(argv.slice(1));
    const { intentionCli } = await import("./intentionCli.ts");
    process.exitCode = await intentionCli(argv.slice(1));
    return;
  }
  if (cmd === "monitor") {
    await cmdMonitor(argv.includes("--verify"));
    return;
  }
  if (cmd === "fib") {
    await cmdFib(argv.slice(1));
    return;
  }
  if (cmd === "assemble") {
    await cmdAssemble(argv.slice(1));
    return;
  }
  if (cmd === "reversible") {
    await cmdReversible(argv.slice(1));
    return;
  }
  throw new Error(`Unknown command: "${cmd}". Run "aq --help" for usage.`);
}

const isEntry = (() => {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  if (resolve(process.argv[1]) === selfPath) return true;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(selfPath);
  } catch {
    return false;
  }
})();

if (isEntry) {
  runCli().catch((err) => {
    process.stderr.write(`aq: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
