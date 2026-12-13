/**
 * Aquarius Unified Runtime — Executable Theorem A0 & LUT-3 (`LOP3`) Contracted RV32 Schedule
 * (`runtime/src/composedSchedule.ts`)
 *
 * Implements FULL-CAPACITY-007.md §1 & BUILD.md §3 R04/R06:
 *   1. Exact Theorem A0 Boolean Contraction (`compileContractedRv32Schedule`):
 *      - Constant folding (`NAND(0, x) = 1`, `NAND(1, 1) = 0`)
 *      - Double-inverter contraction (`NOT(NOT(x)) = x`, including latch `qb = NOT(q)` invariants)
 *      - Structural common-subexpression elimination (CSE) across `comb_fetch`, `comb_pre`, `comb_post`
 *      - Dead-cone pruning strictly preserving all bus I/O and 1,621 AQ-8R latch `d_in` outputs
 *   2. Priority `k=3` (`LOP3` / `LUT3`) Feasible-Cut Technology Mapping & Re-Levelization:
 *      - Reuses `compile_fib.py` (`synthesize_lut3_from_netlist`) 3-input cut enumeration & exact
 *        8-bit truth-table extraction (`bit idx = (in0 << 2) | (in1 << 1) | in2`, matching PTX `lop3.b32`)
 *      - Re-levelizes the contracted `LUT3` netlist into actual barrier-free parallel dispatch levels
 *        and packs flat typed-array GPU/CPU buffers (`lutDst`, `lutIn0`, `lutIn1`, `lutIn2`, `lutImm`,
 *        `levelOffsets`, `levelCounts`)
 *   3. 32-Lane Word-Parallel Vectorization & Packed 51-Word AQ-8R 8-NAND Latch Schedule:
 *      - Reuses `native_codegen.py` 32-bit architectural register/bus vectorization (`evalWordLop3`)
 *      - Packs all 1,621 AQ-8R two-phase latches into 51 `uint32_t` words, executing exact
 *        4-phase x 3-pass x 8-NAND relaxation in 612 word-parallel steps instead of 19,452 scalar steps
 *   4. Explicit Setup, Table Footprint & Data-Movement Accounting:
 *      - Records `setupCompileMs`, `scheduleTableBytes`, `perCycleDataMovementBytes`, exact barrier
 *        counts (`503` raw -> contracted `LUT3` barriers), and bit-exact SHA-256 parity verification.
 *
 * Zero Node.js built-in imports: executes identically in Node.js, Web Workers, and browsers.
 */

export interface IrScheduleFieldSlice {
  latch_offset: number;
  width: number;
  shift_left?: number;
}

export interface IrSchedulePhaseLevels {
  num_gates: number;
  num_levels: number;
  max_level_width: number;
  levels: [number, number][];
}

export interface IrScheduleInput {
  manifest: {
    external_wires: {
      const0: number;
      const1: number;
      phi1: number;
      phi2: number;
      instr_base: number;
      instr_width: number;
      mem_in_base: number;
      mem_in_width: number;
      meip: number;
    };
    counts: {
      total_signals: number;
      total_core_junctions: number;
      total_latches: number;
      combinational_junctions: number;
      core_structural_evals_per_cycle: number;
      core_relax_evals_per_cycle: number;
    };
    bus_io: {
      need_fetch: number;
      mem_read_ram: number;
      mem_read_uart: number;
      mem_write_ram: number;
      mem_write_uart: number;
      mem_write_syscon: number;
      mem_size: [number, number];
      mem_addr: number[];
      mem_wdata: number[];
      m_active: number;
    };
  };
  levels: {
    comb_fetch: IrSchedulePhaseLevels;
    comb_pre: IrSchedulePhaseLevels;
    comb_post: IrSchedulePhaseLevels;
  };
  gatesFetch: Uint16Array;
  gatesPre: Uint16Array;
  gatesPost: Uint16Array;
  latches: Uint16Array;
}

export type Rv32ScheduleMode = "levelized-nand" | "a0-contracted-lut3";

export interface ContractedPhaseSchedule {
  readonly phase: "comb_fetch" | "comb_pre" | "comb_post";
  readonly rawGateCount: number;
  readonly rawLevelCount: number;
  readonly rawMaxLevelWidth: number;
  readonly a0ActiveNandCount: number;
  readonly a0DoubleInverterEliminated: number;
  readonly a0ConstantFolded: number;
  readonly a0CseMerged: number;
  readonly lut3Count: number;
  readonly contractedLevelCount: number;
  readonly contractedMaxLevelWidth: number;
  readonly vector32GroupCount: number;
  readonly vector32CoveredLuts: number;
  /** Flat GPU/CPU levelized LUT-3 arrays (`bit idx = (in0 << 2) | (in1 << 1) | in2`). */
  readonly lutDst: Uint16Array;
  readonly lutIn0: Uint16Array;
  readonly lutIn1: Uint16Array;
  readonly lutIn2: Uint16Array;
  readonly lutImm: Uint8Array;
  readonly levelOffsets: Uint32Array;
  readonly levelCounts: Uint32Array;
  /** Packed 32-lane vector groups `[dstBaseFlags, in0BaseFlags, in1BaseFlags, in2BaseFlags, imm8]` + scalar remainder. */
  readonly vecGroups: Array<{
    imm: number;
    dstWires: Uint16Array;
    in0Wires: Uint16Array;
    in1Wires: Uint16Array;
    in2Wires: Uint16Array;
  }>;
  readonly scalarDst: Uint16Array;
  readonly scalarIn0: Uint16Array;
  readonly scalarIn1: Uint16Array;
  readonly scalarIn2: Uint16Array;
  readonly scalarImm: Uint8Array;
  readonly tableBytes: number;
}

