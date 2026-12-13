// Authored by: @greebledmind
/**
 * `aq softspace run | emit-c | census`: compile C, C++, Rust or LLVM IR to the native
 * format and run it under the softspace word law, then rewind the run and check that
 * the state returns exactly to the start.
 *
 * This is not `aq compile` (the softspace transcompiler, which seals source text and a
 * symbol graph and does not execute it).
 *
 * Programs use the RV32 platform's devices (UART, syscon), wrapped by
 * `runtime/softspace/softspace.h` with a heap that is ordinary C.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseLlvmModule, type Rejection } from './llvmFrontend.ts';
import { typeBits, type IrModule } from './nativeIr.ts';
import { printC } from './nativeIrToC.ts';
import { NativeWordLaw, compileWordProgram } from './nativeWordLaw.ts';
import { LinkError, type LinkObject } from './rv32Link.ts';
import { SoftspacePassHVault } from './softspaceUniversal.ts';
import { DEFAULT_LINK_KEY, LINK_DOMAIN, aqssPack, aqssUnpack, linkInVaults, packPatch, symbolOffsets } from './softspaceLink.ts';
import { MapMemory, ParticleLawMemory, RV32_RAM_BASE, Rv32CodeTable, Rv32Fault, Rv32WordLaw, type HistoryBits, type LawMemory } from './rv32WordLaw.ts';
// the Highwayman egress path, beside this file's original path (AQ_EGRESS=0 selects the original)
import { compileRv32SourcesSealed, compileToRv32ObjectsSealed, egressOn, historyForNextRun, takeHistoryArg, egressRefusal, formatSealedLines, isSealedStage, libcObjectsSealed, runRv32BatchSealed, runRv32ObjectsSealed } from './softspaceRunEgress.ts';
export { compileRv32SourcesCached, type RunEgress } from './softspaceRunEgress.ts';

const mask = (w: number) => (1n << BigInt(w)) - 1n;
const toSigned = (v: bigint, w: number) => (w > 0 && (v >> BigInt(w - 1)) & 1n ? v - (1n << BigInt(w)) : v);

/** The folder holding softspace.h. */
export function runtimeIncludeDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const c of [resolve(here, '../runtime/softspace'), resolve(here, '../../runtime/softspace')]) if (existsSync(join(c, 'softspace.h'))) return c;
  throw new Error('runtime/softspace/softspace.h not found');
}

// ── toolchain ───────────────────────────────────────────────────────────────

export type SourceTarget = 'riscv32' | 'host';

export interface Toolchain {
  readonly clang?: string;
  readonly rustc?: string;
}

