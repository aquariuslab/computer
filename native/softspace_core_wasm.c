/* softspace_core_wasm.c — freestanding wasm32-simd128 / C11 pure-softspace core
 *
 * Zero imports, zero libc, zero malloc. Operates exclusively on static linear-memory
 * slabs with compile-time _Static_assert L1d/slab bounds.
 *
 * Byte-exact parity with:
 *   - native/softspace_universal_substrate.c (Incremental Seal, Overlay Vault, IMP-5, N5, N3a)
 *   - native/softspace_highwayman_tunnel.c   (Highwayman Quartet, T-N2 Sparse XOR Tunnel)
 *   - engine/src/softspaceIncrementalSeal.ts & engine/src/highwayman.ts
 */

#include "../include/softspace_core_wasm.h"
#include "../include/softspace_ct.h"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

/* ============================================================================
 * 1. Freestanding Memory & Bit Primitives (No libc, No UB, Strict Alignment)
 * ============================================================================ */

static void ss_zero(void *dst, size_t n) {
    uint8_t *p = (uint8_t *)dst;
    for (size_t i = 0; i < n; ++i) p[i] = 0u;
}

static void ss_copy(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    for (size_t i = 0; i < n; ++i) d[i] = s[i];
}

static void ss_move(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    if (d == s || n == 0u) return;
    if (d < s) {
        for (size_t i = 0; i < n; ++i) d[i] = s[i];
    } else {
        for (size_t i = n; i > 0u; --i) d[i - 1u] = s[i - 1u];
    }
}

static int ss_mem_eq_plain(const uint8_t *a, const uint8_t *b, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        if (a[i] != b[i]) return 0;
    }
    return 1;
}

static inline uint32_t ss_ror32(uint32_t x, unsigned r) {
    unsigned s = r & 31u;
    return (s == 0u) ? x : ((x >> s) | (x << (32u - s)));
}

static inline uint64_t ss_rol64(uint64_t x, unsigned r) {
    unsigned s = r & 63u;
    return (s == 0u) ? x : ((x << s) | (x >> (64u - s)));
}

static inline uint16_t ss_rd16_le(const uint8_t *p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8));
}

static inline uint32_t ss_rd32_le(const uint8_t *p) {
    return ((uint32_t)p[0])       | ((uint32_t)p[1] << 8)  |
           ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static inline uint64_t ss_rd64_le(const uint8_t *p) {
    return ((uint64_t)p[0])       | ((uint64_t)p[1] << 8)  |
           ((uint64_t)p[2] << 16) | ((uint64_t)p[3] << 24) |
           ((uint64_t)p[4] << 32) | ((uint64_t)p[5] << 40) |
           ((uint64_t)p[6] << 48) | ((uint64_t)p[7] << 56);
}

static inline void ss_wr16_le(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xffu);
    p[1] = (uint8_t)((v >> 8) & 0xffu);
}

static inline void ss_wr32_le(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xffu);         p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu); p[3] = (uint8_t)((v >> 24) & 0xffu);
}

static inline void ss_wr64_le(uint8_t *p, uint64_t v) {
    p[0] = (uint8_t)(v & 0xffu);         p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu); p[3] = (uint8_t)((v >> 24) & 0xffu);
    p[4] = (uint8_t)((v >> 32) & 0xffu); p[5] = (uint8_t)((v >> 40) & 0xffu);
    p[6] = (uint8_t)((v >> 48) & 0xffu); p[7] = (uint8_t)((v >> 56) & 0xffu);
}

static inline uint32_t ss_ct_eq32(uint32_t a, uint32_t b) {
    volatile uint32_t d1 = a ^ b;
    volatile uint32_t d2 = (~a) ^ (~b);
    uint32_t x = d1 | d2;
    return (((x | (0u - x)) >> 31) ^ 1u);
}

/* ============================================================================
 * 2. Core Data Types & Static Linear-Memory Slabs (Zero Malloc)
 * ============================================================================ */

typedef struct {
    _Alignas(16) uint32_t w[4];
} SsCoreCarrier16;

typedef struct {
    uint64_t lo;
    uint64_t hi;
} SsCoreDigest128;

typedef struct {
    uint32_t start;
    uint32_t len;
} SsCoreFreeInterval;

typedef struct {
    uint32_t offset;
    uint32_t length;
    uint32_t val_len;
    uint16_t id_len;
    uint8_t  kind;
    uint8_t  reserved;
} SsCoreOverlaySlot;

typedef struct {
    uint32_t nbytes;
    uint32_t count;
    uint32_t domain;
    uint32_t epoch;
    uint32_t carrier_key;
    uint32_t active;
    uint64_t k[4];
    SsCoreDigest128 sum;
    SsCoreCarrier16 header[4];
    /* Last sparse commit patch metadata for toggle undo/redo */
    SsCoreCarrier16 patch_before[4];
    SsCoreCarrier16 patch_after[4];
    SsCoreDigest128 patch_delta;
    uint32_t patch_from_epoch;
    uint32_t patch_to_epoch;
    uint32_t patch_nbytes;
    uint32_t patch_domain;
    uint32_t patch_count;
    uint32_t patch_valid;
} SsCoreSealState;

typedef struct {
    SsCoreFreeInterval intervals[SS_CORE_FREELIST_MAX_INT]; /* 4,096 B */
    uint32_t count;
    uint32_t total_slots;
    uint32_t allocated_slots;
    uint32_t initialized;
} SsCoreFreeListState;

typedef struct {
    uint32_t capacity;
    uint32_t used;
    uint32_t live;
    uint32_t total;
    uint32_t slot_count;
    uint32_t active;
} SsCoreOverlayMeta;

typedef struct {
    uint64_t parent_epoch;
    uint32_t count;
    uint32_t active;
} SsCoreN5Meta;

/* Hot L1d-resident control & scratch envelope (MUST stay <= 16 KiB). */
typedef struct {
    SsCoreSealState     seal;                 /* ~240 B */
    SsCoreFreeListState freelist;             /* 4,112 B */
    SsCoreOverlayMeta   overlay;              /* 24 B */
    SsCoreN5Meta        n5;                   /* 16 B */
    _Alignas(16) uint8_t frame[SS_CORE_FRAME_CAP]; /* 1,024 B */
    _Alignas(16) uint8_t key[SS_CORE_KEY_CAP];     /* 64 B */
    uint8_t             merkle_lv[16][32];    /* 512 B */
} SsCoreL1dScratch;

_Static_assert(sizeof(SsCoreCarrier16) == 16u, "SsCoreCarrier16 must be 16 B");
_Static_assert(sizeof(SsCoreFreeInterval) == 8u, "SsCoreFreeInterval must be 8 B");
_Static_assert(sizeof(SsCoreOverlaySlot) == 16u, "SsCoreOverlaySlot must be 16 B");
_Static_assert(sizeof(SsCoreL1dScratch) <= 16384u, "Hot L1d scratch must fit in <= 16 KiB L1d");
_Static_assert((size_t)SS_CORE_SLAB_MAX_CARRIERS * 7u >= (size_t)SS_CORE_IO_CAP,
               "Carrier slab must accommodate full 1 MiB I/O payload");

/* Static linear-memory BSS slabs (zero bytes added to .wasm binary size). */
static SsCoreL1dScratch g_l1d;
static _Alignas(16) uint8_t         g_io_buf[SS_CORE_IO_CAP];
static _Alignas(16) uint8_t         g_aux_buf[SS_CORE_AUX_CAP];
static _Alignas(16) SsCoreCarrier16 g_carrier_slab[SS_CORE_SLAB_MAX_CARRIERS];
static _Alignas(16) uint32_t        g_patch_buf[SS_CORE_PATCH_MAX_ENTRIES * 5u];
static _Alignas(16) uint32_t        g_n5_indices[SS_CORE_PATCH_MAX_ENTRIES];
static _Alignas(16) SsCoreCarrier16 g_n5_deltas[SS_CORE_PATCH_MAX_ENTRIES];
static SsCoreOverlaySlot            g_overlay_slots[SS_CORE_OVERLAY_MAX_SLOTS];

/* Linear-memory pointer & capacity exports */
uint8_t  *ss_core_io_ptr(void)     { return g_io_buf; }
uint32_t  ss_core_io_cap(void)     { return SS_CORE_IO_CAP; }
uint8_t  *ss_core_aux_ptr(void)    { return g_aux_buf; }
uint32_t  ss_core_aux_cap(void)    { return SS_CORE_AUX_CAP; }
uint32_t *ss_core_slab_ptr(void)   { return &g_carrier_slab[0].w[0]; }
uint32_t  ss_core_slab_cap(void)   { return SS_CORE_SLAB_MAX_CARRIERS; }
uint32_t *ss_core_header_ptr(void) { return &g_l1d.seal.header[0].w[0]; }
uint8_t  *ss_core_key_ptr(void)    { return g_l1d.key; }
uint32_t *ss_core_patch_ptr(void)  { return g_patch_buf; }
uint32_t  ss_core_patch_cap(void)  { return SS_CORE_PATCH_MAX_ENTRIES; }
uint8_t  *ss_core_frame_ptr(void)  { return g_l1d.frame; }

/* ============================================================================
 * 3. Pass-H Carrier & SIMD128 Carrier XOR Primitives
 * ============================================================================ */

enum {
    SS_PREFIX   = 0x3f000000u,
    SS_MANTISSA = 0x007fffffu
};

static inline uint32_t ss_arx_mac32_carrier(uint32_t m0, uint32_t m1, uint32_t m2,
                                            uint32_t idx, uint32_t key) {
    uint32_t a = m0 ^ (key + 0x9e3779b9u);
    uint32_t b = m1 ^ (idx * 2654435761u + 0x85ebca6bu);
    uint32_t c = m2 ^ ((key ^ idx) * 2246822519u + 0xc2b2ae35u);
    a += b; c = ss_ror32(c ^ a, 13u);
    b += c; a = ss_ror32(a ^ b, 7u);
    c += a; b = ss_ror32(b ^ c, 17u);
    a += b; c = ss_ror32(c ^ a, 11u);
    return (a ^ b ^ c) * 0x27d4eb2fu;
}

static inline SsCoreCarrier16 ss_pack_carrier(uint64_t bits56, uint32_t trit,
                                              uint32_t idx, uint32_t key) {
    uint32_t lo = (uint32_t)bits56 ^ (idx * 2654435761u + 0x9e3779b9u);
    uint32_t hi = ((uint32_t)(bits56 >> 32) ^ (idx * 2246822519u + 0x85ebca6bu)) & 0xffffffu;
    uint32_t parity = (lo ^ hi ^ (trit * 0x5a5u)) & 0x7ffu;
    uint32_t a = lo & SS_MANTISSA;
    uint32_t b = (lo >> 23) | ((hi & 0x3fffu) << 9);
    uint32_t c = (hi >> 14) | ((trit & 3u) << 10) | (parity << 12);
    SsCoreCarrier16 p;
    p.w[0] = SS_PREFIX | a;
    p.w[1] = SS_PREFIX | b;
    p.w[2] = SS_PREFIX | c;
    p.w[3] = ss_arx_mac32_carrier(a, b, c, idx, key);
    return p;
}

