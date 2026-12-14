/* c88-n4-full-h32-spectral-codec: 32 weights in eight 16-byte carriers, two precisions in one slab.
 *
 * A block of 32 weights takes a keyed sign mask and the normalised 32-point Walsh-Hadamard
 * transform. The spectrum is quantised to 6 bits with step max/31 into four outer carriers; what
 * that leaves is quantised again, 6 bits with its own step, into four inner carriers. Outer alone
 * decodes at scout precision, outer plus inner at master precision. Each carrier holds 56 payload
 * bits whitened by its index, one trit of telemetry (the outer four spell the epoch) and a 32-bit
 * MAC over its words and its index, so a carrier moved, swapped or altered by one bit is refused.
 * Every product stands in its own statement: the bytes are the same under every compiler, and
 * they are the bytes the NeonMath organ writes when built without contraction. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define N4C_PORT_K 10

typedef struct { uint32_t c[4]; } n4c_carrier;

static uint32_t n4c_mix(uint32_t h)
{
    h ^= h >> 16; h *= 0x85EBCA6Bu;
    h ^= h >> 13; h *= 0xC2B2AE35u;
    return h ^ (h >> 16);
}

/* MAC of the three payload words of the carrier at global index `index`. */
uint32_t n4c_mac(uint32_t c0, uint32_t c1, uint32_t c2, uint32_t index)
{
    return n4c_mix(c0 ^ ((c1 << 11) | (c1 >> 21)) ^ ((c2 << 23) | (c2 >> 9)) ^ (index * 0x9E3779B9u));
}

static n4c_carrier n4c_pack(uint64_t bits56, uint32_t trit, uint32_t index)
{
    uint32_t lo = (uint32_t)bits56 ^ (index * 2654435761u + 0x9E3779B9u);
    uint32_t hi = ((uint32_t)(bits56 >> 32) ^ (index * 2246822519u + 0x85EBCA6Bu)) & 0xFFFFFFu;
    uint32_t sec = (uint32_t)((bits56 >> 54) & 3u) | ((trit % 3u) << 2);
    n4c_carrier p;
    p.c[0] = 0x3F000000u | (lo & 0x007FFFFFu);
    p.c[1] = 0x3F000000u | (((lo >> 23) | ((hi & 0x3FFFu) << 9)) & 0x007FFFFFu);
    p.c[2] = 0x3F000000u | (((hi >> 14) | (sec << 10)) & 0x007FFFFFu);
    p.c[3] = n4c_mac(p.c[0], p.c[1], p.c[2], index);
    return p;
}

static uint64_t n4c_unpack(const n4c_carrier *p, uint32_t index, uint32_t *trit, int *bad)
{
    uint32_t m0 = p->c[0] & 0x007FFFFFu, m1 = p->c[1] & 0x007FFFFFu, m2 = p->c[2] & 0x007FFFFFu;
    uint32_t lo = (m0 | ((m1 & 0x1FFu) << 23)) ^ (index * 2654435761u + 0x9E3779B9u);
    uint32_t hi = ((((m1 >> 9) & 0x3FFFu) | ((m2 & 0x3FFu) << 14)) ^ (index * 2246822519u + 0x85EBCA6Bu)) & 0xFFFFFFu;
    *bad += p->c[3] != n4c_mac(p->c[0], p->c[1], p->c[2], index);
    *trit = ((m2 >> 12) & 3u) % 3u;
    return (uint64_t)lo | ((uint64_t)hi << 32);
}

/* The normalised Walsh-Hadamard transform of 32 values; applied twice it returns its input. */
void n4c_wht32(float v[32])
{
    for (int len = 1; len < 32; len <<= 1)
        for (int i = 0; i < 32; i += len << 1)
            for (int j = i; j < i + len; j++) {
                float a = v[j], b = v[j + len];
                v[j] = a + b;
                v[j + len] = a - b;
            }
    for (int i = 0; i < 32; i++) v[i] *= 0.17677669529663688f;
}

