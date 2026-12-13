// Authored by: @greebledmind
/*
 * Laws of sqrt, sin, cos, log2 and log10, checked by the program itself under the softspace
 * law: no answer comes from outside the run. Each law that fails prints a line; main returns
 * the count.
 *   - sqrt is correctly rounded: r = sqrt(x) satisfies (r - u/2)^2 <= x <= (r + u/2)^2 with
 *     u the ulp of r, checked exactly in integer arithmetic on the significands;
 *   - exact values: sqrt of exact squares, log2 of powers of two, log10 of powers of ten,
 *     sin(0), cos(0), the special values;
 *   - symmetries: sin(-x) = -sin(x), cos(-x) = cos(x);
 *   - relations within a few ulp: sin^2 + cos^2 = 1, log2(2x) = log2(x) + 1, log10 = log2 * log10(2);
 *   - monotonicity: sqrt and log2 never decrease along an increasing sequence; sin increases on [0, pi/2].
 */
#include <stdint.h>
#include <stdio.h>
#include <math.h>

static uint64_t DB(double d) { union { uint64_t u; double d; } v = {.d = d}; return v.u; }
static double D(uint64_t u) { union { uint64_t u; double d; } v = {.u = u}; return v.d; }
static int isnan_d(double x) { return x != x; }

static int fails;
static void law(int ok, const char *name, double x) {
  if (!ok) {
    fails++;
    uint64_t u = DB(x);
    printf("law %s fails at x=%08x%08x\n", name, (unsigned)(u >> 32), (unsigned)u);
  }
}
static double ulp(double x) {
  uint64_t u = DB(x) & 0x7fffffffffffffffull;
  return D(u + 1) - D(u);
}
static double absd(double x) { return x < 0 ? -x : x; }
static int within(double a, double b, double ulps) { return absd(a - b) <= ulps * ulp(b > a ? b : a); }

/* (hi, lo) = a * b, 64 x 64 -> 128 */
static void mul128(uint64_t a, uint64_t b, uint64_t *hi, uint64_t *lo) {
  uint64_t al = (uint32_t)a, ah = a >> 32, bl = (uint32_t)b, bh = b >> 32;
  uint64_t ll = al * bl, lh = al * bh, hl = ah * bl, hh = ah * bh;
  uint64_t mid = (ll >> 32) + (uint32_t)lh + (uint32_t)hl;
  *lo = (mid << 32) | (uint32_t)ll;
  *hi = hh + (lh >> 32) + (hl >> 32) + (mid >> 32);
}
/* compare (2m+s)^2 * 2^(2e) with x = mx * 2^ex exactly, for normal r = m * 2^e and positive x */
static int sqrt_rounded(double x, double r) {
  if (!(x > 0) || x != x || r == 0 || x > 1.7e308) return 1;
  uint64_t ux = DB(x), ur = DB(r);
  int ex = (int)((ux >> 52) & 0x7ff), er = (int)((ur >> 52) & 0x7ff);
  uint64_t mx = ux & 0xfffffffffffffull, mr = ur & 0xfffffffffffffull;
  if (ex) mx |= 1ull << 52; else ex = 1;
  if (!er) return 1; /* sqrt of a positive double is never subnormal */
  mr |= 1ull << 52;
  ex -= 1075; er -= 1075;
  /* bounds: (2mr - 1)^2 * 2^(2er-2) <= mx * 2^ex <= (2mr + 1)^2 * 2^(2er-2) */
  for (int side = -1; side <= 1; side += 2) {
    uint64_t q = 2 * mr + (uint64_t)side, hi, lo;
    mul128(q, q, &hi, &lo);
    int shift = (2 * er - 2) - ex; /* compare (hi,lo) * 2^shift with mx */
    /* bring both to the same scale: shift mx left by -shift, or the square left by shift */
    if (shift >= 0) {
      if (shift >= 64 || (hi >> (63 - (shift > 63 ? 63 : shift)))) { if (side < 0) return 0; continue; }
      uint64_t h2 = (hi << shift) | (shift ? lo >> (64 - shift) : 0), l2 = lo << shift;
      int sq_gt = h2 > 0 || l2 > mx, sq_lt = h2 == 0 && l2 < mx;
      if (side < 0 && sq_gt) return 0;
      if (side > 0 && sq_lt) return 0;
    } else {
      int s = -shift;
      uint64_t xh = s >= 64 ? mx << (s - 64) : (s ? mx >> (64 - s) : 0), xl = s >= 64 ? 0 : mx << s;
      int sq_gt = hi > xh || (hi == xh && lo > xl), sq_lt = hi < xh || (hi == xh && lo < xl);
      if (side < 0 && sq_gt) return 0;
      if (side > 0 && sq_lt) return 0;
    }
  }
  return 1;
}

