/* negative_control: corrupted instance rejection verified below */
/* ch01 harness: every open gap of the Harper model for all fluxes p/q, q <= 11, against an
 * independent box-search TKNN oracle; Chambers' relation on the spectra; anisotropy and grid
 * invariance; a gauge-broken Bloch matrix and forged Hall vectors must be rejected. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int hof_hall(int p, int q, double lam, int gauge, int nu, int *hall, double *gapw, double *maxf);
int hof_hall_auto(int p, int q, double lam, int gauge, int *hall, double *gapw, double *maxf);
int hof_verify(int p, int q, const int *hall);
int hof_bloch_spectrum(int p, int q, double lam, double kx, double ky, double *E);
int hof_selfcheck(void);
int hof_port(const double *x, int n, double *y, int m);

static int coprime(int a, int b) { while (b) { int t = a % b; a = b; b = t; } return a == 1; }

/* independent oracle: brute-force box search of q s + p t = r with 2|t| <= q */
static int tknn_box(int p, int q, int r, int *t_out) {
  int cnt = 0;
  for (int t = -q; t <= q; t++)
    for (int s = -q; s <= q; s++)
      if (q * s + p * t == r && 2 * abs(t) <= q) { *t_out = t; cnt++; }
  return cnt;
}

static double charpoly(int q, const double *E, double x, double *scale) {
  double v = 1.0, s = 1.0;
  for (int j = 0; j < q; j++) { v *= x - E[j]; s *= fabs(x) + fabs(E[j]) + 1.0; }
  *scale = s;
  return v;
}

