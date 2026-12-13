import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import { performance } from 'node:perf_hooks';
import { Aq8rRefMachine, ROM_WORDS } from './isa.ts';
import { MONITOR_ROM_WORDS } from './monitorRom.ts';
import { AQ8R_NETLIST, EXT, type Aq8rNetlist } from './netlist.ts';
import { RAM_TOTAL_JUNCTIONS, ROM_TOTAL_JUNCTIONS } from './junctionMemory.ts';

export const LANES_PER_GROUP = 32;
export const RAM_BYTES = 240;
export const RAM_BITS = RAM_BYTES * 8;
export const TOTAL_JUNCTIONS_PER_MACHINE =
  AQ8R_NETLIST.junctionCount + ROM_TOTAL_JUNCTIONS + RAM_TOTAL_JUNCTIONS; // 180,737

const IO_RX_HEAD = 0;
const IO_RX_TAIL = 1;
const IO_TX_TAIL = 2;
const IO_PROG_ADDR = 3;
const IO_PROG_HI = 4;
const IO_CYCLES = 5;
const IO_RX_RING_BASE = 8;
const IO_RX_RING_MASK = 127;
const IO_TX_RING_BASE = 40;
const IO_TX_RING_BYTES = 512;
const IO_TX_RING_MASK = 511;
const IO_PROG_RAM_BASE = 168;
const IO_STRIDE = 296;

interface CompiledTables {
  readonly totalCpuSignals: number;
  readonly phaseAGates: Uint32Array;
  readonly phaseBGates: Uint32Array;
  readonly latches: Uint32Array;
  readonly latchCount: number;
  readonly regQ: Uint32Array;
  readonly pcQ: Uint32Array;
  readonly stackQ: Uint32Array;
  readonly memAddrWires: Uint32Array;
  readonly memDataWires: Uint32Array;
  readonly flagZ: number;
  readonly flagC: number;
  readonly flagHalt: number;
  readonly memReadEnWire: number;
  readonly memWriteEnWire: number;
}

function compileTables(net: Aq8rNetlist = AQ8R_NETLIST): CompiledTables {
  const { inA, inB, combOrder } = net;
  const memDep = new Set<number>();
  for (let i = EXT.MEM_IN_BASE; i < EXT.MEM_IN_BASE + 8; i++) memDep.add(i);
  for (let i = 0; i < combOrder.length; i++) {
    const idx = combOrder[i];
    if (memDep.has(inA[idx]) || memDep.has(inB[idx])) memDep.add(idx);
  }
  const phaseANodes: number[] = [];
  const phaseBNodes: number[] = [];
  for (let i = 0; i < combOrder.length; i++) {
    const idx = combOrder[i];
    if (memDep.has(idx)) phaseBNodes.push(idx);
    else phaseANodes.push(idx);
  }
  const packGates = (nodes: number[]) => {
    const out = new Uint32Array(nodes.length * 3);
    for (let i = 0; i < nodes.length; i++) {
      const idx = nodes[i];
      out[i * 3 + 0] = idx;
      out[i * 3 + 1] = inA[idx];
      out[i * 3 + 2] = inB[idx];
    }
    return out;
  };
  const latches = new Uint32Array(net.latches.length * 9);
  for (let i = 0; i < net.latches.length; i++) {
    const l = net.latches[i];
    const b = i * 9;
    latches[b + 0] = l.dIn;
    latches[b + 1] = l.sm;
    latches[b + 2] = l.rm;
    latches[b + 3] = l.qm;
    latches[b + 4] = l.qmb;
    latches[b + 5] = l.ss;
    latches[b + 6] = l.rs;
    latches[b + 7] = l.q;
    latches[b + 8] = l.qb;
  }
  const regQ = new Uint32Array(32);
  for (let r = 0; r < 4; r++) {
    for (let bit = 0; bit < 8; bit++) regQ[r * 8 + bit] = net.regQ[r][bit];
  }
  const stackQ = new Uint32Array(48);
  for (let s = 0; s < 4; s++) {
    for (let bit = 0; bit < 12; bit++) stackQ[s * 12 + bit] = net.stackQ[s][bit];
  }
  return {
    totalCpuSignals: net.totalSignals,
    phaseAGates: packGates(phaseANodes),
    phaseBGates: packGates(phaseBNodes),
    latches,
    latchCount: net.latches.length,
    regQ,
    pcQ: new Uint32Array(net.pcQ),
    stackQ,
    memAddrWires: new Uint32Array(net.memAddrWires),
    memDataWires: new Uint32Array(net.memDataWires),
    flagZ: net.flagZ,
    flagC: net.flagC,
    flagHalt: net.flagHalt,
    memReadEnWire: net.memReadEnWire,
    memWriteEnWire: net.memWriteEnWire,
  };
}

let cachedTables: CompiledTables | null = null;
function getCompiledTables(): CompiledTables {
  if (!cachedTables) cachedTables = compileTables(AQ8R_NETLIST);
  return cachedTables;
}

function packSharedRom(romWords: Uint16Array): Uint32Array {
  const packed = new Uint32Array(16 * 64);
  const len = Math.min(ROM_WORDS, romWords.length);
  for (let addr = 0; addr < len; addr++) {
    const w = romWords[addr];
    if (w === 0) continue;
    const wi = addr >> 5;
    const mask = (1 << (addr & 31)) >>> 0;
    for (let slice = 0; slice < 16; slice++) {
      if ((w >>> slice) & 1) {
        packed[slice * 64 + wi] = (packed[slice * 64 + wi] | mask) >>> 0;
      }
    }
  }
  return packed;
}

function createInitialGroupSignals(numGroups: number, t: CompiledTables): Uint32Array {
  const stride = t.totalCpuSignals;
  const sig = new Uint32Array(numGroups * stride);
  for (let g = 0; g < numGroups; g++) {
    const base = g * stride;
    sig[base + EXT.CONST0] = 0;
    sig[base + EXT.CONST1] = 0xffffffff;
    for (let i = 0; i < t.latchCount; i++) {
      const lb = i * 9;
      sig[base + t.latches[lb + 1]] = 0xffffffff;
      sig[base + t.latches[lb + 2]] = 0xffffffff;
      sig[base + t.latches[lb + 3]] = 0;
      sig[base + t.latches[lb + 4]] = 0xffffffff;
      sig[base + t.latches[lb + 5]] = 0xffffffff;
      sig[base + t.latches[lb + 6]] = 0xffffffff;
      sig[base + t.latches[lb + 7]] = 0;
      sig[base + t.latches[lb + 8]] = 0xffffffff;
    }
  }
  return sig;
}

