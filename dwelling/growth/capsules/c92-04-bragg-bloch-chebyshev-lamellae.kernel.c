/* c92-04 Bragg lamellae: Bloch-Chebyshev law of a periodic lossless multilayer.
 * A lossless characteristic matrix has the form M = [[A, iB], [iC, D]] with A, B, C, D real, and
 * that form is closed under products, so the whole algebra runs in real arithmetic with
 * det M = AD + BC = 1.  For N periods, Cayley-Hamilton gives M^N = U_{N-1}(a) M - U_{N-2}(a) I
 * with a = (A + D)/2 the Bloch half-trace (cos K Lambda).  Consequences checked by the harness:
 * R + T = 1; the stack is an exact absentee at the N-1 Bloch phases K Lambda = j pi/N of every
 * pass band; the quarter-wave gap width (4/pi) asin((nH-nL)/(nH+nL)); the Bragg wavelength
 * 2 sum n_j d_j cos(theta_j) always lies inside the first stop band (so it blue-shifts with angle);
 * and the p-polarised gap closes at the internal Brewster angle.
 * Pure C11, no I/O, no heap; every file-scope name carries bml_/BML_. */
#ifndef BML_KERNEL_C
#define BML_KERNEL_C

#include <math.h>
#include <string.h>

#define BML_PI 3.14159265358979323846
#define BML_NOUT 12

/* Tilted admittance and cos(theta_j) in a layer of index n for ambient index n0 at angle th0. */
static int bml_tilt(double n, double n0, double th0, int pol, double *eta, double *ct)
{
    double s = n0 * sin(th0) / n;
    if (!(s * s < 1.0)) return -1;
    *ct = sqrt(1.0 - s * s);
    *eta = pol ? n / *ct : n * *ct;
    return 0;
}

/* m = m1 * m2 for matrices [[A, iB], [iC, D]] stored as {A, B, C, D}; m may alias. */
static void bml_mul(const double *m1, const double *m2, double *m)
{
    double a = m1[0] * m2[0] - m1[1] * m2[2], b = m1[0] * m2[1] + m1[1] * m2[3];
    double c = m1[2] * m2[0] + m1[3] * m2[2], d = m1[3] * m2[3] - m1[2] * m2[1];
    m[0] = a;
    m[1] = b;
    m[2] = c;
    m[3] = d;
}

/* Unit cell (H then L).  prm = {n0, nH, dH, nL, dL, ns}, lengths in nm, pol 0 = s, 1 = p. */
int bml_cell(const double *prm, double lam, double th0, int pol, double *m4)
{
    if (!prm || !m4) return -1;
    m4[0] = 1.0;
    m4[1] = m4[2] = 0.0;
    m4[3] = 1.0;
    if (!(prm[0] > 0.0 && prm[1] > 0.0 && prm[3] > 0.0 && prm[5] > 0.0 && prm[2] >= 0.0 && prm[4] >= 0.0) ||
        !(lam > 0.0) || !(th0 >= 0.0 && th0 < 0.5 * BML_PI) || (pol != 0 && pol != 1))
        return -1;
    for (int j = 0; j < 2; j++) {
        double n = prm[1 + 2 * j], d = prm[2 + 2 * j], eta = 0.0, ct = 0.0;
        if (bml_tilt(n, prm[0], th0, pol, &eta, &ct)) return -1;
        double dl = 2.0 * BML_PI * n * d * ct / lam;
        double l4[4] = {cos(dl), sin(dl) / eta, eta * sin(dl), cos(dl)};
        bml_mul(m4, l4, m4);
    }
    return 0;
}

/* Chebyshev power: p4 = m4^N = U_{N-1}(a) m4 - U_{N-2}(a) I, a = (A + D)/2. */
int bml_power(const double *m4, int nper, double *p4)
{
    if (!m4 || !p4 || nper < 1 || nper > 400) return -1;
    double a = 0.5 * (m4[0] + m4[3]), um = 0.0, u = 1.0;
    for (int k = 1; k < nper; k++) {
        double un = 2.0 * a * u - um;
        um = u;
        u = un;
    }
    p4[0] = u * m4[0] - um;
    p4[1] = u * m4[1];
    p4[2] = u * m4[2];
    p4[3] = u * m4[3] - um;
    return 0;
}

/* R and T of a matrix between admittances eta0 (ambient) and etas (substrate).
 * Refuses (-1) a matrix that is not unimodular to rounding, since |den|^2 - |num|^2 =
 * 4 eta0 etas det makes R + T = 1 equivalent to det = 1.  A deep-gap power keeps its small
 * eigen-direction only to eps |M|^2, so the tolerance scales with the squared entry norm;
 * amplitudes are rescaled before squaring, and entries beyond 1e150 are refused. */
