// Authored by: @greebledmind
/**
 * The canonical RV32IMA core compiled into one fixed native transition law, and
 * the eq. 19 refinement check against Rv32IrReferenceAdapter.
 *
 * Source: Native Softspace Execution through Wolfram Rule Derivation §§5–6
 * (Table 5 stage gates 5–6) and Computational Closure, Recursion, and
 * Softspace §6 (the decoder-based aquarius correspondence, eq. 21):
 *
 *     D(E(m)) = m,      D(U^k s) = F(D(s))      at every reachable boundary,
 *
 * with no fabricated event. Here F is one `stepCycle` of the reference adapter,
 * k is the fixed number of lifts per cycle, and D reads the 1,621 latches, the
 * instruction register and the native RAM window.
 *
 * One cycle of U (k lifts, the same for every program):
 *
 *   compute    qb ← NOT q for the qb wires the gates read
 *              comb_fetch (each NAND → one rule-63 lift)
 *              fetch port: word select on pc, instr' = need_fetch ? RAM[pc] : instr
 *              comb_pre
 *              data port: word select on addr, byte-lane load into mem_in, UART LSR
 *              comb_post
 *              store logic: byte mask, new bytes, Δ = mask · (old ⊕ new)
 *   copy       history slot c ← d_in (all latches), instr', bus events, faults,
 *              Δ and the word address, UART byte, syscon word
 *   uncompute  the compute block reversed (every scratch bit is blank again)
 *   commit     swap(q, slot.latch), swap(instr, slot.instr),
 *              RAM[slot.addr] ⊕= slot.Δ   (an involution given the slot)
 *
 * After the swap the slot holds the previous latch state and instruction, and Δ
 * with its address, so U is invertible on valid histories.
 *
 * Scope, flagged rather than mis-executed: a fetch or data access outside the
 * native RAM window, or a data access that crosses a word boundary, sets a fault
 * bit recorded in the history slot; the driver reports it as out of scope. UART
 * input is not modelled (the receive queue is empty, as in a fresh adapter).
 */
import {
  LiftBuilder,
  NativeLaw,
  type NativeState,
  type Port,
  R_AND,
  R_AND3,
  R_MUX,
  R_NAND,
  R_NOT,
  R_XOR,
  liftRule,
  statesEqual,
} from "../../src/nativeLaw.ts";
import {
  type LoadedRv32Ir,
  RV32_RAM_BASE,
  RV32_UART_BASE,
  Rv32IrReferenceAdapter,
} from "./reference.ts";

export const NATIVE_EVENTS = [
  "need_fetch",
  "mem_read_ram",
  "mem_write_ram",
  "mem_read_uart",
  "mem_write_uart",
  "mem_write_syscon",
] as const;
export type NativeEvent = (typeof NATIVE_EVENTS)[number];

export const NATIVE_FAULTS = ["fetch_outside_window", "data_outside_window", "data_crosses_word"] as const;
export type NativeFault = (typeof NATIVE_FAULTS)[number];

const R_OR = liftRule((a, b) => a | b);
const R_AND_NOT = liftRule((a, b) => a & (1 - b));

export interface NativeRv32Options {
  /** Native RAM window of 2^ramWordsLog2 words at RV32_RAM_BASE. */
  readonly ramWordsLog2: number;
  /** History capacity: number of cycles the fixed schedule provides slots for. */
  readonly maxCycles: number;
}

export interface NativeDecoded {
  readonly latches: Uint8Array;
  readonly instr: number;
  readonly ram: Uint32Array;
}

export class NativeRv32Core {
  readonly ir: LoadedRv32Ir;
  readonly law: NativeLaw;
  /** Lifts per core cycle. */
  readonly k: number;
  readonly computeLifts: number;
  readonly ramWords: number;
  readonly nandGates: number;

  private readonly one: Port;
  private readonly zero: Port;
  private readonly q: Port[];
  private readonly instr: Port[];
  private readonly ram: Port[][];
  private readonly ancillas: Port[];
  readonly slot: {
    readonly latch: Port[];
    readonly instr: Port[];
    readonly events: Port[];
    readonly faults: Port[];
    readonly delta: Port[];
    readonly addr: Port[];
    readonly uart: Port[];
    readonly syscon: Port[];
  };

