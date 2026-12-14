// Authored by: @greebledmind
/*
 * rv32_softspace.c: the RV32 word law in the C11 softspace substrate (aquarius-ramblings canon v2),
 * beside the JavaScript law (src/rv32WordLaw.ts, unchanged). aq runs a program here by default
 * (src/softspaceRunEgress.ts); `--law word` selects the JavaScript law.
 *
 * Zero hot-loop malloc/realloc architecture + persistent `--daemon-framed` session mode +
 * live INV-003 wave-boundary SsHwm1Sl2_88 (with t < 0 reverse check) & SsDaatSep20 seams:
 *   - All working arenas (ram, image, scratch, out_tape, egress_buf, ulog, starts, req,
 *     code tables) are reserved once via MAP_NORESERVE and reused across requests.
 *   - Zero realloc in hot step_k() or softspace_out(), zero per-run malloc(window).
 *   - Single-shot CLI (no args) remains 100% backward-compatible: reads one AQX1 request on
 *     stdin until EOF and emits payload || 88-byte HWM1 frame on stdout.
 *   - `--daemon-framed` mode reads length-prefixed requests (uint32 LE req_len; req_len == 0
 *     or EOF exits cleanly) and emits length-prefixed responses (uint32 LE resp_len || frame).
 *   - Coarse INV-003 wave boundaries step live SsHwm1Sl2_88 + SsDaatSep20 (verified on forward
 *     waves and exact t < 0 reverse check on rewind), appended in an authenticated INV3 trailer
 *     inside the HWM1 egress payload (intermediate_egress_bytes == 0).
 */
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
#include "softspace_highwayman_tunnel.h"

#if !defined(MAP_ANON) && defined(MAP_ANONYMOUS)
#define MAP_ANON MAP_ANONYMOUS
#endif

#if defined(__SANITIZE_ADDRESS__)
#define RV32_IS_ASAN 1
#elif defined(__has_feature)
#if __has_feature(address_sanitizer)
#define RV32_IS_ASAN 1
#endif
#endif

#ifdef RV32_IS_ASAN
#define LOG_SPACE      ((size_t)64u << 20)
#define STARTS_SPACE   ((size_t)32u << 20)
#define WIN_ARENA_CAP  ((size_t)64u << 20)
#define TAPE_ARENA_CAP ((size_t)64u << 20)
#define REQ_ARENA_CAP  ((size_t)64u << 20)
#define TBL_ARENA_CAP  ((size_t)64u << 20)
#else
#define LOG_SPACE      ((size_t)1u << 35)
#define STARTS_SPACE   ((size_t)1u << 33)
#define WIN_ARENA_CAP  ((size_t)256u << 20)
#define TAPE_ARENA_CAP ((size_t)256u << 20)
#define REQ_ARENA_CAP  ((size_t)256u << 20)
#define TBL_ARENA_CAP  ((size_t)256u << 20)
#endif

#define RV32_INV003_WAVE_STRIDE 4096u
#define RV32_INV3_TRAILER_MAGIC 0x33564e49u /* "INV3" LE */
#define RV32_MAX_REGIONS        256u
#define RV32_MAX_PROBES         64u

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
    if (bytes > ((size_t)64u << 20)) bytes = (size_t)64u << 20;
    p = malloc(bytes);
    if (!p) exit(3);
  }
  *got = bytes;
  return p;
}

/* Pre-reserved egress arena: zero hot realloc */
static unsigned char *egress_buf;
static size_t egress_len, egress_cap;

static inline void softspace_out(int b) {
  if (__builtin_expect(egress_len >= egress_cap, 0)) exit(3);
  egress_buf[egress_len++] = (unsigned char)b;
}
#include "softspace_highwayman_native.h"
_Static_assert(HWM_MIN_WORDS * 4u == 88u, "CanonHwm1Min88 must be 88 B");
_Static_assert(sizeof(SsDaatSep20) == 20u, "SsDaatSep20 must be 20 B");
_Static_assert(sizeof(SsHwm1Sl2_88) == 88u, "SsHwm1Sl2_88 must be 88 B");

#define BASE   0x80000000u
#define UART   0x10000000u
#define LSR    0x10000005u
#define SYSCON 0x11100000u

/* Pre-reserved reusable arenas (allocated once at startup, zero per-run malloc(window)) */
static uint8_t *image_arena;   static size_t image_arena_cap;
static uint8_t *ram;           static size_t ram_arena_cap;
static uint8_t *scratch_arena; static size_t scratch_arena_cap;
static uint8_t *out_copy_buf;  static size_t out_copy_cap;
static uint8_t *out_tape;      static uint32_t out_len; static size_t out_cap;
static uint8_t *req;           static size_t req_len, req_cap, req_at;

static uint32_t window;
static inline int in_range_q(uint32_t a) { return a >= BASE && (uint64_t)(a - BASE) + 4 <= window && !(a & 3); }
static uint32_t x[32];
static uint32_t pc;
static const uint8_t *in_tape; static uint32_t in_len, in_pos;
static int syscon_set; static uint32_t syscon_v;
static uint64_t steps;
static char reason[160];
static uint64_t bits_value, bits_tag, bits_place, bits_control, bits_device, mem_log_bits, full_steps, transfers, peak_bits, entries, peak_entries;

/* Live INV-003 wave-boundary Highwayman + 16 KiB L1d RCU Blackboard state */
static SsRcuBlackboard256 g_rcu_bb;
_Static_assert(sizeof(g_rcu_bb.shards) == 16384u, "g_rcu_bb shards must be 16 KiB L1d");
static SsHwm1Sl2_88 g_wave_env;
static SsDaatSep20  g_last_daat;
static uint64_t     g_hwm1_wave_steps;
static uint64_t     g_daat_shard_seals;
static uint32_t     g_bb_shards_active;
static uint64_t     g_next_wave_step;
static uint8_t      g_run_key[16];
static uint64_t     g_run_k0, g_run_k1;
static uint16_t     g_sl2_q0, g_sl2_p0;
static int          g_inv003_ok;

