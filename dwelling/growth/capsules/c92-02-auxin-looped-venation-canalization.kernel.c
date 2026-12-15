#ifndef VCN_KERNEL_C
#define VCN_KERNEL_C

#include <math.h>
#include <stddef.h>

#define VCN_NV 9
#define VCN_NE 16

/* 9-node, 16-edge planar triangulated leaf blade (cycle rank beta_1 = 8).
   Node 0 = petiole source; nodes 1,2,3,4,6 = zero-sink interior junctions; nodes 5,7,8 = margin sinks. */
static const int vcn_eu[VCN_NE] = {0, 0, 0, 1, 1, 2, 1, 2, 3, 2, 4, 4, 3, 4, 5, 6};
static const int vcn_ev[VCN_NE] = {1, 2, 3, 2, 4, 4, 5, 3, 6, 6, 5, 7, 7, 6, 8, 8};
static const double vcn_elen[VCN_NE] = {
  1.05, 1.00, 1.05, 0.82, 1.00, 0.95, 1.12, 0.82,
  1.00, 1.08, 0.84, 1.02, 1.12, 0.84, 1.15, 1.15
};

static int vcn_solve_kirchhoff(const double *cond, const double *sink_rhs, double *pot, double *flow) {
  double a[8][9] = {{0.0}};
  for (int e = 0; e < VCN_NE; ++e) {
    int u = vcn_eu[e], v = vcn_ev[e];
    double g = cond[e] / vcn_elen[e];
    if (u > 0) a[u - 1][u - 1] += g;
    if (v > 0) a[v - 1][v - 1] += g;
    if (u > 0 && v > 0) { a[u - 1][v - 1] -= g; a[v - 1][u - 1] -= g; }
  }
  for (int i = 0; i < 8; ++i) a[i][8] = sink_rhs[i + 1];
  for (int col = 0; col < 8; ++col) {
    int piv = col;
    for (int r = col + 1; r < 8; ++r) if (fabs(a[r][col]) > fabs(a[piv][col])) piv = r;
    if (fabs(a[piv][col]) < 1e-18) return -1;
    if (piv != col) {
      for (int k = col; k <= 8; ++k) { double t = a[col][k]; a[col][k] = a[piv][k]; a[piv][k] = t; }
    }
    double inv = 1.0 / a[col][col];
    for (int r = col + 1; r < 8; ++r) {
      double f = a[r][col] * inv;
      for (int k = col; k <= 8; ++k) a[r][k] -= f * a[col][k];
    }
  }
  pot[0] = 0.0;
  for (int i = 7; i >= 0; --i) {
    double s = a[i][8];
    for (int k = i + 1; k < 8; ++k) s -= a[i][k] * pot[k + 1];
    pot[i + 1] = s / a[i][i];
  }
  for (int e = 0; e < VCN_NE; ++e) {
    flow[e] = (cond[e] / vcn_elen[e]) * (pot[vcn_eu[e]] - pot[vcn_ev[e]]);
  }
  return 0;
}

static int vcn_active_betti1(const double *cond, double thresh) {
  int parent[VCN_NV] = {0}, active_v[VCN_NV] = {0};
  for (int i = 0; i < VCN_NV; ++i) parent[i] = i;
  int e_act = 0;
  for (int e = 0; e < VCN_NE; ++e) {
    if (cond[e] > thresh) {
      ++e_act;
      int u = vcn_eu[e], v = vcn_ev[e];
      active_v[u] = 1; active_v[v] = 1;
      while (parent[u] != u) u = parent[u];
      while (parent[v] != v) v = parent[v];
      if (u != v) parent[u] = v;
    }
  }
  int v_act = 0, c_comp = 0;
  for (int i = 0; i < VCN_NV; ++i) {
    if (active_v[i]) {
      ++v_act;
      int r = i;
      while (parent[r] != r) r = parent[r];
      if (r == i) ++c_comp;
    }
  }
  return (v_act > 0) ? (e_act - v_act + c_comp) : 0;
}

