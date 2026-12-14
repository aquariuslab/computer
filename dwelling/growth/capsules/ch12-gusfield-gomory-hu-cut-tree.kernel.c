#ifndef GHC_KERNEL_C
#define GHC_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define GHC_MAX_N 40

static int ghc_valid_cap(int n, const int64_t *cap) {
  if (n < 1 || n > GHC_MAX_N || !cap) return -1;
  for (int i = 0; i < n; i++) {
    if (cap[i * n + i] != 0) return -1;
    for (int j = i + 1; j < n; j++) {
      if (cap[i * n + j] < 0 || cap[i * n + j] != cap[j * n + i]) return -1;
    }
  }
  return 0;
}

/* Dinic max-flow on residual matrix res[n*n]; outputs min-cut source side bitmask */
static int64_t ghc_dfs(int n, int u, int t, int64_t pushed, int64_t *res,
                       const int *lvl, int *it_ptr) {
  if (pushed == 0 || u == t) return pushed;
  for (int *cid = &it_ptr[u]; *cid < n; (*cid)++) {
    int v = *cid;
    int64_t avail = res[u * n + v];
    if (lvl[v] != lvl[u] + 1 || avail <= 0) continue;
    int64_t tr = ghc_dfs(n, v, t, (pushed < avail) ? pushed : avail, res, lvl, it_ptr);
    if (tr == 0) continue;
    res[u * n + v] -= tr;
    res[v * n + u] += tr;
    return tr;
  }
  return 0;
}

static int64_t ghc_maxflow(int n, const int64_t *cap, int s, int t, uint64_t *s_mask_out) {
  int64_t res[GHC_MAX_N * GHC_MAX_N], flow = 0;
  memcpy(res, cap, sizeof(int64_t) * (size_t)(n * n));
  int lvl[GHC_MAX_N], q[GHC_MAX_N], it_ptr[GHC_MAX_N];
  const int64_t inf = 4611686018427387903LL;

  for (;;) {
    for (int i = 0; i < n; i++) lvl[i] = -1;
    int qh = 0, qt = 0;
    lvl[s] = 0; q[qt++] = s;
    while (qh < qt) {
      int u = q[qh++];
      for (int v = 0; v < n; v++) {
        if (lvl[v] < 0 && res[u * n + v] > 0) { lvl[v] = lvl[u] + 1; q[qt++] = v; }
      }
    }
    if (lvl[t] < 0) break;
    for (int i = 0; i < n; i++) it_ptr[i] = 0;
    for (;;) {
      int64_t pushed = ghc_dfs(n, s, t, inf, res, lvl, it_ptr);
      if (pushed == 0) break;
      flow += pushed;
    }
  }
  if (s_mask_out) {
    uint64_t m = 0ULL;
    for (int i = 0; i < n; i++) if (lvl[i] >= 0) m |= (1ULL << i);
    *s_mask_out = m;
  }
  return flow;
}

/* Remove tree edge (child, parent[child]) and return bitmask of vertices in child's component */
static int ghc_tree_component(int n, const int *parent, int child, uint64_t *mask_out) {
  int q[GHC_MAX_N], vis[GHC_MAX_N], qh = 0, qt = 0;
  for (int i = 0; i < n; i++) vis[i] = 0;
  vis[child] = 1; q[qt++] = child;
  while (qh < qt) {
    int u = q[qh++];
    for (int v = 0; v < n; v++) {
      if (vis[v]) continue;
      int e1 = (u != child && parent[u] == v);
      int e2 = (v != child && parent[v] == u);
      if (e1 || e2) { vis[v] = 1; q[qt++] = v; }
    }
  }
  uint64_t m = 0ULL;
  for (int i = 0; i < n; i++) if (vis[i]) m |= (1ULL << i);
  *mask_out = m;
  return 0;
}

