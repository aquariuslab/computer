#include <stdio.h>

#define CDL_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t cdl_t_state = 0x9E3779B97F4A7C15u;
static uint32_t cdl_t_rand(void)
{
    cdl_t_state ^= cdl_t_state << 13; cdl_t_state ^= cdl_t_state >> 7; cdl_t_state ^= cdl_t_state << 17;
    return (uint32_t)(cdl_t_state >> 32);
}

/* Oracle 1: every assignment of up to 16 variables. */
static int cdl_t_satisfiable(int nvars, int nclauses, const int *off, const int *lits)
{
    for (uint32_t bits = 0; bits < (1u << nvars); bits++) {
        int ok = 1;
        for (int i = 0; i < nclauses && ok; i++) {
            int hit = 0;
            for (int k = off[i]; k < off[i + 1] && !hit; k++) {
                int v = lits[k] > 0 ? lits[k] : -lits[k];
                hit = (((bits >> (v - 1)) & 1u) != 0) == (lits[k] > 0);
            }
            ok = hit;
        }
        if (ok) return 1;
    }
    return 0;
}

/* Oracle 2: a refutation checker by plain repeated scanning, sharing nothing with the solver.
 * 0 when every lemma is RUP and the empty clause is reached; otherwise the 1-based lemma number
 * that does not follow, or -2 when the trace ends without the empty clause. */
static int cdl_t_replay(int nvars, int nclauses, const int *off, const int *lits, const int *proof, int len)
{
    static signed char val[CDL_MAX_VARS + 1];
    int pos = 0, lemma = 0;
    while (pos < len) {
        int end = pos, conflict = 0, changed = 1;
        while (end < len && proof[end] != 0) end++;
        if (end == len) return -2;
        lemma++;
        for (int v = 0; v <= nvars; v++) val[v] = 0;
        for (int k = pos; k < end; k++) {
            int v = proof[k] > 0 ? proof[k] : -proof[k];
            val[v] = (signed char)(proof[k] > 0 ? -1 : 1);
        }
        while (changed && !conflict) {
            changed = 0;
            /* formula clauses, then the lemmas before this one */
            for (int pass = 0; pass < 2 && !conflict; pass++) {
                int count = pass == 0 ? nclauses : lemma - 1, cursor = 0;
                for (int i = 0; i < count && !conflict; i++) {
                    int from, to, open = 0, last = 0, sat = 0;
                    if (pass == 0) { from = off[i]; to = off[i + 1]; }
                    else { from = cursor; to = from; while (proof[to] != 0) to++; cursor = to + 1; }
                    for (int k = from; k < to && !sat; k++) {
                        const int l = pass == 0 ? lits[k] : proof[k];
                        int v = l > 0 ? l : -l, s = l > 0 ? val[v] : -val[v];
                        if (s > 0) sat = 1;
                        else if (s == 0 && (open == 0 || l != last)) { open++; last = l; }
                    }
                    if (sat) continue;
                    if (open == 0) conflict = 1;
                    else if (open == 1) { val[last > 0 ? last : -last] = (signed char)(last > 0 ? 1 : -1); changed = 1; }
                }
            }
        }
        if (!conflict) return lemma;
        if (end == pos) return 0;
        pos = end + 1;
    }
    return -2;
}

static int cdl_t_pigeons(int pigeons, int holes, int *off, int *lits)
{
    int n = 0, e = 0;
    for (int i = 0; i < pigeons; i++) { off[n++] = e; for (int j = 0; j < holes; j++) lits[e++] = holes * i + j + 1; }
    for (int j = 0; j < holes; j++)
        for (int i = 0; i < pigeons; i++)
            for (int k = i + 1; k < pigeons; k++) { off[n++] = e; lits[e++] = -(holes * i + j + 1); lits[e++] = -(holes * k + j + 1); }
    off[n] = e;
    return n;
}

