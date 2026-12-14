#ifndef SOFTSPACE_CRYSTAL_SLAB_H
#define SOFTSPACE_CRYSTAL_SLAB_H

/*
 * softspace_crystal_slab.h — L1d/L2 Linear-Memory Crystal Operator Slab (C11 / wasm32-simd128)
 *
 * Packs operator catalog signatures, whitened H_32 Hilbert cell coordinates, M15 W(3,2)
 * symplectic carrier weights, Pass-H 16 B Particle16 carriers (with 0 B N3a status trits),
 * inverted token postings, and 1-hop Twinning Plane CSR edges into flat, cache-aligned
 * linear-memory slabs with zero hot-loop malloc and compile-time _Static_assert bounds.
 *
 * Three-stage roofline retrieval:
 *   Stage 1 (N3a): 0 B trit + domain + depth-5 Hilbert-bucket bitmask triage inside L1d
 *   Stage 2 (N6) : canonical Z_2 / conjugate H_32 symmetry quotienting (symmetry_l1 == 0.0)
 *   Stage 3 (N2) : zero-copy shared-slab scoring + 1-hop Twinning Plane propagation
 *                  across single or parallel batch hypotheses below N_roof
 *
 * Compiles freestanding (--target=wasm32 -nostdlib -fno-builtin) and natively
 * (-O3 -std=c11 -Wall -Wextra -Werror -pedantic + Clang ASan/UBSan).
 */

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(SS_CRYSTAL_SLAB_EMBEDDED)
#define SS_CSLAB_API static
#else
#define SS_CSLAB_API
#endif

/* ============================================================================
 * 1. Compile-Time Slab Capacities, Flags & Constants
 * ============================================================================ */

#define SS_CSLAB_MAGIC               0x424c5343u /* "CSLB" LE */
#define SS_CSLAB_VERSION             1u
#define SS_CSLAB_H32_MODES           32u
#define SS_CSLAB_M15_CELLS           15u
#define SS_CSLAB_MAX_OPS             1024u
#define SS_CSLAB_MAX_VOCAB           16384u
#define SS_CSLAB_MAX_POSTINGS        131072u
#define SS_CSLAB_MAX_TWINS           16384u
#define SS_CSLAB_MAX_TOPK_L1D        64u
#define SS_CSLAB_N_ROOF              64u         /* max N2 parallel hypotheses below roofline */
#define SS_CSLAB_MAX_QUERY_GROUPS    64u
#define SS_CSLAB_QUERY_HDR_BYTES     288u
#define SS_CSLAB_RESULT_HDR_BYTES    32u
#define SS_CSLAB_BATCH_HDR_BYTES     32u

/* N3a 0 B status trits embedded in SsCrystalParticle16.w[2] bits [10..11] */
#define SS_CSLAB_TRIT_INELIGIBLE     0u
#define SS_CSLAB_TRIT_SILICON        1u
#define SS_CSLAB_TRIT_EXEC           2u

/* Target language codes */
#define SS_CSLAB_LANG_C11            0u
#define SS_CSLAB_LANG_TS             1u
#define SS_CSLAB_LANG_PY             2u
#define SS_CSLAB_LANG_ANY            (-1)

/* Per-operator bit flags */
#define SS_CSLAB_OP_ELIGIBLE         (1u << 0)
#define SS_CSLAB_OP_EXEC_VERIFIED    (1u << 1)
#define SS_CSLAB_OP_SILICON_VERIFIED (1u << 2)
#define SS_CSLAB_OP_HAS_SYMBOLS      (1u << 3)
#define SS_CSLAB_OP_N6_NEGATED       (1u << 4)
#define SS_CSLAB_OP_M15_DATA_CUBE    (1u << 5)

/* Slab header flags */
#define SS_CSLAB_SFLAG_HAS_HILBERT   (1u << 0)

