#ifndef LLL_KERNEL_C
#define LLL_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <stdint.h>

#define LLL_MAX_N 8
#define LLL_MAX_M 10

__extension__ typedef unsigned __int128 lll_u128;

typedef struct lll_z256_s { int s; uint64_t w[4]; } lll_z256;

static lll_z256 lll_z0(void) { lll_z256 z = {0, {0, 0, 0, 0}}; return z; }

static void lll_znorm(lll_z256 *a) {
    if ((a->w[0] | a->w[1] | a->w[2] | a->w[3]) == 0ULL) a->s = 0;
}

static lll_z256 lll_zi64(int64_t v) {
    lll_z256 z = lll_z0();
    if (v > 0) { z.s = 1; z.w[0] = (uint64_t)v; }
    else if (v < 0) { z.s = -1; z.w[0] = (uint64_t)(-(v + 1)) + 1ULL; }
    return z;
}

static int lll_z2i64(lll_z256 a, int64_t *out) {
    if ((a.w[1] | a.w[2] | a.w[3]) != 0ULL) return -1;
    if (a.s == 0) { *out = 0; return 0; }
    if (a.s > 0) return (a.w[0] > 0x7FFFFFFFFFFFFFFFULL) ? -1 : (*out = (int64_t)a.w[0], 0);
    if (a.w[0] > 0x8000000000000000ULL) return -1;
    *out = (a.w[0] == 0x8000000000000000ULL) ? (-9223372036854775807LL - 1LL) : -(int64_t)a.w[0];
    return 0;
}

static double lll_z2dbl(lll_z256 a) {
    if (a.s == 0) return 0.0;
    double p = 18446744073709551616.0;
    double m = (((double)a.w[3] * p + (double)a.w[2]) * p + (double)a.w[1]) * p + (double)a.w[0];
    return (a.s < 0) ? -m : m;
}

static int lll_zcmpm(const lll_z256 *a, const lll_z256 *b) {
    for (int i = 3; i >= 0; i--) if (a->w[i] != b->w[i]) return (a->w[i] > b->w[i]) ? 1 : -1;
    return 0;
}
static int lll_zcmp(lll_z256 a, lll_z256 b) {
    return (a.s != b.s) ? ((a.s > b.s) ? 1 : -1) : (!a.s ? 0 : a.s * lll_zcmpm(&a, &b));
}

static void lll_zaddm(const uint64_t *a, const uint64_t *b, uint64_t *o) {
    lll_u128 c = 0;
    for (int i = 0; i < 4; i++) { lll_u128 s = (lll_u128)a[i] + b[i] + c; o[i] = (uint64_t)s; c = s >> 64; }
}

static void lll_zsubm(const uint64_t *a, const uint64_t *b, uint64_t *o) {
    uint64_t br = 0ULL;
    for (int i = 0; i < 4; i++) {
        lll_u128 bi = (lll_u128)b[i] + br;
        if ((lll_u128)a[i] >= bi) { o[i] = (uint64_t)((lll_u128)a[i] - bi); br = 0ULL; }
        else { o[i] = (uint64_t)((((lll_u128)1ULL << 64) + a[i]) - bi); br = 1ULL; }
    }
}

static lll_z256 lll_zadd(lll_z256 a, lll_z256 b) {
    if (a.s == 0) return b;
    if (b.s == 0) return a;
    lll_z256 r = lll_z0();
    if (a.s == b.s) { lll_zaddm(a.w, b.w, r.w); r.s = a.s; }
    else {
        int c = lll_zcmpm(&a, &b);
        if (c > 0) { lll_zsubm(a.w, b.w, r.w); r.s = a.s; }
        else if (c < 0) { lll_zsubm(b.w, a.w, r.w); r.s = b.s; }
    }
    lll_znorm(&r); return r;
}

static lll_z256 lll_zsub(lll_z256 a, lll_z256 b) { b.s = -b.s; return lll_zadd(a, b); }

