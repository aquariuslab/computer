// Authored by: @greebledmind
/**
 * Native IR: a word-level reversible instruction set and its fixed interpreter.
 *
 * This is the target for compiling C, C++ and Rust (through LLVM IR) to native
 * softspace without simulating a processor. Each instruction is a bijection on
 * the machine state (registers, memory, history, stack pointer):
 *
 *   bin / cast / select / lea / load   dst ⊕= f(operands)          (an involution)
 *   store / memset / memcpy            push old bytes; write       (exchange with history)
 *   alloca                             push sp; sp ← align(sp − n); dst ⊕= sp
 *   save (flag on a definition)        push dst; dst ← 0            (before redefining in a loop)
 *   phi group at block entry           parallel copy from the predecessor
 *   call                               keep: the callee's frame goes to history
 *                                      uncompute: run, copy the result, run backwards (Bennett)
 *
 * Control flow records only what it destroys: entering a block with several
 * predecessors pushes which one it came from. Memory is addressed directly: the
 * exchange with history is the reversible store (Closure §4.2, §6; Theorem 6.1
 * assumes effective addressing as a substrate primitive).
 *
 * The history stack is the memory cost of computing without erasure. `uncompute`
 * calls trade time for it: a pure callee leaves no history, at twice the steps.
 * Arithmetic follows RISC-V where C leaves it undefined (division by zero,
 * signed overflow of division, shift amounts), so results match computer's core.
 */

export type IrType =
  | { readonly kind: 'int'; readonly bits: number }
  | { readonly kind: 'ptr' }
  | { readonly kind: 'void' }
  | { readonly kind: 'array'; readonly n: number; readonly elem: IrType }
  | { readonly kind: 'struct'; readonly fields: readonly IrType[]; readonly packed?: boolean };

/** A register, an immediate, or the address of a global. */
export type Operand = { readonly reg: number } | { readonly imm: bigint } | { readonly glob: string };

export type BinFn =
  | 'add' | 'sub' | 'mul' | 'udiv' | 'sdiv' | 'urem' | 'srem' | 'shl' | 'lshr' | 'ashr'
  | 'and' | 'or' | 'xor' | 'eq' | 'ne' | 'ult' | 'ule' | 'ugt' | 'uge' | 'slt' | 'sle' | 'sgt' | 'sge'
  | 'smin' | 'smax' | 'umin' | 'umax';

export type Instr =
  | { readonly op: 'bin'; readonly dst: number; readonly fn: BinFn; readonly a: Operand; readonly b: Operand; readonly w: number; save: boolean }
  | { readonly op: 'cast'; readonly dst: number; readonly kind: 'zext' | 'sext' | 'trunc' | 'same'; readonly a: Operand; readonly from: number; readonly to: number; save: boolean }
  | { readonly op: 'select'; readonly dst: number; readonly c: Operand; readonly a: Operand; readonly b: Operand; save: boolean }
  | { readonly op: 'lea'; readonly dst: number; readonly base: Operand; readonly terms: readonly { idx: Operand; bits: number; scale: bigint }[]; readonly offset: bigint; save: boolean }
  | { readonly op: 'load'; readonly dst: number; readonly addr: Operand; readonly bytes: number; save: boolean }
  | { readonly op: 'store'; readonly addr: Operand; readonly value: Operand; readonly bytes: number }
  | { readonly op: 'memset'; readonly addr: Operand; readonly value: Operand; readonly len: Operand }
  | { readonly op: 'memcpy'; readonly dst: Operand; readonly src: Operand; readonly len: Operand }
  | { readonly op: 'alloca'; readonly dst: number; readonly size: number; readonly align: number; save: boolean }
  | { readonly op: 'call'; readonly dst: number | null; readonly fn: string; readonly args: readonly Operand[]; save: boolean };

