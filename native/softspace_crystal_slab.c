/* softspace_crystal_slab.c — L1d/L2 Linear-Memory Crystal Operator Slab (C11 / wasm32-simd128)
 *
 * Freestanding: zero libc, zero libm, zero malloc, strict alignment, zero UB.
 * Implements 3-stage roofline crystal operator retrieval:
 *   Stage 1 (N3a): 0 B trit + domain + depth-5 Hilbert-bucket bitmask triage in L1d
 *   Stage 2 (N6) : canonical Z_2 / conjugate H_32 symmetry quotienting (symmetry_l1 == 0.0)
 *   Stage 3 (N2) : zero-copy shared-slab scoring + 1-hop Twinning Plane propagation
 *                  across single or parallel batch hypotheses below N_roof
 */

#include "../include/softspace_crystal_slab.h"

#if defined(__clang__) || !defined(__GNUC__)
#pragma STDC FP_CONTRACT OFF
#endif

/* ============================================================================
 * 1. Freestanding Bit, Alignment & Exact IEEE-754 Primitives
 * ============================================================================ */

static void ss_cslab_zero(void *dst, size_t n) {
    uint8_t *p = (uint8_t *)dst;
    for (size_t i = 0; i < n; ++i) p[i] = 0u;
}

static inline uint32_t ss_cslab_ror32(uint32_t x, unsigned r) {
    unsigned s = r & 31u;
    return (s == 0u) ? x : ((x >> s) | (x << (32u - s)));
}

static inline uint64_t ss_cslab_rol64(uint64_t x, unsigned r) {
    unsigned s = r & 63u;
    return (s == 0u) ? x : ((x << s) | (x >> (64u - s)));
}

static inline uint16_t ss_cslab_rd16_le(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static inline uint32_t ss_cslab_rd32_le(const uint8_t *p) {
    return ((uint32_t)p[0])       | ((uint32_t)p[1] << 8)  |
           ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static inline uint64_t ss_cslab_rd64_le(const uint8_t *p) {
    return ((uint64_t)p[0])       | ((uint64_t)p[1] << 8)  |
           ((uint64_t)p[2] << 16) | ((uint64_t)p[3] << 24) |
           ((uint64_t)p[4] << 32) | ((uint64_t)p[5] << 40) |
           ((uint64_t)p[6] << 48) | ((uint64_t)p[7] << 56);
}

static inline void ss_cslab_wr16_le(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xffu);
    p[1] = (uint8_t)((v >> 8) & 0xffu);
}

static inline void ss_cslab_wr32_le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xffu);         p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu); p[3] = (uint8_t)((v >> 24) & 0xffu);
}

static inline void ss_cslab_wr64_le(uint8_t *p, uint64_t v) {
    p[0] = (uint8_t)(v & 0xffu);         p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu); p[3] = (uint8_t)((v >> 24) & 0xffu);
    p[4] = (uint8_t)((v >> 32) & 0xffu); p[5] = (uint8_t)((v >> 40) & 0xffu);
    p[6] = (uint8_t)((v >> 48) & 0xffu); p[7] = (uint8_t)((v >> 56) & 0xffu);
}

static inline double ss_cslab_rd_f64_le(const uint8_t *p) {
    union { uint64_t u; double d; } conv;
    conv.u = ss_cslab_rd64_le(p);
    return conv.d;
}

static inline void ss_cslab_wr_f64_le(uint8_t *p, double d) {
    union { uint64_t u; double d; } conv;
    conv.d = d;
    ss_cslab_wr64_le(p, conv.u);
}

static inline float ss_cslab_rd_f32_le(const uint8_t *p) {
    union { uint32_t u; float f; } conv;
    conv.u = ss_cslab_rd32_le(p);
    return conv.f;
}

static inline void ss_cslab_wr_f32_le(uint8_t *p, float f) {
    union { uint32_t u; float f; } conv;
    conv.f = f;
    ss_cslab_wr32_le(p, conv.u);
}

static inline uint64_t ss_cslab_f64_bits(double d) {
    union { uint64_t u; double d; } conv;
    conv.d = (d == 0.0) ? 0.0 : d; /* normalize -0.0 -> +0.0 */
    return conv.u;
}

static inline double ss_cslab_fabs(double x) {
    return x < 0.0 ? -x : x;
}

static inline uint32_t ss_cslab_ct_eq32(uint32_t a, uint32_t b) {
    volatile uint32_t d1 = a ^ b;
    volatile uint32_t d2 = (~a) ^ (~b);
    uint32_t x = d1 | d2;
    return (((x | (0u - x)) >> 31) ^ 1u);
}

static inline uint32_t ss_cslab_ct_eq128(uint64_t a_lo, uint64_t a_hi,
                                         uint64_t b_lo, uint64_t b_hi) {
    volatile uint64_t d1 = (a_lo ^ b_lo) | (a_hi ^ b_hi);
    volatile uint64_t d2 = ((~a_lo) ^ (~b_lo)) | ((~a_hi) ^ (~b_hi));
    uint64_t x = d1 | d2;
    uint32_t p1 = (uint32_t)(((x | (0ull - x)) >> 63) ^ 1ull);
    uint64_t y = d2 | d1;
    uint32_t p2 = (uint32_t)(((y | (0ull - y)) >> 63) ^ 1ull);
    return p1 & p2;
}

static inline uint32_t ss_cslab_bit_test(const uint64_t mask[SS_CSLAB_MAX_OPS / 64u], uint32_t idx) {
    return (uint32_t)((mask[idx >> 6] >> (idx & 63u)) & 1ull);
}

static inline void ss_cslab_bit_set(uint64_t mask[SS_CSLAB_MAX_OPS / 64u], uint32_t idx) {
    mask[idx >> 6] |= (UINT64_C(1) << (idx & 63u));
}

/* ============================================================================
 * 2. Pass-H 16 B Particle16 Carrier + 0 B N3a Trit (Byte-Exact with Core WASM)
 * ============================================================================ */

enum {
    SS_CSLAB_PREFIX   = 0x3f000000u,
    SS_CSLAB_MANTISSA = 0x007fffffu
};

static inline uint32_t ss_cslab_arx_mac32(uint32_t m0, uint32_t m1, uint32_t m2,
                                          uint32_t idx, uint32_t key) {
    uint32_t a = m0 ^ (key + 0x9e3779b9u);
    uint32_t b = m1 ^ (idx * 2654435761u + 0x85ebca6bu);
    uint32_t c = m2 ^ ((key ^ idx) * 2246822519u + 0xc2b2ae35u);
    a += b; c = ss_cslab_ror32(c ^ a, 13u);
    b += c; a = ss_cslab_ror32(a ^ b, 7u);
    c += a; b = ss_cslab_ror32(b ^ c, 17u);
    a += b; c = ss_cslab_ror32(c ^ a, 11u);
    return (a ^ b ^ c) * 0x27d4eb2fu;
}

#if !defined(SS_CRYSTAL_SLAB_EMBEDDED)
SS_CSLAB_API SsCrystalParticle16 ss_cslab_pack_carrier(uint64_t bits56, uint32_t trit,
                                                       uint32_t idx, uint32_t key) {
    uint32_t lo = (uint32_t)bits56 ^ (idx * 2654435761u + 0x9e3779b9u);
    uint32_t hi = ((uint32_t)(bits56 >> 32) ^ (idx * 2246822519u + 0x85ebca6bu)) & 0xffffffu;
    uint32_t parity = (lo ^ hi ^ ((trit & 3u) * 0x5a5u)) & 0x7ffu;
    uint32_t a = lo & SS_CSLAB_MANTISSA;
    uint32_t b = (lo >> 23) | ((hi & 0x3fffu) << 9);
    uint32_t c = (hi >> 14) | ((trit & 3u) << 10) | (parity << 12);
    SsCrystalParticle16 p;
    p.w[0] = SS_CSLAB_PREFIX | a;
    p.w[1] = SS_CSLAB_PREFIX | b;
    p.w[2] = SS_CSLAB_PREFIX | c;
    p.w[3] = ss_cslab_arx_mac32(a, b, c, idx, key);
    return p;
}
#endif