static lll_z256 lll_zmul(lll_z256 a, lll_z256 b) {
    if (!a.s || !b.s) return lll_z0();
    uint64_t acc[8] = {0};
    for (int i = 0; i < 4; i++) {
        lll_u128 c = 0;
        for (int j = 0; j < 4; j++) {
            lll_u128 cur = (lll_u128)a.w[i] * b.w[j] + acc[i + j] + c;
            acc[i + j] = (uint64_t)cur; c = cur >> 64;
        }
        acc[i + 4] = (uint64_t)c;
    }
    lll_z256 r = {a.s * b.s, {acc[0], acc[1], acc[2], acc[3]}};
    lll_znorm(&r); return r;
}

static int lll_zdivm(const lll_z256 *num, const lll_z256 *den, lll_z256 *qo, lll_z256 *ro) {
    if (!den->s) return -1;
    lll_z256 q = lll_z0(), r = lll_z0();
    for (int b = 255; b >= 0; b--) {
        uint64_t top = r.w[3] >> 63, ib = (num->w[b >> 6] >> (b & 63)) & 1ULL;
        r.w[3] = (r.w[3] << 1) | (r.w[2] >> 63); r.w[2] = (r.w[2] << 1) | (r.w[1] >> 63);
        r.w[1] = (r.w[1] << 1) | (r.w[0] >> 63); r.w[0] = (r.w[0] << 1) | ib;
        if (top || lll_zcmpm(&r, den) >= 0) {
            lll_zsubm(r.w, den->w, r.w); q.w[b >> 6] |= (1ULL << (b & 63));
        }
    }
    q.s = 1; r.s = 1; lll_znorm(&q); lll_znorm(&r); *qo = q; *ro = r; return 0;
}

static int lll_zdivex(lll_z256 num, lll_z256 den, lll_z256 *qo) {
    if (!den.s) return -1;
    if (!num.s) { *qo = lll_z0(); return 0; }
    lll_z256 q, r;
    if (lll_zdivm(&num, &den, &q, &r) != 0 || r.s != 0) return -1;
    q.s = !q.s ? 0 : (num.s * den.s); *qo = q; return 0;
}

static int lll_gram(int n, int m, const int64_t *B, lll_z256 *d, lll_z256 lam[LLL_MAX_N][LLL_MAX_N]) {
    lll_z256 one = lll_zi64(1);
    for (int i = 0; i < n; i++) {
        for (int j = 0; j <= i; j++) {
            lll_z256 u = lll_z0();
            for (int c = 0; c < m; c++)
                u = lll_zadd(u, lll_zmul(lll_zi64(B[i * m + c]), lll_zi64(B[j * m + c])));
            for (int r = 0; r < j; r++) {
                lll_z256 num = lll_zsub(lll_zmul(d[r], u), lll_zmul(lam[j][r], lam[i][r]));
                if (lll_zdivex(num, (r == 0) ? one : d[r - 1], &u) != 0) return -3;
            }
            lam[i][j] = u;
            if (i == j) { if (u.s <= 0) return -2; d[i] = u; }
        }
    }
    return 0;
}

static int lll_det_uni(int n, const int64_t *U, int *sgn_out) {
    lll_z256 A[LLL_MAX_N][LLL_MAX_N];
    for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) A[i][j] = lll_zi64(U[i * n + j]);
    lll_z256 prev = lll_zi64(1);
    int flip = 1;
    for (int k = 0; k < n; k++) {
        if (A[k][k].s == 0) {
            int p = -1;
            for (int r = k + 1; r < n; r++) if (A[r][k].s != 0) { p = r; break; }
            if (p < 0) { *sgn_out = 0; return 0; }
            for (int j = k; j < n; j++) { lll_z256 t = A[k][j]; A[k][j] = A[p][j]; A[p][j] = t; }
            flip = -flip;
        }
        for (int i = k + 1; i < n; i++) {
            for (int j = k + 1; j < n; j++) {
                lll_z256 num = lll_zsub(lll_zmul(A[k][k], A[i][j]), lll_zmul(A[i][k], A[k][j]));
                if (lll_zdivex(num, prev, &A[i][j]) != 0) return -1;
            }
            A[i][k] = lll_z0();
        }
        prev = A[k][k];
    }
    prev.s *= flip;
    *sgn_out = (prev.w[0] == 1ULL && (prev.w[1] | prev.w[2] | prev.w[3]) == 0ULL &&
                (prev.s == 1 || prev.s == -1)) ? prev.s : 0;
    return 0;
}