/* Query flags */
#define SS_CSLAB_QFLAG_COMPUTE_HILBERT (1u << 0)
#define SS_CSLAB_QFLAG_M15_WEIGHTED    (1u << 1)
#define SS_CSLAB_QFLAG_N6_VERIFY       (1u << 2)

/* Hit flags */
#define SS_CSLAB_HIT_VIA_TWIN        (1u << 0)

/* ============================================================================
 * 2. Cache-Aligned Data Structures & Compile-Time _Static_assert Guards
 * ============================================================================ */

/* Pass-H 16 B Particle16 carrier (56-bit payload + 0 B N3a trit + 11-bit parity + ARX MAC32). */
typedef struct {
    _Alignas(16) uint32_t w[4];
} SsCrystalParticle16;

/* 64 B sealed slab header (magic, bounds, N6 orbit stats, 128-bit SipHash-2-4-128 tag). */
typedef struct {
    uint32_t magic;
    uint32_t version;
    uint32_t op_count;
    uint32_t vocab_count;
    uint32_t posting_count;
    uint32_t twin_edge_count;
    uint32_t carrier_key;
    uint32_t flags;
    uint32_t n6_orbit_count;
    uint32_t eligible_count;
    uint32_t total_bytes;
    uint32_t reserved0;
    uint64_t checksum_lo;
    uint64_t checksum_hi;
} SsCrystalSlabHeader;

/* 64 B cache-line operator entry (16 B Particle16 + Bloom + Hilbert + M15 + N6 + CSR refs). */
typedef struct {
    SsCrystalParticle16 carrier;   /*  0..15 (16 B): Pass-H carrier with 0 B N3a trit */
    uint64_t token_bloom;          /* 16..23 ( 8 B): 64-bit exact-token Bloom signature */
    uint32_t hilbert_key;          /* 24..27 ( 4 B): whitened equal-mass 32-bit Hilbert cell */
    uint32_t op_id_hash;           /* 28..31 ( 4 B): FNV-1a 32-bit hash of op.id */
    uint16_t domain_id;            /* 32..33 ( 2 B): dense domain index */
    uint16_t twin_offset;          /* 34..35 ( 2 B): CSR offset in twin_edges[] */
    uint16_t twin_count;           /* 36..37 ( 2 B): number of 1-hop twin neighbors */
    uint16_t token_offset;         /* 38..39 ( 2 B): optional operator token CSR offset */
    uint16_t token_count;          /* 40..41 ( 2 B): operator unique token count */
    uint8_t  lang;                 /* 42     ( 1 B): 0=c11, 1=ts, 2=py */
    uint8_t  flags;                /* 43     ( 1 B): SS_CSLAB_OP_* bitfield */
    uint8_t  m15_cell;             /* 44     ( 1 B): M15 W(3,2) cell [0..14] */
    uint8_t  hilbert_bucket;       /* 45     ( 1 B): depth-5 equal-mass prefix bucket [0..31] */
    uint16_t n6_orbit_id;          /* 46..47 ( 2 B): N6 canonical symmetry representative */
    uint32_t prefix4_bloom_lo;     /* 48..51 ( 4 B): 4-char prefix Bloom lo */
    uint32_t prefix4_bloom_hi;     /* 52..55 ( 4 B): 4-char prefix Bloom hi */
    float    m15_weight;           /* 56..59 ( 4 B): M15 symplectic carrier weight */
    uint32_t spec_orbit_mask;      /* 60..63 ( 4 B): H_32 sign/conjugacy symmetry mask */
} SsOpSlabEntry;

/* 16 B ranked hit record returned from Stage 3 N2 scoring. */
typedef struct {
    double   score;
    uint32_t op_idx;
    uint32_t flags;
} SsCrystalHit;

/* 32 B per-query result header written to output buffer before SsCrystalHit[]. */
typedef struct {
    uint32_t result_count;
    uint32_t eligible_count;
    uint32_t triaged_in;
    uint32_t n6_orbit_evals;
    uint32_t n6_orbit_reused;
    uint32_t computed_q_hilbert;
    double   symmetry_l1;
} SsCrystalQueryResultHeader;

