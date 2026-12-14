/* c87-tesseract-stereographic-slicing: the 4-cube turned, projected and cut.
 *
 * The tesseract [-1, 1]^4 has 16 vertices, 32 edges, 24 square faces and 8 cubic cells, and
 * 16 - 32 + 24 - 8 = 0. A rotation of 4-space turns two orthogonal planes at once; when the two
 * angles are equal it is isoclinic and every vector turns through that same angle. Stereographic
 * projection from a pole of the circumscribed 3-sphere sends circles to circles, so the four
 * corners of every square face land on one circle. A hyperplane n . x = c cuts the tesseract in
 * the convex polytope spanned by its crossings of the edges, and the 3-volume of that cut has a
 * closed form: the unit-cube section formula |a| / ((k-1)! prod a_i) * sum (-1)^|v| (b - a.v)_+^(k-1). */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define TSS_PI 3.14159265358979323846
#define TSS_PORT_K 12

/* Vertex i: bit k of i set means coordinate k is +1. */
void tss_vertex(int i, double v[4])
{
    for (int k = 0; k < 4; k++) v[k] = ((i >> k) & 1) ? 1.0 : -1.0;
}

/* The 32 edges: vertex pairs that differ in one coordinate. */
int tss_edges(int e[32][2])
{
    int n = 0;
    for (int i = 0; i < 16; i++)
        for (int k = 0; k < 4; k++)
            if (!((i >> k) & 1)) { e[n][0] = i; e[n][1] = i | (1 << k); n++; }
    return n;
}

/* The 24 square faces, corners in cyclic order. */
int tss_faces(int f[24][4])
{
    int n = 0;
    for (int a = 0; a < 4; a++)
        for (int b = a + 1; b < 4; b++)
            for (int i = 0; i < 16; i++) {
                if (((i >> a) & 1) || ((i >> b) & 1)) continue;
                f[n][0] = i; f[n][1] = i | (1 << a); f[n][2] = i | (1 << a) | (1 << b); f[n][3] = i | (1 << b);
                n++;
            }
    return n;
}

/* counts = { V, E, F, C }; returns V - E + F - C. */
int tss_euler(int counts[4])
{
    int e[32][2], f[24][4];
    counts[0] = 16; counts[1] = tss_edges(e); counts[2] = tss_faces(f); counts[3] = 0;
    for (int k = 0; k < 4; k++)
        for (int s = 0; s < 2; s++) {
            int corners = 0;
            for (int i = 0; i < 16; i++) corners += ((i >> k) & 1) == s;
            counts[3] += corners == 8;
        }
    return counts[0] - counts[1] + counts[2] - counts[3];
}

/* Rotation by alpha in one coordinate plane and by beta in the plane orthogonal to it.
 * pairing 0: (x y | z w), 1: (x z | y w), 2: (x w | y z). Row-major 4 x 4. */
int tss_double_rotation(int pairing, double alpha, double beta, double m[16])
{
    static const int tss_planes[3][4] = { { 0, 1, 2, 3 }, { 0, 2, 1, 3 }, { 0, 3, 1, 2 } };
    if (pairing < 0 || pairing > 2 || !m) return -1;
    const int *p = tss_planes[pairing];
    memset(m, 0, 16 * sizeof(double));
    m[4 * p[0] + p[0]] = cos(alpha); m[4 * p[0] + p[1]] = -sin(alpha);
    m[4 * p[1] + p[0]] = sin(alpha); m[4 * p[1] + p[1]] = cos(alpha);
    m[4 * p[2] + p[2]] = cos(beta); m[4 * p[2] + p[3]] = -sin(beta);
    m[4 * p[3] + p[2]] = sin(beta); m[4 * p[3] + p[3]] = cos(beta);
    return 0;
}

/* out = a b. out is distinct from a and b. */
void tss_mul(const double a[16], const double b[16], double out[16])
{
    for (int r = 0; r < 4; r++)
        for (int c = 0; c < 4; c++) {
            double s = 0.0;
            for (int k = 0; k < 4; k++) s += a[4 * r + k] * b[4 * k + c];
            out[4 * r + c] = s;
        }
}

void tss_apply(const double m[16], const double v[4], double out[4])
{
    for (int r = 0; r < 4; r++) out[r] = m[4 * r] * v[0] + m[4 * r + 1] * v[1] + m[4 * r + 2] * v[2] + m[4 * r + 3] * v[3];
}

/* From the pole (0, 0, 0, radius) onto the hyperplane w = 0. -1 at the pole. */
int tss_stereographic(const double p[4], double radius, double out[3])
{
    double d = radius - p[3];
    if (!(radius > 0.0) || d < 1e-9 * radius) return -1;
    for (int k = 0; k < 3; k++) out[k] = radius * p[k] / d;
    return 0;
}

