// Authored by: @greebledmind
/*
 * rv32_softspace.c: the RV32 word law in the C11 softspace substrate (aquarius-ramblings canon v2),
 * beside the JavaScript law (src/rv32WordLaw.ts, unchanged). aq runs a program here by default
 * (src/softspaceRunEgress.ts); `--law word` selects the JavaScript law.
 *
 * The same law: RV32IM user level from memory, one instruction per step, the same window, devices
 * (UART at 0x10000000, line status at 0x10000005, syscon at 0x11100000), faults and messages, and
 * the same halt address. A run here and a run under the JavaScript law give the same result, the
 * same output and the same instruction count.
 *
 * The canon's placement (playbook §3, INV-003 trust seam; §1 invariants):
 *   - persistent state is sealed in Pass-H at rest: the window is loaded through an SsVault
 *     (Particle16 carriers, keyed MAC, ordered SipHash-2-4-128 anti-splice seal) and read back
 *     verified; the state at the end is committed to the vault as the next epoch. The hot loop
 *     works on the verified state in place (no per-access seal or unseal: the INV-015 mistake M1);
 *   - rollback is a sparse undo log (N5): a step records only what the state after it does not
 *     hold (part 1): nothing for an update invertible in place, a 2-bit tag for an old value that
 *     is unchanged or zero, the old value otherwise; for a store the same for the old bytes; for a
 *     transfer, the position it came from; one bit for a UART read. The rewind replays the log
 *     backwards and must give memcmp == 0 against the state at the start (invariant 4);
 *   - no disk I/O and no output during the run (invariant 1, Highwayman §4): the program's UART
 *     bytes stay in memory. At the end this host writes one payload, the run's record and the
 *     program's output, under one 88-byte HWM1 frame sealed with the request's key
 *     (HIGHWAYMAN_C, src/highwayman.ts); the program's own frames are inside its output.
 *
 * Request on stdin (little-endian words): "AQX1", version 1, window bytes, step limit, flags
 * (1: rewind), 16-byte key, segments (count; address, length, bytes), pc, halt, x1..x31, the
 * input tape (length, bytes), probe addresses (count; addresses: words read at the end, before
 * the rewind). Response on stdout: the payload (record, then output) and its frame.
 */
/* Feature-test macros, set before the first system header. This host is built with -std=c11, which
   on glibc and musl leaves only ISO C visible, and on Darwin hides the BSD names once a POSIX level
   is chosen:
     _POSIX_C_SOURCE 200809L   clock_gettime, CLOCK_MONOTONIC and struct timespec (now_ms)
     _DEFAULT_SOURCE           MAP_ANON / MAP_ANONYMOUS and MAP_NORESERVE on glibc and musl
     _DARWIN_C_SOURCE          MAP_ANON on Darwin, beside _POSIX_C_SOURCE
   A build that already chose a level (-D...) keeps its choice. */
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#ifndef _DEFAULT_SOURCE
#define _DEFAULT_SOURCE 1
#endif
#if defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE 1
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/mman.h>
#include <dlfcn.h>
#include "softspace_universal_substrate.h"

#if !defined(MAP_ANON) && defined(MAP_ANONYMOUS)
#define MAP_ANON MAP_ANONYMOUS
#endif

/* the egress of this host: bytes go to one buffer, written once at the end */
static unsigned char *egress_buf;
static size_t egress_len, egress_cap;
static void softspace_out(int b) {
  if (egress_len == egress_cap) {
    egress_cap = egress_cap ? 2 * egress_cap : 1 << 16;
    egress_buf = realloc(egress_buf, egress_cap);
    if (!egress_buf) exit(3);
  }
  egress_buf[egress_len++] = (unsigned char)b;
}
#include "softspace_highwayman_native.h"

#define BASE 0x80000000u
#define UART 0x10000000u
#define LSR 0x10000005u
#define SYSCON 0x11100000u

static uint8_t *ram;
static uint32_t window;
static inline int in_range_q(uint32_t a) { return a >= BASE && (uint64_t)(a - BASE) + 4 <= window && !(a & 3); }
static uint32_t x[32];
static uint32_t pc;
static uint8_t *in_tape; static uint32_t in_len, in_pos;
static uint8_t *out_tape; static uint32_t out_len, out_cap;
static int syscon_set; static uint32_t syscon_v;
static uint64_t steps;
static char reason[160];
/* history, in bits by kind (the ledger's columns, counted as the JavaScript law counts them) */
static uint64_t bits_value, bits_tag, bits_place, bits_control, bits_device, mem_log_bits, full_steps, transfers, peak_bits, entries, peak_entries;

/* the undo log: per step a 16-bit kind, then the bytes it names */
static uint8_t *ulog; static size_t ulen, ucap;
/* the log and the entry starts are reserved once as address space (pages are committed as they are
   touched), so they grow without ever being copied */
/* *got is the space that was reserved: the request, or what the fallback could take. The callers keep
   it as their capacity, so a host that refuses the reservation ends a long run with exit 3 at that
   capacity and never writes past it. Linux refuses a reservation larger than RAM and swap under its
   default overcommit rule unless the mapping is MAP_NORESERVE. */
static void *reserve_space(size_t bytes, size_t *got) {
  void *p = MAP_FAILED;
#ifdef MAP_ANON
  int flags = MAP_PRIVATE | MAP_ANON;
#ifdef MAP_NORESERVE
  flags |= MAP_NORESERVE;
#endif
  p = mmap(NULL, bytes, PROT_READ | PROT_WRITE, flags, -1, 0);
#endif
  if (p == MAP_FAILED) {
    if (bytes > ((size_t)1 << 30)) bytes = (size_t)1 << 30;
    p = malloc(bytes);
    if (!p) exit(3);
  }
  *got = bytes;
  return p;
}
#define LOG_SPACE ((size_t)1 << 36)
static inline void uput(const void *p, size_t n) {
  if (__builtin_expect(ulen + n > ucap, 0)) {
    if (ulog) exit(3);
    ulog = reserve_space(LOG_SPACE, &ucap);
    if (ulen + n > ucap) exit(3);
  }
  memcpy(ulog + ulen, p, n);
  ulen += n;
}
/* kind: rd record (2 bits) | store record (2 bits) | control (2 bits) | uart out | uart in consumed | syscon
   rd/store: 0 nothing (in place or unchanged), 1 zero, 2 the old value in full, 3 a place (one byte: register k, or 32 + stack slot)
   control: 0 nothing (one way in), 1 the way's index (two bytes), 2 irregular (the source pc | added) */
enum { R_ZERO = 1, R_FULL = 2, R_PLACE = 3, S_SHIFT = 2, C_SHIFT = 4, C_WAY = 1, C_IRR = 2, K_OUT = 1 << 6, K_IN = 1 << 7, K_SYS = 1 << 8, K_REGION = 1 << 9, K_FT = 1 << 10 };
/* K_FT: the step came from the word before (p = q - 4). It is derivable from the ways (it adds no information,
   and no bits are counted for it); the rewind uses it to skip the lookup. */

/* certified loop regions (src/certifiedRegionRun.ts): at the head with the counter at n >= 2, the state
   becomes r_{n-1}(U) x, r = t^{n-1} mod chi over Z/2^32, and the counter 1; the last iteration runs as written.
   The log keeps the region and n - 1; the rewind applies r_{n-1}(U^-1). */