static uint32_t n4c_sign_mask(uint32_t block)
{
    return n4c_mix((block * 0x9E3779B9u) ^ 0xA5A5A5A5u);
}

/* One 6-bit stage: value i lies in word i / 9 (27..31 in word 3) at 6 bits each; the 32 bits of
 * the step fill the top of the four words. `left` receives what the stage did not capture. */
static void n4c_stage(const float v[32], uint32_t base, const uint32_t trit[4], n4c_carrier out[4], float *left)
{
    float top = 0.0f;
    uint32_t sb;
    for (int i = 0; i < 32; i++) top = fmaxf(top, fabsf(v[i]));
    float step = top / 31.0f, inv = step > 1e-30f ? 1.0f / step : 0.0f;
    memcpy(&sb, &step, sizeof(sb));
    uint64_t b[4] = { (uint64_t)(sb & 3u) << 54, (uint64_t)((sb >> 2) & 3u) << 54, (uint64_t)((sb >> 4) & 3u) << 54, (uint64_t)(sb >> 6) << 30 };
    for (int i = 0; i < 32; i++) {
        int q = (int)rintf(v[i] * inv);
        q = q < -31 ? -31 : q > 31 ? 31 : q;
        float coarse = (float)q * step;
        if (left) left[i] = v[i] - coarse;
        b[i < 27 ? i / 9 : 3] |= (uint64_t)(uint32_t)(q + 32) << (6 * (i < 27 ? i % 9 : i - 27));
    }
    for (int k = 0; k < 4; k++) out[k] = n4c_pack(b[k], trit[k], base + (uint32_t)k);
}

static int n4c_unstage(const n4c_carrier in[4], uint32_t base, float v[32], uint32_t trit[4], int add)
{
    uint64_t b[4];
    int bad = 0;
    float step;
    for (int k = 0; k < 4; k++) b[k] = n4c_unpack(&in[k], base + (uint32_t)k, &trit[k], &bad);
    uint32_t sb = (uint32_t)((b[0] >> 54) & 3u) | ((uint32_t)((b[1] >> 54) & 3u) << 2) | ((uint32_t)((b[2] >> 54) & 3u) << 4) | ((uint32_t)((b[3] >> 30) & 0x3FFFFFFu) << 6);
    memcpy(&step, &sb, sizeof(step));
    for (int i = 0; i < 32; i++) {
        int q = (int)((b[i < 27 ? i / 9 : 3] >> (6 * (i < 27 ? i % 9 : i - 27))) & 63u) - 32;
        float part = (float)q * step;
        if (add) v[i] += part;
        else v[i] = part;
    }
    return bad;
}

/* Seals the 32 weights of block `block`; the low 6 bits of `epoch` ride in the outer trits. */
void n4c_seal(const float w[32], uint32_t block, uint32_t epoch, n4c_carrier outer[4], n4c_carrier inner[4])
{
    float v[32], left[32];
    uint32_t mask = n4c_sign_mask(block), base = block * 4u, e = epoch & 63u;
    uint32_t tell[4] = { e % 3u, (e / 3u) % 3u, (e / 9u) % 3u, (e / 27u) % 3u };
    uint32_t place[4] = { base % 3u, (base + 1u) % 3u, (base + 2u) % 3u, (base + 3u) % 3u };
    for (int i = 0; i < 32; i++) v[i] = ((mask >> i) & 1u) ? -w[i] : w[i];
    n4c_wht32(v);
    n4c_stage(v, base, tell, outer, left);
    n4c_stage(left, base, place, inner, NULL);
}

/* Opens a block: master precision with `inner`, scout precision with inner == NULL. Returns the
 * number of carriers whose MAC does not hold (0 for an intact block); w is written either way. */
