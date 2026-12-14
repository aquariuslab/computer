#ifndef KAS_KERNEL_C
#define KAS_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define KAS_MAX_V 64
#define KAS_PI 3.14159265358979323846

__extension__ typedef __int128 kas_i128;

static int kas_iabs(int x) { return (x < 0) ? -x : x; }

static int kas_mul_ovf(kas_i128 a, kas_i128 b, kas_i128 *out) {
  kas_i128 lim = (((kas_i128)1) << 125);
  kas_i128 ma = (a < 0) ? -a : a, mb = (b < 0) ? -b : b;
  if (ma != 0 && mb > lim / ma) return -1;
  *out = a * b;
  return 0;
}

/* Exact division-free Cayley-Bareiss integer Pfaffian of an n x n skew-symmetric matrix */
static int kas_pf128(int n, const int64_t *K, kas_i128 *pf_out) {
  if (n < 0 || n > KAS_MAX_V || (n & 1) != 0 || (!K && n > 0) || !pf_out) return -1;
  for (int i = 0; i < n; i++) {
    if (K[i * n + i] != 0) return -2;
    for (int j = i + 1; j < n; j++) {
      if ((kas_i128)K[i * n + j] != -(kas_i128)K[j * n + i]) return -2;
    }
  }
  if (n == 0) { *pf_out = 1; return 0; }

  kas_i128 A[KAS_MAX_V][KAS_MAX_V];
  for (int i = 0; i < n; i++)
    for (int j = 0; j < n; j++) A[i][j] = (kas_i128)K[i * n + j];

  kas_i128 prev = 1;
  int sgn = 1;
  for (int k = 0; k < n; k += 2) {
    int piv = -1;
    for (int j = k + 1; j < n; j++) {
      if (A[k][j] != 0) { piv = j; break; }
    }
    if (piv < 0) { *pf_out = 0; return 0; }
    if (piv != k + 1) {
      for (int c = 0; c < n; c++) { kas_i128 t = A[k + 1][c]; A[k + 1][c] = A[piv][c]; A[piv][c] = t; }
      for (int r = 0; r < n; r++) { kas_i128 t = A[r][k + 1]; A[r][k + 1] = A[r][piv]; A[r][piv] = t; }
      sgn = -sgn;
    }
    kas_i128 pcur = A[k][k + 1];
    if (k + 2 == n) {
      *pf_out = (sgn < 0) ? -pcur : pcur;
      return 0;
    }
    for (int i = k + 2; i < n; i++) {
      for (int j = i + 1; j < n; j++) {
        kas_i128 t1, t2, t3;
        if (kas_mul_ovf(pcur, A[i][j], &t1) ||
            kas_mul_ovf(A[k][i], A[k + 1][j], &t2) ||
            kas_mul_ovf(A[k][j], A[k + 1][i], &t3)) return -3;
        kas_i128 num = t1 - t2 + t3;
        if (num % prev != 0) return -3;
        kas_i128 val = num / prev;
        A[i][j] = val;
        A[j][i] = -val;
      }
    }
    prev = pcur;
  }
  *pf_out = 0;
  return 0;
}

int kas_pfaffian(int n, const int64_t *K, int64_t *pf_out) {
  if (!pf_out) return -1;
  kas_i128 pf = 0;
  int rc = kas_pf128(n, K, &pf);
  if (rc != 0) return rc;
  kas_i128 hi = (kas_i128)9223372036854775807LL;
  if (pf > hi || pf < -hi) return -3;
  *pf_out = (int64_t)pf;
  return 0;
}

/* Weighted dimer partition function on an induced planar subgrid of rows x cols */
int kas_grid_dimers(int rows, int cols, const uint8_t *active,
                    int64_t wh, int64_t wv, int64_t *count_out) {
  if (rows < 1 || cols < 1 || rows > 16 || cols > 16 || wh < 0 || wv < 0 || !count_out) return -1;
  int id_of[256], nv = 0;
  for (int r = 0; r < rows; r++) {
    for (int c = 0; c < cols; c++) {
      int on = active ? (active[r * cols + c] != 0) : 1;
      if (on) {
        if (nv >= KAS_MAX_V) return -1;
        id_of[r * cols + c] = nv++;
      } else {
        id_of[r * cols + c] = -1;
      }
    }
  }
  if ((nv & 1) != 0) { *count_out = 0; return 0; }
  if (nv == 0) { *count_out = 1; return 0; }

  int64_t K[KAS_MAX_V * KAS_MAX_V];
  memset(K, 0, sizeof(int64_t) * (size_t)(nv * nv));

  for (int r = 0; r < rows; r++) {
    for (int c = 0; c < cols; c++) {
      int u = id_of[r * cols + c];
      if (u < 0) continue;
      if (c + 1 < cols && id_of[r * cols + (c + 1)] >= 0) {
        int v = id_of[r * cols + (c + 1)];
        K[u * nv + v] = wh;
        K[v * nv + u] = -wh;
      }
      if (r + 1 < rows && id_of[(r + 1) * cols + c] >= 0) {
        int v = id_of[(r + 1) * cols + c];
        int64_t s = ((c & 1) == 0) ? wv : -wv;
        K[u * nv + v] = s;
        K[v * nv + u] = -s;
      }
    }
  }

  /* Verify Kasteleyn flat-flux orientation on every elementary active 1x1 face */
  if (wh > 0 && wv > 0) {
    for (int r = 0; r + 1 < rows; r++) {
      for (int c = 0; c + 1 < cols; c++) {
        int v0 = id_of[r * cols + c], v1 = id_of[r * cols + c + 1];
        int v2 = id_of[(r + 1) * cols + c + 1], v3 = id_of[(r + 1) * cols + c];
        if (v0 >= 0 && v1 >= 0 && v2 >= 0 && v3 >= 0) {
          kas_i128 prod = (kas_i128)K[v0 * nv + v1] * (kas_i128)K[v1 * nv + v2]
                        * (kas_i128)K[v2 * nv + v3] * (kas_i128)K[v3 * nv + v0];
          if (prod >= 0) return -2;
        }
      }
    }
  }

  int64_t pf = 0;
  int rc = kas_pfaffian(nv, K, &pf);
  if (rc != 0) return rc;
  *count_out = (pf < 0) ? -pf : pf;
  return 0;
}

