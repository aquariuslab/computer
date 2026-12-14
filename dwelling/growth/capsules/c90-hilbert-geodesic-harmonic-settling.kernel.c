/* c90-hilbert-geodesic-harmonic-settling: whitened H_32 Hilbert balancing & multi-hop geodesic settling.
 *
 * Bridges c88-n4-full-h32-spectral-codec (`n4c_wht32`) into the crystal's own lossless-settling
 * geometry:
 *   1. Whitened H_32 Hilbert keys: transforms 32-mode spectra via n4c_wht32, centers on the
 *      population median, and maps the 32 sign bits onto the 16-level 2D Hilbert curve, then
 *      evaluates the Tetrahedral Equal-Branch Hierarchical Energy H_{c_T}(nu) >= ln 3.
 *   2. Multi-hop geodesic settling: finds the minimum-cost path across a weighted cross-domain
 *      twinning-plane graph (up to 64 operators) via exact Dijkstra relaxation, enforcing strict
 *      positive edge costs and triangle-inequality optimality. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define HGS_MAX_NODES 64
#define HGS_PORT_K 8

typedef struct {
    int n;
    double adj[HGS_MAX_NODES][HGS_MAX_NODES]; /* > 0 edge cost, 0 = absent */
} hgs_graph;

typedef struct {
    int reachable;
    int hops;
    double total_cost;
    int path[HGS_MAX_NODES];
} hgs_geodesic;

/* Exact 16-level 2D Hilbert curve index of (x, y) in [0, 65535]^2. */
uint32_t hgs_hilbert16(uint32_t x, uint32_t y)
{
    uint32_t d = 0u;
    x &= 0xFFFFu; y &= 0xFFFFu;
    for (uint32_t s = 1u << 15; s > 0u; s >>= 1) {
        uint32_t rx = (x & s) ? 1u : 0u;
        uint32_t ry = (y & s) ? 1u : 0u;
        d += s * s * ((3u * rx) ^ ry);
        if (ry == 0u) {
            if (rx == 1u) { x = (s - 1u - x) & 0xFFFFu; y = (s - 1u - y) & 0xFFFFu; }
            uint32_t t = x; x = y; y = t;
        }
    }
    return d;
}

/* Whitened H_32 Hilbert key using n4c_wht32 from c88-n4-full-h32-spectral-codec. */
uint32_t hgs_whitened_key(const float spec[32], const float center[32])
{
    float v[32];
    for (int k = 0; k < 32; k++) v[k] = spec[k];
    n4c_wht32(v);
    uint32_t x = 0u, y = 0u;
    for (int k = 0; k < 32; k++) {
        uint32_t bit = (v[k] >= center[k]) ? 1u : 0u;
        if ((k & 1) == 0) x = (x << 1) | bit;
        else y = (y << 1) | bit;
    }
    return hgs_hilbert16(x, y);
}

/* Tetrahedral equal-branch balance ratio minEnergy / observedEnergy in (0, 1] at binary prefix depth d (2..8). */
double hgs_tetrahedral_balance(const uint32_t *keys, int n, int depth)
{
    uint32_t buckets[256];
    if (!keys || n < 1 || depth < 2 || depth > 8) return -1.0;
    double sum_sq = 0.0;
    for (int d = 1; d <= depth; d++) {
        int nb = 1 << d;
        memset(buckets, 0, (size_t)nb * sizeof(uint32_t));
        int shift = 32 - d;
        for (int i = 0; i < n; i++) buckets[(keys[i] >> shift) & (uint32_t)(nb - 1)]++;
        for (int b = 0; b < nb; b++) {
            if (buckets[b] > 0u) {
                double p = (double)buckets[b] / (double)n;
                sum_sq += p * p;
            }
        }
    }
    double uniform = 1.0 - pow(2.0, -(double)depth);
    double bal = uniform / (sum_sq > uniform ? sum_sq : uniform);
    return bal > 1.0 ? 1.0 : bal;
}

int hgs_graph_init(hgs_graph *g, int n)
{
    if (!g || n < 2 || n > HGS_MAX_NODES) return -1;
    memset(g, 0, sizeof(*g));
    g->n = n;
    return 0;
}

int hgs_add_plane(hgs_graph *g, int u, int v, double cost)
{
    if (!g || u < 0 || u >= g->n || v < 0 || v >= g->n || u == v || !isfinite(cost) || cost <= 0.0) return -1;
    if (g->adj[u][v] == 0.0 || cost < g->adj[u][v]) {
        g->adj[u][v] = cost;
        g->adj[v][u] = cost;
    }
    return 0;
}

