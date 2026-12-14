#ifndef KAL_KERNEL_C
#define KAL_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <string.h>

#define KAL_MAX_N 6
#define KAL_MAX_P 6
#define KAL_MAX_T 64
#define KAL_PI 3.14159265358979323846

/* Cancellation-free Householder QR in-place (rows >= cols), enforcing M[k,k] >= 0 */
static void kal_qr(int rows, int cols, int ld, double *M) {
  double v[3 * KAL_MAX_N + KAL_MAX_P];
  for (int k = 0; k < cols; k++) {
    double s2 = 0.0;
    for (int i = k; i < rows; i++) s2 += M[i * ld + k] * M[i * ld + k];
    double sig = sqrt(s2);
    if (sig <= 1e-30) { for (int i = k; i < rows; i++) M[i * ld + k] = 0.0; continue; }
    double x0 = M[k * ld + k], sgn = (x0 >= 0.0) ? 1.0 : -1.0, v0 = x0 + sgn * sig, bt = 1.0 / (sig * fabs(v0));
    v[0] = v0;
    for (int i = k + 1; i < rows; i++) { v[i - k] = M[i * ld + k]; M[i * ld + k] = 0.0; }
    M[k * ld + k] = -sgn * sig;
    for (int j = k + 1; j < cols; j++) {
      double dot = 0.0;
      for (int i = k; i < rows; i++) dot += v[i - k] * M[i * ld + j];
      for (int i = k; i < rows; i++) M[i * ld + j] -= bt * dot * v[i - k];
    }
    if (sgn > 0.0) for (int j = k; j < cols; j++) M[k * ld + j] = -M[k * ld + j];
  }
}

static void kal_rtr(int n, const double *R, double *P) {
  for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) {
    double s = 0.0;
    for (int k = 0; k < n; k++) s += R[k * n + i] * R[k * n + j];
    P[i * n + j] = s;
  }
}

static int kal_fin(int len, const double *a) {
  if (!a) return -1;
  for (int i = 0; i < len; i++) if (!isfinite(a[i])) return -1;
  return 0;
}

static int kal_mstep(int n, int p, const double *C, const double *RV, const double *xpr,
                     const double *Rpr, const double *y, double *xpo, double *Rpo, double *Ko, double *lli) {
  int d = p + n;
  double M[(KAL_MAX_P + KAL_MAX_N) * (KAL_MAX_P + KAL_MAX_N)], Re[KAL_MAX_P * KAL_MAX_P], Kb[KAL_MAX_N * KAL_MAX_P], ldh = 0.0;
  memset(M, 0, sizeof(double) * (size_t)(d * d));
  for (int r = 0; r < p; r++) for (int c = 0; c < p; c++) M[r * d + c] = RV[r * p + c];
  for (int i = 0; i < n; i++) {
    for (int j = 0; j < p; j++) {
      double s = 0.0;
      for (int k = 0; k < n; k++) s += Rpr[i * n + k] * C[j * n + k];
      M[(p + i) * d + j] = s;
    }
    for (int k = 0; k < n; k++) M[(p + i) * d + p + k] = Rpr[i * n + k];
  }
  kal_qr(d, d, d, M);
  for (int i = 0; i < p; i++) {
    if (!(M[i * d + i] > 1e-13)) return -2;
    ldh += log(M[i * d + i]);
    for (int j = 0; j < p; j++) Re[i * p + j] = (j >= i) ? M[i * d + j] : 0.0;
    for (int k = 0; k < n; k++) Kb[k * p + i] = M[i * d + p + k];
  }
  for (int i = 0; i < n; i++) for (int k = 0; k < n; k++) Rpo[i * n + k] = (k >= i) ? M[(p + i) * d + p + k] : 0.0;
  if (Ko) for (int r = 0; r < n; r++) for (int i = p - 1; i >= 0; i--) {
    double s = Kb[r * p + i];
    for (int j = i + 1; j < p; j++) s -= Re[i * p + j] * Ko[r * p + j];
    Ko[r * p + i] = s / Re[i * p + i];
  }
  if (xpr && y && xpo) {
    double et[KAL_MAX_P], n2 = 0.0;
    for (int i = 0; i < p; i++) {
      double s = y[i];
      for (int k = 0; k < n; k++) s -= C[i * n + k] * xpr[k];
      for (int j = 0; j < i; j++) s -= Re[j * p + i] * et[j];
      et[i] = s / Re[i * p + i]; n2 += et[i] * et[i];
    }
    for (int r = 0; r < n; r++) {
      double dx = xpr[r];
      for (int i = 0; i < p; i++) dx += Kb[r * p + i] * et[i];
      xpo[r] = dx;
    }
    if (lli) *lli = -0.5 * (n2 + 2.0 * ldh + (double)p * log(2.0 * KAL_PI));
  }
  return 0;
}

