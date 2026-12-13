// Authored by: @greebledmind
/*
 * Laws of IEEE arithmetic, checked by the program itself under the softspace law: no answer
 * comes from outside the run. Each law that fails prints a line; main returns the count.
 */
#include <stdint.h>
#include <stdio.h>

static double D(uint64_t u) { union { uint64_t u; double d; } v = {.u = u}; return v.d; }
static uint64_t DB(double d) { union { uint64_t u; double d; } v = {.d = d}; return v.u; }
static float F(uint32_t u) { union { uint32_t u; float f; } v = {.u = u}; return v.f; }
static uint32_t FB(float f) { union { uint32_t u; float f; } v = {.f = f}; return v.u; }
static int isnan_d(double x) { return x != x; }

static const uint64_t VALS[] = {
  0x0000000000000000ull, 0x8000000000000000ull, 0x0000000000000001ull, 0x000fffffffffffffull, 0x0010000000000000ull,
  0x3ff0000000000000ull, 0xbff0000000000000ull, 0x4000000000000000ull, 0x3fe0000000000000ull, 0x3fd5555555555555ull,
  0x401d000000000000ull, 0xc01d000000000000ull, 0x4340000000000000ull, 0x3ca0000000000000ull, 0x3ff0000000000001ull,
  0x7fefffffffffffffull, 0xffefffffffffffffull, 0x7ff0000000000000ull, 0xfff0000000000000ull, 0x7ff8000000000000ull,
  0x40fe240c9fbe76c9ull, 0xbfb999999999999aull, 0x7fe0000000000000ull, 0x0008000000000000ull,
};
#define N (sizeof VALS / sizeof VALS[0])

static int fails;
static void law(int ok, const char *name, uint64_t a, uint64_t b) {
  if (!ok) {
    fails++;
    printf("law %s fails at a=%08x%08x b=%08x%08x\n", name, (unsigned)(a >> 32), (unsigned)a, (unsigned)(b >> 32), (unsigned)b);
  }
}
/* the same value, NaN equal to NaN */
static int same(double x, double y) { return isnan_d(x) ? isnan_d(y) : DB(x) == DB(y); }

int main(void) {
  for (unsigned i = 0; i < N; i++) {
    const double a = D(VALS[i]);
    law(same(a + 0.0, a) || (DB(a) == 0x8000000000000000ull && DB(a + 0.0) == 0), "a+0=a", VALS[i], 0);
    law(same(a * 1.0, a), "a*1=a", VALS[i], 0);
    law(same(a / 1.0, a), "a/1=a", VALS[i], 0);
    law(same(-(-a), a), "--a=a", VALS[i], 0);
    law(same(a - a, isnan_d(a) || a - a != 0.0 ? a - a : 0.0) && (isnan_d(a) || a == a), "a-a", VALS[i], 0);
    law(!isnan_d(a) == (a == a), "a==a unless NaN", VALS[i], 0);
    if (!isnan_d(a) && a == (double)(float)a) law(same((double)(float)a, a), "double->float->double", VALS[i], 0);
    if (a > -2147483648.0 && a < 2147483648.0) {
      const int32_t k = (int32_t)a;
      law((double)k <= (a < 0 ? -a : a) + 1.0, "trunc magnitude", VALS[i], 0);
      law(a == (double)k || (a - (double)k) * (a < 0 ? -1.0 : 1.0) < 1.0, "trunc remainder < 1", VALS[i], 0);
    }
    for (unsigned j = 0; j < N; j++) {
      const double b = D(VALS[j]);
      law(same(a + b, b + a), "a+b=b+a", VALS[i], VALS[j]);
      law(same(a * b, b * a), "a*b=b*a", VALS[i], VALS[j]);
      if (!isnan_d(a) && !isnan_d(b)) {
        law(same(a - b, -(b - a)) || (a == b), "a-b=-(b-a)", VALS[i], VALS[j]);
        law((a < b) == (b > a), "a<b iff b>a", VALS[i], VALS[j]);
        law((a <= b) == !(a > b), "a<=b iff not a>b", VALS[i], VALS[j]);
        law((a < b) + (a == b) + (a > b) == 1, "trichotomy", VALS[i], VALS[j]);
      } else {
        law(!(a < b) && !(a > b) && !(a == b) && (a != b), "NaN unordered", VALS[i], VALS[j]);
      }
      const double p = (double)(1u << (j % 20));
      if (!isnan_d(a) && a > -1e300 && a < 1e300 && (DB(a) & 0x7ff0000000000000ull) > 0x0400000000000000ull) {
        law(same((a * p) / p, a), "(a*2^k)/2^k=a", VALS[i], DB(p));
      }
    }
    const float f = F((uint32_t)(VALS[i] >> 32) ^ (uint32_t)VALS[i]);
    if (f == f) {
      law(FB(f + 0.0f) == FB(f) || (FB(f) == 0x80000000u && FB(f + 0.0f) == 0), "f+0=f", VALS[i], 0);
      law(FB(f * 1.0f) == FB(f), "f*1=f", VALS[i], 0);
      law(DB((double)f) == DB((double)f) && (float)(double)f == f, "float->double->float", VALS[i], 0);
    }
  }
  for (int32_t k = -40000; k <= 40000; k += 997) {
    law((int32_t)(double)k == k, "int->double->int", (uint64_t)(uint32_t)k, 0);
    law((int32_t)(float)k == k, "int->float->int (|k|<2^24)", (uint64_t)(uint32_t)k, 0);
  }
  printf("float laws: %d failed\n", fails);
  return fails;
}
