/* Harness for c92-05 Kubelka-Munk adding-doubling.  Independent oracles: RK4 shooting on the
 * two-flux ODE, adding-doubling from the infinitesimal generator, the star-product semigroup
 * L(d1) (+) L(d2) = L(d1+d2), associativity, and Simpson quadrature of the opacity closure.
 * Bench numbers: www.danybittel.ch (Dany Bittel), CC BY 4.0. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

int kmk_layer(double kd, double sd, double *rta);
int kmk_add(const double *l1, const double *l2, double *out);
double kmk_over(double r, double t, double rg);
double kmk_rinf(double k_over_s);
double kmk_fkm(double rinf);
int kmk_invert(double r, double t, double *out);
int kmk_double(double kd, double sd, int levels, double *rta);
int kmk_alpha_closure(double amed, double lo, double hi, int mode, double *out3);
int kmk_selfcheck(void);
int kmk_port(const double *x, int n, double *y, int m);

static uint64_t h_state = 0x9205C0FFEE5EEDull;
static double h_unif(void)
{
    uint64_t z = (h_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    z ^= z >> 31;
    return (double)(z >> 11) * (1.0 / 9007199254740992.0);
}

/* RK4 shooting: integrate from x = d (I = 1, J = 0) up to x = 0 with unit K, S scaled by d. */
static void h_rk4(double kd, double sd, int steps, double *r, double *t)
{
    double i = 1.0, j = 0.0, hh = -1.0 / steps;
    for (int s = 0; s < steps; s++) {
        double k1i = -(kd + sd) * i + sd * j, k1j = (kd + sd) * j - sd * i;
        double i2 = i + 0.5 * hh * k1i, j2 = j + 0.5 * hh * k1j;
        double k2i = -(kd + sd) * i2 + sd * j2, k2j = (kd + sd) * j2 - sd * i2;
        double i3 = i + 0.5 * hh * k2i, j3 = j + 0.5 * hh * k2j;
        double k3i = -(kd + sd) * i3 + sd * j3, k3j = (kd + sd) * j3 - sd * i3;
        double i4 = i + hh * k3i, j4 = j + hh * k3j;
        double k4i = -(kd + sd) * i4 + sd * j4, k4j = (kd + sd) * j4 - sd * i4;
        i += hh / 6.0 * (k1i + 2.0 * k2i + 2.0 * k3i + k4i);
        j += hh / 6.0 * (k1j + 2.0 * k2j + 2.0 * k3j + k4j);
    }
    *r = j / i;
    *t = 1.0 / i;
}

static void h_lay(double kd, double sd, double *l)
{
    double rta[3] = {0.0, 0.0, 0.0};
    kmk_layer(kd, sd, rta);
    l[0] = rta[0];
    l[1] = rta[0];
    l[2] = rta[1];
}

static double h_max(double a, double b) { return a > b ? a : b; }

/* empirical/empirical_macro_moments.json: medianAlpha, translucentFraction (0.08<=a<=0.65);
 * bench/EMPIRICAL-BENCH.json: mean_opacity.  17 captures, www.danybittel.ch (Dany Bittel), CC BY 4.0. */
static const double h_bench[17][3] = {
    {0.902, 0.040, 0.875}, {0.110, 0.796, 0.120}, {0.129, 0.820, 0.172}, {0.114, 0.832, 0.132},
    {0.282, 0.885, 0.341}, {0.090, 0.610, 0.107}, {0.173, 0.940, 0.214}, {0.098, 0.654, 0.141},
    {0.071, 0.358, 0.080}, {0.063, 0.174, 0.070}, {0.129, 0.897, 0.133}, {0.380, 0.767, 0.457},
    {0.157, 0.856, 0.192}, {0.059, 0.085, 0.064}, {0.169, 0.991, 0.179}, {0.349, 0.886, 0.398},
    {0.749, 0.322, 0.736}};

