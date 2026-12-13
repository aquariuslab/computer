// Authored by: @greebledmind
/**
 * The affine-composition pass: a native kernel form beside the CRT translation pass
 * (`crt-modular-transition`, runtime/src/stackedNativeService.ts), for evolutions on ℤ/m.
 *
 * The CRT pass composes a translation: x + steps·δ mod m. That is Closure eq. 46 for A = 1. This
 * pass carries the multiplier too: a case is U(x) = a·x + b on ℤ/m, run τ times, and
 *
 *     (A, B)∘(A′, B′) = (A·A′, A·B′ + B)   mod m
 *
 * composes U^τ = A·x + B in at most 32 squarings, whatever τ is.
 *
 * The form of the pass is that of the software's resident passes:
 *   - width: every start x of every case is one element; all the cases of a command are elements
 *     of one pass;
 *   - depth: an element does not step τ times; it composes U^τ and applies it once;
 *   - the state stays resident: the host writes the cases in, the pass runs, the answers are
 *     reduced where the pass ran, and one payload under one 88-byte HWM1 frame comes out
 *     (Highwayman, aquarius-ramblings playbook §4). No other byte leaves.
 *
 * Each element decides for itself. It derives the inverse of A by the extended Euclid algorithm:
 *   A a unit:     α·A = 1, β + α·B = 0, and S(F(x)) = x on its own state x  (S(y) = α·y + β);
 *   A not a unit: g = gcd(A, m) > 1 divides A and m, and its own end is B modulo g.
 * A case holds when every one of its m elements holds.
 *
 * 32-bit words are the domain: m is at most 65,536, so A·x + B fits one word. A case outside that
 * is not sent, and the answer says so.
 *
 * Two backends give the same payload: the resident GPU pass (Metal; the host program and the
 * kernel text are below and are built once into the temporary folder) and a reference pass on the
 * host, which is the cross-check and the fallback on a machine without Metal.
 *
 * The table-composition form, for a step that is any polynomial on ℤ/m (the evolution statement).
 * A polynomial of degree above 1 has no law (A, B) to compose, but on a finite set U is a table of
 * m entries, and tables compose: (T∘T)[x] = T[T[x]]. The same pass holds these cases:
 *   - width: every start x is one element; the table of a case is the ends of its elements;
 *   - depth: U^τ is at most 32 squarings of the table, whatever τ is; no element steps τ times;
 *   - an element is in Ω when it is in P and its end is in Q; each element also checks on its own
 *     state that U^τ(U(x)) = U(U^τ(x)).
 *
 * The word-shape form, for the search of the shortest word over 𝕂 (src/fieldPass.ts): every word
 * shape of an intention is one element, and it decides by residues whether it has a rational
 * solution. Its cases are elements of the same pass.
 *
 * The host program stays resident (`--serve`, as the software's other native hosts do): it makes
 * the device and compiles the kernel once, and every pass of the process after the first is warm.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIELD_PASS_HOST_H, FIELD_PASS_METAL, fieldCaseOutsideDomain, fieldCaseWords, fieldRecord, readFieldAnswer, referenceFieldCase, type FieldAnswer, type FieldRequest } from './fieldPass.ts';
import { HIGHWAYMAN_C, newEgressKey, openEgress, sealEgress, type EgressContext } from './highwayman.ts';

export interface AffineCase {
  readonly modulus: number;
  /** The step U(x) = a·x + b. */
  readonly a: number;
  readonly b: number;
  /** τ: how many times the step runs. */
  readonly horizon: number;
  /** y: the pass gives the start that reaches it. */
  readonly target?: number;
  /** A start that the host claims reaches the target; the pass says whether it does. */
  readonly claimedStart?: number;
}

/** `detail`: one answer for each case. Otherwise one summary for all the cases of the request. */
export interface AffineRequest {
  readonly detail: boolean;
  readonly cases: readonly AffineCase[];
  /** With a summary: counts that the host claims. The pass says whether each holds. A claim is no element. */
  readonly claims?: readonly { readonly units: number; readonly nonUnits: number }[];
}

/** A case of the table-composition form: Ω for a step that is any polynomial on ℤ/m. */
export interface TableCase {
  readonly modulus: number;
  /** The coefficients of U(x), the constant first, each reduced modulo m; at most 9 (degree 8). */
  readonly step: readonly number[];
  /** τ: how many times the step runs. */
  readonly horizon: number;
  /** P and Q: the permitted starts and the permitted ends. */
  readonly initial: readonly number[] | 'any';
  readonly terminal: readonly number[] | 'any';
  /** Claims of the host about single starts. The pass says whether each holds. */
  readonly claims?: readonly { readonly start: number; readonly inOmega: boolean }[];
}

export interface TableRequest {
  readonly table: true;
  readonly cases: readonly TableCase[];
}

export type PassRequest = AffineRequest | TableRequest | FieldRequest;
const isTable = (r: PassRequest): r is TableRequest => 'table' in r;
const isField = (r: PassRequest): r is FieldRequest => 'field' in r;
/** How many elements a request is. */
export const passRequestElements = (r: PassRequest): number =>
  isField(r) ? r.cases.reduce((s, c) => s + c.count, 0) : (r.cases as readonly { modulus: number }[]).reduce((s, c) => s + c.modulus, 0);

export interface AffineDetail {
  readonly kind: 'unit' | 'non_unit' | 'failed';
  /** U^τ = A·x + B. */
  readonly A: number;
  readonly B: number;
  /** unit: S(y) = alpha·y + beta. */
  readonly alpha?: number;
  readonly beta?: number;
  /** non_unit: gcd(A, m). */
  readonly divisor?: number;
  /** unit, with a target: the start that reaches it. */
  readonly start?: number;
  /** non_unit: a state that no start reaches. */
  readonly noStartFor?: number;
  /** m: one element for each start. */
  readonly elements: number;
  /** How many elements hold. */
  readonly passed: number;
  readonly claimedStartHolds?: boolean;
}

export interface AffineSummary {
  readonly cases: number;
  readonly units: number;
  readonly nonUnits: number;
  readonly failed: number;
  readonly elements: number;
  readonly claimsHold?: readonly boolean[];
}

export interface TableAnswer {
  readonly kind: 'composed' | 'failed';
  /** Ω: the starts in P whose end after τ steps is in Q. */
  readonly omega: readonly number[];
  /** m: one element for each start. */
  readonly elements: number;
  /** How many elements hold their check U^τ(U(x)) = U(U^τ(x)). */
  readonly passed: number;
  /** How many squarings of the table composed U^τ: the bit length of τ. */
  readonly rounds: number;
  readonly claimsHold?: readonly boolean[];
}

export interface AffinePassResult {
  readonly backend: 'metal-resident-gpu' | 'cpu-reference';
  /** The GPU, when the pass ran on one. */
  readonly device: string | null;
  /** Why the pass did not run on the GPU, when `auto` was asked. */
  readonly fallbackReason: string | null;
  /** Set when a case is outside the domain of the pass: nothing was sent. */
  readonly outsideDomain: string | null;
  readonly requests: number;
  readonly cases: number;
  readonly elements: number;
  /** The pass itself: GPU execution time, or the reference loop. */
  readonly passMs: number;
  /** From the encoding of the pass to its completion, as the host program saw it. */
  readonly dispatchMs: number;
  /** Device, kernel compile and buffers, before the pass. */
  readonly setupMs: number;
  /** The host program was resident and had run a pass before: it made no device and compiled no kernel. */
  readonly warm: boolean;
  /** The whole call. */
  readonly wallMs: number;
  readonly egress: { readonly verified: boolean; readonly reason: string; readonly frames: number; readonly frameBytes: number; readonly payloadBytes: number; readonly intermediateEgressBytes: number };
  /** One entry for each request, in order; empty unless the egress verified. */
  readonly answers: readonly (readonly AffineDetail[] | AffineSummary | readonly TableAnswer[] | readonly FieldAnswer[])[];
  /** The payload after its header (which holds the timings), as 32-bit words. */
  readonly resultWords: Uint32Array;
}

export const AFFINE_PASS_MAX_MODULUS = 65_536;
export const AFFINE_PASS_MAX_ELEMENTS = 1 << 22;
/** A step of the table form has at most this many coefficients (degree 8). */
export const PASS_MAX_STEP_COEFFICIENTS = 9;
const NONE = 0xffffffff;
const MAGIC = 0x32504153;   // "SAP2"
const HEADER_WORDS = 8;     // magic, elements, cases, pass ns, dispatch ns, setup µs, warm, name words
const WORDS_PER_ELEMENT = 6;
const DETAIL_WORDS = 8;
const SUMMARY_WORDS = 5;
const TABLE_WORDS = 4;      // kind, count, passed, rounds; then the claims and the bit set of Ω
const bitLength = (v: number): number => (v === 0 ? 0 : 32 - Math.clz32(v));

/** Every (m, A, B) with m from 2 to the bound, one step each: the cases of the general affine compiler. */
export function affineDomainCases(maxModulus: number): AffineCase[] {
  const cases: AffineCase[] = [];
  for (let m = 2; m <= maxModulus; m++) for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) cases.push({ modulus: m, a, b, horizon: 1 });
  return cases;
}

