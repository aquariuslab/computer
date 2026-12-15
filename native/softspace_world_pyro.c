/* softspace_world_pyro.c — Pure-C11 / Freestanding WASM-SIMD128 Continuum Pyro &
 * Planck Radiative Transfer (Mode 4) World Engine.
 *
 * Zero external libraries, zero libc/libm dependencies under --target=wasm32 -nostdlib,
 * zero steady-state heap allocations. Compiles identically into libaquarius.dylib/.so,
 * standalone native verification binaries, and freestanding softspace_world.wasm.
 */

#include "../include/softspace_world_pyro.h"

#if defined(__clang__) || !defined(__GNUC__)
#pragma STDC FP_CONTRACT OFF
#endif

#ifndef __wasm__
#include <stdlib.h>
#include <string.h>
#endif

#define SSP_PI      3.14159265358979323846f
#define SSP_TWO_PI  6.28318530717958647692f
#define SSP_INV_2PI 0.15915494309189533577f

/* World domain: x, z in [-1.0, +1.0], y in [0.0, 3.0], uniform cubic cell h = 0.0625 */
#define SSP_H       0.0625f
#define SSP_INV_H   16.0f
#define SSP_XMIN   -1.0f
#define SSP_XMAX    1.0f
#define SSP_YMIN    0.0f
#define SSP_YMAX    3.0f
#define SSP_ZMIN   -1.0f
#define SSP_ZMAX    1.0f

#define SSP_T_AMB   300.0f
#define SSP_T_IGN   540.0f
#define SSP_T_REF   2200.0f
#define SSP_T_MAX   6500.0f

/* Staggered MAC face dimensions */
#define SSP_UX (SS_PYRO_NX + 1u)
#define SSP_VY (SS_PYRO_NY + 1u)
#define SSP_WZ (SS_PYRO_NZ + 1u)
#define SSP_U_COUNT (SSP_UX * SS_PYRO_NY * SS_PYRO_NZ)
#define SSP_V_COUNT (SS_PYRO_NX * SSP_VY * SS_PYRO_NZ)
#define SSP_W_COUNT (SS_PYRO_NX * SS_PYRO_NY * SSP_WZ)

#define SSP_RING_CAP 8u

typedef struct { float x, y, z; } PV3;

/* ── Freestanding Exact Math Primitives ────────────────────────────────── */

static inline float sp_min(float a, float b) { return a < b ? a : b; }
static inline float sp_max(float a, float b) { return a > b ? a : b; }
static inline float sp_clamp(float x, float lo, float hi) {
    return x < lo ? lo : (x > hi ? hi : x);
}
static inline float sp_sat(float x) { return sp_clamp(x, 0.0f, 1.0f); }
static inline float sp_abs(float x) { return __builtin_fabsf(x); }
static inline float sp_sqrt(float x) { return __builtin_sqrtf(x > 0.0f ? x : 0.0f); }

static inline float sp_floor(float x) {
#ifdef __wasm__
    return __builtin_floorf(x);
#else
    if (!(x > -2.0e9f && x < 2.0e9f)) return x;
    int xi = (int)x;
    return (float)(x < (float)xi ? xi - 1 : xi);
#endif
}

static inline int sp_ifloor(float x) {
    if (!(x > -1.0e9f)) return -1000000000;
    if (!(x < 1.0e9f)) return 1000000000;
    return (int)sp_floor(x);
}

static inline float sp_sin_turns(float turns) {
    float x = turns - sp_floor(turns + 0.5f);
    float y = 16.0f * x * (0.5f - sp_abs(x));
    return y * (0.775f + 0.225f * sp_abs(y));
}
static inline float sp_sin(float rad) { return sp_sin_turns(rad * SSP_INV_2PI); }
static inline float sp_cos(float rad) { return sp_sin_turns(rad * SSP_INV_2PI + 0.25f); }

/* Range-reduced expf(x) accurate to < 2e-6 across [-80, +80], zero libm dependency */
static inline float sp_exp(float x) {
    if (x < -85.0f) return 0.0f;
    if (x > 85.0f) x = 85.0f;
    const float inv_ln2 = 1.4426950408889634f;
    const float ln2_hi  = 0.693359375f;
    const float ln2_lo  = -2.12194440e-4f;
    float kf = sp_floor(x * inv_ln2 + 0.5f);
    int k = (int)kf;
    float r = (x - kf * ln2_hi) - kf * ln2_lo;
    float p = 1.0f + r * (1.0f + r * (0.5f + r * (0.16666667f + r * (0.041666668f + r * 0.008333334f))));
    union { uint32_t u; float f; } sc;
    int exp_bits = k + 127;
    if (exp_bits <= 0) return 0.0f;
    if (exp_bits >= 255) return 3.4e38f;
    sc.u = (uint32_t)exp_bits << 23;
    return p * sc.f;
}

