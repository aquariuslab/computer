/* clock_gettime / CLOCK_MONOTONIC under -std=c11 (glibc, musl, Darwin); set before the first header */
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#include "softspace_universal_substrate.h"
#include "softspace_ct.h"

#include <limits.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

_Static_assert(sizeof(SsCarrier16) == 16, "Pass-H carriers occupy 16 bytes");
_Static_assert(sizeof(SsBranchRoot) <= 48, "SsBranchRoot fits in <= 48 bytes");
_Static_assert(sizeof(SsBranch) <= 48, "SsBranch fits in <= 48 bytes");
_Static_assert(sizeof(SsReconBasis) <= 32, "SsReconBasis fits in <= 32 bytes");
_Static_assert(INT32_MIN == -INT32_MAX - 1, "two's-complement state words");

/* ── Constant-Time Boundary Primitives (shared header-only core in softspace_ct.h) ── */

int ss_ct_memeq(const void *a, const void *b, size_t n) {
    if (n == 0) return 1;
    if (!a || !b) return 0;
    return ss_ct_memeq_impl(a, b, n);
}

void ss_secure_zero(void *p, size_t n) {
    if (p && n) ss_secure_zero_impl(p, n);
}

/* Branchless 32-bit equality: 1 iff a == b, with a redundant complemented comparison. */
static inline int ss_ct_eq32(uint32_t a, uint32_t b) {
    volatile uint32_t d1 = a ^ b;
    volatile uint32_t d2 = ~a ^ ~b;
    uint32_t x = d1 | d2;
    return (int)(((x | (0u - x)) >> 31) ^ 1u);
}

/* Checked size arithmetic for binary decoders: 1 on success, 0 on zero factor or overflow. */
static int ss_grid_cells(uint32_t gx, uint32_t gy, uint32_t gz, size_t *out) {
    if (!gx || !gy || !gz) return 0;
    uint64_t plane = (uint64_t)gx * (uint64_t)gy;          /* < 2^64 */
    if (plane > UINT64_MAX / (uint64_t)gz) return 0;
    uint64_t n = plane * (uint64_t)gz;
    if (n > (uint64_t)(SIZE_MAX / 2u)) return 0;
    *out = (size_t)n;
    return 1;
}

/* ── Pass-H Carrier Primitives & SipHash-2-4 Anti-Splice Macrostate Hash ──── */

enum {
    SS_PREFIX = 0x3f000000u,
    SS_MANTISSA = 0x007fffffu
};

static inline uint32_t ss_ror32(uint32_t x, unsigned n) {
    return (x >> n) | (x << (32u - n));
}

static inline uint64_t ss_rol64(uint64_t x, unsigned n) {
    return (x << n) | (x >> (64u - n));
}

static uint32_t ss_arx_mac32(uint32_t m0, uint32_t m1, uint32_t m2,
                             uint32_t idx, uint32_t key) {
    uint32_t a = m0 ^ (key + 0x9e3779b9u);
    uint32_t b = m1 ^ (idx * 2654435761u + 0x85ebca6bu);
    uint32_t c = m2 ^ ((key ^ idx) * 2246822519u + 0xc2b2ae35u);
    a += b; c = ss_ror32(c ^ a, 13);
    b += c; a = ss_ror32(a ^ b, 7);
    c += a; b = ss_ror32(b ^ c, 17);
    a += b; c = ss_ror32(c ^ a, 11);
    return (a ^ b ^ c) * 0x27d4eb2fu;
}

static SsCarrier16 ss_pack_carrier(uint64_t bits56, uint32_t trit,
                                   uint32_t idx, uint32_t key) {
    uint32_t lo = (uint32_t)bits56 ^ (idx * 2654435761u + 0x9e3779b9u);
    uint32_t hi = ((uint32_t)(bits56 >> 32) ^ (idx * 2246822519u + 0x85ebca6bu)) & 0xffffffu;
    uint32_t parity = (lo ^ hi ^ (trit * 0x5a5u)) & 0x7ffu;
    uint32_t a = lo & SS_MANTISSA;
    uint32_t b = (lo >> 23) | ((hi & 0x3fffu) << 9);
    uint32_t c = (hi >> 14) | ((trit & 3u) << 10) | (parity << 12);
    SsCarrier16 p = {{
        SS_PREFIX | a,
        SS_PREFIX | b,
        SS_PREFIX | c,
        ss_arx_mac32(a, b, c, idx, key)
    }};
    return p;
}

static uint64_t ss_extract_carrier(SsCarrier16 p, uint32_t idx) {
    uint32_t a = p.w[0] & SS_MANTISSA;
    uint32_t b = p.w[1] & SS_MANTISSA;
    uint32_t c = p.w[2] & SS_MANTISSA;
    uint32_t lo = (a | (b << 23)) ^ (idx * 2654435761u + 0x9e3779b9u);
    uint32_t hi = ((b >> 9) | ((c & 1023u) << 14)) ^ (idx * 2246822519u + 0x85ebca6bu);
    return (uint64_t)lo | ((uint64_t)(hi & 0xffffffu) << 32);
}

static int ss_valid_carrier(SsCarrier16 p, uint32_t trit,
                            uint32_t idx, uint32_t key) {
    uint32_t a = p.w[0] & SS_MANTISSA;
    uint32_t b = p.w[1] & SS_MANTISSA;
    uint32_t c = p.w[2] & SS_MANTISSA;
    uint32_t lo = a | (b << 23);
    uint32_t hi = (b >> 9) | ((c & 1023u) << 14);
    /* Every field difference is OR-accumulated; no branch depends on which field differs. */
    uint32_t diff = ((p.w[0] & ~(uint32_t)SS_MANTISSA) ^ (uint32_t)SS_PREFIX)
                  | ((p.w[1] & ~(uint32_t)SS_MANTISSA) ^ (uint32_t)SS_PREFIX)
                  | ((p.w[2] & ~(uint32_t)SS_MANTISSA) ^ (uint32_t)SS_PREFIX)
                  | (((c >> 10) & 3u) ^ trit)
                  | ((c >> 12) ^ ((lo ^ hi ^ (trit * 0x5a5u)) & 2047u))
                  | (p.w[3] ^ ss_arx_mac32(a, b, c, idx, key));
    return ss_ct_eq32(diff, 0u);
}

static inline SsCarrier16 ss_xor_carrier(SsCarrier16 a, SsCarrier16 b) {
    for (int i = 0; i < 4; ++i) a.w[i] ^= b.w[i];
    return a;
}

typedef struct {
    uint64_t a, b, c, d, bytes;
} SsSipHash;

static SsSipHash ss_hash_start(uint32_t key) {
    uint64_t k0 = ((uint64_t)key << 32) | (key ^ 0xa511e9b3u);
    uint64_t k1 = ((uint64_t)(key ^ 0x63d83595u) << 32) | (key * 0x9e3779b9u);
    SsSipHash h = {
        k0 ^ UINT64_C(0x736f6d6570736575),
        k1 ^ UINT64_C(0x646f72616e646f6d),
        k0 ^ UINT64_C(0x6c7967656e657261),
        k1 ^ UINT64_C(0x7465646279746573),
        0
    };
    return h;
}

static void ss_hash_round(SsSipHash *h) {
    h->a += h->b; h->b = ss_rol64(h->b, 13) ^ h->a; h->a = ss_rol64(h->a, 32);
    h->c += h->d; h->d = ss_rol64(h->d, 16) ^ h->c;
    h->a += h->d; h->d = ss_rol64(h->d, 21) ^ h->a;
    h->c += h->b; h->b = ss_rol64(h->b, 17) ^ h->c; h->c = ss_rol64(h->c, 32);
}

static void ss_hash_word(SsSipHash *h, uint64_t w) {
    h->d ^= w;
    ss_hash_round(h);
    ss_hash_round(h);
    h->a ^= w;
    h->bytes += 8;
}

static uint64_t ss_hash_finish(SsSipHash h) {
    ss_hash_word(&h, h.bytes << 56);
    h.c ^= 0xff;
    for (int i = 0; i < 4; ++i) ss_hash_round(&h);
    return h.a ^ h.b ^ h.c ^ h.d;
}

static void ss_hash_carrier(SsSipHash *h, SsCarrier16 p) {
    ss_hash_word(h, (uint64_t)p.w[0] | ((uint64_t)p.w[1] << 32));
    ss_hash_word(h, (uint64_t)p.w[2] | ((uint64_t)p.w[3] << 32));
}

static SsSipHash ss_page_hash(const SsVault *v, uint32_t epoch) {
    SsSipHash h = ss_hash_start(v->key);
    ss_hash_word(&h, (uint64_t)v->domain | ((uint64_t)epoch << 32));
    ss_hash_word(&h, (uint64_t)v->nbytes);
    return h;
}

static uint32_t ss_page_key(uint32_t key, uint32_t domain, uint32_t epoch) {
    return ss_arx_mac32(domain, epoch, 0x5641554cu, 0, key);
}

static void ss_make_header(const SsVault *v, uint32_t epoch,
                           uint64_t tag, SsCarrier16 h[3]) {
    uint32_t key = ss_page_key(v->key, v->domain, epoch) ^ 0x438461c5u;
    h[0] = ss_pack_carrier((uint64_t)v->nbytes | ((uint64_t)(v->domain & 0xffffffu) << 32), 2, 0, key);
    h[1] = ss_pack_carrier((uint64_t)(v->domain >> 24) | ((uint64_t)epoch << 8) | ((tag & 65535u) << 40), 2, 1, key);
    h[2] = ss_pack_carrier((tag >> 16) | (UINT64_C(1) << 48), 2, 2, key);
}

static size_t ss_group_count(size_t n) { return n / 7u + (n % 7u != 0u); }
static int ss_size_valid(size_t n) { return n > 0 && n <= UINT32_MAX && ss_group_count(n) <= SIZE_MAX / 16u; }
static int ss_vault_shape(const SsVault *v, size_t n) {
    return v && ss_size_valid(n) && n == v->nbytes && ss_group_count(n) == v->count
        && v->particles && v->scratch;
}

static uint64_t ss_load_payload7(const uint8_t *p, size_t n) {
    uint64_t x = 0;
    for (size_t i = 0; i < n; ++i) x |= (uint64_t)p[i] << (i * 8u);
    return x;
}

static void ss_store_payload7(uint8_t *p, size_t n, uint64_t x) {
    for (size_t i = 0; i < n; ++i) p[i] = (uint8_t)(x >> (i * 8u));
}

static size_t ss_group_len(size_t n, size_t i) {
    size_t left = n - 7u * i;
    return left < 7u ? left : 7u;
}

static void ss_materialize(SsVault *v, uint32_t epoch, const uint8_t *data,
                           SsCarrier16 *out, SsCarrier16 header[3], int as_delta) {
    uint32_t key = ss_page_key(v->key, v->domain, epoch);
    SsSipHash h = ss_page_hash(v, epoch);
    for (size_t i = 0; i < v->count; ++i) {
        SsCarrier16 p = ss_pack_carrier(ss_load_payload7(data + 7u * i, ss_group_len(v->nbytes, i)), 0, (uint32_t)i, key);
        ss_hash_carrier(&h, p);
        out[i] = as_delta ? ss_xor_carrier(v->particles[i], p) : p;
    }
    ss_make_header(v, epoch, ss_hash_finish(h), header);
    v->traffic.logical_written += v->nbytes;
    v->traffic.carrier_written += (v->count + 3u) * 16u;
    if (as_delta) v->traffic.carrier_read += v->count * 16u;
}

static int ss_authentic(SsVault *v, uint32_t epoch, const SsCarrier16 header[3],
                        const SsCarrier16 *delta) {
    uint32_t key = ss_page_key(v->key, v->domain, epoch);
    SsSipHash h = ss_page_hash(v, epoch);
    /* Full pass over every carrier: running time is independent of where an altered carrier
     * sits. Validity is AND-accumulated and the macrostate header is compared in constant time. */
    volatile uint32_t all_valid = 1u;
    for (size_t i = 0; i < v->count; ++i) {
        SsCarrier16 p = v->particles[i];
        if (delta) p = ss_xor_carrier(p, delta[i]);
        all_valid &= (uint32_t)ss_valid_carrier(p, 0, (uint32_t)i, key);
        ss_hash_carrier(&h, p);
    }
    SsCarrier16 expected[3];
    ss_make_header(v, epoch, ss_hash_finish(h), expected);
    v->traffic.carrier_read += v->count * 16u * (delta ? 2u : 1u) + sizeof(expected);
    uint32_t header_ok = (uint32_t)ss_ct_memeq_impl(header, expected, sizeof(expected));
    /* Redundant decision: both conditions are re-read before the verdict (glitch check). */
    uint32_t verdict = all_valid & header_ok;
    uint32_t recheck = (uint32_t)all_valid & (uint32_t)ss_ct_memeq_impl(expected, header, sizeof(expected));
    ss_secure_zero_impl(&h, sizeof(h));
    ss_secure_zero_impl(expected, sizeof(expected));
    ss_secure_zero_impl(&key, sizeof(key));
    return (int)(verdict & recheck);
}

int ss_vault_init(SsVault *v, const void *data, size_t n, uint32_t domain,
                  uint32_t epoch, uint32_t key) {
    if (!v || !data || !ss_size_valid(n) || v->particles || v->scratch) return 0;
    SsVault next;
    memset(&next, 0, sizeof(next));
    next.count = ss_group_count(n);
    next.nbytes = n;
    next.domain = domain;
    next.epoch = epoch;
    next.key = key;
    next.particles = malloc(next.count * sizeof(*next.particles));
    next.scratch = malloc(next.count * sizeof(*next.scratch));
    if (!next.particles || !next.scratch) {
        ss_vault_free(&next);
        return 0;
    }
    ss_materialize(&next, epoch, (const uint8_t *)data, next.particles, next.header, 0);
    *v = next;
    return 1;
}

void ss_vault_free(SsVault *v) {
    if (!v) return;
    /* Scrub carrier slabs before releasing them (count is the allocation length in carriers). */
    if (v->scratch) ss_secure_zero_impl(v->scratch, v->count * sizeof(*v->scratch));
    if (v->particles) ss_secure_zero_impl(v->particles, v->count * sizeof(*v->particles));
    free(v->scratch);
    free(v->particles);
    ss_secure_zero_impl(v, sizeof(*v));
}

int ss_vault_read(SsVault *v, uint32_t expected_epoch, void *out, size_t n) {
    if (!out || !ss_vault_shape(v, n) || v->epoch != expected_epoch || !ss_authentic(v, expected_epoch, v->header, NULL)) {
        return 0;
    }
    uint8_t *dst = (uint8_t *)out;
    for (size_t i = 0; i < v->count; ++i) {
        ss_store_payload7(dst + 7u * i, ss_group_len(n, i), ss_extract_carrier(v->particles[i], (uint32_t)i));
    }
    v->traffic.logical_read += n;
    v->traffic.carrier_read += v->count * 16u;
    return 1;
}

static void ss_publish(SsVault *v, const SsCarrier16 *delta,
                       const SsCarrier16 header[3], uint32_t epoch) {
    for (size_t i = 0; i < v->count; ++i) {
        v->particles[i] = ss_xor_carrier(v->particles[i], delta[i]);
    }
    memcpy(v->header, header, sizeof(v->header));
    v->epoch = epoch;
    v->traffic.carrier_read += v->count * 32u + sizeof(v->header);
    v->traffic.carrier_written += v->count * 16u + sizeof(v->header);
}

int ss_vault_commit(SsVault *v, uint32_t from_epoch, uint32_t to_epoch,
                    const void *data, size_t n) {
    if (!data || !ss_vault_shape(v, n) || v->epoch != from_epoch || !ss_authentic(v, from_epoch, v->header, NULL)) {
        return 0;
    }
    SsCarrier16 next[3];
    ss_materialize(v, to_epoch, (const uint8_t *)data, v->scratch, next, 1);
    ss_publish(v, v->scratch, next, to_epoch);
    return 1;
}

int ss_patch_make(SsVault *v, SsPatch *p, uint32_t from_epoch, uint32_t to_epoch,
                  const void *data, size_t n) {
    if (!p || p->delta || !data || !ss_vault_shape(v, n) || v->epoch != from_epoch
        || !ss_authentic(v, from_epoch, v->header, NULL)) {
        return 0;
    }
    SsPatch next;
    memset(&next, 0, sizeof(next));
    next.delta = malloc(v->count * sizeof(*next.delta));
    if (!next.delta) return 0;
    next.nbytes = n;
    next.count = v->count;
    next.domain = v->domain;
    next.from_epoch = from_epoch;
    next.to_epoch = to_epoch;
    memcpy(next.before, v->header, sizeof(next.before));
    ss_materialize(v, to_epoch, (const uint8_t *)data, next.delta, next.after, 1);
    *p = next;
    return 1;
}

int ss_patch_toggle(SsVault *v, const SsPatch *p) {
    if (!p || !p->delta || !ss_vault_shape(v, p->nbytes) || v->count != p->count || v->domain != p->domain) {
        return 0;
    }
    const SsCarrier16 *target;
    uint32_t epoch;
    if (v->epoch == p->from_epoch && ss_ct_memeq_impl(v->header, p->before, sizeof(v->header))) {
        target = p->after;
        epoch = p->to_epoch;
    } else if (v->epoch == p->to_epoch && ss_ct_memeq_impl(v->header, p->after, sizeof(v->header))) {
        target = p->before;
        epoch = p->from_epoch;
    } else {
        return 0;
    }
    if (!ss_authentic(v, v->epoch, v->header, NULL) || !ss_authentic(v, epoch, target, p->delta)) {
        return 0;
    }
    ss_publish(v, p->delta, target, epoch);
    return 1;
}

void ss_patch_free(SsPatch *p) {
    if (!p) return;
    if (p->delta) ss_secure_zero_impl(p->delta, p->count * sizeof(*p->delta));
    free(p->delta);
    ss_secure_zero_impl(p, sizeof(*p));
}

static __attribute__((noinline)) int ss_observe_block(const SsCarrier16 *p, uint8_t *dst,
                                                      size_t n, uint32_t first, uint32_t key) {
    size_t count = ss_group_count(n);
    for (size_t j = 0; j < count; ++j) {
        uint32_t idx = first + (uint32_t)j;
        if (!ss_valid_carrier(p[j], 1, idx, key)) return 0;
        ss_store_payload7(dst + 7u * j, ss_group_len(n, j), ss_extract_carrier(p[j], idx));
    }
    return 1;
}

int ss_observe_ring(uint8_t *buf, size_t n, uint32_t domain, uint32_t epoch,
                    uint32_t key, SsTraffic *traffic) {
    enum { BLOCK = 512 };
    if (!buf || !ss_size_valid(n)) return 0;
    SsCarrier16 ring[BLOCK];
    uint32_t k = ss_page_key(key, domain, epoch) ^ (uint32_t)n;
    size_t start = 0;
    while (start < n) {
        size_t bytes = n - start;
        if (bytes > 7u * BLOCK) bytes = 7u * BLOCK;
        size_t count = ss_group_count(bytes);
        uint32_t first = (uint32_t)(start / 7u);
        for (size_t j = 0; j < count; ++j) {
            ring[j] = ss_pack_carrier(ss_load_payload7(buf + start + 7u * j, ss_group_len(bytes, j)), 1, first + (uint32_t)j, k);
        }
        if (!ss_observe_block(ring, buf + start, bytes, first, k)) return 0;
        if (traffic) {
            traffic->logical_read += bytes;
            traffic->logical_written += bytes;
            traffic->carrier_read += 16u * count;
            traffic->carrier_written += 16u * count;
        }
        start += bytes;
    }
    return 1;
}

/* ── 2. Nested Two-Carrier N5 Speculative Branch Mounting ──────────────────── */

int ss_branch_root_init(SsBranchRoot *root, uint64_t word, uint32_t key) {
    if (!root) return 0;
    root->key = key;
    root->p[0] = ss_pack_carrier(word & UINT64_C(0x00ffffffffffffff), 2, 0, key);
    root->p[1] = ss_pack_carrier(word >> 56, 2, 1, key);
    return 1;
}

int ss_branch_read_root(const SsBranchRoot *root, uint64_t *word) {
    if (!root || !word) return 0;
    if (!(ss_valid_carrier(root->p[0], 2, 0, root->key) & ss_valid_carrier(root->p[1], 2, 1, root->key))) {
        return 0;
    }
    uint64_t hi = ss_extract_carrier(root->p[1], 1);
    if (hi > 255u) return 0;
    *word = ss_extract_carrier(root->p[0], 0) | (hi << 56);
    return 1;
}

static uint32_t ss_trial_tag(const SsBranchRoot *root, uint32_t id, uint64_t word) {
    return ss_arx_mac32((uint32_t)word, (uint32_t)(word >> 32),
                        root->p[0].w[3] ^ root->p[1].w[3], id, root->key);
}

int ss_branch_open(const SsBranchRoot *root, uint64_t xor_delta, uint32_t id, SsBranch *b) {
    uint64_t base;
    if (!b || !ss_branch_read_root(root, &base)) return 0;
    uint64_t word = base ^ xor_delta;
    SsBranchRoot proposal;
    if (!ss_branch_root_init(&proposal, word, root->key)) return 0;
    for (unsigned i = 0; i < 2; ++i) {
        b->overlay[i] = ss_xor_carrier(proposal.p[i], root->p[i]);
    }
    b->id = id;
    b->tag = ss_trial_tag(root, id, word);
    b->live = 1;
    return 1;
}

