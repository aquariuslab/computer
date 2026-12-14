#include <stdio.h>

#define QCG_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t qcg_t_rng = 0x1F83D9ABFB41BD6Bu;
static double qcg_t_u01(void)
{
    uint64_t z = (qcg_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (double)((z ^ (z >> 31)) >> 11) * (1.0 / 9007199254740992.0);
}

static qss_quat qcg_t_rand_quat(void)
{
    double v[3] = { (qcg_t_u01() - 0.5) * 3.0, (qcg_t_u01() - 0.5) * 3.0, (qcg_t_u01() - 0.5) * 3.0 };
    return qss_exp(v);
}

int main(void)
{
    double worst_speed = 0.0, worst_c1 = 0.0;
    int slerp_arcs = 0, squad_frames = 0, clip_tests = 0;

    QCG_CHECK(qcg_selfcheck() == 0);

    /* 1. 80 SLERP camera arcs: constant angular speed across 20 equal steps and orthonormal frames. */
    for (int t = 0; t < 80; t++) {
        qss_quat a = qcg_t_rand_quat(), b = qcg_t_rand_quat();
        double arc = 0.0, rad = 2.0 + 3.0 * qcg_t_u01();
        qcg_frame prev, cur;
        QCG_CHECK(qcg_slerp_arc(a, b, 0.0, rad, &prev, &arc) == 0 && qcg_verify_frame(&prev, rad, 1e-11) == 0);
        for (int k = 1; k <= 20; k++) {
            QCG_CHECK(qcg_slerp_arc(a, b, (double)k / 20.0, rad, &cur, NULL) == 0);
            QCG_CHECK(qcg_verify_frame(&cur, rad, 1e-11) == 0);
            double step_ang = qss_angle(prev.q, cur.q);
            double err = fabs(step_ang - arc / 20.0);
            if (err > worst_speed) worst_speed = err;
            QCG_CHECK(err < 1e-11);
            prev = cur;
        }
        slerp_arcs++;
    }

    /* 2. 40 multi-segment SQUAD cutaway splines: C^1 angular-velocity continuity across interior knots
     *    and exact half-space partitioning of antipodal test points. */
    double rn[3] = { 0.0, 0.6, 0.8 };
    for (int s = 0; s < 40; s++) {
        qss_quat k[5];
        for (int i = 0; i < 5; i++) k[i] = qcg_t_rand_quat();
        double rad = 3.2;
        qcg_frame f_lo, f_at, f_hi;
        double eps = 1e-5;
        QCG_CHECK(qcg_sample_frame(k[0], k[1], k[2], k[3], 1.0 - eps, rad, rn, -0.5, 0.2, &f_lo) == 0);
        QCG_CHECK(qcg_sample_frame(k[1], k[2], k[3], k[4], 0.0,       rad, rn,  0.2, 0.8, &f_at) == 0);
        QCG_CHECK(qcg_sample_frame(k[1], k[2], k[3], k[4], eps,       rad, rn,  0.2, 0.8, &f_hi) == 0);
        QCG_CHECK(qcg_verify_frame(&f_lo, rad, 1e-11) == 0 && qcg_verify_frame(&f_at, rad, 1e-11) == 0 && qcg_verify_frame(&f_hi, rad, 1e-11) == 0);
        double dl[3], dr[3];
        qss_log(qss_mul(qss_normalize((qss_quat){ f_lo.q.w, -f_lo.q.x, -f_lo.q.y, -f_lo.q.z }), f_at.q), dl);
        qss_log(qss_mul(qss_normalize((qss_quat){ f_at.q.w, -f_at.q.x, -f_at.q.y, -f_at.q.z }), f_hi.q), dr);
        double jump = sqrt((dl[0] - dr[0]) * (dl[0] - dr[0]) + (dl[1] - dr[1]) * (dl[1] - dr[1]) + (dl[2] - dr[2]) * (dl[2] - dr[2])) / eps;
        if (jump > worst_c1) worst_c1 = jump;
        QCG_CHECK(jump < 1e-3);
        squad_frames += 3;

        /* Cutaway half-space clipping parity: point at d*n + eps*n is clipped (>0), d*n - eps*n is kept (<0) */
        double p_in[3], p_out[3];
        for (int c = 0; c < 3; c++) {
            p_in[c]  = (f_at.plane_d - 0.1) * f_at.plane_n[c];
            p_out[c] = (f_at.plane_d + 0.1) * f_at.plane_n[c];
        }
        QCG_CHECK(fabs(qcg_cutaway_signed(&f_at, p_in) + 0.1) < 1e-12);
        QCG_CHECK(fabs(qcg_cutaway_signed(&f_at, p_out) - 0.1) < 1e-12);
        clip_tests += 2;
    }

    /* 3. negative_control: sheared camera basis, zero normal, non-positive radius, t out of [0,1] refused. */
    qcg_frame bad;
    QCG_CHECK(qcg_slerp_arc(qcg_t_rand_quat(), qcg_t_rand_quat(), 0.5, 3.2, &bad, NULL) == 0);
    bad.basis[0] += 0.05;
    QCG_CHECK(qcg_verify_frame(&bad, 3.2, 1e-6) == 2);
    double zn[3] = { 0.0, 0.0, 0.0 };
    QCG_CHECK(qcg_sample_frame(bad.q, bad.q, bad.q, bad.q, 0.5, 3.2, zn, 0.0, 0.0, &bad) == -1);
    QCG_CHECK(qcg_sample_frame(bad.q, bad.q, bad.q, bad.q, 1.5, 3.2, rn, 0.0, 0.0, &bad) == -1);
    QCG_CHECK(qcg_slerp_arc(bad.q, bad.q, 0.5, 0.0, &bad, NULL) == -1);

    /* 4. Composition port checks. */
    double px[32], y1[QCG_PORT_K], y2[QCG_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = qcg_t_u01() * 2.0 - 1.0;
        QCG_CHECK(qcg_port(px, 32, y1, QCG_PORT_K) == QCG_PORT_K && qcg_port(px, 32, y2, QCG_PORT_K) == QCG_PORT_K);
        for (int i = 0; i < QCG_PORT_K; i++) QCG_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        QCG_CHECK(y1[0] == 17.0 && y1[1] == 1.0);
    }
    QCG_CHECK(qcg_port(px, 2, y1, 3) == 3 && qcg_port(NULL, 2, y1, 3) == -1 && qcg_port(px, 0, y1, 3) == -1);

    printf("quaternion-cutaway: %d SLERP camera arcs constant speed (err %.1e), %d SQUAD cutaway frames C1 continuous (jump %.2e), %d half-space clips exact, sheared basis and invalid bounds refused PASS\n",
           slerp_arcs, worst_speed, squad_frames, worst_c1, clip_tests);
    return 0;
}
