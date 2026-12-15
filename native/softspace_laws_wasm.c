/* softspace_laws_wasm.c — Freestanding C11 / wasm32 Zero-Import Physical Law Ports
 *
 * Compiles both freestanding (-nostdlib -fno-builtin --target=wasm32, 0 imports, <= 48 KB)
 * and natively (-O3 -std=c11 -Wall -Wextra -Werror -ffp-contract=off).
 *
 * Zero libc, zero libm, zero heap, zero external imports. Every transcendental uses
 * full 53-bit IEEE-754 double-precision Cody-Waite / polynomial reduction so native C11
 * and WebAssembly produce bit-aligned outputs (0 discrepancies > 1e-12 vs system libm).
 */

#include "../include/softspace_laws_wasm.h"

#if defined(__clang__) || !defined(__GNUC__)
#pragma STDC FP_CONTRACT OFF
#endif

#include <stddef.h>
#include <stdint.h>

/* ============================================================================
 * 0. Linear-Memory Scratchpad Buffers (8-byte aligned double[64])
 * ============================================================================ */

static double g_law_in[SS_LAW_BUF_CAP];
static double g_law_out[SS_LAW_BUF_CAP];

double *ss_law_in_ptr(void)  { return g_law_in; }
double *ss_law_out_ptr(void) { return g_law_out; }
int     ss_law_buf_cap(void) { return SS_LAW_BUF_CAP; }

/* ============================================================================
 * 1. Freestanding 53-bit IEEE-754 Double Math Primitives (Zero libm / libc)
 * ============================================================================ */

#define SS_PI      3.14159265358979323846264338327950288
#define SS_TWO_PI  6.28318530717958647692528676655900577
#define SS_HALF_PI 1.57079632679489661923132169163975144
#define SS_LN2     0.69314718055994530941723212145817657
#define SS_LN2_HI  0.693147180369123816490
#define SS_LN2_LO  1.90821492927058770002e-10
#define SS_INV_LN2 1.44269504088896340735992468100189214

static inline uint64_t ss_d2u(double x) {
    union { double d; uint64_t u; } v;
    v.d = x;
    return v.u;
}

static inline double ss_u2d(uint64_t u) {
    union { double d; uint64_t u; } v;
    v.u = u;
    return v.d;
}

static inline int ss_isfinite(double x) {
    return (ss_d2u(x) & 0x7FF0000000000000ULL) != 0x7FF0000000000000ULL;
}

static inline double ss_nan(void) { return ss_u2d(0x7FF8000000000000ULL); }
static inline double ss_inf(void) { return ss_u2d(0x7FF0000000000000ULL); }

static inline double ss_fabs(double x) {
#ifdef __wasm__
    return __builtin_fabs(x);
#else
    return ss_u2d(ss_d2u(x) & 0x7FFFFFFFFFFFFFFFULL);
#endif
}

static inline double ss_floor(double x) {
#ifdef __wasm__
    return __builtin_floor(x);
#else
    if (!ss_isfinite(x)) return x;
    if (x >= 4503599627370496.0 || x <= -4503599627370496.0) return x;
    int64_t i = (int64_t)x;
    double d = (double)i;
    return (x < d) ? (d - 1.0) : d;
#endif
}

static inline double ss_pow2i(int e) {
    if (e > 1023) return ss_inf();
    if (e < -1074) return 0.0;
    if (e < -1022) {
        int shift = e + 1074;
        return ss_u2d(1ULL << shift);
    }
    return ss_u2d((uint64_t)(e + 1023) << 52);
}

static double ss_ldexp(double x, int e) {
    if (x == 0.0 || !ss_isfinite(x) || e == 0) return x;
    while (e > 1023)  { x *= ss_pow2i(1023);  e -= 1023;  if (!ss_isfinite(x)) return x; }
    while (e < -1022) { x *= ss_pow2i(-1022); e += 1022;  if (x == 0.0) return x; }
    return x * ss_pow2i(e);
}

static double ss_sqrt(double x) {
#ifdef __wasm__
    return __builtin_sqrt(x);
#else
    if (x < 0.0) return ss_nan();
    if (x == 0.0 || !ss_isfinite(x)) return x;
    int sc = 0;
    if (x < 2.2250738585072014e-308) { x *= ss_pow2i(54); sc = -27; }
    uint64_t u = ss_d2u(x);
    double y = ss_u2d((u >> 1) + 0x1FF8000000000000ULL);
    for (int i = 0; i < 6; ++i) y = 0.5 * (y + x / y);
    return (sc != 0) ? ss_ldexp(y, sc) : y;
#endif
}

static double ss_hypot(double a, double b) {
    a = ss_fabs(a);
    b = ss_fabs(b);
    if (a < b) { double t = a; a = b; b = t; }
    if (a == 0.0) return 0.0;
    if (!ss_isfinite(a)) return a;
    double r = b / a;
    return a * ss_sqrt(1.0 + r * r);
}

static double ss_exp_core(double x, int *k_out) {
    double kd = ss_floor(x * SS_INV_LN2 + 0.5);
    int k = (int)kd;
    double r = (x - kd * SS_LN2_HI) - kd * SS_LN2_LO;
    double p = r * (1.0 + r * (0.5 + r * (1.0 / 6.0 + r * (1.0 / 24.0
             + r * (1.0 / 120.0 + r * (1.0 / 720.0 + r * (1.0 / 5040.0
             + r * (1.0 / 40320.0 + r * (1.0 / 362880.0 + r * (1.0 / 3628800.0
             + r * (1.0 / 39916800.0 + r * (1.0 / 479001600.0
             + r * (1.0 / 6227020800.0)))))))))))));
    *k_out = k;
    return p;
}

static double ss_exp(double x) {
    if (!ss_isfinite(x)) return (x < 0.0) ? 0.0 : x;
    if (x > 709.782712893384) return ss_inf();
    if (x < -745.1332191019412) return 0.0;
    int k = 0;
    double p = ss_exp_core(x, &k);
    return ss_ldexp(1.0 + p, k);
}

static double ss_expm1(double x) {
    if (!ss_isfinite(x)) return (x < 0.0) ? -1.0 : x;
    if (x > 709.782712893384) return ss_inf();
    if (x < -50.0) return -1.0;
    int k = 0;
    double p = ss_exp_core(x, &k);
    if (k == 0) return p;
    return ss_ldexp(1.0 + p, k) - 1.0;
}

static double ss_log(double x) {
    if (x < 0.0) return ss_nan();
    if (x == 0.0) return -ss_inf();
    if (!ss_isfinite(x)) return x;
    int k = 0;
    if (x < 2.2250738585072014e-308) { x *= ss_pow2i(54); k -= 54; }
    uint64_t u = ss_d2u(x);
    k += (int)((u >> 52) & 0x7FFu) - 1023;
    double m = ss_u2d((u & 0x000FFFFFFFFFFFFFULL) | 0x3FF0000000000000ULL);
    if (m > 1.4142135623730950488) { m *= 0.5; k += 1; }
    double s = (m - 1.0) / (m + 1.0);
    double s2 = s * s;
    double poly = 1.0 + s2 * (1.0 / 3.0 + s2 * (1.0 / 5.0 + s2 * (1.0 / 7.0
                + s2 * (1.0 / 9.0 + s2 * (1.0 / 11.0 + s2 * (1.0 / 13.0
                + s2 * (1.0 / 15.0 + s2 * (1.0 / 17.0 + s2 * (1.0 / 19.0)))))))));
    double ln_m = 2.0 * s * poly;
    return ((double)k * SS_LN2_LO + ln_m) + (double)k * SS_LN2_HI;
}

static double ss_log1p(double x) {
    if (x < -1.0) return ss_nan();
    if (x == -1.0) return -ss_inf();
    if (ss_fabs(x) < 1e-4) {
        return x * (1.0 - x * (0.5 - x * (1.0 / 3.0 - x * (0.25 - x * (0.2 - x / 6.0)))));
    }
    double u = 1.0 + x;
    return ss_log(u) - ((u - 1.0) - x) / u;
}

static double ss_log2(double x) {
    if (x < 0.0) return ss_nan();
    if (x == 0.0) return -ss_inf();
    if (!ss_isfinite(x)) return x;
    int k = 0;
    if (x < 2.2250738585072014e-308) { x *= ss_pow2i(54); k -= 54; }
    uint64_t u = ss_d2u(x);
    k += (int)((u >> 52) & 0x7FFu) - 1023;
    double m = ss_u2d((u & 0x000FFFFFFFFFFFFFULL) | 0x3FF0000000000000ULL);
    if (m == 1.0) return (double)k;
    if (m > 1.4142135623730950488) { m *= 0.5; k += 1; }
    double s = (m - 1.0) / (m + 1.0);
    double s2 = s * s;
    double poly = 1.0 + s2 * (1.0 / 3.0 + s2 * (1.0 / 5.0 + s2 * (1.0 / 7.0
                + s2 * (1.0 / 9.0 + s2 * (1.0 / 11.0 + s2 * (1.0 / 13.0
                + s2 * (1.0 / 15.0 + s2 * (1.0 / 17.0 + s2 * (1.0 / 19.0)))))))));
    return (double)k + (2.0 * s * poly) * SS_INV_LN2;
}

static double ss_pow(double a, double b) {
    if (b == 0.0) return 1.0;
    if (a == 1.0) return 1.0;
    if (a == 0.0) return (b > 0.0) ? 0.0 : ss_inf();
    if (a < 0.0) {
        double bi = ss_floor(b);
        if (b != bi) return ss_nan();
        double mag = ss_exp(b * ss_log(-a));
        return (((int64_t)bi) & 1LL) ? -mag : mag;
    }
    return ss_exp(b * ss_log(a));
}

static double ss_cbrt(double x) {
    if (x == 0.0 || !ss_isfinite(x)) return x;
    int neg = (x < 0.0);
    double ax = neg ? -x : x;
    double y = ss_exp(ss_log(ax) / 3.0);
    y = y * (y * y * y + 2.0 * ax) / (2.0 * y * y * y + ax);
    return neg ? -y : y;
}

static void ss_sincos(double x, double *s_out, double *c_out) {
    const double PI2_HI  = 1.57079632673412561417;
    const double PI2_MID = 6.07710050650619224932e-11;
    const double PI2_LO  = -8.47842766036889956997e-22;
    double qd = ss_floor(x * 0.636619772367581343075535 + 0.5);
    int64_t q = (int64_t)qd;
    double r = ((x - qd * PI2_HI) - qd * PI2_MID) - qd * PI2_LO;
    double r2 = r * r;
    double sr = r * (1.0 - r2 * (1.0 / 6.0 - r2 * (1.0 / 120.0 - r2 * (1.0 / 5040.0
              - r2 * (1.0 / 362880.0 - r2 * (1.0 / 39916800.0 - r2 * (1.0 / 6227020800.0
              - r2 * (1.0 / 1307674368000.0 - r2 / 355687428096000.0))))))));
    double cr = 1.0 - r2 * (0.5 - r2 * (1.0 / 24.0 - r2 * (1.0 / 720.0
              - r2 * (1.0 / 40320.0 - r2 * (1.0 / 3628800.0 - r2 * (1.0 / 479001600.0
              - r2 * (1.0 / 87178291200.0 - r2 / 20922789888000.0)))))));
    switch ((int)(q & 3LL)) {
        case 0: *s_out =  sr; *c_out =  cr; break;
        case 1: *s_out =  cr; *c_out = -sr; break;
        case 2: *s_out = -sr; *c_out = -cr; break;
        default:*s_out = -cr; *c_out =  sr; break;
    }
}

static double ss_sin(double x) { double s, c; ss_sincos(x, &s, &c); return s; }
static double ss_cos(double x) { double s, c; ss_sincos(x, &s, &c); return c; }
static double ss_tan(double x) { double s, c; ss_sincos(x, &s, &c); return s / c; }

static double ss_atan(double x) {
    if (!ss_isfinite(x)) return (x < 0.0) ? -SS_HALF_PI : ((x > 0.0) ? SS_HALF_PI : x);
    int neg = (x < 0.0);
    if (neg) x = -x;
    int inv = 0, shift = 0;
    if (x > 1.0) { inv = 1; x = 1.0 / x; }
    if (x > 0.26794919243112270647) {
        shift = 1;
        x = (x * 1.73205080756887729353 - 1.0) / (x + 1.73205080756887729353);
    }
    double x2 = x * x;
    double res = x * (1.0 - x2 * (1.0 / 3.0 - x2 * (1.0 / 5.0 - x2 * (1.0 / 7.0
               - x2 * (1.0 / 9.0 - x2 * (1.0 / 11.0 - x2 * (1.0 / 13.0
               - x2 * (1.0 / 15.0 - x2 * (1.0 / 17.0 - x2 * (1.0 / 19.0
               - x2 * (1.0 / 21.0 - x2 * (1.0 / 23.0 - x2 / 25.0))))))))))));
    if (shift) res += 0.52359877559829887308; /* pi / 6 */
    if (inv)   res = SS_HALF_PI - res;
    return neg ? -res : res;
}

static double ss_atan2(double y, double x) {
    if (x > 0.0) return ss_atan(y / x);
    if (x < 0.0) return (y >= 0.0) ? (ss_atan(y / x) + SS_PI) : (ss_atan(y / x) - SS_PI);
    if (y > 0.0) return SS_HALF_PI;
    if (y < 0.0) return -SS_HALF_PI;
    return 0.0;
}

static double ss_asin(double x) {
    if (x < -1.0 || x > 1.0) return ss_nan();
    return ss_atan2(x, ss_sqrt(1.0 - x * x));
}

