/* c83-hall-konig-bipartite-matching: maximum bipartite matching with its two certificates.
 *
 * Hopcroft-Karp finds a maximum matching M. One alternating search from the unmatched left
 * vertices then yields both witnesses of optimality:
 *   Konig   C = (L \ Z) u (R n Z) covers every edge and |C| = |M|;
 *   Hall    when M leaves a left vertex free, S = L n Z has |N(S)| = |S| - (free left) < |S|.
 * hkm_verify checks a result against the graph alone, so a result is a certificate. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define HKM_MAX_L 256
#define HKM_MAX_R 256
#define HKM_PORT_N 8
#define HKM_PORT_K 12

typedef struct {
    int size;          /* |M| */
    int cover_size;    /* |C| */
    int violator_size; /* |S|, 0 when every left vertex is matched */
    int violator_nbr;  /* |N(S)| */
    int mate_l[HKM_MAX_L];
    int mate_r[HKM_MAX_R];
    unsigned char cover_l[HKM_MAX_L];
    unsigned char cover_r[HKM_MAX_R];
    unsigned char viol_l[HKM_MAX_L];
} hkm_result;

static int hkm_args_ok(int nl, int nr, const int *off, const int *adj)
{
    if (nl < 0 || nr < 0 || nl > HKM_MAX_L || nr > HKM_MAX_R || !off || (!adj && nl > 0 && off[nl] > 0)) return 0;
    if (off[0] != 0) return 0;
    for (int u = 0; u < nl; u++) {
        if (off[u + 1] < off[u]) return 0;
        for (int e = off[u]; e < off[u + 1]; e++)
            if (adj[e] < 0 || adj[e] >= nr) return 0;
    }
    return 1;
}

/* Layered search from the free left vertices; returns 1 when a free right vertex is reachable. */
static int hkm_layers(int nl, const int *off, const int *adj, const hkm_result *r, int *dist, int *queue)
{
    int head = 0, tail = 0, found = 0;
    for (int u = 0; u < nl; u++) {
        dist[u] = r->mate_l[u] < 0 ? 0 : -1;
        if (dist[u] == 0) queue[tail++] = u;
    }
    while (head < tail) {
        int u = queue[head++];
        for (int e = off[u]; e < off[u + 1]; e++) {
            int w = r->mate_r[adj[e]];
            if (w < 0) found = 1;
            else if (dist[w] < 0) { dist[w] = dist[u] + 1; queue[tail++] = w; }
        }
    }
    return found;
}

/* One augmenting path from left vertex `root` along the layers, without recursion. */
static int hkm_augment(int root, const int *off, const int *adj, hkm_result *r, int *dist, int *it, int *stack)
{
    int top = 0;
    stack[top++] = root;
    while (top > 0) {
        int u = stack[top - 1];
        if (it[u] >= off[u + 1]) { dist[u] = -1; top--; continue; }
        int v = adj[it[u]++];
        int w = r->mate_r[v];
        if (w < 0) {
            /* flip the path held on the stack */
            for (int i = top - 1; i >= 0; i--) {
                int a = stack[i];
                int prev = r->mate_l[a];
                r->mate_l[a] = v;
                r->mate_r[v] = a;
                v = prev;
            }
            return 1;
        }
        if (dist[w] == dist[u] + 1) stack[top++] = w;
    }
    return 0;
}

int hkm_solve(int nl, int nr, const int *off, const int *adj, hkm_result *out)
{
    int dist[HKM_MAX_L], it[HKM_MAX_L], queue[HKM_MAX_L], stack[HKM_MAX_L];
    unsigned char zl[HKM_MAX_L], zr[HKM_MAX_R];
    if (!out || !hkm_args_ok(nl, nr, off, adj)) return -1;
    memset(out, 0, sizeof(*out));
    for (int u = 0; u < HKM_MAX_L; u++) out->mate_l[u] = -1;
    for (int v = 0; v < HKM_MAX_R; v++) out->mate_r[v] = -1;

    while (hkm_layers(nl, off, adj, out, dist, queue)) {
        for (int u = 0; u < nl; u++) it[u] = off[u];
        for (int u = 0; u < nl; u++)
            if (out->mate_l[u] < 0 && hkm_augment(u, off, adj, out, dist, it, stack)) out->size++;
    }

    /* Z: everything an alternating path from a free left vertex reaches. */
    memset(zl, 0, sizeof(zl));
    memset(zr, 0, sizeof(zr));
    int head = 0, tail = 0, free_left = 0;
    for (int u = 0; u < nl; u++)
        if (out->mate_l[u] < 0) { zl[u] = 1; queue[tail++] = u; free_left++; }
    while (head < tail) {
        int u = queue[head++];
        for (int e = off[u]; e < off[u + 1]; e++) {
            int v = adj[e];
            if (zr[v]) continue;
            zr[v] = 1;
            int w = out->mate_r[v];
            if (w >= 0 && !zl[w]) { zl[w] = 1; queue[tail++] = w; }
        }
    }
    for (int u = 0; u < nl; u++) {
        out->cover_l[u] = (unsigned char)!zl[u];
        out->cover_size += !zl[u];
    }
    for (int v = 0; v < nr; v++) {
        out->cover_r[v] = zr[v];
        out->cover_size += zr[v];
    }
    if (free_left > 0) {
        for (int u = 0; u < nl; u++) {
            out->viol_l[u] = zl[u];
            out->violator_size += zl[u];
        }
        for (int v = 0; v < nr; v++) out->violator_nbr += zr[v];
    }
    return 0;
}

