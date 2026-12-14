// Authored by: @greebledmind
/**
 * Binary → derived rules → native realization (Wolfram eq. 23; §5.1: "a static translator can specialize
 * a binary into a network of native configurations"), for the native law under the contract `final`.
 *
 * The code range of a linked RV32 image is translated once into C: one label per code word, each the
 * instruction's effect on registers held in host locals, with direct transfers as gotos and indirect ones
 * through a switch over the code's addresses. It is compiled into a shared library, kept in the compile
 * cache under the code's hash (Wolfram Fig. 1: the library is established before execution and enters it
 * as an input), and loaded by the substrate host.
 *
 * The translation covers the common path only. Before any instruction that is not plain (a device
 * address, an address outside the window, a store into the code, a jump to an unaligned address, an
 * illegal word) it returns to the interpreter with the state as it was before that instruction, so faults,
 * devices and their messages are the interpreter's, exactly. A store into the code ends the translation's
 * use for the rest of the run.
 *
 * When: a run of an image that is long (AQ_TRANSLATE_AFTER instructions, 2,000,000 by default) and has no
 * translation yet starts its compilation in the background; the next run of that image uses it.
 * AQ_TRANSLATE=sync compiles before the run; AQ_TRANSLATE=off never translates.
 *
 * The check is bound to the library that was checked. A library's first use runs the program twice
 * (translated, then interpreted) and compares; when they agree, the `.checked` marker records the
 * SHA-256 of the library's bytes as they were read before that run. Every later use reads the
 * library, takes its SHA-256 and loads it only when the marker holds that digest. A library whose
 * bytes are not the checked ones (rebuilt, patched or damaged after its check) is never loaded: it is
 * moved aside as `.altered`, its marker is removed, and the run goes to the interpreter, which is the
 * law itself. A marker of the earlier format (a date, no digest) binds nothing, so its library is
 * checked again before it is trusted.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CACHE = join(tmpdir(), 'aq-rv32-compile-cache');
const GENERATOR = 'rv32x/3'; // 3: aqx_t.stop, an address where an indirect jump returns to the host
const BASE = 0x80000000;

const hex = (v: number) => `0x${(v >>> 0).toString(16)}u`;
const sext = (v: number, bits: number) => (v << (32 - bits)) >> (32 - bits);

/**
 * C for the code words of [lo, hi). The code is cut into basic blocks (leaders: the start, every direct
 * target, every word after a transfer); each block is one small function over the register file in memory,
 * and a block passes control to the next by a guaranteed tail call (direct targets) or through a switch over
 * the leaders (indirect jumps). A block checks the step limit once, on entry.
 */
