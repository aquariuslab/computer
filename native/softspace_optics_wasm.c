/* softspace_optics_wasm.c — pure native softspace C11 / WASM-SIMD128 photographic raytracer
 *
 * Compiles both freestanding (-nostdlib --target=wasm32 -msimd128) and natively into
 * libaquarius.dylib / libaquarius.so. Zero GPU offload, zero external textures, zero libm calls.
 *
 * Frame = prepare (camera, studio, analytic 5-piece glass vessel, contained-liquid free surface,
 * free-matter density volume, equal-flux chromatic photon map, plinth table, activity bounds)
 * followed by any number of scanline bands. A pixel is a pure function of the prepared frame
 * and its (x, y), so every band partition and lane count assembles to identical bytes.
 */

#include "../include/softspace_optics_wasm.h"

/* One rounding per operation on every target: the native library and the wasm32 lanes then
 * produce identical bytes (AArch64 would otherwise fuse a * b + c into a single-rounding fma).
 * Clang implements the ISO pragma. GCC does not (it reports the pragma under -Wunknown-pragmas):
 * its ISO modes, -std=c11 here, already default to -ffp-contract=off, and native/Makefile passes
 * that flag explicitly when it builds this file. */
#if defined(__clang__) || !defined(__GNUC__)
#pragma STDC FP_CONTRACT OFF
#endif

#ifndef __wasm__
#include <stdlib.h>
#include <string.h>
#endif

#define SS_PI     3.14159265358979323846f
#define SS_TWO_PI 6.28318530717958647692f
#define SS_INV_2PI 0.15915494309189533577f

typedef struct { float x, y, z; } V3;

/* ── Freestanding Exact Branch-Free Math Primitives ─────────────────────── */

static inline float ss_fmin(float a, float b) { return a < b ? a : b; }
static inline float ss_fmax(float a, float b) { return a > b ? a : b; }
static inline float ss_sat(float x) { return x <= 0.0f ? 0.0f : (x >= 1.0f ? 1.0f : x); }
static inline float ss_mix(float a, float b, float t) { return a + (b - a) * t; }
static inline float ss_abs(float x) { return __builtin_fabsf(x); }
static inline float ss_sqrt(float x) { return __builtin_sqrtf(x > 0.0f ? x : 0.0f); }
static inline float ss_floor(float x) {
#ifdef __wasm__
    return __builtin_floorf(x);
#else
    if (!(x > -2.0e9f && x < 2.0e9f)) return x;    /* already integral (or non-finite) at this magnitude */
    int xi = (int)x;
    return (float)(x < (float)xi ? xi - 1 : xi);
#endif
}
/* floor to int with the argument held inside the int range */
static inline int ss_ifloor(float x) {
    if (!(x > -1.0e9f)) return -1000000000;
    if (!(x < 1.0e9f)) return 1000000000;
    return (int)ss_floor(x);
}
static inline float ss_frac(float x) { return x - ss_floor(x); }
static inline float ss_ramp(float a, float b, float x) {
    float v = ss_sat((x - a) / (b - a));
    return v * v * (3.0f - 2.0f * v);
}
static inline float ss_peak(float x, float w) {
    float d = x / w;
    return 1.0f / (1.0f + d * d);
}

/* High-accuracy C^1 minimax sine over turns (1 turn = 2*pi radians), < 2e-4 max error */
static inline float ss_sin_turns(float turns) {
    float x = turns - ss_floor(turns + 0.5f);
    float y = 16.0f * x * (0.5f - ss_abs(x));
    return y * (0.775f + 0.225f * ss_abs(y));
}
static inline float ss_sin(float rad) { return ss_sin_turns(rad * SS_INV_2PI); }
static inline float ss_cos(float rad) { return ss_sin_turns(rad * SS_INV_2PI + 0.25f); }

/* 4th-order Padé / Taylor reciprocal exponential exp(-x) for x >= 0 */
static inline float ss_exp_minus(float x) {
    float u = x > 0.0f ? x : 0.0f;
    float d = 1.0f + u * (1.0f + u * (0.5f + u * (0.16666667f + u * 0.04166667f)));
    return 1.0f / d;
}

static inline V3 v3(float x, float y, float z) { V3 r = {x, y, z}; return r; }
static inline V3 v3_add(V3 a, V3 b) { return v3(a.x + b.x, a.y + b.y, a.z + b.z); }
static inline V3 v3_sub(V3 a, V3 b) { return v3(a.x - b.x, a.y - b.y, a.z - b.z); }
static inline V3 v3_mul(V3 a, float s) { return v3(a.x * s, a.y * s, a.z * s); }
static inline V3 v3_mix(V3 a, V3 b, float t) {
    return v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
}
static inline float v3_dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V3 v3_cross(V3 a, V3 b) {
    return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}
static inline V3 v3_norm(V3 v) {
    float l2 = v3_dot(v, v);
    return v3_mul(v, 1.0f / ss_sqrt(l2 > 1e-12f ? l2 : 1e-12f));
}
static inline V3 v3_mirror(V3 ray, V3 n) {
    return v3_sub(ray, v3_mul(n, 2.0f * v3_dot(n, ray)));
}

/* Exact 3D Snell refraction (eta = n_incident / n_transmitted). Total internal reflection -> mirror. */
static inline V3 v3_refract(V3 ray, V3 n, float eta) {
    float c = ss_fmax(0.0f, -v3_dot(n, ray));
    float k = 1.0f - eta * eta * (1.0f - c * c);
    if (k <= 1e-6f) return v3_mirror(ray, n);
    return v3_add(v3_mul(ray, eta), v3_mul(n, eta * c - ss_sqrt(k)));
}

/* Exact unpolarized dielectric Fresnel reflectance F = 0.5 * (R_s + R_p) */
static inline float ss_fresnel_dielectric(float cos_i, float eta_rel) {
    float c = ss_sat(cos_i);
    float sin_t2 = (1.0f - c * c) / (eta_rel * eta_rel);
    if (sin_t2 >= 1.0f) return 1.0f;
    float t = ss_sqrt(1.0f - sin_t2);
    float rs = (c - eta_rel * t) / (c + eta_rel * t);
    float rp = (eta_rel * c - t) / (eta_rel * c + t);
    return 0.5f * (rs * rs + rp * rp);
}

/* ── Static softspace resident slab memory (< 2 MiB fixed footprint) ─────── */

static float    g_uniforms[SS_U_UNIFORM_COUNT];
static float    g_entities[SS_OPT_MAX_ENTITIES * 6];
static int32_t  g_lattice[SS_OPT_LAT_CELLS * 2];
static float    g_harmonics[96];

static float    g_vol_rho[SS_OPT_VOL_CELLS];
static float    g_vol_spd[SS_OPT_VOL_CELLS];
static uint8_t  g_bricks[SS_OPT_BRICK_CELLS];

/* 128^2 photon map, four interleaved channels per cell: transmitted key light R, G, B in units
 * of the unobstructed key irradiance, and the key-light shadow (share of direct light removed). */
static float    g_caustic[SS_OPT_CAUSTIC_CELLS * 4];
static int      g_caus_ix0, g_caus_ix1, g_caus_iz0, g_caus_iz1;
#define SS_OCC_N (SS_OPT_CAUSTIC_N / 4)
static uint8_t  g_caus_occ[SS_OCC_N * SS_OCC_N];   /* 4x4-cell blocks holding light or shadow (one-cell halo) */

/* Equal-flux key-light photon grid dimensions */
#define SS_PHOTON_N 40
#define SS_PHOTON_CELLS (SS_PHOTON_N * SS_PHOTON_N)

/* Contained-liquid free surface over a world (x, z) lattice */
#define SS_SURF_N SS_OPT_SURFACE_N
#define SS_SURF_CELLS (SS_SURF_N * SS_SURF_N)
static float    g_surf_h[SS_SURF_CELLS];
static float    g_surf_agit[SS_SURF_CELLS];
static uint8_t  g_surf_ok[SS_SURF_CELLS];
static uint8_t  g_contained[SS_OPT_MAX_ENTITIES];

/* Plinth luminance table over r^2 (vignette x pool x contact occlusion) */
#define SS_LUT_N 1024
static float    g_lut[SS_LUT_N + 2];
static float    g_lut_e[SS_LUT_N + 2];             /* vignette x key pool x caustic exposure */

/* L1d-resident tiled scanline scratch (520 px * 17 B = 8,840 B <= 16 KiB L1d). */
typedef struct {
    float   r[SS_OPT_TILE_CAP];
    float   g[SS_OPT_TILE_CAP];
    float   b[SS_OPT_TILE_CAP];
    float   cf_t[SS_OPT_TILE_CAP];
    uint8_t edge[SS_OPT_TILE_CAP];
} SsOpticsRowTile;

/* Mutually exclusive stage slabs overlaid inside one static union:
 *   1. surf   (ss_build_liquid, prepare-only:        25,600 B)
 *   2. vol    (volume smoothing, prepare-only:      186,624 B)
 *   3. photon (ss_trace_photons, prepare-only:       57,600 B)
 *   4. row    (ss_opt_render_rows, render-only:       8,840 B <= 16 KiB L1d)
 * Eliminates 222,464 B (~217 KiB) of flat non-overlaid BSS vs separate slabs. */
typedef union SsOpticsStageArena {
    struct {
        float tmp[SS_OPT_VOL_CELLS];
    } vol;
    struct {
        float land[SS_PHOTON_CELLS * 6];           /* map coordinates (gx, gz) for R, G, B */
        float flux[SS_PHOTON_CELLS * 3];           /* transmitted R, G, B; R < 0 marks no landing */
    } photon;
    struct {
        float m[SS_SURF_CELLS * 4];                /* sum w, sum w y, sum w y^2, sum w speed */
    } surf;
    SsOpticsRowTile row;
} SsOpticsStageArena;

static SsOpticsStageArena g_stage;

_Static_assert(sizeof(SsOpticsRowTile) <= 16384, "scanline render scratch must fit in <= 16 KiB L1d");
_Static_assert(sizeof(g_stage) <= 278528, "overlaid stage arena must stay within prepare envelope");

/* Dynamic RGBA output slab (grown via WASM linear memory or native realloc) */
static uint8_t *g_rgba_buf = 0;
static uint32_t g_rgba_cap = 0;

#ifdef __wasm__
extern unsigned char __heap_base;
static uintptr_t g_wasm_bump = 0;

static void *ss_opt_bump_alloc(uint32_t bytes) {
    if (bytes == 0u) bytes = 16u;
    if (g_wasm_bump == 0u) {
        g_wasm_bump = ((uintptr_t)&__heap_base + 15u) & ~(uintptr_t)15u;
    }
    uintptr_t aligned = ((uintptr_t)bytes + 15u) & ~(uintptr_t)15u;
    uintptr_t ptr = g_wasm_bump;
    uintptr_t needed_end = ptr + aligned;
    uintptr_t cur_bytes = (uintptr_t)__builtin_wasm_memory_size(0) * 65536u;
    if (needed_end > cur_bytes) {
        uintptr_t delta_pages = (needed_end - cur_bytes + 65535u) / 65536u;
        if (__builtin_wasm_memory_grow(0, delta_pages) == (size_t)-1) {
            return 0;
        }
    }
    g_wasm_bump = needed_end;
    return (void *)ptr;
}
#endif

float   *ss_opt_uniforms_ptr(void)  { return g_uniforms; }
float   *ss_opt_entities_ptr(void)  { return g_entities; }
int32_t *ss_opt_lattice_ptr(void)   { return g_lattice; }
float   *ss_opt_harmonics_ptr(void) { return g_harmonics; }

uint8_t *ss_opt_rgba_ptr(uint32_t byte_capacity) {
    if (byte_capacity == 0) byte_capacity = 64u;
    if (g_rgba_buf && g_rgba_cap >= byte_capacity) return g_rgba_buf;
#ifdef __wasm__
    uintptr_t aligned = ((uintptr_t)byte_capacity + 15u) & ~(uintptr_t)15u;
    if (g_rgba_buf && (uintptr_t)g_rgba_buf + g_rgba_cap == g_wasm_bump) {
        uintptr_t needed_end = (uintptr_t)g_rgba_buf + aligned;
        uintptr_t cur_bytes = (uintptr_t)__builtin_wasm_memory_size(0) * 65536u;
        if (needed_end > cur_bytes) {
            uintptr_t delta_pages = (needed_end - cur_bytes + 65535u) / 65536u;
            if (__builtin_wasm_memory_grow(0, delta_pages) == (size_t)-1) return 0;
        }
        g_wasm_bump = needed_end;
        g_rgba_cap = (uint32_t)aligned;
        return g_rgba_buf;
    }
    uint8_t *nb = (uint8_t *)ss_opt_bump_alloc((uint32_t)aligned);
    if (!nb) return 0;
    g_rgba_buf = nb;
    g_rgba_cap = (uint32_t)aligned;
    return g_rgba_buf;
#else
    uint8_t *nb = (uint8_t *)realloc(g_rgba_buf, byte_capacity);
    if (!nb) return 0;
    g_rgba_buf = nb;
    g_rgba_cap = byte_capacity;
    return g_rgba_buf;
#endif
}

/* ── Mode 3: Freestanding Hilbert-Softspace SSPL Macro-Splat Engine ────────── */

#define SS_SPLAT_MAX        16384u
#define SS_SPLAT_STRIP_H    16u
#define SS_SPLAT_MAX_STRIPS 256u
#define SS_SPLAT_MAX_REFS   98304u

typedef struct {
    float x, y, z;       /* normalized around alpha-weighted centroid (unit RMS radius) */
    float c00, c01, c02; /* upper-triangle symmetric 3D covariance in normalized space */
    float c11, c12, c22;
    float r, g, b, alpha;
} SsLoadedSplat;

typedef struct {
    float sx, sy;
    float a00, a01, a11; /* inverse 2D projected covariance */
    float rad;
    float r, g, b, alpha;
    uint16_t depth_q;    /* 0 = farthest, 65535 = nearest (back-to-front sort key) */
    uint16_t pad;
} SsProjSplat;

static uint8_t       *g_splat_raw       = 0;
static uint32_t       g_splat_raw_cap   = 0;
static SsLoadedSplat *g_splat_data      = 0;
static uint32_t       g_splat_count     = 0;
static SsProjSplat   *g_splat_proj      = 0;
static uint32_t       g_splat_proj_n    = 0;
static uint32_t      *g_splat_ord_a     = 0;
static uint32_t      *g_splat_ord_b     = 0;
static uint32_t      *g_splat_ord       = 0;
static uint32_t       g_splat_strip_off[SS_SPLAT_MAX_STRIPS + 1u];
static uint32_t       g_splat_strip_cnt[SS_SPLAT_MAX_STRIPS];
static uint32_t      *g_splat_refs      = 0;
static float         *g_splat_tile_rgb  = 0;
static uint32_t       g_splat_tile_wcap = 0;
static uint32_t       g_splat_strips    = 0;

static void *ss_opt_lazy_alloc(uint32_t bytes) {
#ifdef __wasm__
    return ss_opt_bump_alloc(bytes);
#else
    return malloc(bytes);
#endif
}

static inline uint32_t ss_opt_compact3(uint64_t v) {
    v &= UINT64_C(0x1249249249249249);
    v = (v | (v >> 2))  & UINT64_C(0x10C30C30C30C30C3);
    v = (v | (v >> 4))  & UINT64_C(0x100F00F00F00F00F);
    v = (v | (v >> 8))  & UINT64_C(0x001F0000FF0000FF);
    v = (v | (v >> 16)) & UINT64_C(0x001F00000000FFFF);
    v = (v | (v >> 32)) & UINT64_C(0x000000000000FFFF);
    return (uint32_t)v;
}

static inline void ss_opt_hilbert48_decode(uint64_t key48, uint32_t *qx, uint32_t *qy, uint32_t *qz) {
    uint32_t x[3] = {
        ss_opt_compact3(key48 >> 2),
        ss_opt_compact3(key48 >> 1),
        ss_opt_compact3(key48)
    };
    uint32_t t = x[2] >> 1;
    x[2] ^= x[1];
    x[1] ^= x[0];
    x[0] ^= t;
    for (uint32_t q = 2u; q != (1u << 16); q <<= 1) {
        uint32_t p = q - 1u;
        for (int i = 2; i >= 0; --i) {
            uint32_t set = 0u - (uint32_t)((x[i] & q) != 0u);
            uint32_t sw = (x[0] ^ x[i]) & p & ~set;
            x[0] ^= sw ^ (p & set);
            x[i] ^= sw;
        }
    }
    *qx = x[0] & 0xffffu;
    *qy = x[1] & 0xffffu;
    *qz = x[2] & 0xffffu;
}

/* Freestanding expf(x) for log-scales (exact to < 1e-6 relative error across [-25, 10]) */
static inline float ss_opt_exp_f32(float x) {
    if (x < -25.0f) return 0.0f;
    if (x > 10.0f) x = 10.0f;
    float kf = ss_floor(x * 1.4426950408889634f + 0.5f);
    int k = (int)kf;
    float r = x - kf * 0.6931471805599453f;
    float p = 1.0f + r * (1.0f + r * (0.5f + r * (0.16666667f + r * (0.04166667f + r * 0.00833333f))));
    uint32_t bits = (uint32_t)(k + 127) << 23;
    float scale2k;
    __builtin_memcpy(&scale2k, &bits, sizeof(scale2k));
    return p * scale2k;
}

