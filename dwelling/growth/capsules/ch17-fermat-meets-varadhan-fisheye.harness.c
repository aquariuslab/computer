/* negative_control: corrupted instance rejection verified below */
/* ch17 harness: both parents fused here as oracles.
 * ch03 mfe: the actual fish-eye ray, launched along the great circle through P, Q, P*,
 *           must land on Q after optical length d (Gauss-Legendre ray ODE).
 * ch06 dgh: Carbon's heat method on a flat hexagonal disc with conformal factor n must
 *           approach d with mesh refinement (discrete PDE route).
 * Oracle written here: the chordal identity sin(d/2) = |P-Q| / sqrt((1+|P|^2)(1+|Q|^2)).
 * Corruptions: a detuned lens, Varadhan without the Van Vleck term, a ray launched the
 * wrong way round the great circle. */
/* #include "ch03-maxwell-fisheye-perfect-imaging.kernel.c" (fused via dependsOn) */
/* #include "ch06-cotangent-geodesic-heat-surface.kernel.c" (fused via dependsOn) */
#include <stdio.h>

double fvh_dist(double px, double py, double qx, double qy);
double fvh_fermat(double px, double py, double qx, double qy, int N, double eps);
double fvh_varadhan(double gam, double t, int vv);
int fvh_selfcheck(void);
int fvh_port(const double *x, int n, double *y, int m);

/* hexagonal disc of radius 1 with k rings */
static int hx_disc(int k, double *v, int *f, int *nf) {
  int nv = 1, start[16], t = 0;
  v[0] = v[1] = v[2] = 0;
  for (int r = 1; r <= k; r++) {
    start[r] = nv;
    for (int s = 0; s < 6; s++)
      for (int j = 0; j < r; j++) {
        double a0 = s * 1.0471975511965976, a1 = (s + 1) * 1.0471975511965976, u = (double)j / r, rr = (double)r / k;
        v[3 * nv] = rr * ((1 - u) * cos(a0) + u * cos(a1)); v[3 * nv + 1] = rr * ((1 - u) * sin(a0) + u * sin(a1)); v[3 * nv + 2] = 0;
        nv++;
      }
  }
  for (int s = 0; s < 6; s++) { f[t++] = 0; f[t++] = 1 + s; f[t++] = 1 + (s + 1) % 6; }
  for (int r = 1; r < k; r++) {
    int n0 = 6 * r, n1 = 6 * (r + 1);
    for (int s = 0; s < 6; s++) {
      for (int j = 0; j < r; j++) {
        int u0 = start[r] + (s * r + j) % n0, u1 = start[r] + (s * r + j + 1) % n0;
        int w0 = start[r + 1] + (s * (r + 1) + j) % n1, w1 = start[r + 1] + (s * (r + 1) + j + 1) % n1;
        f[t++] = u0; f[t++] = w0; f[t++] = w1; f[t++] = u0; f[t++] = w1; f[t++] = u1;
      }
      f[t++] = start[r] + ((s + 1) * r) % n0; f[t++] = start[r + 1] + (s * (r + 1) + r) % n1; f[t++] = start[r + 1] + (s * (r + 1) + r + 1) % n1;
    }
  }
  *nf = t / 3;
  return nv;
}

static double hx_heat_rms(int k) {
  static double v[3 * 256], om[256], dist[256];
  static int f[3 * 512];
  int nf, nv = hx_disc(k, v, f, &nf), src = 0;
  double best = 1e9;
  for (int i = 0; i < nv; i++) {
    double e = hypot(v[3 * i] - 0.45, v[3 * i + 1] - 0.2);
    if (e < best) { best = e; src = i; }
    om[i] = 2.0 / (1.0 + v[3 * i] * v[3 * i] + v[3 * i + 1] * v[3 * i + 1]);
  }
  if (dgh_geodesic_heat(nv, nf, v, f, om, src, 1.0, dist)) return 1e9;
  double s = 0;
  for (int i = 0; i < nv; i++) { double e = dist[i] - fvh_dist(v[3 * src], v[3 * src + 1], v[3 * i], v[3 * i + 1]); s += e * e; }
  return sqrt(s / nv);
}

