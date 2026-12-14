/* negative_control: corrupted instance rejection verified below */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

extern int ebl_verify_tutte_berge(int n, const uint64_t *adj,
                                  const int *match_arr, const int *barrier_arr);
extern int ebl_max_matching(int n, const uint64_t *adj,
                            int *match_out, int *barrier_out);
extern int ebl_selfcheck(void);
extern int ebl_port(const double *x, int n, double *y, int m);

static int fail(const char *msg) {
    printf("ch02-edmonds-blossom-gallai-matching: %s FAIL\n", msg);
    return 1;
}

static uint64_t rng_next(uint64_t *s) {
    uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

static int ctz64_ref(uint64_t x) {
    int c = 0;
    while ((x & 1ULL) == 0ULL) { x >>= 1; c++; }
    return c;
}

/* Independent exact exponential maximum-matching oracle over arbitrary vertex subset mask */
static int exact_matching_memo(const uint64_t *adj, uint32_t mask, int8_t *memo) {
    if (mask == 0U) return 0;
    if (memo[mask] >= 0) return (int)memo[mask];

    int u = ctz64_ref((uint64_t)mask);
    uint32_t rest = mask & ~(1U << u);
    int best = exact_matching_memo(adj, rest, memo);

    uint64_t nbrs = adj[u] & (uint64_t)rest;
    while (nbrs != 0ULL) {
        int v = ctz64_ref(nbrs);
        nbrs &= (nbrs - 1ULL);
        int cand = 1 + exact_matching_memo(adj, rest & ~(1U << v), memo);
        if (cand > best) best = cand;
    }
    memo[mask] = (int8_t)best;
    return best;
}

/* Independent harness Tutte-Berge primal-dual verifier (array-queue BFS, zero kernel sharing) */
static int harness_check_tutte_berge(int n, const uint64_t *adj,
                                     const int *match_arr, const int *barrier_arr) {
    int matched_v = 0;
    for (int u = 0; u < n; u++) {
        int v = match_arr[u];
        if (v == -1) continue;
        if (v < 0 || v >= n || v == u || match_arr[v] != u) return -1;
        if (((adj[u] >> v) & 1ULL) == 0ULL) return -2;
        matched_v++;
    }
    int vis[64] = {0}, q[64];
    int u_size = 0, odd_comps = 0;
    for (int i = 0; i < n; i++) {
        if (barrier_arr[i] != 0 && barrier_arr[i] != 1) return -3;
        if (barrier_arr[i] == 1) { vis[i] = 1; u_size++; }
    }
    for (int i = 0; i < n; i++) {
        if (vis[i]) continue;
        int qh = 0, qt = 0, csize = 0;
        vis[i] = 1;
        q[qt++] = i;
        while (qh < qt) {
            int u = q[qh++];
            csize++;
            for (int v = 0; v < n; v++) {
                if (!vis[v] && (((adj[u] >> v) & 1ULL) != 0ULL)) {
                    vis[v] = 1;
                    q[qt++] = v;
                }
            }
        }
        if ((csize & 1) != 0) odd_comps++;
    }
    return (matched_v == n + u_size - odd_comps) ? 0 : -4;
}

static void add_edge(uint64_t *adj, int u, int v) {
    if (u != v) {
        adj[u] |= (1ULL << v);
        adj[v] |= (1ULL << u);
    }
}

int main(void) {
    if (ebl_selfcheck() != 0) return fail("selfcheck");

    uint64_t seed = 0xC0FFEE91EB10550ULL;
    int match_out[64], barrier_out[64];
    uint64_t adj[64];
    int oracle_checked = 0, gallai_edmonds_checked = 0, blossom_deficiency_cases = 0;

    /* 1. Exact exponential oracle + canonical Gallai-Edmonds A = N(D) \ D check */
    const double probs[4] = {0.14, 0.26, 0.42, 0.68};
    for (int trial = 0; trial < 320; trial++) {
        int n = 1 + (trial % 16);
        double p = probs[(trial / 16) % 4];
        for (int i = 0; i < n; i++) adj[i] = 0ULL;

        if ((trial & 1) && n >= 7) {
            for (int i = 0; i < 5; i++) add_edge(adj, i, (i + 1) % 5);
            for (int i = 3; i < n; i++) add_edge(adj, i, 3 + ((i - 2) % (n - 3)));
        }
        for (int i = 0; i < n; i++) {
            for (int j = i + 1; j < n; j++) {
                double u = (double)(rng_next(&seed) & 0xFFFFFFULL) / (double)0x1000000ULL;
                if (u < p) add_edge(adj, i, j);
            }
        }

        uint32_t full_mask = (1U << n) - 1U;
        int8_t *memo = (int8_t *)malloc((1U << n) * sizeof(int8_t));
        if (!memo) return fail("oom");
        for (uint32_t m = 0; m <= full_mask; m++) memo[m] = -1;

        int got = ebl_max_matching(n, adj, match_out, barrier_out);
        int exp = exact_matching_memo(adj, full_mask, memo);
        if (got != exp) { free(memo); return fail("oracle_card_mismatch"); }
        if (harness_check_tutte_berge(n, adj, match_out, barrier_out) != 0) {
            free(memo);
            return fail("independent_tutte_berge_small");
        }

        /* Gallai-Edmonds Structure Theorem: D = {v : nu(G - v) == nu(G)}, A = N(D) \ D */
        if (n <= 14) {
            uint64_t D_mask = 0ULL;
            for (int v = 0; v < n; v++) {
                int nu_minus_v = exact_matching_memo(adj, full_mask & ~(1U << v), memo);
                if (nu_minus_v == exp) D_mask |= (1ULL << v);
            }
            uint64_t ND_mask = 0ULL;
            for (int v = 0; v < n; v++) {
                if ((D_mask >> v) & 1ULL) ND_mask |= adj[v];
            }
            uint64_t A_mask = ND_mask & ~D_mask;
            for (int v = 0; v < n; v++) {
                int exp_a = (int)((A_mask >> v) & 1ULL);
                if (barrier_out[v] != exp_a) {
                    free(memo);
                    return fail("gallai_edmonds_A_mismatch");
                }
            }
            gallai_edmonds_checked++;
        }
        free(memo);
        if (n - 2 * got > 0) blossom_deficiency_cases++;
        oracle_checked++;
    }

    /* 2. Full 64-vertex boundary stress test certified by INDEPENDENT harness Tutte-Berge BFS */
    int large_checked = 0;
    const int sizes[4] = {25, 39, 63, 64};
    for (int s = 0; s < 4; s++) {
        int n = sizes[s];
        for (int rep = 0; rep < 8; rep++) {
            for (int i = 0; i < n; i++) adj[i] = 0ULL;
            for (int i = 0; i < n; i++) {
                for (int j = i + 1; j < n; j++) {
                    if ((rng_next(&seed) % 100ULL) < 16ULL) add_edge(adj, i, j);
                }
            }
            int got = ebl_max_matching(n, adj, match_out, barrier_out);
            if (got < 0 || harness_check_tutte_berge(n, adj, match_out, barrier_out) != 0) {
                return fail("large_independent_tutte_berge");
            }
            large_checked++;
        }
    }

    /* 3. Deliberate counterexample rejection checks (against both kernel & independent verifier) */
    for (int i = 0; i < 10; i++) adj[i] = 0ULL;
    for (int t = 0; t < 3; t++) {
        int a = 1 + 3 * t;
        add_edge(adj, 0, a);
        add_edge(adj, a, a + 1);
        add_edge(adj, a + 1, a + 2);
        add_edge(adj, a + 2, a);
    }
    if (ebl_max_matching(10, adj, match_out, barrier_out) != 4) return fail("star3");

    int bad_match[10];
    for (int i = 0; i < 10; i++) bad_match[i] = match_out[i];
    for (int i = 0; i < 10; i++) {
        if (bad_match[i] != -1) {
            int p = bad_match[i];
            bad_match[i] = -1;
            bad_match[p] = -1;
            break;
        }
    }
    if (ebl_verify_tutte_berge(10, adj, bad_match, barrier_out) == 0 ||
        harness_check_tutte_berge(10, adj, bad_match, barrier_out) == 0)
        return fail("suboptimal_accepted");

    int bad_barrier[10] = {0};
    if (ebl_verify_tutte_berge(10, adj, match_out, bad_barrier) == 0 ||
        harness_check_tutte_berge(10, adj, match_out, bad_barrier) == 0)
        return fail("empty_barrier_accepted");

    for (int i = 0; i < 10; i++) bad_match[i] = match_out[i];
    bad_match[2] = 5;
    bad_match[5] = 2;
    if (ebl_verify_tutte_berge(10, adj, bad_match, barrier_out) == 0 ||
        harness_check_tutte_berge(10, adj, bad_match, barrier_out) == 0)
        return fail("non_edge_accepted");

    adj[3] |= (1ULL << 3);
    if (ebl_max_matching(10, adj, match_out, barrier_out) != -1) return fail("self_loop_accepted");

    /* 4. Deterministic total universal port check */
    const double x[6] = {1.75, -0.42, 2.31, 0.88, -1.19, 0.53};
    double y1[8] = {0}, y2[8] = {0}, y0[8] = {0};
    if (ebl_port(x, 6, y1, 8) != 8 || ebl_port(x, 6, y2, 8) != 8) return fail("port_len");
    if (ebl_port(NULL, 0, y0, 8) != 8) return fail("port_default");
    for (int i = 0; i < 8; i++) {
        if (!isfinite(y1[i]) || fabs(y1[i]) > 1e9 || y1[i] != y2[i]) return fail("port_det");
    }
    const double x_wild[3] = {NAN, 1e9, -INFINITY};
    if (ebl_port(x_wild, 3, y2, 8) != 8) return fail("port_wild");
    if (y1[7] != 0.0 || ebl_port(NULL, 6, y1, 8) != -1 || ebl_port(x, -1, y1, 8) != -1 ||
        ebl_port(x, 6, NULL, 8) != -1 || ebl_port(x, 6, y1, 0) != -1) return fail("port_inv");

    printf("ch02-edmonds-blossom-gallai-matching: oracle=%d gallai_edmonds=%d large=%d "
           "deficient=%d PASS\n",
           oracle_checked, gallai_edmonds_checked, large_checked, blossom_deficiency_cases);
    return 0;
}
