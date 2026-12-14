#include <stdio.h>

#define TSI_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t tsi_t_state = 0x6A09E667F3BCC909u;
static uint32_t tsi_t_rand(void)
{
    tsi_t_state ^= tsi_t_state << 13; tsi_t_state ^= tsi_t_state >> 7; tsi_t_state ^= tsi_t_state << 17;
    return (uint32_t)(tsi_t_state >> 32);
}

static int tsi_t_true(int lit, uint32_t bits)
{
    int v = lit > 0 ? lit : -lit;
    return (((bits >> (v - 1)) & 1u) != 0) == (lit > 0);
}

/* Oracle: the number of satisfying assignments, by trying them all. */
static int tsi_t_models(int nvars, int nclauses, const int *a, const int *b)
{
    int models = 0;
    for (uint32_t bits = 0; bits < (1u << nvars); bits++) {
        int ok = 1;
        for (int i = 0; i < nclauses && ok; i++) ok = tsi_t_true(a[i], bits) || tsi_t_true(b[i], bits);
        models += ok;
    }
    return models;
}

int main(void)
{
    static int a[TSI_MAX_CLAUSES], b[TSI_MAX_CLAUSES], comp[2 * TSI_MAX_VARS];
    static signed char model[TSI_MAX_VARS + 1];
    int sat = 0, unsat = 0, edges = 0, core = 0;

    TSI_CHECK(tsi_selfcheck() == 0);

    /* 500 seeded formulas of 2 to 14 variables against every assignment. */
    for (int t = 0; t < 500; t++) {
        int nvars = 2 + (int)(tsi_t_rand() % 13u);
        int nclauses = nvars + (int)(tsi_t_rand() % (uint32_t)(2 * nvars + 1));
        for (int i = 0; i < nclauses; i++) {
            a[i] = (1 + (int)(tsi_t_rand() % (uint32_t)nvars)) * ((tsi_t_rand() & 1u) ? -1 : 1);
            b[i] = (1 + (int)(tsi_t_rand() % (uint32_t)nvars)) * ((tsi_t_rand() & 1u) ? -1 : 1);
        }
        int models = tsi_t_models(nvars, nclauses, a, b);
        int status = tsi_solve(nvars, nclauses, a, b, model, &core);
        TSI_CHECK(status == (models > 0 ? 10 : 20));
        int ncomp = tsi_components(nvars, nclauses, a, b, comp);
        TSI_CHECK(ncomp >= 1 && ncomp <= 2 * nvars);
        /* the invariant shared with the Tarjan operator of cycle 80: completion order is reverse
         * topological, so no implication climbs to a later component */
        for (int i = 0; i < nclauses; i++) {
            int na = a[i] > 0 ? 2 * (a[i] - 1) : 2 * (-a[i] - 1) + 1, nb = b[i] > 0 ? 2 * (b[i] - 1) : 2 * (-b[i] - 1) + 1;
            TSI_CHECK(comp[nb] <= comp[na ^ 1] && comp[na] <= comp[nb ^ 1]);
            edges += 2;
        }
        for (int u = 0; u < 2 * nvars; u++) TSI_CHECK(comp[u] >= 0 && comp[u] < ncomp);
        if (status == 10) {
            for (int i = 0; i < nclauses; i++) {
                int ta = a[i] > 0 ? model[a[i]] == 1 : model[-a[i]] == -1, tb = b[i] > 0 ? model[b[i]] == 1 : model[-b[i]] == -1;
                TSI_CHECK(ta || tb);
            }
            for (int v = 1; v <= nvars; v++) {
                TSI_CHECK(model[v] == (comp[2 * (v - 1)] < comp[2 * (v - 1) + 1] ? 1 : -1));
                /* negative_control: a satisfiable formula has no two-way path for any variable */
                TSI_CHECK(tsi_verify_unsat(nvars, nclauses, a, b, v) != 0);
            }
            TSI_CHECK(core == 0);
            sat++;
        } else {
            TSI_CHECK(core >= 1 && core <= nvars && comp[2 * (core - 1)] == comp[2 * (core - 1) + 1]);
            TSI_CHECK(tsi_verify_unsat(nvars, nclauses, a, b, core) == 0);
            for (int v = 1; v < core; v++) TSI_CHECK(comp[2 * (v - 1)] != comp[2 * (v - 1) + 1] && tsi_verify_unsat(nvars, nclauses, a, b, v) != 0);
            unsat++;
        }
    }
    if (sat < 100 || unsat < 100) { printf("FAIL split sat=%d unsat=%d\n", sat, unsat); return 1; }

    /* A chain of 500 implications x1 -> x2 -> ... -> x500 with x1 forced: every variable is true. */
    a[0] = 1; b[0] = 1;
    for (int i = 1; i < 500; i++) { a[i] = -i; b[i] = i + 1; }
    TSI_CHECK(tsi_solve(500, 500, a, b, model, &core) == 10 && core == 0);
    for (int v = 1; v <= 500; v++) TSI_CHECK(model[v] == 1);
    TSI_CHECK(tsi_components(500, 500, a, b, comp) == 1000);
    /* negative_control: closing the chain with x500 -> not x1 leaves no model; the witness is x1,
     * and the same question asked of the open chain is answered no. */
    TSI_CHECK(tsi_verify_unsat(500, 500, a, b, 1) == 1 && tsi_verify_unsat(500, 500, a, b, 500) == 1);
    a[500] = -500; b[500] = -1;
    TSI_CHECK(tsi_solve(500, 501, a, b, model, &core) == 20 && core == 1);
    TSI_CHECK(tsi_verify_unsat(500, 501, a, b, 1) == 0 && tsi_verify_unsat(500, 501, a, b, 250) == 0);
    TSI_CHECK(tsi_components(500, 501, a, b, comp) == 1);
    /* without the forcing clause the closed chain is satisfiable again (all false) */
    TSI_CHECK(tsi_solve(500, 500, a + 1, b + 1, model, &core) == 10);
    for (int i = 1; i <= 500; i++) {
        int ta = a[i] > 0 ? model[a[i]] == 1 : model[-a[i]] == -1, tb = b[i] > 0 ? model[b[i]] == 1 : model[-b[i]] == -1;
        TSI_CHECK(ta || tb);
    }

    a[3] = 501;
    TSI_CHECK(tsi_solve(500, 500, a, b, model, &core) == -1 && tsi_verify_unsat(500, 500, a, b, 1) == -1);
    a[3] = -3;
    TSI_CHECK(tsi_verify_unsat(500, 500, a, b, 0) == -1 && tsi_solve(TSI_MAX_VARS + 1, 0, a, b, model, &core) == -1);
    TSI_CHECK(tsi_solve(0, 0, NULL, NULL, model, &core) == 10);

    double x[32], y1[TSI_PORT_K], y2[TSI_PORT_K];
    int port_sat = 0, port_unsat = 0;
    for (int t = 0; t < 40; t++) {
        for (int i = 0; i < 32; i++) x[i] = (double)((int)(tsi_t_rand() % 2001u) - 1000) / 1000.0;
        TSI_CHECK(tsi_port(x, 32, y1, TSI_PORT_K) == TSI_PORT_K && tsi_port(x, 32, y2, TSI_PORT_K) == TSI_PORT_K);
        for (int i = 0; i < TSI_PORT_K; i++) TSI_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
        TSI_CHECK((y1[0] == 10.0 && y1[4] == 0.0) || (y1[0] == 20.0 && y1[4] >= 1.0 && y1[5] == 0.0));
        if (y1[0] == 10.0) port_sat++; else port_unsat++;
    }
    TSI_CHECK(port_sat > 0 && port_unsat > 0);
    TSI_CHECK(tsi_port(x, 2, y1, 3) == 3 && tsi_port(x, 0, y1, 3) == -1 && tsi_port(NULL, 2, y1, 3) == -1);

    printf("2-sat: %d formulas agree with every assignment (%d models found, %d refuted with two-way paths), %d implication edges never climb the completion order, chain of 500 forced true and refuted when closed PASS\n",
           sat + unsat, sat, unsat, edges);
    return 0;
}
