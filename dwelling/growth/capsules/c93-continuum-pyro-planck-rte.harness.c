/* c93-continuum-pyro-planck-rte.harness.c — Independent numerical RK4 radiative transfer
 * oracle, Stefan-Boltzmann & Wien verification, MAC divergence audit, and negative_control.
 */
#include <math.h>
#include <stdint.h>
#include <stdio.h>

#ifndef CPR_PI
typedef struct {
    double temp_k;
    double exitance_w_m2;
    double exact_sb_w_m2;
    double peak_wl_um;
    double wien_product_umk;
} cpr_BlackbodyReport;

typedef struct {
    double mass_err;
    double pre_div_inf;
    double post_div_inf;
    double burned_mass;
    double mean_temp_k;
    double mean_plume_vy;
} cpr_PyroStepReport;

double cpr_planck_spectral(double wl_um, double temp_k);
int cpr_blackbody_laws(double temp_k, cpr_BlackbodyReport *out);
int cpr_rte_slab_exact(
    double i_in,
    double temp_k,
    double wl_um,
    double kappa_a,
    double kappa_s,
    double len_m,
    double *i_out,
    double *tr_out
);
int cpr_step_reactive_mac2d(
    int n,
    double h,
    double dt,
    double *u_face,
    double *v_face,
    double *fuel,
    double *prod,
    double *temp_k,
    cpr_PyroStepReport *rep
);
int cpr_selfcheck(void);
int cpr_port(const double *x, int n, double *y, int m);
#endif

