// Authored by: @greebledmind
/**
 * The Ars §65 intention compiler as a program that runs in softspace.
 *
 * `INTENTION_COMPILER_C` is `compile_intention` and exact execution over 𝕂 written in C with
 * rational coordinates in the paper's basis (1, a, b, ab, c, ac, bc, abc). It is compiled to
 * RV32IM, linked by the native linker and run under the RV32 word law on particle memory
 * (src/softspaceRun.ts). The program constructs the word, runs it and runs the inverse word. The
 * host only encodes the request and reads the answer.
 *
 * One run answers every request on its input tape. Writing out follows Highwayman
 * (aquarius-ramblings playbook §4; src/highwayman.ts): the program writes its answer words with
 * softspace_out, which under `aq` keeps them in the program's memory; at the end the run's egress
 * (runtime/softspace/libc/softspace_egress.c) writes them out as one payload under one 88-byte
 * HWM1 frame. No other byte leaves softspace. The host reads the answers only when that frame
 * verifies. An answer is: result words, then one count, the verdict, and the number of result words.
 */
import { K, Q } from './kField.ts';
import { arsCoordinates, fromArsCoordinates, type Generator, type Instruction } from './intention.ts';
import { compileRv32SourcesCached, runRv32Objects, type RunEgress, type Rv32RunResult } from './softspaceRun.ts';
import type { LinkObject } from './rv32Link.ts';

/** The generator numbers the C program uses. The first three are the basis factors a, b, c. */
export const GENERATOR_ORDER: readonly Generator[] = ['sqrt2', 'sqrt3', 'phi', '4/3', '3/2'];

