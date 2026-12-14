#ifndef YEE_KERNEL_C
#define YEE_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define YEE_MAX_N 512
#define YEE_PI 3.14159265358979323846

static int yee_idx(int nx, int ny, int nz, int i, int j, int k) {
  int ii = ((i % nx) + nx) % nx;
  int jj = ((j % ny) + ny) % ny;
  int kk = ((k % nz) + nz) % nz;
  return (ii * ny + jj) * nz + kk;
}

static int64_t yee_round_rat(int64_t val, int64_t p, int64_t q) {
  int64_t num = val * p;
  if (num >= 0) return (num + (q / 2)) / q;
  return -((-num + (q / 2)) / q);
}

/* Exact integer primal curl: out = d1 * E (3*N integers, N = nx*ny*nz) */
void yee_curl_e_int(int nx, int ny, int nz, const int64_t *E, int64_t *curlE) {
  int N = nx * ny * nz;
  const int64_t *Ex = E, *Ey = E + N, *Ez = E + 2 * N;
  int64_t *Cx = curlE, *Cy = curlE + N, *Cz = curlE + 2 * N;
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = yee_idx(nx, ny, nz, i, j, k);
        int ip = yee_idx(nx, ny, nz, i + 1, j, k);
        int jp = yee_idx(nx, ny, nz, i, j + 1, k);
        int kp = yee_idx(nx, ny, nz, i, j, k + 1);
        Cx[c] = (Ez[jp] - Ez[c]) - (Ey[kp] - Ey[c]);
        Cy[c] = (Ex[kp] - Ex[c]) - (Ez[ip] - Ez[c]);
        Cz[c] = (Ey[ip] - Ey[c]) - (Ex[jp] - Ex[c]);
      }
}

/* Exact integer dual curl: out = d1^T * B (3*N integers) */
void yee_curl_b_int(int nx, int ny, int nz, const int64_t *B, int64_t *curlB) {
  int N = nx * ny * nz;
  const int64_t *Bx = B, *By = B + N, *Bz = B + 2 * N;
  int64_t *Cx = curlB, *Cy = curlB + N, *Cz = curlB + 2 * N;
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = yee_idx(nx, ny, nz, i, j, k);
        int im = yee_idx(nx, ny, nz, i - 1, j, k);
        int jm = yee_idx(nx, ny, nz, i, j - 1, k);
        int km = yee_idx(nx, ny, nz, i, j, k - 1);
        Cx[c] = (Bz[c] - Bz[jm]) - (By[c] - By[km]);
        Cy[c] = (Bx[c] - Bx[km]) - (Bz[c] - Bz[im]);
        Cz[c] = (By[c] - By[im]) - (Bx[c] - Bx[jm]);
      }
}

/* Exact integer divergences: divB = d2 * B (on cubes), divE = -d0^T * E (on vertices) */
void yee_div_b_int(int nx, int ny, int nz, const int64_t *B, int64_t *divB) {
  int N = nx * ny * nz;
  const int64_t *Bx = B, *By = B + N, *Bz = B + 2 * N;
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = yee_idx(nx, ny, nz, i, j, k);
        divB[c] = (Bx[yee_idx(nx, ny, nz, i + 1, j, k)] - Bx[c])
                + (By[yee_idx(nx, ny, nz, i, j + 1, k)] - By[c])
                + (Bz[yee_idx(nx, ny, nz, i, j, k + 1)] - Bz[c]);
      }
}

void yee_div_e_int(int nx, int ny, int nz, const int64_t *E, int64_t *divE) {
  int N = nx * ny * nz;
  const int64_t *Ex = E, *Ey = E + N, *Ez = E + 2 * N;
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = yee_idx(nx, ny, nz, i, j, k);
        divE[c] = (Ex[c] - Ex[yee_idx(nx, ny, nz, i - 1, j, k)])
                + (Ey[c] - Ey[yee_idx(nx, ny, nz, i, j - 1, k)])
                + (Ez[c] - Ez[yee_idx(nx, ny, nz, i, j, k - 1)]);
      }
}

