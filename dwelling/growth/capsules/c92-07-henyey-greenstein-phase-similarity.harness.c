#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

extern int hgp_cdf_invert(double g, double u, double *mu_out, double *cdf_check_out);
extern int hgp_legendre_moments(double g, int max_l, double *moments_out);
extern int hgp_s2_convolution(double g1, double g2, double mu, double *conv_out, double *exact_out);
extern int hgp_similarity_transform(double sigma_s, double sigma_a, double g, double *out7);
extern int hgp_selfcheck(void);
extern int hgp_port(const double *x, int n, double *y, int m);

static uint64_t rng_next(uint64_t *st) {
  uint64_t z = (*st += 0x9e3779b97f4a7c15ULL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
  return z ^ (z >> 31);
}
static double rng_u01(uint64_t *st) {
  return (double)(rng_next(st) >> 11) * (1.0 / 9007199254740992.0);
}

static void gl_pos_streams(int ns, double *mu, double *wt) {
  const double pi = 3.14159265358979323846264338327950288;
  int n = 2 * ns;
  for (int i = 0; i < ns; ++i) {
    double z = cos(pi * ((double)i + 0.75) / ((double)n + 0.5)), pp = 1.0;
    for (int it = 0; it < 12; ++it) {
      double p1 = 1.0, p2 = 0.0;
      for (int j = 1; j <= n; ++j) {
        double p3 = p2; p2 = p1;
        p1 = ((2.0 * (double)j - 1.0) * z * p2 - ((double)j - 1.0) * p3) / (double)j;
      }
      pp = (double)n * (z * p1 - p2) / (z * z - 1.0);
      double dz = p1 / pp; z -= dz;
      if (fabs(dz) < 1e-15) break;
    }
    mu[ns - 1 - i] = z;
    wt[ns - 1 - i] = 2.0 / ((1.0 - z * z) * pp * pp);
  }
}

/* Converged 2*NS-stream (S_16 / S_24 Gauss-Legendre Discrete Ordinates) Boltzmann Slab Transport Oracle
   via Redheffer matrix adding-doubling from an optically thin slice dz = thick / 2^15! */
static double sn_boltzmann_slab_reflectance(int ns, double ss, double sa, double g, double thick,
                                            int mode_lin, double *r_norm_out) {
  double mu[12] = {0.0}, wt[12] = {0.0};
  gl_pos_streams(ns, mu, wt);
  double p_pp[12][12] = {{0.0}}, p_pm[12][12] = {{0.0}};

  for (int i = 0; i < ns; ++i) {
    double row_sum = 0.0;
    double si = sqrt((1.0 - mu[i] * mu[i] > 0.0) ? (1.0 - mu[i] * mu[i]) : 0.0);
    for (int j = 0; j < ns; ++j) {
      double f_pp = 0.0, f_pm = 0.0;
      if (mode_lin) {
        /* Unclamped Eddington linear phase 1 + 3*g_DE*mu_i*mu_j preserves exact <mu> = g_DE */
        f_pp = 1.0 + 3.0 * g * mu[i] * mu[j];
        f_pm = 1.0 - 3.0 * g * mu[i] * mu[j];
      } else {
        /* Exact positive azimuthal midpoint quadrature of 3D HG phase kernel over phi in [0, pi] */
        const double pi = 3.14159265358979323846264338327950288;
        double sj = sqrt((1.0 - mu[j] * mu[j] > 0.0) ? (1.0 - mu[j] * mu[j]) : 0.0);
        for (int q = 0; q < 32; ++q) {
          double cphi = cos(pi * ((double)q + 0.5) / 32.0);
          double c_pp = mu[i] * mu[j] + si * sj * cphi;
          double c_pm = -mu[i] * mu[j] + si * sj * cphi;
          double d_pp = 1.0 + g * g - 2.0 * g * c_pp;
          double d_pm = 1.0 + g * g - 2.0 * g * c_pm;
          f_pp += ((1.0 - g * g) / (d_pp * sqrt(d_pp))) / 32.0;
          f_pm += ((1.0 - g * g) / (d_pm * sqrt(d_pm))) / 32.0;
        }
      }
      p_pp[i][j] = 0.5 * f_pp * wt[j];
      p_pm[i][j] = 0.5 * f_pm * wt[j];
      row_sum += p_pp[i][j] + p_pm[i][j];
    }
    if (!mode_lin) {
      for (int j = 0; j < ns; ++j) { p_pp[i][j] /= row_sum; p_pm[i][j] /= row_sum; }
    }
  }

  double dz = thick / 32768.0, st = ss + sa;
  double R[12][12] = {{0.0}}, T[12][12] = {{0.0}};
  for (int i = 0; i < ns; ++i) {
    for (int j = 0; j < ns; ++j) {
      R[i][j] = (dz / mu[i]) * ss * p_pm[i][j];
      T[i][j] = ((i == j) ? (1.0 - (dz / mu[i]) * st) : 0.0) + (dz / mu[i]) * ss * p_pp[i][j];
    }
  }
  for (int lv = 0; lv < 15; ++lv) {
    double a[12][24] = {{0.0}};
    for (int i = 0; i < ns; ++i) {
      for (int j = 0; j < ns; ++j) {
        double r2 = 0.0;
        for (int k = 0; k < ns; ++k) r2 += R[i][k] * R[k][j];
        a[i][j] = ((i == j) ? 1.0 : 0.0) - r2;
        a[i][ns + j] = T[i][j];
      }
    }
    for (int c = 0; c < ns; ++c) {
      int p = c;
      for (int r = c + 1; r < ns; ++r) if (fabs(a[r][c]) > fabs(a[p][c])) p = r;
      for (int k = c; k < 2 * ns; ++k) { double tmp = a[c][k]; a[c][k] = a[p][k]; a[p][k] = tmp; }
      for (int r = 0; r < ns; ++r) {
        if (r == c) continue;
        double f = a[r][c] / a[c][c];
        for (int k = c; k < 2 * ns; ++k) a[r][k] -= f * a[c][k];
      }
      for (int k = ns; k < 2 * ns; ++k) a[c][k] /= a[c][c];
    }
    double X[12][12] = {{0.0}}, RX[12][12] = {{0.0}}, Rn[12][12] = {{0.0}}, Tn[12][12] = {{0.0}};
    for (int i = 0; i < ns; ++i) for (int j = 0; j < ns; ++j) X[i][j] = a[i][ns + j];
    for (int i = 0; i < ns; ++i)
      for (int j = 0; j < ns; ++j)
        for (int k = 0; k < ns; ++k) {
          Tn[i][j] += T[i][k] * X[k][j];
          RX[i][j] += R[i][k] * X[k][j];
        }
    for (int i = 0; i < ns; ++i)
      for (int j = 0; j < ns; ++j) {
        Rn[i][j] = R[i][j];
        for (int k = 0; k < ns; ++k) Rn[i][j] += T[i][k] * RX[k][j];
      }
    memcpy(R, Rn, sizeof R);
    memcpy(T, Tn, sizeof T);
  }
  double r_diff = 0.0, norm = 0.0, r_col = 0.0;
  for (int i = 0; i < ns; ++i) {
    double r_i = 0.0;
    for (int j = 0; j < ns; ++j) r_i += R[i][j];
    r_diff += 2.0 * mu[i] * wt[i] * r_i;
    norm += 2.0 * mu[i] * wt[i];
    if (i == ns - 1) r_col = r_i; /* collimated plane albedo at mu_0 = mu[ns-1] ~ 1 */
  }
  if (r_norm_out) *r_norm_out = r_col;
  return r_diff / norm;
}

int main(void) {
  if (hgp_selfcheck() != 0) {
    printf("c92-07 selfcheck FAIL\n");
    return 1;
  }

  uint64_t seed = 0xC9207AE4E76BEE11ULL;
  double max_mom_err = 0.0, max_conv_err = 0.0, max_cdf_err = 0.0;

  for (int t = 0; t < 64; ++t) {
    double g1 = (t == 0) ? 0.0009 : ((t == 1) ? 0.97 : (-0.95 + 1.90 * rng_u01(&seed)));
    double g2 = (t == 1) ? -0.97 : (-0.97 + 1.94 * rng_u01(&seed));
    double mu = -0.98 + 1.96 * rng_u01(&seed), u = rng_u01(&seed);

    double mom[9] = {0.0};
    if (hgp_legendre_moments(g1, 8, mom) != 0) return 2;
    double gp = 1.0;
    for (int l = 0; l <= 8; ++l) {
      if (fabs(mom[l] - gp) > max_mom_err) max_mom_err = fabs(mom[l] - gp);
      gp *= g1;
    }

    double c_val = 0.0, e_val = 0.0;
    if (hgp_s2_convolution(g1, g2, mu, &c_val, &e_val) != 0) return 3;
    if (fabs(c_val - e_val) > max_conv_err) max_conv_err = fabs(c_val - e_val);

    double mu_s = 0.0, u_back = 0.0;
    if (hgp_cdf_invert(g1, u, &mu_s, &u_back) != 0) return 4;
    if (fabs(u - u_back) > max_cdf_err) max_cdf_err = fabs(u - u_back);
  }

  /* Converged S_24 (checked against S_16) Boltzmann Slab Transport Verification of Delta-Eddington Similarity:
     Compare 23-moment HG slab reflectance against Delta-Eddington linear-phase slab vs unscaled isotropic slab. */
  double tr[7] = {0.0};
  if (hgp_similarity_transform(12.0, 0.35, 0.78, tr) != 0) return 5;
  double rn_hg16 = 0.0, rn_hg24 = 0.0, rn_de24 = 0.0, rn_iso24 = 0.0;
  double r_hg_s16 = sn_boltzmann_slab_reflectance(8, 12.0, 0.35, 0.78, 1.5, 0, &rn_hg16);
  double r_hg_s24 = sn_boltzmann_slab_reflectance(12, 12.0, 0.35, 0.78, 1.5, 0, &rn_hg24);
  double r_de_s24 = sn_boltzmann_slab_reflectance(12, tr[0], tr[1], tr[2], 1.5, 1, &rn_de24);
  double r_iso_s24 = sn_boltzmann_slab_reflectance(12, 12.0, 0.35, 0.0, 1.5, 1, &rn_iso24);
  double sn_conv_gap = fmax(fabs(r_hg_s24 - r_hg_s16), fabs(rn_hg24 - rn_hg16));
  double s24_de_diff = fabs(r_hg_s24 - r_de_s24);
  double s24_de_norm = fabs(rn_hg24 - rn_de24);
  double s24_iso_err = fabs(r_hg_s24 - r_iso_s24);
  if (max_mom_err > 1e-12 || max_conv_err > 1e-12 || max_cdf_err > 1e-13 ||
      sn_conv_gap > 1e-3 || !(s24_de_diff < 0.015 && s24_de_norm < 0.015 && s24_iso_err > 15.0 * s24_de_norm)) {
    printf("c92-07 accuracy FAIL mom=%.2e conv=%.2e s16_24=%.2e de=%.4f/%.4f iso=%.3f\n",
           max_mom_err, max_conv_err, sn_conv_gap, s24_de_diff, s24_de_norm, s24_iso_err);
    return 6;
  }

  /* Reduced-Transport Calibration Only (1 parameter from 1 moment — NO out-of-sample prediction claim):
     Source: bench/EMPIRICAL-BENCH.json (www.danybittel.ch (Dany Bittel), CC BY 4.0), grape mean_opacity = 0.133.
     Static Gaussian-splat opacity depends only on reduced depth tau_t' = tau_a + tau_s*(1 - g), leaving g and
     tau_s strictly degenerate without multi-angle goniometric scattering measurements. */
  double lo = 0.0, hi = 0.98, g_cal = 0.85, tr_g[7] = {0.0};
  for (int it = 0; it < 44; ++it) {
    g_cal = 0.5 * (lo + hi);
    hgp_similarity_transform(1.10, 0.020, g_cal, tr_g);
    double op = 1.0 - exp(-tr_g[3]);
    if (op > 0.133) lo = g_cal;
    else hi = g_cal;
  }

  double tmp_mu = 0.0, tmp_tr[7] = {0.0};
  if (hgp_cdf_invert(1.0, 0.5, &tmp_mu, NULL) == 0 ||
      hgp_cdf_invert(0.5, -0.1, &tmp_mu, NULL) == 0 ||
      hgp_similarity_transform(5.0, -0.01, 0.7, tmp_tr) == 0) return 7;

  double ex[5] = {1.1, -0.6, 0.4, 0.2, 0.7}, ex2[5] = {-0.8, 0.5, -0.3, 0.6, -0.4};
  double y1[10] = {0.0}, y2[10] = {0.0}, y3[10] = {0.0};
  int k1 = hgp_port(ex, 5, y1, 10), k2 = hgp_port(ex, 5, y2, 10), k3 = hgp_port(ex2, 5, y3, 10);
  if (k1 != 10 || k2 != 10 || k3 != 10 || memcmp(y1, y2, sizeof y1) != 0 ||
      memcmp(y1, y3, sizeof y1) == 0 || hgp_port(NULL, 2, y1, 10) != -1) return 8;

  printf("c92-07-henyey-greenstein-phase-similarity: mom_err=%.2e s2_conv=%.2e s24_de=%.4f/%.4f(s16_24=%.1e,iso=%.3f) grape_cal1_g=%.3f(no_pred) negative_control=ok PASS\n",
         max_mom_err, max_conv_err, s24_de_diff, s24_de_norm, sn_conv_gap, s24_iso_err, g_cal);
  return 0;
}