static double ss_acos(double x) {
    if (x < -1.0 || x > 1.0) return ss_nan();
    return ss_atan2(ss_sqrt(1.0 - x * x), x);
}

static double ss_tanh(double x) {
    if (x > 20.0) return 1.0;
    if (x < -20.0) return -1.0;
    if (x >= 0.0) {
        double e = ss_expm1(-2.0 * x);
        return -e / (2.0 + e);
    } else {
        double e = ss_expm1(2.0 * x);
        return e / (2.0 + e);
    }
}

static double ss_sinh(double x) {
    double ax = ss_fabs(x);
    double r;
    if (ax > 20.0) {
        r = 0.5 * ss_exp(ax);
    } else {
        double e = ss_expm1(ax);
        r = 0.5 * (e + e / (e + 1.0));
    }
    return (x < 0.0) ? -r : r;
}

static double ss_cosh(double x) {
    double ax = ss_fabs(x);
    if (ax > 709.782712893384) return ss_inf();
    double e = ss_exp(ax);
    return 0.5 * (e + 1.0 / e);
}

static double ss_asinh(double x) {
    double ax = ss_fabs(x);
    double r = (ax > 1e8)
        ? (ss_log(ax) + SS_LN2)
        : ss_log1p(ax + (ax * ax) / (1.0 + ss_sqrt(1.0 + ax * ax)));
    return (x < 0.0) ? -r : r;
}

static inline void ss_zero_d(double *dst, int n) {
    for (int i = 0; i < n; ++i) dst[i] = 0.0;
}

static inline void ss_copy_d(double *dst, const double *src, int n) {
    for (int i = 0; i < n; ++i) dst[i] = src[i];
}

/* ============================================================================
 * 2. LAW 1: c94-144-sphere-heaviside-pmax-pmin (ss_law_hsp_port)
 * ============================================================================ */

#define SS_HSP_N_SPHERE 144

static const uint16_t SS_HSP_FIB[10] = {1u, 2u, 3u, 5u, 8u, 13u, 21u, 34u, 55u, 89u};

typedef struct { double depth_z, lateral_x, grad_r, grad_theta; } ss_HspParallax;
typedef struct { int w1_parity; double lambda_orient, lambda_double_cover, eigen_residual; } ss_HspMobius;
typedef struct { double cross_r2, redundancy; int n5_rollbacks, v_bad_caught, leaked_bits; } ss_HspPmaxPmin;

static int hsp_mordell_enc(int x, int *r3, int *r4) {
    if (!r3 || !r4 || x < 0 || x >= 12) return -1;
    *r3 = x % 3;
    *r4 = x % 4;
    return 0;
}

static int hsp_mordell_dec(int r3, int r4) {
    if (r3 < 0 || r3 >= 3 || r4 < 0 || r4 >= 4) return -1;
    return (4 * r3 + 9 * r4) % 12;
}

static int hsp_zeck_enc(int idx, uint16_t *mask_out) {
    if (!mask_out || idx < 0 || idx >= SS_HSP_N_SPHERE) return -1;
    uint16_t mask = 0u;
    int rem = idx;
    for (int i = 9; i >= 0; --i) {
        if (rem >= (int)SS_HSP_FIB[i]) {
            mask = (uint16_t)(mask | (1u << i));
            rem -= (int)SS_HSP_FIB[i];
            --i;
        }
    }
    if (rem != 0 || (mask & (uint16_t)(mask << 1)) != 0u) return -2;
    *mask_out = mask;
    return 0;
}

static int hsp_zeck_dec(uint16_t mask) {
    if ((mask & (uint16_t)(~0x3FFu)) != 0u) return -1;
    if ((mask & (uint16_t)(mask << 1)) != 0u) return -2;
    int sum = 0;
    for (int i = 0; i < 10; ++i) if (mask & (1u << i)) sum += (int)SS_HSP_FIB[i];
    return (sum >= 0 && sum < SS_HSP_N_SPHERE) ? sum : -2;
}

static int hsp_parallax(double theta_l, double theta_r, double baseline_b, ss_HspParallax *out) {
    if (!out || !ss_isfinite(theta_l) || !ss_isfinite(theta_r) || !ss_isfinite(baseline_b)) return -1;
    if (!(baseline_b > 0.0) || ss_fabs(theta_l) >= 1.56 || ss_fabs(theta_r) >= 1.56) return -1;
    double tl = ss_tan(theta_l), tr = ss_tan(theta_r), denom = tl - tr;
    if (!(denom > 1e-12)) return -2;
    double z = baseline_b / denom;
    double x = 0.5 * z * (tl + tr);
    double r = ss_hypot(x, z);
    if (!(r > 1e-12)) return -2;
    out->depth_z = z;
    out->lateral_x = x;
    out->grad_r = 1.0 / (r * r);
    out->grad_theta = (tl + tr) / (2.0 * r);
    return 0;
}

static int hsp_jacobi_min_eig(const double *mat, int k, double *min_eig_out, double *res_out) {
    if (!mat || !min_eig_out || !res_out || k < 2 || k > 18) return -1;
    double a[18 * 18], v[18 * 18];
    for (int i = 0; i < k * k; ++i) { a[i] = mat[i]; v[i] = 0.0; }
    for (int i = 0; i < k; ++i) v[i * k + i] = 1.0;
    for (int sweep = 0; sweep < 48; ++sweep) {
        double max_off = 0.0;
        for (int p = 0; p < k; ++p)
            for (int q = p + 1; q < k; ++q) {
                double val = ss_fabs(a[p * k + q]);
                if (val > max_off) max_off = val;
            }
        if (max_off < 1e-14) break;
        for (int p = 0; p < k; ++p) {
            for (int q = p + 1; q < k; ++q) {
                double apq = a[p * k + q];
                if (ss_fabs(apq) < 1e-15) continue;
                double app = a[p * k + p], aqq = a[q * k + q];
                double tau = (aqq - app) / (2.0 * apq);
                double t = (tau >= 0.0) ? (1.0 / (tau + ss_hypot(1.0, tau))) : (-1.0 / (-tau + ss_hypot(1.0, tau)));
                double c = 1.0 / ss_hypot(1.0, t), s = t * c;
                a[p * k + p] = app - t * apq;
                a[q * k + q] = aqq + t * apq;
                a[p * k + q] = 0.0; a[q * k + p] = 0.0;
                for (int r = 0; r < k; ++r) {
                    if (r == p || r == q) continue;
                    double arp = a[r * k + p], arq = a[r * k + q];
                    a[r * k + p] = c * arp - s * arq; a[p * k + r] = a[r * k + p];
                    a[r * k + q] = s * arp + c * arq; a[q * k + r] = a[r * k + q];
                }
                for (int r = 0; r < k; ++r) {
                    double vrp = v[r * k + p], vrq = v[r * k + q];
                    v[r * k + p] = c * vrp - s * vrq;
                    v[r * k + q] = s * vrp + c * vrq;
                }
            }
        }
    }
    int best = 0;
    for (int i = 1; i < k; ++i) if (a[i * k + i] < a[best * k + best]) best = i;
    double lam = a[best * k + best], max_res = 0.0;
    for (int i = 0; i < k; ++i) {
        double mv = 0.0;
        for (int j = 0; j < k; ++j) mv += mat[i * k + j] * v[j * k + best];
        double err = ss_fabs(mv - lam * v[i * k + best]);
        if (err > max_res) max_res = err;
    }
    *min_eig_out = (ss_fabs(lam) < 1e-13) ? 0.0 : lam;
    *res_out = max_res;
    return 0;
}

static int hsp_mobius_relax(const double *weights, const int *signs, int k, ss_HspMobius *out) {
    if (!weights || !signs || !out || k < 3 || k > 9) return -1;
    double l_orig[18 * 18], l_cov[18 * 18];
    ss_zero_d(l_orig, 18 * 18);
    ss_zero_d(l_cov, 18 * 18);
    int parity = 0, k2 = 2 * k;
    for (int i = 0; i < k; ++i) {
        double w = weights[i];
        int s = (signs[i] < 0) ? -1 : 1;
        if (!ss_isfinite(w) || !(w > 0.0)) return -1;
        if (s < 0) parity ^= 1;
        int j = (i + 1) % k;
        l_orig[i * k + i] += w; l_orig[j * k + j] += w;
        l_orig[i * k + j] -= (double)s * w; l_orig[j * k + i] -= (double)s * w;
        int a0 = i, a1 = i + k, b0 = (s < 0) ? (j + k) : j, b1 = (s < 0) ? j : (j + k);
        l_cov[a0 * k2 + a0] += w; l_cov[b0 * k2 + b0] += w;
        l_cov[a0 * k2 + b0] -= w; l_cov[b0 * k2 + a0] -= w;
        l_cov[a1 * k2 + a1] += w; l_cov[b1 * k2 + b1] += w;
        l_cov[a1 * k2 + b1] -= w; l_cov[b1 * k2 + a1] -= w;
    }
    double res1 = 0.0, res2 = 0.0;
    if (hsp_jacobi_min_eig(l_orig, k, &out->lambda_orient, &res1) != 0) return -2;
    if (hsp_jacobi_min_eig(l_cov, k2, &out->lambda_double_cover, &res2) != 0) return -2;
    out->w1_parity = parity;
    out->eigen_residual = (res1 > res2) ? res1 : res2;
    return 0;
}

static int hsp_pmax_pmin(uint32_t seed, int trials, ss_HspPmaxPmin *out) {
    if (!out || trials < 4 || trials > 64) return -1;
    uint32_t vault[8] = {0x3F800000u, 0u, 0u, 0x3F800000u, 0x3F400000u, 0xBE800000u, 0x3E800000u, 0x3F400000u};
    uint32_t snap[8], delta[8];
    double w_a[4] = {0.9, 0.25, -0.25, 0.9}, w_b[4] = {0.6, -0.45, 0.45, 0.6};
    double best_score = -1e9, best_r2 = 0.0, best_red = 1.0;
    int rollbacks = 0, v_bad_caught = 0, leaked = 0;
    uint64_t rng = ((uint64_t)seed << 32) ^ 0x9E3779B97F4A7C15ULL;
    for (int t = 0; t < trials; ++t) {
        for (int i = 0; i < 8; ++i) snap[i] = vault[i];
        int is_vbad = (t == trials / 2);
        double cand_b[4];
        if (is_vbad) {
            cand_b[0] = 0.8; cand_b[1] = 0.8; cand_b[2] = 0.8; cand_b[3] = 0.8;
        } else {
            double ga[4] = {0.0, 0.0, 0.0, 0.0}, gp[4] = {0.0, 0.0, 0.0, 0.0};
            double c01_cur = 0.0;
            for (int s = 0; s < 16; ++s) {
                double ang = (double)s * (SS_TWO_PI / 16.0);
                double z1, z0;
                ss_sincos(ang, &z1, &z0);
                double a0 = w_a[0] * z0 + w_a[1] * z1, a1 = w_a[2] * z0 + w_a[3] * z1;
                double b0 = w_b[0] * z0 + w_b[1] * z1, b1 = w_b[2] * z0 + w_b[3] * z1;
                ga[0] += (a0 - b0) * z0; ga[1] += (a0 - b0) * z1;
                ga[2] += (a1 - b1) * z0; ga[3] += (a1 - b1) * z1;
                c01_cur += b0 * b1;
                gp[0] += b1 * z0; gp[1] += b1 * z1; gp[2] += b0 * z0; gp[3] += b0 * z1;
            }
            rng = rng * 6364136223846793005ULL + 1442695040888963407ULL;
            double jitter = ((double)((int32_t)(rng >> 33) % 200) / 10000.0);
            for (int i = 0; i < 4; ++i) {
                cand_b[i] = w_b[i] + 0.045 * ga[i] - 0.025 * (c01_cur / 8.0) * gp[i] + jitter;
            }
        }
        for (int i = 0; i < 4; ++i) {
            int32_t q = (int32_t)ss_floor(cand_b[i] * 65536.0 + 0.5);
            delta[i] = vault[i] ^ (uint32_t)q;
            delta[i + 4] = vault[i + 4] ^ ((uint32_t)q ^ 0xA5A55A5Au);
            vault[i] ^= delta[i];
            vault[i + 4] ^= delta[i + 4];
        }
        double s_xy = 0.0, s_xx = 0.0, s_yy = 0.0, c00 = 0.0, c11 = 0.0, c01 = 0.0;
        for (int s = 0; s < 16; ++s) {
            double ang = (double)s * (SS_TWO_PI / 16.0);
            double z1, z0;
            ss_sincos(ang, &z1, &z0);
            double a0 = w_a[0] * z0 + w_a[1] * z1, a1 = w_a[2] * z0 + w_a[3] * z1;
            double b0 = cand_b[0] * z0 + cand_b[1] * z1, b1 = cand_b[2] * z0 + cand_b[3] * z1;
            s_xy += a0 * b0 + a1 * b1; s_xx += a0 * a0 + a1 * a1; s_yy += b0 * b0 + b1 * b1;
            c00 += b0 * b0; c11 += b1 * b1; c01 += b0 * b1;
        }
        double r2 = (s_xx > 1e-12 && s_yy > 1e-12) ? ((s_xy * s_xy) / (s_xx * s_yy)) : 0.0;
        double red = (c00 > 1e-12 && c11 > 1e-12) ? ((c01 * c01) / (c00 * c11)) : 1.0;
        double score = r2 - 0.85 * red;
        if (red > 0.25 || !(score > best_score)) {
            for (int i = 0; i < 8; ++i) {
                vault[i] ^= delta[i];
                if (vault[i] != snap[i]) leaked++;
            }
            rollbacks++;
            if (is_vbad) v_bad_caught = 1;
        } else {
            for (int i = 0; i < 4; ++i) w_b[i] = cand_b[i];
            best_score = score; best_r2 = r2; best_red = red;
        }
    }
    out->cross_r2 = best_r2; out->redundancy = best_red;
    out->n5_rollbacks = rollbacks; out->v_bad_caught = v_bad_caught; out->leaked_bits = leaked;
    return 0;
}

