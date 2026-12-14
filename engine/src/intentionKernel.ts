// Authored by: @greebledmind
/**
 * The checking kernel of the intention compiler, as one program that runs in softspace.
 *
 * Principia §12: a metacompiler proposes, and an independent kernel checks. Here the host
 * proposes (src/intention.ts) and the kernel checks, under the RV32 word law on particle memory.
 * A verdict is what the kernel writes; the host encodes the requests and reads the verdicts,
 * and decides nothing.
 *
 * One run for a command. A check asks a request (KernelBatch.ask); every request asked by the
 * checks of a command goes on one input tape; KERNEL_C answers them all in one softspace run,
 * and the run writes out one payload under one 88-byte HWM1 frame (Highwayman, aquarius-ramblings
 * playbook §4; src/highwayman.ts). The host reads the answers only when that frame verifies. A
 * request without a verdict does not end the run: it is answered so, and the next one is read.
 *
 * KERNEL_C modes (the first word of a request):
 *   exact arithmetic over 𝕂 with 32-bit rationals
 *   1 run a word from x₀; check that it uses permitted instructions within the budget, P(x₀),
 *     Q(p(x₀)), and that the inverse word returns x₀
 *   2 simulate x(t+1) = A x(t) + B u(t) and compare with the target
 *   3 check a left vector λ: λ·𝒞_T = 0 and λ·(y* − A^T x₀) ≠ 0
 *   4 check Σ m_i f_i = f*
 *   5 check an integrality vector: λ·M integral, λ·v* not an integer
 *   6 check the roots of a·x² + b·x + c
 *   7 check that the discriminant is negative, or is factor²·s with a prime of s outside {2, 3, 5}
 *   8 check an invariant-subspace certificate by rational elimination
 *   9 examine every word shape up to a budget, solving each exactly
 *   evolutions on ℤ/m, m ≤ 4096
 *   10 a family: U^τ as A·x + B, S(y) = A⁻¹(y − B), checked for every y
 *   11 Ω for given initial and terminal sets
 *   12 the general affine compiler on every (m, A, B) up to a bound
 *   Ars §65 (src/softspaceIntention.ts)
 *   13 construct a word, run it and run its inverse; 14 the same for a given word
 *
 * A negative verdict means none, and says why (-2: outside the 32-bit domain; -3: the request is
 * not well formed; -4: the request ended early; -5: a case contradicts the claim).
 *
 * The number domain is 32-bit words, the word size of softspace. A check whose request or whose
 * work does not fit has the defined answer "outside the domain": the evidence says
 * outside_domain, and no verdict is claimed either way.
 */
import { K, Q } from './kField.ts';
import { ALL_GENERATORS, arsCoordinates, endPieces, startPieces, executeExact, type AffineDomainCertificate, type AffineMap, type Generator, type ImpossibilityCertificate, type Instruction, type Intention, type StatePredicate } from './intention.ts';
import type { LinkObject } from './rv32Link.ts';
import { FIELD_PRELUDE_C, GENERATOR_ORDER, MODE_CONSTRUCT, MODE_RUN_WORD, OUTSIDE_DOMAIN_REQUEST, OUTSIDE_DOMAIN_RUN, WORD_MODES_C, element, kernelMain, readWordReport, runRequests, sparse, wordWords, type RequestRun } from './softspaceIntention.ts';
import { compileRv32SourcesCached } from './softspaceRun.ts';
import {
  SS_CSLAB_BATCH_HDR_BYTES,
  SS_CSLAB_H32_MODES,
  SS_CSLAB_HIT_VIA_TWIN,
  SS_CSLAB_LANG_ANY,
  SS_CSLAB_LANG_C11,
  SS_CSLAB_LANG_PY,
  SS_CSLAB_LANG_TS,
  SS_CSLAB_MAX_QUERY_GROUPS,
  SS_CSLAB_N_ROOF,
  SS_CSLAB_QFLAG_COMPUTE_HILBERT,
  SS_CSLAB_QFLAG_N6_VERIFY,
  SS_CSLAB_QUERY_HDR_BYTES,
  SS_CSLAB_RESULT_HDR_BYTES,
  loadSoftspaceCoreWasmSync,
  type CrystalSlabQueryHeaderOut,
  type SoftspaceCore,
} from './softspaceCoreWasm.ts';

/** Shared by every field kernel program: comparisons, the field product, verdict lines. */
const FIELD_KERNEL_COMMON_C = FIELD_PRELUDE_C + String.raw`
static int req(rat a, rat b) { return a.n == b.n && a.d == b.d; }
static rat rmul(rat a, rat b) { return mul(a, b.n, b.d); }
static rat rneg(rat a) { return mul(a, -1, 1); }
static rat rdiv(rat a, rat b) { return b.n < 0 ? mul(a, -b.d, -b.n) : mul(a, b.d, b.n); }
static void kzero(rat *x) { for (int i = 0; i < 8; i++) { x[i].n = 0; x[i].d = 1; } }
static void kcopy(rat *x, const rat *y) { for (int i = 0; i < 8; i++) x[i] = y[i]; }
static void kadd(rat *x, const rat *y) { for (int i = 0; i < 8; i++) x[i] = add(x[i], y[i]); }
static int kiszero(const rat *x) { for (int i = 0; i < 8; i++) if (x[i].n) return 0; return 1; }
static int keq(const rat *x, const rat *y) { for (int i = 0; i < 8; i++) if (!req(x[i], y[i])) return 0; return 1; }
/* the product in the basis (1, a, b, ab, c, ac, bc, abc): a*a = 2, b*b = 3, c*c = c + 1 */
static void kmul(const rat *x, const rat *y, rat *out) {
  rat acc[8];
  kzero(acc);
  for (int i = 0; i < 8; i++) {
    if (!x[i].n) continue;
    for (int j = 0; j < 8; j++) {
      if (!y[j].n) continue;
      rat p = rmul(x[i], y[j]);
      int both = i & j;
      if (both & 1) p = mul(p, 2, 1);
      if (both & 2) p = mul(p, 3, 1);
      int k = (i ^ j) & 3;
      if (both & 4) { acc[k | 4] = add(acc[k | 4], p); acc[k] = add(acc[k], p); }
      else { k |= (i | j) & 4; acc[k] = add(acc[k], p); }
    }
  }
  kcopy(out, acc);
}
/* the coefficient-wise product sum over the eight coordinates of one field product */
static void kdot_add(rat *acc, const rat *x, const rat *y) {
  rat p[8];
  kmul(x, y, p);
  kadd(acc, p);
}
static int holds(const rat *x, int mask, const rat *v) {
  for (int i = 0; i < 8; i++) if (((mask >> i) & 1) && !req(x[i], v[i])) return 0;
  return 1;
}

`;

/**
 * The kernel: one program with every mode. One run of it answers every request of a command.
 * Modes 1 to 9 are the field checks, 10 to 12 the evolutions on Z/m, 13 and 14 the §65 text.
 */
