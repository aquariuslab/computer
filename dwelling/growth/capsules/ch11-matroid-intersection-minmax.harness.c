/* negative_control: corrupted instance rejection verified below */
/* ch11 harness. Oracles written here: brute force over all subsets (m <= 14), ranks by own
 * union-find and class counts, Rado's colour-subset formula for rainbow forests, Kuhn's
 * augmenting-path matching plus the Koenig cover read off the certificate, and an algebraic
 * count of rainbow spanning trees by colour inclusion-exclusion over matrix-tree
 * determinants (Bareiss), which must be > 0 exactly when |I| = n - 1. Corruptions: forged
 * extensions, suboptimal sets with stale certificates, toggled certificates. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

/* mxi_mat provided by kernel */
int mxi_intersect(int m, const mxi_mat *M1, const mxi_mat *M2, unsigned char *I, unsigned char *U);
int mxi_verify(int m, const mxi_mat *M1, const mxi_mat *M2, const unsigned char *I, const unsigned char *U);
int mxi_selfcheck(void);
int mxi_port(const double *x, int n, double *y, int m);

static uint64_t st = 0x3A7E0B1D5C0FFEE1ULL;
static int ri(int n) { st = st * 6364136223846793005ULL + 1442695040888963407ULL; return (int)((st >> 33) % (uint64_t)n); }
static int fnd(int *p, int a) { while (p[a] != a) a = p[a]; return a; }
static int grank(int n, int m, const int *u, const int *v, uint64_t S) {
  int p[64], r = 0;
  for (int i = 0; i < n; i++) p[i] = i;
  for (int e = 0; e < m; e++) if (S >> e & 1) { int a = fnd(p, u[e]), b = fnd(p, v[e]); if (a != b) { p[a] = b; r++; } }
  return r;
}
static int prank(int m, const int *c, const int *cap, int nc, uint64_t S) {
  int cnt[64] = {0}, r = 0;
  for (int e = 0; e < m; e++) if (S >> e & 1) cnt[c[e]]++;
  for (int k = 0; k < nc; k++) r += cnt[k] < cap[k] ? cnt[k] : cap[k];
  return r;
}
static uint64_t bits(int m, const unsigned char *S) { uint64_t b = 0; for (int e = 0; e < m; e++) if (S[e]) b |= 1ULL << e; return b; }
static int pc(uint64_t b) { int k = 0; while (b) { b &= b - 1; k++; } return k; }
/* spanning trees of the multigraph restricted to edge set S: det of reduced Laplacian */
static long long tau(int n, int m, const int *u, const int *v, uint64_t S) {
  long long L[64], prev = 1;
  int k = n - 1;
  memset(L, 0, sizeof L);
  for (int e = 0; e < m; e++) {
    if (!(S >> e & 1) || u[e] == v[e]) continue;
    int a = u[e], b = v[e];
    if (a < k) L[a * k + a]++;
    if (b < k) L[b * k + b]++;
    if (a < k && b < k) { L[a * k + b]--; L[b * k + a]--; }
  }
  for (int c = 0; c < k - 1; c++) {
    if (!L[c * k + c]) {
      int p = c + 1;
      while (p < k && !L[p * k + c]) p++;
      if (p == k) return 0;
      for (int j = 0; j < k; j++) { long long t = L[c * k + j]; L[c * k + j] = L[p * k + j]; L[p * k + j] = -t; }
    }
    for (int i = c + 1; i < k; i++) for (int j = c + 1; j < k; j++) L[i * k + j] = (L[i * k + j] * L[c * k + c] - L[i * k + c] * L[c * k + j]) / prev;
    prev = L[c * k + c];
  }
  return k ? L[k * k - 1] : 1;
}