  constructor(ir: LoadedRv32Ir, opts: NativeRv32Options) {
    this.ir = ir;
    const m = ir.manifest;
    const ext = m.external_wires;
    const bus = m.bus_io;
    const Lt = ir.latches;
    const nL = m.counts.total_latches;
    const W = opts.ramWordsLog2;
    if (!(W >= 1 && W <= 16)) throw new RangeError("ramWordsLog2 must be in 1..16");
    this.ramWords = 1 << W;

    const b = new LiftBuilder();
    this.one = b.ONE;
    this.zero = b.Z;
    this.q = b.word(nL);
    this.instr = b.word(32);
    this.ram = Array.from({ length: this.ramWords }, () => b.word(32));
    this.slot = {
      latch: b.slotWord(nL),
      instr: b.slotWord(32),
      events: b.slotWord(NATIVE_EVENTS.length),
      faults: b.slotWord(NATIVE_FAULTS.length),
      delta: b.slotWord(32),
      addr: b.slotWord(W),
      uart: b.slotWord(8),
      syscon: b.slotWord(32),
    };

    const wire = new Map<number, Port>();
    wire.set(ext.const0, b.Z);
    wire.set(ext.const1, b.ONE);
    wire.set(ext.phi1, b.Z);
    wire.set(ext.phi2, b.Z);
    wire.set(ext.meip, b.Z);
    for (let i = 0; i < nL; i++) wire.set(Lt[10 * i + 6], this.q[i]);
    const port = (id: number): Port => {
      const p = wire.get(id);
      if (p === undefined) throw new Error(`wire ${id} is read before it is written`);
      return p;
    };
    const gateInputs = new Set<number>();
    for (const g of [ir.gatesFetch, ir.gatesPre, ir.gatesPost])
      for (let n = 0; n < g.length; n += 3) {
        gateInputs.add(g[n + 1]);
        gateInputs.add(g[n + 2]);
      }
    const emitGates = (g: Uint16Array) => {
      for (let n = 0; n < g.length; n += 3) wire.set(g[n], b.f(R_NAND, port(g[n + 1]), port(g[n + 2])));
    };
    this.nandGates = (ir.gatesFetch.length + ir.gatesPre.length + ir.gatesPost.length) / 3;
    const windowTag = Math.floor(RV32_RAM_BASE / 2 ** (2 + W));
    const range = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + i);

    // ── compute ──
    const start = b.mark();
    for (let i = 0; i < nL; i++) {
      const qb = Lt[10 * i + 7];
      if (gateInputs.has(qb)) wire.set(qb, b.f(R_NOT, this.q[i]));
    }
    emitGates(ir.gatesFetch);

    const pcOff = m.arch_state.pc.latch_offset;
    const pc = range(32).map((k) => this.q[pcOff + k]);
    const fetchSel = b.decoder(pc.slice(2, 2 + W));
    const fetchWord = b.ancs(32);
    for (let i = 0; i < this.ramWords; i++) for (let k = 0; k < 32; k++) b.and2(fetchSel[i], this.ram[i][k], fetchWord[k]);
    const pcInWindow = b.equalsConst(pc.slice(2 + W), windowTag);
    const needFetch = port(bus.need_fetch);
    const instrNew = range(32).map((k) => b.f(R_MUX, needFetch, fetchWord[k], this.instr[k]));
    for (let k = 0; k < ext.instr_width; k++) wire.set(ext.instr_base + k, instrNew[k]);
    emitGates(ir.gatesPre);

    const addr = bus.mem_addr.map(port);
    const sz0 = port(bus.mem_size[0]);
    const sz1 = port(bus.mem_size[1]);
    const rdRam = port(bus.mem_read_ram);
    const rdUart = port(bus.mem_read_uart);
    const dataSel = b.decoder(addr.slice(2, 2 + W));
    const dword = b.ancs(32);
    for (let i = 0; i < this.ramWords; i++) for (let k = 0; k < 32; k++) b.and2(dataSel[i], this.ram[i][k], dword[k]);
    const addrInWindow = b.equalsConst(addr.slice(2 + W), windowTag);
    const laneSel = [0, 1, 2, 3].map((L) => b.equalsConst([addr[0], addr[1]], L));
    const sizeGe2 = b.f(R_OR, sz0, sz1); // size code ≠ 0: at least two bytes
    const sizeOk = [b.ONE, sizeGe2, sz1, sz1]; // byte bb of the access exists
    const loadVal = b.ancs(32);
    for (let bb = 0; bb < 4; bb++)
      for (let L = 0; L + bb <= 3; L++)
        for (let j = 0; j < 8; j++) b.f(R_AND3, laneSel[L], sizeOk[bb], dword[8 * (L + bb) + j], loadVal[8 * bb + j]);
    const memIn = range(32).map((k) => b.and2(rdRam, loadVal[k]));
    const lsrHit = b.and2(rdUart, b.equalsConst(addr, RV32_UART_BASE + 5)); // LSR = 0x60 with an empty receive queue
    b.cnot(lsrHit, memIn[5]);
    b.cnot(lsrHit, memIn[6]);
    for (let k = 0; k < ext.mem_in_width; k++) wire.set(ext.mem_in_base + k, memIn[k]);
    emitGates(ir.gatesPost);