int main(void) {
  const double PI = 3.14159265358979323846;
  int h[13], h2[13], bad = 0;
  double g[13], f[13];
  int sc = hof_selfcheck();
  if (sc) bad |= 1;

  /* 1. TKNN on every open gap, all coprime p/q with q <= 11 */
  int fluxes = 0, gaps = 0, agree = 0, dirac = 0;
  for (int q = 2; q <= 11; q++)
    for (int p = 1; p < q; p++) {
      if (!coprime(p, q)) continue;
      fluxes++;
      if (hof_hall_auto(p, q, 1.0, 0, h, g, f) <= 0) { bad |= 2; continue; }
      for (int r = 1; r < q; r++) {
        int t = 0, c = tknn_box(p, q, r, &t);
        if (c == 1) { gaps++; agree += (h[r] == t); }
        else if (c == 2 && q % 2 == 0 && 2 * r == q) {
          /* closed by fact, not by fiat: the two central bands touch at a Chambers corner */
          double E[12], best = 1e9;
          for (int cc = 0; cc < 4; cc++) {
            hof_bloch_spectrum(p, q, 1.0, (cc & 1) ? PI / q : 0.0, (cc & 2) ? PI / q : 0.0, E);
            best = fmin(best, E[q / 2] - E[q / 2 - 1]);
          }
          dirac += best < 1e-12;
          if (!(best < 1e-12)) bad |= 4;
        } else bad |= 4;
      }
    }
  if (agree != gaps || gaps != 272) bad |= 8;

  /* 2. topological invariance: hopping anisotropy lam in {1/2, 2}, and grid refinement */
  int aniso = 0, aniso_ok = 0, refine = 0, refine_ok = 0;
  for (int q = 3; q <= 9; q++)
    for (int p = 1; p < q; p++) {
      if (!coprime(p, q) || hof_hall_auto(p, q, 1.0, 0, h, g, f) <= 0) continue;
      for (int s = 0; s < 2; s++) {
        aniso++;
        if (hof_hall_auto(p, q, s ? 2.0 : 0.5, 0, h2, g, f) > 0 && !memcmp(h + 1, h2 + 1, sizeof(int) * (size_t)(q - 1)))
          aniso_ok++;
      }
      if (q <= 7) {
        refine++;
        if (hof_hall(p, q, 1.0, 0, 16, h2, g, f) == 0 && !memcmp(h + 1, h2 + 1, sizeof(int) * (size_t)(q - 1))) refine_ok++;
      }
    }
  if (aniso_ok != aniso || refine_ok != refine) bad |= 16;

  /* 3. Chambers: det(E - H(k)) depends on k only via -2cos(q kx) - 2 lam^q cos(q ky) */
  double chamb = 0.0;
  for (int q = 2; q <= 11; q++)
    for (int p = 1; p < q; p++) {
      if (!coprime(p, q)) continue;
      for (int il = 0; il < 3; il++) {
        double lam = il == 0 ? 1.0 : (il == 1 ? 0.5 : 1.7), E1[12], E2[12], E3[12], E4[12], s1, s2, s3, s4;
        hof_bloch_spectrum(p, q, lam, 0.0, 0.37, E1);
        hof_bloch_spectrum(p, q, lam, PI / q, 0.37, E2);
        hof_bloch_spectrum(p, q, lam, 0.21, 0.0, E3);
        hof_bloch_spectrum(p, q, lam, 0.21, PI / q, E4);
        for (double x = -3.9; x <= 3.9; x += 0.65) {
          double dx = charpoly(q, E1, x, &s1) - charpoly(q, E2, x, &s2);
          double dy = charpoly(q, E3, x, &s3) - charpoly(q, E4, x, &s4);
          chamb = fmax(chamb, fabs(dx + 4.0) / fmax(s1, s2));
          chamb = fmax(chamb, fabs(dy + 4.0 * pow(lam, q)) / fmax(s3, s4));
        }
      }
    }
  if (!(chamb < 1e-13)) bad |= 32;

  /* 4. corruption A: Bloch phase on every bond breaks BZ periodicity -> rejected by oracle */
  int gb = 0, gb_rej = 0, gb_zero = 0, sewn = 0;
  for (int q = 3; q <= 7; q++)
    for (int p = 1; p < q; p++) {
      if (!coprime(p, q)) continue;
      gb++;
      int rc = hof_hall(p, q, 1.0, 1, 8, h, g, f), mism = 0, zero = 1;
      for (int r = 1; r < q; r++) { int t = 0; zero &= h[r] == 0; if (tknn_box(p, q, r, &t) == 1 && h[r] != t) mism++; }
      if (rc < 0 || mism > 0) gb_rej++;
      gb_zero += zero;
      /* measurement, not explanation: restoring the sewing matrix restores TKNN exactly */
      int rs = hof_hall(p, q, 1.0, 2, 8, h, g, f), tk = rs == 0 || rs == -4;
      for (int r = 1; r < q; r++) { int t = 0; if (tknn_box(p, q, r, &t) == 1) tk &= h[r] == t; }
      sewn += tk;
    }
  if (gb_rej != gb || gb_zero != gb || sewn != gb) bad |= 64;

  /* corruption B: forged Hall vectors (off by one, or off by q: right congruence, |t| > q/2) */
  int fg = 0, fg_rej = 0;
  for (int q = 3; q <= 9; q += 2)
    for (int p = 1; p < q; p++) {
      if (!coprime(p, q) || hof_hall_auto(p, q, 1.0, 0, h, g, f) <= 0) continue;
      for (int r = 1; r < q; r++)
        for (int d = 0; d < 2; d++) {
          memcpy(h2, h, sizeof h);
          h2[r] += d ? q : 1;
          int t = 0, oracle_rej = (tknn_box(p, q, r, &t) == 1 && h2[r] != t);
          fg++;
          fg_rej += (hof_verify(p, q, h2) != 0 && oracle_rej);
        }
    }
  if (fg_rej != fg) bad |= 128;

  /* 5. port: default 2/5 -> (-2, 1, -1, 2); determinism; anisotropy leaves integers fixed */
  double y1[32], y2[32], xa[3] = {0.0, 0.0, 0.9}, xb[3] = {0.0, 0.0, -0.9}, xw[3] = {NAN, 1e9, -INFINITY};
  int k1 = hof_port(NULL, 0, y1, 32), k2 = hof_port(NULL, 0, y2, 32);
  if (k1 != 11 || k1 != k2 || memcmp(y1, y2, sizeof(double) * 11) || y1[0] != 5 || y1[1] != 2 || y1[3] != -2 || y1[4] != 1 ||
      y1[5] != -1 || y1[6] != 2)
    bad |= 256;
  int ka = hof_port(xa, 3, y1, 32), kb = hof_port(xb, 3, y2, 32);
  if (ka != kb || ka < 5 || y1[2] == y2[2] || memcmp(y1 + 3, y2 + 3, sizeof(double) * (size_t)(y1[0] - 1))) bad |= 512;
  if (hof_port(xw, 3, y1, 32) < 1 || hof_port(xa, 3, NULL, 4) != -1 || hof_port(xa, 3, y1, 0) != -1) bad |= 1024;

  printf("ch01-hofstadter-tknn-hall-integers: fluxes=%d open_gaps=%d tknn=%d/%d dirac_closed=%d aniso=%d/%d refine=%d/%d "
         "chambers=%.1e gauge_broken_rejected=%d/%d(all_zero=%d) sewn_restores_tknn=%d/%d forged_rejected=%d/%d %s\n",
         fluxes, gaps, agree, gaps, dirac, aniso_ok, aniso, refine_ok, refine, chamb, gb_rej, gb, gb_zero, sewn, gb, fg_rej, fg, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
