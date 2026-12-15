#ifndef BDP_BETTER_DIPOLE_BSSRDF_DIFFUSION_H
#define BDP_BETTER_DIPOLE_BSSRDF_DIFFUSION_H

#include <math.h>
#include <stddef.h>

#define BDP_PI 3.14159265358979323846264338327950288
#define BDP_NQ 24

static void bdp_gauss_legendre_24(double *nodes, double *weights) {
  const int n = BDP_NQ, m = n / 2;
  for (int i = 0; i < m; ++i) {
    double z = cos(BDP_PI * ((double)i + 0.75) / ((double)n + 0.5));
    double pp = 1.0;
    for (int it = 0; it < 12; ++it) {
      double p1 = 1.0, p2 = 0.0;
      for (int j = 1; j <= n; ++j) {
        double p3 = p2;
        p2 = p1;
        p1 = ((2.0 * (double)j - 1.0) * z * p2 - ((double)j - 1.0) * p3) / (double)j;
      }
      pp = (double)n * (z * p1 - p2) / (z * z - 1.0);
      double dz = p1 / pp;
      z -= dz;
      if (fabs(dz) < 1e-15) break;
    }
    double w = 2.0 / ((1.0 - z * z) * pp * pp);
    nodes[i] = -z;
    nodes[n - 1 - i] = z;
    weights[i] = w;
    weights[n - 1 - i] = w;
  }
}

/* Pure ISO C11 J_0(x) accurate to < 3e-16 across ALL x in (-inf, +inf):
   64-pt periodic midpoint Fourier quadrature for |x| < 30, 12-term Hankel asymptotic series for |x| >= 30. */
static inline double bdp_bessel_j0(double x) {
  double ax = fabs(x);
  if (ax < 30.0) {
    const int m = 64;
    double h = BDP_PI / (double)m, sum = 0.0;
    for (int k = 0; k < m; ++k) sum += cos(ax * sin(((double)k + 0.5) * h));
    return sum / (double)m;
  }
  double p0 = 1.0, q0 = 0.0, t = 1.0, inv8x = 1.0 / (8.0 * ax);
  for (int n = 1; n <= 12; ++n) {
    double odd = 2.0 * (double)n - 1.0;
    t *= (odd * odd * inv8x) / (double)n;
    if (n & 1) q0 += ((n & 2) ? t : -t);
    else p0 += ((n & 2) ? -t : t);
  }
  double chi = ax - 0.25 * BDP_PI;
  return sqrt(2.0 / (BDP_PI * ax)) * (p0 * cos(chi) - q0 * sin(chi));
}

/* Unpolarized Fresnel reflectance for cosine mu in [0,1] crossing n_in -> n_out with ratio eta_rel = n_out/n_in */
static inline double bdp_fresnel_unpol(double mu, double eta_rel) {
  double s2_t = (1.0 - mu * mu) / (eta_rel * eta_rel);
  if (s2_t >= 1.0) return 1.0;
  double mu_t = sqrt(1.0 - s2_t);
  double rs = (mu - eta_rel * mu_t) / (mu + eta_rel * mu_t);
  double rp = (eta_rel * mu - mu_t) / (eta_rel * mu + mu_t);
  return 0.5 * (rs * rs + rp * rp);
}

/* Exact internal hemispherical Fresnel moments C1, C2 for tissue->air (eta = n_int / n_ext > 0) */
int bdp_fresnel_moments(double eta, double *out4) {
  if (!out4) return -1;
  for (int i = 0; i < 4; ++i) out4[i] = 0.0;
  if (!isfinite(eta) || eta <= 0.05 || eta > 10.0) return -1;
  double xq[BDP_NQ] = {0.0}, wq[BDP_NQ] = {0.0};
  bdp_gauss_legendre_24(xq, wq);

  /* Internal tissue -> external air: relative ratio is 1/eta */
  double inv_eta = 1.0 / eta;
  double mu_c = (eta > 1.0) ? sqrt(1.0 - inv_eta * inv_eta) : 0.0;
  /* TIR contribution on [0, mu_c]: R_F == 1, int_0^{mu_c} mu^k dmu = mu_c^{k+1}/(k+1) */
  double c1_int = 0.5 * mu_c * mu_c;
  double c2_int = (mu_c * mu_c * mu_c) / 3.0;

  double mid = 0.5, half = 0.5;
  for (int q = 0; q < BDP_NQ; ++q) {
    double t = mid + half * xq[q];
    double mu = mu_c + (1.0 - mu_c) * t * t;
    double dmu = 2.0 * (1.0 - mu_c) * t * half * wq[q];
    double rf = bdp_fresnel_unpol(mu, inv_eta) * dmu;
    c1_int += rf * mu;
    c2_int += rf * mu * mu;
  }

  /* External air -> internal tissue: relative ratio is eta (TIR if eta < 1) */
  double mu_ce = (eta < 1.0) ? sqrt(1.0 - eta * eta) : 0.0;
  double c1_ext = 0.5 * mu_ce * mu_ce;
  for (int q = 0; q < BDP_NQ; ++q) {
    double t = mid + half * xq[q];
    double mu = mu_ce + (1.0 - mu_ce) * t * t;
    double dmu = 2.0 * (1.0 - mu_ce) * t * half * wq[q];
    c1_ext += bdp_fresnel_unpol(mu, eta) * mu * dmu;
  }

  out4[0] = c1_int;
  out4[1] = c2_int;
  out4[2] = 2.0 * c1_int;
  out4[3] = 2.0 * c1_ext;
  return 0;
}

