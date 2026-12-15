/* Harness for c92-09 Wulff equilibrium crystal.  Independent oracles: the exact piecewise closed
 * form of the cubic {100}+{111} family with t = sqrt(3) gamma111/gamma100 (cube, truncated cube,
 * truncated octahedron, octahedron), derived by hand from corner and vertex pyramids; the second
 * moments of a box (a^2/3) and of an octahedron (t^2/10); Minkowski's first inequality probed by
 * random support perturbations (the Wulff ratio sum gamma A / V^(2/3) is never beaten); and the
 * algebraic identities (closure, Euler, virial, fan volume) on random asymmetric facet sets. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

int wlf_shape(int nf, const double *nrm, const double *gam, double *area, double *out);
int wlf_cubic26(double *nrm);
int wlf_selfcheck(void);
int wlf_port(const double *x, int n, double *y, int m);

static uint64_t h_state = 0x09B5F7A15EEDull;
static double h_unif(void)
{
    uint64_t z = (h_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    z ^= z >> 31;
    return (double)(z >> 11) * (1.0 / 9007199254740992.0);
}
static double h_max(double a, double b) { return a > b ? a : b; }

/* closed form for gamma100 = 1, octahedral planes x+y+z = t: {V, A100 total, A111 total} */
static void h_cubic(double t, double *v)
{
    double s3 = sqrt(3.0);
    if (t >= 3.0) { v[0] = 8.0; v[1] = 24.0; v[2] = 0.0; }
    else if (t >= 2.0) { double u = 3.0 - t; v[0] = 8.0 - 4.0 / 3.0 * u * u * u; v[1] = 24.0 - 12.0 * u * u; v[2] = 4.0 * s3 * u * u; }
    else if (t >= 1.0) { v[0] = 4.0 / 3.0 * t * t * t - 4.0 * pow(t - 1.0, 3.0); v[1] = 12.0 * (t - 1.0) * (t - 1.0); v[2] = 4.0 * s3 * (t * t - 3.0 * (t - 1.0) * (t - 1.0)); }
    else { v[0] = 4.0 / 3.0 * t * t * t; v[1] = 0.0; v[2] = 4.0 * s3 * t * t; }
}

