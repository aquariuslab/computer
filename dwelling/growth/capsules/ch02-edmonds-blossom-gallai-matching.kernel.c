#ifndef EBL_KERNEL_C
#define EBL_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <stdint.h>

#define EBL_MAX_N 64

static uint64_t ebl_mask_n(int n) {
    if (n <= 0) return 0ULL;
    return (n >= 64) ? ~0ULL : ((1ULL << n) - 1ULL);
}

static int ebl_ctz64(uint64_t x) {
    int c = 0;
    if (x == 0ULL) return 64;
    while ((x & 1ULL) == 0ULL) { x >>= 1; c++; }
    return c;
}

static int ebl_popcount64(uint64_t x) {
    int c = 0;
    while (x != 0ULL) { x &= (x - 1ULL); c++; }
    return c;
}

static int ebl_validate_graph(int n, const uint64_t *adj) {
    if (n < 1 || n > EBL_MAX_N || adj == NULL) return -1;
    uint64_t valid = ebl_mask_n(n);
    for (int i = 0; i < n; i++) {
        if ((adj[i] & ~valid) != 0ULL || ((adj[i] >> i) & 1ULL) != 0ULL) return -1;
        for (int j = i + 1; j < n; j++) {
            if (((adj[i] >> j) & 1ULL) != ((adj[j] >> i) & 1ULL)) return -1;
        }
    }
    return 0;
}

static void ebl_flip_branch(int u, const int *parent, int *match) {
    for (int cur = u; cur != -1; ) {
        int odd_p = parent[cur];
        int next_even = (odd_p != -1) ? parent[odd_p] : -1;
        if (odd_p != -1) {
            match[odd_p] = next_even;
            match[next_even] = odd_p;
        }
        cur = next_even;
    }
}

/* Recursive Edmonds alternating-forest search with odd-blossom contraction G -> G/C */
static int ebl_step_rec(int n, const uint64_t *adj, int *match, uint64_t *odd_mask_out) {
    int color[EBL_MAX_N], parent[EBL_MAX_N], root[EBL_MAX_N], queue[EBL_MAX_N];
    int q_head = 0, q_tail = 0;
    uint64_t valid = ebl_mask_n(n);

    for (int i = 0; i < n; i++) {
        parent[i] = -1;
        if (match[i] == -1) {
            color[i] = 1;
            root[i] = i;
            queue[q_tail++] = i;
        } else {
            color[i] = 0;
            root[i] = -1;
        }
    }

    while (q_head < q_tail) {
        int u = queue[q_head++];
        uint64_t rem = adj[u] & valid;
        while (rem != 0ULL) {
            int v = ebl_ctz64(rem);
            rem &= (rem - 1ULL);
            if (v == match[u]) continue;

            if (color[v] == 0) {
                int w = match[v];
                color[v] = 2; parent[v] = u; root[v] = root[u];
                color[w] = 1; parent[w] = v; root[w] = root[u];
                queue[q_tail++] = w;
            } else if (color[v] == 1) {
                if (root[u] != root[v]) {
                    ebl_flip_branch(u, parent, match);
                    ebl_flip_branch(v, parent, match);
                    match[u] = v;
                    match[v] = u;
                    *odd_mask_out = 0ULL;
                    return 1;
                }
                uint64_t anc_u = 0ULL;
                for (int x = u; x != -1; x = parent[x]) anc_u |= (1ULL << x);
                int b = v;
                while (((anc_u >> b) & 1ULL) == 0ULL) b = parent[b];

                int path_u[EBL_MAX_N], path_v[EBL_MAX_N], len_u = 0, len_v = 0;
                for (int x = u; x != b; x = parent[x]) path_u[len_u++] = x;
                path_u[len_u++] = b;
                for (int x = v; x != b; x = parent[x]) path_v[len_v++] = x;

                int cyc[EBL_MAX_N], L = 0;
                uint64_t cyc_mask = 0ULL;
                for (int i = len_u - 1; i >= 0; i--) {
                    cyc[L++] = path_u[i];
                    cyc_mask |= (1ULL << path_u[i]);
                }
                for (int i = 0; i < len_v; i++) {
                    cyc[L++] = path_v[i];
                    cyc_mask |= (1ULL << path_v[i]);
                }

                int sub_of[EBL_MAX_N], orig_of[EBL_MAX_N], n_sub = 1;
                orig_of[0] = b;
                for (int i = 0; i < n; i++) {
                    if (((cyc_mask >> i) & 1ULL) != 0ULL) {
                        sub_of[i] = 0;
                    } else {
                        sub_of[i] = n_sub;
                        orig_of[n_sub++] = i;
                    }
                }

                uint64_t adj_sub[EBL_MAX_N];
                int match_sub[EBL_MAX_N];
                for (int i = 0; i < n_sub; i++) { adj_sub[i] = 0ULL; match_sub[i] = -1; }
                for (int i = 0; i < n; i++) {
                    uint64_t row = adj[i] & valid;
                    int si = sub_of[i];
                    while (row != 0ULL) {
                        int j = ebl_ctz64(row);
                        row &= (row - 1ULL);
                        int sj = sub_of[j];
                        if (si != sj) {
                            adj_sub[si] |= (1ULL << sj);
                            adj_sub[sj] |= (1ULL << si);
                        }
                    }
                }
                for (int i = 0; i < n; i++) {
                    if (((cyc_mask >> i) & 1ULL) == 0ULL && match[i] != -1) {
                        int si = sub_of[i], sm = sub_of[match[i]];
                        match_sub[si] = sm;
                        match_sub[sm] = si;
                    }
                }

                uint64_t sub_odd = 0ULL;
                if (!ebl_step_rec(n_sub, adj_sub, match_sub, &sub_odd)) {
                    uint64_t lifted = 0ULL;
                    for (int idx = 1; idx < n_sub; idx++) {
                        if (((sub_odd >> idx) & 1ULL) != 0ULL) lifted |= (1ULL << orig_of[idx]);
                    }
                    *odd_mask_out = lifted;
                    return 0;
                }

                for (int i = 0; i < n; i++) match[i] = -1;
                for (int idx = 1; idx < n_sub; idx++) {
                    int midx = match_sub[idx];
                    if (midx > idx) {
                        int ox = orig_of[idx], oy = orig_of[midx];
                        match[ox] = oy;
                        match[oy] = ox;
                    }
                }
                int pivot = 0;
                if (match_sub[0] != -1) {
                    int ow = orig_of[match_sub[0]];
                    for (int t = 0; t < L; t++) {
                        if (((adj[cyc[t]] >> ow) & 1ULL) != 0ULL) { pivot = t; break; }
                    }
                    match[cyc[pivot]] = ow;
                    match[ow] = cyc[pivot];
                }
                for (int step = 1; step < L; step += 2) {
                    int ca = cyc[(pivot + step) % L], cb = cyc[(pivot + step + 1) % L];
                    match[ca] = cb;
                    match[cb] = ca;
                }
                *odd_mask_out = 0ULL;
                return 1;
            }
        }
    }

    uint64_t odd_mask = 0ULL;
    for (int i = 0; i < n; i++) {
        if (color[i] == 2) odd_mask |= (1ULL << i);
    }
    *odd_mask_out = odd_mask;
    return 0;
}

