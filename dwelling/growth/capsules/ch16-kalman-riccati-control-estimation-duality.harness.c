/* negative_control: corrupted instance rejection verified below */
/* ch16 bridge harness: fuses Opus's ch07 (sda) and Carbon's ch08 (kal) in one translation unit!
 * Certifies Kalman-Pontryagin control-estimation duality across steady-state DARE covariances,
 * transposed predictor/LQR gains, closed-loop observer/regulator spectra, finite-horizon
 * minimum-variance = backward-LQR variational cost, and observability <-> stabilizability failure. */
/* #include "ch07-riccati-structure-preserving-doubling.kernel.c" (fused via dependsOn) */
/* #include "ch08-qr-sqrt-kalman-rts-smoother.kernel.c" (fused via dependsOn) */
#include <stdint.h>
#include <stdio.h>

extern int krd_solve_duality(int n, int p, const double *A, const double *C,
                             const double *W, const double *V,
                             double *Sigma_out, double *L_pred_out,
                             double *P_ctrl_out, double *K_lqr_out, double *rho_out);
extern int krd_finite_horizon_duality(int n, int p, int T, const double *A, const double *C,
                                      const double *W, const double *V, const double *P0,
                                      const double *c_T, double *var_est_out, double *cost_lqr_out);
extern int krd_selfcheck(void);
extern int krd_port(const double *x, int n, double *y, int m);

static int fail(const char *msg) {
  printf("ch16-kalman-riccati-control-estimation-duality: %s FAIL\n", msg);
  return 1;
}

static uint64_t rng_next(uint64_t *s) {
  uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
  return z ^ (z >> 31);
}

static double rng_u(uint64_t *s) {
  return ((double)(rng_next(s) & 0xFFFFFFULL) / (double)0x800000ULL) - 1.0;
}

