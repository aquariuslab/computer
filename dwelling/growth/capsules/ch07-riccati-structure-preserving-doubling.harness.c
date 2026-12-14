/* negative_control: corrupted instance rejection verified below */
/* ch07 harness: SDA against oracles written here with their own linear algebra:
 * value iteration (H_k must equal the 2^k-th Riccati difference iterate), Bellman and
 * completion-of-squares identities via Kronecker Lyapunov solves, Hewer policy iteration,
 * simulated infinite-horizon cost, the scalar closed form; non-stabilizable systems, the
 * anti-stabilizing DARE root (zero residual!) and forged solutions must be rejected. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

int sda_solve(int n, int m, const double *A, const double *B, const double *Q, const double *R, double *P, double *K, double *hist);
int sda_certify(int n, int m, const double *A, const double *B, const double *Q, const double *R, const double *P, double tol);
int sda_selfcheck(void);
int sda_port(const double *x, int n, double *y, int m);

#define NM 8
static uint64_t st = 0x5DA0C0FFEE123457ULL;
static double ur(void) {
  st ^= st << 13; st ^= st >> 7; st ^= st << 17;
  return (double)(st >> 11) / 9007199254740992.0 * 2.0 - 1.0;
}
static void mm(int n, int k, int m, const double *X, const double *Y, double *Z) {
  double T[NM * NM];
  for (int i = 0; i < n; i++)
    for (int j = 0; j < m; j++) { double s = 0; for (int t = 0; t < k; t++) s += X[i * k + t] * Y[t * m + j]; T[i * m + j] = s; }
  memcpy(Z, T, sizeof(double) * (size_t)(n * m));
}
static void tp(int n, int m, const double *X, double *Y) { for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) Y[j * n + i] = X[i * m + j]; }
static double fro(int n, const double *X) { double s = 0; for (int i = 0; i < n; i++) s += X[i] * X[i]; return sqrt(s); }
/* Gauss-Jordan with partial pivoting: X = W^-1 Y, N up to 64 */
static int gj(int n, int m, const double *W, const double *Y, double *X) {
  static double a[64 * 64], b[64 * 8];
  memcpy(a, W, sizeof(double) * (size_t)(n * n)); memcpy(b, Y, sizeof(double) * (size_t)(n * m));
  for (int c = 0; c < n; c++) {
    int p = c;
    for (int i = c + 1; i < n; i++) if (fabs(a[i * n + c]) > fabs(a[p * n + c])) p = i;
    if (fabs(a[p * n + c]) < 1e-300) return -1;
    for (int j = 0; j < n; j++) { double t = a[c * n + j]; a[c * n + j] = a[p * n + j]; a[p * n + j] = t; }
    for (int j = 0; j < m; j++) { double t = b[c * m + j]; b[c * m + j] = b[p * m + j]; b[p * m + j] = t; }
    double d = a[c * n + c];
    for (int j = 0; j < n; j++) a[c * n + j] /= d;
    for (int j = 0; j < m; j++) b[c * m + j] /= d;
    for (int i = 0; i < n; i++) {
      if (i == c || a[i * n + c] == 0.0) continue;
      double f = a[i * n + c];
      for (int j = 0; j < n; j++) a[i * n + j] -= f * a[c * n + j];
      for (int j = 0; j < m; j++) b[i * m + j] -= f * b[c * m + j];
    }
  }
  memcpy(X, b, sizeof(double) * (size_t)(n * m));
  return 0;
}
/* Riccati map in the form Q + A'P(A - B X), X = (R + B'PB)^-1 B'PA */
static void ric(int n, int m, const double *A, const double *B, const double *Q, const double *R, const double *P, double *Pn, double *Kout) {
  double Bt[NM * NM], BtP[NM * NM], S[NM * NM], Y[NM * NM], X[NM * NM], T[NM * NM], At[NM * NM];
  tp(n, m, B, Bt); mm(m, n, n, Bt, P, BtP); mm(m, n, m, BtP, B, S);
  for (int i = 0; i < m * m; i++) S[i] += R[i];
  mm(m, n, n, BtP, A, Y); gj(m, n, S, Y, X);
  if (Kout) memcpy(Kout, X, sizeof(double) * (size_t)(m * n));
  mm(n, m, n, B, X, T);
  for (int i = 0; i < n * n; i++) T[i] = A[i] - T[i];
  tp(n, n, A, At); mm(n, n, n, At, P, Y); mm(n, n, n, Y, T, Pn);
  for (int i = 0; i < n * n; i++) Pn[i] += Q[i];
}
/* discrete Lyapunov X = F' X F + S by the Kronecker system (n^2 unknowns) */
static int lyap(int n, const double *F, const double *S, double *X) {
  static double M[64 * 64];
  int N = n * n;
  for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) for (int k = 0; k < n; k++) for (int l = 0; l < n; l++)
    M[(i * n + j) * N + k * n + l] = (i == k && j == l) - F[k * n + i] * F[l * n + j];
  return gj(N, 1, M, S, X);
}
static double rho_est(int n, const double *F) {
  double M[NM * NM], L = 0;
  memcpy(M, F, sizeof(double) * (size_t)(n * n));
  for (int j = 0; j < 12; j++) { double s = fro(n * n, M); if (s == 0) return 0; for (int i = 0; i < n * n; i++) M[i] /= s; L = 2 * L + log(s); mm(n, n, n, M, M, M); }
  return exp((2 * L + log(fro(n * n, M) + 1e-300)) / 4096.0);
}
static void closed(int n, int m, const double *A, const double *B, const double *K, double *F) {
  mm(n, m, n, B, K, F);
  for (int i = 0; i < n * n; i++) F[i] = A[i] - F[i];
}

