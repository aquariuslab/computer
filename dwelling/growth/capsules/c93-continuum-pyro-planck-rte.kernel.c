/* c93-continuum-pyro-planck-rte.kernel.c — Arrhenius combustion, staggered MAC solenoidal
 * projection, and exact Beer-Lambert-Planck blackbody radiative transfer.
 */
#include <math.h>
#include <stddef.h>

#define CPR_PI        3.14159265358979323846
#define CPR_C1_UM     1.1910429723971884e8   /* 2 * h * c^2 in W * um^4 / (m^2 * sr) */
#define CPR_C2_UMK    14387.768775039338     /* h * c / k_B in um * K */
#define CPR_SIGMA_SB  5.6703744191844294e-8  /* Stefan-Boltzmann W / (m^2 * K^4) */
#define CPR_WIEN_UMK  2897.7719551851727     /* Wien b = C2 / 4.965114231744276 in um * K */
#define CPR_MAX_N     16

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

double cpr_planck_spectral(double wl_um, double temp_k) {
    if (!isfinite(wl_um) || !isfinite(temp_k) || !(wl_um > 1e-6) || !(temp_k > 0.0)) return -1.0;
    double x = CPR_C2_UMK / (wl_um * temp_k);
    if (x > 700.0) return 0.0;
    double wl2 = wl_um * wl_um;
    double wl5 = wl2 * wl2 * wl_um;
    double denom = (x < 1e-6) ? (x * (1.0 + 0.5 * x * (1.0 + x / 3.0))) : expm1(x);
    if (!(denom > 0.0)) return 0.0;
    return CPR_C1_UM / (wl5 * denom);
}

int cpr_blackbody_laws(double temp_k, cpr_BlackbodyReport *out) {
    if (!out || !isfinite(temp_k) || !(temp_k >= 50.0) || !(temp_k <= 25000.0)) return -1;
    /* Integrate M(T) = pi * int B_lambda(lambda, T) d(lambda) in log-wavelength u = ln(lambda)
     * scaled dynamically to T so quadrature resolution is invariant across all temperatures. */
    double wl_peak_est = CPR_WIEN_UMK / temp_k;
    double u_min = log(wl_peak_est * 0.04);
    double u_max = log(wl_peak_est * 80.0);
    const int N = 512; /* even for Simpson's rule */
    double du = (u_max - u_min) / (double)N;
    double sum = 0.0;
    for (int i = 0; i <= N; i++) {
        double u = u_min + (double)i * du;
        double wl = exp(u);
        double b = cpr_planck_spectral(wl, temp_k);
        if (b < 0.0) return -2;
        double w = (i == 0 || i == N) ? 1.0 : ((i & 1) ? 4.0 : 2.0);
        sum += w * b * wl;
    }
    double exitance = CPR_PI * (du / 3.0) * sum;

    /* Golden-section search for exact spectral peak lambda_max */
    double a = wl_peak_est * 0.5;
    double b = wl_peak_est * 1.5;
    const double gr = 0.6180339887498948482;
    double c = b - gr * (b - a);
    double d = a + gr * (b - a);
    double fc = cpr_planck_spectral(c, temp_k);
    double fd = cpr_planck_spectral(d, temp_k);
    for (int it = 0; it < 64; it++) {
        if (fc > fd) {
            b = d;
            d = c;
            fd = fc;
            c = b - gr * (b - a);
            fc = cpr_planck_spectral(c, temp_k);
        } else {
            a = c;
            c = d;
            fc = fd;
            d = a + gr * (b - a);
            fd = cpr_planck_spectral(d, temp_k);
        }
    }
    double peak_wl = 0.5 * (a + b);
    out->temp_k = temp_k;
    out->exitance_w_m2 = exitance;
    out->exact_sb_w_m2 = CPR_SIGMA_SB * temp_k * temp_k * temp_k * temp_k;
    out->peak_wl_um = peak_wl;
    out->wien_product_umk = peak_wl * temp_k;
    return 0;
}

