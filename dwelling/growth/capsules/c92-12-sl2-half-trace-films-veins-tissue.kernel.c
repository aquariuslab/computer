/* c92-12 One SL(2) law for thin films, leaky veins and two-flux tissue.
 * Each is linear two-field transport with an off-diagonal generator [[0, -alpha], [-beta, 0]]:
 *   film  (E, -iH):  alpha = k/eta, beta = -k eta     (alpha beta = -k^2 < 0, elliptic)
 *   vein  (P, Q):    alpha = r = 8 mu/(pi a^4), beta = g (leak)       (r g >= 0, hyperbolic)
 *   tissue (I+J, I-J): alpha = K + 2S, beta = K                       (K(K+2S) >= 0)
 * A segment of length L has T = [[C, -alpha S], [-beta S, C]], with C, S/L entire in w = alpha beta L^2,
 * so det T = C^2 - alpha beta S^2 = 1 in every domain, and the half-trace C classifies interference
 * (|C| < 1), lossless diffusion or leak-free Poiseuille flow (C = 1, unipotent) and attenuation
 * (C > 1).  An evanescent (frustrated-TIR) film IS a leaky vein, and a Kubelka-Munk layer IS a
 * leaky cable with r = K + 2S, g = K.  Stacks are matrix products; N periods follow Chebyshev.
 * Pure C11, no I/O, no heap; every file-scope name carries sl2_/SL2_. */
#ifndef SL2_KERNEL_C
#define SL2_KERNEL_C

#include <math.h>
#include <string.h>

#define SL2_PI 3.14159265358979323846
#define SL2_NOUT 12

/* Segment matrix t4 = {C, -alpha S, -beta S, C}.  Returns 0, or -1 for invalid input or overflow. */
int sl2_segment(double alpha, double beta, double len, double *t4)
{
    if (!t4) return -1;
    t4[0] = t4[3] = 1.0;
    t4[1] = t4[2] = 0.0;
    if (!isfinite(alpha) || !isfinite(beta) || !(len >= 0.0) || !isfinite(len)) return -1;
    double w = alpha * beta * len * len, c = 1.0, s = 1.0;
    if (!isfinite(w) || !(w < 4.9e5)) return -1;
    if (fabs(w) < 1e-3) {
        double tc = 1.0, ts = 1.0;
        c = s = 1.0;
        for (int k = 1; k < 9; k++) {
            tc *= w / ((2.0 * k - 1.0) * (2.0 * k));
            ts *= w / ((2.0 * k) * (2.0 * k + 1.0));
            c += tc;
            s += ts;
        }
    } else if (w > 0.0) {
        double q = sqrt(w);
        c = cosh(q);
        s = sinh(q) / q;
    } else {
        double q = sqrt(-w);
        c = cos(q);
        s = sin(q) / q;
    }
    double b = -alpha * s * len, d = -beta * s * len;
    if (!isfinite(c) || !isfinite(b) || !isfinite(d)) return -1; /* beyond double range: refused */
    t4[0] = c;
    t4[1] = b;
    t4[2] = d;
    t4[3] = c;
    return 0;
}

/* c4 = a4 * b4 (c4 may alias). */
void sl2_mul(const double *a4, const double *b4, double *c4)
{
    double p = a4[0] * b4[0] + a4[1] * b4[2], q = a4[0] * b4[1] + a4[1] * b4[3];
    double r = a4[2] * b4[0] + a4[3] * b4[2], s = a4[2] * b4[1] + a4[3] * b4[3];
    c4[0] = p;
    c4[1] = q;
    c4[2] = r;
    c4[3] = s;
}

/* Chebyshev power p4 = t4^N = U_{N-1}(a) t4 - U_{N-2}(a) I, a the half-trace. */
int sl2_power(const double *t4, int nper, double *p4)
{
    if (!t4 || !p4 || nper < 1 || nper > 400) return -1;
    double a = 0.5 * (t4[0] + t4[3]), um = 0.0, u = 1.0;
    for (int k = 1; k < nper; k++) {
        double un = 2.0 * a * u - um;
        um = u;
        u = un;
    }
    p4[0] = u * t4[0] - um;
    p4[1] = u * t4[1];
    p4[2] = u * t4[2];
    p4[3] = u * t4[3] - um;
    return 0;
}

/* Class of an SL(2,R) element: 0 elliptic (|a| < 1), 1 parabolic (|a| = 1, not +-I), 2 hyperbolic
 * (|a| > 1; evanescent: dissipative in veins and absorbing tissue, lossless tunnelling in a
 * frustrated-TIR gap or a stop band), 3 central +-I (a half-wave or absentee segment). */
int sl2_classify(const double *t4, double tol)
{
    double a = fabs(0.5 * (t4[0] + t4[3]));
    if (a < 1.0 - tol) return 0;
    if (a > 1.0 + tol) return 2;
    return (fabs(t4[1]) + fabs(t4[2]) + fabs(t4[0] - t4[3]) <= tol * (1.0 + a)) ? 3 : 1;
}

