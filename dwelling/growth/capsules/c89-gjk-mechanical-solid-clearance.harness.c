#include <stdio.h>

#define GMC_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t gmc_t_rng = 0x5BE0CD19137E2179u;
static double gmc_t_u01(void)
{
    uint64_t z = (gmc_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (double)((z ^ (z >> 31)) >> 11) * (1.0 / 9007199254740992.0);
}

static void gmc_t_rot_euler(double ax, double ay, double az, double r[9])
{
    double cx = cos(ax), sx = sin(ax), cy = cos(ay), sy = sin(ay), cz = cos(az), sz = sin(az);
    r[0] = cy * cz; r[1] = sx * sy * cz - cx * sz; r[2] = cx * sy * cz + sx * sz;
    r[3] = cy * sz; r[4] = sx * sy * sz + cx * cz; r[5] = cx * sy * sz - sx * cz;
    r[6] = -sy;     r[7] = sx * cy;                r[8] = cx * cy;
}

int main(void)
{
    double worst_gap_err = 0.0, worst_rigid_err = 0.0;
    int pairs_checked = 0, rigid_checked = 0, assemblies_checked = 0;

    GMC_CHECK(gmc_selfcheck() == 0);

    /* 1. 200 pairs of axis-aligned solids (separated & overlapping): verify exact closed-form box
     *    signed distance AND exact invariance under global rigid SO(3) rotation + translation! */
    for (int t = 0; t < 200; t++) {
        gmc_solid a, b, ra, rb;
        double id[9] = { 1,0,0, 0,1,0, 0,0,1 };
        memcpy(a.rot, id, sizeof(id)); memcpy(b.rot, id, sizeof(id));
        for (int k = 0; k < 3; k++) {
            a.half[k] = 1.0 + 4.0 * gmc_t_u01();
            b.half[k] = 1.0 + 4.0 * gmc_t_u01();
            a.pos[k] = 0.0;
            b.pos[k] = (gmc_t_u01() - 0.5) * 14.0;
        }
        /* Closed-form signed distance between two axis-aligned boxes */
        double gap[3], sq = 0.0, max_neg = -1e30;
        int sep = 0;
        for (int k = 0; k < 3; k++) {
            gap[k] = fabs(b.pos[k] - a.pos[k]) - (a.half[k] + b.half[k]);
            if (gap[k] > 0.0) { sep = 1; sq += gap[k] * gap[k]; }
            else if (gap[k] > max_neg) max_neg = gap[k];
        }
        double exact_sd = sep ? sqrt(sq) : max_neg;
        double sd = 0.0;
        GMC_CHECK(gmc_pair_clearance(&a, &b, &sd, NULL) == 0);
        double err = fabs(sd - exact_sd);
        if (err > worst_gap_err) worst_gap_err = err;
        GMC_CHECK(err < 1e-10);
        pairs_checked++;

        /* Apply arbitrary rigid motion (Q, shift) to both parts: signed clearance must stay invariant! */
        double q[9], sh[3] = { 13.7, -8.2, 4.5 };
        gmc_t_rot_euler(gmc_t_u01() * 6.28, gmc_t_u01() * 6.28, gmc_t_u01() * 6.28, q);
        ra = a; rb = b;
        memcpy(ra.rot, q, sizeof(q)); memcpy(rb.rot, q, sizeof(q));
        for (int i = 0; i < 3; i++) {
            ra.pos[i] = sh[i] + q[i * 3 + 0] * a.pos[0] + q[i * 3 + 1] * a.pos[1] + q[i * 3 + 2] * a.pos[2];
            rb.pos[i] = sh[i] + q[i * 3 + 0] * b.pos[0] + q[i * 3 + 1] * b.pos[1] + q[i * 3 + 2] * b.pos[2];
        }
        double sd_rot = 0.0;
        GMC_CHECK(gmc_pair_clearance(&ra, &rb, &sd_rot, NULL) == 0);
        double rerr = fabs(sd_rot - exact_sd);
        if (rerr > worst_rigid_err) worst_rigid_err = rerr;
        GMC_CHECK(rerr < 1e-9);
        rigid_checked++;
    }

    /* 2. Machined flexure stage assembly: base, moving stage, 4 leaf flexures with exact 0.5 mm clearance. */
    gmc_solid stage[6];
    double id[9] = { 1,0,0, 0,1,0, 0,0,1 };
    for (int i = 0; i < 6; i++) memcpy(stage[i].rot, id, sizeof(id));
    /* Base block at x = -25, half = (5, 20, 4) -> right face at x = -20 */
    stage[0].half[0] = 5.0; stage[0].half[1] = 20.0; stage[0].half[2] = 4.0;
    stage[0].pos[0] = -25.0; stage[0].pos[1] = 0.0; stage[0].pos[2] = 0.0;
    /* Moving stage at x = +25, half = (5, 20, 4) -> left face at x = +20 */
    stage[1] = stage[0]; stage[1].pos[0] = 25.0;
    /* 4 parallel flexure leaves spanning x in [-19.5, +19.5] (0.5 mm end clearance) separated in y */
    for (int i = 0; i < 4; i++) {
        stage[2 + i].half[0] = 19.5; stage[2 + i].half[1] = 0.4; stage[2 + i].half[2] = 4.0;
        stage[2 + i].pos[0] = 0.0; stage[2 + i].pos[1] = -15.0 + 10.0 * (double)i; stage[2 + i].pos[2] = 0.0;
    }
    gmc_audit aud;
    GMC_CHECK(gmc_audit_assembly(stage, 6, 0.5, &aud) == 0 && aud.pairs_checked == 15 && fabs(aud.min_clearance_mm - 0.5) < 1e-9);
    assemblies_checked++;

    /* 3. negative_control: expanding leaf 0 by 0.6 mm into interference, requesting clearance > 0.5 mm,
     *    and passing a reflection matrix (det = -1) must all be caught/refused! */
    stage[2].half[0] = 20.6;
    GMC_CHECK(gmc_audit_assembly(stage, 6, 0.5, &aud) == 1 && aud.colliding_pairs == 2 && fabs(aud.max_interference_mm - 0.6) < 1e-9);
    stage[2].half[0] = 19.5;
    GMC_CHECK(gmc_audit_assembly(stage, 6, 0.75, &aud) == 1 && aud.colliding_pairs == 0);
    stage[0].rot[0] = -1.0; /* det = -1 reflection, not SO(3) */
    GMC_CHECK(gmc_audit_assembly(stage, 6, 0.5, &aud) == -1);

    /* 4. Composition port checks. */
    double px[32], y1[GMC_PORT_K], y2[GMC_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = gmc_t_u01() * 2.0 - 1.0;
        GMC_CHECK(gmc_port(px, 32, y1, GMC_PORT_K) == GMC_PORT_K && gmc_port(px, 32, y2, GMC_PORT_K) == GMC_PORT_K);
        for (int i = 0; i < GMC_PORT_K; i++) GMC_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        GMC_CHECK(y1[0] == 4.0 && y1[1] == 6.0);
    }
    GMC_CHECK(gmc_port(px, 2, y1, 3) == 3 && gmc_port(NULL, 2, y1, 3) == -1 && gmc_port(px, 0, y1, 3) == -1);

    printf("gjk-mechanical-clearance: %d axis-aligned pairs match closed form (err %.1e), %d rigid SO(3) transforms invariant (err %.1e), %d 6-part flexure assembly certified, interference and improper rotation refused PASS\n",
           pairs_checked, worst_gap_err, rigid_checked, worst_rigid_err, assemblies_checked);
    return 0;
}
