/* c91-anisotropic-gaussian-ewa-optics: exact 3D anisotropic Gaussian covariance & EWA optics.
 *
 * Distills the universal volumetric primitive underlying real macro Gaussian splats into a
 * constructible C11 law: any oriented anisotropic surfel (rotation quaternion q, principal
 * scales s0 <= s1 <= s2) forms a symmetric positive-definite 3D covariance Sigma = R S^2 R^T
 * whose spectral trace and determinant are invariant under SO(3) camera rigid motions, and whose
 * perspective EWA Jacobian projection Sigma_2D = J V Sigma V^T J^T + lambda I stays strictly SPD
 * with closed-form 2D Gaussian flux integral 2*pi*sqrt(det(Sigma_2D)). */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define EWO_PI 3.14159265358979323846264338327950288
#define EWO_INV_SQRT2 0.70710678118654752440
#define EWO_PORT_K 8

typedef struct {
    double c00, c01, c02;
    double c11, c12, c22;
} ewo_cov3;

typedef struct {
    double a00, a01, a11; /* 2D projected covariance */
    double det2;
    double inv00, inv01, inv11;
    double flux_integral; /* 2 * pi * sqrt(det2) */
    double major_rad;     /* 3-sigma major semi-axis in pixels */
    double minor_rad;     /* 3-sigma minor semi-axis in pixels */
} ewo_ewa2;

/* Builds symmetric 3D covariance Sigma = R(q) * diag(s^2) * R(q)^T. Returns 0 or -1 on invalid input. */
int ewo_build_cov3(const double q_in[4], const double s[3], ewo_cov3 *out)
{
    if (!q_in || !s || !out) return -1;
    double qn2 = 0.0;
    for (int i = 0; i < 4; i++) {
        if (!isfinite(q_in[i])) return -1;
        qn2 += q_in[i] * q_in[i];
    }
    if (qn2 < 1e-18) return -1;
    for (int i = 0; i < 3; i++) {
        if (!isfinite(s[i]) || s[i] <= 0.0 || s[i] > 1e6) return -1;
    }
    double invn = 1.0 / sqrt(qn2);
    double w = q_in[0] * invn, x = q_in[1] * invn, y = q_in[2] * invn, z = q_in[3] * invn;

    double m00 = (1.0 - 2.0 * (y * y + z * z)) * s[0];
    double m01 = (2.0 * (x * y - w * z)) * s[1];
    double m02 = (2.0 * (x * z + w * y)) * s[2];
    double m10 = (2.0 * (x * y + w * z)) * s[0];
    double m11 = (1.0 - 2.0 * (x * x + z * z)) * s[1];
    double m12 = (2.0 * (y * z - w * x)) * s[2];
    double m20 = (2.0 * (x * z - w * y)) * s[0];
    double m21 = (2.0 * (y * z + w * x)) * s[1];
    double m22 = (1.0 - 2.0 * (x * x + y * y)) * s[2];

    out->c00 = m00 * m00 + m01 * m01 + m02 * m02;
    out->c01 = m00 * m10 + m01 * m11 + m02 * m12;
    out->c02 = m00 * m20 + m01 * m21 + m02 * m22;
    out->c11 = m10 * m10 + m11 * m11 + m12 * m12;
    out->c12 = m10 * m20 + m11 * m21 + m12 * m22;
    out->c22 = m20 * m20 + m21 * m21 + m22 * m22;
    return 0;
}

/* Exact determinant and trace of symmetric 3x3 covariance (returns -1 if not strictly SPD). */
int ewo_cov3_invariants(const ewo_cov3 *c, double *trace_out, double *det_out)
{
    if (!c || !trace_out || !det_out) return -1;
    double m1 = c->c00;
    double m2 = c->c00 * c->c11 - c->c01 * c->c01;
    double det = c->c00 * (c->c11 * c->c22 - c->c12 * c->c12)
               - c->c01 * (c->c01 * c->c22 - c->c12 * c->c02)
               + c->c02 * (c->c01 * c->c12 - c->c11 * c->c02);
    if (!isfinite(m1) || !isfinite(m2) || !isfinite(det) || m1 <= 0.0 || m2 <= 0.0 || det <= 0.0) {
        return -1;
    }
    *trace_out = c->c00 + c->c11 + c->c22;
    *det_out = det;
    return 0;
}

/* Projects a 3D SPD covariance into 2D screen space through orthonormal camera rows (right, up)
 * at focal length f > 0, depth vz > 0, and isotropic EWA low-pass filter variance lp >= 0. */
