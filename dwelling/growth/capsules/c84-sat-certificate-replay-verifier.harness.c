#include <stdio.h>

#define SCR_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t scr_t_state = 0xC2B2AE3D27D4EB4Fu;
static uint32_t scr_t_rand(void)
{
    scr_t_state ^= scr_t_state << 13; scr_t_state ^= scr_t_state >> 7; scr_t_state ^= scr_t_state << 17;
    return (uint32_t)(scr_t_state >> 32);
}

/* Oracle: the first falsified clause (1-based) under an assignment word, 0 when all hold. */
static int scr_t_falsified(int nclauses, const int *off, const int *lits, uint32_t bits)
{
    for (int i = 0; i < nclauses; i++) {
        int hit = 0;
        for (int k = off[i]; k < off[i + 1] && !hit; k++) {
            int v = lits[k] > 0 ? lits[k] : -lits[k];
            hit = (((bits >> (v - 1)) & 1u) != 0) == (lits[k] > 0);
        }
        if (!hit) return i + 1;
    }
    return 0;
}

/* The layered refutation, written here from its definition: for k = n-1 down to 0, one lemma that
 * forbids each assignment of the first k variables. It is a valid RUP refutation of every
 * unsatisfiable formula on n variables, and of no satisfiable one. */
static int scr_t_layers(int nvars, int *proof)
{
    int len = 0;
    for (int k = nvars - 1; k >= 0; k--)
        for (uint32_t bits = 0; bits < (1u << k); bits++) {
            for (int v = 1; v <= k; v++) proof[len++] = ((bits >> (v - 1)) & 1u) ? -v : v;
            proof[len++] = 0;
        }
    return len;
}

static int scr_t_pigeons(int pigeons, int holes, int *off, int *lits)
{
    int n = 0, e = 0;
    for (int i = 0; i < pigeons; i++) { off[n++] = e; for (int j = 0; j < holes; j++) lits[e++] = holes * i + j + 1; }
    for (int j = 0; j < holes; j++)
        for (int i = 0; i < pigeons; i++)
            for (int k = i + 1; k < pigeons; k++) { off[n++] = e; lits[e++] = -(holes * i + j + 1); lits[e++] = -(holes * k + j + 1); }
    off[n] = e;
    return n;
}

/* Domino placement formula of a size x size board without two opposite corners. Per square one
 * clause "some domino covers it" (its index is kept in alo[]), then "no two dominoes cover it".
 * cell_dominoes[s] lists the dominoes on square s. Returns the clause count; *nvars = dominoes. */
static int scr_t_board(int size, int *off, int *lits, int *nvars, int *alo, int cell_dominoes[][4], int *cell_count)
{
    int n = 0, e = 0, dominoes = 0, last = size * size - 1;
    for (int s = 0; s <= last; s++) cell_count[s] = 0;
    for (int s = 1; s < last; s++) {
        if (s + size < last) { dominoes++; cell_dominoes[s][cell_count[s]++] = dominoes; cell_dominoes[s + size][cell_count[s + size]++] = dominoes; }
        if (s % size != size - 1 && s + 1 < last) { dominoes++; cell_dominoes[s][cell_count[s]++] = dominoes; cell_dominoes[s + 1][cell_count[s + 1]++] = dominoes; }
    }
    for (int s = 1; s < last; s++) {
        alo[s] = n;
        off[n++] = e;
        for (int k = 0; k < cell_count[s]; k++) lits[e++] = cell_dominoes[s][k];
        for (int a = 0; a < cell_count[s]; a++)
            for (int b = a + 1; b < cell_count[s]; b++) { off[n++] = e; lits[e++] = -cell_dominoes[s][a]; lits[e++] = -cell_dominoes[s][b]; }
    }
    off[n] = e;
    *nvars = dominoes;
    return n;
}

