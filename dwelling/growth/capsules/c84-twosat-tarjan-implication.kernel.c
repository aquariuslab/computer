/* c84-twosat-tarjan-implication: 2-SAT settled by the components of its implication graph.
 *
 * A clause (a or b) is the two implications not a -> b and not b -> a. The formula has a model
 * exactly when no variable shares a strongly connected component with its negation. Tarjan's
 * search numbers the components in completion order, which is a reverse topological order of the
 * condensation: a literal is set true when its component completes before its negation's, so no
 * implication ever leads from a true literal to a false one. A refuted formula comes with a
 * witness that needs no component search: paths x -> not x and not x -> x.
 * Scratch is file scope: the entry points are not reentrant. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define TSI_MAX_VARS 512
#define TSI_MAX_CLAUSES 4096
#define TSI_PORT_VARS 12
#define TSI_PORT_CLAUSES 22
#define TSI_PORT_K 6

static int tsi_row[2 * TSI_MAX_VARS + 1], tsi_col[2 * TSI_MAX_CLAUSES];
static int tsi_index[2 * TSI_MAX_VARS], tsi_low[2 * TSI_MAX_VARS], tsi_comp[2 * TSI_MAX_VARS];
static int tsi_stack[2 * TSI_MAX_VARS], tsi_call[2 * TSI_MAX_VARS], tsi_edge[2 * TSI_MAX_VARS];

/* Node of a literal: 2(v-1) for +v, 2(v-1)+1 for -v; the negation is node ^ 1. */
static int tsi_node(int lit) { return lit > 0 ? 2 * (lit - 1) : 2 * (-lit - 1) + 1; }

static int tsi_args_ok(int nvars, int nclauses, const int *a, const int *b)
{
    if (nvars < 0 || nvars > TSI_MAX_VARS || nclauses < 0 || nclauses > TSI_MAX_CLAUSES) return 0;
    if (nclauses > 0 && (!a || !b)) return 0;
    for (int i = 0; i < nclauses; i++)
        if (a[i] == 0 || b[i] == 0 || a[i] > nvars || a[i] < -nvars || b[i] > nvars || b[i] < -nvars) return 0;
    return 1;
}

/* Builds the implication graph and returns the number of components (tsi_comp, completion order). */
static int tsi_search(int nvars, int nclauses, const int *a, const int *b)
{
    int nodes = 2 * nvars, counter = 0, ncomp = 0, top = 0;
    memset(tsi_row, 0, sizeof(tsi_row));
    for (int i = 0; i < nclauses; i++) { tsi_row[(tsi_node(a[i]) ^ 1) + 1]++; tsi_row[(tsi_node(b[i]) ^ 1) + 1]++; }
    for (int u = 0; u < nodes; u++) { tsi_row[u + 1] += tsi_row[u]; tsi_edge[u] = tsi_row[u]; tsi_index[u] = tsi_comp[u] = -1; }
    for (int i = 0; i < nclauses; i++) {
        tsi_col[tsi_edge[tsi_node(a[i]) ^ 1]++] = tsi_node(b[i]);
        tsi_col[tsi_edge[tsi_node(b[i]) ^ 1]++] = tsi_node(a[i]);
    }
    for (int root = 0; root < nodes; root++) {
        int depth = 0;
        if (tsi_index[root] >= 0) continue;
        tsi_call[0] = root;
        tsi_edge[root] = tsi_row[root];
        tsi_index[root] = tsi_low[root] = counter++;
        tsi_stack[top++] = root;
        while (depth >= 0) {
            int u = tsi_call[depth];
            if (tsi_edge[u] < tsi_row[u + 1]) {
                int w = tsi_col[tsi_edge[u]++];
                if (tsi_index[w] < 0) {
                    tsi_index[w] = tsi_low[w] = counter++;
                    tsi_stack[top++] = w;
                    tsi_edge[w] = tsi_row[w];
                    tsi_call[++depth] = w;
                } else if (tsi_comp[w] < 0 && tsi_index[w] < tsi_low[u]) tsi_low[u] = tsi_index[w];
            } else {
                if (tsi_low[u] == tsi_index[u]) {
                    int w;
                    do { w = tsi_stack[--top]; tsi_comp[w] = ncomp; } while (w != u);
                    ncomp++;
                }
                depth--;
                if (depth >= 0 && tsi_low[u] < tsi_low[tsi_call[depth]]) tsi_low[tsi_call[depth]] = tsi_low[u];
            }
        }
    }
    return ncomp;
}

/* comp[node] for the 2 * nvars literal nodes, numbered in completion order (component 0 is a sink
 * of the condensation). Returns the number of components, or -1. */
int tsi_components(int nvars, int nclauses, const int *a, const int *b, int *comp)
{
    if (!comp || !tsi_args_ok(nvars, nclauses, a, b)) return -1;
    int ncomp = tsi_search(nvars, nclauses, a, b);
    memcpy(comp, tsi_comp, sizeof(int) * (size_t)(2 * nvars));
    return ncomp;
}

/* clause i is (a[i] or b[i]), literals +v / -v, 1 <= v <= nvars. Returns 10 with model[v] = +1 / -1
 * (model[0] = 0), 20 with *core_var = the smallest variable that shares a component with its
 * negation, or -1 on a bad argument. */
int tsi_solve(int nvars, int nclauses, const int *a, const int *b, signed char *model, int *core_var)
{
    if (!model || !core_var || !tsi_args_ok(nvars, nclauses, a, b)) return -1;
    tsi_search(nvars, nclauses, a, b);
    *core_var = 0;
    for (int v = 1; v <= nvars; v++)
        if (tsi_comp[2 * (v - 1)] == tsi_comp[2 * (v - 1) + 1]) { *core_var = v; return 20; }
    model[0] = 0;
    for (int v = 1; v <= nvars; v++) model[v] = (signed char)(tsi_comp[2 * (v - 1)] < tsi_comp[2 * (v - 1) + 1] ? 1 : -1);
    return 10;
}