static void kal_tcov(int n, const double *A, const double *RW, const double *Rpo, double *Rpr) {
  double M[2 * KAL_MAX_N * KAL_MAX_N];
  for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) {
    double s = 0.0;
    for (int k = 0; k < n; k++) s += Rpo[i * n + k] * A[j * n + k];
    M[i * n + j] = s; M[(n + i) * n + j] = RW[i * n + j];
  }
  kal_qr(2 * n, n, n, M);
  for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) Rpr[i * n + j] = (j >= i) ? M[i * n + j] : 0.0;
}

int kal_qr_filter_smooth(int n, int p, int T, const double *A, const double *C,
                         const double *RW, const double *RV, const double *x0, const double *R0,
                         const double *Y, double *x_filt, double *P_filt,
                         double *x_smooth, double *P_smooth, double *loglik_out) {
  if (n < 1 || n > KAL_MAX_N || p < 1 || p > KAL_MAX_P || T < 1 || T > KAL_MAX_T) return -1;
  if (kal_fin(n * n, A) || kal_fin(p * n, C) || kal_fin(n * n, RW) || kal_fin(p * p, RV) ||
      kal_fin(n, x0) || kal_fin(n * n, R0) || kal_fin(T * p, Y) ||
      !x_filt || !P_filt || !x_smooth || !P_smooth || !loglik_out) return -1;

  double Rchk[KAL_MAX_N * KAL_MAX_N + KAL_MAX_P * KAL_MAX_P];
  memcpy(Rchk, RV, sizeof(double) * (size_t)(p * p)); kal_qr(p, p, p, Rchk);
  for (int i = 0; i < p; i++) if (!(Rchk[i * p + i] > 1e-13)) return -2;
  memcpy(Rchk, RW, sizeof(double) * (size_t)(n * n)); kal_qr(n, n, n, Rchk);
  for (int i = 0; i < n; i++) if (!(Rchk[i * n + i] > 1e-13)) return -2;

  double x_pr[KAL_MAX_T][KAL_MAX_N], R_pr[KAL_MAX_T][KAL_MAX_N * KAL_MAX_N], R_po[KAL_MAX_T][KAL_MAX_N * KAL_MAX_N];
  memcpy(x_pr[0], x0, sizeof(double) * (size_t)n);
  memcpy(R_pr[0], R0, sizeof(double) * (size_t)(n * n)); kal_qr(n, n, n, R_pr[0]);
  for (int i = 0; i < n; i++) if (!(R_pr[0][i * n + i] > 1e-13)) return -2;

  double ll = 0.0;
  for (int t = 0; t < T; t++) {
    double lli = 0.0;
    if (kal_mstep(n, p, C, RV, x_pr[t], R_pr[t], &Y[t * p], &x_filt[t * n], R_po[t], NULL, &lli) != 0) return -2;
    kal_rtr(n, R_po[t], &P_filt[t * n * n]);
    ll += lli;
    if (t + 1 < T) {
      for (int i = 0; i < n; i++) {
        double s = 0.0;
        for (int k = 0; k < n; k++) s += A[i * n + k] * x_filt[t * n + k];
        x_pr[t + 1][i] = s;
      }
      kal_tcov(n, A, RW, R_po[t], R_pr[t + 1]);
    }
  }
  *loglik_out = ll;

  double R_sm[KAL_MAX_N * KAL_MAX_N], R_sn[KAL_MAX_N * KAL_MAX_N];
  memcpy(&x_smooth[(T - 1) * n], &x_filt[(T - 1) * n], sizeof(double) * (size_t)n);
  memcpy(R_sn, R_po[T - 1], sizeof(double) * (size_t)(n * n));
  kal_rtr(n, R_sn, &P_smooth[(T - 1) * n * n]);

  for (int t = T - 2; t >= 0; t--) {
    const double *P_tt = &P_filt[t * n * n], *Rp = R_pr[t + 1];
    for (int i = 0; i < n; i++) if (!(Rp[i * n + i] > 1e-13)) return -2;
    double G[KAL_MAX_N * KAL_MAX_N], u[KAL_MAX_N];
    for (int r = 0; r < n; r++) {
      for (int i = 0; i < n; i++) {
        double s = 0.0;
        for (int k = 0; k < n; k++) s += A[i * n + k] * P_tt[k * n + r];
        for (int j = 0; j < i; j++) s -= Rp[j * n + i] * u[j];
        u[i] = s / Rp[i * n + i];
      }
      for (int i = n - 1; i >= 0; i--) {
        double s = u[i];
        for (int j = i + 1; j < n; j++) s -= Rp[i * n + j] * G[r * n + j];
        G[r * n + i] = s / Rp[i * n + i];
      }
    }
    for (int r = 0; r < n; r++) {
      double dx = x_filt[t * n + r];
      for (int k = 0; k < n; k++) dx += G[r * n + k] * (x_smooth[(t + 1) * n + k] - x_pr[t + 1][k]);
      x_smooth[t * n + r] = dx;
    }
    double IGA[KAL_MAX_N * KAL_MAX_N], Mrts[3 * KAL_MAX_N * KAL_MAX_N];
    for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) {
      double ga = (i == j) ? 1.0 : 0.0;
      for (int k = 0; k < n; k++) ga -= G[i * n + k] * A[k * n + j];
      IGA[i * n + j] = ga;
    }
    for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) {
      double s0 = 0.0, s1 = 0.0, s2 = 0.0;
      for (int k = 0; k < n; k++) {
        s0 += R_po[t][i * n + k] * IGA[j * n + k];
        s1 += RW[i * n + k] * G[j * n + k];
        s2 += R_sn[i * n + k] * G[j * n + k];
      }
      Mrts[i * n + j] = s0; Mrts[(n + i) * n + j] = s1; Mrts[(2 * n + i) * n + j] = s2;
    }
    kal_qr(3 * n, n, n, Mrts);
    for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) R_sm[i * n + j] = (j >= i) ? Mrts[i * n + j] : 0.0;
    kal_rtr(n, R_sm, &P_smooth[t * n * n]);
    memcpy(R_sn, R_sm, sizeof(double) * (size_t)(n * n));
  }
  return 0;
}

