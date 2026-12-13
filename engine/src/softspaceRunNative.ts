// Authored by: @greebledmind
/**
 * softspaceRunNative: RV32 runs in the C11 softspace substrate (runtime/softspace/native/rv32_softspace.c),
 * the default law for `aq softspace run --isa rv32` on the egress path (src/softspaceRunEgress.ts).
 *
 * aquarius-ramblings canon v2: the substrate is native C11 code; the window is sealed in Pass-H at
 * rest (SsVault, include/softspace_universal_substrate.h) and the hot loop works on it in place;
 * rollback is a sparse undo log checked by memcmp; what leaves the host is one payload under one
 * HWM1 frame keyed for this run, which this side opens before it reads anything. The program's
 * own output, inside that payload, is its own chain of HWM1 frames (softspace_egress.c), opened as
 * before.
 *
 * The host program is built once per source text, compiler and Highwayman text, into the compile
 * cache, with the host's C compiler. A run is one process: the request on stdin, the frame on stdout.
 */
import type { CertifiedRegionPlan } from './certifiedRegionRun.ts';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { HIGHWAYMAN_C, newEgressKey, openEgress } from './highwayman.ts';
import { runtimeIncludeDir } from './softspaceRun.ts';

const CACHE = join(tmpdir(), 'aq-rv32-compile-cache');
const SHARD_RV32 = 0x52563332;

const engineRoot = () => resolve(runtimeIncludeDir(), '../..');
const computerRoot = () => resolve(engineRoot(), '..');
const sourceFile = () => join(runtimeIncludeDir(), 'native', 'rv32_softspace.c');
const substrateC = () => join(computerRoot(), 'native', 'softspace_universal_substrate.c');
const substrateH = () => join(computerRoot(), 'include', 'softspace_universal_substrate.h');

/** Whether this machine can build the substrate host (a C compiler and the substrate sources). */
export function nativeLawAvailable(): boolean {
  return !!hostCompiler() && existsSync(sourceFile()) && existsSync(substrateC()) && existsSync(substrateH());
}
function hostCompiler(): string | undefined {
  return [process.env.AQ_HOST_CC, '/usr/bin/cc', '/usr/bin/clang', '/usr/bin/gcc'].find((c) => !!c && existsSync(c));
}

let built: string | undefined;
/** The substrate host, built once into the cache (keyed by its sources, the Highwayman text and the compiler). */
export function nativeHost(): string {
  if (built) return built;
  const cc = hostCompiler();
  if (!cc) throw new Error('the native softspace law needs a host C compiler (set AQ_HOST_CC)');
  const h = createHash('sha256');
  const real = realpathSync(cc);
  const st = statSync(real);
  for (const part of [real, String(st.size), String(st.mtimeMs), HIGHWAYMAN_C, readFileSync(sourceFile()), readFileSync(substrateC()), readFileSync(substrateH())]) h.update(part);
  const id = h.digest('hex').slice(0, 24);
  const dir = join(CACHE, `rv32ss-${id}`);
  const bin = join(dir, 'rv32_softspace');
  if (!existsSync(bin)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'softspace_highwayman_native.h'), HIGHWAYMAN_C);
    const tmp = `${bin}.${process.pid}`;
    const r = spawnSync(cc, ['-O2', '-std=c11', '-I', dir, '-I', dirname(substrateH()), sourceFile(), substrateC(), '-lm', '-o', tmp], { encoding: 'utf8', timeout: 120_000 });
    if (r.status !== 0) throw new Error(`the native softspace law did not build\n${(r.stderr || r.error?.message || '').trim()}`);
    renameSync(tmp, bin);
  }
  return (built = bin);
}