int cpr_rte_slab_exact(
    double i_in,
    double temp_k,
    double wl_um,
    double kappa_a,
    double kappa_s,
    double len_m,
    double *i_out,
    double *tr_out
) {
    if (!i_out || !tr_out) return -1;
    if (!isfinite(i_in) || !isfinite(temp_k) || !isfinite(wl_um) ||
        !isfinite(kappa_a) || !isfinite(kappa_s) || !isfinite(len_m)) return -1;
    if (i_in < 0.0 || !(temp_k > 0.0) || !(wl_um > 1e-6) ||
        kappa_a < 0.0 || kappa_s < 0.0 || len_m < 0.0) return -1;

    double b_emit = cpr_planck_spectral(wl_um, temp_k);
    if (b_emit < 0.0) return -2;

    double kappa_e = kappa_a + kappa_s;
    double tau = kappa_e * len_m;
    double tr = exp(-tau);
    double one_minus_tr = (tau < 1e-5)
        ? (tau * (1.0 - 0.5 * tau * (1.0 - tau / 3.0)))
        : -expm1(-tau);
    double source_term = (kappa_e > 1e-15)
        ? ((kappa_a / kappa_e) * b_emit * one_minus_tr)
        : (kappa_a * len_m * b_emit);

    *tr_out = tr;
    *i_out = i_in * tr + source_term;
    return 0;
}