static inline uint32_t ss_read_u32_le(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static inline uint16_t ss_read_u16_le(const uint8_t *p) {
    return (uint16_t)((uint32_t)p[0] | ((uint32_t)p[1] << 8));
}

static inline float ss_read_f32_le(const uint8_t *p) {
    uint32_t u = ss_read_u32_le(p);
    float f;
    __builtin_memcpy(&f, &u, sizeof(f));
    return f;
}

uint8_t *ss_opt_splat_ptr(uint32_t byte_capacity) {
    if (byte_capacity == 0u) byte_capacity = 64u;
    if (g_splat_raw && g_splat_raw_cap >= byte_capacity) return g_splat_raw;
    uint8_t *nb = (uint8_t *)ss_opt_lazy_alloc(byte_capacity);
    if (!nb) return 0;
    g_splat_raw = nb;
    g_splat_raw_cap = byte_capacity;
    return g_splat_raw;
}

uint32_t ss_opt_load_splat(uint32_t byte_len) {
    if (!g_splat_raw || byte_len < 64u) return 0u;
    if (g_splat_raw[0] != 'S' || g_splat_raw[1] != 'S' || g_splat_raw[2] != 'P' || g_splat_raw[3] != 'L') {
        return 0u;
    }
    uint32_t count = ss_read_u32_le(g_splat_raw + 8u);
    uint32_t hilb_len = ss_read_u32_le(g_splat_raw + 12u);
    uint32_t core_bytes = ss_read_u32_le(g_splat_raw + 16u);
    if (count == 0u || count > SS_SPLAT_MAX) return 0u;
    if (core_bytes != count * 16u) return 0u;
    if (64u + hilb_len + core_bytes > byte_len) return 0u;

    if (!g_splat_data) {
        g_splat_data = (SsLoadedSplat *)ss_opt_lazy_alloc(SS_SPLAT_MAX * (uint32_t)sizeof(SsLoadedSplat));
        g_splat_proj = (SsProjSplat *)ss_opt_lazy_alloc(SS_SPLAT_MAX * (uint32_t)sizeof(SsProjSplat));
        g_splat_ord_a = (uint32_t *)ss_opt_lazy_alloc(SS_SPLAT_MAX * (uint32_t)sizeof(uint32_t));
        g_splat_ord_b = (uint32_t *)ss_opt_lazy_alloc(SS_SPLAT_MAX * (uint32_t)sizeof(uint32_t));
        g_splat_refs = (uint32_t *)ss_opt_lazy_alloc(SS_SPLAT_MAX_REFS * (uint32_t)sizeof(uint32_t));
        if (!g_splat_data || !g_splat_proj || !g_splat_ord_a || !g_splat_ord_b || !g_splat_refs) return 0u;
    }

    float bb_min[3], bb_max[3];
    for (int a = 0; a < 3; ++a) {
        bb_min[a] = ss_read_f32_le(g_splat_raw + 20u + (uint32_t)a * 4u);
        bb_max[a] = ss_read_f32_le(g_splat_raw + 32u + (uint32_t)a * 4u);
    }
    float s_min = ss_read_f32_le(g_splat_raw + 44u);
    float s_max = ss_read_f32_le(g_splat_raw + 48u);
    float span[3] = { bb_max[0] - bb_min[0], bb_max[1] - bb_min[1], bb_max[2] - bb_min[2] };
    const float inv65535 = 1.0f / 65535.0f;

    const uint8_t *hp = g_splat_raw + 64u;
    const uint8_t *cp = g_splat_raw + 64u + hilb_len;
    uint32_t hpos = 0u;
    uint64_t hkey = 0u;

    /* Pass 1: decode Hilbert xyz + compute alpha-weighted centroid */
    double cx = 0.0, cy = 0.0, cz = 0.0, wsum = 0.0;
    for (uint32_t i = 0u; i < count; ++i) {
        uint64_t delta = 0u;
        uint32_t shift = 0u;
        while (hpos < hilb_len) {
            uint8_t b = hp[hpos++];
            delta |= (uint64_t)(b & 0x7fu) << shift;
            if ((b & 0x80u) == 0u) break;
            shift += 7u;
        }
        hkey += delta;
        uint32_t qx = 0u, qy = 0u, qz = 0u;
        ss_opt_hilbert48_decode(hkey, &qx, &qy, &qz);
        /* Flip Y from OpenCV camera convention (+Y down) into Plato world (+Y up) */
        float wx = bb_min[0] + (float)qx * inv65535 * span[0];
        float wy = -(bb_min[1] + (float)qy * inv65535 * span[1]);
        float wz = bb_min[2] + (float)qz * inv65535 * span[2];
        g_splat_data[i].x = wx;
        g_splat_data[i].y = wy;
        g_splat_data[i].z = wz;

        const uint8_t *c = cp + i * 16u;
        float al = (float)c[3] * (1.0f / 255.0f);
        g_splat_data[i].r = (float)c[0] * (1.0f / 255.0f);
        g_splat_data[i].g = (float)c[1] * (1.0f / 255.0f);
        g_splat_data[i].b = (float)c[2] * (1.0f / 255.0f);
        g_splat_data[i].alpha = al;
        if (al >= 0.12f) {
            cx += (double)al * (double)wx;
            cy += (double)al * (double)wy;
            cz += (double)al * (double)wz;
            wsum += (double)al;
        }
    }
    if (wsum > 0.0) { cx /= wsum; cy /= wsum; cz /= wsum; }

    double r2_sum = 0.0;
    for (uint32_t i = 0u; i < count; ++i) {
        if (g_splat_data[i].alpha < 0.12f) continue;
        double dx = (double)g_splat_data[i].x - cx;
        double dy = (double)g_splat_data[i].y - cy;
        double dz = (double)g_splat_data[i].z - cz;
        r2_sum += (double)g_splat_data[i].alpha * (dx * dx + dy * dy + dz * dz);
    }
    float r_rms = ss_sqrt((float)(r2_sum / (wsum > 0.0 ? wsum : 1.0)));
    if (r_rms < 1e-4f) r_rms = 1.0f;
    float inv_r = 1.0f / r_rms;

    /* Pass 2: normalize positions and precompute symmetric 3D covariance in normalized Plato frame */
    for (uint32_t i = 0u; i < count; ++i) {
        g_splat_data[i].x = (g_splat_data[i].x - (float)cx) * inv_r;
        g_splat_data[i].y = (g_splat_data[i].y - (float)cy) * inv_r;
        g_splat_data[i].z = (g_splat_data[i].z - (float)cz) * inv_r;

        const uint8_t *c = cp + i * 16u;
        float sc[3];
        for (int a = 0; a < 3; ++a) {
            uint16_t qs = ss_read_u16_le(c + 4u + (uint32_t)a * 2u);
            float ls = s_min + (float)qs * inv65535 * (s_max - s_min);
            sc[a] = ss_opt_exp_f32(ls) * inv_r;
            if (sc[a] > 0.45f) sc[a] = 0.45f;
        }
        uint16_t qp0 = ss_read_u16_le(c + 10u);
        uint16_t qp1 = ss_read_u16_le(c + 12u);
        uint16_t qp2 = ss_read_u16_le(c + 14u);
        int best = (int)(qp0 >> 14) & 3;
        uint16_t comps[3] = { (uint16_t)(qp0 & 0x3fffu), qp1, qp2 };
        float q[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
        float sum2 = 0.0f;
        int k = 0;
        for (int j = 0; j < 4; ++j) {
            if (j == best) continue;
            float v = ((float)comps[k++] * (2.0f / 16383.0f) - 1.0f) * 0.70710678f;
            q[j] = v;
            sum2 += v * v;
        }
        q[best] = ss_sqrt(1.0f - sum2);

        float qw = q[0], qx = q[1], qy = q[2], qz = q[3];
        /* Rotation R with Y-axis reflection applied to rows (matching wy = -y) */
        float m00 = (1.0f - 2.0f * (qy * qy + qz * qz)) * sc[0];
        float m01 = (2.0f * (qx * qy - qw * qz)) * sc[1];
        float m02 = (2.0f * (qx * qz + qw * qy)) * sc[2];
        float m10 = -(2.0f * (qx * qy + qw * qz)) * sc[0];
        float m11 = -(1.0f - 2.0f * (qx * qx + qz * qz)) * sc[1];
        float m12 = -(2.0f * (qy * qz - qw * qx)) * sc[2];
        float m20 = (2.0f * (qx * qz - qw * qy)) * sc[0];
        float m21 = (2.0f * (qy * qz + qw * qx)) * sc[1];
        float m22 = (1.0f - 2.0f * (qx * qx + qy * qy)) * sc[2];

        g_splat_data[i].c00 = m00 * m00 + m01 * m01 + m02 * m02;
        g_splat_data[i].c01 = m00 * m10 + m01 * m11 + m02 * m12;
        g_splat_data[i].c02 = m00 * m20 + m01 * m21 + m02 * m22;
        g_splat_data[i].c11 = m10 * m10 + m11 * m11 + m12 * m12;
        g_splat_data[i].c12 = m10 * m20 + m11 * m21 + m12 * m22;
        g_splat_data[i].c22 = m20 * m20 + m21 * m21 + m22 * m22;
    }

    g_splat_count = count;
    return count;
}

/* ── Prepared Frame: Camera, Vessel, Liquid, Photon Map Window, Activity Bounds ── */

/* Revolved glass vessel in its own frame (axis = +y, base plane y = 0):
 *   outer tapered wall  r = rb + k y              0     <= y <= y_to
 *   inner tapered wall  r = rb + k y - wall       base  <= y <= y_ti
 *   flat outer base     y = 0,    r <= rb
 *   flat inner floor    y = base, r <= r_if
 *   toroidal rim        centre circle (rc, h), minor radius rho, tangent to both walls (C^1) */
typedef struct {
    int on, seated;
    float c, s, gx, gy;            /* local = R(angle) (world - g) */
    float rb, k, wall, base, h;
    float ca, sa;                  /* unit wall direction (sa, ca) in the (r, y) half-plane */
    float rho, rc;
    float y_to, y_ti;
    float r_if;
    float rmax, ytop;              /* bounding cylinder (local) */
    float bx0, bx1, by1, bz0, bz1; /* world bounding box above the plinth */
} SsVessel;

typedef struct {
    V3 eye, fwd, right, up;
    float cam_dist;
    float lens;
    float aspect;
    uint32_t width, height;
    int mode;
    int law;

    V3 pal0, pal1, pal2;           /* medium tint, accent, deep tone */
    V3 key_dir;                    /* key light travel direction (unit, y < 0) */
    float key_u, key_w;            /* gnomonic centre of the key softbox on the ceiling plane */

    /* Free-matter continuous field: world-space AABB + isosurface level */
    V3 bmin, bmax, bsize, inv_bsize;
    float iso_level;
    int has_volume;
    int vol_parcels;

    /* Glass vessel and contained liquid */
    SsVessel ves;
    int liquid_on;
    int liq_columns;
    float surf_x0, surf_z0, surf_inv, surf_level, surf_top;
    float n_liq;
    V3 sig_a;                      /* Beer-Lambert absorption per unit length */
    float sig_s;                   /* single-scattering coefficient */
    float irid;                    /* thin-film strength 0..1 */
    float disp;                    /* Cauchy index half-spread used by the photon exit refraction */
    float lens_dr, lens_db;      /* stillness lens: Cauchy index offsets of its R and B rays */
    float lens_rough;            /* stillness lens: skin roughness relative to the reference crystal */
    float caust_gain;              /* focus contrast about the direct level */
    float ph_traced, ph_landed;

    /* Photon map window: world (x, z) -> map coordinates */
    float caust_min_x, caust_min_z, caust_scale;

    /* N3a screen-space active bounding rectangle [x0, y0, x1, y1] */
    uint32_t act_x0, act_y0, act_x1, act_y1;

    /* Pre-summed harmonic stillness modes */
    float h_e0, h_e1, h_e2;
    float h_p0, h_p1, h_p2;

    /* Scanline activity structure */
    float inv_w, inv_h, lens_u;
    float lut_scale;                       /* (SS_LUT_N - 1) / R^2 */
    int has_detail;                        /* photon-lit plinth rectangle (world x, z) */
    float det_x0, det_x1, det_z0, det_z1;
    int has_obj;                           /* screen rectangle of everything standing above the plinth */
    int obj_x0, obj_y0, obj_x1, obj_y1;
    int has_mir;                           /* screen rectangle of the seated vessel's satin mirror image */
    int mir_x0, mir_y0, mir_x1, mir_y1;
    int straight;                          /* 0 when horizon lensing bends primary rays */

    /* Circular optical aperture: centred, inscribed in the frame, C^2 taper to exact zero */
    float ap_cx, ap_cy, ap_r2, ap_inv_r2;
} SsPreparedScene;

static SsPreparedScene g_scene;

static void ss_project_to_pixel(V3 p, float *out_px, float *out_py, float *out_z) {
    V3 rel = v3_sub(p, g_scene.eye);
    float ez = v3_dot(rel, g_scene.fwd);
    *out_z = ez;
    if (ez < 0.15f) ez = 0.15f;
    float u = v3_dot(rel, g_scene.right) / (ez * g_scene.lens * g_scene.aspect);
    float v = v3_dot(rel, g_scene.up) / (ez * g_scene.lens);
    *out_px = (u * 0.5f + 0.5f) * (float)g_scene.width;
    *out_py = (0.5f - v * 0.5f) * (float)g_scene.height;
}

/* ── Photon Map: flux-conserving tent splats and four-channel bilinear lookup ── */

typedef struct { float r, g, b, s; } SsMapTexel;

static inline SsMapTexel ss_sample_caustic(float wx, float wz) {
    SsMapTexel o = { 0.0f, 0.0f, 0.0f, 0.0f };
    const int N = SS_OPT_CAUSTIC_N;
    float gx = (wx - g_scene.caust_min_x) * g_scene.caust_scale;
    float gz = (wz - g_scene.caust_min_z) * g_scene.caust_scale;
    if (!(gx > 0.0f && gz > 0.0f && gx < (float)(N - 1) && gz < (float)(N - 1))) return o;
    int ix = (int)gx, iz = (int)gz;
    float fu = gx - (float)ix, fv = gz - (float)iz;
    const float *p = g_caustic + (iz * N + ix) * 4;
    const float *q = p + N * 4;
    float w00 = (1.0f - fu) * (1.0f - fv), w10 = fu * (1.0f - fv), w01 = (1.0f - fu) * fv, w11 = fu * fv;
    o.r = p[0] * w00 + p[4] * w10 + q[0] * w01 + q[4] * w11;
    o.g = p[1] * w00 + p[5] * w10 + q[1] * w01 + q[5] * w11;
    o.b = p[2] * w00 + p[6] * w10 + q[2] * w01 + q[6] * w11;
    o.s = p[3] * w00 + p[7] * w10 + q[3] * w01 + q[7] * w11;
    return o;
}

/* Deposits `value` into channel ch through a separable tent of radius rad cells centred at map
 * coordinates (gx, gz); the weights are normalized, so the deposited total equals `value`. */
static void ss_splat(int ch, float gx, float gz, float rad, float value) {
    const int N = SS_OPT_CAUSTIC_N;
    if (!(gx > -rad && gz > -rad && gx < (float)(N - 1) + rad && gz < (float)(N - 1) + rad)) return;
    int x0 = ss_ifloor(gx - rad) + 1, x1 = ss_ifloor(gx + rad);
    int z0 = ss_ifloor(gz - rad) + 1, z1 = ss_ifloor(gz + rad);
    if (x0 < 0) x0 = 0;
    if (z0 < 0) z0 = 0;
    if (x1 > N - 1) x1 = N - 1;
    if (z1 > N - 1) z1 = N - 1;
    if (x1 < x0 || z1 < z0 || x1 - x0 > 9 || z1 - z0 > 9) return;
    float wx[10], wz[10];
    float sx = 0.0f, sz = 0.0f;
    const float inv = 1.0f / rad;
    for (int x = x0; x <= x1; ++x) {
        float w = 1.0f - ss_abs((float)x - gx) * inv;
        w = w > 0.0f ? w : 0.0f;
        wx[x - x0] = w;
        sx += w;
    }
    for (int z = z0; z <= z1; ++z) {
        float w = 1.0f - ss_abs((float)z - gz) * inv;
        w = w > 0.0f ? w : 0.0f;
        wz[z - z0] = w;
        sz += w;
    }
    if (sx * sz <= 1e-9f) return;
    const float scale = value / (sx * sz);
    for (int z = z0; z <= z1; ++z) {
        float *row = g_caustic + (z * N + x0) * 4 + ch;
        const float wzs = wz[z - z0] * scale;
        for (int x = x0; x <= x1; ++x) row[(x - x0) * 4] += wx[x - x0] * wzs;
    }
    if (x0 < g_caus_ix0) g_caus_ix0 = x0;
    if (x1 > g_caus_ix1) g_caus_ix1 = x1;
    if (z0 < g_caus_iz0) g_caus_iz0 = z0;
    if (z1 > g_caus_iz1) g_caus_iz1 = z1;
}

static inline void ss_splat_world(int ch, float wx, float wz, float rad, float value) {
    ss_splat(ch, (wx - g_scene.caust_min_x) * g_scene.caust_scale,
             (wz - g_scene.caust_min_z) * g_scene.caust_scale, rad, value);
}

static inline float ss_sample_vol_rho(V3 p) {
    const int N = SS_OPT_VOL_N;
    float gx = (p.x - g_scene.bmin.x) * g_scene.inv_bsize.x * (float)(N - 1);
    float gy = (p.y - g_scene.bmin.y) * g_scene.inv_bsize.y * (float)(N - 1);
    float gz = (p.z - g_scene.bmin.z) * g_scene.inv_bsize.z * (float)(N - 1);
    if (gx <= 0.0f || gy <= 0.0f || gz <= 0.0f ||
        gx >= (float)(N - 1) || gy >= (float)(N - 1) || gz >= (float)(N - 1)) {
        return 0.0f;
    }
    int ix = (int)gx, iy = (int)gy, iz = (int)gz;
    float tx = gx - (float)ix, ty = gy - (float)iy, tz = gz - (float)iz;
    const int sy = N, sz = N * N;
    const float *c = g_vol_rho + iz * sz + iy * sy + ix;
    float c00 = ss_mix(c[0], c[1], tx);
    float c10 = ss_mix(c[sy], c[sy + 1], tx);
    float c01 = ss_mix(c[sz], c[sz + 1], tx);
    float c11 = ss_mix(c[sz + sy], c[sz + sy + 1], tx);
    return ss_mix(ss_mix(c00, c10, ty), ss_mix(c01, c11, ty), tz);
}

static inline float ss_sample_vol_spd(V3 p) {
    const int N = SS_OPT_VOL_N;
    float gx = (p.x - g_scene.bmin.x) * g_scene.inv_bsize.x * (float)(N - 1);
    float gy = (p.y - g_scene.bmin.y) * g_scene.inv_bsize.y * (float)(N - 1);
    float gz = (p.z - g_scene.bmin.z) * g_scene.inv_bsize.z * (float)(N - 1);
    if (gx <= 0.0f || gy <= 0.0f || gz <= 0.0f ||
        gx >= (float)(N - 1) || gy >= (float)(N - 1) || gz >= (float)(N - 1)) {
        return 0.0f;
    }
    int ix = (int)gx, iy = (int)gy, iz = (int)gz;
    float tx = gx - (float)ix, ty = gy - (float)iy, tz = gz - (float)iz;
    const int sy = N, sz = N * N;
    const float *c = g_vol_spd + iz * sz + iy * sy + ix;
    float c00 = ss_mix(c[0], c[1], tx);
    float c10 = ss_mix(c[sy], c[sy + 1], tx);
    float c01 = ss_mix(c[sz], c[sz + 1], tx);
    float c11 = ss_mix(c[sz + sy], c[sz + sy + 1], tx);
    return ss_mix(ss_mix(c00, c10, ty), ss_mix(c01, c11, ty), tz);
}

/* C^2 density gradient: analytic derivative of the tricubic B-spline through the 4^3 support,
 * so the shading normal is C^1 across cell faces (the trilinear field only locates the skin). */
static inline void ss_bspline_w(float f, float w[4], float dw[4]) {
    const float f2 = f * f, f3 = f2 * f, g = 1.0f - f;
    w[0] = g * g * g * (1.0f / 6.0f);
    w[1] = (3.0f * f3 - 6.0f * f2 + 4.0f) * (1.0f / 6.0f);
    w[2] = (-3.0f * f3 + 3.0f * f2 + 3.0f * f + 1.0f) * (1.0f / 6.0f);
    w[3] = f3 * (1.0f / 6.0f);
    dw[0] = -0.5f * g * g;
    dw[1] = 1.5f * f2 - 2.0f * f;
    dw[2] = -1.5f * f2 + f + 0.5f;
    dw[3] = 0.5f * f2;
}

static inline V3 ss_sample_vol_normal(V3 p) {
    const int N = SS_OPT_VOL_N;
    float gx = (p.x - g_scene.bmin.x) * g_scene.inv_bsize.x * (float)(N - 1);
    float gy = (p.y - g_scene.bmin.y) * g_scene.inv_bsize.y * (float)(N - 1);
    float gz = (p.z - g_scene.bmin.z) * g_scene.inv_bsize.z * (float)(N - 1);
    const float top = (float)(N - 2) - 1e-3f;
    gx = gx < 1.0f ? 1.0f : (gx > top ? top : gx);
    gy = gy < 1.0f ? 1.0f : (gy > top ? top : gy);
    gz = gz < 1.0f ? 1.0f : (gz > top ? top : gz);
    int ix = (int)gx, iy = (int)gy, iz = (int)gz;
    float wx[4], wy[4], wz[4], dx[4], dy[4], dz[4];
    ss_bspline_w(gx - (float)ix, wx, dx);
    ss_bspline_w(gy - (float)iy, wy, dy);
    ss_bspline_w(gz - (float)iz, wz, dz);
    float sx = 0.0f, sy = 0.0f, sz = 0.0f;
    for (int c = 0; c < 4; ++c) {
        for (int b = 0; b < 4; ++b) {
            const float *row = g_vol_rho + (iz - 1 + c) * N * N + (iy - 1 + b) * N + (ix - 1);
            float v = row[0] * wx[0] + row[1] * wx[1] + row[2] * wx[2] + row[3] * wx[3];
            float d = row[0] * dx[0] + row[1] * dx[1] + row[2] * dx[2] + row[3] * dx[3];
            sx += d * wy[b] * wz[c];
            sy += v * dy[b] * wz[c];
            sz += v * wy[b] * dz[c];
        }
    }
    return v3_norm(v3(-sx * g_scene.inv_bsize.x, -sy * g_scene.inv_bsize.y, -sz * g_scene.inv_bsize.z));
}

/* ── Studio: overhead key, split cool sky slit, cool strip pair, warm bronze card ── */

#define SS_N_GLASS 1.50f

/* Soft-edged window: 1 inside |x - c| < hw, smooth edge of width 1 / inv_soft */
static inline float ss_box(float x, float c, float hw, float inv_soft) {
    float v = ss_sat((hw - ss_abs(x - c)) * inv_soft + 0.5f);
    return v * v * (3.0f - 2.0f * v);
}

/* Radiance arriving from unit direction d. The panels are rectangles on the faces of the studio
 * box seen at infinity (gnomonic windows), so their edges stay crisp at low roughness. sky_gain
 * scales the dim ambient gradient (reflections use 1, transmitted exits use less). Primary rays
 * never read this function: the field behind the subject stays #000000. */
static V3 ss_studio_environment(V3 d, float rough, float sky_gain) {
    const float inv_soft = 1.0f / (0.014f + 0.60f * rough);
    float sky = ss_ramp(-0.05f, 0.84f, d.y);
    V3 c = v3_mul(v3_mix(v3(0.004f, 0.011f, 0.020f), v3(0.066f, 0.100f, 0.148f), sky), sky_gain);
    const V3 cool = g_scene.pal0, warm = g_scene.pal1;

    if (d.y > 0.10f) {                      /* overhead key softbox, centred on the key light */
        float iy = 1.0f / d.y;
        float m = ss_box(d.x * iy, g_scene.key_u, 0.46f, inv_soft) * ss_box(d.z * iy, g_scene.key_w, 0.32f, inv_soft);
        c = v3_add(c, v3_mul(v3(2.7f, 2.62f, 2.48f), m));
    }
    if (d.z < -0.10f) {                     /* cool sky slit on the far wall, split by one mullion */
        float iz = -1.0f / d.z;
        float u = d.x * iz, w = d.y * iz;
        float m = (ss_box(u, -0.52f, 0.40f, inv_soft) + ss_box(u, 0.36f, 0.34f, inv_soft))
                * ss_box(w, 0.60f, 0.075f, inv_soft);
        c = v3_add(c, v3_mul(v3(2.6f, 3.1f, 3.3f), m));
    }
    if (d.x < -0.10f) {                     /* tall cool strip pair on the left */
        float ix = -1.0f / d.x;
        float u = d.z * ix, w = d.y * ix;
        float m = (ss_box(u, -0.02f, 0.20f, inv_soft) + ss_box(u, 0.52f, 0.16f, inv_soft))
                * ss_box(w, 0.40f, 1.05f, inv_soft);
        c = v3_add(c, v3_mul(v3(2.3f * (0.55f + 0.45f * cool.x), 2.9f * (0.55f + 0.45f * cool.y),
                                3.3f * (0.55f + 0.45f * cool.z)), m));
    } else if (d.x > 0.10f) {               /* warm bronze side card on the right */
        float ix = 1.0f / d.x;
        float u = d.z * ix, w = d.y * ix;
        float m = ss_box(u, 0.12f, 0.25f, inv_soft * 0.5f) * ss_box(w, 0.25f, 0.85f, inv_soft * 0.5f);
        c = v3_add(c, v3_mul(v3(1.30f * (0.6f + 0.4f * warm.x), 0.80f * (0.6f + 0.4f * warm.y),
                                0.36f * (0.6f + 0.4f * warm.z)), m));
    }
    return c;
}

/* Thin-film interference weights per wavelength for a film of `waves` optical thickness (in
 * 550 nm waves at normal incidence); the optical path shortens with the viewing-angle cosine. */
static inline V3 ss_thin_film(float cos_v, float waves) {
    float opd = waves * (0.42f + 0.58f * cos_v);
    return v3(0.5f + 0.5f * ss_sin_turns(opd * 0.846f + 0.25f),
              0.5f + 0.5f * ss_sin_turns(opd + 0.25f),
              0.5f + 0.5f * ss_sin_turns(opd * 1.222f + 0.25f));
}

static inline V3 ss_film_tint(V3 c, float cos_v, float waves, float strength) {
    if (strength <= 0.004f) return c;
    V3 f = ss_thin_film(cos_v, waves);
    return v3(c.x * ss_mix(1.0f, 2.0f * f.x, strength), c.y * ss_mix(1.0f, 2.0f * f.y, strength),
              c.z * ss_mix(1.0f, 2.0f * f.z, strength));
}

/* ── Dark Satin Studio Plinth (y = 0) fading into #000000 ────────────────── */

#define SS_FLOOR_R 1.95f
#define SS_KEY_SHADOW 0.85f       /* share of the plinth pool carried by the key light */
#define SS_CAUSTIC_EXPOSURE 3.2f  /* transmitted key light measured against the same pool */

static inline float ss_floor_key(float r) { return 0.014f + 0.024f * ss_peak(r, 0.92f); }

/* Contact occlusion: tight around a seated vessel base, a soft pool under hovering matter */
static inline float ss_floor_ao(float r) {
    const SsVessel *v = &g_scene.ves;
    if (v->on) {
        if (!v->seated) return 0.0f;
        float d = r - v->rb;
        return d <= 0.0f ? 0.46f : 0.46f * ss_peak(d, 0.055f);
    }
    return 0.26f * ss_peak(r, 0.52f);
}

/* Plinth radiance at world point (px, 0, pz) inside the disc, before the radial vignette */
static V3 ss_plinth_radiance(float px, float pz, float r) {
    float key = ss_floor_key(r);
    float gx = ss_abs(ss_frac(px * 5.0f + 0.5f) - 0.5f);
    float gz = ss_abs(ss_frac(pz * 5.0f + 0.5f) - 0.5f);
    float grid = ss_fmax(ss_peak(gx, 0.012f), ss_peak(gz, 0.012f));
    float lit = key * (1.0f - ss_floor_ao(r)) * (1.0f - 0.12f * grid);
    if (!g_scene.has_detail) return v3(lit * 0.88f, lit * 0.98f, lit * 1.08f);
    SsMapTexel c = ss_sample_caustic(px, pz);
    lit *= 1.0f - SS_KEY_SHADOW * ss_sat(c.s);
    /* focus contrast about the direct level: c -> c (1 + (gain - 1)(c - 1) / (c + 1)) */
    const float gm1 = g_scene.caust_gain - 1.0f;
    const float e = key * SS_CAUSTIC_EXPOSURE;
    float cr = c.r, cg = c.g, cb = c.b;
    if (gm1 != 0.0f) {
        cr *= 1.0f + gm1 * (cr - 1.0f) / (cr + 1.0f);
        cg *= 1.0f + gm1 * (cg - 1.0f) / (cg + 1.0f);
        cb *= 1.0f + gm1 * (cb - 1.0f) / (cb + 1.0f);
    }
    return v3(lit * 0.88f + e * cr, lit * 0.98f + e * cg, lit * 1.08f + e * cb);
}

/* Satin reflection of a seated vessel in the plinth at (px, 0, pz): the mirrored view ray against
 * the outer wall, fading with the reflected height. D is the view direction (any length). Returns
 * radiance before the radial vignette. */
static V3 ss_plinth_sheen(float px, float pz, float r2, V3 D) {
    const SsVessel *v = &g_scene.ves;
    const float dx = D.x, dy = -D.y, dz = D.z;
    const float A = dx * dx + dz * dz - v->k * v->k * dy * dy;
    const float B = 2.0f * (px * dx + pz * dz - v->k * v->rb * dy);
    const float C = r2 - v->rb * v->rb;
    const float disc = B * B - 4.0f * A * C;
    if (!(disc > 0.0f && A > 1e-6f)) return v3(0.0f, 0.0f, 0.0f);
    const float tm = (-B - ss_sqrt(disc)) / (2.0f * A);
    const float yq = tm * dy;
    if (!(tm > 0.0f && yq < 0.60f && yq < v->y_to)) return v3(0.0f, 0.0f, 0.0f);
    const float qx = px + dx * tm, qz = pz + dz * tm;
    const float iq = 1.0f / (ss_sqrt(qx * qx + qz * qz) + 1e-9f);
    const V3 n = v3(qx * iq * v->ca, -v->sa, qz * iq * v->ca);
    const V3 rd = v3_norm(v3(dx, dy, dz));
    const float fg = ss_fresnel_dielectric(ss_sat(-v3_dot(rd, n)), SS_N_GLASS);
    const V3 e = ss_studio_environment(v3_mirror(rd, n), 0.42f, 1.0f);
    const float om = 1.0f - ss_sat(rd.y);
    const float fade = ss_ramp(0.60f, 0.0f, yq) * (0.025f + 0.26f * om * om * om * om * om);
    return v3((e.x * fg + 0.008f) * fade, (e.y * fg + 0.011f) * fade, (e.z * fg + 0.014f) * fade);
}

/* Plinth seen along a ray; *on_plinth reports whether the ray meets the lit disc */
static V3 ss_studio_floor(V3 eye, V3 ray, int *on_plinth) {
    *on_plinth = 0;
    if (ray.y >= -1e-4f) return v3(0.0f, 0.0f, 0.0f);
    float t = -eye.y / ray.y;
    if (!(t > 0.0f && t < 18.0f)) return v3(0.0f, 0.0f, 0.0f);
    float px = eye.x + ray.x * t, pz = eye.z + ray.z * t;
    float r2 = px * px + pz * pz;
    if (r2 >= SS_FLOOR_R * SS_FLOOR_R) return v3(0.0f, 0.0f, 0.0f);
    *on_plinth = 1;
    float r = ss_sqrt(r2);
    V3 col = ss_plinth_radiance(px, pz, r);

    const SsVessel *v = &g_scene.ves;
    if (v->on && v->seated && r2 > v->rb * v->rb) col = v3_add(col, ss_plinth_sheen(px, pz, r2, ray));
    return v3_mul(col, ss_ramp(1.95f, 0.48f, r));
}

/* ── Ray-AABB & N3a Brick-Accelerated Smooth Isosurface Raymarcher ───────── */

static inline int ss_ray_aabb(V3 eye, V3 ray, V3 bmin, V3 bmax, float *t_near, float *t_far) {
    float t0 = 0.0f, t1 = 18.0f;
    for (int a = 0; a < 3; ++a) {
        float o = (a == 0) ? eye.x : (a == 1) ? eye.y : eye.z;
        float d = (a == 0) ? ray.x : (a == 1) ? ray.y : ray.z;
        float lo = (a == 0) ? bmin.x : (a == 1) ? bmin.y : bmin.z;
        float hi = (a == 0) ? bmax.x : (a == 1) ? bmax.y : bmax.z;
        if (ss_abs(d) < 1e-7f) {
            if (o < lo || o > hi) return 0;
        } else {
            float inv = 1.0f / d;
            float s0 = (lo - o) * inv;
            float s1 = (hi - o) * inv;
            if (s0 > s1) { float tmp = s0; s0 = s1; s1 = tmp; }
            if (s0 > t0) t0 = s0;
            if (s1 < t1) t1 = s1;
            if (t0 > t1) return 0;
        }
    }
    *t_near = t0;
    *t_far = t1;
    return 1;
}

static int ss_trace_isosurface(V3 eye, V3 ray, float t_max, float *out_t, V3 *out_pos, float *out_thickness) {
    if (!g_scene.has_volume) return 0;
    float t0, t1;
    if (!ss_ray_aabb(eye, ray, g_scene.bmin, g_scene.bmax, &t0, &t1)) return 0;
    if (t1 > t_max) t1 = t_max;
    if (t0 >= t1) return 0;

    const float iso = g_scene.iso_level;
    const float fine_step = ss_fmin(g_scene.bsize.x, ss_fmin(g_scene.bsize.y, g_scene.bsize.z)) / (float)(SS_OPT_VOL_N - 1) * 0.92f;
    const float coarse_step = fine_step * 3.4f;

    float t = t0;
    float prev_t = t0;
    float prev_v = 0.0f;
    int hit = 0;
    float hit_t = 0.0f;

    for (int iter = 0; iter < 56 && t <= t1; ++iter) {
        V3 p = v3_add(eye, v3_mul(ray, t));
        int bx = (int)((p.x - g_scene.bmin.x) * g_scene.inv_bsize.x * (float)SS_OPT_BRICK_N);
        int by = (int)((p.y - g_scene.bmin.y) * g_scene.inv_bsize.y * (float)SS_OPT_BRICK_N);
        int bz = (int)((p.z - g_scene.bmin.z) * g_scene.inv_bsize.z * (float)SS_OPT_BRICK_N);
        if (bx < 0) bx = 0; else if (bx >= SS_OPT_BRICK_N) bx = SS_OPT_BRICK_N - 1;
        if (by < 0) by = 0; else if (by >= SS_OPT_BRICK_N) by = SS_OPT_BRICK_N - 1;
        if (bz < 0) bz = 0; else if (bz >= SS_OPT_BRICK_N) bz = SS_OPT_BRICK_N - 1;

        if (!g_bricks[(bz * SS_OPT_BRICK_N + by) * SS_OPT_BRICK_N + bx]) {
            prev_t = t;
            prev_v = 0.0f;
            t += coarse_step;
            continue;
        }

        float val = ss_sample_vol_rho(p);
        if (val >= iso) {
            /* Exact 2-step secant + midpoint root refinement for smooth sub-voxel skin */
            float lo = prev_t, hi = t;
            float f_lo = prev_v - iso, f_hi = val - iso;
            float frac = (f_hi - f_lo) > 1e-6f ? ss_sat(-f_lo / (f_hi - f_lo)) : 0.5f;
            float mid = lo + (hi - lo) * frac;
            float f_mid = ss_sample_vol_rho(v3_add(eye, v3_mul(ray, mid))) - iso;
            if (f_mid < 0.0f) {
                lo = mid; f_lo = f_mid;
            } else {
                hi = mid; f_hi = f_mid;
            }
            float frac2 = (f_hi - f_lo) > 1e-6f ? ss_sat(-f_lo / (f_hi - f_lo)) : 0.5f;
            hit_t = lo + (hi - lo) * frac2;
            hit = 1;
            break;
        }
        prev_t = t;
        prev_v = val;
        t += fine_step;
    }

    if (!hit) return 0;
    *out_t = hit_t;
    *out_pos = v3_add(eye, v3_mul(ray, hit_t));

    /* Integrate optical Beer-Lambert chord depth through the interior volume */
    float chord = 0.0f;
    float s_step = fine_step * 2.4f;
    for (int k = 1; k <= 7; ++k) {
        V3 q = v3_add(*out_pos, v3_mul(ray, (float)k * s_step));
        float r = ss_sample_vol_rho(q);
        if (r > iso * 0.35f) chord += s_step * ss_fmin(1.6f, r / iso);
        else if (k > 3) break;
    }
    *out_thickness = ss_fmax(0.035f, chord);
    return 1;
}

/* ── Exact Quadratic Heightfield Tank Raytracer (Law 2: Standing Waves / Double-Slit) */

static inline float ss_wave_cell_h(int x, int z) {
    if (x < 0) x = 0; else if (x >= SS_OPT_LAT_N) x = SS_OPT_LAT_N - 1;
    if (z < 0) z = 0; else if (z >= SS_OPT_LAT_N) z = SS_OPT_LAT_N - 1;
    const float inv_q = 1.0f / (float)(1 << 20);
    return 0.32f + (float)g_lattice[z * SS_OPT_LAT_N + x] * inv_q * 0.42f;
}

static int ss_trace_wave_tank(V3 eye, V3 ray, V3 *out_pos, V3 *out_norm, float *out_t, int *out_is_side) {
    V3 bmin = v3(-1.05f, 0.0f, -1.05f), bmax = v3(1.05f, 0.85f, 1.05f);
    float lo, hi;
    if (!ss_ray_aabb(eye, ray, bmin, bmax, &lo, &hi)) return 0;

    const int N = SS_OPT_LAT_N;
    const float cell = 2.10f / (float)(N - 1);
    float dt = cell * 0.55f;
    float prev_t = lo;
    V3 start = v3_add(eye, v3_mul(ray, lo));

    /* Check if ray enters directly through vertical side water column */
    float gx0 = ss_sat((start.x + 1.05f) / 2.10f) * (float)(N - 2);
    float gz0 = ss_sat((start.z + 1.05f) / 2.10f) * (float)(N - 2);
    int ix0 = (int)gx0, iz0 = (int)gz0;
    float u0 = gx0 - (float)ix0, v0 = gz0 - (float)iz0;
    float h_enter = ss_mix(
        ss_mix(ss_wave_cell_h(ix0, iz0), ss_wave_cell_h(ix0 + 1, iz0), u0),
        ss_mix(ss_wave_cell_h(ix0, iz0 + 1), ss_wave_cell_h(ix0 + 1, iz0 + 1), u0),
        v0
    );
    if (start.y <= h_enter && start.y >= 0.002f) {
        *out_t = lo;
        *out_pos = start;
        /* Determine outward side wall normal */
        V3 wn = v3(0.0f, 1.0f, 0.0f);
        if (ss_abs(start.x + 1.05f) < 0.015f) wn = v3(-1.0f, 0.0f, 0.0f);
        else if (ss_abs(start.x - 1.05f) < 0.015f) wn = v3(1.0f, 0.0f, 0.0f);
        else if (ss_abs(start.z + 1.05f) < 0.015f) wn = v3(0.0f, 0.0f, -1.0f);
        else if (ss_abs(start.z - 1.05f) < 0.015f) wn = v3(0.0f, 0.0f, 1.0f);
        *out_norm = wn;
        *out_is_side = (wn.y < 0.5f) ? 1 : 0;
        return 1;
    }

    float prev_diff = start.y - h_enter;
    for (float t = lo + dt; t <= hi + dt; t += dt) {
        float tc = t > hi ? hi : t;
        V3 p = v3_add(eye, v3_mul(ray, tc));
        float gx = ss_sat((p.x + 1.05f) / 2.10f) * (float)(N - 2);
        float gz = ss_sat((p.z + 1.05f) / 2.10f) * (float)(N - 2);
        int ix = (int)gx, iz = (int)gz;
        float u = gx - (float)ix, v = gz - (float)iz;
        float h00 = ss_wave_cell_h(ix, iz), h10 = ss_wave_cell_h(ix + 1, iz);
        float h01 = ss_wave_cell_h(ix, iz + 1), h11 = ss_wave_cell_h(ix + 1, iz + 1);
        float h = ss_mix(ss_mix(h00, h10, u), ss_mix(h01, h11, u), v);
        float diff = p.y - h;
        if (diff <= 0.0f) {
            float f = (prev_diff - diff) > 1e-6f ? ss_sat(prev_diff / (prev_diff - diff)) : 0.5f;
            float thit = prev_t + (tc - prev_t) * f;
            V3 hp = v3_add(eye, v3_mul(ray, thit));
            float hgx = ss_sat((hp.x + 1.05f) / 2.10f) * (float)(N - 2);
            float hgz = ss_sat((hp.z + 1.05f) / 2.10f) * (float)(N - 2);
            int hix = (int)hgx, hiz = (int)hgz;
            float hu = hgx - (float)hix, hv = hgz - (float)hiz;
            float dx = ss_mix(ss_wave_cell_h(hix + 1, hiz) - ss_wave_cell_h(hix - 1, hiz),
                              ss_wave_cell_h(hix + 1, hiz + 1) - ss_wave_cell_h(hix - 1, hiz + 1), hv) / (2.0f * cell);
            float dz = ss_mix(ss_wave_cell_h(hix, hiz + 1) - ss_wave_cell_h(hix, hiz - 1),
                              ss_wave_cell_h(hix + 1, hiz + 1) - ss_wave_cell_h(hix + 1, hiz - 1), hu) / (2.0f * cell);
            *out_t = thit;
            *out_pos = hp;
            *out_norm = v3_norm(v3(-dx, 1.0f, -dz));
            *out_is_side = 0;
            return 1;
        }
        prev_t = tc;
        prev_diff = diff;
        if (tc >= hi) break;
    }
    return 0;
}

/* ── Revolved Glass Vessel: five analytic meridional pieces ──────────────── */

enum { SS_PC_OUTER = 1, SS_PC_INNER = 2, SS_PC_BASE = 3, SS_PC_FLOOR = 4, SS_PC_RIM = 5 };

/* Candidate piece sets: every piece, or only the pieces that bound the cavity (a ray inside the
 * cavity meets the inner wall, the inner floor or the rim before anything else). */
#define SS_M_ALL 0x3eu
#define SS_M_CAVITY ((1u << SS_PC_INNER) | (1u << SS_PC_FLOOR) | (1u << SS_PC_RIM))

typedef struct {
    float t;
    V3 n;        /* unit outward normal of the glass solid, vessel frame */
    int piece;
} SsVHit;

static inline V3 ss_to_local_pt(V3 p) {
    const SsVessel *v = &g_scene.ves;
    float x = p.x - v->gx, y = p.y - v->gy;
    return v3(v->c * x - v->s * y, v->s * x + v->c * y, p.z);
}
static inline V3 ss_to_local_dir(V3 d) {
    const SsVessel *v = &g_scene.ves;
    return v3(v->c * d.x - v->s * d.y, v->s * d.x + v->c * d.y, d.z);
}
static inline V3 ss_to_world_dir(V3 d) {
    const SsVessel *v = &g_scene.ves;
    return v3(v->c * d.x + v->s * d.y, -v->s * d.x + v->c * d.y, d.z);
}
static inline V3 ss_to_world_pt(V3 p) {
    V3 w = ss_to_world_dir(p);
    return v3(w.x + g_scene.ves.gx, w.y + g_scene.ves.gy, w.z);
}

static void ss_vessel_setup(void) {
    SsVessel *v = &g_scene.ves;
    __builtin_memset(v, 0, sizeof(*v));
    if (g_scene.mode != 1 || g_uniforms[SS_U_SHELL_VISIBLE] < 0.5f) return;

    float rb = g_uniforms[SS_U_SHELL_RBASE], rr = g_uniforms[SS_U_SHELL_RRIM];
    float h = g_uniforms[SS_U_SHELL_HEIGHT];
    float wall = g_uniforms[SS_U_SHELL_WALL], base = g_uniforms[SS_U_SHELL_BASE];
    if (!(rb > 0.05f)) rb = 0.05f;
    if (!(rr > 0.05f)) rr = 0.05f;
    if (!(h > 0.10f)) h = 0.10f;
    if (rb > 4.0f) rb = 4.0f;
    if (rr > 4.0f) rr = 4.0f;
    if (h > 6.0f) h = 6.0f;
    const float rmin = rb < rr ? rb : rr;
    if (!(wall > 0.006f)) wall = 0.006f;
    if (wall > 0.45f * rmin) wall = 0.45f * rmin;
    if (!(base > 0.004f)) base = 0.004f;
    if (base > 0.60f * h) base = 0.60f * h;

    float angle = g_uniforms[SS_U_SHELL_ANGLE], lift = g_uniforms[SS_U_SHELL_LIFTY];
    if (!(angle > -3.2f && angle < 3.2f)) angle = 0.0f;       /* also rejects non-finite input */
    if (!(lift > -4.0f && lift < 4.0f)) lift = 0.0f;
    float c = ss_cos(angle), s = ss_sin(angle);
    const float il = 1.0f / ss_sqrt(c * c + s * s);
    v->c = c * il;
    v->s = s * il;
    v->gx = rb - v->c * rb;
    v->gy = ss_fmax(0.0f, v->s * rb + lift);
    v->rb = rb;
    v->k = (rr - rb) / h;
    v->wall = wall;
    v->base = base;
    v->h = h;
    const float iw = 1.0f / ss_sqrt(1.0f + v->k * v->k);
    v->ca = iw;
    v->sa = v->k * iw;
    v->rho = 0.5f * wall * v->ca;
    v->rc = rr - 0.5f * wall;
    v->y_to = h - v->rho * v->sa;
    v->y_ti = h + v->rho * v->sa;
    v->r_if = rb + v->k * base - wall;
    v->rmax = ss_fmax(rb, v->rc + v->rho) + 0.002f;
    v->ytop = h + v->rho;
    v->seated = (ss_abs(angle) < 1e-4f && v->gy < 1e-4f) ? 1 : 0;
    v->on = 1;

    v->bx0 = 1e9f; v->bx1 = -1e9f; v->by1 = -1e9f; v->bz0 = -v->rmax; v->bz1 = v->rmax;
    for (int k = 0; k < 4; ++k) {
        V3 w = ss_to_world_pt(v3((k & 1) ? v->rmax : -v->rmax, (k & 2) ? v->ytop : 0.0f, 0.0f));
        if (w.x < v->bx0) v->bx0 = w.x;
        if (w.x > v->bx1) v->bx1 = w.x;
        if (w.y > v->by1) v->by1 = w.y;
    }
}

static inline float ss_seg_dist2(float px, float py, float ax, float ay, float bx, float by) {
    float vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
    float t = ss_sat((wx * vx + wy * vy) / (vx * vx + vy * vy + 1e-20f));
    float dx = wx - t * vx, dy = wy - t * vy;
    return dx * dx + dy * dy;
}

/* Exact signed distance to the glass solid in the meridional half-plane (r >= 0, y): negative
 * inside the glass. The audit probes measure every analytic hit against this zero set. */
static float ss_vessel_sdf(const SsVessel *v, float r, float y) {
    const float tox = v->rc + v->rho * v->ca, tix = v->rc - v->rho * v->ca;
    float d2 = ss_seg_dist2(r, y, 0.0f, 0.0f, v->rb, 0.0f);
    d2 = ss_fmin(d2, ss_seg_dist2(r, y, v->rb, 0.0f, tox, v->y_to));
    d2 = ss_fmin(d2, ss_seg_dist2(r, y, tix, v->y_ti, v->r_if, v->base));
    d2 = ss_fmin(d2, ss_seg_dist2(r, y, v->r_if, v->base, 0.0f, v->base));
    const float qx = r - v->rc, qy = y - v->h;
    const float along = qx * v->sa + qy * v->ca;
    const float ql = ss_sqrt(qx * qx + qy * qy);
    if (along >= 0.0f) {
        float dr = ql - v->rho;
        d2 = ss_fmin(d2, dr * dr);
    }
    const float dist = ss_sqrt(d2);
    const float perp = (r - v->rb) * v->ca - y * v->sa;   /* 0 on the outer wall line */
    int inside;
    if (along >= 0.0f) inside = ql < v->rho;
    else if (y < 0.0f) inside = 0;
    else if (y <= v->base) inside = perp < 0.0f;
    else inside = (perp < 0.0f && perp > -2.0f * v->rho);
    return inside ? -dist : dist;
}

/* Nearest crossing of the glass boundary along o + t d for t > tmin (vessel frame, unit d),
 * among the pieces named by `mask`. Walls, base and floor are closed-form (stable quadratic /
 * linear roots); the rim torus is reached by marching its exact distance inside the thin slab
 * that bounds it. */
static int ss_vessel_hit(const SsVessel *v, V3 o, V3 d, float tmin, unsigned mask, SsVHit *out) {
    float best = 1e30f;
    int piece = 0;
    const float dd = d.x * d.x + d.z * d.z;
    const float od = o.x * d.x + o.z * d.z;
    const float oo = o.x * o.x + o.z * o.z;
    {
        /* every piece lies inside the bounding cylinder r <= rmax: rays that miss it miss the glass */
        const float c = oo - v->rmax * v->rmax;
        if (c > 0.0f && (od >= 0.0f || od * od < dd * c)) return 0;
    }
    const float A = dd - v->k * v->k * d.y * d.y;

    for (int pass = 0; pass < 2; ++pass) {
        if (!(mask & (1u << (pass == 0 ? SS_PC_OUTER : SS_PC_INNER)))) continue;
        const float r0 = pass == 0 ? v->rb : v->rb - v->wall;
        const float ylo = (pass == 0 ? 0.0f : v->base) - 1e-6f;
        const float yhi = (pass == 0 ? v->y_to : v->y_ti) + 1e-6f;
        const float rr = r0 + v->k * o.y;
        const float B = 2.0f * (od - v->k * rr * d.y);
        const float C = oo - rr * rr;
        float t0, t1;
        if (ss_abs(A) < 1e-9f) {
            if (ss_abs(B) < 1e-12f) continue;
            t0 = t1 = -C / B;
        } else {
            float disc = B * B - 4.0f * A * C;
            if (disc < 0.0f) continue;
            float sq = ss_sqrt(disc);
            float q = -0.5f * (B + (B >= 0.0f ? sq : -sq));
            t0 = q / A;
            t1 = ss_abs(q) > 1e-20f ? C / q : t0;
        }
        for (int rt = 0; rt < 2; ++rt) {
            float t = rt == 0 ? t0 : t1;
            if (t > tmin && t < best) {
                float y = o.y + t * d.y;
                if (y >= ylo && y <= yhi && r0 + v->k * y > 0.0f) {
                    best = t;
                    piece = pass == 0 ? SS_PC_OUTER : SS_PC_INNER;
                }
            }
        }
    }

    if (ss_abs(d.y) > 1e-9f) {
        const float inv = 1.0f / d.y;
        float t = -o.y * inv;
        if ((mask & (1u << SS_PC_BASE)) && t > tmin && t < best && oo + t * (2.0f * od + t * dd) <= v->rb * v->rb) {
            best = t;
            piece = SS_PC_BASE;
        }
        t = (v->base - o.y) * inv;
        if (t > tmin && t < best && oo + t * (2.0f * od + t * dd) <= v->r_if * v->r_if) {
            best = t;
            piece = SS_PC_FLOOR;
        }
    }

    V3 rim_n = v3(0.0f, 1.0f, 0.0f);
    if (mask & (1u << SS_PC_RIM)) {
        const float ylo = v->h - v->rho - 1e-5f, yhi = v->h + v->rho + 1e-5f;
        float ta = tmin, tb = best < 1e29f ? best : tmin + 8.0f;
        int ok = 1;
        if (ss_abs(d.y) > 1e-9f) {
            const float inv = 1.0f / d.y;
            float s0 = (ylo - o.y) * inv, s1 = (yhi - o.y) * inv;
            if (s0 > s1) { float tmp = s0; s0 = s1; s1 = tmp; }
            if (s0 > ta) ta = s0;
            if (s1 < tb) tb = s1;
        } else if (o.y < ylo || o.y > yhi) {
            ok = 0;
        }
        if (ok && ta < tb) {
            const float r2a = oo + ta * (2.0f * od + ta * dd), r2b = oo + tb * (2.0f * od + tb * dd);
            float rmax2 = r2a > r2b ? r2a : r2b, rmin2 = r2a < r2b ? r2a : r2b;
            if (dd > 1e-12f) {
                const float ts = -od / dd;
                if (ts > ta && ts < tb) {
                    const float r2s = oo + ts * (2.0f * od + ts * dd);
                    if (r2s < rmin2) rmin2 = r2s;
                }
            }
            const float lo = v->rc - v->rho - 1e-4f, hi = v->rc + v->rho + 1e-4f;
            if (rmin2 <= hi * hi && rmax2 >= lo * lo) {
                float t = ta;
                for (int i = 0; i < 40 && t <= tb; ++i) {
                    const float px = o.x + t * d.x, py = o.y + t * d.y, pz = o.z + t * d.z;
                    const float r = ss_sqrt(px * px + pz * pz);
                    const float qx = r - v->rc, qy = py - v->h;
                    const float ql = ss_sqrt(qx * qx + qy * qy);
                    const float ad = ss_abs(ql - v->rho);
                    if (ad < 3e-6f) {
                        if (qx * v->sa + qy * v->ca >= -1e-5f && t > tmin) {
                            const float ir = 1.0f / (r + 1e-12f), iq = 1.0f / (ql + 1e-12f);
                            rim_n = v3(qx * iq * px * ir, qy * iq, qx * iq * pz * ir);
                            best = t;
                            piece = SS_PC_RIM;
                            break;
                        }
                        t += 2e-4f;     /* the buried half of the tube lies inside the wall: keep marching */
                        continue;
                    }
                    t += ad;
                }
            }
        }
    }

    if (!piece) return 0;
    out->t = best;
    out->piece = piece;
    if (piece == SS_PC_BASE) out->n = v3(0.0f, -1.0f, 0.0f);
    else if (piece == SS_PC_FLOOR) out->n = v3(0.0f, 1.0f, 0.0f);
    else if (piece == SS_PC_RIM) out->n = rim_n;
    else {
        const float px = o.x + best * d.x, pz = o.z + best * d.z;
        const float ir = 1.0f / (ss_sqrt(px * px + pz * pz) + 1e-12f);
        out->n = piece == SS_PC_OUTER ? v3(px * ir * v->ca, -v->sa, pz * ir * v->ca)
                                      : v3(-px * ir * v->ca, v->sa, -pz * ir * v->ca);
    }
    return 1;
}

/* ── Contained Liquid: free surface h(x, z), wet wall contact, capillary meniscus ── */

#define SS_MENISCUS_RISE 0.020f
#define SS_MENISCUS_LEN  0.016f

static inline float ss_lattice_bilinear(const float *lat, float x, float z) {
    const int N = SS_SURF_N;
    float gu = (x - g_scene.surf_x0) * g_scene.surf_inv, gv = (z - g_scene.surf_z0) * g_scene.surf_inv;
    const float top = (float)(N - 1) - 1e-3f;
    gu = gu < 0.0f ? 0.0f : (gu > top ? top : gu);
    gv = gv < 0.0f ? 0.0f : (gv > top ? top : gv);
    int ix = (int)gu, iz = (int)gv;
    float fu = gu - (float)ix, fv = gv - (float)iz;
    const float *p = lat + iz * N + ix;
    return ss_mix(ss_mix(p[0], p[1], fu), ss_mix(p[N], p[N + 1], fu), fv);
}

/* Capillary rise against the inner wall, windowed to reach zero value and zero slope six decay
 * lengths from the glass. out[0..1] = outward radial unit direction in world (x, z),
 * out[2] = surface slope along it. */
static inline float ss_meniscus(float x, float y, float z, float out[3]) {
    const SsVessel *v = &g_scene.ves;
    const V3 lp = ss_to_local_pt(v3(x, y, z));
    const float rin = v->rb + v->k * lp.y - v->wall;
    const float r2 = lp.x * lp.x + lp.z * lp.z;
    const float rq = rin - 6.0f * SS_MENISCUS_LEN;
    out[0] = 0.0f; out[1] = 0.0f; out[2] = 0.0f;
    if (rq > 0.0f && r2 < rq * rq) return 0.0f;      /* open water: no capillary rise */
    const float r = ss_sqrt(r2);
    float u = (rin - r) * (1.0f / SS_MENISCUS_LEN);
    if (u >= 6.0f) return 0.0f;
    if (u < 0.0f) u = 0.0f;
    const float e = ss_exp_minus(u);
    const float win = 1.0f - u * (1.0f / 6.0f);
    const float ir = 1.0f / (r + 1e-9f);
    out[0] = v->c * lp.x * ir;
    out[1] = lp.z * ir;
    out[2] = (SS_MENISCUS_RISE / SS_MENISCUS_LEN) * e * win * (win + (1.0f / 3.0f));
    return SS_MENISCUS_RISE * e * win * win;
}

/* Free-surface height at world (x, z): lattice level plus the meniscus */
static inline float ss_surf_height(float x, float z) {
    float h = ss_lattice_bilinear(g_surf_h, x, z);
    float m[3];
    return h + ss_meniscus(x, h, z, m);
}

/* Upward unit normal of the free surface at world point p: C^1 slope of the cubic B-spline
 * through the lattice, the meniscus slope, and three capillary micro-wave octaves, each faded by
 * its own footprint filter (fp = world-space pixel footprint; 0 keeps every octave). */
static V3 ss_surf_normal(V3 p, float fp) {
    const int N = SS_SURF_N;
    float gu = (p.x - g_scene.surf_x0) * g_scene.surf_inv, gv = (p.z - g_scene.surf_z0) * g_scene.surf_inv;
    const float top = (float)(N - 2) - 1e-3f;
    gu = gu < 1.0f ? 1.0f : (gu > top ? top : gu);
    gv = gv < 1.0f ? 1.0f : (gv > top ? top : gv);
    int ix = (int)gu, iz = (int)gv;
    float wx[4], wz[4], dx[4], dz[4];
    ss_bspline_w(gu - (float)ix, wx, dx);
    ss_bspline_w(gv - (float)iz, wz, dz);
    float hx = 0.0f, hz = 0.0f;
    for (int b = 0; b < 4; ++b) {
        const float *row = g_surf_h + (iz - 1 + b) * N + (ix - 1);
        hx += (row[0] * dx[0] + row[1] * dx[1] + row[2] * dx[2] + row[3] * dx[3]) * wz[b];
        hz += (row[0] * wx[0] + row[1] * wx[1] + row[2] * wx[2] + row[3] * wx[3]) * dz[b];
    }
    hx *= g_scene.surf_inv;
    hz *= g_scene.surf_inv;

    float m[3];
    ss_meniscus(p.x, p.y, p.z, m);
    hx += m[0] * m[2];
    hz += m[1] * m[2];

    /* octave: wave vector (cycles per unit), rate (turns / s), relative amplitude, wavelength */
    static const float oct[3][5] = {
        { 11.0f, 7.0f, 0.48f, 1.00f, 0.0767f },
        { -9.0f, 17.0f, 0.63f, 0.55f, 0.0520f },
        { 23.0f, -19.0f, 0.86f, 0.30f, 0.0335f },
    };
    const float agit = ss_lattice_bilinear(g_surf_agit, p.x, p.z);
    const float amp = (0.010f + 0.030f * ss_sat(agit * 0.4f)) * ss_sat(g_uniforms[SS_U_COHERENCE]);
    const float t = g_uniforms[SS_U_TIME];
    for (int i = 0; i < 3; ++i) {
        const float keep = 1.0f - ss_ramp(0.30f * oct[i][4], 0.70f * oct[i][4], fp);
        if (keep <= 0.0f) continue;
        const float sl = amp * oct[i][3] * keep * ss_sin_turns(p.x * oct[i][0] + p.z * oct[i][1] - oct[i][2] * t);
        hx += sl * oct[i][0] * oct[i][4];
        hz += sl * oct[i][1] * oct[i][4];
    }
    return v3_norm(v3(-hx, 1.0f, -hz));
}

/* First crossing of the free surface along world ray o + t d inside (0, t_end], where the sign
 * of y - h(x, z) differs at the two ends: regula falsi with a bisection guard. */
static int ss_surf_cross(V3 o, V3 d, float t_end, float *t_hit) {
    float a = 0.0f, b = t_end;
    if (d.y < -1e-4f) {
        /* a ray descending from above starts its bracket just over the highest surface point */
        const float ts = (g_scene.surf_top - o.y) / d.y;
        if (ts > 0.0f && ts < b) a = ts;
    }
    float fa = (o.y + a * d.y) - ss_surf_height(o.x + a * d.x, o.z + a * d.z);
    float fb = (o.y + b * d.y) - ss_surf_height(o.x + b * d.x, o.z + b * d.z);
    if ((fa > 0.0f) == (fb > 0.0f)) return 0;
    float m = b;
    for (int i = 0; i < 4; ++i) {
        float w = fa / (fa - fb);
        w = w < 0.02f ? 0.02f : (w > 0.98f ? 0.98f : w);
        m = a + (b - a) * w;
        const float fm = (o.y + m * d.y) - ss_surf_height(o.x + m * d.x, o.z + m * d.z);
        if (ss_abs(fm) < 4e-5f) break;
        if ((fm > 0.0f) == (fa > 0.0f)) { a = m; fa = fm; } else { b = m; fb = fm; }
    }
    *t_hit = m;
    return 1;
}

/* Beer-Lambert extinction plus single scattering of the key light along `len` of liquid whose
 * midpoint sits at world height y_mid: in-scatter albedo s / (s + a) per wavelength. */
static inline void ss_liquid_segment(V3 *T, V3 *L, float len, float y_mid) {
    const float s = g_scene.sig_s;
    float depth = g_scene.surf_level - y_mid;
    if (depth < 0.0f) depth = 0.0f;
    const V3 a = g_scene.sig_a, tint = g_scene.pal0;
    const float em = g_uniforms[SS_U_EMISSIVE] > 0.0f ? ss_sat(g_uniforms[SS_U_EMISSIVE]) : 0.0f;
    float st = a.x + s, tr = ss_exp_minus(st * len);
    L->x += T->x * (1.0f - tr) * tint.x * ((s / st) * 0.55f * ss_exp_minus(st * depth * 0.7f) + em * 0.9f);
    T->x *= tr;
    st = a.y + s; tr = ss_exp_minus(st * len);
    L->y += T->y * (1.0f - tr) * tint.y * ((s / st) * 0.55f * ss_exp_minus(st * depth * 0.7f) + em * 0.9f);
    T->y *= tr;
    st = a.z + s; tr = ss_exp_minus(st * len);
    L->z += T->z * (1.0f - tr) * tint.z * ((s / st) * 0.55f * ss_exp_minus(st * depth * 0.7f) + em * 0.9f);
    T->z *= tr;
}

/* ── Free Matter: wave tank (law 2) or the smooth isosurface of the density volume ── */

static V3 ss_shade_matter(V3 eye, V3 ray, float pixel_footprint, float t_max, int *hit) {
    *hit = 0;
    float t_matter = 1e6f, thickness = 0.25f;
    V3 hit_p = v3(0.0f, 0.0f, 0.0f), hit_n = v3(0.0f, 1.0f, 0.0f);
    int is_tank_side = 0, hm;
    if (g_scene.law == 2) {
        hm = ss_trace_wave_tank(eye, ray, &hit_p, &hit_n, &t_matter, &is_tank_side);
        thickness = ss_fmax(0.05f, hit_p.y * 1.15f);
    } else {
        hm = ss_trace_isosurface(eye, ray, t_max, &t_matter, &hit_p, &thickness);
        if (hm) hit_n = ss_sample_vol_normal(hit_p);
    }
    if (!hm || t_matter >= t_max) return v3(0.0f, 0.0f, 0.0f);
    *hit = 1;

    const V3 pal0 = g_scene.pal0, pal1 = g_scene.pal1;
    const float ior = g_scene.n_liq;
    const float metallic = ss_sat(g_uniforms[SS_U_METALLIC]);
    const float emissive = ss_sat(g_uniforms[SS_U_EMISSIVE]);
    const float coh = ss_sat(g_uniforms[SS_U_COHERENCE]);
    const float t = g_uniforms[SS_U_TIME];
    const float spd = g_scene.law == 2 ? 0.35f : ss_sample_vol_spd(hit_p) / ss_fmax(0.2f, ss_sample_vol_rho(hit_p));

    /* Footprint-filtered capillary micro-wave closure: three octaves, each with its own filter */
    const float fp = pixel_footprint * t_matter;
    if (!is_tank_side && metallic < 0.7f) {
        const float cap = (0.012f + 0.032f * ss_sat(spd * 0.4f)) * coh;
        float ax = 0.0f, az = 0.0f;
        float keep = 1.0f - ss_ramp(0.023f, 0.054f, fp);
        if (keep > 0.0f) {
            float a = keep * ss_sin_turns(hit_p.x * 11.0f + hit_p.z * 7.0f - 0.48f * t);
            ax += a * 0.84f; az += a * 0.54f;
        }
        keep = 1.0f - ss_ramp(0.016f, 0.036f, fp);
        if (keep > 0.0f) {
            float b = 0.55f * keep * ss_sin_turns(hit_p.z * 17.0f - hit_p.x * 9.0f + 0.63f * t);
            ax -= b * 0.47f; az += b * 0.88f;
        }
        keep = 1.0f - ss_ramp(0.010f, 0.023f, fp);
        if (keep > 0.0f) {
            float c = 0.30f * keep * ss_sin_turns(hit_p.x * 23.0f - hit_p.z * 19.0f - 0.86f * t);
            ax += c * 0.77f; az -= c * 0.64f;
        }
        hit_n = v3_norm(v3(hit_n.x + cap * ax, hit_n.y, hit_n.z + cap * az));
    }
    if (v3_dot(hit_n, ray) > 0.0f) hit_n = v3_mul(hit_n, -1.0f);

    const float cos_v = ss_sat(-v3_dot(hit_n, ray));
    const float F_diel = ss_fresnel_dielectric(cos_v, ior);
    const float F = ss_mix(F_diel, 0.78f + 0.22f * F_diel, metallic);

    const float rough = ss_sat(g_uniforms[SS_U_ROUGHNESS] + (1.0f - coh) * 0.16f);
    V3 env = ss_studio_environment(v3_mirror(ray, hit_n), rough, 1.0f);
    env = ss_film_tint(env, cos_v, 2.2f + 2.6f * (hit_p.y + 0.6f * hit_p.x), g_scene.irid);
    /* Conductors tint their specular reflection by the base albedo */
    V3 refl_col = v3(env.x * ss_mix(1.0f, pal0.x, metallic), env.y * ss_mix(1.0f, pal0.y, metallic),
                     env.z * ss_mix(1.0f, pal0.z, metallic));

    /* Refracted interior ray with Cauchy R / B spread for high-index media */
    const float disp = g_uniforms[SS_U_DISPERSION] + (ior > 1.58f ? (ior - 1.58f) * 0.06f : 0.0f);
    const V3 tr_g = v3_refract(ray, hit_n, 1.0f / ior);
    const V3 exit_p = v3_add(hit_p, v3_mul(tr_g, thickness));
    int on;
    V3 behind = ss_studio_floor(exit_p, tr_g, &on);
    if (tr_g.y > -0.02f) behind = v3_add(behind, v3_mul(ss_studio_environment(tr_g, rough + 0.08f, 1.0f), 0.38f));
    if (disp > 0.002f && metallic < 0.3f) {
        V3 br = ss_studio_floor(exit_p, v3_refract(ray, hit_n, 1.0f / ss_fmax(1.05f, ior - disp)), &on);
        V3 bb = ss_studio_floor(exit_p, v3_refract(ray, hit_n, 1.0f / (ior + disp)), &on);
        behind = v3(br.x, behind.y, bb.z);
    }

    /* Beer-Lambert extinction and single scattering with albedo s / (s + a) per wavelength */
    V3 Tm = v3(1.0f, 1.0f, 1.0f), body = v3(0.0f, 0.0f, 0.0f);
    {
        const float s = g_scene.sig_s;
        const V3 a = g_scene.sig_a;
        float st = a.x + s, tr = ss_exp_minus(st * thickness);
        body.x = (s / st) * (1.0f - tr) * 0.8f * pal0.x; Tm.x = tr;
        st = a.y + s; tr = ss_exp_minus(st * thickness);
        body.y = (s / st) * (1.0f - tr) * 0.8f * pal0.y; Tm.y = tr;
        st = a.z + s; tr = ss_exp_minus(st * thickness);
        body.z = (s / st) * (1.0f - tr) * 0.8f * pal0.z; Tm.z = tr;
    }
    body = v3(behind.x * Tm.x + body.x, behind.y * Tm.y + body.y, behind.z * Tm.z + body.z);
    body = v3_mul(body, 1.0f - metallic * 0.92f);

    V3 color = v3_mix(body, refl_col, F);
    if (is_tank_side) {
        /* Crisp waterline along the vertical tank pane */
        float edge = ss_peak(hit_p.y - 0.34f, 0.008f);
        color = v3_mix(color, v3(0.55f, 0.86f, 0.88f), edge * 0.62f);
    } else {
        /* Subsurface crest glow and controlled emissive radiance */
        float crest = ss_sat(spd * 0.28f + (1.0f - cos_v) * 0.25f);
        color = v3_add(color, v3_mul(pal0, (0.008f + 0.045f * crest) * (1.0f - metallic)));
        if (emissive > 0.01f) {
            float em = emissive * (0.45f + 0.75f * ss_sat(spd * 0.4f) + 0.35f * (1.0f - cos_v));
            color = v3_add(color, v3_mul(v3_mix(pal0, pal1, 0.38f), em));
        }
    }
    return color;
}

/* Radiance carried by a ray that has left the vessel into open air */
static V3 ss_shade_exit(V3 o, V3 d, float fp) {
    if (g_scene.has_volume || g_scene.law == 2) {
        int hm;
        V3 mc = ss_shade_matter(o, d, fp, 1e6f, &hm);
        if (hm) return mc;
    }
    int on;
    V3 c = ss_studio_floor(o, d, &on);
    if (on || d.y < 0.0f) return c;            /* below the horizon beyond the plinth: the void */
    return ss_studio_environment(d, 0.03f, 0.35f);
}

/* ── Interface Walk: air / soda-lime glass / interior medium, both ways ──────
 * Follows the transmitted path through every interface it meets (outer wall, inner wall, free
 * surface, floor, base, rim) with exact Snell refraction and unpolarized Fresnel weights; total
 * internal reflection continues inside the medium. Camera mode adds the Fresnel-weighted studio
 * reflection at each interface and the liquid's extinction / single scattering; photon mode
 * carries flux only and reports where the path lands. */

typedef struct {
    V3 L, T;
    V3 p, d;          /* photon: world exit point and direction */
    V3 d_in, n_in;    /* photon: vessel-frame incoming direction and facing normal of the last refraction into air */
    float n_from;     /* photon: index on the incoming side of that refraction (0 = none) */
    int landed;       /* photon: 0 lost, 1 leaves downward through air, 2 lands through the seated base */
} SsWalk;

#define SS_WALK_EVENTS 10

static void ss_walk(V3 o, V3 d, SsVHit h, int photon, float fp, SsWalk *w) {
    const SsVessel *v = &g_scene.ves;
    const int liq = g_scene.liquid_on;
    const float n_liq = g_scene.n_liq;
    const int metal = g_uniforms[SS_U_METALLIC] > 0.5f ? 1 : 0;
    V3 T = v3(1.0f, 1.0f, 1.0f), L = v3(0.0f, 0.0f, 0.0f);
    int in_glass = 0, in_liq = 0, have = 1;
    w->landed = 0;
    w->n_from = 0.0f;
    w->L = L;
    w->T = T;

    for (int ev = 0; ev < SS_WALK_EVENTS; ++ev) {
        /* A. free surface ahead of the next glass event (or on the way out through the mouth) */
        if (liq && !in_glass) {
            int need = 0;
            float t_end = 0.0f;
            if (have) {
                if (v3_dot(d, h.n) < 0.0f && (h.piece == SS_PC_INNER || h.piece == SS_PC_FLOOR || h.piece == SS_PC_RIM)) {
                    V3 hw = ss_to_world_pt(v3_add(o, v3_mul(d, h.t)));
                    int wet = hw.y < ss_surf_height(hw.x, hw.z) ? 1 : 0;
                    if (wet != in_liq) { need = 1; t_end = h.t; }
                } else {
                    in_liq = 0;
                }
            } else if (in_liq) {
                need = 2;
            }
            if (need) {
                const V3 ow = ss_to_world_pt(o), dw = ss_to_world_dir(d);
                if (need == 2) t_end = dw.y > 1e-3f ? (v->by1 + 0.05f - ow.y) / dw.y : 3.0f;
                float ts;
                if (ss_surf_cross(ow, dw, t_end, &ts)) {
                    const V3 sp = v3_add(ow, v3_mul(dw, ts));
                    if (in_liq) ss_liquid_segment(&T, &L, ts, ow.y + 0.5f * ts * dw.y);
                    V3 nf = ss_surf_normal(sp, fp * g_scene.cam_dist);
                    if (in_liq) nf = v3_mul(nf, -1.0f);
                    float cos_i = -v3_dot(dw, nf);
                    if (cos_i < 0.0f) { nf = v3_mul(nf, -1.0f); cos_i = -cos_i; }
                    if (!in_liq && metal) {
                        /* liquid metal: an opaque mirror tinted by the base albedo */
                        if (!photon) {
                            V3 e = ss_studio_environment(v3_mirror(dw, nf), 0.12f, 1.0f);
                            L = v3_add(L, v3(T.x * e.x * g_scene.pal0.x * 0.9f, T.y * e.y * g_scene.pal0.y * 0.9f, T.z * e.z * g_scene.pal0.z * 0.9f));
                        }
                        w->L = L;
                        return;
                    }
                    const float n1 = in_liq ? n_liq : 1.0f, n2 = in_liq ? 1.0f : n_liq;
                    const float eta = n1 / n2;
                    const float k = 1.0f - eta * eta * (1.0f - cos_i * cos_i);
                    V3 nd;
                    if (k <= 1e-6f) {
                        nd = v3_mirror(dw, nf);                 /* total internal reflection under the surface */
                    } else {
                        const float F = ss_fresnel_dielectric(cos_i, n2 / n1);
                        if (!photon && !in_liq) {
                            V3 e = ss_studio_environment(v3_mirror(dw, nf), 0.012f, 1.0f);
                            e = ss_film_tint(e, cos_i, 2.4f + 6.0f * (sp.x - sp.z), g_scene.irid);
                            L = v3_add(L, v3(T.x * e.x * F, T.y * e.y * F, T.z * e.z * F));
                        }
                        T = v3_mul(T, 1.0f - F);
                        nd = v3_add(v3_mul(dw, eta), v3_mul(nf, eta * cos_i - ss_sqrt(k)));
                        in_liq = !in_liq;
                    }
                    o = ss_to_local_pt(sp);
                    d = v3_norm(ss_to_local_dir(nd));
                    have = ss_vessel_hit(v, o, d, 1e-4f, SS_M_CAVITY, &h);
                    continue;
                }
                in_liq = (need == 1) ? !in_liq : 0;        /* unresolved bracket: adopt the far-end medium */
            }
        }
        if (!have) break;

        /* B. glass boundary */
        const V3 p = v3_add(o, v3_mul(d, h.t));
        const int entering = v3_dot(d, h.n) < 0.0f;
        const V3 n = entering ? h.n : v3_mul(h.n, -1.0f);
        float n1, n2;
        int wet = 0;
        if (entering) {
            if (in_liq) ss_liquid_segment(&T, &L, h.t, 0.5f * (ss_to_world_pt(o).y + ss_to_world_pt(p).y));
            n1 = in_liq ? n_liq : 1.0f;
            n2 = SS_N_GLASS;
        } else {
            /* soda-lime body absorption: the long paths (base, rim, light-piped wall) turn green-cyan */
            T.x *= ss_exp_minus(0.90f * h.t);
            T.y *= ss_exp_minus(0.22f * h.t);
            T.z *= ss_exp_minus(0.40f * h.t);
            if (h.piece == SS_PC_BASE && v->seated) {
                /* optical contact with the plinth under the seated base */
                const V3 pw = ss_to_world_pt(p);
                if (photon) { w->landed = 2; w->p = pw; w->T = T; return; }
                const float r = ss_sqrt(pw.x * pw.x + pw.z * pw.z);
                if (r < SS_FLOOR_R) {
                    V3 c = v3_mul(ss_plinth_radiance(pw.x, pw.z, r), ss_ramp(1.95f, 0.48f, r));
                    L = v3_add(L, v3(T.x * c.x, T.y * c.y, T.z * c.z));
                }
                w->L = L;
                return;
            }
            if (liq && (h.piece == SS_PC_INNER || h.piece == SS_PC_FLOOR)) {
                const V3 pw = ss_to_world_pt(p);
                wet = pw.y < ss_surf_height(pw.x, pw.z) ? 1 : 0;
            }
            if (wet && metal) {
                if (!photon) {
                    V3 e = ss_studio_environment(ss_to_world_dir(v3_mirror(d, n)), 0.03f, 1.0f);
                    L = v3_add(L, v3(T.x * e.x * g_scene.pal0.x * 0.85f, T.y * e.y * g_scene.pal0.y * 0.85f, T.z * e.z * g_scene.pal0.z * 0.85f));
                }
                w->L = L;
                return;
            }
            n1 = SS_N_GLASS;
            n2 = wet ? n_liq : 1.0f;
        }
        const float cos_i = ss_fmax(0.0f, -v3_dot(d, n));
        const float eta = n1 / n2;
        const float k = 1.0f - eta * eta * (1.0f - cos_i * cos_i);
        unsigned next = SS_M_ALL;
        if (k <= 1e-6f) {
            d = v3_mirror(d, n);                            /* total internal reflection */
            if (entering) next = SS_M_CAVITY;               /* dense liquid against glass: back into the cavity */
        } else {
            const float F = ss_fresnel_dielectric(cos_i, n2 / n1);
            if (!photon) {
                const float tm = ss_fmax(T.x, ss_fmax(T.y, T.z));
                if (F * tm > 0.004f) {
                    /* air -> glass reflections leave into the studio; the other branches stay in the
                     * vessel and reach the eye attenuated */
                    const float kr = (entering && n1 == 1.0f) ? F : 0.55f * F;
                    /* grazing reflections compress the studio panels below a pixel: widen their edges */
                    const float gz = 1.0f - cos_i;
                    V3 e = ss_studio_environment(ss_to_world_dir(v3_mirror(d, n)), 0.02f + 0.16f * gz * gz, 1.0f);
                    L = v3_add(L, v3(T.x * e.x * kr, T.y * e.y * kr, T.z * e.z * kr));
                }
            }
            T = v3_mul(T, 1.0f - F);
            if (!entering && !wet) { w->d_in = d; w->n_in = n; w->n_from = n1; }
            d = v3_norm(v3_add(v3_mul(d, eta), v3_mul(n, eta * cos_i - ss_sqrt(k))));
            in_glass = entering;
            if (!entering) {
                in_liq = wet;
                /* out through the convex outer hull: nothing ahead; into the cavity: its own pieces */
                if (h.piece == SS_PC_OUTER || h.piece == SS_PC_BASE) next = 0u;
                else if (h.piece != SS_PC_RIM) next = SS_M_CAVITY;
            }
        }
        o = p;
        have = next ? ss_vessel_hit(v, o, d, 1e-4f, next, &h) : 0;

        /* free matter standing in the dry cavity, seen through the wall */
        if (!photon && have && !in_glass && !in_liq && (g_scene.has_volume || g_scene.law == 2)) {
            int hm;
            V3 mc = ss_shade_matter(ss_to_world_pt(o), ss_to_world_dir(d), fp, h.t, &hm);
            if (hm) {
                w->L = v3_add(L, v3(T.x * mc.x, T.y * mc.y, T.z * mc.z));
                return;
            }
        }
    }

    if (photon) {
        if (!have && !in_glass && !in_liq) {
            const V3 dw = ss_to_world_dir(d);
            if (dw.y < -0.02f) { w->landed = 1; w->p = ss_to_world_pt(o); w->d = dw; w->T = T; }
        }
        return;
    }
    if (have || in_glass || in_liq) {
        /* event budget spent inside the vessel: dim interior estimate */
        L = v3_add(L, v3(T.x * 0.018f, T.y * 0.026f, T.z * 0.030f));
    } else {
        V3 c = ss_shade_exit(ss_to_world_pt(o), ss_to_world_dir(d), fp);
        L = v3_add(L, v3(T.x * c.x, T.y * c.y, T.z * c.z));
    }
    w->L = L;
    w->T = T;
}

/* ── Circular Optical Aperture ──────────────────────────────────────────────
 * One screen-space window shared by every radiance path (and by the feedback return of the
 * optical loop): weight 1 inside rho <= SS_AP_FLAT, smootherstep in rho^2 down to exactly 0 at
 * rho = 1, where rho is the distance from the frame centre in units of the inscribed radius
 * minus one pixel. Every pixel with rho >= 1 is #000000, so the lit field never meets a frame
 * edge and no rectangular cut-off exists anywhere. */

#define SS_AP_FLAT 0.70f
#define SS_AP_INV_BAND (1.0f / (1.0f - SS_AP_FLAT * SS_AP_FLAT))

static inline float ss_aperture_weight(float dx, float dy) {
    float s = (1.0f - (dx * dx + dy * dy) * g_scene.ap_inv_r2) * SS_AP_INV_BAND;
    s = s < 0.0f ? 0.0f : (s > 1.0f ? 1.0f : s);
    return s * s * s * (s * (6.0f * s - 15.0f) + 10.0f);
}

/* Pixel interval [*x0, *x1) of scanline y lying strictly inside the aperture (empty when the
 * scanline misses it). */
static inline void ss_aperture_chord(uint32_t y, int *x0, int *x1) {
    float dy = ((float)y + 0.5f) - g_scene.ap_cy;
    float h2 = g_scene.ap_r2 - dy * dy;
    if (h2 <= 0.0f) { *x0 = 0; *x1 = 0; return; }
    float half = ss_sqrt(h2);
    int a = ss_ifloor(g_scene.ap_cx - half - 0.5f);
    int b = ss_ifloor(g_scene.ap_cx + half - 0.5f) + 2;
    if (a < 0) a = 0;
    if (b > (int)g_scene.width) b = (int)g_scene.width;
    *x0 = a; *x1 = b > a ? b : a;
}

/* ── Scanline Activity Structure: plinth table, photon-lit rectangle, object rectangle ── */

typedef struct { float x0, y0, x1, y1; int behind; } SsRectAcc;

static void ss_rect_add(SsRectAcc *r, V3 p) {
    float sx, sy, sz;
    ss_project_to_pixel(p, &sx, &sy, &sz);
    if (sz <= 0.20f) r->behind = 1;
    if (sx < r->x0) r->x0 = sx;
    if (sx > r->x1) r->x1 = sx;
    if (sy < r->y0) r->y0 = sy;
    if (sy > r->y1) r->y1 = sy;
}

static void ss_rect_add_box(SsRectAcc *r, V3 lo, V3 hi) {
    for (int c = 0; c < 8; ++c) {
        ss_rect_add(r, v3((c & 1) ? hi.x : lo.x, (c & 2) ? hi.y : lo.y, (c & 4) ? hi.z : lo.z));
    }
}

static void ss_build_structure(void) {
    const int w = (int)g_scene.width, h = (int)g_scene.height;
    const SsVessel *v = &g_scene.ves;

    /* 1. Plinth luminance table over r^2: vignette x key pool x contact occlusion (radial) */
    g_scene.lut_scale = (float)(SS_LUT_N - 1) / (SS_FLOOR_R * SS_FLOOR_R);
    for (int i = 0; i <= SS_LUT_N; ++i) {
        float r = ss_sqrt((float)i / g_scene.lut_scale);
        const float pool = (i >= SS_LUT_N - 1) ? 0.0f : ss_ramp(1.95f, 0.48f, r) * ss_floor_key(r);
        g_lut[i] = pool * (1.0f - ss_floor_ao(r));
        g_lut_e[i] = pool * SS_CAUSTIC_EXPOSURE;
    }
    g_lut[SS_LUT_N + 1] = 0.0f;
    g_lut_e[SS_LUT_N + 1] = 0.0f;

    /* 2. Photon-lit plinth rectangle (world x, z) from the map's dirty bounds */
    g_scene.has_detail = 0;
    if (g_caus_ix1 >= g_caus_ix0 && g_caus_iz1 >= g_caus_iz0) {
        const float cell = 1.0f / g_scene.caust_scale;
        g_scene.det_x0 = g_scene.caust_min_x + (float)(g_caus_ix0 - 1) * cell;
        g_scene.det_x1 = g_scene.caust_min_x + (float)(g_caus_ix1 + 1) * cell;
        g_scene.det_z0 = g_scene.caust_min_z + (float)(g_caus_iz0 - 1) * cell;
        g_scene.det_z1 = g_scene.caust_min_z + (float)(g_caus_iz1 + 1) * cell;
        g_scene.has_detail = 1;

        /* coarse occupancy: a block is marked when any cell of its 4x4 footprint or one-cell halo holds light or shadow */
        __builtin_memset(g_caus_occ, 0, sizeof(g_caus_occ));
        const int N = SS_OPT_CAUSTIC_N;
        for (int z = g_caus_iz0; z <= g_caus_iz1; ++z) {
            for (int x = g_caus_ix0; x <= g_caus_ix1; ++x) {
                const float *c = g_caustic + (z * N + x) * 4;
                if (c[0] + c[1] + c[2] + c[3] <= 0.0f) continue;
                const int bx = x >> 2, bz = z >> 2;
                const int bx0 = ((x & 3) == 0 && bx > 0) ? bx - 1 : bx, bx1 = ((x & 3) == 3 && bx < SS_OCC_N - 1) ? bx + 1 : bx;
                const int bz0 = ((z & 3) == 0 && bz > 0) ? bz - 1 : bz, bz1 = ((z & 3) == 3 && bz < SS_OCC_N - 1) ? bz + 1 : bz;
                for (int b = bz0; b <= bz1; ++b) for (int a = bx0; a <= bx1; ++a) g_caus_occ[b * SS_OCC_N + a] = 1;
            }
        }
    }

    /* 3. Object rectangle: everything standing above the plinth, plus the vessel's satin mirror image */
    SsRectAcc acc = { 1e9f, 1e9f, -1e9f, -1e9f, 0 };
    int any = 0;
    if (g_scene.mode == 0) {
        ss_rect_add_box(&acc, v3(-0.80f, 0.04f, -0.80f), v3(0.80f, 0.72f, 0.80f));
        any = 1;
    } else {
        if (g_scene.has_volume) { ss_rect_add_box(&acc, g_scene.bmin, g_scene.bmax); any = 1; }
        if (g_scene.law == 2) { ss_rect_add_box(&acc, v3(-1.05f, 0.0f, -1.05f), v3(1.05f, 0.85f, 1.05f)); any = 1; }
        if (v->on) {
            ss_rect_add_box(&acc, v3(v->bx0 - 0.01f, -0.02f, v->bz0 - 0.01f),
                            v3(v->bx1 + 0.01f, v->by1 + 0.01f, v->bz1 + 0.01f));
            any = 1;
        }
    }
    g_scene.has_mir = 0;
    if (g_scene.mode == 1 && v->on && v->seated) {
        SsRectAcc mir = { 1e9f, 1e9f, -1e9f, -1e9f, 0 };
        ss_rect_add_box(&mir, v3(v->bx0 - 0.01f, -0.62f, v->bz0 - 0.01f), v3(v->bx1 + 0.01f, 0.0f, v->bz1 + 0.01f));
        if (!mir.behind) {
            int x0 = ss_ifloor(mir.x0) - 2, y0 = ss_ifloor(mir.y0) - 2;
            int x1 = ss_ifloor(mir.x1) + 3, y1 = ss_ifloor(mir.y1) + 3;
            g_scene.mir_x0 = x0 < 0 ? 0 : (x0 > w ? w : x0);
            g_scene.mir_y0 = y0 < 0 ? 0 : (y0 > h ? h : y0);
            g_scene.mir_x1 = x1 < 0 ? 0 : (x1 > w ? w : x1);
            g_scene.mir_y1 = y1 < 0 ? 0 : (y1 > h ? h : y1);
            g_scene.has_mir = (g_scene.mir_x1 > g_scene.mir_x0 && g_scene.mir_y1 > g_scene.mir_y0) ? 1 : 0;
        }
    }
    g_scene.straight = ((g_scene.mode == 1 && g_uniforms[SS_U_HORIZON_RAD] > 0.01f) || g_scene.mode == 2) ? 0 : 1;
    g_scene.has_obj = any;
    if (any) {
        if (acc.behind || !g_scene.straight) {
            g_scene.obj_x0 = 0; g_scene.obj_y0 = 0; g_scene.obj_x1 = w; g_scene.obj_y1 = h;
        } else {
            int x0 = ss_ifloor(acc.x0) - 3, y0 = ss_ifloor(acc.y0) - 3;
            int x1 = ss_ifloor(acc.x1) + 4, y1 = ss_ifloor(acc.y1) + 4;
            g_scene.obj_x0 = x0 < 0 ? 0 : (x0 > w ? w : x0);
            g_scene.obj_y0 = y0 < 0 ? 0 : (y0 > h ? h : y0);
            g_scene.obj_x1 = x1 < 0 ? 0 : (x1 > w ? w : x1);
            g_scene.obj_y1 = y1 < 0 ? 0 : (y1 > h ? h : y1);
        }
    }
    if (!g_scene.straight) {
        g_scene.has_obj = 1;
        g_scene.obj_x0 = 0; g_scene.obj_y0 = 0; g_scene.obj_x1 = w; g_scene.obj_y1 = h;
    }

    /* 4. Conservative active rectangle: plinth disc outline + object rectangle */
    SsRectAcc fl = { 1e9f, 1e9f, -1e9f, -1e9f, 0 };
    for (int i = 0; i < 48; ++i) {
        float a = (float)i * (1.0f / 48.0f);
        ss_rect_add(&fl, v3(SS_FLOOR_R * ss_cos(a * SS_TWO_PI), 0.0f, SS_FLOOR_R * ss_sin(a * SS_TWO_PI)));
    }
    if (fl.behind) {
        g_scene.act_x0 = 0; g_scene.act_y0 = 0; g_scene.act_x1 = (uint32_t)w; g_scene.act_y1 = (uint32_t)h;
    } else {
        int x0 = ss_ifloor(fl.x0) - 2, y0 = ss_ifloor(fl.y0) - 2;
        int x1 = ss_ifloor(fl.x1) + 3, y1 = ss_ifloor(fl.y1) + 3;
        if (g_scene.has_obj) {
            if (g_scene.obj_x0 < x0) x0 = g_scene.obj_x0;
            if (g_scene.obj_y0 < y0) y0 = g_scene.obj_y0;
            if (g_scene.obj_x1 > x1) x1 = g_scene.obj_x1;
            if (g_scene.obj_y1 > y1) y1 = g_scene.obj_y1;
        }
        g_scene.act_x0 = (uint32_t)(x0 < 0 ? 0 : (x0 > w ? w : x0));
        g_scene.act_y0 = (uint32_t)(y0 < 0 ? 0 : (y0 > h ? h : y0));
        g_scene.act_x1 = (uint32_t)(x1 < 0 ? 0 : (x1 > w ? w : x1));
        g_scene.act_y1 = (uint32_t)(y1 < 0 ? 0 : (y1 > h ? h : y1));
    }

    /* 5. The active rectangle never leaves the aperture's bounding square */
    {
        float rad = ss_sqrt(g_scene.ap_r2);
        int ax0 = ss_ifloor(g_scene.ap_cx - rad), ax1 = ss_ifloor(g_scene.ap_cx + rad) + 1;
        int ay0 = ss_ifloor(g_scene.ap_cy - rad), ay1 = ss_ifloor(g_scene.ap_cy + rad) + 1;
        if (ax0 < 0) ax0 = 0;
        if (ay0 < 0) ay0 = 0;
        if (ax1 > w) ax1 = w;
        if (ay1 > h) ay1 = h;
        if ((int)g_scene.act_x0 < ax0) g_scene.act_x0 = (uint32_t)ax0;
        if ((int)g_scene.act_y0 < ay0) g_scene.act_y0 = (uint32_t)ay0;
        if ((int)g_scene.act_x1 > ax1) g_scene.act_x1 = (uint32_t)ax1;
        if ((int)g_scene.act_y1 > ay1) g_scene.act_y1 = (uint32_t)ay1;
        if (g_scene.act_x1 < g_scene.act_x0) g_scene.act_x1 = g_scene.act_x0;
        if (g_scene.act_y1 < g_scene.act_y0) g_scene.act_y1 = g_scene.act_y0;
    }
}

/* Separable [0.22, 0.56, 0.22] aperture blur over the map's dirty bounds (interior taps keep the
 * deposited flux) */
static void ss_blur_map_once(void) {
    const int N = SS_OPT_CAUSTIC_N;
    if (g_caus_ix1 < g_caus_ix0 || g_caus_iz1 < g_caus_iz0) return;
    int x0 = g_caus_ix0 - 1, x1 = g_caus_ix1 + 1, z0 = g_caus_iz0 - 1, z1 = g_caus_iz1 + 1;
    if (x0 < 1) x0 = 1;
    if (z0 < 1) z0 = 1;
    if (x1 > N - 2) x1 = N - 2;
    if (z1 > N - 2) z1 = N - 2;
    for (int ch = 0; ch < 4; ++ch) {
        for (int z = z0; z <= z1; ++z) {
            float *row = g_caustic + z * N * 4 + ch;
            float prev = row[(x0 - 1) * 4];
            for (int x = x0; x <= x1; ++x) {
                float cur = row[x * 4];
                row[x * 4] = 0.22f * (prev + row[(x + 1) * 4]) + 0.56f * cur;
                prev = cur;
            }
        }
        for (int x = x0; x <= x1; ++x) {
            float *col = g_caustic + x * 4 + ch;
            float prev = col[(z0 - 1) * N * 4];
            for (int z = z0; z <= z1; ++z) {
                float cur = col[z * N * 4];
                col[z * N * 4] = 0.22f * (prev + col[(z + 1) * N * 4]) + 0.56f * cur;
                prev = cur;
            }
        }
    }
    g_caus_ix0 = x0; g_caus_ix1 = x1; g_caus_iz0 = z0; g_caus_iz1 = z1;
}

static void ss_blur_map(void) {
    ss_blur_map_once();
    if (g_scene.ves.on) ss_blur_map_once();    /* sparse vessel photons take a second pass */
}

/* Contained liquid: parcels inside the vessel cavity become one free surface h(x, z). Each lattice
 * column takes the upper envelope of the parcel caps around it (low sampling noise: it reads the
 * topmost parcels only), bounded by the kernel-moment estimate of the column top (a uniformly
 * filled column has y_top = mean + sqrt(3) sigma), which keeps a lone airborne parcel from
 * lifting the surface. The surface follows the fill level, sloshes with the parcels, and
 * meets the inner wall everywhere (wet contact). */
static void ss_build_liquid(uint32_t count) {
    const SsVessel *v = &g_scene.ves;
    const int N = SS_SURF_N;
    g_scene.liquid_on = 0;
    g_scene.liq_columns = 0;
    __builtin_memset(g_contained, 0, sizeof(g_contained));
    if (!v->on || g_scene.law != 1 || count < 8u) return;

    const float hx = 0.5f * (v->bx1 - v->bx0), hz = 0.5f * (v->bz1 - v->bz0);
    const float half = (hx > hz ? hx : hz) + 0.04f;
    g_scene.surf_x0 = 0.5f * (v->bx0 + v->bx1) - half;
    g_scene.surf_z0 = 0.5f * (v->bz0 + v->bz1) - half;
    g_scene.surf_inv = (float)(N - 1) / (2.0f * half);
    __builtin_memset(g_stage.surf.m, 0, sizeof(g_stage.surf.m));
    for (int i = 0; i < SS_SURF_CELLS; ++i) g_surf_h[i] = -1e9f;

    const float rk = 2.6f;                           /* splat kernel radius in cells; the moment blur below widens it */
    const float inv_rk2 = 1.0f / (rk * rk);
    uint32_t nc = 0;
    for (uint32_t i = 0; i < count; ++i) {
        const float *e = g_entities + i * 6u;
        const float reach = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
        if (!(reach < 1e4f)) continue;                 /* far-flung or non-finite parcel: left to no surface */
        const V3 lp = ss_to_local_pt(v3(e[0], e[1], e[2]));
        const float rin = v->rb + v->k * lp.y - v->wall + 0.012f;
        if (lp.y < v->base - 0.03f || lp.y > v->h + 0.05f || rin <= 0.0f || lp.x * lp.x + lp.z * lp.z > rin * rin) continue;
        g_contained[i] = 1;
        ++nc;
        const float gu = (e[0] - g_scene.surf_x0) * g_scene.surf_inv, gv = (e[2] - g_scene.surf_z0) * g_scene.surf_inv;
        int x0 = ss_ifloor(gu - rk) + 1, x1 = ss_ifloor(gu + rk);
        int z0 = ss_ifloor(gv - rk) + 1, z1 = ss_ifloor(gv + rk);
        if (x0 < 0) x0 = 0;
        if (z0 < 0) z0 = 0;
        if (x1 > N - 1) x1 = N - 1;
        if (z1 > N - 1) z1 = N - 1;
        const float spd = ss_sqrt(e[3] * e[3] + e[4] * e[4] + e[5] * e[5]);
        const float y = e[1];
        for (int z = z0; z <= z1; ++z) {
            const float dz = (float)z - gv;
            const float qz = dz * dz * inv_rk2;
            if (qz >= 1.0f) continue;
            for (int x = x0; x <= x1; ++x) {
                const float dx = (float)x - gu;
                const float q = 1.0f - (qz + dx * dx * inv_rk2);
                if (q <= 0.0f) continue;
                const float wgt = q * q;
                float *m = g_stage.surf.m + (z * N + x) * 4;
                const float cap = y + 0.012f * q;          /* parcel cap: half a parcel spacing at its centre */
                if (cap > g_surf_h[z * N + x]) g_surf_h[z * N + x] = cap;
                m[0] += wgt;
                m[1] += wgt * y;
                m[2] += wgt * y * y;
                m[3] += wgt * spd;
            }
        }
    }
    if (nc < 8u) {
        __builtin_memset(g_contained, 0, sizeof(g_contained));
        return;
    }

    /* Four separable binomial passes over the moment sums: the same statistics under a wider,
     * near-Gaussian kernel (sigma about 0.05 world units) at a fraction of the splat cost */
    for (int pass = 0; pass < 4; ++pass) {
        for (int z = 0; z < N; ++z) {
            float *row = g_stage.surf.m + z * N * 4;
            float p0 = row[0], p1 = row[1], p2 = row[2], p3 = row[3];
            for (int x = 0; x < N; ++x) {
                float *m = row + x * 4;
                const float *nx = x < N - 1 ? m + 4 : m;
                const float c0 = m[0], c1 = m[1], c2 = m[2], c3 = m[3];
                m[0] = 0.25f * (p0 + nx[0]) + 0.5f * c0;
                m[1] = 0.25f * (p1 + nx[1]) + 0.5f * c1;
                m[2] = 0.25f * (p2 + nx[2]) + 0.5f * c2;
                m[3] = 0.25f * (p3 + nx[3]) + 0.5f * c3;
                p0 = c0; p1 = c1; p2 = c2; p3 = c3;
            }
        }
        for (int x = 0; x < N; ++x) {
            float *col = g_stage.surf.m + x * 4;
            float p0 = col[0], p1 = col[1], p2 = col[2], p3 = col[3];
            for (int z = 0; z < N; ++z) {
                float *m = col + z * N * 4;
                const float *nz = z < N - 1 ? m + N * 4 : m;
                const float c0 = m[0], c1 = m[1], c2 = m[2], c3 = m[3];
                m[0] = 0.25f * (p0 + nz[0]) + 0.5f * c0;
                m[1] = 0.25f * (p1 + nz[1]) + 0.5f * c1;
                m[2] = 0.25f * (p2 + nz[2]) + 0.5f * c2;
                m[3] = 0.25f * (p3 + nz[3]) + 0.5f * c3;
                p0 = c0; p1 = c1; p2 = c2; p3 = c3;
            }
        }
    }

    /* Columns carrying at least 30 % of the densest column's kernel mass define the surface */
    float m_max = 0.0f;
    for (int i = 0; i < SS_SURF_CELLS; ++i) if (g_stage.surf.m[i * 4] > m_max) m_max = g_stage.surf.m[i * 4];
    const float m_min = ss_fmax(0.05f, 0.30f * m_max);
    float level_sum = 0.0f;
    int level_n = 0;
    for (int i = 0; i < SS_SURF_CELLS; ++i) {
        const float *m = g_stage.surf.m + i * 4;
        if (m[0] > m_min && g_surf_h[i] > -1e8f) {
            const float mean = m[1] / m[0];
            const float var = m[2] / m[0] - mean * mean;
            const float moment_top = mean + 1.7320508f * ss_sqrt(var) + 0.05f;
            if (g_surf_h[i] > moment_top) g_surf_h[i] = moment_top;
            g_surf_agit[i] = m[3] / m[0];
            g_surf_ok[i] = 1;
            level_sum += g_surf_h[i];
            ++level_n;
        } else {
            g_surf_h[i] = 0.0f;
            g_surf_agit[i] = 0.0f;
            g_surf_ok[i] = 0;
        }
    }
    if (!level_n) {
        __builtin_memset(g_contained, 0, sizeof(g_contained));
        return;
    }
    const float level = level_sum / (float)level_n;

    /* Continue the surface smoothly across dry columns (so it reaches and passes the wall) */
    for (int pass = 0; pass < 14; ++pass) {
        int grew = 0;
        for (int z = 0; z < N; ++z) {
            for (int x = 0; x < N; ++x) {
                const int i = z * N + x;
                if (g_surf_ok[i]) continue;
                float sum = 0.0f;
                int n = 0;
                if (x > 0 && g_surf_ok[i - 1] == 1) { sum += g_surf_h[i - 1]; ++n; }
                if (x < N - 1 && g_surf_ok[i + 1] == 1) { sum += g_surf_h[i + 1]; ++n; }
                if (z > 0 && g_surf_ok[i - N] == 1) { sum += g_surf_h[i - N]; ++n; }
                if (z < N - 1 && g_surf_ok[i + N] == 1) { sum += g_surf_h[i + N]; ++n; }
                if (n) { g_surf_h[i] = sum / (float)n; g_surf_ok[i] = 2; grew = 1; }
            }
        }
        for (int i = 0; i < SS_SURF_CELLS; ++i) if (g_surf_ok[i] == 2) g_surf_ok[i] = 1;
        if (!grew) break;
    }
    for (int i = 0; i < SS_SURF_CELLS; ++i) if (!g_surf_ok[i]) g_surf_h[i] = level;

    /* Two 3x3 binomial passes (the cubic B-spline normal adds its own smoothing) */
    float *tmp = g_stage.surf.m;
    for (int pass = 0; pass < 2; ++pass) {
    for (int z = 0; z < N; ++z) {
        for (int x = 0; x < N; ++x) {
            const int xm = x > 0 ? x - 1 : x, xp = x < N - 1 ? x + 1 : x;
            tmp[z * N + x] = 0.25f * (g_surf_h[z * N + xm] + g_surf_h[z * N + xp]) + 0.5f * g_surf_h[z * N + x];
        }
    }
    for (int z = 0; z < N; ++z) {
        const int zm = z > 0 ? z - 1 : z, zp = z < N - 1 ? z + 1 : z;
        for (int x = 0; x < N; ++x) {
            g_surf_h[z * N + x] = 0.25f * (tmp[zm * N + x] + tmp[zp * N + x]) + 0.5f * tmp[z * N + x];
        }
    }
    }

    float top = -1e9f;
    for (int i = 0; i < SS_SURF_CELLS; ++i) if (g_surf_h[i] > top) top = g_surf_h[i];
    g_scene.surf_top = top + SS_MENISCUS_RISE + 0.01f;
    g_scene.surf_level = level;
    g_scene.liq_columns = level_n;
    g_scene.liquid_on = 1;
}

/* Equal-flux key-light photons through the vessel: every photon that meets the glass removes
 * its direct light from the straight-line landing point (shadow channel) and deposits its
 * transmitted flux where the interface walk lands it (R, G, B channels; the exit refraction is
 * evaluated per wavelength with the Cauchy spread). Splat radii follow the local landing
 * spacing, so focused light stays crisp and spread light stays smooth. */
static void ss_trace_photons(void) {
    const SsVessel *v = &g_scene.ves;
    const int NP = SS_PHOTON_N;
    const V3 ld = g_scene.key_dir;
    const float kx = ld.x / -ld.y, kz = ld.z / -ld.y;     /* horizontal drift per unit descent */
    const float yl = v->by1 + 0.05f;
    float xa = v->bx0 - yl * kx, xb = v->bx0 - 0.05f * kx, xc = v->bx1 - yl * kx, xd = v->bx1 - 0.05f * kx;
    float za = v->bz0 - yl * kz, zb = v->bz0 - 0.05f * kz, zc = v->bz1 - yl * kz, zd = v->bz1 - 0.05f * kz;
    const float lx0 = ss_fmin(xa, xb), lx1 = ss_fmax(xc, xd);
    const float lz0 = ss_fmin(za, zb), lz1 = ss_fmax(zc, zd);
    const float dx = (lx1 - lx0) / (float)NP, dz = (lz1 - lz0) / (float)NP;
    const float scale = g_scene.caust_scale;
    const float flux = dx * dz * scale * scale;           /* 1.0 = unobstructed key light per map cell */
    const V3 dl = ss_to_local_dir(ld);
    const float disp = g_scene.disp;
    /* tents as wide as the launch pitch tile the straight-line shadow into a smooth unit field */
    const float shadow_rad = ss_fmax(1.0f, ss_fmax(dx, dz) * scale);
    float traced = 0.0f, landed = 0.0f;

    for (int j = 0; j < NP; ++j) {
        for (int i = 0; i < NP; ++i) {
            const int idx = j * NP + i;
            g_stage.photon.flux[idx * 3] = -1.0f;
            const V3 ow = v3(lx0 + ((float)i + 0.5f) * dx, yl, lz0 + ((float)j + 0.5f) * dz);
            const V3 ol = ss_to_local_pt(ow);
            SsVHit h;
            if (!ss_vessel_hit(v, ol, dl, 0.0f, SS_M_ALL, &h)) continue;
            traced += 1.0f;
            ss_splat_world(3, ow.x + yl * kx, ow.z + yl * kz, shadow_rad, flux);

            SsWalk w;
            ss_walk(ol, dl, h, 1, 0.0f, &w);
            if (!w.landed) continue;
            float *land = g_stage.photon.land + idx * 6;
            if (w.landed == 2) {
                const float gx = (w.p.x - g_scene.caust_min_x) * scale, gz = (w.p.z - g_scene.caust_min_z) * scale;
                land[0] = gx; land[1] = gz; land[2] = gx; land[3] = gz; land[4] = gx; land[5] = gz;
            } else {
                const float tl = w.p.y / -w.d.y;
                const float gx = (w.p.x + w.d.x * tl - g_scene.caust_min_x) * scale;
                const float gz = (w.p.z + w.d.z * tl - g_scene.caust_min_z) * scale;
                land[0] = gx; land[1] = gz; land[2] = gx; land[3] = gz; land[4] = gx; land[5] = gz;
                if (w.n_from > 1.0f && disp > 1e-4f) {
                    /* exit refraction per wavelength: red bends less, blue bends more */
                    const V3 dr = ss_to_world_dir(v3_norm(v3_refract(w.d_in, w.n_in, w.n_from - disp)));
                    const V3 db = ss_to_world_dir(v3_norm(v3_refract(w.d_in, w.n_in, w.n_from + disp)));
                    if (dr.y < -0.02f) {
                        const float tr = w.p.y / -dr.y;
                        land[0] = (w.p.x + dr.x * tr - g_scene.caust_min_x) * scale;
                        land[1] = (w.p.z + dr.z * tr - g_scene.caust_min_z) * scale;
                    }
                    if (db.y < -0.02f) {
                        const float tb = w.p.y / -db.y;
                        land[4] = (w.p.x + db.x * tb - g_scene.caust_min_x) * scale;
                        land[5] = (w.p.z + db.z * tb - g_scene.caust_min_z) * scale;
                    }
                }
            }
            g_stage.photon.flux[idx * 3] = w.T.x;
            g_stage.photon.flux[idx * 3 + 1] = w.T.y;
            g_stage.photon.flux[idx * 3 + 2] = w.T.z;
            landed += 0.2126f * w.T.x + 0.7152f * w.T.y + 0.0722f * w.T.z;
        }
    }

    for (int j = 0; j < NP; ++j) {
        for (int i = 0; i < NP; ++i) {
            const int idx = j * NP + i;
            if (g_stage.photon.flux[idx * 3] < 0.0f) continue;
            const float *land = g_stage.photon.land + idx * 6;
            float spacing = -1.0f;
            const int nb[4] = { i + 1 < NP ? idx + 1 : -1, j + 1 < NP ? idx + NP : -1, i > 0 ? idx - 1 : -1, j > 0 ? idx - NP : -1 };
            for (int k = 0; k < 4; ++k) {
                if (nb[k] < 0 || g_stage.photon.flux[nb[k] * 3] < 0.0f) continue;
                const float ex = g_stage.photon.land[nb[k] * 6 + 2] - land[2], ez = g_stage.photon.land[nb[k] * 6 + 3] - land[3];
                const float dist = ss_sqrt(ex * ex + ez * ez);
                if (dist > spacing) spacing = dist;
            }
            float rad = spacing < 0.0f ? 1.6f : 0.55f * spacing + 0.45f;
            rad = rad < 0.9f ? 0.9f : (rad > 3.5f ? 3.5f : rad);
            ss_splat(0, land[0], land[1], rad, flux * g_stage.photon.flux[idx * 3]);
            ss_splat(1, land[2], land[3], rad, flux * g_stage.photon.flux[idx * 3 + 1]);
            ss_splat(2, land[4], land[5], rad, flux * g_stage.photon.flux[idx * 3 + 2]);
        }
    }
    g_scene.ph_traced = traced;
    g_scene.ph_landed = traced > 0.0f ? landed / traced : 0.0f;
}

/* ── Mode 3 Prepare / Band-Void / Render (Hilbert-Softspace SSPL Macro Splat) ── */

static void ss_splat_prepare_frame(void) {
    const uint32_t w = g_scene.width;
    const uint32_t h = g_scene.height;
    g_splat_proj_n = 0u;
    g_splat_ord = g_splat_ord_a;
    g_splat_strips = (h + SS_SPLAT_STRIP_H - 1u) / SS_SPLAT_STRIP_H;
    if (g_splat_strips > SS_SPLAT_MAX_STRIPS) g_splat_strips = SS_SPLAT_MAX_STRIPS;
    for (uint32_t s = 0u; s <= g_splat_strips; ++s) g_splat_strip_off[s] = 0u;
    g_scene.act_x0 = w; g_scene.act_y0 = h; g_scene.act_x1 = 0u; g_scene.act_y1 = 0u;

    if (g_splat_count == 0u || !g_splat_data || !g_splat_proj || !g_splat_ord_a || !g_splat_ord_b || !g_splat_refs) {
        return;
    }

    const float focal = 0.5f * (float)h / g_scene.lens;
    const float hw = 0.5f * (float)w;
    const float hh = 0.5f * (float)h;
    const V3 eye = g_scene.eye;
    const V3 right = g_scene.right;
    const V3 up = g_scene.up;
    const V3 fwd = g_scene.fwd;

    const float z_near = 0.15f;
    const float z_far = 16.0f;
    const float z_scale = 65535.0f / (z_far - z_near);

    uint32_t n = 0u;
    int min_x = (int)w, min_y = (int)h, max_x = 0, max_y = 0;

    for (uint32_t i = 0u; i < g_splat_count; ++i) {
        const SsLoadedSplat *sp = &g_splat_data[i];
        if (sp->alpha < 0.025f) continue;

        float dx = sp->x - eye.x;
        float dy = sp->y - eye.y;
        float dz = sp->z - eye.z;
        float vz = dx * fwd.x + dy * fwd.y + dz * fwd.z;
        if (vz <= z_near || vz >= z_far) continue;

        float vx = dx * right.x + dy * right.y + dz * right.z;
        float vy = dx * up.x    + dy * up.y    + dz * up.z;
        float invz = focal / vz;
        float sx = hw + vx * invz;
        float sy = hh - vy * invz;
        if (sx < -48.0f || sx > (float)w + 48.0f || sy < -48.0f || sy > (float)h + 48.0f) continue;

        /* Project symmetric 3D covariance Sigma into 2D camera plane:
         * r_vec = right * invz, u_vec = (-up) * invz (screen Y is down). */
        float rx = right.x * invz, ry = right.y * invz, rz = right.z * invz;
        float ux = -up.x   * invz, uy = -up.y   * invz, uz = -up.z   * invz;

        float sr0 = sp->c00 * rx + sp->c01 * ry + sp->c02 * rz;
        float sr1 = sp->c01 * rx + sp->c11 * ry + sp->c12 * rz;
        float sr2 = sp->c02 * rx + sp->c12 * ry + sp->c22 * rz;

        float su0 = sp->c00 * ux + sp->c01 * uy + sp->c02 * uz;
        float su1 = sp->c01 * ux + sp->c11 * uy + sp->c12 * uz;
        float su2 = sp->c02 * ux + sp->c12 * uy + sp->c22 * uz;

        float c00 = rx * sr0 + ry * sr1 + rz * sr2 + 0.30f;
        float c01 = rx * su0 + ry * su1 + rz * su2;
        float c11 = ux * su0 + uy * su1 + uz * su2 + 0.30f;
        float det = c00 * c11 - c01 * c01;
        if (det <= 1e-6f) continue;

        float inv_det = 1.0f / det;
        float mid = 0.5f * (c00 + c11);
        float disc = ss_sqrt(ss_fmax(0.0f, mid * mid - det));
        float rad = 2.6f * ss_sqrt(mid + disc);
        if (rad < 0.35f) continue;
        if (rad > 36.0f) rad = 36.0f;

        int x0 = (int)ss_floor(sx - rad); if (x0 < 0) x0 = 0;
        int x1 = (int)ss_floor(sx + rad) + 1; if (x1 > (int)w) x1 = (int)w;
        int y0 = (int)ss_floor(sy - rad); if (y0 < 0) y0 = 0;
        int y1 = (int)ss_floor(sy + rad) + 1; if (y1 > (int)h) y1 = (int)h;
        if (x1 <= x0 || y1 <= y0) continue;

        if (x0 < min_x) min_x = x0;
        if (y0 < min_y) min_y = y0;
        if (x1 > max_x) max_x = x1;
        if (y1 > max_y) max_y = y1;

        /* Quantized depth key: 0 = farthest (drawn first), 65535 = nearest (drawn last) */
        float qf = (z_far - vz) * z_scale;
        if (qf < 0.0f) qf = 0.0f;
        if (qf > 65535.0f) qf = 65535.0f;

        SsProjSplat *ps = &g_splat_proj[n];
        ps->sx = sx;
        ps->sy = sy;
        ps->a00 =  c11 * inv_det;
        ps->a01 = -c01 * inv_det;
        ps->a11 =  c00 * inv_det;
        ps->rad = rad;
        ps->r = sp->r;
        ps->g = sp->g;
        ps->b = sp->b;
        ps->alpha = sp->alpha;
        ps->depth_q = (uint16_t)qf;
        ps->pad = 0u;
        g_splat_ord_a[n] = n;
        ++n;
    }

    g_splat_proj_n = n;
    if (n == 0u) return;

    g_scene.act_x0 = (uint32_t)min_x;
    g_scene.act_y0 = (uint32_t)min_y;
    g_scene.act_x1 = (uint32_t)max_x;
    g_scene.act_y1 = (uint32_t)max_y;

    /* 2-pass 8-bit LSB radix sort on 16-bit depth_q (back-to-front) */
    uint32_t hist[256];
    uint32_t *src = g_splat_ord_a;
    uint32_t *dst = g_splat_ord_b;
    for (unsigned shift = 0u; shift < 16u; shift += 8u) {
        __builtin_memset(hist, 0, sizeof(hist));
        for (uint32_t i = 0u; i < n; ++i) {
            hist[(g_splat_proj[src[i]].depth_q >> shift) & 0xffu]++;
        }
        uint32_t sum = 0u;
        for (unsigned k = 0u; k < 256u; ++k) {
            uint32_t c = hist[k];
            hist[k] = sum;
            sum += c;
        }
        for (uint32_t i = 0u; i < n; ++i) {
            uint32_t id = src[i];
            dst[hist[(g_splat_proj[id].depth_q >> shift) & 0xffu]++] = id;
        }
        uint32_t *tmp = src; src = dst; dst = tmp;
    }
    g_splat_ord = src;

    /* Bin sorted indices into 16-row horizontal strips (preserving exact back-to-front order) */
    for (uint32_t s = 0u; s < g_splat_strips; ++s) g_splat_strip_cnt[s] = 0u;
    uint32_t total_refs = 0u;
    for (uint32_t i = 0u; i < n; ++i) {
        const SsProjSplat *ps = &g_splat_proj[g_splat_ord[i]];
        int y0 = (int)ss_floor(ps->sy - ps->rad); if (y0 < 0) y0 = 0;
        int y1 = (int)ss_floor(ps->sy + ps->rad); if (y1 >= (int)h) y1 = (int)h - 1;
        uint32_t s0 = (uint32_t)y0 / SS_SPLAT_STRIP_H;
        uint32_t s1 = (uint32_t)y1 / SS_SPLAT_STRIP_H;
        if (s1 >= g_splat_strips) s1 = g_splat_strips - 1u;
        for (uint32_t s = s0; s <= s1; ++s) {
            if (total_refs < SS_SPLAT_MAX_REFS) {
                g_splat_strip_cnt[s]++;
                total_refs++;
            }
        }
    }
    uint32_t off = 0u;
    for (uint32_t s = 0u; s < g_splat_strips; ++s) {
        g_splat_strip_off[s] = off;
        off += g_splat_strip_cnt[s];
        g_splat_strip_cnt[s] = g_splat_strip_off[s];
    }
    g_splat_strip_off[g_splat_strips] = off;

    uint32_t written = 0u;
    for (uint32_t i = 0u; i < n && written < off; ++i) {
        uint32_t id = g_splat_ord[i];
        const SsProjSplat *ps = &g_splat_proj[id];
        int y0 = (int)ss_floor(ps->sy - ps->rad); if (y0 < 0) y0 = 0;
        int y1 = (int)ss_floor(ps->sy + ps->rad); if (y1 >= (int)h) y1 = (int)h - 1;
        uint32_t s0 = (uint32_t)y0 / SS_SPLAT_STRIP_H;
        uint32_t s1 = (uint32_t)y1 / SS_SPLAT_STRIP_H;
        if (s1 >= g_splat_strips) s1 = g_splat_strips - 1u;
        for (uint32_t s = s0; s <= s1; ++s) {
            if (g_splat_strip_cnt[s] < g_splat_strip_off[s + 1u]) {
                g_splat_refs[g_splat_strip_cnt[s]++] = id;
                written++;
            }
        }
    }
}

static uint32_t ss_splat_band_void(uint32_t y_start, uint32_t y_end) {
    if (g_splat_proj_n == 0u || y_end <= y_start) return 1u;
    uint32_t s0 = y_start / SS_SPLAT_STRIP_H;
    uint32_t s1 = (y_end - 1u) / SS_SPLAT_STRIP_H;
    if (s1 >= g_splat_strips) s1 = g_splat_strips > 0u ? g_splat_strips - 1u : 0u;
    for (uint32_t s = s0; s <= s1; ++s) {
        if (g_splat_strip_off[s + 1u] > g_splat_strip_off[s]) return 0u;
    }
    return 1u;
}

static uint32_t ss_splat_render_rows(uint32_t y_start, uint32_t y_end, uint8_t *dst_rgba) {
    const uint32_t w = g_scene.width;
    if (g_splat_tile_wcap < w) {
        float *nb = (float *)ss_opt_lazy_alloc(SS_SPLAT_STRIP_H * w * 3u * (uint32_t)sizeof(float));
        if (!nb) return 0u;
        g_splat_tile_rgb = nb;
        g_splat_tile_wcap = w;
    }

    uint32_t lit_pixels = 0u;
    uint32_t s0 = y_start / SS_SPLAT_STRIP_H;
    uint32_t s1 = (y_end - 1u) / SS_SPLAT_STRIP_H;
    if (s1 >= g_splat_strips) s1 = g_splat_strips > 0u ? g_splat_strips - 1u : 0u;

    for (uint32_t s = s0; s <= s1; ++s) {
        uint32_t sy0 = s * SS_SPLAT_STRIP_H;
        uint32_t sy1 = sy0 + SS_SPLAT_STRIP_H;
        if (sy0 < y_start) sy0 = y_start;
        if (sy1 > y_end) sy1 = y_end;
        uint32_t rows = sy1 - sy0;
        uint32_t r0 = g_splat_strip_off[s];
        uint32_t r1 = g_splat_strip_off[s + 1u];

        if (r1 <= r0) {
            for (uint32_t y = sy0; y < sy1; ++y) {
                uint32_t *row32 = (uint32_t *)(void *)(dst_rgba + (size_t)(y - y_start) * (size_t)w * 4u);
                for (uint32_t x = 0u; x < w; ++x) row32[x] = 0xff000000u;
            }
            continue;
        }

        __builtin_memset(g_splat_tile_rgb, 0, (size_t)rows * (size_t)w * 3u * sizeof(float));

        for (uint32_t k = r0; k < r1; ++k) {
            const SsProjSplat *d = &g_splat_proj[g_splat_refs[k]];
            int x0 = (int)ss_floor(d->sx - d->rad); if (x0 < 0) x0 = 0;
            int x1 = (int)ss_floor(d->sx + d->rad); if (x1 >= (int)w) x1 = (int)w - 1;
            int ry0 = (int)ss_floor(d->sy - d->rad); if (ry0 < (int)sy0) ry0 = (int)sy0;
            int ry1 = (int)ss_floor(d->sy + d->rad); if (ry1 >= (int)sy1) ry1 = (int)sy1 - 1;
            if (x1 < x0 || ry1 < ry0) continue;

            for (int y = ry0; y <= ry1; ++y) {
                float dy = (float)y - d->sy;
                float *row_rgb = g_splat_tile_rgb + (size_t)(y - (int)sy0) * (size_t)w * 3u;
                for (int x = x0; x <= x1; ++x) {
                    float dx = (float)x - d->sx;
                    float qf = d->a00 * dx * dx + 2.0f * d->a01 * dx * dy + d->a11 * dy * dy;
                    if (qf > 7.2f) continue;
                    float a = d->alpha * ss_exp_minus(0.5f * qf);
                    if (a < 0.004f) continue;
                    float *px = row_rgb + (size_t)x * 3u;
                    float oma = 1.0f - a;
                    px[0] = d->r * a + px[0] * oma;
                    px[1] = d->g * a + px[1] * oma;
                    px[2] = d->b * a + px[2] * oma;
                }
            }
        }

        for (uint32_t y = sy0; y < sy1; ++y) {
            const float *row_rgb = g_splat_tile_rgb + (size_t)(y - sy0) * (size_t)w * 3u;
            uint32_t *row32 = (uint32_t *)(void *)(dst_rgba + (size_t)(y - y_start) * (size_t)w * 4u);
            const float ap_dy = ((float)y + 0.5f) - g_scene.ap_cy;
            for (uint32_t x = 0u; x < w; ++x) {
                const float ap_dx = ((float)x + 0.5f) - g_scene.ap_cx;
                const float ap_w = ss_aperture_weight(ap_dx, ap_dy);
                if (ap_w <= 0.0f) {
                    row32[x] = 0xff000000u;
                    continue;
                }
                const float *px = row_rgb + (size_t)x * 3u;
                float rr = ss_sat(px[0] * ap_w);
                float gg = ss_sat(px[1] * ap_w);
                float bb = ss_sat(px[2] * ap_w);
                uint32_t ur = (uint32_t)(rr * 255.0f + 0.5f);
                uint32_t ug = (uint32_t)(gg * 255.0f + 0.5f);
                uint32_t ub = (uint32_t)(bb * 255.0f + 0.5f);
                if (ur + ug + ub > 4u) ++lit_pixels;
                row32[x] = 0xff000000u | (ub << 16) | (ug << 8) | ur;
            }
        }
    }
    return lit_pixels;
}

void ss_opt_prepare_scene(void) {
    /* Host inputs enter as data: non-finite or runaway uniforms and harmonics read as 0 */
    for (int i = 0; i < SS_U_UNIFORM_COUNT; ++i) {
        if (!(g_uniforms[i] > -1.0e9f && g_uniforms[i] < 1.0e9f)) g_uniforms[i] = 0.0f;
    }
    for (int i = 0; i < 96; ++i) {
        if (!(g_harmonics[i] > -1.0e6f && g_harmonics[i] < 1.0e6f)) g_harmonics[i] = 0.0f;
    }
    uint32_t w = (uint32_t)(g_uniforms[SS_U_WIDTH] > 1.0f ? g_uniforms[SS_U_WIDTH] : 640.0f);
    uint32_t h = (uint32_t)(g_uniforms[SS_U_HEIGHT] > 1.0f ? g_uniforms[SS_U_HEIGHT] : 360.0f);
    if (w > SS_OPT_MAX_WIDTH) w = SS_OPT_MAX_WIDTH;
    if (h > 65536u) h = 65536u;
    g_scene.width = w;
    g_scene.height = h;
    g_scene.aspect = (float)w / (float)h;
    g_scene.inv_w = 1.0f / (float)w;
    g_scene.inv_h = 1.0f / (float)h;
    {
        float rad = 0.5f * (float)(w < h ? w : h) - 1.0f;
        if (rad < 1.0f) rad = 1.0f;
        g_scene.ap_cx = 0.5f * (float)w;
        g_scene.ap_cy = 0.5f * (float)h;
        g_scene.ap_r2 = rad * rad;
        g_scene.ap_inv_r2 = 1.0f / (rad * rad);
    }
    g_caus_ix0 = SS_OPT_CAUSTIC_N; g_caus_ix1 = -1;
    g_caus_iz0 = SS_OPT_CAUSTIC_N; g_caus_iz1 = -1;
    g_scene.mode = (int)(g_uniforms[SS_U_MODE] + 0.5f);
    g_scene.law = (int)(g_uniforms[SS_U_LAW] + 0.5f);

    g_scene.pal0 = v3(g_uniforms[SS_U_PAL0_R], g_uniforms[SS_U_PAL0_G], g_uniforms[SS_U_PAL0_B]);
    g_scene.pal1 = v3(g_uniforms[SS_U_PAL1_R], g_uniforms[SS_U_PAL1_G], g_uniforms[SS_U_PAL1_B]);
    g_scene.pal2 = v3(g_uniforms[SS_U_PAL2_R], g_uniforms[SS_U_PAL2_G], g_uniforms[SS_U_PAL2_B]);
    if (g_scene.mode == 0 && g_scene.pal0.x + g_scene.pal0.y + g_scene.pal0.z < 0.05f) {
        g_scene.pal0 = v3(0.78f, 0.90f, 1.0f);
        g_scene.pal1 = v3(0.97f, 0.96f, 0.93f);
        g_scene.pal2 = v3(0.45f, 0.78f, 0.98f);
    }
    /* Stillness: near-zenith key over the hovering lens. World: a raking key from the far left,
     * so the vessel throws its shadow and its refocused light across the near plinth. */
    g_scene.key_dir = g_scene.mode == 0 ? v3_norm(v3(0.16f, -1.0f, 0.11f)) : v3_norm(v3(0.55f, -1.0f, 0.45f));
    g_scene.key_u = g_scene.key_dir.x / g_scene.key_dir.y;
    g_scene.key_w = g_scene.key_dir.z / g_scene.key_dir.y;
    {
        const float gain = g_uniforms[SS_U_CAUSTIC_GAIN];
        g_scene.caust_gain = (gain > 0.5f && gain < 1.6f) ? gain : 1.0f;
        g_scene.irid = ss_sat(g_uniforms[SS_U_IRIDESCENCE]);
        const float disp = g_uniforms[SS_U_DISPERSION] * 0.75f;
        g_scene.disp = disp < 0.0f ? 0.0f : (disp > 0.08f ? 0.08f : disp);
        {
            const float ud = g_uniforms[SS_U_DISPERSION];
            float spread = ud > 0.0f ? ud / 0.018f : 1.0f;
            spread = spread < 0.4f ? 0.4f : (spread > 2.7f ? 2.7f : spread);
            g_scene.lens_dr = 0.026f * spread;
            g_scene.lens_db = 0.032f * spread;
            const float ur = g_uniforms[SS_U_ROUGHNESS] > 0.0f ? g_uniforms[SS_U_ROUGHNESS] : 0.035f;
            const float uc = g_uniforms[SS_U_COHERENCE] > 0.0f ? ss_sat(g_uniforms[SS_U_COHERENCE]) : 0.94f;
            const float skin = ss_sat(ur + (1.0f - uc) * 0.16f);
            const float skin_ref = 0.035f + (1.0f - 0.94f) * 0.16f;
            g_scene.lens_rough = (skin - skin_ref) * 1.6f;
        }
        const float ior = g_uniforms[SS_U_IOR];
        g_scene.n_liq = ior > 1.03f ? (ior < 2.6f ? ior : 2.6f) : 1.333f;
        const float ar = ss_fmax(0.0f, g_uniforms[SS_U_ABS_R]), ag = ss_fmax(0.0f, g_uniforms[SS_U_ABS_G]);
        const float ab = ss_fmax(0.0f, g_uniforms[SS_U_ABS_B]);
        g_scene.sig_a = v3(ar * 1.45f, ag * 1.45f, ab * 1.45f);
        g_scene.sig_s = 0.10f + 0.06f * ss_fmin(4.0f, (ar + ag + ab) * (1.0f / 3.0f));
    }

    float yaw = g_uniforms[SS_U_YAW];
    float pitch = g_uniforms[SS_U_PITCH];
    float zoom = g_uniforms[SS_U_ZOOM] > 0.35f ? g_uniforms[SS_U_ZOOM] : 1.0f;
    if (g_scene.mode == 0) {
        /* Stillness camera: poised studio 3/4 view onto the hovering crystalline harmonic lens */
        yaw = 0.22f;
        pitch = 0.54f;
        zoom = 1.08f;
    }
    float cy = ss_cos(yaw), sy = ss_sin(yaw);
    float cp = ss_cos(pitch), sp = ss_sin(pitch);
    float dist = 3.15f / zoom;
    V3 target = v3(0.0f, g_scene.mode == 0 ? 0.34f : 0.48f, 0.0f);
    g_scene.cam_dist = dist;
    if (g_scene.mode == 2) {
        float eye_y = g_harmonics[45] > 0.2f ? g_harmonics[45] : 1.20f;
        float look_y = g_harmonics[46] > -2.0f ? g_harmonics[46] : 0.45f;
        float look_x = 0.0f, look_z = -3.2f;
        /* A field that holds a mechanical primitive (kind 5..7) frames that part; slots 45 / 46
         * then carry its homologation cutaway instead of the eye and look heights. */
        for (int i = 0; i < 4; ++i) {
            const int o = 48 + i * 8;
            const int kind = (int)(g_harmonics[o] + 0.5f);
            if (kind >= 5 && kind <= 7) {
                const float msc = g_harmonics[o + 4] > 0.04f ? g_harmonics[o + 4] : 0.4f;
                look_x = g_harmonics[o + 1];
                look_y = g_harmonics[o + 2];
                look_z = g_harmonics[o + 3];
                eye_y = look_y + 0.30f * msc;
                break;
            }
        }
        float f_pitch = ss_fmin(0.65f, ss_fmax(-0.35f, (pitch - 0.35f) * 0.75f));
        float f_dist = 2.60f / zoom;
        g_scene.eye = v3(f_dist * sy, eye_y + f_dist * ss_sin(f_pitch) * 0.45f, f_dist * cy);
        target = v3(look_x, look_y, look_z);
    } else {
        g_scene.eye = v3(target.x + dist * sy * cp, target.y + dist * sp, target.z + dist * cy * cp);
    }
    g_scene.fwd = v3_norm(v3_sub(target, g_scene.eye));
    /* Right-handed screen orientation matching the softspace world */
    g_scene.right = v3_norm(v3(-g_scene.fwd.z, 0.0f, g_scene.fwd.x));
    g_scene.up = v3_cross(g_scene.right, g_scene.fwd);
    g_scene.lens = 0.55f;
    g_scene.lens_u = g_scene.lens * g_scene.aspect;

    if (g_scene.mode == 3) {
        ss_splat_prepare_frame();
        return;
    }

    __builtin_memset(g_caustic, 0, sizeof(g_caustic));
    g_scene.has_volume = 0;
    g_scene.vol_parcels = 0;
    g_scene.liquid_on = 0;
    g_scene.liq_columns = 0;
    g_scene.ph_traced = 0.0f;
    g_scene.ph_landed = 0.0f;
    g_scene.has_detail = 0;
    ss_vessel_setup();

    const float kx = g_scene.key_dir.x / -g_scene.key_dir.y, kz = g_scene.key_dir.z / -g_scene.key_dir.y;

    if (g_scene.mode == 0) {
        g_scene.caust_min_x = -1.25f;
        g_scene.caust_min_z = -1.25f;
        g_scene.caust_scale = (float)(SS_OPT_CAUSTIC_N - 1) / 2.50f;

        /* Pre-sum the U(32) harmonic wheel channels */
        float e0 = 0.0f, e1 = 0.0f, e2 = 0.0f, p0 = 0.0f, p1 = 0.0f, p2 = 0.0f;
        for (int k = 0; k < 12; ++k) {
            float a = g_harmonics[k] + g_harmonics[64 + k] * 0.95f;
            float ph = g_harmonics[32 + k];
            if (k < 4) { e0 += a; p0 += ph; }
            else if (k < 8) { e1 += a; p1 += ph; }
            else { e2 += a; p2 += ph; }
        }
        g_scene.h_e0 = e0 * 0.25f; g_scene.h_e1 = e1 * 0.25f; g_scene.h_e2 = e2 * 0.25f;
        g_scene.h_p0 = p0 * 0.25f; g_scene.h_p1 = p1 * 0.25f; g_scene.h_p2 = p2 * 0.25f;

        float sym = g_uniforms[SS_U_HABIT_SYM] >= 3.0f ? g_uniforms[SS_U_HABIT_SYM] : 12.0f;
        float chiral = g_uniforms[SS_U_HABIT_CHIRAL] < 0.0f ? -1.0f : 1.0f;
        float sharp = ss_sat(g_uniforms[SS_U_HABIT_SHARP]);
        float h_phase = g_uniforms[SS_U_HABIT_PHASE];
        float h_ior = g_uniforms[SS_U_HABIT_IOR] > 1.1f ? g_uniforms[SS_U_HABIT_IOR] : 1.62f;
        float t = g_uniforms[SS_U_TIME];

        /* Equal-flux key-light rays through the hovering crystalline lens onto y = 0, refocused
         * per wavelength (Cauchy spread) on top of the plinth pool. */
        const V3 light = g_scene.key_dir;
        const float step = 1.65f / 71.0f;
        const float flux = step * step * g_scene.caust_scale * g_scene.caust_scale;
        const float tr = flux * (0.30f + 0.70f * g_scene.pal0.x);
        const float tg = flux * (0.34f + 0.66f * g_scene.pal0.y);
        const float tb = flux * (0.38f + 0.62f * (g_scene.pal0.z * 0.75f + g_scene.pal2.z * 0.25f));
        for (int gz = 0; gz < 72; ++gz) {
            float wz = ((float)gz / 71.0f - 0.5f) * 1.65f;
            for (int gx = 0; gx < 72; ++gx) {
                float wx = ((float)gx / 71.0f - 0.5f) * 1.65f;
                float r = ss_sqrt(wx * wx + wz * wz);
                if (r > 0.78f) continue;
                float inv_r = 1.0f / (r + 1e-5f);
                float cs = wx * inv_r, sn = wz * inv_r;
                float ang = (sn >= 0.0f ? 1.0f : -1.0f) * (1.0f - cs) * 1.5707963f;
                float th = ang * chiral + h_phase;
                float slope_r = -0.36f * r + 0.14f * ss_sin(r * 14.0f - t * 0.45f + g_scene.h_p0)
                              + sharp * 0.09f * ss_cos(sym * th + t * 0.18f * chiral);
                V3 n = v3_norm(v3(-cs * slope_r, 1.0f, -sn * slope_r));
                V3 q = v3_refract(light, n, 1.0f / (h_ior - g_scene.lens_dr));
                float ht = 0.42f / ss_fmax(0.20f, -q.y);
                ss_splat_world(0, wx + q.x * ht, wz + q.z * ht, 1.0f, tr);
                q = v3_refract(light, n, 1.0f / h_ior);
                ht = 0.42f / ss_fmax(0.20f, -q.y);
                ss_splat_world(1, wx + q.x * ht, wz + q.z * ht, 1.0f, tg);
                q = v3_refract(light, n, 1.0f / (h_ior + g_scene.lens_db));
                ht = 0.42f / ss_fmax(0.20f, -q.y);
                ss_splat_world(2, wx + q.x * ht, wz + q.z * ht, 1.0f, tb);
            }
        }
    } else if (g_scene.mode == 1) {
        uint32_t count = (uint32_t)(g_uniforms[SS_U_COUNT] > 0.0f ? g_uniforms[SS_U_COUNT] : 0.0f);
        if (count > SS_OPT_MAX_ENTITIES) count = SS_OPT_MAX_ENTITIES;
        const SsVessel *v = &g_scene.ves;

        /* Photon map window: fitted to the vessel and its shadow throw, else the whole plinth */
        if (v->on) {
            const float hx = 0.5f * (v->bx1 - v->bx0), hz = 0.5f * (v->bz1 - v->bz0);
            const float throw_x = 0.5f * v->by1 * kx, throw_z = 0.5f * v->by1 * kz;
            const float half = (hx > hz ? hx : hz) + ss_fmax(ss_abs(throw_x), ss_abs(throw_z)) + 0.55f;
            g_scene.caust_min_x = 0.5f * (v->bx0 + v->bx1) + throw_x - half;
            g_scene.caust_min_z = 0.5f * (v->bz0 + v->bz1) + throw_z - half;
            g_scene.caust_scale = (float)(SS_OPT_CAUSTIC_N - 1) / (2.0f * half);
        } else {
            g_scene.caust_min_x = -1.75f;
            g_scene.caust_min_z = -1.75f;
            g_scene.caust_scale = (float)(SS_OPT_CAUSTIC_N - 1) / 3.50f;
        }

        ss_build_liquid(count);

        /* Free matter (everything outside the contained liquid): bounds, blob photons, density volume */
        float splat_r = g_uniforms[SS_U_SPLAT_RAD] > 0.02f ? g_uniforms[SS_U_SPLAT_RAD] : 0.11f;
        float k_rad = ss_fmax(0.135f, splat_r * 1.85f);   /* generous support for a seamless C^2 skin */
        float min_x = 1e6f, min_y = 1e6f, min_z = 1e6f;
        float max_x = -1e6f, max_y = -1e6f, max_z = -1e6f;
        uint32_t nfree = 0;
        const float cr = 0.80f * (0.30f + 0.70f * g_scene.pal0.x), cg = 0.80f * (0.34f + 0.66f * g_scene.pal0.y);
        const float cb = 0.80f * (0.38f + 0.62f * g_scene.pal0.z);
        if (g_scene.law != 2) {
            for (uint32_t i = 0; i < count; ++i) {
                if (g_contained[i]) continue;
                const float *e = g_entities + i * 6u;
                float x = e[0], y = e[1], z = e[2];
                if (!(x * x + y * y + z * z < 1e4f)) { g_contained[i] = 2; continue; }   /* non-finite / far-flung: skipped */
                ++nfree;
                if (x < min_x) min_x = x;
                if (x > max_x) max_x = x;
                if (y < min_y) min_y = y;
                if (y > max_y) max_y = y;
                if (z < min_z) min_z = z;
                if (z > max_z) max_z = z;
                /* blob photon: direct light removed at the straight landing point, refocused beside it */
                float h_above = ss_fmax(0.02f, y);
                float lx = x + h_above * kx, lz = z + h_above * kz;
                ss_splat_world(3, lx, lz, 1.4f, 0.30f);
                ss_splat_world(0, lx + h_above * 0.062f, lz + h_above * 0.03f, 1.2f, cr);
                ss_splat_world(1, lx + h_above * 0.050f, lz + h_above * 0.03f, 1.2f, cg);
                ss_splat_world(2, lx + h_above * 0.038f, lz + h_above * 0.03f, 1.2f, cb);
            }
        }
        g_scene.vol_parcels = (int)nfree;

        if (nfree > 0) {
            float pad = k_rad * 1.45f + 0.06f;
            g_scene.bmin = v3(min_x - pad, ss_fmax(-0.35f, min_y - pad), min_z - pad);
            g_scene.bmax = v3(max_x + pad, max_y + pad, max_z + pad);
            g_scene.bsize = v3(
                ss_fmax(0.35f, g_scene.bmax.x - g_scene.bmin.x),
                ss_fmax(0.35f, g_scene.bmax.y - g_scene.bmin.y),
                ss_fmax(0.35f, g_scene.bmax.z - g_scene.bmin.z)
            );
            g_scene.inv_bsize = v3(1.0f / g_scene.bsize.x, 1.0f / g_scene.bsize.y, 1.0f / g_scene.bsize.z);

            __builtin_memset(g_vol_rho, 0, sizeof(g_vol_rho));
            __builtin_memset(g_vol_spd, 0, sizeof(g_vol_spd));
            __builtin_memset(g_bricks, 0, sizeof(g_bricks));

            const int N = SS_OPT_VOL_N;
            const float nm1 = (float)(N - 1);
            const float rx_g = ss_fmin(4.0f, ss_fmax(1.85f, k_rad * g_scene.inv_bsize.x * nm1));
            const float ry_g = ss_fmin(4.0f, ss_fmax(1.85f, k_rad * g_scene.inv_bsize.y * nm1));
            const float rz_g = ss_fmin(4.0f, ss_fmax(1.85f, k_rad * g_scene.inv_bsize.z * nm1));
            const float eff_rx = (rx_g / nm1) * g_scene.bsize.x;
            const float eff_ry = (ry_g / nm1) * g_scene.bsize.y;
            const float eff_rz = (rz_g / nm1) * g_scene.bsize.z;
            const float inv_rx2 = 1.0f / (eff_rx * eff_rx);
            const float inv_ry2 = 1.0f / (eff_ry * eff_ry);
            const float inv_rz2 = 1.0f / (eff_rz * eff_rz);
            const float cell_wx = g_scene.bsize.x / nm1;
            const float cell_wy = g_scene.bsize.y / nm1;
            const float cell_wz = g_scene.bsize.z / nm1;

            for (uint32_t i = 0; i < count; ++i) {
                if (g_contained[i]) continue;
                const float *e = g_entities + i * 6u;
                float px = e[0], py = e[1], pz = e[2];
                float spd = ss_sqrt(e[3] * e[3] + e[4] * e[4] + e[5] * e[5]);
                float gx = (px - g_scene.bmin.x) * g_scene.inv_bsize.x * nm1;
                float gy = (py - g_scene.bmin.y) * g_scene.inv_bsize.y * nm1;
                float gz = (pz - g_scene.bmin.z) * g_scene.inv_bsize.z * nm1;

                int x0 = (int)(gx - rx_g); if (x0 < 1) x0 = 1;
                int x1 = (int)(gx + rx_g) + 1; if (x1 > N - 2) x1 = N - 2;
                int y0 = (int)(gy - ry_g); if (y0 < 1) y0 = 1;
                int y1 = (int)(gy + ry_g) + 1; if (y1 > N - 2) y1 = N - 2;
                int z0 = (int)(gz - rz_g); if (z0 < 1) z0 = 1;
                int z1 = (int)(gz + rz_g) + 1; if (z1 > N - 2) z1 = N - 2;

                for (int iz = z0; iz <= z1; ++iz) {
                    float dz = (g_scene.bmin.z + (float)iz * cell_wz) - pz;
                    float qz = dz * dz * inv_rz2;
                    if (qz >= 1.0f) continue;
                    int z_off = iz * N * N;
                    for (int iy = y0; iy <= y1; ++iy) {
                        float dy = (g_scene.bmin.y + (float)iy * cell_wy) - py;
                        float qyz = qz + dy * dy * inv_ry2;
                        if (qyz >= 1.0f) continue;
                        int yz_off = z_off + iy * N;
                        for (int ix = x0; ix <= x1; ++ix) {
                            float dx = (g_scene.bmin.x + (float)ix * cell_wx) - px;
                            float q = 1.0f - (qyz + dx * dx * inv_rx2);
                            if (q <= 0.0f) continue;
                            /* C^2 cubic kernel q^3 for smooth normals */
                            float wgt = q * q * q;
                            g_vol_rho[yz_off + ix] += wgt;
                            g_vol_spd[yz_off + ix] += wgt * spd;
                        }
                    }
                }
            }

            /* One separable smoothing pass when coherence is high (glossy liquid / sculpture skin) */
            if (g_uniforms[SS_U_COHERENCE] > 0.35f) {
                for (int z = 1; z < N - 1; ++z) {
                    __builtin_memset(g_stage.vol.tmp + z * N * N, 0, (size_t)N * sizeof(float));
                    __builtin_memset(g_stage.vol.tmp + z * N * N + (N - 1) * N, 0, (size_t)N * sizeof(float));
                    for (int y = 1; y < N - 1; ++y) {
                        int row = z * N * N + y * N;
                        for (int x = 1; x < N - 1; ++x) {
                            int idx = row + x;
                            g_stage.vol.tmp[idx] = 0.25f * (g_vol_rho[idx - 1] + g_vol_rho[idx + 1]) + 0.50f * g_vol_rho[idx];
                        }
                    }
                }
                for (int z = 1; z < N - 1; ++z) {
                    for (int y = 1; y < N - 1; ++y) {
                        int row = z * N * N + y * N;
                        for (int x = 1; x < N - 1; ++x) {
                            int idx = row + x;
                            g_vol_rho[idx] = 0.25f * (g_stage.vol.tmp[idx - N] + g_stage.vol.tmp[idx + N]) + 0.50f * g_stage.vol.tmp[idx];
                        }
                    }
                }
            }

            float coh = ss_sat(g_uniforms[SS_U_COHERENCE]);
            g_scene.iso_level = 0.22f + 0.16f * coh;
            g_scene.has_volume = 1;

            /* N3a occupancy bricks (each brick spans 4x4x4 volume cells + a 1-cell halo) */
            const float brick_thresh = g_scene.iso_level * 0.45f;
            for (int bz = 0; bz < SS_OPT_BRICK_N; ++bz) {
                for (int by = 0; by < SS_OPT_BRICK_N; ++by) {
                    for (int bx = 0; bx < SS_OPT_BRICK_N; ++bx) {
                        int x0 = bx * 4 - 1; if (x0 < 0) x0 = 0;
                        int x1 = bx * 4 + 4; if (x1 >= N) x1 = N - 1;
                        int y0 = by * 4 - 1; if (y0 < 0) y0 = 0;
                        int y1 = by * 4 + 4; if (y1 >= N) y1 = N - 1;
                        int z0 = bz * 4 - 1; if (z0 < 0) z0 = 0;
                        int z1 = bz * 4 + 4; if (z1 >= N) z1 = N - 1;
                        uint8_t active = 0;
                        for (int iz = z0; iz <= z1 && !active; ++iz) {
                            for (int iy = y0; iy <= y1 && !active; ++iy) {
                                int row = iz * N * N + iy * N;
                                for (int ix = x0; ix <= x1; ++ix) {
                                    if (g_vol_rho[row + ix] >= brick_thresh) { active = 1; break; }
                                }
                            }
                        }
                        g_bricks[(bz * SS_OPT_BRICK_N + by) * SS_OPT_BRICK_N + bx] = active;
                    }
                }
            }
        }

        if (v->on) ss_trace_photons();
    }

    ss_blur_map();
    ss_build_structure();
}

void ss_opt_active_rect(uint32_t *out_rect4) {
    if (!out_rect4) return;
    out_rect4[0] = g_scene.act_x0;
    out_rect4[1] = g_scene.act_y0;
    out_rect4[2] = g_scene.act_x1;
    out_rect4[3] = g_scene.act_y1;
}

/* ── Mode 0: Sovereign Crystalline Stillness Lens ────────────────────────── */

static V3 ss_shade_stillness_ray(V3 eye, V3 ray) {
    const V3 pal0 = g_scene.pal0, pal2 = g_scene.pal2;
    float sym = g_uniforms[SS_U_HABIT_SYM] >= 3.0f ? g_uniforms[SS_U_HABIT_SYM] : 12.0f;
    float rings = g_uniforms[SS_U_HABIT_RINGS] >= 3.0f ? g_uniforms[SS_U_HABIT_RINGS] : 6.0f;
    float chiral = g_uniforms[SS_U_HABIT_CHIRAL] < 0.0f ? -1.0f : 1.0f;
    float sharp = ss_sat(g_uniforms[SS_U_HABIT_SHARP]);
    float h_phase = g_uniforms[SS_U_HABIT_PHASE];
    float ior = g_uniforms[SS_U_HABIT_IOR] > 1.1f ? g_uniforms[SS_U_HABIT_IOR] : 1.62f;
    float t = g_uniforms[SS_U_TIME];
    float pulse = 1.0f + g_uniforms[SS_U_POINTER_ENERGY] * 0.40f + g_uniforms[SS_U_VOICE_ACTIVE] * 0.35f;

    /* Dark studio plinth with the lens's focused cymatic caustics and its key-light shadow */
    int on;
    V3 bg = ss_studio_floor(eye, ray, &on);

    /* Hovering crystal meniscus lens: ellipsoid x^2 + (2.45 (y - 0.38))^2 + z^2 = 0.78^2 */
    V3 oc = v3_sub(eye, v3(0.0f, 0.38f, 0.0f));
    V3 sc_o = v3(oc.x, oc.y * 2.45f, oc.z);
    V3 sc_d = v3(ray.x, ray.y * 2.45f, ray.z);
    float a = v3_dot(sc_d, sc_d);
    float b = 2.0f * v3_dot(sc_o, sc_d);
    float c = v3_dot(sc_o, sc_o) - 0.78f * 0.78f;
    float disc = b * b - 4.0f * a * c;
    if (disc <= 0.0f) return bg;

    float sq = ss_sqrt(disc);
    float t1 = (-b - sq) / (2.0f * a);
    float t2 = (-b + sq) / (2.0f * a);
    if (t1 <= 0.05f) return bg;

    V3 hit = v3_add(eye, v3_mul(ray, t1));
    float r_xz = ss_sqrt(hit.x * hit.x + hit.z * hit.z);
    float inv_r = 1.0f / (r_xz + 1e-5f);
    float cs = hit.x * inv_r, sn = hit.z * inv_r;
    float ang = (sn >= 0.0f ? 1.0f : -1.0f) * (1.0f - cs) * 1.5707963f;
    float th = ang * chiral + h_phase;

    /* Normal sculpted by the live U(32) cymatic standing waves and the sovereign crystal facets */
    float cym1 = ss_sin(r_xz * rings * SS_PI * 1.55f - t * 0.44f + g_scene.h_p0);
    float cym2 = ss_cos(sym * th + r_xz * 7.5f + t * 0.26f * chiral + g_scene.h_p1);
    float facet = sharp * 0.16f * ss_sin(sym * th + t * 0.14f * chiral);
    float wave_slope = (0.09f * cym1 + 0.06f * cym2 + facet) * pulse * ss_ramp(0.80f, 0.08f, r_xz);

    V3 base_n = v3_norm(v3(hit.x, (hit.y - 0.38f) * 6.0f, hit.z));
    V3 n = v3_norm(v3(base_n.x - cs * wave_slope, base_n.y, base_n.z - sn * wave_slope));

    float cos_v = ss_sat(-v3_dot(n, ray));
    float F = ss_fresnel_dielectric(cos_v, ior);

    /* Cauchy RGB dispersion through the lens */
    V3 tr_r = v3_refract(ray, n, 1.0f / (ior - g_scene.lens_dr));
    V3 tr_g = v3_refract(ray, n, 1.0f / ior);
    V3 tr_b = v3_refract(ray, n, 1.0f / (ior + g_scene.lens_db));
    float chord = ss_fmax(0.05f, (t2 - t1) * 0.85f);
    V3 exit_p = v3_add(hit, v3_mul(tr_g, chord));

    V3 bg_r = ss_studio_floor(exit_p, tr_r, &on);
    V3 bg_g = ss_studio_floor(exit_p, tr_g, &on);
    V3 bg_b = ss_studio_floor(exit_p, tr_b, &on);
    V3 refr = v3(bg_r.x, bg_g.y, bg_b.z);

    /* Beer-Lambert crystal clarity + the internal r* = 1/sqrt(2) harmonic ring */
    float abs_k = 0.42f;
    refr.x *= ss_exp_minus((1.05f - pal0.x) * abs_k * chord);
    refr.y *= ss_exp_minus((1.05f - pal0.y) * abs_k * chord);
    refr.z *= ss_exp_minus((1.05f - pal0.z) * abs_k * chord);

    float eq_ring = ss_peak(r_xz - 0.55f, 0.020f) * (0.14f + 0.22f * g_scene.h_e1) * pulse;
    refr = v3_add(refr, v3_mul(pal2, eq_ring));

    /* Studio reflection with thin-film viewing-angle iridescence on the crystal skin */
    V3 env = ss_studio_environment(v3_mirror(ray, n), 0.30f + (1.0f - sharp) * 0.08f + g_scene.lens_rough, 1.0f);
    env = ss_film_tint(env, cos_v, 1.6f + 2.6f * r_xz, 0.5f * g_scene.irid);

    float edge_fade = ss_ramp(0.79f, 0.64f, r_xz);
    V3 glass_col = v3_mix(refr, env, F);
    return v3_mix(bg, glass_col, edge_fade);
}

/* ── Mode 1: Physical Matter and Glass ───────────────────────────────────── */

static V3 ss_shade_world_ray(V3 eye, V3 ray, float pixel_fp) {
    /* Optional Schwarzschild / Einstein lensing around a dark horizon core */
    const float horiz_r = g_uniforms[SS_U_HORIZON_RAD];
    if (horiz_r > 0.01f) {
        V3 oc = v3_sub(eye, v3(0.0f, 0.50f, 0.0f));
        float b = v3_dot(oc, ray);
        float c = v3_dot(oc, oc) - horiz_r * horiz_r;
        float d2 = v3_dot(oc, oc) - b * b;
        if (b < 0.0f && b * b - c > 0.0f) return v3(0.0f, 0.0f, 0.0f);    /* event horizon */
        float impact = ss_sqrt(ss_fmax(0.001f, d2));
        V3 closest = v3_add(oc, v3_mul(ray, -b));
        float bend_amt = (horiz_r * horiz_r * 0.42f) / (impact * impact + 0.02f);
        ray = v3_norm(v3_sub(ray, v3_mul(v3_norm(closest), bend_amt)));
    }

    const SsVessel *v = &g_scene.ves;
    V3 color;
    SsVHit vh;
    int hv = 0;
    V3 ol = eye, dl = ray;
    if (v->on) {
        ol = ss_to_local_pt(eye);
        dl = ss_to_local_dir(ray);
        hv = ss_vessel_hit(v, ol, dl, 0.05f, SS_M_ALL, &vh);
    }
    int hm = 0;
    V3 mcol = v3(0.0f, 0.0f, 0.0f);
    if (g_scene.has_volume || g_scene.law == 2) mcol = ss_shade_matter(eye, ray, pixel_fp, hv ? vh.t : 1e6f, &hm);
    if (hm) {
        color = mcol;
    } else if (hv) {
        SsWalk w;
        ss_walk(ol, dl, vh, 0, pixel_fp, &w);
        color = w.L;
    } else {
        int on;
        color = ss_studio_floor(eye, ray, &on);
    }

    if (horiz_r > 0.01f) {
        V3 oc = v3_sub(eye, v3(0.0f, 0.50f, 0.0f));
        float b = v3_dot(oc, ray);
        float impact = ss_sqrt(ss_fmax(0.0f, v3_dot(oc, oc) - b * b));
        float photon_ring = ss_peak(impact - horiz_r * 1.07f, 0.020f);
        color = v3_add(color, v3_mul(g_scene.pal1, photon_ring * 1.85f));
    }
    return color;
}


/* ── Mode 2: Universal Crystal Field Observer (96-Float Bytecode in g_harmonics) ─ */

typedef struct {
    int kind;
    int mat;
    V3 c;
    float sc, sm, m6, hue, br;
} SsCfPrim;

/* Mechanical primitives (kinds 5..7) and the homologation cutaway.
 *
 * A mechanical primitive occupies one form record; the record after it, when its kind is 0,
 * carries seven shape ratios (a kind-0 record is never drawn as a form):
 *   record i   : [+0] kind 5 | 6 | 7, [+1..+3] centre, [+4] scale (world length of the part's
 *                largest half-extent), [+5] variant, [+6] material, [+7] hue
 *   record i+1 : [+0] 0, [+1..+7] ratios r1..r7 (lengths as fractions of the scale)
 *     kind 5, turned body (axis = local y; lens: optical axis = local z)
 *       variant 0 housing : r1 outer radius, r2 half height, r3 bore radius, r4 chamfer
 *       variant 1 vessel  : r1 outer radius, r2 half height, r3 cavity radius, r4 chamfer, r5 floor
 *       variant 2 lens    : r1 aperture radius, r2 front sphere radius, r3 back sphere radius,
 *                           r4 centre thickness
 *     kind 6, plate in local xy (thickness along local z)
 *       variant 0 flexure : r1 half width, r2 half height, r3 half thickness, r4 frame wall,
 *                           r5 stage half width, r6 stage half height, r7 leaf thickness
 *                           (four symmetric leaf-spring bridges, flush with the stage ends)
 *       variant 1 bracket : r1 half width, r2 half height, r3 half thickness, r4 hole radius,
 *                           r5 hole offset x, r6 hole offset y, r7 slot half length
 *     kind 7, radial vanes (axis = local z)
 *       r1 tip radius, r2 hub radius, r3 bore radius, r4 half height, r5 vane thickness,
 *       r6 vane count (a count, not a length)
 * The part frame is the world frame turned by a fixed yaw about +y, so the local +x and +z faces
 * both look toward the observer.
 *
 * Slots [45] and [46] are context-typed. A field without a mechanical primitive reads them as the
 * observer eye and look heights, exactly as before. A field that holds one frames that part, and
 * [45] > 0.5 enables the cutaway: the half-space local x > [46] * scale is removed and the exposed
 * section is drawn hatched. */
typedef struct {
    int variant;
    float cut;   /* section plane offset along local x, world units */
    float r[8];  /* r[1..7] in world units (kind 7: r[6] is the vane count) */
} SsCfMech;

#define SS_MECH_YAW_C 0.82533561f /* cos(0.6) */
#define SS_MECH_YAW_S 0.56464247f /* sin(0.6) */

static struct {
    V3 sun_dir, cl_col;
    V3 sh_dc, sh_x, sh_y, sh_z; /* 26-pt strength-7 complementary octahedral cubature (mu_7) ambient irradiance */
    float max_y, top_y, ter_ceil;
    float freq, ridge, amp2, ox, oz, cov, ch, wind;
    float bx0, by0, bz0, bx1, by1, bz1, slack, far_thr;
    int terrain_on, n_prims;
    SsCfPrim prims[4];
    int mech_n, cut_on;          /* mechanical primitives present; homologation cutaway enabled */
    SsCfMech mech[4];            /* mech[i] belongs to prims[i] when that primitive is kind 5..7 */
} g_cf;

/* N3a march hints: surface distance of each pixel on the current scanline, plus the start hint and result of the ray in flight */
/* g_stage.row.cf_t overlays the stage arena inside SsOpticsRowTile (<= 16 KiB L1d). */
static float g_cf_t_hint = 0.0f;
static float g_cf_t_out = 22.0f;

/* Per-frame invariants of the crystal field: computed once per band, never per pixel */
static void ss_cf_prepare(void) {
    const V3 sun_col = v3(g_harmonics[10], g_harmonics[11], g_harmonics[12]);
    const V3 horizon = v3(g_harmonics[7], g_harmonics[8], g_harmonics[9]);
    g_cf.sun_dir = v3_norm(v3(g_harmonics[1], g_harmonics[2], g_harmonics[3]));
    g_cf.cl_col = v3_mix(horizon, v3_add(v3(0.95f, 0.96f, 0.98f), v3_mul(sun_col, 0.25f)), 0.65f);
    g_cf.terrain_on = g_harmonics[16] < 0.5f ? 0 : 1;
    g_cf.freq = g_harmonics[18] > 0.01f ? g_harmonics[18] : 0.30f;
    g_cf.ridge = ss_sat(g_harmonics[19]);
    g_cf.amp2 = 2.0f * g_harmonics[17];
    g_cf.ox = g_harmonics[47] * 0.25f;
    g_cf.oz = -(g_harmonics[47] * 0.18f);
    g_cf.cov = ss_sat(g_harmonics[26]);
    g_cf.ch = g_harmonics[27];
    g_cf.wind = g_harmonics[28];
    g_cf.ter_ceil = g_harmonics[17] * 1.25f;
    float legacy = g_cf.ter_ceil + g_harmonics[27] + 0.25f;
    float top_y = legacy;
    float sm_max = 0.0f;
    g_cf.n_prims = 0;
    g_cf.mech_n = 0;
    g_cf.cut_on = 0;
    g_cf.bx0 = 1e9f; g_cf.by0 = 1e9f; g_cf.bz0 = 1e9f;
    g_cf.bx1 = -1e9f; g_cf.by1 = -1e9f; g_cf.bz1 = -1e9f;
    for (int i = 0; i < 4; ++i) {
        const int o = 48 + i * 8;
        const int kind = (int)(g_harmonics[o] + 0.5f);
        if (g_harmonics[o] > 0.5f) {
            const float ltop = g_harmonics[o + 2] + g_harmonics[o + 4] * 1.6f;
            if (ltop > legacy) legacy = ltop;
        }
        if (kind <= 0) continue;
        SsCfPrim *pr = &g_cf.prims[g_cf.n_prims];
        g_cf.n_prims += 1;
        const float sc = g_harmonics[o + 4] > 0.04f ? g_harmonics[o + 4] : 0.4f;
        float ex, ey, ez, br;
        if (kind == 1) {
            ex = sc * 1.12f; ey = ex; ez = ex; br = ex;
        } else if (kind == 2) {
            ex = sc * 1.4f + 0.05f; ey = sc * 0.65f + 0.05f; ez = sc * 0.85f + 0.05f; br = sc * 1.77f + 0.05f;
        } else if (kind == 3) {
            ex = sc; ey = sc * 4.5f; ez = sc; br = sc * 4.62f;
        } else if (kind >= 5 && kind <= 7) {
            /* The normalized part fits the unit cube in its own frame; the yaw mixes x and z */
            ex = sc * 1.42f; ey = sc * 1.02f; ez = sc * 1.42f; br = sc * 1.75f;
        } else {
            ex = sc * 1.16f; ey = ex; ez = sc * 0.16f; br = ex;
        }
        pr->kind = kind;
        pr->mat = (int)(g_harmonics[o + 6] + 0.5f);
        pr->c = v3(g_harmonics[o + 1], g_harmonics[o + 2], g_harmonics[o + 3]);
        pr->sc = sc;
        pr->sm = g_harmonics[o + 5];
        pr->m6 = g_harmonics[o + 6];
        pr->hue = g_harmonics[o + 7];
        pr->br = br;
        if (kind >= 5 && kind <= 7) {
            /* Slot +5 is the variant of a mechanical primitive (no smooth blend); the ratio block,
             * when present, is the next record with kind 0. */
            static const float defaults[3][8] = {
                { 0.0f, 0.75f, 1.00f, 0.38f, 0.04f, 0.12f, 0.0f, 0.0f },
                { 0.0f, 1.00f, 0.50f, 0.20f, 0.12f, 0.30f, 0.30f, 0.02f },
                { 0.0f, 1.00f, 0.36f, 0.14f, 0.30f, 0.06f, 8.0f, 0.0f },
            };
            SsCfMech *m = &g_cf.mech[g_cf.n_prims - 1];
            const int nb = (i < 3 && g_harmonics[o + 8] < 0.5f && g_harmonics[o + 9] > 0.0f) ? o + 8 : -1;
            m->variant = (int)(g_harmonics[o + 5] + 0.5f);
            m->cut = g_harmonics[46] * sc;
            m->r[0] = 0.0f;
            for (int j = 1; j <= 7; ++j) {
                m->r[j] = (nb >= 0 ? g_harmonics[nb + j] : defaults[kind - 5][j]) * sc;
            }
            if (kind == 7) {
                const float count = nb >= 0 ? g_harmonics[nb + 6] : defaults[2][6];
                m->r[6] = ss_fmin(48.0f, ss_fmax(3.0f, ss_floor(count + 0.5f)));
            }
            pr->sm = 0.0f;
            g_cf.mech_n += 1;
        }
        if (pr->sm > sm_max) sm_max = pr->sm;
        if (pr->c.x - ex < g_cf.bx0) g_cf.bx0 = pr->c.x - ex;
        if (pr->c.y - ey < g_cf.by0) g_cf.by0 = pr->c.y - ey;
        if (pr->c.z - ez < g_cf.bz0) g_cf.bz0 = pr->c.z - ez;
        if (pr->c.x + ex > g_cf.bx1) g_cf.bx1 = pr->c.x + ex;
        if (pr->c.y + ey > g_cf.by1) g_cf.by1 = pr->c.y + ey;
        if (pr->c.z + ez > g_cf.bz1) g_cf.bz1 = pr->c.z + ez;
        if (pr->c.y + ey + 0.05f > top_y) top_y = pr->c.y + ey + 0.05f;
    }
    if (legacy > top_y) top_y = legacy;
    g_cf.max_y = legacy;
    g_cf.top_y = top_y;
    if (g_cf.mech_n) {
        /* A framed part can stand above half the ceiling height: rely on the exact slab test only */
        g_cf.max_y = 1.0e9f;
        g_cf.cut_on = g_harmonics[45] > 0.5f ? 1 : 0;
    }
    g_cf.slack = 0.75f * sm_max;
    g_cf.far_thr = 0.5f + g_cf.slack;

    /* Exact 26-point strength-7 complementary octahedral cubature (mu_7 = 9/35 mu_C + 2/7 mu_O + 16/35 mu_CO)
     * integrating sky + sun Mie + ground bounce radiance once per frame into degree-1 SH irradiance. */
    {
        const V3 zenith = v3(g_harmonics[4], g_harmonics[5], g_harmonics[6]);
        const V3 gnd_a = v3(g_harmonics[20], g_harmonics[21], g_harmonics[22]);
        const V3 gnd_b = v3(g_harmonics[23], g_harmonics[24], g_harmonics[25]);
        const V3 gnd_bounce = v3_mul(v3_mix(gnd_a, gnd_b, 0.5f), 0.34f);
        const int sky_on = g_harmonics[0] >= 0.5f ? 1 : 0;
        const float w_oct = 2.0f / (7.0f * 6.0f);
        const float w_cub = 9.0f / (35.0f * 8.0f);
        const float w_co  = 16.0f / (35.0f * 12.0f);
        const float inv_s2 = 0.70710678f;
        const float inv_s3 = 0.57735027f;

        V3 dc = v3(0.0f, 0.0f, 0.0f);
        V3 sx = v3(0.0f, 0.0f, 0.0f);
        V3 sy = v3(0.0f, 0.0f, 0.0f);
        V3 sz = v3(0.0f, 0.0f, 0.0f);

        for (int ix = -1; ix <= 1; ++ix) {
            for (int iy = -1; iy <= 1; ++iy) {
                for (int iz = -1; iz <= 1; ++iz) {
                    const int nz = (ix != 0) + (iy != 0) + (iz != 0);
                    if (nz == 0) continue;
                    const float sc_n = (nz == 1) ? 1.0f : ((nz == 2) ? inv_s2 : inv_s3);
                    const float w = (nz == 1) ? w_oct : ((nz == 2) ? w_co : w_cub);
                    const V3 d = v3((float)ix * sc_n, (float)iy * sc_n, (float)iz * sc_n);
                    V3 rad;
                    if (d.y >= 0.0f) {
                        if (sky_on) {
                            const float grad = ss_sqrt(d.y);
                            rad = v3_mix(horizon, zenith, grad);
                            const float mu = ss_fmax(0.0f, v3_dot(d, g_cf.sun_dir));
                            const float m2 = mu * mu;
                            rad = v3_add(rad, v3_mul(sun_col, m2 * m2 * 0.22f));
                        } else {
                            rad = v3(0.04f, 0.05f, 0.06f);
                        }
                    } else {
                        rad = v3_mix(gnd_bounce, v3(0.08f, 0.10f, 0.09f), 0.35f);
                    }
                    dc = v3_add(dc, v3_mul(rad, w));
                    sx = v3_add(sx, v3_mul(rad, w * d.x * 1.5f));
                    sy = v3_add(sy, v3_mul(rad, w * d.y * 1.5f));
                    sz = v3_add(sz, v3_mul(rad, w * d.z * 1.5f));
                }
            }
        }
        g_cf.sh_dc = v3_mul(dc, 0.52f);
        g_cf.sh_x  = v3_mul(sx, 0.42f);
        g_cf.sh_y  = v3_mul(sy, 0.48f);
        g_cf.sh_z  = v3_mul(sz, 0.42f);
    }
}

/* Conservative distance to the box enclosing every active primitive */
static inline float ss_cf_prims_bound(V3 p) {
    const float dx = ss_fmax(ss_fmax(g_cf.bx0 - p.x, p.x - g_cf.bx1), 0.0f);
    const float dy = ss_fmax(ss_fmax(g_cf.by0 - p.y, p.y - g_cf.by1), 0.0f);
    const float dz = ss_fmax(ss_fmax(g_cf.bz0 - p.z, p.z - g_cf.bz1), 0.0f);
    return ss_sqrt(dx * dx + dy * dy + dz * dz);
}

__attribute__((unused)) static inline float ss_cf_hash2(int ix, int iz) {
    uint32_t h = (uint32_t)ix * 374761393u + (uint32_t)iz * 668265263u + 0x27d4eb2du;
    h = (h ^ (h >> 13)) * 1274126177u;
    h ^= h >> 16;
    return (float)(h >> 8) * (1.0f / 16777216.0f);
}

static inline float ss_cf_noise2(float x, float z) {
    int ix = ss_ifloor(x), iz = ss_ifloor(z);
    float fx = x - (float)ix, fz = z - (float)iz;
    float ux = fx * fx * (3.0f - 2.0f * fx);
    float uz = fz * fz * (3.0f - 2.0f * fz);
    typedef uint32_t ss_u32x4 __attribute__((vector_size(16)));
    typedef int32_t ss_i32x4 __attribute__((vector_size(16)));
    typedef float ss_f32x4 __attribute__((vector_size(16)));
    const uint32_t hb = (uint32_t)ix * 374761393u + (uint32_t)iz * 668265263u + 0x27d4eb2du;
    ss_u32x4 hv = (ss_u32x4){ hb, hb, hb, hb } + (ss_u32x4){ 0u, 374761393u, 668265263u, 1043026656u };
    hv = (hv ^ (hv >> (ss_u32x4){ 13u, 13u, 13u, 13u })) * (ss_u32x4){ 1274126177u, 1274126177u, 1274126177u, 1274126177u };
    hv ^= hv >> (ss_u32x4){ 16u, 16u, 16u, 16u };
    hv = hv >> (ss_u32x4){ 8u, 8u, 8u, 8u };
    const ss_f32x4 hf = __builtin_convertvector((ss_i32x4)hv, ss_f32x4)
        * (ss_f32x4){ 1.0f / 16777216.0f, 1.0f / 16777216.0f, 1.0f / 16777216.0f, 1.0f / 16777216.0f };
    float a = hf[0];
    float b = hf[1];
    float c = hf[2];
    float d = hf[3];
    return ss_mix(ss_mix(a, b, ux), ss_mix(c, d, ux), uz);
}

static float ss_cf_fbm2(float x, float z, float ridge, int octaves) {
    float sum = 0.0f, amp = 0.52f, freq = 1.0f;
    for (int i = 0; i < octaves; ++i) {
        float n = ss_cf_noise2(x * freq, z * freq);
        if (ridge > 0.01f) {
            float rn = 1.0f - ss_abs(2.0f * n - 1.0f);
            n = ss_mix(n, rn * rn, ridge);
        }
        sum += amp * n;
        float nx = 0.80f * x - 0.60f * z + 13.7f;
        float nz = 0.60f * x + 0.80f * z + 7.3f;
        x = nx; z = nz;
        freq *= 2.03f;
        amp *= 0.49f;
    }
    return sum;
}

static float ss_cf_terrain_h(float x, float z, float time_s, int detailed) {
    if (!g_cf.terrain_on) return -10.0f;
    float h = (ss_cf_fbm2(x * g_cf.freq + g_cf.ox, z * g_cf.freq + g_cf.oz, g_cf.ridge, detailed ? 4 : 2) - 0.46f) * g_cf.amp2;
    if (detailed) {
        const float cov = g_cf.cov;
        if (cov > 0.05f) {
            const float ch = g_cf.ch;
            const float wind = g_cf.wind;
            float wave = ss_sin(x * 1.8f + z * 1.1f + time_s * (1.2f + wind * 0.9f)) * 0.5f + 0.5f;
            float tuft = ss_cf_noise2(x * 6.5f + wave * 0.35f, z * 6.5f - time_s * wind * 0.45f);
            h += cov * ch * (0.35f + 0.65f * tuft);
        }
    }
    return h;
}

static inline float ss_cf_smin(float a, float b, float k) {
    if (k <= 0.0001f) return a < b ? a : b;
    float h = ss_sat(0.5f + 0.5f * (b - a) / k);
    return ss_mix(b, a, h) - k * h * (1.0f - h);
}

/* |p| - half-extent pair -> exact distance to an axis-aligned rectangle (also the extrusion join) */
static inline float ss_sd_box2(float dx, float dy) {
    const float ox = ss_fmax(dx, 0.0f), oy = ss_fmax(dy, 0.0f);
    return ss_sqrt(ox * ox + oy * oy) + ss_fmin(ss_fmax(dx, dy), 0.0f);
}

/* atan2 in turns, within 7e-4 turns: enough to choose the nearest of N radial vanes (the two
 * candidates are equidistant on a sector bisector, so the distance field stays continuous) */
static inline float ss_atan2_turns(float y, float x) {
    const float ax = ss_abs(x), ay = ss_abs(y);
    const float mx = ss_fmax(ax, ay), mn = ss_fmin(ax, ay);
    const float t = mn / (mx + 1.0e-20f);
    float a = t * (0.125f + 0.04344930f * (1.0f - t)); /* atan(t) / 2 pi on [0, 1] */
    if (ay > ax) a = 0.25f - a;
    if (x < 0.0f) a = 0.5f - a;
    return y < 0.0f ? -a : a;
}

/* Distance bound to the whole (uncut) mechanical solid in its own frame */
static float ss_cf_mech_solid(int kind, const SsCfMech *m, float lx, float ly, float lz) {
    const float *r = m->r;
    if (kind == 5) {
        if (m->variant == 2) {
            const float rho2 = lx * lx + ly * ly;
            const float z1 = lz - (0.5f * r[4] - r[2]);
            const float z2 = lz - (r[3] - 0.5f * r[4]);
            const float d1 = ss_sqrt(rho2 + z1 * z1) - r[2];
            const float d2 = ss_sqrt(rho2 + z2 * z2) - r[3];
            return ss_fmax(ss_fmax(d1, d2), ss_sqrt(rho2) - r[1]);
        }
        const float rho = ss_sqrt(lx * lx + lz * lz);
        const float ax = rho - r[1], ay = ss_abs(ly) - r[2];
        const float d = ss_fmax(ss_sd_box2(ax, ay), (ax + ay + r[4]) * 0.70710678f);
        if (m->variant == 1) return ss_fmax(d, ss_fmin(r[3] - rho, ly - (r[5] - r[2])));
        return ss_fmax(d, r[3] - rho);
    }
    if (kind == 6) {
        const float ax = ss_abs(lx), ay = ss_abs(ly);
        float d2;
        if (m->variant == 1) {
            const float hx = ax - r[5], hy = ay - r[6];
            const float sx = ss_fmax(ax - r[7], 0.0f);
            const float holes = r[4] - ss_sqrt(hx * hx + hy * hy);
            const float slot = r[4] - ss_sqrt(sx * sx + ly * ly);
            d2 = ss_fmax(ss_sd_box2(ax - r[1], ay - r[2]), ss_fmax(holes, slot));
        } else {
            const float frame = ss_fmax(ss_sd_box2(ax - r[1], ay - r[2]),
                                        -ss_sd_box2(ax - (r[1] - r[4]), ay - (r[2] - r[4])));
            const float stage = ss_sd_box2(ax - r[5], ay - r[6]);
            const float half_l = 0.5f * (r[1] - r[4] - r[5]);
            const float leaf = ss_sd_box2(ss_abs(ax - (r[5] + half_l)) - (half_l + 0.02f * r[1]),
                                          ss_abs(ay - (r[6] - 0.5f * r[7])) - 0.5f * r[7]);
            d2 = ss_fmin(frame, ss_fmin(stage, leaf));
        }
        return ss_sd_box2(d2, ss_abs(lz) - r[3]);
    }
    {
        const float rho = ss_sqrt(lx * lx + ly * ly);
        const float n = r[6];
        const float ang = ss_floor(ss_atan2_turns(ly, lx) * n + 0.5f) / n;
        const float c = ss_sin_turns(ang + 0.25f), s = ss_sin_turns(ang);
        const float vx = lx * c + ly * s, vy = ly * c - lx * s;
        const float x0 = 0.85f * r[2];
        const float vane = ss_sd_box2(ss_abs(vx - 0.5f * (r[1] + x0)) - 0.5f * (r[1] - x0),
                                      ss_abs(vy) - 0.5f * r[5]);
        const float d2 = ss_fmax(ss_fmin(rho - r[2], vane), r[3] - rho);
        return ss_sd_box2(d2, ss_abs(lz) - r[4]);
    }
}

/* Mechanical primitive `i` at world offset q from its centre, with the cutaway half-space applied */
__attribute__((noinline)) static float ss_cf_mech_sdf(int i, V3 q) {
    const SsCfMech *m = &g_cf.mech[i];
    const float lx = q.x * SS_MECH_YAW_C + q.z * SS_MECH_YAW_S;
    const float lz = q.z * SS_MECH_YAW_C - q.x * SS_MECH_YAW_S;
    const float d = ss_cf_mech_solid(g_cf.prims[i].kind, m, lx, q.y, lz);
    return g_cf.cut_on ? ss_fmax(d, lx - m->cut) : d;
}

static float ss_cf_prims_sdf(V3 p, int detailed, int *out_mat, float *out_hue) {
    float best = 1e6f;
    int mat = 0;
    float hue = 0.0f;
    for (int i = 0; i < g_cf.n_prims; ++i) {
        const SsCfPrim *pr = &g_cf.prims[i];
        const int kind = pr->kind;
        V3 q = v3_sub(p, pr->c);
        const float sc = pr->sc;
        const float sm = pr->sm;
        const float qlen = ss_sqrt(v3_dot(q, q));
        /* Exact skip: beyond the smooth-min support this primitive cannot change the result */
        if (qlen - pr->br > best + (sm > 0.0f ? sm : 0.0f)) continue;
        float d = 1e6f;
        if (kind == 1) {
            float r = qlen - sc;
            if (detailed && r < sc * 0.35f && pr->m6 > 0.5f && pr->m6 < 1.5f) {
                r += (ss_cf_noise2(q.x * 4.2f + q.y * 2.7f, q.z * 4.2f) - 0.5f) * sc * 0.22f;
            }
            d = r;
        } else if (kind == 2) {
            float ax = ss_abs(q.x) - sc * 1.4f;
            float ay = ss_abs(q.y) - sc * 0.65f;
            float az = ss_abs(q.z) - sc * 0.85f;
            float ox = ss_fmax(ax, 0.0f), oy = ss_fmax(ay, 0.0f), oz = ss_fmax(az, 0.0f);
            d = ss_sqrt(ox * ox + oy * oy + oz * oz) + ss_fmin(ss_fmax(ax, ss_fmax(ay, az)), 0.0f) - 0.05f;
        } else if (kind == 3) {
            float dr = ss_sqrt(q.x * q.x + q.z * q.z) - sc;
            float dy = ss_abs(q.y) - sc * 4.5f;
            float ox = ss_fmax(dr, 0.0f), oy = ss_fmax(dy, 0.0f);
            d = ss_sqrt(ox * ox + oy * oy) + ss_fmin(ss_fmax(dr, dy), 0.0f);
        } else if (kind >= 5 && kind <= 7) {
            d = ss_cf_mech_sdf(i, q);
        } else {
            float r_xz = ss_sqrt(q.x * q.x + q.y * q.y) - sc;
            d = ss_sqrt(r_xz * r_xz + q.z * q.z) - sc * 0.16f;
        }
        if (d < best) {
            mat = pr->mat;
            hue = pr->hue;
        }
        best = ss_cf_smin(best, d, sm);
    }
    if (out_mat) *out_mat = mat;
    if (out_hue) *out_hue = hue;
    return best;
}

static V3 ss_cf_sky(V3 rd, float time_s) {
    if (g_harmonics[0] < 0.5f) return v3(0.0f, 0.0f, 0.0f);
    V3 sun_dir = g_cf.sun_dir;
    V3 zenith = v3(g_harmonics[4], g_harmonics[5], g_harmonics[6]);
    V3 horizon = v3(g_harmonics[7], g_harmonics[8], g_harmonics[9]);
    V3 sun_col = v3(g_harmonics[10], g_harmonics[11], g_harmonics[12]);

    float up = ss_sat(rd.y);
    float grad = ss_sqrt(up);
    V3 col = v3_mix(horizon, zenith, grad);

    float mu = ss_fmax(0.0f, v3_dot(rd, sun_dir));
    float mie = mu * mu;
    float mie4 = mie * mie;
    float disk = mie4 * mie4 * mie4 * mie4;
    col = v3_add(col, v3_mul(sun_col, mie4 * 0.24f + disk * 1.45f));

    const float cc = ss_sat(g_harmonics[14]);
    if (cc > 0.05f && rd.y > 0.03f) {
        float inv_y = 1.0f / (rd.y + 0.12f);
        float cu = rd.x * inv_y * 0.55f + time_s * 0.025f;
        float cv = rd.z * inv_y * 0.55f - time_s * 0.015f;
        float cn = ss_cf_fbm2(cu, cv, 0.0f, 2);
        float mask = ss_ramp(0.46f - cc * 0.22f, 0.82f, cn) * ss_sat(rd.y * 3.5f);
        col = v3_mix(col, g_cf.cl_col, mask * 0.62f);
    }
    return col;
}

/* Surface of a mechanical primitive at hit point p: brushed-metal body, or the hatched section
 * where the cutaway plane is the surface. Returns 0 when p lies on another form (or on a glass
 * body, which keeps the dielectric path). */
__attribute__((noinline)) static int ss_cf_mech_shade(V3 p, V3 n, V3 ray, float ndl, float sh, V3 amb,
                                                      V3 sun_col, float time_s, V3 *out) {
    int hit = -1, on_cut = 0;
    float best = 0.08f, sy = 0.0f, sz = 0.0f;
    for (int i = 0; i < g_cf.n_prims; ++i) {
        const SsCfPrim *pr = &g_cf.prims[i];
        if (pr->kind < 5 || pr->kind > 7) continue;
        const V3 q = v3_sub(p, pr->c);
        const float lx = q.x * SS_MECH_YAW_C + q.z * SS_MECH_YAW_S;
        const float lz = q.z * SS_MECH_YAW_C - q.x * SS_MECH_YAW_S;
        const float ds = ss_cf_mech_solid(pr->kind, &g_cf.mech[i], lx, q.y, lz);
        const float dc = g_cf.cut_on ? lx - g_cf.mech[i].cut : -1.0e6f;
        const float d = ss_abs(ss_fmax(ds, dc));
        if (d < best) {
            best = d;
            hit = i;
            on_cut = dc > ds ? 1 : 0;
            sy = q.y;
            sz = lz;
        }
    }
    if (hit < 0) return 0;
    const SsCfPrim *pr = &g_cf.prims[hit];
    if (pr->mat == 2 && !on_cut) return 0;
    const V3 alb = v3_mix(v3(0.50f, 0.49f, 0.48f), v3(0.78f, 0.79f, 0.82f), ss_sat(pr->hue));
    const float lit = ndl * sh;
    if (on_cut) {
        /* Section plane: matte fresh-cut stock under 45-degree hatching in the plane's own axes */
        const float u = ss_frac((sy + sz) * (5.0f / pr->sc));
        const float line = 1.0f - ss_ramp(0.21f, 0.27f, ss_abs(u - 0.5f));
        const float tone = ss_mix(1.16f, 0.46f, line);
        *out = v3(
            alb.x * tone * (amb.x + sun_col.x * lit),
            alb.y * tone * (amb.y + sun_col.y * lit),
            alb.z * tone * (amb.z + sun_col.z * lit)
        );
        return 1;
    }
    const float cos_v = ss_sat(-v3_dot(ray, n));
    const float f1 = 1.0f - cos_v, f2 = f1 * f1;
    const float fres = 0.58f + 0.42f * f2 * f2 * f1;
    const V3 rdir = v3_mirror(ray, n);
    V3 env = ss_cf_sky(rdir, time_s);
    if (rdir.y < 0.0f) {
        const V3 gnd = v3(
            0.5f * (g_harmonics[20] + g_harmonics[23]),
            0.5f * (g_harmonics[21] + g_harmonics[24]),
            0.5f * (g_harmonics[22] + g_harmonics[25])
        );
        env = v3_mix(env, gnd, ss_sat(-rdir.y * 4.0f));
    }
    const V3 hvec = v3_norm(v3_sub(g_cf.sun_dir, ray));
    float spec = ss_sat(v3_dot(n, hvec));
    spec *= spec; spec *= spec; spec *= spec; spec *= spec; spec *= spec; spec *= spec;
    const float glint = spec * sh * 0.9f;
    const float mirror = fres * 0.85f;
    *out = v3(
        alb.x * (0.42f * (amb.x + sun_col.x * lit) + env.x * mirror) + sun_col.x * glint,
        alb.y * (0.42f * (amb.y + sun_col.y * lit) + env.y * mirror) + sun_col.y * glint,
        alb.z * (0.42f * (amb.z + sun_col.z * lit) + env.z * mirror) + sun_col.z * glint
    );
    return 1;
}

static V3 ss_shade_crystal_field_ray(V3 eye, V3 ray) {
    const float time_s = g_uniforms[SS_U_TIME];
    const V3 sun_dir = g_cf.sun_dir;
    const V3 sun_col = v3(g_harmonics[10], g_harmonics[11], g_harmonics[12]);
    const float fog_k = g_harmonics[13];
    const int has_water = g_harmonics[32] > 0.5f ? 1 : 0;
    const float water_y = g_harmonics[33];
    const float exp_gain = g_harmonics[80] > 0.1f ? g_harmonics[80] : 1.0f;

    V3 sky_bg = ss_cf_sky(ray, time_s);
    g_cf_t_out = 22.0f;

    /* Exact upper-envelope sky early-out: rays strictly above terrain + SDF ceiling skip marching */
    const float max_y = g_cf.top_y;
    const float ter_ceil = g_cf.ter_ceil;
    if (ray.y > 0.22f && eye.y > g_cf.max_y * 0.5f) {
        return v3_mul(sky_bg, exp_gain);
    }

    float t = 0.12f;
    const float t_max = 22.0f;
    /* Analytic slab entry: nothing exists above the scene ceiling */
    if (eye.y > max_y) {
        if (ray.y >= 0.0f) return v3_mul(sky_bg, exp_gain);
        const float t_in = (eye.y - max_y) / -ray.y;
        if (t_in >= t_max) return v3_mul(sky_bg, exp_gain);
        if (t_in - 0.05f > t) t = t_in - 0.05f;
    }
    /* Analytic water horizon: anything beyond the water plane is hidden by it */
    if (g_cf_t_hint > t) t = g_cf_t_hint;
    float t_end = t_max;
    if (has_water && ray.y < -0.001f) {
        const float tw0 = (water_y - eye.y) / ray.y;
        if (tw0 > 0.06f && tw0 + 0.05f < t_end) t_end = tw0 + 0.05f;
    }
    int hit_kind = 0;
    int hit_mat = 0;
    float hit_hue = 0.0f;
    float t_hit = t_max;
    float hit_h0 = 0.0f;

    for (int step = 0; step < 36; ++step) {
        V3 p = v3_add(eye, v3_mul(ray, t));
        if (p.y > max_y + 0.5f && ray.y >= 0.0f) break;
        float dt = (p.y > ter_ceil + 0.35f)
            ? (p.y - ter_ceil)
            : (p.y - ss_cf_terrain_h(p.x, p.z, time_s, 0));
        int pmat = 0;
        float phue = 0.0f;
        float dp;
        const float db = g_cf.n_prims ? ss_cf_prims_bound(p) : 1e6f;
        if (db > g_cf.far_thr) dp = db - g_cf.slack;
        else dp = ss_cf_prims_sdf(p, 0, &pmat, &phue);
        float d = dt < dp ? dt : dp;
        if (d < 0.015f * (1.0f + 0.10f * t)) {
            /* N3a: the coarse march already proved which field cannot be the hit; skip it */
            const int far_p = db > g_cf.far_thr;
            const int high_t = p.y > ter_ceil + ss_fmax(0.0f, g_cf.cov * g_cf.ch) + 0.08f;
            float lo = t - ss_fmax(0.03f, d * 0.6f), hi = t;
            if (lo < 0.06f) lo = 0.06f;
            /* N3a: the bisection sample that became `hi` is the hit point itself; its terrain height
             * and primitive distance are kept instead of being evaluated a second time. */
            int hi_sampled = 0, hi_mat = 0;
            float hi_h = 0.0f, hi_dp = 1e6f, hi_hue = 0.0f;
            for (int b = 0; b < 3; ++b) {
                float mid = 0.5f * (lo + hi);
                V3 pm = v3_add(eye, v3_mul(ray, mid));
                float hm = 0.0f, dtm = 1e6f;
                if (!high_t) {
                    hm = ss_cf_terrain_h(pm.x, pm.z, time_s, 1);
                    dtm = pm.y - hm;
                }
                float dpm = far_p ? 1e6f : ss_cf_prims_sdf(pm, 1, &pmat, &phue);
                if ((dtm < dpm ? dtm : dpm) < 0.0f) {
                    hi = mid;
                    hi_sampled = 1;
                    hi_h = hm;
                    hi_dp = dpm;
                    hi_mat = pmat;
                    hi_hue = phue;
                } else {
                    lo = mid;
                }
            }
            t_hit = hi;
            V3 pf = v3_add(eye, v3_mul(ray, t_hit));
            float dtf = 1e6f, dpf = 1e6f;
            if (hi_sampled) {
                if (!high_t) {
                    hit_h0 = hi_h;
                    dtf = pf.y - hit_h0;
                }
                if (!far_p) {
                    dpf = hi_dp;
                    hit_mat = hi_mat;
                    hit_hue = hi_hue;
                }
            } else {
                if (!high_t) {
                    hit_h0 = ss_cf_terrain_h(pf.x, pf.z, time_s, 1);
                    dtf = pf.y - hit_h0;
                }
                if (!far_p) dpf = ss_cf_prims_sdf(pf, 1, &hit_mat, &hit_hue);
            }
            hit_kind = (dpf < dtf) ? 2 : 1;
            break;
        }
        t += ss_fmax(0.06f, d * 0.68f);
        if (t >= t_end) break;
    }

    int hit_water = 0;
    float t_water = t_max;
    if (has_water && ray.y < -0.001f) {
        float tw = (water_y - eye.y) / ray.y;
        if (tw > 0.06f && tw < t_hit) {
            hit_water = 1;
            t_water = tw;
        }
    }

    V3 col = sky_bg;
    float t_surf = t_max;

    if (hit_water) {
        t_surf = t_water;
        V3 pw = v3_add(eye, v3_mul(ray, t_water));
        float wfreq = g_harmonics[35] > 0.1f ? g_harmonics[35] : 4.2f;
        float wamp = g_harmonics[34];
        float w0 = ss_sin(pw.x * wfreq + time_s * 1.9f) * ss_cos(pw.z * wfreq * 0.85f - time_s * 1.4f);
        float w1 = ss_sin((pw.x * 0.7f - pw.z * 0.7f) * wfreq * 1.7f + time_s * 2.5f);
        V3 nw = v3_norm(v3(-(w0 * 0.6f + w1 * 0.4f) * wamp * 1.8f, 1.0f, -(w0 * 0.4f - w1 * 0.6f) * wamp * 1.8f));

        float cos_i = ss_sat(-v3_dot(ray, nw));
        float fres = ss_fresnel_dielectric(cos_i, g_harmonics[36] > 1.05f ? g_harmonics[36] : 1.333f);
        V3 refl = ss_cf_sky(v3_mirror(ray, nw), time_s);

        float bed_h = ss_cf_terrain_h(pw.x, pw.z, time_s, 0);
        float depth = ss_fmax(0.0f, water_y - bed_h);
        V3 ext = v3(
            ss_exp_minus(depth * g_harmonics[37] * 3.0f),
            ss_exp_minus(depth * g_harmonics[38] * 3.0f),
            ss_exp_minus(depth * g_harmonics[39] * 3.0f)
        );
        V3 bed_col = v3(g_harmonics[20], g_harmonics[21], g_harmonics[22]);
        V3 deep_tint = v3(g_harmonics[40], g_harmonics[41], g_harmonics[42]);
        V3 refr = v3(
            ss_mix(deep_tint.x, bed_col.x, ext.x),
            ss_mix(deep_tint.y, bed_col.y, ext.y),
            ss_mix(deep_tint.z, bed_col.z, ext.z)
        );
        V3 hvec = v3_norm(v3_sub(sun_dir, ray));
        float nh = ss_sat(v3_dot(nw, hvec));
        float spec = nh * nh; spec *= spec; spec *= spec; spec *= spec; spec *= spec;
        col = v3_add(v3_mix(refr, refl, ss_sat(fres * 1.15f + 0.08f)), v3_mul(sun_col, spec * 1.45f));
        float foam = (1.0f - ss_sat(depth * 7.5f)) * g_harmonics[43];
        col = v3_mix(col, v3(0.92f, 0.95f, 0.96f), foam * 0.55f);
    } else if (hit_kind > 0) {
        t_surf = t_hit;
        V3 p = v3_add(eye, v3_mul(ray, t_hit));
        const float eps = 0.018f * (1.0f + 0.05f * t_hit);
        V3 n;
        if (hit_kind == 1) {
            const float h0 = hit_h0;
            float hx = ss_cf_terrain_h(p.x + eps, p.z, time_s, 1) - h0;
            float hz = ss_cf_terrain_h(p.x, p.z + eps, time_s, 1) - h0;
            n = v3_norm(v3(-hx, eps, -hz));
        } else {
            float dx = ss_cf_prims_sdf(v3(p.x + eps, p.y, p.z), 1, 0, 0) - ss_cf_prims_sdf(v3(p.x - eps, p.y, p.z), 1, 0, 0);
            float dy = ss_cf_prims_sdf(v3(p.x, p.y + eps, p.z), 1, 0, 0) - ss_cf_prims_sdf(v3(p.x, p.y - eps, p.z), 1, 0, 0);
            float dz = ss_cf_prims_sdf(v3(p.x, p.y, p.z + eps), 1, 0, 0) - ss_cf_prims_sdf(v3(p.x, p.y, p.z - eps), 1, 0, 0);
            n = v3_norm(v3(dx, dy, dz));
        }

        /* Fast 8-step soft shadow ray: only where the sun term can reach the pixel */
        const float ndl = ss_sat(v3_dot(n, sun_dir));
        float sh = 1.0f;
        if (ndl > 0.0f && (hit_kind == 1 || (hit_mat != 2 && hit_mat != 4))) {
            float ts = 0.14f;
            for (int s = 0; s < 8; ++s) {
                V3 ps = v3_add(p, v3_mul(sun_dir, ts));
                if (sun_dir.y >= 0.0f && ps.y > max_y + 0.25f * ts) break;
                /* Above the terrain ceiling with a saturated penumbra term: no noise needed */
                const float clr = ps.y - ter_ceil;
                float ds_t = (clr * 4.2f >= ts) ? clr : ps.y - ss_cf_terrain_h(ps.x, ps.z, time_s, 0);
                float ds_p;
                const float db = g_cf.n_prims ? ss_cf_prims_bound(ps) - g_cf.slack : 1e6f;
                if (db > 0.25f * ts + 0.02f) ds_p = db;
                else ds_p = ss_cf_prims_sdf(ps, 0, 0, 0);
                float ds = ds_t < ds_p ? ds_t : ds_p;
                if (ds < 0.01f) { sh = 0.18f; break; }
                sh = ss_fmin(sh, 0.18f + 0.82f * ss_sat(4.2f * ds / ts));
                ts += ss_fmax(0.18f, ds * 0.85f);
                if (ts > 7.5f) break;
            }
        }

        V3 amb = v3(
            ss_fmax(0.02f, g_cf.sh_dc.x + g_cf.sh_x.x * n.x + g_cf.sh_y.x * n.y + g_cf.sh_z.x * n.z),
            ss_fmax(0.02f, g_cf.sh_dc.y + g_cf.sh_x.y * n.x + g_cf.sh_y.y * n.y + g_cf.sh_z.y * n.z),
            ss_fmax(0.02f, g_cf.sh_dc.z + g_cf.sh_x.z * n.x + g_cf.sh_y.z * n.y + g_cf.sh_z.z * n.z)
        );

        V3 alb;
        if (hit_kind == 1) {
            V3 ca = v3(g_harmonics[20], g_harmonics[21], g_harmonics[22]);
            V3 cb = v3(g_harmonics[23], g_harmonics[24], g_harmonics[25]);
            float patch = ss_cf_fbm2(p.x * 0.75f, p.z * 0.75f, 0.0f, 2);
            float slope_mix = ss_sat(n.y * 0.65f + patch * 0.55f);
            alb = v3_mix(ca, cb, slope_mix);

            const float cov = ss_sat(g_harmonics[26]);
            if (cov > 0.15f) {
                const float wind = g_harmonics[28];
                float gust = 0.5f + 0.5f * ss_sin(p.x * 1.4f + p.z * 0.9f + time_s * (1.1f + wind * 0.8f));
                alb = v3_mul(alb, 0.84f + 0.34f * gust);
                float fl = ss_cf_noise2(p.x * 11.5f + 3.1f, p.z * 11.5f - 2.7f);
                float f_thr = 0.93f - ss_sat(g_harmonics[44]) * 0.10f;
                if (fl > f_thr) {
                    V3 fl_col = v3(g_harmonics[29], g_harmonics[30], g_harmonics[31]);
                    alb = v3_mix(alb, fl_col, ss_ramp(f_thr, f_thr + 0.045f, fl));
                }
            }
            col = v3(
                alb.x * (amb.x + sun_col.x * ndl * sh * 1.05f),
                alb.y * (amb.y + sun_col.y * ndl * sh * 1.05f),
                alb.z * (amb.z + sun_col.z * ndl * sh * 1.05f)
            );
        } else {
            if (g_cf.mech_n && ss_cf_mech_shade(p, n, ray, ndl, sh, amb, sun_col, time_s, &col)) {
                /* mechanical body or hatched homologation section */
            } else if (hit_mat == 2) {
                float cos_v = ss_sat(-v3_dot(ray, n));
                float fr = ss_fresnel_dielectric(cos_v, 1.52f);
                V3 r_sky = ss_cf_sky(v3_mirror(ray, n), time_s);
                V3 t_sky = ss_cf_sky(v3_refract(ray, n, 1.0f / 1.52f), time_s);
                col = v3_mix(v3_mul(t_sky, 0.92f), r_sky, ss_sat(fr + 0.12f));
                if (g_harmonics[85] > 0.05f) {
                    col = ss_film_tint(col, cos_v, 2.2f + hit_hue * 2.0f, g_harmonics[85]);
                }
            } else if (hit_mat == 4) {
                V3 em = v3(0.55f + 0.45f * ss_cos(hit_hue * 6.28f), 0.72f, 0.85f + 0.15f * ss_sin(hit_hue * 6.28f));
                col = v3_mul(em, 1.35f + 0.4f * ndl);
            } else {
                alb = (hit_mat == 1)
                    ? v3(0.10f + 0.08f * hit_hue, 0.30f + 0.14f * hit_hue, 0.09f)
                    : v3(0.56f, 0.53f, 0.48f);
                col = v3(
                    alb.x * (amb.x + sun_col.x * ndl * sh * 1.1f),
                    alb.y * (amb.y + sun_col.y * ndl * sh * 1.1f),
                    alb.z * (amb.z + sun_col.z * ndl * sh * 1.1f)
                );
            }
        }
    }

    g_cf_t_out = t_surf;
    if (fog_k > 0.0005f && t_surf < t_max) {
        float fog = 1.0f - ss_exp_minus(t_surf * fog_k);
        col = v3_mix(col, sky_bg, ss_sat(fog));
    }
    return v3_mul(col, exp_gain);
}

/* ── Scanline Span Renderer [y_start, y_end) -> RGBA8888 ─────────────────── */

typedef struct {
    V3 base;                    /* fwd + up * lens * v */
    int has_floor;              /* scanline sees the plinth plane */
    float px0, pz0, dpx, dpz;   /* plinth point of pixel x: (px0 + x * dpx, pz0 + x * dpz) */
    int fx0, fx1;               /* exact plinth disc span */
    int dx0, dx1;               /* detailed plinth interval: photon map lookups and the satin mirror image */
    int sx0, sx1;               /* satin mirror-image interval inside it */
    int qx0, qx1;               /* per-pixel ray interval (everything standing above the plinth) */
} SsRow;

static void ss_row_setup(uint32_t y, SsRow *r) {
    const int w = (int)g_scene.width;
    float v_ndc = 1.0f - 2.0f * (((float)y + 0.5f) * g_scene.inv_h);
    r->base = v3_add(g_scene.fwd, v3_mul(g_scene.up, g_scene.lens * v_ndc));
    r->has_floor = 0;
    r->fx0 = 0; r->fx1 = 0;
    r->dx0 = 0; r->dx1 = 0;
    r->sx0 = 0; r->sx1 = 0;
    r->qx0 = 0; r->qx1 = 0;

    if (!g_scene.straight) {
        ss_aperture_chord(y, &r->qx0, &r->qx1);
        return;
    }

    float dlo = 1e9f, dhi = -1e9f;      /* caustic-lit interval in pixel units */
    if (r->base.y < -1e-5f) {
        /* right.y == 0, so the plinth parameter is constant along the scanline */
        float s = -g_scene.eye.y / r->base.y;
        V3 a = v3_add(g_scene.eye, v3_mul(r->base, s));
        float bux = s * g_scene.lens_u * g_scene.right.x;
        float buz = s * g_scene.lens_u * g_scene.right.z;
        r->dpx = bux * (2.0f * g_scene.inv_w);
        r->dpz = buz * (2.0f * g_scene.inv_w);
        r->px0 = a.x + bux * (g_scene.inv_w - 1.0f);
        r->pz0 = a.z + buz * (g_scene.inv_w - 1.0f);
        float qa = r->dpx * r->dpx + r->dpz * r->dpz;
        float qb = 2.0f * (r->px0 * r->dpx + r->pz0 * r->dpz);
        float qc = r->px0 * r->px0 + r->pz0 * r->pz0 - (SS_FLOOR_R - 1e-4f) * (SS_FLOOR_R - 1e-4f);
        float disc = qb * qb - 4.0f * qa * qc;
        if (qa > 1e-20f && disc > 0.0f) {
            float sq = ss_sqrt(disc);
            float xa = (-qb - sq) / (2.0f * qa), xb = (-qb + sq) / (2.0f * qa);
            int x0 = ss_ifloor(xa) + 1, x1 = ss_ifloor(xb) + 1;
            if (x0 < 0) x0 = 0;
            if (x1 > w) x1 = w;
            if (x1 > x0) {
                r->has_floor = 1;
                r->fx0 = x0; r->fx1 = x1;
                if (g_scene.has_detail) {
                    float lo = (float)x0, hi = (float)x1;
                    if (ss_abs(r->dpx) > 1e-12f) {
                        float u0 = (g_scene.det_x0 - r->px0) / r->dpx, u1 = (g_scene.det_x1 - r->px0) / r->dpx;
                        if (u0 > u1) { float t = u0; u0 = u1; u1 = t; }
                        if (u0 > lo) lo = u0;
                        if (u1 < hi) hi = u1;
                    } else if (r->px0 < g_scene.det_x0 || r->px0 > g_scene.det_x1) { hi = lo - 1.0f; }
                    if (ss_abs(r->dpz) > 1e-12f) {
                        float u0 = (g_scene.det_z0 - r->pz0) / r->dpz, u1 = (g_scene.det_z1 - r->pz0) / r->dpz;
                        if (u0 > u1) { float t = u0; u0 = u1; u1 = t; }
                        if (u0 > lo) lo = u0;
                        if (u1 < hi) hi = u1;
                    } else if (r->pz0 < g_scene.det_z0 || r->pz0 > g_scene.det_z1) { hi = lo - 1.0f; }
                    if (hi > lo) { dlo = lo - 1.0f; dhi = hi + 2.0f; }
                }
            }
        }
    }

    if (dhi > dlo) {
        int d0 = ss_ifloor(dlo), d1 = ss_ifloor(dhi) + 1;
        if (d0 < r->fx0) d0 = r->fx0;
        if (d1 > r->fx1) d1 = r->fx1;
        if (d1 > d0) { r->dx0 = d0; r->dx1 = d1; }
    }
    if (r->has_floor && g_scene.has_mir && (int)y >= g_scene.mir_y0 && (int)y < g_scene.mir_y1) {
        int s0 = g_scene.mir_x0 > r->fx0 ? g_scene.mir_x0 : r->fx0;
        int s1 = g_scene.mir_x1 < r->fx1 ? g_scene.mir_x1 : r->fx1;
        if (s1 > s0) {
            r->sx0 = s0; r->sx1 = s1;
            if (r->dx1 > r->dx0) {
                if (s0 < r->dx0) r->dx0 = s0;
                if (s1 > r->dx1) r->dx1 = s1;
            } else {
                r->dx0 = s0; r->dx1 = s1;
            }
        }
    }
    int q0 = w, q1 = 0;
    if (g_scene.has_obj && (int)y >= g_scene.obj_y0 && (int)y < g_scene.obj_y1 && g_scene.obj_x1 > g_scene.obj_x0) {
        if (g_scene.obj_x0 < q0) q0 = g_scene.obj_x0;
        if (g_scene.obj_x1 > q1) q1 = g_scene.obj_x1;
    }
    if (q1 > q0) { r->qx0 = q0; r->qx1 = q1; }

    /* Everything outside the aperture chord of this scanline is #000000 */
    int ax0, ax1;
    ss_aperture_chord(y, &ax0, &ax1);
    if (r->has_floor) {
        if (r->fx0 < ax0) r->fx0 = ax0;
        if (r->fx1 > ax1) r->fx1 = ax1;
        if (r->fx1 <= r->fx0) { r->has_floor = 0; r->fx0 = 0; r->fx1 = 0; }
    }
    if (r->qx1 > r->qx0) {
        if (r->qx0 < ax0) r->qx0 = ax0;
        if (r->qx1 > ax1) r->qx1 = ax1;
        if (r->qx1 <= r->qx0) { r->qx0 = 0; r->qx1 = 0; }
    }
}

/* Smooth plinth outside the photon-lit rectangle: radial table x 10 cm calibration grid */
static void ss_fill_plinth(const SsRow *r, int x0, int x1, int base_x) {
    const float scale = g_scene.lut_scale;
    const float top = (float)(SS_LUT_N - 1);
    for (int x = x0; x < x1; ++x) {
        const int lx = x - base_x;
        float fx = (float)x;
        float px = r->px0 + fx * r->dpx, pz = r->pz0 + fx * r->dpz;
        float f = (px * px + pz * pz) * scale;
        if (f > top) f = top;
        int i = (int)f;
        float t = f - (float)i;
        float lum = g_lut[i] + t * (g_lut[i + 1] - g_lut[i]);
        float gx = ss_abs(ss_frac(px * 5.0f + 0.5f) - 0.5f);
        float gz = ss_abs(ss_frac(pz * 5.0f + 0.5f) - 0.5f);
        float grid = ss_fmax(ss_peak(gx, 0.012f), ss_peak(gz, 0.012f));
        lum *= 1.0f - 0.12f * grid;
        g_stage.row.r[lx] = lum * 0.88f;
        g_stage.row.g[lx] = lum * 0.98f;
        g_stage.row.b[lx] = lum * 1.08f;
    }
}

/* Photon-lit plinth: the same table, the key-light shadow and the transmitted R, G, B flux read
 * from the map wherever its coarse occupancy grid reports light or shadow */
static void ss_fill_plinth_detail(const SsRow *r, int x0, int x1, int base_x) {
    const int N = SS_OPT_CAUSTIC_N;
    const float scale = g_scene.lut_scale;
    const float top = (float)(SS_LUT_N - 1);
    const float cs = g_scene.caust_scale, mx = g_scene.caust_min_x, mz = g_scene.caust_min_z;
    const float gm1 = g_scene.caust_gain - 1.0f;
    for (int x = x0; x < x1; ++x) {
        const int lx = x - base_x;
        float fx = (float)x;
        float px = r->px0 + fx * r->dpx, pz = r->pz0 + fx * r->dpz;
        float f = (px * px + pz * pz) * scale;
        if (f > top) f = top;
        int i = (int)f;
        float t = f - (float)i;
        float lum = g_lut[i] + t * (g_lut[i + 1] - g_lut[i]);
        float gx = ss_abs(ss_frac(px * 5.0f + 0.5f) - 0.5f);
        float gz = ss_abs(ss_frac(pz * 5.0f + 0.5f) - 0.5f);
        float grid = ss_fmax(ss_peak(gx, 0.012f), ss_peak(gz, 0.012f));
        lum *= 1.0f - 0.12f * grid;
        float cr = 0.0f, cg = 0.0f, cb = 0.0f;
        const float mu = (px - mx) * cs, mv = (pz - mz) * cs;
        if (mu > 0.0f && mv > 0.0f && mu < (float)(N - 1) && mv < (float)(N - 1)) {
            const int ix = (int)mu, iz = (int)mv;
            if (g_caus_occ[(iz >> 2) * SS_OCC_N + (ix >> 2)]) {
                const float fu = mu - (float)ix, fv = mv - (float)iz;
                const float *p = g_caustic + (iz * N + ix) * 4;
                const float *q = p + N * 4;
                const float w00 = (1.0f - fu) * (1.0f - fv), w10 = fu * (1.0f - fv), w01 = (1.0f - fu) * fv, w11 = fu * fv;
                cr = p[0] * w00 + p[4] * w10 + q[0] * w01 + q[4] * w11;
                cg = p[1] * w00 + p[5] * w10 + q[1] * w01 + q[5] * w11;
                cb = p[2] * w00 + p[6] * w10 + q[2] * w01 + q[6] * w11;
                const float sh = p[3] * w00 + p[7] * w10 + q[3] * w01 + q[7] * w11;
                lum *= 1.0f - SS_KEY_SHADOW * ss_sat(sh);
                if (gm1 != 0.0f) {
                    cr *= 1.0f + gm1 * (cr - 1.0f) / (cr + 1.0f);
                    cg *= 1.0f + gm1 * (cg - 1.0f) / (cg + 1.0f);
                    cb *= 1.0f + gm1 * (cb - 1.0f) / (cb + 1.0f);
                }
                const float e = g_lut_e[i] + t * (g_lut_e[i + 1] - g_lut_e[i]);
                cr *= e; cg *= e; cb *= e;
            }
        }
        if (x >= r->sx0 && x < r->sx1) {
            const float r2 = px * px + pz * pz;
            if (r2 > g_scene.ves.rb * g_scene.ves.rb) {
                const float u_ndc = 2.0f * ((fx + 0.5f) * g_scene.inv_w) - 1.0f;
                const V3 sh = ss_plinth_sheen(px, pz, r2, v3_add(r->base, v3_mul(g_scene.right, g_scene.lens_u * u_ndc)));
                if (sh.x + sh.y + sh.z > 0.0f) {
                    const float vig = ss_ramp(1.95f, 0.48f, ss_sqrt(r2));
                    cr += sh.x * vig; cg += sh.y * vig; cb += sh.z * vig;
                }
            }
        }
        g_stage.row.r[lx] = lum * 0.88f + cr;
        g_stage.row.g[lx] = lum * 0.98f + cg;
        g_stage.row.b[lx] = lum * 1.08f + cb;
    }
}

/* Plinth span [x0, x1): table fill, with the map-lit interval [dx0, dx1) taking the detail path */
static void ss_fill_floor(const SsRow *r, int x0, int x1, int base_x) {
    if (r->dx1 <= r->dx0) { ss_fill_plinth(r, x0, x1, base_x); return; }
    int d0 = r->dx0 < x0 ? x0 : (r->dx0 > x1 ? x1 : r->dx0);
    int d1 = r->dx1 < x0 ? x0 : (r->dx1 > x1 ? x1 : r->dx1);
    if (d0 > x0) ss_fill_plinth(r, x0, d0, base_x);
    if (d1 > d0) ss_fill_plinth_detail(r, d0, d1, base_x);
    if (x1 > d1) ss_fill_plinth(r, d1, x1, base_x);
}

/* Aperture window on linear radiance, soft-shouldered filmic response, TPDF dither whose
 * amplitude scales to zero at zero (so exact zero stays #000000) -> RGBA8888 */
static uint32_t ss_pack_span(uint32_t *restrict row32, uint32_t y, int x0, int x1, int base_x) {
    uint32_t lit = 0;
    const float *restrict rr = g_stage.row.r;
    const float *restrict gg = g_stage.row.g;
    const float *restrict bb = g_stage.row.b;
    const float ady = ((float)y + 0.5f) - g_scene.ap_cy;
    for (int x = x0; x < x1; ++x) {
        const int lx = x - base_x;
        const float ap = ss_aperture_weight(((float)x + 0.5f) - g_scene.ap_cx, ady);
        uint32_t h1 = ((uint32_t)x * 0x1f123bb5u) ^ (y * 0x5f356495u) ^ 0x9e3779b9u;
        h1 ^= h1 >> 15; h1 *= 0x85ebca6bu; h1 ^= h1 >> 13;
        uint32_t h2 = h1 * 0xc2b2ae35u; h2 ^= h2 >> 16;
        float dth = ((float)(int32_t)(h1 & 0xffffu) - (float)(int32_t)(h2 & 0xffffu)) * (0.75f / (255.0f * 65535.0f));
        float r = (rr[lx] > 0.0f ? rr[lx] : 0.0f) * ap;
        float g = (gg[lx] > 0.0f ? gg[lx] : 0.0f) * ap;
        float b = (bb[lx] > 0.0f ? bb[lx] : 0.0f) * ap;
        r = (r * (2.40f * r + 0.13f)) / (r * (2.32f * r + 0.85f) + 0.14f);
        g = (g * (2.40f * g + 0.13f)) / (g * (2.32f * g + 0.85f) + 0.14f);
        b = (b * (2.40f * b + 0.13f)) / (b * (2.32f * b + 0.85f) + 0.14f);
        r = __builtin_sqrtf(r < 1.0f ? r : 1.0f);
        g = __builtin_sqrtf(g < 1.0f ? g : 1.0f);
        b = __builtin_sqrtf(b < 1.0f ? b : 1.0f);
        float kr = r * 24.0f, kg = g * 24.0f, kb = b * 24.0f;
        r += dth * (kr < 1.0f ? kr : 1.0f);
        g += dth * (kg < 1.0f ? kg : 1.0f);
        b += dth * (kb < 1.0f ? kb : 1.0f);
        r = r < 0.0f ? 0.0f : (r > 1.0f ? 1.0f : r);
        g = g < 0.0f ? 0.0f : (g > 1.0f ? 1.0f : g);
        b = b < 0.0f ? 0.0f : (b > 1.0f ? 1.0f : b);
        uint32_t qr = (uint32_t)(int32_t)(r * 255.0f + 0.5f);
        uint32_t qg = (uint32_t)(int32_t)(g * 255.0f + 0.5f);
        uint32_t qb = (uint32_t)(int32_t)(b * 255.0f + 0.5f);
        row32[x] = qr | (qg << 8) | (qb << 16) | 0xff000000u;
        lit += ((qr | qg | qb) > 4u) ? 1u : 0u;
    }
    return lit;
}

/* L1d-tiled floor fill + pack over [x0, x1) in <= 512-px chunks */
static uint32_t ss_fill_and_pack_floor(uint32_t *restrict row32, const SsRow *r,
                                       uint32_t y, int x0, int x1) {
    uint32_t lit = 0;
    for (int t0 = x0; t0 < x1; t0 += SS_OPT_TILE_W) {
        int t1 = t0 + SS_OPT_TILE_W;
        if (t1 > x1) t1 = x1;
        ss_fill_floor(r, t0, t1, t0);
        lit += ss_pack_span(row32, y, t0, t1, t0);
    }
    return lit;
}

/* Mode 2: one full crystal-field ray through the centre of pixel x of this scanline */
static void ss_cf_shade_px(const SsRow *r, int x, int base_x) {
    const int lx = x - base_x;
    const float u_ndc = 2.0f * (((float)x + 0.5f) * g_scene.inv_w) - 1.0f;
    const V3 ray = v3_norm(v3_add(r->base, v3_mul(g_scene.right, g_scene.lens_u * u_ndc)));
    const V3 hdr = ss_shade_crystal_field_ray(g_scene.eye, ray);
    g_stage.row.r[lx] = hdr.x;
    g_stage.row.g[lx] = hdr.y;
    g_stage.row.b[lx] = hdr.z;
    g_stage.row.cf_t[lx] = g_cf_t_out;
}

/* Mode 2: full ray for a midpoint whose two anchors at distance d disagree in colour. Where their
 * surface distances agree, the march starts just in front of the nearer one. */
static void ss_cf_shade_px_h(const SsRow *r, int x, int d, int base_x) {
    float hint = 0.0f;
    if (x - d >= r->qx0 && x + d < r->qx1) {
        const int lx = x - base_x;
        const float a = g_stage.row.cf_t[lx - d], b = g_stage.row.cf_t[lx + d];
        const float m = a < b ? a : b;
        const float fd = (float)d;
        if (m > 0.5f && ss_abs(a - b) <= 0.02f * fd * m + 0.02f) {
            hint = m * (0.97f - 0.04f * fd) - 0.10f - 0.05f * fd;
        }
    }
    g_cf_t_hint = hint;
    ss_cf_shade_px(r, x, base_x);
    g_cf_t_hint = 0.0f;
}

uint32_t ss_opt_render_rows(uint32_t y_start, uint32_t y_end, uint8_t *dst_rgba) {
    if (!dst_rgba || g_scene.width == 0 || g_scene.height == 0) return 0;
    if (y_start >= g_scene.height) return 0;
    if (y_end > g_scene.height) y_end = g_scene.height;
    if (y_end <= y_start) return 0;

    const int w = (int)g_scene.width;
    const float pixel_fp = (2.0f * g_scene.lens) * g_scene.inv_h;
    const int is_still = (g_scene.mode == 0);
    if (g_scene.mode == 3) return ss_splat_render_rows(y_start, y_end, dst_rgba);
    uint32_t lit_pixels = 0;
    if (g_scene.mode == 2) ss_cf_prepare();

    for (uint32_t y = y_start; y < y_end; ++y) {
        uint32_t *row32 = (uint32_t *)(void *)(dst_rgba + (size_t)(y - y_start) * (size_t)w * 4u);
        SsRow r;
        ss_row_setup(y, &r);

        int lo = w, hi = 0;
        if (r.has_floor) { lo = r.fx0; hi = r.fx1; }
        if (r.qx1 > r.qx0) {
            if (r.qx0 < lo) lo = r.qx0;
            if (r.qx1 > hi) hi = r.qx1;
        }
        if (hi <= lo) {
            for (int x = 0; x < w; ++x) row32[x] = 0xff000000u;
            continue;
        }
        for (int x = 0; x < lo; ++x) row32[x] = 0xff000000u;
        for (int x = hi; x < w; ++x) row32[x] = 0xff000000u;

        /* 1. plinth on both sides of the per-pixel ray interval (tiled <= 16 KiB L1d) */
        if (r.has_floor) {
            int a1 = (r.qx1 > r.qx0) ? (r.qx0 < r.fx1 ? r.qx0 : r.fx1) : r.fx1;
            if (a1 > r.fx0) lit_pixels += ss_fill_and_pack_floor(row32, &r, y, r.fx0, a1);
            if (r.qx1 > r.qx0) {
                int b0 = r.qx1 > r.fx0 ? r.qx1 : r.fx0;
                if (r.fx1 > b0) lit_pixels += ss_fill_and_pack_floor(row32, &r, y, b0, r.fx1);
                if (r.fx1 < r.qx0) {
                    for (int x = r.fx1; x < r.qx0; ++x) row32[x] = 0xff000000u;
                } else if (r.qx1 < r.fx0) {
                    for (int x = r.qx1; x < r.fx0; ++x) row32[x] = 0xff000000u;
                }
            }
        }

        /* 2 & 3. per-pixel rays + horizontal edge refinement in L1d-resident 512-px tiles */
        const int qlen = r.qx1 - r.qx0;
        if (qlen > 0) {
            const int use_cf = (g_scene.mode == 2 && qlen > 4);
            const int do_edge = (qlen > 2);
            const int budget = (g_scene.mode == 2) ? (qlen / 12 + 4) : (qlen / 4 + 8);
            int flagged = 0;
            int has_carry = 0;
            uint8_t carry_edge = 0;
            float carry_r = 0.0f, carry_g = 0.0f, carry_b = 0.0f, carry_t = 0.0f;

            for (int t0 = r.qx0; t0 < r.qx1; t0 += SS_OPT_TILE_W) {
                int t1 = t0 + SS_OPT_TILE_W;
                if (t1 > r.qx1) t1 = r.qx1;
                const int has_right = (t1 < r.qx1);
                const int shade_end = has_right ? (t1 + 1) : t1;

                if (use_cf) {
                    int x_anchor = t0;
                    if (has_carry) {
                        g_stage.row.r[0] = carry_r;
                        g_stage.row.g[0] = carry_g;
                        g_stage.row.b[0] = carry_b;
                        g_stage.row.cf_t[0] = carry_t;
                        x_anchor = t0 + 8;
                    }
                    for (int x = x_anchor; x < shade_end; x += 8) ss_cf_shade_px(&r, x, t0);
                    /* N3a level 3: stride-4 midpoints */
                    for (int x = t0 + 4; x < t1; x += 8) {
                        const int lx = x - t0;
                        int filled = 0;
                        if (x + 4 < r.qx1) {
                            const float er0 = g_stage.row.r[lx - 4], er1 = g_stage.row.r[lx + 4];
                            const float eg0 = g_stage.row.g[lx - 4], eg1 = g_stage.row.g[lx + 4];
                            const float eb0 = g_stage.row.b[lx - 4], eb1 = g_stage.row.b[lx + 4];
                            const float eda = ss_abs(er0 - er1) + ss_abs(eg0 - eg1) + ss_abs(eb0 - eb1);
                            const float esm = er0 + er1 + eg0 + eg1 + eb0 + eb1;
                            if (eda <= 0.002f + 0.010f * esm) {
                                g_stage.row.r[lx] = 0.5f * (er0 + er1);
                                g_stage.row.g[lx] = 0.5f * (eg0 + eg1);
                                g_stage.row.b[lx] = 0.5f * (eb0 + eb1);
                                g_stage.row.cf_t[lx] = ss_fmin(g_stage.row.cf_t[lx - 4], g_stage.row.cf_t[lx + 4]);
                                filled = 1;
                            }
                        }
                        if (!filled) ss_cf_shade_px_h(&r, x, 4, t0);
                    }
                    /* N3a level 2: stride-2 midpoints */
                    for (int x = t0 + 2; x < t1; x += 4) {
                        const int lx = x - t0;
                        if (x + 2 < r.qx1) {
                            const float cr0 = g_stage.row.r[lx - 2], cr1 = g_stage.row.r[lx + 2];
                            const float cg0 = g_stage.row.g[lx - 2], cg1 = g_stage.row.g[lx + 2];
                            const float cb0 = g_stage.row.b[lx - 2], cb1 = g_stage.row.b[lx + 2];
                            const float cda = ss_abs(cr0 - cr1) + ss_abs(cg0 - cg1) + ss_abs(cb0 - cb1);
                            const float csm = cr0 + cr1 + cg0 + cg1 + cb0 + cb1;
                            if (cda <= 0.003f + 0.015f * csm) {
                                g_stage.row.r[lx] = 0.5f * (cr0 + cr1);
                                g_stage.row.g[lx] = 0.5f * (cg0 + cg1);
                                g_stage.row.b[lx] = 0.5f * (cb0 + cb1);
                                g_stage.row.cf_t[lx] = ss_fmin(g_stage.row.cf_t[lx - 2], g_stage.row.cf_t[lx + 2]);
                            } else {
                                ss_cf_shade_px_h(&r, x, 2, t0);
                            }
                        } else {
                            ss_cf_shade_px_h(&r, x, 2, t0);
                        }
                    }
                    if (!has_right && ((qlen & 1) == 0)) ss_cf_shade_px(&r, r.qx1 - 1, t0);
                    /* N3a level 1: stride-1 midpoints */
                    const int odd_end = has_right ? t1 : (r.qx1 - 1);
                    for (int x = t0 + 1; x < odd_end; x += 2) {
                        const int lx = x - t0;
                        const float r0 = g_stage.row.r[lx - 1], r1 = g_stage.row.r[lx + 1];
                        const float g0 = g_stage.row.g[lx - 1], g1 = g_stage.row.g[lx + 1];
                        const float b0 = g_stage.row.b[lx - 1], b1 = g_stage.row.b[lx + 1];
                        const float da = ss_abs(r0 - r1) + ss_abs(g0 - g1) + ss_abs(b0 - b1);
                        const float sm = r0 + r1 + g0 + g1 + b0 + b1;
                        if (da <= 0.004f + 0.025f * sm) {
                            g_stage.row.r[lx] = 0.5f * (r0 + r1);
                            g_stage.row.g[lx] = 0.5f * (g0 + g1);
                            g_stage.row.b[lx] = 0.5f * (b0 + b1);
                            g_stage.row.cf_t[lx] = ss_fmin(g_stage.row.cf_t[lx - 1], g_stage.row.cf_t[lx + 1]);
                        } else {
                            ss_cf_shade_px_h(&r, x, 1, t0);
                        }
                    }
                } else {
                    int x_start = t0;
                    if (has_carry) {
                        g_stage.row.r[0] = carry_r;
                        g_stage.row.g[0] = carry_g;
                        g_stage.row.b[0] = carry_b;
                        x_start = t0 + 1;
                    }
                    for (int x = x_start; x < shade_end; ++x) {
                        const int lx = x - t0;
                        float u_ndc = 2.0f * (((float)x + 0.5f) * g_scene.inv_w) - 1.0f;
                        V3 ray = v3_norm(v3_add(r.base, v3_mul(g_scene.right, g_scene.lens_u * u_ndc)));
                        V3 hdr = is_still
                            ? ss_shade_stillness_ray(g_scene.eye, ray)
                            : (g_scene.mode == 2
                                ? ss_shade_crystal_field_ray(g_scene.eye, ray)
                                : ss_shade_world_ray(g_scene.eye, ray, pixel_fp));
                        g_stage.row.r[lx] = hdr.x;
                        g_stage.row.g[lx] = hdr.y;
                        g_stage.row.b[lx] = hdr.z;
                    }
                }

                if (has_right) {
                    const int rlx = t1 - t0;
                    carry_r = g_stage.row.r[rlx];
                    carry_g = g_stage.row.g[rlx];
                    carry_b = g_stage.row.b[rlx];
                    carry_t = g_stage.row.cf_t[rlx];
                }

                if (do_edge) {
                    g_stage.row.edge[0] = (t0 == r.qx0) ? 0u : carry_edge;
                    int any_tile_edge = (int)g_stage.row.edge[0];
                    float prev = 0.2126f * g_stage.row.r[0] + 0.7152f * g_stage.row.g[0] + 0.0722f * g_stage.row.b[0];
                    for (int x = t0 + 1; x < shade_end; ++x) {
                        const int lx = x - t0;
                        const float lum = 0.2126f * g_stage.row.r[lx] + 0.7152f * g_stage.row.g[lx] + 0.0722f * g_stage.row.b[lx];
                        const float diff = ss_abs(lum - prev);
                        const int edge = (diff > 0.008f && diff > 0.26f * (lum + prev + 0.02f) && flagged < budget) ? 1 : 0;
                        g_stage.row.edge[lx] = (uint8_t)edge;
                        if (edge) {
                            g_stage.row.edge[lx - 1] = 1;
                            ++flagged;
                            any_tile_edge = 1;
                        }
                        prev = lum;
                    }
                    if (has_right) carry_edge = g_stage.row.edge[t1 - t0];
                    if (any_tile_edge) {
                        for (int x = t0; x < t1; ++x) {
                            const int lx = x - t0;
                            if (!g_stage.row.edge[lx]) continue;
                            V3 acc = v3(g_stage.row.r[lx], g_stage.row.g[lx], g_stage.row.b[lx]);
                            for (int k = 0; k < 2; ++k) {
                                const float sub = k == 0 ? 0.1667f : 0.8333f;
                                float u_ndc = 2.0f * (((float)x + sub) * g_scene.inv_w) - 1.0f;
                                V3 ray = v3_norm(v3_add(r.base, v3_mul(g_scene.right, g_scene.lens_u * u_ndc)));
                                acc = v3_add(acc, is_still ? ss_shade_stillness_ray(g_scene.eye, ray)
                                                           : (g_scene.mode == 2
                                                               ? ss_shade_crystal_field_ray(g_scene.eye, ray)
                                                               : ss_shade_world_ray(g_scene.eye, ray, pixel_fp)));
                            }
                            g_stage.row.r[lx] = acc.x * (1.0f / 3.0f);
                            g_stage.row.g[lx] = acc.y * (1.0f / 3.0f);
                            g_stage.row.b[lx] = acc.z * (1.0f / 3.0f);
                        }
                    }
                }

                lit_pixels += ss_pack_span(row32, y, t0, t1, t0);
                has_carry = has_right;
            }
        }
    }
    return lit_pixels;
}

uint32_t ss_opt_band_void(uint32_t y_start, uint32_t y_end) {
    if (g_scene.width == 0 || g_scene.height == 0) return 1;
    if (y_end > g_scene.height) y_end = g_scene.height;
    if (g_scene.mode == 3) return ss_splat_band_void(y_start, y_end);
    for (uint32_t y = y_start; y < y_end; ++y) {
        SsRow r;
        ss_row_setup(y, &r);
        if (r.has_floor || r.qx1 > r.qx0) return 0;
    }
    return 1;
}

/* ── Metrology Probes ────────────────────────────────────────────────────── */

static float    g_probe_sdf = 0.0f, g_probe_nrm = 0.0f;
static uint32_t g_probe_hits = 0;

static inline float ss_probe_hash(uint32_t i, uint32_t k) {
    uint32_t x = i * 0x9e3779b9u + k * 0x85ebca6bu + 0x7f4a7c15u;
    x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
    return (float)(x >> 8) * (1.0f / 16777216.0f);
}

static inline float ss_vessel_sdf3(const SsVessel *v, V3 p) {
    return ss_vessel_sdf(v, ss_sqrt(p.x * p.x + p.z * p.z), p.y);
}

/* Audits the analytic vessel intersector against the exact meridional sdf: `samples` rays from
 * a surrounding sphere cross the glass along straight lines; every crossing must lie on the sdf
 * zero set and carry a normal parallel to the sdf gradient. */
static void ss_probe_vessel(uint32_t samples) {
    const SsVessel *v = &g_scene.ves;
    g_probe_sdf = 0.0f;
    g_probe_nrm = 0.0f;
    g_probe_hits = 0;
    if (!v->on) return;
    if (samples > 65536u) samples = 65536u;
    const float e = 1.0e-3f;
    for (uint32_t i = 0; i < samples; ++i) {
        const float cy = 2.0f * ss_probe_hash(i, 0) - 1.0f;
        const float sy = ss_sqrt(1.0f - cy * cy);
        const float ph = ss_probe_hash(i, 1);
        const V3 o = v3(2.2f * sy * ss_sin_turns(ph + 0.25f), 0.5f * v->h + 2.2f * cy, 2.2f * sy * ss_sin_turns(ph));
        const V3 tgt = v3((2.0f * ss_probe_hash(i, 2) - 1.0f) * v->rmax, ss_probe_hash(i, 3) * v->ytop,
                          (2.0f * ss_probe_hash(i, 4) - 1.0f) * v->rmax);
        const V3 d = v3_norm(v3_sub(tgt, o));
        float tmin = 0.0f;
        for (int k = 0; k < 8; ++k) {
            SsVHit h;
            if (!ss_vessel_hit(v, o, d, tmin, SS_M_ALL, &h)) break;
            const V3 p = v3_add(o, v3_mul(d, h.t));
            const float sd = ss_abs(ss_vessel_sdf3(v, p));
            if (sd > g_probe_sdf) g_probe_sdf = sd;
            const float gx = ss_vessel_sdf3(v, v3(p.x + e, p.y, p.z)) - ss_vessel_sdf3(v, v3(p.x - e, p.y, p.z));
            const float gy = ss_vessel_sdf3(v, v3(p.x, p.y + e, p.z)) - ss_vessel_sdf3(v, v3(p.x, p.y - e, p.z));
            const float gz = ss_vessel_sdf3(v, v3(p.x, p.y, p.z + e)) - ss_vessel_sdf3(v, v3(p.x, p.y, p.z - e));
            const float gl = ss_sqrt(gx * gx + gy * gy + gz * gz);
            const float unit = gl / (2.0f * e);
            /* the finite-difference gradient is unit-length away from edges and the medial axis */
            if (unit > 0.996f && unit < 1.004f) {
                const float res = 1.0f - ss_abs(h.n.x * gx + h.n.y * gy + h.n.z * gz) / gl;
                if (res > g_probe_nrm) g_probe_nrm = res;
            }
            ++g_probe_hits;
            tmin = h.t + 1e-4f;
        }
    }
}

float ss_opt_probe(uint32_t which, uint32_t samples) {
    switch (which) {
        case SS_PROBE_SDF_RESIDUAL:
            if (samples > 0) ss_probe_vessel(samples);
            return g_probe_sdf;
        case SS_PROBE_NORMAL_RESIDUAL:
            if (samples > 0 && g_probe_hits == 0) ss_probe_vessel(samples);
            return g_probe_nrm;
        case SS_PROBE_HIT_COUNT: return (float)g_probe_hits;
        case SS_PROBE_PHOTON_TRACED: return g_scene.ph_traced;
        case SS_PROBE_PHOTON_LANDED: return g_scene.ph_landed;
        case SS_PROBE_FLOOR_EDGE: return g_lut[SS_LUT_N - 1];
        case SS_PROBE_LIQUID_COLUMNS: return (float)g_scene.liq_columns;
        case SS_PROBE_VOLUME_PARCELS: return (float)g_scene.vol_parcels;
        case SS_PROBE_APERTURE_RADIUS: return ss_sqrt(g_scene.ap_r2);
        case SS_PROBE_APERTURE_FLAT: return SS_AP_FLAT;
        default: return 0.0f;
    }
}
