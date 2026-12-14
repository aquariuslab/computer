/* c9-stabilizer-fusion-graph-state: exact binary symplectic Clifford tableau & graph-state fusion.
 *
 * An n-qubit stabilizer state (n <= 32) is carried by 2n rows of 2n+1 bits: n destabilizers
 * followed by n stabilizers, each encoded as (x_mask, z_mask, phase) representing
 * (-1)^phase * i^(popcount(x & z)) * prod_q X_q^{x_q} Z_q^{z_q}. Clifford gates H, S, CNOT, CZ
 * act in O(n) bit operations, preserving the symplectic commutation matrix Omega identically.
 * Graph states |G> = prod_{(u,v) in E} CZ_{u,v} |+>^n and local complementation LC(v) are exact. */

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>

#define SFG_MAX_Q 32
#define SFG_PORT_K 8

typedef struct {
    int n;
    uint32_t x[2 * SFG_MAX_Q];
    uint32_t z[2 * SFG_MAX_Q];
    uint8_t r[2 * SFG_MAX_Q];
} sfg_tableau;

static int sfg_pop32(uint32_t v)
{
    int c = 0;
    while (v) { v &= v - 1u; c++; }
    return c;
}

static int sfg_symp_inner(uint32_t x1, uint32_t z1, uint32_t x2, uint32_t z2)
{
    return sfg_pop32((x1 & z2) ^ (z1 & x2)) & 1;
}

/* Phase exponent g(x1,z1,x2,z2) in {-1,0,+1} summed over all qubits for Pauli multiplication. */
static int sfg_pauli_phase(uint32_t x1, uint32_t z1, uint32_t x2, uint32_t z2)
{
    uint32_t y1 = x1 & z1, x1o = x1 & ~z1, z1o = z1 & ~x1;
    uint32_t y2 = x2 & z2, x2o = x2 & ~z2, z2o = z2 & ~x2;
    int pos = sfg_pop32((x1o & y2) | (y1 & z2o) | (z1o & x2o));
    int neg = sfg_pop32((x1o & z2o) | (z1o & y2) | (y1 & x2o));
    return pos - neg;
}

static void sfg_rowmult(sfg_tableau *t, int dst, int src)
{
    int sum = 2 * (int)t->r[dst] + 2 * (int)t->r[src] + sfg_pauli_phase(t->x[src], t->z[src], t->x[dst], t->z[dst]);
    t->x[dst] ^= t->x[src];
    t->z[dst] ^= t->z[src];
    t->r[dst] = (uint8_t)(((sum & 3) == 2) ? 1u : 0u);
}

int sfg_init(sfg_tableau *t, int n)
{
    if (!t || n < 1 || n > SFG_MAX_Q) return -1;
    memset(t, 0, sizeof(*t));
    t->n = n;
    for (int i = 0; i < n; i++) {
        t->x[i] = 1u << i;          /* destabilizer X_i */
        t->z[n + i] = 1u << i;      /* stabilizer   Z_i */
    }
    return 0;
}

int sfg_h(sfg_tableau *t, int q)
{
    if (!t || q < 0 || q >= t->n) return -1;
    uint32_t bit = 1u << q;
    for (int i = 0; i < 2 * t->n; i++) {
        uint32_t xv = (t->x[i] & bit) ? 1u : 0u;
        uint32_t zv = (t->z[i] & bit) ? 1u : 0u;
        t->r[i] ^= (uint8_t)(xv & zv);
        if (xv != zv) { t->x[i] ^= bit; t->z[i] ^= bit; }
    }
    return 0;
}

int sfg_s(sfg_tableau *t, int q)
{
    if (!t || q < 0 || q >= t->n) return -1;
    uint32_t bit = 1u << q;
    for (int i = 0; i < 2 * t->n; i++) {
        if (t->x[i] & bit) {
            if (t->z[i] & bit) t->r[i] ^= 1u;
            t->z[i] ^= bit;
        }
    }
    return 0;
}

int sfg_cnot(sfg_tableau *t, int c, int target)
{
    if (!t || c < 0 || c >= t->n || target < 0 || target >= t->n || c == target) return -1;
    uint32_t cb = 1u << c, tb = 1u << target;
    for (int i = 0; i < 2 * t->n; i++) {
        uint32_t xc = (t->x[i] & cb) ? 1u : 0u;
        uint32_t zc = (t->z[i] & cb) ? 1u : 0u;
        uint32_t xt = (t->x[i] & tb) ? 1u : 0u;
        uint32_t zt = (t->z[i] & tb) ? 1u : 0u;
        t->r[i] ^= (uint8_t)(xc & zt & (xt ^ zc ^ 1u));
        if (xc) t->x[i] ^= tb;
        if (zt) t->z[i] ^= cb;
    }
    return 0;
}

int sfg_cz(sfg_tableau *t, int a, int b)
{
    if (!t || a < 0 || a >= t->n || b < 0 || b >= t->n || a == b) return -1;
    if (sfg_h(t, b) != 0) return -1;
    if (sfg_cnot(t, a, b) != 0) return -1;
    return sfg_h(t, b);
}