static int ss_open_view(const SsBranchRoot *root, const SsBranch *b,
                        SsBranchRoot *view, uint64_t *word) {
    uint64_t base;
    if (!b || !b->live || !ss_branch_read_root(root, &base)) return 0;
    view->key = root->key;
    for (unsigned i = 0; i < 2; ++i) {
        view->p[i] = ss_xor_carrier(root->p[i], b->overlay[i]);
    }
    return ss_branch_read_root(view, word) && ss_ct_eq32(b->tag, ss_trial_tag(root, b->id, *word));
}

int ss_branch_value(const SsBranchRoot *root, const SsBranch *b, uint64_t *word) {
    SsBranchRoot view;
    uint64_t proposal;
    if (!word || !ss_open_view(root, b, &view, &proposal)) return 0;
    *word = proposal;
    return 1;
}

int ss_branch_mount(const SsBranchRoot *root, const SsBranch *parent, SsBranchRoot *nested) {
    uint64_t word;
    if (!nested || nested == root || !ss_branch_value(root, parent, &word)) return 0;
    uint32_t key = ss_arx_mac32(root->key, parent->id, parent->tag, 0x4e355049u, 0x534f4654u);
    return ss_branch_root_init(nested, word, key);
}

int ss_branch_close(const SsBranchRoot *root, SsBranch *b) {
    SsBranchRoot view;
    uint64_t word;
    if (!ss_open_view(root, b, &view, &word)) return 0;
    for (unsigned i = 0; i < 2; ++i) {
        view.p[i] = ss_xor_carrier(view.p[i], b->overlay[i]);
    }
    int same = ss_ct_memeq_impl(view.p, root->p, sizeof(view.p));
    ss_secure_zero_impl(&view, sizeof(view));
    if (!same) return 0;
    ss_secure_zero_impl(b, sizeof(*b));
    return 1;
}

int ss_branch_commit(SsBranchRoot *root, SsBranch *b) {
    uint64_t winner;
    if (!b || !ss_branch_value(root, b, &winner) || !ss_branch_close(root, b)) return 0;
    SsBranchRoot next;
    ss_branch_root_init(&next, winner, root->key);
    volatile SsCarrier16 overlay[2];
    for (int i = 0; i < 2; ++i) overlay[i] = ss_xor_carrier(root->p[i], next.p[i]);
    for (int i = 0; i < 2; ++i) {
        SsCarrier16 ov = overlay[i];
        root->p[i] = ss_xor_carrier(root->p[i], ov);
    }
    ss_secure_zero_impl((void *)overlay, sizeof(overlay));
    ss_secure_zero_impl(&next, sizeof(next));
    return 1;
}

/* ── 3. Pairwise-Odd Reversible Integer Lattice & 10^15+ Procedural Probes ── */

enum { SS_SUBSTEPS = 2, SS_HEIGHT_BITS = 22 };
#define SS_HEIGHT_SCALE (UINT32_C(1) << SS_HEIGHT_BITS)

static inline uint64_t ss_splitmix64(uint64_t x) {
    x += UINT64_C(0x9e3779b97f4a7c15);
    x = (x ^ (x >> 30)) * UINT64_C(0xbf58476d1ce4e5b9);
    x = (x ^ (x >> 27)) * UINT64_C(0x94d049bb133111eb);
    return x ^ (x >> 31);
}

static inline int32_t ss_word_i32(uint32_t bits) {
    int32_t r;
    memcpy(&r, &bits, sizeof(r));
    return r;
}

static inline int ss_clamp_i(int x, int n) {
    return x < 0 ? 0 : (x >= n ? n - 1 : x);
}

int ss_lattice_init(SsLattice *lat, uint32_t nx, uint32_t nz,
                    uint64_t population, uint64_t seed) {
    if (!lat || nx < 4 || nz < 4 || nx > 8192 || nz > 8192 || population == 0) return 0;
    memset(lat, 0, sizeof(*lat));
    uint32_t cells = nx * nz;
    lat->nx = nx;
    lat->nz = nz;
    lat->cells = cells;
    lat->population = population;
    lat->seed = seed;
    lat->potential = calloc(cells, sizeof(int32_t));
    lat->momentum = calloc(cells, sizeof(int32_t));
    if (!lat->potential || !lat->momentum) {
        ss_lattice_free(lat);
        return 0;
    }

    const double cell_m = 1.0 / (double)nz;
    const double phase = (double)(ss_splitmix64(seed) >> 40) * (6.283185307179586 / 16777216.0);
    const double cx = 0.61 + 0.045 * cos(phase);
    const double cz = 0.62 + 0.040 * sin(phase);

    for (uint32_t z = 0; z < nz; ++z) {
        for (uint32_t x = 0; x < nx; ++x) {
            double X = ((double)x + 0.5) * cell_m;
            double Z = ((double)z + 0.5) * cell_m;
            double bend = X + 0.085 * sin(5.0 * Z + 0.3) - 0.52;
            double r = hypot(X - cx, Z - cz);
            double fan = 0.065 * exp(-(bend * bend) / (0.070 * 0.070))
                       - 0.030 * exp(-((bend + 0.10) * (bend + 0.10)) / (0.085 * 0.085));
            double ring = 0.036 * exp(-((r - 0.205) * (r - 0.205)) / (0.047 * 0.047))
                        - 0.022 * exp(-((r - 0.132) * (r - 0.132)) / (0.050 * 0.050));
            double swell = 0.018 * cos(7.2 * X - 5.0 * Z + 0.27 * phase)
                         + 0.009 * cos(12.0 * X + 11.2 * Z - 0.13 * phase);
            double ripples = 0.0060 * cos(28.0 * X + 21.0 * Z + phase)
                           + 0.0035 * cos(45.0 * X - 24.0 * Z);
            double h = 0.285 + fan + ring + swell + ripples;
            lat->potential[z * nx + x] = (int32_t)llround(h * (double)SS_HEIGHT_SCALE);
        }
    }

    /* Pairwise equal-and-opposite initial impulses keep total momentum identically 0 */
    for (uint32_t z = 0; z < nz; ++z) {
        for (uint32_t x = 0; x < nx; ++x) {
            uint32_t i = z * nx + x;
            int32_t imp = (lat->potential[i] - (int32_t)(0.285 * (double)SS_HEIGHT_SCALE)) / 3;
            if (x + 1u < nx) {
                lat->momentum[i] -= imp;
                lat->momentum[i + 1u] += imp;
            }
            if (z + 1u < nz) {
                lat->momentum[i] -= imp / 5;
                lat->momentum[i + nx] += imp / 5;
            }
        }
    }
    return 1;
}

void ss_lattice_free(SsLattice *lat) {
    if (!lat) return;
    free(lat->potential);
    free(lat->momentum);
    memset(lat, 0, sizeof(*lat));
}

static inline uint32_t ss_odd_flux(int32_t neighbor, int32_t center) {
    return (uint32_t)(((int64_t)neighbor - (int64_t)center) / 4);
}

/* Flux is odd even at INT32_MIN/MAX: widen only the difference and truncate
 * toward zero. Count each edge once. The next column consumes -west, and
 * the opposite vertical contribution goes straight into the row below.
 * Potentials stay fixed throughout the kick. Momentum wraps modulo 2^32. */
static inline void ss_kick_pair(const int32_t *h, int32_t *p, uint32_t i, uint32_t south,
                                uint32_t delta, int forward) {
    if (south) {
        uint32_t f = ss_odd_flux(h[i + south], h[i]);
        uint32_t next = (uint32_t)p[i + south];
        p[i + south] = ss_word_i32(forward ? next - f : next + f);
        delta += f;
    }
    uint32_t old = (uint32_t)p[i];
    p[i] = ss_word_i32(forward ? old + delta : old - delta);
}

static void ss_kick(SsLattice *lat, int forward) {
    const int32_t *h = lat->potential;
    int32_t *p = lat->momentum;
    const uint32_t nx = lat->nx, nz = lat->nz;
    if (!nx) return;
    for (uint32_t z = 0; z < nz; ++z) {
        uint32_t row = z * nx;
        uint32_t south = z + 1u < nz ? nx : 0;
        uint32_t west = 0;
        for (uint32_t x = 0; x + 1u < nx; ++x) {
            uint32_t i = row + x;
            uint32_t east = ss_odd_flux(h[i + 1u], h[i]);
            ss_kick_pair(h, p, i, south, east - west, forward);
            west = east;
        }
        ss_kick_pair(h, p, row + nx - 1u, south, 0u - west, forward);
    }
}

static void ss_drift(SsLattice *lat, int forward) {
    for (uint32_t i = 0; i < lat->cells; ++i) {
        uint32_t h = (uint32_t)lat->potential[i];
        uint32_t p = (uint32_t)lat->momentum[i];
        lat->potential[i] = ss_word_i32(forward ? h + p : h - p);
    }
}

/* Keep one copy of both step directions, including in the dataset builder. */
#if defined(__clang__) || defined(__GNUC__)
__attribute__((noinline))
#endif
void ss_lattice_step(SsLattice *lat, int direction) {
    if (!lat || !lat->potential || !lat->momentum || (direction != 1 && direction != -1)) return;
    int fwd = direction > 0;
    for (int sub = 0; sub < SS_SUBSTEPS; ++sub) {
        if (fwd) {
            ss_kick(lat, 1);
            ss_drift(lat, 1);
        } else {
            ss_drift(lat, 0);
            ss_kick(lat, 0);
        }
    }
    lat->epoch = (uint32_t)((int64_t)lat->epoch + direction);
}

static int ss_lattice_ready(const SsLattice *lat) {
    return lat && lat->potential && lat->momentum && lat->nx >= 4u && lat->nz >= 4u
        && lat->cells == lat->nx * lat->nz && lat->population != 0u;
}

int64_t ss_lattice_total_momentum(const SsLattice *lat) {
    if (!ss_lattice_ready(lat)) return 0;
    int64_t sum = 0;
    for (uint32_t i = 0; i < lat->cells; ++i) sum += lat->momentum[i];
    return sum;
}

int64_t ss_lattice_total_potential(const SsLattice *lat) {
    if (!ss_lattice_ready(lat)) return 0;
    int64_t sum = 0;
    for (uint32_t i = 0; i < lat->cells; ++i) sum += lat->potential[i];
    return sum;
}

static inline uint64_t ss_first_id(const SsLattice *lat, uint32_t cell) {
    const uint64_t base = lat->population / lat->cells;
    const uint32_t rem = (uint32_t)(lat->population % lat->cells);
    return (uint64_t)cell * base + (cell < rem ? cell : rem);
}

void ss_lattice_cell_range(const SsLattice *lat, uint32_t cell,
                           uint64_t *lo, uint64_t *hi) {
    if (!ss_lattice_ready(lat) || cell >= lat->cells) {
        if (lo) *lo = 0;
        if (hi) *hi = 0;
        return;
    }
    if (lo) *lo = ss_first_id(lat, cell);
    if (hi) *hi = ss_first_id(lat, cell + 1u);
}

uint32_t ss_lattice_entity_cell(const SsLattice *lat, uint64_t id) {
    /* Out-of-range identifiers map to UINT32_MAX (also keeps the base == 0 division unreachable). */
    if (!ss_lattice_ready(lat) || id >= lat->population) return UINT32_MAX;
    const uint64_t base = lat->population / lat->cells;
    const uint64_t rem = lat->population % lat->cells;
    const uint64_t split = (base + 1u) * rem;
    return (uint32_t)(id < split ? id / (base + 1u) : rem + (id - split) / base);
}

static inline double ss_local_unit(uint64_t bits) {
    return ((double)(bits & UINT32_C(0xffffff)) + 0.5) / 16777216.0;
}

static void ss_gradients(const SsLattice *lat, int x, int z,
                         float *dx, float *dz, float *crest) {
    const int nx = (int)lat->nx, nz = (int)lat->nz;
    const double cell_m = 1.0 / (double)nz;
    int cell = z * nx + x;
    double west = lat->potential[z * nx + ss_clamp_i(x - 1, nx)];
    double east = lat->potential[z * nx + ss_clamp_i(x + 1, nx)];
    double north = lat->potential[ss_clamp_i(z - 1, nz) * nx + x];
    double south = lat->potential[ss_clamp_i(z + 1, nz) * nx + x];
    const double gscale = 0.5 / (cell_m * (double)SS_HEIGHT_SCALE);
    *dx = (float)((east - west) * gscale);
    *dz = (float)((south - north) * gscale);
    *crest = (float)((4.0 * lat->potential[cell] - west - east - north - south)
                     / (cell_m * cell_m * (double)SS_HEIGHT_SCALE));
}

typedef struct {
    uint32_t cell;
    uint64_t first;
    uint64_t end;
    double inv_count;
    double height;
    double shear_x;
    double shear_z;
    double cell_m;
} SsCellObs;

static SsCellObs ss_observe_cell(const SsLattice *lat, uint32_t cell) {
    float dx, dz, crest;
    ss_gradients(lat, (int)(cell % lat->nx), (int)(cell / lat->nx), &dx, &dz, &crest);
    uint64_t first = ss_first_id(lat, cell);
    uint64_t end = ss_first_id(lat, cell + 1u);
    uint64_t span = end > first ? (end - first) : 1u;
    return (SsCellObs){
        cell, first, end,
        1.0 / (double)span,
        (double)lat->potential[cell] / (double)SS_HEIGHT_SCALE,
        (double)dx / (1.0 + fabs((double)dx)),
        (double)dz / (1.0 + fabs((double)dz)),
        1.0 / (double)lat->nz
    };
}

static SsEntityProbe ss_probe_lane(const SsLattice *lat, const SsCellObs *c, uint64_t id) {
    /* Exact 64-bit integer subtraction BEFORE double conversion keeps sub-micrometre
     * neighbor separation intact even at ID 999,999,999,999,999 (10^15). */
    uint64_t local_idx = id - c->first;
    double level = ((double)local_idx + 0.5) * c->inv_count;
    uint64_t bits = ss_splitmix64(id ^ lat->seed);
    double u = ss_local_unit(bits);
    double v = ss_local_unit(bits >> 24);
    u -= c->shear_x * level * u * (1.0 - u);
    v -= c->shear_z * level * v * (1.0 - v);
    return (SsEntityProbe){
        ((double)(c->cell % lat->nx) + u) * c->cell_m,
        c->height * level,
        ((double)(c->cell / lat->nx) + v) * c->cell_m,
        id,
        c->cell
    };
}

SsEntityProbe ss_lattice_probe(const SsLattice *lat, uint64_t id) {
    if (!ss_lattice_ready(lat) || id >= lat->population) {
        return (SsEntityProbe){0.0, 0.0, 0.0, UINT64_MAX, UINT32_MAX};
    }
    SsCellObs c = ss_observe_cell(lat, ss_lattice_entity_cell(lat, id));
    return ss_probe_lane(lat, &c, id);
}

size_t ss_lattice_probe_span(const SsLattice *lat, uint64_t first,
                             size_t count, SsEntityProbe *out) {
    if (!ss_lattice_ready(lat) || !out || first >= lat->population) return 0;
    uint64_t avail = lat->population - first;
    if (avail < count) count = (size_t)avail;
    size_t done = 0;
    while (done < count) {
        uint64_t id = first + done;
        SsCellObs c = ss_observe_cell(lat, ss_lattice_entity_cell(lat, id));
        size_t run = count - done;
        if (c.end > id && (c.end - id) < run) run = (size_t)(c.end - id);
        if (run == 0) run = 1;
        for (size_t j = 0; j < run; ++j) {
            out[done + j] = ss_probe_lane(lat, &c, id + j);
        }
        done += run;
    }
    return done;
}

void ss_lattice_surface(const SsLattice *lat, int x, int z, SsCellSurface *out) {
    if (!out) return;
    if (!ss_lattice_ready(lat)) { memset(out, 0, sizeof(*out)); return; }
    x = ss_clamp_i(x, (int)lat->nx);
    z = ss_clamp_i(z, (int)lat->nz);
    int cell = z * (int)lat->nx + x;
    float crest;
    ss_gradients(lat, x, z, &out->dx, &out->dz, &crest);
    out->value = (float)lat->potential[cell] / (float)SS_HEIGHT_SCALE;
    out->speed = fabsf((float)lat->momentum[cell]) * (((float)SS_SUBSTEPS * 30.0f) / (float)SS_HEIGHT_SCALE);
    float convex = fmaxf(0.0f, crest);
    float slope = fabsf(out->dx) + fabsf(out->dz);
    out->compression = fminf(1.0f, convex * (0.025f + 0.015f * slope) + 0.11f * out->speed);
    uint64_t end = ss_first_id(lat, (uint32_t)cell + 1u);
    float grain = 0.0f;
    for (unsigned j = 0; j < 4; ++j) {
        uint64_t probe_id = end > (1u + 97u * j) ? (end - 1u - 97u * j) : 0u;
        uint64_t bits = ss_splitmix64(probe_id ^ lat->seed);
        float u = (float)ss_local_unit(bits), v = (float)ss_local_unit(bits >> 24);
        grain += (u + v) * 0.5f + ((u - 0.5f) * out->dx + (v - 0.5f) * out->dz) * 0.15f;
    }
    out->grain = fmaxf(0.0f, fminf(1.0f, grain * 0.25f));
}

/* ── 4. Hermite-Secant Adaptive Reconstruction & Nested-N5 IPR Scout Search ── */

static inline float ss_lerp(float a, float b, float t) {
    return a + (b - a) * t;
}

static inline float ss_hermite_slope(float h0, float h1, float m0, float m1,
                                     float t, float spacing) {
    float secant = (h1 - h0) / spacing;
    return 6.0f * t * (1.0f - t) * secant
         + (1.0f - 4.0f * t + 3.0f * t * t) * m0
         + (3.0f * t * t - 2.0f * t) * m1;
}

SsPolicy64 ss_baseline_policy(void) {
    return (SsPolicy64){{0, 100, 0, 100, 0, 100, 0, 100}};
}

SsReconBasis ss_recon_basis(const SsCellSurface q[4], float u, float v,
                            float dx_m, float dz_m) {
    float sx = ss_lerp(ss_lerp(q[0].dx, q[1].dx, u), ss_lerp(q[2].dx, q[3].dx, u), v);
    float sz = ss_lerp(ss_lerp(q[0].dz, q[1].dz, u), ss_lerp(q[2].dz, q[3].dz, u), v);
    float hx = ss_lerp(
        ss_hermite_slope(q[0].value, q[1].value, q[0].dx, q[1].dx, u, dx_m),
        ss_hermite_slope(q[2].value, q[3].value, q[2].dx, q[3].dx, u, dx_m), v);
    float hz = ss_lerp(
        ss_hermite_slope(q[0].value, q[2].value, q[0].dz, q[2].dz, v, dz_m),
        ss_hermite_slope(q[1].value, q[3].value, q[1].dz, q[3].dz, v, dz_m), u);
    float energy = 0.0f;
    for (int i = 0; i < 4; ++i) {
        float ex = q[i].dx - sx, ez = q[i].dz - sz;
        energy += 0.25f * (ex * ex + ez * ez);
    }
    float var = sqrtf(energy);
    unsigned ctx = (unsigned)(var > 0.025f) + (unsigned)(var > 0.10f) + (unsigned)(var > 0.35f);
    SsReconBasis b = {sx, sz, 1.25f * (hx - sx), 1.25f * (hz - sz), 0.05f * var, 1.15f * var, ctx};
    return b;
}

SsReconstruction ss_apply_policy(const SsPolicy64 *p, const SsReconBasis *b) {
    if (!p || !b) return (SsReconstruction){0.0f, 0.0f, 0.0f};
    const unsigned ctx = b->context & 3u; /* four variation regimes; index stays inside p[8] */
    float blend = (float)p->p[2u * ctx] * (1.0f / 255.0f);
    float width = (float)p->p[2u * ctx + 1u] * (1.0f / 255.0f);
    SsReconstruction out = {
        b->dx + blend * b->dx_span,
        b->dz + blend * b->dz_span,
        b->roughness + width * b->roughness_span
    };
    return out;
}

enum {
    SS_TRAIN = 0, SS_VAL = 1, SS_TEST = 2, SS_SPLITS = 3,
    SS_SAMPLES = 240, SS_ELITES = 24, SS_NICHES = 8, SS_FINALISTS = SS_ELITES + SS_NICHES
};

typedef struct {
    SsReconBasis basis;
    float dx, dz, width;
} SsObsSample;

/* L1d-resident hot tiles: train window (9,600 B <= 16 KiB) and separable LUT (16,384 B == 16 KiB). */
typedef struct {
    SsObsSample samples[SS_SAMPLES];
} SsIprTrainTile;

typedef struct {
    uint64_t lut[8][256];
} SsIprLutTile;

_Static_assert(sizeof(SsIprTrainTile) <= 16384, "L1d train tile must fit in <= 16 KiB");
_Static_assert(sizeof(SsIprLutTile) <= 16384, "L1d LUT tile must fit in <= 16 KiB");

typedef struct {
    SsIprTrainTile split[SS_SPLITS];
    SsIprLutTile lut_tile;
} SsDataset;

typedef struct {
    uint32_t id;
    uint64_t word;
    uint64_t score;
} SsCandidate;

typedef struct {
    SsCandidate elite[SS_FINALISTS];
    SsCandidate niche[SS_NICHES];
    unsigned filled;
    SsBranchRoot root;
    uint64_t base;
    SsIprStats stats;
} SsSearchState;

/* Packed 64 B scout slot (0 implicit padding bytes: 48 B branch + 4 B id + 4 B flags + 8 B score). */
typedef struct {
    SsBranch branch;
    uint32_t id;
    uint32_t flags;
    uint64_t score;
} SsScoutSlot;