int ghc_verify_tree(int n, const int64_t *cap, const int *parent, const int64_t *fl) {
  if (ghc_valid_cap(n, cap) != 0 || !parent || !fl) return -1;
  if (parent[0] != -1 || fl[0] != 0) return -2;
  for (int i = 1; i < n; i++) {
    if (parent[i] < 0 || parent[i] >= n || parent[i] == i || fl[i] < 0) return -2;
  }
  /* Check acyclicity / spanning connectivity to root 0 */
  for (int i = 1; i < n; i++) {
    int cur = i, steps = 0;
    while (cur != 0 && steps <= n) { cur = parent[cur]; steps++; }
    if (cur != 0) return -3;
  }
  /* Cut-equivalence + pairwise optimality on all n-1 tree edges */
  for (int i = 1; i < n; i++) {
    uint64_t sm = 0ULL;
    ghc_tree_component(n, parent, i, &sm);
    if (((sm >> parent[i]) & 1ULL) != 0ULL) return -3;
    int64_t cut_cap = 0;
    for (int u = 0; u < n; u++) {
      if (((sm >> u) & 1ULL) == 0ULL) continue;
      for (int v = 0; v < n; v++) {
        if (((sm >> v) & 1ULL) == 0ULL) cut_cap += cap[u * n + v];
      }
    }
    if (cut_cap != fl[i]) return -4;
    if (ghc_maxflow(n, cap, i, parent[i], NULL) != fl[i]) return -5;
  }
  return 0;
}

/* Exact Gomory-Hu (1961) branch-contracted cut-tree construction (immune to min-cut ties) */
int ghc_build_tree(int n, const int64_t *cap, int *parent_out, int64_t *fl_out) {
  if (ghc_valid_cap(n, cap) != 0 || !parent_out || !fl_out) return -1;
  if (n == 1) { parent_out[0] = -1; fl_out[0] = 0; return 0; }

  int sup_of[GHC_MAX_N], te_u[GHC_MAX_N], te_v[GHC_MAX_N], n_sup = 1, n_te = 0;
  int64_t te_w[GHC_MAX_N];
  for (int i = 0; i < n; i++) sup_of[i] = 0;

  while (n_sup < n) {
    /* Find a supernode sp with >= 2 vertices, and pick two vertices s, t in sp */
    int sp = -1, s_orig = -1, t_orig = -1;
    for (int c = 0; c < n_sup && sp < 0; c++) {
      int first = -1;
      for (int v = 0; v < n; v++) if (sup_of[v] == c) {
        if (first < 0) first = v;
        else { sp = c; s_orig = first; t_orig = v; break; }
      }
    }
    if (sp < 0) return -2;

    /* Label connected branches of T_sup \ {sp} by BFS from each neighbor of sp */
    int branch_of_sup[GHC_MAX_N], nbr_edge[GHC_MAX_N], n_br = 0;
    for (int c = 0; c < n_sup; c++) branch_of_sup[c] = -1;
    branch_of_sup[sp] = -2;
    for (int e = 0; e < n_te; e++) {
      int nb = (te_u[e] == sp) ? te_v[e] : ((te_v[e] == sp) ? te_u[e] : -1);
      if (nb < 0) continue;
      int bid = n_br++;
      nbr_edge[bid] = e;
      int q[GHC_MAX_N], qh = 0, qt = 0;
      branch_of_sup[nb] = bid; q[qt++] = nb;
      while (qh < qt) {
        int cur = q[qh++];
        for (int f = 0; f < n_te; f++) {
          int w = (te_u[f] == cur) ? te_v[f] : ((te_v[f] == cur) ? te_u[f] : -1);
          if (w >= 0 && branch_of_sup[w] == -1) { branch_of_sup[w] = bid; q[qt++] = w; }
        }
      }
    }

    /* Build auxiliary contracted graph: individual vertices in sp, plus 1 node per branch */
    int aux_of[GHC_MAX_N], n_in_sp = 0, s_aux = -1, t_aux = -1;
    for (int v = 0; v < n; v++) {
      if (sup_of[v] == sp) {
        if (v == s_orig) s_aux = n_in_sp;
        if (v == t_orig) t_aux = n_in_sp;
        aux_of[v] = n_in_sp++;
      } else {
        aux_of[v] = -1;
      }
    }
    for (int v = 0; v < n; v++) {
      if (sup_of[v] != sp) aux_of[v] = n_in_sp + branch_of_sup[sup_of[v]];
    }
    int n_aux = n_in_sp + n_br;
    int64_t aux_cap[GHC_MAX_N * GHC_MAX_N];
    memset(aux_cap, 0, sizeof(int64_t) * (size_t)(n_aux * n_aux));
    for (int u = 0; u < n; u++)
      for (int v = u + 1; v < n; v++) {
        int au = aux_of[u], av = aux_of[v];
        if (au != av && cap[u * n + v] > 0) {
          aux_cap[au * n_aux + av] += cap[u * n + v];
          aux_cap[av * n_aux + au] += cap[u * n + v];
        }
      }

    uint64_t X_aux = 0ULL;
    int64_t f_cut = ghc_maxflow(n_aux, aux_cap, s_aux, t_aux, &X_aux);

    /* Split sp: X_aux side becomes new supernode sp_new = n_sup; complement stays sp */
    int sp_new = n_sup++;
    for (int v = 0; v < n; v++) {
      if (sup_of[v] == sp && (((X_aux >> aux_of[v]) & 1ULL) != 0ULL)) sup_of[v] = sp_new;
    }
    for (int bid = 0; bid < n_br; bid++) {
      if (((X_aux >> (n_in_sp + bid)) & 1ULL) != 0ULL) {
        int e = nbr_edge[bid];
        if (te_u[e] == sp) te_u[e] = sp_new;
        else if (te_v[e] == sp) te_v[e] = sp_new;
      }
    }
    te_u[n_te] = sp_new;
    te_v[n_te] = sp;
    te_w[n_te] = f_cut;
    n_te++;
  }

  /* Map singleton supernodes back to original vertices 0..n-1 and root tree at vertex 0 */
  int v_of_sup[GHC_MAX_N], adj_v[GHC_MAX_N][GHC_MAX_N], deg_t[GHC_MAX_N];
  int64_t adj_w[GHC_MAX_N][GHC_MAX_N];
  for (int i = 0; i < n; i++) { v_of_sup[sup_of[i]] = i; deg_t[i] = 0; parent_out[i] = -2; fl_out[i] = 0; }
  for (int e = 0; e < n_te; e++) {
    int u = v_of_sup[te_u[e]], v = v_of_sup[te_v[e]];
    adj_v[u][deg_t[u]] = v; adj_w[u][deg_t[u]] = te_w[e]; deg_t[u]++;
    adj_v[v][deg_t[v]] = u; adj_w[v][deg_t[v]] = te_w[e]; deg_t[v]++;
  }
  int q[GHC_MAX_N], qh = 0, qt = 0;
  parent_out[0] = -1; q[qt++] = 0;
  while (qh < qt) {
    int u = q[qh++];
    for (int k = 0; k < deg_t[u]; k++) {
      int v = adj_v[u][k];
      if (parent_out[v] == -2) {
        parent_out[v] = u;
        fl_out[v] = adj_w[u][k];
        q[qt++] = v;
      }
    }
  }
  return (ghc_verify_tree(n, cap, parent_out, fl_out) == 0) ? 0 : -2;
}