export type Terminator =
  | { readonly op: 'br'; readonly cond: Operand; readonly t: number; readonly f: number }
  | { readonly op: 'jmp'; readonly target: number }
  | { readonly op: 'switch'; readonly value: Operand; readonly w: number; readonly cases: readonly { value: bigint; target: number }[]; readonly def: number }
  | { readonly op: 'ret'; readonly value: Operand | null }
  /** A trap: reaching it stops the program (e.g. a Rust panic path or a call to an undefined function). */
  | { readonly op: 'unreachable'; readonly reason?: string };

export interface Phi {
  readonly dst: number;
  /** Predecessor block index → incoming value. */
  readonly sources: ReadonlyMap<number, Operand>;
}

export interface Block {
  readonly name: string;
  readonly phis: Phi[];
  readonly body: Instr[];
  term: Terminator;
  preds: number[];
  /** Part of a CFG cycle: its definitions may run more than once per frame and are saved first. */
  inCycle: boolean;
}

export interface IrFunction {
  readonly name: string;
  readonly params: readonly number[];
  readonly ret: IrType;
  readonly regTypes: IrType[];
  readonly regNames: string[];
  readonly blocks: Block[];
  /** No store outside its own stack frame and no impure callee: safe to uncompute. */
  pure: boolean;
}

/** Static data: an initial image plus pointers to other globals (relocations). */
export interface IrGlobal {
  readonly name: string;
  readonly size: number;
  readonly align: number;
  readonly constant: boolean;
  readonly bytes: Uint8Array;
  readonly relocs: readonly { readonly offset: number; readonly target: string; readonly addend: number }[];
}

export interface IrModule {
  readonly functions: Map<string, IrFunction>;
  readonly globals: Map<string, IrGlobal>;
  /** Functions declared but not defined: calling one traps in the interpreter. */
  readonly externs: Map<string, { readonly ret: IrType; readonly params: readonly IrType[] }>;
  readonly pointerBits: number;
}

// ── helpers ─────────────────────────────────────────────────────────────────

export function typeBits(t: IrType, pointerBits: number): number {
  if (t.kind === 'int') return t.bits;
  if (t.kind === 'ptr') return pointerBits;
  throw new RangeError(`no register width for ${t.kind}`);
}

const mask = (w: number) => (1n << BigInt(w)) - 1n;
const toSigned = (x: bigint, w: number) => (x >> BigInt(w - 1) ? x - (1n << BigInt(w)) : x);
const shiftAmount = (b: bigint, w: number) => Number((w & (w - 1)) === 0 ? b & BigInt(w - 1) : b % BigInt(w));

export function evalBin(fn: BinFn, a: bigint, b: bigint, w: number): bigint {
  const m = mask(w);
  const sa = toSigned(a, w);
  const sb = toSigned(b, w);
  const min = -(1n << BigInt(w - 1));
  switch (fn) {
    case 'add': return (a + b) & m;
    case 'sub': return (a - b) & m;
    case 'mul': return (a * b) & m;
    case 'udiv': return b === 0n ? m : a / b;
    case 'urem': return b === 0n ? a : a % b;
    case 'sdiv': return b === 0n ? m : sa === min && sb === -1n ? a : (sa / sb) & m;
    case 'srem': return b === 0n ? a : sa === min && sb === -1n ? 0n : (sa % sb) & m;
    case 'shl': return (a << BigInt(shiftAmount(b, w))) & m;
    case 'lshr': return a >> BigInt(shiftAmount(b, w));
    case 'ashr': return (sa >> BigInt(shiftAmount(b, w))) & m;
    case 'and': return a & b;
    case 'or': return a | b;
    case 'xor': return a ^ b;
    case 'eq': return a === b ? 1n : 0n;
    case 'ne': return a !== b ? 1n : 0n;
    case 'ult': return a < b ? 1n : 0n;
    case 'ule': return a <= b ? 1n : 0n;
    case 'ugt': return a > b ? 1n : 0n;
    case 'uge': return a >= b ? 1n : 0n;
    case 'slt': return sa < sb ? 1n : 0n;
    case 'sle': return sa <= sb ? 1n : 0n;
    case 'sgt': return sa > sb ? 1n : 0n;
    case 'sge': return sa >= sb ? 1n : 0n;
    case 'smin': return sa <= sb ? a : b;
    case 'smax': return sa >= sb ? a : b;
    case 'umin': return a <= b ? a : b;
    case 'umax': return a >= b ? a : b;
  }
}

