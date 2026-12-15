#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

extern int vcn_eval_steady_kkt(double gamma, const double *cond, double *out5);
extern int vcn_surfel_moments(const double *cond, double r_scale, double h_lamina, double *out3);
extern int vcn_settle_venation(double gamma, int mode, double patch_focus, int steps,
                               double *cond_out, double *out10);
extern int vcn_selfcheck(void);
extern int vcn_port(const double *x, int n, double *y, int m);

/* Genuinely independent POTENTIAL-FREE Mesh-Cycle DualThomson Solver:
   1. Build a combinatorial spanning-tree feasible flow q_0 satisfying B*q_0 == s_steady (zero Laplacian!).
      Tree edges (8 edges on 9 nodes): e0(0-1), e1(0-2), e2(0-3), e4(1-4), e6(1-5), e8(3-6), e11(4-7), e14(5-8).
   2. Verify Thomson upper bound P(q_0) >= P_Kirchhoff.
   3. Relax the 8 fundamental cycle currents (one per non-tree chord) by Gauss-Seidel mesh minimization
      of sum_e R_e * q_e^2 without ever computing nodal potentials, converging to P_Kirchhoff! */
static double mesh_cycle_thomson_oracle(const double *cond, double p_kirchhoff, int *strict_upper_ok) {
  const int eu[16] = {0, 0, 0, 1, 1, 2, 1, 2, 3, 2, 4, 4, 3, 4, 5, 6};
  const int ev[16] = {1, 2, 3, 2, 4, 4, 5, 3, 6, 6, 5, 7, 7, 6, 8, 8};
  const double el[16] = {1.05, 1.00, 1.05, 0.82, 1.00, 0.95, 1.12, 0.82,
                         1.00, 1.08, 0.84, 1.02, 1.12, 0.84, 1.15, 1.15};
  const int tree_e[8] = {0, 1, 2, 4, 6, 8, 11, 14};
  const int chords[8] = {3, 5, 7, 9, 10, 12, 13, 15};
  double res[16] = {0.0};
  for (int e = 0; e < 16; ++e) res[e] = el[e] / cond[e];

  /* Post-order flow accumulation on fixed spanning tree for s = (+1,0,0,0,0,-0.35,0,-0.30,-0.35) */
  double q[16] = {0.0};
  q[14] = 0.35;                 /* 5 -> 8 carries 0.35 to sink 8 */
  q[6] = 0.35 + 0.35;           /* 1 -> 5 carries 0.35 (sink 5) + 0.35 (to 8) = 0.70 */
  q[11] = 0.30;                 /* 4 -> 7 carries 0.30 to sink 7 */
  q[4] = 0.30;                  /* 1 -> 4 carries 0.30 */
  q[0] = 0.70 + 0.30;           /* 0 -> 1 carries 1.00 */

  double p_tree0 = 0.0;
  for (int e = 0; e < 16; ++e) p_tree0 += res[e] * q[e] * q[e];
  if (p_tree0 + 1e-12 < p_kirchhoff) *strict_upper_ok = 0;

  /* Build fundamental cycle matrix cyc[8][16]: for each chord c=(u->v), find unique tree path v->u */
  int cyc[8][16] = {{0}};
  int is_tree[16] = {0};
  for (int i = 0; i < 8; ++i) is_tree[tree_e[i]] = 1;
  for (int c = 0; c < 8; ++c) {
    int ce = chords[c];
    cyc[c][ce] = 1;
    int start = ev[ce], goal = eu[ce];
    int prev_v[9] = {-1, -1, -1, -1, -1, -1, -1, -1, -1}, prev_e[9] = {0}, prev_sgn[9] = {0};
    int queue[9] = {start}, qh = 0, qt = 1;
    prev_v[start] = start;
    while (qh < qt) {
      int cur = queue[qh++];
      if (cur == goal) break;
      for (int e = 0; e < 16; ++e) {
        if (!is_tree[e]) continue;
        if (eu[e] == cur && prev_v[ev[e]] < 0) {
          prev_v[ev[e]] = cur; prev_e[ev[e]] = e; prev_sgn[ev[e]] = 1; queue[qt++] = ev[e];
        } else if (ev[e] == cur && prev_v[eu[e]] < 0) {
          prev_v[eu[e]] = cur; prev_e[eu[e]] = e; prev_sgn[eu[e]] = -1; queue[qt++] = eu[e];
        }
      }
    }
    for (int v = goal; v != start; v = prev_v[v]) cyc[c][prev_e[v]] = prev_sgn[v];
  }

  /* Gauss-Seidel relaxation of 8 mesh cycle currents minimizing sum_e res[e] * q[e]^2 */
  for (int sw = 0; sw < 140; ++sw) {
    for (int c = 0; c < 8; ++c) {
      double num = 0.0, den = 0.0;
      for (int e = 0; e < 16; ++e) {
        if (cyc[c][e] != 0) {
          num += (double)cyc[c][e] * res[e] * q[e];
          den += res[e];
        }
      }
      double dalpha = -num / den;
      for (int e = 0; e < 16; ++e) q[e] += dalpha * (double)cyc[c][e];
    }
  }
  double p_mesh = 0.0;
  for (int e = 0; e < 16; ++e) p_mesh += res[e] * q[e] * q[e];
  return fabs(p_mesh - p_kirchhoff) / (1.0 + p_kirchhoff);
}

