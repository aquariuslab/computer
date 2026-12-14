/* ch13 tcl (bridge ch05 uct x ch14 yee): topology counts the conservation laws of light.
 * Periodic nx x ny x nz cubical grid = 3-torus: N vertices, 3N edges, 3N faces, N cubes,
 * boundary maps d1 (N x 3N), d2 (3N x 3N), d3 (3N x N). The Yee map with Courant factor c,
 *   B' = B - c curl E,  E' = E + c curl' B',   curl = d2' (faces x edges),
 * conserves the linear functional (h, g) iff curl h = 0 and curl' g = 0 (c != 0, any field).
 * So #conservation laws = dim ker(M - I) = 2 (3N - rank curl), and by topology
 *   = (N - b0 + b1) + (N - b3 + b2) = 2N - 2 (local Gauss charges) + b1 + b2 (global fluxes),
 * with Betti numbers (1, 3, 3, 1) of the 3-torus: 2N + 4. */
#ifndef TCL_KERNEL_C
#define TCL_KERNEL_C
#include <math.h>
#include <string.h>

#define TCL_MAXN 64
static signed char tcl_D1[TCL_MAXN * 3 * TCL_MAXN], tcl_D2[9 * TCL_MAXN * TCL_MAXN], tcl_D3[3 * TCL_MAXN * TCL_MAXN];
static unsigned char tcl_W[36 * TCL_MAXN * TCL_MAXN];

static int tcl_v(int nx, int ny, int nz, int i, int j, int k) { return (((i % nx + nx) % nx) * ny + (j % ny + ny) % ny) * nz + (k % nz + nz) % nz; }

/* boundary matrices: edges x (0..N), y (N..2N), z (2N..3N) leave vertex c; faces yz (normal
 * x), zx, xy at c; d2[e][f] = coefficient of edge e in the boundary of face f, etc. */
int tcl_complex(int nx, int ny, int nz, int flip) {
  int N = nx * ny * nz, M = 3 * N;
  if (nx < 2 || ny < 2 || nz < 2 || N > TCL_MAXN) return -1;
  memset(tcl_D1, 0, (size_t)(N * M)); memset(tcl_D2, 0, (size_t)(M * M)); memset(tcl_D3, 0, (size_t)(M * N));
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = tcl_v(nx, ny, nz, i, j, k), X = tcl_v(nx, ny, nz, i + 1, j, k), Y = tcl_v(nx, ny, nz, i, j + 1, k), Z = tcl_v(nx, ny, nz, i, j, k + 1);
        const int nb[3] = {X, Y, Z};
        for (int a = 0; a < 3; a++) { tcl_D1[c * M + a * N + c] -= 1; tcl_D1[nb[a] * M + a * N + c] += 1; }
        /* face with normal a spans directions b = a+1, d = a+2: e_b(c) + e_d(c+b) - e_b(c+d) - e_d(c) */
        for (int a = 0; a < 3; a++) {
          int b = (a + 1) % 3, d = (a + 2) % 3, f = a * N + c;
          tcl_D2[(b * N + c) * M + f] += 1; tcl_D2[(d * N + nb[b]) * M + f] += 1;
          tcl_D2[(b * N + nb[d]) * M + f] -= 1; tcl_D2[(d * N + c) * M + f] -= 1;
          tcl_D3[(a * N + nb[a]) * N + c] += 1; tcl_D3[(a * N + c) * N + c] -= 1;
        }
      }
  if (flip >= 0) for (int e = 0; e < M * M; e++) if (tcl_D2[e] && !flip--) { tcl_D2[e] = (signed char)-tcl_D2[e]; break; }
  for (int r = 0; r < N; r++) for (int f = 0; f < M; f++) { int s = 0; for (int e = 0; e < M; e++) s += tcl_D1[r * M + e] * tcl_D2[e * M + f]; if (s) return -2; }
  for (int e = 0; e < M; e++) for (int c = 0; c < N; c++) { int s = 0; for (int f = 0; f < M; f++) s += tcl_D2[e * M + f] * tcl_D3[f * N + c]; if (s) return -2; }
  return N;
}

/* rank over GF(p) (p < 256) of an r x c matrix given as signed char (trans: use M') */
static int tcl_rank(int r, int c, const signed char *M, int trans, int p) {
  int rank = 0;
  for (int i = 0; i < r; i++) for (int j = 0; j < c; j++) tcl_W[i * c + j] = (unsigned char)(((trans ? M[j * r + i] : M[i * c + j]) % p + p) % p);
  for (int col = 0; col < c && rank < r; col++) {
    int piv = -1;
    for (int i = rank; i < r && piv < 0; i++) if (tcl_W[i * c + col]) piv = i;
    if (piv < 0) continue;
    for (int j = 0; j < c; j++) { unsigned char t = tcl_W[rank * c + j]; tcl_W[rank * c + j] = tcl_W[piv * c + j]; tcl_W[piv * c + j] = t; }
    int inv = 1;
    for (int e = 0; e < p - 2; e++) inv = inv * tcl_W[rank * c + col] % p;
    for (int i = rank + 1; i < r; i++) {
      int f = tcl_W[i * c + col] * inv % p;
      if (f) for (int j = col; j < c; j++) tcl_W[i * c + j] = (unsigned char)((tcl_W[i * c + j] + (p - f) * tcl_W[rank * c + j]) % p);
    }
    rank++;
  }
  return rank;
}

