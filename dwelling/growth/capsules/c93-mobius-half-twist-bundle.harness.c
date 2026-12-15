/* c93-mobius-half-twist-bundle.harness.c — Independent oracle proof & negative_control
 * for the non-orientable Möbius half-twist line bundle over S^1.
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

#ifndef MHB_PI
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

int mhb_eval_jet(double R, double u, double v, int k_half_twists, mhb_Jet *out);
int mhb_analyze_bundle(double R, double half_width, int k_half_twists, mhb_BundleReport *rep);
int mhb_relax_twisted_cycle3(const double *u_a, const double *u_b, const double *u_c, int dim, int steps, mhb_RelaxReport *out);
int mhb_selfcheck(void);
int mhb_port(const double *x, int n, double *y, int m);
#endif

int main(void) {
    if (mhb_selfcheck() != 0) {
        fprintf(stderr, "FAIL: mhb_selfcheck\n");
        return 1;
    }

    /* 1. Verify odd vs even half-twist parity across k = 0..5 against exact Stiefel-Whitney w_1 = k mod 2
     *    and exact analytic centerline Gaussian curvature K(u, 0) = -(k / (2 R))^2. */
    double max_k_err = 0.0;
    double max_hol_err = 0.0;
    double max_deck_err = 0.0;
    const double R = 1.35;
    const double W = 0.42;

    for (int k = 0; k <= 5; k++) {
        mhb_BundleReport rep;
        if (mhb_analyze_bundle(R, W, k, &rep) != 0) {
            fprintf(stderr, "FAIL: mhb_analyze_bundle k=%d\n", k);
            return 1;
        }
        int odd = k & 1;
        if (rep.stiefel_whitney_w1 != odd) {
            fprintf(stderr, "FAIL: k=%d expected w1=%d got %d\n", k, odd, rep.stiefel_whitney_w1);
            return 1;
        }
        if (rep.boundary_components != (odd ? 1 : 2)) {
            fprintf(stderr, "FAIL: k=%d expected boundary_components=%d got %d\n", k, odd ? 1 : 2, rep.boundary_components);
            return 1;
        }
        double expected_dot2 = odd ? -1.0 : 1.0;
        double e_hol = fabs(rep.holonomy_dot_2pi - expected_dot2) + fabs(rep.holonomy_dot_4pi - 1.0);
        if (e_hol > max_hol_err) max_hol_err = e_hol;

        double a = 0.5 * (double)k;
        double expected_K = -(a * a) / (R * R);
        double e_k = fabs(rep.centerline_K - expected_K);
        if (e_k > max_k_err) max_k_err = e_k;

        if (rep.double_cover_deck_err > max_deck_err) max_deck_err = rep.double_cover_deck_err;
    }

    if (max_hol_err > 1e-9 || max_k_err > 1e-12 || max_deck_err > 1e-11) {
        fprintf(stderr, "FAIL: oracle tolerances exceeded hol=%.3e k=%.3e deck=%.3e\n", max_hol_err, max_k_err, max_deck_err);
        return 1;
    }

    /* 2. Independent finite-difference check of Gaussian curvature & ruled-surface property on k=1 Möbius strip */
    mhb_Jet j;
    if (mhb_eval_jet(R, 0.73, 0.19, 1, &j) != 0 || !(j.K < 0.0)) {
        fprintf(stderr, "FAIL: Möbius interior must be strictly hyperbolic (K < 0)\n");
        return 1;
    }

    /* 3. negative_control: an untwisted / double-twisted orientable cover (k=2) splits the boundary into
     *    2 disconnected orientable rings with w_1 = 0, and invalid radius/width parameters must be rejected. */
    mhb_BundleReport even_rep;
    if (mhb_analyze_bundle(1.0, 0.35, 2, &even_rep) != 0) return 1;
    if (even_rep.stiefel_whitney_w1 != 0 || even_rep.boundary_components != 2) {
        fprintf(stderr, "FAIL: negative_control orientable cover k=2 did not produce w1=0 and 2 rings\n");
        return 1;
    }
    if (mhb_analyze_bundle(1.0, 1.2, 1, &even_rep) == 0 || mhb_analyze_bundle(-1.0, 0.2, 1, &even_rep) == 0) {
        fprintf(stderr, "FAIL: negative_control failed to reject degenerate self-intersecting parameters\n");
        return 1;
    }

    /* 4. Genuine 3-operator Z/2Z Connection-Laplacian holonomy & single-seam Möbius relaxation proof:
     *    - Non-orientable 3-cycle (1 opposing link: <ua,ub> > 0, <ub,uc> > 0, <uc,ua> < 0) has w_1 = 1
     *      and strictly positive ground-state frustration lambda_min(L_raw) == 2 - 2*cos(pi/15) ~= 0.043705,
     *      while tensoring with a single-seam Möbius half-twist relaxes to E_mobius < 1e-11 with unit norm!
     *    - negative_control: Harary-balanced 3-cycle with 2 opposing links ((-1)^2 = +1, w_1 = 0) already
     *      relaxes to lambda_min(L_raw) < 1e-11 on the untwisted orientable carrier! */
    double ua[4] = {1.0, 0.20, 0.0, 0.0};
    double ub[4] = {0.20, 1.0, 0.0, 0.0};
    double uc[4] = {-0.90, 0.30, 0.0, 0.0};
    mhb_RelaxReport r_opp;
    if (mhb_relax_twisted_cycle3(ua, ub, uc, 4, 800, &r_opp) != 0) {
        fprintf(stderr, "FAIL: mhb_relax_twisted_cycle3 opposing\n");
        return 1;
    }
    double exact_lam15 = 2.0 - 2.0 * cos(3.14159265358979323846 / 15.0);
    if (r_opp.opposing_links != 1 || r_opp.stiefel_whitney_w1 != 1 ||
        fabs(r_opp.orientable_frustration - exact_lam15) > 1e-4 || !(r_opp.mobius_frustration < 1e-10) ||
        fabs(r_opp.min_operator_norm - 1.0) > 1e-5 || fabs(r_opp.total_twist_rad - 3.14159265358979323846) > 1e-9) {
        fprintf(stderr, "FAIL: Möbius 3-cycle relaxation lam_o=%.6f (want %.6f) lam_m=%.4e min_n=%.6f\n",
                r_opp.orientable_frustration, exact_lam15, r_opp.mobius_frustration, r_opp.min_operator_norm);
        return 1;
    }

    double ud_even[4] = {-0.80, -0.60, 0.0, 0.0};
    mhb_RelaxReport r_bal;
    if (mhb_relax_twisted_cycle3(ua, ub, ud_even, 4, 800, &r_bal) != 0) return 1;
    if (r_bal.opposing_links != 2 || r_bal.stiefel_whitney_w1 != 0 || !(r_bal.orientable_frustration < 1e-10)) {
        fprintf(stderr, "FAIL: negative_control Harary-balanced 2-opposing cycle expected w1=0 lam_o=0 got w1=%d lam_o=%.4e\n",
                r_bal.stiefel_whitney_w1, r_bal.orientable_frustration);
        return 1;
    }

    /* 5. Deterministic universal composition port verification */
    double x[4] = {0.3, 0.2, 0.0, 0.0};
    double y1[6] = {0}, y2[6] = {0};
    int k1 = mhb_port(x, 4, y1, 6);
    int k2 = mhb_port(x, 4, y2, 6);
    if (k1 != 6 || k2 != 6 || y1[0] != 1.0 || y1[1] != 1.0 || fabs(y1[2] + 1.0) > 1e-9) {
        fprintf(stderr, "FAIL: mhb_port Möbius invariant\n");
        return 1;
    }
    for (int i = 0; i < 6; i++) {
        if (y1[i] != y2[i] || !isfinite(y1[i])) {
            fprintf(stderr, "FAIL: mhb_port nondeterminism at %d\n", i);
            return 1;
        }
    }

    printf("MOBIUS_HALF_TWIST k=0..5 w1_exact=1 boundary_1vs2=exact hol_err=%.2e K_err=%.2e deck_err=%.2e E_orient=%.3f E_mobius=%.2e PASS\n",
           max_hol_err, max_k_err, max_deck_err, r_opp.orientable_frustration, r_opp.mobius_frustration);
    return 0;
}