/* Evaluate d'Eon Better-Dipole & Jensen Dipole radial profiles R_d(r) and Sommerfeld-Hankel MTF(k) */
int bdp_eval_profile(double sigma_sp, double sigma_a, double eta, double r, double k_freq, double *out6) {
  if (!out6) return -1;
  for (int i = 0; i < 6; ++i) out6[i] = 0.0;
  if (!isfinite(sigma_sp) || !isfinite(sigma_a) || !isfinite(eta) ||
      !isfinite(r) || !isfinite(k_freq)) return -1;
  if (sigma_sp <= 0.0 || sigma_a <= 0.0 || eta <= 0.05 || eta > 10.0 || r < 0.0 || k_freq < 0.0) return -1;

  double fm[4] = {0.0};
  if (bdp_fresnel_moments(eta, fm) != 0) return -1;
  double c1 = fm[0], c2 = fm[1];

  double stp = sigma_a + sigma_sp;
  double alpha_p = sigma_sp / stp;
  double zr = 1.0 / stp;

  /* Classical Jensen (2001) dipole */
  double d_cl = 1.0 / (3.0 * stp);
  double str_cl = sqrt(sigma_a / d_cl);
  double a_cl = (1.0 + 2.0 * c1) / (1.0 - 2.0 * c1);
  double zv_cl = zr + 4.0 * a_cl * d_cl;
  double dr = hypot(r, zr), dv_cl = hypot(r, zv_cl);
  double rd_cl = (alpha_p / (4.0 * BDP_PI)) *
                 (zr * (str_cl * dr + 1.0) * exp(-str_cl * dr) / (dr * dr * dr) +
                  zv_cl * (str_cl * dv_cl + 1.0) * exp(-str_cl * dv_cl) / (dv_cl * dv_cl * dv_cl));
  double q_cl = hypot(str_cl, k_freq);
  double mtf_cl = 0.5 * alpha_p * (exp(-zr * q_cl) + exp(-zv_cl * q_cl));

  /* d'Eon (2012) Better-Dipole with Grosjean modified diffusion D */
  double d_bd = (2.0 * sigma_a + sigma_sp) / (3.0 * stp * stp);
  double str_bd = sqrt(sigma_a / d_bd);
  double a_bd = (1.0 + 3.0 * c2) / (1.0 - 2.0 * c1);
  double zv_bd = zr + 4.0 * a_bd * d_bd;
  double dv_bd = hypot(r, zv_bd);
  double c_phi = 0.25 * (1.0 - 2.0 * c1);
  double c_e = 0.5 * (1.0 - 3.0 * c2);

  double term_r = (c_e * zr * (str_bd * dr + 1.0) / (dr * dr) + c_phi / d_bd) * exp(-str_bd * dr) / dr;
  double term_v = (c_e * zv_bd * (str_bd * dv_bd + 1.0) / (dv_bd * dv_bd) - c_phi / d_bd) *
                  exp(-str_bd * dv_bd) / dv_bd;
  double rd_bd = (alpha_p * alpha_p / (4.0 * BDP_PI)) * (term_r + term_v);

  double q_bd = hypot(str_bd, k_freq);
  double w_plus = c_e + c_phi / (d_bd * q_bd);
  double w_minus = c_e - c_phi / (d_bd * q_bd);
  double mtf_bd = 0.5 * alpha_p * alpha_p * (w_plus * exp(-zr * q_bd) + w_minus * exp(-zv_bd * q_bd));

  out6[0] = rd_bd;
  out6[1] = rd_cl;
  out6[2] = mtf_bd;
  out6[3] = mtf_cl;
  out6[4] = d_bd;
  out6[5] = str_bd;
  return 0;
}

