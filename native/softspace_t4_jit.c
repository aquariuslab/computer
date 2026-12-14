#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#ifndef _DEFAULT_SOURCE
#define _DEFAULT_SOURCE
#endif
#if defined(__APPLE__) && !defined(_DARWIN_C_SOURCE)
#define _DARWIN_C_SOURCE
#endif

#include "softspace_t4_jit.h"

#include <string.h>
#include <time.h>

#if defined(__unix__) || defined(__APPLE__)
#include <sys/mman.h>
#include <unistd.h>
#if defined(__APPLE__) && (defined(__aarch64__) || defined(_M_ARM64))
#include <pthread.h>
#include <libkern/OSCacheControl.h>
#define SS_T4_APPLE_ARM64_JIT 1
#else
#define SS_T4_APPLE_ARM64_JIT 0
#endif
#define SS_T4_HAS_MMAP 1
#ifndef MAP_ANONYMOUS
#ifdef MAP_ANON
#define MAP_ANONYMOUS MAP_ANON
#endif
#endif
#else
#define SS_T4_HAS_MMAP 0
#define SS_T4_APPLE_ARM64_JIT 0
#endif

#if SS_T4_HAS_MMAP && (defined(__x86_64__) || defined(_M_X64))
#define SS_T4_ARCH_X86_64 1
#else
#define SS_T4_ARCH_X86_64 0
#endif

#if SS_T4_HAS_MMAP && (defined(__aarch64__) || defined(_M_ARM64))
#define SS_T4_ARCH_ARM64 1
#else
#define SS_T4_ARCH_ARM64 0
#endif

/* ============================================================================
 * Monotonic Timing & FNV-1a 64 Digest
 * ============================================================================ */

static uint64_t ss_t4_now_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
}

uint64_t ss_t4_vector_digest(const uint32_t *slabs, uint32_t count) {
    uint64_t h = 0xcbf29ce484222325ULL;
    for (uint32_t v = 0u; v < count; v++) {
        const uint32_t *k = slabs + (size_t)v * SS_T4_SLAB_WORDS;
        for (uint32_t i = 0u; i < SS_T4_SLAB_WORDS; i++) {
            uint32_t w = k[i];
            for (uint32_t b = 0u; b < 4u; b++) {
                h ^= (uint64_t)((w >> (8u * b)) & 0xffu);
                h *= 0x100000001b3ULL;
            }
        }
    }
    return h;
}

const char *ss_t4_backend_name(SsT4BackendKind backend) {
    switch (backend) {
        case SS_T4_BACKEND_X86_64: return "x86_64";
        case SS_T4_BACKEND_ARM64:  return "arm64";
        case SS_T4_BACKEND_INTERP:
        default:                   return "interp";
    }
}

/* ============================================================================
 * Pure 32-bit Word-Law Primitives for Extended Families (12..15)
 * ============================================================================ */

static inline uint32_t ss_t4_rotl32(uint32_t x, uint32_t r) {
    r &= 31u;
    return r == 0u ? x : (x << r) | (x >> (32u - r));
}

static inline uint32_t ss_t4_gf32_mul(uint32_t a, uint32_t b, uint32_t poly) {
    uint32_t acc = 0u;
    for (uint32_t bit = 0u; bit < 32u; bit++) {
        acc ^= a & (0u - (b & 1u));
        uint32_t hi = 0u - (a >> 31);
        a = (a << 1) ^ (poly & hi);
        b >>= 1;
    }
    return acc;
}

static inline uint32_t ss_t4_part1by2(uint32_t x) {
    x &= 0x3ffu;
    x = (x | (x << 16)) & 0x030000ffu;
    x = (x | (x << 8))  & 0x0300f00fu;
    x = (x | (x << 4))  & 0x030c30c3u;
    x = (x | (x << 2))  & 0x09249249u;
    return x;
}

static inline uint32_t ss_t4_compact1by2(uint32_t x) {
    x &= 0x09249249u;
    x = (x ^ (x >> 2))  & 0x030c30c3u;
    x = (x ^ (x >> 4))  & 0x0300f00fu;
    x = (x ^ (x >> 8))  & 0x030000ffu;
    x = (x ^ (x >> 16)) & 0x000003ffu;
    return x;
}

/* Exact 3D Morton & Skilling (2004) 3D Hilbert bijection on 10-bit (x,y,z) + 2-bit tag */
static uint32_t ss_t4_hilbert3d_word(uint32_t w, uint32_t mode) {
    uint32_t tag = w & 0xc0000000u;
    uint32_t body = w & 0x3fffffffu;
    if (mode == 0u) {
        return w;
    }
    if (mode == 1u) {
        /* 3D Morton encode: (x=bits[0..9], y=bits[10..19], z=bits[20..29]) -> interleaved */
        uint32_t x = body & 0x3ffu;
        uint32_t y = (body >> 10) & 0x3ffu;
        uint32_t z = (body >> 20) & 0x3ffu;
        return tag | ss_t4_part1by2(x) | (ss_t4_part1by2(y) << 1) | (ss_t4_part1by2(z) << 2);
    }
    if (mode == 2u) {
        /* 3D Morton decode */
        uint32_t x = ss_t4_compact1by2(body);
        uint32_t y = ss_t4_compact1by2(body >> 1);
        uint32_t z = ss_t4_compact1by2(body >> 2);
        return tag | x | (y << 10) | (z << 20);
    }
    if (mode == 3u) {
        /* Skilling (2004) AxesToTranspose (n=3, b=10) -> 30-bit Hilbert index */
        uint32_t X[3];
        X[0] = body & 0x3ffu;
        X[1] = (body >> 10) & 0x3ffu;
        X[2] = (body >> 20) & 0x3ffu;
        for (uint32_t Q = 512u; Q > 1u; Q >>= 1) {
            uint32_t P = Q - 1u;
            for (int d = 0; d < 3; d++) {
                if (X[d] & Q) {
                    X[0] ^= P;
                } else {
                    uint32_t t = (X[0] ^ X[d]) & P;
                    X[0] ^= t;
                    X[d] ^= t;
                }
            }
        }
        X[1] ^= X[0];
        X[2] ^= X[1];
        uint32_t t = 0u;
        for (uint32_t Q = 512u; Q > 1u; Q >>= 1) {
            if (X[2] & Q) t ^= (Q - 1u);
        }
        X[0] ^= t;
        X[1] ^= t;
        X[2] ^= t;
        /* Transpose-to-index: bit k of X[0] -> 3k+2, X[1] -> 3k+1, X[2] -> 3k */
        uint32_t h = (ss_t4_part1by2(X[0]) << 2) | (ss_t4_part1by2(X[1]) << 1) | ss_t4_part1by2(X[2]);
        return tag | h;
    }
    if (mode == 4u) {
        /* Skilling (2004) TransposeToAxes (n=3, b=10) -> exact inverse */
        uint32_t X[3];
        X[0] = ss_t4_compact1by2(body >> 2);
        X[1] = ss_t4_compact1by2(body >> 1);
        X[2] = ss_t4_compact1by2(body);
        uint32_t t = X[2] >> 1;
        X[2] ^= X[1];
        X[1] ^= X[0];
        X[0] ^= t;
        for (uint32_t Q = 2u; Q != 1024u; Q <<= 1) {
            uint32_t P = Q - 1u;
            for (int d = 2; d >= 0; d--) {
                if (X[d] & Q) {
                    X[0] ^= P;
                } else {
                    uint32_t s = (X[0] ^ X[d]) & P;
                    X[0] ^= s;
                    X[d] ^= s;
                }
            }
        }
        return tag | (X[0] & 0x3ffu) | ((X[1] & 0x3ffu) << 10) | ((X[2] & 0x3ffu) << 20);
    }
    return w;
}

static void ss_t4_helper_hilbert3d(uint32_t k[8], uint32_t packed_modes) {
    for (uint32_t i = 0u; i < 8u; i++) {
        uint32_t mode = (packed_modes >> (3u * i)) & 7u;
        if (mode != 0u) {
            k[i] = ss_t4_hilbert3d_word(k[i], mode);
        }
    }
}

/* Pure 32-bit Mersenne-31 (P = 2^31 - 1) modular add/sub/mul */
static inline uint32_t ss_t4_m31_add(uint32_t a, uint32_t b) {
    uint32_t s = a + b;
    s = (s & SS_T4_PRIME_M31) + (s >> 31);
    if (s >= SS_T4_PRIME_M31) s -= SS_T4_PRIME_M31;
    return s;
}

static inline uint32_t ss_t4_m31_sub(uint32_t a, uint32_t b) {
    return a >= b ? (a - b) : (SS_T4_PRIME_M31 - (b - a));
}

static inline uint32_t ss_t4_m31_mul(uint32_t a, uint32_t b) {
    uint32_t a0 = a & 0x7fffu, a1 = a >> 15;
    uint32_t b0 = b & 0x7fffu, b1 = b >> 15;
    uint32_t p0 = a0 * b0;
    uint32_t p1 = a1 * b0;
    uint32_t p2 = a0 * b1;
    uint32_t p3 = a1 * b1;
    uint32_t r = p0;
    uint32_t t1 = ss_t4_m31_add((p1 & 0xffffu) << 15, p1 >> 16);
    uint32_t t2 = ss_t4_m31_add((p2 & 0xffffu) << 15, p2 >> 16);
    uint32_t t3 = ss_t4_m31_add((p3 & 1u) << 30, p3 >> 1);
    r = ss_t4_m31_add(r, t1);
    r = ss_t4_m31_add(r, t2);
    r = ss_t4_m31_add(r, t3);
    return r;
}

static void ss_t4_helper_ntt_butterfly(uint32_t k[8],
                                       uint32_t mode_stride,
                                       uint32_t w0, uint32_t w1,
                                       uint32_t w2, uint32_t w3) {
    static const uint8_t PAIRS[3][4][2] = {
        { {0, 1}, {2, 3}, {4, 5}, {6, 7} }, /* stride 1 */
        { {0, 2}, {1, 3}, {4, 6}, {5, 7} }, /* stride 2 */
        { {0, 4}, {1, 5}, {2, 6}, {3, 7} }  /* stride 4 */
    };
    uint32_t mode = mode_stride & 1u;
    uint32_t sidx = (mode_stride >> 1) & 3u;
    if (sidx > 2u) return;
    uint32_t tw[4] = { w0, w1, w2, w3 };

    if (mode == 0u) {
        /* Mode 0: P = 65521 on low 16 bits, preserving high 16 bits verbatim */
        for (uint32_t j = 0u; j < 4u; j++) {
            uint32_t ia = PAIRS[sidx][j][0], ib = PAIRS[sidx][j][1];
            uint32_t wa = k[ia], wb = k[ib];
            uint32_t a = wa & 0xffffu, b = wb & 0xffffu;
            uint32_t w = tw[j] % SS_T4_PRIME_65521;
            if (w == 0u) continue;
            if (a < SS_T4_PRIME_65521 && b < SS_T4_PRIME_65521) {
                uint32_t t = (b * w) % SS_T4_PRIME_65521;
                uint32_t u = a + t;
                if (u >= SS_T4_PRIME_65521) u -= SS_T4_PRIME_65521;
                uint32_t v = a >= t ? (a - t) : (a + SS_T4_PRIME_65521 - t);
                k[ia] = (wa & 0xffff0000u) | u;
                k[ib] = (wb & 0xffff0000u) | v;
            }
        }
    } else {
        /* Mode 1: P = 2^31 - 1 (M31) on low 31 bits, preserving bit 31 verbatim */
        for (uint32_t j = 0u; j < 4u; j++) {
            uint32_t ia = PAIRS[sidx][j][0], ib = PAIRS[sidx][j][1];
            uint32_t wa = k[ia], wb = k[ib];
            uint32_t a = wa & SS_T4_PRIME_M31, b = wb & SS_T4_PRIME_M31;
            uint32_t w = tw[j] % SS_T4_PRIME_M31;
            if (w == 0u) continue;
            if (a < SS_T4_PRIME_M31 && b < SS_T4_PRIME_M31) {
                uint32_t t = ss_t4_m31_mul(b, w);
                uint32_t u = ss_t4_m31_add(a, t);
                uint32_t v = ss_t4_m31_sub(a, t);
                k[ia] = (wa & 0x80000000u) | u;
                k[ib] = (wb & 0x80000000u) | v;
            }
        }
    }
}

