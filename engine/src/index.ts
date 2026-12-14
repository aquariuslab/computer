export {
  type Bit,
  type Trit,
  DELTA_P,
  THETA_NOR_OPTIMAL,
  THETA_NAND_OPTIMAL,
  junctionPressureA10,
  carryTritA10,
  junctionReadoutA10,
  classifyBiasWindowA10,
  nandGate,
  norGate,
  fourNandXorAndCarryA10,
} from './junction.ts';

export {
  type MuxTrace,
  type U2FullState,
  evalProgramJunctionA13,
  evalMuxA13,
  networkJunctionCountA13,
  prepareProgramBiasesA13,
  evalUniversalNetworkA13,
  traceU2A13,
  U2_CANONICAL_PROGRAMS,
} from './program.ts';

export {
  type ComputeCopyUncomputeResult,
  cswap,
  cswapOnes,
  leafOnes,
  reversibleSwapCount,
  reversibleNet,
  reversibleNetInverse,
  reversibleNetPermutation,
  computeCopyUncompute,
} from './reversible.ts';

export {
  type JunctionKind,
  type JunctionDef,
  type NetlistState,
  type FibonacciMachineSpec,
  type U3JunctionTrace,
  type U3EvaluationResult,
  buildFibonacciMachineSpec,
  FIB_MACHINE_SPEC,
  createFibonacciState,
  settleNetlistPhase,
  tickFibonacciMachine,
  readFibonacciRegisters,
  verifyAllJunctionsA10,
  U3_CANONICAL_PROGRAMS,
  evaluateU3JunctionLevel,
} from './fibonacci.ts';

export {
  OP,
  BR_COND,
  MISC_SUB,
  MMIO,
  USER_CODE_BASE,
  USER_CODE_WORDS,
  ROM_WORDS,
  RAM_BYTES,
  encodeR,
  encodeJ,
  encodeBr,
  encodeMisc,
  type Aq8rSnapshot,
  type Aq8rIoBus,
  createIoBus,
  fetchInstruction,
  readDataByte,
  writeDataByte,
  Aq8rRefMachine,
} from './isa.ts';

export {
  type AssembleResult,
  assembleAq8r,
  disassembleAq8r,
} from './assembler.ts';

export {
  ROM_ADDR_BITS,
  ROM_DATA_BITS,
  ROM_PROG_JUNCTIONS_PER_BIT,
  ROM_MUXES_PER_BIT,
  ROM_MUX_JUNCTIONS_PER_BIT,
  ROM_JUNCTIONS_PER_BIT,
  ROM_TOTAL_PROG_JUNCTIONS,
  ROM_TOTAL_MUX_JUNCTIONS,
  ROM_TOTAL_JUNCTIONS,
  RAM_DECODER_JUNCTIONS,
  RAM_LATCH_BITS,
  RAM_LATCH_JUNCTIONS,
  RAM_READ_MUX_JUNCTIONS_PER_BIT,
  RAM_READ_MUX_JUNCTIONS,
  RAM_TOTAL_JUNCTIONS,
  AquariusRomU11,
  AquariusRamJunctions,
} from './junctionMemory.ts';

export {
  EXT,
  type LatchDef,
  type Aq8rNetlist,
  type Aq8rJunctionBreakdown,
  buildAq8rNetlist,
  AQ8R_NETLIST,
  getAq8rJunctionBreakdown,
  Aq8rJunctionMachine,
} from './netlist.ts';

export {
  MONITOR_ROM_SOURCE,
  MONITOR_ROM_ASSEMBLED,
  MONITOR_ROM_WORDS,
} from './monitorRom.ts';

export {
  LANES_PER_GROUP,
  TOTAL_JUNCTIONS_PER_MACHINE,
  type ArrayMachineSnapshot,
  type OperatingPointMeasurement,
  type ElasticDeviceProfile,
  type ElasticBatchResult,
  BitSlicedAq8rArray,
  measureDeviceOperatingPoints,
  runElasticMonitorWorkload,
  formatJunctionRateAscii,
} from './elasticArray.ts';

import { pathToFileURL } from 'node:url';
import {
  resolveAquariusMarkModulePath,
  resolveRuntimeDir,
} from './localServer.ts';

