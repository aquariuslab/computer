#ifndef KRD_KERNEL_C
#define KRD_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <string.h>

#define KRD_MAX_N 6
#define KRD_MAX_P 6
#define KRD_MAX_T 32

static void krd_mul(int r, int k, int c, const double *A, const double *B, double *O) {
  double T[KRD_MAX_N * KRD_MAX_N];
  for (int i = 0; i < r; i++)
    for (int j = 0; j < c; j++) {
      double s = 0.0;
      for (int t = 0; t < k; t++) s += A[i * k + t] * B[t * c + j];
      T[i * c + j] = s;
    }
  memcpy(O, T, sizeof(double) * (size_t)(r * c));
}

static void krd_tr(int r, int c, const double *A, double *AT) {
  double T[KRD_MAX_N * KRD_MAX_N];
  for (int i = 0; i < r; i++)
    for (int j = 0; j < c; j++) T[j * r + i] = A[i * c + j];
  memcpy(AT, T, sizeof(double) * (size_t)(r * c));
}

static int krd_lin_solve(int n, int m, const double *M_in, const double *B_in, double *X) {
  double A[KRD_MAX_N * KRD_MAX_N], B[KRD_MAX_N * KRD_MAX_N];
  memcpy(A, M_in, sizeof(double) * (size_t)(n * n));
  memcpy(B, B_in, sizeof(double) * (size_t)(n * m));
  for (int k = 0; k < n; k++) {
    int pv = k;
    for (int i = k + 1; i < n; i++) if (fabs(A[i * n + k]) > fabs(A[pv * n + k])) pv = i;
    if (!(fabs(A[pv * n + k]) > 1e-14)) return -1;
    if (pv != k) {
      for (int j = 0; j < n; j++) { double t = A[k * n + j]; A[k * n + j] = A[pv * n + j]; A[pv * n + j] = t; }
      for (int j = 0; j < m; j++) { double t = B[k * m + j]; B[k * m + j] = B[pv * m + j]; B[pv * m + j] = t; }
    }
    for (int i = k + 1; i < n; i++) {
      double f = A[i * n + k] / A[k * n + k];
      for (int j = k; j < n; j++) A[i * n + j] -= f * A[k * n + j];
      for (int j = 0; j < m; j++) B[i * m + j] -= f * B[k * m + j];
    }
  }
  for (int k = n - 1; k >= 0; k--)
    for (int j = 0; j < m; j++) {
      double s = B[k * m + j];
      for (int t = k + 1; t < n; t++) s -= A[k * n + t] * X[t * m + j];
      X[k * m + j] = s / A[k * n + k];
    }
  return 0;
}

static int krd_is_spd(int n, const double *M) {
  double L[KRD_MAX_N * KRD_MAX_N];
  for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++) {
      if (!isfinite(M[i * n + j]) || fabs(M[i * n + j] - M[j * n + i]) > 1e-9) return 0;
      L[i * n + j] = M[i * n + j];
    }
  for (int k = 0; k < n; k++) {
    if (!(L[k * n + k] > 1e-13)) return 0;
    for (int i = k + 1; i < n; i++) {
      double f = L[i * n + k] / L[k * n + k];
      for (int j = k; j < n; j++) L[i * n + j] -= f * L[k * n + j];
    }
  }
  return 1;
}

static double krd_spec_rad(int n, const double *F) {
  double M[KRD_MAX_N * KRD_MAX_N], lg = 0.0, s2 = 0.0;
  memcpy(M, F, sizeof(double) * (size_t)(n * n));
  for (int k = 0; k < 10; k++) {
    s2 = 0.0;
    for (int i = 0; i < n * n; i++) s2 += M[i] * M[i];
    double s = sqrt(s2);
    if (s <= 0.0) return 0.0;
    for (int i = 0; i < n * n; i++) M[i] /= s;
    lg = 2.0 * lg + log(s);
    krd_mul(n, n, n, M, M, M);
  }
  s2 = 0.0;
  for (int i = 0; i < n * n; i++) s2 += M[i] * M[i];
  return exp((2.0 * lg + log(sqrt(s2) + 1e-300)) / 1024.0);
}