/* ============================================================================
 * Pure-C11 Zero-Alloc Reference Interpreter (All 16 Stage Families)
 * ============================================================================ */

static void ss_t4_apply_stage_interp(const SsT4Stage *st, uint32_t k[SS_T4_SLAB_WORDS]) {
    const int32_t *p = st->params;
    uint32_t t[8];
    switch (st->family) {
        case SS_T4_FAM_XOR_CONST:
            for (uint32_t i = 0u; i < 8u; i++) k[i] ^= (uint32_t)p[i];
            return;
        case SS_T4_FAM_ADD_CONST:
            for (uint32_t i = 0u; i < 8u; i++) k[i] += (uint32_t)p[i];
            return;
        case SS_T4_FAM_ROTL32:
            for (uint32_t i = 0u; i < 8u; i++) k[i] = ss_t4_rotl32(k[i], (uint32_t)p[i]);
            return;
        case SS_T4_FAM_XORSHIFT_RIGHT:
            for (uint32_t i = 0u; i < 8u; i++) {
                uint32_t s = (uint32_t)p[i] & 31u;
                if (s) k[i] ^= (k[i] >> s);
            }
            return;
        case SS_T4_FAM_XORSHIFT_LEFT:
            for (uint32_t i = 0u; i < 8u; i++) {
                uint32_t s = (uint32_t)p[i] & 31u;
                if (s) k[i] ^= (k[i] << s);
            }
            return;
        case SS_T4_FAM_MUL_ODD:
            for (uint32_t i = 0u; i < 8u; i++) k[i] *= (uint32_t)p[i];
            return;
        case SS_T4_FAM_PERMUTE:
            memcpy(t, k, sizeof(t));
            for (uint32_t i = 0u; i < 8u; i++) {
                uint32_t idx = (uint32_t)p[i] & 7u;
                k[i] = t[idx];
            }
            return;
        case SS_T4_FAM_XOR_WORD:
            memcpy(t, k, sizeof(t));
            for (uint32_t i = 0u; i < 8u; i++) {
                if (p[i] >= 0 && p[i] < 8) k[i] = t[i] ^ t[p[i]];
            }
            return;
        case SS_T4_FAM_ADD_WORD:
            memcpy(t, k, sizeof(t));
            for (uint32_t i = 0u; i < 8u; i++) {
                if (p[i] >= 0 && p[i] < 8) k[i] = t[i] + t[p[i]];
            }
            return;
        case SS_T4_FAM_ADD64_PAIRS:
            memcpy(t, k, sizeof(t));
            for (uint32_t j = 0u; j < 4u; j++) {
                if (p[j] < 0 || p[j] >= 4) continue;
                uint32_t m = (uint32_t)p[j];
                uint32_t lo = t[2u * j] + t[2u * m];
                uint32_t carry = (lo < t[2u * j]) ? 1u : 0u;
                k[2u * j] = lo;
                k[2u * j + 1u] = t[2u * j + 1u] + t[2u * m + 1u] + carry;
            }
            return;
        case SS_T4_FAM_ROTL64_PAIRS:
            for (uint32_t j = 0u; j < 4u; j++) {
                uint32_t r = (uint32_t)p[j] & 63u;
                uint32_t lo = k[2u * j], hi = k[2u * j + 1u];
                if (r >= 32u) { uint32_t s = lo; lo = hi; hi = s; r -= 32u; }
                if (r > 0u) {
                    uint32_t nlo = (lo << r) | (hi >> (32u - r));
                    uint32_t nhi = (hi << r) | (lo >> (32u - r));
                    lo = nlo; hi = nhi;
                }
                k[2u * j] = lo;
                k[2u * j + 1u] = hi;
            }
            return;
        case SS_T4_FAM_SHL1_REDUCE: {
            uint32_t mask = 0u - (k[7] >> 31);
            for (uint32_t i = 7u; i > 0u; i--) k[i] = (k[i] << 1) | (k[i - 1u] >> 31);
            k[0] <<= 1;
            for (uint32_t i = 0u; i < 8u; i++) k[i] ^= ((uint32_t)p[i] & mask);
            return;
        }
        case SS_T4_FAM_GF32_CLMUL_REDUCE: {
            uint32_t poly = (uint32_t)p[0];
            for (uint32_t i = 0u; i < 8u; i++) {
                uint32_t m = (uint32_t)p[1u + i];
                if (m != 1u) k[i] = ss_t4_gf32_mul(k[i], m, poly);
            }
            return;
        }
        case SS_T4_FAM_ARX64_SPECK_MIX: {
            for (uint32_t b = 0u; b < 2u; b++) {
                uint32_t alpha = (uint32_t)p[4u * b + 0u] & 63u;
                uint32_t beta  = (uint32_t)p[4u * b + 1u] & 63u;
                uint32_t klo   = (uint32_t)p[4u * b + 2u];
                uint32_t khi   = (uint32_t)p[4u * b + 3u];
                uint32_t xlo = k[4u * b + 0u], xhi = k[4u * b + 1u];
                uint32_t ylo = k[4u * b + 2u], yhi = k[4u * b + 3u];
                /* rotr64(x, alpha) */
                if (alpha > 0u) {
                    uint32_t r = alpha;
                    if (r >= 32u) { uint32_t s = xlo; xlo = xhi; xhi = s; r -= 32u; }
                    if (r > 0u) {
                        uint32_t nlo = (xlo >> r) | (xhi << (32u - r));
                        uint32_t nhi = (xhi >> r) | (xlo << (32u - r));
                        xlo = nlo; xhi = nhi;
                    }
                }
                /* x = (x + y) ^ key */
                uint32_t slo = xlo + ylo;
                uint32_t carry = (slo < xlo) ? 1u : 0u;
                uint32_t shi = xhi + yhi + carry;
                xlo = slo ^ klo;
                xhi = shi ^ khi;
                /* rotl64(y, beta) ^ x */
                if (beta > 0u) {
                    uint32_t r = beta;
                    if (r >= 32u) { uint32_t s = ylo; ylo = yhi; yhi = s; r -= 32u; }
                    if (r > 0u) {
                        uint32_t nlo = (ylo << r) | (yhi >> (32u - r));
                        uint32_t nhi = (yhi << r) | (ylo >> (32u - r));
                        ylo = nlo; yhi = nhi;
                    }
                }
                ylo ^= xlo;
                yhi ^= xhi;
                k[4u * b + 0u] = xlo;
                k[4u * b + 1u] = xhi;
                k[4u * b + 2u] = ylo;
                k[4u * b + 3u] = yhi;
            }
            return;
        }
        case SS_T4_FAM_HILBERT3D_MORTON: {
            uint32_t packed = 0u;
            for (uint32_t i = 0u; i < 8u; i++) {
                packed |= (((uint32_t)p[i] & 7u) << (3u * i));
            }
            ss_t4_helper_hilbert3d(k, packed);
            return;
        }
        case SS_T4_FAM_NTT_BUTTERFLY_MOD: {
            uint32_t mode = (uint32_t)p[0] & 1u;
            uint32_t stride = (uint32_t)p[1];
            uint32_t sidx = (stride == 1u) ? 0u : (stride == 2u ? 1u : (stride == 4u ? 2u : 3u));
            ss_t4_helper_ntt_butterfly(k, mode | (sidx << 1),
                                       (uint32_t)p[2], (uint32_t)p[3],
                                       (uint32_t)p[4], (uint32_t)p[5]);
            return;
        }
        default:
            return;
    }
}

void ss_t4_eval_interp(const SsT4Program *prog, uint32_t k[SS_T4_SLAB_WORDS]) {
    if (!prog || prog->stage_count > SS_T4_MAX_STAGES) return;
    for (uint32_t s = 0u; s < prog->stage_count; s++) {
        ss_t4_apply_stage_interp(&prog->stages[s], k);
    }
}

/* ============================================================================
 * Native x86_64 System V ABI W^X Machine Code Emitter
 * ============================================================================ */

#if SS_T4_ARCH_X86_64

typedef struct {
    uint8_t *buf;
    size_t   cap;
    size_t   len;
    int      overflow;
} SsX64Emit;

static inline void x64_u8(SsX64Emit *e, uint8_t b) {
    if (e->len < e->cap) e->buf[e->len++] = b;
    else e->overflow = 1;
}

static inline void x64_u32(SsX64Emit *e, uint32_t v) {
    if (e->len + 4u <= e->cap) {
        e->buf[e->len + 0u] = (uint8_t)(v & 0xffu);
        e->buf[e->len + 1u] = (uint8_t)((v >> 8) & 0xffu);
        e->buf[e->len + 2u] = (uint8_t)((v >> 16) & 0xffu);
        e->buf[e->len + 3u] = (uint8_t)((v >> 24) & 0xffu);
        e->len += 4u;
    } else {
        e->overflow = 1;
    }
}

static inline void x64_u64(SsX64Emit *e, uint64_t v) {
    x64_u32(e, (uint32_t)(v & 0xffffffffULL));
    x64_u32(e, (uint32_t)(v >> 32));
}

/* Snapshot k[0..7] -> [rsp+0..31] */
static void x64_emit_snapshot(SsX64Emit *e) {
    for (uint8_t off = 0u; off < 32u; off = (uint8_t)(off + 8u)) {
        /* mov rax, [rdi + off] */
        x64_u8(e, 0x48u); x64_u8(e, 0x8bu); x64_u8(e, 0x47u); x64_u8(e, off);
        /* mov [rsp + off], rax */
        x64_u8(e, 0x48u); x64_u8(e, 0x89u); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, off);
    }
}

