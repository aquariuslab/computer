/* c89-gjk-mechanical-solid-clearance: exact 3D GJK/EPA clearance & interference for machined solids.
 *
 * Bridges c83-gjk-epa-signed-distance-witness (`gjw_*`) into parametric mechanical assemblies.
 * Each solid part is represented as an oriented rectangular prism or chamfered flexure block
 * posed in R^3 by a 3x3 orthonormal rotation R and translation t (millimetres). Exact signed
 * clearance (positive = air gap, negative = interference depth) is computed via gjw_query across
 * all part pairs, certifying ISO clearance envelopes and rejecting intersecting assemblies. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define GMC_MAX_PARTS 16
#define GMC_PORT_K 8

typedef struct {
    double half[3];   /* half-extents (hx, hy, hz) > 0 in mm */
    double pos[3];    /* center position in mm */
    double rot[9];    /* row-major 3x3 orthonormal rotation matrix */
} gmc_solid;

typedef struct {
    int pairs_checked;
    int colliding_pairs;
    int worst_i, worst_j;
    double min_clearance_mm;
    double max_interference_mm;
} gmc_audit;

static int gmc_is_orthonormal(const double r[9])
{
    for (int i = 0; i < 3; i++) {
        for (int j = 0; j < 3; j++) {
            double d = r[i * 3 + 0] * r[j * 3 + 0] + r[i * 3 + 1] * r[j * 3 + 1] + r[i * 3 + 2] * r[j * 3 + 2];
            double want = (i == j) ? 1.0 : 0.0;
            if (!isfinite(d) || fabs(d - want) > 1e-6) return 0;
        }
    }
    double det = r[0] * (r[4] * r[8] - r[5] * r[7])
               - r[1] * (r[3] * r[8] - r[5] * r[6])
               + r[2] * (r[3] * r[7] - r[4] * r[6]);
    return fabs(det - 1.0) <= 1e-6;
}

static void gmc_box_verts(const gmc_solid *s, gjw_v3 v[8])
{
    for (int m = 0; m < 8; m++) {
        double lx = (m & 1) ? s->half[0] : -s->half[0];
        double ly = (m & 2) ? s->half[1] : -s->half[1];
        double lz = (m & 4) ? s->half[2] : -s->half[2];
        v[m].x = s->pos[0] + s->rot[0] * lx + s->rot[1] * ly + s->rot[2] * lz;
        v[m].y = s->pos[1] + s->rot[3] * lx + s->rot[4] * ly + s->rot[5] * lz;
        v[m].z = s->pos[2] + s->rot[6] * lx + s->rot[7] * ly + s->rot[8] * lz;
    }
}

/* Signed clearance between two posed solids via gjw_query (>0 gap, <0 penetration). Returns 0 or -1. */
int gmc_pair_clearance(const gmc_solid *a, const gmc_solid *b, double *signed_mm, gjw_result *witness)
{
    gjw_v3 va[8], vb[8];
    gjw_result r;
    if (!a || !b || !signed_mm) return -1;
    for (int k = 0; k < 3; k++) {
        if (!isfinite(a->half[k]) || a->half[k] <= 0.0 || !isfinite(a->pos[k])) return -1;
        if (!isfinite(b->half[k]) || b->half[k] <= 0.0 || !isfinite(b->pos[k])) return -1;
    }
    if (!gmc_is_orthonormal(a->rot) || !gmc_is_orthonormal(b->rot)) return -1;
    gmc_box_verts(a, va);
    gmc_box_verts(b, vb);
    if (gjw_query(va, 8, vb, 8, &r) < 0) return -1;
    *signed_mm = (r.status == 1) ? -r.depth : r.distance;
    if (witness) *witness = r;
    return 0;
}

/* Audits all unordered pairs of an assembly against minimum required clearance `min_gap_mm`.
 * Returns 0 if every pair clears >= min_gap_mm, 1 if any pair violates clearance/collides, -1 bad args. */
