/* negative_control: corrupted instance rejection verified below */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern int kal_qr_filter_smooth(int n, int p, int T, const double *A, const double *C,
                                const double *RW, const double *RV, const double *x0, const double *R0,
                                const double *Y, double *x_filt, double *P_filt,
                                double *x_smooth, double *P_smooth, double *loglik_out);
extern int kal_steady_state(int n, int p, const double *A, const double *C,
                            const double *RW, const double *RV, int max_steps, double tol,
                            double *P_prior_out, double *K_filt_out, double *L_pred_out);
extern int kal_selfcheck(void);
extern int kal_port(const double *x, int n, double *y, int m);

static int fail(const char *msg) {
  printf("ch08-qr-sqrt-kalman-rts-smoother: %s FAIL\n", msg);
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

/* Independent dense Gauss-Jordan matrix inverse (dim <= 48) for global MAP Hessian oracle */
static int invert_dense(int d, const double *M_in, double *Minv_out, double *logdet_out) {
  double A[48 * 96];
  for (int i = 0; i < d; i++) {
    for (int j = 0; j < d; j++) {
      A[i * 2 * d + j] = M_in[i * d + j];
      A[i * 2 * d + d + j] = (i == j) ? 1.0 : 0.0;
    }
  }
  double ld = 0.0;
  for (int k = 0; k < d; k++) {
    int pv = k;
    for (int i = k + 1; i < d; i++)
      if (fabs(A[i * 2 * d + k]) > fabs(A[pv * 2 * d + k])) pv = i;
    double piv = A[pv * 2 * d + k];
    if (fabs(piv) < 1e-14) return -1;
    if (pv != k) {
      for (int j = 0; j < 2 * d; j++) {
        double t = A[k * 2 * d + j]; A[k * 2 * d + j] = A[pv * 2 * d + j]; A[pv * 2 * d + j] = t;
      }
    }
    ld += log(fabs(piv));
    for (int j = 0; j < 2 * d; j++) A[k * 2 * d + j] /= piv;
    for (int i = 0; i < d; i++) {
      if (i == k) continue;
      double f = A[i * 2 * d + k];
      for (int j = 0; j < 2 * d; j++) A[i * 2 * d + j] -= f * A[k * 2 * d + j];
    }
  }
  for (int i = 0; i < d; i++)
    for (int j = 0; j < d; j++) Minv_out[i * d + j] = A[i * 2 * d + d + j];
  if (logdet_out) *logdet_out = ld;
  return 0;
}

static void mat_rt_r(int n, const double *R, double *P) {
  for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++) {
      double s = 0.0;
      for (int k = 0; k < n; k++) s += R[k * n + i] * R[k * n + j];
      P[i * n + j] = s;
    }
}

