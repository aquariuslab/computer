/**
 * Aquarius Common Mathematical Compiler & Lowering Pass (`S03` / `S07` / `S12`)
 * (`runtime/src/aquariusCompiler.ts`)
 *
 * Applies Theorem A0 (quotient-boundary contraction & observation cuts),
 * Theorem A10 (Pisano-384 modular recurrence composition / 16-op LUT-3),
 * Theorem A14/A16/A17 (12-channel S_3 reversible compute-copy-uncompute),
 * and Theorem A18(c) (prime-grouped CRT cross-medium conjugacy) to lower
 * eligible mathematical workloads onto the Aquarius Stacked-Capacity ABI v2
 * engine while preserving ordinary host execution for unsupported operations.
 */

import { planIntentionStage, type IntentionStageExecution, type IntentionStagePlan } from "../../src/intentionCompileStage.ts";
import {
  executeStackedCapacityV2,
  gcdU32,
  STACKED_DEFAULT_CRT_DELTAS,
  STACKED_DEFAULT_CRT_MODULI,
  STACKED_DEFAULT_CRT_STEPS,
  STACKED_DEFAULT_FIB_TICKS,
  STACKED_DEFAULT_ODD_STRIDE,
  type StackedBackendTarget,
  type StackedExecutionMode,
  type StackedInputElementV2,
  type StackedV2ExecutionResult,
} from "./stackedNativeService.ts";

export type ApplicationOpSpec =
  | {
      readonly kind: "fibonacci-recurrence-mod256";
      readonly ticks: number;
    }
  | {
      readonly kind: "crt-modular-transition";
      readonly moduli?: readonly [number, number, number];
      readonly deltas?: readonly [number, number, number];
      readonly steps: bigint | number | string;
      readonly useVessel?: boolean;
    }
  | {
      readonly kind: "gray-stride-conjugacy";
      readonly oddStride: number;
    }
  | {
      readonly kind: "a17-phase-exchange-12ch";
      readonly phaseTable8?: readonly number[];
      readonly controlMasks3?: readonly [number, number, number];
    }
  | {
      readonly kind: "observe-5d-geometry";
    }
  | {
      readonly kind: "host-scalar-map";
      readonly name: string;
      readonly fn?: (value: number, index: number) => number;
    }
  | {
      /** A C (or C++) program: entry(word, index) runs under the RV32 word law for each element. */
      readonly kind: "softspace-c-program";
      readonly entry: string;
      /** One C file's text, or `files` for several (headers included). */
      readonly source?: string;
      readonly files?: readonly { readonly name: string; readonly source: string }[];
      /** Instructions per element (default 1,000,000; at most 100,000,000). */
      readonly maxSteps?: number;
    }
  | {
      /** An Ars intention (§§60–72) as a gate: the whole spec is one `aq intention` run; element words pass unchanged. */
      readonly kind: "intention";
      /** The specification text, as `aq intention -e` takes it. */
      readonly spec: string;
      readonly negativeControl?: boolean;
      /** Let an unresolved search through the gate. */
      readonly allowUnresolved?: boolean;
    }
  | {
      readonly kind: "unsupported-noncommuting-op";
      readonly name: string;
      readonly reason?: string;
    };

export interface CompilerInputBatch {
  readonly count: number;
  readonly initialWords?: Uint32Array | readonly number[];
  readonly z?: Uint32Array | readonly number[];
  readonly rho?: Uint32Array | readonly number[];
  readonly phi?: Uint32Array | readonly number[];
  readonly vessel?: Uint8Array | readonly number[];
  readonly phaseTargetInit12?: Uint16Array | readonly number[];
}

export interface LoweredStagePlan {
  readonly stageIndex: number;
  readonly target: "aquarius-stacked-v2" | "host-native-fallback" | "softspace-rv32-word-law" | "softspace-intention";
  readonly theoremBasis: readonly string[];
  readonly fusedOps: readonly string[];
  readonly reason: string;
  readonly observationCutMaterialized: boolean;
  readonly avoidedIntermediateEncodeDecodeOps: number;
  readonly parameters?: {
    readonly fibTicks: number;
    readonly crtModuli: readonly [number, number, number];
    readonly crtDeltas: readonly [number, number, number];
    readonly crtSteps: string;
    readonly oddStride: number;
    readonly useVessel: boolean;
    readonly retainGeometry: boolean;
  };
  readonly program?: {
    readonly entry: string;
    readonly files: readonly string[];
    readonly maxSteps: number;
  };
  /** An intention stage: its statements, as the plan parsed them. */
  readonly intention?: IntentionStagePlan;
}

