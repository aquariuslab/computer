// Authored by: @greebledmind
/* A few calls of each math function, small enough to run nested. */
#include <stdint.h>
#include <stdio.h>
#include <math.h>

static void show(const char *f, double x, double r) {
  union { double d; uint64_t u; } a = {.d = x}, b = {.d = r};
  printf("%s %08x%08x %08x%08x\n", f, (unsigned)(a.u >> 32), (unsigned)a.u, (unsigned)(b.u >> 32), (unsigned)b.u);
}

int main(void) {
  static const double X[] = {2.0, 0.7, 1e10};
  for (unsigned i = 0; i < 3; i++) {
    show("sqrt", X[i], sqrt(X[i]));
    show("sin", X[i], sin(X[i]));
    show("cos", X[i], cos(X[i]));
    show("log2", X[i], log2(X[i]));
    show("log10", X[i], log10(X[i]));
  }
  return 0;
}