static int ss_hsp_selfcheck_internal(void) {
    for (int x = 0; x < 12; ++x) {
        int r3 = 0, r4 = 0;
        if (hsp_mordell_enc(x, &r3, &r4) != 0 || hsp_mordell_dec(r3, r4) != x) return 1;
    }
    for (int i = 0; i < SS_HSP_N_SPHERE; ++i) {
        uint16_t m = 0u;
        if (hsp_zeck_enc(i, &m) != 0 || hsp_zeck_dec(m) != i) return 2;
    }
    if (hsp_zeck_dec(0x0003u) >= 0) return 3;
    ss_HspParallax pr;
    if (hsp_parallax(ss_atan2(0.5, 4.0), ss_atan2(-0.5, 4.0), 1.0, &pr) != 0 || ss_fabs(pr.depth_z - 4.0) > 1e-12) return 4;
    double w5[5] = {1.0, 1.0, 1.0, 1.0, 1.0};
    int s5[5] = {1, 1, 1, 1, -1};
    ss_HspMobius mr;
    if (hsp_mobius_relax(w5, s5, 5, &mr) != 0 || mr.w1_parity != 1 || !(mr.lambda_orient > 0.35) || !(mr.lambda_double_cover < 1e-12)) return 5;
    ss_HspPmaxPmin pm;
    if (hsp_pmax_pmin(0x94C0104Au, 24, &pm) != 0 || !pm.v_bad_caught || pm.leaked_bits != 0 || !(pm.cross_r2 > 0.85) || !(pm.redundancy < 0.25)) return 6;
    return 0;
}

int ss_law_hsp_port(const double *x, int n, double *y, int m) {
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; ++i) if (!ss_isfinite(x[i])) return -1;
    int idx = (int)((uint64_t)ss_floor(ss_fabs(x[0]) * 144.0) % (uint64_t)SS_HSP_N_SPHERE);
    uint16_t zmask = 0u;
    if (hsp_zeck_enc(idx, &zmask) != 0) return -2;
    double base_z = 2.0 + 3.0 * (0.5 + 0.5 * ss_tanh(n >= 2 ? x[1] : 0.0));
    double lat_x = 1.2 * ss_tanh(n >= 3 ? x[2] : 0.0);
    double baseline = 1.0;
    if (n >= 5) {
        if (!(x[4] > 0.0)) return -1;
        baseline = x[4];
    }
    ss_HspParallax pr;
    if (hsp_parallax(ss_atan2(lat_x + 0.5 * baseline, base_z), ss_atan2(lat_x - 0.5 * baseline, base_z), baseline, &pr) != 0) return -2;
    double w5[5] = {1.0, 1.1, 0.9, 1.05, 0.95};
    int s5[5] = {1, 1, 1, 1, (n >= 4 && x[3] < 0.0) ? 1 : -1};
    ss_HspMobius mr;
    if (hsp_mobius_relax(w5, s5, 5, &mr) != 0) return -2;
    double vals[12] = {
        (double)idx, (double)zmask, pr.depth_z, (double)mr.w1_parity,
        mr.lambda_orient, mr.lambda_double_cover, pr.lateral_x,
        pr.grad_r, pr.grad_theta, (double)(idx / 12), (double)(idx % 12),
        mr.eigen_residual
    };
    int k = (m < 12) ? m : 12;
    ss_copy_d(y, vals, k);
    return k;
}

/* ============================================================================
 * 3. LAW 2: c93-continuum-pyro-planck-rte (ss_law_cpr_port)
 * ============================================================================ */

#define SS_CPR_C1_UM    1.1910429723971884e8
#define SS_CPR_C2_UMK   14387.768775039338
#define SS_CPR_SIGMA_SB 5.6703744191844294e-8
#define SS_CPR_WIEN_UMK 2897.7719551851727
#define SS_CPR_MAX_N    16

typedef struct {
    double temp_k, exitance_w_m2, exact_sb_w_m2, peak_wl_um, wien_product_umk;
} ss_CprBlackbody;

typedef struct {
    double mass_err, pre_div_inf, post_div_inf, burned_mass, mean_temp_k, mean_plume_vy;
} ss_CprPyroStep;

static double cpr_planck(double wl_um, double temp_k) {
    if (!ss_isfinite(wl_um) || !ss_isfinite(temp_k) || !(wl_um > 1e-6) || !(temp_k > 0.0)) return -1.0;
    double x = SS_CPR_C2_UMK / (wl_um * temp_k);
    if (x > 700.0) return 0.0;
    double wl2 = wl_um * wl_um;
    double wl5 = wl2 * wl2 * wl_um;
    double denom = (x < 1e-6) ? (x * (1.0 + 0.5 * x * (1.0 + x / 3.0))) : ss_expm1(x);
    if (!(denom > 0.0)) return 0.0;
    return SS_CPR_C1_UM / (wl5 * denom);
}

static int cpr_blackbody(double temp_k, ss_CprBlackbody *out) {
    if (!out || !ss_isfinite(temp_k) || !(temp_k >= 50.0) || !(temp_k <= 25000.0)) return -1;
    double wl_peak_est = SS_CPR_WIEN_UMK / temp_k;
    double u_min = ss_log(wl_peak_est * 0.04);
    double u_max = ss_log(wl_peak_est * 80.0);
    const int N = 512;
    double du = (u_max - u_min) / (double)N;
    double sum = 0.0;
    for (int i = 0; i <= N; ++i) {
        double u = u_min + (double)i * du;
        double wl = ss_exp(u);
        double b = cpr_planck(wl, temp_k);
        if (b < 0.0) return -2;
        double w = (i == 0 || i == N) ? 1.0 : ((i & 1) ? 4.0 : 2.0);
        sum += w * b * wl;
    }
    double exitance = SS_PI * (du / 3.0) * sum;
    double a = wl_peak_est * 0.5, b = wl_peak_est * 1.5;
    const double gr = 0.6180339887498948482;
    double c = b - gr * (b - a), d = a + gr * (b - a);
    double fc = cpr_planck(c, temp_k), fd = cpr_planck(d, temp_k);
    for (int it = 0; it < 64; ++it) {
        if (fc > fd) {
            b = d; d = c; fd = fc; c = b - gr * (b - a); fc = cpr_planck(c, temp_k);
        } else {
            a = c; c = d; fc = fd; d = a + gr * (b - a); fd = cpr_planck(d, temp_k);
        }
    }
    double peak_wl = 0.5 * (a + b);
    out->temp_k = temp_k;
    out->exitance_w_m2 = exitance;
    out->exact_sb_w_m2 = SS_CPR_SIGMA_SB * temp_k * temp_k * temp_k * temp_k;
    out->peak_wl_um = peak_wl;
    out->wien_product_umk = peak_wl * temp_k;
    return 0;
}

static int cpr_rte_slab(double i_in, double temp_k, double wl_um, double ka, double ks,
                        double len_m, double *i_out, double *tr_out) {
    if (!i_out || !tr_out) return -1;
    if (!ss_isfinite(i_in) || !ss_isfinite(temp_k) || !ss_isfinite(wl_um) ||
        !ss_isfinite(ka) || !ss_isfinite(ks) || !ss_isfinite(len_m)) return -1;
    if (i_in < 0.0 || !(temp_k > 0.0) || !(wl_um > 1e-6) || ka < 0.0 || ks < 0.0 || len_m < 0.0) return -1;
    double b_emit = cpr_planck(wl_um, temp_k);
    if (b_emit < 0.0) return -2;
    double ke = ka + ks, tau = ke * len_m;
    double tr = ss_exp(-tau);
    double omt = (tau < 1e-5) ? (tau * (1.0 - 0.5 * tau * (1.0 - tau / 3.0))) : -ss_expm1(-tau);
    double src = (ke > 1e-15) ? ((ka / ke) * b_emit * omt) : (ka * len_m * b_emit);
    *tr_out = tr;
    *i_out = i_in * tr + src;
    return 0;
}

static double cpr_max_div(int n, double h, const double *u_face, const double *v_face) {
    double max_d = 0.0, inv_h = 1.0 / h;
    for (int j = 0; j < n; ++j) {
        for (int i = 0; i < n; ++i) {
            double d = ss_fabs((u_face[j * (n + 1) + (i + 1)] - u_face[j * (n + 1) + i]
                              + v_face[(j + 1) * n + i] - v_face[j * n + i]) * inv_h);
            if (d > max_d) max_d = d;
        }
    }
    return max_d;
}

static int cpr_step_mac2d(int n, double h, double dt, double *u_face, double *v_face,
                          double *fuel, double *prod, double *temp_k, ss_CprPyroStep *rep) {
    if (!u_face || !v_face || !fuel || !prod || !temp_k || !rep) return -1;
    if (n < 4 || n > SS_CPR_MAX_N || !ss_isfinite(h) || !(h > 0.0) || !ss_isfinite(dt) || !(dt > 0.0)) return -1;
    const double t_amb = 300.0, t_ign = 540.0, t_act = 1850.0, k_pre = 18.0, q_heat = 1950.0, beta_g = 0.012;
    double mass_before = 0.0, mass_after = 0.0, burned = 0.0, t_sum = 0.0;
    for (int c = 0; c < n * n; ++c) {
        if (!ss_isfinite(fuel[c]) || !ss_isfinite(prod[c]) || !ss_isfinite(temp_k[c])) return -1;
        if (fuel[c] < 0.0 || prod[c] < 0.0 || !(temp_k[c] > 0.0)) return -1;
        mass_before += fuel[c] + prod[c];
        double dy = 0.0;
        if (temp_k[c] >= t_ign && fuel[c] > 0.0) {
            double rate = k_pre * ss_exp(-t_act / temp_k[c]);
            dy = fuel[c] * (-ss_expm1(-rate * dt));
            if (dy < 0.0) dy = 0.0;
            if (dy > fuel[c]) dy = fuel[c];
        }
        fuel[c] -= dy; prod[c] += dy; temp_k[c] += q_heat * dy;
        burned += dy; mass_after += fuel[c] + prod[c]; t_sum += temp_k[c];
    }
    for (int j = 0; j < n; ++j) { u_face[j * (n + 1)] = 0.0; u_face[j * (n + 1) + n] = 0.0; }
    for (int i = 0; i < n; ++i) {
        v_face[i] = 0.0; v_face[n * n + i] = 0.0;
        for (int j = 1; j < n; ++j) {
            double t_avg = 0.5 * (temp_k[(j - 1) * n + i] + temp_k[j * n + i]);
            if (t_avg > t_amb) v_face[j * n + i] += dt * beta_g * (t_avg - t_amb);
        }
    }
    double pre_div = cpr_max_div(n, h, u_face, v_face);
    double p[SS_CPR_MAX_N * SS_CPR_MAX_N], rhs[SS_CPR_MAX_N * SS_CPR_MAX_N];
    for (int j = 0; j < n; ++j) {
        for (int i = 0; i < n; ++i) {
            int idx = j * n + i;
            p[idx] = 0.0;
            rhs[idx] = h * (u_face[j * (n + 1) + (i + 1)] - u_face[j * (n + 1) + i]
                          + v_face[(j + 1) * n + i] - v_face[j * n + i]);
        }
    }
    const double omega = 1.65;
    for (int it = 0; it < 220; ++it) {
        for (int rb = 0; rb < 2; ++rb) {
            for (int j = 0; j < n; ++j) {
                for (int i = 0; i < n; ++i) {
                    if (((i + j) & 1) != rb) continue;
                    int deg = 0; double nb = 0.0;
                    if (i > 0)     { nb += p[j * n + (i - 1)]; ++deg; }
                    if (i + 1 < n) { nb += p[j * n + (i + 1)]; ++deg; }
                    if (j > 0)     { nb += p[(j - 1) * n + i]; ++deg; }
                    if (j + 1 < n) { nb += p[(j + 1) * n + i]; ++deg; }
                    if (deg > 0) p[j * n + i] += omega * ((nb - rhs[j * n + i]) / (double)deg - p[j * n + i]);
                }
            }
        }
    }
    double inv_h = 1.0 / h;
    for (int j = 0; j < n; ++j)
        for (int i = 1; i < n; ++i)
            u_face[j * (n + 1) + i] -= (p[j * n + i] - p[j * n + (i - 1)]) * inv_h;
    double vy_sum = 0.0; int vy_cnt = 0;
    for (int j = 1; j < n; ++j)
        for (int i = 0; i < n; ++i) {
            v_face[j * n + i] -= (p[j * n + i] - p[(j - 1) * n + i]) * inv_h;
            vy_sum += ss_fabs(v_face[j * n + i]);
            ++vy_cnt;
        }
    rep->mass_err = ss_fabs(mass_after - mass_before);
    rep->pre_div_inf = pre_div;
    rep->post_div_inf = cpr_max_div(n, h, u_face, v_face);
    rep->burned_mass = burned;
    rep->mean_temp_k = t_sum / (double)(n * n);
    rep->mean_plume_vy = vy_cnt > 0 ? (vy_sum / (double)vy_cnt) : 0.0;
    return 0;
}

static double cpr_round_grid(double v, double scale) {
    return ss_floor(v * scale + 0.5) / scale;
}