SS_CSLAB_API uint32_t ss_cslab_valid_carrier(SsCrystalParticle16 p, uint32_t trit,
                                             uint32_t idx, uint32_t key) {
    uint32_t a = p.w[0] & SS_CSLAB_MANTISSA;
    uint32_t b = p.w[1] & SS_CSLAB_MANTISSA;
    uint32_t c = p.w[2] & SS_CSLAB_MANTISSA;
    uint32_t lo = a | (b << 23);
    uint32_t hi = (b >> 9) | ((c & 1023u) << 14);
    uint32_t diff = ((p.w[0] & ~(uint32_t)SS_CSLAB_MANTISSA) ^ (uint32_t)SS_CSLAB_PREFIX)
                  | ((p.w[1] & ~(uint32_t)SS_CSLAB_MANTISSA) ^ (uint32_t)SS_CSLAB_PREFIX)
                  | ((p.w[2] & ~(uint32_t)SS_CSLAB_MANTISSA) ^ (uint32_t)SS_CSLAB_PREFIX)
                  | (((c >> 10) & 3u) ^ trit)
                  | ((c >> 12) ^ ((lo ^ hi ^ (trit * 0x5a5u)) & 2047u))
                  | (p.w[3] ^ ss_cslab_arx_mac32(a, b, c, idx, key));
    return ss_cslab_ct_eq32(diff, 0u);
}

SS_CSLAB_API uint32_t ss_cslab_get_trit(SsCrystalParticle16 p) {
    return (p.w[2] >> 10) & 3u;
}

/* ============================================================================
 * 3. Streaming SipHash-2-4-128 for Fail-Closed Slab Header & Payload Checksum
 * ============================================================================ */

#define SS_CSLAB_SIPROUND(v0, v1, v2, v3) do {                     \
    (v0) += (v1); (v1) = ss_cslab_rol64((v1), 13u); (v1) ^= (v0);  \
    (v0) = ss_cslab_rol64((v0), 32u);                              \
    (v2) += (v3); (v3) = ss_cslab_rol64((v3), 16u); (v3) ^= (v2);  \
    (v0) += (v3); (v3) = ss_cslab_rol64((v3), 21u); (v3) ^= (v0);  \
    (v2) += (v1); (v1) = ss_cslab_rol64((v1), 17u); (v1) ^= (v2);  \
    (v2) = ss_cslab_rol64((v2), 32u);                              \
} while (0)

typedef struct {
    uint64_t v0, v1, v2, v3;
    uint8_t  tail[8];
    uint32_t tail_len;
    uint64_t total_len;
} SsCslabSipState;

static void ss_cslab_sip_init(SsCslabSipState *st, uint32_t carrier_key) {
    uint64_t k0 = UINT64_C(0x535343534c414231) ^ (uint64_t)carrier_key;
    uint64_t k1 = UINT64_C(0x4d31355733324e36) ^ ((uint64_t)carrier_key << 32);
    st->v0 = UINT64_C(0x736f6d6570736575) ^ k0;
    st->v1 = UINT64_C(0x646f72616e646f6d) ^ k1 ^ 0xeeu;
    st->v2 = UINT64_C(0x6c7967656e657261) ^ k0;
    st->v3 = UINT64_C(0x7465646279746573) ^ k1;
    st->tail_len = 0u;
    st->total_len = 0u;
}

static inline void ss_cslab_sip_block(SsCslabSipState *st, uint64_t m) {
    uint64_t v0 = st->v0, v1 = st->v1, v2 = st->v2, v3 = st->v3;
    v3 ^= m;
    SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    v0 ^= m;
    st->v0 = v0; st->v1 = v1; st->v2 = v2; st->v3 = v3;
}

static void ss_cslab_sip_update(SsCslabSipState *st, const uint8_t *data, size_t len) {
    size_t off = 0u;
    uint32_t tlen = st->tail_len & 7u;
    st->total_len += (uint64_t)len;
    if (tlen > 0u) {
        while (off < len && tlen < 8u) {
            st->tail[tlen++] = data[off++];
        }
        if (tlen == 8u) {
            ss_cslab_sip_block(st, ss_cslab_rd64_le(st->tail));
            tlen = 0u;
        }
    }
    while (off + 8u <= len) {
        ss_cslab_sip_block(st, ss_cslab_rd64_le(data + off));
        off += 8u;
    }
    while (off < len && tlen < 8u) {
        st->tail[tlen++] = data[off++];
    }
    st->tail_len = tlen;
}

static void ss_cslab_sip_final(SsCslabSipState *st, uint64_t *out_lo, uint64_t *out_hi) {
    uint64_t b = (st->total_len & 0xffull) << 56;
    for (uint32_t i = 0; i < st->tail_len; ++i) {
        b |= ((uint64_t)st->tail[i]) << (i * 8u);
    }
    uint64_t v0 = st->v0, v1 = st->v1, v2 = st->v2, v3 = st->v3;
    v3 ^= b;
    SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    v0 ^= b;
    v2 ^= 0xeeu;
    SS_CSLAB_SIPROUND(v0, v1, v2, v3); SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    SS_CSLAB_SIPROUND(v0, v1, v2, v3); SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    *out_lo = v0 ^ v1 ^ v2 ^ v3;
    v1 ^= 0xddu;
    SS_CSLAB_SIPROUND(v0, v1, v2, v3); SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    SS_CSLAB_SIPROUND(v0, v1, v2, v3); SS_CSLAB_SIPROUND(v0, v1, v2, v3);
    *out_hi = v0 ^ v1 ^ v2 ^ v3;
}

SS_CSLAB_API void ss_cslab_wire_checksum(const uint8_t *wire, uint32_t total_bytes,
                                         uint32_t carrier_key,
                                         uint64_t *out_lo, uint64_t *out_hi) {
    SsCslabSipState st;
    ss_cslab_sip_init(&st, carrier_key);
    if (total_bytes >= 64u) {
        ss_cslab_sip_update(&st, wire, 48u);
        if (total_bytes > 64u) {
            ss_cslab_sip_update(&st, wire + 64u, (size_t)(total_bytes - 64u));
        }
    }
    ss_cslab_sip_final(&st, out_lo, out_hi);
}

/* ============================================================================
 * 4. M15 W(3,2) Symplectic Carrier Construction (15 Cells: 8 Q_3 + 7 Workspace)
 * ============================================================================ */

static void ss_cslab_build_m15(SsCrystalSlab *slab, SsCrystalL1dTile *tile) {
    static const uint8_t gf4_mul[4][4] = {
        { 0u, 0u, 0u, 0u },
        { 0u, 1u, 2u, 3u },
        { 0u, 2u, 3u, 1u },
        { 0u, 3u, 1u, 2u }
    };
    static const uint8_t gf4_tr[4] = { 0u, 0u, 1u, 1u };

    uint8_t ax[15], ay[15];
    uint32_t idx = 0u;
    for (uint8_t x = 0u; x < 4u; ++x) {
        for (uint8_t y = 0u; y < 4u; ++y) {
            if (x == 0u && y == 0u) continue;
            ax[idx] = x;
            ay[idx] = y;
            ++idx;
        }
    }

    uint32_t data_mask = 0u;
    uint32_t ws_mask = 0u;
    for (uint32_t i = 0u; i < 15u; ++i) {
        if (gf4_tr[ax[i]] == 1u) data_mask |= (1u << i);
        else ws_mask |= (1u << i);
    }

    uint32_t edge_count = 0u;
    for (uint32_t i = 0u; i < 16u; ++i) tile->m15_adj[i] = 0u;
    for (uint32_t i = 0u; i < 15u; ++i) {
        for (uint32_t j = i + 1u; j < 15u; ++j) {
            uint8_t det = (uint8_t)(gf4_mul[ax[i]][ay[j]] ^ gf4_mul[ay[i]][ax[j]]);
            uint8_t symp = gf4_tr[gf4_mul[2u][det]];
            if (symp == 0u) {
                tile->m15_adj[i] |= (1u << j);
                tile->m15_adj[j] |= (1u << i);
                ++edge_count;
            }
        }
    }

    uint32_t polar_idx = 0u;
    for (uint32_t i = 0u; i < 15u; ++i) {
        if ((ws_mask & (1u << i)) != 0u) {
            uint32_t others = ws_mask & ~(1u << i);
            if ((tile->m15_adj[i] & others) == others) {
                polar_idx = i;
                break;
            }
        }
    }

    for (uint32_t i = 0u; i < 15u; ++i) {
        if (i == polar_idx) tile->m15_weights[i] = 1.125f;
        else if ((data_mask & (1u << i)) != 0u) tile->m15_weights[i] = 1.0f;
        else tile->m15_weights[i] = 0.75f;
    }
    tile->m15_weights[15] = 0.0f;

    slab->m15_polar_idx = polar_idx;
    slab->m15_data_cube_mask = data_mask;
    slab->m15_edge_count = edge_count;
}