int main(void) {
  int bad = 0, pairs = 0, ray_ok = 0, wrong_way = 0, wrong_rej = 0, det = 0, det_rej = 0;
  double w_chord = 0, w_ferm = 0, w_var = 0, w_ray = 0, vv_ratio = 1e9;
  if (fvh_selfcheck()) bad |= 1;
  for (int k = 0; k < 48; k++) {
    double x[4] = {1.6 * sin(1.3 * k + 0.2), 1.6 * cos(0.7 * k), 0.9 * k, 2.0 * sin(0.37 * k)}, y[11];
    if (fvh_port(x, 4, y, 11) != 11) { bad |= 2; continue; }
    double px = y[0], py = y[1], qx = y[2], qy = y[3], d = fvh_dist(px, py, qx, qy);
    pairs++;
    /* independent chordal identity */
    double chord = 2 * asin(hypot(px - qx, py - qy) / sqrt((1 + px * px + py * py) * (1 + qx * qx + qy * qy)));
    w_chord = fmax(w_chord, fabs(chord - d));
    w_ferm = fmax(w_ferm, fabs(fvh_fermat(px, py, qx, qy, 24, 0.0) - d));
    double ve = fabs(fvh_varadhan(d, 0.02, 1) - d), ve0 = fabs(fvh_varadhan(d, 0.02, 0) - d);
    w_var = fmax(w_var, ve);
    vv_ratio = fmin(vv_ratio, ve0 / fmax(ve, 1e-300));
    /* ch03 ray: great circle through P, Q, P* -> circumcentre -> tangent at P toward Q */
    double sx = -px / (px * px + py * py), sy = -py / (px * px + py * py);
    double ax = qx - px, ay = qy - py, bx = sx - px, by = sy - py, dd = 2 * (ax * by - ay * bx);
    double ux = (by * (ax * ax + ay * ay) - ay * (bx * bx + by * by)) / dd, uy = (ax * (bx * bx + by * by) - bx * (ax * ax + ay * ay)) / dd;
    double cx = px + ux, cy = py + uy, tx = -(py - cy), ty = px - cx;
    double aq = atan2(qy - cy, qx - cx) - atan2(py - cy, px - cx), as = atan2(sy - cy, sx - cx) - atan2(py - cy, px - cx);
    aq = fmod(aq + 4 * MFE_PI, 2 * MFE_PI); as = fmod(as + 4 * MFE_PI, 2 * MFE_PI);
    if (aq > as) { tx = -tx; ty = -ty; }   /* go the way that meets Q before P* */
    double z0[4], ze[4];
    for (int dir = 0; dir < 2; dir++) {
      double psi = atan2(dir ? -ty : ty, dir ? -tx : tx);
      mfe_launch(px, py, psi, 0.0, z0);
      if (mfe_trace(0.0, z0, d, 200, NULL, ze)) { bad |= 4; continue; }
      double miss = hypot(ze[0] - qx, ze[1] - qy);
      if (!dir) { w_ray = fmax(w_ray, miss); ray_ok += miss < 1e-10; }
      else { wrong_way++; wrong_rej += miss > 1e-3; }
    }
    if (k % 6 == 0) { det++; det_rej += fabs(fvh_fermat(px, py, qx, qy, 24, 0.05) - d) > 1e-3; }
  }
  /* ch06 heat method: first-order convergence toward the optical distance */
  double e4 = hx_heat_rms(4), e8 = hx_heat_rms(8);
  if (!(w_chord < 1e-13 && w_ferm < 1e-9 && w_var < 5e-6 && ray_ok == pairs && wrong_rej == wrong_way && det_rej == det && vv_ratio > 50 &&
        e8 < 0.06 && e4 / e8 > 1.5 && pairs == 48))
    bad |= 8;
  double y1[16], y2[16], xw[4] = {NAN, 1e9, -INFINITY, 2};
  int k1 = fvh_port(NULL, 0, y1, 16), k2 = fvh_port(NULL, 0, y2, 16);
  if (k1 != 11 || k2 != 11 || memcmp(y1, y2, sizeof(double) * 11) || !(fabs(y1[7]) < 1e-9)) bad |= 16;
  if (fvh_port(xw, 4, y1, 16) != 11 || fvh_port(xw, 4, NULL, 1) != -1) bad |= 32;
  printf("ch17-fermat-meets-varadhan-fisheye: pairs=%d chordal=%.1e fermat=%.1e varadhan=%.1e(vanvleck_gain=%.0fx) "
         "mfe_ray_lands_on_Q=%d/%d(%.1e) dgh_heat_rms=%.4f->%.4f(ratio %.2f) wrong_way_rejected=%d/%d detuned_rejected=%d/%d %s\n",
         pairs, w_chord, w_ferm, w_var, vv_ratio, ray_ok, pairs, w_ray, e4, e8, e4 / e8, wrong_rej, wrong_way, det_rej, det, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
