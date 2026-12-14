/* e10-cholesky-ldlt-rank1-update: A = L D L^T, kept current under A' = A + sigma v v^T in O(n^2).
 *
 * With L p = v the change sits on the diagonal factor alone: A' = L (D + sigma p p^T) L^T. The
 * inner matrix factors in closed form through the partial sums
 *     s_j = 1 + sigma (p_1^2 / d_1 + ... + p_j^2 / d_j),   s_0 = 1,
 *     d'_j = d_j s_j / s_(j-1),     beta_j = sigma p_j / (d_j s_j),
 * and column j of L gains beta_j times what is left of v below row j (Gill, Golub, Murray and
 * Saunders). A' is positive definite exactly when s_n > 0, so a downdate is judged before a
 * single entry changes, and its sums are run backward from s_n, where they only add. */

#include <stdint.h>
#include <math.h>

#define LDL_MAX_N 32
#define LDL_PN 6 /* order of the port's matrix */
#define LDL_PORT_K 6

/* a: n*n row-major symmetric (the lower triangle is read). l: unit lower triangular, n*n; d: n.
 * 0, or k > 0 when pivot k is not positive (k is 1-based), or -1 on a bad argument. */
int ldl_factor(int n, const double *a, double *l, double *d)
{
    if (!a || !l || !d || n < 1 || n > LDL_MAX_N) return -1;
    for (int i = 0; i < n * n; i++) {
        if (!isfinite(a[i])) return -1;
        l[i] = 0.0;
    }
    for (int j = 0; j < n; j++) {
        double dj = a[j * n + j];
        for (int k = 0; k < j; k++) dj -= l[j * n + k] * l[j * n + k] * d[k];
        if (!(dj > 0.0)) return j + 1;
        d[j] = dj;
        l[j * n + j] = 1.0;
        for (int i = j + 1; i < n; i++) {
            double t = a[i * n + j];
            for (int k = 0; k < j; k++) t -= l[i * n + k] * l[j * n + k] * d[k];
            l[i * n + j] = t / dj;
        }
    }
    return 0;
}

/* The factor of A + sigma v v^T from the factor of A, sigma = +1 or -1.
 * 0, or k > 0 when the downdate would leave pivot k not positive (l and d are then left bit for
 * bit as they were), or -1 on a bad argument. */
int ldl_update(int n, double *l, double *d, const double *v, double sigma)
{
    double p[LDL_MAX_N], w[LDL_MAX_N], s[LDL_MAX_N + 1];
    if (!l || !d || !v || n < 1 || n > LDL_MAX_N || (sigma != 1.0 && sigma != -1.0)) return -1;
    for (int i = 0; i < n; i++) {
        double t = v[i];
        if (!isfinite(t) || !(d[i] > 0.0)) return -1;
        for (int j = 0; j < i; j++) t -= l[i * n + j] * p[j];
        p[i] = t;
        w[i] = v[i];
    }
    s[0] = 1.0;
    for (int j = 0; j < n; j++) s[j + 1] = s[j] + sigma * p[j] * p[j] / d[j];
    if (sigma < 0.0) {
        for (int j = 0; j < n; j++) if (!(s[j + 1] > 1e-13)) return j + 1;
        for (int j = n; j > 0; j--) s[j - 1] = s[j] + p[j - 1] * p[j - 1] / d[j - 1];
    }
    for (int j = 0; j < n; j++) {
        double beta = sigma * p[j] / (d[j] * s[j + 1]);
        d[j] = d[j] * s[j + 1] / s[j];
        for (int r = j + 1; r < n; r++) {
            w[r] -= p[j] * l[r * n + j];
            l[r * n + j] += beta * w[r];
        }
    }
    return 0;
}

/* Solves A x = b through L y = b, z = y / d, L^T x = z. */
void ldl_solve(int n, const double *l, const double *d, const double *b, double *x)
{
    for (int i = 0; i < n; i++) {
        double t = b[i];
        for (int j = 0; j < i; j++) t -= l[i * n + j] * x[j];
        x[i] = t;
    }
    for (int i = n - 1; i >= 0; i--) {
        double t = x[i] / d[i];
        for (int j = i + 1; j < n; j++) t -= l[j * n + i] * x[j];
        x[i] = t;
    }
}

/* a = L D L^T, full symmetric n*n. */
void ldl_reconstruct(int n, const double *l, const double *d, double *a)
{
    for (int i = 0; i < n; i++)
        for (int j = 0; j <= i; j++) {
            double t = 0.0;
            for (int k = 0; k <= j; k++) t += l[i * n + k] * d[k] * l[j * n + k];
            a[i * n + j] = t;
            a[j * n + i] = t;
        }
}

