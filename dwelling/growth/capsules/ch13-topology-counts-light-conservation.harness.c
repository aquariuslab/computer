/* negative_control: corrupted instance rejection verified below */
/* ch13 harness: parents ch05 uct (rank engine, Smith form) and ch14 yee (Carbon's integer
 * Maxwell torus) fused here as oracles.
 * 1. Carbon's own curl d1: its GF(p) rank (by uct's persistence reduction) and the rank of
 *    its update map M - I must give the bridge's counts.
 * 2. Carbon's bit-reversible integer dynamics, 64 steps: div E, div B and the six harmonic
 *    sheet fluxes stay exactly constant, and those 2N + 6 functionals have rank 2N + 4 (uct),
 *    i.e. they ARE all the conservation laws the bridge counts from topology.
 * 3. Corruptions: broken chain complex, c = 0, and post-curl rounding (monopoles). */
/* #include "ch05-torsion-spectrometer-uct.kernel.c" (fused via dependsOn) */
/* #include "ch14-integer-yee-maxwell-torus.kernel.c" (fused via dependsOn) */
#include <stdio.h>
#include <stdlib.h>

int tcl_count(int nx, int ny, int nz, int p, int c, int flip, int *out);
int tcl_selfcheck(void);
int tcl_port(const double *x, int n, double *y, int m);

static signed char hx_d1[192 * 192], hx_Z[240 * 240];
static int64_t hx_E[192], hx_B[192], hx_E0[192], hx_B0[192], hx_t[192], hx_u[192];
static uint64_t hx_s = 0x7C1A55E5D00DULL;
static int64_t hx_r(void) { hx_s ^= hx_s << 13; hx_s ^= hx_s >> 7; hx_s ^= hx_s << 17; return (int64_t)(hx_s % 2001) - 1000; }

