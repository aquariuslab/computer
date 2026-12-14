#include <stdio.h>

#define TSS_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t tss_t_state = 0x3C6EF372FE94F82Bu;
static double tss_t_unit(void)
{
    tss_t_state ^= tss_t_state << 13; tss_t_state ^= tss_t_state >> 7; tss_t_state ^= tss_t_state << 17;
    return (double)(tss_t_state >> 11) / 9007199254740992.0;
}
static double tss_t_between(double lo, double hi) { return lo + (hi - lo) * tss_t_unit(); }

static double tss_t_dist2(const double *a, const double *b, int dim)
{
    double s = 0.0;
    for (int k = 0; k < dim; k++) s += (a[k] - b[k]) * (a[k] - b[k]);
    return s;
}

static double tss_t_det4(const double m[16])
{
    double det = 0.0;
    for (int c = 0; c < 4; c++) {
        double s[9];
        int q = 0;
        for (int r = 1; r < 4; r++)
            for (int k = 0; k < 4; k++) if (k != c) s[q++] = m[4 * r + k];
        double minor = s[0] * (s[4] * s[8] - s[5] * s[7]) - s[1] * (s[3] * s[8] - s[5] * s[6]) + s[2] * (s[3] * s[7] - s[4] * s[6]);
        det += ((c & 1) ? -1.0 : 1.0) * m[c] * minor;
    }
    return det;
}

/* Oracle for four points on one circle, by another road than the kernel's circumcentre: they are
 * coplanar, and taken in cyclic order they satisfy Ptolemy's equality AC * BD = AB * CD + BC * DA. */
static double tss_t_ptolemy(const double q[4][3])
{
    double ab = sqrt(tss_t_dist2(q[0], q[1], 3)), bc = sqrt(tss_t_dist2(q[1], q[2], 3)), cd = sqrt(tss_t_dist2(q[2], q[3], 3));
    double da = sqrt(tss_t_dist2(q[3], q[0], 3)), ac = sqrt(tss_t_dist2(q[0], q[2], 3)), bd = sqrt(tss_t_dist2(q[1], q[3], 3));
    double u[3], v[3], w[3];
    for (int k = 0; k < 3; k++) { u[k] = q[1][k] - q[0][k]; v[k] = q[2][k] - q[0][k]; w[k] = q[3][k] - q[0][k]; }
    double triple = u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
    return fabs(ac * bd - ab * cd - bc * da) / (ac * bd) + fabs(triple) / (ab * ac * da + 1e-300);
}

/* Oracle for the 3-volume of a slice: the slice is a graph over three coordinates; one of them is
 * integrated exactly (an interval) and the other two by the midpoint rule on a 360 x 360 grid. */
static double tss_t_quadrature(const double n[4], double c)
{
    int p = 0, z = -1, rest[2], nr = 0;
    double norm = sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2] + n[3] * n[3]), total = 0.0;
    const int grid = 360;
    for (int k = 1; k < 4; k++) if (fabs(n[k]) > fabs(n[p])) p = k;
    for (int k = 0; k < 4; k++) if (k != p && (z < 0 || fabs(n[k]) > fabs(n[z]))) z = k;
    for (int k = 0; k < 4; k++) if (k != p && k != z) rest[nr++] = k;
    for (int i = 0; i < grid; i++)
        for (int j = 0; j < grid; j++) {
            double xa = -1.0 + (2.0 * i + 1.0) / grid, xb = -1.0 + (2.0 * j + 1.0) / grid;
            double r = c - n[rest[0]] * xa - n[rest[1]] * xb, lo = -1.0, hi = 1.0;
            if (n[z] == 0.0) { if (fabs(r) > fabs(n[p])) continue; }
            else {
                double e0 = (r - fabs(n[p])) / n[z], e1 = (r + fabs(n[p])) / n[z];
                if (e0 > e1) { double t = e0; e0 = e1; e1 = t; }
                if (e0 > lo) lo = e0;
                if (e1 < hi) hi = e1;
            }
            if (hi > lo) total += hi - lo;
        }
    return norm / fabs(n[p]) * total * (2.0 / grid) * (2.0 / grid);
}