/** Why the requests are outside the domain of the pass, or null. */
export function affinePassOutsideDomain(requests: readonly PassRequest[]): string | null {
  let elements = 0;
  let n = 0;
  const word = (v: number) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
  for (const r of requests) {
    if (isField(r)) {
      for (const c of r.cases) {
        n++;
        const why = fieldCaseOutsideDomain(c);
        if (why) return `case ${n}: ${why}`;
        elements += c.count;
      }
      continue;
    }
    if (isTable(r)) {
      for (const c of r.cases) {
        n++;
        const m = c.modulus;
        if (!word(m) || m < 2 || m > AFFINE_PASS_MAX_MODULUS) return `case ${n}: the modulus ${m} is outside 2 … ${AFFINE_PASS_MAX_MODULUS}`;
        if (c.step.length < 1 || c.step.length > PASS_MAX_STEP_COEFFICIENTS) return `case ${n}: a step has 1 to ${PASS_MAX_STEP_COEFFICIENTS} coefficients, and this one has ${c.step.length}`;
        if (c.step.some((k) => !word(k) || k >= m)) return `case ${n}: the step is not reduced modulo ${m}`;
        if (!word(c.horizon)) return `case ${n}: the horizon ${c.horizon} is outside a 32-bit word`;
        for (const set of [c.initial, c.terminal, (c.claims ?? []).map((k) => k.start)]) {
          const stray = set === 'any' ? undefined : set.find((x) => !word(x) || x >= m);
          if (stray !== undefined) return `case ${n}: ${stray} is not a state of ℤ/${m}`;
        }
        elements += m;
      }
      continue;
    }
    if (r.claims && r.detail) return 'counts are claimed for a summary, not for a request with one answer for each case';
    if (r.claims?.some((k) => !word(k.units) || !word(k.nonUnits))) return 'a claimed count is outside a 32-bit word';
    for (const c of r.cases) {
      n++;
      if (!word(c.modulus) || c.modulus < 2 || c.modulus > AFFINE_PASS_MAX_MODULUS) return `case ${n}: the modulus ${c.modulus} is outside 2 … ${AFFINE_PASS_MAX_MODULUS}`;
      if (!word(c.a) || !word(c.b) || c.a >= c.modulus || c.b >= c.modulus) return `case ${n}: the step ${c.a}·x + ${c.b} is not reduced modulo ${c.modulus}`;
      if (!word(c.horizon)) return `case ${n}: the horizon ${c.horizon} is outside a 32-bit word`;
      if (c.target !== undefined && (!word(c.target) || c.target >= c.modulus)) return `case ${n}: the target ${c.target} is not a state of ℤ/${c.modulus}`;
      if (c.claimedStart !== undefined && (!word(c.claimedStart) || c.claimedStart >= c.modulus)) return `case ${n}: the claimed start ${c.claimedStart} is not a state of ℤ/${c.modulus}`;
      elements += c.modulus;
    }
  }
  if (elements === 0) return 'no case was asked';
  if (elements > AFFINE_PASS_MAX_ELEMENTS) return `${elements} elements are more than one pass holds (${AFFINE_PASS_MAX_ELEMENTS})`;
  return null;
}

/**
 * The request as the pass reads it: the number of requests; then for each its form and its number
 * of cases, and:
 *   form 0 (summary), 1 (detail): six words a case;
 *   form 3 (summary with claims): the number of claims, two words a claim, then six words a case;
 *   form 2 (table): for each case m, τ, the coefficients (counted), P and Q (each counted, or NONE
 *   for every state), and the claims (counted, two words each);
 *   form 4 (word shapes): the words of each case, as `fieldCaseWords` gives them.
 */
function requestWords(requests: readonly PassRequest[]): Uint32Array {
  const w: number[] = [requests.length];
  const set = (s: readonly number[] | 'any') => (s === 'any' ? [NONE] : [s.length, ...s]);
  for (const r of requests) {
    if (isField(r)) {
      w.push(4, r.cases.length);
      for (const c of r.cases) for (const v of fieldCaseWords(c)) w.push(v);
      continue;
    }
    if (isTable(r)) {
      w.push(2, r.cases.length);
      for (const c of r.cases) {
        const claims = c.claims ?? [];
        w.push(c.modulus, c.horizon, c.step.length, ...c.step);
        for (const v of set(c.initial)) w.push(v);
        for (const v of set(c.terminal)) w.push(v);
        w.push(claims.length, ...claims.flatMap((k) => [k.start, k.inOmega ? 1 : 0]));
      }
      continue;
    }
    if (r.claims) w.push(3, r.cases.length, r.claims.length, ...r.claims.flatMap((k) => [k.units, k.nonUnits]));
    else w.push(r.detail ? 1 : 0, r.cases.length);
    for (const c of r.cases) w.push(c.modulus, c.a, c.b, c.horizon, c.target ?? NONE, c.claimedStart ?? NONE);
  }
  return Uint32Array.from(w);
}

const bytesOf = (w: Uint32Array): Uint8Array => new Uint8Array(w.buffer, w.byteOffset, w.byteLength).slice();

// ───────────────────────────── the kernel and its host program ─────────────────────────────

/** The elements of the pass. Every product is below 2³², because m is at most 65,536. */
export const AFFINE_PASS_METAL = String.raw`
#include <metal_stdlib>
using namespace metal;

kernel void affine_pass(const device uint *cases [[buffer(0)]],
                        const device uint *elems [[buffer(1)]],
                        device uint *result [[buffer(2)]],
                        constant uint &count [[buffer(3)]],
                        uint gid [[thread_position_in_grid]]) {
  if (gid >= count) return;
  uint c = elems[2 * gid], x = elems[2 * gid + 1];
  uint m = cases[6 * c], a = cases[6 * c + 1], b = cases[6 * c + 2], tau = cases[6 * c + 3];

  /* U^tau = A*x + B by the composition law: (sa, sb) is U^(2^k) */
  uint A = 1, B = 0, sa = a, sb = b;
  for (uint t = tau; t != 0; t >>= 1) {
    if (t & 1u) { B = (sa * B + sb) % m; A = (sa * A) % m; }
    sb = (sa * sb + sb) % m;
    sa = (sa * sa) % m;
  }

  /* the extended Euclid algorithm on (m, A): g = gcd, and s0*A = g modulo m */
  uint r0 = m, r1 = A;
  int s0 = 0, s1 = 1;
  while (r1 != 0) {
    uint q = r0 / r1, r2 = r0 - q * r1;
    int s2 = s0 - int(q) * s1;
    r0 = r1; r1 = r2; s0 = s1; s1 = s2;
  }
  uint g = r0;

  uint end = (A * x + B) % m;
  uint flags, p1, p2 = 0;
  if (g == 1) {
    uint alpha = uint(((s0 % int(m)) + int(m)) % int(m));
    uint beta = (m - (alpha * B) % m) % m;
    uint back = (alpha * end + beta) % m;
    flags = 1u | (((alpha * A) % m == 1u) ? 2u : 0u) | (((beta + alpha * B) % m == 0u) ? 4u : 0u) | ((back == x) ? 8u : 0u);
    p1 = alpha; p2 = beta;
  } else {
    flags = ((A % g == 0u && m % g == 0u) ? 16u : 0u) | ((end % g == B % g) ? 32u : 0u);
    p1 = g;
  }
  result[6 * gid] = end;
  result[6 * gid + 1] = flags;
  result[6 * gid + 2] = A;
  result[6 * gid + 3] = B;
  result[6 * gid + 4] = p1;
  result[6 * gid + 5] = p2;
}

/* ── the table-composition form ──
   A case is eight words: m, tau, the place of its coefficients, their number, the places of the
   bit sets of P and Q (0xffffffff: every state), and the place of its first element.
   A table holds the places of elements, so that composing two tables is one read of a read. */

static uint step_once(const device uint *coef, uint at, uint n, uint m, uint x) {
  uint v = 0;
  for (uint i = n; i > 0; i--) v = (v * x + coef[at + i - 1]) % m;
  return v;
}

/* u is the table of U; acc starts as the identity */
kernel void table_init(const device uint *cases [[buffer(0)]],
                       const device uint *elems [[buffer(1)]],
                       const device uint *coef [[buffer(2)]],
                       device uint *u [[buffer(3)]],
                       device uint *acc [[buffer(4)]],
                       constant uint &count [[buffer(5)]],
                       uint gid [[thread_position_in_grid]]) {
  if (gid >= count) return;
  uint c = elems[2 * gid], x = elems[2 * gid + 1];
  u[gid] = cases[8 * c + 6] + step_once(coef, cases[8 * c + 2], cases[8 * c + 3], cases[8 * c], x);
  acc[gid] = gid;
}

/* one squaring: sq is U^(2^round); acc takes it in when tau has that bit */
kernel void table_round(const device uint *cases [[buffer(0)]],
                        const device uint *elems [[buffer(1)]],
                        const device uint *sq [[buffer(2)]],
                        const device uint *acc [[buffer(3)]],
                        device uint *sqNext [[buffer(4)]],
                        device uint *accNext [[buffer(5)]],
                        constant uint &count [[buffer(6)]],
                        constant uint &round [[buffer(7)]],
                        uint gid [[thread_position_in_grid]]) {
  if (gid >= count) return;
  uint tau = cases[8 * elems[2 * gid] + 1];
  sqNext[gid] = sq[sq[gid]];
  uint a = acc[gid];
  accNext[gid] = ((tau >> round) & 1u) ? sq[a] : a;
}

/* the end of each element, its place in P and Q, and its check: U^tau(U(x)) = U(U^tau(x)) */
kernel void table_finish(const device uint *cases [[buffer(0)]],
                         const device uint *elems [[buffer(1)]],
                         const device uint *coef [[buffer(2)]],
                         const device uint *sets [[buffer(3)]],
                         const device uint *u [[buffer(4)]],
                         const device uint *acc [[buffer(5)]],
                         device uint *result [[buffer(6)]],
                         constant uint &count [[buffer(7)]],
                         uint gid [[thread_position_in_grid]]) {
  if (gid >= count) return;
  uint c = elems[2 * gid], x = elems[2 * gid + 1];
  uint m = cases[8 * c], p = cases[8 * c + 4], q = cases[8 * c + 5], first = cases[8 * c + 6];
  uint end = acc[gid] - first;
  uint flags = 1u;
  if (acc[u[gid]] == first + step_once(coef, cases[8 * c + 2], cases[8 * c + 3], m, end)) flags |= 2u;
  if (p == 0xffffffffu || ((sets[p + (x >> 5)] >> (x & 31u)) & 1u) != 0u) flags |= 4u;
  if (q == 0xffffffffu || ((sets[q + (end >> 5)] >> (end & 31u)) & 1u) != 0u) flags |= 8u;
  result[2 * gid] = end;
  result[2 * gid + 1] = flags;
}
`;