export const KERNEL_C = FIELD_KERNEL_COMMON_C + WORD_MODES_C + String.raw`/* ---- mode 1: a word ---- */
static void mode_word(void) {
  rat x[8], x0[8], pv[8], qv[8];
  kread(x);
  kcopy(x0, x);
  int count = read_word();
  if (count < 0) return;
  int pmask = read_i32();
  kread(pv);
  int qmask = read_i32();
  kread(qv);
  int gmask = read_i32();
  int budget = read_i32();
  if (NOANSWER) return;
  int permitted = 1;
  for (int k = 0; k < count; k++) if (word[k].op != 0 && !((gmask >> word[k].g) & 1)) permitted = 0;
  /* verdict bits: 1 instructions permitted, 2 within budget, 4 P(x0), 8 Q(p(x0)), 16 the inverse word returns x0 */
  int v = (permitted ? 1 : 0) | (count <= budget ? 2 : 0) | (holds(x, pmask, pv) ? 4 : 0);
  for (int k = 0; k < count; k++) apply(x, &word[k], 0);
  v |= holds(x, qmask, qv) ? 8 : 0;
  for (int k = count - 1; k >= 0; k--) apply(x, &word[k], 1);
  v |= keq(x, x0) ? 16 : 0;
  answer(v, count);
}

/* ---- modes 2 and 3: linear control ---- */
#define DIM 4
static rat MA[DIM][DIM][8], MB[DIM][DIM][8], VX[DIM][8], VT[DIM][8], VU[DIM][8], VN[DIM][8], VL[DIM][8];
static int SN, SM, ST;
static void read_system(void) {
  SN = read_i32(); SM = read_i32(); ST = read_i32();
  NEED(SN >= 1 && SN <= DIM && SM >= 1 && SM <= DIM && ST >= 1 && ST <= 64);
  for (int i = 0; i < SN; i++) for (int j = 0; j < SN; j++) kread(MA[i][j]);
  for (int i = 0; i < SN; i++) for (int j = 0; j < SM; j++) kread(MB[i][j]);
  for (int i = 0; i < SN; i++) kread(VX[i]);
  for (int i = 0; i < SN; i++) kread(VT[i]);
}
static void matvec(rat m[DIM][DIM][8], int cols, rat v[DIM][8], rat out[DIM][8]) {
  for (int i = 0; i < SN; i++) {
    kzero(out[i]);
    for (int j = 0; j < cols; j++) kdot_add(out[i], m[i][j], v[j]);
  }
}
static void advance(void) {
  matvec(MA, SN, VX, VN);
  for (int i = 0; i < SN; i++) kcopy(VX[i], VN[i]);
}
static void mode_control(void) {
  read_system();
  if (NOANSWER) return;
  for (int t = 0; t < ST; t++) {
    for (int j = 0; j < SM; j++) kread(VU[j]);
    matvec(MB, SM, VU, VL);
    matvec(MA, SN, VX, VN);
    for (int i = 0; i < SN; i++) { kadd(VN[i], VL[i]); kcopy(VX[i], VN[i]); }
  }
  int ok = 1;
  for (int i = 0; i < SN; i++) ok &= keq(VX[i], VT[i]);
  answer((ok) ? 1 : 0, 0);
}
static void mode_control_obstruction(void) {
  rat s[8];
  read_system();
  if (NOANSWER) return;
  for (int i = 0; i < SN; i++) kread(VL[i]);
  int ok = 1;
  for (int j = 0; j < SM; j++) {
    for (int i = 0; i < SN; i++) kcopy(VU[i], MB[i][j]);
    for (int t = 0; t < ST; t++) {
      kzero(s);
      for (int i = 0; i < SN; i++) kdot_add(s, VL[i], VU[i]);
      ok &= kiszero(s);
      matvec(MA, SN, VU, VN);
      for (int i = 0; i < SN; i++) kcopy(VU[i], VN[i]);
    }
  }
  for (int t = 0; t < ST; t++) advance();
  kzero(s);
  for (int i = 0; i < SN; i++) {
    rat d[8];
    for (int k = 0; k < 8; k++) d[k] = add(VT[i][k], rneg(VX[i][k]));
    kdot_add(s, VL[i], d);
  }
  ok &= !kiszero(s);
  answer((ok) ? 1 : 0, 0);
}

/* ---- modes 4 and 5: integer relations ---- */
static void mode_relation(void) {
  rat acc[8], f[8], t[8];
  int n = read_i32();
  NEED(n >= 1 && n <= 32);
  kzero(acc);
  for (int i = 0; i < n; i++) {
    kread(f);
    times(f, read_i32(), 1);
    kadd(acc, f);
  }
  kread(t);
  answer((keq(acc, t)) ? 1 : 0, 0);
}
static rat coordinate_dot(const rat *lam, const rat *f) {
  rat s = { 0, 1 };
  for (int j = 0; j < 8; j++) s = add(s, rmul(lam[j], f[j]));
  return s;
}
static void mode_relation_obstruction(void) {
  rat lam[8], f[8];
  kread(lam);
  int n = read_i32();
  NEED(n >= 1 && n <= 32);
  int ok = 1;
  for (int i = 0; i < n; i++) {
    kread(f);
    ok &= coordinate_dot(lam, f).d == 1;
  }
  kread(f);
  ok &= coordinate_dot(lam, f).d != 1;
  answer((ok) ? 1 : 0, 0);
}

/* ---- modes 6 and 7: a quadratic with rational coefficients ---- */
static void mode_root(void) {
  rat a = read_rat(), b = read_rat(), c = read_rat(), r[8], r2[8], br[8];
  int roots = read_i32();
  NEED(roots >= 1 && roots <= 2);
  int every = 1;
  for (int k = 0; k < roots; k++) {
    kread(r);
    kmul(r, r, r2);
    times(r2, a.n, a.d);
    kcopy(br, r);
    times(br, b.n, b.d);
    kadd(r2, br);
    r2[0] = add(r2[0], c);
    every &= kiszero(r2);
  }
  answer(every, roots);
}
static void mode_no_root(void) {
  rat a = read_rat(), b = read_rat(), c = read_rat();
  int kind = read_i32();
  rat disc = add(rmul(b, b), rneg(mul(rmul(a, c), 4, 1)));
  if (kind == 0) ANSWER((disc.n < 0) ? 1 : 0, 0);
  rat factor = read_rat();
  int s = read_i32();
  int ok = s > 1 && req(mul(rmul(factor, factor), s, 1), disc);
  for (int p = 2; ok && p * p <= s; p++) if (s % (p * p) == 0) ok = 0;
  int rest = s;
  while (rest > 1 && rest % 2 == 0) rest /= 2;
  while (rest > 1 && rest % 3 == 0) rest /= 3;
  while (rest > 1 && rest % 5 == 0) rest /= 5;
  answer((ok && rest > 1) ? 1 : 0, 0);
}

/* ---- rational elimination, for modes 8 and 9 ---- */
static rat G[8][10];
/* is the system with the augmented matrix G (rows × (cols + 1)) solvable? */
static int solvable(int rows, int cols) {
  int r = 0;
  for (int c = 0; c < cols && r < rows; c++) {
    int p = -1;
    for (int i = r; i < rows; i++) if (G[i][c].n) { p = i; break; }
    if (p < 0) continue;
    for (int j = 0; j <= cols; j++) { rat t = G[r][j]; G[r][j] = G[p][j]; G[p][j] = t; }
    for (int i = 0; i < rows; i++) {
      if (i == r || !G[i][c].n) continue;
      rat f = rdiv(G[i][c], G[r][c]);
      for (int j = c; j <= cols; j++) G[i][j] = add(G[i][j], rneg(rmul(f, G[r][j])));
    }
    r++;
  }
  for (int i = r; i < rows; i++) if (G[i][cols].n) return 0;
  return 1;
}

/* ---- mode 8: an invariant subspace ---- */
static rat SB[8][8];
static int SD;
static int in_span(const rat *v) {
  for (int r = 0; r < 8; r++) {
    for (int k = 0; k < SD; k++) G[r][k] = SB[k][r];
    G[r][SD] = v[r];
  }
  return solvable(8, SD);
}
static void mode_subspace(void) {
  rat v[8], qv[8];
  int gmask = read_i32();
  SD = read_i32();
  NEED(SD >= 0 && SD <= 8);
  for (int k = 0; k < SD; k++) kread(SB[k]);
  int ok = 1;
  int members = read_i32();
  NEED(members >= 0 && members <= 16);
  for (int i = 0; i < members; i++) { kread(v); ok &= in_span(v); }
  for (int k = 0; k < SD; k++)
    for (int g = 0; g < 5; g++) {
      if (!((gmask >> g) & 1)) continue;
      kcopy(v, SB[k]);
      scale(v, g);
      ok &= in_span(v);
    }
  int qmask = read_i32();
  kread(qv);
  int rows = 0;
  for (int r = 0; r < 8; r++) {
    if (!((qmask >> r) & 1)) continue;
    for (int k = 0; k < SD; k++) G[rows][k] = SB[k][r];
    G[rows][SD] = qv[r];
    rows++;
  }
  ok &= !solvable(rows, SD);
  answer((ok) ? 1 : 0, 0);
}

/* ---- mode 9: every word shape up to a budget ---- */
static int GENS[5], NG, SHAPE[8], NSHAPES, FOUND, ND, QMASK;
static rat PB[8], PD[8][8], QV[8], COLS[10][8];
static void dilate(rat *v, int code) {
  if (code & 1) unscale(v, GENS[code >> 1]);
  else scale(v, GENS[code >> 1]);
}
/* translation operands and the free part of the start are the unknowns of one rational system */
static int shape_solves(int len) {
  rat v[8];
  int cols = 0;
  for (int i = 0; i < ND; i++) {
    kcopy(v, PD[i]);
    for (int k = 0; k < len; k++) if (SHAPE[k] >= 0) dilate(v, SHAPE[k]);
    kcopy(COLS[cols++], v);
  }
  for (int k = 0; k < len; k++) {
    if (SHAPE[k] >= 0) continue;
    kzero(v);
    v[0].n = 1;
    for (int k2 = k + 1; k2 < len; k2++) if (SHAPE[k2] >= 0) dilate(v, SHAPE[k2]);
    if (cols >= 9) { refuse(3); return 0; }
    kcopy(COLS[cols++], v);
  }
  kcopy(v, PB);
  for (int k = 0; k < len; k++) if (SHAPE[k] >= 0) dilate(v, SHAPE[k]);
  int rows = 0;
  for (int r = 0; r < 8; r++) {
    if (!((QMASK >> r) & 1)) continue;
    for (int c = 0; c < cols; c++) G[rows][c] = COLS[c][r];
    G[rows][cols] = add(QV[r], rneg(v[r]));
    rows++;
  }
  return solvable(rows, cols);
}
static void shapes(int pos, int len) {
  if (FOUND || NOANSWER) return;
  if (pos == len) {
    NSHAPES++;
    if (shape_solves(len)) FOUND = 1;
    return;
  }
  int prev = pos ? SHAPE[pos - 1] : -2;
  if (prev != -1) { SHAPE[pos] = -1; shapes(pos + 1, len); }
  for (int g = prev >= 0 ? prev >> 1 : 0; g < NG; g++)
    for (int inv = 0; inv < 2; inv++) {
      if (prev >= 0 && (prev >> 1) == g && (prev & 1) != inv) continue;
      SHAPE[pos] = g * 2 + inv;
      shapes(pos + 1, len);
    }
}
static void mode_exhaustive(void) {
  int budget = read_i32();
  NEED(budget >= 0 && budget <= 8);
  NG = read_i32();
  NEED(NG >= 0 && NG <= 5);
  FOUND = 0;
  NSHAPES = 0;
  for (int g = 0; g < NG; g++) GENS[g] = read_i32();
  kread(PB);
  ND = read_i32();
  NEED(ND >= 0 && ND <= 8);
  for (int i = 0; i < ND; i++) kread(PD[i]);
  QMASK = read_i32();
  kread(QV);
  if (NOANSWER) return;
  for (int len = 0; len <= budget && !FOUND; len++) shapes(0, len);
  answer(FOUND ? 0 : 1, NSHAPES);   /* p: the number of word shapes examined */
}

/* Evolutions on Z/m, m <= 4096: a step is a polynomial in x, run tau times. 32-bit arithmetic;
 * every product is below 2^25. */
#define MAX_M 4096
static unsigned char seen[MAX_M], pset[MAX_M], qset[MAX_M];
static int M, DEG, CO[9], TAU;

static int step(int x) {
  int v = 0;
  for (int k = DEG; k >= 0; k--) v = (v * x + CO[k]) % M;
  return v;
}
static int evolve(int x) {
  for (int t = 0; t < TAU; t++) x = step(x);
  return x;
}
static void read_evolution(void) {
  M = read_i32();
  NEED(M >= 2 && M <= MAX_M);
  DEG = read_i32();
  NEED(DEG >= 0 && DEG <= 8);
  for (int k = 0; k <= DEG; k++) {
    CO[k] = read_i32();
    NEED(CO[k] >= 0 && CO[k] < M);
  }
  TAU = read_i32();
  NEED(TAU >= 0 && TAU <= 1024);
}
/* A^-1 mod m by the extended Euclid algorithm; when A is not a unit, minus gcd(A, m) */
static int inverse_mod(int a, int m) {
  int r0 = m, r1 = a, s0 = 0, s1 = 1;
  while (r1) {
    int q = r0 / r1, r2 = r0 - q * r1, s2 = s0 - q * s1;
    r0 = r1; r1 = r2; s0 = s1; s1 = s2;
  }
  return r0 == 1 ? ((s0 % m) + m) % m : -r0;
}
static void read_set(unsigned char *set) {
  int n = read_i32();
  NEED(n <= M);
  for (int x = 0; x < M; x++) set[x] = n < 0;
  for (int i = 0; i < n; i++) {
    int v = read_i32();
    NEED(v >= 0 && v < M);
    set[v] = 1;
  }
}

/* mode 10: read U^tau as A*x + B from its runs, derive S(y) = alpha*y + beta, check every y.
 * verdict 1: a checked construction; payload A, B, alpha, beta, law, checked, S(target) or -1
 * verdict 2: no start reaches a target; payload A, B, that target
 * verdict 3: the evolution is not affine; payload the first x that shows it */
static void mode_family(void) {
  read_evolution();
  int target = read_i32();
  if (NOANSWER) return;
  if (DEG <= 1) {
    /* Closure eq. 46, a certified summary: U(x) = a*x + b is affine by its form, so U^tau = A*x + B
       by tau compositions, and S(y) = alpha*y + beta is right for every y when alpha*A = 1 and
       beta + alpha*B = 0. No state is run. */
    int a = DEG == 1 ? CO[1] : 0, b = CO[0];
    int A = 1 % M, B = 0;
    for (int t = 0; t < TAU; t++) { A = (a * A) % M; B = (a * B + b) % M; }
    put(A);
    put(B);
    int alpha = inverse_mod(A, M);
    if (alpha >= 0) {
      int beta = (M - (alpha * B) % M) % M;
      put(alpha);
      put(beta);
      put((alpha * A) % M == 1 && (beta + alpha * B) % M == 0 ? 2 : 0);   /* 2: by the composition law */
      put(M);
      put(target >= 0 ? (alpha * (target % M) + beta) % M : -1);
      ANSWER(1, M);
    }
    /* A is not a unit: g = gcd(A, M) > 1 divides A and M, so every end A*x + B is B modulo g.
       The smallest y that is not B modulo g has no start. */
    int g = -alpha;
    if (g <= 1 || A % g != 0 || M % g != 0) { refuse(5); return; }
    put(B % g != 0 ? 0 : 1);
    ANSWER(2, M);
  }
  int B = evolve(0);
  int A = (evolve(1 % M) - B + M) % M;
  for (int x = 0; x < M; x++) if (evolve(x) != (A * x + B) % M) { put(x); ANSWER(3, M); }
  put(A);
  put(B);
  int alpha = inverse_mod(A, M);
  if (alpha < 0) {
    for (int x = 0; x < M; x++) seen[x] = 0;
    for (int x = 0; x < M; x++) seen[evolve(x)] = 1;
    for (int y = 0; y < M; y++) if (!seen[y]) { put(y); ANSWER(2, M); }
    refuse(5);
    return;
  }
  int beta = (M - (alpha * B) % M) % M;
  int checked = 0;
  for (int y = 0; y < M; y++) {
    if (evolve((alpha * y + beta) % M) != y) { refuse(5); return; }
    checked++;
  }
  put(alpha);
  put(beta);
  put((alpha * A) % M == 1 && (beta + alpha * B) % M == 0);
  put(checked);
  put(target >= 0 ? (alpha * (target % M) + beta) % M : -1);
  answer(1, checked);
}

/* mode 11: the admissible initial states, as a bit set of M bits in the payload; p is their number */
static void mode_omega(void) {
  read_evolution();
  if (NOANSWER) return;
  read_set(pset);
  if (NOANSWER) return;
  read_set(qset);
  if (NOANSWER) return;
  int count = 0;
  unsigned bits = 0;
  for (int x = 0; x < M; x++) {
    if (pset[x] && qset[evolve(x)]) { bits |= 1u << (x & 31); count++; }
    if ((x & 31) == 31 || x == M - 1) { put((int)bits); bits = 0; }
  }
  answer(1, count);
}

/* mode 12: the general affine compiler on every (m, A, B) with m up to the bound, each case by a
 * certified summary (Closure eq. 46) and not by its states:
 *   A a unit: alpha*A = 1 and beta + alpha*B = 0 give F(S(y)) = y for every y;
 *   A not a unit: g = gcd(A, m) > 1 divides A and m, so every end is B modulo g, and some y is not.
 * payload: rings, instances, constructions, impossibilities, identities checked */
static void mode_domain(void) {
  int bound = read_i32();
  NEED(bound >= 2 && bound <= 64);
  int rings = 0, instances = 0, constructions = 0, impossibilities = 0, checks = 0;
  for (int m = 2; m <= bound; m++) {
    rings++;
    for (int A = 0; A < m; A++)
      for (int B = 0; B < m; B++) {
        instances++;
        int alpha = inverse_mod(A, m);
        if (alpha >= 0) {
          int beta = (m - (alpha * B) % m) % m;
          if ((A * alpha) % m != 1 || (beta + alpha * B) % m != 0) { refuse(5); return; }
          constructions++;
          checks += 2;
        } else {
          int g = -alpha;
          if (g <= 1 || A % g != 0 || m % g != 0) { refuse(5); return; }
          impossibilities++;
          checks += 3;
        }
      }
  }
  put(rings);
  put(instances);
  put(constructions);
  put(impossibilities);
  put(checks);
  answer(1, instances);
}

` + kernelMain(`    case 1: mode_word(); break;
    case 2: mode_control(); break;
    case 3: mode_control_obstruction(); break;
    case 4: mode_relation(); break;
    case 5: mode_relation_obstruction(); break;
    case 6: mode_root(); break;
    case 7: mode_no_root(); break;
    case 8: mode_subspace(); break;
    case 9: mode_exhaustive(); break;
    case 10: mode_family(); break;
    case 11: mode_omega(); break;
    case 12: mode_domain(); break;
    case ${MODE_CONSTRUCT}: mode_construct(); break;
    case ${MODE_RUN_WORD}: mode_run_word(); break;`);