static void inv003_wave_seam(uint32_t cur_pc, uint32_t cur_a0) {
  uint8_t digest_in[24];
  uint64_t st = steps;
  memcpy(digest_in + 0, &st, 8);
  memcpy(digest_in + 8, &cur_pc, 4);
  memcpy(digest_in + 12, &cur_a0, 4);
  memcpy(digest_in + 16, &out_len, 4);
  memcpy(digest_in + 20, &in_pos, 4);
  ss_hwm_sha256(digest_in, sizeof(digest_in), g_wave_env.state_root);
  g_wave_env.wave_id = g_hwm1_wave_steps + 1ull;
  ss_hwm1_step_sl2(&g_wave_env, true, g_run_key, g_run_k0, g_run_k1);
  g_hwm1_wave_steps++;
  if (!ss_hwm1_verify_sl2(&g_wave_env, g_run_key, g_run_k0, g_run_k1)) {
    g_inv003_ok = 0;
  }

  /* Live 16 KiB L1d RCU Blackboard single-writer shard commit + SsDaatSep20 seal (0 B IPC) */
  uint32_t shard_idx = (uint32_t)((g_hwm1_wave_steps - 1ull) & (SS_HWM_TOTAL_SHARDS - 1u));
  SsRcuShard64 prev_snap;
  if (ss_rcu_bb_read_shard(&g_rcu_bb, shard_idx, &prev_snap) && prev_snap.completed_waves == 0ull) {
    g_bb_shards_active++;
  }
  uint64_t metric_q16 = ((uint64_t)(cur_pc ^ cur_a0)) | ((uint64_t)(g_hwm1_wave_steps & 0xffffffffull) << 32);
  if (!ss_rcu_bb_publish_shard(&g_rcu_bb, shard_idx, metric_q16, steps, 2u, 1u,
                               g_wave_env.state_root, &g_last_daat, g_run_k0, g_run_k1)) {
    g_inv003_ok = 0;
  }
  g_daat_shard_seals++;
  if (!ss_daat20_verify(&g_last_daat, g_run_k0, g_run_k1) || g_rcu_bb.internal_ipc_bytes != 0ull) {
    g_inv003_ok = 0;
  }
}

/* The undo log (reserved once as address space, zero copies) */
static uint8_t *ulog; static size_t ulen, ucap;
static inline void uput(const void *p, size_t n) {
  if (__builtin_expect(ulen + n > ucap, 0)) exit(3);
  memcpy(ulog + ulen, p, n);
  ulen += n;
}
enum { R_ZERO = 1, R_FULL = 2, R_PLACE = 3, S_SHIFT = 2, C_SHIFT = 4, C_WAY = 1, C_IRR = 2, K_OUT = 1 << 6, K_IN = 1 << 7, K_SYS = 1 << 8, K_REGION = 1 << 9, K_FT = 1 << 10 };

#define RMAX 8
typedef struct { uint32_t head, branch, counter, d, vars[RMAX], chi[RMAX + 1], chiInv[RMAX + 1], U[RMAX * RMAX], Uinv[RMAX * RMAX]; uint64_t jumps, skipped, products; } region_t;
_Static_assert(sizeof(region_t) <= 680u, "region_t compact layout");
static region_t regions_slab[RV32_MAX_REGIONS];
static region_t *regions = regions_slab;
static uint32_t nregions;

