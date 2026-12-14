/* ch05 uct: torsion spectrometer. Homology of a finite simplicial complex over GF(2), GF(3),
 * GF(5), GF(7) by persistence column reduction (low-pivot algorithm), and over Z by the
 * Smith normal form of every boundary map. Universal coefficient theorem:
 *   b_k(F_p) = beta_k + #{d in D(d_{k+1}) : p | d} + #{d in D(d_k) : p | d},
 * the Euler characteristic is field independent, and d o d = 0 over Z certifies the complex.
 * Moore spaces M(Z/m,1) are built by wrapping a disc m times around a triangle. */
#ifndef UCT_KERNEL_C
#define UCT_KERNEL_C
#include <math.h>
#include <string.h>

#define UCT_MAXV 32
#define UCT_MAXD 3
#define UCT_MAXF 240
#define UCT_NP 4
#define UCT_BIG (1 << 30)

typedef struct {
  int nv, dim, f[UCT_MAXD + 1];
  unsigned char s[UCT_MAXD + 1][UCT_MAXF][UCT_MAXD + 1];
} uct_cx;

typedef struct {
  int f[UCT_MAXD + 1], betti[UCT_NP][UCT_MAXD + 1], beta[UCT_MAXD + 1], ntor[UCT_MAXD + 1];
  int tor[UCT_MAXD + 1][8], chi;
} uct_rep;

static const int uct_primes[UCT_NP] = {2, 3, 5, 7};
static int uct_W[UCT_MAXF * UCT_MAXF];
static signed char uct_D[2][UCT_MAXF * UCT_MAXF];