    const wrRam = port(bus.mem_write_ram);
    const wdata = bus.mem_wdata.map(port);
    const byteMask = b.ancs(4);
    const newBits = b.ancs(32);
    for (let B = 0; B < 4; B++)
      for (let L = 0; L <= B; L++) {
        const cond = b.and2(laneSel[L], sizeOk[B - L]);
        b.cnot(cond, byteMask[B]);
        for (let j = 0; j < 8; j++) b.and2(cond, wdata[8 * (B - L) + j], newBits[8 * B + j]);
      }
    const delta = range(32).map((p) => b.f(R_AND3, wrRam, byteMask[p >> 3], b.f(R_XOR, dword[p], newBits[p])));
    const crosses = b.ancs(1)[0];
    b.and2(laneSel[1], sz1, crosses);
    b.and2(laneSel[2], sz1, crosses);
    b.and2(laneSel[3], sizeGe2, crosses);
    const access = b.f(R_OR, rdRam, wrRam);
    const faults = [
      b.f(R_AND_NOT, needFetch, pcInWindow),
      b.f(R_AND_NOT, access, addrInWindow),
      b.and2(access, crosses),
    ];
    const uartOut = range(8).map((j) => b.and2(port(bus.mem_write_uart), wdata[j]));
    const sysOut = range(32).map((k) => b.and2(port(bus.mem_write_syscon), wdata[k]));
    const compute = b.block(start);
    this.computeLifts = compute.length;

    // ── copy ──
    for (let i = 0; i < nL; i++) {
      const d = port(Lt[10 * i + 8]);
      if (d !== b.Z) b.cnot(d, this.slot.latch[i]);
    }
    instrNew.forEach((p, k) => b.cnot(p, this.slot.instr[k]));
    NATIVE_EVENTS.forEach((name, e) => b.cnot(port(bus[name]), this.slot.events[e]));
    faults.forEach((p, e) => b.cnot(p, this.slot.faults[e]));
    delta.forEach((p, k) => b.cnot(p, this.slot.delta[k]));
    addr.slice(2, 2 + W).forEach((p, k) => b.cnot(p, this.slot.addr[k]));
    uartOut.forEach((p, k) => b.cnot(p, this.slot.uart[k]));
    sysOut.forEach((p, k) => b.cnot(p, this.slot.syscon[k]));

    // ── uncompute ──
    b.emitReversed(compute);

    // ── commit ──
    const swap = (x: Port, y: Port) => {
      b.cnot(y, x);
      b.cnot(x, y);
      b.cnot(y, x);
    };
    this.q.forEach((p, i) => swap(p, this.slot.latch[i]));
    this.instr.forEach((p, k) => swap(p, this.slot.instr[k]));
    const cStart = b.mark();
    const storeSel = b.decoder(this.slot.addr);
    const cBlock = b.block(cStart);
    for (let i = 0; i < this.ramWords; i++)
      for (let k = 0; k < 32; k++) b.f(R_AND, storeSel[i], this.slot.delta[k], b.Z, this.ram[i][k]);
    b.emitReversed(cBlock);

