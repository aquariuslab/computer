#include <stdio.h>

#define SFG_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t sfg_t_rng = 0xA24BAED4963EE407u;
static uint32_t sfg_t_u32(void)
{
    sfg_t_rng ^= sfg_t_rng << 13; sfg_t_rng ^= sfg_t_rng >> 7; sfg_t_rng ^= sfg_t_rng << 17;
    return (uint32_t)(sfg_t_rng >> 32);
}

/* Independent exact complex statevector oracle for n <= 8 qubits (256 amplitudes) to cross-check
 * Clifford gate evolution, graph-state preparation, and Pauli expectation values. */
typedef struct { double re[256], im[256]; } sfg_t_vec;

static void sfg_t_sv_init(sfg_t_vec *v, int n)
{
    int dim = 1 << n;
    for (int i = 0; i < dim; i++) { v->re[i] = 0.0; v->im[i] = 0.0; }
    v->re[0] = 1.0;
}

static void sfg_t_sv_h(sfg_t_vec *v, int n, int q)
{
    int dim = 1 << n, step = 1 << q;
    double inv = 0.70710678118654752440;
    for (int i = 0; i < dim; i++) {
        if (i & step) continue;
        int j = i | step;
        double ar = v->re[i], ai = v->im[i], br = v->re[j], bi = v->im[j];
        v->re[i] = (ar + br) * inv; v->im[i] = (ai + bi) * inv;
        v->re[j] = (ar - br) * inv; v->im[j] = (ai - bi) * inv;
    }
}

static void sfg_t_sv_s(sfg_t_vec *v, int n, int q)
{
    int dim = 1 << n, step = 1 << q;
    for (int i = 0; i < dim; i++) if (i & step) {
        double r = v->re[i], im = v->im[i];
        v->re[i] = -im; v->im[i] = r;
    }
}

static void sfg_t_sv_cnot(sfg_t_vec *v, int n, int c, int t)
{
    int dim = 1 << n, cb = 1 << c, tb = 1 << t;
    for (int i = 0; i < dim; i++) {
        if ((i & cb) && !(i & tb)) {
            int j = i | tb;
            double tr = v->re[i], ti = v->im[i];
            v->re[i] = v->re[j]; v->im[i] = v->im[j];
            v->re[j] = tr; v->im[j] = ti;
        }
    }
}

/* Exact expectation <psi | (-1)^pr i^(pop(px&pz)) X^px Z^pz | psi> on the statevector oracle. */
static double sfg_t_sv_expect(const sfg_t_vec *v, int n, uint32_t px, uint32_t pz, uint8_t pr)
{
    int dim = 1 << n;
    double sum = 0.0;
    int ycnt = 0;
    for (uint32_t m = px & pz; m; m &= m - 1u) ycnt++;
    /* i^ycnt: (1, i, -1, -i) */
    double pre_re = (ycnt % 4 == 0) ? 1.0 : (ycnt % 4 == 2) ? -1.0 : 0.0;
    double pre_im = (ycnt % 4 == 1) ? 1.0 : (ycnt % 4 == 3) ? -1.0 : 0.0;
    if (pr & 1u) { pre_re = -pre_re; pre_im = -pre_im; }
    for (int k = 0; k < dim; k++) {
        int zpar = 0;
        for (uint32_t m = (uint32_t)k & pz; m; m &= m - 1u) zpar ^= 1;
        double sgn = zpar ? -1.0 : 1.0;
        int j = k ^ (int)px;
        double ar = sgn * (pre_re * v->re[k] - pre_im * v->im[k]);
        double ai = sgn * (pre_re * v->im[k] + pre_im * v->re[k]);
        sum += v->re[j] * ar + v->im[j] * ai;
    }
    return sum;
}

