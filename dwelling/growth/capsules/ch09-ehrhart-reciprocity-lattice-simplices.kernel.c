/* ch09 ehr: Ehrhart polynomials of lattice simplices. L(t) = #(tP n Z^d) is a polynomial of
 * degree d whose h*-vector is computed two independent ways that must agree:
 *   from dilation counts: sum_k h*_k z^k = (1 - z)^(d+1) sum_t L(t) z^t     (t = 0..d)
 *   from the cone:        h*_k = # lattice points at height k in the half-open fundamental
 *                         parallelepiped of the vectors (v_i, 1).
 * Then L(t) = sum_k h*_k C(t+d-k, d) predicts every larger dilation, sum h* = |det| = d! vol,
 * h*_d = interior points of P, h* >= 0 (Stanley), and L_int(t) = (-1)^d L(-t) (Macdonald).
 * Vertices with denominator D > 1 give quasi-polynomials and are rejected. */
#ifndef EHR_KERNEL_C
#define EHR_KERNEL_C
#include <math.h>
#include <string.h>

#define EHR_DMAX 4
typedef long long ehr_i;

static ehr_i ehr_det(int n, const ehr_i *A) {
  ehr_i M[(EHR_DMAX + 1) * (EHR_DMAX + 1)], prev = 1, sign = 1;
  memcpy(M, A, sizeof(ehr_i) * (size_t)(n * n));
  for (int k = 0; k < n - 1; k++) {
    if (!M[k * n + k]) {
      int p = k + 1;
      while (p < n && !M[p * n + k]) p++;
      if (p == n) return 0;
      for (int j = 0; j < n; j++) { ehr_i t = M[k * n + j]; M[k * n + j] = M[p * n + j]; M[p * n + j] = t; }
      sign = -sign;
    }
    for (int i = k + 1; i < n; i++)
      for (int j = k + 1; j < n; j++) M[i * n + j] = (M[i * n + j] * M[k * n + k] - M[i * n + k] * M[k * n + j]) / prev;
    prev = M[k * n + k];
  }
  return sign * M[n * n - 1];
}

/* adjugate of an n x n integer matrix by cofactors; returns det */
static ehr_i ehr_adj(int n, const ehr_i *A, ehr_i *adj) {
  ehr_i S[EHR_DMAX * EHR_DMAX];
  for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++) {
      int q = 0;
      for (int r = 0; r < n; r++) for (int c = 0; c < n; c++) if (r != i && c != j) S[q++] = A[r * n + c];
      adj[j * n + i] = ((i + j) & 1 ? -1 : 1) * (n > 1 ? ehr_det(n - 1, S) : 1);
    }
  return ehr_det(n, A);
}

/* # points of t(P) in Z^d, P = conv(V_i / D), V is (d+1) x d; interior = strict */
ehr_i ehr_count(int d, const int *V, int D, int t, int interior) {
  ehr_i M[EHR_DMAX * EHR_DMAX], adj[EHR_DMAX * EHR_DMAX], det, cnt = 0;
  int lo[EHR_DMAX], hi[EHR_DMAX], x[EHR_DMAX];
  if (d < 1 || d > EHR_DMAX || D < 1 || t < 0) return -1;
  for (int r = 0; r < d; r++) for (int c = 0; c < d; c++) M[r * d + c] = V[(c + 1) * d + r] - V[r];
  det = ehr_adj(d, M, adj);
  if (!det) return -1;
  ehr_i s = det > 0 ? 1 : -1, ad = det * s;
  for (int c = 0; c < d; c++) {
    int mn = V[c], mx = V[c];
    for (int i = 1; i <= d; i++) { if (V[i * d + c] < mn) mn = V[i * d + c]; if (V[i * d + c] > mx) mx = V[i * d + c]; }
    lo[c] = (int)floor((double)t * mn / D) - 1; hi[c] = (int)ceil((double)t * mx / D) + 1;
    x[c] = lo[c];
  }
  for (;;) {
    ehr_i sum = 0, y[EHR_DMAX];
    int ok = 1;
    for (int c = 0; c < d; c++) y[c] = (ehr_i)D * x[c] - (ehr_i)t * V[c];
    for (int r = 0; r < d && ok; r++) {
      ehr_i l = 0;
      for (int c = 0; c < d; c++) l += adj[r * d + c] * y[c];
      l *= s;
      ok = interior ? l > 0 : l >= 0;
      sum += l;
    }
    if (ok && (interior ? sum < (ehr_i)t * ad : sum <= (ehr_i)t * ad)) cnt++;
    int c = 0;
    while (c < d && ++x[c] > hi[c]) { x[c] = lo[c]; c++; }
    if (c == d) break;
  }
  return cnt;
}