static int ss_cpr_selfcheck_internal(void) {
    ss_CprBlackbody b1, b2;
    if (cpr_blackbody(1500.0, &b1) != 0 || cpr_blackbody(3000.0, &b2) != 0) return 1;
    if (ss_fabs(b2.exitance_w_m2 / b1.exitance_w_m2 - 16.0) > 5e-3) return 2;
    if (ss_fabs(b1.wien_product_umk - SS_CPR_WIEN_UMK) > 0.25) return 3;
    double i1 = 0.0, tr1 = 0.0, i2 = 0.0, tr2 = 0.0, i12 = 0.0, tr12 = 0.0;
    if (cpr_rte_slab(1.5e6, 2200.0, 0.65, 1.8, 0.7, 0.25, &i1, &tr1) != 0) return 4;
    if (cpr_rte_slab(i1, 2200.0, 0.65, 1.8, 0.7, 0.35, &i2, &tr2) != 0) return 5;
    if (cpr_rte_slab(1.5e6, 2200.0, 0.65, 1.8, 0.7, 0.60, &i12, &tr12) != 0) return 6;
    if (ss_fabs(i2 - i12) > 1e-8 * (1.0 + ss_fabs(i12)) || ss_fabs(tr1 * tr2 - tr12) > 1e-12) return 7;
    double u[8 * 9], v[9 * 8], fuel[64], prod[64], temp[64];
    ss_zero_d(u, 72); ss_zero_d(v, 72);
    for (int j = 0; j < 8; ++j)
        for (int i = 0; i < 8; ++i) {
            int c = j * 8 + i, core = (i >= 2 && i <= 5 && j >= 1 && j <= 3);
            fuel[c] = core ? 0.85 : 0.10; prod[c] = 0.05; temp[c] = core ? 1650.0 : 300.0;
        }
    ss_CprPyroStep rep;
    if (cpr_step_mac2d(8, 0.0625, 0.02, u, v, fuel, prod, temp, &rep) != 0) return 8;
    if (rep.mass_err > 1e-13 || !(rep.burned_mass > 0.0) || !(rep.post_div_inf < 1e-10)) return 9;
    return 0;
}

int ss_law_cpr_port(const double *x, int n, double *y, int m) {
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; ++i) if (!ss_isfinite(x[i])) return -1;

    double t_k, ka, ks, len_m, f0;
    if (x[0] > 25000.0) return -1;
    if (x[0] >= 100.0) {
        t_k = x[0];
        if (n >= 2 && x[1] < 0.0) return -1;
        if (n >= 3 && x[2] < 0.0) return -1;
        if (n >= 4 && !(x[3] > 0.0)) return -1;
        if (n >= 5 && (x[4] < 0.0 || x[4] > 1.0)) return -1;
        ka    = (n >= 2) ? x[1] : 1.4;
        ks    = (n >= 3) ? x[2] : 0.6;
        len_m = (n >= 4) ? x[3] : 0.40;
        f0    = (n >= 5) ? x[4] : 0.65;
    } else {
        t_k   = 1400.0 + 1800.0 * (0.5 + 0.5 * ss_tanh(x[0]));
        ka    = 0.8 + 2.4 * (0.5 + 0.5 * ss_tanh(n >= 2 ? x[1] : 0.25));
        ks    = 0.3 + 1.5 * (0.5 + 0.5 * ss_tanh(n >= 3 ? x[2] : -0.15));
        len_m = 0.40;
        f0    = 0.35 + 0.55 * (0.5 + 0.5 * ss_tanh(n >= 4 ? x[3] : 0.40));
    }

    ss_CprBlackbody b1, b2;
    if (cpr_blackbody(0.5 * t_k, &b1) != 0 || cpr_blackbody(t_k, &b2) != 0) return -2;
    double sb_ratio = b2.exitance_w_m2 / b1.exitance_w_m2;
    if (ss_fabs(sb_ratio - 16.0) > 1e-2) return -2;

    double i_out = 0.0, tr_out = 0.0;
    if (cpr_rte_slab(0.0, t_k, 0.65, ka, ks, len_m, &i_out, &tr_out) != 0) return -2;

    double pr = cpr_planck(0.630, t_k);
    double pg = cpr_planck(0.535, t_k);
    double pb = cpr_planck(0.460, t_k);
    double pmx = pr;
    if (pg > pmx) pmx = pg;
    if (pb > pmx) pmx = pb;
    double rn = (pmx > 1e-300) ? (pr / pmx) : 1.0;
    double gn = (pmx > 1e-300) ? (pg / pmx) : 0.0;
    double bn = (pmx > 1e-300) ? (pb / pmx) : 0.0;

    double u[8 * 9], v[9 * 8], fuel[64], prod[64], temp[64];
    ss_zero_d(u, 72); ss_zero_d(v, 72);
    for (int j = 0; j < 8; ++j)
        for (int i = 0; i < 8; ++i) {
            int c = j * 8 + i, core = (i >= 2 && i <= 5 && j >= 1 && j <= 3);
            fuel[c] = core ? f0 : 0.05; prod[c] = 0.0; temp[c] = core ? t_k : 300.0;
        }
    ss_CprPyroStep rep;
    if (cpr_step_mac2d(8, 0.0625, 0.02, u, v, fuel, prod, temp, &rep) != 0) return -2;
    if (rep.mass_err > 1e-12 || !(rep.post_div_inf < 1e-9)) return -2;

    double vals[12] = {
        cpr_round_grid(sb_ratio, 1e6),
        cpr_round_grid(b2.wien_product_umk, 1e4),
        cpr_round_grid(tr_out, 1e8),
        cpr_round_grid(i_out * 1e-6, 1e6),
        cpr_round_grid(rep.post_div_inf, 1e12),
        cpr_round_grid(rep.mean_plume_vy, 1e8),
        t_k,
        b2.peak_wl_um,
        rn, gn, bn,
        (ka + ks) * len_m
    };
    int k = (m < 12) ? m : 12;
    ss_copy_d(y, vals, k);
    return k;
}

/* ============================================================================
 * 4. LAW 3: c92-03-abeles-thin-film-transfer-matrix (ss_law_abeles_port)
 * ============================================================================ */

#define SS_ABL_MAX_LAYERS 16

typedef struct { double re, im; } ss_c64;

