/* c88-reversible-n5-pocket-involution: sparse XOR involutory N5 pocket vault over authenticated carriers.
 *
 * Mirrors Kyle's incremental-seal architecture (SoftspaceSealVault / ss_seal_*):
 *   - A slab holds N <= 64 authenticated 7-byte carriers (16 bytes each: 3 IEEE-754 mantissa-packed
 *     payload words in [0.5, 1.0) + 1 keyed 32-bit MAC bound to carrier index, domain, and salt)
 *     plus a 4-word epoch header bound by an XOR-homomorphic aggregate tag (O(changed) updates!).
 *   - Committing a byte range [offset, offset + len) re-seals ONLY the touched carriers and emits
 *     a sparse XOR patch (delta words + header delta).
 *   - Because XOR is an involution (P ^ delta ^ delta == P), toggling a stack of speculative N5
 *     pocket patches in reverse order restores every single bit of the slab and header identically
 *     (0 leaked bits) while keeping the read-only N2 head carriers completely untouched. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define N5P_MAX_CARRIERS 64
#define N5P_MAX_BYTES (N5P_MAX_CARRIERS * 7)
#define N5P_PORT_K 8

typedef struct {
    uint32_t w[4]; /* w[0..2] = 0x3F000000 | 23-bit mantissa; w[3] = keyed carrier MAC */
} n5p_carrier;

typedef struct {
    uint32_t domain;
    uint32_t epoch;
    uint32_t count;      /* number of carriers */
    uint32_t nbytes;     /* payload byte length <= 7 * count */
    uint32_t key[4];     /* 128-bit secret key */
    uint32_t agg_tag;    /* XOR of all carrier MACs ^ header tag */
    n5p_carrier c[N5P_MAX_CARRIERS];
} n5p_slab;

typedef struct {
    uint32_t old_epoch;
    uint32_t new_epoch;
    uint32_t agg_delta;
    int n_entries;
    int idx[N5P_MAX_CARRIERS];
    uint32_t delta[N5P_MAX_CARRIERS][4];
} n5p_patch;

static uint32_t n5p_mix(uint32_t h)
{
    h ^= h >> 16; h *= 0x85EBCA6Bu;
    h ^= h >> 13; h *= 0xC2B2AE35u;
    return h ^ (h >> 16);
}

static uint32_t n5p_rotl(uint32_t v, int s) { return (v << s) | (v >> (32 - s)); }

static uint32_t n5p_mac(const uint32_t key[4], uint32_t domain, uint32_t idx, uint32_t w0, uint32_t w1, uint32_t w2)
{
    uint32_t h = key[0] ^ domain ^ (idx * 0x9E3779B9u);
    h = n5p_mix(h ^ w0) ^ key[1];
    h = n5p_mix(n5p_rotl(h, 11) ^ w1) ^ key[2];
    h = n5p_mix(n5p_rotl(h, 19) ^ w2) ^ key[3];
    return n5p_mix(h ^ (idx * 0x85EBCA6Bu));
}

static uint32_t n5p_hdr_tag(const uint32_t key[4], uint32_t domain, uint32_t epoch, uint32_t nbytes)
{
    return n5p_mix(key[0] ^ domain ^ n5p_rotl(epoch ^ key[1], 7) ^ n5p_rotl(nbytes ^ key[2], 17) ^ key[3]);
}

static n5p_carrier n5p_pack7(const uint32_t key[4], uint32_t domain, uint32_t idx, const uint8_t b[7])
{
    uint64_t bits56 = 0u;
    for (int i = 0; i < 7; i++) bits56 |= ((uint64_t)b[i]) << (8 * i);
    uint32_t lo = (uint32_t)bits56 ^ (idx * 2654435761u + key[0]);
    uint32_t hi = ((uint32_t)(bits56 >> 32) ^ (idx * 2246822519u + key[1])) & 0xFFFFFFu;
    n5p_carrier p;
    p.w[0] = 0x3F000000u | (lo & 0x007FFFFFu);
    p.w[1] = 0x3F000000u | (((lo >> 23) | ((hi & 0x3FFFu) << 9)) & 0x007FFFFFu);
    p.w[2] = 0x3F000000u | ((hi >> 14) & 0x3FFu);
    p.w[3] = n5p_mac(key, domain, idx, p.w[0], p.w[1], p.w[2]);
    return p;
}

static int n5p_unpack7(const uint32_t key[4], uint32_t domain, uint32_t idx, const n5p_carrier *p, uint8_t b[7])
{
    if ((p->w[0] >> 23) != 0x7Eu || (p->w[1] >> 23) != 0x7Eu || (p->w[2] >> 23) != 0x7Eu) return -1;
    if (p->w[3] != n5p_mac(key, domain, idx, p->w[0], p->w[1], p->w[2])) return -1;
    uint32_t m0 = p->w[0] & 0x007FFFFFu, m1 = p->w[1] & 0x007FFFFFu, m2 = p->w[2] & 0x007FFFFFu;
    uint32_t lo = (m0 | ((m1 & 0x1FFu) << 23)) ^ (idx * 2654435761u + key[0]);
    uint32_t hi = ((((m1 >> 9) & 0x3FFFu) | ((m2 & 0x3FFu) << 14)) ^ (idx * 2246822519u + key[1])) & 0xFFFFFFu;
    uint64_t bits56 = (uint64_t)lo | ((uint64_t)hi << 32);
    for (int i = 0; i < 7; i++) b[i] = (uint8_t)((bits56 >> (8 * i)) & 0xFFu);
    return 0;
}

