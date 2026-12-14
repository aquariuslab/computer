/* ch01 hof: Hofstadter butterfly Hall integers as TKNN Diophantine windings.
 * Harper Bloch matrix at flux p/q in the periodic gauge (u = q kx), complex Jacobi,
 * Fukui-Hatsugai-Suzuki field strength with determinant links over the r lowest bands:
 * an exact integer per open gap, certified by r = q s_r + p t_r with |t_r| <= q/2. */
#ifndef HOF_KERNEL_C
#define HOF_KERNEL_C
#include <math.h>
#include <string.h>

#define HOF_QMAX 12
#define HOF_NUMAX 16
#define HOF_PI 3.14159265358979323846
#define HOF_SIGN (-1)    /* orientation: Hall integer = HOF_SIGN * lattice Chern (u, ky) */
#define HOF_FADM 1.0     /* admissibility: every plaquette |F| below this (rad) */

typedef struct { double re, im; } hof_c;
typedef hof_c hof_mat[HOF_QMAX * HOF_QMAX];
typedef hof_c hof_lnk[HOF_QMAX];

static hof_c hof_cm(hof_c a, hof_c b) { hof_c r = {a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re}; return r; }
static hof_c hof_cj(hof_c a, hof_c b) { hof_c r = {a.re * b.re + a.im * b.im, a.re * b.im - a.im * b.re}; return r; }
static hof_c hof_ca(hof_c a, hof_c b) { a.re += b.re; a.im += b.im; return a; }
static int hof_gcd(int a, int b) { while (b) { int t = a % b; a = b; b = t; } return a < 0 ? -a : a; }

/* gauge 0: periodic (Bloch phase on the wrap bond only); gauge 1: phase on every bond;
 * gauge 2: gauge 1 with the sewing matrix restored at the zone edge (see hof_row) */
void hof_bloch(int p, int q, double lam, int gauge, double kx, double ky, hof_c *H) {
  memset(H, 0, sizeof(hof_c) * (size_t)(q * q));
  for (int j = 0; j < q; j++) {
    int k = (j + 1) % q;
    double ph = gauge ? kx : (j == q - 1 ? q * kx : 0.0);
    H[j * q + j].re += 2.0 * lam * cos(ky + 2.0 * HOF_PI * p * j / q);
    H[j * q + k].re += cos(ph); H[j * q + k].im += sin(ph);
    H[k * q + j].re += cos(ph); H[k * q + j].im -= sin(ph);
  }
}

/* Hermitian Jacobi: A destroyed, E ascending, V columns = orthonormal eigenvectors */
void hof_eigh(int n, hof_c *A, double *E, hof_c *V) {
  memset(V, 0, sizeof(hof_c) * (size_t)(n * n));
  for (int i = 0; i < n; i++) V[i * n + i].re = 1.0;
  for (int sw = 0; sw < 64; sw++) {
    double tot = 0.0;
    int rot = 0;
    for (int i = 0; i < n * n; i++) tot += A[i].re * A[i].re + A[i].im * A[i].im;
    for (int a = 0; a < n - 1; a++)
      for (int b = a + 1; b < n; b++) {
        hof_c x = A[a * n + b];
        double g = hypot(x.re, x.im);
        if (g <= 1e-17 * sqrt(tot)) continue;
        rot++;
        double th = (A[b * n + b].re - A[a * n + a].re) / (2.0 * g);
        double t = (th >= 0.0 ? 1.0 : -1.0) / (fabs(th) + sqrt(th * th + 1.0));
        double c = 1.0 / sqrt(t * t + 1.0), s = t * c;
        hof_c e = {x.re / g, -x.im / g};
        hof_c u0 = {c, 0.0}, u1 = {s, 0.0}, u2 = {-s * e.re, -s * e.im}, u3 = {c * e.re, c * e.im};
        for (int k = 0; k < n; k++) {
          hof_c ka = A[k * n + a], kb = A[k * n + b];
          A[k * n + a] = hof_ca(hof_cm(ka, u0), hof_cm(kb, u2));
          A[k * n + b] = hof_ca(hof_cm(ka, u1), hof_cm(kb, u3));
          ka = V[k * n + a]; kb = V[k * n + b];
          V[k * n + a] = hof_ca(hof_cm(ka, u0), hof_cm(kb, u2));
          V[k * n + b] = hof_ca(hof_cm(ka, u1), hof_cm(kb, u3));
        }
        for (int k = 0; k < n; k++) {
          hof_c ak = A[a * n + k], bk = A[b * n + k];
          A[a * n + k] = hof_ca(hof_cj(u0, ak), hof_cj(u2, bk));
          A[b * n + k] = hof_ca(hof_cj(u1, ak), hof_cj(u3, bk));
        }
        A[a * n + b].re = A[a * n + b].im = A[b * n + a].re = A[b * n + a].im = 0.0;
        A[a * n + a].im = A[b * n + b].im = 0.0;
      }
    if (!rot) break;
  }
  for (int i = 0; i < n; i++) E[i] = A[i * n + i].re;
  for (int i = 0; i < n; i++) {
    int m = i;
    for (int j = i + 1; j < n; j++) if (E[j] < E[m]) m = j;
    if (m == i) continue;
    double te = E[i]; E[i] = E[m]; E[m] = te;
    for (int k = 0; k < n; k++) { hof_c tv = V[k * n + i]; V[k * n + i] = V[k * n + m]; V[k * n + m] = tv; }
  }
}