// ── running the kernel ──────────────────────────────────────────────────────

export type Memory = 'particle' | 'map';

/** What left softspace over some runs (Highwayman). */
export interface EgressSummary {
  /** True when every run ended in a frame that verified. */
  readonly verified: boolean;
  readonly frames: number;
  readonly frameBytes: number;
  readonly payloadBytes: number;
  /** Bytes outside the frames and the payloads they bind. The standard requires 0. */
  readonly intermediateEgressBytes: number;
}

/** One softspace run of the kernel. It answered `requests` requests and wrote out one frame. */
export interface KernelRun {
  readonly requests: number;
  /** True when the run's frame verified and its payload holds one answer for each request. */
  readonly verified: boolean;
  readonly reason: string;
  readonly instructions: number;
  readonly peakHistoryBits: number;
  readonly rewindExact: boolean;
  readonly memory: string;
  readonly forwardMs: number;
  readonly rewindMs: number;
  readonly frameBytes: number;
  readonly payloadBytes: number;
  readonly intermediateEgressBytes: number;
}

/** The figures of some runs together. */
export interface RunFigures {
  readonly runs: number;
  readonly instructions: number;
  readonly peakHistoryBits: number;
  readonly rewindExact: boolean;
  readonly memory: string;
  readonly forwardMs: number;
  readonly egress: EgressSummary;
}