static inline PV3 pv3(float x, float y, float z) { PV3 r = {x, y, z}; return r; }
static inline PV3 pv3_add(PV3 a, PV3 b) { return pv3(a.x + b.x, a.y + b.y, a.z + b.z); }
static inline PV3 pv3_sub(PV3 a, PV3 b) { return pv3(a.x - b.x, a.y - b.y, a.z - b.z); }
static inline PV3 pv3_mul(PV3 a, float s) { return pv3(a.x * s, a.y * s, a.z * s); }
static inline float pv3_dot(PV3 a, PV3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline PV3 pv3_cross(PV3 a, PV3 b) {
    return pv3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}
static inline PV3 pv3_norm(PV3 v) {
    float l2 = pv3_dot(v, v);
    return pv3_mul(v, 1.0f / sp_sqrt(l2 > 1e-12f ? l2 : 1e-12f));
}

static inline uint32_t sp_xorshift32(uint32_t *st) {
    uint32_t x = *st;
    if (x == 0u) x = 0x9e3779b9u;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *st = x;
    return x;
}

static inline float sp_rand01(uint32_t *st) {
    return (float)(sp_xorshift32(st) & 0x00ffffffu) * (1.0f / 16777216.0f);
}

static void sp_zero_bytes(void *dst, uint32_t n) {
    uint8_t *p = (uint8_t *)dst;
    for (uint32_t i = 0u; i < n; i++) p[i] = 0u;
}

static void sp_copy_bytes(void *dst, const void *src, uint32_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    for (uint32_t i = 0u; i < n; i++) d[i] = s[i];
}

/* ── Resident Contiguous Softspace Pyro State ──────────────────────────── */

typedef struct {
    float x, y, z;
    float vx, vy, vz;
    float temp_k;
    float life;
} PyroEmber;

/* Everything inside SsPyroState participates in bit-exact N5 XOR checkpoint/rewind */
typedef struct {
    float u[SSP_U_COUNT];
    float v[SSP_V_COUNT];
    float w[SSP_W_COUNT];
    float fuel[SS_PYRO_CELLS];
    float temp[SS_PYRO_CELLS];     /* Kelvin, ambient = 300 K */
    float soot[SS_PYRO_CELLS];     /* Carbonaceous optical density */
    float pres[SS_PYRO_CELLS];     /* Pressure warm-start */
    PyroEmber embers[SS_PYRO_MAX_EMBERS];
    uint32_t species;
    uint32_t rng;
    uint32_t step_count;
    float sim_time;
} SsPyroState;

static SsPyroState g_st;

/* Scratch slabs (not needed in N5 checkpoints) */
static float g_u_a[SSP_U_COUNT];
static float g_u_b[SSP_U_COUNT];
static float g_v_a[SSP_V_COUNT];
static float g_v_b[SSP_V_COUNT];
static float g_w_a[SSP_W_COUNT];
static float g_w_b[SSP_W_COUNT];
static float g_s_a[SS_PYRO_CELLS];
static float g_s_b[SS_PYRO_CELLS];
static float g_div[SS_PYRO_CELLS];
static float g_curl_x[SS_PYRO_CELLS];
static float g_curl_y[SS_PYRO_CELLS];
static float g_curl_z[SS_PYRO_CELLS];
static float g_curl_m[SS_PYRO_CELLS];

/* Sparse N3a active bricks (4x4x4) and half-res volumetric HDR irradiance grid */
static uint8_t g_bricks[SS_PYRO_BRICKS];
static float   g_rad_r[SS_PYRO_LCELLS];
static float   g_rad_g[SS_PYRO_LCELLS];
static float   g_rad_b[SS_PYRO_LCELLS];
static float   g_rad_tmp_r[SS_PYRO_LCELLS];
static float   g_rad_tmp_g[SS_PYRO_LCELLS];
static float   g_rad_tmp_b[SS_PYRO_LCELLS];
static float   g_rad_ext[SS_PYRO_LCELLS];

/* N5 involutory XOR delta checkpoint ring (bit-exact memcmp == 0 rewind) */
static uint32_t *g_n5_ring[SSP_RING_CAP];
static uint32_t  g_n5_head = 0u;
static uint32_t  g_n5_depth = 0u;
static uint32_t  g_n5_words = 0u;
static uint32_t *g_n5_prev = 0;

/* Shared uniform buffer and dynamic RGBA output buffer */
static float    g_uniforms[SS_PYRO_UNIFORM_COUNT];
static uint8_t *g_rgba_buf = 0;
static uint32_t g_rgba_cap = 0u;

/* Precomputed 512-entry exact Planck RGB LUT built from ss_pyro_planck_rgb() on prepare */
#define SSP_PLANCK_LUT_N 512u
static float g_planck_lut_r[SSP_PLANCK_LUT_N + 1u];
static float g_planck_lut_g[SSP_PLANCK_LUT_N + 1u];
static float g_planck_lut_b[SSP_PLANCK_LUT_N + 1u];

static inline void lookup_planck_lut(float temp_k, float *or_, float *og_, float *ob_) {
    if (temp_k <= 620.0f) { *or_ = 0.0f; *og_ = 0.0f; *ob_ = 0.0f; return; }
    float u = (temp_k - 620.0f) * ((float)SSP_PLANCK_LUT_N / (SSP_T_MAX - 620.0f));
    if (u >= (float)SSP_PLANCK_LUT_N) {
        *or_ = g_planck_lut_r[SSP_PLANCK_LUT_N];
        *og_ = g_planck_lut_g[SSP_PLANCK_LUT_N];
        *ob_ = g_planck_lut_b[SSP_PLANCK_LUT_N];
        return;
    }
    int idx = (int)u;
    float f = u - (float)idx;
    *or_ = g_planck_lut_r[idx] + (g_planck_lut_r[idx + 1] - g_planck_lut_r[idx]) * f;
    *og_ = g_planck_lut_g[idx] + (g_planck_lut_g[idx + 1] - g_planck_lut_g[idx]) * f;
    *ob_ = g_planck_lut_b[idx] + (g_planck_lut_b[idx + 1] - g_planck_lut_b[idx]) * f;
}

/* Prepared optical frame camera + ember projection cache */
typedef struct {
    int width, height;
    float yaw, pitch, zoom;
    float focal, hw, hh;
    PV3 eye, fwd, right, up;
    float species;
    float soot_scale;
    float emit_gain;
    float shimmer;
    float exposure;
    uint32_t active_bricks;
    float floor_light_r, floor_light_g, floor_light_b;
    PV3 floor_light_pos;
} PyroFrame;

static PyroFrame g_frame;

/* ── Freestanding Bump Allocator (WASM linear memory or native malloc) ─── */

#ifdef __wasm__
extern unsigned char __heap_base;
static uint32_t g_heap_top = 0u;

static void *sp_bump_alloc(uint32_t bytes) {
    if (g_heap_top == 0u) g_heap_top = ((uint32_t)(uintptr_t)&__heap_base + 15u) & ~15u;
    uint32_t aligned = (bytes + 15u) & ~15u;
    uint32_t ptr = g_heap_top;
    uint32_t end = ptr + aligned;
    uint32_t cur_pages = (uint32_t)__builtin_wasm_memory_size(0);
    uint32_t need_pages = (end + 65535u) >> 16;
    if (need_pages > cur_pages) {
        if (__builtin_wasm_memory_grow(0, (int32_t)(need_pages - cur_pages)) < 0) return 0;
    }
    g_heap_top = end;
    return (void *)(uintptr_t)ptr;
}
#else
static void *sp_bump_alloc(uint32_t bytes) {
    return calloc(1u, bytes > 0u ? bytes : 1u);
}
#endif

float *ss_pyro_uniforms_ptr(void) { return g_uniforms; }

uint8_t *ss_pyro_rgba_ptr(uint32_t byte_capacity) {
    if (byte_capacity == 0u) return g_rgba_buf;
    if (g_rgba_buf && byte_capacity <= g_rgba_cap) return g_rgba_buf;
    uint32_t aligned = (byte_capacity + 4095u) & ~4095u;
#ifdef __wasm__
    uint8_t *nb = (uint8_t *)sp_bump_alloc(aligned);
    if (!nb) return 0;
    g_rgba_buf = nb;
    g_rgba_cap = aligned;
    return g_rgba_buf;
#else
    uint8_t *nb = (uint8_t *)realloc(g_rgba_buf, aligned);
    if (!nb) return 0;
    g_rgba_buf = nb;
    g_rgba_cap = aligned;
    return g_rgba_buf;
#endif
}

/* ── Grid Indexing Helpers ─────────────────────────────────────────────── */

static inline uint32_t idx_c(int i, int j, int k) {
    return ((uint32_t)k * SS_PYRO_NY + (uint32_t)j) * SS_PYRO_NX + (uint32_t)i;
}
static inline uint32_t idx_u(int i, int j, int k) {
    return ((uint32_t)k * SS_PYRO_NY + (uint32_t)j) * SSP_UX + (uint32_t)i;
}
static inline uint32_t idx_v(int i, int j, int k) {
    return ((uint32_t)k * SSP_VY + (uint32_t)j) * SS_PYRO_NX + (uint32_t)i;
}
static inline uint32_t idx_w(int i, int j, int k) {
    return ((uint32_t)k * SS_PYRO_NY + (uint32_t)j) * SS_PYRO_NX + (uint32_t)i;
}
static inline uint32_t idx_b(int bx, int by, int bz) {
    return ((uint32_t)bz * SS_PYRO_BY + (uint32_t)by) * SS_PYRO_BX + (uint32_t)bx;
}
static inline uint32_t idx_l(int i, int j, int k) {
    return ((uint32_t)k * SS_PYRO_LY + (uint32_t)j) * SS_PYRO_LX + (uint32_t)i;
}

/* Trilinear sampling on scalar cell-centered grid (gx in [0, NX-1], etc.) */
static float sample_scalar_grid(const float *f, float gx, float gy, float gz, float *out_min, float *out_max) {
    gx = sp_clamp(gx, 0.0f, (float)(SS_PYRO_NX - 1u) - 1e-4f);
    gy = sp_clamp(gy, 0.0f, (float)(SS_PYRO_NY - 1u) - 1e-4f);
    gz = sp_clamp(gz, 0.0f, (float)(SS_PYRO_NZ - 1u) - 1e-4f);
    int i0 = sp_ifloor(gx), j0 = sp_ifloor(gy), k0 = sp_ifloor(gz);
    int i1 = i0 + 1 < (int)SS_PYRO_NX ? i0 + 1 : i0;
    int j1 = j0 + 1 < (int)SS_PYRO_NY ? j0 + 1 : j0;
    int k1 = k0 + 1 < (int)SS_PYRO_NZ ? k0 + 1 : k0;
    float tx = gx - (float)i0;
    float ty = gy - (float)j0;
    float tz = gz - (float)k0;

    float c000 = f[idx_c(i0, j0, k0)], c100 = f[idx_c(i1, j0, k0)];
    float c010 = f[idx_c(i0, j1, k0)], c110 = f[idx_c(i1, j1, k0)];
    float c001 = f[idx_c(i0, j0, k1)], c101 = f[idx_c(i1, j0, k1)];
    float c011 = f[idx_c(i0, j1, k1)], c111 = f[idx_c(i1, j1, k1)];

    if (out_min && out_max) {
        float mn = sp_min(sp_min(sp_min(c000, c100), sp_min(c010, c110)),
                          sp_min(sp_min(c001, c101), sp_min(c011, c111)));
        float mx = sp_max(sp_max(sp_max(c000, c100), sp_max(c010, c110)),
                          sp_max(sp_max(c001, c101), sp_max(c011, c111)));
        *out_min = mn;
        *out_max = mx;
    }

    float c00 = c000 + (c100 - c000) * tx;
    float c10 = c010 + (c110 - c010) * tx;
    float c01 = c001 + (c101 - c001) * tx;
    float c11 = c011 + (c111 - c011) * tx;
    float c0  = c00  + (c10  - c00)  * ty;
    float c1  = c01  + (c11  - c01)  * ty;
    return c0 + (c1 - c0) * tz;
}

static float sample_u_grid(const float *u, float gx, float gy, float gz, float *out_min, float *out_max) {
    gx = sp_clamp(gx, 0.0f, (float)(SSP_UX - 1u) - 1e-4f);
    gy = sp_clamp(gy, 0.0f, (float)(SS_PYRO_NY - 1u) - 1e-4f);
    gz = sp_clamp(gz, 0.0f, (float)(SS_PYRO_NZ - 1u) - 1e-4f);
    int i0 = sp_ifloor(gx), j0 = sp_ifloor(gy), k0 = sp_ifloor(gz);
    int i1 = i0 + 1 < (int)SSP_UX ? i0 + 1 : i0;
    int j1 = j0 + 1 < (int)SS_PYRO_NY ? j0 + 1 : j0;
    int k1 = k0 + 1 < (int)SS_PYRO_NZ ? k0 + 1 : k0;
    float tx = gx - (float)i0, ty = gy - (float)j0, tz = gz - (float)k0;
    float c000 = u[idx_u(i0, j0, k0)], c100 = u[idx_u(i1, j0, k0)];
    float c010 = u[idx_u(i0, j1, k0)], c110 = u[idx_u(i1, j1, k0)];
    float c001 = u[idx_u(i0, j0, k1)], c101 = u[idx_u(i1, j0, k1)];
    float c011 = u[idx_u(i0, j1, k1)], c111 = u[idx_u(i1, j1, k1)];
    if (out_min && out_max) {
        *out_min = sp_min(sp_min(sp_min(c000, c100), sp_min(c010, c110)),
                          sp_min(sp_min(c001, c101), sp_min(c011, c111)));
        *out_max = sp_max(sp_max(sp_max(c000, c100), sp_max(c010, c110)),
                          sp_max(sp_max(c001, c101), sp_max(c011, c111)));
    }
    float c00 = c000 + (c100 - c000) * tx, c10 = c010 + (c110 - c010) * tx;
    float c01 = c001 + (c101 - c001) * tx, c11 = c011 + (c111 - c011) * tx;
    float c0  = c00 + (c10 - c00) * ty,    c1  = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
}

static float sample_v_grid(const float *v, float gx, float gy, float gz, float *out_min, float *out_max) {
    gx = sp_clamp(gx, 0.0f, (float)(SS_PYRO_NX - 1u) - 1e-4f);
    gy = sp_clamp(gy, 0.0f, (float)(SSP_VY - 1u) - 1e-4f);
    gz = sp_clamp(gz, 0.0f, (float)(SS_PYRO_NZ - 1u) - 1e-4f);
    int i0 = sp_ifloor(gx), j0 = sp_ifloor(gy), k0 = sp_ifloor(gz);
    int i1 = i0 + 1 < (int)SS_PYRO_NX ? i0 + 1 : i0;
    int j1 = j0 + 1 < (int)SSP_VY ? j0 + 1 : j0;
    int k1 = k0 + 1 < (int)SS_PYRO_NZ ? k0 + 1 : k0;
    float tx = gx - (float)i0, ty = gy - (float)j0, tz = gz - (float)k0;
    float c000 = v[idx_v(i0, j0, k0)], c100 = v[idx_v(i1, j0, k0)];
    float c010 = v[idx_v(i0, j1, k0)], c110 = v[idx_v(i1, j1, k0)];
    float c001 = v[idx_v(i0, j0, k1)], c101 = v[idx_v(i1, j0, k1)];
    float c011 = v[idx_v(i0, j1, k1)], c111 = v[idx_v(i1, j1, k1)];
    if (out_min && out_max) {
        *out_min = sp_min(sp_min(sp_min(c000, c100), sp_min(c010, c110)),
                          sp_min(sp_min(c001, c101), sp_min(c011, c111)));
        *out_max = sp_max(sp_max(sp_max(c000, c100), sp_max(c010, c110)),
                          sp_max(sp_max(c001, c101), sp_max(c011, c111)));
    }
    float c00 = c000 + (c100 - c000) * tx, c10 = c010 + (c110 - c010) * tx;
    float c01 = c001 + (c101 - c001) * tx, c11 = c011 + (c111 - c011) * tx;
    float c0  = c00 + (c10 - c00) * ty,    c1  = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
}

static float sample_w_grid(const float *w, float gx, float gy, float gz, float *out_min, float *out_max) {
    gx = sp_clamp(gx, 0.0f, (float)(SS_PYRO_NX - 1u) - 1e-4f);
    gy = sp_clamp(gy, 0.0f, (float)(SS_PYRO_NY - 1u) - 1e-4f);
    gz = sp_clamp(gz, 0.0f, (float)(SSP_WZ - 1u) - 1e-4f);
    int i0 = sp_ifloor(gx), j0 = sp_ifloor(gy), k0 = sp_ifloor(gz);
    int i1 = i0 + 1 < (int)SS_PYRO_NX ? i0 + 1 : i0;
    int j1 = j0 + 1 < (int)SS_PYRO_NY ? j0 + 1 : j0;
    int k1 = k0 + 1 < (int)SSP_WZ ? k0 + 1 : k0;
    float tx = gx - (float)i0, ty = gy - (float)j0, tz = gz - (float)k0;
    float c000 = w[idx_w(i0, j0, k0)], c100 = w[idx_w(i1, j0, k0)];
    float c010 = w[idx_w(i0, j1, k0)], c110 = w[idx_w(i1, j1, k0)];
    float c001 = w[idx_w(i0, j0, k1)], c101 = w[idx_w(i1, j0, k1)];
    float c011 = w[idx_w(i0, j1, k1)], c111 = w[idx_w(i1, j1, k1)];
    if (out_min && out_max) {
        *out_min = sp_min(sp_min(sp_min(c000, c100), sp_min(c010, c110)),
                          sp_min(sp_min(c001, c101), sp_min(c011, c111)));
        *out_max = sp_max(sp_max(sp_max(c000, c100), sp_max(c010, c110)),
                          sp_max(sp_max(c001, c101), sp_max(c011, c111)));
    }
    float c00 = c000 + (c100 - c000) * tx, c10 = c010 + (c110 - c010) * tx;
    float c01 = c001 + (c101 - c001) * tx, c11 = c011 + (c111 - c011) * tx;
    float c0  = c00 + (c10 - c00) * ty,    c1  = c01 + (c11 - c01) * ty;
    return c0 + (c1 - c0) * tz;
}

/* Sample velocity vector in cell-grid coordinates (px in [0, NX], py in [0, NY], pz in [0, NZ]) */
static inline PV3 sample_vel_cellspace(float px, float py, float pz) {
    float ux = sample_u_grid(g_st.u, px, py - 0.5f, pz - 0.5f, 0, 0);
    float vy = sample_v_grid(g_st.v, px - 0.5f, py, pz - 0.5f, 0, 0);
    float wz = sample_w_grid(g_st.w, px - 0.5f, py - 0.5f, pz, 0, 0);
    return pv3(ux, vy, wz);
}

/* ── Exact Planck Spectral Radiance & Chemical Emission Bands ──────────── */

/* Exact Planck spectral radiance B(lambda, T) in W/(sr*m^3), verified against Wien & Stefan-Boltzmann */
float ss_pyro_planck_spectral(float lambda_m, float temp_k) {
    if (temp_k < 50.0f || lambda_m < 1e-8f) return 0.0f;
    /* c1 = 2 * h * c^2 = 1.19104297e-16 W*m^2; c2 = h * c / k_B = 1.43877688e-2 m*K */
    const float c2 = 1.43877688e-2f;
    float x = c2 / (lambda_m * temp_k);
    if (x > 80.0f) return 0.0f;
    /* Scale lambda in micrometers to prevent float32 underflow in lambda^5 */
    float lum = lambda_m * 1.0e6f;
    float lum5 = lum * lum * lum * lum * lum;
    /* 1.19104297e-16 / (1e-6)^5 = 1.19104297e+14 */
    float denom = sp_exp(x) - 1.0f;
    if (denom <= 1e-12f) return 0.0f;
    return 1.19104297e14f / (lum5 * denom);
}

/* Calibrated physical blackbody HDR RGB + optional atomic emission bands */
void ss_pyro_planck_rgb(float temp_k, float species, float *out_r, float *out_g, float *out_b) {
    if (temp_k <= 620.0f) {
        *out_r = 0.0f;
        *out_g = 0.0f;
        *out_b = 0.0f;
        return;
    }
    /* Calibrated sRGB primary wavelengths (625 nm, 540 nm, 455 nm) normalized at 2200 K */
    float br = ss_pyro_planck_spectral(625e-9f, temp_k);
    float bg = ss_pyro_planck_spectral(540e-9f, temp_k);
    float bb = ss_pyro_planck_spectral(455e-9f, temp_k);

    /* Normalize against 2000 K red radiance (~5.4e11) so 1800-2400 K sits right in HDR [1..12] */
    const float norm = 1.0f / 4.2e11f;
    float r = br * norm;
    float g = bg * norm * 0.92f;
    float b = bb * norm * 0.88f;

    /* Smooth thermal fade near ignition threshold (620..820 K) so cool soot never glows */
    float fade = sp_sat((temp_k - 620.0f) / 200.0f);
    fade = fade * fade * (3.0f - 2.0f * fade);
    r *= fade;
    g *= fade;
    b *= fade;

    int sp = (int)(species + 0.5f);
    if (sp == 2) {
        /* Copper(I) chloride 515 nm emerald-cyan emission band blended over hot blackbody core */
        float band = fade * sp_sat((temp_k - 700.0f) / 1100.0f);
        float lum = r * 0.45f + g * 0.45f + b * 0.10f;
        r = r * 0.32f + lum * 0.18f * band;
        g = g * 0.85f + lum * 1.48f * band;
        b = b * 0.70f + lum * 0.62f * band;
    } else if (sp == 3) {
        /* Lean blue-white plasma / methane torch: high-temperature Swan C2/CH 431-470 nm bands */
        float band = fade * sp_sat((temp_k - 850.0f) / 1400.0f);
        float lum = r * 0.40f + g * 0.40f + b * 0.20f;
        r = r * 0.58f + lum * 0.42f * band;
        g = g * 0.82f + lum * 0.76f * band;
        b = b * 1.10f + lum * 1.65f * band;
    } else if (sp == 4) {
        /* Lithium 670 nm deep crimson flare */
        float band = fade * sp_sat((temp_k - 700.0f) / 1100.0f);
        float lum = r * 0.55f + g * 0.35f + b * 0.10f;
        r = r * 1.35f + lum * 1.10f * band;
        g = g * 0.34f + lum * 0.12f * band;
        b = b * 0.42f + lum * 0.28f * band;
    }

    *out_r = r;
    *out_g = g;
    *out_b = b;
}

/* Exact analytic radiative transfer for a uniform emitting/absorbing slab */
float ss_pyro_rte_slab_exact(float emit_rad, float sigma_t, float depth, float bg_rad) {
    float tau = sp_max(0.0f, sigma_t * depth);
    float trans = sp_exp(-tau);
    return emit_rad * (1.0f - trans) + bg_rad * trans;
}

/* ── N5 Involutory XOR Checkpoint & Exact memcmp == 0 Rewind ───────────── */

static int ensure_n5_ring(void) {
    if (g_n5_words > 0u && g_n5_prev) return 1;
    uint32_t words = (uint32_t)((sizeof(SsPyroState) + 3u) / 4u);
    g_n5_prev = (uint32_t *)sp_bump_alloc(words * 4u);
    if (!g_n5_prev) return 0;
    for (uint32_t s = 0u; s < SSP_RING_CAP; s++) {
        g_n5_ring[s] = (uint32_t *)sp_bump_alloc(words * 4u);
        if (!g_n5_ring[s]) return 0;
    }
    g_n5_words = words;
    g_n5_head = 0u;
    g_n5_depth = 0u;
    return 1;
}

uint32_t ss_pyro_checkpoint_push(void) {
    if (!ensure_n5_ring()) return 0u;
    const uint32_t *cur = (const uint32_t *)(const void *)&g_st;
    if (g_n5_depth == 0u) {
        /* Anchor baseline state in g_n5_prev */
        for (uint32_t i = 0u; i < g_n5_words; i++) g_n5_prev[i] = cur[i];
        g_n5_depth = 1u;
        g_n5_head = 0u;
        return g_n5_depth;
    }
    uint32_t *slot = g_n5_ring[g_n5_head];
    for (uint32_t i = 0u; i < g_n5_words; i++) {
        slot[i] = g_n5_prev[i] ^ cur[i];
        g_n5_prev[i] = cur[i];
    }
    g_n5_head = (g_n5_head + 1u) % SSP_RING_CAP;
    if (g_n5_depth < SSP_RING_CAP) g_n5_depth++;
    return g_n5_depth;
}

uint32_t ss_pyro_checkpoint_rewind(void) {
    if (g_n5_words == 0u || g_n5_depth <= 1u) return 0u;
    g_n5_head = (g_n5_head + SSP_RING_CAP - 1u) % SSP_RING_CAP;
    const uint32_t *delta = g_n5_ring[g_n5_head];
    uint32_t *cur = (uint32_t *)(void *)&g_st;
    for (uint32_t i = 0u; i < g_n5_words; i++) {
        uint32_t restored = g_n5_prev[i] ^ delta[i];
        cur[i] = restored;
        g_n5_prev[i] = restored;
    }
    g_n5_depth--;
    return 1u;
}

uint32_t ss_pyro_state_bytes(void) { return (uint32_t)sizeof(SsPyroState); }
const uint8_t *ss_pyro_state_ptr(void) { return (const uint8_t *)(const void *)&g_st; }

uint32_t ss_pyro_state_checksum(void) {
    const uint8_t *p = (const uint8_t *)(const void *)&g_st;
    uint32_t h = 2166136261u;
    for (uint32_t i = 0u; i < (uint32_t)sizeof(SsPyroState); i++) {
        h ^= p[i];
        h *= 16777619u;
    }
    return h;
}

/* ── Initialization & Localized Thermal/Blast Injection ────────────────── */

void ss_pyro_inject_burst(float wx, float wy, float wz, float radius,
                          float fuel_amt, float temp_k, float radial_vel, float soot_amt) {
    float r = sp_max(radius, SSP_H * 1.2f);
    float inv_r2 = 1.0f / (r * r);
    int i0 = sp_ifloor((wx - r - SSP_XMIN) * SSP_INV_H);
    int i1 = sp_ifloor((wx + r - SSP_XMIN) * SSP_INV_H) + 1;
    int j0 = sp_ifloor((wy - r - SSP_YMIN) * SSP_INV_H);
    int j1 = sp_ifloor((wy + r - SSP_YMIN) * SSP_INV_H) + 1;
    int k0 = sp_ifloor((wz - r - SSP_ZMIN) * SSP_INV_H);
    int k1 = sp_ifloor((wz + r - SSP_ZMIN) * SSP_INV_H) + 1;

    if (i0 < 1) i0 = 1;
    if (i1 > (int)SS_PYRO_NX - 2) i1 = (int)SS_PYRO_NX - 2;
    if (j0 < 1) j0 = 1;
    if (j1 > (int)SS_PYRO_NY - 2) j1 = (int)SS_PYRO_NY - 2;
    if (k0 < 1) k0 = 1;
    if (k1 > (int)SS_PYRO_NZ - 2) k1 = (int)SS_PYRO_NZ - 2;

    for (int k = k0; k <= k1; k++) {
        float cz = SSP_ZMIN + ((float)k + 0.5f) * SSP_H;
        float dz = cz - wz;
        for (int j = j0; j <= j1; j++) {
            float cy = SSP_YMIN + ((float)j + 0.5f) * SSP_H;
            float dy = cy - wy;
            for (int i = i0; i <= i1; i++) {
                float cx = SSP_XMIN + ((float)i + 0.5f) * SSP_H;
                float dx = cx - wx;
                float d2 = dx * dx + dy * dy + dz * dz;
                if (d2 >= r * r) continue;
                float w = 1.0f - d2 * inv_r2;
                w = w * w;
                uint32_t c = idx_c(i, j, k);
                g_st.fuel[c] = sp_clamp(g_st.fuel[c] + fuel_amt * w, 0.0f, 2.5f);
                float target_t = SSP_T_AMB + (temp_k - SSP_T_AMB) * w;
                if (target_t > g_st.temp[c]) g_st.temp[c] = sp_min(target_t, SSP_T_MAX);
                g_st.soot[c] = sp_clamp(g_st.soot[c] + soot_amt * w, 0.0f, 3.0f);

                if (sp_abs(radial_vel) > 1e-4f) {
                    float d = sp_sqrt(d2 + 1e-4f);
                    float inv_d = 1.0f / d;
                    float imp = radial_vel * w;
                    g_st.u[idx_u(i, j, k)]     += dx * inv_d * imp * 0.5f;
                    g_st.u[idx_u(i + 1, j, k)] += dx * inv_d * imp * 0.5f;
                    g_st.v[idx_v(i, j, k)]     += (dy * inv_d + 0.35f) * imp * 0.5f;
                    g_st.v[idx_v(i, j + 1, k)] += (dy * inv_d + 0.35f) * imp * 0.5f;
                    g_st.w[idx_w(i, j, k)]     += dz * inv_d * imp * 0.5f;
                    g_st.w[idx_w(i, j, k + 1)] += dz * inv_d * imp * 0.5f;
                }
            }
        }
    }
}

void ss_pyro_init(uint32_t species, uint32_t seed) {
    sp_zero_bytes(&g_st, (uint32_t)sizeof(SsPyroState));
    for (uint32_t c = 0u; c < SS_PYRO_CELLS; c++) g_st.temp[c] = SSP_T_AMB;
    g_st.species = species <= 4u ? species : 0u;
    g_st.rng = seed ? seed : 0x5059524fu;
    g_st.step_count = 0u;
    g_st.sim_time = 0.0f;
    g_n5_depth = 0u;
    g_n5_head = 0u;

    /* Set sensible physical defaults in uniforms if uninitialized */
    if (g_uniforms[SS_PU_BUOYANCY] <= 0.01f)   g_uniforms[SS_PU_BUOYANCY] = 1.0f;
    if (g_uniforms[SS_PU_VORTICITY] <= 0.01f)  g_uniforms[SS_PU_VORTICITY] = 1.0f;
    if (g_uniforms[SS_PU_SOOT_SCALE] <= 0.01f) g_uniforms[SS_PU_SOOT_SCALE] = 1.0f;
    if (g_uniforms[SS_PU_EMIT_GAIN] <= 0.01f)  g_uniforms[SS_PU_EMIT_GAIN] = 1.0f;
    if (g_uniforms[SS_PU_SHIMMER] <= 0.01f)    g_uniforms[SS_PU_SHIMMER] = 1.0f;
    if (g_uniforms[SS_PU_EXPOSURE] <= 0.01f)   g_uniforms[SS_PU_EXPOSURE] = 1.0f;
    if (g_uniforms[SS_PU_PRESS_ITERS] < 4.0f)  g_uniforms[SS_PU_PRESS_ITERS] = 16.0f;
    g_uniforms[SS_PU_SPECIES] = (float)g_st.species;

    if (g_st.species == 1u) {
        /* Detonation / Fireball: high-enthalpy spherical core with outward blast velocity */
        ss_pyro_inject_burst(0.0f, 0.42f, 0.0f, 0.36f, 2.2f, 2900.0f, 3.8f, 0.55f);
        ss_pyro_inject_burst(0.08f, 0.36f, -0.05f, 0.24f, 1.4f, 2500.0f, 2.2f, 0.35f);
    } else if (g_st.species == 3u) {
        /* High-temperature lean plasma/methane jet */
        ss_pyro_inject_burst(0.0f, 0.22f, 0.0f, 0.26f, 1.6f, 3800.0f, 1.4f, 0.08f);
    } else {
        /* Hearth / Torch / Chemical Flame: grounded glowing base ember bed */
        ss_pyro_inject_burst(0.0f, 0.20f, 0.0f, 0.34f, 1.5f, 2350.0f, 0.65f, 0.12f);
        ss_pyro_inject_burst(-0.14f, 0.16f, 0.10f, 0.22f, 1.1f, 2050.0f, 0.45f, 0.10f);
        ss_pyro_inject_burst(0.14f, 0.16f, -0.08f, 0.22f, 1.1f, 2050.0f, 0.45f, 0.10f);
    }
}

/* ── Continuous Hearth Emitter & Interactive Touch/Acoustic Coupling ───── */

static void apply_emitters_and_touch(float dt) {
    float t = g_st.sim_time;
    float ac = sp_sat(g_uniforms[SS_PU_ACOUSTIC]);
    float fuel_boost = 1.0f + ac * 0.9f;

    if (g_st.species != 1u) {
        /* Continuous buoyant fuel bed near y = 0.06..0.38 with organic multi-lobe flame pulsation */
        float base_temp = (g_st.species == 3u) ? 3600.0f : 2550.0f;
        float up_jet = (g_st.species == 3u) ? 2.4f : 1.35f;
        int i_lo = (int)SS_PYRO_NX / 4;
        int i_hi = (int)SS_PYRO_NX - i_lo - 1;
        for (int k = i_lo; k <= i_hi; k++) {
            float wz = SSP_ZMIN + ((float)k + 0.5f) * SSP_H;
            for (int i = i_lo; i <= i_hi; i++) {
                float wx = SSP_XMIN + ((float)i + 0.5f) * SSP_H;
                float r2 = wx * wx + wz * wz;
                if (r2 > 0.22f) continue;
                /* Three-lobe swirling hearth fuel ring modulated by time so flame tongues dance naturally */
                float ang = sp_sin(t * 2.9f + wx * 6.0f) * sp_cos(t * 2.3f - wz * 6.0f);
                float r_eff = 0.40f + 0.065f * ang;
                if (r2 >= r_eff * r_eff) continue;
                float rad_w = 1.0f - r2 / (r_eff * r_eff);
                rad_w = rad_w * rad_w;
                float pulse = 0.84f + 0.22f * sp_sin(t * 5.2f + wx * 7.5f - wz * 5.0f)
                            + 0.14f * sp_cos(t * 8.1f - wx * 4.5f + wz * 8.0f);
                float w = rad_w * sp_max(0.35f, pulse) * fuel_boost;

                for (int j = 1; j <= 6; j++) {
                    float h_w = (j <= 3) ? 1.0f : (1.0f - (float)(j - 3) * 0.25f);
                    float wh = w * h_w;
                    uint32_t c = idx_c(i, j, k);
                    /* Continuous unburned fuel vapor feed + incandescent hearth base */
                    g_st.fuel[c] = sp_min(2.6f, g_st.fuel[c] + 5.8f * wh * dt);
                    float target_t = SSP_T_AMB + (base_temp - SSP_T_AMB) * sp_min(1.0f, wh * 1.35f);
                    if (target_t > g_st.temp[c]) {
                        g_st.temp[c] += (target_t - g_st.temp[c]) * sp_min(1.0f, 18.0f * dt);
                    }
                    g_st.v[idx_v(i, j + 1, k)] += up_jet * wh * dt * 3.2f;
                    g_st.u[idx_u(i, j, k)] += (-wz * 1.1f + 0.48f * sp_sin(t * 4.1f + wz * 6.5f)) * wh * dt * 2.5f;
                    g_st.w[idx_w(i, j, k)] += ( wx * 1.1f + 0.48f * sp_cos(t * 3.7f - wx * 6.5f)) * wh * dt * 2.5f;
                }
            }
        }
    } else if (g_st.sim_time < 0.24f) {
        /* Detonation afterburn pulse during first 0.24 s */
        ss_pyro_inject_burst(0.0f, 0.48f, 0.0f, 0.34f, 1.4f * dt * 10.0f, 2900.0f, 1.8f * dt * 10.0f, 0.22f * dt * 10.0f);
    }

    /* Interactive pointer / touch stirring & ignition */
    if (g_uniforms[SS_PU_TOUCH_ON] > 0.5f) {
        float tx = g_uniforms[SS_PU_TOUCH_X];
        float ty = g_uniforms[SS_PU_TOUCH_Y];
        float tz = g_uniforms[SS_PU_TOUCH_Z];
        float tvx = g_uniforms[SS_PU_TOUCH_VX];
        float tvy = g_uniforms[SS_PU_TOUCH_VY];
        float tvz = g_uniforms[SS_PU_TOUCH_VZ];
        ss_pyro_inject_burst(tx, ty, tz, 0.26f, 0.9f * dt * 8.0f, 2400.0f, 0.4f, 0.04f);

        int ci = sp_ifloor((tx - SSP_XMIN) * SSP_INV_H);
        int cj = sp_ifloor((ty - SSP_YMIN) * SSP_INV_H);
        int ck = sp_ifloor((tz - SSP_ZMIN) * SSP_INV_H);
        for (int dk = -4; dk <= 4; dk++) {
            int k = ck + dk;
            if (k < 1 || k >= (int)SS_PYRO_NZ - 1) continue;
            for (int dj = -4; dj <= 4; dj++) {
                int j = cj + dj;
                if (j < 1 || j >= (int)SS_PYRO_NY - 1) continue;
                for (int di = -4; di <= 4; di++) {
                    int i = ci + di;
                    if (i < 1 || i >= (int)SS_PYRO_NX - 1) continue;
                    float d2 = (float)(di * di + dj * dj + dk * dk);
                    if (d2 > 16.0f) continue;
                    float w = (1.0f - d2 * (1.0f / 16.0f)) * dt * 14.0f;
                    g_st.u[idx_u(i, j, k)] += tvx * w;
                    g_st.v[idx_v(i, j, k)] += tvy * w;
                    g_st.w[idx_w(i, j, k)] += tvz * w;
                }
            }
        }
    }
}

/* ── Second-Order MacCormack Advection (Monotonic Min/Max Clamped) ─────── */

static void advect_scalar_maccormack(float *phi, float dt, float default_val) {
    /* Step 1: Forward semi-Lagrangian into g_s_a */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float px = (float)i + 0.5f;
                float py = (float)j + 0.5f;
                float pz = (float)k + 0.5f;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                /* Midpoint RK2 backtrace */
                float mx = px - 0.5f * dt * SSP_INV_H * vel.x;
                float my = py - 0.5f * dt * SSP_INV_H * vel.y;
                float mz = pz - 0.5f * dt * SSP_INV_H * vel.z;
                PV3 vmid = sample_vel_cellspace(mx, my, mz);
                float sx = px - dt * SSP_INV_H * vmid.x;
                float sy = py - dt * SSP_INV_H * vmid.y;
                float sz = pz - dt * SSP_INV_H * vmid.z;
                uint32_t c = idx_c(i, j, k);
                if (sx < 0.0f || sx > (float)SS_PYRO_NX || sy < 0.0f || sy > (float)SS_PYRO_NY ||
                    sz < 0.0f || sz > (float)SS_PYRO_NZ) {
                    g_s_a[c] = default_val;
                } else {
                    g_s_a[c] = sample_scalar_grid(phi, sx - 0.5f, sy - 0.5f, sz - 0.5f, 0, 0);
                }
            }
        }
    }
    /* Step 2: Reverse semi-Lagrangian into g_s_b and monotonic error correction */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float px = (float)i + 0.5f;
                float py = (float)j + 0.5f;
                float pz = (float)k + 0.5f;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                float fx = px + dt * SSP_INV_H * vel.x;
                float fy = py + dt * SSP_INV_H * vel.y;
                float fz = pz + dt * SSP_INV_H * vel.z;
                float rev = sample_scalar_grid(g_s_a, fx - 0.5f, fy - 0.5f, fz - 0.5f, 0, 0);

                float bx = px - dt * SSP_INV_H * vel.x;
                float by = py - dt * SSP_INV_H * vel.y;
                float bz = pz - dt * SSP_INV_H * vel.z;
                float mn = 0.0f, mx = 0.0f;
                (void)sample_scalar_grid(phi, bx - 0.5f, by - 0.5f, bz - 0.5f, &mn, &mx);

                uint32_t c = idx_c(i, j, k);
                float corr = g_s_a[c] + 0.5f * (phi[c] - rev);
                g_s_b[c] = sp_clamp(corr, mn, mx);
            }
        }
    }
    sp_copy_bytes(phi, g_s_b, SS_PYRO_CELLS * (uint32_t)sizeof(float));
}