int hof_bloch_spectrum(int p, int q, double lam, double kx, double ky, double *E) {
  hof_mat H, V;
  if (q < 1 || q > HOF_QMAX || !E) return -1;
  hof_bloch(p, q, lam, 0, kx, ky, H);
  hof_eigh(q, H, E, V);
  return q;
}

static hof_c hof_det(int r, int ld, const hof_c *S) {
  hof_mat M;
  hof_c d = {1.0, 0.0};
  for (int i = 0; i < r; i++) for (int j = 0; j < r; j++) M[i * r + j] = S[i * ld + j];
  for (int k = 0; k < r; k++) {
    int pv = k;
    double best = -1.0;
    for (int i = k; i < r; i++) { double v = hypot(M[i * r + k].re, M[i * r + k].im); if (v > best) { best = v; pv = i; } }
    if (best <= 0.0) { d.re = d.im = 0.0; return d; }
    if (pv != k) {
      for (int j = 0; j < r; j++) { hof_c t = M[k * r + j]; M[k * r + j] = M[pv * r + j]; M[pv * r + j] = t; }
      d.re = -d.re; d.im = -d.im;
    }
    hof_c pivot = M[k * r + k], inv;
    double n2 = pivot.re * pivot.re + pivot.im * pivot.im;
    d = hof_cm(d, pivot);
    inv.re = pivot.re / n2; inv.im = -pivot.im / n2;
    for (int i = k + 1; i < r; i++) {
      hof_c f = hof_cm(M[i * r + k], inv);
      for (int j = k + 1; j < r; j++) { hof_c t = hof_cm(f, M[k * r + j]); M[i * r + j].re -= t.re; M[i * r + j].im -= t.im; }
    }
  }
  return d;
}

/* U(1) links det(V1_r^H V2_r)/|.| for every gap r; skip = closed central gap (even q) */
static int hof_links(int q, int skip, const hof_c *V1, const hof_c *V2, hof_c *L) {
  hof_mat S;
  for (int a = 0; a < q; a++)
    for (int b = 0; b < q; b++) {
      hof_c s = {0.0, 0.0};
      for (int j = 0; j < q; j++) s = hof_ca(s, hof_cj(V1[j * q + a], V2[j * q + b]));
      S[a * q + b] = s;
    }
  for (int r = 1; r < q; r++) {
    hof_c d = {1.0, 0.0};
    if (r != skip) d = hof_det(r, q, S);
    double mag = hypot(d.re, d.im);
    if (mag < 1e-10) return -1;
    L[r].re = d.re / mag; L[r].im = d.im / mag;
  }
  return 0;
}