/* How far the fourth point is from the circle through the first three (off its plane plus off
 * its radius), relative to 1 + radius. 0 for four points on one circle. */
double tss_circle_defect(const double q[4][3])
{
    double a[3], b[3], d[3], n[3], u[3], o[3], aa = 0.0, bb = 0.0, nn = 0.0, r = 0.0, lift = 0.0, reach = 0.0;
    for (int k = 0; k < 3; k++) { a[k] = q[0][k] - q[2][k]; b[k] = q[1][k] - q[2][k]; d[k] = q[3][k] - q[2][k]; aa += a[k] * a[k]; bb += b[k] * b[k]; }
    n[0] = a[1] * b[2] - a[2] * b[1]; n[1] = a[2] * b[0] - a[0] * b[2]; n[2] = a[0] * b[1] - a[1] * b[0];
    for (int k = 0; k < 3; k++) { u[k] = aa * b[k] - bb * a[k]; nn += n[k] * n[k]; lift += d[k] * n[k]; }
    if (nn == 0.0) return 1e300;
    o[0] = (u[1] * n[2] - u[2] * n[1]) / (2.0 * nn); o[1] = (u[2] * n[0] - u[0] * n[2]) / (2.0 * nn); o[2] = (u[0] * n[1] - u[1] * n[0]) / (2.0 * nn);
    for (int k = 0; k < 3; k++) { r += (a[k] - o[k]) * (a[k] - o[k]); reach += (d[k] - o[k]) * (d[k] - o[k]); }
    r = sqrt(r);
    return (fabs(lift) / sqrt(nn) + fabs(sqrt(reach) - r)) / (1.0 + r);
}

/* The points where the hyperplane n . x = c meets the edges, each once: the count; the first
 * `cap` of them go to pts. */
int tss_slice(const double n[4], double c, double pts[][4], int cap)
{
    int e[32][2], count = 0;
    unsigned on = 0;
    double v[16][4], f[16];
    if (!n || (!pts && cap > 0)) return -1;
    for (int i = 0; i < 16; i++) {
        tss_vertex(i, v[i]);
        f[i] = n[0] * v[i][0] + n[1] * v[i][1] + n[2] * v[i][2] + n[3] * v[i][3] - c;
        if (f[i] == 0.0) on |= 1u << i;
    }
    tss_edges(e);
    for (int k = 0; k < 32; k++) {
        double fa = f[e[k][0]], fb = f[e[k][1]];
        if (!((fa < 0.0 && fb > 0.0) || (fa > 0.0 && fb < 0.0))) continue;
        if (count < cap) for (int j = 0; j < 4; j++) pts[count][j] = v[e[k][0]][j] + fa / (fa - fb) * (v[e[k][1]][j] - v[e[k][0]][j]);
        count++;
    }
    for (int i = 0; i < 16; i++) {
        if (!((on >> i) & 1u)) continue;
        if (count < cap) memcpy(pts[count], v[i], sizeof(v[i]));
        count++;
    }
    return count;
}

/* The 3-volume of the slice { x in [-1, 1]^4 : n . x = c }, n not zero. */
double tss_slice_volume(const double n[4], double c)
{
    double a[4], norm2 = 0.0, prod = 1.0, b = c, sum = 0.0, fact = 1.0;
    int k = 0;
    for (int i = 0; i < 4; i++) {
        norm2 += n[i] * n[i];
        if (n[i] != 0.0) { a[k] = 2.0 * fabs(n[i]); prod *= a[k]; b += fabs(n[i]); k++; }
    }
    if (k == 0) return 0.0;
    for (int j = 2; j < k; j++) fact *= j;
    for (int mask = 0; mask < (1 << k); mask++) {
        double t = b, term = 1.0;
        int odd = 0;
        for (int i = 0; i < k; i++) if ((mask >> i) & 1) { t -= a[i]; odd ^= 1; }
        if (!(t > 0.0)) continue;
        for (int j = 1; j < k; j++) term *= t;
        sum += odd ? -term : term;
    }
    return 8.0 * 2.0 * sqrt(norm2) * sum / (fact * prod);
}

/* Counts what holds after turning the tesseract by m: edges of length 2, faces whose projected
 * corners are concyclic, and (for an isoclinic m of angle alpha) vertices turned through alpha. */