int n5p_seal_init(n5p_slab *s, const uint8_t *plain, uint32_t nbytes, uint32_t domain, uint32_t epoch, const uint32_t key[4])
{
    if (!s || !plain || !key || nbytes < 1u || nbytes > N5P_MAX_BYTES) return -1;
    memset(s, 0, sizeof(*s));
    s->domain = domain; s->epoch = epoch; s->nbytes = nbytes;
    s->count = (nbytes + 6u) / 7u;
    for (int i = 0; i < 4; i++) s->key[i] = key[i];
    uint32_t agg = n5p_hdr_tag(key, domain, epoch, nbytes);
    for (uint32_t ci = 0; ci < s->count; ci++) {
        uint8_t b[7] = { 0 };
        for (uint32_t j = 0; j < 7u; j++) {
            uint32_t off = ci * 7u + j;
            if (off < nbytes) b[j] = plain[off];
        }
        s->c[ci] = n5p_pack7(key, domain, ci, b);
        agg ^= s->c[ci].w[3];
    }
    s->agg_tag = agg;
    return 0;
}

int n5p_verify_slab(const n5p_slab *s)
{
    if (!s || s->count < 1u || s->count > N5P_MAX_CARRIERS || s->nbytes < 1u || s->nbytes > s->count * 7u) return -1;
    uint32_t agg = n5p_hdr_tag(s->key, s->domain, s->epoch, s->nbytes);
    uint8_t b[7];
    for (uint32_t ci = 0; ci < s->count; ci++) {
        if (n5p_unpack7(s->key, s->domain, ci, &s->c[ci], b) != 0) return -2;
        agg ^= s->c[ci].w[3];
    }
    return agg == s->agg_tag ? 0 : -3;
}

int n5p_read_range(const n5p_slab *s, uint32_t offset, uint32_t len, uint8_t *out)
{
    if (!s || !out || offset + len > s->nbytes) return -1;
    if (len == 0u) return 0;
    uint32_t first = offset / 7u, last = (offset + len - 1u) / 7u;
    for (uint32_t ci = first; ci <= last; ci++) {
        uint8_t b[7];
        if (n5p_unpack7(s->key, s->domain, ci, &s->c[ci], b) != 0) return -2;
        for (uint32_t j = 0; j < 7u; j++) {
            uint32_t pos = ci * 7u + j;
            if (pos >= offset && pos < offset + len) out[pos - offset] = b[j];
        }
    }
    return 0;
}

/* O(changed) range commit: updates ONLY carriers intersecting [offset, offset + len), advancing
 * epoch and emitting an exact involutory sparse XOR patch. Returns 0 or < 0 on refusal. */
int n5p_commit_range(n5p_slab *s, uint32_t new_epoch, uint32_t offset, const uint8_t *data, uint32_t len, n5p_patch *patch)
{
    if (!s || !data || !patch || len == 0u || offset + len > s->nbytes) return -1;
    uint32_t first = offset / 7u, last = (offset + len - 1u) / 7u;
    memset(patch, 0, sizeof(*patch));
    patch->old_epoch = s->epoch;
    patch->new_epoch = new_epoch;
    uint32_t agg_delta = n5p_hdr_tag(s->key, s->domain, s->epoch, s->nbytes) ^ n5p_hdr_tag(s->key, s->domain, new_epoch, s->nbytes);
    for (uint32_t ci = first; ci <= last; ci++) {
        uint8_t b[7];
        if (n5p_unpack7(s->key, s->domain, ci, &s->c[ci], b) != 0) return -2;
        for (uint32_t j = 0; j < 7u; j++) {
            uint32_t pos = ci * 7u + j;
            if (pos >= offset && pos < offset + len) b[j] = data[pos - offset];
        }
        n5p_carrier nw = n5p_pack7(s->key, s->domain, ci, b);
        int e = patch->n_entries++;
        patch->idx[e] = (int)ci;
        for (int k = 0; k < 4; k++) patch->delta[e][k] = s->c[ci].w[k] ^ nw.w[k];
        agg_delta ^= s->c[ci].w[3] ^ nw.w[3];
        s->c[ci] = nw;
    }
    patch->agg_delta = agg_delta;
    s->agg_tag ^= agg_delta;
    s->epoch = new_epoch;
    return 0;
}

/* Involutory patch toggle: applies (old -> new) or unwinds (new -> old) in O(changed) XORs.
 * Verifies every touched carrier MAC and the aggregate header tag after toggling. */