/**
 * The host program of the resident pass.
 *
 *   host <kernel.metal>           one pass: the request on the input, the payload and its frame on the output
 *   host <kernel.metal> --serve   resident: for each request a length word and the request on the
 *                                 input; a status word, a length word and the bytes on the output
 *
 * A request is the key, the epoch and the chain value (28 bytes) and the request words. What
 * comes out is the payload and its frame, sealed by HIGHWAYMAN_C, and nothing else. A failure is
 * a message: on the error stream with a status other than 0, or under the status word 1.
 */
export const AFFINE_PASS_HOST_MM = String.raw`
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <map>
#include <string>
#include <unistd.h>
#include <vector>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>

static std::vector<unsigned char> OUT;
static void softspace_out(int b) { OUT.push_back((unsigned char)b); }
#include "affine_pass_highwayman.h"
#include "field_pass_host.h"

static uint64_t now_ns() { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW); }
static uint32_t clamp32(double v) { return v <= 0 ? 0u : v >= 4294967295.0 ? 4294967295u : (uint32_t)v; }
static const uint32_t NONE = 0xffffffffu;
static const uint64_t MAX_ELEMENTS = 1u << 22;

struct Request { uint32_t form, first, count; std::vector<uint32_t> claims; };
struct TableCase { uint32_t m, tau, coefAt, ncoef, pAt, qAt, first, rounds; std::vector<uint32_t> claims; };

struct Gpu {
  id<MTLDevice> device = nil;
  id<MTLLibrary> library = nil;
  id<MTLCommandQueue> queue = nil;
  std::map<std::string, id<MTLComputePipelineState>> pipelines;
  std::string name;
  uint64_t setupNs = 0;
  uint32_t passes = 0;
};

static bool make_gpu(Gpu &g, const char *kernelPath, std::string &why) {
  const uint64_t t = now_ns();
  g.device = MTLCreateSystemDefaultDevice();
  if (!g.device) { why = "no Metal device"; return false; }
  NSError *err = nil;
  NSString *src = [NSString stringWithContentsOfFile:[NSString stringWithUTF8String:kernelPath] encoding:NSUTF8StringEncoding error:&err];
  if (!src) { why = "the kernel text cannot be read"; return false; }
  g.library = [g.device newLibraryWithSource:src options:nil error:&err];
  if (!g.library) { why = std::string("the kernel did not compile: ") + (err ? err.localizedDescription.UTF8String : ""); return false; }
  g.queue = [g.device newCommandQueue];
  if (!g.queue) { why = "no command queue"; return false; }
  g.name = g.device.name.UTF8String ? g.device.name.UTF8String : "";
  g.setupNs = now_ns() - t;
  return true;
}

/* a pipeline is made when the first pass needs it */
static id<MTLComputePipelineState> pipeline(Gpu &g, const char *fn) {
  auto hit = g.pipelines.find(fn);
  if (hit != g.pipelines.end()) return hit->second;
  NSError *err = nil;
  id<MTLFunction> f = [g.library newFunctionWithName:[NSString stringWithUTF8String:fn]];
  id<MTLComputePipelineState> pso = f ? [g.device newComputePipelineStateWithFunction:f error:&err] : nil;
  if (pso) g.pipelines[fn] = pso;
  return pso;
}

static void dispatch(id<MTLComputeCommandEncoder> enc, id<MTLComputePipelineState> pso, uint64_t n) {
  NSUInteger width = pso.maxTotalThreadsPerThreadgroup;
  if (width > n) width = (NSUInteger)n;
  [enc setComputePipelineState:pso];
  [enc dispatchThreadgroups:MTLSizeMake((n + width - 1) / width, 1, 1) threadsPerThreadgroup:MTLSizeMake(width, 1, 1)];
}

/* One pass. in: 28 bytes of key, epoch and chain value, then the request words. The payload and its frame go to OUT. */
static bool run_pass(Gpu &g, const std::vector<unsigned char> &in, uint64_t t0, std::string &why) {
  OUT.clear();
  if (in.size() < 32 || (in.size() - 28) % 4 != 0) { why = "the request is not a header and whole words"; return false; }
  uint64_t k0, k1, chain;
  uint32_t epoch;
  memcpy(&k0, &in[0], 8); memcpy(&k1, &in[8], 8); memcpy(&epoch, &in[16], 4); memcpy(&chain, &in[20], 8);
  const unsigned char *req = &in[28];
  const uint32_t reqBytes = (uint32_t)(in.size() - 28);
  std::vector<uint32_t> w(reqBytes / 4);
  memcpy(w.data(), req, reqBytes);

  std::vector<Request> requests;
  std::vector<uint32_t> cases, first;      /* the affine form: six words a case, and the place of its first element */
  std::vector<TableCase> tables;           /* the table form */
  std::vector<uint32_t> coef, sets;
  std::vector<FieldCase> fields;           /* the word-shape form */
  std::vector<uint32_t> fCounts, fData;
  uint64_t Na = 0, Nt = 0, Nf = 0;
  size_t at = 0;
  const char *early = "the request ended early", *outside = "a case is outside the domain of the pass", *many = "more elements than one pass holds";
  const uint32_t nreq = w[at++];
  for (uint32_t r = 0; r < nreq; r++) {
    if (w.size() - at < 2) { why = early; return false; }
    Request q;
    q.form = w[at++]; q.count = w[at++]; q.first = 0;
    if (q.form == 3) {
      if (w.size() - at < 1) { why = early; return false; }
      const uint32_t n = w[at++];
      if (n > (w.size() - at) / 2) { why = early; return false; }
      q.claims.assign(w.begin() + at, w.begin() + at + 2 * (size_t)n);
      at += 2 * (size_t)n;
    }
    if (q.form == 0 || q.form == 1 || q.form == 3) {
      if (q.count > (w.size() - at) / 6) { why = early; return false; }
      q.first = (uint32_t)(cases.size() / 6);
      for (uint32_t c = 0; c < q.count; c++, at += 6) {
        const uint32_t m = w[at], a = w[at + 1], b = w[at + 2], y = w[at + 4], claim = w[at + 5];
        if (m < 2 || m > 65536 || a >= m || b >= m || (y != NONE && y >= m) || (claim != NONE && claim >= m)) { why = outside; return false; }
        first.push_back((uint32_t)Na);
        Na += m;
        if (Na + Nt + Nf > MAX_ELEMENTS) { why = many; return false; }
        cases.insert(cases.end(), w.begin() + at, w.begin() + at + 6);
      }
    } else if (q.form == 2) {
      q.first = (uint32_t)tables.size();
      for (uint32_t c = 0; c < q.count; c++) {
        if (w.size() - at < 3) { why = early; return false; }
        TableCase t;
        t.m = w[at]; t.tau = w[at + 1]; t.ncoef = w[at + 2];
        at += 3;
        if (t.m < 2 || t.m > 65536 || t.ncoef < 1 || t.ncoef > 9) { why = outside; return false; }
        if (t.ncoef > w.size() - at) { why = early; return false; }
        t.coefAt = (uint32_t)coef.size();
        for (uint32_t k = 0; k < t.ncoef; k++) {
          if (w[at + k] >= t.m) { why = outside; return false; }
          coef.push_back(w[at + k]);
        }
        at += t.ncoef;
        for (int which = 0; which < 2; which++) {
          if (w.size() - at < 1) { why = early; return false; }
          const uint32_t n = w[at++];
          uint32_t place = NONE;
          if (n != NONE) {
            if (n > w.size() - at) { why = early; return false; }
            place = (uint32_t)sets.size();
            sets.resize(sets.size() + (t.m + 31) / 32, 0u);
            for (uint32_t k = 0; k < n; k++) {
              const uint32_t s = w[at + k];
              if (s >= t.m) { why = outside; return false; }
              sets[place + (s >> 5)] |= 1u << (s & 31u);
            }
            at += n;
          }
          (which ? t.qAt : t.pAt) = place;
        }
        if (w.size() - at < 1) { why = early; return false; }
        const uint32_t nclaims = w[at++];
        if (nclaims > (w.size() - at) / 2) { why = early; return false; }
        for (uint32_t k = 0; k < nclaims; k++) {
          if (w[at + 2 * k] >= t.m || w[at + 2 * k + 1] > 1) { why = outside; return false; }
        }
        t.claims.assign(w.begin() + at, w.begin() + at + 2 * (size_t)nclaims);
        at += 2 * (size_t)nclaims;
        t.first = (uint32_t)Nt;
        Nt += t.m;
        if (Na + Nt + Nf > MAX_ELEMENTS) { why = many; return false; }
        t.rounds = 0;
        for (uint32_t v = t.tau; v != 0; v >>= 1) t.rounds++;
        tables.push_back(t);
      }
    } else if (q.form == 4) {
      q.first = (uint32_t)fields.size();
      for (uint32_t c = 0; c < q.count; c++) {
        FieldCase f;
        if (!field_parse(w, at, f, fCounts, fData, why)) return false;
        f.firstElem = (uint32_t)Nf;
        Nf += f.count;
        if (Na + Nt + Nf > MAX_ELEMENTS) { why = many; return false; }
        fields.push_back(f);
      }
    } else { why = "a request of an unknown form"; return false; }
    requests.push_back(q);
  }
  if (at != w.size()) { why = "words after the last request"; return false; }
  if (Na + Nt + Nf == 0) { why = "no case was asked"; return false; }

  id<MTLDevice> device = g.device;
  const MTLResourceOptions shared = MTLResourceStorageModeShared;
  id<MTLBuffer> caseBuf = nil, elemBuf = nil, outBuf = nil;
  id<MTLComputePipelineState> affine = nil, tInit = nil, tRound = nil, tFinish = nil;
  if (Na > 0) {
    affine = pipeline(g, "affine_pass");
    caseBuf = [device newBufferWithBytes:cases.data() length:cases.size() * 4 options:shared];
    elemBuf = [device newBufferWithLength:Na * 8 options:shared];
    outBuf = [device newBufferWithLength:Na * 24 options:shared];
    if (!affine || !caseBuf || !elemBuf || !outBuf) { why = "the buffers of the pass were not made"; return false; }
    uint32_t *elems = (uint32_t *)elemBuf.contents;
    for (size_t c = 0, e = 0; c < first.size(); c++)
      for (uint32_t x = 0; x < cases[6 * c]; x++, e++) { elems[2 * e] = (uint32_t)c; elems[2 * e + 1] = x; }
  }
  id<MTLBuffer> tCaseBuf = nil, tElemBuf = nil, coefBuf = nil, setsBuf = nil, uBuf = nil, tOutBuf = nil, sq[2] = {nil, nil}, acc[2] = {nil, nil};
  uint32_t rounds = 0;
  if (Nt > 0) {
    tInit = pipeline(g, "table_init"); tRound = pipeline(g, "table_round"); tFinish = pipeline(g, "table_finish");
    std::vector<uint32_t> tc;
    for (const TableCase &t : tables) {
      const uint32_t rec[8] = {t.m, t.tau, t.coefAt, t.ncoef, t.pAt, t.qAt, t.first, 0u};
      tc.insert(tc.end(), rec, rec + 8);
      if (t.rounds > rounds) rounds = t.rounds;
    }
    if (sets.empty()) sets.push_back(0u);
    tCaseBuf = [device newBufferWithBytes:tc.data() length:tc.size() * 4 options:shared];
    tElemBuf = [device newBufferWithLength:Nt * 8 options:shared];
    coefBuf = [device newBufferWithBytes:coef.data() length:coef.size() * 4 options:shared];
    setsBuf = [device newBufferWithBytes:sets.data() length:sets.size() * 4 options:shared];
    uBuf = [device newBufferWithLength:Nt * 4 options:shared];
    tOutBuf = [device newBufferWithLength:Nt * 8 options:shared];
    for (int i = 0; i < 2; i++) {
      sq[i] = [device newBufferWithLength:Nt * 4 options:shared];
      acc[i] = [device newBufferWithLength:Nt * 4 options:shared];
    }
    if (!tInit || !tRound || !tFinish || !tCaseBuf || !tElemBuf || !coefBuf || !setsBuf || !uBuf || !tOutBuf || !sq[0] || !sq[1] || !acc[0] || !acc[1]) { why = "the buffers of the pass were not made"; return false; }
    uint32_t *elems = (uint32_t *)tElemBuf.contents;
    for (size_t c = 0, e = 0; c < tables.size(); c++)
      for (uint32_t x = 0; x < tables[c].m; x++, e++) { elems[2 * e] = (uint32_t)c; elems[2 * e + 1] = x; }
  }
  id<MTLBuffer> fCaseBuf = nil, fElemBuf = nil, fCountBuf = nil, fDataBuf = nil, fModBuf = nil, fOutBuf = nil;
  id<MTLComputePipelineState> fShapes = nil;
  if (Nf > 0) {
    fShapes = pipeline(g, "field_shapes");
    std::vector<uint32_t> fc;
    for (const FieldCase &f : fields) {
      const uint32_t rec[16] = {f.G, f.gens[0], f.gens[1], f.gens[2], f.gens[3], f.gens[4], f.length, f.first, f.S, f.E, f.cntAt, f.dataAt, f.ok, 0u, 0u, 0u};
      fc.insert(fc.end(), rec, rec + 16);
    }
    const std::vector<uint32_t> &table = field_table();
    fCaseBuf = [device newBufferWithBytes:fc.data() length:fc.size() * 4 options:shared];
    fElemBuf = [device newBufferWithLength:Nf * 8 options:shared];
    fCountBuf = [device newBufferWithBytes:fCounts.data() length:fCounts.size() * 4 options:shared];
    fDataBuf = [device newBufferWithBytes:fData.data() length:fData.size() * 4 options:shared];
    fModBuf = [device newBufferWithBytes:table.data() length:table.size() * 4 options:shared];
    fOutBuf = [device newBufferWithLength:Nf * 8 options:shared];
    if (!fShapes || !fCaseBuf || !fElemBuf || !fCountBuf || !fDataBuf || !fModBuf || !fOutBuf) { why = "the buffers of the pass were not made"; return false; }
    uint32_t *elems = (uint32_t *)fElemBuf.contents;
    for (size_t c = 0, e = 0; c < fields.size(); c++)
      for (uint32_t x = 0; x < fields[c].count; x++, e++) { elems[2 * e] = (uint32_t)c; elems[2 * e + 1] = x; }
  }

  const uint64_t t1 = now_ns();
  id<MTLCommandBuffer> cb = [g.queue commandBuffer];
  id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
  if (Na > 0) {
    const uint32_t count = (uint32_t)Na;
    [enc setBuffer:caseBuf offset:0 atIndex:0];
    [enc setBuffer:elemBuf offset:0 atIndex:1];
    [enc setBuffer:outBuf offset:0 atIndex:2];
    [enc setBytes:&count length:4 atIndex:3];
    dispatch(enc, affine, Na);
  }
  if (Nt > 0) {
    const uint32_t count = (uint32_t)Nt;
    [enc setBuffer:tCaseBuf offset:0 atIndex:0];
    [enc setBuffer:tElemBuf offset:0 atIndex:1];
    [enc setBuffer:coefBuf offset:0 atIndex:2];
    [enc setBuffer:uBuf offset:0 atIndex:3];
    [enc setBuffer:acc[0] offset:0 atIndex:4];
    [enc setBytes:&count length:4 atIndex:5];
    dispatch(enc, tInit, Nt);
    /* round r reads U^(2^r) (u itself in round 0) and acc[r % 2], and writes sq[r % 2] and acc[(r + 1) % 2] */
    for (uint32_t r = 0; r < rounds; r++) {
      [enc setBuffer:(r == 0 ? uBuf : sq[(r + 1) % 2]) offset:0 atIndex:2];
      [enc setBuffer:acc[r % 2] offset:0 atIndex:3];
      [enc setBuffer:sq[r % 2] offset:0 atIndex:4];
      [enc setBuffer:acc[(r + 1) % 2] offset:0 atIndex:5];
      [enc setBytes:&count length:4 atIndex:6];
      [enc setBytes:&r length:4 atIndex:7];
      dispatch(enc, tRound, Nt);
    }
    [enc setBuffer:coefBuf offset:0 atIndex:2];
    [enc setBuffer:setsBuf offset:0 atIndex:3];
    [enc setBuffer:uBuf offset:0 atIndex:4];
    [enc setBuffer:acc[rounds % 2] offset:0 atIndex:5];
    [enc setBuffer:tOutBuf offset:0 atIndex:6];
    [enc setBytes:&count length:4 atIndex:7];
    dispatch(enc, tFinish, Nt);
  }
  if (Nf > 0) {
    const uint32_t count = (uint32_t)Nf;
    [enc setBuffer:fCaseBuf offset:0 atIndex:0];
    [enc setBuffer:fElemBuf offset:0 atIndex:1];
    [enc setBuffer:fCountBuf offset:0 atIndex:2];
    [enc setBuffer:fDataBuf offset:0 atIndex:3];
    [enc setBuffer:fModBuf offset:0 atIndex:4];
    [enc setBuffer:fOutBuf offset:0 atIndex:5];
    [enc setBytes:&count length:4 atIndex:6];
    dispatch(enc, fShapes, Nf);
  }
  [enc endEncoding];
  [cb commit];
  [cb waitUntilCompleted];
  if (cb.status != MTLCommandBufferStatusCompleted) { why = "the pass did not complete"; return false; }
  const uint64_t t2 = now_ns();
  const double gpuNs = (cb.GPUEndTime - cb.GPUStartTime) * 1e9;

  /* the answers, reduced here: the result buffers do not leave */
  const uint32_t *res = Na > 0 ? (const uint32_t *)outBuf.contents : nullptr;
  const uint32_t *tres = Nt > 0 ? (const uint32_t *)tOutBuf.contents : nullptr;
  const uint32_t *fres = Nf > 0 ? (const uint32_t *)fOutBuf.contents : nullptr;
  const bool warm = g.passes > 0;
  std::vector<uint32_t> P;
  const uint32_t nameWords = (uint32_t)((g.name.size() + 3) / 4);
  P.push_back(0x32504153u);
  P.push_back((uint32_t)(Na + Nt + Nf));
  P.push_back((uint32_t)(first.size() + tables.size() + fields.size()));
  P.push_back(clamp32(gpuNs));
  P.push_back(clamp32((double)(t2 - t1)));
  P.push_back(clamp32((double)(t1 - t0 + (warm ? 0 : g.setupNs)) / 1000.0));
  P.push_back(warm ? 1u : 0u);
  P.push_back(nameWords);
  for (uint32_t i = 0; i < nameWords; i++) {
    uint32_t v = 0;
    for (uint32_t k = 0; k < 4 && 4 * i + k < g.name.size(); k++) v |= (uint32_t)(unsigned char)g.name[4 * i + k] << (8 * k);
    P.push_back(v);
  }
  for (const Request &r : requests) {
    if (r.form == 4) {
      for (uint32_t c = r.first; c < r.first + r.count; c++) field_answer(fields[c], fres, fCounts[fields[c].cntAt + fields[c].length], P);
      continue;
    }
    if (r.form == 2) {
      for (uint32_t c = r.first; c < r.first + r.count; c++) {
        const TableCase &t = tables[c];
        const uint32_t *e0 = tres + 2 * (size_t)t.first;
        std::vector<uint32_t> bits((t.m + 31) / 32, 0u);
        uint32_t count = 0, passed = 0;
        for (uint32_t x = 0; x < t.m; x++) {
          const uint32_t f = e0[2 * (size_t)x + 1];
          if ((f & 3u) == 3u) passed++;
          if ((f & 12u) == 12u) { bits[x >> 5] |= 1u << (x & 31u); count++; }
        }
        P.push_back(passed == t.m ? 1u : 0u);
        P.push_back(count);
        P.push_back(passed);
        P.push_back(t.rounds);
        for (size_t k = 0; k + 1 < t.claims.size(); k += 2) {
          const uint32_t x = t.claims[k];
          P.push_back((((bits[x >> 5] >> (x & 31u)) & 1u) == t.claims[k + 1]) ? 1u : 0u);
        }
        P.insert(P.end(), bits.begin(), bits.end());
      }
      continue;
    }
    uint32_t units = 0, nonUnits = 0, failed = 0, elements = 0;
    for (uint32_t c = r.first; c < r.first + r.count; c++) {
      const uint32_t m = cases[6 * c], y = cases[6 * c + 4], claim = cases[6 * c + 5];
      const uint32_t *e0 = res + 6 * (size_t)first[c];
      const uint32_t A = e0[2], B = e0[3], p1 = e0[4], p2 = e0[5];
      const uint32_t want = (e0[1] & 1u) ? 15u : 48u;
      uint32_t passed = 0;
      for (uint32_t x = 0; x < m; x++) {
        const uint32_t *e = e0 + 6 * (size_t)x;
        if (e[1] == want && e[2] == A && e[3] == B && e[4] == p1 && e[5] == p2) passed++;
      }
      uint32_t kind = passed != m ? 0u : want == 15u ? 1u : 2u;
      uint32_t found = NONE, claimOk = 2;
      if (kind == 1 && y != NONE) {
        found = (uint32_t)(((uint64_t)p1 * y + p2) % m);
        if (e0[6 * (size_t)found] != y) kind = 0;
      }
      if (kind == 2) {
        found = (B % p1 != 0) ? 0u : 1u;
        if (p1 < 2 || found % p1 == B % p1) kind = 0;
      }
      if (claim != NONE) claimOk = (y != NONE && e0[6 * (size_t)claim] == y) ? 1u : 0u;
      elements += m;
      if (kind == 1) units++; else if (kind == 2) nonUnits++; else failed++;
      if (r.form == 1) {
        const uint32_t rec[8] = {kind, A, B, p1, p2, found, passed, claimOk};
        P.insert(P.end(), rec, rec + 8);
      }
    }
    if (r.form != 1) {
      const uint32_t rec[5] = {r.count, units, nonUnits, failed, elements};
      P.insert(P.end(), rec, rec + 5);
      for (size_t k = 0; k + 1 < r.claims.size(); k += 2) P.push_back((r.claims[k] == units && r.claims[k + 1] == nonUnits && failed == 0) ? 1u : 0u);
    }
  }

  hwm_u32 frame[HWM_MIN_WORDS];
  hwm_u64 rootLo, rootHi;
  hwm_sip(k0, k1, req, reqBytes, &rootLo, &rootHi);
  const unsigned char *payload = (const unsigned char *)P.data();
  const hwm_u32 payloadBytes = (hwm_u32)(P.size() * 4);
  hwm_seal(frame, k0, k1, 0, epoch, 0, Na + Nt + Nf, rootLo, rootHi, payload, payloadBytes, chain);
  hwm_write(payload, payloadBytes, frame);
  g.passes++;
  return true;
}

static bool read_all(int fd, unsigned char *to, size_t n) {
  for (size_t have = 0; have < n;) {
    const ssize_t got = read(fd, to + have, n - have);
    if (got <= 0) return false;
    have += (size_t)got;
  }
  return true;
}
static bool write_all(int fd, const unsigned char *from, size_t n) {
  for (size_t put = 0; put < n;) {
    const ssize_t did = write(fd, from + put, n - put);
    if (did <= 0) return false;
    put += (size_t)did;
  }
  return true;
}

/* One exchange after another on (in, out): a length word and the request; the status word, a
   length word and the bytes. Returns 0 when the input ends, 2 when the answer cannot be written. */
static int serve_fds(Gpu &g, bool ready, const std::string &why, int in_fd, int out_fd) {
  for (;;) {
    unsigned char head[4];
    if (!read_all(in_fd, head, 4)) return 0;
    uint32_t n;
    memcpy(&n, head, 4);
    if (n > (1u << 28)) return 2;
    std::vector<unsigned char> in(n);
    if (n > 0 && !read_all(in_fd, in.data(), n)) return 0;
    @autoreleasepool {
      const uint64_t t0 = now_ns();
      std::string failure = why;
      OUT.clear();
      const bool ok = ready && run_pass(g, in, t0, failure);
      const uint32_t status = ok ? 0u : 1u;
      const uint32_t len = (uint32_t)(ok ? OUT.size() : failure.size());
      const unsigned char *body = ok ? OUT.data() : (const unsigned char *)failure.data();
      if (!write_all(out_fd, (const unsigned char *)&status, 4) || !write_all(out_fd, (const unsigned char *)&len, 4) || !write_all(out_fd, body, len)) return 2;
    }
  }
}

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "affine pass host: usage: host <kernel.metal> [--serve | --listen <socket> <idle seconds>]\n"); return 2; }
  const bool serve = argc > 2 && strcmp(argv[2], "--serve") == 0;
  /* --listen: the same exchange on a Unix socket, for every aq command that connects; the host
     leaves after <idle seconds> without a connection */
  if (argc > 4 && strcmp(argv[2], "--listen") == 0) {
    Gpu g;
    std::string why;
    bool ready;
    @autoreleasepool { ready = make_gpu(g, argv[1], why); }
    const std::string path = argv[3];
    const int idle = atoi(argv[4]) > 0 ? atoi(argv[4]) : 600;
    const std::string tmp = path + ".bind";
    sockaddr_un sa{};
    sa.sun_family = AF_UNIX;
    const int lfd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (lfd < 0 || tmp.size() >= sizeof(sa.sun_path)) { fprintf(stderr, "affine pass host: cannot listen on %s\n", path.c_str()); return 2; }
    memcpy(sa.sun_path, tmp.c_str(), tmp.size() + 1);
    unlink(tmp.c_str());
    if (bind(lfd, (sockaddr *)&sa, sizeof sa) != 0 || listen(lfd, 16) != 0 || chmod(tmp.c_str(), 0600) != 0 || rename(tmp.c_str(), path.c_str()) != 0) {
      fprintf(stderr, "affine pass host: cannot listen on %s\n", path.c_str());
      return 2;
    }
    struct stat bound{};
    stat(path.c_str(), &bound);
    for (;;) {
      pollfd pf{lfd, POLLIN, 0};
      const int pr = poll(&pf, 1, idle * 1000);
      if (pr == 0) break;
      if (pr < 0) continue;
      const int c = accept(lfd, nullptr, nullptr);
      if (c < 0) continue;
      serve_fds(g, ready, why, c, c);
      close(c);
    }
    struct stat now{};
    if (stat(path.c_str(), &now) == 0 && now.st_ino == bound.st_ino && now.st_dev == bound.st_dev) unlink(path.c_str());
    close(lfd);
    return 0;
  }
  Gpu g;
  std::string why;
  if (!serve) {
    @autoreleasepool {
      const uint64_t t0 = now_ns();
      std::vector<unsigned char> in;
      unsigned char chunk[65536];
      ssize_t got;
      while ((got = read(0, chunk, sizeof chunk)) > 0) in.insert(in.end(), chunk, chunk + got);
      if (!make_gpu(g, argv[1], why) || !run_pass(g, in, t0 + g.setupNs, why)) { fprintf(stderr, "affine pass host: %s\n", why.c_str()); return 2; }
      if (!write_all(1, OUT.data(), OUT.size())) { fprintf(stderr, "affine pass host: the output cannot be written\n"); return 2; }
    }
    return 0;
  }
  /* resident: the device and the kernel are made once, before the first request is read */
  bool ready;
  @autoreleasepool { ready = make_gpu(g, argv[1], why); }
  return serve_fds(g, ready, why, 0, 1);
}
`;