_Static_assert(sizeof(SsScoutSlot) <= 64, "SsScoutSlot fits in <= 64 bytes (one cache line)");
_Static_assert(offsetof(SsScoutSlot, id) == 48 && offsetof(SsScoutSlot, score) == 56,
               "SsScoutSlot fields are packed without implicit padding");

static uint64_t ss_policy_to_word(const SsPolicy64 *p) {
    uint64_t w = 0;
    for (unsigned i = 0; i < 8; ++i) w |= (uint64_t)p->p[i] << (8u * i);
    return w;
}

static SsPolicy64 ss_word_to_policy(uint64_t w) {
    SsPolicy64 p;
    for (unsigned i = 0; i < 8; ++i) p.p[i] = (uint8_t)(w >> (8u * i));
    return p;
}

static void ss_measure_sample(const SsLattice *lat, SsObsSample *s, uint64_t rnd) {
    unsigned stride = 2u << ((rnd >> 40) % 3u);
    int x0 = 2 + (int)((uint32_t)rnd % (lat->nx - stride - 4u));
    int z0 = 2 + (int)((uint32_t)(rnd >> 32) % (lat->nz - stride - 4u));
    unsigned i = 1u + (unsigned)((rnd >> 16) % (stride - 1u));
    unsigned j = 1u + (unsigned)((rnd >> 24) % (stride - 1u));
    SsCellSurface q[4], center;
    for (int k = 0; k < 4; ++k) {
        ss_lattice_surface(lat, x0 + (k & 1) * (int)stride, z0 + (k >> 1) * (int)stride, &q[k]);
    }
    ss_lattice_surface(lat, x0 + (int)i, z0 + (int)j, &center);
    s->dx = center.dx;
    s->dz = center.dz;
    float cell_m = 1.0f / (float)lat->nz;
    s->basis = ss_recon_basis(q, (float)i / (float)stride, (float)j / (float)stride,
                              (float)stride * cell_m, (float)stride * cell_m);
    int reach = stride > 4u ? 2 : 1;
    double sx = 0, sz = 0, n2 = 0;
    for (int zz = -1; zz <= 1; ++zz) {
        for (int xx = -1; xx <= 1; ++xx) {
            SsCellSurface obs;
            ss_lattice_surface(lat, x0 + (int)i + xx * reach, z0 + (int)j + zz * reach, &obs);
            sx += obs.dx;
            sz += obs.dz;
            n2 += (double)obs.dx * obs.dx + (double)obs.dz * obs.dz;
        }
    }
    s->width = (float)sqrt(fmax(0.0, n2 / 9.0 - (sx * sx + sz * sz) / 81.0));
}

static int ss_build_dataset(SsDataset *ds, uint64_t seed) {
    memset(ds, 0, sizeof(*ds));
    const uint32_t epochs[SS_SPLITS][3] = {{2, 10, 22}, {5, 15, 30}, {8, 19, 38}};
    for (unsigned sp = 0; sp < SS_SPLITS; ++sp) {
        SsLattice lat, orig;
        uint64_t sc = ss_splitmix64(seed + (uint64_t)sp * UINT64_C(0x9e3779b97f4a7c15));
        if (!ss_lattice_init(&lat, 96, 48, SS_QUADRILLION, sc)) return 0;
        if (!ss_lattice_init(&orig, 96, 48, SS_QUADRILLION, sc)) { ss_lattice_free(&lat); return 0; }
        for (unsigned t = 0; t < 3; ++t) {
            while (lat.epoch < epochs[sp][t]) ss_lattice_step(&lat, 1);
            for (unsigned k = 0; k < SS_SAMPLES / 3; ++k) {
                unsigned idx = t * (SS_SAMPLES / 3) + k;
                ss_measure_sample(&lat, &ds->split[sp].samples[idx], ss_splitmix64(sc ^ (idx + UINT64_C(0x100000000))));
            }
        }
        while (lat.epoch > 0) ss_lattice_step(&lat, -1);
        int match = (memcmp(lat.potential, orig.potential, lat.cells * sizeof(int32_t)) == 0)
                 && (memcmp(lat.momentum, orig.momentum, lat.cells * sizeof(int32_t)) == 0);
        ss_lattice_free(&lat);
        ss_lattice_free(&orig);
        if (!match) return 0;
    }

    double coeff[8][3] = {{0}};
    const SsIprTrainTile *train_tile = &ds->split[SS_TRAIN];
    for (unsigned i = 0; i < SS_SAMPLES; ++i) {
        const SsObsSample *s = &train_tile->samples[i];
        const SsReconBasis *b = &s->basis;
        unsigned ch = 2u * b->context;
        double ex = b->dx - s->dx, ez = b->dz - s->dz, er = b->roughness - s->width;
        coeff[ch][0] += ex * ex + ez * ez;
        coeff[ch][1] += ex * b->dx_span + ez * b->dz_span;
        coeff[ch][2] += (double)b->dx_span * b->dx_span + (double)b->dz_span * b->dz_span;
        coeff[ch + 1u][0] += er * er;
        coeff[ch + 1u][1] += er * b->roughness_span;
        coeff[ch + 1u][2] += (double)b->roughness_span * b->roughness_span;
    }
    for (unsigned ch = 0; ch < 8; ++ch) {
        for (unsigned v = 0; v < 256; ++v) {
            double t = (double)v / 255.0;
            double err = coeff[ch][0] + t * (2.0 * coeff[ch][1] + t * coeff[ch][2]);
            ds->lut_tile.lut[ch][v] = (uint64_t)(fmax(err, 0.0) * 1073741824.0 + 0.5);
        }
    }
    return 1;
}

static inline uint64_t ss_lut_loss(const SsIprLutTile *lt, uint64_t word) {
    uint64_t sum = 0;
    for (unsigned c = 0; c < 8; ++c) {
        sum += lt->lut[c][(uint8_t)word];
        word >>= 8;
    }
    return sum;
}

static double ss_direct_loss_tile(const SsIprTrainTile *tile, uint64_t word) {
    SsPolicy64 p = ss_word_to_policy(word);
    double loss = 0.0;
    for (unsigned i = 0; i < SS_SAMPLES; ++i) {
        const SsObsSample *a = &tile->samples[i];
        SsReconstruction r = ss_apply_policy(&p, &a->basis);
        double ex = r.dx - a->dx, ez = r.dz - a->dz, er = r.roughness - a->width;
        loss += ex * ex + ez * ez + er * er;
    }
    return loss / (double)SS_SAMPLES;
}

static double ss_direct_loss(const SsDataset *ds, unsigned split, uint64_t word) {
    return ss_direct_loss_tile(&ds->split[split], word);
}

static int ss_better(SsCandidate a, SsCandidate b) {
    return a.score < b.score || (a.score == b.score && a.id < b.id);
}

static void ss_shortlist(SsSearchState *s, SsCandidate c) {
    unsigned ni = (unsigned)(((c.word >> 7) & 1u) | (((c.word >> 31) & 1u) << 1) | (((c.word >> 55) & 1u) << 2));
    if (ss_better(c, s->niche[ni])) s->niche[ni] = c;
    unsigned pos = s->filled;
    if (pos >= SS_FINALISTS) {
        if (!ss_better(c, s->elite[pos - 1u])) return;
        --pos;
    } else {
        ++s->filled;
    }
    while (pos > 0 && ss_better(c, s->elite[pos - 1u])) {
        s->elite[pos] = s->elite[pos - 1u];
        --pos;
    }
    s->elite[pos] = c;
}

static int ss_scout_wave(SsSearchState *s, const SsIprLutTile *lt, SsScoutSlot *slots,
                         unsigned begin, unsigned n, uint64_t seed) {
    for (unsigned k = 0; k < n; ++k) {
        SsScoutSlot *a = &slots[k];
        a->id = begin + k;
        a->flags = 0u;
        uint64_t word = ss_splitmix64(seed + a->id);
        if (!ss_branch_open(&s->root, word ^ s->base, a->id, &a->branch)) return 0;
        uint64_t val;
        if (!ss_branch_value(&s->root, &a->branch, &val)) return 0;
        a->score = ss_lut_loss(lt, val);
    }
    for (unsigned k = 0; k < n; ++k) {
        SsScoutSlot *a = &slots[k];
        uint64_t old, score = a->score;
        if (!ss_branch_value(&s->root, &a->branch, &old)) return 0;
        unsigned dim = a->id & 7u;
        int step = (a->id & 8u) ? 23 : -23;
        uint8_t prev = (uint8_t)(old >> (8u * dim));
        int nxt = (int)prev + step;
        if (nxt < 0 || nxt > 255) nxt = (int)prev - step;
        uint64_t alt = old ^ ((uint64_t)(prev ^ (uint8_t)nxt) << (8u * dim));
        if (!ss_branch_close(&s->root, &a->branch)) { ++s->stats.rollback_failures; return 0; }
        ++s->stats.rollbacks;
        if (!ss_branch_open(&s->root, alt ^ s->base, a->id, &a->branch)) return 0;
        uint64_t prop;
        if (!ss_branch_value(&s->root, &a->branch, &prop)) return 0;
        uint64_t rscore = ss_lut_loss(lt, prop);
        if (rscore < score) { score = rscore; old = prop; }
        if (!ss_branch_close(&s->root, &a->branch)) { ++s->stats.rollback_failures; return 0; }
        ++s->stats.rollbacks;
        ss_shortlist(s, (SsCandidate){a->id, old, score});
        s->stats.proposals_digest ^= ss_splitmix64(old ^ score ^ ((uint64_t)a->id << 32));
    }
    s->stats.scouts += n;
    s->stats.evaluations += 2u * n;
    return 1;
}

static int ss_nested_trial(SsSearchState *s, const SsIprTrainTile *train_tile, uint64_t parent_word,
                           uint64_t child_word, uint32_t id, double *loss, uint64_t *n5_xor_rollbacks) {
    SsBranch parent, child;
    SsBranchRoot nested;
    uint64_t proposal;
    if (!ss_branch_open(&s->root, parent_word ^ s->base, id, &parent)
        || !ss_branch_mount(&s->root, &parent, &nested)
        || !ss_branch_open(&nested, child_word ^ parent_word, id, &child)) {
        return 0;
    }
    /* Live fixed-slab N5 SsXorFrame speculative apply + bit-exact unfold over nested.p[2] (0 hot malloc). */
    SsCarrier16 nested_before[2] = { nested.p[0], nested.p[1] };
    uint32_t xf_idx[2];
    SsCarrier16 xf_delta[2];
    SsXorFrame xf;
    if (!ss_xor_frame_init_fixed(&xf, xf_idx, xf_delta, 2u, s->stats.evaluations)
        || !ss_xor_frame_apply(&xf, nested.p, 0u, ss_xor_carrier(nested.p[0], child.overlay[0]))
        || !ss_xor_frame_apply(&xf, nested.p, 1u, ss_xor_carrier(nested.p[1], child.overlay[1]))
        || !ss_branch_read_root(&nested, &proposal)) {
        ss_xor_frame_unfold(&xf, nested.p);
        ss_xor_frame_destroy(&xf);
        return 0;
    }
    *loss = ss_direct_loss_tile(train_tile, proposal);
    ++s->stats.evaluations;
    ss_xor_frame_unfold(&xf, nested.p);
    int unfold_exact = (memcmp(nested.p, nested_before, sizeof(nested_before)) == 0);
    ss_xor_frame_destroy(&xf);
    if (!unfold_exact || !ss_branch_close(&nested, &child) || !ss_branch_close(&s->root, &parent)) {
        ++s->stats.rollback_failures;
        return 0;
    }
    if (n5_xor_rollbacks) ++(*n5_xor_rollbacks);
    ++s->stats.rollbacks;
    ++s->stats.nested_unfolds;
    return isfinite(*loss);
}

/* Re-initializes an already-allocated SsVault in place without malloc/free. */
static void ss_vault_reinit_inplace(SsVault *v, const void *data, size_t n,
                                    uint32_t domain, uint32_t epoch, uint32_t key) {
    v->nbytes = n;
    v->count = ss_group_count(n);
    v->domain = domain;
    v->epoch = epoch;
    v->key = key;
    memset(&v->traffic, 0, sizeof(v->traffic));
    ss_materialize(v, epoch, (const uint8_t *)data, v->particles, v->header, 0);
}

int ss_ipr_workspace_init(SsIprWorkspace *ws, unsigned max_wave) {
    if (!ws || max_wave == 0 || max_wave > 4096) return 0;
    memset(ws, 0, sizeof(*ws));
    ws->dataset = malloc(sizeof(SsDataset));
    ws->slots = calloc(max_wave, sizeof(SsScoutSlot));
    if (!ws->dataset || !ws->slots) {
        free(ws->slots);
        free(ws->dataset);
        memset(ws, 0, sizeof(*ws));
        return 0;
    }
    size_t fsize = offsetof(SsSearchState, root);
    uint8_t zero_frontier[sizeof(SsSearchState)];
    memset(zero_frontier, 0, fsize);
    if (!ss_vault_init(&ws->frontier, zero_frontier, fsize, 0x49505246u, 0, 1u)) {
        free(ws->slots);
        free(ws->dataset);
        memset(ws, 0, sizeof(*ws));
        return 0;
    }
    ws->max_wave = max_wave;
    ws->frontier_ready = 1;
    ws->freelist_fragments = 1u;
    ws->freelist_leaked_slots = 0u;
    return 1;
}

void ss_ipr_workspace_free(SsIprWorkspace *ws) {
    if (!ws) return;
    if (ws->frontier_ready) ss_vault_free(&ws->frontier);
    free(ws->slots);
    free(ws->dataset);
    memset(ws, 0, sizeof(*ws));
}

int ss_ipr_search_ws(SsIprWorkspace *ws, SsPolicy64 *winner, SsIprStats *stats,
                     unsigned wave, unsigned total_scouts, uint64_t seed) {
    if (!ws || !ws->dataset || !ws->slots || !ws->frontier_ready
        || !winner || !stats || wave == 0 || wave > ws->max_wave || total_scouts == 0) {
        return 0;
    }
    SsDataset *ds = (SsDataset *)ws->dataset;
    if (!ws->dataset_ready || ws->cached_seed != seed) {
        if (!ss_build_dataset(ds, seed)) return 0;
        ws->dataset_ready = 1;
        ws->cached_seed = seed;
    }

    SsSearchState s;
    memset(&s, 0, sizeof(s));
    for (unsigned i = 0; i < SS_NICHES; ++i) {
        s.niche[i] = (SsCandidate){UINT32_MAX, 0, UINT64_MAX};
    }
    SsPolicy64 base_pol = ss_baseline_policy();
    s.base = ss_policy_to_word(&base_pol);
    if (!ss_branch_root_init(&s.root, s.base, (uint32_t)ss_splitmix64(seed))) {
        return 0;
    }

    SsScoutSlot *slots = (SsScoutSlot *)ws->slots;
    memset(slots, 0, (size_t)wave * sizeof(*slots));

    /* Seal elite/niche frontier into the pre-allocated Pass-H vault between waves (0 hot malloc).
     * Live IMP-5 coalescing SsFreeList manages active scout slot intervals per wave. */
    SsFreeInterval fl_buf[64];
    SsFreeList fl;
    if (!ss_freelist_init_fixed(&fl, fl_buf, 64u, ws->max_wave)) return 0;

    size_t fsize = offsetof(SsSearchState, root);
    uint32_t epoch = 0;
    ss_vault_reinit_inplace(&ws->frontier, &s, fsize, 0x49505246u, 0, s.root.key);
    int ok = 1;
    const SsIprLutTile *lut_tile = &ds->lut_tile;
    for (unsigned first = 0; first < total_scouts && ok;) {
        unsigned n = (total_scouts - first < wave) ? (total_scouts - first) : wave;
        uint32_t slot_base = 0u;
        if (!ss_freelist_alloc(&fl, n, &slot_base)) { ok = 0; break; }
        if (!ss_vault_read(&ws->frontier, epoch, &s, fsize)) {
            (void)ss_freelist_free(&fl, slot_base, n);
            ok = 0;
            break;
        }
        ok = ss_scout_wave(&s, lut_tile, slots + slot_base, first, n, seed);
        if (!ss_freelist_free(&fl, slot_base, n) || ss_freelist_fragments(&fl) != 1u || fl.allocated_slots != 0u) {
            ok = 0;
            break;
        }
        ++ws->freelist_waves;
        if (ok) ok = ss_vault_commit(&ws->frontier, epoch, epoch + 1u, &s, fsize);
        memset(&s, 0, fsize);
        ++epoch;
        first += n; /* n <= total_scouts - first, so the cursor cannot wrap */
    }
    ws->freelist_fragments = (uint32_t)ss_freelist_fragments(&fl);
    ws->freelist_leaked_slots = fl.allocated_slots;
    ss_freelist_destroy(&fl);
    if (ok) ok = ss_vault_read(&ws->frontier, epoch, &s, fsize);
    s.stats.frontier_commits = epoch;
    if (!ok) return 0;

    /* Promote finalists (niche diversity + top elites) & run nested-N5 hybrid crossover + refinement */
    SsCandidate list[SS_FINALISTS];
    unsigned fn = 0;
    for (unsigned i = 0; i < SS_NICHES; ++i) {
        if (s.niche[i].id != UINT32_MAX) list[fn++] = s.niche[i];
    }
    for (unsigned i = 0; i < s.filled && fn < SS_FINALISTS; ++i) {
        unsigned j = 0;
        while (j < fn && list[j].id != s.elite[i].id) ++j;
        if (j == fn) list[fn++] = s.elite[i];
    }

    const SsIprTrainTile *train_tile = &ds->split[SS_TRAIN];
    uint32_t ticket = UINT32_C(0x80000000);
    uint64_t best = s.base;
    double best_loss = ss_direct_loss_tile(train_tile, best);
    for (unsigned i = 0; i < fn; ++i) {
        double loss;
        if (!ss_nested_trial(&s, train_tile, best, list[i].word, ticket++, &loss, &ws->n5_xor_rollbacks)) return 0;
        if (loss < best_loss) { best = list[i].word; best_loss = loss; }
    }
    for (unsigned i = 0; i < fn; ++i) {
        for (unsigned ctx = 0; ctx < 4; ++ctx) {
            uint64_t mask = UINT64_C(0xffff) << (16u * ctx);
            uint64_t child = (best & ~mask) | (list[i].word & mask);
            double loss;
            if (!ss_nested_trial(&s, train_tile, best, child, ticket++, &loss, &ws->n5_xor_rollbacks)) return 0;
            if (loss < best_loss) { best = child; best_loss = loss; }
        }
    }
    for (int step = 32; step > 0; step >>= 1) {
        for (unsigned j = 0; j < 8; ++j) {
            uint64_t orig = best;
            int pv = (uint8_t)(orig >> (8u * j));
            for (int sign = -1; sign <= 1; sign += 2) {
                int v = pv + sign * step;
                if (v < 0 || v > 255) continue;
                uint64_t child = orig ^ ((uint64_t)(pv ^ v) << (8u * j));
                double loss;
                if (!ss_nested_trial(&s, train_tile, orig, child, ticket++, &loss, &ws->n5_xor_rollbacks)) return 0;
                if (loss < best_loss) { best = child; best_loss = loss; }
            }
        }
    }

    s.stats.base_train = ss_direct_loss_tile(train_tile, s.base);
    s.stats.base_validation = ss_direct_loss(ds, SS_VAL, s.base);
    s.stats.winner_train = ss_direct_loss_tile(train_tile, best);
    s.stats.winner_validation = ss_direct_loss(ds, SS_VAL, best);
    if (s.stats.winner_train < s.stats.base_train && s.stats.winner_validation < s.stats.base_validation) {
        SsBranch b;
        if (!ss_branch_open(&s.root, best ^ s.base, UINT32_MAX, &b)
            || !ss_branch_commit(&s.root, &b)) {
            return 0;
        }
        s.stats.committed = 1;
    } else {
        best = s.base;
        s.stats.winner_train = s.stats.base_train;
        s.stats.winner_validation = s.stats.base_validation;
    }
    s.stats.base_test = ss_direct_loss(ds, SS_TEST, s.base);
    s.stats.winner_test = ss_direct_loss(ds, SS_TEST, best);

    uint64_t readback = 0;
    if (!ss_branch_read_root(&s.root, &readback) || readback != best) {
        return 0;
    }

    *winner = ss_word_to_policy(best);
    *stats = s.stats;
    return 1;
}

int ss_ipr_search(SsPolicy64 *winner, SsIprStats *stats,
                  unsigned wave, unsigned total_scouts, uint64_t seed) {
    if (!winner || !stats || wave == 0 || wave > 4096 || total_scouts == 0) return 0;
    SsIprWorkspace ws;
    memset(&ws, 0, sizeof(ws));
    if (!ss_ipr_workspace_init(&ws, wave)) return 0;
    int ok = ss_ipr_search_ws(&ws, winner, stats, wave, total_scouts, seed);
    ss_ipr_workspace_free(&ws);
    return ok;
}