export function runFigures(runs: readonly KernelRun[]): RunFigures {
  let instructions = 0;
  let peakHistoryBits = 0;
  let rewindExact = true;
  let forwardMsSum = 0;
  let verified = true;
  let frames = 0;
  let frameBytes = 0;
  let payloadBytes = 0;
  let intermediateEgressBytes = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    instructions += r.instructions;
    if (r.peakHistoryBits > peakHistoryBits) peakHistoryBits = r.peakHistoryBits;
    if (!r.rewindExact) rewindExact = false;
    forwardMsSum += r.forwardMs;
    if (!r.verified) verified = false;
    if (r.frameBytes > 0) frames++;
    frameBytes += r.frameBytes;
    payloadBytes += r.payloadBytes;
    intermediateEgressBytes += r.intermediateEgressBytes;
  }
  return {
    runs: runs.length,
    instructions,
    peakHistoryBits,
    rewindExact,
    memory: runs[0]?.memory ?? '',
    forwardMs: Math.round(forwardMsSum),
    egress: {
      verified,
      frames,
      frameBytes,
      payloadBytes,
      intermediateEgressBytes,
    },
  };
}

/**
 * What a statement's softspace check reports. The run figures are those of the whole runs that
 * carried the check's requests; in a command, one run carries the requests of every check.
 */
export interface SoftspaceEvidence extends RunFigures {
  /** outside_domain: the check does not fit 32-bit words, so softspace claims nothing about it. */
  readonly verdict: 'accepted' | 'refused' | 'outside_domain';
  readonly reason: string;
  /** How many kernel requests the check made. */
  readonly requests: number;
  /** The runs that carried them. */
  readonly carriedBy: readonly KernelRun[];
  /** Set when the affine-composition pass decided the check (src/intentionPass.ts): its cases and elements. */
  readonly pass?: { readonly cases: number; readonly elements: number };
}

interface KernelOutput {
  /** The run that carried the request; null when the request was outside the 32-bit domain and was not sent. */
  readonly run: KernelRun | null;
  /** The verdict; negative when there is none (-2: outside the 32-bit domain; -100: the egress did not verify). */
  readonly q: number;
  /** The count. */
  readonly p: number;
  readonly words: readonly number[];
}

let kernelObjects: LinkObject[] | undefined;
const kernel = (): LinkObject[] => (kernelObjects ??= compileRv32SourcesCached([{ name: 'kernel.c', source: KERNEL_C }], { opt: 'O1' }));

/** Result words that one run can hold: the egress keeps a payload of 16 KiB. */
const PAYLOAD_WORDS = 3800;

/**
 * The requests of a command, answered together: every request asked before a flush goes into one
 * softspace run, with one frame. A check asks, and gets its answer when the run has ended.
 */
export class KernelBatch {
  /** The runs so far, in order. */
  readonly runs: KernelRun[] = [];
  private queue: { request: bigint[]; maxWords: number; resolve: (o: KernelOutput) => void; reject: (e: unknown) => void }[] = [];
  private lastSent: bigint[] | undefined;

  readonly memory: Memory;
  /** The law of the runs, when one is named; otherwise the run path chooses. */
  readonly law: 'native' | 'word' | undefined;

  constructor(memory: Memory = 'particle', law?: 'native' | 'word') {
    this.memory = memory;
    this.law = law;
  }

  /** Ask one request. `maxWords` is the most result words its answer can have. */
  ask(request: readonly (bigint | number)[], maxWords = 8): Promise<KernelOutput> {
    return new Promise((resolve, reject) => this.queue.push({ request: request.map((v) => BigInt(v)), maxWords, resolve, reject }));
  }
  get pending(): number {
    return this.queue.length;
  }

  /** Run the kernel once for everything asked so far (more than once only when the answers would not fit one payload). */
  async flush(): Promise<void> {
    const queue = this.queue.splice(0);
    let group: typeof queue = [];
    let words = 0;
    for (const item of queue) {
      if (group.length > 0 && words + item.maxWords + 3 > PAYLOAD_WORDS) {
        await this.run(group);
        group = [];
        words = 0;
      }
      group.push(item);
      words += item.maxWords + 3;
    }
    if (group.length > 0) await this.run(group);
  }

  private async run(group: { request: bigint[]; resolve: (o: KernelOutput) => void; reject: (e: unknown) => void }[]): Promise<void> {
    let r: RequestRun;
    try {
      r = await runRequests(kernel(), group.map((g) => g.request), { memory: this.memory, maxSteps: 400_000_000, law: this.law });
    } catch (e) {
      for (const g of group) g.reject(e);
      return;
    }
    const run = r.run && r.egress ? recordOf(r, r.answers.filter((a) => a.sent).length) : null;
    if (run) this.runs.push(run);
    group.forEach((g, i) => {
      const a = r.answers[i];
      if (a.sent) this.lastSent = g.request;
      g.resolve({ run: a.sent ? run : null, q: a.q, p: a.p, words: a.words });
    });
  }