static uint64_t power_rem(const uint32_t *chi, uint32_t d, uint32_t e, uint32_t *r) {
  uint32_t base[RMAX] = {0}, t[2 * RMAX];
  uint64_t products = 0;
  memset(r, 0, 4u * d);
  r[0] = 1;
  if (d == 1) base[0] = 0u - chi[0]; else base[1] = 1;
  for (; e; e >>= 1) {
    for (int pass = 0; pass < 2; pass++) {
      if (pass == 0 && !(e & 1)) continue;
      const uint32_t *a = pass == 0 ? r : base;
      memset(t, 0, sizeof t);
      for (uint32_t i = 0; i < d; i++) for (uint32_t j = 0; j < d; j++) t[i + j] += a[i] * base[j];
      products += (uint64_t)d * d;
      for (int k = 2 * (int)d - 2; k >= (int)d; k--) { const uint32_t f = t[k]; if (f) for (uint32_t i = 0; i <= d; i++) t[k - (int)d + (int)i] -= f * chi[i]; }
      memcpy(pass == 0 ? r : base, t, 4u * d);
    }
  }
  return products;
}
static uint64_t apply_poly(const uint32_t *r, const uint32_t *A, uint32_t d, uint32_t *xv) {
  uint32_t v[RMAX] = {0}, w[RMAX];
  for (int k = (int)d - 1; k >= 0; k--) {
    for (uint32_t i = 0; i < d; i++) { uint32_t s = 0; for (uint32_t j = 0; j < d; j++) s += A[i * d + j] * v[j]; w[i] = s + r[k] * xv[i]; }
    memcpy(v, w, 4u * d);
  }
  memcpy(xv, v, 4u * d);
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

/* Reusable code-table arenas (zero per-run malloc/realloc) */
static int32_t  *pred_head, *pred_tail, *pred_next; static size_t pred_head_cap, pred_edge_cap;
static uint32_t *pred_src; static uint32_t npred;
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
static inline uint32_t sext(uint32_t v, int bits) { return (uint32_t)((int32_t)((uint32_t)v << (32 - bits)) >> (32 - bits)); }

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
static int in_place(uint32_t w) {
  const uint32_t opc = w & 0x7f, rd = (w >> 7) & 31, f3 = (w >> 12) & 7, rs1 = (w >> 15) & 31, rs2 = (w >> 20) & 31, f7 = w >> 25;
  if (!rd) return 0;
  if (opc == 0x13 && (f3 == 0 || f3 == 4)) return rs1 == rd;
  if (opc == 0x33 && f7 == 0 && (f3 == 0 || f3 == 4)) return (rs1 == rd) != (rs2 == rd);
  if (opc == 0x33 && f7 == 32 && f3 == 0) return rs1 == rd && rs2 != rd;
  return 0;
}

typedef struct { uint32_t w, imm; uint8_t kind, rd, rs1, rs2, f3, f7, inplace, ok; } entry_t;
_Static_assert(sizeof(entry_t) == 16u, "entry_t must be 16 B");

static entry_t *lib; static size_t lib_cap_entries;
static uint32_t lib_lo, lib_hi, lib_built, lib_certified, lib_refused;
static uint64_t lib_hits, lib_misses;
static int32_t *ways_at; static uint32_t *ways_flat; static size_t ways_flat_cap;
static uint8_t *ways_n, *ways_has, *ways_ft; static int code_dirty;
static uint32_t *src_tgt; static uint16_t *src_idx;

static uint32_t imm_of(uint32_t w, kind_t k) {
  switch (k) {
    case OP_LUI: case OP_AUIPC: return w & 0xfffff000u;
    case OP_JAL: return ((uint32_t)((int32_t)w >> 31) << 20) | (((w >> 12) & 255u) << 12) | (((w >> 20) & 1u) << 11) | (((w >> 21) & 1023u) << 1);
    case OP_BR: return ((uint32_t)((int32_t)w >> 31) << 12) | (((w >> 7) & 1u) << 11) | (((w >> 25) & 63u) << 5) | (((w >> 8) & 15u) << 1);
    case OP_ST: return ((uint32_t)((int32_t)w >> 25) << 5) | ((w >> 7) & 31u);
    default: return (uint32_t)((int32_t)w >> 20);
  }
}
static void decode_entry(uint32_t w, entry_t *e) {
  const kind_t k = classify(w);
  e->w = w; e->kind = (uint8_t)k; e->rd = (uint8_t)((w >> 7) & 31); e->f3 = (uint8_t)((w >> 12) & 7);
  e->rs1 = (uint8_t)((w >> 15) & 31); e->rs2 = (uint8_t)((w >> 20) & 31); e->f7 = (uint8_t)(w >> 25);
  e->imm = imm_of(w, k); e->inplace = (uint8_t)in_place(w); e->ok = 1;
}
static const uint32_t OPC[] = {0, 0x37, 0x17, 0x6f, 0x67, 0x63, 0x03, 0x23, 0x13, 0x33, 0x0f};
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
  return w == e->w;
}
static entry_t scratch_entry;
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