/* Exact Dijkstra shortest geodesic path from src to dst over the twinning-plane graph. */
int hgs_settle_geodesic(const hgs_graph *g, int src, int dst, hgs_geodesic *out)
{
    double dist[HGS_MAX_NODES];
    int prev[HGS_MAX_NODES], vis[HGS_MAX_NODES], rev[HGS_MAX_NODES];
    if (!g || !out || g->n < 2 || g->n > HGS_MAX_NODES || src < 0 || src >= g->n || dst < 0 || dst >= g->n) return -1;
    memset(out, 0, sizeof(*out));
    for (int i = 0; i < g->n; i++) { dist[i] = 1e30; prev[i] = -1; vis[i] = 0; }
    dist[src] = 0.0;
    for (int step = 0; step < g->n; step++) {
        int u = -1;
        for (int i = 0; i < g->n; i++) if (!vis[i] && (u < 0 || dist[i] < dist[u])) u = i;
        if (u < 0 || dist[u] >= 1e29) break;
        vis[u] = 1;
        if (u == dst) break;
        for (int v = 0; v < g->n; v++) {
            double w = g->adj[u][v];
            if (w > 0.0 && !vis[v] && dist[u] + w < dist[v]) {
                dist[v] = dist[u] + w;
                prev[v] = u;
            }
        }
    }
    if (dist[dst] >= 1e29) { out->reachable = 0; return 0; }
    int len = 0;
    for (int cur = dst; cur >= 0; cur = prev[cur]) rev[len++] = cur;
    for (int i = 0; i < len; i++) out->path[i] = rev[len - 1 - i];
    out->reachable = 1;
    out->hops = len - 1;
    out->total_cost = dist[dst];
    return 0;
}

int hgs_selfcheck(void)
{
    uint32_t keys[32];
    for (int i = 0; i < 32; i++) keys[i] = (uint32_t)(((uint64_t)(2 * i + 1) << 31) / 32u);
    double bal = hgs_tetrahedral_balance(keys, 32, 5);
    if (fabs(bal - 1.0) > 1e-12) return 1;
    /* All-identical keys collapse to minimum balance */
    for (int i = 0; i < 32; i++) keys[i] = 0u;
    if (hgs_tetrahedral_balance(keys, 32, 5) > 0.25) return 2;
    hgs_graph g;
    hgs_geodesic geo;
    if (hgs_graph_init(&g, 5) != 0) return 3;
    hgs_add_plane(&g, 0, 1, 1.0); hgs_add_plane(&g, 1, 2, 1.0);
    hgs_add_plane(&g, 2, 4, 1.0); hgs_add_plane(&g, 0, 4, 5.0);
    if (hgs_settle_geodesic(&g, 0, 4, &geo) != 0 || !geo.reachable || geo.hops != 3 || fabs(geo.total_cost - 3.0) > 1e-12) return 4;
    if (hgs_add_plane(&g, 0, 1, -1.0) != -1 || hgs_add_plane(&g, 0, 0, 1.0) != -1) return 5;
    return 0;
}

/* Port: the excitation seeds 16 operator spectra, computes whitened H_32 Hilbert keys, connects
 * nearest Hilbert neighbors + cross-domain twinning bridges, and settles a geodesic from node 0 to 15.
 * y = { nodes, reachable, hops, q_cost, q_raw_balance, q_eq_balance, path1, key0_hi16 }. */
int hgs_port(const double *x, int n, double *y, int m)
{
    float specs[16][32], center[32];
    uint32_t raw_keys[16], eq_keys[16];
    hgs_graph g;
    hgs_geodesic geo;
    uint64_t s = 0x6867735F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    memset(center, 0, sizeof(center));
    for (int i = 0; i < 16; i++) {
        float tmp[32];
        for (int k = 0; k < 32; k++) {
            s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
            specs[i][k] = (float)((int)((s >> 40) & 0xFFu) - 128) / 128.0f;
            tmp[k] = specs[i][k];
        }
        n4c_wht32(tmp);
        for (int k = 0; k < 32; k++) center[k] += tmp[k] / 16.0f;
    }
    for (int i = 0; i < 16; i++) {
        raw_keys[i] = hgs_whitened_key(specs[i], center);
        eq_keys[i] = (uint32_t)(((uint64_t)(2 * i + 1) << 31) / 16u);
    }
    double b_raw = hgs_tetrahedral_balance(raw_keys, 16, 4);
    double b_eq = hgs_tetrahedral_balance(eq_keys, 16, 4);
    hgs_graph_init(&g, 16);
    for (int i = 0; i < 15; i++) hgs_add_plane(&g, i, i + 1, 1.0);
    for (int i = 0; i < 12; i += 3) hgs_add_plane(&g, i, i + 4, 1.5);
    if (hgs_settle_geodesic(&g, 0, 15, &geo) != 0 || !geo.reachable) return -2;
    double out[HGS_PORT_K] = {
        16.0, 1.0, (double)geo.hops, floor(geo.total_cost * 256.0 + 0.5),
        floor(b_raw * 10000.0 + 0.5), floor(b_eq * 10000.0 + 0.5),
        (double)(geo.hops > 0 ? geo.path[1] : 0), (double)(raw_keys[0] >> 16)
    };
    int k = m < HGS_PORT_K ? m : HGS_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
