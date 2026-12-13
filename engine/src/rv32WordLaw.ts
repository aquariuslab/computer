// Authored by: @greebledmind
/**
 * The softspace word law executing RV32IM machine code from memory, one instruction per
 * step, reversibly (stage B).
 *
 * The program is ordinary bytes in the same memory as its data, fetched by the same
 * addressed access; nothing on the host side is needed to run backwards. Every 32-bit
 * word decodes either to a bijection on the state or to a fault that changes nothing.
 *
 * State: x1..x31, pc, memory, the UART tapes and syscon (the RV32 platform's devices, as
 * in `nativeWordLaw.ts`), a run counter and the history.
 *   - Where the state lives: on ParticleMemory, x1..x31, pc, the counters, syscon, the
 *     history, the input and output tapes, the irregular-arrival set and the code table are
 *     addressed particle words above the program's window, where no load or store can reach
 *     (`ParticleCore`); the output leaves only when read at the boundary. Beside MapMemory
 *     (a cross-check) they are host arrays (`HostCore`).
 *   - Decoding is routing of fixed bit fields and lift comparisons (`decodeRv32ByLifts`;
 *     `decodeRv32` is the reference it is checked against); the next pc is a lift add, and a
 *     branch picks between its two positions by the mux lift; arithmetic is the lift
 *     circuits of `nativeWordLaw.ts` (RISC-V results, including division by zero and overflow).
 *   - Still host-side: the step driver (sequencing and dispatch on the decoded op) and the
 *     lift circuits' evaluation, which is JavaScript simulating each lift gate.
 *   - History ('necessary', the default): a step records only what the state after the step
 *     does not hold.
 *       · Values: an update invertible in place records nothing (addi/xori rd,rd,imm;
 *         add/sub/xor rd,rd,rs with rs ≠ rd). Otherwise the old value of rd, or the old bytes
 *         under a store, is recorded as a tag when it is unchanged or zero, as a place when the
 *         state after the step holds it (another register, or a stack word near sp), and in
 *         full only when neither does. A store whose old bytes are recoverable writes memory
 *         without the memory's own log; one that is not keeps them in that log.
 *       · Control: which way the code arrived, among the ways into the new pc: fall-through
 *         from pc−4 (when the word there can fall through), the direct jumps and branches a
 *         table built from the code names, and an irregular way once some jalr or unlisted
 *         arrival has reached that address (its source as a jalr-site index, or in full).
 *         One way in records nothing. The table only names candidate sources, so code that
 *         changes costs bits, never exactness.
 *     History 'full' (the earlier scheme, kept for comparison): every non-in-place rd write
 *     saves the old value, every store logs its bytes, and every transfer pushes
 *     (sequence counter, its own pc).
 *   - A store that overlaps the instruction being executed faults.
 *
 * Scope: user-level RV32IM. CSRs, ecall/ebreak, fence.i, the A extension and anything
 * else outside it fault. fence is a no-op.
 */
import type { BinFn } from './nativeIr.ts';
import { Circuit, DEVICE, binCircuit, mux } from './nativeWordLaw.ts';

export const RV32_RAM_BASE = 0x80000000;
const M32 = 0xffffffff;
const u32 = (v: number) => v >>> 0;
const sext = (v: number, bits: number) => ((v << (32 - bits)) >> (32 - bits)) >>> 0;
const bitLength = (n: number) => (n <= 0 ? 0 : 32 - Math.clz32(n));

// ── memory ──────────────────────────────────────────────────────────────────

/** The law's memory. A store keeps what it overwrites; `undoStore` puts it back (last first). */
export interface LawMemory {
  readonly name: string;
  readonly readCost: string;
  inRange(addr: number, n: number): boolean;
  /** n ≤ 4 bytes, little-endian, unsigned. */
  load(addr: number, n: number): number;
  store(addr: number, n: number, value: number): void;
  undoStore(addr: number, n: number): void;
  /** A write that keeps nothing: only for bytes whose old value the state after the step holds. */
  poke(addr: number, n: number, value: number): void;
  /** Bits the memory keeps for undoing stores. */
  retainedBits(): number;
  /** Bytes placed before a run (not logged). */
  writeImage(addr: number, bytes: Uint8Array): void;
  /** A comparable summary of the contents. */
  snapshot(): string;
}

/** A host map: the reference backing for tests (one lookup per byte is the declared primitive). */
export class MapMemory implements LawMemory {
  readonly name = 'host map';
  readonly readCost = 'exchange by address performed by the host (the declared primitive)';
  private readonly m = new Map<number, number>();
  private readonly log: number[][] = [];
  private logBits = 0;
  inRange(): boolean {
    return true;
  }
  load(addr: number, n: number): number {
    let v = 0;
    for (let i = n - 1; i >= 0; i--) v = v * 256 + (this.m.get(u32(addr + i)) ?? 0);
    return u32(v);
  }
  private put(a: number, b: number): void {
    if (b) this.m.set(u32(a), b);
    else this.m.delete(u32(a));
  }
  store(addr: number, n: number, value: number): void {
    const old: number[] = [];
    for (let i = 0; i < n; i++) {
      old.push(this.m.get(u32(addr + i)) ?? 0);
      this.put(addr + i, (value >>> (8 * i)) & 0xff);
    }
    this.log.push(old);
    this.logBits += 8 * n;
  }
  undoStore(addr: number, n: number): void {
    const old = this.log.pop();
    if (!old || old.length !== n) throw new Error('state_mismatch: memory log');
    this.logBits -= 8 * n;
    old.forEach((b, i) => this.put(addr + i, b));
  }
  retainedBits(): number {
    return this.logBits;
  }
  poke(addr: number, n: number, value: number): void {
    for (let i = 0; i < n; i++) this.put(addr + i, (value >>> (8 * i)) & 0xff);
  }
  writeImage(addr: number, bytes: Uint8Array): void {
    bytes.forEach((b, i) => this.put(addr + i, b));
  }
  snapshot(): string {
    return JSON.stringify([...this.m.entries()].sort((a, b) => a[0] - b[0])) + `|log ${this.log.length}`;
  }
}

/** The part of computer's ParticleMemory (runtime/src/memory.ts) the law uses. */
export interface ParticleMemoryPort {
  readonly erasureMode: 'reversible-log' | 'discard-labeled';
  readonly evalsPerWordRead: bigint;
  isRamRange(physAddr: number, size: number): boolean;
  loadBytes(ofs: number, size: number): number;
  storeBytes(ofs: number, size: number, val: number): void;
  undoLastWrite(): boolean;
  reversibleMark(): number;
  loadImageBytes(ofs: number, data: Uint8Array): void;
  exportDenseWordsReadOnly(): Uint32Array;
  readonly ramBytes: number;
  growGuestRam(newBytes: number): { oldBytes: number; newBytes: number; addrBits: number };
}

/**
 * computer's ParticleMemory (runtime/src/memory.ts) under the law: RAM words through the
 * particle codec, read on the A13 addressed path, with its own 'reversible-log' as the one
 * record of overwritten bytes.
 */
