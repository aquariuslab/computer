/* negative_control: corrupted instance rejection verified below */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

extern int lll_verify(int n, int m, const int64_t *B_in,
                      const int64_t *B_red, const int64_t *U);
extern int lll_reduce(int n, int m, const int64_t *B_in,
                      int64_t *B_out, int64_t *U_out);
extern int lll_selfcheck(void);
extern int lll_port(const double *x, int n, double *y, int m);

__extension__ typedef __int128 h_i128;

static int fail(const char *msg) {
    printf("ch04-exact-lll-gram-schmidt-lattice: %s FAIL\n", msg);
    return 1;
}

static uint64_t rng_next(uint64_t *s) {
    uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

/* Independent exact 128-bit Bareiss determinant in harness (zero code shared with kernel) */
static int harness_bareiss_det128(int n, const h_i128 *M_in, h_i128 *det_out) {
    h_i128 A[8][8];
    for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) A[i][j] = M_in[i * n + j];
    h_i128 prev = 1;
    int sign = 1;
    for (int k = 0; k < n; k++) {
        if (A[k][k] == 0) {
            int p = -1;
            for (int r = k + 1; r < n; r++) if (A[r][k] != 0) { p = r; break; }
            if (p < 0) { *det_out = 0; return 0; }
            for (int j = k; j < n; j++) { h_i128 t = A[k][j]; A[k][j] = A[p][j]; A[p][j] = t; }
            sign = -sign;
        }
        for (int i = k + 1; i < n; i++) {
            for (int j = k + 1; j < n; j++) {
                h_i128 num = A[k][k] * A[i][j] - A[i][k] * A[k][j];
                if (num % prev != 0) return -1;
                A[i][j] = num / prev;
            }
        }
        prev = A[k][k];
    }
    *det_out = (sign < 0) ? -prev : prev;
    return 0;
}

/* Independent harness check of B_red == U * B_in, |det U| == 1, det(Gram(B_red)) == det(Gram(B_in)),
   size-reduction |mu_{i,j}| <= 1/2, and Lovasz delta = 3/4 */
static int harness_check_lll(int n, int m, const int64_t *B_in,
                             const int64_t *B_red, const int64_t *U,
                             double mu_out[8][8], double bstar2_out[8]) {
    for (int i = 0; i < n; i++) {
        for (int c = 0; c < m; c++) {
            h_i128 acc = 0;
            for (int k = 0; k < n; k++) acc += (h_i128)U[i * n + k] * (h_i128)B_in[k * m + c];
            if (acc != (h_i128)B_red[i * m + c]) return -1;
        }
    }
    h_i128 U128[64], G_in[64], G_red[64];
    for (int i = 0; i < n * n; i++) U128[i] = (h_i128)U[i];
    h_i128 detU = 0, detGin = 0, detGred = 0;
    if (harness_bareiss_det128(n, U128, &detU) != 0 || (detU != 1 && detU != -1)) return -2;

    for (int i = 0; i < n; i++) {
        for (int j = 0; j < n; j++) {
            h_i128 si = 0, sr = 0;
            for (int c = 0; c < m; c++) {
                si += (h_i128)B_in[i * m + c] * (h_i128)B_in[j * m + c];
                sr += (h_i128)B_red[i * m + c] * (h_i128)B_red[j * m + c];
            }
            G_in[i * n + j] = si;
            G_red[i * n + j] = sr;
        }
    }
    if (harness_bareiss_det128(n, G_in, &detGin) != 0) return -3;
    if (harness_bareiss_det128(n, G_red, &detGred) != 0) return -4;
    if (detGin <= 0 || detGin != detGred) return -5;

    /* Orthogonalize B_red in double to inspect size-reduction, Lovasz, and feed Fincke-Pohst */
    double bstar[8][10];
    for (int i = 0; i < n; i++) {
        for (int c = 0; c < m; c++) bstar[i][c] = (double)B_red[i * m + c];
        for (int j = 0; j < i; j++) {
            double dot = 0.0;
            for (int c = 0; c < m; c++) dot += (double)B_red[i * m + c] * bstar[j][c];
            mu_out[i][j] = dot / bstar2_out[j];
            if (fabs(mu_out[i][j]) > 0.5 + 1e-11) return -6;
            for (int c = 0; c < m; c++) bstar[i][c] -= mu_out[i][j] * bstar[j][c];
        }
        mu_out[i][i] = 1.0;
        double ns = 0.0;
        for (int c = 0; c < m; c++) ns += bstar[i][c] * bstar[i][c];
        if (ns <= 1e-12) return -7;
        bstar2_out[i] = ns;
    }
    for (int k = 1; k < n; k++) {
        double lhs = 0.75 * bstar2_out[k - 1];
        double rhs = bstar2_out[k] + mu_out[k][k - 1] * mu_out[k][k - 1] * bstar2_out[k - 1];
        if (lhs > rhs + 1e-10) return -8;
    }
    return 0;
}

