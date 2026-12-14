/* c85-wilcoxon-welch-rank-calibration: paired Wilcoxon signed-rank, Welch-Satterthwaite t, and Holm-Bonferroni FWER.
 *
 * Non-parametric and unequal-variance statistical gates for superoptimizer kernel evaluation:
 *   1. Exact paired Wilcoxon signed-rank test on nonzero differences d_i = b_i - a_i with mid-rank
 *      tie averaging, exact subset-sum dynamic programming null tail for n <= 20, and continuity-
 *      corrected tie-adjusted normal tail above.
 *   2. Welch-Satterthwaite two-sample unequal-variance t statistic, effective degrees of freedom
 *      nu, and two-sided p-value via continued-fraction regularized incomplete beta I_x(nu/2, 1/2).
 *   3. Holm-Bonferroni step-down adjusted p-values guaranteeing strong FWER <= alpha across m tests. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define WWR_MAX_N 128
#define WWR_MAX_TESTS 64
#define WWR_PORT_K 8

typedef struct {
    int n_nonzero;
    double w_plus;
    double w_minus;
    double p_two_sided;
    int exact_used;
} wwr_wilcoxon_res;

typedef struct {
    double mean_a, mean_b;
    double var_a, var_b;
    double t_stat;
    double df;
    double p_two_sided;
} wwr_welch_res;

/* Regularized incomplete beta I_x(a, b) via Lentz's modified continued fraction (symmetry when x > (a+1)/(a+b+2)). */
static double wwr_betacf(double a, double b, double x)
{
    double qab = a + b, qap = a + 1.0, qam = a - 1.0;
    double c = 1.0, d = 1.0 - qab * x / qap;
    if (fabs(d) < 1e-30) d = 1e-30;
    d = 1.0 / d;
    double h = d;
    for (int m = 1; m <= 200; m++) {
        double m2 = 2.0 * (double)m;
        double aa = (double)m * (b - (double)m) * x / ((qam + m2) * (a + m2));
        d = 1.0 + aa * d; if (fabs(d) < 1e-30) d = 1e-30;
        c = 1.0 + aa / c; if (fabs(c) < 1e-30) c = 1e-30;
        d = 1.0 / d; h *= d * c;
        aa = -(a + (double)m) * (qab + (double)m) * x / ((a + m2) * (qap + m2));
        d = 1.0 + aa * d; if (fabs(d) < 1e-30) d = 1e-30;
        c = 1.0 + aa / c; if (fabs(c) < 1e-30) c = 1e-30;
        d = 1.0 / d;
        double del = d * c;
        h *= del;
        if (fabs(del - 1.0) < 1e-13) break;
    }
    return h;
}

static double wwr_betainc(double a, double b, double x)
{
    if (x <= 0.0) return 0.0;
    if (x >= 1.0) return 1.0;
    double bt = exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * log(x) + b * log(1.0 - x));
    if (x < (a + 1.0) / (a + b + 2.0)) return bt * wwr_betacf(a, b, x) / a;
    return 1.0 - bt * wwr_betacf(b, a, 1.0 - x) / b;
}

/* Welch-Satterthwaite two-sample unequal-variance t-test. Returns 0 on success, -1 on bad args. */
int wwr_welch(const double *a, int na, const double *b, int nb, wwr_welch_res *out)
{
    if (!a || !b || !out || na < 2 || nb < 2 || na > WWR_MAX_N || nb > WWR_MAX_N) return -1;
    double sa = 0.0, sb = 0.0;
    for (int i = 0; i < na; i++) { if (!isfinite(a[i])) return -1; sa += a[i]; }
    for (int i = 0; i < nb; i++) { if (!isfinite(b[i])) return -1; sb += b[i]; }
    double ma = sa / (double)na, mb = sb / (double)nb;
    double va = 0.0, vb = 0.0;
    for (int i = 0; i < na; i++) { double d = a[i] - ma; va += d * d; }
    for (int i = 0; i < nb; i++) { double d = b[i] - mb; vb += d * d; }
    va /= (double)(na - 1);
    vb /= (double)(nb - 1);
    out->mean_a = ma; out->mean_b = mb;
    out->var_a = va; out->var_b = vb;
    double se2 = va / (double)na + vb / (double)nb;
    if (!(se2 > 0.0)) {
        out->t_stat = (ma == mb) ? 0.0 : (ma > mb ? 1e9 : -1e9);
        out->df = (double)(na + nb - 2);
        out->p_two_sided = (ma == mb) ? 1.0 : 0.0;
        return 0;
    }
    double t = (ma - mb) / sqrt(se2);
    double ta = va / (double)na, tb = vb / (double)nb;
    double df = (se2 * se2) / ((ta * ta) / (double)(na - 1) + (tb * tb) / (double)(nb - 1));
    double x = df / (df + t * t);
    double p = wwr_betainc(0.5 * df, 0.5, x);
    if (p < 0.0) p = 0.0;
    if (p > 1.0) p = 1.0;
    out->t_stat = t; out->df = df; out->p_two_sided = p;
    return 0;
}