static int sl2_unimodular(const double *m4)
{
    double mx = 1.0;
    for (int i = 0; i < 4; i++) mx = fabs(m4[i]) > mx ? fabs(m4[i]) : mx;
    return fabs(m4[0] * m4[3] - m4[1] * m4[2] - 1.0) <= 1e-9 * mx * mx;
}

/* Generator coefficients.  domain 0 film: phys = {n_layer, n0, theta0, lambda, pol};
 * 1 vein: {radius a, viscosity mu, leak g}; 2 tissue: {K, S}.  ab = {alpha, beta}. */
int sl2_map(int domain, const double *phys, double *ab)
{
    if (!phys || !ab) return -1;
    ab[0] = ab[1] = 0.0;
    if (domain == 0) {
        double s = phys[1] * sin(phys[2]) / phys[0];
        if (!(phys[0] > 0.0 && phys[3] > 0.0 && s * s < 1.0)) return -1;
        double ct = sqrt(1.0 - s * s), k = 2.0 * SL2_PI * phys[0] * ct / phys[3];
        double eta = phys[4] > 0.5 ? phys[0] / ct : phys[0] * ct;
        ab[0] = k / eta;
        ab[1] = -k * eta;
    } else if (domain == 1) {
        if (!(phys[0] > 0.0 && phys[1] > 0.0 && phys[2] >= 0.0)) return -1;
        ab[0] = 8.0 * phys[1] / (SL2_PI * pow(phys[0], 4.0));
        ab[1] = phys[2];
    } else if (domain == 2) {
        if (!(phys[0] >= 0.0 && phys[1] >= 0.0)) return -1;
        ab[0] = phys[0] + 2.0 * phys[1];
        ab[1] = phys[0];
    } else {
        return -1;
    }
    return 0;
}

/* Film readout: real-form stack matrix between ambient and substrate admittances. rt = {R, T}. */
int sl2_film_rt(const double *m4, double eta0, double etas, double *rt)
{
    if (!m4 || !rt) return -1;
    rt[0] = rt[1] = 0.0;
    if (!(eta0 > 0.0 && etas > 0.0) || !sl2_unimodular(m4)) return -1;
    double b = -m4[1], c = m4[2];
    double nr = eta0 * m4[0] - etas * m4[3], ni = eta0 * etas * b - c;
    double dr = eta0 * m4[0] + etas * m4[3], di = eta0 * etas * b + c;
    double sc = fabs(dr) > fabs(di) ? fabs(dr) : fabs(di), dd = (dr / sc) * (dr / sc) + (di / sc) * (di / sc);
    rt[0] = ((nr / sc) * (nr / sc) + (ni / sc) * (ni / sc)) / dd;
    rt[1] = 4.0 * eta0 * etas / sc / sc / dd;
    return 0;
}

/* Vein readout: input conductance Q0/P0 of a sealed-tip vein, -M21/M22. */
int sl2_vein_kin(const double *m4, double *kin)
{
    if (!m4 || !kin) return -1;
    *kin = 0.0;
    if (!sl2_unimodular(m4) || m4[3] == 0.0) return -1;
    *kin = -m4[2] / m4[3];
    return 0;
}

/* Tissue readout in the (u, v) = (I + J, I - J) basis, black backing: rta = {R, T, A}. */
int sl2_tissue_rta(const double *m4, double *rta)
{
    if (!m4 || !rta) return -1;
    rta[0] = rta[1] = rta[2] = 0.0;
    if (!sl2_unimodular(m4)) return -1;
    double a1 = m4[0] - m4[2], a2 = m4[1] - m4[3];
    if (a1 == a2) return -1;
    double r = -(a1 + a2) / (a1 - a2);
    rta[0] = r;
    rta[1] = m4[0] * (1.0 + r) + m4[1] * (1.0 - r);
    rta[2] = 1.0 - rta[0] - rta[1];
    return 0;
}