static double cpr_max_div(int n, double h, const double *u_face, const double *v_face) {
    double max_d = 0.0;
    double inv_h = 1.0 / h;
    for (int j = 0; j < n; j++) {
        for (int i = 0; i < n; i++) {
            double u_r = u_face[j * (n + 1) + (i + 1)];
            double u_l = u_face[j * (n + 1) + i];
            double v_t = v_face[(j + 1) * n + i];
            double v_b = v_face[j * n + i];
            double d = fabs((u_r - u_l + v_t - v_b) * inv_h);
            if (d > max_d) max_d = d;
        }
    }
    return max_d;
}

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
) {
    if (!u_face || !v_face || !fuel || !prod || !temp_k || !rep) return -1;
    if (n < 4 || n > CPR_MAX_N || !isfinite(h) || !(h > 0.0) || !isfinite(dt) || !(dt > 0.0)) return -1;

    const double t_amb = 300.0;
    const double t_ign = 540.0;
    const double t_act = 1850.0;
    const double k_pre = 18.0;
    const double q_heat = 1950.0;
    const double beta_g = 0.012;

    double mass_before = 0.0;
    double mass_after = 0.0;
    double burned = 0.0;
    double t_sum = 0.0;

    for (int c = 0; c < n * n; c++) {
        if (!isfinite(fuel[c]) || !isfinite(prod[c]) || !isfinite(temp_k[c])) return -1;
        if (fuel[c] < 0.0 || prod[c] < 0.0 || !(temp_k[c] > 0.0)) return -1;
        mass_before += fuel[c] + prod[c];
        double dy = 0.0;
        if (temp_k[c] >= t_ign && fuel[c] > 0.0) {
            double rate = k_pre * exp(-t_act / temp_k[c]);
            dy = fuel[c] * (-expm1(-rate * dt));
            if (dy < 0.0) dy = 0.0;
            if (dy > fuel[c]) dy = fuel[c];
        }
        fuel[c] -= dy;
        prod[c] += dy;
        temp_k[c] += q_heat * dy;
        burned += dy;
        mass_after += fuel[c] + prod[c];
        t_sum += temp_k[c];
    }

    /* Enforce impermeable outer normal boundaries and add Boussinesq buoyancy on interior v faces */
    for (int j = 0; j < n; j++) {
        u_face[j * (n + 1) + 0] = 0.0;
        u_face[j * (n + 1) + n] = 0.0;
    }
    for (int i = 0; i < n; i++) {
        v_face[0 * n + i] = 0.0;
        v_face[n * n + i] = 0.0;
        for (int j = 1; j < n; j++) {
            double t_avg = 0.5 * (temp_k[(j - 1) * n + i] + temp_k[j * n + i]);
            if (t_avg > t_amb) {
                v_face[j * n + i] += dt * beta_g * (t_avg - t_amb);
            }
        }
    }

    double pre_div = cpr_max_div(n, h, u_face, v_face);

    /* Discrete Poisson pressure projection on staggered MAC grid (stack-allocated, zero heap) */
    double p[CPR_MAX_N * CPR_MAX_N];
    double rhs[CPR_MAX_N * CPR_MAX_N];
    for (int j = 0; j < n; j++) {
        for (int i = 0; i < n; i++) {
            int idx = j * n + i;
            p[idx] = 0.0;
            double u_r = u_face[j * (n + 1) + (i + 1)];
            double u_l = u_face[j * (n + 1) + i];
            double v_t = v_face[(j + 1) * n + i];
            double v_b = v_face[j * n + i];
            rhs[idx] = h * (u_r - u_l + v_t - v_b);
        }
    }

    const double omega = 1.65;
    for (int it = 0; it < 220; it++) {
        for (int rb = 0; rb < 2; rb++) {
            for (int j = 0; j < n; j++) {
                for (int i = 0; i < n; i++) {
                    if (((i + j) & 1) != rb) continue;
                    int deg = 0;
                    double nb_sum = 0.0;
                    if (i > 0)     { nb_sum += p[j * n + (i - 1)]; deg++; }
                    if (i + 1 < n) { nb_sum += p[j * n + (i + 1)]; deg++; }
                    if (j > 0)     { nb_sum += p[(j - 1) * n + i]; deg++; }
                    if (j + 1 < n) { nb_sum += p[(j + 1) * n + i]; deg++; }
                    if (deg > 0) {
                        double gs = (nb_sum - rhs[j * n + i]) / (double)deg;
                        p[j * n + i] += omega * (gs - p[j * n + i]);
                    }
                }
            }
        }
    }

    double inv_h = 1.0 / h;
    for (int j = 0; j < n; j++) {
        for (int i = 1; i < n; i++) {
            u_face[j * (n + 1) + i] -= (p[j * n + i] - p[j * n + (i - 1)]) * inv_h;
        }
    }
    double vy_sum = 0.0;
    int vy_cnt = 0;
    for (int j = 1; j < n; j++) {
        for (int i = 0; i < n; i++) {
            v_face[j * n + i] -= (p[j * n + i] - p[(j - 1) * n + i]) * inv_h;
            vy_sum += fabs(v_face[j * n + i]);
            vy_cnt++;
        }
    }

    rep->mass_err = fabs(mass_after - mass_before);
    rep->pre_div_inf = pre_div;
    rep->post_div_inf = cpr_max_div(n, h, u_face, v_face);
    rep->burned_mass = burned;
    rep->mean_temp_k = t_sum / (double)(n * n);
    rep->mean_plume_vy = vy_cnt > 0 ? (vy_sum / (double)vy_cnt) : 0.0;
    return 0;
}

static double cpr_round_grid(double v, double scale) {
    return floor(v * scale + 0.5) / scale;
}