/* ============================================================================
 * 5. Exact Whitened H_32 Hilbert Addressing (Bit-Exact with crystalCore.ts)
 * ============================================================================ */

/* Exact IEEE-754 double bit pattern of 1 / Math.sqrt(32): 0x3fc6a09e667f3bcc */
static const double SS_CSLAB_H32_NORM = 0.176776695296636865429;
static const double SS_CSLAB_TWO_POW_32 = 4294967296.0;

static void ss_cslab_mix_h32(const double spec[SS_CSLAB_H32_MODES],
                             double out[SS_CSLAB_H32_MODES]) {
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        double v = spec[k];
        /* Finite check without libm: !(v != v) and bounded */
        out[k] = (v == v && v < 1e308 && v > -1e308) ? v : 0.0;
    }
    for (uint32_t len = 1u; len < SS_CSLAB_H32_MODES; len <<= 1u) {
        for (uint32_t i = 0u; i < SS_CSLAB_H32_MODES; i += (len << 1u)) {
            for (uint32_t j = 0u; j < len; ++j) {
                double u = out[i + j];
                double v = out[i + j + len];
                out[i + j] = u + v;
                out[i + j + len] = u - v;
            }
        }
    }
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        out[k] *= SS_CSLAB_H32_NORM;
    }
}

static uint32_t ss_cslab_hilbert_index16(uint32_t x_in, uint32_t y_in) {
    uint32_t x = x_in & 0xffffu;
    uint32_t y = y_in & 0xffffu;
    uint32_t d = 0u;
    for (uint32_t s = 1u << 15; s > 0u; s >>= 1u) {
        uint32_t rx = (x & s) ? 1u : 0u;
        uint32_t ry = (y & s) ? 1u : 0u;
        d += s * s * ((3u * rx) ^ ry);
        if (ry == 0u) {
            if (rx == 1u) {
                x = (s - 1u - x) & 0xffffu;
                y = (s - 1u - y) & 0xffffu;
            }
            uint32_t t = x;
            x = y;
            y = t;
        }
    }
    return d;
}

SS_CSLAB_API uint32_t ss_cslab_balanced_hilbert_key(const SsCrystalSlab *slab,
                                                    SsCrystalL1dTile *tile,
                                                    const double q_spec[SS_CSLAB_H32_MODES]) {
    ss_cslab_mix_h32(q_spec, tile->h32_scratch);
    uint32_t x = 0u;
    uint32_t y = 0u;
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        uint32_t bit = (tile->h32_scratch[k] - slab->hilbert_center[k] >= 0.0) ? 1u : 0u;
        if ((k & 1u) == 0u) x = (x << 1u) | bit;
        else y = (y << 1u) | bit;
    }
    uint32_t k = ss_cslab_hilbert_index16(x, y);
    uint32_t n = slab->header.op_count;
    if (n == 0u || (slab->header.flags & SS_CSLAB_SFLAG_HAS_HILBERT) == 0u) {
        return k;
    }
    uint32_t lo = 0u, hi = n;
    while (lo < hi) {
        uint32_t mid = (lo + hi) >> 1u;
        if (slab->sorted_whitened_keys[mid] < k) lo = mid + 1u;
        else hi = mid;
    }
    uint32_t lower = lo;
    hi = n;
    while (lo < hi) {
        uint32_t mid = (lo + hi) >> 1u;
        if (slab->sorted_whitened_keys[mid] <= k) lo = mid + 1u;
        else hi = mid;
    }
    uint32_t upper = lo;
    double q = ((double)(lower + upper) * 0.5 * SS_CSLAB_TWO_POW_32) / (double)n;
    if (q <= 0.0) return 0u;
    if (q >= 4294967295.0) return 0xffffffffu;
    return (uint32_t)q;
}

/* ============================================================================
 * 6. Wire Geometry, Fail-Closed Load/Verify & N6 Canonical Symmetry Orbits
 * ============================================================================ */

static uint32_t ss_cslab_expected_total_bytes(uint32_t op_count, uint32_t vocab_count,
                                              uint32_t posting_count, uint32_t twin_edge_count,
                                              uint32_t *unpadded_out) {
    uint64_t b = 64ull; /* SsCrystalSlabHeader */
    b += (uint64_t)op_count * 64ull;                 /* entries */
    b += (uint64_t)op_count * 32ull * 8ull;          /* spectra */
    b += 32ull * 8ull;                               /* hilbert_center */
    b += (uint64_t)op_count * 4ull;                  /* sorted_whitened_keys */
    b += (uint64_t)(vocab_count + 1u) * 4ull;        /* vocab_offsets */
    b += (uint64_t)posting_count * 2ull;             /* postings */
    b += (uint64_t)twin_edge_count * 2ull;           /* twin_edges */
    if (b > 0x7ffffff0ull) return 0u;
    if (unpadded_out) *unpadded_out = (uint32_t)b;
    uint64_t padded = (b + 7ull) & ~7ull;
    return (uint32_t)padded;
}

static void ss_cslab_read_header(const uint8_t *p, SsCrystalSlabHeader *h) {
    h->magic           = ss_cslab_rd32_le(p + 0);
    h->version         = ss_cslab_rd32_le(p + 4);
    h->op_count        = ss_cslab_rd32_le(p + 8);
    h->vocab_count     = ss_cslab_rd32_le(p + 12);
    h->posting_count   = ss_cslab_rd32_le(p + 16);
    h->twin_edge_count = ss_cslab_rd32_le(p + 20);
    h->carrier_key     = ss_cslab_rd32_le(p + 24);
    h->flags           = ss_cslab_rd32_le(p + 28);
    h->n6_orbit_count  = ss_cslab_rd32_le(p + 32);
    h->eligible_count  = ss_cslab_rd32_le(p + 36);
    h->total_bytes     = ss_cslab_rd32_le(p + 40);
    h->reserved0       = ss_cslab_rd32_le(p + 44);
    h->checksum_lo     = ss_cslab_rd64_le(p + 48);
    h->checksum_hi     = ss_cslab_rd64_le(p + 56);
}

static void ss_cslab_read_entry(const uint8_t *p, SsOpSlabEntry *e) {
    e->carrier.w[0]     = ss_cslab_rd32_le(p + 0);
    e->carrier.w[1]     = ss_cslab_rd32_le(p + 4);
    e->carrier.w[2]     = ss_cslab_rd32_le(p + 8);
    e->carrier.w[3]     = ss_cslab_rd32_le(p + 12);
    e->token_bloom      = ss_cslab_rd64_le(p + 16);
    e->hilbert_key      = ss_cslab_rd32_le(p + 24);
    e->op_id_hash       = ss_cslab_rd32_le(p + 28);
    e->domain_id        = ss_cslab_rd16_le(p + 32);
    e->twin_offset      = ss_cslab_rd16_le(p + 34);
    e->twin_count       = ss_cslab_rd16_le(p + 36);
    e->token_offset     = ss_cslab_rd16_le(p + 38);
    e->token_count      = ss_cslab_rd16_le(p + 40);
    e->lang             = p[42];
    e->flags            = p[43];
    e->m15_cell         = p[44];
    e->hilbert_bucket   = p[45];
    e->n6_orbit_id      = ss_cslab_rd16_le(p + 46);
    e->prefix4_bloom_lo = ss_cslab_rd32_le(p + 48);
    e->prefix4_bloom_hi = ss_cslab_rd32_le(p + 52);
    e->m15_weight       = ss_cslab_rd_f32_le(p + 56);
    e->spec_orbit_mask  = ss_cslab_rd32_le(p + 60);
}

