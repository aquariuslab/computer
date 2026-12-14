/* ch07 sda: discrete algebraic Riccati equation by the structure-preserving doubling algorithm
 *   P = A'PA - A'PB (R + B'PB)^-1 B'PA + Q,   K = (R + B'PB)^-1 B'PA.
 * SDA: A0 = A, G0 = B R^-1 B', H0 = Q, W = I + G H,
 *   A+ = A W^-1 A,  G+ = G + A W^-1 G A',  H+ = H + A' H W^-1 A.
 * H_k equals the 2^k-th value-iteration (Riccati difference) iterate exactly, so doubling is
 * dynamic programming at exponential speed. From H0 = Q it reaches the stabilizing root iff
 * (A, B) is stabilizable AND (A, Q^1/2) is detectable (Carbon's catch: A = 2, B = 1, Q = 0 has
 * the stabilizing root P = 3, yet H_k stays at the root 0); every exit is certified. */
#ifndef SDA_KERNEL_C
#define SDA_KERNEL_C
#include <math.h>
#include <string.h>

#define SDA_NMAX 8

static void sda_mul(int n, int k, int m, const double *X, const double *Y, double *Z) {
  double T[SDA_NMAX * SDA_NMAX];
  for (int i = 0; i < n; i++)
    for (int j = 0; j < m; j++) {
      double s = 0.0;
      for (int t = 0; t < k; t++) s += X[i * k + t] * Y[t * m + j];
      T[i * m + j] = s;
    }
  memcpy(Z, T, sizeof(double) * (size_t)(n * m));
}

static void sda_tr(int n, int m, const double *X, double *Y) {
  double T[SDA_NMAX * SDA_NMAX];
  for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) T[j * n + i] = X[i * m + j];
  memcpy(Y, T, sizeof(double) * (size_t)(n * m));
}

/* solve W X = Y (W n x n, Y n x m) by partial pivoting; 0 ok, -1 singular */
static int sda_solve_lin(int n, int m, const double *W, const double *Y, double *X) {
  double a[SDA_NMAX * SDA_NMAX], b[SDA_NMAX * SDA_NMAX];
  memcpy(a, W, sizeof(double) * (size_t)(n * n));
  memcpy(b, Y, sizeof(double) * (size_t)(n * m));
  for (int k = 0; k < n; k++) {
    int p = k;
    for (int i = k + 1; i < n; i++) if (fabs(a[i * n + k]) > fabs(a[p * n + k])) p = i;
    if (!(fabs(a[p * n + k]) > 1e-300)) return -1;
    for (int j = 0; j < n; j++) { double t = a[k * n + j]; a[k * n + j] = a[p * n + j]; a[p * n + j] = t; }
    for (int j = 0; j < m; j++) { double t = b[k * m + j]; b[k * m + j] = b[p * m + j]; b[p * m + j] = t; }
    for (int i = k + 1; i < n; i++) {
      double f = a[i * n + k] / a[k * n + k];
      for (int j = k; j < n; j++) a[i * n + j] -= f * a[k * n + j];
      for (int j = 0; j < m; j++) b[i * m + j] -= f * b[k * m + j];
    }
  }
  for (int k = n - 1; k >= 0; k--)
    for (int j = 0; j < m; j++) {
      double s = b[k * m + j];
      for (int t = k + 1; t < n; t++) s -= a[k * n + t] * X[t * m + j];
      X[k * m + j] = s / a[k * n + k];
    }
  return 0;
}

static double sda_fro(int n, int m, const double *X) {
  double s = 0.0;
  for (int i = 0; i < n * m; i++) s += X[i] * X[i];
  return sqrt(s);
}

