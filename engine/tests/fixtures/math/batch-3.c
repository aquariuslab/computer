// Authored by: @greebledmind
#include <stdint.h>
#include <stdio.h>
double sqrt(double); double sin(double); double cos(double); double log2(double); double log10(double);
static const uint64_t X[] = {0xc002587e2a000000ull,0xc002587e2a000000ull,0x5cccceb63cf7f69dull,0x5cccceb63cf7f69dull,0x4006587e2a000000ull,0x4006587e2a000000ull,0xa386a24a0828ad21ull,0x4040ecf903000000ull,0xa386a24a0828ad21ull,0xa386a24a0828ad21ull,0x2386a24a0828ad21ull,0x2386a24a0828ad21ull,0x40412cf903000000ull,0x40412cf903000000ull,0x15a6051efbd529e5ull,0x408cebeb80000000ull,0xc08cebeb80000000ull,0xc08cebeb80000000ull,0x15a6051efbd529e5ull,0x15a6051efbd529e5ull,0x408cefeb80000000ull,0x408cefeb80000000ull,0x35ce4b3281c0b0e9ull,0x3fc81d714d000000ull,0x35ce4b3281c0b0e9ull,0x35ce4b3281c0b0e9ull,0x35ce4b3281c0b0e9ull,0x35ce4b3281c0b0e9ull,0x3fe6075c53400000ull,0x3fe6075c53400000ull};
static const unsigned char OP[] = {1,2,3,4,3,4,0,0,1,2,3,4,3,4,0,0,1,2,3,4,3,4,0,0,1,2,3,4,3,4};
int main(void) {
  for (unsigned i = 0; i < sizeof OP; i++) {
    union { uint64_t u; double d; } a = {.u = X[i]}, r;
    switch (OP[i]) { case 0: r.d = sqrt(a.d); break; case 1: r.d = sin(a.d); break; case 2: r.d = cos(a.d); break; case 3: r.d = log2(a.d); break; default: r.d = log10(a.d); }
    printf("%08x%08x\n", (unsigned)(r.u >> 32), (unsigned)r.u);
  }
  return 0;
}
