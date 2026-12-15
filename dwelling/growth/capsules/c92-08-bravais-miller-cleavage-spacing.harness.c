/* Harness for c92-08 Bravais/Miller cleavage law.  Independent oracles: an explicit Cartesian basis
 * with reciprocal vectors from cross products (a* = b x c / V ...) against the metric-tensor route;
 * Weiss zone axes checked as Cartesian perpendiculars; centring absences against the phase sum
 * |sum_t exp(2 pi i h.t)| over the centring translations; Tasker polarity against a fine scan of
 * cut positions; textbook m-3m form multiplicities; and a cleavage scorecard on seven minerals
 * with observed cleavages (halite, galena, periclase {100}; fluorite, diamond {111}; sphalerite
 * {110}; graphite {0001}): 7 minerals in 5 structure types, chosen with the rule in view (in-sample),
 * plus a 1e-4 coordinate-jitter robustness test.  The 17 macro captures contain no crystals, so this
 * law has no bench. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int brv_metric(const double *cell6, double *g9, double *gs9, double *vol);
double brv_dspacing(const double *gs9, int h, int k, int l);
double brv_angle(const double *m9, const int *u3, const int *v3);
void brv_zone(const int *h1, const int *h2, int *uvw);
int brv_absent(int centring, int h, int k, int l);
int brv_multiplicity(int h, int k, int l);
int brv_layers(int nat, const double *xyz, const int *spec, const double *q, int h, int k, int l, int *mult, int *polar);
int brv_cleave(const double *cell6, int centring, int nat, const double *xyz, const int *spec, const double *q,
               int maxidx, int mode, int *best, double *deff);
int brv_selfcheck(void);
int brv_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846
static uint64_t h_state = 0x08B4A7A15EEDull;
static double h_unif(void)
{
    uint64_t z = (h_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    z ^= z >> 31;
    return (double)(z >> 11) * (1.0 / 9007199254740992.0);
}
static double h_max(double a, double b) { return a > b ? a : b; }
static void h_cross(const double *a, const double *b, double *c)
{
    c[0] = a[1] * b[2] - a[2] * b[1];
    c[1] = a[2] * b[0] - a[0] * b[2];
    c[2] = a[0] * b[1] - a[1] * b[0];
}
static double h_dot(const double *a, const double *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static int h_ri(int lo, int hi) { return lo + (int)((hi - lo + 1) * h_unif()); }

/* fcc translations, used to expand basis motifs into conventional cells */
static const double h_fcc[4][3] = {{0, 0, 0}, {0, .5, .5}, {.5, 0, .5}, {.5, .5, 0}};
static int h_fill(double *xyz, int *sp, double *q, int at, const double *motif, int s, double c)
{
    for (int i = 0; i < 4; i++) {
        for (int j = 0; j < 3; j++) xyz[3 * at + j] = h_fcc[i][j] + motif[j];
        sp[at] = s;
        q[at] = c;
        at++;
    }
    return at;
}
static int h_family(const int *b, int a0, int a1, int a2)
{
    int u[3] = {abs(b[0]), abs(b[1]), abs(b[2])}, w[3] = {a0, a1, a2};
    for (int i = 0; i < 3; i++)
        for (int j = i + 1; j < 3; j++) {
            if (u[j] > u[i]) { int t = u[i]; u[i] = u[j]; u[j] = t; }
            if (w[j] > w[i]) { int t = w[i]; w[i] = w[j]; w[j] = t; }
        }
    return u[0] == w[0] && u[1] == w[1] && u[2] == w[2];
}