  /**
   * Flush until `work` settles: each flush is one run for everything the checks have asked by then.
   * `also` are other batches of the same command (the affine-composition pass), flushed in the same way.
   */
  async drive<T>(work: Promise<T>, also: readonly { readonly pending: number; flush(): Promise<void> }[] = []): Promise<T> {
    let settled = false;
    const mark = () => { settled = true; };
    work.then(mark, mark);
    let idle = 0;
    while (!settled) {
      await new Promise((resolve) => setImmediate(resolve));
      if (settled) break;
      const waiting = also.filter((b) => b.pending > 0);
      if (this.queue.length > 0 || waiting.length > 0) {
        idle = 0;
        // the other batches first: a check that waits for the pass may ask this kernel next, and one run then carries it too
        if (waiting.length > 0) for (const b of waiting) await b.flush();
        else await this.flush();
      } else if (++idle > 100_000) throw new Error('a softspace check waits for an answer that no request asked for');
    }
    return work;
  }

  /**
   * negative_control for the egress: the last request runs once more, alone, and one bit of the
   * verdict word it wrote is flipped before the host opens the bytes. The frame no longer binds
   * the payload, so the host must read no verdict. Undefined when no request was sent.
   */
  async egressControl(): Promise<{ altered: string; verdict: 'refused' | 'accepted'; reason: string; instructions: number; rewindExact: boolean } | undefined> {
    if (!this.lastSent) return undefined;
    const r = await runRequests(kernel(), [this.lastSent], {
      memory: this.memory,
      law: this.law,
      maxSteps: 400_000_000,
      // the verdict is the second byte from the end of the payload (one byte, for a small verdict), and the payload ends where the 88-byte frame starts
      alterEgress: (raw) => { if (raw.length >= 90) raw[raw.length - 90] ^= 1; return raw; },
    });
    if (!r.run) return undefined;
    return {
      altered: 'one bit of the verdict word flipped after the run, before the host opened the bytes',
      verdict: r.verified ? 'accepted' : 'refused',
      reason: r.verified ? 'the altered bytes opened' : `the egress did not verify: ${r.reason}`,
      instructions: r.run.ledger.instructions,
      rewindExact: r.run.ledger.rewind.exact,
    };
  }
}

function recordOf(r: RequestRun, requests: number): KernelRun {
  const l = r.run!.ledger;
  const e = r.egress!;
  return {
    requests, verified: r.verified, reason: r.reason,
    instructions: l.instructions, peakHistoryBits: l.peakHistoryBits, rewindExact: l.rewind.exact, memory: l.memory,
    forwardMs: l.forwardMs, rewindMs: l.rewind.ms,
    frameBytes: e.frameBytes, payloadBytes: e.payloadBytes, intermediateEgressBytes: e.intermediateEgressBytes,
  };
}

/** Where a check runs: in the batch of a command, or alone on the named memory (one run for the check). */
export type Where = Memory | KernelBatch;

function inBatch<T>(where: Where, body: (b: KernelBatch) => Promise<T>): Promise<T> {
  if (where instanceof KernelBatch) return body(where);
  const b = new KernelBatch(where);
  return b.drive(body(b));
}

const REFUSAL_REASON: Readonly<Record<number, string>> = {
  3: 'the kernel found the request not well formed',
  4: 'the kernel found the request shorter than its form',
  5: 'the kernel found a case that contradicts the claim',
};

function evidence(outputs: readonly KernelOutput[], accepted: boolean, reason: string): SoftspaceEvidence {
  const carriedBy: KernelRun[] = [];
  let unverified: KernelRun | undefined;
  let outside: KernelOutput | undefined;
  let refusal: KernelOutput | undefined;
  for (let i = 0; i < outputs.length; i++) {
    const o = outputs[i];
    if (o.run) {
      let seen = false;
      for (let j = 0; j < carriedBy.length; j++) {
        if (carriedBy[j] === o.run) { seen = true; break; }
      }
      if (!seen) {
        carriedBy.push(o.run);
        if (!unverified && !o.run.verified) unverified = o.run;
      }
    }
    if (!outside && o.q === -2) outside = o;
    if (!refusal && o.q < 0 && o.q !== -2) refusal = o;
  }
  return {
    verdict: unverified || refusal ? 'refused' : outside ? 'outside_domain' : accepted ? 'accepted' : 'refused',
    reason: unverified
      ? `state_mismatch: the egress did not verify: ${unverified.reason}`
      : refusal
        ? (REFUSAL_REASON[-refusal.q] ?? `the kernel gave no verdict, with reason ${-refusal.q}`)
        : outside
          ? `${outside.run ? OUTSIDE_DOMAIN_RUN : OUTSIDE_DOMAIN_REQUEST}; no verdict is claimed`
          : reason,
    requests: outputs.length,
    carriedBy,
    ...runFigures(carriedBy),
  };
}

const yes = (o: KernelOutput): boolean => o.q === 1;
const rational = (q: Q): bigint[] => [q.n, q.d];

/** A predicate as the kernel reads it: a mask of fixed coordinates and their values. `at` picks the matching value of a finite set. */
function predicateWords(p: StatePredicate, at: K): bigint[] {
  if (p.kind === 'equals') return fixedWords(arsCoordinates(p.value));
  if (p.kind === 'any_of') return fixedWords(arsCoordinates(p.values.find((v) => v.eq(at)) ?? p.values[0]));
  return fixedWords(p.fixed);
}
const FIXED_SCRATCH: Q[] = [Q.ZERO, Q.ZERO, Q.ZERO, Q.ZERO, Q.ZERO, Q.ZERO, Q.ZERO, Q.ZERO];
/** A mask of the coordinates that are fixed, then their values as an element (a fixed zero costs nothing more). */
function fixedWords(fixed: readonly (Q | null)[]): bigint[] {
  let mask = 0;
  for (let i = 0; i < fixed.length; i++) {
    const f = fixed[i];
    if (f !== null) {
      mask |= 1 << i;
      FIXED_SCRATCH[i] = f;
    } else {
      FIXED_SCRATCH[i] = Q.ZERO;
    }
  }
  const sp = sparse(fixed.length === 8 ? FIXED_SCRATCH : fixed.map((f) => f ?? Q.ZERO));
  const out = new Array<bigint>(sp.length + 1);
  out[0] = BigInt(mask);
  for (let i = 0; i < sp.length; i++) out[i + 1] = sp[i];
  return out;
}

const GENERATOR_BIT: Readonly<Record<Generator, number>> = {
  sqrt2: 1 << GENERATOR_ORDER.indexOf('sqrt2'),
  sqrt3: 1 << GENERATOR_ORDER.indexOf('sqrt3'),
  phi: 1 << GENERATOR_ORDER.indexOf('phi'),
  '4/3': 1 << GENERATOR_ORDER.indexOf('4/3'),
  '3/2': 1 << GENERATOR_ORDER.indexOf('3/2'),
};
function generatorMask(gens: readonly Generator[]): number {
  let m = 0;
  for (let i = 0; i < gens.length; i++) m |= GENERATOR_BIT[gens[i]] ?? 0;
  return m;
}

/** Mode 1: run the word from x₀ in softspace; the kernel decides all of ℑ = (P, Q, 𝒜, B) and the return through the inverse word. */
export function checkRealizationInSoftspace(intention: Intention, x0: K, program: readonly Instruction[], where: Where = 'particle'): Promise<SoftspaceEvidence & { returnedToStart: boolean }> {
  return inBatch(where, async (b) => {
    const end = executeExact(program, x0);
    const gens = intention.generators ?? ALL_GENERATORS;
    const o = await b.ask([1n, ...element(x0), ...wordWords(program), ...predicateWords(intention.P, x0), ...predicateWords(intention.Q, end), BigInt(generatorMask(gens)), BigInt(Math.min(intention.budget, 2 ** 31 - 1))], 0);
    const bits = o.q < 0 ? 0 : o.q;
    const [i, bu, p, q, r] = [1, 2, 4, 8, 16].map((bit) => (bits & bit) !== 0);
    const reason = !i ? 'the word uses an instruction outside 𝒜' : !bu ? 'the word is longer than the budget' : !p ? 'P(x₀) does not hold' : !q ? 'Q(p(x₀)) does not hold' : !r ? 'the inverse word does not return the start'
      : 'the word is in 𝒜 and within the budget, P(x₀) and Q(p(x₀)) hold, and the inverse word returns the start';
    return { ...evidence([o], i && bu && p && q && r, reason), returnedToStart: r };
  });
}

/**
 * Ars §65 inside softspace (mode 13): the kernel constructs a word from `initial` to `target`
 * itself, runs it and runs its inverse.
 */
