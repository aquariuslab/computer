/* c83-cdcl-unit-propagation-1uip: conflict-driven clause learning with its own refutation trace.
 *
 * Two watched literals carry unit propagation. A conflict is resolved back along the trail to the
 * first unique implication point and the learned clause asserts after a jump to its second-highest
 * level. Each learned clause follows from the clauses before it by unit propagation alone (RUP),
 * so the learned clauses, closed by the empty clause, are a refutation a separate checker replays.
 * Scratch is file scope: cdl_solve is not reentrant. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define CDL_MAX_VARS 128
#define CDL_MAX_CLAUSES 1024
#define CDL_MAX_LITS 16384
#define CDL_POOL 262144
#define CDL_PV 12
#define CDL_PC 51
#define CDL_PORT_K 8

typedef struct { int status; int conflicts, decisions, propagations, learned; int proof_len; signed char model[CDL_MAX_VARS + 1]; } cdl_result;

/* Literal +v / -v is code 2v / 2v+1. Clause at ref r: pool[r] = size, pool[r+1], pool[r+2] chain
 * the watch lists of its first two literals, pool[r+3 ..] are the codes. */
static int cdl_pool[CDL_POOL], cdl_top;
static int cdl_head[2 * CDL_MAX_VARS + 2];
static signed char cdl_val[CDL_MAX_VARS + 1], cdl_phase[CDL_MAX_VARS + 1], cdl_seen[CDL_MAX_VARS + 1];
static int cdl_level[CDL_MAX_VARS + 1], cdl_reason[CDL_MAX_VARS + 1];
static int cdl_trail[CDL_MAX_VARS + 1], cdl_ntrail, cdl_qhead;
static int cdl_lim[CDL_MAX_VARS + 1], cdl_nlim;
static int cdl_learnt[CDL_MAX_VARS + 1];
static uint32_t cdl_act[CDL_MAX_VARS + 1], cdl_inc;

static int cdl_value(int code)
{
    int v = cdl_val[code >> 1];
    return (code & 1) ? -v : v;
}

static void cdl_assign(int code, int reason)
{
    int v = code >> 1;
    cdl_val[v] = (signed char)((code & 1) ? -1 : 1);
    cdl_level[v] = cdl_nlim;
    cdl_reason[v] = reason;
    cdl_trail[cdl_ntrail++] = code;
}

static int cdl_attach(const int *codes, int size)
{
    int r = cdl_top;
    if (r + size + 3 > CDL_POOL) return 0;
    cdl_pool[r] = size;
    cdl_pool[r + 1] = cdl_head[codes[0]]; cdl_head[codes[0]] = r;
    cdl_pool[r + 2] = cdl_head[codes[1]]; cdl_head[codes[1]] = r;
    memcpy(cdl_pool + r + 3, codes, (size_t)size * sizeof(int));
    cdl_top += size + 3;
    return r;
}

/* The ref of a falsified clause, or 0 at the fixed point. */
static int cdl_propagate(cdl_result *out)
{
    while (cdl_qhead < cdl_ntrail) {
        int fl = cdl_trail[cdl_qhead++] ^ 1;
        int *link = &cdl_head[fl];
        while (*link) {
            int r = *link, size = cdl_pool[r], *c = cdl_pool + r + 3;
            int pos = (c[0] == fl) ? 0 : 1, k = 2;
            int *next = &cdl_pool[r + 1 + pos];
            int other = c[1 - pos];
            if (cdl_value(other) > 0) { link = next; continue; }
            while (k < size && cdl_value(c[k]) < 0) k++;
            if (k < size) {
                int moved = c[k];
                c[k] = fl; c[pos] = moved;
                *link = *next;
                *next = cdl_head[moved]; cdl_head[moved] = r;
                continue;
            }
            if (cdl_value(other) < 0) { cdl_qhead = cdl_ntrail; return r; }
            cdl_assign(other, r);
            out->propagations++;
            link = next;
        }
    }
    return 0;
}

static void cdl_cancel(int level)
{
    if (cdl_nlim <= level) return;
    for (int i = cdl_ntrail - 1; i >= cdl_lim[level]; i--) {
        int v = cdl_trail[i] >> 1;
        cdl_phase[v] = cdl_val[v];
        cdl_val[v] = 0;
    }
    cdl_ntrail = cdl_qhead = cdl_lim[level];
    cdl_nlim = level;
}