static int ss_t4_emit_x86_64(SsX64Emit *e, const SsT4Program *prog) {
    /* Prologue: sub rsp, 72 (maintains 16-byte stack alignment for helper calls) */
    x64_u8(e, 0x48u); x64_u8(e, 0x83u); x64_u8(e, 0xecu); x64_u8(e, 0x48u);

    for (uint32_t s = 0u; s < prog->stage_count; s++) {
        const SsT4Stage *st = &prog->stages[s];
        const int32_t *p = st->params;

        switch (st->family) {
            case SS_T4_FAM_XOR_CONST:
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint32_t c = (uint32_t)p[i];
                    if (c == 0u) continue;
                    /* xor dword [rdi + 4*i], imm32 */
                    x64_u8(e, 0x81u); x64_u8(e, 0x77u); x64_u8(e, (uint8_t)(4u * i)); x64_u32(e, c);
                }
                break;

            case SS_T4_FAM_ADD_CONST:
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint32_t c = (uint32_t)p[i];
                    if (c == 0u) continue;
                    /* add dword [rdi + 4*i], imm32 */
                    x64_u8(e, 0x81u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(4u * i)); x64_u32(e, c);
                }
                break;

            case SS_T4_FAM_ROTL32:
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint8_t r = (uint8_t)((uint32_t)p[i] & 31u);
                    if (r == 0u) continue;
                    /* rol dword [rdi + 4*i], r */
                    x64_u8(e, 0xc1u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(4u * i)); x64_u8(e, r);
                }
                break;

            case SS_T4_FAM_XORSHIFT_RIGHT:
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint8_t sh = (uint8_t)((uint32_t)p[i] & 31u);
                    if (sh == 0u) continue;
                    uint8_t off = (uint8_t)(4u * i);
                    /* mov eax, [rdi+off]; shr eax, sh; xor [rdi+off], eax */
                    x64_u8(e, 0x8bu); x64_u8(e, 0x47u); x64_u8(e, off);
                    x64_u8(e, 0xc1u); x64_u8(e, 0xe8u); x64_u8(e, sh);
                    x64_u8(e, 0x31u); x64_u8(e, 0x47u); x64_u8(e, off);
                }
                break;

            case SS_T4_FAM_XORSHIFT_LEFT:
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint8_t sh = (uint8_t)((uint32_t)p[i] & 31u);
                    if (sh == 0u) continue;
                    uint8_t off = (uint8_t)(4u * i);
                    /* mov eax, [rdi+off]; shl eax, sh; xor [rdi+off], eax */
                    x64_u8(e, 0x8bu); x64_u8(e, 0x47u); x64_u8(e, off);
                    x64_u8(e, 0xc1u); x64_u8(e, 0xe0u); x64_u8(e, sh);
                    x64_u8(e, 0x31u); x64_u8(e, 0x47u); x64_u8(e, off);
                }
                break;

            case SS_T4_FAM_MUL_ODD:
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint32_t c = (uint32_t)p[i];
                    if (c == 1u) continue;
                    uint8_t off = (uint8_t)(4u * i);
                    /* imul eax, [rdi+off], imm32; mov [rdi+off], eax */
                    x64_u8(e, 0x69u); x64_u8(e, 0x47u); x64_u8(e, off); x64_u32(e, c);
                    x64_u8(e, 0x89u); x64_u8(e, 0x47u); x64_u8(e, off);
                }
                break;

            case SS_T4_FAM_PERMUTE:
                x64_emit_snapshot(e);
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint32_t src = (uint32_t)p[i] & 7u;
                    if (src == i) continue;
                    /* mov eax, [rsp + 4*src]; mov [rdi + 4*i], eax */
                    x64_u8(e, 0x8bu); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, (uint8_t)(4u * src));
                    x64_u8(e, 0x89u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(4u * i));
                }
                break;

            case SS_T4_FAM_XOR_WORD:
                x64_emit_snapshot(e);
                for (uint32_t i = 0u; i < 8u; i++) {
                    if (p[i] < 0 || p[i] >= 8) continue;
                    /* mov eax, [rsp+4*i]; xor eax, [rsp+4*p[i]]; mov [rdi+4*i], eax */
                    x64_u8(e, 0x8bu); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, (uint8_t)(4u * i));
                    x64_u8(e, 0x33u); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, (uint8_t)(4u * (uint32_t)p[i]));
                    x64_u8(e, 0x89u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(4u * i));
                }
                break;

            case SS_T4_FAM_ADD_WORD:
                x64_emit_snapshot(e);
                for (uint32_t i = 0u; i < 8u; i++) {
                    if (p[i] < 0 || p[i] >= 8) continue;
                    /* mov eax, [rsp+4*i]; add eax, [rsp+4*p[i]]; mov [rdi+4*i], eax */
                    x64_u8(e, 0x8bu); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, (uint8_t)(4u * i));
                    x64_u8(e, 0x03u); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, (uint8_t)(4u * (uint32_t)p[i]));
                    x64_u8(e, 0x89u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(4u * i));
                }
                break;

            case SS_T4_FAM_ADD64_PAIRS:
                x64_emit_snapshot(e);
                for (uint32_t j = 0u; j < 4u; j++) {
                    if (p[j] < 0 || p[j] >= 4) continue;
                    /* mov rax, [rsp+8*j]; add rax, [rsp+8*p[j]]; mov [rdi+8*j], rax */
                    x64_u8(e, 0x48u); x64_u8(e, 0x8bu); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, (uint8_t)(8u * j));
                    x64_u8(e, 0x48u); x64_u8(e, 0x03u); x64_u8(e, 0x44u); x64_u8(e, 0x24u); x64_u8(e, (uint8_t)(8u * (uint32_t)p[j]));
                    x64_u8(e, 0x48u); x64_u8(e, 0x89u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(8u * j));
                }
                break;

            case SS_T4_FAM_ROTL64_PAIRS:
                for (uint32_t j = 0u; j < 4u; j++) {
                    uint8_t r = (uint8_t)((uint32_t)p[j] & 63u);
                    if (r == 0u) continue;
                    /* rol qword [rdi + 8*j], r */
                    x64_u8(e, 0x48u); x64_u8(e, 0xc1u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(8u * j)); x64_u8(e, r);
                }
                break;

            case SS_T4_FAM_SHL1_REDUCE:
                /* mov r8d, [rdi+28]; sar r8d, 31 */
                x64_u8(e, 0x44u); x64_u8(e, 0x8bu); x64_u8(e, 0x47u); x64_u8(e, 28u);
                x64_u8(e, 0x41u); x64_u8(e, 0xc1u); x64_u8(e, 0xf8u); x64_u8(e, 31u);
                /* shl qword [rdi+0], 1; rcl [rdi+8], 1; rcl [rdi+16], 1; rcl [rdi+24], 1 */
                x64_u8(e, 0x48u); x64_u8(e, 0xd1u); x64_u8(e, 0x67u); x64_u8(e, 0u);
                x64_u8(e, 0x48u); x64_u8(e, 0xd1u); x64_u8(e, 0x57u); x64_u8(e, 8u);
                x64_u8(e, 0x48u); x64_u8(e, 0xd1u); x64_u8(e, 0x57u); x64_u8(e, 16u);
                x64_u8(e, 0x48u); x64_u8(e, 0xd1u); x64_u8(e, 0x57u); x64_u8(e, 24u);
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint32_t r = (uint32_t)p[i];
                    if (r == 0u) continue;
                    /* mov eax, imm32; and eax, r8d; xor [rdi+4*i], eax */
                    x64_u8(e, 0xb8u); x64_u32(e, r);
                    x64_u8(e, 0x44u); x64_u8(e, 0x21u); x64_u8(e, 0xc0u);
                    x64_u8(e, 0x31u); x64_u8(e, 0x47u); x64_u8(e, (uint8_t)(4u * i));
                }
                break;

            case SS_T4_FAM_GF32_CLMUL_REDUCE: {
                uint32_t poly = (uint32_t)p[0];
                /* mov r9d, poly */
                x64_u8(e, 0x41u); x64_u8(e, 0xb9u); x64_u32(e, poly);
                for (uint32_t i = 0u; i < 8u; i++) {
                    uint32_t m = (uint32_t)p[1u + i];
                    if (m == 1u) continue;
                    uint8_t off = (uint8_t)(4u * i);
                    /* mov eax, [rdi+off]; mov edx, m; xor r8d, r8d; mov ecx, 32 */
                    x64_u8(e, 0x8bu); x64_u8(e, 0x47u); x64_u8(e, off);
                    x64_u8(e, 0xbau); x64_u32(e, m);
                    x64_u8(e, 0x45u); x64_u8(e, 0x31u); x64_u8(e, 0xc0u);
                    x64_u8(e, 0xb9u); x64_u32(e, 32u);
                    size_t loop_start = e->len;
                    /* mov r10d, edx; and r10d, 1; neg r10d; and r10d, eax; xor r8d, r10d */
                    x64_u8(e, 0x41u); x64_u8(e, 0x89u); x64_u8(e, 0xd2u);
                    x64_u8(e, 0x41u); x64_u8(e, 0x83u); x64_u8(e, 0xe2u); x64_u8(e, 0x01u);
                    x64_u8(e, 0x41u); x64_u8(e, 0xf7u); x64_u8(e, 0xdau);
                    x64_u8(e, 0x41u); x64_u8(e, 0x21u); x64_u8(e, 0xc2u);
                    x64_u8(e, 0x45u); x64_u8(e, 0x31u); x64_u8(e, 0xd0u);
                    /* mov r10d, eax; sar r10d, 31; and r10d, r9d; shl eax, 1; xor eax, r10d */
                    x64_u8(e, 0x41u); x64_u8(e, 0x89u); x64_u8(e, 0xc2u);
                    x64_u8(e, 0x41u); x64_u8(e, 0xc1u); x64_u8(e, 0xfau); x64_u8(e, 31u);
                    x64_u8(e, 0x45u); x64_u8(e, 0x21u); x64_u8(e, 0xcau);
                    x64_u8(e, 0xd1u); x64_u8(e, 0xe0u);
                    x64_u8(e, 0x44u); x64_u8(e, 0x31u); x64_u8(e, 0xd0u);
                    /* shr edx, 1; dec ecx; jnz loop_start */
                    x64_u8(e, 0xd1u); x64_u8(e, 0xeau);
                    x64_u8(e, 0xffu); x64_u8(e, 0xc9u);
                    int32_t rel = (int32_t)loop_start - (int32_t)(e->len + 2u);
                    x64_u8(e, 0x75u); x64_u8(e, (uint8_t)(rel & 0xff));
                    /* mov [rdi+off], r8d */
                    x64_u8(e, 0x44u); x64_u8(e, 0x89u); x64_u8(e, 0x47u); x64_u8(e, off);
                }
                break;
            }

            case SS_T4_FAM_ARX64_SPECK_MIX:
                for (uint32_t b = 0u; b < 2u; b++) {
                    uint8_t alpha = (uint8_t)((uint32_t)p[4u * b + 0u] & 63u);
                    uint8_t beta  = (uint8_t)((uint32_t)p[4u * b + 1u] & 63u);
                    uint64_t key64 = (uint64_t)(uint32_t)p[4u * b + 2u] |
                                     ((uint64_t)(uint32_t)p[4u * b + 3u] << 32);
                    uint8_t off_x = (uint8_t)(16u * b);
                    uint8_t off_y = (uint8_t)(16u * b + 8u);
                    /* mov rax, [rdi+off_x]; mov rdx, [rdi+off_y] */
                    x64_u8(e, 0x48u); x64_u8(e, 0x8bu); x64_u8(e, 0x47u); x64_u8(e, off_x);
                    x64_u8(e, 0x48u); x64_u8(e, 0x8bu); x64_u8(e, 0x57u); x64_u8(e, off_y);
                    if (alpha > 0u) {
                        /* ror rax, alpha */
                        x64_u8(e, 0x48u); x64_u8(e, 0xc1u); x64_u8(e, 0xc8u); x64_u8(e, alpha);
                    }
                    /* add rax, rdx */
                    x64_u8(e, 0x48u); x64_u8(e, 0x01u); x64_u8(e, 0xd0u);
                    if (key64 != 0ULL) {
                        /* mov rcx, key64; xor rax, rcx */
                        x64_u8(e, 0x48u); x64_u8(e, 0xb9u); x64_u64(e, key64);
                        x64_u8(e, 0x48u); x64_u8(e, 0x31u); x64_u8(e, 0xc8u);
                    }
                    /* mov [rdi+off_x], rax */
                    x64_u8(e, 0x48u); x64_u8(e, 0x89u); x64_u8(e, 0x47u); x64_u8(e, off_x);
                    if (beta > 0u) {
                        /* rol rdx, beta */
                        x64_u8(e, 0x48u); x64_u8(e, 0xc1u); x64_u8(e, 0xc2u); x64_u8(e, beta);
                    }
                    /* xor rdx, rax; mov [rdi+off_y], rdx */
                    x64_u8(e, 0x48u); x64_u8(e, 0x31u); x64_u8(e, 0xc2u);
                    x64_u8(e, 0x48u); x64_u8(e, 0x89u); x64_u8(e, 0x57u); x64_u8(e, off_y);
                }
                break;

            case SS_T4_FAM_HILBERT3D_MORTON: {
                uint32_t packed = 0u;
                for (uint32_t i = 0u; i < 8u; i++) {
                    packed |= (((uint32_t)p[i] & 7u) << (3u * i));
                }
                if (packed == 0u) break;
                void (*helper)(uint32_t k[8], uint32_t) = ss_t4_helper_hilbert3d;
                uint64_t addr = 0ULL;
                memcpy(&addr, &helper, sizeof(addr));
                /* mov [rsp+32], rdi; mov esi, packed; mov rax, addr; call rax; mov rdi, [rsp+32] */
                x64_u8(e, 0x48u); x64_u8(e, 0x89u); x64_u8(e, 0x7cu); x64_u8(e, 0x24u); x64_u8(e, 0x20u);
                x64_u8(e, 0xbeu); x64_u32(e, packed);
                x64_u8(e, 0x48u); x64_u8(e, 0xb8u); x64_u64(e, addr);
                x64_u8(e, 0xffu); x64_u8(e, 0xd0u);
                x64_u8(e, 0x48u); x64_u8(e, 0x8bu); x64_u8(e, 0x7cu); x64_u8(e, 0x24u); x64_u8(e, 0x20u);
                break;
            }

            case SS_T4_FAM_NTT_BUTTERFLY_MOD: {
                uint32_t mode = (uint32_t)p[0] & 1u;
                uint32_t stride = (uint32_t)p[1];
                uint32_t sidx = (stride == 1u) ? 0u : (stride == 2u ? 1u : (stride == 4u ? 2u : 3u));
                if (sidx > 2u) return -1;
                uint32_t meta = mode | (sidx << 1);
                void (*helper)(uint32_t k[8], uint32_t, uint32_t, uint32_t, uint32_t, uint32_t) = ss_t4_helper_ntt_butterfly;
                uint64_t addr = 0ULL;
                memcpy(&addr, &helper, sizeof(addr));
                /* mov [rsp+32], rdi */
                x64_u8(e, 0x48u); x64_u8(e, 0x89u); x64_u8(e, 0x7cu); x64_u8(e, 0x24u); x64_u8(e, 0x20u);
                /* esi=meta, edx=w0, ecx=w1, r8d=w2, r9d=w3 */
                x64_u8(e, 0xbeu); x64_u32(e, meta);
                x64_u8(e, 0xbau); x64_u32(e, (uint32_t)p[2]);
                x64_u8(e, 0xb9u); x64_u32(e, (uint32_t)p[3]);
                x64_u8(e, 0x41u); x64_u8(e, 0xb8u); x64_u32(e, (uint32_t)p[4]);
                x64_u8(e, 0x41u); x64_u8(e, 0xb9u); x64_u32(e, (uint32_t)p[5]);
                /* mov rax, addr; call rax; mov rdi, [rsp+32] */
                x64_u8(e, 0x48u); x64_u8(e, 0xb8u); x64_u64(e, addr);
                x64_u8(e, 0xffu); x64_u8(e, 0xd0u);
                x64_u8(e, 0x48u); x64_u8(e, 0x8bu); x64_u8(e, 0x7cu); x64_u8(e, 0x24u); x64_u8(e, 0x20u);
                break;
            }

            default:
                return -1;
        }
    }

    /* Epilogue: add rsp, 72; ret */
    x64_u8(e, 0x48u); x64_u8(e, 0x83u); x64_u8(e, 0xc4u); x64_u8(e, 0x48u);
    x64_u8(e, 0xc3u);
    return e->overflow ? -1 : 0;
}