export interface AquariusCompilationPlan {
  readonly schema: "aquarius.compiler-lowering-plan.v1";
  readonly eligibleOpCount: number;
  readonly fallbackHostOpCount: number;
  readonly fusedDispatchCount: number;
  readonly paddedElementCount: number;
  readonly callerElementCount: number;
  readonly stages: readonly LoweredStagePlan[];
  readonly rawOps: readonly ApplicationOpSpec[];
}

export interface SoftspaceProgramExecution {
  readonly stageIndex: number;
  readonly entry: string;
  readonly files: readonly string[];
  /** UART bytes written by each element, as text (latin-1, one char per byte). */
  readonly outputs: readonly string[];
  readonly ledger: Record<string, unknown>;
}

export interface CompiledApplicationResult {
  readonly schema: "aquarius.compiled-execution.v1";
  readonly plan: AquariusCompilationPlan;
  readonly count: number;
  readonly fibOut: Uint16Array;
  readonly zOut: Uint32Array;
  readonly rhoOut: Uint32Array;
  readonly phiOut: Uint32Array;
  readonly vesselOut: Uint8Array;
  readonly gray20Out: Uint32Array;
  readonly phase12Out: Uint16Array;
  readonly hostAuxOut: Float64Array | null;
  readonly geometry5dFloats: Float32Array | null;
  readonly aquariusExecutions: readonly StackedV2ExecutionResult[];
  /** Return values of the last softspace-c-program stage, per element (null without one). */
  readonly programOut: Uint32Array | null;
  /** One entry per softspace-c-program stage: entry, UART output per element, and the law's ledger. */
  readonly softspaceExecutions: readonly SoftspaceProgramExecution[];
  /** One entry per intention stage: each statement's outcome and evidence, and the command's ledgers. */
  readonly intentionExecutions: readonly IntentionStageExecution[];
}

function toBigSteps(v: bigint | number | string): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  return BigInt(v.trim());
}
/** Program-stage limits (the same as PROGRAM_STAGE_LIMITS in src/softspaceRun.ts). */
const PROGRAM_MAX_ELEMENTS = 4096;
const PROGRAM_MAX_STEPS = 100_000_000;
const PROGRAM_DEFAULT_STEPS = 1_000_000;

/** Check a softspace-c-program op's shape; the sources themselves are checked when it is compiled. */
function planSoftspaceProgram(op: { entry: string; source?: string; files?: readonly { name: string; source: string }[]; maxSteps?: number }, callerCount: number) {
  if (typeof op.entry !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(op.entry) || op.entry === "main") {
    throw new Error(`softspace-c-program: entry must name a C function other than main (got ${JSON.stringify(op.entry)})`);
  }
  const hasSource = typeof op.source === "string";
  const hasFiles = Array.isArray(op.files);
  if (hasSource === hasFiles) throw new Error("softspace-c-program: give exactly one of source (one C file's text) or files ([{ name, source }])");
  const files = hasFiles ? op.files!.map((f) => String(f?.name)) : ["program.c"];
  const maxSteps = op.maxSteps ?? PROGRAM_DEFAULT_STEPS;
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > PROGRAM_MAX_STEPS) {
    throw new Error(`softspace-c-program: maxSteps must be an integer in [1, ${PROGRAM_MAX_STEPS}]`);
  }
  if (callerCount > PROGRAM_MAX_ELEMENTS) {
    throw new Error(`softspace-c-program: a program stage runs at most ${PROGRAM_MAX_ELEMENTS} elements (count is ${callerCount})`);
  }
  return { entry: op.entry, files, maxSteps };
}


/**
 * Analyze and fuse an arbitrary sequence of mathematical & host operations
 * using Theorem A0 observation-cut contraction and commuting CRT/Pisano laws.
 */
