#ifndef GRF_KERNEL_C
#define GRF_KERNEL_C

#include <math.h>
#include <stddef.h>

#define GRF_PI 3.14159265358979323846264338327950288
#define GRF_MAX_PLANES 64

/* Symmetric 3x3 Voigt order: s6 = [s_xx, s_yy, s_zz, s_yz, s_xz, s_xy].
   Exact cyclic Jacobi eigensolver returning ordered principal stresses eig3[0]>=eig3[1]>=eig3[2]
   and column-major eigenvectors v9[3*col + row]. */
int grf_principal_stress(const double *s6, double *eig3, double *v9) {
  if (!s6 || !eig3) return -1;
  for (int i = 0; i < 6; ++i) {
    if (!isfinite(s6[i])) return -1;
  }
  double a[3][3] = {
    {s6[0], s6[5], s6[4]},
    {s6[5], s6[1], s6[3]},
    {s6[4], s6[3], s6[2]}
  };
  double v[3][3] = {{1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}};

  for (int sw = 0; sw < 24; ++sw) {
    double off = fabs(a[0][1]) + fabs(a[0][2]) + fabs(a[1][2]);
    if (off < 1e-16 * (fabs(a[0][0]) + fabs(a[1][1]) + fabs(a[2][2]) + 1.0)) break;
    static const int pq[3][2] = {{0, 1}, {0, 2}, {1, 2}};
    for (int k = 0; k < 3; ++k) {
      int p = pq[k][0], q = pq[k][1];
      double apq = a[p][q];
      if (fabs(apq) < 1e-30) continue;
      double tau = (a[q][q] - a[p][p]) / (2.0 * apq);
      double t = (tau >= 0.0) ? (1.0 / (tau + hypot(1.0, tau))) : (-1.0 / (-tau + hypot(1.0, tau)));
      double c = 1.0 / hypot(1.0, t), s = t * c;
      a[p][p] -= t * apq;
      a[q][q] += t * apq;
      a[p][q] = a[q][p] = 0.0;
      int r = 3 - p - q;
      double apr = a[p][r], aqr = a[q][r];
      a[p][r] = a[r][p] = c * apr - s * aqr;
      a[q][r] = a[r][q] = s * apr + c * aqr;
      for (int i = 0; i < 3; ++i) {
        double vip = v[i][p], viq = v[i][q];
        v[i][p] = c * vip - s * viq;
        v[i][q] = s * vip + c * viq;
      }
    }
  }

  int ord[3] = {0, 1, 2};
  double d[3] = {a[0][0], a[1][1], a[2][2]};
  for (int i = 0; i < 2; ++i) {
    for (int j = i + 1; j < 3; ++j) {
      if (d[ord[j]] > d[ord[i]]) { int tmp = ord[i]; ord[i] = ord[j]; ord[j] = tmp; }
    }
  }
  for (int c = 0; c < 3; ++c) {
    eig3[c] = d[ord[c]];
    if (v9) {
      for (int r = 0; r < 3; ++r) v9[3 * c + r] = v[r][ord[c]];
    }
  }
  return 0;
}

/* Erdogan-Sih (1963) mixed-mode maximum-tangential-stress kink angle theta_c in (-pi, pi):
   solves K_I*sin(theta) + K_II*(3*cos(theta) - 1) == 0; pure Mode II gives |theta_c| = arccos(1/3). */
int grf_erdogan_sih_kink(double ki, double kii, double *theta_rad_out, double *keff_out) {
  if (!theta_rad_out || !isfinite(ki) || !isfinite(kii)) return -1;
  if (ki < 0.0 || (ki == 0.0 && fabs(kii) == 0.0)) return -1;
  double den = ki * ki + 9.0 * kii * kii;
  double cos_tc = (3.0 * kii * kii + ki * sqrt(ki * ki + 8.0 * kii * kii)) / den;
  if (cos_tc > 1.0) cos_tc = 1.0;
  if (cos_tc < -1.0) cos_tc = -1.0;
  double mag = acos(cos_tc);
  double th = (kii > 0.0) ? -mag : ((kii < 0.0) ? mag : 0.0);
  *theta_rad_out = th;
  if (keff_out) {
    double ch = cos(0.5 * th);
    *keff_out = ch * (ki * ch * ch - 1.5 * kii * sin(th));
  }
  return 0;
}

