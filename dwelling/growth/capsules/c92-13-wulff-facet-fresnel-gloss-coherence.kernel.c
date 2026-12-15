/* c92-13 Facet glint and surfel-normal coherence: Wulff crystal facets x Fresnel/Airy optics.
 * (1) Cauchy-Fresnel glint law: for any convex crystal the specular flux of unpolarised light from
 *     direction w is G(w) = sum A_i max(0, n_i.w) R(n_i.w); since n.w is uniform on [-1, 1]
 *     (Archimedes) and closure makes front and back shadows equal, the orientation mean is exactly
 *     <G> = (A_total/4) Rbar with Rbar = 2 int_0^1 mu R(mu) dmu, bare or thin-film coated facets.
 * (2) Folded Fisher law for neighbour-normal dihedral angles t in [0, pi/2]:
 *     F_k(t) = 1 - sinh(k cos t)/sinh(k); k -> 0 gives the isotropic 1 - cos t (median 60 deg,
 *     F(15 deg) = 0.0341); a coherent + isotropic mixture inverts exactly from (median, F(15 deg)).
 * (3) The cubic {100}+{111} Wulff family in closed form (t = sqrt3 gamma111/gamma100).
 * Pure C11, no I/O, no heap; every file-scope name carries wfb_/WFB_. */
#ifndef WFB_KERNEL_C
#define WFB_KERNEL_C

#include <math.h>
#include <string.h>

#define WFB_PI 3.14159265358979323846
#define WFB_GL 48
#define WFB_NOUT 12

/* Reflectance of a facet at cos(incidence) mu: bare dielectric ns (dfilm <= 0) or an Airy film
 * (nf, dfilm nm) on ns, at wavelength lam.  rsp = {R_s, R_p}. */
void wfb_reflect(double mu, double nf, double dfilm, double ns, double lam, double *rsp)
{
    double s2 = 1.0 - mu * mu, cs = sqrt(1.0 - s2 / (ns * ns));
    rsp[0] = rsp[1] = 0.0;
    if (!(dfilm > 0.0)) {
        double rs = (mu - ns * cs) / (mu + ns * cs), rp = (ns * mu - cs) / (ns * mu + cs);
        rsp[0] = rs * rs;
        rsp[1] = rp * rp;
        return;
    }
    double cf = sqrt(1.0 - s2 / (nf * nf)), be = 2.0 * WFB_PI * nf * dfilm * cf / lam;
    double r01[2] = {(mu - nf * cf) / (mu + nf * cf), (nf * mu - cf) / (nf * mu + cf)};
    double r12[2] = {(nf * cf - ns * cs) / (nf * cf + ns * cs), (ns * cf - nf * cs) / (ns * cf + nf * cs)};
    for (int p = 0; p < 2; p++) {
        double a = r01[p], b = r12[p], c2 = cos(2.0 * be);
        rsp[p] = (a * a + b * b + 2.0 * a * b * c2) / (1.0 + a * a * b * b + 2.0 * a * b * c2);
    }
}

/* Gauss-Legendre nodes and weights on [0, 1]. */
static void wfb_gauleg(double *x, double *w)
{
    for (int i = 0; i < (WFB_GL + 1) / 2; i++) {
        double z = cos(WFB_PI * (i + 0.75) / (WFB_GL + 0.5)), pp = 1.0;
        for (int it = 0; it < 100; it++) {
            double p1 = 1.0, p2 = 0.0;
            for (int j = 1; j <= WFB_GL; j++) {
                double p3 = p2;
                p2 = p1;
                p1 = ((2.0 * j - 1.0) * z * p2 - (j - 1.0) * p3) / j;
            }
            pp = WFB_GL * (z * p1 - p2) / (z * z - 1.0);
            double dz = p1 / pp;
            z -= dz;
            if (fabs(dz) < 1e-16) break;
        }
        x[i] = 0.5 * (1.0 - z);
        x[WFB_GL - 1 - i] = 0.5 * (1.0 + z);
        w[i] = w[WFB_GL - 1 - i] = 1.0 / ((1.0 - z * z) * pp * pp);
    }
}

/* Hemispherical (diffuse-illumination) reflectance Rbar = 2 int_0^1 mu R(mu) dmu: rbar = {s, p, mean}. */
void wfb_hemi(double nf, double dfilm, double ns, double lam, double *rbar)
{
    double x[WFB_GL] = {0.0}, w[WFB_GL] = {0.0}, r[2] = {0.0, 0.0};
    wfb_gauleg(x, w);
    rbar[0] = rbar[1] = 0.0;
    for (int i = 0; i < WFB_GL; i++) {
        wfb_reflect(x[i], nf, dfilm, ns, lam, r);
        rbar[0] += 2.0 * w[i] * x[i] * r[0];
        rbar[1] += 2.0 * w[i] * x[i] * r[1];
    }
    rbar[2] = 0.5 * (rbar[0] + rbar[1]);
}

