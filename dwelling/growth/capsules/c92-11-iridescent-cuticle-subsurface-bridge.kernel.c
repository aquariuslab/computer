#ifndef CTB_KERNEL_C
#define CTB_KERNEL_C

#include <math.h>
#include <stddef.h>

#define CTB_PI 3.14159265358979323846264338327950288
#define CTB_MAXL 16
#define CTB_NQ 16

typedef struct ctb_c64 { double re, im; } ctb_c64_t;

static inline ctb_c64_t ctb_cmk(double r, double i) { ctb_c64_t z = {r, i}; return z; }
static inline ctb_c64_t ctb_cadd(ctb_c64_t a, ctb_c64_t b) { return ctb_cmk(a.re + b.re, a.im + b.im); }
static inline ctb_c64_t ctb_csub(ctb_c64_t a, ctb_c64_t b) { return ctb_cmk(a.re - b.re, a.im - b.im); }
static inline ctb_c64_t ctb_cmul(ctb_c64_t a, ctb_c64_t b) {
  return ctb_cmk(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}
static inline double ctb_cabs2(ctb_c64_t a) { return a.re * a.re + a.im * a.im; }
static inline ctb_c64_t ctb_cdiv(ctb_c64_t a, ctb_c64_t b) {
  double s = fabs(b.re) + fabs(b.im);
  if (s <= 0.0) return ctb_cmk(0.0, 0.0);
  double ar = a.re / s, ai = a.im / s, br = b.re / s, bi = b.im / s, d = br * br + bi * bi;
  return ctb_cmk((ar * br + ai * bi) / d, (ai * br - ar * bi) / d);
}
static inline ctb_c64_t ctb_csqrt(ctb_c64_t z) {
  double r = hypot(z.re, z.im);
  if (r == 0.0) return ctb_cmk(0.0, 0.0);
  double u = sqrt(0.5 * (r + fabs(z.re))), v = 0.5 * fabs(z.im) / u;
  double re = (z.re >= 0.0) ? u : v;
  double im = (z.re >= 0.0) ? ((z.im >= 0.0) ? v : -v) : ((z.im >= 0.0) ? u : -u);
  if (im < 0.0 || (im == 0.0 && re < 0.0)) { re = -re; im = -im; }
  return ctb_cmk(re, im);
}

static void ctb_gl16(double *nd, double *wt) {
  for (int i = 0; i < 8; ++i) {
    double z = cos(CTB_PI * ((double)i + 0.75) / 16.5), pp = 1.0;
    for (int it = 0; it < 12; ++it) {
      double p1 = 1.0, p2 = 0.0;
      for (int j = 1; j <= 16; ++j) {
        double p3 = p2; p2 = p1;
        p1 = ((2.0 * j - 1.0) * z * p2 - (j - 1.0) * p3) / j;
      }
      pp = 16.0 * (z * p1 - p2) / (z * z - 1.0);
      double dz = p1 / pp; z -= dz;
      if (fabs(dz) < 1e-15) break;
    }
    double w = 2.0 / ((1.0 - z * z) * pp * pp);
    nd[i] = -z; nd[15 - i] = z; wt[i] = w; wt[15 - i] = w;
  }
}

/* Overflow-free multilayer R, T, and volume Maxwell Joule layer absorption A_Joule */
static void ctb_film_rta(int nl, const double *nr, const double *ni, const double *d_nm,
                         double n_in, double n_out, double lam, double mu_in, int rev,
                         double *r_out, double *t_out, double *a_out) {
  double s2 = n_in * n_in * ((1.0 - mu_in * mu_in > 0.0) ? (1.0 - mu_in * mu_in) : 0.0);
  double k0 = (2.0 * CTB_PI) / lam, r_sum = 0.0, t_sum = 0.0, a_sum = 0.0;
  for (int pol = 0; pol <= 1; ++pol) {
    double ein = (pol == 0) ? (n_in * mu_in) : (n_in / mu_in);
    ctb_c64_t etaj[CTB_MAXL + 1] = {{0.0, 0.0}}, ncosj[CTB_MAXL] = {{0.0, 0.0}};
    ctb_c64_t pj[CTB_MAXL] = {{0.0, 0.0}}, rho[CTB_MAXL + 1] = {{0.0, 0.0}};
    double n2_a2[CTB_MAXL] = {0.0}, a_ph[CTB_MAXL] = {0.0}, b_ph[CTB_MAXL] = {0.0};
    for (int st = 0; st < nl; ++st) {
      int j = rev ? (nl - 1 - st) : st;
      ctb_c64_t nj = ctb_cmk(nr[j], ni ? ni[j] : 0.0), n2 = ctb_cmul(nj, nj);
      n2_a2[st] = ctb_cabs2(n2);
      ncosj[st] = ctb_csqrt(ctb_cmk(n2.re - s2, n2.im));
      etaj[st] = (pol == 0) ? ncosj[st] : ctb_cdiv(n2, ncosj[st]);
      double a = k0 * d_nm[j] * ncosj[st].re, b = k0 * d_nm[j] * ncosj[st].im;
      if (b < 0.0) b = 0.0;
      a_ph[st] = a; b_ph[st] = b;
      double eb = (b > 740.0) ? 0.0 : exp(-b);
      pj[st] = ctb_cmk(eb * cos(a), eb * sin(a));
    }
    ctb_c64_t nco = ctb_csqrt(ctb_cmk(n_out * n_out - s2, 0.0));
    ctb_c64_t eto = (pol == 0) ? nco : ctb_cdiv(ctb_cmk(n_out * n_out, 0.0), nco);
    etaj[nl] = eto;
    ctb_c64_t e0 = ctb_cmk(ein, 0.0);
    if (nl == 0) {
      rho[0] = ctb_cdiv(ctb_csub(e0, eto), ctb_cadd(e0, eto));
    } else {
      rho[nl] = ctb_cdiv(ctb_csub(etaj[nl - 1], eto), ctb_cadd(etaj[nl - 1], eto));
      for (int st = nl - 1; st >= 0; --st) {
        ctb_c64_t ep = (st == 0) ? e0 : etaj[st - 1];
        ctb_c64_t rij = ctb_cdiv(ctb_csub(ep, etaj[st]), ctb_cadd(ep, etaj[st]));
        ctb_c64_t rp = ctb_cmul(rho[st + 1], ctb_cmul(pj[st], pj[st]));
        rho[st] = ctb_cdiv(ctb_cadd(rij, rp), ctb_cadd(ctb_cmk(1, 0), ctb_cmul(rij, rp)));
      }
    }
    r_sum += 0.5 * ctb_cabs2(rho[0]);
    ctb_c64_t e_cur = ctb_cmk(1.0 + rho[0].re, rho[0].im);
    ctb_c64_t h_cur = ctb_cmk(ein * (1.0 - rho[0].re), -ein * rho[0].im);
    double aj = 0.0;
    for (int st = 0; st < nl; ++st) {
      int j = rev ? (nl - 1 - st) : st;
      double nij = ni ? ni[j] : 0.0, dj = d_nm[j], b = b_ph[st], a = a_ph[st];
      ctb_c64_t he = ctb_cdiv(h_cur, etaj[st]), r1 = rho[st + 1];
      ctb_c64_t fp = ctb_cmk(0.5 * (e_cur.re + he.re), 0.5 * (e_cur.im + he.im));
      ctb_c64_t fm = ctb_cmul(fp, ctb_cmul(r1, pj[st])), fpj = ctb_cmul(fp, pj[st]);
      if (nij > 0.0 && dj > 0.0) {
        double eb = (b > 740.0) ? 0.0 : exp(-b);
        double pp = ctb_cabs2(fp) + ctb_cabs2(fm), px = 2.0 * eb * (fp.re * fm.re + fp.im * fm.im);
        double ld = (b > 1e-6) ? (-expm1(-2.0 * b) / (2.0 * k0 * ncosj[st].im)) : (dj * (1.0 - b + 0.6666666666666666 * b * b));
        double io = (fabs(a) > 1e-6) ? (sin(a) / a) : (1.0 - a * a / 6.0), e2 = pp * ld + dj * px * io;
        if (pol == 1) e2 += (s2 / n2_a2[st]) * ctb_cabs2(etaj[st]) * (pp * ld - dj * px * io);
        aj += (k0 * 2.0 * nr[j] * nij / ein) * e2;
      }
      e_cur = ctb_cmul(fpj, ctb_cmk(1.0 + r1.re, r1.im));
      h_cur = ctb_cmul(etaj[st], ctb_cmul(fpj, ctb_cmk(1.0 - r1.re, -r1.im)));
    }
    t_sum += 0.5 * ((eto.re > 0.0) ? (eto.re / ein) : 0.0) * ctb_cabs2(e_cur);
    a_sum += 0.5 * aj;
  }
  *r_out = r_sum; *t_out = t_sum; *a_out = a_sum;
}

static void ctb_hemisphere(int nl, const double *nr, const double *ni, const double *dd,
                           double n_in, double n_out, double lam, int rev, const double *xq,
                           const double *wq, double *c1_o, double *c2_o, double *tb_o, double *ab_o) {
  double wm = n_in * n_in, bp[CTB_MAXL + 4] = {0.0, wm};
  int nb = 2;
  if (n_out * n_out > 1e-12 && n_out * n_out < wm - 1e-12) bp[nb++] = n_out * n_out;
  for (int j = 0; j < nl; ++j) {
    double wj = nr[j] * nr[j];
    if (wj > 1e-12 && wj < wm - 1e-12) bp[nb++] = wj;
  }
  for (int i = 0; i < nb - 1; ++i)
    for (int j = i + 1; j < nb; ++j)
      if (bp[j] < bp[i]) { double t = bp[i]; bp[i] = bp[j]; bp[j] = t; }
  double c1 = 0.0, c2 = 0.0, tb = 0.0, ab = 0.0;
  for (int p = 0; p < nb - 1; ++p) {
    double dwb = bp[p + 1] - bp[p];
    if (dwb < 1e-13) continue;
    for (int q = 0; q < CTB_NQ; ++q) {
      double xi = 0.5 * (1.0 + xq[q]), w = bp[p] + dwb * xi * xi * (3.0 - 2.0 * xi);
      double wf = (3.0 * dwb * xi * (1.0 - xi) * wq[q]) / wm, m2 = 1.0 - w / wm;
      double mu = (m2 > 1e-16) ? sqrt(m2) : 1e-8, ri = 0.0, ti = 0.0, ai = 0.0;
      ctb_film_rta(nl, nr, ni, dd, n_in, n_out, lam, mu, rev, &ri, &ti, &ai);
      c1 += 0.5 * ri * wf; c2 += 0.5 * ri * mu * wf; tb += ti * wf; ab += ai * wf;
    }
  }
  *c1_o = c1; *c2_o = c2; *tb_o = tb; *ab_o = ab;
}

int ctb_coupled_reflectance(int nl, const double *nr, const double *ni, const double *dd,
                            double n0, double ns, double lam, double th, double ssp, double sa, double *out9) {
  if (!out9) return -1;
  for (int i = 0; i < 9; ++i) out9[i] = 0.0;
  if (nl < 0 || nl > CTB_MAXL || (nl > 0 && (!nr || !dd))) return -1;
  if (!(n0 > 0.0 && ns > 0.0 && lam > 0.0 && th >= 0.0 && th < 0.5 * CTB_PI && ssp > 0.0 && sa > 0.0)) return -1;
  for (int j = 0; j < nl; ++j) {
    double n_i = ni ? ni[j] : 0.0;
    if (!(nr[j] > 0.0 && n_i >= 0.0 && dd[j] >= 0.0 && isfinite(nr[j]) && isfinite(n_i) && isfinite(dd[j]))) return -1;
  }
  if (!isfinite(n0 + ns + lam + th + ssp + sa)) return -1;

  double r01 = 0.0, t01 = 0.0, a01 = 0.0, xq[CTB_NQ] = {0.0}, wq[CTB_NQ] = {0.0};
  ctb_film_rta(nl, nr, ni, dd, n0, ns, lam, cos(th), 0, &r01, &t01, &a01);
  ctb_gl16(xq, wq);
  double c1_int = 0.0, c2_int = 0.0, tb10 = 0.0, ab10 = 0.0, c1_e = 0.0, c2_e = 0.0, tb01 = 0.0, ab01 = 0.0;
  ctb_hemisphere(nl, nr, ni, dd, ns, n0, lam, 1, xq, wq, &c1_int, &c2_int, &tb10, &ab10);
  ctb_hemisphere(nl, nr, ni, dd, n0, ns, lam, 0, xq, wq, &c1_e, &c2_e, &tb01, &ab01);

  double stp = sa + ssp, ap = ssp / stp, zr = 1.0 / stp;
  double d_bd = (2.0 * sa + ssp) / (3.0 * stp * stp), str_bd = sqrt(sa / d_bd);
  double qd = 1.0 / (d_bd * str_bd), ezr = exp(-zr * str_bd);
  double r_core0 = 0.5 * ap * ap * ((0.5 + 0.25 * qd) * ezr + (0.5 - 0.25 * qd) * exp(-(zr + 4.0 * d_bd) * str_bd));
  if (r_core0 < 0.0) r_core0 = 0.0;
  if (r_core0 > 0.999999) r_core0 = 0.999999;
  double dc1 = (1.0 - 2.0 * c1_int > 1e-6) ? (1.0 - 2.0 * c1_int) : 1e-6;
  double zv_f = zr + 4.0 * ((1.0 + 3.0 * c2_int) / dc1) * d_bd, cp = 0.25 * dc1, ce = 0.5 * (1.0 - 3.0 * c2_int);
  double r_bd_f = 0.5 * ap * ap * ((ce + cp * qd) * ezr + (ce - cp * qd) * exp(-zv_f * str_bd));
  if (r_bd_f < 0.0) r_bd_f = 0.0;

  double cav = 1.0 / (1.0 - (2.0 * c1_int) * r_core0);
  out9[0] = r01 + t01 * r_core0 * tb10 * cav;
  out9[1] = a01 + t01 * r_core0 * ab10 * cav;
  out9[2] = t01 * (1.0 - r_core0) * cav;
  out9[3] = r01; out9[4] = r01 + t01 * r_bd_f;
  out9[5] = c1_int; out9[6] = c2_int; out9[7] = r_core0;
  out9[8] = fabs(ns * ns * tb10 - n0 * n0 * tb01);
  return 0;
}

int ctb_selfcheck(void) {
  double nr[3] = {1.44, 1.08, 1.44}, ni0[3] = {0.0}, dd[3] = {78.0, 104.0, 78.0};
  double ob[9] = {0.0}, orr[9] = {0.0}, os0[9] = {0.0}, osz[9] = {0.0}, dz[3] = {0.0};
  if (ctb_coupled_reflectance(3, nr, ni0, dd, 1.0, 1.37, 450.0, 0.25, 4.8, 0.85, ob) != 0) return 1;
  if (ctb_coupled_reflectance(3, nr, ni0, dd, 1.0, 1.37, 650.0, 0.25, 4.2, 0.35, orr) != 0) return 2;
  if (ob[8] > 1e-13 || orr[8] > 1e-13 || fabs(ob[0] + ob[1] + ob[2] - 1.0) > 1e-13 || fabs(ob[1]) > 1e-13) return 3;
  if (ctb_coupled_reflectance(0, NULL, NULL, NULL, 1.0, 1.37, 520.0, 0.30, 4.5, 0.50, os0) != 0) return 4;
  if (ctb_coupled_reflectance(3, nr, ni0, dz, 1.0, 1.37, 520.0, 0.30, 4.5, 0.50, osz) != 0) return 5;
  if (fabs(os0[0] - osz[0]) > 1e-14) return 6;
  double ni_abs[3] = {0.015, 0.0, 0.030}, oa[9] = {0.0}, ni_bad[3] = {-0.02, 0.0, 0.0};
  if (ctb_coupled_reflectance(3, nr, ni_abs, dd, 1.0, 1.52, 530.0, 0.40, 3.5, 0.20, oa) != 0) return 7;
  if (oa[1] <= 1e-4 || oa[2] <= 1e-4 || fabs(oa[0] + oa[1] + oa[2] - 1.0) > 1e-12) return 8;
  if (ctb_coupled_reflectance(3, nr, ni_bad, dd, 1.0, 1.37, 530.0, 0.2, 3.5, 0.2, oa) == 0) return 9;
  return 0;
}

static inline double ctb_san(const double *x, int n, int idx, double dv) {
  return (!x || idx >= n || !isfinite(x[idx])) ? dv : x[idx];
}

int ctb_port(const double *x, int n, double *y, int m) {
  if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
  double u0 = tanh(0.3 * ctb_san(x, n, 0, 0.4)), u1 = tanh(0.3 * ctb_san(x, n, 1, -0.3));
  double u2 = tanh(0.3 * ctb_san(x, n, 2, 0.6));
  double nr[3] = {1.44 + 0.04 * u0, 1.06 + 0.03 * fabs(u1), 1.44 + 0.04 * u0}, ni[3] = {0.0};
  double dd[3] = {76.0 + 12.0 * u1, 104.0 + 16.0 * u2, 76.0 + 12.0 * u1}, th = 0.28 + 0.20 * u2;
  double ob[9] = {0.0}, og[9] = {0.0}, orr[9] = {0.0};
  if (ctb_coupled_reflectance(3, nr, ni, dd, 1.0, 1.37, 450.0, th, 5.2, 0.90, ob) != 0) return -2;
  if (ctb_coupled_reflectance(3, nr, ni, dd, 1.0, 1.37, 550.0, th, 4.8, 1.45, og) != 0) return -2;
  if (ctb_coupled_reflectance(3, nr, ni, dd, 1.0, 1.37, 650.0, th, 4.4, 0.70, orr) != 0) return -2;
  if (ob[8] > 1e-12 || fabs(ob[0] + ob[1] + ob[2] - 1.0) > 1e-12) return -2;
  double red_share = orr[0] / (orr[0] + og[0] + ob[0] + 1e-15);
  double out[10] = {ob[0], og[0], orr[0], red_share, ob[2], ob[3], ob[7], ob[5], ob[6], ob[8]};
  int k = (m < 10) ? m : 10;
  for (int i = 0; i < k; ++i) y[i] = out[i];
  return k;
}

#endif /* CTB_KERNEL_C */
