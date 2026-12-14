/* ch17 fvh (bridge ch03 mfe x ch06 dgh): Fermat meets Varadhan in the Maxwell fish-eye.
 * The optical distance of n = 2/(1+r^2) between P and Q is reached three independent ways:
 *   closed form   d = angle between the stereographic lifts S(P), S(Q) on the unit sphere;
 *   Fermat        Newton minimization of the discretized optical length sum n(mid)|dz| of a
 *                 polygonal path (normal offsets, tridiagonal Hessian), Richardson in N;
 *   Varadhan      d^2 = lim -4t log k_t(P,Q) from the exact heat kernel of the lens,
 *                 k_t = sum_l (2l+1)/(4 pi) e^{-l(l+1)t} P_l(cos d), with the Van Vleck term
 *                 -4t log k = d^2 + 4t log(4 pi t) - 2t log(d / sin d) + O(t^2), Richardson in t. */
#ifndef FVH_KERNEL_C
#define FVH_KERNEL_C
#include <math.h>
#include <string.h>

#define FVH_PI 3.14159265358979323846
#define FVH_NMAX 128

static void fvh_lift(double x, double y, double *S) {
  double r = x * x + y * y;
  S[0] = 2 * x / (1 + r); S[1] = 2 * y / (1 + r); S[2] = (r - 1) / (1 + r);
}