export function evalCast(kind: 'zext' | 'sext' | 'trunc' | 'same', a: bigint, from: number, to: number): bigint {
  if (kind === 'sext') return toSigned(a, from) & mask(to);
  if (kind === 'trunc') return a & mask(to);
  return a;
}

/** Places the globals from `base` (module order, each aligned) and builds their initial bytes. */
export function layoutGlobals(module: IrModule, base: number): { addr: Map<string, number>; bytes: Map<number, number> } {
  const addr = new Map<string, number>();
  const bytes = new Map<number, number>();
  let at = base;
  for (const g of module.globals.values()) {
    at = Math.ceil(at / g.align) * g.align;
    addr.set(g.name, at);
    at += Math.max(g.size, 1);
  }
  const put = (a: number, n: number, v: bigint) => {
    for (let i = 0; i < n; i++, v >>= 8n) {
      const b = Number(v & 0xffn);
      if (b) bytes.set((a + i) >>> 0, b);
      else bytes.delete((a + i) >>> 0);
    }
  };
  for (const g of module.globals.values()) {
    const at0 = addr.get(g.name)!;
    g.bytes.forEach((b, i) => put(at0 + i, 1, BigInt(b)));
    for (const r of g.relocs) {
      const target = addr.get(r.target);
      if (target === undefined) throw new RangeError(`global ${g.name} points to unknown ${r.target}`);
      put(at0 + r.offset, module.pointerBits / 8, BigInt(target + r.addend));
    }
  }
  return { addr, bytes };
}

// ── the machine ─────────────────────────────────────────────────────────────

type Entry =
  | { readonly k: 'reg'; readonly v: bigint }
  | { readonly k: 'mem'; readonly addr: number; readonly old: readonly number[] }
  | { readonly k: 'sp'; readonly v: number }
  | { readonly k: 'edge'; readonly from: number }
  | { readonly k: 'frame'; readonly regs: bigint[]; readonly retBlock: number; readonly value: bigint; readonly spAtRet: number };

interface Invocation {
  readonly regs: bigint[];
  readonly retBlock: number;
  readonly value: bigint;
  readonly spAtRet: number;
}

export interface MachineOptions {
  /** Initial stack pointer (the stack grows down). */
  readonly stackTop?: number;
  /** Where the globals are placed (in module order, each aligned). */
  readonly globalBase?: number;
  /** Uncompute calls to pure functions (Bennett): no history, about twice the steps. */
  readonly uncomputePureCalls?: boolean;
  /** Stop a runaway program. */
  readonly maxSteps?: number;
}

export class NativeMachine {
  readonly module: IrModule;
  readonly mem = new Map<number, number>();
  readonly history: Entry[] = [];
  sp: number;
  readonly globalAddr = new Map<string, number>();
  steps = 0;
  peakHistory = 0;
  private readonly opts: Required<MachineOptions>;

  constructor(module: IrModule, opts: MachineOptions = {}) {
    this.module = module;
    this.opts = { stackTop: 0x80008000, globalBase: 0x80100000, uncomputePureCalls: false, maxSteps: 50_000_000, ...opts };
    this.sp = this.opts.stackTop;
    const image = layoutGlobals(module, this.opts.globalBase);
    for (const [name, a] of image.addr) this.globalAddr.set(name, a);
    for (const [a, b] of image.bytes) this.mem.set(a, b);
  }