static double ss_now_sec(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

int ss_calibrate_wave_ws(SsIprWorkspace *ws, SsWaveRoofReport *report, uint64_t seed) {
    if (!ws || !ws->dataset || !ws->slots || ws->max_wave < 1024u || !report) return 0;
    memset(report, 0, sizeof(*report));
    SsDataset *ds = (SsDataset *)ws->dataset;
    if (!ws->dataset_ready || ws->cached_seed != seed) {
        if (!ss_build_dataset(ds, seed)) return 0;
        ws->dataset_ready = 1;
        ws->cached_seed = seed;
    }

    const unsigned waves[7] = {16, 32, 64, 128, 256, 512, 1024};
    const unsigned bench_scouts = 8192;
    uint64_t expected_digest = 0;
    SsScoutSlot *slots = (SsScoutSlot *)ws->slots;
    const SsIprLutTile *lut_tile = &ds->lut_tile;

    for (unsigned t = 0; t < 7; ++t) {
        unsigned w = waves[t];
        report->trial_waves[t] = w;
        memset(slots, 0, (size_t)w * sizeof(*slots));

        SsSearchState s;
        memset(&s, 0, sizeof(s));
        for (unsigned i = 0; i < SS_NICHES; ++i) s.niche[i] = (SsCandidate){UINT32_MAX, 0, UINT64_MAX};
        SsPolicy64 base_pol = ss_baseline_policy();
        s.base = ss_policy_to_word(&base_pol);
        ss_branch_root_init(&s.root, s.base, (uint32_t)ss_splitmix64(seed));

        double t0 = ss_now_sec();
        for (unsigned first = 0; first < bench_scouts; first += w) {
            unsigned n = (bench_scouts - first < w) ? (bench_scouts - first) : w;
            if (!ss_scout_wave(&s, lut_tile, slots, first, n, seed)) return 0;
        }
        double elapsed = fmax(1e-6, ss_now_sec() - t0);

        if (t == 0) expected_digest = s.stats.proposals_digest;
        else if (s.stats.proposals_digest != expected_digest) return 0;

        double rate = (double)bench_scouts / elapsed;
        report->trial_rates[t] = rate;
        if (rate > report->best_agents_per_sec) {
            report->best_agents_per_sec = rate;
            report->selected_wave = w;
        }
    }
    return 1;
}

int ss_calibrate_wave(SsWaveRoofReport *report, uint64_t seed) {
    if (!report) return 0;
    SsIprWorkspace ws;
    memset(&ws, 0, sizeof(ws));
    if (!ss_ipr_workspace_init(&ws, 1024u)) return 0;
    int ok = ss_calibrate_wave_ws(&ws, report, seed);
    ss_ipr_workspace_free(&ws);
    return ok;
}

/* ── 5. 3D Lorenzo Reversible Predictor & Adaptive Sparse/Delta Field Codec ── */

static inline size_t ss_varint_len(uint64_t v) {
    size_t n = 1u;
    while (v >= 0x80u) { v >>= 7; ++n; }
    return n;
}

static inline size_t ss_varint_put(uint8_t *p, uint64_t v) {
    size_t n = 0;
    while (v >= 0x80u) {
        p[n++] = (uint8_t)((v & 0x7fu) | 0x80u);
        v >>= 7;
    }
    p[n++] = (uint8_t)v;
    return n;
}

/* Shortest-form unsigned LEB128 decoder (at most 7 bytes / 49 bits, rejects overlong zeros) */
static int ss_varint_get(const uint8_t *in, size_t len, size_t *pos, uint64_t *val) {
    uint64_t out = 0;
    unsigned shift = 0;
    for (unsigned i = 0; i < 7u; ++i) {
        if (*pos >= len) return 0;
        uint8_t b = in[(*pos)++];
        /* Reject non-minimal trailing zero byte after a continuation byte */
        if (i > 0 && b == 0) return 0;
        out |= (uint64_t)(b & 0x7fu) << shift;
        if ((b & 0x80u) == 0) {
            *val = out;
            return 1;
        }
        shift += 7u;
    }
    return 0; /* > 7 bytes rejected fail-closed */
}

void ss_field_lorenzo_encode(const uint8_t *field, uint8_t *residuals,
                             uint32_t gx, uint32_t gy, uint32_t gz) {
    size_t cells = 0;
    if (!field || !residuals || !ss_grid_cells(gx, gy, gz, &cells)) return;
    size_t stride_y = gx;
    size_t stride_z = (size_t)gx * gy;
    for (uint32_t k = 0; k < gz; ++k) {
        for (uint32_t j = 0; j < gy; ++j) {
            size_t row = (size_t)k * stride_z + (size_t)j * stride_y;
            for (uint32_t i = 0; i < gx; ++i) {
                size_t idx = row + i;
                int p = 0;
                if (i > 0) p += field[idx - 1u];
                if (j > 0) p += field[idx - stride_y];
                if (k > 0) p += field[idx - stride_z];
                if (i > 0 && j > 0) p -= field[idx - 1u - stride_y];
                if (i > 0 && k > 0) p -= field[idx - 1u - stride_z];
                if (j > 0 && k > 0) p -= field[idx - stride_y - stride_z];
                if (i > 0 && j > 0 && k > 0) p += field[idx - 1u - stride_y - stride_z];
                residuals[idx] = (uint8_t)(((int)field[idx] - p) & 0xff);
            }
        }
    }
}

void ss_field_lorenzo_decode(const uint8_t *residuals, uint8_t *field,
                             uint32_t gx, uint32_t gy, uint32_t gz) {
    size_t n = 0;
    if (!residuals || !field || !ss_grid_cells(gx, gy, gz, &n)) return;
    size_t stride_y = gx;
    size_t stride_z = (size_t)gx * gy;
    if (field != residuals) memmove(field, residuals, n);

    /* Three commuting mod-256 prefix sums along x, then y, then z */
    for (uint32_t k = 0; k < gz; ++k) {
        for (uint32_t j = 0; j < gy; ++j) {
            size_t row = (size_t)k * stride_z + (size_t)j * stride_y;
            uint8_t acc = 0;
            for (uint32_t i = 0; i < gx; ++i) {
                acc = (uint8_t)(acc + field[row + i]);
                field[row + i] = acc;
            }
        }
    }
    for (uint32_t k = 0; k < gz; ++k) {
        size_t plane = (size_t)k * stride_z;
        for (uint32_t j = 1; j < gy; ++j) {
            size_t cur = plane + (size_t)j * stride_y;
            size_t prev = cur - stride_y;
            for (uint32_t i = 0; i < gx; ++i) {
                field[cur + i] = (uint8_t)(field[cur + i] + field[prev + i]);
            }
        }
    }
    for (uint32_t k = 1; k < gz; ++k) {
        size_t cur = (size_t)k * stride_z;
        size_t prev = cur - stride_z;
        for (size_t idx = 0; idx < stride_z; ++idx) {
            field[cur + idx] = (uint8_t)(field[cur + idx] + field[prev + idx]);
        }
    }
}

size_t ss_field_encode_adaptive(const uint8_t *field, uint32_t gx, uint32_t gy, uint32_t gz,
                                uint8_t *out, size_t out_cap, SsFieldCoding *coding_out) {
    size_t n = 0;
    if (!field || !out || !ss_grid_cells(gx, gy, gz, &n)) return 0;
    size_t nonzero = 0;
    size_t gap_bytes = 0;
    size_t prev_idx = 0;
    for (size_t idx = 0; idx < n; ++idx) {
        if (field[idx] != 0) {
            uint64_t gap = (nonzero == 0) ? (uint64_t)idx : (uint64_t)(idx - prev_idx - 1u);
            gap_bytes += ss_varint_len(gap);
            prev_idx = idx;
            ++nonzero;
        }
    }
    size_t sparse_len = ss_varint_len((uint64_t)nonzero) + gap_bytes + nonzero;
    if (sparse_len < n / 4u) {
        if (out_cap < sparse_len) return 0;
        size_t pos = ss_varint_put(out, (uint64_t)nonzero);
        prev_idx = 0;
        size_t seen = 0;
        for (size_t idx = 0; idx < n; ++idx) {
            if (field[idx] != 0) {
                uint64_t gap = (seen == 0) ? (uint64_t)idx : (uint64_t)(idx - prev_idx - 1u);
                pos += ss_varint_put(out + pos, gap);
                prev_idx = idx;
                ++seen;
            }
        }
        for (size_t idx = 0; idx < n; ++idx) {
            if (field[idx] != 0) out[pos++] = field[idx];
        }
        if (coding_out) *coding_out = SS_FIELD_SPARSE_VARINT;
        return pos;
    }

    if (out_cap < n) return 0;
    ss_field_lorenzo_encode(field, out, gx, gy, gz);
    if (coding_out) *coding_out = SS_FIELD_DELTA_LORENZO;
    return n;
}

int ss_field_decode_adaptive(const uint8_t *in, size_t in_len, SsFieldCoding coding,
                             uint32_t gx, uint32_t gy, uint32_t gz, uint8_t *field_out) {
    size_t n = 0;
    if (!in || !field_out || !ss_grid_cells(gx, gy, gz, &n)) return 0;
    if (coding == SS_FIELD_DELTA_LORENZO) {
        if (in_len != n) return 0;
        ss_field_lorenzo_decode(in, field_out, gx, gy, gz);
        return 1;
    }
    if (coding != SS_FIELD_SPARSE_VARINT) return 0;

    /* Pass 1 validates the whole stream without touching the output: count, every gap, exact
     * length, and nonzero values. Pass 2 replays the gaps and writes. No heap, no partial write. */
    size_t pos = 0;
    uint64_t k_cnt = 0;
    if (!ss_varint_get(in, in_len, &pos, &k_cnt) || k_cnt > (uint64_t)n) return 0;
    const size_t gaps_at = pos;
    uint64_t cur = 0;
    for (uint64_t i = 0; i < k_cnt; ++i) {
        uint64_t gap = 0;
        if (!ss_varint_get(in, in_len, &pos, &gap)) return 0;
        if (gap >= (uint64_t)n) return 0;
        uint64_t idx = (i == 0) ? gap : (cur + 1u + gap); /* cur < n and gap < n: no wrap */
        if (idx >= (uint64_t)n) return 0;
        cur = idx;
    }
    if ((uint64_t)(in_len - pos) != k_cnt) return 0; /* pos <= in_len is maintained by the reader */
    const size_t values_at = pos;
    for (uint64_t i = 0; i < k_cnt; ++i) {
        if (in[values_at + (size_t)i] == 0) return 0; /* zero value forbidden in sparse coding */
    }

    memset(field_out, 0, n);
    pos = gaps_at;
    cur = 0;
    for (uint64_t i = 0; i < k_cnt; ++i) {
        uint64_t gap = 0;
        if (!ss_varint_get(in, in_len, &pos, &gap)) { memset(field_out, 0, n); return 0; }
        cur = (i == 0) ? gap : (cur + 1u + gap);
        field_out[(size_t)cur] = in[values_at + (size_t)i];
    }
    return 1;
}

/* ── 6. 48-Bit Branch-Free Skilling 3D Hilbert Delta-Varint Cloud Codec ───── */

static inline uint64_t ss_spread3(uint64_t v) {
    v &= UINT64_C(0xffff);
    v = (v | (v << 32)) & UINT64_C(0x001F00000000FFFF);
    v = (v | (v << 16)) & UINT64_C(0x001F0000FF0000FF);
    v = (v | (v << 8))  & UINT64_C(0x100F00F00F00F00F);
    v = (v | (v << 4))  & UINT64_C(0x10C30C30C30C30C3);
    v = (v | (v << 2))  & UINT64_C(0x1249249249249249);
    return v;
}

static inline uint32_t ss_compact3(uint64_t v) {
    v &= UINT64_C(0x1249249249249249);
    v = (v | (v >> 2))  & UINT64_C(0x10C30C30C30C30C3);
    v = (v | (v >> 4))  & UINT64_C(0x100F00F00F00F00F);
    v = (v | (v >> 8))  & UINT64_C(0x001F0000FF0000FF);
    v = (v | (v >> 16)) & UINT64_C(0x001F00000000FFFF);
    v = (v | (v >> 32)) & UINT64_C(0x000000000000FFFF);
    return (uint32_t)v;
}

uint64_t ss_hilbert48_encode(uint32_t qx, uint32_t qy, uint32_t qz) {
    uint32_t x[3] = { qx & 0xffffu, qy & 0xffffu, qz & 0xffffu };
    for (uint32_t q = 1u << 15; q > 1u; q >>= 1) {
        uint32_t p = q - 1u;
        for (int i = 0; i < 3; ++i) {
            uint32_t set = 0u - (uint32_t)((x[i] & q) != 0u);
            uint32_t t = (x[0] ^ x[i]) & p & ~set;
            x[0] ^= t ^ (p & set);
            x[i] ^= t;
        }
    }
    x[1] ^= x[0];
    x[2] ^= x[1];
    uint32_t t = 0u;
    for (uint32_t q = 1u << 15; q > 1u; q >>= 1) {
        t ^= (q - 1u) & (0u - (uint32_t)((x[2] & q) != 0u));
    }
    x[0] ^= t; x[1] ^= t; x[2] ^= t;
    return (ss_spread3(x[0]) << 2) | (ss_spread3(x[1]) << 1) | ss_spread3(x[2]);
}

void ss_hilbert48_decode(uint64_t key48, uint32_t *qx, uint32_t *qy, uint32_t *qz) {
    uint32_t x[3] = {
        ss_compact3(key48 >> 2),
        ss_compact3(key48 >> 1),
        ss_compact3(key48)
    };
    uint32_t t = x[2] >> 1;
    x[2] ^= x[1];
    x[1] ^= x[0];
    x[0] ^= t;
    for (uint32_t q = 2u; q != (1u << 16); q <<= 1) {
        uint32_t p = q - 1u;
        for (int i = 2; i >= 0; --i) {
            uint32_t set = 0u - (uint32_t)((x[i] & q) != 0u);
            uint32_t sw = (x[0] ^ x[i]) & p & ~set;
            x[0] ^= sw ^ (p & set);
            x[i] ^= sw;
        }
    }
    if (qx) *qx = x[0] & 0xffffu;
    if (qy) *qy = x[1] & 0xffffu;
    if (qz) *qz = x[2] & 0xffffu;
}

static inline uint32_t ss_quantize_unit16(float v) {
    if (!isfinite(v) || v <= 0.0f) return 0u;
    if (v >= 1.0f) return 65535u;
    double q = floor((double)v * 65535.0 + 0.5);
    return q >= 65535.0 ? 65535u : (uint32_t)q;
}

/* L1d-resident 6-pass 8-bit LSB radix sort for 48-bit Hilbert keys (2 KiB stack histogram). */
static uint64_t *ss_radix_sort_u48(uint64_t *a, uint64_t *b, size_t count) {
    uint64_t *src = a;
    uint64_t *dst = b;
    size_t hist[256];
    for (unsigned shift = 0; shift < 48u; shift += 8u) {
        memset(hist, 0, sizeof(hist));
        for (size_t i = 0; i < count; ++i) {
            hist[(src[i] >> shift) & 0xffu]++;
        }
        /* Fast skip if all keys share the same byte in this pass. */
        if (hist[(src[0] >> shift) & 0xffu] == count) continue;
        size_t sum = 0;
        for (unsigned k = 0; k < 256u; ++k) {
            size_t c = hist[k];
            hist[k] = sum;
            sum += c;
        }
        for (size_t i = 0; i < count; ++i) {
            uint64_t v = src[i];
            dst[hist[(v >> shift) & 0xffu]++] = v;
        }
        uint64_t *tmp = src;
        src = dst;
        dst = tmp;
    }
    return src;
}

size_t ss_cloud_encode_hilbert_ws(const float *xyz_unit, size_t count,
                                  uint8_t *out, size_t out_cap,
                                  uint64_t *scratch_u64, size_t scratch_cap_u64) {
    if (!out || (count > 0 && !xyz_unit)) return 0;
    if (count == 0 || count > SIZE_MAX / (3u * sizeof(float)) || count > SIZE_MAX / (2u * sizeof(uint64_t))) return 0;

    enum { STACK_CLOUD_MAX = 512 };
    uint64_t stack_buf[STACK_CLOUD_MAX * 2];
    uint64_t *heap_buf = NULL;
    uint64_t *buf_a = NULL;
    uint64_t *buf_b = NULL;

    if (scratch_u64 && scratch_cap_u64 >= 2u * count) {
        buf_a = scratch_u64;
        buf_b = scratch_u64 + count;
    } else if (count <= STACK_CLOUD_MAX) {
        buf_a = stack_buf;
        buf_b = stack_buf + count;
    } else {
        heap_buf = (uint64_t *)malloc(2u * count * sizeof(uint64_t));
        if (!heap_buf) return 0;
        buf_a = heap_buf;
        buf_b = heap_buf + count;
    }

    for (size_t i = 0; i < count; ++i) {
        buf_a[i] = ss_hilbert48_encode(
            ss_quantize_unit16(xyz_unit[3u * i]),
            ss_quantize_unit16(xyz_unit[3u * i + 1u]),
            ss_quantize_unit16(xyz_unit[3u * i + 2u]));
    }
    const uint64_t *sorted = (count > 1u) ? ss_radix_sort_u48(buf_a, buf_b, count) : buf_a;
    size_t pos = 0;
    uint64_t prev = 0;
    for (size_t i = 0; i < count; ++i) {
        uint64_t diff = (i == 0) ? sorted[0] : (sorted[i] - prev);
        size_t need = ss_varint_len(diff);
        if (need > out_cap - pos) { free(heap_buf); return 0; }
        pos += ss_varint_put(out + pos, diff);
        prev = sorted[i];
    }
    free(heap_buf);
    return pos;
}

size_t ss_cloud_encode_hilbert(const float *xyz_unit, size_t count,
                               uint8_t *out, size_t out_cap) {
    return ss_cloud_encode_hilbert_ws(xyz_unit, count, out, out_cap, NULL, 0u);
}

int ss_cloud_decode_hilbert(const uint8_t *in, size_t in_len, size_t expected_count,
                            float *xyz_unit_out) {
    if ((expected_count > 0 && (!in || !xyz_unit_out))) return 0;
    if (expected_count > SIZE_MAX / (3u * sizeof(float))) return 0;
    size_t pos = 0;
    uint64_t key = 0;
    const uint64_t limit48 = UINT64_C(1) << 48;
    for (size_t i = 0; i < expected_count; ++i) {
        uint64_t diff = 0;
        if (!ss_varint_get(in, in_len, &pos, &diff)) return 0;
        key = (i == 0) ? diff : (key + diff);
        if (key >= limit48) return 0;
        uint32_t qx = 0, qy = 0, qz = 0;
        ss_hilbert48_decode(key, &qx, &qy, &qz);
        xyz_unit_out[3u * i]      = (float)((double)qx / 65535.0);
        xyz_unit_out[3u * i + 1u] = (float)((double)qy / 65535.0);
        xyz_unit_out[3u * i + 2u] = (float)((double)qz / 65535.0);
    }
    return pos == in_len ? 1 : 0;
}

/* ── 7. Cubic Kernel + Largest-Remainder Mass Apportionment + 99p Quantize ── */

double ss_cubic_kernel_weight(double u) {
    double a = fabs(u);
    if (a >= 1.0) return 0.0;
    double t = 1.0 - a * a;
    return t * t * t;
}

int ss_field_apportion_quantize_ws(const double *density, size_t cells, uint64_t target_mass,
                                   uint32_t *counts_out, uint8_t *field_u8_out,
                                   uint16_t *cell_bin_ws, size_t cell_bin_cap,
                                   SsQuantizeReport *report) {
    if (!density || !counts_out || !field_u8_out || cells == 0) return 0;
    if ((uint64_t)cells > (uint64_t)UINT32_MAX) return 0; /* keeps every product below 2^64 */
    if (target_mass > (uint64_t)UINT32_MAX * (uint64_t)cells) return 0;

    if (target_mass == 0) {
        memset(counts_out, 0, cells * sizeof(uint32_t));
        memset(field_u8_out, 0, cells);
        if (report) {
            *report = (SsQuantizeReport){0, 0, 0, 0, 1.0, 0.2 / 255.0, 1, 1};
        }
        return 1;
    }

    double sum_d = 0.0;
    for (size_t i = 0; i < cells; ++i) {
        if (!isfinite(density[i]) || density[i] < 0.0) return 0;
        sum_d += density[i];
    }
    if (sum_d <= 0.0) return 0;

    /* L1d-resident 2-pass 8-bit radix selection over 65,536 fractional remainder bins
     * (2 KiB stack histograms vs 256 KiB heap calloc; bit-exact largest-remainder mass conservation). */
    enum { FRAC_BINS = 65536, STACK_CELL_BINS = 2048 };
    uint16_t stack_bins[STACK_CELL_BINS];
    uint16_t *heap_bins = NULL;
    uint16_t *cell_bin = NULL;
    if (cell_bin_ws && cell_bin_cap >= cells) {
        cell_bin = cell_bin_ws;
    } else if (cells <= STACK_CELL_BINS) {
        cell_bin = stack_bins;
    } else {
        heap_bins = (uint16_t *)malloc(cells * sizeof(uint16_t));
        if (!heap_bins) return 0;
        cell_bin = heap_bins;
    }

    uint32_t hi_cnt[256] = {0};
    double norm = (double)target_mass / sum_d;
    uint64_t floor_sum = 0;
    for (size_t i = 0; i < cells; ++i) {
        double scaled = density[i] * norm;
        double fl = floor(scaled);
        if (fl > (double)(UINT32_MAX - 1u)) { free(heap_bins); return 0; }
        uint32_t c = (uint32_t)fl;
        counts_out[i] = c;
        floor_sum += c;
        double frac = scaled - fl;
        uint32_t b = 0;
        if (frac > 0.0) {
            double bd = floor(frac * (double)(FRAC_BINS - 1));
            b = bd >= (double)(FRAC_BINS - 1) ? (FRAC_BINS - 1u) : (uint32_t)(bd + 1.0);
            hi_cnt[b >> 8]++;
        }
        cell_bin[i] = (uint16_t)b;
    }

    if (floor_sum > target_mass) { free(heap_bins); return 0; }
    uint64_t rem = target_mass - floor_sum;

    /* Locate single global threshold bin from top down via 2x 8-bit L1d passes (2 KiB stack). */
    int thresh_bin = FRAC_BINS;
    uint64_t above = 0;
    if (rem > 0) {
        int win_hi = -1;
        for (int h = 255; h >= 0; --h) {
            if (above + hi_cnt[h] >= rem) {
                win_hi = h;
                break;
            }
            above += hi_cnt[h];
        }
        if (win_hi >= 0) {
            uint32_t lo_cnt[256] = {0};
            for (size_t i = 0; i < cells; ++i) {
                uint32_t b = cell_bin[i];
                if (b > 0 && (int)(b >> 8) == win_hi) {
                    lo_cnt[b & 0xffu]++;
                }
            }
            int min_l = (win_hi == 0) ? 1 : 0;
            for (int l = 255; l >= min_l; --l) {
                if (above + lo_cnt[l] >= rem) {
                    thresh_bin = (win_hi << 8) | l;
                    break;
                }
                above += lo_cnt[l];
            }
        }
    }
    uint64_t take_at_thresh = rem > above ? (rem - above) : 0;

    uint64_t apportioned = 0;
    uint32_t max_c = 0;
    size_t occupied = 0;
    for (size_t i = 0; i < cells; ++i) {
        int b = cell_bin[i];
        if (rem > 0 && (b > thresh_bin || (b == thresh_bin && take_at_thresh > 0))) {
            counts_out[i] += 1u;
            if (b == thresh_bin) --take_at_thresh;
        }
        uint32_t c = counts_out[i];
        apportioned += c;
        if (c > max_c) max_c = c;
        if (c > 0) ++occupied;
    }
    free(heap_bins);

    if (apportioned != target_mass) return 0;

    /* 99th-percentile scale via L1d-resident 4-pass 8-bit MSB radix selection (1 KiB stack vs 512 KiB heap). */
    uint32_t p99 = max_c;
    if (occupied > 0) {
        size_t target_rank = (occupied * 990u) / 1000u;
        if (target_rank >= occupied) target_rank = occupied - 1u;
        uint32_t prefix = 0u;
        size_t acc = 0;
        for (int shift = 24; shift >= 0; shift -= 8) {
            uint32_t hist[256] = {0};
            uint32_t mask = (shift == 24) ? 0u : (~0u << (shift + 8));
            for (size_t i = 0; i < cells; ++i) {
                uint32_t c = counts_out[i];
                if (c > 0u && (c & mask) == prefix) {
                    hist[(c >> shift) & 0xffu]++;
                }
            }
            uint32_t win = 0u;
            for (uint32_t b = 0; b < 256u; ++b) {
                if (acc + hist[b] > target_rank) { win = b; break; }
                acc += hist[b];
            }
            prefix |= (win << shift);
        }
        p99 = prefix;
    }

    double scale = (p99 <= 255u) ? 1.0 : ((double)p99 / 255.0);
    int used_p99 = 1;

    /* Quantize & check mass rule item 3: |sum(v * scale) - target_mass| <= cells * scale / 2 */
    double quant_sum = 0.0;
    for (size_t i = 0; i < cells; ++i) {
        double q = floor((double)counts_out[i] / scale + 0.5);
        uint8_t v = q >= 255.0 ? 255u : (uint8_t)q;
        field_u8_out[i] = v;
        quant_sum += (double)v * scale;
    }

    double bound = 0.5 * (double)cells * scale;
    if (fabs(quant_sum - (double)target_mass) > bound) {
        /* Fallback to max-count scale so nothing saturates and mass rule item 3 holds strictly */
        scale = (max_c <= 255u) ? 1.0 : ((double)max_c / 255.0);
        used_p99 = 0;
        quant_sum = 0.0;
        for (size_t i = 0; i < cells; ++i) {
            double q = floor((double)counts_out[i] / scale + 0.5);
            uint8_t v = q >= 255.0 ? 255u : (uint8_t)q;
            field_u8_out[i] = v;
            quant_sum += (double)v * scale;
        }
        bound = 0.5 * (double)cells * scale;
    }

    int mass_ok = (apportioned == target_mass) && (fabs(quant_sum - (double)target_mass) <= bound + 1e-6);
    if (report) {
        *report = (SsQuantizeReport){
            target_mass,
            apportioned,
            max_c,
            p99,
            scale,
            0.2 / scale / 255.0,
            used_p99,
            mass_ok
        };
    }
    return mass_ok;
}

int ss_field_apportion_quantize(const double *density, size_t cells, uint64_t target_mass,
                                uint32_t *counts_out, uint8_t *field_u8_out,
                                SsQuantizeReport *report) {
    return ss_field_apportion_quantize_ws(density, cells, target_mass,
                                          counts_out, field_u8_out, NULL, 0u, report);
}

/* ── 8. Kilobyte-Scale Bidirectional Pass-H Softspace IR Container (AQSS) ── */

static inline void ss_put_u32_le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xffu);
    p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu);
    p[3] = (uint8_t)((v >> 24) & 0xffu);
}

