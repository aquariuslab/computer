#ifndef DGH_KERNEL_C
#define DGH_KERNEL_C

#include <math.h>
#include <stddef.h>
#include <stdint.h>

#define DGH_MAX_V 256
#define DGH_MAX_F 512
#define DGH_MAX_E 768
#define DGH_MAX_HE 64
#define DGH_PI 3.14159265358979323846

typedef struct dgh_edge_s { int u, v, inc; double cw, l0; } dgh_edge;

static void dgh_sub(const double *a, const double *b, double *o) {
  o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2];
}
static double dgh_dot(const double *a, const double *b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
static void dgh_crs(const double *a, const double *b, double *o) {
  o[0] = a[1] * b[2] - a[2] * b[1];
  o[1] = a[2] * b[0] - a[0] * b[2];
  o[2] = a[0] * b[1] - a[1] * b[0];
}
static double dgh_nrm(const double *a) { return sqrt(dgh_dot(a, a)); }

static int dgh_eid(dgh_edge *es, int *ne, int a, int b, double l0) {
  int u = (a < b) ? a : b, v = (a < b) ? b : a;
  for (int i = 0; i < *ne; i++) if (es[i].u == u && es[i].v == v) return i;
  if (*ne >= DGH_MAX_E) return -1;
  int k = (*ne)++;
  es[k] = (dgh_edge){u, v, 0, 0.0, l0};
  return k;
}

static double dgh_tri_rot(const double *pa, const double *pb, const double *pc,
                          double *ra, double *rb, double *rc) {
  double ab[3], ac[3], cb[3], ca[3], ba[3], cr[3], nu[3];
  dgh_sub(pb, pa, ab); dgh_sub(pc, pa, ac); dgh_sub(pc, pb, cb);
  dgh_sub(pa, pc, ca); dgh_sub(pb, pa, ba); dgh_crs(ab, ac, cr);
  double da = dgh_nrm(cr);
  if (da > 1e-13 && ra) {
    nu[0] = cr[0] / da; nu[1] = cr[1] / da; nu[2] = cr[2] / da;
    dgh_crs(nu, cb, ra); dgh_crs(nu, ca, rb); dgh_crs(nu, ba, rc);
  }
  return da;
}

static int dgh_mesh(int nv, int nf, const double *vt, const int *fc,
                    dgh_edge *es, int *ne_o, int *bd, double *as, double *fa) {
  if (nv < 3 || nv > DGH_MAX_V || nf < 1 || nf > DGH_MAX_F || !vt || !fc) return -1;
  for (int i = 0; i < 3 * nv; i++) if (!isfinite(vt[i])) return -1;
  int deg[DGH_MAX_V], ne = 0;
  for (int i = 0; i < nv; i++) { deg[i] = bd[i] = 0; as[i] = 0.0; }
  for (int f = 0; f < nf; f++) {
    int a = fc[3 * f], b = fc[3 * f + 1], c = fc[3 * f + 2];
    if (a < 0 || a >= nv || b < 0 || b >= nv || c < 0 || c >= nv || a == b || b == c || c == a) return -2;
    int t[3] = {a, b, c}, ei[3];
    double e[3][3], cr[3];
    for (int k = 0; k < 3; k++) dgh_sub(&vt[3 * t[(k + 1) % 3]], &vt[3 * t[k]], e[k]);
    dgh_crs(e[0], e[2], cr);
    double da = dgh_nrm(cr);
    if (da <= 1e-13) return -2;
    if (fa) fa[f] = 0.5 * da;
    for (int k = 0; k < 3; k++) {
      int kp = (k + 2) % 3;
      double dt = -dgh_dot(e[k], e[kp]);
      as[t[k]] += atan2(da, dt);
      deg[t[k]]++;
      ei[k] = dgh_eid(es, &ne, t[(k + 1) % 3], t[kp], dgh_nrm(e[(k + 1) % 3]));
      if (ei[k] < 0) return -2;
      es[ei[k]].inc++;
      es[ei[k]].cw += 0.5 * dt / da;
    }
  }
  for (int i = 0; i < nv; i++) if (!deg[i]) return -2;
  for (int e = 0; e < ne; e++) {
    if (es[e].inc != 1 && es[e].inc != 2) return -2;
    if (es[e].inc == 1) { bd[es[e].u]++; bd[es[e].v]++; }
  }
  for (int i = 0; i < nv; i++) if (bd[i] != 0 && bd[i] != 2) return -2;
  *ne_o = ne;
  return 0;
}

int dgh_gauss_bonnet(int nv, int nf, const double *verts, const int *faces,
                     double *curv_out, double *total_curv_out, int *euler_chi_out) {
  if (!curv_out || !total_curv_out || !euler_chi_out) return -1;
  dgh_edge es[DGH_MAX_E];
  int bd[DGH_MAX_V], ne = 0;
  double ang[DGH_MAX_V], tot = 0.0;
  int rc = dgh_mesh(nv, nf, verts, faces, es, &ne, bd, ang, NULL);
  if (rc != 0) return rc;
  for (int i = 0; i < nv; i++) { curv_out[i] = ((bd[i] == 2) ? DGH_PI : 2.0 * DGH_PI) - ang[i]; tot += curv_out[i]; }
  int chi = nv - ne + nf;
  if (fabs(tot - 2.0 * DGH_PI * (double)chi) > 1e-8 * (double)nv) return -2;
  *total_curv_out = tot; *euler_chi_out = chi;
  return 0;
}

static void dgh_cg(int nv, int ne, const dgh_edge *es, const double *ew,
                   const double *dm, double sL, int pin, const double *b, double *x) {
  double r[DGH_MAX_V], z[DGH_MAX_V], p[DGH_MAX_V], ap[DGH_MAX_V], id[DGH_MAX_V], bn2 = 0.0, rz = 0.0;
  for (int i = 0; i < nv; i++) { x[i] = 0.0; id[i] = dm[i]; }
  for (int e = 0; e < ne; e++) { double w = sL * ew[e]; id[es[e].u] += w; id[es[e].v] += w; }
  for (int i = 0; i < nv; i++) {
    id[i] = (i == pin || id[i] <= 1e-15) ? 1.0 : (1.0 / id[i]);
    r[i] = (i == pin) ? 0.0 : b[i];
    p[i] = z[i] = id[i] * r[i];
    bn2 += r[i] * r[i]; rz += r[i] * z[i];
  }
  if (bn2 <= 1e-30) return;
  for (int it = 0; it < 4 * nv + 160; it++) {
    for (int i = 0; i < nv; i++) ap[i] = dm[i] * p[i];
    for (int e = 0; e < ne; e++) {
      int u = es[e].u, v = es[e].v; double w = sL * ew[e];
      if (u == pin || v == pin) { if (u != pin) ap[u] += w * p[u]; if (v != pin) ap[v] += w * p[v]; }
      else { double df = w * (p[u] - p[v]); ap[u] += df; ap[v] -= df; }
    }
    if (pin >= 0) ap[pin] = p[pin];
    double pap = 0.0, rn2 = 0.0, rzn = 0.0;
    for (int i = 0; i < nv; i++) pap += p[i] * ap[i];
    if (pap <= 1e-30) break;
    double al = rz / pap;
    for (int i = 0; i < nv; i++) { x[i] += al * p[i]; r[i] -= al * ap[i]; rn2 += r[i] * r[i]; }
    if (pin >= 0) x[pin] = r[pin] = 0.0;
    if (rn2 <= 1e-24 * bn2) return;
    for (int i = 0; i < nv; i++) { z[i] = id[i] * r[i]; rzn += r[i] * z[i]; }
    for (int i = 0; i < nv; i++) p[i] = z[i] + (rzn / rz) * p[i];
    rz = rzn;
  }
}

int dgh_geodesic_heat(int nv, int nf, const double *vt, const int *fc,
                      const double *ov, int src, double tm, double *dout) {
  if (!dout || src < 0 || src >= nv) return -1;
  if (ov) for (int i = 0; i < nv; i++) if (!isfinite(ov[i]) || ov[i] <= 0.0) return -1;
  dgh_edge es[DGH_MAX_E];
  int bd[DGH_MAX_V], ne = 0, vis[DGH_MAX_V], q[DGH_MAX_V], qh = 0, qt = 0, sn = 1;
  double ang[DGH_MAX_V], fa[DGH_MAX_F];
  int rc = dgh_mesh(nv, nf, vt, fc, es, &ne, bd, ang, fa);
  if (rc) return rc;
  for (int i = 0; i < nv; i++) vis[i] = 0;
  vis[src] = 1; q[qt++] = src;
  while (qh < qt) {
    int u = q[qh++];
    for (int e = 0; e < ne; e++) {
      int nb = (es[e].u == u) ? es[e].v : ((es[e].v == u) ? es[e].u : -1);
      if (nb >= 0 && !vis[nb]) { vis[nb] = 1; q[qt++] = nb; sn++; }
    }
  }
  if (sn != nv) return -2;

  double ew[DGH_MAX_E], mw = 0.0, mh = 0.0, ms[DGH_MAX_V], rh[DGH_MAX_V], uh[DGH_MAX_V], zm[DGH_MAX_V], db[DGH_MAX_V];
  for (int e = 0; e < ne; e++) {
    if (es[e].cw < mw) mw = es[e].cw;
    mh += (ov ? 0.5 * (ov[es[e].u] + ov[es[e].v]) : 1.0) * es[e].l0;
  }
  mh /= (double)ne;
  for (int e = 0; e < ne; e++) ew[e] = (mw >= -1e-12) ? (es[e].cw > 0.0 ? es[e].cw : 0.0) : (es[e].cw > 1e-4 ? es[e].cw : 1e-4);
  for (int i = 0; i < nv; i++) ms[i] = rh[i] = zm[i] = db[i] = 0.0;
  for (int f = 0; f < nf; f++) {
    int a = fc[3 * f], b = fc[3 * f + 1], c = fc[3 * f + 2];
    double om = ov ? ((ov[a] + ov[b] + ov[c]) / 3.0) : 1.0, dm = om * om * fa[f] / 3.0;
    ms[a] += dm; ms[b] += dm; ms[c] += dm;
  }
  rh[src] = 1.0;
  dgh_cg(nv, ne, es, ew, ms, ((tm > 0.0 && isfinite(tm)) ? tm : 1.0) * mh * mh, -1, rh, uh);

  for (int f = 0; f < nf; f++) {
    int a = fc[3 * f], b = fc[3 * f + 1], c = fc[3 * f + 2];
    double r[3][3], da = dgh_tri_rot(&vt[3 * a], &vt[3 * b], &vt[3 * c], r[0], r[1], r[2]), g[3];
    for (int k = 0; k < 3; k++) g[k] = (uh[a] * r[0][k] + uh[b] * r[1][k] + uh[c] * r[2][k]) / da;
    double gn = dgh_nrm(g);
    if (gn > 1e-30) {
      double X[3] = {-g[0] / gn, -g[1] / gn, -g[2] / gn}, om = 0.5 * (ov ? ((ov[a] + ov[b] + ov[c]) / 3.0) : 1.0);
      db[a] += om * dgh_dot(r[0], X); db[b] += om * dgh_dot(r[1], X); db[c] += om * dgh_dot(r[2], X);
    }
  }
  dgh_cg(nv, ne, es, ew, zm, 1.0, src, db, dout);
  double s0 = dout[src];
  for (int i = 0; i < nv; i++) { dout[i] -= s0; if (dout[i] < 0.0) dout[i] = 0.0; }
  return 0;
}

int dgh_hodge1_betti(int nv, int nf, const double *vt, const int *fc, int *neo, int *b1o, double *go) {
  if (!neo || !b1o || !go) return -1;
  dgh_edge es[DGH_MAX_E];
  int bd[DGH_MAX_V], ne = 0, rc = 0;
  double ang[DGH_MAX_V], s1[DGH_MAX_HE], H[DGH_MAX_HE][DGH_MAX_HE];
  if ((rc = dgh_mesh(nv, nf, vt, fc, es, &ne, bd, ang, NULL)) != 0) return rc;
  if (ne > DGH_MAX_HE) return -2;
  for (int e = 0; e < ne; e++) { s1[e] = sqrt(es[e].cw > 0.05 ? es[e].cw : 0.05); for (int j = 0; j < ne; j++) H[e][j] = 0.0; }
  for (int v = 0; v < nv; v++)
    for (int i = 0; i < ne; i++) {
      double ci = (es[i].v == v) ? s1[i] : ((es[i].u == v) ? -s1[i] : 0.0);
      if (ci != 0.0) for (int j = 0; j < ne; j++) H[i][j] += ci * ((es[j].v == v) ? s1[j] : ((es[j].u == v) ? -s1[j] : 0.0));
    }
  for (int f = 0; f < nf; f++) {
    int t[3] = {fc[3 * f], fc[3 * f + 1], fc[3 * f + 2]}, z;
    if (t[0] > t[1]) { z = t[0]; t[0] = t[1]; t[1] = z; }
    if (t[1] > t[2]) { z = t[1]; t[1] = t[2]; t[2] = z; }
    if (t[0] > t[1]) { z = t[0]; t[0] = t[1]; t[1] = z; }
    int ei[3] = {dgh_eid(es, &ne, t[1], t[2], 0.0), dgh_eid(es, &ne, t[0], t[2], 0.0), dgh_eid(es, &ne, t[0], t[1], 0.0)};
    double sg[3] = {1.0, -1.0, 1.0};
    for (int a = 0; a < 3; a++) for (int b = 0; b < 3; b++) H[ei[a]][ei[b]] += (sg[a] / s1[ei[a]]) * (sg[b] / s1[ei[b]]);
  }
  for (int sw = 0; sw < 30; sw++) {
    double off = 0.0;
    for (int p = 0; p < ne; p++) for (int q = p + 1; q < ne; q++) off += H[p][q] * H[p][q];
    if (off < 1e-26) break;
    for (int p = 0; p < ne; p++) for (int q = p + 1; q < ne; q++) {
      double hp = H[p][q];
      if (fabs(hp) < 1e-15) continue;
      double tau = (H[q][q] - H[p][p]) / (2.0 * hp), t = (tau >= 0.0 ? 1.0 : -1.0) / (fabs(tau) + sqrt(1.0 + tau * tau));
      double c = 1.0 / sqrt(1.0 + t * t), s = t * c;
      H[p][p] -= t * hp; H[q][q] += t * hp; H[p][q] = H[q][p] = 0.0;
      for (int r = 0; r < ne; r++) if (r != p && r != q) {
        double rp = H[r][p], rq = H[r][q];
        H[r][p] = H[p][r] = c * rp - s * rq; H[r][q] = H[q][r] = s * rp + c * rq;
      }
    }
  }
  int b1 = 0; double gap = 1e30;
  for (int i = 0; i < ne; i++) if (fabs(H[i][i]) < 1e-7) b1++; else if (H[i][i] > 0.0 && H[i][i] < gap) gap = H[i][i];
  *neo = ne; *b1o = b1; *go = (gap < 1e29) ? gap : 0.0;
  return 0;
}

static void dgh_ico(double *v, int *f) {
  double ph = 0.5 * (1.0 + sqrt(5.0)), nr = sqrt(1.0 + ph * ph), a = 1.0 / nr, b = ph / nr;
  const double rv[36] = {-a,b,0, a,b,0, -a,-b,0, a,-b,0, 0,-a,b, 0,a,b,
                          0,-a,-b, 0,a,-b, b,0,-a, b,0,a, -b,0,-a, -b,0,a};
  const int rf[60] = {0,11,5, 0,5,1, 0,1,7, 0,7,10, 0,10,11, 1,5,9, 5,11,4, 11,10,2, 10,7,6, 7,1,8,
                      3,9,4, 3,4,2, 3,2,6, 3,6,8, 3,8,9, 4,9,5, 2,4,11, 6,2,10, 8,6,7, 9,8,1};
  for (int i = 0; i < 36; i++) v[i] = rv[i];
  for (int i = 0; i < 60; i++) f[i] = rf[i];
}

int dgh_selfcheck(void) {
  double v[36], curv[12], tot = 0.0, dist[12], gap = 0.0;
  int f[60], chi = 0, ne = 0, b1 = -1;
  dgh_ico(v, f);
  if (dgh_gauss_bonnet(12, 20, v, f, curv, &tot, &chi) != 0 || chi != 2) return 1;
  if (fabs(tot - 4.0 * DGH_PI) > 1e-10) return 2;
  if (dgh_hodge1_betti(12, 20, v, f, &ne, &b1, &gap) != 0 || b1 != 0 || ne != 30) return 3;
  if (dgh_geodesic_heat(12, 20, v, f, NULL, 0, 1.0, dist) != 0 || dist[0] != 0.0) return 4;
  return (dist[3] >= 2.2 && dist[3] <= 3.6) ? 0 : 5;
}

static double dgh_cx(const double *x, int n, int i) {
  return (n > 0 && x && isfinite(x[i % n])) ? x[i % n] : 0.0;
}

int dgh_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  double v[36], curv[12], dist[12], tot = 0.0, gap = 0.0, dm = 0.0;
  int f[60], chi = 0, ne = 0, b1 = 0;
  dgh_ico(v, f);
  for (int i = 0; i < 12; i++) {
    double a = 1.0 + 0.18 * tanh(dgh_cx(x, n, i) * 0.4);
    v[3 * i] *= a; v[3 * i + 1] *= a; v[3 * i + 2] *= a;
  }
  if (dgh_gauss_bonnet(12, 20, v, f, curv, &tot, &chi) || dgh_hodge1_betti(12, 20, v, f, &ne, &b1, &gap) ||
      dgh_geodesic_heat(12, 20, v, f, NULL, 0, 1.0, dist)) return -2;
  for (int i = 0; i < 12; i++) if (dist[i] > dm) dm = dist[i];
  double out[6] = {tot / (2.0 * DGH_PI), (double)chi, (double)b1, gap, dm, fabs(tot - 2.0 * DGH_PI * (double)chi)};
  int k = (m < 6) ? m : 6;
  for (int i = 0; i < k; i++) { if (!isfinite(out[i]) || fabs(out[i]) > 1e9) return -2; y[i] = out[i]; }
  return k;
}

#endif /* DGH_KERNEL_C */