/* Cubic {100}+{111} Wulff crystal with gamma100 = 1 and octahedral planes x+y+z = t (exact,
 * piecewise).  Writes 14 unit normals (6 {100} then 8 {111}), their areas, returns 14 (-1 if t <= 0). */
int wfb_cubic(double t, double *nrm, double *area)
{
    if (!nrm || !area || !(t > 0.0) || !isfinite(t)) return -1;
    double a1 = 0.0, a3 = 0.0, h = 0.5 * sqrt(3.0);
    if (t >= 3.0) a1 = 4.0;
    else if (t >= 2.0) { double u = 3.0 - t; a1 = 4.0 - 2.0 * u * u; a3 = h * u * u; }
    else if (t >= 1.0) { a1 = 2.0 * (t - 1.0) * (t - 1.0); a3 = h * (t * t - 3.0 * (t - 1.0) * (t - 1.0)); }
    else a3 = h * t * t;
    for (int f = 0; f < 14; f++) {
        double v[3] = {0.0, 0.0, 0.0};
        if (f < 6) v[f / 2] = (f & 1) ? -1.0 : 1.0;
        else for (int k = 0; k < 3; k++) v[k] = (((f - 6) >> k) & 1 ? -1.0 : 1.0) / sqrt(3.0);
        memcpy(nrm + 3 * f, v, sizeof v);
        area[f] = f < 6 ? a1 : a3;
    }
    return 14;
}

/* Projected (shadow) area sum A_i max(0, n_i.w) and the specular glint of unpolarised light.
 * out = {shadow front, shadow back, glint s, glint p, glint mean}. */
int wfb_glint(int nf, const double *nrm, const double *area, const double *dir, double nfl, double dfilm, double ns,
              double lam, double *out)
{
    if (!nrm || !area || !dir || !out || nf < 1) return -1;
    memset(out, 0, 5 * sizeof(double));
    double l = sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
    if (!(l > 0.0)) return -1;
    for (int i = 0; i < nf; i++) {
        double mu = (nrm[3 * i] * dir[0] + nrm[3 * i + 1] * dir[1] + nrm[3 * i + 2] * dir[2]) / l, r[2] = {0.0, 0.0};
        if (mu <= 0.0) {
            out[1] -= area[i] * mu;
            continue;
        }
        out[0] += area[i] * mu;
        wfb_reflect(mu, nfl, dfilm, ns, lam, r);
        out[2] += area[i] * mu * r[0];
        out[3] += area[i] * mu * r[1];
    }
    out[4] = 0.5 * (out[2] + out[3]);
    return 0;
}

/* Folded Fisher CDF of the dihedral angle t (rad, in [0, pi/2]) between neighbour normals. */
double wfb_fisher_cdf(double kap, double t)
{
    double c = cos(t);
    if (kap < 1e-4) return 1.0 - c * (1.0 + kap * kap * (c * c - 1.0) / 6.0);
    return 1.0 - exp(kap * (c - 1.0)) * (-expm1(-2.0 * kap * c)) / (-expm1(-2.0 * kap));
}

static double wfb_g(double kap, double tm, double c15, double *w)
{
    double iso = 1.0 - cos(tm), d = wfb_fisher_cdf(kap, tm) - iso;
    *w = d > 0.0 ? (0.5 - iso) / d : 2.0;
    return *w * wfb_fisher_cdf(kap, 15.0 * WFB_PI / 180.0) + (1.0 - *w) * (1.0 - cos(15.0 * WFB_PI / 180.0)) - c15;
}

/* Invert (median dihedral deg, coplanar fraction below 15 deg).  out = {kappa1 (single Fisher from
 * the median), F15 predicted by kappa1, w, kappa (coherent + isotropic mixture)}.  Returns 0 for a
 * unique mixture, 1 when none exists (w, kappa = 0), -1 for invalid input. */
int wfb_coherence(double med_deg, double c15, double *out)
{
    if (!out) return -1;
    memset(out, 0, 4 * sizeof(double));
    if (!(med_deg > 0.5 && med_deg < 89.5) || !(c15 > 0.0 && c15 < 1.0)) return -1;
    double tm = med_deg * WFB_PI / 180.0, lo = 0.0, hi = 1e4, w = 0.0;
    if (med_deg < 60.0) {
        for (int it = 0; it < 200; it++) {
            double mid = 0.5 * (lo + hi);
            if (wfb_fisher_cdf(mid, tm) > 0.5) hi = mid; else lo = mid;
        }
        out[0] = 0.5 * (lo + hi);
    }
    out[1] = wfb_fisher_cdf(out[0], 15.0 * WFB_PI / 180.0);
    int found = 0;
    double kprev = 1e-3, gprev = wfb_g(kprev, tm, c15, &w);
    for (int k = 1; k <= 350 && !found; k++) {
        double kk = 1e-3 * pow(10.0, k / 50.0), wk = 0.0, gk = wfb_g(kk, tm, c15, &wk);
        if (gprev * gk <= 0.0 && wk > 0.0 && wk <= 1.0) {
            double a = kprev, b = kk;
            for (int it = 0; it < 200; it++) {
                double mid = sqrt(a * b);
                if (wfb_g(a, tm, c15, &w) * wfb_g(mid, tm, c15, &w) <= 0.0) b = mid; else a = mid;
            }
            out[3] = sqrt(a * b);
            wfb_g(out[3], tm, c15, &w);
            out[2] = w;
            found = w > 0.0 && w <= 1.0;
        }
        kprev = kk;
        gprev = gk;
    }
    if (!found) out[2] = out[3] = 0.0;
    return found ? 0 : 1;
}