/* Paired Wilcoxon signed-rank test on differences d[i] = b[i] - a[i]. Returns 0 or -1. */
int wwr_wilcoxon(const double *a, const double *b, int n, wwr_wilcoxon_res *out)
{
    double mag[WWR_MAX_N], rk[WWR_MAX_N];
    int sgn[WWR_MAX_N];
    if (!a || !b || !out || n < 1 || n > WWR_MAX_N) return -1;
    int m = 0;
    for (int i = 0; i < n; i++) {
        if (!isfinite(a[i]) || !isfinite(b[i])) return -1;
        double d = b[i] - a[i];
        if (d == 0.0) continue;
        mag[m] = fabs(d);
        sgn[m] = d > 0.0 ? 1 : -1;
        m++;
    }
    out->n_nonzero = m;
    if (m == 0) { out->w_plus = 0.0; out->w_minus = 0.0; out->p_two_sided = 1.0; out->exact_used = 1; return 0; }
    /* Insertion sort by |d| ascending */
    for (int i = 1; i < m; i++) {
        double mv = mag[i]; int sv = sgn[i]; int j = i - 1;
        while (j >= 0 && mag[j] > mv) { mag[j + 1] = mag[j]; sgn[j + 1] = sgn[j]; j--; }
        mag[j + 1] = mv; sgn[j + 1] = sv;
    }
    double tie_corr = 0.0, wp = 0.0, wm = 0.0;
    int has_ties = 0;
    for (int i = 0; i < m; ) {
        int j = i + 1;
        while (j < m && mag[j] == mag[i]) j++;
        int cnt = j - i;
        if (cnt > 1) { has_ties = 1; tie_corr += (double)cnt * ((double)cnt * (double)cnt - 1.0); }
        double avg_r = 0.5 * (double)(i + 1 + j);
        for (int k = i; k < j; k++) {
            rk[k] = avg_r;
            if (sgn[k] > 0) wp += avg_r; else wm += avg_r;
        }
        i = j;
    }
    out->w_plus = wp; out->w_minus = wm;
    double wmin = wp < wm ? wp : wm;
    if (m <= 20 && !has_ties) {
        /* Exact subset-sum DP over ranks 1..m (max sum = m(m+1)/2 <= 210) */
        int maxs = m * (m + 1) / 2;
        uint64_t dp[212];
        memset(dp, 0, sizeof(dp));
        dp[0] = 1u;
        for (int r = 1; r <= m; r++)
            for (int s = maxs; s >= r; s--) dp[s] += dp[s - r];
        int target = (int)llround(wmin);
        uint64_t tail = 0u;
        for (int s = 0; s <= target && s <= maxs; s++) tail += dp[s];
        double p = 2.0 * (double)tail / (double)((uint64_t)1 << m);
        out->p_two_sided = p > 1.0 ? 1.0 : p;
        out->exact_used = 1;
        return 0;
    }
    double mu = 0.25 * (double)m * (double)(m + 1);
    double var = (double)m * (double)(m + 1) * (2.0 * (double)m + 1.0) / 24.0 - tie_corr / 48.0;
    if (!(var > 0.0)) { out->p_two_sided = 1.0; out->exact_used = 0; return 0; }
    double z = (fabs(wp - mu) - 0.5) / sqrt(var);
    if (z < 0.0) z = 0.0;
    out->p_two_sided = erfc(z / sqrt(2.0));
    out->exact_used = 0;
    (void)rk;
    return 0;
}