  // memory (byte addressed, little-endian; unset bytes read as zero)
  readBytes(addr: number, n: number): bigint {
    let v = 0n;
    for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(this.mem.get((addr + i) >>> 0) ?? 0);
    return v;
  }
  writeBytes(addr: number, n: number, v: bigint): void {
    for (let i = 0; i < n; i++) {
      const b = Number((v >> BigInt(8 * i)) & 0xffn);
      const a = (addr + i) >>> 0;
      if (b === 0) this.mem.delete(a);
      else this.mem.set(a, b);
    }
  }
  writeBuffer(addr: number, data: Uint8Array): void {
    data.forEach((b, i) => this.writeBytes(addr + i, 1, BigInt(b)));
  }
  readBuffer(addr: number, n: number): Uint8Array {
    return Uint8Array.from({ length: n }, (_, i) => this.mem.get((addr + i) >>> 0) ?? 0);
  }

  private push(e: Entry): void {
    this.history.push(e);
    if (this.history.length > this.peakHistory) this.peakHistory = this.history.length;
  }
  private pop<K extends Entry['k']>(k: K): Extract<Entry, { k: K }> {
    const e = this.history.pop();
    if (!e || e.k !== k) throw new Error(`history out of step: expected ${k}, found ${e?.k ?? 'nothing'}`);
    return e as Extract<Entry, { k: K }>;
  }
  private tick(): void {
    if (++this.steps > this.opts.maxSteps) throw new Error('step limit reached');
  }

  private fn(name: string): IrFunction {
    const f = this.module.functions.get(name);
    if (!f) throw new RangeError(`unknown function ${name}`);
    return f;
  }

  private val(o: Operand, regs: bigint[]): bigint {
    if ('reg' in o) return regs[o.reg];
    if ('imm' in o) return o.imm;
    const a = this.globalAddr.get(o.glob);
    if (a === undefined) throw new RangeError(`unknown global ${o.glob}`);
    return BigInt(a);
  }

  private width(f: IrFunction, r: number): number {
    return typeBits(f.regTypes[r], this.module.pointerBits);
  }

  private compute(f: IrFunction, ins: Instr, regs: bigint[]): bigint {
    switch (ins.op) {
      case 'bin': return evalBin(ins.fn, this.val(ins.a, regs), this.val(ins.b, regs), ins.w);
      case 'cast': return evalCast(ins.kind, this.val(ins.a, regs), ins.from, ins.to);
      case 'select': return this.val(ins.c, regs) & 1n ? this.val(ins.a, regs) : this.val(ins.b, regs);
      case 'lea': {
        let v = this.val(ins.base, regs) + ins.offset;
        for (const t of ins.terms) v += toSigned(this.val(t.idx, regs), t.bits) * t.scale;
        return v & mask(this.module.pointerBits);
      }
      case 'load': return this.readBytes(Number(this.val(ins.addr, regs)), ins.bytes);
      default: throw new Error(`no value for ${ins.op}`);
    }
  }

  // ── forward ──
  private invoke(f: IrFunction, args: readonly bigint[]): Invocation {
    const regs: bigint[] = f.regTypes.map(() => 0n);
    f.params.forEach((r, i) => (regs[r] = args[i] & mask(this.width(f, r))));
    const spEntry = this.sp;
    let prev = -1;
    let b = 0;
    for (;;) {
      const blk = f.blocks[b];
      if (prev >= 0 && blk.preds.length > 1) this.push({ k: 'edge', from: prev });
      if (blk.phis.length) {
        const values = blk.phis.map((p) => this.val(p.sources.get(prev)!, regs));
        blk.phis.forEach((p, i) => {
          this.tick();
          if (blk.inCycle) {
            this.push({ k: 'reg', v: regs[p.dst] });
            regs[p.dst] = 0n;
          }
          regs[p.dst] ^= values[i];
        });
      }
      for (const ins of blk.body) this.exec(f, ins, regs);
      this.tick();
      const t = blk.term;
      prev = b;
      if (t.op === 'jmp') b = t.target;
      else if (t.op === 'br') b = this.val(t.cond, regs) & 1n ? t.t : t.f;
      else if (t.op === 'switch') {
        const v = this.val(t.value, regs);
        b = t.cases.find((c) => c.value === v)?.target ?? t.def;
      } else if (t.op === 'ret') {
        const value = t.value ? this.val(t.value, regs) : 0n;
        const spAtRet = this.sp;
        this.sp = spEntry;
        return { regs, retBlock: b, value, spAtRet };
      } else throw new Error(`trap in ${f.name}${t.reason ? `: ${t.reason}` : ''}`);
    }
  }

