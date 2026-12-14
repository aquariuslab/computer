/* c85-counting-cardinality-clause-reasoner: pseudo-Boolean cardinality propagation & cutting-plane verifier.
 *
 * A linear pseudo-Boolean constraint over Boolean variables 1..n (n <= 64) has normalized form
 *   sum_{i=1..n} c_i * l_i >= rhs
 * with non-negative integer coefficients c_i >= 0 and literals l_i in {x_i, ~x_i} (represented as
 * signed coeff w_i on x_i plus constant offset, or explicitly positive terms).
 * Cutting-plane derivation rules:
 *   1. Addition:       (sum a_i l_i >= A) + (sum b_i l_i >= B) -> canonicalized (cancelling x + ~x = 1)
 *   2. Division/Round: divide every coefficient and rhs by d >= 1 and take ceil(a_i / d), ceil(rhs / d)
 *   3. Saturation:     cap every coefficient c_i at rhs (since any single true literal suffices).
 * A derivation ending in 0 >= k (with k >= 1) is an exact machine-checkable UNSAT certificate,
 * proving pigeonhole PHP(p, h) in polynomial steps instead of exponential resolution! */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define CCR_MAX_VARS 64
#define CCR_MAX_CONS 192
#define CCR_PORT_K 8

/* Normalized PB constraint: sum_{v=0..n-1} (pos[v]*x_v + neg[v]*(1-x_v)) >= rhs,
 * canonicalized so at most one of pos[v], neg[v] is non-zero for each v. */
typedef struct {
    int nvars;
    int64_t pos[CCR_MAX_VARS];
    int64_t neg[CCR_MAX_VARS];
    int64_t rhs;
} ccr_pb;

/* Step in a cutting-plane proof:
 *   kind 0 = add constraint a and b with positive multipliers ma, mb;
 *   kind 1 = divide constraint a by divisor d >= 1 (ceil rounding);
 *   kind 2 = saturate constraint a (cap coefficients at max(0, rhs)). */
typedef struct {
    int kind;
    int a, b;
    int64_t ma, mb;
} ccr_step;

static int64_t ccr_ceil_div(int64_t num, int64_t den)
{
    if (num >= 0) return (num + den - 1) / den;
    return -((-num) / den);
}

/* Canonicalizes pos/neg cancellation (x_v + (1 - x_v) = 1 reduces rhs by min(pos, neg)). */
void ccr_normalize(ccr_pb *c)
{
    if (!c || c->nvars < 1 || c->nvars > CCR_MAX_VARS) return;
    for (int v = 0; v < c->nvars; v++) {
        int64_t k = c->pos[v] < c->neg[v] ? c->pos[v] : c->neg[v];
        if (k > 0) { c->pos[v] -= k; c->neg[v] -= k; c->rhs -= k; }
    }
}

int ccr_init_pb(ccr_pb *c, int nvars, int64_t rhs)
{
    if (!c || nvars < 1 || nvars > CCR_MAX_VARS) return -1;
    memset(c, 0, sizeof(*c));
    c->nvars = nvars;
    c->rhs = rhs;
    return 0;
}

/* Adds coefficient w >= 0 on literal lit (+v for x_{v-1}, -v for ~x_{v-1}, 1 <= |lit| <= nvars). */
int ccr_add_term(ccr_pb *c, int lit, int64_t w)
{
    if (!c || lit == 0 || w < 0) return -1;
    int v = (lit > 0 ? lit : -lit) - 1;
    if (v < 0 || v >= c->nvars) return -1;
    if (lit > 0) c->pos[v] += w;
    else c->neg[v] += w;
    ccr_normalize(c);
    return 0;
}

/* Evaluates slack under partial assignment val[v] in {-1 false, 0 unset, +1 true}.
 * Slack = (max achievable LHS) - rhs. If slack < 0, conflict; if 0 <= slack < coeff, literal is forced. */
int64_t ccr_slack(const ccr_pb *c, const signed char *val)
{
    int64_t lhs_max = 0;
    for (int v = 0; v < c->nvars; v++) {
        if (c->pos[v] > 0 && val[v] != -1) lhs_max += c->pos[v];
        if (c->neg[v] > 0 && val[v] != 1)  lhs_max += c->neg[v];
    }
    return lhs_max - c->rhs;
}

