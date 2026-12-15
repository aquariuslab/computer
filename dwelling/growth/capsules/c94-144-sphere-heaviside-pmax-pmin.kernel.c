/* c94-144-sphere-heaviside-pmax-pmin.kernel.c — 144-Sphere Mordell-Zeckendorf Polar Parallax,
 * Jacobi Z/2Z Mobius Connection-Laplacian, and Reversible N5 PMAX+PMIN Settling. Pure C11. */
#include <math.h>
#include <stddef.h>
#include <stdint.h>

#define HSP_PI 3.14159265358979323846
#define HSP_TWO_PI 6.28318530717958647692
#define HSP_N_SPHERE 144

static const uint16_t HSP_FIB[10] = {1u, 2u, 3u, 5u, 8u, 13u, 21u, 34u, 55u, 89u};

typedef struct { int r3, r4, recovered; } hsp_MordellPair;
typedef struct { double depth_z, lateral_x, grad_r, grad_theta; } hsp_ParallaxResult;
typedef struct { int w1_parity; double lambda_orient, lambda_double_cover, eigen_residual; } hsp_MobiusReport;
typedef struct { double cross_r2, redundancy; int n5_rollbacks, v_bad_caught, leaked_bits; } hsp_PmaxPminReport;

int hsp_mordell_encode(int x, int *r3_out, int *r4_out) {
    if (!r3_out || !r4_out || x < 0 || x >= 12) return -1;
    *r3_out = x % 3;
    *r4_out = x % 4;
    return 0;
}

int hsp_mordell_decode(int r3, int r4) {
    if (r3 < 0 || r3 >= 3 || r4 < 0 || r4 >= 4) return -1;
    return (4 * r3 + 9 * r4) % 12;
}

int hsp_mordell_recover_dual(double theta3, double theta4, hsp_MordellPair *out) {
    if (!out || !isfinite(theta3) || !isfinite(theta4)) return -1;
    int r3 = ((int)floor(3.0 * theta3 + 0.5)) % 3;
    int r4 = ((int)floor(4.0 * theta4 + 0.5)) % 4;
    if (r3 < 0) r3 += 3;
    if (r4 < 0) r4 += 4;
    out->r3 = r3;
    out->r4 = r4;
    out->recovered = hsp_mordell_decode(r3, r4);
    return 0;
}

int hsp_zeckendorf144_encode(int idx, uint16_t *mask_out) {
    if (!mask_out || idx < 0 || idx >= HSP_N_SPHERE) return -1;
    uint16_t mask = 0u;
    int rem = idx;
    for (int i = 9; i >= 0; i--) {
        if (rem >= (int)HSP_FIB[i]) {
            mask = (uint16_t)(mask | (1u << i));
            rem -= (int)HSP_FIB[i];
            i--;
        }
    }
    if (rem != 0 || (mask & (uint16_t)(mask << 1)) != 0u) return -2;
    *mask_out = mask;
    return 0;
}

int hsp_zeckendorf144_decode(uint16_t mask) {
    if ((mask & (uint16_t)(~0x3FFu)) != 0u) return -1;
    if ((mask & (uint16_t)(mask << 1)) != 0u) return -2;
    int sum = 0;
    for (int i = 0; i < 10; i++) if (mask & (1u << i)) sum += (int)HSP_FIB[i];
    return (sum >= 0 && sum < HSP_N_SPHERE) ? sum : -2;
}

int hsp_parallax_recover(double theta_l, double theta_r, double baseline_b, hsp_ParallaxResult *out) {
    if (!out || !isfinite(theta_l) || !isfinite(theta_r) || !isfinite(baseline_b)) return -1;
    if (!(baseline_b > 0.0) || fabs(theta_l) >= 1.56 || fabs(theta_r) >= 1.56) return -1;
    double tl = tan(theta_l), tr = tan(theta_r), denom = tl - tr;
    if (!(denom > 1e-12)) return -2;
    double z = baseline_b / denom;
    double x = 0.5 * z * (tl + tr);
    double r = hypot(x, z);
    if (!(r > 1e-12)) return -2;
    out->depth_z = z;
    out->lateral_x = x;
    out->grad_r = 1.0 / (r * r);
    out->grad_theta = (tl + tr) / (2.0 * r);
    return 0;
}

