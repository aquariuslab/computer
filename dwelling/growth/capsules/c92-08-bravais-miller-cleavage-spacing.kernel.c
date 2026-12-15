/* c92-08 Bravais/Miller lattice geometry and the non-polar cleavage law.
 * Metric G and reciprocal metric G* = G^-1 give d_hkl = 1/sqrt(h G* h) and interplanar angles;
 * zone axes are integer cross products.  Centring absences, m-3m multiplicities, and the layer
 * analysis of a plane through an atomic basis: finest species-preserving repeat d/m and Tasker
 * polarity.  Cleavage law: the widest effective spacing d/m among non-polar primitive planes.
 * Pure C11, no I/O, no heap; every file-scope name carries brv_/BRV_. */
#ifndef BRV_KERNEL_C
#define BRV_KERNEL_C

#include <math.h>
#include <string.h>

#define BRV_PI 3.14159265358979323846
#define BRV_MAXAT 64
#define BRV_NOUT 10
#define BRV_TOL 2e-3 /* levels closer than this fraction of a period are one level (CIF-precision jitter) */

/* cell6 = {a, b, c, alpha, beta, gamma} (degrees).  g9 = G, gs9 = G*, *vol = sqrt(det G).
 * Returns 0, or -1 when the cell is not a lattice (metric not positive definite). */
int brv_metric(const double *cell6, double *g9, double *gs9, double *vol)
{
    if (!cell6 || !g9 || !gs9 || !vol) return -1;
    memset(g9, 0, 9 * sizeof(double));
    memset(gs9, 0, 9 * sizeof(double));
    *vol = 0.0;
    for (int i = 0; i < 3; i++)
        if (!(cell6[i] > 0.0) || !(cell6[3 + i] > 0.0 && cell6[3 + i] < 180.0)) return -1;
    double ca = cos(cell6[3] * BRV_PI / 180.0), cb = cos(cell6[4] * BRV_PI / 180.0), cg = cos(cell6[5] * BRV_PI / 180.0);
    double a = cell6[0], b = cell6[1], c = cell6[2];
    double q = 1.0 - ca * ca - cb * cb - cg * cg + 2.0 * ca * cb * cg;
    if (!(q > 1e-12)) return -1;
    double g[9] = {a * a, a * b * cg, a * c * cb, a * b * cg, b * b, b * c * ca, a * c * cb, b * c * ca, c * c};
    double det = g[0] * (g[4] * g[8] - g[5] * g[7]) - g[1] * (g[3] * g[8] - g[5] * g[6]) + g[2] * (g[3] * g[7] - g[4] * g[6]);
    memcpy(g9, g, sizeof g);
    gs9[0] = (g[4] * g[8] - g[5] * g[7]) / det;
    gs9[1] = (g[2] * g[7] - g[1] * g[8]) / det;
    gs9[2] = (g[1] * g[5] - g[2] * g[4]) / det;
    gs9[3] = gs9[1];
    gs9[4] = (g[0] * g[8] - g[2] * g[6]) / det;
    gs9[5] = (g[2] * g[3] - g[0] * g[5]) / det;
    gs9[6] = gs9[2];
    gs9[7] = gs9[5];
    gs9[8] = (g[0] * g[4] - g[1] * g[3]) / det;
    *vol = sqrt(det);
    return 0;
}

static double brv_quad(const double *m9, const double *u, const double *v)
{
    double s = 0.0;
    for (int i = 0; i < 3; i++)
        for (int j = 0; j < 3; j++) s += u[i] * m9[3 * i + j] * v[j];
    return s;
}

/* Plane spacing d_hkl; 0 for (000). */
double brv_dspacing(const double *gs9, int h, int k, int l)
{
    double u[3] = {(double)h, (double)k, (double)l};
    double s = gs9 ? brv_quad(gs9, u, u) : 0.0;
    return s > 0.0 ? 1.0 / sqrt(s) : 0.0;
}