int main(void)
{
    static int off[2048], lits[8192], proof[16384], demands[64], goff[65], glits[512], g2off[65], g2lits[512], alo[64], cells[64][4], cell_count[64];
    static signed char model[SCR_MAX_VARS + 1];
    int refuted = 0, satisfiable = 0, lemmas = 0, n, nvars, len;

    SCR_CHECK(scr_selfcheck() == 0);

    /* 200 seeded 3-CNF formulas of 4 to 8 variables, then 4 of 10 variables: the layered
     * refutation replays exactly when the truth table has no model. */
    for (int t = 0; t < 204; t++) {
        nvars = t < 200 ? 4 + (int)(scr_t_rand() % 5u) : 10;
        n = (nvars * (430 + (int)(scr_t_rand() % 170u))) / 100;
        for (int i = 0; i < n; i++) {
            off[i] = 3 * i;
            for (int k = 0; k < 3; k++) {
                int v = 1 + (int)(scr_t_rand() % (uint32_t)nvars);
                lits[3 * i + k] = (scr_t_rand() & 1u) ? -v : v;
            }
        }
        off[n] = 3 * n;
        int found = -1;
        for (uint32_t bits = 0; bits < (1u << nvars) && found < 0; bits++)
            if (scr_t_falsified(n, off, lits, bits) == 0) found = (int)bits;
        len = scr_t_layers(nvars, proof);
        int rc = scr_replay_rup(nvars, n, off, lits, proof, len);
        if (found < 0) {
            SCR_CHECK(rc == 0);
            refuted++;
            lemmas += (1 << nvars) - 1;
        } else {
            SCR_CHECK(rc > 0);
            for (int v = 1; v <= nvars; v++) model[v] = (signed char)((((uint32_t)found >> (v - 1)) & 1u) ? 1 : -1);
            SCR_CHECK(scr_check_model(nvars, n, off, lits, model) == 0);
            /* negative_control: every single flipped bit is judged as the truth table judges it */
            for (int v = 1; v <= nvars; v++) {
                model[v] = (signed char)-model[v];
                SCR_CHECK(scr_check_model(nvars, n, off, lits, model) == scr_t_falsified(n, off, lits, (uint32_t)found ^ (1u << (v - 1))));
                model[v] = (signed char)-model[v];
            }
            model[1] = 0;
            SCR_CHECK(scr_check_model(nvars, n, off, lits, model) == n + 1);
            satisfiable++;
        }
    }
    SCR_CHECK(refuted >= 40 && satisfiable >= 40);

    /* The eight clauses over a, b with c, d: no single literal is RUP, so order matters. */
    static const int g_off[9] = { 0, 3, 6, 9, 12, 15, 18, 21, 24 };
    static const int g_lits[24] = { 1, 2, 3, 1, 2, -3, 1, -2, 4, 1, -2, -4, -1, 2, 3, -1, 2, -3, -1, -2, 4, -1, -2, -4 };
    static const int good[8] = { 1, 2, 0, 1, 0, 2, 0, 0 };
    static const int altered_literal[8] = { 1, 2, 0, 3, 0, 2, 0, 0 };
    static const int dropped_lemma[5] = { 1, 0, 2, 0, 0 };
    static const int only_empty[1] = { 0 };
    static const int unterminated[3] = { 1, 2, 3 };
    static const int out_of_range[3] = { 1, 5, 0 };
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, good, 8) == 0);
    /* negative_control: one altered literal, a dropped lemma, a missing empty clause, an
     * unsupported empty clause, and the same refutation claimed after a clause is removed. */
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, altered_literal, 8) == 2);
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, dropped_lemma, 5) == 1);
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, good, 7) == -2);
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, only_empty, 1) == 1);
    SCR_CHECK(scr_replay_rup(4, 7, g_off, g_lits, good, 8) == 4);
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, unterminated, 3) == -1);
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, out_of_range, 3) == -1);
    SCR_CHECK(scr_replay_rup(4, 8, g_off, g_lits, NULL, 0) == -2);

    /* The shared invariant with the CDCL capsule: the trace cdl_solve writes for four pigeons in
     * three holes (variable 3i + j + 1; 7 conflicts, 19 ints) is a refutation here as well. */
    static const int scr_t_cdl_trace[19] = { -5, 9, 12, 0, -3, 0, -8, 5, 0, -12, 5, 8, 0, -4, 12, 0, 5, 0, 0 };
    static const int scr_t_cdl_cut[17] = { -5, 0, -3, 0, -8, 5, 0, -12, 5, 8, 0, -4, 12, 0, 5, 0, 0 };
    n = scr_t_pigeons(4, 3, off, lits);
    SCR_CHECK(scr_replay_rup(12, n, off, lits, scr_t_cdl_trace, 19) == 0);
    /* negative_control: its first lemma cut to one literal no longer follows */
    SCR_CHECK(scr_replay_rup(12, n, off, lits, scr_t_cdl_cut, 17) == 1);
    SCR_CHECK(scr_replay_rup(12, n - 1, off, lits, scr_t_cdl_trace, 19) > 0);

    /* Counting certificates: n + 1 pigeons demand a hole each, each hole is one group. */
    int counted = 0;
    for (int holes = 2; holes <= 7; holes++) {
        n = scr_t_pigeons(holes + 1, holes, off, lits);
        nvars = holes * (holes + 1);
        for (int i = 0; i <= holes; i++) demands[i] = i;
        for (int j = 0; j < holes; j++) {
            goff[j] = j * (holes + 1);
            for (int i = 0; i <= holes; i++) glits[goff[j] + i] = holes * i + j + 1;
        }
        goff[holes] = holes * (holes + 1);
        SCR_CHECK(scr_check_count(nvars, n, off, lits, holes + 1, demands, holes, goff, glits) == 0);
        counted++;
        /* negative_control: as many pigeons as holes (5), a literal left out of its group (3),
         * a demand listed twice (1), and a group holding two holes of one pigeon (4). */
        SCR_CHECK(scr_check_count(nvars, n, off, lits, holes, demands, holes, goff, glits) == 5);
        glits[0] = glits[1];
        SCR_CHECK(scr_check_count(nvars, n, off, lits, holes + 1, demands, holes, goff, glits) == 3);
        glits[0] = 1;
        demands[1] = 0;
        SCR_CHECK(scr_check_count(nvars, n, off, lits, holes + 1, demands, holes, goff, glits) == 1);
        demands[1] = n;
        SCR_CHECK(scr_check_count(nvars, n, off, lits, holes + 1, demands, holes, goff, glits) == 1);
        demands[1] = 1;
        if (holes >= 3) {
            /* group of hole 1 with p(0,0) added: nothing excludes p(0,0) and p(1,1) */
            int e = 0;
            for (int j = 0; j < holes; j++) {
                g2off[j] = e;
                for (int i = 0; i <= holes; i++) g2lits[e++] = holes * i + j + 1;
                if (j == 1) g2lits[e++] = 1;
            }
            g2off[holes] = e;
            SCR_CHECK(scr_check_count(nvars, n, off, lits, holes + 1, demands, holes, g2off, g2lits) == 4);
            /* and with a literal written twice in a group */
            g2lits[g2off[2] - 1] = g2lits[g2off[1]];
            SCR_CHECK(scr_check_count(nvars, n, off, lits, holes + 1, demands, holes, g2off, g2lits) == 4);
        }
    }
    /* two demands that share a literal (2), and a formula its own units refute (0 at once) */
    static const int share_off[3] = { 0, 2, 4 }, share_lits[4] = { 1, 2, 1, 3 }, two[2] = { 0, 1 };
    static const int share_goff[4] = { 0, 1, 2, 3 }, share_glits[3] = { 1, 2, 3 };
    SCR_CHECK(scr_check_count(3, 2, share_off, share_lits, 2, two, 3, share_goff, share_glits) == 2);
    static const int unit_off[3] = { 0, 1, 2 }, unit_lits[2] = { 1, -1 };
    SCR_CHECK(scr_check_count(1, 2, unit_off, unit_lits, 0, NULL, 0, NULL, NULL) == 0);
    SCR_CHECK(scr_replay_rup(1, 2, unit_off, unit_lits, only_empty, 1) == 0);

    /* The mutilated board: the larger colour's squares are the demands, each square of the other
     * colour is a group of the dominoes on it. 4 x 4: 8 against 6. 6 x 6: 18 against 16. */
    int board_demands = 0, board_groups = 0;
    for (int size = 4; size <= 6; size += 2) {
        int nd = 0, ng = 0;
        n = scr_t_board(size, off, lits, &nvars, alo, cells, cell_count);
        goff[0] = 0;
        for (int s = 1; s < size * size - 1; s++) {
            if ((s / size + s % size) % 2 == 1) demands[nd++] = alo[s];
            else {
                for (int k = 0; k < cell_count[s]; k++) glits[goff[ng] + k] = cells[s][k];
                goff[ng + 1] = goff[ng] + cell_count[s];
                ng++;
            }
        }
        SCR_CHECK(nd == ng + 2);
        SCR_CHECK(scr_check_count(nvars, n, off, lits, nd, demands, ng, goff, glits) == 0);
        /* negative_control: the smaller colour as demands against the larger as groups proves nothing */
        SCR_CHECK(scr_check_count(nvars, n, off, lits, nd - 2, demands, ng, goff, glits) == 5);
        board_demands = nd; board_groups = ng;
    }
    goff[1] = 200;
    SCR_CHECK(scr_check_count(nvars, n, off, lits, 1, demands, 1, goff, glits) == -1);

    double x[32], y1[SCR_PORT_K], y2[SCR_PORT_K];
    int port_sat = 0, port_unsat = 0;
    for (int t = 0; t < 30; t++) {
        for (int i = 0; i < 32; i++) x[i] = (double)((int)(scr_t_rand() % 2001u) - 1000) / 1000.0;
        SCR_CHECK(scr_port(x, 32, y1, SCR_PORT_K) == SCR_PORT_K && scr_port(x, 32, y2, SCR_PORT_K) == SCR_PORT_K);
        for (int i = 0; i < SCR_PORT_K; i++) SCR_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
        SCR_CHECK((y1[0] == 20.0 && y1[4] == 0.0 && y1[5] == 0.0) || (y1[0] == 10.0 && y1[4] > 0.0 && y1[5] > 0.0));
        if (y1[0] == 10.0) port_sat++; else port_unsat++;
    }
    SCR_CHECK(port_sat > 0 && port_unsat > 0);
    SCR_CHECK(scr_port(x, 1, y1, 2) == 2 && scr_port(x, 0, y1, 2) == -1 && scr_port(x, 4, NULL, 2) == -1);

    printf("replay: %d refutations of %d lemmas accepted and %d refused for satisfiable formulas, as the truth table says; 7 altered refutations refused, a recorded CDCL trace replayed; %d pigeonhole counts and the mutilated board (%d demands, %d groups) certified PASS\n",
           refuted, lemmas, satisfiable, counted, board_demands, board_groups);
    return 0;
}