int cpr_selfcheck(void) {
    cpr_BlackbodyReport b1, b2;
    if (cpr_blackbody_laws(1500.0, &b1) != 0 || cpr_blackbody_laws(3000.0, &b2) != 0) return 1;
    double ratio = b2.exitance_w_m2 / b1.exitance_w_m2;
    if (fabs(ratio - 16.0) > 5e-3) return 2;
    if (fabs(b1.wien_product_umk - CPR_WIEN_UMK) > 0.25) return 3;

    double i1 = 0.0, tr1 = 0.0, i2 = 0.0, tr2 = 0.0, i12 = 0.0, tr12 = 0.0;
    if (cpr_rte_slab_exact(1.5e6, 2200.0, 0.65, 1.8, 0.7, 0.25, &i1, &tr1) != 0) return 4;
    if (cpr_rte_slab_exact(i1, 2200.0, 0.65, 1.8, 0.7, 0.35, &i2, &tr2) != 0) return 5;
    if (cpr_rte_slab_exact(1.5e6, 2200.0, 0.65, 1.8, 0.7, 0.60, &i12, &tr12) != 0) return 6;
    if (fabs(i2 - i12) > 1e-8 * (1.0 + fabs(i12)) || fabs(tr1 * tr2 - tr12) > 1e-12) return 7;

    double u[8 * 9] = {0}, v[9 * 8] = {0}, fuel[64] = {0}, prod[64] = {0}, temp[64] = {0};
    for (int j = 0; j < 8; j++) {
        for (int i = 0; i < 8; i++) {
            int c = j * 8 + i;
            int core = (i >= 2 && i <= 5 && j >= 1 && j <= 3);
            fuel[c] = core ? 0.85 : 0.10;
            prod[c] = 0.05;
            temp[c] = core ? 1650.0 : 300.0;
        }
    }
    cpr_PyroStepReport rep;
    if (cpr_step_reactive_mac2d(8, 0.0625, 0.02, u, v, fuel, prod, temp, &rep) != 0) return 8;
    if (rep.mass_err > 1e-13 || !(rep.burned_mass > 0.0) || !(rep.post_div_inf < 1e-10)) return 9;
    return 0;
}

int cpr_port(const double *x, int n, double *y, int m) {
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i])) return -1;
    }
    double t_k = 1400.0 + 1800.0 * (0.5 + 0.5 * tanh(x[0]));
    double ka  = 0.8 + 2.4 * (0.5 + 0.5 * tanh(n >= 2 ? x[1] : 0.25));
    double ks  = 0.3 + 1.5 * (0.5 + 0.5 * tanh(n >= 3 ? x[2] : -0.15));
    double f0  = 0.35 + 0.55 * (0.5 + 0.5 * tanh(n >= 4 ? x[3] : 0.40));

    cpr_BlackbodyReport b1, b2;
    if (cpr_blackbody_laws(0.5 * t_k, &b1) != 0 || cpr_blackbody_laws(t_k, &b2) != 0) return -2;
    double sb_ratio = b2.exitance_w_m2 / b1.exitance_w_m2;
    if (fabs(sb_ratio - 16.0) > 1e-2) return -2;

    double i_out = 0.0, tr_out = 0.0;
    if (cpr_rte_slab_exact(0.0, t_k, 0.65, ka, ks, 0.40, &i_out, &tr_out) != 0) return -2;

    double u[8 * 9] = {0}, v[9 * 8] = {0}, fuel[64] = {0}, prod[64] = {0}, temp[64] = {0};
    for (int j = 0; j < 8; j++) {
        for (int i = 0; i < 8; i++) {
            int c = j * 8 + i;
            int core = (i >= 2 && i <= 5 && j >= 1 && j <= 3);
            fuel[c] = core ? f0 : 0.05;
            prod[c] = 0.0;
            temp[c] = core ? t_k : 300.0;
        }
    }
    cpr_PyroStepReport rep;
    if (cpr_step_reactive_mac2d(8, 0.0625, 0.02, u, v, fuel, prod, temp, &rep) != 0) return -2;
    if (rep.mass_err > 1e-12 || !(rep.post_div_inf < 1e-9)) return -2;

    double vals[6] = {
        cpr_round_grid(sb_ratio, 1e6),
        cpr_round_grid(b2.wien_product_umk, 1e4),
        cpr_round_grid(tr_out, 1e8),
        cpr_round_grid(i_out * 1e-6, 1e6),
        cpr_round_grid(rep.post_div_inf, 1e12),
        cpr_round_grid(rep.mean_plume_vy, 1e8)
    };
    int k = m < 6 ? m : 6;
    for (int i = 0; i < k; i++) y[i] = vals[i];
    return k;
}
