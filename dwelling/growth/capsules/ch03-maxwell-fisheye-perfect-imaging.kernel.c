/* ch03 mfe: Maxwell fish-eye perfect imaging from a hidden SO(3) symmetry.
 * Rays of n = 2/(1+r^2)^(1+eps) are geodesics of g = n^2 |dr|^2. They are traced in optical
 * length theta with the 3-stage Gauss-Legendre collocation (order 6, symplectic, symmetric):
 *   K = |p|^2 / (2 n^2),  dr/dtheta = p n^-2,  dp/dtheta = -(|p|^2/2) grad(n^-2).
 * eps = 0 is the unit sphere seen through stereographic projection: every ray from P reaches
 * P* = -P/|P|^2 after optical length exactly pi, the Noether charges
 *   J0 = x py - y px,  J1 = p.(1+x^2-y^2, 2xy),  J2 = p.(2xy, 1-x^2+y^2)
 * are conserved, and M = (J2/2, -J1/2, J0) is the unit normal of the great circle the ray
 * lifts to. eps != 0 is a detuned lens that must fail to image. */
#ifndef MFE_KERNEL_C
#define MFE_KERNEL_C
#include <math.h>
#include <string.h>

#define MFE_PI 3.14159265358979323846
#define MFE_MAXIT 80

/* w = n^-2 and its gradient */
static double mfe_w(double x, double y, double eps, double *gx, double *gy) {
  double s = 1.0 + x * x + y * y, w, d;
  if (eps == 0.0) { w = 0.25 * s * s; d = s; }
  else { double e = 2.0 + 2.0 * eps; w = 0.25 * pow(s, e); d = 0.5 * e * pow(s, e - 1.0); }
  *gx = d * x; *gy = d * y;
  return w;
}

static void mfe_f(const double *z, double eps, double *dz) {
  double gx, gy, w = mfe_w(z[0], z[1], eps, &gx, &gy), hp = 0.5 * (z[2] * z[2] + z[3] * z[3]);
  dz[0] = w * z[2]; dz[1] = w * z[3]; dz[2] = -hp * gx; dz[3] = -hp * gy;
}

double mfe_index(double x, double y, double eps) { return 2.0 * pow(1.0 + x * x + y * y, -(1.0 + eps)); }

/* state z = (x, y, px, py) launched from (x, y) in direction psi with |p| = n */
void mfe_launch(double x, double y, double psi, double eps, double *z) {
  double n = mfe_index(x, y, eps);
  z[0] = x; z[1] = y; z[2] = n * cos(psi); z[3] = n * sin(psi);
}

/* one Gauss-Legendre 3-stage step; returns 0 or -1 if the collocation does not converge */
static int mfe_step(double *z, double h, double eps) {
  const double r = sqrt(15.0);
  const double A[3][3] = {{5.0 / 36, 2.0 / 9 - r / 15, 5.0 / 36 - r / 30},
                          {5.0 / 36 + r / 24, 2.0 / 9, 5.0 / 36 - r / 24},
                          {5.0 / 36 + r / 30, 2.0 / 9 + r / 15, 5.0 / 36}};
  const double b[3] = {5.0 / 18, 4.0 / 9, 5.0 / 18};
  double K[3][4], Z[4];
  mfe_f(z, eps, K[0]);
  memcpy(K[1], K[0], sizeof K[0]);
  memcpy(K[2], K[0], sizeof K[0]);
  double dprev = 1e300;
  for (int it = 0; it < MFE_MAXIT; it++) {
    double dmax = 0.0, kmax = 0.0;
    for (int i = 0; i < 3; i++) {
      double Kn[4];
      for (int c = 0; c < 4; c++) Z[c] = z[c] + h * (A[i][0] * K[0][c] + A[i][1] * K[1][c] + A[i][2] * K[2][c]);
      mfe_f(Z, eps, Kn);
      for (int c = 0; c < 4; c++) {
        dmax = fmax(dmax, fabs(Kn[c] - K[i][c]));
        kmax = fmax(kmax, fabs(Kn[c]));
        K[i][c] = Kn[c];
      }
    }
    if (dmax <= 2e-16 * (1.0 + kmax) || (dmax >= dprev && dmax <= 1e-12 * (1.0 + kmax))) {
      for (int c = 0; c < 4; c++) z[c] += h * (b[0] * K[0][c] + b[1] * K[1][c] + b[2] * K[2][c]);
      return 0;
    }
    dprev = dmax;
  }
  return -1;
}

