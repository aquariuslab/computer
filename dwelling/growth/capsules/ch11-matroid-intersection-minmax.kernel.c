/* ch11 mxi: matroid intersection with an exact min-max certificate (Edmonds).
 * Matroids are graphic (forests of a multigraph) or partition (at most cap[c] per class c).
 * Shortest augmenting paths in the exchange graph D(I):  y -> x  if I - y + x in M1,
 * x -> y  if I - y + x in M2, sources X1 = {x : I + x in M1}, sinks X2 = {x : I + x in M2}.
 * When no X1-X2 path exists, U = {e : e reaches X2} certifies optimality:
 *   |I| = r1(U) + r2(E \ U) >= |J| for every common independent J.
 * Graphic x partition(cap 1) = rainbow spanning forests; partition x partition = bipartite
 * matching (Koenig). */
#ifndef MXI_KERNEL_C
#define MXI_KERNEL_C
#include <math.h>
#include <stdint.h>
#include <string.h>

#define MXI_MAXE 64
#define MXI_MAXV 64

typedef struct {
  int type;              /* 0 graphic, 1 partition */
  int n;                 /* graphic: vertex count; partition: class count */
  const int *u, *v;      /* graphic endpoints */
  const int *cls, *cap;  /* partition classes and capacities */
} mxi_mat;

static int mxi_find(int *p, int a) { while (p[a] != a) a = p[a] = p[p[a]]; return a; }

/* rank of the subset S (S[e] != 0) */
int mxi_rank(const mxi_mat *M, int m, const unsigned char *S) {
  int r = 0;
  if (M->type == 0) {
    int p[MXI_MAXV];
    for (int i = 0; i < M->n; i++) p[i] = i;
    for (int e = 0; e < m; e++) {
      if (!S[e]) continue;
      int a = mxi_find(p, M->u[e]), b = mxi_find(p, M->v[e]);
      if (a != b) { p[a] = b; r++; }
    }
  } else {
    int cnt[MXI_MAXE] = {0};
    for (int e = 0; e < m; e++) if (S[e]) cnt[M->cls[e]]++;
    for (int c = 0; c < M->n; c++) r += cnt[c] < M->cap[c] ? cnt[c] : M->cap[c];
  }
  return r;
}

int mxi_indep(const mxi_mat *M, int m, const unsigned char *S) {
  int k = 0;
  for (int e = 0; e < m; e++) k += S[e] != 0;
  return mxi_rank(M, m, S) == k;
}

/* is I - y + x independent? (y = -1: I + x) */
static int mxi_swap_ok(const mxi_mat *M, int m, unsigned char *I, int y, int x) {
  int ok;
  if (y >= 0) I[y] = 0;
  I[x] = 1;
  ok = mxi_indep(M, m, I);
  I[x] = 0;
  if (y >= 0) I[y] = 1;
  return ok;
}

/* 0 iff I is independent in both and r1(U) + r2(E \ U) == |I| */
int mxi_verify(int m, const mxi_mat *M1, const mxi_mat *M2, const unsigned char *I, const unsigned char *U) {
  unsigned char C[MXI_MAXE];
  int k = 0;
  if (!mxi_indep(M1, m, I)) return 1;
  if (!mxi_indep(M2, m, I)) return 2;
  for (int e = 0; e < m; e++) { k += I[e] != 0; C[e] = !U[e]; }
  return mxi_rank(M1, m, U) + mxi_rank(M2, m, C) == k ? 0 : 3;
}

/* max common independent set I and certificate U; returns |I| (or -1 bad args, -2 if the
 * certificate fails, which would falsify the theorem) */
int mxi_intersect(int m, const mxi_mat *M1, const mxi_mat *M2, unsigned char *I, unsigned char *U) {
  uint64_t out[MXI_MAXE];
  int par[MXI_MAXE], q[MXI_MAXE], size = 0;
  unsigned char X1[MXI_MAXE], X2[MXI_MAXE];
  if (!M1 || !M2 || !I || !U || m < 1 || m > MXI_MAXE) return -1;
  memset(I, 0, (size_t)m);
  for (;;) {
    for (int e = 0; e < m; e++) {
      out[e] = 0;
      X1[e] = !I[e] && mxi_swap_ok(M1, m, I, -1, e);
      X2[e] = !I[e] && mxi_swap_ok(M2, m, I, -1, e);
    }
    for (int y = 0; y < m; y++) {
      if (!I[y]) continue;
      for (int x = 0; x < m; x++) {
        if (I[x]) continue;
        if (mxi_swap_ok(M1, m, I, y, x)) out[y] |= 1ULL << x;
        if (mxi_swap_ok(M2, m, I, y, x)) out[x] |= 1ULL << y;
      }
    }
    int head = 0, tail = 0, end = -1;
    for (int e = 0; e < m; e++) { par[e] = -2; if (X1[e]) { par[e] = -1; q[tail++] = e; } }
    while (head < tail && end < 0) {
      int a = q[head++];
      if (X2[a]) { end = a; break; }
      for (int b = 0; b < m; b++)
        if ((out[a] >> b & 1) && par[b] == -2) { par[b] = a; q[tail++] = b; }
    }
    if (end < 0) break;
    for (int e = end; e >= 0; e = par[e]) I[e] = !I[e];
    size++;
  }
  memset(U, 0, (size_t)m);
  for (int e = 0; e < m; e++) U[e] = X2[e];
  for (int grew = 1; grew;) {
    grew = 0;
    for (int e = 0; e < m; e++) {
      if (U[e]) continue;
      for (int b = 0; b < m; b++) if ((out[e] >> b & 1) && U[b]) { U[e] = 1; grew = 1; break; }
    }
  }
  return mxi_verify(m, M1, M2, I, U) ? -2 : size;
}

