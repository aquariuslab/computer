#include <stdio.h>
#include <string.h>

#define LDL_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t ldl_t_state = 0x6A09E667F3BCC908u;
static double ldl_t_unit(void) /* uniform in [-1, 1) */
{
    ldl_t_state ^= ldl_t_state << 13; ldl_t_state ^= ldl_t_state >> 7; ldl_t_state ^= ldl_t_state << 17;
    return (double)(int64_t)(ldl_t_state >> 11) / 4503599627370496.0 - 1.0;
}

/* Oracle: a full O(n^3) refactorization by another route: Cholesky A = G G^T (row by row, with
 * square roots), then L = G diag(G)^-1 and D = diag(G)^2. Returns 0 when A is positive definite. */
static int ldl_t_refactor(int n, const double *a, double *l, double *d)
{
    static double g[LDL_MAX_N * LDL_MAX_N];
    for (int i = 0; i < n; i++)
        for (int j = 0; j <= i; j++) {
            double t = a[i * n + j];
            for (int k = 0; k < j; k++) t -= g[i * n + k] * g[j * n + k];
            if (i == j) { if (!(t > 0.0)) return 1; g[i * n + i] = sqrt(t); }
            else g[i * n + j] = t / g[j * n + j];
        }
    for (int i = 0; i < n; i++) {
        d[i] = g[i * n + i] * g[i * n + i];
        for (int j = 0; j < n; j++) l[i * n + j] = j < i ? g[i * n + j] / g[j * n + j] : (j == i ? 1.0 : 0.0);
    }
    return 0;
}
/* largest relative difference between two factors */
static double ldl_t_gap(int n, const double *l1, const double *d1, const double *l2, const double *d2)
{
    double m = 0.0, e;
    for (int i = 0; i < n * n; i++) { e = fabs(l1[i] - l2[i]) / (1.0 + fabs(l2[i])); if (e > m) m = e; }
    for (int i = 0; i < n; i++) { e = fabs(d1[i] - d2[i]) / fabs(d2[i]); if (e > m) m = e; }
    return m;
}
/* Oracle for the shared invariant: conjugate gradients on the same SPD system (the method of the
 * preconditioned-CG operator), with no factorization in it. */
static void ldl_t_cg(int n, const double *a, const double *b, double *x)
{
    static double r[LDL_MAX_N], p[LDL_MAX_N], q[LDL_MAX_N];
    double rr = 0.0;
    for (int i = 0; i < n; i++) { x[i] = 0.0; r[i] = p[i] = b[i]; rr += b[i] * b[i]; }
    for (int it = 0; it < 20 * n && rr > 1e-30; it++) {
        double pq = 0.0, rn = 0.0;
        for (int i = 0; i < n; i++) { q[i] = 0.0; for (int j = 0; j < n; j++) q[i] += a[i * n + j] * p[j]; pq += p[i] * q[i]; }
        for (int i = 0; i < n; i++) { x[i] += rr / pq * p[i]; r[i] -= rr / pq * q[i]; rn += r[i] * r[i]; }
        for (int i = 0; i < n; i++) p[i] = r[i] + rn / rr * p[i];
        rr = rn;
    }
}