int main(void)
{
    int fail = 0, negative_control = 0, nfam = 0, vio = 0, probes = 0, euler_bad = 0, shapes = 0;
    double n26[78] = {0.0}, g[32] = {0.0}, a[32] = {0.0}, o[12] = {0.0}, e_cf = 0.0, e_thr = 0.0, e_box = 0.0, e_oct = 0.0;
    double e_cl = 0.0, e_vir = 0.0, e_fan = 0.0, e_scale = 0.0, margin = 1e300;
    int nf = wlf_cubic26(n26);
    /* cubic family through all four regimes, {110} kept out of the way */
    for (int k = 0; k <= 400; k++) {
        double t = 0.6 + 2.9 * k / 400.0, cf[3] = {0.0, 0.0, 0.0};
        for (int i = 0; i < nf; i++) g[i] = i < 6 ? 1.0 : (i < 18 ? 50.0 : t / sqrt(3.0));
        if (wlf_shape(nf, n26, g, a, o)) { fail |= 1; continue; }
        double a100 = 0.0, a111 = 0.0;
        for (int i = 0; i < 6; i++) a100 += a[i];
        for (int i = 18; i < 26; i++) a111 += a[i];
        h_cubic(t, cf);
        e_cf = h_max(e_cf, fabs(o[0] - cf[0]) + fabs(a100 - cf[1]) + fabs(a111 - cf[2]));
        if ((t >= 3.0 && a111 != 0.0) || (t <= 1.0 && a100 != 0.0) || (t < 2.999 && a111 <= 0.0) || (t > 1.001 && a100 <= 0.0)) e_thr += 1.0;
        nfam++;
        if (t <= 1.0) e_oct = h_max(e_oct, fabs(o[6] - t / sqrt(10.0)) + fabs(o[8] - t / sqrt(10.0)));
    }
    /* boxes: second moments a^2/3 */
    for (int k = 0; k < 50; k++) {
        double ax[3] = {0.2 + 3.0 * h_unif(), 0.2 + 3.0 * h_unif(), 0.2 + 3.0 * h_unif()}, s[3];
        for (int i = 0; i < nf; i++) g[i] = i < 6 ? ax[i / 2] : 100.0;
        wlf_shape(nf, n26, g, a, o);
        for (int i = 0; i < 3; i++) s[i] = ax[i] / sqrt(3.0);
        for (int i = 0; i < 3; i++)
            for (int j = i + 1; j < 3; j++)
                if (s[j] < s[i]) { double tt = s[i]; s[i] = s[j]; s[j] = tt; }
        e_box = h_max(e_box, fabs(o[6] - s[0]) + fabs(o[7] - s[1]) + fabs(o[8] - s[2]));
    }
    /* random asymmetric facet sets: identities, then Wulff minimality under support perturbations */
    for (int it = 0; it < 120; it++) {
        int m = 6 + (int)(18.0 * h_unif());
        double nr[96] = {0.0};
        memcpy(nr, n26, 18 * sizeof(double));
        for (int i = 6; i < m; i++) {
            double v[3] = {h_unif() - 0.5, h_unif() - 0.5, h_unif() - 0.5}, l = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
            for (int d = 0; d < 3; d++) nr[3 * i + d] = v[d] / l;
        }
        for (int i = 0; i < m; i++) g[i] = 0.5 + 1.5 * h_unif();
        if (wlf_shape(m, nr, g, a, o)) { fail |= 2; continue; }
        shapes++;
        double atot = 0.0;
        for (int i = 0; i < m; i++) atot += a[i];
        e_cl = h_max(e_cl, o[5] / atot);
        /* virial: sum gamma A against 3 x the tetrahedral-fan volume built from the vertex positions */
        e_vir = h_max(e_vir, fabs(o[1] - 3.0 * o[0]) / o[1]);
        e_fan = h_max(e_fan, fabs(o[9] - o[0]) / o[0]);
        euler_bad += o[11] != 2.0;
        double rw = o[1] / pow(o[0], 2.0 / 3.0), h2[32] = {0.0}, a2[32] = {0.0}, o2[12] = {0.0};
        for (int i = 0; i < m; i++) h2[i] = 2.0 * g[i];
        wlf_shape(m, nr, h2, a2, o2);
        double es2 = 0.0;
        for (int i = 0; i < m; i++) es2 += g[i] * a2[i];
        e_scale = h_max(e_scale, fabs(es2 / pow(o2[0], 2.0 / 3.0) - rw) / rw);
        for (int p = 0; p < 25; p++) {
            for (int i = 0; i < m; i++) h2[i] = g[i] * (1.0 + 0.4 * (h_unif() - 0.5));
            if (wlf_shape(m, nr, h2, a2, o2)) continue;
            double es = 0.0;
            for (int i = 0; i < m; i++) es += g[i] * a2[i];
            double r = es / pow(o2[0], 2.0 / 3.0);
            probes++;
            if (r < rw * (1.0 - 1e-12)) vio++;
            if ((r - rw) / rw < margin) margin = (r - rw) / rw;
        }
    }
    if (nfam != 401 || e_cf > 1e-11 || e_thr != 0.0 || e_box > 1e-12 || e_oct > 1e-12 || shapes < 100 || e_cl > 1e-12 ||
        e_vir > 1e-12 || e_fan > 1e-12 || euler_bad || e_scale > 1e-12 || vio || probes < 2000)
        fail |= 4;

    /* negative_control: a negative energy, a non-unit normal and an unbounded facet set (all normals
     * in the upper half-space) are refused; the inverted supports h = 1/gamma, a deliberately
     * non-Wulff crystal, lose to the true Wulff shape. */
    {
        for (int i = 0; i < nf; i++) g[i] = i < 6 ? 1.0 : (i < 18 ? 1.3 : 1.25);
        double gg[32] = {0.0}, nn[96] = {0.0};
        memcpy(gg, g, sizeof gg);
        gg[3] = -0.5;
        if (wlf_shape(nf, n26, gg, a, o) == -1) negative_control++;
        memcpy(nn, n26, 78 * sizeof(double));
        nn[0] = 1.2;
        if (wlf_shape(nf, nn, g, a, o) == -1) negative_control++;
        double up[15] = {0, 0, 1, 0.6, 0, 0.8, -0.6, 0, 0.8, 0, 0.6, 0.8, 0, -0.6, 0.8}, gu[5] = {1, 1, 1, 1, 1};
        if (wlf_shape(5, up, gu, a, o) == -1) negative_control++;
        wlf_shape(nf, n26, g, a, o);
        double rw = o[1] / pow(o[0], 2.0 / 3.0), inv[32] = {0.0}, es = 0.0;
        for (int i = 0; i < nf; i++) inv[i] = 1.0 / g[i];
        wlf_shape(nf, n26, inv, a, o);
        for (int i = 0; i < nf; i++) es += g[i] * a[i];
        if (es / pow(o[0], 2.0 / 3.0) > rw * (1.0 + 1e-6)) negative_control++;
    }
    if (negative_control != 4) fail |= 8;
    if (wlf_selfcheck() != 0) fail |= 16;
    double y1[12] = {0.0}, y2[12] = {0.0}, y3[12] = {0.0}, xa[5] = {0.3, -0.2, 0.9, 0.1, -0.4}, xb[5] = {-1.5, 0.4, 2.0, -0.8, 0.6};
    int k1 = wlf_port(xa, 5, y1, 12), k2 = wlf_port(xa, 5, y2, 12), k3 = wlf_port(xb, 5, y3, 12);
    if (k1 != 12 || k2 != 12 || k3 != 12 || memcmp(y1, y2, sizeof y1) != 0 || memcmp(y1, y3, sizeof y1) == 0) fail |= 32;
    printf("c92-09-wulff-equilibrium-crystal-polyhedron: cubic {100}+{111} closed form over 4 regimes (%d shapes)=%.1e, "
           "facet thresholds t=1,3 viol=%.0f, box moments=%.1e, octahedron t/sqrt10=%.1e | %d random crystals: closure=%.1e "
           "virial sumgA=3V(fan)=%.1e pyramid-vs-fan=%.1e euler-bad=%d | Wulff minimality: %d/%d perturbed supports lose (min margin %.1e), "
           "scale equality=%.1e | negative_control=%d/4 %s\n",
           nfam, e_cf, e_thr, e_box, e_oct, shapes, e_cl, e_vir, e_fan, euler_bad, probes - vio, probes, margin, e_scale,
           negative_control, fail ? "FAIL" : "PASS");
    return fail ? 1 : 0;
}