int main(void) {
  int bad = 0;
  if (sda_selfcheck()) bad |= 1;
  /* 1. scalar closed form */
  int sc_ok = 0;
  for (int t = 0; t < 60; t++) {
    double a = 2 * ur(), b = 0.2 + 1.8 * fabs(ur()), q = 0.1 + 2.9 * fabs(ur()), r = 0.1 + 2.9 * fabs(ur()), P, K;
    double c = r * (1 - a * a) - q * b * b, Pex = (-c + sqrt(c * c + 4 * b * b * q * r)) / (2 * b * b);
    sc_ok += sda_solve(1, 1, &a, &b, &q, &r, &P, &K, NULL) > 0 && fabs(P - Pex) <= 1e-11 * Pex;
  }
  if (sc_ok != 60) bad |= 2;
  /* 2. random MIMO systems, some open-loop unstable */
  int trials = 0, ok_dbl = 0, ok_res = 0, ok_bell = 0, ok_cmp = 0, n_cmp = 0, ok_cost = 0, ok_hew = 0, n_hew = 0, unstable = 0;
  double w_dbl = 0, w_res = 0, w_bell = 0, w_cmp = 0, w_cost = 0, w_hew = 0, w_lens = 0;
  int ok_lens = 0;
  static double hist[65 * 64];
  for (int t = 0; t < 120; t++) {
    int n = 2 + t % 4, m = 1 + (t / 4) % 2;
    double A[NM * NM], B[NM * NM], Q[NM * NM], R[NM * NM], C[NM * NM], P[NM * NM], K[NM * NM], V[NM * NM], Vn[NM * NM], F[NM * NM];
    double sA = (t % 3 == 0) ? 1.0 : 0.55;
    for (int i = 0; i < n * n; i++) { A[i] = sA * ur(); C[i] = ur(); }
    for (int i = 0; i < n * m; i++) B[i] = ur();
    mm(n, n, n, C, C, Q); /* placeholder, replaced below by C'C + 0.1 I */
    double Ct[NM * NM]; tp(n, n, C, Ct); mm(n, n, n, Ct, C, Q);
    for (int i = 0; i < n; i++) Q[i * n + i] += 0.1;
    for (int i = 0; i < m * m; i++) R[i] = 0.3 * ur();
    double Rt[NM * NM]; tp(m, m, R, Rt); mm(m, m, m, Rt, R, R);
    for (int i = 0; i < m; i++) R[i * m + i] += 0.2;
    unstable += rho_est(n, A) > 1.0;
    trials++;
    int k = sda_solve(n, m, A, B, Q, R, P, K, hist);
    if (k <= 0) { bad |= 4; continue; }
    double nP = fro(n * n, P);
    /* doubling identity: H_j == V_(2^j) of value iteration from V = 0 */
    memset(V, 0, sizeof V);
    double e = 0;
    for (int step = 1, j = 0; j <= k && j <= 12; step++) {
      ric(n, m, A, B, Q, R, V, Vn, NULL);
      memcpy(V, Vn, sizeof V);
      if (step == 1 << j) {
        for (int i = 0; i < n * n; i++) e = fmax(e, fabs(V[i] - hist[j * n * n + i]) / (1 + fro(n * n, V)));
        j++;
      }
    }
    w_dbl = fmax(w_dbl, e); ok_dbl += e < 1e-9;
    /* residual by the independent map */
    ric(n, m, A, B, Q, R, P, Vn, NULL);
    for (int i = 0; i < n * n; i++) Vn[i] -= P[i];
    double res = fro(n * n, Vn) / fmax(1, nP);
    w_res = fmax(w_res, res); ok_res += res < 1e-12;
    /* Bellman: P is the cost of its own policy, P = Lyap(A - BK, Q + K'RK) */
    double Kt[NM * NM], T1[NM * NM], S[NM * NM], X[NM * NM];
    closed(n, m, A, B, K, F);
    tp(m, n, K, Kt); mm(n, m, m, Kt, R, T1); mm(n, m, n, T1, K, S);
    for (int i = 0; i < n * n; i++) S[i] += Q[i];
    lyap(n, F, S, X);
    double eb = 0; for (int i = 0; i < n * n; i++) eb = fmax(eb, fabs(X[i] - P[i]) / (1 + nP));
    w_bell = fmax(w_bell, eb); ok_bell += eb < 1e-9;
    /* completion of squares: P_{K+d} - P = Lyap(A - B(K+d), d'(R + B'PB)d) >= 0 */
    double Kp[NM * NM], d[NM * NM], Fp[NM * NM], Pp[NM * NM], D2[NM * NM], Bt[NM * NM], BtP[NM * NM], Sg[NM * NM], dt[NM * NM];
    for (int i = 0; i < m * n; i++) { d[i] = 0.02 * (1 + fabs(K[i])) * ur(); Kp[i] = K[i] + d[i]; }
    closed(n, m, A, B, Kp, Fp);
    if (rho_est(n, Fp) < 0.999) {
      n_cmp++;
      tp(m, n, Kp, Kt); mm(n, m, m, Kt, R, T1); mm(n, m, n, T1, Kp, S);
      for (int i = 0; i < n * n; i++) S[i] += Q[i];
      lyap(n, Fp, S, Pp);
      tp(n, m, B, Bt); mm(m, n, n, Bt, P, BtP); mm(m, n, m, BtP, B, Sg);
      for (int i = 0; i < m * m; i++) Sg[i] += R[i];
      tp(m, n, d, dt); mm(n, m, m, dt, Sg, T1); mm(n, m, n, T1, d, S);
      lyap(n, Fp, S, D2);
      double ec = 0; int psd = 1;
      for (int i = 0; i < n * n; i++) ec = fmax(ec, fabs((Pp[i] - P[i]) - D2[i]) / (1 + nP));
      for (int r = 0; r < 8; r++) {
        double xv[NM], Dx = 0;
        for (int i = 0; i < n; i++) xv[i] = ur();
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) Dx += xv[i] * (Pp[i * n + j] - P[i * n + j]) * xv[j];
        psd &= Dx >= -1e-10 * (1 + nP);
      }
      w_cmp = fmax(w_cmp, ec); ok_cmp += ec < 1e-8 && psd;
    }
    /* simulated infinite-horizon cost */
    double x[NM], xn[NM], u[NM], J = 0, J0 = 0;
    for (int i = 0; i < n; i++) x[i] = ur();
    for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) J0 += x[i] * P[i * n + j] * x[j];
    for (int s = 0; s < 6000; s++) {
      mm(m, n, 1, K, x, u);
      for (int i = 0; i < m; i++) u[i] = -u[i];
      for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) J += x[i] * Q[i * n + j] * x[j];
      for (int i = 0; i < m; i++) for (int j = 0; j < m; j++) J += u[i] * R[i * m + j] * u[j];
      mm(n, n, 1, A, x, xn);
      for (int i = 0; i < n; i++) for (int j = 0; j < m; j++) xn[i] += B[i * m + j] * u[j];
      memcpy(x, xn, sizeof x);
    }
    double ecst = fabs(J - J0) / (1 + J0);
    w_cost = fmax(w_cost, ecst); ok_cost += ecst < 1e-8;
    /* Hewer policy iteration from K = 0 when A is stable */
    if (rho_est(n, A) < 0.98) {
      double Kh[NM * NM] = {0}, Ph[NM * NM];
      n_hew++;
      for (int it = 0; it < 60; it++) {
        closed(n, m, A, B, Kh, F);
        tp(m, n, Kh, Kt); mm(n, m, m, Kt, R, T1); mm(n, m, n, T1, Kh, S);
        for (int i = 0; i < n * n; i++) S[i] += Q[i];
        lyap(n, F, S, Ph);
        ric(n, m, A, B, Q, R, Ph, Vn, Kh);
      }
      double eh = 0; for (int i = 0; i < n * n; i++) eh = fmax(eh, fabs(Ph[i] - P[i]) / (1 + nP));
      w_hew = fmax(w_hew, eh); ok_hew += eh < 1e-10;
    }
    if (sda_certify(n, m, A, B, Q, R, P, 1e-10)) bad |= 8;
    /* symplectic lens identity (Carbon): (I + B R^-1 B' P)(A - BK) = A */
    double Ri[NM * NM], I_m[NM * NM] = {0}, BRi[NM * NM], G[NM * NM], GP[NM * NM], L2[NM * NM];
    for (int i = 0; i < m; i++) I_m[i * m + i] = 1.0;
    gj(m, m, R, I_m, Ri);
    mm(n, m, m, B, Ri, BRi); tp(n, m, B, Bt); mm(n, m, n, BRi, Bt, G); mm(n, n, n, G, P, GP);
    for (int i = 0; i < n; i++) GP[i * n + i] += 1.0;
    closed(n, m, A, B, K, F); mm(n, n, n, GP, F, L2);
    double el = 0; for (int i = 0; i < n * n; i++) el = fmax(el, fabs(L2[i] - A[i]) / (1 + fro(n * n, A)));
    w_lens = fmax(w_lens, el); ok_lens += el < 1e-11;
  }
  if (ok_dbl != trials || ok_res != trials || ok_bell != trials || ok_cmp != n_cmp || ok_cost != trials || ok_hew != n_hew || n_cmp < 100) bad |= 16;
  /* 3. corruption */
  int ns = 0, ns_rej = 0, anti = 0, anti_rej = 0, forged = 0, forged_rej = 0;
  for (int t = 0; t < 20; t++) {   /* unstable mode that B cannot reach */
    int n = 3;
    double A[9] = {0}, B[3] = {0, ur(), ur()}, Q[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}, R[1] = {1}, P[9], K[3];
    A[0] = (t & 1 ? -1 : 1) * (1.1 + fabs(ur()));
    for (int i = 1; i < 3; i++) for (int j = 0; j < 3; j++) A[i * 3 + j] = 0.6 * ur();
    ns++; ns_rej += sda_solve(n, 1, A, B, Q, R, P, K, NULL) == -3;
  }
  for (int t = 0; t < 30; t++) {   /* the other DARE root: residual zero, not stabilizing */
    double a = 2 * ur(), b = 0.2 + fabs(ur()), q = 0.2 + fabs(ur()), r = 0.2 + fabs(ur());
    double c = r * (1 - a * a) - q * b * b, Pm = (-c - sqrt(c * c + 4 * b * b * q * r)) / (2 * b * b), Pn, K;
    ric(1, 1, &a, &b, &q, &r, &Pm, &Pn, &K);
    anti++; anti_rej += fabs(Pn - Pm) < 1e-9 * (1 + fabs(Pm)) && sda_certify(1, 1, &a, &b, &q, &r, &Pm, 1e-9) != 0;
  }
  for (int t = 0; t < 30; t++) {   /* forged: perturbed true solution */
    double A[4] = {ur(), ur(), ur(), ur()}, B[2] = {ur(), 1 + fabs(ur())}, Q[4] = {1, 0, 0, 1}, R[1] = {0.5}, P[4], K[2];
    if (sda_solve(2, 1, A, B, Q, R, P, K, NULL) <= 0) { bad |= 32; continue; }
    double e = 1e-6 * (1 + fro(4, P)) * (1 + fabs(ur()));
    P[1] += e; P[2] += e;
    forged++; forged_rej += sda_certify(2, 1, A, B, Q, R, P, 1e-10) != 0;
  }
  /* undetectable (A, Q^1/2) with stabilizable (A, B): the stabilizing root exists (scalar: P = 3)
   * but SDA from H0 = Q cannot reach it; the certificate refuses the root it does reach */
  int und = 0, und_rej = 0;
  {
    double a = 2, b = 1, q = 0, r = 1, P, K, A2[4] = {1.3, 0, 0, 0.5}, B2[2] = {1, 1}, Q2[4] = {0, 0, 0, 1}, P2[4], K2[2];
    double c = r * (1 - a * a) - q * b * b, Pp = (-c + sqrt(c * c)) / (2 * b * b), Pn, Kq;
    ric(1, 1, &a, &b, &q, &r, &Pp, &Pn, &Kq);
    und += 2;
    und_rej += sda_solve(1, 1, &a, &b, &q, &r, &P, &K, NULL) == -3 && fabs(Pp - 3.0) < 1e-12 && fabs(Pn - 3.0) < 1e-12 && fabs(a - b * Kq) < 1;
    und_rej += sda_solve(2, 1, A2, B2, Q2, &r, P2, K2, NULL) == -3;
  }
  if (ns_rej != ns || anti_rej != anti || forged_rej != forged || und_rej != und || ok_lens != trials) bad |= 64;
  /* 4. port */
  double y1[16], y2[16], xw[4] = {NAN, 1e9, -INFINITY, 3};
  int k1 = sda_port(NULL, 0, y1, 16), k2 = sda_port(NULL, 0, y2, 16);
  if (k1 != 12 || k2 != 12 || memcmp(y1, y2, sizeof(double) * 12) || !(y1[9] < 1.0) || !(y1[11] < 1e-10)) bad |= 128;
  if (sda_port(xw, 4, y1, 16) != 12 || sda_port(xw, 4, NULL, 1) != -1) bad |= 256;

  printf("ch07-riccati-structure-preserving-doubling: scalar=%d/60 mimo=%d(unstable=%d) doubling=H_k==V_2^k(%.1e) residual=%.1e "
         "bellman=%.1e completion=%d/%d(%.1e) cost=%.1e hewer=%d/%d(%.1e) nonstabilizable_rejected=%d/%d "
         "antistabilizing_root_rejected=%d/%d forged_rejected=%d/%d undetectable_rejected=%d/%d lens_identity=%.1e %s\n",
         sc_ok, trials, unstable, w_dbl, w_res, w_bell, ok_cmp, n_cmp, w_cmp, w_cost, ok_hew, n_hew, w_hew, ns_rej, ns, anti_rej, anti,
         forged_rej, forged, und_rej, und, w_lens, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
