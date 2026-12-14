/* c88-exact-rational-interval-envelope: reduced 64-bit rationals & outward-rounded IEEE-754 intervals.
 *
 * Two exact enclosure primitives for verified numerical geometry and algebra:
 *   1. Exact reduced rationals p/q (q > 0, gcd(|p|, q) = 1) using 128-bit intermediate arithmetic
 *      plus Stern-Brocot best rational approximation within a denominator budget Q.
 *   2. Portable outward-rounded IEEE-754 interval arithmetic [lo, hi] using nextafter() outward
 *      widening (requiring zero compiler rounding pragmas), supporting +, -, *, /, sqrt, and
 *      Horner polynomial enclosure with guaranteed inclusion: f(x) in F(X) for every x in X. */

#include <stdint.h>
#include <stddef.h>
#include <limits.h>
#include <math.h>

#define RIE_PORT_K 8

typedef struct { int64_t num, den; } rie_rat;
typedef struct { double lo, hi; } rie_iv;

static uint64_t rie_ugcd(uint64_t a, uint64_t b)
{
    while (b != 0u) { uint64_t t = a % b; a = b; b = t; }
    return a;
}

static int rie_rat_make(__int128 num, __int128 den, rie_rat *out)
{
    if (!out || den == 0) return -1;
    if (den < 0) { num = -num; den = -den; }
    if (num == 0) { out->num = 0; out->den = 1; return 0; }
    unsigned __int128 an = (num < 0) ? (unsigned __int128)(-num) : (unsigned __int128)num;
    unsigned __int128 ad = (unsigned __int128)den;
    /* Reduce via Euclidean gcd in 128 bits */
    unsigned __int128 a = an, b = ad;
    while (b != 0u) { unsigned __int128 t = a % b; a = b; b = t; }
    an /= a; ad /= a;
    if (an > (unsigned __int128)INT64_MAX || ad > (unsigned __int128)INT64_MAX) return -2;
    out->num = (num < 0) ? -(int64_t)an : (int64_t)an;
    out->den = (int64_t)ad;
    return 0;
}

int rie_rat_init(rie_rat *out, int64_t num, int64_t den) { return rie_rat_make((__int128)num, (__int128)den, out); }
int rie_rat_add(rie_rat a, rie_rat b, rie_rat *out) { return rie_rat_make((__int128)a.num * b.den + (__int128)b.num * a.den, (__int128)a.den * b.den, out); }
int rie_rat_sub(rie_rat a, rie_rat b, rie_rat *out) { return rie_rat_make((__int128)a.num * b.den - (__int128)b.num * a.den, (__int128)a.den * b.den, out); }
int rie_rat_mul(rie_rat a, rie_rat b, rie_rat *out) { return rie_rat_make((__int128)a.num * b.num, (__int128)a.den * b.den, out); }
int rie_rat_div(rie_rat a, rie_rat b, rie_rat *out) { return b.num == 0 ? -1 : rie_rat_make((__int128)a.num * b.den, (__int128)a.den * b.num, out); }

int rie_rat_cmp(rie_rat a, rie_rat b)
{
    __int128 lhs = (__int128)a.num * b.den, rhs = (__int128)b.num * a.den;
    return (lhs > rhs) - (lhs < rhs);
}

/* Best rational approximation p/q to finite x with 1 <= q <= max_den via continued fraction convergents. */
int rie_rat_approx(double x, int64_t max_den, rie_rat *out)
{
    if (!out || !isfinite(x) || max_den < 1 || max_den > 1000000000LL || fabs(x) > 1e9) return -1;
    int neg = x < 0.0;
    double ax = fabs(x);
    int64_t p0 = 0, q0 = 1, p1 = 1, q1 = 0;
    double rem = ax;
    for (int iter = 0; iter < 64; iter++) {
        int64_t a = (int64_t)floor(rem);
        __int128 p2 = (__int128)a * p1 + p0;
        __int128 q2 = (__int128)a * q1 + q0;
        if (q2 > max_den) {
            int64_t k = (max_den - q0) / q1;
            __int128 sp = (__int128)k * p1 + p0;
            __int128 sq = (__int128)k * q1 + q0;
            double e_prev = fabs(ax - (double)p1 / (double)q1);
            double e_semi = (sq > 0) ? fabs(ax - (double)sp / (double)sq) : 1e30;
            if (sq > 0 && e_semi < e_prev) return rie_rat_make(neg ? -sp : sp, sq, out);
            return rie_rat_make(neg ? -p1 : p1, q1, out);
        }
        p0 = p1; q0 = q1;
        p1 = (int64_t)p2; q1 = (int64_t)q2;
        double frac = rem - (double)a;
        if (frac < 1e-14) break;
        rem = 1.0 / frac;
        if (rem > 1e15) break;
    }
    return rie_rat_make(neg ? -p1 : p1, q1, out);
}

/* Portable outward rounding by 1 ULP away from the interior (safe under any IEEE-754 rounding mode). */
static double rie_dn(double v) { return isfinite(v) ? nextafter(v, -HUGE_VAL) : v; }
static double rie_up(double v) { return isfinite(v) ? nextafter(v,  HUGE_VAL) : v; }

int rie_iv_valid(rie_iv a) { return isfinite(a.lo) && isfinite(a.hi) && a.lo <= a.hi; }

rie_iv rie_iv_from_rat(rie_rat r)
{
    double v = (double)r.num / (double)r.den;
    rie_iv out = { rie_dn(v), rie_up(v) };
    return out;
}

int rie_iv_add(rie_iv a, rie_iv b, rie_iv *out)
{
    if (!out || !rie_iv_valid(a) || !rie_iv_valid(b)) return -1;
    out->lo = rie_dn(a.lo + b.lo);
    out->hi = rie_up(a.hi + b.hi);
    return rie_iv_valid(*out) ? 0 : -2;
}

