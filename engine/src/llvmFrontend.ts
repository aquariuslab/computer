// Authored by: @greebledmind
/**
 * LLVM IR (text) → native IR.
 *
 * Front end for C, C++ and Rust: `clang -S -emit-llvm` or `rustc --emit=llvm-ir`.
 * Any pointer width works; riscv32 matches computer's core. The supported subset
 * is what -O1 produces for freestanding integer code:
 *
 *   integer arithmetic, shifts, logic, icmp, select, zext/sext/trunc, ptrtoint/inttoptr,
 *   phi, br, switch, ret, unreachable, alloca (constant size), load, store,
 *   getelementptr, calls, globals with constant initializers,
 *   llvm.{s,u}{min,max}, llvm.memset, llvm.memcpy, llvm.memmove
 *
 * A call to a function that is only declared, directly followed by `unreachable`
 * (a Rust panic, a C abort), becomes a trap. Anything else outside the subset is
 * rejected with the line that contains it. Intrinsics without semantics here
 * (lifetime markers, noalias scope declarations, assume) are dropped.
 */
import type { BinFn, Block, Instr, IrFunction, IrGlobal, IrModule, IrType, Operand, Phi, Terminator } from './nativeIr.ts';

/** Pointer size of the module being parsed (parsing is synchronous; set by parseLlvmModule). */
let PTR_BYTES = 4;
/** Named types (`%struct.T = type { ... }`) of the module being parsed. */
const NAMED_TYPES = new Map<string, IrType>();
const DROPPED_INTRINSICS = /^(lifetime|experimental\.noalias|assume|dbg|donothing|sideeffect)/;

const INT_BIN: Record<string, BinFn> = {
  add: 'add', sub: 'sub', mul: 'mul', udiv: 'udiv', sdiv: 'sdiv', urem: 'urem', srem: 'srem',
  shl: 'shl', lshr: 'lshr', ashr: 'ashr', and: 'and', or: 'or', xor: 'xor',
};
const ICMP: Record<string, BinFn> = {
  eq: 'eq', ne: 'ne', ult: 'ult', ule: 'ule', ugt: 'ugt', uge: 'uge', slt: 'slt', sle: 'sle', sgt: 'sgt', sge: 'sge',
};
const MINMAX: Record<string, BinFn> = { smin: 'smin', smax: 'smax', umin: 'umin', umax: 'umax' };
const FLAGS = new Set(['nuw', 'nsw', 'exact', 'disjoint', 'samesign', 'nneg', 'inbounds', 'volatile', 'tail', 'musttail', 'notail']);
const ATTRS = new Set([
  'noundef', 'nonnull', 'signext', 'zeroext', 'readonly', 'writeonly', 'readnone', 'noalias', 'nocapture',
  'captures', 'dereferenceable', 'dereferenceable_or_null', 'align', 'returned', 'immarg', 'inreg', 'nofree', 'range',
  'dso_local', 'local_unnamed_addr', 'unnamed_addr', 'internal', 'private', 'hidden', 'protected', 'linkonce_odr', 'weak', 'weak_odr', 'external',
  // calling conventions: every call stays inside one program, so the convention does not matter
  'fastcc', 'coldcc', 'ccc', 'tailcc',
]);

// ── types ───────────────────────────────────────────────────────────────────

export function typeSize(t: IrType): number {
  switch (t.kind) {
    case 'int': return t.bits <= 8 ? 1 : t.bits <= 16 ? 2 : t.bits <= 32 ? 4 : 8;
    case 'ptr': return PTR_BYTES;
    case 'array': return t.n * typeSize(t.elem);
    case 'struct': {
      if (t.packed) return t.fields.reduce((n, f) => n + typeSize(f), 0);
      let off = 0;
      for (const f of t.fields) off = Math.ceil(off / typeAlign(f)) * typeAlign(f) + typeSize(f);
      return Math.ceil(off / typeAlign(t)) * typeAlign(t);
    }
    case 'void': return 0;
  }
}

/** Natural alignment (riscv32 "e-m:e-p:32:32-i64:64-n32-S128"; 64-bit hosts align i64 and ptr to 8). */
export function typeAlign(t: IrType): number {
  switch (t.kind) {
    case 'int': return typeSize(t);
    case 'ptr': return PTR_BYTES;
    case 'array': return typeAlign(t.elem);
    case 'struct': return t.packed ? 1 : Math.max(1, ...t.fields.map(typeAlign));
    case 'void': return 1;
  }
}