int bml_reflect(const double *m4, double eta0, double etas, double *rt)
{
    if (!m4 || !rt) return -1;
    rt[0] = rt[1] = 0.0;
    if (!(eta0 > 0.0 && etas > 0.0)) return -1;
    double mx = 1.0;
    for (int i = 0; i < 4; i++) {
        if (!isfinite(m4[i]) || fabs(m4[i]) > 1e150) return -1;
        mx = fabs(m4[i]) > mx ? fabs(m4[i]) : mx;
    }
    if (!(fabs(m4[0] * m4[3] + m4[1] * m4[2] - 1.0) <= 1e-9 * mx * mx)) return -1;
    double nr = eta0 * m4[0] - etas * m4[3], ni = eta0 * etas * m4[1] - m4[2];
    double dr = eta0 * m4[0] + etas * m4[3], di = eta0 * etas * m4[1] + m4[2];
    double sc = fabs(dr) > fabs(di) ? fabs(dr) : fabs(di);
    nr /= sc;
    ni /= sc;
    dr /= sc;
    di /= sc;
    double dd = dr * dr + di * di;
    rt[0] = (nr * nr + ni * ni) / dd;
    rt[1] = 4.0 * eta0 * etas / sc / sc / dd;
    return 0;
}

/* N-period stack on the substrate: out = {R, T, half-trace a, det of the unit cell, Re(K Lambda)}.
 * (The power is unimodular through Cayley-Hamilton; its directly formed det carries eps |M|^2.) */
int bml_stack(const double *prm, int nper, double lam, double th0, int pol, double *out)
{
    if (!out) return -1;
    memset(out, 0, 5 * sizeof(double));
    double m[4] = {0.0}, p[4] = {0.0}, e0 = 0.0, es = 0.0, c0 = 0.0, cs = 0.0, rt[2] = {0.0, 0.0};
    if (bml_cell(prm, lam, th0, pol, m) || bml_power(m, nper, p)) return -1;
    if (bml_tilt(prm[0], prm[0], th0, pol, &e0, &c0) || bml_tilt(prm[5], prm[0], th0, pol, &es, &cs)) return -1;
    if (bml_reflect(p, e0, es, rt)) return -1; /* entries beyond 1e150: refused, not guessed */
    double a = 0.5 * (m[0] + m[3]);
    out[0] = rt[0];
    out[1] = rt[1];
    out[2] = a;
    out[3] = m[0] * m[3] + m[1] * m[2];
    out[4] = acos(a > 1.0 ? 1.0 : (a < -1.0 ? -1.0 : a));
    return 0;
}

/* First-order Bragg wavelength 2 (nH dH cos thH + nL dL cos thL); 0 if a layer is evanescent. */
double bml_bragg(const double *prm, double th0)
{
    if (!prm) return 0.0;
    double eh = 0.0, el = 0.0, ch = 0.0, cl = 0.0;
    if (bml_tilt(prm[1], prm[0], th0, 0, &eh, &ch) || bml_tilt(prm[3], prm[0], th0, 0, &el, &cl)) return 0.0;
    return 2.0 * (prm[1] * prm[2] * ch + prm[3] * prm[4] * cl);
}

/* Two-sided Gaussian lobe of the Wyman-Sloan-Shirley analytic CIE 1931 fit. */
static double bml_g(double l, double mu, double s1, double s2)
{
    double t = (l - mu) / (l < mu ? s1 : s2);
    return exp(-0.5 * t * t);
}

/* Unpolarised reflected colour under an equal-energy illuminant, 380..780 nm in 5 nm steps:
 * out4 = {X, Y, Z, hue angle of linear sRGB (rad)}. */
int bml_color(const double *prm, int nper, double th0, double *out4)
{
    if (!out4) return -1;
    memset(out4, 0, 4 * sizeof(double));
    double x = 0.0, y = 0.0, z = 0.0, o[5] = {0.0};
    for (int i = 0; i <= 80; i++) {
        double l = 380.0 + 5.0 * i, r = 0.0;
        for (int pol = 0; pol < 2; pol++) {
            if (bml_stack(prm, nper, l, th0, pol, o)) return -1;
            r += 0.5 * o[0];
        }
        x += r * (1.056 * bml_g(l, 599.8, 37.9, 31.0) + 0.362 * bml_g(l, 442.0, 16.0, 26.7) - 0.065 * bml_g(l, 501.1, 20.4, 26.2));
        y += r * (0.821 * bml_g(l, 568.8, 46.9, 40.5) + 0.286 * bml_g(l, 530.9, 16.3, 31.1));
        z += r * (1.217 * bml_g(l, 437.0, 11.8, 36.0) + 0.681 * bml_g(l, 459.0, 26.0, 13.8));
    }
    double rr = 3.2406 * x - 1.5372 * y - 0.4986 * z, gg = -0.9689 * x + 1.8758 * y + 0.0415 * z;
    double bb = 0.0557 * x - 0.2040 * y + 1.0570 * z;
    out4[0] = 5.0 * x;
    out4[1] = 5.0 * y;
    out4[2] = 5.0 * z;
    out4[3] = atan2(sqrt(3.0) * (gg - bb), 2.0 * rr - gg - bb);
    return 0;
}