// ───────────────────────────── the reference pass ─────────────────────────────

/** One element, as AFFINE_PASS_METAL computes it: end, flags, A, B, and (α, β) or (g, 0). */
function referenceElement(m: number, a: number, b: number, tau: number, x: number): [number, number, number, number, number, number] {
  let A = 1, B = 0, sa = a, sb = b;
  for (let t = tau; t !== 0; t = Math.floor(t / 2)) {
    if (t % 2 === 1) { B = (sa * B + sb) % m; A = (sa * A) % m; }
    sb = (sa * sb + sb) % m;
    sa = (sa * sa) % m;
  }
  let r0 = m, r1 = A, s0 = 0, s1 = 1;
  while (r1 !== 0) {
    const q = Math.floor(r0 / r1);
    [r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1];
  }
  const g = r0;
  const end = (A * x + B) % m;
  if (g === 1) {
    const alpha = ((s0 % m) + m) % m;
    const beta = (m - ((alpha * B) % m)) % m;
    const back = (alpha * end + beta) % m;
    const flags = 1 | ((alpha * A) % m === 1 ? 2 : 0) | ((beta + alpha * B) % m === 0 ? 4 : 0) | (back === x ? 8 : 0);
    return [end, flags, A, B, alpha, beta];
  }
  return [end, (A % g === 0 && m % g === 0 ? 16 : 0) | (end % g === B % g ? 32 : 0), A, B, g, 0];
}

