/* ch15 hdt (bridge ch05 uct x ch06 dgh): harmonic forms miss torsion.
 * On a finite 2-complex with ANY positive diagonal inner products W0, W1, W2 on cochains, the
 * Hodge Laplacians S0 = A0'A0, S1 = A0 A0' + A1'A1, S2 = A1 A1' (A_k = W_{k+1}^1/2 d_k W_k^-1/2)
 * have dim ker S_k = beta_k, the free rank of H_k(Z), whatever the metric. Each prime field
 * sees more: b_k(F_p) - beta_k = t_k(p) + t_{k-1}(p). So torsion is inferred with no integer
 * elimination at all, as field homology minus harmonic forms, and must satisfy t_0 = t_2 = 0. */
#ifndef HDT_KERNEL_C
#define HDT_KERNEL_C
#include <math.h>
#include <string.h>

#define HDT_MAXV 32
#define HDT_MAXE 96
#define HDT_MAXF 72

static int hdt_E[HDT_MAXE][2], hdt_FE[HDT_MAXF][3], hdt_FS[HDT_MAXF][3], hdt_ne;
static double hdt_S[HDT_MAXE * HDT_MAXE], hdt_A[HDT_MAXF * HDT_MAXE];

/* edges sorted lexicographically; face boundary [a,b,c] = [b,c] - [a,c] + [a,b] */
static int hdt_build(int nv, int nf, const int *tri) {
  hdt_ne = 0;
  if (nv < 1 || nv > HDT_MAXV || nf < 1 || nf > HDT_MAXF || !tri) return -1;
  for (int f = 0; f < nf; f++) {
    int t[3] = {tri[3 * f], tri[3 * f + 1], tri[3 * f + 2]};
    for (int i = 0; i < 3; i++) if (t[i] < 0 || t[i] >= nv) return -1;
    for (int i = 0; i < 2; i++) for (int j = 0; j < 2 - i; j++) if (t[j] > t[j + 1]) { int z = t[j]; t[j] = t[j + 1]; t[j + 1] = z; }
    if (t[0] == t[1] || t[1] == t[2]) return -1;
    const int pr[3][2] = {{t[1], t[2]}, {t[0], t[2]}, {t[0], t[1]}};
    for (int k = 0; k < 3; k++) {
      int e = 0;
      while (e < hdt_ne && (hdt_E[e][0] != pr[k][0] || hdt_E[e][1] != pr[k][1])) e++;
      if (e == hdt_ne) { if (hdt_ne >= HDT_MAXE) return -1; hdt_E[e][0] = pr[k][0]; hdt_E[e][1] = pr[k][1]; hdt_ne++; }
      hdt_FE[f][k] = e;
      hdt_FS[f][k] = (k == 1) ? -1 : 1;
    }
  }
  return hdt_ne;
}

/* symmetric Jacobi eigenvalues of S (n x n); count those below tol * max, smallest above */
static int hdt_kernel(int n, double *S, double *gap) {
  for (int sw = 0; sw < 60; sw++) {
    double off = 0.0, tot = 0.0;
    for (int i = 0; i < n * n; i++) { tot += S[i] * S[i]; if (i / n != i % n) off += S[i] * S[i]; }
    if (off <= 1e-30 * tot) break;
    for (int p = 0; p < n - 1; p++)
      for (int q = p + 1; q < n; q++) {
        double apq = S[p * n + q];
        if (fabs(apq) < 1e-300) continue;
        double th = (S[q * n + q] - S[p * n + p]) / (2 * apq), t = (th >= 0 ? 1.0 : -1.0) / (fabs(th) + sqrt(th * th + 1)), c = 1 / sqrt(t * t + 1), s = t * c;
        for (int k = 0; k < n; k++) {
          double kp = S[k * n + p], kq = S[k * n + q];
          S[k * n + p] = c * kp - s * kq; S[k * n + q] = s * kp + c * kq;
        }
        for (int k = 0; k < n; k++) {
          double pk = S[p * n + k], qk = S[q * n + k];
          S[p * n + k] = c * pk - s * qk; S[q * n + k] = s * pk + c * qk;
        }
      }
  }
  double mx = 0.0;
  for (int i = 0; i < n; i++) mx = fmax(mx, fabs(S[i * n + i]));
  int z = 0;
  *gap = 1e300;
  for (int i = 0; i < n; i++) {
    double l = S[i * n + i];
    if (fabs(l) <= 1e-9 * (mx > 1 ? mx : 1)) z++; else if (l < *gap) *gap = l;
  }
  return z;
}

/* weights: w[0..nv) on vertices, w[nv..nv+ne) on edges, then faces; NULL = all 1.
 * flip >= 0 corrupts one face-boundary sign. beta[3], gap[3]. 0 ok, -1 args/non-positive
 * metric, -2 d1 d0 != 0 (not a chain complex) */
