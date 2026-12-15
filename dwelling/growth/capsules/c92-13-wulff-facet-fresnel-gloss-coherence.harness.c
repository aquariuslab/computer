/* Harness for c92-13 facet glint and surfel-normal coherence.  Independent oracles: the shadow of
 * each Wulff crystal as the 2D convex hull of its projected vertices (vertices written down per
 * regime, Andrew's monotone chain) against Cauchy's facet sum; an 80,000-point spherical Fibonacci
 * lattice of sun directions against <G> = A Rbar/4; a real-form 2x2 transfer matrix for the coated facets against
 * Airy; Simpson against the Gauss-Legendre hemispherical integral; Simpson on the folded Fisher
 * density against its closed-form CDF.  Bench: neighbour-normal dihedral statistics of all 17
 * captures (bench/EMPIRICAL-BENCH.json: med_hilbert_neighbor_dihedral_deg,
 * coplanar_neighbor_frac_lt15deg), www.danybittel.ch (Dany Bittel), CC BY 4.0. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

void wfb_reflect(double mu, double nf, double dfilm, double ns, double lam, double *rsp);
void wfb_hemi(double nf, double dfilm, double ns, double lam, double *rbar);
int wfb_cubic(double t, double *nrm, double *area);
int wfb_glint(int nf, const double *nrm, const double *area, const double *dir, double nfl, double dfilm, double ns,
              double lam, double *out);
double wfb_fisher_cdf(double kap, double t);
int wfb_coherence(double med_deg, double c15, double *out);
int wfb_selfcheck(void);
int wfb_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846
static uint64_t h_state = 0x13C0A7F15EEDull;
static double h_unif(void)
{
    uint64_t z = (h_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    z ^= z >> 31;
    return (double)(z >> 11) * (1.0 / 9007199254740992.0);
}
static double h_max(double a, double b) { return a > b ? a : b; }
static void h_sphere(double *d)
{
    double z = 2.0 * h_unif() - 1.0, p = 2.0 * H_PI * h_unif(), s = sqrt(1.0 - z * z);
    d[0] = s * cos(p);
    d[1] = s * sin(p);
    d[2] = z;
}
/* vertices of the cubic {100}+{111} Wulff crystal, per regime */
static int h_verts(double t, double v[][3])
{
    int n = 0;
    if (t >= 3.0) {
        for (int s = 0; s < 8; s++) { v[n][0] = s & 1 ? -1 : 1; v[n][1] = s & 2 ? -1 : 1; v[n][2] = s & 4 ? -1 : 1; n++; }
    } else if (t >= 2.0) {
        for (int s = 0; s < 8; s++)
            for (int k = 0; k < 3; k++) {
                double c[3] = {s & 1 ? -1.0 : 1.0, s & 2 ? -1.0 : 1.0, s & 4 ? -1.0 : 1.0};
                c[k] *= t - 2.0;
                memcpy(v[n++], c, sizeof c);
            }
    } else if (t >= 1.0) {
        for (int a = 0; a < 3; a++)
            for (int b = 0; b < 3; b++) {
                if (b == a) continue;
                for (int s = 0; s < 4; s++) {
                    double c[3] = {0.0, 0.0, 0.0};
                    c[a] = s & 1 ? -1.0 : 1.0;
                    c[b] = (s & 2 ? -1.0 : 1.0) * (t - 1.0);
                    memcpy(v[n++], c, sizeof c);
                }
            }
    } else {
        for (int a = 0; a < 3; a++)
            for (int s = 0; s < 2; s++) { double c[3] = {0.0, 0.0, 0.0}; c[a] = s ? -t : t; memcpy(v[n++], c, sizeof c); }
    }
    return n;
}
static int h_cmp_lt(const double *a, const double *b) { return a[0] < b[0] || (a[0] == b[0] && a[1] < b[1]); }
static double h_cr(const double *o, const double *a, const double *b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
/* area of the convex hull of n 2D points (Andrew's monotone chain) */
static double h_hull(int n, double p[][2])
{
    for (int i = 1; i < n; i++)
        for (int j = i; j > 0 && h_cmp_lt(p[j], p[j - 1]); j--) { double tx = p[j][0], ty = p[j][1]; p[j][0] = p[j - 1][0]; p[j][1] = p[j - 1][1]; p[j - 1][0] = tx; p[j - 1][1] = ty; }
    double hull[64][2];
    int k = 0;
    for (int i = 0; i < n; i++) {
        while (k >= 2 && h_cr(hull[k - 2], hull[k - 1], p[i]) <= 0.0) k--;
        hull[k][0] = p[i][0]; hull[k][1] = p[i][1]; k++;
    }
    for (int i = n - 2, lo = k + 1; i >= 0; i--) {
        while (k >= lo && h_cr(hull[k - 2], hull[k - 1], p[i]) <= 0.0) k--;
        hull[k][0] = p[i][0]; hull[k][1] = p[i][1]; k++;
    }
    double a = 0.0;
    for (int i = 0; i + 1 < k; i++) a += hull[i][0] * hull[i + 1][1] - hull[i + 1][0] * hull[i][1];
    return 0.5 * fabs(a);
}
static double h_shadow(double t, const double *d)
{
    double v[32][3], p[32][2], e1[3], e2[3], a[3] = {1.0, 0.0, 0.0};
    if (fabs(d[0]) > 0.9) { a[0] = 0.0; a[1] = 1.0; }
    e1[0] = a[1] * d[2] - a[2] * d[1]; e1[1] = a[2] * d[0] - a[0] * d[2]; e1[2] = a[0] * d[1] - a[1] * d[0];
    double l = sqrt(e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2]);
    for (int i = 0; i < 3; i++) e1[i] /= l;
    e2[0] = d[1] * e1[2] - d[2] * e1[1]; e2[1] = d[2] * e1[0] - d[0] * e1[2]; e2[2] = d[0] * e1[1] - d[1] * e1[0];
    int n = h_verts(t, v);
    for (int i = 0; i < n; i++) {
        p[i][0] = v[i][0] * e1[0] + v[i][1] * e1[1] + v[i][2] * e1[2];
        p[i][1] = v[i][0] * e2[0] + v[i][1] * e2[1] + v[i][2] * e2[2];
    }
    return h_hull(n, p);
}