int main(void)
{
    static double a[LDL_MAX_N * LDL_MAX_N], l[LDL_MAX_N * LDL_MAX_N], lo[LDL_MAX_N * LDL_MAX_N], keep[LDL_MAX_N * LDL_MAX_N], m[LDL_MAX_N * LDL_MAX_N];
    static double d[LDL_MAX_N], dz[LDL_MAX_N], dk[LDL_MAX_N], v[LDL_MAX_N], hist[40][LDL_MAX_N], b[LDL_MAX_N], x[LDL_MAX_N], xc[LDL_MAX_N];
    static const int sizes[3] = { 8, 16, 24 };
    double e_step = 0.0, e_trip = 0.0, e_solve = 0.0, e_cg = 0.0;
    int updates = 0, downdates = 0, refused = 0;

    LDL_CHECK(ldl_selfcheck() == 0);

    for (int si = 0; si < 3; si++) {
        int n = sizes[si], held = 0;
        for (int i = 0; i < n * n; i++) m[i] = ldl_t_unit();
        for (int i = 0; i < n; i++)
            for (int j = 0; j < n; j++) {
                double t = i == j ? 0.5 * n : 0.0;
                for (int k = 0; k < n; k++) t += m[k * n + i] * m[k * n + j];
                a[i * n + j] = t;
            }
        LDL_CHECK(ldl_factor(n, a, l, d) == 0 && ldl_t_refactor(n, a, lo, dz) == 0 && ldl_t_gap(n, l, d, lo, dz) < 1e-12);

        /* 40 steps: updates by fresh vectors and downdates that take earlier ones out again, each
         * step compared with a full refactorization of the matrix it should now be */
        for (int step = 0; step < 40; step++) {
            int down = held > 0 && (step % 3 == 2 || step >= 34);
            double sigma = down ? -1.0 : 1.0;
            if (down) { held--; for (int i = 0; i < n; i++) v[i] = hist[held][i]; }
            else { for (int i = 0; i < n; i++) v[i] = hist[held][i] = 1.5 * ldl_t_unit(); held++; }
            LDL_CHECK(ldl_update(n, l, d, v, sigma) == 0);
            for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) a[i * n + j] += sigma * v[i] * v[j];
            LDL_CHECK(ldl_t_refactor(n, a, lo, dz) == 0);
            double gap = ldl_t_gap(n, l, d, lo, dz);
            if (gap > e_step) e_step = gap;
            LDL_CHECK(gap < 1e-10);
            if (down) downdates++; else updates++;
        }

        /* add then subtract returns the factor */
        memcpy(keep, l, sizeof(keep)); memcpy(dk, d, sizeof(dk));
        for (int i = 0; i < n; i++) v[i] = 2.0 * ldl_t_unit();
        LDL_CHECK(ldl_update(n, l, d, v, 1.0) == 0 && ldl_update(n, l, d, v, -1.0) == 0);
        double trip = ldl_t_gap(n, l, d, keep, dk);
        if (trip > e_trip) e_trip = trip;
        LDL_CHECK(trip < 1e-10);

        /* negative_control: a downdate that would leave the matrix indefinite is refused, and the
         * factor is bit for bit what it was. The full refactorization agrees that it is indefinite. */
        memcpy(keep, l, sizeof(keep)); memcpy(dk, d, sizeof(dk));
        for (int i = 0; i < n; i++) { v[i] = 0.0; b[i] = i == n / 2 ? 1.0 : 0.0; }
        ldl_solve(n, l, d, b, x); /* x[n/2] = e^T A^-1 e: A - c^2 e e^T is definite exactly while c^2 x[n/2] < 1 */
        v[n / 2] = sqrt(1.002 / x[n / 2]);
        int pivot = ldl_update(n, l, d, v, -1.0);
        LDL_CHECK(pivot >= 1 && pivot <= n && memcmp(keep, l, sizeof(keep)) == 0 && memcmp(dk, d, sizeof(dk)) == 0);
        for (int i = 0; i < n * n; i++) m[i] = a[i] - v[i / n] * v[i % n];
        LDL_CHECK(ldl_t_refactor(n, m, lo, dz) != 0 && ldl_factor(n, m, lo, dz) == pivot);
        refused++;
        /* just inside the boundary the same direction is accepted */
        v[n / 2] = sqrt(0.81 / x[n / 2]);
        LDL_CHECK(ldl_update(n, l, d, v, -1.0) == 0);
        for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) a[i * n + j] -= v[i] * v[j];
        LDL_CHECK(ldl_t_refactor(n, a, lo, dz) == 0 && ldl_t_gap(n, l, d, lo, dz) < 1e-9);

        /* the factor solves A x = b; conjugate gradients on the same system agree (shared invariant) */
        for (int i = 0; i < n; i++) b[i] = ldl_t_unit();
        ldl_solve(n, l, d, b, x);
        double res = 0.0, bn = 0.0, dx = 0.0;
        for (int i = 0; i < n; i++) {
            double t = -b[i];
            for (int j = 0; j < n; j++) t += a[i * n + j] * x[j];
            res += t * t; bn += b[i] * b[i];
        }
        res = sqrt(res / bn);
        if (res > e_solve) e_solve = res;
        ldl_t_cg(n, a, b, xc);
        for (int i = 0; i < n; i++) if (fabs(x[i] - xc[i]) > dx) dx = fabs(x[i] - xc[i]);
        if (dx > e_cg) e_cg = dx;
        LDL_CHECK(res < 1e-10 && dx < 1e-10);
        ldl_reconstruct(n, l, d, m);
        for (int i = 0; i < n * n; i++) LDL_CHECK(fabs(m[i] - a[i]) < 1e-10 * (1.0 + fabs(a[i])));
    }

    /* negative_control: an indefinite matrix makes ldl_factor name its pivot */
    for (int i = 0; i < 16; i++) a[i] = (i % 5 == 0) ? 1.0 : 0.0;
    a[10] = -1.0;
    LDL_CHECK(ldl_factor(4, a, l, d) == 3);
    a[0] = 1.0; a[1] = 2.0; a[2] = 2.0; a[3] = 1.0;
    LDL_CHECK(ldl_factor(2, a, l, d) == 2);
    a[1] = NAN;
    LDL_CHECK(ldl_factor(2, a, l, d) == -1 && ldl_factor(LDL_MAX_N + 1, a, l, d) == -1);
    a[1] = 0.5; a[2] = 0.5;
    LDL_CHECK(ldl_factor(2, a, l, d) == 0 && ldl_update(2, l, d, v, 2.0) == -1 && ldl_update(2, l, d, NULL, 1.0) == -1);

    double px[32], y1[LDL_PORT_K], y2[LDL_PORT_K];
    int port_refused = 0;
    for (int trial = 0; trial < 200; trial++) {
        for (int i = 0; i < 32; i++) px[i] = ldl_t_unit();
        LDL_CHECK(ldl_port(px, 32, y1, LDL_PORT_K) == LDL_PORT_K && ldl_port(px, 32, y2, LDL_PORT_K) == LDL_PORT_K);
        for (int i = 0; i < LDL_PORT_K; i++) LDL_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && y1[i] == floor(y1[i]));
        /* the matrix determinant lemma on integers: det(A + v v^T) > det A unless v = 0 */
        LDL_CHECK(y1[0] == 6.0 && y1[3] >= 1.0 && (y1[2] == 0.0 ? y1[4] == y1[3] : y1[4] > y1[3]));
        port_refused += y1[5] != 0.0;
    }
    LDL_CHECK(port_refused > 0 && port_refused < 200);
    LDL_CHECK(ldl_port(px, 2, y1, 3) == 3 && ldl_port(px, 0, y1, 3) == -1 && ldl_port(NULL, 2, y1, 3) == -1);

    printf("ldlt: %d updates and %d downdates at n = 8, 16, 24 match full refactorization (err %.1e), add-subtract err %.1e, %d indefinite downdates refused bit for bit, solve residual %.1e, CG agreement %.1e PASS\n",
           updates, downdates, e_step, e_trip, refused, e_solve, e_cg);
    return 0;
}