/* Verifies exact symplectic structure: stabilizers commute pairwise, destabilizers commute
 * pairwise, and destabilizer i anticommutes solely with stabilizer i. Returns 0 or clause > 0. */
int sfg_check_symplectic(const sfg_tableau *t)
{
    if (!t || t->n < 1 || t->n > SFG_MAX_Q) return 1;
    int n = t->n;
    uint32_t mask = (n == 32) ? 0xFFFFFFFFu : ((1u << n) - 1u);
    for (int i = 0; i < 2 * n; i++) {
        if ((t->x[i] & ~mask) || (t->z[i] & ~mask) || (t->r[i] > 1u)) return 2;
        if (t->x[i] == 0u && t->z[i] == 0u) return 3;
    }
    for (int i = 0; i < n; i++) {
        for (int j = i + 1; j < n; j++) {
            if (sfg_symp_inner(t->x[i], t->z[i], t->x[j], t->z[j]) != 0) return 4;
            if (sfg_symp_inner(t->x[n + i], t->z[n + i], t->x[n + j], t->z[n + j]) != 0) return 5;
        }
        for (int j = 0; j < n; j++) {
            int want = (i == j) ? 1 : 0;
            if (sfg_symp_inner(t->x[i], t->z[i], t->x[n + j], t->z[n + j]) != want) return 6;
        }
    }
    return 0;
}

/* Prepares graph state |G> from symmetric zero-diagonal adjacency bitmasks adj[0..n-1]. */
int sfg_graph_state(sfg_tableau *t, int n, const uint32_t *adj)
{
    if (!t || !adj || n < 1 || n > SFG_MAX_Q) return -1;
    uint32_t mask = (n == 32) ? 0xFFFFFFFFu : ((1u << n) - 1u);
    for (int u = 0; u < n; u++) {
        if ((adj[u] & ~mask) || (adj[u] & (1u << u))) return -1;
        for (int v = u + 1; v < n; v++)
            if (((adj[u] >> v) & 1u) != ((adj[v] >> u) & 1u)) return -1;
    }
    if (sfg_init(t, n) != 0) return -1;
    for (int u = 0; u < n; u++) sfg_h(t, u);
    for (int u = 0; u < n; u++)
        for (int v = u + 1; v < n; v++)
            if ((adj[u] >> v) & 1u) sfg_cz(t, u, v);
    return 0;
}

/* Local complementation LC(v) on a graph state: applies sqrt(-i X_v) = H S^3 H on v and S on N(v).
 * By Van den Nest's theorem this maps |G> to |tau_v(G)> where edges in N(v) are complemented. */
int sfg_local_comp(sfg_tableau *t, int v, uint32_t neighbors_mask)
{
    if (!t || v < 0 || v >= t->n) return -1;
    if (neighbors_mask & (1u << v)) return -1;
    sfg_h(t, v); sfg_s(t, v); sfg_s(t, v); sfg_s(t, v); sfg_h(t, v);
    for (int u = 0; u < t->n; u++)
        if ((neighbors_mask >> u) & 1u) sfg_s(t, u);
    return 0;
}

/* Checks whether Pauli operator (px, pz, pr) is in the stabilizer group of t.
 * Returns 1 if +P is stabilized, -1 if -P is stabilized, 0 if P does not commute with all stabilizers. */
int sfg_stabilizer_expectation(const sfg_tableau *t, uint32_t px, uint32_t pz, uint8_t pr)
{
    if (!t || t->n < 1 || t->n > SFG_MAX_Q) return 0;
    int n = t->n;
    for (int i = 0; i < n; i++)
        if (sfg_symp_inner(px, pz, t->x[n + i], t->z[n + i]) != 0) return 0;
    uint32_t ax = 0u, az = 0u;
    int phase2 = 0;
    for (int i = 0; i < n; i++) {
        if (sfg_symp_inner(px, pz, t->x[i], t->z[i])) {
            phase2 += 2 * (int)t->r[n + i] + sfg_pauli_phase(t->x[n + i], t->z[n + i], ax, az);
            ax ^= t->x[n + i];
            az ^= t->z[n + i];
        }
    }
    if (ax != px || az != pz) return 0;
    int r_got = ((phase2 & 3) == 2) ? 1 : 0;
    return (r_got == (int)(pr & 1u)) ? 1 : -1;
}

/* Measures Z_q; deterministic outcomes ignore `rand_bit`, random outcomes use `rand_bit & 1`. */
int sfg_measure_z(sfg_tableau *t, int q, int rand_bit, int *is_deterministic)
{
    if (!t || q < 0 || q >= t->n) return -1;
    int n = t->n, p = -1;
    uint32_t bit = 1u << q;
    for (int i = n; i < 2 * n; i++) {
        if (t->x[i] & bit) { p = i; break; }
    }
    if (p >= 0) {
        if (is_deterministic) *is_deterministic = 0;
        for (int i = 0; i < 2 * n; i++)
            if (i != p && (t->x[i] & bit)) sfg_rowmult(t, i, p);
        t->x[p - n] = t->x[p]; t->z[p - n] = t->z[p]; t->r[p - n] = t->r[p];
        t->x[p] = 0u; t->z[p] = bit; t->r[p] = (uint8_t)(rand_bit & 1);
        return (int)t->r[p];
    }
    if (is_deterministic) *is_deterministic = 1;
    int expv = sfg_stabilizer_expectation(t, 0u, bit, 0u);
    return (expv == 1) ? 0 : 1;
}