int hdt_hodge(int nv, int nf, const int *tri, const double *w, int flip, int *beta, double *gap) {
  int ne = hdt_build(nv, nf, tri);
  if (ne < 1 || !beta || !gap) return -1;
  if (flip >= 0 && flip < 3 * nf) hdt_FS[flip / 3][flip % 3] *= -1;
  for (int f = 0; f < nf; f++)
    for (int v = 0; v < nv; v++) {
      int s = 0;
      for (int k = 0; k < 3; k++) { int e = hdt_FE[f][k]; s += hdt_FS[f][k] * ((hdt_E[e][1] == v) - (hdt_E[e][0] == v)); }
      if (s) return -2;
    }
  double W[HDT_MAXV + HDT_MAXE + HDT_MAXF];
  for (int i = 0; i < nv + ne + nf; i++) {
    W[i] = w ? w[i] : 1.0;
    if (!(W[i] > 0.0) || !isfinite(W[i])) return -1;
  }
  const double *W0 = W, *W1 = W + nv, *W2 = W + nv + ne;
  /* A0 (ne x nv) into hdt_A, S0 = A0'A0 */
  memset(hdt_A, 0, sizeof(double) * (size_t)(ne * nv));
  for (int e = 0; e < ne; e++) {
    hdt_A[e * nv + hdt_E[e][1]] = sqrt(W1[e] / W0[hdt_E[e][1]]);
    hdt_A[e * nv + hdt_E[e][0]] = -sqrt(W1[e] / W0[hdt_E[e][0]]);
  }
  for (int i = 0; i < nv; i++) for (int j = 0; j < nv; j++) { double s = 0; for (int e = 0; e < ne; e++) s += hdt_A[e * nv + i] * hdt_A[e * nv + j]; hdt_S[i * nv + j] = s; }
  beta[0] = hdt_kernel(nv, hdt_S, gap);
  /* S1 = A0 A0' + A1'A1 */
  for (int a = 0; a < ne; a++) for (int b = 0; b < ne; b++) { double s = 0; for (int v = 0; v < nv; v++) s += hdt_A[a * nv + v] * hdt_A[b * nv + v]; hdt_S[a * ne + b] = s; }
  memset(hdt_A, 0, sizeof(double) * (size_t)(nf * ne));
  for (int f = 0; f < nf; f++) for (int k = 0; k < 3; k++) { int e = hdt_FE[f][k]; hdt_A[f * ne + e] += hdt_FS[f][k] * sqrt(W2[f] / W1[e]); }
  for (int a = 0; a < ne; a++) for (int b = 0; b < ne; b++) { double s = 0; for (int f = 0; f < nf; f++) s += hdt_A[f * ne + a] * hdt_A[f * ne + b]; hdt_S[a * ne + b] += s; }
  beta[1] = hdt_kernel(ne, hdt_S, gap + 1);
  for (int f = 0; f < nf; f++) for (int g = 0; g < nf; g++) { double s = 0; for (int e = 0; e < ne; e++) s += hdt_A[f * ne + e] * hdt_A[g * ne + e]; hdt_S[f * nf + g] = s; }
  beta[2] = hdt_kernel(nf, hdt_S, gap + 2);
  return 0;
}

/* Betti numbers over GF(p) from mod-p ranks of d0 (ne x nv) and d1 (nf x ne) */
int hdt_betti_mod(int nv, int nf, const int *tri, int p, int *b) {
  static int M[HDT_MAXF * HDT_MAXE];
  int ne = hdt_build(nv, nf, tri), rk[2];
  if (ne < 1 || p < 2 || !b) return -1;
  for (int k = 0; k < 2; k++) {
    int r = k ? nf : ne, c = k ? ne : nv, rank = 0;
    memset(M, 0, sizeof(int) * (size_t)(r * c));
    if (!k) for (int e = 0; e < ne; e++) { M[e * nv + hdt_E[e][1]] = 1; M[e * nv + hdt_E[e][0]] = p - 1; }
    else for (int f = 0; f < nf; f++) for (int j = 0; j < 3; j++) M[f * ne + hdt_FE[f][j]] = (hdt_FS[f][j] + p) % p;
    for (int col = 0; col < c && rank < r; col++) {
      int piv = -1;
      for (int i = rank; i < r && piv < 0; i++) if (M[i * c + col]) piv = i;
      if (piv < 0) continue;
      for (int j = 0; j < c; j++) { int t = M[rank * c + j]; M[rank * c + j] = M[piv * c + j]; M[piv * c + j] = t; }
      int inv = 1;
      for (int e = 0; e < p - 2; e++) inv = inv * M[rank * c + col] % p;
      for (int i = rank + 1; i < r; i++) {
        int f = M[i * c + col] * inv % p;
        if (f) for (int j = col; j < c; j++) M[i * c + j] = ((M[i * c + j] - f * M[rank * c + j]) % p + p) % p;
      }
      rank++;
    }
    rk[k] = rank;
  }
  b[0] = nv - rk[0]; b[1] = ne - rk[0] - rk[1]; b[2] = nf - rk[1];
  return 0;
}

static const int hdt_P[4] = {2, 3, 5, 7};