/* h* from the half-open fundamental parallelepiped of (V_i, 1) (lattice vertices only) */
int ehr_hstar_box(int d, const int *V, ehr_i *h) {
  int n = d + 1, lo[EHR_DMAX + 1], hi[EHR_DMAX + 1], y[EHR_DMAX + 1];
  ehr_i W[(EHR_DMAX + 1) * (EHR_DMAX + 1)], adj[(EHR_DMAX + 1) * (EHR_DMAX + 1)];
  if (d < 1 || d > EHR_DMAX || !h) return -1;
  for (int r = 0; r < n; r++) for (int c = 0; c < n; c++) W[r * n + c] = r < d ? V[c * d + r] : 1;
  ehr_i det = ehr_adj(n, W, adj), s = det > 0 ? 1 : -1;
  if (!det) return -1;
  for (int r = 0; r < n; r++) {
    lo[r] = hi[r] = 0;
    for (int c = 0; c < n; c++) { if (W[r * n + c] < 0) lo[r] += (int)W[r * n + c]; else hi[r] += (int)W[r * n + c]; }
    y[r] = lo[r];
  }
  for (int k = 0; k <= d; k++) h[k] = 0;
  for (;;) {
    int ok = 1;
    for (int r = 0; r < n && ok; r++) {
      ehr_i l = 0;
      for (int c = 0; c < n; c++) l += adj[r * n + c] * y[c];
      l *= s;
      ok = l >= 0 && l < det * s;
    }
    if (ok) h[y[d]]++;
    int c = 0;
    while (c < n && ++y[c] > hi[c]) { y[c] = lo[c]; c++; }
    if (c == n) break;
  }
  return 0;
}

/* generalized binomial C(a, d) for any integer a */
static ehr_i ehr_binom(ehr_i a, int d) {
  ehr_i num = 1, den = 1;
  for (int j = 0; j < d; j++) { num *= a - j; den *= j + 1; }
  return num / den;
}

ehr_i ehr_eval(int d, const ehr_i *h, ehr_i t) {
  ehr_i s = 0;
  for (int k = 0; k <= d; k++) s += h[k] * ehr_binom(t + d - k, d);
  return s;
}

/* Full law. h (d+1) gets h*, N (d+1) gets d! times the monomial coefficients of L.
 * 0 ok, -1 degenerate/args, -3 not a polynomial (quasi-polynomial), -4 the two h* disagree,
 * -5 sum h* != |det|, -6 h* < 0, -7 h*_d != interior points, -8 reciprocity fails */
