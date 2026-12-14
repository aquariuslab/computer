#include <stdio.h>

#define BSG_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t bsg_t_state = 0x8F1BBCDCCA62C1D6u;
static uint32_t bsg_t_rand(void)
{
    bsg_t_state ^= bsg_t_state << 13; bsg_t_state ^= bsg_t_state >> 7; bsg_t_state ^= bsg_t_state << 17;
    return (uint32_t)(bsg_t_state >> 32);
}
static double bsg_t_unit(void) { return (double)(bsg_t_rand() >> 8) / 16777216.0; }

/* n paired timings over workloads of different sizes: candidate = baseline x (1 - gain) x (1 + noise). */
static void bsg_t_pairs(double *base, double *cand, int n, double gain, double spread)
{
    for (int i = 0; i < n; i++) {
        base[i] = 50.0 + 350.0 * bsg_t_unit();
        double noise = spread * (2.0 * bsg_t_unit() - 1.0);
        cand[i] = base[i] * (1.0 - gain) * (1.0 + noise);
    }
}

/* Oracle 1: the null distribution of U by giving m of the m + n ranks to x in every possible way. */
static double bsg_t_mw_ranks(int m, int n, double u)
{
    int total = 0, extreme = 0, all = m + n;
    double mean = 0.5 * m * n, dev = fabs(u - mean);
    for (unsigned mask = 0; mask < (1u << all); mask++) {
        int k = 0, sum = 0;
        for (int r = 0; r < all; r++) if ((mask >> r) & 1u) { k++; sum += r + 1; }
        if (k != m) continue;
        total++;
        if (fabs((double)(sum - m * (m + 1) / 2) - mean) >= dev - 1e-9) extreme++;
    }
    return (double)extreme / (double)total;
}

/* Oracle 2: with ties, the exact permutation distribution of U over every split of the pooled values. */
static double bsg_t_mw_permutation(const double *pool, int m, int n, double u)
{
    int total = 0, extreme = 0, all = m + n;
    double mean = 0.5 * m * n, dev = fabs(u - mean);
    unsigned mask = (1u << m) - 1u;
    while (mask < (1u << all)) {
        double stat = 0.0;
        for (int i = 0; i < all; i++) {
            if (!((mask >> i) & 1u)) continue;
            for (int j = 0; j < all; j++) {
                if ((mask >> j) & 1u) continue;
                stat += pool[i] > pool[j] ? 1.0 : pool[i] == pool[j] ? 0.5 : 0.0;
            }
        }
        total++;
        if (fabs(stat - mean) >= dev - 1e-9) extreme++;
        unsigned low = mask & (0u - mask), ripple = mask + low; /* next mask with as many bits */
        mask = (((ripple ^ mask) >> 2) / low) | ripple;
    }
    return (double)extreme / (double)total;
}

/* Oracle 3: the two-sided t tail as one minus Simpson's rule over the density on [-t, t]. */
static double bsg_t_tail_simpson(double t, double df)
{
    const double pi = 3.14159265358979323846;
    double norm = exp(lgamma(0.5 * (df + 1.0)) - lgamma(0.5 * df)) / sqrt(df * pi), sum = 0.0;
    int panels = 20000;
    double h = 2.0 * t / panels;
    for (int i = 0; i <= panels; i++) {
        double u = -t + i * h, w = (i == 0 || i == panels) ? 1.0 : (i & 1) ? 4.0 : 2.0;
        sum += w * pow(1.0 + u * u / df, -0.5 * (df + 1.0));
    }
    return 1.0 - norm * sum * h / 3.0;
}

