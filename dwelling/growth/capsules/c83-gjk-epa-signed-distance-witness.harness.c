#include <stdio.h>

#define GJW_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t gjw_t_state = 0xDEADBEEFCAFEF00Du;
static double gjw_t_unit(void) /* uniform in [-1, 1) */
{
    gjw_t_state ^= gjw_t_state << 13; gjw_t_state ^= gjw_t_state >> 7; gjw_t_state ^= gjw_t_state << 17;
    return (double)(int64_t)(gjw_t_state >> 11) / 4503599627370496.0 - 1.0;
}
static int gjw_t_int(int n) { return (int)((gjw_t_unit() + 1.0) * 0.5 * n) % n; }
static double gjw_t_len(gjw_v3 v) { return sqrt(gjw_dot(v, v)); }

/* Oracle 1: squared distance from a point to a triangle, by Voronoi regions. */
static double gjw_t_pt_tri2(gjw_v3 p, gjw_v3 a, gjw_v3 b, gjw_v3 c)
{
    gjw_v3 ab = gjw_sub(b, a), ac = gjw_sub(c, a), ap = gjw_sub(p, a), bp = gjw_sub(p, b), cp = gjw_sub(p, c), q;
    double d1 = gjw_dot(ab, ap), d2 = gjw_dot(ac, ap), d3 = gjw_dot(ab, bp), d4 = gjw_dot(ac, bp), d5 = gjw_dot(ab, cp), d6 = gjw_dot(ac, cp);
    double vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d1 <= 0 && d2 <= 0) q = a;
    else if (d3 >= 0 && d4 <= d3) q = b;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) q = gjw_add(a, gjw_mul(ab, d1 / (d1 - d3)));
    else if (d6 >= 0 && d5 <= d6) q = c;
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) q = gjw_add(a, gjw_mul(ac, d2 / (d2 - d6)));
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) q = gjw_add(b, gjw_mul(gjw_sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
    else q = gjw_add(a, gjw_add(gjw_mul(ab, vb / (va + vb + vc)), gjw_mul(ac, vc / (va + vb + vc))));
    q = gjw_sub(p, q);
    return gjw_dot(q, q);
}
/* Oracle 1: squared distance between two segments. */
static double gjw_t_seg_seg2(gjw_v3 p1, gjw_v3 q1, gjw_v3 p2, gjw_v3 q2)
{
    gjw_v3 d1 = gjw_sub(q1, p1), d2 = gjw_sub(q2, p2), r = gjw_sub(p1, p2);
    double a = gjw_dot(d1, d1), e = gjw_dot(d2, d2), f = gjw_dot(d2, r), c = gjw_dot(d1, r), b = gjw_dot(d1, d2), den = a * e - b * b;
    double s = den > 0 ? (b * f - c * e) / den : 0.0, t;
    s = s < 0 ? 0 : (s > 1 ? 1 : s);
    t = (b * s + f) / e;
    if (t < 0) { t = 0; s = -c / a; } else if (t > 1) { t = 1; s = (b - c) / a; }
    s = s < 0 ? 0 : (s > 1 ? 1 : s);
    r = gjw_sub(gjw_add(p1, gjw_mul(d1, s)), gjw_add(p2, gjw_mul(d2, t)));
    return gjw_dot(r, r);
}
/* Oracle 1: the distance of two disjoint hulls is attained by a vertex and a face, or two edges.
 * Every triple and pair of input points is tried; those inside a hull are only farther. */
static double gjw_t_hull_distance(const gjw_v3 *a, int na, const gjw_v3 *b, int nb)
{
    double best = INFINITY, v;
    for (int side = 0; side < 2; side++) {
        const gjw_v3 *p = side ? b : a, *t = side ? a : b;
        int np = side ? nb : na, nt = side ? na : nb;
        for (int i = 0; i < np; i++) for (int j = 0; j < nt; j++) for (int k = j + 1; k < nt; k++) for (int l = k + 1; l < nt; l++) {
            v = gjw_t_pt_tri2(p[i], t[j], t[k], t[l]);
            if (v < best) best = v;
        }
    }
    for (int i = 0; i < na; i++) for (int j = i + 1; j < na; j++) for (int k = 0; k < nb; k++) for (int l = k + 1; l < nb; l++) {
        v = gjw_t_seg_seg2(a[i], a[j], b[k], b[l]);
        if (v < best) best = v;
    }
    return sqrt(best);
}
/* the slab between the hulls along n: min of B minus max of A (negative when they overlap along n) */
static double gjw_t_gap(const gjw_v3 *a, int na, const gjw_v3 *b, int nb, gjw_v3 n)
{
    double len = gjw_t_len(n), ma = -INFINITY, mb = INFINITY;
    if (len < 1e-9) return -INFINITY;
    for (int i = 0; i < na; i++) if (gjw_dot(a[i], n) / len > ma) ma = gjw_dot(a[i], n) / len;
    for (int i = 0; i < nb; i++) if (gjw_dot(b[i], n) / len < mb) mb = gjw_dot(b[i], n) / len;
    return mb - ma;
}
/* Oracle 2 (separating axes): the widest slab over the normals of every triple of A, every triple
 * of B and every edge pair. Positive: the hulls are apart. Otherwise minus it is the penetration
 * depth, because a facet of A - B is a facet of one hull or spanned by an edge of each. */
static double gjw_t_widest_slab(const gjw_v3 *a, int na, const gjw_v3 *b, int nb)
{
    double best = -INFINITY, g;
    for (int side = 0; side < 2; side++) {
        const gjw_v3 *p = side ? b : a;
        int n = side ? nb : na;
        for (int i = 0; i < n; i++) for (int j = i + 1; j < n; j++) for (int l = j + 1; l < n; l++) {
            gjw_v3 nn = gjw_cross(gjw_sub(p[j], p[i]), gjw_sub(p[l], p[i]));
            g = gjw_t_gap(a, na, b, nb, nn); if (g > best) best = g;
            g = gjw_t_gap(a, na, b, nb, gjw_mul(nn, -1.0)); if (g > best) best = g;
        }
    }
    for (int i = 0; i < na; i++) for (int j = i + 1; j < na; j++) for (int k = 0; k < nb; k++) for (int l = k + 1; l < nb; l++) {
        gjw_v3 nn = gjw_cross(gjw_sub(a[j], a[i]), gjw_sub(b[l], b[k]));
        g = gjw_t_gap(a, na, b, nb, nn); if (g > best) best = g;
        g = gjw_t_gap(a, na, b, nb, gjw_mul(nn, -1.0)); if (g > best) best = g;
    }
    return best;
}
static void gjw_t_rigid(double r[9], gjw_v3 *t)
{
    double q[4], n;
    do { for (int i = 0; i < 4; i++) q[i] = gjw_t_unit(); n = sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]); } while (n < 0.1 || n > 1.0);
    double w = q[0] / n, x = q[1] / n, y = q[2] / n, z = q[3] / n;
    r[0] = 1 - 2 * (y * y + z * z); r[1] = 2 * (x * y - w * z); r[2] = 2 * (x * z + w * y);
    r[3] = 2 * (x * y + w * z); r[4] = 1 - 2 * (x * x + z * z); r[5] = 2 * (y * z - w * x);
    r[6] = 2 * (x * z - w * y); r[7] = 2 * (y * z + w * x); r[8] = 1 - 2 * (x * x + y * y);
    *t = gjw_mk(5 * gjw_t_unit(), 5 * gjw_t_unit(), 5 * gjw_t_unit());
}
static gjw_v3 gjw_t_move(const double r[9], gjw_v3 t, gjw_v3 p)
{
    return gjw_mk(r[0] * p.x + r[1] * p.y + r[2] * p.z + t.x, r[3] * p.x + r[4] * p.y + r[5] * p.z + t.y, r[6] * p.x + r[7] * p.y + r[8] * p.z + t.z);
}
/* how far a point is from the surface patches of a hull: 0 for a boundary point */
static double gjw_t_off_hull(gjw_v3 p, const gjw_v3 *h, int n)
{
    double best = INFINITY, v;
    for (int j = 0; j < n; j++) for (int k = j + 1; k < n; k++) for (int l = k + 1; l < n; l++) {
        v = gjw_t_pt_tri2(p, h[j], h[k], h[l]);
        if (v < best) best = v;
    }
    return sqrt(best);
}
/* a result checked against the two hulls alone; 0 when it certifies itself */
static int gjw_t_certified(const gjw_v3 *a, int na, const gjw_v3 *b, int nb, const gjw_result *r, double tol)
{
    if (fabs(gjw_t_len(r->normal) - 1.0) > 1e-9) return 1;
    if (r->status == 0) {
        gjw_v3 d = gjw_sub(r->pb, r->pa);
        if (fabs(gjw_t_len(d) - r->distance) > tol || gjw_t_len(gjw_sub(d, gjw_mul(r->normal, r->distance))) > tol) return 2;
        if (fabs(gjw_t_gap(a, na, b, nb, r->normal) - r->distance) > tol) return 3; /* a slab that wide lies between them */
    } else {
        if (gjw_t_len(gjw_sub(gjw_sub(r->pa, r->pb), gjw_mul(r->normal, r->depth))) > tol) return 4;
        if (fabs(gjw_t_gap(a, na, b, nb, r->normal) + r->depth) > tol) return 5; /* the overlap along the normal is the depth */
    }
    return 0;
}

