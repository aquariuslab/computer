/* c89-quaternion-cutaway-camera-geodesic: SO(3) SLERP/SQUAD camera & cutaway plane geodesics.
 *
 * Bridges e10-quaternion-slerp-squad-so3 (`qss_*`) into 3D optical camera trajectories and
 * homologation cutaway sectioning. Given four keyframe orientations on SO(3), qcg_sample_frame
 * evaluates the C^1 SQUAD orientation q(t), extracts its orthonormal camera basis (right, up, view),
 * places the camera at orbit radius r looking at the origin, and sweeps a unit cutaway section
 * plane normal n(t) with smooth Hermite offset d(t), verifying exact signed half-space clipping. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define QCG_PORT_K 8

typedef struct {
    qss_quat q;
    double basis[9];     /* columns: right, up, back (= -view); R^T R = I, det = +1 */
    double eye[3];       /* camera position = orbit_radius * back */
    double plane_n[3];   /* unit cutaway normal = R * ref_normal */
    double plane_d;      /* cutaway plane offset: visible iff dot(p, plane_n) <= plane_d */
} qcg_frame;

static double qcg_v3dot(const double a[3], const double b[3]) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

/* Samples a C^1 SQUAD inspection camera + cutaway plane at parameter t in [0, 1] between q1 and q2. */
int qcg_sample_frame(qss_quat q0, qss_quat q1, qss_quat q2, qss_quat q3, double t,
                     double orbit_radius, const double ref_normal[3], double d1, double d2, qcg_frame *out)
{
    if (!out || !ref_normal || !isfinite(t) || t < 0.0 || t > 1.0 || !isfinite(orbit_radius) || orbit_radius <= 0.0) return -1;
    if (!isfinite(d1) || !isfinite(d2)) return -1;
    double rn_len = sqrt(qcg_v3dot(ref_normal, ref_normal));
    if (!(rn_len > 1e-12) || !isfinite(rn_len)) return -1;
    double rn[3] = { ref_normal[0] / rn_len, ref_normal[1] / rn_len, ref_normal[2] / rn_len };
    qss_quat q = qss_squad(q0, q1, q2, q3, t);
    double r[9];
    qss_to_matrix(q, r);
    out->q = q;
    memcpy(out->basis, r, sizeof(r));
    /* Camera sits along +Z local axis (column 2 of R) at orbit_radius */
    out->eye[0] = orbit_radius * r[2];
    out->eye[1] = orbit_radius * r[5];
    out->eye[2] = orbit_radius * r[8];
    /* Cutaway normal is R * rn */
    out->plane_n[0] = r[0] * rn[0] + r[1] * rn[1] + r[2] * rn[2];
    out->plane_n[1] = r[3] * rn[0] + r[4] * rn[1] + r[5] * rn[2];
    out->plane_n[2] = r[6] * rn[0] + r[7] * rn[1] + r[8] * rn[2];
    /* Smooth cubic Hermite interpolation of cutaway offset (zero endpoint velocity) */
    double h = t * t * (3.0 - 2.0 * t);
    out->plane_d = d1 + (d2 - d1) * h;
    return 0;
}

/* Evaluates constant-angular-speed SLERP inspection arc between q1 and q2 and reports arc angle. */
int qcg_slerp_arc(qss_quat q1, qss_quat q2, double t, double orbit_radius, qcg_frame *out, double *arc_rad)
{
    if (!out || !isfinite(t) || t < 0.0 || t > 1.0 || !isfinite(orbit_radius) || orbit_radius <= 0.0) return -1;
    qss_quat q = qss_slerp(q1, q2, t);
    double r[9];
    qss_to_matrix(q, r);
    out->q = q;
    memcpy(out->basis, r, sizeof(r));
    out->eye[0] = orbit_radius * r[2];
    out->eye[1] = orbit_radius * r[5];
    out->eye[2] = orbit_radius * r[8];
    out->plane_n[0] = r[0]; out->plane_n[1] = r[3]; out->plane_n[2] = r[6];
    out->plane_d = 0.0;
    if (arc_rad) *arc_rad = qss_angle(q1, q2);
    return 0;
}

/* Signed cutaway plane evaluation: <= 0 kept, > 0 clipped away by the homologation section plane. */
double qcg_cutaway_signed(const qcg_frame *f, const double p[3])
{
    return qcg_v3dot(f->plane_n, p) - f->plane_d;
}