static void build_library(uint32_t lo, uint32_t hi) {
  lib_lo = lo & ~3u; lib_hi = hi < lib_lo ? lib_lo : (hi + 3) & ~3u;
  const uint32_t nw = (lib_hi - lib_lo) >> 2;
  const uint32_t alloc_nw = nw ? nw : 1u;
  if (alloc_nw > lib_cap_entries) exit(3);
  memset(lib, 0, (size_t)alloc_nw * sizeof *lib);
  memset(ways_n, 0, alloc_nw);
  memset(ways_has, 0, alloc_nw);
  memset(ways_ft, 0, alloc_nw);
  memset(src_tgt, 0, (size_t)alloc_nw * 4u);
  memset(src_idx, 0, (size_t)alloc_nw * 2u);
  uint32_t tmp[64];
  uint32_t len = 0;
  for (uint32_t i = 0; i < nw; i++) {
    const uint32_t p = lib_lo + 4u * i;
    if (in_range(p, 4) && !overlaps_device(p, 4)) {
      decode_entry(ld(p, 4), &lib[i]);
      lib_built++;
      if (certify_entry(&lib[i])) lib_certified++; else { lib[i].ok = 0; lib_refused++; }
    }
    const int n = ways_into_live(p, tmp, 64);
    ways_has[i] = (uint8_t)(n >= 0);
    const int real = n < 0 ? 0 : (n && tmp[n - 1] == IRREGULAR ? n - 1 : n);
    if ((size_t)len + (size_t)real > ways_flat_cap) exit(3);
    ways_at[i] = (int32_t)len; ways_n[i] = (uint8_t)real;
    for (int k = 0; k < real; k++) ways_flat[len++] = tmp[k];
    ways_ft[i] = (uint8_t)(real > 0 && tmp[0] == p - 4 && falls_through(p - 4));
    for (int k = ways_ft[i]; k < real; k++) {
      const uint32_t sw_ = tmp[k];
      if (sw_ - lib_lo < lib_hi - lib_lo && !(sw_ & 3)) { src_tgt[(sw_ - lib_lo) >> 2] = p; src_idx[(sw_ - lib_lo) >> 2] = (uint16_t)k; }
    }
  }
}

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
    if (__builtin_expect(steps >= g_next_wave_step, 0)) {
      inv003_wave_seam(pc, x[10]);
      g_next_wave_step = steps + RV32_INV003_WAVE_STRIDE;
    }
    if (!keep) return 1;
    const uint16_t kind = K_REGION; uput(&kind, 2); uput(&gi, 4); uput(&e, 4);
    count(&bits_value, 32u + (uint64_t)(nregions > 1 ? bits_for(nregions) : 0));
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
        if (ad == LSR) raw = 0x60u | (uint32_t)(in_pos < in_len);
        else { dev_read = 1; raw = in_pos < in_len ? in_tape[in_pos] : 0; }
        value = sg ? sext(raw, (int)(8 * n)) : raw;
      } else {
        if (overlaps_device(ad, n)) { snprintf(reason, sizeof reason, "%u-byte load at 0x%x overlaps a device register", n, ad); return 0; }
        if (!in_range(ad, n)) return fault("load from 0x%x outside memory", ad);
        const uint32_t raw = ld(ad, n);
        value = sg ? sext(raw, (int)(8 * n)) : raw;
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
    default: break;
  }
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
      /* Zero hot realloc: pre-reserved out_tape arena */
      if (__builtin_expect((size_t)out_len >= out_cap, 0)) exit(3);
      out_tape[out_len++] = (uint8_t)st_v;
      kind |= K_OUT;
    } else { syscon_set = 1; syscon_v = st_v; kind |= K_SYS; }
  }
  if (dev_read) { if (in_pos < in_len) { in_pos++; kind |= K_IN; } if (keep) count(&bits_device, 1); }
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
  if (next != p + 4) transfers++;
  if (!keep) {
    pc = next; steps++;
    if (__builtin_expect(steps >= g_next_wave_step, 0)) {
      inv003_wave_seam(pc, x[10]);
      g_next_wave_step = steps + RV32_INV003_WAVE_STRIDE;
    }
    return 1;
  }
  {
    const int jump = k == OP_JAL || k == OP_JALR;
    int n;
    const int idx = arrival(next, p, next == p + 4 && !jump, &n);
    if (idx == -2) { /* fall-through only */ }
    else if (idx >= 0) {
      if (n > 1) { const uint16_t ix = (uint16_t)idx; kind |= C_WAY << C_SHIFT; memcpy(extra + nx, &ix, 2); nx += 2; count(&bits_control, (uint64_t)bits_for((uint32_t)n)); }
    } else {
      const int added = !irr_has(next);
      if (added && in_range_q(next)) irr_set(next, 1);
      (void)arrival(next, p, 0, &n);
      const uint32_t site = in_range_q(p) ? jalr_site[widx(p)] : 0;
      const uint32_t pv = p | (uint32_t)added;
      kind |= C_IRR << C_SHIFT; memcpy(extra + nx, &pv, 4); nx += 4;
      count(&bits_control, 2u + (uint64_t)(site ? bits_for(njalr) : 30));
      if (n > 1) count(&bits_control, (uint64_t)bits_for((uint32_t)n));
    }
  }
  if (next == p + 4) kind |= K_FT;
  {
    if (__builtin_expect(ulen + 18u > ucap, 0)) exit(3);
    uint8_t rec[18];
    memcpy(rec, &kind, 2);
    memcpy(rec + 2, extra, 16);
    memcpy(ulog + ulen, rec, 18);
    ulen += 2u + (size_t)nx;
  }
  pc = next;
  steps++;
  if (__builtin_expect(steps >= g_next_wave_step, 0)) {
    inv003_wave_seam(pc, x[10]);
    g_next_wave_step = steps + RV32_INV003_WAVE_STRIDE;
  }
  const uint64_t hb = bits_value + mem_log_bits + bits_tag + bits_place + bits_control + bits_device;
  if (hb > peak_bits) peak_bits = hb;
  if (entries > peak_entries) peak_entries = entries;
  return 1;
}

static uint32_t *starts; static size_t nstarts, cstarts;

static int step(void) { return step_k(1); }

typedef struct { uint32_t *x; uint32_t pc; uint64_t steps, limit; uint8_t *ram; uint32_t window; uint32_t stop; } aqx_t;
typedef void (*aqx_fn)(aqx_t *);
static uint64_t tx_entries, tx_steps;
static char     cached_tx_path[1024];
static void    *cached_tx_handle;
static aqx_fn   cached_tx_fn;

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
      if (steps >= g_next_wave_step) {
        inv003_wave_seam(pc, x[10]);
        g_next_wave_step = steps + RV32_INV003_WAVE_STRIDE;
      }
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
    if (__builtin_expect(nstarts >= cstarts, 0)) exit(3);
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
    uint32_t st_old = 0, rd_old = 0; int st_pl = -1, rd_pl = -1;
    if (sk == R_PLACE) st_pl = *e++;
    else if (sk == R_FULL) { memcpy(&st_old, e, 4); e += 4; }
    if (rk == R_PLACE) rd_pl = *e++;
    else if (rk == R_FULL) { memcpy(&rd_old, e, 4); e += 4; }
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

static void build_table(uint32_t lo, uint32_t hi) {
  const uint32_t words = window / 4u;
  if ((size_t)words > pred_head_cap) exit(3);
  memset(pred_head, 0xff, (size_t)words * 4u);
  memset(pred_tail, 0xff, (size_t)words * 4u);
  memset(jalr_site, 0, (size_t)words * 4u);
  memset(irr, 0, (size_t)((words + 31u) / 32u) * 4u);
  npred = 0; njalr = 0; nirr = 0;
  for (uint32_t p = lo & ~3u; (uint64_t)p + 4 <= hi; p += 4) {
    if (!in_range(p, 4)) continue;
    const uint32_t w = ld(p, 4);
    const kind_t k = classify(w);
    if (k == OP_JALR) { jalr_site[widx(p)] = ++njalr; continue; }
    if (k != OP_JAL && k != OP_BR) continue;
    uint32_t imm;
    if (k == OP_JAL) imm = ((uint32_t)((int32_t)w >> 31) << 20) | (((w >> 12) & 255u) << 12) | (((w >> 20) & 1u) << 11) | (((w >> 21) & 1023u) << 1);
    else imm = ((uint32_t)((int32_t)w >> 31) << 12) | (((w >> 7) & 1u) << 11) | (((w >> 25) & 63u) << 5) | (((w >> 8) & 15u) << 1);
    const uint32_t t = p + imm;
    if ((t & 3) || !in_range_q(t)) continue;
    const uint32_t ti = widx(t);
    int dup = 0;
    for (int32_t e = pred_head[ti]; e >= 0; e = pred_next[e]) if (pred_src[e] == p) dup = 1;
    if (dup) continue;
    if ((size_t)npred >= pred_edge_cap) exit(3);
    pred_src[npred] = p; pred_next[npred] = -1;
    if (pred_tail[ti] >= 0) pred_next[pred_tail[ti]] = (int32_t)npred; else pred_head[ti] = (int32_t)npred;
    pred_tail[ti] = (int32_t)npred;
    npred++;
  }
}