static inline uint64_t ss_extract_carrier(SsCoreCarrier16 p, uint32_t idx) {
    uint32_t a = p.w[0] & SS_MANTISSA;
    uint32_t b = p.w[1] & SS_MANTISSA;
    uint32_t c = p.w[2] & SS_MANTISSA;
    uint32_t lo = (a | (b << 23)) ^ (idx * 2654435761u + 0x9e3779b9u);
    uint32_t hi = ((b >> 9) | ((c & 1023u) << 14)) ^ (idx * 2246822519u + 0x85ebca6bu);
    return (uint64_t)lo | ((uint64_t)(hi & 0xffffffu) << 32);
}

static inline uint32_t ss_valid_carrier(SsCoreCarrier16 p, uint32_t trit,
                                        uint32_t idx, uint32_t key) {
    uint32_t a = p.w[0] & SS_MANTISSA;
    uint32_t b = p.w[1] & SS_MANTISSA;
    uint32_t c = p.w[2] & SS_MANTISSA;
    uint32_t lo = a | (b << 23);
    uint32_t hi = (b >> 9) | ((c & 1023u) << 14);
    uint32_t diff = ((p.w[0] & ~(uint32_t)SS_MANTISSA) ^ (uint32_t)SS_PREFIX)
                  | ((p.w[1] & ~(uint32_t)SS_MANTISSA) ^ (uint32_t)SS_PREFIX)
                  | ((p.w[2] & ~(uint32_t)SS_MANTISSA) ^ (uint32_t)SS_PREFIX)
                  | (((c >> 10) & 3u) ^ trit)
                  | ((c >> 12) ^ ((lo ^ hi ^ (trit * 0x5a5u)) & 2047u))
                  | (p.w[3] ^ ss_arx_mac32_carrier(a, b, c, idx, key));
    return ss_ct_eq32(diff, 0u);
}

static inline SsCoreCarrier16 ss_xor_carrier(SsCoreCarrier16 a, SsCoreCarrier16 b) {
    SsCoreCarrier16 out;
#if defined(__wasm_simd128__)
    v128_t va = wasm_v128_load(a.w);
    v128_t vb = wasm_v128_load(b.w);
    wasm_v128_store(out.w, wasm_v128_xor(va, vb));
#else
    out.w[0] = a.w[0] ^ b.w[0];
    out.w[1] = a.w[1] ^ b.w[1];
    out.w[2] = a.w[2] ^ b.w[2];
    out.w[3] = a.w[3] ^ b.w[3];
#endif
    return out;
}

static inline uint32_t ss_group_count(uint32_t n) {
    return n / 7u + (n % 7u != 0u ? 1u : 0u);
}

static inline uint64_t ss_load_payload7(const uint8_t *p, uint32_t n) {
    if (n == 7u) {
        return ((uint64_t)p[0])       | ((uint64_t)p[1] << 8)  |
               ((uint64_t)p[2] << 16) | ((uint64_t)p[3] << 24) |
               ((uint64_t)p[4] << 32) | ((uint64_t)p[5] << 40) |
               ((uint64_t)p[6] << 48);
    }
    uint64_t x = 0u;
    for (uint32_t i = 0; i < n; ++i) x |= (uint64_t)p[i] << (i * 8u);
    return x;
}

static inline void ss_store_payload7(uint8_t *p, uint32_t n, uint64_t x) {
    if (n == 7u) {
        p[0] = (uint8_t)(x & 0xffu);         p[1] = (uint8_t)((x >> 8) & 0xffu);
        p[2] = (uint8_t)((x >> 16) & 0xffu); p[3] = (uint8_t)((x >> 24) & 0xffu);
        p[4] = (uint8_t)((x >> 32) & 0xffu); p[5] = (uint8_t)((x >> 40) & 0xffu);
        p[6] = (uint8_t)((x >> 48) & 0xffu);
        return;
    }
    for (uint32_t i = 0; i < n; ++i) p[i] = (uint8_t)((x >> (i * 8u)) & 0xffu);
}

/* ============================================================================
 * 4. SipHash-2-4 (64-bit & 128-bit), SHA-256, Merkle16 & IMP-3 ARX Mix
 * ============================================================================ */

#define SS_SIPROUND(v0, v1, v2, v3) do {                    \
    (v0) += (v1); (v1) = ss_rol64((v1), 13u); (v1) ^= (v0); \
    (v0) = ss_rol64((v0), 32u);                             \
    (v2) += (v3); (v3) = ss_rol64((v3), 16u); (v3) ^= (v2); \
    (v0) += (v3); (v3) = ss_rol64((v3), 21u); (v3) ^= (v0); \
    (v2) += (v1); (v1) = ss_rol64((v1), 17u); (v1) ^= (v2); \
    (v2) = ss_rol64((v2), 32u);                             \
} while (0)

static inline uint64_t ss_siphash24_3w(uint64_t k0, uint64_t k1,
                                       uint64_t w0, uint64_t w1, uint64_t w2) {
    uint64_t v0 = k0 ^ UINT64_C(0x736f6d6570736575);
    uint64_t v1 = k1 ^ UINT64_C(0x646f72616e646f6d);
    uint64_t v2 = k0 ^ UINT64_C(0x6c7967656e657261);
    uint64_t v3 = k1 ^ UINT64_C(0x7465646279746573);
    v3 ^= w0; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w0;
    v3 ^= w1; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w1;
    v3 ^= w2; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w2;
    uint64_t b = UINT64_C(24) << 56;
    v3 ^= b;  SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= b;
    v2 ^= 0xffu;
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    return v0 ^ v1 ^ v2 ^ v3;
}

static inline uint64_t ss_siphash24_4w(uint64_t k0, uint64_t k1,
                                       uint64_t w0, uint64_t w1,
                                       uint64_t w2, uint64_t w3) {
    uint64_t v0 = k0 ^ UINT64_C(0x736f6d6570736575);
    uint64_t v1 = k1 ^ UINT64_C(0x646f72616e646f6d);
    uint64_t v2 = k0 ^ UINT64_C(0x6c7967656e657261);
    uint64_t v3 = k1 ^ UINT64_C(0x7465646279746573);
    v3 ^= w0; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w0;
    v3 ^= w1; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w1;
    v3 ^= w2; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w2;
    v3 ^= w3; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w3;
    uint64_t b = UINT64_C(32) << 56;
    v3 ^= b;  SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= b;
    v2 ^= 0xffu;
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    return v0 ^ v1 ^ v2 ^ v3;
}

static inline SsCoreDigest128 ss_seal_term(const uint64_t k[4], uint64_t idx, SsCoreCarrier16 p) {
    uint64_t v0 = k[0] ^ UINT64_C(0x736f6d6570736575);
    uint64_t v1 = k[1] ^ UINT64_C(0x646f72616e646f6d) ^ 0xeeu;
    uint64_t v2 = k[0] ^ UINT64_C(0x6c7967656e657261);
    uint64_t v3 = k[1] ^ UINT64_C(0x7465646279746573);
    uint64_t w1 = (uint64_t)p.w[0] | ((uint64_t)p.w[1] << 32);
    uint64_t w2 = (uint64_t)p.w[2] | ((uint64_t)p.w[3] << 32);
    uint64_t b  = UINT64_C(24) << 56;
    v3 ^= idx; SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= idx;
    v3 ^= w1;  SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w1;
    v3 ^= w2;  SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= w2;
    v3 ^= b;   SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3); v0 ^= b;
    v2 ^= 0xeeu;
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    SsCoreDigest128 t;
    t.lo = v0 ^ v1 ^ v2 ^ v3;
    v1 ^= 0xddu;
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    t.hi = v0 ^ v1 ^ v2 ^ v3;
    return t;
}

static void ss_siphash24_128_raw(const uint8_t key[16], const uint8_t *msg,
                                 size_t len, uint8_t out16[16]) {
    uint64_t k0 = ss_rd64_le(key);
    uint64_t k1 = ss_rd64_le(key + 8);
    uint64_t v0 = UINT64_C(0x736f6d6570736575) ^ k0;
    uint64_t v1 = UINT64_C(0x646f72616e646f6d) ^ k1 ^ 0xeeu;
    uint64_t v2 = UINT64_C(0x6c7967656e657261) ^ k0;
    uint64_t v3 = UINT64_C(0x7465646279746573) ^ k1;
    size_t blocks = len >> 3;
    for (size_t i = 0; i < blocks; ++i) {
        uint64_t m = ss_rd64_le(msg + (i << 3));
        v3 ^= m;
        SS_SIPROUND(v0, v1, v2, v3);
        SS_SIPROUND(v0, v1, v2, v3);
        v0 ^= m;
    }
    uint64_t b = ((uint64_t)(len & 0xffu)) << 56;
    const uint8_t *tail = msg + (blocks << 3);
    switch (len & 7u) {
        case 7: b |= (uint64_t)tail[6] << 48; /* fall through */
        case 6: b |= (uint64_t)tail[5] << 40; /* fall through */
        case 5: b |= (uint64_t)tail[4] << 32; /* fall through */
        case 4: b |= (uint64_t)tail[3] << 24; /* fall through */
        case 3: b |= (uint64_t)tail[2] << 16; /* fall through */
        case 2: b |= (uint64_t)tail[1] << 8;  /* fall through */
        case 1: b |= (uint64_t)tail[0];       /* fall through */
        default: break;
    }
    v3 ^= b;
    SS_SIPROUND(v0, v1, v2, v3);
    SS_SIPROUND(v0, v1, v2, v3);
    v0 ^= b;
    v2 ^= 0xeeu;
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    uint64_t h0 = v0 ^ v1 ^ v2 ^ v3;
    v1 ^= 0xddu;
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    SS_SIPROUND(v0, v1, v2, v3); SS_SIPROUND(v0, v1, v2, v3);
    uint64_t h1 = v0 ^ v1 ^ v2 ^ v3;
    ss_wr64_le(out16, h0);
    ss_wr64_le(out16 + 8, h1);
}

static const uint32_t SS_SHA256_K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