int sfg_selfcheck(void)
{
    sfg_tableau t, g2;
    uint32_t adj[4] = { 0x6u, 0xDu, 0x3u, 0x2u }; /* edges 0-1, 0-2, 1-2, 1-3 */
    if (sfg_init(&t, 2) != 0) return 1;
    sfg_h(&t, 0); sfg_cnot(&t, 0, 1); /* Bell pair (|00> + |11>)/sqrt(2) */
    if (sfg_check_symplectic(&t) != 0) return 2;
    if (sfg_stabilizer_expectation(&t, 3u, 0u, 0u) != 1 || sfg_stabilizer_expectation(&t, 0u, 3u, 0u) != 1) return 3;
    if (sfg_stabilizer_expectation(&t, 0u, 1u, 0u) != 0) return 4;
    int det = -1, m0 = sfg_measure_z(&t, 0, 1, &det), m1 = sfg_measure_z(&t, 1, 0, &det);
    if (m0 != 1 || m1 != 1 || det != 1) return 5;
    if (sfg_graph_state(&t, 4, adj) != 0 || sfg_check_symplectic(&t) != 0) return 6;
    /* LC(1) complements edges among neighbors {0, 2, 3} */
    uint32_t adj2[4] = { 0x6u, 0xDu, 0x3u, 0x2u };
    uint32_t nb = adj[1];
    for (int a = 0; a < 4; a++) if ((nb >> a) & 1u)
        for (int b = a + 1; b < 4; b++) if ((nb >> b) & 1u) { adj2[a] ^= 1u << b; adj2[b] ^= 1u << a; }
    sfg_local_comp(&t, 1, nb);
    sfg_graph_state(&g2, 4, adj2);
    for (int i = 0; i < 4; i++)
        if (sfg_stabilizer_expectation(&t, g2.x[4 + i], g2.z[4 + i], g2.r[4 + i]) != 1) return 7;
    if (sfg_init(&t, 0) != -1 || sfg_init(&t, 33) != -1 || sfg_cnot(&t, 1, 1) != -1) return 8;
    return 0;
}

/* Port: the excitation on a 2^-16 grid builds a 6-to-12-qubit graph state and applies local
 * complementation on one vertex, verifying exact stabilizer group equality and symplectic rank.
 * y = { qubits, edges_before, edges_after, lc_vertex, stabilized_generators, meas_bits, symplectic_ok, hash16 }. */
int sfg_port(const double *x, int n, double *y, int m)
{
    sfg_tableau t, ref;
    uint32_t adj[12], adj2[12];
    uint64_t s = 0x7366675F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    int nq = 6 + (int)(s % 7u), edges0 = 0, edges1 = 0;
    memset(adj, 0, sizeof(adj));
    for (int u = 0; u < nq; u++)
        for (int v = u + 1; v < nq; v++) {
            s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
            if ((s >> 62) == 0u) { adj[u] |= 1u << v; adj[v] |= 1u << u; edges0++; }
        }
    int v0 = (int)((s >> 12) % (uint64_t)nq);
    memcpy(adj2, adj, sizeof(adj));
    uint32_t nb = adj[v0];
    for (int a = 0; a < nq; a++) if ((nb >> a) & 1u)
        for (int b = a + 1; b < nq; b++) if ((nb >> b) & 1u) { adj2[a] ^= 1u << b; adj2[b] ^= 1u << a; }
    for (int u = 0; u < nq; u++)
        for (int v = u + 1; v < nq; v++)
            if ((adj2[u] >> v) & 1u) edges1++;
    if (sfg_graph_state(&t, nq, adj) != 0 || sfg_graph_state(&ref, nq, adj2) != 0) return -2;
    if (sfg_local_comp(&t, v0, nb) != 0 || sfg_check_symplectic(&t) != 0) return -2;
    int ok_gen = 0;
    for (int i = 0; i < nq; i++)
        if (sfg_stabilizer_expectation(&t, ref.x[nq + i], ref.z[nq + i], ref.r[nq + i]) == 1) ok_gen++;
    if (ok_gen != nq) return -2;
    uint32_t mcode = 0u;
    for (int q = 0; q < nq; q++) {
        int bit = sfg_measure_z(&t, q, (int)((s >> (q & 31)) & 1u), NULL);
        if (bit < 0) return -2;
        mcode |= (uint32_t)bit << q;
    }
    uint32_t h16 = (mcode ^ (uint32_t)(edges0 * 131 + edges1 * 257 + nq * 17)) & 0xFFFFu;
    double out[SFG_PORT_K] = { nq, edges0, edges1, v0, ok_gen, (double)mcode, 1.0, (double)h16 };
    int k = m < SFG_PORT_K ? m : SFG_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