static inline ss_c64 c64_mk(double r, double i) { ss_c64 z = {r, i}; return z; }
static inline ss_c64 c64_add(ss_c64 a, ss_c64 b) { return c64_mk(a.re + b.re, a.im + b.im); }
static inline ss_c64 c64_sub(ss_c64 a, ss_c64 b) { return c64_mk(a.re - b.re, a.im - b.im); }
static inline ss_c64 c64_mul(ss_c64 a, ss_c64 b) {
    return c64_mk(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}
static inline double c64_abs2(ss_c64 a) { return a.re * a.re + a.im * a.im; }
static inline ss_c64 c64_div(ss_c64 a, ss_c64 b) {
    double s = ss_fabs(b.re) + ss_fabs(b.im);
    if (s <= 0.0) return c64_mk(0.0, 0.0);
    double ar = a.re / s, ai = a.im / s, br = b.re / s, bi = b.im / s, d = br * br + bi * bi;
    return c64_mk((ar * br + ai * bi) / d, (ai * br - ar * bi) / d);
}
static inline ss_c64 c64_sqrt_phys(ss_c64 z) {
    double r = ss_hypot(z.re, z.im);
    if (r == 0.0) return c64_mk(0.0, 0.0);
    double u = ss_sqrt(0.5 * (r + ss_fabs(z.re))), v = 0.5 * ss_fabs(z.im) / u;
    double re = (z.re >= 0.0) ? u : v;
    double im = (z.re >= 0.0) ? ((z.im >= 0.0) ? v : -v) : ((z.im >= 0.0) ? u : -u);
    if (im < 0.0 || (im == 0.0 && re < 0.0)) { re = -re; im = -im; }
    return c64_mk(re, im);
}
static inline ss_c64 abl_admit(ss_c64 nt, double s, int pol, ss_c64 *ncos) {
    ss_c64 n2 = c64_mul(nt, nt);
    *ncos = c64_sqrt_phys(c64_mk(n2.re - s * s, n2.im));
    return (pol == 0) ? *ncos : c64_div(n2, *ncos);
}

static int abl_stack(int n_layers, const double *n_re, const double *n_im, const double *d_nm,
                     double n0, double ns_re, double ns_im, double lambda_nm, double theta_rad,
                     int pol, double *out6) {
    if (!out6) return -1;
    ss_zero_d(out6, 6);
    if (n_layers < 0 || n_layers > SS_ABL_MAX_LAYERS || (n_layers > 0 && (!n_re || !d_nm))) return -1;
    if (!ss_isfinite(n0) || !ss_isfinite(ns_re) || !ss_isfinite(ns_im) ||
        !ss_isfinite(lambda_nm) || !ss_isfinite(theta_rad)) return -1;
    if (n0 <= 0.0 || ns_re <= 0.0 || ns_im < 0.0 || lambda_nm <= 0.0 ||
        theta_rad < 0.0 || theta_rad >= 0.5 * SS_PI || (pol != 0 && pol != 1)) return -1;
    for (int j = 0; j < n_layers; ++j) {
        double nr = n_re[j], ni = n_im ? n_im[j] : 0.0, dj = d_nm[j];
        if (!ss_isfinite(nr) || !ss_isfinite(ni) || !ss_isfinite(dj) || nr <= 0.0 || ni < 0.0 || dj < 0.0) return -1;
    }

    double s0, c0;
    ss_sincos(theta_rad, &s0, &c0);
    double snell_s = n0 * s0, eta0 = (pol == 0) ? (n0 * c0) : (n0 / c0), k0 = SS_TWO_PI / lambda_nm;
    ss_c64 la00[SS_ABL_MAX_LAYERS], la01[SS_ABL_MAX_LAYERS], la10[SS_ABL_MAX_LAYERS];
    ss_c64 etaj[SS_ABL_MAX_LAYERS], ncosj[SS_ABL_MAX_LAYERS];
    double n2_abs2[SS_ABL_MAX_LAYERS], a_ph[SS_ABL_MAX_LAYERS], b_ph[SS_ABL_MAX_LAYERS];

    for (int j = 0; j < n_layers; ++j) {
        ss_c64 nj = c64_mk(n_re[j], n_im ? n_im[j] : 0.0), n2 = c64_mul(nj, nj);
        n2_abs2[j] = c64_abs2(n2);
        etaj[j] = abl_admit(nj, snell_s, pol, &ncosj[j]);
        double a = k0 * d_nm[j] * ncosj[j].re, b = k0 * d_nm[j] * ncosj[j].im;
        if (b < 0.0) b = 0.0;
        a_ph[j] = a; b_ph[j] = b;
        double ch = 0.5 * (1.0 + ((b > 370.0) ? 0.0 : ss_exp(-2.0 * b)));
        double sh = (b > 370.0) ? 0.5 : (-0.5 * ss_expm1(-2.0 * b));
        double sa, ca;
        ss_sincos(a, &sa, &ca);
        la00[j] = c64_mk(ca * ch, -sa * sh);
        ss_c64 mis = c64_mk(ca * sh, -sa * ch);
        la01[j] = c64_div(mis, etaj[j]);
        la10[j] = c64_mul(mis, etaj[j]);
    }

    ss_c64 suf[SS_ABL_MAX_LAYERS + 1][4];
    for (int j = 0; j <= n_layers; ++j)
        for (int c = 0; c < 4; ++c) suf[j][c] = c64_mk(0.0, 0.0);
    suf[n_layers][0] = c64_mk(1.0, 0.0); suf[n_layers][3] = c64_mk(1.0, 0.0);
    double log_sc = 0.0;
    for (int j = n_layers - 1; j >= 0; --j) {
        const ss_c64 *nx = suf[j + 1];
        ss_c64 u[4] = {
            c64_add(c64_mul(la00[j], nx[0]), c64_mul(la01[j], nx[2])),
            c64_add(c64_mul(la00[j], nx[1]), c64_mul(la01[j], nx[3])),
            c64_add(c64_mul(la10[j], nx[0]), c64_mul(la00[j], nx[2])),
            c64_add(c64_mul(la10[j], nx[1]), c64_mul(la00[j], nx[3]))
        };
        double nm = 0.0;
        for (int c = 0; c < 4; ++c) { double m = ss_hypot(u[c].re, u[c].im); if (m > nm) nm = m; }
        if (nm <= 0.0) nm = 1.0;
        for (int c = 0; c < 4; ++c) suf[j][c] = c64_mk(u[c].re / nm, u[c].im / nm);
        log_sc += b_ph[j] + ss_log(nm);
    }

    ss_c64 ncos_s = c64_mk(0.0, 0.0), eta_s = abl_admit(c64_mk(ns_re, ns_im), snell_s, pol, &ncos_s);
    ss_c64 cb = c64_add(suf[0][0], c64_mul(suf[0][1], eta_s));
    ss_c64 cc = c64_add(suf[0][2], c64_mul(suf[0][3], eta_s));
    ss_c64 e0b = c64_mk(eta0 * cb.re, eta0 * cb.im), den = c64_add(e0b, cc);
    ss_c64 r_amp = c64_div(c64_sub(e0b, cc), den);
    double t_sc = (log_sc > 740.0) ? 0.0 : ss_exp(-log_sc);
    ss_c64 t_amp = c64_div(c64_mk(2.0 * eta0 * t_sc, 0.0), den);

    double R = c64_abs2(r_amp);
    double T = ((eta_s.re > 0.0) ? (eta_s.re / eta0) : 0.0) * c64_abs2(t_amp);
    ss_c64 det_tm = c64_sub(c64_mul(suf[0][0], suf[0][3]), c64_mul(suf[0][1], suf[0][2]));
    double e_m2sc = (2.0 * log_sc > 740.0) ? 0.0 : ss_exp(-2.0 * log_sc);

    ss_c64 e_in = c64_mk(1.0 + r_amp.re, r_amp.im);
    ss_c64 h_in = c64_mk(eta0 * (1.0 - r_amp.re), -eta0 * r_amp.im);
    double a_joule = 0.0;
    for (int j = 0; j < n_layers; ++j) {
        double ni_j = n_im ? n_im[j] : 0.0, dj = d_nm[j];
        ss_c64 bj = c64_add(suf[j + 1][0], c64_mul(suf[j + 1][1], eta_s));
        ss_c64 cj = c64_add(suf[j + 1][2], c64_mul(suf[j + 1][3], eta_s));
        ss_c64 ebj = c64_mul(etaj[j], bj);
        ss_c64 rho = c64_div(c64_sub(ebj, cj), c64_add(ebj, cj));
        double eb = (b_ph[j] > 740.0) ? 0.0 : ss_exp(-b_ph[j]);
        double sa, ca;
        ss_sincos(a_ph[j], &sa, &ca);
        ss_c64 pj = c64_mk(eb * ca, eb * sa);
        ss_c64 he = c64_div(h_in, etaj[j]);
        ss_c64 fp = c64_mk(0.5 * (e_in.re + he.re), 0.5 * (e_in.im + he.im));
        ss_c64 fm = c64_mul(fp, c64_mul(rho, pj));
        if (ni_j > 0.0 && dj > 0.0) {
            double b = b_ph[j], a = a_ph[j];
            double pp = c64_abs2(fp) + c64_abs2(fm), px = 2.0 * eb * (fp.re * fm.re + fp.im * fm.im);
            double ldec = (b > 1e-6) ? ((-ss_expm1(-2.0 * b)) / (2.0 * k0 * ncosj[j].im))
                                     : (dj * (1.0 - b + (2.0 / 3.0) * b * b));
            double iosc = (ss_fabs(a) > 1e-6) ? (sa / a) : (1.0 - (a * a) / 6.0);
            double tot_e2 = pp * ldec + dj * px * iosc;
            if (pol == 1) {
                tot_e2 += ((snell_s * snell_s) / n2_abs2[j]) * c64_abs2(etaj[j]) * (pp * ldec - dj * px * iosc);
            }
            a_joule += (k0 * 2.0 * n_re[j] * ni_j / eta0) * tot_e2;
        }
        ss_c64 fp_pj = c64_mul(fp, pj);
        e_in = c64_mul(fp_pj, c64_mk(1.0 + rho.re, rho.im));
        h_in = c64_mul(etaj[j], c64_mul(fp_pj, c64_mk(1.0 - rho.re, -rho.im)));
    }
    out6[0] = R; out6[1] = T; out6[2] = a_joule;
    out6[3] = 1.0 + (det_tm.re - e_m2sc); out6[4] = det_tm.im;
    out6[5] = ss_atan2(r_amp.im, r_amp.re);
    return 0;
}

static int abl_chroma(int n_layers, const double *n_re, const double *n_im, const double *d_nm,
                      double n0, double ns_re, double ns_im, double theta_rad, double *out5) {
    if (!out5) return -1;
    ss_zero_d(out5, 5);
    double band[3] = {0.0, 0.0, 0.0};
    for (int b = 0; b < 15; ++b) {
        double lam = 410.0 + 20.0 * (double)b, os[6], op[6];
        if (abl_stack(n_layers, n_re, n_im, d_nm, n0, ns_re, ns_im, lam, theta_rad, 0, os) != 0) return -1;
        if (abl_stack(n_layers, n_re, n_im, d_nm, n0, ns_re, ns_im, lam, theta_rad, 1, op) != 0) return -1;
        band[b / 5] += 0.5 * (os[0] + op[0]) / 5.0;
    }
    double tot = band[0] + band[1] + band[2], cmax = band[0], cmin = band[0];
    for (int c = 1; c < 3; ++c) {
        if (band[c] > cmax) cmax = band[c];
        if (band[c] < cmin) cmin = band[c];
    }
    out5[0] = band[2]; out5[1] = band[1]; out5[2] = band[0];
    out5[3] = (tot > 1e-15) ? (band[2] / tot) : (1.0 / 3.0);
    out5[4] = (cmax > 1e-15) ? ((cmax - cmin) / cmax) : 0.0;
    return 0;
}

static int ss_abl_selfcheck_internal(void) {
    double out[6];
    if (abl_stack(0, NULL, NULL, NULL, 1.0, 1.44, 0.0, 550.0, ss_atan(1.44), 1, out) != 0) return 1;
    if (out[0] > 1e-26 || ss_fabs(out[0] + out[1] - 1.0) > 1e-13) return 2;
    double n1 = ss_sqrt(1.56), d1 = 550.0 / (4.0 * n1), z0 = 0.0;
    if (abl_stack(1, &n1, &z0, &d1, 1.0, 1.56, 0.0, 550.0, 0.0, 0, out) != 0) return 3;
    if (out[0] > 1e-26 || ss_fabs(out[1] - 1.0) > 1e-13 || ss_hypot(out[3] - 1.0, out[4]) > 1e-14) return 4;
    double ngap = 1.0, dgap = 2000.0;
    if (abl_stack(1, &ngap, &z0, &dgap, 1.75, 1.52, 0.0, 550.0, 0.85, 1, out) != 0) return 5;
    if (ss_fabs(out[0] + out[1] - 1.0) > 1e-13 || out[2] != 0.0 || ss_hypot(out[3] - 1.0, out[4]) > 1e-14) return 6;
    double nm_r = 0.85, nm_i = 2.40, dm_op = 20000.0;
    if (abl_stack(1, &nm_r, &nm_i, &dm_op, 1.0, 1.52, 0.0, 550.0, 0.40, 1, out) != 0) return 7;
    if (out[1] > 1e-30 || ss_fabs(out[0] + out[2] - 1.0) > 1e-13 || ss_hypot(out[3] - 1.0, out[4]) > 1e-14) return 8;
    double nr[6] = {1.56, 1.02, 1.56, 1.02, 1.56, 1.38};
    double ni_abs[6] = {0.008, 0.0, 0.015, 0.0, 0.025, 0.07}, dd[6] = {88.0, 132.0, 88.0, 132.0, 88.0, 95.0};
    for (int pol = 0; pol <= 1; ++pol) {
        if (abl_stack(6, nr, ni_abs, dd, 1.0, 1.65, 0.12, 532.0, 0.45, pol, out) != 0) return 9;
        if (out[2] <= 1e-4 || ss_fabs(out[0] + out[1] + out[2] - 1.0) > 1e-13) return 10;
    }
    double ni_bad[1] = {-0.05};
    if (abl_stack(1, &n1, ni_bad, &d1, 1.0, 1.52, 0.0, 550.0, 0.2, 0, out) == 0) return 11;
    return 0;
}

static inline double abl_san(const double *x, int n, int idx, double dv) {
    return (!x || idx >= n || !ss_isfinite(x[idx])) ? dv : x[idx];
}

int ss_law_abeles_port(const double *x, int n, double *y, int m) {
    if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
    double u0 = ss_tanh(0.25 * abl_san(x, n, 0, 0.4)), u1 = ss_tanh(0.25 * abl_san(x, n, 1, -0.3));
    double u2 = ss_tanh(0.25 * abl_san(x, n, 2, 0.7)), u3 = ss_tanh(0.25 * abl_san(x, n, 3, 0.2));
    double nr[4] = {1.54 + 0.06 * u0, 1.05 + 0.04 * ss_fabs(u1), 1.54 + 0.06 * u0, 1.42 + 0.05 * u2};
    double ni[4] = {0.008, 0.0, 0.014, 0.004};
    double dd[4] = {92.0 + 25.0 * u1, 128.0 + 30.0 * u2, 92.0 + 25.0 * u1, 105.0 + 20.0 * u3};
    double theta = 0.42 + 0.32 * u3, lam = 530.0 + 70.0 * u0;
    double os[6], op[6], ch0[5], ch1[5];
    if (abl_stack(4, nr, ni, dd, 1.0, 1.50, 0.0, lam, theta, 0, os) != 0) return -2;
    if (abl_stack(4, nr, ni, dd, 1.0, 1.50, 0.0, lam, theta, 1, op) != 0) return -2;
    if (ss_fabs(os[0] + os[1] + os[2] - 1.0) > 1e-12 || ss_fabs(op[0] + op[1] + op[2] - 1.0) > 1e-12) return -2;
    if (ss_hypot(os[3] - 1.0, os[4]) > 1e-12 || ss_hypot(op[3] - 1.0, op[4]) > 1e-12) return -2;
    if (abl_chroma(4, nr, ni, dd, 1.0, 1.50, 0.0, 0.10, ch0) != 0) return -2;
    if (abl_chroma(4, nr, ni, dd, 1.0, 1.50, 0.0, 0.95, ch1) != 0) return -2;
    double rgb_lam[3] = {630.0, 535.0, 460.0}, rgb_r[3] = {0.0, 0.0, 0.0};
    for (int c = 0; c < 3; ++c) {
        double rs[6], rp[6];
        if (abl_stack(4, nr, ni, dd, 1.0, 1.50, 0.0, rgb_lam[c], theta, 0, rs) != 0) return -2;
        if (abl_stack(4, nr, ni, dd, 1.0, 1.50, 0.0, rgb_lam[c], theta, 1, rp) != 0) return -2;
        rgb_r[c] = 0.5 * (rs[0] + rp[0]);
    }
    double out[15] = {
        os[0], os[1], op[0], op[1], 0.5 * (os[0] + op[0]), 0.5 * (os[2] + op[2]),
        ch0[3], ch1[3], ch0[4], ch1[4], os[5], op[5],
        rgb_r[0], rgb_r[1], rgb_r[2]
    };
    int k = (m < 15) ? m : 15;
    ss_copy_d(y, out, k);
    return k;
}

/* ============================================================================
 * 5. LAW 4: c92-04-bragg-bloch-chebyshev-lamellae (ss_law_bragg_port)
 * ============================================================================ */

static int bml_tilt(double n, double n0, double th0, int pol, double *eta, double *ct) {
    double s = n0 * ss_sin(th0) / n;
    if (!(s * s < 1.0)) return -1;
    *ct = ss_sqrt(1.0 - s * s);
    *eta = pol ? (n / *ct) : (n * *ct);
    return 0;
}

static void bml_mul(const double *m1, const double *m2, double *m) {
    double a = m1[0] * m2[0] - m1[1] * m2[2], b = m1[0] * m2[1] + m1[1] * m2[3];
    double c = m1[2] * m2[0] + m1[3] * m2[2], d = m1[3] * m2[3] - m1[2] * m2[1];
    m[0] = a; m[1] = b; m[2] = c; m[3] = d;
}

static int bml_cell(const double *prm, double lam, double th0, int pol, double *m4) {
    if (!prm || !m4) return -1;
    m4[0] = 1.0; m4[1] = 0.0; m4[2] = 0.0; m4[3] = 1.0;
    if (!(prm[0] > 0.0 && prm[1] > 0.0 && prm[3] > 0.0 && prm[5] > 0.0 && prm[2] >= 0.0 && prm[4] >= 0.0) ||
        !(lam > 0.0) || !(th0 >= 0.0 && th0 < 0.5 * SS_PI) || (pol != 0 && pol != 1)) return -1;
    for (int j = 0; j < 2; ++j) {
        double n = prm[1 + 2 * j], d = prm[2 + 2 * j], eta = 0.0, ct = 0.0;
        if (bml_tilt(n, prm[0], th0, pol, &eta, &ct)) return -1;
        double dl = SS_TWO_PI * n * d * ct / lam;
        double sd, cd;
        ss_sincos(dl, &sd, &cd);
        double l4[4] = {cd, sd / eta, eta * sd, cd};
        bml_mul(m4, l4, m4);
    }
    return 0;
}

static int bml_power(const double *m4, int nper, double *p4) {
    if (!m4 || !p4 || nper < 1 || nper > 400) return -1;
    double a = 0.5 * (m4[0] + m4[3]), um = 0.0, u = 1.0;
    for (int k = 1; k < nper; ++k) {
        double un = 2.0 * a * u - um;
        um = u; u = un;
    }
    p4[0] = u * m4[0] - um; p4[1] = u * m4[1]; p4[2] = u * m4[2]; p4[3] = u * m4[3] - um;
    return 0;
}

static int bml_reflect(const double *m4, double eta0, double etas, double *rt) {
    if (!m4 || !rt) return -1;
    rt[0] = 0.0; rt[1] = 0.0;
    if (!(eta0 > 0.0 && etas > 0.0)) return -1;
    double mx = 1.0;
    for (int i = 0; i < 4; ++i) {
        if (!ss_isfinite(m4[i]) || ss_fabs(m4[i]) > 1e150) return -1;
        double av = ss_fabs(m4[i]);
        if (av > mx) mx = av;
    }
    if (!(ss_fabs(m4[0] * m4[3] + m4[1] * m4[2] - 1.0) <= 1e-9 * mx * mx)) return -1;
    double nr = eta0 * m4[0] - etas * m4[3], ni = eta0 * etas * m4[1] - m4[2];
    double dr = eta0 * m4[0] + etas * m4[3], di = eta0 * etas * m4[1] + m4[2];
    double sc = (ss_fabs(dr) > ss_fabs(di)) ? ss_fabs(dr) : ss_fabs(di);
    nr /= sc; ni /= sc; dr /= sc; di /= sc;
    double dd = dr * dr + di * di;
    rt[0] = (nr * nr + ni * ni) / dd;
    rt[1] = 4.0 * eta0 * etas / sc / sc / dd;
    return 0;
}

static int bml_stack(const double *prm, int nper, double lam, double th0, int pol, double *out) {
    if (!out) return -1;
    ss_zero_d(out, 5);
    double m[4], p[4], e0 = 0.0, es = 0.0, c0 = 0.0, cs = 0.0, rt[2];
    if (bml_cell(prm, lam, th0, pol, m) || bml_power(m, nper, p)) return -1;
    if (bml_tilt(prm[0], prm[0], th0, pol, &e0, &c0) || bml_tilt(prm[5], prm[0], th0, pol, &es, &cs)) return -1;
    if (bml_reflect(p, e0, es, rt)) return -1;
    double a = 0.5 * (m[0] + m[3]);
    out[0] = rt[0]; out[1] = rt[1]; out[2] = a;
    out[3] = m[0] * m[3] + m[1] * m[2];
    out[4] = ss_acos(a > 1.0 ? 1.0 : (a < -1.0 ? -1.0 : a));
    return 0;
}

static double bml_bragg(const double *prm, double th0) {
    if (!prm) return 0.0;
    double eh = 0.0, el = 0.0, ch = 0.0, cl = 0.0;
    if (bml_tilt(prm[1], prm[0], th0, 0, &eh, &ch) || bml_tilt(prm[3], prm[0], th0, 0, &el, &cl)) return 0.0;
    return 2.0 * (prm[1] * prm[2] * ch + prm[3] * prm[4] * cl);
}

static double bml_g(double l, double mu, double s1, double s2) {
    double t = (l - mu) / (l < mu ? s1 : s2);
    return ss_exp(-0.5 * t * t);
}

static int bml_color(const double *prm, int nper, double th0, double *out4) {
    if (!out4) return -1;
    ss_zero_d(out4, 4);
    double x = 0.0, y = 0.0, z = 0.0, o[5];
    for (int i = 0; i <= 80; ++i) {
        double l = 380.0 + 5.0 * (double)i, r = 0.0;
        for (int pol = 0; pol < 2; ++pol) {
            if (bml_stack(prm, nper, l, th0, pol, o)) return -1;
            r += 0.5 * o[0];
        }
        x += r * (1.056 * bml_g(l, 599.8, 37.9, 31.0) + 0.362 * bml_g(l, 442.0, 16.0, 26.7) - 0.065 * bml_g(l, 501.1, 20.4, 26.2));
        y += r * (0.821 * bml_g(l, 568.8, 46.9, 40.5) + 0.286 * bml_g(l, 530.9, 16.3, 31.1));
        z += r * (1.217 * bml_g(l, 437.0, 11.8, 36.0) + 0.681 * bml_g(l, 459.0, 26.0, 13.8));
    }
    double rr = 3.2406 * x - 1.5372 * y - 0.4986 * z;
    double gg = -0.9689 * x + 1.8758 * y + 0.0415 * z;
    double bb = 0.0557 * x - 0.2040 * y + 1.0570 * z;
    out4[0] = 5.0 * x; out4[1] = 5.0 * y; out4[2] = 5.0 * z;
    out4[3] = ss_atan2(ss_sqrt(3.0) * (gg - bb), 2.0 * rr - gg - bb);
    return 0;
}

static int ss_bml_selfcheck_internal(void) {
    int bad = 0;
    double prm[6] = {1.0, 1.56, 550.0 / (4.0 * 1.56), 1.0, 550.0 / 4.0, 1.56}, o[5], o2[5];
    for (int nper = 1; nper <= 12; nper += 11) {
        bml_stack(prm, nper, 550.0, 0.0, 0, o);
        double q = 1.56 * ss_pow(1.56, 2.0 * (double)nper);
        double req = (1.0 - q) / (1.0 + q);
        if (ss_fabs(o[0] - req * req) > 1e-12 || ss_fabs(o[0] + o[1] - 1.0) > 1e-12) bad |= 1;
    }
    double m[4], p[4], d[4] = {1.0, 0.0, 0.0, 1.0};
    bml_cell(prm, 610.0, 0.4, 1, m);
    bml_power(m, 7, p);
    for (int k = 0; k < 7; ++k) bml_mul(d, m, d);
    for (int i = 0; i < 4; ++i) if (ss_fabs(p[i] - d[i]) > 1e-11) bad |= 2;
    double nh = 1.56, nl = 1.0, sb = nh * nl / ss_sqrt(nh * nh + nl * nl);
    bml_stack(prm, 3, 500.0, ss_asin(sb), 1, o);
    bml_stack(prm, 3, 500.0, 0.3, 0, o2);
    double eh = 0.0, ch = 0.0, el = 0.0, cl = 0.0;
    bml_tilt(nh, 1.0, ss_asin(sb), 1, &eh, &ch);
    bml_tilt(nl, 1.0, ss_asin(sb), 1, &el, &cl);
    double sum = SS_TWO_PI * (nh * prm[2] * ch + nl * prm[4] * cl) / 500.0;
    if (ss_fabs(o[2] - ss_cos(sum)) > 1e-12) bad |= 4;
    double lb = bml_bragg(prm, 0.6);
    bml_stack(prm, 2, lb, 0.6, 0, o);
    if (!(ss_fabs(o[2]) >= 1.0) || !(lb < bml_bragg(prm, 0.3))) bad |= 8;
    double bogus[4] = {1.0, 0.2, 0.3, 1.0}, rt[2];
    if (bml_reflect(bogus, 1.0, 1.5, rt) != -1) bad |= 16;
    return bad;
}

int ss_law_bragg_port(const double *x, int n, double *y, int m) {
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[5] = {0.0, 0.0, 0.0, 0.0, 0.0}, o[12], s[5], pp[5], c[4];
    for (int i = 0; i < 5 && i < n; ++i) v[i] = ss_isfinite(x[i]) ? x[i] : 0.0;
    double nh = 1.3 + 1.0 / (1.0 + ss_exp(-v[0]));
    double l0 = 380.0 + 400.0 / (1.0 + ss_exp(-v[1]));
    double lp = 380.0 + 400.0 / (1.0 + ss_exp(-v[2]));
    double th = (70.0 * SS_PI / 180.0) / (1.0 + ss_exp(-v[3]));
    int nper = 1 + (int)ss_floor(29.0 / (1.0 + ss_exp(-v[4])));
    double prm[6] = {1.0, nh, l0 / (4.0 * nh), 1.0, l0 / 4.0, nh};
    if (bml_stack(prm, nper, lp, th, 0, s) || bml_stack(prm, nper, lp, th, 1, pp) || bml_color(prm, nper, th, c)) return -2;
    o[0] = s[0]; o[1] = s[1]; o[2] = pp[0]; o[3] = pp[1];
    o[4] = s[2]; o[5] = pp[2]; o[6] = s[3]; o[7] = s[4];
    o[8] = bml_bragg(prm, th);
    o[9] = (4.0 / SS_PI) * ss_asin((nh - 1.0) / (nh + 1.0));
    o[10] = c[3]; o[11] = c[1];
    if (ss_fabs(s[0] + s[1] - 1.0) > 1e-9 || ss_fabs(pp[0] + pp[1] - 1.0) > 1e-9 || ss_fabs(s[3] - 1.0) > 1e-12) return -2;
    int k = (m < 12) ? m : 12;
    ss_copy_d(y, o, k);
    return k;
}

/* ============================================================================
 * 6. LAW 5: c92-05-kubelka-munk-adding-doubling (ss_law_km_port)
 * ============================================================================ */

static double kmk_thx(double x) {
    if (x < 1e-4) return 1.0 - x * x / 3.0 + 2.0 * x * x * x * x / 15.0;
    return ss_tanh(x) / x;
}

static double kmk_omsech(double x) {
    if (x < 1.0) {
        double s = ss_sinh(0.5 * x);
        return 2.0 * s * s / ss_cosh(x);
    }
    return 1.0 - 1.0 / ss_cosh(x);
}

static int kmk_layer(double kd, double sd, double *rta) {
    if (!rta) return -1;
    rta[0] = rta[1] = rta[2] = 0.0;
    if (!(kd >= 0.0) || !(sd >= 0.0) || !(kd <= 1e12) || !(sd <= 1e12)) return -1;
    double x = ss_sqrt(kd * (kd + 2.0 * sd));
    double q = kmk_thx(x);
    double den = (kd + sd) * q + 1.0;
    rta[0] = sd * q / den;
    rta[1] = (1.0 / ss_cosh(x)) / den;
    rta[2] = (kd * q + kmk_omsech(x)) / den;
    return 0;
}

static double kmk_over(double r, double t, double rg) {
    return r + t * t * rg / (1.0 - r * rg);
}

static double kmk_rinf(double k_over_s) {
    double a = 1.0 + k_over_s;
    return 1.0 / (a + ss_sqrt(k_over_s * (k_over_s + 2.0)));
}

static double kmk_fkm(double rinf) {
    return (1.0 - rinf) * (1.0 - rinf) / (2.0 * rinf);
}

static int kmk_invert(double r, double t, double *out) {
    if (!out) return -1;
    ss_zero_d(out, 4);
    if (!(r >= 0.0) || !(t > 0.0) || !(t <= 1.0)) return -1;
    double g = 1.0 - r - t;
    if (g < -1e-14) return -1;
    if (g < 0.0) g = 0.0;
    if (r == 0.0) { out[2] = -ss_log(t); return 1; }
    double am1 = g * (1.0 - r + t) / (2.0 * r);
    double b = ss_sqrt(am1 * (am1 + 2.0));
    double sd = (b > 0.0) ? (ss_asinh(b * r / t) / b) : (r / t);
    out[0] = 1.0 + am1; out[1] = b; out[2] = am1 * sd; out[3] = sd;
    return 0;
}

static int ss_kmk_selfcheck_internal(void) {
    int bad = 0;
    double r[3], r2[3], inv[4];
    kmk_layer(0.0, 2.0, r);
    if (ss_fabs(r[1] - 1.0 / 3.0) > 1e-15 || ss_fabs(r[0] - 2.0 / 3.0) > 1e-15 || r[2] != 0.0) bad |= 1;
    kmk_layer(0.7, 0.0, r);
    if (ss_fabs(r[1] - ss_exp(-0.7)) > 1e-15 || r[0] != 0.0) bad |= 2;
    for (int j = 0; j < 6; ++j) {
        double sd = 0.1 * (double)(1 << j), ks = 0.35;
        kmk_layer(ks * sd, sd, r);
        double a = (1.0 + r[0] * r[0] - r[1] * r[1]) / (2.0 * r[0]);
        if (ss_fabs(a - 1.35) > 1e-11) bad |= 4;
        kmk_layer(2.0 * ks * sd, 2.0 * sd, r2);
        double den = 1.0 - r[0] * r[0];
        if (ss_fabs(r[0] + r[1] * r[1] * r[0] / den - r2[0]) > 1e-14 || ss_fabs(r[1] * r[1] / den - r2[1]) > 1e-14) bad |= 8;
        if (kmk_invert(r[0], r[1], inv) != 0 || ss_fabs(inv[3] - sd) > 1e-10 * sd || ss_fabs(inv[2] - ks * sd) > 1e-10 * sd) bad |= 16;
    }
    if (ss_fabs(kmk_fkm(kmk_rinf(0.35)) - 0.35) > 1e-13) bad |= 32;
    if (kmk_invert(0.6, 0.5, inv) != -1) bad |= 64;
    return bad;
}

int ss_law_km_port(const double *x, int n, double *y, int m) {
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[3] = {0.0, 0.0, 0.0}, o[12], r[3], r2[3], inv[4];
    for (int i = 0; i < 3 && i < n; ++i) v[i] = ss_isfinite(x[i]) ? x[i] : 0.0;
    double ks = 0.02 + 3.0 / (1.0 + ss_exp(-v[0]));
    double sd = 0.05 + 8.0 / (1.0 + ss_exp(-v[1]));
    double rg = 1.0 / (1.0 + ss_exp(-v[2]));
    double kd = ks * sd;
    if (kmk_layer(kd, sd, r) || kmk_layer(2.0 * kd, 2.0 * sd, r2) || kmk_invert(r[0], r[1], inv)) return -2;
    double den = 1.0 - r[0] * r[0];
    o[0] = r[0]; o[1] = r[1]; o[2] = r[2];
    o[3] = (1.0 + r[0] * r[0] - r[1] * r[1]) / (2.0 * r[0]);
    o[4] = kmk_rinf(ks);
    o[5] = kmk_fkm(o[4]);
    o[6] = inv[2]; o[7] = inv[3];
    o[8] = r[0] + r[1] * r[1] * r[0] / den;
    o[9] = r[1] * r[1] / den;
    o[10] = kmk_over(r[0], r[1], rg);
    o[11] = r[1] * r[1] / (1.0 - r[0]);
    if (ss_fabs(o[0] + o[1] + o[2] - 1.0) > 1e-12 || ss_fabs(o[3] - (1.0 + ks)) > 1e-9 * (1.0 + ks) ||
        ss_fabs(o[5] - ks) > 1e-9 * (1.0 + ks) || ss_fabs(o[6] - kd) > 1e-8 * (1.0 + kd) ||
        ss_fabs(o[7] - sd) > 1e-8 * (1.0 + sd) || ss_fabs(o[8] - r2[0]) > 1e-12 || ss_fabs(o[9] - r2[1]) > 1e-12)
        return -2;
    int k = (m < 12) ? m : 12;
    ss_copy_d(y, o, k);
    return k;
}

/* ============================================================================
 * 7. LAW 6: c92-01-murray-poiseuille-venation-tree (ss_law_murray_port)
 * ============================================================================ */

#define SS_MUR_MAXN 64

static double mur_radius(double q, double mu, double b, double alpha) {
    return ss_pow(32.0 * mu * q * q / (SS_PI * alpha * b), 1.0 / (4.0 + alpha));
}

static int mur_tree(int nn, const int *parent, const double *len, const double *sink, double alpha,
                    double mu, double b, double *q, double *r, double *out) {
    if (!parent || !len || !sink || !q || !r || !out || nn < 2 || nn > SS_MUR_MAXN) return -1;
    ss_zero_d(out, 8);
    if (!(alpha > 0.0 && alpha <= 8.0) || !(mu > 0.0 && mu < 1e300) || !(b > 0.0 && b < 1e300)) return -1;
    double cs[SS_MUR_MAXN], p[SS_MUR_MAXN];
    ss_zero_d(cs, SS_MUR_MAXN); ss_zero_d(p, SS_MUR_MAXN);
    for (int v = 0; v < nn; ++v) { q[v] = 0.0; r[v] = 0.0; }
    for (int v = 1; v < nn; ++v)
        if (parent[v] < 0 || parent[v] >= v || !(len[v] > 0.0) || !(sink[v] >= 0.0) || !ss_isfinite(len[v]) || !ss_isfinite(sink[v]))
            return -1;
    if (!(sink[0] >= 0.0) || !ss_isfinite(sink[0])) return -1;
    for (int v = nn - 1; v >= 1; --v) { q[v] += sink[v]; q[parent[v]] += q[v]; }
    q[0] += sink[0];
    double n = 0.5 * (4.0 + alpha), kap = ss_sqrt(32.0 * mu / (SS_PI * alpha * b));
    double pv = 0.0, pm = 0.0, tmin = 0.0, tmax = 0.0, dmax = 0.0;
    for (int v = 1; v < nn; ++v) {
        if (!(q[v] > 0.0)) return -1;
        r[v] = mur_radius(q[v], mu, b, alpha);
        double r4 = r[v] * r[v] * r[v] * r[v];
        double dp = 8.0 * mu * len[v] * q[v] / (SS_PI * r4);
        p[v] = p[parent[v]] - dp;
        pv += dp * q[v];
        pm += b * ss_pow(r[v], alpha) * len[v];
        double inv = 4.0 * mu * q[v] / (SS_PI * r[v] * r[v] * r[v]) * ss_pow(q[v], 3.0 / n - 1.0);
        if (v == 1 || inv < tmin) tmin = inv;
        if (v == 1 || inv > tmax) tmax = inv;
        if (-p[v] > dmax) dmax = -p[v];
        cs[parent[v]] += ss_pow(r[v], n);
    }
    double mres = 0.0, sp = 0.0;
    for (int v = 0; v < nn; ++v) sp += sink[v] * (p[0] - p[v]);
    for (int v = 1; v < nn; ++v) {
        double rn = ss_pow(r[v], n);
        double res = ss_fabs(rn - cs[v] - kap * sink[v]) / rn;
        if (res > mres) mres = res;
    }
    out[0] = pv; out[1] = pm; out[2] = pv / pm; out[3] = mres;
    out[4] = (tmax - tmin) / tmax;
    out[5] = ss_fabs(pv - sp) / (pv > 0.0 ? pv : 1.0);
    out[6] = n; out[7] = dmax;
    return 0;
}

static double mur_fobj(const double *p, const double *w, double x0, double x1) {
    double s = 0.0;
    for (int i = 0; i < 3; ++i) s += w[i] * ss_hypot(x0 - p[2 * i], x1 - p[2 * i + 1]);
    return s;
}

static double mur_cross(double ax, double ay, double bx, double by) { return ax * by - ay * bx; }

static double mur_rays(const double *p, double e[3][2], double th, double *x, double *d) {
    double s, c;
    ss_sincos(th, &s, &c);
    double u[3][2];
    for (int i = 0; i < 3; ++i) {
        u[i][0] = c * e[i][0] - s * e[i][1];
        u[i][1] = s * e[i][0] + c * e[i][1];
    }
    double dx = p[0] - p[2], dy = p[1] - p[3], cr = mur_cross(u[0][0], u[0][1], u[1][0], u[1][1]);
    d[0] = mur_cross(dx, dy, u[1][0], u[1][1]) / cr;
    d[1] = mur_cross(dx, dy, u[0][0], u[0][1]) / cr;
    x[0] = p[0] - d[0] * u[0][0]; x[1] = p[1] - d[0] * u[0][1];
    d[2] = (p[4] - x[0]) * u[2][0] + (p[5] - x[1]) * u[2][1];
    return mur_cross(u[2][0], u[2][1], p[4] - x[0], p[5] - x[1]);
}

static int mur_junction(const double *p, const double *w, double *x) {
    if (!p || !w || !x) return -1;
    x[0] = x[1] = 0.0;
    for (int i = 0; i < 3; ++i)
        if (!(w[i] > 0.0) || !ss_isfinite(w[i]) || !ss_isfinite(p[2 * i]) || !ss_isfinite(p[2 * i + 1])) return -1;
    for (int i = 0; i < 3; ++i) {
        double gx = 0.0, gy = 0.0;
        for (int j = 0; j < 3; ++j) {
            if (j == i) continue;
            double dx = p[2 * j] - p[2 * i], dy = p[2 * j + 1] - p[2 * i + 1], d = ss_hypot(dx, dy);
            if (!(d > 0.0)) return -1;
            gx += w[j] * dx / d; gy += w[j] * dy / d;
        }
        if (ss_hypot(gx, gy) <= w[i]) { x[0] = p[2 * i]; x[1] = p[2 * i + 1]; return 1; }
    }
    double c01 = (w[2] * w[2] - w[0] * w[0] - w[1] * w[1]) / (2.0 * w[0] * w[1]);
    if (!(c01 > -1.0 && c01 < 1.0)) {
        int ib = 0;
        for (int i = 1; i < 3; ++i)
            if (mur_fobj(p, w, p[2 * i], p[2 * i + 1]) < mur_fobj(p, w, p[2 * ib], p[2 * ib + 1])) ib = i;
        x[0] = p[2 * ib]; x[1] = p[2 * ib + 1]; return 1;
    }
    double s01 = ss_sqrt(1.0 - c01 * c01), best = -1.0, xb[2] = {0.0, 0.0};
    for (int sg = -1; sg <= 1; sg += 2) {
        double e[3][2] = {{1.0, 0.0}, {c01, sg * s01}, {0.0, 0.0}}, xx[2], d[3];
        e[2][0] = -(w[0] + w[1] * c01) / w[2];
        e[2][1] = -(w[1] * sg * s01) / w[2];
        double fa = mur_rays(p, e, 0.0, xx, d), fb = mur_rays(p, e, SS_HALF_PI, xx, d);
        double th0 = ss_atan2(-fa, fb);
        for (int k = 0; k < 2; ++k) {
            mur_rays(p, e, th0 + (double)k * SS_PI, xx, d);
            if (!(d[0] > 0.0 && d[1] > 0.0 && d[2] > 0.0)) continue;
            double f = mur_fobj(p, w, xx[0], xx[1]);
            if (best < 0.0 || f < best) { best = f; xb[0] = xx[0]; xb[1] = xx[1]; }
        }
    }
    if (best < 0.0) {
        int ib = 0;
        for (int i = 1; i < 3; ++i)
            if (mur_fobj(p, w, p[2 * i], p[2 * i + 1]) < mur_fobj(p, w, p[2 * ib], p[2 * ib + 1])) ib = i;
        x[0] = p[2 * ib]; x[1] = p[2 * ib + 1]; return 1;
    }
    x[0] = xb[0]; x[1] = xb[1];
    return 0;
}

static int mur_build(int depth, double f, int *parent, double *len, double *sink) {
    int nn = (1 << (depth + 1));
    double w[SS_MUR_MAXN];
    ss_zero_d(w, SS_MUR_MAXN);
    parent[0] = 0; len[0] = 0.0; sink[0] = 0.0;
    parent[1] = 0; len[1] = 1.0; w[1] = 1.0;
    for (int v = 2; v < nn; ++v) {
        int pa = v / 2;
        parent[v] = pa;
        len[v] = ss_pow(2.0, -0.5 * ss_floor(ss_log2((double)v)));
        w[v] = w[pa] * ((v & 1) ? (1.0 - f) : f);
    }
    for (int v = 0; v < nn; ++v) sink[v] = (v >= nn / 2) ? w[v] : 0.0;
    return nn;
}

static int ss_mur_selfcheck_internal(void) {
    int par[16], bad = 0;
    double len[16], snk[16], q[16], r[16], o[8];
    int nn = mur_build(3, 0.5, par, len, snk);
    if (mur_tree(nn, par, len, snk, 2.0, 1.0, 1.0, q, r, o) != 0) return 1;
    if (o[3] > 1e-12 || o[4] > 1e-12 || o[5] > 1e-12 || ss_fabs(o[2] - 0.5) > 1e-12 || o[6] != 3.0) bad |= 2;
    if (ss_fabs(r[2] / r[1] - ss_pow(2.0, -1.0 / 3.0)) > 1e-13) bad |= 4;
    double pts[6] = {0.0, -1.0, -1.0, 1.0, 1.0, 1.0};
    double ww[3] = {1.0, ss_pow(0.5, 2.0 / 3.0), ss_pow(0.5, 2.0 / 3.0)}, x[2];
    if (mur_junction(pts, ww, x) != 0) bad |= 8;
    double ux = pts[2] - x[0], uy = pts[3] - x[1], vx = pts[4] - x[0], vy = pts[5] - x[1];
    double cang = (ux * vx + uy * vy) / (ss_hypot(ux, uy) * ss_hypot(vx, vy));
    if (ss_fabs(cang - (ss_cbrt(2.0) - 1.0)) > 1e-10) bad |= 16;
    par[5] = 7;
    if (mur_tree(nn, par, len, snk, 2.0, 1.0, 1.0, q, r, o) != -1) bad |= 32;
    return bad;
}

int ss_law_murray_port(const double *x, int n, double *y, int m) {
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[2] = {0.0, 0.0}, o[12], s[8];
    int par[64];
    double len[64], snk[64], q[64], r[64];
    for (int i = 0; i < 2 && i < n; ++i) v[i] = ss_isfinite(x[i]) ? x[i] : 0.0;
    double alpha = 0.5 + 4.0 / (1.0 + ss_exp(-v[0]));
    double f = 0.15 + 0.7 / (1.0 + ss_exp(-v[1]));
    int nn = mur_build(5, f, par, len, snk);
    if (mur_tree(nn, par, len, snk, alpha, 1.0, 1.0, q, r, s) != 0) return -2;
    double pts[6] = {0.0, -1.0, -1.0, 1.0, 1.0, 1.0};
    double w[3] = {ss_pow(r[1], alpha), ss_pow(r[2], alpha), ss_pow(r[3], alpha)}, xj[2];
    int jr = mur_junction(pts, w, xj);
    if (jr < 0) return -2;
    int i1 = 1, i2 = 2;
    if (ss_hypot(pts[2] - xj[0], pts[3] - xj[1]) == 0.0) i1 = 0;
    if (ss_hypot(pts[4] - xj[0], pts[5] - xj[1]) == 0.0) i2 = 0;
    double ux = pts[2 * i1] - xj[0], uy = pts[2 * i1 + 1] - xj[1];
    double vx = pts[2 * i2] - xj[0], vy = pts[2 * i2 + 1] - xj[1];
    double cang = (ux * vx + uy * vy) / (ss_hypot(ux, uy) * ss_hypot(vx, vy));
    double ang = ss_acos(cang < -1.0 ? -1.0 : (cang > 1.0 ? 1.0 : cang)), lawres = -1.0;
    if (jr == 0) lawres = ss_fabs(cang - (w[0] * w[0] - w[1] * w[1] - w[2] * w[2]) / (2.0 * w[1] * w[2]));
    o[0] = s[0]; o[1] = s[1]; o[2] = s[2];
    o[3] = s[6]; o[4] = s[3]; o[5] = s[4]; o[6] = s[5]; o[7] = s[7];
    o[8] = r[2] / r[1]; o[9] = r[3] / r[1]; o[10] = ang; o[11] = lawres;
    if (s[3] > 1e-10 || s[4] > 1e-10 || s[5] > 1e-10 || ss_fabs(s[2] - alpha / 4.0) > 1e-10 ||
        lawres > 1e-8 || !ss_isfinite(ang)) return -2;
    int k = (m < 12) ? m : 12;
    ss_copy_d(y, o, k);
    return k;
}

/* ============================================================================
 * 8. LAW 7: c92-09-wulff-equilibrium-crystal-polyhedron (ss_law_wulff_port)
 * ============================================================================ */

#define SS_WLF_MAXF 32
#define SS_WLF_MAXV 160
#define SS_WLF_MAXK 40

static void wlf_eig3(const double *m9, double *ev) {
    double a[3][3] = {{m9[0], m9[1], m9[2]}, {m9[3], m9[4], m9[5]}, {m9[6], m9[7], m9[8]}};
    for (int sweep = 0; sweep < 50; ++sweep) {
        double off = ss_fabs(a[0][1]) + ss_fabs(a[0][2]) + ss_fabs(a[1][2]);
        if (off < 1e-300 + 1e-17 * (ss_fabs(a[0][0]) + ss_fabs(a[1][1]) + ss_fabs(a[2][2]))) break;
        for (int p = 0; p < 2; ++p)
            for (int q = p + 1; q < 3; ++q) {
                if (a[p][q] == 0.0) continue;
                double th = 0.5 * (a[q][q] - a[p][p]) / a[p][q];
                double t = (th >= 0.0 ? 1.0 : -1.0) / (ss_fabs(th) + ss_sqrt(th * th + 1.0));
                double c = 1.0 / ss_sqrt(t * t + 1.0), s = t * c;
                for (int k = 0; k < 3; ++k) {
                    double akp = a[k][p], akq = a[k][q];
                    a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
                }
                for (int k = 0; k < 3; ++k) {
                    double apk = a[p][k], aqk = a[q][k];
                    a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
                }
            }
    }
    double e[3] = {a[0][0], a[1][1], a[2][2]};
    for (int i = 0; i < 3; ++i)
        for (int j = i + 1; j < 3; ++j)
            if (e[j] < e[i]) { double t = e[i]; e[i] = e[j]; e[j] = t; }
    ev[0] = e[0]; ev[1] = e[1]; ev[2] = e[2];
}

static int wlf_shape(int nf, const double *nrm, const double *gam, double *area, double *out) {
    if (!nrm || !gam || !area || !out || nf < 4 || nf > SS_WLF_MAXF) return -1;
    ss_zero_d(out, 12);
    double sc = 0.0;
    for (int i = 0; i < nf; ++i) {
        area[i] = 0.0;
        double nn = nrm[3 * i] * nrm[3 * i] + nrm[3 * i + 1] * nrm[3 * i + 1] + nrm[3 * i + 2] * nrm[3 * i + 2];
        if (!(gam[i] > 0.0) || !ss_isfinite(gam[i]) || !(ss_fabs(nn - 1.0) < 1e-9)) return -1;
        if (gam[i] > sc) sc = gam[i];
    }
    double vx[SS_WLF_MAXV][3], tol = 1e-12 * sc;
    uint32_t vm[SS_WLF_MAXV];
    for (int i = 0; i < SS_WLF_MAXV; ++i) vm[i] = 0u;
    int nv = 0;
    for (int i = 0; i < nf; ++i)
        for (int j = i + 1; j < nf; ++j)
            for (int k = j + 1; k < nf; ++k) {
                const double *a = nrm + 3 * i, *b = nrm + 3 * j, *c = nrm + 3 * k;
                double bc[3] = {b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]};
                double ca[3] = {c[1] * a[2] - c[2] * a[1], c[2] * a[0] - c[0] * a[2], c[0] * a[1] - c[1] * a[0]};
                double ab[3] = {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
                double det = a[0] * bc[0] + a[1] * bc[1] + a[2] * bc[2];
                if (ss_fabs(det) < 1e-10) continue;
                double v[3];
                for (int d = 0; d < 3; ++d) v[d] = (gam[i] * bc[d] + gam[j] * ca[d] + gam[k] * ab[d]) / det;
                int ok = 1, u = 0;
                for (int l = 0; l < nf && ok; ++l)
                    ok = (nrm[3 * l] * v[0] + nrm[3 * l + 1] * v[1] + nrm[3 * l + 2] * v[2] <= gam[l] + tol);
                if (!ok) continue;
                while (u < nv && ss_fabs(vx[u][0] - v[0]) + ss_fabs(vx[u][1] - v[1]) + ss_fabs(vx[u][2] - v[2]) >= 1e-10 * sc) ++u;
                if (u == nv) {
                    if (nv == SS_WLF_MAXV) return -1;
                    vx[nv][0] = v[0]; vx[nv][1] = v[1]; vx[nv][2] = v[2];
                    ++nv;
                }
                vm[u] |= (1u << i) | (1u << j) | (1u << k);
            }
    if (nv < 4) return -1;
    double es = 0.0, cl[3] = {0.0, 0.0, 0.0}, mm[9], mu[3] = {0.0, 0.0, 0.0}, tv = 0.0;
    ss_zero_d(mm, 9);
    int ne2 = 0, nface = 0;
    for (int i = 0; i < nf; ++i) {
        int idx[SS_WLF_MAXK], k = 0;
        const double *n = nrm + 3 * i;
        for (int u = 0; u < nv; ++u)
            if (((vm[u] >> i) & 1u) && k < SS_WLF_MAXK) idx[k++] = u;
        if (k < 3) continue;
        double c[3] = {0.0, 0.0, 0.0}, e1[3], e2[3], ang[SS_WLF_MAXK];
        for (int u = 0; u < k; ++u)
            for (int d = 0; d < 3; ++d) c[d] += vx[idx[u]][d] / (double)k;
        for (int d = 0; d < 3; ++d) e1[d] = vx[idx[0]][d] - c[d];
        double l1 = ss_sqrt(e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2]);
        for (int d = 0; d < 3; ++d) e1[d] /= l1;
        e2[0] = n[1] * e1[2] - n[2] * e1[1];
        e2[1] = n[2] * e1[0] - n[0] * e1[2];
        e2[2] = n[0] * e1[1] - n[1] * e1[0];
        for (int u = 0; u < k; ++u) {
            double r[3] = {vx[idx[u]][0] - c[0], vx[idx[u]][1] - c[1], vx[idx[u]][2] - c[2]};
            ang[u] = ss_atan2(r[0] * e2[0] + r[1] * e2[1] + r[2] * e2[2],
                              r[0] * e1[0] + r[1] * e1[1] + r[2] * e1[2]);
        }
        for (int u = 1; u < k; ++u)
            for (int w = u; w > 0 && ang[w] < ang[w - 1]; --w) {
                double ta = ang[w]; ang[w] = ang[w - 1]; ang[w - 1] = ta;
                int ti = idx[w]; idx[w] = idx[w - 1]; idx[w - 1] = ti;
            }
        double a2 = 0.0;
        for (int u = 0; u < k; ++u) {
            const double *p = vx[idx[u]], *q = vx[idx[(u + 1) % k]];
            double cr[3] = {
                (p[1] - c[1]) * (q[2] - c[2]) - (p[2] - c[2]) * (q[1] - c[1]),
                (p[2] - c[2]) * (q[0] - c[0]) - (p[0] - c[0]) * (q[2] - c[2]),
                (p[0] - c[0]) * (q[1] - c[1]) - (p[1] - c[1]) * (q[0] - c[0])
            };
            a2 += cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2];
            double det = c[0] * (p[1] * q[2] - p[2] * q[1]) - c[1] * (p[0] * q[2] - p[2] * q[0]) + c[2] * (p[0] * q[1] - p[1] * q[0]);
            double s[3] = {c[0] + p[0] + q[0], c[1] + p[1] + q[1], c[2] + p[2] + q[2]};
            tv += det / 6.0;
            for (int d = 0; d < 3; ++d) {
                mu[d] += (det / 24.0) * s[d];
                for (int e = 0; e < 3; ++e)
                    mm[3 * d + e] += (det / 120.0) * (c[d] * c[e] + p[d] * p[e] + q[d] * q[e] + s[d] * s[e]);
            }
        }
        area[i] = 0.5 * a2;
        if (area[i] <= 1e-14 * sc * sc) { area[i] = 0.0; continue; }
        ++nface; ne2 += k; es += gam[i] * area[i];
        for (int d = 0; d < 3; ++d) cl[d] += area[i] * n[d];
    }
    double atot = 0.0;
    for (int i = 0; i < nf; ++i) atot += area[i];
    double cl_mag = ss_sqrt(cl[0] * cl[0] + cl[1] * cl[1] + cl[2] * cl[2]);
    if (!(tv > 0.0) || !(cl_mag <= 1e-9 * atot)) return -1;
    double ev[3], cov[9];
    for (int d = 0; d < 3; ++d)
        for (int e = 0; e < 3; ++e) cov[3 * d + e] = mm[3 * d + e] / tv - mu[d] * mu[e] / (tv * tv);
    wlf_eig3(cov, ev);
    out[0] = tv; out[1] = es; out[2] = (double)nv; out[3] = 0.5 * (double)ne2; out[4] = (double)nface;
    out[5] = cl_mag;
    for (int d = 0; d < 3; ++d) out[6 + d] = ss_sqrt(ev[d] > 0.0 ? ev[d] : 0.0);
    out[9] = es / 3.0;
    out[10] = ss_sqrt(mu[0] * mu[0] + mu[1] * mu[1] + mu[2] * mu[2]) / tv;
    out[11] = out[2] - out[3] + out[4];
    if (out[11] != 2.0) return -1;
    return 0;
}