export function constructInSoftspace(initial: K, target: K, where: Where = 'particle'): Promise<{ softspace: SoftspaceEvidence; program?: Instruction[]; final?: K; returned?: K }> {
  return inBatch(where, async (b) => {
    const o = await b.ask([BigInt(MODE_CONSTRUCT), ...element(initial), ...element(target)], 3 * 32 + 32);
    const report = o.q === 1 ? readWordReport(o.words, o.p) : null;
    const ok = report !== null && report.final.eq(target) && report.returned.eq(initial);
    return { softspace: evidence([o], ok, ok ? 'softspace constructed the word, reached the target with it and returned with its inverse' : 'the constructed word does not reach the target and return'), ...(report ?? {}) };
  });
}

const KERNEL_GENERATORS = (gens: readonly Generator[]) => gens.map((g) => BigInt(GENERATOR_ORDER.indexOf(g)));

/** Modes 8 and 9: the kernel checks an impossibility certificate of an intention. */
export function checkImpossibilityInSoftspace(intention: Intention, cert: ImpossibilityCertificate, where: Where = 'particle'): Promise<SoftspaceEvidence> {
  return inBatch(where, async (b) => {
    const gens = intention.generators ?? ALL_GENERATORS;
    const starts = startPieces(intention.P);
    const ends = endPieces(intention.Q);
    const endWords = (e: { rows: number[]; values: Q[] }): bigint[] => {
      const at = new Map(e.rows.map((r, i) => [r, e.values[i]]));
      return fixedWords(Array.from({ length: 8 }, (_, i) => at.get(i) ?? null));
    };
    const asked: Promise<KernelOutput>[] = [];
    if (cert.kind === 'invariant_subspace') {
      if (cert.subspaces.length !== starts.length) return evidence([], false, 'one subspace is required for each piece of P');
      const gmask = generatorMask(gens);
      for (let i = 0; i < starts.length; i++) {
        const members = [K.rational(1), starts[i].base, ...starts[i].dirs];
        for (const e of ends) {
          asked.push(b.ask([8n, BigInt(gmask), BigInt(cert.subspaces[i].length), ...cert.subspaces[i].flatMap(element), BigInt(members.length), ...members.flatMap(element), ...endWords(e)], 0));
        }
      }
      const outputs = await Promise.all(asked);
      const ok = outputs.every(yes);
      return evidence(outputs, ok, ok ? 'the subspace holds 1 and the start, is closed under the permitted dilations, and holds no state that satisfies Q' : 'the subspace certificate does not hold');
    }
    if (cert.budget !== intention.budget) return evidence([], false, 'the certificate is for another budget');
    for (const s of starts) {
      for (const e of ends) {
        asked.push(b.ask([9n, BigInt(cert.budget), BigInt(gens.length), ...KERNEL_GENERATORS(gens), ...element(s.base), BigInt(s.dirs.length), ...s.dirs.flatMap(element), ...endWords(e)], 0));
      }
    }
    const outputs = await Promise.all(asked);
    const examined = outputs.reduce((m, o) => Math.max(m, o.p), 0);
    const none = outputs.every(yes);
    const sameCount = examined === cert.shapesExamined;
    const reason = !none ? 'a word within the budget realizes the intention' : !sameCount ? `the kernel examined ${examined} shapes and the certificate says ${cert.shapesExamined}` : `all ${examined} word shapes of length ≤ ${cert.budget} examined; none has a rational solution`;
    return evidence(outputs, none && sameCount, reason);
  });
}

const systemWords = (A: readonly (readonly K[])[], B: readonly (readonly K[])[], x0: readonly K[], target: readonly K[], T: number): bigint[] => [
  BigInt(A.length), BigInt(B[0].length), BigInt(T), ...A.flat().flatMap(element), ...B.flat().flatMap(element), ...x0.flatMap(element), ...target.flatMap(element),
];

/** One request with a yes or no answer. */
function decide(where: Where, request: readonly (bigint | number)[], yesReason: string, noReason: string, holds: (o: KernelOutput) => boolean = yes): Promise<SoftspaceEvidence> {
  return inBatch(where, async (b) => {
    const o = await b.ask(request, 0);
    const ok = holds(o);
    return evidence([o], ok, ok ? yesReason : noReason);
  });
}

/** Mode 2: the kernel simulates the controls and compares the end with the target. */
export function checkControlInSoftspace(A: readonly (readonly K[])[], B: readonly (readonly K[])[], x0: readonly K[], target: readonly K[], controls: readonly (readonly K[])[], where: Where = 'particle'): Promise<SoftspaceEvidence> {
  return decide(where, [2n, ...systemWords(A, B, x0, target, controls.length), ...controls.flat().flatMap(element)], 'the controls drive the system to the target', 'the controls do not reach the target');
}

/** Mode 3: the kernel checks the left vector λ. */
export function checkControlObstructionInSoftspace(A: readonly (readonly K[])[], B: readonly (readonly K[])[], x0: readonly K[], target: readonly K[], T: number, lambda: readonly K[], where: Where = 'particle'): Promise<SoftspaceEvidence> {
  return decide(where, [3n, ...systemWords(A, B, x0, target, T), ...lambda.flatMap(element)], 'λ·𝒞_T = 0 and λ·(y* − A^T x₀) ≠ 0', 'λ is not an obstruction');
}

/** Mode 4: the kernel checks Σ m_i f_i = f*. */
export function checkRelationInSoftspace(freqs: readonly K[], target: K, m: readonly bigint[], where: Where = 'particle'): Promise<SoftspaceEvidence> {
  return decide(where, [4n, BigInt(freqs.length), ...freqs.flatMap((f, i) => [...element(f), m[i]]), ...element(target)], 'Σ m_i f_i equals the target frequency', 'Σ m_i f_i differs from the target frequency');
}

/** Mode 5: the kernel checks an integrality certificate. */
export function checkRelationObstructionInSoftspace(freqs: readonly K[], target: K, lambda: readonly Q[], where: Where = 'particle'): Promise<SoftspaceEvidence> {
  return decide(where, [5n, ...sparse(lambda), BigInt(freqs.length), ...freqs.flatMap(element), ...element(target)], 'λ·M is integral and λ·v* is not an integer', 'λ is not an integrality obstruction');
}

/** Mode 6: the kernel substitutes each root. */
export function checkRootsInSoftspace(a: Q, b: Q, c: Q, roots: readonly K[], where: Where = 'particle'): Promise<SoftspaceEvidence> {
  return decide(where, [6n, ...rational(a), ...rational(b), ...rational(c), BigInt(roots.length), ...roots.flatMap(element)], 'each root satisfies the equation', 'a proposed root does not satisfy the equation', (o) => yes(o) && o.p === roots.length);
}

/** Mode 7: the kernel computes the discriminant and checks why it has no square root in 𝕂. */
export function checkNoRootInSoftspace(a: Q, b: Q, c: Q, cert: { kind: 'negative_discriminant' } | { kind: 'square_class'; factor: Q; squarefree: bigint }, where: Where = 'particle'): Promise<SoftspaceEvidence> {
  const tail = cert.kind === 'negative_discriminant' ? [0n] : [1n, ...rational(cert.factor), cert.squarefree];
  const reason = cert.kind === 'negative_discriminant' ? 'the discriminant is negative, and 𝕂 is a real field' : 'the discriminant is factor²·s, and s has a prime other than 2, 3 and 5';
  return decide(where, [7n, ...rational(a), ...rational(b), ...rational(c), ...tail], reason, 'the certificate does not hold');
}

export interface Evolution {
  readonly modulus: number;
  /** The step polynomial's coefficients mod m, lowest degree first. */
  readonly step: readonly number[];
  readonly horizon: number;
}
const evolutionWords = (e: Evolution): number[] => [e.modulus, e.step.length - 1, ...e.step, e.horizon];

export type FamilyFinding =
  | { readonly outcome: 'verified_construction'; readonly evolution: AffineMap<number>; readonly construction: AffineMap<number>; readonly checked: number; readonly start?: number;
      /** every_target: the kernel ran the evolution from S(y) for every y. composition_law: the step is affine by its form, and the kernel checked A⁻¹·A = 1 and β + A⁻¹·B = 0 (Closure eq. 46). */
      readonly method: 'every_target' | 'composition_law' | 'every_start_in_one_pass' }
  | { readonly outcome: 'certified_impossibility'; readonly evolution: AffineMap<number>; readonly noStartFor: number }
  | { readonly outcome: 'unresolved_search'; readonly reason: string };

