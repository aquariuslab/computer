/* negative_control: corrupted instance rejection verified below */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

extern int dgh_gauss_bonnet(int nv, int nf, const double *verts, const int *faces,
                            double *curv_out, double *total_curv_out, int *euler_chi_out);
extern int dgh_geodesic_heat(int nv, int nf, const double *verts, const int *faces,
                             const double *omega_v, int src, double time_mult, double *dist_out);
extern int dgh_hodge1_betti(int nv, int nf, const double *verts, const int *faces,
                            int *ne_out, int *betti1_out, double *spectral_gap_out);
extern int dgh_selfcheck(void);
extern int dgh_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846

static int fail(const char *msg) {
  printf("ch06-cotangent-geodesic-heat-surface: %s FAIL\n", msg);
  return 1;
}

static uint64_t rng_next(uint64_t *s) {
  uint64_t z = (*s += 0x9e3779b97f4a7c15ULL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
  return z ^ (z >> 31);
}

static void subdivide_sphere(int *nv, int *nf, double *verts, int *faces) {
  int old_nf = *nf, cur_nv = *nv;
  int eu[800], ev[800], em[800], ne = 0, new_faces[3 * 512];

  for (int f = 0; f < old_nf; f++) {
    int tri[3] = {faces[3 * f], faces[3 * f + 1], faces[3 * f + 2]}, mid[3];
    for (int k = 0; k < 3; k++) {
      int a = tri[k], b = tri[(k + 1) % 3];
      int u = (a < b) ? a : b, v = (a < b) ? b : a, found = -1;
      for (int e = 0; e < ne; e++) if (eu[e] == u && ev[e] == v) { found = em[e]; break; }
      if (found < 0) {
        double mx = 0.5 * (verts[3 * u] + verts[3 * v]);
        double my = 0.5 * (verts[3 * u + 1] + verts[3 * v + 1]);
        double mz = 0.5 * (verts[3 * u + 2] + verts[3 * v + 2]);
        double nrm = sqrt(mx * mx + my * my + mz * mz);
        found = cur_nv++;
        verts[3 * found] = mx / nrm;
        verts[3 * found + 1] = my / nrm;
        verts[3 * found + 2] = mz / nrm;
        eu[ne] = u; ev[ne] = v; em[ne] = found; ne++;
      }
      mid[k] = found;
    }
    int *np = &new_faces[12 * f];
    np[0] = tri[0]; np[1] = mid[0]; np[2] = mid[2];
    np[3] = tri[1]; np[4] = mid[1]; np[5] = mid[0];
    np[6] = tri[2]; np[7] = mid[2]; np[8] = mid[1];
    np[9] = mid[0]; np[10] = mid[1]; np[11] = mid[2];
  }
  *nv = cur_nv;
  *nf = 4 * old_nf;
  for (int i = 0; i < 3 * (*nf); i++) faces[i] = new_faces[i];
}

static void build_hex_disc(int rings, int *dnv_out, int *dnf_out, double *dv, int *dfaces) {
  int dnv = 1, dnf = 0, ring_start[12];
  ring_start[0] = 0;
  dv[0] = 0.0; dv[1] = 0.0; dv[2] = 0.0;
  for (int k = 1; k <= rings; k++) {
    ring_start[k] = dnv;
    double rk = (double)k / (double)rings;
    for (int s = 0; s < 6; s++) {
      double th0 = (H_PI / 3.0) * (double)s, th1 = (H_PI / 3.0) * (double)(s + 1);
      double x0 = rk * cos(th0), y0 = rk * sin(th0), x1 = rk * cos(th1), y1 = rk * sin(th1);
      for (int j = 0; j < k; j++) {
        double t = (double)j / (double)k;
        dv[3 * dnv] = (1.0 - t) * x0 + t * x1;
        dv[3 * dnv + 1] = (1.0 - t) * y0 + t * y1;
        dv[3 * dnv + 2] = 0.0;
        dnv++;
      }
    }
  }
  for (int s = 0; s < 6; s++) {
    dfaces[3 * dnf] = 0; dfaces[3 * dnf + 1] = 1 + s; dfaces[3 * dnf + 2] = 1 + ((s + 1) % 6); dnf++;
  }
  for (int k = 1; k < rings; k++) {
    int b0 = ring_start[k], b1 = ring_start[k + 1], n0 = 6 * k, n1 = 6 * (k + 1);
    for (int s = 0; s < 6; s++) {
      for (int j = 0; j < k; j++) {
        int u0 = b0 + (s * k + j) % n0, u1 = b0 + (s * k + j + 1) % n0;
        int w0 = b1 + (s * (k + 1) + j) % n1, w1 = b1 + (s * (k + 1) + j + 1) % n1;
        dfaces[3 * dnf] = u0; dfaces[3 * dnf + 1] = w0; dfaces[3 * dnf + 2] = w1; dnf++;
        dfaces[3 * dnf] = u0; dfaces[3 * dnf + 1] = w1; dfaces[3 * dnf + 2] = u1; dnf++;
      }
      int u_end = b0 + ((s + 1) * k) % n0;
      int w_a = b1 + (s * (k + 1) + k) % n1, w_b = b1 + (s * (k + 1) + k + 1) % n1;
      dfaces[3 * dnf] = u_end; dfaces[3 * dnf + 1] = w_a; dfaces[3 * dnf + 2] = w_b; dnf++;
    }
  }
  *dnv_out = dnv; *dnf_out = dnf;
}

static void stereo_lift(double x, double y, double *S) {
  double r2 = x * x + y * y;
  S[0] = 2.0 * x / (1.0 + r2);
  S[1] = 2.0 * y / (1.0 + r2);
  S[2] = (1.0 - r2) / (1.0 + r2);
}

static double sphere_rms_eval(int nv, int nf, const double *sv, const int *sf) {
  double dist[256], err2 = 0.0;
  if (dgh_geodesic_heat(nv, nf, sv, sf, NULL, 0, 1.5, dist) != 0) return 1e9;
  for (int i = 0; i < nv; i++) {
    double dot = sv[0] * sv[3 * i] + sv[1] * sv[3 * i + 1] + sv[2] * sv[3 * i + 2];
    if (dot > 1.0) dot = 1.0;
    if (dot < -1.0) dot = -1.0;
    double df = dist[i] - acos(dot);
    err2 += df * df;
  }
  return sqrt(err2 / (double)nv);
}

/* Off-centre anisotropic stereographic fish-eye RMS on hex disc of given ring resolution */
static double fisheye_offcentre_rms(int rings) {
  double dv[3 * 256], omega[256], d_conf[256];
  int dfaces[3 * 512], dnv = 0, dnf = 0;
  build_hex_disc(rings, &dnv, &dnf, dv, dfaces);

  int src = 0;
  double best_d2 = 1e9;
  for (int i = 0; i < dnv; i++) {
    double dx = dv[3 * i] - 0.42, dy = dv[3 * i + 1] - 0.21;
    double d2 = dx * dx + dy * dy;
    if (d2 < best_d2) { best_d2 = d2; src = i; }
    double r2 = dv[3 * i] * dv[3 * i] + dv[3 * i + 1] * dv[3 * i + 1];
    omega[i] = 2.0 / (1.0 + r2);
  }
  if (dgh_geodesic_heat(dnv, dnf, dv, dfaces, omega, src, 1.0, d_conf) != 0) return 1e9;

  double S0[3], err2 = 0.0;
  stereo_lift(dv[3 * src], dv[3 * src + 1], S0);
  for (int i = 0; i < dnv; i++) {
    double Si[3];
    stereo_lift(dv[3 * i], dv[3 * i + 1], Si);
    double dot = S0[0] * Si[0] + S0[1] * Si[1] + S0[2] * Si[2];
    if (dot > 1.0) dot = 1.0;
    if (dot < -1.0) dot = -1.0;
    double exact_d = acos(dot);
    double df = d_conf[i] - exact_d;
    err2 += df * df;
  }
  return sqrt(err2 / (double)dnv);
}

/* Independent angle-defect curvature oracle using Euclidean law of cosines */
static double independent_total_defect(int nv, int nf, const double *verts,
                                       const int *faces, int is_closed) {
  double ang_sum[256] = {0};
  int bdry_cnt[256] = {0};
  if (!is_closed) {
    for (int f = 0; f < nf; f++)
      for (int k = 0; k < 3; k++) {
        int a = faces[3 * f + k], b = faces[3 * f + ((k + 1) % 3)], shared = 0;
        for (int g = 0; g < nf; g++) {
          if (g == f) continue;
          int c0 = faces[3 * g], c1 = faces[3 * g + 1], c2 = faces[3 * g + 2];
          if ((c0 == a || c1 == a || c2 == a) && (c0 == b || c1 == b || c2 == b)) shared++;
        }
        if (shared == 0) { bdry_cnt[a]++; bdry_cnt[b]++; }
      }
  }
  for (int f = 0; f < nf; f++) {
    int id[3] = {faces[3 * f], faces[3 * f + 1], faces[3 * f + 2]};
    double L[3];
    for (int k = 0; k < 3; k++) {
      int p = id[(k + 1) % 3], q = id[(k + 2) % 3];
      double dx = verts[3 * p] - verts[3 * q], dy = verts[3 * p + 1] - verts[3 * q + 1], dz = verts[3 * p + 2] - verts[3 * q + 2];
      L[k] = sqrt(dx * dx + dy * dy + dz * dz);
    }
    for (int k = 0; k < 3; k++) {
      double b = L[(k + 1) % 3], c = L[(k + 2) % 3], a = L[k];
      double cs = (b * b + c * c - a * a) / (2.0 * b * c);
      if (cs > 1.0) cs = 1.0;
      if (cs < -1.0) cs = -1.0;
      ang_sum[id[k]] += acos(cs);
    }
  }
  double tot = 0.0;
  for (int i = 0; i < nv; i++) tot += ((!is_closed && bdry_cnt[i] > 0) ? H_PI : (2.0 * H_PI)) - ang_sum[i];
  return tot;
}

int main(void) {
  if (dgh_selfcheck() != 0) return fail("selfcheck");

  /* 1. Multi-resolution spherical geodesic convergence (1x vs 2x subdivided icosphere) */
  double sv[3 * 256], curv[256], dist0[256], dist77[256];
  int sf[3 * 512];
  double phi = 0.5 * (1.0 + sqrt(5.0)), nrm = sqrt(1.0 + phi * phi), a = 1.0 / nrm, b = phi / nrm;
  const double raw[36] = {-a,b,0, a,b,0, -a,-b,0, a,-b,0, 0,-a,b, 0,a,b,
                           0,-a,-b, 0,a,-b, b,0,-a, b,0,a, -b,0,-a, -b,0,a};
  const int tf[60] = {0,11,5, 0,5,1, 0,1,7, 0,7,10, 0,10,11, 1,5,9, 5,11,4, 11,10,2, 10,7,6, 7,1,8,
                      3,9,4, 3,4,2, 3,2,6, 3,6,8, 3,8,9, 4,9,5, 2,4,11, 6,2,10, 8,6,7, 9,8,1};
  for (int i = 0; i < 36; i++) sv[i] = raw[i];
  for (int i = 0; i < 60; i++) sf[i] = tf[i];
  int nv = 12, nf = 20;
  subdivide_sphere(&nv, &nf, sv, sf); /* V=42, F=80 */
  double sph_rms1 = sphere_rms_eval(nv, nf, sv, sf);
  subdivide_sphere(&nv, &nf, sv, sf); /* V=162, F=320 */
  double sph_rms2 = sphere_rms_eval(nv, nf, sv, sf);
  double sph_ratio = sph_rms1 / sph_rms2;
  if (!(sph_rms2 < 0.05 && sph_ratio > 1.7)) return fail("sphere_convergence_order");

  if (dgh_geodesic_heat(nv, nf, sv, sf, NULL, 0, 1.5, dist0) ||
      dgh_geodesic_heat(nv, nf, sv, sf, NULL, 77, 1.5, dist77)) return fail("sphere_sym_call");
  if (fabs(dist0[77] - dist77[0]) > 0.025) return fail("geodesic_symmetry");

  /* 2. Multi-resolution OFF-CENTRE anisotropic Fish-Eye conformal geodesic convergence (rings=4 vs 8) */
  double fe_rms4 = fisheye_offcentre_rms(4); /* V=61, F=96 */
  double fe_rms8 = fisheye_offcentre_rms(8); /* V=217, F=384 */
  double fe_ratio = fe_rms4 / fe_rms8;
  if (!(fe_rms8 < 0.055 && fe_ratio > 1.55)) return fail("fisheye_offcentre_convergence");

  /* 3. Gauss-Bonnet integer invariance under random 3D deformations */
  uint64_t seed = 0xD64C07A46E0DE51CULL;
  double tot = 0.0;
  int chi = 0;
  for (int i = 0; i < nv; i++) {
    double amp = 0.75 + 0.5 * ((double)(rng_next(&seed) & 0xFFFFULL) / 65536.0);
    sv[3 * i] *= amp; sv[3 * i + 1] *= amp; sv[3 * i + 2] *= amp;
  }
  if (dgh_gauss_bonnet(nv, nf, sv, sf, curv, &tot, &chi) != 0 || chi != 2) return fail("gb_sphere");
  if (fabs(tot - independent_total_defect(nv, nf, sv, sf, 1)) > 1e-9) return fail("gb_sphere_indep");

  double dv[3 * 256]; int dfaces[3 * 512], dnv = 0, dnf = 0;
  build_hex_disc(5, &dnv, &dnf, dv, dfaces);
  if (dgh_gauss_bonnet(dnv, dnf, dv, dfaces, curv, &tot, &chi) != 0 || chi != 1) return fail("gb_disc");
  if (fabs(tot - independent_total_defect(dnv, dnf, dv, dfaces, 0)) > 1e-9) return fail("gb_disc_indep");

  /* 4. DEC Hodge 1-Cohomology Betti numbers AND metric invariance under random vertex jitter */
  double tv[27], tv_jit[27];
  int tf_torus[54], tf_klein[54];
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 3; j++) {
      int idx = 3 * i + j;
      double u = 2.0 * H_PI * (double)i / 3.0, w = 2.0 * H_PI * (double)j / 3.0;
      tv[3 * idx] = (2.2 + cos(w)) * cos(u);
      tv[3 * idx + 1] = (2.2 + cos(w)) * sin(u);
      tv[3 * idx + 2] = sin(w) + 0.13 * (double)(i - j);
    }
  for (int i = 0; i < 27; i++)
    tv_jit[i] = tv[i] + 0.18 * (((double)(rng_next(&seed) & 0xFFFFULL) / 32768.0) - 1.0);

  int fidx = 0;
  for (int i = 0; i < 3; i++) {
    int i1 = (i + 1) % 3;
    for (int j = 0; j < 3; j++) {
      int j1 = (j + 1) % 3, v00 = 3 * i + j, v01 = 3 * i + j1, t10 = 3 * i1 + j, t11 = 3 * i1 + j1;
      tf_torus[3 * fidx] = v00; tf_torus[3 * fidx + 1] = t10; tf_torus[3 * fidx + 2] = t11;
      int kj0 = (i == 2) ? ((3 - j) % 3) : j, kj1 = (i == 2) ? ((3 - j1) % 3) : j1;
      int k10 = 3 * i1 + kj0, k11 = 3 * i1 + kj1;
      tf_klein[3 * fidx] = v00; tf_klein[3 * fidx + 1] = k10; tf_klein[3 * fidx + 2] = k11;
      fidx++;
      tf_torus[3 * fidx] = v00; tf_torus[3 * fidx + 1] = t11; tf_torus[3 * fidx + 2] = v01;
      tf_klein[3 * fidx] = v00; tf_klein[3 * fidx + 1] = k11; tf_klein[3 * fidx + 2] = v01;
      fidx++;
    }
  }
  const double rp2_v[18] = {1.0,0.2,0.1, -0.8,1.1,0.3, -0.7,-0.9,0.4, 0.1,-0.3,1.2, 0.5,0.8,-1.0, -0.4,0.2,-1.1};
  double rp2_jit[18];
  for (int i = 0; i < 18; i++)
    rp2_jit[i] = rp2_v[i] + 0.15 * (((double)(rng_next(&seed) & 0xFFFFULL) / 32768.0) - 1.0);
  const int rp2_f[30] = {5,0,1, 5,1,2, 5,2,3, 5,3,4, 5,4,0, 0,1,3, 1,2,4, 2,3,0, 3,4,1, 4,0,2};

  int ne_h = 0, b1_t = -1, b1_tj = -1, b1_k = -1, b1_kj = -1, b1_r = -1, b1_rj = -1;
  double gt = 0.0, gtj = 0.0, gk = 0.0, gkj = 0.0, gr = 0.0, grj = 0.0;
  if (dgh_hodge1_betti(9, 18, tv, tf_torus, &ne_h, &b1_t, &gt) ||
      dgh_hodge1_betti(9, 18, tv_jit, tf_torus, &ne_h, &b1_tj, &gtj)) return fail("hodge_torus");
  if (dgh_hodge1_betti(9, 18, tv, tf_klein, &ne_h, &b1_k, &gk) ||
      dgh_hodge1_betti(9, 18, tv_jit, tf_klein, &ne_h, &b1_kj, &gkj)) return fail("hodge_klein");
  if (dgh_hodge1_betti(6, 10, rp2_v, rp2_f, &ne_h, &b1_r, &gr) ||
      dgh_hodge1_betti(6, 10, rp2_jit, rp2_f, &ne_h, &b1_rj, &grj)) return fail("hodge_rp2");
  if (b1_t != 2 || b1_tj != 2 || b1_k != 1 || b1_kj != 1 || b1_r != 0 || b1_rj != 0)
    return fail("hodge_betti_values");
  if (!(fabs(gt - gtj) > 1e-4 && fabs(gk - gkj) > 1e-4 && fabs(gr - grj) > 1e-4))
    return fail("hodge_metric_did_not_move_gap");

  /* 5. Deliberate corruptions: non-manifold 3-fin edge & collinear triangle */
  int bad_faces[33];
  for (int i = 0; i < 30; i++) bad_faces[i] = rp2_f[i];
  bad_faces[30] = 0; bad_faces[31] = 1; bad_faces[32] = 2;
  if (dgh_gauss_bonnet(6, 11, rp2_v, bad_faces, curv, &tot, &chi) == 0)
    return fail("non_manifold_3fin_accepted");
  double deg_v[9] = {0,0,0, 1,1,1, 2,2,2};
  int deg_f[3] = {0, 1, 2};
  if (dgh_gauss_bonnet(3, 1, deg_v, deg_f, curv, &tot, &chi) == 0)
    return fail("collinear_triangle_accepted");

  /* 6. Total universal port check */
  const double x[4] = {0.8, -1.2, 2.4, -0.5}, xw[2] = {NAN, 1e9};
  double y1[6] = {0}, y2[6] = {0}, y0[6] = {0};
  if (dgh_port(x, 4, y1, 6) != 6 || dgh_port(x, 4, y2, 6) != 6 || dgh_port(NULL, 0, y0, 6) != 6)
    return fail("port_len");
  for (int i = 0; i < 6; i++)
    if (!isfinite(y1[i]) || fabs(y1[i]) > 1e9 || y1[i] != y2[i]) return fail("port_det");
  if (dgh_port(xw, 2, y2, 6) != 6 || dgh_port(NULL, 2, y2, 6) != -1) return fail("port_wild");

  printf("ch06-cotangent-geodesic-heat-surface: sph_ratio=%.2fx(%.4f) fisheye_offc_ratio=%.2fx(%.4f) "
         "betti1=[T2:%d,KB:%d,RP2:%d] PASS\n",
         sph_ratio, sph_rms2, fe_ratio, fe_rms8, b1_t, b1_k, b1_r);
  return 0;
}