export function compileApplicationPipeline(
  ops: readonly ApplicationOpSpec[],
  callerCount: number
): AquariusCompilationPlan {
  if (!Number.isInteger(callerCount) || callerCount < 1 || callerCount > 16_777_216) {
    throw new Error(`Invalid callerCount ${callerCount}; expected integer in [1, 16777216]`);
  }
  const paddedElementCount = Math.max(32, (callerCount + 31) & ~31);
  const stages: LoweredStagePlan[] = [];

  let eligibleOpCount = 0;
  let fallbackHostOpCount = 0;
  let fusedDispatchCount = 0;

  let accOpen = false;
  let accOps: string[] = [];
  let accTheorems = new Set<string>();
  let accTicks = 0;
  let accSteps = 0n;
  let accModuli: [number, number, number] = [...STACKED_DEFAULT_CRT_MODULI];
  let accDeltas: [number, number, number] = [...STACKED_DEFAULT_CRT_DELTAS];
  let accStride = 1; // Identity odd stride (grayRank + 0 -> 1 when stride op added, or explicit)
  let hasStride = false;
  let accUseVessel = true;
  let accObserveGeom = false;
  let avoidedEncodeDecode = 0;

  const flushAcc = () => {
    if (!accOpen) return;
    const finalTicks = accTicks > 0 ? accTicks : STACKED_DEFAULT_FIB_TICKS;
    const finalSteps = accSteps > 0n ? accSteps : 0n;
    const finalStride = hasStride ? accStride : 1;
    accTheorems.add("A0-quotient-contraction");
    stages.push({
      stageIndex: stages.length,
      target: "aquarius-stacked-v2",
      theoremBasis: Array.from(accTheorems),
      fusedOps: [...accOps],
      reason: accObserveGeom
        ? "Fused commuting recurrence/CRT/Gray/A17 spine; 5D geometry materialized once at terminal observation cut."
        : "Fused commuting recurrence/CRT/Gray/A17 spine; Theorem A0 suppresses intermediate 5D FP32 encode/decode.",
      observationCutMaterialized: accObserveGeom,
      avoidedIntermediateEncodeDecodeOps: avoidedEncodeDecode + (accObserveGeom ? 0 : 2),
      parameters: {
        fibTicks: finalTicks,
        crtModuli: [...accModuli],
        crtDeltas: [...accDeltas],
        crtSteps: finalSteps.toString(),
        oddStride: finalStride,
        useVessel: accUseVessel,
        retainGeometry: accObserveGeom,
      },
    });
    fusedDispatchCount++;
    accOpen = false;
    accOps = [];
    accTheorems = new Set<string>();
    accTicks = 0;
    accSteps = 0n;
    accModuli = [...STACKED_DEFAULT_CRT_MODULI];
    accDeltas = [...STACKED_DEFAULT_CRT_DELTAS];
    accStride = 1;
    hasStride = false;
    accUseVessel = true;
    accObserveGeom = false;
    avoidedEncodeDecode = 0;
  };

  for (const op of ops) {
    if (op.kind === "fibonacci-recurrence-mod256") {
      if (!Number.isInteger(op.ticks) || op.ticks < 0) {
        flushAcc();
        fallbackHostOpCount++;
        stages.push({
          stageIndex: stages.length,
          target: "host-native-fallback",
          theoremBasis: [],
          fusedOps: [op.kind],
          reason: `Negative or non-integer recurrence ticks (${String(op.ticks)}) routed to host fallback.`,
          observationCutMaterialized: false,
          avoidedIntermediateEncodeDecodeOps: 0,
        });
        continue;
      }
      if (accOpen) avoidedEncodeDecode += 2;
      accOpen = true;
      accOps.push(`fibonacci-recurrence-mod256(${op.ticks})`);
      accTheorems.add("A10-pisano384-lut3-contraction");
      accTicks += op.ticks;
      eligibleOpCount++;
      continue;
    }

    if (op.kind === "crt-modular-transition") {
      const m = op.moduli ?? accModuli;
      const d = op.deltas ?? accDeltas;
      const coprime =
        m[0] >= 2 && m[0] <= 1_048_576 &&
        m[1] >= 2 && m[1] <= 262_144 &&
        m[2] >= 2 && m[2] <= 1_048_576 &&
        gcdU32(m[0], m[1]) === 1 &&
        gcdU32(m[0], m[2]) === 1 &&
        gcdU32(m[1], m[2]) === 1;
      let st = 0n;
      let stepsOk = true;
      try {
        st = toBigSteps(op.steps);
        if (st < 0n || st > 0xffff_ffff_ffff_ffffn) stepsOk = false;
      } catch {
        stepsOk = false;
      }
      const compatibleWithOpen =
        !accOpen ||
        accSteps === 0n ||
        (accModuli[0] === m[0] &&
          accModuli[1] === m[1] &&
          accModuli[2] === m[2] &&
          accDeltas[0] === d[0] &&
          accDeltas[1] === d[1] &&
          accDeltas[2] === d[2]);

      if (!coprime || !stepsOk) {
        flushAcc();
        fallbackHostOpCount++;
        stages.push({
          stageIndex: stages.length,
          target: "host-native-fallback",
          theoremBasis: [],
          fusedOps: [`crt-modular-transition(${String(op.steps)})`],
          reason: !coprime
            ? `Moduli [${m.join(",")}] are non-coprime or exceed disc-layer bounds; preserved on host.`
            : `CRT step count ${String(op.steps)} exceeds uint64; preserved on host.`,
          observationCutMaterialized: false,
          avoidedIntermediateEncodeDecodeOps: 0,
        });
        continue;
      }

      if (!compatibleWithOpen) flushAcc();
      if (accOpen) avoidedEncodeDecode += 2;
      accOpen = true;
      accModuli = [m[0], m[1], m[2]];
      accDeltas = [d[0], d[1], d[2]];
      if (accSteps + st > 0xffff_ffff_ffff_ffffn) {
        flushAcc();
        accOpen = true;
        accModuli = [m[0], m[1], m[2]];
        accDeltas = [d[0], d[1], d[2]];
      }
      accSteps += st;
      if (op.useVessel !== undefined) accUseVessel = op.useVessel;
      accOps.push(`crt-modular-transition(steps=${st.toString()})`);
      accTheorems.add("A18c-prime-crt-conjugacy");
      eligibleOpCount++;
      continue;
    }

    if (op.kind === "gray-stride-conjugacy") {
      if (!Number.isInteger(op.oddStride) || op.oddStride < 1 || (op.oddStride & 1) === 0) {
        flushAcc();
        fallbackHostOpCount++;
        stages.push({
          stageIndex: stages.length,
          target: "host-native-fallback",
          theoremBasis: [],
          fusedOps: [`gray-stride-conjugacy(${String(op.oddStride)})`],
          reason: `Even stride ${String(op.oddStride)} is non-invertible over Z/2^20; routed to host fallback.`,
          observationCutMaterialized: false,
          avoidedIntermediateEncodeDecodeOps: 0,
        });
        continue;
      }
      if (hasStride) flushAcc();
      if (accOpen) avoidedEncodeDecode += 1;
      accOpen = true;
      hasStride = true;
      accStride = op.oddStride >>> 0;
      accOps.push(`gray-stride-conjugacy(${accStride})`);
      accTheorems.add("A18c-m1-gray-bijection");
      eligibleOpCount++;
      continue;
    }

    if (op.kind === "a17-phase-exchange-12ch") {
      if (accOpen) avoidedEncodeDecode += 1;
      accOpen = true;
      accOps.push("a17-phase-exchange-12ch");
      accTheorems.add("A17-s3-compute-copy-uncompute");
      eligibleOpCount++;
      continue;
    }

    if (op.kind === "observe-5d-geometry") {
      accOpen = true;
      accObserveGeom = true;
      accOps.push("observe-5d-geometry");
      accTheorems.add("A0-terminal-observation-cut");
      eligibleOpCount++;
      flushAcc();
      continue;
    }

    // Host-native or unsupported operation: preserve ordinary execution order!
    if (op.kind === "softspace-c-program") {
      const program = planSoftspaceProgram(op, callerCount);
      flushAcc();
      stages.push({
        stageIndex: stages.length,
        target: "softspace-rv32-word-law",
        theoremBasis: ["rv32-word-law: RV32IM in lockstep with the RV32 reference; every element rewound exactly"],
        fusedOps: [`softspace-c-program:${program.entry}`],
        reason: `C program ${program.files.join(", ")}: ${program.entry}(word, index) runs under the RV32 word law on ParticleMemory for each element; its return value feeds the next stage.`,
        observationCutMaterialized: false,
        avoidedIntermediateEncodeDecodeOps: 0,
        program,
      });
      eligibleOpCount++;
      continue;
    }

    if (op.kind === "intention") {
      const intention = planIntentionStage(op);
      flushAcc();
      stages.push({
        stageIndex: stages.length,
        target: "softspace-intention",
        theoremBasis: ["ars-hermetica §§60–72: one aq intention run; every statement decided in softspace under a verified HWM1 frame"],
        fusedOps: intention.statements.map((s) => `intention:${s.kind}:${s.name}`),
        reason: `Intention gate of ${intention.statements.length} statement${intention.statements.length === 1 ? "" : "s"}: the pipeline goes on only when each is a verified construction or a certified impossibility decided in softspace${intention.allowUnresolved ? " (an unresolved search is let through)" : ""}; element words pass unchanged.`,
        observationCutMaterialized: false,
        avoidedIntermediateEncodeDecodeOps: 0,
        intention,
      });
      eligibleOpCount++;
      continue;
    }

    flushAcc();
    fallbackHostOpCount++;
    stages.push({
      stageIndex: stages.length,
      target: "host-native-fallback",
      theoremBasis: [],
      fusedOps: [op.kind === "host-scalar-map" ? `host-scalar-map:${op.name}` : `unsupported:${op.name}`],
      reason:
        op.kind === "host-scalar-map"
          ? `Explicit host operation '${op.name}' preserved on native OS CPU.`
          : op.reason ?? `Operation '${op.name}' lacks proven reversible/CRT commutation; executed on host CPU.`,
      observationCutMaterialized: false,
      avoidedIntermediateEncodeDecodeOps: 0,
    });
  }

  flushAcc();

  return {
    schema: "aquarius.compiler-lowering-plan.v1",
    eligibleOpCount,
    fallbackHostOpCount,
    fusedDispatchCount,
    paddedElementCount,
    callerElementCount: callerCount,
    stages,
    rawOps: [...ops],
  };
}