export function translateCode(read32: (a: number) => number, lo: number, hi: number): string {
  const R = (r: number) => (r === 0 ? '0u' : `x[${r}]`);
  const words = (hi - lo) >>> 2;
  const W = (p: number) => read32(p) >>> 0;
  const inCode = (t: number) => (t >>> 0) >= lo && (t >>> 0) < hi && (t & 3) === 0;
  const jalTarget = (p: number, w: number) => (p + (((w >> 31) << 20) | (((w >>> 12) & 255) << 12) | (((w >>> 20) & 1) << 11) | (((w >>> 21) & 1023) << 1))) >>> 0;
  const brTarget = (p: number, w: number) => (p + (((w >> 31) << 12) | (((w >>> 7) & 1) << 11) | (((w >>> 25) & 63) << 5) | (((w >>> 8) & 15) << 1))) >>> 0;
  const leader = new Uint8Array(words + 1);
  leader[0] = 1;
  for (let p = lo; p + 4 <= hi; p += 4) {
    const w = W(p), op = w & 0x7f;
    if (op === 0x6f || op === 0x63 || op === 0x67) {
      if ((p + 4 - lo) >>> 2 < words) leader[(p + 4 - lo) >>> 2] = 1;
      const t = op === 0x6f ? jalTarget(p, w) : op === 0x63 ? brTarget(p, w) : -1;
      if (t >= 0 && inCode(t)) leader[(t - lo) >>> 2] = 1;
    }
  }
  const fn = (p: number) => `B_${p.toString(16)}`;
  const blocks: string[] = [];
  const leaders: number[] = [];
  for (let start = lo; start + 4 <= hi;) {
    leaders.push(start);
    const body: string[] = [];
    let p = start, k = 0, ended = false;
    let len = 0;
    for (let q = start; q + 4 <= hi; q += 4) { len++; const op = W(q) & 0x7f; if (op === 0x6f || op === 0x63 || op === 0x67) break; if (q + 4 < hi && leader[(q + 4 - lo) >>> 2]) break; }
    for (; k < len; k++, p += 4) {
      const w = W(p);
      const op = w & 0x7f, rd = (w >>> 7) & 31, f3 = (w >>> 12) & 7, rs1 = (w >>> 15) & 31, rs2 = (w >>> 20) & 31, f7 = w >>> 25;
      const P = hex(p), N = hex(p + 4);
      const bail = `{ s->steps += ${k}; s->pc = ${P}; return 0; }`;
      const done = `s->steps += ${k + 1};`;
      const set = (v: string) => (rd ? `${R(rd)} = ${v}; ` : '');
      const go = (t: number) => (inCode(t) && leader[(t - lo) >>> 2] ? `__attribute__((musttail)) return ${fn(t)}(s);` : `s->pc = ${hex(t)}; return 0;`);
      const a = R(rs1), b = R(rs2);
      const iimm = sext(w >>> 20, 12) >>> 0;
      let line: string;
      switch (op) {
        case 0x37: line = set(hex(w & 0xfffff000)); break;
        case 0x17: line = set(hex(p + (w & 0xfffff000))); break;
        case 0x6f: { const t = jalTarget(p, w); line = t & 3 ? bail : `${set(N)}${done} ${go(t)}`; ended = true; break; }
        case 0x67:
          line = f3 ? bail : `{ const uint32_t t = (${a} + ${hex(iimm)}) & 0xfffffffeu; if (t & 3) ${bail} ${set(N)}${done} s->pc = t; __attribute__((musttail)) return dispatch(s); }`;
          ended = !f3; break;
        case 0x63: {
          if (f3 === 2 || f3 === 3) { line = bail; ended = true; break; }
          const t = brTarget(p, w);
          const c = [`${a} == ${b}`, `${a} != ${b}`, '', '', `(int32_t)${a} < (int32_t)${b}`, `(int32_t)${a} >= (int32_t)${b}`, `${a} < ${b}`, `${a} >= ${b}`][f3];
          line = t & 3 ? `if (${c}) ${bail} ${done} ${go(p + 4)}` : `${done} if (${c}) { ${go(t)} } ${go(p + 4)}`;
          ended = true; break;
        }
        case 0x03: {
          if (f3 === 3 || f3 > 5) { line = bail; break; }
          const n = (f3 & 3) === 0 ? 1 : (f3 & 3) === 1 ? 2 : 4;
          const ty = ['int8_t', 'int16_t', 'uint32_t', '', 'uint8_t', 'uint16_t'][f3];
          line = `{ const uint32_t ad = ${a} + ${hex(iimm)}; if (__builtin_expect((uint32_t)(ad - ${hex(BASE)}) > s->window - ${n}u, 0)) ${bail} ${ty} v; memcpy(&v, s->ram + (ad - ${hex(BASE)}), ${n}); ${set('(uint32_t)v')}}`;
          break;
        }
        case 0x23: {
          if (f3 > 2) { line = bail; break; }
          const n = f3 === 0 ? 1 : f3 === 1 ? 2 : 4;
          const simm = ((w >> 25) << 5) | ((w >>> 7) & 31);
          const ty = ['uint8_t', 'uint16_t', 'uint32_t'][f3];
          line = `{ const uint32_t ad = ${a} + ${hex(simm)}; if (__builtin_expect((uint32_t)(ad - ${hex(BASE)}) > s->window - ${n}u || ((uint64_t)ad + ${n} > ${hex(lo)} && ad < ${hex(hi)}), 0)) ${bail} const ${ty} v = (${ty})${b}; memcpy(s->ram + (ad - ${hex(BASE)}), &v, ${n}); }`;
          break;
        }
        case 0x13: {
          if ((f3 === 1 && f7 !== 0) || (f3 === 5 && f7 !== 0 && f7 !== 32)) { line = bail; break; }
          const I = hex(iimm);
          line = set([`${a} + ${I}`, `${a} << ${rs2}`, `(uint32_t)((int32_t)${a} < (int32_t)${I})`, `(uint32_t)(${a} < ${I})`, `${a} ^ ${I}`,
            f7 === 32 ? `(uint32_t)((int32_t)${a} >> ${rs2})` : `${a} >> ${rs2}`, `${a} | ${I}`, `${a} & ${I}`][f3]);
          break;
        }
        case 0x33: {
          let e: string | undefined;
          if (f7 === 1) e = [`${a} * ${b}`, `mulh(${a}, ${b})`, `mulhsu(${a}, ${b})`, `mulhu(${a}, ${b})`, `divs(${a}, ${b})`, `divu(${a}, ${b})`, `rems(${a}, ${b})`, `remu(${a}, ${b})`][f3];
          else if (f7 === 0) e = [`${a} + ${b}`, `${a} << (${b} & 31)`, `(uint32_t)((int32_t)${a} < (int32_t)${b})`, `(uint32_t)(${a} < ${b})`, `${a} ^ ${b}`, `${a} >> (${b} & 31)`, `${a} | ${b}`, `${a} & ${b}`][f3];
          else if (f7 === 32 && f3 === 0) e = `${a} - ${b}`;
          else if (f7 === 32 && f3 === 5) e = `(uint32_t)((int32_t)${a} >> (${b} & 31))`;
          line = e === undefined ? bail : set(e);
          break;
        }
        case 0x0f: line = f3 ? bail : ''; break;
        default: line = bail;
      }
      body.push(`  ${line}`);
      if (line === bail) { ended = true; k++; break; }
      if (ended) { k++; break; }
    }
    const next = start + 4 * len;
    const tail = ended ? '' : `  s->steps += ${len}; ${next < hi ? `__attribute__((musttail)) return ${fn(next)}(s);` : `s->pc = ${hex(next)}; return 0;`}\n`;
    blocks.push(`static int ${fn(start)}(aqx_t *s) {\n  uint32_t *const x = s->x;\n  if (__builtin_expect(s->steps + ${len} > s->limit, 0)) { s->pc = ${hex(start)}; return 0; }\n${body.join('\n')}\n${tail}}`);
    start = next;
  }
  return `/* generated by src/softspaceRunTranslate.ts (${GENERATOR}) from the code at ${hex(lo)}..${hex(hi)}: ${leaders.length} blocks */
#include <stdint.h>
#include <string.h>
typedef struct { uint32_t *x; uint32_t pc; uint64_t steps, limit; uint8_t *ram; uint32_t window; uint32_t stop; } aqx_t;
static inline uint32_t mulh(uint32_t a, uint32_t b) { return (uint32_t)(((int64_t)(int32_t)a * (int64_t)(int32_t)b) >> 32); }
static inline uint32_t mulhsu(uint32_t a, uint32_t b) { return (uint32_t)(((int64_t)(int32_t)a * (int64_t)(uint64_t)b) >> 32); }
static inline uint32_t mulhu(uint32_t a, uint32_t b) { return (uint32_t)(((uint64_t)a * (uint64_t)b) >> 32); }
static inline uint32_t divs(uint32_t a, uint32_t b) { return b == 0 ? 0xffffffffu : (a == 0x80000000u && b == 0xffffffffu) ? a : (uint32_t)((int32_t)a / (int32_t)b); }
static inline uint32_t divu(uint32_t a, uint32_t b) { return b == 0 ? 0xffffffffu : a / b; }
static inline uint32_t rems(uint32_t a, uint32_t b) { return b == 0 ? a : (a == 0x80000000u && b == 0xffffffffu) ? 0 : (uint32_t)((int32_t)a % (int32_t)b); }
static inline uint32_t remu(uint32_t a, uint32_t b) { return b == 0 ? a : a % b; }
const char aqx_generator[] = "${GENERATOR}";
static int dispatch(aqx_t *s);
${leaders.map((p) => `static int ${fn(p)}(aqx_t *s);`).join('\n')}
${blocks.join('\n')}
static int dispatch(aqx_t *s) {
  if (__builtin_expect(s->pc == s->stop, 0)) return 0;
  switch (s->pc) {
${leaders.map((p) => `    case ${hex(p)}: __attribute__((musttail)) return ${fn(p)}(s);`).join('\n')}
    default: return 0;
  }
}
void aqx_run(aqx_t *s) { (void)dispatch(s); }
`;
}

