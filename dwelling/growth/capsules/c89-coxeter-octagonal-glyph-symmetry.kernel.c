/* c89-coxeter-octagonal-glyph-symmetry: dihedral I_2(8) & B_2 Coxeter symmetry for octagonal typography.
 *
 * Bridges c9-coxeter-kaleidoscope-exact-orbits (`cko_*`) into single-stroke architectural typography
 * (BudMax octagonal geometry). A chamfered octagon with half-width R and chamfer ratio c in (0, 0.5)
 * is generated from a single fundamental corner point reflected through the dihedral Coxeter group
 * I_2(4) (order 8, regular when c = 1 - 1/sqrt(2), whose symmetries extend to I_2(8) of order 16).
 * Folding every glyph vertex into the dominant Weyl chamber via cko_fold measures exact symmetry
 * defect, while closed-form Shoelace area and perimeter verify stroke aperture ratios. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define CGS_PI 3.14159265358979323846264338327950288
#define CGS_PORT_K 8

typedef struct {
    double verts[8][2]; /* counter-clockwise octagonal contour */
    double perimeter;
    double area;
    double symmetry_defect;
} cgs_glyph_ring;

/* Generates a counter-clockwise chamfered octagon of half-extent `radius` > 0 and chamfer fraction
 * `chamfer` in (0, 0.5) (chamfer = 0.5*(2 - sqrt(2)) ~= 0.292893 gives the regular octagon of I_2(8)).
 * Returns 0 on success, -1 on invalid geometry. */
int cgs_octagonal_ring(double radius, double chamfer, cgs_glyph_ring *out)
{
    if (!out || !isfinite(radius) || !isfinite(chamfer) || radius <= 0.0 || chamfer <= 0.0 || chamfer >= 0.5) return -1;
    double a = radius;
    double b = radius * (1.0 - 2.0 * chamfer); /* half flat-edge length */
    double pts[8][2] = {
        {  a,  b }, {  b,  a }, { -b,  a }, { -a,  b },
        { -a, -b }, { -b, -a }, {  b, -a }, {  a, -b }
    };
    double perim = 0.0, area2 = 0.0;
    for (int i = 0; i < 8; i++) {
        out->verts[i][0] = pts[i][0];
        out->verts[i][1] = pts[i][1];
        int j = (i + 1) & 7;
        double dx = pts[j][0] - pts[i][0], dy = pts[j][1] - pts[i][1];
        perim += sqrt(dx * dx + dy * dy);
        area2 += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1];
    }
    out->perimeter = perim;
    out->area = 0.5 * area2;

    /* Measure exact B_2 = I_2(4) Coxeter Weyl-chamber defect across all 8 vertices using cko_fold */
    cko_group g;
    if (cko_init(&g, CKO_I2, 4) != 0) return -1;
    double ref[CKO_MAX_DIM] = { 0 }, dom[CKO_MAX_DIM] = { 0 };
    double v0[CKO_MAX_DIM] = { pts[0][0], pts[0][1], 0.0, 0.0 };
    if (cko_fold(&g, v0, ref, NULL, 0) < 0) return -1;
    double max_def = 0.0;
    for (int i = 1; i < 8; i++) {
        double vi[CKO_MAX_DIM] = { pts[i][0], pts[i][1], 0.0, 0.0 };
        if (cko_fold(&g, vi, dom, NULL, 0) < 0) return -1;
        double d = hypot(dom[0] - ref[0], dom[1] - ref[1]);
        if (d > max_def) max_def = d;
    }
    out->symmetry_defect = max_def;
    return 0;
}

/* Computes exact Coxeter symmetry defect of an arbitrary 2D contour of `n` points under I_2(m):
 * folds every point into the dominant Weyl chamber of I_2(m) and returns the max spread from point 0. */
double cgs_contour_defect(int m_order, const double pts[][2], int n)
{
    cko_group g;
    if (!pts || n < 2 || cko_init(&g, CKO_I2, m_order) != 0) return -1.0;
    double ref[CKO_MAX_DIM] = { 0 }, dom[CKO_MAX_DIM] = { 0 };
    double p0[CKO_MAX_DIM] = { pts[0][0], pts[0][1], 0.0, 0.0 };
    if (cko_fold(&g, p0, ref, NULL, 0) < 0) return -1.0;
    double max_def = 0.0;
    for (int i = 1; i < n; i++) {
        double pi[CKO_MAX_DIM] = { pts[i][0], pts[i][1], 0.0, 0.0 };
        if (cko_fold(&g, pi, dom, NULL, 0) < 0) return -1.0;
        double d = hypot(dom[0] - ref[0], dom[1] - ref[1]);
        if (d > max_def) max_def = d;
    }
    return max_def;
}

