// Authored by: @greebledmind
/**
 * Native IR → C: the back end that lets a program in native softspace be written
 * out as portable C (C99, <stdint.h> only).
 *
 * The output keeps the native IR's meaning exactly, also where C itself leaves
 * the result undefined: division by zero, INT_MIN / -1 and large shift amounts go
 * through helpers with the RISC-V results the interpreter uses. Pointers are
 * `uint8_t *`; loads and stores go byte by byte (little-endian), so alignment and
 * byte order need no assumptions, and the file needs no libc (freestanding). The C is meant to compile anywhere (host or riscv32) and to come
 * back through clang → LLVM IR → native IR with the same behavior.
 */
import type { BinFn, Instr, IrFunction, IrGlobal, IrModule, IrType, Operand, Terminator } from './nativeIr.ts';

const cName = (n: string) => n.replace(/[^A-Za-z0-9_]/g, '_');
const globalName = (n: string) => `G_${cName(n)}`;

function cType(t: IrType): string {
  if (t.kind === 'ptr') return 'uint8_t *';
  if (t.kind === 'void') return 'void';
  if (t.kind === 'int') {
    if (t.bits === 1 || t.bits === 8) return 'uint8_t';
    if (t.bits === 16) return 'uint16_t';
    if (t.bits === 32) return 'uint32_t';
    if (t.bits === 64) return 'uint64_t';
  }
  throw new RangeError(`no C type for ${JSON.stringify(t)}`);
}

const sType = (w: number) => (w <= 8 ? 'int8_t' : w <= 16 ? 'int16_t' : w <= 32 ? 'int32_t' : 'int64_t');
const uType = (w: number) => (w <= 8 ? 'uint8_t' : w <= 16 ? 'uint16_t' : w <= 32 ? 'uint32_t' : 'uint64_t');

const HELPERS = `
#if defined(__GNUC__) || defined(__clang__)
#define NIR_FN static inline __attribute__((unused))
#else
#define NIR_FN static inline
#endif
#if defined(__GNUC__) || defined(__clang__)
#define NIR_TRAP() __builtin_trap()
#else
#define NIR_TRAP() for (;;) {}
#endif
NIR_FN void nir_fill(uint8_t *d, uint8_t v, uint64_t n) { while (n--) *d++ = v; }
NIR_FN void nir_move(uint8_t *d, const uint8_t *s, uint64_t n) {
  if (d < s) while (n--) *d++ = *s++;
  else { d += n; s += n; while (n--) *--d = *--s; }
}
NIR_FN void nir_copy(void *d, const void *s, unsigned n) {
  unsigned char *dp = (unsigned char *)d;
  const unsigned char *sp = (const unsigned char *)s;
  while (n--) *dp++ = *sp++;
}
/* RISC-V results for the cases C leaves undefined (native IR semantics). */
#define NIR_DIV(W, S)                                                                 \\
  NIR_FN uint##W##_t nir_udiv##W(uint##W##_t a, uint##W##_t b) { return b ? a / b : (uint##W##_t)-1; } \\
  NIR_FN uint##W##_t nir_urem##W(uint##W##_t a, uint##W##_t b) { return b ? a % b : a; } \\
  NIR_FN uint##W##_t nir_sdiv##W(uint##W##_t a, uint##W##_t b) {               \\
    if (!b) return (uint##W##_t)-1;                                                    \\
    if (a == (uint##W##_t)1 << (W - 1) && b == (uint##W##_t)-1) return a;              \\
    return (uint##W##_t)((S)a / (S)b);                                                 \\
  }                                                                                   \\
  NIR_FN uint##W##_t nir_srem##W(uint##W##_t a, uint##W##_t b) {               \\
    if (!b) return a;                                                                  \\
    if (a == (uint##W##_t)1 << (W - 1) && b == (uint##W##_t)-1) return 0;              \\
    return (uint##W##_t)((S)a % (S)b);                                                 \\
  }                                                                                   \\
  NIR_FN uint##W##_t nir_ashr##W(uint##W##_t a, uint##W##_t s) {               \\
    s &= W - 1;                                                                        \\
    return (a >> s) | ((a >> (W - 1)) && s ? ~(uint##W##_t)0 << (W - s) : 0);           \\
  }
NIR_DIV(8, int8_t)
NIR_DIV(16, int16_t)
NIR_DIV(32, int32_t)
NIR_DIV(64, int64_t)
/* Little-endian loads and stores of n bytes, independent of the host's byte order and alignment. */
NIR_FN uint64_t nir_load(const uint8_t *p, unsigned n) { uint64_t v = 0; while (n--) v = (v << 8) | p[n]; return v; }
NIR_FN void nir_store(uint8_t *p, uint64_t v, unsigned n) { for (unsigned i = 0; i < n; i++, v >>= 8) p[i] = (uint8_t)v; }
`;

