#include <stdio.h>

#define CKO_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t cko_t_rng = 0x517CC1B727220A95u;
static double cko_t_u01(void)
{
    cko_t_rng ^= cko_t_rng << 13; cko_t_rng ^= cko_t_rng >> 7; cko_t_rng ^= cko_t_rng << 17;
    return (double)(cko_t_rng >> 11) * (1.0 / 9007199254740992.0);
}

int main(void)
{
    static double orb[CKO_MAX_ORBIT][CKO_MAX_DIM];
    cko_group g;
    double worst_chamber = 0.0, worst_norm = 0.0, worst_replay = 0.0;
    int groups_checked = 0, folds_checked = 0;

    CKO_CHECK(cko_selfcheck() == 0);

    /* 1. Dihedral family I_2(m) for m = 3 .. 16: exact order 2m, closed-form Coxeter relations. */
    for (int m = 3; m <= 16; m++) {
        CKO_CHECK(cko_init(&g, CKO_I2, m) == 0 && cko_verify_relations(&g, 1e-11) == 0);
        double seed[4] = { 0.413, 0.871, 0.0, 0.0 };
        int sz = cko_orbit(&g, seed, 1e-7, orb, CKO_MAX_ORBIT);
        CKO_CHECK(sz == 2 * m);
        double dom0[4];
        CKO_CHECK(cko_fold(&g, seed, dom0, NULL, 0) >= 0);
        for (int i = 0; i < sz; i++) {
            double dom[4];
            CKO_CHECK(cko_fold(&g, orb[i], dom, NULL, 0) >= 0);
            for (int c = 0; c < 2; c++) {
                double e = fabs(dom[c] - dom0[c]);
                if (e > worst_chamber) worst_chamber = e;
            }
            folds_checked++;
        }
        groups_checked++;
    }

    /* 2. 3D and 4D irreducible finite Coxeter groups: A3 (24), B3 (48), H3 (120), B4 (384). */
    const int fams[4] = { CKO_A3, CKO_B3, CKO_H3, CKO_B4 };
    const int ords[4] = { 24, 48, 120, 384 };
    const int long_word[4] = { 6, 9, 15, 16 }; /* number of positive roots = max Bruhat length */
    for (int fi = 0; fi < 4; fi++) {
        CKO_CHECK(cko_init(&g, fams[fi], 0) == 0 && cko_verify_relations(&g, 1e-11) == 0);
        double seed[4] = { 0.291, 0.617, 0.831, 0.443 };
        int sz = cko_orbit(&g, seed, 1e-6, orb, CKO_MAX_ORBIT);
        CKO_CHECK(sz == ords[fi]);
        double dom0[4], r0 = sqrt(cko_dot(g.dim, seed, seed));
        CKO_CHECK(cko_fold(&g, seed, dom0, NULL, 0) >= 0);
        int max_len = 0;
        for (int i = 0; i < sz; i++) {
            double dom[4], back[4];
            int word[64];
            int len = cko_fold(&g, orb[i], dom, word, 64);
            CKO_CHECK(len >= 0 && len <= long_word[fi]);
            if (len > max_len) max_len = len;
            /* Applying the recorded reflection word in reverse reconstructs orb[i] exactly. */
            for (int c = 0; c < g.dim; c++) back[c] = dom[c];
            for (int k = len - 1; k >= 0; k--) cko_reflect(&g, word[k], back, back);
            double ri = sqrt(cko_dot(g.dim, orb[i], orb[i]));
            if (fabs(ri - r0) > worst_norm) worst_norm = fabs(ri - r0);
            for (int c = 0; c < g.dim; c++) {
                double ec = fabs(dom[c] - dom0[c]);
                double er = fabs(back[c] - orb[i][c]);
                if (ec > worst_chamber) worst_chamber = ec;
                if (er > worst_replay) worst_replay = er;
            }
            folds_checked++;
        }
        /* The unique longest element w_0 has Bruhat length equal to the number of positive roots. */
        CKO_CHECK(max_len == long_word[fi]);
        groups_checked++;
    }
    CKO_CHECK(worst_chamber < 1e-10 && worst_norm < 1e-11 && worst_replay < 1e-10);

    /* 3. Special stabilizer orbit check: vertex on a mirror has orbit of size |W| / |Stab| dividing |W|. */
    CKO_CHECK(cko_init(&g, CKO_H3, 0) == 0);
    /* Fundamental ray orthogonal to roots 1 and 2 lies on 2 mirrors (stabilizer I_2(3) of order 6 => orbit 20 dodecahedron vertices). */
    double dodec[4] = {
        g.roots[1][1] * g.roots[2][2] - g.roots[1][2] * g.roots[2][1],
        g.roots[1][2] * g.roots[2][0] - g.roots[1][0] * g.roots[2][2],
        g.roots[1][0] * g.roots[2][1] - g.roots[1][1] * g.roots[2][0], 0.0
    };
    int dv = cko_orbit(&g, dodec, 1e-6, orb, CKO_MAX_ORBIT);
    CKO_CHECK(dv == 20);

    /* 4. negative_control: altered root breaks Coxeter relations; infinite affine matrix is refused. */
    cko_group bad = g;
    bad.roots[0][0] += 0.05;
    CKO_CHECK(cko_verify_relations(&bad, 1e-6) != 0);
    int aff4[CKO_MAX_DIM][CKO_MAX_DIM] = { {1,4,2,2}, {4,1,4,2}, {2,4,1,2}, {2,2,2,1} };
    CKO_CHECK(cko_init_from_matrix(&bad, 3, aff4) == -1);
    CKO_CHECK(cko_init(&bad, CKO_I2, 1) == -1 && cko_init(&bad, 99, 0) == -1);

    /* 5. Composition port checks. */
    double px[32], y1[CKO_PORT_K], y2[CKO_PORT_K];
    for (int trial = 0; trial < 25; trial++) {
        for (int i = 0; i < 32; i++) px[i] = cko_t_u01() * 2.0 - 1.0;
        CKO_CHECK(cko_port(px, 32, y1, CKO_PORT_K) == CKO_PORT_K && cko_port(px, 32, y2, CKO_PORT_K) == CKO_PORT_K);
        for (int i = 0; i < CKO_PORT_K; i++) CKO_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        CKO_CHECK(y1[3] == y1[2] && y1[4] >= 0.0);
    }
    CKO_CHECK(cko_port(px, 4, y1, 3) == 3 && cko_port(NULL, 4, y1, 3) == -1 && cko_port(px, 0, y1, 3) == -1);

    printf("coxeter-orbits: %d finite groups verified (I2(3..16), A3=24, B3=48, H3=120, B4=384, H3 dodecahedron=%d), %d Weyl folds agree to %.1e (word replay %.1e, norm %.1e), altered root and affine matrix refused PASS\n",
           groups_checked, dv, folds_checked, worst_chamber, worst_replay, worst_norm);
    return 0;
}