  private exec(f: IrFunction, ins: Instr, regs: bigint[]): void {
    this.tick();
    if ('save' in ins && ins.save && ins.dst !== null) {
      this.push({ k: 'reg', v: regs[ins.dst] });
      regs[ins.dst] = 0n;
    }
    switch (ins.op) {
      case 'memset': case 'memcpy': {
        const addr = Number(this.val(ins.op === 'memset' ? ins.addr : ins.dst, regs));
        const len = Number(this.val(ins.len, regs));
        const data = ins.op === 'memset'
          ? new Uint8Array(len).fill(Number(this.val(ins.value, regs) & 0xffn))
          : this.readBuffer(Number(this.val(ins.src, regs)), len); // read first: memmove semantics
        this.push({ k: 'mem', addr, old: Array.from(this.readBuffer(addr, len)) });
        this.writeBuffer(addr, data);
        return;
      }
      case 'store': {
        const addr = Number(this.val(ins.addr, regs));
        this.push({ k: 'mem', addr, old: Array.from(this.readBuffer(addr, ins.bytes)) });
        this.writeBytes(addr, ins.bytes, this.val(ins.value, regs));
        return;
      }
      case 'alloca': {
        this.push({ k: 'sp', v: this.sp });
        this.sp = Math.floor((this.sp - ins.size) / ins.align) * ins.align;
        regs[ins.dst] ^= BigInt(this.sp >>> 0);
        return;
      }
      case 'call': {
        if (this.module.externs.has(ins.fn)) throw new Error(`call to undefined function ${ins.fn} in ${f.name}`);
        const callee = this.fn(ins.fn);
        const args = ins.args.map((a) => this.val(a, regs));
        if (this.opts.uncomputePureCalls && callee.pure) {
          const h = this.history.length;
          const r = this.invoke(callee, args);
          this.undoInvoke(callee, r.regs, r.retBlock, r.spAtRet, args);
          if (this.history.length !== h) throw new Error('uncomputed call left history');
          if (ins.dst !== null) regs[ins.dst] ^= r.value;
        } else {
          const r = this.invoke(callee, args);
          this.push({ k: 'frame', regs: r.regs, retBlock: r.retBlock, value: r.value, spAtRet: r.spAtRet });
          if (ins.dst !== null) regs[ins.dst] ^= r.value;
        }
        return;
      }
      default:
        regs[ins.dst] ^= this.compute(f, ins, regs);
    }
  }

  // ── backward ──
  private undoInvoke(f: IrFunction, regs: bigint[], retBlock: number, spAtRet: number, args: readonly bigint[]): void {
    this.sp = spAtRet;
    let b = retBlock;
    for (;;) {
      const blk = f.blocks[b];
      this.tick();
      for (let i = blk.body.length - 1; i >= 0; i--) this.undo(f, blk.body[i], regs);
      if (b === 0) break;
      let prev: number;
      if (blk.inCycle) {
        for (let i = blk.phis.length - 1; i >= 0; i--) {
          this.tick();
          regs[blk.phis[i].dst] = this.pop('reg').v;
        }
        prev = blk.preds.length > 1 ? this.pop('edge').from : blk.preds[0];
      } else {
        prev = blk.preds.length > 1 ? this.pop('edge').from : blk.preds[0];
        for (const p of blk.phis) {
          this.tick();
          regs[p.dst] ^= this.val(p.sources.get(prev)!, regs);
        }
      }
      b = prev;
    }
    // Back at entry: only the arguments may remain.
    regs.forEach((v, r) => {
      const i = f.params.indexOf(r);
      const expect = i >= 0 ? args[i] & mask(this.width(f, r)) : 0n;
      if (v !== expect) throw new Error(`reversal of ${f.name} left ${f.regNames[r]} = ${v}`);
    });
  }

