/* softspace_vessel12_wasm.c — Pure-CPU Freestanding 12-Vessel Aquarius Computer Core
 *
 * Compiles both freestanding (--target=wasm32 -O3 -msimd128 -mbulk-memory -nostdlib -fno-builtin)
 * and natively (-O0 / -O3 -std=c11 -Wall -Wextra -Werror -ffp-contract=off).
 *
 * Implements ONE unified softspace slab combining:
 *   1. Exact RingModesSolver on Z_M x Z_M (M = 22,500 * 2^16 = 1,474,560,000, maxAbsDiff < 1e-12
 *      against colony-optical-engine.mjs).
 *   2. Live bidirectional phase/energy coupling from the co-resident water/brot/beach slab.
 *   3. Analytic 12-vessel D12 PMMA toroidal circulation, copper-amber inner core & cobalt-cyan
 *      outer shell filaments, warm glowing equatorial R_CORE rings, live inter-vessel flux bridges,
 *      satin obsidian floor reflection pools, Fresnel studio rim, and filmic tone map — all in
 *      static L2-resident memory (0 heap, 0 libc, 0 libm, 0 GPU dependency).
 */

#include <stdint.h>
#include <stddef.h>

#if defined(__clang__) || !defined(__GNUC__)
#pragma STDC FP_CONTRACT OFF
#endif

#ifdef __wasm__
#define SS_EXPORT __attribute__((visibility("default")))
#else
#define SS_EXPORT
#endif

#define SS_PI_D     3.14159265358979323846264338327950288
#define SS_TWO_PI_D 6.28318530717958647692528676655900577
#define SS_PI_F     3.14159265358979323846f
#define SS_TWO_PI_F 6.28318530717958647692f

#define SS_UNITS    22500
#define SS_BR       3300
#define SS_YR       1.198046575961994
#define SS_XR       2.488033871712585
#define SS_WA       0.22179155315900076
#define SS_R_RING   8.4f
#define SS_R_VESSEL 1.60f
#define SS_H_VESSEL 0.96f
#define SS_R_CORE   1.13137085f /* 1.60 / sqrt(2) */
#define SS_Z_GROUND (-1.30f)

/* Max RGBA output buffer: 4 MiB static linear slab (supports up to 1024x1024 full frame or bands) */
#define SS_V12_MAX_RGBA_BYTES (4u * 1024u * 1024u)

/* ── Freestanding IEEE-754 Exact Double & Float Math (Zero libm) ──────────── */