/* gain K = (R + B'PB)^-1 B'PA (m x n) */
int sda_gain(int n, int m, const double *A, const double *B, const double *R, const double *P, double *K) {
  double Bt[SDA_NMAX * SDA_NMAX], BtP[SDA_NMAX * SDA_NMAX], S[SDA_NMAX * SDA_NMAX], BtPA[SDA_NMAX * SDA_NMAX];
  sda_tr(n, m, B, Bt);
  sda_mul(m, n, n, Bt, P, BtP);
  sda_mul(m, n, m, BtP, B, S);
  for (int i = 0; i < m * m; i++) S[i] += R[i];
  sda_mul(m, n, n, BtP, A, BtPA);
  return sda_solve_lin(m, n, S, BtPA, K);
}

/* one Riccati difference step (value iteration): Pn = A'PA - A'PB (R+B'PB)^-1 B'PA + Q */
int sda_riccati_map(int n, int m, const double *A, const double *B, const double *Q, const double *R, const double *P, double *Pn) {
  double K[SDA_NMAX * SDA_NMAX], At[SDA_NMAX * SDA_NMAX], T[SDA_NMAX * SDA_NMAX], U[SDA_NMAX * SDA_NMAX], V[SDA_NMAX * SDA_NMAX];
  if (sda_gain(n, m, A, B, R, P, K)) return -1;
  sda_tr(n, n, A, At);
  sda_mul(n, n, n, At, P, T);                /* A'P */
  sda_mul(n, n, n, T, A, U);                 /* A'PA */
  sda_mul(n, n, m, T, B, V);                 /* A'PB */
  sda_mul(n, m, n, V, K, T);                 /* A'PB K */
  for (int i = 0; i < n * n; i++) Pn[i] = U[i] - T[i] + Q[i];
  for (int i = 0; i < n; i++) for (int j = 0; j < i; j++) Pn[i * n + j] = Pn[j * n + i] = 0.5 * (Pn[i * n + j] + Pn[j * n + i]);
  return 0;
}

/* relative DARE residual |Ric(P) - P|_F / max(1, |P|_F) */
double sda_residual(int n, int m, const double *A, const double *B, const double *Q, const double *R, const double *P) {
  double Pn[SDA_NMAX * SDA_NMAX];
  if (sda_riccati_map(n, m, A, B, Q, R, P, Pn)) return 1e300;
  for (int i = 0; i < n * n; i++) Pn[i] -= P[i];
  double s = sda_fro(n, n, P);
  return sda_fro(n, n, Pn) / (s > 1.0 ? s : 1.0);
}

int sda_certify(int n, int m, const double *A, const double *B, const double *Q, const double *R, const double *P, double tol);

/* SDA. hist (optional, 65*n*n doubles) receives H_0..H_k. Returns the doubling count k,
 * -1 bad args, -2 singular, -3 no certified stabilizing solution. A_k -> 0 alone proves
 * nothing: when H_k diverges, W = I + G H swamps it, so every exit is certified. */