/* Six topological harmonic fluxes across non-contractible T^2 sheets of T^3 */
int yee_harmonic_fluxes(int nx, int ny, int nz, const int64_t *E, const int64_t *B, int64_t *flux6) {
  int N = nx * ny * nz;
  if (nx < 2 || ny < 2 || nz < 2 || N > YEE_MAX_N || !E || !B || !flux6) return -1;
  for (int a = 0; a < 6; a++) flux6[a] = 0;
  for (int j = 0; j < ny; j++)
    for (int k = 0; k < nz; k++) {
      int c = yee_idx(nx, ny, nz, 0, j, k);
      flux6[0] += E[c];
      flux6[3] += B[c];
    }
  for (int i = 0; i < nx; i++)
    for (int k = 0; k < nz; k++) {
      int c = yee_idx(nx, ny, nz, i, 0, k);
      flux6[1] += E[N + c];
      flux6[4] += B[N + c];
    }
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++) {
      int c = yee_idx(nx, ny, nz, i, j, 0);
      flux6[2] += E[2 * N + c];
      flux6[5] += B[2 * N + c];
    }
  return 0;
}

/*
 * Bit-reversible integer Yee leapfrog step (dir = +1 forward, dir = -1 exact inverse).
 * Rounds ONCE per edge/face BEFORE applying exact integer d1 / d1^T so d2*d1 == 0 holds in Z!
 */
int yee_step_int(int nx, int ny, int nz, int64_t p, int64_t q, int dir, int64_t *E, int64_t *B) {
  int N = nx * ny * nz;
  if (nx < 2 || ny < 2 || nz < 2 || N > YEE_MAX_N || p <= 0 || q <= 0 || !E || !B) return -1;
  if (dir != 1 && dir != -1) return -1;

  int64_t scaled[3 * YEE_MAX_N] = {0}, curl[3 * YEE_MAX_N] = {0};
  if (dir == 1) {
    for (int m = 0; m < 3 * N; m++) scaled[m] = yee_round_rat(E[m], p, q);
    yee_curl_e_int(nx, ny, nz, scaled, curl);
    for (int m = 0; m < 3 * N; m++) B[m] -= curl[m];

    for (int m = 0; m < 3 * N; m++) scaled[m] = yee_round_rat(B[m], p, q);
    yee_curl_b_int(nx, ny, nz, scaled, curl);
    for (int m = 0; m < 3 * N; m++) E[m] += curl[m];
  } else {
    for (int m = 0; m < 3 * N; m++) scaled[m] = yee_round_rat(B[m], p, q);
    yee_curl_b_int(nx, ny, nz, scaled, curl);
    for (int m = 0; m < 3 * N; m++) E[m] -= curl[m];

    for (int m = 0; m < 3 * N; m++) scaled[m] = yee_round_rat(E[m], p, q);
    yee_curl_e_int(nx, ny, nz, scaled, curl);
    for (int m = 0; m < 3 * N; m++) B[m] += curl[m];
  }
  return 0;
}