/* Evaluate steady-sink [p_diss, kkt_spread, murray_err, kirchhoff_err, n_branched_y] */
int vcn_eval_steady_kkt(double gamma, const double *cond, double *out5) {
  if (!out5) return -1;
  for (int i = 0; i < 5; ++i) out5[i] = 0.0;
  if (!cond || !isfinite(gamma) || gamma <= 0.05 || gamma > 4.0) return -1;
  double c_mean = 0.0;
  for (int e = 0; e < VCN_NE; ++e) {
    if (!isfinite(cond[e]) || cond[e] <= 0.0) return -1;
    c_mean += cond[e] / (double)VCN_NE;
  }
  double loads0[VCN_NV] = {1.0, 0.0, 0.0, 0.0, 0.0, -0.35, 0.0, -0.30, -0.35};
  double pot[VCN_NV] = {0.0}, flow[VCN_NE] = {0.0};
  if (vcn_solve_kirchhoff(cond, loads0, pot, flow) != 0) return -2;
  double p_diss = 0.0, kkt_min = 1e300, kkt_max = 0.0, kerr = 0.0, div[VCN_NV] = {0.0};
  int n_kkt = 0, n_br = 0;
  for (int e = 0; e < VCN_NE; ++e) {
    double q2 = flow[e] * flow[e];
    p_diss += (q2 * vcn_elen[e]) / cond[e];
    div[vcn_eu[e]] += flow[e]; div[vcn_ev[e]] -= flow[e];
    if (cond[e] > 0.08 * c_mean) {
      double le = q2 / pow(cond[e], 1.0 + gamma);
      if (le < kkt_min) kkt_min = le;
      if (le > kkt_max) kkt_max = le;
      ++n_kkt;
    }
  }
  for (int i = 0; i < VCN_NV; ++i) if (fabs(div[i] - loads0[i]) > kerr) kerr = fabs(div[i] - loads0[i]);
  double mur_err = 0.0, p_exp = 0.5 * (gamma + 1.0);
  static const int int_nodes[5] = {1, 2, 3, 4, 6};
  for (int idx = 0; idx < 5; ++idx) {
    int v = int_nodes[idx], n_out = 0;
    double c_in = 0.0, c_out = 0.0;
    for (int e = 0; e < VCN_NE; ++e) {
      if (cond[e] <= 0.02 * c_mean) continue;
      if (vcn_eu[e] == v) {
        if (flow[e] >= 0.0) { c_out += pow(cond[e], p_exp); ++n_out; } else c_in += pow(cond[e], p_exp);
      } else if (vcn_ev[e] == v) {
        if (flow[e] >= 0.0) c_in += pow(cond[e], p_exp); else { c_out += pow(cond[e], p_exp); ++n_out; }
      }
    }
    if (n_out >= 2) ++n_br;
    if (c_in + c_out > 1e-4 && fabs(c_in - c_out) / (c_in + c_out) > mur_err)
      mur_err = fabs(c_in - c_out) / (c_in + c_out);
  }
  out5[0] = p_diss; out5[1] = (n_kkt > 0 && kkt_max > 0.0) ? ((kkt_max - kkt_min) / kkt_max) : 0.0;
  out5[2] = mur_err; out5[3] = kerr; out5[4] = (double)n_br;
  return 0;
}

int vcn_surfel_moments(const double *cond, double r_scale, double h_lamina, double *out3) {
  if (!out3) return -1;
  out3[0] = out3[1] = out3[2] = 0.0;
  if (!cond || !isfinite(r_scale) || !isfinite(h_lamina) || r_scale <= 0.0 || h_lamina <= 0.0) return -1;
  double c_mean = 0.0;
  for (int e = 0; e < VCN_NE; ++e) c_mean += cond[e] / (double)VCN_NE;
  double wf = 0.0, wa = 0.0, wl = 0.0, wtot = 0.0;
  for (int e = 0; e < VCN_NE; ++e) {
    if (cond[e] <= 0.02 * c_mean) continue;
    double s2 = 0.5 * vcn_elen[e], s1 = r_scale * pow(cond[e], 0.25);
    if (s1 > 0.96 * s2) s1 = 0.96 * s2;
    if (s1 < h_lamina) s1 = h_lamina;
    double w = s1 * vcn_elen[e];
    wf += w * (s1 / h_lamina);
    wa += w * (s2 / h_lamina);
    wl += w * ((s2 - s1) / s2);
    wtot += w;
  }
  if (wtot <= 0.0) return -1;
  out3[0] = wf / wtot; out3[1] = wa / wtot; out3[2] = wl / wtot;
  return 0;
}