function fieldOffset(t: Extract<IrType, { kind: 'struct' }>, index: number): number {
  if (t.packed) return t.fields.slice(0, index).reduce((n, f) => n + typeSize(f), 0);
  let off = 0;
  for (let i = 0; i <= index; i++) {
    off = Math.ceil(off / typeAlign(t.fields[i])) * typeAlign(t.fields[i]);
    if (i < index) off += typeSize(t.fields[i]);
  }
  return off;
}

// ── tokens ──────────────────────────────────────────────────────────────────

const TOKEN = /\s*(%"[^"]*"|%[-\w.$]+|@"[^"]*"|@[-\w.$]+|c"[^"]*"|-?\d+|[A-Za-z_][\w.$]*|[[\]{}(),=*<>:!#])/y;

function tokenize(line: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while (TOKEN.lastIndex < line.length && (m = TOKEN.exec(line))) out.push(m[1]);
  return out;
}

class Cursor {
  i = 0;
  readonly t: string[];
  readonly line: string;
  constructor(t: string[], line: string) {
    this.t = t;
    this.line = line;
  }
  peek(k = 0) { return this.t[this.i + k]; }
  next() {
    const x = this.t[this.i++];
    if (x === undefined) this.fail('unexpected end of line');
    return x;
  }
  eat(x: string) {
    if (this.peek() !== x) this.fail(`expected '${x}', found '${this.peek()}'`);
    this.i++;
  }
  maybe(x: string) {
    if (this.peek() === x) {
      this.i++;
      return true;
    }
    return false;
  }
  skipFlags() {
    while (FLAGS.has(this.peek())) this.i++;
  }
  skipAttrs() {
    for (;;) {
      const x = this.peek();
      if (x === undefined || !ATTRS.has(x)) return;
      this.i++;
      if (this.peek() === '(') {
        let depth = 0;
        do {
          const y = this.next();
          if (y === '(') depth++;
          if (y === ')') depth--;
        } while (depth > 0);
      } else if (x === 'align' || x === 'dereferenceable') this.next();
    }
  }
  fail(msg: string): never {
    throw new SyntaxError(`${msg}: ${this.line.trim()}`);
  }
}

function parseType(c: Cursor): IrType {
  const x = c.next();
  if (/^i\d+$/.test(x)) return { kind: 'int', bits: Number(x.slice(1)) };
  if (x === 'ptr') return { kind: 'ptr' };
  if (x.startsWith('%')) {
    const t = NAMED_TYPES.get(unquote(x.slice(1)));
    return t ?? c.fail(`unknown or opaque type ${x}`);
  }
  if (x === 'void') return { kind: 'void' };
  if (x === '[') {
    const n = Number(c.next());
    c.eat('x');
    const elem = parseType(c);
    c.eat(']');
    return { kind: 'array', n, elem };
  }
  if (x === '{' || (x === '<' && c.peek() === '{')) {
    const packed = x === '<';
    if (packed) c.eat('{');
    const fields: IrType[] = [];
    if (!c.maybe('}')) {
      do fields.push(parseType(c));
      while (c.maybe(','));
      c.eat('}');
    }
    if (packed) c.eat('>');
    return { kind: 'struct', fields, packed };
  }
  return c.fail(`unsupported type '${x}'`);
}

// ── functions ───────────────────────────────────────────────────────────────

interface Pending {
  name: string;
  phis: { dst: number; incoming: [Operand, string][] }[];
  body: Instr[];
  term: ((label: (n: string) => number) => Terminator) | null;
}

class FunctionBuilder {
  readonly regTypes: IrType[] = [];
  readonly regNames: string[] = [];
  private readonly regIndex = new Map<string, number>();
  readonly params: number[] = [];
  readonly blocks: Pending[] = [];
  readonly allocaRegs = new Set<number>();

  readonly name: string;
  readonly ret: IrType;
  constructor(name: string, ret: IrType) {
    this.name = name;
    this.ret = ret;
  }

  reg(name: string, type?: IrType): number {
    let r = this.regIndex.get(name);
    if (r === undefined) {
      r = this.regTypes.length;
      this.regIndex.set(name, r);
      this.regNames.push(name.slice(1));
      this.regTypes.push(type ?? { kind: 'int', bits: 32 });
    } else if (type) this.regTypes[r] = type;
    return r;
  }