/* Linear float Yee step + exact conserved leapfrog energy 0.5*||E||^2 + 0.5*<B_prev, B_next> */
int yee_step_float(int nx, int ny, int nz, double alpha, double *E, double *B, double *energy_out) {
  int N = nx * ny * nz;
  if (nx < 2 || ny < 2 || nz < 2 || N > YEE_MAX_N || !isfinite(alpha) || !E || !B) return -1;
  double B_prev[3 * YEE_MAX_N];
  memcpy(B_prev, B, sizeof(double) * (size_t)(3 * N));

  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = yee_idx(nx, ny, nz, i, j, k);
        int ip = yee_idx(nx, ny, nz, i + 1, j, k);
        int jp = yee_idx(nx, ny, nz, i, j + 1, k);
        int kp = yee_idx(nx, ny, nz, i, j, k + 1);
        B[c] -= alpha * ((E[2 * N + jp] - E[2 * N + c]) - (E[N + kp] - E[N + c]));
        B[N + c] -= alpha * ((E[kp] - E[c]) - (E[2 * N + ip] - E[2 * N + c]));
        B[2 * N + c] -= alpha * ((E[N + ip] - E[N + c]) - (E[jp] - E[c]));
      }

  double en = 0.0;
  for (int m = 0; m < 3 * N; m++) en += 0.5 * (E[m] * E[m] + B_prev[m] * B[m]);
  if (energy_out) *energy_out = en;

  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = yee_idx(nx, ny, nz, i, j, k);
        int im = yee_idx(nx, ny, nz, i - 1, j, k);
        int jm = yee_idx(nx, ny, nz, i, j - 1, k);
        int km = yee_idx(nx, ny, nz, i, j, k - 1);
        E[c] += alpha * ((B[2 * N + c] - B[2 * N + jm]) - (B[N + c] - B[N + km]));
        E[N + c] += alpha * ((B[c] - B[km]) - (B[2 * N + c] - B[2 * N + im]));
        E[2 * N + c] += alpha * ((B[N + c] - B[N + im]) - (B[c] - B[jm]));
      }
  return 0;
}

/* Dense (3N)x(3N) integer curl matrix d1 in {-1, 0, +1} for topological bridge analysis */
int yee_incidence_d1(int nx, int ny, int nz, signed char *d1_out) {
  int N = nx * ny * nz, M = 3 * N;
  if (nx < 2 || ny < 2 || nz < 2 || N > 64 || !d1_out) return -1;
  memset(d1_out, 0, (size_t)(M * M));
  for (int i = 0; i < nx; i++)
    for (int j = 0; j < ny; j++)
      for (int k = 0; k < nz; k++) {
        int c = yee_idx(nx, ny, nz, i, j, k);
        int ip = yee_idx(nx, ny, nz, i + 1, j, k);
        int jp = yee_idx(nx, ny, nz, i, j + 1, k);
        int kp = yee_idx(nx, ny, nz, i, j, k + 1);
        /* Cx[c] = Ez[jp] - Ez[c] - Ey[kp] + Ey[c] */
        d1_out[c * M + (2 * N + jp)] += 1; d1_out[c * M + (2 * N + c)] -= 1;
        d1_out[c * M + (N + kp)] -= 1;     d1_out[c * M + (N + c)] += 1;
        /* Cy[c] = Ex[kp] - Ex[c] - Ez[ip] + Ez[c] */
        d1_out[(N + c) * M + kp] += 1;     d1_out[(N + c) * M + c] -= 1;
        d1_out[(N + c) * M + (2 * N + ip)] -= 1; d1_out[(N + c) * M + (2 * N + c)] += 1;
        /* Cz[c] = Ey[ip] - Ey[c] - Ex[jp] + Ex[c] */
        d1_out[(2 * N + c) * M + (N + ip)] += 1; d1_out[(2 * N + c) * M + (N + c)] -= 1;
        d1_out[(2 * N + c) * M + jp] -= 1;       d1_out[(2 * N + c) * M + c] += 1;
      }
  return M;
}