int ehr_check(int d, const int *V, int D, int T, ehr_i *h, ehr_i *N) {
  ehr_i L[16], hb[EHR_DMAX + 1], M[EHR_DMAX * EHR_DMAX];
  if (d < 1 || d > EHR_DMAX || T < d + 1 || T > 15 || !h || !N) return -1;
  for (int t = 0; t <= T; t++) if ((L[t] = ehr_count(d, V, D, t, 0)) < 0) return -1;
  for (int k = 0; k <= d; k++) {
    h[k] = 0;
    for (int j = 0; j <= k; j++) h[k] += ((j & 1) ? -1 : 1) * ehr_binom(d + 1, j) * L[k - j];
  }
  for (int t = d + 1; t <= T; t++) if (ehr_eval(d, h, t) != L[t]) return -3;
  for (int k = 0; k <= d; k++) N[k] = 0;
  for (int k = 0; k <= d; k++) {
    ehr_i poly[EHR_DMAX + 1] = {1};
    for (int j = 0; j < d; j++) {
      ehr_i a = d - k - j;
      for (int i = j + 1; i >= 0; i--) poly[i] = (i ? poly[i - 1] : 0) + a * poly[i];
    }
    for (int i = 0; i <= d; i++) N[i] += h[k] * poly[i];
  }
  if (D != 1) return 0;
  if (ehr_hstar_box(d, V, hb)) return -1;
  for (int r = 0; r < d; r++) for (int c = 0; c < d; c++) M[r * d + c] = V[(c + 1) * d + r] - V[r];
  ehr_i det = ehr_det(d, M), sum = 0;
  for (int k = 0; k <= d; k++) { if (hb[k] != h[k]) return -4; if (h[k] < 0) return -6; sum += h[k]; }
  if (sum != (det < 0 ? -det : det)) return -5;
  if (h[d] != ehr_count(d, V, 1, 1, 1)) return -7;
  for (int t = 1; t <= T; t++) if (ehr_count(d, V, 1, t, 1) != ((d & 1) ? -1 : 1) * ehr_eval(d, h, -t)) return -8;
  return 0;
}

int ehr_selfcheck(void) {
  ehr_i h[EHR_DMAX + 1], N[EHR_DMAX + 1];
  const int reeve[12] = {0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 13};
  if (ehr_check(3, reeve, 1, 5, h, N) || h[0] != 1 || h[1] != 0 || h[2] != 12 || h[3] != 0) return 1;
  if (N[0] != 6 || N[1] != -1 || N[2] != 6 || N[3] != 13) return 2;   /* c1 = -1/6 < 0 */
  const int std4[20] = {0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
  if (ehr_check(4, std4, 1, 5, h, N) || h[0] != 1 || h[1] || h[2] || h[3] || h[4]) return 3;
  const int half[6] = {0, 0, 1, 0, 0, 2};   /* (0,0), (1/2,0), (0,1) with D = 2 */
  return ehr_check(2, half, 2, 6, h, N) == -3 ? 0 : 4;
}

/* x0..x11 -> four vertices in {-2..2}^3 (made non-degenerate deterministically); n == 0 is
 * the Reeve tetrahedron r = 13. y (16 values) = [|det|, h*0..h*3, N0..N3 (= 6 c_i), L(1..3), Lint(1..3),
 * c1 < 0] */
int ehr_port(const double *x, int n, double *y, int m) {
  int V[12] = {0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 13};
  ehr_i h[4], N[4], M[9], out[17];
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  if (n > 0) {
    for (int i = 0; i < 12; i++) {
      double v = (i < n && isfinite(x[i])) ? x[i] : 0.37 * i;
      V[i] = (int)lround(2.0 * tanh(v));
    }
    for (int bump = 0;; bump++) {   /* walk entries of all three edge vertices until det != 0 */
      for (int r = 0; r < 3; r++) for (int c = 0; c < 3; c++) M[r * 3 + c] = V[(c + 1) * 3 + r] - V[r];
      if (ehr_det(3, M)) break;
      if (bump == 64) { const int rv[12] = {0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 13}; memcpy(V, rv, sizeof V); break; }
      V[3 + 3 * (bump % 3) + (bump / 3) % 3] += 1;
    }
  }
  if (ehr_check(3, V, 1, 6, h, N)) return -2;
  for (int r = 0; r < 3; r++) for (int c = 0; c < 3; c++) M[r * 3 + c] = V[(c + 1) * 3 + r] - V[r];
  ehr_i det = ehr_det(3, M);
  int K = 0;
  out[K++] = det < 0 ? -det : det;
  for (int k = 0; k < 4; k++) out[K++] = h[k];
  for (int k = 0; k < 4; k++) out[K++] = N[k];
  for (int t = 1; t <= 3; t++) out[K++] = ehr_count(3, V, 1, t, 0);
  for (int t = 1; t <= 3; t++) out[K++] = ehr_count(3, V, 1, t, 1);
  out[K++] = N[1] < 0;
  if (m > K) m = K;
  for (int i = 0; i < m; i++) y[i] = (double)out[i];
  return m;
}
#endif
