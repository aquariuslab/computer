// Authored by: @greebledmind
/*
 * softspace_float.c: IEEE 754 binary32 and binary64 arithmetic in integer code, for RV32IM
 * programs (no F or D extension) run under the softspace word law.
 *
 * It defines the helper functions the compiler calls for float and double add, subtract,
 * multiply, divide, compare and convert, plus a few exact functions of math.h (fabs, fmax,
 * rintf, llround). Round to nearest, ties to even; signed zero, subnormals, infinities and NaN.
 * No exception flags and no other rounding modes. A NaN result is the RISC-V canonical quiet
 * NaN. The structure of each routine follows the standard pack/round algorithm: the
 * significand is carried with extra low bits (round bits plus a sticky bit) and rounded once.
 *
 * Every function is weak, so a program's own definition wins. Nothing here uses floating-point
 * instructions or types in arithmetic: values are handled as their bit patterns.
 */
#include <stdint.h>

#define W __attribute__((weak))

typedef uint64_t u64;
typedef uint32_t u32;
typedef int64_t i64;
typedef int32_t i32;

static inline u64 dbits(double x) { union { double d; u64 u; } v = {.d = x}; return v.u; }
static inline double dval(u64 u) { union { double d; u64 u; } v = {.u = u}; return v.d; }
static inline u32 fbits(float x) { union { float f; u32 u; } v = {.f = x}; return v.u; }
static inline float fval(u32 u) { union { float f; u32 u; } v = {.u = u}; return v.f; }

static inline int clz64(u64 a) { int n = 0; if (!a) return 64; while (!(a & 0x8000000000000000ull)) { a <<= 1; n++; } return n; }
static inline int clz32(u32 a) { int n = 0; if (!a) return 32; while (!(a & 0x80000000u)) { a <<= 1; n++; } return n; }
static inline u64 jam64(u64 a, int d) { return d < 63 ? (a >> d) | ((a << ((-d) & 63)) != 0) : (a != 0); }
static inline u32 jam32(u32 a, int d) { return d < 31 ? (a >> d) | ((a << ((-d) & 31)) != 0) : (a != 0); }

/* ── binary64 ───────────────────────────────────────────────────────────── */
#define D_NAN 0x7ff8000000000000ull
#define D_SIGN(u) ((int)((u) >> 63))
#define D_EXP(u) ((int)(((u) >> 52) & 0x7ff))
#define D_FRAC(u) ((u) & 0x000fffffffffffffull)
#define D_ISNAN(u) (((u) & 0x7fffffffffffffffull) > 0x7ff0000000000000ull)
static inline u64 dpack(int sign, int exp, u64 sig) { return ((u64)sign << 63) + ((u64)exp << 52) + sig; }

/* sig: leading bit at 62, ten round bits; exp: one less than the result's biased exponent */
static u64 d_round_pack(int sign, int exp, u64 sig) {
  int round_bits = (int)(sig & 0x3ff);
  if ((unsigned)exp >= 0x7fd) {
    if (exp < 0) {
      sig = jam64(sig, -exp);
      exp = 0;
      round_bits = (int)(sig & 0x3ff);
    } else if (exp > 0x7fd || sig + 0x200 >= 0x8000000000000000ull) {
      return dpack(sign, 0x7ff, 0);
    }
  }
  sig = (sig + 0x200) >> 10;
  if (round_bits == 0x200) sig &= ~(u64)1;
  if (!sig) exp = 0;
  return dpack(sign, exp, sig);
}

static u64 d_norm_round_pack(int sign, int exp, u64 sig) {
  int shift = clz64(sig) - 1;
  exp -= shift;
  if (shift >= 10 && (unsigned)exp < 0x7fd) return dpack(sign, sig ? exp : 0, sig << (shift - 10));
  return d_round_pack(sign, exp, sig << shift);
}