int ebl_verify_tutte_berge(int n, const uint64_t *adj,
                           const int *match_arr, const int *barrier_arr) {
    if (ebl_validate_graph(n, adj) != 0 || !match_arr || !barrier_arr) return -1;

    int matched_verts = 0;
    for (int u = 0; u < n; u++) {
        int v = match_arr[u];
        if (v == -1) continue;
        if (v < 0 || v >= n || v == u || match_arr[v] != u) return -2;
        if (((adj[u] >> v) & 1ULL) == 0ULL) return -3;
        matched_verts++;
    }

    uint64_t u_mask = 0ULL;
    int u_cnt = 0;
    for (int i = 0; i < n; i++) {
        if (barrier_arr[i] != 0 && barrier_arr[i] != 1) return -4;
        if (barrier_arr[i] == 1) { u_mask |= (1ULL << i); u_cnt++; }
    }

    uint64_t active = ebl_mask_n(n) & ~u_mask, visited = 0ULL;
    int odd_comps = 0;
    for (int i = 0; i < n; i++) {
        if ((((active & ~visited) >> i) & 1ULL) != 0ULL) {
            uint64_t comp = (1ULL << i), frontier = comp;
            while (frontier != 0ULL) {
                int cur = ebl_ctz64(frontier);
                frontier &= (frontier - 1ULL);
                uint64_t nbrs = adj[cur] & active & ~comp;
                comp |= nbrs;
                frontier |= nbrs;
            }
            visited |= comp;
            if ((ebl_popcount64(comp) & 1) != 0) odd_comps++;
        }
    }
    return (matched_verts == n - (odd_comps - u_cnt)) ? 0 : -5;
}

