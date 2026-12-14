/* c84-gf2-xor-gaussian-refutation: exact GF(2) XOR Gaussian elimination with refutation witness.
 *
 * Solves bit-packed parity equations A x = b over F_2 (nvars <= 64, neqs <= 128). Every row
 * carries a 128-bit provenance mask recording the subset of original equations XORed to form it.
 * When elimination derives 0 = 1, the provenance mask is an independently checkable linear-algebra
 * UNSAT certificate (XOR of the named input equations equals 0 = 1). When consistent, back-
 * substitution yields an exact assignment x satisfying every input equation. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define XGR_MAX_VARS 64
#define XGR_MAX_EQS 128
#define XGR_PORT_K 8

typedef struct {
    int nvars;
    int neqs;
    uint64_t coeff[XGR_MAX_EQS]; /* bit v (0..nvars-1) is variable v */
    uint8_t rhs[XGR_MAX_EQS];    /* 0 or 1 */
} xgr_system;

typedef struct {
    int verdict;          /* 10 = SAT, 20 = UNSAT */
    int rank;
    int nullity;
    uint64_t model;       /* bit v = value of variable v (when SAT) */
    uint64_t cert[2];     /* 128-bit mask of original equations summing to 0 = 1 (when UNSAT) */
} xgr_result;

static int xgr_pop64(uint64_t v)
{
    int c = 0;
    while (v) { v &= v - 1u; c++; }
    return c;
}

static int xgr_parity64(uint64_t v) { return xgr_pop64(v) & 1; }

int xgr_init(xgr_system *sys, int nvars)
{
    if (!sys || nvars < 1 || nvars > XGR_MAX_VARS) return -1;
    memset(sys, 0, sizeof(*sys));
    sys->nvars = nvars;
    return 0;
}

int xgr_add_eq(xgr_system *sys, uint64_t coeff, int rhs)
{
    if (!sys || sys->nvars < 1 || sys->nvars > XGR_MAX_VARS || sys->neqs >= XGR_MAX_EQS) return -1;
    uint64_t mask = (sys->nvars == 64) ? ~(uint64_t)0 : ((uint64_t)1 << sys->nvars) - 1u;
    if (coeff & ~mask) return -1;
    int idx = sys->neqs++;
    sys->coeff[idx] = coeff;
    sys->rhs[idx] = (uint8_t)(rhs & 1);
    return idx;
}

/* Verifies a model (when verdict == 10) or linear-combination UNSAT certificate (when verdict == 20).
 * Returns 0 if valid, positive error code otherwise. */
int xgr_verify(const xgr_system *sys, const xgr_result *res)
{
    if (!sys || !res || sys->nvars < 1 || sys->nvars > XGR_MAX_VARS || sys->neqs < 0 || sys->neqs > XGR_MAX_EQS) return 1;
    if (res->verdict == 10) {
        for (int i = 0; i < sys->neqs; i++)
            if (xgr_parity64(sys->coeff[i] & res->model) != (int)sys->rhs[i]) return 2;
        return 0;
    }
    if (res->verdict == 20) {
        uint64_t sum_c = 0u;
        uint8_t sum_b = 0u;
        int used = 0;
        for (int i = 0; i < sys->neqs; i++) {
            if ((res->cert[i >> 6] >> (i & 63)) & 1u) {
                sum_c ^= sys->coeff[i];
                sum_b ^= sys->rhs[i];
                used++;
            }
        }
        /* Bits beyond neqs must be zero */
        for (int i = sys->neqs; i < XGR_MAX_EQS; i++)
            if ((res->cert[i >> 6] >> (i & 63)) & 1u) return 3;
        return (used > 0 && sum_c == 0u && sum_b == 1u) ? 0 : 4;
    }
    return 5;
}

/* Gaussian elimination over GF(2) with full provenance tracking. Returns 10 (SAT), 20 (UNSAT), or -1. */
int xgr_solve(const xgr_system *sys, xgr_result *out)
{
    uint64_t a[XGR_MAX_EQS], comb[XGR_MAX_EQS][2];
    uint8_t b[XGR_MAX_EQS];
    int piv_col[XGR_MAX_EQS];
    if (!sys || !out || sys->nvars < 1 || sys->nvars > XGR_MAX_VARS || sys->neqs < 0 || sys->neqs > XGR_MAX_EQS) return -1;
    memset(out, 0, sizeof(*out));
    int m = sys->neqs, n = sys->nvars;
    for (int i = 0; i < m; i++) {
        a[i] = sys->coeff[i];
        b[i] = sys->rhs[i] & 1u;
        comb[i][0] = (i < 64) ? ((uint64_t)1 << i) : 0u;
        comb[i][1] = (i >= 64) ? ((uint64_t)1 << (i - 64)) : 0u;
        piv_col[i] = -1;
    }
    int row = 0;
    for (int col = 0; col < n && row < m; col++) {
        uint64_t bit = (uint64_t)1 << col;
        int sel = -1;
        for (int i = row; i < m; i++) if (a[i] & bit) { sel = i; break; }
        if (sel < 0) continue;
        if (sel != row) {
            uint64_t ta = a[row]; a[row] = a[sel]; a[sel] = ta;
            uint8_t tb = b[row]; b[row] = b[sel]; b[sel] = tb;
            uint64_t tc0 = comb[row][0], tc1 = comb[row][1];
            comb[row][0] = comb[sel][0]; comb[row][1] = comb[sel][1];
            comb[sel][0] = tc0; comb[sel][1] = tc1;
        }
        piv_col[row] = col;
        for (int i = 0; i < m; i++) {
            if (i != row && (a[i] & bit)) {
                a[i] ^= a[row];
                b[i] ^= b[row];
                comb[i][0] ^= comb[row][0];
                comb[i][1] ^= comb[row][1];
            }
        }
        row++;
    }
    out->rank = row;
    out->nullity = n - row;
    for (int i = row; i < m; i++) {
        if (a[i] == 0u && b[i] == 1u) {
            out->verdict = 20;
            out->cert[0] = comb[i][0];
            out->cert[1] = comb[i][1];
            return 20;
        }
    }
    uint64_t model = 0u;
    for (int i = 0; i < row; i++)
        if (b[i]) model |= (uint64_t)1 << piv_col[i];
    out->verdict = 10;
    out->model = model;
    return 10;
}