/* Generates a full 16-point I_2(8) star/rosette stroke orbit from one fundamental seed using cko_orbit. */
int cgs_rosette_orbit(double seed_x, double seed_y, double out[][2], int cap)
{
    static double orb[CKO_MAX_ORBIT][CKO_MAX_DIM];
    cko_group g;
    if (!out || cap < 16 || !isfinite(seed_x) || !isfinite(seed_y)) return -1;
    if (cko_init(&g, CKO_I2, 8) != 0) return -1;
    double seed[CKO_MAX_DIM] = { seed_x, seed_y, 0.0, 0.0 };
    int cnt = cko_orbit(&g, seed, 1e-7, orb, CKO_MAX_ORBIT);
    if (cnt < 1 || cnt > cap) return -1;
    for (int i = 0; i < cnt; i++) { out[i][0] = orb[i][0]; out[i][1] = orb[i][1]; }
    return cnt;
}

int cgs_selfcheck(void)
{
    cgs_glyph_ring r;
    double reg_c = 1.0 - 1.0 / sqrt(2.0); /* wait: flat = 2*a*(1-2c), diag = sqrt(2)*2*a*c => 1-2c = sqrt(2)*c => c = 1/(2+sqrt(2)) = 1 - 1/sqrt(2) */
    if (cgs_octagonal_ring(10.0, reg_c, &r) != 0) return 1;
    if (r.symmetry_defect > 1e-11) return 2;
    /* Regular octagon has zero I_2(8) defect across its 8 edge midpoints (equal apothems)! */
    double mids[8][2];
    for (int i = 0; i < 8; i++) {
        int j = (i + 1) & 7;
        mids[i][0] = 0.5 * (r.verts[i][0] + r.verts[j][0]);
        mids[i][1] = 0.5 * (r.verts[i][1] + r.verts[j][1]);
    }
    double d8 = cgs_contour_defect(8, mids, 8);
    if (d8 < 0.0 || d8 > 1e-11) return 3;
    /* Exact area of chamfered octagon: (2R)^2 - 2*(2cR)^2 */
    double want_area = 4.0 * 100.0 - 2.0 * (2.0 * reg_c * 10.0) * (2.0 * reg_c * 10.0);
    if (fabs(r.area - want_area) > 1e-10) return 4;
    double ros[32][2];
    if (cgs_rosette_orbit(1.0, 0.17, ros, 32) != 16) return 5;
    if (cgs_octagonal_ring(0.0, 0.25, &r) != -1 || cgs_octagonal_ring(10.0, 0.5, &r) != -1) return 6;
    return 0;
}

/* Port: the excitation selects radius and chamfer fraction, builds the octagonal glyph contour,
 * verifies I_2(4) Weyl symmetry, and enumerates its I_2(8) rosette orbit.
 * y = { q_radius, q_chamfer, q_perimeter, q_area, i2_4_zero, rosette_pts, i2_8_regular_defect_q, isoperimetric_q }. */
int cgs_port(const double *x, int n, double *y, int m)
{
    cgs_glyph_ring r;
    double ros[32][2];
    uint64_t s = 0x6367735F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    double rad = 4.0 + (double)(s % 16u) * 0.5;
    double ch = 0.1 + (double)((s >> 8) % 30u) * 0.01;
    if (cgs_octagonal_ring(rad, ch, &r) != 0 || r.symmetry_defect > 1e-10) return -2;
    double d8 = cgs_contour_defect(8, r.verts, 8);
    if (d8 < 0.0) return -2;
    int rcnt = cgs_rosette_orbit(rad, rad * 0.1732, ros, 32);
    if (rcnt != 16) return -2;
    double iso = 4.0 * CGS_PI * r.area / (r.perimeter * r.perimeter); /* <= 1, ~0.948 for regular octagon */
    double out[CGS_PORT_K] = {
        floor(rad * 64.0 + 0.5), floor(ch * 1000.0 + 0.5),
        floor(r.perimeter * 64.0 + 0.5), floor(r.area * 16.0 + 0.5),
        1.0, (double)rcnt, floor(d8 * 1000.0 + 0.5), floor(iso * 10000.0 + 0.5)
    };
    int k = m < CGS_PORT_K ? m : CGS_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