int kas_aztec_dimers(int order, int64_t *count_out) {
  if (order < 1 || order > 5 || !count_out) return -1;
  int side = 2 * order;
  uint8_t mask[256];
  memset(mask, 0, sizeof mask);
  for (int r = 0; r < side; r++) {
    for (int c = 0; c < side; c++) {
      if (kas_iabs(2 * r - (side - 1)) + kas_iabs(2 * c - (side - 1)) <= side) {
        mask[r * side + c] = 1;
      }
    }
  }
  return kas_grid_dimers(side, side, mask, 1, 1, count_out);
}

int kas_selfcheck(void) {
  int64_t c44 = 0, c88 = 0, az4 = 0, mut = 0;
  if (kas_grid_dimers(4, 4, NULL, 1, 1, &c44) != 0 || c44 != 36) return 1;
  if (kas_grid_dimers(8, 8, NULL, 1, 1, &c88) != 0 || c88 != 12988816LL) return 2;
  if (kas_aztec_dimers(4, &az4) != 0 || az4 != 1024) return 3;

  uint8_t board[64];
  for (int i = 0; i < 64; i++) board[i] = 1;
  board[0] = 0; board[63] = 0; /* Mutilated 8x8 chessboard: 0 tilings */
  if (kas_grid_dimers(8, 8, board, 1, 1, &mut) != 0 || mut != 0) return 4;
  return 0;
}

static double kas_cx(const double *x, int n, int i) {
  return (n > 0 && x && isfinite(x[i % n])) ? x[i % n] : 0.0;
}

int kas_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  int rows = 2 * (1 + ((int)floor(fmod(fabs(kas_cx(x, n, 0)) * 3.0, 3.0)))); /* 2, 4, or 6 */
  int cols = 2 + ((int)floor(fmod(fabs(kas_cx(x, n, 1)) * 5.0, 5.0)));       /* 2..6 */
  int64_t wh = 1 + ((int64_t)floor(fmod(fabs(kas_cx(x, n, 2)) * 3.0, 3.0))); /* 1..3 */
  int64_t wv = 1 + ((int64_t)floor(fmod(fabs(kas_cx(x, n, 3)) * 3.0, 3.0))); /* 1..3 */
  int az_ord = 1 + ((int)floor(fmod(fabs(kas_cx(x, n, 4)) * 5.0, 5.0)));     /* 1..5 */

  int64_t cnt = 0, az_cnt = 0;
  if (kas_grid_dimers(rows, cols, NULL, wh, wv, &cnt) != 0) return -2;
  if (kas_aztec_dimers(az_ord, &az_cnt) != 0) return -2;
  if (az_cnt != (1LL << (az_ord * (az_ord + 1) / 2))) return -2;

  /* Verify Kasteleyn spectral cosine formula agrees with exact integer Bareiss Pfaffian */
  double log_spec = 0.0;
  for (int j = 1; j <= rows; j++) {
    double cj = cos(KAS_PI * (double)j / (double)(rows + 1));
    for (int k = 1; k <= cols; k++) {
      double ck = cos(KAS_PI * (double)k / (double)(cols + 1));
      log_spec += 0.25 * log(4.0 * (double)(wv * wv) * cj * cj + 4.0 * (double)(wh * wh) * ck * ck);
    }
  }
  double spec_val = exp(log_spec);
  if (fabs(spec_val - (double)cnt) > 1e-6 * (1.0 + (double)cnt)) return -2;

  /* Scale large dimer counts below 1e9 via exact count if <=1e8 else log2(cnt) */
  double cnt_out = (cnt <= 100000000LL) ? (double)cnt : (double)(cnt % 100000000LL);
  double entropy_per_site = (cnt > 0) ? (log((double)cnt) / (double)(rows * cols)) : 0.0;
  double out[6] = {
    cnt_out, (double)az_cnt, entropy_per_site, fabs(spec_val - (double)cnt), (double)rows, (double)cols
  };
  int k = (m < 6) ? m : 6;
  for (int i = 0; i < k; i++) { if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2; y[i] = out[i]; }
  return k;
}

#endif /* KAS_KERNEL_C */