/* trace optical length theta in nsteps; traj (optional) gets (nsteps+1) states */
int mfe_trace(double eps, const double *z0, double theta, int nsteps, double *traj, double *zend) {
  double z[4];
  if (!z0 || !zend || nsteps < 1 || nsteps > 1000000 || !isfinite(theta)) return -1;
  memcpy(z, z0, sizeof z);
  if (traj) memcpy(traj, z, sizeof z);
  for (int s = 1; s <= nsteps; s++) {
    if (mfe_step(z, theta / nsteps, eps) < 0) return -2;
    if (traj) memcpy(traj + 4 * s, z, sizeof z);
  }
  memcpy(zend, z, sizeof z);
  return 0;
}

/* J = (J0, J1, J2, |M|) */
void mfe_charges(const double *z, double *J) {
  double x = z[0], y = z[1], px = z[2], py = z[3];
  J[0] = x * py - y * px;
  J[1] = px * (1.0 + x * x - y * y) + py * 2.0 * x * y;
  J[2] = px * 2.0 * x * y + py * (1.0 - x * x + y * y);
  J[3] = sqrt(0.25 * J[2] * J[2] + 0.25 * J[1] * J[1] + J[0] * J[0]);
}

/* launch from (x,y) at psi, trace optical length pi; err[0] = |end - P*|,
 * err[1] = max conserved-charge drift, err[2] = | |M| - 1 | */
int mfe_image(double eps, double x, double y, double psi, int nsteps, double *zend, double *err) {
  double z0[4], J0[4], J1[4], r2 = x * x + y * y;
  if (!zend || !err || !(r2 > 1e-12) || !isfinite(psi)) return -1;
  mfe_launch(x, y, psi, eps, z0);
  int rc = mfe_trace(eps, z0, MFE_PI, nsteps, NULL, zend);
  if (rc) return rc;
  mfe_charges(z0, J0);
  mfe_charges(zend, J1);
  err[0] = hypot(zend[0] + x / r2, zend[1] + y / r2);
  err[1] = fmax(fabs(J1[0] - J0[0]), fmax(fabs(J1[1] - J0[1]), fabs(J1[2] - J0[2])));
  err[2] = fabs(J0[3] - 1.0);
  return 0;
}

int mfe_selfcheck(void) {
  double ze[4], e[3], z0[4], zb[4];
  for (int k = 0; k < 5; k++) {
    double psi = MFE_PI * (0.55 + 0.22 * k);
    if (mfe_image(0.0, 0.6, 0.2, psi, 160, ze, e) || !(e[0] < 1e-10 && e[1] < 1e-10 && e[2] < 1e-13)) return 1 + k;
  }
  mfe_launch(-0.3, 0.5, 0.4, 0.0, z0);
  if (mfe_trace(0.0, z0, MFE_PI, 160, NULL, ze)) return 6;
  ze[2] = -ze[2]; ze[3] = -ze[3];
  if (mfe_trace(0.0, ze, MFE_PI, 160, NULL, zb) || hypot(zb[0] + 0.3, zb[1] - 0.5) > 1e-12) return 7;
  if (mfe_image(0.05, 0.6, 0.2, MFE_PI, 160, ze, e) || !(e[0] > 1e-3)) return 8;
  return 0;
}

/* x0 -> |P| in [0.35, 0.95], x1 -> polar angle of P, x2 -> launch angle psi in
 * (0.55 pi, 1.45 pi) relative to the outward radial direction (the ray stays inside |r| < 1/|P|).
 * y = [|P|, angle, psi, P*x, P*y, end x, end y, image error, J0, J1, J2, |M|-1] */
int mfe_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  double v[3] = {0.0, 0.0, 0.0}, ze[4], e[3], J[4], out[12];
  for (int i = 0; i < 3 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
  double a = 0.35 + 0.3 * (1.0 + tanh(v[0])), phi = fmod(v[1] + 0.4, 2.0 * MFE_PI);
  double psi = phi + MFE_PI * (1.0 + 0.45 * tanh(v[2] + 0.5));
  double px = a * cos(phi), py = a * sin(phi);
  if (mfe_image(0.0, px, py, psi, 200, ze, e)) return -2;
  if (!(e[0] < 1e-9 && e[1] < 1e-9 && e[2] < 1e-12)) return -2;
  mfe_charges(ze, J);
  out[0] = a; out[1] = phi; out[2] = psi; out[3] = -px / (a * a); out[4] = -py / (a * a);
  out[5] = ze[0]; out[6] = ze[1]; out[7] = e[0]; out[8] = J[0]; out[9] = J[1]; out[10] = J[2]; out[11] = J[3] - 1.0;
  if (m > 12) m = 12;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
