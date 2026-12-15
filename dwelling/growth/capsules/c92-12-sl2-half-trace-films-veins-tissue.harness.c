/* Harness for c92-12 SL(2) half-trace bridge.  Independent oracles: complex Abeles matrices
 * (C99 complex, harness only) for lossless multilayers and for a frustrated-TIR gap, which must
 * equal a leaky-vein segment with r = kappa/eta', g = kappa eta'; RK4 shooting on the cable
 * equations for uniform and Murray-tapered leaky veins (radii a0 2^(-k/3)); the hydraulic power
 * balance P0 Q0 = int (r Q^2 + g P^2) dx; Kubelka's hyperbolic closed form and adding formula for
 * tissue; direct matrix powers against Chebyshev; and the half-trace classes against sign(alpha beta). */
#include <complex.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

int sl2_segment(double alpha, double beta, double len, double *t4);
void sl2_mul(const double *a4, const double *b4, double *c4);
int sl2_power(const double *t4, int nper, double *p4);
int sl2_classify(const double *t4, double tol);
int sl2_map(int domain, const double *phys, double *ab);
int sl2_film_rt(const double *m4, double eta0, double etas, double *rt);
int sl2_vein_kin(const double *m4, double *kin);
int sl2_tissue_rta(const double *m4, double *rta);
int sl2_selfcheck(void);
int sl2_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846
static uint64_t h_state = 0x12512F11A5EEDull;
static double h_unif(void)
{
    uint64_t z = (h_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    z ^= z >> 31;
    return (double)(z >> 11) * (1.0 / 9007199254740992.0);
}
static double h_max(double a, double b) { return a > b ? a : b; }

/* complex Abeles characteristic matrix of one layer (back -> front), complex cos(theta_j) */
static void h_abeles(double n, double n0, double th0, double d, double lam, int pol, double complex *b)
{
    double complex s = n0 * sin(th0) / n, ct = csqrt(1.0 - s * s);
    if (cimag(ct) < 0.0) ct = -ct;
    double complex dl = 2.0 * H_PI * n * ct * d / lam, eta = pol ? n / ct : n * ct;
    b[0] = ccos(dl);
    b[1] = I * csin(dl) / eta;
    b[2] = I * eta * csin(dl);
    b[3] = ccos(dl);
}
static void h_cmul(const double complex *a, const double complex *b, double complex *c)
{
    double complex p = a[0] * b[0] + a[1] * b[2], q = a[0] * b[1] + a[1] * b[3], r = a[2] * b[0] + a[3] * b[2], s = a[2] * b[1] + a[3] * b[3];
    c[0] = p; c[1] = q; c[2] = r; c[3] = s;
}
static double h_eta(double n, double n0, double th0, int pol)
{
    double s = n0 * sin(th0) / n, c = sqrt(1.0 - s * s);
    return pol ? n / c : n * c;
}
/* RK4 shooting on dP/dx = -r(x) Q, dQ/dx = -g P from the sealed tip back to the inlet */
static double h_vein_rk4(int nseg, const double *r, double g, double seglen, int steps)
{
    double p = 1.0, q = 0.0, h = -seglen / steps;
    for (int s = nseg - 1; s >= 0; s--)
        for (int k = 0; k < steps; k++) {
            double k1p = -r[s] * q, k1q = -g * p;
            double k2p = -r[s] * (q + 0.5 * h * k1q), k2q = -g * (p + 0.5 * h * k1p);
            double k3p = -r[s] * (q + 0.5 * h * k2q), k3q = -g * (p + 0.5 * h * k2p);
            double k4p = -r[s] * (q + h * k3q), k4q = -g * (p + h * k3p);
            p += h / 6.0 * (k1p + 2.0 * k2p + 2.0 * k3p + k4p);
            q += h / 6.0 * (k1q + 2.0 * k2q + 2.0 * k3q + k4q);
        }
    return q / p;
}

int main(void)
{
    int fail = 0, negative_control = 0, cls_bad = 0, cls_n = 0, central_n = 0;
    double e_film = 0.0, e_tir = 0.0, e_ftir = 0.0, e_vein = 0.0, e_murray = 0.0, e_pow = 0.0, e_km = 0.0, e_add = 0.0;
    double e_cheb = 0.0, e_semi = 0.0;
    double ab[2] = {0.0, 0.0}, t[4] = {0.0}, w[4] = {0.0}, rt[2] = {0.0, 0.0}, rta[3] = {0.0, 0.0, 0.0};
    /* lossless multilayers: SL(2) real form against complex Abeles */
    for (int it = 0; it < 600; it++) {
        int nl = 1 + (int)(6.0 * h_unif()), pol = it & 1;
        double th = 1.2 * h_unif(), lam = 380.0 + 500.0 * h_unif(), ns = 1.0 + h_unif();
        double complex B[4] = {1.0, 0.0, 0.0, 1.0}, L[4];
        double M[4] = {1.0, 0.0, 0.0, 1.0};
        for (int j = 0; j < nl; j++) {
            double nj = 1.2 + 1.2 * h_unif(), dj = 20.0 + 300.0 * h_unif(), phys[5] = {nj, 1.0, th, lam, (double)pol};
            h_abeles(nj, 1.0, th, dj, lam, pol, L);
            h_cmul(B, L, B);
            if (sl2_map(0, phys, ab) || sl2_segment(ab[0], ab[1], dj, t)) { fail |= 1; continue; }
            sl2_mul(M, t, M);
        }
        double e0 = h_eta(1.0, 1.0, th, pol), es = h_eta(ns, 1.0, th, pol);
        double complex num = e0 * B[0] + e0 * es * B[1] - B[2] - es * B[3], den = e0 * B[0] + e0 * es * B[1] + B[2] + es * B[3];
        if (sl2_film_rt(M, e0, es, rt)) { fail |= 1; continue; }
        e_film = h_max(e_film, fabs(rt[0] - pow(cabs(num / den), 2.0)) + fabs(rt[1] - 4.0 * e0 * es / pow(cabs(den), 2.0)));
    }
    /* frustrated-TIR gap = leaky vein: r = kappa/eta', g = kappa eta' */
    for (int it = 0; it < 400; it++) {
        int pol = it & 1;
        double n0 = 1.45 + 0.3 * h_unif(), crit = asin(1.0 / n0), th = crit + (0.5 * H_PI - crit) * (0.05 + 0.9 * h_unif());
        double d = 30.0 + 400.0 * h_unif(), lam = 400.0 + 400.0 * h_unif();
        double complex B[4];
        h_abeles(1.0, n0, th, d, lam, pol, B);
        /* signed eta' = -i eta: +sq for s (the vein read inlet -> tip), -1/sq for p (the same vein read tip -> inlet) */
        double sq = sqrt(n0 * n0 * sin(th) * sin(th) - 1.0), kap = 2.0 * H_PI * sq / lam, etap = pol ? -1.0 / sq : sq;
        sl2_segment(kap / etap, kap * etap, d, t);
        /* real form M = D^-1 B D with D = diag(1, i): M12 = i B12, M21 = -i B21 */
        double re[4] = {creal(B[0]), creal(I * B[1]), creal(-I * B[2]), creal(B[3])};
        double sc = 1.0;
        for (int i = 0; i < 4; i++) sc = h_max(sc, fabs(re[i]));
        for (int i = 0; i < 4; i++) e_tir = h_max(e_tir, fabs(re[i] - t[i]) / sc);
        double e0 = h_eta(n0, n0, th, pol);
        double complex num = e0 * B[0] + e0 * e0 * B[1] - B[2] - e0 * B[3], den = e0 * B[0] + e0 * e0 * B[1] + B[2] + e0 * B[3];
        sl2_film_rt(t, e0, e0, rt);
        e_ftir = h_max(e_ftir, fabs(rt[1] - 4.0 * e0 * e0 / pow(cabs(den), 2.0)) + fabs(rt[0] - pow(cabs(num / den), 2.0)));
    }
    /* leaky veins: uniform and Murray-tapered, against RK4; hydraulic power balance */
    for (int it = 0; it < 60; it++) {
        int nseg = 1 + (int)(6.0 * h_unif());
        double a0 = 1.5 + h_unif(), mu = 0.01 + 0.04 * h_unif(), g = 0.01 + 0.2 * h_unif(), seglen = 0.2 + 0.4 * h_unif(), r[16] = {0.0};
        double M[4] = {1.0, 0.0, 0.0, 1.0}, kin = 0.0;
        for (int s = 0; s < nseg; s++) {
            double vein[3] = {a0 * pow(2.0, -s / 3.0), mu, g};
            sl2_map(1, vein, ab);
            r[s] = ab[0];
            sl2_segment(ab[0], ab[1], seglen, t);
            sl2_mul(t, M, M);
        }
        sl2_vein_kin(M, &kin);
        double ref = h_vein_rk4(nseg, r, g, seglen, 400);
        e_murray = h_max(e_murray, fabs(kin - ref) / ref);
        if (nseg == 1) e_vein = h_max(e_vein, fabs(kin - sqrt(g / r[0]) * tanh(sqrt(r[0] * g) * seglen)) / kin);
        /* power: P0 = 1, Q0 = kin; profile from sub-segment matrices; Simpson per segment */
        double st[2] = {1.0, kin}, diss = 0.0;
        for (int s = 0; s < nseg; s++) {
            int ns = 200;
            double hh = seglen / ns, acc = 0.0;
            for (int k = 0; k <= ns; k++) {
                sl2_segment(r[s], g, k * hh, t);
                double p = t[0] * st[0] + t[1] * st[1], q = t[2] * st[0] + t[3] * st[1];
                acc += (k == 0 || k == ns ? 1.0 : (k & 1 ? 4.0 : 2.0)) * (r[s] * q * q + g * p * p);
            }
            diss += acc * hh / 3.0;
            sl2_segment(r[s], g, seglen, t);
            double p = t[0] * st[0] + t[1] * st[1], q = t[2] * st[0] + t[3] * st[1];
            st[0] = p;
            st[1] = q;
        }
        e_pow = h_max(e_pow, fabs(diss - kin) / kin + fabs(st[1]) / kin);
    }
    /* tissue: Kubelka's closed form and the adding formula against SL(2) readouts */
    for (int it = 0; it < 3000; it++) {
        double K1 = 2.0 * h_unif(), S1 = 0.05 + 3.0 * h_unif(), K2 = 2.0 * h_unif(), S2 = 0.05 + 3.0 * h_unif(), d1 = 0.1 + 2.0 * h_unif(), d2 = 0.1 + 2.0 * h_unif();
        double lay[2][2] = {{0.0, 0.0}, {0.0, 0.0}}, t1[4], t2[4];
        double km[2][2] = {{K1, S1}, {K2, S2}}, dd[2] = {d1, d2};
        for (int q = 0; q < 2; q++) {
            double a = 1.0 + km[q][0] / km[q][1], b = sqrt(a * a - 1.0), x = b * km[q][1] * dd[q];
            double den = (b > 0.0) ? a * sinh(x) + b * cosh(x) : 1.0;
            lay[q][0] = b > 0.0 ? sinh(x) / den : km[q][1] * dd[q] / (1.0 + km[q][1] * dd[q]);
            lay[q][1] = b > 0.0 ? b / den : 1.0 / (1.0 + km[q][1] * dd[q]);
        }
        sl2_map(2, km[0], ab);
        sl2_segment(ab[0], ab[1], d1, t1);
        sl2_map(2, km[1], ab);
        sl2_segment(ab[0], ab[1], d2, t2);
        /* attenuating transfer matrices carry modes e^(+-omega d); readouts are exact to eps |M|^2 */
        double s1 = 1.0, s2 = 1.0;
        sl2_tissue_rta(t1, rta);
        for (int i = 0; i < 4; i++) s1 = h_max(s1, fabs(t1[i]));
        e_km = h_max(e_km, (fabs(rta[0] - lay[0][0]) + fabs(rta[1] - lay[0][1])) / (s1 * s1));
        sl2_mul(t2, t1, w);
        sl2_tissue_rta(w, rta);
        for (int i = 0; i < 4; i++) s2 = h_max(s2, fabs(w[i]));
        double dn = 1.0 - lay[0][0] * lay[1][0];
        e_add = h_max(e_add, (fabs(rta[0] - (lay[0][0] + lay[0][1] * lay[0][1] * lay[1][0] / dn)) + fabs(rta[1] - lay[0][1] * lay[1][1] / dn)) / (s2 * s2));
        if (rta[2] < -1e-14) fail |= 2;
    }
    /* Chebyshev powers, semigroup, and half-trace classes */
    for (int it = 0; it < 4000; it++) {
        double al = 4.0 * h_unif() - 2.0, be = 4.0 * h_unif() - 2.0, len = 0.1 + 2.0 * h_unif(), p[4] = {0.0, 0.0, 0.0, 0.0}, d[4] = {1.0, 0.0, 0.0, 1.0};
        int nper = 1 + (int)(25.0 * h_unif());
        sl2_segment(al, be, len, t);
        sl2_power(t, nper, p);
        for (int k = 0; k < nper; k++) sl2_mul(d, t, d);
        double sc = 1.0;
        for (int i = 0; i < 4; i++) sc = h_max(sc, fabs(d[i]));
        for (int i = 0; i < 4; i++) e_cheb = h_max(e_cheb, fabs(p[i] - d[i]) / (sc * sc));
        double half[4], whole[4];
        sl2_segment(al, be, 0.37 * len, half);
        sl2_segment(al, be, 0.63 * len, whole);
        sl2_mul(whole, half, w);
        for (int i = 0; i < 4; i++) e_semi = h_max(e_semi, fabs(w[i] - t[i]) / (1.0 + fabs(t[i])));
        int want = al * be < 0.0 ? 0 : (al * be == 0.0 ? 1 : 2);
        cls_bad += sl2_classify(t, 1e-12) != want;
        cls_n++;
    }
    /* half-wave films (delta = j pi) are the central elements +-I: the absentee layers */
    for (int it = 0; it < 120; it++) {
        double nf = 1.2 + 1.2 * h_unif(), lam = 400.0 + 300.0 * h_unif(), phys[5] = {nf, 1.0, 0.0, lam, (double)(it & 1)}, z[4] = {0.0};
        int j = 1 + it % 3;
        sl2_map(0, phys, ab);
        sl2_segment(ab[0], ab[1], j * lam / (2.0 * nf), z);
        cls_bad += sl2_classify(z, 1e-12) != 3 || fabs(z[0] - (j & 1 ? -1.0 : 1.0)) > 1e-12;
        cls_n++;
        central_n++;
    }
    for (int it = 0; it < 50; it++) {
        double al = 3.0 * h_unif() + 0.1, z[4] = {0.0};
        sl2_segment(al, 0.0, 1.0 + h_unif(), z);
        cls_bad += sl2_classify(z, 0.0) != 1;
        sl2_segment(0.0, al, 1.0 + h_unif(), z);
        cls_bad += sl2_classify(z, 0.0) != 1;
        cls_n += 2;
    }
    if (e_film > 1e-12 || e_tir > 1e-12 || e_ftir > 1e-12 || e_vein > 1e-13 || e_murray > 1e-10 || e_pow > 1e-9 || e_km > 1e-12 ||
        e_add > 1e-14 || e_cheb > 1e-13 || e_semi > 1e-13 || cls_bad)
        fail |= 4;

    /* negative_control: a non-unimodular matrix is refused by all three readouts, a negative length
     * is refused, and the swapped dictionary r = kappa eta', g = kappa/eta' misses the TIR gap. */
    {
        double bogus[4] = {1.0, 0.4, 0.3, 1.0}, kin = 0.0;
        if (sl2_film_rt(bogus, 1.0, 1.5, rt) == -1 && sl2_vein_kin(bogus, &kin) == -1 && sl2_tissue_rta(bogus, rta) == -1) negative_control++;
        if (sl2_segment(1.0, 1.0, -0.5, t) == -1) negative_control++;
        double complex B[4];
        double n0 = 1.5, th = 1.0, sq = sqrt(n0 * n0 * sin(th) * sin(th) - 1.0), kap = 2.0 * H_PI * sq / 550.0;
        h_abeles(1.0, n0, th, 200.0, 550.0, 0, B);
        sl2_segment(kap * sq, kap / sq, 200.0, t);
        if (fabs(creal(I * B[1]) - t[1]) + fabs(creal(-I * B[2]) - t[2]) > 1e-3) negative_control++;
    }
    if (negative_control != 3) fail |= 8;
    if (sl2_selfcheck() != 0) fail |= 16;
    double y1[12] = {0.0}, y2[12] = {0.0}, y3[12] = {0.0}, xa[7] = {0.2, 0.4, -0.3, 0.1, 0.5, -0.2, 0.3};
    double xb[7] = {-1.0, 1.2, 0.8, -0.6, -1.4, 0.9, -0.7};
    int k1 = sl2_port(xa, 7, y1, 12), k2 = sl2_port(xa, 7, y2, 12), k3 = sl2_port(xb, 7, y3, 12);
    if (k1 != 12 || k2 != 12 || k3 != 12 || memcmp(y1, y2, sizeof y1) != 0 || memcmp(y1, y3, sizeof y1) == 0) fail |= 32;
    printf("c92-12-sl2-half-trace-films-veins-tissue: film vs complex Abeles=%.1e | frustrated-TIR gap = leaky vein "
           "(r=kappa/eta', g=kappa*eta'; transfer matrices, p read tip-to-inlet) matrix=%.1e R,T=%.1e | vein K_in vs tanh=%.1e, "
           "Murray-tapered vs RK4=%.1e, power balance=%.1e | tissue vs Kubelka=%.1e, adding=%.1e (per |M|^2) | chebyshev=%.1e "
           "semigroup=%.1e | classes %d/%d match: sign(alpha*beta) for elliptic/parabolic/hyperbolic, central +-I for %d "
           "half-wave films | negative_control=%d/3 %s\n",
           e_film, e_tir, e_ftir, e_vein, e_murray, e_pow, e_km, e_add, e_cheb, e_semi, cls_n - cls_bad, cls_n, central_n,
           negative_control, fail ? "FAIL" : "PASS");
    return fail ? 1 : 0;
}
