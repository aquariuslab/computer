/* e10-quaternion-slerp-squad-so3: unit quaternions, the double cover of the rotation group.
 *
 * exp carries a rotation vector (axis times angle) onto the unit sphere S^3 and log brings it
 * back. A geodesic of SO(3) is a (a^-1 b)^t, so SLERP turns at constant angular velocity; q and
 * -q are one rotation, and the shorter of the two arcs is taken. SQUAD (Shoemake) is the
 * de Casteljau figure
 *     squad(t) = arc(arc(q1, q2, t), arc(s1, s2, t), 2t(1 - t)),
 *     s_i = q_i exp(-(log(q_i^-1 q_{i+1}) + log(q_i^-1 q_{i-1})) / 4),
 * whose angular velocity at a key is the same from both sides (C1). */

#include <stdint.h>
#include <math.h>

#define QSS_PORT_K 12

typedef struct { double w, x, y, z; } qss_quat;

static qss_quat qss_make(double w, double x, double y, double z) { qss_quat q = { w, x, y, z }; return q; }
static qss_quat qss_conj(qss_quat q) { return qss_make(q.w, -q.x, -q.y, -q.z); }
static qss_quat qss_neg(qss_quat q) { return qss_make(-q.w, -q.x, -q.y, -q.z); }
static double qss_dot(qss_quat a, qss_quat b) { return a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z; }

qss_quat qss_normalize(qss_quat q)
{
    double n = sqrt(qss_dot(q, q));
    if (!(n > 0.0) || !isfinite(n)) return qss_make(1.0, 0.0, 0.0, 0.0);
    return qss_make(q.w / n, q.x / n, q.y / n, q.z / n);
}

qss_quat qss_mul(qss_quat a, qss_quat b)
{
    return qss_make(a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
                    a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
                    a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
                    a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w);
}

qss_quat qss_exp(const double v[3])
{
    double th = sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    double k = th > 1e-8 ? sin(0.5 * th) / th : 0.5 - th * th / 48.0;
    return qss_normalize(qss_make(cos(0.5 * th), k * v[0], k * v[1], k * v[2]));
}

void qss_log(qss_quat q, double v[3])
{
    q = qss_normalize(q);
    if (q.w < 0.0) q = qss_neg(q);
    double s = sqrt(q.x * q.x + q.y * q.y + q.z * q.z);
    double k = s > 1e-12 ? 2.0 * atan2(s, q.w) / s : 2.0 / q.w;
    v[0] = k * q.x; v[1] = k * q.y; v[2] = k * q.z;
}

double qss_angle(qss_quat a, qss_quat b)
{
    qss_quat d = qss_mul(qss_conj(qss_normalize(a)), qss_normalize(b));
    return 2.0 * atan2(sqrt(d.x * d.x + d.y * d.y + d.z * d.z), fabs(d.w));
}

/* q^t along the great circle of S^3 through 1 and q: the half-angle scales, the axis stays. */
static qss_quat qss_pow(qss_quat q, double t)
{
    double s = sqrt(q.x * q.x + q.y * q.y + q.z * q.z);
    double h = atan2(s, q.w);
    double k = s > 1e-12 ? sin(t * h) / s : t;
    return qss_make(cos(t * h), k * q.x, k * q.y, k * q.z);
}

qss_quat qss_slerp(qss_quat a, qss_quat b, double t)
{
    a = qss_normalize(a);
    qss_quat d = qss_mul(qss_conj(a), qss_normalize(b));
    if (d.w < 0.0) d = qss_neg(d);
    return qss_normalize(qss_mul(a, qss_pow(d, t)));
}

/* The inner control point of SQUAD at key q with its two neighbours (all on one hemisphere). */
static qss_quat qss_control(qss_quat prev, qss_quat q, qss_quat next)
{
    qss_quat inv = qss_conj(q), dn = qss_mul(inv, next), dp = qss_mul(inv, prev);
    double sn = sqrt(dn.x * dn.x + dn.y * dn.y + dn.z * dn.z), sp = sqrt(dp.x * dp.x + dp.y * dp.y + dp.z * dp.z);
    double kn = sn > 1e-12 ? atan2(sn, dn.w) / sn : 1.0, kp = sp > 1e-12 ? atan2(sp, dp.w) / sp : 1.0;
    double u[3] = { -(kn * dn.x + kp * dp.x) / 4.0, -(kn * dn.y + kp * dp.y) / 4.0, -(kn * dn.z + kp * dp.z) / 4.0 };
    double h = sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
    double k = h > 1e-8 ? sin(h) / h : 1.0 - h * h / 6.0;
    return qss_mul(q, qss_make(cos(h), k * u[0], k * u[1], k * u[2]));
}

qss_quat qss_squad(qss_quat q0, qss_quat q1, qss_quat q2, qss_quat q3, double t)
{
    q1 = qss_normalize(q1);
    q0 = qss_normalize(q0); if (qss_dot(q1, q0) < 0.0) q0 = qss_neg(q0);
    q2 = qss_normalize(q2); if (qss_dot(q1, q2) < 0.0) q2 = qss_neg(q2);
    q3 = qss_normalize(q3); if (qss_dot(q2, q3) < 0.0) q3 = qss_neg(q3);
    qss_quat s1 = qss_control(q0, q1, q2), s2 = qss_control(q1, q2, q3);
    qss_quat p = qss_mul(q1, qss_pow(qss_mul(qss_conj(q1), q2), t));
    qss_quat s = qss_mul(s1, qss_pow(qss_mul(qss_conj(s1), s2), t));
    return qss_normalize(qss_mul(p, qss_pow(qss_mul(qss_conj(p), s), 2.0 * t * (1.0 - t))));
}