int sda_solve(int n, int m, const double *A, const double *B, const double *Q, const double *R, double *P, double *K, double *hist) {
  double Ak[SDA_NMAX * SDA_NMAX], G[SDA_NMAX * SDA_NMAX], H[SDA_NMAX * SDA_NMAX], W[SDA_NMAX * SDA_NMAX], X1[SDA_NMAX * SDA_NMAX];
  double X2[SDA_NMAX * SDA_NMAX], T[SDA_NMAX * SDA_NMAX], Bt[SDA_NMAX * SDA_NMAX], RiBt[SDA_NMAX * SDA_NMAX];
  if (!A || !B || !Q || !R || !P || !K || n < 1 || n > SDA_NMAX || m < 1 || m > SDA_NMAX) return -1;
  sda_tr(n, m, B, Bt);
  if (sda_solve_lin(m, n, R, Bt, RiBt)) return -2;
  sda_mul(n, m, n, B, RiBt, G);
  memcpy(Ak, A, sizeof(double) * (size_t)(n * n));
  memcpy(H, Q, sizeof(double) * (size_t)(n * n));
  for (int k = 0; k < 64; k++) {
    if (hist) memcpy(hist + k * n * n, H, sizeof(double) * (size_t)(n * n));
    sda_mul(n, n, n, G, H, W);
    for (int i = 0; i < n; i++) W[i * n + i] += 1.0;
    if (sda_solve_lin(n, n, W, Ak, X1)) return -2;
    sda_tr(n, n, Ak, T);
    sda_mul(n, n, n, G, T, X2);
    if (sda_solve_lin(n, n, W, X2, X2)) return -2;
    double hn = sda_fro(n, n, H), dh;
    sda_mul(n, n, n, T, H, T);                 /* A'H */
    sda_mul(n, n, n, T, X1, T);                /* A'H W^-1 A */
    dh = sda_fro(n, n, T);
    for (int i = 0; i < n * n; i++) H[i] += T[i];
    sda_mul(n, n, n, Ak, X2, T);
    for (int i = 0; i < n * n; i++) G[i] += T[i];
    sda_mul(n, n, n, Ak, X1, Ak);
    for (int i = 0; i < n; i++)
      for (int j = 0; j < i; j++) {
        H[i * n + j] = H[j * n + i] = 0.5 * (H[i * n + j] + H[j * n + i]);
        G[i * n + j] = G[j * n + i] = 0.5 * (G[i * n + j] + G[j * n + i]);
      }
    double an = sda_fro(n, n, Ak);
    if (!isfinite(an) || !isfinite(hn) || an > 1e150 || hn > 1e150) return -3;
    if (dh <= 1e-16 * hn) {
      memcpy(P, H, sizeof(double) * (size_t)(n * n));
      if (hist) memcpy(hist + (k + 1) * n * n, H, sizeof(double) * (size_t)(n * n));
      if (sda_gain(n, m, A, B, R, P, K)) return -2;
      return sda_certify(n, m, A, B, Q, R, P, 1e-9) ? -3 : k + 1;
    }
  }
  return -3;
}

/* spectral radius of A - BK by repeated squaring: rho = lim |M^(2^j)|^(1/2^j) */
double sda_rho(int n, int m, const double *A, const double *B, const double *K) {
  double M[SDA_NMAX * SDA_NMAX], L = 0.0;
  sda_mul(n, m, n, B, K, M);
  for (int i = 0; i < n * n; i++) M[i] = A[i] - M[i];
  for (int j = 1; j <= 10; j++) {
    double s = sda_fro(n, n, M);
    if (s == 0.0) return 0.0;
    for (int i = 0; i < n * n; i++) M[i] /= s;
    L = 2.0 * L + log(s);
    sda_mul(n, n, n, M, M, M);
  }
  return exp((2.0 * L + log(sda_fro(n, n, M) + 1e-300)) / 1024.0);
}

/* certificate: 0 iff residual <= tol, P symmetric, P + tol|P| I Cholesky-positive (PSD) and
 * rho(A - BK) < 1. A DARE root that is not stabilizing passes the residual and fails here. */
int sda_certify(int n, int m, const double *A, const double *B, const double *Q, const double *R, const double *P, double tol) {
  double L[SDA_NMAX * SDA_NMAX], K[SDA_NMAX * SDA_NMAX], nP;
  if (!A || !B || !Q || !R || !P || n < 1 || n > SDA_NMAX || m < 1 || m > SDA_NMAX) return -1;
  if (!(sda_residual(n, m, A, B, Q, R, P) <= tol)) return 1;
  nP = sda_fro(n, n, P);
  for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) if (fabs(P[i * n + j] - P[j * n + i]) > tol * (1.0 + nP)) return 2;
  memcpy(L, P, sizeof(double) * (size_t)(n * n));
  for (int i = 0; i < n; i++) L[i * n + i] += tol * (1.0 + nP);
  for (int k = 0; k < n; k++) {
    if (!(L[k * n + k] > 0.0)) return 3;
    for (int i = k + 1; i < n; i++) {
      double f = L[i * n + k] / L[k * n + k];
      for (int j = k; j < n; j++) L[i * n + j] -= f * L[k * n + j];
    }
  }
  if (sda_gain(n, m, A, B, R, P, K)) return 4;
  return sda_rho(n, m, A, B, K) < 1.0 ? 0 : 5;
}