int main(void)
{
    static gjw_v3 a[64], b[64], moved[64];
    gjw_result r, s;
    double c0[3] = { 0, 0, 0 }, one[3] = { 1, 1, 1 }, c[3], h1[3], h2[3], rot[9];
    double e_box = 0.0, e_dist = 0.0, e_depth = 0.0;
    int boxes = 0, apart = 0, overlapping = 0, touching = 0, big = 0, certified = 0;
    gjw_v3 tr;

    GJW_CHECK(gjw_selfcheck() == 0);

    /* closed forms shared with the Cycle 80 operator: unit cubes at gaps 1, sqrt 2, sqrt 3; depth 0.5 */
    gjw_box(a, c0, one);
    c[0] = 3; c[1] = 0; c[2] = 0; gjw_box(b, c, one);
    GJW_CHECK(gjw_query(a, 8, b, 8, &r) == 0 && fabs(r.distance - 1.0) < 1e-12 && fabs(r.normal.x - 1.0) < 1e-12);
    c[1] = 3; gjw_box(b, c, one);
    GJW_CHECK(gjw_query(a, 8, b, 8, &r) == 0 && fabs(r.distance - sqrt(2.0)) < 1e-12 && fabs(r.normal.x - sqrt(0.5)) < 1e-12 && fabs(r.normal.z) < 1e-12);
    c[2] = 3; gjw_box(b, c, one);
    GJW_CHECK(gjw_query(a, 8, b, 8, &r) == 0 && fabs(r.distance - sqrt(3.0)) < 1e-12);
    GJW_CHECK(gjw_t_len(gjw_sub(r.pa, gjw_mk(1, 1, 1))) < 1e-12 && gjw_t_len(gjw_sub(r.pb, gjw_mk(2, 2, 2))) < 1e-12);
    c[0] = 1.5; c[1] = 0.2; c[2] = 0.1; gjw_box(b, c, one);
    GJW_CHECK(gjw_query(a, 8, b, 8, &r) == 1 && r.distance == 0.0 && fabs(r.depth - 0.5) < 1e-12 && fabs(r.normal.x - 1.0) < 1e-12);

    /* boxes carried by one rigid motion, against the closed form for boxes */
    for (int t = 0; t < 6000; t++) {
        double sep = 0.0, pen = INFINITY;
        for (int i = 0; i < 3; i++) {
            if (t % 3 == 0) { c[i] = gjw_t_int(15) - 7; h1[i] = 1 + gjw_t_int(3); h2[i] = 1 + gjw_t_int(3); }
            else { c[i] = 4 * gjw_t_unit(); h1[i] = 0.3 + 0.8 * (gjw_t_unit() + 1); h2[i] = 0.3 + 0.8 * (gjw_t_unit() + 1); }
            double gap = fabs(c[i]) - (h1[i] + h2[i]);
            if (gap > 0) sep += gap * gap;
            if (-gap < pen) pen = -gap;
        }
        gjw_box(a, c0, h1);
        gjw_box(b, c, h2);
        if (t % 2) { gjw_t_rigid(rot, &tr); for (int i = 0; i < 8; i++) { a[i] = gjw_t_move(rot, tr, a[i]); b[i] = gjw_t_move(rot, tr, b[i]); } }
        int st = gjw_query(a, 8, b, 8, &r);
        GJW_CHECK(st == (sep > 0 ? 0 : 1) && gjw_t_certified(a, 8, b, 8, &r, 1e-8) == 0);
        double err = sep > 0 ? fabs(r.distance - sqrt(sep)) : fabs(r.depth - pen);
        if (err > e_box) e_box = err;
        GJW_CHECK(err < 1e-9);
        /* the two bodies in the other order: same distance or depth, opposite normal when apart */
        GJW_CHECK(gjw_query(b, 8, a, 8, &s) == st && fabs(s.distance - r.distance) < 1e-9 && fabs(s.depth - r.depth) < 1e-9);
        if (st == 0) GJW_CHECK(gjw_t_len(gjw_add(s.normal, r.normal)) < 1e-7);
        else {
            /* moving B along the normal by the depth and a little more separates them by that little */
            for (int i = 0; i < 8; i++) moved[i] = gjw_add(b[i], gjw_mul(r.normal, r.depth + 1e-6));
            GJW_CHECK(gjw_query(a, 8, moved, 8, &s) == 0 && fabs(s.distance - 1e-6) < 1e-9);
            if (pen == 0.0) touching++;
        }
        boxes++;
    }

    /* seeded polytopes against the two exhaustive oracles; the larger ones have 13 to 20 points */
    for (int t = 0; t < 430; t++) {
        int large = t >= 400, na = large ? 13 + gjw_t_int(8) : 4 + gjw_t_int(9), nb = large ? 13 + gjw_t_int(8) : 4 + gjw_t_int(9);
        double sa = 0.4 + 0.8 * (gjw_t_unit() + 1), sb = 0.4 + 0.8 * (gjw_t_unit() + 1), off = 1.9 * (gjw_t_unit() + 1);
        gjw_v3 dir = gjw_mk(gjw_t_unit(), gjw_t_unit(), gjw_t_unit());
        dir = gjw_mul(dir, off / (gjw_t_len(dir) + 1e-9));
        for (int i = 0; i < na; i++) a[i] = gjw_mk(sa * gjw_t_unit(), sa * gjw_t_unit(), sa * gjw_t_unit());
        for (int i = 0; i < nb; i++) b[i] = gjw_add(gjw_mk(sb * gjw_t_unit(), sb * gjw_t_unit(), sb * gjw_t_unit()), dir);
        int st = gjw_query(a, na, b, nb, &r);
        double slab = gjw_t_widest_slab(a, na, b, nb);
        if (fabs(slab) < 1e-7) continue;
        GJW_CHECK(st == (slab > 0 ? 0 : 1) && gjw_t_certified(a, na, b, nb, &r, 1e-8) == 0);
        if (st == 0) {
            double err = fabs(r.distance - gjw_t_hull_distance(a, na, b, nb));
            if (err > e_dist) e_dist = err;
            GJW_CHECK(err < 1e-9 && fabs(gjw_signed_distance(a, na, b, nb) - r.distance) == 0.0);
            apart++;
        } else {
            double err = fabs(r.depth + slab);
            if (err > e_depth) e_depth = err;
            GJW_CHECK(err < 1e-8 && gjw_signed_distance(a, na, b, nb) == -r.depth);
            for (int i = 0; i < nb; i++) moved[i] = gjw_add(b[i], gjw_mul(r.normal, r.depth + 1e-6));
            GJW_CHECK(gjw_query(a, na, moved, nb, &s) == 0 && fabs(s.distance - 1e-6) < 1e-8);
            overlapping++;
        }
        big += large;
    }
    GJW_CHECK(apart > 100 && overlapping > 100 && big > 12);

    /* 8 to 24 points, and 64: each answer certifies itself against the hulls, both witnesses lie on
     * their hulls, and no sampled direction overlaps less than the reported depth */
    for (int t = 0; t < 160; t++) {
        int na = t < 150 ? 8 + gjw_t_int(17) : 64, nb = t < 150 ? 8 + gjw_t_int(17) : 64;
        double off = 2.2 * (gjw_t_unit() + 1);
        gjw_v3 dir = gjw_mk(gjw_t_unit(), gjw_t_unit(), gjw_t_unit());
        dir = gjw_mul(dir, off / (gjw_t_len(dir) + 1e-9));
        for (int i = 0; i < na; i++) a[i] = gjw_mk(gjw_t_unit(), 1.3 * gjw_t_unit(), 0.8 * gjw_t_unit());
        for (int i = 0; i < nb; i++) b[i] = gjw_add(gjw_mk(1.2 * gjw_t_unit(), gjw_t_unit(), gjw_t_unit()), dir);
        int st = gjw_query(a, na, b, nb, &r);
        GJW_CHECK(st >= 0 && gjw_t_certified(a, na, b, nb, &r, 1e-8) == 0);
        GJW_CHECK(gjw_t_off_hull(r.pa, a, na) < 1e-8 && gjw_t_off_hull(r.pb, b, nb) < 1e-8);
        for (int k = 0; k < 200 && st == 1; k++) {
            gjw_v3 d = gjw_mk(gjw_t_unit(), gjw_t_unit(), gjw_t_unit());
            GJW_CHECK(-gjw_t_gap(a, na, b, nb, d) >= r.depth - 1e-9);
        }
        certified++;
    }

    /* negative_control: touching and a gap of 1e-3 are told apart */
    gjw_box(a, c0, one);
    c[0] = 2; c[1] = 0.3; c[2] = -0.2; gjw_box(b, c, one);
    GJW_CHECK(gjw_query(a, 8, b, 8, &r) == 1 && r.depth < 1e-9 && r.distance == 0.0 && fabs(r.normal.x - 1.0) < 1e-9);
    c[0] = 2.001; gjw_box(b, c, one);
    GJW_CHECK(gjw_query(a, 8, b, 8, &r) == 0 && fabs(r.distance - 1e-3) < 1e-12);
    /* negative_control: an altered answer does not certify itself */
    s = r; s.distance += 1e-6;
    GJW_CHECK(gjw_t_certified(a, 8, b, 8, &r, 1e-8) == 0 && gjw_t_certified(a, 8, b, 8, &s, 1e-8) != 0);
    s = r; s.normal = gjw_mk(0.0, 1.0, 0.0);
    GJW_CHECK(gjw_t_certified(a, 8, b, 8, &s, 1e-8) != 0);
    /* negative_control: a NaN coordinate, an empty set, too many points or no result are refused */
    moved[0] = gjw_mk(NAN, 0.0, 0.0);
    GJW_CHECK(gjw_query(a, 8, moved, 1, &r) == -1 && r.status == -1 && isnan(gjw_signed_distance(moved, 1, a, 8)));
    GJW_CHECK(gjw_query(a, 0, b, 8, &r) == -1 && gjw_query(a, 8, b, 65, &r) == -1 && gjw_query(NULL, 8, b, 8, &r) == -1 && gjw_query(a, 8, b, 8, NULL) == -1);
    /* degenerate hulls: two points, and a point inside a square (a flat difference: depth 0) */
    moved[0] = gjw_mk(0, 0, 0); moved[1] = gjw_mk(3, 4, 0);
    GJW_CHECK(gjw_query(moved, 1, moved + 1, 1, &r) == 0 && fabs(r.distance - 5.0) < 1e-12 && fabs(r.normal.x - 0.6) < 1e-12);
    a[0] = gjw_mk(-1, -1, 0); a[1] = gjw_mk(1, -1, 0); a[2] = gjw_mk(1, 1, 0); a[3] = gjw_mk(-1, 1, 0);
    GJW_CHECK(gjw_query(a, 4, moved, 1, &r) == 1 && r.depth == 0.0 && fabs(gjw_t_len(r.normal) - 1.0) < 1e-12);

    double x[32], y1[GJW_PORT_K], y2[GJW_PORT_K];
    int port_apart = 0;
    for (int trial = 0; trial < 300; trial++) {
        for (int i = 0; i < 32; i++) x[i] = gjw_t_unit();
        GJW_CHECK(gjw_port(x, 32, y1, GJW_PORT_K) == GJW_PORT_K && gjw_port(x, 32, y2, GJW_PORT_K) == GJW_PORT_K);
        for (int i = 0; i < GJW_PORT_K; i++) GJW_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
        GJW_CHECK((y1[0] == 0.0 && y1[1] > 0.0 && y1[2] == 0.0) || (y1[0] == 1.0 && y1[1] == 0.0 && y1[2] >= 0.0));
        port_apart += y1[0] == 0.0;
    }
    GJW_CHECK(port_apart > 30 && port_apart < 270);
    GJW_CHECK(gjw_port(x, 3, y1, 2) == 2 && gjw_port(x, 0, y1, 2) == -1 && gjw_port(x, 3, NULL, 2) == -1);

    printf("gjk-epa: %d box pairs match the closed form (err %.1e, %d touching), %d polytope pairs apart (err %.1e) and %d overlapping (err %.1e) match the exhaustive oracles, %d more of up to 64 points certify themselves PASS\n",
           boxes, e_box, touching, apart, e_dist, overlapping, e_depth, certified);
    return 0;
}