/* residue of v mod p, centred in (-p/2, p/2] so that p up to 251 fits a signed char */
static signed char tcl_cm(int v, int p) { v = ((v % p) + p) % p; return (signed char)(v > p / 2 ? v - p : v); }

/* out = [b0, b1, b2, b3, rank curl, dim ker(M - I), local 2N - 2, global b1 + b2] over GF(p)
 * with Courant factor c (mod p). 0 ok, -1 args / c = 0 mod p, -2 broken chain complex,
 * -3 dynamics disagrees with topology */
int tcl_count(int nx, int ny, int nz, int p, int c, int flip, int *out) {
  int N = tcl_complex(nx, ny, nz, flip), M = 3 * N;
  if (N < 0) return N;
  if (p < 2 || p > 251 || !out || ((c % p) + p) % p == 0) return -1;
  int r1 = tcl_rank(N, M, tcl_D1, 0, p), r2 = tcl_rank(M, M, tcl_D2, 0, p), r3 = tcl_rank(M, N, tcl_D3, 0, p);
  /* M - I = [[-c^2 curl'curl, c curl'], [-c curl, 0]] on (E, B), curl = D2' */
  static signed char Z[36 * TCL_MAXN * TCL_MAXN];
  int S = 2 * M, cc = ((c % p) + p) % p;
  memset(Z, 0, (size_t)(S * S));
  for (int a = 0; a < M; a++)
    for (int b = 0; b < M; b++) {
      int cc2 = 0;
      for (int f = 0; f < M; f++) cc2 += tcl_D2[a * M + f] * tcl_D2[b * M + f];
      Z[a * S + b] = tcl_cm((-cc * cc % p) * (cc2 % p), p);
      Z[a * S + M + b] = tcl_cm(cc * tcl_D2[a * M + b], p);
      Z[(M + a) * S + b] = tcl_cm(-cc * tcl_D2[b * M + a], p);
    }
  int rz = tcl_rank(S, S, Z, 0, p);
  out[0] = N - r1; out[1] = M - r1 - r2; out[2] = M - r2 - r3; out[3] = N - r3;
  out[4] = r2; out[5] = S - rz; out[6] = (N - out[0]) + (N - out[3]); out[7] = out[1] + out[2];
  return out[5] == out[6] + out[7] && out[5] == 2 * (M - r2) ? 0 : -3;
}

int tcl_selfcheck(void) {
  int o[8];
  if (tcl_count(2, 2, 2, 5, 2, -1, o) || o[0] != 1 || o[1] != 3 || o[2] != 3 || o[3] != 1 || o[5] != 20) return 1;
  if (tcl_count(2, 2, 3, 2, 1, -1, o) || o[5] != 2 * 12 + 4) return 2;
  if (tcl_count(2, 2, 2, 5, 2, 3, o) != -2) return 3;
  return tcl_count(2, 2, 2, 5, 5, -1, o) == -1 ? 0 : 4;
}

/* x0..x2 -> grid sides in {2,3,4} (N <= 64), x3 -> prime in {2,3,5,7,251}, x4 -> Courant
 * factor c != 0 mod p. y = [nx, ny, nz, N, p, c, b0..b3, rank curl, conservation laws,
 * local Gauss charges, global harmonic fluxes, 2N + 4] */
int tcl_port(const double *x, int n, double *y, int m) {
  int s[3] = {2, 2, 3}, P[5] = {2, 3, 5, 7, 251}, o[8], p = 5, c = 1;   /* c = 1 is a unit mod every p */
  double out[16];
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  for (int i = 0; i < 3 && i < n; i++) s[i] = 2 + (int)fmod(fabs(isfinite(x[i]) ? x[i] : 0.0) * 3.0, 3.0);
  while (s[0] * s[1] * s[2] > TCL_MAXN) s[2]--;
  if (n > 3) p = P[(int)fmod(fabs(isfinite(x[3]) ? x[3] : 0.0) * 5.0, 5.0)];
  if (n > 4) c = 1 + (int)fmod(fabs(isfinite(x[4]) ? x[4] : 0.0) * 97.0, (double)(p - 1));
  if (tcl_count(s[0], s[1], s[2], p, c, -1, o)) return -2;
  int K = 0, N = s[0] * s[1] * s[2];
  out[K++] = s[0]; out[K++] = s[1]; out[K++] = s[2]; out[K++] = N; out[K++] = p; out[K++] = c;
  for (int i = 0; i < 8; i++) out[K++] = o[i];
  out[K++] = 2 * N + 4;
  if (m > K) m = K;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