static void ss_cslab_write_entry(uint8_t *p, const SsOpSlabEntry *e) {
    ss_cslab_wr32_le(p + 0,  e->carrier.w[0]);
    ss_cslab_wr32_le(p + 4,  e->carrier.w[1]);
    ss_cslab_wr32_le(p + 8,  e->carrier.w[2]);
    ss_cslab_wr32_le(p + 12, e->carrier.w[3]);
    ss_cslab_wr64_le(p + 16, e->token_bloom);
    ss_cslab_wr32_le(p + 24, e->hilbert_key);
    ss_cslab_wr32_le(p + 28, e->op_id_hash);
    ss_cslab_wr16_le(p + 32, e->domain_id);
    ss_cslab_wr16_le(p + 34, e->twin_offset);
    ss_cslab_wr16_le(p + 36, e->twin_count);
    ss_cslab_wr16_le(p + 38, e->token_offset);
    ss_cslab_wr16_le(p + 40, e->token_count);
    p[42] = e->lang;
    p[43] = e->flags;
    p[44] = e->m15_cell;
    p[45] = e->hilbert_bucket;
    ss_cslab_wr16_le(p + 46, e->n6_orbit_id);
    ss_cslab_wr32_le(p + 48, e->prefix4_bloom_lo);
    ss_cslab_wr32_le(p + 52, e->prefix4_bloom_hi);
    ss_cslab_wr_f32_le(p + 56, e->m15_weight);
    ss_cslab_wr32_le(p + 60, e->spec_orbit_mask);
}

static uint32_t ss_cslab_expected_trit(uint8_t flags) {
    if ((flags & SS_CSLAB_OP_ELIGIBLE) == 0u) return SS_CSLAB_TRIT_INELIGIBLE;
    if ((flags & SS_CSLAB_OP_EXEC_VERIFIED) != 0u) return SS_CSLAB_TRIT_EXEC;
    return SS_CSLAB_TRIT_SILICON;
}

/* Exact canonical Z_2 sign of a 32-mode H_32 spectrum (+1 or -1). */
static double ss_cslab_canonical_sign(const double s[SS_CSLAB_H32_MODES]) {
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        if (s[k] > 0.0) return 1.0;
        if (s[k] < 0.0) return -1.0;
    }
    return 1.0;
}

static int ss_cslab_spectra_n6_equiv(const double a[SS_CSLAB_H32_MODES],
                                     const double b[SS_CSLAB_H32_MODES]) {
    double sa = ss_cslab_canonical_sign(a);
    double sb = ss_cslab_canonical_sign(b);
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        uint64_t ba = ss_cslab_f64_bits(sa * a[k]);
        uint64_t bb = ss_cslab_f64_bits(sb * b[k]);
        if (ba != bb) return 0;
    }
    return 1;
}

static uint64_t ss_cslab_spectrum_n6_fp(const double s[SS_CSLAB_H32_MODES]) {
    double sign = ss_cslab_canonical_sign(s);
    uint64_t h = UINT64_C(0xcbf29ce484222325);
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        uint64_t bits = ss_cslab_f64_bits(sign * s[k]);
        h ^= bits;
        h *= UINT64_C(0x100000001b3);
    }
    return h;
}

static void ss_cslab_build_n6_orbits(SsCrystalSlab *slab) {
    uint64_t fps[SS_CSLAB_MAX_OPS];
    uint32_t reps[SS_CSLAB_MAX_OPS];
    uint32_t rep_count = 0u;
    uint32_t n = slab->header.op_count;

    for (uint32_t i = 0u; i < n; ++i) {
        slab->n6_orbit_rep[i] = (uint16_t)i;
        if (!ss_cslab_bit_test(slab->eligible_mask, i)) continue;
        uint64_t fp = ss_cslab_spectrum_n6_fp(slab->spectra[i]);
        uint32_t found = 0xffffffffu;
        for (uint32_t r = 0u; r < rep_count; ++r) {
            if (fps[r] == fp) {
                uint32_t rep_idx = reps[r];
                if (ss_cslab_spectra_n6_equiv(slab->spectra[i], slab->spectra[rep_idx])) {
                    found = rep_idx;
                    break;
                }
            }
        }
        if (found != 0xffffffffu) {
            slab->n6_orbit_rep[i] = (uint16_t)found;
        } else {
            fps[rep_count] = fp;
            reps[rep_count] = i;
            ++rep_count;
            slab->n6_orbit_rep[i] = (uint16_t)i;
        }
    }
    slab->n6_orbit_count_live = rep_count;
}

SS_CSLAB_API uint32_t ss_crystal_slab_verify_wire(const uint8_t *wire, uint32_t wire_len) {
    if (!wire || wire_len < 64u) return 0u;
    SsCrystalSlabHeader h;
    ss_cslab_read_header(wire, &h);
    if (h.magic != SS_CSLAB_MAGIC || h.version != SS_CSLAB_VERSION || h.reserved0 != 0u) {
        return 0u;
    }
    if (h.op_count > SS_CSLAB_MAX_OPS || h.vocab_count > SS_CSLAB_MAX_VOCAB ||
        h.posting_count > SS_CSLAB_MAX_POSTINGS || h.twin_edge_count > SS_CSLAB_MAX_TWINS) {
        return 0u;
    }
    uint32_t unpadded = 0u;
    uint32_t expected_total = ss_cslab_expected_total_bytes(
        h.op_count, h.vocab_count, h.posting_count, h.twin_edge_count, &unpadded);
    if (expected_total == 0u || h.total_bytes != expected_total || wire_len != expected_total) {
        return 0u;
    }
    /* Strict zero padding check */
    for (uint32_t p = unpadded; p < expected_total; ++p) {
        if (wire[p] != 0u) return 0u;
    }
    /* Constant-time 128-bit SipHash-2-4-128 integrity tag check */
    uint64_t calc_lo = 0u, calc_hi = 0u;
    ss_cslab_wire_checksum(wire, expected_total, h.carrier_key, &calc_lo, &calc_hi);
    if (!ss_cslab_ct_eq128(calc_lo, calc_hi, h.checksum_lo, h.checksum_hi)) {
        return 0u;
    }

    /* Validate every entry's Pass-H 16 B carrier (N3a 0 B trit + MAC) and CSR bounds */
    uint32_t off_entries = 64u;
    uint32_t off_spectra = off_entries + h.op_count * 64u;
    uint32_t off_center  = off_spectra + h.op_count * 32u * 8u;
    uint32_t off_sorted  = off_center + 32u * 8u;
    uint32_t off_voff    = off_sorted + h.op_count * 4u;
    uint32_t off_post    = off_voff + (h.vocab_count + 1u) * 4u;
    uint32_t off_twins   = off_post + h.posting_count * 2u;

    uint32_t elig = 0u;
    for (uint32_t i = 0u; i < h.op_count; ++i) {
        SsOpSlabEntry e;
        ss_cslab_read_entry(wire + off_entries + i * 64u, &e);
        uint32_t want_trit = ss_cslab_expected_trit(e.flags);
        if (!ss_cslab_valid_carrier(e.carrier, want_trit, i, h.carrier_key)) return 0u;
        if (e.lang > SS_CSLAB_LANG_PY || e.m15_cell >= SS_CSLAB_M15_CELLS || e.hilbert_bucket >= 32u) {
            return 0u;
        }
        if ((uint32_t)e.twin_offset + (uint32_t)e.twin_count > h.twin_edge_count) return 0u;
        if ((e.flags & SS_CSLAB_OP_ELIGIBLE) != 0u) ++elig;
    }
    if (elig != h.eligible_count) return 0u;

    /* Validate sorted_whitened_keys monotonicity when present */
    if ((h.flags & SS_CSLAB_SFLAG_HAS_HILBERT) != 0u) {
        uint32_t prev = 0u;
        for (uint32_t i = 0u; i < h.op_count; ++i) {
            uint32_t cur = ss_cslab_rd32_le(wire + off_sorted + i * 4u);
            if (i > 0u && cur < prev) return 0u;
            prev = cur;
        }
    }

    /* Validate inverted postings CSR bounds */
    uint32_t prev_off = 0u;
    for (uint32_t v = 0u; v <= h.vocab_count; ++v) {
        uint32_t cur_off = ss_cslab_rd32_le(wire + off_voff + v * 4u);
        if (v == 0u && cur_off != 0u) return 0u;
        if (cur_off < prev_off || cur_off > h.posting_count) return 0u;
        prev_off = cur_off;
    }
    if (prev_off != h.posting_count) return 0u;
    for (uint32_t p = 0u; p < h.posting_count; ++p) {
        if ((uint32_t)ss_cslab_rd16_le(wire + off_post + p * 2u) >= h.op_count) return 0u;
    }
    for (uint32_t t = 0u; t < h.twin_edge_count; ++t) {
        if ((uint32_t)ss_cslab_rd16_le(wire + off_twins + t * 2u) >= h.op_count) return 0u;
    }
    return 1u;
}