/** C text: 32-bit rationals, the eight coordinates of 𝕂, the instructions, and reading and keeping results. No 64-bit arithmetic. */
export const FIELD_ARITHMETIC_C = String.raw`
/* compile_intention (Ars Hermetica 65) and exact execution over K = Q(sqrt2, sqrt3, sqrt5).
 * State: eight rationals, the coordinates in the basis (1, a, b, ab, c, ac, bc, abc) with
 * a = sqrt2, b = sqrt3, c = phi, c*c = c + 1. Index bits: a = 1, b = 2, c = 4. */
typedef unsigned u32;
typedef struct { int n, d; } rat;          /* lowest terms, d > 0 */
typedef struct { int op, g; rat q; } ins;  /* op 0: translate q; 1: scale by g; 2: inverse scale by g */

/* The number domain is 32-bit words. A product or sum outside it gives this request the answer
 * "outside the domain". The work goes on with the value 1, so every rational stays well formed
 * and the request is read to its end; its verdict is not used. */
#define INT_LOWEST (-2147483647 - 1)

static u32 gcd32(u32 a, u32 b) {
  while (b) { u32 t = a % b; a = b; b = t; }
  return a;
}
static u32 mag(int v) { return v < 0 ? 0u - (u32)v : (u32)v; }
static int mul32(int a, int b) {
  int r;
  if (__builtin_mul_overflow(a, b, &r) || r == INT_LOWEST) { outside_domain(); return 1; }
  return r;
}
static int add32(int a, int b) {
  int r;
  if (__builtin_add_overflow(a, b, &r) || r == INT_LOWEST) { outside_domain(); return 1; }
  return r;
}
static rat add(rat a, rat b) {
  rat r = { 0, 1 };
  if (a.n == 0) return b;              /* both are in lowest terms already */
  if (b.n == 0) return a;
  if (a.d == 1 && b.d == 1) { r.n = add32(a.n, b.n); return r; }
  int g = (int)gcd32((u32)a.d, (u32)b.d);
  int n = add32(mul32(a.n, b.d / g), mul32(b.n, a.d / g));
  int bd = b.d;
  if (n == 0) return r;
  if (g > 1) {
    /* gcd(n, a.d * b.d / g) = gcd(n, g) */
    int h = (int)gcd32((u32)g, mag(n) % (u32)g);
    if (h > 1) { n /= h; bd /= h; }
  }
  r.n = n;
  r.d = mul32(a.d / g, bd);
  return r;
}
/* a * n / d for d > 0 */
static rat mul(rat a, int n, int d) {
  rat r = { 0, 1 };
  if (a.n == 0 || n == 0) return r;
  if (d == 1 && a.d == 1) { r.n = mul32(a.n, n); return r; }
  int g1 = d == 1 ? 1 : (int)gcd32(mag(a.n), (u32)d);
  int g2 = a.d == 1 ? 1 : (int)gcd32(mag(n), (u32)a.d);
  r.n = mul32(a.n / g1, n / g2);
  r.d = mul32(a.d / g2, d / g1);
  return r;
}

static void times(rat *x, int n, int d) {
  for (int i = 0; i < 8; i++) x[i] = mul(x[i], n, d);
}
/* multiply by the basis factor g: 0 = a (a*a = 2), 1 = b (b*b = 3), 2 = c (c*c = c + 1) */
static void factor(rat *x, int g) {
  rat y[8];
  int bit = 1 << g;
  for (int i = 0; i < 8; i++) { y[i].n = 0; y[i].d = 1; }
  for (int i = 0; i < 8; i++) {
    if (x[i].n == 0) continue;
    if (!(i & bit)) y[i | bit] = add(y[i | bit], x[i]);
    else if (g == 2) { y[i] = add(y[i], x[i]); y[i ^ bit] = add(y[i ^ bit], x[i]); }
    else y[i ^ bit] = add(y[i ^ bit], mul(x[i], g == 0 ? 2 : 3, 1));
  }
  for (int i = 0; i < 8; i++) x[i] = y[i];
}
static void scale(rat *x, int g) {
  if (g == 3) times(x, 4, 3);
  else if (g == 4) times(x, 3, 2);
  else factor(x, g);
}
static void unscale(rat *x, int g) {
  if (g == 3) times(x, 3, 4);
  else if (g == 4) times(x, 2, 3);
  else if (g == 0) { factor(x, 0); times(x, 1, 2); }   /* 1/a = a/2 */
  else if (g == 1) { factor(x, 1); times(x, 1, 3); }   /* 1/b = b/3 */
  else {                                               /* 1/c = c - 1 */
    rat y[8];
    for (int i = 0; i < 8; i++) y[i] = x[i];
    factor(x, 2);
    for (int i = 0; i < 8; i++) x[i] = add(x[i], mul(y[i], -1, 1));
  }
}
static void apply(rat *x, const ins *w, int inverse) {
  if (w->op == 0) x[0] = add(x[0], inverse ? mul(w->q, -1, 1) : w->q);
  else if ((w->op == 1) != (inverse != 0)) scale(x, w->g);
  else unscale(x, w->g);
}

static rat read_rat(void) {
  int n = read_i32();
  int d = read_i32();
  if (d <= 0) { rat z = { 0, 1 }; refuse(4); return z; }
  if (d == 1 && n != INT_LOWEST) { rat r = { n, 1 }; return r; }   /* an integer is in lowest terms already */
  rat one = { 1, 1 };
  return mul(one, n, d);
}
/* An element on the tape: a mask of its coordinates that are not zero, then those coordinates. */
static void kread(rat *x) {
  int mask = read_i32();
  for (int i = 0; i < 8; i++) {
    if ((mask >> i) & 1) x[i] = read_rat();
    else { x[i].n = 0; x[i].d = 1; }
  }
}
/* keep a state for the payload: sixteen words */
static void put_state(const rat *x) {
  for (int i = 0; i < 8; i++) { put(x[i].n); put(x[i].d); }
}

`;

/**
 * C text for a program that answers requests of 32-bit words: every request on the tape, in one
 * run.
 *
 * The tape: the number of requests; then each request as its words and one end mark. A word is
 * one byte t < 254 for the value t - 16, or the byte 255 and then its four bytes. The end mark is
 * the byte 254.
 *
 * An answer, written with softspace_out: the result words, then one count, the verdict, and the
 * number of result words. Every word is written so that it can be read from the end: one byte
 * t < 255 for the value t - 16, or the four bytes of the word and then 255. A byte that leaves
 * softspace costs the run about 37 instructions (it is stored, digested and written), so most
 * words are one byte.
 *
 * A negative verdict means no verdict, and says why: -2 the work is outside the 32-bit domain of
 * softspace words; -3 the request is not well formed; -4 the request ended early; -5 a case
 * contradicts the claim. Nothing ends the run early: a request without a verdict is answered so,
 * the rest of it is passed over, and the next request is read.
 */