int lll_verify(int n, int m, const int64_t *B_in, const int64_t *B_red, const int64_t *U) {
    if (n < 1 || n > LLL_MAX_N || m < n || m > LLL_MAX_M || !B_in || !B_red || !U) return -1;
    for (int i = 0; i < n; i++) {
        for (int c = 0; c < m; c++) {
            lll_z256 acc = lll_z0();
            for (int k = 0; k < n; k++)
                acc = lll_zadd(acc, lll_zmul(lll_zi64(U[i * n + k]), lll_zi64(B_in[k * m + c])));
            if (lll_zcmp(acc, lll_zi64(B_red[i * m + c])) != 0) return -2;
        }
    }
    int sgn = 0;
    if (lll_det_uni(n, U, &sgn) != 0 || sgn == 0) return -3;

    lll_z256 di[LLL_MAX_N], li[LLL_MAX_N][LLL_MAX_N], dr[LLL_MAX_N], lr[LLL_MAX_N][LLL_MAX_N];
    if (lll_gram(n, m, B_in, di, li) != 0 || lll_gram(n, m, B_red, dr, lr) != 0) return -4;
    if (lll_zcmp(di[n - 1], dr[n - 1]) != 0) return -5;

    lll_z256 one = lll_zi64(1), two = lll_zi64(2), three = lll_zi64(3), four = lll_zi64(4);
    for (int i = 1; i < n; i++) {
        for (int j = 0; j < i; j++) {
            lll_z256 a = lr[i][j]; if (a.s < 0) a.s = 1;
            if (lll_zcmp(lll_zmul(two, a), dr[j]) > 0) return -6;
        }
    }
    for (int k = 1; k < n; k++) {
        lll_z256 dm2 = (k == 1) ? one : dr[k - 2];
        lll_z256 lhs = lll_zmul(three, lll_zmul(dr[k - 1], dr[k - 1]));
        lll_z256 rhs = lll_zmul(four, lll_zadd(lll_zmul(dr[k], dm2),
                                               lll_zmul(lr[k][k - 1], lr[k][k - 1])));
        if (lll_zcmp(lhs, rhs) > 0) return -7;
    }
    return 0;
}

int lll_reduce(int n, int m, const int64_t *B_in, int64_t *B_out, int64_t *U_out) {
    if (n < 1 || n > LLL_MAX_N || m < n || m > LLL_MAX_M || !B_in || !B_out || !U_out) return -1;
    for (int i = 0; i < n * m; i++) B_out[i] = B_in[i];
    for (int i = 0; i < n; i++)
        for (int j = 0; j < n; j++) U_out[i * n + j] = (i == j) ? 1LL : 0LL;

    lll_z256 d[LLL_MAX_N], lam[LLL_MAX_N][LLL_MAX_N];
    if (lll_gram(n, m, B_out, d, lam) != 0) return -2;

    lll_z256 one = lll_zi64(1), two = lll_zi64(2), three = lll_zi64(3), four = lll_zi64(4);
    int k = 1, swaps = 0;
    while (k < n) {
        for (int j = k - 1; j >= 0; j--) {
            lll_z256 mag = lam[k][j]; if (mag.s < 0) mag.s = 1;
            lll_z256 tmag = lll_zmul(two, mag);
            if (lll_zcmp(tmag, d[j]) > 0) {
                lll_z256 num = lll_zadd(tmag, d[j]), den = lll_zmul(two, d[j]), qz, rz;
                if (lll_zdivm(&num, &den, &qz, &rz) != 0) return -2;
                qz.s = (qz.s == 0) ? 0 : lam[k][j].s;
                int64_t q = 0;
                if (lll_z2i64(qz, &q) != 0) return -2;
                if (q != 0) {
                    for (int c = 0; c < m; c++) B_out[k * m + c] -= q * B_out[j * m + c];
                    for (int c = 0; c < n; c++) U_out[k * n + c] -= q * U_out[j * n + c];
                    if (lll_gram(n, m, B_out, d, lam) != 0) return -2;
                }
            }
        }
        lll_z256 dm2 = (k == 1) ? one : d[k - 2];
        lll_z256 lhs = lll_zmul(three, lll_zmul(d[k - 1], d[k - 1]));
        lll_z256 rhs = lll_zmul(four, lll_zadd(lll_zmul(d[k], dm2),
                                               lll_zmul(lam[k][k - 1], lam[k][k - 1])));
        if (lll_zcmp(lhs, rhs) > 0) {
            for (int c = 0; c < m; c++) { int64_t t = B_out[(k - 1) * m + c]; B_out[(k - 1) * m + c] = B_out[k * m + c]; B_out[k * m + c] = t; }
            for (int c = 0; c < n; c++) { int64_t t = U_out[(k - 1) * n + c]; U_out[(k - 1) * n + c] = U_out[k * n + c]; U_out[k * n + c] = t; }
            if (lll_gram(n, m, B_out, d, lam) != 0 || ++swaps > 4096) return -2;
            k = (k > 1) ? (k - 1) : 1;
        } else k++;
    }
    return (lll_verify(n, m, B_in, B_out, U_out) == 0) ? swaps : -2;
}