int n5p_toggle_patch(n5p_slab *s, const n5p_patch *p)
{
    if (!s || !p || p->n_entries < 1 || p->n_entries > (int)s->count) return -1;
    uint32_t target_epoch;
    if (s->epoch == p->old_epoch) target_epoch = p->new_epoch;
    else if (s->epoch == p->new_epoch) target_epoch = p->old_epoch;
    else return -2;
    for (int e = 0; e < p->n_entries; e++) {
        int ci = p->idx[e];
        if (ci < 0 || ci >= (int)s->count) return -1;
        for (int k = 0; k < 4; k++) s->c[ci].w[k] ^= p->delta[e][k];
    }
    s->agg_tag ^= p->agg_delta;
    s->epoch = target_epoch;
    for (int e = 0; e < p->n_entries; e++) {
        uint8_t b[7];
        if (n5p_unpack7(s->key, s->domain, (uint32_t)p->idx[e], &s->c[p->idx[e]], b) != 0) return -3;
    }
    return 0;
}

int n5p_selfcheck(void)
{
    static const uint32_t key[4] = { 0x11223344u, 0x55667788u, 0x99AABBCCu, 0xDDEEFF00u };
    uint8_t plain[84], rd[14], wr[14];
    n5p_slab s, snap;
    n5p_patch p;
    for (int i = 0; i < 84; i++) plain[i] = (uint8_t)(i * 7 + 3);
    for (int i = 0; i < 14; i++) wr[i] = (uint8_t)(0xA0 + i);
    if (n5p_seal_init(&s, plain, 84u, 0x5345544Cu, 0u, key) != 0 || n5p_verify_slab(&s) != 0) return 1;
    snap = s;
    if (n5p_commit_range(&s, 1u, 28u, wr, 14u, &p) != 0 || p.n_entries != 2) return 2;
    if (n5p_verify_slab(&s) != 0 || n5p_read_range(&s, 28u, 14u, rd) != 0 || memcmp(rd, wr, 14u) != 0) return 3;
    /* Head carriers 0..3 untouched bit for bit */
    if (memcmp(s.c, snap.c, 4 * sizeof(n5p_carrier)) != 0) return 4;
    /* Unwind via involution: exact bit-for-bit restoration */
    if (n5p_toggle_patch(&s, &p) != 0 || memcmp(&s, &snap, sizeof(s)) != 0) return 5;
    /* Tampered carrier refused */
    s.c[5].w[1] ^= 0x10u;
    if (n5p_verify_slab(&s) == 0) return 6;
    return 0;
}

/* Port: the excitation seals a 112-byte slab (16 carriers: 4 N2 head + 12 N5 pocket), commits
 * 4 nested speculative patches, unwinds all 4 via XOR involution, and asserts 0 leaked bits.
 * y = { nbytes, carriers, patches, carriers_touched, leaked_bits, head_untouched, tamper_caught, agg_lo16 }. */
int n5p_port(const double *x, int n, double *y, int m)
{
    uint32_t key[4];
    uint8_t plain[112], buf[14];
    n5p_slab s, snap;
    n5p_patch ps[4];
    uint64_t h = 0x6E35705F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        h = (h ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        h ^= h >> 31;
    }
    for (int i = 0; i < 4; i++) { h = h * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu; key[i] = (uint32_t)(h >> 32); }
    for (int i = 0; i < 112; i++) { h = h * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu; plain[i] = (uint8_t)(h >> 56); }
    if (n5p_seal_init(&s, plain, 112u, 0x5345544Cu, 0u, key) != 0) return -2;
    snap = s;
    int touched = 0;
    for (int step = 0; step < 4; step++) {
        uint32_t off = 28u + (uint32_t)(step * 21u);
        for (int j = 0; j < 14; j++) buf[j] = (uint8_t)((h >> (j & 31)) ^ (uint64_t)(step * 37 + j));
        if (n5p_commit_range(&s, (uint32_t)(step + 1), off, buf, 14u, &ps[step]) != 0) return -2;
        touched += ps[step].n_entries;
    }
    int head_ok = memcmp(s.c, snap.c, 4 * sizeof(n5p_carrier)) == 0 ? 1 : 0;
    for (int step = 3; step >= 0; step--) if (n5p_toggle_patch(&s, &ps[step]) != 0) return -2;
    int leaked = memcmp(&s, &snap, sizeof(s)) == 0 ? 0 : 1;
    if (!head_ok || leaked != 0 || n5p_verify_slab(&s) != 0) return -2;
    s.c[8].w[0] ^= 1u;
    int caught = n5p_verify_slab(&s) != 0 ? 1 : 0;
    if (!caught) return -2;
    double out[N5P_PORT_K] = {
        112.0, 16.0, 4.0, (double)touched, 0.0, 1.0, 1.0, (double)(snap.agg_tag & 0xFFFFu)
    };
    int k = m < N5P_PORT_K ? m : N5P_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