#define RMAX 8
typedef struct { uint32_t head, branch, counter, d, vars[RMAX], chi[RMAX + 1], chiInv[RMAX + 1], U[RMAX * RMAX], Uinv[RMAX * RMAX]; uint64_t jumps, skipped, products; } region_t;
static region_t *regions; static uint32_t nregions;
/* r = t^e mod chi (chi monic, degree d), coefficients mod 2^32; returns the products */
static uint64_t power_rem(const uint32_t *chi, uint32_t d, uint32_t e, uint32_t *r) {
  uint32_t base[RMAX] = {0}, t[2 * RMAX];
  uint64_t products = 0;
  memset(r, 0, 4 * d);
  r[0] = 1;
  if (d == 1) base[0] = 0u - chi[0]; else base[1] = 1;
  for (; e; e >>= 1) {
    for (int pass = 0; pass < 2; pass++) {
      if (pass == 0 && !(e & 1)) continue;
      const uint32_t *a = pass == 0 ? r : base;
      memset(t, 0, sizeof t);
      for (uint32_t i = 0; i < d; i++) for (uint32_t j = 0; j < d; j++) t[i + j] += a[i] * base[j];
      products += (uint64_t)d * d;
      for (int k = 2 * (int)d - 2; k >= (int)d; k--) { const uint32_t f = t[k]; if (f) for (uint32_t i = 0; i <= d; i++) t[k - d + i] -= f * chi[i]; }
      memcpy(pass == 0 ? r : base, t, 4 * d);
    }
  }
  return products;
}
/* x <- r(A) x by Horner */
static uint64_t apply_poly(const uint32_t *r, const uint32_t *A, uint32_t d, uint32_t *xv) {
  uint32_t v[RMAX] = {0}, w[RMAX];
  for (int k = (int)d - 1; k >= 0; k--) {
    for (uint32_t i = 0; i < d; i++) { uint32_t s = 0; for (uint32_t j = 0; j < d; j++) s += A[i * d + j] * v[j]; w[i] = s + r[k] * xv[i]; }
    memcpy(v, w, 4 * d);
  }
  memcpy(xv, v, 4 * d);
  return (uint64_t)d * d * d;
}
static void region_move(region_t *g, uint32_t e, int back) {
  uint32_t r[RMAX], xv[RMAX];
  g->products += power_rem(back ? g->chiInv : g->chi, g->d, e, r);
  for (uint32_t i = 0; i < g->d; i++) xv[i] = x[g->vars[i]];
  g->products += apply_poly(r, back ? g->Uinv : g->U, g->d, xv);
  for (uint32_t i = 0; i < g->d; i++) x[g->vars[i]] = xv[i];
}
static const int32_t STACK_OFFSETS[8] = {-8, -4, 4, 8, 12, 16, 20, 24};

/* the ways into a position: the code's direct edges (jal and branches, read at load), and the
   irregular arrivals seen so far (a bitmap over the window's words) */