int lll_selfcheck(void) {
    const int64_t B[16] = {193,877,199,853, 96,436,99,424, 8,36,8,35, 32,145,33,141};
    int64_t R[16], U[16], ni = 0, nr = 0;
    if (lll_reduce(4, 4, B, R, U) < 0 || lll_verify(4, 4, B, R, U) != 0) return 1;
    for (int c = 0; c < 4; c++) { ni += B[c] * B[c]; nr += R[c] * R[c]; }
    return (nr < ni && nr <= 10) ? 0 : 2;
}

static double lll_cx(const double *x, int n, int idx) {
    if (n <= 0 || !x) return 0.0;
    double v = x[idx % n];
    return isfinite(v) ? v : 0.0;
}

int lll_port(const double *x, int n, double *y, int m) {
    if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;

    int64_t B_in[16] = {0}, B_red[16], U[16];
    for (int i = 0; i < 4; i++) {
        double xi = fmod(fabs(lll_cx(x, n, i)), 53.0);
        B_in[i * 4 + i] = 2 + ((int64_t)floor(xi * 3.0) % 5);
        for (int j = i + 1; j < 4; j++) {
            double xij = tanh(lll_cx(x, n, i + j) * 0.5);
            B_in[i * 4 + j] = (int64_t)floor(sin(xij + (double)(i * 3 + j)) * 3.0);
        }
    }
    for (int pass = 0; pass < 4; pass++)
        for (int i = 1; i < 4; i++) {
            int64_t s = 2 + (int64_t)((pass + i) % 3);
            for (int c = 0; c < 4; c++) B_in[i * 4 + c] += s * B_in[(i - 1) * 4 + c];
        }

    int swaps = lll_reduce(4, 4, B_in, B_red, U);
    if (swaps < 0) return -2;

    double n2i = 0.0, n2r = 0.0, had = 1.0;
    for (int c = 0; c < 4; c++) { n2i += (double)B_in[c] * B_in[c]; n2r += (double)B_red[c] * B_red[c]; }
    for (int i = 0; i < 4; i++) {
        double r = 0.0;
        for (int c = 0; c < 4; c++) r += (double)B_red[i * 4 + c] * B_red[i * 4 + c];
        had *= sqrt(r);
    }
    lll_z256 d[LLL_MAX_N], lam[LLL_MAX_N][LLL_MAX_N];
    int sgn = 0;
    if (lll_gram(4, 4, B_red, d, lam) != 0 || lll_det_uni(4, U, &sgn) != 0 || sgn == 0) return -2;
    double cov = sqrt(lll_z2dbl(d[3]));
    double out[6] = {
        sqrt(n2r), sqrt(n2i) / (sqrt(n2r) > 0.0 ? sqrt(n2r) : 1.0),
        cov, had / (cov > 0.0 ? cov : 1.0), (double)swaps, (double)(sgn < 0 ? -sgn : sgn)
    };
    int k = (m < 6) ? m : 6;
    for (int i = 0; i < k; i++) { if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2; y[i] = out[i]; }
    return k;
}

#endif /* LLL_KERNEL_C */