static void init_arenas(void) {
  size_t got = 0;
  egress_buf    = (unsigned char *)reserve_space(TAPE_ARENA_CAP, &egress_cap);
  out_tape      = (uint8_t *)reserve_space(TAPE_ARENA_CAP, &out_cap);
  out_copy_buf  = (uint8_t *)reserve_space(TAPE_ARENA_CAP, &out_copy_cap);
  req           = (uint8_t *)reserve_space(REQ_ARENA_CAP, &req_cap);
  image_arena   = (uint8_t *)reserve_space(WIN_ARENA_CAP, &image_arena_cap);
  ram           = (uint8_t *)reserve_space(WIN_ARENA_CAP, &ram_arena_cap);
  scratch_arena = (uint8_t *)reserve_space(WIN_ARENA_CAP, &scratch_arena_cap);
  ulog          = (uint8_t *)reserve_space(LOG_SPACE, &ucap);
  starts        = (uint32_t *)reserve_space(STARTS_SPACE, &got); cstarts = got / 4u;

  size_t max_words = WIN_ARENA_CAP / 4u;
  pred_head_cap = max_words;
  pred_head = (int32_t *)reserve_space(max_words * 4u, &got);
  pred_tail = (int32_t *)reserve_space(max_words * 4u, &got);
  jalr_site = (uint32_t *)reserve_space(max_words * 4u, &got);
  irr       = (uint32_t *)reserve_space(((max_words + 31u) / 32u) * 4u, &got);

  pred_edge_cap = TBL_ARENA_CAP / 4u;
  pred_src  = (uint32_t *)reserve_space(TBL_ARENA_CAP, &got);
  pred_next = (int32_t *)reserve_space(TBL_ARENA_CAP, &got);

  lib_cap_entries = max_words;
  lib      = (entry_t *)reserve_space(max_words * sizeof(entry_t), &got);
  ways_at  = (int32_t *)reserve_space(max_words * 4u, &got);
  ways_n   = (uint8_t *)reserve_space(max_words, &got);
  ways_has = (uint8_t *)reserve_space(max_words, &got);
  ways_ft  = (uint8_t *)reserve_space(max_words, &got);
  src_tgt  = (uint32_t *)reserve_space(max_words * 4u, &got);
  src_idx  = (uint16_t *)reserve_space(max_words * 2u, &got);
  ways_flat = (uint32_t *)reserve_space(TBL_ARENA_CAP, &got); ways_flat_cap = got / 4u;
}

static double now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (double)t.tv_sec * 1e3 + (double)t.tv_nsec / 1e6; }
static uint32_t rd32(void) { if (req_at + 4 > req_len) exit(2); uint32_t v; memcpy(&v, req + req_at, 4); req_at += 4; return v; }
static const uint8_t *rdbytes(size_t n) { if (req_at + n > req_len) exit(2); const uint8_t *p = req + req_at; req_at += n; return p; }
static void out32(uint32_t v) { for (int i = 0; i < 4; i++) softspace_out((int)((v >> (8 * i)) & 0xffu)); }
static void out64(uint64_t v) { out32((uint32_t)v); out32((uint32_t)(v >> 32)); }
static void outf(double d) { uint64_t v; memcpy(&v, &d, 8); out64(v); }
static void out_bytes(const uint8_t *p, size_t n) {
  if (__builtin_expect(egress_len + n > egress_cap, 0)) exit(3);
  if (n) memcpy(egress_buf + egress_len, p, n);
  egress_len += n;
}

/* Seal the payload already in egress_buf[0..payload_n-1] in place, appending its 88 B HWM1 frame (zero malloc/memcpy). */
static void seal_and_emit_egress(const uint8_t key[16], hwm_u64 q, hwm_u64 p, int framed) {
  (void)hwm_write; /* kept in HIGHWAYMAN_C; we seal directly in egress_buf with zero copy */
  const size_t payload_n = egress_len;
  hwm_u32 frame[HWM_MIN_WORDS];
  hwm_u64 k0, k1; memcpy(&k0, key, 8); memcpy(&k1, key + 8, 8);
  hwm_seal(frame, k0, k1, 0x52563332u, 1, q, p, 0, 0, egress_buf, (hwm_u32)payload_n, 0);
  for (int i = 0; i < HWM_MIN_WORDS; i++) {
    for (int k = 0; k < 4; k++) softspace_out((int)((frame[i] >> (8 * k)) & 0xffu));
  }
  if (framed) {
    uint32_t resp_len = (uint32_t)egress_len;
    uint8_t hdr[4];
    memcpy(hdr, &resp_len, 4);
    if (fwrite(hdr, 1, 4, stdout) != 4) exit(5);
  }
  if (fwrite(egress_buf, 1, egress_len, stdout) != egress_len) exit(5);
  if (framed) fflush(stdout);
}