/* Checks whether a complete assignment mask (bit v = x_v) satisfies constraint c. */
int ccr_satisfied(const ccr_pb *c, uint64_t assign)
{
    int64_t lhs = 0;
    for (int v = 0; v < c->nvars; v++) {
        int bit = (int)((assign >> v) & 1u);
        lhs += bit ? c->pos[v] : c->neg[v];
    }
    return lhs >= c->rhs ? 1 : 0;
}

/* Unit propagation on a system of PB constraints. Returns 1 on fixpoint (no conflict),
 * 0 on conflict, -1 on invalid args. Updates val[0..nvars-1] in place. */
int ccr_propagate(int ncons, const ccr_pb *cons, signed char *val)
{
    if (!cons || !val || ncons < 1) return -1;
    int nv = cons[0].nvars;
    for (int ch = 1; ch; ) {
        ch = 0;
        for (int i = 0; i < ncons; i++) {
            if (cons[i].nvars != nv) return -1;
            int64_t sl = ccr_slack(&cons[i], val);
            if (sl < 0) return 0;
            for (int v = 0; v < nv; v++) {
                if (val[v] != 0) continue;
                if (cons[i].pos[v] > sl) { val[v] = 1; ch = 1; }
                else if (cons[i].neg[v] > sl) { val[v] = -1; ch = 1; }
            }
        }
    }
    return 1;
}

/* Replays a cutting-plane proof starting from `nbase` base constraints and `nsteps` derived steps.
 * Returns 20 if the final derived constraint is a contradiction (sum coeffs == 0 && rhs >= 1),
 * 0 if valid derivation without contradiction, or -1 on any invalid rule/index/multiplier. */
int ccr_verify_proof(int nbase, const ccr_pb *base, int nsteps, const ccr_step *steps)
{
    static ccr_pb bank[CCR_MAX_CONS];
    if (!base || nbase < 1 || nsteps < 0 || nbase + nsteps > CCR_MAX_CONS) return -1;
    if (nsteps > 0 && !steps) return -1;
    int nv = base[0].nvars;
    if (nv < 1 || nv > CCR_MAX_VARS) return -1;
    for (int i = 0; i < nbase; i++) {
        if (base[i].nvars != nv) return -1;
        bank[i] = base[i];
        for (int v = 0; v < nv; v++) if (bank[i].pos[v] < 0 || bank[i].neg[v] < 0) return -1;
        ccr_normalize(&bank[i]);
    }
    int total = nbase;
    for (int s = 0; s < nsteps; s++) {
        ccr_step st = steps[s];
        ccr_pb d;
        ccr_init_pb(&d, nv, 0);
        if (st.kind == 0) {
            if (st.a < 0 || st.a >= total || st.b < 0 || st.b >= total || st.ma < 1 || st.mb < 1 || st.ma > 1000000 || st.mb > 1000000) return -1;
            d.rhs = bank[st.a].rhs * st.ma + bank[st.b].rhs * st.mb;
            for (int v = 0; v < nv; v++) {
                d.pos[v] = bank[st.a].pos[v] * st.ma + bank[st.b].pos[v] * st.mb;
                d.neg[v] = bank[st.a].neg[v] * st.ma + bank[st.b].neg[v] * st.mb;
            }
            ccr_normalize(&d);
        } else if (st.kind == 1) {
            if (st.a < 0 || st.a >= total || st.ma < 1) return -1;
            d.rhs = ccr_ceil_div(bank[st.a].rhs, st.ma);
            for (int v = 0; v < nv; v++) {
                d.pos[v] = ccr_ceil_div(bank[st.a].pos[v], st.ma);
                d.neg[v] = ccr_ceil_div(bank[st.a].neg[v], st.ma);
            }
            ccr_normalize(&d);
        } else if (st.kind == 2) {
            if (st.a < 0 || st.a >= total) return -1;
            d = bank[st.a];
            int64_t cap = d.rhs > 0 ? d.rhs : 0;
            for (int v = 0; v < nv; v++) {
                if (d.pos[v] > cap) d.pos[v] = cap;
                if (d.neg[v] > cap) d.neg[v] = cap;
            }
        } else {
            return -1;
        }
        bank[total++] = d;
    }
    const ccr_pb *last = &bank[total - 1];
    int64_t sum = 0;
    for (int v = 0; v < nv; v++) sum += last->pos[v] + last->neg[v];
    if (sum == 0 && last->rhs >= 1) return 20;
    return 0;
}