function nand32(a: number, b: number): number {
  return (~(a & b)) >>> 0;
}
function mux4(s: number, x0: number, x1: number): number {
  const ns = (~s) >>> 0;
  const g0 = (~(x0 & ns)) >>> 0;
  const g1 = (~(x1 & s)) >>> 0;
  return (~(g0 & g1)) >>> 0;
}
function mux3(s: number, ns: number, x0: number, x1: number): number {
  const g0 = (~(x0 & ns)) >>> 0;
  const g1 = (~(x1 & s)) >>> 0;
  return (~(g0 & g1)) >>> 0;
}
function and2(x: number, y: number): number {
  const n = (~(x & y)) >>> 0;
  return (~n) >>> 0;
}
function bitExpand(wbits: number, pos: number): number {
  return ((wbits >>> pos) & 1) !== 0 ? 0xffffffff : 0;
}
function reduce32Shared(wbits: number, a0: number, a1: number, a2: number, a3: number, a4: number): number {
  const r4 = (sh: number) =>
    mux4(a1, mux4(a0, bitExpand(wbits, sh), bitExpand(wbits, sh + 1)), mux4(a0, bitExpand(wbits, sh + 2), bitExpand(wbits, sh + 3)));
  const r8 = (sh: number) => mux4(a2, r4(sh), r4(sh + 4));
  const r16 = (sh: number) => mux4(a3, r8(sh), r8(sh + 8));
  return mux4(a4, r16(0), r16(16));
}
function evalU11SliceShared(
  packed: Uint32Array,
  sliceOff64: number,
  a0: number, a1: number, a2: number, a3: number, a4: number,
  a5: number, a6: number, a7: number, a8: number, a9: number, a10: number
): number {
  const q = (quarter: number): number => {
    const qBase = sliceOff64 + quarter * 16;
    const h = (half: number): number => {
      const hBase = qBase + half * 8;
      const g0 = mux4(
        a6,
        mux4(a5, reduce32Shared(packed[hBase + 0], a0, a1, a2, a3, a4), reduce32Shared(packed[hBase + 1], a0, a1, a2, a3, a4)),
        mux4(a5, reduce32Shared(packed[hBase + 2], a0, a1, a2, a3, a4), reduce32Shared(packed[hBase + 3], a0, a1, a2, a3, a4))
      );
      const g1 = mux4(
        a6,
        mux4(a5, reduce32Shared(packed[hBase + 4], a0, a1, a2, a3, a4), reduce32Shared(packed[hBase + 5], a0, a1, a2, a3, a4)),
        mux4(a5, reduce32Shared(packed[hBase + 6], a0, a1, a2, a3, a4), reduce32Shared(packed[hBase + 7], a0, a1, a2, a3, a4))
      );
      return mux4(a7, g0, g1);
    };
    return mux4(a8, h(0), h(1));
  };
  return mux4(a10, mux4(a9, q(0), q(1)), mux4(a9, q(2), q(3)));
}

function readPackedByte(buf: Uint32Array, baseWord: number, byteIdx: number): number {
  const word = buf[baseWord + (byteIdx >>> 2)];
  return (word >>> ((byteIdx & 3) * 8)) & 0xff;
}
function writePackedByte(buf: Uint32Array, baseWord: number, byteIdx: number, val: number): void {
  const wIdx = baseWord + (byteIdx >>> 2);
  const shift = (byteIdx & 3) * 8;
  buf[wIdx] = ((buf[wIdx] & ~(0xff << shift)) | ((val & 0xff) << shift)) >>> 0;
}
function readPackedWord16(buf: Uint32Array, baseWord: number, wordIdx: number): number {
  const word = buf[baseWord + (wordIdx >>> 1)];
  return (word >>> ((wordIdx & 1) * 16)) & 0xffff;
}
function writePackedWord16(buf: Uint32Array, baseWord: number, wordIdx: number, val: number): void {
  const wIdx = baseWord + (wordIdx >>> 1);
  const shift = (wordIdx & 1) * 16;
  buf[wIdx] = ((buf[wIdx] & ~(0xffff << shift)) | ((val & 0xffff) << shift)) >>> 0;
}

export interface ArrayMachineSnapshot {
  regs: [number, number, number, number];
  pc: number;
  z: number;
  c: number;
  halt: number;
  cycles: number;
}

/**
 * Exact 180,737-junction bit-sliced AQ-8R array (32 independent machines per Uint32 word).
 */
export class BitSlicedAq8rArray {
  readonly machineCount: number;
  readonly groupCount: number;
  private readonly tables: CompiledTables;
  private sigBuf: Uint32Array;
  private ramQBuf: Uint32Array;
  private ioBuf: Uint32Array;
  private sharedRom: Uint32Array = new Uint32Array(16 * 64);

  private readonly sA = new Uint32Array(8);
  private readonly sNa = new Uint32Array(8);
  private readonly sLo = new Uint32Array(16);
  private readonly sHi = new Uint32Array(15);
  private readonly sRowWe = new Uint32Array(RAM_BYTES);
  private readonly sRamOut = new Uint32Array(8);
  private readonly sDw = new Uint32Array(8);
  private readonly sPageOuts = new Uint32Array(15);
  private readonly sLatchQm = new Uint32Array(95);
  private readonly sLatchQmb = new Uint32Array(95);

  constructor(machineCount: number) {
    if (machineCount <= 0 || machineCount % LANES_PER_GROUP !== 0) {
      throw new Error(`machineCount must be a positive multiple of ${LANES_PER_GROUP}`);
    }
    this.tables = getCompiledTables();
    this.machineCount = machineCount;
    this.groupCount = machineCount / LANES_PER_GROUP;
    this.sigBuf = createInitialGroupSignals(this.groupCount, this.tables);
    this.ramQBuf = new Uint32Array(this.groupCount * RAM_BITS);
    this.ioBuf = new Uint32Array(this.machineCount * IO_STRIDE);
  }

  resetSharedRom(romWords: Uint16Array): void {
    this.sharedRom = packSharedRom(romWords);
    this.sigBuf = createInitialGroupSignals(this.groupCount, this.tables);
    this.ramQBuf.fill(0);
    this.ioBuf.fill(0);
  }