int kal_steady_state(int n, int p, const double *A, const double *C,
                     const double *RW, const double *RV, int max_steps, double tol,
                     double *P_prior_out, double *K_filt_out, double *L_pred_out) {
  if (n < 1 || n > KAL_MAX_N || p < 1 || p > KAL_MAX_P || max_steps < 1 || !(tol > 0.0)) return -1;
  if (kal_fin(n * n, A) || kal_fin(p * n, C) || kal_fin(n * n, RW) || kal_fin(p * p, RV) || !P_prior_out) return -1;
  double Rpr[KAL_MAX_N * KAL_MAX_N], Rpo[KAL_MAX_N * KAL_MAX_N], Po[KAL_MAX_N * KAL_MAX_N], Pc[KAL_MAX_N * KAL_MAX_N], Kf[KAL_MAX_N * KAL_MAX_P];
  memcpy(Rpr, RW, sizeof(double) * (size_t)(n * n)); kal_qr(n, n, n, Rpr); kal_rtr(n, Rpr, Po);
  int conv = 0;
  for (int st = 0; st < max_steps; st++) {
    if (kal_mstep(n, p, C, RV, NULL, Rpr, NULL, NULL, Rpo, Kf, NULL) != 0) return -2;
    kal_tcov(n, A, RW, Rpo, Rpr); kal_rtr(n, Rpr, Pc);
    double df = 0.0, nm = 1.0;
    for (int i = 0; i < n * n; i++) { df += (Pc[i] - Po[i]) * (Pc[i] - Po[i]); nm += Pc[i] * Pc[i]; }
    memcpy(Po, Pc, sizeof(double) * (size_t)(n * n));
    if (sqrt(df) <= tol * sqrt(nm)) { conv = st + 1; break; }
  }
  if (!conv || kal_mstep(n, p, C, RV, NULL, Rpr, NULL, NULL, Rpo, Kf, NULL) != 0) return -2;
  memcpy(P_prior_out, Po, sizeof(double) * (size_t)(n * n));
  if (K_filt_out) memcpy(K_filt_out, Kf, sizeof(double) * (size_t)(n * p));
  if (L_pred_out) for (int i = 0; i < n; i++) for (int j = 0; j < p; j++) {
    double s = 0.0;
    for (int k = 0; k < n; k++) s += A[i * n + k] * Kf[k * p + j];
    L_pred_out[i * p + j] = s;
  }
  return conv;
}

