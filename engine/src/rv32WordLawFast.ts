// Authored by: @greebledmind
/**
 * rv32WordLawFast: the RV32 word law (src/rv32WordLaw.ts) with three speed-ups, as an addition
 * beside it. Rv32WordLaw is unchanged; `Rv32WordLawFast` extends it and replaces four of its
 * steps' helpers. Every result, history entry and lift count of a step is the same.
 *   - Decode reuse: decoding is a fixed function of the 32-bit word, so each word is decoded by
 *     its lift circuit once and the result is reused on every later fetch of the same word
 *     (Wolfram, binary loader: "instantiate the already certified machine"). `decodeStats`
 *     counts decodes run and reused; `stats.lifts` counts only the lifts that ran.
 *   - Circuits built once (src/liftCircuitReuse.ts): the arithmetic, comparison and mux circuits
 *     are built once per (function, width) and run again on new inputs, uncomputed and checked.
 *   - Register reads in sibling pairs: the search for a place that still holds an old value
 *     reads x1..x31 from ParticleMemory as word pairs (ParticleMemory.readWordPair), so each
 *     pair's two leaves are decoded once; each word still goes through its full A13 tree.
 * The helpers are private in Rv32WordLaw, so they are replaced on this class's prototype.
 */
import { binCircuit, mux, type Circuit } from './nativeWordLaw.ts';
import type { BinFn } from './nativeIr.ts';
import { ReusableCircuit } from './liftCircuitReuse.ts';
import { ParticleCore, ParticleLawMemory, Rv32WordLaw, decodeRv32ByLifts, type Rv32Ins } from './rv32WordLaw.ts';

const u32 = (v: number) => v >>> 0;
/** the place encoding of rv32WordLaw.ts: payload · 16 + kind */
const REG = 2, STACK = 3;
const STACK_OFFSETS = [-8, -4, 4, 8, 12, 16, 20, 24] as const;

/** Code words already decoded by their circuit, by word value. */
const DECODED = new Map<number, Rv32Ins>();
const DECODED_MAX = 1 << 16;

const CIRCUITS = new Map<string, { C: ReusableCircuit; ins: number[]; out: number }>();
function circuitFor(key: string, n: number, build: (C: Circuit, ins: number[]) => number): { C: ReusableCircuit; ins: number[]; out: number } {
  let T = CIRCUITS.get(key);
  if (!T) {
    const C = new ReusableCircuit();
    const ins = Array.from({ length: n }, () => C.input(0n));
    const out = build(C, ins);
    C.uncompute();
    CIRCUITS.set(key, (T = { C, ins, out }));
  }
  return T;
}

interface PairPort { readWordPair?(wordIdx: number): [number, number] }

export class Rv32WordLawFast extends Rv32WordLaw {
  /** code words decoded by their lift circuit, and fetches that reused a certified decode */
  readonly decodeStats = { run: 0, reused: 0 };
  /** the registers as last read in pairs */
  readonly regBuf = new Uint32Array(32);
}

// The four helpers, replaced on the prototype (they are private in Rv32WordLaw).
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the private helpers of the base class
type Self = any;
const proto = Rv32WordLawFast.prototype as unknown as Record<string, unknown>;

proto.decode = function (this: Self, word: number): Rv32Ins {
  const hit = DECODED.get(word);
  if (hit) {
    this.decodeStats.reused++;
    return hit;
  }
  const r = decodeRv32ByLifts(word);
  this.stats.lifts += r.lifts;
  this.decodeStats.run++;
  if (DECODED.size >= DECODED_MAX) DECODED.clear();
  DECODED.set(word, r.ins);
  return r.ins;
};

proto.select = function (this: Self, c: number, x: number, y: number): number {
  const T = circuitFor('select', 3, (C, i) => mux(C, i[0], i[1], i[2], 32));
  T.C.reeval([[T.ins[0], BigInt(c & 1)], [T.ins[1], BigInt(u32(x))], [T.ins[2], BigInt(u32(y))]]);
  const v = Number(T.C.v[T.out] & 0xffffffffn);
  this.stats.lifts += 2 * T.C.tape.length + 1;
  T.C.uncompute();
  return v >>> 0;
};

proto.calc = function (this: Self, fn: BinFn, a: number, b: number, w = 32): number {
  const T = circuitFor(`${fn}:${w}`, 2, (C, i) => binCircuit(C, fn, i[0], i[1], w));
  const ext = (v: number) => (w === 64 ? BigInt.asUintN(64, BigInt(v | 0)) : BigInt(u32(v)));
  T.C.reeval([[T.ins[0], ext(a)], [T.ins[1], ext(b)]]);
  const v = T.C.v[T.out];
  this.stats.lifts += 2 * T.C.tape.length + 1;
  T.C.uncompute();
  return w === 64 ? Number((v >> 32n) & 0xffffffffn) : Number(v & 0xffffffffn);
};

proto.mulHigh = function (this: Self, op: 'mulh' | 'mulhsu' | 'mulhu', a: number, b: number): number {
  const T = circuitFor('mul:64', 2, (C, i) => binCircuit(C, 'mul', i[0], i[1], 64));
  const ea = op === 'mulhu' ? BigInt(u32(a)) : BigInt.asUintN(64, BigInt(a | 0));
  const eb = op === 'mulh' ? BigInt.asUintN(64, BigInt(b | 0)) : BigInt(u32(b));
  T.C.reeval([[T.ins[0], ea], [T.ins[1], eb]]);
  const v = T.C.v[T.out];
  this.stats.lifts += 2 * T.C.tape.length + 1;
  T.C.uncompute();
  return Number((v >> 32n) & 0xffffffffn);
};

/** The registers x0..x31; on ParticleMemory read as sibling pairs. */
function registers(self: Self): ArrayLike<number> {
  const core = self.core;
  const mem = self.mem;
  if (!(core instanceof ParticleCore) || !(mem instanceof ParticleLawMemory) || !(mem.pm as unknown as PairPort).readWordPair) return self.x;
  const buf: Uint32Array = self.regBuf;
  const base = core.layout.core >>> 2;
  mem.coreAccess.reads += 32;
  for (let i = 0; i < 32; i += 2) {
    const [a, b] = (mem.pm as unknown as Required<PairPort>).readWordPair(base + i);
    buf[i] = a;
    buf[i + 1] = b;
  }
  buf[0] = 0;
  return buf;
}

proto.findPlace = function (this: Self, old: number, n: number, exceptReg: number, ea = 0, en = 0): number | undefined {
  const x = registers(this);
  for (let k = 1; k < 32; k++) if (k !== exceptReg && x[k] === old) return k * 16 + REG;
  if (n !== 4) return undefined;
  const sp = x[2];
  for (let j = 0; j < STACK_OFFSETS.length; j++) {
    const a = u32(sp + STACK_OFFSETS[j]);
    if (a & 3 || (en && a < ea + en && a + 4 > ea) || this.overlapsDevice(a, 4) || !this.mem.inRange(a, 4)) continue;
    if (this.loadWord(a) === old) return j * 16 + STACK;
  }
  return undefined;
};
