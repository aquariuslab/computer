/* c84-sat-certificate-replay-verifier: three certificates checked against the formula alone.
 *   model  every clause holds a true literal;
 *   RUP    each lemma, assumed false, is contradicted by unit propagation from the formula and
 *          the lemmas before it, and the last lemma is the empty clause;
 *   count  demands (clauses sharing no literal) outnumber the at-most-one groups that hold their
 *          literals: each demand needs its own true literal and each group admits one.
 * The propagator re-reads a clause when one of its literals turns false; it shares nothing with
 * any solver. Scratch is file scope: the entry points are not reentrant. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define SCR_MAX_VARS 128
#define SCR_MAX_CLAUSES 16384
#define SCR_MAX_LITS 262144
#define SCR_MAX_GROUP 128
#define SCR_PORT_K 6

static int scr_lit[SCR_MAX_LITS], scr_next[SCR_MAX_LITS], scr_owner[SCR_MAX_LITS];
static int scr_start[SCR_MAX_CLAUSES + 1], scr_count, scr_occ[2 * SCR_MAX_VARS + 2];
static int scr_trail[SCR_MAX_VARS + 1], scr_ntrail, scr_refuted, scr_mark[2 * SCR_MAX_VARS + 2];
static signed char scr_val[SCR_MAX_VARS + 1];
static unsigned char scr_excl[SCR_MAX_GROUP][SCR_MAX_GROUP];

static int scr_code(int lit) { return lit > 0 ? 2 * lit : 1 - 2 * lit; }
static int scr_value(int code) { int v = scr_val[code >> 1]; return (code & 1) ? -v : v; }

static void scr_assign(int code)
{
    scr_val[code >> 1] = (signed char)((code & 1) ? -1 : 1);
    scr_trail[scr_ntrail++] = code;
}

static void scr_undo(int keep)
{
    while (scr_ntrail > keep) scr_val[scr_trail[--scr_ntrail] >> 1] = 0;
}

/* Appends a clause; -1 when the store is full. */
static int scr_add(const int *lits, int n)
{
    int at = scr_start[scr_count];
    if (scr_count >= SCR_MAX_CLAUSES || at + n > SCR_MAX_LITS) return -1;
    for (int k = 0; k < n; k++) {
        int code = scr_code(lits[k]);
        scr_lit[at + k] = code;
        scr_owner[at + k] = scr_count;
        scr_next[at + k] = scr_occ[code];
        scr_occ[code] = at + k + 1;
    }
    scr_start[++scr_count] = at + n;
    return scr_count - 1;
}

/* 1 when every literal is false; a clause with one open literal assigns it. */
static int scr_visit(int clause)
{
    int open = 0, last = 0;
    for (int p = scr_start[clause]; p < scr_start[clause + 1]; p++) {
        int s = scr_value(scr_lit[p]);
        if (s > 0) return 0;
        if (s == 0 && (open == 0 || scr_lit[p] != last)) { open++; last = scr_lit[p]; }
    }
    if (open == 0) return 1;
    if (open == 1) scr_assign(last);
    return 0;
}

/* Unit propagation of the trail from `head`; 1 on a conflict. */
static int scr_propagate(int head)
{
    while (head < scr_ntrail) {
        int falsified = scr_trail[head++] ^ 1;
        for (int p = scr_occ[falsified]; p; p = scr_next[p - 1])
            if (scr_visit(scr_owner[p - 1])) return 1;
    }
    return 0;
}

/* Loads the formula and propagates its units (scr_refuted when they conflict). */
static int scr_load(int nvars, int nclauses, const int *off, const int *lits)
{
    if (nvars < 0 || nvars > SCR_MAX_VARS || nclauses < 0 || nclauses > SCR_MAX_CLAUSES) return -1;
    if (nclauses > 0 && (!off || !lits || off[0] != 0)) return -1;
    for (int i = 0; i < nclauses; i++) {
        if (off[i + 1] < off[i] || off[i + 1] > SCR_MAX_LITS) return -1;
        for (int k = off[i]; k < off[i + 1]; k++)
            if (lits[k] == 0 || lits[k] > nvars || lits[k] < -nvars) return -1;
    }
    memset(scr_occ, 0, sizeof(scr_occ));
    memset(scr_val, 0, sizeof(scr_val));
    scr_count = scr_ntrail = scr_refuted = scr_start[0] = 0;
    for (int i = 0; i < nclauses; i++) scr_add(lits + off[i], off[i + 1] - off[i]);
    for (int i = 0; i < nclauses && !scr_refuted; i++) scr_refuted = scr_visit(i);
    if (!scr_refuted) scr_refuted = scr_propagate(0);
    return 0;
}

/* 0 every clause satisfied; k in 1..nclauses the first falsified clause; nclauses + v when
 * model[v] is not +1 or -1; -1 bad argument. */