export class ParticleLawMemory implements LawMemory {
  readonly name = 'ParticleMemory (runtime/src/memory.ts)';
  readonly readCost: string;
  readonly pm: ParticleMemoryPort;
  /** The bytes the program can address, from RV32_RAM_BASE. The law's own state lies above (see ParticleCore). */
  readonly windowBytes: number;
  private bits = 0;
  /** reads and writes of the law's own state (registers, pc, history, tapes), beside the program's */
  readonly coreAccess = { reads: 0, writes: 0 };
  constructor(pm: ParticleMemoryPort, windowBytes = pm.ramBytes) {
    if (pm.erasureMode !== 'reversible-log') throw new Error("ParticleMemory under the law needs erasureMode 'reversible-log'");
    this.pm = pm;
    this.windowBytes = windowBytes;
    this.readCost = `A13 addressed path: ${pm.evalsPerWordRead} junction evaluations per word read`;
  }
  inRange(addr: number, n: number): boolean {
    const o = u32(addr) - RV32_RAM_BASE;
    return this.pm.isRamRange(addr, n) && o >= 0 && o + n <= this.windowBytes;
  }
  private ofs(addr: number, n: number): number {
    if (!this.inRange(addr, n)) throw new RangeError(`0x${u32(addr).toString(16)} is outside RAM`);
    return u32(addr) - RV32_RAM_BASE;
  }
  /** A word of the law's own state at a guest offset (outside the program's window). */
  coreWord(ofs: number): number {
    this.coreAccess.reads++;
    return this.pm.loadBytes(ofs, 4) >>> 0;
  }
  /** Set a word of the law's own state; callers write only where the history or the state holds the old value. */
  setCoreWord(ofs: number, v: number): void {
    this.coreAccess.writes++;
    v >>>= 0;
    this.pm.loadImageBytes(ofs, new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24]));
  }
  /** Activate reserved capacity so guest offsets below `bytes` exist (ParticleMemory.growGuestRam). */
  ensure(bytes: number): void {
    if (bytes > this.pm.ramBytes) this.pm.growGuestRam(Math.max(bytes, 2 * this.pm.ramBytes));
  }
  load(addr: number, n: number): number {
    return u32(this.pm.loadBytes(this.ofs(addr, n), n));
  }
  store(addr: number, n: number, value: number): void {
    this.pm.storeBytes(this.ofs(addr, n), n, value);
    this.bits += 8 * n;
  }
  undoStore(addr: number, n: number): void {
    const o = this.ofs(addr, n);
    const records = (o & 3) + n > 4 ? 2 : 1;
    for (let i = 0; i < records; i++) if (!this.pm.undoLastWrite()) throw new Error('state_mismatch: ParticleMemory log');
    this.bits -= 8 * n;
  }
  retainedBits(): number {
    return this.bits;
  }
  /** Each word the bytes touch, merged and written back through the particle codec without the log (loadImageBytes on an aligned word). */
  poke(addr: number, n: number, value: number): void {
    const o = this.ofs(addr, n);
    for (let w = o & ~3; w < o + n; w += 4) {
      let word = this.pm.loadBytes(w, 4) >>> 0;
      for (let i = 0; i < 4; i++) {
        const k = w + i - o;
        if (k >= 0 && k < n) word = (word & ~(0xff << (8 * i))) | (((value >>> (8 * k)) & 0xff) << (8 * i));
      }
      word >>>= 0;
      this.pm.loadImageBytes(w, new Uint8Array([word & 0xff, (word >>> 8) & 0xff, (word >>> 16) & 0xff, word >>> 24]));
    }
  }
  writeImage(addr: number, bytes: Uint8Array): void {
    this.pm.loadImageBytes(this.ofs(addr, bytes.length), bytes);
  }
  /** The program's window only: the law's own state above it is in the law's snapshot (registers, pc, lengths). */
  snapshot(): string {
    const words = this.pm.exportDenseWordsReadOnly();
    let h = 0x811c9dc5;
    const nz: string[] = [];
    for (let i = 0, end = Math.min(words.length, this.windowBytes >>> 2); i < end; i++) {
      if (!words[i]) continue;
      h = Math.imul(h ^ words[i], 16777619) ^ i;
      if (nz.length < 4) nz.push(`${i}:${words[i]}`);
    }
    return `fnv ${u32(h)} ${nz.join(',')}|log ${this.pm.reversibleMark()}`;
  }
}

// ── the law's own state: registers, pc, history, tapes, syscon ──────────────

/** Where the law keeps its own state. */
export interface CoreState {
  readonly where: string;
  reg(k: number): number;
  setReg(k: number, v: number): void;
  pc: number;
  seq: number;
  /** history: entries are numbers (payload·16 + kind), each with its bit count and column */
  push(e: number, bits: number, col: number): void;
  pop(): { e: number; bits: number; col: number } | undefined;
  readonly historyLength: number;
  outPush(b: number): void;
  outPop(): number | undefined;
  readonly outLength: number;
  /** the output tape, read at the boundary */
  outBytes(): Uint8Array;
  inByte(i: number): number;
  readonly inLength: number;
  inPos: number;
  syscon: number | null;
  irrHas(q: number): boolean;
  irrAdd(q: number): void;
  irrDelete(q: number): void;
  readonly irrSize: number;
}

/** Host arrays: the backing beside MapMemory (a cross-check). */
export class HostCore implements CoreState {
  readonly where = 'host arrays';
  readonly x = new Uint32Array(32);
  pc = 0;
  seq = 0;
  readonly H: number[] = [];
  private readonly HB: number[] = [];
  private readonly HC: number[] = [];
  readonly out: number[] = [];
  inPos = 0;
  syscon: number | null = null;
  private readonly irregular = new Set<number>();
  private readonly input: Uint8Array;
  constructor(input: Uint8Array) {
    this.input = input;
  }
  reg(k: number): number { return this.x[k]; }
  setReg(k: number, v: number): void { if (k) this.x[k] = v; }
  push(e: number, bits: number, col: number): void { this.H.push(e); this.HB.push(bits); this.HC.push(col); }
  pop() {
    const e = this.H.pop();
    if (e === undefined) return undefined;
    return { e, bits: this.HB.pop()!, col: this.HC.pop()! };
  }
  get historyLength(): number { return this.H.length; }
  outPush(b: number): void { this.out.push(b); }
  outPop(): number | undefined { return this.out.pop(); }
  get outLength(): number { return this.out.length; }
  outBytes(): Uint8Array { return Uint8Array.from(this.out); }
  inByte(i: number): number { return this.input[i]; }
  get inLength(): number { return this.input.length; }
  irrHas(q: number): boolean { return this.irregular.has(q); }
  irrAdd(q: number): void { this.irregular.add(q); }
  irrDelete(q: number): void { this.irregular.delete(q); }
  get irrSize(): number { return this.irregular.size; }
}

/**
 * The law's state as addressed words of ParticleMemory, above the program's window, where the
 * program cannot reach: a core page (x1..x31, pc, counters, syscon), a bitmap of irregular
 * arrival addresses, the input tape, the output tape and the history, which grows on demand
 * (ParticleMemory.growGuestRam). Every access is a particle read or write. A slot is blank
 * before it is written and blanked when it is consumed, so these writes keep nothing that the
 * history or the state does not hold. The output leaves only when `outBytes` is read at the
 * boundary.
 */