int sl2_selfcheck(void)
{
    int bad = 0;
    double t[4] = {0.0}, p[4] = {0.0}, d[4] = {1.0, 0.0, 0.0, 1.0}, o[3] = {0.0}, ab[2] = {0.0, 0.0}, kin = 0.0;
    double tissue[2] = {0.3, 1.7};
    sl2_map(2, tissue, ab);
    sl2_segment(ab[0], ab[1], 1.0, t);
    sl2_tissue_rta(t, o);
    double a = 1.0 + 0.3 / 1.7, b = sqrt(a * a - 1.0), x = b * 1.7, den = a * sinh(x) + b * cosh(x);
    if (fabs(o[0] - sinh(x) / den) > 1e-13 || fabs(o[1] - b / den) > 1e-13 || sl2_classify(t, 1e-12) != 2) bad |= 1;
    sl2_segment(2.0 * 1.7, 0.0, 1.0, t);
    sl2_tissue_rta(t, o);
    if (fabs(o[0] - 1.7 / 2.7) > 1e-15 || sl2_classify(t, 0.0) != 1) bad |= 2;
    sl2_segment(4.0, 0.25, 3.0, t);
    sl2_vein_kin(t, &kin);
    if (fabs(kin - 0.25 * tanh(3.0)) > 1e-14) bad |= 4;
    sl2_segment(1.3, -0.8, 2.0, t);
    sl2_power(t, 9, p);
    for (int k = 0; k < 9; k++) sl2_mul(d, t, d);
    for (int i = 0; i < 4; i++)
        if (fabs(p[i] - d[i]) > 1e-12) bad |= 8;
    if (sl2_classify(t, 1e-12) != 0 || fabs(t[0] * t[3] - t[1] * t[2] - 1.0) > 1e-15) bad |= 16;
    double bogus[4] = {1.0, 0.5, 0.5, 1.0};
    if (sl2_tissue_rta(bogus, o) != -1) bad |= 32;
    return bad;
}

/* x[0] -> film index (1.3..2.3) at 550 nm, x[1] -> film thickness (20..400 nm), x[2] -> vein radius
 * (0.5..2), x[3] -> leak g (0..2), x[4] -> tissue K (0..2), x[5] -> tissue S (0..4), x[6] -> N (1..20).
 * y = {film half-trace, film R, film T, vein half-trace, vein K_in (segment 0.1), tissue half-trace,
 * tissue R, tissue T, tissue A, class code film + 4 vein + 16 tissue, K_in of N chained vein
 * segments (Chebyshev), R of N stacked tissue layers (Chebyshev)}. */
int sl2_port(const double *x, int n, double *y, int m)
{
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[7] = {0.0}, o[SL2_NOUT] = {0.0}, tf[4] = {0.0}, tv[4] = {0.0}, tt[4] = {0.0}, p[4] = {0.0}, q[4] = {0.0};
    double ab[2] = {0.0, 0.0}, fr[2] = {0.0, 0.0}, rta[3] = {0.0, 0.0, 0.0}, rn[3] = {0.0, 0.0, 0.0}, rq[3] = {0.0, 0.0, 0.0};
    double kin = 0.0, kn = 0.0, kl = 0.0;
    for (int i = 0; i < 7 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
    double film[5] = {1.3 + 1.0 / (1.0 + exp(-v[0])), 1.0, 0.0, 550.0, 0.0};
    double dfilm = 20.0 + 380.0 / (1.0 + exp(-v[1]));
    double vein[3] = {0.5 + 1.5 / (1.0 + exp(-v[2])), 1.0, 2.0 / (1.0 + exp(-v[3]))};
    double tis[2] = {2.0 / (1.0 + exp(-v[4])), 4.0 / (1.0 + exp(-v[5]))};
    int nper = 1 + (int)floor(19.0 / (1.0 + exp(-v[6])));
    if (sl2_map(0, film, ab) || sl2_segment(ab[0], ab[1], dfilm, tf) || sl2_film_rt(tf, 1.0, 1.0, fr)) return -2;
    if (sl2_map(1, vein, ab) || sl2_segment(ab[0], ab[1], 0.1, tv) || sl2_vein_kin(tv, &kin)) return -2;
    sl2_power(tv, nper, p);
    if (sl2_vein_kin(p, &kn) || sl2_segment(ab[0], ab[1], 0.1 * nper, q) || sl2_vein_kin(q, &kl)) return -2;
    if (sl2_map(2, tis, ab) || sl2_segment(ab[0], ab[1], 0.1, tt) || sl2_tissue_rta(tt, rta)) return -2;
    sl2_power(tt, nper, p);
    if (sl2_tissue_rta(p, rn) || sl2_segment(ab[0], ab[1], 0.1 * nper, q) || sl2_tissue_rta(q, rq)) return -2;
    o[0] = tf[0];
    o[3] = tv[0];
    o[4] = kin;
    o[5] = tt[0];
    o[6] = rta[0];
    o[7] = rta[1];
    o[8] = rta[2];
    o[9] = sl2_classify(tf, 1e-12) + 4 * sl2_classify(tv, 1e-12) + 16 * sl2_classify(tt, 1e-12);
    o[10] = kn;
    o[11] = rn[0];
    if (fabs(kn - kl) > 1e-9 * (1.0 + fabs(kl)) || fabs(rn[0] - rq[0]) > 1e-9 || rta[2] < -1e-12) return -2;
    o[1] = fr[0];
    o[2] = fr[1];
    if (fabs(fr[0] + fr[1] - 1.0) > 1e-12) return -2;
    int k = m < SL2_NOUT ? m : SL2_NOUT;
    memcpy(y, o, sizeof(double) * (size_t)k);
    return k;
}

#endif /* SL2_KERNEL_C */