int sda_selfcheck(void) {
  /* scalar closed form: b^2 P^2 + (r(1-a^2) - q b^2) P - q r = 0 */
  const double a = 1.3, b = 0.7, q = 2.0, r = 0.5;
  double A1[1] = {a}, B1[1] = {b}, Q1[1] = {q}, R1[1] = {r}, P1[1], K1[1], hist[65 * 4];
  double c = r * (1 - a * a) - q * b * b, Pex = (-c + sqrt(c * c + 4 * b * b * q * r)) / (2 * b * b);
  if (sda_solve(1, 1, A1, B1, Q1, R1, P1, K1, NULL) < 0 || fabs(P1[0] - Pex) > 1e-12 * Pex) return 1;
  /* double integrator: H_k == 2^k-th Riccati difference iterate, residual, stability */
  double A[4] = {1, 1, 0, 1}, B[2] = {0.5, 1}, Q[4] = {1, 0, 0, 0}, R[1] = {0.1}, P[4], K[2], V[4] = {0, 0, 0, 0}, Vn[4];
  int k = sda_solve(2, 1, A, B, Q, R, P, K, hist);
  if (k < 3 || sda_residual(2, 1, A, B, Q, R, P) > 1e-13) return 2;
  for (int t = 1; t <= 8; t++) {
    if (sda_riccati_map(2, 1, A, B, Q, R, V, Vn)) return 3;
    memcpy(V, Vn, sizeof V);
    if (t == 1 || t == 2 || t == 4 || t == 8) {
      int j = t == 1 ? 0 : t == 2 ? 1 : t == 4 ? 2 : 3;
      for (int i = 0; i < 4; i++) if (fabs(hist[j * 4 + i] - V[i]) > 1e-11 * (1 + fabs(V[i]))) return 4;
    }
  }
  if (sda_certify(2, 1, A, B, Q, R, P, 1e-12)) return 5;
  P1[0] = (-c - sqrt(c * c + 4 * b * b * q * r)) / (2 * b * b);
  if (sda_residual(1, 1, A1, B1, Q1, R1, P1) > 1e-12 || !sda_certify(1, 1, A1, B1, Q1, R1, P1, 1e-12)) return 7;
  double Au[4] = {1.2, 0, 0, 0.5}, Bu[2] = {0, 1}, Qu[4] = {1, 0, 0, 1};
  return sda_solve(2, 1, Au, Bu, Qu, R, P, K, NULL) == -3 ? 0 : 6;
}

/* x0..x2 -> companion poly s^3 + c2 s^2 + c1 s + c0 (open loop may be unstable), B = e3,
 * Q = I, x3 -> R in [1/e, e]. y = [P11 P12 P13 P22 P23 P33, K1 K2 K3, rho(A-BK), doublings,
 * residual] */
int sda_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  double v[4] = {0, 0, 0, 0}, A[9] = {0, 1, 0, 0, 0, 1, 0, 0, 0}, B[3] = {0, 0, 1};
  double Q[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}, R[1], P[9], K[3], out[12];
  for (int i = 0; i < 4 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
  A[6] = 1.4 - 1.5 * tanh(v[0]); A[7] = -0.3 - 1.5 * tanh(v[1]); A[8] = 0.9 - 1.5 * tanh(v[2]);
  R[0] = exp(tanh(v[3]));
  int k = sda_solve(3, 1, A, B, Q, R, P, K, NULL);
  if (k < 0) return -2;
  double res = sda_residual(3, 1, A, B, Q, R, P), rho = sda_rho(3, 1, A, B, K);
  if (sda_certify(3, 1, A, B, Q, R, P, 1e-10)) return -2;
  int t = 0;
  for (int i = 0; i < 3; i++) for (int j = i; j < 3; j++) out[t++] = P[i * 3 + j];
  out[t++] = K[0]; out[t++] = K[1]; out[t++] = K[2]; out[t++] = rho; out[t++] = k; out[t++] = res;
  if (m > 12) m = 12;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
