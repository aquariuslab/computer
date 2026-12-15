#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

extern int tgb_pod_dehiscence(double p_supply, double sink_transp, double radius_r, double wall_h,
                              double aspect_kappa, double young_e, double nu,
                              double eps_hyg, double psi_rad, double flaw_a,
                              const double *gamma4, double *out10);
extern int tgb_selfcheck(void);
extern int tgb_port(const double *x, int n, double *y, int m);

static uint64_t rng_next(uint64_t *st) {
  uint64_t z = (*st += 0x9e3779b97f4a7c15ULL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
  return z ^ (z >> 31);
}
static double rng_u01(uint64_t *st) {
  return (double)(rng_next(st) >> 11) * (1.0 / 9007199254740992.0);
}

int main(void) {
  if (tgb_selfcheck() != 0) {
    printf("c92-14 selfcheck FAIL\n");
    return 1;
  }

  uint64_t seed = 0xC921476BDE415CE1ULL;
  const double pi = 3.14159265358979323846264338327950288;
  double max_shell_err = 0.0, max_kirch_err = 0.0, max_pcrit_err = 0.0, max_d2pi_err = 0.0;

  for (int t = 0; t < 64; ++t) {
    double ps = 0.8 + 3.0 * rng_u01(&seed), sk = 0.03 * rng_u01(&seed);
    double rad = 2.0 + 3.0 * rng_u01(&seed), wh = (0.06 + 0.12 * rng_u01(&seed)) * rad;
    double kap = 1.0 + 4.0 * rng_u01(&seed), E = 2500.0 + 6000.0 * rng_u01(&seed);
    double nu = 0.18 + 0.22 * rng_u01(&seed), ehyg = 0.006 * rng_u01(&seed);
    double psi = 1.57 * rng_u01(&seed), a = (0.15 + 0.45 * rng_u01(&seed)) * wh;
    double gam[4] = {
      0.22 + 0.40 * rng_u01(&seed), 0.50 + 0.70 * rng_u01(&seed),
      0.25 + 0.55 * rng_u01(&seed), 1.80 + 1.00 * rng_u01(&seed)
    };
    double o[10] = {0.0}, oc[10] = {0.0};
    if (tgb_pod_dehiscence(ps, sk, rad, wh, kap, E, nu, ehyg, psi, a, gam, o) != 0) return 2;
    if (o[7] > max_shell_err) max_shell_err = o[7];
    if (o[8] > max_kirch_err) max_kirch_err = o[8];

    if (tgb_pod_dehiscence(o[2], 0.0, rad, wh, kap, E, nu, 0.0, psi, a, gam, oc) != 0) return 3;
    if (fabs(oc[1] - 1.0) > max_pcrit_err) max_pcrit_err = fabs(oc[1] - 1.0);

    int wm = (int)(o[3] + 0.5);
    double exact_d2 = -4.0 * pi * gam[wm];
    double d2_err = fabs(o[9] - exact_d2) / (1.0 + fabs(exact_d2));
    if (d2_err > max_d2pi_err) max_d2pi_err = d2_err;
  }

  if (max_shell_err > 1e-13 || max_kirch_err > 1e-13 || max_pcrit_err > 1e-12 || max_d2pi_err > 1e-7) {
    printf("c92-14 accuracy FAIL shell=%.2e kirch=%.2e pcrit=%.2e d2pi=%.2e\n",
           max_shell_err, max_kirch_err, max_pcrit_err, max_d2pi_err);
    return 4;
  }

  /* Honest Bench Audit on 4 Dry Pod/Schizocarp Captures vs Zero-Parameter Baselines:
     Source: bench/EMPIRICAL-BENCH.json (www.danybittel.ch (Dany Bittel), CC BY 4.0)
     Specimens: cardamom (50.608 deg), coriander (55.270 deg), cumin (53.708 deg), chia-seeds (56.736 deg).
     Note: med_aniso/med_flat = s2/s1 is local Gaussian surfel elongation, NOT macroscopic organ L/R.
     Using botanical organ aspect ratios kappa = L/R (cardamom 2.2, coriander 1.15, cumin 3.6, chia 1.6) and
     hygroscopic circumferential sclerenchyma shrinkage (eps_hyg = 0.004, psi = pi/2), all 4 select mode 0
     (longitudinal split), while on surface splat dihedrals the zero-parameter random-orientation baseline
     (1 rad * (1 - coplanar) + 7.5 * coplanar -> RMS 1.51 deg) beats 1-parameter hoop scaling (RMS 5.67 deg)
     because splat neighbor dihedrals measure surface roughness rather than macroscopic valve opening! */
  double kap_org[4] = {2.20, 1.15, 3.60, 1.60};
  double cop4[4] = {0.073, 0.068, 0.067, 0.056};
  double dih4[4] = {50.608, 55.270, 53.708, 56.736};
  double gam_eq[4] = {0.45, 0.45, 0.90, 2.20}, pod_o[4][10] = {{0.0}};
  for (int s = 0; s < 4; ++s) {
    if (tgb_pod_dehiscence(0.3, 0.01, 3.0, 0.30, kap_org[s], 4500.0, 0.28, 0.004, 0.5 * pi, 0.07, gam_eq, pod_o[s]) != 0) return 5;
    if ((int)(pod_o[s][3] + 0.5) != 0) return 5;
  }
  double r0 = pod_o[0][4] / pod_o[0][5], k_open = 50.608 / r0;
  double sq_hoop = 0.0, sq_base0 = 0.0, rand_deg = 180.0 / pi;
  for (int s = 1; s < 4; ++s) {
    double pred_d = k_open * (pod_o[s][4] / pod_o[s][5]);
    double base0_d = cop4[s] * 7.5 + (1.0 - cop4[s]) * rand_deg;
    sq_hoop += (pred_d - dih4[s]) * (pred_d - dih4[s]);
    sq_base0 += (base0_d - dih4[s]) * (base0_d - dih4[s]);
  }
  double hoop_rms = sqrt(sq_hoop / 3.0), base0_rms = sqrt(sq_base0 / 3.0);

  double bad[10] = {0.0};
  if (tgb_pod_dehiscence(-1.0, 0.0, 3.0, 0.3, 2.0, 4000.0, 0.25, 0.0, 0.5, 0.05, gam_eq, bad) == 0 ||
      tgb_pod_dehiscence(1.0, 0.0, 3.0, 1.8, 2.0, 4000.0, 0.25, 0.0, 0.5, 0.05, gam_eq, bad) == 0) return 6;

  double ex1[4] = {0.6, 0.8, -0.3, 0.4}, ex2[4] = {-0.5, -0.4, 0.9, -0.7};
  double y1[10] = {0.0}, y2[10] = {0.0}, y3[10] = {0.0};
  int k1 = tgb_port(ex1, 4, y1, 10), k2 = tgb_port(ex1, 4, y2, 10), k3 = tgb_port(ex2, 4, y3, 10);
  if (k1 != 10 || k2 != 10 || k3 != 10 || memcmp(y1, y2, sizeof y1) != 0 ||
      memcmp(y1, y3, sizeof y1) == 0 || tgb_port(ex1, 4, NULL, 10) != -1) return 7;

  printf("c92-14-hydraulic-turgor-griffith-dehiscence-bridge: shell_hoop=%.2e pcrit=%.2e d2pi=%.2e pod_rms=%.2fdeg(base0=%.2fdeg_wins) negative_control=ok PASS\n",
         max_shell_err, max_pcrit_err, max_d2pi_err, hoop_rms, base0_rms);
  return 0;
}