/** Mode 10: the kernel reads the evolution as affine, derives the construction and checks it. */
export function familyInSoftspace(e: Evolution, target: number | undefined, where: Where = 'particle'): Promise<{ finding: FamilyFinding; softspace: SoftspaceEvidence }> {
  return inBatch(where, async (b) => {
    const o = await b.ask([10, ...evolutionWords(e), target ?? -1], 7);
    const w = o.words;
    if (o.q === 3 && w.length === 1) {
      return { finding: { outcome: 'unresolved_search', reason: `the evolution is not affine (at x = ${w[0]}); no solver here covers it` }, softspace: evidence([o], true, 'the kernel ran the evolution on every state and found it is not affine') };
    }
    if (o.q === 2 && w.length === 3) {
      return { finding: { outcome: 'certified_impossibility', evolution: { A: w[0], B: w[1] }, noStartFor: w[2] }, softspace: evidence([o], true, e.step.length <= 2
        ? `A = ${w[0]} is not a unit modulo ${e.modulus}: the kernel checked that their common divisor divides both, so every end is ${w[1]} modulo it, and ${w[2]} is not`
        : `the kernel marked every reachable end; no start reaches ${w[2]}`) };
    }
    if (o.q === 1 && w.length === 7) {
      const [A, B, alpha, beta, law, checked, start] = w;
      const ok = (law === 1 || law === 2) && checked === e.modulus && o.p === checked;
      const method = law === 2 ? 'composition_law' as const : 'every_target' as const;
      const how = law === 2
        ? `the step is affine by its form; the kernel composed U^τ = A·x + B, derived S(y) = A⁻¹(y − B), and checked A⁻¹·A = 1 and β + A⁻¹·B = 0, which holds for all ${e.modulus} targets`
        : `the kernel derived S(y) = A⁻¹(y − B) and ran the evolution from S(y) for all ${e.modulus} targets`;
      return {
        finding: { outcome: 'verified_construction', evolution: { A, B }, construction: { A: alpha, B: beta }, checked, start: start < 0 ? undefined : start, method },
        softspace: evidence([o], ok, ok ? how : 'the construction failed its check'),
      };
    }
    return { finding: { outcome: 'unresolved_search', reason: 'the kernel gave no verdict' }, softspace: evidence([o], false, 'the kernel gave no verdict that the host can read') };
  });
}

/** Mode 11: Ω, found by running the evolution from every permitted start. */
export function omegaInSoftspace(e: Evolution, initial: readonly number[] | 'any', terminal: readonly number[] | 'any', where: Where = 'particle'): Promise<{ omega: number[]; softspace: SoftspaceEvidence }> {
  return inBatch(where, async (b) => {
    const set = (s: readonly number[] | 'any') => (s === 'any' ? [-1] : [s.length, ...s]);
    const o = await b.ask([11, ...evolutionWords(e), ...set(initial), ...set(terminal)], Math.ceil(e.modulus / 32));
    // the result words are a bit set of m bits
    const omega: number[] = [];
    for (let x = 0; x < e.modulus && o.words.length * 32 >= e.modulus; x++) if ((o.words[x >> 5] >>> (x & 31)) & 1) omega.push(x);
    const ok = yes(o) && o.words.length === Math.ceil(e.modulus / 32) && o.p === omega.length;
    return { omega, softspace: evidence([o], ok, ok ? `the kernel ran the evolution from every permitted start; ${omega.length} of them end in the terminal set` : 'the kernel gave no complete list') };
  });
}

/** Mode 12: the general affine compiler on every case up to the bound. */
export function affineDomainInSoftspace(maxModulus: number, where: Where = 'particle'): Promise<{ domain: AffineDomainCertificate; softspace: SoftspaceEvidence }> {
  return inBatch(where, async (b) => {
    const o = await b.ask([12, maxModulus], 5);
    const [rings = 0, instances = 0, constructions = 0, impossibilities = 0, checks = 0] = o.words;
    const accepted = yes(o) && o.words.length === 5 && o.p === instances;
    const domain: AffineDomainCertificate = { accepted, maxModulus, rings, instances, constructions, impossibilities, checks };
    return { domain, softspace: evidence([o], accepted, accepted ? `the general compiler holds on all ${instances} affine evolutions over ℤ/2 … ℤ/${maxModulus}, each decided by its identities (A a unit: A⁻¹·A = 1 and β + A⁻¹·B = 0; A not a unit: gcd(A, m) > 1 divides A and m)` : 'the general compiler failed on a case') };
  });
}

/** Join the evidence of several checks into one: accepted only when every part is. A run that carried several parts is counted once. */
export function joinEvidence(parts: readonly SoftspaceEvidence[], reason: string): SoftspaceEvidence {
  let refused: SoftspaceEvidence | undefined;
  let outside: SoftspaceEvidence | undefined;
  const carriedBy: KernelRun[] = [];
  let requests = 0;
  let passCases = 0;
  let passElements = 0;
  let hasPass = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!refused && p.verdict === 'refused') refused = p;
    if (!outside && p.verdict === 'outside_domain') outside = p;
    requests += p.requests;
    if (p.pass) {
      hasPass = true;
      passCases += p.pass.cases;
      passElements += p.pass.elements;
    }
    for (let j = 0; j < p.carriedBy.length; j++) {
      const r = p.carriedBy[j];
      let seen = false;
      for (let k = 0; k < carriedBy.length; k++) {
        if (carriedBy[k] === r) { seen = true; break; }
      }
      if (!seen) carriedBy.push(r);
    }
  }
  const failing = refused ?? outside;
  return {
    ...(hasPass ? { pass: { cases: passCases, elements: passElements } } : {}),
    verdict: failing ? failing.verdict : 'accepted',
    reason: failing ? failing.reason : reason,
    requests,
    carriedBy,
    ...runFigures(carriedBy),
  };
}

/**
 * Flat `Int32Array` request-tape encoder for intention-kernel batching (zero nested array spreads
 * on the 32-bit word tape; fails closed with `null` if any value falls outside signed 32-bit range).
 */
export function encodeIntentionRequestSlab(requests: readonly (readonly (bigint | number)[])[]): Int32Array | null {
  let totalWords = 1; // leading request count
  for (let i = 0; i < requests.length; i++) totalWords += requests[i].length;
  const slab = new Int32Array(totalWords);
  slab[0] = requests.length;
  let cursor = 1;
  for (let i = 0; i < requests.length; i++) {
    const req = requests[i];
    for (let j = 0; j < req.length; j++) {
      const v = typeof req[j] === 'bigint' ? Number(req[j]) : (req[j] as number);
      if (!Number.isInteger(v) || v < -2147483648 || v > 2147483647) return null;
      slab[cursor++] = v | 0;
    }
  }
  return slab;
}

export interface IntentionSlabIndexTarget<TNode = unknown> {
  readonly nodes: readonly TNode[];
  readonly slab?: {
    readonly slabId: number;
    readonly eligibleCount: number;
    readonly n6OrbitCount: number;
    readonly hasHilbertBalance: boolean;
    readonly wireBytes: Uint8Array;
    readonly sortedVocab: readonly string[];
    readonly vocabToId: ReadonlyMap<string, number>;
    readonly domainToId: ReadonlyMap<string, number>;
  };
}

export interface IntentionSlabBatchResult<TNode = unknown> {
  readonly backend: 'wasm' | 'js-fallback';
  readonly slabCopies: 0;
  readonly nRoof: number;
  readonly hypotheses: Array<{
    readonly header: CrystalSlabQueryHeaderOut;
    readonly hits: Array<{ node: TNode; score: number; viaTwin: boolean }>;
  }>;
}

let intentionSlabCore: SoftspaceCore | null = null;
let intentionSlabActiveId = -1;
const INTENTION_PREFIX_SCRATCH: number[] = [];
const INTENTION_SPEC_SCRATCH = new Float64Array(SS_CSLAB_H32_MODES);

function intentionFnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function fillIntentionQuerySpectrum(query: string, out: Float64Array): void {
  out.fill(0);
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  if (words.length === 0) {
    const h = intentionFnv1a32(query || 'intention');
    for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
      out[k] = Math.cos((((h >>> (k & 15)) & 0xff) * Math.PI * 2) / 256 + k * 0.37);
    }
  } else {
    for (let t = 0; t < words.length; t++) {
      const tok = words[t];
      const h1 = intentionFnv1a32(tok);
      const h2 = intentionFnv1a32(`ng:${tok}`);
      for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
        const bit = ((h1 >>> (k & 31)) ^ (h2 >>> ((k * 7) & 31))) & 1;
        const angle = (((h1 + Math.imul(k, 2654435761)) >>> 24) / 255) * Math.PI * 2;
        out[k] += (bit ? 1 : -1) * 0.65 + Math.cos(angle) * 0.35;
      }
    }
  }
  for (let len = 1; len < SS_CSLAB_H32_MODES; len <<= 1) {
    for (let i = 0; i < SS_CSLAB_H32_MODES; i += len << 1) {
      for (let j = 0; j < len; j++) {
        const u = out[i + j];
        const v = out[i + j + len];
        out[i + j] = u + v;
        out[i + j + len] = u - v;
      }
    }
  }
  let norm = 0;
  for (let k = 0; k < SS_CSLAB_H32_MODES; k++) norm += out[k] * out[k];
  const inv = norm > 1e-12 ? 1 / Math.sqrt(norm) : 1 / Math.sqrt(SS_CSLAB_H32_MODES);
  for (let k = 0; k < SS_CSLAB_H32_MODES; k++) out[k] = Number((out[k] * inv).toFixed(5));
}

/**
 * Evaluates parallel intention-operator hypotheses against the L1d/L2 linear-memory crystal slab
 * (`N3a` 0 B trit triage -> `N6` canonical symmetry quotienting -> `N2` zero-copy shared-slab
 * batch scoring below `N_roof`, zero `crystalCore` circular import).
 */
export function rankIntentionHypothesesSlab<TNode>(
  index: IntentionSlabIndexTarget<TNode>,
  queries: readonly string[],
  options: {
    readonly preferredLang?: 'c11' | 'typescript' | 'python' | null;
    readonly execVerifiedOnly?: boolean;
    readonly topK?: number;
    readonly verifyN6?: boolean;
  } = {},
): IntentionSlabBatchResult<TNode> {
  const slab = index.slab;
  const hCount = Math.min(queries.length, SS_CSLAB_N_ROOF);
  if (!slab || hCount === 0) {
    return { backend: 'js-fallback', slabCopies: 0, nRoof: SS_CSLAB_N_ROOF, hypotheses: [] };
  }
  if (!intentionSlabCore) {
    intentionSlabCore = loadSoftspaceCoreWasmSync();
    intentionSlabActiveId = -1;
  }
  const core = intentionSlabCore;
  if (intentionSlabActiveId !== slab.slabId) {
    if (!core.crystalSlabInit(slab.wireBytes, 0)) {
      return { backend: core.backend, slabCopies: 0, nRoof: SS_CSLAB_N_ROOF, hypotheses: [] };
    }
    intentionSlabActiveId = slab.slabId;
  }

  const ioDV = new DataView(core.ioView.buffer, core.ioView.byteOffset, core.ioView.byteLength);
  const auxDV = new DataView(core.auxView.buffer, core.auxView.byteOffset, core.auxView.byteLength);
  const langCode =
    options.preferredLang === 'c11'
      ? SS_CSLAB_LANG_C11
      : options.preferredLang === 'typescript'
        ? SS_CSLAB_LANG_TS
        : options.preferredLang === 'python'
          ? SS_CSLAB_LANG_PY
          : SS_CSLAB_LANG_ANY;
  const minTrit = options.execVerifiedOnly ? 2 : 1;
  const qFlags =
    (slab.hasHilbertBalance ? SS_CSLAB_QFLAG_COMPUTE_HILBERT : 0) |
    (options.verifyN6 ? SS_CSLAB_QFLAG_N6_VERIFY : 0);

  const tblBytes = ((hCount + 1) * 4 + 7) & ~7;
  let cursor = tblBytes;
  const { sortedVocab, vocabToId } = slab;
  const vLen = sortedVocab.length;

  for (let h = 0; h < hCount; h++) {
    ioDV.setUint32(h * 4, cursor, true);
    const q = queries[h];
    fillIntentionQuerySpectrum(q, INTENTION_SPEC_SCRATCH);
    for (let k = 0; k < SS_CSLAB_H32_MODES; k++) {
      ioDV.setFloat64(cursor + k * 8, INTENTION_SPEC_SCRATCH[k], true);
    }
    const rawToks = q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter((w) => w.length >= 2);
    const uniq: string[] = [];
    for (let i = 0; i < rawToks.length && uniq.length < SS_CSLAB_MAX_QUERY_GROUPS; i++) {
      if (!uniq.includes(rawToks[i])) uniq.push(rawToks[i]);
    }
    const payBase = cursor + SS_CSLAB_QUERY_HDR_BYTES;
    let u16Pos = 0;
    for (let g = 0; g < uniq.length; g++) {
      const qt = uniq[g];
      const exactId = vocabToId.get(qt);
      INTENTION_PREFIX_SCRATCH.length = 0;
      if (qt.length >= 4) {
        let lo = 0, hi = vLen;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (sortedVocab[mid] < qt) lo = mid + 1; else hi = mid; }
        for (let k = lo; k < vLen && sortedVocab[k].startsWith(qt); k++) {
          if (sortedVocab[k].length > qt.length) INTENTION_PREFIX_SCRATCH.push(k);
        }
        for (let L = 2; L < qt.length; L++) {
          const pid = vocabToId.get(qt.slice(0, L));
          if (pid !== undefined) INTENTION_PREFIX_SCRATCH.push(pid);
        }
      }
      ioDV.setUint16(payBase + (u16Pos + 0) * 2, exactId !== undefined ? exactId : 0xffff, true);
      ioDV.setUint16(payBase + (u16Pos + 1) * 2, INTENTION_PREFIX_SCRATCH.length, true);
      ioDV.setUint16(payBase + (u16Pos + 2) * 2, 0, true);
      u16Pos += 3;
      for (let k = 0; k < INTENTION_PREFIX_SCRATCH.length; k++) {
        ioDV.setUint16(payBase + (u16Pos++) * 2, INTENTION_PREFIX_SCRATCH[k], true);
      }
    }
    ioDV.setUint32(cursor + 256, 0, true);
    ioDV.setInt32(cursor + 260, langCode, true);
    ioDV.setUint32(cursor + 264, 0xffffffff, true);
    ioDV.setUint32(cursor + 268, 0xffffffff, true);
    ioDV.setUint32(cursor + 272, minTrit, true);
    ioDV.setUint32(cursor + 276, uniq.length, true);
    ioDV.setUint32(cursor + 280, u16Pos, true);
    ioDV.setUint32(cursor + 284, qFlags >>> 0, true);
    cursor += (SS_CSLAB_QUERY_HDR_BYTES + u16Pos * 2 + 7) & ~7;
  }
  ioDV.setUint32(hCount * 4, cursor, true);

  const topK = options.topK ?? 5;
  const done = core.crystalSlabQueryBatchInPlace(cursor, hCount, topK, 0);
  const stride = auxDV.getUint32(24, true);
  const hypotheses: IntentionSlabBatchResult<TNode>['hypotheses'] = new Array(done);
  for (let h = 0; h < done; h++) {
    const hBase = SS_CSLAB_BATCH_HDR_BYTES + h * stride;
    const header = core.readCrystalSlabResultHeader(hBase);
    const hits: Array<{ node: TNode; score: number; viaTwin: boolean }> = new Array(header.resultCount);
    for (let k = 0; k < header.resultCount; k++) {
      const off = hBase + SS_CSLAB_RESULT_HDR_BYTES + k * 16;
      const score = auxDV.getFloat64(off, true);
      const opIdx = auxDV.getUint32(off + 8, true);
      const hflags = auxDV.getUint32(off + 12, true);
      hits[k] = { node: index.nodes[opIdx], score, viaTwin: (hflags & SS_CSLAB_HIT_VIA_TWIN) !== 0 };
    }
    hypotheses[h] = { header, hits };
  }
  return { backend: core.backend, slabCopies: 0, nRoof: SS_CSLAB_N_ROOF, hypotheses };
}