    this.ancillas = b.ancillaPorts();
    this.law = new NativeLaw(b.ops, b.fixedBits, b.slotBits, opts.maxCycles);
    this.k = this.law.L;
  }

  // ── E: loader ──
  loadFromReference(ref: Rv32IrReferenceAdapter): NativeState {
    const s = this.law.blankState();
    s.v[this.one] = 1;
    const Lt = this.ir.latches;
    this.q.forEach((p, i) => (s.v[p] = ref.sig[Lt[10 * i + 6]]));
    const ext = this.ir.manifest.external_wires;
    this.instr.forEach((p, k) => (s.v[p] = ref.sig[ext.instr_base + k]));
    for (let i = 0; i < this.ramWords; i++) {
      const w = ref.mem.words[i] >>> 0;
      for (let k = 0; k < 32; k++) s.v[this.ram[i][k]] = (w >>> k) & 1;
    }
    return s;
  }

  // ── D: decoder ──
  decode(s: NativeState): NativeDecoded {
    const bit = (p: Port) => {
      const x = s.v[p];
      if (x !== 0 && x !== 1) throw new RangeError(`port ${p} holds a non-Boolean coordinate`);
      return x;
    };
    const word = (ps: Port[]) => ps.reduce((acc, p, k) => (acc | (bit(p) << k)) >>> 0, 0);
    return {
      latches: Uint8Array.from(this.q, bit),
      instr: word(this.instr),
      ram: Uint32Array.from(this.ram, word),
    };
  }

  slotWordValue(s: NativeState, ports: Port[], cycle: number): number {
    return ports.reduce((acc, p, k) => (acc | (s.v[this.law.slotIndex(p, cycle)] << k)) >>> 0, 0);
  }

  events(s: NativeState, cycle: number): Record<NativeEvent, number> {
    return Object.fromEntries(
      NATIVE_EVENTS.map((name, e) => [name, s.v[this.law.slotIndex(this.slot.events[e], cycle)]]),
    ) as Record<NativeEvent, number>;
  }

  faults(s: NativeState, cycle: number): NativeFault[] {
    return NATIVE_FAULTS.filter((_, e) => s.v[this.law.slotIndex(this.slot.faults[e], cycle)] === 1);
  }

  /** Boundary invariants: constants intact and every scratch bit blank. */
  boundaryViolations(s: NativeState, cyclesDone: number, checkHistoryTail = false): string[] {
    const bad: string[] = [];
    if (s.phase % this.k !== 0) bad.push("phase is not at a cycle boundary");
    if (s.v[this.one] !== 1 || s.v[this.zero] !== 0) bad.push("constant ports changed");
    for (const p of this.ancillas)
      if (s.v[p] !== 0) {
        bad.push(`scratch port ${p} is not blank`);
        break;
      }
    if (checkHistoryTail) {
      const from = this.law.fixedBits + this.law.slotBits * cyclesDone;
      for (let i = from; i < s.v.length; i++)
        if (s.v[i] !== 0) {
          bad.push("unused history slots are not blank");
          break;
        }
    }
    return bad;
  }

  stats() {
    return {
      nandGatesCompiled: this.nandGates,
      liftsPerCycle: this.k,
      computeBlockLifts: this.computeLifts,
      ramWindowWords: this.ramWords,
      fixedBits: this.law.fixedBits,
      historyBitsPerCycle: this.law.slotBits,
      maxCycles: this.law.slots,
    };
  }
}

// ── the refinement driver ───────────────────────────────────────────────────

export interface RefinementProgram {
  readonly image: Uint8Array;
  readonly regs?: Readonly<Record<number, number>>;
  readonly maxCycles: number;
  /** Stop after the cycle that writes syscon (the guest's power-off). */
  readonly stopOnSyscon?: boolean;
}

export interface RefinementMismatch {
  readonly cycle: number;
  readonly what: string;
  readonly detail: unknown;
}

export interface RefinementReport {
  readonly cycles: number;
  readonly boundariesChecked: number;
  readonly mismatches: RefinementMismatch[];
  readonly outOfScope: { cycle: number; faults: NativeFault[] } | null;
  readonly invariantViolations: { cycle: number; violations: string[] }[];
  /** Cycles in which each bus event fired; `held_instr` counts need_fetch = 0 cycles (multi-cycle M ops). */
  readonly eventCounts: Record<NativeEvent | "held_instr", number>;
  readonly nativeUart: string;
  readonly referenceUart: string;
  readonly nativeSyscon: number | null;
  readonly referenceSyscon: number | null;
  readonly loadRoundTrip: boolean;
  readonly reverseRestored: boolean;
  readonly forwardMs: number;
  readonly reverseMs: number;
  readonly ok: boolean;
}