static void advect_velocity_maccormack(float dt) {
    /* Advect U faces */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SSP_UX; i++) {
                float px = (float)i;
                float py = (float)j + 0.5f;
                float pz = (float)k + 0.5f;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                float sx = px - dt * SSP_INV_H * vel.x;
                float sy = py - dt * SSP_INV_H * vel.y;
                float sz = pz - dt * SSP_INV_H * vel.z;
                g_u_a[idx_u(i, j, k)] = sample_u_grid(g_st.u, sx, sy - 0.5f, sz - 0.5f, 0, 0);
            }
        }
    }
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SSP_UX; i++) {
                float px = (float)i, py = (float)j + 0.5f, pz = (float)k + 0.5f;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                float rev = sample_u_grid(g_u_a, px + dt * SSP_INV_H * vel.x, py - 0.5f + dt * SSP_INV_H * vel.y, pz - 0.5f + dt * SSP_INV_H * vel.z, 0, 0);
                float mn = 0.0f, mx = 0.0f;
                (void)sample_u_grid(g_st.u, px - dt * SSP_INV_H * vel.x, py - 0.5f - dt * SSP_INV_H * vel.y, pz - 0.5f - dt * SSP_INV_H * vel.z, &mn, &mx);
                uint32_t u_i = idx_u(i, j, k);
                g_u_b[u_i] = sp_clamp(g_u_a[u_i] + 0.5f * (g_st.u[u_i] - rev), mn, mx);
            }
        }
    }

    /* Advect V faces */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SSP_VY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float px = (float)i + 0.5f, py = (float)j, pz = (float)k + 0.5f;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                float sx = px - dt * SSP_INV_H * vel.x;
                float sy = py - dt * SSP_INV_H * vel.y;
                float sz = pz - dt * SSP_INV_H * vel.z;
                g_v_a[idx_v(i, j, k)] = sample_v_grid(g_st.v, sx - 0.5f, sy, sz - 0.5f, 0, 0);
            }
        }
    }
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SSP_VY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float px = (float)i + 0.5f, py = (float)j, pz = (float)k + 0.5f;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                float rev = sample_v_grid(g_v_a, px - 0.5f + dt * SSP_INV_H * vel.x, py + dt * SSP_INV_H * vel.y, pz - 0.5f + dt * SSP_INV_H * vel.z, 0, 0);
                float mn = 0.0f, mx = 0.0f;
                (void)sample_v_grid(g_st.v, px - 0.5f - dt * SSP_INV_H * vel.x, py - dt * SSP_INV_H * vel.y, pz - 0.5f - dt * SSP_INV_H * vel.z, &mn, &mx);
                uint32_t v_i = idx_v(i, j, k);
                g_v_b[v_i] = sp_clamp(g_v_a[v_i] + 0.5f * (g_st.v[v_i] - rev), mn, mx);
            }
        }
    }

    /* Advect W faces */
    for (int k = 0; k < (int)SSP_WZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float px = (float)i + 0.5f, py = (float)j + 0.5f, pz = (float)k;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                float sx = px - dt * SSP_INV_H * vel.x;
                float sy = py - dt * SSP_INV_H * vel.y;
                float sz = pz - dt * SSP_INV_H * vel.z;
                g_w_a[idx_w(i, j, k)] = sample_w_grid(g_st.w, sx - 0.5f, sy - 0.5f, sz, 0, 0);
            }
        }
    }
    for (int k = 0; k < (int)SSP_WZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float px = (float)i + 0.5f, py = (float)j + 0.5f, pz = (float)k;
                PV3 vel = sample_vel_cellspace(px, py, pz);
                float rev = sample_w_grid(g_w_a, px - 0.5f + dt * SSP_INV_H * vel.x, py - 0.5f + dt * SSP_INV_H * vel.y, pz + dt * SSP_INV_H * vel.z, 0, 0);
                float mn = 0.0f, mx = 0.0f;
                (void)sample_w_grid(g_st.w, px - 0.5f - dt * SSP_INV_H * vel.x, py - 0.5f - dt * SSP_INV_H * vel.y, pz - dt * SSP_INV_H * vel.z, &mn, &mx);
                uint32_t w_i = idx_w(i, j, k);
                g_w_b[w_i] = sp_clamp(g_w_a[w_i] + 0.5f * (g_st.w[w_i] - rev), mn, mx);
            }
        }
    }

    sp_copy_bytes(g_st.u, g_u_b, SSP_U_COUNT * (uint32_t)sizeof(float));
    sp_copy_bytes(g_st.v, g_v_b, SSP_V_COUNT * (uint32_t)sizeof(float));
    sp_copy_bytes(g_st.w, g_w_b, SSP_W_COUNT * (uint32_t)sizeof(float));
}

