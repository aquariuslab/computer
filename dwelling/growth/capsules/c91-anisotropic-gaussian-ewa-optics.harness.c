/* c91-anisotropic-gaussian-ewa-optics harness: exact spectral invariance, 2D numerical quadrature
 * of EWA Gaussian flux vs 2*pi*sqrt(det(Sigma_2D)), smallest-three quaternion accuracy, and
 * negative_control rejection of non-SPD matrices and sheared camera frames. */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <math.h>

static uint64_t ewo_h_rng = 0x91e0a123456789abULL;
static double ewo_h_u01(void) {
    ewo_h_rng = ewo_h_rng * 6364136223846793005ULL + 1442695040888963407ULL;
    return (double)(ewo_h_rng >> 11) * (1.0 / 9007199254740992.0);
}

#define EWO_CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #cond); return 1; } } while (0)

int main(void)
{
    EWO_CHECK(ewo_selfcheck() == 0);

    double worst_tr = 0.0, worst_det = 0.0, worst_inv = 0.0, worst_flux = 0.0, worst_q = 0.0;
    int trials = 250;

    for (int t = 0; t < trials; t++) {
        double q[4] = { ewo_h_u01()*2.0 - 1.0, ewo_h_u01()*2.0 - 1.0, ewo_h_u01()*2.0 - 1.0, ewo_h_u01()*2.0 - 1.0 };
        double s0 = 0.005 + 0.05 * ewo_h_u01();
        double s1 = s0 * (2.0 + 10.0 * ewo_h_u01());
        double s2 = s1 * (1.5 + 8.0 * ewo_h_u01());
        double s[3] = { s0, s1, s2 };

        ewo_cov3 cov;
        EWO_CHECK(ewo_build_cov3(q, s, &cov) == 0);
        double tr = 0.0, d3 = 0.0;
        EWO_CHECK(ewo_cov3_invariants(&cov, &tr, &d3) == 0);
        double etr = fabs(tr - (s0*s0 + s1*s1 + s2*s2)) / (tr + 1e-18);
        double edet = fabs(d3 - (s0*s0 * s1*s1 * s2*s2)) / (d3 + 1e-30);
        if (etr > worst_tr) worst_tr = etr;
        if (edet > worst_det) worst_det = edet;
        EWO_CHECK(etr < 1e-12 && edet < 1e-11);

        /* Random orthonormal camera right/up */
        double yaw = ewo_h_u01() * 2.0 * EWO_PI;
        double pitch = (ewo_h_u01() - 0.5) * 1.2;
        double fwd[3] = { cos(pitch)*sin(yaw), sin(pitch), cos(pitch)*cos(yaw) };
        double right[3] = { cos(yaw), 0.0, -sin(yaw) };
        double up[3] = {
            right[1]*fwd[2] - right[2]*fwd[1],
            right[2]*fwd[0] - right[0]*fwd[2],
            right[0]*fwd[1] - right[1]*fwd[0]
        };

        ewo_ewa2 p2;
        EWO_CHECK(ewo_project_ewa2(&cov, right, up, 500.0 + 400.0 * ewo_h_u01(), 2.0 + 3.0 * ewo_h_u01(), 0.3, &p2) == 0);
        double e00 = fabs(p2.a00 * p2.inv00 + p2.a01 * p2.inv01 - 1.0);
        double e01 = fabs(p2.a00 * p2.inv01 + p2.a01 * p2.inv11);
        double e11 = fabs(p2.a01 * p2.inv01 + p2.a11 * p2.inv11 - 1.0);
        double einv = fmax(e00, fmax(e01, e11));
        if (einv > worst_inv) worst_inv = einv;
        EWO_CHECK(einv < 1e-11);

        /* Independent 2D midpoint quadrature in eigen-aligned coordinates verifying flux == 2*pi*sqrt(det2) */
        if (t < 12) {
            double th = 0.5 * atan2(2.0 * p2.a01, p2.a00 - p2.a11);
            double ct = cos(th), st = sin(th);
            double Lu = 2.0 * p2.major_rad, Lv = 2.0 * p2.minor_rad;
            int G = 64;
            double hu = (2.0 * Lu) / (double)G, hv = (2.0 * Lv) / (double)G;
            double num = 0.0;
            for (int iy = 0; iy < G; iy++) {
                double v = -Lv + ((double)iy + 0.5) * hv;
                for (int ix = 0; ix < G; ix++) {
                    double u = -Lu + ((double)ix + 0.5) * hu;
                    double px = ct * u - st * v, py = st * u + ct * v;
                    double qf = p2.inv00*px*px + 2.0*p2.inv01*px*py + p2.inv11*py*py;
                    if (qf < 40.0) num += exp(-0.5 * qf);
                }
            }
            num *= hu * hv;
            double ef = fabs(num - p2.flux_integral) / p2.flux_integral;
            if (ef > worst_flux) worst_flux = ef;
            EWO_CHECK(ef < 1e-4);
        }

        /* Smallest-three quaternion roundtrip */
        uint16_t pk[3];
        double qu[4];
        EWO_CHECK(ewo_pack_quat_s3(q, pk) == 0);
        ewo_unpack_quat_s3(pk, qu);
        double nq = sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3]);
        double qerr = 1.0 - fabs((q[0]*qu[0] + q[1]*qu[1] + q[2]*qu[2] + q[3]*qu[3]) / nq);
        if (qerr > worst_q) worst_q = qerr;
        EWO_CHECK(qerr < 1e-6);
    }

    /* negative_control: non-SPD matrix, zero quaternion, sheared camera basis all refused */
    double q0[4] = { 0, 0, 0, 0 }, q1[4] = { 1, 0, 0, 0 }, s1[3] = { 0.1, 0.2, 0.3 };
    ewo_cov3 cov;
    ewo_ewa2 p2;
    EWO_CHECK(ewo_build_cov3(q0, s1, &cov) == -1);
    EWO_CHECK(ewo_build_cov3(q1, s1, &cov) == 0);
    double bad_r[3] = { 1.0, 0.5, 0.0 }, u1[3] = { 0.0, 1.0, 0.0 };
    EWO_CHECK(ewo_project_ewa2(&cov, bad_r, u1, 640.0, 2.0, 0.3, &p2) == -1);
    cov.c11 = -0.5;
    EWO_CHECK(ewo_project_ewa2(&cov, u1, u1, 640.0, 2.0, 0.3, &p2) == -1);

    /* Port determinism */
    double px[16], y1[EWO_PORT_K], y2[EWO_PORT_K];
    for (int t = 0; t < 16; t++) {
        for (int i = 0; i < 16; i++) px[i] = ewo_h_u01() * 2.0 - 1.0;
        EWO_CHECK(ewo_port(px, 16, y1, EWO_PORT_K) == EWO_PORT_K);
        EWO_CHECK(ewo_port(px, 16, y2, EWO_PORT_K) == EWO_PORT_K);
        for (int i = 0; i < EWO_PORT_K; i++) EWO_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
    }
    EWO_CHECK(ewo_port(NULL, 4, y1, 4) == -1 && ewo_port(px, 0, y1, 4) == -1);

    printf("anisotropic-ewa-optics: %d surfels exact SPD (tr err %.1e, det err %.1e, inv2 err %.1e), 12 quadrature flux checks (err %.2e), s3 quat err %.1e, non-SPD and sheared frames refused PASS\n",
           trials, worst_tr, worst_det, worst_inv, worst_flux, worst_q);
    return 0;
}