  enqueueRxAll(text: string): void {
    for (let m = 0; m < this.machineCount; m++) {
      const base = m * IO_STRIDE;
      let tail = this.ioBuf[base + IO_RX_TAIL];
      for (let i = 0; i < text.length; i++) {
        writePackedByte(this.ioBuf, base + IO_RX_RING_BASE, tail & IO_RX_RING_MASK, text.charCodeAt(i) & 0xff);
        tail = (tail + 1) >>> 0;
      }
      this.ioBuf[base + IO_RX_TAIL] = tail;
    }
  }

  enqueueRxPerMachine(inputs: readonly string[]): void {
    for (let m = 0; m < this.machineCount; m++) {
      const text = inputs[m];
      if (!text) continue;
      const base = m * IO_STRIDE;
      let tail = this.ioBuf[base + IO_RX_TAIL];
      for (let i = 0; i < text.length; i++) {
        writePackedByte(this.ioBuf, base + IO_RX_RING_BASE, tail & IO_RX_RING_MASK, text.charCodeAt(i) & 0xff);
        tail = (tail + 1) >>> 0;
      }
      this.ioBuf[base + IO_RX_TAIL] = tail;
    }
  }

  stepCycles(cycles: number): void {
    const t = this.tables;
    const sigStride = t.totalCpuSignals;
    const {
      phaseAGates, phaseBGates, latches, latchCount, regQ, pcQ,
      memAddrWires, memDataWires, flagHalt, memReadEnWire, memWriteEnWire,
    } = t;
    const sig = this.sigBuf;
    const ramQ = this.ramQBuf;
    const io = this.ioBuf;
    const sA = this.sA;
    const sNa = this.sNa;
    const sLo = this.sLo;
    const sHi = this.sHi;
    const sRowWe = this.sRowWe;
    const sRamOut = this.sRamOut;
    const sDw = this.sDw;
    const sPageOuts = this.sPageOuts;
    const sLatchQm = this.sLatchQm;
    const sLatchQmb = this.sLatchQmb;

    for (let g = 0; g < this.groupCount; g++) {
      const sigBase = g * sigStride;
      const ramBase = g * RAM_BITS;

      for (let cyc = 0; cyc < cycles; cyc++) {
        sig[sigBase + 0] = 0;
        sig[sigBase + 1] = 0xffffffff;
        const active = (~sig[sigBase + flagHalt]) >>> 0;
        if (active === 0) continue;

        // 1. 16 x U_11 Field ROM Fetch
        const a0 = sig[sigBase + pcQ[0]], a1 = sig[sigBase + pcQ[1]], a2 = sig[sigBase + pcQ[2]],
          a3 = sig[sigBase + pcQ[3]], a4 = sig[sigBase + pcQ[4]], a5 = sig[sigBase + pcQ[5]],
          a6 = sig[sigBase + pcQ[6]], a7 = sig[sigBase + pcQ[7]], a8 = sig[sigBase + pcQ[8]],
          a9 = sig[sigBase + pcQ[9]], a10 = sig[sigBase + pcQ[10]];
        for (let slice = 0; slice < 16; slice++) {
          sig[sigBase + 4 + slice] = evalU11SliceShared(
            this.sharedRom, slice * 64, a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10
          );
        }

        const highPc = (active & sig[sigBase + pcQ[11]]) >>> 0;
        if (highPc !== 0) {
          for (let lane = 0; lane < 32; lane++) {
            if (((highPc >>> lane) & 1) === 0) continue;
            let pc = 0;
            for (let b = 0; b < 12; b++) pc |= ((sig[sigBase + pcQ[b]] >>> lane) & 1) << b;
            const ioBase = (g * 32 + lane) * IO_STRIDE;
            const word = pc >= 2048 && pc < 2304
              ? readPackedWord16(io, ioBase + IO_PROG_RAM_BASE, pc - 2048)
              : 0xf005;
            const m = (1 << lane) >>> 0;
            for (let b = 0; b < 16; b++) {
              sig[sigBase + 4 + b] = ((word >>> b) & 1)
                ? (sig[sigBase + 4 + b] | m) >>> 0
                : (sig[sigBase + 4 + b] & ~m) >>> 0;
            }
          }
        }

        // 2. MISC.LDROM
        const isLdrom =
          (active & sig[sigBase + 19] & sig[sigBase + 18] & sig[sigBase + 17] & sig[sigBase + 16] &
            ~sig[sigBase + 7] & sig[sigBase + 6] & sig[sigBase + 5] & ~sig[sigBase + 4]) >>> 0;
        if (isLdrom !== 0) {
          const la0 = sig[sigBase + regQ[24]], la1 = sig[sigBase + regQ[25]], la2 = sig[sigBase + regQ[26]],
            la3 = sig[sigBase + regQ[27]], la4 = sig[sigBase + regQ[28]], la5 = sig[sigBase + regQ[29]],
            la6 = sig[sigBase + regQ[30]], la7 = sig[sigBase + regQ[31]], la8 = sig[sigBase + regQ[16]],
            la9 = sig[sigBase + regQ[17]], la10 = sig[sigBase + regQ[18]];
          for (let slice = 0; slice < 8; slice++) {
            sig[sigBase + 28 + slice] = evalU11SliceShared(
              this.sharedRom, slice * 64, la0, la1, la2, la3, la4, la5, la6, la7, la8, la9, la10
            );
          }
          const ldHi = (isLdrom & sig[sigBase + regQ[19]]) >>> 0;
          if (ldHi !== 0) {
            for (let lane = 0; lane < 32; lane++) {
              if (((ldHi >>> lane) & 1) === 0) continue;
              let r2 = 0, r3 = 0;
              for (let b = 0; b < 4; b++) r2 |= ((sig[sigBase + regQ[16 + b]] >>> lane) & 1) << b;
              for (let b = 0; b < 8; b++) r3 |= ((sig[sigBase + regQ[24 + b]] >>> lane) & 1) << b;
              const a12 = (r2 << 8) | r3;
              const ioBase = (g * 32 + lane) * IO_STRIDE;
              const bv = a12 >= 2048 && a12 < 2304
                ? readPackedWord16(io, ioBase + IO_PROG_RAM_BASE, a12 - 2048) & 0xff
                : 0x05;
              const m = (1 << lane) >>> 0;
              for (let b = 0; b < 8; b++) {
                sig[sigBase + 28 + b] = ((bv >>> b) & 1)
                  ? (sig[sigBase + 28 + b] | m) >>> 0
                  : (sig[sigBase + 28 + b] & ~m) >>> 0;
              }
            }
          }
        }

        // 3. CPU Combinational Phase A
        for (let i = 0; i < phaseAGates.length; i += 3) {
          sig[sigBase + phaseAGates[i]] = nand32(
            sig[sigBase + phaseAGates[i + 1]],
            sig[sigBase + phaseAGates[i + 2]]
          );
        }

        // 4. RAM 8-to-240 Address & WE Decoder
        for (let i = 0; i < 8; i++) {
          const av = sig[sigBase + memAddrWires[i]];
          sA[i] = av;
          sNa[i] = nand32(av, av);
        }
        for (let k = 0; k < 16; k++) {
          sLo[k] = and2(
            and2(k & 8 ? sA[3] : sNa[3], k & 4 ? sA[2] : sNa[2]),
            and2(k & 2 ? sA[1] : sNa[1], k & 1 ? sA[0] : sNa[0])
          );
        }
        for (let k = 0; k < 15; k++) {
          sHi[k] = and2(
            and2(k & 8 ? sA[7] : sNa[7], k & 4 ? sA[6] : sNa[6]),
            and2(k & 2 ? sA[5] : sNa[5], k & 1 ? sA[4] : sNa[4])
          );
        }
        const wrEn = (active & sig[sigBase + memWriteEnWire]) >>> 0;
        for (let r = 0; r < RAM_BYTES; r++) {
          sRowWe[r] = and2(and2(sHi[r >>> 4], sLo[r & 15]), wrEn);
        }

        // 5. RAM Read MUX Trees
        const ma0 = sA[0], mna0 = sNa[0], ma1 = sA[1], mna1 = sNa[1],
          ma2 = sA[2], mna2 = sNa[2], ma3 = sA[3], mna3 = sNa[3],
          ma4 = sA[4], mna4 = sNa[4], ma5 = sA[5], mna5 = sNa[5],
          ma6 = sA[6], mna6 = sNa[6], ma7 = sA[7], mna7 = sNa[7];
        for (let bit = 0; bit < 8; bit++) {
          for (let page = 0; page < 15; page++) {
            const base = ramBase + page * 128 + bit;
            const d0 = mux3(ma1, mna1, mux3(ma0, mna0, ramQ[base + 0], ramQ[base + 8]), mux3(ma0, mna0, ramQ[base + 16], ramQ[base + 24]));
            const d1 = mux3(ma1, mna1, mux3(ma0, mna0, ramQ[base + 32], ramQ[base + 40]), mux3(ma0, mna0, ramQ[base + 48], ramQ[base + 56]));
            const d2 = mux3(ma1, mna1, mux3(ma0, mna0, ramQ[base + 64], ramQ[base + 72]), mux3(ma0, mna0, ramQ[base + 80], ramQ[base + 88]));
            const d3 = mux3(ma1, mna1, mux3(ma0, mna0, ramQ[base + 96], ramQ[base + 104]), mux3(ma0, mna0, ramQ[base + 112], ramQ[base + 120]));
            sPageOuts[page] = mux3(ma3, mna3, mux3(ma2, mna2, d0, d1), mux3(ma2, mna2, d2, d3));
          }
          const l5_0 = mux3(ma5, mna5, mux3(ma4, mna4, sPageOuts[0], sPageOuts[1]), mux3(ma4, mna4, sPageOuts[2], sPageOuts[3]));
          const l5_1 = mux3(ma5, mna5, mux3(ma4, mna4, sPageOuts[4], sPageOuts[5]), mux3(ma4, mna4, sPageOuts[6], sPageOuts[7]));
          const l5_2 = mux3(ma5, mna5, mux3(ma4, mna4, sPageOuts[8], sPageOuts[9]), mux3(ma4, mna4, sPageOuts[10], sPageOuts[11]));
          const l5_3 = mux3(ma5, mna5, mux3(ma4, mna4, sPageOuts[12], sPageOuts[13]), sPageOuts[14]);
          sRamOut[bit] = mux3(ma7, mna7, mux3(ma6, mna6, l5_0, l5_1), mux3(ma6, mna6, l5_2, l5_3));
        }

        const isMmio = (sA[7] & sA[6] & sA[5] & sA[4]) >>> 0;
        const rdEn = (active & sig[sigBase + memReadEnWire]) >>> 0;
        const ramRdMask = (rdEn & ~isMmio) >>> 0;
        for (let b = 0; b < 8; b++) sig[sigBase + 20 + b] = (sRamOut[b] & ramRdMask) >>> 0;

        const mmioRd = (rdEn & isMmio) >>> 0;
        if (mmioRd !== 0) {
          for (let lane = 0; lane < 32; lane++) {
            if (((mmioRd >>> lane) & 1) === 0) continue;
            let addr = 0;
            for (let b = 0; b < 8; b++) addr |= ((sA[b] >>> lane) & 1) << b;
            const ioBase = (g * 32 + lane) * IO_STRIDE;
            let val = 0;
            if (addr === 0xf1) {
              const head = io[ioBase + IO_RX_HEAD];
              const tail = io[ioBase + IO_RX_TAIL];
              if (head !== tail) {
                val = readPackedByte(io, ioBase + IO_RX_RING_BASE, head & IO_RX_RING_MASK);
                io[ioBase + IO_RX_HEAD] = (head + 1) >>> 0;
              }
            } else if (addr === 0xf2) {
              val = (io[ioBase + IO_RX_HEAD] !== io[ioBase + IO_RX_TAIL] ? 1 : 0) | 2;
            }
            const m = (1 << lane) >>> 0;
            for (let b = 0; b < 8; b++) {
              sig[sigBase + 20 + b] = ((val >>> b) & 1)
                ? (sig[sigBase + 20 + b] | m) >>> 0
                : (sig[sigBase + 20 + b] & ~m) >>> 0;
            }
          }
        }

        // 6. CPU Combinational Phase B
        for (let i = 0; i < phaseBGates.length; i += 3) {
          sig[sigBase + phaseBGates[i]] = nand32(
            sig[sigBase + phaseBGates[i + 1]],
            sig[sigBase + phaseBGates[i + 2]]
          );
        }

        // 7. MMIO Writes
        for (let b = 0; b < 8; b++) sDw[b] = sig[sigBase + memDataWires[b]];
        const mmioWr = (wrEn & isMmio) >>> 0;
        if (mmioWr !== 0) {
          for (let lane = 0; lane < 32; lane++) {
            if (((mmioWr >>> lane) & 1) === 0) continue;
            let addr = 0, val = 0;
            for (let b = 0; b < 8; b++) {
              addr |= ((sA[b] >>> lane) & 1) << b;
              val |= ((sDw[b] >>> lane) & 1) << b;
            }
            const ioBase = (g * 32 + lane) * IO_STRIDE;
            if (addr === 0xf0) {
              const tIdx = io[ioBase + IO_TX_TAIL];
              writePackedByte(io, ioBase + IO_TX_RING_BASE, tIdx & IO_TX_RING_MASK, val);
              io[ioBase + IO_TX_TAIL] = (tIdx + 1) >>> 0;
            } else if (addr === 0xf3) {
              io[ioBase + IO_PROG_ADDR] = val & 0xff;
            } else if (addr === 0xf4) {
              io[ioBase + IO_PROG_HI] = val & 0xff;
            } else if (addr === 0xf5) {
              const pa = io[ioBase + IO_PROG_ADDR] & 0xff;
              const word = ((io[ioBase + IO_PROG_HI] & 0xff) << 8) | (val & 0xff);
              writePackedWord16(io, ioBase + IO_PROG_RAM_BASE, pa, word);
              io[ioBase + IO_PROG_ADDR] = (pa + 1) & 0xff;
            }
          }
        }

        // 8. RAM Latches
        for (let idx = 0; idx < RAM_BITS; idx++) {
          const we = sRowWe[idx >>> 3];
          const d = sDw[idx & 7];
          let yq = ramQ[ramBase + idx];
          let yqb = nand32(yq, yq);
          for (let p = 0; p < 2; p++) {
            const sm = nand32(d, we);
            const rm = nand32(sm, we);
            yq = nand32(sm, yqb);
            yqb = nand32(rm, yq);
          }
          const smH = nand32(d, 0);
          const rmH = nand32(smH, 0);
          yq = nand32(smH, yqb);
          yqb = nand32(rmH, yq);
          ramQ[ramBase + idx] = yq;
        }

        // 9. CPU 95 DFFs
        for (let i = 0; i < latchCount; i++) {
          const lb = i * 9;
          const d = sig[sigBase + latches[lb + 0]];
          const sm = nand32(d, active);
          const rm = nand32(sm, active);
          let qm = sig[sigBase + latches[lb + 3]];
          let qmb = sig[sigBase + latches[lb + 4]];
          for (let p = 0; p < 2; p++) {
            qm = nand32(sm, qmb);
            qmb = nand32(rm, qm);
          }
          sLatchQm[i] = qm;
          sLatchQmb[i] = qmb;
        }
        for (let i = 0; i < latchCount; i++) {
          const lb = i * 9;
          const qm = sLatchQm[i];
          const qmb = sLatchQmb[i];
          const ss = nand32(qm, active);
          const rs = nand32(ss, active);
          let q = sig[sigBase + latches[lb + 7]];
          let qb = sig[sigBase + latches[lb + 8]];
          for (let p = 0; p < 2; p++) {
            q = nand32(ss, qb);
            qb = nand32(rs, q);
          }
          sig[sigBase + latches[lb + 1]] = 0xffffffff;
          sig[sigBase + latches[lb + 2]] = 0xffffffff;
          sig[sigBase + latches[lb + 3]] = qm;
          sig[sigBase + latches[lb + 4]] = qmb;
          sig[sigBase + latches[lb + 5]] = 0xffffffff;
          sig[sigBase + latches[lb + 6]] = 0xffffffff;
          sig[sigBase + latches[lb + 7]] = q;
          sig[sigBase + latches[lb + 8]] = qb;
        }

        for (let lane = 0; lane < 32; lane++) {
          if ((active >>> lane) & 1) {
            const ioBase = (g * 32 + lane) * IO_STRIDE;
            io[ioBase + IO_CYCLES] = (io[ioBase + IO_CYCLES] + 1) >>> 0;
          }
        }
      }
    }
  }

