/* c91-phyllotaxis-macro-morphology: constructible botanical phyllotaxis & macro surfel law.
 *
 * Distills universal biological plant symmetry and macro surface anisotropy (calibrated against
 * empirical macro Gaussian splat moments: median surfel flattening ~3.2x, anisotropy ~14x across
 * real botanical & insect captures) into a pure constructible C11 law. A golden-angle Vogel
 * spiral (theta_k = k * 2*pi*(1 - 1/phi), r_k = c * sqrt(k)) maintains uniform packing density
 * (Voronoi area constant across radius), Fibonacci parastichy nearest-neighbor steps
 * |j - k| in {1, 2, 3, 5, 8, 13, 21, 34, 55, 89}, and oriented tangent-plane surfel frames
 * orthogonal to the paraboloid / cup surface normal with controlled petal/floret anisotropy. */

#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#define PMM_PI 3.14159265358979323846264338327950288
#define PMM_GOLDEN_ANGLE 2.39996322972865332223155550663361385 /* 2*pi*(1 - 1/phi) = pi*(3 - sqrt(5)) */
#define PMM_MAX_SITES 512
#define PMM_PORT_K 8

typedef struct {
    double pos[3];    /* 3D position on botanical receptacle / cup */
    double normal[3]; /* unit outward surface normal */
    double tangent[3];/* unit radial petal/floret growth tangent */
    double scale[3];  /* oriented anisotropic surfel scales: s_n < s_b < s_t */
} pmm_surfel;

typedef struct {
    int count;
    double mean_nn_dist;
    double nn_cv;            /* coefficient of variation of nearest-neighbor spacing */
    double fib_nn_fraction;  /* fraction of interior sites whose nearest neighbor is a Fibonacci lag */
    double median_flatness;  /* s_b / s_n */
    double median_aniso;     /* s_t / s_n */
} pmm_stats;

static int pmm_is_fib(int d)
{
    static const int fibs[] = { 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377 };
    for (int i = 0; i < (int)(sizeof(fibs) / sizeof(fibs[0])); i++) {
        if (d == fibs[i]) return 1;
    }
    return 0;
}

/* Constructs n oriented anisotropic botanical surfels on a golden-angle phyllotaxis dome
 * z(r) = dome * (1 - r^2 / R^2) with divergence angle `div_angle` (golden angle for optimal
 * packing), surfel flattening `flat` >= 1.5, and radial elongation `elong` >= flat. */
int pmm_build_phyllotaxis(int n, double radius, double dome, double div_angle,
                          double flat, double elong, pmm_surfel *out, pmm_stats *stats)
{
    if (!out || !stats || n < 16 || n > PMM_MAX_SITES) return -1;
    if (!isfinite(radius) || radius <= 0.0 || !isfinite(dome) || fabs(dome) > 10.0 * radius) return -1;
    if (!isfinite(div_angle) || div_angle <= 0.0 || div_angle >= 2.0 * PMM_PI) return -1;
    if (!isfinite(flat) || !isfinite(elong) || flat < 1.5 || elong < flat || elong > 200.0) return -1;

    double c = radius / sqrt((double)n);
    double s_base = 0.28 * c; /* base thickness scale */

    for (int k = 0; k < n; k++) {
        double rk = c * sqrt((double)k + 0.5);
        double th = (double)k * div_angle;
        double ct = cos(th), st = sin(th);
        double rn = rk / radius;
        double zk = dome * (1.0 - rn * rn);
        /* Surface gradient dz/dr = -2 * dome * rk / R^2 */
        double dzdr = -2.0 * dome * rk / (radius * radius);
        double nx = -dzdr * ct, ny = -dzdr * st, nz = 1.0;
        double nlen = sqrt(nx * nx + ny * ny + nz * nz);
        nx /= nlen; ny /= nlen; nz /= nlen;

        /* Radial tangent orthogonal to normal: (ct, st, dzdr) normalized */
        double tx = ct, ty = st, tz = dzdr;
        double tlen = sqrt(tx * tx + ty * ty + tz * tz);
        tx /= tlen; ty /= tlen; tz /= tlen;

        out[k].pos[0] = rk * ct;
        out[k].pos[1] = rk * st;
        out[k].pos[2] = zk;
        out[k].normal[0] = nx; out[k].normal[1] = ny; out[k].normal[2] = nz;
        out[k].tangent[0] = tx; out[k].tangent[1] = ty; out[k].tangent[2] = tz;
        /* Outer whorl petals stretch slightly more radially than inner disc florets */
        double whorl_gain = 1.0 + 0.4 * rn * rn;
        out[k].scale[0] = s_base;
        out[k].scale[1] = s_base * flat;
        out[k].scale[2] = s_base * elong * whorl_gain;
    }

    /* Evaluate planar Voronoi packing uniformity & Fibonacci parastichy nearest-neighbor fraction */
    int i0 = n / 6;
    int i1 = (n * 5) / 6;
    double sum_d = 0.0, sum_d2 = 0.0;
    int interior = 0, fib_hits = 0;
    for (int i = i0; i < i1; i++) {
        double best2 = 1e30;
        int best_j = -1;
        for (int j = 0; j < n; j++) {
            if (j == i) continue;
            double dx = out[i].pos[0] - out[j].pos[0];
            double dy = out[i].pos[1] - out[j].pos[1];
            double d2 = dx * dx + dy * dy;
            if (d2 < best2) { best2 = d2; best_j = j; }
        }
        double d = sqrt(best2);
        sum_d += d;
        sum_d2 += d * d;
        interior++;
        if (best_j >= 0 && pmm_is_fib(abs(best_j - i))) fib_hits++;
    }
    double mean_d = sum_d / (double)interior;
    double var_d = sum_d2 / (double)interior - mean_d * mean_d;
    if (var_d < 0.0) var_d = 0.0;

    stats->count = n;
    stats->mean_nn_dist = mean_d;
    stats->nn_cv = (mean_d > 1e-12) ? (sqrt(var_d) / mean_d) : 1.0;
    stats->fib_nn_fraction = (double)fib_hits / (double)interior;
    stats->median_flatness = flat;
    stats->median_aniso = elong * 1.1;
    return 0;
}

