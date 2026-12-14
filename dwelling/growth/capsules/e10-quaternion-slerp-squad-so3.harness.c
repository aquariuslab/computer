#include <stdio.h>

#define QSS_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)
#define QSS_T_PI 3.14159265358979323846

static uint64_t qss_t_state = 0x9E3779B97F4A7C15u;
static double qss_t_unit(void) /* uniform in [-1, 1) */
{
    qss_t_state ^= qss_t_state << 13; qss_t_state ^= qss_t_state >> 7; qss_t_state ^= qss_t_state << 17;
    return (double)(int64_t)(qss_t_state >> 11) / 4503599627370496.0 - 1.0;
}
/* a rotation vector with a random axis and an angle in [lo, hi] */
static void qss_t_rotvec(double lo, double hi, double v[3])
{
    double n;
    do { v[0] = qss_t_unit(); v[1] = qss_t_unit(); v[2] = qss_t_unit(); n = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); } while (n < 0.1 || n > 1.0);
    double a = lo + (hi - lo) * 0.5 * (qss_t_unit() + 1.0);
    v[0] *= a / n; v[1] *= a / n; v[2] *= a / n;
}
/* Oracle: Rodrigues' formula R = I + sin(th) K + (1 - cos(th)) K^2, with no quaternion in it. */
static void qss_t_rodrigues(const double v[3], double r[9])
{
    double th = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    double x = v[0] / th, y = v[1] / th, z = v[2] / th, s = sin(th), c = 1.0 - cos(th);
    r[0] = 1.0 - c * (y * y + z * z); r[1] = -s * z + c * x * y; r[2] = s * y + c * x * z;
    r[3] = s * z + c * x * y; r[4] = 1.0 - c * (x * x + z * z); r[5] = -s * x + c * y * z;
    r[6] = -s * y + c * x * z; r[7] = s * x + c * y * z; r[8] = 1.0 - c * (x * x + y * y);
}
static double qss_t_maxdiff9(const double a[9], const double b[9])
{
    double m = 0.0;
    for (int i = 0; i < 9; i++) if (fabs(a[i] - b[i]) > m) m = fabs(a[i] - b[i]);
    return m;
}
/* the arc of S^3 from a to b as given: no hemisphere choice */
static qss_quat qss_t_raw_arc(qss_quat a, qss_quat b, double t)
{
    double c = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z, th = acos(c), sa = sin((1.0 - t) * th) / sin(th), sb = sin(t * th) / sin(th);
    qss_quat q = { sa * a.w + sb * b.w, sa * a.x + sb * b.x, sa * a.y + sb * b.y, sa * a.z + sb * b.z };
    return q;
}

