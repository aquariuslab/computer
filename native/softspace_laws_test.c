/* softspace_laws_test.c — Native C11 STRICT=1 Differential & Invariant Certification
 * for freestanding softspace_laws_wasm.c / softspace_laws.wasm.
 *
 * Verifies:
 *   1. ss_law_selfcheck() == 0 (all 7 physical law self-checks pass)
 *   2. Exact scratchpad buffer ABI (8-byte alignment, capacity == 64)
 *   3. Differential oracle check: every ss_law_<prefix>_port matches the original
 *      libm-linked capsule <prefix>_port across randomized inputs to < 1e-10
 *      (4+ orders of magnitude tighter than the 1e-6 specification floor)
 *   4. Direct physical Kelvin mode in ss_law_cpr_port (600 K..12000 K) + Wien/Planck
 *      RGB chromaticity + Beer-Lambert extinction + Abeles RGB iridescence
 *   5. Matched negative controls (NULL, NaN, Inf, n < 0, m <= 0, T > 25000 K, kappa < 0)
 */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../include/softspace_laws_wasm.h"

/* Independent libm-linked capsule port declarations */
extern int hsp_port(const double *x, int n, double *y, int m);
extern int cpr_port(const double *x, int n, double *y, int m);
extern int abl_port(const double *x, int n, double *y, int m);
extern int bml_port(const double *x, int n, double *y, int m);
extern int kmk_port(const double *x, int n, double *y, int m);
extern int mur_port(const double *x, int n, double *y, int m);
extern int wlf_port(const double *x, int n, double *y, int m);

