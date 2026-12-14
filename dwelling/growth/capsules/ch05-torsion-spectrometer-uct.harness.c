/* negative_control: corrupted instance rejection verified below */
/* ch05 harness: 19 spaces (S2, two tori, RP2, Klein bottle, S3, Moore spaces M(Z/m,1) and
 * their suspensions). Oracle 1: faces rebuilt here by vertex-subset enumeration, ranks by
 * row echelon over GF(2,3,5,7) and over GF(1000003) for the free part. Oracle 2: the
 * textbook integral homology of each space. Corruptions: orientation-sign flips (invisible
 * over GF(2), caught by d o d over Z) and forged homology reports. */
#include <math.h>
#include <stdio.h>
#include <string.h>

#define UCT_MAXD 3
#define UCT_MAXF 240
#define UCT_NP 4
/* uct_cx provided by kernel */

/* uct_rep provided by kernel */

int uct_build(uct_cx *C, int nv, int dim, int nfac, const int *fac);
int uct_analyze(const uct_cx *C, uct_rep *R);
int uct_moore(uct_cx *C, int m, int suspend);
int uct_boundary(const uct_cx *C, int k, signed char *M);
int uct_chain_zero(int a, int b, int c, const signed char *A, const signed char *B);
int uct_rank_mod(int r, int c, const signed char *M, int p);
int uct_consistent(const uct_rep *R, int dim);
int uct_selfcheck(void);
int uct_port(const double *x, int n, double *y, int m);

#define MAXS 240
static int S[4][MAXS][4], F[4];
static long long Mx[MAXS * MAXS];

/* faces by subset enumeration: every (k+1)-subset (lex order) contained in a facet */
static int faces(int nv, int dim, int nfac, const int *fac) {
  for (int k = 0; k <= dim; k++) {
    int c[4];
    F[k] = 0;
    for (int i = 0; i <= k; i++) c[i] = i;
    for (;;) {
      int in = 0;
      for (int t = 0; t < nfac && !in; t++) {
        int all = 1;
        for (int i = 0; i <= k && all; i++) {
          int hit = 0;
          for (int u = 0; u <= dim; u++) hit |= fac[t * (dim + 1) + u] == c[i];
          all = hit;
        }
        in = all;
      }
      if (in) { if (F[k] >= MAXS) return -1; memcpy(S[k][F[k]++], c, sizeof c); }
      int i = k;
      while (i >= 0 && c[i] == nv - 1 - (k - i)) i--;
      if (i < 0) break;
      c[i]++;
      for (int j = i + 1; j <= k; j++) c[j] = c[j - 1] + 1;
    }
  }
  return 0;
}

static long long pw(long long a, long long e, long long p) {
  long long r = 1;
  a %= p;
  while (e) { if (e & 1) r = r * a % p; a = a * a % p; e >>= 1; }
  return r;
}

/* rank of d_k over GF(p) by row echelon on a matrix built here */
static int rank_k(int k, long long p) {
  int r = F[k - 1], c = F[k], rank = 0;
  memset(Mx, 0, sizeof(long long) * (size_t)(r * c));
  for (int j = 0; j < c; j++)
    for (int t = 0; t <= k; t++) {
      int w[4], q = 0;
      for (int u = 0; u <= k; u++) if (u != t) w[q++] = S[k][j][u];
      for (int i = 0; i < r; i++)
        if (!memcmp(S[k - 1][i], w, sizeof(int) * (size_t)k)) Mx[i * c + j] = (t & 1) ? p - 1 : 1;
    }
  for (int col = 0; col < c && rank < r; col++) {
    int piv = -1;
    for (int i = rank; i < r; i++) if (Mx[i * c + col]) { piv = i; break; }
    if (piv < 0) continue;
    for (int j = 0; j < c; j++) { long long t = Mx[rank * c + j]; Mx[rank * c + j] = Mx[piv * c + j]; Mx[piv * c + j] = t; }
    long long inv = pw(Mx[rank * c + col], p - 2, p);
    for (int i = rank + 1; i < r; i++) {
      long long f = Mx[i * c + col] * inv % p;
      if (f) for (int j = col; j < c; j++) Mx[i * c + j] = ((Mx[i * c + j] - f * Mx[rank * c + j]) % p + p) % p;
    }
    rank++;
  }
  return rank;
}

static uct_cx C;
static int nspace, nbetti, nbetti_ok, nint_ok, bad;