/* Angle (rad) between plane normals (metric gs9) or between directions (metric g9). */
double brv_angle(const double *m9, const int *u3, const int *v3)
{
    double u[3] = {(double)u3[0], (double)u3[1], (double)u3[2]}, v[3] = {(double)v3[0], (double)v3[1], (double)v3[2]};
    double c = brv_quad(m9, u, v) / sqrt(brv_quad(m9, u, u) * brv_quad(m9, v, v));
    return acos(c > 1.0 ? 1.0 : (c < -1.0 ? -1.0 : c));
}

/* Zone axis [uvw] = h1 x h2 (Weiss zone law: both planes contain it). */
void brv_zone(const int *h1, const int *h2, int *uvw)
{
    uvw[0] = h1[1] * h2[2] - h1[2] * h2[1];
    uvw[1] = h1[2] * h2[0] - h1[0] * h2[2];
    uvw[2] = h1[0] * h2[1] - h1[1] * h2[0];
}

/* Systematic absence for lattice centring 0 P, 1 I, 2 F, 3 C, 4 A, 5 B, 6 R (hexagonal obverse). */
int brv_absent(int centring, int h, int k, int l)
{
    switch (centring) {
    case 1: return ((h + k + l) & 1) != 0;
    case 2: return !(((h & 1) == (k & 1)) && ((k & 1) == (l & 1)));
    case 3: return ((h + k) & 1) != 0;
    case 4: return ((k + l) & 1) != 0;
    case 5: return ((h + l) & 1) != 0;
    case 6: return ((((-h + k + l) % 3) + 3) % 3) != 0;
    default: return 0;
    }
}

/* Number of distinct planes in the m-3m form {hkl} (signed permutations). */
int brv_multiplicity(int h, int k, int l)
{
    static const int brv_perm[6][3] = {{0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0}};
    int v[3] = {h, k, l}, seen[48][3] = {{0}}, ns = 0;
    for (int p = 0; p < 6; p++)
        for (int s = 0; s < 8; s++) {
            int w[3] = {0, 0, 0}, dup = 0;
            for (int i = 0; i < 3; i++) w[i] = ((s >> i) & 1 ? -1 : 1) * v[brv_perm[p][i]];
            for (int q = 0; q < ns && !dup; q++) dup = (seen[q][0] == w[0] && seen[q][1] == w[1] && seen[q][2] == w[2]);
            if (!dup) {
                memcpy(seen[ns], w, sizeof w);
                ns++;
            }
        }
    return ns;
}

static int brv_iabs(int v) { return v < 0 ? -v : v; }
static double brv_frac(double x) { return x - floor(x); }
static double brv_cdist(double a, double b)
{
    double d = brv_frac(a - b);
    return d < 0.5 ? d : 1.0 - d;
}

/* Layer analysis of plane (hkl) through a basis of nat atoms (fractional xyz, species, formal
 * charge).  *mult = finest species-preserving repeat m along the normal (effective spacing d/m);
 * *polar = 1 if no cut between atomic levels gives a zero-dipole repeat unit (Tasker type III).
 * Returns 0, or -1 for invalid input or a charged cell. */
int brv_layers(int nat, const double *xyz, const int *spec, const double *q, int h, int k, int l, int *mult, int *polar)
{
    if (!xyz || !spec || !q || !mult || !polar || nat < 1 || nat > BRV_MAXAT || (h == 0 && k == 0 && l == 0)) return -1;
    *mult = 1;
    *polar = 0;
    double t[BRV_MAXAT] = {0.0}, qs = 0.0, qa = 0.0;
    for (int j = 0; j < nat; j++) {
        t[j] = brv_frac(h * xyz[3 * j] + k * xyz[3 * j + 1] + l * xyz[3 * j + 2]);
        qs += q[j];
        qa += fabs(q[j]);
    }
    if (fabs(qs) > 1e-9 * (1.0 + qa)) return -1;
    for (int m = 12; m >= 2; m--) {
        int ok = 1;
        for (int j = 0; j < nat && ok; j++) {
            int n1 = 0, n2 = 0;
            for (int i = 0; i < nat; i++) {
                if (spec[i] != spec[j]) continue;
                n1 += brv_cdist(t[j], t[i]) < BRV_TOL;
                n2 += brv_cdist(t[j] + 1.0 / m, t[i]) < BRV_TOL;
            }
            ok = n1 == n2;
        }
        if (ok) {
            *mult = m;
            break;
        }
    }
    if (qa == 0.0) return 0;
    int zero = 0;
    for (int j = 0; j < nat && !zero; j++) {
        double nxt = 2.0;
        for (int i = 0; i < nat; i++) {
            double d = brv_frac(t[i] - t[j]);
            if (d > BRV_TOL && d < nxt) nxt = d;
        }
        double cut = brv_frac(t[j] + (nxt < 2.0 ? 0.5 * nxt : 0.5)), dip = 0.0;
        for (int i = 0; i < nat; i++) dip += q[i] * brv_frac(t[i] - cut);
        zero = fabs(dip) < 1e-2 * qa;
    }
    *polar = !zero;
    return 0;
}