void qss_to_matrix(qss_quat q, double r[9])
{
    q = qss_normalize(q);
    double xx = q.x * q.x, yy = q.y * q.y, zz = q.z * q.z, xy = q.x * q.y, xz = q.x * q.z, yz = q.y * q.z;
    double wx = q.w * q.x, wy = q.w * q.y, wz = q.w * q.z;
    r[0] = 1.0 - 2.0 * (yy + zz); r[1] = 2.0 * (xy - wz); r[2] = 2.0 * (xz + wy);
    r[3] = 2.0 * (xy + wz); r[4] = 1.0 - 2.0 * (xx + zz); r[5] = 2.0 * (yz - wx);
    r[6] = 2.0 * (xz - wy); r[7] = 2.0 * (yz + wx); r[8] = 1.0 - 2.0 * (xx + yy);
}

int qss_selfcheck(void)
{
    const double va[3] = { 0.3, -0.4, 1.2 }, vb[3] = { -1.1, 0.7, 0.2 }, vc[3] = { 0.2, 0.9, -0.5 };
    qss_quat a = qss_exp(va), b = qss_exp(vb), c = qss_exp(vc), m, e;
    double back[3], r[9], full = qss_angle(a, b);
    if (fabs(qss_dot(a, a) - 1.0) > 1e-12) return 1;
    qss_log(a, back);
    if (fabs(back[0] - va[0]) + fabs(back[1] - va[1]) + fabs(back[2] - va[2]) > 1e-12) return 2;
    m = qss_slerp(a, b, 0.25);
    if (fabs(qss_angle(a, m) - 0.25 * full) > 1e-12 || fabs(qss_angle(m, b) - 0.75 * full) > 1e-12) return 3;
    if (qss_angle(qss_slerp(a, qss_neg(b), 0.25), m) > 1e-12) return 4;
    qss_to_matrix(m, r);
    double det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
    if (fabs(det - 1.0) > 1e-12 || fabs(r[0] * r[3] + r[1] * r[4] + r[2] * r[5]) > 1e-12) return 5;
    e = qss_squad(c, a, b, c, 0.0);
    if (qss_angle(e, a) > 1e-12 || qss_angle(qss_squad(c, a, b, c, 1.0), b) > 1e-12) return 6;
    if (qss_angle(qss_normalize(qss_make(0.0, 0.0, 0.0, 0.0)), qss_make(1.0, 0.0, 0.0, 0.0)) != 0.0) return 7;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, selects two integer quaternions p and q (never
 * orthogonal, q on p's hemisphere) and a step t = k/16. The Hamilton product is exact and its
 * norm is the product of the norms (Euler's four-square identity); p and q, normalised, are
 * joined by SLERP. y = { p q (4 integers), N(p), N(q), angle, t, slerp(p, q, t) (4) }, the
 * last six on a 1e-6 grid. */
int qss_port(const double *x, int n, double *y, int m)
{
    int64_t c[8], dot = 0, np = 0, nq = 0, nr = 0, r[4];
    uint64_t s = 0xA0761D6478BD642Fu;
    double out[QSS_PORT_K];
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xE7037ED1A0B428DBu;
        s ^= s >> 32;
    }
    for (int i = 0; i < 8; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        c[i] = (int64_t)((s >> 40) % 15u) - 7;
    }
    if (c[0] == 0 && c[1] == 0 && c[2] == 0 && c[3] == 0) c[0] = 1;
    if (c[4] == 0 && c[5] == 0 && c[6] == 0 && c[7] == 0) c[4] = 1;
    for (int i = 0; i < 4; i++) dot += c[i] * c[4 + i];
    if (dot == 0) { c[4] += c[0] >= 0 ? 8 : -8; c[5] += c[1] >= 0 ? 8 : -8; c[6] += c[2] >= 0 ? 8 : -8; c[7] += c[3] >= 0 ? 8 : -8; dot = 0; for (int i = 0; i < 4; i++) dot += c[i] * c[4 + i]; }
    if (dot < 0) for (int i = 4; i < 8; i++) c[i] = -c[i];
    r[0] = c[0] * c[4] - c[1] * c[5] - c[2] * c[6] - c[3] * c[7];
    r[1] = c[0] * c[5] + c[1] * c[4] + c[2] * c[7] - c[3] * c[6];
    r[2] = c[0] * c[6] - c[1] * c[7] + c[2] * c[4] + c[3] * c[5];
    r[3] = c[0] * c[7] + c[1] * c[6] - c[2] * c[5] + c[3] * c[4];
    for (int i = 0; i < 4; i++) { np += c[i] * c[i]; nq += c[4 + i] * c[4 + i]; nr += r[i] * r[i]; }
    if (nr != np * nq) return -2;
    s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
    double t = (double)((s >> 40) % 17u) / 16.0;
    qss_quat a = qss_normalize(qss_make((double)c[0], (double)c[1], (double)c[2], (double)c[3]));
    qss_quat b = qss_normalize(qss_make((double)c[4], (double)c[5], (double)c[6], (double)c[7]));
    qss_quat g = qss_slerp(a, b, t);
    double full = qss_angle(a, b);
    if (fabs(qss_dot(g, g) - 1.0) > 1e-12 || fabs(qss_angle(a, g) - t * full) > 1e-9) return -2;
    for (int i = 0; i < 4; i++) out[i] = (double)r[i];
    out[4] = (double)np; out[5] = (double)nq;
    out[6] = round(full * 1e6) / 1e6; out[7] = t;
    out[8] = round(g.w * 1e6) / 1e6; out[9] = round(g.x * 1e6) / 1e6;
    out[10] = round(g.y * 1e6) / 1e6; out[11] = round(g.z * 1e6) / 1e6;
    int k = m < QSS_PORT_K ? m : QSS_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
