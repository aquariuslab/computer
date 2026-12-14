/* c85-bootstrap-speedup-verdict-gate: is the candidate faster, by rules written before measuring.
 * Paired timings give per-pair improvements in percent (positive is faster). The estimate is
 * their median; its interval is the percentile interval of medians of pairs resampled under
 * splitmix64 (one input and seed: one interval, bit for bit). Threshold = max(floor, multiplier
 * x A/A noise). Reject when any reject rule holds, else promote when every promote rule holds,
 * else inconclusive. Mann-Whitney's U and Welch's t are cross-checks. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define BSG_MAX_N 256
#define BSG_MAX_ITERS 4000
#define BSG_MW_EXACT 12
#define BSG_MW_SUM 223
#define BSG_PORT_N 24
#define BSG_PORT_K 8

enum { BSG_STAT_ESTIMATE, BSG_STAT_CI_LOW, BSG_STAT_CI_HIGH };
enum { BSG_OP_LT, BSG_OP_LE, BSG_OP_GT, BSG_OP_GE, BSG_OP_EQ };
enum { BSG_ERROR = -2, BSG_REJECT = -1, BSG_INCONCLUSIVE = 0, BSG_PROMOTE = 1 };

/* Percent, positive is faster. Five doubles, no padding: equal intervals have equal bytes. */
typedef struct { double estimate, lo, hi, share_improved, pairs; } bsg_interval;
typedef struct { int metric, stat, op; double value; } bsg_rule;

static uint64_t bsg_next(uint64_t *s)
{
    uint64_t z = (*s += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return z ^ (z >> 31);
}

static int bsg_index(uint64_t *s, int n)
{
    uint64_t limit = UINT64_MAX - UINT64_MAX % (uint64_t)n, v;
    do { v = bsg_next(s); } while (v >= limit);
    return (int)(v % (uint64_t)n);
}

static void bsg_sort(double *v, int n)
{
    for (int gap = n / 2; gap > 0; gap = gap == 2 ? 1 : (gap * 5) / 11) {
        for (int i = gap; i < n; i++) {
            double t = v[i];
            int j = i;
            for (; j >= gap && v[j - gap] > t; j -= gap) v[j] = v[j - gap];
            v[j] = t;
        }
    }
}

/* Linear interpolation between order statistics, 0 < p < 1. */
static double bsg_quantile(const double *sorted, int n, double p)
{
    double h = (n - 1) * p;
    int lo = (int)floor(h);
    if (lo + 1 >= n) return sorted[n - 1];
    double step = (h - lo) * (sorted[lo + 1] - sorted[lo]);
    return sorted[lo] + step;
}

static double bsg_median(double *v, int n)
{
    bsg_sort(v, n);
    return bsg_quantile(v, n, 0.5);
}

/* 0, or -1: fewer than 2 pairs, a zero or non-finite sample, a setting out of range. */
int bsg_paired_bootstrap(const double *base, const double *cand, int n, int iters, uint64_t seed, double conf, bsg_interval *out)
{
    double pairs[BSG_MAX_N], v[BSG_MAX_N], boot[BSG_MAX_ITERS];
    int improved = 0;
    if (!base || !cand || !out || n < 2 || n > BSG_MAX_N || iters < 1 || iters > BSG_MAX_ITERS || !(conf > 0.0 && conf < 1.0)) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(base[i]) || !isfinite(cand[i]) || base[i] == 0.0) return -1;
        double change = (cand[i] - base[i]) / base[i];
        v[i] = pairs[i] = -100.0 * change;
        improved += pairs[i] > 0.0;
    }
    out->pairs = n;
    out->share_improved = (double)improved / n;
    out->estimate = bsg_median(v, n);
    for (int it = 0; it < iters; it++) {
        for (int i = 0; i < n; i++) v[i] = pairs[bsg_index(&seed, n)];
        boot[it] = bsg_median(v, n);
    }
    bsg_sort(boot, iters);
    double tail = (1.0 - conf) / 2.0;
    out->lo = bsg_quantile(boot, iters, tail);
    out->hi = bsg_quantile(boot, iters, 1.0 - tail);
    return 0;
}

