#include <stdio.h>

#define XGR_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t xgr_t_rng = 0x9E3779B97F4A7C15u;
static uint64_t xgr_t_u64(void)
{
    uint64_t z = (xgr_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return z ^ (z >> 31);
}

/* Exhaustive brute-force GF(2) satisfiability oracle for nvars <= 12. */
static int xgr_t_brute(const xgr_system *sys)
{
    uint64_t lim = (uint64_t)1 << sys->nvars;
    for (uint64_t a = 0; a < lim; a++) {
        int ok = 1;
        for (int i = 0; i < sys->neqs && ok; i++) {
            int p = 0;
            for (uint64_t m = sys->coeff[i] & a; m; m &= m - 1u) p ^= 1;
            if (p != (int)sys->rhs[i]) ok = 0;
        }
        if (ok) return 10;
    }
    return 20;
}

int main(void)
{
    xgr_system sys;
    xgr_result res;
    int small_sat = 0, small_unsat = 0, large_sat = 0, large_unsat = 0;

    XGR_CHECK(xgr_selfcheck() == 0);

    /* 1. 400 seeded small GF(2) systems (6..11 vars): compare verbatim with 2^n exhaustive oracle
     *    and check every SAT model and UNSAT linear-combination certificate. */
    for (int t = 0; t < 400; t++) {
        int nv = 6 + (t % 6);
        int ne = (t & 1) ? (nv + 2) : (nv - 3);
        uint64_t mask = ((uint64_t)1 << nv) - 1u;
        XGR_CHECK(xgr_init(&sys, nv) == 0);
        for (int i = 0; i < ne; i++) {
            uint64_t c = xgr_t_u64() & mask;
            XGR_CHECK(xgr_add_eq(&sys, c, (int)(xgr_t_u64() & 1u)) >= 0);
        }
        int want = xgr_t_brute(&sys);
        int got = xgr_solve(&sys, &res);
        XGR_CHECK(got == want && xgr_verify(&sys, &res) == 0);
        if (got == 10) small_sat++; else small_unsat++;
    }
    XGR_CHECK(small_sat >= 100 && small_unsat >= 100);

    /* 2. 120 large 64-variable systems (Tseitin-like sparse parity + planted inconsistent cycles):
     *    verify rank+nullity == 64 and independent certificate/model check. */
    for (int t = 0; t < 120; t++) {
        XGR_CHECK(xgr_init(&sys, 64) == 0);
        uint64_t secret = xgr_t_u64();
        int ne = 70 + (t % 40);
        for (int i = 0; i < ne; i++) {
            uint64_t c = xgr_t_u64();
            int rhs = 0;
            for (uint64_t m = c & secret; m; m &= m - 1u) rhs ^= 1;
            XGR_CHECK(xgr_add_eq(&sys, c, rhs) >= 0);
        }
        /* Every odd trial adds an explicit contradictory linear combination of 5 equations */
        if (t & 1) {
            uint64_t csum = 0u;
            int bsum = 1;
            for (int k = 0; k < 5; k++) {
                int idx = (int)(xgr_t_u64() % (uint64_t)ne);
                csum ^= sys.coeff[idx];
                bsum ^= sys.rhs[idx];
            }
            XGR_CHECK(xgr_add_eq(&sys, csum, bsum) >= 0);
        }
        int got = xgr_solve(&sys, &res);
        XGR_CHECK(res.rank + res.nullity == 64);
        XGR_CHECK(got == ((t & 1) ? 20 : 10) && xgr_verify(&sys, &res) == 0);
        if (got == 10) large_sat++; else large_unsat++;
    }
    XGR_CHECK(large_sat == 60 && large_unsat == 60);

    /* 3. Exact CNF-to-XOR extraction for widths k = 1..6 and negative_control on incomplete/mixed sets. */
    for (int k = 1; k <= 6; k++) {
        uint8_t forb[32];
        for (int p = 0; p < 2; p++) {
            int cnt = 0;
            for (int m = 0; m < (1 << k); m++) {
                int par = 0;
                for (int b = m; b; b &= b - 1) par ^= 1;
                if (par != p) forb[cnt++] = (uint8_t)m;
            }
            XGR_CHECK(xgr_extract_parity(k, cnt, forb) == p);
            if (cnt > 1) XGR_CHECK(xgr_extract_parity(k, cnt - 1, forb) == -1);
        }
    }

    /* 4. negative_control: altered UNSAT certificate or altered SAT model must be refused by xgr_verify. */
    XGR_CHECK(xgr_init(&sys, 8) == 0);
    xgr_add_eq(&sys, 0x0Fu, 1);
    xgr_add_eq(&sys, 0xF0u, 0);
    xgr_add_eq(&sys, 0xFFu, 0); /* 0x0F ^ 0xF0 ^ 0xFF = 0, rhs = 1 -> UNSAT */
    XGR_CHECK(xgr_solve(&sys, &res) == 20 && xgr_verify(&sys, &res) == 0);
    xgr_result bad_cert = res;
    bad_cert.cert[0] ^= 1u; /* drop equation 0 */
    XGR_CHECK(xgr_verify(&sys, &bad_cert) != 0);
    bad_cert = res;
    bad_cert.cert[0] |= (uint64_t)1 << 10; /* out-of-range equation bit */
    XGR_CHECK(xgr_verify(&sys, &bad_cert) == 3);

    sys.rhs[2] = 1u; /* now SAT */
    XGR_CHECK(xgr_solve(&sys, &res) == 10 && xgr_verify(&sys, &res) == 0);
    xgr_result bad_model = res;
    bad_model.model ^= 1u;
    XGR_CHECK(xgr_verify(&sys, &bad_model) == 2);

    /* 5. Composition port checks. */
    double px[32], y1[XGR_PORT_K], y2[XGR_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(xgr_t_u64() % 2001u) - 1000) / 1000.0;
        XGR_CHECK(xgr_port(px, 32, y1, XGR_PORT_K) == XGR_PORT_K && xgr_port(px, 32, y2, XGR_PORT_K) == XGR_PORT_K);
        for (int i = 0; i < XGR_PORT_K; i++) XGR_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        XGR_CHECK((y1[0] == 10.0 || y1[0] == 20.0) && y1[3] + y1[4] == y1[1] && y1[6] == 1.0);
    }
    XGR_CHECK(xgr_port(px, 2, y1, 4) == 4 && xgr_port(NULL, 2, y1, 4) == -1 && xgr_port(px, 0, y1, 4) == -1);

    printf("gf2-xor: 400 small systems match exhaustive oracle (%d SAT, %d UNSAT), 120 64-var systems certified (%d SAT, %d UNSAT), CNF parity extraction exact for widths 1..6, altered certificates and models refused PASS\n",
           small_sat, small_unsat, large_sat, large_unsat);
    return 0;
}