int gmc_audit_assembly(const gmc_solid *parts, int nparts, double min_gap_mm, gmc_audit *out)
{
    if (!parts || !out || nparts < 2 || nparts > GMC_MAX_PARTS || !isfinite(min_gap_mm) || min_gap_mm < 0.0) return -1;
    memset(out, 0, sizeof(*out));
    out->min_clearance_mm = 1e30;
    out->worst_i = -1; out->worst_j = -1;
    for (int i = 0; i < nparts; i++) {
        for (int j = i + 1; j < nparts; j++) {
            double sd = 0.0;
            if (gmc_pair_clearance(&parts[i], &parts[j], &sd, NULL) != 0) return -1;
            out->pairs_checked++;
            if (sd < out->min_clearance_mm) { out->min_clearance_mm = sd; out->worst_i = i; out->worst_j = j; }
            if (sd < 0.0) {
                out->colliding_pairs++;
                if (-sd > out->max_interference_mm) out->max_interference_mm = -sd;
            }
        }
    }
    return (out->colliding_pairs == 0 && out->min_clearance_mm >= min_gap_mm - 1e-9) ? 0 : 1;
}

int gmc_selfcheck(void)
{
    static const double id[9] = { 1,0,0, 0,1,0, 0,0,1 };
    gmc_solid parts[3];
    gmc_audit aud;
    for (int i = 0; i < 3; i++) {
        memcpy(parts[i].rot, id, sizeof(id));
        parts[i].half[0] = 5.0; parts[i].half[1] = 5.0; parts[i].half[2] = 5.0;
        parts[i].pos[1] = 0.0; parts[i].pos[2] = 0.0;
    }
    parts[0].pos[0] = 0.0; parts[1].pos[0] = 12.5; parts[2].pos[0] = 25.0;
    if (gmc_audit_assembly(parts, 3, 2.0, &aud) != 0) return 1;
    if (fabs(aud.min_clearance_mm - 2.5) > 1e-9 || aud.colliding_pairs != 0) return 2;
    /* Move part 1 into 1.5 mm overlap with part 0 -> must return 1 with depth 1.5 */
    parts[1].pos[0] = 8.5;
    if (gmc_audit_assembly(parts, 3, 0.5, &aud) != 1 || aud.colliding_pairs != 1 || fabs(aud.max_interference_mm - 1.5) > 1e-9) return 3;
    /* Non-orthonormal matrix refused */
    parts[0].rot[0] = 2.0;
    if (gmc_audit_assembly(parts, 3, 0.5, &aud) != -1) return 4;
    return 0;
}

/* Port: the excitation poses a 4-part machined flexure assembly and runs exact GJK/EPA clearance audit.
 * y = { nparts, pairs, colliding, audit_pass, q_min_clearance, q_max_interference, worst_i, worst_j }. */
int gmc_port(const double *x, int n, double *y, int m)
{
    gmc_solid parts[4];
    gmc_audit aud;
    uint64_t s = 0x676D635F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    for (int i = 0; i < 4; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        double ang = (double)((s >> 40) & 0xFFu) * (6.283185307179586 / 256.0);
        double ca = cos(ang), sa = sin(ang);
        parts[i].half[0] = 2.0 + (double)((s >> 24) & 7u) * 0.25;
        parts[i].half[1] = 2.0 + (double)((s >> 28) & 7u) * 0.25;
        parts[i].half[2] = 1.5;
        parts[i].pos[0] = (double)(i % 2) * 8.0 + (double)((int)((s >> 16) & 15u) - 8) * 0.2;
        parts[i].pos[1] = (double)(i / 2) * 8.0 + (double)((int)((s >> 20) & 15u) - 8) * 0.2;
        parts[i].pos[2] = 0.0;
        parts[i].rot[0] = ca; parts[i].rot[1] = -sa; parts[i].rot[2] = 0.0;
        parts[i].rot[3] = sa; parts[i].rot[4] =  ca; parts[i].rot[5] = 0.0;
        parts[i].rot[6] = 0.0; parts[i].rot[7] = 0.0; parts[i].rot[8] = 1.0;
    }
    int rc = gmc_audit_assembly(parts, 4, 0.25, &aud);
    if (rc < 0) return -2;
    double out[GMC_PORT_K] = {
        4.0, (double)aud.pairs_checked, (double)aud.colliding_pairs, (double)(rc == 0 ? 1 : 0),
        floor(aud.min_clearance_mm * 256.0 + 0.5), floor(aud.max_interference_mm * 256.0 + 0.5),
        (double)aud.worst_i, (double)aud.worst_j
    };
    int k = m < GMC_PORT_K ? m : GMC_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