static int hof_row(int p, int q, double lam, int gauge, int nu, int skip, double ky, hof_mat *V, hof_lnk *Lu, double *gapw) {
  hof_mat H;
  double E[HOF_QMAX];
  for (int iu = 0; iu < nu; iu++) {
    hof_bloch(p, q, lam, gauge, 2.0 * HOF_PI * iu / ((double)nu * q), ky, H);
    hof_eigh(q, H, E, V[iu]);
    for (int r = 1; r < q; r++) if (E[r] - E[r - 1] < gapw[r]) gapw[r] = E[r] - E[r - 1];
  }
  for (int iu = 0; iu < nu; iu++) {
    const hof_c *W = V[(iu + 1) % nu];
    hof_mat Vs;
    if (gauge == 2 && iu == nu - 1) {   /* sew the zone edge: v(2pi/q) = diag(e^{-2 pi i j/q}) v(0) */
      for (int j = 0; j < q; j++) {
        hof_c ph = {cos(2.0 * HOF_PI * j / q), -sin(2.0 * HOF_PI * j / q)};
        for (int a = 0; a < q; a++) Vs[j * q + a] = hof_cm(ph, V[0][j * q + a]);
      }
      W = Vs;
    }
    if (hof_links(q, skip, V[iu], W, Lu[iu]) < 0) return -1;
  }
  return 0;
}

/* Hall integers hall[1..q-1] on an nu x (nu q) grid of the (u = q kx, ky) torus.
 * returns 0, -1 bad args, -2 singular link, -3 non-integral sum, -4 inadmissible grid */
int hof_hall(int p, int q, double lam, int gauge, int nu, int *hall, double *gapw, double *maxf) {
  if (q < 2 || q > HOF_QMAX || p < 1 || hof_gcd(p, q) != 1 || nu < 2 || nu > HOF_NUMAX || !(lam > 0.0) || !hall || !gapw || !maxf)
    return -1;
  static hof_mat R0[HOF_NUMAX], RA[HOF_NUMAX], RB[HOF_NUMAX];
  hof_lnk L0[HOF_NUMAX], LA[HOF_NUMAX], LB[HOF_NUMAX], Lv[HOF_NUMAX];
  double F[HOF_QMAX];
  int nv = nu * q, skip = (q % 2 == 0) ? q / 2 : 0;
  for (int r = 0; r <= q; r++) { hall[r] = 0; gapw[r] = 1e300; maxf[r] = 0.0; F[r < q ? r : 0] = 0.0; }
  if (hof_row(p, q, lam, gauge, nu, skip, 0.0, R0, L0, gapw) < 0) return -2;
  hof_mat *cur = R0, *nxt = RA;
  hof_lnk *lcur = L0, *lnxt = LA;
  for (int iv = 0; iv < nv; iv++) {
    if (iv + 1 == nv) { nxt = R0; lnxt = L0; }
    else if (hof_row(p, q, lam, gauge, nu, skip, 2.0 * HOF_PI * (iv + 1) / nv, nxt, lnxt, gapw) < 0) return -2;
    for (int iu = 0; iu < nu; iu++)
      if (hof_links(q, skip, cur[iu], nxt[iu], Lv[iu]) < 0) return -2;
    for (int iu = 0; iu < nu; iu++)
      for (int r = 1; r < q; r++) {
        if (r == skip) continue;
        hof_c w = hof_cm(lcur[iu][r], Lv[(iu + 1) % nu][r]);
        w = hof_cj(lnxt[iu][r], w);
        w = hof_cj(Lv[iu][r], w);
        double f = atan2(w.im, w.re);
        F[r] += f;
        if (fabs(f) > maxf[r]) maxf[r] = fabs(f);
      }
    if (iv + 1 < nv) {
      cur = nxt; lcur = lnxt;
      nxt = (cur == RA) ? RB : RA; lnxt = (lcur == LA) ? LB : LA;
    }
  }
  int adm = 1;
  for (int r = 1; r < q; r++) {
    if (r == skip) { gapw[r] = 0.0; continue; }
    double c = F[r] / (2.0 * HOF_PI), ci = nearbyint(c);
    if (fabs(c - ci) > 1e-6) return -3;
    hall[r] = HOF_SIGN * (int)ci;
    if (maxf[r] >= HOF_FADM) adm = 0;
  }
  return adm ? 0 : -4;
}