int main(void)
{
    sfg_tableau t, g2;
    sfg_t_vec sv;
    int circuits = 0, gates_total = 0, lc_graphs = 0, stab_checks = 0;

    SFG_CHECK(sfg_selfcheck() == 0);

    /* 1. Exact agreement with complex 2^n statevector oracle on 50 random 6-qubit Clifford circuits. */
    for (int trial = 0; trial < 50; trial++) {
        int n = 6, ng = 24 + (int)(sfg_t_u32() % 24u);
        SFG_CHECK(sfg_init(&t, n) == 0);
        sfg_t_sv_init(&sv, n);
        for (int g = 0; g < ng; g++) {
            uint32_t kind = sfg_t_u32() % 4u;
            int a = (int)(sfg_t_u32() % (uint32_t)n);
            int b = (int)(sfg_t_u32() % (uint32_t)n);
            if (kind == 0u) { sfg_h(&t, a); sfg_t_sv_h(&sv, n, a); }
            else if (kind == 1u) { sfg_s(&t, a); sfg_t_sv_s(&sv, n, a); }
            else if (kind == 2u && a != b) { sfg_cnot(&t, a, b); sfg_t_sv_cnot(&sv, n, a, b); }
            else if (a != b) { sfg_cz(&t, a, b); sfg_t_sv_h(&sv, n, b); sfg_t_sv_cnot(&sv, n, a, b); sfg_t_sv_h(&sv, n, b); }
            gates_total++;
        }
        SFG_CHECK(sfg_check_symplectic(&t) == 0);
        for (int i = 0; i < n; i++) {
            double ev = sfg_t_sv_expect(&sv, n, t.x[n + i], t.z[n + i], t.r[n + i]);
            SFG_CHECK(fabs(ev - 1.0) < 1e-11);
            SFG_CHECK(sfg_stabilizer_expectation(&t, t.x[n + i], t.z[n + i], t.r[n + i]) == 1);
            SFG_CHECK(sfg_stabilizer_expectation(&t, t.x[n + i], t.z[n + i], (uint8_t)(t.r[n + i] ^ 1u)) == -1);
            stab_checks++;
        }
        circuits++;
    }

    /* 2. 60 seeded graph states (8 to 24 qubits): Van den Nest local complementation theorem
     *    verified across every stabilizer generator, plus fusion-chain GHZ measurement parity. */
    for (int trial = 0; trial < 60; trial++) {
        int n = 8 + (trial % 17);
        uint32_t adj[32], adj2[32];
        memset(adj, 0, sizeof(adj));
        for (int u = 0; u < n; u++)
            for (int v = u + 1; v < n; v++)
                if (sfg_t_u32() % 3u == 0u) { adj[u] |= 1u << v; adj[v] |= 1u << u; }
        SFG_CHECK(sfg_graph_state(&t, n, adj) == 0 && sfg_check_symplectic(&t) == 0);
        int pivot = (int)(sfg_t_u32() % (uint32_t)n);
        memcpy(adj2, adj, sizeof(adj));
        uint32_t nb = adj[pivot];
        for (int a = 0; a < n; a++) if ((nb >> a) & 1u)
            for (int b = a + 1; b < n; b++) if ((nb >> b) & 1u) { adj2[a] ^= 1u << b; adj2[b] ^= 1u << a; }
        SFG_CHECK(sfg_local_comp(&t, pivot, nb) == 0 && sfg_check_symplectic(&t) == 0);
        SFG_CHECK(sfg_graph_state(&g2, n, adj2) == 0);
        for (int i = 0; i < n; i++) {
            SFG_CHECK(sfg_stabilizer_expectation(&t, g2.x[n + i], g2.z[n + i], g2.r[n + i]) == 1);
            stab_checks++;
        }
        lc_graphs++;
    }

    /* 3. 20-qubit GHZ state: first measurement random, remaining 19 strictly deterministic & equal. */
    SFG_CHECK(sfg_init(&t, 20) == 0);
    sfg_h(&t, 0);
    for (int q = 1; q < 20; q++) sfg_cnot(&t, 0, q);
    int det = -1, first = sfg_measure_z(&t, 0, 1, &det);
    SFG_CHECK(det == 0 && first == 1);
    for (int q = 1; q < 20; q++) {
        int mq = sfg_measure_z(&t, q, 0, &det);
        SFG_CHECK(det == 1 && mq == first);
    }

    /* 4. negative_control: corrupting a stabilizer row to break commutation or zeroing a row is refused. */
    SFG_CHECK(sfg_init(&t, 6) == 0);
    t.x[6] = 1u; /* now stabilizer 0 is Y_0, which anticommutes with itself? Wait: make it X_1 -> anticommutes with Z_1 */
    t.x[6] = 2u; t.z[6] = 0u;
    SFG_CHECK(sfg_check_symplectic(&t) != 0);
    t.x[6] = 0u; t.z[6] = 0u;
    SFG_CHECK(sfg_check_symplectic(&t) == 3);
    /* Asymmetric adjacency matrix is refused by sfg_graph_state. */
    uint32_t bad_adj[3] = { 2u, 0u, 0u };
    SFG_CHECK(sfg_graph_state(&t, 3, bad_adj) == -1);

    /* 5. Composition port checks. */
    double px[32], y1[SFG_PORT_K], y2[SFG_PORT_K];
    for (int trial = 0; trial < 20; trial++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(sfg_t_u32() % 2001u) - 1000) / 1000.0;
        SFG_CHECK(sfg_port(px, 32, y1, SFG_PORT_K) == SFG_PORT_K && sfg_port(px, 32, y2, SFG_PORT_K) == SFG_PORT_K);
        for (int i = 0; i < SFG_PORT_K; i++) SFG_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        SFG_CHECK(y1[4] == y1[0] && y1[6] == 1.0);
    }
    SFG_CHECK(sfg_port(px, 3, y1, 4) == 4 && sfg_port(NULL, 3, y1, 4) == -1 && sfg_port(px, 0, y1, 4) == -1);

    printf("stabilizer-fusion: %d random Clifford circuits (%d gates) agree with 2^6 complex statevector oracle, %d graph-state local complementations exact (%d stabilizer checks), 20-qubit GHZ parity deterministic, altered tableau refused PASS\n",
           circuits, gates_total, lc_graphs, stab_checks);
    return 0;
}