static int krd_est_step(int n, int p, const double *A, const double *C, const double *W,
                        const double *V, const double *P, double *Pn, double *Kf_o, double *Lp_o) {
  double CT[36], PCT[36], S[36], KT[36], CP[36], Kf[36], Lp[36];
  krd_tr(p, n, C, CT);
  krd_mul(n, n, p, P, CT, PCT);
  krd_mul(p, n, p, C, PCT, S);
  for (int i = 0; i < p * p; i++) S[i] += V[i];
  krd_tr(n, p, PCT, CP);
  if (krd_lin_solve(p, n, S, CP, KT) != 0) return -1;
  krd_tr(p, n, KT, Kf);
  krd_mul(n, n, p, A, Kf, Lp);
  if (Kf_o) memcpy(Kf_o, Kf, sizeof(double) * (size_t)(n * p));
  if (Lp_o) memcpy(Lp_o, Lp, sizeof(double) * (size_t)(n * p));

  double F[36], FT[36], FP[36], T1[36], LpT[36], LV[36], LVLT[36];
  krd_mul(n, p, n, Lp, C, F);
  for (int i = 0; i < n * n; i++) F[i] = A[i] - F[i];
  krd_tr(n, n, F, FT);
  krd_mul(n, n, n, F, P, FP);
  krd_mul(n, n, n, FP, FT, T1);
  krd_tr(n, p, Lp, LpT);
  krd_mul(n, p, p, Lp, V, LV);
  krd_mul(n, p, n, LV, LpT, LVLT);
  for (int i = 0; i < n * n; i++) Pn[i] = T1[i] + LVLT[i] + W[i];
  for (int i = 0; i < n; i++)
    for (int j = 0; j < i; j++) Pn[i * n + j] = Pn[j * n + i] = 0.5 * (Pn[i * n + j] + Pn[j * n + i]);
  return 0;
}