  operand(c: Cursor, type: IrType): Operand {
    const x = c.next();
    if (x.startsWith('%')) return { reg: this.reg(x) };
    if (x.startsWith('@')) return { glob: unquote(x.slice(1)) };
    if (/^-?\d+$/.test(x)) {
      const bits = bitsOf(type);
      return { imm: BigInt(x) & ((1n << BigInt(bits)) - 1n) };
    }
    if (x === 'inttoptr') {
      // a constant address, as in a memory-mapped device: inttoptr (i32 N to ptr)
      c.eat('(');
      const from = parseType(c);
      const v = this.operand(c, from);
      c.eat('to');
      const to = parseType(c);
      c.eat(')');
      if (!('imm' in v)) c.fail('inttoptr of a non-constant in a constant expression');
      return { imm: v.imm & ((1n << BigInt(bitsOf(to))) - 1n) };
    }
    if (x === 'true') return { imm: 1n };
    if (x === 'false' || x === 'null' || x === 'undef' || x === 'poison' || x === 'zeroinitializer') return { imm: 0n };
    return c.fail(`unsupported operand '${x}'`);
  }

  typedOperand(c: Cursor): { type: IrType; op: Operand } {
    const type = parseType(c);
    c.skipAttrs();
    return { type, op: this.operand(c, type) };
  }
}

const bitsOf = (t: IrType) => (t.kind === 'int' ? t.bits : PTR_BYTES * 8);
const unquote = (n: string) => (n.startsWith('"') ? n.slice(1, -1) : n);