/* A/A noise: the larger of the apparent change and half the interval. */
double bsg_aa_noise(const bsg_interval *aa)
{
    double apparent = fabs(aa->estimate), half = 0.5 * (aa->hi - aa->lo);
    return apparent > half ? apparent : half;
}

double bsg_threshold(double floor_pct, double multiplier, double noise_pct)
{
    double scaled = multiplier * noise_pct;
    return scaled > floor_pct ? scaled : floor_pct;
}

static int bsg_holds(const bsg_interval *m, int n, const bsg_rule *r, int *err)
{
    if (r->metric < 0 || r->metric >= n || r->stat < 0 || r->stat > BSG_STAT_CI_HIGH || r->op < 0 || r->op > BSG_OP_EQ) return *err = 1, 0;
    const bsg_interval *iv = &m[r->metric];
    double a = r->stat == BSG_STAT_CI_LOW ? iv->lo : r->stat == BSG_STAT_CI_HIGH ? iv->hi : iv->estimate, v = r->value;
    return r->op == BSG_OP_LT ? a < v : r->op == BSG_OP_LE ? a <= v : r->op == BSG_OP_GT ? a > v : r->op == BSG_OP_GE ? a >= v : a == v;
}

/* A rule naming a metric, statistic or operator that is not there is an error, never a pass. */
int bsg_decide(const bsg_interval *metrics, int n_metrics, const bsg_rule *promote, int np, const bsg_rule *reject, int nr)
{
    int err = 0, any_reject = 0, all_promote = np > 0;
    if (!metrics || n_metrics < 1 || np < 0 || nr < 0 || (np > 0 && !promote) || (nr > 0 && !reject)) return BSG_ERROR;
    for (int i = 0; i < nr; i++) any_reject |= bsg_holds(metrics, n_metrics, &reject[i], &err);
    for (int i = 0; i < np; i++) all_promote &= bsg_holds(metrics, n_metrics, &promote[i], &err);
    return err ? BSG_ERROR : any_reject ? BSG_REJECT : all_promote ? BSG_PROMOTE : BSG_INCONCLUSIVE;
}

/* U counts the pairs with x above y (a tie counts one half). Two-sided p: exact from the null
 * rank-sum distribution when nothing is tied and both samples have at most 12 values, else the
 * normal approximation with tie and continuity corrections. */
int bsg_mann_whitney(const double *x, int nx, const double *y, int ny, double *u_out, double *p_out, int *exact_out)
{
    double u = 0.0, ties = 0.0;
    if (!x || !y || !u_out || !p_out || !exact_out || nx < 1 || ny < 1 || nx > BSG_MAX_N || ny > BSG_MAX_N) return -1;
    int n = nx + ny;
    for (int i = 0; i < nx; i++)
        for (int j = 0; j < ny; j++) u += x[i] > y[j] ? 1.0 : x[i] == y[j] ? 0.5 : 0.0;
    for (int i = 0; i < n; i++) { /* a tie group of t adds t^3 - t: each member t^2 - 1 */
        double vi = i < nx ? x[i] : y[i - nx], same = 0.0;
        for (int j = 0; j < n; j++) same += vi == (j < nx ? x[j] : y[j - nx]);
        ties += same * same - 1.0;
    }
    double mean = 0.5 * nx * ny, dev = fabs(u - mean);
    *u_out = u;
    *exact_out = ties == 0.0 && nx <= BSG_MW_EXACT && ny <= BSG_MW_EXACT;
    if (*exact_out) {
        uint64_t ways[BSG_MW_EXACT + 1][BSG_MW_SUM]; /* [k][s]: k of the ranks 1..n summing to s */
        double total = 0.0, extreme = 0.0;
        int least = nx * (nx + 1) / 2;
        memset(ways, 0, sizeof(ways));
        ways[0][0] = 1;
        for (int r = 1; r <= n; r++)
            for (int k = r < nx ? r : nx; k >= 1; k--)
                for (int s = BSG_MW_SUM - 1; s >= r; s--) ways[k][s] += ways[k - 1][s - r];
        for (int s = least; s < BSG_MW_SUM; s++) {
            total += ways[nx][s];
            if (fabs((s - least) - mean) >= dev - 1e-9) extreme += ways[nx][s];
        }
        *p_out = extreme / total;
        return 0;
    }
    double nn = n, var = nx * ny / 12.0 * ((nn + 1.0) - ties / (nn * (nn - 1.0)));
    double z = var > 0.0 ? (dev - 0.5) / sqrt(var) : 0.0;
    *p_out = z > 0.0 ? erfc(z / sqrt(2.0)) : 1.0;
    return 0;
}

