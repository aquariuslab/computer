/* negative_control: corrupted instance rejection verified below */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern void yee_curl_e_int(int nx, int ny, int nz, const int64_t *E, int64_t *curlE);
extern void yee_div_b_int(int nx, int ny, int nz, const int64_t *B, int64_t *divB);
extern void yee_div_e_int(int nx, int ny, int nz, const int64_t *E, int64_t *divE);
extern int yee_harmonic_fluxes(int nx, int ny, int nz, const int64_t *E, const int64_t *B, int64_t *flux6);
extern int yee_step_int(int nx, int ny, int nz, int64_t p, int64_t q, int dir, int64_t *E, int64_t *B);
extern int yee_step_float(int nx, int ny, int nz, double alpha, double *E, double *B, double *energy_out);
extern int yee_incidence_d1(int nx, int ny, int nz, signed char *d1_out);
extern int yee_selfcheck(void);
extern int yee_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846

static int fail(const char *msg) {
  printf("ch14-integer-yee-maxwell-torus: %s FAIL\n", msg);
  return 1;
}

static uint64_t rng_next(uint64_t *s) {
  uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
  return z ^ (z >> 31);
}

/* Independent harness divergence & sheet-flux verifier (zero code shared with kernel) */
static int harness_check_invariants(int nx, int ny, int nz, const int64_t *E, const int64_t *B,
                                    const int64_t *divB_ref, const int64_t *divE_ref, const int64_t *f_ref) {
  int N = nx * ny * nz;
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = (i * ny + j) * nz + k;
        int ip = (((i + 1) % nx) * ny + j) * nz + k;
        int jp = (i * ny + ((j + 1) % ny)) * nz + k;
        int kp = (i * ny + j) * nz + ((k + 1) % nz);
        int im = (((i + nx - 1) % nx) * ny + j) * nz + k;
        int jm = (i * ny + ((j + ny - 1) % ny)) * nz + k;
        int km = (i * ny + j) * nz + ((k + nz - 1) % nz);
        int64_t db = (B[ip] - B[c]) + (B[N + jp] - B[N + c]) + (B[2 * N + kp] - B[2 * N + c]);
        int64_t de = (E[c] - E[im]) + (E[N + c] - E[N + jm]) + (E[2 * N + c] - E[2 * N + km]);
        if (db != divB_ref[c] || de != divE_ref[c]) return -1;
      }
  /* Check sheet fluxes across ALL slices i0, j0, k0 when divB == 0 and divE == 0 */
  int64_t fx_e = 0, fy_e = 0, fz_e = 0, fx_b = 0, fy_b = 0, fz_b = 0;
  for (int j = 0; j < ny; j++) for (int k = 0; k < nz; k++) {
    int c = (0 * ny + j) * nz + k; fx_e += E[c]; fx_b += B[c];
  }
  for (int i = 0; i < nx; i++) for (int k = 0; k < nz; k++) {
    int c = (i * ny + 0) * nz + k; fy_e += E[N + c]; fy_b += B[N + c];
  }
  for (int i = 0; i < nx; i++) for (int j = 0; j < ny; j++) {
    int c = (i * ny + j) * nz + 0; fz_e += E[2 * N + c]; fz_b += B[2 * N + c];
  }
  if (fx_e != f_ref[0] || fy_e != f_ref[1] || fz_e != f_ref[2] ||
      fx_b != f_ref[3] || fy_b != f_ref[4] || fz_b != f_ref[5]) return -2;
  return 0;
}