/** One table case, as the three table kernels compute it: the end and the flags of each element. */
function referenceTable(c: TableCase): { ends: Uint32Array; flags: Uint8Array } {
  const m = c.modulus;
  const stepOnce = (x: number): number => {
    let v = 0;
    for (let i = c.step.length; i > 0; i--) v = (v * x + c.step[i - 1]) % m;
    return v;
  };
  const u = Uint32Array.from({ length: m }, (_, x) => stepOnce(x));
  let sq = u;
  let acc = Uint32Array.from({ length: m }, (_, x) => x);
  for (let r = 0; r < bitLength(c.horizon); r++) {
    const sqNext = new Uint32Array(m);
    const accNext = new Uint32Array(m);
    const bit = Math.floor(c.horizon / 2 ** r) % 2 === 1;
    for (let x = 0; x < m; x++) {
      sqNext[x] = sq[sq[x]];
      accNext[x] = bit ? sq[acc[x]] : acc[x];
    }
    sq = sqNext;
    acc = accNext;
  }
  const member = (s: readonly number[] | 'any'): Uint8Array | null => {
    if (s === 'any') return null;
    const bits = new Uint8Array(m);
    for (const x of s) bits[x] = 1;
    return bits;
  };
  const P = member(c.initial);
  const Q = member(c.terminal);
  const flags = new Uint8Array(m);
  for (let x = 0; x < m; x++) {
    const end = acc[x];
    flags[x] = 1 | (acc[u[x]] === stepOnce(end) ? 2 : 0) | (!P || P[x] ? 4 : 0) | (!Q || Q[end] ? 8 : 0);
  }
  return { ends: acc, flags };
}

