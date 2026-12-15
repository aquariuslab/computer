/* c93-mobius-half-twist-bundle.kernel.c — Z/2Z Möbius half-twist bundle & opposing-topic relaxation */
#include <math.h>
#include <stddef.h>
#define MHB_PI     3.14159265358979323846
#define MHB_TWO_PI 6.28318530717958647692
typedef struct {
    double pos[3];
    double ru[3];
    double rv[3];
    double n[3];
    double E;
    double F;
    double G;
    double K;
} mhb_Jet;
typedef struct {
    int    half_twists;
    int    stiefel_whitney_w1;
    int    boundary_components;
    double holonomy_dot_2pi;
    double holonomy_dot_4pi;
    double boundary_arc_len;
    double centerline_K;
    double double_cover_deck_err;
} mhb_BundleReport;
typedef struct {
    int    opposing_links;
    int    stiefel_whitney_w1;
    double min_inner_product;
    double orientable_frustration;
    double mobius_frustration;
    double min_operator_norm;
    double total_twist_rad;
} mhb_RelaxReport;
static void mhb_cross(const double a[3], const double b[3], double out[3]) {
    out[0] = a[1] * b[2] - a[2] * b[1];
    out[1] = a[2] * b[0] - a[0] * b[2];
    out[2] = a[0] * b[1] - a[1] * b[0];
}
static double mhb_dot(const double a[3], const double b[3]) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
static double mhb_norm(const double a[3]) {
    return sqrt(mhb_dot(a, a));
}
int mhb_eval_jet(double R, double u, double v, int k_half_twists, mhb_Jet *out) {
    if (!out || !(R > 0.0) || !isfinite(R) || !isfinite(u) || !isfinite(v)) return -1;
    double a = 0.5 * (double)k_half_twists;
    double cu = cos(u), su = sin(u);
    double ca = cos(a * u), sa = sin(a * u);
    double rho = R + v * ca;
    if (rho <= 1e-6 * R) return -2;
    out->pos[0] = rho * cu;
    out->pos[1] = rho * su;
    out->pos[2] = v * sa;
    double drho_u = -a * v * sa;
    out->ru[0] = drho_u * cu - rho * su;
    out->ru[1] = drho_u * su + rho * cu;
    out->ru[2] = a * v * ca;
    out->rv[0] = ca * cu;
    out->rv[1] = ca * su;
    out->rv[2] = sa;
    double cr[3] = {0.0, 0.0, 0.0};
    mhb_cross(out->ru, out->rv, cr);
    double len = mhb_norm(cr);
    if (!(len > 1e-12)) return -2;
    out->n[0] = cr[0] / len;
    out->n[1] = cr[1] / len;
    out->n[2] = cr[2] / len;
    out->E = mhb_dot(out->ru, out->ru);
    out->F = mhb_dot(out->ru, out->rv);
    out->G = mhb_dot(out->rv, out->rv);
    double d2rho_uu = -a * a * v * ca;
    double ruu[3] = {
        (d2rho_uu - rho) * cu - 2.0 * drho_u * su,
        (d2rho_uu - rho) * su + 2.0 * drho_u * cu,
        -a * a * v * sa
    };
    double ruv[3] = {
        -a * sa * cu - ca * su,
        -a * sa * su + ca * cu,
        a * ca
    };
    double L = mhb_dot(ruu, out->n);
    double M = mhb_dot(ruv, out->n);
    double denom = out->E * out->G - out->F * out->F;
    if (!(denom > 1e-18)) return -2;
    (void)L;
    out->K = -(M * M) / denom;
    return 0;
}
static int mhb_transport_normal(double R, int k_half_twists, double u_end, int steps, double n0_out[3], double nend_out[3]) {
    if (steps < 16) return -1;
    mhb_Jet j0;
    if (mhb_eval_jet(R, 0.0, 0.0, k_half_twists, &j0) != 0) return -2;
    double cur[3] = {j0.n[0], j0.n[1], j0.n[2]};
    n0_out[0] = cur[0]; n0_out[1] = cur[1]; n0_out[2] = cur[2];
    for (int s = 1; s <= steps; s++) {
        double u = u_end * ((double)s / (double)steps);
        mhb_Jet js;
        if (mhb_eval_jet(R, u, 0.0, k_half_twists, &js) != 0) return -2;
        double sgn = mhb_dot(cur, js.n) >= 0.0 ? 1.0 : -1.0;
        cur[0] = sgn * js.n[0];
        cur[1] = sgn * js.n[1];
        cur[2] = sgn * js.n[2];
    }
    nend_out[0] = cur[0]; nend_out[1] = cur[1]; nend_out[2] = cur[2];
    return 0;
}
int mhb_analyze_bundle(double R, double half_width, int k_half_twists, mhb_BundleReport *rep) {
    if (!rep || !(R > 0.0) || !(half_width > 0.0) || !(half_width < 0.85 * R)) return -1;
    if (k_half_twists < -12 || k_half_twists > 12) return -1;
    int odd = (k_half_twists & 1) != 0 ? 1 : 0;
    double n0[3] = {0.0, 0.0, 0.0};
    double n2pi[3] = {0.0, 0.0, 0.0};
    double n4pi[3] = {0.0, 0.0, 0.0};
    if (mhb_transport_normal(R, k_half_twists, MHB_TWO_PI, 512, n0, n2pi) != 0) return -2;
    if (mhb_transport_normal(R, k_half_twists, 2.0 * MHB_TWO_PI, 1024, n0, n4pi) != 0) return -2;
    double dot2 = mhb_dot(n0, n2pi);
    double dot4 = mhb_dot(n0, n4pi);
    mhb_Jet b0, b2pi_same, b2pi_opp;
    if (mhb_eval_jet(R, 0.0, half_width, k_half_twists, &b0) != 0) return -2;
    if (mhb_eval_jet(R, MHB_TWO_PI, half_width, k_half_twists, &b2pi_same) != 0) return -2;
    if (mhb_eval_jet(R, 0.0, -half_width, k_half_twists, &b2pi_opp) != 0) return -2;
    double d_same[3] = {b2pi_same.pos[0] - b0.pos[0], b2pi_same.pos[1] - b0.pos[1], b2pi_same.pos[2] - b0.pos[2]};
    double d_opp[3]  = {b2pi_same.pos[0] - b2pi_opp.pos[0], b2pi_same.pos[1] - b2pi_opp.pos[1], b2pi_same.pos[2] - b2pi_opp.pos[2]};
    int bcomp = (mhb_norm(d_opp) < 1e-9 && mhb_norm(d_same) > half_width) ? 1 : 2;
    double u_loop = (bcomp == 1) ? (2.0 * MHB_TWO_PI) : MHB_TWO_PI;
    int N_arc = 512;
    double du = u_loop / (double)N_arc;
    double arc = 0.0;
    for (int i = 0; i < N_arc; i++) {
        double u = ((double)i + 0.5) * du;
        mhb_Jet jb;
        if (mhb_eval_jet(R, u, half_width, k_half_twists, &jb) != 0) return -2;
        arc += sqrt(jb.E) * du;
    }
    mhb_Jet jc;
    if (mhb_eval_jet(R, 0.0, 0.0, k_half_twists, &jc) != 0) return -2;
    double max_deck = 0.0;
    for (int s = 0; s < 16; s++) {
        double u = MHB_TWO_PI * ((double)s / 16.0);
        double v = half_width * (0.5 - (double)(s % 5) * 0.25);
        mhb_Jet j1, j2;
        if (mhb_eval_jet(R, u, v, k_half_twists, &j1) != 0) return -2;
        if (mhb_eval_jet(R, u + MHB_TWO_PI, odd ? -v : v, k_half_twists, &j2) != 0) return -2;
        double diff[3] = {j1.pos[0] - j2.pos[0], j1.pos[1] - j2.pos[1], j1.pos[2] - j2.pos[2]};
        double err = mhb_norm(diff);
        if (err > max_deck) max_deck = err;
    }
    rep->half_twists = k_half_twists;
    rep->stiefel_whitney_w1 = (dot2 < 0.0) ? 1 : 0;
    rep->boundary_components = bcomp;
    rep->holonomy_dot_2pi = dot2;
    rep->holonomy_dot_4pi = dot4;
    rep->boundary_arc_len = arc;
    rep->centerline_K = jc.K;
    rep->double_cover_deck_err = max_deck;
    return 0;
}
static int mhb_unit_dot(const double *a, const double *b, int dim, double *ip_out) {
    double na2 = 0.0, nb2 = 0.0, dot = 0.0;
    for (int d = 0; d < dim; d++) {
        if (!isfinite(a[d]) || !isfinite(b[d])) return -1;
        na2 += a[d] * a[d];
        nb2 += b[d] * b[d];
        dot += a[d] * b[d];
    }
    if (na2 <= 1e-18 || nb2 <= 1e-18) return -1;
    double ip = dot / sqrt(na2 * nb2);
    if (ip > 1.0) ip = 1.0;
    if (ip < -1.0) ip = -1.0;
    *ip_out = ip;
    return 0;
}