static int hsp_jacobi_min_eig(const double *mat, int k, double *min_eig_out, double *res_out) {
    if (!mat || !min_eig_out || !res_out || k < 2 || k > 18) return -1;
    double a[18 * 18], v[18 * 18];
    for (int i = 0; i < k * k; i++) { a[i] = mat[i]; v[i] = 0.0; }
    for (int i = 0; i < k; i++) v[i * k + i] = 1.0;
    for (int sweep = 0; sweep < 48; sweep++) {
        double max_off = 0.0;
        for (int p = 0; p < k; p++)
            for (int q = p + 1; q < k; q++) {
                double val = fabs(a[p * k + q]);
                if (val > max_off) max_off = val;
            }
        if (max_off < 1e-14) break;
        for (int p = 0; p < k; p++) {
            for (int q = p + 1; q < k; q++) {
                double apq = a[p * k + q];
                if (fabs(apq) < 1e-15) continue;
                double app = a[p * k + p], aqq = a[q * k + q];
                double tau = (aqq - app) / (2.0 * apq);
                double t = (tau >= 0.0) ? (1.0 / (tau + hypot(1.0, tau))) : (-1.0 / (-tau + hypot(1.0, tau)));
                double c = 1.0 / hypot(1.0, t), s = t * c;
                a[p * k + p] = app - t * apq;
                a[q * k + q] = aqq + t * apq;
                a[p * k + q] = 0.0; a[q * k + p] = 0.0;
                for (int r = 0; r < k; r++) {
                    if (r == p || r == q) continue;
                    double arp = a[r * k + p], arq = a[r * k + q];
                    a[r * k + p] = c * arp - s * arq; a[p * k + r] = a[r * k + p];
                    a[r * k + q] = s * arp + c * arq; a[q * k + r] = a[r * k + q];
                }
                for (int r = 0; r < k; r++) {
                    double vrp = v[r * k + p], vrq = v[r * k + q];
                    v[r * k + p] = c * vrp - s * vrq;
                    v[r * k + q] = s * vrp + c * vrq;
                }
            }
        }
    }
    int best = 0;
    for (int i = 1; i < k; i++) if (a[i * k + i] < a[best * k + best]) best = i;
    double lam = a[best * k + best], max_res = 0.0;
    for (int i = 0; i < k; i++) {
        double mv = 0.0;
        for (int j = 0; j < k; j++) mv += mat[i * k + j] * v[j * k + best];
        double err = fabs(mv - lam * v[i * k + best]);
        if (err > max_res) max_res = err;
    }
    *min_eig_out = (fabs(lam) < 1e-13) ? 0.0 : lam;
    *res_out = max_res;
    return 0;
}

int hsp_mobius_cycle_relax(const double *weights, const int *signs, int k, hsp_MobiusReport *out) {
    if (!weights || !signs || !out || k < 3 || k > 9) return -1;
    double l_orig[18 * 18], l_cov[18 * 18];
    for (int i = 0; i < 18 * 18; i++) { l_orig[i] = 0.0; l_cov[i] = 0.0; }
    int parity = 0, k2 = 2 * k;
    for (int i = 0; i < k; i++) {
        double w = weights[i];
        int s = (signs[i] < 0) ? -1 : 1;
        if (!isfinite(w) || !(w > 0.0)) return -1;
        if (s < 0) parity ^= 1;
        int j = (i + 1) % k;
        l_orig[i * k + i] += w; l_orig[j * k + j] += w;
        l_orig[i * k + j] -= (double)s * w; l_orig[j * k + i] -= (double)s * w;
        int a0 = i, a1 = i + k, b0 = (s < 0) ? (j + k) : j, b1 = (s < 0) ? j : (j + k);
        l_cov[a0 * k2 + a0] += w; l_cov[b0 * k2 + b0] += w;
        l_cov[a0 * k2 + b0] -= w; l_cov[b0 * k2 + a0] -= w;
        l_cov[a1 * k2 + a1] += w; l_cov[b1 * k2 + b1] += w;
        l_cov[a1 * k2 + b1] -= w; l_cov[b1 * k2 + a1] -= w;
    }
    double res1 = 0.0, res2 = 0.0;
    if (hsp_jacobi_min_eig(l_orig, k, &out->lambda_orient, &res1) != 0) return -2;
    if (hsp_jacobi_min_eig(l_cov, k2, &out->lambda_double_cover, &res2) != 0) return -2;
    out->w1_parity = parity;
    out->eigen_residual = (res1 > res2) ? res1 : res2;
    return 0;
}