/** The payload of the reference pass: the same words as the host program writes, with its own timings. */
function referencePayload(requests: readonly PassRequest[]): Uint32Array {
  const t0 = performance.now();
  const affine = requests.flatMap((r) => (isTable(r) || isField(r) ? [] : r.cases));
  const tables = requests.flatMap((r) => (isTable(r) ? r.cases : []));
  const fields = requests.flatMap((r) => (isField(r) ? r.cases : []));
  const Nf = fields.reduce((s, c) => s + c.count, 0);
  const base: number[] = [];
  let Na = 0;
  for (const c of affine) { base.push(Na); Na += c.modulus; }
  const Nt = tables.reduce((s, c) => s + c.modulus, 0);
  const res = new Uint32Array(Na * WORDS_PER_ELEMENT);
  const t1 = performance.now();
  for (const [i, c] of affine.entries()) {
    for (let x = 0; x < c.modulus; x++) res.set(referenceElement(c.modulus, c.a, c.b, c.horizon, x), (base[i] + x) * WORDS_PER_ELEMENT);
  }
  const tres = tables.map(referenceTable);
  const fres = fields.map(referenceFieldCase);
  const t2 = performance.now();
  const P: number[] = [MAGIC, Na + Nt + Nf, affine.length + tables.length + fields.length, Math.round((t2 - t1) * 1e6), Math.round((t2 - t1) * 1e6), Math.round((t1 - t0) * 1e3), 0, 0];
  let ci = 0;
  let ti = 0;
  let fi = 0;
  for (const r of requests) {
    if (isField(r)) {
      for (const c of r.cases) {
        const { ok, out } = fres[fi++];
        for (const v of fieldRecord(c, ok, out)) P.push(v);
      }
      continue;
    }
    if (isTable(r)) {
      for (const c of r.cases) {
        const m = c.modulus;
        const { flags } = tres[ti++];
        const bits = new Uint32Array(Math.ceil(m / 32));
        let count = 0, passed = 0;
        for (let x = 0; x < m; x++) {
          if ((flags[x] & 3) === 3) passed++;
          if ((flags[x] & 12) === 12) { bits[x >> 5] = (bits[x >> 5] | (1 << (x & 31))) >>> 0; count++; }
        }
        P.push(passed === m ? 1 : 0, count, passed, bitLength(c.horizon));
        for (const k of c.claims ?? []) P.push((((bits[k.start >> 5] >>> (k.start & 31)) & 1) === 1) === k.inOmega ? 1 : 0);
        for (const b of bits) P.push(b);
      }
      continue;
    }
    let units = 0, nonUnits = 0, failed = 0, elements = 0;
    for (const c of r.cases) {
      const m = c.modulus;
      const e0 = base[ci++] * WORDS_PER_ELEMENT;
      const [A, B, p1, p2] = [res[e0 + 2], res[e0 + 3], res[e0 + 4], res[e0 + 5]];
      const want = res[e0 + 1] & 1 ? 15 : 48;
      let passed = 0;
      for (let x = 0; x < m; x++) {
        const e = e0 + x * WORDS_PER_ELEMENT;
        if (res[e + 1] === want && res[e + 2] === A && res[e + 3] === B && res[e + 4] === p1 && res[e + 5] === p2) passed++;
      }
      let kind = passed !== m ? 0 : want === 15 ? 1 : 2;
      let found = NONE;
      let claimOk = 2;
      if (kind === 1 && c.target !== undefined) {
        found = (p1 * c.target + p2) % m;
        if (res[e0 + found * WORDS_PER_ELEMENT] !== c.target) kind = 0;
      }
      if (kind === 2) {
        found = B % p1 !== 0 ? 0 : 1;
        if (p1 < 2 || found % p1 === B % p1) kind = 0;
      }
      if (c.claimedStart !== undefined) claimOk = c.target !== undefined && res[e0 + c.claimedStart * WORDS_PER_ELEMENT] === c.target ? 1 : 0;
      elements += m;
      if (kind === 1) units++; else if (kind === 2) nonUnits++; else failed++;
      if (r.detail) P.push(kind, A, B, p1, p2, found, passed, claimOk);
    }
    if (!r.detail) {
      P.push(r.cases.length, units, nonUnits, failed, elements);
      for (const k of r.claims ?? []) P.push(k.units === units && k.nonUnits === nonUnits && failed === 0 ? 1 : 0);
    }
  }
  return Uint32Array.from(P);
}

// ───────────────────────────── the resident GPU pass ─────────────────────────────

export interface MetalAffinePassProbe {
  readonly available: boolean;
  readonly reason: string | null;
  readonly hostPath: string | null;
  readonly kernelPath: string | null;
}

let metalProbe: MetalAffinePassProbe | null = null;

/** The input of the host program: the key, the epoch, the chain value, and the request words. */
function hostInput(requests: readonly PassRequest[], ctx: EgressContext): Uint8Array {
  const req = bytesOf(requestWords(requests));
  const input = new Uint8Array(28 + req.length);
  input.set(ctx.key.subarray(0, 16), 0);
  const v = new DataView(input.buffer);
  v.setUint32(16, ctx.epoch >>> 0, true);
  v.setBigUint64(20, ctx.chainPrev & 0xffffffffffffffffn, true);
  input.set(req, 28);
  return input;
}