class Printer {
  readonly f: IrFunction;
  readonly mod: IrModule;
  readonly names: string[];
  readonly lines: string[] = [];
  /** Globals and external functions this function refers to. */
  readonly globals = new Set<string>();
  readonly externs = new Set<string>();

  constructor(f: IrFunction, mod: IrModule) {
    this.f = f;
    this.mod = mod;
    this.names = f.regNames.map((n, i) => `v${i}_${n.replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 40));
  }

  width(t: IrType): number {
    return t.kind === 'int' ? t.bits : this.mod.pointerBits;
  }

  op(o: Operand, t: IrType): string {
    if ('glob' in o) {
      this.globals.add(o.glob);
      const g = globalName(o.glob);
      return t.kind === 'ptr' ? g : `((${cType(t)})(uintptr_t)${g})`;
    }
    if ('reg' in o) {
      const rt = this.f.regTypes[o.reg];
      const name = this.names[o.reg];
      if (rt.kind === t.kind) return name;
      return t.kind === 'ptr' ? `((uint8_t *)(uintptr_t)${name})` : `((${cType(t)})(uintptr_t)${name})`;
    }
    if (t.kind === 'ptr') return o.imm === 0n ? '((uint8_t *)0)' : `((uint8_t *)(uintptr_t)0x${o.imm.toString(16)}u)`;
    const w = this.width(t);
    return w > 32 ? `UINT64_C(0x${o.imm.toString(16)})` : w === 1 ? `${o.imm}` : `0x${o.imm.toString(16)}u`;
  }

  /** An operand of a w-bit integer op (a pointer operand becomes its address). */
  intOp(o: Operand, w: number): string {
    if ('reg' in o && this.f.regTypes[o.reg].kind === 'ptr') return `((${uType(w)})(uintptr_t)${this.names[o.reg]})`;
    return this.op(o, { kind: 'int', bits: w });
  }

  bin(fn: BinFn, a: string, b: string, w: number): string {
    const u = uType(w);
    const s = sType(w);
    const W = w <= 8 ? 8 : w <= 16 ? 16 : w <= 32 ? 32 : 64;
    const wrap = (e: string) => (w === 1 ? `(uint8_t)((${e}) & 1u)` : `(${u})(${e})`);
    switch (fn) {
      case 'add': return wrap(`${a} + ${b}`);
      case 'sub': return wrap(`${a} - ${b}`);
      case 'mul': return w === 1 ? `(uint8_t)(${a} & ${b})` : `(${u})((${W === 64 ? 'uint64_t' : 'uint32_t'})${a} * ${b})`;
      case 'udiv': case 'urem': case 'sdiv': case 'srem':
        if (w !== W) throw new RangeError(`${fn} on i${w}`);
        return `nir_${fn}${W}(${a}, ${b})`;
      case 'shl': return w === 1 ? a : `(${u})((${W === 64 ? 'uint64_t' : 'uint32_t'})${a} << (${b} & ${W - 1}u))`;
      case 'lshr': return w === 1 ? a : `(${u})(${a} >> (${b} & ${W - 1}u))`;
      case 'ashr': return w === 1 ? a : `nir_ashr${W}(${a}, ${b})`;
      case 'and': return `(${u})(${a} & ${b})`;
      case 'or': return `(${u})(${a} | ${b})`;
      case 'xor': return `(${u})(${a} ^ ${b})`;
      case 'eq': return `(${a} == ${b})`;
      case 'ne': return `(${a} != ${b})`;
      case 'ult': return `(${a} < ${b})`;
      case 'ule': return `(${a} <= ${b})`;
      case 'ugt': return `(${a} > ${b})`;
      case 'uge': return `(${a} >= ${b})`;
      case 'slt': return `((${s})${a} < (${s})${b})`;
      case 'sle': return `((${s})${a} <= (${s})${b})`;
      case 'sgt': return `((${s})${a} > (${s})${b})`;
      case 'sge': return `((${s})${a} >= (${s})${b})`;
      case 'smin': return `((${s})${a} <= (${s})${b} ? ${a} : ${b})`;
      case 'smax': return `((${s})${a} >= (${s})${b} ? ${a} : ${b})`;
      case 'umin': return `(${a} <= ${b} ? ${a} : ${b})`;
      case 'umax': return `(${a} >= ${b} ? ${a} : ${b})`;
    }
  }

  instr(ins: Instr): void {
    const T = (r: number) => this.f.regTypes[r];
    const N = (r: number) => this.names[r];
    switch (ins.op) {
      case 'bin': {
        const a = this.intOp(ins.a, ins.w);
        const b = this.intOp(ins.b, ins.w);
        this.lines.push(`  ${N(ins.dst)} = ${this.bin(ins.fn, a, b, ins.w)};`);
        return;
      }
      case 'cast': {
        const a = this.intOp(ins.a, ins.from);
        const dt = T(ins.dst);
        let e: string;
        if (ins.kind === 'sext') e = `(${uType(ins.to)})(${sType(ins.to)})(${sType(ins.from)})${a}`;
        else if (ins.kind === 'trunc' && ins.to === 1) e = `(uint8_t)(${a} & 1u)`;
        else e = `(${uType(ins.to)})${a}`;
        if (dt.kind === 'ptr') e = `(uint8_t *)(uintptr_t)${e}`;
        this.lines.push(`  ${N(ins.dst)} = ${e};`);
        return;
      }
      case 'select':
        this.lines.push(`  ${N(ins.dst)} = ${this.intOp(ins.c, 1)} ? ${this.op(ins.a, T(ins.dst))} : ${this.op(ins.b, T(ins.dst))};`);
        return;
      case 'lea': {
        const parts = [this.op(ins.base, { kind: 'ptr' })];
        for (const t of ins.terms) parts.push(`(intptr_t)(${sType(t.bits)})${this.intOp(t.idx, t.bits)} * ${t.scale}`);
        if (ins.offset) parts.push(`(${ins.offset})`);
        this.lines.push(`  ${N(ins.dst)} = ${parts.join(' + ')};`);
        return;
      }
      case 'load': {
        const p = this.op(ins.addr, { kind: 'ptr' });
        const dt = T(ins.dst);
        const e = `nir_load(${p}, ${ins.bytes})`;
        if (dt.kind === 'ptr') {
          this.lines.push(`  nir_copy(&${N(ins.dst)}, ${p}, sizeof(uint8_t *));`);
          return;
        }
        this.lines.push(`  ${N(ins.dst)} = (${cType(dt)})${e};`);
        return;
      }
      case 'store': {
        const p = this.op(ins.addr, { kind: 'ptr' });
        if ('reg' in ins.value && T(ins.value.reg).kind === 'ptr') {
          this.lines.push(`  nir_copy(${p}, &${N(ins.value.reg)}, sizeof(uint8_t *));`);
          return;
        }
        this.lines.push(`  nir_store(${p}, ${this.intOp(ins.value, ins.bytes * 8)}, ${ins.bytes});`);
        return;
      }
      case 'alloca':
        this.lines.push(`  ${N(ins.dst)} = frame${ins.dst};`);
        return;
      case 'memset':
        this.lines.push(`  nir_fill(${this.op(ins.addr, { kind: 'ptr' })}, (uint8_t)${this.intOp(ins.value, 8)}, ${this.intOp(ins.len, 64)});`);
        return;
      case 'memcpy':
        this.lines.push(`  nir_move(${this.op(ins.dst, { kind: 'ptr' })}, ${this.op(ins.src, { kind: 'ptr' })}, ${this.intOp(ins.len, 64)});`);
        return;
      case 'call': {
        const callee = this.mod.functions.get(ins.fn);
        const ext = this.mod.externs.get(ins.fn);
        const params = callee ? callee.params.map((r) => callee.regTypes[r]) : ext?.params;
        if (!params) throw new RangeError(`unknown function ${ins.fn}`);
        if (ext) this.externs.add(ins.fn);
        const args = ins.args.map((a, i) => this.op(a, params[i]));
        const call = `${cName(ins.fn)}(${args.join(', ')})`;
        this.lines.push(ins.dst === null ? `  ${call};` : `  ${N(ins.dst)} = ${call};`);
        return;
      }
    }
  }

  edge(from: number, to: number, indent: string): string {
    const phis = this.f.blocks[to].phis;
    if (!phis.length) return `${indent}goto ${this.label(to)};`;
    const tmp = phis.map((p, i) => `${cType(this.f.regTypes[p.dst])} t${i} = ${this.op(p.sources.get(from)!, this.f.regTypes[p.dst])};`);
    const set = phis.map((p, i) => `${this.names[p.dst]} = t${i};`);
    return `${indent}{ ${tmp.join(' ')} ${set.join(' ')} goto ${this.label(to)}; }`;
  }

  label(b: number): string {
    return `L${b}_${this.f.blocks[b].name.replace(/[^A-Za-z0-9_]/g, '_')}`;
  }

  term(b: number, t: Terminator): void {
    switch (t.op) {
      case 'jmp':
        this.lines.push(this.edge(b, t.target, '  '));
        return;
      case 'br':
        this.lines.push(`  if (${this.intOp(t.cond, 1)})`, this.edge(b, t.t, '    '), '  else', this.edge(b, t.f, '    '));
        return;
      case 'switch':
        this.lines.push(`  switch (${this.intOp(t.value, t.w)}) {`);
        for (const c of t.cases) this.lines.push(`  case ${this.op({ imm: c.value }, { kind: 'int', bits: t.w })}:`, this.edge(b, c.target, '    '));
        this.lines.push('  default:', this.edge(b, t.def, '    '), '  }');
        return;
      case 'ret':
        this.lines.push(t.value ? `  return ${this.op(t.value, this.f.ret)};` : '  return;');
        return;
      case 'unreachable':
        this.lines.push(`  NIR_TRAP(); /* trap${t.reason ? `: ${t.reason.replace(/\*\//g, '')}` : ''} */`);
    }
  }

  signature(): string {
    const ps = this.f.params.map((r) => `${cType(this.f.regTypes[r])} ${this.names[r]}`);
    return `${cType(this.f.ret)} ${cName(this.f.name)}(${ps.join(', ') || 'void'})`;
  }

  print(): string {
    const f = this.f;
    this.lines.push(`${this.signature()} {`);
    for (const b of f.blocks)
      for (const ins of b.body)
        if (ins.op === 'alloca') this.lines.push(`  _Alignas(${ins.align}) uint8_t frame${ins.dst}[${ins.size}];`);
    const locals = f.regTypes.map((t, r) => r).filter((r) => !f.params.includes(r));
    for (const r of locals) this.lines.push(`  ${cType(f.regTypes[r])} ${this.names[r]} = 0;`);
    f.blocks.forEach((b, i) => {
      this.lines.push(`${this.label(i)}:;`);
      b.body.forEach((ins) => this.instr(ins));
      this.term(i, b.term);
    });
    this.lines.push('}');
    return this.lines.join('\n');
  }
}

export interface PrintCOptions {
  /** Functions to print (default all, in module order). */
  readonly only?: readonly string[];
  /** Comment placed at the top of the file. */
  readonly banner?: string;
}

function printGlobal(g: IrGlobal): string {
  if (g.relocs.length) throw new RangeError(`global ${g.name} holds pointers; printing pointer-valued initializers is not supported yet`);
  const bytes = Array.from(g.bytes, (b) => `0x${b.toString(16).padStart(2, '0')}`);
  const init = bytes.length ? `{ ${bytes.join(', ')} }` : '{ 0 }';
  // Written as bytes, so the layout is the native IR's own (constness is kept by the program's use).
  return `static _Alignas(${g.align}) uint8_t ${globalName(g.name)}[${Math.max(g.size, 1)}] = ${init};`;
}

export function printC(mod: IrModule, opts: PrintCOptions = {}): string {
  const fns = [...mod.functions.values()].filter((f) => !opts.only || opts.only.includes(f.name));
  const printers = fns.map((f) => new Printer(f, mod));
  const bodies = printers.map((pr) => pr.print());
  const globals = new Set(printers.flatMap((pr) => [...pr.globals]));
  const externs = new Set(printers.flatMap((pr) => [...pr.externs]));
  const out: string[] = [];
  out.push(`/* ${opts.banner ?? 'Written out from native softspace IR.'} */`);
  out.push('#include <stdint.h>', HELPERS.trim(), '');
  for (const name of externs) {
    const e = mod.externs.get(name)!;
    out.push(`extern ${cType(e.ret)} ${cName(name)}(${e.params.map(cType).join(', ') || 'void'});`);
  }
  for (const g of mod.globals.values()) if (globals.has(g.name)) out.push(printGlobal(g));
  for (const pr of printers) out.push(`${pr.signature()};`);
  out.push('');
  for (const b of bodies) out.push(b, '');
  return out.join('\n');
}
