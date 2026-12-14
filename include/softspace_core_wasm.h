#ifndef SOFTSPACE_CORE_WASM_H
#define SOFTSPACE_CORE_WASM_H

/*
 * softspace_core_wasm.h — Freestanding C11 / wasm32-simd128 pure-softspace core
 *
 * Compiles with 0 imports (-nostdlib -fno-builtin --target=wasm32 -msimd128) AND
 * natively under host GCC/Clang (-O3 -std=c11 -Wall -Wextra -Werror -pedantic).
 * Zero malloc, zero libc, fixed static linear-memory slabs with _Static_assert
 * L1d and slab bounds.
 *
 * Subsystems (byte-exact with native/softspace_universal_substrate.c,
 * native/softspace_highwayman_tunnel.c, engine/src/softspaceIncrementalSeal.ts,
 * and engine/src/highwayman.ts):
 *   1. Incremental Seal & Sovereign Overlay Vault (Pass-H 16 B carriers,
 *      position-bound 128-bit additive SipHash-2-4-128 digest, sparse undo/redo)
 *   2. Canonical Highwayman Quartet (SipHash-2-4-128, SHA-256, Merkle16,
 *      20 B Da'at-20, 88 B HWM1-SL2 with t < 0 rewind, 160 B Oracle160, 728 B SSZ2)
 *   3. softerspace cavities:
 *        - IMP-5 coalescing interval free-list (fragments == 1, leaked == 0)
 *        - Fixed-slab N5 SsXorFrame (memcmp == 0 involutory unfold)
 *        - T-N2 sparse XOR delta packet pack / apply / unfold
 *        - N3a 0 B trits embedded inside Pass-H carrier mantissa bits
 */

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* ============================================================================
 * 1. Static Linear-Memory Slab Capacities & Constants
 * ============================================================================ */

#define SS_CORE_IO_CAP             1048576u /* 1 MiB primary I/O slab */
#define SS_CORE_AUX_CAP            1048576u /* 1 MiB auxiliary / output slab */
#define SS_CORE_SLAB_MAX_CARRIERS  150000u  /* 2,400,000 B (> 1 MiB sealed payload) */
#define SS_CORE_PATCH_MAX_ENTRIES  16384u   /* sparse commit patch & N5 frame capacity */
#define SS_CORE_FRAME_CAP          1024u    /* Quartet frame staging buffer */
#define SS_CORE_KEY_CAP            64u      /* [0..15] sip_key, [16..31] k0/k1, [32..47] sum, [48..63] delta */
#define SS_CORE_FREELIST_MAX_INT   512u     /* L1d-resident IMP-5 interval cap (4 KiB) */
#define SS_CORE_OVERLAY_MAX_SLOTS  4096u    /* max live overlay records */

#define SS_CORE_DAAT20_BYTES       20u
#define SS_CORE_HWM1_SL2_BYTES     88u
#define SS_CORE_ORACLE160_BYTES    160u
#define SS_CORE_SSZ2_728_BYTES     728u
#define SS_CORE_SL2_PRIME          65521u

#define SS_CORE_MAGIC_DAAT         0xda02u
#define SS_CORE_MAGIC_HWM1         0x314d5748u /* "HWM1" LE */
#define SS_CORE_MAGIC_HWMO         0x4f4d5748u /* "HWMO" LE */
#define SS_CORE_MAGIC_SSZ2         0x325a5353u /* "SSZ2" LE */
#define SS_CORE_MAGIC_TUNNEL_N2    0x324e5453u /* "STN2" LE */

#define SS_CORE_OVERLAY_DOMAIN     0x534f564cu /* 'SOVL' */
#define SS_CORE_OVERLAY_MAGIC      0x4c564f53u /* 'SOVL' LE */
#define SS_CORE_OVERLAY_VERSION    1u
#define SS_CORE_OVERLAY_HDR_BYTES  32u
#define SS_CORE_OVERLAY_LIVE       1u
#define SS_CORE_OVERLAY_RETIRED    2u
#define SS_CORE_OVERLAY_KIND_COUNT 8u

#define SS_CORE_N3A_BASE           0u
#define SS_CORE_N3A_PROPOSED       1u
#define SS_CORE_N3A_VERIFIED       2u

/* ============================================================================
 * 2. Linear-Memory Slab Pointer & Capacity Exports (Zero-GC JS/WASM Bridge)
 * ============================================================================ */