export const KERNEL_REQUEST_C = String.raw`
static int ENDED;      /* the end mark of this request was read */
static int NOANSWER;   /* 0, or why this request has no verdict */
static int ANS_Q, ANS_P, PUTS;
/* one word of an answer, readable from the end */
static void put_last(int v) {
  if ((unsigned)(v + 16) < 255u) { softspace_out(v + 16); return; }
  for (int k = 0; k < 4; k++) softspace_out((v >> (8 * k)) & 0xff);
  softspace_out(255);
}
/* one result word */
static void put(int v) {
  put_last(v);
  PUTS++;
}
static void answer(int q, int p) { ANS_Q = q; ANS_P = p; }
static void refuse(int code) { if (!NOANSWER) NOANSWER = -code; }
/* 32-bit words are the domain; work outside it has this answer */
static void outside_domain(void) { if (!NOANSWER) NOANSWER = -2; }
static int tape_word(void) {
  int t = softspace_in();
  if ((unsigned)t < 254u) return t - 16;
  if (t != 255) { ENDED = 1; refuse(4); return 0; }   /* the end mark, or the end of the tape */
  unsigned v = 0;
  for (int k = 0; k < 4; k++) v |= ((unsigned)softspace_in() & 0xffu) << (8 * k);
  return (int)v;
}
/* the next word of this request */
static int read_i32(void) {
  if (ENDED) { refuse(4); return 0; }
  return tape_word();
}
/* pass over what is left of this request, to its end mark; words left unread mean it was not well formed */
static void to_end_mark(void) {
  while (!ENDED) {
    int t = softspace_in();
    if (t < 0 || t == 254) { ENDED = 1; break; }
    if (t == 255) for (int k = 0; k < 4; k++) softspace_in();
    refuse(3);
  }
}
#define NEED(c) do { if (!(c)) { refuse(3); return; } } while (0)
#define ANSWER(q, p) do { answer(q, p); return; } while (0)
`;

/** The main function of a request program: `cases` are the case lines of the switch on a request's first word. */
export const kernelMain = (cases: string): string => `
static void request(int mode) {
  switch (mode) {
${cases}
    default: refuse(3); break;
  }
}
int main(void) {
  int n = tape_word();
  for (int k = 0; k < n; k++) {
    ENDED = 0; NOANSWER = 0; PUTS = 0; ANS_Q = -3; ANS_P = 0;
    request(read_i32());
    to_end_mark();
    int q = NOANSWER ? NOANSWER : ANS_Q;
    put_last(q < 0 ? 0 : ANS_P);
    put_last(q);
    put_last(PUTS);
  }
  softspace_exit(0);
}
`;

/** Shared C text of every field program: the runtime header, the request text, then the arithmetic. */
export const FIELD_PRELUDE_C = '#include "softspace.h"\n' + KERNEL_REQUEST_C + FIELD_ARITHMETIC_C;

/** Request modes of the §65 text: construct a word; run a given word. */
export const MODE_CONSTRUCT = 13;
export const MODE_RUN_WORD = 14;

/** C text after the shared text: a word of the family in memory, and the two §65 modes. */
export const WORD_MODES_C = String.raw`#define MAX_WORD 64
static ins word[MAX_WORD];
/* read a word: its length, then (op, n, d) for each instruction; -1 when it is not well formed */
static int read_word(void) {
  int count = read_i32();
  if (count < 0 || count > MAX_WORD) { refuse(3); return -1; }
  for (int k = 0; k < count; k++) {
    word[k].op = read_i32();
    rat q = read_rat();
    word[k].g = q.n;
    word[k].q = q;
    if (word[k].op < 0 || word[k].op > 2 || (word[k].op != 0 && (q.d != 1 || q.n < 0 || q.n > 4))) { refuse(3); return -1; }
  }
  return NOANSWER ? -1 : count;
}
/* result words: the word as (op, n, d) triples, the state after it, the state after its inverse */
static void run_and_report(rat *x, int count) {
  for (int k = 0; k < count; k++) {
    put(word[k].op);
    put(word[k].op == 0 ? word[k].q.n : word[k].g);
    put(word[k].op == 0 ? word[k].q.d : 1);
  }
  for (int k = 0; k < count; k++) apply(x, &word[k], 0);
  put_state(x);
  for (int k = count - 1; k >= 0; k--) apply(x, &word[k], 1);
  put_state(x);
  answer(1, count);
}
/* mode 13: the word V_7(q_7) o ... o V_0(q_0), V_i(q) = D_{b_i} T_q D_{b_i}^{-1}, from target - initial */
static void mode_construct(void) {
  rat x[8], target[8];
  int count = 0;
  kread(x);
  kread(target);
  if (NOANSWER) return;
  for (int i = 0; i < 8; i++) {
    rat q = add(target[i], mul(x[i], -1, 1));
    if (q.n == 0) continue;
    for (int g = 2; g >= 0; g--) if (i & (1 << g)) { word[count].op = 2; word[count].g = g; count++; }
    word[count].op = 0; word[count].g = 0; word[count].q = q; count++;
    for (int g = 0; g <= 2; g++) if (i & (1 << g)) { word[count].op = 1; word[count].g = g; count++; }
  }
  run_and_report(x, count);
}
/* mode 14: a given word */
static void mode_run_word(void) {
  rat x[8];
  kread(x);
  int count = read_word();
  if (count < 0) return;
  run_and_report(x, count);
}
`;