static void ss_sha256_transform(uint32_t st[8], const uint8_t blk[64]) {
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
        w[i] = ((uint32_t)blk[4 * i] << 24) | ((uint32_t)blk[4 * i + 1] << 16) |
               ((uint32_t)blk[4 * i + 2] << 8) | (uint32_t)blk[4 * i + 3];
    }
    for (int i = 16; i < 64; ++i) {
        uint32_t s0 = ss_ror32(w[i - 15], 7u) ^ ss_ror32(w[i - 15], 18u) ^ (w[i - 15] >> 3);
        uint32_t s1 = ss_ror32(w[i - 2], 17u) ^ ss_ror32(w[i - 2], 19u) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = st[0], b = st[1], c = st[2], d = st[3];
    uint32_t e = st[4], f = st[5], g = st[6], h = st[7];
    for (int i = 0; i < 64; ++i) {
        uint32_t S1 = ss_ror32(e, 6u) ^ ss_ror32(e, 11u) ^ ss_ror32(e, 25u);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t t1 = h + S1 + ch + SS_SHA256_K[i] + w[i];
        uint32_t S0 = ss_ror32(a, 2u) ^ ss_ror32(a, 13u) ^ ss_ror32(a, 22u);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = S0 + maj;
        h = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + t2;
    }
    st[0] += a; st[1] += b; st[2] += c; st[3] += d;
    st[4] += e; st[5] += f; st[6] += g; st[7] += h;
}

static void ss_sha256_raw(const uint8_t *data, size_t len, uint8_t out32[32]) {
    uint32_t st[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
    };
    size_t off = 0u;
    while (off + 64u <= len) {
        ss_sha256_transform(st, data + off);
        off += 64u;
    }
    uint8_t blk[64];
    ss_zero(blk, sizeof(blk));
    size_t rem = len - off;
    if (rem > 0u) ss_copy(blk, data + off, rem);
    blk[rem] = 0x80u;
    if (rem >= 56u) {
        ss_sha256_transform(st, blk);
        ss_zero(blk, sizeof(blk));
    }
    uint64_t bitlen = (uint64_t)len * 8ull;
    for (int i = 0; i < 8; ++i) {
        blk[63 - i] = (uint8_t)((bitlen >> (8 * i)) & 0xffu);
    }
    ss_sha256_transform(st, blk);
    for (int i = 0; i < 8; ++i) {
        out32[4 * i + 0] = (uint8_t)((st[i] >> 24) & 0xffu);
        out32[4 * i + 1] = (uint8_t)((st[i] >> 16) & 0xffu);
        out32[4 * i + 2] = (uint8_t)((st[i] >> 8) & 0xffu);
        out32[4 * i + 3] = (uint8_t)(st[i] & 0xffu);
    }
}

static void ss_merkle16_raw(const uint8_t *payload, size_t len, uint8_t out32[32]) {
    size_t chunk = (len + 15u) / 16u;
    for (int i = 0; i < 16; ++i) {
        size_t off = (size_t)i * chunk;
        size_t take = (off < len) ? ((off + chunk <= len) ? chunk : (len - off)) : 0u;
        ss_sha256_raw(take ? (payload + off) : (const uint8_t *)"", take, g_l1d.merkle_lv[i]);
    }
    for (int n = 16; n > 1; n /= 2) {
        for (int i = 0; i < n / 2; ++i) {
            uint8_t p64[64];
            ss_copy(p64, g_l1d.merkle_lv[2 * i], 32u);
            ss_copy(p64 + 32, g_l1d.merkle_lv[2 * i + 1], 32u);
            ss_sha256_raw(p64, 64u, g_l1d.merkle_lv[i]);
        }
    }
    ss_copy(out32, g_l1d.merkle_lv[0], 32u);
}

static void ss_merkle_fold16_roots(const uint8_t *shard_roots_flat, uint8_t out32[32]) {
    ss_copy(g_l1d.merkle_lv, shard_roots_flat, 16u * 32u);
    for (int n = 16; n > 1; n /= 2) {
        for (int i = 0; i < n / 2; ++i) {
            uint8_t p64[64];
            ss_copy(p64, g_l1d.merkle_lv[2 * i], 32u);
            ss_copy(p64 + 32, g_l1d.merkle_lv[2 * i + 1], 32u);
            ss_sha256_raw(p64, 64u, g_l1d.merkle_lv[i]);
        }
    }
    ss_copy(out32, g_l1d.merkle_lv[0], 32u);
}

static inline uint64_t ss_hwm_arx_mix64(uint64_t x, uint64_t k) {
    x ^= k;
    x *= UINT64_C(0xbf58476d1ce4e5b9);
    x ^= x >> 30;
    x *= UINT64_C(0x94d049bb133111eb);
    x ^= x >> 31;
    return x;
}

static inline uint32_t ss_hwm_arx_mac32(uint64_t k0, uint64_t k1, uint64_t pay56, uint32_t tag8) {
    uint64_t x = ss_hwm_arx_mix64((pay56 & UINT64_C(0x00ffffffffffffff)) ^
                                  ((uint64_t)(tag8 & 0xffu) << 56), k0);
    x = ss_hwm_arx_mix64(x ^ ss_rol64(k1, 17u), k1 ^ UINT64_C(0x9e3779b97f4a7c15));
    return (uint32_t)(x ^ (x >> 32));
}

/* ============================================================================
 * 5. Incremental Seal (Static Linear-Memory Parity of ss_seal_*)
 * ============================================================================ */

static void ss_seal_derive_keys(SsCoreSealState *st, uint32_t domain, const uint8_t key[16]) {
    uint64_t k0 = ss_rd64_le(key);
    uint64_t k1 = ss_rd64_le(key + 8);
    st->k[0] = ss_siphash24_3w(k0, k1, UINT64_C(0x4c414e4530), (uint64_t)domain, 0u);
    st->k[1] = ss_siphash24_3w(k0, k1, UINT64_C(0x4c414e4531), (uint64_t)domain, 0u);
    st->k[2] = ss_siphash24_3w(k0, k1, UINT64_C(0x4c414e4532), (uint64_t)domain, 0u);
    st->k[3] = ss_siphash24_3w(k0, k1, UINT64_C(0x4c414e4533), (uint64_t)domain, 0u);
    st->carrier_key = (uint32_t)ss_siphash24_3w(k0, k1, UINT64_C(0x43415252), (uint64_t)domain, 0u);
    k0 = 0u;
    k1 = 0u;
}

static void ss_seal_make_header(const SsCoreSealState *st, uint32_t epoch,
                                SsCoreDigest128 sum, SsCoreCarrier16 h[4]) {
    uint64_t meta = (uint64_t)st->domain | ((uint64_t)epoch << 32);
    uint64_t t0 = ss_siphash24_4w(st->k[0] ^ UINT64_C(0x4845414445523031), st->k[3],
                                  sum.lo, sum.hi, (uint64_t)st->nbytes, meta);
    uint64_t t1 = ss_siphash24_4w(st->k[2] ^ UINT64_C(0x4845414445523032), st->k[1],
                                  sum.lo, sum.hi, (uint64_t)st->nbytes, meta);
    uint32_t hkey = st->carrier_key ^ 0x5345414cu;
    const uint64_t m56 = (UINT64_C(1) << 56) - 1u;
    h[0] = ss_pack_carrier((uint64_t)st->nbytes | ((uint64_t)(st->domain & 0xffffffu) << 32), 2u, 0u, hkey);
    h[1] = ss_pack_carrier((uint64_t)(st->domain >> 24) | ((uint64_t)epoch << 8) | ((t0 & 65535u) << 40), 2u, 1u, hkey);
    h[2] = ss_pack_carrier(((t0 >> 16) | (t1 << 48)) & m56, 2u, 2u, hkey);
    h[3] = ss_pack_carrier(t1 >> 8, 2u, 3u, hkey);
}

static uint32_t ss_seal_header_ok(const SsCoreSealState *st, uint32_t epoch) {
    SsCoreCarrier16 expected[4];
    ss_seal_make_header(st, epoch, st->sum, expected);
    uint32_t ok = (uint32_t)ss_ct_memeq_impl(st->header, expected, sizeof(expected));
    uint32_t recheck = (uint32_t)ss_ct_memeq_impl(expected, st->header, sizeof(expected));
    ss_secure_zero_impl(expected, sizeof(expected));
    return ok & recheck;
}

static void ss_seal_publish_digests(const SsCoreSealState *st) {
    ss_wr64_le(g_l1d.key + 32, st->sum.lo);
    ss_wr64_le(g_l1d.key + 40, st->sum.hi);
}

static uint32_t ss_seal_init_from_buf(const uint8_t *src, uint32_t nbytes,
                                      uint32_t domain, uint32_t epoch) {
    if (nbytes == 0u || nbytes > SS_CORE_IO_CAP) return 0u;
    uint32_t count = ss_group_count(nbytes);
    if (count > SS_CORE_SLAB_MAX_CARRIERS) return 0u;

    SsCoreSealState *st = &g_l1d.seal;
    ss_zero(st, sizeof(*st));
    ss_seal_derive_keys(st, domain, g_l1d.key);
    st->nbytes = nbytes;
    st->count = count;
    st->domain = domain;
    st->epoch = epoch;

    uint64_t lo = 0u, hi = 0u;
    const uint32_t ckey = st->carrier_key;
    const uint64_t *kk = st->k;
    uint32_t full = nbytes / 7u;
    for (uint32_t i = 0; i < count; ++i) {
        uint32_t glen = (i < full) ? 7u : (nbytes - 7u * i);
        SsCoreCarrier16 p = ss_pack_carrier(ss_load_payload7(src + 7u * i, glen), 0u, i, ckey);
        g_carrier_slab[i] = p;
        SsCoreDigest128 t = ss_seal_term(kk, (uint64_t)i, p);
        lo += t.lo;
        hi += t.hi;
    }
    st->sum.lo = lo;
    st->sum.hi = hi;
    ss_seal_make_header(st, epoch, st->sum, st->header);
    st->active = 1u;
    ss_seal_publish_digests(st);
    return 1u;
}

uint32_t ss_core_seal_init(uint32_t nbytes, uint32_t domain, uint32_t epoch) {
    return ss_seal_init_from_buf(g_io_buf, nbytes, domain, epoch);
}

uint32_t ss_core_seal_restore(uint32_t nbytes, uint32_t domain, uint32_t epoch) {
    if (nbytes == 0u || nbytes > SS_CORE_IO_CAP) return 0u;
    uint32_t count = ss_group_count(nbytes);
    if (count > SS_CORE_SLAB_MAX_CARRIERS) return 0u;

    SsCoreSealState *st = &g_l1d.seal;
    SsCoreCarrier16 saved_hdr[4];
    ss_copy(saved_hdr, st->header, sizeof(saved_hdr));
    ss_zero(st, sizeof(*st));
    ss_copy(st->header, saved_hdr, sizeof(saved_hdr));
    ss_seal_derive_keys(st, domain, g_l1d.key);
    st->nbytes = nbytes;
    st->count = count;
    st->domain = domain;
    st->epoch = epoch;

    uint64_t lo = 0u, hi = 0u;
    uint32_t invalid = 0u;
    const uint32_t ckey = st->carrier_key;
    const uint64_t *kk = st->k;
    for (uint32_t i = 0; i < count; ++i) {
        SsCoreCarrier16 p = g_carrier_slab[i];
        invalid |= ss_valid_carrier(p, 0u, i, ckey) ^ 1u;
        SsCoreDigest128 t = ss_seal_term(kk, (uint64_t)i, p);
        lo += t.lo;
        hi += t.hi;
    }
    st->sum.lo = lo;
    st->sum.hi = hi;
    if (invalid || !ss_seal_header_ok(st, epoch)) {
        ss_secure_zero_impl(st, sizeof(*st));
        return 0u;
    }
    st->active = 1u;
    ss_seal_publish_digests(st);
    return 1u;
}