export {
  ENGINE_VERSION,
  EXPECTED_INSN0_SHA256,
  EXPECTED_INSN200_SHA256,
  R05_REQUIRED_BOOT_INSTRUCTIONS,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  CAPACITY_WORKLOADS,
  SUBMIT_WORKLOAD_KINDS,
  LOCAL_MCP_TOOLS,
  LocalApiInputError,
  jsonSafeReplacer,
  toJsonSafe,
  parseCapacityWorkload,
  resolveRuntimeDir,
  resolveEngineRoot,
  resolveAquariusMarkModulePath,
  importEngineSubmodule,
  createLocalEngineSession,
  startLocalApiServer,
  dispatchLocalApiRequest,
  dispatchLocalMcpMessage,
  startStdioMcpServer,
  type CapacityWorkload,
  type SubmitWorkloadKind,
  type LocalCapacityOptions,
  type LocalEngineSessionOptions,
  type LocalBootRequest,
  type LocalEngineSession,
  type LocalApiServerOptions,
  type LocalApiDispatchResponse,
} from './localServer.ts';

export { runCli } from './cli.ts';

export {
  compileApplicationPipeline,
  executeCompiledPipeline,
  loadAquariusCompiler,
  type ApplicationOpSpec,
  type CompilerInputBatch,
  type LoweredStagePlan,
  type AquariusCompilationPlan,
  type CompiledApplicationResult,
} from './compiler.ts';

export async function loadUnifiedRuntimeContract(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const contractUrl = pathToFileURL(`${runtimeDir}/src/contract.ts`).href;
  return await import(contractUrl);
}

export async function loadAquariusMark(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const markPath = resolveAquariusMarkModulePath(runtimeDir);
  return await import(pathToFileURL(markPath).href);
}

export async function loadCapacityEvidence(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const capUrl = pathToFileURL(`${runtimeDir}/src/capacityEvidence.ts`).href;
  return await import(capUrl);
}

export async function loadComposedWorkloads(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const compUrl = pathToFileURL(`${runtimeDir}/src/composedWorkloads.ts`).href;
  return await import(compUrl);
}

export async function loadNativeComparativeRegistry(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const regUrl = pathToFileURL(`${runtimeDir}/src/nativeComparativeRegistry.ts`).href;
  return await import(regUrl);
}

export async function loadMidpointCapacityController(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const ctrlUrl = pathToFileURL(`${runtimeDir}/src/browser/midpointCapacityController.ts`).href;
  return await import(ctrlUrl);
}

export async function loadDiscLayerOptics(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const discUrl = pathToFileURL(`${runtimeDir}/src/discLayerOptics.ts`).href;
  return await import(discUrl);
}

export async function loadStackedNativeService(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const stUrl = pathToFileURL(`${runtimeDir}/src/stackedNativeService.ts`).href;
  return await import(stUrl);
}
export * from './softspaceUniversal.ts';
export * from './softspaceIncrementalSeal.ts';
export * from './softspaceCoreWasm.ts';

export * from './monadPathways.ts';
export * from './softspaceTranscompiler.ts';

export * from './crystalMorphology.ts';
export * from './frontierDemonstration.ts';

// softspace papers (colony-scribe): exact 𝕂 algebra, Wolfram rule objects, operator
// algebra and generating functions, certified linear regions, relational gluing,
// the fixed native transition law, and the native IR: C, C++ and Rust compiled
// through LLVM IR to word-level reversible code, written back out as C, and run
// by the native word law (lane-parallel lifts, routing, exchange by address), whose
// addressing and dispatch the universal lift machine builds from lifts.
export * from './kField.ts';
export * from './wolframRules.ts';
export * from './operatorAlgebra.ts';
export * from './certifiedRegion.ts';
export * from './relationalGluing.ts';
export * from './nativeLaw.ts';
export * from './nativeIr.ts';
export * from './llvmFrontend.ts';
export * from './nativeIrToC.ts';
export * from './nativeWordLaw.ts';
export * from './liftMachine.ts';
export * from './softspaceRun.ts';
export * from './rv32WordLaw.ts';
export * from './rv32Link.ts';
export * from './softspaceLink.ts';
export * from './intention.ts';
// both define PHI: the name stays operatorAlgebra's; intention's (the exact Ars ratio) is ARS_PHI
export { PHI } from './operatorAlgebra.ts';
export { PHI as ARS_PHI } from './intention.ts';
export * from './softspaceIntention.ts';
export * from './intentionSpec.ts';
export * from './intentionKernel.ts';
export * from './intentionCli.ts';
export * from './highwayman.ts';
export * from './liftCircuitReuse.ts';
export * from './rv32WordLawFast.ts';
export * from './softspaceRunEgress.ts';
export * from './softspaceRunNative.ts';
export * from './certifiedRegionKernel.ts';
export * from './certifiedRegionRun.ts';
export * from './affinePass.ts';
export * from './intentionPass.ts';

export async function loadNativeRv32Law(runtimeDirOverride?: string) {
  const runtimeDir = resolveRuntimeDir(runtimeDirOverride);
  const url = pathToFileURL(`${runtimeDir}/src/nativeRv32Law.ts`).href;
  return await import(url);
}
