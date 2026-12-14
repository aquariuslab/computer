/* c87-symplectic-nbody-reversible-lattice: softened gravity that can be run backwards exactly.
 *
 * Positions live on an integer lattice (2^24 lattice units to the length unit) at two time
 * levels. One step is x(n+1) = 2 x(n) - x(n-1) + F(x(n)), with F the force term rounded to the
 * lattice. Whatever the rounding, x(n-1) = 2 x(n) - x(n+1) + F(x(n)) is the same rule with the
 * levels exchanged, so swapping the levels and stepping retraces every state bit for bit.
 * Each pair's term g = round(d * 2^60 / (r^2 + eps^2)^(3/2)) is computed once, in integers, and
 * applied as +m_j g and -m_i g, so the sum of m x advances by one constant integer vector per
 * step: momentum is conserved exactly. G = 1, masses are positive integers, dt = 2^-6,
 * eps = 2^-6. Coordinates stay within +-16 length units. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define SNB_MAX_BODIES 16
#define SNB_UNIT 16777216        /* lattice units per length unit */
#define SNB_STEPS_PER_TIME 64    /* 1 / dt */
#define SNB_FORCE_SHIFT 60       /* unit^3 * dt^2 = 2^72 / 2^12 */
#define SNB_SOFT2 68719476736    /* (eps * unit)^2 = 2^36 */
#define SNB_RANGE 268435456      /* 16 length units */
#define SNB_PORT_K 12

typedef struct {
    int n;
    int rounding; /* 0: force term to nearest; 1: toward zero */
    int64_t mass[SNB_MAX_BODIES];
    int64_t prev[SNB_MAX_BODIES][3], cur[SNB_MAX_BODIES][3];
} snb_system;

static uint64_t snb_isqrt(uint64_t v)
{
    uint64_t r = 0, bit = (uint64_t)1 << 62;
    while (bit > v) bit >>= 2;
    while (bit) {
        if (v >= r + bit) { v -= r + bit; r = (r >> 1) + bit; } else r >>= 1;
        bit >>= 2;
    }
    return r;
}

/* The integer force term of every body at the current level: f[i] = sum over j of m_j g_ij. */
void snb_force(const snb_system *s, int64_t f[SNB_MAX_BODIES][3])
{
    memset(f, 0, sizeof(int64_t) * SNB_MAX_BODIES * 3);
    for (int i = 0; i < s->n; i++)
        for (int j = i + 1; j < s->n; j++) {
            int64_t d[3];
            uint64_t r2 = SNB_SOFT2;
            for (int k = 0; k < 3; k++) { d[k] = s->cur[j][k] - s->cur[i][k]; r2 += (uint64_t)(d[k] * d[k]); }
            unsigned __int128 den = (unsigned __int128)r2 * snb_isqrt(r2);
            for (int k = 0; k < 3; k++) {
                unsigned __int128 num = (unsigned __int128)(uint64_t)(d[k] < 0 ? -d[k] : d[k]) << SNB_FORCE_SHIFT;
                int64_t g = (int64_t)((num + (s->rounding ? 0 : den / 2)) / den);
                if (d[k] < 0) g = -g;
                f[i][k] += s->mass[j] * g;
                f[j][k] -= s->mass[i] * g;
            }
        }
}

int snb_init(snb_system *s, int n)
{
    if (!s || n < 1 || n > SNB_MAX_BODIES) return -1;
    memset(s, 0, sizeof(*s));
    s->n = n;
    for (int i = 0; i < n; i++) s->mass[i] = 1;
    return 0;
}

/* Position in lattice units and velocity in lattice units per step. Call snb_start when all are set. */
int snb_set_body(snb_system *s, int i, int64_t mass, const int64_t x[3], const int64_t v[3])
{
    if (!s || !x || !v || i < 0 || i >= s->n || mass < 1 || mass > 4096) return -1;
    for (int k = 0; k < 3; k++) {
        if (x[k] > SNB_RANGE || x[k] < -SNB_RANGE || v[k] > SNB_UNIT || v[k] < -SNB_UNIT) return -1;
        s->cur[i][k] = x[k];
        s->prev[i][k] = x[k] - v[k];
    }
    s->mass[i] = mass;
    return 0;
}

