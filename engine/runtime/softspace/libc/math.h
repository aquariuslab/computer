// Authored by: @greebledmind
/* math.h for programs run by aq softspace (RV32IM: float and double in integer code,
 * runtime/softspace/libc/softspace_float.c).
 * Provided, exact: fabs fabsf fmax fmaxf fmin fminf rintf llround lround.
 * Provided (softspace_math.c): sqrt (correctly rounded); sin cos log2 log10 (rounded once from
 * a 64-bit intermediate; error measured in tests/softspace-math.test.ts).
 * Declared but not provided yet (a link that needs one names it as an undefined symbol):
 * the other rounded functions, such as exp, log, pow. */
#ifndef SOFTSPACE_MATH_H
#define SOFTSPACE_MATH_H
#define M_PI 3.14159265358979323846
#define M_PI_2 1.57079632679489661923
#define M_E 2.7182818284590452354
#define M_SQRT2 1.41421356237309504880
#define M_LN2 0.69314718055994530942
#define INFINITY (__builtin_inff())
#define NAN (__builtin_nanf(""))
#define HUGE_VAL (__builtin_huge_val())
#define HUGE_VALF (__builtin_huge_valf())
#define isnan(x) __builtin_isnan(x)
#define isinf(x) __builtin_isinf(x)
#define isfinite(x) __builtin_isfinite(x)
#define signbit(x) __builtin_signbit(x)
#define fpclassify(x) __builtin_fpclassify(0, 1, 4, 3, 2, x)
#define FP_NAN 0
#define FP_INFINITE 1
#define FP_ZERO 2
#define FP_SUBNORMAL 3
#define FP_NORMAL 4
double fabs(double); float fabsf(float);
double sqrt(double); double sin(double); double cos(double); double log2(double); double log10(double);
double fmax(double, double); float fmaxf(float, float);
double fmin(double, double); float fminf(float, float);
float rintf(float); long long llround(double); long lround(double);
/* not provided yet */
float sqrtf(float);
double tan(double); float sinf(float); float cosf(float); float tanf(float);
double asin(double); double acos(double); double atan(double); double atan2(double, double);
double exp(double); float expf(float); double exp2(double); double log(double); float logf(float);
float log2f(float); double pow(double, double); float powf(float, float);
double floor(double); float floorf(float); double ceil(double); float ceilf(float);
double round(double); float roundf(float); double trunc(double); float truncf(float); double rint(double);
double fmod(double, double); float fmodf(float, float); double hypot(double, double);
double tanh(double); double sinh(double); double cosh(double); double copysign(double, double); float copysignf(float, float);
double ldexp(double, int); double frexp(double, int *); double cbrt(double); long long llrint(double); long lrint(double);
#endif