/* expected: free ranks b[0..3], torsion orders t[0..3] (1 = none) */
static void check(const int *b, const int *t, int nv, int dim, int nfac, const int *fac, int moore, int susp) {
  uct_rep R;
  int rq[5] = {0}, rp[4][5];
  memset(rp, 0, sizeof rp);
  nspace++;
  if ((moore ? uct_moore(&C, moore, susp) : uct_build(&C, nv, dim, nfac, fac)) || uct_analyze(&C, &R) || faces(nv, dim, nfac, fac)) { bad |= 2; return; }
  const long long P[5] = {2, 3, 5, 7, 1000003};
  for (int k = 1; k <= dim; k++) {
    for (int q = 0; q < 4; q++) rp[q][k] = rank_k(k, P[q]);
    rq[k] = rank_k(k, P[4]);
  }
  for (int k = 0; k <= dim; k++) {
    if (F[k] != R.f[k]) bad |= 4;
    for (int q = 0; q < 4; q++) {
      int mine = F[k] - rp[q][k] - rp[q][k + 1], p = (int)P[q];
      int uct = b[k] + (t[k] % p == 0) + (k > 0 && t[k - 1] % p == 0);
      nbetti++;
      nbetti_ok += mine == R.betti[q][k] && mine == uct;
    }
  }
  int ok = 1;
  for (int k = 0; k <= dim; k++) {
    ok &= R.beta[k] == b[k] && R.beta[k] == F[k] - rq[k] - rq[k + 1];
    ok &= t[k] > 1 ? (R.ntor[k] == 1 && R.tor[k][0] == t[k]) : R.ntor[k] == 0;
  }
  nint_ok += ok;
}

static void moore_facets(int m, int susp, int *fac, int *nfac, int *nv) {
  int n = 3 * m, c = 0, t = 0;
  *nv = 4 + n + (susp ? 2 : 0);
  for (int i = 0; i < n; i++) {
    int j = (i + 1) % n, tri[9] = {i % 3, j % 3, 3 + i, j % 3, 3 + j, 3 + i, 3 + n, 3 + i, 3 + j};
    for (int k = 0; k < 3; k++)
      for (c = 0; c < (susp ? 2 : 1); c++) {
        for (int v = 0; v < 3; v++) fac[t++] = tri[3 * k + v];
        if (susp) fac[t++] = 4 + n + c;
      }
  }
  *nfac = t / (susp ? 4 : 3);
}