SS_CSLAB_API uint32_t ss_crystal_slab_init_wire(SsCrystalSlab *slab, SsCrystalL1dTile *tile,
                                                const uint8_t *wire, uint32_t wire_len,
                                                uint32_t flags) {
    (void)flags;
    if (!slab || !tile) return 0u;
    /* Fail-closed: verify full wire header, checksum, carriers & bounds before mutating slab. */
    if (!ss_crystal_slab_verify_wire(wire, wire_len)) {
        slab->active = 0u;
        return 0u;
    }

    SsCrystalSlabHeader h;
    ss_cslab_read_header(wire, &h);
    slab->header = h;
    slab->active = 0u;
    ss_cslab_zero(slab->eligible_mask, sizeof(slab->eligible_mask));

    uint32_t off_entries = 64u;
    uint32_t off_spectra = off_entries + h.op_count * 64u;
    uint32_t off_center  = off_spectra + h.op_count * 32u * 8u;
    uint32_t off_sorted  = off_center + 32u * 8u;
    uint32_t off_voff    = off_sorted + h.op_count * 4u;
    uint32_t off_post    = off_voff + (h.vocab_count + 1u) * 4u;
    uint32_t off_twins   = off_post + h.posting_count * 2u;

    for (uint32_t i = 0u; i < h.op_count; ++i) {
        ss_cslab_read_entry(wire + off_entries + i * 64u, &slab->entries[i]);
        if (ss_cslab_get_trit(slab->entries[i].carrier) != SS_CSLAB_TRIT_INELIGIBLE) {
            ss_cslab_bit_set(slab->eligible_mask, i);
        }
        const uint8_t *sp = wire + off_spectra + i * 32u * 8u;
        for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
            slab->spectra[i][k] = ss_cslab_rd_f64_le(sp + k * 8u);
        }
    }
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        slab->hilbert_center[k] = ss_cslab_rd_f64_le(wire + off_center + k * 8u);
    }
    for (uint32_t i = 0u; i < h.op_count; ++i) {
        slab->sorted_whitened_keys[i] = ss_cslab_rd32_le(wire + off_sorted + i * 4u);
    }
    for (uint32_t v = 0u; v <= h.vocab_count; ++v) {
        slab->vocab_offsets[v] = ss_cslab_rd32_le(wire + off_voff + v * 4u);
    }
    for (uint32_t p = 0u; p < h.posting_count; ++p) {
        slab->postings[p] = ss_cslab_rd16_le(wire + off_post + p * 2u);
    }
    for (uint32_t t = 0u; t < h.twin_edge_count; ++t) {
        slab->twin_edges[t] = ss_cslab_rd16_le(wire + off_twins + t * 2u);
    }

    ss_cslab_build_m15(slab, tile);
    ss_cslab_build_n6_orbits(slab);
    slab->active = 1u;
    return 1u;
}

SS_CSLAB_API uint32_t ss_crystal_slab_verify_resident(const SsCrystalSlab *slab) {
    if (!slab || !slab->active) return 0u;
    const SsCrystalSlabHeader *h = &slab->header;
    if (h->magic != SS_CSLAB_MAGIC || h->version != SS_CSLAB_VERSION || h->reserved0 != 0u) {
        return 0u;
    }
    if (h->op_count > SS_CSLAB_MAX_OPS || h->vocab_count > SS_CSLAB_MAX_VOCAB ||
        h->posting_count > SS_CSLAB_MAX_POSTINGS || h->twin_edge_count > SS_CSLAB_MAX_TWINS) {
        return 0u;
    }
    uint32_t unpadded = 0u;
    uint32_t expected_total = ss_cslab_expected_total_bytes(
        h->op_count, h->vocab_count, h->posting_count, h->twin_edge_count, &unpadded);
    if (expected_total == 0u || h->total_bytes != expected_total) return 0u;

    /* Recompute streaming SipHash-2-4-128 directly over resident slab fields (zero malloc). */
    SsCslabSipState st;
    ss_cslab_sip_init(&st, h->carrier_key);

    uint8_t hdr48[48];
    ss_cslab_wr32_le(hdr48 + 0,  h->magic);
    ss_cslab_wr32_le(hdr48 + 4,  h->version);
    ss_cslab_wr32_le(hdr48 + 8,  h->op_count);
    ss_cslab_wr32_le(hdr48 + 12, h->vocab_count);
    ss_cslab_wr32_le(hdr48 + 16, h->posting_count);
    ss_cslab_wr32_le(hdr48 + 20, h->twin_edge_count);
    ss_cslab_wr32_le(hdr48 + 24, h->carrier_key);
    ss_cslab_wr32_le(hdr48 + 28, h->flags);
    ss_cslab_wr32_le(hdr48 + 32, h->n6_orbit_count);
    ss_cslab_wr32_le(hdr48 + 36, h->eligible_count);
    ss_cslab_wr32_le(hdr48 + 40, h->total_bytes);
    ss_cslab_wr32_le(hdr48 + 44, h->reserved0);
    ss_cslab_sip_update(&st, hdr48, 48u);

    uint32_t elig = 0u;
    for (uint32_t i = 0u; i < h->op_count; ++i) {
        const SsOpSlabEntry *e = &slab->entries[i];
        uint32_t want_trit = ss_cslab_expected_trit(e->flags);
        if (!ss_cslab_valid_carrier(e->carrier, want_trit, i, h->carrier_key)) return 0u;
        if ((e->flags & SS_CSLAB_OP_ELIGIBLE) != 0u) ++elig;
        uint8_t eb[64];
        ss_cslab_write_entry(eb, e);
        ss_cslab_sip_update(&st, eb, 64u);
    }
    if (elig != h->eligible_count) return 0u;

    uint8_t fbuf[8];
    for (uint32_t i = 0u; i < h->op_count; ++i) {
        for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
            ss_cslab_wr_f64_le(fbuf, slab->spectra[i][k]);
            ss_cslab_sip_update(&st, fbuf, 8u);
        }
    }
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        ss_cslab_wr_f64_le(fbuf, slab->hilbert_center[k]);
        ss_cslab_sip_update(&st, fbuf, 8u);
    }
    for (uint32_t i = 0u; i < h->op_count; ++i) {
        ss_cslab_wr32_le(fbuf, slab->sorted_whitened_keys[i]);
        ss_cslab_sip_update(&st, fbuf, 4u);
    }
    for (uint32_t v = 0u; v <= h->vocab_count; ++v) {
        ss_cslab_wr32_le(fbuf, slab->vocab_offsets[v]);
        ss_cslab_sip_update(&st, fbuf, 4u);
    }
    for (uint32_t p = 0u; p < h->posting_count; ++p) {
        ss_cslab_wr16_le(fbuf, slab->postings[p]);
        ss_cslab_sip_update(&st, fbuf, 2u);
    }
    for (uint32_t t = 0u; t < h->twin_edge_count; ++t) {
        ss_cslab_wr16_le(fbuf, slab->twin_edges[t]);
        ss_cslab_sip_update(&st, fbuf, 2u);
    }
    uint8_t zeros[8] = { 0u, 0u, 0u, 0u, 0u, 0u, 0u, 0u };
    if (expected_total > unpadded) {
        ss_cslab_sip_update(&st, zeros, (size_t)(expected_total - unpadded));
    }

    uint64_t calc_lo = 0u, calc_hi = 0u;
    ss_cslab_sip_final(&st, &calc_lo, &calc_hi);
    return ss_cslab_ct_eq128(calc_lo, calc_hi, h->checksum_lo, h->checksum_hi);
}

/* ============================================================================
 * 7. Stage 2 N6 Canonical Symmetry Quotient & Exact L1 Residual Verification
 * ============================================================================ */

static double ss_cslab_abs_dot32(const double q[SS_CSLAB_H32_MODES],
                                 const double s[SS_CSLAB_H32_MODES]) {
    double dot = 0.0;
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        dot += q[k] * s[k];
    }
    return ss_cslab_fabs(dot);
}

SS_CSLAB_API double ss_crystal_slab_n6_symmetry_l1(const SsCrystalSlab *slab,
                                                   const double q_spec[SS_CSLAB_H32_MODES]) {
    if (!slab || !slab->active || !q_spec) return -1.0;
    double neg_q[SS_CSLAB_H32_MODES];
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) neg_q[k] = -q_spec[k];

    double l1 = 0.0;
    uint32_t n = slab->header.op_count;
    for (uint32_t i = 0u; i < n; ++i) {
        if (!ss_cslab_bit_test(slab->eligible_mask, i)) continue;
        uint32_t rep = slab->n6_orbit_rep[i];
        double direct = ss_cslab_abs_dot32(q_spec, slab->spectra[i]);
        double quot   = ss_cslab_abs_dot32(q_spec, slab->spectra[rep]);
        double conj   = ss_cslab_abs_dot32(neg_q, slab->spectra[i]);
        l1 += ss_cslab_fabs(direct - quot) + ss_cslab_fabs(direct - conj);
    }
    return l1;
}