int main(void) {
  const int sh[8][3] = {{2, 2, 2}, {2, 2, 3}, {2, 3, 3}, {3, 3, 3}, {2, 2, 4}, {2, 4, 4}, {3, 3, 4}, {4, 4, 4}}, P[5] = {2, 3, 5, 7, 251};
  int bad = 0, cases = 0, topo_ok = 0, yee_rank_ok = 0, yee_rank_n = 0, dyn_n = 0, dyn_ok = 0, flips = 0, flip_rej = 0, mono = 0, mono_n = 0;
  if (tcl_selfcheck()) bad |= 1;
  for (int s = 0; s < 8; s++) {
    int nx = sh[s][0], ny = sh[s][1], nz = sh[s][2], N = nx * ny * nz, M = 3 * N, o[8];
    for (int q = 0; q < 5; q++) {
      cases++;
      if (tcl_count(nx, ny, nz, P[q], 1 + q, -1, o)) { bad |= 2; continue; }
      topo_ok += o[0] == 1 && o[1] == 3 && o[2] == 3 && o[3] == 1 && o[5] == 2 * N + 4 && o[4] == 2 * N - 2;
    }
    /* 1. Carbon's curl and update map */
    if (yee_incidence_d1(nx, ny, nz, hx_d1) != M) { bad |= 4; continue; }
    for (int q = 0; q < 4; q++) {
      int p = P[q], c = 1 + q % (p - 1), ok = uct_rank_mod(M, M, hx_d1, p) == 2 * N - 2;
      if (2 * M <= 240) {
        int S = 2 * M;
        memset(hx_Z, 0, sizeof hx_Z);
        for (int a = 0; a < M; a++)
          for (int b = 0; b < M; b++) {
            int cc2 = 0;
            for (int f = 0; f < M; f++) cc2 += hx_d1[f * M + a] * hx_d1[f * M + b];
            hx_Z[a * S + b] = (signed char)(((-c * c * cc2) % p + p) % p);
            hx_Z[a * S + M + b] = (signed char)(((c * hx_d1[b * M + a]) % p + p) % p);
            hx_Z[(M + a) * S + b] = (signed char)(((-c * hx_d1[a * M + b]) % p + p) % p);
          }
        ok &= S - uct_rank_mod(S, S, hx_Z, p) == 2 * N + 4;
      }
      yee_rank_n++; yee_rank_ok += ok;
    }
    /* 2. Carbon's integer dynamics conserves exactly the functionals the bridge counts */
    for (int i = 0; i < M; i++) { hx_E[i] = hx_E0[i] = hx_r(); hx_B[i] = hx_B0[i] = hx_r(); }
    int64_t dE0[64], dB0[64], h0[6], dE[64], dB[64], h[6];
    yee_div_e_int(nx, ny, nz, hx_E, dE0); yee_div_b_int(nx, ny, nz, hx_B, dB0); yee_harmonic_fluxes(nx, ny, nz, hx_E, hx_B, h0);
    int kept = 1;
    for (int t = 0; t < 64; t++) {
      yee_step_int(nx, ny, nz, 1, 3, 1, hx_E, hx_B);
      yee_div_e_int(nx, ny, nz, hx_E, dE); yee_div_b_int(nx, ny, nz, hx_B, dB); yee_harmonic_fluxes(nx, ny, nz, hx_E, hx_B, h);
      kept &= !memcmp(dE, dE0, sizeof(int64_t) * (size_t)N) && !memcmp(dB, dB0, sizeof(int64_t) * (size_t)N) && !memcmp(h, h0, sizeof h);
    }
    for (int t = 0; t < 64; t++) yee_step_int(nx, ny, nz, 1, 3, -1, hx_E, hx_B);
    kept &= !memcmp(hx_E, hx_E0, sizeof(int64_t) * (size_t)M) && !memcmp(hx_B, hx_B0, sizeof(int64_t) * (size_t)M);
    int rk_ok = 1;
    if (2 * N + 6 <= 240 && 2 * M <= 240) {   /* rank of the measured conserved functionals */
      int R = 2 * N + 6, C = 2 * M;
      memset(hx_Z, 0, sizeof hx_Z);
      for (int j = 0; j < C; j++) {
        memset(hx_t, 0, sizeof hx_t); memset(hx_u, 0, sizeof hx_u);
        if (j < M) hx_t[j] = 1; else hx_u[j - M] = 1;
        yee_div_e_int(nx, ny, nz, hx_t, dE); yee_div_b_int(nx, ny, nz, hx_u, dB); yee_harmonic_fluxes(nx, ny, nz, hx_t, hx_u, h);
        for (int i = 0; i < N; i++) { hx_Z[i * C + j] = (signed char)dE[i]; hx_Z[(N + i) * C + j] = (signed char)dB[i]; }
        for (int i = 0; i < 6; i++) hx_Z[(2 * N + i) * C + j] = (signed char)h[i];
      }
      rk_ok = uct_rank_mod(R, C, hx_Z, 5) == 2 * N + 4 && uct_rank_mod(R, C, hx_Z, 2) == 2 * N + 4;
    }
    dyn_n++; dyn_ok += kept && rk_ok;
    /* 3. corruptions: broken chain complex; post-curl rounding breeds magnetic monopoles */
    for (int f = 0; f < 4 * M; f += 13) { flips++; flip_rej += tcl_count(nx, ny, nz, 5, 2, f, o) == -2; }
    for (int i = 0; i < M; i++) { hx_E[i] = hx_r(); hx_B[i] = 0; }
    yee_div_b_int(nx, ny, nz, hx_B, dB0);
    for (int i = 0; i < M; i++) hx_t[i] = hx_E[i];
    yee_curl_e_int(nx, ny, nz, hx_t, hx_u);
    for (int i = 0; i < M; i++) hx_B[i] -= (hx_u[i] >= 0 ? hx_u[i] + 1 : hx_u[i] - 1) / 3;   /* round AFTER the curl */
    yee_div_b_int(nx, ny, nz, hx_B, dB);
    mono_n++; mono += memcmp(dB, dB0, sizeof(int64_t) * (size_t)N) != 0;
  }
  int o[8];
  int c0_rej = tcl_count(3, 3, 3, 7, 14, -1, o) == -1;
  if (topo_ok != cases || yee_rank_ok != yee_rank_n || dyn_ok != dyn_n || flip_rej != flips || mono != mono_n || !c0_rej) bad |= 8;
  double y1[20], y2[20], xw[5] = {NAN, 1e9, -INFINITY, 0.4, 3};
  int k1 = tcl_port(NULL, 0, y1, 20), k2 = tcl_port(NULL, 0, y2, 20);
  if (k1 != 15 || k2 != 15 || memcmp(y1, y2, sizeof(double) * 15) || y1[11] != y1[14] || y1[13] != 6) bad |= 16;
  if (tcl_port(xw, 5, y1, 20) != 15 || tcl_port(xw, 5, NULL, 1) != -1) bad |= 32;
  printf("ch13-topology-counts-light-conservation: grids=8 topo_counts=%d/%d (betti 1,3,3,1; laws 2N+4) yee_curl_and_map_ranks=%d/%d "
         "yee_dynamics_conserves_exactly_these=%d/%d sign_flips_rejected=%d/%d c0_rejected=%d post_curl_rounding_monopoles=%d/%d %s\n",
         topo_ok, cases, yee_rank_ok, yee_rank_n, dyn_ok, dyn_n, flip_rej, flips, c0_rej, mono, mono_n, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
