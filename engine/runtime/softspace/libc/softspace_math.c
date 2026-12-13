// Authored by: @greebledmind
/*
 * softspace_math.c: sqrt, sin, cos, log2 and log10 for double, in integer code (RV32IM has no
 * floating-point unit), for programs run under the softspace word law.
 *
 * sqrt is correctly rounded (an integer digit-by-digit square root of the significand, rounded
 * once). sin, cos, log2 and log10 compute in X, a number with a 64-bit significand, and round
 * once to double at the end. The design bound is 0.5 + 2^-8 units in the last place; the tests
 * (tests/softspace-math.test.ts) measure the error against an exact BigInt reference.
 * sin and cos reduce any argument, up to the largest double, by 2/pi to 1280 bits
 * (Payne-Hanek), so arguments near multiples of pi/2 keep their accuracy.
 * The constants below were computed with BigInt arithmetic at 1600 bits.
 * Every function is weak, so a program's own definition wins.
 */
#include <stdint.h>

#define W __attribute__((weak))
typedef uint64_t u64;
typedef uint32_t u32;

static inline u64 bits_of(double x) { union { double d; u64 u; } v = {.d = x}; return v.u; }
static inline double double_of(u64 u) { union { double d; u64 u; } v = {.u = u}; return v.d; }
static inline int clz64(u64 a) { int n = 0; if (!a) return 64; while (!(a & 0x8000000000000000ull)) { a <<= 1; n++; } return n; }

#define D_NAN 0x7ff8000000000000ull
#define D_INF 0x7ff0000000000000ull

/* X: (-1)^s * m * 2^(e - 63), with m's top bit set, or m = 0 for zero */
typedef struct { int s; int e; u64 m; } X;

static void mul64(u64 a, u64 b, u64 *hi, u64 *lo) {
  u64 a0 = (u32)a, a1 = a >> 32, b0 = (u32)b, b1 = b >> 32;
  u64 p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
  u64 mid = (p00 >> 32) + (u32)p01 + (u32)p10;
  *hi = p11 + (p01 >> 32) + (p10 >> 32) + (mid >> 32);
  *lo = (mid << 32) | (u32)p00;
}
static X xmul(X a, X b) {
  X r = {a.s ^ b.s, 0, 0};
  if (!a.m || !b.m) return r;
  u64 hi, lo;
  mul64(a.m, b.m, &hi, &lo);
  if (hi >> 63) { r.m = hi; r.e = a.e + b.e + 1; }
  else { r.m = (hi << 1) | (lo >> 63); r.e = a.e + b.e; }
  return r;
}
/* a + b with a 128-bit intermediate, truncated once */
static X xadd(X a, X b) {
  if (!a.m) return b;
  if (!b.m) return a;
  if (a.e < b.e || (a.e == b.e && a.m < b.m)) { X t = a; a = b; b = t; } /* |a| >= |b| */
  int d = a.e - b.e;
  u64 bh, bl; /* b's significand, aligned to a's, in 128 bits */
  if (d == 0) { bh = b.m; bl = 0; }
  else if (d < 64) { bh = b.m >> d; bl = b.m << (64 - d); }
  else if (d < 128) { bh = 0; bl = b.m >> (d - 64); }
  else { bh = 0; bl = 0; }
  X r = {a.s, a.e, 0};
  u64 h, l;
  if (a.s == b.s) {
    l = bl; h = a.m + bh;
    int carry = h < a.m;
    if (carry) { l = (l >> 1) | (h << 63); h = (h >> 1) | 0x8000000000000000ull; r.e++; }
  } else {
    l = 0 - bl; h = a.m - bh - (bl != 0);
    if (!h && !l) return (X){0, 0, 0};
    int z = h ? clz64(h) : 64 + clz64(l);
    if (z >= 64) { h = l << (z - 64); l = 0; }
    else if (z) { h = (h << z) | (l >> (64 - z)); l <<= z; }
    r.e -= z;
  }
  r.m = h;
  return r;
}
static X xneg(X a) { a.s ^= 1; return a; }
static X x_from_int(long v) {
  X r = {v < 0, 0, 0};
  u64 m = v < 0 ? (u64)(-(long long)v) : (u64)v;
  if (!m) return r;
  int z = clz64(m);
  r.m = m << z;
  r.e = 63 - z;
  return r;
}
/* x (finite, nonzero) as X, exactly */
static X x_from_double(u64 u) {
  X r = {(int)(u >> 63), 0, 0};
  int e = (int)((u >> 52) & 0x7ff);
  u64 m = u & 0x000fffffffffffffull;
  if (e) m |= 0x0010000000000000ull; else e = 1;
  int z = clz64(m);
  r.m = m << z;
  r.e = e - 1075 + 63 - z;
  return r;
}
/* round X to double once (ties to even on the 64-bit value) */
static u64 d_pack_round(int sign, int exp, u64 sig);
static double x_to_double(X a) {
  if (!a.m) return double_of((u64)a.s << 63);
  return double_of(d_pack_round(a.s, a.e + 1022, (a.m >> 1) | (a.m & 1)));
}
/* sig: leading bit at 62, ten round bits; exp: one less than the biased exponent */
static u64 d_pack_round(int sign, int exp, u64 sig) {
  if (exp < 0) {
    int d = -exp;
    sig = d < 63 ? (sig >> d) | ((sig << ((-d) & 63)) != 0) : (sig != 0);
    exp = 0;
  } else if (exp >= 0x7fe) {
    return ((u64)sign << 63) | D_INF;
  }
  int round_bits = (int)(sig & 0x3ff);
  sig = (sig + 0x200) >> 10;
  if (round_bits == 0x200) sig &= ~(u64)1;
  if (!sig) exp = 0;
  return ((u64)sign << 63) + ((u64)exp << 52) + sig;
}