uint8_t  *ss_core_io_ptr(void);
uint32_t  ss_core_io_cap(void);
uint8_t  *ss_core_aux_ptr(void);
uint32_t  ss_core_aux_cap(void);
uint32_t *ss_core_slab_ptr(void);
uint32_t  ss_core_slab_cap(void);
uint32_t *ss_core_header_ptr(void);
uint8_t  *ss_core_key_ptr(void);
uint32_t *ss_core_patch_ptr(void);
uint32_t  ss_core_patch_cap(void);
uint8_t  *ss_core_frame_ptr(void);

/* ============================================================================
 * 3. Incremental Seal & Sovereign Overlay Vault
 * ============================================================================ */

/* Seals g_io_buf[0..nbytes) under 16 B key in g_key_buf[0..15] into g_carrier_slab.
 * Writes 4 header carriers to g_seal_header and 128-bit sum (LE) to g_key_buf[32..47]. */
uint32_t ss_core_seal_init(uint32_t nbytes, uint32_t domain, uint32_t epoch);

/* Restores and audits resting g_seal_header + g_carrier_slab under g_key_buf[0..15]. */
uint32_t ss_core_seal_restore(uint32_t nbytes, uint32_t domain, uint32_t epoch);

/* Commits g_io_buf[0..len) at byte `offset`, advancing from_epoch -> to_epoch.
 * Writes sparse patch entries [idx, x0, x1, x2, x3] to g_patch_buf and delta to g_key_buf[48..63]. */
uint32_t ss_core_seal_commit_range(uint32_t from_epoch, uint32_t to_epoch,
                                   uint32_t offset, uint32_t len);

/* Full constant-time audit of every carrier MAC, additive 128-bit sum, and header. */
uint32_t ss_core_seal_verify(uint32_t expected_epoch);

/* Full audit + decode into g_aux_buf[0..nbytes). Scrubs g_aux_buf on failure.
 * Returns nbytes on success, 0 on failure. */
uint32_t ss_core_seal_read(uint32_t expected_epoch);

/* Header check + MAC audit of touched carriers only; decodes into g_aux_buf[0..len). */
uint32_t ss_core_seal_read_range(uint32_t expected_epoch, uint32_t offset, uint32_t len);

/* Returns entry count of the last sparse commit patch; toggles undo/redo fail-closed. */
uint32_t ss_core_seal_patch_count(void);
uint32_t ss_core_seal_patch_toggle(void);

uint32_t ss_core_seal_epoch(void);
uint32_t ss_core_seal_nbytes(void);
uint32_t ss_core_seal_count(void);

/* Sovereign Overlay Vault over static g_io_buf plain mirror + g_carrier_slab seal.
 * Put/Get/Remove pass id in g_aux_buf[0..id_len) and val in g_aux_buf[id_len..id_len+val_len). */
uint32_t ss_core_overlay_create(uint32_t capacity);
uint32_t ss_core_overlay_put(uint32_t kind, uint32_t id_len, uint32_t val_len);
uint32_t ss_core_overlay_get(uint32_t kind, uint32_t id_len);
uint32_t ss_core_overlay_remove(uint32_t kind, uint32_t id_len);
uint32_t ss_core_overlay_verify(void);

/* ============================================================================
 * 4. Canonical Highwayman Quartet (20 B, 88 B SL2, 160 B Oracle, 728 B SSZ2)
 * ============================================================================ */

/* SipHash-2-4-128: key = g_key_buf[0..15], msg = g_io_buf[msg_off..+msg_len), out = g_aux_buf[out_off..+16). */
uint32_t ss_core_siphash24_128(uint32_t msg_off, uint32_t msg_len, uint32_t out_off);

/* Batch SipHash-2-4-128: hashes `count` contiguous `msg_len`-byte messages from g_io_buf[0]
 * into `count` contiguous 16-byte digests at g_aux_buf[0] using g_key_buf[0..15]. */
uint32_t ss_core_siphash24_128_batch(uint32_t count, uint32_t msg_len);

/* SHA-256, 16-shard Merkle-SHA256, and TESLA dk_chain advance ("DKCH" || key32). */
uint32_t ss_core_sha256(uint32_t msg_off, uint32_t msg_len, uint32_t out_off);
uint32_t ss_core_merkle16_sha256(uint32_t msg_off, uint32_t msg_len, uint32_t out_off);
uint32_t ss_core_dk_chain_advance(uint32_t in_off, uint32_t out_off);

