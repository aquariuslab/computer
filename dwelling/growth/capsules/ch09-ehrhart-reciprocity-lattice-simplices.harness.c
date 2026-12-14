/* negative_control: corrupted instance rejection verified below */
/* ch09 harness. Oracle 1: lattice points counted here with facet normals from cross products
 * (3D) and edge normals (2D). Oracle 2: closed forms that never enumerate interiors: Pick in
 * 2D (6c = (2, B, 2A)), and in 3D N3 = |det|, 2 N2 = 3 sum_F gcd(cross_F), N0 = 6, N1 from
 * L(1). The polynomial built from these must reproduce every dilation t <= 7 and the
 * interior counts by Macdonald reciprocity. 4D simplices, the Reeve family, unimodular
 * invariance, rational (quasi-polynomial) simplices and forged h*-vectors complete it. */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef long long ehr_i;
int ehr_check(int d, const int *V, int D, int T, ehr_i *h, ehr_i *N);
ehr_i ehr_count(int d, const int *V, int D, int t, int interior);
ehr_i ehr_eval(int d, const ehr_i *h, ehr_i t);
int ehr_selfcheck(void);
int ehr_port(const double *x, int n, double *y, int m);

static uint64_t st = 0xE4A47F00DULL;
static int ri(int lo, int hi) { st ^= st << 13; st ^= st >> 7; st ^= st << 17; return lo + (int)(st % (uint64_t)(hi - lo + 1)); }
static long long g2(long long a, long long b) { a = llabs(a); b = llabs(b); while (b) { long long t = a % b; a = b; b = t; } return a; }
static void cross(const long long *a, const long long *b, long long *c) { c[0] = a[1] * b[2] - a[2] * b[1]; c[1] = a[2] * b[0] - a[0] * b[2]; c[2] = a[0] * b[1] - a[1] * b[0]; }
static long long dot3(const long long *a, const long long *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

/* 3D: count t(P) (or interior) with outward facet normals */
static long long count3(const int *V, int t, int interior, long long *gsum) {
  long long nrm[4][3], off[4], P[4][3];
  int lo[3], hi[3];
  for (int i = 0; i < 4; i++) for (int c = 0; c < 3; c++) P[i][c] = V[i * 3 + c];
  *gsum = 0;
  for (int f = 0; f < 4; f++) {
    int a = (f + 1) % 4, b = (f + 2) % 4, c = (f + 3) % 4;
    long long e1[3], e2[3], w[3];
    for (int k = 0; k < 3; k++) { e1[k] = P[b][k] - P[a][k]; e2[k] = P[c][k] - P[a][k]; w[k] = P[f][k] - P[a][k]; }
    cross(e1, e2, nrm[f]);
    if (dot3(nrm[f], w) > 0) for (int k = 0; k < 3; k++) nrm[f][k] = -nrm[f][k];
    off[f] = dot3(nrm[f], P[a]);
    *gsum += g2(g2(nrm[f][0], nrm[f][1]), nrm[f][2]);
  }
  for (int c = 0; c < 3; c++) {
    lo[c] = hi[c] = t * V[c];
    for (int i = 1; i < 4; i++) { if (t * V[i * 3 + c] < lo[c]) lo[c] = t * V[i * 3 + c]; if (t * V[i * 3 + c] > hi[c]) hi[c] = t * V[i * 3 + c]; }
  }
  long long cnt = 0, x[3];
  for (x[0] = lo[0]; x[0] <= hi[0]; x[0]++)
    for (x[1] = lo[1]; x[1] <= hi[1]; x[1]++)
      for (x[2] = lo[2]; x[2] <= hi[2]; x[2]++) {
        int in = 1;
        for (int f = 0; f < 4 && in; f++) { long long s = dot3(nrm[f], x) - t * off[f]; in = interior ? s < 0 : s <= 0; }
        cnt += in;
      }
  return cnt;
}

static long long det3(const int *V) {
  long long a[3], b[3], c[3], x[3];
  for (int k = 0; k < 3; k++) { a[k] = V[3 + k] - V[k]; b[k] = V[6 + k] - V[k]; c[k] = V[9 + k] - V[k]; }
  cross(b, c, x);
  return dot3(a, x);
}

int main(void) {
  int bad = 0;
  if (ehr_selfcheck()) bad |= 1;
  ehr_i h[5], N[5];
  /* 1. 2D lattice triangles: Pick's closed form N = (2, B, 2A) and dilations t <= 7 */
  int n2 = 0, ok2 = 0;
  for (int t = 0; t < 80; t++) {
    int V[6];
    for (int i = 0; i < 6; i++) V[i] = ri(-4, 4);
    long long A2 = (long long)(V[2] - V[0]) * (V[5] - V[1]) - (long long)(V[4] - V[0]) * (V[3] - V[1]);
    if (!A2) continue;
    n2++;
    long long B = g2(V[2] - V[0], V[3] - V[1]) + g2(V[4] - V[2], V[5] - V[3]) + g2(V[0] - V[4], V[1] - V[5]);
    int rc = ehr_check(2, V, 1, 7, h, N), ok = rc == 0 && N[0] == 2 && N[1] == B && N[2] == llabs(A2);
    for (int s = 1; s <= 7 && ok; s++) ok = ehr_count(2, V, 1, s, 0) * 2 == 2 + B * s + llabs(A2) * s * s;
    ok2 += ok;
  }
  /* 2. 3D lattice tetrahedra: closed-form N from det, facet gcds, L(1); counts by facet normals */
  int n3 = 0, ok3 = 0, recip = 0, negc1 = 0;
  for (int t = 0; t < 70; t++) {
    int V[12];
    for (int i = 0; i < 12; i++) V[i] = ri(-2, 2);
    long long D = det3(V), gs;
    if (!D) continue;
    n3++;
    long long L1 = count3(V, 1, 0, &gs), M[4];
    M[3] = llabs(D); M[0] = 6;
    int ok = (gs % 2 == 0) && ehr_check(3, V, 1, 6, h, N) == 0;
    M[2] = 3 * gs / 2; M[1] = 6 * L1 - 6 - M[2] - M[3];
    for (int k = 0; k < 4; k++) ok = ok && M[k] == N[k];
    for (int s = 1; s <= 7 && ok; s++) {
      long long poly = M[0] + M[1] * s + M[2] * s * s + M[3] * s * s * s, polyneg = M[0] - M[1] * s + M[2] * s * s - M[3] * s * s * s;
      ok = count3(V, s, 0, &gs) * 6 == poly;
      long long in = count3(V, s, 1, &gs);
      if (ok && in * 6 == -polyneg) recip++; else ok = 0;
    }
    ok = ok && h[3] == count3(V, 1, 1, &gs) && h[0] + h[1] + h[2] + h[3] == llabs(D) && h[0] >= 0 && h[1] >= 0 && h[2] >= 0 && h[3] >= 0;
    negc1 += N[1] < 0;
    ok3 += ok;
  }
  /* 3. Reeve tetrahedra: 4 lattice points, no interior, volume r/6; c1 = (12 - r)/6 */
  int reeve_ok = 0;
  for (int r = 1; r <= 24; r++) {
    int V[12] = {0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, r};
    long long gs;
    reeve_ok += ehr_check(3, V, 1, 6, h, N) == 0 && N[1] == 12 - r && count3(V, 1, 0, &gs) == 4 && count3(V, 1, 1, &gs) == 0 &&
                h[0] == 1 && h[1] == 0 && h[2] == r - 1 && h[3] == 0;
  }
  /* 4. unimodular invariance: h* is unchanged by SL3(Z) shears and lattice translations */
  int uni = 0, uni_ok = 0;
  for (int t = 0; t < 40; t++) {
    int V[12], W[12];
    ehr_i h2[5], N2[5];
    for (int i = 0; i < 12; i++) V[i] = ri(-2, 2);
    if (!det3(V) || ehr_check(3, V, 1, 6, h, N)) continue;
    memcpy(W, V, sizeof W);
    for (int s = 0; s < 3; s++) {
      int a = ri(0, 2), b = (a + ri(1, 2)) % 3, k = ri(-2, 2), tr = ri(-3, 3);
      for (int i = 0; i < 4; i++) W[i * 3 + a] += k * W[i * 3 + b];
      for (int i = 0; i < 4; i++) W[i * 3 + b] += tr;
    }
    uni++;
    uni_ok += ehr_check(3, W, 1, 6, h2, N2) == 0 && !memcmp(h, h2, sizeof(ehr_i) * 4) && !memcmp(N, N2, sizeof(ehr_i) * 4);
  }
  /* 5. 4D simplices: internal two-way h*, predictions, reciprocity; |det| by Laplace here */
  int n4 = 0, ok4 = 0;
  for (int t = 0; t < 12; t++) {
    int V[20];
    long long M[16];
    for (int i = 0; i < 20; i++) V[i] = ri(-1, 1) + (i / 4 == (i % 4) + 1 ? 1 : 0);
    for (int r = 0; r < 4; r++) for (int c = 0; c < 4; c++) M[r * 4 + c] = V[(c + 1) * 4 + r] - V[r];
    long long det = 0;
    for (int j = 0; j < 4; j++) {
      int idx[3], q = 0;
      for (int c = 0; c < 4; c++) if (c != j) idx[q++] = c;
      long long m3 = M[4 + idx[0]] * (M[8 + idx[1]] * M[12 + idx[2]] - M[8 + idx[2]] * M[12 + idx[1]]) -
                     M[4 + idx[1]] * (M[8 + idx[0]] * M[12 + idx[2]] - M[8 + idx[2]] * M[12 + idx[0]]) +
                     M[4 + idx[2]] * (M[8 + idx[0]] * M[12 + idx[1]] - M[8 + idx[1]] * M[12 + idx[0]]);
      det += ((j & 1) ? -1 : 1) * M[j] * m3;
    }
    if (!det) continue;
    n4++;
    ok4 += ehr_check(4, V, 1, 6, h, N) == 0 && h[0] + h[1] + h[2] + h[3] + h[4] == llabs(det) && N[4] == llabs(det) && N[0] == 24;
  }
  /* 5b. closed form in 4D (Carbon's sharpening): k * standard simplex, L(t) = C(kt+4, 4),
   * interior C(kt-1, 4), normalized volume k^4 */
  int cf4 = 0, cf4_ok = 0;
  for (int k = 1; k <= 3; k++) {
    int V[20] = {0};
    for (int i = 0; i < 4; i++) V[(i + 1) * 4 + i] = k;
    int ok = ehr_check(4, V, 1, 6, h, N) == 0 && h[0] + h[1] + h[2] + h[3] + h[4] == (ehr_i)k * k * k * k;
    for (int s = 1; s <= 4 && ok; s++) {
      long long a = k * s + 4, b = k * s - 1;
      ok = ehr_count(4, V, 1, s, 0) == a * (a - 1) * (a - 2) * (a - 3) / 24 && ehr_count(4, V, 1, s, 1) == (b >= 4 ? b * (b - 1) * (b - 2) * (b - 3) / 24 : 0);
    }
    cf4++; cf4_ok += ok;
  }
  if (cf4_ok != cf4) bad |= 16;

  /* 6. corruption A: rational vertices. rc == -3 exactly when counts here are not a polynomial */
  int rat = 0, rat_quasi = 0, rat_agree = 0;
  for (int t = 0; t < 40; t++) {
    int V[6], Dn = 2 + t % 2;
    for (int i = 0; i < 6; i++) V[i] = ri(-5, 5);
    long long A2 = (long long)(V[2] - V[0]) * (V[5] - V[1]) - (long long)(V[4] - V[0]) * (V[3] - V[1]);
    if (!A2) continue;
    rat++;
    long long L[9];
    for (int s = 0; s <= 8; s++) L[s] = ehr_count(2, V, Dn, s, 0);
    int poly = 1; /* third finite difference of a quadratic vanishes */
    for (int s = 0; s + 3 <= 8; s++) poly &= L[s + 3] - 3 * L[s + 2] + 3 * L[s + 1] - L[s] == 0;
    int rc = ehr_check(2, V, Dn, 8, h, N);
    rat_quasi += !poly;
    rat_agree += poly ? rc == 0 : rc == -3;
  }
  /* corruption B: forged h*-vectors (one unit moved between neighbours) mispredict counts */
  int fg = 0, fg_rej = 0;
  for (int t = 0; t < 30; t++) {
    int V[12];
    long long gs;
    for (int i = 0; i < 12; i++) V[i] = ri(-2, 2);
    if (!det3(V) || ehr_check(3, V, 1, 6, h, N)) continue;
    int k = ri(0, 2);
    h[k]--; h[k + 1]++;
    fg++;
    int rej = 0;
    for (int s = 1; s <= 4; s++) rej |= ehr_eval(3, h, s) != count3(V, s, 0, &gs);
    fg_rej += rej;
  }
  if (ok2 != n2 || ok3 != n3 || reeve_ok != 24 || uni_ok != uni || ok4 != n4 || rat_agree != rat || rat_quasi < 10 || fg_rej != fg) bad |= 2;
  /* 7. port: default is Reeve r = 13, whose linear coefficient is negative */
  double y1[20], y2[20], xw[3] = {NAN, 1e9, -INFINITY};
  int k1 = ehr_port(NULL, 0, y1, 20), k2 = ehr_port(NULL, 0, y2, 20);
  if (k1 != 16 || k2 != 16 || memcmp(y1, y2, sizeof(double) * 16) || y1[0] != 13 || y1[6] != -1 || y1[15] != 1) bad |= 4;
  if (ehr_port(xw, 3, y1, 20) != 16 || ehr_port(xw, 3, NULL, 1) != -1) bad |= 8;

  printf("ch09-ehrhart-reciprocity-lattice-simplices: pick2d=%d/%d tetra3d=%d/%d reciprocity=%d negative_c1=%d reeve=%d/24 "
         "unimodular=%d/%d simplex4d=%d/%d closed4d=%d/%d rational_quasi=%d(agree %d/%d) forged_hstar_rejected=%d/%d %s\n",
         ok2, n2, ok3, n3, recip, negc1, reeve_ok, uni_ok, uni, ok4, n4, cf4_ok, cf4, rat_quasi, rat_agree, rat, fg_rej, fg, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