/* Exact CNF-to-XOR clause extractor for clauses over the same sorted variable set vars[0..k-1]
 * (1 <= k <= 6). Each clause i is given as a bitmask forbidden[i] of truth assignments it rules out
 * (bit j=1 means variable j is negated in the clause). Recognizes XOR parity p iff the clauses
 * forbid all 2^(k-1) assignments of parity (1-p) and forbid zero assignments of parity p.
 * Returns parity (0 or 1), or -1 if not an exact XOR constraint. */
int xgr_extract_parity(int k, int nclauses, const uint8_t *forbidden)
{
    if (!forbidden || k < 1 || k > 6 || nclauses < (1 << (k - 1))) return -1;
    uint64_t seen = 0u;
    int full = 1 << k;
    for (int i = 0; i < nclauses; i++) {
        if (forbidden[i] >= full) return -1;
        seen |= (uint64_t)1 << forbidden[i];
    }
    uint64_t even_mask = 0u, odd_mask = 0u;
    for (int m = 0; m < full; m++) {
        if (xgr_parity64((uint64_t)m)) odd_mask |= (uint64_t)1 << m;
        else even_mask |= (uint64_t)1 << m;
    }
    if ((seen & even_mask) == even_mask && (seen & odd_mask) == 0u) return 1;
    if ((seen & odd_mask) == odd_mask && (seen & even_mask) == 0u) return 0;
    return -1;
}

int xgr_selfcheck(void)
{
    xgr_system s;
    xgr_result r;
    if (xgr_init(&s, 4) != 0) return 1;
    xgr_add_eq(&s, 0x3u, 1); /* x0 ^ x1 = 1 */
    xgr_add_eq(&s, 0x6u, 1); /* x1 ^ x2 = 1 */
    xgr_add_eq(&s, 0x5u, 1); /* x0 ^ x2 = 1 -> contradicts sum = 0 = 1 */
    if (xgr_solve(&s, &r) != 20 || xgr_verify(&s, &r) != 0) return 2;
    if (r.cert[0] != 0x7u || r.cert[1] != 0u) return 3;
    /* Flip last RHS to 0 -> consistent with rank 2, nullity 2 */
    s.rhs[2] = 0u;
    if (xgr_solve(&s, &r) != 10 || xgr_verify(&s, &r) != 0 || r.rank != 2 || r.nullity != 2) return 4;
    uint8_t xor3_odd[4] = { 0u, 3u, 5u, 6u }; /* forbids even parity -> parity 1 */
    if (xgr_extract_parity(3, 4, xor3_odd) != 1) return 5;
    xor3_odd[0] = 1u; /* mixes parities -> must return -1 */
    if (xgr_extract_parity(3, 4, xor3_odd) != -1) return 6;
    if (xgr_init(&s, 0) != -1 || xgr_init(&s, 65) != -1) return 7;
    return 0;
}

/* Port: the excitation builds a GF(2) system of 16..32 variables and 18..36 equations, solves it,
 * and self-verifies the model or UNSAT linear combination.
 * y = { verdict 10|20, nvars, neqs, rank, nullity, cert_or_model_popcount, verified, hash16 }. */
int xgr_port(const double *x, int n, double *y, int m)
{
    xgr_system sys;
    xgr_result res;
    uint64_t s = 0x7867725F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    int nv = 16 + (int)(s % 17u);
    int ne = nv + 2 + (int)((s >> 8) % 5u);
    uint64_t vmask = ((uint64_t)1 << nv) - 1u;
    if (xgr_init(&sys, nv) != 0) return -2;
    for (int i = 0; i < ne; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        uint64_t c = (s >> 16) & vmask;
        if (c == 0u) c = 1u << (i % nv);
        if (xgr_add_eq(&sys, c, (int)((s >> 63) & 1u)) < 0) return -2;
    }
    int v = xgr_solve(&sys, &res);
    if ((v != 10 && v != 20) || xgr_verify(&sys, &res) != 0) return -2;
    int wpop = (v == 10) ? xgr_pop64(res.model) : (xgr_pop64(res.cert[0]) + xgr_pop64(res.cert[1]));
    uint64_t sig = (v == 10) ? res.model : (res.cert[0] ^ res.cert[1]);
    double out[XGR_PORT_K] = {
        (double)v, (double)nv, (double)ne, (double)res.rank, (double)res.nullity,
        (double)wpop, 1.0, (double)(sig & 0xFFFFu)
    };
    int k = m < XGR_PORT_K ? m : XGR_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
