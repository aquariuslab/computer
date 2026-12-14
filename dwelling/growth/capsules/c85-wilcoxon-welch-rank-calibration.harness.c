#include <stdio.h>

#define WWR_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t wwr_t_rng = 0xBB67AE8584CAA73Bu;
static double wwr_t_u01(void)
{
    wwr_t_rng ^= wwr_t_rng << 13; wwr_t_rng ^= wwr_t_rng >> 7; wwr_t_rng ^= wwr_t_rng << 17;
    return (double)(wwr_t_rng >> 11) * (1.0 / 9007199254740992.0);
}

/* Brute-force 2^m enumeration oracle for exact Wilcoxon signed-rank two-sided p-value (m <= 14). */
static double wwr_t_wilcoxon_oracle(int m, double w_obs)
{
    int total = 1 << m, hit = 0;
    double wmin = w_obs;
    double maxs = 0.5 * (double)m * (double)(m + 1);
    if (maxs - wmin < wmin) wmin = maxs - wmin;
    for (int mask = 0; mask < total; mask++) {
        double s = 0.0;
        for (int r = 1; r <= m; r++) if ((mask >> (r - 1)) & 1) s += (double)r;
        if (s <= wmin + 1e-12) hit++;
    }
    double p = 2.0 * (double)hit / (double)total;
    return p > 1.0 ? 1.0 : p;
}

/* Independent composite Simpson integration of Student's t density for Welch p-value verification. */
static double wwr_t_student_p(double t_abs, double df)
{
    int steps = 2000;
    double h = t_abs / (double)steps;
    double c = exp(lgamma(0.5 * (df + 1.0)) - lgamma(0.5 * df)) / sqrt(df * 3.14159265358979323846);
    double sum = 0.0;
    for (int i = 0; i <= steps; i++) {
        double x = (double)i * h;
        double f = pow(1.0 + (x * x) / df, -0.5 * (df + 1.0));
        double w = (i == 0 || i == steps) ? 1.0 : ((i & 1) ? 4.0 : 2.0);
        sum += w * f;
    }
    double cdf_mid = 2.0 * c * sum * h / 3.0;
    double p = 1.0 - cdf_mid;
    return p < 0.0 ? 0.0 : p;
}