  readAllTxStrings(): string[] {
    const out: string[] = new Array(this.machineCount);
    for (let m = 0; m < this.machineCount; m++) {
      const base = m * IO_STRIDE;
      const total = this.ioBuf[base + IO_TX_TAIL];
      const start = total > IO_TX_RING_BYTES ? total - IO_TX_RING_BYTES : 0;
      let s = '';
      for (let i = start; i < total; i++) {
        s += String.fromCharCode(readPackedByte(this.ioBuf, base + IO_TX_RING_BASE, i & IO_TX_RING_MASK));
      }
      out[m] = s;
    }
    return out;
  }

  readSnapshots(indices: readonly number[]): ArrayMachineSnapshot[] {
    const t = this.tables;
    const sigStride = t.totalCpuSignals;
    const out: ArrayMachineSnapshot[] = [];
    for (const m of indices) {
      const g = Math.floor(m / LANES_PER_GROUP);
      const lane = m % LANES_PER_GROUP;
      const sigBase = g * sigStride;
      const ioBase = m * IO_STRIDE;
      const regs: [number, number, number, number] = [0, 0, 0, 0];
      for (let r = 0; r < 4; r++) {
        let rv = 0;
        for (let b = 0; b < 8; b++) rv |= ((this.sigBuf[sigBase + t.regQ[r * 8 + b]] >>> lane) & 1) << b;
        regs[r] = rv;
      }
      let pc = 0;
      for (let b = 0; b < 12; b++) pc |= ((this.sigBuf[sigBase + t.pcQ[b]] >>> lane) & 1) << b;
      out.push({
        regs,
        pc,
        z: (this.sigBuf[sigBase + t.flagZ] >>> lane) & 1,
        c: (this.sigBuf[sigBase + t.flagC] >>> lane) & 1,
        halt: (this.sigBuf[sigBase + t.flagHalt] >>> lane) & 1,
        cycles: this.ioBuf[ioBase + IO_CYCLES],
      });
    }
    return out;
  }
}