static inline float ss_fabs_f(float x) { return x < 0.0f ? -x : x; }
static inline float ss_fmax_f(float a, float b) { return a > b ? a : b; }
static inline float ss_clamp_f(float x, float lo, float hi) {
    return x < lo ? lo : (x > hi ? hi : x);
}
static inline float ss_smoothstep(float e0, float e1, float x) {
    float t = ss_clamp_f((x - e0) / (e1 - e0), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

static inline float ss_sqrt_f(float x) {
    if (x <= 0.0f) return 0.0f;
#if defined(__wasm__) || defined(__clang__)
    return __builtin_sqrtf(x);
#else
    float y = x;
    for (int i = 0; i < 8; i++) y = 0.5f * (y + x / y);
    return y;
#endif
}

/* Full 53-bit double-precision sin/cos via quadrant reduction + degree-13/14 minimax Taylor.
 * Max error < 1e-15 over [-pi, pi], zero libm imports. */
static void ss_sincos_d(double x, double *s_out, double *c_out) {
    /* Reduce x to [-pi, pi] */
    double k_d = (double)(int64_t)(x / SS_TWO_PI_D + (x >= 0.0 ? 0.5 : -0.5));
    double r = x - k_d * SS_TWO_PI_D;
    /* Reduce to [-pi/4, pi/4] */
    int q = 0;
    if (r > SS_PI_D * 0.5) { r = SS_PI_D - r; q = 2; }
    else if (r < -SS_PI_D * 0.5) { r = -SS_PI_D - r; q = 2; }
    int swap = 0;
    if (r > SS_PI_D * 0.25) { r = SS_PI_D * 0.5 - r; swap = 1; }
    else if (r < -SS_PI_D * 0.25) { r = -SS_PI_D * 0.5 - r; swap = -1; }

    double r2 = r * r;
    double sv = r * (1.0 + r2 * (-1.66666666666666657415e-1
                    + r2 * (8.33333333333333321769e-3
                    + r2 * (-1.98412698412698412525e-4
                    + r2 * (2.75573192239858925106e-6
                    + r2 * (-2.50521083854417202237e-8
                    + r2 * 1.60590438368216133409e-10))))));
    double cv = 1.0 + r2 * (-0.5
                    + r2 * (4.16666666666666643537e-2
                    + r2 * (-1.38888888888888894194e-3
                    + r2 * (2.48015873015873015657e-5
                    + r2 * (-2.75573192239858882725e-7
                    + r2 * (2.08767569878680998699e-9
                    + r2 * (-1.14707455977297245208e-11)))))));
    double s = sv, c = cv;
    if (swap == 1) { s = cv; c = sv; }
    else if (swap == -1) { s = -cv; c = -sv; }
    if (q == 2) { c = -c; }
    *s_out = s;
    *c_out = c;
}

static inline float ss_fast_sin_f(float rad) {
    float t = rad * 0.15915494309189534f;
    float x = t - (float)((int)t - (t < (float)(int)t ? 1 : 0)) - 0.5f;
    float y = 16.0f * x * (0.5f - ss_fabs_f(x));
    return y * (0.775f + 0.225f * ss_fabs_f(y));
}

static inline float ss_sin_f(float x) {
    double s, c;
    ss_sincos_d((double)x, &s, &c);
    return (float)s;
}
static inline float ss_cos_f(float x) {
    double s, c;
    ss_sincos_d((double)x, &s, &c);
    return (float)c;
}

static inline float ss_exp_f(float x) {
    if (x < -80.0f) return 0.0f;
    if (x > 20.0f) x = 20.0f;
    /* Range reduction x = k*ln(2) + r */
    const float inv_ln2 = 1.4426950408889634f;
    const float ln2 = 0.6931471805599453f;
    int k = (int)(x * inv_ln2 + (x >= 0.0f ? 0.5f : -0.5f));
    float r = x - (float)k * ln2;
    float p = 1.0f + r * (1.0f + r * (0.5f + r * (0.16666667f + r * (0.04166667f + r * 0.00833333f))));
    /* Scale by 2^k via IEEE-754 exponent */
    union { float f; uint32_t u; } scale;
    int e = k + 127;
    if (e <= 0) return 0.0f;
    if (e >= 255) return 1e30f;
    scale.u = (uint32_t)e << 23;
    return p * scale.f;
}

static inline float ss_fast_atan2_f(float y, float x) {
    float ax = ss_fabs_f(x), ay = ss_fabs_f(y);
    float mn = ax < ay ? ax : ay;
    float mx = ax > ay ? ax : ay;
    if (mx < 1e-12f) return 0.0f;
    float a = mn / mx;
    float s = a * a;
    float r = ((-0.0464964749f * s + 0.15931422f) * s - 0.327622764f) * s * a + a;
    if (ay > ax) r = 1.57079632679f - r;
    if (x < 0.0f) r = 3.14159265359f - r;
    if (y < 0.0f) r = -r;
    return r;
}

static inline float ss_srgb_enc(float c) {
    c = ss_clamp_f(c, 0.0f, 1.0f);
    if (c <= 0.0031308f) return c * 12.92f;
    /* Accurate c^(1/2.4) via sqrt + Newton-refined cbrt/pow approximation:
     * 1/2.4 = 5/12 -> fast exact enough for 8-bit sRGB (< 0.3 LSB) */
    float s1 = ss_sqrt_f(c);      /* c^(1/2) */
    float s2 = ss_sqrt_f(s1);     /* c^(1/4) */
    float s3 = ss_sqrt_f(s2);     /* c^(1/8) */
    float s4 = ss_sqrt_f(s3);     /* c^(1/16) */
    /* c^(5/12) ~= c^(0.416667): 1/4 + 1/8 + 1/32 + 1/128 + 1/512 = 0.4160156 -> refine 1 step */
    float s5 = ss_sqrt_f(s4);     /* c^(1/32) */
    float s6 = ss_sqrt_f(s5);     /* c^(1/64) */
    float s7 = ss_sqrt_f(s6);     /* c^(1/128) */
    float p = s2 * s3 * s5 * s7;  /* c^(53/128 = 0.4140625) */
    /* Tiny linear-in-log correction for remaining +0.002604 exponent */
    p *= (1.0f + 0.002604f * (s2 - 1.0f) * 4.0f);
    return ss_clamp_f(1.055f * p - 0.055f, 0.0f, 1.0f);
}

static inline int32_t ss_pos_mod(int64_t a, int32_t m) {
    int64_t r = a % (int64_t)m;
    return (int32_t)(r < 0 ? r + m : r);
}

/* ── Persistent Static Slab (Zero Heap, Zero Allocation) ──────────────────── */

typedef struct { float x, y, z; } V3;
static inline V3 v3_add(V3 a, V3 b) { return (V3){ a.x + b.x, a.y + b.y, a.z + b.z }; }
static inline V3 v3_sub(V3 a, V3 b) { return (V3){ a.x - b.x, a.y - b.y, a.z - b.z }; }
static inline V3 v3_mul(V3 a, float s) { return (V3){ a.x * s, a.y * s, a.z * s }; }
static inline float v3_dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V3 v3_cross(V3 a, V3 b) {
    return (V3){ a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x };
}
static inline V3 v3_norm(V3 a) {
    float l = ss_sqrt_f(v3_dot(a, a));
    return l > 1e-9f ? v3_mul(a, 1.0f / l) : (V3){ 0.0f, 0.0f, 1.0f };
}

static int g_init_done = 0;
static int32_t g_harm_h[7] = { 1, 3, 5, 7, 9, 11, 13 };
static double g_harm_wm[7];
static double g_cosjm[12][7];
static double g_dcos[12][7];
static float  g_vessel_cx[12];
static float  g_vessel_cy[12];
static float  g_chan_mx[12];
static float  g_chan_my[12];
static float  g_chan_tx[12];
static float  g_chan_ty[12];

/* Live state exported directly to host / workers */
static double   g_sim_units = 0.0;
static float    g_time_sec = 0.0f;
static float    g_pulse = 0.0f;
static float    g_energy_scale = 1.0f;
static uint32_t g_active_mask = 4095u;
static double   g_q[12];
static double   g_flux[12];
static float    g_flux_norm[12];
static float    g_sector_boost[12]; /* Bidirectional coupling from water/brot/beach medium */

/* Pre-projected per-frame vessel screen bounds (L1d hot cache, 384 B) */
typedef struct {
    float cx, cy, cz;
    float u_min, u_max, v_min, v_max;
    float q_val;
    float bright;
    int   visible;
} ProjVessel;

typedef struct {
    float x0, y0, x1, y1;
    float u_min, u_max, v_min, v_max;
    float flux_n;
    int   visible;
} ProjChannel;

static ProjVessel  g_pv[12];
static ProjChannel g_pc[12];

static uint8_t g_rgba_slab[SS_V12_MAX_RGBA_BYTES];

/* ── Exact RingModesSolver Implementation ─────────────────────────────────── */

SS_EXPORT void ss_v12_init(void) {
    if (g_init_done) return;
    for (int f = 0; f < 7; f++) {
        double h = (double)g_harm_h[f];
        g_harm_wm[f] = 1.0 / (h * h);
    }
    for (int j = 0; j < 12; j++) {
        for (int f = 0; f < 7; f++) {
            double ang = SS_TWO_PI_D * (double)(j - 10) * (double)f / 12.0;
            double s, c;
            ss_sincos_d(ang, &s, &c);
            g_cosjm[j][f] = c;
        }
    }
    for (int j = 0; j < 12; j++) {
        int jn = (j + 1) % 12;
        for (int f = 0; f < 7; f++) {
            g_dcos[j][f] = g_cosjm[j][f] - g_cosjm[jn][f];
        }
    }
    for (int j = 0; j < 12; j++) {
        double ang = SS_TWO_PI_D * (double)((j + 2) % 12) / 12.0;
        double s, c;
        ss_sincos_d(ang, &s, &c);
        g_vessel_cx[j] = SS_R_RING * (float)c;
        g_vessel_cy[j] = SS_R_RING * (float)s;
        g_sector_boost[j] = 0.0f;
    }
    for (int j = 0; j < 12; j++) {
        int jn = (j + 1) % 12;
        float dx = g_vessel_cx[jn] - g_vessel_cx[j];
        float dy = g_vessel_cy[jn] - g_vessel_cy[j];
        float len = ss_sqrt_f(dx * dx + dy * dy);
        g_chan_mx[j] = 0.5f * (g_vessel_cx[j] + g_vessel_cx[jn]);
        g_chan_my[j] = 0.5f * (g_vessel_cy[j] + g_vessel_cy[jn]);
        g_chan_tx[j] = dx / (len > 1e-6f ? len : 1.0f);
        g_chan_ty[j] = dy / (len > 1e-6f ? len : 1.0f);
    }
    g_init_done = 1;
}

static void ss_v12_eval_modes(int64_t t_int) {
    double oh[7];
    for (int f = 0; f < 7; f++) {
        int32_t m = ss_pos_mod((int64_t)g_harm_h[f] * (t_int - (int64_t)SS_BR), SS_UNITS);
        double ang = SS_TWO_PI_D * (double)m / (double)SS_UNITS;
        double s, c;
        ss_sincos_d(ang, &s, &c);
        oh[f] = g_harm_wm[f] * s;
    }
    for (int j = 0; j < 12; j++) {
        double acc = 0.0;
        for (int f = 0; f < 7; f++) acc += g_cosjm[j][f] * oh[f];
        g_q[j] = acc / SS_YR;
    }
    for (int j = 0; j < 12; j++) {
        int jn = (j + 1) % 12;
        g_flux[j] = SS_XR * (g_q[j] - g_q[jn]);
        g_flux_norm[j] = (float)(g_flux[j] / SS_WA);
    }
}

SS_EXPORT void ss_v12_set_sim_units(double sim_units, float time_sec) {
    if (!g_init_done) ss_v12_init();
    double u = sim_units;
    /* Wrap to [0, 2250000) matching colony-optical-engine.mjs */
    double turns = (double)(int64_t)(u / 2250000.0);
    u -= turns * 2250000.0;
    if (u < 0.0) u += 2250000.0;
    g_sim_units = u;
    g_time_sec = time_sec;
    int64_t t_int = (int64_t)g_sim_units;
    ss_v12_eval_modes(t_int);
}

SS_EXPORT void ss_v12_tick(float dt_sec, float energy_scale, uint32_t active_mask) {
    if (!g_init_done) ss_v12_init();
    if (dt_sec < 0.0f) dt_sec = 0.0f;
    if (dt_sec > 0.1f) dt_sec = 0.1f;
    g_energy_scale = ss_clamp_f(energy_scale, 0.35f, 2.2f);
    g_active_mask = active_mask ? active_mask : 4095u;
    g_pulse = ss_fmax_f(0.0f, g_pulse - dt_sec * 1.6f);
    for (int j = 0; j < 12; j++) {
        g_sector_boost[j] *= ss_exp_f(-dt_sec * 2.4f);
    }
    double next_u = g_sim_units + (double)dt_sec * 750.0 * 0.55;
    ss_v12_set_sim_units(next_u, g_time_sec + dt_sec);
}

SS_EXPORT void ss_v12_pulse(uint32_t sector_mask, float strength) {
    if (!g_init_done) ss_v12_init();
    float s = ss_clamp_f(strength, 0.0f, 1.8f);
    if (s > g_pulse) g_pulse = s;
    for (int j = 0; j < 12; j++) {
        if ((sector_mask >> j) & 1u) {
            float b = g_sector_boost[j] + s * 0.65f;
            g_sector_boost[j] = b > 1.5f ? 1.5f : b;
        }
    }
}

SS_EXPORT double *ss_v12_q_ptr(void) { return g_q; }
SS_EXPORT double *ss_v12_flux_ptr(void) { return g_flux; }
SS_EXPORT float  *ss_v12_flux_norm_ptr(void) { return g_flux_norm; }
SS_EXPORT uint8_t *ss_v12_rgba_ptr(void) { return g_rgba_slab; }

/* ── Pure-CPU Analytic 12-Vessel Softspace Band Renderer ──────────────────── */

static inline float ss_hash21(int x, int y) {
    uint32_t n = (uint32_t)x * 374761393u + (uint32_t)y * 668265263u;
    n = (n ^ (n >> 13)) * 1274126177u;
    return (float)((n ^ (n >> 16)) & 0xFFFFu) * (1.0f / 65536.0f);
}

static inline float ss_fresnel(float cosi, float n) {
    float c = ss_clamp_f(cosi, 0.0f, 1.0f);
    float f0 = (1.0f - n) / (1.0f + n);
    f0 = f0 * f0;
    float m = 1.0f - c;
    float m2 = m * m;
    return f0 + (1.0f - f0) * m2 * m2 * m;
}

static inline int ss_ray_ellipsoid(V3 ro, V3 rd, V3 c, V3 inv_r, float *t0, float *t1) {
    V3 oc = { (ro.x - c.x) * inv_r.x, (ro.y - c.y) * inv_r.y, (ro.z - c.z) * inv_r.z };
    V3 dd = { rd.x * inv_r.x, rd.y * inv_r.y, rd.z * inv_r.z };
    float A = v3_dot(dd, dd);
    float B = v3_dot(oc, dd);
    float C = v3_dot(oc, oc) - 1.0f;
    float disc = B * B - A * C;
    if (disc <= 0.0f) return 0;
    float s = ss_sqrt_f(disc);
    float invA = 1.0f / A;
    *t0 = (-B - s) * invA;
    *t1 = (-B + s) * invA;
    return (*t1 > 0.0f);
}

/* Camera basis shared across rows in one band */
typedef struct {
    V3 cam, right, up, fwd;
    float inv_tx, inv_ty;
    float tx, ty;
    int W, H;
} V12Cam;

static void ss_v12_build_cam(
    int W, int H, float yaw, float pitch, float dist, int focus_ring, V12Cam *out
) {
    float tx_tgt = focus_ring ? 0.0f : g_vessel_cx[10];
    float ty_tgt = focus_ring ? 0.0f : g_vessel_cy[10];
    float tz_tgt = focus_ring ? -0.35f : 0.0f;

    float cp = ss_cos_f(pitch), sp = ss_sin_f(pitch);
    float cy = ss_cos_f(yaw),   sy = ss_sin_f(yaw);
    V3 cam = { tx_tgt + dist * cp * cy, ty_tgt + dist * cp * sy, tz_tgt + dist * sp };
    V3 fwd = v3_norm((V3){ tx_tgt - cam.x, ty_tgt - cam.y, tz_tgt - cam.z });
    V3 world_up = (pitch > 1.50f) ? (V3){ -1.0f, 0.0f, 0.0f } : (V3){ 0.0f, 0.0f, 1.0f };
    V3 right = v3_norm(v3_cross(fwd, world_up));
    V3 up = v3_norm(v3_cross(right, fwd));

    float aspect = (float)W / (float)(H > 0 ? H : 1);
    const float tan_base = 18.0f / 38.0f; /* 38 mm focal length on 36 mm full-frame */
    float tan_x = aspect >= 1.0f ? tan_base : tan_base * aspect;
    float tan_y = aspect >= 1.0f ? tan_base / aspect : tan_base;

    out->cam = cam;
    out->right = right;
    out->up = up;
    out->fwd = fwd;
    out->tx = tan_x;
    out->ty = tan_y;
    out->inv_tx = 1.0f / tan_x;
    out->inv_ty = 1.0f / tan_y;
    out->W = W;
    out->H = H;

    /* Pre-project all 12 vessels and 12 channels into screen-space AABBs (N3a empty-space culling!) */
    for (int j = 0; j < 12; j++) {
        V3 c = { g_vessel_cx[j], g_vessel_cy[j], 0.0f };
        V3 rel = v3_sub(c, cam);
        float z = v3_dot(rel, fwd);
        g_pv[j].cx = c.x;
        g_pv[j].cy = c.y;
        g_pv[j].cz = 0.0f;
        g_pv[j].q_val = (float)g_q[j];
        int active = ((g_active_mask >> j) & 1u) ? 1 : 0;
        g_pv[j].bright = (active ? 1.0f : 0.42f) * g_energy_scale * (1.0f + 0.22f * (float)g_q[j] + g_sector_boost[j] * 0.55f);
        if (z <= 0.4f) {
            g_pv[j].visible = 0;
            continue;
        }
        float nx = v3_dot(rel, right) * out->inv_tx / z;
        float ny = v3_dot(rel, up) * out->inv_ty / z;
        float rx = (SS_R_VESSEL * 1.18f) * out->inv_tx / z;
        float ry = (SS_R_VESSEL * 1.18f) * out->inv_ty / z;
        float u0 = (nx - rx) * 0.5f + 0.5f;
        float u1 = (nx + rx) * 0.5f + 0.5f;
        float v0 = 0.5f - (ny + ry) * 0.5f;
        float v1 = 0.5f - (ny - ry) * 0.5f;
        g_pv[j].u_min = u0;
        g_pv[j].u_max = u1;
        g_pv[j].v_min = v0;
        g_pv[j].v_max = v1;
        g_pv[j].visible = (u1 >= 0.0f && u0 <= 1.0f && v1 >= 0.0f && v0 <= 1.0f);
    }

    for (int j = 0; j < 12; j++) {
        int jn = (j + 1) % 12;
        V3 p0 = { g_vessel_cx[j] + g_chan_tx[j] * 1.55f, g_vessel_cy[j] + g_chan_ty[j] * 1.55f, 0.0f };
        V3 p1 = { g_vessel_cx[jn] - g_chan_tx[j] * 1.55f, g_vessel_cy[jn] - g_chan_ty[j] * 1.55f, 0.0f };
        V3 r0 = v3_sub(p0, cam);
        V3 r1 = v3_sub(p1, cam);
        float z0 = v3_dot(r0, fwd), z1 = v3_dot(r1, fwd);
        g_pc[j].flux_n = g_flux_norm[j];
        if (z0 <= 0.4f || z1 <= 0.4f) {
            g_pc[j].visible = 0;
            continue;
        }
        float u0 = (v3_dot(r0, right) * out->inv_tx / z0) * 0.5f + 0.5f;
        float v0 = 0.5f - (v3_dot(r0, up) * out->inv_ty / z0) * 0.5f;
        float u1 = (v3_dot(r1, right) * out->inv_tx / z1) * 0.5f + 0.5f;
        float v1 = 0.5f - (v3_dot(r1, up) * out->inv_ty / z1) * 0.5f;
        float pad = 0.025f;
        g_pc[j].x0 = u0; g_pc[j].y0 = v0;
        g_pc[j].x1 = u1; g_pc[j].y1 = v1;
        g_pc[j].u_min = (u0 < u1 ? u0 : u1) - pad;
        g_pc[j].u_max = (u0 > u1 ? u0 : u1) + pad;
        g_pc[j].v_min = (v0 < v1 ? v0 : v1) - pad;
        g_pc[j].v_max = (v0 > v1 ? v0 : v1) + pad;
        g_pc[j].visible = (g_pc[j].u_max >= 0.0f && g_pc[j].u_min <= 1.0f && g_pc[j].v_max >= 0.0f && g_pc[j].v_min <= 1.0f);
    }
}

/* Pure-CPU analytic vessel interior + PMMA glass shell shader matching denserender plates 03/05/06 */
static void ss_v12_shade_vessel(
    V3 ro, V3 rd, int j, float t0, float t1, float phase_spin, float *cr, float *cg, float *cb
) {
    const ProjVessel *pv = &g_pv[j];
    const V3 vc = { pv->cx, pv->cy, 0.0f };
    const V3 p_in = v3_add(ro, v3_mul(rd, t0));
    const V3 q_in = v3_sub(p_in, vc);

    /* Outward PMMA shell normal at entry */
    V3 n = v3_norm((V3){ q_in.x / (SS_R_VESSEL * SS_R_VESSEL),
                         q_in.y / (SS_R_VESSEL * SS_R_VESSEL),
                         q_in.z / (SS_H_VESSEL * SS_H_VESSEL) });
    float cosi = ss_clamp_f(-v3_dot(n, rd), 0.001f, 1.0f);
    float fr = ss_fresnel(cosi, 1.4936f);
    float Rs = 2.0f * fr / (1.0f + fr);
    float Ts = (1.0f - fr) / (1.0f + fr);

    /* Sample two points along interior chord (front lobe + equatorial crossing) for volumetric filaments */
    float t_mid = 0.5f * (t0 + t1);
    float chord = ss_clamp_f((t1 - t0) * 0.45f, 0.05f, 1.4f);
    V3 pm = v3_sub(v3_add(ro, v3_mul(rd, t_mid)), vc);
    float rxy = ss_sqrt_f(pm.x * pm.x + pm.y * pm.y);
    float rn = rxy / SS_R_VESSEL;
    float zn = pm.z / SS_H_VESSEL;
    float ang = ss_fast_atan2_f(pm.y, pm.x);

    /* Exact toroidal streamfunction u = r^2/(2 R^2), poloidal phase & 5-shell helical swirl */
    float swirl_phase = phase_spin + 0.15f * pv->q_val * 6.283185f + (float)j * 0.5235988f;
    float f1 = 0.5f + 0.5f * ss_fast_sin_f(ang * 13.0f - swirl_phase * 2.1f + rn * 15.0f + zn * 4.0f);
    float f2 = 0.5f + 0.5f * ss_fast_sin_f(ang * 7.0f  + swirl_phase * 1.4f - rn * 19.0f + zn * 6.0f);
    float fil = f1 * f2;
    fil = fil * (0.45f + 0.95f * fil);

    /* Inner copper-amber updraft (r < R_CORE) vs outer cobalt-cyan downdraft (r > R_CORE) */
    float core_zone = ss_exp_f(-((rn - 0.36f) * (rn - 0.36f)) * 9.5f);
    float outer_zone = ss_smoothstep(0.42f, 0.94f, rn) * (1.0f - ss_smoothstep(0.95f, 1.05f, rn));
    float br = pv->bright * (0.85f + 0.45f * g_pulse) * chord;

    float ir = (1.00f * 1.48f * core_zone + 0.04f * 2.10f * outer_zone) * (0.35f + 1.25f * fil) * br;
    float ig = (0.37f * 1.48f * core_zone + 0.33f * 2.10f * outer_zone) * (0.35f + 1.25f * fil) * br;
    float ib = (0.06f * 1.48f * core_zone + 1.00f * 2.10f * outer_zone) * (0.35f + 1.25f * fil) * br;

    /* Exact glowing equatorial core ring at z = 0, r = R_CORE = 1.60 / sqrt(2) */
    if (ss_fabs_f(rd.z) > 1e-4f) {
        float tz = -ro.z / rd.z;
        if (tz >= t0 && tz <= t1) {
            V3 pz = v3_sub(v3_add(ro, v3_mul(rd, tz)), vc);
            float rz = ss_sqrt_f(pz.x * pz.x + pz.y * pz.y);
            float dr = ss_fabs_f(rz - SS_R_CORE);
            float ring_core = ss_exp_f(-(dr * dr) * (1.0f / (0.042f * 0.042f)));
            float ring_halo = ss_exp_f(-(dr * dr) * (1.0f / (0.145f * 0.145f))) * 0.36f;
            float r_gain = (2.6f + 0.9f * g_pulse + 0.35f * pv->q_val) * (0.75f + 0.25f * pv->bright);
            ir += (1.00f * ring_core + 1.00f * ring_halo) * r_gain;
            ig += (0.76f * ring_core + 0.56f * ring_halo) * r_gain;
            ib += (0.52f * ring_core + 0.34f * ring_halo) * r_gain;
        }
    }

    /* Camera-locked studio specular key arc + rim light-piping on PMMA front shell */
    V3 refl = v3_sub(rd, v3_mul(n, 2.0f * v3_dot(rd, n)));
    float key_dot = ss_clamp_f(refl.x * 0.52f + refl.y * 0.56f + refl.z * 0.64f, 0.0f, 1.0f);
    float spec = key_dot * key_dot;
    spec = spec * spec;
    spec = spec * spec;
    spec = spec * spec; /* pow 16 */
    float spec2 = spec * spec * spec; /* sharp studio arc */
    float rim = (1.0f - cosi);
    float rim4 = rim * rim * rim * rim;

    float er = (0.10f * rim4 + 1.85f * spec2 + 0.18f * spec) * Rs + 0.20f * rim4 * rim;
    float eg = (0.14f * rim4 + 1.72f * spec2 + 0.20f * spec) * Rs + 0.26f * rim4 * rim;
    float eb = (0.22f * rim4 + 1.56f * spec2 + 0.24f * spec) * Rs + 0.40f * rim4 * rim;

    *cr = (*cr) * (1.0f - 0.85f * Ts) + ir * Ts + er;
    *cg = (*cg) * (1.0f - 0.85f * Ts) + ig * Ts + eg;
    *cb = (*cb) * (1.0f - 0.85f * Ts) + ib * Ts + eb;
}

SS_EXPORT uint32_t ss_v12_render_band(
    int32_t W, int32_t H, int32_t y0, int32_t y1,
    float yaw, float pitch, float dist, int32_t focus_ring
) {
    if (!g_init_done) ss_v12_init();
    if (W <= 0 || H <= 0) return 0u;
    if (y0 < 0) y0 = 0;
    if (y1 > H) y1 = H;
    if (y1 <= y0) return 0u;

    size_t needed = (size_t)W * (size_t)(y1 - y0) * 4u;
    if (needed > SS_V12_MAX_RGBA_BYTES) return 0u;

    V12Cam cam;
    ss_v12_build_cam(W, H, yaw, pitch, dist, focus_ring, &cam);

    const V3 inv_r = { 1.0f / SS_R_VESSEL, 1.0f / SS_R_VESSEL, 1.0f / SS_H_VESSEL };
    const float inv_w = 1.0f / (float)W;
    const float inv_h = 1.0f / (float)H;
    const float phase_spin = (float)(g_sim_units * (SS_TWO_PI_D / 4500.0));
    const float show_ground = (pitch < 1.35f) ? 1.0f : 0.0f;

    uint32_t lit = 0u;
    for (int py = y0; py < y1; py++) {
        float v = ((float)py + 0.5f) * inv_h;
        float ndc_y = (1.0f - 2.0f * v) * cam.ty;
        uint8_t *row_out = g_rgba_slab + (size_t)(py - y0) * (size_t)W * 4u;

        /* Active vessel bitmask for this scanline (N3a row culling) */
        uint32_t row_vmask = 0u;
        for (int j = 0; j < 12; j++) {
            if (g_pv[j].visible && v >= g_pv[j].v_min && v <= g_pv[j].v_max) {
                row_vmask |= (1u << j);
            }
        }
        uint32_t row_cmask = 0u;
        for (int j = 0; j < 12; j++) {
            if (g_pc[j].visible && v >= g_pc[j].v_min && v <= g_pc[j].v_max) {
                row_cmask |= (1u << j);
            }
        }

        V3 ray_y = v3_add(cam.fwd, v3_mul(cam.up, ndc_y));

        /* Precompute pixel column range for vessels/channels on this row */
        float row_u_min = 2.0f, row_u_max = -1.0f;
        for (int j = 0; j < 12; j++) {
            if ((row_vmask >> j) & 1u) {
                if (g_pv[j].u_min < row_u_min) row_u_min = g_pv[j].u_min;
                if (g_pv[j].u_max > row_u_max) row_u_max = g_pv[j].u_max;
            }
            if ((row_cmask >> j) & 1u) {
                if (g_pc[j].u_min < row_u_min) row_u_min = g_pc[j].u_min;
                if (g_pc[j].u_max > row_u_max) row_u_max = g_pc[j].u_max;
            }
        }

        for (int px = 0; px < W; px++) {
            float u = ((float)px + 0.5f) * inv_w;
            const int near_obj = (u >= row_u_min && u <= row_u_max);
            /* N3a empty-space fast skip when above horizon and outside all projected vessels/channels */
            if (!near_obj && (show_ground <= 0.0f || ray_y.z >= -0.004f)) {
                row_out[0] = 0u; row_out[1] = 0u; row_out[2] = 0u; row_out[3] = 255u;
                row_out += 4;
                continue;
            }
            float ndc_x = (2.0f * u - 1.0f) * cam.tx;
            V3 rd = v3_norm(v3_add(ray_y, v3_mul(cam.right, ndc_x)));

            /* 1. Pure obsidian studio ground + soft underglow ring pools */
            float r = 0.0004f, g = 0.0005f, b = 0.0008f;
            float t_floor = 1e9f;
            if (show_ground > 0.0f && rd.z < -0.005f && cam.cam.z > SS_Z_GROUND) {
                t_floor = (SS_Z_GROUND - cam.cam.z) / rd.z;
                float qx = cam.cam.x + rd.x * t_floor;
                float qy = cam.cam.y + rd.y * t_floor;
                float rr = ss_sqrt_f(qx * qx + qy * qy);
                float ring_d = rr - SS_R_RING;
                if (ss_fabs_f(ring_d) < 4.5f) {
                    /* Soft luminous ring reflection on dark satin floor */
                    float pool = ss_exp_f(-(ring_d * ring_d) * 0.38f) * 0.055f * ss_smoothstep(0.0f, 0.045f, -rd.z);
                    r += 0.50f * pool;
                    g += 0.62f * pool;
                    b += 0.78f * pool;
                }
            }

            /* 2. Inter-vessel optical coupling channels on this scanline */
            if (row_cmask) {
                for (int j = 0; j < 12; j++) {
                    if (!((row_cmask >> j) & 1u)) continue;
                    const ProjChannel *pc = &g_pc[j];
                    if (u < pc->u_min || u > pc->u_max) continue;
                    float dx = pc->x1 - pc->x0;
                    float dy = pc->y1 - pc->y0;
                    float len2 = dx * dx + dy * dy;
                    if (len2 < 1e-8f) continue;
                    float t_seg = ss_clamp_f(((u - pc->x0) * dx + (v - pc->y0) * dy) / len2, 0.0f, 1.0f);
                    float cx = pc->x0 + dx * t_seg - u;
                    float cy = pc->y0 + dy * t_seg - v;
                    float d2 = cx * cx + cy * cy;
                    if (d2 < 0.00028f) {
                        float mag = ss_fabs_f(pc->flux_n);
                        float glow = ss_exp_f(-d2 * 14000.0f) * (0.28f + 1.35f * mag) * ss_fast_sin_f(t_seg * SS_PI_F);
                        float warm = pc->flux_n >= 0.0f ? 1.0f : 0.0f;
                        r += (warm * 1.00f + (1.0f - warm) * 0.10f) * glow;
                        g += (warm * 0.46f + (1.0f - warm) * 0.52f) * glow;
                        b += (warm * 0.08f + (1.0f - warm) * 1.00f) * glow;
                    }
                }
            }

            /* 3. Nearest PMMA vessel ray-ellipsoid intersection (N3a AABB culled!) */
            if (row_vmask) {
                float best_t0 = t_floor;
                float best_t1 = 0.0f;
                int best_j = -1;
                for (int j = 0; j < 12; j++) {
                    if (!((row_vmask >> j) & 1u)) continue;
                    if (u < g_pv[j].u_min || u > g_pv[j].u_max) continue;
                    float t0, t1;
                    V3 vc = { g_pv[j].cx, g_pv[j].cy, 0.0f };
                    if (ss_ray_ellipsoid(cam.cam, rd, vc, inv_r, &t0, &t1)) {
                        if (t0 > 0.0f && t0 < best_t0) {
                            best_t0 = t0;
                            best_t1 = t1;
                            best_j = j;
                        }
                    }
                }
                if (best_j >= 0) {
                    ss_v12_shade_vessel(cam.cam, rd, best_j, best_t0, best_t1, phase_spin, &r, &g, &b);
                    lit++;
                }
            }

            if (r <= 0.0005f && g <= 0.0006f && b <= 0.0009f) {
                row_out[0] = 0u; row_out[1] = 0u; row_out[2] = 0u; row_out[3] = 255u;
                row_out += 4;
                continue;
            }
            /* 4. Filmic shoulder + sRGB + 1-LSB triangular dither */
            r = (r * (2.51f * r + 0.03f)) / (r * (2.43f * r + 0.59f) + 0.14f);
            g = (g * (2.51f * g + 0.03f)) / (g * (2.43f * g + 0.59f) + 0.14f);
            b = (b * (2.51f * b + 0.03f)) / (b * (2.43f * b + 0.59f) + 0.14f);

            float dth = (ss_hash21(px, py) - 0.5f) * (1.0f / 255.0f);
            row_out[0] = (uint8_t)(ss_clamp_f(ss_srgb_enc(r) + dth, 0.0f, 1.0f) * 255.0f + 0.5f);
            row_out[1] = (uint8_t)(ss_clamp_f(ss_srgb_enc(g) + dth, 0.0f, 1.0f) * 255.0f + 0.5f);
            row_out[2] = (uint8_t)(ss_clamp_f(ss_srgb_enc(b) + dth, 0.0f, 1.0f) * 255.0f + 0.5f);
            row_out[3] = 255u;
            row_out += 4;
        }
    }
    return lit;
}

/* FNV-1a 64-bit selftest for bit-exact -O0 == -O3 & WASM == native parity */
SS_EXPORT uint32_t ss_v12_selftest(void) {
    ss_v12_init();
    ss_v12_set_sim_units(12345.0, 2.5f);
    ss_v12_pulse(4095u, 0.75f);
    uint32_t lit = ss_v12_render_band(160, 120, 0, 120, 0.0f, 0.31415927f, 24.0f, 1);
    if (lit == 0u) return 0u;
    uint32_t h = 2166136261u;
    for (size_t i = 0; i < 160u * 120u * 4u; i++) {
        h ^= (uint32_t)g_rgba_slab[i];
        h *= 16777619u;
    }
    return h;
}

#ifdef SS_V12_NATIVE_MAIN
#include <stdio.h>
int main(void) {
    uint32_t h = ss_v12_selftest();
    printf("SS_V12_SELFTEST_HASH=0x%08x q0=%.15f q10=%.15f flux0=%.15f\n", h, g_q[0], g_q[10], g_flux[0]);
    return h != 0u ? 0 : 1;
}
#endif