int scr_check_model(int nvars, int nclauses, const int *off, const int *lits, const signed char *model)
{
    if (!model || scr_load(nvars, nclauses, off, lits) != 0) return -1;
    for (int v = 1; v <= nvars; v++)
        if (model[v] != 1 && model[v] != -1) return nclauses + v;
    for (int i = 0; i < nclauses; i++) {
        int hit = 0;
        for (int k = off[i]; k < off[i + 1] && !hit; k++)
            hit = lits[k] > 0 ? model[lits[k]] > 0 : model[-lits[k]] < 0;
        if (!hit) return i + 1;
    }
    return 0;
}

/* proof: lemmas in order, each 0-terminated. 0 every lemma is RUP and the empty clause is reached;
 * k > 0 lemma k (1-based) is not RUP; -1 bad argument (unterminated lemma, literal out of range,
 * full store); -2 the proof ends without the empty clause. */
int scr_replay_rup(int nvars, int nclauses, const int *off, const int *lits, const int *proof, int proof_len)
{
    int pos = 0, lemma = 0;
    if (proof_len < 0 || (proof_len > 0 && (!proof || proof[proof_len - 1] != 0))) return -1;
    for (int k = 0; k < proof_len; k++)
        if (proof[k] > nvars || proof[k] < -nvars) return -1;
    if (scr_load(nvars, nclauses, off, lits) != 0) return -1;
    while (pos < proof_len) {
        int end = pos, root = scr_ntrail, conflict = scr_refuted, clause;
        while (proof[end] != 0) end++;
        lemma++;
        for (int k = pos; k < end && !conflict; k++) {
            int negated = scr_code(-proof[k]), s = scr_value(negated);
            if (s < 0) conflict = 1;
            else if (s == 0) scr_assign(negated);
        }
        if (!conflict) conflict = scr_propagate(root);
        scr_undo(root);
        if (!conflict) return lemma;
        if (end == pos) return 0;
        if ((clause = scr_add(proof + pos, end - pos)) < 0) return -1;
        if (!scr_refuted) scr_refuted = scr_visit(clause) || scr_propagate(root);
        pos = end + 1;
    }
    return -2;
}

/* The counting certificate: nd demand clause indices (0-based), groups glits[goff[g] .. goff[g+1]-1].
 * 0 when it refutes the formula (also when the formula's units conflict); else the first failure:
 *   1 a demand index out of range or listed twice
 *   2 two demands share a literal that is not false at the root
 *   3 a demand literal that is not false at the root lies in no group
 *   4 a group repeats a literal or holds a pair that propagation does not exclude
 *   5 the demands do not outnumber the groups
 * -1 bad argument (a group of more than 128 literals included). */
int scr_check_count(int nvars, int nclauses, const int *off, const int *lits, int nd, const int *demands, int ng, const int *goff, const int *glits)
{
    if (nd < 0 || ng < 0 || (nd > 0 && !demands) || (ng > 0 && (!goff || !glits || goff[0] != 0))) return -1;
    for (int g = 0; g < ng; g++) {
        if (goff[g + 1] < goff[g] || goff[g + 1] - goff[g] > SCR_MAX_GROUP) return -1;
        for (int k = goff[g]; k < goff[g + 1]; k++)
            if (glits[k] == 0 || glits[k] > nvars || glits[k] < -nvars) return -1;
    }
    if (scr_load(nvars, nclauses, off, lits) != 0) return -1;
    if (scr_refuted) return 0;
    for (int d = 0; d < nd; d++) {
        if (demands[d] < 0 || demands[d] >= nclauses) return 1;
        for (int e = 0; e < d; e++) if (demands[e] == demands[d]) return 1;
    }
    memset(scr_mark, 0, sizeof(scr_mark));
    for (int d = 0; d < nd; d++) {
        for (int k = off[demands[d]]; k < off[demands[d] + 1]; k++) {
            int code = scr_code(lits[k]);
            if (scr_value(code) < 0) continue;
            if (scr_mark[code] && scr_mark[code] != d + 1) return 2;
            scr_mark[code] = d + 1;
        }
    }
    for (int g = 0; g < ng; g++)
        for (int k = goff[g]; k < goff[g + 1]; k++) scr_mark[scr_code(glits[k])] = 0;
    for (int code = 2; code < 2 * nvars + 2; code++) if (scr_mark[code]) return 3;
    for (int g = 0; g < ng; g++) {
        int size = goff[g + 1] - goff[g], root = scr_ntrail;
        const int *member = glits + goff[g];
        for (int i = 0; i < size; i++) {
            int a = scr_code(member[i]), conflict = scr_value(a) < 0;
            if (!conflict && scr_value(a) == 0) { scr_assign(a); conflict = scr_propagate(root); }
            for (int j = 0; j < size; j++)
                scr_excl[i][j] = (unsigned char)(conflict || scr_value(scr_code(member[j])) < 0);
            scr_undo(root);
        }
        for (int i = 0; i < size; i++)
            for (int j = i + 1; j < size; j++)
                if (member[i] == member[j] || !(scr_excl[i][j] || scr_excl[j][i])) return 4;
    }
    return nd > ng ? 0 : 5;
}

