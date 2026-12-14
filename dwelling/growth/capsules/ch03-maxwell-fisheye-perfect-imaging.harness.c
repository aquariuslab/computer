/* negative_control: corrupted instance rejection verified below */
/* ch03 harness: a 448-ray fan through the Maxwell fish-eye, every ray checked against
 * closed-form geometry written here (conjugate point, ray circle, stereographic great
 * circle, spherical arc length, Noether charges), plus 6th-order convergence, exact time
 * reversal, and rejection of detuned lenses n = 2/(1+r^2)^(1+eps). */
#include <math.h>
#include <stdio.h>
#include <string.h>

int mfe_trace(double eps, const double *z0, double theta, int nsteps, double *traj, double *zend);
void mfe_launch(double x, double y, double psi, double eps, double *z);
int mfe_image(double eps, double x, double y, double psi, int nsteps, double *zend, double *err);
int mfe_selfcheck(void);
int mfe_port(const double *x, int n, double *y, int m);

#define NS 200
static double traj[4 * (NS + 1)];

static void lift(double x, double y, double *S) {
  double r = x * x + y * y;
  S[0] = 2 * x / (1 + r); S[1] = 2 * y / (1 + r); S[2] = (r - 1) / (1 + r);
}

int main(void) {
  const double PI = 3.14159265358979323846;
  int bad = 0, rays = 0;
  double w_img = 0, w_circ = 0, w_j0 = 0, w_j12 = 0, w_M = 0, w_gc = 0, w_arc = 0, w_shell = 0;
  if (mfe_selfcheck()) bad |= 1;
  for (int ia = 0; ia < 7; ia++)
    for (int ip = 0; ip < 8; ip++)
      for (int is = 0; is < 8; is++) {
        double a = 0.35 + 0.1 * ia, phi = 0.785 * ip + 0.1, psi = phi + PI * (0.56 + 0.125 * is);
        double P[2] = {a * cos(phi), a * sin(phi)}, d[2] = {cos(psi), sin(psi)}, z0[4], ze[4];
        double Ps[2] = {-P[0] / (a * a), -P[1] / (a * a)};
        rays++;
        mfe_launch(P[0], P[1], psi, 0.0, z0);
        if (mfe_trace(0.0, z0, PI, NS, traj, ze)) { bad |= 2; continue; }
        /* conjugate point */
        w_img = fmax(w_img, hypot(ze[0] - Ps[0], ze[1] - Ps[1]));
        /* ray circle through P tangent to d and through P*: centre P + rho nu */
        double nu[2] = {-d[1], d[0]}, D[2] = {P[0] - Ps[0], P[1] - Ps[1]};
        double den = nu[0] * D[0] + nu[1] * D[1], rho = -(D[0] * D[0] + D[1] * D[1]) / (2 * den);
        double C[2] = {P[0] + rho * nu[0], P[1] + rho * nu[1]}, R = fabs(rho);
        /* Noether charges from the launch state, computed here */
        double x = z0[0], y = z0[1], px = z0[2], py = z0[3];
        double J0 = x * py - y * px, J1 = px * (1 + x * x - y * y) + py * 2 * x * y, J2 = px * 2 * x * y + py * (1 - x * x + y * y);
        double M[3] = {J2 / 2, -J1 / 2, J0}, SP[3];
        w_M = fmax(w_M, fabs(sqrt(M[0] * M[0] + M[1] * M[1] + M[2] * M[2]) - 1.0));
        lift(P[0], P[1], SP);
        for (int s = 0; s <= NS; s++) {
          const double *z = traj + 4 * s;
          double S[3], rr = z[0] * z[0] + z[1] * z[1], n = 2.0 / (1.0 + rr);
          w_circ = fmax(w_circ, fabs(hypot(z[0] - C[0], z[1] - C[1]) - R) / (1.0 + R));
          double j0 = z[0] * z[3] - z[1] * z[2];
          double j1 = z[2] * (1 + z[0] * z[0] - z[1] * z[1]) + z[3] * 2 * z[0] * z[1];
          double j2 = z[2] * 2 * z[0] * z[1] + z[3] * (1 - z[0] * z[0] + z[1] * z[1]);
          w_j0 = fmax(w_j0, fabs(j0 - J0));
          w_j12 = fmax(w_j12, fmax(fabs(j1 - J1), fabs(j2 - J2)));
          w_shell = fmax(w_shell, fabs(hypot(z[2], z[3]) / n - 1.0));
          lift(z[0], z[1], S);
          w_gc = fmax(w_gc, fabs(M[0] * S[0] + M[1] * S[1] + M[2] * S[2]));
          double cx = SP[1] * S[2] - SP[2] * S[1], cy = SP[2] * S[0] - SP[0] * S[2], cz = SP[0] * S[1] - SP[1] * S[0];
          double arc = atan2(sqrt(cx * cx + cy * cy + cz * cz), SP[0] * S[0] + SP[1] * S[1] + SP[2] * S[2]);
          w_arc = fmax(w_arc, fabs(arc - PI * s / NS));
        }
      }
  if (!(w_img < 1e-11 && w_circ < 1e-11 && w_j0 < 1e-13 && w_j12 < 1e-11 && w_M < 1e-13 && w_gc < 1e-11 && w_arc < 1e-11 &&
        w_shell < 1e-11))
    bad |= 4;

  /* 6th-order collocation: image error ratio over step halving */
  double e25[3], e50[3], e100[3], zz[4];
  mfe_image(0.0, 0.6, 0.2, 2.5, 25, zz, e25);
  mfe_image(0.0, 0.6, 0.2, 2.5, 50, zz, e50);
  mfe_image(0.0, 0.6, 0.2, 2.5, 100, zz, e100);
  double o1 = log2(e25[0] / e50[0]), o2 = log2(e50[0] / e100[0]);
  if (!(o1 > 5.5 && o1 < 6.5 && o2 > 5.5 && o2 < 6.5)) bad |= 8;

  /* exact time reversal of the symmetric method */
  double z0[4], z1[4], z2[4], rev = 0.0;
  for (int k = 0; k < 6; k++) {
    mfe_launch(0.2 + 0.1 * k, -0.4 + 0.05 * k, 2.0 + 0.3 * k, 0.0, z0);
    mfe_trace(0.0, z0, PI, NS, NULL, z1);
    z1[2] = -z1[2]; z1[3] = -z1[3];
    mfe_trace(0.0, z1, PI, NS, NULL, z2);
    rev = fmax(rev, fmax(hypot(z2[0] - z0[0], z2[1] - z0[1]), hypot(z2[2] + z0[2], z2[3] + z0[3])));
  }
  if (!(rev < 1e-12)) bad |= 16;

  /* closed geodesics: optical length 2 pi returns every ray to its launch phase-space point
   * (Carbon's sharpening); a detuned lens does not close */
  double clo = 0.0, open_min = 1e9;
  for (int k = 0; k < 8; k++) {
    double a = 0.4 + 0.07 * k, phi = 0.9 * k, psi = phi + PI * ((k & 1) ? 0.62 : 1.38), zs[4], zf[4];
    mfe_launch(a * cos(phi), a * sin(phi), psi, 0.0, zs);
    if (mfe_trace(0.0, zs, 2 * PI, 2 * NS, NULL, zf)) { bad |= 256; continue; }
    clo = fmax(clo, fmax(hypot(zf[0] - zs[0], zf[1] - zs[1]), hypot(zf[2] - zs[2], zf[3] - zs[3])));
    mfe_launch(a * cos(phi), a * sin(phi), psi, 0.02, zs);
    if (mfe_trace(0.02, zs, 2 * PI, 2 * NS, NULL, zf) == 0) open_min = fmin(open_min, hypot(zf[0] - zs[0], zf[1] - zs[1]));
  }
  if (!(clo < 1e-11 && open_min > 1e-3)) bad |= 512;

  /* corruption: detuned lenses must miss the conjugate point on every ray of a small fan */
  int det = 0, det_rej = 0;
  double minmiss = 1e9;
  for (int k = 0; k < 4; k++)
    for (int j = 0; j < 6; j++) {
      double eps = 0.0125 * (1 << k), e[3], ze[4];
      det++;
      if (mfe_image(eps, 0.5 * cos(j), 0.5 * sin(j), j + PI * (0.7 + 0.1 * j), NS, ze, e) == 0 && e[0] > 1e-3) det_rej++;
      minmiss = fmin(minmiss, e[0]);
    }
  if (det_rej != det) bad |= 32;

  /* port: determinism, conjugate point, unit charge vector */
  double y1[16], y2[16], xw[3] = {NAN, 1e9, -INFINITY};
  int k1 = mfe_port(NULL, 0, y1, 16), k2 = mfe_port(NULL, 0, y2, 16);
  if (k1 != 12 || k2 != 12 || memcmp(y1, y2, sizeof(double) * 12) || !(y1[7] < 1e-9) || !(fabs(y1[11]) < 1e-12) ||
      !(hypot(y1[5] - y1[3], y1[6] - y1[4]) < 1e-9))
    bad |= 64;
  if (mfe_port(xw, 3, y1, 16) != 12 || mfe_port(xw, 3, NULL, 2) != -1) bad |= 128;

  printf("ch03-maxwell-fisheye-perfect-imaging: rays=%d image=%.1e circle=%.1e greatcircle=%.1e arc=%.1e J0=%.1e "
         "J12=%.1e |M|-1=%.1e order=%.2f/%.2f reversal=%.1e closed_2pi=%.1e detuned_rejected=%d/%d(min_miss=%.3f,open=%.3f) %s\n",
         rays, w_img, w_circ, w_gc, w_arc, w_j0, w_j12, w_M, o1, o2, rev, clo, det_rej, det, minmiss, open_min, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