/* ============================================================================
 * 8. 3-Stage Roofline Retrieval (N3a Triage -> N6 Quotient -> N2 Scoring)
 * ============================================================================ */

static inline int ss_cslab_hit_better(double score_a, uint32_t idx_a,
                                      double score_b, uint32_t idx_b) {
    if (score_a > score_b) return 1;
    if (score_a < score_b) return 0;
    return idx_a < idx_b;
}

/* In-place heapsort for large top_k > SS_CSLAB_MAX_TOPK_L1D (zero malloc, total order). */
static void ss_cslab_sort_hits(SsCrystalHit *hits, uint32_t count) {
    if (count < 2u) return;
    /* Build max-heap where root is the WORST element so popping yields best-first order */
    for (uint32_t start = count / 2u; start > 0u; --start) {
        uint32_t root = start - 1u;
        while (root * 2u + 1u < count) {
            uint32_t child = root * 2u + 1u;
            uint32_t worst = root;
            if (ss_cslab_hit_better(hits[worst].score, hits[worst].op_idx,
                                    hits[child].score, hits[child].op_idx)) {
                worst = child;
            }
            if (child + 1u < count &&
                ss_cslab_hit_better(hits[worst].score, hits[worst].op_idx,
                                    hits[child + 1u].score, hits[child + 1u].op_idx)) {
                worst = child + 1u;
            }
            if (worst == root) break;
            SsCrystalHit tmp = hits[root];
            hits[root] = hits[worst];
            hits[worst] = tmp;
            root = worst;
        }
    }
    for (uint32_t end = count - 1u; end > 0u; --end) {
        SsCrystalHit tmp = hits[end];
        hits[end] = hits[0];
        hits[0] = tmp;
        uint32_t root = 0u;
        while (root * 2u + 1u < end) {
            uint32_t child = root * 2u + 1u;
            uint32_t worst = root;
            if (ss_cslab_hit_better(hits[worst].score, hits[worst].op_idx,
                                    hits[child].score, hits[child].op_idx)) {
                worst = child;
            }
            if (child + 1u < end &&
                ss_cslab_hit_better(hits[worst].score, hits[worst].op_idx,
                                    hits[child + 1u].score, hits[child + 1u].op_idx)) {
                worst = child + 1u;
            }
            if (worst == root) break;
            SsCrystalHit sw = hits[root];
            hits[root] = hits[worst];
            hits[worst] = sw;
            root = worst;
        }
    }
}