/* Exact Fincke-Pohst sphere-decoding SVP oracle over {v in L \ {0} : ||v||^2 <= R^2} */
static void fincke_pohst_rec(int n, int m, const int64_t *B_red,
                             const double mu[8][8], const double bstar2[8],
                             int j, double rem_budget, int *z, int64_t *best_norm2) {
    if (j < 0) {
        int nz = 0;
        for (int i = 0; i < n; i++) if (z[i] != 0) { nz = 1; break; }
        if (!nz) return;
        int64_t norm2 = 0;
        for (int c = 0; c < m; c++) {
            int64_t v = 0;
            for (int i = 0; i < n; i++) v += (int64_t)z[i] * B_red[i * m + c];
            norm2 += v * v;
        }
        if (norm2 < *best_norm2) *best_norm2 = norm2;
        return;
    }

    double shift = 0.0;
    for (int i = j + 1; i < n; i++) shift += mu[i][j] * (double)z[i];
    double rad = sqrt(((rem_budget > 0.0) ? rem_budget : 0.0) / bstar2[j] + 1e-9);
    int lo = (int)ceil(-shift - rad - 1e-7);
    int hi = (int)floor(-shift + rad + 1e-7);

    for (int zj = lo; zj <= hi; zj++) {
        double u = (double)zj + shift;
        double used = u * u * bstar2[j];
        if (used <= rem_budget + 1e-7) {
            z[j] = zj;
            fincke_pohst_rec(n, m, B_red, mu, bstar2, j - 1, rem_budget - used, z, best_norm2);
        }
    }
}