/* The Verlet start: the earlier level becomes x - v + F(x) / 2, so v is the velocity at x. */
int snb_start(snb_system *s)
{
    int64_t f[SNB_MAX_BODIES][3];
    if (!s || s->n < 1) return -1;
    snb_force(s, f);
    for (int i = 0; i < s->n; i++)
        for (int k = 0; k < 3; k++) s->prev[i][k] += f[i][k] / 2;
    return 0;
}

/* 0 stepped; -1 bad argument; -2 a body left the range (the step is still taken). */
int snb_step(snb_system *s)
{
    int64_t f[SNB_MAX_BODIES][3];
    int rc = 0;
    if (!s || s->n < 1) return -1;
    snb_force(s, f);
    for (int i = 0; i < s->n; i++)
        for (int k = 0; k < 3; k++) {
            int64_t next = 2 * s->cur[i][k] - s->prev[i][k] + f[i][k];
            s->prev[i][k] = s->cur[i][k];
            s->cur[i][k] = next;
            if (next > SNB_RANGE || next < -SNB_RANGE) rc = -2;
        }
    return rc;
}

/* Exchanges the two time levels: from here on, stepping runs time backwards. */
void snb_swap(snb_system *s)
{
    for (int i = 0; i < s->n; i++)
        for (int k = 0; k < 3; k++) {
            int64_t t = s->prev[i][k];
            s->prev[i][k] = s->cur[i][k];
            s->cur[i][k] = t;
        }
}

/* sum of m (x(n) - x(n-1)): the same integer vector after every step. */
void snb_momentum(const snb_system *s, int64_t p[3])
{
    for (int k = 0; k < 3; k++) {
        p[k] = 0;
        for (int i = 0; i < s->n; i++) p[k] += s->mass[i] * (s->cur[i][k] - s->prev[i][k]);
    }
}

/* Energy at the current level in physical units, with the time-centred velocity
 * (x(n+1) - x(n-1)) / (2 dt) and the softened potential -m_i m_j / sqrt(r^2 + eps^2). */
double snb_energy(const snb_system *s)
{
    int64_t f[SNB_MAX_BODIES][3];
    double e = 0.0;
    snb_force(s, f);
    for (int i = 0; i < s->n; i++) {
        for (int k = 0; k < 3; k++) {
            double v = (double)(2 * s->cur[i][k] - 2 * s->prev[i][k] + f[i][k]) * (0.5 * SNB_STEPS_PER_TIME / SNB_UNIT);
            e += 0.5 * (double)s->mass[i] * v * v;
        }
        for (int j = i + 1; j < s->n; j++) {
            double r2 = (double)SNB_SOFT2;
            for (int k = 0; k < 3; k++) r2 += (double)(s->cur[j][k] - s->cur[i][k]) * (double)(s->cur[j][k] - s->cur[i][k]);
            e -= (double)(s->mass[i] * s->mass[j]) * SNB_UNIT / sqrt(r2);
        }
    }
    return e;
}

/* `steps` forward, levels swapped, `steps` again, levels swapped: 0 when every word is back and the
 * momentum never moved; 1 when the state differs; 2 when the momentum moved; 3 out of range. */
static int snb_round_trip(snb_system *s, int steps)
{
    snb_system first = *s;
    int64_t p0[3], p[3];
    snb_momentum(s, p0);
    for (int leg = 0; leg < 2; leg++) {
        for (int t = 0; t < steps; t++) {
            if (snb_step(s) != 0) return 3;
            snb_momentum(s, p);
            if (p[0] != (leg ? -p0[0] : p0[0]) || p[1] != (leg ? -p0[1] : p0[1]) || p[2] != (leg ? -p0[2] : p0[2])) return 2;
        }
        snb_swap(s);
    }
    return memcmp(&first, s, sizeof(first)) == 0 ? 0 : 1;
}