export interface NativeRequest {
  readonly window: number;
  readonly segments: readonly { addr: number; bytes: Uint8Array }[];
  readonly pc: number;
  readonly halt: number;
  readonly x: Uint32Array;
  readonly input?: Uint8Array;
  readonly maxSteps: number;
  readonly rewind: boolean;
  /** addresses of words to read at the end, before the rewind */
  readonly probes?: readonly number[];
  /** the code the table of ways is read from at load */
  readonly code: { readonly lo: number; readonly hi: number };
  /** keep the inputs (the start window, SsVault epoch 1) instead of a history of steps: the contract final */
  readonly retain?: boolean;
  /** a translation of the image's code to load (src/softspaceRunTranslate.ts) */
  readonly translation?: string;
  /** run the same program again under the interpreter and compare (the translation's check) */
  readonly checkTranslation?: boolean;
  /** certified loop regions to install (src/certifiedRegionRun.ts) */
  readonly regions?: readonly CertifiedRegionPlan[];
  /** the egress commit's address: the run stops there once and keeps the program's own figures apart from the seal's */
  readonly mark?: number;
  /** a program stage: (a0, a1) for each element; each runs from the same start state (runNativeBatch) */
  readonly batch?: readonly (readonly [number, number])[];
}
export interface NativeResult {
  readonly end: { kind: 'return'; value: number } | { kind: 'syscon'; value: number } | { kind: 'trap'; reason: string };
  readonly instructions: number;
  readonly regions: readonly { head: number; jumps: number; skipped: number; products: number }[];
  readonly translated: { loaded: boolean; entries: number; steps: number; checked?: boolean };
  /** FNV-style hash of the window, the registers and pc at the end */
  readonly endStateHash: string;
  readonly output: Uint8Array;
  readonly inputBytesRead: number;
  readonly historyBits: { value: number; tag: number; place: number; control: number; device: number };
  readonly peakHistoryBits: number;
  readonly peakHistoryEntries: number;
  readonly fullValueSteps: number;
  readonly transfers: number;
  readonly rewind: { done: boolean; exact: boolean; ms: number; retained: boolean };
  readonly forwardMs: number;
  /** ms spent sealing the window into the vault and committing the end state */
  readonly sealMs: number;
  /** Particle16 carriers in the vault, and whether the end state was committed */
  readonly vaultCarriers: number;
  readonly committed: boolean;
  readonly probes: readonly number[];
  /** the host's own frame: what the receiving side opened */
  readonly frame: { readonly verified: true; readonly payloadBytes: number; readonly reason: string };
  readonly processMs: number;
  /** the program's own figures, up to its commit (present when the run reached the mark); the rest is the seal */
  readonly program?: { readonly instructions: number; readonly historyBits: { value: number; tag: number; place: number; control: number; device: number }; readonly peakHistoryBits: number; readonly peakHistoryEntries: number; readonly fullValueSteps: number; readonly transfers: number };
}