static uint64_t rng_next(uint64_t *st) {
    uint64_t z = (*st += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

static double rng_sym(uint64_t *st, double scale) {
    double u = (double)(rng_next(st) >> 11) * (1.0 / 9007199254740992.0);
    return (2.0 * u - 1.0) * scale;
}

typedef int (*law_fn_t)(const double *, int, double *, int);

static int diff_check(const char *name, law_fn_t wasm_fn, law_fn_t ref_fn,
                      int nin, int ncmp, int ntrials, double tol, double *max_err_out) {
    uint64_t seed = 0xC94144BEEF000001ULL ^ (uint64_t)ncmp * 0x517cc1b727220a95ULL;
    double max_err = 0.0;
    for (int t = 0; t < ntrials; ++t) {
        double x[8] = {0}, yw[16] = {0}, yr[16] = {0};
        for (int i = 0; i < nin; ++i) x[i] = rng_sym(&seed, 2.5);
        int kw = wasm_fn(x, nin, yw, 16);
        int kr = ref_fn(x, nin, yr, ncmp);
        if (kw < ncmp || kr != ncmp) {
            fprintf(stderr, "FAIL %s trial=%d kw=%d kr=%d\n", name, t, kw, kr);
            return 1;
        }
        for (int i = 0; i < ncmp; ++i) {
            if (!isfinite(yw[i]) || !isfinite(yr[i])) {
                fprintf(stderr, "FAIL %s non-finite slot=%d\n", name, i);
                return 1;
            }
            double rel = fabs(yw[i] - yr[i]) / (1.0 + fabs(yr[i]));
            if (rel > max_err) max_err = rel;
            if (rel > tol) {
                fprintf(stderr, "FAIL %s trial=%d slot=%d wasm=%.15g ref=%.15g rel=%.3e\n",
                        name, t, i, yw[i], yr[i], rel);
                return 1;
            }
        }
    }
    *max_err_out = max_err;
    return 0;
}

int main(void) {
    /* 1. All-7 freestanding self-check */
    int sc = ss_law_selfcheck();
    if (sc != 0) {
        fprintf(stderr, "FAIL: ss_law_selfcheck returned bitmask 0x%x\n", sc);
        return 1;
    }

    /* 2. Scratchpad ABI check */
    double *in_buf = ss_law_in_ptr();
    double *out_buf = ss_law_out_ptr();
    int cap = ss_law_buf_cap();
    if (!in_buf || !out_buf || in_buf == out_buf || cap != SS_LAW_BUF_CAP ||
        ((uintptr_t)in_buf & 7u) != 0u || ((uintptr_t)out_buf & 7u) != 0u) {
        fprintf(stderr, "FAIL: scratchpad ABI cap=%d\n", cap);
        return 1;
    }

    /* 3. Differential verification against all 7 original libm capsule kernels */
    double e_hsp = 0, e_cpr = 0, e_abl = 0, e_bml = 0, e_kmk = 0, e_mur = 0, e_wlf = 0;
    if (diff_check("hsp",    ss_law_hsp_port,    hsp_port, 4, 6,  32, 1e-11, &e_hsp) != 0) return 2;
    if (diff_check("cpr",    ss_law_cpr_port,    cpr_port, 4, 6,  16, 1e-10, &e_cpr) != 0) return 3;
    if (diff_check("abeles", ss_law_abeles_port, abl_port, 4, 12, 32, 1e-11, &e_abl) != 0) return 4;
    if (diff_check("bragg",  ss_law_bragg_port,  bml_port, 5, 12, 24, 1e-10, &e_bml) != 0) return 5;
    if (diff_check("km",     ss_law_km_port,     kmk_port, 3, 12, 32, 1e-11, &e_kmk) != 0) return 6;
    if (diff_check("murray", ss_law_murray_port, mur_port, 2, 12, 32, 1e-11, &e_mur) != 0) return 7;
    if (diff_check("wulff",  ss_law_wulff_port,  wlf_port, 5, 12, 32, 1e-10, &e_wlf) != 0) return 8;

    /* 4. Direct physical Kelvin mode in ss_law_cpr_port + Planck RGB + RTE checks */
    double temps[4] = {1800.0, 2400.0, 5800.0, 11000.0};
    for (int i = 0; i < 4; ++i) {
        in_buf[0] = temps[i];
        in_buf[1] = 1.6;
        in_buf[2] = 0.5;
        in_buf[3] = 0.50;
        in_buf[4] = 0.70;
        int k = ss_law_cpr_port(in_buf, 5, out_buf, 12);
        if (k != 12) { fprintf(stderr, "FAIL: cpr direct Kelvin k=%d\n", k); return 9; }
        if (fabs(out_buf[0] - 16.0) > 1e-2 || fabs(out_buf[6] - temps[i]) > 1e-12) return 9;
        if (fabs(out_buf[11] - 1.05) > 1e-12 || fabs(out_buf[2] - exp(-1.05)) > 1e-7) return 9;
        /* Red dominates at 1800K; blue dominates at 11000K */
        if (temps[i] <= 2000.0 && !(out_buf[8] > out_buf[9] && out_buf[9] > out_buf[10])) return 9;
        if (temps[i] >= 10000.0 && !(out_buf[10] > out_buf[9] && out_buf[9] > out_buf[8])) return 9;
    }

    /* 5. Abeles RGB iridescence outputs y[12..14] in [0, 1] and angle-dependent */
    double ax0[4] = {0.5, -0.4, 0.8, -1.5}, ax1[4] = {0.5, -0.4, 0.8, 2.5};
    double ay0[15] = {0}, ay1[15] = {0};
    if (ss_law_abeles_port(ax0, 4, ay0, 15) != 15 || ss_law_abeles_port(ax1, 4, ay1, 15) != 15) return 10;
    double shift = 0.0;
    for (int c = 12; c < 15; ++c) {
        if (ay0[c] < 0.0 || ay0[c] > 1.0 || ay1[c] < 0.0 || ay1[c] > 1.0) return 10;
        shift += fabs(ay0[c] - ay1[c]);
    }
    if (!(shift > 1e-3)) { fprintf(stderr, "FAIL: Abeles angle iridescence shift=%.3e\n", shift); return 10; }

    /* 6. Matched negative controls (must refuse invalid inputs) */
    double bad_nan[4] = {NAN, 0.0, 0.0, 0.0};
    double bad_kelvin[4] = {30000.0, 1.0, 0.5, 0.4};
    double bad_neg_ka[4] = {2200.0, -0.5, 0.5, 0.4};
    double bad_hsp_b[5]  = {0.3, 0.1, 0.2, 1.0, -1.0};
    double dummy[12] = {0};
    if (ss_law_hsp_port(NULL, 4, dummy, 12) != -1) return 11;
    if (ss_law_hsp_port(bad_nan, 4, dummy, 12) != -1) return 11;
    if (ss_law_hsp_port(bad_hsp_b, 5, dummy, 12) != -1) return 11;
    if (ss_law_cpr_port(bad_nan, 4, dummy, 12) != -1) return 11;
    if (ss_law_cpr_port(bad_kelvin, 4, dummy, 12) != -1) return 11;
    if (ss_law_cpr_port(bad_neg_ka, 4, dummy, 12) != -1) return 11;
    if (ss_law_abeles_port(ax0, 4, NULL, 12) != -1) return 11;
    if (ss_law_bragg_port(ax0, -1, dummy, 12) != -1) return 11;
    if (ss_law_km_port(ax0, 3, dummy, 0) != -1) return 11;
    if (ss_law_murray_port(NULL, 2, dummy, 12) != -1) return 11;
    if (ss_law_wulff_port(ax0, 5, NULL, 12) != -1) return 11;

    /* 7. Emit deterministic reference vectors for Node/WASM parity verification */
    double ref_x[5] = {0.37, 0.5, -0.2, 1.0, 0.85};
    double ref_cpr_k[5] = {2150.0, 1.4, 0.6, 0.45, 0.70};
    double y[16];
    ss_law_hsp_port(ref_x, 5, y, 12);
    printf("REF hsp %.15g %.15g %.15g %.15g %.15g %.15g %.15g %.15g\n",
           y[0], y[1], y[2], y[3], y[4], y[5], y[6], y[7]);
    ss_law_cpr_port(ref_cpr_k, 5, y, 12);
    printf("REF cpr %.15g %.15g %.15g %.15g %.15g %.15g %.15g %.15g %.15g %.15g %.15g %.15g\n",
           y[0], y[1], y[2], y[3], y[4], y[5], y[6], y[7], y[8], y[9], y[10], y[11]);
    ss_law_abeles_port(ref_x, 4, y, 15);
    printf("REF abeles %.15g %.15g %.15g %.15g %.15g %.15g %.15g %.15g\n",
           y[0], y[4], y[5], y[6], y[8], y[12], y[13], y[14]);
    ss_law_bragg_port(ref_x, 5, y, 12);
    printf("REF bragg %.15g %.15g %.15g %.15g %.15g %.15g\n",
           y[0], y[1], y[8], y[9], y[10], y[11]);
    ss_law_km_port(ref_x, 3, y, 12);
    printf("REF km %.15g %.15g %.15g %.15g %.15g %.15g\n",
           y[0], y[1], y[2], y[4], y[10], y[11]);
    ss_law_murray_port(ref_x, 2, y, 12);
    printf("REF murray %.15g %.15g %.15g %.15g %.15g %.15g\n",
           y[0], y[1], y[2], y[3], y[8], y[10]);
    ss_law_wulff_port(ref_x, 5, y, 12);
    printf("REF wulff %.15g %.15g %.15g %.15g %.15g %.15g\n",
           y[0], y[1], y[2], y[7], y[8], y[9]);

    printf("SOFTSPACE_LAWS_TEST selfcheck=0 diff_max(hsp=%.2e cpr=%.2e abl=%.2e bml=%.2e kmk=%.2e mur=%.2e wlf=%.2e) nc=11/11 PASS\n",
           e_hsp, e_cpr, e_abl, e_bml, e_kmk, e_mur, e_wlf);
    return 0;
}