int ewo_project_ewa2(const ewo_cov3 *c, const double right[3], const double up[3],
                     double focal, double vz, double lp, ewo_ewa2 *out)
{
    if (!c || !right || !up || !out) return -1;
    if (!isfinite(focal) || focal <= 0.0 || !isfinite(vz) || vz <= 1e-6 || !isfinite(lp) || lp < 0.0) return -1;
    double tr = 0.0, d3 = 0.0;
    if (ewo_cov3_invariants(c, &tr, &d3) != 0) return -1;

    /* Verify camera basis rows are orthonormal */
    double rr = right[0]*right[0] + right[1]*right[1] + right[2]*right[2];
    double uu = up[0]*up[0] + up[1]*up[1] + up[2]*up[2];
    double ru = right[0]*up[0] + right[1]*up[1] + right[2]*up[2];
    if (fabs(rr - 1.0) > 1e-6 || fabs(uu - 1.0) > 1e-6 || fabs(ru) > 1e-6) return -1;

    double invz = focal / vz;
    double rx = right[0] * invz, ry = right[1] * invz, rz = right[2] * invz;
    double ux = -up[0]   * invz, uy = -up[1]   * invz, uz = -up[2]   * invz;

    double sr0 = c->c00 * rx + c->c01 * ry + c->c02 * rz;
    double sr1 = c->c01 * rx + c->c11 * ry + c->c12 * rz;
    double sr2 = c->c02 * rx + c->c12 * ry + c->c22 * rz;

    double su0 = c->c00 * ux + c->c01 * uy + c->c02 * uz;
    double su1 = c->c01 * ux + c->c11 * uy + c->c12 * uz;
    double su2 = c->c02 * ux + c->c12 * uy + c->c22 * uz;

    double a00 = rx * sr0 + ry * sr1 + rz * sr2 + lp;
    double a01 = rx * su0 + ry * su1 + rz * su2;
    double a11 = ux * su0 + uy * su1 + uz * su2 + lp;
    double det = a00 * a11 - a01 * a01;
    if (!isfinite(det) || det <= 1e-18) return -1;

    double invd = 1.0 / det;
    double mid = 0.5 * (a00 + a11);
    double disc = sqrt(fmax(0.0, mid * mid - det));
    out->a00 = a00;
    out->a01 = a01;
    out->a11 = a11;
    out->det2 = det;
    out->inv00 =  a11 * invd;
    out->inv01 = -a01 * invd;
    out->inv11 =  a00 * invd;
    out->flux_integral = 2.0 * EWO_PI * sqrt(det);
    out->major_rad = 3.0 * sqrt(mid + disc);
    out->minor_rad = 3.0 * sqrt(fmax(0.0, mid - disc));
    return 0;
}

/* Smallest-three 14-bit unit quaternion quantization matching SSPL SplatCore16 (48 bits). */
int ewo_pack_quat_s3(const double q_in[4], uint16_t packed[3])
{
    if (!q_in || !packed) return -1;
    double q[4], n2 = 0.0;
    for (int i = 0; i < 4; i++) { if (!isfinite(q_in[i])) return -1; q[i] = q_in[i]; n2 += q[i] * q[i]; }
    if (n2 < 1e-18) return -1;
    double invn = 1.0 / sqrt(n2);
    for (int i = 0; i < 4; i++) q[i] *= invn;
    int best = 0;
    for (int i = 1; i < 4; i++) if (fabs(q[i]) > fabs(q[best])) best = i;
    if (q[best] < 0.0) for (int i = 0; i < 4; i++) q[i] = -q[i];
    uint16_t comp[3];
    int k = 0;
    for (int i = 0; i < 4; i++) {
        if (i == best) continue;
        double u = 0.5 * (q[i] / EWO_INV_SQRT2 + 1.0);
        if (u < 0.0) u = 0.0;
        if (u > 1.0) u = 1.0;
        comp[k++] = (uint16_t)(u * 16383.0 + 0.5);
    }
    packed[0] = (uint16_t)(((uint16_t)best << 14) | (comp[0] & 0x3fffu));
    packed[1] = comp[1];
    packed[2] = comp[2];
    return 0;
}

void ewo_unpack_quat_s3(const uint16_t packed[3], double q_out[4])
{
    int best = (int)(packed[0] >> 14) & 3;
    uint16_t c[3] = { (uint16_t)(packed[0] & 0x3fffu), packed[1], packed[2] };
    double sum2 = 0.0;
    int k = 0;
    for (int i = 0; i < 4; i++) {
        if (i == best) continue;
        double v = ((double)c[k++] / 16383.0 * 2.0 - 1.0) * EWO_INV_SQRT2;
        q_out[i] = v;
        sum2 += v * v;
    }
    double rem = 1.0 - sum2;
    q_out[best] = rem > 0.0 ? sqrt(rem) : 0.0;
}