/* Breadth-first over the clause list itself: 1 when an implication path leads from `from` to `to`. */
static int tsi_reaches(int nvars, int nclauses, const int *a, const int *b, int from, int to)
{
    int head = 0, tail = 0;
    memset(tsi_index, 0, sizeof(int) * (size_t)(2 * nvars));
    tsi_index[from] = 1;
    tsi_stack[tail++] = from;
    while (head < tail) {
        int u = tsi_stack[head++];
        if (u == to) return 1;
        for (int i = 0; i < nclauses; i++) {
            int na = tsi_node(a[i]), nb = tsi_node(b[i]);
            if ((na ^ 1) == u && !tsi_index[nb]) { tsi_index[nb] = 1; tsi_stack[tail++] = nb; }
            if ((nb ^ 1) == u && !tsi_index[na]) { tsi_index[na] = 1; tsi_stack[tail++] = na; }
        }
    }
    return 0;
}

/* 0 when x -> not x and not x -> x both hold for x = core_var; 1 when the first path is absent,
 * 2 when the second is; -1 on a bad argument. Independent of the component search. */
int tsi_verify_unsat(int nvars, int nclauses, const int *a, const int *b, int core_var)
{
    if (!tsi_args_ok(nvars, nclauses, a, b) || core_var < 1 || core_var > nvars) return -1;
    int x = 2 * (core_var - 1);
    if (!tsi_reaches(nvars, nclauses, a, b, x, x ^ 1)) return 1;
    if (!tsi_reaches(nvars, nclauses, a, b, x ^ 1, x)) return 2;
    return 0;
}

int tsi_selfcheck(void)
{
    static const int ua[4] = { 1, -1, 1, -1 }, ub[4] = { 2, 2, -2, -2 };
    static const int ca[3] = { 1, -1, -2 }, cb[3] = { 1, 2, 3 };
    signed char model[4];
    int core = -1, comp[6];
    if (tsi_solve(2, 4, ua, ub, model, &core) != 20 || core != 1) return 1;
    if (tsi_verify_unsat(2, 4, ua, ub, 1) != 0 || tsi_verify_unsat(2, 4, ua, ub, 2) != 0) return 2;
    if (tsi_solve(3, 3, ca, cb, model, &core) != 10 || core != 0) return 3;
    if (model[1] != 1 || model[2] != 1 || model[3] != 1) return 4;
    if (tsi_verify_unsat(3, 3, ca, cb, 1) != 1 || tsi_verify_unsat(3, 3, ca, cb, 3) == 0) return 5;
    if (tsi_components(3, 3, ca, cb, comp) != 6 || comp[0] >= comp[1]) return 6;
    if (tsi_solve(2, 4, ua, ub, model, NULL) != -1 || tsi_solve(1, 4, ua, ub, model, &core) != -1) return 7;
    return 0;
}

/* Port: the excitation on a 2^-16 grid draws 22 clauses over 12 variables. The verdict is compared
 * with all 4096 assignments; a model is checked clause by clause and a refutation by its two paths.
 * y = { status 10 | 20, variables, clauses, components, core variable or 0, model word }. */
int tsi_port(const double *x, int n, double *y, int m)
{
    int a[TSI_PORT_CLAUSES], b[TSI_PORT_CLAUSES], core = 0, models = 0, word = 0, status, comp[2 * TSI_PORT_VARS];
    signed char model[TSI_PORT_VARS + 1];
    uint64_t s = 0x8EBC6AF09C88C6E3u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 29;
    }
    for (int i = 0; i < TSI_PORT_CLAUSES; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        a[i] = (1 + (int)((s >> 33) % TSI_PORT_VARS)) * (((s >> 20) & 1u) ? -1 : 1);
        b[i] = (1 + (int)((s >> 45) % TSI_PORT_VARS)) * (((s >> 21) & 1u) ? -1 : 1);
    }
    for (int bits = 0; bits < (1 << TSI_PORT_VARS); bits++) {
        int ok = 1;
        for (int i = 0; i < TSI_PORT_CLAUSES && ok; i++) {
            int va = a[i] > 0 ? a[i] : -a[i], vb = b[i] > 0 ? b[i] : -b[i];
            ok = (((bits >> (va - 1)) & 1) == (a[i] > 0)) || (((bits >> (vb - 1)) & 1) == (b[i] > 0));
        }
        models += ok;
    }
    status = tsi_solve(TSI_PORT_VARS, TSI_PORT_CLAUSES, a, b, model, &core);
    if (status != (models > 0 ? 10 : 20)) return -2;
    if (status == 20 && tsi_verify_unsat(TSI_PORT_VARS, TSI_PORT_CLAUSES, a, b, core) != 0) return -2;
    if (status == 10) {
        for (int i = 0; i < TSI_PORT_CLAUSES; i++) {
            int ta = a[i] > 0 ? model[a[i]] > 0 : model[-a[i]] < 0, tb = b[i] > 0 ? model[b[i]] > 0 : model[-b[i]] < 0;
            if (!ta && !tb) return -2;
        }
        for (int v = 1; v <= TSI_PORT_VARS; v++) word |= (model[v] > 0) << (v - 1);
    }
    double out[TSI_PORT_K] = { status, TSI_PORT_VARS, TSI_PORT_CLAUSES, tsi_components(TSI_PORT_VARS, TSI_PORT_CLAUSES, a, b, comp), core, word };
    int k = m < TSI_PORT_K ? m : TSI_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