/* 2D Hankel quadrature: 6 log-radial near-field panels + phase-resolved outer panels */
int bdp_hankel_quadrature(double sigma_sp, double sigma_a, double eta, double k_freq,
                          double *quad_bd_out, double *quad_cl_out) {
  if (!quad_bd_out || !quad_cl_out) return -1;
  double probe[6] = {0.0};
  if (bdp_eval_profile(sigma_sp, sigma_a, eta, 0.1, k_freq, probe) != 0) return -1;

  double xq[BDP_NQ] = {0.0}, wq[BDP_NQ] = {0.0};
  bdp_gauss_legendre_24(xq, wq);
  double r_scale = 1.0 / (sigma_a + sigma_sp);
  double str_min = sqrt(3.0 * sigma_a * (sigma_a + sigma_sp));
  if (probe[5] < str_min) str_min = probe[5];
  double r_max = 42.0 / str_min;
  double r_mid = 6.0 * r_scale;
  if (r_mid > 0.5 * r_max) r_mid = 0.5 * r_max;
  double u_mid = log(1.0 + r_mid / r_scale);

  double sum_bd = 0.0, sum_cl = 0.0;
  for (int p = 0; p < 6; ++p) {
    double ua = (u_mid * (double)p) / 6.0, ub = (u_mid * (double)(p + 1)) / 6.0;
    double mid = 0.5 * (ua + ub), half = 0.5 * (ub - ua);
    for (int q = 0; q < BDP_NQ; ++q) {
      double u = mid + half * xq[q], eu = exp(u);
      double r = r_scale * (eu - 1.0), dr = r_scale * eu * half * wq[q], ev[6] = {0.0};
      if (bdp_eval_profile(sigma_sp, sigma_a, eta, r, k_freq, ev) != 0) return -1;
      double j0v = (k_freq == 0.0) ? 1.0 : bdp_bessel_j0(k_freq * r);
      double kern = 2.0 * BDP_PI * r * j0v * dr;
      sum_bd += kern * ev[0]; sum_cl += kern * ev[1];
    }
  }
  int n_out = 8 + (int)((k_freq * (r_max - r_mid)) / 6.0);
  if (n_out > 64) n_out = 64;
  for (int p = 0; p < n_out; ++p) {
    double ra = r_mid + ((r_max - r_mid) * (double)p) / (double)n_out;
    double rb = r_mid + ((r_max - r_mid) * (double)(p + 1)) / (double)n_out;
    double mid = 0.5 * (ra + rb), half = 0.5 * (rb - ra);
    for (int q = 0; q < BDP_NQ; ++q) {
      double r = mid + half * xq[q], dr = half * wq[q], ev[6] = {0.0};
      if (bdp_eval_profile(sigma_sp, sigma_a, eta, r, k_freq, ev) != 0) return -1;
      double j0v = (k_freq == 0.0) ? 1.0 : bdp_bessel_j0(k_freq * r);
      double kern = 2.0 * BDP_PI * r * j0v * dr;
      sum_bd += kern * ev[0]; sum_cl += kern * ev[1];
    }
  }
  *quad_bd_out = sum_bd;
  *quad_cl_out = sum_cl;
  return 0;
}

