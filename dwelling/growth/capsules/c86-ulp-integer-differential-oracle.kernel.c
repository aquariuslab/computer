/* c86-ulp-integer-differential-oracle: how far apart two answers are, and the smallest input
 * on which two programs disagree.
 *
 * The bit pattern of an IEEE-754 number, read as a signed magnitude, is an integer that keeps
 * the order of the reals and moves by one from each representable value to the next: the ULP
 * distance is a subtraction (-0 and +0 coincide, infinity is one step past the largest finite
 * value, NaN is incomparable). A differential oracle drives a candidate against a reference
 * over edge cases and seeded cases; a disagreement is shrunk (shorter first, then plainer:
 * halve, clear one bit) to a witness no single step makes simpler, and a stored witness is
 * replayed in every later check. */

#include <stdint.h>
#include <string.h>
#include <math.h>
#include <float.h>

#define UDO_EDGES 76
#define UDO_PORT_K 8

typedef uint32_t (*udo_fn_u32)(uint32_t);
typedef double (*udo_fn_f64)(double);

static int64_t udo_ordinal(double v)
{
    uint64_t b;
    memcpy(&b, &v, sizeof(b));
    return (b >> 63) ? -(int64_t)(b & 0x7FFFFFFFFFFFFFFFu) : (int64_t)b;
}

static int64_t udo_ordinal_f(float v)
{
    uint32_t b;
    memcpy(&b, &v, sizeof(b));
    return (b >> 31) ? -(int64_t)(b & 0x7FFFFFFFu) : (int64_t)b;
}

/* Representable doubles between a and b, counting b. -1 and *comparable = 0 when either is NaN.
 * The one distance that does not fit (opposite signs, both huge) saturates at INT64_MAX. */
int64_t udo_ulp_distance(double a, double b, int *comparable)
{
    int ok = !(isnan(a) || isnan(b));
    if (comparable) *comparable = ok;
    if (!ok) return -1;
    int64_t oa = udo_ordinal(a), ob = udo_ordinal(b);
    uint64_t d = oa > ob ? (uint64_t)oa - (uint64_t)ob : (uint64_t)ob - (uint64_t)oa;
    return d > (uint64_t)INT64_MAX ? INT64_MAX : (int64_t)d;
}

int64_t udo_ulp_distance_f(float a, float b, int *comparable)
{
    int ok = !(isnan(a) || isnan(b));
    if (comparable) *comparable = ok;
    if (!ok) return -1;
    int64_t d = udo_ordinal_f(a) - udo_ordinal_f(b);
    return d < 0 ? -d : d;
}