int wfb_selfcheck(void)
{
    int bad = 0;
    double nrm[42] = {0.0}, ar[14] = {0.0}, o[5] = {0.0}, rb[3] = {0.0}, co[4] = {0.0}, rs[2] = {0.0, 0.0};
    if (wfb_cubic(2.4, nrm, ar) != 14) return 1;
    double dir[3] = {0.3, -0.5, 0.8}, tot = 0.0;
    for (int i = 0; i < 14; i++) tot += ar[i];
    wfb_glint(14, nrm, ar, dir, 1.0, 0.0, 1.5, 550.0, o);
    if (fabs(o[0] - o[1]) > 1e-13 * tot) bad |= 2;
    wfb_reflect(1.0 / sqrt(1.0 + 1.5 * 1.5), 1.0, 0.0, 1.5, 550.0, rs);
    if (rs[1] > 1e-30) bad |= 4;
    wfb_hemi(1.38, 99.6, 1.5, 550.0, rb);
    wfb_reflect(1.0, 1.38, 550.0 / (4.0 * 1.38), 1.5, 550.0, rs);
    if (!(rb[2] > 0.0 && rb[2] < 1.0) || fabs(rs[0] - pow((1.5 - 1.38 * 1.38) / (1.5 + 1.38 * 1.38), 2.0)) > 1e-14) bad |= 8;
    if (fabs(wfb_fisher_cdf(1e-9, WFB_PI / 3.0) - 0.5) > 1e-12 || wfb_coherence(22.9, 0.35, co) != 0 || fabs(co[2] - 0.5012) > 1e-3) bad |= 16;
    if (wfb_coherence(56.3, 0.039, co) != 1) bad |= 32;
    return bad;
}

/* x[0] -> t in (0.3, 3.6), x[1..2] -> view direction angles, x[3] -> film thickness (0..400 nm,
 * nf 1.38 on ns 1.55), x[4] -> median dihedral (10..80 deg), x[5] -> coplanar fraction (0.01..0.6).
 * y = {A_total, shadow, front-back shadow difference, glint, glint s, glint p, Rbar, A_total Rbar/4,
 * kappa1, F15(kappa1), mixture w, mixture kappa}. */
int wfb_port(const double *x, int n, double *y, int m)
{
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[6] = {0.0}, o[WFB_NOUT] = {0.0}, nrm[42] = {0.0}, ar[14] = {0.0}, g[5] = {0.0}, rb[3] = {0.0}, co[4] = {0.0};
    for (int i = 0; i < 6 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
    double t = 0.3 + 3.3 / (1.0 + exp(-v[0]));
    double th = WFB_PI / (1.0 + exp(-v[1])), ph = 2.0 * WFB_PI / (1.0 + exp(-v[2]));
    double dfl = 400.0 / (1.0 + exp(-v[3]));
    double md = 10.0 + 70.0 / (1.0 + exp(-v[4])), cf = 0.01 + 0.59 / (1.0 + exp(-v[5]));
    double dir[3] = {sin(th) * cos(ph), sin(th) * sin(ph), cos(th)}, tot = 0.0;
    if (wfb_cubic(t, nrm, ar) != 14 || wfb_glint(14, nrm, ar, dir, 1.38, dfl, 1.55, 550.0, g)) return -2;
    for (int i = 0; i < 14; i++) tot += ar[i];
    wfb_hemi(1.38, dfl, 1.55, 550.0, rb);
    if (wfb_coherence(md, cf, co) < 0) return -2;
    o[0] = tot;
    o[1] = g[0];
    o[2] = g[0] - g[1];
    o[3] = g[4];
    o[4] = g[2];
    o[5] = g[3];
    o[6] = rb[2];
    o[7] = 0.25 * tot * rb[2];
    memcpy(o + 8, co, 4 * sizeof(double));
    if (fabs(o[2]) > 1e-12 * tot || !(rb[2] > 0.0 && rb[2] < 1.0) || o[3] > o[1]) return -2;
    int k = m < WFB_NOUT ? m : WFB_NOUT;
    memcpy(y, o, sizeof(double) * (size_t)k);
    return k;
}

#endif /* WFB_KERNEL_C */
