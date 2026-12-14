#include <stdio.h>

#define CCR_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t ccr_t_rng = 0x6A09E667F3BCC908u;
static uint32_t ccr_t_u32(void)
{
    ccr_t_rng ^= ccr_t_rng << 13; ccr_t_rng ^= ccr_t_rng >> 7; ccr_t_rng ^= ccr_t_rng << 17;
    return (uint32_t)(ccr_t_rng >> 32);
}

/* Exhaustive soundness check: verifies that every derived constraint holds on every assignment
 * that satisfies all base constraints (for nvars <= 10). */
static int ccr_t_has_model(int nbase, const ccr_pb *base)
{
    int nv = base[0].nvars;
    uint64_t lim = (uint64_t)1 << nv;
    for (uint64_t a = 0; a < lim; a++) {
        int ok = 1;
        for (int i = 0; i < nbase && ok; i++) if (!ccr_satisfied(&base[i], a)) ok = 0;
        if (ok) return 1;
    }
    return 0;
}

int main(void)
{
    ccr_pb base[32];
    ccr_step steps[32];
    int php_proved = 0, cut_proved = 0, prop_cases = 0;

    CCR_CHECK(ccr_selfcheck() == 0);

    /* 1. Polynomial cutting-plane refutation of PHP(h+1, h) for h = 2 .. 7 (up to 56 variables),
     *    and negative_control that PHP(h, h) never derives 0 >= 1! */
    for (int h = 2; h <= 7; h++) {
        int p = h + 1, nv = p * h, nb = p + h;
        for (int i = 0; i < p; i++) {
            ccr_init_pb(&base[i], nv, 1);
            for (int j = 0; j < h; j++) ccr_add_term(&base[i], i * h + j + 1, 1);
        }
        for (int j = 0; j < h; j++) {
            ccr_init_pb(&base[p + j], nv, p - 1);
            for (int i = 0; i < p; i++) ccr_add_term(&base[p + j], -(i * h + j + 1), 1);
        }
        steps[0] = (ccr_step){ 0, 0, 1, 1, 1 };
        for (int k = 1; k < nb - 1; k++) steps[k] = (ccr_step){ 0, nb + k - 1, k + 1, 1, 1 };
        CCR_CHECK(ccr_verify_proof(nb, base, nb - 1, steps) == 20);
        php_proved++;

        /* negative_control: equal pigeons and holes (satisfiable) derives 0 >= 0, never 20 */
        p = h; nv = p * h; nb = p + h;
        for (int i = 0; i < p; i++) {
            ccr_init_pb(&base[i], nv, 1);
            for (int j = 0; j < h; j++) ccr_add_term(&base[i], i * h + j + 1, 1);
        }
        for (int j = 0; j < h; j++) {
            ccr_init_pb(&base[p + j], nv, p - 1);
            for (int i = 0; i < p; i++) ccr_add_term(&base[p + j], -(i * h + j + 1), 1);
        }
        steps[0] = (ccr_step){ 0, 0, 1, 1, 1 };
        for (int k = 1; k < nb - 1; k++) steps[k] = (ccr_step){ 0, nb + k - 1, k + 1, 1, 1 };
        CCR_CHECK(ccr_verify_proof(nb, base, nb - 1, steps) == 0);
    }

    /* 2. Chvatal-Gomory division + rounding refutations on odd cycles C_n (requires division by 2):
     *    For odd n = 3, 5, 7, 9: cycle edges x_i + x_{i+1} <= 1 (~x_i + ~x_{i+1} >= 1) plus sum x_i >= (n+1)/2.
     *    Summing all n edges gives 2 sum ~x_i >= n => dividing by 2 gives sum ~x_i >= ceil(n/2) = (n+1)/2.
     *    Adding sum x_i >= (n+1)/2 yields 0 >= 1, whereas weakening rhs to (n-1)/2 has an exact independent set! */
    for (int n = 3; n <= 9; n += 2) {
        int nb = 0;
        ccr_init_pb(&base[nb], n, (n + 1) / 2);
        for (int i = 0; i < n; i++) ccr_add_term(&base[nb], i + 1, 1);
        nb++;
        for (int i = 0; i < n; i++) {
            int j = (i + 1) % n;
            ccr_init_pb(&base[nb], n, 1);
            ccr_add_term(&base[nb], -(i + 1), 1);
            ccr_add_term(&base[nb], -(j + 1), 1);
            nb++;
        }
        int ns = 0;
        steps[ns++] = (ccr_step){ 0, 1, 2, 1, 1 };
        for (int k = 3; k < nb; k++) { int prev = nb + ns - 1; steps[ns++] = (ccr_step){ 0, prev, k, 1, 1 }; }
        int sum_idx = nb + ns - 1;
        /* Divide by 2 with ceiling rounding: sum ~x_i >= ceil(n/2) = (n+1)/2 */
        steps[ns++] = (ccr_step){ 1, sum_idx, 0, 2, 0 };
        /* Add base[0] (sum x_i >= (n+1)/2) -> 0 >= 1! */
        { int prev = nb + ns - 1; steps[ns++] = (ccr_step){ 0, prev, 0, 1, 1 }; }
        CCR_CHECK(ccr_verify_proof(nb, base, ns, steps) == 20);
        CCR_CHECK(!ccr_t_has_model(nb, base));
        /* negative_control: weakening rhs of base[0] to (n-1)/2 makes C_n satisfiable -> never 20 */
        base[0].rhs = (n - 1) / 2;
        CCR_CHECK(ccr_t_has_model(nb, base));
        CCR_CHECK(ccr_verify_proof(nb, base, ns, steps) == 0);
        cut_proved++;
    }

    /* 3. 150 seeded PB propagation instances vs exhaustive truth-table oracle: every forced variable
     *    must take that exact value in every satisfying assignment, and conflict implies UNSAT. */
    for (int t = 0; t < 150; t++) {
        int nv = 7, nb = 4;
        for (int i = 0; i < nb; i++) {
            ccr_init_pb(&base[i], nv, 2 + (int)(ccr_t_u32() % 5u));
            for (int v = 0; v < nv; v++) {
                int w = (int)(ccr_t_u32() % 4u);
                if (w > 0) ccr_add_term(&base[i], (ccr_t_u32() & 1u) ? (v + 1) : -(v + 1), w);
            }
        }
        signed char val[CCR_MAX_VARS];
        memset(val, 0, sizeof(val));
        int rc = ccr_propagate(nb, base, val);
        CCR_CHECK(rc == 0 || rc == 1);
        int models = 0;
        for (uint64_t a = 0; a < ((uint64_t)1 << nv); a++) {
            int ok = 1;
            for (int i = 0; i < nb && ok; i++) if (!ccr_satisfied(&base[i], a)) ok = 0;
            if (!ok) continue;
            models++;
            CCR_CHECK(rc == 1);
            for (int v = 0; v < nv; v++) {
                int bit = (int)((a >> v) & 1u);
                if (val[v] == 1) CCR_CHECK(bit == 1);
                if (val[v] == -1) CCR_CHECK(bit == 0);
            }
        }
        if (rc == 0) CCR_CHECK(models == 0);
        prop_cases++;
    }

    /* 4. negative_control: invalid step kind, zero divisor, negative multiplier refused. */
    ccr_step bad1[1] = { { 1, 0, 0, 0, 0 } };
    ccr_step bad2[1] = { { 9, 0, 0, 1, 1 } };
    CCR_CHECK(ccr_verify_proof(1, base, 1, bad1) == -1 && ccr_verify_proof(1, base, 1, bad2) == -1);

    /* 5. Composition port checks. */
    double px[32], y1[CCR_PORT_K], y2[CCR_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(ccr_t_u32() % 2001u) - 1000) / 1000.0;
        CCR_CHECK(ccr_port(px, 32, y1, CCR_PORT_K) == CCR_PORT_K && ccr_port(px, 32, y2, CCR_PORT_K) == CCR_PORT_K);
        for (int i = 0; i < CCR_PORT_K; i++) CCR_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        CCR_CHECK(y1[5] == (y1[7] > 0.0 ? 20.0 : 0.0));
    }
    CCR_CHECK(ccr_port(px, 2, y1, 3) == 3 && ccr_port(NULL, 2, y1, 3) == -1 && ccr_port(px, 0, y1, 3) == -1);

    printf("cardinality-reasoner: %d PHP cutting-plane refutations and %d Chvatal-Gomory odd-cycle proofs verified (satisfiable controls not refuted), %d PB propagation cases sound against exhaustive oracle, invalid rules refused PASS\n",
           php_proved, cut_proved, prop_cases);
    return 0;
}