int ldl_selfcheck(void)
{
    static const double a[9] = { 4.0, 2.0, -2.0, 2.0, 10.0, 2.0, -2.0, 2.0, 6.0 };
    static const double v[3] = { 1.0, -2.0, 1.0 }, big[3] = { 4.0, 0.0, 0.0 };
    double l[9], d[3], l0[9], d0[3], r[9], bad[9], x[3];
    if (ldl_factor(3, a, l, d) != 0) return 1;
    if (d[0] != 4.0 || l[3] != 0.5 || l[6] != -0.5 || d[1] != 9.0 || fabs(l[7] - 1.0 / 3.0) > 1e-15 || fabs(d[2] - 4.0) > 1e-14) return 2;
    for (int i = 0; i < 9; i++) { l0[i] = l[i]; bad[i] = a[i]; }
    for (int i = 0; i < 3; i++) d0[i] = d[i];
    if (ldl_update(3, l, d, v, 1.0) != 0) return 3;
    ldl_reconstruct(3, l, d, r);
    for (int i = 0; i < 9; i++) if (fabs(r[i] - (a[i] + v[i / 3] * v[i % 3])) > 1e-13) return 4;
    if (ldl_update(3, l, d, v, -1.0) != 0) return 5;
    for (int i = 0; i < 9; i++) if (fabs(l[i] - l0[i]) > 1e-13) return 6;
    if (ldl_update(3, l, d, big, -1.0) != 1) return 7;
    for (int i = 0; i < 3; i++) if (fabs(d[i] - d0[i]) > 1e-13) return 8;
    ldl_solve(3, l0, d0, a + 3, x);
    if (fabs(x[0]) + fabs(x[1] - 1.0) + fabs(x[2]) > 1e-13) return 9;
    bad[8] = -6.0;
    if (ldl_factor(3, bad, l, d) != 3 || ldl_factor(0, a, l, d) != -1 || ldl_update(3, l0, d0, v, 0.5) != -1) return 10;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, selects an integer matrix M (6 by 6, entries -3..3)
 * and an integer vector v. A = M^T M + 6 I is factored, downdated by v v^T where that stays
 * definite, and updated by v v^T (checked entry by entry against the exact integer matrix).
 * y = { n, trace A, v.v, det A, det(A + v v^T), pivot that refuses A - v v^T or 0 }: integers. */
int ldl_port(const double *x, int n, double *y, int m)
{
    double a[LDL_PN * LDL_PN], l[LDL_PN * LDL_PN], d[LDL_PN], r[LDL_PN * LDL_PN], v[LDL_PN], out[LDL_PORT_K];
    int mm[LDL_PN * LDL_PN];
    uint64_t s = 0xC2B2AE3D27D4EB4Fu;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0x9E3779B97F4A7C15u;
        s ^= s >> 30;
    }
    for (int i = 0; i < LDL_PN * LDL_PN + LDL_PN; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        int e = (int)((s >> 40) % 7u) - 3;
        if (i < LDL_PN * LDL_PN) mm[i] = e;
        else v[i - LDL_PN * LDL_PN] = e;
    }
    out[0] = LDL_PN; out[1] = 0.0; out[2] = 0.0; out[3] = 1.0; out[4] = 1.0;
    for (int i = 0; i < LDL_PN; i++)
        for (int j = 0; j < LDL_PN; j++) {
            int t = i == j ? 6 : 0;
            for (int k = 0; k < LDL_PN; k++) t += mm[k * LDL_PN + i] * mm[k * LDL_PN + j];
            a[i * LDL_PN + j] = t;
        }
    if (ldl_factor(LDL_PN, a, l, d) != 0) return -2;
    for (int i = 0; i < LDL_PN; i++) { out[1] += a[i * LDL_PN + i]; out[2] += v[i] * v[i]; out[3] *= d[i]; }
    out[5] = ldl_update(LDL_PN, l, d, v, -1.0);
    if (out[5] == 0.0 && ldl_update(LDL_PN, l, d, v, 1.0) != 0) return -2;
    if (ldl_update(LDL_PN, l, d, v, 1.0) != 0) return -2;
    ldl_reconstruct(LDL_PN, l, d, r);
    for (int i = 0; i < LDL_PN * LDL_PN; i++) if (fabs(r[i] - (a[i] + v[i / LDL_PN] * v[i % LDL_PN])) > 1e-9) return -2;
    for (int i = 0; i < LDL_PN; i++) out[4] *= d[i];
    out[3] = round(out[3]); out[4] = round(out[4]);
    int k = m < LDL_PORT_K ? m : LDL_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