int main(void)
{
    static int off[CDL_MAX_CLAUSES + 1], lits[CDL_MAX_LITS], proof[1 << 18], altered[1 << 18];
    static cdl_result r;
    int sat = 0, unsat = 0, conflicts = 0, replayed = 0, n;

    CDL_CHECK(cdl_selfcheck() == 0);

    /* 300 seeded 3-CNF formulas near the threshold, 6 to 16 variables, against both oracles. */
    for (int t = 0; t < 300; t++) {
        int nvars = 6 + (int)(cdl_t_rand() % 11u);
        int nclauses = (nvars * (400 + (int)(cdl_t_rand() % 60u))) / 100;
        for (int i = 0; i < nclauses; i++) {
            off[i] = 3 * i;
            for (int k = 0; k < 3; k++) {
                int v = 1 + (int)(cdl_t_rand() % (uint32_t)nvars);
                lits[3 * i + k] = (cdl_t_rand() & 1u) ? -v : v;
            }
        }
        off[nclauses] = 3 * nclauses;
        CDL_CHECK(cdl_solve(nvars, nclauses, off, lits, 0, &r, proof, 1 << 18) == 0);
        int truth = cdl_t_satisfiable(nvars, nclauses, off, lits);
        CDL_CHECK(r.status == (truth ? 10 : 20));
        conflicts += r.conflicts;
        if (r.status == 10) {
            for (int i = 0; i < nclauses; i++) {
                int hit = 0;
                for (int k = off[i]; k < off[i + 1]; k++) hit |= lits[k] > 0 ? r.model[lits[k]] == 1 : r.model[-lits[k]] == -1;
                CDL_CHECK(hit);
            }
            for (int v = 1; v <= nvars; v++) CDL_CHECK(r.model[v] == 1 || r.model[v] == -1);
            sat++;
        } else {
            CDL_CHECK(r.proof_len >= 1 && proof[r.proof_len - 1] == 0);
            CDL_CHECK(cdl_t_replay(nvars, nclauses, off, lits, proof, r.proof_len) == 0);
            replayed += r.proof_len;
            unsat++;
        }
    }
    CDL_CHECK(sat >= 60 && unsat >= 60);

    /* Pigeonhole: 5 into 4 and 6 into 5 are refuted and the traces replay; 5 into 5 has a model. */
    n = cdl_t_pigeons(5, 4, off, lits);
    CDL_CHECK(cdl_solve(20, n, off, lits, 0, &r, proof, 1 << 18) == 0 && r.status == 20);
    CDL_CHECK(cdl_t_replay(20, n, off, lits, proof, r.proof_len) == 0);
    int php54 = r.conflicts;
    replayed += r.proof_len;
    n = cdl_t_pigeons(6, 5, off, lits);
    CDL_CHECK(cdl_solve(30, n, off, lits, 0, &r, proof, 1 << 18) == 0 && r.status == 20 && r.learned == r.conflicts - 1);
    CDL_CHECK(cdl_t_replay(30, n, off, lits, proof, r.proof_len) == 0);
    int php65 = r.conflicts, php65_len = r.proof_len;

    /* negative_control: the same trace with its first lemma cut to one literal, and with its
     * closing empty clause removed, is refused by the checker. */
    int first = 0;
    while (proof[first] != 0) first++;
    CDL_CHECK(first >= 2);
    altered[0] = proof[0]; altered[1] = 0;
    for (int i = first + 1; i < php65_len; i++) altered[i - first + 1] = proof[i];
    CDL_CHECK(cdl_t_replay(30, n, off, lits, altered, php65_len - first + 1) == 1);
    CDL_CHECK(cdl_t_replay(30, n, off, lits, proof, php65_len - 1) == -2);
    /* negative_control: one conflict of budget settles nothing; a short trace buffer is reported. */
    CDL_CHECK(cdl_solve(30, n, off, lits, 1, &r, NULL, 0) == 0 && r.status == 0 && r.conflicts == 1);
    CDL_CHECK(cdl_solve(30, n, off, lits, 0, &r, proof, 3) == -2);
    lits[0] = 31;
    CDL_CHECK(cdl_solve(30, n, off, lits, 0, &r, NULL, 0) == -1);
    n = cdl_t_pigeons(5, 5, off, lits);
    CDL_CHECK(cdl_solve(25, n, off, lits, 0, &r, NULL, 0) == 0 && r.status == 10);
    for (int i = 0; i < n; i++) {
        int hit = 0;
        for (int k = off[i]; k < off[i + 1]; k++) hit |= lits[k] > 0 ? r.model[lits[k]] == 1 : r.model[-lits[k]] == -1;
        CDL_CHECK(hit);
    }

    /* A planted model in 100 variables and 420 clauses: found, and it satisfies every clause. */
    signed char planted[101];
    for (int v = 1; v <= 100; v++) planted[v] = (signed char)((cdl_t_rand() & 1u) ? 1 : -1);
    for (int i = 0; i < 420; i++) {
        int hit = 0;
        off[i] = 3 * i;
        while (!hit) {
            for (int k = 0; k < 3; k++) {
                int v = 1 + (int)(cdl_t_rand() % 100u);
                lits[3 * i + k] = (cdl_t_rand() & 1u) ? -v : v;
                hit |= (lits[3 * i + k] > 0) == (planted[v] > 0);
            }
        }
    }
    off[420] = 1260;
    CDL_CHECK(cdl_solve(100, 420, off, lits, 0, &r, NULL, 0) == 0 && r.status == 10);
    for (int i = 0; i < 420; i++) {
        int hit = 0;
        for (int k = off[i]; k < off[i + 1]; k++) hit |= lits[k] > 0 ? r.model[lits[k]] == 1 : r.model[-lits[k]] == -1;
        CDL_CHECK(hit);
    }
    int planted_conflicts = r.conflicts;

    double x[32], y1[CDL_PORT_K], y2[CDL_PORT_K];
    int port_sat = 0, port_unsat = 0;
    for (int t = 0; t < 40; t++) {
        for (int i = 0; i < 32; i++) x[i] = (double)((int)(cdl_t_rand() % 2001u) - 1000) / 1000.0;
        CDL_CHECK(cdl_port(x, 32, y1, CDL_PORT_K) == CDL_PORT_K && cdl_port(x, 32, y2, CDL_PORT_K) == CDL_PORT_K);
        for (int i = 0; i < CDL_PORT_K; i++) CDL_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
        CDL_CHECK((y1[0] == 10.0 && y1[6] >= 1.0) || (y1[0] == 20.0 && y1[6] == 0.0));
        if (y1[0] == 10.0) port_sat++; else port_unsat++;
    }
    CDL_CHECK(port_sat > 0 && port_unsat > 0);
    CDL_CHECK(cdl_port(x, 1, y1, 2) == 2 && cdl_port(x, 0, y1, 2) == -1 && cdl_port(NULL, 4, y1, 2) == -1);

    printf("cdcl: 300 formulas agree with all assignments (%d sat, %d unsat, %d conflicts), %d trace ints replayed by an independent checker, php 5/4 in %d and 6/5 in %d conflicts, planted model of 100 variables found after %d conflicts PASS\n",
           sat, unsat, conflicts, replayed + php65_len, php54, php65, planted_conflicts);
    return 0;
}