function request(q: NativeRequest, key: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  const words = (...v: number[]) => parts.push(new Uint8Array(new Uint32Array(v.map((n) => n >>> 0)).buffer));
  words(0x31585141, 1, q.window, Math.min(q.maxSteps, 0xffffffff), (q.rewind ? 1 : 0) | (q.retain ? 2 : 0) | (q.checkTranslation ? 4 : 0) | (q.batch ? 8 : 0));
  parts.push(key);
  words(q.segments.length);
  for (const s of q.segments) {
    words(s.addr, s.bytes.length);
    parts.push(s.bytes);
  }
  words(q.pc, q.halt, ...Array.from(q.x.subarray(1, 32)));
  const input = q.input ?? new Uint8Array(0);
  words(input.length);
  parts.push(input);
  const probes = q.probes ?? [];
  words(probes.length, ...probes);
  words(q.code.lo, q.code.hi);
  const rs = q.regions ?? [];
  words(rs.length);
  for (const g of rs) words(g.head, g.branch, g.counter, g.vars.length, ...g.vars, ...g.chi, ...g.chiInv, ...g.U.flat(), ...g.Uinv.flat());
  const tp = new TextEncoder().encode(q.translation ?? '');
  words(tp.length);
  parts.push(tp);
  words(q.mark ?? 0xffffffff);
  if (q.batch) words(q.batch.length, ...q.batch.flat());
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** One run in the substrate: the request in, one frame out, opened here before anything is read. */
export function runNative(q: NativeRequest): NativeResult {
  const bin = nativeHost();
  const key = newEgressKey();
  const t0 = performance.now();
  const req = request(q, key);
  // AQ_NATIVE_DUMP=<dir>: keep the request beside the host, for profiling the substrate alone
  if (process.env.AQ_NATIVE_DUMP) { mkdirSync(process.env.AQ_NATIVE_DUMP, { recursive: true }); writeFileSync(join(process.env.AQ_NATIVE_DUMP, 'request.bin'), req); writeFileSync(join(process.env.AQ_NATIVE_DUMP, 'host'), bin); }
  const r = spawnSync(bin, [], { input: req, maxBuffer: 1 << 30, timeout: 600_000 });
  const processMs = performance.now() - t0;
  if (r.status !== 0) throw new Error(`the native softspace law failed (status ${r.status}${r.signal ? `, ${r.signal}` : ''})`);
  const raw = new Uint8Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength);
  const o = openEgress(raw, { key, epoch: 1, chainPrev: 0n });
  if (!o.verified || !o.frame) throw new Error(`egress refused: the native law's frame: ${o.reason}`);
  if (o.frame.shard !== SHARD_RV32) throw new Error('egress refused: the frame is from another shard');
  const v = new DataView(o.payload.buffer, o.payload.byteOffset, o.payload.byteLength);
  let at = 0;
  const u32 = () => { const x = v.getUint32(at, true); at += 4; return x; };
  const u64 = () => { const x = Number(v.getBigUint64(at, true)); at += 8; return x; };
  const f64 = () => { const x = v.getFloat64(at, true); at += 8; return x; };
  if (u32() !== 0x31595141) throw new Error('egress refused: the native law\'s record is malformed');
  const kind = u32(), value = u32(), instructions = u64(), outLen = u32(), inputBytesRead = u32();
  const bv = u64(), bt = u64(), bp = u64(), bc = u64(), bd = u64(), peak = u64(), peakEntries = u64(), fullValueSteps = u64(), transfers = u64();
  const rw = u32(), rewound = rw >= 1, retained = rw === 2, exact = u32() === 1, committed = u32() === 1;
  const forwardMs = f64(), rewindMs = f64(), sealMs = f64();
  const vaultCarriers = u32();
  const probes: number[] = [];
  for (let n = u32(); n--;) probes.push(u32());
  const regions: NativeResult['regions'][number][] = [];
  for (let n = u32(); n--;) regions.push({ head: u32(), jumps: u64(), skipped: u64(), products: u64() });
  const translated = { loaded: u32() === 1, entries: u64(), steps: u64() };
  const endStateHash = v.getBigUint64(at, true).toString(16).padStart(16, '0'); at += 8;
  const txc = u32();
  const translatedChecked = txc === 0 ? undefined : txc === 1;
  const marked = u32() === 1;
  const mSteps = u64(), mbv = u64(), mbt = u64(), mbp = u64(), mbc = u64(), mbd = u64(), mPeak = u64(), mEntries = u64(), mFull = u64(), mTransfers = u64();
  const program = marked ? { instructions: mSteps, historyBits: { value: mbv, tag: mbt, place: mbp, control: mbc, device: mbd }, peakHistoryBits: mPeak, peakHistoryEntries: mEntries, fullValueSteps: mFull, transfers: mTransfers } : undefined;
  const rl = u32();
  const reason = new TextDecoder().decode(o.payload.subarray(at, at + rl));
  at += rl;
  const output = o.payload.slice(at, at + outLen);
  // the frame's q is the end (kind << 32 | value) and its p the instruction count: both must agree with the record
  if (o.frame.q !== ((BigInt(kind) << 32n) | BigInt(value)) || o.frame.p !== BigInt(instructions)) throw new Error('egress refused: the native law\'s frame does not agree with its record');
  const end: NativeResult['end'] = kind === 2 ? { kind: 'trap', reason } : kind === 1 ? { kind: 'syscon', value } : { kind: 'return', value };
  return {
    end, instructions, output, inputBytesRead, historyBits: { value: bv, tag: bt, place: bp, control: bc, device: bd }, peakHistoryBits: peak, peakHistoryEntries: peakEntries, fullValueSteps, transfers,
    rewind: { done: rewound, exact, ms: rewindMs, retained }, forwardMs, sealMs, vaultCarriers, committed, probes, regions, translated: { ...translated, checked: translatedChecked }, endStateHash,
    frame: { verified: true, payloadBytes: o.payloadBytes, reason: o.reason }, processMs,
    ...(program ? { program } : {}),
  };
}

