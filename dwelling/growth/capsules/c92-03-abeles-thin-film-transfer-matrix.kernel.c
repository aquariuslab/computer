#ifndef ABL_KERNEL_C
#define ABL_KERNEL_C

#include <math.h>
#include <stddef.h>

#define ABL_PI 3.14159265358979323846264338327950288
#define ABL_MAX_LAYERS 64

typedef struct abl_c64 { double re, im; } abl_c64_t;

static inline abl_c64_t abl_cmk(double r, double i) { abl_c64_t z = {r, i}; return z; }
static inline abl_c64_t abl_cadd(abl_c64_t a, abl_c64_t b) { return abl_cmk(a.re + b.re, a.im + b.im); }
static inline abl_c64_t abl_csub(abl_c64_t a, abl_c64_t b) { return abl_cmk(a.re - b.re, a.im - b.im); }
static inline abl_c64_t abl_cmul(abl_c64_t a, abl_c64_t b) {
  return abl_cmk(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
}
static inline double abl_cabs2(abl_c64_t a) { return a.re * a.re + a.im * a.im; }
static inline abl_c64_t abl_cdiv(abl_c64_t a, abl_c64_t b) {
  double s = fabs(b.re) + fabs(b.im);
  if (s <= 0.0) return abl_cmk(0.0, 0.0);
  double ar = a.re / s, ai = a.im / s, br = b.re / s, bi = b.im / s, d = br * br + bi * bi;
  return abl_cmk((ar * br + ai * bi) / d, (ai * br - ar * bi) / d);
}
static inline abl_c64_t abl_csqrt_phys(abl_c64_t z) {
  double r = hypot(z.re, z.im);
  if (r == 0.0) return abl_cmk(0.0, 0.0);
  double u = sqrt(0.5 * (r + fabs(z.re))), v = 0.5 * fabs(z.im) / u;
  double re = (z.re >= 0.0) ? u : v;
  double im = (z.re >= 0.0) ? ((z.im >= 0.0) ? v : -v) : ((z.im >= 0.0) ? u : -u);
  if (im < 0.0 || (im == 0.0 && re < 0.0)) { re = -re; im = -im; }
  return abl_cmk(re, im);
}
static inline abl_c64_t abl_admittance(abl_c64_t nt, double s, int pol, abl_c64_t *ncos) {
  abl_c64_t n2 = abl_cmul(nt, nt);
  *ncos = abl_csqrt_phys(abl_cmk(n2.re - s * s, n2.im));
  return (pol == 0) ? *ncos : abl_cdiv(n2, *ncos);
}

/* Overflow-free scaled Abeles 2x2 transfer matrix + non-tautological Maxwell Joule volume absorption
   A_Joule = sum_j (k0/eta0)*Im(eps_j)*int_0^{d_j} |E_total,j(z)|^2 dz. */
int abl_stack_eval(int n_layers, const double *n_re, const double *n_im,
                   const double *d_nm, double n0, double ns_re, double ns_im,
                   double lambda_nm, double theta_rad, int pol, double *out6) {
  if (!out6) return -1;
  for (int i = 0; i < 6; ++i) out6[i] = 0.0;
  if (n_layers < 0 || n_layers > ABL_MAX_LAYERS || (n_layers > 0 && (!n_re || !d_nm))) return -1;
  if (!isfinite(n0) || !isfinite(ns_re) || !isfinite(ns_im) ||
      !isfinite(lambda_nm) || !isfinite(theta_rad)) return -1;
  if (n0 <= 0.0 || ns_re <= 0.0 || ns_im < 0.0 || lambda_nm <= 0.0 ||
      theta_rad < 0.0 || theta_rad >= 0.5 * ABL_PI || (pol != 0 && pol != 1)) return -1;
  for (int j = 0; j < n_layers; ++j) {
    double nr = n_re[j], ni = n_im ? n_im[j] : 0.0, dj = d_nm[j];
    if (!isfinite(nr) || !isfinite(ni) || !isfinite(dj) || nr <= 0.0 || ni < 0.0 || dj < 0.0) return -1;
  }

  double snell_s = n0 * sin(theta_rad), cos0 = cos(theta_rad);
  double eta0 = (pol == 0) ? (n0 * cos0) : (n0 / cos0), k0 = (2.0 * ABL_PI) / lambda_nm;
  abl_c64_t la00[ABL_MAX_LAYERS] = {{0.0, 0.0}}, la01[ABL_MAX_LAYERS] = {{0.0, 0.0}};
  abl_c64_t la10[ABL_MAX_LAYERS] = {{0.0, 0.0}}, etaj[ABL_MAX_LAYERS] = {{0.0, 0.0}};
  abl_c64_t ncosj[ABL_MAX_LAYERS] = {{0.0, 0.0}};
  double n2_abs2[ABL_MAX_LAYERS] = {0.0}, a_ph[ABL_MAX_LAYERS] = {0.0}, b_ph[ABL_MAX_LAYERS] = {0.0};

  for (int j = 0; j < n_layers; ++j) {
    abl_c64_t nj = abl_cmk(n_re[j], n_im ? n_im[j] : 0.0), n2 = abl_cmul(nj, nj);
    n2_abs2[j] = abl_cabs2(n2);
    etaj[j] = abl_admittance(nj, snell_s, pol, &ncosj[j]);
    double a = k0 * d_nm[j] * ncosj[j].re, b = k0 * d_nm[j] * ncosj[j].im;
    if (b < 0.0) b = 0.0;
    a_ph[j] = a; b_ph[j] = b;
    double ch = 0.5 * (1.0 + ((b > 370.0) ? 0.0 : exp(-2.0 * b)));
    double sh = (b > 370.0) ? 0.5 : (-0.5 * expm1(-2.0 * b));
    double ca = cos(a), sa = sin(a);
    la00[j] = abl_cmk(ca * ch, -sa * sh);
    abl_c64_t mis = abl_cmk(ca * sh, -sa * ch);
    la01[j] = abl_cdiv(mis, etaj[j]);
    la10[j] = abl_cmul(mis, etaj[j]);
  }

  abl_c64_t suf[ABL_MAX_LAYERS + 1][4] = {{{0.0, 0.0}}};
  suf[n_layers][0] = abl_cmk(1.0, 0.0); suf[n_layers][3] = abl_cmk(1.0, 0.0);
  double log_sc = 0.0;
  for (int j = n_layers - 1; j >= 0; --j) {
    const abl_c64_t *nx = suf[j + 1];
    abl_c64_t u[4] = {
      abl_cadd(abl_cmul(la00[j], nx[0]), abl_cmul(la01[j], nx[2])),
      abl_cadd(abl_cmul(la00[j], nx[1]), abl_cmul(la01[j], nx[3])),
      abl_cadd(abl_cmul(la10[j], nx[0]), abl_cmul(la00[j], nx[2])),
      abl_cadd(abl_cmul(la10[j], nx[1]), abl_cmul(la00[j], nx[3]))
    };
    double nm = 0.0;
    for (int c = 0; c < 4; ++c) { double m = hypot(u[c].re, u[c].im); if (m > nm) nm = m; }
    if (nm <= 0.0) nm = 1.0;
    for (int c = 0; c < 4; ++c) suf[j][c] = abl_cmk(u[c].re / nm, u[c].im / nm);
    log_sc += b_ph[j] + log(nm);
  }

  abl_c64_t ncos_s = {0.0, 0.0}, eta_s = abl_admittance(abl_cmk(ns_re, ns_im), snell_s, pol, &ncos_s);
  abl_c64_t cb = abl_cadd(suf[0][0], abl_cmul(suf[0][1], eta_s));
  abl_c64_t cc = abl_cadd(suf[0][2], abl_cmul(suf[0][3], eta_s));
  abl_c64_t e0b = abl_cmk(eta0 * cb.re, eta0 * cb.im), den = abl_cadd(e0b, cc);
  abl_c64_t r_amp = abl_cdiv(abl_csub(e0b, cc), den);
  double t_sc = (log_sc > 740.0) ? 0.0 : exp(-log_sc);
  abl_c64_t t_amp = abl_cdiv(abl_cmk(2.0 * eta0 * t_sc, 0.0), den);

  double R = abl_cabs2(r_amp);
  double T = ((eta_s.re > 0.0) ? (eta_s.re / eta0) : 0.0) * abl_cabs2(t_amp);
  abl_c64_t det_tm = abl_csub(abl_cmul(suf[0][0], suf[0][3]), abl_cmul(suf[0][1], suf[0][2]));
  double e_m2sc = (2.0 * log_sc > 740.0) ? 0.0 : exp(-2.0 * log_sc);

  abl_c64_t e_in = abl_cmk(1.0 + r_amp.re, r_amp.im);
  abl_c64_t h_in = abl_cmk(eta0 * (1.0 - r_amp.re), -eta0 * r_amp.im);
  double a_joule = 0.0;
  for (int j = 0; j < n_layers; ++j) {
    double ni_j = n_im ? n_im[j] : 0.0, dj = d_nm[j];
    abl_c64_t bj = abl_cadd(suf[j + 1][0], abl_cmul(suf[j + 1][1], eta_s));
    abl_c64_t cj = abl_cadd(suf[j + 1][2], abl_cmul(suf[j + 1][3], eta_s));
    abl_c64_t ebj = abl_cmul(etaj[j], bj);
    abl_c64_t rho = abl_cdiv(abl_csub(ebj, cj), abl_cadd(ebj, cj));
    double eb = (b_ph[j] > 740.0) ? 0.0 : exp(-b_ph[j]);
    abl_c64_t pj = abl_cmk(eb * cos(a_ph[j]), eb * sin(a_ph[j]));
    abl_c64_t he = abl_cdiv(h_in, etaj[j]);
    abl_c64_t fp = abl_cmk(0.5 * (e_in.re + he.re), 0.5 * (e_in.im + he.im));
    abl_c64_t fm = abl_cmul(fp, abl_cmul(rho, pj));
    if (ni_j > 0.0 && dj > 0.0) {
      double b = b_ph[j], a = a_ph[j];
      double pp = abl_cabs2(fp) + abl_cabs2(fm), px = 2.0 * eb * (fp.re * fm.re + fp.im * fm.im);
      double ldec = (b > 1e-6) ? ((-expm1(-2.0 * b)) / (2.0 * k0 * ncosj[j].im))
                               : (dj * (1.0 - b + (2.0 / 3.0) * b * b));
      double iosc = (fabs(a) > 1e-6) ? (sin(a) / a) : (1.0 - (a * a) / 6.0);
      double tot_e2 = pp * ldec + dj * px * iosc;
      if (pol == 1) {
        tot_e2 += ((snell_s * snell_s) / n2_abs2[j]) * abl_cabs2(etaj[j]) * (pp * ldec - dj * px * iosc);
      }
      a_joule += (k0 * 2.0 * n_re[j] * ni_j / eta0) * tot_e2;
    }
    abl_c64_t fp_pj = abl_cmul(fp, pj);
    e_in = abl_cmul(fp_pj, abl_cmk(1.0 + rho.re, rho.im));
    h_in = abl_cmul(etaj[j], abl_cmul(fp_pj, abl_cmk(1.0 - rho.re, -rho.im)));
  }

  out6[0] = R; out6[1] = T; out6[2] = a_joule;
  out6[3] = 1.0 + (det_tm.re - e_m2sc); out6[4] = det_tm.im;
  out6[5] = atan2(r_amp.im, r_amp.re);
  return 0;
}

int abl_spectrum_chromaticity(int n_layers, const double *n_re, const double *n_im,
                              const double *d_nm, double n0, double ns_re, double ns_im,
                              double theta_rad, double *out5) {
  if (!out5) return -1;
  for (int i = 0; i < 5; ++i) out5[i] = 0.0;
  double band[3] = {0.0, 0.0, 0.0};
  for (int b = 0; b < 15; ++b) {
    double lam = 410.0 + 20.0 * (double)b, os[6] = {0.0}, op[6] = {0.0};
    if (abl_stack_eval(n_layers, n_re, n_im, d_nm, n0, ns_re, ns_im, lam, theta_rad, 0, os) != 0) return -1;
    if (abl_stack_eval(n_layers, n_re, n_im, d_nm, n0, ns_re, ns_im, lam, theta_rad, 1, op) != 0) return -1;
    band[b / 5] += 0.5 * (os[0] + op[0]) / 5.0;
  }
  double tot = band[0] + band[1] + band[2], cmax = band[0], cmin = band[0];
  for (int c = 1; c < 3; ++c) {
    if (band[c] > cmax) cmax = band[c];
    if (band[c] < cmin) cmin = band[c];
  }
  out5[0] = band[2]; out5[1] = band[1]; out5[2] = band[0];
  out5[3] = (tot > 1e-15) ? (band[2] / tot) : (1.0 / 3.0);
  out5[4] = (cmax > 1e-15) ? ((cmax - cmin) / cmax) : 0.0;
  return 0;
}

int abl_selfcheck(void) {
  double out[6] = {0.0};
  if (abl_stack_eval(0, NULL, NULL, NULL, 1.0, 1.44, 0.0, 550.0, atan(1.44), 1, out) != 0) return 1;
  if (out[0] > 1e-26 || fabs(out[0] + out[1] - 1.0) > 1e-13) return 2;
  double n1 = sqrt(1.56), d1 = 550.0 / (4.0 * n1), z0 = 0.0;
  if (abl_stack_eval(1, &n1, &z0, &d1, 1.0, 1.56, 0.0, 550.0, 0.0, 0, out) != 0) return 3;
  if (out[0] > 1e-26 || fabs(out[1] - 1.0) > 1e-13 || hypot(out[3] - 1.0, out[4]) > 1e-14) return 4;
  double ngap = 1.0, dgap = 2000.0;
  if (abl_stack_eval(1, &ngap, &z0, &dgap, 1.75, 1.52, 0.0, 550.0, 0.85, 1, out) != 0) return 5;
  if (fabs(out[0] + out[1] - 1.0) > 1e-13 || out[2] != 0.0 || hypot(out[3] - 1.0, out[4]) > 1e-14) return 6;
  double nm_r = 0.85, nm_i = 2.40, dm_op = 20000.0;
  if (abl_stack_eval(1, &nm_r, &nm_i, &dm_op, 1.0, 1.52, 0.0, 550.0, 0.40, 1, out) != 0) return 7;
  if (out[1] > 1e-30 || fabs(out[0] + out[2] - 1.0) > 1e-13 || hypot(out[3] - 1.0, out[4]) > 1e-14) return 8;
  double nr[6] = {1.56, 1.02, 1.56, 1.02, 1.56, 1.38};
  double ni_abs[6] = {0.008, 0.0, 0.015, 0.0, 0.025, 0.07}, dd[6] = {88.0, 132.0, 88.0, 132.0, 88.0, 95.0};
  for (int pol = 0; pol <= 1; ++pol) {
    if (abl_stack_eval(6, nr, ni_abs, dd, 1.0, 1.65, 0.12, 532.0, 0.45, pol, out) != 0) return 9;
    if (out[2] <= 1e-4 || fabs(out[0] + out[1] + out[2] - 1.0) > 1e-13) return 10;
  }
  double ni_bad[1] = {-0.05};
  if (abl_stack_eval(1, &n1, ni_bad, &d1, 1.0, 1.52, 0.0, 550.0, 0.2, 0, out) == 0) return 11;
  return 0;
}

static inline double abl_san(const double *x, int n, int idx, double dv) {
  return (!x || idx >= n || !isfinite(x[idx])) ? dv : x[idx];
}

int abl_port(const double *x, int n, double *y, int m) {
  if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
  double u0 = tanh(0.25 * abl_san(x, n, 0, 0.4)), u1 = tanh(0.25 * abl_san(x, n, 1, -0.3));
  double u2 = tanh(0.25 * abl_san(x, n, 2, 0.7)), u3 = tanh(0.25 * abl_san(x, n, 3, 0.2));
  double nr[4] = {1.54 + 0.06 * u0, 1.05 + 0.04 * fabs(u1), 1.54 + 0.06 * u0, 1.42 + 0.05 * u2};
  double ni[4] = {0.008, 0.0, 0.014, 0.004};
  double dd[4] = {92.0 + 25.0 * u1, 128.0 + 30.0 * u2, 92.0 + 25.0 * u1, 105.0 + 20.0 * u3};
  double theta = 0.42 + 0.32 * u3, lam = 530.0 + 70.0 * u0;
  double os[6] = {0.0}, op[6] = {0.0}, ch0[5] = {0.0}, ch1[5] = {0.0};
  if (abl_stack_eval(4, nr, ni, dd, 1.0, 1.50, 0.0, lam, theta, 0, os) != 0) return -2;
  if (abl_stack_eval(4, nr, ni, dd, 1.0, 1.50, 0.0, lam, theta, 1, op) != 0) return -2;
  if (fabs(os[0] + os[1] + os[2] - 1.0) > 1e-12 || fabs(op[0] + op[1] + op[2] - 1.0) > 1e-12) return -2;
  if (hypot(os[3] - 1.0, os[4]) > 1e-12 || hypot(op[3] - 1.0, op[4]) > 1e-12) return -2;
  if (abl_spectrum_chromaticity(4, nr, ni, dd, 1.0, 1.50, 0.0, 0.10, ch0) != 0) return -2;
  if (abl_spectrum_chromaticity(4, nr, ni, dd, 1.0, 1.50, 0.0, 0.95, ch1) != 0) return -2;
  double out[12] = {os[0], os[1], op[0], op[1], 0.5 * (os[0] + op[0]), 0.5 * (os[2] + op[2]),
                    ch0[3], ch1[3], ch0[4], ch1[4], os[5], op[5]};
  int k = (m < 12) ? m : 12;
  for (int i = 0; i < k; ++i) y[i] = out[i];
  return k;
}

#endif /* ABL_KERNEL_C */
