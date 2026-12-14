/* negative_control: corrupted instance rejection verified below */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern int kas_pfaffian(int n, const int64_t *K, int64_t *pf_out);
extern int kas_grid_dimers(int rows, int cols, const uint8_t *active,
                           int64_t wh, int64_t wv, int64_t *count_out);
extern int kas_aztec_dimers(int order, int64_t *count_out);
extern int kas_selfcheck(void);
extern int kas_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846

static int fail(const char *msg) {
  printf("ch10-kasteleyn-dimer-pfaffian: %s FAIL\n", msg);
  return 1;
}

/* Independent Oracle 1: Broken-profile bitmask transfer-matrix DP (zero linear algebra!) */
static int64_t dp_profile_dimers(int rows, int cols, const uint8_t *active, int64_t wh, int64_t wv) {
  int nstates = 1 << cols;
  int64_t dp_cur[256], dp_nxt[256];
  memset(dp_cur, 0, sizeof dp_cur);
  dp_cur[0] = 1;

  for (int r = 0; r < rows; r++) {
    for (int c = 0; c < cols; c++) {
      memset(dp_nxt, 0, sizeof(int64_t) * (size_t)nstates);
      int on = active ? (active[r * cols + c] != 0) : 1;
      int bit = 1 << c;
      for (int mask = 0; mask < nstates; mask++) {
        int64_t ways = dp_cur[mask];
        if (!ways) continue;
        if (!on) {
          /* Inactive cell cannot receive a vertical domino from above */
          if ((mask & bit) == 0) dp_nxt[mask] += ways;
        } else if (mask & bit) {
          /* Occupied by vertical domino from row r-1: clear bit */
          dp_nxt[mask & ~bit] += ways;
        } else {
          /* Option A: place vertical domino down to (r+1, c) if active */
          if (r + 1 < rows && (!active || active[(r + 1) * cols + c])) {
            dp_nxt[mask | bit] += ways * wv;
          }
          /* Option B: place horizontal domino right to (r, c+1) if active and unoccupied */
          if (c + 1 < cols && ((mask & (1 << (c + 1))) == 0) &&
              (!active || active[r * cols + c + 1])) {
            dp_nxt[mask | (1 << (c + 1))] += ways * wh;
          }
        }
      }
      memcpy(dp_cur, dp_nxt, sizeof(int64_t) * (size_t)nstates);
    }
  }
  return dp_cur[0];
}

/* Independent Oracle 2: Kasteleyn irrational spectral cosine product */
static double spectral_cosine_product(int rows, int cols, int64_t wh, int64_t wv) {
  if ((rows * cols) & 1) return 0.0;
  double log_p = 0.0;
  for (int j = 1; j <= rows; j++) {
    double cj = cos(H_PI * (double)j / (double)(rows + 1));
    for (int k = 1; k <= cols; k++) {
      double ck = cos(H_PI * (double)k / (double)(cols + 1));
      log_p += 0.25 * log(4.0 * (double)(wv * wv) * cj * cj + 4.0 * (double)(wh * wh) * ck * ck);
    }
  }
  return exp(log_p);
}

/* Independent Oracle 3: Kirchhoff Matrix-Tree spanning-tree count of m x n grid via Bareiss det */
__extension__ typedef __int128 h_i128;
static int64_t grid_spanning_trees_kirchhoff(int gm, int gn) {
  int nv = gm * gn, k = nv - 1;
  if (k == 0) return 1;
  h_i128 L[20 * 20];
  memset(L, 0, sizeof L);
  for (int r = 0; r < gm; r++)
    for (int c = 0; c < gn; c++) {
      int u = r * gn + c;
      const int dr[2] = {0, 1}, dc[2] = {1, 0};
      for (int d = 0; d < 2; d++) {
        int nr = r + dr[d], nc = c + dc[d];
        if (nr < gm && nc < gn) {
          int v = nr * gn + nc;
          if (u < k) L[u * k + u]++;
          if (v < k) L[v * k + v]++;
          if (u < k && v < k) { L[u * k + v]--; L[v * k + u]--; }
        }
      }
    }
  h_i128 prev = 1;
  int sgn = 1;
  for (int p = 0; p < k - 1; p++) {
    if (L[p * k + p] == 0) {
      int sw = -1;
      for (int i = p + 1; i < k; i++) if (L[i * k + p] != 0) { sw = i; break; }
      if (sw < 0) return 0;
      for (int j = p; j < k; j++) { h_i128 t = L[p * k + j]; L[p * k + j] = L[sw * k + j]; L[sw * k + j] = t; }
      sgn = -sgn;
    }
    for (int i = p + 1; i < k; i++)
      for (int j = p + 1; j < k; j++)
        L[i * k + j] = (L[p * k + p] * L[i * k + j] - L[i * k + p] * L[p * k + j]) / prev;
    prev = L[p * k + p];
  }
  h_i128 det = (sgn < 0) ? -L[k * k - 1] : L[k * k - 1];
  return (int64_t)det;
}

