/* softspace_world_pyro_test.c — Bare-silicon analytical oracle & visual proof harness
 * for the Pure-C11 Continuum Pyro & Planck Radiative Transfer (Mode 4) World Engine.
 */
/* clock_gettime / CLOCK_MONOTONIC are POSIX, not ISO C: under -std=c11 glibc declares them only with this. */
#define _POSIX_C_SOURCE 200809L
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "../include/softspace_world_pyro.h"

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec * 1e-6;
}

static void write_ppm(const char *path, const uint8_t *rgba, int w, int h) {
    FILE *f = fopen(path, "wb");
    if (!f) {
        fprintf(stderr, "FAIL: cannot open %s\n", path);
        exit(1);
    }
    fprintf(f, "P6\n%d %d\n255\n", w, h);
    for (int i = 0; i < w * h; i++) {
        fputc(rgba[i * 4 + 0], f);
        fputc(rgba[i * 4 + 1], f);
        fputc(rgba[i * 4 + 2], f);
    }
    fclose(f);
}

int main(void) {
    /* 1. Analytical Planck Spectral Oracle: Wien's Displacement Law & Stefan-Boltzmann T^4 */
    double max_wien_err = 0.0;
    const double wien_b = 2.897771955e-3; /* m * K */
    const double temps[4] = {1200.0, 1800.0, 2400.0, 3600.0};
    for (int ti = 0; ti < 4; ti++) {
        double T = temps[ti];
        double best_lam = 0.0, best_val = -1.0;
        /* Fine wavelength sweep around expected peak */
        double expected = wien_b / T;
        for (int k = -400; k <= 400; k++) {
            double lam = expected * (1.0 + (double)k * 0.0005);
            double v = (double)ss_pyro_planck_spectral((float)lam, (float)T);
            if (v > best_val) { best_val = v; best_lam = lam; }
        }
        double rel_err = fabs(best_lam - expected) / expected;
        if (rel_err > max_wien_err) max_wien_err = rel_err;
    }
    if (max_wien_err > 1e-3) {
        fprintf(stderr, "FAIL: Wien displacement law error %.6e > 1e-3\n", max_wien_err);
        return 1;
    }

    /* Verify Stefan-Boltzmann T^4 scaling by numerical quadrature of B(lambda, T) at T1=1500 K vs T2=3000 K (ratio must be 2^4 = 16) */
    double int1 = 0.0, int2 = 0.0;
    const int N_LAM = 4000;
    const double lam_min = 100e-9, lam_max = 30000e-9;
    const double dlam = (lam_max - lam_min) / (double)N_LAM;
    for (int i = 0; i < N_LAM; i++) {
        double lam = lam_min + ((double)i + 0.5) * dlam;
        int1 += (double)ss_pyro_planck_spectral((float)lam, 1500.0f) * dlam;
        int2 += (double)ss_pyro_planck_spectral((float)lam, 3000.0f) * dlam;
    }
    double sb_ratio = int2 / int1;
    double sb_err = fabs(sb_ratio - 16.0) / 16.0;
    if (sb_err > 5e-3) {
        fprintf(stderr, "FAIL: Stefan-Boltzmann T^4 ratio %.6f (err %.6e > 5e-3)\n", sb_ratio, sb_err);
        return 1;
    }

    /* 2. Exact Slab Radiative Transfer Oracle: I(d) = B*(1 - exp(-sigma*d)) + I0*exp(-sigma*d) */
    double max_rte_err = 0.0;
    for (int s = 0; s < 10; s++) {
        double B = 1.5 + 0.4 * s;
        double sig = 0.35 + 0.25 * s;
        double d = 0.12 + 0.18 * s;
        double I0 = 0.2 + 0.1 * s;
        double exact = B * (1.0 - exp(-sig * d)) + I0 * exp(-sig * d);
        double got = (double)ss_pyro_rte_slab_exact((float)B, (float)sig, (float)d, (float)I0);
        double err = fabs(got - exact);
        if (err > max_rte_err) max_rte_err = err;
    }
    if (max_rte_err > 1e-5) {
        fprintf(stderr, "FAIL: RTE slab exact error %.6e > 1e-5\n", max_rte_err);
        return 1;
    }

    /* 3. MAC Pressure Projection Oracle: strict convergence ||div(u) - S_div||_inf < 1e-4 at high SOR iters */
    float *u = ss_pyro_uniforms_ptr();
    memset(u, 0, SS_PYRO_UNIFORM_COUNT * sizeof(float));
    u[SS_PU_PRESS_ITERS] = 360.0f;
    ss_pyro_init(0u, 0x1337u);
    ss_pyro_step(0.016f);
    float strict_div_res = ss_pyro_max_divergence_residual();
    if (strict_div_res > 1e-4f) {
        fprintf(stderr, "FAIL: MAC pressure projection residual %.6e > 1e-4\n", strict_div_res);
        return 1;
    }

    /* 4. N5 Involutory XOR Checkpoint & Exact memcmp == 0 Rewind Proof */
    u[SS_PU_PRESS_ITERS] = 16.0f;
    ss_pyro_init(0u, 0x5059524fu);
    for (int k = 0; k < 12; k++) ss_pyro_step(0.018f);

    uint32_t st_bytes = ss_pyro_state_bytes();
    uint8_t *snap_a = (uint8_t *)malloc(st_bytes);
    uint8_t *snap_b = (uint8_t *)malloc(st_bytes);
    if (!snap_a || !snap_b) return 1;

    ss_pyro_checkpoint_push();
    memcpy(snap_a, ss_pyro_state_ptr(), st_bytes);
    uint32_t csum_a = ss_pyro_state_checksum();

    for (int k = 0; k < 5; k++) {
        ss_pyro_step(0.018f);
        ss_pyro_checkpoint_push();
    }
    memcpy(snap_b, ss_pyro_state_ptr(), st_bytes);
    uint32_t csum_b = ss_pyro_state_checksum();
    if (csum_a == csum_b || memcmp(snap_a, snap_b, st_bytes) == 0) {
        fprintf(stderr, "FAIL: simulation did not evolve between checkpoints\n");
        return 1;
    }
    for (int k = 0; k < 5; k++) {
        if (!ss_pyro_checkpoint_rewind()) {
            fprintf(stderr, "FAIL: N5 rewind failed at step %d\n", k);
            return 1;
        }
    }
    if (memcmp(snap_a, ss_pyro_state_ptr(), st_bytes) != 0 || ss_pyro_state_checksum() != csum_a) {
        fprintf(stderr, "FAIL: N5 rewind leaked bits (memcmp != 0)\n");
        return 1;
    }

    /* negative_control: corrupting a single bit of snap_a must fail memcmp against rewound state */
    snap_a[st_bytes / 2u] ^= 0x01u;
    if (memcmp(snap_a, ss_pyro_state_ptr(), st_bytes) == 0) {
        fprintf(stderr, "FAIL: negative_control failed to detect single-bit state tamper\n");
        return 1;
    }
    free(snap_a);
    free(snap_b);

    /* 5. Real-Time Simulation Benchmark & Multi-Species Proof Renders (390x844 phone + 1440x900 desktop) */
    ss_pyro_init(0u, 0xC0104Au);
    double t0 = now_ms();
    const int WARM_STEPS = 58;
    for (int s = 0; s < WARM_STEPS; s++) ss_pyro_step(0.022f);
    double step_ms = (now_ms() - t0) / (double)WARM_STEPS;
    float thermal_e = ss_pyro_total_thermal_energy();
    if (!(thermal_e > 10.0f && isfinite(thermal_e))) {
        fprintf(stderr, "FAIL: degenerate thermal energy %.4f\n", thermal_e);
        return 1;
    }

    /* Render 390x844 iPhone portrait proof of Woodfire / Hydrocarbon Plume */
    u[SS_PU_WIDTH] = 390.0f;
    u[SS_PU_HEIGHT] = 844.0f;
    u[SS_PU_YAW] = 0.24f;
    u[SS_PU_PITCH] = 0.14f;
    u[SS_PU_ZOOM] = 1.05f;
    u[SS_PU_SPECIES] = 0.0f;
    u[SS_PU_EXPOSURE] = 1.15f;
    ss_pyro_prepare_render();
    uint32_t active_b = ss_pyro_active_brick_count();
    uint8_t *rgba_phone = ss_pyro_rgba_ptr(390u * 844u * 4u);
    double tr0 = now_ms();
    uint32_t lit_phone = ss_pyro_render_rows(0u, 844u, rgba_phone);
    double render_phone_ms = now_ms() - tr0;
    if (lit_phone < 15000u) {
        fprintf(stderr, "FAIL: too few lit pixels in portrait fire render (%u)\n", lit_phone);
        return 1;
    }
    write_ppm("/tmp/pyro-proofs/fire-phone-390x844.ppm", rgba_phone, 390, 844);

    /* Render 1440x900 Desktop proof of Woodfire / Hydrocarbon Plume */
    u[SS_PU_WIDTH] = 1440.0f;
    u[SS_PU_HEIGHT] = 900.0f;
    u[SS_PU_ZOOM] = 1.08f;
    ss_pyro_prepare_render();
    uint8_t *rgba_desk = ss_pyro_rgba_ptr(1440u * 900u * 4u);
    double td0 = now_ms();
    uint32_t lit_desk = ss_pyro_render_rows(0u, 900u, rgba_desk);
    double render_desk_ms = now_ms() - td0;
    write_ppm("/tmp/pyro-proofs/fire-desktop-1440x900.ppm", rgba_desk, 1440, 900);

    /* Render 390x844 iPhone portrait proof of Detonation Fireball (species = 1) */
    ss_pyro_init(1u, 0xB1A57u);
    for (int s = 0; s < 34; s++) ss_pyro_step(0.020f);
    u[SS_PU_WIDTH] = 390.0f;
    u[SS_PU_HEIGHT] = 844.0f;
    u[SS_PU_YAW] = -0.30f;
    u[SS_PU_PITCH] = 0.16f;
    u[SS_PU_ZOOM] = 1.00f;
    u[SS_PU_SPECIES] = 1.0f;
    ss_pyro_prepare_render();
    uint8_t *rgba_det = ss_pyro_rgba_ptr(390u * 844u * 4u);
    uint32_t lit_det = ss_pyro_render_rows(0u, 844u, rgba_det);
    write_ppm("/tmp/pyro-proofs/detonation-phone-390x844.ppm", rgba_det, 390, 844);

    /* Render 390x844 iPhone portrait proof of Emerald Copper Flame (species = 2) */
    ss_pyro_init(2u, 0xC0FFE3u);
    for (int s = 0; s < 54; s++) ss_pyro_step(0.022f);
    u[SS_PU_WIDTH] = 390.0f;
    u[SS_PU_HEIGHT] = 844.0f;
    u[SS_PU_YAW] = 0.18f;
    u[SS_PU_PITCH] = 0.14f;
    u[SS_PU_ZOOM] = 1.05f;
    u[SS_PU_SPECIES] = 2.0f;
    ss_pyro_prepare_render();
    uint8_t *rgba_cu = ss_pyro_rgba_ptr(390u * 844u * 4u);
    uint32_t lit_cu = ss_pyro_render_rows(0u, 844u, rgba_cu);
    write_ppm("/tmp/pyro-proofs/copper-phone-390x844.ppm", rgba_cu, 390, 844);

    printf(
        "PYRO_WORLD_ORACLE wien_err=%.2e sb_ratio=%.4f rte_err=%.2e div_res=%.2e "
        "n5_rewind=0_leaked_bits step_ms=%.2f phone_ms=%.1f desk_ms=%.1f "
        "bricks=%u/%u lit_phone=%u lit_desk=%u lit_det=%u lit_cu=%u PASS\n",
        max_wien_err, sb_ratio, max_rte_err, strict_div_res,
        step_ms, render_phone_ms, render_desk_ms,
        active_b, SS_PYRO_BRICKS, lit_phone, lit_desk, lit_det, lit_cu
    );
    return 0;
}
