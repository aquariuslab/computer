// Authored by: @greebledmind
/**
 * softspaceRunEgress: RV32 runs whose output leaves only as Highwayman frames, as an addition
 * beside src/softspaceRun.ts (which is unchanged apart from the lines that select this path).
 *
 * aquarius-ramblings playbook §4: nothing crosses during a run; at its end the run writes its
 * payload and one 88-byte HWM1 frame (src/highwayman.ts), and the receiving side reads the
 * payload only when the frame verifies.
 *   - Programs are compiled with runtime/softspace/softspace_egress.h in front (clang -include):
 *     softspace_out keeps bytes in a payload region; softspace_exit ends through the egress.
 *   - The C library is linked with runtime/softspace/libc/softspace_egress.c, whose strong
 *     putchar and exit take the place of the library's weak ones, and whose __softspace_commit
 *     seals the payload when the entry function returns.
 *   - The loader gives each run a fresh key, the epoch, the chain value, the halt address and the
 *     payload region (16 KiB at the top of an 84 KiB window, outside the image, within the
 *     32-bit design) by writing the egress's words into the image.
 *   - Nested runs use runtime/softspace/nest/rv32_nest_egress.c; the nest's frame binds the
 *     program's payload and frame, and both are opened.
 * Also here, each a fixed function of its inputs, so no result changes:
 *   - the RV32 word law with decode reuse, circuits built once and paired register reads
 *     (src/rv32WordLawFast.ts);
 *   - compiled objects kept between processes (keyed by compiler, flags, source; used only when
 *     every file in the dependency list has the same bytes); link results kept per process.
 * AQ_EGRESS=0 selects the original path of softspaceRun.ts; AQ_COMPILE_CACHE=0 turns the
 * compile cache off.
 */
import { noteRunLength, noteTranslationCheck, translationFor } from './softspaceRunTranslate.ts';
import { planRegions } from './certifiedRegionRun.ts';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { HIGHWAYMAN_C, HWM1_MIN_BYTES, newEgressKey, openEgress, readHwm1Min88, type Egress, type EgressContext } from './highwayman.ts';
import { ParticleLawMemory, MapMemory, RV32_RAM_BASE, Rv32CodeTable, Rv32Fault, type LawMemory } from './rv32WordLaw.ts';
import { Rv32WordLawFast } from './rv32WordLawFast.ts';
import { nativeLawAvailable, runNative, runNativeBatch, type NativeResult } from './softspaceRunNative.ts';
import type { LinkObject } from './rv32Link.ts';
import { linkInVaults } from './softspaceLink.ts';
import {
  PROGRAM_STAGE_LIMITS, SourceError, compileRv32Sources, createParticleLawMemory, findToolchain, libcIncludeDir, nestSourceFile, runtimeIncludeDir,
  type ProgramSourceFile, type Rv32BatchResult, type Rv32RunOptions, type Rv32RunResult, type RunLinkSummary, type Toolchain,
} from './softspaceRun.ts';

declare module './softspaceRun.ts' {
  interface Rv32RunResult {
    /** what left the run (the Highwayman egress path) */
    readonly egress?: RunEgress;
  }
  interface Rv32RunOptions {
    /** negative_control: change the bytes the run wrote out before the receiving side opens them (the run itself is unchanged) */
    readonly alterEgress?: (raw: Uint8Array) => Uint8Array;
    /** native: the C11 softspace substrate (runtime/softspace/native/rv32_softspace.c, the default); word: the JavaScript law */
    readonly law?: 'native' | 'word';
    /** what the run's caller observes: history (every state, the default) or final (the result and the effects; certified loop regions may replace iterations) */
    readonly contract?: 'final' | 'history';
  }
  interface Rv32Ledger {
    readonly reversal?: string;
    readonly translated?: { readonly library: string; readonly instructions: number; readonly interpreted: number; readonly entries: number; readonly checkedAgainstInterpreter?: boolean };
    /** a cached translation was not the library its check was made on: it was moved aside and not loaded (src/softspaceRunTranslate.ts) */
    readonly translationAltered?: { readonly reason: string; readonly quarantined: string };
    readonly regions?: { readonly contract: 'final' | 'history'; readonly installed: readonly { head: string; vars: string[]; U: number[][]; verdict: string; jumps: number; iterationsReplaced: number; products: number }[]; readonly refused: readonly { head: string; reason: string }[] };
    /** a run in the C11 substrate: the vault, the host's own frame, and the process */
    readonly native?: { readonly endStateHash?: string; readonly vaultCarriers: number; readonly committed: boolean; readonly sealMs: number; readonly processMs: number; readonly frameVerified: boolean; readonly payloadBytes: number };
    /** code words decoded by their lift circuit, and fetches that reused a word's certified decode */
    readonly decodes?: { readonly run: number; readonly reused: number };
    /** the allocator (softspace_alloc.c, eq. 17) at the boundary: active cells beside reserved capacity */
    readonly pool?: PoolLedger;
  }
  interface RunLinkSummary {
    /** true when this process had linked the same objects already and used that link again */
    readonly reused?: boolean;
  }
}

/** The Highwayman egress path is the default; AQ_EGRESS=0 selects softspaceRun.ts's original path. */
export const egressOn = (): boolean => process.env.AQ_EGRESS !== '0';

const RV32_FLAGS = [
  '--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-ffreestanding', '-fno-builtin', '-nostdlib',
  '-fno-common', '-mno-relax',
];
const LIBC_SOURCES = ['softspace_libc.c', 'softspace_float.c', 'softspace_math.c', 'softspace_egress.c', 'softspace_alloc.c'];
const egressHeader = () => join(runtimeIncludeDir(), 'softspace_egress.h');

// ── compile cache ──────────────────────────────────────────────────────────────

const COMPILE_CACHE = join(tmpdir(), 'aq-rv32-compile-cache');
/* The toolchain probe (clang -print-targets and two lookups, about 40 ms) is remembered within the process and
   across commands: keyed by the variables that choose it, and kept only while the chosen clang is unchanged. */