static u64 d_add_mags(u64 a, u64 b, int sign) {
  int ea = D_EXP(a), eb = D_EXP(b), diff = ea - eb, ez;
  u64 sa = D_FRAC(a), sb = D_FRAC(b), sz;
  if (!diff) {
    if (!ea) return a + sb;
    if (ea == 0x7ff) return (sa | sb) ? D_NAN : a;
    ez = ea;
    sz = (0x0020000000000000ull + sa + sb) << 9;
  } else {
    sa <<= 9;
    sb <<= 9;
    if (diff < 0) {
      if (eb == 0x7ff) return sb ? D_NAN : dpack(sign, 0x7ff, 0);
      ez = eb;
      sa = ea ? sa + 0x2000000000000000ull : sa << 1;
      sa = jam64(sa, -diff);
    } else {
      if (ea == 0x7ff) return sa ? D_NAN : a;
      ez = ea;
      sb = eb ? sb + 0x2000000000000000ull : sb << 1;
      sb = jam64(sb, diff);
    }
    sz = 0x2000000000000000ull + sa + sb;
    if (sz < 0x4000000000000000ull) { ez--; sz <<= 1; }
  }
  return d_round_pack(sign, ez, sz);
}

static u64 d_sub_mags(u64 a, u64 b, int sign) {
  int ea = D_EXP(a), eb = D_EXP(b), diff = ea - eb, ez;
  u64 sa = D_FRAC(a), sb = D_FRAC(b);
  if (!diff) {
    if (ea == 0x7ff) return D_NAN;
    i64 sd = (i64)(sa - sb);
    if (!sd) return 0; /* exact zero: +0 under round to nearest */
    if (ea) ea--;
    if (sd < 0) { sign = !sign; sd = -sd; }
    int shift = clz64((u64)sd) - 11;
    ez = ea - shift;
    if (ez < 0) { shift = ea; ez = 0; }
    return dpack(sign, ez, (u64)sd << shift);
  }
  sa <<= 10;
  sb <<= 10;
  u64 sz;
  if (diff < 0) {
    sign = !sign;
    if (eb == 0x7ff) return sb ? D_NAN : dpack(sign, 0x7ff, 0);
    sa += ea ? 0x4000000000000000ull : sa;
    sa = jam64(sa, -diff);
    sb |= 0x4000000000000000ull;
    ez = eb;
    sz = sb - sa;
  } else {
    if (ea == 0x7ff) return sa ? D_NAN : a;
    sb += eb ? 0x4000000000000000ull : sb;
    sb = jam64(sb, diff);
    sa |= 0x4000000000000000ull;
    ez = ea;
    sz = sa - sb;
  }
  return d_norm_round_pack(sign, ez - 1, sz);
}

static u64 d_add(u64 a, u64 b) {
  if (D_ISNAN(a) || D_ISNAN(b)) return D_NAN;
  return D_SIGN(a) == D_SIGN(b) ? d_add_mags(a, b, D_SIGN(a)) : d_sub_mags(a, b, D_SIGN(a));
}

static inline void d_norm_sub(u64 *sig, int *exp) {
  int shift = clz64(*sig) - 11;
  *exp = 1 - shift;
  *sig <<= shift;
}

static u64 d_mul(u64 a, u64 b) {
  int sign = D_SIGN(a) ^ D_SIGN(b), ea = D_EXP(a), eb = D_EXP(b);
  u64 sa = D_FRAC(a), sb = D_FRAC(b);
  if (D_ISNAN(a) || D_ISNAN(b)) return D_NAN;
  if (ea == 0x7ff || eb == 0x7ff) {
    u64 other = ea == 0x7ff ? (b & 0x7fffffffffffffffull) : (a & 0x7fffffffffffffffull);
    return other ? dpack(sign, 0x7ff, 0) : D_NAN; /* inf × 0 is NaN */
  }
  if (!ea) { if (!sa) return dpack(sign, 0, 0); d_norm_sub(&sa, &ea); }
  if (!eb) { if (!sb) return dpack(sign, 0, 0); d_norm_sub(&sb, &eb); }
  int ez = ea + eb - 0x3ff;
  sa = (sa | 0x0010000000000000ull) << 10;
  sb = (sb | 0x0010000000000000ull) << 11;
  /* the 128-bit product, in 32-bit pieces */
  u64 a0 = (u32)sa, a1 = sa >> 32, b0 = (u32)sb, b1 = sb >> 32;
  u64 p00 = a0 * b0, p01 = a0 * b1, p10 = a1 * b0, p11 = a1 * b1;
  u64 mid = (p00 >> 32) + (u32)p01 + (u32)p10;
  u64 hi = p11 + (p01 >> 32) + (p10 >> 32) + (mid >> 32);
  u64 lo = (mid << 32) | (u32)p00;
  u64 sz = hi | (lo != 0);
  if (sz < 0x4000000000000000ull) { ez--; sz <<= 1; }
  return d_round_pack(sign, ez, sz);
}

