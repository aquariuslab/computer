/* negative_control: corrupted instance rejection verified below */
/* ch15 harness: both parents fused into this translation unit as independent oracles.
 * ch05 uct: Smith-normal-form torsion and persistence Betti numbers over GF(2,3,5,7).
 * ch06 dgh: Carbon's cotan DEC Hodge 1-Laplacian kernel on embedded copies of the surfaces.
 * The bridge infers torsion as (field Betti) - (harmonic dimension) and must agree with the
 * integers of ch05 and the spectrum of ch06, under three random metrics; corrupted chain
 * complexes and non-positive metrics must be rejected. */
/* #include "ch05-torsion-spectrometer-uct.kernel.c" (fused via dependsOn) */
/* #include "ch06-cotangent-geodesic-heat-surface.kernel.c" (fused via dependsOn) */
#include <stdio.h>

int hdt_hodge(int nv, int nf, const int *tri, const double *w, int flip, int *beta, double *gap);
int hdt_betti_mod(int nv, int nf, const int *tri, int p, int *b);
int hdt_torsion(int nv, int nf, const int *tri, const double *w, int *beta, int *bp, int *t, double *gap);
int hdt_space(int id, int *nv, int *nf, int *tri);
int hdt_selfcheck(void);
int hdt_port(const double *x, int n, double *y, int m);

static uct_cx hx_C;

int main(void) {
  int bad = 0, spaces = 0, uct_ok = 0, dgh_n = 0, dgh_ok = 0, metric_ok = 0, flips = 0, flip_rej = 0, neg = 0, neg_rej = 0;
  int tors_seen = 0;
  const int P[4] = {2, 3, 5, 7};
  if (hdt_selfcheck()) bad |= 1;
  for (int id = 0; id <= 9; id++) {
    int tri[3 * 72], nv, nf, beta[3], bp[12], t[4];
    double gap[3], w[200];
    uct_rep R;
    if (hdt_space(id, &nv, &nf, tri)) { bad |= 2; continue; }
    spaces++;
    if (hdt_torsion(nv, nf, tri, NULL, beta, bp, t, gap)) { bad |= 4; continue; }
    /* oracle 1: ch05 integral Smith form and field persistence */
    if (uct_build(&hx_C, nv, 2, nf, tri) || uct_analyze(&hx_C, &R)) { bad |= 8; continue; }
    int ok = 1;
    for (int k = 0; k < 3; k++) {
      ok &= beta[k] == R.beta[k];
      for (int q = 0; q < 4; q++) ok &= bp[3 * q + k] == R.betti[q][k];
    }
    for (int q = 0; q < 4; q++) {
      int cnt = 0;
      for (int i = 0; i < R.ntor[1] && i < 8; i++) cnt += R.tor[1][i] % P[q] == 0;
      ok &= t[q] == cnt;
      tors_seen += t[q];
    }
    uct_ok += ok;
    /* oracle 2: ch06 cotan Hodge 1-Laplacian on a generic embedding (closed surfaces <= 64 edges) */
    double vt[3 * 32], g6;
    int ne6, b16;
    for (int i = 0; i < nv; i++) { vt[3 * i] = cos(2.39996 * i) * (1 + 0.1 * i); vt[3 * i + 1] = sin(2.39996 * i) * (1 + 0.07 * i); vt[3 * i + 2] = 0.3 * cos(1.7 * i); }
    if (id <= 3) {
      dgh_n++;
      dgh_ok += dgh_hodge1_betti(nv, nf, vt, tri, &ne6, &b16, &g6) == 0 && b16 == beta[1];
    }
    /* metric independence: kernel dimensions frozen while the spectral gap moves */
    int mok = 1;
    double g0 = gap[1];
    for (int r = 0; r < 3; r++) {
      int b2[3];
      double gg[3];
      for (int i = 0; i < 200; i++) w[i] = exp(0.9 * sin(0.77 * i * (r + 1) + r));
      mok &= hdt_hodge(nv, nf, tri, w, -1, b2, gg) == 0 && b2[0] == beta[0] && b2[1] == beta[1] && b2[2] == beta[2] && fabs(gg[1] - g0) > 1e-6;
    }
    metric_ok += mok;
    /* corruption: a sign flip breaks d1 d0 = 0; a non-positive metric breaks Hodge theory */
    for (int f = 0; f < 3 * nf; f += 7) {
      int b2[3];
      double gg[3];
      flips++;
      flip_rej += hdt_hodge(nv, nf, tri, NULL, f, b2, gg) == -2;
    }
    for (int i = 0; i < 200; i++) w[i] = 1.0;
    w[(id * 5) % nv] = id & 1 ? 0.0 : -1.0;
    {
      int b2[3];
      double gg[3];
      neg++;
      neg_rej += hdt_hodge(nv, nf, tri, w, -1, b2, gg) == -1;
    }
  }
  if (uct_ok != spaces || dgh_ok != dgh_n || metric_ok != spaces || flip_rej != flips || neg_rej != neg || spaces != 10) bad |= 16;
  /* port: default RP2, harmonic-free yet 2-torsion seen by GF(2) */
  double y1[32], y2[32], xw[3] = {NAN, 1e9, -INFINITY};
  int k1 = hdt_port(NULL, 0, y1, 32), k2 = hdt_port(NULL, 0, y2, 32);
  if (k1 != 23 || k2 != 23 || memcmp(y1, y2, sizeof(double) * 23) || y1[0] != 2 || y1[2] != 0 || y1[16] != 1 || y1[17] != 0) bad |= 32;
  if (hdt_port(xw, 3, y1, 32) != 23 || hdt_port(xw, 3, NULL, 2) != -1) bad |= 64;
  printf("ch15-harmonic-forms-miss-torsion: spaces=%d uct_smith_agree=%d/%d dgh_hodge_agree=%d/%d metric_invariant=%d/%d "
         "torsion_lines=%d sign_flips_rejected=%d/%d nonpositive_metric_rejected=%d/%d %s\n",
         spaces, uct_ok, spaces, dgh_ok, dgh_n, metric_ok, spaces, tors_seen, flip_rej, flips, neg_rej, neg, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