static const uint32_t TWO_OVER_PI[40] = {0xa2f9836e, 0x4e441529, 0xfc2757d1, 0xf534ddc0, 0xdb629599, 0x3c439041, 0xfe5163ab, 0xdebbc561, 0xb7246e3a, 0x424dd2e0, 0x06492eea, 0x09d1921c, 0xfe1deb1c, 0xb129a73e, 0xe88235f5, 0x2ebb4484, 0xe99c7026, 0xb45f7e41, 0x3991d639, 0x835339f4, 0x9c845f8b, 0xbdf9283b, 0x1ff897ff, 0xde05980f, 0xef2f118b, 0x5a0a6d1f, 0x6d367ecf, 0x27cb09b7, 0x4f463f66, 0x9e5fea2d, 0x7527bac7, 0xebe5f17b, 0x3d0739f7, 0x8a5292ea, 0x6bfb5fb1, 0x1f8d5d08, 0x56033046, 0xfc7b6bab, 0xf0cfbc20, 0x9af4361d};
static const X PI_2 = {0, 0, 0xc90fdaa22168c235ull} /* pi/2 */;
static const X LOG2_E = {0, 0, 0xb8aa3b295c17f0bcull} /* log2(e) */;
static const X LOG10_2 = {0, -2, 0x9a209a84fbcff799ull} /* log10(2) */;
static const X LOG10_E = {0, -2, 0xde5bd8a937287195ull} /* log10(e) */;
static const X ATANH_C[14] = {
  {0, 0, 0x8000000000000000ull} /* 1/1 */,
  {0, -2, 0xaaaaaaaaaaaaaaabull} /* 1/3 */,
  {0, -3, 0xcccccccccccccccdull} /* 1/5 */,
  {0, -3, 0x9249249249249249ull} /* 1/7 */,
  {0, -4, 0xe38e38e38e38e38eull} /* 1/9 */,
  {0, -4, 0xba2e8ba2e8ba2e8cull} /* 1/11 */,
  {0, -4, 0x9d89d89d89d89d8aull} /* 1/13 */,
  {0, -4, 0x8888888888888889ull} /* 1/15 */,
  {0, -5, 0xf0f0f0f0f0f0f0f1ull} /* 1/17 */,
  {0, -5, 0xd79435e50d79435eull} /* 1/19 */,
  {0, -5, 0xc30c30c30c30c30cull} /* 1/21 */,
  {0, -5, 0xb21642c8590b2164ull} /* 1/23 */,
  {0, -5, 0xa3d70a3d70a3d70aull} /* 1/25 */,
  {0, -5, 0x97b425ed097b425full} /* 1/27 */};