#elif SS_T4_ARCH_ARM64

typedef struct {
    uint32_t *buf;
    size_t    cap_insns;
    size_t    len_insns;
    int       overflow;
} SsArm64Emit;

static inline void a64_emit(SsArm64Emit *e, uint32_t insn) {
    if (e->len_insns < e->cap_insns) e->buf[e->len_insns++] = insn;
    else e->overflow = 1;
}

static void a64_mov_w(SsArm64Emit *e, uint32_t rd, uint32_t imm) {
    /* movz wd, imm16; movk wd, imm16<<16 */
    a64_emit(e, 0x52800000u | ((imm & 0xffffu) << 5) | rd);
    if (imm >> 16) {
        a64_emit(e, 0x72a00000u | (((imm >> 16) & 0xffffu) << 5) | rd);
    }
}

static void a64_mov_x64(SsArm64Emit *e, uint32_t rd, uint64_t imm) {
    a64_emit(e, 0xd2800000u | (((uint32_t)(imm & 0xffffULL)) << 5) | rd);
    if ((imm >> 16) & 0xffffULL) a64_emit(e, 0xf2a00000u | (((uint32_t)((imm >> 16) & 0xffffULL)) << 5) | rd);
    if ((imm >> 32) & 0xffffULL) a64_emit(e, 0xf2c00000u | (((uint32_t)((imm >> 32) & 0xffffULL)) << 5) | rd);
    if ((imm >> 48) & 0xffffULL) a64_emit(e, 0xf2e00000u | (((uint32_t)((imm >> 48) & 0xffffULL)) << 5) | rd);
}

static void ss_t4_helper_stage_fallback(const SsT4Stage *st, uint32_t k[8]) {
    ss_t4_apply_stage_interp(st, k);
}

static int ss_t4_emit_arm64(SsArm64Emit *e, const SsT4Program *prog, const SsT4Program *pinned_copy) {
    /* stp x29, x30, [sp, #-32]!; stp x19, x20, [sp, #16]; mov x19, x0 */
    a64_emit(e, 0xa9be7bfdu);
    a64_emit(e, 0xa90153f3u);
    a64_emit(e, 0xaa0003f3u);

    for (uint32_t s = 0u; s < prog->stage_count; s++) {
        const SsT4Stage *st = &prog->stages[s];
        const int32_t *p = st->params;
        if (st->family == SS_T4_FAM_XOR_CONST) {
            for (uint32_t i = 0u; i < 8u; i++) {
                uint32_t c = (uint32_t)p[i];
                if (c == 0u) continue;
                /* ldr w1, [x19, #4*i]; mov w2, c; eor w1, w1, w2; str w1, [x19, #4*i] */
                a64_emit(e, 0xb9400261u | (i << 10));
                a64_mov_w(e, 2u, c);
                a64_emit(e, 0x4a020021u);
                a64_emit(e, 0xb9000261u | (i << 10));
            }
        } else if (st->family == SS_T4_FAM_ADD_CONST) {
            for (uint32_t i = 0u; i < 8u; i++) {
                uint32_t c = (uint32_t)p[i];
                if (c == 0u) continue;
                a64_emit(e, 0xb9400261u | (i << 10));
                a64_mov_w(e, 2u, c);
                a64_emit(e, 0x0b020021u);
                a64_emit(e, 0xb9000261u | (i << 10));
            }
        } else if (st->family == SS_T4_FAM_ROTL32) {
            for (uint32_t i = 0u; i < 8u; i++) {
                uint32_t r = (uint32_t)p[i] & 31u;
                if (r == 0u) continue;
                uint32_t ror_amt = (32u - r) & 31u;
                /* ldr w1, [x19, #4*i]; extr w1, w1, w1, #ror_amt; str w1, [x19, #4*i] */
                a64_emit(e, 0xb9400261u | (i << 10));
                a64_emit(e, 0x13810021u | (ror_amt << 10));
                a64_emit(e, 0xb9000261u | (i << 10));
            }
        } else {
            void (*fn)(const SsT4Stage *, uint32_t k[8]) = ss_t4_helper_stage_fallback;
            uint64_t fn_addr = 0ULL;
            memcpy(&fn_addr, &fn, sizeof(fn_addr));
            a64_mov_x64(e, 0u, (uint64_t)(uintptr_t)&pinned_copy->stages[s]);
            a64_emit(e, 0xaa1303e1u); /* mov x1, x19 */
            a64_mov_x64(e, 9u, fn_addr);
            a64_emit(e, 0xd63f0120u); /* blr x9 */
        }
    }

    /* ldp x19, x20, [sp, #16]; ldp x29, x30, [sp], #32; ret */
    a64_emit(e, 0xa94153f3u);
    a64_emit(e, 0xa8c27bfdu);
    a64_emit(e, 0xd65f03c0u);
    return e->overflow ? -1 : 0;
}

#endif

/* ============================================================================
 * Arena Lifecycle, Strict W^X Compile & Batch Screening
 * ============================================================================ */