uint32_t ss_core_seal_verify(uint32_t expected_epoch) {
    SsCoreSealState *st = &g_l1d.seal;
    if (!st->active || st->epoch != expected_epoch) return 0u;
    uint64_t lo = 0u, hi = 0u;
    uint32_t invalid = 0u;
    const uint32_t count = st->count;
    const uint32_t ckey = st->carrier_key;
    const uint64_t *kk = st->k;
    for (uint32_t i = 0; i < count; ++i) {
        SsCoreCarrier16 p = g_carrier_slab[i];
        invalid |= ss_valid_carrier(p, 0u, i, ckey) ^ 1u;
        SsCoreDigest128 t = ss_seal_term(kk, (uint64_t)i, p);
        lo += t.lo;
        hi += t.hi;
    }
    uint64_t diff = (lo ^ st->sum.lo) | (hi ^ st->sum.hi);
    uint32_t sum_ok = (uint32_t)(((diff | (0u - diff)) >> 63) ^ 1u);
    return (invalid ^ 1u) & sum_ok & ss_seal_header_ok(st, expected_epoch);
}

uint32_t ss_core_seal_read(uint32_t expected_epoch) {
    SsCoreSealState *st = &g_l1d.seal;
    if (!st->active || st->epoch != expected_epoch) return 0u;
    uint64_t lo = 0u, hi = 0u;
    uint32_t invalid = 0u;
    const uint32_t count = st->count;
    const uint32_t nbytes = st->nbytes;
    const uint32_t full = nbytes / 7u;
    const uint32_t ckey = st->carrier_key;
    const uint64_t *kk = st->k;
    for (uint32_t i = 0; i < count; ++i) {
        SsCoreCarrier16 p = g_carrier_slab[i];
        invalid |= ss_valid_carrier(p, 0u, i, ckey) ^ 1u;
        SsCoreDigest128 t = ss_seal_term(kk, (uint64_t)i, p);
        lo += t.lo;
        hi += t.hi;
        uint32_t glen = (i < full) ? 7u : (nbytes - 7u * i);
        ss_store_payload7(g_aux_buf + 7u * i, glen, ss_extract_carrier(p, i));
    }
    uint64_t diff = (lo ^ st->sum.lo) | (hi ^ st->sum.hi);
    uint32_t sum_ok = (uint32_t)(((diff | (0u - diff)) >> 63) ^ 1u);
    if (!((invalid ^ 1u) & sum_ok & ss_seal_header_ok(st, expected_epoch))) {
        ss_secure_zero_impl(g_aux_buf, nbytes);
        return 0u;
    }
    return nbytes;
}

uint32_t ss_core_seal_read_range(uint32_t expected_epoch, uint32_t offset, uint32_t len) {
    SsCoreSealState *st = &g_l1d.seal;
    if (!st->active || st->epoch != expected_epoch || len == 0u ||
        offset >= st->nbytes || len > st->nbytes - offset || len > SS_CORE_AUX_CAP) {
        return 0u;
    }
    if (!ss_seal_header_ok(st, expected_epoch)) return 0u;
    uint32_t first = offset / 7u;
    uint32_t last = (offset + len - 1u) / 7u;
    uint32_t invalid = 0u;
    for (uint32_t i = first; i <= last; ++i) {
        SsCoreCarrier16 p = g_carrier_slab[i];
        invalid |= ss_valid_carrier(p, 0u, i, st->carrier_key) ^ 1u;
        uint8_t group[7];
        ss_store_payload7(group, 7u, ss_extract_carrier(p, i));
        uint32_t base = 7u * i;
        uint32_t from = offset > base ? offset - base : 0u;
        uint32_t to = (offset + len) < (base + 7u) ? (offset + len) - base : 7u;
        ss_copy(g_aux_buf + (base + from - offset), group + from, to - from);
    }
    if (invalid) {
        ss_secure_zero_impl(g_aux_buf, len);
        return 0u;
    }
    return 1u;
}

static uint32_t ss_seal_commit_range_buf(uint32_t from_epoch, uint32_t to_epoch,
                                         uint32_t offset, const uint8_t *src, uint32_t len) {
    SsCoreSealState *st = &g_l1d.seal;
    if (!st->active || st->epoch != from_epoch || len == 0u ||
        offset >= st->nbytes || len > st->nbytes - offset) {
        return 0u;
    }
    if (!ss_seal_header_ok(st, from_epoch)) return 0u;

    uint32_t first = offset / 7u;
    uint32_t last = (offset + len - 1u) / 7u;
    /* Fail-closed: authenticate every touched carrier before any mutation. */
    uint32_t invalid = 0u;
    for (uint32_t i = first; i <= last; ++i) {
        invalid |= ss_valid_carrier(g_carrier_slab[i], 0u, i, st->carrier_key) ^ 1u;
    }
    if (invalid) return 0u;

    SsCoreDigest128 delta = { 0u, 0u };
    uint32_t used = 0u;
    uint32_t patch_overflow = 0u;
    for (uint32_t i = first; i <= last; ++i) {
        uint64_t before = ss_extract_carrier(g_carrier_slab[i], i);
        uint8_t group[7];
        ss_store_payload7(group, 7u, before);
        uint32_t base = 7u * i;
        uint32_t from = offset > base ? offset - base : 0u;
        uint32_t to = (offset + len) < (base + 7u) ? (offset + len) - base : 7u;
        ss_copy(group + from, src + (base + from - offset), to - from);
        uint64_t bits = ss_load_payload7(group, 7u);
        if (bits == before) continue;

        SsCoreCarrier16 old_c = g_carrier_slab[i];
        SsCoreCarrier16 new_c = ss_pack_carrier(bits, 0u, i, st->carrier_key);
        SsCoreDigest128 a = ss_seal_term(st->k, (uint64_t)i, old_c);
        SsCoreDigest128 b = ss_seal_term(st->k, (uint64_t)i, new_c);
        delta.lo += b.lo - a.lo;
        delta.hi += b.hi - a.hi;
        if (used < SS_CORE_PATCH_MAX_ENTRIES) {
            SsCoreCarrier16 x = ss_xor_carrier(old_c, new_c);
            uint32_t *pe = &g_patch_buf[used * 5u];
            pe[0] = i;
            pe[1] = x.w[0];
            pe[2] = x.w[1];
            pe[3] = x.w[2];
            pe[4] = x.w[3];
        } else {
            patch_overflow = 1u;
        }
        g_carrier_slab[i] = new_c;
        ++used;
    }

    ss_copy(st->patch_before, st->header, sizeof(st->header));
    st->patch_from_epoch = st->epoch;
    st->sum.lo += delta.lo;
    st->sum.hi += delta.hi;
    st->epoch = to_epoch;
    ss_seal_make_header(st, to_epoch, st->sum, st->header);
    ss_copy(st->patch_after, st->header, sizeof(st->header));
    st->patch_to_epoch = to_epoch;
    st->patch_nbytes = st->nbytes;
    st->patch_domain = st->domain;
    st->patch_delta = delta;
    st->patch_count = used;
    st->patch_valid = patch_overflow ? 0u : 1u;

    ss_seal_publish_digests(st);
    ss_wr64_le(g_l1d.key + 48, delta.lo);
    ss_wr64_le(g_l1d.key + 56, delta.hi);
    return 1u;
}

uint32_t ss_core_seal_commit_range(uint32_t from_epoch, uint32_t to_epoch,
                                   uint32_t offset, uint32_t len) {
    if (len > SS_CORE_IO_CAP) return 0u;
    return ss_seal_commit_range_buf(from_epoch, to_epoch, offset, g_io_buf, len);
}

uint32_t ss_core_seal_patch_count(void) { return g_l1d.seal.patch_count; }
uint32_t ss_core_seal_epoch(void)       { return g_l1d.seal.epoch; }
uint32_t ss_core_seal_nbytes(void)      { return g_l1d.seal.nbytes; }
uint32_t ss_core_seal_count(void)       { return g_l1d.seal.count; }

uint32_t ss_core_seal_patch_toggle(void) {
    SsCoreSealState *st = &g_l1d.seal;
    if (!st->active || !st->patch_valid) return 0u;
    if (st->nbytes != st->patch_nbytes || st->domain != st->patch_domain) return 0u;

    const SsCoreCarrier16 *target = 0;
    uint32_t target_epoch = 0u;
    uint32_t forward = 0u;
    if (st->epoch == st->patch_from_epoch &&
        ss_ct_memeq_impl(st->header, st->patch_before, sizeof(st->header))) {
        target = st->patch_after;
        target_epoch = st->patch_to_epoch;
        forward = 1u;
    } else if (st->epoch == st->patch_to_epoch &&
               ss_ct_memeq_impl(st->header, st->patch_after, sizeof(st->header))) {
        target = st->patch_before;
        target_epoch = st->patch_from_epoch;
        forward = 0u;
    } else {
        return 0u;
    }
    if (!ss_seal_header_ok(st, st->epoch)) return 0u;

    SsCoreDigest128 sum = st->sum;
    if (forward) { sum.lo += st->patch_delta.lo; sum.hi += st->patch_delta.hi; }
    else         { sum.lo -= st->patch_delta.lo; sum.hi -= st->patch_delta.hi; }

    SsCoreCarrier16 expected[4];
    ss_seal_make_header(st, target_epoch, sum, expected);
    uint32_t ok = (uint32_t)ss_ct_memeq_impl(expected, target, sizeof(expected));

    SsCoreDigest128 check = { 0u, 0u };
    uint32_t invalid = 0u;
    uint32_t prev_idx = 0u;
    for (uint32_t j = 0; j < st->patch_count; ++j) {
        const uint32_t *pe = &g_patch_buf[j * 5u];
        uint32_t idx = pe[0];
        if (idx >= st->count || (j > 0u && idx <= prev_idx)) { invalid = 1u; continue; }
        prev_idx = idx;
        SsCoreCarrier16 x;
        x.w[0] = pe[1]; x.w[1] = pe[2]; x.w[2] = pe[3]; x.w[3] = pe[4];
        SsCoreCarrier16 old_c = g_carrier_slab[idx];
        SsCoreCarrier16 fresh_c = ss_xor_carrier(old_c, x);
        invalid |= ss_valid_carrier(old_c, 0u, idx, st->carrier_key) ^ 1u;
        invalid |= ss_valid_carrier(fresh_c, 0u, idx, st->carrier_key) ^ 1u;
        SsCoreDigest128 a = ss_seal_term(st->k, (uint64_t)idx, old_c);
        SsCoreDigest128 b = ss_seal_term(st->k, (uint64_t)idx, fresh_c);
        check.lo += b.lo - a.lo;
        check.hi += b.hi - a.hi;
    }
    uint64_t want_lo = forward ? st->patch_delta.lo : (0u - st->patch_delta.lo);
    uint64_t want_hi = forward ? st->patch_delta.hi : (0u - st->patch_delta.hi);
    uint64_t diff = (check.lo ^ want_lo) | (check.hi ^ want_hi);
    ss_secure_zero_impl(expected, sizeof(expected));
    if (invalid || diff != 0u || !ok) return 0u;

    for (uint32_t j = 0; j < st->patch_count; ++j) {
        const uint32_t *pe = &g_patch_buf[j * 5u];
        uint32_t idx = pe[0];
        SsCoreCarrier16 x;
        x.w[0] = pe[1]; x.w[1] = pe[2]; x.w[2] = pe[3]; x.w[3] = pe[4];
        g_carrier_slab[idx] = ss_xor_carrier(g_carrier_slab[idx], x);
    }
    st->sum = sum;
    st->epoch = target_epoch;
    ss_copy(st->header, target, sizeof(st->header));
    ss_seal_publish_digests(st);
    return 1u;
}