int ewo_selfcheck(void)
{
    double q[4] = { 0.75, -0.25, 0.5, 0.35 };
    double s[3] = { 0.02, 0.07, 0.30 }; /* 15:1 anisotropic botanical surfel */
    ewo_cov3 cov;
    if (ewo_build_cov3(q, s, &cov) != 0) return 1;
    double tr = 0.0, d3 = 0.0;
    if (ewo_cov3_invariants(&cov, &tr, &d3) != 0) return 2;
    double want_tr = s[0]*s[0] + s[1]*s[1] + s[2]*s[2];
    double want_d3 = s[0]*s[0] * s[1]*s[1] * s[2]*s[2];
    if (fabs(tr - want_tr) > 1e-12 || fabs(d3 - want_d3) > 1e-14) return 3;

    double r_cam[3] = { 1.0, 0.0, 0.0 }, u_cam[3] = { 0.0, 1.0, 0.0 };
    ewo_ewa2 p2;
    if (ewo_project_ewa2(&cov, r_cam, u_cam, 640.0, 3.0, 0.3, &p2) != 0) return 4;
    if (!(p2.det2 > 0.0) || !(p2.flux_integral > 0.0)) return 5;
    /* Check Sigma_2D * Sigma_2D^-1 == I */
    double id00 = p2.a00 * p2.inv00 + p2.a01 * p2.inv01;
    double id01 = p2.a00 * p2.inv01 + p2.a01 * p2.inv11;
    double id11 = p2.a01 * p2.inv01 + p2.a11 * p2.inv11;
    if (fabs(id00 - 1.0) > 1e-11 || fabs(id01) > 1e-11 || fabs(id11 - 1.0) > 1e-11) return 6;

    /* Smallest-three quaternion round-trip within half-LSB bound */
    uint16_t pk[3];
    double qu[4];
    if (ewo_pack_quat_s3(q, pk) != 0) return 7;
    ewo_unpack_quat_s3(pk, qu);
    double nq = sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]);
    double dot = fabs((q[0]*qu[0] + q[1]*qu[1] + q[2]*qu[2] + q[3]*qu[3]) / nq);
    if (1.0 - dot > 1e-7) return 8;

    /* negative_control: non-positive scale and non-SPD covariance refused */
    double bad_s[3] = { -0.01, 0.05, 0.1 };
    if (ewo_build_cov3(q, bad_s, &cov) != -1) return 9;
    ewo_cov3 bad_cov = { 1.0, 2.0, 0.0, 1.0, 0.0, 1.0 }; /* det < 0 */
    if (ewo_project_ewa2(&bad_cov, r_cam, u_cam, 640.0, 3.0, 0.3, &p2) != -1) return 10;
    return 0;
}

/* Port: derives an anisotropic surfel and camera pose from excitation x, verifies SPD and EWA
 * invariants, and returns quantized trace, determinant, 2D flux integral, and aspect ratio. */
int ewo_port(const double *x, int n, double *y, int m)
{
    if (!x || !y || n < 1 || m < 1) return -1;
    uint64_t h = 0x65776f5f706f7274ULL;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        h = (h ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9ULL;
        h ^= h >> 31;
    }
    double q[4] = {
        (double)((int)(h & 0xffu) - 128) + 0.5,
        (double)((int)((h >> 8) & 0xffu) - 128) + 0.25,
        (double)((int)((h >> 16) & 0xffu) - 128) - 0.25,
        (double)((int)((h >> 24) & 0xffu) - 128) + 0.75
    };
    /* Empirical macro surfel scales: flattening ~3..15x, total anisotropy ~6..36x */
    double s0 = 0.005 + 0.002 * (double)((h >> 32) & 7u);
    double s1 = s0 * (2.5 + 0.5 * (double)((h >> 36) & 15u));
    double s2 = s1 * (1.8 + 0.35 * (double)((h >> 40) & 15u));
    double s[3] = { s0, s1, s2 };
    ewo_cov3 cov;
    double tr = 0.0, d3 = 0.0;
    if (ewo_build_cov3(q, s, &cov) != 0 || ewo_cov3_invariants(&cov, &tr, &d3) != 0) return -2;

    double yaw = (double)((h >> 48) & 0xffu) * (2.0 * EWO_PI / 256.0);
    double right[3] = { cos(yaw), 0.0, -sin(yaw) };
    double up[3]    = { 0.0, 1.0, 0.0 };
    ewo_ewa2 p2;
    if (ewo_project_ewa2(&cov, right, up, 640.0, 3.2, 0.3, &p2) != 0) return -2;

    double out[EWO_PORT_K] = {
        floor(tr * 1e6 + 0.5),
        floor(p2.flux_integral * 100.0 + 0.5),
        floor(p2.major_rad * 100.0 + 0.5),
        floor(p2.minor_rad * 100.0 + 0.5),
        floor((s2 / s0) * 100.0 + 0.5),
        floor((s1 / s0) * 100.0 + 0.5),
        floor((p2.a00 + p2.a11) * 100.0 + 0.5),
        1.0
    };
    int k = m < EWO_PORT_K ? m : EWO_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