export interface OperatingPointMeasurement {
  readonly machineCount: number;
  readonly cycles: number;
  readonly elapsedMs: number;
  readonly perMachineCyclesPerSec: number;
  readonly aggregateJunctionEvalsPerSec: number;
  readonly verifiedMachines: number;
  readonly verified: boolean;
}

export interface ElasticDeviceProfile {
  readonly lightPoint: OperatingPointMeasurement;
  readonly heavyPoint: OperatingPointMeasurement;
  readonly economicKneePoint?: OperatingPointMeasurement;
  readonly throughputOptimumPoint?: OperatingPointMeasurement;
  readonly chosenOperatingPointReason?: string;
  readonly growthSteps: readonly { machineCount: number; dispatchMs: number; accepted: boolean; reason: string }[];
  readonly memoryLimitMachines: number;
  readonly headroomPct: number;
  readonly stepBudgetMs: number;
  /** When these points were measured (ISO time). */
  readonly measuredAt?: string;
  /** True when the points were measured by an earlier command on this machine and kept. */
  readonly stored?: boolean;
}

export interface ElasticBatchResult {
  readonly mode: 'light' | 'heavy';
  readonly chosenMachineCount: number;
  readonly queuedItems: number;
  readonly waves: number;
  readonly matchedCount: number;
  readonly totalVerified: number;
  readonly exactMatch: boolean;
  readonly cycles: number;
  readonly elapsedMs: number;
  readonly perMachineCyclesPerSec: number;
  readonly junctionEvalsPerSec: number;
  readonly lightPoint: OperatingPointMeasurement;
  readonly heavyPoint: OperatingPointMeasurement;
  readonly pointsMeasuredAt?: string;
  readonly pointsStored?: boolean;
  readonly items: readonly { index: number; input: string; output: string; expected: string; matched: boolean }[];
}