/** Build the host program once (named by the hash of its text) and try one small pass on it. */
export function metalAffinePassAvailable(): MetalAffinePassProbe {
  if (metalProbe) return metalProbe;
  const no = (reason: string): MetalAffinePassProbe => (metalProbe = { available: false, reason, hostPath: null, kernelPath: null });
  if (process.env.AQ_AFFINE_PASS_METAL === '0') return no('the resident GPU pass is turned off (AQ_AFFINE_PASS_METAL=0)');
  if (process.platform !== 'darwin') return no(`no Metal on ${process.platform}`);
  const hash = createHash('sha256').update(AFFINE_PASS_HOST_MM).update(AFFINE_PASS_METAL).update(FIELD_PASS_METAL).update(FIELD_PASS_HOST_H).update(HIGHWAYMAN_C).digest('hex').slice(0, 16);
  const dir = join(tmpdir(), 'aq-affine-pass', hash);
  const hostPath = join(dir, 'affine_pass_metal_host');
  const kernelPath = join(dir, 'affine_pass.metal');
  // a host program that is already built was tried when it was built; a run that fails later is reported by that run
  if (existsSync(hostPath) && existsSync(kernelPath)) return (metalProbe = { available: true, reason: null, hostPath, kernelPath });
  mkdirSync(dir, { recursive: true });
  const put = (name: string, text: string) => { const tmp = join(dir, `${name}.${process.pid}`); writeFileSync(tmp, text); renameSync(tmp, join(dir, name)); };
  put('affine_pass_highwayman.h', HIGHWAYMAN_C);
  put('field_pass_host.h', FIELD_PASS_HOST_H);
  put('affine_pass.metal', AFFINE_PASS_METAL + FIELD_PASS_METAL);
  put('affine_pass_metal_host.mm', AFFINE_PASS_HOST_MM);
  const tmp = `${hostPath}.${process.pid}`;
  const cc = spawnSync('clang++', ['-O2', '-std=c++17', '-fobjc-arc', '-Wno-unused-function', '-I', dir, join(dir, 'affine_pass_metal_host.mm'), '-framework', 'Foundation', '-framework', 'Metal', '-o', tmp], { encoding: 'utf8', timeout: 180_000 });
  if (cc.status !== 0) return no(`the host program of the pass did not build: ${(cc.stderr || cc.error?.message || '').trim().split('\n').slice(0, 3).join(' | ')}`);
  // one small pass of each form on the new program, at its temporary name; it gets its own name only when the pass opens
  const ctx: EgressContext = { key: newEgressKey(), epoch: 1, chainPrev: 0n };
  const zero8 = Array.from({ length: 8 }, () => ({ n: 0n, d: 1n }));
  const one: PassRequest[] = [
    { detail: true, cases: [{ modulus: 2, a: 1, b: 1, horizon: 1 }] },
    { table: true, cases: [{ modulus: 2, step: [1, 1], horizon: 3, initial: 'any', terminal: [1] }] },
    { field: true, cases: [{ generators: [2], starts: [{ base: zero8, free: 0 }], ends: [{ rows: 255, values: zero8 }], length: 1, first: 0, count: 3 }] },
  ];
  const r = spawnSync(tmp, [kernelPath], { input: hostInput(one, ctx), maxBuffer: 1 << 20, timeout: 120_000 });
  if (r.status !== 0) return no(`the resident GPU pass did not run: ${(r.stderr?.toString() || r.error?.message || `status ${r.status}`).trim()}`);
  const opened = openEgress(new Uint8Array(r.stdout), { ...ctx, request: bytesOf(requestWords(one)) });
  if (!opened.verified) return no(`the first pass of the host program did not verify: ${opened.reason}`);
  renameSync(tmp, hostPath);
  return (metalProbe = { available: true, reason: null, hostPath, kernelPath });
}

type Handle = { ref(): void; unref(): void };

/**
 * The resident host program: one child for all the GPU passes of this process. A request is a
 * length word and the request; the answer is a status word, a length word and the bytes. The
 * child holds the process open only while a pass is asked; it ends when its input closes.
 */
class PassHost {
  private readonly child: ChildProcess;
  private readonly handles: Handle[];
  private chunks: Buffer[] = [];
  private waiting: ((answer: Uint8Array | string) => void)[] = [];
  private ended: string | null = null;
  private errors = '';

  constructor(hostPath: string, kernelPath: string) {
    this.child = spawn(hostPath, [kernelPath, '--serve'], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.handles = [this.child, this.child.stdin, this.child.stdout, this.child.stderr] as unknown as Handle[];
    const end = (why: string) => {
      if (this.ended !== null) return;
      this.ended = why;
      for (const w of this.waiting.splice(0)) w(why);
      this.idle();
    };
    this.child.stdout!.on('data', (d: Buffer) => { this.chunks.push(d); this.answer(); });
    this.child.stderr!.on('data', (d: Buffer) => { this.errors = (this.errors + d.toString()).slice(-400); });
    this.child.stdin!.on('error', () => undefined);
    this.child.on('error', (e) => end(`the host program of the pass did not start: ${e.message}`));
    this.child.on('exit', (code, signal) => end(`the host program of the pass ended (${signal ?? `status ${code}`})${this.errors ? `: ${this.errors.trim()}` : ''}`));
    this.idle();
  }

  get alive(): boolean {
    return this.ended === null;
  }

  private idle(): void {
    for (const h of this.handles) h?.unref?.();
  }

  run(input: Uint8Array): Promise<Uint8Array | string> {
    if (this.ended !== null) return Promise.resolve(this.ended);
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      for (const h of this.handles) h?.ref?.();
      const head = Buffer.alloc(4);
      head.writeUInt32LE(input.length);
      this.child.stdin!.write(head);
      this.child.stdin!.write(input);
    });
  }

  private answer(): void {
    for (;;) {
      const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
      this.chunks = [all];
      if (all.length < 8) return;
      const status = all.readUInt32LE(0);
      const length = all.readUInt32LE(4);
      if (all.length < 8 + length) return;
      const body = all.subarray(8, 8 + length);
      this.chunks = [all.subarray(8 + length)];
      this.waiting.shift()?.(status === 0 ? new Uint8Array(body) : `the resident GPU pass did not run: ${body.toString()}`);
      if (this.waiting.length === 0) this.idle();
    }
  }

  close(): void {
    this.child.stdin!.end();
  }
}

let passHost: PassHost | null = null;
let hostStarts = 0;

function residentHost(probe: MetalAffinePassProbe): PassHost {
  if (!passHost || !passHost.alive) {
    passHost = new PassHost(probe.hostPath!, probe.kernelPath!);
    hostStarts++;
  }
  return passHost;
}

/**
 * How many host programs this process has used: started, or found resident and connected to. One
 * is enough for every pass, unless one ended.
 */
export function passHostStarts(): number {
  return hostStarts;
}

// ───────────────────────────── resident between commands ─────────────────────────────
//
// The host program can outlive the command: `--listen` keeps its device and kernel on a Unix socket
// (mode 0600) named by the program's path, and each pass is one connection with the same exchange
// as `--serve`. A command that finds no host there starts one, detached; it leaves after
// AQ_RESIDENT_IDLE_SECONDS (default 600) without a connection. AQ_RESIDENT_HOST=0 keeps a host per
// process. Measured (M1 Pro, 2026-12-13): making the device and the kernel took about 50 ms of a
// 100 ms aq intention command.

let attachedSocket: string | null = null;
/** When this process last started a listener on a socket: a second is started only after 15 s. */
const listenerStarted = new Map<string, number>();

function passSocketPath(hostPath: string): string | null {
  if (process.env.AQ_RESIDENT_HOST === '0' || process.platform === 'win32') return null;
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  const p = join(tmpdir(), `aqa-${uid}-${createHash('sha256').update(hostPath).digest('hex').slice(0, 16)}.sock`);
  return Buffer.byteLength(p) < 100 ? p : null;
}

function startListener(probe: MetalAffinePassProbe, sock: string): void {
  const last = listenerStarted.get(sock);
  if (last !== undefined && performance.now() - last < 15_000) return;
  listenerStarted.set(sock, performance.now());
  const idle = Number(process.env.AQ_RESIDENT_IDLE_SECONDS ?? 600);
  const child = spawn(probe.hostPath!, [probe.kernelPath!, '--listen', sock, String(Number.isFinite(idle) && idle > 0 ? Math.floor(idle) : 600)], { detached: true, stdio: 'ignore' });
  child.on('error', () => undefined);
  child.unref();
}

/** One pass on the resident host: the answer, a failure message, or null when no host answered. */
function passOverSocket(sock: string, input: Uint8Array): Promise<Uint8Array | string | null> {
  return new Promise((resolveIt) => {
    const c = createConnection(sock);
    const chunks: Buffer[] = [];
    let have = 0;
    let done = false;
    const finish = (v: Uint8Array | string | null) => {
      if (done) return;
      done = true;
      c.destroy();
      resolveIt(v);
    };
    c.on('connect', () => {
      const head = Buffer.alloc(4);
      head.writeUInt32LE(input.length);
      c.write(head);
      c.write(input);
    });
    c.on('data', (d: Buffer) => {
      chunks.push(d);
      have += d.length;
      if (have < 8) return;
      const all = Buffer.concat(chunks);
      const status = all.readUInt32LE(0);
      const length = all.readUInt32LE(4);
      if (all.length < 8 + length) return;
      const body = all.subarray(8, 8 + length);
      finish(status === 0 ? new Uint8Array(body) : `the resident GPU pass did not run: ${body.toString()}`);
    });
    c.on('error', () => finish(null));
    c.on('close', () => finish(null));
  });
}