static inline uint32_t ss_get_u32_le(const uint8_t *p) {
    return (uint32_t)p[0]
         | ((uint32_t)p[1] << 8)
         | ((uint32_t)p[2] << 16)
         | ((uint32_t)p[3] << 24);
}

size_t ss_ir_pack(const uint8_t *src, size_t src_len, uint32_t domain,
                  uint32_t epoch, uint32_t key, uint8_t *out, size_t out_cap) {
    if (!src || !out || !ss_size_valid(src_len)) return 0;
    size_t count = ss_group_count(src_len);
    if (count > (SIZE_MAX - 68u) / 16u) return 0;
    size_t total = 20u + 48u + count * 16u;
    if (out_cap < total) return 0;

    SsVault v;
    memset(&v, 0, sizeof(v));
    if (!ss_vault_init(&v, src, src_len, domain, epoch, key)) return 0;

    /* 20 B AQSS container preamble */
    out[0] = 'A'; out[1] = 'Q'; out[2] = 'S'; out[3] = 'S';
    ss_put_u32_le(out + 4, (uint32_t)src_len);
    ss_put_u32_le(out + 8, domain);
    ss_put_u32_le(out + 12, epoch);
    ss_put_u32_le(out + 16, key);

    /* 48 B SipHash-2-4 sealed macrostate header (3 carriers) */
    size_t pos = 20u;
    for (int i = 0; i < 3; ++i) {
        for (int j = 0; j < 4; ++j) {
            ss_put_u32_le(out + pos, v.header[i].w[j]);
            pos += 4u;
        }
    }
    /* count * 16 B Pass-H carriers */
    for (size_t i = 0; i < count; ++i) {
        for (int j = 0; j < 4; ++j) {
            ss_put_u32_le(out + pos, v.particles[i].w[j]);
            pos += 4u;
        }
    }

    ss_vault_free(&v);
    return pos;
}

size_t ss_ir_unpack(const uint8_t *packed, size_t packed_len,
                    uint8_t *out, size_t out_cap) {
    if (!packed || !out || packed_len < 68u) return 0;
    if (packed[0] != 'A' || packed[1] != 'Q' || packed[2] != 'S' || packed[3] != 'S') return 0;
    uint32_t src_len = ss_get_u32_le(packed + 4);
    uint32_t domain  = ss_get_u32_le(packed + 8);
    uint32_t epoch   = ss_get_u32_le(packed + 12);
    uint32_t key     = ss_get_u32_le(packed + 16);
    if (!ss_size_valid(src_len) || out_cap < src_len) return 0;
    size_t count = ss_group_count(src_len);
    if (count > (SIZE_MAX - 68u) / 16u) return 0;
    size_t expected = 20u + 48u + count * 16u;
    if (packed_len != expected) return 0; /* truncated and oversized containers both stop here */

    SsVault v;
    memset(&v, 0, sizeof(v));
    v.nbytes = src_len;
    v.count = count;
    v.domain = domain;
    v.epoch = epoch;
    v.key = key;
    v.particles = (SsCarrier16 *)malloc(count * sizeof(SsCarrier16));
    v.scratch = (SsCarrier16 *)malloc(count * sizeof(SsCarrier16));
    if (!v.particles || !v.scratch) {
        ss_vault_free(&v);
        return 0;
    }

    size_t pos = 20u;
    for (int i = 0; i < 3; ++i) {
        for (int j = 0; j < 4; ++j) {
            v.header[i].w[j] = ss_get_u32_le(packed + pos);
            pos += 4u;
        }
    }
    for (size_t i = 0; i < count; ++i) {
        for (int j = 0; j < 4; ++j) {
            v.particles[i].w[j] = ss_get_u32_le(packed + pos);
            pos += 4u;
        }
    }

    int ok = ss_vault_read(&v, epoch, out, src_len);
    ss_vault_free(&v);
    if (!ok) memset(out, 0, src_len); /* nothing recoverable leaves a rejected container */
    return ok ? (size_t)src_len : 0;
}

/* ── 9. Pure Native 4K/8K Tiled Photorealistic Optical Boundary Kernel ───── */

static inline float ss_aces_tonemap(float x) {
    float a = 2.51f, b = 0.03f, c = 2.43f, d = 0.59f, e = 0.14f;
    float y = (x * (a * x + b)) / (x * (c * x + d) + e);
    /* NaN compares false on both sides and lands on 0, so the 8-bit conversion stays defined. */
    return y > 0.0f ? (y > 1.0f ? 1.0f : y) : 0.0f;
}

static inline float ss_clamp01(float x) {
    return x < 0.0f ? 0.0f : (x > 1.0f ? 1.0f : x);
}

static void ss_studio_env(float dx, float dy, float dz, float out_rgb[3]) {
    /* Pure dark studio ceiling with two calibrated procedural softboxes + rim glow */
    float sky = ss_clamp01(dy * 0.5f + 0.5f);
    float r = 0.018f + 0.032f * sky;
    float g = 0.022f + 0.038f * sky;
    float b = 0.028f + 0.046f * sky;

    /* Warm key softbox (upper left) */
    float kdot = dx * -0.52f + dy * 0.78f + dz * 0.35f;
    if (kdot > 0.72f) {
        float s = ss_clamp01((kdot - 0.72f) / 0.24f);
        float w = s * s * (3.0f - 2.0f * s) * 2.45f;
        r += w * 1.04f; g += w * 0.98f; b += w * 0.90f;
    }
    /* Cool rim strip (upper right-back) */
    float rdot = dx * 0.64f + dy * 0.52f + dz * -0.56f;
    if (rdot > 0.78f) {
        float s = ss_clamp01((rdot - 0.78f) / 0.20f);
        float w = s * s * (3.0f - 2.0f * s) * 1.85f;
        r += w * 0.74f; g += w * 0.92f; b += w * 1.10f;
    }
    out_rgb[0] = r; out_rgb[1] = g; out_rgb[2] = b;
}

int ss_render_optical_tile_rgba(const SsLattice *lat, const SsPolicy64 *policy,
                                const SsOpticalTileSpec *spec, uint8_t *rgba_out) {
    if (!ss_lattice_ready(lat) || !spec || !rgba_out || !spec->full_width || !spec->full_height
        || !spec->tile_w || !spec->tile_h) {
        return 0;
    }
    if (!isfinite(spec->ior) || !isfinite(spec->yaw) || !isfinite(spec->pitch)
        || !isfinite(spec->absorption[0]) || !isfinite(spec->absorption[1]) || !isfinite(spec->absorption[2])) {
        return 0;
    }
    SsPolicy64 pol = policy ? *policy : ss_baseline_policy();
    float ior = spec->ior > 1.01f ? spec->ior : 1.333f;
    float f0 = ((ior - 1.0f) / (ior + 1.0f));
    f0 = f0 * f0;

    float cy = cosf(spec->yaw), sy = sinf(spec->yaw);
    float cp = cosf(spec->pitch), sp = sinf(spec->pitch);
    float aspect = (float)spec->full_width / (float)spec->full_height;
    float cell_m = 1.0f / (float)lat->nz;

    /* Camera position orbiting the center (0.5, 0.28, 0.5) of the reversible lattice */
    float cam_dist = 1.75f;
    float cam_x = 0.5f + cam_dist * sy * cp;
    float cam_y = 0.30f + cam_dist * sp;
    float cam_z = 0.5f + cam_dist * cy * cp;

    /* Camera basis (forward, right, up) */
    float fx = 0.5f - cam_x, fy = 0.22f - cam_y, fz = 0.5f - cam_z;
    float fl = sqrtf(fx * fx + fy * fy + fz * fz);
    fx /= fl; fy /= fl; fz /= fl;
    float rx = fz, ry = 0.0f, rz = -fx;
    float rl = sqrtf(rx * rx + rz * rz);
    if (rl > 1e-6f) { rx /= rl; rz /= rl; } else { rx = 1.0f; rz = 0.0f; }
    float ux = ry * fz - rz * fy;
    float uy = rz * fx - rx * fz;
    float uz = rx * fy - ry * fx;

    for (uint32_t ty = 0; ty < spec->tile_h; ++ty) {
        uint32_t py = spec->tile_y + ty;
        float ndc_y = 1.0f - 2.0f * (((float)py + 0.5f) / (float)spec->full_height);
        for (uint32_t tx = 0; tx < spec->tile_w; ++tx) {
            uint32_t px = spec->tile_x + tx;
            float ndc_x = (2.0f * (((float)px + 0.5f) / (float)spec->full_width) - 1.0f) * aspect;

            float ddx = fx + ndc_x * 0.55f * rx + ndc_y * 0.55f * ux;
            float ddy = fy + ndc_x * 0.55f * ry + ndc_y * 0.55f * uy;
            float ddz = fz + ndc_x * 0.55f * rz + ndc_y * 0.55f * uz;
            float dl = sqrtf(ddx * ddx + ddy * ddy + ddz * ddz);
            ddx /= dl; ddy /= dl; ddz /= dl;

            float out_r = 0.0f, out_g = 0.0f, out_b = 0.0f;

            /* Intersect mean optical surface plane y = 0.285 and refine via Hermite-secant normal */
            if (ddy < -1e-4f) {
                float t_hit = (0.285f - cam_y) / ddy;
                if (t_hit > 0.05f && t_hit < 12.0f) {
                    float hx = cam_x + ddx * t_hit;
                    float hz = cam_z + ddz * t_hit;
                    float rad = hypotf(hx - 0.5f, hz - 0.5f);
                    /* Smooth radial studio fade into pure #000000 negative space */
                    if (rad < 1.15f) {
                        float vignette = ss_clamp01(1.0f - (rad - 0.58f) / 0.57f);
                        vignette = vignette * vignette * (3.0f - 2.0f * vignette);

                        float gx_f = ss_clamp01(hx) * (float)(lat->nx - 2u);
                        float gz_f = ss_clamp01(hz) * (float)(lat->nz - 2u);
                        int ix = (int)gx_f;
                        int iz = (int)gz_f;
                        SsCellSurface q[4];
                        ss_lattice_surface(lat, ix, iz, &q[0]);
                        ss_lattice_surface(lat, ix + 1, iz, &q[1]);
                        ss_lattice_surface(lat, ix, iz + 1, &q[2]);
                        ss_lattice_surface(lat, ix + 1, iz + 1, &q[3]);

                        SsReconBasis basis = ss_recon_basis(q, gx_f - (float)ix, gz_f - (float)iz, cell_m, cell_m);
                        SsReconstruction rec = ss_apply_policy(&pol, &basis);

                        /* Surface normal from reconstructed Hermite slope */
                        float nx = -rec.dx, ny = 1.0f, nz = -rec.dz;
                        float nl = sqrtf(nx * nx + ny * ny + nz * nz);
                        nx /= nl; ny /= nl; nz /= nl;

                        /* Schlick Fresnel */
                        float ndotv = ss_clamp01(-(ddx * nx + ddy * ny + ddz * nz));
                        float fresnel = f0 + (1.0f - f0) * powf(1.0f - ndotv, 5.0f);

                        /* Mirror reflection into dual studio softboxes */
                        float dot2 = 2.0f * (ddx * nx + ddy * ny + ddz * nz);
                        float rfx = ddx - dot2 * nx;
                        float rfy = ddy - dot2 * ny;
                        float rfz = ddz - dot2 * nz;
                        float env_rgb[3];
                        ss_studio_env(rfx, rfy, rfz, env_rgb);

                        /* Analytical Snell refraction + Beer-Lambert absorption + caustic lens */
                        float eta = 1.0f / ior;
                        float k_snell = 1.0f - eta * eta * (1.0f - ndotv * ndotv);
                        float path_len = (0.285f + q[0].value * 0.45f) / fmaxf(0.25f, sqrtf(fmaxf(0.05f, k_snell)));
                        float tr_r = expf(-spec->absorption[0] * path_len);
                        float tr_g = expf(-spec->absorption[1] * path_len);
                        float tr_b = expf(-spec->absorption[2] * path_len);

                        /* Caustic focusing from local curvature & compression */
                        float caustic = 0.08f + 0.58f * ss_clamp01(q[0].compression * 1.4f + rec.roughness * 0.65f);
                        float floor_r = caustic * tr_r;
                        float floor_g = caustic * tr_g * 1.08f;
                        float floor_b = caustic * tr_b * 1.16f;

                        /* Sharp studio glint on high-curvature crests */
                        float hx_l = -0.45f - ddx, hy_l = 0.80f - ddy, hz_l = 0.35f - ddz;
                        float hl = sqrtf(hx_l * hx_l + hy_l * hy_l + hz_l * hz_l);
                        float spec_glint = powf(ss_clamp01((nx * hx_l + ny * hy_l + nz * hz_l) / hl), 96.0f) * 1.8f;

                        out_r = ((1.0f - fresnel) * floor_r + fresnel * env_rgb[0] + spec_glint) * vignette;
                        out_g = ((1.0f - fresnel) * floor_g + fresnel * env_rgb[1] + spec_glint * 0.98f) * vignette;
                        out_b = ((1.0f - fresnel) * floor_b + fresnel * env_rgb[2] + spec_glint * 0.96f) * vignette;
                    }
                }
            }

            /* ACES filmic tone map + sRGB gamma 2.2 */
            float mr = powf(ss_aces_tonemap(out_r), 1.0f / 2.2f);
            float mg = powf(ss_aces_tonemap(out_g), 1.0f / 2.2f);
            float mb = powf(ss_aces_tonemap(out_b), 1.0f / 2.2f);

            size_t off = ((size_t)ty * spec->tile_w + tx) * 4u;
            rgba_out[off]     = (uint8_t)(mr * 255.0f + 0.5f);
            rgba_out[off + 1] = (uint8_t)(mg * 255.0f + 0.5f);
            rgba_out[off + 2] = (uint8_t)(mb * 255.0f + 0.5f);
            rgba_out[off + 3] = 255u;
        }
    }
    return 1;
}

/* ── 10. Crystalline Time Geometrical Constant & Sovereign Habit Projection ─ */

uint32_t ss_crystal_phase_jump(uint32_t phase0, int64_t delta_monolayers) {
    const int64_t M = (int64_t)SS_CRYSTAL_MODULUS;
    int64_t base = (int64_t)(phase0 % SS_CRYSTAL_MODULUS);
    int64_t rem = delta_monolayers % M;
    if (rem < 0) rem += M;
    uint64_t step_shift = ((uint64_t)rem * (uint64_t)SS_CRYSTAL_GOLDEN_STEP) % (uint64_t)SS_CRYSTAL_MODULUS;
    return (uint32_t)(((uint64_t)base + step_shift) % (uint64_t)SS_CRYSTAL_MODULUS);
}

uint32_t ss_crystal_monolayer_index(uint32_t phase0, uint32_t phase_n) {
    uint64_t p0 = phase0 % SS_CRYSTAL_MODULUS;
    uint64_t pn = phase_n % SS_CRYSTAL_MODULUS;
    uint64_t diff = (pn >= p0) ? (pn - p0) : ((uint64_t)SS_CRYSTAL_MODULUS + pn - p0);
    return (uint32_t)((diff * (uint64_t)SS_CRYSTAL_GOLDEN_INV) % (uint64_t)SS_CRYSTAL_MODULUS);
}

