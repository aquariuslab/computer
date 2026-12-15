#ifndef HGP_HENYEY_GREENSTEIN_PHASE_SIMILARITY_H
#define HGP_HENYEY_GREENSTEIN_PHASE_SIMILARITY_H

#include <math.h>
#include <stddef.h>

#define HGP_PI 3.14159265358979323846264338327950288
#define HGP_NQ 32

static inline double hgp_phase_3d(double mu, double g) {
  double d = 1.0 + g * g - 2.0 * g * mu;
  if (d < 1e-30) d = 1e-30;
  return (1.0 - g * g) / (4.0 * HGP_PI * d * sqrt(d));
}

int hgp_cdf_invert(double g, double u, double *mu_out, double *cdf_check_out) {
  if (!mu_out) return -1;
  *mu_out = 0.0;
  if (cdf_check_out) *cdf_check_out = 0.0;
  if (!isfinite(g) || !isfinite(u) || fabs(g) >= 1.0 || u < 0.0 || u > 1.0) return -1;

  double den = 1.0 - g + 2.0 * g * u;
  double s = (1.0 - g * g) / den;
  double mu = (u <= 0.5) ? (-1.0 + ((1.0 + g) * u * (s + 1.0 + g)) / den)
                         : (1.0 - ((1.0 - g) * (1.0 - u) * (s + 1.0 - g)) / den);
  if (mu < -1.0) mu = -1.0;
  if (mu > 1.0) mu = 1.0;
  *mu_out = mu;

  if (cdf_check_out) {
    double d2 = (g >= 0.0) ? ((1.0 - g) * (1.0 - g) + 2.0 * g * (1.0 - mu))
                           : ((1.0 + g) * (1.0 + g) - 2.0 * g * (1.0 + mu));
    double d = sqrt((d2 > 1e-30) ? d2 : 1e-30);
    /* (1/d - 1/(1+g)) = ((1+g)^2 - d^2) / (d*(1+g)*(1+g+d)) = 2*g*(1+mu) / (d*(1+g)*(1+g+d)) */
    *cdf_check_out = ((1.0 - g) * (1.0 + mu)) / (d * (1.0 + g + d));
  }
  return 0;
}