/* Audits frame orthonormality (R^T R = I, det = +1, |eye| = r, |plane_n| = 1). Returns 0 or error code. */
int qcg_verify_frame(const qcg_frame *f, double orbit_radius, double tol)
{
    if (!f || !(orbit_radius > 0.0) || !(tol > 0.0)) return 1;
    const double *r = f->basis;
    for (int i = 0; i < 3; i++)
        for (int j = 0; j < 3; j++) {
            double d = r[0 * 3 + i] * r[0 * 3 + j] + r[1 * 3 + i] * r[1 * 3 + j] + r[2 * 3 + i] * r[2 * 3 + j];
            if (fabs(d - (i == j ? 1.0 : 0.0)) > tol) return 2;
        }
    double det = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
    if (fabs(det - 1.0) > tol) return 3;
    if (fabs(sqrt(qcg_v3dot(f->eye, f->eye)) - orbit_radius) > tol) return 4;
    if (fabs(sqrt(qcg_v3dot(f->plane_n, f->plane_n)) - 1.0) > tol) return 5;
    return 0;
}

int qcg_selfcheck(void)
{
    double v0[3] = { 0.0, 0.0, 0.0 }, v1[3] = { 0.3, 0.5, 0.0 }, v2[3] = { -0.2, 1.1, 0.4 }, v3[3] = { 0.1, 1.5, -0.2 };
    double rn[3] = { 1.0, 0.0, 0.0 };
    qss_quat q0 = qss_exp(v0), q1 = qss_exp(v1), q2 = qss_exp(v2), q3 = qss_exp(v3);
    qcg_frame f0, fm, f1;
    if (qcg_sample_frame(q0, q1, q2, q3, 0.0, 3.2, rn, -0.5, 0.5, &f0) != 0) return 1;
    if (qcg_sample_frame(q0, q1, q2, q3, 0.5, 3.2, rn, -0.5, 0.5, &fm) != 0) return 2;
    if (qcg_sample_frame(q0, q1, q2, q3, 1.0, 3.2, rn, -0.5, 0.5, &f1) != 0) return 3;
    if (qcg_verify_frame(&f0, 3.2, 1e-11) != 0 || qcg_verify_frame(&fm, 3.2, 1e-11) != 0 || qcg_verify_frame(&f1, 3.2, 1e-11) != 0) return 4;
    if (qss_angle(f0.q, q1) > 1e-11 || qss_angle(f1.q, q2) > 1e-11 || fabs(fm.plane_d) > 1e-12) return 5;
    if (qcg_sample_frame(q0, q1, q2, q3, -0.1, 3.2, rn, 0.0, 1.0, &fm) != -1) return 6;
    return 0;
}

/* Port: the excitation constructs 4 SO(3) camera keyframes and samples a 16-step SQUAD cutaway sweep.
 * y = { samples, all_orthonormal, q_arc_mrad, q_eye_x, q_eye_y, q_eye_z, q_normal_x, q_plane_d }. */
int qcg_port(const double *x, int n, double *y, int m)
{
    double rn[3] = { 0.6, 0.8, 0.0 };
    qss_quat ks[4];
    uint64_t s = 0x7163675F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    for (int i = 0; i < 4; i++) {
        double v[3];
        for (int c = 0; c < 3; c++) {
            s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
            v[c] = (double)((int)((s >> 40) & 0xFFu) - 128) / 128.0;
        }
        ks[i] = qss_exp(v);
    }
    double r = 3.2;
    qcg_frame mid;
    memset(&mid, 0, sizeof(mid));
    for (int i = 0; i <= 16; i++) {
        qcg_frame fr;
        if (qcg_sample_frame(ks[0], ks[1], ks[2], ks[3], (double)i / 16.0, r, rn, -0.4, 0.6, &fr) != 0) return -2;
        if (qcg_verify_frame(&fr, r, 1e-10) != 0) return -2;
        if (i == 8) mid = fr;
    }
    double arc = qss_angle(ks[1], ks[2]);
    double out[QCG_PORT_K] = {
        17.0, 1.0, floor(arc * 1000.0 + 0.5),
        floor(mid.eye[0] * 256.0 + 0.5), floor(mid.eye[1] * 256.0 + 0.5), floor(mid.eye[2] * 256.0 + 0.5),
        floor(mid.plane_n[0] * 1024.0 + 0.5), floor(mid.plane_d * 1024.0 + 0.5)
    };
    int k = m < QCG_PORT_K ? m : QCG_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