/* Frame 1: 20 B SsDaatSep20 in g_frame_buf[0..20) keyed by (k0, k1) in g_key_buf[16..31]. */
uint32_t ss_core_daat20_seal(void);
uint32_t ss_core_daat20_verify(void);

/* Frame 2: 88 B SsHwm1Sl2_88 in g_frame_buf[0..88) keyed by sip_key[0..15] + k0/k1[16..31]. */
uint32_t ss_core_hwm1_sl2_seal(void);
uint32_t ss_core_hwm1_sl2_step(uint32_t forward);
uint32_t ss_core_hwm1_sl2_verify(void);

/* Frame 3: 160 B SsHwm1Oracle160 in g_frame_buf[0..160) over g_io_buf[payload_off..+payload_len). */
uint32_t ss_core_oracle160_seal(uint32_t payload_off, uint32_t payload_len);
uint32_t ss_core_oracle160_verify(uint32_t payload_off, uint32_t payload_len);

/* Frame 4: 728 B SsSsz2_728 in g_frame_buf[0..728) keyed by sip_key[0..15]. */
uint32_t ss_core_ssz2_finalize(void);
uint32_t ss_core_ssz2_verify(void);

/* ============================================================================
 * 5. softerspace cavities: IMP-5 FreeList, N5 XorFrame, T-N2 Tunnel, N3a Trits
 * ============================================================================ */

/* IMP-5 coalescing interval free-list (L1d-resident static intervals). */
uint32_t ss_core_freelist_init(uint32_t total_slots);
uint32_t ss_core_freelist_alloc(uint32_t count);
uint32_t ss_core_freelist_free(uint32_t start, uint32_t count);
uint32_t ss_core_freelist_fragments(void);
uint32_t ss_core_freelist_allocated(void);

/* Fixed-slab N5 SsXorFrame operating on g_carrier_slab (memcmp == 0 unfold). */
uint32_t ss_core_n5_init(uint32_t parent_epoch_lo, uint32_t parent_epoch_hi);
uint32_t ss_core_n5_apply(uint32_t idx, uint32_t w0, uint32_t w1, uint32_t w2, uint32_t w3);
uint32_t ss_core_n5_unfold(void);
uint32_t ss_core_n5_count(void);

/* T-N2 sparse XOR delta packet: base_slab = g_carrier_slab, cur_slab = g_io_buf,
 * wave_env = g_frame_buf[0..88), packet = g_aux_buf[0..pkt_len). */
uint32_t ss_core_tunnel_n2_pack(uint32_t total_particles,
                                uint32_t base_epoch_lo, uint32_t base_epoch_hi,
                                uint32_t shard_id);
uint32_t ss_core_tunnel_n2_apply(uint32_t pkt_len, uint32_t total_particles);

/* N3a 0 B status trits embedded inside Pass-H carriers in g_carrier_slab. */
uint32_t ss_core_n3a_pack_carrier(uint32_t idx, uint32_t bits_lo, uint32_t bits_hi24,
                                  uint32_t trit, uint32_t key);
uint32_t ss_core_n3a_get_trit(uint32_t idx);
uint32_t ss_core_n3a_verify_carrier(uint32_t idx, uint32_t expected_trit, uint32_t key);

/* ============================================================================
 * 6. L1d/L2 Linear-Memory Crystal Operator Slab (N3a / N6 / N2 Roofline)
 * ============================================================================ */

/* Load and fail-closed verify serialized crystal slab staged in g_io_buf[0..wire_len). */
uint32_t ss_core_crystal_slab_init(uint32_t wire_len, uint32_t flags);

/* Audit resident slab (wire_len == 0) or staged wire slab in g_io_buf[0..wire_len). */
uint32_t ss_core_crystal_slab_verify(uint32_t wire_len);

/* 3-stage roofline query: query in g_io_buf[0..query_len), hits out in g_aux_buf. */
uint32_t ss_core_crystal_slab_query(uint32_t query_len, uint32_t top_k, uint32_t flags);

/* N2 zero-copy shared-slab batch query across hypothesis_count <= N_roof in g_io_buf. */
uint32_t ss_core_crystal_slab_query_batch(uint32_t batch_len, uint32_t hypothesis_count,
                                          uint32_t top_k, uint32_t flags);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_CORE_WASM_H */