/* ============================================================================
 * 6. Sovereign Overlay Vault (Static Linear-Memory 'SOVL' Slab)
 * ============================================================================ */

static void ss_ov_write_header(uint8_t dst[SS_CORE_OVERLAY_HDR_BYTES],
                               uint32_t used, uint32_t live, uint32_t total) {
    ss_zero(dst, SS_CORE_OVERLAY_HDR_BYTES);
    ss_wr32_le(dst + 0, SS_CORE_OVERLAY_MAGIC);
    ss_wr32_le(dst + 4, SS_CORE_OVERLAY_VERSION);
    ss_wr32_le(dst + 8, used);
    ss_wr32_le(dst + 12, live);
    ss_wr32_le(dst + 16, total);
}

static uint32_t ss_ov_find_slot(uint32_t kind, const uint8_t *id, uint32_t id_len, uint32_t *idx_out) {
    uint32_t n = g_l1d.overlay.slot_count;
    for (uint32_t i = 0; i < n; ++i) {
        const SsCoreOverlaySlot *s = &g_overlay_slots[i];
        if ((uint32_t)s->kind == kind && (uint32_t)s->id_len == id_len) {
            if (id_len == 0u || ss_mem_eq_plain(g_io_buf + s->offset + 8u, id, id_len)) {
                if (idx_out) *idx_out = i;
                return 1u;
            }
        }
    }
    return 0u;
}

uint32_t ss_core_overlay_create(uint32_t capacity) {
    if (capacity < (SS_CORE_OVERLAY_HDR_BYTES + 64u) || capacity > SS_CORE_IO_CAP) return 0u;
    ss_zero(g_io_buf, capacity);
    ss_ov_write_header(g_io_buf, SS_CORE_OVERLAY_HDR_BYTES, 0u, 0u);
    if (!ss_seal_init_from_buf(g_io_buf, capacity, SS_CORE_OVERLAY_DOMAIN, 1u)) return 0u;
    g_l1d.overlay.capacity = capacity;
    g_l1d.overlay.used = SS_CORE_OVERLAY_HDR_BYTES;
    g_l1d.overlay.live = 0u;
    g_l1d.overlay.total = 0u;
    g_l1d.overlay.slot_count = 0u;
    g_l1d.overlay.active = 1u;
    return 1u;
}

uint32_t ss_core_overlay_put(uint32_t kind, uint32_t id_len, uint32_t val_len) {
    SsCoreOverlayMeta *ov = &g_l1d.overlay;
    if (!ov->active || kind >= SS_CORE_OVERLAY_KIND_COUNT || id_len > 0xffffu) return 0u;
    if (id_len > SS_CORE_AUX_CAP || val_len > SS_CORE_AUX_CAP - id_len) return 0u;
    uint64_t rec_len64 = 8ull + (uint64_t)id_len + (uint64_t)val_len;
    if (rec_len64 > (uint64_t)(ov->capacity - ov->used)) return 0u;
    uint32_t rec_len = (uint32_t)rec_len64;

    const uint8_t *id_ptr = g_aux_buf;
    const uint8_t *val_ptr = g_aux_buf + id_len;

    uint32_t existing_idx = 0u;
    uint32_t held = ss_ov_find_slot(kind, id_ptr, id_len, &existing_idx);
    if (held) {
        const SsCoreOverlaySlot *s = &g_overlay_slots[existing_idx];
        if (s->val_len == val_len &&
            (val_len == 0u || ss_mem_eq_plain(g_io_buf + s->offset + 8u + s->id_len, val_ptr, val_len))) {
            return 2u; /* unchanged no-op */
        }
    } else if (ov->slot_count >= SS_CORE_OVERLAY_MAX_SLOTS) {
        return 0u;
    }

    /* Stage record directly into free tail of g_io_buf (only committed if seal succeeds). */
    uint32_t rec_off = ov->used;
    uint8_t *dst = g_io_buf + rec_off;
    dst[0] = (uint8_t)SS_CORE_OVERLAY_LIVE;
    dst[1] = (uint8_t)kind;
    ss_wr16_le(dst + 2, (uint16_t)id_len);
    ss_wr32_le(dst + 4, val_len);
    if (id_len > 0u) ss_copy(dst + 8, id_ptr, id_len);
    if (val_len > 0u) ss_copy(dst + 8u + id_len, val_ptr, val_len);

    uint32_t next_used = ov->used + rec_len;
    uint32_t next_live = ov->live + 1u - (held ? 1u : 0u);
    uint32_t next_total = ov->total + 1u;

    if (held) {
        uint32_t roff = g_overlay_slots[existing_idx].offset;
        if (roff >= g_l1d.seal.nbytes) return 0u;
    }
    if (rec_off + rec_len > g_l1d.seal.nbytes || SS_CORE_OVERLAY_HDR_BYTES > g_l1d.seal.nbytes) {
        return 0u;
    }
    if (held) {
        uint8_t retired = (uint8_t)SS_CORE_OVERLAY_RETIRED;
        uint32_t roff = g_overlay_slots[existing_idx].offset;
        if (!ss_seal_commit_range_buf(g_l1d.seal.epoch, g_l1d.seal.epoch + 1u, roff, &retired, 1u)) {
            ss_zero(dst, rec_len);
            return 0u;
        }
        g_io_buf[roff] = retired;
    }
    if (!ss_seal_commit_range_buf(g_l1d.seal.epoch, g_l1d.seal.epoch + 1u, rec_off, dst, rec_len)) {
        return 0u;
    }
    uint8_t hdr[SS_CORE_OVERLAY_HDR_BYTES];
    ss_ov_write_header(hdr, next_used, next_live, next_total);
    if (!ss_seal_commit_range_buf(g_l1d.seal.epoch, g_l1d.seal.epoch + 1u, 0u, hdr, SS_CORE_OVERLAY_HDR_BYTES)) {
        return 0u;
    }
    ss_copy(g_io_buf, hdr, SS_CORE_OVERLAY_HDR_BYTES);

    if (held) {
        if (existing_idx + 1u < ov->slot_count) {
            ss_move(&g_overlay_slots[existing_idx], &g_overlay_slots[existing_idx + 1u],
                    (size_t)(ov->slot_count - existing_idx - 1u) * sizeof(SsCoreOverlaySlot));
        }
        --ov->slot_count;
    }
    SsCoreOverlaySlot slot;
    slot.offset = rec_off;
    slot.length = rec_len;
    slot.val_len = val_len;
    slot.id_len = (uint16_t)id_len;
    slot.kind = (uint8_t)kind;
    slot.reserved = 0u;
    g_overlay_slots[ov->slot_count++] = slot;

    ov->used = next_used;
    ov->live = next_live;
    ov->total = next_total;
    return 1u;
}

uint32_t ss_core_overlay_get(uint32_t kind, uint32_t id_len) {
    SsCoreOverlayMeta *ov = &g_l1d.overlay;
    if (!ov->active || kind >= SS_CORE_OVERLAY_KIND_COUNT || id_len > SS_CORE_AUX_CAP) return 0xffffffffu;
    uint32_t idx = 0u;
    if (!ss_ov_find_slot(kind, g_aux_buf, id_len, &idx)) return 0xffffffffu;
    const SsCoreOverlaySlot *s = &g_overlay_slots[idx];
    if (s->val_len > SS_CORE_AUX_CAP) return 0xffffffffu;
    if (s->val_len > 0u) {
        ss_copy(g_aux_buf, g_io_buf + s->offset + 8u + s->id_len, s->val_len);
    }
    return s->val_len;
}

uint32_t ss_core_overlay_remove(uint32_t kind, uint32_t id_len) {
    SsCoreOverlayMeta *ov = &g_l1d.overlay;
    if (!ov->active || kind >= SS_CORE_OVERLAY_KIND_COUNT || id_len > SS_CORE_AUX_CAP) return 0u;
    uint32_t idx = 0u;
    if (!ss_ov_find_slot(kind, g_aux_buf, id_len, &idx)) return 2u; /* absent */
    uint32_t roff = g_overlay_slots[idx].offset;
    if (roff >= g_l1d.seal.nbytes || SS_CORE_OVERLAY_HDR_BYTES > g_l1d.seal.nbytes) return 0u;
    uint8_t retired = (uint8_t)SS_CORE_OVERLAY_RETIRED;
    if (!ss_seal_commit_range_buf(g_l1d.seal.epoch, g_l1d.seal.epoch + 1u, roff, &retired, 1u)) {
        return 0u;
    }
    uint8_t hdr[SS_CORE_OVERLAY_HDR_BYTES];
    ss_ov_write_header(hdr, ov->used, ov->live - 1u, ov->total);
    if (!ss_seal_commit_range_buf(g_l1d.seal.epoch, g_l1d.seal.epoch + 1u, 0u, hdr, SS_CORE_OVERLAY_HDR_BYTES)) {
        return 0u;
    }
    g_io_buf[roff] = retired;
    ss_copy(g_io_buf, hdr, SS_CORE_OVERLAY_HDR_BYTES);
    if (idx + 1u < ov->slot_count) {
        ss_move(&g_overlay_slots[idx], &g_overlay_slots[idx + 1u],
                (size_t)(ov->slot_count - idx - 1u) * sizeof(SsCoreOverlaySlot));
    }
    --ov->slot_count;
    --ov->live;
    return 1u;
}