int bdp_selfcheck(void) {
  /* 1. Clausius-Kirchhoff n^2 Fresnel etendue reciprocity: 1 - F_int == (1 - F_ext) / eta^2 */
  double etas[3] = {1.36, 1.48, 0.80};
  for (int i = 0; i < 3; ++i) {
    double fm[4] = {0.0};
    if (bdp_fresnel_moments(etas[i], fm) != 0) return 1;
    double lhs = 1.0 - fm[2];
    double rhs = (1.0 - fm[3]) / (etas[i] * etas[i]);
    if (fabs(lhs - rhs) > 1e-14) return 2;
  }
  /* 2. Exact Sommerfeld-Hankel duality at k=0 (total albedo) and k=0.65 (spatial MTF) */
  double ev0[6] = {0.0}, evk[6] = {0.0};
  double qbd0 = 0.0, qcl0 = 0.0, qbdk = 0.0, qclk = 0.0;
  if (bdp_eval_profile(4.2, 0.18, 1.38, 0.25, 0.0, ev0) != 0) return 3;
  if (bdp_hankel_quadrature(4.2, 0.18, 1.38, 0.0, &qbd0, &qcl0) != 0) return 4;
  if (fabs(qbd0 - ev0[2]) > 1e-12 || fabs(qcl0 - ev0[3]) > 1e-12) return 5;
  if (ev0[0] <= 0.0 || ev0[2] <= 0.0 || ev0[2] >= 1.0) return 6;

  if (bdp_eval_profile(4.2, 0.18, 1.38, 0.25, 0.65, evk) != 0) return 7;
  if (bdp_hankel_quadrature(4.2, 0.18, 1.38, 0.65, &qbdk, &qclk) != 0) return 8;
  if (fabs(qbdk - evk[2]) > 1e-12 || fabs(qclk - evk[3]) > 1e-12) return 9;
  /* Weakly absorbing, high-k oscillatory tail (kr > 260) */
  if (bdp_eval_profile(0.8, 0.02, 1.38, 0.25, 1.5, evk) != 0) return 9;
  if (bdp_hankel_quadrature(0.8, 0.02, 1.38, 1.5, &qbdk, &qclk) != 0) return 9;
  if (fabs(qbdk - evk[2]) > 1e-12 || fabs(qclk - evk[3]) > 1e-12) return 9;

  /* 3. Negative control: non-positive absorption or scattering rejected */
  if (bdp_eval_profile(-1.0, 0.2, 1.38, 0.1, 0.0, ev0) == 0) return 10;
  if (bdp_eval_profile(2.0, 0.0, 1.38, 0.1, 0.0, ev0) == 0) return 11;
  return 0;
}

static inline double bdp_san(const double *x, int n, int idx, double dv) {
  return (!x || idx >= n || !isfinite(x[idx])) ? dv : x[idx];
}

int bdp_port(const double *x, int n, double *y, int m) {
  if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
  double ssp = 3.8 + 2.4 * tanh(0.35 * bdp_san(x, n, 0, 0.6));
  double sa_r = 0.08 + 0.06 * tanh(0.35 * bdp_san(x, n, 1, -0.4)); /* translucent red channel */
  double sa_b = 1.15 + 0.65 * tanh(0.35 * bdp_san(x, n, 2, 0.5));  /* anthocyanin-absorbed blue channel */
  double eta = 1.38 + 0.08 * tanh(0.35 * bdp_san(x, n, 3, 0.2));
  double r = 0.35 + 0.25 * tanh(0.35 * bdp_san(x, n, 4, 0.1));

  double fm[4] = {0.0}, ev_r[6] = {0.0}, ev_b[6] = {0.0};
  if (bdp_fresnel_moments(eta, fm) != 0) return -2;
  if (fabs((1.0 - fm[2]) - (1.0 - fm[3]) / (eta * eta)) > 1e-13) return -2;
  if (bdp_eval_profile(ssp, sa_r, eta, r, 0.5, ev_r) != 0) return -2;
  if (bdp_eval_profile(ssp, sa_b, eta, r, 0.5, ev_b) != 0) return -2;
  double r_tot_red = 0.0, cl_tot_red = 0.0, ev_r0[6] = {0.0}, ev_b0[6] = {0.0};
  if (bdp_eval_profile(ssp, sa_r, eta, r, 0.0, ev_r0) != 0) return -2;
  if (bdp_eval_profile(ssp, sa_b, eta, r, 0.0, ev_b0) != 0) return -2;
  if (bdp_hankel_quadrature(ssp, sa_r, eta, 0.0, &r_tot_red, &cl_tot_red) != 0) return -2;
  if (fabs(r_tot_red - ev_r0[2]) > 1e-10) return -2;

  double red_share = ev_r0[2] / (ev_r0[2] + 0.5 * (ev_r0[2] + ev_b0[2]) + ev_b0[2] + 1e-15);
  double out[10] = {ev_r[0], ev_b[0], ev_r0[2], ev_b0[2], ev_r[2],
                    fm[0], fm[1], ev_r[4], ev_r[5], red_share};
  int k = (m < 10) ? m : 10;
  for (int i = 0; i < k; ++i) y[i] = out[i];
  return k;
}

#endif /* BDP_BETTER_DIPOLE_BSSRDF_DIFFUSION_H */