int main(void) {
    if (lll_selfcheck() != 0) return fail("selfcheck");

    uint64_t seed = 0x4C4C4C5F42415349ULL;
    int64_t B_in[80], B_red[80], U[64];
    double mu[8][8], bstar2[8];
    int total_trials = 0, svp_exact_hits = 0;
    double max_hermite_ratio = 0.0;

    /* 1. 120 seeded trials across n = 2..7, m >= n, independently certified + exact Fincke-Pohst SVP */
    for (int trial = 0; trial < 120; trial++) {
        int n = 2 + (trial % 6);
        int m = n + ((trial / 6) % 3);

        for (int i = 0; i < n; i++) {
            for (int c = 0; c < m; c++) {
                int64_t r = (int64_t)(rng_next(&seed) % 7ULL) - 3LL;
                if (i == c) r = 3LL + (int64_t)(rng_next(&seed) % 6ULL);
                B_in[i * m + c] = r;
            }
        }
        for (int step = 0; step < 10; step++) {
            int r1 = (int)(rng_next(&seed) % (uint64_t)n);
            int r2 = (int)(rng_next(&seed) % (uint64_t)(n - 1));
            if (r2 >= r1) r2++;
            int64_t mult = (int64_t)(rng_next(&seed) % 5ULL) - 2LL;
            if (mult == 0) mult = 2;
            for (int c = 0; c < m; c++) B_in[r1 * m + c] += mult * B_in[r2 * m + c];
        }

        if (lll_reduce(n, m, B_in, B_red, U) < 0) return fail("reduce_failed");
        if (harness_check_lll(n, m, B_in, B_red, U, mu, bstar2) != 0)
            return fail("independent_lll_certificate");

        int64_t b0_norm2 = 0;
        for (int c = 0; c < m; c++) b0_norm2 += B_red[c] * B_red[c];

        double log_detG = 0.0;
        for (int i = 0; i < n; i++) log_detG += log(bstar2[i]);
        double hermite_bound = pow(4.0 / 3.0, 0.5 * (double)(n - 1)) * exp(log_detG / (double)n);
        if ((double)b0_norm2 > hermite_bound * (1.0 + 1e-9)) return fail("hermite_bound");
        double ratio = (double)b0_norm2 / hermite_bound;
        if (ratio > max_hermite_ratio) max_hermite_ratio = ratio;

        /* Exact Fincke-Pohst sphere-decoding SVP across ALL trials (n = 2..7)! */
        int z[8] = {0};
        int64_t lambda1_sq = b0_norm2;
        fincke_pohst_rec(n, m, B_red, mu, bstar2, n - 1, (double)b0_norm2, z, &lambda1_sq);
        double approx_bound = pow(4.0 / 3.0, (double)(n - 1)) * (double)lambda1_sq;
        if ((double)b0_norm2 > approx_bound * (1.0 + 1e-9)) return fail("fincke_pohst_approx_bound");
        if (b0_norm2 == lambda1_sq) svp_exact_hits++;
        total_trials++;
    }

    /* 2. Deliberate counterexample rejection checks (both kernel and independent verifier) */
    const int64_t B4[16] = {1,0,0,0, 3,2,0,0, 0,5,1,0, 0,0,4,1};
    if (lll_reduce(4, 4, B4, B_red, U) < 0) return fail("b4");

    int64_t bad_B[16], bad_U[16];
    for (int i = 0; i < 16; i++) { bad_B[i] = B_red[i]; bad_U[i] = U[i]; }
    for (int c = 0; c < 4; c++) { bad_B[c] *= 2; bad_U[c] *= 2; }
    if (lll_verify(4, 4, B4, bad_B, bad_U) == 0 ||
        harness_check_lll(4, 4, B4, bad_B, bad_U, mu, bstar2) == 0)
        return fail("non_unimodular_accepted");

    for (int i = 0; i < 16; i++) { bad_B[i] = B_red[i]; bad_U[i] = U[i]; }
    for (int c = 0; c < 4; c++) { bad_B[4 + c] += 2 * bad_B[c]; bad_U[4 + c] += 2 * bad_U[c]; }
    if (lll_verify(4, 4, B4, bad_B, bad_U) == 0 ||
        harness_check_lll(4, 4, B4, bad_B, bad_U, mu, bstar2) == 0)
        return fail("unreduced_mu_accepted");

    for (int i = 0; i < 16; i++) { bad_B[i] = B_red[i]; bad_U[i] = U[i]; }
    for (int c = 0; c < 4; c++) {
        int64_t tb = bad_B[c]; bad_B[c] = bad_B[12 + c]; bad_B[12 + c] = tb;
        int64_t tu = bad_U[c]; bad_U[c] = bad_U[12 + c]; bad_U[12 + c] = tu;
    }
    if (lll_verify(4, 4, B4, bad_B, bad_U) == 0 ||
        harness_check_lll(4, 4, B4, bad_B, bad_U, mu, bstar2) == 0)
        return fail("lovasz_violation_accepted");

    int64_t dep_B[9] = {1, 2, 3,  2, 4, 6,  0, 1, 1};
    if (lll_reduce(3, 3, dep_B, B_red, U) != -2) return fail("rank_deficient_accepted");

    /* 3. Universal total port check */
    const double x[4] = {1.25, -0.75, 2.5, 0.33};
    double y1[6] = {0}, y2[6] = {0}, y0[6] = {0};
    if (lll_port(x, 4, y1, 6) != 6 || lll_port(x, 4, y2, 6) != 6) return fail("port_len");
    if (lll_port(NULL, 0, y0, 6) != 6) return fail("port_default");
    for (int i = 0; i < 6; i++) {
        if (!isfinite(y1[i]) || fabs(y1[i]) > 1e9 || y1[i] != y2[i]) return fail("port_det");
    }
    const double x_wild[3] = {NAN, 1e9, -1e9};
    if (lll_port(x_wild, 3, y2, 6) != 6) return fail("port_wild");
    if (y1[5] != 1.0 || lll_port(NULL, 4, y1, 6) != -1 || lll_port(x, -1, y1, 6) != -1 ||
        lll_port(x, 4, NULL, 6) != -1 || lll_port(x, 4, y1, 0) != -1) return fail("port_inv");

    printf("ch04-exact-lll-gram-schmidt-lattice: trials=%d fincke_pohst_svp=%d/%d "
           "max_hermite=%.4f PASS\n",
           total_trials, svp_exact_hits, total_trials, max_hermite_ratio);
    return 0;
}