/* refine nu = 4, 8, 16 until admissible; returns the nu used or a negative code */
int hof_hall_auto(int p, int q, double lam, int gauge, int *hall, double *gapw, double *maxf) {
  int rc = -4;
  for (int nu = 4; nu <= HOF_NUMAX; nu *= 2) {
    rc = hof_hall(p, q, lam, gauge, nu, hall, gapw, maxf);
    if (rc == 0) return nu;
    if (rc != -4 && rc != -2) return rc;
  }
  return rc;
}

/* TKNN: t with r = q s + p t, |t| <= q/2. 0 unique, 1 ambiguous (closed gap), -1 bad */
int hof_tknn(int p, int q, int r, int *s, int *t) {
  int cnt = 0;
  if (q < 1 || p < 0 || hof_gcd(p, q) != 1 || !s || !t) return -1;
  for (int tt = -q / 2; tt <= q / 2; tt++)
    if (((r - p * tt) % q + q) % q == 0) { if (!cnt) { *t = tt; *s = (r - p * tt) / q; } cnt++; }
  return cnt == 1 ? 0 : (cnt == 2 ? 1 : -1);
}

int hof_verify(int p, int q, const int *hall) {
  int s, t;
  for (int r = 1; r < q; r++) {
    int rc = hof_tknn(p, q, r, &s, &t);
    if (rc < 0) return -1;
    if (rc == 0 && hall[r] != t) return r;
  }
  return 0;
}

int hof_selfcheck(void) {
  hof_mat H, A, V;
  double E[HOF_QMAX], g[HOF_QMAX + 1], f[HOF_QMAX + 1], err = 0.0;
  int h[HOF_QMAX + 1];
  hof_bloch(2, 5, 1.3, 0, 0.37, 1.91, H);
  memcpy(A, H, sizeof A);
  hof_eigh(5, A, E, V);
  for (int i = 0; i < 5; i++)
    for (int j = 0; j < 5; j++) {
      hof_c hv = {0.0, 0.0}, vv = {0.0, 0.0};
      for (int k = 0; k < 5; k++) { hv = hof_ca(hv, hof_cm(H[i * 5 + k], V[k * 5 + j])); vv = hof_ca(vv, hof_cj(V[k * 5 + i], V[k * 5 + j])); }
      err = fmax(err, hypot(hv.re - E[j] * V[i * 5 + j].re, hv.im - E[j] * V[i * 5 + j].im));
      err = fmax(err, hypot(vv.re - (i == j), vv.im));
    }
  if (!(err < 1e-12)) return 1;
  if (hof_hall_auto(1, 3, 1.0, 0, h, g, f) < 0 || h[1] != 1 || h[2] != -1) return 2;
  if (hof_hall_auto(2, 5, 1.0, 0, h, g, f) < 0 || h[1] != -2 || h[2] != 1 || h[3] != -1 || h[4] != 2) return 3;
  return hof_verify(2, 5, h) ? 4 : 0;
}

/* x0 -> q in 3..9, x1 -> p coprime, x2 -> anisotropy lam in [1/2, 2].
 * y = [q, p, lam, hall[1..q-1], gap width[1..q-1]] */
int hof_port(const double *x, int n, double *y, int m) {
  if (!y || m < 1 || n < 0 || (!x && n > 0)) return -1;
  double v[3] = {0.0, 0.0, 0.0}, g[HOF_QMAX + 1], f[HOF_QMAX + 1], out[3 + 2 * HOF_QMAX];
  int hall[HOF_QMAX + 1], q = 5, p = 2;
  double lam = 1.0;
  for (int i = 0; i < 3 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
  if (n > 0) {
    q = 3 + (int)fmod(fabs(v[0]) * 7.0, 7.0);
    p = 1 + (int)fmod(fabs(v[1]) * 11.0, (double)(q - 1));
    while (hof_gcd(p, q) != 1) p = p % (q - 1) + 1;
    lam = exp(0.6931471805599453 * tanh(v[2]));
  }
  if (hof_hall_auto(p, q, lam, 0, hall, g, f) < 0 || hof_verify(p, q, hall) != 0) return -2;
  int K = 0;
  out[K++] = q; out[K++] = p; out[K++] = lam;
  for (int r = 1; r < q; r++) out[K++] = hall[r];
  for (int r = 1; r < q; r++) out[K++] = g[r];
  if (m > K) m = K;
  memcpy(y, out, sizeof(double) * (size_t)m);
  return m;
}
#endif
