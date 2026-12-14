#include <stdio.h>

#define PXS_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)
#define PXS_T_BALLOTS 16384

static int pxs_t_bits(int x) { int n = 0; while (x) { n += x & 1; x >>= 1; } return n; }

/* Oracle, from the accept log alone: a value is chosen when `quorum` acceptors have accepted one
 * ballot. Returns how many different values were chosen (-1 when a ballot carried two values or
 * the log is out of range); *value receives the first one. */
static int pxs_t_chosen(const pxs_outcome *o, int quorum, int *value)
{
    static int mask[PXS_T_BALLOTS], val[PXS_T_BALLOTS];
    int distinct = 0, first = 0, second = 0, top = o->ballots;
    if (o->accepts > PXS_LOG || top >= PXS_T_BALLOTS) return -1;
    for (int b = 0; b <= top; b++) { mask[b] = 0; val[b] = 0; }
    for (int i = 0; i < o->accepts; i++) {
        int b = o->log[i] / 4096, a = (o->log[i] / 512) % 8, v = o->log[i] % 512;
        if (b < 1 || b > top || (val[b] && val[b] != v)) return -1;
        val[b] = v;
        mask[b] |= 1 << a;
        if (pxs_t_bits(mask[b]) < quorum) continue;
        if (!first) first = v;
        else if (v != first && !second) second = v;
    }
    distinct = (first != 0) + (second != 0);
    *value = first;
    return distinct;
}

int main(void)
{
    static pxs_outcome o;
    static const int acc_of[3] = { 3, 5, 7 };
    long delivered = 0, dropped = 0, ballots = 0;
    int runs = 0, broken[4] = { 0, 0, 0, 0 }, seen[4] = { 0, 0, 0, 0 }, value = 0;

    PXS_CHECK(pxs_selfcheck() == 0);

    /* every pair of majorities of 3 to 7 acceptors shares an acceptor (the invariant shared with
     * Raft); negative_control: sets one smaller than a majority can be disjoint */
    for (int n = 3; n <= 7; n++) {
        int q = pxs_quorum(n, 0), small = pxs_quorum(n, 2), disjoint = 0;
        PXS_CHECK(q == n / 2 + 1 && small < q);
        for (int x = 0; x < (1 << n); x++)
            for (int y = 0; y < (1 << n); y++) {
                if (pxs_t_bits(x) >= q && pxs_t_bits(y) >= q) PXS_CHECK((x & y) != 0);
                if (pxs_t_bits(x) >= small && pxs_t_bits(y) >= small && (x & y) == 0) disjoint = 1;
            }
        PXS_CHECK(disjoint);
    }

    /* 2000 adversarial schedules of the synod: Agreement and Validity, judged from the accept log
     * with a true majority, and a decision by every live learner once one proposer runs alone */
    for (int t = 0; t < 2000; t++) {
        int acc = acc_of[t % 3], prop = 2 + (t / 3) % 3, steps = 40 + (t * 37) % 360;
        for (int rule = 0; rule < 4; rule++) {
            PXS_CHECK(pxs_run((uint64_t)t + 1, acc, prop, steps, rule, &o) == 0);
            int distinct = pxs_t_chosen(&o, pxs_quorum(acc, rule), &value);
            PXS_CHECK(distinct >= 0 && o.decided == o.live && o.live >= 1 && o.validity == 1);
            if (rule == 0) {
                PXS_CHECK(distinct == 1 && o.agreement == 1 && o.value == value && value >= 101 && value <= 100 + prop);
                delivered += o.delivered; dropped += o.dropped; ballots += o.ballots;
                runs++;
            } else {
                /* negative_control: with one clause removed, some schedule chooses two values, and
                 * both the log oracle and the learners see it */
                if (distinct == 2) broken[rule]++;
                if (!o.agreement) seen[rule]++;
            }
        }
    }
    PXS_CHECK(broken[1] > 0 && broken[2] > 0 && broken[3] > 0 && seen[1] > 0 && seen[2] > 0 && seen[3] > 0);
    PXS_CHECK(dropped > 10000 && ballots > 20 * runs);

    /* with no adversary at all the first proposer's own value is chosen at its first ballot */
    PXS_CHECK(pxs_run(99, 5, 3, 0, 0, &o) == 0 && o.value == 101 && o.decided == 3 && o.ballots == 4 && o.accepts == 5);
    PXS_CHECK(pxs_t_chosen(&o, 3, &value) == 1 && value == 101);
    /* negative_control: an altered log (one accept moved to another value) is refused by the oracle */
    o.log[2] += 1;
    PXS_CHECK(pxs_t_chosen(&o, 3, &value) == -1);
    PXS_CHECK(pxs_run(1, 0, 2, 10, 0, &o) == -1 && pxs_run(1, 3, 5, 10, 0, &o) == -1 && pxs_run(1, 3, 2, -1, 0, &o) == -1);

    double x[32], y1[PXS_PORT_K], y2[PXS_PORT_K];
    uint64_t st = 0x243F6A8885A308D3u;
    for (int trial = 0; trial < 40; trial++) {
        for (int i = 0; i < 32; i++) { st ^= st << 13; st ^= st >> 7; st ^= st << 17; x[i] = (double)(int64_t)(st >> 11) / 4503599627370496.0 - 1.0; }
        PXS_CHECK(pxs_port(x, 32, y1, PXS_PORT_K) == PXS_PORT_K && pxs_port(x, 32, y2, PXS_PORT_K) == PXS_PORT_K);
        for (int i = 0; i < PXS_PORT_K; i++) PXS_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && y1[i] == floor(y1[i]));
        PXS_CHECK(y1[3] >= 1.0 && y1[4] >= 101.0 && y1[4] <= 100.0 + y1[1]);
    }
    PXS_CHECK(pxs_port(x, 1, y1, 2) == 2 && pxs_port(x, 0, y1, 2) == -1 && pxs_port(x, 1, NULL, 2) == -1);

    printf("paxos: %d adversarial schedules agree (%ld deliveries, %ld drops, mean top ballot %.1f), every live learner decides; broken rules caught in %d, %d and %d schedules PASS\n",
           runs, delivered, dropped, (double)ballots / runs, broken[1], broken[2], broken[3]);
    return 0;
}