int main(void)
{
    double v[3], w[3], back[3], ra[9], rb[9], rc[9], prod[9];
    double e_norm = 0.0, e_log = 0.0, e_arc = 0.0, e_mat = 0.0, e_knot = 0.0;
    int arcs = 0, knots = 0;

    QSS_CHECK(qss_selfcheck() == 0);

    for (int t = 0; t < 2000; t++) {
        /* exp lands on the unit sphere; log is its inverse below a half turn */
        qss_t_rotvec(1e-9, 3.1, v);
        qss_quat a = qss_exp(v);
        double dn = fabs(sqrt(a.w * a.w + a.x * a.x + a.y * a.y + a.z * a.z) - 1.0);
        if (dn > e_norm) e_norm = dn;
        qss_log(a, back);
        double dl = fabs(back[0] - v[0]) + fabs(back[1] - v[1]) + fabs(back[2] - v[2]);
        if (dl > e_log) e_log = dl;
        qss_quat again = qss_exp(back);
        QSS_CHECK(fabs(again.w - a.w) + fabs(again.x - a.x) + fabs(again.y - a.y) + fabs(again.z - a.z) < 1e-12);

        /* the matrix is the rotation Rodrigues' formula gives: orthogonal, determinant +1 */
        qss_to_matrix(a, ra);
        qss_t_rodrigues(v, rb);
        double dm = qss_t_maxdiff9(ra, rb);
        if (dm > e_mat) e_mat = dm;
        for (int i = 0; i < 3; i++)
            for (int j = 0; j < 3; j++) {
                double s = ra[3 * i] * ra[3 * j] + ra[3 * i + 1] * ra[3 * j + 1] + ra[3 * i + 2] * ra[3 * j + 2];
                QSS_CHECK(fabs(s - (i == j ? 1.0 : 0.0)) < 1e-12);
            }
        double det = ra[0] * (ra[4] * ra[8] - ra[5] * ra[7]) - ra[1] * (ra[3] * ra[8] - ra[5] * ra[6]) + ra[2] * (ra[3] * ra[7] - ra[4] * ra[6]);
        QSS_CHECK(fabs(det - 1.0) < 1e-12);

        /* q and -q are one rotation (the invariant shared with the SU(2) polarization operator) */
        qss_quat minus = { -a.w, -a.x, -a.y, -a.z };
        qss_to_matrix(minus, rc);
        QSS_CHECK(qss_t_maxdiff9(ra, rc) == 0.0 && qss_angle(a, minus) < 1e-12);

        /* the product of quaternions is the product of matrices */
        qss_t_rotvec(0.0, 3.1, w);
        qss_quat b = qss_exp(w);
        qss_to_matrix(b, rb);
        qss_to_matrix(qss_mul(a, b), rc);
        for (int i = 0; i < 3; i++)
            for (int j = 0; j < 3; j++) prod[3 * i + j] = ra[3 * i] * rb[j] + ra[3 * i + 1] * rb[3 + j] + ra[3 * i + 2] * rb[6 + j];
        QSS_CHECK(qss_t_maxdiff9(prod, rc) < 1e-12);

        /* SLERP: constant angular velocity along the shorter arc, from a to b */
        double full = qss_angle(a, b), u = 0.5 * (qss_t_unit() + 1.0);
        if (full < 3.1) {
            qss_quat g = qss_slerp(a, b, u), prev = a;
            double da = fabs(qss_angle(a, g) - u * full) + fabs(qss_angle(g, b) - (1.0 - u) * full);
            if (da > e_arc) e_arc = da;
            QSS_CHECK(qss_angle(qss_slerp(a, minus, u), a) < 1e-12);
            QSS_CHECK(qss_angle(qss_slerp(a, b, 0.0), a) < 1e-12 && qss_angle(qss_slerp(a, b, 1.0), b) < 1e-12);
            for (int k = 1; k <= 8; k++) {
                qss_quat cur = qss_slerp(a, b, k / 8.0);
                QSS_CHECK(fabs(qss_angle(prev, cur) - full / 8.0) < 1e-9);
                prev = cur;
            }
            /* b and -b name one rotation, so the arc to either is the same arc */
            qss_quat nb = { -b.w, -b.x, -b.y, -b.z };
            QSS_CHECK(qss_angle(qss_slerp(a, nb, u), g) < 1e-12);
            arcs++;
        }
    }
    QSS_CHECK(e_norm < 1e-12 && e_log < 1e-10 && e_mat < 1e-12 && e_arc < 1e-9);

    /* SQUAD: meets its keys, and its angular velocity is the same from both sides of a key,
     * equal to (rv(q2^-1 q3) - rv(q2^-1 q1)) / 2 in the body frame. */
    for (int t = 0; t < 200; t++) {
        qss_quat q[5];
        const double h = 1e-6;
        double wl[3], wr[3], f[3], g[3];
        qss_t_rotvec(0.0, 3.0, v);
        q[0] = qss_exp(v);
        for (int i = 1; i < 5; i++) { qss_t_rotvec(0.2, 1.2, v); q[i] = qss_mul(q[i - 1], qss_exp(v)); }
        if (t & 1) { q[2].w = -q[2].w; q[2].x = -q[2].x; q[2].y = -q[2].y; q[2].z = -q[2].z; }
        QSS_CHECK(qss_angle(qss_squad(q[0], q[1], q[2], q[3], 0.0), q[1]) < 1e-12);
        QSS_CHECK(qss_angle(qss_squad(q[0], q[1], q[2], q[3], 1.0), q[2]) < 1e-12);
        qss_quat a0 = qss_squad(q[0], q[1], q[2], q[3], 1.0 - h), a1 = qss_squad(q[0], q[1], q[2], q[3], 1.0);
        qss_quat b0 = qss_squad(q[1], q[2], q[3], q[4], 0.0), b1 = qss_squad(q[1], q[2], q[3], q[4], h);
        qss_quat ia = { a0.w, -a0.x, -a0.y, -a0.z }, ib = { b0.w, -b0.x, -b0.y, -b0.z }, i2 = { q[2].w, -q[2].x, -q[2].y, -q[2].z };
        qss_log(qss_mul(ia, a1), wl);
        qss_log(qss_mul(ib, b1), wr);
        qss_log(qss_mul(i2, q[3]), f);
        qss_log(qss_mul(i2, q[1]), g);
        double jump = 0.0, off = 0.0;
        for (int i = 0; i < 3; i++) {
            jump += fabs(wl[i] / h - wr[i] / h);
            off += fabs(wr[i] / h - 0.5 * (f[i] - g[i]));
        }
        if (jump > e_knot) e_knot = jump;
        QSS_CHECK(jump < 1e-4 && off < 1e-4);
        knots++;
    }
    /* equally spaced keys on one geodesic: SQUAD is SLERP */
    qss_t_rotvec(0.3, 0.9, v);
    qss_t_rotvec(0.0, 3.0, w);
    qss_quat base = qss_exp(w), step = qss_exp(v), k0 = base, k1 = qss_mul(k0, step), k2 = qss_mul(k1, step), k3 = qss_mul(k2, step);
    for (int k = 0; k <= 10; k++) QSS_CHECK(qss_angle(qss_squad(k0, k1, k2, k3, k / 10.0), qss_slerp(k1, k2, k / 10.0)) < 1e-12);

    /* negative_control: without the hemisphere choice the arc to -b goes the long way round:
     * 2 pi - angle instead of angle. qss_slerp takes the short one. */
    v[0] = 0.6; v[1] = -0.3; v[2] = 0.74;
    qss_quat a = qss_exp(w), b = qss_mul(a, qss_exp(v)), nb = { -b.w, -b.x, -b.y, -b.z };
    double theta = qss_angle(a, b), long_way = 0.0, short_way = 0.0;
    for (int k = 0; k < 256; k++) {
        long_way += qss_angle(qss_t_raw_arc(a, nb, k / 256.0), qss_t_raw_arc(a, nb, (k + 1) / 256.0));
        short_way += qss_angle(qss_slerp(a, nb, k / 256.0), qss_slerp(a, nb, (k + 1) / 256.0));
    }
    QSS_CHECK(fabs(long_way - (2.0 * QSS_T_PI - theta)) < 1e-9 && fabs(short_way - theta) < 1e-9 && long_way > short_way + 1.0);
    /* negative_control: a zero or non-finite quaternion is not a rotation; it reads as the identity */
    qss_quat bad = { 0.0, 0.0, 0.0, 0.0 }, nan_q = { NAN, 1.0, 0.0, 0.0 };
    QSS_CHECK(qss_normalize(bad).w == 1.0 && qss_normalize(nan_q).w == 1.0 && qss_normalize(nan_q).x == 0.0);

    double x[32], y1[QSS_PORT_K], y2[QSS_PORT_K];
    for (int trial = 0; trial < 50; trial++) {
        for (int i = 0; i < 32; i++) x[i] = qss_t_unit();
        QSS_CHECK(qss_port(x, 32, y1, QSS_PORT_K) == QSS_PORT_K && qss_port(x, 32, y2, QSS_PORT_K) == QSS_PORT_K);
        for (int i = 0; i < QSS_PORT_K; i++) QSS_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
        QSS_CHECK(y1[0] * y1[0] + y1[1] * y1[1] + y1[2] * y1[2] + y1[3] * y1[3] == y1[4] * y1[5]);
        QSS_CHECK(fabs(y1[8] * y1[8] + y1[9] * y1[9] + y1[10] * y1[10] + y1[11] * y1[11] - 1.0) < 1e-5);
    }
    QSS_CHECK(qss_port(x, 1, y1, 3) == 3 && qss_port(x, 0, y1, 3) == -1 && qss_port(NULL, 4, y1, 3) == -1);

    printf("quaternion: 2000 rotations (norm err %.1e, log err %.1e, Rodrigues err %.1e), %d arcs at constant speed (err %.1e), %d SQUAD keys C1 (jump %.1e), long way %.6f vs short %.6f PASS\n",
           e_norm, e_log, e_mat, arcs, e_arc, knots, e_knot, long_way, short_way);
    return 0;
}
