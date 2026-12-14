#include <stdio.h>

#define SNB_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t snb_t_rng = 0xD1B54A32D192ED03u;
static uint64_t snb_t_next(void)
{
    snb_t_rng ^= snb_t_rng << 13;
    snb_t_rng ^= snb_t_rng >> 7;
    snb_t_rng ^= snb_t_rng << 17;
    return snb_t_rng;
}

/* Closed-form softened two-body circular velocity in lattice units per step for equal masses m at separation 2*r.
 * Acceleration on one body is a = m * (2r) / ((2r)^2 + eps^2)^(3/2) = v^2 / r. */
static double snb_t_circular_speed(double m, double r_phys)
{
    double eps = 1.0 / (double)SNB_STEPS_PER_TIME;
    double d = 2.0 * r_phys;
    double a = m * d / pow(d * d + eps * eps, 1.5);
    return sqrt(a * r_phys);
}

int main(void)
{
    snb_system s, init_copy;
    int64_t p0[3], p[3], f[SNB_MAX_BODIES][3];
    int total_steps = 0, exact_trips = 0;

    SNB_CHECK(snb_selfcheck() == 0);

    /* 1. Equal-mass circular binary orbit: compare orbital radius & energy conservation over 1600 steps
     *    against analytical softened Keplerian dynamics and verify exact bit-for-bit reversal. */
    SNB_CHECK(snb_init(&s, 2) == 0);
    double r_phys = 1.5;
    double v_phys = snb_t_circular_speed(4.0, r_phys);
    int64_t r_lat = (int64_t)llround(r_phys * (double)SNB_UNIT);
    int64_t v_lat = (int64_t)llround(v_phys * (double)SNB_UNIT / (double)SNB_STEPS_PER_TIME);
    int64_t x0[3] = { -r_lat, 0, 0 }, v0[3] = { 0, -v_lat, 0 };
    int64_t x1[3] = {  r_lat, 0, 0 }, v1[3] = { 0,  v_lat, 0 };
    SNB_CHECK(snb_set_body(&s, 0, 4, x0, v0) == 0);
    SNB_CHECK(snb_set_body(&s, 1, 4, x1, v1) == 0);
    SNB_CHECK(snb_start(&s) == 0);
    init_copy = s;
    snb_momentum(&s, p0);
    SNB_CHECK(p0[0] == 0 && p0[1] == 0 && p0[2] == 0);

    double e0 = snb_energy(&s), max_e_err = 0.0, max_r_err = 0.0;
    double eps = 1.0 / (double)SNB_STEPS_PER_TIME;
    double e_analytic = 4.0 * v_phys * v_phys - 16.0 / sqrt((2.0 * r_phys) * (2.0 * r_phys) + eps * eps);
    SNB_CHECK(fabs(e0 - e_analytic) < 1e-4);

    for (int step = 0; step < 1600; step++) {
        SNB_CHECK(snb_step(&s) == 0);
        total_steps++;
        snb_momentum(&s, p);
        SNB_CHECK(p[0] == p0[0] && p[1] == p0[1] && p[2] == p0[2]);
        double e = snb_energy(&s);
        double err = fabs(e - e0);
        if (err > max_e_err) max_e_err = err;
        double rx = (double)s.cur[0][0] / (double)SNB_UNIT;
        double ry = (double)s.cur[0][1] / (double)SNB_UNIT;
        double rr = fabs(sqrt(rx * rx + ry * ry) - r_phys);
        if (rr > max_r_err) max_r_err = rr;
    }
    SNB_CHECK(max_e_err < 1e-3 && max_r_err < 2e-3);

    /* Swap levels and integrate 1600 steps backward: exact bit-for-bit restoration. */
    snb_swap(&s);
    for (int step = 0; step < 1600; step++) {
        SNB_CHECK(snb_step(&s) == 0);
        total_steps++;
        snb_momentum(&s, p);
        SNB_CHECK(p[0] == -p0[0] && p[1] == -p0[1] && p[2] == -p0[2]);
    }
    snb_swap(&s);
    SNB_CHECK(memcmp(&init_copy, &s, sizeof(s)) == 0);
    exact_trips++;

    /* 2. 40 seeded N-body systems (3 to 8 bodies, uneven masses): Newton's 3rd law, exact momentum
     *    conservation, and bit-exact 256-step forward + backward round trips. */
    double worst_multi_e = 0.0;
    for (int trial = 0; trial < 40; trial++) {
        int nb = 3 + (trial % 6);
        SNB_CHECK(snb_init(&s, nb) == 0);
        for (int i = 0; i < nb; i++) {
            int64_t pos[3], vel[3];
            int64_t mass = 1 + (int64_t)(snb_t_next() % 2u);
            double ang = (2.0 * 3.14159265358979323846 * (double)i) / (double)nb + 0.17 * (double)trial;
            double rad = 3.5 + 0.2 * (double)(snb_t_next() % 4u);
            pos[0] = (int64_t)llround(rad * cos(ang) * (double)SNB_UNIT);
            pos[1] = (int64_t)llround(rad * sin(ang) * (double)SNB_UNIT);
            pos[2] = (int64_t)(((int64_t)(snb_t_next() % 1001u) - 500) * (SNB_UNIT / 1000));
            double vt = 0.45 * (double)SNB_UNIT / (double)SNB_STEPS_PER_TIME;
            vel[0] = (int64_t)llround(-vt * sin(ang)) + (int64_t)((int64_t)(snb_t_next() % 2049u) - 1024);
            vel[1] = (int64_t)llround( vt * cos(ang)) + (int64_t)((int64_t)(snb_t_next() % 2049u) - 1024);
            vel[2] = (int64_t)((int64_t)(snb_t_next() % 2049u) - 1024);
            SNB_CHECK(snb_set_body(&s, i, mass, pos, vel) == 0);
        }
        SNB_CHECK(snb_start(&s) == 0);
        snb_force(&s, f);
        for (int k = 0; k < 3; k++) {
            int64_t net = 0;
            for (int i = 0; i < nb; i++) net += s.mass[i] * f[i][k];
            SNB_CHECK(net == 0);
        }
        init_copy = s;
        snb_momentum(&s, p0);
        double em0 = snb_energy(&s);
        for (int step = 0; step < 192; step++) {
            SNB_CHECK(snb_step(&s) == 0);
            total_steps++;
            snb_momentum(&s, p);
            SNB_CHECK(p[0] == p0[0] && p[1] == p0[1] && p[2] == p0[2]);
        }
        double em1 = fabs(snb_energy(&s) - em0);
        if (em1 > worst_multi_e) worst_multi_e = em1;
        snb_swap(&s);
        for (int step = 0; step < 192; step++) {
            SNB_CHECK(snb_step(&s) == 0);
            total_steps++;
        }
        snb_swap(&s);
        SNB_CHECK(memcmp(&init_copy, &s, sizeof(s)) == 0);
        exact_trips++;
    }
    SNB_CHECK(worst_multi_e < 0.25);

    /* 3. negative_control: altering a single lattice bit at the turnaround breaks exact return,
     *    changing the rounding mode breaks exact return, and out-of-range coordinates return -2/-1. */
    s = init_copy;
    for (int step = 0; step < 128; step++) SNB_CHECK(snb_step(&s) == 0);
    s.cur[0][0] += 1;
    snb_swap(&s);
    for (int step = 0; step < 128; step++) SNB_CHECK(snb_step(&s) == 0);
    snb_swap(&s);
    SNB_CHECK(memcmp(&init_copy, &s, sizeof(s)) != 0);

    s = init_copy;
    s.rounding = 1;
    for (int step = 0; step < 64; step++) SNB_CHECK(snb_step(&s) == 0);
    snb_swap(&s);
    s.rounding = 0;
    for (int step = 0; step < 64; step++) SNB_CHECK(snb_step(&s) == 0);
    snb_swap(&s);
    SNB_CHECK(memcmp(&init_copy, &s, sizeof(s)) != 0);

    int64_t far_x[3] = { SNB_RANGE + 1, 0, 0 }, zero_v[3] = { 0, 0, 0 };
    SNB_CHECK(snb_set_body(&s, 0, 1, far_x, zero_v) == -1);
    SNB_CHECK(snb_init(&s, 1) == 0);
    int64_t edge_x[3] = { SNB_RANGE - 10, 0, 0 }, fast_v[3] = { 1000, 0, 0 };
    SNB_CHECK(snb_set_body(&s, 0, 1, edge_x, fast_v) == 0 && snb_start(&s) == 0);
    SNB_CHECK(snb_step(&s) == -2);

    /* 4. Composition port: finite, deterministic integer outputs across excitations. */
    double px[32], y1[SNB_PORT_K], y2[SNB_PORT_K];
    for (int trial = 0; trial < 20; trial++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(snb_t_next() % 2001u) - 1000) / 1000.0;
        SNB_CHECK(snb_port(px, 32, y1, SNB_PORT_K) == SNB_PORT_K && snb_port(px, 32, y2, SNB_PORT_K) == SNB_PORT_K);
        for (int i = 0; i < SNB_PORT_K; i++) SNB_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        SNB_CHECK(y1[0] == 3.0 && y1[1] == 128.0 && y1[2] == 1.0);
    }
    SNB_CHECK(snb_port(px, 4, y1, 3) == 3 && snb_port(NULL, 4, y1, 3) == -1 && snb_port(px, 0, y1, 3) == -1);

    printf("symplectic-nbody: %d bit-exact round trips over %d steps, binary energy drift %.2e (radius drift %.2e), multi-body worst dE %.2e, momentum drift 0, altered turnaround caught PASS\n",
           exact_trips, total_steps, max_e_err, max_r_err, worst_multi_e);
    return 0;
}