static int uct_cmp(const unsigned char *a, const unsigned char *b, int n) {
  for (int i = 0; i < n; i++) if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

static int uct_find(const uct_cx *C, int k, const unsigned char *v, int *pos) {
  int lo = 0, hi = C->f[k];
  while (lo < hi) {
    int mid = (lo + hi) / 2, c = uct_cmp(C->s[k][mid], v, k + 1);
    if (!c) { *pos = mid; return 1; }
    if (c < 0) lo = mid + 1; else hi = mid;
  }
  *pos = lo;
  return 0;
}

/* facets: nfac tuples of dim+1 distinct vertices; every face is generated and sorted */
int uct_build(uct_cx *C, int nv, int dim, int nfac, const int *fac) {
  if (!C || !fac || nv < 1 || nv > UCT_MAXV || dim < 0 || dim > UCT_MAXD || nfac < 1) return -1;
  memset(C, 0, sizeof *C);
  C->nv = nv; C->dim = dim;
  for (int t = 0; t < nfac; t++) {
    int v[UCT_MAXD + 1];
    for (int i = 0; i <= dim; i++) {
      int x = fac[t * (dim + 1) + i], j = i;
      if (x < 0 || x >= nv) return -1;
      while (j > 0 && v[j - 1] > x) { v[j] = v[j - 1]; j--; }
      if (j > 0 && v[j - 1] == x) return -1;
      v[j] = x;
    }
    for (int mask = 1; mask < (1 << (dim + 1)); mask++) {
      unsigned char w[UCT_MAXD + 1] = {0};
      int k = -1, pos;
      for (int i = 0; i <= dim; i++) if (mask >> i & 1) w[++k] = (unsigned char)v[i];
      if (uct_find(C, k, w, &pos)) continue;
      if (C->f[k] >= UCT_MAXF) return -1;
      memmove(C->s[k][pos + 1], C->s[k][pos], sizeof C->s[k][0] * (size_t)(C->f[k] - pos));
      memcpy(C->s[k][pos], w, sizeof w);
      C->f[k]++;
    }
  }
  return 0;
}

/* dense boundary d_k: f[k-1] x f[k], row-major, entries (-1)^t */
int uct_boundary(const uct_cx *C, int k, signed char *M) {
  if (!C || !M || k < 1 || k > C->dim) return -1;
  int r = C->f[k - 1], c = C->f[k];
  memset(M, 0, (size_t)(r * c));
  for (int j = 0; j < c; j++)
    for (int t = 0; t <= k; t++) {
      unsigned char w[UCT_MAXD + 1] = {0};
      int q = 0, i;
      for (int u = 0; u <= k; u++) if (u != t) w[q++] = C->s[k][j][u];
      if (!uct_find(C, k - 1, w, &i)) return -1;
      M[i * c + j] = (signed char)((t & 1) ? -1 : 1);
    }
  return 0;
}

/* rank over GF(p) by the persistence low-pivot column reduction */
int uct_rank_mod(int r, int c, const signed char *M, int p) {
  int *W = uct_W, owner[UCT_MAXF], rank = 0;
  if (r < 0 || c < 0 || r > UCT_MAXF || c > UCT_MAXF || p < 2) return -1;
  for (int i = 0; i < r; i++) owner[i] = -1;
  for (int i = 0; i < r * c; i++) W[i] = ((M[i] % p) + p) % p;
  for (int j = 0; j < c; j++)
    for (;;) {
      int low = -1;
      for (int i = r - 1; i >= 0 && low < 0; i--) if (W[i * c + j]) low = i;
      if (low < 0) break;
      int o = owner[low];
      if (o < 0) { owner[low] = j; rank++; break; }
      int inv = 1;
      for (int e = 0; e < p - 2; e++) inv = inv * W[low * c + o] % p;
      int f = W[low * c + j] * inv % p;
      for (int i = 0; i <= low; i++) W[i * c + j] = ((W[i * c + j] - f * W[i * c + o]) % p + p) % p;
    }
  return rank;
}

/* Smith normal form over Z: invariant factors d_1 | d_2 | ... into d; rank, -1 on overflow */
int uct_snf(int r, int c, const signed char *M, int *d) {
  int *W = uct_W, rank = 0;
  if (r < 0 || c < 0 || r > UCT_MAXF || c > UCT_MAXF || !d) return -1;
  for (int i = 0; i < r * c; i++) W[i] = M[i];
  for (int k = 0; k < r && k < c; k++) {
    for (;;) {
      int pi = -1, pj = -1, best = 0;
      for (int i = k; i < r && best != 1; i++)
        for (int j = k; j < c; j++) {
          int a = W[i * c + j] < 0 ? -W[i * c + j] : W[i * c + j];
          if (a && (!best || a < best)) { best = a; pi = i; pj = j; if (a == 1) break; }
        }
      if (pi < 0) return rank;
      for (int j = 0; j < c; j++) { int t = W[k * c + j]; W[k * c + j] = W[pi * c + j]; W[pi * c + j] = t; }
      for (int i = 0; i < r; i++) { int t = W[i * c + k]; W[i * c + k] = W[i * c + pj]; W[i * c + pj] = t; }
      int piv = W[k * c + k], done = 1;
      for (int i = k + 1; i < r; i++) {
        int q = W[i * c + k] / piv;
        if (q) for (int j = k; j < c; j++) { W[i * c + j] -= q * W[k * c + j]; if (W[i * c + j] > UCT_BIG || W[i * c + j] < -UCT_BIG) return -1; }
        if (W[i * c + k]) done = 0;
      }
      for (int j = k + 1; j < c; j++) {
        int q = W[k * c + j] / piv;
        if (q) for (int i = k; i < r; i++) { W[i * c + j] -= q * W[i * c + k]; if (W[i * c + j] > UCT_BIG || W[i * c + j] < -UCT_BIG) return -1; }
        if (W[k * c + j]) done = 0;
      }
      for (int i = k + 1; i < r && done; i++)   /* Smith: pivot must divide the rest */
        for (int j = k + 1; j < c && done; j++)
          if (W[i * c + j] % piv) { for (int i2 = k; i2 < r; i2++) W[i2 * c + k] += W[i2 * c + j]; done = 0; }
      if (done) break;
    }
    d[rank++] = W[k * c + k] < 0 ? -W[k * c + k] : W[k * c + k];
  }
  return rank;
}

/* 0 iff A (a x b) times B (b x c) vanishes over Z */
int uct_chain_zero(int a, int b, int c, const signed char *A, const signed char *B) {
  for (int i = 0; i < a; i++)
    for (int j = 0; j < c; j++) {
      int s = 0;
      for (int t = 0; t < b; t++) s += A[i * b + t] * B[t * c + j];
      if (s) return 1;
    }
  return 0;
}

/* UCT and Euler consistency of a report: 0 iff it holds */
int uct_consistent(const uct_rep *R, int dim) {
  for (int q = 0; q < UCT_NP; q++) {
    int e = 0;
    for (int k = 0; k <= dim; k++) {
      int pred = R->beta[k], p = uct_primes[q];
      for (int i = 0; i < R->ntor[k] && i < 8; i++) pred += R->tor[k][i] % p == 0;
      if (k > 0) for (int i = 0; i < R->ntor[k - 1] && i < 8; i++) pred += R->tor[k - 1][i] % p == 0;
      if (pred != R->betti[q][k]) return 1;
      e += (k & 1) ? -R->betti[q][k] : R->betti[q][k];
    }
    if (e != R->chi) return 2;
  }
  return 0;
}

/* full spectrometer: 0 ok, -1 args, -2 d o d != 0, -3 UCT/Euler fails, -5 overflow */
int uct_analyze(const uct_cx *C, uct_rep *R) {
  int rk[UCT_NP][UCT_MAXD + 2], rq[UCT_MAXD + 2], d[UCT_MAXF];
  if (!C || !R || C->dim < 0 || C->dim > UCT_MAXD) return -1;
  memset(R, 0, sizeof *R);
  memset(rk, 0, sizeof rk);
  memset(rq, 0, sizeof rq);
  for (int k = 0; k <= C->dim; k++) { R->f[k] = C->f[k]; R->chi += (k & 1) ? -C->f[k] : C->f[k]; }
  for (int k = 1; k <= C->dim; k++) {
    signed char *M = uct_D[k & 1];
    if (uct_boundary(C, k, M)) return -1;
    if (k > 1 && uct_chain_zero(C->f[k - 2], C->f[k - 1], C->f[k], uct_D[(k - 1) & 1], M)) return -2;
    for (int q = 0; q < UCT_NP; q++) rk[q][k] = uct_rank_mod(C->f[k - 1], C->f[k], M, uct_primes[q]);
    rq[k] = uct_snf(C->f[k - 1], C->f[k], M, d);
    if (rq[k] < 0) return -5;
    for (int i = 0; i < rq[k]; i++)
      if (d[i] > 1) { if (R->ntor[k - 1] < 8) R->tor[k - 1][R->ntor[k - 1]] = d[i]; R->ntor[k - 1]++; }
  }
  for (int k = 0; k <= C->dim; k++) {
    R->beta[k] = C->f[k] - rq[k] - rq[k + 1];
    for (int q = 0; q < UCT_NP; q++) R->betti[q][k] = C->f[k] - rk[q][k] - rk[q][k + 1];
  }
  return uct_consistent(R, C->dim) ? -3 : 0;
}

/* Moore space M(Z/m,1): triangle a,b,c; outer 3m-gon wraps it m times; inner ring; centre.
 * suspend = 1 cones it twice (a 3-complex with H_2 = Z/m) */
int uct_moore(uct_cx *C, int m, int suspend) {
  int fac[4 * 2 * 9 * 7], n = 3 * m, nv = 4 + n, t = 0;
  if (m < 1 || m > 7 || (suspend && m > 6)) return -1;
  for (int i = 0; i < n; i++) {
    int i1 = (i + 1) % n, tri[3][3] = {{i % 3, i1 % 3, 3 + i}, {i1 % 3, 3 + i1, 3 + i}, {3 + n, 3 + i, 3 + i1}};
    for (int k = 0; k < 3; k++)
      for (int c = 0; c < (suspend ? 2 : 1); c++) {
        for (int v = 0; v < 3; v++) fac[t++] = tri[k][v];
        if (suspend) fac[t++] = nv + c;
      }
  }
  return uct_build(C, suspend ? nv + 2 : nv, suspend ? 3 : 2, suspend ? 6 * n : 3 * n, fac);
}

int uct_selfcheck(void) {
  static uct_cx C;
  uct_rep R;
  static const int rp2[30] = {0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 1, 1, 2, 4, 2, 3, 5, 3, 4, 1, 4, 5, 2, 5, 1, 3};
  if (uct_build(&C, 6, 2, 10, rp2) || uct_analyze(&C, &R)) return 1;
  if (R.betti[0][1] != 1 || R.betti[0][2] != 1 || R.betti[1][1] != 0 || R.betti[1][2] != 0 || R.ntor[1] != 1 || R.tor[1][0] != 2) return 2;
  R.ntor[1] = 0;
  if (!uct_consistent(&R, 2)) return 3;
  if (uct_moore(&C, 3, 0) || uct_analyze(&C, &R) || R.betti[1][1] != 1 || R.betti[0][1] != 0 || R.tor[1][0] != 3 || R.chi != 1) return 4;
  return 0;
}

/* x0 -> m in 1..7, x1 > 0 -> suspend (m <= 6). y = [m, suspend, f0..f3, betti over GF(2),
 * GF(3), GF(5), GF(7) in dims 0..3, free ranks 0..3, torsion orders product per dim 0..3, chi] */
int uct_port(const double *x, int n, double *y, int m) {
  static uct_cx C;
  uct_rep R;
  double out[31], v0 = 0.0, v1 = 0.0;
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  if (n > 0 && isfinite(x[0])) v0 = x[0];
  if (n > 1 && isfinite(x[1])) v1 = x[1];
  int mm = 3, s = 0, K = 0;
  if (n > 0) {
    mm = 1 + (int)fmod(fabs(v0) * 7.0, 7.0);
    s = v1 > 0.0 && mm <= 6;
  }
  if (uct_moore(&C, mm, s) || uct_analyze(&C, &R)) return -2;
  out[K++] = mm; out[K++] = s;
  for (int k = 0; k < 4; k++) out[K++] = R.f[k];
  for (int q = 0; q < UCT_NP; q++) for (int k = 0; k < 4; k++) out[K++] = R.betti[q][k];
  for (int k = 0; k < 4; k++) out[K++] = R.beta[k];
  for (int k = 0; k < 4; k++) { double pr = 1.0; for (int i = 0; i < R.ntor[k] && i < 8; i++) pr *= R.tor[k][i]; out[K++] = pr; }
  out[K++] = R.chi;
  if (m > K) m = K;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