function formatMonitorOutput(rawTx: string, cmdLine: string): string {
  const clean = rawTx.replace(/\r/g, '');
  const idx = clean.indexOf(cmdLine);
  let body = idx >= 0 ? clean.slice(idx + cmdLine.length) : clean;
  if (body.startsWith('\n')) body = body.slice(1);
  if (body.endsWith('\n> ')) body = body.slice(0, -3);
  else if (body.endsWith('> ')) body = body.slice(0, -2);
  return body.trim();
}

function runMonitorRef(cmdLine: string, maxCycles = 24000): { cycles: number; output: string } {
  const ref = new Aq8rRefMachine(MONITOR_ROM_WORDS);
  let rawTx = '';
  ref.bus.onTxByte = (b) => {
    rawTx += String.fromCharCode(b);
  };
  const cmdWithNl = cmdLine.endsWith('\n') ? cmdLine : `${cmdLine}\n`;
  for (let i = 0; i < cmdWithNl.length; i++) ref.bus.rxQueue.push(cmdWithNl.charCodeAt(i) & 0xff);
  let cycles = 0;
  for (let i = 0; i < maxCycles; i++) {
    ref.step();
    cycles++;
    if (ref.bus.rxQueue.length === 0 && rawTx.includes(cmdLine)) {
      const after = rawTx.slice(rawTx.indexOf(cmdLine) + cmdLine.length);
      if (after.endsWith('\n> ') || after.endsWith('> ')) break;
    }
    if (ref.halt) break;
  }
  return { cycles, output: formatMonitorOutput(rawTx, cmdLine) };
}

function computeMemoryMachineLimit(): number {
  const totalBytes = Math.max(64 * 1024 * 1024, os.totalmem());
  const freeBytes = Math.max(32 * 1024 * 1024, os.freemem());
  const heapStats = v8.getHeapStatistics();
  const heapAvail = Math.max(
    16 * 1024 * 1024,
    heapStats.heap_size_limit - heapStats.used_heap_size
  );
  // PERFORMANCE-POLICY-007: adaptive resident budget (75% free host/heap envelope when healthy;
  // steps down only under genuine memory pressure rather than a fixed 25% provisional cap).
  const freeRatio = freeBytes / totalBytes;
  const hostFrac = freeRatio < 0.08 ? 0.35 : freeRatio < 0.15 ? 0.55 : 0.75;
  const usableBytes = Math.min(freeBytes * hostFrac, heapAvail * 0.75);
  const bytesPerMachine = 2048; // sig + ramQ + io per bit-sliced machine
  const aligned = Math.floor(usableBytes / bytesPerMachine / LANES_PER_GROUP) * LANES_PER_GROUP;
  return Math.max(LANES_PER_GROUP, aligned);
}

function measureAndVerifyPoint(
  machineCount: number,
  cycles: number
): OperatingPointMeasurement {
  const arr = new BitSlicedAq8rArray(machineCount);
  arr.resetSharedRom(MONITOR_ROM_WORDS);
  arr.enqueueRxAll('fib 6\n');
  arr.stepCycles(4);

  const t0 = performance.now();
  arr.stepCycles(cycles);
  const elapsedMs = Math.max(0.05, performance.now() - t0);

  const ref = new Aq8rRefMachine(MONITOR_ROM_WORDS);
  const cmd = 'fib 6\n';
  for (let i = 0; i < cmd.length; i++) ref.bus.rxQueue.push(cmd.charCodeAt(i) & 0xff);
  for (let i = 0; i < 4 + cycles; i++) ref.step();
  const rSnap = ref.snapshot();

  const allIdx = Array.from({ length: machineCount }, (_, i) => i);
  const snaps = arr.readSnapshots(allIdx);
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

  return {
    machineCount,
    cycles,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    perMachineCyclesPerSec: Math.round((cycles / elapsedMs) * 1000),
    aggregateJunctionEvalsPerSec: Math.round(
      (machineCount * cycles * TOTAL_JUNCTIONS_PER_MACHINE) / (elapsedMs / 1000)
    ),
    verifiedMachines,
    verified: verifiedMachines === machineCount,
  };
}

/**
 * Measure both elastic operating points on the current device:
 * 1. Light point (32 machines = 1 bit-sliced group, peak per-machine cycles/s)
 * 2. Heavy point (expanding smoothly by doubling + additive refinement toward the
 *    device's real memory and dispatch-budget throughput limit).
 * Every machine at both points is verified against `Aq8rRefMachine`.
 */