static int wlf_cubic26(double *nrm) {
    int f = 0;
    double inv_s2 = 1.0 / ss_sqrt(2.0), inv_s3 = 1.0 / ss_sqrt(3.0);
    for (int a = 0; a < 3; ++a)
        for (int s = -1; s <= 1; s += 2) {
            nrm[3 * f + 0] = 0.0; nrm[3 * f + 1] = 0.0; nrm[3 * f + 2] = 0.0;
            nrm[3 * f + a] = (double)s;
            ++f;
        }
    for (int a = 0; a < 3; ++a)
        for (int s = 0; s < 4; ++s) {
            nrm[3 * f + 0] = 0.0; nrm[3 * f + 1] = 0.0; nrm[3 * f + 2] = 0.0;
            nrm[3 * f + (a + 1) % 3] = (s & 1 ? -1.0 : 1.0) * inv_s2;
            nrm[3 * f + (a + 2) % 3] = (s & 2 ? -1.0 : 1.0) * inv_s2;
            ++f;
        }
    for (int s = 0; s < 8; ++s) {
        nrm[3 * f + 0] = (s & 1 ? -1.0 : 1.0) * inv_s3;
        nrm[3 * f + 1] = (s & 2 ? -1.0 : 1.0) * inv_s3;
        nrm[3 * f + 2] = (s & 4 ? -1.0 : 1.0) * inv_s3;
        ++f;
    }
    return f;
}