static int32_t *pred_head, *pred_tail, *pred_next; static uint32_t *pred_src; static uint32_t npred, cpred;
static uint32_t *jalr_site; static uint32_t njalr;
static uint32_t *irr; static uint32_t nirr;
static inline uint32_t widx(uint32_t a) { return (a - BASE) >> 2; }
static inline int irr_has(uint32_t q) { return in_range_q(q) && (irr[widx(q) >> 5] >> (widx(q) & 31) & 1); }
static int bits_for(uint32_t n) { return n <= 1 ? 0 : 32 - __builtin_clz(n - 1); }
static int fault(const char *fmt, uint32_t a) { snprintf(reason, sizeof reason, fmt, a); return 0; }
static inline int in_range(uint32_t a, uint32_t n) { return a >= BASE && (uint64_t)(a - BASE) + n <= window; }
static inline int overlaps_device(uint32_t a, uint32_t n) {
  return ((uint64_t)a < UART + 8 && (uint64_t)a + n > UART) || ((uint64_t)a < SYSCON + 4 && (uint64_t)a + n > SYSCON);
}
static inline uint32_t ld(uint32_t a, uint32_t n) {
  const uint8_t *p = ram + (a - BASE);
  return n == 4 ? (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24 : n == 2 ? (uint32_t)p[0] | (uint32_t)p[1] << 8 : p[0];
}
static inline void st(uint32_t a, uint32_t n, uint32_t v) {
  uint8_t *p = ram + (a - BASE);
  p[0] = (uint8_t)v;
  if (n > 1) p[1] = (uint8_t)(v >> 8);
  if (n > 2) { p[2] = (uint8_t)(v >> 16); p[3] = (uint8_t)(v >> 24); }
}
static inline uint32_t sext(uint32_t v, int bits) { return (uint32_t)((int32_t)(v << (32 - bits)) >> (32 - bits)); }

typedef enum { OP_ILL, OP_LUI, OP_AUIPC, OP_JAL, OP_JALR, OP_BR, OP_LD, OP_ST, OP_IMM, OP_REG, OP_FENCE } kind_t;

static const char *illegal_why(uint32_t w) {
  const uint32_t opc = w & 0x7f, f3 = (w >> 12) & 7, f7 = w >> 25;
  switch (opc) {
    case 0x67: return "jalr funct3";
    case 0x63: return "branch funct3";
    case 0x03: return "load funct3";
    case 0x23: return "store funct3";
    case 0x13: return f3 == 1 ? "slli funct7" : "srli/srai funct7";
    case 0x33: return "funct7/funct3";
    case 0x0f: return "fence.i and other fences are outside user-level RV32IM";
    case 0x73: return "ecall, ebreak and CSRs are outside user-level RV32IM";
    case 0x2f: return "the A extension is outside RV32IM";
  }
  (void)f7;
  return NULL;
}
static kind_t classify(uint32_t w) {
  const uint32_t opc = w & 0x7f, f3 = (w >> 12) & 7, f7 = w >> 25;
  switch (opc) {
    case 0x37: return OP_LUI;
    case 0x17: return OP_AUIPC;
    case 0x6f: return OP_JAL;
    case 0x67: return f3 ? OP_ILL : OP_JALR;
    case 0x63: return (f3 == 2 || f3 == 3) ? OP_ILL : OP_BR;
    case 0x03: return (f3 == 3 || f3 > 5) ? OP_ILL : OP_LD;
    case 0x23: return f3 > 2 ? OP_ILL : OP_ST;
    case 0x13:
      if (f3 == 1 && f7 != 0) return OP_ILL;
      if (f3 == 5 && f7 != 0 && f7 != 32) return OP_ILL;
      return OP_IMM;
    case 0x33: return (f7 == 0 || f7 == 1 || (f7 == 32 && (f3 == 0 || f3 == 5))) ? OP_REG : OP_ILL;
    case 0x0f: return f3 ? OP_ILL : OP_FENCE;
  }
  return OP_ILL;
}
static int illegal(uint32_t w) {
  const char *why = illegal_why(w);
  char buf[64];
  if (!why) { snprintf(buf, sizeof buf, "opcode 0x%x", w & 0x7f); why = buf; }
  snprintf(reason, sizeof reason, "illegal instruction 0x%08x: %s", w, why);
  return 0;
}

static uint32_t alu(uint32_t f3, uint32_t f7, uint32_t a, uint32_t b, int reg) {
  if (reg && f7 == 1) {
    const int32_t sa = (int32_t)a, sb = (int32_t)b;
    switch (f3) {
      case 0: return a * b;
      case 1: return (uint32_t)(((int64_t)sa * (int64_t)sb) >> 32);
      case 2: return (uint32_t)(((int64_t)sa * (int64_t)(uint64_t)b) >> 32);
      case 3: return (uint32_t)(((uint64_t)a * (uint64_t)b) >> 32);
      case 4: return b == 0 ? 0xffffffffu : (a == 0x80000000u && b == 0xffffffffu) ? a : (uint32_t)(sa / sb);
      case 5: return b == 0 ? 0xffffffffu : a / b;
      case 6: return b == 0 ? a : (a == 0x80000000u && b == 0xffffffffu) ? 0 : (uint32_t)(sa % sb);
      default: return b == 0 ? a : a % b;
    }
  }
  switch (f3) {
    case 0: return (reg && f7 == 32) ? a - b : a + b;
    case 1: return a << (b & 31);
    case 2: return (int32_t)a < (int32_t)b;
    case 3: return a < b;
    case 4: return a ^ b;
    case 5: return f7 == 32 ? (uint32_t)((int32_t)a >> (b & 31)) : a >> (b & 31);
    case 6: return a | b;
    default: return a & b;
  }
}
/* rd ← rd ⊕ c, rd + c or rd − c with c not rd: invertible in place (the JavaScript law's isInPlace) */
static int in_place(uint32_t w) {
  const uint32_t opc = w & 0x7f, rd = (w >> 7) & 31, f3 = (w >> 12) & 7, rs1 = (w >> 15) & 31, rs2 = (w >> 20) & 31, f7 = w >> 25;
  if (!rd) return 0;
  if (opc == 0x13 && (f3 == 0 || f3 == 4)) return rs1 == rd;
  if (opc == 0x33 && f7 == 0 && (f3 == 0 || f3 == 4)) return (rs1 == rd) != (rs2 == rd);
  if (opc == 0x33 && f7 == 32 && f3 == 0) return rs1 == rd && rs2 != rd;
  return 0;
}

/* ── the decoded library (roadmap part 3, on the native law) ──────────────────────────
   Each code word in [code_lo, code_hi) is decoded once into an entry. The entry is certified by a
   separate encoder: the fields re-encode to the word, or the entry is not used. A fetch uses the entry
   only while the word in memory is still its `w`; anything else (code written at run time) decodes as
   before. The ways into each word (fall-through, the table's sources) are computed once too; a store
   into the code range sends both directions to the live computation for the rest of the run. */
typedef struct { uint32_t w, imm; uint8_t kind, rd, rs1, rs2, f3, f7, inplace, ok; } entry_t;
static entry_t *lib; static uint32_t lib_lo, lib_hi, lib_built, lib_certified, lib_refused;
static uint64_t lib_hits, lib_misses;
static int32_t *ways_at; static uint32_t *ways_flat; static uint8_t *ways_n, *ways_has, *ways_ft; static int code_dirty;
/* per source word: the target its direct edge enters and its index among that target's ways */
static uint32_t *src_tgt; static uint16_t *src_idx;
static int in_place(uint32_t w);
static uint32_t imm_of(uint32_t w, kind_t k) {
  switch (k) {
    case OP_LUI: case OP_AUIPC: return w & 0xfffff000u;
    case OP_JAL: return (uint32_t)((((int32_t)w >> 31) << 20) | (((w >> 12) & 255) << 12) | (((w >> 20) & 1) << 11) | (((w >> 21) & 1023) << 1));
    case OP_BR: return (uint32_t)((((int32_t)w >> 31) << 12) | (((w >> 7) & 1) << 11) | (((w >> 25) & 63) << 5) | (((w >> 8) & 15) << 1));
    case OP_ST: return (uint32_t)((((int32_t)w >> 25) << 5) | ((w >> 7) & 31));
    default: return (uint32_t)((int32_t)w >> 20);
  }
}
static void decode_entry(uint32_t w, entry_t *e) {
  const kind_t k = classify(w);
  e->w = w; e->kind = (uint8_t)k; e->rd = (w >> 7) & 31; e->f3 = (w >> 12) & 7; e->rs1 = (w >> 15) & 31; e->rs2 = (w >> 20) & 31; e->f7 = w >> 25;
  e->imm = imm_of(w, k); e->inplace = (uint8_t)in_place(w); e->ok = 1;
}
static const uint32_t OPC[] = {0, 0x37, 0x17, 0x6f, 0x67, 0x63, 0x03, 0x23, 0x13, 0x33, 0x0f};
/* the kernel: an encoder written from the instruction formats, independent of decode_entry */
static int certify_entry(const entry_t *e) {
  if (e->kind == OP_ILL) return 0;
  const uint32_t i = e->imm, op = OPC[e->kind];
  uint32_t w;
  switch (e->kind) {
    case OP_LUI: case OP_AUIPC: w = (i & 0xfffff000u) | (uint32_t)e->rd << 7 | op; break;
    case OP_JAL: w = ((i >> 20) & 1) << 31 | ((i >> 1) & 1023) << 21 | ((i >> 11) & 1) << 20 | ((i >> 12) & 255) << 12 | (uint32_t)e->rd << 7 | op; break;
    case OP_BR: w = ((i >> 12) & 1) << 31 | ((i >> 5) & 63) << 25 | (uint32_t)e->rs2 << 20 | (uint32_t)e->rs1 << 15 | (uint32_t)e->f3 << 12 | ((i >> 1) & 15) << 8 | ((i >> 11) & 1) << 7 | op; break;
    case OP_ST: w = ((i >> 5) & 127) << 25 | (uint32_t)e->rs2 << 20 | (uint32_t)e->rs1 << 15 | (uint32_t)e->f3 << 12 | (i & 31) << 7 | op; break;
    case OP_REG: w = (uint32_t)e->f7 << 25 | (uint32_t)e->rs2 << 20 | (uint32_t)e->rs1 << 15 | (uint32_t)e->f3 << 12 | (uint32_t)e->rd << 7 | op; break;
    default: w = (i & 4095) << 20 | (uint32_t)e->rs1 << 15 | (uint32_t)e->f3 << 12 | (uint32_t)e->rd << 7 | op; break;
  }
  /* I-type: the immediate's top bits carry f7 and the shift amount, so the whole word re-encodes */
  return w == e->w;
}
static entry_t scratch_entry;
/* while no store has reached the code range, the certified entry is the word in memory: no read needed */
static inline const entry_t *clean_entry(uint32_t p) {
  if (code_dirty || p - lib_lo >= lib_hi - lib_lo) return 0;
  const entry_t *e = &lib[(p - lib_lo) >> 2];
  return e->ok ? e : 0;
}
static inline const entry_t *entry_for(uint32_t p, uint32_t w) {
  if (p - lib_lo < lib_hi - lib_lo) {
    const entry_t *e = &lib[(p - lib_lo) >> 2];
    if (e->ok && e->w == w) { lib_hits++; return e; }
  }
  lib_misses++;
  decode_entry(w, &scratch_entry);
  return &scratch_entry;
}

static int falls_through(uint32_t a) {
  if ((a & 3) || overlaps_device(a, 4) || !in_range(a, 4)) return 0;
  const uint32_t w = ld(a, 4);
  const kind_t k = classify(w);
  return k != OP_ILL && k != OP_JAL && k != OP_JALR;
}
#define IRREGULAR 0xffffffffu
/* the ways into q, in order: fall-through, the table's sources, irregular; returns the count, or -1 for "fall-through only" */
static int ways_into_live(uint32_t q, uint32_t *ways, int cap) {
  const int32_t h = in_range_q(q) ? pred_head[widx(q)] : -1;
  const int ir = irr_has(q);
  if (h < 0 && !ir) return -1;
  int n = 0;
  const uint32_t ft = q - 4;
  if (falls_through(ft)) ways[n++] = ft;
  for (int32_t e = h; e >= 0 && n < cap - 1; e = pred_next[e]) if (pred_src[e] != ft) ways[n++] = pred_src[e];
  if (ir) ways[n++] = IRREGULAR;
  return n;
}
static int ways_into(uint32_t q, uint32_t *ways, int cap) {
  if (code_dirty || !ways_at || q - lib_lo >= lib_hi - lib_lo || (q & 3)) return ways_into_live(q, ways, cap);
  const uint32_t i = (q - lib_lo) >> 2;
  const int ir = irr_has(q);
  if (!ways_has[i] && !ir) return -1;
  int n = ways_n[i] < cap - 1 ? ways_n[i] : cap - 1;
  const uint32_t *src = ways_flat + ways_at[i];
  for (int k = 0; k < n; k++) ways[k] = src[k];
  if (ir) ways[n++] = IRREGULAR;
  return n;
}
static void build_library(uint32_t lo, uint32_t hi) {
  lib_lo = lo & ~3u; lib_hi = hi < lib_lo ? lib_lo : (hi + 3) & ~3u;
  const uint32_t nw = (lib_hi - lib_lo) >> 2;
  lib = calloc(nw ? nw : 1, sizeof *lib);
  ways_at = malloc((nw ? nw : 1) * 4); ways_n = calloc(nw ? nw : 1, 1); ways_has = calloc(nw ? nw : 1, 1); ways_ft = calloc(nw ? nw : 1, 1);
  src_tgt = calloc(nw ? nw : 1, 4); src_idx = calloc(nw ? nw : 1, 2);
  uint32_t *tmp = malloc(64 * 4), cap = 1024, len = 0;
  ways_flat = malloc(cap * 4);
  for (uint32_t i = 0; i < nw; i++) {
    const uint32_t p = lib_lo + 4 * i;
    if (in_range(p, 4) && !overlaps_device(p, 4)) {
      decode_entry(ld(p, 4), &lib[i]);
      lib_built++;
      if (certify_entry(&lib[i])) lib_certified++; else { lib[i].ok = 0; lib_refused++; }
    }
    const int n = ways_into_live(p, tmp, 64);
    ways_has[i] = n >= 0;
    const int real = n < 0 ? 0 : (n && tmp[n - 1] == IRREGULAR ? n - 1 : n);
    if (len + (uint32_t)real > cap) { while (len + (uint32_t)real > cap) cap *= 2; ways_flat = realloc(ways_flat, cap * 4); }
    ways_at[i] = (int32_t)len; ways_n[i] = (uint8_t)real;
    for (int k = 0; k < real; k++) ways_flat[len++] = tmp[k];
    ways_ft[i] = real > 0 && tmp[0] == p - 4 && falls_through(p - 4);
    for (int k = ways_ft[i]; k < real; k++) {
      const uint32_t sw_ = tmp[k];
      if (sw_ - lib_lo < lib_hi - lib_lo && !(sw_ & 3)) { src_tgt[(sw_ - lib_lo) >> 2] = p; src_idx[(sw_ - lib_lo) >> 2] = (uint16_t)k; }
    }
  }
  free(tmp);
}

/* the arrival of p at q: the way's index, -2 for "fall-through only, nothing to record", -1 for not a listed way; *np the ways' count */
static inline int arrival(uint32_t q, uint32_t p, int fall, int *np) {
  if (!code_dirty && ways_at && q - lib_lo < lib_hi - lib_lo && !(q & 3)) {
    const uint32_t i = (q - lib_lo) >> 2;
    const uint32_t wi = (q - BASE) >> 2;
    const int ir = (int)(irr[wi >> 5] >> (wi & 31) & 1);
    if (!ways_has[i] && !ir) { *np = -1; return fall ? -2 : -1; }
    *np = ways_n[i] + ir;
    if (p == q - 4 && ways_ft[i]) return 0;
    if (p - lib_lo < lib_hi - lib_lo && !(p & 3) && src_tgt[(p - lib_lo) >> 2] == q) return src_idx[(p - lib_lo) >> 2];
    return -1;
  }
  uint32_t ways[64];
  const int n = ways_into_live(q, ways, 64);
  *np = n;
  if (n < 0) return fall ? -2 : -1;
  for (int k = 0; k < n; k++) if (ways[k] == p) return k;
  return -1;
}
/* the source of way ix into q (ix < 0: the first way, or q - 4 when q is fall-through only) */
static inline uint32_t way_at(uint32_t q, int ix) {
  if (!code_dirty && ways_at && q - lib_lo < lib_hi - lib_lo && !(q & 3)) {
    const uint32_t i = (q - lib_lo) >> 2;
    if (ix < 0) { if (!ways_has[i] && !irr_has(q)) return q - 4; ix = 0; }
    return ix < ways_n[i] ? ways_flat[ways_at[i] + ix] : IRREGULAR;
  }
  uint32_t ways[64];
  const int n = ways_into_live(q, ways, 64);
  if (ix < 0) { if (n < 0) return q - 4; ix = 0; }
  return ways[ix];
}

static void irr_set(uint32_t q, int on) {
  uint32_t *wd = &irr[widx(q) >> 5]; const uint32_t m = 1u << (widx(q) & 31);
  if (on) { *wd |= m; nirr++; } else { *wd &= ~m; nirr--; }
}
/* where the state after the step holds `old` (n bytes): another register, or a stack word outside [ea, ea+en) */
static int find_place(uint32_t old, uint32_t n, uint32_t except, uint32_t ea, uint32_t en) {
  uint32_t m = 0;
  for (uint32_t k = 0; k < 32; k++) m |= (uint32_t)(x[k] == old) << k;
  m &= ~(1u | (1u << except));
  if (m) return __builtin_ctz(m);
  if (n != 4) return -1;
  const uint32_t sp = x[2];
  if (!(sp & 3) && sp - 8 >= BASE && in_range(sp - 8, 36) && !overlaps_device(sp - 8, 36)) {
    const uint8_t *base = ram + (sp - 8 - BASE);
    for (int j = 0; j < 8; j++) {
      const uint32_t a = sp + (uint32_t)STACK_OFFSETS[j];
      if (en && (uint64_t)a < (uint64_t)ea + en && (uint64_t)a + 4 > ea) continue;
      uint32_t v; memcpy(&v, base + (a - (sp - 8)), 4);
      if (v == old) return 32 + j;
    }
    return -1;
  }
  for (int j = 0; j < 8; j++) {
    const uint32_t a = sp + (uint32_t)STACK_OFFSETS[j];
    if ((a & 3) || (en && (uint64_t)a < (uint64_t)ea + en && (uint64_t)a + 4 > ea) || overlaps_device(a, 4) || !in_range(a, 4)) continue;
    if (ld(a, 4) == old) return 32 + j;
  }
  return -1;
}
static uint32_t read_place(int e, uint32_t n) {
  if (e < 32) return n == 4 ? x[e] : x[e] & ((1u << (8 * n)) - 1);
  return ld(x[2] + (uint32_t)STACK_OFFSETS[e - 32], 4);
}
static inline void count(uint64_t *col, uint64_t b) { *col += b; entries++; }

/* one step; 0 on a fault, with nothing changed */
/* keep = 1: the step records what part 1's scheme needs (the history contract). keep = 0: the run keeps its
   inputs instead (the start window, retained as SsVault epoch 1), so a step records nothing: Wolfram Fig. 3,
   "reversible lifting retains the inputs and writes the outputs into initialized targets". Both are one function,
   so their semantics cannot differ. */
static inline __attribute__((always_inline)) int step_k(const int keep) {
  const uint32_t p = pc;
  for (uint32_t gi = 0; gi < nregions; gi++) {
    region_t *g = &regions[gi];
    if (p != g->head || x[g->counter] < 2) continue;
    const uint32_t e = x[g->counter] - 1;
    region_move(g, e, 0);
    x[g->counter] = 1;
    g->jumps++; g->skipped += e;
    steps++;
    if (!keep) return 1;
    const uint16_t kind = K_REGION; uput(&kind, 2); uput(&gi, 4); uput(&e, 4);
    count(&bits_value, 32 + (nregions > 1 ? bits_for(nregions) : 0));
    const uint64_t hb = bits_value + mem_log_bits + bits_tag + bits_place + bits_control + bits_device;
    if (hb > peak_bits) peak_bits = hb;
    if (entries > peak_entries) peak_entries = entries;
    return 1;
  }
  if (p & 3) return fault("instruction address 0x%x is not aligned", p);
  const entry_t *E = clean_entry(p);
  uint32_t w;
  if (E) { w = E->w; lib_hits++; }
  else {
    if (overlaps_device(p, 4) || !in_range(p, 4)) return fault("no memory to fetch from at 0x%x", p);
    w = ld(p, 4);
    E = entry_for(p, w);
  }
  const kind_t k = (kind_t)E->kind;
  if (k == OP_ILL) return illegal(w);
  const uint32_t rd = E->rd, f3 = E->f3, rs1 = E->rs1, rs2 = E->rs2, f7 = E->f7;
  const uint32_t a = x[rs1], b = x[rs2];
  const uint32_t iimm = E->imm;
  uint32_t next = p + 4, value = 0;
  int writes = 0;
  uint16_t kind = 0;
  uint8_t extra[16]; int nx = 0;
  /* plan: compute everything that can fault before anything changes */
  uint32_t st_ad = 0, st_n = 0, st_v = 0; int st_mem = 0, st_dev = 0;
  int dev_read = 0;
  switch (k) {
    case OP_LUI: value = E->imm; writes = 1; break;
    case OP_AUIPC: value = p + E->imm; writes = 1; break;
    case OP_JAL: {
      const uint32_t t = p + E->imm;
      if (t & 3) return fault("jump to unaligned address 0x%x", t);
      value = next; next = t; writes = 1; break;
    }
    case OP_JALR: {
      const uint32_t t = (a + iimm) & 0xfffffffeu;
      if (t & 3) return fault("jump to unaligned address 0x%x", t);
      value = next; next = t; writes = 1; break;
    }
    case OP_BR: {
      int c;
      switch (f3) { case 0: c = a == b; break; case 1: c = a != b; break; case 4: c = (int32_t)a < (int32_t)b; break;
                    case 5: c = (int32_t)a >= (int32_t)b; break; case 6: c = a < b; break; default: c = a >= b; }
      if (c) {
        const uint32_t t = p + E->imm;
        if (t & 3) return fault("jump to unaligned address 0x%x", t);
        next = t;
      }
      break;
    }
    case OP_LD: {
      const uint32_t n = (f3 & 3) == 0 ? 1 : (f3 & 3) == 1 ? 2 : 4, sg = !(f3 & 4);
      const uint32_t ad = a + iimm;
      if (ad == UART || ad == LSR || ad == SYSCON) {
        if (ad == SYSCON) { snprintf(reason, sizeof reason, "load from syscon is not supported"); return 0; }
        uint32_t raw;
        if (ad == LSR) raw = 0x60u | (in_pos < in_len);
        else { dev_read = 1; raw = in_pos < in_len ? in_tape[in_pos] : 0; }
        value = sg ? sext(raw, 8 * n) : raw;
      } else {
        if (overlaps_device(ad, n)) { snprintf(reason, sizeof reason, "%u-byte load at 0x%x overlaps a device register", n, ad); return 0; }
        if (!in_range(ad, n)) return fault("load from 0x%x outside memory", ad);
        const uint32_t raw = ld(ad, n);
        value = sg ? sext(raw, 8 * n) : raw;
      }
      writes = 1;
      break;
    }
    case OP_ST: {
      const uint32_t n = f3 == 0 ? 1 : f3 == 1 ? 2 : 4;
      const uint32_t ad = a + E->imm, v = n == 4 ? b : b & ((1u << (8 * n)) - 1);
      if (ad == UART || ad == LSR || ad == SYSCON) {
        if (ad == LSR) { snprintf(reason, sizeof reason, "store to the UART line status register is not supported"); return 0; }
        st_dev = 1;
      } else {
        if (overlaps_device(ad, n)) { snprintf(reason, sizeof reason, "%u-byte store at 0x%x overlaps a device register", n, ad); return 0; }
        if ((uint64_t)ad < (uint64_t)p + 4 && (uint64_t)ad + n > p) return fault("store at 0x%x overwrites the instruction being executed", ad);
        if (!in_range(ad, n)) return fault("store to 0x%x outside memory", ad);
        st_mem = 1;
      }
      st_ad = ad; st_n = n; st_v = v;
      if (st_mem && (uint64_t)ad + n > lib_lo && ad < lib_hi) code_dirty = 1;
      break;
    }
    case OP_IMM: value = alu(f3, f7, a, (f3 == 1 || f3 == 5) ? rs2 : iimm, 0); writes = 1; break;
    case OP_REG: value = alu(f3, f7, a, b, 1); writes = 1; break;
    default: break;  /* fence */
  }
  /* memory and devices */
  if (!keep && st_mem) st(st_ad, st_n, st_v);
  else if (st_mem) {
    const uint32_t old = ld(st_ad, st_n);
    if (old == st_v) count(&bits_tag, 2);
    else if (old == 0) { kind |= R_ZERO << S_SHIFT; count(&bits_tag, 2); st(st_ad, st_n, st_v); }
    else {
      const int pl = find_place(old, st_n, 0, st_ad, st_n);
      if (pl >= 0) { kind |= R_PLACE << S_SHIFT; extra[nx++] = (uint8_t)pl; count(&bits_place, pl < 32 ? 7 : 6); }
      else { kind |= R_FULL << S_SHIFT; memcpy(extra + nx, &old, 4); nx += 4; count(&bits_value, 3); mem_log_bits += 8 * st_n; full_steps++; }
      st(st_ad, st_n, st_v);
    }
  } else if (st_dev) {
    if (st_ad == UART) {
      if (out_len == out_cap) { out_cap = out_cap ? 2 * out_cap : 1 << 16; out_tape = realloc(out_tape, out_cap); if (!out_tape) exit(3); }
      out_tape[out_len++] = (uint8_t)st_v;
      kind |= K_OUT;
    } else { syscon_set = 1; syscon_v = st_v; kind |= K_SYS; }
  }
  if (dev_read) { if (in_pos < in_len) { in_pos++; kind |= K_IN; } if (keep) count(&bits_device, 1); }
  /* the destination register */
  if (writes && rd) {
    const uint32_t old = x[rd];
    x[rd] = value;
    if (keep && !E->inplace) {
      if (old == value) count(&bits_tag, 2);
      else if (old == 0) { kind |= R_ZERO; count(&bits_tag, 2); }
      else {
        const int pl = find_place(old, 4, rd, 0, 0);
        if (pl >= 0) { kind |= R_PLACE; extra[nx++] = (uint8_t)pl; count(&bits_place, pl < 32 ? 7 : 6); }
        else { kind |= R_FULL; memcpy(extra + nx, &old, 4); nx += 4; count(&bits_value, 35); full_steps++; }
      }
    }
  }
  /* control: which way it arrived among the ways into next */
  if (next != p + 4) transfers++;
  if (!keep) { pc = next; steps++; return 1; }
  {
    const int jump = k == OP_JAL || k == OP_JALR;
    int n;
    const int idx = arrival(next, p, next == p + 4 && !jump, &n);
    if (idx == -2) { /* fall-through only: nothing */ }
    else if (idx >= 0) {
      if (n > 1) { const uint16_t ix = (uint16_t)idx; kind |= C_WAY << C_SHIFT; memcpy(extra + nx, &ix, 2); nx += 2; count(&bits_control, bits_for((uint32_t)n)); }
    } else {
      const int added = !irr_has(next);
      if (added && in_range_q(next)) irr_set(next, 1);
      (void)arrival(next, p, 0, &n);
      const uint32_t site = in_range_q(p) ? jalr_site[widx(p)] : 0;
      const uint32_t pv = p | (uint32_t)added;
      kind |= C_IRR << C_SHIFT; memcpy(extra + nx, &pv, 4); nx += 4;
      count(&bits_control, 2 + (site ? bits_for(njalr) : 30));
      if (n > 1) count(&bits_control, bits_for((uint32_t)n));
    }
  }
  if (next == p + 4) kind |= K_FT;
  {
    /* one fixed-size copy (the log is reserved address space, with room past its end) */
    if (__builtin_expect(ulen + 18 > ucap, 0)) { if (ulog) exit(3); ulog = reserve_space(LOG_SPACE, &ucap); if (ulen + 18 > ucap) exit(3); }
    uint8_t rec[18];
    memcpy(rec, &kind, 2);
    memcpy(rec + 2, extra, 16);
    memcpy(ulog + ulen, rec, 18);
    ulen += 2 + (size_t)nx;
  }
  pc = next;
  steps++;
  const uint64_t hb = bits_value + mem_log_bits + bits_tag + bits_place + bits_control + bits_device;
  if (hb > peak_bits) peak_bits = hb;
  if (entries > peak_entries) peak_entries = entries;
  return 1;
}

/* entry starts and the bits each entry added, so the rewind can walk the log backwards */
static uint32_t *starts; static size_t nstarts, cstarts;

static int step(void) { return step_k(1); }
/* the translated code (src/softspaceRunTranslate.ts): it runs until an instruction it does not cover, and
   returns with the state as before that instruction; the interpreter then runs that one instruction */
typedef struct { uint32_t *x; uint32_t pc; uint64_t steps, limit; uint8_t *ram; uint32_t window; uint32_t stop; } aqx_t;
typedef void (*aqx_fn)(aqx_t *);
static uint64_t tx_entries, tx_steps;
/* a hash of the whole end state (window, registers, pc): equal runs give equal hashes */
static uint64_t state_hash(void) {
  uint64_t h = 0xcbf29ce484222325ull;
  for (uint32_t i = 0; i + 8 <= window; i += 8) { uint64_t v; memcpy(&v, ram + i, 8); h = (h ^ v) * 0x100000001b3ull; h ^= h >> 29; }
  for (int r = 0; r < 32; r++) { h = (h ^ x[r]) * 0x100000001b3ull; h ^= h >> 29; }
  return (h ^ pc) * 0x100000001b3ull;
}
static int run_translated(uint32_t halt, uint64_t limit, aqx_fn fn) {
  aqx_t t = { x, 0, 0, limit, ram, window, halt };
  for (;;) {
    if (__builtin_expect(syscon_set | (pc == halt), 0)) return 1;
    if (__builtin_expect(steps >= limit, 0)) { snprintf(reason, sizeof reason, "step limit reached"); return 0; }
    if (!code_dirty && pc - lib_lo < lib_hi - lib_lo) {
      const uint64_t s0 = steps;
      t.pc = pc; t.steps = steps; fn(&t); pc = t.pc; steps = t.steps;
      tx_entries++; tx_steps += steps - s0;
      if (syscon_set || pc == halt) return 1;
      if (steps >= limit) { snprintf(reason, sizeof reason, "step limit reached"); return 0; }
    }
    if (!step_k(0)) return 0;
  }
}
static int run_retained(uint32_t halt, uint64_t limit) {
  for (;;) {
    if (__builtin_expect(syscon_set | (pc == halt), 0)) return 1;
    if (__builtin_expect(steps >= limit, 0)) { snprintf(reason, sizeof reason, "step limit reached"); return 0; }
    if (!step_k(0)) return 0;
  }
}
static int run(uint32_t halt, uint64_t limit) {
  for (;;) {
    if (syscon_set || pc == halt) return 1;
    if (steps >= limit) { snprintf(reason, sizeof reason, "step limit reached"); return 0; }
    if (__builtin_expect(nstarts == cstarts, 0)) { if (starts) exit(3); size_t got; starts = reserve_space(((size_t)1 << 33) * 4, &got); cstarts = got / 4; }
    const size_t s0 = ulen;
    if (!step()) return 0;
    starts[nstarts++] = (uint32_t)s0;
  }
}

static int rewind_all(void) {
  while (nstarts) {
    const size_t s = starts[--nstarts];
    uint16_t kind; memcpy(&kind, ulog + s, 2);
    const uint8_t *e = ulog + s + 2;
    if (kind & K_REGION) {
      uint32_t gi, n1; memcpy(&gi, e, 4); memcpy(&n1, e + 4, 4);
      region_t *g = &regions[gi];
      region_move(g, n1, 1);
      x[g->counter] += n1;
      ulen = s; steps--;
      continue;
    }
    const uint32_t rk = kind & 3, sk = (kind >> S_SHIFT) & 3, ck = (kind >> C_SHIFT) & 3;
    /* the entry's fields in the order they were written: store, rd, control */
    uint32_t st_old = 0, rd_old = 0; int st_pl = -1, rd_pl = -1;
    if (sk == R_PLACE) st_pl = *e++;
    else if (sk == R_FULL) { memcpy(&st_old, e, 4); e += 4; }
    if (rk == R_PLACE) rd_pl = *e++;
    else if (rk == R_FULL) { memcpy(&rd_old, e, 4); e += 4; }
    /* control first, from the state after the step: where it came from */
    const uint32_t q = pc;
    uint32_t p;
    if (ck == C_IRR) {
      uint32_t pv; memcpy(&pv, e, 4);
      p = pv & ~3u;
      if (pv & 1) irr_set(q, 0);
    } else {
      if (kind & K_FT) p = q - 4;
      else if (ck == C_WAY) { uint16_t ix; memcpy(&ix, e, 2); p = way_at(q, ix); }
      else p = way_at(q, -1);
    }
    ulen = s;
    const entry_t *E = clean_entry(p);
    uint32_t w;
    if (E) w = E->w; else { w = ld(p, 4); E = entry_for(p, w); }
    const uint32_t opc = w & 0x7f, rd = E->rd, f3 = E->f3, rs1 = E->rs1, rs2 = E->rs2;
    /* the register */
    if (rd && opc != 0x63 && opc != 0x23 && opc != 0x0f) {
      if (E->inplace) {
        const uint32_t iimm = E->imm;
        if (opc == 0x13) x[rd] = f3 == 0 ? x[rd] - iimm : x[rd] ^ iimm;
        else {
          const uint32_t c = rs1 == rd ? x[rs2] : x[rs1];
          if (f3 == 4) x[rd] ^= c;
          else if ((w >> 25) == 32) x[rd] += c;
          else x[rd] -= c;
        }
      } else if (rk == R_FULL) x[rd] = rd_old;
      else if (rk == R_PLACE) x[rd] = read_place(rd_pl, 4);
      else if (rk == R_ZERO) x[rd] = 0;
    }
    if (kind & K_IN) in_pos--;
    /* memory and devices */
    if (opc == 0x23) {
      const uint32_t n = f3 == 0 ? 1 : f3 == 1 ? 2 : 4;
      const uint32_t ad = x[rs1] + E->imm;
      if (kind & K_OUT) out_len--;
      else if (kind & K_SYS) { syscon_set = 0; syscon_v = 0; }
      else if (sk == R_FULL) st(ad, n, st_old);
      else if (sk == R_PLACE) st(ad, n, read_place(st_pl, n));
      else if (sk == R_ZERO) st(ad, n, 0);
    }
    pc = p;
    steps--;
  }
  return ulen == 0 && nirr == 0;
}

/* the code table: direct edges of jal and branches, and jalr sites, read from [lo, hi) at load */
static void build_table(uint32_t lo, uint32_t hi) {
  const uint32_t words = window / 4;
  pred_head = malloc(words * 4); pred_tail = malloc(words * 4);
  memset(pred_head, 0xff, words * 4); memset(pred_tail, 0xff, words * 4);
  jalr_site = calloc(words, 4);
  irr = calloc((words + 31) / 32, 4);
  for (uint32_t p = lo & ~3u; (uint64_t)p + 4 <= hi; p += 4) {
    if (!in_range(p, 4)) continue;
    const uint32_t w = ld(p, 4);
    const kind_t k = classify(w);
    if (k == OP_JALR) { jalr_site[widx(p)] = ++njalr; continue; }
    if (k != OP_JAL && !(k == OP_BR)) continue;
    uint32_t imm;
    if (k == OP_JAL) imm = (uint32_t)((((int32_t)w >> 31) << 20) | (((w >> 12) & 255) << 12) | (((w >> 20) & 1) << 11) | (((w >> 21) & 1023) << 1));
    else imm = (uint32_t)((((int32_t)w >> 31) << 12) | (((w >> 7) & 1) << 11) | (((w >> 25) & 63) << 5) | (((w >> 8) & 15) << 1));
    const uint32_t t = p + imm;
    if ((t & 3) || !in_range_q(t)) continue;
    const uint32_t ti = widx(t);
    int dup = 0;
    for (int32_t e = pred_head[ti]; e >= 0; e = pred_next[e]) if (pred_src[e] == p) dup = 1;
    if (dup) continue;
    if (npred == cpred) { cpred = cpred ? 2 * cpred : 4096; pred_src = realloc(pred_src, cpred * 4); pred_next = realloc(pred_next, cpred * 4); }
    pred_src[npred] = p; pred_next[npred] = -1;
    if (pred_tail[ti] >= 0) pred_next[pred_tail[ti]] = (int32_t)npred; else pred_head[ti] = (int32_t)npred;
    pred_tail[ti] = (int32_t)npred;
    npred++;
  }
}

static double now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
static uint8_t *req; static size_t req_len, req_at;
static uint32_t rd32(void) { if (req_at + 4 > req_len) exit(2); uint32_t v; memcpy(&v, req + req_at, 4); req_at += 4; return v; }
static const uint8_t *rdbytes(size_t n) { if (req_at + n > req_len) exit(2); const uint8_t *p = req + req_at; req_at += n; return p; }
static void out32(uint32_t v) { for (int i = 0; i < 4; i++) softspace_out((int)(v >> (8 * i)) & 0xff); }
static void out64(uint64_t v) { out32((uint32_t)v); out32((uint32_t)(v >> 32)); }
static void outf(double d) { uint64_t v; memcpy(&v, &d, 8); out64(v); }

int main(void) {
  /* the request */
  size_t cap = 1 << 20;
  req = malloc(cap);
  for (size_t n; (n = fread(req + req_len, 1, cap - req_len, stdin)) > 0;) {
    req_len += n;
    if (req_len == cap) { cap *= 2; req = realloc(req, cap); }
  }
  if (rd32() != 0x31585141u || rd32() != 1) return 2;
  window = rd32();
  const uint32_t limit = rd32(), flags = rd32();
  uint8_t key[16]; memcpy(key, rdbytes(16), 16);
  uint8_t *image = calloc(window, 1);
  for (uint32_t ns = rd32(); ns--;) {
    const uint32_t ad = rd32(), n = rd32();
    const uint8_t *b = rdbytes(n);
    if (!in_range(ad, n)) return 2;
    memcpy(image + (ad - BASE), b, n);
  }
  pc = rd32();
  const uint32_t halt = rd32();
  for (int r = 1; r < 32; r++) x[r] = rd32();
  in_len = rd32(); in_tape = (uint8_t *)rdbytes(in_len);
  const uint32_t nprobe = rd32();
  const uint8_t *probes = rdbytes(4u * nprobe);
  const uint32_t code_lo = rd32(), code_hi = rd32();
  nregions = rd32();
  regions = calloc(nregions ? nregions : 1, sizeof *regions);
  for (uint32_t i = 0; i < nregions; i++) {
    region_t *g = &regions[i];
    g->head = rd32(); g->branch = rd32(); g->counter = rd32(); g->d = rd32();
    if (g->d < 1 || g->d > RMAX) return 2;
    for (uint32_t j = 0; j < g->d; j++) g->vars[j] = rd32();
    for (uint32_t j = 0; j <= g->d; j++) g->chi[j] = rd32();
    for (uint32_t j = 0; j <= g->d; j++) g->chiInv[j] = rd32();
    for (uint32_t j = 0; j < g->d * g->d; j++) g->U[j] = rd32();
    for (uint32_t j = 0; j < g->d * g->d; j++) g->Uinv[j] = rd32();
  }
  const uint32_t tx_len = req_at + 4 <= req_len ? rd32() : 0;
  char tx_path[1024] = {0};
  if (tx_len && tx_len < sizeof tx_path) memcpy(tx_path, rdbytes(tx_len), tx_len);
  /* the egress mark (optional): the address of the program's commit; the run stops there once, so the
     ledger keeps the program's own figures apart from the seal's */
  const uint32_t mark = req_at + 4 <= req_len ? rd32() : 0xffffffffu;
  /* a batch (flag 8): n elements, each (a0, a1); every element runs from the same start state */
  const uint32_t nbatch = (flags & 8) ? rd32() : 0;
  const uint8_t *batch_words = (flags & 8) ? rdbytes(8u * nbatch) : 0;

  /* Pass-H at rest: the window goes into the vault and is read back verified */
  const double t0 = now_ms();
  uint32_t vkey; memcpy(&vkey, key, 4);
  SsVault vault = {0};
  ram = malloc(window);
  if (!ss_vault_init(&vault, image, window, 0x52563332u, 1, vkey) || !ss_vault_read(&vault, 1, ram, window)) return 4;
  const double seal_in = now_ms() - t0;
  build_table(code_lo, code_hi);
  build_library(code_lo, code_hi);
  uint32_t x0[32]; memcpy(x0, x, sizeof x0);
  const uint32_t pc0 = pc;

  const double t1 = now_ms();
  const int retained = (flags & 2) != 0;
  aqx_fn tx = 0;
  if (retained && !nregions && tx_path[0]) {
    void *h = dlopen(tx_path, RTLD_NOW | RTLD_LOCAL);
    if (h) tx = (aqx_fn)dlsym(h, "aqx_run");
  }
#define RUN_TO(h) (tx ? run_translated((h), limit, tx) : retained ? run_retained((h), limit) : run((h), limit))
  if (flags & 8) {
    /* A program stage: the image is loaded once; each element starts from the same state with its
       word in a0 and its index in a1, runs to its commit (the mark) and to halt, and goes back to the
       start state: by its history (rewind_all) or, under the final contract, from the kept inputs.
       One record per element, in order, under this host's one frame; the element's own output (its
       payload and the program's frame) is in its record. */
    uint8_t *start = malloc(window); memcpy(start, ram, window);
    double fwd_all = 0, back_all = 0;
    uint64_t all_steps = 0;
    int all_exact = 1;
    softspace_out('A'); softspace_out('Q'); softspace_out('B'); softspace_out('1');
    out32(nbatch);
    for (uint32_t i = 0; i < nbatch; i++) {
      memcpy(x, x0, sizeof x); pc = pc0;
      memcpy(&x[10], batch_words + 8u * i, 4); memcpy(&x[11], batch_words + 8u * i + 4, 4);
      uint32_t xs[32]; memcpy(xs, x, sizeof xs);
      steps = 0; bits_value = bits_tag = bits_place = bits_control = bits_device = mem_log_bits = 0;
      full_steps = transfers = peak_bits = entries = peak_entries = 0;
      out_len = 0; in_pos = 0; syscon_set = 0; syscon_v = 0; reason[0] = 0;
      const double ta = now_ms();
      int eok = 1, emarked = 0;
      uint64_t e_steps = 0, e_hist = 0, e_peak = 0;
      if (mark != 0xffffffffu) {
        eok = RUN_TO(mark);
        if (eok && !syscon_set && pc == mark) {
          emarked = 1; e_steps = steps;
          e_hist = bits_value + mem_log_bits + bits_tag + bits_place + bits_control + bits_device;
          e_peak = peak_bits;
        }
      }
      if (eok && !syscon_set && pc != halt) eok = RUN_TO(halt);
      fwd_all += now_ms() - ta;
      const uint32_t kind = !eok ? 2 : syscon_set ? 1 : 0, value = syscon_set ? syscon_v : x[10];
      all_steps += steps;
      out32(kind); out32(value); out64(steps); out32((uint32_t)emarked); out64(e_steps); out64(e_hist); out64(e_peak);
      out64(bits_value + mem_log_bits + bits_tag + bits_place + bits_control + bits_device); out64(peak_bits);
      out32(out_len); for (uint32_t k = 0; k < out_len; k++) softspace_out(out_tape[k]);
      const uint32_t rl = eok ? 0 : (uint32_t)strlen(reason);
      out32(rl); for (uint32_t k = 0; k < rl; k++) softspace_out(reason[k]);
      const double tb = now_ms();
      int logs = 1;
      if (retained) { memcpy(ram, start, window); memcpy(x, xs, sizeof x); pc = pc0; out_len = 0; in_pos = 0; syscon_set = 0; syscon_v = 0; steps = 0; }
      else logs = rewind_all();
      back_all += now_ms() - tb;
      const int exact = logs && pc == pc0 && memcmp(x, xs, sizeof x) == 0 && memcmp(ram, start, window) == 0 && out_len == 0 && in_pos == 0 && !syscon_set;
      out32((uint32_t)exact);
      if (!exact) all_exact = 0;
      if (!eok) break; /* the stage stops at the first element that traps */
    }
    out32(retained ? 2 : 1); out32((uint32_t)all_exact); out32(tx ? 1 : 0); out64(tx_steps);
    outf(fwd_all); outf(back_all); outf(seal_in);
    const size_t payload_n = egress_len;
    unsigned char *payload = malloc(payload_n ? payload_n : 1);
    memcpy(payload, egress_buf, payload_n);
    egress_len = 0;
    hwm_u32 frame[HWM_MIN_WORDS];
    hwm_u64 k0, k1; memcpy(&k0, key, 8); memcpy(&k1, key + 8, 8);
    hwm_seal(frame, k0, k1, 0x52563332u, 1, (hwm_u64)nbatch, (hwm_u64)all_steps, 0, 0, payload, (hwm_u32)payload_n, 0);
    hwm_write(payload, (hwm_u32)payload_n, frame);
    fwrite(egress_buf, 1, egress_len, stdout);
    ss_vault_free(&vault);
    return 0;
  }
  int ok = 1, marked = 0;
  uint64_t m_steps = 0, m_bv = 0, m_bt = 0, m_bp = 0, m_bc = 0, m_bd = 0, m_peak = 0, m_entries = 0, m_full = 0, m_transfers = 0;
  if (mark != 0xffffffffu) {
    ok = RUN_TO(mark);
    if (ok && !syscon_set && pc == mark) {
      marked = 1;
      m_steps = steps; m_bv = bits_value + mem_log_bits; m_bt = bits_tag; m_bp = bits_place; m_bc = bits_control; m_bd = bits_device;
      m_peak = peak_bits; m_entries = peak_entries; m_full = full_steps; m_transfers = transfers;
    }
  }
  if (ok && !syscon_set && pc != halt) ok = RUN_TO(halt);
#undef RUN_TO
  const double fwd = now_ms() - t1;
  const uint32_t a0 = x[10];
  const uint64_t instructions = steps;
  /* the words asked for, before the rewind */
  uint32_t probe_v[64];
  for (uint32_t i = 0; i < nprobe && i < 64; i++) {
    uint32_t ad; memcpy(&ad, probes + 4 * i, 4);
    probe_v[i] = in_range(ad, 4) ? ld(ad, 4) : 0;
  }
  const uint64_t end_hash = state_hash();
  /* the translation's check (flag 4): the same run again under the interpreter, from the retained inputs, must
     reach the same end state, output and instruction count */
  int tx_checked = 0;
  if (tx && (flags & 4)) {
    uint8_t *save = malloc(window); memcpy(save, ram, window);
    uint32_t xs[32]; memcpy(xs, x, sizeof xs);
    const uint32_t pcs = pc, outs = out_len, ins = in_pos, sys = (uint32_t)syscon_set, sysv = syscon_v; const uint64_t sts = steps;
    uint8_t *outc = malloc(out_len ? out_len : 1); memcpy(outc, out_tape, out_len);
    memcpy(ram, image, window); memcpy(x, x0, sizeof x); pc = pc0; out_len = 0; in_pos = 0; syscon_set = 0; syscon_v = 0; steps = 0;
    const int ok2 = run_retained(halt, limit);
    tx_checked = (ok2 == ok && state_hash() == end_hash && steps == sts && out_len == outs && in_pos == ins && (uint32_t)syscon_set == sys && syscon_v == sysv && memcmp(out_tape, outc, outs) == 0) ? 1 : 2;
    memcpy(ram, save, window); memcpy(x, xs, sizeof x); pc = pcs; out_len = outs; in_pos = ins; syscon_set = (int)sys; syscon_v = sysv; steps = sts;
    memcpy(out_tape, outc, outs);
    free(save); free(outc);
  }
  /* commit the state at the end as the next epoch */
  const double t2 = now_ms();
  const int committed = ss_vault_commit(&vault, 1, 2, ram, window);
  const double seal_out = now_ms() - t2;
  const uint32_t out_n = out_len;
  uint8_t *out_copy = malloc(out_n ? out_n : 1);
  memcpy(out_copy, out_tape, out_n);
  const uint32_t in_read = in_pos;
  const uint32_t end_kind = !ok ? 2 : syscon_set ? 1 : 0, end_value = syscon_set ? syscon_v : a0;

  int exact = 0; double back = 0;
  if (flags & 1) {
    const double t3 = now_ms();
    int logs;
    if (retained) {
      /* the inputs were kept: the reversal restores them (and checks the vault still opens at epoch 2) */
      uint8_t *chk = malloc(window);
      logs = ss_vault_read(&vault, 2, chk, window) && memcmp(chk, ram, window) == 0;
      free(chk);
      memcpy(ram, image, window); memcpy(x, x0, sizeof x); pc = pc0;
      out_len = 0; in_pos = 0; syscon_set = 0; syscon_v = 0; steps = 0;
    } else logs = rewind_all();
    back = now_ms() - t3;
    exact = logs && pc == pc0 && memcmp(x, x0, sizeof x) == 0 && memcmp(ram, image, window) == 0 && out_len == 0 && in_pos == 0 && !syscon_set;
  }

  /* the payload: the record, then the program's output; one frame */
  softspace_out('A'); softspace_out('Q'); softspace_out('Y'); softspace_out('1');
  out32(end_kind); out32(end_value); out64(instructions); out32(out_n); out32(in_read);
  out64(bits_value + mem_log_bits); out64(bits_tag); out64(bits_place); out64(bits_control); out64(bits_device); out64(peak_bits); out64(peak_entries);
  out64(full_steps); out64(transfers);
  out32((flags & 1) ? (retained ? 2 : 1) : 0); out32(exact); out32(committed);
  outf(fwd); outf(back); outf(seal_in + seal_out);
  out32((uint32_t)vault.count);
  out32(nprobe); for (uint32_t i = 0; i < nprobe; i++) out32(probe_v[i]);
  out32(nregions); for (uint32_t i = 0; i < nregions; i++) { out32(regions[i].head); out64(regions[i].jumps); out64(regions[i].skipped); out64(regions[i].products); }
  out32(tx ? 1 : 0); out64(tx_entries); out64(tx_steps); out64(end_hash); out32((uint32_t)tx_checked);
  out32((uint32_t)marked); out64(m_steps); out64(m_bv); out64(m_bt); out64(m_bp); out64(m_bc); out64(m_bd); out64(m_peak); out64(m_entries); out64(m_full); out64(m_transfers);
  const uint32_t rl = ok ? 0 : (uint32_t)strlen(reason);
  out32(rl); for (uint32_t i = 0; i < rl; i++) softspace_out(reason[i]);
  for (uint32_t i = 0; i < out_n; i++) softspace_out(out_copy[i]);
  const size_t payload_n = egress_len;
  unsigned char *payload = malloc(payload_n);
  memcpy(payload, egress_buf, payload_n);
  egress_len = 0;
  hwm_u32 frame[HWM_MIN_WORDS];
  hwm_u64 k0, k1; memcpy(&k0, key, 8); memcpy(&k1, key + 8, 8);
  hwm_seal(frame, k0, k1, 0x52563332u, 1, (hwm_u64)end_kind << 32 | end_value, (hwm_u64)instructions, 0, 0, payload, (hwm_u32)payload_n, 0);
  hwm_write(payload, (hwm_u32)payload_n, frame);
  fwrite(egress_buf, 1, egress_len, stdout);
  ss_vault_free(&vault);
  return 0;
}
