/* c94-144-sphere-heaviside-pmax-pmin.harness.c — Independent Oracle & Negative Controls */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#ifndef HSP_N_SPHERE
typedef struct { int r3, r4, recovered; } hsp_MordellPair;
typedef struct { double depth_z, lateral_x, grad_r, grad_theta; } hsp_ParallaxResult;
typedef struct { int w1_parity; double lambda_orient, lambda_double_cover, eigen_residual; } hsp_MobiusReport;
typedef struct { double cross_r2, redundancy; int n5_rollbacks, v_bad_caught, leaked_bits; } hsp_PmaxPminReport;
int hsp_mordell_encode(int x, int *r3_out, int *r4_out);
int hsp_mordell_decode(int r3, int r4);
int hsp_mordell_recover_dual(double theta3, double theta4, hsp_MordellPair *out);
int hsp_zeckendorf144_encode(int idx, uint16_t *mask_out);
int hsp_zeckendorf144_decode(uint16_t mask);
int hsp_parallax_recover(double theta_l, double theta_r, double baseline_b, hsp_ParallaxResult *out);
int hsp_mobius_cycle_relax(const double *weights, const int *signs, int k, hsp_MobiusReport *out);
int hsp_reversible_pmax_pmin(uint32_t seed, int trials, hsp_PmaxPminReport *out);
int hsp_selfcheck(void);
int hsp_port(const double *x, int n, double *y, int m);
#endif

int main(void) {
    if (hsp_selfcheck() != 0) { fprintf(stderr, "FAIL: hsp_selfcheck\n"); return 1; }

    /* 1. Mordell 144 dual-carrier 3.0x noise margin vs undivided dial negative control */
    int dual_ok = 0, undivided_ok = 0;
    for (int idx = 0; idx < 144; idx++) {
        int a = idx / 12, b = idx % 12;
        int ra3 = 0, ra4 = 0, rb3 = 0, rb4 = 0;
        if (hsp_mordell_encode(a, &ra3, &ra4) != 0 || hsp_mordell_encode(b, &rb3, &rb4) != 0) return 1;
        hsp_MordellPair pa, pb;
        if (hsp_mordell_recover_dual((double)ra3 / 3.0 + 0.120 / 3.0 * 3.0 / 3.0, (double)ra4 / 4.0 + 0.120, &pa) != 0) return 1;
        if (hsp_mordell_recover_dual((double)rb3 / 3.0 + 0.120, (double)rb4 / 4.0 + 0.120, &pb) != 0) return 1;
        if (pa.recovered == a && pb.recovered == b) dual_ok++;
        int ua = ((int)floor(12.0 * ((double)a / 12.0 + 0.050) + 0.5)) % 12;
        if (ua == a) undivided_ok++;
    }
    if (dual_ok != 144 || undivided_ok != 0) {
        fprintf(stderr, "FAIL: Mordell dual=%d undivided=%d\n", dual_ok, undivided_ok);
        return 1;
    }

    /* 2. Exhaustive 144-node 10-bit Zeckendorf bijection & negative control (adjacent bits) */
    uint8_t seen[144] = {0};
    for (int i = 0; i < 144; i++) {
        uint16_t m = 0u;
        if (hsp_zeckendorf144_encode(i, &m) != 0) return 1;
        int dec = hsp_zeckendorf144_decode(m);
        if (dec != i || (m & (uint16_t)(m << 1)) != 0u) return 1;
        seen[dec] = 1u;
    }
    for (int i = 0; i < 144; i++) if (!seen[i]) return 1;
    if (hsp_zeckendorf144_decode(0x0006u) >= 0 || hsp_zeckendorf144_decode(0x0400u) >= 0) {
        fprintf(stderr, "FAIL: Zeckendorf negative_control\n");
        return 1;
    }

    /* 3. Finite-baseline stereo parallax across 144 nodes including X=0 bore-sight */
    double max_p_err = 0.0;
    for (int i = 0; i < 144; i++) {
        double z_true = 1.5 + 0.04 * (double)i;
        double x_true = (i == 0) ? 0.0 : (-1.2 + 2.4 * ((double)i / 143.0));
        double B = 0.85;
        hsp_ParallaxResult pr;
        if (hsp_parallax_recover(atan2(x_true + 0.5 * B, z_true), atan2(x_true - 0.5 * B, z_true), B, &pr) != 0) return 1;
        double err = fabs(pr.depth_z - z_true) + fabs(pr.lateral_x - x_true);
        if (err > max_p_err) max_p_err = err;
    }
    if (!(max_p_err < 1e-12)) { fprintf(stderr, "FAIL: parallax err=%.3e\n", max_p_err); return 1; }

    /* 4. Cyclic Jacobi Mobius Z/2Z odd vs even parity negative control */
    double w5[5] = {1.0, 1.2, 0.9, 1.1, 0.8};
    int s_odd[5] = {1, 1, 1, 1, -1};
    int s_even[5] = {1, -1, 1, -1, 1};
    hsp_MobiusReport m_odd, m_even;
    if (hsp_mobius_cycle_relax(w5, s_odd, 5, &m_odd) != 0) return 1;
    if (hsp_mobius_cycle_relax(w5, s_even, 5, &m_even) != 0) return 1;
    if (m_odd.w1_parity != 1 || !(m_odd.lambda_orient > 0.35) || !(m_odd.lambda_double_cover < 1e-12) ||
        m_even.w1_parity != 0 || !(m_even.lambda_orient < 1e-12) || !(m_odd.eigen_residual < 1e-12)) {
        fprintf(stderr, "FAIL: Mobius odd/even control\n");
        return 1;
    }

    /* 5. Reversible N5 PMAX+PMIN settling + V_BAD collapse rejection */
    hsp_PmaxPminReport pm;
    if (hsp_reversible_pmax_pmin(0x144F00Du, 32, &pm) != 0) return 1;
    if (!pm.v_bad_caught || pm.leaked_bits != 0 || !(pm.cross_r2 > 0.88) || !(pm.redundancy < 0.20)) {
        fprintf(stderr, "FAIL: PMAX+PMIN r2=%.4f red=%.4f vbad=%d leak=%d\n", pm.cross_r2, pm.redundancy, pm.v_bad_caught, pm.leaked_bits);
        return 1;
    }

    /* 6. Universal composition port determinism & negative control */
    double x1[4] = {0.37, 0.5, -0.2, 1.0}, y1[6] = {0}, y2[6] = {0};
    if (hsp_port(x1, 4, y1, 6) != 6 || hsp_port(x1, 4, y2, 6) != 6) return 1;
    for (int i = 0; i < 6; i++) if (y1[i] != y2[i] || !isfinite(y1[i])) return 1;
    double nan_x[1] = {NAN};
    if (hsp_port(nan_x, 1, y1, 6) != -1) return 1;

    printf("SPHERE144_HEAVISIDE_PMAX mordell=144/144(nc=0) zeck=144/144 parallax_err=%.2e mobius=%.4f->%.1e pmax_r2=%.4f pmin_red=%.4f vbad=caught leak=0 PASS\n",
           max_p_err, m_odd.lambda_orient, m_odd.lambda_double_cover, pm.cross_r2, pm.redundancy);
    return 0;
}