static u64 d_div(u64 a, u64 b) {
  int sign = D_SIGN(a) ^ D_SIGN(b), ea = D_EXP(a), eb = D_EXP(b);
  u64 sa = D_FRAC(a), sb = D_FRAC(b);
  if (D_ISNAN(a) || D_ISNAN(b)) return D_NAN;
  if (ea == 0x7ff) return eb == 0x7ff ? D_NAN : dpack(sign, 0x7ff, 0);
  if (eb == 0x7ff) return dpack(sign, 0, 0);
  if (!eb) {
    if (!sb) return (ea | sa) ? dpack(sign, 0x7ff, 0) : D_NAN; /* x/0 is inf, 0/0 is NaN */
    d_norm_sub(&sb, &eb);
  }
  if (!ea) { if (!sa) return dpack(sign, 0, 0); d_norm_sub(&sa, &ea); }
  int ez = ea - eb + 0x3fe;
  sa |= 0x0010000000000000ull;
  sb |= 0x0010000000000000ull;
  if (sa < sb) { ez--; sa <<= 1; }
  u64 q = 0, rem = sa;
  for (int i = 62; i >= 0; i--) {
    if (rem >= sb) { rem -= sb; q |= (u64)1 << i; }
    rem <<= 1;
  }
  return d_round_pack(sign, ez, q | (rem != 0));
}

/* -1, 0, 1, or 2 when unordered */
static int d_cmp(u64 a, u64 b) {
  if (D_ISNAN(a) || D_ISNAN(b)) return 2;
  if (!((a | b) << 1)) return 0;
  int sa = D_SIGN(a), sb = D_SIGN(b);
  if (sa != sb) return sa ? -1 : 1;
  if (a == b) return 0;
  return ((a < b) ^ sa) ? -1 : 1;
}

W double __adddf3(double a, double b) { return dval(d_add(dbits(a), dbits(b))); }
W double __subdf3(double a, double b) { return dval(d_add(dbits(a), dbits(b) ^ 0x8000000000000000ull)); }
W double __muldf3(double a, double b) { return dval(d_mul(dbits(a), dbits(b))); }
W double __divdf3(double a, double b) { return dval(d_div(dbits(a), dbits(b))); }
W int __ltdf2(double a, double b) { int c = d_cmp(dbits(a), dbits(b)); return c == 2 ? 1 : c; }
W int __ledf2(double a, double b) { int c = d_cmp(dbits(a), dbits(b)); return c == 2 ? 1 : c; }
W int __eqdf2(double a, double b) { int c = d_cmp(dbits(a), dbits(b)); return c == 2 ? 1 : c; }
W int __nedf2(double a, double b) { int c = d_cmp(dbits(a), dbits(b)); return c == 2 ? 1 : c; }
W int __gtdf2(double a, double b) { int c = d_cmp(dbits(a), dbits(b)); return c == 2 ? -1 : c; }
W int __gedf2(double a, double b) { int c = d_cmp(dbits(a), dbits(b)); return c == 2 ? -1 : c; }
W int __unorddf2(double a, double b) { return d_cmp(dbits(a), dbits(b)) == 2; }

W double __floatsidf(i32 i) {
  if (!i) return 0.0;
  int sign = i < 0;
  u64 m = sign ? (u64)(0u - (u32)i) : (u64)(u32)i;
  int shift = clz64(m) - 11;
  return dval(dpack(sign, 0x432 - shift, m << shift));
}
W double __floatunsidf(u32 i) {
  if (!i) return 0.0;
  u64 m = i;
  int shift = clz64(m) - 11;
  return dval(dpack(0, 0x432 - shift, m << shift));
}
static u64 d_from_u64(int sign, u64 a) {
  if (!a) return dpack(sign, 0, 0);
  if (a & 0x8000000000000000ull) return d_round_pack(sign, 0x43d, (a >> 1) | (a & 1));
  return d_norm_round_pack(sign, 0x43c, a);
}
W double __floatundidf(u64 a) { return dval(d_from_u64(0, a)); }
W double __floatdidf(i64 a) { return dval(a < 0 ? d_from_u64(1, 0 - (u64)a) : d_from_u64(0, (u64)a)); }