uint32_t ss_core_overlay_verify(void) {
    if (!g_l1d.overlay.active) return 0u;
    return ss_core_seal_verify(g_l1d.seal.epoch);
}

/* ============================================================================
 * 7. Canonical Highwayman Quartet (Byte-Exact with softspace_highwayman_tunnel.c)
 * ============================================================================ */

uint32_t ss_core_siphash24_128(uint32_t msg_off, uint32_t msg_len, uint32_t out_off) {
    if (msg_off > SS_CORE_IO_CAP || msg_len > SS_CORE_IO_CAP - msg_off) return 0u;
    if (out_off > SS_CORE_AUX_CAP || 16u > SS_CORE_AUX_CAP - out_off) return 0u;
    ss_siphash24_128_raw(g_l1d.key, g_io_buf + msg_off, (size_t)msg_len, g_aux_buf + out_off);
    return 1u;
}

uint32_t ss_core_siphash24_128_batch(uint32_t count, uint32_t msg_len) {
    if ((uint64_t)count * (uint64_t)msg_len > (uint64_t)SS_CORE_IO_CAP) return 0u;
    if ((uint64_t)count * 16ull > (uint64_t)SS_CORE_AUX_CAP) return 0u;
    for (uint32_t i = 0; i < count; ++i) {
        ss_siphash24_128_raw(g_l1d.key,
                             g_io_buf + (size_t)i * (size_t)msg_len,
                             (size_t)msg_len,
                             g_aux_buf + (size_t)i * 16u);
    }
    return count;
}

uint32_t ss_core_sha256(uint32_t msg_off, uint32_t msg_len, uint32_t out_off) {
    if (msg_off > SS_CORE_IO_CAP || msg_len > SS_CORE_IO_CAP - msg_off) return 0u;
    if (out_off > SS_CORE_AUX_CAP || 32u > SS_CORE_AUX_CAP - out_off) return 0u;
    ss_sha256_raw(g_io_buf + msg_off, (size_t)msg_len, g_aux_buf + out_off);
    return 1u;
}

uint32_t ss_core_merkle16_sha256(uint32_t msg_off, uint32_t msg_len, uint32_t out_off) {
    if (msg_off > SS_CORE_IO_CAP || msg_len > SS_CORE_IO_CAP - msg_off) return 0u;
    if (out_off > SS_CORE_AUX_CAP || 32u > SS_CORE_AUX_CAP - out_off) return 0u;
    ss_merkle16_raw(g_io_buf + msg_off, (size_t)msg_len, g_aux_buf + out_off);
    return 1u;
}

uint32_t ss_core_dk_chain_advance(uint32_t in_off, uint32_t out_off) {
    if (in_off > SS_CORE_IO_CAP || 32u > SS_CORE_IO_CAP - in_off) return 0u;
    if (out_off > SS_CORE_AUX_CAP || 32u > SS_CORE_AUX_CAP - out_off) return 0u;
    uint8_t dom[36];
    dom[0] = (uint8_t)'D'; dom[1] = (uint8_t)'K';
    dom[2] = (uint8_t)'C'; dom[3] = (uint8_t)'H';
    ss_copy(dom + 4, g_io_buf + in_off, 32u);
    ss_sha256_raw(dom, sizeof(dom), g_aux_buf + out_off);
    return 1u;
}

/* Frame 1: 20 B SsDaatSep20 */
static void ss_daat20_seal_buf(uint8_t buf[20], uint64_t k0, uint64_t k1) {
    ss_wr16_le(buf + 0, (uint16_t)SS_CORE_MAGIC_DAAT);
    uint64_t w0 = ss_rd64_le(buf + 0);
    uint64_t w1 = ss_rd64_le(buf + 8);
    uint64_t mix = ss_hwm_arx_mix64(w0 ^ k0, w1 ^ k1);
    uint32_t mac32 = (uint32_t)(mix ^ (mix >> 32));
    ss_wr32_le(buf + 16, mac32);
}

static uint32_t ss_daat20_verify_buf(const uint8_t buf[20], uint64_t k0, uint64_t k1) {
    if (ss_rd16_le(buf + 0) != (uint16_t)SS_CORE_MAGIC_DAAT) return 0u;
    uint8_t tmp[20];
    ss_copy(tmp, buf, 20u);
    ss_daat20_seal_buf(tmp, k0, k1);
    return (uint32_t)ss_ct_memeq_impl(tmp + 16, buf + 16, 4u);
}

uint32_t ss_core_daat20_seal(void) {
    uint64_t k0 = ss_rd64_le(g_l1d.key + 16);
    uint64_t k1 = ss_rd64_le(g_l1d.key + 24);
    ss_daat20_seal_buf(g_l1d.frame, k0, k1);
    return 1u;
}

uint32_t ss_core_daat20_verify(void) {
    uint64_t k0 = ss_rd64_le(g_l1d.key + 16);
    uint64_t k1 = ss_rd64_le(g_l1d.key + 24);
    return ss_daat20_verify_buf(g_l1d.frame, k0, k1);
}

/* Frame 2: 88 B SsHwm1Sl2_88 (SL(2, Z/65521Z), t < 0 rewind) */
static inline uint32_t ss_sl2_det_mod_p(uint32_t a, uint32_t b, uint32_t c, uint32_t d) {
    const uint32_t P = SS_CORE_SL2_PRIME;
    uint32_t ad = (a * d) % P;
    uint32_t bc = (b * c) % P;
    return (ad + P - bc) % P;
}

static void ss_hwm1_sl2_sign_buf(uint8_t buf[88], const uint8_t sip_key[16],
                                 uint64_t k0, uint64_t k1) {
    ss_wr32_le(buf + 0, SS_CORE_MAGIC_HWM1);
    uint32_t se_u32 = ss_rd32_le(buf + 4);
    uint16_t q = ss_rd16_le(buf + 8);
    uint16_t p = ss_rd16_le(buf + 10);
    uint64_t policy_u64 = ss_rd64_le(buf + 24);
    uint64_t pay = (policy_u64 ^ ((uint64_t)q << 16) ^ (uint64_t)p) & UINT64_C(0x00ffffffffffffff);
    uint32_t mac32 = ss_hwm_arx_mac32(k0, k1, pay, se_u32 & 0xffu);
    ss_wr32_le(buf + 20, mac32);
    ss_siphash24_128_raw(sip_key, buf, 72u, buf + 72);
}

static uint32_t ss_hwm1_sl2_step_buf(uint8_t buf[88], uint32_t forward,
                                     const uint8_t sip_key[16], uint64_t k0, uint64_t k1) {
    const uint64_t P = (uint64_t)SS_CORE_SL2_PRIME;
    uint64_t q = (uint64_t)ss_rd16_le(buf + 8) % P;
    uint64_t p = (uint64_t)ss_rd16_le(buf + 10) % P;
    uint64_t a = (uint64_t)ss_rd16_le(buf + 12) % P;
    uint64_t b = (uint64_t)ss_rd16_le(buf + 14) % P;
    uint64_t c = (uint64_t)ss_rd16_le(buf + 16) % P;
    uint64_t d = (uint64_t)ss_rd16_le(buf + 18) % P;
    if (ss_sl2_det_mod_p((uint32_t)a, (uint32_t)b, (uint32_t)c, (uint32_t)d) != 1u) return 0u;
    uint32_t se_u32 = ss_rd32_le(buf + 4);
    if (forward) {
        ss_wr16_le(buf + 8,  (uint16_t)((a * q + b * p) % P));
        ss_wr16_le(buf + 10, (uint16_t)((c * q + d * p) % P));
        se_u32 += 1u;
    } else {
        ss_wr16_le(buf + 8,  (uint16_t)((d * q + (P - b) * p) % P));
        ss_wr16_le(buf + 10, (uint16_t)(((P - c) * q + a * p) % P));
        se_u32 -= 1u;
    }
    ss_wr32_le(buf + 4, se_u32);
    ss_hwm1_sl2_sign_buf(buf, sip_key, k0, k1);
    return 1u;
}

static uint32_t ss_hwm1_sl2_verify_buf(const uint8_t buf[88], const uint8_t sip_key[16],
                                       uint64_t k0, uint64_t k1) {
    if (ss_rd32_le(buf + 0) != SS_CORE_MAGIC_HWM1) return 0u;
    uint16_t q = ss_rd16_le(buf + 8);
    uint16_t p = ss_rd16_le(buf + 10);
    uint16_t a = ss_rd16_le(buf + 12);
    uint16_t b = ss_rd16_le(buf + 14);
    uint16_t c = ss_rd16_le(buf + 16);
    uint16_t d = ss_rd16_le(buf + 18);
    if (q >= SS_CORE_SL2_PRIME || p >= SS_CORE_SL2_PRIME ||
        a >= SS_CORE_SL2_PRIME || b >= SS_CORE_SL2_PRIME ||
        c >= SS_CORE_SL2_PRIME || d >= SS_CORE_SL2_PRIME) {
        return 0u;
    }
    if (ss_sl2_det_mod_p(a, b, c, d) != 1u) return 0u;
    uint32_t se_u32 = ss_rd32_le(buf + 4);
    uint64_t policy_u64 = ss_rd64_le(buf + 24);
    uint64_t pay = (policy_u64 ^ ((uint64_t)q << 16) ^ (uint64_t)p) & UINT64_C(0x00ffffffffffffff);
    uint32_t exp_mac = ss_hwm_arx_mac32(k0, k1, pay, se_u32 & 0xffu);
    uint8_t exp_mac_b[4];
    ss_wr32_le(exp_mac_b, exp_mac);
    if (!ss_ct_memeq_impl(exp_mac_b, buf + 20, 4u)) return 0u;
    uint8_t exp16[16];
    ss_siphash24_128_raw(sip_key, buf, 72u, exp16);
    return (uint32_t)ss_ct_memeq_impl(exp16, buf + 72, 16u);
}