int ss_t4_jit_init(SsT4JitArena *arena) {
    if (!arena) return -1;
    memset(arena, 0, sizeof(*arena));
    arena->code_cap = SS_T4_CODE_CAP;
    arena->wx_strict_enforced = true;

#if SS_T4_ARCH_X86_64 || SS_T4_ARCH_ARM64
#if SS_T4_APPLE_ARM64_JIT
    void *p = mmap(NULL, arena->code_cap, PROT_READ | PROT_WRITE | PROT_EXEC,
                   MAP_PRIVATE | MAP_ANONYMOUS | MAP_JIT, -1, 0);
#else
    void *p = mmap(NULL, arena->code_cap, PROT_READ | PROT_WRITE,
                   MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
#endif
    if (p == MAP_FAILED) {
        arena->code_page = NULL;
        arena->backend = SS_T4_BACKEND_INTERP;
        return 0; /* graceful zero-alloc interpreter fallback */
    }
    arena->code_page = (uint8_t *)p;
    arena->is_exec = false;
#if SS_T4_ARCH_X86_64
    arena->backend = SS_T4_BACKEND_X86_64;
#else
    arena->backend = SS_T4_BACKEND_ARM64;
#endif
#else
    arena->code_page = NULL;
    arena->backend = SS_T4_BACKEND_INTERP;
#endif
    return 0;
}

void ss_t4_jit_destroy(SsT4JitArena *arena) {
    if (!arena) return;
#if SS_T4_HAS_MMAP
    if (arena->code_page) {
        munmap(arena->code_page, arena->code_cap);
    }
#endif
    memset(arena, 0, sizeof(*arena));
}

int ss_t4_jit_compile(SsT4JitArena *arena, const SsT4Program *prog) {
    if (!arena || !prog || prog->stage_count > SS_T4_MAX_STAGES) return -1;
    for (uint32_t s = 0u; s < prog->stage_count; s++) {
        if (prog->stages[s].family >= SS_T4_FAM_COUNT) return -1;
    }

    SsT4Program prev_prog = arena->fallback_prog;
    arena->fallback_prog = *prog;

    if (arena->backend == SS_T4_BACKEND_INTERP || !arena->code_page) {
        arena->code_len = 0u;
        arena->compiles++;
        return 0;
    }

#if SS_T4_APPLE_ARM64_JIT
    pthread_jit_write_protect_np(0);
    arena->is_exec = false;
#elif SS_T4_HAS_MMAP
    if (arena->is_exec) {
        if (mprotect(arena->code_page, arena->code_cap, PROT_READ | PROT_WRITE) != 0) {
            arena->fallback_prog = prev_prog;
            return -2;
        }
        arena->is_exec = false;
    }
#endif

    int rc = -1;
#if SS_T4_ARCH_X86_64
    SsX64Emit em = { arena->code_page, arena->code_cap, 0u, 0 };
    rc = ss_t4_emit_x86_64(&em, prog);
    arena->code_len = em.len;
#elif SS_T4_ARCH_ARM64
    SsArm64Emit em = { (uint32_t *)(void *)arena->code_page, arena->code_cap / 4u, 0u, 0 };
    rc = ss_t4_emit_arm64(&em, prog, &arena->fallback_prog);
    arena->code_len = em.len_insns * 4u;
#endif
    if (rc != 0) {
#if SS_T4_APPLE_ARM64_JIT
        pthread_jit_write_protect_np(1);
#endif
        arena->fallback_prog = prev_prog;
        return rc;
    }

#if SS_T4_APPLE_ARM64_JIT
    pthread_jit_write_protect_np(1);
    sys_icache_invalidate(arena->code_page, arena->code_len);
    arena->is_exec = true;
#elif SS_T4_HAS_MMAP
    __builtin___clear_cache((char *)arena->code_page, (char *)(arena->code_page + arena->code_len));
    if (mprotect(arena->code_page, arena->code_cap, PROT_READ | PROT_EXEC) != 0) return -3;
    arena->is_exec = true;
#endif
    arena->compiles++;
    return 0;
}

void ss_t4_jit_eval(SsT4JitArena *arena, uint32_t k[SS_T4_SLAB_WORDS]) {
    if (!arena || !k) return;
    arena->evals++;
    if (arena->backend != SS_T4_BACKEND_INTERP && arena->code_page && arena->is_exec) {
        ss_t4_slab_fn fn = NULL;
        void *ptr = (void *)arena->code_page;
        memcpy(&fn, &ptr, sizeof(fn));
        fn(k);
        return;
    }
    ss_t4_eval_interp(&arena->fallback_prog, k);
}

int ss_t4_jit_screen_batch(SsT4JitArena *arena,
                           const SsT4Program *prog,
                           const uint32_t *inputs,
                           const uint32_t *expected,
                           uint32_t count,
                           SsT4ScreenVerdict *verdict) {
    if (!arena || !prog || !inputs || !expected || !verdict) return -1;
    memset(verdict, 0, sizeof(*verdict));

    uint64_t tc0 = ss_t4_now_ns();
    int rc = ss_t4_jit_compile(arena, prog);
    uint64_t tc1 = ss_t4_now_ns();
    if (rc != 0) return rc;

    uint64_t te0 = ss_t4_now_ns();
    uint64_t digest = 0xcbf29ce484222325ULL;
    uint32_t mismatches = 0u;
    for (uint32_t v = 0u; v < count; v++) {
        uint32_t k[8];
        memcpy(k, inputs + (size_t)v * 8u, sizeof(k));
        ss_t4_jit_eval(arena, k);
        const uint32_t *want = expected + (size_t)v * 8u;
        uint32_t diff = 0u;
        for (uint32_t i = 0u; i < 8u; i++) {
            diff |= (k[i] ^ want[i]);
            uint32_t w = k[i];
            for (uint32_t b = 0u; b < 4u; b++) {
                digest ^= (uint64_t)((w >> (8u * b)) & 0xffu);
                digest *= 0x100000001b3ULL;
            }
        }
        if (diff != 0u) mismatches++;
    }
    uint64_t te1 = ss_t4_now_ns();

    verdict->vectors = count;
    verdict->mismatches = mismatches;
    verdict->digest = digest;
    verdict->compile_us = (double)(tc1 - tc0) / 1000.0;
    verdict->eval_us = (double)(te1 - te0) / 1000.0;
    verdict->backend = arena->backend;
    return 0;
}

int ss_t4_jit_vbad_unfold_test(SsT4JitArena *arena,
                               const SsT4Program *prog,
                               const uint32_t input[SS_T4_SLAB_WORDS],
                               SsT4VbadResult *out) {
    if (!arena || !prog || !input || !out) return -1;
    memset(out, 0, sizeof(*out));
    if (ss_t4_jit_compile(arena, prog) != 0) return -1;

    uint32_t ref_out[8];
    memcpy(ref_out, input, sizeof(ref_out));
    ss_t4_jit_eval(arena, ref_out);

    if (arena->backend == SS_T4_BACKEND_INTERP || !arena->code_page || arena->code_len < 16u) {
        /* Pure interpreter negative_control check via stage param XOR unfold */
        SsT4Program altered = *prog;
        altered.stages[0].params[0] ^= 0x1;
        uint32_t bad_out[8];
        memcpy(bad_out, input, sizeof(bad_out));
        ss_t4_eval_interp(&altered, bad_out);
        out->vbad_caught = (memcmp(bad_out, ref_out, sizeof(ref_out)) != 0) ? 1 : 0;
        altered.stages[0].params[0] ^= 0x1;
        out->unfold_memcmp = memcmp(&altered, prog, sizeof(*prog));
        uint32_t back_out[8];
        memcpy(back_out, input, sizeof(back_out));
        ss_t4_eval_interp(&altered, back_out);
        out->restored_exact = (memcmp(back_out, ref_out, sizeof(ref_out)) == 0) ? 1 : 0;
        return 0;
    }

#if SS_T4_HAS_MMAP
    uint8_t saved[SS_T4_CODE_CAP];
    uint8_t xor_delta_page[SS_T4_CODE_CAP];
    size_t saved_len = arena->code_len;
    if (saved_len > SS_T4_CODE_CAP) return -6;
    memcpy(saved, arena->code_page, saved_len);

    /* Arch-independent V_BAD: compile an explicit altered stage program (safe on x86_64, arm64,
     * and every stage family — never corrupts prologue opcodes), then unfold the W^X code page
     * via involutory bytewise XOR delta back to saved[0..saved_len) with memcmp == 0. */
    SsT4Program altered_prog = *prog;
    altered_prog.stages[0].params[0] ^= 0x1;
    if (ss_t4_jit_compile(arena, &altered_prog) != 0) return -2;
    size_t bad_len = arena->code_len;
    size_t span = (bad_len > saved_len) ? bad_len : saved_len;
    if (span > SS_T4_CODE_CAP) return -6;
    for (size_t i = 0u; i < span; ++i) {
        uint8_t sb = (i < saved_len) ? saved[i] : 0u;
        uint8_t bb = (i < bad_len) ? arena->code_page[i] : 0u;
        xor_delta_page[i] = (uint8_t)(bb ^ sb);
    }

    uint32_t bad_out[8];
    memcpy(bad_out, input, sizeof(bad_out));
    ss_t4_jit_eval(arena, bad_out);
    out->vbad_caught = (memcmp(bad_out, ref_out, sizeof(ref_out)) != 0) ? 1 : 0;

    /* Strict W^X involutory XOR unfold: RX -> RW -> XOR delta -> memcmp == 0 -> RX */
#if SS_T4_APPLE_ARM64_JIT
    pthread_jit_write_protect_np(0);
    arena->is_exec = false;
    for (size_t i = 0u; i < span; ++i) {
        arena->code_page[i] ^= xor_delta_page[i];
    }
    arena->code_len = saved_len;
    arena->fallback_prog = *prog;
    out->unfold_memcmp = memcmp(arena->code_page, saved, saved_len);
    pthread_jit_write_protect_np(1);
    sys_icache_invalidate(arena->code_page, saved_len);
    arena->is_exec = true;
#else
    if (mprotect(arena->code_page, arena->code_cap, PROT_READ | PROT_WRITE) != 0) return -4;
    arena->is_exec = false;
    for (size_t i = 0u; i < span; ++i) {
        arena->code_page[i] ^= xor_delta_page[i];
    }
    arena->code_len = saved_len;
    arena->fallback_prog = *prog;
    out->unfold_memcmp = memcmp(arena->code_page, saved, saved_len);
    __builtin___clear_cache((char *)arena->code_page, (char *)(arena->code_page + saved_len));
    if (mprotect(arena->code_page, arena->code_cap, PROT_READ | PROT_EXEC) != 0) return -5;
    arena->is_exec = true;
#endif

    uint32_t back_out[8];
    memcpy(back_out, input, sizeof(back_out));
    ss_t4_jit_eval(arena, back_out);
    out->restored_exact = (memcmp(back_out, ref_out, sizeof(ref_out)) == 0) ? 1 : 0;
#endif
    return 0;
}

/* ============================================================================
 * Standalone Verification Harness & Stdin Binary Screener (`make t4-test`)
 * ============================================================================ */

#ifdef SS_T4_JIT_TEST_MAIN

#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/wait.h>

static uint32_t test_splitmix32(uint32_t *st) {
    *st += 0x9e3779b9u;
    uint32_t z = *st;
    z = (z ^ (z >> 16)) * 0x85ebca6bu;
    z = (z ^ (z >> 13)) * 0xc2b2ae35u;
    return z ^ (z >> 16);
}

static int read_u32_le(FILE *f, uint32_t *out) {
    unsigned char b[4];
    if (fread(b, 1, 4, f) != 4) return 0;
    *out = (uint32_t)b[0] | ((uint32_t)b[1] << 8) | ((uint32_t)b[2] << 16) | ((uint32_t)b[3] << 24);
    return 1;
}

/* Binary stdin screener mode: `--screen`
 * Wire format (LE uint32):
 *   stage_count
 *   for each stage: family, param_count (10), params[10]
 *   vector_count
 *   for each vector: in[8], want[8]
 */
static int run_stdin_screen_mode(void) {
    SsT4Program prog;
    memset(&prog, 0, sizeof(prog));
    if (!read_u32_le(stdin, &prog.stage_count) || prog.stage_count > SS_T4_MAX_STAGES) {
        fprintf(stderr, "t4_screen: invalid stage_count\n");
        return 2;
    }
    for (uint32_t s = 0u; s < prog.stage_count; s++) {
        uint32_t fam = 0u, pcnt = 0u;
        if (!read_u32_le(stdin, &fam) || !read_u32_le(stdin, &pcnt) || pcnt > SS_T4_STAGE_PARAMS) {
            fprintf(stderr, "t4_screen: invalid stage header\n");
            return 2;
        }
        prog.stages[s].family = fam;
        for (uint32_t i = 0u; i < pcnt; i++) {
            uint32_t pv = 0u;
            if (!read_u32_le(stdin, &pv)) return 2;
            prog.stages[s].params[i] = (int32_t)pv;
        }
    }
    uint32_t count = 0u;
    if (!read_u32_le(stdin, &count) || count > 65536u) {
        fprintf(stderr, "t4_screen: invalid vector count\n");
        return 2;
    }
    static uint32_t in_buf[65536u * 8u];
    static uint32_t want_buf[65536u * 8u];
    for (uint32_t v = 0u; v < count; v++) {
        for (uint32_t i = 0u; i < 8u; i++) if (!read_u32_le(stdin, &in_buf[v * 8u + i])) return 2;
        for (uint32_t i = 0u; i < 8u; i++) if (!read_u32_le(stdin, &want_buf[v * 8u + i])) return 2;
    }

    SsT4JitArena arena;
    if (ss_t4_jit_init(&arena) != 0) return 3;
    SsT4ScreenVerdict verdict;
    int rc = ss_t4_jit_screen_batch(&arena, &prog, in_buf, want_buf, count, &verdict);
    ss_t4_jit_destroy(&arena);
    if (rc != 0) {
        fprintf(stderr, "t4_screen: compile failed rc=%d\n", rc);
        return 3;
    }
    printf("vectors %u mismatches %u digest %016llx compile_us %.3f eval_us %.3f backend %s\n",
           (unsigned)verdict.vectors,
           (unsigned)verdict.mismatches,
           (unsigned long long)verdict.digest,
           verdict.compile_us,
           verdict.eval_us,
           ss_t4_backend_name(verdict.backend));
    return verdict.mismatches == 0u ? 0 : 1;
}

static void emit_stage_c_ref(FILE *f, const SsT4Stage *st) {
    const int32_t *p = st->params;
    fprintf(f, "  {\n");
    switch (st->family) {
        case SS_T4_FAM_XOR_CONST:
            for (int i = 0; i < 8; i++) if (p[i]) fprintf(f, "    k[%d] ^= 0x%08xu;\n", i, (unsigned)(uint32_t)p[i]);
            break;
        case SS_T4_FAM_ADD_CONST:
            for (int i = 0; i < 8; i++) if (p[i]) fprintf(f, "    k[%d] += 0x%08xu;\n", i, (unsigned)(uint32_t)p[i]);
            break;
        case SS_T4_FAM_ROTL32:
            for (int i = 0; i < 8; i++) if (p[i] & 31) fprintf(f, "    k[%d] = (k[%d] << %u) | (k[%d] >> %u);\n", i, i, (unsigned)(p[i] & 31), i, (unsigned)(32 - (p[i] & 31)));
            break;
        case SS_T4_FAM_XORSHIFT_RIGHT:
            for (int i = 0; i < 8; i++) if (p[i] & 31) fprintf(f, "    k[%d] ^= k[%d] >> %u;\n", i, i, (unsigned)(p[i] & 31));
            break;
        case SS_T4_FAM_XORSHIFT_LEFT:
            for (int i = 0; i < 8; i++) if (p[i] & 31) fprintf(f, "    k[%d] ^= k[%d] << %u;\n", i, i, (unsigned)(p[i] & 31));
            break;
        case SS_T4_FAM_MUL_ODD:
            for (int i = 0; i < 8; i++) if ((uint32_t)p[i] != 1u) fprintf(f, "    k[%d] *= 0x%08xu;\n", i, (unsigned)(uint32_t)p[i]);
            break;
        case SS_T4_FAM_PERMUTE:
            fprintf(f, "    const uint32_t t[8] = {k[0],k[1],k[2],k[3],k[4],k[5],k[6],k[7]};\n");
            for (int i = 0; i < 8; i++) fprintf(f, "    k[%d] = t[%d];\n", i, (int)((uint32_t)p[i] & 7u));
            break;
        case SS_T4_FAM_XOR_WORD:
            fprintf(f, "    const uint32_t t[8] = {k[0],k[1],k[2],k[3],k[4],k[5],k[6],k[7]};\n");
            for (int i = 0; i < 8; i++) if (p[i] >= 0) fprintf(f, "    k[%d] = t[%d] ^ t[%d];\n", i, i, p[i]);
            break;
        case SS_T4_FAM_ADD_WORD:
            fprintf(f, "    const uint32_t t[8] = {k[0],k[1],k[2],k[3],k[4],k[5],k[6],k[7]};\n");
            for (int i = 0; i < 8; i++) if (p[i] >= 0) fprintf(f, "    k[%d] = t[%d] + t[%d];\n", i, i, p[i]);
            break;
        case SS_T4_FAM_ADD64_PAIRS:
            fprintf(f, "    const uint32_t t[8] = {k[0],k[1],k[2],k[3],k[4],k[5],k[6],k[7]};\n");
            for (int j = 0; j < 4; j++) if (p[j] >= 0) {
                fprintf(f, "    k[%d] = t[%d] + t[%d];\n", 2*j, 2*j, 2*p[j]);
                fprintf(f, "    k[%d] = t[%d] + t[%d] + (uint32_t)(k[%d] < t[%d]);\n", 2*j+1, 2*j+1, 2*p[j]+1, 2*j, 2*j);
            }
            break;
        case SS_T4_FAM_ROTL64_PAIRS:
            fprintf(f, "    const uint32_t t[8] = {k[0],k[1],k[2],k[3],k[4],k[5],k[6],k[7]};\n");
            for (int j = 0; j < 4; j++) {
                uint32_t r = (uint32_t)p[j] & 63u;
                if (r == 0u) continue;
                int lo = r >= 32u ? 2*j+1 : 2*j;
                int hi = r >= 32u ? 2*j : 2*j+1;
                uint32_t s = r & 31u;
                if (s == 0u) {
                    fprintf(f, "    k[%d] = t[%d]; k[%d] = t[%d];\n", 2*j, lo, 2*j+1, hi);
                } else {
                    fprintf(f, "    k[%d] = (t[%d] << %u) | (t[%d] >> %u);\n", 2*j, lo, s, hi, 32u - s);
                    fprintf(f, "    k[%d] = (t[%d] << %u) | (t[%d] >> %u);\n", 2*j+1, hi, s, lo, 32u - s);
                }
            }
            break;
        case SS_T4_FAM_SHL1_REDUCE:
            fprintf(f, "    const uint32_t mask = 0u - (k[7] >> 31);\n");
            for (int i = 7; i > 0; i--) fprintf(f, "    k[%d] = (k[%d] << 1) | (k[%d] >> 31);\n", i, i, i - 1);
            fprintf(f, "    k[0] <<= 1;\n");
            for (int i = 0; i < 8; i++) if (p[i]) fprintf(f, "    k[%d] ^= 0x%08xu & mask;\n", i, (unsigned)(uint32_t)p[i]);
            break;
        case SS_T4_FAM_GF32_CLMUL_REDUCE:
            fprintf(f, "    static const uint32_t M[8] = {0x%08xu,0x%08xu,0x%08xu,0x%08xu,0x%08xu,0x%08xu,0x%08xu,0x%08xu};\n",
                    (unsigned)(uint32_t)p[1], (unsigned)(uint32_t)p[2], (unsigned)(uint32_t)p[3], (unsigned)(uint32_t)p[4],
                    (unsigned)(uint32_t)p[5], (unsigned)(uint32_t)p[6], (unsigned)(uint32_t)p[7], (unsigned)(uint32_t)p[8]);
            fprintf(f, "    for (uint32_t i = 0u; i < 8u; i++) {\n");
            fprintf(f, "      uint32_t a = k[i], b = M[i], acc = 0u;\n");
            fprintf(f, "      for (uint32_t bit = 0u; bit < 32u; bit++) {\n");
            fprintf(f, "        acc ^= a & (0u - (b & 1u));\n");
            fprintf(f, "        a = (a << 1) ^ (0x%08xu & (0u - (a >> 31)));\n", (unsigned)(uint32_t)p[0]);
            fprintf(f, "        b >>= 1;\n");
            fprintf(f, "      }\n");
            fprintf(f, "      k[i] = acc;\n");
            fprintf(f, "    }\n");
            break;
        case SS_T4_FAM_ARX64_SPECK_MIX:
            for (int b = 0; b < 2; b++) {
                uint32_t a = (uint32_t)p[4*b] & 63u;
                uint32_t bt = (uint32_t)p[4*b+1] & 63u;
                uint32_t klo = (uint32_t)p[4*b+2], khi = (uint32_t)p[4*b+3];
                fprintf(f, "    {\n");
                fprintf(f, "      uint32_t xlo = k[%d], xhi = k[%d], ylo = k[%d], yhi = k[%d];\n", 4*b, 4*b+1, 4*b+2, 4*b+3);
                if (a >= 32u) { fprintf(f, "      { uint32_t s = xlo; xlo = xhi; xhi = s; }\n"); a -= 32u; }
                if (a > 0u) fprintf(f, "      { uint32_t nl = (xlo >> %u) | (xhi << %u); xhi = (xhi >> %u) | (xlo << %u); xlo = nl; }\n", a, 32u-a, a, 32u-a);
                fprintf(f, "      uint32_t slo = xlo + ylo; uint32_t shi = xhi + yhi + (uint32_t)(slo < xlo);\n");
                fprintf(f, "      xlo = slo ^ 0x%08xu; xhi = shi ^ 0x%08xu;\n", klo, khi);
                if (bt >= 32u) { fprintf(f, "      { uint32_t s = ylo; ylo = yhi; yhi = s; }\n"); bt -= 32u; }
                if (bt > 0u) fprintf(f, "      { uint32_t nl = (ylo << %u) | (yhi >> %u); yhi = (yhi << %u) | (ylo >> %u); ylo = nl; }\n", bt, 32u-bt, bt, 32u-bt);
                fprintf(f, "      k[%d] = xlo; k[%d] = xhi; k[%d] = ylo ^ xlo; k[%d] = yhi ^ xhi;\n", 4*b, 4*b+1, 4*b+2, 4*b+3);
                fprintf(f, "    }\n");
            }
            break;
        case SS_T4_FAM_HILBERT3D_MORTON:
            fprintf(f, "    static const uint32_t MD[8] = {%u,%u,%u,%u,%u,%u,%u,%u};\n",
                    (unsigned)p[0], (unsigned)p[1], (unsigned)p[2], (unsigned)p[3],
                    (unsigned)p[4], (unsigned)p[5], (unsigned)p[6], (unsigned)p[7]);
            fprintf(f, "    for (uint32_t i = 0u; i < 8u; i++) k[i] = ref_hilbert3d(k[i], MD[i]);\n");
            break;
        case SS_T4_FAM_NTT_BUTTERFLY_MOD:
            fprintf(f, "    ref_ntt_butterfly(k, %u, %u, 0x%08xu, 0x%08xu, 0x%08xu, 0x%08xu);\n",
                    (unsigned)(p[0] & 1), (unsigned)p[1],
                    (unsigned)(uint32_t)p[2], (unsigned)(uint32_t)p[3],
                    (unsigned)(uint32_t)p[4], (unsigned)(uint32_t)p[5]);
            break;
        default: break;
    }
    fprintf(f, "  }\n");
}

static int compile_and_eval_cc_ref(const char *tmp_dir, const char *name,
                                   const SsT4Program *prog,
                                   const uint32_t *inputs, uint32_t count,
                                   uint32_t *outputs, double *elapsed_ms) {
    char src_path[512], dso_path[512];
    snprintf(src_path, sizeof(src_path), "%s/%s.c", tmp_dir, name);
    snprintf(dso_path, sizeof(dso_path), "%s/%s.so", tmp_dir, name);

    FILE *f = fopen(src_path, "wb");
    if (!f) return -1;
    fprintf(f,
        "#include <stdint.h>\n"
        "static uint32_t p1b2(uint32_t x){x&=0x3ffu;x=(x|(x<<16))&0x030000ffu;x=(x|(x<<8))&0x0300f00fu;x=(x|(x<<4))&0x030c30c3u;return (x|(x<<2))&0x09249249u;}\n"
        "static uint32_t c1b2(uint32_t x){x&=0x09249249u;x=(x^(x>>2))&0x030c30c3u;x=(x^(x>>4))&0x0300f00fu;x=(x^(x>>8))&0x030000ffu;return (x^(x>>16))&0x3ffu;}\n"
        "static uint32_t ref_hilbert3d(uint32_t w, uint32_t m){\n"
        "  uint32_t tag=w&0xc0000000u, b=w&0x3fffffffu;\n"
        "  if(m==0u) return w;\n"
        "  if(m==1u) return tag|p1b2(b&0x3ffu)|(p1b2((b>>10)&0x3ffu)<<1)|(p1b2((b>>20)&0x3ffu)<<2);\n"
        "  if(m==2u) return tag|c1b2(b)|(c1b2(b>>1)<<10)|(c1b2(b>>2)<<20);\n"
        "  if(m==3u){uint32_t X[3]={b&0x3ffu,(b>>10)&0x3ffu,(b>>20)&0x3ffu};\n"
        "    for(uint32_t Q=512u;Q>1u;Q>>=1){uint32_t P=Q-1u;for(int d=0;d<3;d++){if(X[d]&Q)X[0]^=P;else{uint32_t t=(X[0]^X[d])&P;X[0]^=t;X[d]^=t;}}}\n"
        "    X[1]^=X[0];X[2]^=X[1];uint32_t t=0u;for(uint32_t Q=512u;Q>1u;Q>>=1)if(X[2]&Q)t^=(Q-1u);\n"
        "    X[0]^=t;X[1]^=t;X[2]^=t;return tag|(p1b2(X[0])<<2)|(p1b2(X[1])<<1)|p1b2(X[2]);}\n"
        "  if(m==4u){uint32_t X[3]={c1b2(b>>2),c1b2(b>>1),c1b2(b)};uint32_t t=X[2]>>1;X[2]^=X[1];X[1]^=X[0];X[0]^=t;\n"
        "    for(uint32_t Q=2u;Q!=1024u;Q<<=1){uint32_t P=Q-1u;for(int d=2;d>=0;d--){if(X[d]&Q)X[0]^=P;else{uint32_t s=(X[0]^X[d])&P;X[0]^=s;X[d]^=s;}}}\n"
        "    return tag|(X[0]&0x3ffu)|((X[1]&0x3ffu)<<10)|((X[2]&0x3ffu)<<20);}\n"
        "  return w;\n}\n"
        "static uint32_t m31_add(uint32_t a,uint32_t b){uint32_t s=a+b;s=(s&0x7fffffffu)+(s>>31);if(s>=0x7fffffffu)s-=0x7fffffffu;return s;}\n"
        "static uint32_t m31_sub(uint32_t a,uint32_t b){return a>=b?(a-b):(0x7fffffffu-(b-a));}\n"
        "static uint32_t m31_mul(uint32_t a,uint32_t b){uint32_t a0=a&0x7fffu,a1=a>>15,b0=b&0x7fffu,b1=b>>15;uint32_t p0=a0*b0,p1=a1*b0,p2=a0*b1,p3=a1*b1;\n"
        "  uint32_t r=m31_add(p0,m31_add((p1&0xffffu)<<15,p1>>16));r=m31_add(r,m31_add((p2&0xffffu)<<15,p2>>16));return m31_add(r,m31_add((p3&1u)<<30,p3>>1));}\n"
        "static void ref_ntt_butterfly(uint32_t k[8],uint32_t mode,uint32_t stride,uint32_t w0,uint32_t w1,uint32_t w2,uint32_t w3){\n"
        "  static const uint8_t PR[3][4][2]={{{0,1},{2,3},{4,5},{6,7}},{{0,2},{1,3},{4,6},{5,7}},{{0,4},{1,5},{2,6},{3,7}}};\n"
        "  uint32_t si=stride==1u?0u:(stride==2u?1u:2u); uint32_t tw[4]={w0,w1,w2,w3};\n"
        "  for(uint32_t j=0u;j<4u;j++){uint32_t ia=PR[si][j][0],ib=PR[si][j][1],wa=k[ia],wb=k[ib];\n"
        "    if(mode==0u){uint32_t a=wa&0xffffu,b=wb&0xffffu,w=tw[j]%%65521u;if(w&&a<65521u&&b<65521u){uint32_t t=(b*w)%%65521u;uint32_t u=a+t;if(u>=65521u)u-=65521u;uint32_t v=a>=t?(a-t):(a+65521u-t);k[ia]=(wa&0xffff0000u)|u;k[ib]=(wb&0xffff0000u)|v;}}\n"
        "    else{uint32_t a=wa&0x7fffffffu,b=wb&0x7fffffffu,w=tw[j]%%0x7fffffffu;if(w&&a<0x7fffffffu&&b<0x7fffffffu){uint32_t t=m31_mul(b,w);k[ia]=(wa&0x80000000u)|m31_add(a,t);k[ib]=(wb&0x80000000u)|m31_sub(a,t);}}}\n"
        "}\n"
        "void ref_op(uint32_t k[8]);\n"
        "void ref_op(uint32_t k[8]) {\n"
        "  (void)ref_hilbert3d; (void)ref_ntt_butterfly;\n"
    );
    for (uint32_t s = 0u; s < prog->stage_count; s++) emit_stage_c_ref(f, &prog->stages[s]);
    fprintf(f, "}\n");
    fclose(f);

    uint64_t t0 = ss_t4_now_ns();
    pid_t pid = fork();
    if (pid == 0) {
        const char *cc = getenv("CC");
        if (!cc || !cc[0]) cc = "cc";
        execlp(cc, cc, "-O3", "-std=c11", "-Wall", "-Wextra", "-Werror",
               "-fPIC", "-shared", src_path, "-o", dso_path, (char *)NULL);
        _exit(127);
    }
    int status = 0;
    if (pid < 0 || waitpid(pid, &status, 0) < 0 || !WIFEXITED(status) || WEXITSTATUS(status) != 0) {
        unlink(src_path);
        return -2;
    }

    void *handle = dlopen(dso_path, RTLD_NOW | RTLD_LOCAL);
    if (!handle) { unlink(src_path); unlink(dso_path); return -3; }
    void *sym = dlsym(handle, "ref_op");
    if (!sym) { dlclose(handle); unlink(src_path); unlink(dso_path); return -4; }
    ss_t4_slab_fn fn = NULL;
    memcpy(&fn, &sym, sizeof(fn));

    for (uint32_t v = 0u; v < count; v++) {
        memcpy(outputs + (size_t)v * 8u, inputs + (size_t)v * 8u, 32u);
        fn(outputs + (size_t)v * 8u);
    }
    uint64_t t1 = ss_t4_now_ns();
    dlclose(handle);
    unlink(src_path);
    unlink(dso_path);
    if (elapsed_ms) *elapsed_ms = (double)(t1 - t0) / 1e6;
    return 0;
}

int main(int argc, char **argv) {
    if (argc >= 2 && strcmp(argv[1], "--screen") == 0) {
        return run_stdin_screen_mode();
    }

    SsT4JitArena arena;
    if (ss_t4_jit_init(&arena) != 0) {
        fprintf(stderr, "FAIL: ss_t4_jit_init failed\n");
        return 1;
    }

    const uint32_t N_VEC = 256u;
    static uint32_t inputs[256u * 8u];
    static uint32_t interp_out[256u * 8u];
    static uint32_t cc_out[256u * 8u];

    uint32_t rng = 0x54344a49u;
    memset(inputs, 0, 32u);
    memset(inputs + 8u, 0xff, 32u);
    inputs[16] = 1u;
    inputs[31] = 0x80000000u;
    for (uint32_t v = 4u; v < N_VEC; v++) {
        for (uint32_t i = 0u; i < 8u; i++) inputs[v * 8u + i] = test_splitmix32(&rng);
    }

    /* Build test suite covering all 16 stage families + multi-stage compound programs */
    SsT4Program cases[18];
    const char *names[18] = {
        "xor_const", "add_const", "rotl32", "xorshift_right",
        "xorshift_left", "mul_odd", "permute", "xor_word",
        "add_word", "add64_pairs", "rotl64_pairs", "shl1_reduce",
        "gf32_clmul_reduce", "arx64_speck_mix", "hilbert3d_morton", "ntt_butterfly_mod_65521",
        "ntt_butterfly_mod_m31", "compound_16fam_pipeline"
    };
    memset(cases, 0, sizeof(cases));

    /* 0: xor_const */
    cases[0].stage_count = 1u; cases[0].stages[0].family = SS_T4_FAM_XOR_CONST;
    for (int i = 0; i < 8; i++) cases[0].stages[0].params[i] = (int32_t)(0x9e3779b9u ^ (uint32_t)(i * 0x11111111u));
    /* 1: add_const */
    cases[1].stage_count = 1u; cases[1].stages[0].family = SS_T4_FAM_ADD_CONST;
    for (int i = 0; i < 8; i++) cases[1].stages[0].params[i] = (int32_t)(0x6a09e667u + (uint32_t)i * 0x12345u);
    /* 2: rotl32 */
    cases[2].stage_count = 1u; cases[2].stages[0].family = SS_T4_FAM_ROTL32;
    for (int i = 0; i < 8; i++) cases[2].stages[0].params[i] = (i * 3 + 5) & 31;
    /* 3: xorshift_right */
    cases[3].stage_count = 1u; cases[3].stages[0].family = SS_T4_FAM_XORSHIFT_RIGHT;
    for (int i = 0; i < 8; i++) cases[3].stages[0].params[i] = 13 + (i & 3);
    /* 4: xorshift_left */
    cases[4].stage_count = 1u; cases[4].stages[0].family = SS_T4_FAM_XORSHIFT_LEFT;
    for (int i = 0; i < 8; i++) cases[4].stages[0].params[i] = 7 + (i & 3);
    /* 5: mul_odd */
    cases[5].stage_count = 1u; cases[5].stages[0].family = SS_T4_FAM_MUL_ODD;
    for (int i = 0; i < 8; i++) cases[5].stages[0].params[i] = (int32_t)((0x85ebca6bu + (uint32_t)i * 2u) | 1u);
    /* 6: permute */
    cases[6].stage_count = 1u; cases[6].stages[0].family = SS_T4_FAM_PERMUTE;
    { const int32_t pm[8] = {3, 6, 1, 4, 7, 2, 5, 0}; memcpy(cases[6].stages[0].params, pm, sizeof(pm)); }
    /* 7: xor_word */
    cases[7].stage_count = 1u; cases[7].stages[0].family = SS_T4_FAM_XOR_WORD;
    { const int32_t xw[8] = {1, -1, 3, -1, 5, -1, 7, -1}; memcpy(cases[7].stages[0].params, xw, sizeof(xw)); }
    /* 8: add_word */
    cases[8].stage_count = 1u; cases[8].stages[0].family = SS_T4_FAM_ADD_WORD;
    { const int32_t aw[8] = {-1, 0, -1, 2, -1, 4, -1, 6}; memcpy(cases[8].stages[0].params, aw, sizeof(aw)); }
    /* 9: add64_pairs */
    cases[9].stage_count = 1u; cases[9].stages[0].family = SS_T4_FAM_ADD64_PAIRS;
    { const int32_t ap[4] = {1, -1, 3, -1}; memcpy(cases[9].stages[0].params, ap, sizeof(ap)); }
    /* 10: rotl64_pairs */
    cases[10].stage_count = 1u; cases[10].stages[0].family = SS_T4_FAM_ROTL64_PAIRS;
    { const int32_t rp[4] = {14, 37, 0, 51}; memcpy(cases[10].stages[0].params, rp, sizeof(rp)); }
    /* 11: shl1_reduce */
    cases[11].stage_count = 1u; cases[11].stages[0].family = SS_T4_FAM_SHL1_REDUCE;
    cases[11].stages[0].params[0] = 0x425;
    /* 12: gf32_clmul_reduce (poly x^32 + x^7 + x^3 + x^2 + 1 = 0x8d) */
    cases[12].stage_count = 1u; cases[12].stages[0].family = SS_T4_FAM_GF32_CLMUL_REDUCE;
    cases[12].stages[0].params[0] = 0x0000008d;
    for (int i = 0; i < 8; i++) cases[12].stages[0].params[1 + i] = (int32_t)(0x00000003u + (uint32_t)i * 0x01010101u);
    /* 13: arx64_speck_mix (Speck128/128 alpha=8, beta=3 + round keys) */
    cases[13].stage_count = 1u; cases[13].stages[0].family = SS_T4_FAM_ARX64_SPECK_MIX;
    { const int32_t sp[8] = {8, 3, 0x07060504, 0x0f0e0d0c, 8, 3, 0x17161514, 0x1f1e1d1c}; memcpy(cases[13].stages[0].params, sp, sizeof(sp)); }
    /* 14: hilbert3d_morton (mixed morton enc/dec + skilling hilbert enc/dec) */
    cases[14].stage_count = 1u; cases[14].stages[0].family = SS_T4_FAM_HILBERT3D_MORTON;
    { const int32_t hm[8] = {1, 2, 3, 4, 3, 3, 1, 4}; memcpy(cases[14].stages[0].params, hm, sizeof(hm)); }
    /* 15: ntt_butterfly_mod (P = 65521, stride = 1) */
    cases[15].stage_count = 1u; cases[15].stages[0].family = SS_T4_FAM_NTT_BUTTERFLY_MOD;
    { const int32_t nt[6] = {0, 1, 17, 257, 4099, 32749}; memcpy(cases[15].stages[0].params, nt, sizeof(nt)); }
    /* 16: ntt_butterfly_mod (P = 2^31 - 1, stride = 2) */
    cases[16].stage_count = 1u; cases[16].stages[0].family = SS_T4_FAM_NTT_BUTTERFLY_MOD;
    { const int32_t nt[6] = {1, 2, 1234567, 7654321, 9999991, 314159265}; memcpy(cases[16].stages[0].params, nt, sizeof(nt)); }
    /* 17: compound multi-stage pipeline mixing basal + all 4 new families */
    cases[17].stage_count = 6u;
    cases[17].stages[0] = cases[12].stages[0];
    cases[17].stages[1] = cases[13].stages[0];
    cases[17].stages[2] = cases[14].stages[0];
    cases[17].stages[3] = cases[15].stages[0];
    cases[17].stages[4] = cases[5].stages[0];
    cases[17].stages[5] = cases[11].stages[0];

    const char *env_tmp = getenv("TMPDIR");
    if (!env_tmp || !env_tmp[0]) env_tmp = "/tmp";
    char tmp_dir[256];
    snprintf(tmp_dir, sizeof(tmp_dir), "%s/softspace-t4-test-XXXXXX", env_tmp);
    if (!mkdtemp(tmp_dir)) {
        fprintf(stderr, "FAIL: mkdtemp failed\n");
        ss_t4_jit_destroy(&arena);
        return 1;
    }

    uint32_t total_mismatches = 0u;
    double sum_cc_ms = 0.0;
    double sum_jit_ms = 0.0;

    for (int c = 0; c < 18; c++) {
        /* 1. Interpreter reference */
        for (uint32_t v = 0u; v < N_VEC; v++) {
            memcpy(interp_out + v * 8u, inputs + v * 8u, 32u);
            ss_t4_eval_interp(&cases[c], interp_out + v * 8u);
        }
        uint64_t interp_digest = ss_t4_vector_digest(interp_out, N_VEC);

        /* 2. Native T4 W^X JIT vs interpreter */
        SsT4ScreenVerdict sv;
        if (ss_t4_jit_screen_batch(&arena, &cases[c], inputs, interp_out, N_VEC, &sv) != 0) {
            fprintf(stderr, "FAIL: JIT screen failed on %s\n", names[c]);
            total_mismatches++;
            continue;
        }

        /* 3. Independent strict cc -O3 -std=c11 -Wall -Wextra -Werror DSO oracle */
        double cc_ms = 0.0;
        if (compile_and_eval_cc_ref(tmp_dir, names[c], &cases[c], inputs, N_VEC, cc_out, &cc_ms) != 0) {
            fprintf(stderr, "FAIL: cc -O3 reference failed on %s\n", names[c]);
            total_mismatches++;
            continue;
        }
        uint64_t cc_digest = ss_t4_vector_digest(cc_out, N_VEC);
        uint32_t cc_diff = 0u;
        for (uint32_t i = 0u; i < N_VEC * 8u; i++) {
            if (interp_out[i] != cc_out[i]) cc_diff++;
        }

        if (sv.mismatches != 0u || sv.digest != interp_digest || cc_diff != 0u || cc_digest != sv.digest) {
            fprintf(stderr, "FAIL: %s jit_mm=%u cc_diff=%u jit_dig=%016llx interp_dig=%016llx cc_dig=%016llx\n",
                    names[c], (unsigned)sv.mismatches, (unsigned)cc_diff,
                    (unsigned long long)sv.digest, (unsigned long long)interp_digest, (unsigned long long)cc_digest);
            total_mismatches++;
        }
        sum_cc_ms += cc_ms;
        sum_jit_ms += (sv.compile_us + sv.eval_us) / 1000.0;
    }

    /* 4. Exact Skilling 3D Hilbert bijection + L1 Manhattan distance == 1 check over 4096 indices */
    uint32_t hilbert_errs = 0u;
    for (uint32_t h = 0u; h < 4096u; h++) {
        uint32_t p0 = ss_t4_hilbert3d_word(h | 0xc0000000u, 4u);
        uint32_t rt = ss_t4_hilbert3d_word(p0, 3u);
        if (rt != (h | 0xc0000000u)) hilbert_errs++;
        uint32_t p1 = ss_t4_hilbert3d_word((h + 1u) | 0xc0000000u, 4u);
        int32_t dx = (int32_t)(p0 & 0x3ffu) - (int32_t)(p1 & 0x3ffu);
        int32_t dy = (int32_t)((p0 >> 10) & 0x3ffu) - (int32_t)((p1 >> 10) & 0x3ffu);
        int32_t dz = (int32_t)((p0 >> 20) & 0x3ffu) - (int32_t)((p1 >> 20) & 0x3ffu);
        uint32_t l1 = (uint32_t)(dx < 0 ? -dx : dx) + (uint32_t)(dy < 0 ? -dy : dy) + (uint32_t)(dz < 0 ? -dz : dz);
        if (l1 != 1u) hilbert_errs++;
    }

    /* 5. Strict W^X V_BAD negative_control + involutory XOR unfold memcmp == 0 */
    SsT4VbadResult vbad;
    if (ss_t4_jit_vbad_unfold_test(&arena, &cases[0], inputs + 32u, &vbad) != 0) {
        fprintf(stderr, "FAIL: vbad unfold test errored\n");
        total_mismatches++;
    }

    /* 6. Paired compile+eval benchmark (200 JIT cycles vs 5 cc -O3 spawns on compound pipeline) */
    const uint32_t JIT_REPS = 200u;
    uint64_t jt0 = ss_t4_now_ns();
    for (uint32_t r = 0u; r < JIT_REPS; r++) {
        SsT4ScreenVerdict sv;
        (void)ss_t4_jit_screen_batch(&arena, &cases[17], inputs, interp_out, N_VEC, &sv);
    }
    uint64_t jt1 = ss_t4_now_ns();
    double jit_cycle_us = (double)(jt1 - jt0) / ((double)JIT_REPS * 1000.0);

    const uint32_t CC_REPS = 5u;
    double cc_total_ms = 0.0;
    for (uint32_t r = 0u; r < CC_REPS; r++) {
        double ms = 0.0;
        (void)compile_and_eval_cc_ref(tmp_dir, "bench_compound", &cases[17], inputs, N_VEC, cc_out, &ms);
        cc_total_ms += ms;
    }
    double cc_cycle_us = (cc_total_ms / (double)CC_REPS) * 1000.0;
    double speedup_x = cc_cycle_us / (jit_cycle_us + 1e-9);

    rmdir(tmp_dir);
    SsT4BackendKind backend = arena.backend;
    ss_t4_jit_destroy(&arena);

    int ok = (total_mismatches == 0u &&
              hilbert_errs == 0u &&
              vbad.vbad_caught == 1 &&
              vbad.unfold_memcmp == 0 &&
              vbad.restored_exact == 1 &&
              speedup_x > 100.0);

    printf("softspace_t4_jit_test: backend=%s cases=18 vectors_each=%u mismatches=%u "
           "hilbert3d_l1_errs=%u vbad_caught=%d unfold_memcmp=%d restored_exact=%d "
           "jit_cycle_us=%.2f cc_cycle_us=%.1f speedup_vs_cc=%.1fx total_suite_jit_ms=%.3f total_suite_cc_ms=%.1f status=%s\n",
           ss_t4_backend_name(backend),
           (unsigned)N_VEC,
           (unsigned)total_mismatches,
           (unsigned)hilbert_errs,
           vbad.vbad_caught,
           vbad.unfold_memcmp,
           vbad.restored_exact,
           jit_cycle_us,
           cc_cycle_us,
           speedup_x,
           sum_jit_ms,
           sum_cc_ms,
           ok ? "PASS" : "FAIL");

    return ok ? 0 : 1;
}

#endif /* SS_T4_JIT_TEST_MAIN */