const which = (cmd: string): string | undefined => {
  const r = spawnSync('/bin/sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() || undefined : undefined;
};
const supportsRiscv = (clang: string) => {
  const r = spawnSync(clang, ['-print-targets'], { encoding: 'utf8' });
  return r.status === 0 && /riscv32/.test(r.stdout);
};

/** Finds a clang that can target riscv32 (Apple's cannot) and rustc. */
/** The compilers to use. AQ_CLANG=none turns compiling off (a server can refuse source this way). */
export function findToolchain(env: NodeJS.ProcessEnv = process.env): Toolchain {
  if (env.AQ_CLANG === 'none') return { clang: undefined, rustc: undefined };
  const candidates = [env.AQ_CLANG, env.NATIVE_IR_CLANG, '/opt/homebrew/opt/llvm/bin/clang', '/usr/local/opt/llvm/bin/clang', which('clang')];
  const clang = candidates.find((c): c is string => !!c && existsSync(c) && supportsRiscv(c));
  const rustc = env.AQ_RUSTC ?? which('rustc');
  return { clang, rustc };
}

export class SourceError extends Error {}

const RISCV_FLAGS = [
  '--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-ffreestanding', '-fno-builtin', '-nostdlib',
  '-fno-vectorize', '-fno-slp-vectorize', '-fno-jump-tables', '-mno-relax',
];

/** Source text → LLVM IR text. `.ll` is read as is. */
export function compileToLlvm(file: string, opts: { target?: SourceTarget; opt?: string; defines?: readonly string[]; toolchain?: Toolchain } = {}): string {
  const ext = extname(file).toLowerCase();
  if (ext === '.ll') return readFileSync(file, 'utf8');
  const tc = opts.toolchain ?? findToolchain();
  const dir = mkdtempSync(join(tmpdir(), 'aq-softspace-'));
  const out = join(dir, 'out.ll');
  try {
    let r;
    if (ext === '.c' || ext === '.cpp' || ext === '.cc' || ext === '.cxx') {
      if (!tc.clang) {
        throw new SourceError(
          'no clang that targets riscv32 was found (Apple clang does not). Install LLVM (brew install llvm), ' +
            'set AQ_CLANG to its clang, or pass a .ll file.',
        );
      }
      const cxx = ext !== '.c';
      const args = [
        ...(opts.target === 'host' ? [] : RISCV_FLAGS),
        `-${opts.opt ?? 'O1'}`, '-S', '-emit-llvm', '-fno-discard-value-names', '-fno-unroll-loops',
        ...(cxx ? ['-x', 'c++', '-std=c++17', '-fno-exceptions', '-fno-rtti'] : []),
        '-I', runtimeIncludeDir(), ...(opts.defines ?? []).map((d) => `-D${d}`), file, '-o', out,
      ];
      r = spawnSync(tc.clang, args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
    } else if (ext === '.rs') {
      if (!tc.rustc) throw new SourceError('rustc was not found; set AQ_RUSTC or pass a .ll file.');
      r = spawnSync(tc.rustc, [
        '--crate-type=lib', '-C', 'opt-level=1', '-C', 'panic=abort', '-C', 'overflow-checks=off', '-C', 'debuginfo=0',
        '--emit=llvm-ir', '-o', out, file,
      ], { encoding: 'utf8' });
    } else throw new SourceError(`${file}: expected .c, .cpp, .rs or .ll`);
    if (r.status !== 0) throw new SourceError(`${file}: the compiler failed\n${(r.stderr || r.error?.message || '').trim()}`);
    return readFileSync(out, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Source file → native format (throws SyntaxError naming the first unsupported line). */
export function loadNativeModule(file: string, opts: { target?: SourceTarget; opt?: string; toolchain?: Toolchain } = {}): IrModule {
  return parseLlvmModule(compileToLlvm(file, opts));
}

// ── run ─────────────────────────────────────────────────────────────────────

export interface SoftspaceRunOptions {
  /** Function to run (default main). */
  readonly entry?: string;
  /** For main(argc, argv): the arguments as strings. For other entries: integers. */
  readonly args?: readonly string[];
  readonly input?: Uint8Array;
  readonly maxSteps?: number;
  /** Rewind after the run and check the start state is restored (default true). */
  readonly rewind?: boolean;
}

export interface SoftspaceLedger {
  readonly law: string;
  readonly assumedPrimitives: readonly string[];
  readonly steps: number;
  readonly lifts: number;
  readonly exchanges: number;
  readonly peakHistoryWords: number;
  readonly peakHistoryBits: number;
  readonly outputBytes: number;
  readonly inputBytesRead: number;
  readonly pointerBits: number;
  readonly forwardMs: number;
  readonly rewind: { readonly done: boolean; readonly exact: boolean; readonly steps: number; readonly ms: number };
}

export interface SoftspaceRunResult {
  readonly entry: string;
  readonly end:
    | { readonly kind: 'return'; readonly value: bigint; readonly signed: bigint; readonly bits: number }
    | { readonly kind: 'syscon'; readonly value: bigint }
    | { readonly kind: 'trap'; readonly reason: string };
  readonly output: Uint8Array;
  readonly ledger: SoftspaceLedger;
}

const STACK_TOP = 0x80008000;
const GLOBAL_BASE = 0x80100000;
const ARGV_BASE = 0x80300000;

const parseIntArg = (s: string): bigint => {
  const t = s.trim();
  if (!/^-?(0x[0-9a-f]+|0b[01]+|\d+)$/i.test(t)) throw new RangeError(`argument "${s}" is not an integer`);
  return t.startsWith('-') ? -BigInt(t.slice(1)) : BigInt(t);
};

export function runSoftspace(mod: IrModule, opts: SoftspaceRunOptions = {}): SoftspaceRunResult {
  const entry = opts.entry ?? 'main';
  const fn = mod.functions.get(entry);
  if (!fn) {
    const names = [...mod.functions.keys()].sort().join(', ');
    throw new RangeError(`no function ${entry} in the program (it has: ${names || 'none'})`);
  }
  const P = mod.pointerBits;
  const law = new NativeWordLaw(compileWordProgram(mod), { stackTop: STACK_TOP, globalBase: GLOBAL_BASE, input: opts.input, maxSteps: opts.maxSteps });
  const args = opts.args ?? [];
  let callArgs: bigint[];
  const ptrParam = (i: number) => fn.regTypes[fn.params[i]]?.kind === 'ptr';
  if (entry === 'main' && fn.params.length === 2 && ptrParam(1)) {
    // argv: the strings, then the pointer array (argv[argc] = 0)
    const strs = [entry, ...args];
    let at = ARGV_BASE + 8 * (strs.length + 1);
    const ptrs: number[] = [];
    for (const s of strs) {
      const bytes = new TextEncoder().encode(`${s}\0`);
      law.writeBytes(at, bytes);
      ptrs.push(at);
      at += bytes.length;
    }
    const pb = P / 8;
    ptrs.forEach((a, i) => {
      const b = new Uint8Array(pb);
      for (let k = 0; k < pb; k++) b[k] = Number((BigInt(a) >> BigInt(8 * k)) & 0xffn);
      law.writeBytes(ARGV_BASE + i * pb, b);
    });
    callArgs = [BigInt(strs.length), BigInt(ARGV_BASE)];
  } else {
    if (args.length !== fn.params.length) throw new RangeError(`${entry} takes ${fn.params.length} argument(s); ${args.length} given`);
    callArgs = args.map((a, i) => parseIntArg(a) & mask(typeBits(fn.regTypes[fn.params[i]], P)));
  }

  law.boot(entry, callArgs);
  const start = JSON.stringify(law.snapshot(), (_, v) => (typeof v === 'bigint' ? v.toString(16) : v));
  const t0 = performance.now();
  let end: SoftspaceRunResult['end'];
  try {
    while (!law.stopped) law.step();
    if (law.syscon !== null) end = { kind: 'syscon', value: law.syscon };
    else {
      const bits = fn.ret.kind === 'void' ? 0 : typeBits(fn.ret, P);
      const value = bits ? law.R[0] & mask(bits) : 0n;
      end = { kind: 'return', value, signed: toSigned(value, bits), bits };
    }
  } catch (e) {
    const msg = (e as Error).message;
    if (/state_mismatch|ancilla/.test(msg)) throw e; // a failure of the law itself
    end = { kind: 'trap', reason: msg };
  }
  const forwardMs = performance.now() - t0;
  const output = Uint8Array.from(law.output);
  const fwd = { ...law.stats };
  const inputBytesRead = Math.min(law.inPos, law.input.length);

  let rewind = { done: false, exact: false, steps: 0, ms: 0 };
  if (opts.rewind !== false) {
    const t1 = performance.now();
    const n = law.stats.steps;
    law.rewind();
    const back = JSON.stringify(law.snapshot(), (_, v) => (typeof v === 'bigint' ? v.toString(16) : v));
    rewind = {
      done: true, exact: back === start && law.output.length === 0 && law.H.length === 0 && law.inPos === 0 && law.syscon === null,
      steps: n, ms: performance.now() - t1,
    };
  }
  return {
    entry,
    end,
    output,
    ledger: {
      law: 'native word law (engine/src/nativeWordLaw.ts): lane-parallel lifts, routing, exchange',
      assumedPrimitives: ['exchange by address (performed by the host)', 'instruction dispatch: reading the code word at pc (performed by the host)'],
      steps: fwd.steps,
      lifts: fwd.lifts,
      exchanges: fwd.exchanges,
      peakHistoryWords: fwd.peakHistoryWords,
      peakHistoryBits: fwd.peakHistoryBits,
      outputBytes: output.length,
      inputBytesRead,
      pointerBits: P,
      forwardMs,
      rewind,
    },
  };
}

/** The exit status a syscon value stands for: 0x5555 is success, (code << 16) | 0x3333 is failure with code. */
export function sysconStatus(v: bigint): number {
  if (v === 0x5555n) return 0;
  if ((v & 0xffffn) === 0x3333n) return Number((v >> 16n) & 0xffn) || 1;
  return Number(v & 0xffn);
}

/** The ledger as text lines. */
export function formatLedger(r: SoftspaceRunResult): string {
  const L = r.ledger;
  const endLine =
    r.end.kind === 'return' ? `returned ${r.end.signed}${r.end.value !== r.end.signed ? ` (${r.end.value} unsigned)` : ''}`
      : r.end.kind === 'syscon' ? `ended by syscon 0x${r.end.value.toString(16)}`
        : `trap: ${r.end.reason}`;
  return [
    `softspace run: ${r.entry} ${endLine}`,
    `  law                ${L.law}`,
    `  assumed primitives ${L.assumedPrimitives.join('; ')}`,
    `  steps              ${L.steps}`,
    `  lifts              ${L.lifts}`,
    `  exchanges          ${L.exchanges}`,
    `  peak history       ${L.peakHistoryWords} words, ${L.peakHistoryBits} bits`,
    `  UART               ${L.outputBytes} bytes out, ${L.inputBytesRead} bytes in`,
    `  pointer width      ${L.pointerBits} bits`,
    `  time               ${L.forwardMs.toFixed(1)} ms forward` + (L.rewind.done ? `, ${L.rewind.ms.toFixed(1)} ms back` : ''),
    `  rewind             ${L.rewind.done ? (L.rewind.exact ? `exact: ${L.rewind.steps} steps back to the start state` : 'state_mismatch: the start state was not restored') : 'not run'}`,
  ].join('\n');
}

// ── census ──────────────────────────────────────────────────────────────────

export interface CensusEntry {
  readonly file: string;
  readonly target: SourceTarget;
  /** Headers the freestanding riscv32 build could not find (the census then used the host target). */
  readonly missingHeaders: readonly string[];
  readonly compileError?: string;
  readonly functions: number;
  readonly accepted: readonly string[];
  readonly rejected: readonly Rejection[];
  /** Constructs counted in the LLVM IR, by category. */
  readonly constructs: Readonly<Record<string, number>>;
  /** Functions the program calls but does not define. */
  readonly externalCalls: readonly string[];
}

const CONSTRUCTS: Record<string, RegExp> = {
  'floating point': /\b(fadd|fsub|fmul|fdiv|frem|fneg|fcmp|fptosi|fptoui|sitofp|uitofp|fpext|fptrunc)\b|\b(float|double|half|fp128|x86_fp80)\b/g,
  vectors: /<\s*\d+\s*x\s/g,
  'i128 and wider': /(?<![.%@\w])i(1[2-9]\d|[2-9]\d\d|\d{4,})\b/g,
  varargs: /\.\.\.\)|@llvm\.va_start/g,
  'indirect calls': /\bcall\b[^@\n]*%[-\w.]+\s*\(/g,
  atomics: /\b(atomicrmw|cmpxchg|fence)\b|load atomic|store atomic/g,
  'exceptions and unwinding': /\b(invoke|landingpad|resume)\b/g,
  'thread locals': /thread_local/g,
};

/** What a source file needs that the native format does not support yet. */
export function censusFile(file: string, toolchain: Toolchain = findToolchain()): CensusEntry {
  let target: SourceTarget = 'riscv32';
  let missingHeaders: string[] = [];
  let ll: string;
  try {
    ll = compileToLlvm(file, { toolchain });
  } catch (e) {
    const msg = (e as Error).message;
    missingHeaders = [...new Set([...msg.matchAll(/'([^']+\.h)' file not found/g)].map((m) => m[1]))];
    if (!missingHeaders.length || extname(file) === '.ll') {
      return { file, target, missingHeaders, compileError: msg, functions: 0, accepted: [], rejected: [], constructs: {}, externalCalls: [] };
    }
    target = 'host';
    try {
      ll = compileToLlvm(file, { toolchain, target: 'host' });
    } catch (e2) {
      return { file, target, missingHeaders, compileError: (e2 as Error).message, functions: 0, accepted: [], rejected: [], constructs: {}, externalCalls: [] };
    }
  }
  const code = ll.split('\n').filter((l) => !/^\s*(;|!|attributes\b|source_filename|target\b)/.test(l)).join('\n');
  const constructs: Record<string, number> = {};
  for (const [k, re] of Object.entries(CONSTRUCTS)) {
    const n = (code.match(re) ?? []).length;
    if (n) constructs[k] = n;
  }
  const rejected: Rejection[] = [];
  const mod = parseLlvmModule(ll, { onReject: (r) => rejected.push(r) });
  const defined = new Set([...ll.matchAll(/^define\b[^@]*@("[^"]+"|[-\w.$]+)/gm)].map((m) => m[1].replace(/"/g, '')));
  const called = new Set([...code.matchAll(/\bcall\b[^@\n]*@("[^"]+"|[-\w.$]+)/g)].map((m) => m[1].replace(/"/g, '')));
  const externalCalls = [...called].filter((n) => !defined.has(n) && !n.startsWith('llvm.')).sort();
  return {
    file, target, missingHeaders, functions: defined.size, accepted: [...mod.functions.keys()].sort(), rejected, constructs, externalCalls,
  };
}

export function formatCensus(entries: readonly CensusEntry[]): string {
  const out: string[] = [];
  for (const e of entries) {
    out.push(`${e.file}`);
    if (e.missingHeaders.length) out.push(`  headers not available freestanding: ${e.missingHeaders.join(', ')} (census used the host target)`);
    if (e.compileError) {
      out.push(`  does not compile: ${e.compileError.split('\n').slice(0, 6).join('\n    ')}`);
      continue;
    }
    out.push(`  functions: ${e.functions} defined, ${e.accepted.length} accepted, ${e.functions - e.accepted.length} rejected`);
    // group by the kind of rejection (the message before the offending line)
    const byReason = new Map<string, { fns: Set<string>; n: number; example: string }>();
    for (const r of e.rejected) {
      const first = r.message.split('\n')[0];
      const colon = first.indexOf(': ');
      const reason = (colon > 0 ? first.slice(0, colon) : first).replace(/\s+in\s+\S+$/, '');
      const g = byReason.get(reason) ?? { fns: new Set<string>(), n: 0, example: colon > 0 ? first.slice(colon + 2).trim().slice(0, 110) : '' };
      g.n++;
      if (r.function) g.fns.add(r.function);
      byReason.set(reason, g);
    }
    if (byReason.size) {
      out.push('  rejected for:');
      for (const [reason, g] of [...byReason].sort((a, b) => b[1].n - a[1].n)) {
        const fns = [...g.fns];
        out.push(`    ${reason} (${g.n}×)${fns.length ? ` in ${fns.slice(0, 5).join(', ')}${fns.length > 5 ? `, +${fns.length - 5}` : ''}` : ''}`);
        if (g.example) out.push(`      e.g. ${g.example}`);
      }
    }
    const cs = Object.entries(e.constructs);
    if (cs.length) out.push(`  constructs in the IR: ${cs.map(([k, n]) => `${k} ${n}`).join(', ')}`);
    if (e.externalCalls.length) out.push(`  calls it does not define: ${e.externalCalls.join(', ')}`);
  }
  return out.join('\n');
}


// ── command line ────────────────────────────────────────────────────────────

export const SOFTSPACE_HELP = [
  'aq softspace: compile programs to the native format and run them under the softspace law',
  '(this is not `aq compile`, the transcompiler that seals source text without running it)',
  '',
  '  aq softspace run <file.c|.cpp|.rs|.ll> [opts] [-- args...]',
  '      Run the program, print its output tape, then rewind it and check the start state.',
  '      --entry <fn>        function to run (default main; main(argc, argv) gets the args as strings,',
  '                          any other entry gets them as integers and its result is printed)',
  '      --input <text>      input tape for softspace_in   --input-file <path>   same, from a file',
  '      --target <t>        riscv32 (default, 32-bit pointers) | host (64-bit, for programs that need libc headers)',
  '      --max-steps <n>     step limit (default 20,000,000)',
  '      --no-rewind         skip the rewind check',
  '      --json              print the result and ledger as JSON',
  '      --isa rv32          compile to RV32IM machine code (clang -c), link with the engine\'s stage-0',
  '                          loader, and run it under the RV32 word law; several .c/.cpp/.o files may be given',
  '      --memory <m>        with --isa rv32: particle (computer\'s ParticleMemory, default) | map',
  '      --history <h>       with --isa rv32: necessary (default: only what the state after a step does not hold) | full',
  '      --nested            with --isa rv32: run the program inside rv32_nest.c (an RV32IM machine in C)',
  '                          that itself runs under the word law; same result, output and faults',
  '  aq softspace emit-c <file> [--only f,g] [-o out.c]',
  '      Write the program back out as freestanding C from the native format.',
  '  aq softspace link -o NAME <obj.o|obj.aqss>... [--base addr] [--bin] [--json]',
  '                          the native linker: each section sealed in a Pass-H vault, the image linked',
  '                          by one N2 patch (toggle it again to unlink), committed through an N5 branch;',
  '                          writes NAME.aqss (placed), NAME.patch.aqss, NAME.records.aqss, NAME.linked.aqss',
  '  aq softspace pack-object <obj.o> -o <obj.aqss>   seal an object in an AQSS container',
  '  aq softspace census <file>... [--json]',
  '      List what each program needs that the native format does not support yet.',
  '',
  'Devices: the RV32 platform\'s UART (0x10000000; line status at +5) and syscon (0x11100000), so the',
  'same program runs on the RV32 reference. #include "softspace.h" (runtime/softspace/, on the include',
  'path) wraps them: softspace_out, softspace_in, softspace_exit, softspace_puts, softspace_put_i32, softspace_alloc.',
  'Exit status: the syscon status if the program wrote syscon, else main\'s return value; 134 after a trap;',
  '2 when the program cannot be compiled or is not supported.',
].join('\n');

const jsonReplacer = (_: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? Array.from(v) : v);

/** Runs `aq softspace ...`; returns the exit status. */
export async function softspaceCli(argv: readonly string[], io: { out: (s: string | Uint8Array) => void; err: (s: string) => void } = {
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
}): Promise<number> {
  const [sub, ...rest] = argv;
  const cliHistory = takeHistoryArg(rest); // --history (the egress path): taken out before the options are read
  const dd = rest.indexOf('--');
  const opts = dd >= 0 ? rest.slice(0, dd) : rest;
  const progArgs = dd >= 0 ? rest.slice(dd + 1) : [];
  const flag = (name: string) => opts.includes(name);
  const value = (name: string) => {
    const i = opts.indexOf(name);
    if (i < 0) return undefined;
    const v = opts[i + 1];
    if (v === undefined || v.startsWith('--')) throw new RangeError(`${name} needs a value`);
    return v;
  };
  const positional = opts.filter((o, i) => !o.startsWith('--') && !(i > 0 && /^--(entry|input|input-file|target|max-steps|only|isa|memory|base)$|^-o$/.test(opts[i - 1])) && o !== '-o');
  if (!sub || sub === '--help' || sub === 'help' || flag('--help')) {
    io.out(`${SOFTSPACE_HELP}\n`);
    return 0;
  }
  const target = (value('--target') ?? 'riscv32') as SourceTarget;
  if (target !== 'riscv32' && target !== 'host') throw new RangeError('--target is riscv32 or host');
  try {
    if (sub === 'link') {
      // the native linker: objects (.o, or 'ROBJ' AQSS containers) → image vault, patch and records as AQSS
      const out = value('-o');
      if (!out || !positional.length) throw new RangeError('link needs -o NAME and at least one object (.o or .aqss)');
      const objects = positional.map((f) => {
        const bytes = new Uint8Array(readFileSync(f));
        if (!f.endsWith('.aqss')) return { name: f.split('/').pop()!, bytes };
        const v = aqssUnpack(bytes);
        if (!v || v.domain !== LINK_DOMAIN.OBJECT) throw new LinkError(`${f}: not an authentic 'ROBJ' AQSS container`);
        return { name: f.split('/').pop()!.replace(/\.aqss$/, '.o'), bytes: v.read(v.epoch)! };
      });
      const link = linkInVaults(objects, { base: value('--base') ? Number(value('--base')) : undefined });
      const linkedBin = link.load().bytes;
      const linkedAqss = aqssPack(link.image);
      if (!link.toggle()) throw new LinkError('the link patch did not toggle back');
      writeFileSync(`${out}.aqss`, aqssPack(link.image)); // the placed image, epoch 0
      writeFileSync(`${out}.patch.aqss`, packPatch(link.patch));
      writeFileSync(`${out}.records.aqss`, aqssPack(link.records));
      writeFileSync(`${out}.linked.aqss`, linkedAqss); // the linked image, epoch 1
      if (flag('--bin')) writeFileSync(`${out}.bin`, linkedBin);
      const summary = { files: [`${out}.aqss`, `${out}.patch.aqss`, `${out}.records.aqss`, `${out}.linked.aqss`, ...(flag('--bin') ? [`${out}.bin`] : [])], symbols: symbolOffsets(link), ledger: link.ledger };
      writeFileSync(`${out}.json`, `${JSON.stringify(summary, null, 2)}\n`);
      if (flag('--json')) io.out(`${JSON.stringify(summary, null, 2)}\n`);
      else {
        const L = summary.ledger;
        io.out([
          `linked ${objects.length} object(s): ${L.sections} section vaults → image ${L.imageBytes} bytes (${L.imageCarriers} carriers)`,
          `  patch      epoch 0 → 1, ${L.relocatedFields} relocated fields, ${L.patchedCarriers} carriers changed, ${L.patchCarrierBytes} carrier bytes`,
          `  n5         ${L.n5.opened} opened, ${L.n5.committed} committed, ${L.n5.closed} closed`,
          `  traffic    logical ${L.logicalBytes.read} read / ${L.logicalBytes.written} written; carrier ${L.carrierBytes.read} read / ${L.carrierBytes.written} written`,
          `  wrote      ${summary.files.join(', ')}, ${out}.json`,
          '',
        ].join('\n'));
      }
      return 0;
    }
    if (sub === 'pack-object') {
      const out = value('-o');
      if (!out || positional.length !== 1) throw new RangeError('pack-object needs one .o file and -o OUT.aqss');
      writeFileSync(out, aqssPack(new SoftspacePassHVault(new Uint8Array(readFileSync(positional[0])), LINK_DOMAIN.OBJECT, 0, DEFAULT_LINK_KEY)));
      return 0;
    }
    if (sub === 'census') {
      if (!positional.length) throw new RangeError('census needs at least one file');
      const tc = findToolchain();
      const entries = positional.map((f) => censusFile(f, tc));
      io.out(flag('--json') ? `${JSON.stringify(entries, jsonReplacer, 2)}\n` : `${formatCensus(entries)}\n`);
      return 0;
    }
    const file = positional[0];
    if (!file) throw new RangeError(`${sub} needs a source file`);
    const isa = value('--isa') ?? 'native';
    if (isa !== 'native' && isa !== 'rv32') throw new RangeError('--isa is native or rv32');
    if (sub === 'run' && isa === 'rv32') {
      const inputFile = value('--input-file');
      const input = inputFile ? new Uint8Array(readFileSync(inputFile)) : value('--input') !== undefined ? new TextEncoder().encode(value('--input')) : undefined;
      const memory = (value('--memory') ?? 'particle') as 'particle' | 'map';
      if (memory !== 'particle' && memory !== 'map') throw new RangeError('--memory is particle or map');
      historyForNextRun(cliHistory);
      const r = await runRv32Objects(compileToRv32Objects(positional), {
        entry: value('--entry'), args: progArgs, input, memory, rewind: !flag('--no-rewind'), nested: flag('--nested'),
        maxSteps: value('--max-steps') ? Number(value('--max-steps')) : undefined,
      });
      // what leaves is what a verified frame binds: a refused run writes out no output and no result
      const refused = egressRefusal(r);
      if (flag('--json')) io.out(`${JSON.stringify(refused ? { entry: r.entry, egress: r.egress, ledger: r.ledger, refused: refused.trim() } : r, jsonReplacer, 2)}\n`);
      else {
        if (!refused && r.output.length) io.out(r.output);
        if (!refused && r.end.kind === 'return' && r.entry !== 'main') io.out(`${r.end.signed}\n`);
        io.err(`${formatRv32Ledger(r)}\n`);
        io.err(formatSealedLines(r));
      }
      if (r.ledger.rewind.done && !r.ledger.rewind.exact) return 1;
      if (r.end.kind === 'trap') {
        if (!flag('--json')) io.err(`trap: ${r.end.reason}\n`);
        return 134;
      }
      if (refused) {
        io.err(refused);
        return 1;
      }
      if (r.end.kind === 'syscon') return sysconStatus(r.end.value);
      return r.entry === 'main' ? r.end.value & 0xff : 0;
    }
    const mod = loadNativeModule(file, { target });
    if (sub === 'emit-c') {
      const only = value('--only')?.split(',');
      const c = printC(mod, { only, banner: `Written out by aq softspace emit-c from ${file}.` });
      const o = value('-o');
      if (o) writeFileSync(o, c);
      else io.out(c);
      return 0;
    }
    if (sub !== 'run') throw new RangeError(`unknown softspace command "${sub}"`);
    const inputFile = value('--input-file');
    const input = inputFile ? new Uint8Array(readFileSync(inputFile)) : value('--input') !== undefined ? new TextEncoder().encode(value('--input')) : undefined;
    const maxSteps = value('--max-steps') ? Number(value('--max-steps')) : undefined;
    const r = runSoftspace(mod, { entry: value('--entry'), args: progArgs, input, maxSteps, rewind: !flag('--no-rewind') });
    if (flag('--json')) io.out(`${JSON.stringify(r, jsonReplacer, 2)}\n`);
    else {
      if (r.output.length) io.out(r.output);
      if (r.end.kind === 'return' && r.entry !== 'main' && r.end.bits) io.out(`${r.end.signed}\n`);
      io.err(`${formatLedger(r)}\n`);
    }
    if (r.ledger.rewind.done && !r.ledger.rewind.exact) return 1;
    if (r.end.kind === 'trap') {
      if (!flag('--json')) io.err(`trap: ${r.end.reason}\n`);
      return 134;
    }
    if (r.end.kind === 'syscon') return sysconStatus(r.end.value);
    return r.entry === 'main' && r.end.bits ? Number(r.end.value & 0xffn) : 0;
  } catch (e) {
    if (e instanceof SourceError || e instanceof SyntaxError || e instanceof LinkError) {
      io.err(`aq softspace: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
}

// ── stage B: RV32IM machine code under the word law ─────────────────────────

const RV32_FLAGS = [
  '--target=riscv32-unknown-elf', '-march=rv32im', '-mabi=ilp32', '-ffreestanding', '-fno-builtin', '-nostdlib',
  '-fno-common', '-mno-relax',
];

/** The headers of the small C library (stdio.h, string.h, stdlib.h) for RV32 programs. */
export function libcIncludeDir(): string {
  return join(runtimeIncludeDir(), 'libc');
}

const LIBC_SOURCES = ['softspace_libc.c', 'softspace_float.c', 'softspace_math.c'];
const libcCache = new Map<string, { name: string; bytes: Uint8Array; library: true }[]>();
/**
 * runtime/softspace/libc compiled once per compiler: printf, string and memory functions,
 * malloc, exit, 64-bit division (softspace_libc.c), and IEEE float and double arithmetic in
 * integer code (softspace_float.c). All weak. Compiled one section per function and linked as a
 * library, so a program carries only the functions it reaches.
 */
export function libcObjects(clang: string): { name: string; bytes: Uint8Array; library: true }[] {
  if (egressOn()) return libcObjectsSealed(clang);
  const hit = libcCache.get(clang);
  if (hit) return hit;
  const dir = mkdtempSync(join(tmpdir(), 'aq-libc-'));
  try {
    const objs = LIBC_SOURCES.map((src) => {
      const out = join(dir, src.replace(/\.c$/, '.o'));
      const r = spawnSync(clang, [...RV32_FLAGS, '-O2', '-ffunction-sections', '-fdata-sections', '-isystem', libcIncludeDir(), '-c', join(libcIncludeDir(), src), '-o', out], { encoding: 'utf8', timeout: 120_000 });
      if (r.status !== 0) throw new SourceError(`the softspace C library (${src}) did not compile\n${(r.stderr || r.error?.message || '').trim()}`);
      return { name: src.replace(/\.c$/, '.o'), bytes: new Uint8Array(readFileSync(out)), library: true as const };
    });
    libcCache.set(clang, objs);
    return objs;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Source files → RV32 ELF objects (C and C++ through clang; .o files as they are). */
export function compileToRv32Objects(files: readonly string[], opts: { opt?: string; toolchain?: Toolchain; libc?: boolean } = {}): LinkObject[] {
  if (egressOn()) return compileToRv32ObjectsSealed(files, opts);
  const objs = compileEachToRv32(files, opts);
  // the small C library, weak, so a program's own definitions win (needs a compiler; skipped for .o-only input without one)
  const clang = (opts.toolchain ?? findToolchain()).clang;
  if (opts.libc !== false && clang) objs.push(...libcObjects(clang));
  return objs;
}

function compileEachToRv32(files: readonly string[], opts: { opt?: string; toolchain?: Toolchain }): LinkObject[] {
  return files.map((file) => {
    const ext = extname(file).toLowerCase();
    if (ext === '.o') return { name: file, bytes: new Uint8Array(readFileSync(file)) };
    if (ext === '.rs') throw new SourceError(`${file}: this rustc has no riscv32 core library; use the native format (without --isa rv32)`);
    if (!['.c', '.cpp', '.cc', '.cxx'].includes(ext)) throw new SourceError(`${file}: expected .c, .cpp or .o for --isa rv32`);
    const tc = opts.toolchain ?? findToolchain();
    if (!tc.clang) throw new SourceError('no clang that targets riscv32 was found (Apple clang does not). Install LLVM or set AQ_CLANG.');
    const dir = mkdtempSync(join(tmpdir(), 'aq-rv32-'));
    try {
      const out = join(dir, 'out.o');
      const cxx = ext !== '.c';
      const r = spawnSync(tc.clang, [
        ...RV32_FLAGS, `-${opts.opt ?? 'O1'}`, ...(cxx ? ['-x', 'c++', '-std=c++17', '-fno-exceptions', '-fno-rtti'] : []),
        '-I', runtimeIncludeDir(), '-isystem', libcIncludeDir(), '-c', file, '-o', out,
      ], { encoding: 'utf8' });
      if (r.status !== 0) throw new SourceError(`${file}: the compiler failed\n${(r.stderr || r.error?.message || '').trim()}`);
      return { name: file, bytes: new Uint8Array(readFileSync(out)) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

/** The engine's runtime folder (holding runtime/src and runtime/kernels). */
function runtimeDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const c of [resolve(here, '../runtime'), resolve(here, '../../runtime')]) if (existsSync(join(c, 'src/memory.ts'))) return c;
  throw new Error('engine runtime folder not found');
}

/** computer's ParticleMemory (Pass D codec, 'reversible-log') sized for `bytes` of RAM. */
export async function createParticleLawMemory(bytes: number): Promise<ParticleLawMemory> {
  const dir = runtimeDir();
  const { ParticleMemory } = await import(pathToFileURL(join(dir, 'src/memory.ts')).href);
  const G = await import(pathToFileURL(join(dir, 'kernels/ts/geometry_runtime.mjs')).href);
  const geom = G.loadFixturesFromDir(join(dir, 'fixtures/geometry'));
  const codec = G.createPassDWordCodec(geom.passD, { mode: 'coordinate' });
  const addrBits = Math.max(10, Math.ceil(Math.log2(Math.max(4, bytes) / 4)));
  return new ParticleLawMemory(new ParticleMemory({ codec, addrBits, erasureMode: 'reversible-log' }), bytes);
}

export interface Rv32RunOptions {
  readonly entry?: string;
  readonly args?: readonly string[];
  readonly input?: Uint8Array;
  readonly maxSteps?: number;
  /** 'particle' (computer's ParticleMemory, the default) or 'map' (a host map). */
  readonly memory?: 'particle' | 'map';
  readonly rewind?: boolean;
  /** 'necessary' (default): record only what the state after a step does not hold; 'full': the earlier scheme. */
  readonly history?: 'necessary' | 'full';
  /**
   * Run the program nested: rv32_nest.c (an RV32IM machine in C) runs under the word law and
   * runs the program, given on its input tape. Its result, output and faults are the program's.
   */
  readonly nested?: boolean;
}

export interface Rv32Ledger {
  readonly law: string;
  readonly assumedPrimitives: readonly string[];
  readonly memory: string;
  readonly instructions: number;
  readonly lifts: number;
  readonly nominalLifts: number;
  readonly exchanges: number;
  readonly transfers: number;
  readonly peakHistoryEntries: number;
  readonly peakHistoryBits: number;
  /** 'necessary' or 'full' */
  readonly history: string;
  /** the peak history bits by what they record: values (the memory's log included), tags, places, control, device input */
  readonly historyBits: HistoryBits;
  /** steps that recorded a value in full */
  readonly fullValueSteps: number;
  /** where the registers, pc, history and tapes live, and how often they were read and written there */
  readonly state: { readonly where: string; readonly reads?: number; readonly writes?: number };
  readonly outputBytes: number;
  readonly inputBytesRead: number;
  readonly link: RunLinkSummary;
  readonly imageBytes: number;
  readonly forwardMs: number;
  readonly rewind: { readonly done: boolean; readonly exact: boolean; readonly steps: number; readonly ms: number };
  /** for a nested run: the program's own instruction count and the machine that ran it */
  readonly nested?: { readonly machine: string; readonly programInstructions: number; readonly headerBytes: number };
}

export interface Rv32RunResult {
  readonly entry: string;
  readonly end: { readonly kind: 'return'; readonly value: number; readonly signed: number } | { readonly kind: 'syscon'; readonly value: bigint } | { readonly kind: 'trap'; readonly reason: string };
  readonly output: Uint8Array;
  readonly ledger: Rv32Ledger;
}

const RV32_STACK = 0x80008000;
/** the window a program addresses (the stack's top page included) */
const RV32_WINDOW = RV32_STACK + 0x1000 - RV32_RAM_BASE;
/** the window rv32_nest.c runs in: its own code and stack around a copy of RV32_WINDOW */
const NEST_WINDOW = 0x20000;
const NEST_FAULTS: Record<number, string> = {
  1: 'illegal instruction', 2: 'no memory to fetch from', 3: 'load outside memory', 4: 'store outside memory',
  5: 'access overlaps a device register', 6: 'store overwrites the instruction being executed', 7: 'jump to unaligned address',
  8: 'step limit reached', 9: 'load from syscon is not supported', 10: 'store to the UART line status register is not supported', 11: 'malformed nest header',
};

export function nestSourceFile(): string {
  return join(dirname(libcIncludeDir()), 'nest', 'rv32_nest.c');
}

/** What a run reports about its link (the native linker, src/softspaceLink.ts). */
export interface RunLinkSummary {
  readonly linker: string;
  readonly sections: number;
  readonly relocatedFields: number;
  readonly patchedCarriers: number;
  readonly logicalBytes: { readonly read: number; readonly written: number };
  readonly carrierBytes: { readonly read: number; readonly written: number };
  readonly ms: number;
}

/** Link in vaults, then read the linked image out through the boundary ring. */
function linkForRun(objects: readonly LinkObject[]) {
  const t0 = performance.now();
  const link = linkInVaults(objects, { base: RV32_RAM_BASE });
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

/** Link the objects and run `entry` under the RV32 word law; returns its result, output and ledger. */
/** A program's start: the memory segments and registers a run begins from. */
interface Rv32Start {
  readonly segments: { addr: number; bytes: Uint8Array }[];
  readonly pc: number;
  readonly halt: number;
  readonly x: Uint32Array;
}

function startOf(linked: ReturnType<typeof linkForRun>, entry: string, args: readonly string[], window: number): Rv32Start {
  const at = linked.symbols.get(entry);
  if (at === undefined) throw new RangeError(`no symbol ${entry} in the program (it has: ${[...linked.symbols.keys()].filter((k) => !k.startsWith('.')).sort().join(', ')})`);
  const stack = (RV32_RAM_BASE + window - 0x1000) >>> 0;
  const halt = ((RV32_RAM_BASE + linked.image.length + 15) & ~15) >>> 0;
  if (halt + 4 > stack - 0x1000) throw new RangeError('the program image reaches the stack');
  const segments = [{ addr: RV32_RAM_BASE, bytes: linked.image }, { addr: halt, bytes: new Uint8Array([0x6f, 0, 0, 0]) }]; // j . : where the entry function returns to
  const x = new Uint32Array(32);
  x[1] = halt;
  x[2] = stack;
  if (entry === 'main') {
    // argc, argv: the strings and the pointer array above the stack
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
  return { segments, pc: at, halt, x };
}

/** The nest header: "NEST", step limit, halt, segments, pc, x1..x31 (little-endian words). */
function nestHeader(s: Rv32Start, limit: number): Uint8Array {
  const parts: number[] = [...new TextEncoder().encode('NEST')];
  const w = (v: number) => parts.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  w(limit);
  w(s.halt);
  // only the nonzero runs: the nest's memory starts blank (a gap of 16 or more zero bytes splits a run)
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

const nestCache = new Map<string, LinkObject[]>();
function nestObjects(): LinkObject[] {
  const clang = findToolchain().clang;
  if (!clang) throw new SourceError('a nested run needs a clang that targets riscv32 (it compiles rv32_nest.c)');
  const hit = nestCache.get(clang);
  if (hit) return hit;
  const objs = compileToRv32Objects([nestSourceFile()], { opt: 'O2' });
  nestCache.set(clang, objs);
  return objs;
}

export async function runRv32Objects(objects: readonly LinkObject[], opts: Rv32RunOptions = {}): Promise<Rv32RunResult> {
  if (egressOn()) return runRv32ObjectsSealed(objects, opts);
  const linked = linkForRun(objects);
  const entry = opts.entry ?? 'main';
  const program = startOf(linked, entry, opts.args ?? [], RV32_WINDOW);
  if (opts.nested) return runNested(linked, entry, program, opts);
  const mem: LawMemory = opts.memory === 'map' ? new MapMemory() : await createParticleLawMemory(RV32_WINDOW);
  for (const g of program.segments) mem.writeImage(g.addr, g.bytes);
  const halt = program.halt;
  const law = new Rv32WordLaw(mem, { pc: program.pc, input: opts.input, maxSteps: opts.maxSteps, history: opts.history, code: linked.codeRange });
  for (let r = 1; r < 32; r++) if (program.x[r]) law.x[r] = program.x[r];
  const start = JSON.stringify(law.snapshot());
  const t0 = performance.now();
  const r = law.run((pc) => pc === halt);
  const forwardMs = performance.now() - t0;
  const end: Rv32RunResult['end'] =
    r.end === 'fault' ? { kind: 'trap', reason: r.reason }
      : r.end === 'syscon' ? { kind: 'syscon', value: BigInt(law.syscon!) }
        : { kind: 'return', value: law.x[10], signed: law.x[10] | 0 };
  const output = Uint8Array.from(law.output);
  const st = { ...law.stats };
  const inputBytesRead = law.inPos;
  let rewind = { done: false, exact: false, steps: 0, ms: 0 };
  if (opts.rewind !== false) {
    const t1 = performance.now();
    law.rewind();
    rewind = { done: true, exact: JSON.stringify(law.snapshot()) === start && law.historyLength === 0, steps: st.instructions, ms: performance.now() - t1 };
  }
  return {
    entry, end, output,
    ledger: {
      law: 'rv32 word law (engine/src/rv32WordLaw.ts): RV32IM from memory, one instruction per step, lift circuits',
      assumedPrimitives: [`exchange by address: ${mem.readCost}`],
      memory: mem.name,
      instructions: st.instructions, lifts: st.lifts, nominalLifts: st.nominalLifts, exchanges: st.exchanges, transfers: st.transfers,
      peakHistoryEntries: st.peakHistoryEntries, peakHistoryBits: st.peakHistoryBits,
      history: law.history, historyBits: { ...st.peakBits }, fullValueSteps: st.fullValueSteps,
      state: mem instanceof ParticleLawMemory ? { where: law.core.where, reads: mem.coreAccess.reads, writes: mem.coreAccess.writes } : { where: law.core.where },
      outputBytes: output.length, inputBytesRead, link: linked.link, imageBytes: linked.image.length, forwardMs, rewind,
    },
  };
}

/**
 * The program runs inside rv32_nest.c, which runs under the word law: the nest's machine is
 * the program's machine. The header goes on the nest's input tape before the program's own
 * input. The program's instruction count is the nest's `nest_steps`, read at the boundary.
 */
async function runNested(linked: ReturnType<typeof linkForRun>, entry: string, program: Rv32Start, opts: Rv32RunOptions): Promise<Rv32RunResult> {
  const limit = opts.maxSteps ?? 50_000_000;
  const header = nestHeader(program, limit);
  const input = new Uint8Array(header.length + (opts.input?.length ?? 0));
  input.set(header);
  if (opts.input) input.set(opts.input, header.length);
  const nest = linkForRun(nestObjects());
  const host = startOf(nest, 'main', [], NEST_WINDOW);
  const mem: LawMemory = opts.memory === 'map' ? new MapMemory() : await createParticleLawMemory(NEST_WINDOW);
  for (const g of host.segments) mem.writeImage(g.addr, g.bytes);
  const law = new Rv32WordLaw(mem, { pc: host.pc, input, maxSteps: 2_000_000_000, history: opts.history, code: nest.codeRange });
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
  const output = law.outputBytes();
  const stepsAt = nest.symbols.get('nest_steps');
  const programInstructions = stepsAt === undefined ? -1 : mem.load(stepsAt, 4);
  const st = { ...law.stats };
  const inputBytesRead = Math.max(0, law.inPos - header.length);
  let rewind = { done: false, exact: false, steps: 0, ms: 0 };
  if (opts.rewind !== false) {
    const t1 = performance.now();
    law.rewind();
    rewind = { done: true, exact: JSON.stringify(law.snapshot()) === start && law.historyLength === 0, steps: st.instructions, ms: performance.now() - t1 };
  }
  return {
    entry, end, output,
    ledger: {
      law: 'rv32 word law (engine/src/rv32WordLaw.ts) running rv32_nest.c, which runs the program',
      assumedPrimitives: [`exchange by address: ${mem.readCost}`],
      memory: mem.name,
      instructions: st.instructions, lifts: st.lifts, nominalLifts: st.nominalLifts, exchanges: st.exchanges, transfers: st.transfers,
      peakHistoryEntries: st.peakHistoryEntries, peakHistoryBits: st.peakHistoryBits,
      history: law.history, historyBits: { ...st.peakBits }, fullValueSteps: st.fullValueSteps,
      state: mem instanceof ParticleLawMemory ? { where: law.core.where, reads: mem.coreAccess.reads, writes: mem.coreAccess.writes } : { where: law.core.where },
      outputBytes: output.length, inputBytesRead, link: linked.link, imageBytes: linked.image.length, forwardMs, rewind,
      nested: { machine: 'runtime/softspace/nest/rv32_nest.c', programInstructions, headerBytes: header.length },
    },
  };
}

export function formatRv32Ledger(r: Rv32RunResult): string {
  const L = r.ledger;
  const n = Math.max(1, L.instructions);
  const endLine = r.end.kind === 'return' ? `returned ${r.end.signed}` : r.end.kind === 'syscon' ? `ended by syscon 0x${r.end.value.toString(16)}` : `trap: ${r.end.reason}`;
  return [
    `softspace run (rv32): ${r.entry} ${endLine}`,
    `  law                ${L.law}`,
    `  assumed primitive  ${L.assumedPrimitives.join('; ')}`,
    `  memory             ${L.memory}`,
    `  link               ${L.link.sections} sections in vaults, ${L.link.relocatedFields} fields by one patch (${L.link.patchedCarriers} carriers changed); ${L.link.logicalBytes.read + L.link.logicalBytes.written} logical bytes, ${L.link.carrierBytes.read + L.link.carrierBytes.written} carrier bytes moved; ${L.link.ms.toFixed(1)} ms`,
    `  instructions       ${L.instructions} (image ${L.imageBytes} bytes)`,
    `  lifts              ${L.lifts} measured in circuits (${(L.lifts / n).toFixed(1)} per instruction), plus ${L.nominalLifts} nominal (fetch, pc, moves: fixed counts)`,
    `  exchanges          ${L.exchanges}; ${L.transfers} non-sequential transfers`,
    `  peak history       ${L.peakHistoryBits} bits, the memory's log included (${(L.peakHistoryBits / n).toFixed(1)} bits per instruction); ${L.peakHistoryEntries} register and transfer entries`,
    `  UART               ${L.outputBytes} bytes out, ${L.inputBytesRead} bytes in`,
    `  time               ${L.forwardMs.toFixed(1)} ms forward` + (L.rewind.done ? `, ${L.rewind.ms.toFixed(1)} ms back` : ''),
    ...(L.nested ? [`  nested             the program ran ${L.nested.programInstructions} instructions inside ${L.nested.machine}; the counts above are the nest's`] : []),
    `  rewind             ${L.rewind.done ? (L.rewind.exact ? `exact: ${L.rewind.steps} instructions back to the start state` : 'state_mismatch: the start state was not restored') : 'not run'}`,
  ].join('\n');
}

/** `aq run --rv32-hex ... --law word`: hex words at physAddr, run under the RV32 word law, then rewound. */
export async function runRv32HexUnderLaw(hexWords: string, opts: { physAddr?: number; maxInstructions?: number; memory?: 'particle' | 'map' } = {}) {
  const tokens = hexWords.trim().split(/[\s,]+/).filter(Boolean);
  if (!tokens.length) throw new RangeError('--rv32-hex needs words');
  const words = tokens.map((t, i) => {
    const s = t.replace(/^0x/i, '');
    if (!/^[0-9a-f]{1,8}$/i.test(s)) throw new RangeError(`invalid 32-bit hex word at index ${i}: "${t}"`);
    return parseInt(s, 16) >>> 0;
  });
  const at = (opts.physAddr ?? RV32_RAM_BASE) >>> 0;
  const mem: LawMemory = opts.memory === 'map' ? new MapMemory() : await createParticleLawMemory(Math.max(0x10000, at - RV32_RAM_BASE + 4 * words.length + 0x1000));
  mem.writeImage(at, new Uint8Array(new Uint32Array(words).buffer));
  const law = new Rv32WordLaw(mem, { pc: at, maxSteps: opts.maxInstructions ?? words.length, code: { lo: at, hi: at + 4 * words.length } });
  const start = JSON.stringify(law.snapshot());
  const t0 = performance.now();
  let fault: string | null = null;
  try {
    while (!law.stopped && law.stats.instructions < (opts.maxInstructions ?? words.length)) law.step();
  } catch (e) {
    if (!(e instanceof Rv32Fault)) throw e;
    fault = e.message;
  }
  const elapsedMs = performance.now() - t0;
  const snapshot = { pc: law.pc, x: Array.from(law.x) };
  const st = { ...law.stats };
  const uart = new TextDecoder().decode(Uint8Array.from(law.output));
  const syscon = law.syscon;
  law.rewind();
  return {
    kind: 'rv32-hex', law: 'rv32 word law', memory: mem.name, entryPc: at, wordCount: words.length, instructions: st.instructions,
    elapsedMs: Number(elapsedMs.toFixed(3)), uartOutput: uart, sysconWritten: syscon !== null, sysconVal: syscon ?? 0, fault, snapshot,
    ledger: { lifts: st.lifts, nominalLifts: st.nominalLifts, exchanges: st.exchanges, transfers: st.transfers, peakHistoryEntries: st.peakHistoryEntries, peakHistoryBits: st.peakHistoryBits, readCost: mem.readCost },
    rewind: { exact: JSON.stringify(law.snapshot()) === start },
  };
}

// ── a C program as a stage of the aq compile pipeline ───────────────────────

/** Limits for a program stage: a request may come over REST or MCP. */
export const PROGRAM_STAGE_LIMITS = {
  maxElements: 4096,
  maxStepsPerElement: 100_000_000,
  defaultStepsPerElement: 1_000_000,
  maxSourceBytes: 256 * 1024,
  maxFiles: 16,
  /** The RAM window the program sees: image, data and stack below 0x80009000. */
  ramBytes: RV32_STACK + 0x1000 - RV32_RAM_BASE,
} as const;

export interface ProgramSourceFile {
  readonly name: string;
  readonly source: string;
}

/**
 * Check a program stage's file names and sizes before anything runs. What the compiler may
 * read is checked by compileRv32Sources from what the compiler reports opening.
 */
export function checkProgramSources(files: readonly ProgramSourceFile[]): void {
  if (!Array.isArray(files) || files.length === 0) throw new SourceError('a program stage needs source text (source, or files: [{ name, source }])');
  if (files.length > PROGRAM_STAGE_LIMITS.maxFiles) throw new SourceError(`at most ${PROGRAM_STAGE_LIMITS.maxFiles} files in a program stage`);
  let total = 0;
  const names = new Set<string>();
  for (const f of files) {
    if (!f || typeof f.name !== 'string' || typeof f.source !== 'string') throw new SourceError('each file is { name, source } with string values');
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\.(c|h|cpp|cc|cxx|hpp)$/.test(f.name)) throw new SourceError(`file name "${f.name}": a plain name ending in .c, .h, .cpp, .cc, .cxx or .hpp`);
    if (names.has(f.name)) throw new SourceError(`file name "${f.name}" is given twice`);
    names.add(f.name);
    total += f.source.length;
  }
  if (total > PROGRAM_STAGE_LIMITS.maxSourceBytes) throw new SourceError(`program sources are ${total} bytes; the limit is ${PROGRAM_STAGE_LIMITS.maxSourceBytes}`);
}

/** Bounds on each compiler process a program stage starts. */
const STAGE_COMPILER = { timeout: 30_000, maxBuffer: 4 * 1024 * 1024, killSignal: 'SIGKILL' as const };

/** Paths from a make-style dependency file written with -MT x. */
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

const realDir = (d: string) => {
  try {
    return realpathSync(d);
  } catch {
    return null;
  }
};

/**
 * Compile a program stage's source text (not files on disk) to RV32 objects. The source comes
 * from a request, so what the compiler may read is checked by what the compiler reports, not
 * by reading the text (which the compiler reads only after line splicing, comment removal
 * and digraphs):
 * 1. a preprocessing pass lists every file it opened (-M, its messages discarded); any file
 *    outside the stage's own folder, softspace.h's folder and the compiler's freestanding
 *    headers refuses the stage, naming the path only;
 * 2. GNU inline assembly is off (-fno-gnu-inline-asm), and the LLVM IR is refused if it holds
 *    any asm (module asm or an asm call), so .incbin and .include cannot run;
 * 3. the object is built from that checked IR, and the IR pass's own file list must equal the
 *    checked list;
 * 4. each compiler process has a time and an output limit.
 * What stays open: __has_include and __has_embed can tell whether a host path exists (the
 * answer changes how the program compiles), and a source that names a device file or a pipe
 * makes the compiler read until the time limit kills it (a resource cost; nothing comes back).
 * Only a sandbox around the compiler closes these.
 */
export function compileRv32Sources(files: readonly ProgramSourceFile[], opts: { opt?: string; toolchain?: Toolchain } = {}): LinkObject[] {
  if (egressOn() && !isSealedStage(files)) return compileRv32SourcesSealed(files, opts);
  checkProgramSources(files);
  const tc = opts.toolchain ?? findToolchain();
  if (!tc.clang) throw new SourceError('no clang that targets riscv32 was found (Apple clang does not), so the program stage cannot be compiled. Install LLVM or set AQ_CLANG.');
  const clang = tc.clang;
  const dir = mkdtempSync(join(tmpdir(), 'aq-stage-'));
  try {
    for (const f of files) writeFileSync(join(dir, f.name), f.source);
    const units = files.filter((f) => !/\.(h|hpp)$/.test(f.name));
    if (!units.length) throw new SourceError('a program stage needs at least one .c or .cpp file');
    const res = spawnSync(clang, ['-print-resource-dir'], { encoding: 'utf8', ...STAGE_COMPILER });
    const allowed = [realDir(dir), realDir(runtimeIncludeDir()), res.status === 0 ? realDir(join(res.stdout.trim(), 'include')) : null].filter((d): d is string => !!d);
    const inside = (p: string) => {
      const r = realDir(isAbsolute(p) ? p : join(dir, p));
      return r !== null && allowed.some((a) => r.startsWith(a + sep));
    };
    const compiled = units.map((u) => {
      const cxx = !u.name.endsWith('.c');
      const lang = cxx ? ['-x', 'c++', '-std=c++17', '-fno-exceptions', '-fno-rtti'] : ['-std=gnu17'];
      const base = [...RV32_FLAGS, ...lang, '-fno-gnu-inline-asm', '-I', runtimeIncludeDir(), '-isystem', libcIncludeDir()];
      // 1. what the preprocessor opens
      const dep = spawnSync(clang, [...base, '-E', '-M', '-MT', 'x', '-MF', 'deps.d', '-o', '/dev/null', u.name], { cwd: dir, stdio: 'ignore', ...STAGE_COMPILER });
      if (dep.status !== 0) throw new SourceError(`${u.name}: the source could not be preprocessed (a missing include, an #error, or the time limit); preprocessor messages are not returned for program stages`);
      const checked = parseDepFile(readFileSync(join(dir, 'deps.d'), 'utf8'));
      for (const path of checked) {
        if (!inside(path)) throw new SourceError(`${u.name}: a program stage may read only its own files, softspace.h and the compiler's freestanding headers; refused: ${path}`);
      }
      // 2. LLVM IR without any assembly
      const llPath = join(dir, `${u.name}.ll`);
      const ir = spawnSync(clang, [...base, `-${opts.opt ?? 'O1'}`, '-MD', '-MT', 'x', '-MF', 'deps2.d', '-S', '-emit-llvm', '-o', llPath, u.name], { cwd: dir, encoding: 'utf8', ...STAGE_COMPILER });
      if (ir.status !== 0) {
        const msg = (ir.stderr || ir.error?.message || '').trim();
        throw new SourceError(`${u.name}: the compiler failed\n${msg.length > 4000 ? `${msg.slice(0, 4000)}\n…` : msg}`);
      }
      // the files compiled are the files checked
      const compiled = parseDepFile(readFileSync(join(dir, 'deps2.d'), 'utf8'));
      if (compiled.length !== checked.length || compiled.some((f, k) => f !== checked[k])) {
        throw new SourceError(`${u.name}: the compiling pass read a different set of files from the checked pass; refused`);
      }
      const llText = readFileSync(llPath, 'utf8');
      if (/^module asm /m.test(llText) || /\basm\s+(?:sideeffect\s+|alignstack\s+|inteldialect\s+|unwind\s+)*"/.test(llText)) {
        throw new SourceError(`${u.name}: assembly is not accepted in a program stage`);
      }
      // 3. the object, from the checked IR
      const objPath = join(dir, `${u.name}.o`);
      const obj = spawnSync(clang, [...RV32_FLAGS, `-${opts.opt ?? 'O1'}`, '-c', '-o', objPath, llPath], { cwd: dir, encoding: 'utf8', ...STAGE_COMPILER });
      if (obj.status !== 0) throw new SourceError(`${u.name}: the object could not be built from its IR (${obj.error?.message ?? `status ${obj.status}`})`);
      return { name: u.name, bytes: new Uint8Array(readFileSync(objPath)) };
    });
    return [...compiled, ...libcObjects(clang)];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface Rv32BatchResult {
  readonly entry: string;
  /** a0 after entry(word, index) returned, per element. */
  readonly values: Uint32Array;
  /** UART bytes per element. */
  readonly outputs: readonly Uint8Array[];
  readonly ledger: {
    readonly law: string;
    readonly assumedPrimitives: readonly string[];
    readonly memory: string;
    readonly elements: number;
    readonly link: RunLinkSummary;
    readonly imageBytes: number;
    readonly instructions: number;
    readonly lifts: number;
    readonly nominalLifts: number;
    readonly exchanges: number;
    readonly peakHistoryBits: number;
    readonly outputBytes: number;
    readonly forwardMs: number;
    readonly rewindMs: number;
    /** Every element rewound to the same start state (memory included) before the next one ran. */
    readonly rewindExact: boolean;
    /** Under the native law: each element's result left under its own HWM1 frame; the seal's instructions are kept apart. */
    readonly egress?: { readonly frames: number; readonly frameBytes: number; readonly verified: boolean; readonly instructions: number; readonly processMs: number };
  };
}

/**
 * Run entry(word, index) under the RV32 word law for each word, on one memory: each element
 * runs, its result is read, and the run is rewound exactly, so every element starts from the
 * same state. A fault, a syscon write or a step limit in any element fails the batch.
 */
/** The law's state with the two argument registers masked: every element must start (and end) here. */
const stateKey = (law: Rv32WordLaw) => {
  const s = law.snapshot();
  return JSON.stringify({ ...s, x: s.x.map((v, r) => (r === 10 || r === 11 ? 0 : v)) });
};

export async function runRv32Batch(
  objects: readonly LinkObject[],
  words: ArrayLike<number>,
  opts: { entry: string; maxSteps?: number; memory?: 'particle' | 'map' },
): Promise<Rv32BatchResult> {
  if (egressOn()) return runRv32BatchSealed(objects, words, opts);
  const n = words.length;
  if (n > PROGRAM_STAGE_LIMITS.maxElements) throw new RangeError(`a program stage runs at most ${PROGRAM_STAGE_LIMITS.maxElements} elements (got ${n})`);
  const maxSteps = opts.maxSteps ?? PROGRAM_STAGE_LIMITS.defaultStepsPerElement;
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > PROGRAM_STAGE_LIMITS.maxStepsPerElement) throw new RangeError(`maxSteps must be an integer in [1, ${PROGRAM_STAGE_LIMITS.maxStepsPerElement}]`);
  const linked = linkForRun(objects);
  const at = linked.symbols.get(opts.entry);
  if (at === undefined) throw new RangeError(`no function ${opts.entry} in the program (it has: ${[...linked.symbols.keys()].sort().join(', ')})`);
  const halt = ((RV32_RAM_BASE + linked.image.length + 15) & ~15) >>> 0;
  if (halt + 4 > RV32_STACK - 0x1000) throw new RangeError(`the program image (${linked.image.length} bytes) reaches the stack`);
  const mem: LawMemory = opts.memory === 'map' ? new MapMemory() : await createParticleLawMemory(PROGRAM_STAGE_LIMITS.ramBytes);
  mem.writeImage(RV32_RAM_BASE, linked.image);
  mem.writeImage(halt, new Uint8Array([0x6f, 0, 0, 0]));
  const values = new Uint32Array(n);
  const outputs: Uint8Array[] = [];
  let instructions = 0, lifts = 0, nominalLifts = 0, exchanges = 0, peakHistoryBits = 0, outputBytes = 0, forwardMs = 0, rewindMs = 0;
  let rewindExact = true;
  let start: string | null = null;
  const table = new Rv32CodeTable(mem, linked.codeRange.lo, linked.codeRange.hi);
  for (let i = 0; i < n; i++) {
    const law = new Rv32WordLaw(mem, { pc: at, maxSteps, code: table });
    law.x[1] = halt;
    law.x[2] = RV32_STACK;
    law.x[10] = words[i] >>> 0;
    law.x[11] = i;
    const s0 = stateKey(law);
    start ??= s0;
    if (s0 !== start) rewindExact = false;
    const t0 = performance.now();
    const r = law.run((pc) => pc === halt);
    forwardMs += performance.now() - t0;
    if (r.end === 'fault') throw new Rv32Fault(`element ${i} (word ${words[i] >>> 0}): ${r.reason}`);
    if (r.end === 'syscon') throw new Rv32Fault(`element ${i}: the program wrote syscon (0x${law.syscon!.toString(16)}); a stage function must return`);
    values[i] = law.x[10];
    outputs.push(Uint8Array.from(law.output));
    outputBytes += law.output.length;
    const st = law.stats;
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
      law: 'rv32 word law (engine/src/rv32WordLaw.ts): RV32IM from memory, one instruction per step, lift circuits',
      assumedPrimitives: [`exchange by address: ${mem.readCost}`],
      memory: mem.name, elements: n, link: linked.link, imageBytes: linked.image.length,
      instructions, lifts, nominalLifts, exchanges, peakHistoryBits, outputBytes,
      forwardMs: Number(forwardMs.toFixed(3)), rewindMs: Number(rewindMs.toFixed(3)), rewindExact,
    },
  };
}