static uint64_t udo_next(uint64_t *s)
{
    uint64_t z = (*s += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return z ^ (z >> 31);
}

/* Edge cases of a 32-bit word: each single bit, each word with one bit clear, then patterns. */
static uint32_t udo_edge(int i)
{
    static const uint32_t pattern[UDO_EDGES - 64] = { 0u, 0xFFFFFFFFu, 0x7FFFFFFFu, 0x55555555u, 0xAAAAAAAAu, 0x33333333u,
                                                      0x0F0F0F0Fu, 0x00FF00FFu, 0x0000FFFFu, 0xFFFF0000u, 3u, 0x80000001u };
    if (i < 32) return (uint32_t)1 << i;
    if (i < 64) return ~((uint32_t)1 << (i - 32));
    return pattern[i - 64];
}

/* Shorter first (halve), then plainer (clear one bit), while the two still disagree. */
static uint32_t udo_shrink_u32(udo_fn_u32 ref, udo_fn_u32 cand, uint32_t x)
{
    for (int moved = 1; moved;) {
        uint32_t half = x >> 1;
        moved = 0;
        if (half != x && ref(half) != cand(half)) { x = half; moved = 1; continue; }
        for (int b = 31; b >= 0 && !moved; b--) {
            uint32_t plain = x & ~((uint32_t)1 << b);
            if (plain != x && ref(plain) != cand(plain)) { x = plain; moved = 1; }
        }
    }
    return x;
}

/* 0 when cand agrees with ref on every edge case and on `cases` seeded words; 1 with the shrunk
 * counterexample in *witness; -1 on a bad argument. */
int udo_differential_u32(udo_fn_u32 ref, udo_fn_u32 cand, uint64_t seed, int cases, uint32_t *witness)
{
    if (!ref || !cand || !witness || cases < 0) return -1;
    for (int i = 0; i < UDO_EDGES + cases; i++) {
        uint32_t x = i < UDO_EDGES ? udo_edge(i) : (uint32_t)udo_next(&seed);
        if (ref(x) != cand(x)) { *witness = udo_shrink_u32(ref, cand, x); return 1; }
    }
    return 0;
}

/* Replays stored counterexamples, every one of them: 0 when cand agrees with ref on all n,
 * otherwise the 1-based index of the first it still fails; -1 on a bad argument. */
int udo_replay_u32(udo_fn_u32 ref, udo_fn_u32 cand, const uint32_t *corpus, int n)
{
    if (!ref || !cand || n < 0 || (n > 0 && !corpus)) return -1;
    for (int i = 0; i < n; i++)
        if (ref(corpus[i]) != cand(corpus[i])) return i + 1;
    return 0;
}

/* ULP distance of the two results at x; NaN agrees only with NaN. */
static int64_t udo_gap(udo_fn_f64 ref, udo_fn_f64 cand, double x)
{
    double r = ref(x), c = cand(x);
    int ok;
    int64_t d = udo_ulp_distance(r, c, &ok);
    return ok ? d : (isnan(r) && isnan(c)) ? 0 : INT64_MAX;
}

/* 0 when cand stays within max_ulp of ref at lo, hi, their neighbours, the midpoint and `cases`
 * seeded points of [lo, hi]; 1 with a counterexample shrunk inside [lo, hi] (fewer mantissa
 * bits, then half the value); -1 on a bad argument. *worst is the largest distance seen. */
int udo_differential_f64(udo_fn_f64 ref, udo_fn_f64 cand, double lo, double hi, uint64_t seed, int cases, int64_t max_ulp, double *witness, int64_t *worst)
{
    if (!ref || !cand || !witness || !worst || !isfinite(lo) || !isfinite(hi) || !(lo < hi) || cases < 0 || max_ulp < 0) return -1;
    double span = hi - lo;
    *worst = 0;
    for (int i = 0; i < 5 + cases; i++) {
        double unit = (double)(udo_next(&seed) >> 11) / 9007199254740992.0, off = span * (i == 4 ? 0.5 : unit);
        double x = i == 0 ? lo : i == 1 ? hi : i == 2 ? nextafter(lo, hi) : i == 3 ? nextafter(hi, lo) : lo + off;
        int64_t d = udo_gap(ref, cand, x);
        if (d > *worst) *worst = d;
        if (d <= max_ulp) continue;
        for (int moved = 1; moved;) {
            moved = 0;
            for (int k = 52; k >= 1 && !moved; k--) {
                uint64_t bits;
                double plain;
                memcpy(&bits, &x, sizeof(bits));
                bits &= ~(((uint64_t)1 << k) - 1u);
                memcpy(&plain, &bits, sizeof(plain));
                if (plain != x && plain >= lo && plain <= hi && udo_gap(ref, cand, plain) > max_ulp) { x = plain; moved = 1; }
            }
            double half = 0.5 * x;
            if (!moved && half != x && half >= lo && half <= hi && udo_gap(ref, cand, half) > max_ulp) { x = half; moved = 1; }
        }
        *witness = x;
        return 1;
    }
    return 0;
}

static uint32_t udo_count_naive(uint32_t v)
{
    uint32_t n = 0;
    for (; v; v >>= 1) n += v & 1u;
    return n;
}

static uint32_t udo_count_swar(uint32_t v)
{
    v = v - ((v >> 1) & 0x55555555u);
    v = (v & 0x33333333u) + ((v >> 2) & 0x33333333u);
    return (((v + (v >> 4)) & 0x0F0F0F0Fu) * 0x01010101u) >> 24;
}

/* Four planted faults: each is right except on words that hold both bits of its mask. */
static const uint32_t udo_fault_mask[4] = { 0x00020008u, 0x80000001u, 0x00000600u, 0x10001000u };
static uint32_t udo_fault0(uint32_t v) { return udo_count_swar(v) ^ ((v & udo_fault_mask[0]) == udo_fault_mask[0]); }
static uint32_t udo_fault1(uint32_t v) { return udo_count_swar(v) ^ ((v & udo_fault_mask[1]) == udo_fault_mask[1]); }
static uint32_t udo_fault2(uint32_t v) { return udo_count_swar(v) ^ ((v & udo_fault_mask[2]) == udo_fault_mask[2]); }
static uint32_t udo_fault3(uint32_t v) { return udo_count_swar(v) ^ ((v & udo_fault_mask[3]) == udo_fault_mask[3]); }
static double udo_halve(double v) { return 0.5 * v; }
static double udo_halve_up(double v) { return nextafter(0.5 * v, INFINITY); }

int udo_selfcheck(void)
{
    static const udo_fn_u32 fault[4] = { udo_fault0, udo_fault1, udo_fault2, udo_fault3 };
    uint32_t w = 0;
    double dw = 0.0;
    int64_t worst = 0;
    int ok = 1;
    if (udo_ulp_distance(1.0, nextafter(1.0, 2.0), &ok) != 1 || !ok || udo_ulp_distance(DBL_MAX, INFINITY, NULL) != 1) return 1;
    if (udo_ulp_distance(-0.0, 0.0, NULL) != 0 || udo_ulp_distance(-DBL_TRUE_MIN, DBL_TRUE_MIN, NULL) != 2) return 2;
    if (udo_ulp_distance(NAN, 1.0, &ok) != -1 || ok || udo_ulp_distance_f(1.0f, nextafterf(1.0f, 2.0f), &ok) != 1 || !ok) return 3;
    if (udo_ulp_distance(-INFINITY, INFINITY, NULL) != INT64_MAX || udo_ulp_distance_f(-FLT_MAX, FLT_MAX, NULL) != 2 * (int64_t)0x7F7FFFFF) return 4;
    if (udo_differential_u32(udo_count_naive, udo_count_swar, 1u, 2000, &w) != 0) return 5;
    for (int f = 0; f < 4; f++)
        if (udo_differential_u32(udo_count_naive, fault[f], 2u, 2000, &w) != 1 || w != udo_fault_mask[f]) return 6;
    if (udo_differential_f64(udo_halve, udo_halve, 1.0, 64.0, 3u, 500, 0, &dw, &worst) != 0 || worst != 0) return 7;
    if (udo_differential_f64(udo_halve, udo_halve_up, 1.0, 64.0, 3u, 500, 1, &dw, &worst) != 0 || worst != 1) return 8;
    if (udo_differential_f64(udo_halve, udo_halve_up, 1.0, 64.0, 3u, 500, 0, &dw, &worst) != 1 || dw != 1.0) return 9;
    if (udo_differential_u32(NULL, udo_count_swar, 1u, 10, &w) != -1) return 10;
    if (udo_replay_u32(udo_count_naive, udo_count_swar, udo_fault_mask, 4) != 0 || udo_replay_u32(udo_count_naive, udo_fault2, udo_fault_mask, 4) != 3) return 11;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, picks one of four planted faults and a seed; the
 * oracle must find it and shrink it to the fault's two bits. y = { fault index, low bit, high
 * bit, witness low 16 bits, witness high 16 bits, bits set in the witness, ULP distance of the
 * first and last excitation values (capped at 1e9), the same for their float images }. */
int udo_port(const double *x, int n, double *y, int m)
{
    static const udo_fn_u32 fault[4] = { udo_fault0, udo_fault1, udo_fault2, udo_fault3 };
    uint64_t s = 0x3C6EF372FE94F82Bu;
    uint32_t w = 0;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    int f = (int)(udo_next(&s) & 3u), lo = 0, hi = 31;
    if (udo_differential_u32(udo_count_naive, fault[f], s, 4096, &w) != 1 || w != udo_fault_mask[f]) return -2;
    while (!((w >> lo) & 1u)) lo++;
    while (!((w >> hi) & 1u)) hi--;
    int64_t d = udo_ulp_distance(x[0], x[n - 1], NULL), df = udo_ulp_distance_f((float)x[0], (float)x[n - 1], NULL);
    double out[UDO_PORT_K] = { f, lo, hi, w & 0xFFFFu, w >> 16, udo_count_swar(w), d > 1000000000 ? 1e9 : (double)d, df > 1000000000 ? 1e9 : (double)df };
    int k = m < UDO_PORT_K ? m : UDO_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