static double bsg_guard(double v)
{
    return fabs(v) < 1e-300 ? 1e-300 : v;
}

/* Continued fraction of the incomplete beta function (modified Lentz). */
static double bsg_beta_fraction(double a, double b, double x)
{
    double c = 1.0, d = 1.0 / bsg_guard(1.0 - (a + b) * x / (a + 1.0)), h = d;
    for (int m = 1; m <= 400; m++) {
        double m2 = 2.0 * m, even = m * (b - m) * x / ((a + m2 - 1.0) * (a + m2));
        double odd = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1.0)), step;
        d = 1.0 / bsg_guard(1.0 + even * d);
        c = bsg_guard(1.0 + even / c);
        h *= d * c;
        d = 1.0 / bsg_guard(1.0 + odd * d);
        c = bsg_guard(1.0 + odd / c);
        step = d * c;
        h *= step;
        if (fabs(step - 1.0) < 1e-15) break;
    }
    return h;
}

/* Two-sided tail of Student's t: the regularised incomplete beta I_x(df/2, 1/2), x = df/(df + t^2). */
double bsg_student_two_sided(double t, double df)
{
    double a = 0.5 * df, b = 0.5, x = df / (df + t * t);
    if (!(x < 1.0)) return 1.0;
    double front = exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * log(x) + b * log(1.0 - x));
    if (x < (a + 1.0) / (a + b + 2.0)) return front * bsg_beta_fraction(a, b, x) / a;
    return 1.0 - front * bsg_beta_fraction(b, a, 1.0 - x) / b;
}

/* Welch's t with Welch-Satterthwaite degrees of freedom; -1 when undefined. */
int bsg_welch(const double *x, int nx, const double *y, int ny, double *t_out, double *df_out, double *p_out)
{
    double mx = 0.0, my = 0.0, vx = 0.0, vy = 0.0;
    if (!x || !y || !t_out || !df_out || !p_out || nx < 2 || ny < 2) return -1;
    for (int i = 0; i < nx; i++) mx += x[i];
    for (int i = 0; i < ny; i++) my += y[i];
    mx /= nx;
    my /= ny;
    for (int i = 0; i < nx; i++) { double d = x[i] - mx, sq = d * d; vx += sq; }
    for (int i = 0; i < ny; i++) { double d = y[i] - my, sq = d * d; vy += sq; }
    double ax = vx / (nx - 1) / nx, ay = vy / (ny - 1) / ny, se2 = ax + ay;
    if (!(se2 > 0.0)) return -1;
    double qx = ax * ax / (nx - 1), qy = ay * ay / (ny - 1);
    *t_out = (mx - my) / sqrt(se2);
    *df_out = se2 * se2 / (qx + qy);
    *p_out = bsg_student_two_sided(*t_out, *df_out);
    return 0;
}

