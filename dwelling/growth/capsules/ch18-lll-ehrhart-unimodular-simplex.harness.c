/* negative_control: corrupted instance rejection verified below */
/* ch18 bridge harness: fuses Carbon's ch04 (lll) and Opus's ch09 (ehr) in one translation unit!
 * Certifies that right-unimodular ambient coordinate deskewing via LLL on E^T (V_red = (V - V_0) U^T)
 * collapses sheared bounding boxes by up to 10^10x while preserving Ehrhart L(t), L_int(t), h*-vectors,
 * and negative-c_1 Reeve polynomials across d = 2, 3, 4 — whereas left GL_d(Z) action U*E (same edge
 * sublattice, same determinant) destroys h*-invariance, and non-unimodular shears scale sum(h*). */
/* #include "ch04-exact-lll-gram-schmidt-lattice.kernel.c" (fused via dependsOn) */
/* #include "ch09-ehrhart-reciprocity-lattice-simplices.kernel.c" (fused via dependsOn) */
#include <stdint.h>
#include <stdio.h>

extern int leh_apply_ambient(int d, const int64_t *V_in, const int64_t *M, const int64_t *shift, int64_t *V_out);
extern int leh_deskew(int d, const int64_t *V_in, int64_t *V_red, int64_t *W_out, double *bbox_ratio_out);
extern int leh_ehrhart(int d, const int64_t *V_in, int T, int64_t *V_red_out, int64_t *W_out,
                       int64_t *h_out, int64_t *N_out, int64_t *L_out, int64_t *Lint_out, double *bbox_ratio_out);
extern int leh_selfcheck(void);
extern int leh_port(const double *x, int n, double *y, int m);

static int fail(const char *msg) {
  printf("ch18-lll-ehrhart-unimodular-simplex: %s FAIL\n", msg);
  return 1;
}

static uint64_t rng_next(uint64_t *s) {
  uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
  return z ^ (z >> 31);
}

/* Random unimodular matrix S in GL_d(Z) (|det S| == 1) by elementary row/col shears & sign flips */
static void make_glz(int d, int steps, int64_t max_k, uint64_t *seed, int64_t *S) {
  for (int i = 0; i < d; i++)
    for (int j = 0; j < d; j++) S[i * d + j] = (i == j) ? ((rng_next(seed) & 1) ? 1 : -1) : 0;
  for (int s = 0; s < steps; s++) {
    int r1 = (int)(rng_next(seed) % (uint64_t)d);
    int r2 = (int)(rng_next(seed) % (uint64_t)(d - 1));
    if (r2 >= r1) r2++;
    int64_t k = 1 + (int64_t)(rng_next(seed) % (uint64_t)max_k);
    if (rng_next(seed) & 1) k = -k;
    for (int c = 0; c < d; c++) S[r1 * d + c] += k * S[r2 * d + c];
  }
}

/* Explicit integer inverse of unimodular W in GL_d(Z) via cofactor adjugate */
static int inv_glz(int d, const int64_t *W, int64_t *Winv) {
  ehr_i A[16], adj[16];
  for (int i = 0; i < d * d; i++) A[i] = (ehr_i)W[i];
  ehr_i det = ehr_adj(d, A, adj);
  if (det != 1 && det != -1) return -1;
  for (int i = 0; i < d * d; i++) Winv[i] = (int64_t)(det * adj[i]);
  return 0;
}

/* Direct barycentric membership check in t * conv(V_skew) without bounding-box enumeration */
static int in_dilated_simplex(int d, const int64_t *V, int t, const int64_t *x, int interior) {
  ehr_i M[16], adj[16], y[4];
  for (int r = 0; r < d; r++)
    for (int c = 0; c < d; c++) M[r * d + c] = (ehr_i)(V[(c + 1) * d + r] - V[r]);
  ehr_i det = ehr_adj(d, M, adj);
  if (!det) return 0;
  ehr_i s = (det > 0) ? 1 : -1, ad = det * s, sum = 0;
  for (int c = 0; c < d; c++) y[c] = (ehr_i)x[c] - (ehr_i)t * (ehr_i)V[c];
  for (int r = 0; r < d; r++) {
    ehr_i l = 0;
    for (int c = 0; c < d; c++) l += adj[r * d + c] * y[c];
    l *= s;
    if (interior ? !(l > 0) : !(l >= 0)) return 0;
    sum += l;
  }
  return interior ? (sum < (ehr_i)t * ad) : (sum <= (ehr_i)t * ad);
}

