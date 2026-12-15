#ifndef TGB_KERNEL_C
#define TGB_KERNEL_C

#include <math.h>
#include <stddef.h>

#define TGB_PI 3.14159265358979323846264338327950288
#define TGB_NV 6
#define TGB_NE 9

/* 6-node, 9-edge pericarp parenchymal water-potential supply network (node 0 = pedicel osmotic supply,
   nodes 1..3 = equatorial exocarp ribs, nodes 4..5 = distal valve apex). */
static const int tgb_eu[TGB_NE] = {0, 0, 0, 1, 2, 3, 1, 2, 3};
static const int tgb_ev[TGB_NE] = {1, 2, 3, 2, 3, 1, 4, 5, 4};
static const double tgb_el[TGB_NE] = {1.0, 1.0, 1.0, 0.85, 0.85, 0.85, 1.1, 1.1, 1.1};

static void tgb_gl16(double *nd, double *wt) {
  for (int i = 0; i < 8; ++i) {
    double z = cos(TGB_PI * ((double)i + 0.75) / 16.5), pp = 1.0;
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

static int tgb_vascular_pressures(double p_supply, double sink_loss, const double *cond9,
                                  double *p_nodes6, double *kirch_err_out) {
  double a[5][6] = {{0.0}};
  for (int e = 0; e < TGB_NE; ++e) {
    int u = tgb_eu[e], v = tgb_ev[e];
    double g = cond9[e] / tgb_el[e];
    if (u > 0) a[u - 1][u - 1] += g;
    if (v > 0) a[v - 1][v - 1] += g;
    if (u > 0 && v > 0) { a[u - 1][v - 1] -= g; a[v - 1][u - 1] -= g; }
  }
  for (int i = 0; i < 5; ++i) a[i][5] = sink_loss * (1.0 + 0.1 * (double)(i % 2));

  for (int c = 0; c < 5; ++c) {
    int piv = c;
    for (int r = c + 1; r < 5; ++r) if (fabs(a[r][c]) > fabs(a[piv][c])) piv = r;
    if (fabs(a[piv][c]) < 1e-18) return -1;
    if (piv != c) {
      for (int k = c; k <= 5; ++k) { double t = a[c][k]; a[c][k] = a[piv][k]; a[piv][k] = t; }
    }
    for (int r = c + 1; r < 5; ++r) {
      double f = a[r][c] / a[c][c];
      for (int k = c; k <= 5; ++k) a[r][k] -= f * a[c][k];
    }
  }
  double dp[6] = {0.0};
  for (int i = 4; i >= 0; --i) {
    double s = a[i][5];
    for (int k = i + 1; k < 5; ++k) s -= a[i][k] * dp[k + 1];
    dp[i + 1] = s / a[i][i];
  }
  for (int i = 0; i < TGB_NV; ++i) p_nodes6[i] = p_supply - dp[i];
  double div[TGB_NV] = {0.0}, max_e = 0.0;
  for (int e = 0; e < TGB_NE; ++e) {
    double q = (cond9[e] / tgb_el[e]) * (p_nodes6[tgb_eu[e]] - p_nodes6[tgb_ev[e]]);
    div[tgb_eu[e]] += q; div[tgb_ev[e]] -= q;
  }
  for (int i = 1; i < TGB_NV; ++i) {
    double rhs = -sink_loss * (1.0 + 0.1 * (double)((i - 1) % 2));
    if (fabs(div[i] - rhs) > max_e) max_e = fabs(div[i] - rhs);
  }
  *kirch_err_out = max_e;
  return 0;
}

/* Coupled Pericarp Parenchymal Turgor + Hygroscopic Sclerenchyma Bilayer + Griffith Dehiscence Bridge.
   Organ prolate aspect ratio kappa = L_organ / R_organ >= 1.
   Candidate fracture planes:
     0 = longitudinal axial suture (normal = e_theta, toughness gamma_suture)
     1 = transverse circumscissile ring (normal = e_z, toughness gamma_trans)
     2 = helical sclerenchyma seam (normal = sin(psi)*e_theta + cos(psi)*e_z, parallel to shrinking fibers, gamma_fiber)
     3 = isotropic pericarp wall (max tensile principal plane, gamma_wall)
   out10 = [G_best, index_G_over_2gamma, P_crit_pure_turgor, (double)winning_mode,
            sigma_hoop, sigma_axial, tau_hoop_axial, shell_force_balance_err, kirchhoff_err, clapeyron_d2Pi] */
int tgb_pod_dehiscence(double p_supply, double sink_transp, double radius_r, double wall_h,
                       double aspect_kappa, double young_e, double nu,
                       double eps_hyg, double psi_rad, double flaw_a,
                       const double *gamma4, double *out10) {
  if (!out10) return -1;
  for (int i = 0; i < 10; ++i) out10[i] = 0.0;
  if (!gamma4) return -1;
  if (!isfinite(p_supply) || !isfinite(sink_transp) || !isfinite(radius_r) || !isfinite(wall_h) ||
      !isfinite(aspect_kappa) || !isfinite(young_e) || !isfinite(nu) || !isfinite(eps_hyg) ||
      !isfinite(psi_rad) || !isfinite(flaw_a)) return -1;
  if (p_supply <= 0.0 || sink_transp < 0.0 || radius_r <= 0.0 || wall_h <= 0.0 ||
      wall_h >= 0.45 * radius_r || aspect_kappa < 1.0 || young_e <= 0.0 ||
      nu <= -0.95 || nu >= 0.495 || eps_hyg < 0.0 || flaw_a <= 0.0 || flaw_a >= wall_h) return -1;
  for (int k = 0; k < 4; ++k) {
    if (!isfinite(gamma4[k]) || gamma4[k] <= 0.0) return -1;
  }

  double cond[TGB_NE] = {1.4, 1.4, 1.4, 0.75, 0.75, 0.75, 0.95, 0.95, 0.95};
  double p_nodes[TGB_NV] = {0.0}, k_err = 0.0;
  if (tgb_vascular_pressures(p_supply, sink_transp, cond, p_nodes, &k_err) != 0) return -1;
  double p_eq = (p_nodes[1] + p_nodes[2] + p_nodes[3]) / 3.0;
  if (p_eq <= 0.0) return -1;

  double inv_k2 = 1.0 / (aspect_kappa * aspect_kappa);
  double sig_zz_p = (p_eq * radius_r) / (2.0 * wall_h);
  double sig_tt_p = (p_eq * radius_r / wall_h) * (1.0 - 0.5 * inv_k2);

  /* 16-pt GL verification of BOTH meridional polar-cap balance AND longitudinal half-pod HOOP stress balance! */
  double xq[16] = {0.0}, wq[16] = {0.0};
  tgb_gl16(xq, wq);
  double eta0 = 0.95, f_cap_p = 0.0, f_half_p = 0.0, f_half_hoop = 0.0;
  for (int q = 0; q < 16; ++q) {
    double ec = 0.5 * eta0 * (1.0 + xq[q]), wc = 0.5 * eta0 * wq[q];
    double gc = hypot(cos(ec), aspect_kappa * sin(ec)), dsc = radius_r * gc;
    f_cap_p += (2.0 * TGB_PI * radius_r * sin(ec)) * (dsc * wc) * (p_eq * (radius_r * cos(ec) / dsc));

    /* Longitudinal half-pod cut y = 0: pressure force int_0^pi 2*r*P*n_r ds_m vs 2*int_0^pi h*sigma_tt(eta) ds_m */
    double eh = 0.5 * TGB_PI * (1.0 + xq[q]), wh = 0.5 * TGB_PI * wq[q];
    double gh = hypot(cos(eh), aspect_kappa * sin(eh)), dsh = radius_r * gh;
    double nr_h = (aspect_kappa * sin(eh)) / gh;
    double sig_tt_lat = ((p_eq * radius_r) / (aspect_kappa * wall_h)) * gh * (1.0 - 0.5 / (gh * gh));
    f_half_p += (2.0 * radius_r * sin(eh)) * p_eq * nr_h * dsh * wh;
    f_half_hoop += 2.0 * wall_h * sig_tt_lat * dsh * wh;
  }
  double dm0 = hypot(cos(eta0), aspect_kappa * sin(eta0));
  double sig_mm0 = (sig_zz_p / aspect_kappa) * dm0;
  double f_cap_m = (2.0 * TGB_PI * radius_r * sin(eta0)) * wall_h * sig_mm0 * ((aspect_kappa * sin(eta0)) / dm0);
  double err_cap = fabs(f_cap_p - f_cap_m) / (1.0 + fabs(f_cap_m));
  double err_hoop = fabs(f_half_p - f_half_hoop) / (1.0 + fabs(f_half_hoop));
  double lap_err = (err_hoop > err_cap) ? err_hoop : err_cap;

  /* Superpose hygroscopic sclerenchyma bilayer desiccation tension sigma_f = E * eps_hyg along helix angle psi */
  double sig_f = young_e * eps_hyg, sp = sin(psi_rad), cp = cos(psi_rad);
  double sig_tt = sig_tt_p + sig_f * sp * sp;
  double sig_zz = sig_zz_p + sig_f * cp * cp;
  double tau_tz = sig_f * sp * cp;
  double s_max = 0.5 * (sig_tt + sig_zz) + hypot(0.5 * (sig_tt - sig_zz), tau_tz);

  double pref_g = (4.0 * (1.0 - nu * nu) * flaw_a) / (TGB_PI * young_e);
  double ny[3] = {1.0, 0.0, sp}, nz[3] = {0.0, 1.0, cp};
  int best_m = 3;
  double s_max_pos = (s_max > 0.0) ? s_max : 0.0;
  double best_g = pref_g * s_max_pos * s_max_pos, best_idx = best_g / (2.0 * gamma4[3]);

  for (int m = 0; m < 3; ++m) {
    double ty = sig_tt * ny[m] + tau_tz * nz[m], tz = tau_tz * ny[m] + sig_zz * nz[m];
    double sn = ty * ny[m] + tz * nz[m], t2 = ty * ty + tz * tz - sn * sn;
    if (t2 < 0.0) t2 = 0.0;
    double sn_p = (sn > 0.0) ? sn : 0.0;
    double gm = pref_g * (sn_p * sn_p + t2 / (1.0 - 0.5 * nu));
    double idx = gm / (2.0 * gamma4[m]);
    if (idx > best_idx) { best_idx = idx; best_g = gm; best_m = m; }
  }

  double c_tt0 = (radius_r / wall_h) * (1.0 - 0.5 * inv_k2), c_zz0 = radius_r / (2.0 * wall_h), p_crit = 1e9;
  for (int m = 0; m < 4; ++m) {
    double sn1 = (m == 0) ? c_tt0 : ((m == 1) ? c_zz0 : ((m == 2) ? (c_tt0 * sp * sp + c_zz0 * cp * cp) : c_tt0));
    double tau1 = (m == 2) ? fabs((c_tt0 - c_zz0) * sp * cp) : 0.0;
    double g1 = pref_g * (sn1 * sn1 + (tau1 * tau1) / (1.0 - 0.5 * nu));
    if (g1 > 1e-24) {
      double pc = sqrt((2.0 * gamma4[m]) / g1);
      if (pc < p_crit) p_crit = pc;
    }
  }

  double drive_best = (best_g / pref_g) + 1e-18;
  double a_crit = (2.0 * gamma4[best_m] * TGB_PI * young_e) / (4.0 * (1.0 - nu * nu) * drive_best);
  double da = 2e-4 * a_crit, c3 = (8.0 * (1.0 - nu * nu) * drive_best) / (3.0 * young_e);
  double ap = a_crit + da, am = a_crit - da;
  double pi_p = 2.0 * TGB_PI * ap * ap * gamma4[best_m] - c3 * ap * ap * ap;
  double pi_0 = 2.0 * TGB_PI * a_crit * a_crit * gamma4[best_m] - c3 * a_crit * a_crit * a_crit;
  double pi_m = 2.0 * TGB_PI * am * am * gamma4[best_m] - c3 * am * am * am;

  out10[0] = best_g; out10[1] = best_idx; out10[2] = p_crit; out10[3] = (double)best_m;
  out10[4] = sig_tt; out10[5] = sig_zz; out10[6] = tau_tz;
  out10[7] = lap_err; out10[8] = k_err;
  out10[9] = (pi_p - 2.0 * pi_0 + pi_m) / (da * da);
  return 0;
}

int tgb_selfcheck(void) {
  double gam[4] = {0.32, 0.95, 0.65, 2.40}, o[10] = {0.0}, oc[10] = {0.0};
  if (tgb_pod_dehiscence(1.8, 0.04, 3.2, 0.35, 2.4, 4200.0, 0.28, 0.004, 1.570796, 0.08, gam, o) != 0) return 1;
  if (o[7] > 1e-13 || o[8] > 1e-14 || (int)(o[3] + 0.5) != 0 || o[9] >= 0.0) return 2;
  if (tgb_pod_dehiscence(o[2], 0.0, 3.2, 0.35, 2.4, 4200.0, 0.28, 0.0, 0.6, 0.08, gam, oc) != 0) return 3;
  if (fabs(oc[1] - 1.0) > 1e-13 || oc[7] > 1e-13) return 4;
  if (tgb_pod_dehiscence(1.2, 0.0, 2.5, 0.25, 1.0, 3500.0, 0.30, 0.0, 0.4, 0.05, gam, oc) != 0) return 5;
  if (fabs(oc[4] - oc[5]) > 1e-13 || oc[7] > 1e-13) return 6;
  double gam_hel[4] = {1.50, 1.50, 0.26, 2.40};
  if (tgb_pod_dehiscence(0.2, 0.01, 3.0, 0.30, 2.8, 6000.0, 0.25, 0.008, 0.785398, 0.07, gam_hel, oc) != 0) return 7;
  if ((int)(oc[3] + 0.5) != 2 || fabs(oc[6]) <= 0.0) return 8;
  if (tgb_pod_dehiscence(1.0, 0.0, 3.0, 0.30, 0.8, 4000.0, 0.25, 0.0, 0.5, 0.05, gam, oc) == 0) return 9;
  if (tgb_pod_dehiscence(1.0, 0.0, 3.0, 0.30, 2.0, 4000.0, 0.25, 0.0, 0.5, 0.35, gam, oc) == 0) return 10;
  return 0;
}

static inline double tgb_san(const double *x, int n, int idx, double dv) {
  return (!x || idx >= n || !isfinite(x[idx])) ? dv : x[idx];
}

int tgb_port(const double *x, int n, double *y, int m) {
  if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
  double ps = 0.8 + 0.5 * tanh(0.35 * tgb_san(x, n, 0, 0.4));
  double kap = 2.4 + 1.2 * tanh(0.35 * tgb_san(x, n, 1, 0.6));
  double ehyg = 0.004 * (1.0 + 0.7 * tanh(0.35 * tgb_san(x, n, 2, 0.2)));
  double psi = 0.85 + 0.45 * tanh(0.35 * tgb_san(x, n, 3, 0.3));
  double gam[4] = {0.34, 0.90, 0.52, 2.20}, o[10] = {0.0};
  if (tgb_pod_dehiscence(ps, 0.02, 3.0, 0.32, kap, 4800.0, 0.27, ehyg, psi, 0.075, gam, o) != 0) return -2;
  if (o[7] > 1e-12 || o[8] > 1e-13) return -2;
  int k = (m < 10) ? m : 10;
  for (int i = 0; i < k; ++i) y[i] = o[i];
  return k;
}

#endif /* TGB_KERNEL_C */