/* ── binary32 ───────────────────────────────────────────────────────────── */
#define F_NAN 0x7fc00000u
#define F_SIGN(u) ((int)((u) >> 31))
#define F_EXP(u) ((int)(((u) >> 23) & 0xff))
#define F_FRAC(u) ((u) & 0x007fffffu)
#define F_ISNAN(u) (((u) & 0x7fffffffu) > 0x7f800000u)
static inline u32 fpack(int sign, int exp, u32 sig) { return ((u32)sign << 31) + ((u32)exp << 23) + sig; }

/* sig: leading bit at 30, seven round bits; exp: one less than the result's biased exponent */
static u32 f_round_pack(int sign, int exp, u32 sig) {
  int round_bits = (int)(sig & 0x7f);
  if ((unsigned)exp >= 0xfd) {
    if (exp < 0) {
      sig = jam32(sig, -exp);
      exp = 0;
      round_bits = (int)(sig & 0x7f);
    } else if (exp > 0xfd || sig + 0x40 >= 0x80000000u) {
      return fpack(sign, 0xff, 0);
    }
  }
  sig = (sig + 0x40) >> 7;
  if (round_bits == 0x40) sig &= ~1u;
  if (!sig) exp = 0;
  return fpack(sign, exp, sig);
}

static u32 f_norm_round_pack(int sign, int exp, u32 sig) {
  int shift = clz32(sig) - 1;
  exp -= shift;
  if (shift >= 7 && (unsigned)exp < 0xfd) return fpack(sign, sig ? exp : 0, sig << (shift - 7));
  return f_round_pack(sign, exp, sig << shift);
}

static u32 f_add_mags(u32 a, u32 b, int sign) {
  int ea = F_EXP(a), eb = F_EXP(b), diff = ea - eb, ez;
  u32 sa = F_FRAC(a), sb = F_FRAC(b), sz;
  if (!diff) {
    if (!ea) return a + sb;
    if (ea == 0xff) return (sa | sb) ? F_NAN : a;
    ez = ea;
    sz = 0x01000000u + sa + sb;
    if (!(sz & 1) && ez < 0xfe) return fpack(sign, ez, sz >> 1);
    sz <<= 6;
  } else {
    sa <<= 6;
    sb <<= 6;
    if (diff < 0) {
      if (eb == 0xff) return sb ? F_NAN : fpack(sign, 0xff, 0);
      ez = eb;
      sa += ea ? 0x20000000u : sa;
      sa = jam32(sa, -diff);
    } else {
      if (ea == 0xff) return sa ? F_NAN : a;
      ez = ea;
      sb += eb ? 0x20000000u : sb;
      sb = jam32(sb, diff);
    }
    sz = 0x20000000u + sa + sb;
    if (sz < 0x40000000u) { ez--; sz <<= 1; }
  }
  return f_round_pack(sign, ez, sz);
}

static u32 f_sub_mags(u32 a, u32 b, int sign) {
  int ea = F_EXP(a), eb = F_EXP(b), diff = ea - eb, ez;
  u32 sa = F_FRAC(a), sb = F_FRAC(b);
  if (!diff) {
    if (ea == 0xff) return F_NAN;
    i32 sd = (i32)(sa - sb);
    if (!sd) return 0;
    if (ea) ea--;
    if (sd < 0) { sign = !sign; sd = -sd; }
    int shift = clz32((u32)sd) - 8;
    ez = ea - shift;
    if (ez < 0) { shift = ea; ez = 0; }
    return fpack(sign, ez, (u32)sd << shift);
  }
  sa <<= 7;
  sb <<= 7;
  u32 sx, sy;
  if (diff < 0) {
    sign = !sign;
    if (eb == 0xff) return sb ? F_NAN : fpack(sign, 0xff, 0);
    ez = eb;
    sx = sb | 0x40000000u;
    sy = sa + (ea ? 0x40000000u : sa);
    diff = -diff;
  } else {
    if (ea == 0xff) return sa ? F_NAN : a;
    ez = ea;
    sx = sa | 0x40000000u;
    sy = sb + (eb ? 0x40000000u : sb);
  }
  return f_norm_round_pack(sign, ez - 1, sx - jam32(sy, diff));
}