static void tss_census(const double m[16], double alpha, int out[3])
{
    int e[32][2], f[24][4];
    double v[16][4], w[16][4];
    out[0] = out[1] = out[2] = 0;
    for (int i = 0; i < 16; i++) {
        double dot = 0.0;
        tss_vertex(i, v[i]);
        tss_apply(m, v[i], w[i]);
        for (int k = 0; k < 4; k++) dot += v[i][k] * w[i][k];
        out[2] += fabs(dot / 4.0 - cos(alpha)) < 1e-12;
    }
    tss_edges(e);
    for (int k = 0; k < 32; k++) {
        double len2 = 0.0;
        for (int j = 0; j < 4; j++) len2 += (w[e[k][0]][j] - w[e[k][1]][j]) * (w[e[k][0]][j] - w[e[k][1]][j]);
        out[0] += fabs(sqrt(len2) - 2.0) < 1e-12;
    }
    tss_faces(f);
    for (int k = 0; k < 24; k++) {
        double q[4][3];
        int ok = 1;
        for (int j = 0; j < 4; j++) ok &= tss_stereographic(w[f[k][j]], 2.0, q[j]) == 0;
        out[1] += ok && tss_circle_defect(q) < 1e-9;
    }
}

int tss_selfcheck(void)
{
    static const double tss_diag[4] = { 1.0, 1.0, 1.0, 1.0 }, tss_axis[4] = { 0.0, 0.0, 1.0, 0.0 };
    static const double tss_cuts[5] = { 3.0, 1.0, 0.0, -1.0, -3.0 };
    static const int tss_want[5] = { 4, 12, 6, 12, 4 };
    int counts[4], census[3];
    double m[16], pts[16][4];
    if (tss_euler(counts) != 0 || counts[0] != 16 || counts[1] != 32 || counts[2] != 24 || counts[3] != 8) return 1;
    if (tss_double_rotation(1, 0.7, 0.7, m) != 0 || tss_double_rotation(3, 0.1, 0.2, m) != -1) return 2;
    tss_census(m, 0.7, census);
    if (census[0] != 32 || census[1] != 24 || census[2] != 16) return 3;
    tss_double_rotation(0, 0.4, 1.3, m);
    tss_census(m, 0.4, census);
    if (census[0] != 32 || census[1] != 24 || census[2] == 16) return 4;
    for (int k = 0; k < 5; k++) if (tss_slice(tss_diag, tss_cuts[k], pts, 16) != tss_want[k]) return 5;
    if (tss_slice(tss_axis, 0.25, pts, 16) != 8 || fabs(pts[0][2] - 0.25) > 1e-15) return 6;
    if (fabs(tss_slice_volume(tss_diag, 0.0) - 32.0 / 3.0) > 1e-12 || fabs(tss_slice_volume(tss_diag, 3.0) - 1.0 / 3.0) > 1e-12) return 7;
    if (fabs(tss_slice_volume(tss_axis, 0.25) - 8.0) > 1e-12 || tss_slice_volume(tss_diag, 4.5) != 0.0) return 8;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, picks a pairing, two angles in 256ths of a turn and
 * a diagonal cut on a grid that misses every vertex. y = { V, E, F, C, edges still of length 2,
 * faces still concyclic, vertices turned through alpha by the isoclinic turn, slice points,
 * 1536 x slice volume, pairing, alpha index, beta index }. */
int tss_port(const double *x, int n, double *y, int m)
{
    static const double tss_diag[4] = { 1.0, 1.0, 1.0, 1.0 };
    uint64_t s = 0xE7037ED1A0B428DBu;
    int counts[4], census[3], iso[3];
    double rot[16], out[TSS_PORT_K];
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 29;
    }
    int ia = (int)(s & 255u), ib = (int)((s >> 8) & 255u), pairing = (int)((s >> 16) % 3u);
    double alpha = 2.0 * TSS_PI * ia / 256.0, beta = 2.0 * TSS_PI * ib / 256.0;
    double cut = ((double)(2 * (int)((s >> 20) & 63u)) - 63.0) / 16.0;
    if (tss_euler(counts) != 0) return -2;
    tss_double_rotation(pairing, alpha, beta, rot);
    tss_census(rot, alpha, census);
    tss_double_rotation(pairing, alpha, alpha, rot);
    tss_census(rot, alpha, iso);
    int points = tss_slice(tss_diag, cut, NULL, 0);
    double volume = tss_slice_volume(tss_diag, cut);
    if (census[0] != 32 || census[1] != 24 || iso[2] != 16 || points != (fabs(cut) > 2.0 ? 4 : 12) || !(volume > 0.0)) return -2;
    for (int i = 0; i < 4; i++) out[i] = counts[i];
    out[4] = census[0]; out[5] = census[1]; out[6] = iso[2]; out[7] = points;
    out[8] = (double)llround(1536.0 * volume); out[9] = pairing; out[10] = ia; out[11] = ib;
    int k = m < TSS_PORT_K ? m : TSS_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