int n4c_open(const n4c_carrier outer[4], const n4c_carrier *inner, uint32_t block, float w[32], uint32_t *epoch)
{
    float v[32];
    uint32_t tell[4], place[4], mask = n4c_sign_mask(block), base = block * 4u;
    int bad = n4c_unstage(outer, base, v, tell, 0);
    if (epoch) *epoch = tell[0] + 3u * tell[1] + 9u * tell[2] + 27u * tell[3];
    if (inner) bad += n4c_unstage(inner, base, v, place, 1);
    n4c_wht32(v);
    for (int i = 0; i < 32; i++) w[i] = ((mask >> i) & 1u) ? -v[i] : v[i];
    return bad;
}

int n4c_selfcheck(void)
{
    float w[32], full[32], scout[32], twice[32];
    n4c_carrier outer[4], inner[4];
    uint32_t epoch = 0;
    double err_full = 0.0, err_scout = 0.0, power = 0.0;
    for (int i = 0; i < 32; i++) { w[i] = (float)((i * 37 + 11) % 64 - 32) / 256.0f; twice[i] = w[i]; }
    n4c_wht32(twice);
    n4c_wht32(twice);
    for (int i = 0; i < 32; i++) if (fabsf(twice[i] - w[i]) > 1e-6f) return 1;
    n4c_seal(w, 9u, 41u, outer, inner);
    if (n4c_open(outer, inner, 9u, full, &epoch) != 0 || epoch != 41u || n4c_open(outer, NULL, 9u, scout, NULL) != 0) return 2;
    for (int i = 0; i < 32; i++) {
        double df = (double)full[i] - (double)w[i], ds = (double)scout[i] - (double)w[i], p = (double)w[i] * (double)w[i];
        err_full += df * df; err_scout += ds * ds; power += p;
    }
    if (!(err_full * 1e6 < power) || !(err_scout * 1e2 < power) || !(err_full * 100.0 < err_scout)) return 3;
    if (n4c_open(outer, inner, 10u, full, NULL) != 8) return 4;
    outer[2].c[1] ^= 0x00000400u;
    if (n4c_open(outer, inner, 9u, full, NULL) != 1) return 5;
    for (int k = 0; k < 4; k++) if ((outer[k].c[0] >> 23) != 0x7Eu || (inner[k].c[2] >> 23) != 0x7Eu) return 6;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, becomes 32 weights, a block index and an epoch.
 * The block is sealed, opened and altered by one bit. y = { MAC failures intact, epoch, block,
 * low 16 bits of the four outer MACs, low 16 bits of the first inner MAC, failures after one bit
 * is altered, failures under the next block index }: all integers. */
int n4c_port(const double *x, int n, double *y, int m)
{
    float w[32], back[32];
    n4c_carrier outer[4], inner[4];
    uint64_t s = 0x510E527FADE682D1u;
    uint32_t epoch = 0;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 32;
    }
    for (int i = 0; i < 32; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        w[i] = (float)((int)((s >> 40) & 0xFFFFu) - 32768) / 65536.0f;
    }
    uint32_t block = (uint32_t)((s >> 20) % 100000u), want = (uint32_t)((s >> 8) & 63u);
    n4c_seal(w, block, want, outer, inner);
    int intact = n4c_open(outer, inner, block, back, &epoch);
    if (intact != 0 || epoch != want) return -2;
    for (int i = 0; i < 32; i++) if (!(fabsf(back[i] - w[i]) < 5e-3f)) return -2;
    int moved = n4c_open(outer, inner, block + 1u, back, NULL);
    double out[N4C_PORT_K] = { intact, epoch, block, outer[0].c[3] & 0xFFFFu, outer[1].c[3] & 0xFFFFu, outer[2].c[3] & 0xFFFFu,
                               outer[3].c[3] & 0xFFFFu, inner[0].c[3] & 0xFFFFu, 0.0, moved };
    inner[(s >> 4) & 3u].c[(s >> 2) & 3u] ^= (uint32_t)1 << (s & 31u);
    out[8] = n4c_open(outer, inner, block, back, NULL);
    if (out[8] != 1.0 || moved != 8) return -2;
    int k = m < N4C_PORT_K ? m : N4C_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