/** Make sure a resident host listens (starting one when none does). Returns its socket, or null. */
function attachResident(probe: MetalAffinePassProbe): string | null {
  const sock = passSocketPath(probe.hostPath!);
  if (!sock) return null;
  if (attachedSocket !== sock) {
    if (!existsSync(sock)) startListener(probe, sock);
    attachedSocket = sock;
    hostStarts++;
  }
  return sock;
}

async function runResident(probe: MetalAffinePassProbe, input: Uint8Array): Promise<Uint8Array | string | null> {
  const sock = attachResident(probe);
  if (!sock) return null;
  const first = await passOverSocket(sock, input);
  if (first !== null) return first;
  // no host there (or one that left as this command came): start one and wait for its socket
  startListener(probe, sock);
  const t0 = performance.now();
  while (performance.now() - t0 < 15_000) {
    await new Promise((r) => setTimeout(r, 5));
    if (!existsSync(sock)) continue;
    const got = await passOverSocket(sock, input);
    if (got !== null) return got;
  }
  return null;
}

/**
 * Start the resident host program now, when the machine has one, so that its device and kernel
 * are made while the host prepares its requests. Returns whether a host program is resident.
 */
export function warmPassHost(): boolean {
  const probe = metalAffinePassAvailable();
  if (!probe.available) return false;
  if (attachResident(probe)) return true;
  residentHost(probe);
  return true;
}

/** End the resident host program. A later pass starts a new one. */
export function closePassHost(): void {
  passHost?.close();
  passHost = null;
}

/** The raw bytes the host program wrote, or the reason there are none. */
function runOnMetal(requests: readonly PassRequest[], ctx: EgressContext): Promise<Uint8Array | string> {
  const probe = metalAffinePassAvailable();
  if (!probe.available || !probe.hostPath || !probe.kernelPath) return Promise.resolve(probe.reason ?? 'no resident GPU pass');
  const input = hostInput(requests, ctx);
  return runResident(probe, input).then((got) => got ?? residentHost(probe).run(input));
}

// ───────────────────────────── one pass ─────────────────────────────

function readAnswers(requests: readonly PassRequest[], words: Uint32Array): (AffineDetail[] | AffineSummary | TableAnswer[] | FieldAnswer[])[] | null {
  const answers: (AffineDetail[] | AffineSummary | TableAnswer[] | FieldAnswer[])[] = [];
  let at = 0;
  for (const r of requests) {
    if (isField(r)) {
      const shapes: FieldAnswer[] = [];
      for (const c of r.cases) {
        const got = readFieldAnswer(c, words, at);
        if (!got) return null;
        shapes.push(got.answer);
        at = got.next;
      }
      answers.push(shapes);
      continue;
    }
    if (isTable(r)) {
      const tables: TableAnswer[] = [];
      for (const c of r.cases) {
        const m = c.modulus;
        const claims = c.claims?.length ?? 0;
        const setWords = Math.ceil(m / 32);
        if (at + TABLE_WORDS + claims + setWords > words.length) return null;
        const [kind, count, passed, rounds] = words.subarray(at, at + TABLE_WORDS);
        const claimsHold = Array.from(words.subarray(at + TABLE_WORDS, at + TABLE_WORDS + claims), (v) => v === 1);
        const bits = words.subarray(at + TABLE_WORDS + claims, at + TABLE_WORDS + claims + setWords);
        at += TABLE_WORDS + claims + setWords;
        const omega: number[] = [];
        for (let x = 0; x < m; x++) if ((bits[x >> 5] >>> (x & 31)) & 1) omega.push(x);
        if (omega.length !== count) return null;
        tables.push({ kind: kind === 1 ? 'composed' : 'failed', omega, elements: m, passed, rounds, ...(c.claims ? { claimsHold } : {}) });
      }
      answers.push(tables);
      continue;
    }
    if (!r.detail) {
      const claims = r.claims?.length ?? 0;
      if (at + SUMMARY_WORDS + claims > words.length) return null;
      const [cases, units, nonUnits, failed, elements] = words.subarray(at, at + SUMMARY_WORDS);
      const claimsHold = Array.from(words.subarray(at + SUMMARY_WORDS, at + SUMMARY_WORDS + claims), (v) => v === 1);
      at += SUMMARY_WORDS + claims;
      answers.push({ cases, units, nonUnits, failed, elements, ...(r.claims ? { claimsHold } : {}) });
      continue;
    }
    const details: AffineDetail[] = [];
    for (const c of r.cases) {
      if (at + DETAIL_WORDS > words.length) return null;
      const [kind, A, B, p1, p2, found, passed, claimOk] = words.subarray(at, at + DETAIL_WORDS);
      at += DETAIL_WORDS;
      const claim = claimOk === 2 ? {} : { claimedStartHolds: claimOk === 1 };
      if (kind === 1) details.push({ kind: 'unit', A, B, alpha: p1, beta: p2, ...(found === NONE ? {} : { start: found }), elements: c.modulus, passed, ...claim });
      else if (kind === 2) details.push({ kind: 'non_unit', A, B, divisor: p1, noStartFor: found, elements: c.modulus, passed, ...claim });
      else details.push({ kind: 'failed', A, B, elements: c.modulus, passed, ...claim });
    }
    answers.push(details);
  }
  return at === words.length ? answers : null;
}

/**
 * Run the requests as one pass. `backend`: `auto` (the GPU pass when the machine has one), `metal`
 * or `reference`. `alterEgress` is the negative_control hook: it gets a copy of the bytes that
 * left the pass, before the host opens them.
 */
export async function runAffinePass(
  requests: readonly PassRequest[],
  opts: { backend?: 'auto' | 'metal' | 'reference'; alterEgress?: (raw: Uint8Array) => Uint8Array } = {},
): Promise<AffinePassResult> {
  const t0 = performance.now();
  const want = opts.backend ?? 'auto';
  const cases = requests.reduce((s, r) => s + r.cases.length, 0);
  const empty = (backend: AffinePassResult['backend'], fallbackReason: string | null, outsideDomain: string | null, reason: string): AffinePassResult => ({
    backend, device: null, fallbackReason, outsideDomain, requests: requests.length, cases, elements: 0, passMs: 0, dispatchMs: 0, setupMs: 0, warm: false, wallMs: performance.now() - t0,
    egress: { verified: false, reason, frames: 0, frameBytes: 0, payloadBytes: 0, intermediateEgressBytes: 0 }, answers: [], resultWords: new Uint32Array(0),
  });
  const outside = affinePassOutsideDomain(requests);
  if (outside) return empty(want === 'reference' ? 'cpu-reference' : 'metal-resident-gpu', null, outside, 'nothing was sent: outside the domain of the pass');

  const ctx: EgressContext = { key: newEgressKey(), epoch: 1, chainPrev: 0n };
  const request = bytesOf(requestWords(requests));
  let backend: AffinePassResult['backend'] = 'cpu-reference';
  let fallbackReason: string | null = null;
  let raw: Uint8Array | null = null;
  if (want !== 'reference') {
    const out = await runOnMetal(requests, ctx);
    if (typeof out === 'string') {
      if (want === 'metal') return empty('metal-resident-gpu', null, null, out);
      fallbackReason = out;
    } else {
      raw = out;
      backend = 'metal-resident-gpu';
    }
  }
  if (!raw) {
    const payload = referencePayload(requests);
    const elements = payload[1];
    raw = sealEgress(bytesOf(payload), { ...ctx, shard: 0, q: 0n, p: BigInt(elements), request });
  }
  if (opts.alterEgress) raw = opts.alterEgress(raw.slice());

  const e = openEgress(raw, { ...ctx, request });
  const egress = { verified: e.verified, reason: e.reason, frames: e.frameBytes > 0 ? 1 : 0, frameBytes: e.frameBytes, payloadBytes: e.payloadBytes, intermediateEgressBytes: e.intermediateEgressBytes };
  const refused = (reason: string): AffinePassResult => ({ ...empty(backend, fallbackReason, null, reason), egress: { ...egress, verified: false, reason } });
  if (!e.verified) return refused(e.reason);
  if (e.payload.length % 4 !== 0 || e.payload.length < HEADER_WORDS * 4) return refused('the payload is not the words of a pass');
  const words = new Uint32Array(e.payload.buffer.slice(e.payload.byteOffset, e.payload.byteOffset + e.payload.length));
  const [magic, elements, passCases, passNs, dispatchNs, setupUs, warm, nameWords] = words;
  if (magic !== MAGIC || passCases !== cases || HEADER_WORDS + nameWords > words.length) return refused('the payload is not the words of this pass');
  const nameBytes = new Uint8Array(words.buffer, HEADER_WORDS * 4, nameWords * 4);
  const device = Buffer.from(nameBytes).toString('utf8').replace(/\0+$/, '') || null;
  const resultWords = words.slice(HEADER_WORDS + nameWords);
  const answers = readAnswers(requests, resultWords);
  if (!answers) return refused('the payload does not hold one answer for each request');
  return {
    backend, device, fallbackReason, outsideDomain: null, requests: requests.length, cases, elements,
    passMs: passNs / 1e6, dispatchMs: dispatchNs / 1e6, setupMs: setupUs / 1e3, warm: warm === 1, wallMs: performance.now() - t0,
    egress, answers, resultWords,
  };
}