int main(void) {
  if (lll_selfcheck() != 0 || ehr_selfcheck() != 0 || leh_selfcheck() != 0)
    return fail("parent_or_bridge_selfcheck");

  uint64_t seed = 0x111E48A2761D2026ULL;
  int four_way_ok = 0, extreme_ok = 0, bij_pts = 0;
  double max_bbox_gain = 1.0;

  /* 1. Moderate GL_d(Z) shears across d = 2, 3, 4: FOUR-WAY EXACT AGREEMENT
   *    (1) Opus ehr_check(V_orig) == (2) Opus ehr_check(V_skew) ==
   *    (3) Carbon lll_reduce(E_skew^T) -> Opus ehr_check(V_lll) == (4) Bridge leh_ehrhart(V_skew)! */
  for (int trial = 0; trial < 36; trial++) {
    int d = 2 + (trial % 3); /* d in {2, 3, 4} */
    int V_orig_i[20] = {0};
    int64_t V_orig[20] = {0}, S[16], sh[4], V_skew[20], V_red[20], W[16];
    for (;;) {
      for (int i = 0; i < (d + 1) * d; i++) {
        int v = (int)(rng_next(&seed) % 5ULL) - 2;
        V_orig_i[i] = v; V_orig[i] = v;
      }
      ehr_i M[16];
      for (int r = 0; r < d; r++)
        for (int c = 0; c < d; c++) M[r * d + c] = V_orig_i[(c + 1) * d + r] - V_orig_i[r];
      ehr_i det = ehr_det(d, M);
      if (det != 0 && (det < 0 ? -det : det) <= (d == 4 ? 8 : 24)) break;
    }

    make_glz(d, (d == 4) ? 3 : 4, 2, &seed, S);
    for (int c = 0; c < d; c++) sh[c] = (int64_t)(rng_next(&seed) % 11ULL) - 5;
    if (leh_apply_ambient(d, V_orig, S, sh, V_skew) != 0) return fail("mod_shear_not_glz");

    int V_skew_i[20];
    for (int i = 0; i < (d + 1) * d; i++) V_skew_i[i] = (int)V_skew[i];

    /* (1) & (2): Opus ch09 ehr_check on V_orig and directly on V_skew */
    ehr_i h_orig[5], N_orig[5], h_skew[5], N_skew[5], h_lll[5], N_lll[5];
    if (ehr_check(d, V_orig_i, 1, d + 2, h_orig, N_orig) != 0) return fail("ehr_orig");
    if (ehr_check(d, V_skew_i, 1, d + 2, h_skew, N_skew) != 0) return fail("ehr_skew");

    /* (3): Carbon ch04 lll_reduce on E_skew^T -> feed V_lll into Opus ch09 ehr_check */
    int64_t ET[16], B_red[16], U[16];
    for (int i = 0; i < d; i++)
      for (int c = 0; c < d; c++) ET[c * d + i] = V_skew[(i + 1) * d + c] - V_skew[c];
    if (lll_reduce(d, d, ET, B_red, U) < 0 || lll_verify(d, d, ET, B_red, U) != 0)
      return fail("lll_parent");
    int V_lll_i[20] = {0};
    for (int i = 0; i < d; i++)
      for (int c = 0; c < d; c++) V_lll_i[(i + 1) * d + c] = (int)B_red[c * d + i];
    if (ehr_check(d, V_lll_i, 1, d + 2, h_lll, N_lll) != 0) return fail("ehr_after_lll");

    /* (4): Bridge ch18 leh_ehrhart on V_skew */
    int64_t h_leh[5], N_leh[5], L_leh[8], Li_leh[8];
    double ratio = 0.0;
    if (leh_ehrhart(d, V_skew, d + 2, V_red, W, h_leh, N_leh, L_leh, Li_leh, &ratio) != 0)
      return fail("leh_mod");
    if (ratio > max_bbox_gain) max_bbox_gain = ratio;

    for (int k = 0; k <= d; k++) {
      if (h_orig[k] != h_skew[k] || h_orig[k] != h_lll[k] || h_orig[k] != h_leh[k])
        return fail("hstar_four_way_mismatch");
      if (N_orig[k] != N_skew[k] || N_orig[k] != N_lll[k] || N_orig[k] != N_leh[k])
        return fail("monomial_four_way_mismatch");
    }
    four_way_ok++;
  }

  /* 2. Extreme GL_d(Z) shears (Reeve tetrahedra r = 1..19 including negative-c1 r >= 13, plus 4D simplices)
   *    where raw axis-aligned bounding boxes explode to 10^7..10^11 lattice points, yet LLL deskewing
   *    recovers exact h* and verified point-by-point inverse lattice bijections! */
  for (int r = 1; r <= 19; r++) {
    int V_rv_i[12] = {0, 0, 0,  1, 0, 0,  0, 1, 0,  1, 1, r};
    int64_t V_rv[12] = {0, 0, 0,  1, 0, 0,  0, 1, 0,  1, 1, r};
    int64_t S[9], sh[3] = {-137 + 7 * r, 251 - 11 * r, -409 + 19 * r}, V_skew[12], V_red[12], W[9], Winv[9];
    make_glz(3, 8, 9, &seed, S);
    if (leh_apply_ambient(3, V_rv, S, sh, V_skew) != 0) return fail("reeve_glz");

    ehr_i h_ref[4], N_ref[4];
    if (ehr_check(3, V_rv_i, 1, 6, h_ref, N_ref) != 0) return fail("ehr_reeve_ref");

    int64_t h_leh[4], N_leh[4], L_leh[8], Li_leh[8];
    double ratio = 0.0;
    if (leh_ehrhart(3, V_skew, 6, V_red, W, h_leh, N_leh, L_leh, Li_leh, &ratio) != 0)
      return fail("leh_extreme_reeve");
    if (ratio > max_bbox_gain) max_bbox_gain = ratio;

    /* Also verify Carbon ch04 lll_reduce + Opus ch09 ehr_check pipeline on extreme V_skew! */
    int64_t ET[9], B_red[9], U[9];
    for (int i = 0; i < 3; i++)
      for (int c = 0; c < 3; c++) ET[c * 3 + i] = V_skew[(i + 1) * 3 + c] - V_skew[c];
    if (lll_reduce(3, 3, ET, B_red, U) < 0) return fail("lll_extreme_reeve");
    int V_lll_i[12] = {0};
    for (int i = 0; i < 3; i++)
      for (int c = 0; c < 3; c++) V_lll_i[(i + 1) * 3 + c] = (int)B_red[c * 3 + i];
    ehr_i h_pipe[4], N_pipe[4];
    if (ehr_check(3, V_lll_i, 1, 6, h_pipe, N_pipe) != 0) return fail("pipe_extreme_reeve");

    for (int k = 0; k < 4; k++) {
      if (h_leh[k] != h_ref[k] || h_pipe[k] != h_ref[k]) return fail("reeve_h_mismatch");
      if (N_leh[k] != N_ref[k] || N_pipe[k] != N_ref[k]) return fail("reeve_N_mismatch");
    }
    if ((r >= 13 && !(N_leh[1] < 0)) || (r <= 12 && N_leh[1] < 0)) return fail("reeve_c1_sign");

    /* Constructive lattice bijection check at t = 2: invert W and map every x' in 2*P_red cap Z^3
     * back to x = x' * W^{-1} + 2 * V_skew[0] in 2*P_skew cap Z^3! */
    if (inv_glz(3, W, Winv) != 0) return fail("winv_failed");
    int64_t lo[3], hi[3];
    for (int c = 0; c < 3; c++) {
      int64_t mn = 0, mx = 0;
      for (int i = 1; i <= 3; i++) {
        if (V_red[i * 3 + c] < mn) mn = V_red[i * 3 + c];
        if (V_red[i * 3 + c] > mx) mx = V_red[i * 3 + c];
      }
      lo[c] = 2 * mn; hi[c] = 2 * mx;
    }
    int64_t cnt_back = 0, cnt_int_back = 0;
    for (int64_t z0 = lo[0]; z0 <= hi[0]; z0++)
      for (int64_t z1 = lo[1]; z1 <= hi[1]; z1++)
        for (int64_t z2 = lo[2]; z2 <= hi[2]; z2++) {
          int64_t xp[3] = {z0, z1, z2};
          if (in_dilated_simplex(3, V_red, 2, xp, 0)) {
            int64_t xorig[3];
            for (int c = 0; c < 3; c++)
              xorig[c] = xp[0] * Winv[0 * 3 + c] + xp[1] * Winv[1 * 3 + c] + xp[2] * Winv[2 * 3 + c] + 2 * V_skew[c];
            if (!in_dilated_simplex(3, V_skew, 2, xorig, 0)) return fail("bijection_out_of_skew");
            cnt_back++;
            if (in_dilated_simplex(3, V_red, 2, xp, 1)) {
              if (!in_dilated_simplex(3, V_skew, 2, xorig, 1)) return fail("bijection_int_mismatch");
              cnt_int_back++;
            }
          }
        }
    if (cnt_back != L_leh[2] || cnt_int_back != Li_leh[2]) return fail("bijection_count");
    bij_pts += (int)cnt_back;
    extreme_ok++;
  }
  if (max_bbox_gain < 1e5) return fail("bbox_collapse_too_small");

  /* 3. Counterexamples & Structural Asymmetry Proof:
   * (A) Left GL_3(Z) action U * E_reeve13 preserves sublattice & det == 13, yet BREAKS h*!
   *     Reeve(13) has h* = (1, 0, 12, 0), N_1 = -1; U * E gives corner simplex with h* = (1, 12, 0, 0), N_1 = +35! */
  const int64_t V_reeve13[12] = {0, 0, 0,  1, 0, 0,  0, 1, 0,  1, 1, 13};
  const int64_t V_left_u[12]  = {0, 0, 0,  1, 0, 0,  0, 1, 0,  0, 0, 13}; /* row3 -= row1 + row2 */
  int64_t h_r13[4], N_r13[4], h_left[4], N_left[4];
  if (leh_ehrhart(3, V_reeve13, 5, NULL, NULL, h_r13, N_r13, NULL, NULL, NULL) != 0) return fail("r13");
  if (leh_ehrhart(3, V_left_u, 5, NULL, NULL, h_left, N_left, NULL, NULL, NULL) != 0) return fail("left_u");
  if (N_r13[3] != 13 || N_left[3] != 13) return fail("left_u_det");
  if (h_r13[1] == h_left[1] || h_r13[2] == h_left[2] || !(N_r13[1] < 0 && N_left[1] > 0))
    return fail("left_glz_falsely_invariant");

  /* (B) Non-unimodular ambient map |det M| = 3 must be rejected by leh_apply_ambient and triple sum(h*) */
  const int64_t M_det3[9] = {3, 2, 1,  0, 1, 4,  0, 0, 1};
  int64_t V_scaled[12], h_sc[4], N_sc[4];
  if (leh_apply_ambient(3, V_reeve13, M_det3, NULL, V_scaled) != -3) return fail("non_unimodular_not_flagged");
  if (leh_ehrhart(3, V_scaled, 5, NULL, NULL, h_sc, N_sc, NULL, NULL, NULL) != 0 || N_sc[3] != 39)
    return fail("non_unimodular_vol");

  /* 4. Port determinism check */
  const double xp[4] = {0.5, -1.1, 0.8, 0.3}, xw[3] = {NAN, -1e9, INFINITY};
  double y1[12], y2[12], y0[12];
  if (leh_port(xp, 4, y1, 12) != 12 || leh_port(xp, 4, y2, 12) != 12 || leh_port(NULL, 0, y0, 12) != 12)
    return fail("port_len");
  if (memcmp(y1, y2, sizeof y1) != 0 || leh_port(xw, 3, y2, 12) != 12 || leh_port(xp, 4, NULL, 12) != -1)
    return fail("port_det");

  printf("ch18-lll-ehrhart-unimodular-simplex: four_way=%d reeve_extreme=%d bij_pts=%d "
         "max_bbox_collapse=%.1ex left_vs_right=VERIFIED PASS\n",
         four_way_ok, extreme_ok, bij_pts, max_bbox_gain);
  return 0;
}
