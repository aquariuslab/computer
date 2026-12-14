#ifndef SOFTSPACE_HIGHWAYMAN_TUNNEL_H
#define SOFTSPACE_HIGHWAYMAN_TUNNEL_H

/*
 * Canonical Highwayman Quartet, 16 KiB L1d RCU Blackboard & GPU<->CPU Softspace Tunnel
 *
 * Self-contained zero-hot-malloc C11 (and C++11+ compatible) library implementing:
 *   1. 20 B  SsDaatSep20     (0xDA02, IMP-3 ARX MAC32)         — shard / RCU-slot commit seams
 *   2. 88 B  SsHwm1Sl2_88    ("HWM1", SL(2, Z/65521Z), t < 0)  — wave & CPU<->GPU ring seams
 *   3. 160 B SsHwm1Oracle160 ("HWMO", TESLA dk_chain, Merkle16) — bulk plate & egress seams
 *   4. 728 B SsSsz2_728      ("SSZ2", 16x32 B shard_roots)     — multi-cavity epoch checkpoints
 *   5. 16 KiB SsRcuBlackboard256 (256 x 64 B-aligned shards, N3a 0 B trits, 0 B internal IPC)
 *   6. GPU-softspace <-> CPU-softspace Compressed Tunnel:
 *        - T-N2 sparse XOR delta packet (10x-100x bus reduction, bit-exact memcmp==0 rollback)
 *        - T-N4 Depth-1 frozen outer coarse / on-demand Depth-2 inner residual (2x-4x PCIe BW)
 *        - Scalar/atomic reduction egress (4 B scalar inside 20 B Da'at-20 vs 4*N B D2H)
 *        - Roofline bus-skip decision rule (inner_loop_pcie_transfers == 0)
 */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