static int ss_wlf_selfcheck_internal(void) {
    double n[78], g[26], a[26], o[12];
    int bad = 0, nf = wlf_cubic26(n);
    for (int i = 0; i < nf; ++i) g[i] = (i < 6) ? 1.0 : ((i < 18) ? 9.0 : 1.2);
    if (wlf_shape(nf, n, g, a, o)) return 1;
    double t = ss_sqrt(3.0) * 1.2, u = 3.0 - t;
    if (ss_fabs(o[0] - (8.0 - (4.0 / 3.0) * u * u * u)) > 1e-12 || ss_fabs(o[1] - 3.0 * o[0]) > 1e-12 || o[5] > 1e-12 || o[11] != 2.0) bad |= 2;
    if (ss_fabs(a[0] - (4.0 - 2.0 * u * u)) > 1e-12 || a[6] != 0.0) bad |= 4;
    for (int i = 6; i < nf; ++i) g[i] = 5.0;
    if (wlf_shape(nf, n, g, a, o) || ss_fabs(o[6] - ss_sqrt(1.0 / 3.0)) > 1e-12 || o[2] != 8.0 || o[4] != 6.0) bad |= 8;
    g[0] = -1.0;
    if (wlf_shape(nf, n, g, a, o) != -1) bad |= 16;
    return bad;
}

