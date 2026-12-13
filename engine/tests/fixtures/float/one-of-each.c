// Authored by: @greebledmind
#include <stdint.h>
#include <stdio.h>
double __adddf3(double, double); double __subdf3(double, double); double __muldf3(double, double); double __divdf3(double, double);
int __ltdf2(double, double); int __gtdf2(double, double); int __gedf2(double, double); int __ledf2(double, double); int __eqdf2(double, double); int __unorddf2(double, double);
float __addsf3(float, float); float __subsf3(float, float); float __mulsf3(float, float); float __divsf3(float, float);
int __ltsf2(float, float); int __gtsf2(float, float); int __gesf2(float, float); int __lesf2(float, float); int __eqsf2(float, float);
double __floatsidf(int32_t); double __floatunsidf(uint32_t); double __floatdidf(int64_t); double __floatundidf(uint64_t);
float __floatsisf(int32_t); float __floatunsisf(uint32_t); int32_t __fixsfsi(float); double __extendsfdf2(float);
int32_t __fixdfsi(double); uint32_t __fixunsdfsi(double); int64_t __fixdfdi(double); uint64_t __fixunsdfdi(double);
float __truncdfsf2(double); double __negdf2(double); uint32_t __fixunssfsi(float); int64_t __fixsfdi(float); float __floatdisf(int64_t); float __floatundisf(uint64_t);
long long llround(double); float rintf(float); double fmax(double, double); float fmaxf(float, float); double fabs(double);
static const uint64_t A[] = {0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x7fffffbfull,0x7fffffbfull,0x7fffffbfull,0x7fffffbfull,0x8000000000000c00ull,0x8000000000000c00ull,0x8000000000000c00ull,0x8000000000000c00ull};
static const uint64_t B[] = {0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0xbfb999999999999aull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x4b800000ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull,0x0ull};
static const unsigned char OP[] = {0,1,2,3,4,5,6,7,8,9,30,10,11,12,13,14,15,16,17,18,31,32,33,34,35,36,37,38,28,26,27,29,39,40,20,21,24,25,22,23,41,42};
static double D(uint64_t u) { union { uint64_t u; double d; } v = {.u = u}; return v.d; }
static float F(uint64_t u) { union { uint32_t u; float f; } v = {.u = (uint32_t)u}; return v.f; }
static uint64_t DB(double d) { union { uint64_t u; double d; } v = {.d = d}; return v.u; }
static uint64_t FB(float f) { union { uint32_t u; float f; } v = {.f = f}; return v.u; }
int main(void) {
  for (unsigned i = 0; i < sizeof OP; i++) {
    uint64_t a = A[i], b = B[i], r = 0;
    switch (OP[i]) {
      case 0: r = DB(__adddf3(D(a), D(b))); break; case 1: r = DB(__subdf3(D(a), D(b))); break;
      case 2: r = DB(__muldf3(D(a), D(b))); break; case 3: r = DB(__divdf3(D(a), D(b))); break;
      case 4: r = __ltdf2(D(a), D(b)) < 0; break; case 5: r = __gtdf2(D(a), D(b)) > 0; break;
      case 6: r = __gedf2(D(a), D(b)) >= 0; break; case 7: r = __ledf2(D(a), D(b)) <= 0; break;
      case 8: r = __eqdf2(D(a), D(b)) == 0; break; case 9: r = __unorddf2(D(a), D(b)) != 0; break;
      case 10: r = FB(__addsf3(F(a), F(b))); break; case 11: r = FB(__subsf3(F(a), F(b))); break;
      case 12: r = FB(__mulsf3(F(a), F(b))); break; case 13: r = FB(__divsf3(F(a), F(b))); break;
      case 14: r = __ltsf2(F(a), F(b)) < 0; break; case 15: r = __gtsf2(F(a), F(b)) > 0; break;
      case 16: r = __gesf2(F(a), F(b)) >= 0; break; case 17: r = __lesf2(F(a), F(b)) <= 0; break;
      case 18: r = __eqsf2(F(a), F(b)) == 0; break;
      case 20: r = DB(__floatsidf((int32_t)a)); break; case 21: r = DB(__floatunsidf((uint32_t)a)); break;
      case 22: r = DB(__floatdidf((int64_t)a)); break; case 23: r = DB(__floatundidf(a)); break;
      case 24: r = FB(__floatsisf((int32_t)a)); break; case 25: r = FB(__floatunsisf((uint32_t)a)); break;
      case 26: r = (uint32_t)__fixsfsi(F(a)); break; case 27: r = DB(__extendsfdf2(F(a))); break;
      case 28: r = (uint64_t)llround(D(a)); break; case 29: r = FB(rintf(F(a))); break;
      case 30: r = DB(fmax(D(a), D(b))); break; case 31: r = FB(fmaxf(F(a), F(b))); break;
      case 32: r = DB(fabs(D(a))); break;
      case 33: r = (uint32_t)__fixdfsi(D(a)); break; case 34: r = __fixunsdfsi(D(a)); break;
      case 35: r = (uint64_t)__fixdfdi(D(a)); break; case 36: r = __fixunsdfdi(D(a)); break;
      case 37: r = FB(__truncdfsf2(D(a))); break; case 38: r = DB(__negdf2(D(a))); break;
      case 39: r = __fixunssfsi(F(a)); break; case 40: r = (uint64_t)__fixsfdi(F(a)); break;
      case 41: r = FB(__floatdisf((int64_t)a)); break; case 42: r = FB(__floatundisf(a)); break;
    }
    printf("%08x%08x\n", (unsigned)(r >> 32), (unsigned)r);
  }
  return 0;
}