void ss_crystal_project_habit(uint64_t personal_salt, uint64_t monolayers,
                              const float spectrum32[32], SsCrystalHabit *out) {
    if (!out) return;
    uint64_t mix = ss_splitmix64(personal_salt ^ UINT64_C(0x4352595354414c31));
    uint32_t phase0 = (uint32_t)(mix % (uint64_t)SS_CRYSTAL_MODULUS);
    uint32_t coord = ss_crystal_phase_jump(phase0, (int64_t)monolayers);

    /* Accumulate spectral energy across low (form), mid (function), high (generalization) H_32 bands */
    float e_low = 0.0f, e_mid = 0.0f, e_high = 0.0f;
    if (spectrum32) {
        for (int k = 0; k < 32; ++k) {
            float v = isfinite(spectrum32[k]) ? fminf(fabsf(spectrum32[k]), 1.0e6f) : 0.0f;
            if (k < 10) e_low += v;
            else if (k < 21) e_mid += v;
            else e_high += v;
        }
    }
    float e_tot = e_low + e_mid + e_high + 1e-5f;
    float f_high = e_high / e_tot;
    float f_low = e_low / e_tot;

    uint32_t sym_seed = (uint32_t)((mix >> 16) % 14u);
    uint32_t mono_bias = (uint32_t)((uint64_t)(f_high * 12.0f) + (monolayers % 5u));
    out->phase_coord = coord;
    out->symmetry_order = 3u + ((sym_seed + mono_bias) % 14u); /* 3 .. 16 */
    out->ring_count = 4u + (uint32_t)(((mix >> 31) + (uint64_t)(f_low * 9.0f)) % 6u); /* 4 .. 9 */
    out->chirality = ((mix ^ monolayers) & 1u) ? 1 : -1;

    float base_sharp = (float)((mix >> 40) & 0xffu) / 255.0f;
    out->facet_sharpness = ss_clamp01(0.22f + 0.52f * base_sharp + 0.26f * f_high * SS_AQUARIUS_STAGNATION_K);

    double norm_theta = ((double)coord / (double)SS_CRYSTAL_MODULUS) * 6.283185307179586 - 3.141592653589793;
    out->phase_angle_rad = (float)norm_theta;
    out->dispersion_ior = 1.31f + 1.11f * ss_clamp01(0.35f * base_sharp + 0.65f * (e_mid / e_tot));

    /* Sovereign mineral chromatic habit via golden-angle hue + modest saturation so white/black clarity holds */
    float hue = fmodf((float)((mix & 0xffffu) / 65536.0) + (float)monolayers * 0.0381966f + f_high * 0.31f, 1.0f);
    if (hue < 0.0f) hue += 1.0f;
    float ang = hue * 6.2831853f;
    out->primary_rgb[0] = ss_clamp01(0.76f + 0.22f * cosf(ang));
    out->primary_rgb[1] = ss_clamp01(0.78f + 0.20f * cosf(ang - 2.0943951f));
    out->primary_rgb[2] = ss_clamp01(0.80f + 0.20f * cosf(ang + 2.0943951f));
}

/* ── 11. Incremental Seal: O(changed) Commits, Sparse Involutory Patches ───── */

static SsSipHash ss_seal_hash_start(uint64_t k0, uint64_t k1) {
    SsSipHash h = {
        k0 ^ UINT64_C(0x736f6d6570736575),
        k1 ^ UINT64_C(0x646f72616e646f6d),
        k0 ^ UINT64_C(0x6c7967656e657261),
        k1 ^ UINT64_C(0x7465646279746573),
        0
    };
    return h;
}

/* Share the five subkey calls on AVX2 Clang to limit stack and code size.
 * On GCC, inline the small hash operations inside the derivation. */
#if defined(__clang__) && defined(__AVX2__)
__attribute__((noinline))
#elif defined(__GNUC__) && !defined(__clang__)
__attribute__((flatten))
#endif
static uint64_t ss_seal_prf(uint64_t k0, uint64_t k1, uint64_t a, uint64_t b, uint64_t c) {
    SsSipHash h = ss_seal_hash_start(k0, k1);
    ss_hash_word(&h, a);
    ss_hash_word(&h, b);
    ss_hash_word(&h, c);
    return ss_hash_finish(h);
}

/* Independent, position-bound SipHash-2-4 terms with double-width finalization.
 * Sum each lane modulo 2^64. Inlining exposes the fixed trip count to the
 * vectorizer in a full batch and leaves a single term for sparse updates. */
#if defined(__clang__) || defined(__GNUC__)
__attribute__((always_inline))
#endif
static inline SsDigest128 ss_seal_terms(const uint64_t k[4], uint64_t start,
                                        const SsCarrier16 *p, size_t count) {
    SsDigest128 sum = {0, 0};
    for (size_t j = 0; j < count; ++j) {
        SsSipHash h = ss_seal_hash_start(k[0], k[1]);
        h.b ^= 0xee;
        ss_hash_word(&h, start + j);
        ss_hash_carrier(&h, p[j]);
        ss_hash_word(&h, h.bytes << 56);
        h.c ^= 0xee;
        for (int i = 0; i < 4; ++i) ss_hash_round(&h);
        SsDigest128 t;
        t.lo = h.a ^ h.b ^ h.c ^ h.d;
        h.b ^= 0xdd;
        for (int i = 0; i < 4; ++i) ss_hash_round(&h);
        t.hi = h.a ^ h.b ^ h.c ^ h.d;
        sum.lo += t.lo;
        sum.hi += t.hi;
    }
    return sum;
}

static inline SsDigest128 ss_seal_term(const uint64_t k[4], uint64_t idx, SsCarrier16 p) {
    return ss_seal_terms(k, idx, &p, 1);
}

/* Initialization and decoding batch only complete seven-byte groups.
 * Verification needs the carriers alone, so it can include a partial group. */
enum { SS_SEAL_BATCH = 4 };

static SsDigest128 ss_seal_batch(const uint64_t k[4], size_t start, const SsCarrier16 p[SS_SEAL_BATCH]) {
    return ss_seal_terms(k, start, p, SS_SEAL_BATCH);
}

/* Give the compiler both independent tags together. Each follows the
 * same word order and four final rounds as ss_hash_finish. */
#if defined(__GNUC__) || defined(__clang__)
__attribute__((flatten))
#endif
static void ss_seal_make_header(const SsSealVault *v, uint32_t epoch, SsDigest128 sum,
                                SsCarrier16 h[4]) {
    uint64_t meta = (uint64_t)v->domain | ((uint64_t)epoch << 32);
    SsSipHash a = ss_seal_hash_start(v->k[0] ^ UINT64_C(0x4845414445523031), v->k[3]);
    SsSipHash b = ss_seal_hash_start(v->k[2] ^ UINT64_C(0x4845414445523032), v->k[1]);
    ss_hash_word(&a, sum.lo);
    ss_hash_word(&b, sum.lo);
    ss_hash_word(&a, sum.hi);
    ss_hash_word(&b, sum.hi);
    ss_hash_word(&a, (uint64_t)v->nbytes);
    ss_hash_word(&b, (uint64_t)v->nbytes);
    ss_hash_word(&a, meta);
    ss_hash_word(&b, meta);
    /* Interleave the two independent ss_hash_finish sequences. */
    ss_hash_word(&a, a.bytes << 56);
    ss_hash_word(&b, b.bytes << 56);
    a.c ^= 0xff;
    b.c ^= 0xff;
    for (int i = 0; i < 4; ++i) {
        ss_hash_round(&a);
        ss_hash_round(&b);
    }
    uint64_t t0 = a.a ^ a.b ^ a.c ^ a.d;
    uint64_t t1 = b.a ^ b.b ^ b.c ^ b.d;
    uint32_t key = v->carrier_key ^ 0x5345414cu;
    const uint64_t m56 = (UINT64_C(1) << 56) - 1u;
    const uint64_t bits[4] = {
        (uint64_t)v->nbytes | ((uint64_t)(v->domain & 0xffffffu) << 32),
        (uint64_t)(v->domain >> 24) | ((uint64_t)epoch << 8) | ((t0 & 65535u) << 40),
        ((t0 >> 16) | (t1 << 48)) & m56,
        t1 >> 8
    };
    for (uint32_t j = 0; j < 4; ++j) h[j] = ss_pack_carrier(bits[j], 2, j, key);
}

static int ss_seal_shape(const SsSealVault *v) {
    return v && v->particles && ss_size_valid(v->nbytes) && ss_group_count(v->nbytes) == v->count;
}

static int ss_seal_header_ok(const SsSealVault *v, uint32_t epoch) {
    SsCarrier16 expected[4];
    ss_seal_make_header(v, epoch, v->sum, expected);
    uint32_t ok = (uint32_t)ss_ct_memeq_impl(v->header, expected, sizeof(expected));
    uint32_t recheck = (uint32_t)ss_ct_memeq_impl(expected, v->header, sizeof(expected));
    ss_secure_zero_impl(expected, sizeof(expected));
    return (int)(ok & recheck);
}

int ss_seal_init(SsSealVault *v, const void *data, size_t n, uint32_t domain,
                 uint32_t epoch, const uint8_t key[16]) {
    if (!v || !data || !key || !ss_size_valid(n) || v->particles) return 0;
    SsSealVault next;
    memset(&next, 0, sizeof(next));
    uint64_t k0 = 0, k1 = 0;
    for (int i = 0; i < 8; ++i) {
        k0 |= (uint64_t)key[i] << (8 * i);
        k1 |= (uint64_t)key[8 + i] << (8 * i);
    }
    /* Domain-separated subkeys: two digest lanes plus the fixed carrier MAC key. */
    next.k[0] = ss_seal_prf(k0, k1, 0x4c414e4530u, domain, 0);
    next.k[1] = ss_seal_prf(k0, k1, 0x4c414e4531u, domain, 0);
    next.k[2] = ss_seal_prf(k0, k1, 0x4c414e4532u, domain, 0);
    next.k[3] = ss_seal_prf(k0, k1, 0x4c414e4533u, domain, 0);
    next.carrier_key = (uint32_t)ss_seal_prf(k0, k1, 0x43415252u, domain, 0);
    next.count = ss_group_count(n);
    next.nbytes = n;
    next.domain = domain;
    next.epoch = epoch;
    next.particles = malloc(next.count * sizeof(*next.particles));
    if (!next.particles) return 0;
    const uint8_t *src = (const uint8_t *)data;
    uint64_t lo = 0, hi = 0;
    const size_t count = next.count;
    SsCarrier16 *out = next.particles;
    const uint32_t ckey = next.carrier_key;
    const uint64_t *kk = next.k;
    const size_t bulk = n / (7u * SS_SEAL_BATCH) * SS_SEAL_BATCH;
#ifdef _OPENMP
#pragma omp parallel for reduction(+:lo, hi) schedule(static)
#endif
    for (size_t i = 0; i < bulk; i += SS_SEAL_BATCH) {
        for (size_t j = i; j < i + SS_SEAL_BATCH; ++j)
            out[j] = ss_pack_carrier(ss_load_payload7(src + 7u * j, 7u), 0, (uint32_t)j, ckey);
        SsDigest128 t = ss_seal_batch(kk, i, out + i);
        lo += t.lo;
        hi += t.hi;
    }
    for (size_t i = bulk; i < count; ++i) {
        SsCarrier16 p = ss_pack_carrier(ss_load_payload7(src + 7u * i, ss_group_len(n, i)), 0, (uint32_t)i, ckey);
        out[i] = p;
        SsDigest128 t = ss_seal_term(kk, i, p);
        lo += t.lo;
        hi += t.hi;
    }
    next.sum.lo = lo;
    next.sum.hi = hi;
    ss_seal_make_header(&next, epoch, next.sum, next.header);
    next.traffic.logical_written = n;
    next.traffic.carrier_written = (next.count + 4u) * 16u;
    k0 = k1 = 0;
    *v = next;
    ss_secure_zero_impl(&next, sizeof(next));
    return 1;
}

void ss_seal_free(SsSealVault *v) {
    if (!v) return;
    if (v->particles) ss_secure_zero_impl(v->particles, v->count * sizeof(*v->particles));
    free(v->particles);
    ss_secure_zero_impl(v, sizeof(*v));
}

/* Reuse this loop for reads and verification. Read each carrier before
 * its output store, even when the caller's buffers overlap in serial code.
 * The same local copies feed validation, the digest and the output.
 * On AVX2 Clang keep decoding and validation as loops to limit code size.
 * The independent digest terms are still vectorized as a batch. */
static uint32_t ss_seal_audit_bulk(const SsSealVault *v, size_t bulk, uint8_t *dst,
                                   SsDigest128 *sum) {
    const SsCarrier16 *particles = v->particles;
    const uint32_t ckey = v->carrier_key;
    const uint64_t *kk = v->k;
    uint64_t lo = 0, hi = 0;
    uint32_t invalid = 0;
#ifdef _OPENMP
#pragma omp parallel for reduction(+:lo, hi) reduction(|:invalid) schedule(static)
#endif
    for (size_t i = 0; i < bulk; i += SS_SEAL_BATCH) {
        SsCarrier16 p[SS_SEAL_BATCH];
        if (dst) {
#if defined(__clang__) && defined(__AVX2__)
#pragma clang loop unroll(disable)
#endif
            for (size_t j = 0; j < SS_SEAL_BATCH; ++j) {
                uint32_t idx = (uint32_t)(i + j);
                p[j] = particles[i + j];
                ss_store_payload7(dst + 7u * (i + j), 7u, ss_extract_carrier(p[j], idx));
            }
        } else {
            memcpy(p, particles + i, sizeof(p));
        }
#if defined(__clang__) && defined(__AVX2__)
#pragma clang loop unroll(disable)
#endif
        for (size_t j = 0; j < SS_SEAL_BATCH; ++j)
            invalid |= (uint32_t)ss_valid_carrier(p[j], 0, (uint32_t)(i + j), ckey) ^ 1u;
        SsDigest128 t = ss_seal_batch(kk, i, p);
        lo += t.lo;
        hi += t.hi;
    }
    sum->lo = lo;
    sum->hi = hi;
    return invalid;
}

/* Specialize the short tail for reads and verification. Audit every
 * carrier even after an error. The caller scrubs the output on failure. */
#if defined(__clang__)
__attribute__((always_inline))
#endif
static inline int ss_seal_audit(SsSealVault *v, uint32_t expected_epoch, uint8_t *dst) {
    const size_t n = v->nbytes;
    const size_t count = v->count;
    const SsCarrier16 *particles = v->particles;
    const uint32_t ckey = v->carrier_key;
    const uint64_t *kk = v->k;
    const size_t bulk = (dst ? n / 7u : count) / SS_SEAL_BATCH * SS_SEAL_BATCH;
    SsDigest128 sum = {0, 0};
    uint32_t invalid = bulk ? ss_seal_audit_bulk(v, bulk, dst, &sum) : 0;
    for (size_t i = bulk; i < count; ++i) {
        SsCarrier16 p = particles[i];
        invalid |= (uint32_t)ss_valid_carrier(p, 0, (uint32_t)i, ckey) ^ 1u;
        SsDigest128 t = ss_seal_term(kk, i, p);
        sum.lo += t.lo;
        sum.hi += t.hi;
        if (dst) ss_store_payload7(dst + 7u * i, ss_group_len(n, i), ss_extract_carrier(p, (uint32_t)i));
    }
    v->traffic.carrier_read += (count + 4u) * 16u;
    uint64_t diff = (sum.lo ^ v->sum.lo) | (sum.hi ^ v->sum.hi);
    uint32_t sum_ok = (uint32_t)(((diff | (0u - diff)) >> 63) ^ 1u);
    return (int)((invalid ^ 1u) & sum_ok & (uint32_t)ss_seal_header_ok(v, expected_epoch));
}

int ss_seal_verify(SsSealVault *v, uint32_t expected_epoch) {
    if (!ss_seal_shape(v) || v->epoch != expected_epoch) return 0;
    return ss_seal_audit(v, expected_epoch, NULL);
}

int ss_seal_read(SsSealVault *v, uint32_t expected_epoch, void *out, size_t n) {
    if (!out || !ss_seal_shape(v) || n != v->nbytes || v->epoch != expected_epoch) return 0;
    if (!ss_seal_audit(v, expected_epoch, out)) {
        ss_secure_zero_impl(out, n);
        return 0;
    }
    v->traffic.logical_read += n;
    return 1;
}

static int ss_seal_range_ok(const SsSealVault *v, size_t offset, size_t len) {
    return len > 0 && offset < v->nbytes && len <= v->nbytes - offset;
}

int ss_seal_read_range(SsSealVault *v, uint32_t expected_epoch, size_t offset,
                       void *out, size_t len) {
    if (!out || !ss_seal_shape(v) || v->epoch != expected_epoch || !ss_seal_range_ok(v, offset, len)
        || !ss_seal_header_ok(v, expected_epoch)) {
        return 0;
    }
    uint8_t *dst = (uint8_t *)out;
    size_t first = offset / 7u, last = (offset + len - 1u) / 7u;
    uint32_t invalid = 0;
    for (size_t i = first; i <= last; ++i) {
        SsCarrier16 p = v->particles[i];
        invalid |= (uint32_t)ss_valid_carrier(p, 0, (uint32_t)i, v->carrier_key) ^ 1u;
        uint8_t group[7];
        ss_store_payload7(group, 7, ss_extract_carrier(p, (uint32_t)i));
        size_t base = 7u * i;
        size_t from = offset > base ? offset - base : 0u;
        size_t to = offset + len < base + 7u ? offset + len - base : 7u;
        memcpy(dst + (base + from - offset), group + from, to - from);
    }
    v->traffic.carrier_read += (last - first + 1u + 4u) * 16u;
    if (invalid) {
        ss_secure_zero_impl(dst, len);
        return 0;
    }
    v->traffic.logical_read += len;
    return 1;
}

/* Re-seals carrier i to hold `bits`, accumulating the digest delta and optional patch entry. */
static void ss_seal_replace(SsSealVault *v, size_t i, uint64_t bits, SsDigest128 *delta,
                            SsSealPatchEntry *entry) {
    SsCarrier16 old = v->particles[i];
    SsCarrier16 fresh = ss_pack_carrier(bits, 0, (uint32_t)i, v->carrier_key);
    SsDigest128 a = ss_seal_term(v->k, i, old), b = ss_seal_term(v->k, i, fresh);
    delta->lo += b.lo - a.lo;
    delta->hi += b.hi - a.hi;
    if (entry) {
        entry->index = (uint32_t)i;
        entry->x = ss_xor_carrier(old, fresh);
    }
    v->particles[i] = fresh;
}

static void ss_seal_finish_commit(SsSealVault *v, uint32_t to_epoch, SsDigest128 delta,
                                  SsSealPatch *patch, size_t entries) {
    if (patch) {
        memcpy(patch->before, v->header, sizeof(patch->before));
        patch->from_epoch = v->epoch;
    }
    v->sum.lo += delta.lo;
    v->sum.hi += delta.hi;
    v->epoch = to_epoch;
    ss_seal_make_header(v, to_epoch, v->sum, v->header);
    if (patch) {
        memcpy(patch->after, v->header, sizeof(patch->after));
        patch->to_epoch = to_epoch;
        patch->entry_count = entries;
        patch->nbytes = v->nbytes;
        patch->domain = v->domain;
        patch->delta = delta;
    }
    v->traffic.carrier_written += (entries + 4u) * 16u;
}

int ss_seal_commit_range(SsSealVault *v, uint32_t from_epoch, uint32_t to_epoch,
                         size_t offset, const void *data, size_t len, SsSealPatch *patch) {
    if (!data || !ss_seal_shape(v) || v->epoch != from_epoch || !ss_seal_range_ok(v, offset, len)
        || (patch && patch->entries) || !ss_seal_header_ok(v, from_epoch)) {
        return 0;
    }
    const uint8_t *src = (const uint8_t *)data;
    size_t first = offset / 7u, last = (offset + len - 1u) / 7u;
    /* Authenticate every touched carrier before any write (fail closed, no partial commit). */
    uint32_t invalid = 0;
    for (size_t i = first; i <= last; ++i) {
        invalid |= (uint32_t)ss_valid_carrier(v->particles[i], 0, (uint32_t)i, v->carrier_key) ^ 1u;
    }
    if (invalid) return 0;
    SsSealPatchEntry *entries = NULL;
    if (patch) {
        entries = malloc((last - first + 1u) * sizeof(*entries));
        if (!entries) return 0;
    }
    SsDigest128 delta = {0, 0};
    size_t used = 0;
    for (size_t i = first; i <= last; ++i) {
        uint64_t before = ss_extract_carrier(v->particles[i], (uint32_t)i);
        uint8_t group[7];
        ss_store_payload7(group, 7, before);
        size_t base = 7u * i;
        size_t from = offset > base ? offset - base : 0u;
        size_t to = offset + len < base + 7u ? offset + len - base : 7u;
        memcpy(group + from, src + (base + from - offset), to - from);
        uint64_t bits = ss_load_payload7(group, 7);
        if (bits == before) continue;
        ss_seal_replace(v, i, bits, &delta, entries ? &entries[used] : NULL);
        ++used;
    }
    if (patch) patch->entries = entries;
    ss_seal_finish_commit(v, to_epoch, delta, patch, used);
    v->traffic.carrier_read += (last - first + 1u + 4u) * 16u;
    v->traffic.logical_written += len;
    return 1;
}

/* A constant length lets the compiler unroll complete groups. Keep the final partial load exact. */
static inline uint64_t ss_seal_payload(const uint8_t *src, size_t n, size_t i) {
    size_t offset = 7u * i;
    size_t len = ss_group_len(n, i);
    if (len == 7u) return ss_load_payload7(src + offset, 7u);
    return ss_load_payload7(src + offset, len);
}

int ss_seal_commit(SsSealVault *v, uint32_t from_epoch, uint32_t to_epoch,
                   const void *data, size_t n, SsSealPatch *patch) {
    if (!data || !ss_seal_shape(v) || n != v->nbytes || v->epoch != from_epoch
        || (patch && patch->entries) || !ss_seal_header_ok(v, from_epoch)) {
        return 0;
    }
    const uint8_t *src = (const uint8_t *)data;
    /* Pass 1: count differing carriers and authenticate each one that will be replaced. */
    size_t changed = 0, first = v->count;
    uint32_t invalid = 0;
    for (size_t i = 0; i < v->count; ++i) {
        uint64_t bits = ss_seal_payload(src, n, i);
        if (bits != ss_extract_carrier(v->particles[i], (uint32_t)i)) {
            invalid |= (uint32_t)ss_valid_carrier(v->particles[i], 0, (uint32_t)i, v->carrier_key) ^ 1u;
            if (!changed) first = i;
            ++changed;
        }
    }
    if (invalid) return 0;
    SsSealPatchEntry *entries = NULL;
    if (patch && changed) {
        entries = malloc(changed * sizeof(*entries));
        if (!entries) return 0;
    }
    SsDigest128 delta = {0, 0};
    size_t used = 0;
    /* Pass 1 found the first change. No carrier before it needs to be written. */
    for (size_t i = first; i < v->count && used < changed; ++i) {
        uint64_t bits = ss_seal_payload(src, n, i);
        if (bits == ss_extract_carrier(v->particles[i], (uint32_t)i)) continue;
        ss_seal_replace(v, i, bits, &delta, entries ? &entries[used] : NULL);
        ++used;
    }
    if (patch) patch->entries = entries;
    ss_seal_finish_commit(v, to_epoch, delta, patch, used);
    v->traffic.carrier_read += (v->count + 4u) * 16u;
    v->traffic.logical_written += n;
    return 1;
}