/* bench/EMPIRICAL-BENCH.json: {median Hilbert-neighbour dihedral (deg), coplanar fraction < 15 deg} */
static const double h_bench[17][2] = {
    {58.922, 0.039}, {46.928, 0.111}, {50.608, 0.073}, {56.736, 0.056}, {52.486, 0.074}, {53.705, 0.066},
    {55.363, 0.049}, {40.006, 0.172}, {55.27, 0.068}, {53.708, 0.067}, {22.865, 0.350}, {49.888, 0.082},
    {56.271, 0.039}, {51.905, 0.097}, {55.616, 0.054}, {53.166, 0.068}, {43.767, 0.117}};

int main(void)
{
    int fail = 0, negative_control = 0;
    double nrm[42] = {0.0}, ar[14] = {0.0}, g[5] = {0.0}, d[3] = {0.0}, rb[3] = {0.0}, rs[2] = {0.0, 0.0};
    double e_hull = 0.0, e_fb = 0.0, e_mc = 0.0, e_hemi = 0.0, e_airy = 0.0, e_fish = 0.0, e_inv = 0.0;
    /* Cauchy's facet formula against the convex-hull shadow, all four regimes */
    for (int k = 0; k < 200; k++) {
        double t = 0.4 + 3.1 * k / 199.0, tot = 0.0;
        wfb_cubic(t, nrm, ar);
        for (int i = 0; i < 14; i++) tot += ar[i];
        for (int r = 0; r < 20; r++) {
            h_sphere(d);
            wfb_glint(14, nrm, ar, d, 1.0, 0.0, 1.55, 550.0, g);
            double sh = h_shadow(t, d);
            e_hull = h_max(e_hull, fabs(g[0] - sh) / tot);
            e_fb = h_max(e_fb, fabs(g[0] - g[1]) / tot);
        }
    }
    /* Cauchy-Fresnel: the mean glint over sun directions is A_total Rbar / 4, integrated here by a
     * deterministic spherical Fibonacci lattice of 80,000 directions */
    double ts[4] = {0.8, 1.5, 2.4, 3.2}, ds[3] = {0.0, 120.0, 310.0}, ga = H_PI * (3.0 - sqrt(5.0));
    for (int a = 0; a < 4; a++)
        for (int b = 0; b < 3; b++) {
            double tot = 0.0, s1 = 0.0;
            int nq = 80000;
            wfb_cubic(ts[a], nrm, ar);
            for (int i = 0; i < 14; i++) tot += ar[i];
            for (int q = 0; q < nq; q++) {
                double z = 1.0 - (2.0 * q + 1.0) / nq, r = sqrt(1.0 - z * z), ph = q * ga;
                d[0] = r * cos(ph);
                d[1] = r * sin(ph);
                d[2] = z;
                wfb_glint(14, nrm, ar, d, 1.38, ds[b], 1.55, 550.0, g);
                s1 += g[4];
            }
            wfb_hemi(1.38, ds[b], 1.55, 550.0, rb);
            double want = 0.25 * tot * rb[2];
            e_mc = h_max(e_mc, fabs(s1 / nq - want) / want);
            /* Simpson oracle for Rbar = 2 int mu R dmu */
            int ns = 4000;
            double acc = 0.0;
            for (int q = 0; q <= ns; q++) {
                double mu = (double)q / ns;
                wfb_reflect(mu, 1.38, ds[b], 1.55, 550.0, rs);
                acc += (q == 0 || q == ns ? 1.0 : (q & 1 ? 4.0 : 2.0)) * mu * (rs[0] + rs[1]);
            }
            e_hemi = h_max(e_hemi, fabs(acc / (3.0 * ns) - rb[2]));
        }
    /* coated facets: Airy against a real-form 2x2 characteristic matrix */
    for (int it = 0; it < 3000; it++) {
        double mu = 0.02 + 0.98 * h_unif(), nf = 1.2 + 0.9 * h_unif(), ns = 1.3 + 0.9 * h_unif(), dd = 400.0 * h_unif() + 1.0, lam = 400.0 + 350.0 * h_unif();
        int pol = it & 1;
        double s2 = 1.0 - mu * mu, cf = sqrt(1.0 - s2 / (nf * nf)), cs = sqrt(1.0 - s2 / (ns * ns));
        double ef = pol ? nf / cf : nf * cf, es = pol ? ns / cs : ns * cs, e0 = pol ? 1.0 / mu : mu, dl = 2.0 * H_PI * nf * dd * cf / lam;
        double A = cos(dl), B = sin(dl) / ef, C = ef * sin(dl);
        double nr = e0 * A - es * A, ni = e0 * es * B - C, dr = e0 * A + es * A, di = e0 * es * B + C;
        wfb_reflect(mu, nf, dd, ns, lam, rs);
        e_airy = h_max(e_airy, fabs(rs[pol] - (nr * nr + ni * ni) / (dr * dr + di * di)));
    }
    /* folded Fisher CDF against Simpson on the folded density */
    for (int it = 0; it < 200; it++) {
        double kap = pow(10.0, -2.0 + 4.0 * h_unif()), t = 0.5 * H_PI * h_unif(), acc = 0.0;
        int ns = 4000;
        for (int q = 0; q <= ns; q++) {
            double th = t * q / ns, f = kap * sin(th) * (exp(kap * (cos(th) - 1.0)) + exp(-kap * (cos(th) + 1.0))) / (1.0 - exp(-2.0 * kap));
            acc += (q == 0 || q == ns ? 1.0 : (q & 1 ? 4.0 : 2.0)) * f;
        }
        e_fish = h_max(e_fish, fabs(acc * t / (3.0 * ns) - wfb_fisher_cdf(kap, t)));
    }
    wfb_reflect(1.0 / sqrt(1.0 + 1.55 * 1.55), 1.0, 0.0, 1.55, 550.0, rs);
    double brewster = rs[1];
    if (e_hull > 1e-13 || e_fb > 1e-14 || e_mc > 1e-5 || e_hemi > 1e-10 || e_airy > 1e-13 || e_fish > 1e-10 || brewster > 1e-30) fail |= 1;

    /* Bench over all 17 captures.  (a) The zero-parameter isotropic law (median 60 deg, F15 = 1 - cos 15)
     * against every capture.  (b) The one-parameter test: fit a single Fisher kappa to each median and
     * predict the coplanar fraction F15; it fails.  (c) The coherent + isotropic mixture is an exact
     * two-parameter decomposition of two numbers (no prediction); it exists for 16 of 17. */
    double iso15 = 1.0 - cos(15.0 * H_PI / 180.0), co[4] = {0.0}, rms1 = 0.0, wg = 0.0, kg = 0.0, iso_med = 0.0, iso_f15 = 0.0;
    int under = 0, solved = 0, misses = 0, miss_id = -1, iso_neg = 0;
    for (int s = 0; s < 17; s++) {
        iso_med += (60.0 - h_bench[s][0]) / 17.0;
        iso_f15 += (iso15 - h_bench[s][1]) / 17.0;
        iso_neg += iso15 < h_bench[s][1];
        int st = wfb_coherence(h_bench[s][0], h_bench[s][1], co);
        if (st < 0) { fail |= 2; continue; }
        rms1 += (co[1] - h_bench[s][1]) * (co[1] - h_bench[s][1]) / 17.0;
        under += co[1] < h_bench[s][1];
        if (st == 0) {
            solved++;
            double tm = h_bench[s][0] * H_PI / 180.0;
            double fm = co[2] * wfb_fisher_cdf(co[3], tm) + (1.0 - co[2]) * (1.0 - cos(tm));
            double f15 = co[2] * wfb_fisher_cdf(co[3], 15.0 * H_PI / 180.0) + (1.0 - co[2]) * iso15;
            e_inv = h_max(e_inv, fabs(fm - 0.5) + fabs(f15 - h_bench[s][1]));
            if (s == 10) { wg = co[2]; kg = co[3]; }
        } else { misses++; miss_id = s; }
    }
    if (solved + misses != 17 || e_inv > 1e-9) fail |= 4;

    /* negative_control: a non-positive crystal parameter, an impossible dihedral, a zero sun
     * direction, and corrupted facet areas ({111} areas inflated by 5%) caught by the hull oracle. */
    {
        double cc[4];
        if (wfb_cubic(-1.0, nrm, ar) == -1) negative_control++;
        if (wfb_coherence(95.0, 0.1, cc) == -1) negative_control++;
        double z[3] = {0.0, 0.0, 0.0};
        wfb_cubic(1.7, nrm, ar);
        if (wfb_glint(14, nrm, ar, z, 1.0, 0.0, 1.5, 550.0, g) == -1) negative_control++;
        for (int i = 6; i < 14; i++) ar[i] *= 1.05;
        double dd2[3] = {0.48, 0.64, 0.6};
        wfb_glint(14, nrm, ar, dd2, 1.0, 0.0, 1.5, 550.0, g);
        if (fabs(g[0] - h_shadow(1.7, dd2)) > 1e-3) negative_control++;
    }
    if (negative_control != 4) fail |= 8;
    if (wfb_selfcheck() != 0) fail |= 16;
    double y1[12] = {0.0}, y2[12] = {0.0}, y3[12] = {0.0}, xa[6] = {0.1, 0.3, -0.5, 0.2, -0.4, 0.6}, xb[6] = {1.2, -0.9, 0.4, -1.1, 0.8, -0.3};
    int k1 = wfb_port(xa, 6, y1, 12), k2 = wfb_port(xa, 6, y2, 12), k3 = wfb_port(xb, 6, y3, 12);
    if (k1 != 12 || k2 != 12 || k3 != 12 || memcmp(y1, y2, sizeof y1) != 0 || memcmp(y1, y3, sizeof y1) == 0) fail |= 32;
    printf("c92-13-wulff-facet-fresnel-gloss-coherence: Cauchy facet shadow vs convex hull=%.1e (front-back %.1e) | "
           "mean glint = A*Rbar/4 over 80000 Fibonacci sun directions rel %.1e | Rbar Simpson=%.1e, coated facets vs 2x2=%.1e, "
           "Brewster R_p=%.0e | Fisher CDF vs quadrature=%.1e | 17 captures: isotropic law (0 params) under-predicts the "
           "coplanar fraction in %d/17 (mean F15 res %+.3f, median res %+.1f deg); 1-param Fisher (fit median, predict F15) "
           "under-predicts %d/17, rms %.3f: FAILS; exact 2-param mixture decomposition exists for %d/17 (%.0e), infeasible: %s; "
           "grape w=%.3f kappa=%.1f | negative_control=%d/4 %s\n",
           e_hull, e_fb, e_mc, e_hemi, e_airy, brewster, e_fish, iso_neg, iso_f15, iso_med, under, sqrt(rms1), solved, e_inv,
           miss_id == 12 ? "pepper" : (miss_id < 0 ? "none" : "other"), wg, kg, negative_control, fail ? "FAIL" : "PASS");
    return fail ? 1 : 0;
}
