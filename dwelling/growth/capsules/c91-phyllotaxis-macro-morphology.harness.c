/* c91-phyllotaxis-macro-morphology harness: verifies golden-angle Vogel packing uniformity,
 * Fibonacci parastichy nearest-neighbor identity across 25 botanical sizes, exact tangent-normal
 * orthogonality, radial area density invariance, and negative_control collapse under rational angles. */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <math.h>

static uint64_t pmm_h_rng = 0x91bbccdd00112233ULL;
static double pmm_h_u01(void) {
    pmm_h_rng = pmm_h_rng * 6364136223846793005ULL + 1442695040888963407ULL;
    return (double)(pmm_h_rng >> 11) * (1.0 / 9007199254740992.0);
}

#define PMM_CHECK(cond) do { if (!(cond)) { fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #cond); return 1; } } while (0)

int main(void)
{
    PMM_CHECK(pmm_selfcheck() == 0);

    static pmm_surfel buf[PMM_MAX_SITES];
    pmm_stats st;
    double worst_ortho = 0.0, min_fib = 1.0, worst_cv = 0.0;
    int domes = 0;

    for (int t = 0; t < 25; t++) {
        int n = 55 + t * 14; /* 55 .. 391 */
        double R = 0.6 + 1.4 * pmm_h_u01();
        double dome = -0.4 * R + 1.1 * R * pmm_h_u01();
        double flat = 2.0 + 12.0 * pmm_h_u01();
        double elong = flat * (1.5 + 6.0 * pmm_h_u01());

        PMM_CHECK(pmm_build_phyllotaxis(n, R, dome, PMM_GOLDEN_ANGLE, flat, elong, buf, &st) == 0);
        if (st.fib_nn_fraction < min_fib) min_fib = st.fib_nn_fraction;
        if (st.nn_cv > worst_cv) worst_cv = st.nn_cv;
        PMM_CHECK(st.fib_nn_fraction >= 0.95);
        PMM_CHECK(st.nn_cv < 0.08);

        /* Independent check: radial area per site pi*r_k^2 / (k + 0.5) == pi*R^2 / n exactly */
        double want_area = PMM_PI * R * R / (double)n;
        for (int i = 0; i < n; i++) {
            double r2 = buf[i].pos[0]*buf[i].pos[0] + buf[i].pos[1]*buf[i].pos[1];
            double area_per = (PMM_PI * r2) / ((double)i + 0.5);
            PMM_CHECK(fabs(area_per - want_area) < 1e-12 * (want_area + 1.0));
            double dot = fabs(buf[i].normal[0]*buf[i].tangent[0]
                            + buf[i].normal[1]*buf[i].tangent[1]
                            + buf[i].normal[2]*buf[i].tangent[2]);
            if (dot > worst_ortho) worst_ortho = dot;
            PMM_CHECK(dot < 1e-12);
        }
        domes++;
    }

    /* negative_control: rational divergence angles collapse into spokes; bad scale ordering refused */
    pmm_stats st_rat;
    PMM_CHECK(pmm_build_phyllotaxis(233, 1.0, 0.25, 2.0 * PMM_PI / 7.0, 3.2, 14.0, buf, &st_rat) == 0);
    PMM_CHECK(st_rat.fib_nn_fraction < 0.60);
    PMM_CHECK(pmm_build_phyllotaxis(12, 1.0, 0.2, PMM_GOLDEN_ANGLE, 3.0, 10.0, buf, &st) == -1);
    PMM_CHECK(pmm_build_phyllotaxis(100, -1.0, 0.2, PMM_GOLDEN_ANGLE, 3.0, 10.0, buf, &st) == -1);

    /* Port determinism */
    double px[16], y1[PMM_PORT_K], y2[PMM_PORT_K];
    for (int t = 0; t < 16; t++) {
        for (int i = 0; i < 16; i++) px[i] = pmm_h_u01() * 2.0 - 1.0;
        PMM_CHECK(pmm_port(px, 16, y1, PMM_PORT_K) == PMM_PORT_K);
        PMM_CHECK(pmm_port(px, 16, y2, PMM_PORT_K) == PMM_PORT_K);
        for (int i = 0; i < PMM_PORT_K; i++) PMM_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
    }
    PMM_CHECK(pmm_port(NULL, 4, y1, 4) == -1 && pmm_port(px, 0, y1, 4) == -1);

    printf("phyllotaxis-morphology: %d golden-angle domes verified (min Fib NN=%.3f, worst CV=%.4f, ortho err %.1e), rational 2pi/7 spoke collapse caught (Fib=%.2f) PASS\n",
           domes, min_fib, worst_cv, worst_ortho, st_rat.fib_nn_fraction);
    return 0;
}