int ss_law_wulff_port(const double *x, int n, double *y, int m) {
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[5] = {0.0, 0.0, 0.0, 0.0, 0.0}, o[12], s[12], nr[78], g[26], a[26];
    for (int i = 0; i < 5 && i < n; ++i) v[i] = ss_isfinite(x[i]) ? x[i] : 0.0;
    double ax[3], mean = 0.0;
    for (int i = 0; i < 3; ++i) {
        ax[i] = 0.3 + 2.7 / (1.0 + ss_exp(-v[i]));
        mean += ax[i] / 3.0;
    }
    double r110 = 0.6 + 1.4 / (1.0 + ss_exp(-v[3])), r111 = 0.5 + 1.7 / (1.0 + ss_exp(-v[4]));
    int nf = wlf_cubic26(nr);
    for (int i = 0; i < nf; ++i) g[i] = (i < 6) ? ax[i / 2] : ((i < 18) ? (r110 * mean) : (r111 * mean));
    if (wlf_shape(nf, nr, g, a, s)) return -2;
    double at[3] = {0.0, 0.0, 0.0}, tot = 0.0;
    for (int i = 0; i < nf; ++i) {
        at[i < 6 ? 0 : (i < 18 ? 1 : 2)] += a[i];
        tot += a[i];
    }
    o[0] = s[0]; o[1] = s[1]; o[2] = s[11]; o[3] = s[5];
    o[4] = s[6]; o[5] = s[7]; o[6] = s[8];
    o[7] = s[7] / s[6]; o[8] = s[8] / s[6];
    for (int i = 0; i < 3; ++i) o[9 + i] = at[i] / tot;
    if (s[11] != 2.0 || ss_fabs(s[1] - 3.0 * s[0]) > 1e-9 * s[1] || s[5] > 1e-9 * tot) return -2;
    int k = (m < 12) ? m : 12;
    ss_copy_d(y, o, k);
    return k;
}

/* ============================================================================
 * 9. Aggregate All-7 Physical Law Self-Check
 * ============================================================================ */

int ss_law_selfcheck(void) {
    int mask = 0;
    if (ss_hsp_selfcheck_internal() != 0) mask |= (1 << 0);
    if (ss_cpr_selfcheck_internal() != 0) mask |= (1 << 1);
    if (ss_abl_selfcheck_internal() != 0) mask |= (1 << 2);
    if (ss_bml_selfcheck_internal() != 0) mask |= (1 << 3);
    if (ss_kmk_selfcheck_internal() != 0) mask |= (1 << 4);
    if (ss_mur_selfcheck_internal() != 0) mask |= (1 << 5);
    if (ss_wlf_selfcheck_internal() != 0) mask |= (1 << 6);
    return mask;
}