int ghc_query_mincut(int n, const int *parent, const int64_t *fl,
                     int u, int v, int64_t *cut_out, uint64_t *side_u_mask_out) {
  if (n < 2 || n > GHC_MAX_N || !parent || !fl || !cut_out) return -1;
  if (u < 0 || u >= n || v < 0 || v >= n || u == v) return -1;

  int depth[GHC_MAX_N];
  for (int i = 0; i < n; i++) {
    int d = 0, cur = i;
    while (cur != 0) {
      if (cur < 0 || cur >= n || d > n) return -1;
      cur = parent[cur]; d++;
    }
    depth[i] = d;
  }
  int a = u, b = v, bot_child = -1;
  int64_t best = 4611686018427387903LL;
  while (a != b) {
    if (depth[a] >= depth[b]) {
      if (fl[a] < best) { best = fl[a]; bot_child = a; }
      a = parent[a];
    } else {
      if (fl[b] < best) { best = fl[b]; bot_child = b; }
      b = parent[b];
    }
  }
  if (bot_child < 0) return -2;
  *cut_out = best;
  if (side_u_mask_out) {
    uint64_t m = 0ULL, full = (n == 64) ? ~0ULL : ((1ULL << n) - 1ULL);
    ghc_tree_component(n, parent, bot_child, &m);
    *side_u_mask_out = (((m >> u) & 1ULL) != 0ULL) ? m : (full & ~m);
  }
  return 0;
}