/* ── Arrhenius Combustion, Thermal Expansion, Radiative Cooling ────────── */

static void apply_combustion_and_cooling(float dt) {
    const float k_burn = (g_st.species == 1u) ? 7.5f : 3.2f;
    const float t_act  = 980.0f;
    const float dT_comb = (g_st.species == 3u) ? 3400.0f : 2750.0f;
    const float soot_yield = (g_st.species == 3u) ? 0.14f : ((g_st.species == 1u) ? 1.45f : 0.72f);
    const float exp_alpha = (g_st.species == 1u) ? 1.85f : 0.42f;
    const float c_rad = (g_st.species == 3u) ? 620.0f : 440.0f;
    const float inv_tref4 = 1.0f / (SSP_T_REF * SSP_T_REF * SSP_T_REF * SSP_T_REF);
    const float tamb4 = SSP_T_AMB * SSP_T_AMB * SSP_T_AMB * SSP_T_AMB;

    for (uint32_t c = 0u; c < SS_PYRO_CELLS; c++) {
        float yf = g_st.fuel[c];
        float T  = g_st.temp[c];
        float s  = g_st.soot[c];
        float s_div = 0.0f;

        if (yf > 1e-4f && T > SSP_T_IGN) {
            float rate = k_burn * yf * sp_exp(-t_act / T);
            float burned = sp_min(yf, rate * dt);
            yf -= burned;
            T = sp_min(SSP_T_MAX, T + dT_comb * burned);
            s = sp_min(3.5f, s + soot_yield * burned);
            s_div = exp_alpha * (burned / sp_max(dt, 1e-4f));
        }

        /* High-temperature soot oxidation in blazing oxygen-rich core (> 1950 K) */
        if (T > 1950.0f && s > 0.0f) {
            float ox = sp_min(s, 0.85f * ((T - 1950.0f) / 1000.0f) * s * dt);
            s -= ox;
        }

        /* Physical Stefan-Boltzmann T^4 radiative cooling (implicit-stabilized) */
        if (T > SSP_T_AMB) {
            float T2 = T * T;
            float T4 = T2 * T2;
            float dT_rad = c_rad * (T4 - tamb4) * inv_tref4 * dt;
            /* Linear convective-mixing floor cooling */
            float dT_mix = 0.42f * (T - SSP_T_AMB) * dt;
            float loss = dT_rad + dT_mix;
            /* Exact positive-preserving clamp */
            T = SSP_T_AMB + (T - SSP_T_AMB) / (1.0f + loss / sp_max(1.0f, T - SSP_T_AMB));
        }

        /* Gentle soot dissipation near top outflow */
        s *= (1.0f - 0.14f * dt);

        g_st.fuel[c] = yf;
        g_st.temp[c] = T;
        g_st.soot[c] = s;
        g_div[c]     = s_div;
    }
}