export class ParticleCore implements CoreState {
  readonly where = 'ParticleMemory regions above the program window';
  readonly layout: { core: number; bitmap: number; input: number; output: number; outputCapacity: number; table: number; history: number };
  private static readonly W = { PC: 32, TOP: 33, OUTLEN: 34, INPOS: 35, INLEN: 36, SYSCON: 37, SYSCON_SET: 38, SEQ: 39, IRR: 40 } as const;
  private readonly m: ParticleLawMemory;
  constructor(m: ParticleLawMemory, input: Uint8Array, outputCapacity = 1 << 20) {
    this.m = m;
    const page = (n: number) => Math.ceil(n / 4096) * 4096;
    const core = page(m.windowBytes);
    const bitmap = core + 4096;
    const input0 = bitmap + page(Math.ceil(m.windowBytes / 4 / 8) || 4);
    const output = input0 + page(input.length || 4);
    const table = output + page(outputCapacity);
    const history = table + page(Rv32CodeTable.regionBytes(m.windowBytes));
    this.layout = { core, bitmap, input: input0, output, outputCapacity, table, history };
    m.ensure(history + 4096);
    // load: a blank core page and the input tape (a boundary step before the run, like the image)
    for (let i = 0; i < 64; i++) m.setCoreWord(core + 4 * i, 0);
    for (let i = 0; i < input.length; i += 4) {
      let w = 0;
      for (let k = 0; k < 4 && i + k < input.length; k++) w |= input[i + k] << (8 * k);
      m.setCoreWord(input0 + i, w);
    }
    this.set(ParticleCore.W.INLEN, input.length);
  }
  private get(i: number): number { return this.m.coreWord(this.layout.core + 4 * i); }
  private set(i: number, v: number): void { this.m.setCoreWord(this.layout.core + 4 * i, v); }
  reg(k: number): number { return k ? this.get(k) : 0; }
  setReg(k: number, v: number): void { if (k) this.set(k, v); }
  get pc(): number { return this.get(ParticleCore.W.PC); }
  set pc(v: number) { this.set(ParticleCore.W.PC, v); }
  get seq(): number { return this.get(ParticleCore.W.SEQ); }
  set seq(v: number) { this.set(ParticleCore.W.SEQ, v); }
  get historyLength(): number { return this.get(ParticleCore.W.TOP); }
  push(e: number, bits: number, col: number): void {
    const top = this.historyLength;
    const at = this.layout.history + 8 * top;
    this.m.ensure(at + 8);
    this.m.setCoreWord(at, e % 2 ** 32);
    this.m.setCoreWord(at + 4, Math.floor(e / 2 ** 32) | (bits << 8) | (col << 16));
    this.set(ParticleCore.W.TOP, top + 1);
  }
  pop() {
    const top = this.historyLength;
    if (!top) return undefined;
    const at = this.layout.history + 8 * (top - 1);
    const lo = this.m.coreWord(at), hi = this.m.coreWord(at + 4);
    this.m.setCoreWord(at, 0);
    this.m.setCoreWord(at + 4, 0);
    this.set(ParticleCore.W.TOP, top - 1);
    return { e: (hi & 0xff) * 2 ** 32 + lo, bits: (hi >>> 8) & 0xff, col: (hi >>> 16) & 0xff };
  }
  /** history entries, read for inspection (a boundary read) */
  entries(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.historyLength; i++) {
      const at = this.layout.history + 8 * i;
      out.push((this.m.coreWord(at + 4) & 0xff) * 2 ** 32 + this.m.coreWord(at));
    }
    return out;
  }
  get outLength(): number { return this.get(ParticleCore.W.OUTLEN); }
  outPush(b: number): void {
    const n = this.outLength;
    const at = this.layout.output + (n & ~3);
    const w = this.m.coreWord(at);
    this.m.setCoreWord(at, (w | ((b & 0xff) << (8 * (n & 3)))) >>> 0);
    this.set(ParticleCore.W.OUTLEN, n + 1);
  }
  outPop(): number | undefined {
    const n = this.outLength;
    if (!n) return undefined;
    const at = this.layout.output + ((n - 1) & ~3), sh = 8 * ((n - 1) & 3);
    const w = this.m.coreWord(at);
    this.m.setCoreWord(at, (w & ~(0xff << sh)) >>> 0);
    this.set(ParticleCore.W.OUTLEN, n - 1);
    return (w >>> sh) & 0xff;
  }
  outBytes(): Uint8Array {
    const n = this.outLength, out = new Uint8Array(n);
    for (let i = 0; i < n; i += 4) {
      const w = this.m.coreWord(this.layout.output + i);
      for (let k = 0; k < 4 && i + k < n; k++) out[i + k] = (w >>> (8 * k)) & 0xff;
    }
    return out;
  }
  inByte(i: number): number { return (this.m.coreWord(this.layout.input + (i & ~3)) >>> (8 * (i & 3))) & 0xff; }
  get inLength(): number { return this.get(ParticleCore.W.INLEN); }
  get inPos(): number { return this.get(ParticleCore.W.INPOS); }
  set inPos(v: number) { this.set(ParticleCore.W.INPOS, v); }
  get syscon(): number | null { return this.get(ParticleCore.W.SYSCON_SET) ? this.get(ParticleCore.W.SYSCON) : null; }
  set syscon(v: number | null) {
    this.set(ParticleCore.W.SYSCON, v ?? 0);
    this.set(ParticleCore.W.SYSCON_SET, v === null ? 0 : 1);
  }
  /** irregular arrival addresses: a bit per word of the program window; outside it, always irregular */
  private bit(q: number): [number, number] | undefined {
    const o = u32(q) - RV32_RAM_BASE;
    if (o < 0 || o >= this.m.windowBytes || o & 3) return undefined;
    const wi = o >>> 2;
    return [this.layout.bitmap + 4 * (wi >>> 5), 1 << (wi & 31)];
  }
  irrHas(q: number): boolean {
    const b = this.bit(q);
    return b ? (this.m.coreWord(b[0]) & b[1]) !== 0 : true;
  }
  irrAdd(q: number): void {
    const b = this.bit(q);
    if (!b) return;
    this.m.setCoreWord(b[0], (this.m.coreWord(b[0]) | b[1]) >>> 0);
    this.set(ParticleCore.W.IRR, this.irrSize + 1);
  }
  irrDelete(q: number): void {
    const b = this.bit(q);
    if (!b) return;
    this.m.setCoreWord(b[0], (this.m.coreWord(b[0]) & ~b[1]) >>> 0);
    this.set(ParticleCore.W.IRR, this.irrSize - 1);
  }
  get irrSize(): number { return this.get(ParticleCore.W.IRR); }
}

// ── decode: routing of fixed bit fields ─────────────────────────────────────

export type Rv32Op =
  | 'lui' | 'auipc' | 'jal' | 'jalr'
  | 'beq' | 'bne' | 'blt' | 'bge' | 'bltu' | 'bgeu'
  | 'lb' | 'lh' | 'lw' | 'lbu' | 'lhu' | 'sb' | 'sh' | 'sw'
  | 'addi' | 'slti' | 'sltiu' | 'xori' | 'ori' | 'andi' | 'slli' | 'srli' | 'srai'
  | 'add' | 'sub' | 'sll' | 'slt' | 'sltu' | 'xor' | 'srl' | 'sra' | 'or' | 'and'
  | 'mul' | 'mulh' | 'mulhsu' | 'mulhu' | 'div' | 'divu' | 'rem' | 'remu'
  | 'fence';

export interface Rv32Ins {
  readonly op: Rv32Op;
  readonly rd: number;
  readonly rs1: number;
  readonly rs2: number;
  readonly imm: number;
}

export class Rv32Fault extends Error {}

const R_OPS: Record<string, Rv32Op> = {
  '0:0': 'add', '32:0': 'sub', '0:1': 'sll', '0:2': 'slt', '0:3': 'sltu', '0:4': 'xor', '0:5': 'srl', '32:5': 'sra', '0:6': 'or', '0:7': 'and',
  '1:0': 'mul', '1:1': 'mulh', '1:2': 'mulhsu', '1:3': 'mulhu', '1:4': 'div', '1:5': 'divu', '1:6': 'rem', '1:7': 'remu',
};
const I_OPS: Rv32Op[] = ['addi', 'slli', 'slti', 'sltiu', 'xori', 'srli', 'ori', 'andi'];
const B_OPS: (Rv32Op | null)[] = ['beq', 'bne', null, null, 'blt', 'bge', 'bltu', 'bgeu'];
const L_OPS: (Rv32Op | null)[] = ['lb', 'lh', 'lw', null, 'lbu', 'lhu', null, null];
const S_OPS: (Rv32Op | null)[] = ['sb', 'sh', 'sw', null, null, null, null, null];

/** One instruction word → its fields, or a fault for words outside user-level RV32IM. */
export function decodeRv32(w: number): Rv32Ins {
  const opc = w & 0x7f;
  const rd = (w >>> 7) & 31;
  const f3 = (w >>> 12) & 7;
  const rs1 = (w >>> 15) & 31;
  const rs2 = (w >>> 20) & 31;
  const f7 = w >>> 25;
  const iImm = w >> 20;
  const sImm = ((w >> 25) << 5) | ((w >>> 7) & 31);
  const bImm = ((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1);
  const jImm = ((w >> 31) << 20) | (((w >>> 12) & 255) << 12) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 1023) << 1);
  const bad = (why: string): never => {
    throw new Rv32Fault(`illegal instruction 0x${u32(w).toString(16).padStart(8, '0')}: ${why}`);
  };
  switch (opc) {
    case 0x37: return { op: 'lui', rd, rs1: 0, rs2: 0, imm: w & 0xfffff000 };
    case 0x17: return { op: 'auipc', rd, rs1: 0, rs2: 0, imm: w & 0xfffff000 };
    case 0x6f: return { op: 'jal', rd, rs1: 0, rs2: 0, imm: jImm };
    case 0x67:
      if (f3) bad('jalr funct3');
      return { op: 'jalr', rd, rs1, rs2: 0, imm: iImm };
    case 0x63: return { op: B_OPS[f3] ?? bad('branch funct3'), rd: 0, rs1, rs2, imm: bImm };
    case 0x03: return { op: L_OPS[f3] ?? bad('load funct3'), rd, rs1, rs2: 0, imm: iImm };
    case 0x23: return { op: S_OPS[f3] ?? bad('store funct3'), rd: 0, rs1, rs2, imm: sImm };
    case 0x13: {
      let op = I_OPS[f3];
      if (f3 === 1 && f7 !== 0) bad('slli funct7');
      if (f3 === 5) {
        if (f7 === 32) op = 'srai';
        else if (f7 !== 0) bad('srli/srai funct7');
      }
      return { op, rd, rs1, rs2: 0, imm: f3 === 1 || f3 === 5 ? rs2 : iImm };
    }
    case 0x33: return { op: R_OPS[`${f7}:${f3}`] ?? bad('funct7/funct3'), rd, rs1, rs2, imm: 0 };
    case 0x0f:
      if (f3 !== 0) bad('fence.i and other fences are outside user-level RV32IM');
      return { op: 'fence', rd: 0, rs1: 0, rs2: 0, imm: 0 };
    case 0x73: return bad('ecall, ebreak and CSRs are outside user-level RV32IM');
    case 0x2f: return bad('the A extension is outside RV32IM');
    default: return bad(`opcode 0x${opc.toString(16)}`);
  }
}

