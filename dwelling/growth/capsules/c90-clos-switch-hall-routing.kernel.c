/* c90-clos-switch-hall-routing: a three-stage Clos optical switch routed by Hall decomposition.
 *
 * C(m, n, r): r ingress switches of n inputs, m middle switches, r egress switches of n outputs.
 * A permutation of the n*r terminals is a multigraph between ingress and egress switches in which
 * every switch has degree n. By Hall's theorem a regular bipartite multigraph holds a perfect
 * matching; taking one out leaves degree n - 1, so the requests split into n perfect matchings,
 * and each matching rides one middle switch (Slepian-Duguid: m >= n is rearrangeably
 * non-blocking). With n = m = 2 this is one level of a Benes network, and the two matchings are
 * the two colours of the looping algorithm.
 *
 * Depends on c83-hall-konig-bipartite-matching (hkm_solve). */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define CSR_MAX_R 32
#define CSR_MAX_N 16
#define CSR_MAX_M 32
#define CSR_MAX_T (CSR_MAX_R * CSR_MAX_N)
#define CSR_PORT_K 12

static int csr_is_permutation(int total, const int *perm)
{
    unsigned char seen[CSR_MAX_T];
    memset(seen, 0, sizeof(seen));
    for (int i = 0; i < total; i++) {
        if (perm[i] < 0 || perm[i] >= total || seen[perm[i]]) return 0;
        seen[perm[i]] = 1;
    }
    return 1;
}

/* middle[i] receives the middle switch that carries input terminal i to output terminal perm[i].
 * 0 routed; -1 bad argument; -2 perm is not a permutation; -3 m < n (the network can block). */
int csr_route(int n, int r, int m, const int *perm, int *middle)
{
    int cnt[CSR_MAX_R][CSR_MAX_R], off[CSR_MAX_R + 1], adj[CSR_MAX_R * CSR_MAX_R];
    hkm_result match;
    if (!perm || !middle || n < 1 || r < 1 || m < 1 || n > CSR_MAX_N || r > CSR_MAX_R || m > CSR_MAX_M) return -1;
    int total = n * r;
    if (!csr_is_permutation(total, perm)) return -2;
    if (m < n) return -3;
    memset(cnt, 0, sizeof(cnt));
    for (int i = 0; i < total; i++) { cnt[i / n][perm[i] / n]++; middle[i] = -1; }
    for (int k = 0; k < n; k++) {
        int e = 0;
        for (int a = 0; a < r; a++) {
            off[a] = e;
            for (int b = 0; b < r; b++) if (cnt[a][b] > 0) adj[e++] = b;
        }
        off[r] = e;
        if (hkm_solve(r, r, off, adj, &match) != 0 || match.size != r) return -4;
        for (int a = 0; a < r; a++) {
            int b = match.mate_l[a], placed = 0;
            for (int i = a * n; i < a * n + n && !placed; i++) {
                if (middle[i] < 0 && perm[i] / n == b) { middle[i] = k; placed = 1; }
            }
            if (!placed) return -4;
            cnt[a][b]--;
        }
    }
    return 0;
}

/* 0 when no middle switch carries two connections of one ingress switch or of one egress switch. */
int csr_verify(int n, int r, int m, const int *perm, const int *middle)
{
    unsigned char in_use[CSR_MAX_M][CSR_MAX_R], out_use[CSR_MAX_M][CSR_MAX_R];
    if (!perm || !middle || n < 1 || r < 1 || m < 1 || n > CSR_MAX_N || r > CSR_MAX_R || m > CSR_MAX_M) return 1;
    int total = n * r;
    if (!csr_is_permutation(total, perm)) return 2;
    memset(in_use, 0, sizeof(in_use));
    memset(out_use, 0, sizeof(out_use));
    for (int i = 0; i < total; i++) {
        int k = middle[i];
        if (k < 0 || k >= m) return 3;
        if (in_use[k][i / n]) return 4;
        if (out_use[k][perm[i] / n]) return 5;
        in_use[k][i / n] = 1;
        out_use[k][perm[i] / n] = 1;
    }
    return 0;
}

int csr_selfcheck(void)
{
    int perm[CSR_MAX_T], middle[CSR_MAX_T];
    for (int i = 0; i < 16; i++) perm[i] = i;
    if (csr_route(4, 4, 4, perm, middle) != 0 || csr_verify(4, 4, 4, perm, middle) != 0) return 1;
    for (int i = 0; i < 16; i++) perm[i] = 15 - i;
    if (csr_route(4, 4, 4, perm, middle) != 0 || csr_verify(4, 4, 4, perm, middle) != 0) return 2;
    for (int i = 0; i < 16; i++) perm[i] = (i * 5 + 3) % 16;
    if (csr_route(2, 8, 2, perm, middle) != 0 || csr_verify(2, 8, 2, perm, middle) != 0) return 3;
    for (int a = 0; a < 8; a++) if (middle[2 * a] == middle[2 * a + 1]) return 4;
    if (csr_route(4, 4, 3, perm, middle) != -3) return 5;
    perm[0] = perm[1];
    if (csr_route(4, 4, 4, perm, middle) != -2) return 6;
    if (csr_route(0, 4, 4, perm, middle) != -1) return 7;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, shuffles 16 terminals; they are routed through
 * C(4, 4, 4). y = { terminals, n, r, m, middle switch of inputs 0..7 }. */
int csr_port(const double *x, int n, double *y, int m)
{
    int perm[16], middle[16];
    uint64_t s = 0xD1B54A32D192ED03u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    for (int i = 0; i < 16; i++) perm[i] = i;
    for (int i = 15; i > 0; i--) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        int j = (int)((s >> 33) % (uint64_t)(i + 1));
        int t = perm[i]; perm[i] = perm[j]; perm[j] = t;
    }
    if (csr_route(4, 4, 4, perm, middle) != 0 || csr_verify(4, 4, 4, perm, middle) != 0) return -2;
    double out[CSR_PORT_K] = { 16.0, 4.0, 4.0, 4.0 };
    for (int i = 0; i < 8; i++) out[4 + i] = middle[i];
    int k = m < CSR_PORT_K ? m : CSR_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
