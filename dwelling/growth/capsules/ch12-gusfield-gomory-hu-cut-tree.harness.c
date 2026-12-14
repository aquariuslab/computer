/* negative_control: corrupted instance rejection verified below */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern int ghc_verify_tree(int n, const int64_t *cap, const int *parent, const int64_t *fl);
extern int ghc_build_tree(int n, const int64_t *cap, int *parent_out, int64_t *fl_out);
extern int ghc_query_mincut(int n, const int *parent, const int64_t *fl,
                            int u, int v, int64_t *cut_out, uint64_t *side_u_mask_out);
extern int ghc_selfcheck(void);
extern int ghc_port(const double *x, int n, double *y, int m);

static int fail(const char *msg) {
  printf("ch12-gusfield-gomory-hu-cut-tree: %s FAIL\n", msg);
  return 1;
}

static uint64_t rng_next(uint64_t *s) {
  uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
  return z ^ (z >> 31);
}

/* Independent Oracle 1: Edmonds-Karp BFS shortest-augmenting-path max-flow (zero Dinic code) */
static int64_t edmonds_karp_oracle(int n, const int64_t *cap, int s, int t) {
  int64_t res[40 * 40], total = 0;
  memcpy(res, cap, sizeof(int64_t) * (size_t)(n * n));
  int prev[40], q[40];

  for (;;) {
    for (int i = 0; i < n; i++) prev[i] = -1;
    int qh = 0, qt = 0;
    prev[s] = s; q[qt++] = s;
    while (qh < qt && prev[t] < 0) {
      int u = q[qh++];
      for (int v = 0; v < n; v++) {
        if (prev[v] < 0 && res[u * n + v] > 0) { prev[v] = u; q[qt++] = v; }
      }
    }
    if (prev[t] < 0) break;
    int64_t aug = 4611686018427387903LL;
    for (int v = t; v != s; v = prev[v]) {
      int u = prev[v];
      if (res[u * n + v] < aug) aug = res[u * n + v];
    }
    for (int v = t; v != s; v = prev[v]) {
      int u = prev[v];
      res[u * n + v] -= aug;
      res[v * n + u] += aug;
    }
    total += aug;
  }
  return total;
}

/* Independent Oracle 2: Brute-force all 2^(n-1) vertex bipartitions min-cut (pure definition!) */
static void brute_all_cuts(int n, const int64_t *cap, int64_t *pair_min) {
  int64_t inf = 4611686018427387903LL;
  for (int i = 0; i < n * n; i++) pair_min[i] = inf;
  uint32_t lim = 1U << (n - 1); /* fix vertex 0 on side 0 */
  for (uint32_t mask = 1U; mask < (1U << n) - 1U; mask++) {
    if (mask & 1U) continue; /* symmetry: keep bit 0 == 0 */
    (void)lim;
    int64_t cut = 0;
    for (int u = 0; u < n; u++) {
      if ((mask >> u) & 1U) continue;
      for (int v = 0; v < n; v++) {
        if ((mask >> v) & 1U) cut += cap[u * n + v];
      }
    }
    for (int u = 0; u < n; u++) {
      for (int v = u + 1; v < n; v++) {
        if (((mask >> u) & 1U) != ((mask >> v) & 1U)) {
          if (cut < pair_min[u * n + v]) {
            pair_min[u * n + v] = cut;
            pair_min[v * n + u] = cut;
          }
        }
      }
    }
  }
}

static int64_t eval_mask_cut(int n, const int64_t *cap, uint64_t smask) {
  int64_t c = 0;
  for (int u = 0; u < n; u++) {
    if (((smask >> u) & 1ULL) == 0ULL) continue;
    for (int v = 0; v < n; v++) {
      if (((smask >> v) & 1ULL) == 0ULL) c += cap[u * n + v];
    }
  }
  return c;
}

