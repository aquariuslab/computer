#include <stdio.h>

#define CGS_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t cgs_t_rng = 0x76F988DA831153B5u;
static double cgs_t_u01(void)
{
    uint64_t z = (cgs_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (double)((z ^ (z >> 31)) >> 11) * (1.0 / 9007199254740992.0);
}

int main(void)
{
    cgs_glyph_ring r;
    double worst_area = 0.0, worst_perim = 0.0, worst_def4 = 0.0;
    int rings_checked = 0, rosettes_checked = 0;

    CGS_CHECK(cgs_selfcheck() == 0);

    /* 1. 120 chamfered octagonal glyphs across radii & chamfers: exact closed-form area, perimeter,
     *    I_2(4) Coxeter Weyl symmetry defect == 0, and isoperimetric quotient strictly < 1. */
    for (int t = 0; t < 120; t++) {
        double rad = 1.0 + 20.0 * cgs_t_u01();
        double ch = 0.04 + 0.42 * cgs_t_u01();
        CGS_CHECK(cgs_octagonal_ring(rad, ch, &r) == 0);
        double want_area = 4.0 * rad * rad * (1.0 - 2.0 * ch * ch);
        double want_perim = 8.0 * rad * ((1.0 - 2.0 * ch) + sqrt(2.0) * ch);
        double ea = fabs(r.area - want_area), ep = fabs(r.perimeter - want_perim);
        if (ea > worst_area) worst_area = ea;
        if (ep > worst_perim) worst_perim = ep;
        if (r.symmetry_defect > worst_def4) worst_def4 = r.symmetry_defect;
        CGS_CHECK(ea < 1e-10 && ep < 1e-10 && r.symmetry_defect < 1e-11);
        double iso = 4.0 * CGS_PI * r.area / (r.perimeter * r.perimeter);
        CGS_CHECK(iso > 0.75 && iso <= 0.9481); /* regular octagon max is pi/(8*tan(pi/8)) ~= 0.948059 */
        rings_checked++;
    }

    /* 2. Regular octagon uniqueness under I_2(8): defect is 0 ONLY at c = 1 - 1/sqrt(2), and strictly
     *    positive for every non-regular chamfer ratio! */
    double reg_c = 1.0 - 1.0 / sqrt(2.0);
    double mids[8][2];
    CGS_CHECK(cgs_octagonal_ring(12.0, reg_c, &r) == 0);
    for (int i = 0; i < 8; i++) {
        int j = (i + 1) & 7;
        mids[i][0] = 0.5 * (r.verts[i][0] + r.verts[j][0]);
        mids[i][1] = 0.5 * (r.verts[i][1] + r.verts[j][1]);
    }
    double reg_d8 = cgs_contour_defect(8, mids, 8);
    CGS_CHECK(reg_d8 < 1e-11);
    /* negative_control: non-regular chamfer breaks equal-apothem I_2(8) symmetry across edge midpoints, and perturbed vertex breaks I_2(4)! */
    CGS_CHECK(cgs_octagonal_ring(12.0, 0.20, &r) == 0);
    for (int i = 0; i < 8; i++) {
        int j = (i + 1) & 7;
        mids[i][0] = 0.5 * (r.verts[i][0] + r.verts[j][0]);
        mids[i][1] = 0.5 * (r.verts[i][1] + r.verts[j][1]);
    }
    double nonreg_d8 = cgs_contour_defect(8, mids, 8);
    CGS_CHECK(nonreg_d8 > 0.5);
    r.verts[3][0] += 0.25;
    CGS_CHECK(cgs_contour_defect(4, r.verts, 8) > 0.1);
    CGS_CHECK(cgs_octagonal_ring(-1.0, 0.25, &r) == -1 && cgs_octagonal_ring(5.0, 0.6, &r) == -1);

    /* 3. 30 seeded I_2(8) 16-point rosette orbits: exact cardinality 16 and zero I_2(8) Weyl defect. */
    for (int t = 0; t < 30; t++) {
        double sx = 2.0 + 5.0 * cgs_t_u01(), sy = 0.2 + 0.4 * cgs_t_u01();
        double ros[32][2];
        int cnt = cgs_rosette_orbit(sx, sy, ros, 32);
        CGS_CHECK(cnt == 16);
        CGS_CHECK(cgs_contour_defect(8, ros, cnt) < 1e-11);
        rosettes_checked++;
    }

    /* 4. Composition port checks. */
    double px[32], y1[CGS_PORT_K], y2[CGS_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = cgs_t_u01() * 2.0 - 1.0;
        CGS_CHECK(cgs_port(px, 32, y1, CGS_PORT_K) == CGS_PORT_K && cgs_port(px, 32, y2, CGS_PORT_K) == CGS_PORT_K);
        for (int i = 0; i < CGS_PORT_K; i++) CGS_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        CGS_CHECK(y1[4] == 1.0 && y1[5] == 16.0);
    }
    CGS_CHECK(cgs_port(px, 2, y1, 3) == 3 && cgs_port(NULL, 2, y1, 3) == -1 && cgs_port(px, 0, y1, 3) == -1);

    printf("coxeter-glyph-symmetry: %d octagonal glyphs match closed-form area/perimeter (err %.1e / %.1e, B2 defect %.1e), regular I2(8) defect %.1e vs non-regular %.2f, %d 16-point rosettes verified, altered vertex caught PASS\n",
           rings_checked, worst_area, worst_perim, worst_def4, reg_d8, nonreg_d8, rosettes_checked);
    return 0;
}