int bsg_selfcheck(void)
{
    static const double base[4] = { 10.0, 20.0, 30.0, 40.0 }, fast[4] = { 9.0, 18.0, 27.0, 36.0 }, lo3[3] = { 1.0, 2.0, 3.0 }, hi3[3] = { 4.0, 5.0, 6.0 };
    static const bsg_rule promote[1] = { { 0, BSG_STAT_CI_LOW, BSG_OP_GT, 5.0 } }, reject[1] = { { 0, BSG_STAT_CI_HIGH, BSG_OP_LT, -5.0 } };
    bsg_interval a, b;
    double u, p, t, df;
    int exact;
    if (bsg_paired_bootstrap(base, fast, 4, 200, 7u, 0.95, &a) != 0 || bsg_paired_bootstrap(base, fast, 4, 200, 7u, 0.95, &b) != 0) return 1;
    if (memcmp(&a, &b, sizeof(a)) != 0 || a.estimate != 10.0 || a.lo != 10.0 || a.hi != 10.0) return 2;
    if (bsg_decide(&a, 1, promote, 1, reject, 1) != BSG_PROMOTE || bsg_decide(&a, 0, promote, 1, reject, 1) != BSG_ERROR) return 3;
    if (bsg_paired_bootstrap(fast, base, 4, 200, 7u, 0.95, &b) != 0 || bsg_decide(&b, 1, promote, 1, reject, 1) != BSG_REJECT) return 4;
    if (bsg_mann_whitney(lo3, 3, hi3, 3, &u, &p, &exact) != 0 || u != 0.0 || !exact || fabs(p - 0.1) > 1e-12) return 5;
    if (fabs(bsg_student_two_sided(2.228, 10.0) - 0.05) > 1e-3) return 6;
    if (bsg_welch(lo3, 3, hi3, 3, &t, &df, &p) != 0 || fabs(t + 3.0 / sqrt(2.0 / 3.0)) > 1e-12 || fabs(df - 4.0) > 1e-12) return 7;
    return 0;
}

static double bsg_grid(double v)
{
    return (double)llround(v * 1e6) / 1e6;
}

/* Port: the excitation on a 2^-16 grid seeds 24 paired timings with one true gain of -10 to +30
 * percent. y = { verdict, pairs, estimate, low, high, pairs improved, gain in tenths of a
 * percent, interval width }, floats on a 1e-6 grid. */
int bsg_port(const double *x, int n, double *y, int m)
{
    static const bsg_rule promote[1] = { { 0, BSG_STAT_CI_LOW, BSG_OP_GT, 1.5 } }, reject[1] = { { 0, BSG_STAT_CI_HIGH, BSG_OP_LT, -1.5 } };
    double base[BSG_PORT_N], cand[BSG_PORT_N], out[BSG_PORT_K];
    bsg_interval iv;
    uint64_t s = 0x6A09E667F3BCC909u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 29;
    }
    int tenths = (int)(bsg_next(&s) % 401u) - 100;
    double keep = 1.0 - tenths / 1000.0;
    for (int i = 0; i < BSG_PORT_N; i++) {
        base[i] = 64.0 + (double)(bsg_next(&s) % 4096u) / 64.0;
        double jitter = 1.0 + ((int)(bsg_next(&s) % 2001u) - 1000) / 100000.0;
        cand[i] = base[i] * keep * jitter;
    }
    if (bsg_paired_bootstrap(base, cand, BSG_PORT_N, 200, s, 0.95, &iv) != 0) return -2;
    int verdict = bsg_decide(&iv, 1, promote, 1, reject, 1);
    if (iv.lo > iv.hi || verdict == BSG_ERROR || (verdict == BSG_PROMOTE) != (iv.lo > 1.5)) return -2;
    out[0] = verdict; out[1] = iv.pairs; out[2] = bsg_grid(iv.estimate); out[3] = bsg_grid(iv.lo);
    out[4] = bsg_grid(iv.hi); out[5] = (double)llround(iv.share_improved * BSG_PORT_N); out[6] = tenths;
    out[7] = bsg_grid(iv.hi - iv.lo);
    int k = m < BSG_PORT_K ? m : BSG_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