int bml_selfcheck(void)
{
    int bad = 0;
    double prm[6] = {1.0, 1.56, 550.0 / (4.0 * 1.56), 1.0, 550.0 / 4.0, 1.56}, o[5] = {0.0}, o2[5] = {0.0};
    for (int nper = 1; nper <= 12; nper += 11) {
        bml_stack(prm, nper, 550.0, 0.0, 0, o);
        double q = 1.56 * pow(1.56, 2.0 * nper);
        if (fabs(o[0] - pow((1.0 - q) / (1.0 + q), 2.0)) > 1e-12 || fabs(o[0] + o[1] - 1.0) > 1e-12) bad |= 1;
    }
    double m[4] = {0.0}, p[4] = {0.0}, d[4] = {1.0, 0.0, 0.0, 1.0};
    bml_cell(prm, 610.0, 0.4, 1, m);
    bml_power(m, 7, p);
    for (int k = 0; k < 7; k++) bml_mul(d, m, d);
    for (int i = 0; i < 4; i++)
        if (fabs(p[i] - d[i]) > 1e-11) bad |= 2;
    double nh = 1.56, nl = 1.0, sb = nh * nl / sqrt(nh * nh + nl * nl);
    bml_stack(prm, 3, 500.0, asin(sb), 1, o);
    bml_stack(prm, 3, 500.0, 0.3, 0, o2);
    double eh = 0.0, ch = 0.0, el = 0.0, cl = 0.0;
    bml_tilt(nh, 1.0, asin(sb), 1, &eh, &ch);
    bml_tilt(nl, 1.0, asin(sb), 1, &el, &cl);
    double sum = 2.0 * BML_PI * (nh * prm[2] * ch + nl * prm[4] * cl) / 500.0;
    if (fabs(o[2] - cos(sum)) > 1e-12) bad |= 4;
    double lb = bml_bragg(prm, 0.6);
    bml_stack(prm, 2, lb, 0.6, 0, o);
    if (!(fabs(o[2]) >= 1.0) || !(lb < bml_bragg(prm, 0.3))) bad |= 8;
    double bogus[4] = {1.0, 0.2, 0.3, 1.0}, rt[2] = {0.0, 0.0};
    if (bml_reflect(bogus, 1.0, 1.5, rt) != -1) bad |= 16;
    return bad;
}

/* x[0] -> nH in (1.3, 2.3), x[1] -> design wavelength lam0 in (380, 780) nm (quarter-wave cell
 * in chitin-like nH over air nL = 1), x[2] -> probe wavelength in (380, 780), x[3] -> angle in
 * (0, 70 deg), x[4] -> N in 1..30.  y = {R_s, T_s, R_p, T_p, a_s, a_p, det_s, Re(K Lambda)_s,
 * Bragg wavelength at the angle, quarter-wave gap width (4/pi)asin((nH-1)/(nH+1)), hue (rad), Y}. */
int bml_port(const double *x, int n, double *y, int m)
{
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[5] = {0.0, 0.0, 0.0, 0.0, 0.0}, o[BML_NOUT] = {0.0}, s[5] = {0.0}, pp[5] = {0.0}, c[4] = {0.0};
    for (int i = 0; i < 5 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
    double nh = 1.3 + 1.0 / (1.0 + exp(-v[0]));
    double l0 = 380.0 + 400.0 / (1.0 + exp(-v[1]));
    double lp = 380.0 + 400.0 / (1.0 + exp(-v[2]));
    double th = (70.0 * BML_PI / 180.0) / (1.0 + exp(-v[3]));
    int nper = 1 + (int)floor(29.0 / (1.0 + exp(-v[4])));
    double prm[6] = {1.0, nh, l0 / (4.0 * nh), 1.0, l0 / 4.0, nh};
    if (bml_stack(prm, nper, lp, th, 0, s) || bml_stack(prm, nper, lp, th, 1, pp) || bml_color(prm, nper, th, c)) return -2;
    o[0] = s[0];
    o[1] = s[1];
    o[2] = pp[0];
    o[3] = pp[1];
    o[4] = s[2];
    o[5] = pp[2];
    o[6] = s[3];
    o[7] = s[4];
    o[8] = bml_bragg(prm, th);
    o[9] = 4.0 / BML_PI * asin((nh - 1.0) / (nh + 1.0));
    o[10] = c[3];
    o[11] = c[1];
    if (fabs(s[0] + s[1] - 1.0) > 1e-9 || fabs(pp[0] + pp[1] - 1.0) > 1e-9 || fabs(s[3] - 1.0) > 1e-12) return -2;
    int k = m < BML_NOUT ? m : BML_NOUT;
    memcpy(y, o, sizeof(double) * (size_t)k);
    return k;
}

#endif /* BML_KERNEL_C */