static const X SIN_C[11] = {
  {0, 0, 0x8000000000000000ull} /* 1/1! */,
  {1, -3, 0xaaaaaaaaaaaaaaabull} /* 1/3! */,
  {0, -7, 0x8888888888888889ull} /* 1/5! */,
  {1, -13, 0xd00d00d00d00d00dull} /* 1/7! */,
  {0, -19, 0xb8ef1d2ab6399c7dull} /* 1/9! */,
  {1, -26, 0xd7322b3faa271c7full} /* 1/11! */,
  {0, -33, 0xb092309d43684be5ull} /* 1/13! */,
  {1, -41, 0xd73f9f399dc0f88full} /* 1/15! */,
  {0, -49, 0xca963b81856a5359ull} /* 1/17! */,
  {1, -57, 0x97a4da340a0ab926ull} /* 1/19! */,
  {0, -66, 0xb8dc77b6e7ab8c5full} /* 1/21! */};
static const X COS_C[12] = {
  {0, 0, 0x8000000000000000ull} /* 1/0! */,
  {1, -1, 0x8000000000000000ull} /* 1/2! */,
  {0, -5, 0xaaaaaaaaaaaaaaabull} /* 1/4! */,
  {1, -10, 0xb60b60b60b60b60bull} /* 1/6! */,
  {0, -16, 0xd00d00d00d00d00dull} /* 1/8! */,
  {1, -22, 0x93f27dbbc4fae397ull} /* 1/10! */,
  {0, -29, 0x8f76c77fc6c4bdaaull} /* 1/12! */,
  {1, -37, 0xc9cba54603e4e906ull} /* 1/14! */,
  {0, -45, 0xd73f9f399dc0f88full} /* 1/16! */,
  {1, -53, 0xb413c31dcbecbbdeull} /* 1/18! */,
  {0, -62, 0xf2a15d201011283dull} /* 1/20! */,
  {1, -70, 0x8671cb6dbfc294a3ull} /* 1/22! */};

/* ── sqrt: correctly rounded ───────────────────────────────────────────── */
W double sqrt(double x) {
  u64 u = bits_of(x);
  int e = (int)((u >> 52) & 0x7ff);
  if ((u << 1) == 0) return x;                    /* ±0 */
  if (e == 0x7ff) return (u & 0x000fffffffffffffull) || (u >> 63) ? double_of(D_NAN) : x;
  if (u >> 63) return double_of(D_NAN);           /* negative */
  u64 m = u & 0x000fffffffffffffull;
  int E;
  if (e) { m |= 0x0010000000000000ull; E = e - 1075; }
  else { int z = clz64(m) - 11; m <<= z; E = -1074 - z; }
  if (E & 1) { m <<= 1; E -= 1; }                 /* m in [2^52, 2^54), E even */
  /* q = floor(sqrt(m * 2^54)): 54 bits, one per step */
  u64 r = 0, q = 0;
  for (int j = 0; j < 54; j++) {
    int b = 53 - 2 * j;
    u64 pair = b >= 1 ? (m >> (b - 1)) & 3 : 0;
    r = (r << 2) | pair;
    u64 t = (q << 2) | 1;
    if (r >= t) { r -= t; q = (q << 1) | 1; } else q <<= 1;
  }
  /* sqrt(x) = q * 2^((E - 54) / 2), q in [2^53, 2^54): round off one bit, sticky = r != 0 */
  u64 sig = q >> 1;
  int half = (int)(q & 1);
  if (half && (r || (sig & 1))) sig++;
  int bexp = (E - 54) / 2 + 1 + 52 + 1023;
  return double_of(((u64)(bexp - 1) << 52) + sig);
}