static u32 f_add(u32 a, u32 b) {
  if (F_ISNAN(a) || F_ISNAN(b)) return F_NAN;
  return F_SIGN(a) == F_SIGN(b) ? f_add_mags(a, b, F_SIGN(a)) : f_sub_mags(a, b, F_SIGN(a));
}

static inline void f_norm_sub(u32 *sig, int *exp) {
  int shift = clz32(*sig) - 8;
  *exp = 1 - shift;
  *sig <<= shift;
}

static u32 f_mul(u32 a, u32 b) {
  int sign = F_SIGN(a) ^ F_SIGN(b), ea = F_EXP(a), eb = F_EXP(b);
  u32 sa = F_FRAC(a), sb = F_FRAC(b);
  if (F_ISNAN(a) || F_ISNAN(b)) return F_NAN;
  if (ea == 0xff || eb == 0xff) {
    u32 other = ea == 0xff ? (b & 0x7fffffffu) : (a & 0x7fffffffu);
    return other ? fpack(sign, 0xff, 0) : F_NAN;
  }
  if (!ea) { if (!sa) return fpack(sign, 0, 0); f_norm_sub(&sa, &ea); }
  if (!eb) { if (!sb) return fpack(sign, 0, 0); f_norm_sub(&sb, &eb); }
  int ez = ea + eb - 0x7f;
  sa = (sa | 0x00800000u) << 7;
  sb = (sb | 0x00800000u) << 8;
  u64 p = (u64)sa * sb;
  u32 sz = (u32)(p >> 32) | ((u32)p != 0);
  if (sz < 0x40000000u) { ez--; sz <<= 1; }
  return f_round_pack(sign, ez, sz);
}

static u32 f_div(u32 a, u32 b) {
  int sign = F_SIGN(a) ^ F_SIGN(b), ea = F_EXP(a), eb = F_EXP(b);
  u32 sa = F_FRAC(a), sb = F_FRAC(b);
  if (F_ISNAN(a) || F_ISNAN(b)) return F_NAN;
  if (ea == 0xff) return eb == 0xff ? F_NAN : fpack(sign, 0xff, 0);
  if (eb == 0xff) return fpack(sign, 0, 0);
  if (!eb) {
    if (!sb) return (ea | sa) ? fpack(sign, 0xff, 0) : F_NAN;
    f_norm_sub(&sb, &eb);
  }
  if (!ea) { if (!sa) return fpack(sign, 0, 0); f_norm_sub(&sa, &ea); }
  int ez = ea - eb + 0x7e;
  sa |= 0x00800000u;
  sb |= 0x00800000u;
  if (sa < sb) { ez--; sa <<= 1; }
  u32 q = 0, rem = sa;
  for (int i = 30; i >= 0; i--) {
    if (rem >= sb) { rem -= sb; q |= 1u << i; }
    rem <<= 1;
  }
  return f_round_pack(sign, ez, q | (rem != 0));
}

static int f_cmp(u32 a, u32 b) {
  if (F_ISNAN(a) || F_ISNAN(b)) return 2;
  if (!((a | b) << 1)) return 0;
  int sa = F_SIGN(a), sb = F_SIGN(b);
  if (sa != sb) return sa ? -1 : 1;
  if (a == b) return 0;
  return ((a < b) ^ sa) ? -1 : 1;
}

W float __addsf3(float a, float b) { return fval(f_add(fbits(a), fbits(b))); }
W float __subsf3(float a, float b) { return fval(f_add(fbits(a), fbits(b) ^ 0x80000000u)); }
W float __mulsf3(float a, float b) { return fval(f_mul(fbits(a), fbits(b))); }
W float __divsf3(float a, float b) { return fval(f_div(fbits(a), fbits(b))); }
W int __ltsf2(float a, float b) { int c = f_cmp(fbits(a), fbits(b)); return c == 2 ? 1 : c; }
W int __lesf2(float a, float b) { int c = f_cmp(fbits(a), fbits(b)); return c == 2 ? 1 : c; }
W int __eqsf2(float a, float b) { int c = f_cmp(fbits(a), fbits(b)); return c == 2 ? 1 : c; }
W int __nesf2(float a, float b) { int c = f_cmp(fbits(a), fbits(b)); return c == 2 ? 1 : c; }
W int __gtsf2(float a, float b) { int c = f_cmp(fbits(a), fbits(b)); return c == 2 ? -1 : c; }
W int __gesf2(float a, float b) { int c = f_cmp(fbits(a), fbits(b)); return c == 2 ? -1 : c; }
W int __unordsf2(float a, float b) { return f_cmp(fbits(a), fbits(b)) == 2; }

