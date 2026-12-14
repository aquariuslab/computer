#include <stdio.h>

#define UDO_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t udo_t_state = 0xA0761D6478BD642Fu;
static uint64_t udo_t_rand(void)
{
    udo_t_state ^= udo_t_state << 13; udo_t_state ^= udo_t_state >> 7; udo_t_state ^= udo_t_state << 17;
    return udo_t_state;
}
/* A finite double with random sign, exponent and mantissa (every binade, subnormals included). */
static double udo_t_any(void)
{
    for (;;) {
        uint64_t b = udo_t_rand() * 0x9E3779B97F4A7C15u;
        double v;
        memcpy(&v, &b, sizeof(v));
        if (isfinite(v)) return v;
    }
}
static float udo_t_any_f(void)
{
    for (;;) {
        uint32_t b = (uint32_t)(udo_t_rand() >> 29);
        float v;
        memcpy(&v, &b, sizeof(v));
        if (isfinite(v)) return v;
    }
}

/* The reference and the candidates the oracle is asked to judge. */
static uint32_t udo_t_count_ref(uint32_t v) { uint32_t n = 0; while (v) { v &= v - 1u; n++; } return n; }
static uint32_t udo_t_count_nibble(uint32_t v)
{
    static const unsigned char nib[16] = { 0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4 };
    uint32_t n = 0;
    for (int i = 0; i < 8; i++) n += nib[(v >> (4 * i)) & 15u];
    return n;
}
static uint32_t udo_t_two_bits(uint32_t v) { return udo_t_count_nibble(v) + (((v >> 7) & (v >> 22) & 1u) ? 5u : 0u); }
static uint32_t udo_t_above(uint32_t v) { return udo_t_count_nibble(v) + (v >= 0x10000u ? 1u : 0u); }
static uint32_t udo_t_one_edge(uint32_t v) { return udo_t_count_nibble(v) ^ (v == 0x80000001u ? 1u : 0u); }
static uint32_t udo_t_one_value(uint32_t v) { return udo_t_count_nibble(v) ^ (v == 0xDEADBEEFu ? 1u : 0u); }

static double udo_t_sqrt(double a) { return sqrt(a); }
static double udo_t_newton(double a)
{
    int e;
    (void)frexp(a, &e);
    double x = ldexp(1.0, e / 2);
    for (int i = 0; i < 8; i++) x = 0.5 * (x + a / x);
    return x;
}
static double udo_t_two_up(double a) { return nextafter(nextafter(sqrt(a), INFINITY), INFINITY); }
static double udo_t_large_only(double a) { return a >= 1024.0 ? sqrt(a) * 1.5 : sqrt(a); }