/* ── Buoyancy, Wind, Vorticity Confinement, Curl Turbulence ────────────── */

static void apply_forces_and_vorticity(float dt) {
    float buoy_mul = g_uniforms[SS_PU_BUOYANCY];
    float vort_mul = g_uniforms[SS_PU_VORTICITY];
    float wind_x   = g_uniforms[SS_PU_WIND_X];
    float wind_z   = g_uniforms[SS_PU_WIND_Z];
    float t        = g_st.sim_time;

    /* 1. Thermal buoyancy + soot drag on interior V faces */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 1; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                uint32_t c0 = idx_c(i, j - 1, k);
                uint32_t c1 = idx_c(i, j, k);
                float t_avg = 0.5f * (g_st.temp[c0] + g_st.temp[c1]);
                float s_avg = 0.5f * (g_st.soot[c0] + g_st.soot[c1]);
                float dT = sp_max(0.0f, t_avg - SSP_T_AMB) * (1.0f / (SSP_T_REF - SSP_T_AMB));
                float fy = (3.4f * buoy_mul * dT - 0.30f * s_avg);
                g_st.v[idx_v(i, j, k)] += fy * dt;
            }
        }
    }

    /* Ambient crosswind + subtle curl turbulence inside warm active cells */
    for (int k = 1; k < (int)SS_PYRO_NZ - 1; k++) {
        float wz = SSP_ZMIN + ((float)k + 0.5f) * SSP_H;
        for (int j = 1; j < (int)SS_PYRO_NY - 1; j++) {
            float wy = SSP_YMIN + ((float)j + 0.5f) * SSP_H;
            for (int i = 1; i < (int)SS_PYRO_NX - 1; i++) {
                uint32_t c = idx_c(i, j, k);
                float act = sp_sat((g_st.temp[c] - SSP_T_AMB) * (1.0f / 800.0f) + g_st.soot[c] * 1.4f);
                if (act < 0.01f) continue;
                float wx = SSP_XMIN + ((float)i + 0.5f) * SSP_H;
                float tx = sp_sin(wy * 5.8f - t * 4.2f + wz * 4.5f) * sp_cos(wx * 5.1f + t * 3.1f);
                float tz = sp_cos(wy * 5.3f - t * 3.9f - wx * 4.7f) * sp_sin(wz * 5.4f - t * 2.7f);
                float f_turb = 1.65f * act * vort_mul * dt;
                g_st.u[idx_u(i, j, k)]     += (wind_x * act * dt + tx * f_turb);
                g_st.w[idx_w(i, j, k)]     += (wind_z * act * dt + tz * f_turb);
            }
        }
    }

    /* 2. Discrete cell-centered curl omega = curl(u) and magnitude |omega| */
    float inv_2h = 0.5f * SSP_INV_H;
    for (int k = 1; k < (int)SS_PYRO_NZ - 1; k++) {
        for (int j = 1; j < (int)SS_PYRO_NY - 1; j++) {
            for (int i = 1; i < (int)SS_PYRO_NX - 1; i++) {
                float u_yp = 0.5f * (g_st.u[idx_u(i, j + 1, k)] + g_st.u[idx_u(i + 1, j + 1, k)]);
                float u_ym = 0.5f * (g_st.u[idx_u(i, j - 1, k)] + g_st.u[idx_u(i + 1, j - 1, k)]);
                float u_zp = 0.5f * (g_st.u[idx_u(i, j, k + 1)] + g_st.u[idx_u(i + 1, j, k + 1)]);
                float u_zm = 0.5f * (g_st.u[idx_u(i, j, k - 1)] + g_st.u[idx_u(i + 1, j, k - 1)]);

                float v_xp = 0.5f * (g_st.v[idx_v(i + 1, j, k)] + g_st.v[idx_v(i + 1, j + 1, k)]);
                float v_xm = 0.5f * (g_st.v[idx_v(i - 1, j, k)] + g_st.v[idx_v(i - 1, j + 1, k)]);
                float v_zp = 0.5f * (g_st.v[idx_v(i, j, k + 1)] + g_st.v[idx_v(i, j + 1, k + 1)]);
                float v_zm = 0.5f * (g_st.v[idx_v(i, j, k - 1)] + g_st.v[idx_v(i, j + 1, k - 1)]);

                float w_xp = 0.5f * (g_st.w[idx_w(i + 1, j, k)] + g_st.w[idx_w(i + 1, j, k + 1)]);
                float w_xm = 0.5f * (g_st.w[idx_w(i - 1, j, k)] + g_st.w[idx_w(i - 1, j, k + 1)]);
                float w_yp = 0.5f * (g_st.w[idx_w(i, j + 1, k)] + g_st.w[idx_w(i, j + 1, k + 1)]);
                float w_ym = 0.5f * (g_st.w[idx_w(i, j - 1, k)] + g_st.w[idx_w(i, j - 1, k + 1)]);

                float ox = (w_yp - w_ym - (v_zp - v_zm)) * inv_2h;
                float oy = (u_zp - u_zm - (w_xp - w_xm)) * inv_2h;
                float oz = (v_xp - v_xm - (u_yp - u_ym)) * inv_2h;

                uint32_t c = idx_c(i, j, k);
                g_curl_x[c] = ox;
                g_curl_y[c] = oy;
                g_curl_z[c] = oz;
                g_curl_m[c] = sp_sqrt(ox * ox + oy * oy + oz * oz);
            }
        }
    }

    /* 3. Vorticity confinement force f_vc = eps * h * (N x omega) */
    float eps_h = 2.6f * vort_mul * SSP_H * dt;
    for (int k = 2; k < (int)SS_PYRO_NZ - 2; k++) {
        for (int j = 2; j < (int)SS_PYRO_NY - 2; j++) {
            for (int i = 2; i < (int)SS_PYRO_NX - 2; i++) {
                uint32_t c = idx_c(i, j, k);
                float gx = (g_curl_m[idx_c(i + 1, j, k)] - g_curl_m[idx_c(i - 1, j, k)]) * inv_2h;
                float gy = (g_curl_m[idx_c(i, j + 1, k)] - g_curl_m[idx_c(i, j - 1, k)]) * inv_2h;
                float gz = (g_curl_m[idx_c(i, j, k + 1)] - g_curl_m[idx_c(i, j, k - 1)]) * inv_2h;
                float gl = sp_sqrt(gx * gx + gy * gy + gz * gz) + 1e-5f;
                float nx = gx / gl, ny = gy / gl, nz = gz / gl;
                float ox = g_curl_x[c], oy = g_curl_y[c], oz = g_curl_z[c];
                float fx = (ny * oz - nz * oy) * eps_h;
                float fy = (nz * ox - nx * oz) * eps_h;
                float fz = (nx * oy - ny * ox) * eps_h;

                g_st.u[idx_u(i, j, k)]     += 0.5f * fx;
                g_st.u[idx_u(i + 1, j, k)] += 0.5f * fx;
                g_st.v[idx_v(i, j, k)]     += 0.5f * fy;
                g_st.v[idx_v(i, j + 1, k)] += 0.5f * fy;
                g_st.w[idx_w(i, j, k)]     += 0.5f * fz;
                g_st.w[idx_w(i, j, k + 1)] += 0.5f * fz;
            }
        }
    }
}

/* ── Boundary-Exact Red-Black SOR Pressure Projection ──────────────────── */

static void project_velocity(void) {
    /* Enforce solid floor no-penetration v(i, 0, k) = 0 */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int i = 0; i < (int)SS_PYRO_NX; i++) {
            g_st.v[idx_v(i, 0, k)] = 0.0f;
        }
    }

    /* Compute RHS = (div(u) - S_div) * h */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float du = g_st.u[idx_u(i + 1, j, k)] - g_st.u[idx_u(i, j, k)];
                float dv = g_st.v[idx_v(i, j + 1, k)] - g_st.v[idx_v(i, j, k)];
                float dw = g_st.w[idx_w(i, j, k + 1)] - g_st.w[idx_w(i, j, k)];
                uint32_t c = idx_c(i, j, k);
                g_s_a[c] = (du + dv + dw) - g_div[c] * SSP_H;
            }
        }
    }

    int iters = (int)(g_uniforms[SS_PU_PRESS_ITERS] + 0.5f);
    if (iters < 4) iters = 16;
    if (iters > 600) iters = 600;
    const float omega = (iters > 60) ? 1.84f : 1.76f;

    /* Red-Black Gauss-Seidel SOR with Neumann floor (j=0) and Dirichlet open sides/top (p=0 outside) */
    for (int it = 0; it < iters; it++) {
        for (int color = 0; color < 2; color++) {
            for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
                for (int j = 0; j < (int)SS_PYRO_NY; j++) {
                    int i_start = (j + k + color) & 1;
                    for (int i = i_start; i < (int)SS_PYRO_NX; i += 2) {
                        float sum = 0.0f;
                        float diag = 6.0f;
                        if (i > 0) sum += g_st.pres[idx_c(i - 1, j, k)];
                        if (i + 1 < (int)SS_PYRO_NX) sum += g_st.pres[idx_c(i + 1, j, k)];
                        if (j > 0) {
                            sum += g_st.pres[idx_c(i, j - 1, k)];
                        } else {
                            diag -= 1.0f; /* Neumann solid floor: dp/dy = 0 */
                        }
                        if (j + 1 < (int)SS_PYRO_NY) sum += g_st.pres[idx_c(i, j + 1, k)];
                        if (k > 0) sum += g_st.pres[idx_c(i, j, k - 1)];
                        if (k + 1 < (int)SS_PYRO_NZ) sum += g_st.pres[idx_c(i, j, k + 1)];

                        uint32_t c = idx_c(i, j, k);
                        float p_new = (sum - g_s_a[c]) / diag;
                        g_st.pres[c] += omega * (p_new - g_st.pres[c]);
                    }
                }
            }
        }
    }

    /* Subtract pressure gradient from all MAC faces */
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SSP_UX; i++) {
                float p_r = (i < (int)SS_PYRO_NX) ? g_st.pres[idx_c(i, j, k)] : 0.0f;
                float p_l = (i > 0) ? g_st.pres[idx_c(i - 1, j, k)] : 0.0f;
                g_st.u[idx_u(i, j, k)] -= (p_r - p_l);
            }
        }
    }
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 1; j < (int)SSP_VY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float p_u = (j < (int)SS_PYRO_NY) ? g_st.pres[idx_c(i, j, k)] : 0.0f;
                float p_d = g_st.pres[idx_c(i, j - 1, k)];
                g_st.v[idx_v(i, j, k)] -= (p_u - p_d);
            }
        }
    }
    for (int k = 0; k < (int)SSP_WZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float p_f = (k < (int)SS_PYRO_NZ) ? g_st.pres[idx_c(i, j, k)] : 0.0f;
                float p_b = (k > 0) ? g_st.pres[idx_c(i, j, k - 1)] : 0.0f;
                g_st.w[idx_w(i, j, k)] -= (p_f - p_b);
            }
        }
    }
}