/* Hot L1d-resident query tile (STRICTLY <= 16,384 B = 16 KiB L1d envelope). */
typedef struct {
    double   raw_scores[SS_CSLAB_MAX_OPS];           /* 8,192 B */
    uint8_t  exact_hits[SS_CSLAB_MAX_OPS];           /* 1,024 B */
    uint8_t  prefix_hits[SS_CSLAB_MAX_OPS];          /* 1,024 B */
    uint8_t  alias_hits[SS_CSLAB_MAX_OPS];           /* 1,024 B */
    uint8_t  seen_stamp[SS_CSLAB_MAX_OPS];           /* 1,024 B */
    uint64_t triage_mask[SS_CSLAB_MAX_OPS / 64u];    /*   128 B */
    uint64_t orbit_done_mask[SS_CSLAB_MAX_OPS / 64u];/*   128 B */
    double   query_spec[SS_CSLAB_H32_MODES];         /*   256 B */
    double   h32_scratch[SS_CSLAB_H32_MODES];        /*   256 B */
    double   topk_score[SS_CSLAB_MAX_TOPK_L1D];      /*   512 B */
    uint32_t topk_idx[SS_CSLAB_MAX_TOPK_L1D];        /*   256 B */
    uint8_t  topk_twin[SS_CSLAB_MAX_TOPK_L1D];       /*    64 B */
    float    m15_weights[16];                        /*    64 B */
    uint32_t m15_adj[16];                            /*    64 B */
    uint32_t stats[16];                              /*    64 B */
} SsCrystalL1dTile;

/* L2-resident read-only operator slab (zero malloc, static linear memory). */
typedef struct {
    SsCrystalSlabHeader header;
    uint32_t active;
    uint32_t m15_polar_idx;
    uint32_t m15_data_cube_mask;
    uint32_t m15_edge_count;
    uint32_t n6_orbit_count_live;
    uint64_t eligible_mask[SS_CSLAB_MAX_OPS / 64u];
    uint16_t n6_orbit_rep[SS_CSLAB_MAX_OPS];
    _Alignas(16) SsOpSlabEntry entries[SS_CSLAB_MAX_OPS];
    _Alignas(16) double        spectra[SS_CSLAB_MAX_OPS][SS_CSLAB_H32_MODES];
    _Alignas(16) double        hilbert_center[SS_CSLAB_H32_MODES];
    uint32_t sorted_whitened_keys[SS_CSLAB_MAX_OPS];
    uint32_t vocab_offsets[SS_CSLAB_MAX_VOCAB + 1u];
    uint16_t postings[SS_CSLAB_MAX_POSTINGS];
    uint16_t twin_edges[SS_CSLAB_MAX_TWINS];
} SsCrystalSlab;

_Static_assert(sizeof(SsCrystalParticle16) == 16u, "SsCrystalParticle16 must be 16 B");
_Static_assert(sizeof(SsCrystalSlabHeader) == 64u, "SsCrystalSlabHeader must be 64 B");
_Static_assert(sizeof(SsOpSlabEntry) == 64u, "SsOpSlabEntry must be 64 B cache line");
_Static_assert(sizeof(SsOpSlabEntry) <= 64u, "SsOpSlabEntry must fit in <= 64 B");
_Static_assert(sizeof(SsCrystalHit) == 16u, "SsCrystalHit must be 16 B");
_Static_assert(sizeof(SsCrystalQueryResultHeader) == 32u, "SsCrystalQueryResultHeader must be 32 B");
_Static_assert(sizeof(SsCrystalL1dTile) <= 16384u, "Hot L1d query tile must fit in <= 16,384 B L1d");

/* ============================================================================
 * 3. C11 Slab API (Freestanding, Zero-Malloc, Fail-Closed)
 * ============================================================================ */