function keyOf(read32: (a: number) => number, lo: number, hi: number): string {
  const h = createHash('sha256').update(`${GENERATOR}:${lo}:${hi}:`);
  const b = Buffer.alloc(4);
  for (let p = lo; p + 4 <= hi; p += 4) { b.writeUInt32LE(read32(p) >>> 0); h.update(b); }
  return h.digest('hex').slice(0, 24);
}
const cacheDir = () => process.env.AQ_TRANSLATE_DIR ?? CACHE;
const libPath = (key: string) => join(cacheDir(), `rv32x-${key}.dylib`);

function compileTranslation(read32: (a: number) => number, lo: number, hi: number, key: string, background: boolean): string | undefined {
  const lib = libPath(key);
  if (existsSync(lib)) return lib;
  mkdirSync(cacheDir(), { recursive: true });
  const src = join(cacheDir(), `rv32x-${key}.c`);
  // The source is written from the image every time a library is built: a source left in the cache is not trusted.
  writeFileSync(`${src}.${process.pid}`, translateCode(read32, lo, hi));
  renameSync(`${src}.${process.pid}`, src);
  const cc = process.env.AQ_HOST_CC ?? '/usr/bin/cc';
  const tmp = `${lib}.${process.pid}`;
  const args = ['-O1', '-shared', '-fPIC', '-o', tmp, src];
  if (background) {
    // compile, then move into place; nothing waits for it
    const child = spawn('/bin/sh', ['-c', `"$0" "$@" && mv -f "${tmp}" "${lib}"`, cc, ...args], { detached: true, stdio: 'ignore' });
    child.unref();
    return undefined;
  }
  const r = spawnSync(cc, args, { encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) return undefined;
  renameSync(tmp, lib);
  return lib;
}

const CHECKED_MARK = /^sha256:([0-9a-f]{64})$/m;

/** SHA-256 of a library's bytes as they are on disk now, or undefined when it cannot be read. */
function libraryDigest(lib: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(lib)).digest('hex');
  } catch {
    return undefined;
  }
}

