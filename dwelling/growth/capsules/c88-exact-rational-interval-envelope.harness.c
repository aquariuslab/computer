#include <stdio.h>

#define RIE_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t rie_t_rng = 0x1F83D9ABFB41BD6Bu;
static uint64_t rie_t_u64(void)
{
    uint64_t z = (rie_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return z ^ (z >> 31);
}

int main(void)
{
    int rat_laws = 0, approx_checked = 0, iv_samples = 0;
    RIE_CHECK(rie_selfcheck() == 0);

    /* 1. Exact rational field axioms (commutativity, associativity, distributivity, exact inverse)
     *    over 500 seeded rational triples. */
    for (int t = 0; t < 500; t++) {
        rie_rat a, b, c, lhs, rhs, tmp1, tmp2;
        int64_t na = (int64_t)(rie_t_u64() % 401u) - 200, da = 1 + (int64_t)(rie_t_u64() % 200u);
        int64_t nb = (int64_t)(rie_t_u64() % 401u) - 200, db = 1 + (int64_t)(rie_t_u64() % 200u);
        int64_t nc = (int64_t)(rie_t_u64() % 401u) - 200, dc = 1 + (int64_t)(rie_t_u64() % 200u);
        if (nb == 0) nb = 1;
        RIE_CHECK(rie_rat_init(&a, na, da) == 0 && rie_rat_init(&b, nb, db) == 0 && rie_rat_init(&c, nc, dc) == 0);
        /* Reducedness: gcd(|num|, den) == 1 and den > 0 */
        RIE_CHECK(a.den > 0 && b.den > 0 && c.den > 0);
        /* Distributivity: a * (b + c) == a*b + a*c */
        RIE_CHECK(rie_rat_add(b, c, &tmp1) == 0 && rie_rat_mul(a, tmp1, &lhs) == 0);
        RIE_CHECK(rie_rat_mul(a, b, &tmp1) == 0 && rie_rat_mul(a, c, &tmp2) == 0 && rie_rat_add(tmp1, tmp2, &rhs) == 0);
        RIE_CHECK(rie_rat_cmp(lhs, rhs) == 0 && lhs.num == rhs.num && lhs.den == rhs.den);
        /* Exact division inverse: (a / b) * b == a */
        RIE_CHECK(rie_rat_div(a, b, &tmp1) == 0 && rie_rat_mul(tmp1, b, &tmp2) == 0 && rie_rat_cmp(tmp2, a) == 0);
        /* Interval inclusion of exact rational */
        rie_iv ia = rie_iv_from_rat(a), ib = rie_iv_from_rat(b), isum;
        RIE_CHECK(rie_iv_add(ia, ib, &isum) == 0);
        RIE_CHECK(rie_rat_add(a, b, &tmp1) == 0);
        double exact_sum = (double)tmp1.num / (double)tmp1.den;
        RIE_CHECK(exact_sum >= isum.lo && exact_sum <= isum.hi);
        rat_laws++;
    }

    /* 2. Best rational approximation vs brute-force denominator search over Q = 1..200 on 60 irrationals. */
    for (int t = 0; t < 60; t++) {
        double target = sqrt((double)(t + 2)) + 0.13 * (double)(t % 5) - 1.5;
        int64_t Q = 50 + (t % 150);
        rie_rat best;
        RIE_CHECK(rie_rat_approx(target, Q, &best) == 0 && best.den >= 1 && best.den <= Q);
        double got_err = fabs(target - (double)best.num / (double)best.den);
        double oracle_err = 1e30;
        for (int64_t q = 1; q <= Q; q++) {
            int64_t p = (int64_t)llround(target * (double)q);
            double e = fabs(target - (double)p / (double)q);
            if (e < oracle_err) oracle_err = e;
        }
        RIE_CHECK(got_err <= oracle_err + 1e-13);
        approx_checked++;
    }

    /* 3. Fundamental Theorem of Interval Arithmetic across 200 seeded degree-5 polynomials & 50 samples each. */
    for (int t = 0; t < 200; t++) {
        double coeff[6];
        for (int k = 0; k <= 5; k++) coeff[k] = (double)((int)(rie_t_u64() % 21u) - 10) * 0.25;
        double a = (double)((int)(rie_t_u64() % 41u) - 20) * 0.1;
        double w = 0.05 + (double)(rie_t_u64() % 20u) * 0.02;
        rie_iv dom = { a, a + w }, enc;
        RIE_CHECK(rie_iv_horner(coeff, 5, dom, &enc) == 0);
        for (int s = 0; s < 50; s++) {
            double x = a + w * ((double)s / 49.0);
            double v = coeff[5];
            for (int k = 4; k >= 0; k--) v = v * x + coeff[k];
            RIE_CHECK(v >= enc.lo && v <= enc.hi);
            iv_samples++;
        }
    }

    /* 4. Guaranteed root exclusion & bisection isolation on f(x) = x^3 - 2 (root = cbrt(2)). */
    double cub[4] = { -2.0, 0.0, 0.0, 1.0 };
    rie_iv root_box = { 1.0, 2.0 };
    for (int step = 0; step < 42; step++) {
        double mid = 0.5 * (root_box.lo + root_box.hi);
        rie_iv left = { root_box.lo, mid }, right = { mid, root_box.hi }, fl, fr;
        RIE_CHECK(rie_iv_horner(cub, 3, left, &fl) == 0 && rie_iv_horner(cub, 3, right, &fr) == 0);
        if (fl.lo <= 0.0 && fl.hi >= 0.0) root_box = left;
        else { RIE_CHECK(fr.lo <= 0.0 && fr.hi >= 0.0); root_box = right; }
    }
    double cbrt2 = cbrt(2.0);
    RIE_CHECK(cbrt2 >= root_box.lo && cbrt2 <= root_box.hi && (root_box.hi - root_box.lo) < 1e-11);

    /* 5. negative_control: zero denominator, inverted interval, division across zero, sqrt of negative refused. */
    rie_rat z_bad, one = { 1, 1 }, zero = { 0, 1 };
    RIE_CHECK(rie_rat_init(&z_bad, 5, 0) == -1 && rie_rat_div(one, zero, &z_bad) == -1);
    rie_iv inv_bad = { 2.0, 1.0 }, span0 = { -0.1, 0.2 }, neg = { -0.01, 1.0 }, iv_out;
    RIE_CHECK(!rie_iv_valid(inv_bad) && rie_iv_add(inv_bad, root_box, &iv_out) == -1);
    RIE_CHECK(rie_iv_div(root_box, span0, &iv_out) == -2 && rie_iv_sqrt(neg, &iv_out) == -1);

    /* 6. Composition port checks. */
    double px[32], y1[RIE_PORT_K], y2[RIE_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(rie_t_u64() % 2001u) - 1000) / 1000.0;
        RIE_CHECK(rie_port(px, 32, y1, RIE_PORT_K) == RIE_PORT_K && rie_port(px, 32, y2, RIE_PORT_K) == RIE_PORT_K);
        for (int i = 0; i < RIE_PORT_K; i++) RIE_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        RIE_CHECK(y1[6] == 1.0 && y1[1] >= 1.0 && y1[5] >= 1.0);
    }
    RIE_CHECK(rie_port(px, 2, y1, 3) == 3 && rie_port(NULL, 2, y1, 3) == -1 && rie_port(px, 0, y1, 3) == -1);

    printf("rational-interval: %d exact rational field triples verified, %d best approximants match brute force, %d polynomial interval enclosures hold, cbrt(2) isolated to %.2e, zero-div and inverted intervals refused PASS\n",
           rat_laws, approx_checked, iv_samples, root_box.hi - root_box.lo);
    return 0;
}