int main(void) {
  if (vcn_selfcheck() != 0) {
    printf("c92-02 selfcheck FAIL\n");
    return 1;
  }

  double max_lyap = 0.0, max_kerr = 0.0, max_mesh_err = 0.0;
  int upper_ok = 1, tree_b1 = -1, loop_b1 = -1, conv_b1 = -1, n_ybranch = 0;
  double murray_err = 0.0, kkt_conv = 0.0, c_opt_tree[16] = {0.0}, j_opt_tree = 0.0;

  double gammas[6] = {0.35, 0.50, 0.72, 1.15, 1.50, 2.00};
  for (int i = 0; i < 6; ++i) {
    for (int mode = 0; mode <= 1; ++mode) {
      double cond[16] = {0.0}, out[10] = {0.0};
      if (vcn_settle_venation(gammas[i], mode, 2.5 + 0.4 * (double)i, 160, cond, out) != 0) return 2;
      if (out[2] > max_lyap) max_lyap = out[2];
      if (out[3] > max_kerr) max_kerr = out[3];
      if (mode == 0 && gammas[i] >= 0.70) {
        double merr = mesh_cycle_thomson_oracle(cond, out[1], &upper_ok);
        if (merr > max_mesh_err) max_mesh_err = merr;
      }
      if (i == 1 && mode == 0) {
        tree_b1 = (int)(out[5] + 0.5);
        murray_err = out[6];
        n_ybranch = (int)(out[9] + 0.5);
        j_opt_tree = out[1];
        memcpy(c_opt_tree, cond, sizeof c_opt_tree);
      }
      if (i == 1 && mode == 1) loop_b1 = (int)(out[5] + 0.5);
      if (i == 4 && mode == 0) {
        conv_b1 = (int)(out[5] + 0.5);
        kkt_conv = out[8];
      }
    }
  }

  if (!upper_ok || max_lyap > 1e-11 || max_kerr > 1e-12 || max_mesh_err > 1e-11) {
    printf("c92-02 invariant FAIL up=%d lyap=%.2e kerr=%.2e mesh=%.2e\n",
           upper_ok, max_lyap, max_kerr, max_mesh_err);
    return 3;
  }
  if (tree_b1 != 0 || n_ybranch < 1 || loop_b1 < 2 || conv_b1 < 5 || murray_err > 1e-3 || kkt_conv > 1e-7) {
    printf("c92-02 phase/Y-branch FAIL tb1=%d ny=%d lb1=%d cb1=%d mur=%.2e kkt=%.2e\n",
           tree_b1, n_ybranch, loop_b1, conv_b1, murray_err, kkt_conv);
    return 4;
  }

  /* Perturbed-conductance negative control at identical metabolic budget K = 8:
     perturbing active tree conductances must strictly increase dissipation and fail both KKT and Murray's law! */
  const double el16[16] = {1.05, 1.00, 1.05, 0.82, 1.00, 0.95, 1.12, 0.82,
                           1.00, 1.08, 0.84, 1.02, 1.12, 0.84, 1.15, 1.15};
  double c_pert[16] = {0.0}, bsum_p = 0.0, ep[5] = {0.0};
  for (int e = 0; e < 16; ++e) {
    c_pert[e] = c_opt_tree[e] * ((e % 2 == 0) ? 1.45 : 0.68);
    bsum_p += el16[e] * sqrt(c_pert[e]);
  }
  double sc_p = 8.0 / (bsum_p * bsum_p);
  for (int e = 0; e < 16; ++e) c_pert[e] *= sc_p;
  if (vcn_eval_steady_kkt(0.5, c_pert, ep) != 0 ||
      !(ep[0] > j_opt_tree + 1e-3 && ep[1] > 0.30 && ep[2] > 0.10)) {
    printf("c92-02 perturbed negative_control FAIL\n");
    return 5;
  }

  /* Scale Calibration (2 parameters r_scale, h_lamina from 2 moments — NO out-of-sample prediction claim):
     Source: bench/EMPIRICAL-BENCH.json (www.danybittel.ch (Dany Bittel), CC BY 4.0)
     Specimen: common-daisy (med_flat_s1_s0 = 5.637, med_aniso_s2_s0 = 37.301, med_linearity = 0.794).
     Note: the 17 macro splat captures hold surface Gaussians rather than segmented vein trees, and
     (s2 - s1)/s2 = 1 - flat/aniso = 0.849 is already determined to 0.001 by the two calibrated moments.
     We report this strictly as a 2-parameter scale calibration alongside the 1 - flat/aniso identity baseline. */
  double cond_daisy[16] = {0.0}, o_daisy[10] = {0.0}, sm[3] = {0.0};
  if (vcn_settle_venation(0.5, 1, 3.2, 160, cond_daisy, o_daisy) != 0) return 5;
  vcn_surfel_moments(cond_daisy, 0.10, 0.01, sm);
  double h_fit = 0.01 * (sm[1] / 37.301);
  double lo = 0.01, hi = 0.40, r_fit = 0.10;
  for (int it = 0; it < 44; ++it) {
    r_fit = 0.5 * (lo + hi);
    vcn_surfel_moments(cond_daisy, r_fit, h_fit, sm);
    if (sm[0] < 5.637) lo = r_fit;
    else hi = r_fit;
  }
  double cal_daisy_lin = sm[2];
  double id_base_lin = 1.0 - (5.637 / 37.301);
  if (fabs(cal_daisy_lin - id_base_lin) > 0.02) return 6;

  double bad[10] = {0.0};
  if (vcn_settle_venation(0.0, 0, 1.0, 50, NULL, bad) == 0 ||
      vcn_settle_venation(0.5, 1, -0.2, 50, NULL, bad) == 0) return 7;

  double ex1[3] = {0.2, 0.6, -0.4}, ex2[3] = {-0.7, 1.1, 0.3};
  double y1[10] = {0.0}, y2[10] = {0.0}, y3[10] = {0.0};
  int k1 = vcn_port(ex1, 3, y1, 10), k2 = vcn_port(ex1, 3, y2, 10), k3 = vcn_port(ex2, 3, y3, 10);
  if (k1 != 10 || k2 != 10 || k3 != 10 || memcmp(y1, y2, sizeof y1) != 0 ||
      memcmp(y1, y3, sizeof y1) == 0 || vcn_port(ex1, 3, y1, 0) != -1) return 8;

  printf("c92-02-auxin-looped-venation-canalization: betti1=%d(Y=%d)->%d murray=%.2e(pert=%.3f) mesh_dual=%.2e daisy_cal2_lin=%.3f(id_base=%.3f,meas=0.794,no_pred) negative_control=ok PASS\n",
         tree_b1, n_ybranch, loop_b1, murray_err, ep[2], max_mesh_err, cal_daisy_lin, id_base_lin);
  return 0;
}