/* Holm-Bonferroni step-down adjusted p-values in place (order preserved). Returns 0 or -1. */
int wwr_holm(int m, const double *p_in, double *p_adj)
{
    int ord[WWR_MAX_TESTS];
    if (!p_in || !p_adj || m < 1 || m > WWR_MAX_TESTS) return -1;
    for (int i = 0; i < m; i++) {
        if (!isfinite(p_in[i]) || p_in[i] < 0.0 || p_in[i] > 1.0) return -1;
        ord[i] = i;
    }
    for (int i = 1; i < m; i++) {
        int key = ord[i], j = i - 1;
        while (j >= 0 && p_in[ord[j]] > p_in[key]) { ord[j + 1] = ord[j]; j--; }
        ord[j + 1] = key;
    }
    double running = 0.0;
    for (int k = 0; k < m; k++) {
        double v = p_in[ord[k]] * (double)(m - k);
        if (v > running) running = v;
        if (running > 1.0) running = 1.0;
        p_adj[ord[k]] = running;
    }
    return 0;
}

int wwr_selfcheck(void)
{
    static const double a[8] = { 10.1, 10.3, 9.9, 10.2, 10.0, 10.4, 9.8, 10.1 };
    static const double b[8] = { 12.11, 12.37, 12.03, 12.39, 12.29, 12.77, 12.23, 12.61 };
    wwr_welch_res wr;
    wwr_wilcoxon_res wx;
    if (wwr_welch(a, 8, b, 8, &wr) != 0 || wr.p_two_sided > 1e-6 || wr.t_stat >= 0.0) return 1;
    if (wwr_wilcoxon(a, b, 8, &wx) != 0 || wx.exact_used != 1 || wx.w_plus != 36.0 || wx.w_minus != 0.0) return 2;
    if (fabs(wx.p_two_sided - 2.0 / 256.0) > 1e-12) return 3;
    double ps[4] = { 0.04, 0.01, 0.03, 0.20 }, adj[4];
    if (wwr_holm(4, ps, adj) != 0) return 4;
    if (fabs(adj[1] - 0.04) > 1e-12 || fabs(adj[2] - 0.09) > 1e-12 || fabs(adj[0] - 0.09) > 1e-12 || fabs(adj[3] - 0.20) > 1e-12) return 5;
    if (wwr_welch(a, 1, b, 8, &wr) != -1 || wwr_holm(0, ps, adj) != -1) return 6;
    return 0;
}

/* Port: the excitation constructs two 12-sample timing series and a 4-hypothesis family, computes
 * Welch t/p, exact Wilcoxon W+/p, and Holm-Bonferroni rejection count at alpha = 0.05.
 * y = { n, q_t_stat, q_df, q_welch_p, w_plus, q_wilcoxon_p, holm_rejects, exact_used }. */
int wwr_port(const double *x, int n, double *y, int m)
{
    double a[12], b[12], ps[4], adj[4];
    wwr_welch_res wr;
    wwr_wilcoxon_res wx;
    uint64_t s = 0x7777725F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    double shift = (double)((int)((s >> 12) % 9u) - 4) * 0.5;
    for (int i = 0; i < 12; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        double na_v = (double)((int)((s >> 40) & 0xFFu) - 128) / 256.0;
        double nb_v = (double)((int)((s >> 24) & 0xFFu) - 128) / 256.0;
        a[i] = 10.0 + na_v;
        b[i] = 10.0 + shift + nb_v;
    }
    if (wwr_welch(a, 12, b, 12, &wr) != 0 || wwr_wilcoxon(a, b, 12, &wx) != 0) return -2;
    ps[0] = wr.p_two_sided; ps[1] = wx.p_two_sided; ps[2] = 0.02; ps[3] = 0.35;
    if (wwr_holm(4, ps, adj) != 0) return -2;
    int rej = 0;
    for (int i = 0; i < 4; i++) if (adj[i] <= 0.05) rej++;
    double out[WWR_PORT_K] = {
        12.0,
        floor(wr.t_stat * 64.0 + 0.5),
        floor(wr.df * 64.0 + 0.5),
        floor(wr.p_two_sided * 10000.0 + 0.5),
        floor(wx.w_plus * 2.0 + 0.5),
        floor(wx.p_two_sided * 10000.0 + 0.5),
        (double)rej,
        (double)wx.exact_used
    };
    int k = m < WWR_PORT_K ? m : WWR_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