static void hgp_gauss_legendre_32(double *nodes, double *weights) {
  const int n = HGP_NQ;
  const int m = n / 2;
  for (int i = 0; i < m; ++i) {
    double z = cos(HGP_PI * ((double)i + 0.75) / ((double)n + 0.5));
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

static inline double hgp_legendre_p(int l, double x) {
  if (l == 0) return 1.0;
  if (l == 1) return x;
  double p_prev = 1.0, p_cur = x;
  for (int k = 2; k <= l; ++k) {
    double p_next = ((2.0 * (double)k - 1.0) * x * p_cur - ((double)k - 1.0) * p_prev) / (double)k;
    p_prev = p_cur;
    p_cur = p_next;
  }
  return p_cur;
}

/* Complete elliptic integral E(k) via Gauss AGM given k^2 and complementary kc = sqrt(1 - k^2) */
static inline double hgp_elliptic_e_kc(double k2, double kc) {
  if (k2 <= 0.0) return 0.5 * HGP_PI;
  if (kc <= 0.0) return 1.0;
  double a = 1.0, b = kc, sum = 0.5 * k2, pow2 = 1.0;
  for (int it = 0; it < 9; ++it) {
    double c = 0.5 * (a - b), an = 0.5 * (a + b);
    b = sqrt(a * b); a = an;
    sum += pow2 * c * c; pow2 *= 2.0;
    if (fabs(c) < 1e-16) break;
  }
  return (0.5 * HGP_PI / a) * (1.0 - sum);
}

/* Entire-function rapidity map s = sqrt(1-g^2)*exp(tau), tau in [-atanh|g|, +atanh|g|],
   giving super-exponential Gauss-Legendre convergence even near |g| -> 0.99 */
int hgp_legendre_moments(double g, int max_l, double *moments_out) {
  if (!moments_out || !isfinite(g) || fabs(g) >= 0.995 || max_l < 0 || max_l > 12) return -1;
  double xq[HGP_NQ] = {0.0}, wq[HGP_NQ] = {0.0};
  hgp_gauss_legendre_32(xq, wq);
  for (int l = 0; l <= max_l; ++l) moments_out[l] = 0.0;

  if (fabs(g) < 1e-3) {
    for (int q = 0; q < HGP_NQ; ++q) {
      double wt = 2.0 * HGP_PI * hgp_phase_3d(xq[q], g) * wq[q];
      for (int l = 0; l <= max_l; ++l) moments_out[l] += wt * hgp_legendre_p(l, xq[q]);
    }
    return 0;
  }

  double ag = fabs(g);
  double tmax = 0.5 * log((1.0 + ag) / (1.0 - ag));
  double one_m_g2 = 1.0 - g * g;
  double pref = 0.5 * sqrt(one_m_g2) / ag;

  for (int p = 0; p < 2; ++p) {
    double ta = (p == 0) ? -tmax : 0.0;
    double tb = (p == 0) ? 0.0 : tmax;
    double mid = 0.5 * (ta + tb), half = 0.5 * (tb - ta);
    for (int q = 0; q < HGP_NQ; ++q) {
      double tau = mid + half * xq[q];
      double mu = (2.0 * g * g - one_m_g2 * expm1(2.0 * tau)) / (2.0 * g);
      if (mu > 1.0) mu = 1.0;
      if (mu < -1.0) mu = -1.0;
      double wt = pref * exp(-tau) * half * wq[q];
      for (int l = 0; l <= max_l; ++l) {
        moments_out[l] += wt * hgp_legendre_p(l, mu);
      }
    }
  }
  return 0;
}

/* S^2 spherical convolution via AGM azimuthal elliptic integral + composite rapidity panels */
static double hgp_s2_panel(double ta, double tb, int use_rap, double g1, double one_m_g12,
                           double pref1, double g2, double one_m_g22, double mu, double s_mu,
                           const double *xq, const double *wq) {
  if (tb <= ta + 1e-15) return 0.0;
  double mid = 0.5 * (ta + tb), half = 0.5 * (tb - ta), acc = 0.0;
  for (int q = 0; q < HGP_NQ; ++q) {
    double t = mid + half * xq[q];
    double mu1 = 0.0, w_mu1 = 0.0;
    if (use_rap) {
      mu1 = (2.0 * g1 * g1 - one_m_g12 * expm1(2.0 * t)) / (2.0 * g1);
      if (mu1 > 1.0) mu1 = 1.0;
      if (mu1 < -1.0) mu1 = -1.0;
      w_mu1 = (pref1 / (2.0 * HGP_PI)) * exp(-t) * half * wq[q];
    } else {
      mu1 = t;
      w_mu1 = hgp_phase_3d(mu1, g1) * half * wq[q];
    }
    double s1 = sqrt((1.0 - mu1 * mu1 > 0.0) ? (1.0 - mu1 * mu1) : 0.0);
    double ag2 = fabs(g2), mu_st = (g2 >= 0.0) ? mu : -mu;
    double cap_b = 2.0 * ag2 * s_mu * s1;
    double cap_a = 1.0 + g2 * g2 - 2.0 * ag2 * mu_st * mu1;
    double a_max = cap_a + cap_b;
    double den_c = (1.0 - mu_st * mu1) + s_mu * s1;
    double d_mu = mu_st - mu1, om_g2 = 1.0 - ag2;
    double a_min = om_g2 * om_g2 + ((den_c > 1e-30) ? (2.0 * ag2 * d_mu * d_mu / den_c) : 0.0);
    double k2 = (a_max > 0.0) ? (2.0 * cap_b / a_max) : 0.0;
    double kc = (a_max > 0.0) ? sqrt(a_min / a_max) : 1.0;
    double phi_int = (one_m_g22 / (4.0 * HGP_PI)) * (4.0 / (a_min * sqrt(a_max))) * hgp_elliptic_e_kc(k2, kc);
    acc += w_mu1 * phi_int;
  }
  return acc;
}

int hgp_s2_convolution(double g1, double g2, double mu, double *conv_out, double *exact_out) {
  if (!conv_out || !exact_out) return -1;
  *conv_out = 0.0;
  *exact_out = 0.0;
  if (!isfinite(g1) || !isfinite(g2) || !isfinite(mu)) return -1;
  if (fabs(g1) >= 0.98 || fabs(g2) >= 0.98 || mu < -1.0 || mu > 1.0) return -1;

  /* Use S^2 convolution commutativity so the sharper peak sits in the analytical rapidity map */
  if (fabs(g2) > fabs(g1)) { double tmp = g1; g1 = g2; g2 = tmp; }

  double xq[HGP_NQ] = {0.0}, wq[HGP_NQ] = {0.0};
  hgp_gauss_legendre_32(xq, wq);
  double s_mu = sqrt((1.0 - mu * mu > 0.0) ? (1.0 - mu * mu) : 0.0);
  double one_m_g22 = 1.0 - g2 * g2;

  int use_rap = (fabs(g1) >= 1e-3);
  double ag1 = fabs(g1);
  double tmax = use_rap ? (0.5 * log((1.0 + ag1) / (1.0 - ag1))) : 1.0;
  double one_m_g12 = 1.0 - g1 * g1;
  double pref1 = use_rap ? (0.5 * sqrt(one_m_g12) / ag1) : 1.0;

  double mu_star = (g2 >= 0.0) ? mu : -mu;
  double t_star = 0.0;
  if (use_rap) {
    double s2_star = (1.0 - ag1) * (1.0 - ag1) + 2.0 * ag1 * (1.0 - ((g1 >= 0.0) ? mu_star : -mu_star));
    if (s2_star < 1e-30) s2_star = 1e-30;
    t_star = 0.5 * log(s2_star / one_m_g12);
  } else {
    t_star = mu_star;
  }
  if (t_star < -tmax) t_star = -tmax;
  if (t_star > tmax) t_star = tmax;

  double dlt = (0.18 * (1.0 - fabs(g2)) + 1e-4) * (use_rap ? (0.35 + 0.15 * tmax) : 1.0);
  double bp[14] = {
    -tmax, -0.5 * tmax, 0.0, 0.5 * tmax, tmax,
    t_star - 8.0 * dlt, t_star - 2.0 * dlt, t_star - 0.4 * dlt, t_star - 0.06 * dlt,
    t_star, t_star + 0.06 * dlt, t_star + 0.4 * dlt, t_star + 2.0 * dlt, t_star + 8.0 * dlt
  };
  for (int i = 0; i < 14; ++i) {
    if (bp[i] < -tmax) bp[i] = -tmax;
    if (bp[i] > tmax) bp[i] = tmax;
  }
  for (int i = 0; i < 13; ++i)
    for (int j = i + 1; j < 14; ++j)
      if (bp[j] < bp[i]) { double tmp = bp[i]; bp[i] = bp[j]; bp[j] = tmp; }
  double acc = 0.0;
  for (int p = 0; p < 13; ++p) {
    acc += hgp_s2_panel(bp[p], bp[p + 1], use_rap, g1, one_m_g12, pref1, g2, one_m_g22, mu, s_mu, xq, wq);
  }
  *conv_out = acc;
  *exact_out = hgp_phase_3d(mu, g1 * g2);
  return 0;
}

int hgp_similarity_transform(double sigma_s, double sigma_a, double g, double *out7) {
  if (!out7) return -1;
  for (int i = 0; i < 7; ++i) out7[i] = 0.0;
  if (!isfinite(sigma_s) || !isfinite(sigma_a) || !isfinite(g)) return -1;
  if (sigma_s < 0.0 || sigma_a < 0.0 || (sigma_s + sigma_a) <= 0.0 || fabs(g) >= 1.0) return -1;

  double f = g * g;
  double g_de = g / (1.0 + g);
  double ss_de = (1.0 - f) * sigma_s;
  double st_prime = sigma_a + sigma_s * (1.0 - g);

  out7[0] = ss_de;
  out7[1] = sigma_a;
  out7[2] = g_de;
  out7[3] = st_prime;
  out7[4] = sqrt(3.0 * sigma_a * st_prime);
  out7[5] = (st_prime > 0.0) ? (sigma_s * (1.0 - g) / st_prime) : 0.0;
  out7[6] = f;
  return 0;
}

int hgp_selfcheck(void) {
  double gs[3] = {0.88, -0.65, 0.0};
  for (int i = 0; i < 3; ++i) {
    double mom[9] = {0.0};
    if (hgp_legendre_moments(gs[i], 8, mom) != 0) return 1;
    double gp = 1.0;
    for (int l = 0; l <= 8; ++l) {
      if (fabs(mom[l] - gp) > 1e-13) return 2;
      gp *= gs[i];
    }
  }
  for (int k = 0; k <= 10; ++k) {
    double u = 0.1 * (double)k, mu = 0.0, u_chk = 0.0;
    if (hgp_cdf_invert(0.85, u, &mu, &u_chk) != 0 || fabs(u - u_chk) > 1e-13) return 3;
    if (hgp_cdf_invert(-0.73, u, &mu, &u_chk) != 0 || fabs(u - u_chk) > 1e-13) return 4;
  }
  double c_val = 0.0, e_val = 0.0;
  if (hgp_s2_convolution(0.85, -0.70, 0.35, &c_val, &e_val) != 0) return 5;
  if (fabs(c_val - e_val) > 1e-13) return 6;
  if (hgp_s2_convolution(0.0011, 0.72, -0.35, &c_val, &e_val) != 0 || fabs(c_val - e_val) > 1e-13) return 6;
  if (hgp_s2_convolution(0.97, -0.97, 0.42, &c_val, &e_val) != 0 || fabs(c_val - e_val) > 1e-13) return 6;

  double tr[7] = {0.0};
  if (hgp_similarity_transform(14.0, 0.35, 0.86, tr) != 0) return 7;
  if (fabs((tr[1] + tr[0] * (1.0 - tr[2])) - tr[3]) > 1e-13) return 8;

  if (hgp_similarity_transform(10.0, 0.2, 1.02, tr) == 0) return 9;
  if (hgp_similarity_transform(-1.0, 0.2, 0.5, tr) == 0) return 10;
  return 0;
}

static inline double hgp_san(const double *x, int n, int idx, double dv) {
  return (!x || idx >= n || !isfinite(x[idx])) ? dv : x[idx];
}

int hgp_port(const double *x, int n, double *y, int m) {
  if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
  double g1 = 0.82 * tanh(0.4 * hgp_san(x, n, 0, 1.4));
  double g2 = 0.75 * tanh(0.4 * hgp_san(x, n, 1, 0.8));
  double ss = 12.0 + 8.0 * tanh(0.3 * hgp_san(x, n, 2, 0.5));
  double sa = 0.45 + 0.35 * tanh(0.3 * hgp_san(x, n, 3, -0.2));
  double u_cdf = 0.5 + 0.45 * tanh(0.5 * hgp_san(x, n, 4, 0.3));

  double mom[6] = {0.0}, tr[7] = {0.0};
  double mu_inv = 0.0, cdf_chk = 0.0, conv_v = 0.0, exact_v = 0.0;
  if (hgp_legendre_moments(g1, 5, mom) != 0) return -2;
  if (fabs(mom[0] - 1.0) > 1e-12 || fabs(mom[1] - g1) > 1e-12) return -2;
  if (hgp_similarity_transform(ss, sa, g1, tr) != 0) return -2;
  if (fabs((tr[1] + tr[0] * (1.0 - tr[2])) - tr[3]) > 1e-12) return -2;
  if (hgp_cdf_invert(g1, u_cdf, &mu_inv, &cdf_chk) != 0) return -2;
  if (fabs(u_cdf - cdf_chk) > 1e-12) return -2;
  if (hgp_s2_convolution(g1, g2, 0.4, &conv_v, &exact_v) != 0) return -2;
  if (fabs(conv_v - exact_v) > 1e-11) return -2;

  double out[10] = {mom[0], mom[1], mom[2], tr[3], tr[4], tr[5],
                    mu_inv, conv_v, g1 * g2, tr[2]};
  int k = (m < 10) ? m : 10;
  for (int i = 0; i < k; ++i) y[i] = out[i];
  return k;
}

#endif /* HGP_HENYEY_GREENSTEIN_PHASE_SIMILARITY_H */