/* Three pigeons, two holes (variable 2i + j + 1); the eight clauses over a, b with c, d. */
static const int scr_php_off[10] = { 0, 2, 4, 6, 8, 10, 12, 14, 16, 18 };
static const int scr_php_lits[18] = { 1, 2, 3, 4, 5, 6, -1, -3, -1, -5, -3, -5, -2, -4, -2, -6, -4, -6 };
static const int scr_g_off[9] = { 0, 3, 6, 9, 12, 15, 18, 21, 24 };
static const int scr_g_lits[24] = { 1, 2, 3, 1, 2, -3, 1, -2, 4, 1, -2, -4, -1, 2, 3, -1, 2, -3, -1, -2, 4, -1, -2, -4 };

int scr_selfcheck(void)
{
    static const int proof[8] = { 1, 2, 0, 1, 0, 2, 0, 0 }, bad[8] = { 1, 2, 0, 3, 0, 2, 0, 0 };
    static const int demands[3] = { 0, 1, 2 }, goff[4] = { 0, 3, 6, 7 }, holes[7] = { 1, 3, 5, 2, 4, 6, 6 };
    static const int pair_off[2] = { 0, 2 }, pair[2] = { 1, 2 };
    static const signed char model[5] = { 0, 1, 1, 1, 1 };
    if (scr_replay_rup(4, 8, scr_g_off, scr_g_lits, proof, 8) != 0) return 1;
    if (scr_replay_rup(4, 8, scr_g_off, scr_g_lits, bad, 8) != 2) return 2;
    if (scr_replay_rup(4, 8, scr_g_off, scr_g_lits, proof + 3, 5) != 1) return 3;
    if (scr_replay_rup(4, 8, scr_g_off, scr_g_lits, proof, 7) != -2) return 4;
    if (scr_replay_rup(4, 7, scr_g_off, scr_g_lits, proof, 8) <= 0) return 5;
    if (scr_check_model(4, 7, scr_g_off, scr_g_lits, model) != 0) return 6;
    if (scr_check_model(4, 8, scr_g_off, scr_g_lits, model) != 8) return 7;
    if (scr_check_count(6, 9, scr_php_off, scr_php_lits, 3, demands, 2, goff, holes) != 0) return 8;
    if (scr_check_count(6, 9, scr_php_off, scr_php_lits, 3, demands, 1, goff, holes) != 3) return 9;
    if (scr_check_count(6, 9, scr_php_off, scr_php_lits, 3, demands, 3, goff, holes) != 5) return 10;
    if (scr_check_count(6, 3, scr_php_off, scr_php_lits, 1, demands, 1, pair_off, pair) != 4) return 11;
    return 0;
}

/* Port: the excitation on a 2^-16 grid draws a 3-CNF of 8 variables and 36 clauses. The layered
 * refutation (a lemma per assignment of the first k variables, k = 7 .. 0) replays exactly when
 * the formula has no model. y = { status 10 | 20, variables, clauses, proof ints, replay code, models }. */
int scr_port(const double *x, int n, double *y, int m)
{
    int off[37], lits[108], proof[1800], len = 0, models = 0, rc;
    signed char probe[9], model[9] = { 0 };
    uint64_t s = 0xE7037ED1A0B428DBu;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 29;
    }
    for (int i = 0; i < 108; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        lits[i] = (1 + (int)((s >> 33) % 8u)) * (((s >> 20) & 1u) ? -1 : 1);
        if (i % 3 == 0) off[i / 3] = i;
    }
    off[36] = 108;
    probe[0] = 0;
    for (int bits = 255; bits >= 0; bits--) {
        for (int v = 1; v <= 8; v++) probe[v] = (signed char)(((bits >> (v - 1)) & 1) ? 1 : -1);
        if (scr_check_model(8, 36, off, lits, probe) == 0) { models++; memcpy(model, probe, sizeof(model)); }
    }
    for (int k = 7; k >= 0; k--)
        for (int bits = 0; bits < (1 << k); bits++) {
            for (int v = 1; v <= k; v++) proof[len++] = ((bits >> (v - 1)) & 1) ? -v : v;
            proof[len++] = 0;
        }
    rc = scr_replay_rup(8, 36, off, lits, proof, len);
    if (rc < 0 || (rc == 0) != (models == 0)) return -2;
    if (models > 0 && scr_check_model(8, 36, off, lits, model) != 0) return -2;
    double out[SCR_PORT_K] = { models > 0 ? 10 : 20, 8, 36, len, rc, models };
    int k = m < SCR_PORT_K ? m : SCR_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