int snb_selfcheck(void)
{
    static const int64_t snb_x[3][3] = { { -8388608, 0, 0 }, { 8388608, 0, 0 }, { 0, 25165824, 4194304 } };
    static const int64_t snb_v[3][3] = { { 0, -185364, 0 }, { 0, 185364, 0 }, { 60000, 0, -1000 } };
    snb_system s, kept;
    int64_t f[SNB_MAX_BODIES][3];
    if (snb_isqrt(0) != 0 || snb_isqrt(99) != 9 || snb_isqrt(100) != 10 || snb_isqrt(~(uint64_t)0) != 4294967295u) return 1;
    if (snb_init(&s, 0) != -1 || snb_init(&s, 17) != -1 || snb_init(&s, 3) != 0) return 2;
    for (int i = 0; i < 3; i++) if (snb_set_body(&s, i, i == 2 ? 3 : 1, snb_x[i], snb_v[i]) != 0) return 3;
    if (snb_set_body(&s, 3, 1, snb_x[0], snb_v[0]) != -1 || snb_set_body(&s, 0, 0, snb_x[0], snb_v[0]) != -1 || snb_start(&s) != 0) return 4;
    snb_force(&s, f);
    for (int k = 0; k < 3; k++) if (f[0][k] + f[1][k] + 3 * f[2][k] != 0) return 5;
    if (f[0][0] <= 0 || f[1][0] >= 0) return 6;
    kept = s;
    if (snb_round_trip(&s, 200) != 0) return 7;
    s.rounding = 1;
    for (int t = 0; t < 50; t++) if (snb_step(&s) != 0) return 8;
    snb_swap(&s);
    s.rounding = 0;
    for (int t = 0; t < 50; t++) if (snb_step(&s) != 0) return 8;
    snb_swap(&s);
    if (memcmp(&kept, &s, sizeof(s)) == 0) return 9;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, sets three bodies (masses 1 to 4) on a triangle
 * with small velocities; they run 256 steps, the levels are swapped, and they run 256 more.
 * y = { bodies, steps, 1 if every word returned, the three masses, total momentum (3),
 * body 0 after the forward leg (3) }, all integers. */
int snb_port(const double *x, int n, double *y, int m)
{
    snb_system s, half;
    uint64_t h = 0x9FB21C651E98DF25u;
    int64_t p[3];
    double out[SNB_PORT_K];
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        h = (h ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        h ^= h >> 29;
    }
    snb_init(&s, 3);
    for (int i = 0; i < 3; i++) {
        int64_t pos[3], vel[3];
        for (int k = 0; k < 3; k++) {
            h = h * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
            pos[k] = (int64_t)((h >> 40) & 0xFFFFFFu) - 8388608 + (int64_t)(i - 1) * 2 * SNB_UNIT * (k == 0);
            vel[k] = (int64_t)((h >> 20) & 0x1FFFFu) - 65536;
        }
        if (snb_set_body(&s, i, 1 + (int64_t)((h >> 8) & 3u), pos, vel) != 0) return -2;
        out[3 + i] = (double)s.mass[i];
    }
    snb_start(&s);
    snb_momentum(&s, p);
    half = s;
    for (int t = 0; t < 256; t++) if (snb_step(&half) != 0) return -2;
    if (snb_round_trip(&s, 256) != 0) return -2;
    out[0] = 3.0; out[1] = 256.0; out[2] = 1.0;
    for (int k = 0; k < 3; k++) { out[6 + k] = (double)p[k]; out[9 + k] = (double)half.cur[0][k]; }
    int k = m < SNB_PORT_K ? m : SNB_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