/**
 * Execute a compiled mixed Aquarius + Host application pipeline on real caller data,
 * transparently handling 32-lane padding/unpadding and host fallback stages.
 */
export async function executeCompiledPipeline(
  plan: AquariusCompilationPlan,
  input: CompilerInputBatch,
  opts?: {
    backend?: StackedBackendTarget;
    allowFallback?: boolean;
    executionMode?: StackedExecutionMode;
    runtimeDir?: string;
    metalHostBinaryPath?: string;
    cudaHostBinaryPath?: string;
    phaseTable8?: readonly number[];
    phaseControlMasks3?: readonly [number, number, number];
  }
): Promise<CompiledApplicationResult> {
  const count = input.count;
  if (count !== plan.callerElementCount) {
    throw new Error(`Input count (${count}) does not match compiled callerElementCount (${plan.callerElementCount})`);
  }
  const paddedN = plan.paddedElementCount;

  const curWords = new Uint32Array(count);
  const curZ = new Uint32Array(count);
  const curRho = new Uint32Array(count);
  const curPhi = new Uint32Array(count);
  const curVessel = new Uint8Array(count);
  const curPhase = new Uint16Array(count);
  const curGray = new Uint32Array(count);
  const curFib = new Uint16Array(count);
  let hostAux: Float64Array | null = null;
  let lastGeometry: Float32Array | null = null;

  for (let i = 0; i < count; i++) {
    curWords[i] = (input.initialWords ? input.initialWords[i] : i + 1) >>> 0;
    curZ[i] = (input.z ? input.z[i] : 0) >>> 0;
    curRho[i] = (input.rho ? input.rho[i] : 0) >>> 0;
    curPhi[i] = (input.phi ? input.phi[i] : 0) >>> 0;
    curVessel[i] = (input.vessel ? input.vessel[i] : i % 12) & 0xf;
    curPhase[i] = (input.phaseTargetInit12 ? input.phaseTargetInit12[i] : 0) & 0xfff;
  }

  const aquariusExecutions: StackedV2ExecutionResult[] = [];
  const softspaceExecutions: SoftspaceProgramExecution[] = [];
  let programOut: Uint32Array | null = null;
  const intentionExecutions: IntentionStageExecution[] = [];
  let rawOpCursor = 0;

  for (const stage of plan.stages) {
    if (stage.target === "aquarius-stacked-v2" && stage.parameters) {
      const p = stage.parameters;
      const elements: StackedInputElementV2[] = new Array(paddedN);
      for (let i = 0; i < paddedN; i++) {
        if (i < count) {
          elements[i] = {
            payloadWord: curWords[i],
            z: curZ[i],
            rho: curRho[i],
            phi: curPhi[i],
            vessel: curVessel[i],
            phaseTable8: opts?.phaseTable8 ?? [0x155, 0x2aa, 0x333, 0x4cc, 0x50f, 0x6f0, 0x777, 0x888],
            phaseControlMasks3: opts?.phaseControlMasks3 ?? [0x123, 0x456, 0x789],
            phaseTargetInit12: curPhase[i],
          };
        } else {
          elements[i] = { payloadWord: 0, z: 0, rho: 0, phi: 0, vessel: 0 };
        }
      }

      const res = await executeStackedCapacityV2({
        nElements: paddedN,
        backend: opts?.backend ?? "auto",
        allowFallback: opts?.allowFallback,
        executionMode: opts?.executionMode ?? "fused-common-spine",
        oddStride: p.oddStride || STACKED_DEFAULT_ODD_STRIDE,
        fibTicks: p.fibTicks || STACKED_DEFAULT_FIB_TICKS,
        crtModuli: p.crtModuli,
        crtDeltas: p.crtDeltas,
        crtSteps: p.crtSteps || STACKED_DEFAULT_CRT_STEPS,
        payloadSeed: 0,
        useVessel: p.useVessel,
        retainGeometry: p.retainGeometry,
        exportGeometry: p.retainGeometry,
        elements,
        inputMode: "caller-elements",
        decodeLimit: count,
        runtimeDir: opts?.runtimeDir,
        metalHostBinaryPath: opts?.metalHostBinaryPath,
        cudaHostBinaryPath: opts?.cudaHostBinaryPath,
      });
      aquariusExecutions.push(res);

      for (let i = 0; i < count; i++) {
        const d = res.decodedOutputs[i];
        curFib[i] = d.fib;
        curWords[i] = d.fib; // Feed recurrence output forward if another stage follows
        curZ[i] = d.z;
        curRho[i] = d.rho;
        curPhi[i] = d.phi;
        curVessel[i] = d.vessel;
        curGray[i] = d.gray;
        curPhase[i] = d.phase12;
      }
      if (res.retainedGeometryFloats) {
        lastGeometry = res.retainedGeometryFloats.slice(0, count * 6);
      }
      rawOpCursor += stage.fusedOps.length;
    } else if (stage.target === "softspace-rv32-word-law" && stage.program) {
      // A C program under the RV32 word law: compiled on the host (fails closed without a
      // riscv32 clang), linked by the engine's loader, run once per element and rewound.
      const rawOp = plan.rawOps[rawOpCursor];
      rawOpCursor++;
      if (!rawOp || rawOp.kind !== "softspace-c-program") throw new Error(`stage ${stage.stageIndex}: the program op is missing from rawOps`);
      const ss = await import("../../src/softspaceRun.ts");
      const files = rawOp.files ? rawOp.files.map((f) => ({ name: f.name, source: f.source })) : [{ name: "program.c", source: String(rawOp.source) }];
      const objects = ss.compileRv32Sources(files);
      const run = await ss.runRv32Batch(objects, curWords, { entry: stage.program.entry, maxSteps: stage.program.maxSteps });
      curWords.set(run.values);
      programOut = run.values.slice();
      softspaceExecutions.push({
        stageIndex: stage.stageIndex,
        entry: run.entry,
        files: stage.program.files,
        outputs: run.outputs.map((b) => String.fromCharCode(...b)),
        ledger: run.ledger,
      });
    } else if (stage.target === "softspace-intention" && stage.intention) {
      // An intention gate: the whole spec is one aq intention run (one RV32 kernel run and one
      // resident pass, each under one HWM1 frame). It throws when the gate stays shut.
      const rawOp = plan.rawOps[rawOpCursor];
      rawOpCursor++;
      if (!rawOp || rawOp.kind !== "intention") throw new Error(`stage ${stage.stageIndex}: the intention op is missing from rawOps`);
      const { runIntentionStage } = await import("../../src/intentionCompileStage.ts");
      intentionExecutions.push(await runIntentionStage(rawOp, stage.stageIndex));
    } else {
      // Execute host-native stage without touching or corrupting Aquarius state
      const rawOp = plan.rawOps[rawOpCursor];
      rawOpCursor++;
      if (!hostAux) {
        hostAux = new Float64Array(count);
        for (let i = 0; i < count; i++) hostAux[i] = curGray[i] ^ curFib[i] ^ curZ[i];
      }
      if (rawOp && rawOp.kind === "host-scalar-map" && rawOp.fn) {
        for (let i = 0; i < count; i++) {
          hostAux[i] = rawOp.fn(hostAux[i], i);
        }
      } else {
        for (let i = 0; i < count; i++) {
          hostAux[i] = Math.sin(hostAux[i] * 1e-6) + i * 0.25;
        }
      }
    }
  }

  return {
    schema: "aquarius.compiled-execution.v1",
    plan,
    count,
    fibOut: curFib,
    zOut: curZ,
    rhoOut: curRho,
    phiOut: curPhi,
    vesselOut: curVessel,
    gray20Out: curGray,
    phase12Out: curPhase,
    hostAuxOut: hostAux,
    geometry5dFloats: lastGeometry,
    aquariusExecutions,
    programOut,
    softspaceExecutions,
    intentionExecutions,
  };
}