int main(void)
{
    int fail = 0, negative_control = 0;
    double e_rk4 = 0.0, e_gen = 0.0, e_semi = 0.0, e_assoc = 0.0, e_ainv = 0.0, e_inv = 0.0, e_rta = 0.0;
    double e_cons = 0.0, e_fkm = 0.0, e_quad = 0.0;
    double rta[3] = {0.0, 0.0, 0.0}, rr[3] = {0.0, 0.0, 0.0}, inv[4] = {0.0, 0.0, 0.0, 0.0};
    for (int it = 0; it < 300; it++) {
        double kd = 4.0 * h_unif(), sd = exp(log(0.01) + h_unif() * log(1000.0));
        double r = 0.0, t = 0.0;
        kmk_layer(kd, sd, rta);
        h_rk4(kd, sd, 4096, &r, &t);
        e_rk4 = h_max(e_rk4, fabs(r - rta[0]) + fabs(t - rta[1]));
        kmk_double(kd, sd, 22, rr);
        e_gen = h_max(e_gen, fabs(rr[0] - rta[0]) + fabs(rr[1] - rta[1]));
    }
    for (int it = 0; it < 20000; it++) {
        double ks = 3.0 * h_unif(), d1 = 0.01 + 6.0 * h_unif(), d2 = 0.01 + 6.0 * h_unif();
        double l1[3] = {0.0, 0.0, 0.0}, l2[3] = {0.0, 0.0, 0.0}, l12[3] = {0.0, 0.0, 0.0};
        h_lay(ks * d1, d1, l1);
        h_lay(ks * d2, d2, l2);
        h_lay(ks * (d1 + d2), d1 + d2, l12);
        double s[3] = {0.0, 0.0, 0.0};
        kmk_add(l1, l2, s);
        e_semi = h_max(e_semi, fabs(s[0] - l12[0]) + fabs(s[1] - l12[1]) + fabs(s[2] - l12[2]));
        kmk_layer(ks * d1, d1, rta);
        e_rta = h_max(e_rta, fabs(rta[0] + rta[1] + rta[2] - 1.0));
        if (rta[2] < 0.0) fail |= 1;
        double a = (1.0 + rta[0] * rta[0] - rta[1] * rta[1]) / (2.0 * rta[0]);
        e_ainv = h_max(e_ainv, fabs(a - (1.0 + ks)));
        if (kmk_invert(rta[0], rta[1], inv) != 0) fail |= 2;
        e_inv = h_max(e_inv, fabs(inv[3] - d1) / d1 + fabs(inv[2] - ks * d1) / (1e-3 + ks * d1));
        e_fkm = h_max(e_fkm, fabs(kmk_fkm(kmk_rinf(ks)) - ks));
        /* three different materials: (L1 + L2) + L3 == L1 + (L2 + L3) */
        double m1[3] = {0.0, 0.0, 0.0}, m2[3] = {0.0, 0.0, 0.0}, m3[3] = {0.0, 0.0, 0.0};
        double p[3] = {0.0, 0.0, 0.0}, q[3] = {0.0, 0.0, 0.0}, u[3] = {0.0, 0.0, 0.0}, w[3] = {0.0, 0.0, 0.0};
        h_lay(2.0 * h_unif(), 3.0 * h_unif(), m1);
        h_lay(2.0 * h_unif(), 3.0 * h_unif(), m2);
        h_lay(2.0 * h_unif(), 3.0 * h_unif(), m3);
        kmk_add(m1, m2, p);
        kmk_add(p, m3, q);
        kmk_add(m2, m3, u);
        kmk_add(m1, u, w);
        e_assoc = h_max(e_assoc, fabs(q[0] - w[0]) + fabs(q[1] - w[1]) + fabs(q[2] - w[2]));
        /* conservative stacks conserve flux from both faces */
        h_lay(0.0, 3.0 * h_unif(), m1);
        h_lay(0.0, 3.0 * h_unif(), m2);
        kmk_add(m1, m2, p);
        e_cons = h_max(e_cons, fabs(p[0] + p[2] - 1.0) + fabs(p[1] + p[2] - 1.0));
    }
    if (e_rk4 > 1e-9 || e_gen > 1e-8 || e_semi > 1e-13 || e_assoc > 1e-14 || e_ainv > 1e-9 ||
        e_inv > 1e-8 || e_rta > 2e-15 || e_cons > 1e-14 || e_fkm > 1e-12) fail |= 4;

    /* negative_control: unphysical inputs are refused, and a corrupted adding rule that drops the
     * multiple-reflection series 1/(1 - R1 R2) breaks the semigroup and is caught. */
    if (kmk_invert(0.6, 0.5, inv) == -1) negative_control++;
    if (kmk_layer(-0.1, 1.0, rta) == -1) negative_control++;
    if (kmk_invert(0.2, 0.0, inv) == -1) negative_control++;
    {
        double l1[3] = {0.0, 0.0, 0.0}, l12[3] = {0.0, 0.0, 0.0};
        h_lay(0.4, 1.0, l1);
        h_lay(0.8, 2.0, l12);
        double naive_r = l1[0] + l1[2] * l1[2] * l1[0];
        if (fabs(naive_r - l12[0]) > 1e-3) negative_control++;
    }
    if (negative_control != 4) fail |= 8;
    if (kmk_selfcheck() != 0) fail |= 16;

    double y1[12] = {0.0}, y2[12] = {0.0}, y3[12] = {0.0};
    double xa[3] = {0.3, -0.7, 1.1}, xb[3] = {-1.4, 2.2, -0.3};
    int k1 = kmk_port(xa, 3, y1, 12), k2 = kmk_port(xa, 3, y2, 12), k3 = kmk_port(xb, 3, y3, 12);
    if (k1 != 12 || k2 != 12 || k3 != 12 || memcmp(y1, y2, sizeof y1) != 0 || memcmp(y1, y3, sizeof y1) == 0) fail |= 32;

    /* Bench: fit the closure mean depth to each capture's median opacity, predict the translucent
     * fraction and the mean opacity, for the two-flux law (mode 0) and for Beer-Lambert (mode 1). */
    double res[2][2] = {{0.0, 0.0}, {0.0, 0.0}};
    for (int s = 0; s < 17; s++) {
        for (int mode = 0; mode < 2; mode++) {
            double c[3] = {0.0, 0.0, 0.0};
            if (kmk_alpha_closure(h_bench[s][0], 0.08, 0.65, mode, c) != 0) fail |= 64;
            res[mode][0] += fabs(c[1] - h_bench[s][1]) / 17.0;
            res[mode][1] += fabs(c[2] - h_bench[s][2]) / 17.0;
            /* Simpson oracle for the mean opacity: integral of alpha(mu s) e^-s ds on [0, 60] */
            int ns = 96000;
            double hs = 60.0 / ns, acc = 0.0;
            for (int q = 0; q <= ns; q++) {
                double tau = c[0] * q * hs;
                double al = mode ? -expm1(-tau) : tau / (1.0 + tau);
                acc += (q == 0 || q == ns ? 1.0 : (q & 1 ? 4.0 : 2.0)) * al * exp(-q * hs);
            }
            e_quad = h_max(e_quad, fabs(acc * hs / 3.0 - c[2]));
        }
    }
    if (e_quad > 1e-9) fail |= 128;
    /* closure dependence: the same fit-1/predict test under two other one-parameter depth laws,
     * half-normal and gamma(2), fitted to the same median (closed-form CDFs) */
    double alt[2][2] = {{0.0, 0.0}, {0.0, 0.0}};
    for (int s = 0; s < 17; s++)
        for (int mode = 0; mode < 2; mode++) {
            double am = h_bench[s][0];
            double tm = mode ? -log1p(-am) : am / (1.0 - am), tl = mode ? -log1p(-0.08) : 0.08 / 0.92, th = mode ? -log1p(-0.65) : 0.65 / 0.35;
            double sg = tm / 0.6744897501960817, th2 = tm / 1.6783469900166608;
            double fhn = erf(th / (sg * sqrt(2.0))) - erf(tl / (sg * sqrt(2.0)));
            double fg2 = exp(-tl / th2) * (1.0 + tl / th2) - exp(-th / th2) * (1.0 + th / th2);
            alt[0][mode] += fabs(fhn - h_bench[s][1]) / 17.0;
            alt[1][mode] += fabs(fg2 - h_bench[s][1]) / 17.0;
        }
    /* zero-parameter baselines: leave-one-out mean translucent fraction; mean opacity = median opacity */
    double base_tr = 0.0, base_op = 0.0, sum_tr = 0.0;
    for (int s = 0; s < 17; s++) sum_tr += h_bench[s][1];
    for (int s = 0; s < 17; s++) {
        base_tr += fabs((sum_tr - h_bench[s][1]) / 16.0 - h_bench[s][1]) / 17.0;
        base_op += fabs(h_bench[s][0] - h_bench[s][2]) / 17.0;
    }

    printf("c92-05-kubelka-munk-adding-doubling: rk4=%.1e gen_dbl=%.1e semigroup=%.1e assoc=%.1e "
           "a_inv=%.1e invert=%.1e R+T+A=%.1e cons=%.1e F(Rinf)=%.1e | bench17 fit median-opacity, predict: "
           "transl.frac |res| KM=%.3f Beer=%.3f under the exponential closure (half-normal %.3f/%.3f, gamma(2) %.3f/%.3f; "
           "LOO-mean baseline %.3f), mean-opacity |res| KM=%.3f Beer=%.3f (mean=median baseline %.4f) (closure quad %.1e) "
           "negative_control=%d/4 %s\n",
           e_rk4, e_gen, e_semi, e_assoc, e_ainv, e_inv, e_rta, e_cons, e_fkm, res[0][0], res[1][0], alt[0][0], alt[0][1],
           alt[1][0], alt[1][1], base_tr, res[0][1], res[1][1], base_op, e_quad, negative_control, fail ? "FAIL" : "PASS");
    return fail ? 1 : 0;
}