int ccr_selfcheck(void)
{
    /* PHP(4, 3) encoded directly as 4 pigeon at-least-1 + 3 hole at-most-1 PB constraints (7 base).
     * Summing all 7 gives 0 >= 1 in 6 addition steps! */
    ccr_pb base[7];
    ccr_step steps[6];
    for (int i = 0; i < 4; i++) {
        ccr_init_pb(&base[i], 12, 1);
        for (int j = 0; j < 3; j++) ccr_add_term(&base[i], i * 3 + j + 1, 1);
    }
    for (int j = 0; j < 3; j++) {
        /* sum_{i=0..3} x_{ij} <= 1  <==>  sum_{i=0..3} ~x_{ij} >= 3 */
        ccr_init_pb(&base[4 + j], 12, 3);
        for (int i = 0; i < 4; i++) ccr_add_term(&base[4 + j], -(i * 3 + j + 1), 1);
    }
    steps[0] = (ccr_step){ 0, 0, 1, 1, 1 };
    for (int k = 1; k < 6; k++) steps[k] = (ccr_step){ 0, 6 + k, k + 1, 1, 1 };
    if (ccr_verify_proof(7, base, 6, steps) != 20) return 1;
    /* Division rule test: 2x1 + 2x2 + 2x3 >= 3  -->  x1 + x2 + x3 >= 2 */
    ccr_pb d0;
    ccr_init_pb(&d0, 3, 3);
    ccr_add_term(&d0, 1, 2); ccr_add_term(&d0, 2, 2); ccr_add_term(&d0, 3, 2);
    ccr_step div_s[1] = { { 1, 0, 0, 2, 0 } };
    if (ccr_verify_proof(1, &d0, 1, div_s) != 0) return 2;
    /* Propagation test: x1 + x2 + x3 >= 2 with x1 = false forces x2 = true, x3 = true */
    ccr_pb p0;
    ccr_init_pb(&p0, 3, 2);
    ccr_add_term(&p0, 1, 1); ccr_add_term(&p0, 2, 1); ccr_add_term(&p0, 3, 1);
    signed char val[3] = { -1, 0, 0 };
    if (ccr_propagate(1, &p0, val) != 1 || val[1] != 1 || val[2] != 1) return 3;
    /* Negative multiplier must be refused */
    ccr_step bad_s[1] = { { 0, 0, 1, -1, 1 } };
    if (ccr_verify_proof(7, base, 1, bad_s) != -1) return 4;
    return 0;
}

/* Port: the excitation selects pigeonhole dimensions (h in 3..7, p in h..h+2), builds the PB
 * encoding and verifies a linear cutting-plane refutation iff p > h.
 * y = { holes, pigeons, nvars, nbase, proof_steps, verdict 20|0, propagated_ok, deficit }. */
int ccr_port(const double *x, int n, double *y, int m)
{
    static ccr_pb base[24];
    static ccr_step steps[24];
    uint64_t s = 0x6363725F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    int h = 3 + (int)(s % 5u);
    int p = h + (int)((s >> 8) % 3u);
    int nv = p * h;
    int nb = p + h;
    for (int i = 0; i < p; i++) {
        ccr_init_pb(&base[i], nv, 1);
        for (int j = 0; j < h; j++) ccr_add_term(&base[i], i * h + j + 1, 1);
    }
    for (int j = 0; j < h; j++) {
        ccr_init_pb(&base[p + j], nv, p - 1);
        for (int i = 0; i < p; i++) ccr_add_term(&base[p + j], -(i * h + j + 1), 1);
    }
    int ns = nb - 1;
    steps[0] = (ccr_step){ 0, 0, 1, 1, 1 };
    for (int k = 1; k < ns; k++) steps[k] = (ccr_step){ 0, nb + k - 1, k + 1, 1, 1 };
    int v = ccr_verify_proof(nb, base, ns, steps);
    if (v != (p > h ? 20 : 0)) return -2;
    signed char val[CCR_MAX_VARS];
    memset(val, 0, sizeof(val));
    int prop = ccr_propagate(nb, base, val);
    if (prop < 0) return -2;
    double out[CCR_PORT_K] = {
        (double)h, (double)p, (double)nv, (double)nb, (double)ns, (double)v, (double)prop, (double)(p - h)
    };
    int k = m < CCR_PORT_K ? m : CCR_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