int yee_selfcheck(void) {
  const int nx = 4, ny = 4, nz = 4, N = 64;
  int64_t E0[192], B0[192], E[192], B[192], pot[192], divB[64], divE0[64], divE1[64], f0[6], f1[6];
  for (int m = 0; m < 192; m++) {
    pot[m] = (int64_t)((m * 37 + 11) % 29) - 14;
    E0[m] = (int64_t)((m * 53 + 7) % 41) - 20;
  }
  /* Build divergence-free B0 = d1(pot) + uniform harmonic flux (5, -3, 7) */
  yee_curl_e_int(nx, ny, nz, pot, B0);
  for (int c = 0; c < N; c++) { B0[c] += 5; B0[N + c] -= 3; B0[2 * N + c] += 7; }
  memcpy(E, E0, sizeof E0);
  memcpy(B, B0, sizeof B0);
  yee_div_e_int(nx, ny, nz, E0, divE0);
  yee_harmonic_fluxes(nx, ny, nz, E0, B0, f0);

  for (int t = 0; t < 20; t++) {
    if (yee_step_int(nx, ny, nz, 2, 5, 1, E, B) != 0) return 1;
  }
  yee_div_b_int(nx, ny, nz, B, divB);
  yee_div_e_int(nx, ny, nz, E, divE1);
  yee_harmonic_fluxes(nx, ny, nz, E, B, f1);
  for (int c = 0; c < N; c++) if (divB[c] != 0 || divE1[c] != divE0[c]) return 2;
  for (int a = 0; a < 6; a++) if (f1[a] != f0[a]) return 3;

  for (int t = 0; t < 20; t++) {
    if (yee_step_int(nx, ny, nz, 2, 5, -1, E, B) != 0) return 4;
  }
  if (memcmp(E, E0, sizeof E0) != 0 || memcmp(B, B0, sizeof B0) != 0) return 5;
  return 0;
}

static double yee_cx(const double *x, int n, int i) {
  return (n > 0 && x && isfinite(x[i % n])) ? x[i % n] : 0.0;
}

int yee_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  const int nx = 4, ny = 4, nz = 4, N = 64;
  int64_t E0[192], B0[192], E[192], B[192], pot[192], divB[64], f0[6], f1[6];
  int64_t hbx = (int64_t)floor(10.0 * tanh(yee_cx(x, n, 0)));
  int64_t hby = (int64_t)floor(10.0 * tanh(yee_cx(x, n, 1)));
  int64_t hbz = (int64_t)floor(10.0 * tanh(yee_cx(x, n, 2)));
  for (int c = 0; c < 192; c++) {
    pot[c] = (int64_t)floor(50.0 * sin(0.37 * (double)c + tanh(yee_cx(x, n, c))));
    E0[c] = (int64_t)floor(80.0 * cos(0.23 * (double)c + tanh(yee_cx(x, n, c + 3))));
  }
  yee_curl_e_int(nx, ny, nz, pot, B0);
  for (int c = 0; c < N; c++) { B0[c] += hbx; B0[N + c] += hby; B0[2 * N + c] += hbz; }
  memcpy(E, E0, sizeof E0); memcpy(B, B0, sizeof B0);
  yee_harmonic_fluxes(nx, ny, nz, E0, B0, f0);

  for (int t = 0; t < 16; t++) if (yee_step_int(nx, ny, nz, 1, 2, 1, E, B) != 0) return -2;
  yee_div_b_int(nx, ny, nz, B, divB);
  yee_harmonic_fluxes(nx, ny, nz, E, B, f1);
  int64_t max_divb = 0, flux_drift = 0;
  for (int c = 0; c < N; c++) if (divB[c] != 0) max_divb = 1;
  for (int a = 0; a < 6; a++) if (f1[a] != f0[a]) flux_drift = 1;
  if (max_divb != 0 || flux_drift != 0) return -2;

  double l2_e = 0.0;
  for (int c = 0; c < 192; c++) l2_e += (double)E[c] * (double)E[c];
  for (int t = 0; t < 16; t++) if (yee_step_int(nx, ny, nz, 1, 2, -1, E, B) != 0) return -2;
  if (memcmp(E, E0, sizeof E0) != 0 || memcmp(B, B0, sizeof B0) != 0) return -2;

  double out[6] = {
    sqrt(l2_e), (double)f1[0], (double)f1[3], (double)f1[4], (double)f1[5], (double)(max_divb + flux_drift)
  };
  int k = (m < 6) ? m : 6;
  for (int i = 0; i < k; i++) { if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2; y[i] = out[i]; }
  return k;
}

#endif /* YEE_KERNEL_C */