int main(void)
{
    int ok = 0, steps_checked = 0, chains = 0;

    UDO_CHECK(udo_selfcheck() == 0);

    /* One representable value apart: every finite double and float against both neighbours. */
    for (int t = 0; t < 20000; t++) {
        double v = udo_t_any();
        float f = udo_t_any_f();
        UDO_CHECK(udo_ulp_distance(v, nextafter(v, INFINITY), &ok) == 1 && ok);
        UDO_CHECK(udo_ulp_distance(nextafter(v, -INFINITY), v, &ok) == 1 && ok);
        UDO_CHECK(udo_ulp_distance_f(f, nextafterf(f, INFINITY), &ok) == 1 && ok);
        UDO_CHECK(udo_ulp_distance_f(nextafterf(f, -INFINITY), f, &ok) == 1 && ok);
    }

    /* Oracle: walk from a to b one nextafter at a time and count the steps. */
    for (int t = 0; t < 2000; t++) {
        double a = udo_t_any(), b = a;
        int want = (int)(udo_t_rand() % 301u), up = (int)(udo_t_rand() & 1u), walked = 0;
        if (t % 5 == 0) a = b = (t % 10 == 0 ? -1.0 : 1.0) * 5e-324 * (double)(udo_t_rand() % 120u);
        for (; walked < want; walked++) {
            double next = nextafter(b, up ? INFINITY : -INFINITY);
            if (next == b) break;
            b = next;
        }
        UDO_CHECK(udo_ulp_distance(a, b, &ok) == walked && ok && udo_ulp_distance(b, a, &ok) == walked);
        steps_checked += walked;
    }

    /* Additive along any monotone chain (magnitudes at most 1, so no distance saturates). */
    for (int t = 0; t < 5000; t++) {
        double v[3];
        for (int i = 0; i < 3; i++) { do { v[i] = udo_t_any(); } while (fabs(v[i]) > 1.0); }
        for (int i = 0; i < 2; i++) for (int j = 0; j < 2 - i; j++) if (v[j] > v[j + 1]) { double s = v[j]; v[j] = v[j + 1]; v[j + 1] = s; }
        UDO_CHECK(udo_ulp_distance(v[0], v[2], NULL) == udo_ulp_distance(v[0], v[1], NULL) + udo_ulp_distance(v[1], v[2], NULL));
        chains++;
    }
    UDO_CHECK(udo_ulp_distance(DBL_MAX, INFINITY, NULL) == 1 && udo_ulp_distance(-INFINITY, -DBL_MAX, NULL) == 1);
    UDO_CHECK(udo_ulp_distance(0.0, -0.0, NULL) == 0 && udo_ulp_distance(0.0, DBL_TRUE_MIN, NULL) == 1);
    UDO_CHECK(udo_ulp_distance(DBL_MIN, nextafter(DBL_MIN, 0.0), NULL) == 1 && udo_ulp_distance(1.0, 2.0, NULL) == ((int64_t)1 << 52));
    UDO_CHECK(udo_ulp_distance_f(FLT_MAX, (float)INFINITY, NULL) == 1 && udo_ulp_distance_f(1.0f, 2.0f, NULL) == (1 << 23));
    /* negative_control: NaN is at no distance from anything, itself included. */
    UDO_CHECK(udo_ulp_distance(NAN, NAN, &ok) == -1 && !ok && udo_ulp_distance_f((float)NAN, 1.0f, &ok) == -1 && !ok);

    /* The differential oracle on 32-bit words. */
    uint32_t w = 0;
    UDO_CHECK(udo_differential_u32(udo_t_count_ref, udo_t_count_nibble, 20261214u, 100000, &w) == 0);
    UDO_CHECK(udo_differential_u32(udo_t_count_ref, udo_t_two_bits, 5u, 100000, &w) == 1 && w == ((1u << 7) | (1u << 22)));
    uint32_t two_bit_witness = w;
    UDO_CHECK(udo_differential_u32(udo_t_count_ref, udo_t_above, 6u, 100000, &w) == 1 && w == 0x10000u);
    UDO_CHECK(udo_differential_u32(udo_t_count_ref, udo_t_one_edge, 7u, 100000, &w) == 1 && w == 0x80000001u);
    /* negative_control: a fault on one word that is neither an edge nor drawn stays unseen, and
     * the oracle says only that the cases agree: it is a verdict on cases, not a proof. */
    UDO_CHECK(udo_differential_u32(udo_t_count_ref, udo_t_one_value, 8u, 100000, &w) == 0);
    UDO_CHECK(udo_t_count_ref(0xDEADBEEFu) != udo_t_one_value(0xDEADBEEFu));
    /* Once that word is in the corpus, every later check asks it again and refuses the candidate. */
    const uint32_t corpus[3] = { two_bit_witness, 0x10000u, 0xDEADBEEFu };
    UDO_CHECK(udo_replay_u32(udo_t_count_ref, udo_t_one_value, corpus, 3) == 3 && udo_replay_u32(udo_t_count_ref, udo_t_two_bits, corpus, 3) == 1);
    UDO_CHECK(udo_replay_u32(udo_t_count_ref, udo_t_count_nibble, corpus, 3) == 0 && udo_replay_u32(udo_t_count_ref, udo_t_count_nibble, NULL, 3) == -1);
    UDO_CHECK(udo_differential_u32(udo_t_count_ref, NULL, 1u, 10, &w) == -1 && udo_differential_u32(udo_t_count_ref, udo_t_count_nibble, 1u, -1, &w) == -1);

    /* The differential oracle on doubles: Newton's square root against the library's. */
    double witness = 0.0;
    int64_t worst = 0, newton_worst = 0;
    UDO_CHECK(udo_differential_f64(udo_t_sqrt, udo_t_newton, 1e-3, 1e6, 11u, 50000, 1, &witness, &newton_worst) == 0 && newton_worst <= 1);
    /* negative_control: a candidate 2 ULP away is refused at tolerance 1 and passes at tolerance 2. */
    UDO_CHECK(udo_differential_f64(udo_t_sqrt, udo_t_two_up, 1e-3, 1e6, 11u, 50000, 1, &witness, &worst) == 1 && worst == 2);
    UDO_CHECK(witness >= 1e-3 && witness <= 1e6 && udo_ulp_distance(udo_t_sqrt(witness), udo_t_two_up(witness), NULL) == 2);
    UDO_CHECK(udo_differential_f64(udo_t_sqrt, udo_t_two_up, 1e-3, 1e6, 11u, 50000, 2, &witness, &worst) == 0 && worst == 2);
    /* A candidate that is wrong only from 1024 up is shrunk to exactly 1024. */
    UDO_CHECK(udo_differential_f64(udo_t_sqrt, udo_t_large_only, 1.0, 1e6, 12u, 50000, 1, &witness, &worst) == 1 && witness == 1024.0);
    UDO_CHECK(udo_differential_f64(udo_t_sqrt, udo_t_newton, 2.0, 1.0, 1u, 10, 1, &witness, &worst) == -1);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[UDO_PORT_K], y2[UDO_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)((int)(udo_t_rand() % 2001u) - 1000) / 1000.0;
    UDO_CHECK(udo_port(x, 32, y1, UDO_PORT_K) == UDO_PORT_K && udo_port(x, 32, y2, UDO_PORT_K) == UDO_PORT_K);
    for (int i = 0; i < UDO_PORT_K; i++) UDO_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
    UDO_CHECK(y1[5] == 2.0 && y1[1] < y1[2] && y1[0] >= 0.0 && y1[0] <= 3.0);
    x[9] = -7.5;
    UDO_CHECK(udo_port(x, 32, y2, 2) == 2 && udo_port(x, 0, y2, 2) == -1 && udo_port(NULL, 3, y2, 2) == -1);

    printf("ulp-oracle: 20000 doubles and 20000 floats one step from both neighbours, %d nextafter steps counted exactly, %d chains additive, bit count agrees on %d cases, two-bit fault shrunk to 0x%08X, size fault to 0x00010000, Newton root within %d ULP on 50005 points, 2-ULP candidate refused at tolerance 1 PASS\n",
           steps_checked, chains, 100000 + UDO_EDGES, (unsigned)two_bit_witness, (int)newton_worst);
    return 0;
}