/* ── logarithms ─────────────────────────────────────────────────────────── */
/* ln(x) = E*ln2 + ln f, f in [sqrt(1/2), sqrt(2)); returns E and ln f as X. x > 0 finite. */
static X ln_reduced(u64 u, int *E_out) {
  int e = (int)((u >> 52) & 0x7ff);
  u64 m = u & 0x000fffffffffffffull;
  int E;
  if (e) { m |= 0x0010000000000000ull; E = e - 1023; }
  else { int z = clz64(m) - 11; m <<= z; E = -1022 - z; }
  /* f = m / 2^k */
  int k = 52;
  if (m > 0x16a09e667f3bccull) { k = 53; E += 1; }
  *E_out = E;
  u64 one = (u64)1 << k;
  if (m == one) return (X){0, 0, 0};
  /* s = (m - 2^k) / (m + 2^k), by long division to 64 bits */
  int neg = m < one;
  u64 num = neg ? one - m : m - one, den = m + one;
  int zn = clz64(num), zd = clz64(den);
  num <<= zn - 2; den <<= zd - 2;   /* both with the top bit at 61 */
  int ex = zd - zn;                  /* s = (num / den) * 2^ex */
  if (num < den) { num <<= 1; ex--; }
  u64 qv = 0;
  for (int i = 63; i >= 0; i--) {
    if (num >= den) { num -= den; qv |= (u64)1 << i; }
    num <<= 1;
  }
  X s = {neg, ex, qv};               /* qv in [2^63, 2^64): value qv * 2^(ex - 63) */
  X z = xmul(s, s);
  X p = ATANH_C[13];
  for (int i = 12; i >= 0; i--) p = xadd(xmul(p, z), ATANH_C[i]);
  X lnf = xmul(s, p);
  lnf.e += 1;                        /* 2 * atanh(s) */
  return lnf;
}
static int log_special(u64 u, double *out) {
  if ((u << 1) == 0) { *out = double_of(0xfff0000000000000ull); return 1; }   /* ±0 → -inf */
  if (((u >> 52) & 0x7ff) == 0x7ff) { *out = (u & 0x000fffffffffffffull) || (u >> 63) ? double_of(D_NAN) : double_of(D_INF); return 1; }
  if (u >> 63) { *out = double_of(D_NAN); return 1; }
  if (u == 0x3ff0000000000000ull) { *out = 0.0; return 1; }
  return 0;
}
W double log2(double x) {
  u64 u = bits_of(x);
  double r;
  if (log_special(u, &r)) return r;
  int E;
  X lnf = ln_reduced(u, &E);
  return x_to_double(xadd(x_from_int(E), xmul(lnf, LOG2_E)));
}
W double log10(double x) {
  u64 u = bits_of(x);
  double r;
  if (log_special(u, &r)) return r;
  int E;
  X lnf = ln_reduced(u, &E);
  return x_to_double(xadd(xmul(x_from_int(E), LOG10_2), xmul(lnf, LOG10_E)));
}