W float __floatsisf(i32 i) {
  int sign = i < 0;
  u32 m = sign ? 0u - (u32)i : (u32)i;
  if (!(m & 0x7fffffffu)) return fval(sign ? 0xcf000000u : 0);
  return fval(f_norm_round_pack(sign, 0x9c, m));
}
W float __floatunsisf(u32 m) {
  if (!m) return 0.0f;
  if (m & 0x80000000u) return fval(f_round_pack(0, 0x9d, (m >> 1) | (m & 1)));
  return fval(f_norm_round_pack(0, 0x9c, m));
}
/* float → int32, toward zero; out of range saturates (NaN gives INT32_MAX), as RISC-V fcvt does */
W i32 __fixsfsi(float x) {
  u32 u = fbits(x);
  int e = F_EXP(u), sign = F_SIGN(u);
  if (F_ISNAN(u)) return 0x7fffffff;
  if (e < 0x7f) return 0;
  if (e >= 0x9e) return sign ? (i32)0x80000000u : 0x7fffffff;
  u32 sig = F_FRAC(u) | 0x00800000u;
  int shift = e - 0x96;
  u32 v = shift >= 0 ? sig << shift : sig >> -shift;
  return sign ? (i32)(0u - v) : (i32)v;
}
W double __extendsfdf2(float x) {
  u32 u = fbits(x);
  int sign = F_SIGN(u), e = F_EXP(u);
  u64 frac = F_FRAC(u);
  if (e == 0xff) return dval(frac ? D_NAN : dpack(sign, 0x7ff, 0));
  if (!e) {
    if (!frac) return dval(dpack(sign, 0, 0));
    int shift = clz32((u32)frac) - 8; /* normalise the subnormal */
    frac = (frac << shift) & 0x007fffffu;
    e = 1 - shift;
  }
  return dval(((u64)sign << 63) | ((u64)(e + 0x380) << 52) | (frac << 29));
}

/* ── conversions to integers (toward zero; out of range saturates; NaN gives the maximum, as RISC-V fcvt does) ── */
/* |x| truncated, for |x| < 2^64 */
static u64 d_trunc_mag(u64 u) {
  int e = D_EXP(u);
  if (e < 0x3ff) return 0;
  u64 sig = D_FRAC(u) | 0x0010000000000000ull;
  int shift = e - 0x433;
  return shift >= 0 ? sig << shift : sig >> -shift;
}
W i32 __fixdfsi(double x) {
  u64 u = dbits(x);
  if (D_ISNAN(u)) return 0x7fffffff;
  if (D_EXP(u) >= 0x41e) return D_SIGN(u) ? (i32)0x80000000u : 0x7fffffff;
  u32 v = (u32)d_trunc_mag(u);
  return D_SIGN(u) ? (i32)(0u - v) : (i32)v;
}
W u32 __fixunsdfsi(double x) {
  u64 u = dbits(x);
  if (D_ISNAN(u)) return 0xffffffffu;
  if (D_SIGN(u)) return 0;
  if (D_EXP(u) >= 0x41f) return 0xffffffffu;
  return (u32)d_trunc_mag(u);
}
W i64 __fixdfdi(double x) {
  u64 u = dbits(x);
  if (D_ISNAN(u)) return 0x7fffffffffffffffll;
  if (D_EXP(u) >= 0x43e) return D_SIGN(u) ? (i64)0x8000000000000000ull : 0x7fffffffffffffffll;
  u64 v = d_trunc_mag(u);
  return D_SIGN(u) ? (i64)(0 - v) : (i64)v;
}
W u64 __fixunsdfdi(double x) {
  u64 u = dbits(x);
  if (D_ISNAN(u)) return ~(u64)0;
  if (D_SIGN(u)) return 0;
  if (D_EXP(u) >= 0x43f) return ~(u64)0;
  return d_trunc_mag(u);
}
/* float values are exact as doubles, so the float conversions go through the double ones */
W u32 __fixunssfsi(float x) { return __fixunsdfsi(__extendsfdf2(x)); }
W i64 __fixsfdi(float x) { return __fixdfdi(__extendsfdf2(x)); }
W u64 __fixunssfdi(float x) { return __fixunsdfdi(__extendsfdf2(x)); }