/** The digest a `.checked` marker binds: undefined when there is no marker or it binds no digest. */
function checkedDigest(lib: string): string | undefined {
  try {
    return CHECKED_MARK.exec(readFileSync(`${lib}.checked`, 'utf8'))?.[1];
  } catch {
    return undefined;
  }
}

/** A library that is not the one its check was made on: moved aside, its marker removed. Never loaded. */
function quarantine(lib: string): string {
  const aside = `${lib}.altered`;
  try { rmSync(aside, { force: true }); renameSync(lib, aside); } catch { rmSync(lib, { force: true }); }
  rmSync(`${lib}.checked`, { force: true });
  return aside;
}

export interface TranslationChoice {
  /** The library to load, when there is one that may be loaded. */
  readonly lib?: string;
  readonly key: string;
  /** Run the program again under the interpreter and compare (the library has no check bound to its bytes yet). */
  readonly check: boolean;
  /** SHA-256 of the library's bytes as they were read for this run: what a passed check is bound to. */
  readonly digest?: string;
  /** Set when a cached library was not the checked one: it was not loaded. */
  readonly altered?: { readonly reason: string; readonly quarantined: string };
}

/** The translation to load for this image's code, if one is ready (or AQ_TRANSLATE=sync builds it now). */
export function translationFor(read32: (a: number) => number, code: { lo: number; hi: number }): TranslationChoice {
  const mode = process.env.AQ_TRANSLATE ?? 'auto';
  const key = keyOf(read32, code.lo, code.hi);
  const lib = libPath(key);
  if (mode === 'off' || existsSync(`${lib}.refused`)) return { key, check: false };
  let altered: TranslationChoice['altered'];
  if (existsSync(lib)) {
    const digest = libraryDigest(lib);
    const bound = checkedDigest(lib);
    if (digest !== undefined && bound === digest) {
      // the bytes are the ones the check was made on
      return { lib, key, digest, check: process.env.AQ_TRANSLATE_CHECK === 'always' };
    }
    if (digest !== undefined && bound === undefined) {
      // no check is bound to these bytes yet (first use, or a marker of the earlier format): check now
      return { lib, key, digest, check: true };
    }
    // a check exists and these are not the bytes it was made on (or the library cannot be read)
    altered = {
      reason: 'the cached translation is not the library its check was made on (SHA-256 differs): it was not loaded',
      quarantined: quarantine(lib),
    };
  }
  if (mode === 'sync') {
    const built = compileTranslation(read32, code.lo, code.hi, key, false);
    const digest = built ? libraryDigest(built) : undefined;
    return { ...(built && digest ? { lib: built, digest } : {}), key, check: !!(built && digest), ...(altered ? { altered } : {}) };
  }
  return { key, check: false, ...(altered ? { altered } : {}) };
}

/** The translation's first use runs the program twice in the host (translated, then interpreted) and compares
    the end state, output and instruction count: equal marks the library checked, bound to the SHA-256 of the
    bytes that were read for that run; different refuses it. A library that changed while it was being checked
    is not marked: it is moved aside like any other library that is not the checked one. */
export function noteTranslationCheck(key: string, checked: boolean | undefined, digest?: string): void {
  if (checked === undefined) return;
  const lib = libPath(key);
  try {
    if (!checked) {
      writeFileSync(`${lib}.refused`, `${new Date().toISOString()}\n`);
      return;
    }
    if (digest === undefined || libraryDigest(lib) !== digest) {
      quarantine(lib);
      return;
    }
    writeFileSync(`${lib}.checked`, `sha256:${digest}\n${GENERATOR}\n${new Date().toISOString()}\n`);
  } catch { /* only slower */ }
}

/** After a run: a long run of an image with no translation starts one in the background. */
export function noteRunLength(read32: (a: number) => number, code: { lo: number; hi: number }, key: string, instructions: number): void {
  const after = Number(process.env.AQ_TRANSLATE_AFTER ?? 2_000_000);
  if ((process.env.AQ_TRANSLATE ?? 'auto') !== 'auto' || instructions < after || existsSync(libPath(key))) return;
  try { compileTranslation(read32, code.lo, code.hi, key, true); } catch { /* only slower */ }
}