function parseInstruction(fb: FunctionBuilder, blk: Pending, line: string): void {
  const c = new Cursor(tokenize(line.replace(/,\s*![\w.]+\s*!\d+/g, '').replace(/#\d+/g, '')), line);
  let dstName: string | null = null;
  if (c.peek()?.startsWith('%') && c.peek(1) === '=') {
    dstName = c.next();
    c.eat('=');
  }
  c.skipFlags();
  const op = c.next();
  const def = (type: IrType) => fb.reg(dstName ?? c.fail('instruction needs a result'), type);

  if (op in INT_BIN) {
    c.skipFlags();
    const { type, op: a } = fb.typedOperand(c);
    c.eat(',');
    const b = fb.operand(c, type);
    blk.body.push({ op: 'bin', dst: def(type), fn: INT_BIN[op], a, b, w: bitsOf(type), save: false });
    return;
  }
  switch (op) {
    case 'icmp': {
      c.skipFlags();
      const pred = c.next();
      const { type, op: a } = fb.typedOperand(c);
      c.eat(',');
      const b = fb.operand(c, type);
      blk.body.push({ op: 'bin', dst: def({ kind: 'int', bits: 1 }), fn: ICMP[pred] ?? c.fail(`icmp ${pred}`), a, b, w: bitsOf(type), save: false });
      return;
    }
    case 'select': {
      const cond = fb.typedOperand(c).op;
      c.eat(',');
      const { type, op: a } = fb.typedOperand(c);
      c.eat(',');
      const b = fb.typedOperand(c).op;
      blk.body.push({ op: 'select', dst: def(type), c: cond, a, b, save: false });
      return;
    }
    case 'zext': case 'sext': case 'trunc': case 'ptrtoint': case 'inttoptr': case 'bitcast': {
      c.skipFlags();
      const { type: from, op: a } = fb.typedOperand(c);
      c.eat('to');
      const to = parseType(c);
      const kind = op === 'zext' || op === 'sext' || op === 'trunc' ? op : bitsOf(from) === bitsOf(to) ? 'same' : bitsOf(to) < bitsOf(from) ? 'trunc' : 'zext';
      blk.body.push({ op: 'cast', dst: def(to), kind, a, from: bitsOf(from), to: bitsOf(to), save: false });
      return;
    }
    case 'freeze': {
      // freeze stops poison spreading; native values are always defined, so it is a copy
      const { type, op: a } = fb.typedOperand(c);
      blk.body.push({ op: 'cast', dst: def(type), kind: 'same', a, from: bitsOf(type), to: bitsOf(type), save: false });
      return;
    }
    case 'phi': {
      const type = parseType(c);
      const incoming: [Operand, string][] = [];
      do {
        c.eat('[');
        const v = fb.operand(c, type);
        c.eat(',');
        const label = c.next();
        c.eat(']');
        incoming.push([v, label]);
      } while (c.maybe(','));
      blk.phis.push({ dst: def(type), incoming });
      return;
    }
    case 'alloca': {
      const type = parseType(c);
      let align = typeAlign(type);
      while (c.maybe(',')) {
        if (c.peek() === 'align') {
          c.next();
          align = Number(c.next());
        } else c.fail('dynamic alloca is not supported');
      }
      const dst = def({ kind: 'ptr' });
      fb.allocaRegs.add(dst);
      blk.body.push({ op: 'alloca', dst, size: typeSize(type), align, save: false });
      return;
    }
    case 'load': {
      c.skipFlags();
      const type = parseType(c);
      c.eat(',');
      const addr = fb.typedOperand(c).op;
      blk.body.push({ op: 'load', dst: def(type), addr, bytes: typeSize(type), save: false });
      return;
    }
    case 'store': {
      c.skipFlags();
      const { type, op: value } = fb.typedOperand(c);
      c.eat(',');
      const addr = fb.typedOperand(c).op;
      blk.body.push({ op: 'store', addr, value, bytes: typeSize(type) });
      return;
    }
    case 'getelementptr': {
      c.skipFlags();
      c.skipFlags();
      let cur = parseType(c);
      c.eat(',');
      const base = fb.typedOperand(c).op;
      const terms: { idx: Operand; bits: number; scale: bigint }[] = [];
      let offset = 0n;
      let first = true;
      while (c.maybe(',')) {
        const { type, op: idx } = fb.typedOperand(c);
        let scale: number;
        if (first) scale = typeSize(cur);
        else if (cur.kind === 'array') {
          cur = cur.elem;
          scale = typeSize(cur);
        } else if (cur.kind === 'struct') {
          if (!('imm' in idx)) return c.fail('struct index must be constant');
          const k = Number(idx.imm);
          offset += BigInt(fieldOffset(cur, k));
          cur = cur.fields[k];
          continue;
        } else return c.fail('cannot index this type');
        first = false;
        if ('imm' in idx) {
          const bits = bitsOf(type);
          const s = idx.imm >> BigInt(bits - 1) ? idx.imm - (1n << BigInt(bits)) : idx.imm;
          offset += s * BigInt(scale);
        } else terms.push({ idx, bits: bitsOf(type), scale: BigInt(scale) });
      }
      blk.body.push({ op: 'lea', dst: def({ kind: 'ptr' }), base, terms, offset, save: false });
      return;
    }
    case 'call': {
      c.skipAttrs();
      const ret = parseType(c);
      if (c.peek() === '(') c.fail('call to a varargs function (printf-style) is not supported');
      const callee = c.next();
      if (!callee.startsWith('@')) c.fail('indirect call (through a function pointer) is not supported');
      const intrinsic = /^@llvm\.([\w.]+?)(?:\.(?:p0|i\d+|v\d+\w*))*$/.exec(callee)?.[1];
      if (intrinsic && DROPPED_INTRINSICS.test(intrinsic)) return;
      c.eat('(');
      const args: { type: IrType; op: Operand }[] = [];
      if (!c.maybe(')')) {
        do args.push(fb.typedOperand(c));
        while (c.maybe(','));
        c.eat(')');
      }
      if (intrinsic === 'memset' || intrinsic === 'memcpy' || intrinsic === 'memmove') {
        if (intrinsic === 'memset') blk.body.push({ op: 'memset', addr: args[0].op, value: args[1].op, len: args[2].op });
        else blk.body.push({ op: 'memcpy', dst: args[0].op, src: args[1].op, len: args[2].op });
        return;
      }
      if (intrinsic && intrinsic in MINMAX) {
        blk.body.push({ op: 'bin', dst: def(ret), fn: MINMAX[intrinsic], a: args[0].op, b: args[1].op, w: bitsOf(ret), save: false });
        return;
      }
      if (intrinsic === 'fshl' || intrinsic === 'fshr' || intrinsic === 'ctpop') {
        lowerBitIntrinsic(fb, blk, intrinsic, args.map((a) => a.op), bitsOf(ret), () => def(ret), c);
        return;
      }
      if (intrinsic) c.fail(`unsupported intrinsic ${callee}`);
      blk.body.push({ op: 'call', dst: ret.kind === 'void' ? null : def(ret), fn: unquote(callee.slice(1)), args: args.map((a) => a.op), save: false });
      return;
    }
    case 'br': {
      if (c.peek() === 'label') {
        c.next();
        const target = c.next();
        blk.term = (L) => ({ op: 'jmp', target: L(target) });
      } else {
        const cond = fb.typedOperand(c).op;
        c.eat(',');
        c.eat('label');
        const t = c.next();
        c.eat(',');
        c.eat('label');
        const f = c.next();
        blk.term = (L) => ({ op: 'br', cond, t: L(t), f: L(f) });
      }
      return;
    }
    case 'switch': {
      const { type, op: value } = fb.typedOperand(c);
      c.eat(',');
      c.eat('label');
      const def0 = c.next();
      c.eat('[');
      const cases: [bigint, string][] = [];
      while (!c.maybe(']')) {
        const ct = parseType(c);
        const v = fb.operand(c, ct);
        c.eat(',');
        c.eat('label');
        cases.push([(v as { imm: bigint }).imm, c.next()]);
      }
      blk.term = (L) => ({ op: 'switch', value, w: bitsOf(type), cases: cases.map(([v, l]) => ({ value: v, target: L(l) })), def: L(def0) });
      return;
    }
    case 'ret': {
      if (c.peek() === 'void') blk.term = () => ({ op: 'ret', value: null });
      else {
        const value = fb.typedOperand(c).op;
        blk.term = () => ({ op: 'ret', value });
      }
      return;
    }
    case 'unreachable':
      blk.term = () => ({ op: 'unreachable' });
      return;
  }
  c.fail(`unsupported instruction '${op}'`);
}

/**
 * Funnel shifts (rotates) and population count, written as ordinary operations:
 * the front end lowers them, so no executor needs them.
 */
function lowerBitIntrinsic(
  fb: FunctionBuilder, blk: { body: Instr[] }, name: 'fshl' | 'fshr' | 'ctpop', args: Operand[], w: number, result: () => number, c: Cursor,
): void {
  const type: IrType = { kind: 'int', bits: w };
  let n = 0;
  const tmp = () => fb.reg(`%.${name}.${fb.regTypes.length}.${n++}`, type);
  const bin = (fn: BinFn, a: Operand, b: Operand, dst = tmp(), bw = w): Operand => {
    blk.body.push({ op: 'bin', dst, fn, a, b, w: bw, save: false });
    return { reg: dst };
  };
  const imm = (v: bigint) => ({ imm: v & ((1n << BigInt(w)) - 1n) });
  if (name === 'ctpop') {
    if (![8, 16, 32, 64].includes(w)) c.fail(`ctpop on i${w} is not supported`);
    const rep = (byte: bigint) => {
      let v = 0n;
      for (let i = 0; i < w; i += 8) v |= byte << BigInt(i);
      return imm(v);
    };
    const x = args[0];
    const x1 = bin('sub', x, bin('and', bin('lshr', x, imm(1n)), rep(0x55n)));
    const x2 = bin('add', bin('and', x1, rep(0x33n)), bin('and', bin('lshr', x1, imm(2n)), rep(0x33n)));
    const x3 = bin('and', bin('add', x2, bin('lshr', x2, imm(4n))), rep(0x0fn));
    if (w === 8) blk.body.push({ op: 'cast', dst: result(), kind: 'same', a: x3, from: w, to: w, save: false });
    else bin('lshr', bin('mul', x3, rep(0x01n)), imm(BigInt(w - 8)), result());
    return;
  }
  // fshl(a, b, s) = a << s | b >> (w − s); fshr(a, b, s) = a << (w − s) | b >> s; s taken mod w
  const [a, b, s] = args;
  const sm = bin('and', s, imm(BigInt(w - 1)));
  if (w & (w - 1)) c.fail(`${name} on i${w} is not supported`);
  const ns = bin('sub', imm(BigInt(w)), sm);
  const hi = bin('shl', a, name === 'fshl' ? sm : ns);
  const lo = bin('lshr', b, name === 'fshl' ? ns : sm);
  const both = bin('or', hi, lo);
  const zero = bin('eq', sm, imm(0n), fb.reg(`%.${name}.${fb.regTypes.length}.z`, { kind: 'int', bits: 1 }));
  blk.body.push({ op: 'select', dst: result(), c: zero, a: name === 'fshl' ? a : b, b: both, save: false });
}

function finishFunction(fb: FunctionBuilder): IrFunction {
  const index = new Map(fb.blocks.map((b, i) => [b.name, i]));
  const label = (n: string) => {
    const i = index.get(unquote(n.replace(/^%/, '')));
    if (i === undefined) throw new SyntaxError(`unknown label ${n} in ${fb.name}`);
    return i;
  };
  const blocks: Block[] = fb.blocks.map((p) => {
    if (!p.term) throw new SyntaxError(`block ${p.name} in ${fb.name} has no terminator`);
    return { name: p.name, phis: [], body: p.body, term: p.term(label), preds: [], inCycle: false };
  });
  const succ = (t: Terminator): number[] =>
    t.op === 'jmp' ? [t.target] : t.op === 'br' ? [t.t, t.f] : t.op === 'switch' ? [...new Set([t.def, ...t.cases.map((c) => c.target)])] : [];
  blocks.forEach((b, i) => succ(b.term).forEach((s) => blocks[s].preds.includes(i) || blocks[s].preds.push(i)));
  fb.blocks.forEach((p, i) => {
    blocks[i].phis.push(
      ...p.phis.map((ph): Phi => ({ dst: ph.dst, sources: new Map(ph.incoming.map(([v, l]) => [label(l), v])) })),
    );
  });

  // Blocks on a CFG cycle (Tarjan's strongly connected components).
  const n = blocks.length;
  const idx = Array(n).fill(-1);
  const low = Array(n).fill(0);
  const onStack = Array(n).fill(false);
  const stack: number[] = [];
  let counter = 0;
  const strong = (v: number) => {
    idx[v] = low[v] = counter++;
    stack.push(v);
    onStack[v] = true;
    for (const w of succ(blocks[v].term)) {
      if (idx[w] < 0) {
        strong(w);
        low[v] = Math.min(low[v], low[w]);
      } else if (onStack[w]) low[v] = Math.min(low[v], idx[w]);
    }
    if (low[v] === idx[v]) {
      const comp: number[] = [];
      let w: number;
      do {
        w = stack.pop()!;
        onStack[w] = false;
        comp.push(w);
      } while (w !== v);
      const cyclic = comp.length > 1 || succ(blocks[v].term).includes(v);
      for (const x of comp) blocks[x].inCycle = cyclic;
    }
  };
  for (let v = 0; v < n; v++) if (idx[v] < 0) strong(v);
  for (const b of blocks) for (const ins of b.body) if ('save' in ins) ins.save = b.inCycle;

  return { name: fb.name, params: fb.params, ret: fb.ret, regTypes: fb.regTypes, regNames: fb.regNames, blocks, pure: false };
}

// ── globals ─────────────────────────────────────────────────────────────────

function decodeCString(tok: string): number[] {
  const body = tok.slice(2, -1);
  const out: number[] = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\' && /^[0-9A-Fa-f]{2}$/.test(body.slice(i + 1, i + 3))) {
      out.push(parseInt(body.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (body[i] === '\\' && body[i + 1] === '\\') {
      out.push(0x5c);
      i++;
    } else out.push(body.charCodeAt(i));
  }
  return out;
}

/** Writes a constant of `type` at `off` (little-endian); pointers to globals become relocations. */
function parseConst(c: Cursor, type: IrType, bytes: Uint8Array, off: number, relocs: IrGlobal['relocs'][number][]): void {
  const x = c.peek();
  if (x === 'zeroinitializer' || x === 'undef' || x === 'poison' || x === 'null') {
    c.next();
    return;
  }
  if (type.kind === 'int' || type.kind === 'ptr') {
    const t = c.next();
    if (t.startsWith('@')) {
      if (type.kind !== 'ptr') c.fail('a global address in an integer initializer');
      relocs.push({ offset: off, target: unquote(t.slice(1)), addend: 0 });
      return;
    }
    let v = t === 'true' ? 1n : t === 'false' ? 0n : /^-?\d+$/.test(t) ? BigInt(t) : c.fail(`unsupported constant '${t}'`);
    for (let i = 0; i < typeSize(type); i++, v >>= 8n) bytes[off + i] = Number(v & 0xffn);
    return;
  }
  if (type.kind === 'array') {
    if (x?.startsWith('c"')) {
      decodeCString(c.next()).forEach((b, i) => (bytes[off + i] = b));
      return;
    }
    c.eat('[');
    for (let i = 0; i < type.n; i++) {
      if (i) c.eat(',');
      parseType(c);
      parseConst(c, type.elem, bytes, off + i * typeSize(type.elem), relocs);
    }
    c.eat(']');
    return;
  }
  if (type.kind === 'struct') {
    if (type.packed) c.eat('<');
    c.eat('{');
    type.fields.forEach((f, i) => {
      if (i) c.eat(',');
      parseType(c);
      parseConst(c, f, bytes, off + fieldOffset(type, i), relocs);
    });
    c.eat('}');
    if (type.packed) c.eat('>');
    return;
  }
  c.fail('unsupported initializer');
}

function parseGlobal(line: string): IrGlobal {
  const c = new Cursor(tokenize(line), line);
  const name = unquote(c.next().slice(1));
  c.eat('=');
  while (c.peek() !== 'constant' && c.peek() !== 'global') {
    if (c.peek() === undefined) c.fail('expected constant or global');
    c.next();
  }
  const constant = c.next() === 'constant';
  const type = parseType(c);
  const size = typeSize(type);
  const bytes = new Uint8Array(size);
  const relocs: IrGlobal['relocs'][number][] = [];
  if (c.peek() !== undefined && c.peek() !== ',') parseConst(c, type, bytes, 0, relocs);
  let align = typeAlign(type);
  while (c.maybe(',')) if (c.maybe('align')) align = Number(c.next());
    else c.next();
  return { name, size, align, constant, bytes, relocs };
}

function parseDeclare(line: string): { name: string; ret: IrType; params: IrType[] } {
  const c = new Cursor(tokenize(line.replace(/#\d+/g, '')), line);
  c.eat('declare');
  c.skipAttrs();
  const ret = parseType(c);
  c.skipAttrs();
  const name = unquote(c.next().slice(1));
  c.eat('(');
  const params: IrType[] = [];
  if (/\.\.\.\s*\)/.test(line)) c.fail(`varargs function @${name} (printf-style) is not supported`);
  if (!c.maybe(')')) {
    do {
      if (c.peek() === 'metadata') {
        c.next();
        params.push({ kind: 'int', bits: 32 });
      } else params.push(parseType(c));
      // skip parameter attributes, which may hold parenthesized lists
      for (let depth = 0; depth > 0 || (c.peek() !== ',' && c.peek() !== ')'); ) {
        const t = c.next();
        if (t === '(') depth++;
        if (t === ')') depth--;
      }
    } while (c.maybe(','));
  }
  return { name, ret, params };
}

/** A declared-only call directly before `unreachable` is a trap (panic, abort). */
function lowerTraps(fns: Map<string, IrFunction>): void {
  for (const f of fns.values())
    for (const b of f.blocks) {
      const last = b.body[b.body.length - 1];
      if (b.term.op === 'unreachable' && last?.op === 'call' && !fns.has(last.fn)) {
        b.body.pop();
        b.term = { op: 'unreachable', reason: `call to ${last.fn}` };
      }
    }
}

/** Pointers derived from the function's own allocas (stores through them stay in its frame). */
function computePurity(fns: Map<string, IrFunction>, allocas: Map<string, Set<number>>): void {
  const localStoresOnly = new Map<string, boolean>();
  for (const [name, f] of fns) {
    const local = new Set(allocas.get(name));
    let grew = true;
    while (grew) {
      grew = false;
      for (const b of f.blocks)
        for (const ins of b.body)
          if (ins.op === 'lea' && 'reg' in ins.base && local.has(ins.base.reg) && !local.has(ins.dst)) {
            local.add(ins.dst);
            grew = true;
          }
    }
    const isLocal = (o: Operand) => 'reg' in o && local.has(o.reg);
    localStoresOnly.set(name, f.blocks.every((b) => b.body.every((ins) =>
      ins.op === 'store' || ins.op === 'memset' ? isLocal(ins.addr) : ins.op === 'memcpy' ? isLocal(ins.dst) : true)));
  }
  for (const [name, f] of fns) f.pure = localStoresOnly.get(name)!;
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of fns.values()) {
      if (!f.pure) continue;
      const callsImpure = f.blocks.some((b) =>
        b.body.some((ins) => ins.op === 'call' && !fns.get(ins.fn)?.pure),
      );
      if (callsImpure) {
        f.pure = false;
        changed = true;
      }
    }
  }
}

/** A construct the front end does not support, reported instead of thrown in tolerant mode. */
export interface Rejection {
  readonly function?: string;
  readonly message: string;
}

export interface ParseOptions {
  /**
   * Tolerant mode (for a census): report each unsupported construct here and drop the
   * function (or global) that holds it, instead of stopping at the first one.
   */
  readonly onReject?: (r: Rejection) => void;
}

export function parseLlvmModule(text: string, opts: ParseOptions = {}): IrModule {
  const onReject = opts.onReject;
  const rejected = new Set<string>();
  let skipping: string | null = null; // tolerant mode: inside a dropped function
  const dl = /target datalayout = "([^"]*)"/.exec(text)?.[1] ?? '';
  // LLVM's default pointer size is 64 bits when the datalayout does not say.
  const pointerBits = Number(/(?:^|-)p:(\d+)/.exec(dl)?.[1] ?? 64);
  PTR_BYTES = pointerBits / 8;
  NAMED_TYPES.clear();

  // join multi-line constructs (switch tables); comments and brackets inside strings do not count
  const outsideStrings = (l: string) => l.replace(/"[^"]*"/g, (q) => '"' + '_'.repeat(q.length - 2) + '"');
  const lines: string[] = [];
  let acc = '';
  for (const raw of text.split('\n')) {
    const semi = outsideStrings(raw).indexOf(';');
    const line = semi >= 0 ? raw.slice(0, semi) : raw;
    acc += (acc ? ' ' : '') + line;
    const bare = outsideStrings(acc);
    const open = (bare.match(/\[/g) ?? []).length - (bare.match(/]/g) ?? []).length;
    if (open <= 0) {
      lines.push(acc);
      acc = '';
    }
  }

  // named types may refer to types defined later: resolve them before the functions
  const NAMED_RE = /^%("[^"]*"|[-\w.$]+)\s*=\s*type\s+(.*)$/;
  const pendingTypes = lines.map((l) => NAMED_RE.exec(l.trim())).filter((m): m is RegExpExecArray => !!m && m[2].trim() !== 'opaque');
  for (let progress = true; progress && pendingTypes.length; ) {
    progress = false;
    for (let i = pendingTypes.length - 1; i >= 0; i--) {
      const m = pendingTypes[i];
      try {
        NAMED_TYPES.set(unquote(m[1]), parseType(new Cursor(tokenize(m[2]), m[0])));
        pendingTypes.splice(i, 1);
        progress = true;
      } catch {
        // depends on a type not resolved yet; a type left unresolved is reported below
      }
    }
  }

  const fns = new Map<string, IrFunction>();
  const globals = new Map<string, IrGlobal>();
  const externs = new Map<string, { ret: IrType; params: IrType[] }>();
  const allocas = new Map<string, Set<number>>();
  let fb: FunctionBuilder | null = null;
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    if (skipping !== null) {
      if (s === '}') skipping = null;
      continue;
    }
    try {
    const named = !fb && NAMED_RE.exec(s);
    if (named) {
      if (named[2].trim() !== 'opaque' && !NAMED_TYPES.has(unquote(named[1]))) NAMED_TYPES.set(unquote(named[1]), parseType(new Cursor(tokenize(named[2]), s)));
      continue;
    }
    if (!fb && s.startsWith('@')) {
      const g = parseGlobal(s);
      globals.set(g.name, g);
      continue;
    }
    if (!fb && s.startsWith('declare ')) {
      const d = parseDeclare(s);
      if (!d.name.startsWith('llvm.')) externs.set(d.name, d);
      continue;
    }
    if (s.startsWith('define ')) {
      const c = new Cursor(tokenize(s.replace(/#\d+/g, '')), s);
      c.next();
      c.skipAttrs();
      const ret = parseType(c);
      c.skipAttrs();
      const name = c.next().slice(1);
      fb = new FunctionBuilder(name, ret);
      c.eat('(');
      if (!c.maybe(')')) {
        do {
          const type = parseType(c);
          c.skipAttrs();
          const p = c.next();
          fb.params.push(fb.reg(p, type));
        } while (c.maybe(','));
      }
      continue;
    }
    if (!fb) continue;
    if (s === '}') {
      allocas.set(fb.name, fb.allocaRegs);
      fns.set(fb.name, finishFunction(fb));
      fb = null;
      continue;
    }
    const lab = /^("[^"]*"|[-\w.$]+):/.exec(s);
    if (lab) {
      fb.blocks.push({ name: unquote(lab[1]), phis: [], body: [], term: null });
      continue;
    }
    if (fb.blocks.length === 0) {
      // An unlabelled entry block takes the next unnamed value number (after numbered parameters).
      const numbered = fb.params.filter((r) => /^\d+$/.test(fb!.regNames[r])).length;
      fb.blocks.push({ name: String(numbered), phis: [], body: [], term: null });
    }
    parseInstruction(fb, fb.blocks[fb.blocks.length - 1], s);
    } catch (e) {
      if (!onReject) throw e;
      const header = !fb && s.startsWith('define ') ? /@("[^"]+"|[-\w.$]+)/.exec(s)?.[1]?.replace(/"/g, '') : undefined;
      onReject({ function: fb?.name ?? header, message: (e as Error).message });
      if (header) {
        rejected.add(header);
        skipping = header;
      }
      if (fb) {
        rejected.add(fb.name);
        if (s !== '}') skipping = fb.name;
        fb = null;
      }
    }
  }
  lowerTraps(fns);
  for (const f of [...fns.values()])
    for (const b of f.blocks)
      for (const ins of b.body)
        if (ins.op === 'call' && !fns.has(ins.fn) && !externs.has(ins.fn)) {
          if (onReject && rejected.has(ins.fn)) continue; // its own rejection is already reported
          const msg = `call to unknown function ${ins.fn} in ${f.name}`;
          if (!onReject) throw new SyntaxError(msg);
          onReject({ function: f.name, message: msg });
        }
  computePurity(fns, allocas);
  return { functions: fns, globals, externs, pointerBits };
}