#define SS_HWM_STATIC_ASSERT(cond, msg) static_assert((cond), msg)
extern "C" {
#else
#define SS_HWM_STATIC_ASSERT(cond, msg) _Static_assert((cond), msg)
#endif

/* ============================================================================
 * 1. Canonical Constants & Magics
 * ============================================================================ */

#define SS_HWM_SL2_PRIME         65521u
#define SS_HWM_MAGIC_DAAT        0xda02u
#define SS_HWM_MAGIC_HWM1        0x314d5748u /* "HWM1" LE */
#define SS_HWM_MAGIC_HWMO        0x4f4d5748u /* "HWMO" LE */
#define SS_HWM_MAGIC_SSZ2        0x325a5353u /* "SSZ2" LE */
#define SS_HWM_MAGIC_TUNNEL_N2   0x324e5453u /* "STN2" LE */
#define SS_HWM_MAGIC_TUNNEL_N4   0x344e5453u /* "STN4" LE */

#define SS_HWM_CAVITIES          16u
#define SS_HWM_SHARDS_PER_CAV    16u
#define SS_HWM_TOTAL_SHARDS      256u        /* 256 x 64 B = 16,384 B (50% of 32 KiB L1d) */

#define SS_TUNNEL_N4_FLAG_FROZEN_OUTER      0x0001u
#define SS_TUNNEL_N4_FLAG_FINALIST_PROMOTED 0x0002u

/* ============================================================================
 * 2. 16-Byte Reversible Particle & Canonical Highwayman Quartet
 * ============================================================================ */

#ifndef SS_PARTICLE16_DEFINED
#define SS_PARTICLE16_DEFINED
typedef struct {
    uint64_t lo;
    uint64_t hi;
} SsParticle16;
SS_HWM_STATIC_ASSERT(sizeof(SsParticle16) == 16, "SsParticle16 must be 16 B");
#endif

typedef struct {
    uint16_t magic;         /* [0..1]   0xDA02 */
    uint8_t  tag;           /* [2]      */
    uint8_t  arity;         /* [3]      */
    uint32_t ref_id;        /* [4..7]   */
    uint32_t epoch;         /* [8..11]  */
    uint32_t rel_code;      /* [12..15] */
    uint32_t mac32;         /* [16..19] IMP-3 keyed ARX MAC32 */
} SsDaatSep20;
SS_HWM_STATIC_ASSERT(sizeof(SsDaatSep20) == 20, "SsDaatSep20 must be 20 B");

typedef struct {
    uint32_t magic;          /* [0..3]   "HWM1" */
    int32_t  signed_epoch;   /* [4..7]   t < 0 <-> t = 0 <-> t > 0 */
    uint16_t sl2_q, sl2_p;   /* [8..11]  symplectic state mod 65521 */
    uint16_t sl2_a, sl2_b;   /* [12..15] SL(2, Z/65521Z) matrix */
    uint16_t sl2_c, sl2_d;   /* [16..19] ad - bc == 1 mod 65521 */
    uint32_t mac32;          /* [20..23] IMP-3 ARX MAC32 */
    uint64_t policy_u64;     /* [24..31] */
    uint64_t wave_id;        /* [32..39] */
    uint8_t  state_root[32]; /* [40..71] */
    uint8_t  siphash128[16]; /* [72..87] SipHash-2-4-128 */
} SsHwm1Sl2_88;
SS_HWM_STATIC_ASSERT(sizeof(SsHwm1Sl2_88) == 88, "SsHwm1Sl2_88 must be 88 B");

typedef struct {
    uint32_t magic;                /* [0..3]     "HWMO" */
    uint32_t flags;                /* [4..7]     */
    uint64_t epoch;                /* [8..15]    */
    uint8_t  dk_chain[32];         /* [16..47]   TESLA delayed key disclosure chain */
    uint8_t  prev_hash[32];        /* [48..79]   */
    uint8_t  world_root[32];       /* [80..111]  */
    uint8_t  payload_merkle16[32]; /* [112..143] 16-shard parallel Merkle-SHA256 */
    uint8_t  siphash128[16];       /* [144..159] SipHash-2-4-128 */
} SsHwm1Oracle160;
SS_HWM_STATIC_ASSERT(sizeof(SsHwm1Oracle160) == 160, "SsHwm1Oracle160 must be 160 B");

typedef struct {
    uint32_t magic;               /* [0..3]    "SSZ2" */
    uint32_t shard_groups;        /* [4..7]    16 */
    uint64_t addressable_agents;  /* [8..15]   */
    uint64_t pruned_agents;       /* [16..23]  */
    uint64_t collapsed_agents;    /* [24..31]  */
    uint64_t evaluated_agents;    /* [32..39]  */
    uint8_t  shard_roots[16][32]; /* [40..551] */
    uint8_t  global_root[32];     /* [552..583] */
    uint8_t  track_digest[32];    /* [584..615] */
    uint8_t  model_root[32];      /* [616..647] */
    uint8_t  safety_tag[32];      /* [648..679] */
    uint8_t  merkle_meta[32];     /* [680..711] */
    uint8_t  siphash128[16];      /* [712..727] */
} SsSsz2_728;
SS_HWM_STATIC_ASSERT(sizeof(SsSsz2_728) == 728, "SsSsz2_728 must be 728 B");

/* ============================================================================
 * 3. 16 KiB L1d Single-Writer 64 B-Aligned RCU Blackboard (256 Shards)
 * ============================================================================ */

typedef struct __attribute__((aligned(64))) {
    volatile uint64_t completed_waves;
    volatile uint64_t verified_waves;
    volatile uint64_t best_metric_q16;
    volatile uint64_t best_policy_u64;
    volatile uint32_t n3a_trit;     /* 0=pruned/dead, 1=steady, 2=breakthrough/verified */
    volatile uint32_t peer_ok;
    uint32_t          cavity_id;
    uint32_t          shard_id;
    uint8_t           digest16[16];
} SsRcuShard64;
SS_HWM_STATIC_ASSERT(sizeof(SsRcuShard64) == 64, "SsRcuShard64 must be 64 B aligned");

typedef struct {
    SsRcuShard64      shards[SS_HWM_TOTAL_SHARDS]; /* 16,384 B == 50% of 32 KiB L1d */
    volatile uint64_t commander_epoch;
    volatile uint64_t commander_order_u64;
    volatile uint64_t internal_ipc_messages;       /* MUST stay == 0 */
    volatile uint64_t internal_ipc_bytes;          /* MUST stay == 0 */
} SsRcuBlackboard256;
SS_HWM_STATIC_ASSERT(sizeof(SsRcuShard64) * SS_HWM_TOTAL_SHARDS == 16384,
                     "256 RCU shards must equal 16,384 B (16 KiB L1d)");
SS_HWM_STATIC_ASSERT(offsetof(SsRcuBlackboard256, commander_epoch) == 16384,
                     "SsRcuBlackboard256 shards region must be exactly 16,384 B");

/* ============================================================================
 * 4. GPU-softspace <-> CPU-softspace Compressed Tunnel Framing & Roofline Rule
 * ============================================================================ */

typedef struct {
    uint32_t idx;
    uint32_t reserved;
    uint64_t xor_lo;
    uint64_t xor_hi;
} SsTunnelN2Entry;
SS_HWM_STATIC_ASSERT(sizeof(SsTunnelN2Entry) == 24, "SsTunnelN2Entry must be 24 B");

typedef struct {
    uint32_t magic;           /* "STN2" */
    uint32_t flags;
    uint64_t base_epoch;
    uint32_t total_particles;
    uint32_t delta_count;
    uint32_t shard_id;
    uint32_t reserved;
} SsTunnelN2Header;
SS_HWM_STATIC_ASSERT(sizeof(SsTunnelN2Header) == 32, "SsTunnelN2Header must be 32 B");

typedef struct {
    uint32_t magic;           /* "STN4" */
    uint16_t depth;           /* 1 = outer coarse (frozen), 2 = on-demand inner residual */
    uint16_t flags;           /* SS_TUNNEL_N4_FLAG_* */
    uint32_t elem_count;
    uint32_t shard_id;
    uint64_t epoch;
    int32_t  coarse_shift;    /* power-of-two shift for exact coarse + residual split */
    uint32_t payload_bytes;
} SsTunnelN4Header;
SS_HWM_STATIC_ASSERT(sizeof(SsTunnelN4Header) == 32, "SsTunnelN4Header must be 32 B");

typedef enum {
    SS_BUS_STAY_LOCAL = 0,          /* fits in L1d/L2 or VRAM hot slab, or inner loop -> 0 B PCIe */
    SS_BUS_STAY_LOCAL_CPU = 1,      /* tiny batch (1..4) cold-weight GEMV in CPU RAM -> 0 B PCIe */
    SS_BUS_TUNNEL_T_N2 = 2,         /* coarse wave-boundary sparse XOR delta tunnel */
    SS_BUS_TUNNEL_T_N4 = 3,         /* Depth-1 outer coarse + on-demand Depth-2 residual tunnel */
    SS_BUS_TUNNEL_SCALAR_DAAT20 = 4 /* 4 B scalar reduction inside 20 B Da'at-20 */
} SsTunnelBusMode;

typedef struct {
    uint64_t working_set_bytes;
    uint64_t cpu_l1d_bytes;         /* default 32768 */
    uint64_t cpu_l2_bytes;          /* default 524288 */
    uint64_t gpu_vram_hot_bytes;    /* e.g. 6 GiB hot VRAM budget */
    uint32_t batch_size;
    uint64_t cold_weight_bytes;     /* weights resident in host RAM */
    double   sparse_dirty_fraction; /* in [0.0, 1.0], for T-N2 eligibility */
    bool     is_inner_loop;
    bool     scalar_reduction_only;
    bool     hierarchical_residual; /* N4 outer/inner tiered weights or KV-cache */
} SsTunnelWorkloadSpec;

typedef struct {
    SsTunnelBusMode mode;
    uint64_t inner_loop_pcie_transfers; /* MUST be 0 */
    uint64_t pcie_logits_bytes;         /* MUST be 0 */
    uint64_t intermediate_egress_bytes; /* MUST be 0 */
    double   estimated_bus_reduction_x;
} SsTunnelBusDecision;

/* ============================================================================
 * 5. Cryptographic & Quartet Public API (Zero Hot Malloc)
 * ============================================================================ */

void     ss_hwm_sha256(const uint8_t *data, size_t len, uint8_t out32[32]);
void     ss_hwm_siphash24_128(const uint8_t key[16], const uint8_t *msg, size_t len, uint8_t out16[16]);
uint64_t ss_hwm_arx_mix64(uint64_t x, uint64_t k);
uint32_t ss_hwm_arx_mac32(uint64_t k0, uint64_t k1, uint64_t pay56, uint32_t tag8);
bool     ss_hwm_ct_memeq(const void *a, const void *b, size_t len);
void     ss_hwm_merkle16_sha256(const uint8_t *payload, size_t len, uint8_t out32[32]);
void     ss_hwm_dk_chain_advance(const uint8_t key32[32], uint8_t out32[32]);

/* Frame 1: 20 B Da'at-20 */
void ss_daat20_seal(SsDaatSep20 *d, uint64_t k0, uint64_t k1);
bool ss_daat20_verify(const SsDaatSep20 *d, uint64_t k0, uint64_t k1);

/* Frame 2: 88 B HWM1-SL2 (with signed_epoch t < 0 support) */
bool ss_hwm1_init_sl2(SsHwm1Sl2_88 *env, int32_t signed_epoch,
                      uint16_t q, uint16_t p,
                      uint16_t a, uint16_t b, uint16_t c, uint16_t d,
                      uint64_t policy_u64, uint64_t wave_id,
                      const uint8_t state_root[32],
                      const uint8_t sip_key[16], uint64_t k0, uint64_t k1);
void ss_hwm1_step_sl2(SsHwm1Sl2_88 *env, bool forward, const uint8_t sip_key[16],
                      uint64_t k0, uint64_t k1);
bool ss_hwm1_verify_sl2(const SsHwm1Sl2_88 *env, const uint8_t sip_key[16],
                        uint64_t k0, uint64_t k1);

/* Frame 3: 160 B HWM1-ORACLE */
void ss_hwm_oracle160_seal(SsHwm1Oracle160 *o, const uint8_t *payload, size_t payload_len,
                           const uint8_t sip_key[16]);
bool ss_hwm_oracle160_verify(const SsHwm1Oracle160 *o, const uint8_t *payload, size_t payload_len,
                             const uint8_t sip_key[16]);

/* Frame 4: 728 B SSZ2 */
void ss_ssz2_finalize(SsSsz2_728 *b, const uint8_t sip_key[16]);
bool ss_ssz2_verify(const SsSsz2_728 *b, const uint8_t sip_key[16]);

/* 16 KiB L1d RCU Blackboard */
void ss_rcu_bb_init(SsRcuBlackboard256 *bb);
bool ss_rcu_bb_publish_shard(SsRcuBlackboard256 *bb, uint32_t shard_idx,
                             uint64_t best_metric_q16, uint64_t best_policy_u64,
                             uint32_t n3a_trit, uint32_t peer_ok,
                             const uint8_t digest16[16],
                             SsDaatSep20 *daat_out, uint64_t k0, uint64_t k1);
bool ss_rcu_bb_read_shard(const SsRcuBlackboard256 *bb, uint32_t shard_idx,
                          SsRcuShard64 *out);
void ss_rcu_bb_fold_ssz2(const SsRcuBlackboard256 *bb, SsSsz2_728 *out,
                         const uint8_t sip_key[16]);

/* Roofline Bus-Skip Decision Helper */
SsTunnelBusDecision ss_tunnel_decide_bus(const SsTunnelWorkloadSpec *spec);

/* T-N2 Sparse XOR Delta Tunnel (zero hot malloc; involutory apply/unfold) */
size_t ss_tunnel_n2_packet_size(uint32_t delta_count);
bool   ss_tunnel_n2_pack(const SsParticle16 *base_slab, const SsParticle16 *cur_slab,
                         uint32_t total_particles, uint64_t base_epoch, uint32_t shard_id,
                         SsHwm1Sl2_88 *wave_env,
                         const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                         uint8_t *out_buf, size_t out_cap, size_t *out_len);
bool   ss_tunnel_n2_apply(const uint8_t *pkt, size_t pkt_len,
                          SsParticle16 *slab, uint32_t total_particles,
                          const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                          SsHwm1Sl2_88 *env_out, SsDaatSep20 *daat_out);

/* T-N4 Coarse Outer (Frozen Depth-1) / On-Demand Inner Residual (Depth-2) Tunnel */
size_t ss_tunnel_n4_packet_size(uint16_t depth, uint32_t elem_count);
bool   ss_tunnel_n4_allow_micro_update(const SsTunnelN4Header *hdr);
bool   ss_tunnel_n4_pack_depth1(const int32_t *master, uint32_t elem_count,
                                int32_t coarse_shift, uint32_t shard_id, uint64_t epoch,
                                SsHwm1Sl2_88 *wave_env,
                                const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                                uint8_t *out_buf, size_t out_cap, size_t *out_len);
bool   ss_tunnel_n4_pack_depth2(const int32_t *master, uint32_t elem_count,
                                int32_t coarse_shift, uint32_t shard_id, uint64_t epoch,
                                SsHwm1Sl2_88 *wave_env,
                                const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                                uint8_t *out_buf, size_t out_cap, size_t *out_len);
bool   ss_tunnel_n4_unpack_depth1(const uint8_t *pkt, size_t pkt_len,
                                  int32_t *coarse_out, uint32_t elem_count,
                                  const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                                  SsTunnelN4Header *hdr_out, SsHwm1Sl2_88 *env_out,
                                  SsDaatSep20 *daat_out);
bool   ss_tunnel_n4_apply_depth2(const uint8_t *pkt, size_t pkt_len,
                                 int32_t *state_inout, uint32_t elem_count,
                                 const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                                 SsTunnelN4Header *hdr_out, SsHwm1Sl2_88 *env_out,
                                 SsDaatSep20 *daat_out);

/* Scalar/Atomic Reduction Egress (4 B scalar inside 20 B Da'at-20 vs 4*N B D2H) */
bool ss_tunnel_scalar_reduce_u32(const uint32_t *arr, uint32_t count,
                                 uint32_t shard_id, uint32_t epoch,
                                 uint64_t k0, uint64_t k1,
                                 SsDaatSep20 *out_daat, uint64_t *raw_d2h_bytes_saved);
bool ss_tunnel_scalar_verify_u32(const SsDaatSep20 *daat, uint64_t k0, uint64_t k1,
                                 uint32_t *reduced_out);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_HIGHWAYMAN_TUNNEL_H */
