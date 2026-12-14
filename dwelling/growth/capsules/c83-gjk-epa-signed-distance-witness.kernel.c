/* c83-gjk-epa-signed-distance-witness: signed distance of two convex hulls, with witnesses.
 * A and B are apart exactly when the origin lies outside A - B. GJK walks a simplex of support
 * points of A - B toward the origin; its nearest point gives the distance and, by barycentric
 * weights, one point of A and one of B. When the origin is inside, EPA grows a polytope inside
 * A - B until its nearest face is a face of A - B: the penetration depth and its direction. */

#include <stdint.h>
#include <math.h>

#define GJW_MAX_PTS 64
#define GJW_MAX_IT 64
#define GJW_EPA_V 80
#define GJW_EPA_F 160
#define GJW_PORT_K 9

typedef struct { double x, y, z; } gjw_v3;
typedef struct { int status; double distance; double depth; gjw_v3 normal; gjw_v3 pa, pb; int iterations; } gjw_result;
typedef struct { gjw_v3 w, a, b; } gjw_sv; /* w = a - b */
typedef struct { int i[3]; gjw_v3 n; double d; } gjw_face;

static gjw_v3 gjw_mk(double x, double y, double z) { gjw_v3 v = { x, y, z }; return v; }
static gjw_v3 gjw_add(gjw_v3 a, gjw_v3 b) { return gjw_mk(a.x + b.x, a.y + b.y, a.z + b.z); }
static gjw_v3 gjw_sub(gjw_v3 a, gjw_v3 b) { return gjw_mk(a.x - b.x, a.y - b.y, a.z - b.z); }
static gjw_v3 gjw_mul(gjw_v3 a, double s) { return gjw_mk(a.x * s, a.y * s, a.z * s); }
static double gjw_dot(gjw_v3 a, gjw_v3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static gjw_v3 gjw_cross(gjw_v3 a, gjw_v3 b) { return gjw_mk(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }

static gjw_sv gjw_sup(const gjw_v3 *a, int na, const gjw_v3 *b, int nb, gjw_v3 d)
{
    gjw_sv s;
    int ia = 0, ib = 0;
    for (int i = 1; i < na; i++) if (gjw_dot(a[i], d) > gjw_dot(a[ia], d)) ia = i;
    for (int i = 1; i < nb; i++) if (gjw_dot(b[i], d) < gjw_dot(b[ib], d)) ib = i;
    s.a = a[ia]; s.b = b[ib]; s.w = gjw_sub(s.a, s.b);
    return s;
}

/* Nearest point to the origin on the hull of n <= 4 points: the best projection onto the affine
 * hull of a subset whose barycentric weights are all >= 0. Returns |q|^2. */
static double gjw_nearest(const gjw_sv *s, int n, double lam[4], gjw_v3 *q)
{
    double best = INFINITY;
    for (int mask = 1; mask < (1 << n); mask++) {
        int id[4] = { 0, 0, 0, 0 }, m = 0, ok = 1;
        double g[3][4] = { { 0 } }, l[4] = { 1, 0, 0, 0 }, big = 0.0;
        gjw_v3 e[3] = { { 0, 0, 0 } }, p = { 0, 0, 0 };
        for (int i = 0; i < n; i++) if ((mask >> i) & 1) id[m++] = i;
        int k = m - 1;
        for (int i = 0; i < k; i++) e[i] = gjw_sub(s[id[i + 1]].w, s[id[0]].w);
        for (int i = 0; i < k; i++) {
            for (int j = 0; j < k; j++) g[i][j] = gjw_dot(e[i], e[j]);
            g[i][k] = -gjw_dot(e[i], s[id[0]].w);
            if (g[i][i] > big) big = g[i][i];
        }
        for (int c = 0; c < k && ok; c++) {
            int piv = c;
            for (int r = c + 1; r < k; r++) if (fabs(g[r][c]) > fabs(g[piv][c])) piv = r;
            if (!(fabs(g[piv][c]) > 1e-13 * big)) { ok = 0; break; }
            for (int j = c; j <= k; j++) { double t = g[c][j]; g[c][j] = g[piv][j]; g[piv][j] = t; }
            for (int r = c + 1; r < k; r++) {
                double f = g[r][c] / g[c][c];
                for (int j = c; j <= k; j++) g[r][j] -= f * g[c][j];
            }
        }
        if (!ok) continue;
        for (int c = k - 1; c >= 0; c--) {
            double t = g[c][k];
            for (int j = c + 1; j < k; j++) t -= g[c][j] * l[j + 1];
            l[c + 1] = t / g[c][c];
            l[0] -= l[c + 1];
        }
        for (int i = 0; i < m; i++) { ok &= l[i] >= 0.0; p = gjw_add(p, gjw_mul(s[id[i]].w, l[i])); }
        if (!ok || !(gjw_dot(p, p) < best)) continue;
        best = gjw_dot(p, p);
        *q = p;
        for (int i = 0; i < 4; i++) lam[i] = 0.0;
        for (int i = 0; i < m; i++) lam[id[i]] = l[i];
    }
    return best;
}

static void gjw_witness(gjw_result *r, const gjw_sv *s, const double *lam, int n)
{
    r->pa = r->pb = gjw_mk(0, 0, 0);
    for (int i = 0; i < n; i++) {
        r->pa = gjw_add(r->pa, gjw_mul(s[i].a, lam[i]));
        r->pb = gjw_add(r->pb, gjw_mul(s[i].b, lam[i]));
    }
}

/* Grows a simplex holding the origin toward a tetrahedron; *flat: a direction of no extent. */
static int gjw_inflate(const gjw_v3 *a, int na, const gjw_v3 *b, int nb, gjw_sv *s, int ns, double thr, gjw_v3 *flat)
{
    while (ns < 4) {
        gjw_v3 d[3] = { { 1, 0, 0 }, { 0, 1, 0 }, { 0, 0, 1 } }, e = { 0, 0, 0 };
        int nd = 3, grown = 0;
        if (ns >= 2) e = gjw_sub(s[1].w, s[0].w);
        if (ns == 2) {
            double ex = fabs(e.x), ey = fabs(e.y), ez = fabs(e.z);
            gjw_v3 ax = (ex <= ey && ex <= ez) ? d[0] : (ey <= ez ? d[1] : d[2]);
            d[0] = gjw_cross(e, ax); d[1] = gjw_cross(e, d[0]); nd = 2;
        }
        if (ns == 3) { d[0] = gjw_cross(e, gjw_sub(s[2].w, s[0].w)); nd = 1; }
        for (int k = 0; k < 2 * nd && !grown; k++) {
            gjw_v3 dir = gjw_mul(d[k / 2], (k & 1) ? -1.0 : 1.0);
            gjw_sv c = gjw_sup(a, na, b, nb, dir);
            gjw_v3 r = gjw_sub(c.w, s[0].w);
            double len = sqrt(gjw_dot(dir, dir));
            double h = ns == 1 ? sqrt(gjw_dot(r, r)) : fabs(gjw_dot(dir, r)) / len;
            if (h > thr) { s[ns++] = c; grown = 1; }
            else if (len > 0.0) *flat = gjw_mul(dir, 1.0 / len);
        }
        if (!grown) break;
    }
    return ns;
}

static int gjw_mkface(gjw_face *f, const gjw_sv *p, int a, int b, int c, gjw_v3 in)
{
    gjw_v3 n = gjw_cross(gjw_sub(p[b].w, p[a].w), gjw_sub(p[c].w, p[a].w));
    double len = sqrt(gjw_dot(n, n));
    if (!(len > 0.0)) return 0;
    n = gjw_mul(n, 1.0 / len);
    if (gjw_dot(n, gjw_sub(p[a].w, in)) < 0.0) { int t = b; b = c; c = t; n = gjw_mul(n, -1.0); }
    f->i[0] = a; f->i[1] = b; f->i[2] = c; f->n = n; f->d = gjw_dot(n, p[a].w);
    return 1;
}

/* Hulls of two point sets, 1 <= na, nb <= 64. Returns out->status: 0 separate (normal =
 * (pb - pa) / distance), 1 overlap or touching (pa - pb = depth * normal), -1 bad argument. */
int gjw_query(const gjw_v3 *a, int na, const gjw_v3 *b, int nb, gjw_result *out)
{
    gjw_sv s[4], p[GJW_EPA_V];
    gjw_face f[GJW_EPA_F];
    double lam[4] = { 1, 0, 0, 0 }, d2 = 0.0, last = INFINITY, scale = 0.0;
    gjw_v3 q = { 0, 0, 0 }, in = { 0, 0, 0 }, flat = { 1, 0, 0 };
    int ns = 1, hit = 0, nv, nf = 0, it = 0;
    gjw_result none = { -1, 0.0, 0.0, q, q, q, 0 };
    if (!out) return -1;
    *out = none;
    if (!a || !b || na < 1 || nb < 1 || na > GJW_MAX_PTS || nb > GJW_MAX_PTS) return -1;
    for (int i = 0; i < na + nb; i++) {
        gjw_v3 v = i < na ? a[i] : b[i - na];
        double c = fabs(v.x) + fabs(v.y) + fabs(v.z);
        if (!isfinite(c)) return -1;
        if (c > scale) scale = c;
    }
    if (!(scale > 0.0)) scale = 1.0;
    const double tol = 1e-10 * scale, vtol = 1e-12 * scale;
    s[0] = gjw_sup(a, na, b, nb, flat);
    for (;; it++) {
        int m = 0;
        d2 = gjw_nearest(s, ns, lam, &q);
        for (int i = 0; i < ns; i++) if (lam[i] > 0.0) { s[m] = s[i]; lam[m] = lam[i]; m++; }
        ns = m;
        if (d2 <= tol * tol || ns == 4) { hit = 1; break; }
        if (it == GJW_MAX_IT || !(d2 < last)) break; /* the walk no longer descends */
        last = d2;
        gjw_sv c = gjw_sup(a, na, b, nb, gjw_mul(q, -1.0));
        if (d2 - gjw_dot(q, c.w) <= 1e-13 * d2) break; /* no support point is nearer */
        s[ns++] = c;
    }
    out->iterations = it;
    gjw_witness(out, s, lam, ns);
    if (!hit) {
        out->status = 0;
        out->distance = sqrt(d2);
        out->normal = gjw_mul(q, -1.0 / out->distance);
        return 0;
    }
    out->status = 1;
    nv = gjw_inflate(a, na, b, nb, s, ns, tol, &flat);
    if (nv < 4) { out->normal = flat; return 1; } /* A - B is flat */
    for (int i = 0; i < 4; i++) { p[i] = s[i]; in = gjw_add(in, gjw_mul(s[i].w, 0.25)); }
    for (int i = 0; i < 4; i++) nf += gjw_mkface(&f[nf], p, (i + 1) & 3, (i + 2) & 3, (i + 3) & 3, in);
    while (nf > 0) {
        int best = 0, ne = 0, e[3 * GJW_EPA_F][2];
        for (int i = 1; i < nf; i++) if (f[i].d < f[best].d) best = i;
        gjw_sv c = gjw_sup(a, na, b, nb, f[best].n);
        if (gjw_dot(f[best].n, c.w) - f[best].d <= tol || nv == GJW_EPA_V) {
            /* the foot of the origin lies in one triangle of this plane */
            double near2 = INFINITY;
            for (int i = 0; i < nf; i++) {
                gjw_sv t[3] = { p[f[i].i[0]], p[f[i].i[1]], p[f[i].i[2]] };
                if (fabs(f[i].d - f[best].d) > tol || gjw_dot(f[i].n, f[best].n) < 1.0 - 1e-9) continue;
                double t2 = gjw_nearest(t, 3, lam, &q);
                if (t2 < near2) { near2 = t2; gjw_witness(out, t, lam, 3); }
            }
            out->depth = f[best].d > 0.0 ? f[best].d : 0.0;
            out->normal = f[best].n;
            return 1;
        }
        p[nv] = c;
        for (int i = 0; i < nf;) { /* drop the faces c sees, keep their rim */
            if (!(gjw_dot(f[i].n, c.w) - f[i].d > vtol)) { i++; continue; }
            for (int k = 0; k < 3; k++) {
                int u = f[i].i[k], w = f[i].i[(k + 1) % 3], j = 0;
                for (; j < ne; j++) if ((e[j][0] == u && e[j][1] == w) || (e[j][0] == w && e[j][1] == u)) break;
                if (j < ne) { ne--; e[j][0] = e[ne][0]; e[j][1] = e[ne][1]; }
                else { e[ne][0] = u; e[ne][1] = w; ne++; }
            }
            f[i] = f[--nf];
        }
        for (int j = 0; j < ne && nf < GJW_EPA_F; j++) nf += gjw_mkface(&f[nf], p, e[j][0], e[j][1], nv, in);
        nv++;
    }
    out->normal = flat;
    return 1;
}

/* Distance when apart, minus the penetration depth when overlapping. */
double gjw_signed_distance(const gjw_v3 *a, int na, const gjw_v3 *b, int nb)
{
    gjw_result r;
    int st = gjw_query(a, na, b, nb, &r);
    return st < 0 ? NAN : (st == 0 ? r.distance : -r.depth);
}

static void gjw_box(gjw_v3 *o, const double *c, const double *h)
{
    for (int i = 0; i < 8; i++) o[i] = gjw_mk(c[0] + ((i & 1) ? h[0] : -h[0]), c[1] + ((i & 2) ? h[1] : -h[1]), c[2] + ((i & 4) ? h[2] : -h[2]));
}

int gjw_selfcheck(void)
{
    static const double c[6][4] = { { 0.0, 0.0, 0.0, -2.0 }, { 3.0, 0.0, 0.0, 1.0 }, { 3.0, 3.0, 0.0, 1.4142135623730951 },
                                    { 3.0, 3.0, 3.0, 1.7320508075688772 }, { 1.5, 0.2, 0.1, -0.5 }, { 2.0, 0.0, 0.0, 0.0 } };
    static const double one[3] = { 1.0, 1.0, 1.0 };
    gjw_v3 a[8], b[8];
    gjw_box(a, c[0], one);
    for (int i = 0; i < 6; i++) {
        gjw_box(b, c[i], one);
        if (!(fabs(gjw_signed_distance(a, 8, b, 8) - c[i][3]) <= 1e-9)) return i + 1;
    }
    if (!isnan(gjw_signed_distance(a, 0, b, 8)) || !isnan(gjw_signed_distance(a, 8, b, 65))) return 7;
    return 0;
}

/* Port: the excitation on a 2^-16 grid places an integer box B beside an integer box A, checked
 * against the closed form. y = { status, distance, depth, centre of B, summed half-widths }. */
int gjw_port(const double *x, int n, double *y, int m)
{
    static const double zero[3] = { 0.0, 0.0, 0.0 };
    gjw_v3 a[8], b[8];
    gjw_result r;
    double out[GJW_PORT_K], ha[3], hb[3], sep = 0.0, pen = INFINITY;
    uint64_t s = 0x8CB92BA72F3D8DD7u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0x9FB21C651E98DF25u;
        s ^= s >> 29;
    }
    for (int i = 0; i < 3; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        out[3 + i] = (double)((int)((s >> 40) % 15u) - 7);
        ha[i] = 1.0 + (double)((s >> 20) % 3u);
        hb[i] = 1.0 + (double)((s >> 30) % 3u);
        out[6 + i] = ha[i] + hb[i];
        double gap = fabs(out[3 + i]) - out[6 + i];
        if (gap > 0.0) sep += gap * gap;
        if (-gap < pen) pen = -gap;
    }
    gjw_box(a, zero, ha);
    gjw_box(b, out + 3, hb);
    if (gjw_query(a, 8, b, 8, &r) < 0) return -2;
    if (sep > 0.0 ? (r.status != 0 || fabs(r.distance - sqrt(sep)) > 1e-9) : (r.status != 1 || fabs(r.depth - pen) > 1e-9)) return -2;
    out[0] = r.status; out[1] = round(r.distance * 1e6) / 1e6; out[2] = round(r.depth * 1e6) / 1e6;
    int k = m < GJW_PORT_K ? m : GJW_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