/** The §65 program: the shared text, the two modes, and the request loop. */
export const INTENTION_COMPILER_C = FIELD_PRELUDE_C + WORD_MODES_C + kernelMain(`    case ${MODE_CONSTRUCT}: mode_construct(); break;
    case ${MODE_RUN_WORD}: mode_run_word(); break;`);

/** One instruction per line: `t n/d`, `s <generator>`, `i <generator>`. */
export function formatWord(program: readonly Instruction[]): string {
  return program.map((i) => (i.op === 'translate' ? `t ${i.q.n}/${i.q.d}` : `${i.op === 'scale' ? 's' : 'i'} ${i.r}`)).join('\n');
}

export interface SoftspaceIntentionRun {
  readonly inDomain: true;
  /** The word the program wrote: constructed in softspace, or the given word read back. */
  readonly program: Instruction[];
  /** The state after the word. */
  readonly final: K;
  /** The state after the word and then its inverse word. */
  readonly returned: K;
  /** The run under the RV32 word law: result, output tape and ledger (memory backing, instructions, history, rewind). */
  readonly run: Rv32RunResult;
  /** What left softspace, as the run side opened it: one verified frame and the payload it binds. */
  readonly egress: RunEgress;
}

/** The answer when the work does not fit 32-bit words. It is a result, not an error. */
export interface SoftspaceOutsideDomain {
  readonly inDomain: false;
  /** 'request': a value of the request does not fit a word, so it was not sent. 'run': softspace found a step outside the domain and said so in its frame. */
  readonly where: 'request' | 'run';
  readonly reason: string;
  readonly run?: Rv32RunResult;
  readonly egress?: RunEgress;
}

export type SoftspaceIntentionResult = SoftspaceIntentionRun | SoftspaceOutsideDomain;

export const OUTSIDE_DOMAIN_REQUEST = 'a value of the request is outside the 32-bit domain of softspace words';
export const OUTSIDE_DOMAIN_RUN = 'a step of the work is outside the 32-bit domain of softspace words';

const INT32_MAX = 2n ** 31n - 1n;

/** Is every value inside the 32-bit domain of softspace words? */
export const inWordDomain = (values: readonly bigint[]): boolean => values.every((v) => v <= INT32_MAX && v >= -INT32_MAX);

/** Little-endian 32-bit words for the input tape. The values are in the word domain (see inWordDomain). */
export function int32s(values: readonly bigint[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setInt32(i * 4, Number(BigInt.asIntN(32, v)), true));
  return out;
}
/**
 * Request words as the programs read them (tape_word in KERNEL_REQUEST_C): a value from -16 to 237
 * is one byte; any other word is the byte 255 and then its four bytes. Most request words are
 * small (masks, counts, denominators), and every input byte costs the run a device read.
 */