/**
 * Decode by routing and lifts. The fields and immediates are routes of the word's fixed bits
 * (sign extension is fan-out of bit 31); the classification is lift comparisons: the opcode's
 * five high bits against each family, then funct3 and funct7 against the family's values. The
 * operation is read from those lift outputs. The result equals `decodeRv32` on every word
 * (tests/rv32-word-law.test.ts), which stays as the reference decoder.
 */
export function decodeRv32ByLifts(w: number): { ins: Rv32Ins; lifts: number } {
  const C = new Circuit();
  const W = C.input(BigInt(u32(w)));
  const field = (sh: number, bits: number) => C.route(W, (v) => (v >> BigInt(sh)) & ((1n << BigInt(bits)) - 1n));
  const is = (f: number, k: number, bits: number) => C.v[binCircuit(C, 'eq', f, C.input(BigInt(k)), bits)] === 1n;
  const finish = (ins: Rv32Ins | null) => {
    const lifts = 2 * C.tape.length + 1;
    C.uncompute();
    if (!ins) decodeRv32(w); // throws the reference decoder's fault for this word
    return { ins: ins!, lifts };
  };
  const low = field(0, 2), opc = field(2, 5), f3w = field(12, 3), f7w = field(25, 7);
  const rd = Number(C.v[field(7, 5)]), rs1 = Number(C.v[field(15, 5)]), rs2 = Number(C.v[field(20, 5)]);
  const imm = (spec: (v: bigint) => bigint) => Number(BigInt.asIntN(32, C.v[C.route(W, spec)]));
  const sx = (v: bigint, bits: number) => BigInt.asIntN(bits, v);
  const iImm = () => imm((v) => sx(v >> 20n, 12));
  const sImm = () => imm((v) => sx(((v >> 25n) << 5n) | ((v >> 7n) & 31n), 12));
  const bImm = () => imm((v) => sx((((v >> 31n) & 1n) << 12n) | (((v >> 7n) & 1n) << 11n) | (((v >> 25n) & 63n) << 5n) | (((v >> 8n) & 15n) << 1n), 13));
  const jImm = () => imm((v) => sx((((v >> 31n) & 1n) << 20n) | (((v >> 12n) & 255n) << 12n) | (((v >> 20n) & 1n) << 11n) | (((v >> 21n) & 1023n) << 1n), 21));
  const uImm = () => imm((v) => v & 0xfffff000n);
  const f3 = () => { for (let k = 0; k < 8; k++) if (is(f3w, k, 3)) return k; return -1; };
  if (!is(low, 3, 2)) return finish(null);
  if (is(opc, 0x0d, 5)) return finish({ op: 'lui', rd, rs1: 0, rs2: 0, imm: uImm() });
  if (is(opc, 0x05, 5)) return finish({ op: 'auipc', rd, rs1: 0, rs2: 0, imm: uImm() });
  if (is(opc, 0x1b, 5)) return finish({ op: 'jal', rd, rs1: 0, rs2: 0, imm: jImm() });
  if (is(opc, 0x19, 5)) return finish(is(f3w, 0, 3) ? { op: 'jalr', rd, rs1, rs2: 0, imm: iImm() } : null);
  if (is(opc, 0x18, 5)) { const op = B_OPS[f3()]; return finish(op ? { op, rd: 0, rs1, rs2, imm: bImm() } : null); }
  if (is(opc, 0x00, 5)) { const op = L_OPS[f3()]; return finish(op ? { op, rd, rs1, rs2: 0, imm: iImm() } : null); }
  if (is(opc, 0x08, 5)) { const op = S_OPS[f3()]; return finish(op ? { op, rd: 0, rs1, rs2, imm: sImm() } : null); }
  if (is(opc, 0x04, 5)) {
    const k = f3();
    let op: Rv32Op | null = I_OPS[k];
    if (k === 1 && !is(f7w, 0, 7)) op = null;
    if (k === 5) op = is(f7w, 0, 7) ? 'srli' : is(f7w, 32, 7) ? 'srai' : null;
    return finish(op ? { op, rd, rs1, rs2: 0, imm: k === 1 || k === 5 ? rs2 : iImm() } : null);
  }
  if (is(opc, 0x0c, 5)) {
    const k = f3();
    const f7 = is(f7w, 0, 7) ? 0 : is(f7w, 1, 7) ? 1 : is(f7w, 32, 7) ? 32 : -1;
    const op = R_OPS[`${f7}:${k}`];
    return finish(op ? { op, rd, rs1, rs2, imm: 0 } : null);
  }
  if (is(opc, 0x03, 5)) return finish(is(f3w, 0, 3) ? { op: 'fence', rd: 0, rs1: 0, rs2: 0, imm: 0 } : null);
  return finish(null);
}

const ALU: Partial<Record<Rv32Op, BinFn>> = {
  add: 'add', sub: 'sub', sll: 'shl', slt: 'slt', sltu: 'ult', xor: 'xor', srl: 'lshr', sra: 'ashr', or: 'or', and: 'and',
  mul: 'mul', div: 'sdiv', divu: 'udiv', rem: 'srem', remu: 'urem',
  addi: 'add', slti: 'slt', sltiu: 'ult', xori: 'xor', ori: 'or', andi: 'and', slli: 'shl', srli: 'lshr', srai: 'ashr',
};
const BRANCH: Partial<Record<Rv32Op, BinFn>> = { beq: 'eq', bne: 'ne', blt: 'slt', bge: 'sge', bltu: 'ult', bgeu: 'uge' };
const LOAD: Partial<Record<Rv32Op, { n: number; signed: boolean }>> = {
  lb: { n: 1, signed: true }, lh: { n: 2, signed: true }, lw: { n: 4, signed: false }, lbu: { n: 1, signed: false }, lhu: { n: 2, signed: false },
};
const STORE: Partial<Record<Rv32Op, number>> = { sb: 1, sh: 2, sw: 4 };
/** ALU ops whose second operand is the immediate. */
const IMM_ALU = new Set<Rv32Op>(['addi', 'slti', 'sltiu', 'xori', 'ori', 'andi', 'slli', 'srli', 'srai']);