static double mhb_ring15_ground_energy(const double edge_sigma[15], int steps, double *min_norm_out) {
    const int N = 15;
    double psi[15], nxt[15];
    for (int i = 0; i < N; i++) {
        psi[i] = 1.0 + 0.25 * cos(MHB_TWO_PI * (double)i / (double)N) + 0.15 * sin(MHB_TWO_PI * (double)i / (double)N);
    }
    for (int s = 0; s < steps; s++) {
        double nrm2 = 0.0;
        for (int i = 0; i < N; i++) {
            int im = (i + N - 1) % N;
            int ip1 = (i + 1) % N;
            /* Damped Jacobi step (I - 0.35 L_sigma) converges cleanly to ground eigenvector of L_sigma */
            nxt[i] = 0.30 * psi[i] + 0.35 * (edge_sigma[im] * psi[im] + edge_sigma[i] * psi[ip1]);
            nrm2 += nxt[i] * nxt[i];
        }
        double scale = (nrm2 > 1e-24) ? sqrt((double)N / nrm2) : 1.0;
        for (int i = 0; i < N; i++) psi[i] = nxt[i] * scale;
    }
    double energy = 0.0;
    double min_n = 1e9;
    for (int i = 0; i < N; i++) {
        int ip1 = (i + 1) % N;
        double d = psi[i] - edge_sigma[i] * psi[ip1];
        energy += 0.5 * d * d;
        double a = fabs(psi[i]);
        if (a < min_n) min_n = a;
    }
    /* Rayleigh quotient E / N = 0.5 * lambda_min(L_sigma) on unit-mean-square normalized psi */
    *min_norm_out = min_n;
    return (2.0 * energy) / (double)N;
}