uint32_t ss_core_hwm1_sl2_seal(void) {
    const uint32_t P = SS_CORE_SL2_PRIME;
    uint32_t q = (uint32_t)ss_rd16_le(g_l1d.frame + 8) % P;
    uint32_t p = (uint32_t)ss_rd16_le(g_l1d.frame + 10) % P;
    uint32_t a = (uint32_t)ss_rd16_le(g_l1d.frame + 12) % P;
    uint32_t b = (uint32_t)ss_rd16_le(g_l1d.frame + 14) % P;
    uint32_t c = (uint32_t)ss_rd16_le(g_l1d.frame + 16) % P;
    uint32_t d = (uint32_t)ss_rd16_le(g_l1d.frame + 18) % P;
    if (ss_sl2_det_mod_p(a, b, c, d) != 1u) return 0u;
    ss_wr16_le(g_l1d.frame + 8,  (uint16_t)q);
    ss_wr16_le(g_l1d.frame + 10, (uint16_t)p);
    ss_wr16_le(g_l1d.frame + 12, (uint16_t)a);
    ss_wr16_le(g_l1d.frame + 14, (uint16_t)b);
    ss_wr16_le(g_l1d.frame + 16, (uint16_t)c);
    ss_wr16_le(g_l1d.frame + 18, (uint16_t)d);
    uint64_t k0 = ss_rd64_le(g_l1d.key + 16);
    uint64_t k1 = ss_rd64_le(g_l1d.key + 24);
    ss_hwm1_sl2_sign_buf(g_l1d.frame, g_l1d.key, k0, k1);
    return 1u;
}

uint32_t ss_core_hwm1_sl2_step(uint32_t forward) {
    uint64_t k0 = ss_rd64_le(g_l1d.key + 16);
    uint64_t k1 = ss_rd64_le(g_l1d.key + 24);
    return ss_hwm1_sl2_step_buf(g_l1d.frame, forward, g_l1d.key, k0, k1);
}

uint32_t ss_core_hwm1_sl2_verify(void) {
    uint64_t k0 = ss_rd64_le(g_l1d.key + 16);
    uint64_t k1 = ss_rd64_le(g_l1d.key + 24);
    return ss_hwm1_sl2_verify_buf(g_l1d.frame, g_l1d.key, k0, k1);
}

/* Frame 3: 160 B SsHwm1Oracle160 */
uint32_t ss_core_oracle160_seal(uint32_t payload_off, uint32_t payload_len) {
    if (payload_off > SS_CORE_IO_CAP || payload_len > SS_CORE_IO_CAP - payload_off) return 0u;
    ss_wr32_le(g_l1d.frame + 0, SS_CORE_MAGIC_HWMO);
    ss_merkle16_raw(g_io_buf + payload_off, (size_t)payload_len, g_l1d.frame + 112);
    ss_siphash24_128_raw(g_l1d.key, g_l1d.frame, 144u, g_l1d.frame + 144);
    return 1u;
}

uint32_t ss_core_oracle160_verify(uint32_t payload_off, uint32_t payload_len) {
    if (payload_off > SS_CORE_IO_CAP || payload_len > SS_CORE_IO_CAP - payload_off) return 0u;
    if (ss_rd32_le(g_l1d.frame + 0) != SS_CORE_MAGIC_HWMO) return 0u;
    uint8_t m32[32];
    ss_merkle16_raw(g_io_buf + payload_off, (size_t)payload_len, m32);
    if (!ss_ct_memeq_impl(m32, g_l1d.frame + 112, 32u)) return 0u;
    uint8_t exp16[16];
    ss_siphash24_128_raw(g_l1d.key, g_l1d.frame, 144u, exp16);
    return (uint32_t)ss_ct_memeq_impl(exp16, g_l1d.frame + 144, 16u);
}

/* Frame 4: 728 B SsSsz2_728 */
uint32_t ss_core_ssz2_finalize(void) {
    ss_wr32_le(g_l1d.frame + 0, SS_CORE_MAGIC_SSZ2);
    ss_wr32_le(g_l1d.frame + 4, 16u);
    ss_merkle_fold16_roots(g_l1d.frame + 40, g_l1d.frame + 552);
    ss_siphash24_128_raw(g_l1d.key, g_l1d.frame, SS_CORE_SSZ2_728_BYTES - 16u,
                         g_l1d.frame + (SS_CORE_SSZ2_728_BYTES - 16u));
    return 1u;
}

uint32_t ss_core_ssz2_verify(void) {
    if (ss_rd32_le(g_l1d.frame + 0) != SS_CORE_MAGIC_SSZ2) return 0u;
    if (ss_rd32_le(g_l1d.frame + 4) != 16u) return 0u;
    uint8_t g32[32];
    ss_merkle_fold16_roots(g_l1d.frame + 40, g32);
    if (!ss_ct_memeq_impl(g32, g_l1d.frame + 552, 32u)) return 0u;
    uint8_t exp16[16];
    ss_siphash24_128_raw(g_l1d.key, g_l1d.frame, SS_CORE_SSZ2_728_BYTES - 16u, exp16);
    return (uint32_t)ss_ct_memeq_impl(exp16, g_l1d.frame + (SS_CORE_SSZ2_728_BYTES - 16u), 16u);
}

/* ============================================================================
 * 8. softerspace cavities: IMP-5 FreeList, N5 XorFrame, T-N2 Tunnel, N3a Trits
 * ============================================================================ */

/* IMP-5 Coalescing Interval Free-List */
uint32_t ss_core_freelist_init(uint32_t total_slots) {
    if (total_slots == 0u || total_slots == 0xffffffffu) return 0u;
    SsCoreFreeListState *fl = &g_l1d.freelist;
    fl->count = 1u;
    fl->intervals[0].start = 0u;
    fl->intervals[0].len = total_slots;
    fl->total_slots = total_slots;
    fl->allocated_slots = 0u;
    fl->initialized = 1u;
    return 1u;
}

uint32_t ss_core_freelist_alloc(uint32_t count) {
    SsCoreFreeListState *fl = &g_l1d.freelist;
    if (!fl->initialized || count == 0u) return 0xffffffffu;
    for (uint32_t i = 0; i < fl->count; ++i) {
        if (fl->intervals[i].len >= count) {
            uint32_t s = fl->intervals[i].start;
            fl->intervals[i].start += count;
            fl->intervals[i].len -= count;
            if (fl->intervals[i].len == 0u) {
                if (i + 1u < fl->count) {
                    ss_move(&fl->intervals[i], &fl->intervals[i + 1u],
                            (size_t)(fl->count - i - 1u) * sizeof(SsCoreFreeInterval));
                }
                --fl->count;
            }
            fl->allocated_slots += count;
            return s;
        }
    }
    return 0xffffffffu;
}

uint32_t ss_core_freelist_free(uint32_t start, uint32_t count) {
    SsCoreFreeListState *fl = &g_l1d.freelist;
    if (!fl->initialized || count == 0u) return 0u;
    if (start > fl->total_slots || count > fl->total_slots - start) return 0u;
    if (count > fl->allocated_slots) return 0u;

    uint32_t pos = 0u;
    while (pos < fl->count && fl->intervals[pos].start < start) ++pos;
    /* Fail-closed overlap / double-free check */
    if (pos > 0u && fl->intervals[pos - 1u].start + fl->intervals[pos - 1u].len > start) return 0u;
    if (pos < fl->count && start + count > fl->intervals[pos].start) return 0u;

    uint32_t merge_left  = (pos > 0u && fl->intervals[pos - 1u].start + fl->intervals[pos - 1u].len == start) ? 1u : 0u;
    uint32_t merge_right = (pos < fl->count && start + count == fl->intervals[pos].start) ? 1u : 0u;
    if (merge_left && merge_right) {
        fl->intervals[pos - 1u].len += count + fl->intervals[pos].len;
        if (pos + 1u < fl->count) {
            ss_move(&fl->intervals[pos], &fl->intervals[pos + 1u],
                    (size_t)(fl->count - pos - 1u) * sizeof(SsCoreFreeInterval));
        }
        --fl->count;
    } else if (merge_left) {
        fl->intervals[pos - 1u].len += count;
    } else if (merge_right) {
        fl->intervals[pos].start = start;
        fl->intervals[pos].len += count;
    } else {
        if (fl->count >= SS_CORE_FREELIST_MAX_INT) return 0u;
        if (pos < fl->count) {
            ss_move(&fl->intervals[pos + 1u], &fl->intervals[pos],
                    (size_t)(fl->count - pos) * sizeof(SsCoreFreeInterval));
        }
        fl->intervals[pos].start = start;
        fl->intervals[pos].len = count;
        ++fl->count;
    }
    fl->allocated_slots -= count;
    return 1u;
}

uint32_t ss_core_freelist_fragments(void) { return g_l1d.freelist.initialized ? g_l1d.freelist.count : 0u; }
uint32_t ss_core_freelist_allocated(void) { return g_l1d.freelist.initialized ? g_l1d.freelist.allocated_slots : 0u; }

/* Fixed-Slab N5 SsXorFrame */
uint32_t ss_core_n5_init(uint32_t parent_epoch_lo, uint32_t parent_epoch_hi) {
    g_l1d.n5.parent_epoch = (uint64_t)parent_epoch_lo | ((uint64_t)parent_epoch_hi << 32);
    g_l1d.n5.count = 0u;
    g_l1d.n5.active = 1u;
    return 1u;
}

uint32_t ss_core_n5_apply(uint32_t idx, uint32_t w0, uint32_t w1, uint32_t w2, uint32_t w3) {
    if (!g_l1d.n5.active || idx >= SS_CORE_SLAB_MAX_CARRIERS) return 0u;
    if (g_l1d.n5.count >= SS_CORE_PATCH_MAX_ENTRIES) return 0u;
    SsCoreCarrier16 val;
    val.w[0] = w0; val.w[1] = w1; val.w[2] = w2; val.w[3] = w3;
    SsCoreCarrier16 d = ss_xor_carrier(g_carrier_slab[idx], val);
    g_n5_indices[g_l1d.n5.count] = idx;
    g_n5_deltas[g_l1d.n5.count] = d;
    ++g_l1d.n5.count;
    g_carrier_slab[idx] = ss_xor_carrier(g_carrier_slab[idx], d);
    return 1u;
}

uint32_t ss_core_n5_unfold(void) {
    if (!g_l1d.n5.active) return 0u;
    uint32_t n = g_l1d.n5.count;
    for (uint32_t i = n; i > 0u; --i) {
        uint32_t idx = g_n5_indices[i - 1u];
        g_carrier_slab[idx] = ss_xor_carrier(g_carrier_slab[idx], g_n5_deltas[i - 1u]);
    }
    g_l1d.n5.count = 0u;
    return n;
}

uint32_t ss_core_n5_count(void) { return g_l1d.n5.active ? g_l1d.n5.count : 0u; }