/* ── Lagrangian Incandescent Sparks & Embers ───────────────────────────── */

static void step_embers(float dt) {
    /* Spawn fresh embers near active flame core */
    uint32_t spawned = 0u;
    uint32_t target_spawn = (g_st.species == 1u) ? 10u : 4u;
    for (uint32_t e = 0u; e < SS_PYRO_MAX_EMBERS && spawned < target_spawn; e++) {
        if (g_st.embers[e].life > 0.0f) continue;
        float ang = sp_rand01(&g_st.rng) * SSP_TWO_PI;
        float rad = sp_sqrt(sp_rand01(&g_st.rng)) * 0.28f;
        float wx = sp_cos(ang) * rad;
        float wz = sp_sin(ang) * rad;
        float wy = 0.08f + sp_rand01(&g_st.rng) * 0.42f;
        float px = (wx - SSP_XMIN) * SSP_INV_H;
        float py = (wy - SSP_YMIN) * SSP_INV_H;
        float pz = (wz - SSP_ZMIN) * SSP_INV_H;
        float local_t = sample_scalar_grid(g_st.temp, px - 0.5f, py - 0.5f, pz - 0.5f, 0, 0);
        if (local_t < 900.0f) continue;
        PV3 fv = sample_vel_cellspace(px, py, pz);
        g_st.embers[e].x = wx;
        g_st.embers[e].y = wy;
        g_st.embers[e].z = wz;
        g_st.embers[e].vx = fv.x * 1.15f + (sp_rand01(&g_st.rng) - 0.5f) * 0.6f;
        g_st.embers[e].vy = fv.y * 1.15f + 0.55f + sp_rand01(&g_st.rng) * 0.65f;
        g_st.embers[e].vz = fv.z * 1.15f + (sp_rand01(&g_st.rng) - 0.5f) * 0.6f;
        g_st.embers[e].temp_k = sp_min(SSP_T_MAX, local_t + 450.0f);
        g_st.embers[e].life = 0.7f + sp_rand01(&g_st.rng) * 1.4f;
        spawned++;
    }

    /* Advect live embers via Stokes drag + gravity + floor bounce */
    for (uint32_t e = 0u; e < SS_PYRO_MAX_EMBERS; e++) {
        PyroEmber *em = &g_st.embers[e];
        if (em->life <= 0.0f) continue;
        em->life -= dt;
        if (em->life <= 0.0f) { em->life = 0.0f; continue; }

        float px = (em->x - SSP_XMIN) * SSP_INV_H;
        float py = (em->y - SSP_YMIN) * SSP_INV_H;
        float pz = (em->z - SSP_ZMIN) * SSP_INV_H;
        PV3 fv = sample_vel_cellspace(px, py, pz);
        float drag = sp_min(1.0f, 3.8f * dt);
        em->vx += (fv.x - em->vx) * drag;
        em->vy += (fv.y - em->vy) * drag - 0.45f * dt;
        em->vz += (fv.z - em->vz) * drag;

        em->x += em->vx * dt;
        em->y += em->vy * dt;
        em->z += em->vz * dt;

        if (em->y < 0.015f) {
            em->y = 0.015f;
            em->vy = sp_abs(em->vy) * 0.45f;
            em->vx *= 0.7f;
            em->vz *= 0.7f;
        }
        if (em->x < SSP_XMIN || em->x > SSP_XMAX || em->y > SSP_YMAX || em->z < SSP_ZMIN || em->z > SSP_ZMAX) {
            em->life = 0.0f;
            continue;
        }
        em->temp_k = SSP_T_AMB + (em->temp_k - SSP_T_AMB) * sp_exp(-0.95f * dt);
    }
}

void ss_pyro_step(float dt) {
    float cdt = sp_clamp(dt, 0.001f, 0.045f);
    apply_emitters_and_touch(cdt);
    advect_velocity_maccormack(cdt);
    advect_scalar_maccormack(g_st.fuel, cdt, 0.0f);
    advect_scalar_maccormack(g_st.temp, cdt, SSP_T_AMB);
    advect_scalar_maccormack(g_st.soot, cdt, 0.0f);
    apply_combustion_and_cooling(cdt);
    apply_forces_and_vorticity(cdt);
    project_velocity();
    step_embers(cdt);
    g_st.sim_time += cdt;
    g_st.step_count++;
    g_uniforms[SS_PU_TIME] = g_st.sim_time;
}

/* ── Analytical Diagnostics / Silicon Oracles ──────────────────────────── */

float ss_pyro_max_divergence_residual(void) {
    float mx = 0.0f;
    for (int k = 0; k < (int)SS_PYRO_NZ; k++) {
        for (int j = 0; j < (int)SS_PYRO_NY; j++) {
            for (int i = 0; i < (int)SS_PYRO_NX; i++) {
                float du = g_st.u[idx_u(i + 1, j, k)] - g_st.u[idx_u(i, j, k)];
                float dv = g_st.v[idx_v(i, j + 1, k)] - g_st.v[idx_v(i, j, k)];
                float dw = g_st.w[idx_w(i, j, k + 1)] - g_st.w[idx_w(i, j, k)];
                float res = sp_abs((du + dv + dw) * SSP_INV_H - g_div[idx_c(i, j, k)]);
                if (res > mx) mx = res;
            }
        }
    }
    return mx;
}

float ss_pyro_total_thermal_energy(void) {
    double sum = 0.0;
    for (uint32_t c = 0u; c < SS_PYRO_CELLS; c++) {
        float dT = g_st.temp[c] - SSP_T_AMB;
        if (dT > 0.0f) sum += (double)dT;
    }
    return (float)(sum * (double)(SSP_H * SSP_H * SSP_H));
}

uint32_t ss_pyro_active_brick_count(void) { return g_frame.active_bricks; }

/* ── Mode 4 Optical Preparation: Active N3a Bricks + Volumetric Irradiance ─ */

static void build_bricks_and_irradiance(void) {
    uint32_t active = 0u;
    for (int bz = 0; bz < (int)SS_PYRO_BZ; bz++) {
        for (int by = 0; by < (int)SS_PYRO_BY; by++) {
            for (int bx = 0; bx < (int)SS_PYRO_BX; bx++) {
                uint8_t on = 0u;
                for (int dz = 0; dz < 4 && !on; dz++) {
                    for (int dy = 0; dy < 4 && !on; dy++) {
                        for (int dx = 0; dx < 4; dx++) {
                            uint32_t c = idx_c(bx * 4 + dx, by * 4 + dy, bz * 4 + dz);
                            if (g_st.temp[c] > 420.0f || g_st.soot[c] > 0.012f) {
                                on = 1u;
                                break;
                            }
                        }
                    }
                }
                g_bricks[idx_b(bx, by, bz)] = on;
                if (on) active++;
            }
        }
    }
    g_frame.active_bricks = active;

    /* Seed half-res (20x28x20) volumetric irradiance grid with Planck flame emission */
    float soot_sc = g_frame.soot_scale;
    float emit_g  = g_frame.emit_gain;
    float sum_lr = 0.0f, sum_lg = 0.0f, sum_lb = 0.0f;
    float sum_wx = 0.0f, sum_wy = 0.0f, sum_wz = 0.0f, sum_w = 0.0f;

    for (int lk = 0; lk < (int)SS_PYRO_LZ; lk++) {
        for (int lj = 0; lj < (int)SS_PYRO_LY; lj++) {
            for (int li = 0; li < (int)SS_PYRO_LX; li++) {
                float er = 0.0f, eg = 0.0f, eb = 0.0f, s_acc = 0.0f;
                for (int dz = 0; dz < 2; dz++) {
                    for (int dy = 0; dy < 2; dy++) {
                        for (int dx = 0; dx < 2; dx++) {
                            uint32_t c = idx_c(li * 2 + dx, lj * 2 + dy, lk * 2 + dz);
                            float r = 0.0f, g = 0.0f, b = 0.0f;
                            ss_pyro_planck_rgb(g_st.temp[c], g_frame.species, &r, &g, &b);
                            er += r; eg += g; eb += b;
                            s_acc += g_st.soot[c];
                        }
                    }
                }
                er *= 0.125f * emit_g;
                eg *= 0.125f * emit_g;
                eb *= 0.125f * emit_g;
                s_acc *= 0.125f * soot_sc;

                uint32_t lc = idx_l(li, lj, lk);
                g_rad_r[lc] = er;
                g_rad_g[lc] = eg;
                g_rad_b[lc] = eb;
                /* Local cell transmission factor across 2*h = 0.10 m */
                g_rad_ext[lc] = sp_exp(-(0.12f + 1.45f * s_acc));

                float lum = er * 0.25f + eg * 0.65f + eb * 0.10f;
                if (lum > 0.01f) {
                    sum_lr += er; sum_lg += eg; sum_lb += eb;
                    float wx = SSP_XMIN + ((float)li + 0.5f) * (2.0f * SSP_H);
                    float wy = SSP_YMIN + ((float)lj + 0.5f) * (2.0f * SSP_H);
                    float wz = SSP_ZMIN + ((float)lk + 0.5f) * (2.0f * SSP_H);
                    sum_wx += wx * lum; sum_wy += wy * lum; sum_wz += wz * lum;
                    sum_w += lum;
                }
            }
        }
    }

    if (sum_w > 1e-4f) {
        g_frame.floor_light_pos = pv3(sum_wx / sum_w, sp_max(0.28f, sum_wy / sum_w), sum_wz / sum_w);
        float inv_n = 0.028f;
        g_frame.floor_light_r = sp_min(4.5f, sum_lr * inv_n);
        g_frame.floor_light_g = sp_min(4.5f, sum_lg * inv_n);
        g_frame.floor_light_b = sp_min(4.5f, sum_lb * inv_n);
    } else {
        g_frame.floor_light_pos = pv3(0.0f, 0.4f, 0.0f);
        g_frame.floor_light_r = 0.0f;
        g_frame.floor_light_g = 0.0f;
        g_frame.floor_light_b = 0.0f;
    }

    /* 7 radiative transport diffusion passes outward through smoke extinction */
    for (int pass = 0; pass < 7; pass++) {
        for (int lk = 0; lk < (int)SS_PYRO_LZ; lk++) {
            for (int lj = 0; lj < (int)SS_PYRO_LY; lj++) {
                for (int li = 0; li < (int)SS_PYRO_LX; li++) {
                    uint32_t lc = idx_l(li, lj, lk);
                    float sr = g_rad_r[lc] * 0.42f;
                    float sg = g_rad_g[lc] * 0.42f;
                    float sb = g_rad_b[lc] * 0.42f;
                    float w_nb = 0.096f;
                    if (li > 0) { uint32_t n = idx_l(li - 1, lj, lk); sr += g_rad_r[n] * w_nb; sg += g_rad_g[n] * w_nb; sb += g_rad_b[n] * w_nb; }
                    if (li + 1 < (int)SS_PYRO_LX) { uint32_t n = idx_l(li + 1, lj, lk); sr += g_rad_r[n] * w_nb; sg += g_rad_g[n] * w_nb; sb += g_rad_b[n] * w_nb; }
                    if (lj > 0) { uint32_t n = idx_l(li, lj - 1, lk); sr += g_rad_r[n] * w_nb; sg += g_rad_g[n] * w_nb; sb += g_rad_b[n] * w_nb; }
                    if (lj + 1 < (int)SS_PYRO_LY) { uint32_t n = idx_l(li, lj + 1, lk); sr += g_rad_r[n] * w_nb; sg += g_rad_g[n] * w_nb; sb += g_rad_b[n] * w_nb; }
                    if (lk > 0) { uint32_t n = idx_l(li, lj, lk - 1); sr += g_rad_r[n] * w_nb; sg += g_rad_g[n] * w_nb; sb += g_rad_b[n] * w_nb; }
                    if (lk + 1 < (int)SS_PYRO_LZ) { uint32_t n = idx_l(li, lj, lk + 1); sr += g_rad_r[n] * w_nb; sg += g_rad_g[n] * w_nb; sb += g_rad_b[n] * w_nb; }
                    float att = g_rad_ext[lc];
                    /* Preserve peak source emission while propagating outward into soot */
                    g_rad_tmp_r[lc] = sp_max(g_rad_r[lc] * 0.85f, sr * att);
                    g_rad_tmp_g[lc] = sp_max(g_rad_g[lc] * 0.85f, sg * att);
                    g_rad_tmp_b[lc] = sp_max(g_rad_b[lc] * 0.85f, sb * att);
                }
            }
        }
        sp_copy_bytes(g_rad_r, g_rad_tmp_r, SS_PYRO_LCELLS * (uint32_t)sizeof(float));
        sp_copy_bytes(g_rad_g, g_rad_tmp_g, SS_PYRO_LCELLS * (uint32_t)sizeof(float));
        sp_copy_bytes(g_rad_b, g_rad_tmp_b, SS_PYRO_LCELLS * (uint32_t)sizeof(float));
    }
}