int mxi_selfcheck(void) {
  unsigned char I[MXI_MAXE], U[MXI_MAXE];
  /* K4 with colours a,a,b,b,c,c: a rainbow spanning tree exists */
  const int u1[6] = {0, 0, 0, 1, 1, 2}, v1[6] = {1, 2, 3, 2, 3, 3}, c1[6] = {0, 1, 2, 2, 1, 0}, cap[8] = {1, 1, 1, 1, 1, 1, 1, 1};
  mxi_mat G = {0, 4, u1, v1, NULL, NULL}, P = {1, 3, NULL, NULL, c1, cap};
  if (mxi_intersect(6, &G, &P, I, U) != 3) return 1;
  /* vertex 3 hangs only on colour a; no colour c anywhere: best rainbow forest has 2 edges */
  const int u2[5] = {0, 1, 2, 0, 2}, v2[5] = {1, 2, 0, 1, 3}, c2[5] = {0, 0, 1, 1, 0};
  mxi_mat G2 = {0, 4, u2, v2, NULL, NULL}, P2 = {1, 3, NULL, NULL, c2, cap};
  if (mxi_intersect(5, &G2, &P2, I, U) != 2) return 2;
  /* K_{2,3} as partition x partition: maximum matching 2 */
  const int L[6] = {0, 0, 0, 1, 1, 1}, Rr[6] = {0, 1, 2, 0, 1, 2};
  mxi_mat ML = {1, 2, NULL, NULL, L, cap}, MR = {1, 3, NULL, NULL, Rr, cap};
  if (mxi_intersect(6, &ML, &MR, I, U) != 2) return 3;
  I[0] = I[1] = 1; I[2] = I[3] = I[4] = I[5] = 0;   /* two edges sharing left vertex 0 */
  return mxi_verify(6, &ML, &MR, I, U) ? 0 : 4;
}

/* x hashes to a multigraph on n = 6..9 vertices with 12..20 coloured edges (C = n-1 colours,
 * capacity 1). y = [|I|, n-1, colours present, r1(U), r2(E\U), |U|, rainbow spanning tree?,
 * m, then the indices of the edges of I] */
int mxi_port(const double *x, int n, double *y, int m) {
  int uu[MXI_MAXE], vv[MXI_MAXE], cc[MXI_MAXE], cap[MXI_MAXE];
  unsigned char I[MXI_MAXE], U[MXI_MAXE], C[MXI_MAXE];
  double out[8 + MXI_MAXE];
  uint64_t h = 0x9E3779B97F4A7C15ULL;
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  for (int i = 0; i < n && i < 16; i++) {
    double v = isfinite(x[i]) ? fmod(x[i], 8589934592.0) : 0.0;
    h ^= (uint64_t)(int64_t)(v * 1048576.0) + 0x632BE59BD9B4E019ULL + (h << 6) + (h >> 2);
  }
  int nv = 6 + (int)(h % 4), ne = 12 + (int)((h >> 8) % 9), K = 0, colours = 0;
  for (int e = 0; e < ne; e++) {
    h = h * 6364136223846793005ULL + 1442695040888963407ULL;
    uu[e] = (int)((h >> 33) % (uint64_t)nv);
    vv[e] = (int)((uu[e] + 1 + (h >> 45) % (uint64_t)(nv - 1)) % (uint64_t)nv);
    cc[e] = (int)((h >> 20) % (uint64_t)(nv - 1));
  }
  for (int c = 0; c < nv - 1; c++) cap[c] = 1;
  for (int c = 0; c < nv - 1; c++) for (int e = 0; e < ne; e++) if (cc[e] == c) { colours++; break; }
  mxi_mat G = {0, nv, uu, vv, NULL, NULL}, P = {1, nv - 1, NULL, NULL, cc, cap};
  int s = mxi_intersect(ne, &G, &P, I, U), su = 0;
  if (s < 0) return -2;
  for (int e = 0; e < ne; e++) { C[e] = !U[e]; su += U[e]; }
  out[K++] = s; out[K++] = nv - 1; out[K++] = colours; out[K++] = mxi_rank(&G, ne, U); out[K++] = mxi_rank(&P, ne, C);
  out[K++] = su; out[K++] = s == nv - 1; out[K++] = ne;
  for (int e = 0; e < ne; e++) if (I[e]) out[K++] = e;
  if (m > K) m = K;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