export function requestBytes(values: readonly bigint[]): Uint8Array {
  const out: number[] = [];
  for (const v of values) {
    if (v >= -16n && v <= 237n) out.push(Number(v) + 16);
    else {
      const w = Number(BigInt.asUintN(32, v));
      out.push(255, w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, w >>> 24);
    }
  }
  return Uint8Array.from(out);
}
/** The sixteen words of an element: numerator and denominator of each coordinate in the paper's basis. */
export const coordinates = (x: K): bigint[] => arsCoordinates(x).flatMap((q) => [q.n, q.d]);
/** Rationals as the programs read them (kread): a mask of the ones that are not zero, then those. Zero is one word. */
export const sparse = (qs: readonly Q[]): bigint[] => [BigInt(qs.reduce((m, q, i) => (q.isZero() ? m : m | (1 << i)), 0)), ...qs.flatMap((q) => (q.isZero() ? [] : [q.n, q.d]))];
/** An element on the input tape, in the compact form. */
export const element = (x: K): bigint[] => sparse(arsCoordinates(x));

/** The answer to one request. */
export interface KernelAnswer {
  /** False when a value of the request is outside the 32-bit domain, so the request was not sent. */
  readonly sent: boolean;
  /** The verdict: negative when there is none (-2: outside the 32-bit domain; -100: the run's egress did not verify). */
  readonly q: number;
  /** The count. */
  readonly p: number;
  /** The result words; empty when there is no verdict. */
  readonly words: number[];
}

/** One run that answered several requests, read only when the run's Highwayman frame verified. */
export interface RequestRun {
  /** The run under the RV32 word law; null when no request was sent. */
  readonly run: Rv32RunResult | null;
  /** What left softspace, as the run side opened it (src/softspaceRun.ts). */
  readonly egress: RunEgress | null;
  /** True when one frame bound the whole output and the output holds one answer for each request sent. */
  readonly verified: boolean;
  readonly reason: string;
  /** One answer for each request, in the order of the requests. */
  readonly answers: KernelAnswer[];
}

/** The byte that ends a request on the tape. */
const END_MARK = 254;

/** q of the run's frame when the program ended with softspace_exit(0): 2^32 + the syscon value 0x5555. */
const ENDED_BY_EXIT_0 = (1n << 32n) | 0x5555n;

/**
 * Run a request program once under the word law, for all the requests. The input tape is: the
 * number of requests, then for each its words and one end mark. The answers are the
 * payload that the run's Highwayman frame bound. A request with a value outside the 32-bit
 * domain is not sent; its answer says so.
 */
export async function runRequests(objects: LinkObject[], requests: readonly (readonly bigint[])[], opts: { memory: 'particle' | 'map'; maxSteps: number; alterEgress?: (raw: Uint8Array) => Uint8Array; law?: 'native' | 'word' }): Promise<RequestRun> {
  const notSent: KernelAnswer = { sent: false, q: -2, p: 0, words: [] };
  const sent = requests.map(inWordDomain);
  const tape = requests.filter((_, i) => sent[i]);
  if (tape.length === 0) return { run: null, egress: null, verified: true, reason: 'no request was sent', answers: requests.map(() => notSent) };
  const input = Uint8Array.from([...requestBytes([BigInt(tape.length)]), ...tape.flatMap((r) => [...requestBytes(r), END_MARK])]);
  // the law of the run is the run path's choice (the native substrate law when the machine can build it), unless one is named
  const run = await runRv32Objects(objects, { input, memory: opts.memory, maxSteps: opts.maxSteps, alterEgress: opts.alterEgress, ...(opts.law ? { law: opts.law } : {}) });
  if (run.end.kind === 'trap') throw new Error(`the softspace program stopped with a trap: ${run.end.reason}`);
  // a run without the Highwayman egress (AQ_EGRESS=0) wrote its bytes out unsealed: no verdict is read from it
  const e = run.egress ?? null;
  const out = run.output;
  let reason = !e ? 'the run has no Highwayman egress, so no verdict is read'
    : !e.sealed ? 'the program was not built with the egress'
    : !e.verified ? e.reason
    : e.intermediateEgressBytes !== 0 ? `${e.intermediateEgressBytes} intermediate egress bytes`
    : (e.beyondPayloadBytes ?? 0) !== 0 ? 'the answers are larger than the payload of the egress'
    : e.q !== ENDED_BY_EXIT_0 ? 'the program did not end with its answers'
    : '';
  // the answers are read from the end: each ends with its count, its verdict, and its number of result words
  const read: KernelAnswer[] = [];
  if (!reason) {
    let end = out.length;
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
    const last = (): number | null => {
      if (end < 1) return null;
      const t = out[--end];
      if (t !== 255) return t - 16;
      if (end < 4) return null;
      end -= 4;
      return view.getInt32(end, true);
    };
    for (let k = 0; k < tape.length; k++) {
      const n = last();
      const q = last();
      const p = last();
      const words: number[] = [];
      for (let i = 0; n !== null && i < n; i++) {
        const w = last();
        if (w === null) { words.length = 0; reason = 'the payload does not hold one answer for each request'; break; }
        words.unshift(w);
      }
      if (reason || n === null || q === null || p === null || n < 0) { reason = 'the payload does not hold one answer for each request'; break; }
      read.unshift({ sent: true, q, p, words: q < 0 ? [] : words });
    }
    if (!reason && end !== 0) reason = 'the payload holds more than one answer for each request';
  }
  const unread: KernelAnswer = { sent: true, q: -100, p: 0, words: [] };
  let next = 0;
  const answers = requests.map((_, i) => (!sent[i] ? notSent : reason ? unread : read[next++]));
  return { run, egress: e, verified: !reason, reason: reason || 'the frame and its payload verify', answers };
}