let toolchainMemo: ReturnType<typeof findToolchain> | undefined;
function cachedToolchain(): ReturnType<typeof findToolchain> {
  const env = process.env;
  // A server can disable source compilation between requests, even for cached stages.
  if (env.AQ_CLANG === 'none') return findToolchain(env);
  if (toolchainMemo) return toolchainMemo;
  const key = createHash('sha256').update(JSON.stringify([env.AQ_CLANG, env.NATIVE_IR_CLANG, env.AQ_RUSTC, env.PATH])).digest('hex').slice(0, 16);
  const file = join(COMPILE_CACHE, `toolchain-${key}.json`);
  const stamp = (p: string | undefined) => { try { return p ? statSync(p).mtimeMs : -1; } catch { return -2; } };
  try {
    const m = JSON.parse(readFileSync(file, 'utf8')) as { clang?: string; rustc?: string; clangStamp: number };
    if (m.clang && stamp(m.clang) === m.clangStamp) return (toolchainMemo = { clang: m.clang, rustc: m.rustc });
  } catch { /* not remembered yet */ }
  const tc = findToolchain();
  try {
    mkdirSync(COMPILE_CACHE, { recursive: true });
    if (tc.clang) { writeFileSync(`${file}.${process.pid}`, JSON.stringify({ clang: tc.clang, rustc: tc.rustc, clangStamp: stamp(tc.clang) })); renameSync(`${file}.${process.pid}`, file); }
  } catch { /* only slower */ }
  return (toolchainMemo = tc);
}
const sha = (...parts: (string | Uint8Array)[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(typeof p === 'string' ? `${p.length}:${p}` : p);
  return h.digest('hex');
};
function compilerId(clang: string): string {
  const real = realpathSync(clang);
  const st = statSync(real);
  return `${real}:${st.size}:${st.mtimeMs}`;
}
function parseDepFile(text: string): string[] {
  const body = text.replace(/\\\r?\n/g, ' ').replace(/^x:/, '');
  const out: string[] = [];
  let cur = '';
  for (let k = 0; k < body.length; k++) {
    const ch = body[k];
    if (ch === '\\' && k + 1 < body.length && /[ #\\]/.test(body[k + 1])) cur += body[++k];
    else if (ch === '$' && body[k + 1] === '$') cur += body[++k];
    else if (/\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
/** Compile through the cache: `compile(depFile)` writes a make-style dependency file and returns the object's bytes. */
function cachedObject(keyParts: (string | Uint8Array)[], compile: (depFile: string) => Uint8Array): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), 'aq-dep-'));
  try {
    if (process.env.AQ_COMPILE_CACHE === '0') return compile(join(dir, 'deps.d'));
    const entry = join(COMPILE_CACHE, sha(...keyParts));
    try {
      const meta = JSON.parse(readFileSync(`${entry}.json`, 'utf8')) as { deps: [string, string][] };
      if (meta.deps.every(([f, h]) => existsSync(f) && sha(readFileSync(f)) === h)) return new Uint8Array(readFileSync(`${entry}.o`));
    } catch {
      // no entry, or an unreadable one: compile
    }
    const bytes = compile(join(dir, 'deps.d'));
    const deps = existsSync(join(dir, 'deps.d')) ? parseDepFile(readFileSync(join(dir, 'deps.d'), 'utf8')) : [];
    mkdirSync(COMPILE_CACHE, { recursive: true });
    const tmp = `${entry}.${process.pid}`;
    writeFileSync(`${tmp}.o`, bytes);
    writeFileSync(`${tmp}.json`, JSON.stringify({ deps: deps.map((f) => [resolve(f), sha(readFileSync(f))]) }));
    renameSync(`${tmp}.o`, `${entry}.o`);
    renameSync(`${tmp}.json`, `${entry}.json`);
    return bytes;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const libcCache = new Map<string, { name: string; bytes: Uint8Array; library: true }[]>();
/** The C library with the egress object (its strong putchar and exit take the place of the library's weak ones). */
export function libcObjectsSealed(clang: string): { name: string; bytes: Uint8Array; library: true }[] {
  const hit = libcCache.get(clang);
  if (hit) return hit;
  // the Highwayman code (src/highwayman.ts) for softspace_egress.c, at a path that names its text
  const hwmDir = join(COMPILE_CACHE, `hwm-${sha(HIGHWAYMAN_C).slice(0, 16)}`);
  if (!existsSync(join(hwmDir, 'softspace_highwayman.h'))) {
    mkdirSync(hwmDir, { recursive: true });
    const tmp = join(hwmDir, `h.${process.pid}`);
    writeFileSync(tmp, `#include "softspace.h"\n${HIGHWAYMAN_C}`);
    renameSync(tmp, join(hwmDir, 'softspace_highwayman.h'));
  }
  const id = compilerId(clang);
  const objs = LIBC_SOURCES.map((src) => {
    const file = join(libcIncludeDir(), src);
    const args = [...RV32_FLAGS, '-O2', '-ffunction-sections', '-fdata-sections', '-isystem', libcIncludeDir(), '-I', hwmDir, '-I', runtimeIncludeDir(), '-c', file];
    const bytes = cachedObject([id, ...args, readFileSync(file)], (depFile) => {
      const out = `${depFile}.o`;
      const r = spawnSync(clang, [...args, '-MD', '-MT', 'x', '-MF', depFile, '-o', out], { encoding: 'utf8', timeout: 120_000 });
      if (r.status !== 0) throw new SourceError(`the softspace C library (${src}) did not compile\n${(r.stderr || r.error?.message || '').trim()}`);
      return new Uint8Array(readFileSync(out));
    });
    return { name: src.replace(/\.c$/, '.o'), bytes, library: true as const };
  });
  libcCache.set(clang, objs);
  return objs;
}

/** compileToRv32Objects with softspace_egress.h in front of each C or C++ file, through the compile cache. */
export function compileToRv32ObjectsSealed(files: readonly string[], opts: { opt?: string; toolchain?: Toolchain; libc?: boolean } = {}): LinkObject[] {
  const objs: LinkObject[] = files.map((file) => {
    const ext = extname(file).toLowerCase();
    if (ext === '.o') return { name: file, bytes: new Uint8Array(readFileSync(file)) };
    if (ext === '.rs') throw new SourceError(`${file}: this rustc has no riscv32 core library; use the native format (without --isa rv32)`);
    if (!['.c', '.cpp', '.cc', '.cxx'].includes(ext)) throw new SourceError(`${file}: expected .c, .cpp or .o for --isa rv32`);
    const tc = opts.toolchain ?? cachedToolchain();
    if (!tc.clang) throw new SourceError('no clang that targets riscv32 was found (Apple clang does not). Install LLVM or set AQ_CLANG.');
    const clang = tc.clang;
    const cxx = ext !== '.c';
    const args = [
      ...RV32_FLAGS, `-${opts.opt ?? 'O1'}`, ...(cxx ? ['-x', 'c++', '-std=c++17', '-fno-exceptions', '-fno-rtti'] : []),
      '-include', egressHeader(), '-I', runtimeIncludeDir(), '-isystem', libcIncludeDir(), '-c', resolve(file),
    ];
    const bytes = cachedObject([compilerId(clang), ...args, readFileSync(file)], (depFile) => {
      const out = `${depFile}.o`;
      const r = spawnSync(clang, [...args, '-MD', '-MT', 'x', '-MF', depFile, '-o', out], { encoding: 'utf8' });
      if (r.status !== 0) throw new SourceError(`${file}: the compiler failed\n${(r.stderr || r.error?.message || '').trim()}`);
      return new Uint8Array(readFileSync(out));
    });
    return { name: file, bytes };
  });
  const clang = (opts.toolchain ?? cachedToolchain()).clang;
  if (opts.libc !== false && clang) objs.push(...libcObjectsSealed(clang));
  return objs;
}

/** The first line of a program stage's files under the egress path. */
export const SEALED_STAGE_PRELUDE = '#include "softspace_egress.h" /* aq: Highwayman egress */\n';
export const isSealedStage = (files: readonly ProgramSourceFile[]): boolean => files.some((f) => f.source.startsWith(SEALED_STAGE_PRELUDE));

const stageCache = new Map<string, LinkObject[]>();
let runtimeTreeHash: string | undefined;
function runtimeTree(): string {
  if (runtimeTreeHash) return runtimeTreeHash;
  const parts: (string | Uint8Array)[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else parts.push(f, readFileSync(f));
    }
  };
  walk(runtimeIncludeDir());
  return (runtimeTreeHash = sha(...parts));
}
/**
 * compileRv32Sources under the egress path: softspace_egress.h in front of each .c or .cpp unit
 * (with #line, so messages keep their line numbers), all of compileRv32Sources's checks, and a
 * cache. A program stage reads only its own files, the runtime headers and the compiler's
 * freestanding headers, so the key is the files' names and text, the optimization level, the
 * compiler and the bytes of every file under the runtime include folder. On a hit no compiler
 * process starts.
 */
export function compileRv32SourcesSealed(files: readonly ProgramSourceFile[], opts: { opt?: string; toolchain?: Toolchain } = {}): LinkObject[] {
  const sealed = files.map((f) => (/\.(h|hpp)$/.test(f.name) ? f : { name: f.name, source: `${SEALED_STAGE_PRELUDE}#line 1 "${f.name}"\n${f.source}` }));
  const clang = (opts.toolchain ?? cachedToolchain()).clang;
  if (!clang || process.env.AQ_COMPILE_CACHE === '0') return compileRv32Sources(sealed, opts);
  const key = sha('stage', compilerId(clang), opts.opt ?? 'O1', runtimeTree(), ...files.flatMap((f) => [f.name, f.source]));
  const hit = stageCache.get(key);
  if (hit) return [...hit, ...libcObjectsSealed(clang)];
  const entry = join(COMPILE_CACHE, `stage-${key}.json`);
  try {
    const kept = JSON.parse(readFileSync(entry, 'utf8')) as { name: string; bytes: string }[];
    const objs = kept.map((k) => ({ name: k.name, bytes: new Uint8Array(Buffer.from(k.bytes, 'base64')) }));
    stageCache.set(key, objs);
    return [...objs, ...libcObjectsSealed(clang)];
  } catch {
    // no entry: compile with every check
  }
  const all = compileRv32Sources(sealed, opts);
  const own = all.filter((o) => !o.library);
  mkdirSync(COMPILE_CACHE, { recursive: true });
  const tmp = `${entry}.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(own.map((o) => ({ name: o.name, bytes: Buffer.from(o.bytes).toString('base64') }))));
  renameSync(tmp, entry);
  stageCache.set(key, own);
  return all;
}
/** The name the intention kernels use. */
export const compileRv32SourcesCached = compileRv32SourcesSealed;

// ── the egress ─────────────────────────────────────────────────────────────────

/** What left the run: a Highwayman frame and the payload it binds. */
export interface RunEgress {
  /** true when the program carried the egress (it writes out or exits through the library) */
  readonly sealed: boolean;
  readonly verified: boolean;
  readonly reason: string;
  readonly frameBytes: number;
  readonly payloadBytes: number;
  /** bytes written out that are neither the frame nor its payload; 0 when verified */
  readonly intermediateEgressBytes: number;
  /** bytes the program wrote past the payload region (the frame's p): outside the 32-bit design window */
  readonly beyondPayloadBytes?: number;
  /** the frame's q: the entry's return value, or 2^32 + the syscon value */
  readonly q?: bigint;
  /** a nested run: the nest's own frame, opened first */
  readonly outer?: RunEgress;
  /** frames in the run's chain: one per full payload region, and the last (frameBytes counts them all) */
  readonly frames?: number;
}

/** q of a frame that more frames of the same run follow (softspace_egress.c) */
const MORE = 1n << 33n;

/**
 * Open a run's output as a chain of frames: each holds the next part of the payload, the first
 * has epoch 1 and chain_prev 0, each next one the next epoch and the mac_lo of the frame before.
 * Every frame but the last says that more follow (q = 2^33); the last carries the run's result.
 */
function openChain(raw: Uint8Array, ctx: EgressContext): Egress & { frames: number } {
  // find the frames from the end: each frame's metric is the length of the payload before it
  const parts: [number, number][] = [];
  let pos = raw.length;
  while (pos >= HWM1_MIN_BYTES) {
    const f = readHwm1Min88(raw.subarray(pos - HWM1_MIN_BYTES, pos));
    if (!f || f.metric > BigInt(pos - HWM1_MIN_BYTES)) break;
    const start = pos - HWM1_MIN_BYTES - Number(f.metric);
    parts.unshift([start, pos]);
    pos = start;
  }
  // one frame (or none found): the single-frame judgement, with its own reasons
  if (parts.length <= 1) return { ...openEgress(raw, ctx), frames: parts.length };
  const fail = (reason: string, frames: number): Egress & { frames: number } =>
    ({ verified: false, reason, frame: null, payload: new Uint8Array(0), frameBytes: frames * HWM1_MIN_BYTES, payloadBytes: 0, intermediateEgressBytes: pos, frames });
  if (pos !== 0) return fail(`${pos} intermediate egress byte${pos === 1 ? '' : 's'} before the first frame of the chain`, parts.length);
  const payloads: Uint8Array[] = [];
  let epoch = ctx.epoch, chainPrev = ctx.chainPrev, last: Egress | null = null;
  for (let k = 0; k < parts.length; k++) {
    const o = openEgress(raw.subarray(parts[k][0], parts[k][1]), { key: ctx.key, epoch, chainPrev });
    if (!o.verified || !o.frame) return fail(`frame ${k + 1} of ${parts.length}: ${o.reason}`, parts.length);
    const more = o.frame.q === MORE;
    if (more !== (k < parts.length - 1)) return fail(more ? 'the chain ends at a frame that says more follow' : `frame ${k + 1} of ${parts.length} ends the run before the chain ends`, parts.length);
    payloads.push(o.payload);
    epoch = (epoch + 1) >>> 0;
    chainPrev = o.frame.macLo;
    last = o;
  }
  const payload = new Uint8Array(payloads.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of payloads) { payload.set(p, at); at += p.length; }
  return {
    verified: true, reason: `the chain of ${parts.length} frames and their payloads verify`, frame: last!.frame, payload,
    frameBytes: parts.length * HWM1_MIN_BYTES, payloadBytes: payload.length, intermediateEgressBytes: 0, frames: parts.length,
  };
}

interface EgressSeal {
  readonly ctx: EgressContext;
  readonly commit: number;
}

const SEALED_STACK = 0x80010000;
/** the egress payload: a region at the top of the window, outside the image, given by the loader */
const EGRESS_PAYLOAD_BYTES = 0x4000;
/** the window a program addresses: image, stack, the stack's top page, the payload (84 KiB, within the 32-bit design) */
const SEALED_WINDOW = SEALED_STACK + 0x1000 + EGRESS_PAYLOAD_BYTES - RV32_RAM_BASE;
/** reserved capacity for the allocator (softspace_alloc.c), above the first window: pages are made when first written */
export const HEAP_RESERVE_BYTES = 0x40000;
/** the memory a direct run or a program stage addresses: the first window and the reserve */
const RESERVED_WINDOW = SEALED_WINDOW + HEAP_RESERVE_BYTES;
/**
 * the allocator reserve a nested program is given: smaller than a direct run's (it is part of the
 * nest's own memory, NEST_BYTES in rv32_nest_egress.c), but a reserve, so the allocator takes the
 * same path and the nest runs as many instructions as the direct run
 */
const NEST_HEAP_BYTES = 0x8000;
/** the window rv32_nest_egress.c runs in: its code, the program's memory (NEST_BYTES) and its stack */
const NEST_WINDOW = 0x30000;
const NEST_FAULTS: Record<number, string> = {
  1: 'illegal instruction', 2: 'no memory to fetch from', 3: 'load outside memory', 4: 'store outside memory',
  5: 'access overlaps a device register', 6: 'store overwrites the instruction being executed', 7: 'jump to unaligned address',
  8: 'step limit reached', 9: 'load from syscon is not supported', 10: 'store to the UART line status register is not supported', 11: 'malformed nest header',
};

/** Give a linked image its run's key, epoch, chain value, halt address and payload region; null when it has no egress. */
function sealImage(symbols: ReadonlyMap<string, number>, image: Uint8Array, halt: number, payloadAt: number): EgressSeal | null {
  const commit = symbols.get('__softspace_commit');
  if (commit === undefined) return null;
  const ctx: EgressContext = { key: newEgressKey(), epoch: 1, chainPrev: 0n };
  const put = (sym: string, bytes: Uint8Array) => {
    const a = symbols.get(sym);
    if (a === undefined || a - RV32_RAM_BASE + bytes.length > image.length) throw new Error(`the egress symbol ${sym} is not in the image`);
    image.set(bytes, a - RV32_RAM_BASE);
  };
  const word = (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
  put('__softspace_key', ctx.key);
  put('__softspace_epoch', word(ctx.epoch));
  put('__softspace_chain', word(0, 0));
  put('__softspace_halt', word(halt));
  put('__softspace_payload', word(payloadAt));
  put('__softspace_room', word(EGRESS_PAYLOAD_BYTES));
  return { ctx, commit };
}

/** Give the allocator its reserve (softspace_alloc.c reads these words); nothing when it is not linked. */
function giveReserve(symbols: ReadonlyMap<string, number>, image: Uint8Array, base: number, room: number): void {
  const b = symbols.get('__softspace_heap_base'), r = symbols.get('__softspace_heap_room');
  if (b === undefined || r === undefined) return;
  const v = new DataView(image.buffer, image.byteOffset, image.byteLength);
  v.setUint32(b - RV32_RAM_BASE, base >>> 0, true);
  v.setUint32(r - RV32_RAM_BASE, room >>> 0, true);
}

/** The allocator's counters at the boundary, before the rewind (null when the program has no allocator). */
export interface PoolLedger {
  readonly activeCells: number;
  readonly peakActiveCells: number;
  readonly allocations: number;
  readonly releases: number;
  /** the highest byte of reserved capacity a block reached, and the reserve */
  readonly activatedBytes: number;
  readonly reservedBytes: number;
  /** free intervals at the end (canon invariant 5: 1 when every block is released) */
  readonly fragments: number;
}
function poolOf(symbols: ReadonlyMap<string, number>, mem: LawMemory): PoolLedger | null {
  const at = (s: string) => symbols.get(s);
  const names = ['__softspace_pool_active', '__softspace_pool_peak', '__softspace_pool_allocs', '__softspace_pool_releases', '__softspace_pool_activated', '__softspace_heap_room', '__softspace_pool_fragments'];
  if (names.some((n) => at(n) === undefined)) return null;
  const [active, peak, allocs, releases, activated, room, fragments] = names.map((n) => mem.load(at(n)!, 4) >>> 0);
  if (!allocs && !releases) return null;
  return { activeCells: active, peakActiveCells: peak, allocations: allocs, releases, activatedBytes: activated, reservedBytes: room, fragments };
}

/** The receiving side: open what the run wrote out. */
function judgeEgress(raw: Uint8Array, seal: EgressSeal | null, trapped: boolean): { egress: RunEgress; output: Uint8Array } {
  if (!seal) {
    // bytes that no frame binds do not leave: they are counted and refused, not passed on
    return {
      egress: {
        sealed: false, verified: false, frameBytes: 0, payloadBytes: 0, intermediateEgressBytes: raw.length,
        reason: raw.length ? `${raw.length} bytes were stored to the UART directly; no Highwayman frame binds them (the program was not built with the egress), so they are not written out` : 'nothing was written out',
      },
      output: new Uint8Array(0),
    };
  }
  const o = openChain(raw, seal.ctx);
  const reason = trapped && !raw.length ? 'the run trapped: nothing was released' : o.reason;
  return {
    egress: {
      sealed: true, verified: o.verified, reason, frameBytes: o.frameBytes, payloadBytes: o.payloadBytes, intermediateEgressBytes: o.intermediateEgressBytes, frames: o.frames,
      ...(o.frame ? { beyondPayloadBytes: Number(o.frame.p), q: BigInt.asUintN(64, o.frame.q) } : {}),
    },
    output: o.payload,
  };
}

/**
 * The run's result as its frame states it. The last frame's q is the entry's return value, or
 * 2^32 + the syscon value (softspace_egress.c); the result that leaves is that one, not a register.
 * A register that differs from the frame refuses the run.
 */
function bindToFrame<E extends Rv32RunResult['end']>(end: E, egress: RunEgress): { end: E; egress: RunEgress } {
  if (!egress.sealed || !egress.verified || end.kind === 'trap') return { end, egress };
  const q = egress.q;
  const refuse = (what: string) => ({ end, egress: { ...egress, verified: false, reason: `the ${what} differs from the one the frame states (q = ${q})` } });
  if (q === undefined) return refuse('result');
  if (end.kind === 'return') {
    if (q >= 1n << 32n) return refuse('return value');
    const v = Number(q) >>> 0;
    if (v !== end.value >>> 0) return refuse('return value');
    return { end: { ...end, value: v, signed: v | 0 }, egress };
  }
  if (end.kind === 'syscon') {
    if (q !== (1n << 32n) + BigInt(end.value)) return refuse('exit status');
    return { end: { ...end, value: q - (1n << 32n) }, egress };
  }
  return { end, egress };
}

/** The CLI's refusal of a run whose output or result no verified frame binds, or null. */
export function egressRefusal(r: Rv32RunResult): string | null {
  const e = r.egress;
  if (!e || r.end.kind === 'trap') return null;
  if (e.sealed && !e.verified) return `egress refused: ${e.reason}\n`;
  if (!e.sealed) return `egress refused: the program carries no Highwayman egress, so no frame states its result; ${e.reason}\n`;
  return null;
}

/** The ledger lines the egress path adds to formatRv32Ledger's. */
export function formatSealedLines(r: Rv32RunResult): string {
  const lines: string[] = [];
  const d = r.ledger.decodes;
  const p = r.ledger.pool;
  if (p) lines.push(`  pool               ${p.peakActiveCells} blocks active at the peak; ${p.allocations} allocations, ${p.releases} releases; ${p.activatedBytes} of ${p.reservedBytes} reserved bytes reached; ${p.fragments} free interval${p.fragments === 1 ? '' : 's'}, ${p.activeCells} leaked`);
  const tr = r.ledger.translated;
  if (tr) lines.push(`  translated         ${tr.instructions} instructions in the code translated to native (${tr.entries} entries), ${tr.interpreted} interpreted${tr.checkedAgainstInterpreter === true ? '; checked: the interpreter reached the same end state' : ''}`);
  if (r.ledger.translationAltered) lines.push(`  translation        ${r.ledger.translationAltered.reason}`);
  if (r.ledger.reversal) lines.push(`  reversal           ${r.ledger.reversal}`);
  const g = r.ledger.regions;
  if (g) {
    for (const i of g.installed) lines.push(`  region             ${i.head} (${i.vars.join(', ')}; U = ${JSON.stringify(i.U)}), contract ${g.contract}: ${i.jumps ? `${i.iterationsReplaced} iterations replaced by ${i.products} products in ${i.jumps} jump${i.jumps === 1 ? '' : 's'}` : 'certified, not reached with a count of 2 or more'}; ${i.verdict}`);
    if (g.refused.length) lines.push(`  region             ${g.refused.length} other loop${g.refused.length === 1 ? '' : 's'} keep${g.refused.length === 1 ? 's' : ''} the baseline (the reasons are in --json: ledger.regions.refused)`);
  }
  if (d) lines.push(`  decode             ${d.run} code words decoded by their lift circuit; ${d.reused} fetches reused a certified decode`);
  const e = r.egress;
  if (e) lines.push(`  egress             ${e.sealed ? `Highwayman HWM1: ${e.verified ? `verified, ${e.payloadBytes} payload bytes and ${(e.frames ?? 1) > 1 ? `a chain of ${e.frames} frames (${e.frameBytes} bytes)` : `one ${e.frameBytes}-byte frame`}` : `not verified: ${e.reason}`}` : e.reason}`);
  return lines.length ? `${lines.join('\n')}\n` : '';
}

// ── link and start ─────────────────────────────────────────────────────────────

const linkCache = new Map<string, ReturnType<typeof linkObjects>>();
function linkObjects(objects: readonly LinkObject[], sealAlways: boolean) {
  const t0 = performance.now();
  // sealAlways: the commit is a root, so a program with the egress library seals its end also when it never writes out
  const link = linkInVaults(objects, { base: RV32_RAM_BASE, ...(sealAlways ? { roots: ['__softspace_commit'] } : {}) });
  const loaded = link.load();
  const L = link.ledger;
  const summary: RunLinkSummary = {
    linker: 'native softspace linker (src/softspaceLink.ts): section vaults, one N2 patch, N5 commit, boundary ring',
    sections: L.sections, relocatedFields: L.relocatedFields, patchedCarriers: L.patchedCarriers,
    logicalBytes: L.logicalBytes, carrierBytes: L.carrierBytes, ms: Number((performance.now() - t0).toFixed(3)),
  };
  const code = link.sections.filter((s) => s.code);
  const codeRange = { lo: RV32_RAM_BASE, hi: code.reduce((m, s) => Math.max(m, s.addr + s.size), RV32_RAM_BASE) };
  return { image: loaded.bytes, symbols: link.symbols, link: summary, codeRange };
}
/** The link is a fixed function of its inputs: repeat runs of the same objects in one process use it again (callers copy the image). */
function linkForRun(objects: readonly LinkObject[], sealAlways = true): ReturnType<typeof linkObjects> {
  const key = sha(sealAlways ? 'sealed-end' : 'reached', ...objects.flatMap((o) => [o.name, o.library ? 'L' : 'O', o.bytes]));
  const hit = linkCache.get(key);
  if (hit) return { ...hit, link: { ...hit.link, ms: 0, reused: true } };
  const disk = readLinkFromDisk(key);
  if (disk) {
    if (linkCache.size >= 32) linkCache.clear();
    linkCache.set(key, disk);
    return { ...disk, link: { ...disk.link, ms: 0, reused: true } };
  }
  const r = linkObjects(objects, sealAlways);
  if (linkCache.size >= 32) linkCache.clear();
  linkCache.set(key, r);
  writeLinkToDisk(key, r);
  return r;
}
/* The link across commands: the same objects give the same image, symbols and ledger, so the result is
   kept in the compile cache keyed by the objects and by the linker's own code (a changed linker misses). */
let linkerId: string | undefined;
function linkerIdentity(): string {
  if (linkerId) return linkerId;
  const h = createHash('sha256');
  for (const f of ['./softspaceLink.js', './softspaceUniversal.js', './rv32Link.js', './softspaceRunEgress.js']) {
    try { const p = new URL(f, import.meta.url); const st = statSync(p); h.update(`${f}:${st.size}:${st.mtimeMs}`); } catch { h.update(`${f}:none`); }
  }
  return (linkerId = h.digest('hex').slice(0, 16));
}
function linkPath(key: string): string { return join(COMPILE_CACHE, `link-${linkerIdentity()}-${key.slice(0, 32)}`); }
function readLinkFromDisk(key: string): ReturnType<typeof linkObjects> | undefined {
  try {
    const base = linkPath(key);
    const meta = JSON.parse(readFileSync(`${base}.json`, 'utf8')) as { symbols: [string, number][]; link: RunLinkSummary; codeRange: { lo: number; hi: number } };
    const image = new Uint8Array(readFileSync(`${base}.bin`));
    return { image, symbols: new Map(meta.symbols), link: meta.link, codeRange: meta.codeRange };
  } catch { return undefined; }
}
function writeLinkToDisk(key: string, r: ReturnType<typeof linkObjects>): void {
  try {
    mkdirSync(COMPILE_CACHE, { recursive: true });
    const base = linkPath(key);
    const tmp = `.${process.pid}`;
    writeFileSync(`${base}.bin${tmp}`, r.image);
    writeFileSync(`${base}.json${tmp}`, JSON.stringify({ symbols: [...r.symbols], link: r.link, codeRange: r.codeRange }));
    renameSync(`${base}.bin${tmp}`, `${base}.bin`);
    renameSync(`${base}.json${tmp}`, `${base}.json`);
  } catch { /* a cache that cannot be written is only slower */ }
}

interface Start {
  readonly segments: { addr: number; bytes: Uint8Array }[];
  readonly pc: number;
  readonly halt: number;
  readonly x: Uint32Array;
  readonly seal: EgressSeal | null;
}

function parseIntArg(a: string): bigint {
  const t = a.trim();
  if (!/^-?(0x[0-9a-f]+|\d+)$/i.test(t)) throw new RangeError(`not an integer argument: "${a}"`);
  return t.startsWith('-') ? -BigInt(t.slice(1)) : BigInt(t);
}

function startOf(linked: ReturnType<typeof linkForRun>, entry: string, args: readonly string[], window: number, heapRoom = 0): Start {
  const at = linked.symbols.get(entry);
  if (at === undefined) throw new RangeError(`no symbol ${entry} in the program (it has: ${[...linked.symbols.keys()].filter((k) => !k.startsWith('.')).sort().join(', ')})`);
  const payloadAt = (RV32_RAM_BASE + window - EGRESS_PAYLOAD_BYTES) >>> 0;
  const stack = (payloadAt - 0x1000) >>> 0;
  const halt = ((RV32_RAM_BASE + linked.image.length + 15) & ~15) >>> 0;
  if (halt + 4 > stack - 0x1000) throw new RangeError('the program image reaches the stack');
  const image = linked.image.slice();
  const seal = sealImage(linked.symbols, image, halt, payloadAt);
  if (heapRoom) giveReserve(linked.symbols, image, RV32_RAM_BASE + window, heapRoom);
  const segments = [{ addr: RV32_RAM_BASE, bytes: image }, { addr: halt, bytes: new Uint8Array([0x6f, 0, 0, 0]) }]; // j . : where the entry function returns to
  const x = new Uint32Array(32);
  // the entry returns into the egress commit, which seals and goes on to halt; without the egress, to halt
  x[1] = seal ? seal.commit : halt;
  x[2] = stack;
  if (entry === 'main') {
    const strs = [entry, ...args];
    let p = stack + 4 * (strs.length + 1);
    const ptrs: number[] = [];
    for (const s of strs) {
      const b = new TextEncoder().encode(`${s}\0`);
      segments.push({ addr: p, bytes: b });
      ptrs.push(p);
      p += b.length;
    }
    segments.push({ addr: stack, bytes: new Uint8Array(new Uint32Array([...ptrs, 0]).buffer) });
    x[10] = strs.length;
    x[11] = stack;
  } else {
    if (args.length > 8) throw new RangeError('at most 8 integer arguments');
    args.forEach((a, i) => (x[10 + i] = Number(BigInt.asUintN(32, parseIntArg(a)))));
  }
  return { segments, pc: at, halt, x, seal };
}

/** The nest header: "NEST", step limit, halt, segments, pc, x1..x31 (little-endian words). */
function nestHeader(s: Start, limit: number): Uint8Array {
  const parts: number[] = [...new TextEncoder().encode('NEST')];
  const w = (v: number) => parts.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  w(limit);
  w(s.halt);
  w(s.seal ? s.seal.commit : 0xffffffff);
  for (const g of s.segments) {
    let i = 0;
    while (i < g.bytes.length) {
      while (i < g.bytes.length && !g.bytes[i]) i++;
      if (i >= g.bytes.length) break;
      let j = i, zeros = 0;
      while (j < g.bytes.length && zeros < 16) { zeros = g.bytes[j] ? 0 : zeros + 1; j++; }
      const end = j - zeros;
      w(g.addr + i);
      w(end - i);
      for (let k = i; k < end; k++) parts.push(g.bytes[k]);
      i = j;
    }
  }
  w(0);
  w(0);
  w(s.pc);
  for (let r = 1; r < 32; r++) w(s.x[r]);
  return Uint8Array.from(parts);
}

let nestObjs: LinkObject[] | undefined;
function nestObjects(): LinkObject[] {
  if (!cachedToolchain().clang) throw new SourceError('a nested run needs a clang that targets riscv32 (it compiles rv32_nest_egress.c)');
  return (nestObjs ??= compileToRv32ObjectsSealed([join(dirname(nestSourceFile()), 'rv32_nest_egress.c')], { opt: 'O2' }));
}

/** The program's own figures at its commit (the seal's start). */
function markOf(law: Rv32WordLawFast) {
  const st = law.stats;
  return {
    instructions: st.instructions, lifts: st.lifts, nominalLifts: st.nominalLifts, exchanges: st.exchanges, transfers: st.transfers,
    peakHistoryEntries: st.peakHistoryEntries, peakHistoryBits: st.peakHistoryBits, historyBits: { ...st.peakBits }, fullValueSteps: st.fullValueSteps,
  };
}

function ledgerOf(law: Rv32WordLawFast, mem: LawMemory, linked: ReturnType<typeof linkForRun>, outputBytes: number, inputBytesRead: number, forwardMs: number, rewind: { done: boolean; exact: boolean; steps: number; ms: number }, lawName: string) {
  const st = { ...law.stats };
  return {
    law: lawName,
    assumedPrimitives: [`exchange by address: ${mem.readCost}`],
    memory: mem.name,
    instructions: st.instructions, lifts: st.lifts, nominalLifts: st.nominalLifts, exchanges: st.exchanges, transfers: st.transfers,
    peakHistoryEntries: st.peakHistoryEntries, peakHistoryBits: st.peakHistoryBits,
    history: law.history, historyBits: { ...st.peakBits }, fullValueSteps: st.fullValueSteps,
    decodes: { ...law.decodeStats },
    state: mem instanceof ParticleLawMemory ? { where: law.core.where, reads: mem.coreAccess.reads, writes: mem.coreAccess.writes } : { where: law.core.where },
    outputBytes, inputBytesRead, link: linked.link, imageBytes: linked.image.length, forwardMs, rewind,
  };
}

// ── the CLI's --history ────────────────────────────────────────────────────────

/** Take `--history <necessary|full>` and `--law <native|word>` out of the CLI's arguments (before any `--`), so the original option reader never sees them. */
export function takeHistoryArg(rest: string[]): 'necessary' | 'full' | undefined {
  const dl = rest.indexOf('--');
  const li = rest.indexOf('--law');
  if (li >= 0 && (dl < 0 || li < dl)) {
    const lv = rest[li + 1];
    if (lv !== 'native' && lv !== 'word') throw new RangeError('--law is native or word');
    nextLaw = lv;
    rest.splice(li, 2);
  }
  const ci = rest.indexOf('--contract');
  if (ci >= 0 && (rest.indexOf('--') < 0 || ci < rest.indexOf('--'))) {
    const cv = rest[ci + 1];
    if (cv !== 'final' && cv !== 'history') throw new RangeError('--contract is final or history');
    nextContract = cv;
    rest.splice(ci, 2);
  }
  const dd = rest.indexOf('--');
  const i = rest.indexOf('--history');
  if (i < 0 || (dd >= 0 && i > dd)) return undefined;
  const v = rest[i + 1];
  if (v !== 'necessary' && v !== 'full') throw new RangeError('--history is necessary or full');
  rest.splice(i, 2);
  return v;
}
let nextHistory: 'necessary' | 'full' | undefined;
let nextLaw: 'native' | 'word' | undefined;
let nextContract: 'final' | 'history' | undefined;
/** The law a run uses: the option, the CLI's --law, AQ_LAW, else native where it can run (map memory and full history are the JavaScript law's). */
function lawFor(opts: Rv32RunOptions): 'native' | 'word' {
  const asked = opts.law ?? nextLaw ?? (process.env.AQ_LAW as 'native' | 'word' | undefined);
  nextLaw = undefined;
  if (asked === 'word' || opts.memory === 'map' || opts.history === 'full') return 'word';
  if (asked === 'native' && !nativeLawAvailable()) throw new Error('the native softspace law cannot be built here (no host C compiler or substrate sources)');
  return nativeLawAvailable() ? 'native' : 'word';
}
/** The CLI's --history for the run it starts next (runRv32ObjectsSealed takes it once, when its options name none). */
export function historyForNextRun(h: 'necessary' | 'full' | undefined): void {
  nextHistory = h;
}

// ── runs ───────────────────────────────────────────────────────────────────────

/** A run on the egress path: what left it is always reported. */
export type SealedRv32RunResult = Rv32RunResult & { readonly egress: RunEgress };

/** runRv32Objects on the egress path: the program's output leaves as its payload under one frame. */
export async function runRv32ObjectsSealed(objects: readonly LinkObject[], opts: Rv32RunOptions = {}): Promise<SealedRv32RunResult> {
  if (nextHistory !== undefined) {
    if (opts.history === undefined) opts = { ...opts, history: nextHistory };
    nextHistory = undefined;
  }
  const linked = linkForRun(objects);
  const entry = opts.entry ?? 'main';
  const program = startOf(linked, entry, opts.args ?? [], SEALED_WINDOW, opts.nested ? NEST_HEAP_BYTES : HEAP_RESERVE_BYTES);
  if (lawFor(opts) === 'native') return opts.nested ? runNestedNative(linked, entry, program, opts) : runDirectNative(linked, entry, program, opts);
  if (opts.nested) return runNested(linked, entry, program, opts);
  const mem: LawMemory = opts.memory === 'map' ? new MapMemory() : await createParticleLawMemory(RESERVED_WINDOW);
  for (const g of program.segments) mem.writeImage(g.addr, g.bytes);
  const halt = program.halt;
  const law = new Rv32WordLawFast(mem, { pc: program.pc, input: opts.input, maxSteps: opts.maxSteps, history: opts.history, code: linked.codeRange });
  for (let r = 1; r < 32; r++) if (program.x[r]) law.x[r] = program.x[r];
  const start = JSON.stringify(law.snapshot());
  const t0 = performance.now();
  // to the commit first: the program's own figures stop there, the seal's are its own column
  const mark = program.seal?.commit;
  let atMark: ReturnType<typeof markOf> | undefined;
  let r = mark === undefined ? law.run((pc) => pc === halt) : law.run((pc) => pc === halt || pc === mark);
  if (mark !== undefined && r.end === 'until' && law.pc === mark) {
    atMark = markOf(law);
    r = law.run((pc) => pc === halt);
  }
  const forwardMs = performance.now() - t0;
  const end0: Rv32RunResult['end'] =
    r.end === 'fault' ? { kind: 'trap', reason: r.reason }
      : r.end === 'syscon' ? { kind: 'syscon', value: BigInt(law.syscon!) }
        : { kind: 'return', value: law.x[10], signed: law.x[10] | 0 };
  const raw = Uint8Array.from(law.output);
  const judged = judgeEgress(opts.alterEgress ? opts.alterEgress(raw.slice()) : raw, program.seal, end0.kind === 'trap');
  const { end, egress } = bindToFrame(end0, judged.egress);
  const output = judged.output;
  const inputBytesRead = law.inPos;
  const instructions = law.stats.instructions;
  const pool = poolOf(linked.symbols, mem);
  let rewind = { done: false, exact: false, steps: 0, ms: 0 };
  const ledgerAll = ledgerOf(law, mem, linked, raw.length, inputBytesRead, forwardMs, rewind, 'rv32 word law (engine/src/rv32WordLaw.ts, with src/rv32WordLawFast.ts): RV32IM from memory, one instruction per step, lift circuits');
  const ledger0 = { ...ledgerAll, ...(atMark ? { ...atMark, egress: egressColumn(ledgerAll.instructions - atMark.instructions, ledgerAll.peakHistoryBits - atMark.peakHistoryBits) } : {}), ...(pool ? { pool } : {}) };
  if (opts.rewind !== false) {
    const t1 = performance.now();
    law.rewind();
    rewind = { done: true, exact: JSON.stringify(law.snapshot()) === start && law.historyLength === 0, steps: instructions, ms: performance.now() - t1 };
  }
  return { entry, end, output, egress, ledger: { ...ledger0, rewind } };
}

async function runNested(linked: ReturnType<typeof linkForRun>, entry: string, program: Start, opts: Rv32RunOptions): Promise<SealedRv32RunResult> {
  const limit = opts.maxSteps ?? 50_000_000;
  const header = nestHeader(program, limit);
  const input = new Uint8Array(header.length + (opts.input?.length ?? 0));
  input.set(header);
  if (opts.input) input.set(opts.input, header.length);
  const nest = linkForRun(nestObjects());
  const host = startOf(nest, 'main', [], NEST_WINDOW);
  const mem: LawMemory = opts.memory === 'map' ? new MapMemory() : await createParticleLawMemory(NEST_WINDOW);
  for (const g of host.segments) mem.writeImage(g.addr, g.bytes);
  const law = new Rv32WordLawFast(mem, { pc: host.pc, input, maxSteps: 2_000_000_000, history: opts.history, code: nest.codeRange });
  for (let r = 1; r < 32; r++) if (host.x[r]) law.x[r] = host.x[r];
  const start = JSON.stringify(law.snapshot());
  const t0 = performance.now();
  const r = law.run((pc) => pc === host.halt);
  const forwardMs = performance.now() - t0;
  let end: Rv32RunResult['end'];
  if (r.end === 'fault') end = { kind: 'trap', reason: `the nest itself faulted: ${r.reason}` };
  else if (r.end === 'syscon') {
    const v = law.syscon! >>> 0;
    end = v >>> 16 === 0xfa17 ? { kind: 'trap', reason: NEST_FAULTS[v & 0xffff] ?? `nest fault ${v & 0xffff}` } : { kind: 'syscon', value: BigInt(v) };
  } else end = { kind: 'return', value: law.x[10], signed: law.x[10] | 0 };
  // the nest's frame binds the program's own output: the program's payload and its frame
  const rawOut = law.outputBytes();
  const outer = judgeEgress(opts.alterEgress ? opts.alterEgress(rawOut.slice()) : rawOut, host.seal, end.kind === 'trap');
  const inner = judgeEgress(outer.egress.verified || !host.seal ? outer.output : new Uint8Array(0), program.seal, end.kind === 'trap');
  const bound = bindToFrame(end, inner.egress);
  end = bound.end;
  const egress: RunEgress = { ...bound.egress, ...(outer.egress.verified || !host.seal ? {} : { verified: false, reason: `the nest's frame: ${outer.egress.reason}` }), outer: outer.egress };
  const stepsAt = nest.symbols.get('nest_steps');
  const markAt = nest.symbols.get('nest_mark_steps');
  const allSteps = stepsAt === undefined ? -1 : mem.load(stepsAt, 4) >>> 0;
  const markSteps = markAt === undefined ? 0xffffffff : mem.load(markAt, 4) >>> 0;
  // the program's own instructions stop at its commit; the seal is its own column
  const programInstructions = markSteps !== 0xffffffff ? markSteps : allSteps;
  const programEgress = markSteps !== 0xffffffff && allSteps >= 0 ? { egressInstructions: allSteps - markSteps } : {};
  const inputBytesRead = Math.max(0, law.inPos - header.length);
  const instructions = law.stats.instructions;
  let rewind = { done: false, exact: false, steps: 0, ms: 0 };
  const ledger0 = ledgerOf(law, mem, linked, rawOut.length, inputBytesRead, forwardMs, rewind, 'rv32 word law (engine/src/rv32WordLaw.ts, with src/rv32WordLawFast.ts) running rv32_nest_egress.c, which runs the program');
  if (opts.rewind !== false) {
    const t1 = performance.now();
    law.rewind();
    rewind = { done: true, exact: JSON.stringify(law.snapshot()) === start && law.historyLength === 0, steps: instructions, ms: performance.now() - t1 };
  }
  return {
    entry, end, output: inner.output, egress,
    ledger: { ...ledger0, rewind, nested: { machine: 'runtime/softspace/nest/rv32_nest_egress.c', programInstructions, ...programEgress, headerBytes: header.length } },
  };
}

// ── runs in the C11 substrate ──────────────────────────────────────────────────

const POOL_SYMBOLS = ['__softspace_pool_active', '__softspace_pool_peak', '__softspace_pool_allocs', '__softspace_pool_releases', '__softspace_pool_activated', '__softspace_heap_room', '__softspace_pool_fragments'];
const NATIVE_LAW = 'rv32 word law in the C11 softspace substrate (runtime/softspace/native/rv32_softspace.c): RV32IM from memory, one instruction per step; window sealed in Pass-H at rest (SsVault), sparse undo log, one HWM1 frame out';

function nativeEnd(n: NativeResult): Rv32RunResult['end'] {
  return n.end.kind === 'trap' ? { kind: 'trap', reason: n.end.reason } : n.end.kind === 'syscon' ? { kind: 'syscon', value: BigInt(n.end.value) } : { kind: 'return', value: n.end.value >>> 0, signed: n.end.value | 0 };
}
/** The seal's own column: the instructions and history from the commit to the halt (softspace_egress.c). */
function egressColumn(instructions: number, historyBits: number) {
  return { what: 'the Highwayman seal of the result and the payload (softspace_egress.c), from the commit to the halt', instructions, historyBits };
}

function nativeLedger(n: NativeResult, linked: ReturnType<typeof linkForRun>, imageBytes: number) {
  // the program's columns stop at its commit; the seal is its own column (the ledger keeps them apart)
  const p = n.program;
  const hb = { ...(p ? p.historyBits : n.historyBits) };
  return {
    law: NATIVE_LAW,
    assumedPrimitives: ['none beyond the C11 substrate: native words in place, Pass-H (SsVault) at rest'],
    memory: `SsVault: ${n.vaultCarriers} Particle16 carriers at rest${n.committed ? ', the end state committed as epoch 2' : ''}`,
    instructions: p ? p.instructions : n.instructions, lifts: 0, nominalLifts: 0, exchanges: 0, transfers: p ? p.transfers : n.transfers,
    peakHistoryEntries: p ? p.peakHistoryEntries : n.peakHistoryEntries, peakHistoryBits: p ? p.peakHistoryBits : n.peakHistoryBits, history: 'necessary', historyBits: hb as never, fullValueSteps: p ? p.fullValueSteps : n.fullValueSteps,
    ...(p ? { egress: egressColumn(n.instructions - p.instructions, n.peakHistoryBits - p.peakHistoryBits) } : {}),
    state: { where: 'native registers and the window in place (C11 substrate)' },
    outputBytes: n.output.length, inputBytesRead: n.inputBytesRead, link: linked.link, imageBytes,
    forwardMs: n.forwardMs, rewind: { done: n.rewind.done, exact: n.rewind.exact, steps: n.rewind.done ? n.instructions : 0, ms: n.rewind.ms },
    ...(n.translated.loaded ? { translated: { library: 'src/softspaceRunTranslate.ts: the code translated to native, loaded from the compile cache', instructions: n.translated.steps, interpreted: n.instructions - n.translated.steps, entries: n.translated.entries, ...(n.translated.checked !== undefined ? { checkedAgainstInterpreter: n.translated.checked } : {}) } } : {}),
    ...(n.rewind.retained ? { reversal: 'the inputs are retained (the start window, SsVault epoch 1) and the outputs written into the committed epoch 2: no history of steps is kept (Wolfram Fig. 3); the reversal restores epoch 1' } : {}),
    native: { endStateHash: n.endStateHash, vaultCarriers: n.vaultCarriers, committed: n.committed, sealMs: n.sealMs, processMs: n.processMs, frameVerified: n.frame.verified, payloadBytes: n.frame.payloadBytes },
  };
}

async function runDirectNative(linked: ReturnType<typeof linkForRun>, entry: string, program: Start, opts: Rv32RunOptions): Promise<SealedRv32RunResult> {
  const probes = POOL_SYMBOLS.map((s) => linked.symbols.get(s));
  // final (the default): the result and the effects are observed, the inputs are kept, no history of steps;
  // history: every intermediate state is observable, so part 1's records are kept (--contract history, AQ_CONTRACT=history)
  const contract = opts.contract ?? nextContract ?? (process.env.AQ_CONTRACT as 'final' | 'history' | undefined) ?? 'final';
  nextContract = undefined;
  const dv = new DataView(linked.image.buffer, linked.image.byteOffset, linked.image.byteLength);
  const read32 = (a: number) => { const o = a - RV32_RAM_BASE; return o >= 0 && o + 4 <= linked.image.length ? dv.getUint32(o, true) : 0; };
  const plan = planRegions(read32, linked.codeRange, contract);
  const tx = contract === 'final' && !plan.plans.length ? translationFor(read32, linked.codeRange) : undefined;
  const n = runNative({
    ...(program.seal ? { mark: program.seal.commit } : {}),
    window: RESERVED_WINDOW, segments: program.segments, pc: program.pc, halt: program.halt, x: program.x, input: opts.input,
    maxSteps: opts.maxSteps ?? 50_000_000, rewind: opts.rewind !== false, probes: probes.every((a) => a !== undefined) ? (probes as number[]) : [], code: linked.codeRange,
    regions: plan.plans, retain: contract === 'final', translation: tx?.lib, checkTranslation: tx?.check,
  });
  if (tx) { noteTranslationCheck(tx.key, n.translated.checked, tx.digest); noteRunLength(read32, linked.codeRange, tx.key, n.instructions); }
  if (n.translated.checked === false) throw new Error('the translated code and the interpreter reached different end states: the translation is refused (run again to use the interpreter)');
  const hex = (a: number) => `0x${a.toString(16)}`;
  const regions = plan.plans.length || plan.refused.length ? {
    contract,
    installed: plan.plans.map((p, i) => ({ head: hex(p.head), vars: p.vars.map((r) => `x${r}`), U: p.U.map((r) => [...r]), verdict: p.verdict, jumps: n.regions[i]?.jumps ?? 0, iterationsReplaced: n.regions[i]?.skipped ?? 0, products: n.regions[i]?.products ?? 0 })),
    refused: plan.refused.map((r) => ({ head: hex(r.head), reason: r.reason })),
  } : undefined;
  const end0 = nativeEnd(n);
  const judged = judgeEgress(opts.alterEgress ? opts.alterEgress(n.output.slice()) : n.output, program.seal, end0.kind === 'trap');
  const { end, egress } = bindToFrame(end0, judged.egress);
  const output = judged.output;
  let pool: PoolLedger | undefined;
  if (n.probes.length === POOL_SYMBOLS.length) {
    const [active, peak, allocs, releases, activated, room, fragments] = n.probes;
    if (allocs || releases) pool = { activeCells: active, peakActiveCells: peak, allocations: allocs, releases, activatedBytes: activated, reservedBytes: room, fragments };
  }
  return { entry, end, output, egress, ledger: { ...nativeLedger(n, linked, linked.image.length), ...(tx?.altered ? { translationAltered: tx.altered } : {}), ...(pool ? { pool } : {}), ...(regions ? { regions } : {}) } };
}

async function runNestedNative(linked: ReturnType<typeof linkForRun>, entry: string, program: Start, opts: Rv32RunOptions): Promise<SealedRv32RunResult> {
  const limit = opts.maxSteps ?? 50_000_000;
  const header = nestHeader(program, limit);
  const input = new Uint8Array(header.length + (opts.input?.length ?? 0));
  input.set(header);
  if (opts.input) input.set(opts.input, header.length);
  const nest = linkForRun(nestObjects());
  const host = startOf(nest, 'main', [], NEST_WINDOW);
  const stepsAt = nest.symbols.get('nest_steps');
  const markAt = nest.symbols.get('nest_mark_steps');
  const n = runNative({ window: NEST_WINDOW, segments: host.segments, pc: host.pc, halt: host.halt, x: host.x, input, maxSteps: 2_000_000_000, rewind: opts.rewind !== false, probes: stepsAt === undefined ? [] : markAt === undefined ? [stepsAt] : [stepsAt, markAt], code: nest.codeRange });
  const nestAll = n.probes[0] ?? -1, nestMark = n.probes[1] ?? 0xffffffff;
  let end: Rv32RunResult['end'];
  if (n.end.kind === 'trap') end = { kind: 'trap', reason: `the nest itself faulted: ${n.end.reason}` };
  else if (n.end.kind === 'syscon') {
    const v = n.end.value >>> 0;
    end = v >>> 16 === 0xfa17 ? { kind: 'trap', reason: NEST_FAULTS[v & 0xffff] ?? `nest fault ${v & 0xffff}` } : { kind: 'syscon', value: BigInt(v) };
  } else end = { kind: 'return', value: n.end.value >>> 0, signed: n.end.value | 0 };
  const rawOut = n.output;
  const outer = judgeEgress(opts.alterEgress ? opts.alterEgress(rawOut.slice()) : rawOut, host.seal, end.kind === 'trap');
  const inner = judgeEgress(outer.egress.verified || !host.seal ? outer.output : new Uint8Array(0), program.seal, end.kind === 'trap');
  const bound = bindToFrame(end, inner.egress);
  end = bound.end;
  const egress: RunEgress = { ...bound.egress, ...(outer.egress.verified || !host.seal ? {} : { verified: false, reason: `the nest's frame: ${outer.egress.reason}` }), outer: outer.egress };
  const ledger = nativeLedger(n, linked, linked.image.length);
  return {
    entry, end, output: inner.output, egress,
    ledger: { ...ledger, law: `${NATIVE_LAW}, running rv32_nest_egress.c, which runs the program`, inputBytesRead: Math.max(0, n.inputBytesRead - header.length), nested: { machine: 'runtime/softspace/nest/rv32_nest_egress.c', programInstructions: nestMark !== 0xffffffff ? nestMark : nestAll, ...(nestMark !== 0xffffffff && nestAll >= 0 ? { egressInstructions: nestAll - nestMark } : {}), headerBytes: header.length } },
  };
}

/**
 * A program stage under the native law: one substrate process for all the elements, and each
 * element's result stated by its own HWM1 frame. The program is linked with the egress commit as a
 * root, so every element seals what it returns (about 2,200 RV32 instructions of SipHash, which the
 * ledger keeps apart in its egress column). The elements' records come back in order under the
 * substrate's one frame. Null when the program has no egress to seal with (then the word law runs it).
 */
function runBatchNative(objects: readonly LinkObject[], words: ArrayLike<number>, entry: string, maxSteps: number): Rv32BatchResult | null {
  const linked = linkForRun(objects, true);
  if (linked.symbols.get(entry) === undefined) throw new RangeError(`no function ${entry} in the program (it has: ${[...linked.symbols.keys()].sort().join(', ')})`);
  const start = startOf(linked, entry, [], RESERVED_WINDOW - HEAP_RESERVE_BYTES, HEAP_RESERVE_BYTES);
  if (!start.seal) return null;
  const n = words.length;
  const batch = Array.from({ length: n }, (_, i) => [words[i] >>> 0, i] as const);
  const r = runNativeBatch({
    mark: start.seal.commit, window: RESERVED_WINDOW, segments: start.segments, pc: start.pc, halt: start.halt, x: start.x,
    maxSteps, rewind: true, retain: true, code: linked.codeRange, batch,
  });
  const values = new Uint32Array(n);
  const outputs: Uint8Array[] = [];
  let instructions = 0, sealInstructions = 0, peakHistoryBits = 0, outputBytes = 0, frames = 0, frameBytes = 0;
  r.elements.forEach((el, i) => {
    if (el.end.kind === 'trap') throw new Rv32Fault(`element ${i} (word ${words[i] >>> 0}): ${el.end.reason}`);
    if (el.end.kind === 'syscon') throw new Rv32Fault(`element ${i}: the program wrote syscon (0x${el.end.value.toString(16)}); a stage function must return`);
    const judged = judgeEgress(el.output, start.seal, false);
    const { end, egress } = bindToFrame({ kind: 'return' as const, value: el.end.value >>> 0, signed: el.end.value | 0 }, judged.egress);
    if (!egress.verified) throw new Error(`element ${i}: egress refused: ${egress.reason}`);
    values[i] = end.value;
    outputs.push(judged.output);
    outputBytes += el.output.length;
    frames += egress.frames ?? 1;
    frameBytes += egress.frameBytes;
    const own = el.program?.instructions ?? el.instructions;
    instructions += own;
    sealInstructions += el.instructions - own;
    peakHistoryBits = Math.max(peakHistoryBits, el.program?.peakHistoryBits ?? el.peakHistoryBits);
  });
  if (r.elements.length !== n) throw new Error('the native batch stopped before its last element');
  if (!r.rewindExact) throw new Error('state_mismatch: a program stage element did not go back to the shared start state');
  return {
    entry, values, outputs,
    ledger: {
      law: NATIVE_LAW,
      assumedPrimitives: ['none beyond the C11 substrate: native words in place, Pass-H (SsVault) at rest'],
      memory: 'SsVault: the window sealed at rest once; each element from the same start state (the final contract: the inputs are kept)',
      elements: n, link: linked.link, imageBytes: linked.image.length,
      instructions, lifts: 0, nominalLifts: 0, exchanges: 0, peakHistoryBits, outputBytes,
      forwardMs: Number(r.forwardMs.toFixed(3)), rewindMs: Number(r.rewindMs.toFixed(3)), rewindExact: r.rewindExact,
      egress: { frames, frameBytes, verified: true, instructions: sealInstructions, processMs: Number(r.processMs.toFixed(3)) },
    },
  };
}

const stateKey = (law: Rv32WordLawFast) => {
  const s = law.snapshot();
  return JSON.stringify({ ...s, x: s.x.map((v, r) => (r === 10 || r === 11 ? 0 : v)) });
};

/** runRv32Batch on the egress path: each element's output is its own payload under its own frame. */
export async function runRv32BatchSealed(
  objects: readonly LinkObject[],
  words: ArrayLike<number>,
  opts: { entry: string; maxSteps?: number; memory?: 'particle' | 'map'; law?: 'native' | 'word' },
): Promise<Rv32BatchResult> {
  const n = words.length;
  if (n > PROGRAM_STAGE_LIMITS.maxElements) throw new RangeError(`a program stage runs at most ${PROGRAM_STAGE_LIMITS.maxElements} elements (got ${n})`);
  const maxSteps = opts.maxSteps ?? PROGRAM_STAGE_LIMITS.defaultStepsPerElement;
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > PROGRAM_STAGE_LIMITS.maxStepsPerElement) throw new RangeError(`maxSteps must be an integer in [1, ${PROGRAM_STAGE_LIMITS.maxStepsPerElement}]`);
  const asked = opts.law ?? (process.env.AQ_LAW as 'native' | 'word' | undefined);
  if (asked !== 'word' && opts.memory !== 'map' && nativeLawAvailable()) {
    const sealedRun = runBatchNative(objects, words, opts.entry, maxSteps);
    if (sealedRun) return sealedRun;
  }
  // a program stage seals per element only when the program writes out: under the JS word law a seal
  // is about 2,200 instructions and 125 ms per element (measured 2026-12-13); its result words are
  // stated by a frame once stages run on the native law
  const linked = linkForRun(objects, false);
  const at = linked.symbols.get(opts.entry);
  if (at === undefined) throw new RangeError(`no function ${opts.entry} in the program (it has: ${[...linked.symbols.keys()].sort().join(', ')})`);
  const halt = ((RV32_RAM_BASE + linked.image.length + 15) & ~15) >>> 0;
  if (halt + 4 > SEALED_STACK - 0x1000) throw new RangeError(`the program image (${linked.image.length} bytes) reaches the stack`);
  const mem: LawMemory = opts.memory === 'map' ? new MapMemory() : await createParticleLawMemory(RESERVED_WINDOW);
  const image = linked.image.slice();
  const seal = sealImage(linked.symbols, image, halt, SEALED_STACK + 0x1000);
  giveReserve(linked.symbols, image, RV32_RAM_BASE + SEALED_WINDOW, HEAP_RESERVE_BYTES);
  mem.writeImage(RV32_RAM_BASE, image);
  mem.writeImage(halt, new Uint8Array([0x6f, 0, 0, 0]));
  const values = new Uint32Array(n);
  const outputs: Uint8Array[] = [];
  let instructions = 0, lifts = 0, nominalLifts = 0, exchanges = 0, peakHistoryBits = 0, outputBytes = 0, forwardMs = 0, rewindMs = 0, sealInstructions = 0, frames = 0, frameBytes = 0;
  let rewindExact = true;
  let start: string | null = null;
  const table = new Rv32CodeTable(mem, linked.codeRange.lo, linked.codeRange.hi);
  for (let i = 0; i < n; i++) {
    const law = new Rv32WordLawFast(mem, { pc: at, maxSteps, code: table });
    law.x[1] = seal ? seal.commit : halt;
    law.x[2] = SEALED_STACK;
    law.x[10] = words[i] >>> 0;
    law.x[11] = i;
    const s0 = stateKey(law);
    start ??= s0;
    if (s0 !== start) rewindExact = false;
    const t0 = performance.now();
    // the run stops once at the commit, so the program's own figures stay apart from the seal's
    const mark = seal?.commit;
    let r = mark === undefined ? law.run((pc) => pc === halt) : law.run((pc) => pc === halt || pc === mark);
    let own: ReturnType<typeof markOf> | undefined;
    if (mark !== undefined && r.end === 'until' && law.pc === mark) {
      own = markOf(law);
      r = law.run((pc) => pc === halt);
    }
    forwardMs += performance.now() - t0;
    if (r.end === 'fault') throw new Rv32Fault(`element ${i} (word ${words[i] >>> 0}): ${r.reason}`);
    if (r.end === 'syscon') throw new Rv32Fault(`element ${i}: the program wrote syscon (0x${law.syscon!.toString(16)}); a stage function must return`);
    const raw = Uint8Array.from(law.output);
    const judged = judgeEgress(raw, seal, false);
    const { end, egress } = seal ? bindToFrame({ kind: 'return', value: law.x[10] >>> 0, signed: law.x[10] | 0 }, judged.egress) : { end: { kind: 'return' as const, value: law.x[10] >>> 0 }, egress: judged.egress };
    if (seal && !egress.verified) throw new Error(`element ${i}: egress refused: ${egress.reason}`);
    if (!seal && raw.length) throw new Error(`element ${i}: egress refused: ${egress.reason}`);
    if (seal) { frames += egress.frames ?? 1; frameBytes += egress.frameBytes; }
    values[i] = end.value;
    const output = judged.output;
    outputs.push(output);
    outputBytes += raw.length;
    const st = own ?? law.stats;
    if (own) sealInstructions += law.stats.instructions - own.instructions;
    instructions += st.instructions;
    lifts += st.lifts;
    nominalLifts += st.nominalLifts;
    exchanges += st.exchanges;
    peakHistoryBits = Math.max(peakHistoryBits, st.peakHistoryBits);
    const t1 = performance.now();
    law.rewind();
    rewindMs += performance.now() - t1;
    if (stateKey(law) !== start || law.historyLength !== 0 || mem.retainedBits() !== 0) rewindExact = false;
  }
  if (!rewindExact) throw new Error('state_mismatch: a program stage element did not rewind to the shared start state');
  return {
    entry: opts.entry, values, outputs,
    ledger: {
      law: 'rv32 word law (engine/src/rv32WordLaw.ts, with src/rv32WordLawFast.ts): RV32IM from memory, one instruction per step, lift circuits',
      assumedPrimitives: [`exchange by address: ${mem.readCost}`],
      memory: mem.name, elements: n, link: linked.link, imageBytes: linked.image.length,
      instructions, lifts, nominalLifts, exchanges, peakHistoryBits, outputBytes,
      forwardMs: Number(forwardMs.toFixed(3)), rewindMs: Number(rewindMs.toFixed(3)), rewindExact,
      ...(seal ? { egress: { frames, frameBytes, verified: true, instructions: sealInstructions, processMs: 0 } } : {}),
    },
  };
}