/* 0 when `r` certifies itself against the graph; otherwise the number of the clause that does not hold. */
int hkm_verify(int nl, int nr, const int *off, const int *adj, const hkm_result *r)
{
    unsigned char nbr[HKM_MAX_R];
    int size = 0, cover = 0, s = 0, ns = 0;
    if (!r || !hkm_args_ok(nl, nr, off, adj)) return 1;
    for (int u = 0; u < nl; u++) {
        int v = r->mate_l[u];
        if (v < 0) continue;
        if (v >= nr || r->mate_r[v] != u) return 2;
        int present = 0;
        for (int e = off[u]; e < off[u + 1]; e++) present |= (adj[e] == v);
        if (!present) return 3;
        size++;
    }
    for (int v = 0; v < nr; v++)
        if (r->mate_r[v] >= 0 && (r->mate_r[v] >= nl || r->mate_l[r->mate_r[v]] != v)) return 4;
    if (size != r->size) return 5;
    for (int u = 0; u < nl; u++) {
        cover += r->cover_l[u] != 0;
        for (int e = off[u]; e < off[u + 1]; e++)
            if (!r->cover_l[u] && !r->cover_r[adj[e]]) return 6;
    }
    for (int v = 0; v < nr; v++) cover += r->cover_r[v] != 0;
    if (cover != r->cover_size || cover != size) return 7;
    memset(nbr, 0, sizeof(nbr));
    for (int u = 0; u < nl; u++) {
        if (!r->viol_l[u]) continue;
        s++;
        for (int e = off[u]; e < off[u + 1]; e++) nbr[adj[e]] = 1;
    }
    for (int v = 0; v < nr; v++) ns += nbr[v];
    if (s != r->violator_size || (s > 0 && ns != r->violator_nbr)) return 8;
    if (size < nl && !(s > 0 && ns < s)) return 9;
    if (size == nl && s != 0) return 10;
    return 0;
}

int hkm_selfcheck(void)
{
    static const int k33_off[4] = { 0, 3, 6, 9 };
    static const int k33_adj[9] = { 0, 1, 2, 0, 1, 2, 0, 1, 2 };
    static const int php_off[5] = { 0, 3, 6, 9, 12 };
    static const int php_adj[12] = { 0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2 };
    static const int path_off[4] = { 0, 1, 3, 4 };
    static const int path_adj[4] = { 0, 0, 1, 1 };
    static const int none_off[3] = { 0, 0, 0 };
    hkm_result r;
    if (hkm_solve(3, 3, k33_off, k33_adj, &r) != 0 || r.size != 3 || r.violator_size != 0) return 1;
    if (hkm_verify(3, 3, k33_off, k33_adj, &r) != 0) return 2;
    if (hkm_solve(4, 3, php_off, php_adj, &r) != 0 || r.size != 3) return 3;
    if (r.violator_size != 4 || r.violator_nbr != 3 || hkm_verify(4, 3, php_off, php_adj, &r) != 0) return 4;
    if (hkm_solve(3, 2, path_off, path_adj, &r) != 0 || r.size != 2 || r.cover_size != 2) return 5;
    if (hkm_verify(3, 2, path_off, path_adj, &r) != 0) return 6;
    if (hkm_solve(2, 2, none_off, k33_adj, &r) != 0 || r.size != 0 || r.violator_size != 2 || r.violator_nbr != 0) return 7;
    r.cover_l[0] = 1;
    if (hkm_verify(2, 2, none_off, k33_adj, &r) == 0) return 8;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, selects the edges of an 8 x 8 bipartite graph
 * (an edge where a mixed word of the two endpoints and the excitation is below a 3/8 threshold).
 * y = { |M|, |C|, |S|, |N(S)|, mate of left 0..7 }. */
int hkm_port(const double *x, int n, double *y, int m)
{
    int off[HKM_PORT_N + 1], adj[HKM_PORT_N * HKM_PORT_N];
    hkm_result r;
    uint64_t seed = 0x9E3779B97F4A7C15u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        seed = (seed ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        seed ^= seed >> 29;
    }
    int e = 0;
    for (int u = 0; u < HKM_PORT_N; u++) {
        off[u] = e;
        for (int v = 0; v < HKM_PORT_N; v++) {
            uint64_t h = (seed + (uint64_t)(u * HKM_PORT_N + v + 1) * 0x94D049BB133111EBu);
            h ^= h >> 31; h *= 0xD6E8FEB86659FD93u; h ^= h >> 32;
            if ((h & 7u) < 3u) adj[e++] = v;
        }
    }
    off[HKM_PORT_N] = e;
    if (hkm_solve(HKM_PORT_N, HKM_PORT_N, off, adj, &r) != 0) return -2;
    if (hkm_verify(HKM_PORT_N, HKM_PORT_N, off, adj, &r) != 0) return -2;
    double out[HKM_PORT_K];
    out[0] = r.size; out[1] = r.cover_size; out[2] = r.violator_size; out[3] = r.violator_nbr;
    for (int u = 0; u < HKM_PORT_N; u++) out[4 + u] = r.mate_l[u];
    int k = m < HKM_PORT_K ? m : HKM_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