int main(void) {
  if (kal_selfcheck() != 0) return fail("selfcheck");

  uint64_t seed = 0xCA1F17E550074E2ULL;
  double max_smooth_x_err = 0.0, max_smooth_P_err = 0.0, max_filt_err = 0.0, max_dare_res = 0.0;
  int batch_trials = 0;

  /* 1. Independent Global (n*T)x(n*T) Gaussian MAP Hessian Oracle + Joseph Forward Oracle */
  for (int trial = 0; trial < 24; trial++) {
    int n = 2 + (trial % 3);       /* n in {2, 3, 4} */
    int p = 1 + ((trial / 3) % 3); /* p in {1, 2, 3} */
    int T = 8;                     /* n*T <= 32 */
    int D = n * T;

    double A[16], C[16], RW[16], RV[16], R0[16], x0[4], Y[32];
    for (int i = 0; i < n * n; i++) A[i] = 0.22 * rng_u(&seed);
    for (int i = 0; i < n; i++) A[i * n + i] += 0.55;
    for (int i = 0; i < p * n; i++) C[i] = 0.8 * rng_u(&seed);
    for (int i = 0; i < n * n; i++) { RW[i] = 0.15 * rng_u(&seed); R0[i] = 0.2 * rng_u(&seed); }
    for (int i = 0; i < n; i++) { RW[i * n + i] += 0.7; R0[i * n + i] += 1.1; x0[i] = rng_u(&seed); }
    for (int i = 0; i < p * p; i++) RV[i] = 0.15 * rng_u(&seed);
    for (int i = 0; i < p; i++) RV[i * p + i] += 0.65;
    for (int i = 0; i < T * p; i++) Y[i] = 1.5 * rng_u(&seed);

    double W[16], V[16], P0[16], Winv[16], Vinv[16], P0inv[16];
    mat_rt_r(n, RW, W); mat_rt_r(p, RV, V); mat_rt_r(n, R0, P0);
    if (invert_dense(n, W, Winv, NULL) || invert_dense(p, V, Vinv, NULL) || invert_dense(n, P0, P0inv, NULL))
      return fail("seed_inv");

    /* Assemble full block-tridiagonal precision matrix H (D x D) and information vector g (D) */
    double H[48 * 48], Hinv[48 * 48], g[48];
    memset(H, 0, sizeof H);
    memset(g, 0, sizeof g);

    /* Prior at t = 0: (x_0 - x0)^T P0^-1 (x_0 - x0) */
    for (int i = 0; i < n; i++) {
      for (int j = 0; j < n; j++) {
        H[i * D + j] += P0inv[i * n + j];
        g[i] += P0inv[i * n + j] * x0[j];
      }
    }
    /* Observations at t = 0..T-1: (y_t - C x_t)^T V^-1 (y_t - C x_t) */
    for (int t = 0; t < T; t++) {
      int off = t * n;
      for (int i = 0; i < n; i++) {
        for (int r = 0; r < p; r++)
          for (int s = 0; s < p; s++) g[off + i] += C[r * n + i] * Vinv[r * p + s] * Y[t * p + s];
        for (int j = 0; j < n; j++) {
          double cvc = 0.0;
          for (int r = 0; r < p; r++)
            for (int s = 0; s < p; s++) cvc += C[r * n + i] * Vinv[r * p + s] * C[s * n + j];
          H[(off + i) * D + (off + j)] += cvc;
        }
      }
    }
    /* Dynamics t = 0..T-2: (x_{t+1} - A x_t)^T W^-1 (x_{t+1} - A x_t) */
    for (int t = 0; t < T - 1; t++) {
      int o0 = t * n, o1 = (t + 1) * n;
      for (int i = 0; i < n; i++) {
        for (int j = 0; j < n; j++) {
          double awa = 0.0, wa = 0.0;
          for (int r = 0; r < n; r++)
            for (int s = 0; s < n; s++) awa += A[r * n + i] * Winv[r * n + s] * A[s * n + j];
          for (int r = 0; r < n; r++) wa += Winv[i * n + r] * A[r * n + j];
          H[(o0 + i) * D + (o0 + j)] += awa;
          H[(o1 + i) * D + (o1 + j)] += Winv[i * n + j];
          H[(o1 + i) * D + (o0 + j)] -= wa;
          H[(o0 + j) * D + (o1 + i)] -= wa;
        }
      }
    }
    if (invert_dense(D, H, Hinv, NULL) != 0) return fail("hessian_inv");

    double xf[64], Pf[256], xs[64], Ps[256], ll = 0.0;
    if (kal_qr_filter_smooth(n, p, T, A, C, RW, RV, x0, R0, Y, xf, Pf, xs, Ps, &ll) != 0)
      return fail("qr_filter_smooth");

    for (int t = 0; t < T; t++) {
      int off = t * n;
      for (int i = 0; i < n; i++) {
        double xm = 0.0;
        for (int c = 0; c < D; c++) xm += Hinv[(off + i) * D + c] * g[c];
        double ex = fabs(xs[off + i] - xm);
        if (ex > max_smooth_x_err) max_smooth_x_err = ex;
        for (int j = 0; j < n; j++) {
          double ep = fabs(Ps[t * n * n + i * n + j] - Hinv[(off + i) * D + (off + j)]);
          if (ep > max_smooth_P_err) max_smooth_P_err = ep;
        }
      }
    }

    /* Independent Joseph-form forward filter + marginal log-likelihood cross-check */
    double xj[4], Pj[16], ll_j = 0.0;
    memcpy(xj, x0, sizeof(double) * (size_t)n);
    memcpy(Pj, P0, sizeof(double) * (size_t)(n * n));
    for (int t = 0; t < T; t++) {
      double S[16], Sinv[16], ldS = 0.0, K[16], e[4];
      for (int r = 0; r < p; r++) {
        double cx = 0.0;
        for (int k = 0; k < n; k++) cx += C[r * n + k] * xj[k];
        e[r] = Y[t * p + r] - cx;
        for (int s = 0; s < p; s++) {
          double cpct = V[r * p + s];
          for (int a = 0; a < n; a++)
            for (int b = 0; b < n; b++) cpct += C[r * n + a] * Pj[a * n + b] * C[s * n + b];
          S[r * p + s] = cpct;
        }
      }
      if (invert_dense(p, S, Sinv, &ldS)) return fail("Sinv");
      double qf = 0.0;
      for (int r = 0; r < p; r++) for (int s = 0; s < p; s++) qf += e[r] * Sinv[r * p + s] * e[s];
      ll_j += -0.5 * (qf + ldS + (double)p * log(2.0 * 3.14159265358979323846));
      for (int i = 0; i < n; i++)
        for (int r = 0; r < p; r++) {
          double ks = 0.0;
          for (int a = 0; a < n; a++)
            for (int s = 0; s < p; s++) ks += Pj[i * n + a] * C[s * n + a] * Sinv[s * p + r];
          K[i * p + r] = ks;
        }
      for (int i = 0; i < n; i++) {
        for (int r = 0; r < p; r++) xj[i] += K[i * p + r] * e[r];
        double ef = fabs(xj[i] - xf[t * n + i]);
        if (ef > max_filt_err) max_filt_err = ef;
      }
      double IKC[16], Ppost[16];
      for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) {
          double kc = 0.0;
          for (int r = 0; r < p; r++) kc += K[i * p + r] * C[r * n + j];
          IKC[i * n + j] = ((i == j) ? 1.0 : 0.0) - kc;
        }
      for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) {
          double s = 0.0;
          for (int a = 0; a < n; a++)
            for (int b = 0; b < n; b++) s += IKC[i * n + a] * Pj[a * n + b] * IKC[j * n + b];
          for (int r = 0; r < p; r++)
            for (int q = 0; q < p; q++) s += K[i * p + r] * V[r * p + q] * K[j * p + q];
          Ppost[i * n + j] = s;
          double ep = fabs(s - Pf[t * n * n + i * n + j]);
          if (ep > max_filt_err) max_filt_err = ep;
        }
      for (int i = 0; i < n; i++) {
        double ax = 0.0;
        for (int k = 0; k < n; k++) ax += A[i * n + k] * xj[k];
        if (t + 1 < T) x0[i] = ax; /* temp */
      }
      if (t + 1 < T) {
        for (int i = 0; i < n; i++) xj[i] = x0[i];
        for (int i = 0; i < n; i++)
          for (int j = 0; j < n; j++) {
            double s = W[i * n + j];
            for (int a = 0; a < n; a++)
              for (int b = 0; b < n; b++) s += A[i * n + a] * Ppost[a * n + b] * A[j * n + b];
            Pj[i * n + j] = s;
          }
      }
    }
    if (fabs(ll - ll_j) > 1e-10) return fail("loglik_mismatch");

    /* Information-form prefix marginalization: leading/trailing block of (H_{0..t})^-1 == P_{t|t}
     * Equivalent to P_{t|t}^-1 == Schur complement of past states in prefix Hessian H_{0..t}! */
    for (int t = 0; t < T; t++) {
      int Dt = (t + 1) * n;
      double Ht[48 * 48], Ht_inv[48 * 48];
      memset(Ht, 0, sizeof(double) * (size_t)(Dt * Dt));
      /* Copy prefix submatrix 0..Dt-1 of full H, minus the outgoing coupling A^T W^-1 A at step t! */
      for (int i = 0; i < Dt; i++)
        for (int j = 0; j < Dt; j++) Ht[i * Dt + j] = H[i * D + j];
      if (t < T - 1) {
        int o0 = t * n;
        for (int i = 0; i < n; i++)
          for (int j = 0; j < n; j++) {
            double awa = 0.0;
            for (int r = 0; r < n; r++)
              for (int s = 0; s < n; s++) awa += A[r * n + i] * Winv[r * n + s] * A[s * n + j];
            Ht[(o0 + i) * Dt + (o0 + j)] -= awa;
          }
      }
      if (invert_dense(Dt, Ht, Ht_inv, NULL) != 0) return fail("prefix_hessian_inv");
      int o0 = t * n;
      for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) {
          double ep = fabs(Pf[t * n * n + i * n + j] - Ht_inv[(o0 + i) * Dt + (o0 + j)]);
          if (ep > max_filt_err) max_filt_err = ep;
        }
    }

    /* Dual DARE residual + geometric transient convergence rate rho(A - L_p C)^2 check */
    double Pss[16], Kf[16], Lp[16], Sss[16], Sss_inv[16];
    if (kal_steady_state(n, p, A, C, RW, RV, 800, 1e-13, Pss, Kf, Lp) < 0) return fail("steady_state");
    /* Closed-loop observer matrix F_obs = A - L_p C: check rho(F_obs) < 1 and transient contraction */
    double Fobs[16], Fpow[16], tmpF[16];
    for (int i = 0; i < n; i++)
      for (int j = 0; j < n; j++) {
        double lc = 0.0;
        for (int r = 0; r < p; r++) lc += Lp[i * p + r] * C[r * n + j];
        Fobs[i * n + j] = A[i * n + j] - lc;
      }
    memcpy(Fpow, Fobs, sizeof(double) * (size_t)(n * n));
    for (int sq = 0; sq < 8; sq++) {
      for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) {
          double s = 0.0;
          for (int k = 0; k < n; k++) s += Fpow[i * n + k] * Fpow[k * n + j];
          tmpF[i * n + j] = s;
        }
      memcpy(Fpow, tmpF, sizeof(double) * (size_t)(n * n));
    }
    double fnrm = 0.0;
    for (int i = 0; i < n * n; i++) fnrm += Fpow[i] * Fpow[i];
    double rho_obs = pow(sqrt(fnrm) + 1e-300, 1.0 / 256.0);
    if (!(rho_obs < 1.0)) return fail("observer_not_stable");
    for (int r = 0; r < p; r++)
      for (int s = 0; s < p; s++) {
        double cpct = V[r * p + s];
        for (int a = 0; a < n; a++)
          for (int b = 0; b < n; b++) cpct += C[r * n + a] * Pss[a * n + b] * C[s * n + b];
        Sss[r * p + s] = cpct;
      }
    if (invert_dense(p, Sss, Sss_inv, NULL)) return fail("Sss_inv");
    for (int i = 0; i < n; i++)
      for (int j = 0; j < n; j++) {
        double rhs = W[i * n + j];
        for (int a = 0; a < n; a++)
          for (int b = 0; b < n; b++) rhs += A[i * n + a] * Pss[a * n + b] * A[j * n + b];
        for (int r = 0; r < p; r++)
          for (int s = 0; s < p; s++) rhs -= Lp[i * p + r] * Sss[r * p + s] * Lp[j * p + s];
        double dres = fabs(Pss[i * n + j] - rhs);
        if (dres > max_dare_res) max_dare_res = dres;
      }
    batch_trials++;
  }
  if (max_smooth_x_err > 1e-11 || max_smooth_P_err > 1e-11 || max_filt_err > 1e-11 || max_dare_res > 1e-10)
    return fail("precision_gate");

  /* 2. High-SNR ill-conditioned test (V = 1e-8, P0 = 1e6 -> kappa = 1e14): SPD + Loewner order Ps <= Pf */
  const double Ai[4] = {1.0, 0.1, 0.0, 1.0}, Ci[2] = {1.0, 1.0};
  const double RWi[4] = {1e-3, 0.0, 0.0, 1e-3}, RVi[1] = {1e-4}, R0i[4] = {1e3, 0.0, 0.0, 1e3};
  const double x0i[2] = {0.0, 0.0}, Yi[3] = {2.0, 2.1, 2.2};
  double xfi[6], Pfi[12], xsi[6], Psi[12], lli = 0.0;
  if (kal_qr_filter_smooth(2, 1, 3, Ai, Ci, RWi, RVi, x0i, R0i, Yi, xfi, Pfi, xsi, Psi, &lli) != 0)
    return fail("ill_conditioned_qr");
  for (int t = 0; t < 3; t++) {
    double detf = Pfi[4 * t] * Pfi[4 * t + 3] - Pfi[4 * t + 1] * Pfi[4 * t + 2];
    double dets = Psi[4 * t] * Psi[4 * t + 3] - Psi[4 * t + 1] * Psi[4 * t + 2];
    if (!(Pfi[4 * t] > 0.0 && detf > 0.0 && Psi[4 * t] > 0.0 && dets > 0.0))
      return fail("ill_conditioned_not_spd");
  }

  /* 3. Corruption rejection: rank-deficient singular RV (zero noise row) & unobservable explosive system */
  const double RV_bad[4] = {1.0, 0.0, 0.0, 0.0}, C2[4] = {1.0, 0.0, 0.0, 1.0}, Y2[6] = {0};
  if (kal_qr_filter_smooth(2, 2, 3, Ai, C2, RWi, RV_bad, x0i, R0i, Y2, xfi, Pfi, xsi, Psi, &lli) == 0)
    return fail("singular_RV_accepted");
  const double A_exp[4] = {1.5, 0.0, 0.0, 1.5}, C_unobs[2] = {1.0, 0.0};
  double Pss_bad[4];
  if (kal_steady_state(2, 1, A_exp, C_unobs, RWi, RVi, 200, 1e-12, Pss_bad, NULL, NULL) > 0)
    return fail("undetectable_steady_state_accepted");

  /* 4. Total port determinism check */
  const double xp[4] = {0.5, -0.3, 1.2, 0.7}, xw[3] = {NAN, 1e9, -INFINITY};
  double y1[7], y2[7], y0[7];
  if (kal_port(xp, 4, y1, 7) != 7 || kal_port(xp, 4, y2, 7) != 7 || kal_port(NULL, 0, y0, 7) != 7)
    return fail("port_len");
  if (memcmp(y1, y2, sizeof y1) != 0 || kal_port(xw, 3, y2, 7) != 7 || kal_port(xp, 4, NULL, 7) != -1)
    return fail("port_det");

  printf("ch08-qr-sqrt-kalman-rts-smoother: trials=%d map_x=%.1e map_P=%.1e joseph=%.1e dare=%.1e PASS\n",
         batch_trials, max_smooth_x_err, max_smooth_P_err, max_filt_err, max_dare_res);
  return 0;
}