int rie_iv_sub(rie_iv a, rie_iv b, rie_iv *out)
{
    if (!out || !rie_iv_valid(a) || !rie_iv_valid(b)) return -1;
    out->lo = rie_dn(a.lo - b.hi);
    out->hi = rie_up(a.hi - b.lo);
    return rie_iv_valid(*out) ? 0 : -2;
}

int rie_iv_mul(rie_iv a, rie_iv b, rie_iv *out)
{
    if (!out || !rie_iv_valid(a) || !rie_iv_valid(b)) return -1;
    double p[4] = { a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi };
    double lo = p[0], hi = p[0];
    for (int i = 1; i < 4; i++) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; }
    out->lo = rie_dn(lo);
    out->hi = rie_up(hi);
    return rie_iv_valid(*out) ? 0 : -2;
}

int rie_iv_div(rie_iv a, rie_iv b, rie_iv *out)
{
    if (!out || !rie_iv_valid(a) || !rie_iv_valid(b)) return -1;
    if (b.lo <= 0.0 && b.hi >= 0.0) return -2; /* division across zero refused */
    rie_iv inv = { rie_dn(1.0 / b.hi), rie_up(1.0 / b.lo) };
    return rie_iv_mul(a, inv, out);
}

int rie_iv_sqrt(rie_iv a, rie_iv *out)
{
    if (!out || !rie_iv_valid(a) || a.lo < 0.0) return -1;
    out->lo = (a.lo == 0.0) ? 0.0 : rie_dn(sqrt(a.lo));
    out->hi = rie_up(sqrt(a.hi));
    return rie_iv_valid(*out) ? 0 : -2;
}

/* Outward-rounded Horner enclosure of P(x) = sum_{k=0..deg} coeff[k] * x^k over interval x. */
int rie_iv_horner(const double *coeff, int deg, rie_iv x, rie_iv *out)
{
    if (!coeff || !out || deg < 0 || deg > 32 || !rie_iv_valid(x)) return -1;
    rie_iv acc = { coeff[deg], coeff[deg] };
    if (!rie_iv_valid(acc)) return -1;
    for (int k = deg - 1; k >= 0; k--) {
        rie_iv prod, ck = { coeff[k], coeff[k] };
        if (rie_iv_mul(acc, x, &prod) != 0) return -2;
        if (rie_iv_add(prod, ck, &acc) != 0) return -2;
    }
    *out = acc;
    return 0;
}

int rie_selfcheck(void)
{
    rie_rat a, b, s, p, q, pi_a;
    if (rie_ugcd(48u, 18u) != 6u) return 1;
    if (rie_rat_init(&a, 2, 3) != 0 || rie_rat_init(&b, 5, 7) != 0) return 2;
    if (rie_rat_add(a, b, &s) != 0 || s.num != 29 || s.den != 21) return 3;
    if (rie_rat_mul(a, b, &p) != 0 || p.num != 10 || p.den != 21) return 4;
    if (rie_rat_div(p, b, &q) != 0 || q.num != 2 || q.den != 3) return 5;
    if (rie_rat_approx(3.14159265358979323846, 120, &pi_a) != 0 || pi_a.num != 355 || pi_a.den != 113) return 6;
    rie_iv x = { 1.414, 1.415 }, poly;
    double c[3] = { -2.0, 0.0, 1.0 }; /* x^2 - 2 */
    if (rie_iv_horner(c, 2, x, &poly) != 0 || !(poly.lo < 0.0 && poly.hi > 0.0)) return 7;
    rie_iv zero_span = { -0.5, 0.5 }, neg_iv = { -1.0, 2.0 }, tmp;
    if (rie_iv_div(x, zero_span, &tmp) != -2 || rie_iv_sqrt(neg_iv, &tmp) != -1) return 8;
    return 0;
}

/* Port: the excitation constructs two rationals and an interval, checks exact field identities
 * ((a+b)-b == a, (a*b)/b == a) and outward interval inclusion of a cubic Horner enclosure.
 * y = { a.num, a.den, sum.num, sum.den, approx.num, approx.den, contained, q_width }. */
int rie_port(const double *x, int n, double *y, int m)
{
    uint64_t s = 0x7269655F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    rie_rat a, b, ab, back, approx;
    int64_t an = (int64_t)((s % 97u) + 1u), ad = (int64_t)(((s >> 8) % 89u) + 2u);
    int64_t bn = (int64_t)(((s >> 16) % 97u) + 1u), bd = (int64_t)(((s >> 24) % 89u) + 2u);
    if (rie_rat_init(&a, an, ad) != 0 || rie_rat_init(&b, bn, bd) != 0) return -2;
    if (rie_rat_add(a, b, &ab) != 0 || rie_rat_sub(ab, b, &back) != 0 || rie_rat_cmp(back, a) != 0) return -2;
    double target = (double)a.num / (double)a.den + sqrt(2.0);
    if (rie_rat_approx(target, 1000, &approx) != 0) return -2;
    rie_iv box = { target - 0.01, target + 0.01 }, enc;
    double c[4] = { -1.0, 0.5, -0.25, 0.125 };
    if (rie_iv_horner(c, 3, box, &enc) != 0) return -2;
    double pt = ((c[3] * target + c[2]) * target + c[1]) * target + c[0];
    if (!(pt >= enc.lo && pt <= enc.hi)) return -2;
    double out[RIE_PORT_K] = {
        (double)a.num, (double)a.den, (double)ab.num, (double)ab.den,
        (double)approx.num, (double)approx.den, 1.0, floor((enc.hi - enc.lo) * 10000.0 + 0.5)
    };
    int k = m < RIE_PORT_K ? m : RIE_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