static int handle_request(int framed) {
  /* Reset per-request execution state (zero stale leak across daemon sessions) */
  req_at = 0;
  egress_len = 0;
  memset(x, 0, sizeof x);
  pc = 0;
  in_len = 0; in_pos = 0; in_tape = NULL;
  out_len = 0;
  syscon_set = 0; syscon_v = 0;
  steps = 0;
  reason[0] = 0;
  bits_value = bits_tag = bits_place = bits_control = bits_device = mem_log_bits = 0;
  full_steps = transfers = peak_bits = entries = peak_entries = 0;
  ulen = 0; nstarts = 0;
  nregions = 0;
  lib_lo = 0; lib_hi = 0; lib_built = 0; lib_certified = 0; lib_refused = 0;
  lib_hits = 0; lib_misses = 0; code_dirty = 0;
  tx_entries = 0; tx_steps = 0;

  if (rd32() != 0x31585141u || rd32() != 1u) return 2;
  window = rd32();
  if (window == 0u || (size_t)window > image_arena_cap || (size_t)window > ram_arena_cap || (size_t)window > scratch_arena_cap) return 2;
  const uint32_t limit = rd32(), flags = rd32();
  uint8_t key[16]; memcpy(key, rdbytes(16), 16);

  uint8_t *image = image_arena;
  memset(image, 0, window);
  for (uint32_t ns = rd32(); ns--;) {
    const uint32_t ad = rd32(), n = rd32();
    const uint8_t *b = rdbytes(n);
    if (!in_range(ad, n)) return 2;
    memcpy(image + (ad - BASE), b, n);
  }
  pc = rd32();
  const uint32_t halt = rd32();
  for (int r = 1; r < 32; r++) x[r] = rd32();
  in_len = rd32(); in_tape = rdbytes(in_len);
  const uint32_t nprobe = rd32();
  const uint8_t *probes = rdbytes(4u * nprobe);
  const uint32_t code_lo = rd32(), code_hi = rd32();
  nregions = rd32();
  if (nregions > RV32_MAX_REGIONS) return 2;
  memset(regions, 0, (size_t)(nregions ? nregions : 1u) * sizeof *regions);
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
  const uint32_t mark = req_at + 4 <= req_len ? rd32() : 0xffffffffu;
  const uint32_t nbatch = (flags & 8) ? rd32() : 0;
  const uint8_t *batch_words = (flags & 8) ? rdbytes(8u * nbatch) : 0;

  /* Pass-H at rest: seal initial window into SsVault and read back verified into reusable ram arena */
  const double t0 = now_ms();
  uint32_t vkey; memcpy(&vkey, key, 4);
  SsVault vault = {0};
  if (!ss_vault_init(&vault, image, window, 0x52563332u, 1, vkey) || !ss_vault_read(&vault, 1, ram, window)) return 4;
  const double seal_in = now_ms() - t0;

  build_table(code_lo, code_hi);
  build_library(code_lo, code_hi);
  uint32_t x0[32]; memcpy(x0, x, sizeof x0);
  const uint32_t pc0 = pc;

  /* Initialize live INV-003 wave-boundary SsHwm1Sl2_88 + SsDaatSep20 + 16 KiB SsRcuBlackboard256 */
  ss_rcu_bb_init(&g_rcu_bb);
  g_bb_shards_active = 0u;
  memcpy(g_run_key, key, 16);
  memcpy(&g_run_k0, key, 8);
  memcpy(&g_run_k1, key + 8, 8);
  g_sl2_q0 = (uint16_t)((pc0 ^ window) % SS_HWM_SL2_PRIME);
  g_sl2_p0 = (uint16_t)((x0[1] ^ x0[2] ^ 0x1337u) % SS_HWM_SL2_PRIME);
  uint8_t init_root[32];
  ss_hwm_sha256(image, window < 64u ? window : 64u, init_root);
  g_inv003_ok = ss_hwm1_init_sl2(&g_wave_env, 0, g_sl2_q0, g_sl2_p0, 2u, 1u, 3u, 2u,
                                 ((uint64_t)window << 32) | (uint64_t)pc0, 0ull,
                                 init_root, g_run_key, g_run_k0, g_run_k1) ? 1 : 0;
  memset(&g_last_daat, 0, sizeof(g_last_daat));
  g_hwm1_wave_steps = 0;
  g_daat_shard_seals = 0;
  g_next_wave_step = RV32_INV003_WAVE_STRIDE;

  const double t1 = now_ms();
  const int retained = (flags & 2) != 0;
  aqx_fn tx = 0;
  if (retained && !nregions && tx_path[0]) {
    if (cached_tx_fn && strcmp(cached_tx_path, tx_path) == 0) {
      tx = cached_tx_fn;
    } else {
      void *h = dlopen(tx_path, RTLD_NOW | RTLD_LOCAL);
      if (h) {
        void *sym = dlsym(h, "aqx_run");
        memcpy(&tx, &sym, sizeof tx);
        if (tx) {
          if (cached_tx_handle) dlclose(cached_tx_handle);
          cached_tx_handle = h;
          cached_tx_fn = tx;
          memcpy(cached_tx_path, tx_path, sizeof cached_tx_path);
        }
      }
    }
  }
#define RUN_TO(h) (tx ? run_translated((h), limit, tx) : retained ? run_retained((h), limit) : run((h), limit))

  if (flags & 8) {
    uint8_t *start = scratch_arena;
    memcpy(start, ram, window);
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
      g_next_wave_step = RV32_INV003_WAVE_STRIDE;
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
      inv003_wave_seam(pc, x[10]);
      fwd_all += now_ms() - ta;
      const uint32_t kind = !eok ? 2 : syscon_set ? 1 : 0, value = syscon_set ? syscon_v : x[10];
      all_steps += steps;
      out32(kind); out32(value); out64(steps); out32((uint32_t)emarked); out64(e_steps); out64(e_hist); out64(e_peak);
      out64(bits_value + mem_log_bits + bits_tag + bits_place + bits_control + bits_device); out64(peak_bits);
      out32(out_len); out_bytes(out_tape, out_len);
      const uint32_t rl = eok ? 0 : (uint32_t)strlen(reason);
      out32(rl); out_bytes((const uint8_t *)reason, rl);
      const double tb = now_ms();
      int logs = 1;
      if (retained) { memcpy(ram, start, window); memcpy(x, xs, sizeof x); pc = pc0; out_len = 0; in_pos = 0; syscon_set = 0; syscon_v = 0; steps = 0; }
      else logs = rewind_all();
      back_all += now_ms() - tb;
      const int exact = logs && pc == pc0 && memcmp(x, xs, sizeof x) == 0 && memcmp(ram, start, window) == 0 && out_len == 0 && in_pos == 0 && !syscon_set;
      out32((uint32_t)exact);
      if (!exact) all_exact = 0;
      if (!eok) break;
    }
    out32(retained ? 2 : 1); out32((uint32_t)all_exact); out32(tx ? 1 : 0); out64(tx_steps);
    outf(fwd_all); outf(back_all); outf(seal_in);
    seal_and_emit_egress(key, (hwm_u64)nbatch, (hwm_u64)all_steps, framed);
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
  /* Final INV-003 wave commit seam at run end */
  inv003_wave_seam(pc, x[10]);

  const double fwd = now_ms() - t1;
  const uint32_t a0 = x[10];
  const uint64_t instructions = steps;

  uint32_t probe_v[RV32_MAX_PROBES];
  for (uint32_t i = 0; i < nprobe && i < RV32_MAX_PROBES; i++) {
    uint32_t ad; memcpy(&ad, probes + 4u * i, 4);
    probe_v[i] = in_range(ad, 4) ? ld(ad, 4) : 0;
  }
  const uint64_t end_hash = state_hash();

  int tx_checked = 0;
  if (tx && (flags & 4)) {
    uint8_t *save = scratch_arena;
    memcpy(save, ram, window);
    uint32_t xs[32]; memcpy(xs, x, sizeof xs);
    const uint32_t pcs = pc, outs = out_len, ins = in_pos, sys = (uint32_t)syscon_set, sysv = syscon_v; const uint64_t sts = steps;
    if ((size_t)outs > out_copy_cap) exit(3);
    memcpy(out_copy_buf, out_tape, outs);
    memcpy(ram, image, window); memcpy(x, x0, sizeof x); pc = pc0; out_len = 0; in_pos = 0; syscon_set = 0; syscon_v = 0; steps = 0;
    const uint64_t saved_waves = g_hwm1_wave_steps;
    const uint64_t saved_daats = g_daat_shard_seals;
    const SsHwm1Sl2_88 saved_env = g_wave_env;
    const SsDaatSep20 saved_daat = g_last_daat;
    g_next_wave_step = UINT64_MAX;
    const int ok2 = run_retained(halt, limit);
    tx_checked = (ok2 == ok && state_hash() == end_hash && steps == sts && out_len == outs && in_pos == ins && (uint32_t)syscon_set == sys && syscon_v == sysv && memcmp(out_tape, out_copy_buf, outs) == 0) ? 1 : 2;
    memcpy(ram, save, window); memcpy(x, xs, sizeof x); pc = pcs; out_len = outs; in_pos = ins; syscon_set = (int)sys; syscon_v = sysv; steps = sts;
    memcpy(out_tape, out_copy_buf, outs);
    g_hwm1_wave_steps = saved_waves; g_daat_shard_seals = saved_daats; g_wave_env = saved_env; g_last_daat = saved_daat;
  }

  const double t2 = now_ms();
  const int committed = ss_vault_commit(&vault, 1, 2, ram, window);
  const double seal_out = now_ms() - t2;

  const uint32_t out_n = out_len;
  if ((size_t)out_n > out_copy_cap) exit(3);
  memcpy(out_copy_buf, out_tape, out_n);
  const uint32_t in_read = in_pos;
  const uint32_t end_kind = !ok ? 2 : syscon_set ? 1 : 0, end_value = syscon_set ? syscon_v : a0;

  /* Verify INV-003 SL(2) exact rewind + t < 0 signed_epoch check on a scratch envelope copy */
  int inv003_neg_epoch_ok = 0;
  {
    SsHwm1Sl2_88 rev = g_wave_env;
    int rev_ok = ss_hwm1_verify_sl2(&rev, g_run_key, g_run_k0, g_run_k1) ? 1 : 0;
    for (uint64_t w = 0; w < g_hwm1_wave_steps; ++w) {
      ss_hwm1_step_sl2(&rev, false, g_run_key, g_run_k0, g_run_k1);
    }
    if (rev_ok && rev.signed_epoch == 0 && rev.sl2_q == g_sl2_q0 && rev.sl2_p == g_sl2_p0 &&
        ss_hwm1_verify_sl2(&rev, g_run_key, g_run_k0, g_run_k1)) {
      /* Step across t = 0 into t = -1 (t < 0 reverse check) and back to t = 0 */
      ss_hwm1_step_sl2(&rev, false, g_run_key, g_run_k0, g_run_k1);
      int neg_valid = (rev.signed_epoch == -1) && ss_hwm1_verify_sl2(&rev, g_run_key, g_run_k0, g_run_k1);
      ss_hwm1_step_sl2(&rev, true, g_run_key, g_run_k0, g_run_k1);
      if (neg_valid && rev.signed_epoch == 0 && rev.sl2_q == g_sl2_q0 && rev.sl2_p == g_sl2_p0 &&
          ss_hwm1_verify_sl2(&rev, g_run_key, g_run_k0, g_run_k1)) {
        inv003_neg_epoch_ok = 1;
      }
    }
  }

  int exact = 0; double back = 0;
  if (flags & 1) {
    const double t3 = now_ms();
    int logs;
    if (retained) {
      logs = ss_vault_read(&vault, 2, scratch_arena, window) && memcmp(scratch_arena, ram, window) == 0;
      memcpy(ram, image, window); memcpy(x, x0, sizeof x); pc = pc0;
      out_len = 0; in_pos = 0; syscon_set = 0; syscon_v = 0; steps = 0;
    } else logs = rewind_all();
    back = now_ms() - t3;
    exact = logs && pc == pc0 && memcmp(x, x0, sizeof x) == 0 && memcmp(ram, image, window) == 0 && out_len == 0 && in_pos == 0 && !syscon_set;
  }

  /* Emit AQY1 record + output + authenticated INV3 trailer under one 88 B HWM1 frame */
  softspace_out('A'); softspace_out('Q'); softspace_out('Y'); softspace_out('1');
  out32(end_kind); out32(end_value); out64(instructions); out32(out_n); out32(in_read);
  out64(bits_value + mem_log_bits); out64(bits_tag); out64(bits_place); out64(bits_control); out64(bits_device); out64(peak_bits); out64(peak_entries);
  out64(full_steps); out64(transfers);
  out32((flags & 1) ? (retained ? 2 : 1) : 0); out32((uint32_t)exact); out32((uint32_t)committed);
  outf(fwd); outf(back); outf(seal_in + seal_out);
  out32((uint32_t)vault.count);
  out32(nprobe); for (uint32_t i = 0; i < nprobe; i++) out32(probe_v[i]);
  out32(nregions); for (uint32_t i = 0; i < nregions; i++) { out32(regions[i].head); out64(regions[i].jumps); out64(regions[i].skipped); out64(regions[i].products); }
  out32(tx ? 1 : 0); out64(tx_entries); out64(tx_steps); out64(end_hash); out32((uint32_t)tx_checked);
  out32((uint32_t)marked); out64(m_steps); out64(m_bv); out64(m_bt); out64(m_bp); out64(m_bc); out64(m_bd); out64(m_peak); out64(m_entries); out64(m_full); out64(m_transfers);
  const uint32_t rl = ok ? 0 : (uint32_t)strlen(reason);
  out32(rl); out_bytes((const uint8_t *)reason, rl);
  out_bytes(out_copy_buf, out_n);

  /* Fold live 16 KiB L1d RCU Blackboard into SsSsz2_728 and verify (0 B internal IPC) */
  SsSsz2_728 bb_ssz2;
  memset(&bb_ssz2, 0, sizeof(bb_ssz2));
  bb_ssz2.addressable_agents = SS_HWM_TOTAL_SHARDS;
  ss_rcu_bb_fold_ssz2(&g_rcu_bb, &bb_ssz2, g_run_key);
  const int ssz2_ok = ss_ssz2_verify(&bb_ssz2, g_run_key) &&
                      (g_rcu_bb.internal_ipc_bytes == 0ull) &&
                      (g_bb_shards_active >= 1u);

  /* INV-003 authenticated wave-seam trailer (inside the HWM1 payload, 0 intermediate egress bytes) */
  out32(RV32_INV3_TRAILER_MAGIC);
  out64(g_hwm1_wave_steps);
  out64(g_daat_shard_seals);
  out32((uint32_t)(g_inv003_ok && inv003_neg_epoch_ok && ssz2_ok));
  out32((uint32_t)inv003_neg_epoch_ok);
  out32(0u); /* intermediate_egress_bytes == 0 */
  uint8_t env_raw[sizeof(SsHwm1Sl2_88)];
  uint8_t daat_raw[sizeof(SsDaatSep20)];
  memcpy(env_raw, &g_wave_env, sizeof(env_raw));
  memcpy(daat_raw, &g_last_daat, sizeof(daat_raw));
  out_bytes(env_raw, sizeof(env_raw));
  out_bytes(daat_raw, sizeof(daat_raw));
  out32(g_bb_shards_active);
  out64(g_rcu_bb.internal_ipc_bytes);
  out32((uint32_t)ssz2_ok);

  seal_and_emit_egress(key, ((hwm_u64)end_kind << 32) | (hwm_u64)end_value, (hwm_u64)instructions, framed);
  ss_vault_free(&vault);
  return 0;
}