int main(void) {
  /* sqrt */
  static const double SQ[] = {2, 3, 0.5, 1e-300, 1e300, 1.0000000000000002, 0.9999999999999999, 123456.789, 7.25e-10, 4.9e-324, 2.2250738585072014e-308, 1.7976931348623157e308};
  for (unsigned i = 0; i < sizeof SQ / sizeof SQ[0]; i++) law(sqrt_rounded(SQ[i], sqrt(SQ[i])), "sqrt correctly rounded", SQ[i]);
  for (int k = 1; k < 3000; k += 151) {
    double x = (double)k * (double)k;
    law(sqrt(x) == (double)k, "sqrt of an exact square", x);
    law(sqrt_rounded((double)k, sqrt((double)k)), "sqrt correctly rounded", (double)k);
  }
  law(sqrt(-1.0) != sqrt(-1.0), "sqrt(-1) is NaN", -1.0);
  law(DB(sqrt(-0.0)) == DB(-0.0), "sqrt(-0) = -0", -0.0);
  law(sqrt(INFINITY) == INFINITY, "sqrt(inf) = inf", INFINITY);
  /* log2, log10 exact values */
  for (int k = -1074; k <= 1023; k += 61) {
    double x = k < -1022 ? D(1ull << (k + 1074)) : D((uint64_t)(k + 1023) << 52);
    law(log2(x) == (double)k, "log2(2^k) = k", x);
  }
  double p = 1;
  for (int k = 0; k <= 22; k++, p *= 10) law(log10(p) == (double)k, "log10(10^k) = k", p);
  law(log2(1.0) == 0 && log10(1.0) == 0, "log(1) = 0", 1.0);
  law(log2(0.0) == -INFINITY && log10(0.0) == -INFINITY, "log(0) = -inf", 0.0);
  law(isnan_d(log2(-1.0)) && isnan_d(log10(-1.0)), "log(-1) is NaN", -1.0);
  /* log relations and monotonicity */
  double prev2 = -INFINITY, prevs = 0;
  for (int k = 1; k < 400; k += 10) {
    double x = 0.37 * k * k + 0.001 * k;
    double l2 = log2(x);
    law(l2 >= prev2, "log2 never decreases", x);
    prev2 = l2;
    law(within(log2(2 * x), l2 + 1, 2), "log2(2x) = log2(x) + 1", x);
    law(within(log10(x), l2 * 0.30102999566398120, 4), "log10 = log2 * log10(2)", x);
    double s = sqrt(x);
    law(s >= prevs, "sqrt never decreases", x);
    prevs = s;
  }
  /* sin, cos */
  law(DB(sin(0.0)) == 0 && DB(sin(-0.0)) == DB(-0.0) && cos(0.0) == 1, "sin(0), cos(0)", 0.0);
  law(isnan_d(sin(INFINITY)) && isnan_d(cos(-INFINITY)), "sin(inf) is NaN", INFINITY);
  double prevsin = -1;
  for (int k = 0; k < 300; k += 10) {
    double x = 0.005 * k * (1 + 0.37 * (k % 7)) + 1e-3 * k * k;
    if (k > 200) x = x * 1e5 + 0.1 * k;
    double s = sin(x), c = cos(x);
    law(DB(sin(-x)) == (DB(s) ^ 0x8000000000000000ull), "sin(-x) = -sin(x)", x);
    law(DB(cos(-x)) == DB(c), "cos(-x) = cos(x)", x);
    law(within(s * s + c * c, 1.0, 4), "sin^2 + cos^2 = 1", x);
    law(s >= -1 && s <= 1 && c >= -1 && c <= 1, "|sin|, |cos| <= 1", x);
  }
  for (int k = 0; k <= 200; k += 5) {
    double x = 1.5707963267948966 * k / 200;
    double s = sin(x);
    law(s >= prevsin, "sin increases on [0, pi/2]", x);
    prevsin = s;
  }
  printf("math laws: %d failed\n", fails);
  return fails;
}