void ss_pyro_prepare_render(void) {
    int w = (int)(g_uniforms[SS_PU_WIDTH] + 0.5f);
    int h = (int)(g_uniforms[SS_PU_HEIGHT] + 0.5f);
    if (w < 16) w = 320;
    if (h < 16) h = 320;
    g_frame.width  = w;
    g_frame.height = h;
    g_frame.yaw    = g_uniforms[SS_PU_YAW];
    g_frame.pitch  = sp_clamp(g_uniforms[SS_PU_PITCH], -0.45f, 1.15f);
    g_frame.zoom   = sp_clamp(g_uniforms[SS_PU_ZOOM] > 0.05f ? g_uniforms[SS_PU_ZOOM] : 1.0f, 0.35f, 3.5f);

    float cy = sp_cos(g_frame.yaw), sy = sp_sin(g_frame.yaw);
    float cp = sp_cos(g_frame.pitch), sp = sp_sin(g_frame.pitch);
    float dist = 3.25f / g_frame.zoom;
    PV3 target = pv3(0.0f, 0.96f, 0.0f);
    g_frame.eye   = pv3(target.x + dist * sy * cp, target.y + dist * sp, target.z + dist * cy * cp);
    g_frame.fwd   = pv3_norm(pv3_sub(target, g_frame.eye));
    g_frame.right = pv3_norm(pv3(-g_frame.fwd.z, 0.0f, g_frame.fwd.x));
    g_frame.up    = pv3_cross(g_frame.right, g_frame.fwd);
    /* Portrait-safe focal length (identical framing across 390x844 phones and 1440x900 desktops) */
    g_frame.focal = 0.5f * sp_min((float)w, (float)h) / 0.48f;
    g_frame.hw    = 0.5f * (float)w;
    g_frame.hh    = 0.5f * (float)h;

    g_frame.species    = g_uniforms[SS_PU_SPECIES];
    g_frame.soot_scale = g_uniforms[SS_PU_SOOT_SCALE] > 0.01f ? g_uniforms[SS_PU_SOOT_SCALE] : 1.0f;
    g_frame.emit_gain  = g_uniforms[SS_PU_EMIT_GAIN]  > 0.01f ? g_uniforms[SS_PU_EMIT_GAIN]  : 1.0f;
    g_frame.shimmer    = g_uniforms[SS_PU_SHIMMER];
    g_frame.exposure   = g_uniforms[SS_PU_EXPOSURE]   > 0.01f ? g_uniforms[SS_PU_EXPOSURE]   : 1.0f;

    /* Populate exact 512-entry Planck RGB LUT for current species (zero per-step expf in raymarch) */
    for (uint32_t i = 0u; i <= SSP_PLANCK_LUT_N; i++) {
        float tk = 620.0f + ((float)i / (float)SSP_PLANCK_LUT_N) * (SSP_T_MAX - 620.0f);
        ss_pyro_planck_rgb(tk, g_frame.species, &g_planck_lut_r[i], &g_planck_lut_g[i], &g_planck_lut_b[i]);
    }

    build_bricks_and_irradiance();
}

/* Sample volumetric irradiance RGB via trilinear interpolation */
static inline void sample_irradiance(float gx, float gy, float gz, float *or_, float *og_, float *ob_) {
    float lx = sp_clamp(gx * 0.5f - 0.5f, 0.0f, (float)(SS_PYRO_LX - 1u) - 1e-4f);
    float ly = sp_clamp(gy * 0.5f - 0.5f, 0.0f, (float)(SS_PYRO_LY - 1u) - 1e-4f);
    float lz = sp_clamp(gz * 0.5f - 0.5f, 0.0f, (float)(SS_PYRO_LZ - 1u) - 1e-4f);
    int i0 = sp_ifloor(lx), j0 = sp_ifloor(ly), k0 = sp_ifloor(lz);
    int i1 = i0 + 1 < (int)SS_PYRO_LX ? i0 + 1 : i0;
    int j1 = j0 + 1 < (int)SS_PYRO_LY ? j0 + 1 : j0;
    int k1 = k0 + 1 < (int)SS_PYRO_LZ ? k0 + 1 : k0;
    float tx = lx - (float)i0, ty = ly - (float)j0, tz = lz - (float)k0;

    uint32_t c000 = idx_l(i0, j0, k0), c100 = idx_l(i1, j0, k0);
    uint32_t c010 = idx_l(i0, j1, k0), c110 = idx_l(i1, j1, k0);
    uint32_t c001 = idx_l(i0, j0, k1), c101 = idx_l(i1, j0, k1);
    uint32_t c011 = idx_l(i0, j1, k1), c111 = idx_l(i1, j1, k1);

    float w000 = (1.0f - tx) * (1.0f - ty) * (1.0f - tz);
    float w100 = tx * (1.0f - ty) * (1.0f - tz);
    float w010 = (1.0f - tx) * ty * (1.0f - tz);
    float w110 = tx * ty * (1.0f - tz);
    float w001 = (1.0f - tx) * (1.0f - ty) * tz;
    float w101 = tx * (1.0f - ty) * tz;
    float w011 = (1.0f - tx) * ty * tz;
    float w111 = tx * ty * tz;

    *or_ = g_rad_r[c000]*w000 + g_rad_r[c100]*w100 + g_rad_r[c010]*w010 + g_rad_r[c110]*w110 +
           g_rad_r[c001]*w001 + g_rad_r[c101]*w101 + g_rad_r[c011]*w011 + g_rad_r[c111]*w111;
    *og_ = g_rad_g[c000]*w000 + g_rad_g[c100]*w100 + g_rad_g[c010]*w010 + g_rad_g[c110]*w110 +
           g_rad_g[c001]*w001 + g_rad_g[c101]*w101 + g_rad_g[c011]*w011 + g_rad_g[c111]*w111;
    *ob_ = g_rad_b[c000]*w000 + g_rad_b[c100]*w100 + g_rad_b[c010]*w010 + g_rad_b[c110]*w110 +
           g_rad_b[c001]*w001 + g_rad_b[c101]*w101 + g_rad_b[c011]*w011 + g_rad_b[c111]*w111;
}

/* Ray-AABB intersection returning [t0, t1]; returns 1 if hit */
static int ray_box_hit(PV3 ro, PV3 rd, float *out_t0, float *out_t1) {
    float tmin = 0.02f, tmax = 20.0f;
    float invx = (sp_abs(rd.x) > 1e-8f) ? (1.0f / rd.x) : 1e8f;
    float invy = (sp_abs(rd.y) > 1e-8f) ? (1.0f / rd.y) : 1e8f;
    float invz = (sp_abs(rd.z) > 1e-8f) ? (1.0f / rd.z) : 1e8f;

    float tx0 = (SSP_XMIN - ro.x) * invx, tx1 = (SSP_XMAX - ro.x) * invx;
    if (tx0 > tx1) { float tmp = tx0; tx0 = tx1; tx1 = tmp; }
    tmin = sp_max(tmin, tx0); tmax = sp_min(tmax, tx1);

    float ty0 = (SSP_YMIN - ro.y) * invy, ty1 = (SSP_YMAX - ro.y) * invy;
    if (ty0 > ty1) { float tmp = ty0; ty0 = ty1; ty1 = tmp; }
    tmin = sp_max(tmin, ty0); tmax = sp_min(tmax, ty1);

    float tz0 = (SSP_ZMIN - ro.z) * invz, tz1 = (SSP_ZMAX - ro.z) * invz;
    if (tz0 > tz1) { float tmp = tz0; tz0 = tz1; tz1 = tmp; }
    tmin = sp_max(tmin, tz0); tmax = sp_min(tmax, tz1);

    if (tmax <= tmin) return 0;
    *out_t0 = tmin;
    *out_t1 = tmax;
    return 1;
}

/* ACES Narkowicz filmic tone curve + sRGB encoding */
static inline uint8_t aces_to_srgb8(float x) {
    if (x <= 0.0f) return 0u;
    float v = (x * (2.51f * x + 0.03f)) / (x * (2.43f * x + 0.59f) + 0.14f);
    v = sp_sat(v);
    float sr = sp_sqrt(v);
    float g = sr * (1.0f + (1.0f - sr) * (0.115f + 0.095f * (1.0f - sr)));
    float s = (v <= 0.0031308f) ? (12.92f * v) : sp_sat(1.055f * g - 0.055f);
    int q = (int)(s * 255.0f + 0.5f);
    return (uint8_t)(q < 0 ? 0 : (q > 255 ? 255 : q));
}

/* Interleaved gradient noise for alias-free volumetric ray jitter */
static inline float ign_hash(int x, int y) {
    float v = 52.9829189f * (((float)x * 0.06711056f + (float)y * 0.00583715f) -
                             sp_floor((float)x * 0.06711056f + (float)y * 0.00583715f));
    return v - sp_floor(v);
}

/* ── Mode 4 Participating-Media Planck RTE Scanline Renderer ───────────── */