int main(void)
{
    wwr_welch_res wr;
    wwr_wilcoxon_res wx;
    double worst_wilc = 0.0, worst_welch = 0.0;

    WWR_CHECK(wwr_selfcheck() == 0);

    /* 1. Exact Wilcoxon signed-rank DP vs 2^m exhaustive enumeration across m = 5..14 (100 random trials). */
    for (int trial = 0; trial < 100; trial++) {
        int n = 5 + (trial % 10);
        double a[16], b[16];
        for (int i = 0; i < n; i++) {
            a[i] = 10.0;
            /* Distinct non-zero offsets to guarantee untied exact branch */
            double d = (double)(i + 1) * 0.37 + 0.01 * (double)(trial % 7);
            if (wwr_t_u01() < 0.45) d = -d;
            b[i] = a[i] + d;
        }
        WWR_CHECK(wwr_wilcoxon(a, b, n, &wx) == 0 && wx.exact_used == 1 && wx.n_nonzero == n);
        WWR_CHECK(fabs(wx.w_plus + wx.w_minus - 0.5 * (double)n * (double)(n + 1)) < 1e-12);
        double p_ref = wwr_t_wilcoxon_oracle(n, wx.w_plus);
        double err = fabs(wx.p_two_sided - p_ref);
        if (err > worst_wilc) worst_wilc = err;
        WWR_CHECK(err < 1e-12);
    }

    /* 2. Welch-Satterthwaite unequal-variance t-test vs Simpson numerical integration (60 trials). */
    for (int trial = 0; trial < 60; trial++) {
        int na = 6 + (trial % 15), nb = 8 + ((trial * 3) % 15);
        double a[32], b[32];
        double shift = (trial % 3 == 0) ? 0.0 : (trial % 3 == 1 ? 1.2 : -2.0);
        for (int i = 0; i < na; i++) a[i] = (wwr_t_u01() + wwr_t_u01() + wwr_t_u01() - 1.5) * 1.0;
        for (int i = 0; i < nb; i++) b[i] = shift + (wwr_t_u01() + wwr_t_u01() + wwr_t_u01() - 1.5) * 2.4;
        WWR_CHECK(wwr_welch(a, na, b, nb, &wr) == 0);
        WWR_CHECK(wr.df >= (double)(na < nb ? na : nb) - 1.0 - 1e-9 && wr.df <= (double)(na + nb - 2) + 1e-9);
        double p_ref = wwr_t_student_p(fabs(wr.t_stat), wr.df);
        double err = fabs(wr.p_two_sided - p_ref);
        if (err > worst_welch) worst_welch = err;
        WWR_CHECK(err < 1e-7);
    }

    /* 3. Holm-Bonferroni monotonicity, bounding, and FWER calibration under global null (500 families). */
    int false_families = 0;
    for (int fam = 0; fam < 500; fam++) {
        double p[12], adj[12];
        for (int i = 0; i < 12; i++) p[i] = wwr_t_u01();
        WWR_CHECK(wwr_holm(12, p, adj) == 0);
        int any = 0;
        for (int i = 0; i < 12; i++) {
            WWR_CHECK(adj[i] >= p[i] - 1e-15 && adj[i] <= 1.0);
            if (adj[i] <= 0.05) any = 1;
        }
        false_families += any;
        /* Order preservation: p[i] < p[j] => adj[i] <= adj[j] */
        for (int i = 0; i < 12; i++)
            for (int j = 0; j < 12; j++)
                if (p[i] < p[j]) WWR_CHECK(adj[i] <= adj[j] + 1e-15);
    }
    /* Under global null at alpha=0.05, empirical FWER over 500 families stays well under 0.10 */
    WWR_CHECK(false_families <= 45);

    /* 4. negative_control: NaN inputs, out-of-range p-values, and n < 2 for Welch must be refused;
     *    identical A/A distributions must not reject at alpha = 0.05. */
    double same[8] = { 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0 };
    WWR_CHECK(wwr_welch(same, 8, same, 8, &wr) == 0 && wr.p_two_sided == 1.0);
    WWR_CHECK(wwr_wilcoxon(same, same, 8, &wx) == 0 && wx.p_two_sided == 1.0 && wx.n_nonzero == 0);
    double bad_p[2] = { -0.01, 0.5 }, out_p[2];
    WWR_CHECK(wwr_holm(2, bad_p, out_p) == -1);
    bad_p[0] = 1.01;
    WWR_CHECK(wwr_holm(2, bad_p, out_p) == -1);
    double nan_v[2] = { 0.0 / 0.0, 1.0 };
    WWR_CHECK(wwr_welch(nan_v, 2, same, 2, &wr) == -1 && wwr_wilcoxon(nan_v, same, 2, &wx) == -1);

    /* 5. Composition port checks. */
    double px[32], y1[WWR_PORT_K], y2[WWR_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = wwr_t_u01() * 2.0 - 1.0;
        WWR_CHECK(wwr_port(px, 32, y1, WWR_PORT_K) == WWR_PORT_K && wwr_port(px, 32, y2, WWR_PORT_K) == WWR_PORT_K);
        for (int i = 0; i < WWR_PORT_K; i++) WWR_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        WWR_CHECK(y1[0] == 12.0 && y1[6] >= 0.0 && y1[6] <= 4.0);
    }
    WWR_CHECK(wwr_port(px, 2, y1, 4) == 4 && wwr_port(NULL, 2, y1, 4) == -1 && wwr_port(px, 0, y1, 4) == -1);

    printf("wilcoxon-welch: 100 exact Wilcoxon tests match 2^m enumeration (err %.1e), 60 Welch unequal-variance tests match Simpson quadrature (err %.1e), 500 Holm-Bonferroni null families FWER=%d/500, NaN and out-of-range inputs refused PASS\n",
           worst_wilc, worst_welch, false_families);
    return 0;
}