export function measureDeviceOperatingPoints(opts?: {
  stepBudgetMs?: number;
  probeCycles?: number;
  maxMachinesOverride?: number;
}): ElasticDeviceProfile {
  const stepBudgetMs = opts?.stepBudgetMs ?? 40;
  const probeCycles = opts?.probeCycles ?? 8;
  const memLimit = Math.min(
    computeMemoryMachineLimit(),
    opts?.maxMachinesOverride ? Math.max(LANES_PER_GROUP, opts.maxMachinesOverride) : Infinity
  );

  // 1. Light point: minimum allocation (32 machines) at peak per-machine speed
  const lightPoint = measureAndVerifyPoint(LANES_PER_GROUP, probeCycles);
  const growthSteps: Array<{ machineCount: number; dispatchMs: number; accepted: boolean; reason: string }> = [
    {
      machineCount: LANES_PER_GROUP,
      dispatchMs: lightPoint.elapsedMs,
      accepted: lightPoint.verified,
      reason: lightPoint.verified ? 'light-ok' : 'verification failed',
    },
  ];

  // 2. Heavy point: smooth doubling + additive steps until step budget or memory limit
  let bestPoint = lightPoint;
  let lastFailedM: number | null = null;
  while (bestPoint.machineCount < memLimit) {
    const candidateM = Math.min(memLimit, bestPoint.machineCount * 2);
    if (candidateM <= bestPoint.machineCount) break;
    try {
      const pt = measureAndVerifyPoint(candidateM, probeCycles);
      const ok = pt.verified && pt.elapsedMs <= stepBudgetMs;
      growthSteps.push({
        machineCount: candidateM,
        dispatchMs: pt.elapsedMs,
        accepted: ok,
        reason: !pt.verified
          ? 'verification failed'
          : pt.elapsedMs > stepBudgetMs
            ? `exceeded budget (${pt.elapsedMs}ms > ${stepBudgetMs}ms)`
            : 'ok',
      });
      if (!ok) {
        lastFailedM = candidateM;
        break;
      }
      bestPoint = pt;
      if (pt.elapsedMs > stepBudgetMs * 0.85) break;
    } catch (err) {
      growthSteps.push({
        machineCount: candidateM,
        dispatchMs: 0,
        accepted: false,
        reason: err instanceof Error ? err.message : String(err),
      });
      lastFailedM = candidateM;
      break;
    }
  }

  // Additive refinement between bestPoint and lastFailedM if headroom remains
  if (
    lastFailedM !== null &&
    lastFailedM - bestPoint.machineCount >= LANES_PER_GROUP * 2 &&
    bestPoint.elapsedMs <= stepBudgetMs * 0.72
  ) {
    let delta = Math.max(
      LANES_PER_GROUP,
      Math.floor((lastFailedM - bestPoint.machineCount) / 2 / LANES_PER_GROUP) * LANES_PER_GROUP
    );
    while (delta >= LANES_PER_GROUP && bestPoint.machineCount + delta < lastFailedM) {
      const candidateM = Math.min(memLimit, bestPoint.machineCount + delta);
      if (candidateM <= bestPoint.machineCount || candidateM >= lastFailedM) break;
      try {
        const pt = measureAndVerifyPoint(candidateM, probeCycles);
        const ok = pt.verified && pt.elapsedMs <= stepBudgetMs;
        growthSteps.push({
          machineCount: candidateM,
          dispatchMs: pt.elapsedMs,
          accepted: ok,
          reason: ok ? 'ok' : `exceeded budget (${pt.elapsedMs}ms)`,
        });
        if (ok) {
          bestPoint = pt;
          if (pt.elapsedMs > stepBudgetMs * 0.85) break;
        } else {
          lastFailedM = candidateM;
        }
      } catch {
        lastFailedM = candidateM;
      }
      delta = Math.floor(delta / 2 / LANES_PER_GROUP) * LANES_PER_GROUP;
    }
  }

  const headroomPct = Math.max(
    0,
    Math.min(100, Math.round((1 - bestPoint.elapsedMs / stepBudgetMs) * 100))
  );

  // Separate per-group marginal efficiency knee (< 0.65 vs 32-lane light point) from peak throughput optimum
  let economicKneePoint = lightPoint;
  const acceptedPoints = [lightPoint];
  for (const step of growthSteps.slice(1)) {
    if (step.accepted && step.dispatchMs > 0) {
      const m = step.machineCount;
      const evalsPerSec = Math.round(
        (m * probeCycles * TOTAL_JUNCTIONS_PER_MACHINE) / (step.dispatchMs / 1000)
      );
      const pt: OperatingPointMeasurement = {
        machineCount: m,
        cycles: probeCycles,
        elapsedMs: step.dispatchMs,
        perMachineCyclesPerSec: Math.round((probeCycles / step.dispatchMs) * 1000),
        aggregateJunctionEvalsPerSec: evalsPerSec,
        verifiedMachines: m,
        verified: true,
      };
      acceptedPoints.push(pt);
    }
  }
  let throughputOptimumPoint = bestPoint;
  for (let i = 1; i < acceptedPoints.length; i++) {
    const cur = acceptedPoints[i];
    const speedup = cur.aggregateJunctionEvalsPerSec / Math.max(1, lightPoint.aggregateJunctionEvalsPerSec);
    const eff = speedup / (cur.machineCount / LANES_PER_GROUP);
    if (eff >= 0.65) {
      economicKneePoint = cur;
    }
    if (cur.aggregateJunctionEvalsPerSec > throughputOptimumPoint.aggregateJunctionEvalsPerSec) {
      throughputOptimumPoint = cur;
    }
  }

  const chosenOperatingPointReason =
    throughputOptimumPoint.machineCount > economicKneePoint.machineCount
      ? `Chose ${throughputOptimumPoint.machineCount} machines (${throughputOptimumPoint.aggregateJunctionEvalsPerSec} evals/s) over ${economicKneePoint.machineCount}-machine economic knee per PERFORMANCE-POLICY-007`
      : `Peak verified aggregate throughput reached at ${throughputOptimumPoint.machineCount} machines (${throughputOptimumPoint.aggregateJunctionEvalsPerSec} evals/s, headroom=${headroomPct}%)`;

  return {
    lightPoint,
    heavyPoint: throughputOptimumPoint,
    economicKneePoint,
    throughputOptimumPoint,
    chosenOperatingPointReason,
    growthSteps,
    memoryLimitMachines: memLimit,
    headroomPct,
    stepBudgetMs,
  };
}

/**
 * Pick machine count from queued work using the measured light & heavy operating points,
 * execute every queued monitor command, and verify every single machine against `Aq8rRefMachine`.
 */
/**
 * The operating points of this machine, measured once and kept between commands.
 *
 * A measurement grows the array until one step takes the step budget, so it costs about 200 ms
 * whatever the speed of the engine. The points depend on the machine and on this code, not on the
 * command, so they are kept on disk under a key of both and of the options. AQ_REMEASURE=1 (or
 * `remeasure`) measures again; AQ_OPERATING_POINT_CACHE=0 turns the store off.
 */