uint32_t ss_pyro_render_rows(uint32_t y_start, uint32_t y_end, uint8_t *dst_rgba) {
    int w = g_frame.width;
    int h = g_frame.height;
    if (!dst_rgba || w <= 0 || h <= 0) return 0u;
    if ((int)y_end > h) y_end = (uint32_t)h;
    if (y_start >= y_end) return 0u;

    /* Pre-project live embers onto screen space once per call (fast O(256)) */
    float emb_sx[SS_PYRO_MAX_EMBERS];
    float emb_sy[SS_PYRO_MAX_EMBERS];
    float emb_dx[SS_PYRO_MAX_EMBERS];
    float emb_dy[SS_PYRO_MAX_EMBERS];
    float emb_r[SS_PYRO_MAX_EMBERS];
    float emb_g[SS_PYRO_MAX_EMBERS];
    float emb_b[SS_PYRO_MAX_EMBERS];
    float emb_rad[SS_PYRO_MAX_EMBERS];
    uint32_t n_emb = 0u;

    for (uint32_t e = 0u; e < SS_PYRO_MAX_EMBERS; e++) {
        const PyroEmber *em = &g_st.embers[e];
        if (em->life <= 0.0f || em->temp_k < 750.0f) continue;
        PV3 rel = pv3_sub(pv3(em->x, em->y, em->z), g_frame.eye);
        float cz = pv3_dot(rel, g_frame.fwd);
        if (cz < 0.25f) continue;
        float cx = pv3_dot(rel, g_frame.right);
        float cy = pv3_dot(rel, g_frame.up);
        float inv_cz = g_frame.focal / cz;
        float sx = g_frame.hw + cx * inv_cz;
        float sy = g_frame.hh - cy * inv_cz;
        if (sx < -24.0f || sx > (float)w + 24.0f || sy < -24.0f || sy > (float)h + 24.0f) continue;

        /* Short motion streak from velocity */
        PV3 rel2 = pv3_sub(pv3(em->x - em->vx * 0.018f, em->y - em->vy * 0.018f, em->z - em->vz * 0.018f), g_frame.eye);
        float cz2 = sp_max(0.25f, pv3_dot(rel2, g_frame.fwd));
        float sx2 = g_frame.hw + pv3_dot(rel2, g_frame.right) * (g_frame.focal / cz2);
        float sy2 = g_frame.hh - pv3_dot(rel2, g_frame.up) * (g_frame.focal / cz2);

        float r = 0.0f, g = 0.0f, b = 0.0f;
        ss_pyro_planck_rgb(em->temp_k, g_frame.species, &r, &g, &b);
        float boost = 2.6f * g_frame.emit_gain * sp_min(1.0f, em->life * 2.5f);
        emb_sx[n_emb] = sx;
        emb_sy[n_emb] = sy;
        emb_dx[n_emb] = sx2 - sx;
        emb_dy[n_emb] = sy2 - sy;
        emb_r[n_emb] = r * boost;
        emb_g[n_emb] = g * boost;
        emb_b[n_emb] = b * boost;
        emb_rad[n_emb] = sp_clamp(0.011f * inv_cz, 1.3f, 4.2f);
        n_emb++;
    }

    const float ds_fine = 0.048f;
    const float soot_sc = g_frame.soot_scale;
    const float emit_g  = g_frame.emit_gain;
    const float expo    = g_frame.exposure;
    const float shim    = g_frame.shimmer;
    /* Subtle darkroom key rim light from upper-right to sculpt outer smoke silhouettes */
    const PV3 rim_dir = pv3_norm(pv3(0.42f, 0.78f, 0.46f));
    const float hg_g = 0.38f;
    const float hg_num = 1.0f - hg_g * hg_g;

    uint32_t lit_pixels = 0u;

    for (uint32_t y = y_start; y < y_end; y++) {
        uint8_t *row_out = dst_rgba + (y - y_start) * (uint32_t)w * 4u;
        float sy_cam = (g_frame.hh - ((float)y + 0.5f)) / g_frame.focal;

        for (int x = 0; x < w; x++) {
            float sx_cam = (((float)x + 0.5f) - g_frame.hw) / g_frame.focal;
            PV3 rd = pv3_norm(pv3_add(g_frame.fwd, pv3_add(pv3_mul(g_frame.right, sx_cam), pv3_mul(g_frame.up, sy_cam))));
            PV3 ro = g_frame.eye;

            /* 1. Compute subtle obsidian plinth floor radiance at y = 0 (lit dynamically by firelight) */
            float bg_r = 0.0f, bg_g = 0.0f, bg_b = 0.0f;
            float t_floor = 1e6f;
            if (rd.y < -1e-4f && ro.y > 0.0f) {
                t_floor = -ro.y / rd.y;
                if (t_floor > 0.02f && t_floor < 14.0f) {
                    float fx = ro.x + rd.x * t_floor;
                    float fz = ro.z + rd.z * t_floor;
                    float r2 = fx * fx + fz * fz;
                    /* Smooth radial darkroom vignette onto pure #000000 edges */
                    float vig = sp_exp(-r2 * 0.92f);
                    float dx = g_frame.floor_light_pos.x - fx;
                    float dy = g_frame.floor_light_pos.y;
                    float dz = g_frame.floor_light_pos.z - fz;
                    float d2 = dx * dx + dy * dy + dz * dz + 0.18f;
                    float ndotl = dy / sp_sqrt(d2);
                    float att = vig * ndotl / (d2 * 1.65f);
                    /* Subtle obsidian sheen (Fresnel grazing) */
                    float f0 = 0.04f + 0.18f * (1.0f + rd.y) * (1.0f + rd.y);
                    float albedo = 0.11f + f0 * 0.35f;
                    bg_r = g_frame.floor_light_r * att * albedo;
                    bg_g = g_frame.floor_light_g * att * albedo;
                    bg_b = g_frame.floor_light_b * att * albedo;
                }
            }

            /* 2. Participating-media Mode 4 Planck RTE volumetric march */
            float acc_r = 0.0f, acc_g = 0.0f, acc_b = 0.0f;
            float trans = 1.0f;
            float t0 = 0.0f, t1 = 0.0f;

            if (ray_box_hit(ro, rd, &t0, &t1)) {
                if (t1 > t_floor) t1 = t_floor;
                if (t1 > t0) {
                    float cos_th = pv3_dot(rd, rim_dir);
                    float hg_den = 1.0f + hg_g * hg_g - 2.0f * hg_g * cos_th;
                    float phase_hg = hg_num / (4.0f * SSP_PI * hg_den * sp_sqrt(hg_den));

                    float jitter = ign_hash(x, (int)y) * ds_fine;
                    float t = t0 + jitter;
                    PV3 pos = pv3_add(ro, pv3_mul(rd, t));
                    PV3 dir = rd;

                    while (t < t1 && trans > 0.015f) {
                        float gx = (pos.x - SSP_XMIN) * SSP_INV_H;
                        float gy = (pos.y - SSP_YMIN) * SSP_INV_H;
                        float gz = (pos.z - SSP_ZMIN) * SSP_INV_H;
                        int bx = sp_ifloor(gx * 0.25f);
                        int by = sp_ifloor(gy * 0.25f);
                        int bz = sp_ifloor(gz * 0.25f);

                        if (bx < 0 || bx >= (int)SS_PYRO_BX || by < 0 || by >= (int)SS_PYRO_BY || bz < 0 || bz >= (int)SS_PYRO_BZ) {
                            t += ds_fine * 2.0f;
                            pos = pv3_add(pos, pv3_mul(dir, ds_fine * 2.0f));
                            continue;
                        }
                        if (!g_bricks[idx_b(bx, by, bz)]) {
                            /* Fast skip across empty 4x4x4 N3a brick */
                            float step_skip = SSP_H * 2.4f;
                            t += step_skip;
                            pos = pv3_add(pos, pv3_mul(dir, step_skip));
                            continue;
                        }

                        float T_k = sample_scalar_grid(g_st.temp, gx - 0.5f, gy - 0.5f, gz - 0.5f, 0, 0);
                        float rho = sample_scalar_grid(g_st.soot, gx - 0.5f, gy - 0.5f, gz - 0.5f, 0, 0) * soot_sc;

                        /* Fast cell-neighbor Gladstone-Dale curved-ray heat shimmer above hot flame core */
                        if (shim > 0.01f && T_k > 480.0f) {
                            int ci = sp_ifloor(gx);
                            int cj = sp_ifloor(gy);
                            int ck = sp_ifloor(gz);
                            if (ci > 0 && ci < (int)SS_PYRO_NX - 1 && cj >= 0 && cj < (int)SS_PYRO_NY && ck > 0 && ck < (int)SS_PYRO_NZ - 1) {
                                float grad_x = g_st.temp[idx_c(ci + 1, cj, ck)] - g_st.temp[idx_c(ci - 1, cj, ck)];
                                float grad_z = g_st.temp[idx_c(ci, cj, ck + 1)] - g_st.temp[idx_c(ci, cj, ck - 1)];
                                float bend = -1.6e-6f * shim * ds_fine;
                                dir = pv3_norm(pv3(dir.x + grad_x * bend, dir.y, dir.z + grad_z * bend));
                            }
                        }

                        /* Planck blackbody emission via exact 512-entry LUT */
                        float er = 0.0f, eg = 0.0f, eb = 0.0f;
                        if (T_k > 620.0f) {
                            lookup_planck_lut(T_k, &er, &eg, &eb);
                            float em_scale = 2.8f * emit_g;
                            er *= em_scale; eg *= em_scale; eb *= em_scale;
                        }

                        /* Extinction & scattering in carbonaceous soot */
                        float sigma_a = 3.2f * rho + (T_k > 750.0f ? 0.55f * sp_sat((T_k - 750.0f) / 1400.0f) : 0.0f);
                        float sigma_s = 1.45f * rho;
                        float sigma_t = sigma_a + sigma_s;

                        if (sigma_t > 1e-4f || er + eg + eb > 1e-4f) {
                            /* Volumetric firelight self-illumination + cool obsidian studio rim scatter */
                            float sr = 0.0f, sg = 0.0f, sb = 0.0f;
                            if (rho > 0.008f) {
                                float ir = 0.0f, ig = 0.0f, ib = 0.0f;
                                sample_irradiance(gx, gy, gz, &ir, &ig, &ib);
                                /* Strong warm flame scattering on inner/lower smoke faces */
                                float sc_fire = sigma_s * 1.45f;
                                sr = ir * sc_fire;
                                sg = ig * sc_fire;
                                sb = ib * sc_fire;
                                /* Cool rim scatter from upper-right darkroom softbox (Henyey-Greenstein) */
                                float rim_h = 0.16f + 0.45f * sp_sat(pos.y / 2.2f);
                                float sc_rim = sigma_s * phase_hg * rim_h;
                                sr += 0.34f * sc_rim;
                                sg += 0.40f * sc_rim;
                                sb += 0.50f * sc_rim;
                            }

                            float dtau = sigma_t * ds_fine;
                            float step_t = sp_exp(-dtau);
                            /* Exact analytic constant-property slab weight (1 - exp(-dtau)) / sigma_t */
                            float integ = (dtau > 1e-4f) ? ((1.0f - step_t) / sigma_t) : ds_fine;
                            acc_r += trans * (er + sr) * integ;
                            acc_g += trans * (eg + sg) * integ;
                            acc_b += trans * (eb + sb) * integ;
                            trans *= step_t;
                        }

                        t += ds_fine;
                        pos = pv3_add(pos, pv3_mul(dir, ds_fine));
                    }
                }
            }

            float out_r = acc_r + trans * bg_r;
            float out_g = acc_g + trans * bg_g;
            float out_b = acc_b + trans * bg_b;

            /* 3. Composite projected incandescent ember streaks (additive HDR) */
            float fx = (float)x + 0.5f;
            float fy = (float)y + 0.5f;
            for (uint32_t e = 0u; e < n_emb; e++) {
                float px = fx - emb_sx[e];
                float py = fy - emb_sy[e];
                float rad = emb_rad[e];
                /* Fast bounding reject */
                float dx = emb_dx[e], dy = emb_dy[e];
                float pad = rad * 2.2f + sp_abs(dx) + sp_abs(dy);
                if (sp_abs(px) > pad || sp_abs(py) > pad) continue;
                float l2 = dx * dx + dy * dy;
                float proj = (l2 > 1e-4f) ? sp_sat((px * dx + py * dy) / l2) : 0.0f;
                float qx = px - dx * proj;
                float qy = py - dy * proj;
                float d2 = qx * qx + qy * qy;
                float inv_r2 = 1.0f / (rad * rad);
                if (d2 < rad * rad * 4.5f) {
                    float w_em = sp_exp(-d2 * inv_r2 * 1.4f);
                    out_r += emb_r[e] * w_em;
                    out_g += emb_g[e] * w_em;
                    out_b += emb_b[e] * w_em;
                }
            }

            out_r *= expo;
            out_g *= expo;
            out_b *= expo;

            uint8_t r8 = aces_to_srgb8(out_r);
            uint8_t g8 = aces_to_srgb8(out_g);
            uint8_t b8 = aces_to_srgb8(out_b);
            if ((uint32_t)r8 + (uint32_t)g8 + (uint32_t)b8 > 3u) lit_pixels++;

            uint32_t off = (uint32_t)x * 4u;
            row_out[off + 0u] = r8;
            row_out[off + 1u] = g8;
            row_out[off + 2u] = b8;
            row_out[off + 3u] = 255u;
        }
    }
    return lit_pixels;
}