int kal_selfcheck(void) {
  /* Scalar closed-form DARE check: A=0.9, C=1, W=0.36, V=0.64 -> P = 0.81*P*0.64/(P+0.64) + 0.36 */
  double A = 0.9, C = 1.0, RW = 0.6, RV = 0.8, P = 0.0, Kf = 0.0, Lp = 0.0;
  if (kal_steady_state(1, 1, &A, &C, &RW, &RV, 200, 1e-13, &P, &Kf, &Lp) < 0) return 1;
  double res = fabs(P - (0.81 * P * 0.64 / (P + 0.64) + 0.36));
  if (res > 1e-11 || fabs(Lp - A * P / (P + 0.64)) > 1e-11) return 2;

  double x0 = 0.0, R0 = 1.0, Y[4] = {1.0, 0.8, 0.5, 0.3}, xf[4], Pf[4], xs[4], Ps[4], ll = 0.0;
  if (kal_qr_filter_smooth(1, 1, 4, &A, &C, &RW, &RV, &x0, &R0, Y, xf, Pf, xs, Ps, &ll) != 0) return 3;
  for (int t = 0; t < 3; t++) if (!(Ps[t] <= Pf[t] + 1e-14 && Ps[t] > 0.0)) return 4;
  return isfinite(ll) ? 0 : 5;
}

static double kal_cx(const double *x, int n, int i) {
  return (n > 0 && x && isfinite(x[i % n])) ? x[i % n] : 0.0;
}

int kal_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  double th = 0.35 + 0.25 * tanh(kal_cx(x, n, 0)), rho = 0.82 + 0.12 * tanh(kal_cx(x, n, 1));
  double A[4] = {rho * cos(th), -rho * sin(th), rho * sin(th), rho * cos(th)};
  double C[2] = {1.0, 0.3 * tanh(kal_cx(x, n, 2))};
  double RW[4] = {0.35, 0.05, 0.0, 0.28}, RV[1] = {0.45 + 0.2 * fabs(tanh(kal_cx(x, n, 3)))};
  double x0[2] = {0.0, 0.0}, R0[4] = {1.2, 0.0, 0.0, 1.2}, Y[16];
  for (int t = 0; t < 16; t++) Y[t] = sin(0.4 * (double)t + tanh(kal_cx(x, n, t)));

  double xf[32], Pf[64], xs[32], Ps[64], ll = 0.0, Pss[4], Kf[2], Lp[2];
  if (kal_qr_filter_smooth(2, 1, 16, A, C, RW, RV, x0, R0, Y, xf, Pf, xs, Ps, &ll) != 0) return -2;
  if (kal_steady_state(2, 1, A, C, RW, RV, 500, 1e-12, Pss, Kf, Lp) < 0) return -2;

  double tr_f = Pf[8 * 4] + Pf[8 * 4 + 3], tr_s = Ps[8 * 4] + Ps[8 * 4 + 3];
  if (!(tr_s <= tr_f + 1e-12)) return -2;
  double out[7] = {Pss[0] + Pss[3], tr_f, tr_s, xs[16], xs[17], Kf[0], ll};
  int k = (m < 7) ? m : 7;
  for (int i = 0; i < k; i++) { if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2; y[i] = out[i]; }
  return k;
}

#endif /* KAL_KERNEL_C */