export function deviceOperatingPoints(opts?: {
  stepBudgetMs?: number;
  probeCycles?: number;
  maxMachinesOverride?: number;
  remeasure?: boolean;
}): ElasticDeviceProfile {
  const measure = (): ElasticDeviceProfile => ({ ...measureDeviceOperatingPoints(opts), measuredAt: new Date().toISOString() });
  if (process.env.AQ_OPERATING_POINT_CACHE === '0') return measure();
  let file: string | null = null;
  try {
    let source = '';
    for (const ext of ['.ts', '.js']) {
      try {
        source = readFileSync(fileURLToPath(new URL(`./elasticArray${ext}`, import.meta.url)), 'utf8');
        break;
      } catch {
        // the other extension
      }
    }
    const key = createHash('sha256')
      .update(JSON.stringify({
        v: 1,
        source: createHash('sha256').update(source).digest('hex'),
        cpu: os.cpus()[0]?.model ?? '',
        cpus: os.cpus().length,
        mem: os.totalmem(),
        node: process.version,
        stepBudgetMs: opts?.stepBudgetMs ?? 40,
        probeCycles: opts?.probeCycles ?? 8,
        maxMachinesOverride: opts?.maxMachinesOverride ?? null,
      }))
      .digest('hex');
    file = join(os.tmpdir(), 'aquarius-operating-points', `${key}.json`);
    if (!opts?.remeasure && process.env.AQ_REMEASURE !== '1') {
      const kept = JSON.parse(readFileSync(file, 'utf8')) as ElasticDeviceProfile;
      if (kept?.lightPoint?.verified && kept.heavyPoint?.verified) return { ...kept, stored: true };
    }
  } catch {
    // nothing kept yet, or unreadable: measure
  }
  const profile = measure();
  if (file && profile.lightPoint.verified && profile.heavyPoint.verified) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(profile));
      renameSync(tmp, file);
    } catch {
      // not kept: the next command measures again
    }
  }
  return profile;
}

export function runElasticMonitorWorkload(
  commands: readonly string[],
  opts?: {
    requestedMachines?: number;
    stepBudgetMs?: number;
    maxMachinesOverride?: number;
  }
): ElasticBatchResult {
  if (commands.length === 0) {
    throw new Error('No commands supplied');
  }
  const profile = deviceOperatingPoints({
    stepBudgetMs: opts?.stepBudgetMs,
    maxMachinesOverride: opts?.maxMachinesOverride,
  });

  const demandAligned =
    Math.ceil(Math.max(commands.length, opts?.requestedMachines ?? 1) / LANES_PER_GROUP) *
    LANES_PER_GROUP;
  const isLight = commands.length <= 1 && !opts?.requestedMachines;
  const chosenMachineCount = isLight
    ? LANES_PER_GROUP
    : Math.max(LANES_PER_GROUP, Math.min(demandAligned, profile.heavyPoint.machineCount));

  // Build exact references once per unique command
  const refCache = new Map<string, { cmd: string; cycles: number; output: string }>();
  for (const c of commands) {
    if (!refCache.has(c)) refCache.set(c, { cmd: c, ...runMonitorRef(c) });
  }
  const refs = commands.map((c) => refCache.get(c)!);

  const totalMachinesRun = Math.max(chosenMachineCount, refs.length);
  const waves = Math.ceil(totalMachinesRun / chosenMachineCount);
  const arr = new BitSlicedAq8rArray(chosenMachineCount);

  let totalElapsedMs = 0;
  let totalCycles = 0;
  let matchedCount = 0;
  const items: Array<{ index: number; input: string; output: string; expected: string; matched: boolean }> = [];

  for (let wave = 0; wave < waves; wave++) {
    const base = wave * chosenMachineCount;
    let waveCycles = 0;
    const perMachineRx: string[] = new Array(chosenMachineCount);
    const waveRefs: Array<{ cmd: string; cycles: number; output: string }> = new Array(chosenMachineCount);
    for (let m = 0; m < chosenMachineCount; m++) {
      const ref = refs[(base + m) % refs.length];
      waveRefs[m] = ref;
      if (ref.cycles > waveCycles) waveCycles = ref.cycles;
      perMachineRx[m] = `${ref.cmd}\n`;
    }

    arr.resetSharedRom(MONITOR_ROM_WORDS);
    arr.enqueueRxPerMachine(perMachineRx);
    const t0 = performance.now();
    arr.stepCycles(waveCycles);
    totalElapsedMs += Math.max(0.05, performance.now() - t0);
    totalCycles += waveCycles;

    const outputs = arr.readAllTxStrings();
    for (let m = 0; m < chosenMachineCount; m++) {
      const globalIdx = base + m;
      if (globalIdx >= totalMachinesRun) break;
      const ref = waveRefs[m];
      const got = formatMonitorOutput(outputs[m], ref.cmd);
      const ok = got === ref.output;
      if (ok) matchedCount++;
      if (globalIdx < refs.length) {
        items.push({
          index: globalIdx,
          input: ref.cmd,
          output: got,
          expected: ref.output,
          matched: ok,
        });
      }
    }
  }

  const elapsedMs = Number(Math.max(0.05, totalElapsedMs).toFixed(2));
  const totalJunctionEvals = chosenMachineCount * totalCycles * TOTAL_JUNCTIONS_PER_MACHINE;
  return {
    mode: isLight ? 'light' : 'heavy',
    chosenMachineCount,
    queuedItems: commands.length,
    waves,
    matchedCount,
    totalVerified: totalMachinesRun,
    exactMatch: matchedCount === totalMachinesRun,
    cycles: totalCycles,
    elapsedMs,
    perMachineCyclesPerSec: Math.round((totalCycles / elapsedMs) * 1000),
    junctionEvalsPerSec: Math.round(totalJunctionEvals / (elapsedMs / 1000)),
    lightPoint: profile.lightPoint,
    heavyPoint: profile.heavyPoint,
    pointsMeasuredAt: profile.measuredAt,
    pointsStored: profile.stored === true,
    items,
  };
}

export function formatJunctionRateAscii(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0 junctions/s';
  if (rate >= 1e12) return `${(rate / 1e12).toFixed(2)}e12 junctions/s`;
  if (rate >= 1e9) return `${(rate / 1e9).toFixed(2)}e9 junctions/s`;
  if (rate >= 1e6) return `${(rate / 1e6).toFixed(2)}e6 junctions/s`;
  return `${Math.round(rate).toLocaleString('en-US')} junctions/s`;
}