/* double → float, rounded once */
W float __truncdfsf2(double x) {
  u64 u = dbits(x);
  int sign = D_SIGN(u), e = D_EXP(u);
  u64 frac = D_FRAC(u);
  if (e == 0x7ff) return fval(frac ? F_NAN : fpack(sign, 0xff, 0));
  if (!e) return fval(fpack(sign, 0, 0)); /* a double subnormal is far below half the least float */
  return fval(f_round_pack(sign, e - 0x381, (u32)jam64(frac, 22) | 0x40000000u));
}
static u32 f_from_u64(int sign, u64 a) {
  if (!a) return fpack(sign, 0, 0);
  int shift = clz64(a) - 33;
  u32 sig = shift >= 0 ? (u32)(a << shift) : (u32)jam64(a, -shift);
  return f_round_pack(sign, 0x9c - shift, sig);
}
W float __floatundisf(u64 a) { return fval(f_from_u64(0, a)); }
W float __floatdisf(i64 a) { return fval(a < 0 ? f_from_u64(1, 0 - (u64)a) : f_from_u64(0, (u64)a)); }
W double __negdf2(double x) { return dval(dbits(x) ^ 0x8000000000000000ull); }
W float __negsf2(float x) { return fval(fbits(x) ^ 0x80000000u); }

/* ── exact functions of math.h ──────────────────────────────────────────── */
W double fabs(double x) { return dval(dbits(x) & 0x7fffffffffffffffull); }
W float fabsf(float x) { return fval(fbits(x) & 0x7fffffffu); }
W double fmax(double a, double b) {
  u64 x = dbits(a), y = dbits(b);
  if (D_ISNAN(x)) return b;
  if (D_ISNAN(y)) return a;
  if (!((x | y) << 1)) return dval(x & y); /* +0 unless both are -0 */
  return d_cmp(x, y) >= 0 ? a : b;
}
W double fmin(double a, double b) {
  u64 x = dbits(a), y = dbits(b);
  if (D_ISNAN(x)) return b;
  if (D_ISNAN(y)) return a;
  if (!((x | y) << 1)) return dval(x | y);
  return d_cmp(x, y) <= 0 ? a : b;
}
W float fmaxf(float a, float b) {
  u32 x = fbits(a), y = fbits(b);
  if (F_ISNAN(x)) return b;
  if (F_ISNAN(y)) return a;
  if (!((x | y) << 1)) return fval(x & y);
  return f_cmp(x, y) >= 0 ? a : b;
}
W float fminf(float a, float b) {
  u32 x = fbits(a), y = fbits(b);
  if (F_ISNAN(x)) return b;
  if (F_ISNAN(y)) return a;
  if (!((x | y) << 1)) return fval(x | y);
  return f_cmp(x, y) <= 0 ? a : b;
}
/* nearest integer, ties to even */
W float rintf(float x) {
  u32 u = fbits(x);
  int e = F_EXP(u);
  if (e <= 0x7e) {
    if (!(u << 1)) return x;
    u32 z = u & 0x80000000u;
    if (e == 0x7e && F_FRAC(u)) z |= 0x3f800000u; /* 0.5 < |x| < 1 rounds to ±1; 0.5 ties to 0 */
    return fval(z);
  }
  if (e >= 0x96) return F_ISNAN(u) ? fval(F_NAN) : x;
  u32 last = 1u << (0x96 - e), mask = last - 1;
  u32 z = u + (last >> 1);
  if (!(z & mask)) z &= ~last;
  return fval(z & ~mask);
}
/* nearest integer, ties away from zero */
W long long llround(double x) {
  u64 u = dbits(x);
  int e = D_EXP(u), sign = D_SIGN(u);
  if (e < 0x3fe) return 0;
  if (e >= 0x43e) return sign ? (long long)0x8000000000000000ull : 0x7fffffffffffffffll;
  u64 sig = D_FRAC(u) | 0x0010000000000000ull, v;
  int shift = e - 0x433;
  if (shift >= 0) v = sig << shift;
  else v = (sig + ((u64)1 << (-shift - 1))) >> -shift;
  return sign ? (long long)(0 - v) : (long long)v;
}
W long lround(double x) { return (long)llround(x); }