int hsp_reversible_pmax_pmin(uint32_t seed, int trials, hsp_PmaxPminReport *out) {
    if (!out || trials < 4 || trials > 64) return -1;
    uint32_t vault[8] = {0x3F800000u, 0u, 0u, 0x3F800000u, 0x3F400000u, 0xBE800000u, 0x3E800000u, 0x3F400000u};
    uint32_t snap[8], delta[8];
    double w_a[4] = {0.9, 0.25, -0.25, 0.9}, w_b[4] = {0.6, -0.45, 0.45, 0.6};
    double best_score = -1e9, best_r2 = 0.0, best_red = 1.0;
    int rollbacks = 0, v_bad_caught = 0, leaked = 0;
    uint64_t rng = ((uint64_t)seed << 32) ^ 0x9E3779B97F4A7C15ULL;
    for (int t = 0; t < trials; t++) {
        for (int i = 0; i < 8; i++) snap[i] = vault[i];
        int is_vbad = (t == trials / 2);
        double cand_b[4];
        if (is_vbad) {
            cand_b[0] = 0.8; cand_b[1] = 0.8; cand_b[2] = 0.8; cand_b[3] = 0.8;
        } else {
            /* Analytical PMAX+PMIN gradient step inside the N5 pocket (no blind random walk) */
            double ga[4] = {0.0, 0.0, 0.0, 0.0}, gp[4] = {0.0, 0.0, 0.0, 0.0};
            double c01_cur = 0.0;
            for (int s = 0; s < 16; s++) {
                double ang = (double)s * (HSP_TWO_PI / 16.0), z0 = cos(ang), z1 = sin(ang);
                double a0 = w_a[0] * z0 + w_a[1] * z1, a1 = w_a[2] * z0 + w_a[3] * z1;
                double b0 = w_b[0] * z0 + w_b[1] * z1, b1 = w_b[2] * z0 + w_b[3] * z1;
                ga[0] += (a0 - b0) * z0; ga[1] += (a0 - b0) * z1;
                ga[2] += (a1 - b1) * z0; ga[3] += (a1 - b1) * z1;
                c01_cur += b0 * b1;
                gp[0] += b1 * z0; gp[1] += b1 * z1; gp[2] += b0 * z0; gp[3] += b0 * z1;
            }
            rng = rng * 6364136223846793005ULL + 1442695040888963407ULL;
            double jitter = ((double)((int32_t)(rng >> 33) % 200) / 10000.0);
            for (int i = 0; i < 4; i++) {
                cand_b[i] = w_b[i] + 0.045 * ga[i] - 0.025 * (c01_cur / 8.0) * gp[i] + jitter;
            }
        }
        for (int i = 0; i < 4; i++) {
            int32_t q = (int32_t)floor(cand_b[i] * 65536.0 + 0.5);
            delta[i] = vault[i] ^ (uint32_t)q;
            delta[i + 4] = vault[i + 4] ^ ((uint32_t)q ^ 0xA5A55A5Au);
            vault[i] ^= delta[i];
            vault[i + 4] ^= delta[i + 4];
        }
        double s_xy = 0.0, s_xx = 0.0, s_yy = 0.0, c00 = 0.0, c11 = 0.0, c01 = 0.0;
        for (int s = 0; s < 16; s++) {
            double ang = (double)s * (HSP_TWO_PI / 16.0), z0 = cos(ang), z1 = sin(ang);
            double a0 = w_a[0] * z0 + w_a[1] * z1, a1 = w_a[2] * z0 + w_a[3] * z1;
            double b0 = cand_b[0] * z0 + cand_b[1] * z1, b1 = cand_b[2] * z0 + cand_b[3] * z1;
            s_xy += a0 * b0 + a1 * b1; s_xx += a0 * a0 + a1 * a1; s_yy += b0 * b0 + b1 * b1;
            c00 += b0 * b0; c11 += b1 * b1; c01 += b0 * b1;
        }
        double r2 = (s_xx > 1e-12 && s_yy > 1e-12) ? ((s_xy * s_xy) / (s_xx * s_yy)) : 0.0;
        double red = (c00 > 1e-12 && c11 > 1e-12) ? ((c01 * c01) / (c00 * c11)) : 1.0;
        double score = r2 - 0.85 * red;
        if (red > 0.25 || !(score > best_score)) {
            for (int i = 0; i < 8; i++) {
                vault[i] ^= delta[i];
                if (vault[i] != snap[i]) leaked++;
            }
            rollbacks++;
            if (is_vbad) v_bad_caught = 1;
        } else {
            for (int i = 0; i < 4; i++) w_b[i] = cand_b[i];
            best_score = score; best_r2 = r2; best_red = red;
        }
    }
    out->cross_r2 = best_r2; out->redundancy = best_red;
    out->n5_rollbacks = rollbacks; out->v_bad_caught = v_bad_caught; out->leaked_bits = leaked;
    return 0;
}