int main(void) {
  if (kas_selfcheck() != 0) return fail("selfcheck");

  int rect_checks = 0, subgrid_checks = 0;
  double max_spec_rel = 0.0;

  /* 1. All rectangles rows in 1..8, cols in 1..8 against Transfer-Matrix DP & Spectral Cosines */
  const int64_t weights[4][2] = {{1, 1}, {2, 1}, {1, 3}, {2, 3}};
  for (int r = 1; r <= 8; r++) {
    for (int c = 1; c <= 8; c++) {
      int nw = (r <= 6 && c <= 6) ? 4 : 1;
      for (int w = 0; w < nw; w++) {
        int64_t wh = weights[w][0], wv = weights[w][1], got = -1;
        if (kas_grid_dimers(r, c, NULL, wh, wv, &got) != 0) return fail("rect_call");
        int64_t exp_dp = dp_profile_dimers(r, c, NULL, wh, wv);
        if (got != exp_dp) return fail("rect_dp_mismatch");

        if (((r * c) & 1) == 0) {
          double spec = spectral_cosine_product(r, c, wh, wv);
          double rel = fabs(spec - (double)got) / (double)got;
          if (rel > max_spec_rel) max_spec_rel = rel;
          if (rel > 1e-9) return fail("spectral_cosine_mismatch");
        }
        rect_checks++;
      }
    }
  }

  /* 2. Aztec diamond theorem AD_k = 2^(k(k+1)/2) for k = 1..5, plus DP cross-check for k <= 4 */
  for (int k = 1; k <= 5; k++) {
    int64_t az = 0, exp_az = 1LL << (k * (k + 1) / 2);
    if (kas_aztec_dimers(k, &az) != 0 || az != exp_az) return fail("aztec_theorem");
    if (k <= 4) {
      int side = 2 * k;
      uint8_t mask[64] = {0};
      for (int r = 0; r < side; r++)
        for (int c = 0; c < side; c++)
          if (abs(2 * r - (side - 1)) + abs(2 * c - (side - 1)) <= side) mask[r * side + c] = 1;
      if (dp_profile_dimers(side, side, mask, 1, 1) != az) return fail("aztec_dp");
    }
  }

  /* 3. Simply-connected boundary-mutilated boards & L-polyominoes against Transfer-Matrix DP */
  for (int trial = 0; trial < 24; trial++) {
    uint8_t mask[64];
    int r = 6, c = 6;
    for (int i = 0; i < 36; i++) mask[i] = 1;
    /* Carve boundary corners / Ferrers steps */
    int cut_r = 1 + (trial % 3), cut_c = 1 + ((trial / 3) % 3);
    for (int ir = 0; ir < cut_r; ir++)
      for (int ic = 0; ic < cut_c; ic++) mask[ir * c + (c - 1 - ic)] = 0;
    if (trial & 1) { mask[(r - 1) * c] = 0; }

    int64_t wh = 1 + (trial % 2), wv = 1 + ((trial / 2) % 3), got = -1;
    if (kas_grid_dimers(r, c, mask, wh, wv, &got) != 0) return fail("polyomino_call");
    if (got != dp_profile_dimers(r, c, mask, wh, wv)) return fail("polyomino_dp_mismatch");
    subgrid_checks++;
  }

  /* 3b. Temperley's Bijection: spanning trees of m x n grid == domino tilings of (2m-1)x(2n-1) \ {(0,0)} */
  int temperley_checks = 0;
  for (int gm = 1; gm <= 4; gm++) {
    for (int gn = 1; gn <= 5; gn++) {
      int R = 2 * gm - 1, C = 2 * gn - 1;
      if (R * C - 1 > 64) continue;
      uint8_t tmask[81];
      for (int i = 0; i < R * C; i++) tmask[i] = 1;
      tmask[0] = 0; /* remove corner (0,0) */
      int64_t dimers = -1;
      if (kas_grid_dimers(R, C, tmask, 1, 1, &dimers) != 0) return fail("temperley_dimers");
      int64_t trees = grid_spanning_trees_kirchhoff(gm, gn);
      if (dimers != trees) return fail("temperley_kirchhoff_mismatch");
      temperley_checks++;
    }
  }

  /* Mutilated 8x8 chessboard: same-color corners (0,0)+(7,7) -> 0 vs opposite-color (0,0)+(0,7) > 0 */
  uint8_t b8[64];
  for (int i = 0; i < 64; i++) b8[i] = 1;
  b8[0] = 0; b8[63] = 0;
  int64_t mut_same = -1, mut_opp = -1;
  if (kas_grid_dimers(8, 8, b8, 1, 1, &mut_same) != 0 || mut_same != 0) return fail("mutilated_same");
  b8[63] = 1; b8[7] = 0;
  if (kas_grid_dimers(8, 8, b8, 1, 1, &mut_opp) != 0 || mut_opp != dp_profile_dimers(8, 8, b8, 1, 1) || mut_opp <= 0)
    return fail("mutilated_opp");

  /* 4. Corruptions & Planarity Obstruction:
   * (a) Non-Kasteleyn naive orientation (+1 on every u<v) on 4x4 gives |Pf| != 36!
   * (b) Non-planar K_{3,3} has 3! = 6 perfect matchings, yet ZERO of its 2^9 = 512 +-1
   *     skew-symmetric orientations ever achieve |Pf| == 6 (max |Pf| == 4)!
   * (c) Non-skew-symmetric matrix rejected by kas_pfaffian. */
  int64_t K_naive[16 * 16];
  memset(K_naive, 0, sizeof K_naive);
  for (int r = 0; r < 4; r++)
    for (int c = 0; c < 4; c++) {
      int u = 4 * r + c;
      if (c + 1 < 4) { K_naive[u * 16 + u + 1] = 1; K_naive[(u + 1) * 16 + u] = -1; }
      if (r + 1 < 4) { K_naive[u * 16 + u + 4] = 1; K_naive[(u + 4) * 16 + u] = -1; }
    }
  int64_t pf_naive = 0;
  if (kas_pfaffian(16, K_naive, &pf_naive) != 0 || llabs(pf_naive) == 36)
    return fail("ungauged_orientation_not_broken");

  int k33_hits6 = 0;
  int64_t max_k33_pf = 0;
  for (int smask = 0; smask < 512; smask++) {
    int64_t K33[36] = {0};
    int bit = 0;
    for (int u = 0; u < 3; u++)
      for (int v = 3; v < 6; v++) {
        int64_t s = ((smask >> (bit++)) & 1) ? 1 : -1;
        K33[u * 6 + v] = s;
        K33[v * 6 + u] = -s;
      }
    int64_t pf = 0;
    if (kas_pfaffian(6, K33, &pf) != 0) return fail("k33_pf");
    if (llabs(pf) > max_k33_pf) max_k33_pf = llabs(pf);
    if (llabs(pf) == 6) k33_hits6++;
  }
  if (k33_hits6 != 0 || max_k33_pf != 4) return fail("k33_nonplanar_obstruction");

  int64_t K_bad[16] = {0, 1, 0, 0,  1, 0, 0, 0,  0, 0, 0, 1,  0, 0, -1, 0};
  if (kas_pfaffian(4, K_bad, &pf_naive) == 0) return fail("non_skew_accepted");

  /* 5. Universal total port check */
  const double xp[5] = {1.1, 2.3, 0.7, 1.9, 3.4}, xw[3] = {NAN, 1e9, -INFINITY};
  double y1[6], y2[6], y0[6];
  if (kas_port(xp, 5, y1, 6) != 6 || kas_port(xp, 5, y2, 6) != 6 || kas_port(NULL, 0, y0, 6) != 6)
    return fail("port_len");
  if (memcmp(y1, y2, sizeof y1) != 0 || kas_port(xw, 3, y2, 6) != 6 || kas_port(xp, 5, NULL, 6) != -1)
    return fail("port_det");

  printf("ch10-kasteleyn-dimer-pfaffian: rects=%d poly=%d temperley_trees=%d/20 aztec5=32768 "
         "spec_rel=%.1e k33_max_pf=%lld/6 PASS\n",
         rect_checks, subgrid_checks, temperley_checks, max_spec_rel, (long long)max_k33_pf);
  return 0;
}