/* Pack / validate Pass-H 16 B carrier with 0 B N3a trit (byte-exact with softspace_core_wasm). */
#if !defined(SS_CRYSTAL_SLAB_EMBEDDED)
SS_CSLAB_API SsCrystalParticle16 ss_cslab_pack_carrier(uint64_t bits56, uint32_t trit,
                                                       uint32_t idx, uint32_t key);
#endif
SS_CSLAB_API uint32_t ss_cslab_valid_carrier(SsCrystalParticle16 p, uint32_t trit,
                                             uint32_t idx, uint32_t key);
SS_CSLAB_API uint32_t ss_cslab_get_trit(SsCrystalParticle16 p);

/* Exact whitened H_32 balanced Hilbert key (bit-exact with crystalCore.ts balancedHilbertKey). */
SS_CSLAB_API uint32_t ss_cslab_balanced_hilbert_key(const SsCrystalSlab *slab,
                                                    SsCrystalL1dTile *tile,
                                                    const double q_spec[SS_CSLAB_H32_MODES]);

/* Compute 128-bit SipHash-2-4-128 slab integrity tag over wire[0..48) || wire[64..total_bytes). */
SS_CSLAB_API void ss_cslab_wire_checksum(const uint8_t *wire, uint32_t total_bytes,
                                         uint32_t carrier_key,
                                         uint64_t *out_lo, uint64_t *out_hi);

/* Verify a serialized slab wire image fail-closed without mutating resident slab state. */
SS_CSLAB_API uint32_t ss_crystal_slab_verify_wire(const uint8_t *wire, uint32_t wire_len);

/* Load, fail-closed verify, build N3a triage masks, N6 canonical symmetry orbits & M15 weights. */
SS_CSLAB_API uint32_t ss_crystal_slab_init_wire(SsCrystalSlab *slab, SsCrystalL1dTile *tile,
                                                const uint8_t *wire, uint32_t wire_len,
                                                uint32_t flags);

/* Audit the resident slab fail-closed (header, checksum, N3a carriers, CSR bounds, N6 orbits). */
SS_CSLAB_API uint32_t ss_crystal_slab_verify_resident(const SsCrystalSlab *slab);

/* Exact N6 canonical symmetry quotient residual L1 error (must equal 0.0 bit-for-bit). */
SS_CSLAB_API double ss_crystal_slab_n6_symmetry_l1(const SsCrystalSlab *slab,
                                                   const double q_spec[SS_CSLAB_H32_MODES]);

/* Single-hypothesis 3-stage roofline query (N3a triage -> N6 quotient -> N2 scoring + twins).
 * Writes 32 B SsCrystalQueryResultHeader + up to top_k * 16 B SsCrystalHit to out_buf.
 * Returns number of hits written (0 on error/inactive/negative_control). */
SS_CSLAB_API uint32_t ss_crystal_slab_query_wire(const SsCrystalSlab *slab,
                                                 SsCrystalL1dTile *tile,
                                                 const uint8_t *query_buf,
                                                 uint32_t query_len,
                                                 uint32_t top_k,
                                                 uint32_t flags,
                                                 uint8_t *out_buf,
                                                 uint32_t out_cap);

/* N2 zero-copy shared-slab batch query across hypothesis_count <= SS_CSLAB_N_ROOF hypotheses.
 * Returns hypothesis_count processed (0 on error/inactive/overflow). */
SS_CSLAB_API uint32_t ss_crystal_slab_query_batch_wire(const SsCrystalSlab *slab,
                                                       SsCrystalL1dTile *tile,
                                                       const uint8_t *batch_buf,
                                                       uint32_t batch_len,
                                                       uint32_t hypothesis_count,
                                                       uint32_t top_k,
                                                       uint32_t flags,
                                                       uint8_t *out_buf,
                                                       uint32_t out_cap);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_CRYSTAL_SLAB_H */