/** Instructions that write no register. */
const NO_RD = new Set<Rv32Op>(['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'sb', 'sh', 'sw', 'fence']);

/** rd ← rd ⊕ c, rd + c or rd − c with c not rd itself: invertible in place, so nothing is saved. */
function isInPlace(d: Rv32Ins): boolean {
  if (d.rd === 0) return false;
  if (d.op === 'addi' || d.op === 'xori') return d.rs1 === d.rd;
  if (d.op === 'add' || d.op === 'xor') return (d.rs1 === d.rd) !== (d.rs2 === d.rd);
  if (d.op === 'sub') return d.rs1 === d.rd && d.rs2 !== d.rd;
  return false;
}

// ── the law ─────────────────────────────────────────────────────────────────

export interface Rv32LawStats {
  instructions: number;
  /** Lifts of the circuits actually built and run (arithmetic, comparisons, addresses). */
  lifts: number;
  /** Fixed counts, not circuits: fetch, pc update, the store or device move, rd write, in-place update. */
  nominalLifts: number;
  exchanges: number;
  /** Non-sequential transfers. */
  transfers: number;
  /** Entries on the law's history (the memory's log is not counted here; see the bits). */
  peakHistoryEntries: number;
  /** History bits, the memory's retained bits included. */
  peakHistoryBits: number;
  /** The history bits at their peak, by what they record. */
  peakBits: HistoryBits;
  /** Steps that recorded a value in full (a register value, or bytes kept in the memory's log). */
  fullValueSteps: number;
  /** Addresses reached by an irregular arrival (jalr or unlisted) that the history still holds. */
  irregularTargets: number;
}

/** History bits by kind. */
export interface HistoryBits {
  /** values recorded in full: register values and their tag bits, and bytes in the memory's log */
  value: number;
  /** "unchanged" or "zero" tags */
  tag: number;
  /** places: another register, or a stack word */
  place: number;
  /** which way control arrived */
  control: number;
  /** UART input: whether a byte was read */
  device: number;
}

export interface Rv32LawOptions {
  readonly pc: number;
  readonly input?: Uint8Array;
  readonly maxSteps?: number;
  /** 'necessary' (default) records only what the state after a step does not hold; 'full' is the earlier scheme. */
  readonly history?: 'necessary' | 'full';
  /** The code the predecessor table is built from (the linked image's executable sections), or a table already built. Without it, every jump is an irregular arrival. */
  readonly code?: { readonly lo: number; readonly hi: number } | Rv32CodeTable;
}

/**
 * The direct jump and branch sources of each target, and the jalr sites, read from the code in
 * memory once. It only names candidate sources for the history: if the code later changes,
 * arrivals it does not name are recorded as irregular, so exactness never depends on it.
 */
export class Rv32CodeTable {
  readonly preds = new Map<number, number[]>();
  readonly jalrSites = new Map<number, number>();
  readonly jalrByIndex: number[] = [];
  readonly wordsRead: number;
  constructor(mem: LawMemory, lo: number, hi: number) {
    let n = 0;
    for (let p = u32(u32(lo) & ~3); p + 4 <= u32(hi); p += 4) { // u32 again: & is signed
      if (!mem.inRange(p, 4)) continue;
      n++;
      let d: Rv32Ins;
      try { d = decodeRv32ByLifts(mem.load(p, 4)).ins; } catch { continue; }
      if (d.op === 'jalr') { this.jalrSites.set(p, this.jalrByIndex.length); this.jalrByIndex.push(p); }
      if (d.op !== 'jal' && !BRANCH[d.op]) continue;
      const t = u32(p + d.imm);
      if (t & 3) continue;
      const list = this.preds.get(t) ?? [];
      if (!list.includes(p)) list.push(p);
      this.preds.set(t, list);
    }
    this.wordsRead = n;
  }
  private stored?: { m: ParticleLawMemory; at: number; lists: number; jalr: number; window: number };
  /**
   * Write the table into ParticleMemory at `at` (a load step before the run) and look it up
   * there from then on: an index word per program word (source count and list start, or the
   * jalr-site index + 1), then the source lists and the jalr addresses. Idempotent.
   */
  storeIn(m: ParticleLawMemory, at: number): void {
    if (this.stored) return;
    const window = m.windowBytes >>> 2;
    const lists = at + 8 * window;
    let k = 0;
    for (const [t, ps] of this.preds) {
      const i = u32(t) - RV32_RAM_BASE;
      if (i < 0 || i >= m.windowBytes) continue;
      m.setCoreWord(at + 8 * (i >>> 2), (k << 8) | Math.min(ps.length, 255));
      for (const p of ps.slice(0, 255)) m.setCoreWord(lists + 4 * k++, p);
    }
    const jalr = lists + 4 * k;
    this.jalrByIndex.forEach((p, idx) => {
      m.setCoreWord(at + 8 * ((u32(p) - RV32_RAM_BASE) >>> 2) + 4, idx + 1);
      m.setCoreWord(jalr + 4 * idx, p);
    });
    this.stored = { m, at, lists, jalr, window };
  }
  /** Bytes the stored table needs (an upper bound) for a program window. */
  static regionBytes(windowBytes: number): number {
    return 8 * (windowBytes >>> 2) + 8 * (windowBytes >>> 2) + 4096;
  }
  predsOf(q: number): number[] | undefined {
    const st = this.stored;
    if (!st) return this.preds.get(q);
    const i = u32(q) - RV32_RAM_BASE;
    if (i < 0 || i >= st.m.windowBytes || i & 3) return undefined;
    const e = st.m.coreWord(st.at + 8 * (i >>> 2));
    const n = e & 0xff;
    if (!n) return undefined;
    const out: number[] = [];
    for (let j = 0; j < n; j++) out.push(st.m.coreWord(st.lists + 4 * ((e >>> 8) + j)));
    return out;
  }
  jalrIndex(p: number): number | undefined {
    const st = this.stored;
    if (!st) return this.jalrSites.get(p);
    const i = u32(p) - RV32_RAM_BASE;
    if (i < 0 || i >= st.m.windowBytes || i & 3) return undefined;
    const v = st.m.coreWord(st.at + 8 * (i >>> 2) + 4);
    return v ? v - 1 : undefined;
  }
  jalrAt(idx: number): number | undefined {
    const st = this.stored;
    if (!st) return this.jalrByIndex[idx];
    if (idx < 0 || idx >= this.jalrByIndex.length) return undefined;
    return st.m.coreWord(st.jalr + 4 * idx);
  }
}

/** What one instruction will do, worked out before anything changes. */
interface Plan {
  readonly d: Rv32Ins;
  readonly next: number;
  readonly rd?: { readonly value: number; readonly inPlace: boolean };
  readonly store?: { readonly a: number; readonly n: number; readonly v: number; readonly device: boolean };
  readonly device?: { readonly kind: 'rbr' | 'lsr'; readonly n: number; readonly signed: boolean };
}

// history entries are numbers: payload * 16 + kind
const K = { SAME: 0, ZERO: 1, REG: 2, STACK: 3, VALUE: 4, LOGGED: 5, DEVICE: 6, WAY: 7, IRREG: 8, SEQ: 9, FROM: 10 } as const;
const entry = (kind: number, payload: number) => payload * 16 + kind;
const kindOf = (e: number) => e % 16;
const payloadOf = (e: number) => Math.floor(e / 16);
/**
 * The stack words a place can name, as offsets from sp. Chosen by measurement (ParticleMemory):
 * a 16-slot window found 1,218 old values on calls(14), nearly all at sp−4..sp+12, and 45 in
 * about half a million tries on training example 01, where each failed try costs particle
 * reads. Eight slots: local_array(7) 10.11 bits/instruction (16 slots: 8.75; 4 slots: 11.35).
 */
const STACK_OFFSETS = [-8, -4, 4, 8, 12, 16, 20, 24] as const;
const BITS = { SAME: 2, ZERO: 2, REG: 7, STACK: 3 + Math.log2(STACK_OFFSETS.length), VALUE: 35, LOGGED: 3 } as const;
const IRREGULAR = -1;
const bitsFor = (n: number) => (n <= 1 ? 0 : 32 - Math.clz32(n - 1));

const COLS: (keyof HistoryBits)[] = ['value', 'tag', 'place', 'control', 'device'];

export class Rv32WordLaw {
  /** The law's own state: ParticleMemory regions when the memory is ParticleMemory, host arrays beside MapMemory. */
  readonly core: CoreState;
  /** x0..x31, a view onto the core */
  readonly x: Uint32Array;
  private hbits = 0;
  private readonly live: HistoryBits = { value: 0, tag: 0, place: 0, control: 0, device: 0 };
  readonly input: Uint8Array;
  readonly stats: Rv32LawStats = {
    instructions: 0, lifts: 0, nominalLifts: 0, exchanges: 0, transfers: 0, peakHistoryEntries: 0, peakHistoryBits: 0,
    peakBits: { value: 0, tag: 0, place: 0, control: 0, device: 0 }, fullValueSteps: 0, irregularTargets: 0,
  };
  readonly mem: LawMemory;
  readonly history: 'necessary' | 'full';
  private readonly maxSteps: number;
  /** direct jump and branch sources by target, and the jalr sites (from the code at construction) */
  private readonly table: Rv32CodeTable | undefined;
  private readonly jalrBits: number;
  constructor(mem: LawMemory, opts: Rv32LawOptions) {
    this.mem = mem;
    this.input = opts.input ?? new Uint8Array();
    this.core = mem instanceof ParticleLawMemory ? new ParticleCore(mem, this.input) : new HostCore(this.input);
    const core = this.core;
    this.x = core instanceof HostCore ? core.x : (new Proxy(new Uint32Array(32), {
      get(t, k) {
        if (typeof k === 'string') {
          const i = Number(k);
          if (Number.isInteger(i) && i >= 0 && i < 32) return core.reg(i);
          if (k === 'length') return 32;
        }
        if (k === Symbol.iterator) return function* () { for (let i = 0; i < 32; i++) yield core.reg(i); };
        return Reflect.get(t, k);
      },
      set(_t, k, v) {
        core.setReg(Number(k), Number(v) >>> 0);
        return true;
      },
    }) as Uint32Array);
    this.pc = u32(opts.pc);
    this.maxSteps = opts.maxSteps ?? 50_000_000;
    this.history = opts.history ?? 'necessary';
    const c = opts.code;
    this.table = !c || this.history !== 'necessary' ? undefined : c instanceof Rv32CodeTable ? c : new Rv32CodeTable(mem, c.lo, c.hi);
    this.jalrBits = bitsFor(this.table?.jalrByIndex.length ?? 0);
    if (this.table && this.core instanceof ParticleCore && mem instanceof ParticleLawMemory) this.table.storeIn(mem, this.core.layout.table);
  }

  get pc(): number { return this.core.pc; }
  set pc(v: number) { this.core.pc = v; }
  /** Instructions since the last non-sequential transfer ('full' history only). */
  get seq(): number { return this.core.seq; }
  set seq(v: number) { this.core.seq = v; }
  get syscon(): number | null { return this.core.syscon; }
  set syscon(v: number | null) { this.core.syscon = v; }
  get inPos(): number { return this.core.inPos; }
  set inPos(v: number) { this.core.inPos = v; }
  /** The history entries (host arrays: the live array; ParticleMemory: read at the boundary). */
  get H(): number[] { return this.core instanceof HostCore ? this.core.H : (this.core as ParticleCore).entries(); }
  get historyLength(): number { return this.core.historyLength; }
  /** The output tape (host arrays: the live array; ParticleMemory: read at the boundary). */
  get output(): number[] { return this.core instanceof HostCore ? this.core.out : Array.from(this.core.outBytes()); }
  outputBytes(): Uint8Array { return this.core.outBytes(); }

  // ── primitives ──
  private push(v: number, bits: number, kind: keyof HistoryBits): void {
    this.core.push(v, bits, COLS.indexOf(kind));
    this.hbits += bits;
    this.live[kind] += bits;
    this.stats.exchanges++;
    this.notePeak();
  }
  private notePeak(): void {
    const n = this.core.historyLength;
    if (n > this.stats.peakHistoryEntries) this.stats.peakHistoryEntries = n;
    const memBits = this.mem.retainedBits();
    const bits = this.hbits + memBits;
    if (bits > this.stats.peakHistoryBits) {
      this.stats.peakHistoryBits = bits;
      Object.assign(this.stats.peakBits, this.live);
      this.stats.peakBits.value += memBits;
    }
  }
  private pop(): number {
    const r = this.core.pop();
    if (r === undefined) throw new Error('state_mismatch: history empty');
    this.hbits -= r.bits;
    this.live[COLS[r.col]] -= r.bits;
    this.stats.exchanges++;
    return r.e;
  }
  /** Decode by routing and lifts (decodeRv32ByLifts); its lifts are counted with the step's. */
  private decode(word: number): Rv32Ins {
    const r = decodeRv32ByLifts(word);
    this.stats.lifts += r.lifts;
    return r.ins;
  }
  /** c ? x : y by the mux lift (c is 0 or 1). */
  private select(c: number, x: number, y: number): number {
    const C = new Circuit();
    const out = mux(C, C.input(BigInt(c & 1)), C.input(BigInt(u32(x))), C.input(BigInt(u32(y))), 32);
    const v = Number(C.v[out] & 0xffffffffn);
    this.stats.lifts += 2 * C.tape.length + 1;
    C.uncompute();
    return v >>> 0;
  }
  /** f(a, b) by its lift circuit: compute, copy out, uncompute (checked). */
  private calc(fn: BinFn, a: number, b: number, w = 32): number {
    const C = new Circuit();
    const ext = (v: number) => (w === 64 ? BigInt.asUintN(64, BigInt(v | 0)) : BigInt(u32(v)));
    const out = binCircuit(C, fn, C.input(ext(a)), C.input(ext(b)), w);
    const v = C.v[out];
    this.stats.lifts += 2 * C.tape.length + 1;
    C.uncompute();
    return w === 64 ? Number((v >> 32n) & 0xffffffffn) : Number(v & 0xffffffffn);
  }
  private mulHigh(op: 'mulh' | 'mulhsu' | 'mulhu', a: number, b: number): number {
    const C = new Circuit();
    const ea = op === 'mulhu' ? BigInt(u32(a)) : BigInt.asUintN(64, BigInt(a | 0));
    const eb = op === 'mulh' ? BigInt.asUintN(64, BigInt(b | 0)) : BigInt(u32(b));
    const out = binCircuit(C, 'mul', C.input(ea), C.input(eb), 64);
    const v = C.v[out];
    this.stats.lifts += 2 * C.tape.length + 1;
    C.uncompute();
    return Number((v >> 32n) & 0xffffffffn);
  }
  /** Fetch: the code word at p, by the same addressed access as a data load. */
  private fetch(p: number): number {
    if (p & 3) throw new Rv32Fault(`instruction address 0x${u32(p).toString(16)} is not aligned`);
    if (this.overlapsDevice(p, 4) || !this.mem.inRange(p, 4)) throw new Rv32Fault(`no memory to fetch from at 0x${u32(p).toString(16)}`);
    this.stats.exchanges += 2;
    this.stats.nominalLifts += 1;
    return this.mem.load(p, 4);
  }
  private overlapsDevice(a: number, n: number): boolean {
    const ranges: [number, number][] = [[DEVICE.UART_BASE, 8], [DEVICE.SYSCON, 4]];
    return ranges.some(([base, len]) => u32(a) < base + len && u32(a) + n > base);
  }
  private isDeviceRegister(a: number): boolean {
    return a === DEVICE.UART_BASE || a === DEVICE.UART_LSR || a === DEVICE.SYSCON;
  }
  private lsr(): number {
    return 0x60 | (this.core.inPos < this.core.inLength ? 1 : 0);
  }

  /** The effect of d at p on the current state, checked for faults; nothing changes. */
  private plan(d: Rv32Ins, p: number, forUndo = false): Plan {
    const X = this.x;
    const a = X[d.rs1];
    const b = X[d.rs2];
    let next = this.calc('add', p, 4); // the next position, by lifts
    const target = (t: number) => {
      if (t & 3) throw new Rv32Fault(`jump to unaligned address 0x${u32(t).toString(16)}`);
      return u32(t);
    };
    const fn = ALU[d.op];
    if (fn) {
      const value = this.calc(fn, a, IMM_ALU.has(d.op) ? u32(d.imm) : b);
      return { d, next, rd: { value, inPlace: isInPlace(d) } };
    }
    if (d.op === 'mulh' || d.op === 'mulhsu' || d.op === 'mulhu') return { d, next, rd: { value: this.mulHigh(d.op, a, b), inPlace: false } };
    if (d.op === 'lui') return { d, next, rd: { value: u32(d.imm), inPlace: false } };
    if (d.op === 'auipc') return { d, next, rd: { value: this.calc('add', p, u32(d.imm)), inPlace: false } };
    if (d.op === 'jal') return { d, next: target(this.calc('add', p, u32(d.imm))), rd: { value: next, inPlace: false } };
    if (d.op === 'jalr') {
      const t = this.calc('and', this.calc('add', a, u32(d.imm)), 0xfffffffe);
      return { d, next: target(t), rd: { value: next, inPlace: false } };
    }
    const br = BRANCH[d.op];
    if (br) {
      // both positions by lifts, and the branch selects one by the mux lift
      next = target(this.select(this.calc(br, a, b), this.calc('add', p, u32(d.imm)), next));
      return { d, next };
    }
    const ld = LOAD[d.op];
    if (ld) {
      const addr = this.calc('add', a, u32(d.imm));
      if (this.isDeviceRegister(addr)) {
        if (addr === DEVICE.SYSCON) throw new Rv32Fault('load from syscon is not supported');
        return { d, next, device: { kind: addr === DEVICE.UART_LSR ? 'lsr' : 'rbr', n: ld.n, signed: ld.signed } };
      }
      if (this.overlapsDevice(addr, ld.n)) throw new Rv32Fault(`${ld.n}-byte load at 0x${addr.toString(16)} overlaps a device register`);
      if (!this.mem.inRange(addr, ld.n)) throw new Rv32Fault(`load from 0x${addr.toString(16)} outside memory`);
      const raw = this.mem.load(addr, ld.n);
      this.stats.exchanges += 2;
      const value = ld.signed ? sext(raw, 8 * ld.n) : raw;
      return { d, next, rd: { value, inPlace: false } };
    }
    const sn = STORE[d.op];
    if (sn) {
      const addr = this.calc('add', a, u32(d.imm));
      const v = sn === 4 ? b : b & ((1 << (8 * sn)) - 1);
      if (this.isDeviceRegister(addr)) {
        if (addr === DEVICE.UART_LSR) throw new Rv32Fault('store to the UART line status register is not supported');
        if (addr === DEVICE.SYSCON && this.syscon !== null && !forUndo) throw new Rv32Fault('syscon written twice');
        return { d, next, store: { a: addr, n: sn, v, device: true } };
      }
      if (this.overlapsDevice(addr, sn)) throw new Rv32Fault(`${sn}-byte store at 0x${addr.toString(16)} overlaps a device register`);
      if (addr < u32(p + 4) && addr + sn > p) throw new Rv32Fault(`store at 0x${addr.toString(16)} overwrites the instruction being executed`);
      if (!this.mem.inRange(addr, sn)) throw new Rv32Fault(`store to 0x${addr.toString(16)} outside memory`);
      return { d, next, store: { a: addr, n: sn, v: u32(v), device: false } };
    }
    return { d, next }; // fence
  }

  get stopped(): boolean {
    return this.syscon !== null;
  }

  // ── what the state after a step holds ──
  private loadWord(a: number): number {
    this.stats.exchanges += 2;
    return this.mem.load(a, 4);
  }
  /** Where the state holds `old` (n bytes): another register, or a stack word not under [ea, ea+en). */
  private findPlace(old: number, n: number, exceptReg: number, ea = 0, en = 0): number | undefined {
    for (let k = 1; k < 32; k++) if (k !== exceptReg && this.x[k] === old) return entry(K.REG, k);
    if (n !== 4) return undefined;
    const sp = this.x[2];
    for (let j = 0; j < STACK_OFFSETS.length; j++) {
      const a = u32(sp + STACK_OFFSETS[j]);
      if (a & 3 || (en && a < ea + en && a + 4 > ea) || this.overlapsDevice(a, 4) || !this.mem.inRange(a, 4)) continue;
      if (this.loadWord(a) === old) return entry(K.STACK, j);
    }
    return undefined;
  }
  /** The value a place names, read from the current state. */
  private readPlace(e: number, n: number): number {
    const k = kindOf(e), v = payloadOf(e);
    if (k === K.REG) return n === 4 ? this.x[v] : this.x[v] & ((1 << (8 * n)) - 1);
    if (k === K.STACK) return this.loadWord(u32(this.x[2] + STACK_OFFSETS[v]));
    throw new Error('state_mismatch: not a place');
  }
  private pushRecord(e: number): void {
    const k = kindOf(e);
    if (k === K.SAME) this.push(e, BITS.SAME, 'tag');
    else if (k === K.ZERO) this.push(e, BITS.ZERO, 'tag');
    else if (k === K.REG) this.push(e, BITS.REG, 'place');
    else this.push(e, BITS.STACK, 'place');
  }
  /** Can the instruction at a fall through to a+4? (read from memory; anything that does not decode cannot) */
  private fallsThrough(a: number): boolean {
    if (a & 3 || this.overlapsDevice(a, 4) || !this.mem.inRange(a, 4)) return false;
    let d: Rv32Ins;
    try { d = this.decode(this.loadWord(a)); } catch { return false; }
    return d.op !== 'jal' && d.op !== 'jalr';
  }
  /** The ways into q, in order: fall-through, the table's sources, irregular. `known` is the step's own instruction when it sits at q−4. */
  private waysInto(q: number, known?: Rv32Ins): number[] | 'fall-through only' {
    const table = this.table?.predsOf(q);
    const irr = this.core.irrHas(q);
    const ft = u32(q - 4);
    if (!table && !irr) return 'fall-through only';
    const ways: number[] = [];
    if (known ? known.op !== 'jal' && known.op !== 'jalr' : this.fallsThrough(ft)) ways.push(ft);
    if (table) for (const p of table) if (p !== ft) ways.push(p);
    if (irr) ways.push(IRREGULAR);
    return ways;
  }
  /** Record how control came from p to q (state after the step). */
  private recordArrival(p: number, q: number, d: Rv32Ins): void {
    const known = p === u32(q - 4) ? d : undefined;
    let ways = this.waysInto(q, known);
    if (ways === 'fall-through only' ? p === u32(q - 4) && d.op !== 'jal' && d.op !== 'jalr' : ways.includes(p)) {
      if (ways !== 'fall-through only' && ways.length > 1) this.push(entry(K.WAY, ways.indexOf(p)), bitsFor(ways.length), 'control');
      return;
    }
    // irregular: p is not among the ways the code names
    const added = this.core.irrHas(q) ? 0 : 1;
    if (added) { this.core.irrAdd(q); this.stats.irregularTargets = this.core.irrSize; }
    ways = this.waysInto(q, known) as number[];
    const site = this.table?.jalrIndex(p);
    // arithmetic, not bitwise: a pc above 2^31 must not turn negative
    const payload = site !== undefined ? added + 2 + site * 4 : added + (p >>> 2) * 4;
    this.push(entry(K.IRREG, payload), 2 + (site !== undefined ? this.jalrBits : 30), 'control');
    if (ways.length > 1) this.push(entry(K.WAY, ways.length - 1), bitsFor(ways.length), 'control');
  }
  /** The instruction before q, from the history and the state (inverse of recordArrival). */
  private recallArrival(q: number): number {
    const ways = this.waysInto(q);
    if (ways === 'fall-through only') return u32(q - 4);
    if (!ways.length) throw new Error(`state_mismatch: no way into 0x${q.toString(16)}`);
    let idx = 0;
    if (ways.length > 1) {
      const e = this.pop();
      if (kindOf(e) !== K.WAY) throw new Error('state_mismatch: expected a control record');
      idx = payloadOf(e);
      if (idx >= ways.length) throw new Error('state_mismatch: way index out of range');
    }
    const w = ways[idx];
    if (w !== IRREGULAR) return w;
    const e = this.pop();
    if (kindOf(e) !== K.IRREG) throw new Error('state_mismatch: expected an irregular arrival');
    const pl = payloadOf(e);
    if (pl % 2) { this.core.irrDelete(q); this.stats.irregularTargets = this.core.irrSize; }
    if (Math.floor(pl / 2) % 2) {
      const a = this.table?.jalrAt(Math.floor(pl / 4));
      if (a === undefined) throw new Error('state_mismatch: no such jalr site');
      return a;
    }
    return u32(Math.floor(pl / 4) * 4);
  }

  /** One application of the law. A fault throws before anything changes. */
  step(): void {
    if (this.syscon !== null) throw new Rv32Fault('the run has ended (syscon)');
    if (this.stats.instructions >= this.maxSteps) throw new Rv32Fault('step limit reached');
    const p = this.pc;
    const lifts0 = this.stats.lifts;
    const nominal0 = this.stats.nominalLifts;
    const ex0 = this.stats.exchanges;
    let plan: Plan;
    try {
      plan = this.plan(this.decode(this.fetch(p)), p);
    } catch (e) {
      this.stats.lifts = lifts0; // a fault changes nothing, the counters included
      this.stats.nominalLifts = nominal0;
      this.stats.exchanges = ex0;
      throw e;
    }
    const { d } = plan;
    const necessary = this.history === 'necessary';
    let full = false;
    // memory and devices
    if (plan.store) {
      const s = plan.store;
      if (!s.device) {
        if (!necessary) {
          this.mem.store(s.a, s.n, s.v);
          full = true;
        } else {
          const old = this.mem.load(s.a, s.n);
          this.stats.exchanges += 2;
          if (old === s.v) this.pushRecord(entry(K.SAME, 0)); // nothing to write
          else {
            const place = old === 0 ? entry(K.ZERO, 0) : this.findPlace(old, s.n, 0, s.a, s.n);
            if (place !== undefined) {
              this.mem.poke(s.a, s.n, s.v);
              this.pushRecord(place);
            } else {
              this.mem.store(s.a, s.n, s.v); // the old bytes go to the memory's log
              this.push(entry(K.LOGGED, 0), BITS.LOGGED, 'value');
              full = true;
            }
          }
        }
        this.stats.exchanges++;
      } else if (s.a === DEVICE.UART_BASE) {
        this.core.outPush(s.v & 0xff);
        this.stats.exchanges++;
      } else this.syscon = s.v;
      this.stats.nominalLifts++;
    }
    let rdValue = plan.rd?.value;
    if (plan.device) {
      const dv = plan.device;
      let raw: number;
      if (dv.kind === 'lsr') raw = this.lsr();
      else {
        // a read with no byte waiting gives 0 and consumes nothing; one history bit records which
        const has = this.core.inPos < this.core.inLength;
        raw = has ? this.core.inByte(this.core.inPos) : 0;
        if (has) this.core.inPos += 1;
        this.push(entry(K.DEVICE, has ? 1 : 0), 1, 'device');
      }
      rdValue = dv.signed ? sext(raw, 8 * dv.n) : raw;
      this.stats.nominalLifts++;
    }
    // the destination register
    if (rdValue !== undefined && d.rd !== 0) {
      const old = this.x[d.rd];
      this.x[d.rd] = rdValue;
      if (plan.rd?.inPlace) this.stats.nominalLifts += 2; // the five XOR phases of an in-place update (the inverse circuit is counted on unstep)
      else if (!necessary) {
        this.push(entry(K.VALUE, old), 32, 'value');
        full = true;
      } else if (old === rdValue) this.pushRecord(entry(K.SAME, 0));
      else if (old === 0) this.pushRecord(entry(K.ZERO, 0));
      else {
        const place = this.findPlace(old, 4, d.rd);
        if (place !== undefined) this.pushRecord(place);
        else {
          this.push(entry(K.VALUE, old), BITS.VALUE, 'value');
          full = true;
        }
      }
      this.stats.nominalLifts++;
    }
    // control
    if (plan.next !== u32(p + 4)) this.stats.transfers++;
    if (!necessary) {
      if (plan.next === u32(p + 4)) this.seq++;
      else {
        this.push(entry(K.SEQ, this.seq), Math.max(1, bitLength(this.seq)), 'control');
        this.push(entry(K.FROM, p >>> 2), 30, 'control');
        this.seq = 0;
      }
    } else this.recordArrival(p, plan.next, d);
    if (full) this.stats.fullValueSteps++;
    this.stats.nominalLifts += 1; // unfetch (the next pc is computed by lifts in plan)
    this.pc = plan.next;
    this.stats.instructions++;
    this.notePeak();
  }

  /** The exact inverse of `step`. */
  unstep(): void {
    const q = this.pc;
    let p: number;
    const necessary = this.history === 'necessary';
    if (!necessary) {
      if (this.seq > 0) {
        p = u32(q - 4);
        this.seq--;
      } else {
        const from = this.pop(), sq = this.pop();
        if (kindOf(from) !== K.FROM || kindOf(sq) !== K.SEQ) throw new Error('state_mismatch: expected a transfer record');
        p = u32(payloadOf(from) * 4);
        this.seq = payloadOf(sq);
      }
    } else p = this.recallArrival(q);
    if (p !== u32(q - 4)) this.stats.transfers--;
    const d = this.decode(this.fetch(p));
    // the destination register first: the plan needs the sources as they were
    const writes = d.rd !== 0 && !NO_RD.has(d.op);
    const cur = this.x[d.rd];
    let full = false;
    if (writes) {
      if (isInPlace(d)) {
        const other = d.op === 'addi' || d.op === 'xori' ? u32(d.imm) : this.x[d.rs1 === d.rd ? d.rs2 : d.rs1];
        this.x[d.rd] = d.op === 'add' || d.op === 'addi' ? this.calc('sub', cur, other) : d.op === 'sub' ? this.calc('add', cur, other) : this.calc('xor', cur, other);
      } else {
        const e = this.pop(); // pushed after any device bit
        const k = kindOf(e);
        if (k === K.VALUE) { this.x[d.rd] = payloadOf(e); full = true; }
        else if (k === K.SAME) this.x[d.rd] = cur;
        else if (k === K.ZERO) this.x[d.rd] = 0;
        else if (k === K.REG || k === K.STACK) this.x[d.rd] = this.readPlace(e, 4);
        else throw new Error(`state_mismatch: expected a register record at 0x${p.toString(16)}`);
      }
    }
    const plan = this.plan(d, p, true);
    if (plan.next !== q) throw new Error(`state_mismatch: the instruction at 0x${p.toString(16)} does not lead to 0x${q.toString(16)}`);
    let deviceLoad = false;
    if (plan.device) {
      deviceLoad = true;
      let raw: number;
      if (plan.device.kind === 'lsr') raw = this.lsr();
      else {
        const e = this.pop();
        if (kindOf(e) !== K.DEVICE) throw new Error('state_mismatch: expected a device record');
        if (payloadOf(e) === 1) { this.core.inPos -= 1; raw = this.core.inByte(this.core.inPos); } else raw = 0;
      }
      const v = plan.device.signed ? sext(raw, 8 * plan.device.n) : raw;
      if (d.rd !== 0 && cur !== v) throw new Error('state_mismatch: device load');
    }
    if (writes && !deviceLoad && plan.rd && plan.rd.value !== cur)
      throw new Error(`state_mismatch: x${d.rd} at 0x${p.toString(16)}`);
    if (plan.store) {
      const s = plan.store;
      if (!s.device) {
        if (this.mem.load(s.a, s.n) !== s.v) throw new Error('state_mismatch: store reversal found different memory');
        if (!necessary) { this.mem.undoStore(s.a, s.n); full = true; }
        else {
          const e = this.pop();
          const k = kindOf(e);
          if (k === K.LOGGED) { this.mem.undoStore(s.a, s.n); full = true; }
          else if (k === K.ZERO) this.mem.poke(s.a, s.n, 0);
          else if (k === K.REG || k === K.STACK) this.mem.poke(s.a, s.n, this.readPlace(e, s.n));
          else if (k !== K.SAME) throw new Error('state_mismatch: expected a store record');
        }
      } else if (s.a === DEVICE.UART_BASE) {
        if (this.core.outPop() !== (s.v & 0xff)) throw new Error('state_mismatch: output tape');
      } else {
        if (this.syscon !== s.v) throw new Error('state_mismatch: syscon');
        this.syscon = null;
      }
    }
    if (full) this.stats.fullValueSteps--;
    this.pc = p;
    this.stats.instructions--;
  }

  /** Steps until syscon is written, `until(pc)` holds, or a fault. */
  run(until: (pc: number) => boolean = () => false): { end: 'syscon' | 'until' } | { end: 'fault'; reason: string } {
    try {
      while (!this.stopped && !until(this.pc)) this.step();
      return { end: this.stopped ? 'syscon' : 'until' };
    } catch (e) {
      if (e instanceof Rv32Fault) return { end: 'fault', reason: e.message };
      throw e;
    }
  }

  rewind(): void {
    while (this.stats.instructions > 0) this.unstep();
  }

  snapshot() {
    return {
      x: Array.from(this.x), pc: this.pc, seq: this.seq, history: this.core.historyLength, irregular: this.core.irrSize, output: this.core.outLength, inPos: this.inPos,
      syscon: this.syscon, mem: this.mem.snapshot(),
    };
  }
}
