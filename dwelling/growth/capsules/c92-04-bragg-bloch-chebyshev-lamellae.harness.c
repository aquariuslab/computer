/* Harness for c92-04 Bragg/Bloch-Chebyshev lamellae.  Independent oracles: direct matrix powers
 * (not Chebyshev), the quarter-wave closed form, gap edges found here by bisection on |a| = 1
 * against (4/pi) asin((nH-nL)/(nH+nL)), absentee points solved here from a = cos(j pi/N) against
 * the bare-interface Fresnel reflectance, gap decay against 2 acosh|a|, and the Bragg/Brewster
 * theorems on random stacks.  Bench: cluster-fly hue dispersion, www.danybittel.ch (Dany Bittel),
 * CC BY 4.0 (empirical/empirical_macro_moments.json, field hueDispersion = 0.632). */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

int bml_cell(const double *prm, double lam, double th0, int pol, double *m4);
int bml_power(const double *m4, int nper, double *p4);
int bml_reflect(const double *m4, double eta0, double etas, double *rt);
int bml_stack(const double *prm, int nper, double lam, double th0, int pol, double *out);
double bml_bragg(const double *prm, double th0);
int bml_color(const double *prm, int nper, double th0, double *out4);
int bml_selfcheck(void);
int bml_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846
static uint64_t h_state = 0x04B1C4EB15EEDull;
static double h_unif(void)
{
    uint64_t z = (h_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    z ^= z >> 31;
    return (double)(z >> 11) * (1.0 / 9007199254740992.0);
}
static double h_max(double a, double b) { return a > b ? a : b; }
static double h_a(const double *prm, double lam, double th, int pol)
{
    double o[5] = {0.0};
    bml_stack(prm, 1, lam, th, pol, o);
    return o[2];
}
static void h_bench(double l0, double *v, double *red)
{
    double prm[6] = {1.0, 1.56, l0 / (4.0 * 1.56), 1.0, l0 / 4.0, 1.56}, sx = 0.0, sy = 0.0, sw = 0.0, rs = 0.0, gs = 0.0, bs = 0.0;
    for (int a = 0; a < 14; a++) {
        double th = (a + 0.5) * (70.0 / 14.0) * H_PI / 180.0, c[4] = {0.0}, w = sin(th);
        bml_color(prm, 8, th, c);
        sx += w * cos(c[3]);
        sy += w * sin(c[3]);
        sw += w;
        double r = 3.2406 * c[0] - 1.5372 * c[1] - 0.4986 * c[2], g = -0.9689 * c[0] + 1.8758 * c[1] + 0.0415 * c[2];
        double b = 0.0557 * c[0] - 0.2040 * c[1] + 1.0570 * c[2];
        rs += w * (r > 0.0 ? r : 0.0);
        gs += w * (g > 0.0 ? g : 0.0);
        bs += w * (b > 0.0 ? b : 0.0);
    }
    *v = 1.0 - hypot(sx, sy) / sw;
    *red = rs / (rs + gs + bs);
}
static double h_g(double l, double mu, double s1, double s2)
{
    double z = (l - mu) / (l < mu ? s1 : s2);
    return exp(-0.5 * z * z);
}
static double h_eta(double n, double n0, double th, int pol)
{
    double s = n0 * sin(th) / n, c = sqrt(1.0 - s * s);
    return pol ? n / c : n * c;
}

int main(void)
{
    int fail = 0, negative_control = 0, absentee_n = 0, bragg_viol = 0, blue_viol = 0, off_n = 0, off_ok = 0, decay_viol = 0;
    double e_cheb = 0.0, e_rt = 0.0, e_det = 0.0, e_qw = 0.0, e_gap = 0.0, e_abs = 0.0, e_decay = 0.0, e_brew = 0.0;
    double o[5] = {0.0};
    for (int it = 0; it < 400; it++) {
        double nh = 1.3 + 1.1 * h_unif(), nl = 1.0 + (nh - 1.0) * h_unif();
        double prm[6] = {1.0, nh, 50.0 + 250.0 * h_unif(), nl, 50.0 + 250.0 * h_unif(), 1.0 + 0.6 * h_unif()};
        double lam = 380.0 + 520.0 * h_unif(), th = 1.3 * h_unif();
        int pol = it & 1, nper = 1 + (int)(39.0 * h_unif());
        double m[4] = {0.0}, p[4] = {0.0}, d[4] = {1.0, 0.0, 0.0, 1.0}, sc = 0.0;
        bml_cell(prm, lam, th, pol, m);
        bml_power(m, nper, p);
        for (int k = 0; k < nper; k++) {
            double a = d[0] * m[0] - d[1] * m[2], b = d[0] * m[1] + d[1] * m[3];
            double c = d[2] * m[0] + d[3] * m[2], e = d[3] * m[3] - d[2] * m[1];
            d[0] = a; d[1] = b; d[2] = c; d[3] = e;
        }
        for (int i = 0; i < 4; i++) sc = h_max(sc, fabs(d[i]));
        for (int i = 0; i < 4; i++) e_cheb = h_max(e_cheb, fabs(p[i] - d[i]) / sc);
        if (bml_stack(prm, nper, lam, th, pol, o) != 0) fail |= 1;
        e_rt = h_max(e_rt, fabs(o[0] + o[1] - 1.0));
        e_det = h_max(e_det, fabs(o[3] - 1.0));
        /* Bragg wavelength sits inside the first gap for both polarisations, and blue-shifts */
        double lb = bml_bragg(prm, th);
        for (int q = 0; q < 2; q++)
            if (fabs(h_a(prm, lb, th, q)) < 1.0 - 1e-12) bragg_viol++;
        if (!(bml_bragg(prm, th + 0.05) < lb)) blue_viol++;
    }
    /* quarter-wave closed form and exact gap width at normal incidence */
    for (int it = 0; it < 60; it++) {
        double nh = 1.3 + 1.1 * h_unif(), nl = 1.0 + (nh - 1.0) * h_unif(), ns = 1.0 + h_unif(), l0 = 400.0 + 400.0 * h_unif();
        double prm[6] = {1.0, nh, l0 / (4.0 * nh), nl, l0 / (4.0 * nl), ns};
        int nper = 1 + it % 25;
        bml_stack(prm, nper, l0, 0.0, it & 1, o);
        double q = ns * pow(nh / nl, 2.0 * nper);
        e_qw = h_max(e_qw, fabs(o[0] - pow((1.0 - q) / (1.0 + q), 2.0)));
        double lo = l0, hi = 3.0 * l0, edge[2] = {0.0, 0.0};
        for (int side = 0; side < 2; side++) {
            lo = l0;
            hi = side ? 0.5 * l0 : 3.0 * l0;
            for (int b = 0; b < 200; b++) {
                double mid = 0.5 * (lo + hi);
                if (fabs(h_a(prm, mid, 0.0, 0)) > 1.0) lo = mid; else hi = mid;
            }
            edge[side] = 0.5 * (lo + hi);
        }
        double width = l0 / edge[1] - l0 / edge[0];
        e_gap = h_max(e_gap, fabs(width - 4.0 / H_PI * asin((nh - nl) / (nh + nl))));
    }
    /* N-1 absentee points per pass band: at K Lambda = j pi / N the stack reflects like the bare
     * ambient/substrate interface */
    for (int it = 0; it < 40; it++) {
        double nh = 1.4 + h_unif(), nl = 1.0 + 0.3 * h_unif();
        double prm[6] = {1.0, nh, 80.0 + 120.0 * h_unif(), nl, 80.0 + 120.0 * h_unif(), 1.0 + 0.6 * h_unif()};
        double th = 1.0 * h_unif();
        int pol = it & 1, nper = 3 + it % 12;
        double r0 = pow((h_eta(1.0, 1.0, th, pol) - h_eta(prm[5], 1.0, th, pol)) / (h_eta(1.0, 1.0, th, pol) + h_eta(prm[5], 1.0, th, pol)), 2.0);
        double lb = bml_bragg(prm, th), l1 = 1.12 * lb, l2 = 3.0 * lb;
        while (fabs(h_a(prm, l1, th, pol)) >= 1.0 && l1 < l2) l1 *= 1.002;
        for (int j = 1; j < nper; j++) {
            double target = cos(j * H_PI / nper), lo = l1, hi = l2;
            double flo = h_a(prm, lo, th, pol) - target, fhi = h_a(prm, hi, th, pol) - target;
            if (flo * fhi > 0.0) continue;
            for (int b = 0; b < 200; b++) {
                double mid = 0.5 * (lo + hi), fm = h_a(prm, mid, th, pol) - target;
                if (fm * flo > 0.0) { lo = mid; flo = fm; } else hi = mid;
            }
            bml_stack(prm, nper, 0.5 * (lo + hi), th, pol, o);
            e_abs = h_max(e_abs, fabs(o[0] - r0));
            absentee_n++;
            /* control: halfway between Bloch phases, K Lambda = (j + 1/2) pi/N, the stack is NOT an absentee */
            target = cos((j + 0.5) * H_PI / nper);
            lo = l1;
            hi = l2;
            flo = h_a(prm, lo, th, pol) - target;
            fhi = h_a(prm, hi, th, pol) - target;
            if (flo * fhi > 0.0) continue;
            for (int b = 0; b < 200; b++) {
                double mid = 0.5 * (lo + hi), fm = h_a(prm, mid, th, pol) - target;
                if (fm * flo > 0.0) { lo = mid; flo = fm; } else hi = mid;
            }
            bml_stack(prm, nper, 0.5 * (lo + hi), th, pol, o);
            off_n++;
            off_ok += fabs(o[0] - r0) > 1e-6;
        }
        /* deep in the gap the transmission decays at the Lyapunov rate 2 acosh|a| per period */
        double a = h_a(prm, lb, th, pol), t30 = 0.0;
        if (fabs(a) > 1.05) {
            bml_stack(prm, 30, lb, th, pol, o);
            t30 = o[1];
            bml_stack(prm, 31, lb, th, pol, o);
            /* the correction to the per-period rate decays like e^(-2 N acosh|a|) with N = 30 */
            double dv = fabs(log(t30 / o[1]) - 2.0 * acosh(fabs(a)));
            e_decay = h_max(e_decay, dv);
            decay_viol += dv > 100.0 * exp(-60.0 * acosh(fabs(a))) + 1e-12; /* plus a rounding floor */
        }
    }
    /* the p gap closes at the internal Brewster angle: a_p = cos(dH + dL) at every wavelength */
    for (int it = 0; it < 40; it++) {
        double nh = 1.3 + h_unif(), nl = 1.0 + 0.2 * h_unif(), b = nh * nl / sqrt(nh * nh + nl * nl);
        if (b >= 1.0) continue;
        double prm[6] = {1.0, nh, 60.0 + 200.0 * h_unif(), nl, 60.0 + 200.0 * h_unif(), 1.5}, th = asin(b);
        for (int k = 0; k < 50; k++) {
            double lam = 300.0 + 24.0 * k, ch = sqrt(1.0 - b * b / (nh * nh)), cl = sqrt(1.0 - b * b / (nl * nl));
            double ap = h_a(prm, lam, th, 1);
            e_brew = h_max(e_brew, fabs(ap - cos(2.0 * H_PI * (nh * prm[2] * ch + nl * prm[4] * cl) / lam)));
            if (fabs(ap) > 1.0 + 1e-12) fail |= 2;
        }
    }
    if (e_cheb > 1e-11 || e_rt > 1e-11 || e_det > 1e-14 || e_qw > 1e-12 || e_gap > 1e-12 || absentee_n < 100 || e_abs > 1e-10 ||
        decay_viol || e_brew > 1e-12 || bragg_viol || blue_viol)
        fail |= 4;

    /* negative_control: a non-unimodular (lossy or gain) matrix and an unphysical index are refused;
     * halfway between Bloch phases the absentee identity fails, as it must. */
    {
        double bogus[4] = {1.0, 0.3, 0.2, 1.0}, rt[2] = {0.0, 0.0}, m[4] = {0.0};
        if (bml_reflect(bogus, 1.0, 1.5, rt) == -1) negative_control++;
        double badp[6] = {1.0, -1.5, 100.0, 1.0, 100.0, 1.5};
        if (bml_cell(badp, 500.0, 0.2, 0, m) == -1) negative_control++;
        if (off_n >= 50 && off_ok == off_n) negative_control++;
    }
    if (negative_control != 3) fail |= 8;
    if (bml_selfcheck() != 0) fail |= 16;
    double y1[12] = {0.0}, y2[12] = {0.0}, y3[12] = {0.0}, xa[5] = {0.2, 0.1, -0.4, 0.3, 0.0}, xb[5] = {-1.0, 1.4, 0.8, -0.6, 1.2};
    int k1 = bml_port(xa, 5, y1, 12), k2 = bml_port(xa, 5, y2, 12), k3 = bml_port(xb, 5, y3, 12);
    if (k1 != 12 || k2 != 12 || k3 != 12 || memcmp(y1, y2, sizeof y1) != 0 || memcmp(y1, y3, sizeof y1) == 0) fail |= 32;

    /* Bench, calibration only: a chitin/air quarter-wave stack (nH = 1.56, N = 8, on chitin) seen over
     * 0..70 deg (sin-weighted, unpolarised, equal-energy light).  Every first-order design wavelength
     * lam0 whose angle-only hue circular variance equals the cluster-fly hueDispersion 0.632
     * (empirical/empirical_macro_moments.json) is reported with the stack's red share R/(R+G+B).  A flat
     * grey reflector through the same colour pipeline sets the white point; the red share sits near it,
     * so it is not claimed as a prediction of mean_red_flux_share 0.350 (bench/EMPIRICAL-BENCH.json).
     * www.danybittel.ch (Dany Bittel), CC BY 4.0. */
    double vmax = 0.0, lbest = 0.0, vprev = 0.0, roots[4] = {0.0}, reds[4] = {0.0};
    int nroot = 0;
    for (int k = 0; k <= 244; k++) {
        double l0 = 380.0 + 5.0 * k, v = 0.0, red = 0.0;
        h_bench(l0, &v, &red);
        if (v > vmax) { vmax = v; lbest = l0; }
        if (k > 0 && l0 <= 780.0 && nroot < 4 && (vprev - 0.632) * (v - 0.632) < 0.0) {
            double lo = l0 - 5.0, hi = l0, vlo = vprev;
            for (int b = 0; b < 40; b++) {
                double mid = 0.5 * (lo + hi), vm = 0.0, rm = 0.0;
                h_bench(mid, &vm, &rm);
                if ((vm - 0.632) * (vlo - 0.632) > 0.0) { lo = mid; vlo = vm; } else hi = mid;
            }
            double vf = 0.0;
            roots[nroot] = 0.5 * (lo + hi);
            h_bench(roots[nroot], &vf, &reds[nroot]);
            if (fabs(vf - 0.632) > 1e-6) fail |= 64;
            nroot++;
        }
        vprev = v;
    }
    /* flat grey reflector R(lambda) = 1 through the same CMF fit and sRGB matrix */
    double gx = 0.0, gy = 0.0, gz = 0.0;
    for (int i = 0; i <= 80; i++) {
        double l = 380.0 + 5.0 * i;
        gx += 1.056 * h_g(l, 599.8, 37.9, 31.0) + 0.362 * h_g(l, 442.0, 16.0, 26.7) - 0.065 * h_g(l, 501.1, 20.4, 26.2);
        gy += 0.821 * h_g(l, 568.8, 46.9, 40.5) + 0.286 * h_g(l, 530.9, 16.3, 31.1);
        gz += 1.217 * h_g(l, 437.0, 11.8, 36.0) + 0.681 * h_g(l, 459.0, 26.0, 13.8);
    }
    double gr = 3.2406 * gx - 1.5372 * gy - 0.4986 * gz, gg = -0.9689 * gx + 1.8758 * gy + 0.0415 * gz;
    double gb = 0.0557 * gx - 0.2040 * gy + 1.0570 * gz, grey_red = gr / (gr + gg + gb);
    if (nroot < 1) fail |= 64;
    printf("c92-04-bragg-bloch-chebyshev-lamellae: chebyshev=%.1e R+T=%.1e det=%.1e quarter-wave=%.1e gap-width=%.1e "
           "absentee(%d pts)=%.1e off-phase non-absentee %d/%d gap-decay=%.1e (bound viol %d) brewster-p-gap=%.1e "
           "bragg-in-gap viol=%d blue-shift viol=%d | cluster-fly calibration: hue disp 0.632 reached at lam0 = %.1f and %.1f nm "
           "(%d first-order roots), red share there %.3f / %.3f vs grey-reflector pipeline %.3f (measured 0.350; not a "
           "prediction); angle-only max %.3f at lam0=%.0f nm | negative_control=%d/3 %s\n",
           e_cheb, e_rt, e_det, e_qw, e_gap, absentee_n, e_abs, off_ok, off_n, e_decay, decay_viol, e_brew, bragg_viol, blue_viol,
           roots[0], roots[nroot > 1 ? 1 : 0], nroot, reds[0], reds[nroot > 1 ? 1 : 0], grey_red, vmax, lbest,
           negative_control, fail ? "FAIL" : "PASS");
    return fail ? 1 : 0;
}
