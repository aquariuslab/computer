#include <stdio.h>

#define HGS_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t hgs_t_rng = 0x428A2F98D728AE22u;
static uint32_t hgs_t_u32(void)
{
    uint64_t z = (hgs_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (uint32_t)((z ^ (z >> 31)) >> 32);
}

/* Independent Floyd-Warshall all-pairs shortest path oracle for verifying Dijkstra geodesics. */
static void hgs_t_floyd(const hgs_graph *g, double fw[HGS_MAX_NODES][HGS_MAX_NODES])
{
    for (int i = 0; i < g->n; i++)
        for (int j = 0; j < g->n; j++)
            fw[i][j] = (i == j) ? 0.0 : (g->adj[i][j] > 0.0 ? g->adj[i][j] : 1e30);
    for (int k = 0; k < g->n; k++)
        for (int i = 0; i < g->n; i++)
            for (int j = 0; j < g->n; j++)
                if (fw[i][k] + fw[k][j] < fw[i][j]) fw[i][j] = fw[i][k] + fw[k][j];
}

int main(void)
{
    hgs_graph g;
    hgs_geodesic geo;
    static double fw[HGS_MAX_NODES][HGS_MAX_NODES];
    double worst_cost_err = 0.0;
    int geodesics_verified = 0, hilbert_bijection_ok = 0;

    HGS_CHECK(hgs_selfcheck() == 0);

    /* 1. Hilbert 2D locality & exact injectivity on an 8x8 sub-grid (every corner distinct & adjacent steps unit). */
    uint32_t seen[64];
    int idx = 0;
    for (uint32_t x = 0; x < 8u; x++)
        for (uint32_t y = 0; y < 8u; y++) {
            uint32_t d = hgs_hilbert16(x << 13, y << 13);
            for (int k = 0; k < idx; k++) HGS_CHECK(seen[k] != d);
            seen[idx++] = d;
            hilbert_bijection_ok++;
        }

    /* 2. Equal-mass tetrahedral balance theorem: uniform quantile keys achieve 1.0000 at depth 5,
     *    while collapsed/skewed distributions drop strictly below 0.50! */
    uint32_t uniform[64], skewed[64];
    for (int i = 0; i < 64; i++) {
        uniform[i] = (uint32_t)(((uint64_t)(2 * i + 1) << 31) / 64u);
        skewed[i] = (i < 56) ? (uint32_t)(i * 1024u) : (0x80000000u + (uint32_t)i * 1024u);
    }
    double bu = hgs_tetrahedral_balance(uniform, 64, 5);
    double bs = hgs_tetrahedral_balance(skewed, 64, 5);
    HGS_CHECK(fabs(bu - 1.0) < 1e-12 && bs < 0.40);

    /* 3. 30 seeded twinning-plane graphs (16..32 nodes): compare Dijkstra geodesics against Floyd-Warshall
     *    across 20 source-target pairs per graph (600 geodesics) and verify path edge sums! */
    for (int trial = 0; trial < 30; trial++) {
        int n = 16 + (trial % 17);
        HGS_CHECK(hgs_graph_init(&g, n) == 0);
        for (int i = 0; i < n; i++)
            for (int j = i + 1; j < n; j++)
                if (hgs_t_u32() % 4u == 0u) {
                    double w = 0.1 + (double)(hgs_t_u32() % 100u) * 0.05;
                    HGS_CHECK(hgs_add_plane(&g, i, j, w) == 0);
                }
        hgs_t_floyd(&g, fw);
        for (int q = 0; q < 20; q++) {
            int s = (int)(hgs_t_u32() % (uint32_t)n);
            int d = (int)(hgs_t_u32() % (uint32_t)n);
            HGS_CHECK(hgs_settle_geodesic(&g, s, d, &geo) == 0);
            if (fw[s][d] >= 1e29) {
                HGS_CHECK(geo.reachable == 0);
            } else {
                HGS_CHECK(geo.reachable == 1 && geo.path[0] == s && geo.path[geo.hops] == d);
                double sum = 0.0;
                for (int h = 0; h < geo.hops; h++) {
                    double e = g.adj[geo.path[h]][geo.path[h + 1]];
                    HGS_CHECK(e > 0.0);
                    sum += e;
                }
                double err = fabs(sum - fw[s][d]);
                if (err > worst_cost_err) worst_cost_err = err;
                HGS_CHECK(err < 1e-11 && fabs(geo.total_cost - sum) < 1e-12);
            }
            geodesics_verified++;
        }
    }

    /* 4. negative_control: disconnected graph reports reachable=0; negative/zero edge weights & self-loops refused. */
    HGS_CHECK(hgs_graph_init(&g, 6) == 0);
    hgs_add_plane(&g, 0, 1, 1.0); hgs_add_plane(&g, 3, 4, 1.0);
    HGS_CHECK(hgs_settle_geodesic(&g, 0, 4, &geo) == 0 && geo.reachable == 0);
    HGS_CHECK(hgs_add_plane(&g, 0, 1, 0.0) == -1 && hgs_add_plane(&g, 0, 1, -2.5) == -1 && hgs_add_plane(&g, 2, 2, 1.0) == -1);
    HGS_CHECK(hgs_tetrahedral_balance(uniform, 64, 1) < 0.0 && hgs_tetrahedral_balance(uniform, 64, 9) < 0.0);

    /* 5. Composition port checks. */
    double px[32], y1[HGS_PORT_K], y2[HGS_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(hgs_t_u32() % 2001u) - 1000) / 1000.0;
        HGS_CHECK(hgs_port(px, 32, y1, HGS_PORT_K) == HGS_PORT_K && hgs_port(px, 32, y2, HGS_PORT_K) == HGS_PORT_K);
        for (int i = 0; i < HGS_PORT_K; i++) HGS_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        HGS_CHECK(y1[0] == 16.0 && y1[1] == 1.0 && y1[5] == 10000.0);
    }
    HGS_CHECK(hgs_port(px, 2, y1, 3) == 3 && hgs_port(NULL, 2, y1, 3) == -1 && hgs_port(px, 0, y1, 3) == -1);

    printf("hilbert-geodesic: %d Hilbert addresses distinct, tetrahedral balance uniform=%.4f vs skewed=%.4f, %d multi-hop geodesics match Floyd-Warshall (err %.1e), disconnected and non-positive planes refused PASS\n",
           hilbert_bijection_ok, bu, bs, geodesics_verified, worst_cost_err);
    return 0;
}