  private undo(f: IrFunction, ins: Instr, regs: bigint[]): void {
    this.tick();
    switch (ins.op) {
      case 'memset': case 'memcpy': {
        const addr = Number(this.val(ins.op === 'memset' ? ins.addr : ins.dst, regs));
        const e = this.pop('mem');
        if (e.addr !== addr || e.old.length !== Number(this.val(ins.len, regs))) throw new Error(`${ins.op} reversal found a different range`);
        e.old.forEach((b, i) => this.writeBytes(addr + i, 1, BigInt(b)));
        return;
      }
      case 'store': {
        const addr = Number(this.val(ins.addr, regs));
        const e = this.pop('mem');
        if (e.addr !== addr || this.readBytes(addr, ins.bytes) !== (this.val(ins.value, regs) & mask(8 * ins.bytes)))
          throw new Error('store reversal found different memory');
        e.old.forEach((b, i) => this.writeBytes(addr + i, 1, BigInt(b)));
        return;
      }
      case 'alloca':
        regs[ins.dst] ^= BigInt(this.sp >>> 0);
        this.sp = this.pop('sp').v;
        break;
      case 'call': {
        const callee = this.fn(ins.fn);
        const args = ins.args.map((a) => this.val(a, regs));
        if (this.opts.uncomputePureCalls && callee.pure) {
          const r = this.invoke(callee, args); // recompute the result to clear it
          this.undoInvoke(callee, r.regs, r.retBlock, r.spAtRet, args);
          if (ins.dst !== null) regs[ins.dst] ^= r.value;
        } else {
          const e = this.pop('frame');
          if (ins.dst !== null) regs[ins.dst] ^= e.value;
          this.undoInvoke(callee, e.regs, e.retBlock, e.spAtRet, args);
        }
        break;
      }
      default:
        regs[ins.dst] ^= this.compute(f, ins, regs);
    }
    if ('save' in ins && ins.save && ins.dst !== null) {
      if (regs[ins.dst] !== 0n) throw new Error(`reversal of ${f.regNames[ins.dst]} did not clear it`);
      regs[ins.dst] = this.pop('reg').v;
    }
  }

  // ── top level ──

  /** Run forward and keep the frame: the history grows; `uncallLast` reverses it. */
  call(name: string, args: readonly (bigint | number)[]): bigint {
    const f = this.fn(name);
    const a = args.map(BigInt);
    const r = this.invoke(f, a);
    this.push({ k: 'frame', regs: r.regs, retBlock: r.retBlock, value: r.value, spAtRet: r.spAtRet });
    this.lastCalls.push({ f, args: a });
    return r.value;
  }
  private readonly lastCalls: { f: IrFunction; args: bigint[] }[] = [];

  uncallLast(): void {
    const c = this.lastCalls.pop();
    if (!c) throw new RangeError('nothing to reverse');
    const e = this.pop('frame');
    this.undoInvoke(c.f, e.regs, e.retBlock, e.spAtRet, c.args);
  }

  /**
   * Bennett's compute–copy–uncompute at the boundary: run forward, copy the result
   * and the named memory ranges out, run backward. The machine ends exactly as it
   * started, with no history.
   */
  runBennett(name: string, args: readonly (bigint | number)[], outputs: readonly { addr: number; len: number }[] = []) {
    const f = this.fn(name);
    const a = args.map(BigInt);
    const h = this.history.length;
    const steps0 = this.steps;
    this.peakHistory = this.history.length;
    const r = this.invoke(f, a);
    const forwardSteps = this.steps - steps0;
    const peakHistory = this.peakHistory - h;
    const value = r.value;
    const out = outputs.map((o) => this.readBuffer(o.addr, o.len));
    this.undoInvoke(f, r.regs, r.retBlock, r.spAtRet, a);
    if (this.history.length !== h) throw new Error('uncompute left history');
    return { value, outputs: out, forwardSteps, totalSteps: this.steps - steps0, peakHistory };
  }
}