int main(void)
{
    static double base[BSG_MAX_N], cand[BSG_MAX_N], other[BSG_MAX_N];
    bsg_interval iv, again, metrics[1];
    double u, p, t, df;
    int exact;

    BSG_CHECK(bsg_selfcheck() == 0);

    /* Same input and seed: the same interval, bit for bit. Another seed: another resampling. */
    bsg_t_pairs(base, cand, 40, 0.10, 0.02);
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 20261214u, 0.95, &iv) == 0);
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 20261214u, 0.95, &again) == 0);
    BSG_CHECK(memcmp(&iv, &again, sizeof(iv)) == 0 && iv.lo <= iv.estimate && iv.estimate <= iv.hi && iv.pairs == 40.0);
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 20261215u, 0.95, &again) == 0);
    BSG_CHECK(again.estimate == iv.estimate && (again.lo != iv.lo || again.hi != iv.hi));

    /* Calibration as the organ does it: the A/A noise of five replicates sets the threshold. */
    double noise = 0.0;
    for (int r = 0; r < 5; r++) {
        bsg_t_pairs(base, cand, 40, 0.0, 0.02);
        BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 100u + (uint64_t)r, 0.95, &iv) == 0);
        if (bsg_aa_noise(&iv) > noise) noise = bsg_aa_noise(&iv);
    }
    double threshold = bsg_threshold(1.0, 3.0, noise);
    BSG_CHECK(noise > 0.0 && threshold >= 1.0 && threshold == (3.0 * noise > 1.0 ? 3.0 * noise : 1.0));
    bsg_rule promote[1] = { { 0, BSG_STAT_CI_LOW, BSG_OP_GT, threshold } };
    bsg_rule reject[1] = { { 0, BSG_STAT_CI_HIGH, BSG_OP_LT, -threshold } };

    /* A true 10 percent gain: the 95 percent interval covers it, and it is promoted. */
    int covered = 0, promoted10 = 0;
    for (int trial = 0; trial < 200; trial++) {
        bsg_t_pairs(base, cand, 40, 0.10, 0.02);
        BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 1000u + (uint64_t)trial, 0.95, metrics) == 0);
        covered += metrics[0].lo <= 10.0 && 10.0 <= metrics[0].hi;
        promoted10 += bsg_decide(metrics, 1, promote, 1, reject, 1) == BSG_PROMOTE;
    }
    BSG_CHECK(covered >= 180 && promoted10 == 200);

    /* A/A: nothing against nothing is never promoted and never rejected. */
    int aa_inconclusive = 0;
    for (int trial = 0; trial < 200; trial++) {
        bsg_t_pairs(base, cand, 40, 0.0, 0.02);
        BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 5000u + (uint64_t)trial, 0.95, metrics) == 0);
        aa_inconclusive += bsg_decide(metrics, 1, promote, 1, reject, 1) == BSG_INCONCLUSIVE;
    }
    BSG_CHECK(aa_inconclusive == 200);

    /* A 20 percent gain is promoted, a 20 percent slowdown rejected. */
    bsg_t_pairs(base, cand, 40, 0.20, 0.02);
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 77u, 0.95, metrics) == 0);
    BSG_CHECK(bsg_decide(metrics, 1, promote, 1, reject, 1) == BSG_PROMOTE && metrics[0].share_improved == 1.0);
    /* negative_control: the same timings with the pairing shifted by one lose the promotion. */
    for (int i = 0; i < 40; i++) other[i] = cand[(i + 1) % 40];
    BSG_CHECK(bsg_paired_bootstrap(base, other, 40, 400, 77u, 0.95, metrics) == 0);
    int shuffled = bsg_decide(metrics, 1, promote, 1, reject, 1);
    BSG_CHECK(shuffled != BSG_PROMOTE && metrics[0].hi - metrics[0].lo > 10.0);
    bsg_t_pairs(base, cand, 40, -0.20, 0.02);
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 78u, 0.95, metrics) == 0);
    BSG_CHECK(bsg_decide(metrics, 1, promote, 1, reject, 1) == BSG_REJECT);
    /* negative_control: one pair, a zero baseline, a bad confidence and an absent metric are errors. */
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 1, 400, 1u, 0.95, metrics) == -1);
    base[3] = 0.0;
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 1u, 0.95, &iv) == -1);
    base[3] = 100.0;
    BSG_CHECK(bsg_paired_bootstrap(base, cand, 40, 400, 1u, 1.0, &iv) == -1);
    reject[0].metric = 2;
    BSG_CHECK(bsg_decide(metrics, 1, promote, 1, reject, 1) == BSG_ERROR);
    reject[0].metric = 0;

    /* Mann-Whitney without ties: the dynamic programme equals the enumeration of rank assignments. */
    static const int shapes[4][2] = { { 3, 4 }, { 5, 6 }, { 6, 7 }, { 7, 8 } };
    int mw_cases = 0;
    double mw_worst = 0.0;
    for (int c = 0; c < 24; c++) {
        int m = shapes[c % 4][0], n = shapes[c % 4][1], perm[15];
        for (int i = 0; i < m + n; i++) perm[i] = i;
        for (int i = m + n - 1; i > 0; i--) { int j = (int)(bsg_t_rand() % (uint32_t)(i + 1)), s = perm[i]; perm[i] = perm[j]; perm[j] = s; }
        for (int i = 0; i < m; i++) base[i] = 1.5 * perm[i];
        for (int i = 0; i < n; i++) cand[i] = 1.5 * perm[m + i];
        BSG_CHECK(bsg_mann_whitney(base, m, cand, n, &u, &p, &exact) == 0 && exact == 1);
        double want = bsg_t_mw_ranks(m, n, u);
        if (fabs(p - want) > mw_worst) mw_worst = fabs(p - want);
        mw_cases++;
    }
    BSG_CHECK(mw_worst < 1e-12);

    /* With ties: the corrected normal approximation against the exact permutation distribution of
     * all 48620 splits of 18 pooled values, where a decision is made (exact p at most 0.2). */
    double tie_worst = 0.0;
    int tie_cases = 0;
    for (int c = 0; c < 16; c++) {
        double pool[18];
        for (int i = 0; i < 18; i++) pool[i] = (double)(bsg_t_rand() % 6u) + (i < 9 ? 0.0 : 1.0 + (double)(c % 3));
        BSG_CHECK(bsg_mann_whitney(pool, 9, pool + 9, 9, &u, &p, &exact) == 0 && exact == 0);
        double want = bsg_t_mw_permutation(pool, 9, 9, u);
        if (want > 0.2) continue;
        if (fabs(p - want) > tie_worst) tie_worst = fabs(p - want);
        tie_cases++;
    }
    BSG_CHECK(tie_cases >= 8 && tie_worst < 0.02);

    /* Welch: closed forms, table points and an independent integration of the density. */
    static const double wx[5] = { 1.0, 2.0, 3.0, 4.0, 5.0 }, wy[6] = { 2.0, 4.0, 6.0, 8.0, 10.0, 12.0 };
    BSG_CHECK(bsg_welch(wx, 5, wy, 6, &t, &df, &p) == 0);
    BSG_CHECK(fabs(t + 4.0 / sqrt(17.0 / 6.0)) < 1e-12 && fabs(df - 5780.0 / 829.0) < 1e-12);
    BSG_CHECK(fabs(p - bsg_t_tail_simpson(fabs(t), df)) < 1e-9);
    static const double table[7][3] = { { 12.706, 1.0, 0.05 }, { 4.303, 2.0, 0.05 }, { 2.228, 10.0, 0.05 }, { 2.086, 20.0, 0.05 },
                                        { 3.169, 10.0, 0.01 }, { 1.812, 10.0, 0.10 }, { 1.960, 1e6, 0.05 } };
    for (int i = 0; i < 7; i++) BSG_CHECK(fabs(bsg_student_two_sided(table[i][0], table[i][1]) - table[i][2]) < 1e-3);
    double tail_worst = 0.0;
    for (int i = 0; i < 9; i++) {
        double tt = 0.5 + 1.75 * (i % 3), dd = i < 3 ? 3.0 : i < 6 ? 7.5 : 30.0;
        double gap = fabs(bsg_student_two_sided(tt, dd) - bsg_t_tail_simpson(tt, dd));
        if (gap > tail_worst) tail_worst = gap;
    }
    BSG_CHECK(tail_worst < 1e-9);
    /* negative_control: Welch on two constant samples has no scale and is refused. */
    for (int i = 0; i < 8; i++) { base[i] = 5.0; cand[i] = 6.0; }
    BSG_CHECK(bsg_welch(base, 8, cand, 8, &t, &df, &p) == -1 && bsg_welch(base, 1, cand, 8, &t, &df, &p) == -1);

    /* The invariant shared with the timing auditor: separated classes give |t| > 5, identical ones do not. */
    for (int i = 0; i < 64; i++) { base[i] = 100.0 + 4.0 * (bsg_t_unit() - 0.5); cand[i] = 110.0 + 4.0 * (bsg_t_unit() - 0.5); other[i] = 100.0 + 4.0 * (bsg_t_unit() - 0.5); }
    BSG_CHECK(bsg_welch(base, 64, cand, 64, &t, &df, &p) == 0 && fabs(t) > 5.0 && p < 1e-9);
    double t_same;
    BSG_CHECK(bsg_welch(base, 64, other, 64, &t_same, &df, &p) == 0 && fabs(t_same) < 5.0);
    BSG_CHECK(bsg_mann_whitney(base, 64, cand, 64, &u, &p, &exact) == 0 && u == 0.0 && !exact && p < 1e-9);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[BSG_PORT_K], y2[BSG_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)((int)(bsg_t_rand() % 2001u) - 1000) / 1000.0;
    BSG_CHECK(bsg_port(x, 32, y1, BSG_PORT_K) == BSG_PORT_K && bsg_port(x, 32, y2, BSG_PORT_K) == BSG_PORT_K);
    for (int i = 0; i < BSG_PORT_K; i++) BSG_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
    BSG_CHECK(y1[1] == 24.0 && y1[3] <= y1[4] && fabs(y1[2] - 0.1 * y1[6]) < 1.0);
    x[5] = 123456.789;
    BSG_CHECK(bsg_port(x, 32, y2, 3) == 3 && bsg_port(x, 0, y2, 3) == -1 && bsg_port(x, 32, NULL, 3) == -1);

    printf("speedup-gate: 10%% gain covered by the 95%% interval in %d/200 trials and promoted in %d/200, A/A inconclusive in %d/200 at threshold %.3f%%, +20%% promoted, shifted pairing %s, -20%% rejected, exact U equals enumeration on %d cases (worst %.1e), tie-corrected normal within %.4f of the permutation p on %d tied cases, t tail within %.1e of Simpson PASS\n",
           covered, promoted10, aa_inconclusive, threshold, shuffled == BSG_INCONCLUSIVE ? "inconclusive" : "rejected", mw_cases, mw_worst, tie_worst, tie_cases, tail_worst);
    return 0;
}