static int read_exact(void *dst, size_t n) {
  uint8_t *p = (uint8_t *)dst;
  size_t got = 0;
  while (got < n) {
    size_t r = fread(p + got, 1, n - got, stdin);
    if (r == 0) return (got == 0) ? 0 : -1;
    got += r;
  }
  return 1;
}

int main(int argc, char **argv) {
  int daemon_framed = 0;
  for (int i = 1; i < argc; ++i) {
    if (strcmp(argv[i], "--daemon-framed") == 0) daemon_framed = 1;
  }
  init_arenas();

  if (daemon_framed) {
    for (;;) {
      uint8_t len_buf[4];
      int r = read_exact(len_buf, 4);
      if (r == 0) return 0; /* clean EOF */
      if (r < 0) return 2;
      uint32_t flen = 0;
      memcpy(&flen, len_buf, 4);
      if (flen == 0u) return 0; /* clean shutdown sentinel */
      if ((size_t)flen > req_cap) return 2;
      if (read_exact(req, flen) != 1) return 2;
      req_len = flen;
      int rc = handle_request(1);
      if (rc != 0) return rc;
    }
  }

  /* Single-shot CLI mode (100% backward compatible) */
  req_len = 0;
  for (;;) {
    size_t avail = req_cap - req_len;
    if (avail == 0) return 2;
    size_t n = fread(req + req_len, 1, avail > (1u << 20) ? (1u << 20) : avail, stdin);
    if (n == 0) break;
    req_len += n;
  }
  return handle_request(0);
}