int krd_solve_duality(int n, int p, const double *A, const double *C, const double *W, const double *V,
                      double *Sigma_out, double *L_pred_out, double *P_ctrl_out, double *K_lqr_out, double *rho_out) {
  if (n < 1 || n > KRD_MAX_N || p < 1 || p > KRD_MAX_P || !A || !C || !W || !V) return -1;
  if (!Sigma_out || !L_pred_out || !P_ctrl_out || !K_lqr_out) return -1;
  for (int i = 0; i < n * n; i++) if (!isfinite(A[i])) return -1;
  for (int i = 0; i < p * n; i++) if (!isfinite(C[i])) return -1;
  if (!krd_is_spd(n, W) || !krd_is_spd(p, V)) return -1;

  double Ak[36], Gk[36], Hk[36], AT[36], CT[36], ViC[36];
  krd_tr(n, n, A, AT);
  krd_tr(p, n, C, CT);
  if (krd_lin_solve(p, n, V, C, ViC) != 0) return -2;
  krd_mul(n, p, n, CT, ViC, Gk);
  memcpy(Ak, AT, sizeof(double) * (size_t)(n * n));
  memcpy(Hk, W, sizeof(double) * (size_t)(n * n));

  int conv = 0;
  for (int it = 0; it < 64; it++) {
    double M[36], X1[36], X2[36], AkT[36], T[36], dH[36], hn = 0.0, dn = 0.0, an = 0.0;
    krd_mul(n, n, n, Gk, Hk, M);
    for (int i = 0; i < n; i++) M[i * n + i] += 1.0;
    if (krd_lin_solve(n, n, M, Ak, X1) != 0) return -2;
    krd_tr(n, n, Ak, AkT);
    krd_mul(n, n, n, Gk, AkT, T);
    if (krd_lin_solve(n, n, M, T, X2) != 0) return -2;

    krd_mul(n, n, n, AkT, Hk, T);
    krd_mul(n, n, n, T, X1, dH);
    for (int i = 0; i < n * n; i++) { hn += Hk[i] * Hk[i]; dn += dH[i] * dH[i]; Hk[i] += dH[i]; }
    krd_mul(n, n, n, Ak, X2, T);
    for (int i = 0; i < n * n; i++) Gk[i] += T[i];
    krd_mul(n, n, n, Ak, X1, Ak);
    for (int i = 0; i < n; i++)
      for (int j = 0; j < i; j++) {
        Hk[i * n + j] = Hk[j * n + i] = 0.5 * (Hk[i * n + j] + Hk[j * n + i]);
        Gk[i * n + j] = Gk[j * n + i] = 0.5 * (Gk[i * n + j] + Gk[j * n + i]);
      }
    for (int i = 0; i < n * n; i++) an += Ak[i] * Ak[i];
    if (!isfinite(hn) || !isfinite(an) || hn > 1e200 || an > 1e200) return -3;
    if (sqrt(dn) <= 1e-15 * sqrt(hn + 1e-30)) { conv = 1; break; }
  }
  if (!conv || !krd_is_spd(n, Hk)) return -3;

  double Pn[36], Lp[36], res2 = 0.0, pn2 = 1.0;
  if (krd_est_step(n, p, A, C, W, V, Hk, Pn, NULL, Lp) != 0) return -2;
  for (int i = 0; i < n * n; i++) { res2 += (Pn[i] - Hk[i]) * (Pn[i] - Hk[i]); pn2 += Pn[i] * Pn[i]; }
  if (sqrt(res2) > 1e-9 * sqrt(pn2)) return -3;

  double PCT[36], S[36], CP[36], CPAT[36], Fobs[36], Fctrl[36];
  krd_mul(n, n, p, Pn, CT, PCT);
  krd_mul(p, n, p, C, PCT, S);
  for (int i = 0; i < p * p; i++) S[i] += V[i];
  krd_mul(p, n, n, C, Pn, CP);
  krd_mul(p, n, n, CP, AT, CPAT);
  if (krd_lin_solve(p, n, S, CPAT, K_lqr_out) != 0) return -2;

  krd_mul(n, p, n, Lp, C, Fobs);
  krd_mul(n, p, n, CT, K_lqr_out, Fctrl);
  for (int i = 0; i < n * n; i++) { Fobs[i] = A[i] - Fobs[i]; Fctrl[i] = AT[i] - Fctrl[i]; }
  double rho = krd_spec_rad(n, Fobs);
  if (!(rho < 1.0)) return -3;
  for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++)
      if (fabs(Fobs[i * n + j] - Fctrl[j * n + i]) > 1e-10 * (1.0 + sqrt(pn2))) return -3;

  memcpy(Sigma_out, Pn, sizeof(double) * (size_t)(n * n));
  memcpy(P_ctrl_out, Pn, sizeof(double) * (size_t)(n * n));
  memcpy(L_pred_out, Lp, sizeof(double) * (size_t)(n * p));
  if (rho_out) *rho_out = rho;
  return 0;
}