int main(void)
{
    int counts[4], e[32][2], f[24][4], faces_seen = 0, rotations = 0, slices = 0;
    double v[16][4], w[16][4], m[16], a[16], b[16], t[16], pts[32][4], worst_circle = 0.0, worst_volume = 0.0;

    TSS_CHECK(tss_selfcheck() == 0);

    /* The four counts again, from the corner coordinates alone. */
    int edges = 0, squares = 0, cubes = 0;
    for (int i = 0; i < 16; i++) tss_vertex(i, v[i]);
    for (int i = 0; i < 16; i++) {
        int nb[4], d = 0;
        for (int j = 0; j < 16; j++) if (tss_t_dist2(v[i], v[j], 4) == 4.0) { if (d < 4) nb[d] = j; d++; if (j > i) edges++; }
        TSS_CHECK(d == 4);
        for (int p = 0; p < 4; p++)
            for (int q = p + 1; q < 4; q++) {
                squares += tss_t_dist2(v[nb[p]], v[nb[q]], 4) == 8.0;
                for (int r = q + 1; r < 4; r++) cubes++;
            }
    }
    TSS_CHECK(tss_euler(counts) == 0 && counts[0] == 16 && counts[1] == edges && counts[2] == squares / 4 && counts[3] == cubes / 8);
    TSS_CHECK(edges == 32 && squares / 4 == 24 && cubes / 8 == 8 && tss_edges(e) == 32 && tss_faces(f) == 24);
    for (int k = 0; k < 24; k++) {
        for (int j = 0; j < 4; j++) TSS_CHECK(tss_t_dist2(v[f[k][j]], v[f[k][(j + 1) % 4]], 4) == 4.0);
        TSS_CHECK(tss_t_dist2(v[f[k][0]], v[f[k][2]], 4) == 8.0 && tss_t_dist2(v[f[k][1]], v[f[k][3]], 4) == 8.0);
        for (int j = 0; j < k; j++) TSS_CHECK((f[j][0] ^ f[j][1] ^ f[j][2] ^ f[j][3]) != 0 || f[j][0] != f[k][0] || f[j][2] != f[k][2]);
    }

    /* Seeded rotations built from all three pairings: orthogonal, determinant +1, every edge still 2,
     * and every face still on a circle after projection from the pole. */
    while (rotations < 40) {
        double clearance = 4.0;
        tss_double_rotation(0, tss_t_between(-3.0, 3.0), tss_t_between(-3.0, 3.0), a);
        tss_double_rotation(1, tss_t_between(-3.0, 3.0), tss_t_between(-3.0, 3.0), b);
        tss_mul(a, b, t);
        tss_double_rotation(2, tss_t_between(-3.0, 3.0), tss_t_between(-3.0, 3.0), a);
        tss_mul(t, a, m);
        for (int r = 0; r < 4; r++)
            for (int c = 0; c < 4; c++) {
                double dot = 0.0;
                for (int k = 0; k < 4; k++) dot += m[4 * k + r] * m[4 * k + c];
                TSS_CHECK(fabs(dot - (r == c ? 1.0 : 0.0)) < 1e-12);
            }
        TSS_CHECK(fabs(tss_t_det4(m) - 1.0) < 1e-12);
        for (int i = 0; i < 16; i++) { tss_apply(m, v[i], w[i]); if (2.0 - w[i][3] < clearance) clearance = 2.0 - w[i][3]; }
        for (int k = 0; k < 32; k++) TSS_CHECK(fabs(sqrt(tss_t_dist2(w[e[k][0]], w[e[k][1]], 4)) - 2.0) < 1e-12);
        if (clearance < 0.1) continue; /* a corner too near the pole: draw another rotation */
        for (int k = 0; k < 24; k++) {
            double q[4][3], back[4];
            for (int j = 0; j < 4; j++) {
                TSS_CHECK(tss_stereographic(w[f[k][j]], 2.0, q[j]) == 0);
                /* the inverse map returns the corner */
                double qq = q[j][0] * q[j][0] + q[j][1] * q[j][1] + q[j][2] * q[j][2];
                for (int c = 0; c < 3; c++) back[c] = 8.0 * q[j][c] / (qq + 4.0);
                back[3] = 2.0 * (qq - 4.0) / (qq + 4.0);
                TSS_CHECK(tss_t_dist2(back, w[f[k][j]], 4) < 1e-20);
            }
            double defect = tss_t_ptolemy(q);
            TSS_CHECK(defect < 1e-9 && tss_circle_defect(q) < 1e-9);
            if (defect > worst_circle) worst_circle = defect;
            faces_seen++;
        }
        rotations++;
    }
    /* negative_control: a corner pushed off the 3-sphere leaves its face's circle. */
    {
        double q[4][3], off[4];
        for (int j = 0; j < 4; j++) TSS_CHECK(tss_stereographic(w[f[5][j]], 2.0, q[j]) == 0);
        for (int k = 0; k < 4; k++) off[k] = 1.05 * w[f[5][3]][k];
        TSS_CHECK(tss_stereographic(off, 2.0, q[3]) == 0);
        TSS_CHECK(tss_t_ptolemy(q) > 1e-3 && tss_circle_defect(q) > 1e-3);
        off[0] = 0.0; off[1] = 0.0; off[2] = 0.0; off[3] = 2.0;
        TSS_CHECK(tss_stereographic(off, 2.0, q[3]) == -1);
    }

    /* Isoclinic turns: every vector through the one angle, both chiralities and all pairings. */
    for (int trial = 0; trial < 30; trial++) {
        double alpha = tss_t_between(0.05, 2.5), lo = 2.0, hi = -2.0;
        tss_double_rotation(trial % 3, alpha, (trial & 1) ? -alpha : alpha, m);
        tss_double_rotation(trial % 3, alpha, alpha + 0.3, a);
        for (int s = 0; s < 20; s++) {
            double x[4], y[4], z[4], xx = 0.0, xy = 0.0, xz = 0.0;
            for (int k = 0; k < 4; k++) x[k] = tss_t_between(-1.0, 1.0);
            tss_apply(m, x, y);
            tss_apply(a, x, z);
            for (int k = 0; k < 4; k++) { xx += x[k] * x[k]; xy += x[k] * y[k]; xz += x[k] * z[k]; }
            TSS_CHECK(fabs(xy / xx - cos(alpha)) < 1e-12);
            if (xz / xx < lo) lo = xz / xx;
            if (xz / xx > hi) hi = xz / xx;
        }
        /* negative_control: unequal angles (alpha and alpha + 0.3, never mirror images below 2.5)
         * turn different vectors through different angles. */
        TSS_CHECK(hi - lo > 1e-3);
    }

    /* Axis slices: eight points, a cube of edge 2, volume 8. */
    for (int trial = 0; trial < 12; trial++) {
        double n[4] = { 0.0, 0.0, 0.0, 0.0 }, c = tss_t_between(-0.95, 0.95);
        n[trial % 4] = (trial & 4) ? -1.0 : 1.0;
        TSS_CHECK(tss_slice(n, c, pts, 32) == 8);
        for (int i = 0; i < 8; i++) {
            int near = 0, mid = 0, far = 0;
            TSS_CHECK(fabs(pts[i][trial % 4] * n[trial % 4] - c) < 1e-15);
            for (int j = 0; j < 8; j++) {
                double d2 = tss_t_dist2(pts[i], pts[j], 4);
                near += d2 == 4.0; mid += d2 == 8.0; far += d2 == 12.0;
            }
            TSS_CHECK(near == 3 && mid == 3 && far == 1);
        }
        TSS_CHECK(fabs(tss_slice_volume(n, c) - 8.0) < 1e-12 && fabs(tss_t_quadrature(n, c) - 8.0) < 1e-9);
        slices++;
    }

    /* Diagonal slices x + y + z + w = s: a tetrahedron, a twelve-point solid, the octahedron at 0. */
    static const double diag[4] = { 1.0, 1.0, 1.0, 1.0 };
    for (int trial = 0; trial < 60; trial++) {
        double s = (trial < 30 ? tss_t_between(2.02, 3.98) : tss_t_between(0.02, 1.98)) * ((trial & 1) ? -1.0 : 1.0);
        double h = fabs(s), exact, bq = h + 4.0;
        int count = tss_slice(diag, s, pts, 32);
        if (h > 2.0) {
            TSS_CHECK(count == 4);
            for (int i = 0; i < 4; i++)
                for (int j = i + 1; j < 4; j++) TSS_CHECK(fabs(sqrt(tss_t_dist2(pts[i], pts[j], 4)) - (4.0 - h) * sqrt(2.0)) < 1e-12);
            exact = (4.0 - h) * (4.0 - h) * (4.0 - h) / 3.0;
        } else {
            TSS_CHECK(count == 12);
            exact = (bq * bq * bq - 4.0 * (bq - 2.0) * (bq - 2.0) * (bq - 2.0) + 6.0 * (bq - 4.0) * (bq - 4.0) * (bq - 4.0)) / 3.0;
        }
        for (int i = 0; i < count; i++) {
            TSS_CHECK(fabs(pts[i][0] + pts[i][1] + pts[i][2] + pts[i][3] - s) < 1e-12);
            for (int k = 0; k < 4; k++) TSS_CHECK(fabs(pts[i][k]) <= 1.0 + 1e-12);
        }
        double closed = tss_slice_volume(diag, s), quad = tss_t_quadrature(diag, s);
        TSS_CHECK(fabs(closed - exact) < 1e-11 * (1.0 + exact) && fabs(quad - closed) < 2e-4 * (1.0 + closed));
        if (fabs(quad - closed) / (1.0 + closed) > worst_volume) worst_volume = fabs(quad - closed) / (1.0 + closed);
        slices++;
    }
    TSS_CHECK(tss_slice(diag, 0.0, pts, 32) == 6 && fabs(tss_slice_volume(diag, 0.0) - 32.0 / 3.0) < 1e-12);
    for (int i = 0; i < 6; i++) {
        int near = 0, far = 0;
        for (int j = 0; j < 6; j++) { double d2 = tss_t_dist2(pts[i], pts[j], 4); near += d2 == 8.0; far += d2 == 16.0; }
        TSS_CHECK(near == 4 && far == 1);
    }
    TSS_CHECK(tss_slice(diag, 2.0, pts, 32) == 4 && tss_slice(diag, -2.0, pts, 32) == 4);
    TSS_CHECK(tss_slice(diag, 4.0, pts, 32) == 1 && tss_slice(diag, 4.5, pts, 32) == 0 && tss_slice_volume(diag, -4.5) == 0.0);

    /* Seeded normals, some with zero components: every point on the plane and in the cube, and the
     * closed-form volume against the quadrature. */
    for (int trial = 0; trial < 40; trial++) {
        double n[4], reach = 0.0;
        for (int k = 0; k < 4; k++) {
            n[k] = tss_t_between(0.2, 1.0) * (tss_t_unit() < 0.5 ? -1.0 : 1.0);
            if (k > 0 && trial % 4 == k) n[k] = 0.0;
            reach += fabs(n[k]);
        }
        double c = tss_t_between(-0.9, 0.9) * reach;
        int count = tss_slice(n, c, pts, 32);
        TSS_CHECK(count >= 4 && count <= 32);
        for (int i = 0; i < count; i++) {
            TSS_CHECK(fabs(n[0] * pts[i][0] + n[1] * pts[i][1] + n[2] * pts[i][2] + n[3] * pts[i][3] - c) < 1e-12);
            for (int k = 0; k < 4; k++) TSS_CHECK(fabs(pts[i][k]) <= 1.0 + 1e-12);
        }
        double closed = tss_slice_volume(n, c), quad = tss_t_quadrature(n, c);
        TSS_CHECK(closed > 0.0 && fabs(quad - closed) < 2e-4 * (1.0 + closed));
        if (fabs(quad - closed) / (1.0 + closed) > worst_volume) worst_volume = fabs(quad - closed) / (1.0 + closed);
        slices++;
    }
    /* negative_control: the quadrature tells a wrong volume from the right one. */
    TSS_CHECK(fabs(tss_t_quadrature(diag, 1.0) - 0.98 * tss_slice_volume(diag, 1.0)) > 1e-2);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[TSS_PORT_K], y2[TSS_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = tss_t_between(-1.0, 1.0);
    TSS_CHECK(tss_port(x, 32, y1, TSS_PORT_K) == TSS_PORT_K && tss_port(x, 32, y2, TSS_PORT_K) == TSS_PORT_K);
    for (int i = 0; i < TSS_PORT_K; i++) TSS_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
    TSS_CHECK(y1[0] == 16.0 && y1[1] == 32.0 && y1[2] == 24.0 && y1[3] == 8.0 && y1[4] == 32.0 && y1[5] == 24.0 && y1[6] == 16.0);
    TSS_CHECK((y1[7] == 4.0 || y1[7] == 12.0) && y1[8] > 0.0);
    for (int trial = 0; trial < 64; trial++) { x[0] = tss_t_between(-9.0, 9.0); TSS_CHECK(tss_port(x, 3, y2, 9) == 9); }
    TSS_CHECK(tss_port(x, 0, y2, 4) == -1 && tss_port(NULL, 4, y2, 4) == -1);

    printf("tesseract: V E F C = %d %d %d %d, %d rotations keep 32 edges and put %d projected faces on circles (worst defect %.1e), isoclinic turns exact on 600 vectors, %d slices with volume within %.1e of quadrature PASS\n",
           counts[0], counts[1], counts[2], counts[3], rotations, faces_seen, worst_circle, slices, worst_volume);
    return 0;
}