/** One element of a program stage, as the substrate recorded it. */
export interface NativeBatchElement {
  readonly end: { kind: 'return'; value: number } | { kind: 'syscon'; value: number } | { kind: 'trap'; reason: string };
  /** all steps, the seal's included */
  readonly instructions: number;
  /** the program's own figures, up to its commit (present when the element reached the mark) */
  readonly program?: { readonly instructions: number; readonly historyBits: number; readonly peakHistoryBits: number };
  readonly historyBits: number;
  readonly peakHistoryBits: number;
  /** what the element wrote out: its payload and the program's frame */
  readonly output: Uint8Array;
  /** the element went back to the start state, memory included */
  readonly exact: boolean;
}
export interface NativeBatchResult {
  readonly elements: readonly NativeBatchElement[];
  readonly retained: boolean;
  readonly rewindExact: boolean;
  readonly translated: { readonly loaded: boolean; readonly steps: number };
  readonly forwardMs: number;
  readonly rewindMs: number;
  readonly sealMs: number;
  readonly processMs: number;
  readonly frame: { readonly verified: true; readonly payloadBytes: number; readonly reason: string };
}

/**
 * A program stage in one substrate process: the image is loaded once and every element runs from the
 * same start state. The records come back in order under the host's one frame, opened here first.
 */
export function runNativeBatch(q: NativeRequest & { readonly batch: readonly (readonly [number, number])[] }): NativeBatchResult {
  const bin = nativeHost();
  const key = newEgressKey();
  const t0 = performance.now();
  const r = spawnSync(bin, [], { input: request(q, key), maxBuffer: 1 << 30, timeout: 600_000 });
  const processMs = performance.now() - t0;
  if (r.status !== 0) throw new Error(`the native softspace law failed (status ${r.status}${r.signal ? `, ${r.signal}` : ''})`);
  const raw = new Uint8Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength);
  const o = openEgress(raw, { key, epoch: 1, chainPrev: 0n });
  if (!o.verified || !o.frame) throw new Error(`egress refused: the native law's frame: ${o.reason}`);
  if (o.frame.shard !== SHARD_RV32) throw new Error('egress refused: the frame is from another shard');
  const p = o.payload;
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
  let at = 0;
  const u32 = () => { const x = v.getUint32(at, true); at += 4; return x; };
  const u64 = () => { const x = Number(v.getBigUint64(at, true)); at += 8; return x; };
  const f64 = () => { const x = v.getFloat64(at, true); at += 8; return x; };
  if (u32() !== 0x31425141) throw new Error('egress refused: the native law\'s batch record is malformed');
  const n = u32();
  if (n !== q.batch.length) throw new Error('egress refused: the batch record is for another request');
  const elements: NativeBatchElement[] = [];
  let steps = 0;
  for (let i = 0; i < n; i++) {
    const kind = u32(), value = u32(), instructions = u64(), marked = u32() === 1, mSteps = u64(), mHist = u64(), mPeak = u64();
    const historyBits = u64(), peakHistoryBits = u64();
    const ol = u32();
    const output = p.slice(at, at + ol); at += ol;
    const rl = u32();
    const reason = new TextDecoder().decode(p.subarray(at, at + rl)); at += rl;
    const exact = u32() === 1;
    steps += instructions;
    const end: NativeBatchElement['end'] = kind === 2 ? { kind: 'trap', reason } : kind === 1 ? { kind: 'syscon', value } : { kind: 'return', value };
    elements.push({ end, instructions, historyBits, peakHistoryBits, output, exact, ...(marked ? { program: { instructions: mSteps, historyBits: mHist, peakHistoryBits: mPeak } } : {}) });
    if (kind === 2) break;
  }
  const retained = u32() === 2, rewindExact = u32() === 1, loaded = u32() === 1, txSteps = u64();
  const forwardMs = f64(), rewindMs = f64(), sealMs = f64();
  if (at !== p.length) throw new Error('egress refused: the batch record has bytes after its end');
  if (o.frame.q !== BigInt(n) || o.frame.p !== BigInt(steps)) throw new Error('egress refused: the native law\'s frame does not agree with its record');
  return { elements, retained, rewindExact, translated: { loaded, steps: txSteps }, forwardMs, rewindMs, sealMs, processMs, frame: { verified: true, payloadBytes: o.payloadBytes, reason: o.reason } };
}