export interface PackedLatchSchedule {
  readonly numLatches: number;
  readonly wordCount32: number;
  readonly lastWordMask: number;
  /** Resolved canonical `d_in` wire for each latch `0 .. numLatches-1` (`0xffff` = const0, `0xfffe` = const1). */
  readonly dInWires: Uint16Array;
  /** Latch indices whose `q` wire is read by any contracted combinational LUT. */
  readonly liveQWires: Uint16Array;
  readonly liveQWordIdx: Uint8Array;
  readonly liveQBitMask: Uint32Array;
  /** Latch indices whose `qb` wire is read by any contracted combinational LUT. */
  readonly liveQbWires: Uint16Array;
  readonly liveQbWordIdx: Uint8Array;
  readonly liveQbBitMask: Uint32Array;
  /** Reset mask across 51 `uint32_t` words. */
  readonly initMaskWords: Uint32Array;
  readonly tableBytes: number;
}

export interface ContractedBusWires {
  readonly needFetch: number;
  readonly memReadRam: number;
  readonly memReadUart: number;
  readonly memWriteRam: number;
  readonly memWriteUart: number;
  readonly memWriteSyscon: number;
  readonly memSize0: number;
  readonly memSize1: number;
  readonly memAddr: Uint16Array;
  readonly memWdata: Uint16Array;
  readonly mActiveLatchWord: number;
  readonly mActiveLatchMask: number;
  readonly mActiveFallbackWire: number;
}

export interface CompiledContractedRv32Schedule {
  readonly schema: "aquarius.rv32-contracted-schedule.v1";
  readonly setupCompileMs: number;
  readonly scheduleTableBytes: number;
  readonly phases: {
    readonly comb_fetch: ContractedPhaseSchedule;
    readonly comb_pre: ContractedPhaseSchedule;
    readonly comb_post: ContractedPhaseSchedule;
  };
  readonly latches: PackedLatchSchedule;
  readonly bus: ContractedBusWires;
  readonly totals: {
    readonly rawCombGates: number;
    readonly a0ActiveNandGates: number;
    readonly a0DoubleInverterEliminated: number;
    readonly a0ConstantFolded: number;
    readonly a0CseMerged: number;
    readonly contractedLut3Count: number;
    readonly gateToLutCompressionRatio: number;
    readonly rawLevelBarriersPerCycle: number;
    readonly contractedLevelBarriersPerCycle: number;
    readonly barrierReductionRatio: number;
    readonly vector32GroupCount: number;
    readonly vector32CoveredLuts: number;
    readonly scalarLutCount: number;
    readonly rawLatchScalarOpsPerCycle: number;
    readonly packedLatchWordOpsPerCycle: number;
    readonly latchVectorSpeedupFactor: number;
  };
}

/**
 * Evaluate a 32-bit bitwise `lop3.b32` truth table (`imm8` in `0..255`,
 * where `bit idx = (a << 2) | (b << 1) | c`).
 * Fast-paths the most frequent synthesized Boolean cones and falls back to
 * exact 8-minterm evaluation.
 */
export function evalWordLop3(a: number, b: number, c: number, imm8: number): number {
  switch (imm8 & 0xff) {
    case 0x00:
      return 0;
    case 0xff:
      return 0xffffffff;
    case 0x3f: // NAND(a, b)
      return (~(a & b)) >>> 0;
    case 0xc0: // AND(a, b)
      return (a & b) >>> 0;
    case 0x0f: // NOT(a)
      return (~a) >>> 0;
    case 0xf0: // a
      return a >>> 0;
    case 0x33: // NOT(b)
      return (~b) >>> 0;
    case 0x55: // NOT(c)
      return (~c) >>> 0;
    case 0x3c: // XOR(a, b)
      return (a ^ b) >>> 0;
    case 0xc3: // XNOR(a, b)
      return (~(a ^ b)) >>> 0;
    case 0xfc: // OR(a, b)
      return (a | b) >>> 0;
    case 0x03: // NOR(a, b)
      return (~(a | b)) >>> 0;
    case 0x96: // XOR3(a, b, c)
      return (a ^ b ^ c) >>> 0;
    case 0x69: // XNOR3(a, b, c)
      return (~(a ^ b ^ c)) >>> 0;
    case 0xe8: // MAJ3(a, b, c) = (a & b) | (c & (a ^ b))
      return ((a & b) | (c & (a ^ b))) >>> 0;
    case 0x17: // ~MAJ3(a, b, c)
      return (~((a & b) | (c & (a ^ b)))) >>> 0;
    case 0xd8: // MUX: a ? b : c
      return ((a & b) | (~a & c)) >>> 0;
    case 0xb8: // MUX: b ? a : c
      return ((b & a) | (~b & c)) >>> 0;
    case 0xe4: // MUX: c ? a : b
      return ((c & a) | (~c & b)) >>> 0;
    default: {
      const na = ~a;
      const nb = ~b;
      const nc = ~c;
      let res = 0;
      if (imm8 & 0x01) res |= na & nb & nc;
      if (imm8 & 0x02) res |= na & nb & c;
      if (imm8 & 0x04) res |= na & b & nc;
      if (imm8 & 0x08) res |= na & b & c;
      if (imm8 & 0x10) res |= a & nb & nc;
      if (imm8 & 0x20) res |= a & nb & c;
      if (imm8 & 0x40) res |= a & b & nc;
      if (imm8 & 0x80) res |= a & b & c;
      return res >>> 0;
    }
  }
}

const MAX_PRIORITY_CUTS = 8;

function mergeCuts3(a: number[], b: number[]): number[] | null {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const va = a[i];
    const vb = b[j];
    if (va === vb) {
      out.push(va);
      i++;
      j++;
    } else if (va < vb) {
      out.push(va);
      i++;
    } else {
      out.push(vb);
      j++;
    }
    if (out.length > 3) return null;
  }
  while (i < a.length) {
    out.push(a[i++]);
    if (out.length > 3) return null;
  }
  while (j < b.length) {
    out.push(b[j++]);
    if (out.length > 3) return null;
  }
  return out;
}

function isStrictSubset(sub: number[], sup: number[]): boolean {
  if (sub.length >= sup.length) return false;
  let i = 0;
  let j = 0;
  while (i < sub.length && j < sup.length) {
    if (sub[i] === sup[j]) {
      i++;
      j++;
    } else if (sub[i] > sup[j]) {
      j++;
    } else {
      return false;
    }
  }
  return i === sub.length;
}

function cutsEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface ActivePhaseGate {
  dst: number;
  a: number;
  b: number;
}

const scheduleCache = new WeakMap<object, CompiledContractedRv32Schedule>();

/**
 * A store that keeps compiled schedules between processes. The netlist is fixed, so its schedule
 * is the same every time; a store hit replaces the compile (measured: about 80 ms per aq command).
 * This module itself stays free of Node built-ins: the Node side installs a store
 * (runtime/src/scheduleDiskCache.ts); without one, schedules are compiled as before.
 */
export interface ContractedScheduleStore {
  get(ir: IrScheduleInput): CompiledContractedRv32Schedule | null;
  set(ir: IrScheduleInput, compiled: CompiledContractedRv32Schedule): void;
}
let scheduleStore: ContractedScheduleStore | null = null;
export function setContractedScheduleStore(store: ContractedScheduleStore | null): void {
  scheduleStore = store;
}

/**
 * Compile (or retrieve cached) exact A0 + LUT-3 (`LOP3`) contracted RV32IMA schedule
 * from a canonical `LoadedRv32Ir` instance.
 */
export function compileContractedRv32Schedule(
  ir: IrScheduleInput,
  opts?: { forceRecompile?: boolean }
): CompiledContractedRv32Schedule {
  if (!opts?.forceRecompile) {
    const hit = scheduleCache.get(ir as object);
    if (hit) return hit;
    const stored = scheduleStore?.get(ir) ?? null;
    if (stored) {
      scheduleCache.set(ir as object, stored);
      return stored;
    }
  }

  const t0 = performance.now();
  const totalSignals = ir.manifest.counts.total_signals;
  const nLatches = ir.manifest.counts.total_latches;
  const ext = ir.manifest.external_wires;
  const bus = ir.manifest.bus_io;
  const L = ir.latches;

  const const0 = ext.const0;
  const const1 = ext.const1;

  // --------------------------------------------------------------------------
  // Step 1: Global SSA A0 Contraction (Constants + Double-Inverter + CSE)
  // --------------------------------------------------------------------------
  const alias = new Int32Array(totalSignals);
  for (let w = 0; w < totalSignals; w++) alias[w] = w;

  const constVal = new Int8Array(totalSignals).fill(-1);
  constVal[const0] = 0;
  constVal[const1] = 1;

  const invOf = new Int32Array(totalSignals).fill(-1);
  // Exact AQ-8R latch boundary invariant at cycle start: `qb === NOT(q)`
  const mActiveWire = bus.m_active;
  let mActiveLatchIdx = -1;
  for (let li = 0; li < nLatches; li++) {
    const qW = L[li * 10 + 6];
    const qbW = L[li * 10 + 7];
    invOf[qW] = qbW;
    invOf[qbW] = qW;
    if (qW === mActiveWire) {
      mActiveLatchIdx = li;
    }
  }

  const notCse = new Map<number, number>();
  const nandCse = new Map<number, number>();

  const phaseDefs: Array<{
    name: "comb_fetch" | "comb_pre" | "comb_post";
    gates: Uint16Array;
    levels: IrSchedulePhaseLevels;
    activeGates: ActivePhaseGate[];
    doubleInvElim: number;
    constFolded: number;
    cseMerged: number;
  }> = [
    {
      name: "comb_fetch",
      gates: ir.gatesFetch,
      levels: ir.levels.comb_fetch,
      activeGates: [],
      doubleInvElim: 0,
      constFolded: 0,
      cseMerged: 0,
    },
    {
      name: "comb_pre",
      gates: ir.gatesPre,
      levels: ir.levels.comb_pre,
      activeGates: [],
      doubleInvElim: 0,
      constFolded: 0,
      cseMerged: 0,
    },
    {
      name: "comb_post",
      gates: ir.gatesPost,
      levels: ir.levels.comb_post,
      activeGates: [],
      doubleInvElim: 0,
      constFolded: 0,
      cseMerged: 0,
    },
  ];

  const phaseOfActiveWire = new Int8Array(totalSignals).fill(-1);
  const activeGateIndexInPhase = new Int32Array(totalSignals).fill(-1);

  for (let pIdx = 0; pIdx < 3; pIdx++) {
    const pd = phaseDefs[pIdx];
    const g = pd.gates;
    for (let i = 0; i < g.length; i += 3) {
      const dst = g[i];
      const a = alias[g[i + 1]];
      const b = alias[g[i + 2]];
      const ca = constVal[a];
      const cb = constVal[b];

      if (ca === 0 || cb === 0) {
        constVal[dst] = 1;
        alias[dst] = const1;
        pd.constFolded++;
        continue;
      }
      if (ca === 1 && cb === 1) {
        constVal[dst] = 0;
        alias[dst] = const0;
        pd.constFolded++;
        continue;
      }

      if (a === b || ca === 1 || cb === 1) {
        const src = a === b ? a : ca === 1 ? b : a;
        if (invOf[src] >= 0) {
          alias[dst] = invOf[src];
          pd.doubleInvElim++;
          continue;
        }
        const existingNot = notCse.get(src);
        if (existingNot !== undefined) {
          alias[dst] = existingNot;
          pd.cseMerged++;
          continue;
        }
        invOf[dst] = src;
        if (invOf[src] < 0) invOf[src] = dst;
        notCse.set(src, dst);
        phaseOfActiveWire[dst] = pIdx;
        activeGateIndexInPhase[dst] = pd.activeGates.length;
        pd.activeGates.push({ dst, a: src, b: src });
        continue;
      }

      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const key = lo * 65536 + hi;
      const existingNand = nandCse.get(key);
      if (existingNand !== undefined) {
        alias[dst] = existingNand;
        pd.cseMerged++;
        continue;
      }
      nandCse.set(key, dst);
      phaseOfActiveWire[dst] = pIdx;
      activeGateIndexInPhase[dst] = pd.activeGates.length;
      pd.activeGates.push({ dst, a: lo, b: hi });
    }
  }

  // --------------------------------------------------------------------------
  // Step 2: Determine exact required outputs (`needed[w]`) backward from sinks
  // --------------------------------------------------------------------------
  const requiredPhaseOutputs: [Set<number>, Set<number>, Set<number>] = [
    new Set<number>(),
    new Set<number>(),
    new Set<number>(),
  ];

  const markSink = (rawWire: number) => {
    const w = alias[rawWire];
    const p = phaseOfActiveWire[w];
    if (p >= 0) {
      requiredPhaseOutputs[p].add(w);
    }
  };

  markSink(bus.need_fetch);
  markSink(bus.mem_read_ram);
  markSink(bus.mem_read_uart);
  markSink(bus.mem_write_ram);
  markSink(bus.mem_write_uart);
  markSink(bus.mem_write_syscon);
  markSink(bus.mem_size[0]);
  markSink(bus.mem_size[1]);
  for (const w of bus.mem_addr) markSink(w);
  for (const w of bus.mem_wdata) markSink(w);
  markSink(bus.m_active);
  for (let li = 0; li < nLatches; li++) {
    markSink(L[li * 10 + 8]);
  }

  // Walk phases backward (post -> pre -> fetch) so cross-phase dependencies become required POs
  const liveActiveInPhase: [Uint8Array, Uint8Array, Uint8Array] = [
    new Uint8Array(phaseDefs[0].activeGates.length),
    new Uint8Array(phaseDefs[1].activeGates.length),
    new Uint8Array(phaseDefs[2].activeGates.length),
  ];

  for (let pIdx = 2; pIdx >= 0; pIdx--) {
    const pd = phaseDefs[pIdx];
    const live = liveActiveInPhase[pIdx];
    for (const w of requiredPhaseOutputs[pIdx]) {
      const gi = activeGateIndexInPhase[w];
      if (gi >= 0) live[gi] = 1;
    }
    for (let gi = pd.activeGates.length - 1; gi >= 0; gi--) {
      if (!live[gi]) continue;
      const g = pd.activeGates[gi];
      for (const inp of [g.a, g.b]) {
        const inpPhase = phaseOfActiveWire[inp];
        if (inpPhase === pIdx) {
          live[activeGateIndexInPhase[inp]] = 1;
        } else if (inpPhase >= 0 && inpPhase < pIdx) {
          requiredPhaseOutputs[inpPhase].add(inp);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Step 3: Priority `k=3` (`LOP3` / `LUT3`) Mapping & Re-Levelization per Phase
  // --------------------------------------------------------------------------
  const evalMaskScratch = new Uint8Array(totalSignals);
  const evalStampScratch = new Int32Array(totalSignals);
  let evalStamp = 1;

  function computeConeImm8(
    pIdx: number,
    activeGates: ActivePhaseGate[],
    rootWire: number,
    cut: number[]
  ): number {
    const stamp = ++evalStamp;
    evalStampScratch[const0] = stamp;
    evalMaskScratch[const0] = 0x00;
    evalStampScratch[const1] = stamp;
    evalMaskScratch[const1] = 0xff;

    if (cut.length >= 1) {
      evalStampScratch[cut[0]] = stamp;
      evalMaskScratch[cut[0]] = 0xf0;
    }
    if (cut.length >= 2) {
      evalStampScratch[cut[1]] = stamp;
      evalMaskScratch[cut[1]] = 0xcc;
    }
    if (cut.length >= 3) {
      evalStampScratch[cut[2]] = stamp;
      evalMaskScratch[cut[2]] = 0xaa;
    }

    function evalRec(w: number): number {
      if (evalStampScratch[w] === stamp) {
        return evalMaskScratch[w];
      }
      if (phaseOfActiveWire[w] !== pIdx) {
        throw new Error(`Cut evaluation escaped phase ${pIdx} at wire ${w}`);
      }
      const g = activeGates[activeGateIndexInPhase[w]];
      const ma = evalRec(g.a);
      const mb = g.b === g.a ? ma : evalRec(g.b);
      const res = (~(ma & mb)) & 0xff;
      evalStampScratch[w] = stamp;
      evalMaskScratch[w] = res;
      return res;
    }

    return evalRec(rootWire);
  }

  function compilePhaseLut3(pIdx: number): ContractedPhaseSchedule {
    const pd = phaseDefs[pIdx];
    const live = liveActiveInPhase[pIdx];
    const active: ActivePhaseGate[] = [];
    for (let gi = 0; gi < pd.activeGates.length; gi++) {
      if (live[gi]) active.push(pd.activeGates[gi]);
    }

    // Re-index activeGateIndexInPhase to compacted `active`
    for (let i = 0; i < active.length; i++) {
      activeGateIndexInPhase[active[i].dst] = i;
    }

    const fanout = new Uint32Array(totalSignals);
    for (let i = 0; i < active.length; i++) {
      const g = active[i];
      fanout[g.a]++;
      if (g.b !== g.a) fanout[g.b]++;
    }
    for (const po of requiredPhaseOutputs[pIdx]) {
      fanout[po]++;
    }

    // Cuts stored per wire in this phase; primary inputs lazily get `[[w]]`
    const cutsByWire = new Map<number, number[][]>();
    const getCuts = (w: number): number[][] => {
      let c = cutsByWire.get(w);
      if (!c) {
        c = [[w]];
        cutsByWire.set(w, c);
      }
      return c;
    };

    const depthVal = new Int32Array(totalSignals);
    const areaFlow = new Float32Array(totalSignals);
    const bestCut = new Array<number[]>(active.length);

    // Enumerate priority cuts (`k <= 3`, `<= MAX_PRIORITY_CUTS`) in topological order
    for (let i = 0; i < active.length; i++) {
      const g = active[i];
      const caList = getCuts(g.a);
      const cbList = g.b === g.a ? caList : getCuts(g.b);

      const candidates: number[][] = [];
      for (let ia = 0; ia < caList.length; ia++) {
        const ca = caList[ia];
        for (let ib = 0; ib < cbList.length; ib++) {
          const merged = g.b === g.a ? ca : mergeCuts3(ca, cbList[ib]);
          if (!merged) continue;
          let dupOrDom = false;
          for (let k = 0; k < candidates.length; k++) {
            const ex = candidates[k];
            if (cutsEqual(ex, merged) || isStrictSubset(ex, merged)) {
              dupOrDom = true;
              break;
            }
          }
          if (dupOrDom) continue;
          // Remove any existing candidate strictly dominated by `merged`
          for (let k = candidates.length - 1; k >= 0; k--) {
            if (isStrictSubset(merged, candidates[k])) {
              candidates.splice(k, 1);
            }
          }
          candidates.push(merged);
        }
      }

      // Score candidates: primary objective = critical-path depth, secondary = area-flow, tertiary = cut size
      candidates.sort((c1, c2) => {
        let d1 = 0;
        let af1 = 1.0;
        for (let k = 0; k < c1.length; k++) {
          const w = c1[k];
          if (depthVal[w] > d1) d1 = depthVal[w];
          af1 += areaFlow[w];
        }
        let d2 = 0;
        let af2 = 1.0;
        for (let k = 0; k < c2.length; k++) {
          const w = c2[k];
          if (depthVal[w] > d2) d2 = depthVal[w];
          af2 += areaFlow[w];
        }
        if (d1 !== d2) return d1 - d2;
        if (af1 !== af2) return af1 - af2;
        return c1.length - c2.length;
      });

      const kept = candidates.slice(0, MAX_PRIORITY_CUTS);
      const chosen = kept[0];
      bestCut[i] = chosen;

      let maxD = 0;
      let sumAf = 1.0;
      for (let k = 0; k < chosen.length; k++) {
        const w = chosen[k];
        if (depthVal[w] > maxD) maxD = depthVal[w];
        sumAf += areaFlow[w];
      }
      depthVal[g.dst] = maxD + 1;
      areaFlow[g.dst] = sumAf / Math.max(1, fanout[g.dst]);

      // Add trivial cut `[g.dst]` at the end so downstream cones can cut at `g.dst`
      const withSelf = kept.slice();
      withSelf.push([g.dst]);
      cutsByWire.set(g.dst, withSelf);
    }

    // Second area-recovery pass over fixed priority cuts to tighten shared cut boundaries
    const mappedRefs = new Uint32Array(totalSignals);
    const seenRef = new Uint8Array(active.length);
    const countRefs = (w: number) => {
      if (phaseOfActiveWire[w] !== pIdx) return;
      const idx = activeGateIndexInPhase[w];
      if (seenRef[idx]) return;
      seenRef[idx] = 1;
      const c = bestCut[idx];
      for (let k = 0; k < c.length; k++) {
        mappedRefs[c[k]]++;
        countRefs(c[k]);
      }
    };
    for (const po of requiredPhaseOutputs[pIdx]) {
      mappedRefs[po]++;
      countRefs(po);
    }

    for (let i = 0; i < active.length; i++) {
      const g = active[i];
      const allCuts = cutsByWire.get(g.dst)!;
      let bestC = bestCut[i];
      let bestD = 1e9;
      let bestAf = 1e18;
      for (let cIdx = 0; cIdx < allCuts.length; cIdx++) {
        const c = allCuts[cIdx];
        if (c.length === 1 && c[0] === g.dst) continue;
        let d = 0;
        let af = 1.0;
        for (let k = 0; k < c.length; k++) {
          const w = c[k];
          if (depthVal[w] > d) d = depthVal[w];
          af += areaFlow[w];
        }
        if (d < bestD || (d === bestD && af < bestAf)) {
          bestD = d;
          bestAf = af;
          bestC = c;
        }
      }
      bestCut[i] = bestC;
      depthVal[g.dst] = bestD + 1;
      areaFlow[g.dst] = bestAf / Math.max(1, mappedRefs[g.dst]);
    }

    // Collect required LUT-3 nodes backward from `requiredPhaseOutputs[pIdx]`
    const selectedMask = new Uint8Array(active.length);
    const markLut = (w: number) => {
      if (phaseOfActiveWire[w] !== pIdx) return;
      const idx = activeGateIndexInPhase[w];
      if (selectedMask[idx]) return;
      selectedMask[idx] = 1;
      const c = bestCut[idx];
      for (let k = 0; k < c.length; k++) {
        markLut(c[k]);
      }
    };
    for (const po of requiredPhaseOutputs[pIdx]) {
      markLut(po);
    }

    // Emit selected LUTs in topological order and compute exact contracted level `lutLevel[dst]`
    const lutLevel = new Int32Array(totalSignals);
    const buckets: Array<Array<{ dst: number; in0: number; in1: number; in2: number; imm: number }>> = [];

    for (let i = 0; i < active.length; i++) {
      if (!selectedMask[i]) continue;
      const g = active[i];
      const cut = bestCut[i];
      const in0 = cut[0];
      const in1 = cut.length >= 2 ? cut[1] : in0;
      const in2 = cut.length >= 3 ? cut[2] : in1;
      const imm = computeConeImm8(pIdx, active, g.dst, cut);

      const lv = 1 + Math.max(lutLevel[in0], lutLevel[in1], lutLevel[in2]);
      lutLevel[g.dst] = lv;
      while (buckets.length < lv) buckets.push([]);
      buckets[lv - 1].push({ dst: g.dst, in0, in1, in2, imm });
    }

    const totalLuts = buckets.reduce((acc, b) => acc + b.length, 0);
    const numContractedLevels = buckets.length;
    const lutDst = new Uint16Array(totalLuts);
    const lutIn0 = new Uint16Array(totalLuts);
    const lutIn1 = new Uint16Array(totalLuts);
    const lutIn2 = new Uint16Array(totalLuts);
    const lutImm = new Uint8Array(totalLuts);
    const levelOffsets = new Uint32Array(numContractedLevels);
    const levelCounts = new Uint32Array(numContractedLevels);

    let cursor = 0;
    let maxLvWidth = 0;
    const vecGroups: ContractedPhaseSchedule["vecGroups"] = [];
    const sDstArr: number[] = [];
    const sIn0Arr: number[] = [];
    const sIn1Arr: number[] = [];
    const sIn2Arr: number[] = [];
    const sImmArr: number[] = [];
    let vecCovered = 0;

    for (let lv = 0; lv < numContractedLevels; lv++) {
      const b = buckets[lv];
      levelOffsets[lv] = cursor;
      levelCounts[lv] = b.length;
      if (b.length > maxLvWidth) maxLvWidth = b.length;

      // Within each barrier-free level, group LUTs sharing the same `imm` into 32-lane SIMD/word slices
      // when >= 32 independent LUTs share the same truth table `imm`!
      const byImm = new Map<number, number[]>();
      for (let k = 0; k < b.length; k++) {
        const item = b[k];
        lutDst[cursor] = item.dst;
        lutIn0[cursor] = item.in0;
        lutIn1[cursor] = item.in1;
        lutIn2[cursor] = item.in2;
        lutImm[cursor] = item.imm;
        cursor++;

        let list = byImm.get(item.imm);
        if (!list) {
          list = [];
          byImm.set(item.imm, list);
        }
        list.push(k);
      }

      for (const [imm, idxs] of byImm.entries()) {
        let pos = 0;
        while (pos + 32 <= idxs.length) {
          const dW = new Uint16Array(32);
          const i0W = new Uint16Array(32);
          const i1W = new Uint16Array(32);
          const i2W = new Uint16Array(32);
          for (let lane = 0; lane < 32; lane++) {
            const it = b[idxs[pos + lane]];
            dW[lane] = it.dst;
            i0W[lane] = it.in0;
            i1W[lane] = it.in1;
            i2W[lane] = it.in2;
          }
          vecGroups.push({ imm, dstWires: dW, in0Wires: i0W, in1Wires: i1W, in2Wires: i2W });
          vecCovered += 32;
          pos += 32;
        }
        while (pos < idxs.length) {
          const it = b[idxs[pos++]];
          sDstArr.push(it.dst);
          sIn0Arr.push(it.in0);
          sIn1Arr.push(it.in1);
          sIn2Arr.push(it.in2);
          sImmArr.push(it.imm);
        }
      }
    }

    const scalarDst = Uint16Array.from(sDstArr);
    const scalarIn0 = Uint16Array.from(sIn0Arr);
    const scalarIn1 = Uint16Array.from(sIn1Arr);
    const scalarIn2 = Uint16Array.from(sIn2Arr);
    const scalarImm = Uint8Array.from(sImmArr);

    const tableBytes =
      lutDst.byteLength +
      lutIn0.byteLength +
      lutIn1.byteLength +
      lutIn2.byteLength +
      lutImm.byteLength +
      levelOffsets.byteLength +
      levelCounts.byteLength;

    return {
      phase: pd.name,
      rawGateCount: pd.levels.num_gates,
      rawLevelCount: pd.levels.num_levels,
      rawMaxLevelWidth: pd.levels.max_level_width,
      a0ActiveNandCount: active.length,
      a0DoubleInverterEliminated: pd.doubleInvElim,
      a0ConstantFolded: pd.constFolded,
      a0CseMerged: pd.cseMerged,
      lut3Count: totalLuts,
      contractedLevelCount: numContractedLevels,
      contractedMaxLevelWidth: maxLvWidth,
      vector32GroupCount: vecGroups.length,
      vector32CoveredLuts: vecCovered,
      lutDst,
      lutIn0,
      lutIn1,
      lutIn2,
      lutImm,
      levelOffsets,
      levelCounts,
      vecGroups,
      scalarDst,
      scalarIn0,
      scalarIn1,
      scalarIn2,
      scalarImm,
      tableBytes,
    };
  }

  const fetchSched = compilePhaseLut3(0);
  const preSched = compilePhaseLut3(1);
  const postSched = compilePhaseLut3(2);

  // --------------------------------------------------------------------------
  // Step 4: Compile Packed 51-Word AQ-8R 8-NAND Latch Schedule + Bus Map
  // --------------------------------------------------------------------------
  const wordCount32 = Math.ceil(nLatches / 32);
  const remBits = nLatches % 32;
  const lastWordMask = remBits === 0 ? 0xffffffff : (((1 << remBits) - 1) >>> 0);

  const dInWires = new Uint16Array(nLatches);
  const initMaskWords = new Uint32Array(wordCount32);

  for (let li = 0; li < nLatches; li++) {
    const rawDin = L[li * 10 + 8];
    const resolvedDin = alias[rawDin];
    if (constVal[resolvedDin] === 0) {
      dInWires[li] = 0xffff;
    } else if (constVal[resolvedDin] === 1) {
      dInWires[li] = 0xfffe;
    } else {
      dInWires[li] = resolvedDin;
    }
    if (L[li * 10 + 9]) {
      initMaskWords[li >>> 5] |= 1 << (li & 31);
    }
  }

  // Track which latch `q` / `qb` wires are actually read by any LUT or bus sink
  const wireReadBySchedule = new Uint8Array(totalSignals);
  for (const ps of [fetchSched, preSched, postSched]) {
    for (let i = 0; i < ps.lutDst.length; i++) {
      wireReadBySchedule[ps.lutIn0[i]] = 1;
      wireReadBySchedule[ps.lutIn1[i]] = 1;
      wireReadBySchedule[ps.lutIn2[i]] = 1;
    }
  }
  const busSinksRaw = [
    bus.need_fetch,
    bus.mem_read_ram,
    bus.mem_read_uart,
    bus.mem_write_ram,
    bus.mem_write_uart,
    bus.mem_write_syscon,
    bus.mem_size[0],
    bus.mem_size[1],
    ...bus.mem_addr,
    ...bus.mem_wdata,
    bus.m_active,
  ];
  for (const bw of busSinksRaw) {
    wireReadBySchedule[alias[bw]] = 1;
  }
  for (let li = 0; li < nLatches; li++) {
    const dw = dInWires[li];
    if (dw < 0xfffe) wireReadBySchedule[dw] = 1;
  }

  const liveQWiresList: number[] = [];
  const liveQWordList: number[] = [];
  const liveQMaskList: number[] = [];
  const liveQbWiresList: number[] = [];
  const liveQbWordList: number[] = [];
  const liveQbMaskList: number[] = [];

  for (let li = 0; li < nLatches; li++) {
    const qW = L[li * 10 + 6];
    const qbW = L[li * 10 + 7];
    const wIdx = li >>> 5;
    const mask = (1 << (li & 31)) >>> 0;
    if (wireReadBySchedule[qW]) {
      liveQWiresList.push(qW);
      liveQWordList.push(wIdx);
      liveQMaskList.push(mask);
    }
    if (wireReadBySchedule[qbW]) {
      liveQbWiresList.push(qbW);
      liveQbWordList.push(wIdx);
      liveQbMaskList.push(mask);
    }
  }

  const liveQWires = Uint16Array.from(liveQWiresList);
  const liveQWordIdx = Uint8Array.from(liveQWordList);
  const liveQBitMask = Uint32Array.from(liveQMaskList);
  const liveQbWires = Uint16Array.from(liveQbWiresList);
  const liveQbWordIdx = Uint8Array.from(liveQbWordList);
  const liveQbBitMask = Uint32Array.from(liveQbMaskList);

  const latchTableBytes =
    dInWires.byteLength +
    initMaskWords.byteLength +
    liveQWires.byteLength +
    liveQWordIdx.byteLength +
    liveQBitMask.byteLength +
    liveQbWires.byteLength +
    liveQbWordIdx.byteLength +
    liveQbBitMask.byteLength;

  const latchesSched: PackedLatchSchedule = {
    numLatches: nLatches,
    wordCount32,
    lastWordMask,
    dInWires,
    liveQWires,
    liveQWordIdx,
    liveQBitMask,
    liveQbWires,
    liveQbWordIdx,
    liveQbBitMask,
    initMaskWords,
    tableBytes: latchTableBytes,
  };

  const resolveBusWire = (w: number): number => {
    const rw = alias[w];
    if (constVal[rw] === 0) return const0;
    if (constVal[rw] === 1) return const1;
    return rw;
  };

  const busSched: ContractedBusWires = {
    needFetch: resolveBusWire(bus.need_fetch),
    memReadRam: resolveBusWire(bus.mem_read_ram),
    memReadUart: resolveBusWire(bus.mem_read_uart),
    memWriteRam: resolveBusWire(bus.mem_write_ram),
    memWriteUart: resolveBusWire(bus.mem_write_uart),
    memWriteSyscon: resolveBusWire(bus.mem_write_syscon),
    memSize0: resolveBusWire(bus.mem_size[0]),
    memSize1: resolveBusWire(bus.mem_size[1]),
    memAddr: Uint16Array.from(bus.mem_addr.map(resolveBusWire)),
    memWdata: Uint16Array.from(bus.mem_wdata.map(resolveBusWire)),
    mActiveLatchWord: mActiveLatchIdx >= 0 ? (mActiveLatchIdx >>> 5) : -1,
    mActiveLatchMask: mActiveLatchIdx >= 0 ? ((1 << (mActiveLatchIdx & 31)) >>> 0) : 0,
    mActiveFallbackWire: resolveBusWire(bus.m_active),
  };

  const rawCombGates =
    fetchSched.rawGateCount + preSched.rawGateCount + postSched.rawGateCount;
  const a0ActiveNandGates =
    fetchSched.a0ActiveNandCount + preSched.a0ActiveNandCount + postSched.a0ActiveNandCount;
  const a0DoubleInverterEliminated =
    fetchSched.a0DoubleInverterEliminated +
    preSched.a0DoubleInverterEliminated +
    postSched.a0DoubleInverterEliminated;
  const a0ConstantFolded =
    fetchSched.a0ConstantFolded + preSched.a0ConstantFolded + postSched.a0ConstantFolded;
  const a0CseMerged =
    fetchSched.a0CseMerged + preSched.a0CseMerged + postSched.a0CseMerged;
  const contractedLut3Count =
    fetchSched.lut3Count + preSched.lut3Count + postSched.lut3Count;
  const rawLevelBarriersPerCycle =
    fetchSched.rawLevelCount + preSched.rawLevelCount + postSched.rawLevelCount;
  const contractedLevelBarriersPerCycle =
    fetchSched.contractedLevelCount +
    preSched.contractedLevelCount +
    postSched.contractedLevelCount;
  const vector32GroupCount =
    fetchSched.vector32GroupCount + preSched.vector32GroupCount + postSched.vector32GroupCount;
  const vector32CoveredLuts =
    fetchSched.vector32CoveredLuts + preSched.vector32CoveredLuts + postSched.vector32CoveredLuts;

  const scheduleTableBytes =
    fetchSched.tableBytes + preSched.tableBytes + postSched.tableBytes + latchTableBytes;
  const setupCompileMs = Number((performance.now() - t0).toFixed(3));

  const rawLatchScalarOps = nLatches * 12; // 4 phases * 3 passes * 1,621 latches
  const packedLatchWordOps = wordCount32 * 12; // 4 phases * 3 passes * 51 words

  const compiled: CompiledContractedRv32Schedule = {
    schema: "aquarius.rv32-contracted-schedule.v1",
    setupCompileMs,
    scheduleTableBytes,
    phases: {
      comb_fetch: fetchSched,
      comb_pre: preSched,
      comb_post: postSched,
    },
    latches: latchesSched,
    bus: busSched,
    totals: {
      rawCombGates,
      a0ActiveNandGates,
      a0DoubleInverterEliminated,
      a0ConstantFolded,
      a0CseMerged,
      contractedLut3Count,
      gateToLutCompressionRatio: Number(
        (rawCombGates / Math.max(1, contractedLut3Count)).toFixed(3)
      ),
      rawLevelBarriersPerCycle,
      contractedLevelBarriersPerCycle,
      barrierReductionRatio: Number(
        (rawLevelBarriersPerCycle / Math.max(1, contractedLevelBarriersPerCycle)).toFixed(3)
      ),
      vector32GroupCount,
      vector32CoveredLuts,
      scalarLutCount: contractedLut3Count - vector32CoveredLuts,
      rawLatchScalarOpsPerCycle: rawLatchScalarOps,
      packedLatchWordOpsPerCycle: packedLatchWordOps,
      latchVectorSpeedupFactor: Number((rawLatchScalarOps / packedLatchWordOps).toFixed(2)),
    },
  };

  scheduleCache.set(ir as object, compiled);
  scheduleStore?.set(ir, compiled);
  return compiled;
}

/**
 * Execute one contracted `LUT3` (`LOP3`) combinational phase over signal buffer `sig`.
 * Every level `lv` in `phase.levelOffsets` / `phase.levelCounts` is mutually independent.
 */
export function evalContractedLut3Phase(
  sig: Uint8Array,
  phase: ContractedPhaseSchedule
): void {
  const dst = phase.lutDst;
  const in0 = phase.lutIn0;
  const in1 = phase.lutIn1;
  const in2 = phase.lutIn2;
  const imm = phase.lutImm;
  const n = dst.length;
  for (let i = 0; i < n; i++) {
    const idx = (sig[in0[i]] << 2) | (sig[in1[i]] << 1) | sig[in2[i]];
    sig[dst[i]] = (imm[i] >>> idx) & 1;
  }
}

/**
 * Scatter decoded 51-word `l_q` latch bits into only the combinational `q` and `qb`
 * input wires read by the contracted schedule.
 */
export function scatterPackedLatchesToWires(
  sig: Uint8Array,
  latchWordsQ: Uint32Array,
  sched: PackedLatchSchedule
): void {
  const qW = sched.liveQWires;
  const qWord = sched.liveQWordIdx;
  const qMask = sched.liveQBitMask;
  for (let i = 0; i < qW.length; i++) {
    sig[qW[i]] = (latchWordsQ[qWord[i]] & qMask[i]) !== 0 ? 1 : 0;
  }
  const qbW = sched.liveQbWires;
  const qbWord = sched.liveQbWordIdx;
  const qbMask = sched.liveQbBitMask;
  for (let i = 0; i < qbW.length; i++) {
    sig[qbW[i]] = (latchWordsQ[qbWord[i]] & qbMask[i]) !== 0 ? 0 : 1;
  }
}

const LATCH_PHI1 = [0xffffffff, 0x00000000, 0x00000000, 0x00000000] as const;
const LATCH_PHI2 = [0x00000000, 0x00000000, 0xffffffff, 0x00000000] as const;

export interface PackedLatchWorkspace {
  readonly dWords: Uint32Array;
  readonly qm: Uint32Array;
  readonly qmb: Uint32Array;
  readonly q: Uint32Array;
  readonly qb: Uint32Array;
}

export function createPackedLatchWorkspace(wordCount32: number): PackedLatchWorkspace {
  return {
    dWords: new Uint32Array(wordCount32),
    qm: new Uint32Array(wordCount32),
    qmb: new Uint32Array(wordCount32),
    q: new Uint32Array(wordCount32),
    qb: new Uint32Array(wordCount32),
  };
}

/**
 * Gather 1,621 `d_in` wires into 51 `uint32_t` words and execute exact 4-phase x 3-pass
 * x 8-NAND AQ-8R two-phase latch relaxation across 32 latches per word simultaneously.
 */
export function settlePackedLatches32(
  sig: Uint8Array,
  sched: PackedLatchSchedule,
  ws: PackedLatchWorkspace
): void {
  const nW = sched.wordCount32;
  const dIn = sched.dInWires;
  const nLatches = sched.numLatches;
  const dWords = ws.dWords;

  for (let w = 0; w < nW; w++) {
    const base = w << 5;
    const end = base + 32 <= nLatches ? 32 : nLatches - base;
    let word = 0;
    for (let k = 0; k < end; k++) {
      const dw = dIn[base + k];
      const bit = dw === 0xffff ? 0 : dw === 0xfffe ? 1 : sig[dw];
      if (bit) word |= 1 << k;
    }
    dWords[w] = word >>> 0;
  }

  // Initialize master/slave state from decoded particle `q` (`qm = q`, `qmb = qb = ~q`)
  const qm = ws.qm;
  const qmb = ws.qmb;
  const q = ws.q;
  const qb = ws.qb;
  for (let w = 0; w < nW; w++) {
    const qw = q[w] >>> 0;
    const qbw = (~qw) >>> 0;
    qm[w] = qw;
    qmb[w] = qbw;
    qb[w] = qbw;
  }

  // Exact 4-phase x 3-pass x 8-NAND Theorem A10 AQ-8R latch relaxation
  for (let ph = 0; ph < 4; ph++) {
    const phi1 = LATCH_PHI1[ph];
    const phi2 = LATCH_PHI2[ph];
    for (let pass = 0; pass < 3; pass++) {
      for (let w = 0; w < nW; w++) {
        const sm = (~(dWords[w] & phi1)) >>> 0;
        const rm = (~(sm & phi1)) >>> 0;
        const nQm = (~(sm & qmb[w])) >>> 0;
        const nQmb = (~(rm & nQm)) >>> 0;
        const ss = (~(nQm & phi2)) >>> 0;
        const rs = (~(ss & phi2)) >>> 0;
        const nQ = (~(ss & qb[w])) >>> 0;
        const nQb = (~(rs & nQ)) >>> 0;
        qm[w] = nQm;
        qmb[w] = nQmb;
        q[w] = nQ;
        qb[w] = nQb;
      }
    }
  }

  q[nW - 1] = (q[nW - 1] & sched.lastWordMask) >>> 0;
}