/* torsion inferred from fields minus harmonic forms: t[q] = t_1(p_q). 0 ok, -3 inconsistent */
int hdt_torsion(int nv, int nf, const int *tri, const double *w, int *beta, int *bp, int *t, double *gap) {
  int rc = hdt_hodge(nv, nf, tri, w, -1, beta, gap);
  if (rc) return rc;
  for (int q = 0; q < 4; q++) {
    if (hdt_betti_mod(nv, nf, tri, hdt_P[q], bp + 3 * q)) return -1;
    t[q] = bp[3 * q + 1] - beta[1];
    if (bp[3 * q] != beta[0] || t[q] < 0 || bp[3 * q + 2] != beta[2] + t[q]) return -3;
  }
  return 0;
}

/* built-in spaces: 0 S2, 1 torus(7), 2 RP2(6), 3 Klein(3x3), id >= 4: Moore M(Z/(id-2),1) */
int hdt_space(int id, int *nv, int *nf, int *tri) {
  static const int s2[12] = {0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3};
  static const int rp2[30] = {0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 1, 1, 2, 4, 2, 3, 5, 3, 4, 1, 4, 5, 2, 5, 1, 3};
  int t = 0;
  if (id == 0) { *nv = 4; *nf = 4; memcpy(tri, s2, sizeof s2); return 0; }
  if (id == 2) { *nv = 6; *nf = 10; memcpy(tri, rp2, sizeof rp2); return 0; }
  if (id == 1) {
    for (int i = 0; i < 7; i++) { int r[6] = {i, (i + 1) % 7, (i + 3) % 7, i, (i + 2) % 7, (i + 3) % 7}; memcpy(tri + 6 * i, r, sizeof r); }
    *nv = 7; *nf = 14; return 0;
  }
  if (id == 3) {
    for (int j = 0; j < 3; j++)
      for (int i = 0; i < 3; i++) {
        int A = 3 * j + i, B = 3 * j + (i + 1) % 3, D = j < 2 ? A + 3 : (3 - i) % 3, C = j < 2 ? B + 3 : (3 - (i + 1) % 3) % 3;
        int r[6] = {A, B, C, A, C, D};
        memcpy(tri + t, r, sizeof r); t += 6;
      }
    *nv = 9; *nf = 18; return 0;
  }
  int m = id - 2, n = 3 * m;
  if (m < 2 || m > 7) return -1;
  for (int i = 0; i < n; i++) {
    int j = (i + 1) % n, r[9] = {i % 3, j % 3, 3 + i, j % 3, 3 + j, 3 + i, 3 + n, 3 + i, 3 + j};
    memcpy(tri + t, r, sizeof r); t += 9;
  }
  *nv = 4 + n; *nf = 3 * n;
  return 0;
}

int hdt_selfcheck(void) {
  int tri[3 * HDT_MAXF], nv, nf, beta[3], bp[12], t[4];
  double gap[3];
  hdt_space(2, &nv, &nf, tri);   /* RP2: no harmonic 1-forms, yet GF(2) sees a class */
  if (hdt_torsion(nv, nf, tri, NULL, beta, bp, t, gap) || beta[0] != 1 || beta[1] || beta[2] || t[0] != 1 || t[1]) return 1;
  hdt_space(1, &nv, &nf, tri);   /* torus: two harmonic 1-forms, no torsion */
  if (hdt_torsion(nv, nf, tri, NULL, beta, bp, t, gap) || beta[1] != 2 || beta[2] != 1 || t[0] || t[1]) return 2;
  return hdt_hodge(nv, nf, tri, NULL, 4, beta, gap) == -2 ? 0 : 3;
}

/* x0 -> space (S2, torus, RP2, Klein, Moore M(Z/m,1) m = 2..6), x1.. -> metric seed.
 * y = [space, beta0..2, b_0..2 over GF(2), GF(3), GF(5), GF(7), t_1(2,3,5,7), gaps of S0, S1, S2] */
int hdt_port(const double *x, int n, double *y, int m) {
  int tri[3 * HDT_MAXF], nv, nf, beta[3], bp[12], t[4], K = 0;
  double gap[3], w[HDT_MAXV + HDT_MAXE + HDT_MAXF], out[23], s = 0.0;
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  int id = n > 0 && isfinite(x[0]) ? (int)fmod(fabs(x[0]) * 9.0, 9.0) : 2;
  for (int i = 1; i < n && i < 8; i++) s += isfinite(x[i]) ? fmod(x[i], 1000.0) * (i + 0.5) : 0.0;
  if (hdt_space(id, &nv, &nf, tri)) return -2;
  for (int i = 0; i < HDT_MAXV + HDT_MAXE + HDT_MAXF; i++) w[i] = exp(0.7 * sin(1.3 * i + s));
  if (hdt_torsion(nv, nf, tri, w, beta, bp, t, gap)) return -2;
  out[K++] = id;
  for (int k = 0; k < 3; k++) out[K++] = beta[k];
  for (int i = 0; i < 12; i++) out[K++] = bp[i];
  for (int q = 0; q < 4; q++) out[K++] = t[q];
  for (int k = 0; k < 3; k++) out[K++] = gap[k] < 1e299 ? gap[k] : 0.0;
  if (m > K) m = K;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