int main(void) {
  int bad = 0, cap[64];
  unsigned char I[64], U[64];
  for (int i = 0; i < 64; i++) cap[i] = 1;
  if (mxi_selfcheck()) bad |= 1;
  /* 1. rainbow forests: brute force + certificate + Rado */
  int nb = 0, okb = 0, okr = 0;
  for (int t = 0; t < 160; t++) {
    int n = 4 + ri(4), m = 6 + ri(9), nc = 2 + ri(n - 1), u[16], v[16], c[16];
    for (int e = 0; e < m; e++) { u[e] = ri(n); v[e] = (u[e] + 1 + ri(n - 1)) % n; c[e] = ri(nc); }
    mxi_mat G = {0, n, u, v, NULL, NULL}, P = {1, nc, NULL, NULL, c, cap};
    int s = mxi_intersect(m, &G, &P, I, U), best = 0;
    uint64_t Ib = bits(m, I), Ub = bits(m, U), all = (1ULL << m) - 1;
    for (uint64_t S = 0; S <= all; S++) {
      int k = pc((uint64_t)S);
      if (k > best && grank(n, m, u, v, S) == k && prank(m, c, cap, nc, S) == k) best = k;
    }
    int rado = 1 << 30;
    for (int S = 0; S < (1 << nc); S++) {
      uint64_t ES = 0, rest = 0;
      for (int e = 0; e < m; e++) { if (S >> c[e] & 1) ES |= 1ULL << e; else rest |= 1ULL << e; }
      int val = grank(n, m, u, v, ES) + prank(m, c, cap, nc, rest);
      if (val < rado) rado = val;
    }
    nb++;
    okb += s == best && pc(Ib) == s && grank(n, m, u, v, Ib) == s && prank(m, c, cap, nc, Ib) == s &&
           grank(n, m, u, v, Ub) + prank(m, c, cap, nc, all & ~Ub) == s;
    okr += rado == s;
  }
  /* 2. bipartite matching as partition x partition: Kuhn + Koenig cover from U */
  int nm = 0, okm = 0;
  for (int t = 0; t < 120; t++) {
    int nl = 2 + ri(6), nr = 2 + ri(6), m = 3 + ri(30), L[64], R[64], mt[16], best = 0;
    for (int e = 0; e < m; e++) { L[e] = ri(nl); R[e] = ri(nr); }
    mxi_mat ML = {1, nl, NULL, NULL, L, cap}, MR = {1, nr, NULL, NULL, R, cap};
    int s = mxi_intersect(m, &ML, &MR, I, U);
    for (int j = 0; j < nr; j++) mt[j] = -1;
    for (int a = 0; a < nl; a++) {  /* Kuhn: iterative DFS via repeated relaxation */
      int seen[16] = {0}, stack[64], sp = 0, from[16], found = -1;
      for (int j = 0; j < 16; j++) from[j] = -1;
      stack[sp++] = a;
      while (sp && found < 0) {
        int x = stack[--sp];
        for (int e = 0; e < m && found < 0; e++) {
          if (L[e] != x || seen[R[e]]) continue;
          seen[R[e]] = 1; from[R[e]] = x;
          if (mt[R[e]] < 0) found = R[e]; else stack[sp++] = mt[R[e]];
        }
      }
      if (found >= 0) {
        best++;
        for (int j = found; j >= 0;) { int x = from[j], prevj = -1; for (int k = 0; k < nr; k++) if (mt[k] == x) prevj = k; mt[j] = x; j = (x == a) ? -1 : prevj; }
      }
    }
    int coverL[16] = {0}, coverR[16] = {0}, cov = 1, csz = 0;
    for (int e = 0; e < m; e++) { if (U[e]) coverL[L[e]] = 1; else coverR[R[e]] = 1; }
    for (int e = 0; e < m; e++) cov &= coverL[L[e]] || coverR[R[e]];
    for (int k = 0; k < 16; k++) csz += coverL[k] + coverR[k];
    nm++;
    okm += s == best && cov && csz == s;
  }
  /* 3. larger graphs: rainbow spanning tree exists iff the inclusion-exclusion count is > 0 */
  int ni = 0, oki = 0, exist = 0;
  for (int t = 0; t < 60; t++) {
    int n = 5 + ri(4), m = n + 2 + ri(14), nc = n - 1, u[32], v[32], c[32];
    for (int e = 0; e < m; e++) { u[e] = ri(n); v[e] = (u[e] + 1 + ri(n - 1)) % n; c[e] = ri(nc); }
    mxi_mat G = {0, n, u, v, NULL, NULL}, P = {1, nc, NULL, NULL, c, cap};
    int s = mxi_intersect(m, &G, &P, I, U);
    long long cnt = 0;
    for (int S = 0; S < (1 << nc); S++) {
      uint64_t ES = 0;
      for (int e = 0; e < m; e++) if (S >> c[e] & 1) ES |= 1ULL << e;
      cnt += (((nc - pc((uint64_t)S)) & 1) ? -1 : 1) * tau(n, m, u, v, ES);
    }
    ni++;
    exist += cnt > 0;
    oki += (cnt > 0) == (s == n - 1) && cnt >= 0;
  }
  /* 3b. Carbon's sharpenings: capacities 1..3 and graphic x graphic, both against brute force */
  int ncap = 0, okcap = 0, ngg = 0, okgg = 0;
  for (int t = 0; t < 100; t++) {
    int n = 4 + ri(3), m = 6 + ri(8), u[16], v[16], u2[16], v2[16], c[16], cp[8], nc = 2 + ri(3), gg = t & 1;
    for (int e = 0; e < m; e++) { u[e] = ri(n); v[e] = (u[e] + 1 + ri(n - 1)) % n; u2[e] = ri(n); v2[e] = (u2[e] + 1 + ri(n - 1)) % n; c[e] = ri(nc); }
    for (int k = 0; k < nc; k++) cp[k] = 1 + ri(3);
    mxi_mat G = {0, n, u, v, NULL, NULL}, G2 = {0, n, u2, v2, NULL, NULL}, P = {1, nc, NULL, NULL, c, cp};
    int s = mxi_intersect(m, &G, gg ? &G2 : &P, I, U), best = 0;
    uint64_t all = (1ULL << m) - 1, Ub = bits(m, U);
    for (uint64_t S = 0; S <= all; S++) {
      int k = pc(S);
      if (k > best && grank(n, m, u, v, S) == k && (gg ? grank(n, m, u2, v2, S) : prank(m, c, cp, nc, S)) == k) best = k;
    }
    int cert = grank(n, m, u, v, Ub) + (gg ? grank(n, m, u2, v2, all & ~Ub) : prank(m, c, cp, nc, all & ~Ub));
    if (gg) { ngg++; okgg += s == best && cert == s; } else { ncap++; okcap += s == best && cert == s; }
  }
  /* 3c. Nash-Williams: two edge-disjoint spanning trees = common independent set of size
   * 2(n-1) of (two graphic copies) x (copy pairing); oracle: min over vertex partitions of
   * floor(cross edges / (parts - 1)) >= 2, enumerated by restricted growth strings */
  int nnw = 0, oknw = 0, packs = 0;
  for (int t = 0; t < 40; t++) {
    int n = 4 + ri(3), m = n + 1 + ri(2 * n), u[64], v[64], uu[64], vv[64], pr[64];
    for (int e = 0; e < m; e++) { u[e] = ri(n); v[e] = (u[e] + 1 + ri(n - 1)) % n; }
    for (int e = 0; e < m; e++) { uu[e] = u[e]; vv[e] = v[e]; uu[m + e] = u[e] + n; vv[m + e] = v[e] + n; pr[e] = pr[m + e] = e; }
    mxi_mat G2 = {0, 2 * n, uu, vv, NULL, NULL}, Pp = {1, m, NULL, NULL, pr, cap};
    int s = mxi_intersect(2 * m, &G2, &Pp, I, U), two = s == 2 * (n - 1), rg[8] = {0}, ok2 = 1;
    for (;;) {   /* every set partition of {0..n-1} as a restricted growth string */
      int parts = 0, cross = 0;
      for (int i = 0; i < n; i++) if (rg[i] + 1 > parts) parts = rg[i] + 1;
      for (int e = 0; e < m; e++) cross += rg[u[e]] != rg[v[e]];
      if (parts > 1 && cross < 2 * (parts - 1)) ok2 = 0;
      int i = n - 1;
      while (i > 0) { int mx = 0; for (int j = 0; j < i; j++) if (rg[j] > mx) mx = rg[j]; if (rg[i] <= mx) { rg[i]++; break; } rg[i] = 0; i--; }
      if (i == 0) break;
    }
    nnw++; packs += two; oknw += two == ok2;
  }
  if (okcap != ncap || okgg != ngg || oknw != nnw) bad |= 16;

  /* 4. corruptions */
  int fx = 0, fx_rej = 0, so = 0, so_rej = 0, tg = 0, tg_agree = 0;
  for (int t = 0; t < 60; t++) {
    int n = 5 + ri(3), m = 8 + ri(8), nc = n - 1, u[16], v[16], c[16];
    for (int e = 0; e < m; e++) { u[e] = ri(n); v[e] = (u[e] + 1 + ri(n - 1)) % n; c[e] = ri(nc); }
    mxi_mat G = {0, n, u, v, NULL, NULL}, P = {1, nc, NULL, NULL, c, cap};
    int s = mxi_intersect(m, &G, &P, I, U);
    for (int x = 0; x < m; x++) if (!I[x]) { I[x] = 1; fx++; fx_rej += mxi_verify(m, &G, &P, I, U) != 0; I[x] = 0; }
    for (int y = 0; y < m && s > 0; y++) if (I[y]) { I[y] = 0; so++; so_rej += mxi_verify(m, &G, &P, I, U) == 3; I[y] = 1; break; }
    for (int z = 0; z < m; z++) {
      U[z] = !U[z];
      uint64_t Ub = bits(m, U), all = (1ULL << m) - 1;
      int truth = grank(n, m, u, v, Ub) + prank(m, c, cap, nc, all & ~Ub) == s;
      tg++; tg_agree += (mxi_verify(m, &G, &P, I, U) == 0) == truth;
      U[z] = !U[z];
    }
  }
  if (okb != nb || okr != nb || okm != nm || oki != ni || fx_rej != fx || so_rej != so || tg_agree != tg) bad |= 2;
  /* 5. port */
  double y1[80], y2[80], xw[3] = {NAN, 1e9, -INFINITY};
  int k1 = mxi_port(NULL, 0, y1, 80), k2 = mxi_port(NULL, 0, y2, 80);
  if (k1 < 9 || k1 != k2 || memcmp(y1, y2, sizeof(double) * (size_t)k1) || y1[0] != y1[3] + y1[4] || k1 != 8 + (int)y1[0]) bad |= 4;
  if (mxi_port(xw, 3, y1, 80) < 9 || mxi_port(xw, 3, NULL, 1) != -1) bad |= 8;

  printf("ch11-matroid-intersection-minmax: rainbow_bruteforce=%d/%d rado=%d/%d koenig=%d/%d rainbow_tree_vs_matrix_tree=%d/%d(exist=%d) "
         "capacities=%d/%d graphic_x_graphic=%d/%d nash_williams=%d/%d(packs=%d) forged_extension_rejected=%d/%d stale_certificate_rejected=%d/%d toggled_certificate_agree=%d/%d %s\n",
         okb, nb, okr, nb, okm, nm, oki, ni, exist, okcap, ncap, okgg, ngg, oknw, nnw, packs, fx_rej, fx, so_rej, so, tg_agree, tg, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