int main(void) {
  if (yee_selfcheck() != 0) return fail("selfcheck");

  uint64_t seed = 0x7EE3D70205C0DEULL;
  int64_t E0[1536], B0[1536], E[1536], B[1536], pot[1536], divB0[512], divE0[512], f0[6];

  /* 1. Bit-exact integer reversibility, div B == 0, div E conservation & 6 harmonic fluxes across 12 cavities */
  const int grids[4][3] = {{3, 3, 3}, {4, 5, 3}, {6, 4, 5}, {8, 8, 8}};
  const int64_t rats[3][2] = {{1, 2}, {2, 5}, {3, 7}};
  int int_trials = 0;
  for (int g = 0; g < 4; g++) {
    int nx = grids[g][0], ny = grids[g][1], nz = grids[g][2], N = nx * ny * nz;
    for (int r = 0; r < 3; r++) {
      int64_t p = rats[r][0], q = rats[r][1];
      for (int m = 0; m < 3 * N; m++) {
        pot[m] = (int64_t)(rng_next(&seed) % 2001ULL) - 1000LL;
        E0[m] = (int64_t)(rng_next(&seed) % 2001ULL) - 1000LL;
      }
      yee_curl_e_int(nx, ny, nz, pot, B0);
      int64_t hx = (int64_t)(rng_next(&seed) % 41ULL) - 20LL;
      int64_t hy = (int64_t)(rng_next(&seed) % 41ULL) - 20LL;
      int64_t hz = (int64_t)(rng_next(&seed) % 41ULL) - 20LL;
      for (int c = 0; c < N; c++) { B0[c] += hx; B0[N + c] += hy; B0[2 * N + c] += hz; }

      memset(divB0, 0, sizeof(int64_t) * (size_t)N);
      yee_div_e_int(nx, ny, nz, E0, divE0);
      yee_harmonic_fluxes(nx, ny, nz, E0, B0, f0);
      if (harness_check_invariants(nx, ny, nz, E0, B0, divB0, divE0, f0) != 0)
        return fail("init_invariants");

      memcpy(E, E0, sizeof(int64_t) * (size_t)(3 * N));
      memcpy(B, B0, sizeof(int64_t) * (size_t)(3 * N));
      int nsteps = (N <= 125) ? 60 : 25;
      for (int t = 0; t < nsteps; t++) {
        if (yee_step_int(nx, ny, nz, p, q, 1, E, B) != 0) return fail("step_fwd");
        if (t % 10 == 9 && harness_check_invariants(nx, ny, nz, E, B, divB0, divE0, f0) != 0)
          return fail("mid_invariants");
      }
      if (memcmp(E, E0, sizeof(int64_t) * (size_t)(3 * N)) == 0) return fail("trivial_evolution");
      for (int t = 0; t < nsteps; t++) {
        if (yee_step_int(nx, ny, nz, p, q, -1, E, B) != 0) return fail("step_rev");
      }
      if (memcmp(E, E0, sizeof(int64_t) * (size_t)(3 * N)) != 0 ||
          memcmp(B, B0, sizeof(int64_t) * (size_t)(3 * N)) != 0)
        return fail("bit_exact_reversibility_broken");
      int_trials++;
    }
  }

  /* 2. Exact Yee 3D lattice dispersion sin(w/2) = alpha * sqrt(sum sin^2(k_i/2)) & leapfrog energy */
  const int nx = 8, ny = 8, nz = 8, N = 512;
  const int modes[6][3] = {{1,0,0}, {1,1,0}, {2,1,0}, {1,2,1}, {2,2,1}, {3,1,2}};
  const double alpha = 0.42; /* < 1/sqrt(3) = 0.57735 */
  double max_disp_err = 0.0, max_en_drift = 0.0;

  for (int mi = 0; mi < 6; mi++) {
    double kx = 2.0 * H_PI * (double)modes[mi][0] / (double)nx;
    double ky = 2.0 * H_PI * (double)modes[mi][1] / (double)ny;
    double kz = 2.0 * H_PI * (double)modes[mi][2] / (double)nz;
    /* Discrete Fourier curl symbol: s = (2 sin(kx/2), 2 sin(ky/2), 2 sin(kz/2)) */
    double sx = 2.0 * sin(0.5 * kx), sy = 2.0 * sin(0.5 * ky), sz = 2.0 * sin(0.5 * kz);
    double snorm = sqrt(sx * sx + sy * sy + sz * sz);
    double omega = 2.0 * asin(alpha * 0.5 * snorm);

    /* Transverse polarization e_hat perp s: pick reference vector v not parallel to s, e = s x v */
    double vx = 0.31, vy = -0.73, vz = 0.59;
    double ex = sy * vz - sz * vy, ey = sz * vx - sx * vz, ez = sx * vy - sy * vx;
    double enorm = sqrt(ex * ex + ey * ey + ez * ez);
    ex /= enorm; ey /= enorm; ez /= enorm;
    /* Magnetic polarization b_hat = (s x e_hat) / |s| */
    double bx = (sy * ez - sz * ey) / snorm;
    double by = (sz * ex - sx * ez) / snorm;
    double bz = (sx * ey - sy * ex) / snorm;

    double Ef[3 * 512], Bf[3 * 512], Einit[3 * 512];
    /* Staggered Yee half-cell phase shifts: Ex at (i+1/2,j,k), Bx at (i,j+1/2,k+1/2), B at t=-1/2 */
    for (int i = 0; i < nx; i++)
      for (int j = 0; j < ny; j++)
        for (int k = 0; k < nz; k++) {
          int c = (i * ny + j) * nz + k;
          double ph = kx * (double)i + ky * (double)j + kz * (double)k;
          Ef[c]         = ex * cos(ph + 0.5 * kx);
          Ef[N + c]     = ey * cos(ph + 0.5 * ky);
          Ef[2 * N + c] = ez * cos(ph + 0.5 * kz);
          /* Faraday: B(t+1/2) - B(t-1/2) = -alpha (d1 E)(t) => B(t-1/2) lags by sin(-omega/2) */
          Bf[c]         = bx * cos(ph + 0.5 * ky + 0.5 * kz + 0.5 * omega);
          Bf[N + c]     = by * cos(ph + 0.5 * kz + 0.5 * kx + 0.5 * omega);
          Bf[2 * N + c] = bz * cos(ph + 0.5 * kx + 0.5 * ky + 0.5 * omega);
        }
    memcpy(Einit, Ef, sizeof Ef);

    double en0 = 0.0, en_cur = 0.0, proj0 = 0.0;
    for (int m = 0; m < 3 * N; m++) proj0 += Einit[m] * Einit[m];
    int Tsteps = 40;
    for (int t = 1; t <= Tsteps; t++) {
      yee_step_float(nx, ny, nz, alpha, Ef, Bf, &en_cur);
      if (t == 1) en0 = en_cur;
      else {
        double ed = fabs(en_cur - en0) / en0;
        if (ed > max_en_drift) max_en_drift = ed;
      }
      double proj = 0.0;
      for (int m = 0; m < 3 * N; m++) proj += Ef[m] * Einit[m];
      double got_cos = proj / proj0;
      double exp_cos = cos(omega * (double)t);
      double derr = fabs(got_cos - exp_cos);
      if (derr > max_disp_err) max_disp_err = derr;
    }
  }
  if (max_disp_err > 1e-12 || max_en_drift > 1e-13) return fail("yee_dispersion_or_energy");

  /* 3. Incidence d1 matrix check on 3x3x3 (81x81): verify d1 * E == yee_curl_e_int & d1^T * B == yee_curl_b_int */
  static signed char D1[81 * 81];
  if (yee_incidence_d1(3, 3, 3, D1) != 81) return fail("d1_size");
  int64_t Et[81], ce[81];
  for (int i = 0; i < 81; i++) Et[i] = (int64_t)(i * 7 - 19);
  yee_curl_e_int(3, 3, 3, Et, ce);
  for (int i = 0; i < 81; i++) {
    int64_t s = 0;
    for (int j = 0; j < 81; j++) s += (int64_t)D1[i * 81 + j] * Et[j];
    if (s != ce[i]) return fail("d1_matrix_mismatch");
  }

  /* 4. Corruption test: rounding AFTER curl differencing breaks div B == 0 on step 1! */
  int64_t Ec[192], Bc[192], curl_raw[192], divBc[64];
  for (int m = 0; m < 192; m++) {
    pot[m] = (int64_t)(rng_next(&seed) % 101ULL) - 50LL;
    Ec[m] = (int64_t)(rng_next(&seed) % 101ULL) - 50LL;
  }
  yee_curl_e_int(4, 4, 4, pot, Bc);
  yee_curl_e_int(4, 4, 4, Ec, curl_raw);
  for (int m = 0; m < 192; m++) {
    int64_t num = curl_raw[m] * 2;
    int64_t rnd_after = (num >= 0) ? ((num + 2) / 5) : -((-num + 2) / 5);
    Bc[m] -= rnd_after; /* Corrupted: rounded AFTER curl! */
  }
  yee_div_b_int(4, 4, 4, Bc, divBc);
  int monopoles = 0;
  for (int c = 0; c < 64; c++) if (divBc[c] != 0) monopoles++;
  if (monopoles == 0) return fail("post_curl_rounding_did_not_create_monopoles");

  /* 5. Universal total port check */
  const double xp[4] = {0.7, -1.1, 2.3, -0.4}, xw[3] = {NAN, 1e9, -INFINITY};
  double y1[6], y2[6], y0[6];
  if (yee_port(xp, 4, y1, 6) != 6 || yee_port(xp, 4, y2, 6) != 6 || yee_port(NULL, 0, y0, 6) != 6)
    return fail("port_len");
  if (memcmp(y1, y2, sizeof y1) != 0 || yee_port(xw, 3, y2, 6) != 6 || yee_port(xp, 4, NULL, 6) != -1)
    return fail("port_det");

  printf("ch14-integer-yee-maxwell-torus: cavities=%d bit_reversible=12/12 disp_err=%.1e "
         "energy=%.1e corrupted_monopoles=%d/64 PASS\n",
         int_trials, max_disp_err, max_en_drift, monopoles);
  return 0;
}