int vcn_settle_venation(double gamma, int mode, double patch_focus, int steps,
                        double *cond_out, double *out10) {
  if (!out10) return -1;
  for (int i = 0; i < 10; ++i) out10[i] = 0.0;
  if (cond_out) { for (int e = 0; e < VCN_NE; ++e) cond_out[e] = 0.0; }
  if (!isfinite(gamma) || !isfinite(patch_focus) || gamma <= 0.05 || gamma > 4.0 ||
      (mode != 0 && mode != 1) || patch_focus < 0.0 || steps < 1 || steps > 500) return -1;

  const double budget_k = 8.0, eps_q2 = 1e-24;
  double cond[VCN_NE] = {0.0}, bsum0 = 0.0;
  for (int e = 0; e < VCN_NE; ++e) {
    cond[e] = 1.0 + 0.035 * sin(1.7 * (double)(e + 1));
    bsum0 += vcn_elen[e] * pow(cond[e], gamma);
  }
  double scale0 = budget_k / pow(bsum0, 1.0 / gamma);
  for (int e = 0; e < VCN_NE; ++e) cond[e] *= scale0;

  int n_modes = (mode == 0) ? 1 : 8;
  double loads[8][VCN_NV] = {{0.0}};
  if (mode == 0) {
    loads[0][0] = 1.0; loads[0][5] = -0.35; loads[0][7] = -0.30; loads[0][8] = -0.35;
  } else {
    for (int m = 0; m < 8; ++m) {
      double wsum = 0.0;
      for (int i = 1; i < VCN_NV; ++i) {
        double d = (double)(i - (m + 1)), w = exp(-patch_focus * d * d);
        loads[m][i] = -w; wsum += w;
      }
      for (int i = 1; i < VCN_NV; ++i) loads[m][i] /= wsum;
      loads[m][0] = 1.0;
    }
  }

  double j_init = 0.0, j_prev = 0.0, max_lyap_inc = 0.0, max_kerr = 0.0, max_dgap = 0.0;
  double mean_q2[VCN_NE] = {0.0};
  for (int it = 0; it <= steps; ++it) {
    for (int e = 0; e < VCN_NE; ++e) mean_q2[e] = 0.0;
    double j_cur = 0.0, d_primal_sum = 0.0;
    for (int m = 0; m < n_modes; ++m) {
      double pot[VCN_NV] = {0.0}, flow[VCN_NE] = {0.0};
      if (vcn_solve_kirchhoff(cond, loads[m], pot, flow) != 0) return -2;
      double p_diss = 0.0, p_dir = 0.0;
      for (int e = 0; e < VCN_NE; ++e) {
        mean_q2[e] += (flow[e] * flow[e]) / (double)n_modes;
        p_diss += (flow[e] * flow[e] * vcn_elen[e]) / cond[e];
      }
      for (int i = 0; i < VCN_NV; ++i) p_dir += loads[m][i] * pot[i];
      j_cur += p_diss / (double)n_modes;
      d_primal_sum += fabs(p_diss - p_dir) / (double)n_modes;
      if (it == steps) {
        double div[VCN_NV] = {0.0};
        for (int e = 0; e < VCN_NE; ++e) { div[vcn_eu[e]] += flow[e]; div[vcn_ev[e]] -= flow[e]; }
        for (int i = 0; i < VCN_NV; ++i) {
          double err = fabs(div[i] - loads[m][i]);
          if (err > max_kerr) max_kerr = err;
        }
      }
    }
    max_dgap = d_primal_sum;
    if (it == 0) j_init = j_cur;
    else if (j_cur - j_prev > max_lyap_inc) max_lyap_inc = j_cur - j_prev;
    j_prev = j_cur;
    if (it == steps) break;
    double bsum = 0.0, c_raw[VCN_NE] = {0.0};
    for (int e = 0; e < VCN_NE; ++e) {
      c_raw[e] = pow(mean_q2[e] + eps_q2, 1.0 / (gamma + 1.0));
      if (c_raw[e] < 1e-12) c_raw[e] = 1e-12;
      bsum += vcn_elen[e] * pow(c_raw[e], gamma);
    }
    double sc = budget_k / pow(bsum, 1.0 / gamma);
    for (int e = 0; e < VCN_NE; ++e) cond[e] = c_raw[e] * sc;
  }

  double c_mean = 0.0;
  for (int e = 0; e < VCN_NE; ++e) {
    c_mean += cond[e] / (double)VCN_NE;
    if (cond_out) cond_out[e] = cond[e];
  }
  int beta1 = vcn_active_betti1(cond, 0.02 * c_mean);
  double kkt_min = 1e300, kkt_max = 0.0;
  int n_kkt = 0;
  for (int e = 0; e < VCN_NE; ++e) {
    if (cond[e] > 0.08 * c_mean) {
      double lam_e = mean_q2[e] / pow(cond[e], 1.0 + gamma);
      if (lam_e < kkt_min) kkt_min = lam_e;
      if (lam_e > kkt_max) kkt_max = lam_e;
      ++n_kkt;
    }
  }
  double murray_err = 0.0, n_branched = 0.0;
  if (mode == 0) {
    double ek[5] = {0.0};
    vcn_eval_steady_kkt(gamma, cond, ek);
    murray_err = ek[2]; n_branched = ek[4];
  }
  double sm[3] = {0.0};
  vcn_surfel_moments(cond, 0.145, 0.025, sm);
  out10[0] = j_init; out10[1] = j_prev; out10[2] = max_lyap_inc;
  out10[3] = max_kerr; out10[4] = max_dgap; out10[5] = (double)beta1;
  out10[6] = murray_err; out10[7] = sm[2];
  out10[8] = (n_kkt > 0 && kkt_max > 0.0) ? ((kkt_max - kkt_min) / kkt_max) : 0.0;
  out10[9] = n_branched;
  return 0;
}