int grf_mohr_traction(const double *s6, const double *n3, double *out6) {
  if (!out6) return -1;
  for (int i = 0; i < 6; ++i) out6[i] = 0.0;
  if (!s6 || !n3) return -1;
  double eig[3] = {0.0}, vec[9] = {0.0};
  if (grf_principal_stress(s6, eig, vec) != 0) return -1;
  if (!isfinite(n3[0]) || !isfinite(n3[1]) || !isfinite(n3[2])) return -1;
  double nn = hypot(hypot(n3[0], n3[1]), n3[2]);
  if (nn < 1e-12) return -1;
  double nx = n3[0] / nn, ny = n3[1] / nn, nz = n3[2] / nn;

  double tx = s6[0] * nx + s6[5] * ny + s6[4] * nz;
  double ty = s6[5] * nx + s6[1] * ny + s6[3] * nz;
  double tz = s6[4] * nx + s6[3] * ny + s6[2] * nz;
  double sn = nx * tx + ny * ty + nz * tz;
  double ttx = tx - sn * nx;
  double tty = ty - sn * ny;
  double ttz = tz - sn * nz;
  double t2 = ttx * ttx + tty * tty + ttz * ttz;
  double t_mag2 = tx * tx + ty * ty + tz * tz;
  if (t2 <= 1e-24 * t_mag2) t2 = 0.0;
  double tau = sqrt(t2);

  double s1 = eig[0], s2 = eig[1], s3 = eig[2];
  double m1 = t2 + (sn - s2) * (sn - s3);
  double m2 = -(t2 + (sn - s1) * (sn - s3));
  double m3 = t2 + (sn - s1) * (sn - s2);

  double verr = 0.0;
  if ((s1 - s2) > 1e-9 && (s2 - s3) > 1e-9) {
    double n1_sq = m1 / ((s1 - s2) * (s1 - s3));
    double n2_sq = m2 / ((s1 - s2) * (s2 - s3));
    double n3_sq = m3 / ((s1 - s3) * (s2 - s3));
    double c1 = nx * vec[0] + ny * vec[1] + nz * vec[2];
    double c2 = nx * vec[3] + ny * vec[4] + nz * vec[5];
    double c3 = nx * vec[6] + ny * vec[7] + nz * vec[8];
    verr = fabs(n1_sq - c1 * c1) + fabs(n2_sq - c2 * c2) + fabs(n3_sq - c3 * c3);
  }

  out6[0] = sn;
  out6[1] = tau;
  out6[2] = m1;
  out6[3] = m2;
  out6[4] = m3;
  out6[5] = verr;
  return 0;
}

/* Sneddon-Segedin penny-crack opening/slip work integral Delta Pi(a) via 8-pt GL on r = a*sin(theta) */
double grf_sneddon_clapeyron_pi(double sn_pos, double teff, double crack_a, double young_e, double nu) {
  static const double xq[8] = {
    -0.9602898564975362, -0.7966664774136267, -0.5255324099163290, -0.1834346424956498,
     0.1834346424956498,  0.5255324099163290,  0.7966664774136267,  0.9602898564975362
  };
  static const double wq[8] = {
    0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.3626837833783620,
    0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763
  };
  double c_open = (8.0 * (1.0 - nu * nu)) / (GRF_PI * young_e);
  double work = 0.0, half = 0.25 * GRF_PI;
  for (int q = 0; q < 8; ++q) {
    double th = half * (1.0 + xq[q]);
    double r = crack_a * sin(th), dr = crack_a * cos(th) * half * wq[q];
    double gap = sqrt((crack_a * crack_a - r * r > 0.0) ? (crack_a * crack_a - r * r) : 0.0);
    double du_n = c_open * sn_pos * gap;
    double du_t = (c_open / (1.0 - 0.5 * nu)) * teff * gap;
    work += (2.0 * GRF_PI * r * dr) * (sn_pos * du_n + teff * du_t);
  }
  return -0.5 * work;
}