int main(void)
{
    int fail = 0, negative_control = 0;
    double e_d = 0.0, e_ang = 0.0, e_vol = 0.0, e_dual = 0.0, e_zone = 0.0, e_dir = 0.0;
    for (int it = 0; it < 3000; it++) {
        double cell[6] = {2.0 + 8.0 * h_unif(), 2.0 + 8.0 * h_unif(), 2.0 + 8.0 * h_unif(),
                          60.0 + 60.0 * h_unif(), 60.0 + 60.0 * h_unif(), 60.0 + 60.0 * h_unif()};
        double g[9] = {0.0}, gs[9] = {0.0}, vol = 0.0;
        if (brv_metric(cell, g, gs, &vol)) continue;
        double ca = cos(cell[3] * H_PI / 180), cb = cos(cell[4] * H_PI / 180), cg = cos(cell[5] * H_PI / 180), sg = sin(cell[5] * H_PI / 180);
        double A[3] = {cell[0], 0, 0}, B[3] = {cell[1] * cg, cell[1] * sg, 0};
        double cy = (ca - cb * cg) / sg, C[3] = {cell[2] * cb, cell[2] * cy, cell[2] * sqrt(1.0 - cb * cb - cy * cy)};
        double bc[3], ca3[3], ab[3];
        h_cross(B, C, bc);
        h_cross(C, A, ca3);
        h_cross(A, B, ab);
        double V = h_dot(A, bc), as[3], bs[3], cs[3];
        for (int j = 0; j < 3; j++) { as[j] = bc[j] / V; bs[j] = ca3[j] / V; cs[j] = ab[j] / V; }
        e_vol = h_max(e_vol, fabs(V - vol) / V);
        const double *dir[3] = {A, B, C}, *rec[3] = {as, bs, cs};
        for (int i = 0; i < 3; i++)
            for (int j = 0; j < 3; j++) e_dual = h_max(e_dual, fabs(h_dot(dir[i], rec[j]) - (i == j)));
        int h1[3] = {h_ri(-4, 4), h_ri(-4, 4), h_ri(-4, 4)}, h2[3] = {h_ri(-4, 4), h_ri(-4, 4), h_ri(-4, 4)}, z[3] = {0, 0, 0};
        if (!(h1[0] || h1[1] || h1[2]) || !(h2[0] || h2[1] || h2[2])) continue;
        double g1[3], g2[3];
        for (int j = 0; j < 3; j++) {
            g1[j] = h1[0] * as[j] + h1[1] * bs[j] + h1[2] * cs[j];
            g2[j] = h2[0] * as[j] + h2[1] * bs[j] + h2[2] * cs[j];
        }
        double d1 = 1.0 / sqrt(h_dot(g1, g1));
        e_d = h_max(e_d, fabs(brv_dspacing(gs, h1[0], h1[1], h1[2]) - d1) / d1);
        double cang = h_dot(g1, g2) / sqrt(h_dot(g1, g1) * h_dot(g2, g2));
        e_ang = h_max(e_ang, fabs(cos(brv_angle(gs, h1, h2)) - cang));
        brv_zone(h1, h2, z);
        if (z[0] || z[1] || z[2]) {
            double r[3];
            for (int j = 0; j < 3; j++) r[j] = z[0] * A[j] + z[1] * B[j] + z[2] * C[j];
            double nr = sqrt(h_dot(r, r));
            e_zone = h_max(e_zone, (fabs(h_dot(r, g1)) / sqrt(h_dot(g1, g1)) + fabs(h_dot(r, g2)) / sqrt(h_dot(g2, g2))) / nr);
            if (h1[0] * z[0] + h1[1] * z[1] + h1[2] * z[2] != 0 || h2[0] * z[0] + h2[1] * z[1] + h2[2] * z[2] != 0) fail |= 1;
            int u2[3] = {h_ri(-3, 3), h_ri(-3, 3), h_ri(-3, 3)};
            if (u2[0] || u2[1] || u2[2]) {
                double r2[3];
                for (int j = 0; j < 3; j++) r2[j] = u2[0] * A[j] + u2[1] * B[j] + u2[2] * C[j];
                e_dir = h_max(e_dir, fabs(cos(brv_angle(g, z, u2)) - h_dot(r, r2) / (nr * sqrt(h_dot(r2, r2)))));
            }
        }
    }
    if (e_d > 1e-12 || e_ang > 1e-12 || e_vol > 1e-13 || e_dual > 1e-13 || e_zone > 1e-12 || e_dir > 1e-12) fail |= 2;

    /* exact cubic interfacial angles and m-3m multiplicities */
    double cub[6] = {4.0, 4.0, 4.0, 90, 90, 90}, g[9] = {0.0}, gs[9] = {0.0}, vol = 0.0;
    brv_metric(cub, g, gs, &vol);
    int p100[3] = {1, 0, 0}, p110[3] = {1, 1, 0}, p101[3] = {1, 0, 1}, p111[3] = {1, 1, 1}, p11m[3] = {1, 1, -1};
    double e_cub = fabs(brv_angle(gs, p100, p111) - acos(1.0 / sqrt(3.0))) + fabs(brv_angle(gs, p111, p11m) - acos(1.0 / 3.0)) +
                   fabs(brv_angle(gs, p100, p110) - 0.25 * H_PI) + fabs(brv_angle(gs, p110, p101) - H_PI / 3.0);
    static const int h_forms[9][4] = {{1, 0, 0, 6}, {1, 1, 0, 12}, {1, 1, 1, 8}, {2, 1, 0, 24}, {2, 1, 1, 24},
                                      {2, 2, 1, 24}, {3, 1, 0, 24}, {3, 2, 0, 24}, {3, 2, 1, 48}};
    int mult_ok = 0;
    for (int f = 0; f < 9; f++) mult_ok += brv_multiplicity(h_forms[f][0], h_forms[f][1], h_forms[f][2]) == h_forms[f][3];
    if (e_cub > 1e-13 || mult_ok != 9) fail |= 4;

    /* centring absences against the phase sum over centring translations */
    static const double h_tr[7][3][3] = {{{0}}, {{.5, .5, .5}}, {{0, .5, .5}, {.5, 0, .5}, {.5, .5, 0}}, {{.5, .5, 0}},
                                         {{0, .5, .5}}, {{.5, 0, .5}}, {{2. / 3, 1. / 3, 1. / 3}, {1. / 3, 2. / 3, 2. / 3}}};
    static const int h_nt[7] = {0, 1, 3, 1, 1, 1, 2};
    int mism = 0, checked = 0;
    for (int c = 0; c < 7; c++)
        for (int h = -5; h <= 5; h++)
            for (int k = -5; k <= 5; k++)
                for (int l = -5; l <= 5; l++) {
                    double re = 1.0, im = 0.0;
                    for (int t = 0; t < h_nt[c]; t++) {
                        double ph = 2.0 * H_PI * (h * h_tr[c][t][0] + k * h_tr[c][t][1] + l * h_tr[c][t][2]);
                        re += cos(ph);
                        im += sin(ph);
                    }
                    mism += (hypot(re, im) < 1e-9) != brv_absent(c, h, k, l);
                    checked++;
                }
    if (mism) fail |= 8;

    /* minerals: conventional-cell bases with formal charges */
    double xyz[3 * 16] = {0.0}, q[16] = {0.0};
    int sp[16] = {0}, best[3] = {0, 0, 0}, plain_ok = 0, law_ok = 0, polar_scan_mism = 0, plain_types = 0, law_types = 0;
    double de = 0.0;
    /* {a (Angstrom), structure kind, rock-salt formal charge}: halite NaCl, galena PbS, periclase MgO,
     * fluorite CaF2, sphalerite ZnS, diamond C, graphite C */
    static const double h_min[7][3] = {{5.640, 0, 1}, {5.936, 0, 2}, {4.212, 0, 2}, {5.463, 1, 0},
                                       {5.409, 2, 0}, {3.567, 3, 0}, {2.464, 4, 0}};
    static const int h_obs[7][3] = {{1, 0, 0}, {1, 0, 0}, {1, 0, 0}, {1, 1, 1}, {1, 1, 0}, {1, 1, 1}, {0, 0, 1}};
    for (int mnr = 0; mnr < 7; mnr++) {
        int kind = (int)h_min[mnr][1], nat = 0, cen = 2;
        double a = h_min[mnr][0], cell[6] = {a, a, a, 90, 90, 90}, z0[3] = {0, 0, 0};
        double half[3] = {.5, 0, 0}, quarter[3] = {.25, .25, .25}, tq[3] = {.75, .75, .75};
        if (kind == 0) { /* rock salt: cation at fcc, anion at fcc + (1/2,0,0) */
            nat = h_fill(xyz, sp, q, nat, z0, 0, h_min[mnr][2]);
            nat = h_fill(xyz, sp, q, nat, half, 1, -h_min[mnr][2]);
        } else if (kind == 1) { /* fluorite */
            nat = h_fill(xyz, sp, q, nat, z0, 0, 2.0);
            nat = h_fill(xyz, sp, q, nat, quarter, 1, -1.0);
            nat = h_fill(xyz, sp, q, nat, tq, 1, -1.0);
        } else if (kind == 2) { /* zincblende */
            nat = h_fill(xyz, sp, q, nat, z0, 0, 2.0);
            nat = h_fill(xyz, sp, q, nat, quarter, 1, -2.0);
        } else if (kind == 3) { /* diamond */
            nat = h_fill(xyz, sp, q, nat, z0, 0, 0.0);
            nat = h_fill(xyz, sp, q, nat, quarter, 0, 0.0);
        } else { /* graphite, P6_3/mmc, a = 2.464, c = 6.711 */
            double gx[12] = {0, 0, .25, 0, 0, .75, 1. / 3, 2. / 3, .25, 2. / 3, 1. / 3, .75};
            memcpy(xyz, gx, sizeof gx);
            for (int i = 0; i < 4; i++) { sp[i] = 0; q[i] = 0.0; }
            nat = 4;
            cen = 0;
            cell[2] = 6.711;
            cell[5] = 120.0;
        }
        if (brv_cleave(cell, cen, nat, xyz, sp, q, 3, 0, best, &de)) fail |= 16;
        int pk = h_family(best, h_obs[mnr][0], h_obs[mnr][1], h_obs[mnr][2]) && (kind != 4 || (best[0] == 0 && best[1] == 0));
        if (brv_cleave(cell, cen, nat, xyz, sp, q, 3, 1, best, &de)) fail |= 16;
        int lk = h_family(best, h_obs[mnr][0], h_obs[mnr][1], h_obs[mnr][2]) && (kind != 4 || (best[0] == 0 && best[1] == 0));
        plain_ok += pk;
        law_ok += lk;
        if (mnr >= 2) { plain_types += pk; law_types += lk; } /* rock salt counted once (periclase) */
        /* polarity against a fine scan of cut positions, for all planes up to index 2 */
        for (int h = 0; h <= 2; h++)
            for (int k = -2; k <= 2; k++)
                for (int l = -2; l <= 2; l++) {
                    if (!(h || k || l)) continue;
                    int mlt = 0, pol = 0;
                    if (brv_layers(nat, xyz, sp, q, h, k, l, &mlt, &pol)) { fail |= 32; continue; }
                    double mind = 1e300;
                    for (int s = 0; s < 997; s++) {
                        double cut = (s + 0.5) / 997.0, dip = 0.0;
                        for (int j = 0; j < nat; j++) {
                            double t = h * xyz[3 * j] + k * xyz[3 * j + 1] + l * xyz[3 * j + 2] - cut;
                            dip += q[j] * (t - floor(t));
                        }
                        if (fabs(dip) < mind) mind = fabs(dip);
                    }
                    polar_scan_mism += (mind > 1e-9) != pol;
                }
    }
    if (law_ok != 7 || polar_scan_mism) fail |= 64;
    /* robustness: coordinates jittered by up to 1e-4 (CIF precision) keep every prediction */
    int jit_ok = 0, jit_n = 0;
    for (int trial = 0; trial < 20; trial++)
        for (int kind = 0; kind < 3; kind++) {
            double cell[6] = {kind == 0 ? 5.64 : (kind == 1 ? 5.463 : 5.409), 0, 0, 90, 90, 90}, z0[3] = {0, 0, 0};
            cell[1] = cell[2] = cell[0];
            double half[3] = {.5, 0, 0}, quarter[3] = {.25, .25, .25}, tq[3] = {.75, .75, .75};
            int nat = 0;
            nat = h_fill(xyz, sp, q, nat, z0, 0, kind == 0 ? 1.0 : 2.0);
            if (kind == 0) nat = h_fill(xyz, sp, q, nat, half, 1, -1.0);
            if (kind == 1) { nat = h_fill(xyz, sp, q, nat, quarter, 1, -1.0); nat = h_fill(xyz, sp, q, nat, tq, 1, -1.0); }
            if (kind == 2) nat = h_fill(xyz, sp, q, nat, quarter, 1, -2.0);
            for (int i = 0; i < 3 * nat; i++) xyz[i] += 2e-4 * (h_unif() - 0.5);
            int want[3][3] = {{1, 0, 0}, {1, 1, 1}, {1, 1, 0}};
            jit_n++;
            if (brv_cleave(cell, 2, nat, xyz, sp, q, 3, 1, best, &de) == 0 && h_family(best, want[kind][0], want[kind][1], want[kind][2])) jit_ok++;
        }
    if (jit_ok != jit_n) fail |= 1024;

    /* negative_control: a non-lattice cell, a (000) plane, and a charged basis are refused by the
     * layer analysis and by the cleavage search itself. */
    {
        double badcell[6] = {3, 3, 3, 30, 30, 120}, gg[9], gg2[9], vv = 0.0, qx[2] = {1.0, 0.0}, xx[6] = {0, 0, 0, .5, .5, .5};
        int ss[2] = {0, 1}, mm = 0, pp = 0;
        if (brv_metric(badcell, gg, gg2, &vv) == -1) negative_control++;
        if (brv_layers(2, xx, ss, qx, 0, 0, 0, &mm, &pp) == -1) negative_control++;
        if (brv_layers(2, xx, ss, qx, 1, 0, 0, &mm, &pp) == -1) negative_control++;
        double cc6[6] = {4.0, 4.0, 4.0, 90.0, 90.0, 90.0}, de2 = 0.0;
        int bb[3] = {0, 0, 0};
        if (brv_cleave(cc6, 0, 2, xx, ss, qx, 3, 1, bb, &de2) == -1) negative_control++;
    }
    if (negative_control != 4) fail |= 128;
    if (brv_selfcheck() != 0) fail |= 256;
    double y1[10] = {0.0}, y2[10] = {0.0}, y3[10] = {0.0}, xa[10] = {0.1, 0.2, 0.3, -0.2, 0.1, 0.4, 1.0, -0.5, 0.7, 0.3};
    double xb[10] = {-1, 1, 0, 0.5, -0.5, 0, 2, 2, -2, -1};
    int k1 = brv_port(xa, 10, y1, 10), k2 = brv_port(xa, 10, y2, 10), k3 = brv_port(xb, 10, y3, 10);
    if (k1 != 10 || k2 != 10 || k3 != 10 || memcmp(y1, y2, sizeof y1) != 0 || memcmp(y1, y3, sizeof y1) == 0) fail |= 512;
    printf("c92-08-bravais-miller-cleavage-spacing: triclinic metric vs cross-product basis: d=%.1e angle=%.1e V=%.1e "
           "a_i.a*_j=%.1e zone-perp=%.1e dir-angle=%.1e | cubic angles=%.1e multiplicities %d/9 | absences vs phase sum "
           "%d mismatches/%d | polarity vs cut scan %d mismatches | cleavage of 7 minerals in 5 structure types (in-sample): "
           "lattice-only BFDH %d/7 minerals = %d/5 types, non-polar law %d/7 = %d/5 types; jittered 1e-4: %d/%d kept | "
           "negative_control=%d/4 %s\n",
           e_d, e_ang, e_vol, e_dual, e_zone, e_dir, e_cub, mult_ok, mism, checked, polar_scan_mism, plain_ok, plain_types,
           law_ok, law_types, jit_ok, jit_n, negative_control, fail ? "FAIL" : "PASS");
    return fail ? 1 : 0;
}