int hsp_selfcheck(void) {
    for (int x = 0; x < 12; x++) {
        int r3 = 0, r4 = 0;
        if (hsp_mordell_encode(x, &r3, &r4) != 0 || hsp_mordell_decode(r3, r4) != x) return 1;
    }
    for (int i = 0; i < HSP_N_SPHERE; i++) {
        uint16_t m = 0u;
        if (hsp_zeckendorf144_encode(i, &m) != 0 || hsp_zeckendorf144_decode(m) != i) return 2;
    }
    if (hsp_zeckendorf144_decode(0x0003u) >= 0) return 3;
    hsp_ParallaxResult pr;
    if (hsp_parallax_recover(atan2(0.5, 4.0), atan2(-0.5, 4.0), 1.0, &pr) != 0 || fabs(pr.depth_z - 4.0) > 1e-12) return 4;
    double w5[5] = {1.0, 1.0, 1.0, 1.0, 1.0};
    int s5[5] = {1, 1, 1, 1, -1};
    hsp_MobiusReport mr;
    if (hsp_mobius_cycle_relax(w5, s5, 5, &mr) != 0 || mr.w1_parity != 1 || !(mr.lambda_orient > 0.35) || !(mr.lambda_double_cover < 1e-12)) return 5;
    hsp_PmaxPminReport pm;
    if (hsp_reversible_pmax_pmin(0x94C0104Au, 24, &pm) != 0 || !pm.v_bad_caught || pm.leaked_bits != 0 || !(pm.cross_r2 > 0.85) || !(pm.redundancy < 0.25)) return 6;
    return 0;
}

int hsp_port(const double *x, int n, double *y, int m) {
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) if (!isfinite(x[i])) return -1;
    int idx = (int)floor(fabs(x[0]) * 144.0) % HSP_N_SPHERE;
    uint16_t zmask = 0u;
    if (hsp_zeckendorf144_encode(idx, &zmask) != 0) return -2;
    double base_z = 2.0 + 3.0 * (0.5 + 0.5 * tanh(n >= 2 ? x[1] : 0.0));
    double lat_x = 1.2 * tanh(n >= 3 ? x[2] : 0.0);
    hsp_ParallaxResult pr;
    if (hsp_parallax_recover(atan2(lat_x + 0.5, base_z), atan2(lat_x - 0.5, base_z), 1.0, &pr) != 0) return -2;
    double w5[5] = {1.0, 1.1, 0.9, 1.05, 0.95};
    int s5[5] = {1, 1, 1, 1, (n >= 4 && x[3] < 0.0) ? 1 : -1};
    hsp_MobiusReport mr;
    if (hsp_mobius_cycle_relax(w5, s5, 5, &mr) != 0) return -2;
    double vals[6] = {(double)idx, (double)zmask, pr.depth_z, (double)mr.w1_parity, mr.lambda_orient, mr.lambda_double_cover};
    int k = (m < 6) ? m : 6;
    for (int i = 0; i < k; i++) y[i] = vals[i];
    return k;
}