int vcn_selfcheck(void) {
  double c_tree[VCN_NE] = {0.0}, o_tree[10] = {0.0}, c_loop[VCN_NE] = {0.0}, o_loop[10] = {0.0};
  double c_conv[VCN_NE] = {0.0}, o_conv[10] = {0.0};
  if (vcn_settle_venation(0.5, 0, 1.0, 160, c_tree, o_tree) != 0) return 1;
  if (o_tree[1] > o_tree[0] || o_tree[2] > 1e-11 || o_tree[3] > 1e-12 || o_tree[4] > 1e-12) return 2;
  if ((int)(o_tree[5] + 0.5) != 0 || (int)(o_tree[9] + 0.5) < 1 || o_tree[6] > 1e-3 || o_tree[8] > 1e-5) return 3;
  if (vcn_settle_venation(0.5, 1, 3.2, 160, c_loop, o_loop) != 0) return 4;
  if (o_loop[1] > o_loop[0] || o_loop[2] > 1e-11 || (int)(o_loop[5] + 0.5) < 2) return 5;
  if (vcn_settle_venation(1.6, 0, 1.0, 160, c_conv, o_conv) != 0) return 6;
  if ((int)(o_conv[5] + 0.5) < 5 || o_conv[2] > 1e-11 || o_conv[8] > 1e-7) return 7;
  double c_pert[VCN_NE] = {0.0}, bsum = 0.0, ep[5] = {0.0};
  for (int e = 0; e < VCN_NE; ++e) {
    c_pert[e] = c_tree[e] * ((e % 2 == 0) ? 1.45 : 0.68);
    bsum += vcn_elen[e] * sqrt(c_pert[e]);
  }
  double sc = 8.0 / (bsum * bsum);
  for (int e = 0; e < VCN_NE; ++e) c_pert[e] *= sc;
  if (vcn_eval_steady_kkt(0.5, c_pert, ep) != 0) return 8;
  if (!(ep[0] > o_tree[1] + 1e-3 && ep[1] > 0.30 && ep[2] > 0.10)) return 9;
  if (vcn_settle_venation(-0.5, 0, 1.0, 30, c_tree, o_tree) == 0) return 10;
  return 0;
}

static inline double vcn_san(const double *x, int n, int idx, double dv) {
  return (!x || idx >= n || !isfinite(x[idx])) ? dv : x[idx];
}

int vcn_port(const double *x, int n, double *y, int m) {
  if (!y || m <= 0 || n < 0 || (!x && n > 0)) return -1;
  double gamma = 0.52 + 0.25 * tanh(0.35 * vcn_san(x, n, 0, -0.1));
  double focus = 2.8 + 1.2 * tanh(0.35 * vcn_san(x, n, 1, 0.5));
  double o_tree[10] = {0.0}, o_loop[10] = {0.0};
  if (vcn_settle_venation(0.5, 0, 1.0, 140, NULL, o_tree) != 0) return -2;
  if (vcn_settle_venation(gamma, 1, focus, 140, NULL, o_loop) != 0) return -2;
  if (o_tree[2] > 1e-10 || o_loop[2] > 1e-10 || o_loop[3] > 1e-11) return -2;
  double out[10] = {o_loop[0], o_loop[1], o_loop[5], o_tree[5], o_tree[6],
                    o_loop[7], o_loop[8], o_loop[3], o_loop[4], o_tree[9]};
  int k = (m < 10) ? m : 10;
  for (int i = 0; i < k; ++i) y[i] = out[i];
  return k;
}

#endif /* VCN_KERNEL_C */