int main(void) {
  if (sda_selfcheck() != 0 || kal_selfcheck() != 0 || krd_selfcheck() != 0)
    return fail("parent_or_bridge_selfcheck");

  uint64_t seed = 0xD0A1177CA15DA91ULL;
  double max_cov_gap = 0.0, max_gain_gap = 0.0, max_rho_gap = 0.0, max_var_gap = 0.0;
  int dual_trials = 0, unstable_open_loop = 0;

  /* 1. 60 MIMO systems (including open-loop unstable!) fused across ch07 sda x ch08 kal x ch16 krd */
  for (int trial = 0; trial < 60; trial++) {
    int n = 1 + (trial % 4);       /* n in 1..4 */
    int p = 1 + ((trial / 4) % 3); /* p in 1..3 */
    double A[16], AT[16], C[16], CT[16], RW[16], RV[16], W[16], V[16], R0[16], P0[16], cT[4];

    double scale_a = (trial % 3 == 0) ? 0.52 : 0.34;
    for (int i = 0; i < n * n; i++) A[i] = scale_a * rng_u(&seed);
    for (int i = 0; i < n; i++) A[i * n + i] += (trial % 3 == 0) ? 0.72 : 0.48;
    for (int i = 0; i < p * n; i++) C[i] = 0.7 * rng_u(&seed);
    for (int i = 0; i < p && i < n; i++) C[i * n + i] += 0.85;

    for (int i = 0; i < n * n; i++) { RW[i] = 0.2 * rng_u(&seed); R0[i] = 0.2 * rng_u(&seed); }
    for (int i = 0; i < n; i++) { RW[i * n + i] += 0.65; R0[i * n + i] += 0.95; cT[i] = rng_u(&seed); }
    for (int i = 0; i < p * p; i++) RV[i] = 0.15 * rng_u(&seed);
    for (int i = 0; i < p; i++) RV[i * p + i] += 0.6;

    for (int i = 0; i < n; i++)
      for (int j = 0; j < n; j++) {
        AT[j * n + i] = A[i * n + j];
        double sw = 0.0, s0 = 0.0;
        for (int k = 0; k < n; k++) { sw += RW[k * n + i] * RW[k * n + j]; s0 += R0[k * n + i] * R0[k * n + j]; }
        W[i * n + j] = sw; P0[i * n + j] = s0;
      }
    for (int i = 0; i < p; i++) {
      for (int j = 0; j < n; j++) CT[j * p + i] = C[i * n + j];
      for (int j = 0; j < p; j++) {
        double sv = 0.0;
        for (int k = 0; k < p; k++) sv += RV[k * p + i] * RV[k * p + j];
        V[i * p + j] = sv;
      }
    }

    double Zzero[16] = {0};
    if (sda_rho(n, p, AT, CT, Zzero) > 1.0) unstable_open_loop++;

    /* Parent A (Opus ch07 sda) on reverse-time control problem (A^T, C^T, W, V) */
    double P_sda[16], K_sda[16];
    if (sda_solve(n, p, AT, CT, W, V, P_sda, K_sda, NULL) <= 0) return fail("sda_parent_failed");

    /* Parent B (Carbon ch08 kal) on forward-time QR-Kalman filter (A, C, RW, RV) */
    double P_kal[16], Kf_kal[16], Lp_kal[16];
    if (kal_steady_state(n, p, A, C, RW, RV, 1800, 1e-13, P_kal, Kf_kal, Lp_kal) <= 0)
      return fail("kal_parent_failed");

    /* Bridge (ch16 krd) */
    double Sig_krd[16], Lp_krd[16], Pc_krd[16], Kl_krd[16], rho_krd = 0.0;
    if (krd_solve_duality(n, p, A, C, W, V, Sig_krd, Lp_krd, Pc_krd, Kl_krd, &rho_krd) != 0)
      return fail("krd_bridge_failed");

    double nrm = 1.0;
    for (int i = 0; i < n * n; i++) nrm += P_sda[i] * P_sda[i];
    nrm = sqrt(nrm);

    for (int i = 0; i < n * n; i++) {
      double g1 = fabs(P_kal[i] - P_sda[i]) / nrm;
      double g2 = fabs(Sig_krd[i] - P_sda[i]) / nrm;
      if (g1 > max_cov_gap) max_cov_gap = g1;
      if (g2 > max_cov_gap) max_cov_gap = g2;
    }
    for (int i = 0; i < n; i++)
      for (int r = 0; r < p; r++) {
        double kt = K_sda[r * n + i];
        double g1 = fabs(Lp_kal[i * p + r] - kt) / (1.0 + fabs(kt));
        double g2 = fabs(Lp_krd[i * p + r] - kt) / (1.0 + fabs(kt));
        if (g1 > max_gain_gap) max_gain_gap = g1;
        if (g2 > max_gain_gap) max_gain_gap = g2;
      }

    double rho_sda = sda_rho(n, p, AT, CT, K_sda);
    double rg = fabs(rho_krd - rho_sda);
    if (rg > max_rho_gap) max_rho_gap = rg;

    /* Finite-horizon variational check: forward QR-Kalman covariance vs backward LQR rollout cost */
    int T = 9;
    double ve = 0.0, cl = 0.0;
    if (krd_finite_horizon_duality(n, p, T, A, C, W, V, P0, cT, &ve, &cl) != 0)
      return fail("finite_horizon_failed");
    /* Cross-check ve against ch08 kal_qr_filter_smooth P_filt at T-1 pushed one step to P_{T|T-1}! */
    double x0z[4] = {0}, Yz[32] = {0}, xf[40], Pf[160], xs[40], Ps[160], ll = 0.0;
    if (kal_qr_filter_smooth(n, p, T, A, C, RW, RV, x0z, R0, Yz, xf, Pf, xs, Ps, &ll) != 0)
      return fail("kal_finite_failed");
    const double *P_Tm1 = &Pf[(T - 1) * n * n];
    double P_T_prior[16];
    for (int i = 0; i < n; i++)
      for (int j = 0; j < n; j++) {
        double s = W[i * n + j];
        for (int a = 0; a < n; a++)
          for (int b = 0; b < n; b++) s += A[i * n + a] * P_Tm1[a * n + b] * A[j * n + b];
        P_T_prior[i * n + j] = s;
      }
    double ve_kal = 0.0;
    for (int i = 0; i < n; i++)
      for (int j = 0; j < n; j++) ve_kal += cT[i] * P_T_prior[i * n + j] * cT[j];
    double vg = fmax(fabs(ve - cl), fabs(cl - ve_kal)) / (1.0 + fabs(cl));
    if (vg > max_var_gap) max_var_gap = vg;

    dual_trials++;
  }
  if (max_cov_gap > 1e-10 || max_gain_gap > 1e-10 || max_rho_gap > 1e-10 || max_var_gap > 1e-12 || unstable_open_loop < 10)
    return fail("duality_precision");

  /* 2. Corruption / Duality Failure Equivalence:
   * Unobservable unstable mode in (A, C) <=> Uncontrollable unstable mode in (A^T, C^T)!
   * All THREE solvers (Opus sda, Carbon kal, Bridge krd) must reject 16/16! */
  int unobs_rej = 0;
  for (int t = 0; t < 16; t++) {
    double lam_u = ((t & 1) ? -1.0 : 1.0) * (1.15 + 0.2 * fabs(rng_u(&seed)));
    double A3[9] = {lam_u, 0.2 * rng_u(&seed), 0.1 * rng_u(&seed),  0.0, 0.5, 0.1,  0.0, -0.1, 0.6};
    double AT3[9], C3[3] = {0.0, 1.0, 0.5}, CT3[3] = {0.0, 1.0, 0.5};
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) AT3[j * 3 + i] = A3[i * 3 + j];
    double RW3[9] = {0.5,0,0, 0,0.5,0, 0,0,0.5}, W3[9] = {0.25,0,0, 0,0.25,0, 0,0,0.25};
    double RV1[1] = {0.5}, V1[1] = {0.25}, P1[9], K1[3], P2[9], L2[3], P3[9], K3[3];
    int r_sda = sda_solve(3, 1, AT3, CT3, W3, V1, P1, K1, NULL);
    int r_kal = kal_steady_state(3, 1, A3, C3, RW3, RV1, 300, 1e-11, P2, NULL, L2);
    int r_krd = krd_solve_duality(3, 1, A3, C3, W3, V1, P2, L2, P3, K3, NULL);
    if (r_sda < 0 && r_kal < 0 && r_krd < 0) unobs_rej++;
  }
  if (unobs_rej != 16) return fail("unobservable_uncontrollable_duality");

  /* 3. Port determinism check */
  const double xp[4] = {0.4, -0.8, 1.3, 0.2}, xw[3] = {NAN, 1e9, -INFINITY};
  double y1[7], y2[7], y0[7];
  if (krd_port(xp, 4, y1, 7) != 7 || krd_port(xp, 4, y2, 7) != 7 || krd_port(NULL, 0, y0, 7) != 7)
    return fail("port_len");
  if (memcmp(y1, y2, sizeof y1) != 0 || krd_port(xw, 3, y2, 7) != 7 || krd_port(xp, 4, NULL, 7) != -1)
    return fail("port_det");

  printf("ch16-kalman-riccati-control-estimation-duality: mimo=%d(unstable=%d) cov=%.1e "
         "gain=%.1e var_lqr=%.1e unobs_unctrl_rej=%d/16 PASS\n",
         dual_trials, unstable_open_loop, max_cov_gap, max_gain_gap, max_var_gap, unobs_rej);
  return 0;
}