/* T-N2 Sparse XOR Delta Tunnel (32 B hdr + delta*24 B + 20 B Da'at-20 + 88 B HWM1-SL2) */
uint32_t ss_core_tunnel_n2_pack(uint32_t total_particles,
                                uint32_t base_epoch_lo, uint32_t base_epoch_hi,
                                uint32_t shard_id) {
    const uint32_t overhead = 32u + SS_CORE_DAAT20_BYTES + SS_CORE_HWM1_SL2_BYTES; /* 140 B */
    if (total_particles > SS_CORE_SLAB_MAX_CARRIERS) return 0u;
    if ((uint64_t)total_particles * 16ull > (uint64_t)SS_CORE_IO_CAP) return 0u;

    uint32_t max_entries = (SS_CORE_AUX_CAP - overhead) / 24u;
    uint32_t delta_count = 0u;
    uint64_t base_epoch = (uint64_t)base_epoch_lo | ((uint64_t)base_epoch_hi << 32);
    uint64_t k0 = ss_rd64_le(g_l1d.key + 16);
    uint64_t k1 = ss_rd64_le(g_l1d.key + 24);

    for (uint32_t i = 0; i < total_particles; ++i) {
        const uint8_t *base_p = (const uint8_t *)&g_carrier_slab[i];
        const uint8_t *cur_p  = g_io_buf + (size_t)i * 16u;
#if defined(__wasm_simd128__)
        v128_t vb = wasm_v128_load(base_p);
        v128_t vc = wasm_v128_load(cur_p);
        v128_t vd = wasm_v128_xor(vb, vc);
        if (!wasm_v128_any_true(vd)) continue;
        if (delta_count >= max_entries) return 0u;
        uint8_t *ep = g_aux_buf + 32u + (size_t)delta_count * 24u;
        ss_wr32_le(ep + 0, i);
        ss_wr32_le(ep + 4, 0u);
        wasm_v128_store(ep + 8, vd);
        ++delta_count;
#else
        uint64_t dlo = ss_rd64_le(base_p) ^ ss_rd64_le(cur_p);
        uint64_t dhi = ss_rd64_le(base_p + 8) ^ ss_rd64_le(cur_p + 8);
        if ((dlo | dhi) == 0u) continue;
        if (delta_count >= max_entries) return 0u;
        uint8_t *ep = g_aux_buf + 32u + (size_t)delta_count * 24u;
        ss_wr32_le(ep + 0, i);
        ss_wr32_le(ep + 4, 0u);
        ss_wr64_le(ep + 8, dlo);
        ss_wr64_le(ep + 16, dhi);
        ++delta_count;
#endif
    }

    /* 32 B SsTunnelN2Header */
    ss_wr32_le(g_aux_buf + 0,  SS_CORE_MAGIC_TUNNEL_N2);
    ss_wr32_le(g_aux_buf + 4,  0u);
    ss_wr64_le(g_aux_buf + 8,  base_epoch);
    ss_wr32_le(g_aux_buf + 16, total_particles);
    ss_wr32_le(g_aux_buf + 20, delta_count);
    ss_wr32_le(g_aux_buf + 24, shard_id);
    ss_wr32_le(g_aux_buf + 28, 0u);

    uint32_t body_len = 32u + delta_count * 24u;

    /* 20 B SsDaatSep20 */
    uint8_t *daat = g_aux_buf + body_len;
    ss_zero(daat, SS_CORE_DAAT20_BYTES);
    ss_wr16_le(daat + 0, (uint16_t)SS_CORE_MAGIC_DAAT);
    daat[2] = 2u; /* T-N2 */
    daat[3] = 1u;
    ss_wr32_le(daat + 4,  shard_id);
    ss_wr32_le(daat + 8,  base_epoch_lo);
    ss_wr32_le(daat + 12, delta_count);
    ss_daat20_seal_buf(daat, k0, k1);

    /* Bind full header + entries + daat into g_l1d.frame[0..88) state_root and step SL(2) */
    ss_sha256_raw(g_aux_buf, (size_t)(body_len + SS_CORE_DAAT20_BYTES), g_l1d.frame + 40);
    if (!ss_hwm1_sl2_step_buf(g_l1d.frame, 1u, g_l1d.key, k0, k1)) return 0u;
    ss_copy(g_aux_buf + body_len + SS_CORE_DAAT20_BYTES, g_l1d.frame, SS_CORE_HWM1_SL2_BYTES);

    return body_len + SS_CORE_DAAT20_BYTES + SS_CORE_HWM1_SL2_BYTES;
}

uint32_t ss_core_tunnel_n2_apply(uint32_t pkt_len, uint32_t total_particles) {
    const uint32_t overhead = 32u + SS_CORE_DAAT20_BYTES + SS_CORE_HWM1_SL2_BYTES;
    if (pkt_len < overhead || pkt_len > SS_CORE_AUX_CAP) return 0u;
    if (total_particles > SS_CORE_SLAB_MAX_CARRIERS) return 0u;

    if (ss_rd32_le(g_aux_buf + 0) != SS_CORE_MAGIC_TUNNEL_N2) return 0u;
    if (ss_rd32_le(g_aux_buf + 16) != total_particles) return 0u;
    uint32_t delta_count = ss_rd32_le(g_aux_buf + 20);
    uint32_t shard_id    = ss_rd32_le(g_aux_buf + 24);
    uint64_t expected_len = (uint64_t)overhead + (uint64_t)delta_count * 24ull;
    if ((uint64_t)pkt_len != expected_len) return 0u;

    uint32_t body_len = 32u + delta_count * 24u;
    const uint8_t *daat = g_aux_buf + body_len;
    const uint8_t *env  = g_aux_buf + body_len + SS_CORE_DAAT20_BYTES;

    uint64_t k0 = ss_rd64_le(g_l1d.key + 16);
    uint64_t k1 = ss_rd64_le(g_l1d.key + 24);
    if (!ss_daat20_verify_buf(daat, k0, k1)) return 0u;
    if (ss_rd32_le(daat + 4) != shard_id || ss_rd32_le(daat + 12) != delta_count) return 0u;
    if (!ss_hwm1_sl2_verify_buf(env, g_l1d.key, k0, k1)) return 0u;

    uint8_t digest[32];
    ss_sha256_raw(g_aux_buf, (size_t)(body_len + SS_CORE_DAAT20_BYTES), digest);
    if (!ss_ct_memeq_impl(digest, env + 40, 32u)) return 0u;

    /* Fail-closed: validate all indices and reserved fields before mutating slab. */
    const uint8_t *ent_ptr = g_aux_buf + 32u;
    for (uint32_t i = 0; i < delta_count; ++i) {
        const uint8_t *ep = ent_ptr + (size_t)i * 24u;
        uint32_t idx = ss_rd32_le(ep + 0);
        uint32_t res = ss_rd32_le(ep + 4);
        if (idx >= total_particles || res != 0u) return 0u;
    }

    for (uint32_t i = 0; i < delta_count; ++i) {
        const uint8_t *ep = ent_ptr + (size_t)i * 24u;
        uint32_t idx = ss_rd32_le(ep + 0);
        uint8_t *sp = (uint8_t *)&g_carrier_slab[idx];
#if defined(__wasm_simd128__)
        v128_t vs = wasm_v128_load(sp);
        v128_t vd = wasm_v128_load(ep + 8);
        wasm_v128_store(sp, wasm_v128_xor(vs, vd));
#else
        uint64_t slo = ss_rd64_le(sp) ^ ss_rd64_le(ep + 8);
        uint64_t shi = ss_rd64_le(sp + 8) ^ ss_rd64_le(ep + 16);
        ss_wr64_le(sp, slo);
        ss_wr64_le(sp + 8, shi);
#endif
    }

    ss_copy(g_l1d.frame, env, SS_CORE_HWM1_SL2_BYTES);
    ss_copy(g_l1d.frame + SS_CORE_HWM1_SL2_BYTES, daat, SS_CORE_DAAT20_BYTES);
    return 1u;
}

/* N3a 0 B Trits Embedded Inside Pass-H Carriers */
uint32_t ss_core_n3a_pack_carrier(uint32_t idx, uint32_t bits_lo, uint32_t bits_hi24,
                                  uint32_t trit, uint32_t key) {
    if (idx >= SS_CORE_SLAB_MAX_CARRIERS || trit > 2u) return 0u;
    uint64_t bits56 = (uint64_t)bits_lo | ((uint64_t)(bits_hi24 & 0xffffffu) << 32);
    g_carrier_slab[idx] = ss_pack_carrier(bits56, trit, idx, key);
    return 1u;
}

uint32_t ss_core_n3a_get_trit(uint32_t idx) {
    if (idx >= SS_CORE_SLAB_MAX_CARRIERS) return 0xffffffffu;
    return (g_carrier_slab[idx].w[2] >> 10) & 3u;
}

uint32_t ss_core_n3a_verify_carrier(uint32_t idx, uint32_t expected_trit, uint32_t key) {
    if (idx >= SS_CORE_SLAB_MAX_CARRIERS || expected_trit > 2u) return 0u;
    return ss_valid_carrier(g_carrier_slab[idx], expected_trit, idx, key);
}

/* ============================================================================
 * 9. L1d/L2 Linear-Memory Crystal Operator Slab (N3a / N6 / N2 Roofline)
 * ============================================================================ */

#define SS_CRYSTAL_SLAB_EMBEDDED 1
#include "softspace_crystal_slab.c"

static _Alignas(64) SsCrystalL1dTile g_crystal_tile;
static _Alignas(64) SsCrystalSlab    g_crystal_slab;

uint32_t ss_core_crystal_slab_init(uint32_t wire_len, uint32_t flags) {
    if (wire_len < 64u || wire_len > SS_CORE_IO_CAP) return 0u;
    return ss_crystal_slab_init_wire(&g_crystal_slab, &g_crystal_tile,
                                     g_io_buf, wire_len, flags);
}

uint32_t ss_core_crystal_slab_verify(uint32_t wire_len) {
    if (wire_len == 0u) {
        return ss_crystal_slab_verify_resident(&g_crystal_slab);
    }
    if (wire_len < 64u || wire_len > SS_CORE_IO_CAP) return 0u;
    return ss_crystal_slab_verify_wire(g_io_buf, wire_len);
}

uint32_t ss_core_crystal_slab_query(uint32_t query_len, uint32_t top_k, uint32_t flags) {
    if (query_len < SS_CSLAB_QUERY_HDR_BYTES || query_len > SS_CORE_IO_CAP) return 0u;
    return ss_crystal_slab_query_wire(&g_crystal_slab, &g_crystal_tile,
                                      g_io_buf, query_len, top_k, flags,
                                      g_aux_buf, SS_CORE_AUX_CAP);
}

uint32_t ss_core_crystal_slab_query_batch(uint32_t batch_len, uint32_t hypothesis_count,
                                          uint32_t top_k, uint32_t flags) {
    if (batch_len == 0u || batch_len > SS_CORE_IO_CAP) return 0u;
    return ss_crystal_slab_query_batch_wire(&g_crystal_slab, &g_crystal_tile,
                                            g_io_buf, batch_len, hypothesis_count,
                                            top_k, flags, g_aux_buf, SS_CORE_AUX_CAP);
}
