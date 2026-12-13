// Authored by: @greebledmind
/* %f and %e checked against the host's printf (tests/softspace-libc.test.ts): exact decimal
 * values, rounded once with ties to even, at the edge classes and on random bit patterns. */
#include <stdint.h>
#include <stdio.h>

static double D(uint64_t u) { union { uint64_t u; double d; } v = {.u = u}; return v.d; }

int main(void) {
  const double edge[] = {
    0.0, -0.0, 1.0, -1.0, 0.5, 1.5, 2.5, -2.5, 0.125, 0.375, 9.5, 99.5, 0.05, 0.15, 0.25, 0.35, 1e-7, 123456.789,
    0.1, 1.0 / 3.0, 2.0 / 3.0, 1e15, 1e16, 9007199254740993.0, 1e21, 1e22, 1e23, 999.9999995, 0.0009765625,
    1.0 / 0.0, -1.0 / 0.0,
  };
  for (unsigned i = 0; i < sizeof edge / sizeof edge[0]; i++) {
    double x = edge[i];
    printf("[%f|%.0f|%.1f|%.2f|%.3f|%#.0f|%10.3f|%-10.2f|%+f|% f|%012.4f]", x, x, x, x, x, x, x, x, x, x, x);
    printf("[%e|%.0e|%.1e|%.3E|%.17e|%#.0e|%14.4e|%-14.2e|%+e|%012.3e]\n", x, x, x, x, x, x, x, x, x, x);
  }
  printf("[%f|%F|%e|%E|%5f|%-6f|%+e]\n", D(0x7ff8000000000000ull), D(0x7ff8000000000000ull), D(0x7ff8000000000000ull), D(0x7ff0000000000000ull), D(0x7ff0000000000000ull), D(0xfff0000000000000ull), D(0x7ff0000000000000ull));
  /* the far ends, once each: 309 integer digits, and subnormals */
  printf("[%f|%.3e|%.0f|%e]\n", 1.7976931348623157e308, 1.7976931348623157e308, 1e300, 1e300);
  printf("[%.40f|%.30e|%.60e|%e|%.2f|%e]\n", 0.1, 4.9406564584124654e-324, 2.2250738585072009e-308, 2.2250738585072014e-308, 1e-320, 1e-320);
  uint64_t s = 88172645463325252ull;
  for (int i = 0; i < 60; i++) {
    s ^= s << 13; s ^= s >> 7; s ^= s << 17;
    double x = D(s);
    if (x != x) continue;
    if (i & 1) x = D((s & 0x800fffffffffffffull) | ((uint64_t)(1023 + (int)(s >> 52) % 40 - 20) << 52)); /* ordinary magnitudes */
    printf("%.17e %.6f %.0f %.12e %.3f\n", x, x, x, x, x);
  }
  return 0;
}