/* ── sin and cos ────────────────────────────────────────────────────────── */
/* bits b_j .. b_{j+31} of 2/pi (b_1 is the first bit after the point; b_j = 0 for j <= 0) */
static u32 two_over_pi_word(int j) {
  int idx = j - 1;
  if (idx <= -32) return 0;
  if (idx < 0) return TWO_OVER_PI[0] >> (-idx);
  int w = idx / 32, b = idx % 32;
  u32 hi = w < 40 ? TWO_OVER_PI[w] : 0, lo = w + 1 < 40 ? TWO_OVER_PI[w + 1] : 0;
  return b ? (hi << b) | (lo >> (32 - b)) : hi;
}
/* |x| (u without its sign, |x| >= pi/4, finite) = (q + r / (pi/2)) * pi/2 with |r| <= pi/4; returns q mod 4 */
static int reduce(u64 u, X *r) {
  int e = (int)((u >> 52) & 0x7ff);
  u64 M = (u & 0x000fffffffffffffull) | 0x0010000000000000ull;
  int E = e - 1075, start = E - 1;
  u32 C[6], P[8] = {0};
  for (int i = 0; i < 6; i++) C[i] = two_over_pi_word(start + 32 * i); /* C[0] most significant */
  u32 Mw[2] = {(u32)M, (u32)(M >> 32)};
  /* P = M * C, little-endian words; C as little-endian: C[5 - i] */
  for (int i = 0; i < 6; i++) {
    u64 carry = 0, c = C[5 - i];
    for (int k = 0; k < 2; k++) {
      u64 t = (u64)P[i + k] + c * Mw[k] + carry;
      P[i + k] = (u32)t;
      carry = t >> 32;
    }
    for (int k = i + 2; carry && k < 8; k++) { u64 t = (u64)P[k] + carry; P[k] = (u32)t; carry = t >> 32; }
  }
  /* x * 2/pi mod 4 = P / 2^190: quadrant = bits 191..190, fraction = bits 189..0 */
  int q = (int)((P[5] >> 30) & 3);
  P[5] &= 0x3fffffffu; P[6] = P[7] = 0;
  int neg = 0;
  if (P[5] >> 29) { /* fraction >= 1/2: use fraction - 1, and the next quadrant */
    neg = 1; q = (q + 1) & 3;
    u64 borrow = 0; /* P = 2^190 - P */
    for (int i = 0; i < 6; i++) { u64 t = (u64)0 - P[i] - borrow; P[i] = (u32)t; borrow = (t >> 32) & 1; }
    P[5] &= 0x3fffffffu;
  }
  /* normalise the 190-bit fraction to 64 bits */
  int top = 5;
  while (top >= 0 && !P[top]) top--;
  if (top < 0) { *r = (X){0, 0, 0}; return q; }
  int lz = __builtin_clz(P[top]);
  int bitpos = top * 32 + (31 - lz); /* index of the leading 1 */
  u64 m = 0;
  for (int i = 0; i < 64; i++) {
    int b = bitpos - i;
    if (b >= 0 && ((P[b / 32] >> (b % 32)) & 1)) m |= (u64)1 << (63 - i);
  }
  X f = {neg, bitpos - 190, m}; /* value = m * 2^(bitpos - 190 - 63) */
  *r = xmul(f, PI_2);
  return q;
}
static X sin_poly(X r) { X z = xmul(r, r), p = SIN_C[10]; for (int i = 9; i >= 0; i--) p = xadd(xmul(p, z), SIN_C[i]); return xmul(r, p); }
static X cos_poly(X r) { X z = xmul(r, r), p = COS_C[11]; for (int i = 10; i >= 0; i--) p = xadd(xmul(p, z), COS_C[i]); return p; }
/* which = 0 for sin, 1 for cos */
static double sincos_one(double x, int which) {
  u64 u = bits_of(x);
  int sign = (int)(u >> 63), e = (int)((u >> 52) & 0x7ff);
  u64 a = u & 0x7fffffffffffffffull;
  if (e == 0x7ff) return double_of(D_NAN);
  if (e < 0x3e1) return which ? 1.0 : x; /* |x| < 2^-30: sin x rounds to x, cos x to 1 */
  X r;
  int q;
  if (a < 0x3fe921fb54442d18ull) { r = x_from_double(a); q = 0; } /* |x| < pi/4 */
  else q = reduce(a, &r);
  int k = (q + which) & 3; /* cos x = sin(x + pi/2) */
  X v = (k & 1) ? cos_poly(r) : sin_poly(r);
  if (k & 2) v = xneg(v);
  if (sign && !which) v = xneg(v);
  return x_to_double(v);
}
W double sin(double x) { return sincos_one(x, 0); }
W double cos(double x) { return sincos_one(x, 1); }

/* OpenMP's timer: the platform has no clock (see time.h) */
W double omp_get_wtime(void) { return 0.0; }