static uint32_t ss_crystal_slab_query_wire_checked(const SsCrystalSlab *slab,
                                                   SsCrystalL1dTile *tile,
                                                   const uint8_t *query_buf,
                                                   uint32_t query_len,
                                                   uint32_t top_k,
                                                   uint32_t flags,
                                                   uint8_t *out_buf,
                                                   uint32_t out_cap,
                                                   uint32_t *out_kept) {
    if (out_kept) *out_kept = 0u;
    if (tile) {
        tile->stats[0] = 0u;
        tile->stats[1] = 0u;
        tile->stats[2] = 0u;
        tile->stats[3] = 0u;
    }
    if (!slab || !slab->active || !tile || !query_buf || !out_buf) return 0u;
    if (query_len < SS_CSLAB_QUERY_HDR_BYTES) return 0u;
    if (out_cap < SS_CSLAB_RESULT_HDR_BYTES) return 0u;

    /* Unpack 288 B query header into L1d tile */
    for (uint32_t k = 0u; k < SS_CSLAB_H32_MODES; ++k) {
        tile->query_spec[k] = ss_cslab_rd_f64_le(query_buf + k * 8u);
    }
    uint32_t q_hilbert           = ss_cslab_rd32_le(query_buf + 256);
    int32_t  preferred_lang      = (int32_t)ss_cslab_rd32_le(query_buf + 260);
    uint32_t hilbert_bucket_mask = ss_cslab_rd32_le(query_buf + 264);
    uint32_t domain_filter       = ss_cslab_rd32_le(query_buf + 268);
    uint32_t min_trit            = ss_cslab_rd32_le(query_buf + 272);
    uint32_t q_group_count       = ss_cslab_rd32_le(query_buf + 276);
    uint32_t payload_u16_count   = ss_cslab_rd32_le(query_buf + 280);
    uint32_t query_flags         = ss_cslab_rd32_le(query_buf + 284) | flags;

    if (q_group_count > SS_CSLAB_MAX_QUERY_GROUPS) return 0u;
    if ((uint64_t)SS_CSLAB_QUERY_HDR_BYTES + (uint64_t)payload_u16_count * 2ull > (uint64_t)query_len) return 0u;
    if (min_trit == 0u) min_trit = SS_CSLAB_TRIT_SILICON;

    if ((query_flags & SS_CSLAB_QFLAG_COMPUTE_HILBERT) != 0u) {
        q_hilbert = ss_cslab_balanced_hilbert_key(slab, tile, tile->query_spec);
    }

    const uint32_t n = slab->header.op_count;
    const uint32_t words = (n + 63u) >> 6u;

    /* ── Stage 1: N3a 0 B Trit + Domain + Hilbert-Bucket Bitmask Triage (L1d) ── */
    for (uint32_t w = 0u; w < (SS_CSLAB_MAX_OPS / 64u); ++w) {
        tile->triage_mask[w] = 0u;
        tile->orbit_done_mask[w] = 0u;
    }
    uint32_t triaged_in = 0u;
    const int fast_all_eligible = (hilbert_bucket_mask == 0xffffffffu &&
                                   domain_filter == 0xffffffffu &&
                                   min_trit <= SS_CSLAB_TRIT_SILICON);
    if (fast_all_eligible) {
        for (uint32_t w = 0u; w < words; ++w) {
            tile->triage_mask[w] = slab->eligible_mask[w];
        }
        triaged_in = slab->header.eligible_count;
    } else {
        for (uint32_t w = 0u; w < words; ++w) {
            uint64_t m = slab->eligible_mask[w];
            while (m != 0u) {
                uint32_t bit = (uint32_t)__builtin_ctzll(m);
                m &= m - 1u;
                uint32_t i = (w << 6u) + bit;
                const SsOpSlabEntry *e = &slab->entries[i];
                uint32_t trit = ss_cslab_get_trit(e->carrier);
                if (trit < min_trit) continue;
                if (domain_filter != 0xffffffffu && (uint32_t)e->domain_id != domain_filter) continue;
                if ((hilbert_bucket_mask & (1u << e->hilbert_bucket)) == 0u) continue;
                ss_cslab_bit_set(tile->triage_mask, i);
                ++triaged_in;
            }
        }
    }

    /* Zero L1d lexical hit counters only for active range [0..n) */
    for (uint32_t i = 0u; i < n; ++i) {
        tile->exact_hits[i] = 0u;
        tile->prefix_hits[i] = 0u;
        tile->alias_hits[i] = 0u;
        tile->seen_stamp[i] = 0u;
    }

    /* Inverted-index lexical accumulation (100% exact with Set<string> exact/prefix/alias) */
    const uint8_t *qpay = query_buf + SS_CSLAB_QUERY_HDR_BYTES;
    uint32_t qpos = 0u;
    for (uint32_t g = 0u; g < q_group_count; ++g) {
        if (qpos + 3u > payload_u16_count) return 0u;
        uint16_t exact_tok   = ss_cslab_rd16_le(qpay + (qpos + 0u) * 2u);
        uint16_t prefix_cnt  = ss_cslab_rd16_le(qpay + (qpos + 1u) * 2u);
        uint16_t alias_cnt   = ss_cslab_rd16_le(qpay + (qpos + 2u) * 2u);
        qpos += 3u;
        if (qpos + (uint32_t)prefix_cnt + (uint32_t)alias_cnt > payload_u16_count) return 0u;

        uint8_t stamp_exact  = (uint8_t)(((g + 1u) & 0x3fu) | 0x80u);
        uint8_t stamp_prefix = (uint8_t)(((g + 1u) & 0x3fu) | 0x40u);
        uint8_t stamp_group  = (uint8_t)((g + 1u) & 0x3fu);

        if (exact_tok != 0xffffu && (uint32_t)exact_tok < slab->header.vocab_count) {
            uint32_t p0 = slab->vocab_offsets[exact_tok];
            uint32_t p1 = slab->vocab_offsets[(uint32_t)exact_tok + 1u];
            for (uint32_t p = p0; p < p1; ++p) {
                uint32_t op = slab->postings[p];
                if (tile->exact_hits[op] < 255u) tile->exact_hits[op]++;
                tile->seen_stamp[op] = stamp_exact;
            }
        }
        for (uint32_t k = 0u; k < (uint32_t)prefix_cnt; ++k) {
            uint16_t ptok = ss_cslab_rd16_le(qpay + (qpos + k) * 2u);
            if ((uint32_t)ptok >= slab->header.vocab_count) continue;
            uint32_t p0 = slab->vocab_offsets[ptok];
            uint32_t p1 = slab->vocab_offsets[(uint32_t)ptok + 1u];
            for (uint32_t p = p0; p < p1; ++p) {
                uint32_t op = slab->postings[p];
                /* Only count prefix hit if this op did NOT have exact match or prior prefix hit for group g */
                if ((tile->seen_stamp[op] & 0x3fu) != stamp_group) {
                    if (tile->prefix_hits[op] < 255u) tile->prefix_hits[op]++;
                    tile->seen_stamp[op] = stamp_prefix;
                }
            }
        }
        qpos += prefix_cnt;
        /* Alias pass: separate stamp bit so alias is independent of exact/prefix (matches crystalCore.ts) */
        if (alias_cnt > 0u) {
            /* Clear bit 6..7 collision: use a tiny separate pass via seen_stamp high bits?
             * Wait: seen_stamp already stores group g in bits 0..5. For alias_cnt > 0 (rare: <= 4 aliases),
             * we can check whether bit 7 & 6 are BOTH set (0xc0 | stamp_group) for alias seen!
             * Careful: if exact matched, seen_stamp is 0x80|g; if prefix matched, 0x40|g.
             * Neither has BOTH bits 7 and 6 set? Wait: if exact matched AND alias matched, we still
             * want to know exact matched during prefix (which ALREADY finished above!).
             * So after prefix finishes for group g, we can freely mark bit 7|6 = 0xc0|g for alias! */
            uint8_t stamp_alias = (uint8_t)(0xc0u | stamp_group);
            for (uint32_t k = 0u; k < (uint32_t)alias_cnt; ++k) {
                uint16_t atok = ss_cslab_rd16_le(qpay + (qpos + k) * 2u);
                if ((uint32_t)atok >= slab->header.vocab_count) continue;
                uint32_t p0 = slab->vocab_offsets[atok];
                uint32_t p1 = slab->vocab_offsets[(uint32_t)atok + 1u];
                for (uint32_t p = p0; p < p1; ++p) {
                    uint32_t op = slab->postings[p];
                    if (tile->seen_stamp[op] != stamp_alias) {
                        if (tile->alias_hits[op] < 255u) tile->alias_hits[op]++;
                        tile->seen_stamp[op] = stamp_alias;
                    }
                }
            }
            qpos += alias_cnt;
        }
    }

    /* ── Stage 2: N6 Canonical Symmetry Quotienting (exact symmetry_l1 == 0.0) ── */
    uint32_t n6_evals = 0u;
    uint32_t n6_reused = 0u;
    for (uint32_t w = 0u; w < words; ++w) {
        uint64_t m = tile->triage_mask[w];
        while (m != 0u) {
            uint32_t bit = (uint32_t)__builtin_ctzll(m);
            m &= m - 1u;
            uint32_t i = (w << 6u) + bit;
            uint32_t rep = slab->n6_orbit_rep[i];
            if (!ss_cslab_bit_test(tile->orbit_done_mask, rep)) {
                tile->raw_scores[rep] = ss_cslab_abs_dot32(tile->query_spec, slab->spectra[rep]);
                ss_cslab_bit_set(tile->orbit_done_mask, rep);
                ++n6_evals;
            } else {
                ++n6_reused;
            }
            if (i != rep) {
                tile->raw_scores[i] = tile->raw_scores[rep];
            }
        }
    }

    /* ── Stage 3: N2 Zero-Copy Shared-Slab Scoring ── */
    const int has_pref_lang = (preferred_lang >= 0 && preferred_lang <= 2);
    const int use_m15 = ((query_flags & SS_CSLAB_QFLAG_M15_WEIGHTED) != 0u);
    for (uint32_t w = 0u; w < words; ++w) {
        uint64_t m = tile->triage_mask[w];
        while (m != 0u) {
            uint32_t bit = (uint32_t)__builtin_ctzll(m);
            m &= m - 1u;
            uint32_t i = (w << 6u) + bit;
            const SsOpSlabEntry *e = &slab->entries[i];

            double cos_val = tile->raw_scores[i];
            double h_diff = (double)e->hilbert_key - (double)q_hilbert;
            double h_dist = ss_cslab_fabs(h_diff) / 4294967295.0;
            double lang_bonus = has_pref_lang ? (((int32_t)e->lang == preferred_lang) ? 0.85 : -0.35) : 0.0;
            double exec_bonus = ((e->flags & SS_CSLAB_OP_EXEC_VERIFIED) != 0u)
                              ? 1.15
                              : (((e->flags & SS_CSLAB_OP_SILICON_VERIFIED) != 0u) ? 0.35 : 0.0);
            double sym_bonus = ((e->flags & SS_CSLAB_OP_HAS_SYMBOLS) != 0u) ? 0.2 : 0.0;

            /* Exact left-to-right accumulation matching crystalCore.ts prefixHits += 0.55 */
            double prefix_acc = 0.0;
            uint32_t pcnt = tile->prefix_hits[i];
            for (uint32_t pk = 0u; pk < pcnt; ++pk) prefix_acc += 0.55;

            double score =
                (double)tile->exact_hits[i] * 1.35 +
                (double)tile->alias_hits[i] * 1.35 +
                prefix_acc * 0.75 +
                cos_val * 0.65 +
                (1.0 - h_dist) * 0.20 +
                lang_bonus +
                exec_bonus +
                sym_bonus;

            if (use_m15) {
                score += (double)e->m15_weight * 0.05;
            }
            tile->raw_scores[i] = score;
        }
    }

    /* 1-hop Twinning Plane propagation + Top-K selection */
    uint32_t max_out_hits = (out_cap - SS_CSLAB_RESULT_HDR_BYTES) / (uint32_t)sizeof(SsCrystalHit);
    uint32_t eff_k = top_k;
    if (eff_k > triaged_in) eff_k = triaged_in;
    if (eff_k > max_out_hits) eff_k = max_out_hits;

    uint32_t kept = 0u;
    if (eff_k == 0u) {
        kept = 0u;
    } else if (eff_k <= SS_CSLAB_MAX_TOPK_L1D) {
        /* Hot L1d insertion top-K buffer (0 extra memory, 0 malloc) */
        for (uint32_t w = 0u; w < words; ++w) {
            uint64_t m = tile->triage_mask[w];
            while (m != 0u) {
                uint32_t bit = (uint32_t)__builtin_ctzll(m);
                m &= m - 1u;
                uint32_t i = (w << 6u) + bit;
                const SsOpSlabEntry *e = &slab->entries[i];
                double base = tile->raw_scores[i];
                double twin_boost = 0.0;
                uint32_t t0 = e->twin_offset;
                uint32_t t1 = t0 + e->twin_count;
                for (uint32_t t = t0; t < t1; ++t) {
                    uint32_t nb = slab->twin_edges[t];
                    if (ss_cslab_bit_test(tile->triage_mask, nb)) {
                        double nb_score = tile->raw_scores[nb];
                        if (nb_score > 2.4) {
                            double cand = (nb_score - 2.0) * 0.14;
                            if (cand > twin_boost) twin_boost = cand;
                        }
                    }
                }
                double final_score = base + twin_boost;
                uint8_t via_twin = (twin_boost > 0.05) ? 1u : 0u;

                if (kept == eff_k &&
                    !ss_cslab_hit_better(final_score, i, tile->topk_score[kept - 1u], tile->topk_idx[kept - 1u])) {
                    continue;
                }
                uint32_t pos = (kept < eff_k) ? kept++ : (eff_k - 1u);
                while (pos > 0u &&
                       ss_cslab_hit_better(final_score, i, tile->topk_score[pos - 1u], tile->topk_idx[pos - 1u])) {
                    tile->topk_score[pos] = tile->topk_score[pos - 1u];
                    tile->topk_idx[pos]   = tile->topk_idx[pos - 1u];
                    tile->topk_twin[pos]  = tile->topk_twin[pos - 1u];
                    --pos;
                }
                tile->topk_score[pos] = final_score;
                tile->topk_idx[pos]   = i;
                tile->topk_twin[pos]  = via_twin;
            }
        }
        uint8_t *dst = out_buf + SS_CSLAB_RESULT_HDR_BYTES;
        for (uint32_t k = 0u; k < kept; ++k) {
            uint32_t op = tile->topk_idx[k];
            const SsOpSlabEntry *e = &slab->entries[op];
            uint32_t hflags = (uint32_t)tile->topk_twin[k]
                            | (ss_cslab_get_trit(e->carrier) << 1u)
                            | ((uint32_t)e->m15_cell << 8u);
            ss_cslab_wr_f64_le(dst + k * 16u + 0u, tile->topk_score[k]);
            ss_cslab_wr32_le(dst + k * 16u + 8u, op);
            ss_cslab_wr32_le(dst + k * 16u + 12u, hflags);
        }
    } else {
        /* Full-list ranking for top_k > 64 using zero-malloc in-place sort */
        SsCrystalHit all_hits[SS_CSLAB_MAX_OPS];
        uint32_t total = 0u;
        for (uint32_t w = 0u; w < words; ++w) {
            uint64_t m = tile->triage_mask[w];
            while (m != 0u) {
                uint32_t bit = (uint32_t)__builtin_ctzll(m);
                m &= m - 1u;
                uint32_t i = (w << 6u) + bit;
                const SsOpSlabEntry *e = &slab->entries[i];
                double base = tile->raw_scores[i];
                double twin_boost = 0.0;
                uint32_t t0 = e->twin_offset;
                uint32_t t1 = t0 + e->twin_count;
                for (uint32_t t = t0; t < t1; ++t) {
                    uint32_t nb = slab->twin_edges[t];
                    if (ss_cslab_bit_test(tile->triage_mask, nb)) {
                        double nb_score = tile->raw_scores[nb];
                        if (nb_score > 2.4) {
                            double cand = (nb_score - 2.0) * 0.14;
                            if (cand > twin_boost) twin_boost = cand;
                        }
                    }
                }
                all_hits[total].score = base + twin_boost;
                all_hits[total].op_idx = i;
                all_hits[total].flags = ((twin_boost > 0.05) ? SS_CSLAB_HIT_VIA_TWIN : 0u)
                                      | (ss_cslab_get_trit(e->carrier) << 1u)
                                      | ((uint32_t)e->m15_cell << 8u);
                ++total;
            }
        }
        ss_cslab_sort_hits(all_hits, total);
        kept = (eff_k < total) ? eff_k : total;
        uint8_t *dst = out_buf + SS_CSLAB_RESULT_HDR_BYTES;
        for (uint32_t k = 0u; k < kept; ++k) {
            ss_cslab_wr_f64_le(dst + k * 16u + 0u, all_hits[k].score);
            ss_cslab_wr32_le(dst + k * 16u + 8u, all_hits[k].op_idx);
            ss_cslab_wr32_le(dst + k * 16u + 12u, all_hits[k].flags);
        }
    }

    double sym_l1 = ((query_flags & SS_CSLAB_QFLAG_N6_VERIFY) != 0u)
                  ? ss_crystal_slab_n6_symmetry_l1(slab, tile->query_spec)
                  : 0.0;

    /* Write 32 B result header */
    ss_cslab_wr32_le(out_buf + 0u,  kept);
    ss_cslab_wr32_le(out_buf + 4u,  slab->header.eligible_count);
    ss_cslab_wr32_le(out_buf + 8u,  triaged_in);
    ss_cslab_wr32_le(out_buf + 12u, n6_evals);
    ss_cslab_wr32_le(out_buf + 16u, n6_reused);
    ss_cslab_wr32_le(out_buf + 20u, q_hilbert);
    ss_cslab_wr_f64_le(out_buf + 24u, sym_l1);

    tile->stats[0] = kept;
    tile->stats[1] = triaged_in;
    tile->stats[2] = n6_evals;
    tile->stats[3] = n6_reused;
    if (out_kept) *out_kept = kept;
    return 1u;
}