/* Cleavage prediction over primitive planes with indices |.| <= maxidx.  mode 0: plain BFDH with
 * lattice-centring absences only (d / smallest non-absent multiple); mode 1: basis-aware d/m with
 * polar planes excluded.  best = {h, k, l}, *deff = its effective spacing.  Returns 0, or -1 for
 * invalid input or when no qualifying plane exists. */
int brv_cleave(const double *cell6, int centring, int nat, const double *xyz, const int *spec, const double *q,
               int maxidx, int mode, int *best, double *deff)
{
    double g[9] = {0.0}, gs[9] = {0.0}, vol = 0.0;
    if (!best || !deff || maxidx < 1 || maxidx > 6 || brv_metric(cell6, g, gs, &vol)) return -1;
    best[0] = best[1] = best[2] = 0;
    *deff = 0.0;
    for (int h = 0; h <= maxidx; h++)
        for (int k = -maxidx; k <= maxidx; k++)
            for (int l = -maxidx; l <= maxidx; l++) {
                if ((h == 0 && k < 0) || (h == 0 && k == 0 && l <= 0)) continue;
                int a = h, b = k < 0 ? -k : k, c = l < 0 ? -l : l;
                while (b) { int r = a % b; a = b; b = r; }
                while (c) { int r = a % c; a = c; c = r; }
                if (a != 1) continue;
                double d = brv_dspacing(gs, h, k, l), e = 0.0;
                if (mode == 0) {
                    int n = 1;
                    while (n < 12 && brv_absent(centring, n * h, n * k, n * l)) n++;
                    e = d / n;
                } else {
                    int m = 1, pol = 0;
                    if (brv_layers(nat, xyz, spec, q, h, k, l, &m, &pol)) return -1;
                    if (pol) continue;
                    e = d / m;
                }
                if (e > *deff + 1e-12) {
                    *deff = e;
                    best[0] = h;
                    best[1] = k;
                    best[2] = l;
                }
            }
    return *deff > 0.0 ? 0 : -1; /* -1: no non-polar plane up to maxidx */
}