/* First-UIP resolution: cdl_learnt[0] asserts, cdl_learnt[1] is the deepest of the rest. */
static int cdl_analyze(int nvars, int confl, int *jump)
{
    int counter = 0, idx = cdl_ntrail, size = 1, p = 0;
    do {
        int n = cdl_pool[confl], *c = cdl_pool + confl + 3;
        for (int i = 0; i < n; i++) {
            int q = c[i], v = q >> 1;
            if (q == p || cdl_seen[v] || cdl_level[v] == 0) continue;
            cdl_seen[v] = 1;
            cdl_act[v] += cdl_inc;
            if (cdl_level[v] >= cdl_nlim) counter++;
            else cdl_learnt[size++] = q;
        }
        do { idx--; } while (!cdl_seen[cdl_trail[idx] >> 1]);
        p = cdl_trail[idx];
        confl = cdl_reason[p >> 1];
        cdl_seen[p >> 1] = 0;
        counter--;
    } while (counter > 0);
    cdl_learnt[0] = p ^ 1;
    *jump = 0;
    for (int i = 1; i < size; i++) {
        int v = cdl_learnt[i] >> 1;
        cdl_seen[v] = 0;
        if (cdl_level[v] > *jump) {
            int t = cdl_learnt[1];
            *jump = cdl_level[v];
            cdl_learnt[1] = cdl_learnt[i];
            cdl_learnt[i] = t;
        }
    }
    cdl_inc += (cdl_inc >> 4) + 1u;
    if (cdl_inc > 0x1000000u) {
        for (int v = 1; v <= nvars; v++) cdl_act[v] >>= 12;
        cdl_inc >>= 12;
    }
    return size;
}

static int cdl_emit(int *proof, int cap, cdl_result *out, int lit)
{
    if (!proof) return 0;
    if (out->proof_len >= cap) return -2;
    proof[out->proof_len++] = lit;
    return 0;
}

/* clause i = lits[off[i] .. off[i+1]-1], literals +v / -v, 1 <= v <= nvars. out->status: 10 SAT
 * (model[v] = +1 / -1), 20 UNSAT, 0 conflict budget or clause store exhausted (budget <= 0: none).
 * proof (may be NULL): each learned clause in order, 0-terminated; an UNSAT run ends with a lone 0.
 * Returns 0, -1 on a bad argument, -2 when proof_cap is too small. */
int cdl_solve(int nvars, int nclauses, const int *off, const int *lits, int conflict_budget, cdl_result *out, int *proof, int proof_cap)
{
    int codes[CDL_MAX_VARS], refuted = 0, since = 0, restart_at = 64;
    if (!out || nvars < 0 || nvars > CDL_MAX_VARS || nclauses < 0 || nclauses > CDL_MAX_CLAUSES || proof_cap < 0) return -1;
    if (nclauses > 0 && (!off || !lits || off[0] != 0)) return -1;
    for (int i = 0; i < nclauses; i++) {
        if (off[i + 1] < off[i] || off[i + 1] > CDL_MAX_LITS) return -1;
        for (int k = off[i]; k < off[i + 1]; k++)
            if (lits[k] == 0 || lits[k] > nvars || lits[k] < -nvars) return -1;
    }
    memset(out, 0, sizeof(*out));
    memset(cdl_head, 0, sizeof(cdl_head));
    memset(cdl_val, 0, sizeof(cdl_val));
    memset(cdl_seen, 0, sizeof(cdl_seen));
    memset(cdl_act, 0, sizeof(cdl_act));
    memset(cdl_phase, -1, sizeof(cdl_phase));
    cdl_top = 1; cdl_ntrail = cdl_qhead = cdl_nlim = 0; cdl_inc = 1u;

    for (int i = 0; i < nclauses && !refuted; i++) {
        int n = 0, tautology = 0;
        for (int k = off[i]; k < off[i + 1]; k++) {
            int v = lits[k] > 0 ? lits[k] : -lits[k], mark = lits[k] > 0 ? 1 : 2;
            if (cdl_seen[v] & (3 - mark)) tautology = 1;
            if (!(cdl_seen[v] & mark)) { cdl_seen[v] |= (signed char)mark; codes[n++] = 2 * v + (lits[k] < 0); }
        }
        for (int k = off[i]; k < off[i + 1]; k++) cdl_seen[lits[k] > 0 ? lits[k] : -lits[k]] = 0;
        if (tautology) continue;
        if (n == 0) refuted = 1;
        else if (n == 1) {
            if (cdl_value(codes[0]) < 0) refuted = 1;
            else if (cdl_value(codes[0]) == 0) cdl_assign(codes[0], 0);
        } else if (!cdl_attach(codes, n)) return -1;
    }

    for (;;) {
        int confl = refuted ? -1 : cdl_propagate(out);
        if (confl) {
            int jump, n, r = 0;
            if (!refuted) out->conflicts++;
            if (refuted || cdl_nlim == 0) {
                out->status = 20;
                return cdl_emit(proof, proof_cap, out, 0);
            }
            n = cdl_analyze(nvars, confl, &jump);
            for (int i = 0; i < n; i++) {
                int q = cdl_learnt[i];
                if (cdl_emit(proof, proof_cap, out, (q & 1) ? -(q >> 1) : (q >> 1)) != 0) return -2;
            }
            if (cdl_emit(proof, proof_cap, out, 0) != 0) return -2;
            cdl_cancel(jump);
            if (n > 1 && !(r = cdl_attach(cdl_learnt, n))) return 0;
            cdl_assign(cdl_learnt[0], r);
            out->learned++;
            since++;
            if (conflict_budget > 0 && out->conflicts >= conflict_budget) return 0;
        } else if (since >= restart_at) {
            since = 0;
            restart_at += restart_at >> 1;
            cdl_cancel(0);
        } else {
            int best = 0;
            for (int v = 1; v <= nvars; v++)
                if (cdl_val[v] == 0 && (best == 0 || cdl_act[v] > cdl_act[best])) best = v;
            if (best == 0) {
                for (int v = 1; v <= nvars; v++) out->model[v] = cdl_val[v];
                out->status = 10;
                return 0;
            }
            out->decisions++;
            cdl_lim[cdl_nlim++] = cdl_ntrail;
            cdl_assign(2 * best + (cdl_phase[best] < 0), 0);
        }
    }
}