int ss_seal_patch_toggle(SsSealVault *v, const SsSealPatch *p) {
    if (!p || !ss_seal_shape(v) || v->nbytes != p->nbytes || v->domain != p->domain
        || (p->entry_count && !p->entries)) {
        return 0;
    }
    const SsCarrier16 *target;
    uint32_t epoch;
    int forward;
    if (v->epoch == p->from_epoch && ss_ct_memeq_impl(v->header, p->before, sizeof(v->header))) {
        target = p->after; epoch = p->to_epoch; forward = 1;
    } else if (v->epoch == p->to_epoch && ss_ct_memeq_impl(v->header, p->after, sizeof(v->header))) {
        target = p->before; epoch = p->from_epoch; forward = 0;
    } else {
        return 0;
    }
    if (!ss_seal_header_ok(v, v->epoch)) return 0;
    /* Authenticate the destination before publishing: every patched carrier must be valid
     * after the XOR and the moved sum must reproduce the target header. */
    SsDigest128 sum = v->sum;
    if (forward) { sum.lo += p->delta.lo; sum.hi += p->delta.hi; }
    else         { sum.lo -= p->delta.lo; sum.hi -= p->delta.hi; }
    SsCarrier16 expected[4];
    ss_seal_make_header(v, epoch, sum, expected);
    uint32_t ok = (uint32_t)ss_ct_memeq_impl(expected, target, sizeof(expected));
    SsDigest128 check = {0, 0};
    uint32_t invalid = 0;
    for (size_t j = 0; j < p->entry_count; ++j) {
        size_t i = p->entries[j].index;
        /* Indices are strictly ascending and in range: each carrier is patched at most once. */
        if (i >= v->count || (j > 0 && i <= p->entries[j - 1u].index)) { invalid = 1; continue; }
        SsCarrier16 old = v->particles[i];
        SsCarrier16 fresh = ss_xor_carrier(old, p->entries[j].x);
        invalid |= (uint32_t)ss_valid_carrier(old, 0, (uint32_t)i, v->carrier_key) ^ 1u;
        invalid |= (uint32_t)ss_valid_carrier(fresh, 0, (uint32_t)i, v->carrier_key) ^ 1u;
        SsDigest128 a = ss_seal_term(v->k, i, old), b = ss_seal_term(v->k, i, fresh);
        check.lo += b.lo - a.lo;
        check.hi += b.hi - a.hi;
    }
    uint64_t want_lo = forward ? p->delta.lo : 0u - p->delta.lo;
    uint64_t want_hi = forward ? p->delta.hi : 0u - p->delta.hi;
    uint64_t diff = (check.lo ^ want_lo) | (check.hi ^ want_hi);
    ss_secure_zero_impl(expected, sizeof(expected));
    if (invalid || diff || !ok) return 0;
    for (size_t j = 0; j < p->entry_count; ++j) {
        size_t i = p->entries[j].index;
        v->particles[i] = ss_xor_carrier(v->particles[i], p->entries[j].x);
    }
    v->sum = sum;
    v->epoch = epoch;
    memcpy(v->header, target, sizeof(v->header));
    v->traffic.carrier_read += (p->entry_count * 2u + 4u) * 16u;
    v->traffic.carrier_written += (p->entry_count + 4u) * 16u;
    return 1;
}

void ss_seal_patch_free(SsSealPatch *p) {
    if (!p) return;
    if (p->entries) ss_secure_zero_impl(p->entries, p->entry_count * sizeof(*p->entries));
    free(p->entries);
    ss_secure_zero_impl(p, sizeof(*p));
}

int ss_seal_restore(SsSealVault *v, const SsCarrier16 header[4], const SsCarrier16 *particles,
                    size_t nbytes, uint32_t domain, uint32_t epoch, const uint8_t key[16]) {
    if (!v || !header || !particles || !key || !ss_size_valid(nbytes) || v->particles) return 0;
    SsSealVault next;
    memset(&next, 0, sizeof(next));
    uint64_t k0 = 0, k1 = 0;
    for (int i = 0; i < 8; ++i) {
        k0 |= (uint64_t)key[i] << (8 * i);
        k1 |= (uint64_t)key[8 + i] << (8 * i);
    }
    next.k[0] = ss_seal_prf(k0, k1, 0x4c414e4530u, domain, 0);
    next.k[1] = ss_seal_prf(k0, k1, 0x4c414e4531u, domain, 0);
    next.k[2] = ss_seal_prf(k0, k1, 0x4c414e4532u, domain, 0);
    next.k[3] = ss_seal_prf(k0, k1, 0x4c414e4533u, domain, 0);
    next.carrier_key = (uint32_t)ss_seal_prf(k0, k1, 0x43415252u, domain, 0);
    k0 = k1 = 0;

    next.count = ss_group_count(nbytes);
    next.nbytes = nbytes;
    next.domain = domain;
    next.epoch = epoch;
    next.particles = malloc(next.count * sizeof(*next.particles));
    if (!next.particles) {
        ss_secure_zero_impl(&next, sizeof(next));
        return 0;
    }
    memcpy(next.particles, particles, next.count * sizeof(*next.particles));
    memcpy(next.header, header, sizeof(next.header));

    uint64_t lo = 0, hi = 0;
    uint32_t invalid = 0;
    const size_t count = next.count;
    const SsCarrier16 *src_p = next.particles;
    const uint32_t ckey = next.carrier_key;
    const uint64_t *kk = next.k;
#ifdef _OPENMP
#pragma omp parallel for reduction(+:lo, hi) reduction(|:invalid) schedule(static)
#endif
    for (size_t i = 0; i < count; ++i) {
        SsCarrier16 p = src_p[i];
        invalid |= (uint32_t)ss_valid_carrier(p, 0, (uint32_t)i, ckey) ^ 1u;
        SsDigest128 t = ss_seal_term(kk, i, p);
        lo += t.lo;
        hi += t.hi;
    }
    next.sum.lo = lo;
    next.sum.hi = hi;
    next.traffic.carrier_read = (count + 4u) * 16u;
    if (invalid || !ss_seal_header_ok(&next, epoch)) {
        ss_seal_free(&next);
        return 0;
    }
    *v = next;
    ss_secure_zero_impl(&next, sizeof(next));
    return 1;
}

/* ── 12. Sovereign Overlay Vault (C11 Twin of sovereignOverlayVault.ts) ──── */

static inline uint16_t ss_ov_rd16(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static inline uint32_t ss_ov_rd32(const uint8_t *p) {
    return (uint32_t)p[0]
        | ((uint32_t)p[1] << 8)
        | ((uint32_t)p[2] << 16)
        | ((uint32_t)p[3] << 24);
}

static inline void ss_ov_wr16(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xffu);
    p[1] = (uint8_t)((v >> 8) & 0xffu);
}

static inline void ss_ov_wr32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xffu);
    p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu);
    p[3] = (uint8_t)((v >> 24) & 0xffu);
}

static void ss_ov_write_header(uint8_t dst[SS_OVERLAY_HEADER_BYTES],
                               uint32_t used, uint32_t live, uint32_t total) {
    memset(dst, 0, SS_OVERLAY_HEADER_BYTES);
    ss_ov_wr32(dst + 0, SS_OVERLAY_MAGIC);
    ss_ov_wr32(dst + 4, SS_OVERLAY_VERSION);
    ss_ov_wr32(dst + 8, used);
    ss_ov_wr32(dst + 12, live);
    ss_ov_wr32(dst + 16, total);
}

static int ss_ov_utf8_valid(const uint8_t *s, size_t n) {
    size_t i = 0;
    while (i < n) {
        uint8_t b0 = s[i];
        if (b0 < 0x80u) {
            ++i;
        } else if ((b0 & 0xe0u) == 0xc0u) {
            if (i + 1u >= n) return 0;
            uint8_t b1 = s[i + 1u];
            if ((b1 & 0xc0u) != 0x80u) return 0;
            uint32_t cp = ((uint32_t)(b0 & 0x1fu) << 6) | (uint32_t)(b1 & 0x3fu);
            if (cp < 0x80u) return 0;
            i += 2u;
        } else if ((b0 & 0xf0u) == 0xe0u) {
            if (i + 2u >= n) return 0;
            uint8_t b1 = s[i + 1u], b2 = s[i + 2u];
            if ((b1 & 0xc0u) != 0x80u || (b2 & 0xc0u) != 0x80u) return 0;
            uint32_t cp = ((uint32_t)(b0 & 0x0fu) << 12)
                        | ((uint32_t)(b1 & 0x3fu) << 6)
                        | (uint32_t)(b2 & 0x3fu);
            if (cp < 0x800u || (cp >= 0xd800u && cp <= 0xdfffu)) return 0;
            i += 3u;
        } else if ((b0 & 0xf8u) == 0xf0u) {
            if (i + 3u >= n) return 0;
            uint8_t b1 = s[i + 1u], b2 = s[i + 2u], b3 = s[i + 3u];
            if ((b1 & 0xc0u) != 0x80u || (b2 & 0xc0u) != 0x80u || (b3 & 0xc0u) != 0x80u) return 0;
            uint32_t cp = ((uint32_t)(b0 & 0x07u) << 18)
                        | ((uint32_t)(b1 & 0x3fu) << 12)
                        | ((uint32_t)(b2 & 0x3fu) << 6)
                        | (uint32_t)(b3 & 0x3fu);
            if (cp < 0x10000u || cp > 0x10ffffu) return 0;
            i += 4u;
        } else {
            return 0;
        }
    }
    return 1;
}

static int ss_ov_slots_reserve(SsOverlayVault *ov, size_t need) {
    if (need <= ov->slot_cap) return 1;
    size_t cap = ov->slot_cap ? ov->slot_cap * 2u : 16u;
    while (cap < need) {
        if (cap > SIZE_MAX / 2u) return 0;
        cap *= 2u;
    }
    SsOverlaySlot *ns = realloc(ov->slots, cap * sizeof(*ns));
    if (!ns) return 0;
    ov->slots = ns;
    ov->slot_cap = cap;
    return 1;
}

static int ss_ov_find_slot(const SsOverlayVault *ov, uint8_t kind,
                           const char *id, size_t id_len, size_t *idx_out) {
    for (size_t i = 0; i < ov->slot_count; ++i) {
        const SsOverlaySlot *s = &ov->slots[i];
        if (s->kind == kind && (size_t)s->id_len == id_len) {
            if (id_len == 0 || memcmp(ov->plain + s->offset + 8u, id, id_len) == 0) {
                if (idx_out) *idx_out = i;
                return 1;
            }
        }
    }
    return 0;
}

static void ss_ov_remove_slot_at(SsOverlayVault *ov, size_t idx) {
    if (idx >= ov->slot_count) return;
    if (idx + 1u < ov->slot_count) {
        memmove(&ov->slots[idx], &ov->slots[idx + 1u],
                (ov->slot_count - idx - 1u) * sizeof(ov->slots[0]));
    }
    --ov->slot_count;
}

static int ss_ov_insert_slot_sorted(SsOverlayVault *ov, SsOverlaySlot slot) {
    if (!ss_ov_slots_reserve(ov, ov->slot_count + 1u)) return 0;
    size_t pos = ov->slot_count;
    while (pos > 0 && ov->slots[pos - 1u].offset > slot.offset) {
        ov->slots[pos] = ov->slots[pos - 1u];
        --pos;
    }
    ov->slots[pos] = slot;
    ++ov->slot_count;
    return 1;
}

int ss_overlay_vault_create(SsOverlayVault *ov, const uint8_t key[16], size_t capacity) {
    if (!ov || !key || capacity < SS_OVERLAY_MIN_CAPACITY || capacity > UINT32_MAX || ov->plain) {
        return 0;
    }
    SsOverlayVault next;
    memset(&next, 0, sizeof(next));
    next.plain = calloc(capacity, 1u);
    if (!next.plain) return 0;
    ss_ov_write_header(next.plain, SS_OVERLAY_HEADER_BYTES, 0u, 0u);
    if (!ss_seal_init(&next.vault, next.plain, capacity, SS_OVERLAY_DOMAIN, 1u, key)) {
        free(next.plain);
        return 0;
    }
    next.capacity = capacity;
    next.used = SS_OVERLAY_HEADER_BYTES;
    next.live = 0u;
    next.total = 0u;
    *ov = next;
    return 1;
}

int ss_overlay_vault_restore(SsOverlayVault *ov, const SsCarrier16 header[4],
                             const SsCarrier16 *particles, size_t capacity,
                             uint32_t epoch, const uint8_t key[16]) {
    if (!ov || !header || !particles || !key || capacity < SS_OVERLAY_MIN_CAPACITY
        || capacity > UINT32_MAX || ov->plain) {
        return 0;
    }
    SsOverlayVault next;
    memset(&next, 0, sizeof(next));
    if (!ss_seal_restore(&next.vault, header, particles, capacity, SS_OVERLAY_DOMAIN, epoch, key)) {
        return 0;
    }
    next.plain = malloc(capacity);
    if (!next.plain) {
        ss_seal_free(&next.vault);
        return 0;
    }
    if (!ss_seal_read(&next.vault, epoch, next.plain, capacity)) {
        ss_overlay_vault_free(&next);
        return 0;
    }
    if (ss_ov_rd32(next.plain + 0) != SS_OVERLAY_MAGIC
        || ss_ov_rd32(next.plain + 4) != SS_OVERLAY_VERSION) {
        ss_overlay_vault_free(&next);
        return 0;
    }
    uint32_t h_used = ss_ov_rd32(next.plain + 8);
    uint32_t h_live = ss_ov_rd32(next.plain + 12);
    uint32_t h_total = ss_ov_rd32(next.plain + 16);
    if (h_used < SS_OVERLAY_HEADER_BYTES || (size_t)h_used > capacity) {
        ss_overlay_vault_free(&next);
        return 0;
    }
    next.capacity = capacity;

    uint32_t live = 0u, total = 0u;
    uint32_t at = SS_OVERLAY_HEADER_BYTES;
    while (at < h_used) {
        if (at + 8u > h_used) { ss_overlay_vault_free(&next); return 0; }
        uint8_t state = next.plain[at];
        uint8_t kind = next.plain[at + 1u];
        uint16_t id_len = ss_ov_rd16(next.plain + at + 2u);
        uint32_t val_len = ss_ov_rd32(next.plain + at + 4u);
        uint64_t len64 = 8u + (uint64_t)id_len + (uint64_t)val_len;
        if ((state != SS_OVERLAY_LIVE && state != SS_OVERLAY_RETIRED)
            || kind >= SS_OVERLAY_KIND_COUNT
            || len64 > (uint64_t)(h_used - at)) {
            ss_overlay_vault_free(&next);
            return 0;
        }
        uint32_t length = (uint32_t)len64;
        ++total;
        if (state == SS_OVERLAY_LIVE) {
            const uint8_t *id_ptr = next.plain + at + 8u;
            const uint8_t *val_ptr = id_ptr + id_len;
            if (!ss_ov_utf8_valid(id_ptr, id_len) || !ss_ov_utf8_valid(val_ptr, val_len)) {
                ss_overlay_vault_free(&next);
                return 0;
            }
            if (ss_ov_find_slot(&next, kind, (const char *)id_ptr, id_len, NULL)) {
                ss_overlay_vault_free(&next);
                return 0;
            }
            SsOverlaySlot slot = { at, length, val_len, id_len, kind, 0u };
            if (!ss_ov_insert_slot_sorted(&next, slot)) {
                ss_overlay_vault_free(&next);
                return 0;
            }
            ++live;
        }
        at += length;
    }
    if (at != h_used || live != h_live || total != h_total) {
        ss_overlay_vault_free(&next);
        return 0;
    }
    for (size_t i = h_used; i < capacity; ++i) {
        if (next.plain[i] != 0u) {
            ss_overlay_vault_free(&next);
            return 0;
        }
    }
    next.used = h_used;
    next.live = h_live;
    next.total = h_total;
    *ov = next;
    return 1;
}

void ss_overlay_vault_free(SsOverlayVault *ov) {
    if (!ov) return;
    ss_seal_free(&ov->vault);
    if (ov->plain) ss_secure_zero_impl(ov->plain, ov->capacity);
    free(ov->plain);
    free(ov->slots);
    ss_secure_zero_impl(ov, sizeof(*ov));
}

int ss_overlay_vault_get(const SsOverlayVault *ov, uint8_t kind,
                         const char *id, size_t id_len,
                         const uint8_t **val_out, size_t *val_len_out) {
    if (!ov || !ov->plain || kind >= SS_OVERLAY_KIND_COUNT || (id_len > 0 && !id)) return 0;
    size_t idx = 0;
    if (!ss_ov_find_slot(ov, kind, id, id_len, &idx)) return 0;
    const SsOverlaySlot *s = &ov->slots[idx];
    if (val_out) *val_out = ov->plain + s->offset + 8u + s->id_len;
    if (val_len_out) *val_len_out = s->val_len;
    return 1;
}

static int ss_ov_transact(SsOverlayVault *ov, int has_retire, size_t retire_idx,
                          int has_add, uint8_t kind, const char *id, size_t id_len,
                          const void *val, size_t val_len, SsOverlayTx *tx_out) {
    if (!ov || !ov->plain) return 0;
    if (has_add) {
        if (kind >= SS_OVERLAY_KIND_COUNT || id_len > 0xffffu || val_len > UINT32_MAX - 8u - id_len) {
            return 0;
        }
        if ((id_len > 0 && !id) || (val_len > 0 && !val)) return 0;
    }

    uint32_t rec_len = has_add ? (uint32_t)(8u + id_len + val_len) : 0u;
    if (has_add && (uint64_t)ov->used + (uint64_t)rec_len > (uint64_t)ov->capacity) {
        return 0; /* slab full */
    }

    uint8_t *rec_buf = NULL;
    if (has_add) {
        rec_buf = malloc(rec_len);
        if (!rec_buf) return 0;
        rec_buf[0] = (uint8_t)SS_OVERLAY_LIVE;
        rec_buf[1] = kind;
        ss_ov_wr16(rec_buf + 2u, (uint16_t)id_len);
        ss_ov_wr32(rec_buf + 4u, (uint32_t)val_len);
        if (id_len > 0) memcpy(rec_buf + 8u, id, id_len);
        if (val_len > 0) memcpy(rec_buf + 8u + id_len, val, val_len);
    }

    /* Pre-reserve slot capacity so settling cannot fail after seal commits. */
    if (has_add && !has_retire && !ss_ov_slots_reserve(ov, ov->slot_count + 1u)) {
        free(rec_buf);
        return 0;
    }

    SsOverlayTx tx;
    memset(&tx, 0, sizeof(tx));
    tx.from_epoch = ov->vault.epoch;
    memcpy(tx.header_before, ov->plain, SS_OVERLAY_HEADER_BYTES);

    int ok = 1;
    uint32_t next_used = ov->used;
    uint32_t next_live = ov->live;
    uint32_t next_total = ov->total;

    if (has_retire) {
        SsOverlaySlot rs = ov->slots[retire_idx];
        uint8_t retired_byte = (uint8_t)SS_OVERLAY_RETIRED;
        ok = ss_seal_commit_range(&ov->vault, ov->vault.epoch, ov->vault.epoch + 1u,
                                  rs.offset, &retired_byte, 1u, &tx.patches[tx.patch_count]);
        if (ok) {
            ++tx.patch_count;
            tx.bytes_written += 1u;
            tx.has_retired = 1u;
            tx.retired_slot = rs;
            --next_live;
        }
    }

    if (ok && has_add) {
        ok = ss_seal_commit_range(&ov->vault, ov->vault.epoch, ov->vault.epoch + 1u,
                                  next_used, rec_buf, rec_len, &tx.patches[tx.patch_count]);
        if (ok) {
            ++tx.patch_count;
            tx.bytes_written += rec_len;
            tx.has_added = 1u;
            tx.added_slot = (SsOverlaySlot){
                next_used, rec_len, (uint32_t)val_len, (uint16_t)id_len, kind, 0u
            };
            next_used += rec_len;
            ++next_live;
            ++next_total;
        }
    }

    if (ok) {
        ss_ov_write_header(tx.header_after, next_used, next_live, next_total);
        ok = ss_seal_commit_range(&ov->vault, ov->vault.epoch, ov->vault.epoch + 1u,
                                  0u, tx.header_after, SS_OVERLAY_HEADER_BYTES,
                                  &tx.patches[tx.patch_count]);
        if (ok) {
            ++tx.patch_count;
            tx.bytes_written += SS_OVERLAY_HEADER_BYTES;
            tx.to_epoch = ov->vault.epoch;
        }
    }

    if (!ok) {
        for (int i = (int)tx.patch_count - 1; i >= 0; --i) {
            ss_seal_patch_toggle(&ov->vault, &tx.patches[i]);
        }
        ss_overlay_tx_free(&tx);
        free(rec_buf);
        return 0;
    }

    /* Settle plain mirror and slot index forward. */
    if (tx.has_retired) {
        ov->plain[tx.retired_slot.offset] = (uint8_t)SS_OVERLAY_RETIRED;
        ss_ov_remove_slot_at(ov, retire_idx);
    }
    if (tx.has_added) {
        memcpy(ov->plain + tx.added_slot.offset, rec_buf, rec_len);
        (void)ss_ov_insert_slot_sorted(ov, tx.added_slot);
    }
    memcpy(ov->plain, tx.header_after, SS_OVERLAY_HEADER_BYTES);
    ov->used = next_used;
    ov->live = next_live;
    ov->total = next_total;

    free(rec_buf);
    if (tx_out) {
        *tx_out = tx;
    } else {
        ss_overlay_tx_free(&tx);
    }
    return 1;
}