/** The word, the state after it and the state after its inverse, from the result words of a §65 request. */
export function readWordReport(words: readonly number[], count: number): { program: Instruction[]; final: K; returned: K } | null {
  if (words.length !== count * 3 + 32) return null;
  const state = (at: number) => fromArsCoordinates(Array.from({ length: 8 }, (_, i) => Q.of(BigInt(words[at + 2 * i]), BigInt(words[at + 2 * i + 1]))));
  const program = Array.from({ length: count }, (_, k): Instruction => {
    const [op, n, d] = words.slice(3 * k, 3 * k + 3);
    return op === 0 ? { op: 'translate', q: Q.of(BigInt(n), BigInt(d)) } : { op: op === 1 ? 'scale' : 'inverse_scale', r: GENERATOR_ORDER[n] };
  });
  return { program, final: state(count * 3), returned: state(count * 3 + 16) };
}

/** The request words of a word of the family: its length, then (op, n, d) for each instruction. */
export const wordWords = (program: readonly Instruction[]): bigint[] => [
  BigInt(program.length),
  ...program.flatMap((i): bigint[] => (i.op === 'translate' ? [0n, i.q.n, i.q.d] : [i.op === 'scale' ? 1n : 2n, BigInt(GENERATOR_ORDER.indexOf(i.r)), 1n])),
];

let compiled: LinkObject[] | undefined;

async function run(request: readonly bigint[], memory: 'particle' | 'map'): Promise<SoftspaceIntentionResult> {
  compiled ??= compileRv32SourcesCached([{ name: 'intention.c', source: INTENTION_COMPILER_C }], { opt: 'O1' });
  const r = await runRequests(compiled, [request], { memory, maxSteps: 20_000_000 });
  const [a] = r.answers;
  if (!a.sent || !r.run || !r.egress) return { inDomain: false, where: 'request', reason: OUTSIDE_DOMAIN_REQUEST };
  if (!r.verified) throw new Error(`state_mismatch: the egress of the softspace intention program did not verify: ${r.reason}`);
  if (a.q === -2) return { inDomain: false, where: 'run', reason: OUTSIDE_DOMAIN_RUN, run: r.run, egress: r.egress };
  if (a.q < 0) throw new Error(`the softspace intention program gave no verdict, with reason ${-a.q}`);
  const report = readWordReport(a.words, a.p);
  if (!report) throw new Error('state_mismatch: the payload does not hold the word and two states');
  return { inDomain: true, ...report, run: r.run, egress: r.egress };
}

/** Construct the word from `initial` to `target` in softspace, run it there, and run its inverse there. */
export function compileIntentionInSoftspace(initial: K, target: K, opts: { memory?: 'particle' | 'map' } = {}): Promise<SoftspaceIntentionResult> {
  return Promise.resolve().then(() => run([BigInt(MODE_CONSTRUCT), ...element(initial), ...element(target)], opts.memory ?? 'particle'));
}

/** Run a given word of the instruction family in softspace from `initial`, and then its inverse. */
export function executeWordInSoftspace(program: readonly Instruction[], initial: K, opts: { memory?: 'particle' | 'map' } = {}): Promise<SoftspaceIntentionResult> {
  return Promise.resolve().then(() => run([BigInt(MODE_RUN_WORD), ...element(initial), ...wordWords(program)], opts.memory ?? 'particle'));
}