int ghc_selfcheck(void) {
  /* 3-vertex rehang witness 0 --(1)-- 2 --(5)-- 1: requires Gusfield Step 5 rehang */
  const int64_t c3[9] = {0, 0, 1,  0, 0, 5,  1, 5, 0};
  int p3[3]; int64_t f3[3];
  if (ghc_build_tree(3, c3, p3, f3) != 0) return 1;
  int64_t q12 = 0; uint64_t m12 = 0;
  if (ghc_query_mincut(3, p3, f3, 1, 2, &q12, &m12) != 0 || q12 != 5 || m12 != 2ULL) return 2;

  /* 6-vertex wheel-prism network */
  int64_t c6[36] = {0};
  const int edges[10][3] = {
    {0,1,7},{1,2,4},{2,3,9},{3,4,5},{4,0,6},{5,0,3},{5,1,8},{5,2,2},{5,3,4},{5,4,3}
  };
  for (int e = 0; e < 10; e++) {
    int u = edges[e][0], v = edges[e][1], w = edges[e][2];
    c6[u * 6 + v] = w; c6[v * 6 + u] = w;
  }
  int p6[6]; int64_t f6[6];
  if (ghc_build_tree(6, c6, p6, f6) != 0) return 3;
  for (int u = 0; u < 6; u++)
    for (int v = u + 1; v < 6; v++) {
      int64_t cv = 0;
      if (ghc_query_mincut(6, p6, f6, u, v, &cv, NULL) != 0) return 4;
      if (cv != ghc_maxflow(6, c6, u, v, NULL)) return 5;
    }
  return 0;
}

static double ghc_cx(const double *x, int n, int i) {
  return (n > 0 && x && isfinite(x[i % n])) ? x[i % n] : 0.0;
}

int ghc_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  int nv = 8 + ((int)floor(fmod(fabs(ghc_cx(x, n, 0)) * 5.0, 7.0))); /* 8..14 */
  int64_t cap[GHC_MAX_N * GHC_MAX_N];
  memset(cap, 0, sizeof(int64_t) * (size_t)(nv * nv));

  int64_t tot_w = 0;
  for (int i = 0; i < nv; i++) {
    int j1 = (i + 1) % nv;
    int64_t w0 = 2 + ((int64_t)floor(fmod(fabs(ghc_cx(x, n, i + 1)) * 9.0, 9.0)));
    cap[i * nv + j1] = cap[j1 * nv + i] = w0;
    for (int j = i + 2; j < nv; j++) {
      double ph = sin(1.37 * (double)(i + 1) + tanh(ghc_cx(x, n, i + j)))
                + cos(2.11 * (double)(j + 1) - tanh(ghc_cx(x, n, i * 2 + j)));
      if (ph > 0.55) {
        int64_t w = 1 + (int64_t)floor(4.0 * fabs(ph));
        cap[i * nv + j] = cap[j * nv + i] = w;
      }
    }
  }
  for (int i = 0; i < nv; i++) for (int j = i + 1; j < nv; j++) tot_w += cap[i * nv + j];

  int par[GHC_MAX_N];
  int64_t fl[GHC_MAX_N];
  if (ghc_build_tree(nv, cap, par, fl) != 0) return -2;

  int64_t gmin = fl[1], gmax = fl[1], tree_sum = 0;
  for (int i = 1; i < nv; i++) {
    if (fl[i] < gmin) gmin = fl[i];
    if (fl[i] > gmax) gmax = fl[i];
    tree_sum += fl[i];
  }
  int64_t c0n = 0;
  if (ghc_query_mincut(nv, par, fl, 0, nv - 1, &c0n, NULL) != 0) return -2;

  double out[6] = {
    (double)gmin, (double)gmax, (double)tree_sum, (double)c0n, (double)tot_w, (double)nv
  };
  int k = (m < 6) ? m : 6;
  for (int i = 0; i < k; i++) { if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2; y[i] = out[i]; }
  return k;
}

#endif /* GHC_KERNEL_C */