double fvh_dist(double px, double py, double qx, double qy) {
  double a[3], b[3];
  fvh_lift(px, py, a); fvh_lift(qx, qy, b);
  double c0 = a[1] * b[2] - a[2] * b[1], c1 = a[2] * b[0] - a[0] * b[2], c2 = a[0] * b[1] - a[1] * b[0];
  return atan2(sqrt(c0 * c0 + c1 * c1 + c2 * c2), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

/* n = 2/(1+r^2)^(1+eps) and its gradient */
static double fvh_n(double x, double y, double eps, double *gx, double *gy) {
  double s = 1 + x * x + y * y, n = 2 * pow(s, -(1 + eps)), d = -2 * (1 + eps) * n / s;
  *gx = d * x; *gy = d * y;
  return n;
}

static double fvh_len(const double *z, int N, double eps, double *g) {
  double L = 0;
  if (g) memset(g, 0, sizeof(double) * (size_t)(2 * (N + 1)));
  for (int i = 0; i < N; i++) {
    double dx = z[2 * i + 2] - z[2 * i], dy = z[2 * i + 3] - z[2 * i + 1], l = sqrt(dx * dx + dy * dy), gx, gy;
    double n = fvh_n(0.5 * (z[2 * i] + z[2 * i + 2]), 0.5 * (z[2 * i + 1] + z[2 * i + 3]), eps, &gx, &gy);
    L += n * l;
    if (!g || l == 0) continue;
    double tx = n * dx / l, ty = n * dy / l;
    g[2 * i] += 0.5 * gx * l - tx; g[2 * i + 1] += 0.5 * gy * l - ty;
    g[2 * i + 2] += 0.5 * gx * l + tx; g[2 * i + 3] += 0.5 * gy * l + ty;
  }
  return L;
}

/* minimal discrete optical length with N segments. Points slide only along the chord normal
 * (one unknown each: sliding along the path is a near-flat, ill-posed direction), so Newton
 * solves a scalar tridiagonal system. Returns the length, or -1 if Newton fails. */
double fvh_fermat_n(double px, double py, double qx, double qy, int N, double eps) {
  double z[2 * (FVH_NMAX + 1)], g[2 * (FVH_NMAX + 1)], gp[2 * (FVH_NMAX + 1)], gm[2 * (FVH_NMAX + 1)];
  double a[FVH_NMAX], b[FVH_NMAX], c[FVH_NMAX], r[FVH_NMAX], ds[FVH_NMAX + 1];
  double cx = qx - px, cy = qy - py, cl = sqrt(cx * cx + cy * cy), nx = -cy / cl, ny = cx / cl;
  if (N < 2 || N > FVH_NMAX || !(cl > 0)) return -1;
  for (int i = 0; i <= N; i++) { z[2 * i] = px + cx * i / N; z[2 * i + 1] = py + cy * i / N; }
  double L = fvh_len(z, N, eps, g);
  for (int it = 0; it < 80; it++) {
    double gn = 0;
    for (int j = 1; j < N; j++) gn = fmax(gn, fabs(g[2 * j] * nx + g[2 * j + 1] * ny));
    if (gn < 1e-14) return L;
    for (int j = 1; j < N; j++) {
      const double h = 1e-6;
      z[2 * j] += h * nx; z[2 * j + 1] += h * ny; fvh_len(z, N, eps, gp);
      z[2 * j] -= 2 * h * nx; z[2 * j + 1] -= 2 * h * ny; fvh_len(z, N, eps, gm);
      z[2 * j] += h * nx; z[2 * j + 1] += h * ny;
      for (int k = j - 1; k <= j + 1; k++) {
        double hk = ((gp[2 * k] - gm[2 * k]) * nx + (gp[2 * k + 1] - gm[2 * k + 1]) * ny) / (2 * h);
        if (k == j) b[j] = hk; else if (k == j - 1) c[j - 1] = hk; else a[j + 1] = hk;
      }
      r[j] = -(g[2 * j] * nx + g[2 * j + 1] * ny);
    }
    for (int j = 2; j < N; j++) {   /* Thomas: a = sub, b = diag, c = super */
      if (b[j - 1] == 0) return -1;
      double f = a[j] / b[j - 1];
      b[j] -= f * c[j - 1]; r[j] -= f * r[j - 1];
    }
    ds[N] = 0;
    for (int j = N - 1; j >= 1; j--) { if (b[j] == 0) return -1; ds[j] = (r[j] - (j < N - 1 ? c[j] * ds[j + 1] : 0)) / b[j]; }
    double step = 1.0, Ln;
    for (int ls = 0; ls < 40; ls++) {
      double zt[2 * (FVH_NMAX + 1)];
      memcpy(zt, z, sizeof(double) * (size_t)(2 * (N + 1)));
      for (int j = 1; j < N; j++) { zt[2 * j] += step * ds[j] * nx; zt[2 * j + 1] += step * ds[j] * ny; }
      Ln = fvh_len(zt, N, eps, NULL);
      if (Ln <= L) { memcpy(z, zt, sizeof(double) * (size_t)(2 * (N + 1))); break; }
      step *= 0.5;
    }
    L = fvh_len(z, N, eps, g);
  }
  return L;
}

/* Richardson over N and 2N: the midpoint rule is second order in the segment length */
double fvh_fermat(double px, double py, double qx, double qy, int N, double eps) {
  double a = fvh_fermat_n(px, py, qx, qy, N, eps), b = fvh_fermat_n(px, py, qx, qy, 2 * N, eps);
  return (a < 0 || b < 0) ? -1 : (4 * b - a) / 3;
}

/* exact heat kernel of the unit sphere (= the fish-eye lens) at angular separation gam */
double fvh_heat(double gam, double t) {
  double c = cos(gam), p0 = 1, p1 = c, s = 1.0 / (4 * FVH_PI) + 3.0 / (4 * FVH_PI) * exp(-2 * t) * c;
  for (int l = 1; (double)l * (l + 1) * t < 60.0; l++) {
    double p2 = ((2 * l + 1) * c * p1 - l * p0) / (l + 1);
    s += (2 * l + 3) / (4 * FVH_PI) * exp(-(double)(l + 1) * (l + 2) * t) * p2;
    p0 = p1; p1 = p2;
  }
  return s;
}

/* Varadhan with the Van Vleck correction, Richardson in t (vv = 0 drops the correction) */
double fvh_varadhan(double gam, double t, int vv) {
  double D[2];
  for (int k = 0; k < 2; k++) {
    double tt = t / (1 + k), base = -4 * tt * log(fvh_heat(gam, tt)) - 4 * tt * log(4 * FVH_PI * tt), d = sqrt(fmax(base, 0));
    for (int it = 0; it < 8 && vv; it++) d = sqrt(fmax(base + 2 * tt * log(d > 1e-12 ? d / sin(d) : 1.0), 0));
    D[k] = vv ? d * d : base;
  }
  return sqrt(fmax((4 * D[1] - D[0]) / 3, 0));
}

int fvh_selfcheck(void) {
  double d = fvh_dist(0.3, -0.2, 0.55, 0.1), f = fvh_fermat(0.3, -0.2, 0.55, 0.1, 16, 0.0), v = fvh_varadhan(d, 0.02, 1);
  if (!(fabs(f - d) < 1e-6) || !(fabs(v - d) < 2e-5)) return 1;
  if (!(fabs(fvh_fermat(0.3, -0.2, 0.55, 0.1, 16, 0.05) - d) > 1e-3)) return 2;
  return fabs(fvh_varadhan(d, 0.02, 0) - d) > 10 * fabs(v - d) ? 0 : 3;
}

/* x0, x1 -> P in the disc |P| < 1.2, x2 -> direction, x3 -> separation d in [0.15, 0.5] on
 * the sphere. y = [Px, Py, Qx, Qy, d exact, d Fermat, d Varadhan, Fermat err, Varadhan err,
 * heat kernel k_0.02, Varadhan err without Van Vleck] */
int fvh_port(const double *x, int n, double *y, int m) {
  double v[4] = {0.2, -0.3, 0.7, 0.1}, out[11];
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  for (int i = 0; i < 4 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
  double px = 0.85 * tanh(v[0]), py = 0.85 * tanh(v[1]), ang = fmod(v[2], 2 * FVH_PI), sep = 0.325 + 0.175 * tanh(v[3]);
  double S[3], T[3], u[3], w[3], Q[3];
  fvh_lift(px, py, S);
  T[0] = -S[1]; T[1] = S[0]; T[2] = 0;
  double tn = sqrt(T[0] * T[0] + T[1] * T[1]);
  if (tn < 1e-9) { T[0] = 1; T[1] = 0; tn = 1; }
  for (int k = 0; k < 3; k++) u[k] = T[k] / tn;
  w[0] = S[1] * u[2] - S[2] * u[1]; w[1] = S[2] * u[0] - S[0] * u[2]; w[2] = S[0] * u[1] - S[1] * u[0];
  for (int k = 0; k < 3; k++) Q[k] = cos(sep) * S[k] + sin(sep) * (cos(ang) * u[k] + sin(ang) * w[k]);
  if (Q[2] > 0.95) return -2;
  double qx = Q[0] / (1 - Q[2]), qy = Q[1] / (1 - Q[2]);
  double d = fvh_dist(px, py, qx, qy), f = fvh_fermat(px, py, qx, qy, 24, 0.0), vr = fvh_varadhan(d, 0.02, 1);
  if (f < 0 || !(fabs(f - d) < 1e-6) || !(fabs(vr - d) < 3e-5)) return -2;
  out[0] = px; out[1] = py; out[2] = qx; out[3] = qy; out[4] = d; out[5] = f; out[6] = vr;
  out[7] = f - d; out[8] = vr - d; out[9] = fvh_heat(d, 0.02); out[10] = fvh_varadhan(d, 0.02, 0) - d;
  if (m > 11) m = 11;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