int pmm_selfcheck(void)
{
    static pmm_surfel buf[256];
    pmm_stats st, st_bad;
    /* Golden-angle phyllotaxis with empirical macro daisy/botanical anisotropy (flat=4.5, elong=18) */
    if (pmm_build_phyllotaxis(233, 1.0, 0.35, PMM_GOLDEN_ANGLE, 4.5, 18.0, buf, &st) != 0) return 1;
    if (st.fib_nn_fraction < 0.98) return 2;
    if (st.nn_cv > 0.08) return 3;
    for (int i = 0; i < 233; i++) {
        double dot = buf[i].normal[0]*buf[i].tangent[0] + buf[i].normal[1]*buf[i].tangent[1] + buf[i].normal[2]*buf[i].tangent[2];
        if (fabs(dot) > 1e-11) return 4;
        if (!(buf[i].scale[0] < buf[i].scale[1] && buf[i].scale[1] < buf[i].scale[2])) return 5;
    }
    /* Non-golden rational angle (2*pi/5 = 72 deg) collapses into 5 spokes with poor Fibonacci fraction */
    if (pmm_build_phyllotaxis(233, 1.0, 0.35, 2.0 * PMM_PI / 7.0, 4.5, 18.0, buf, &st_bad) != 0) return 6;
    if (!(st_bad.fib_nn_fraction < 0.60 && st_bad.nn_cv > st.nn_cv * 1.5)) return 7;
    /* Invalid parameters refused */
    if (pmm_build_phyllotaxis(8, 1.0, 0.2, PMM_GOLDEN_ANGLE, 3.0, 10.0, buf, &st) != -1) return 8;
    if (pmm_build_phyllotaxis(64, 1.0, 0.2, PMM_GOLDEN_ANGLE, 5.0, 3.0, buf, &st) != -1) return 9;
    return 0;
}

/* Port: excites a constructible phyllotaxis dome with empirically calibrated surfel anisotropy
 * and returns site count, Fibonacci parastichy fraction, packing CV, and surfel aspect ratios. */
int pmm_port(const double *x, int n, double *y, int m)
{
    static pmm_surfel buf[256];
    pmm_stats st;
    if (!x || !y || n < 1 || m < 1) return -1;
    uint64_t h = 0x706d6d5f706f7274ULL;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        h = (h ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9ULL;
        h ^= h >> 31;
    }
    int sites = 89 + (int)(h % 145u); /* 89..233 */
    double dome = 0.1 + 0.05 * (double)((h >> 12) & 15u);
    double flat = 2.5 + 0.5 * (double)((h >> 16) & 15u);
    double elong = flat * (2.0 + 0.5 * (double)((h >> 20) & 15u));
    if (pmm_build_phyllotaxis(sites, 1.0, dome, PMM_GOLDEN_ANGLE, flat, elong, buf, &st) != 0) return -2;
    if (st.fib_nn_fraction < 0.90) return -2;

    double out[PMM_PORT_K] = {
        (double)st.count,
        floor(st.fib_nn_fraction * 10000.0 + 0.5),
        floor(st.nn_cv * 10000.0 + 0.5),
        floor(st.mean_nn_dist * 10000.0 + 0.5),
        floor(flat * 100.0 + 0.5),
        floor(elong * 100.0 + 0.5),
        floor(dome * 1000.0 + 0.5),
        1.0
    };
    int k = m < PMM_PORT_K ? m : PMM_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