int ss_overlay_vault_put(SsOverlayVault *ov, uint8_t kind,
                         const char *id, size_t id_len,
                         const void *val, size_t val_len, SsOverlayTx *tx_out) {
    if (!ov || !ov->plain || kind >= SS_OVERLAY_KIND_COUNT || (id_len > 0 && !id)
        || (val_len > 0 && !val)) {
        return 0;
    }
    size_t idx = 0;
    int held = ss_ov_find_slot(ov, kind, id, id_len, &idx);
    if (held) {
        const SsOverlaySlot *s = &ov->slots[idx];
        if ((size_t)s->val_len == val_len
            && (val_len == 0 || memcmp(ov->plain + s->offset + 8u + s->id_len, val, val_len) == 0)) {
            return 2; /* unchanged no-op */
        }
    }
    return ss_ov_transact(ov, held, idx, 1, kind, id, id_len, val, val_len, tx_out);
}

int ss_overlay_vault_remove(SsOverlayVault *ov, uint8_t kind,
                            const char *id, size_t id_len, SsOverlayTx *tx_out) {
    if (!ov || !ov->plain || kind >= SS_OVERLAY_KIND_COUNT || (id_len > 0 && !id)) return 0;
    size_t idx = 0;
    if (!ss_ov_find_slot(ov, kind, id, id_len, &idx)) return 2; /* absent no-op */
    return ss_ov_transact(ov, 1, idx, 0, kind, NULL, 0u, NULL, 0u, tx_out);
}

int ss_overlay_vault_undo(SsOverlayVault *ov, const SsOverlayTx *tx) {
    if (!ov || !ov->plain || !tx || ov->vault.epoch != tx->to_epoch) return 0;
    if (tx->has_retired && !tx->has_added && !ss_ov_slots_reserve(ov, ov->slot_count + 1u)) {
        return 0;
    }
    for (int i = (int)tx->patch_count - 1; i >= 0; --i) {
        if (!ss_seal_patch_toggle(&ov->vault, &tx->patches[i])) {
            for (int j = i + 1; j < (int)tx->patch_count; ++j) {
                ss_seal_patch_toggle(&ov->vault, &tx->patches[j]);
            }
            return 0;
        }
    }
    if (tx->has_added) {
        size_t idx = 0;
        for (size_t i = 0; i < ov->slot_count; ++i) {
            if (ov->slots[i].offset == tx->added_slot.offset) { idx = i; break; }
        }
        ss_ov_remove_slot_at(ov, idx);
        memset(ov->plain + tx->added_slot.offset, 0, tx->added_slot.length);
    }
    if (tx->has_retired) {
        ov->plain[tx->retired_slot.offset] = (uint8_t)SS_OVERLAY_LIVE;
        (void)ss_ov_insert_slot_sorted(ov, tx->retired_slot);
    }
    memcpy(ov->plain, tx->header_before, SS_OVERLAY_HEADER_BYTES);
    ov->used = ss_ov_rd32(tx->header_before + 8u);
    ov->live = ss_ov_rd32(tx->header_before + 12u);
    ov->total = ss_ov_rd32(tx->header_before + 16u);
    return 1;
}

int ss_overlay_vault_redo(SsOverlayVault *ov, const SsOverlayTx *tx) {
    if (!ov || !ov->plain || !tx || ov->vault.epoch != tx->from_epoch) return 0;
    if (tx->has_added && !tx->has_retired && !ss_ov_slots_reserve(ov, ov->slot_count + 1u)) {
        return 0;
    }
    for (uint32_t i = 0; i < tx->patch_count; ++i) {
        if (!ss_seal_patch_toggle(&ov->vault, &tx->patches[i])) {
            for (int j = (int)i - 1; j >= 0; --j) {
                ss_seal_patch_toggle(&ov->vault, &tx->patches[j]);
            }
            return 0;
        }
    }
    /* Re-materialize any re-added record directly from the authenticated sealed carriers. */
    if (tx->has_added) {
        if (!ss_seal_read_range(&ov->vault, ov->vault.epoch,
                                tx->added_slot.offset,
                                ov->plain + tx->added_slot.offset,
                                tx->added_slot.length)) {
            return 0;
        }
    }
    if (tx->has_retired) {
        ov->plain[tx->retired_slot.offset] = (uint8_t)SS_OVERLAY_RETIRED;
        for (size_t i = 0; i < ov->slot_count; ++i) {
            if (ov->slots[i].offset == tx->retired_slot.offset) {
                ss_ov_remove_slot_at(ov, i);
                break;
            }
        }
    }
    if (tx->has_added) {
        (void)ss_ov_insert_slot_sorted(ov, tx->added_slot);
    }
    memcpy(ov->plain, tx->header_after, SS_OVERLAY_HEADER_BYTES);
    ov->used = ss_ov_rd32(tx->header_after + 8u);
    ov->live = ss_ov_rd32(tx->header_after + 12u);
    ov->total = ss_ov_rd32(tx->header_after + 16u);
    return 1;
}

void ss_overlay_tx_free(SsOverlayTx *tx) {
    if (!tx) return;
    for (uint32_t i = 0; i < tx->patch_count && i < 3u; ++i) {
        ss_seal_patch_free(&tx->patches[i]);
    }
    ss_secure_zero_impl(tx, sizeof(*tx));
}

int ss_overlay_vault_compact(const SsOverlayVault *ov, const uint8_t key[16],
                             size_t need_bytes, SsOverlayVault *out) {
    if (!ov || !ov->plain || !key || !out || out->plain) return 0;
    size_t size = SS_OVERLAY_HEADER_BYTES;
    for (size_t i = 0; i < ov->slot_count; ++i) {
        size += ov->slots[i].length;
    }
    size_t cap = ov->capacity;
    while ((double)(size + need_bytes) > (double)cap * 0.75) {
        if (cap > UINT32_MAX / 2u) return 0;
        cap *= 2u;
    }
    SsOverlayVault next;
    memset(&next, 0, sizeof(next));
    next.plain = calloc(cap, 1u);
    if (!next.plain) return 0;
    if (ov->slot_count > 0 && !ss_ov_slots_reserve(&next, ov->slot_count)) {
        free(next.plain);
        return 0;
    }
    uint32_t at = SS_OVERLAY_HEADER_BYTES;
    for (size_t i = 0; i < ov->slot_count; ++i) {
        const SsOverlaySlot *s = &ov->slots[i];
        memcpy(next.plain + at, ov->plain + s->offset, s->length);
        SsOverlaySlot ns = *s;
        ns.offset = at;
        next.slots[next.slot_count++] = ns;
        at += s->length;
    }
    ss_ov_write_header(next.plain, at, (uint32_t)next.slot_count, (uint32_t)next.slot_count);
    if (!ss_seal_init(&next.vault, next.plain, cap, SS_OVERLAY_DOMAIN, ov->vault.epoch + 1u, key)) {
        free(next.plain);
        free(next.slots);
        return 0;
    }
    next.capacity = cap;
    next.used = at;
    next.live = (uint32_t)next.slot_count;
    next.total = (uint32_t)next.slot_count;
    *out = next;
    return 1;
}

/* ── 13. IMP-5 Coalescing Interval Free-List & Fixed-Slab N5 XOR Frame ────── */

_Static_assert(sizeof(SsFreeInterval) == 8, "SsFreeInterval occupies 8 bytes");

int ss_freelist_init(SsFreeList *fl, uint32_t total_slots) {
    if (!fl || total_slots == 0u) return 0;
    fl->cap = 16u;
    fl->intervals = (SsFreeInterval *)malloc(fl->cap * sizeof(SsFreeInterval));
    if (!fl->intervals) {
        memset(fl, 0, sizeof(*fl));
        return 0;
    }
    fl->count = 1u;
    fl->intervals[0].start = 0u;
    fl->intervals[0].len = total_slots;
    fl->total_slots = total_slots;
    fl->allocated_slots = 0u;
    fl->fixed_backing = 0;
    return 1;
}

int ss_freelist_init_fixed(SsFreeList *fl, SsFreeInterval *buf, size_t cap, uint32_t total_slots) {
    if (!fl || !buf || cap == 0u || total_slots == 0u) return 0;
    fl->intervals = buf;
    fl->cap = cap;
    fl->count = 1u;
    fl->intervals[0].start = 0u;
    fl->intervals[0].len = total_slots;
    fl->total_slots = total_slots;
    fl->allocated_slots = 0u;
    fl->fixed_backing = 1;
    return 1;
}

void ss_freelist_destroy(SsFreeList *fl) {
    if (!fl) return;
    if (!fl->fixed_backing) free(fl->intervals);
    memset(fl, 0, sizeof(*fl));
}

int ss_freelist_alloc(SsFreeList *fl, uint32_t count, uint32_t *start_out) {
    if (!fl || !fl->intervals || count == 0u) return 0;
    for (size_t i = 0; i < fl->count; ++i) {
        if (fl->intervals[i].len >= count) {
            uint32_t s = fl->intervals[i].start;
            fl->intervals[i].start += count;
            fl->intervals[i].len -= count;
            if (fl->intervals[i].len == 0u) {
                if (i + 1u < fl->count) {
                    memmove(&fl->intervals[i], &fl->intervals[i + 1u],
                            (fl->count - i - 1u) * sizeof(SsFreeInterval));
                }
                --fl->count;
            }
            fl->allocated_slots += count;
            if (start_out) *start_out = s;
            return 1;
        }
    }
    return 0;
}

int ss_freelist_free(SsFreeList *fl, uint32_t start, uint32_t count) {
    if (!fl || !fl->intervals || count == 0u) return 0;
    if (start > fl->total_slots || count > fl->total_slots - start) return 0;
    if (count > fl->allocated_slots) return 0;
    size_t pos = 0;
    while (pos < fl->count && fl->intervals[pos].start < start) ++pos;
    /* Fail-closed overlap / double-free check */
    if (pos > 0 && fl->intervals[pos - 1u].start + fl->intervals[pos - 1u].len > start) return 0;
    if (pos < fl->count && start + count > fl->intervals[pos].start) return 0;

    int merge_left = (pos > 0 && fl->intervals[pos - 1u].start + fl->intervals[pos - 1u].len == start);
    int merge_right = (pos < fl->count && start + count == fl->intervals[pos].start);
    if (merge_left && merge_right) {
        fl->intervals[pos - 1u].len += count + fl->intervals[pos].len;
        if (pos + 1u < fl->count) {
            memmove(&fl->intervals[pos], &fl->intervals[pos + 1u],
                    (fl->count - pos - 1u) * sizeof(SsFreeInterval));
        }
        --fl->count;
    } else if (merge_left) {
        fl->intervals[pos - 1u].len += count;
    } else if (merge_right) {
        fl->intervals[pos].start = start;
        fl->intervals[pos].len += count;
    } else {
        if (fl->count == fl->cap) {
            if (fl->fixed_backing) return 0;
            size_t ncap = fl->cap * 2u;
            SsFreeInterval *ni = (SsFreeInterval *)realloc(fl->intervals, ncap * sizeof(SsFreeInterval));
            if (!ni) return 0;
            fl->intervals = ni;
            fl->cap = ncap;
        }
        if (pos < fl->count) {
            memmove(&fl->intervals[pos + 1u], &fl->intervals[pos],
                    (fl->count - pos) * sizeof(SsFreeInterval));
        }
        fl->intervals[pos].start = start;
        fl->intervals[pos].len = count;
        ++fl->count;
    }
    fl->allocated_slots -= count;
    return 1;
}

size_t ss_freelist_fragments(const SsFreeList *fl) {
    return fl ? fl->count : 0u;
}

int ss_xor_frame_init(SsXorFrame *f, uint64_t parent_epoch) {
    if (!f) return 0;
    f->cap = 64u;
    f->count = 0u;
    f->parent_epoch = parent_epoch;
    f->fixed_backing = 0;
    f->indices = (uint32_t *)malloc(f->cap * sizeof(uint32_t));
    f->xor_deltas = (SsCarrier16 *)malloc(f->cap * sizeof(SsCarrier16));
    if (!f->indices || !f->xor_deltas) {
        free(f->indices);
        free(f->xor_deltas);
        memset(f, 0, sizeof(*f));
        return 0;
    }
    return 1;
}

int ss_xor_frame_init_fixed(SsXorFrame *f, uint32_t *idx_buf, SsCarrier16 *delta_buf,
                            size_t cap, uint64_t parent_epoch) {
    if (!f || !idx_buf || !delta_buf || cap == 0u) return 0;
    f->indices = idx_buf;
    f->xor_deltas = delta_buf;
    f->count = 0u;
    f->cap = cap;
    f->parent_epoch = parent_epoch;
    f->fixed_backing = 1;
    return 1;
}

void ss_xor_frame_destroy(SsXorFrame *f) {
    if (!f) return;
    if (!f->fixed_backing) {
        if (f->xor_deltas) ss_secure_zero_impl(f->xor_deltas, f->cap * sizeof(SsCarrier16));
        free(f->indices);
        free(f->xor_deltas);
    }
    memset(f, 0, sizeof(*f));
}

int ss_xor_frame_apply(SsXorFrame *f, SsCarrier16 *slab, uint32_t idx, SsCarrier16 val) {
    if (!f || !slab || !f->indices || !f->xor_deltas) return 0;
    if (f->count == f->cap) {
        if (f->fixed_backing) return 0;
        if (f->cap > SIZE_MAX / (2u * sizeof(SsCarrier16))) return 0;
        size_t ncap = f->cap * 2u;
        uint32_t *ni = (uint32_t *)malloc(ncap * sizeof(uint32_t));
        SsCarrier16 *nd = (SsCarrier16 *)malloc(ncap * sizeof(SsCarrier16));
        if (!ni || !nd) {
            free(ni);
            free(nd);
            return 0;
        }
        if (f->count > 0u) {
            memcpy(ni, f->indices, f->count * sizeof(uint32_t));
            memcpy(nd, f->xor_deltas, f->count * sizeof(SsCarrier16));
        }
        ss_secure_zero_impl(f->xor_deltas, f->cap * sizeof(SsCarrier16));
        free(f->indices);
        free(f->xor_deltas);
        f->indices = ni;
        f->xor_deltas = nd;
        f->cap = ncap;
    }
    SsCarrier16 d = ss_xor_carrier(slab[idx], val);
    f->indices[f->count] = idx;
    f->xor_deltas[f->count] = d;
    ++f->count;
    slab[idx] = ss_xor_carrier(slab[idx], d);
    return 1;
}

void ss_xor_frame_unfold(SsXorFrame *f, SsCarrier16 *slab) {
    if (!f || !slab || !f->indices || !f->xor_deltas) return;
    for (size_t i = f->count; i > 0u; --i) {
        uint32_t idx = f->indices[i - 1u];
        slab[idx] = ss_xor_carrier(slab[idx], f->xor_deltas[i - 1u]);
    }
    f->count = 0u;
}

/* ── 14. N4 Full-H32 Dual-Slab (1.00x Scout / 2.00x Master) & N3a 0 B Trits ─ */

void ss_fwht32(float v[32]) {
    if (!v) return;
    for (int len = 1; len < 32; len <<= 1) {
        for (int i = 0; i < 32; i += (len << 1)) {
            for (int j = 0; j < len; ++j) {
                float a = v[i + j];
                float b = v[i + j + len];
                v[i + j] = a + b;
                v[i + j + len] = a - b;
            }
        }
    }
    const float inv = 0.17677669529663688f; /* 1 / sqrt(32) */
    for (int i = 0; i < 32; ++i) v[i] *= inv;
}

static inline uint64_t ss_n4_pack8_s6(const int8_t q[8], uint8_t exp8) {
    uint64_t b = (uint64_t)exp8;
    for (int i = 0; i < 8; ++i) {
        b |= ((uint64_t)((int)q[i] + 32) & UINT64_C(0x3f)) << (8 + 6 * i);
    }
    return b;
}

static inline void ss_n4_unpack8_s6(uint64_t b, int8_t q[8], uint8_t *exp8) {
    *exp8 = (uint8_t)(b & 0xffu);
    for (int i = 0; i < 8; ++i) {
        q[i] = (int8_t)((int)((b >> (8 + 6 * i)) & UINT64_C(0x3f)) - 32);
    }
}

void ss_n4_seal_block32(const float x[32], SsCarrier16 outer4[4], SsCarrier16 inner4[4],
                        uint32_t blk_id, uint32_t trust_trit, uint32_t key,
                        float qmax_o, float qmax_i, float exp_step) {
    if (!x || !outer4 || !inner4 || qmax_o <= 0.0f || qmax_i <= 0.0f || exp_step <= 0.0f) return;
    float h[32];
    memcpy(h, x, 32u * sizeof(float));
    ss_fwht32(h);

    float mx = 1e-12f;
    for (int i = 0; i < 32; ++i) {
        float a = fabsf(h[i]);
        if (a > mx) mx = a;
    }
    int eo = (int)ceilf(log2f(mx / qmax_o) / exp_step);
    if (eo < -124) eo = -124;
    if (eo >  124) eo =  124;
    float so = powf(2.0f, (float)eo * exp_step);
    float inv_so = 1.0f / so;

    int8_t qo[32], qi[32];
    float res[32], mxr = 1e-12f;
    for (int i = 0; i < 32; ++i) {
        long ql = lrintf(h[i] * inv_so);
        if (ql < -31) ql = -31;
        if (ql >  31) ql =  31;
        qo[i] = (int8_t)ql;
        res[i] = h[i] - (float)ql * so;
        float ar = fabsf(res[i]);
        if (ar > mxr) mxr = ar;
    }
    int ei = (int)ceilf(log2f(mxr / qmax_i) / exp_step);
    if (ei < -124) ei = -124;
    if (ei >  124) ei =  124;
    float si = powf(2.0f, (float)ei * exp_step);
    float inv_si = 1.0f / si;
    for (int i = 0; i < 32; ++i) {
        long ql = lrintf(res[i] * inv_si);
        if (ql < -31) ql = -31;
        if (ql >  31) ql =  31;
        qi[i] = (int8_t)ql;
    }
    uint8_t ebo = (uint8_t)(eo + 128);
    uint8_t ebi = (uint8_t)(ei + 128);
    uint32_t t_outer = trust_trit % 3u;
    uint32_t t_inner = (t_outer + 1u) % 3u;
    for (int p = 0; p < 4; ++p) {
        outer4[p] = ss_pack_carrier(ss_n4_pack8_s6(&qo[p * 8], ebo), t_outer,
                                    blk_id * 8u + (uint32_t)p, key);
        inner4[p] = ss_pack_carrier(ss_n4_pack8_s6(&qi[p * 8], ebi), t_inner,
                                    blk_id * 8u + 4u + (uint32_t)p, key ^ 0x5a5a5a5au);
    }
}

int ss_n4_decode_block32(const SsCarrier16 outer4[4], const SsCarrier16 inner4[4],
                         uint32_t blk_id, uint32_t key, int use_inner, float exp_step,
                         float out32[32], uint32_t *trust_trit_out) {
    if (!outer4 || !out32 || exp_step <= 0.0f) return 0;
    float h[32];
    uint32_t first_t = 0u;
    for (int p = 0; p < 4; ++p) {
        uint32_t to = (outer4[p].w[2] >> 10) & 3u;
        if (to >= 3u || !ss_valid_carrier(outer4[p], to, blk_id * 8u + (uint32_t)p, key)) {
            return 0;
        }
        if (p == 0) first_t = to;
        else if (to != first_t) return 0;
        uint64_t bo = ss_extract_carrier(outer4[p], blk_id * 8u + (uint32_t)p);
        int8_t qo[8];
        uint8_t ebo = 0u;
        ss_n4_unpack8_s6(bo, qo, &ebo);
        float so = powf(2.0f, (float)((int)ebo - 128) * exp_step);
        for (int k = 0; k < 8; ++k) h[p * 8 + k] = (float)qo[k] * so;

        if (use_inner && inner4) {
            uint32_t ti = (inner4[p].w[2] >> 10) & 3u;
            if (ti != ((to + 1u) % 3u)
                || !ss_valid_carrier(inner4[p], ti, blk_id * 8u + 4u + (uint32_t)p, key ^ 0x5a5a5a5au)) {
                return 0;
            }
            uint64_t bi = ss_extract_carrier(inner4[p], blk_id * 8u + 4u + (uint32_t)p);
            int8_t qi[8];
            uint8_t ebi = 0u;
            ss_n4_unpack8_s6(bi, qi, &ebi);
            float si = powf(2.0f, (float)((int)ebi - 128) * exp_step);
            for (int k = 0; k < 8; ++k) h[p * 8 + k] += (float)qi[k] * si;
        }
    }
    ss_fwht32(h);
    memcpy(out32, h, 32u * sizeof(float));
    if (trust_trit_out) *trust_trit_out = first_t;
    return 1;
}