int main(void) {
  if (uct_selfcheck()) bad |= 1;
  int s2[12] = {0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3}, t7[42], kb[54], tg[54], s3[20], rp2[30] = {0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 1, 1, 2, 4, 2, 3, 5, 3, 4, 1, 4, 5, 2, 5, 1, 3};
  for (int i = 0; i < 7; i++) {
    int r[6] = {i, (i + 1) % 7, (i + 3) % 7, i, (i + 2) % 7, (i + 3) % 7};
    memcpy(t7 + 6 * i, r, sizeof r);
  }
  for (int j = 0, t = 0; j < 3; j++)
    for (int i = 0; i < 3; i++) {
      int A = 3 * j + i, B = 3 * j + (i + 1) % 3, D = j < 2 ? 3 * (j + 1) + i : (3 - i) % 3, Cc = j < 2 ? 3 * (j + 1) + (i + 1) % 3 : (3 - (i + 1) % 3) % 3;
      int r[6] = {A, B, Cc, A, Cc, D}, Dt = 3 * ((j + 1) % 3) + i, Ct = 3 * ((j + 1) % 3) + (i + 1) % 3, rt[6] = {A, B, Ct, A, Ct, Dt};
      memcpy(kb + t, r, sizeof r); memcpy(tg + t, rt, sizeof rt); t += 6;
    }
  for (int o = 0, t = 0; o < 5; o++) for (int v = 0; v < 5; v++) if (v != o) s3[t++] = v;
  { int b[4] = {1, 0, 1, 0}, t[4] = {1, 1, 1, 1}; check(b, t, 4, 2, 4, s2, 0, 0); }
  { int b[4] = {1, 2, 1, 0}, t[4] = {1, 1, 1, 1}; check(b, t, 7, 2, 14, t7, 0, 0); check(b, t, 9, 2, 18, tg, 0, 0); }
  { int b[4] = {1, 0, 0, 0}, t[4] = {1, 2, 1, 1}; check(b, t, 6, 2, 10, rp2, 0, 0); }
  { int b[4] = {1, 1, 0, 0}, t[4] = {1, 2, 1, 1}; check(b, t, 9, 2, 18, kb, 0, 0); }
  { int b[4] = {1, 0, 0, 1}, t[4] = {1, 1, 1, 1}; check(b, t, 5, 3, 5, s3, 0, 0); }
  static int fac[600];
  for (int susp = 0; susp < 2; susp++)
    for (int m = 1; m <= 7 - susp; m++) {
      int nfac, nv, b[4] = {1, 0, 0, 0}, t[4] = {1, 1, 1, 1};
      t[1 + susp] = m;
      moore_facets(m, susp, fac, &nfac, &nv);
      check(b, t, nv, 2 + susp, nfac, fac, m, susp);
    }

  /* wedges (one vertex glued): non-cyclic torsion and the Smith divisibility d1 | d2 */
  int nw = 0, okw = 0;
  {
    static int wf[600];
    int mf[600], nfm, nvm;
    const int which[5][2] = {{0, 0}, {0, 3}, {4, 0}, {3, 3}, {0, 5}}; /* 0 = RP2(6), m = M(Z/m,1) */
    const int ntw[5] = {2, 1, 2, 2, 1}, t0[5] = {2, 6, 2, 3, 10}, t1[5] = {2, 0, 4, 3, 0};
    for (int w = 0; w < 5; w++) {
      int nfac = 0, nvt = 0;
      for (int part = 0; part < 2; part++) {
        int mm = which[w][part], off = part ? nvt - 1 : 0, nvp, nfp;
        const int *src;
        if (mm == 0) { src = rp2; nvp = 6; nfp = 10; }
        else { moore_facets(mm, 0, mf, &nfm, &nvm); src = mf; nvp = nvm; nfp = nfm; }
        for (int i = 0; i < 3 * nfp; i++) wf[3 * nfac + i] = src[i] + off;
        nfac += nfp;
        nvt = part ? nvt + nvp - 1 : nvp;
      }
      uct_rep R;
      nw++;
      if (uct_build(&C, nvt, 2, nfac, wf) || uct_analyze(&C, &R)) continue;
      okw += R.ntor[1] == ntw[w] && R.tor[1][0] == t0[w] && (ntw[w] < 2 || R.tor[1][1] == t1[w]) && R.beta[1] == 0 && R.beta[2] == 0;
    }
    if (okw != nw) bad |= 512;
  }

  /* corruption 1: flip one orientation sign of d_2 on the 7-vertex torus, 20 ways */
  static signed char D1[MAXS * MAXS], D2[MAXS * MAXS];
  int flips = 0, caught = 0, gf2_blind = 0;
  uct_build(&C, 7, 2, 14, t7);
  uct_boundary(&C, 1, D1);
  uct_boundary(&C, 2, D2);
  for (int e = 0, seen = 0; e < 21 * 14 && flips < 20; e++) {
    if (!D2[e] || seen++ % 3) continue;
    D2[e] = (signed char)-D2[e];
    flips++;
    int nonzero = 0, odd = 0;
    for (int i = 0; i < 7; i++)
      for (int j = 0; j < 14; j++) {
        int sum = 0;
        for (int t = 0; t < 21; t++) sum += D1[i * 21 + t] * D2[t * 14 + j];
        nonzero |= sum != 0;
        odd |= sum % 2 != 0;
      }
    caught += uct_chain_zero(7, 21, 14, D1, D2) != 0 && nonzero;
    gf2_blind += !odd;
    D2[e] = (signed char)-D2[e];
  }
  if (caught != flips || gf2_blind != flips || uct_chain_zero(7, 21, 14, D1, D2) != 0) bad |= 16;

  /* corruption 2: forged reports (RP2 torsion erased, Klein bottle claimed torus-like) */
  uct_rep R;
  int forged = 0, forged_rej = 0;
  uct_build(&C, 6, 2, 10, rp2); uct_analyze(&C, &R);
  R.ntor[1] = 0; forged++; forged_rej += uct_consistent(&R, 2) != 0;
  uct_build(&C, 9, 2, 18, kb); uct_analyze(&C, &R);
  R.beta[1] = 2; R.beta[2] = 1; R.ntor[1] = 0; forged++; forged_rej += uct_consistent(&R, 2) != 0;
  uct_moore(&C, 6, 0); uct_analyze(&C, &R);
  R.tor[1][0] = 2; forged++; forged_rej += uct_consistent(&R, 2) != 0;
  if (forged_rej != forged) bad |= 32;
  /* limitation, recorded honestly: prime fields see primes, not exponents (Z/2 vs Z/4) */
  uct_rep R2, R4;
  uct_moore(&C, 2, 0); uct_analyze(&C, &R2);
  uct_moore(&C, 4, 0); uct_analyze(&C, &R4);
  int same_fields = !memcmp(R2.betti, R4.betti, sizeof R2.betti), z_differs = R2.tor[1][0] != R4.tor[1][0];
  if (!same_fields || !z_differs) bad |= 64;

  /* port */
  double y1[40], y2[40], xw[2] = {NAN, 1e9};
  int k1 = uct_port(NULL, 0, y1, 40), k2 = uct_port(NULL, 0, y2, 40);
  if (k1 != 31 || k2 != 31 || memcmp(y1, y2, sizeof(double) * 31) || y1[0] != 3 || y1[6 + 4 * 1 + 1] != 1 || y1[6 + 1] != 0) bad |= 128;
  if (uct_port(xw, 2, y1, 40) != 31 || uct_port(xw, 2, NULL, 4) != -1) bad |= 256;
  if (nbetti_ok != nbetti || nint_ok != nspace) bad |= 8;

  printf("ch05-torsion-spectrometer-uct: spaces=%d field_betti=%d/%d integral=%d/%d smith_wedges=%d/%d sign_flips_caught=%d/%d "
         "(gf2_blind=%d) forged_rejected=%d/%d Z2_Z4_same_over_fields=%d %s\n",
         nspace, nbetti_ok, nbetti, nint_ok, nspace, okw, nw, caught, flips, gf2_blind, forged_rej, forged, same_fields, bad ? "FAIL" : "PASS");
  return bad ? 1 : 0;
}