/* 1 when the model satisfies every clause. */
static int cdl_model_holds(int nclauses, const int *off, const int *lits, const signed char *model)
{
    for (int i = 0; i < nclauses; i++) {
        int hit = 0;
        for (int k = off[i]; k < off[i + 1] && !hit; k++)
            hit = lits[k] > 0 ? model[lits[k]] > 0 : model[-lits[k]] < 0;
        if (!hit) return 0;
    }
    return 1;
}

int cdl_selfcheck(void)
{
    static const int chain_off[4] = { 0, 1, 3, 5 };
    static const int chain_lits[5] = { 1, -1, 2, -2, 3 };
    int off[23], lits[48], proof[512], n = 0, e = 0;
    cdl_result r;
    if (cdl_solve(3, 3, chain_off, chain_lits, 0, &r, NULL, 0) != 0 || r.status != 10) return 1;
    if (r.model[1] != 1 || r.model[2] != 1 || r.model[3] != 1 || r.proof_len != 0) return 2;
    /* four pigeons, three holes: variable 3i + j + 1 */
    for (int i = 0; i < 4; i++) { off[n++] = e; for (int j = 0; j < 3; j++) lits[e++] = 3 * i + j + 1; }
    for (int j = 0; j < 3; j++)
        for (int i = 0; i < 4; i++)
            for (int k = i + 1; k < 4; k++) { off[n++] = e; lits[e++] = -(3 * i + j + 1); lits[e++] = -(3 * k + j + 1); }
    off[n] = e;
    if (cdl_solve(12, n, off, lits, 0, &r, proof, 512) != 0 || r.status != 20 || r.conflicts < 1) return 3;
    if (r.proof_len < 1 || proof[r.proof_len - 1] != 0 || r.learned != r.conflicts - 1) return 4;
    if (cdl_solve(12, n, off, lits, 1, &r, NULL, 0) != 0 || r.status != 0 || r.conflicts != 1) return 6;
    if (cdl_solve(12, n, off, lits, 0, &r, proof, 1) != -2) return 7;
    if (cdl_solve(12, n - 1, off, lits, 0, &r, NULL, 0) != 0 || r.status != 10) return 8;
    if (!cdl_model_holds(n - 1, off, lits, r.model) || cdl_solve(12, n, off + 1, lits, 0, &r, NULL, 0) != -1) return 9;
    return 0;
}

/* Port: the excitation on a 2^-16 grid draws a 3-CNF of 12 variables and 51 clauses; the verdict
 * is compared with all 4096 assignments.
 * y = { status, variables, clauses, conflicts, decisions, learned, models, model word }. */
int cdl_port(const double *x, int n, double *y, int m)
{
    int off[CDL_PC + 1], lits[3 * CDL_PC], models = 0, word = 0;
    signed char probe[CDL_PV + 1];
    uint64_t s = 0xA0761D6478BD642Fu;
    cdl_result r;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 29;
    }
    for (int i = 0; i < CDL_PC; i++) {
        off[i] = 3 * i;
        for (int k = 0; k < 3; k++) {
            s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
            int v = 1 + (int)((s >> 33) % CDL_PV);
            lits[3 * i + k] = ((s >> 20) & 1u) ? -v : v;
        }
    }
    off[CDL_PC] = 3 * CDL_PC;
    if (cdl_solve(CDL_PV, CDL_PC, off, lits, 0, &r, NULL, 0) != 0) return -2;
    probe[0] = 0;
    for (int bits = 0; bits < (1 << CDL_PV); bits++) {
        for (int v = 1; v <= CDL_PV; v++) probe[v] = (signed char)(((bits >> (v - 1)) & 1) ? 1 : -1);
        models += cdl_model_holds(CDL_PC, off, lits, probe);
    }
    if (r.status != (models > 0 ? 10 : 20)) return -2;
    if (r.status == 10) {
        if (!cdl_model_holds(CDL_PC, off, lits, r.model)) return -2;
        for (int v = 1; v <= CDL_PV; v++) word |= (r.model[v] > 0) << (v - 1);
    }
    double out[CDL_PORT_K] = { r.status, CDL_PV, CDL_PC, r.conflicts, r.decisions, r.learned, models, word };
    int k = m < CDL_PORT_K ? m : CDL_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