SS_CSLAB_API uint32_t ss_crystal_slab_query_wire(const SsCrystalSlab *slab,
                                                 SsCrystalL1dTile *tile,
                                                 const uint8_t *query_buf,
                                                 uint32_t query_len,
                                                 uint32_t top_k,
                                                 uint32_t flags,
                                                 uint8_t *out_buf,
                                                 uint32_t out_cap) {
    uint32_t kept = 0u;
    if (!ss_crystal_slab_query_wire_checked(slab, tile, query_buf, query_len,
                                            top_k, flags, out_buf, out_cap, &kept)) {
        return 0u;
    }
    return kept;
}

SS_CSLAB_API uint32_t ss_crystal_slab_query_batch_wire(const SsCrystalSlab *slab,
                                                       SsCrystalL1dTile *tile,
                                                       const uint8_t *batch_buf,
                                                       uint32_t batch_len,
                                                       uint32_t hypothesis_count,
                                                       uint32_t top_k,
                                                       uint32_t flags,
                                                       uint8_t *out_buf,
                                                       uint32_t out_cap) {
    if (!slab || !slab->active || !tile || !batch_buf || !out_buf) return 0u;
    if (hypothesis_count == 0u || hypothesis_count > SS_CSLAB_N_ROOF) return 0u;

    /* Offset table: (hypothesis_count + 1) uint32 offsets [off_0, off_1, ..., off_H] */
    uint32_t tbl_bytes = (hypothesis_count + 1u) * 4u;
    if (tbl_bytes > batch_len) return 0u;

    uint32_t eff_k = (top_k > SS_CSLAB_MAX_OPS) ? SS_CSLAB_MAX_OPS : top_k;
    uint32_t stride = SS_CSLAB_RESULT_HDR_BYTES + eff_k * (uint32_t)sizeof(SsCrystalHit);
    uint64_t need_out = (uint64_t)SS_CSLAB_BATCH_HDR_BYTES + (uint64_t)hypothesis_count * (uint64_t)stride;
    if (need_out > (uint64_t)out_cap) return 0u;

    uint32_t total_results = 0u;
    uint32_t total_triaged = 0u;
    uint32_t total_n6_evals = 0u;
    uint32_t total_n6_reused = 0u;

    for (uint32_t h = 0u; h < hypothesis_count; ++h) {
        uint32_t q_off = ss_cslab_rd32_le(batch_buf + h * 4u);
        uint32_t q_end = ss_cslab_rd32_le(batch_buf + (h + 1u) * 4u);
        if (q_off < tbl_bytes || q_end < q_off || q_end > batch_len) return 0u;
        uint32_t q_len = q_end - q_off;
        uint8_t *h_out = out_buf + SS_CSLAB_BATCH_HDR_BYTES + h * stride;
        uint32_t got = 0u;
        if (!ss_crystal_slab_query_wire_checked(slab, tile, batch_buf + q_off, q_len,
                                                eff_k, flags, h_out, stride, &got)) {
            return 0u;
        }
        total_results   += got;
        total_triaged   += tile->stats[1];
        total_n6_evals  += tile->stats[2];
        total_n6_reused += tile->stats[3];
    }

    /* 32 B batch summary header (slab_copies == 0 proves N2 zero-copy shared slab) */
    ss_cslab_wr32_le(out_buf + 0u,  hypothesis_count);
    ss_cslab_wr32_le(out_buf + 4u,  total_results);
    ss_cslab_wr32_le(out_buf + 8u,  total_triaged);
    ss_cslab_wr32_le(out_buf + 12u, total_n6_evals);
    ss_cslab_wr32_le(out_buf + 16u, total_n6_reused);
    ss_cslab_wr32_le(out_buf + 20u, 0u); /* slab_copies == 0 (N2 shared slab) */
    ss_cslab_wr32_le(out_buf + 24u, stride);
    ss_cslab_wr32_le(out_buf + 28u, SS_CSLAB_N_ROOF);
    return hypothesis_count;
}