int ebl_max_matching(int n, const uint64_t *adj, int *match_out, int *barrier_out) {
    if (ebl_validate_graph(n, adj) != 0 || !match_out || !barrier_out) return -1;
    for (int i = 0; i < n; i++) { match_out[i] = -1; barrier_out[i] = 0; }

    uint64_t odd_mask = 0ULL;
    int card = 0;
    while (ebl_step_rec(n, adj, match_out, &odd_mask)) card++;
    for (int i = 0; i < n; i++) barrier_out[i] = (int)((odd_mask >> i) & 1ULL);

    return (ebl_verify_tutte_berge(n, adj, match_out, barrier_out) == 0) ? card : -2;
}

static void ebl_add_edge(uint64_t *adj, int u, int v) {
    if (u != v) { adj[u] |= (1ULL << v); adj[v] |= (1ULL << u); }
}

int ebl_selfcheck(void) {
    uint64_t adj[EBL_MAX_N];
    int match_out[EBL_MAX_N], barrier_out[EBL_MAX_N];

    for (int i = 0; i < 10; i++) adj[i] = 0ULL;
    for (int i = 0; i < 5; i++) {
        ebl_add_edge(adj, i, (i + 1) % 5);
        ebl_add_edge(adj, i, i + 5);
        ebl_add_edge(adj, 5 + i, 5 + ((i + 2) % 5));
    }
    if (ebl_max_matching(10, adj, match_out, barrier_out) != 5) return 1;

    for (int i = 0; i < 10; i++) adj[i] = 0ULL;
    for (int t = 0; t < 3; t++) {
        int a = 1 + 3 * t;
        ebl_add_edge(adj, 0, a);
        ebl_add_edge(adj, a, a + 1);
        ebl_add_edge(adj, a + 1, a + 2);
        ebl_add_edge(adj, a + 2, a);
    }
    if (ebl_max_matching(10, adj, match_out, barrier_out) != 4 || barrier_out[0] != 1) return 2;

    for (int i = 0; i < 11; i++) adj[i] = 0ULL;
    for (int i = 0; i < 5; i++) ebl_add_edge(adj, i, (i + 1) % 5);
    ebl_add_edge(adj, 2, 5); ebl_add_edge(adj, 5, 6); ebl_add_edge(adj, 6, 7);
    ebl_add_edge(adj, 7, 4); ebl_add_edge(adj, 0, 8); ebl_add_edge(adj, 6, 9);
    ebl_add_edge(adj, 9, 10);
    if (ebl_max_matching(11, adj, match_out, barrier_out) != 5) return 3;
    return 0;
}

static double ebl_clean_x(const double *x, int n, int idx) {
    if (n <= 0 || x == NULL) return 0.0;
    double v = x[idx % n];
    return isfinite(v) ? v : 0.0;
}

int ebl_port(const double *x, int n, double *y, int m) {
    if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;

    double x0 = fmod(fabs(ebl_clean_x(x, n, 0)), 97.0);
    int nv = 12 + ((int)floor(x0 * 7.0) % 13);
    uint64_t adj[EBL_MAX_N];
    for (int i = 0; i < nv; i++) adj[i] = 0ULL;

    for (int base = 0; base + 4 < nv; base += 5) {
        for (int k = 0; k < 5; k++) ebl_add_edge(adj, base + k, base + ((k + 1) % 5));
    }
    int edge_cnt = 0;
    for (int i = 0; i < nv; i++) {
        for (int j = i + 1; j < nv; j++) {
            double xi = tanh(ebl_clean_x(x, n, i * 3 + j) * 0.25);
            double xj = tanh(ebl_clean_x(x, n, i + j * 5) * 0.25);
            double phase = sin(1.61803398875 * (double)(i + 1) + xi * 1.1)
                         + cos(2.41421356237 * (double)(j + 1) - xj * 0.9);
            if (phase > 0.85) ebl_add_edge(adj, i, j);
        }
        edge_cnt += ebl_popcount64(adj[i]);
    }
    edge_cnt /= 2;

    int match_out[EBL_MAX_N], barrier_out[EBL_MAX_N];
    int card = ebl_max_matching(nv, adj, match_out, barrier_out);
    if (card < 0 || ebl_verify_tutte_berge(nv, adj, match_out, barrier_out) != 0) return -2;

    int u_cnt = 0;
    for (int i = 0; i < nv; i++) u_cnt += barrier_out[i];
    int deficiency = nv - 2 * card;
    int odd_comps = deficiency + u_cnt;
    double out[8] = {
        (double)card, (double)nv, (double)u_cnt, (double)odd_comps,
        (double)deficiency, (double)edge_cnt, (2.0 * (double)card) / (double)nv,
        (double)(2 * card - (nv - (odd_comps - u_cnt)))
    };

    int k = (m < 8) ? m : 8;
    for (int i = 0; i < k; i++) {
        if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2;
        y[i] = out[i];
    }
    return k;
}

#endif /* EBL_KERNEL_C */