int brv_selfcheck(void)
{
    int bad = 0;
    double cell[6] = {5.64, 5.64, 5.64, 90.0, 90.0, 90.0}, g[9] = {0.0}, gs[9] = {0.0}, vol = 0.0;
    if (brv_metric(cell, g, gs, &vol) || fabs(brv_dspacing(gs, 1, 1, 1) - 5.64 / sqrt(3.0)) > 1e-13) bad |= 1;
    int p100[3] = {1, 0, 0}, p111[3] = {1, 1, 1}, p11m[3] = {1, 1, -1};
    if (fabs(brv_angle(gs, p100, p111) - acos(1.0 / sqrt(3.0))) > 1e-13 || fabs(brv_angle(gs, p111, p11m) - acos(1.0 / 3.0)) > 1e-13) bad |= 2;
    if (brv_multiplicity(1, 1, 1) != 8 || brv_multiplicity(1, 1, 0) != 12 || brv_multiplicity(3, 2, 1) != 48) bad |= 4;
    if (!brv_absent(2, 1, 0, 0) || brv_absent(2, 1, 1, 1) || !brv_absent(1, 1, 0, 0) || brv_absent(6, 1, 0, 4)) bad |= 8;
    double xyz[24] = {0, 0, 0, 0, .5, .5, .5, 0, .5, .5, .5, 0, .5, 0, 0, 0, .5, 0, 0, 0, .5, .5, .5, .5};
    int sp[8] = {0, 0, 0, 0, 1, 1, 1, 1}, best[3] = {0, 0, 0};
    double qq[8] = {1, 1, 1, 1, -1, -1, -1, -1}, de = 0.0;
    if (brv_cleave(cell, 2, 8, xyz, sp, qq, 3, 0, best, &de) || brv_iabs(best[0]) * brv_iabs(best[1]) * brv_iabs(best[2]) != 1) bad |= 16;
    if (brv_cleave(cell, 2, 8, xyz, sp, qq, 3, 1, best, &de) || brv_iabs(best[0]) + brv_iabs(best[1]) + brv_iabs(best[2]) != 1 || fabs(de - 2.82) > 1e-12) bad |= 32;
    return bad;
}

/* x[0] -> a (2..10), x[1..2] -> b/a, c/a (0.5..3), x[3..5] -> angles (70..110 deg), x[6..8] ->
 * hkl in -4..4, x[9] -> centring.  y = {V, d_hkl, effective d, absent, angle to (001), |a*|,
 * |b*|, |c*|, V* V, m-3m multiplicity}. */
int brv_port(const double *x, int n, double *y, int m)
{
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[10] = {0.0}, o[BRV_NOUT] = {0.0}, g[9] = {0.0}, gs[9] = {0.0}, vol = 0.0;
    for (int i = 0; i < 10 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
    double a = 2.0 + 8.0 / (1.0 + exp(-v[0]));
    double cell[6] = {a, a * (0.5 + 2.5 / (1.0 + exp(-v[1]))), a * (0.5 + 2.5 / (1.0 + exp(-v[2]))), 0.0, 0.0, 0.0};
    for (int i = 0; i < 3; i++) cell[3 + i] = 70.0 + 40.0 / (1.0 + exp(-v[3 + i]));
    int hkl[3] = {0, 0, 0};
    for (int i = 0; i < 3; i++) hkl[i] = (int)lround(8.0 / (1.0 + exp(-v[6 + i])) - 4.0);
    if (!hkl[0] && !hkl[1] && !hkl[2]) hkl[2] = 1;
    int cen = (int)floor(7.0 / (1.0 + exp(-v[9])));
    if (cen > 6) cen = 6;
    if (brv_metric(cell, g, gs, &vol)) return -2;
    int nn = 1, z[3] = {0, 0, 1};
    while (nn < 12 && brv_absent(cen, nn * hkl[0], nn * hkl[1], nn * hkl[2])) nn++;
    o[0] = vol;
    o[1] = brv_dspacing(gs, hkl[0], hkl[1], hkl[2]);
    o[2] = o[1] / nn;
    o[3] = brv_absent(cen, hkl[0], hkl[1], hkl[2]);
    o[4] = brv_angle(gs, hkl, z);
    o[5] = sqrt(gs[0]);
    o[6] = sqrt(gs[4]);
    o[7] = sqrt(gs[8]);
    double det = gs[0] * (gs[4] * gs[8] - gs[5] * gs[7]) - gs[1] * (gs[3] * gs[8] - gs[5] * gs[6]) + gs[2] * (gs[3] * gs[7] - gs[4] * gs[6]);
    o[8] = sqrt(det) * vol;
    o[9] = brv_multiplicity(brv_iabs(hkl[0]), brv_iabs(hkl[1]), brv_iabs(hkl[2]));
    if (fabs(o[8] - 1.0) > 1e-12 || !(o[1] > 0.0)) return -2;
    int k = m < BRV_NOUT ? m : BRV_NOUT;
    memcpy(y, o, sizeof(double) * (size_t)k);
    return k;
}

#endif /* BRV_KERNEL_C */