int grf_cleavage_select(const double *s6, double young_e, double nu, double mu_fric,
                        double crack_a, int n_planes, const double *normals_3k,
                        const double *gamma_k, double gamma_iso, double *out8) {
  if (!out8) return -1;
  for (int i = 0; i < 8; ++i) out8[i] = 0.0;
  if (!s6 || n_planes < 1 || n_planes > GRF_MAX_PLANES || !normals_3k || !gamma_k) return -1;
  if (!isfinite(young_e) || !isfinite(nu) || !isfinite(mu_fric) ||
      !isfinite(crack_a) || !isfinite(gamma_iso)) return -1;
  if (young_e <= 0.0 || nu <= -0.99 || nu >= 0.499 || mu_fric < 0.0 ||
      crack_a <= 0.0 || gamma_iso <= 0.0) return -1;

  double eig[3] = {0.0}, vec[9] = {0.0};
  if (grf_principal_stress(s6, eig, vec) != 0) return -1;

  double pref_g = (4.0 * (1.0 - nu * nu) * crack_a) / (GRF_PI * young_e);

  double s1_pos = (eig[0] > 0.0) ? eig[0] : 0.0;
  double g_iso = pref_g * (s1_pos * s1_pos);
  double best_idx = g_iso / (2.0 * gamma_iso);
  double best_g = g_iso, best_sn = eig[0], best_teff = 0.0;
  double best_dpi = grf_sneddon_clapeyron_pi(s1_pos, 0.0, crack_a, young_e, nu);
  int best_id = -1;
  double best_cos_e1 = 1.0;

  for (int k = 0; k < n_planes; ++k) {
    if (!isfinite(gamma_k[k]) || gamma_k[k] <= 0.0) return -1;
    double mt[6] = {0.0};
    const double *nk = &normals_3k[3 * k];
    if (grf_mohr_traction(s6, nk, mt) != 0) return -1;
    double sn = mt[0], tau = mt[1];
    double sn_pos = (sn > 0.0) ? sn : 0.0;
    double teff = 0.0;
    if (sn >= 0.0) {
      teff = tau;
    } else {
      double t_slip = tau + mu_fric * sn;
      double t_eps = 1e-12 * fabs(sn);
      teff = (t_slip > t_eps) ? t_slip : 0.0;
    }
    double drive = sn_pos * sn_pos + (teff * teff) / (1.0 - 0.5 * nu);
    double gk = pref_g * drive;
    double idx_k = gk / (2.0 * gamma_k[k]);

    if (idx_k > best_idx) {
      best_idx = idx_k;
      best_g = gk;
      best_sn = sn;
      best_teff = teff;
      best_dpi = grf_sneddon_clapeyron_pi(sn_pos, teff, crack_a, young_e, nu);
      best_id = k;
      double nn = hypot(hypot(nk[0], nk[1]), nk[2]);
      best_cos_e1 = fabs((nk[0] * vec[0] + nk[1] * vec[1] + nk[2] * vec[2]) / nn);
      if (best_cos_e1 > 1.0) best_cos_e1 = 1.0;
    }
  }

  out8[0] = best_idx;
  out8[1] = best_g;
  out8[2] = (best_idx > 1e-18) ? (crack_a / best_idx) : 1e9;
  if (out8[2] > 1e9) out8[2] = 1e9;
  out8[3] = best_sn;
  out8[4] = best_teff;
  out8[5] = (double)best_id;
  out8[6] = acos(best_cos_e1) * (180.0 / GRF_PI);
  out8[7] = best_dpi;
  return 0;
}