export function runNativeRefinement(core: NativeRv32Core, program: RefinementProgram): RefinementReport {
  const ir = core.ir;
  const ref = new Rv32IrReferenceAdapter(ir);
  ref.writeMemory(RV32_RAM_BASE, program.image);
  ref.resetCold(RV32_RAM_BASE);
  for (const [r, v] of Object.entries(program.regs ?? {})) ref.setRegister(Number(r), v);

  const Lt = ir.latches;
  const nL = ir.manifest.counts.total_latches;
  const ext = ir.manifest.external_wires;
  const bus = ir.manifest.bus_io;
  const refLatches = () => Uint8Array.from({ length: nL }, (_, i) => ref.sig[Lt[10 * i + 6]]);
  const refInstr = () => {
    let v = 0;
    for (let k = 0; k < 32; k++) v |= ref.sig[ext.instr_base + k] << k;
    return v >>> 0;
  };

  const s0 = core.loadFromReference(ref);
  const s: NativeState = { v: Int32Array.from(s0.v), phase: s0.phase };
  const d0 = core.decode(s);
  const loadRoundTrip =
    d0.latches.every((x, i) => x === refLatches()[i]) &&
    d0.instr === refInstr() &&
    d0.ram.every((w, i) => w === ref.mem.words[i] >>> 0);

  const mismatches: RefinementMismatch[] = [];
  const invariantViolations: { cycle: number; violations: string[] }[] = [];
  let outOfScope: RefinementReport["outOfScope"] = null;
  const uartBytes: number[] = [];
  let nativeSyscon: number | null = null;
  let cycles = 0;
  const eventCounts = Object.fromEntries([...NATIVE_EVENTS, "held_instr"].map((e) => [e, 0])) as Record<NativeEvent | "held_instr", number>;
  const limit = Math.min(program.maxCycles, core.law.slots);

  const t0 = performance.now();
  for (let c = 0; c < limit; c++) {
    ref.stepCycle();
    core.law.step(s, core.k);
    cycles++;

    const faults = core.faults(s, c);
    if (faults.length) {
      outOfScope = { cycle: c, faults };
      break;
    }
    const d = core.decode(s);
    const rl = refLatches();
    const diff: number[] = [];
    for (let i = 0; i < nL && diff.length < 16; i++) if (d.latches[i] !== rl[i]) diff.push(i);
    if (diff.length) mismatches.push({ cycle: c, what: "latches", detail: diff });
    if (d.instr !== refInstr()) mismatches.push({ cycle: c, what: "instr", detail: { native: d.instr, reference: refInstr() } });
    for (let i = 0; i < core.ramWords; i++)
      if (d.ram[i] !== ref.mem.words[i] >>> 0) {
        mismatches.push({ cycle: c, what: "ram", detail: { word: i, native: d.ram[i], reference: ref.mem.words[i] >>> 0 } });
        break;
      }
    const ev = core.events(s, c);
    for (const name of NATIVE_EVENTS)
      if (ev[name] !== ref.sig[bus[name]]) mismatches.push({ cycle: c, what: `event ${name}`, detail: { native: ev[name], reference: ref.sig[bus[name]] } });
    const bad = core.boundaryViolations(s, c + 1);
    if (bad.length) invariantViolations.push({ cycle: c, violations: bad });
    if (mismatches.length || bad.length) break;

    for (const name of NATIVE_EVENTS) eventCounts[name] += ev[name];
    if (!ev.need_fetch) eventCounts.held_instr++;
    if (ev.mem_write_uart) uartBytes.push(core.slotWordValue(s, core.slot.uart, c));
    if (ev.mem_write_syscon) {
      nativeSyscon = core.slotWordValue(s, core.slot.syscon, c);
      if (program.stopOnSyscon) break;
    }
  }
  const forwardMs = performance.now() - t0;
  const tail = core.boundaryViolations(s, cycles, true);
  if (tail.length) invariantViolations.push({ cycle: cycles - 1, violations: tail });

  const snap = ref.snapshot();
  const referenceUart = Buffer.from(ref.readUart()).toString("latin1");
  const nativeUart = Buffer.from(uartBytes).toString("latin1");
  const referenceSyscon = snap.syscon_written ? snap.syscon_val >>> 0 : null;

  const t1 = performance.now();
  core.law.unstep(s, core.k * cycles);
  const reverseMs = performance.now() - t1;
  const reverseRestored = statesEqual(s, s0);

  const ok =
    loadRoundTrip &&
    outOfScope === null &&
    mismatches.length === 0 &&
    invariantViolations.length === 0 &&
    nativeUart === referenceUart &&
    nativeSyscon === referenceSyscon &&
    reverseRestored;
  return {
    cycles,
    boundariesChecked: cycles,
    mismatches,
    outOfScope,
    invariantViolations,
    eventCounts,
    nativeUart,
    referenceUart,
    nativeSyscon,
    referenceSyscon,
    loadRoundTrip,
    reverseRestored,
    forwardMs,
    reverseMs,
    ok,
  };
}