int mhb_relax_twisted_cycle3(
    const double *u_a,
    const double *u_b,
    const double *u_c,
    int dim,
    int steps,
    mhb_RelaxReport *out
) {
    if (!u_a || !u_b || !u_c || !out || dim < 2 || dim > 32 || steps < 32) return -1;
    double ip_ab = 0.0, ip_bc = 0.0, ip_ca = 0.0;
    if (mhb_unit_dot(u_a, u_b, dim, &ip_ab) != 0) return -1;
    if (mhb_unit_dot(u_b, u_c, dim, &ip_bc) != 0) return -1;
    if (mhb_unit_dot(u_c, u_a, dim, &ip_ca) != 0) return -1;

    double s_ab = (ip_ab < 0.0) ? -1.0 : 1.0;
    double s_bc = (ip_bc < 0.0) ? -1.0 : 1.0;
    double s_ca = (ip_ca < 0.0) ? -1.0 : 1.0;
    int opp = (ip_ab < 0.0 ? 1 : 0) + (ip_bc < 0.0 ? 1 : 0) + (ip_ca < 0.0 ? 1 : 0);
    int w1 = (s_ab * s_bc * s_ca < 0.0) ? 1 : 0;

    /* Subdivide 3-operator cycle into N = 15 ring (stations at 0, 5, 10; transition edges 4->5, 9->10, 14->0) */
    double sig_raw[15], sig_mobius[15];
    for (int i = 0; i < 15; i++) {
        sig_raw[i] = 1.0;
        sig_mobius[i] = 1.0;
    }
    sig_raw[4]  = s_ab;
    sig_raw[9]  = s_bc;
    sig_raw[14] = s_ca;

    sig_mobius[4]  = s_ab;
    sig_mobius[9]  = s_bc;
    /* Tensor with single-seam Möbius bundle M (holonomy -1 at seam 14->0 ONLY when w_1 == 1) */
    sig_mobius[14] = (w1 == 1) ? (-s_ca) : s_ca;

    double min_norm_raw = 0.0, min_norm_mob = 0.0;
    double lam_orient = mhb_ring15_ground_energy(sig_raw, steps, &min_norm_raw);
    double lam_mobius = mhb_ring15_ground_energy(sig_mobius, steps, &min_norm_mob);

    double min_ip = ip_ab;
    if (ip_bc < min_ip) min_ip = ip_bc;
    if (ip_ca < min_ip) min_ip = ip_ca;

    out->opposing_links = opp;
    out->stiefel_whitney_w1 = w1;
    out->min_inner_product = min_ip;
    out->orientable_frustration = lam_orient;
    out->mobius_frustration = lam_mobius;
    out->min_operator_norm = min_norm_mob;
    out->total_twist_rad = (w1 == 1) ? MHB_PI : 0.0;
    return 0;
}
int mhb_selfcheck(void) {
    mhb_BundleReport m1, m2;
    if (mhb_analyze_bundle(1.0, 0.35, 1, &m1) != 0) return 1;
    if (m1.stiefel_whitney_w1 != 1 || m1.boundary_components != 1) return 2;
    if (fabs(m1.holonomy_dot_2pi + 1.0) > 1e-9 || fabs(m1.holonomy_dot_4pi - 1.0) > 1e-9) return 3;
    if (fabs(m1.centerline_K + 0.25) > 1e-9) return 4;
    if (m1.double_cover_deck_err > 1e-11) return 5;
    if (mhb_analyze_bundle(1.0, 0.35, 2, &m2) != 0) return 6;
    if (m2.stiefel_whitney_w1 != 0 || m2.boundary_components != 2) return 7;
    if (fabs(m2.holonomy_dot_2pi - 1.0) > 1e-9) return 8;
    return 0;
}
int mhb_port(const double *x, int n, double *y, int m) {
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i])) return -1;
    }
    double R = 0.6 + 0.8 * (0.5 + 0.5 * tanh(x[0]));
    double W = (n >= 2 ? (0.15 + 0.28 * (0.5 + 0.5 * tanh(x[1]))) : 0.32) * R;
    int k = (n >= 3) ? (1 + 2 * ((int)floor(fabs(x[2])) % 3)) : 1;
    if (n >= 4 && x[3] < -0.5) k = 2;
    mhb_BundleReport rep;
    if (mhb_analyze_bundle(R, W, k, &rep) != 0) return -2;
    if (fabs(rep.holonomy_dot_4pi - 1.0) > 1e-8) return -2;
    double vals[6] = {
        (double)rep.stiefel_whitney_w1,
        (double)rep.boundary_components,
        rep.holonomy_dot_2pi,
        rep.holonomy_dot_4pi,
        rep.centerline_K,
        rep.boundary_arc_len
    };
    int out_n = m < 6 ? m : 6;
    for (int i = 0; i < out_n; i++) y[i] = vals[i];
    return out_n;
}