int krd_finite_horizon_duality(int n, int p, int T, const double *A, const double *C, const double *W,
                               const double *V, const double *P0, const double *c_T, double *ve_o, double *cl_o) {
  if (n < 1 || n > KRD_MAX_N || p < 1 || p > KRD_MAX_P || T < 1 || T > KRD_MAX_T) return -1;
  if (!A || !C || !W || !V || !P0 || !c_T || !ve_o || !cl_o) return -1;
  if (!krd_is_spd(n, W) || !krd_is_spd(p, V) || !krd_is_spd(n, P0)) return -1;

  double P_hist[KRD_MAX_T + 1][36], L_hist[KRD_MAX_T][36];
  memcpy(P_hist[0], P0, sizeof(double) * (size_t)(n * n));
  for (int t = 0; t < T; t++)
    if (krd_est_step(n, p, A, C, W, V, P_hist[t], P_hist[t + 1], NULL, L_hist[t]) != 0) return -2;

  double var_e = 0.0, cost = 0.0;
  for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++) var_e += c_T[i] * P_hist[T][i * n + j] * c_T[j];

  double xi[6], xi_p[6], u[6], AT[36], CT[36];
  memcpy(xi, c_T, sizeof(double) * (size_t)n);
  krd_tr(n, n, A, AT);
  krd_tr(p, n, C, CT);
  for (int t = T - 1; t >= 0; t--) {
    for (int r = 0; r < p; r++) {
      double s = 0.0;
      for (int i = 0; i < n; i++) s -= L_hist[t][i * p + r] * xi[i];
      u[r] = s;
    }
    for (int i = 0; i < n; i++)
      for (int j = 0; j < n; j++) cost += xi[i] * W[i * n + j] * xi[j];
    for (int r = 0; r < p; r++)
      for (int s = 0; s < p; s++) cost += u[r] * V[r * p + s] * u[s];
    for (int i = 0; i < n; i++) {
      double s = 0.0;
      for (int j = 0; j < n; j++) s += AT[i * n + j] * xi[j];
      for (int r = 0; r < p; r++) s += CT[i * p + r] * u[r];
      xi_p[i] = s;
    }
    memcpy(xi, xi_p, sizeof(double) * (size_t)n);
  }
  for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++) cost += xi[i] * P0[i * n + j] * xi[j];

  *ve_o = var_e;
  *cl_o = cost;
  return 0;
}

int krd_selfcheck(void) {
  const double A[4] = {1.15, 0.35, -0.2, 0.9}, C[2] = {1.0, 0.4};
  const double W[4] = {0.4, 0.05, 0.05, 0.3}, V[1] = {0.5}, P0[4] = {1.2, 0.1, 0.1, 0.9}, cT[2] = {0.7, -1.1};
  double Sig[4], Lp[2], Pc[4], Kl[2], rho = 1.0, ve = 0.0, cl = 0.0;
  if (krd_solve_duality(2, 1, A, C, W, V, Sig, Lp, Pc, Kl, &rho) != 0 || !(rho < 1.0)) return 1;
  if (fabs(Lp[0] - Kl[0]) > 1e-12 || fabs(Lp[1] - Kl[1]) > 1e-12) return 2;
  if (krd_finite_horizon_duality(2, 1, 10, A, C, W, V, P0, cT, &ve, &cl) != 0) return 3;
  return (fabs(ve - cl) < 1e-12) ? 0 : 4;
}

static double krd_cx(const double *x, int n, int i) {
  return (n > 0 && x && isfinite(x[i % n])) ? x[i % n] : 0.0;
}

int krd_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  double a1 = 1.05 + 0.25 * tanh(krd_cx(x, n, 0)), a2 = 0.75 + 0.15 * tanh(krd_cx(x, n, 1));
  double A[4] = {a1, 0.3, -0.15, a2}, C[2] = {1.0, 0.2 + 0.3 * tanh(krd_cx(x, n, 2))};
  double W[4] = {0.35, 0.04, 0.04, 0.25}, V[1] = {0.4 + 0.2 * fabs(tanh(krd_cx(x, n, 3)))};
  double P0[4] = {1.0, 0.0, 0.0, 1.0}, cT[2] = {1.0, -0.5};
  double Sig[4], Lp[2], Pc[4], Kl[2], rho = 0.0, ve = 0.0, cl = 0.0;
  if (krd_solve_duality(2, 1, A, C, W, V, Sig, Lp, Pc, Kl, &rho) != 0) return -2;
  if (krd_finite_horizon_duality(2, 1, 12, A, C, W, V, P0, cT, &ve, &cl) != 0) return -2;
  double gain_gap = hypot(Lp[0] - Kl[0], Lp[1] - Kl[1]), cost_gap = fabs(ve - cl);
  if (gain_gap > 1e-10 || cost_gap > 1e-10) return -2;
  double out[7] = {Sig[0] + Sig[3], Lp[0], Lp[1], rho, ve, gain_gap, cost_gap};
  int k = (m < 7) ? m : 7;
  for (int i = 0; i < k; i++) { if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2; y[i] = out[i]; }
  return k;
}

#endif /* KRD_KERNEL_C */