int grf_selfcheck(void) {
  double s6[6] = {42.0, 15.0, -8.0, 6.5, -11.0, 9.0}, eig[3] = {0.0};
  if (grf_principal_stress(s6, eig, NULL) != 0) return 1;
  double tr1 = s6[0] + s6[1] + s6[2];
  double det1 = s6[0] * (s6[1] * s6[2] - s6[3] * s6[3]) -
                s6[5] * (s6[5] * s6[2] - s6[4] * s6[3]) +
                s6[4] * (s6[5] * s6[3] - s6[4] * s6[1]);
  if (fabs((eig[0] + eig[1] + eig[2]) - tr1) > 1e-12) return 2;
  if (fabs((eig[0] * eig[1] * eig[2]) - det1) > 1e-10) return 3;

  double n_test[3] = {0.48, -0.64, 0.60}, mt[6] = {0.0};
  if (grf_mohr_traction(s6, n_test, mt) != 0) return 4;
  if (mt[2] < -1e-11 || mt[3] < -1e-11 || mt[4] < -1e-11 || mt[5] > 1e-13) return 5;

  /* Exact Erdogan-Sih pure Mode II kink angle: |theta_c| == arccos(1/3) = 70.5287793655 deg */
  double tc = 0.0, keff = 0.0;
  if (grf_erdogan_sih_kink(0.0, 1.0, &tc, &keff) != 0) return 6;
  if (fabs(fabs(tc) - acos(1.0 / 3.0)) > 1e-14 || keff <= 1.0) return 7;

  double tilt = 44.63 * (GRF_PI / 180.0), n_cal[9] = {0.0}, g_cal[3] = {0.23, 0.23, 0.23};
  for (int k = 0; k < 3; ++k) {
    double az = (2.0 * GRF_PI * (double)k) / 3.0;
    n_cal[3 * k + 0] = sin(tilt) * cos(az);
    n_cal[3 * k + 1] = sin(tilt) * sin(az);
    n_cal[3 * k + 2] = cos(tilt);
  }
  double out[8] = {0.0};
  if (grf_cleavage_select(s6, 72e3, 0.28, 0.35, 0.05, 3, n_cal, g_cal, 1.80, out) != 0) return 8;
  double snp = (out[3] > 0.0) ? out[3] : 0.0;
  double pi_p = grf_sneddon_clapeyron_pi(snp, out[4], 0.050005, 72e3, 0.28);
  double pi_m = grf_sneddon_clapeyron_pi(snp, out[4], 0.049995, 72e3, 0.28);
  double g_clap = -(pi_p - pi_m) / (2.0 * GRF_PI * 0.05 * 1e-5);
  if ((int)out[5] < 0 || fabs(g_clap - out[1]) / (1.0 + out[1]) > 1e-9) return 9;

  if (grf_erdogan_sih_kink(-1.0, 0.5, &tc, NULL) == 0) return 10;
  if (grf_cleavage_select(s6, 72e3, 0.55, 0.3, 0.05, 3, n_cal, g_cal, 1.8, out) == 0) return 11;
  return 0;
}

static inline double grf_san(const double *x, int n, int idx, double dv) {
  return (!x || idx >= n || !isfinite(x[idx])) ? dv : x[idx];
}

int grf_port(const double *x, int n, double *y, int m) {
  if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
  double s6[6] = {
    36.0 + 14.0 * tanh(0.3 * grf_san(x, n, 0, 0.5)),
    12.0 + 8.0 * tanh(0.3 * grf_san(x, n, 1, -0.3)),
    -6.0 + 5.0 * tanh(0.3 * grf_san(x, n, 2, 0.2)),
    5.5 * tanh(0.3 * grf_san(x, n, 3, 0.7)),
    -8.0 * tanh(0.3 * grf_san(x, n, 4, -0.4)),
    7.0 * tanh(0.3 * grf_san(x, n, 5, 0.6))
  };
  double eig[3] = {0.0};
  if (grf_principal_stress(s6, eig, NULL) != 0) return -2;

  double tilt = 53.7 * (GRF_PI / 180.0), n_pl[18] = {0.0}, g_pl[6] = {0.0};
  for (int k = 0; k < 6; ++k) {
    double az = (GRF_PI * (double)k) / 3.0;
    n_pl[3 * k + 0] = sin(tilt) * cos(az);
    n_pl[3 * k + 1] = sin(tilt) * sin(az);
    n_pl[3 * k + 2] = cos(tilt);
    g_pl[k] = 0.28 + 0.04 * (double)(k % 2);
  }
  double sel[8] = {0.0}, mt[6] = {0.0}, tc = 0.0, keff = 0.0;
  if (grf_cleavage_select(s6, 45e3, 0.27, 0.30, 0.04, 6, n_pl, g_pl, 1.95, sel) != 0) return -2;
  if (grf_mohr_traction(s6, &n_pl[0], mt) != 0) return -2;
  /* True penny-crack stress intensity factors K_I, K_II at flaw radius a = 0.04 */
  double sn_pos = (sel[3] > 0.0) ? sel[3] : 0.0;
  double ki_sif = (2.0 / GRF_PI) * sn_pos * sqrt(GRF_PI * 0.04);
  double kii_sif = (4.0 / (GRF_PI * (2.0 - 0.27))) * (sel[4] + 1e-9) * sqrt(GRF_PI * 0.04);
  if (grf_erdogan_sih_kink(ki_sif, kii_sif, &tc, &keff) != 0) return -2;

  double out[10] = {eig[0], eig[1], eig[2], sel[0], sel[1],
                    sel[3], sel[4], tc * (180.0 / GRF_PI), sel[6], mt[5]};
  int k = (m < 10) ? m : 10;
  for (int i = 0; i < k; ++i) y[i] = out[i];
  return k;
}

#endif /* GRF_KERNEL_C */