int main(void) {
  if (ghc_selfcheck() != 0) return fail("selfcheck");

  uint64_t seed = 0x60402748C0772EEULL;
  int64_t cap[40 * 40], fl[40], pair_cut[40 * 40], brute_min[12 * 12];
  int par[40];
  int pairs_checked = 0, brute_graphs = 0, distinct_cut_spectra = 0;

  /* 1. 70 seeded weighted graphs (n = 2..20, sparse/dense/disconnected) vs Edmonds-Karp & Brute-Force */
  for (int trial = 0; trial < 70; trial++) {
    int n = 2 + (trial % 19);
    double dens = (trial % 4 == 0) ? 0.18 : ((trial % 4 == 1) ? 0.35 : 0.65);
    memset(cap, 0, sizeof(int64_t) * (size_t)(n * n));
    for (int i = 0; i < n; i++) {
      for (int j = i + 1; j < n; j++) {
        double u = (double)(rng_next(&seed) & 0xFFFFULL) / 65536.0;
        if (u < dens) {
          int64_t w = 1 + (int64_t)(rng_next(&seed) % 25ULL);
          cap[i * n + j] = cap[j * n + i] = w;
        }
      }
    }

    if (ghc_build_tree(n, cap, par, fl) != 0) return fail("build_tree");
    if (n <= 10) {
      brute_all_cuts(n, cap, brute_min);
      brute_graphs++;
    }

    int64_t seen_vals[40];
    int n_seen = 0;
    for (int u = 0; u < n; u++) {
      for (int v = u + 1; v < n; v++) {
        int64_t tc = -1;
        uint64_t sm = 0ULL;
        if (ghc_query_mincut(n, par, fl, u, v, &tc, &sm) != 0) return fail("query");
        if (((sm >> u) & 1ULL) == 0ULL || ((sm >> v) & 1ULL) != 0ULL) return fail("mask_sep");
        if (eval_mask_cut(n, cap, sm) != tc) return fail("not_cut_equivalent");
        if (edmonds_karp_oracle(n, cap, u, v) != tc) return fail("edmonds_karp_mismatch");
        if (n <= 10 && brute_min[u * n + v] != tc) return fail("brute_cut_mismatch");
        pair_cut[u * n + v] = pair_cut[v * n + u] = tc;
        pairs_checked++;

        int dup = 0;
        for (int s = 0; s < n_seen; s++) if (seen_vals[s] == tc) { dup = 1; break; }
        if (!dup && n_seen < 40) seen_vals[n_seen++] = tc;
      }
    }
    /* Gomory-Hu theorem: at most n-1 distinct pairwise min-cut values across all n*(n-1)/2 pairs! */
    if (n_seen > n - 1) return fail("too_many_distinct_mincuts");
    if (n_seen >= 3) distinct_cut_spectra++;

    /* Ultrametric triangle inequality: lambda(a, c) >= min(lambda(a, b), lambda(b, c)) */
    for (int a = 0; a < n; a++)
      for (int b = 0; b < n; b++)
        for (int c = 0; c < n; c++) {
          if (a == b || b == c || a == c) continue;
          int64_t bc_min = (pair_cut[a * n + b] < pair_cut[b * n + c]) ? pair_cut[a * n + b] : pair_cut[b * n + c];
          if (pair_cut[a * n + c] < bc_min) return fail("ultrametric_violated");
        }
  }

  /* 2. Corruption tests:
   * (a) Flow-equivalent NON-Gomory-Hu tree on 0--(1)--2--(5)--1 (omitting Gusfield Step 5 rehang):
   *     edges (1,0)[w=1] and (2,1)[w=5] reproduce all 3 pairwise min-cut values (1, 1, 5),
   *     YET removing (2,1) yields cut {2} vs {0,1} of capacity 6 != 5 -> rejected by ghc_verify_tree!
   * (b) Valid cut capacities that are NOT minimum cuts: triangle 0-(5)-1-(5)-2-(1)-0 with tree
   *     (2,0)[w=6] and (1,0)[w=10] -> cut capacities match 6 and 10, but mincut(1,0) = 6 != 10 -> rejected!
   * (c) Negative edge capacity rejected. */
  const int64_t c_rehang[9] = {0, 0, 1,  0, 0, 5,  1, 5, 0};
  const int bad_p_floweq[3] = {-1, 0, 1};
  const int64_t bad_fl_floweq[3] = {0, 1, 5};
  if (ghc_verify_tree(3, c_rehang, bad_p_floweq, bad_fl_floweq) == 0)
    return fail("flow_only_non_cut_tree_accepted");

  const int64_t c_tri[9] = {0, 5, 1,  5, 0, 5,  1, 5, 0};
  const int bad_p_subopt[3] = {-1, 0, 0};
  const int64_t bad_fl_subopt[3] = {0, 10, 6};
  if (ghc_verify_tree(3, c_tri, bad_p_subopt, bad_fl_subopt) == 0)
    return fail("non_minimal_cut_tree_accepted");

  int64_t c_neg[4] = {0, -2, -2, 0};
  if (ghc_build_tree(2, c_neg, par, fl) != -1) return fail("neg_weight_accepted");

  /* 3. Universal total port determinism check */
  const double xp[4] = {1.4, -0.7, 2.2, 0.3}, xw[3] = {NAN, 1e9, -INFINITY};
  double y1[6], y2[6], y0[6];
  if (ghc_port(xp, 4, y1, 6) != 6 || ghc_port(xp, 4, y2, 6) != 6 || ghc_port(NULL, 0, y0, 6) != 6)
    return fail("port_len");
  if (memcmp(y1, y2, sizeof y1) != 0 || ghc_port(xw, 3, y2, 6) != 6 || ghc_port(xp, 4, NULL, 6) != -1)
    return fail("port_det");

  printf("ch12-gusfield-gomory-hu-cut-tree: pairs=%d brute_graphs=%d ultrametric_spectra=%d "
         "flow_only_rejected=1/1 PASS\n",
         pairs_checked, brute_graphs, distinct_cut_spectra);
  return 0;
}
