#include <stdio.h>

#define HKM_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t hkm_t_state = 0x2545F4914F6CDD1Du;
static uint32_t hkm_t_rand(void)
{
    hkm_t_state ^= hkm_t_state << 13; hkm_t_state ^= hkm_t_state >> 7; hkm_t_state ^= hkm_t_state << 17;
    return (uint32_t)(hkm_t_state >> 32);
}

/* Oracle: maximum matching by exhaustive dynamic programming over subsets of the right side. */
static int hkm_t_oracle(int nl, int nr, const int *off, const int *adj)
{
    static int best[1 << 12];
    int full = 1 << nr, top = 0;
    for (int s = 0; s < full; s++) best[s] = 0;
    for (int u = 0; u < nl; u++) {
        for (int s = full - 1; s >= 0; s--) {
            int cur = best[s];
            for (int e = off[u]; e < off[u + 1]; e++) {
                int bit = 1 << adj[e];
                if ((s & bit) && best[s ^ bit] + 1 > cur) cur = best[s ^ bit] + 1;
            }
            best[s] = cur;
        }
    }
    for (int s = 0; s < full; s++) if (best[s] > top) top = best[s];
    return top;
}

int main(void)
{
    static int off[HKM_MAX_L + 1], adj[HKM_MAX_L * 64];
    static hkm_result r, altered;
    int instances = 0, matched = 0, deficient = 0, max_gap = 0;

    HKM_CHECK(hkm_selfcheck() == 0);

    /* 400 seeded graphs against the exhaustive oracle, each result re-derived by hand below. */
    for (int t = 0; t < 400; t++) {
        int nl = 1 + (int)(hkm_t_rand() % 12u), nr = 1 + (int)(hkm_t_rand() % 12u);
        uint32_t density = 1u + hkm_t_rand() % 6u;
        int e = 0;
        for (int u = 0; u < nl; u++) {
            off[u] = e;
            for (int v = 0; v < nr; v++) if (hkm_t_rand() % 8u < density) adj[e++] = v;
        }
        off[nl] = e;
        HKM_CHECK(hkm_solve(nl, nr, off, adj, &r) == 0);
        HKM_CHECK(r.size == hkm_t_oracle(nl, nr, off, adj));
        HKM_CHECK(hkm_verify(nl, nr, off, adj, &r) == 0);
        HKM_CHECK(r.cover_size == r.size);
        for (int u = 0; u < nl; u++)
            for (int k = off[u]; k < off[u + 1]; k++) HKM_CHECK(r.cover_l[u] || r.cover_r[adj[k]]);
        if (r.size < nl) {
            unsigned char seen[HKM_MAX_R] = { 0 };
            int s = 0, ns = 0;
            for (int u = 0; u < nl; u++) {
                if (!r.viol_l[u]) continue;
                s++;
                for (int k = off[u]; k < off[u + 1]; k++) seen[adj[k]] = 1;
            }
            for (int v = 0; v < nr; v++) ns += seen[v];
            HKM_CHECK(s == r.violator_size && ns == r.violator_nbr && ns < s);
            HKM_CHECK(s - ns == nl - r.size);
            if (s - ns > max_gap) max_gap = s - ns;
            deficient++;
        } else {
            HKM_CHECK(r.violator_size == 0);
        }
        instances++;
        matched += r.size;
    }

    /* 65 pigeons, 64 holes: every pigeon fits every hole, and no assignment seats them all. */
    int e = 0;
    for (int u = 0; u < 65; u++) { off[u] = e; for (int v = 0; v < 64; v++) adj[e++] = v; }
    off[65] = e;
    HKM_CHECK(hkm_solve(65, 64, off, adj, &r) == 0 && r.size == 64 && r.cover_size == 64);
    HKM_CHECK(r.violator_size == 65 && r.violator_nbr == 64 && hkm_verify(65, 64, off, adj, &r) == 0);

    /* negative_control: an altered certificate is refused, clause by clause. */
    altered = r; altered.mate_l[0] = altered.mate_l[1];
    HKM_CHECK(hkm_verify(65, 64, off, adj, &altered) != 0);
    altered = r; altered.cover_r[5] = 0;
    HKM_CHECK(hkm_verify(65, 64, off, adj, &altered) != 0);
    altered = r; altered.viol_l[7] = 0;
    HKM_CHECK(hkm_verify(65, 64, off, adj, &altered) != 0);
    altered = r; altered.size = 65;
    HKM_CHECK(hkm_verify(65, 64, off, adj, &altered) != 0);
    off[3] = off[2] - 1;
    HKM_CHECK(hkm_solve(65, 64, off, adj, &r) == -1);
    HKM_CHECK(hkm_solve(HKM_MAX_L + 1, 4, off, adj, &r) == -1);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[HKM_PORT_K], y2[HKM_PORT_K], y3[HKM_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)((int)(hkm_t_rand() % 2001u) - 1000) / 1000.0;
    HKM_CHECK(hkm_port(x, 32, y1, HKM_PORT_K) == HKM_PORT_K && hkm_port(x, 32, y2, HKM_PORT_K) == HKM_PORT_K);
    for (int i = 0; i < HKM_PORT_K; i++) HKM_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
    HKM_CHECK(y1[0] == y1[1] && y1[0] >= 0.0 && y1[0] <= 8.0);
    x[3] += 0.5;
    HKM_CHECK(hkm_port(x, 32, y3, 4) == 4 && y3[0] == y3[1]);
    HKM_CHECK(hkm_port(x, 0, y3, 4) == -1 && hkm_port(NULL, 4, y3, 4) == -1);

    printf("hall-konig: %d graphs agree with the exhaustive oracle, %d edges matched, %d deficient with Hall witnesses (largest gap %d), php 65/64 refused with |S|=65 |N(S)|=64 PASS\n",
           instances, matched, deficient, max_gap);
    return 0;
}