static uint64_t splitmix64_next(uint64_t *state) {
    uint64_t z = (*state += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

static double rand_u01(uint64_t *state) {
    return (double)(splitmix64_next(state) >> 11) * (1.0 / 9007199254740992.0);
}

/* Independent 4th-order Runge-Kutta ODE integrator for dI/ds = -kappa_e * I + kappa_a * B_lambda(T) */
static double oracle_rk4_rte(double i0, double b_emit, double ka, double ks, double len_m, int steps) {
    double ke = ka + ks;
    double ds = len_m / (double)steps;
    double rad = i0;
    for (int s = 0; s < steps; s++) {
        double k1 = -ke * rad + ka * b_emit;
        double k2 = -ke * (rad + 0.5 * ds * k1) + ka * b_emit;
        double k3 = -ke * (rad + 0.5 * ds * k2) + ka * b_emit;
        double k4 = -ke * (rad + ds * k3) + ka * b_emit;
        rad += (ds / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
    }
    return rad;
}

int main(void) {
    if (cpr_selfcheck() != 0) {
        fprintf(stderr, "FAIL: cpr_selfcheck\n");
        return 1;
    }

    /* 1. Verify Stefan-Boltzmann M(T) = sigma T^4, M(2T)/M(T) = 16, and Wien b across unseen temperatures */
    const double temps[5] = {750.0, 1320.0, 2150.0, 3100.0, 4800.0};
    double max_sb_rel = 0.0;
    double max_wien_rel = 0.0;
    for (int i = 0; i < 5; i++) {
        cpr_BlackbodyReport rep, rep2;
        if (cpr_blackbody_laws(temps[i], &rep) != 0 || cpr_blackbody_laws(2.0 * temps[i], &rep2) != 0) {
            fprintf(stderr, "FAIL: cpr_blackbody_laws T=%.1f\n", temps[i]);
            return 1;
        }
        double sb_rel = fabs(rep.exitance_w_m2 - rep.exact_sb_w_m2) / rep.exact_sb_w_m2;
        double ratio_err = fabs((rep2.exitance_w_m2 / rep.exitance_w_m2) - 16.0) / 16.0;
        double wien_rel = fabs(rep.wien_product_umk - 2897.7719551851727) / 2897.7719551851727;
        if (sb_rel > max_sb_rel) max_sb_rel = sb_rel;
        if (ratio_err > max_sb_rel) max_sb_rel = ratio_err;
        if (wien_rel > max_wien_rel) max_wien_rel = wien_rel;
    }
    if (max_sb_rel > 5e-4 || max_wien_rel > 2e-4) {
        fprintf(stderr, "FAIL: blackbody tolerances sb_rel=%.3e wien_rel=%.3e\n", max_sb_rel, max_wien_rel);
        return 1;
    }

    /* 2. Differential verification of two-slab heterogeneous RTE against 1,000-step RK4 ODE oracle */
    uint64_t rng = 0x5059524f433933ULL;
    double max_rte_rel = 0.0;
    for (int trial = 0; trial < 24; trial++) {
        double i0 = 1.0e5 * rand_u01(&rng);
        double t1 = 1100.0 + 2400.0 * rand_u01(&rng);
        double t2 = 900.0 + 2600.0 * rand_u01(&rng);
        double wl = 0.42 + 1.80 * rand_u01(&rng);
        double ka1 = 0.1 + 3.5 * rand_u01(&rng), ks1 = 0.05 + 2.5 * rand_u01(&rng);
        double ka2 = 0.1 + 3.5 * rand_u01(&rng), ks2 = 0.05 + 2.5 * rand_u01(&rng);
        double l1 = 0.05 + 0.45 * rand_u01(&rng), l2 = 0.05 + 0.45 * rand_u01(&rng);

        double mid_i = 0.0, tr1 = 0.0, out_i = 0.0, tr2 = 0.0;
        if (cpr_rte_slab_exact(i0, t1, wl, ka1, ks1, l1, &mid_i, &tr1) != 0 ||
            cpr_rte_slab_exact(mid_i, t2, wl, ka2, ks2, l2, &out_i, &tr2) != 0) {
            fprintf(stderr, "FAIL: cpr_rte_slab_exact trial %d\n", trial);
            return 1;
        }
        double b1 = cpr_planck_spectral(wl, t1);
        double b2 = cpr_planck_spectral(wl, t2);
        double rk_mid = oracle_rk4_rte(i0, b1, ka1, ks1, l1, 600);
        double rk_out = oracle_rk4_rte(rk_mid, b2, ka2, ks2, l2, 600);
        double rel = fabs(out_i - rk_out) / (1.0 + fabs(rk_out));
        if (rel > max_rte_rel) max_rte_rel = rel;

        /* Passive Kirchhoff envelope: if i0 == 0, out_i <= max(b1, b2) */
        double i_zero0 = 0.0, i_zero1 = 0.0, tr_tmp = 0.0;
        if (cpr_rte_slab_exact(0.0, t1, wl, ka1, ks1, l1, &i_zero0, &tr_tmp) != 0 ||
            cpr_rte_slab_exact(i_zero0, t2, wl, ka2, ks2, l2, &i_zero1, &tr_tmp) != 0) return 1;
        double b_max = b1 > b2 ? b1 : b2;
        if (i_zero1 > b_max * (1.0 + 1e-12)) {
            fprintf(stderr, "FAIL: Kirchhoff passive blackbody bound exceeded\n");
            return 1;
        }
    }
    if (max_rte_rel > 1e-9) {
        fprintf(stderr, "FAIL: RTE vs RK4 oracle rel=%.3e\n", max_rte_rel);
        return 1;
    }

    /* 3. Reactive staggered MAC combustion + Poisson divergence projection on 12x12 grid */
    const int N = 12;
    double u[12 * 13] = {0}, v[13 * 12] = {0}, fuel[144] = {0}, prod[144] = {0}, temp[144] = {0};
    for (int j = 0; j < N; j++) {
        for (int i = 0; i < N; i++) {
            int c = j * N + i;
            double r2 = ((double)i - 5.5) * ((double)i - 5.5) + ((double)j - 2.5) * ((double)j - 2.5);
            fuel[c] = (r2 < 7.0) ? 0.90 : 0.12;
            prod[c] = 0.04;
            temp[c] = (r2 < 5.5) ? 1850.0 : 300.0;
        }
    }
    /* Inject non-solenoidal radial expansion disturbance before projection */
    for (int j = 1; j < N - 1; j++) {
        for (int i = 1; i < N; i++) {
            u[j * (N + 1) + i] = 0.35 * sin(0.5 * (double)i) * cos(0.4 * (double)j);
        }
    }
    cpr_PyroStepReport mrep;
    if (cpr_step_reactive_mac2d(N, 0.0625, 0.022, u, v, fuel, prod, temp, &mrep) != 0) {
        fprintf(stderr, "FAIL: cpr_step_reactive_mac2d\n");
        return 1;
    }
    if (mrep.mass_err > 1e-13 || !(mrep.pre_div_inf > 0.5) || !(mrep.post_div_inf < 1e-10) || !(mrep.mean_plume_vy > 0.0)) {
        fprintf(stderr, "FAIL: MAC invariants mass_err=%.3e pre_div=%.3e post_div=%.3e vy=%.4f\n",
                mrep.mass_err, mrep.pre_div_inf, mrep.post_div_inf, mrep.mean_plume_vy);
        return 1;
    }

    /* 4. negative_control: altered unphysical parameters (T <= 0, negative kappa_a active gain, negative fuel) must be refused */
    double io_nc = 0.0, tr_nc = 0.0;
    cpr_BlackbodyReport bb_nc;
    if (cpr_planck_spectral(0.55, -100.0) >= 0.0 ||
        cpr_blackbody_laws(0.0, &bb_nc) == 0 ||
        cpr_rte_slab_exact(1.0, 1800.0, 0.65, -0.25, 0.5, 0.2, &io_nc, &tr_nc) == 0 ||
        cpr_rte_slab_exact(1.0, 1800.0, 0.65, 0.5, 0.5, -0.1, &io_nc, &tr_nc) == 0) {
        fprintf(stderr, "FAIL: negative_control failed to refuse unphysical RTE/Planck inputs\n");
        return 1;
    }
    fuel[7] = -0.05;
    if (cpr_step_reactive_mac2d(N, 0.0625, 0.02, u, v, fuel, prod, temp, &mrep) == 0) {
        fprintf(stderr, "FAIL: negative_control failed to refuse altered negative species mass\n");
        return 1;
    }

    /* 5. Deterministic universal composition port check */
    double px[4] = {0.45, 0.20, -0.10, 0.60};
    double py1[6] = {0}, py2[6] = {0};
    double px_alt[4] = {-0.75, 0.80, 0.40, -0.30};
    double py_alt[6] = {0};
    if (cpr_port(px, 4, py1, 6) != 6 || cpr_port(px, 4, py2, 6) != 6 || cpr_port(px_alt, 4, py_alt, 6) != 6) {
        fprintf(stderr, "FAIL: cpr_port invocation\n");
        return 1;
    }
    for (int i = 0; i < 6; i++) {
        if (py1[i] != py2[i] || !isfinite(py1[i]) || !isfinite(py_alt[i])) {
            fprintf(stderr, "FAIL: cpr_port determinism at %d\n", i);
            return 1;
        }
    }

    printf("CONTINUUM_PYRO_RTE sb_rel=%.2e wien_rel=%.2e rte_rk4_rel=%.2e mass_err=%.2e div_pre=%.2e div_post=%.2e negative_control=ok PASS\n",
           max_sb_rel, max_wien_rel, max_rte_rel, mrep.mass_err, mrep.pre_div_inf, mrep.post_div_inf);
    return 0;
}
