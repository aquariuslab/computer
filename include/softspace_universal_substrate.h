#ifndef SOFTSPACE_UNIVERSAL_SUBSTRATE_H
#define SOFTSPACE_UNIVERSAL_SUBSTRATE_H

/*
 * Aquarius Universal Softspace & Softerspace Substrate (C11)
 *
 * Form-agnostic upstream foundation shared across the Aquarius Computer:
 *   1. Pass-H 16-byte carriers (56-bit payload, IEEE-754 mantissa whitening,
 *      2-bit N3a status trit, 11-bit parity, 4-round keyed ARX MAC32) +
 *      SipHash-2-4 ordered macrostate anti-splice vault & involutory N2 patches.
 *   2. Nested two-carrier N5 speculative branch mounting (parent -> child
 *      counterfactual cavities with exact zero-residual unfold & volatile
 *      carrier-XOR commit).
 *   3. Zero-framebuffer 512-carrier block-ring boundary observation.
 *   4. Pairwise-odd exact reversible integer coupled lattice (zero momentum
 *      drift, bit-exact 0-history forward/reverse epochs) + arbitrary
 *      quadrillion-scale (10^15+) O(1) integer-partitioned entity addressing.
 *   5. Hermite-secant adaptive reconstruction basis + separable quadratic LUT
 *      nested-N5 IPR scout optimizer + single-thread cache wave calibration.
 */

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* ── 1. Pass-H Carrier, Anti-Splice Vault & Involutory N2 Patch ────────────── */

typedef struct {
    _Alignas(16) uint32_t w[4];
} SsCarrier16;

typedef struct {
    uint64_t logical_read;
    uint64_t logical_written;
    uint64_t carrier_read;
    uint64_t carrier_written;
} SsTraffic;

typedef struct {
    SsCarrier16 header[3];
    SsCarrier16 *particles;
    SsCarrier16 *scratch;
    size_t nbytes;
    size_t count;
    uint32_t domain;
    uint32_t epoch;
    uint32_t key;
    SsTraffic traffic;
} SsVault;

typedef struct {
    SsCarrier16 before[3];
    SsCarrier16 after[3];
    SsCarrier16 *delta;
    size_t count;
    size_t nbytes;
    uint32_t domain;
    uint32_t from_epoch;
    uint32_t to_epoch;
} SsPatch;

int ss_vault_init(SsVault *v, const void *data, size_t n, uint32_t domain,
                  uint32_t epoch, uint32_t key);
void ss_vault_free(SsVault *v);
int ss_vault_read(SsVault *v, uint32_t expected_epoch, void *out, size_t n);
int ss_vault_commit(SsVault *v, uint32_t from_epoch, uint32_t to_epoch,
                    const void *data, size_t n);

int ss_patch_make(SsVault *v, SsPatch *p, uint32_t from_epoch, uint32_t to_epoch,
                  const void *data, size_t n);
int ss_patch_toggle(SsVault *v, const SsPatch *p);
void ss_patch_free(SsPatch *p);

/* Constant-time boundary primitives. ss_ct_memeq returns 1 iff the two ranges are equal; its
 * running time depends on n only. Two independent passes must agree (redundant glitch check).
 * ss_secure_zero overwrites through a volatile pointer so the scrub survives optimization. */
int ss_ct_memeq(const void *a, const void *b, size_t n);
void ss_secure_zero(void *p, size_t n);

/* Zero-framebuffer 512-carrier block-ring boundary observer */
int ss_observe_ring(uint8_t *buf, size_t n, uint32_t domain, uint32_t epoch,
                    uint32_t key, SsTraffic *traffic);

/* ── 2. Nested Two-Carrier N5 Speculative Branch Mounting ──────────────────── */

typedef struct {
    SsCarrier16 p[2];
    uint32_t key;
} SsBranchRoot;

typedef struct {
    SsCarrier16 overlay[2];
    uint32_t id;
    uint32_t tag;
    int live;
} SsBranch;

int ss_branch_root_init(SsBranchRoot *root, uint64_t word, uint32_t key);
int ss_branch_read_root(const SsBranchRoot *root, uint64_t *word);
int ss_branch_open(const SsBranchRoot *root, uint64_t xor_delta, uint32_t id, SsBranch *b);
int ss_branch_value(const SsBranchRoot *root, const SsBranch *b, uint64_t *word);
int ss_branch_mount(const SsBranchRoot *root, const SsBranch *parent, SsBranchRoot *nested);
int ss_branch_close(const SsBranchRoot *root, SsBranch *b);
int ss_branch_commit(SsBranchRoot *root, SsBranch *b);

/* ── 3. Reversible Pairwise-Odd Integer Lattice & 10^15+ Procedural Probes ── */

#define SS_QUADRILLION UINT64_C(1000000000000000)

typedef struct {
    uint32_t epoch;
    uint32_t nx;
    uint32_t nz;
    uint32_t cells;
    uint64_t population; /* unconstrained: 1 .. 10^15+ */
    uint64_t seed;
    int32_t *potential;  /* Q10.22 fixed-point field */
    int32_t *momentum;   /* exact pairwise-odd conserved conjugate field */
} SsLattice;

typedef struct {
    double x;
    double y;
    double z;
    uint64_t id;
    uint32_t cell;
} SsEntityProbe;

typedef struct {
    float value;
    float dx;
    float dz;
    float speed;
    float compression;
    float grain;
} SsCellSurface;

int ss_lattice_init(SsLattice *lat, uint32_t nx, uint32_t nz,
                    uint64_t population, uint64_t seed);
void ss_lattice_free(SsLattice *lat);
void ss_lattice_step(SsLattice *lat, int direction); /* +1 forward, -1 exact inverse */
int64_t ss_lattice_total_momentum(const SsLattice *lat);
int64_t ss_lattice_total_potential(const SsLattice *lat);

void ss_lattice_cell_range(const SsLattice *lat, uint32_t cell,
                           uint64_t *lo, uint64_t *hi);
uint32_t ss_lattice_entity_cell(const SsLattice *lat, uint64_t id);
SsEntityProbe ss_lattice_probe(const SsLattice *lat, uint64_t id);
size_t ss_lattice_probe_span(const SsLattice *lat, uint64_t first,
                             size_t count, SsEntityProbe *out);
void ss_lattice_surface(const SsLattice *lat, int x, int z, SsCellSurface *out);

/* ── 4. Hermite-Secant Adaptive Reconstruction & Nested-N5 IPR Scout Search ── */

typedef struct {
    uint8_t p[8]; /* 4 variation contexts x (slope_blend, footprint_width) */
} SsPolicy64;

typedef struct {
    float dx;
    float dz;
    float dx_span;
    float dz_span;
    float roughness;
    float roughness_span;
    unsigned context; /* 0..3 local variation regime */
} SsReconBasis;

typedef struct {
    float dx;
    float dz;
    float roughness;
} SsReconstruction;

typedef struct {
    uint64_t scouts;
    uint64_t evaluations;
    uint64_t rollbacks;
    uint64_t rollback_failures;
    uint32_t nested_unfolds;
    uint32_t frontier_commits;
    uint32_t committed;
    uint64_t proposals_digest;
    double base_train;
    double winner_train;
    double base_validation;
    double winner_validation;
    double base_test;
    double winner_test;
} SsIprStats;

typedef struct {
    unsigned selected_wave;
    double best_agents_per_sec;
    unsigned trial_waves[7];
    double trial_rates[7];
} SsWaveRoofReport;

SsPolicy64 ss_baseline_policy(void);
SsReconBasis ss_recon_basis(const SsCellSurface q[4], float u, float v,
                            float dx_m, float dz_m);
SsReconstruction ss_apply_policy(const SsPolicy64 *p, const SsReconBasis *b);

typedef struct {
    void *dataset;
    void *slots;
    unsigned max_wave;
    int dataset_ready;
    uint64_t cached_seed;
    SsVault frontier;
    int frontier_ready;
    uint64_t n5_xor_rollbacks;
    uint64_t freelist_waves;
    uint32_t freelist_fragments;
    uint32_t freelist_leaked_slots;
} SsIprWorkspace;

/* Initializes a caller-owned SsIprWorkspace (uninitialized stack or heap storage is valid;
 * callers must pair each successful init with ss_ipr_workspace_free before re-initializing). */
int ss_ipr_workspace_init(SsIprWorkspace *ws, unsigned max_wave);
void ss_ipr_workspace_free(SsIprWorkspace *ws);
int ss_ipr_search_ws(SsIprWorkspace *ws, SsPolicy64 *winner, SsIprStats *stats,
                     unsigned wave, unsigned total_scouts, uint64_t seed);
int ss_calibrate_wave_ws(SsIprWorkspace *ws, SsWaveRoofReport *report, uint64_t seed);

int ss_ipr_search(SsPolicy64 *winner, SsIprStats *stats,
                  unsigned wave, unsigned total_scouts, uint64_t seed);
int ss_calibrate_wave(SsWaveRoofReport *report, uint64_t seed);

/* ── 5. 3D Lorenzo Reversible Predictor & Adaptive Sparse/Delta Field Codec ── */

typedef enum {
    SS_FIELD_DELTA_LORENZO = 0,
    SS_FIELD_SPARSE_VARINT = 1
} SsFieldCoding;

void ss_field_lorenzo_encode(const uint8_t *field, uint8_t *residuals,
                             uint32_t gx, uint32_t gy, uint32_t gz);
void ss_field_lorenzo_decode(const uint8_t *residuals, uint8_t *field,
                             uint32_t gx, uint32_t gy, uint32_t gz);

/* Encodes field adaptively (sparse when sparse_bytes < n/4, else 3D Lorenzo delta).
 * Returns encoded byte length, or 0 if out_cap is insufficient. */
size_t ss_field_encode_adaptive(const uint8_t *field, uint32_t gx, uint32_t gy, uint32_t gz,
                                uint8_t *out, size_t out_cap, SsFieldCoding *coding_out);
/* Fail-closed decoder: rejects non-minimal varints, out-of-range indices, zero sparse values,
 * or trailing bytes. Returns 1 on exact decode, 0 on rejection. */
int ss_field_decode_adaptive(const uint8_t *in, size_t in_len, SsFieldCoding coding,
                             uint32_t gx, uint32_t gy, uint32_t gz, uint8_t *field_out);

/* ── 6. 48-Bit Branch-Free Skilling 3D Hilbert Delta-Varint Cloud Codec ───── */

uint64_t ss_hilbert48_encode(uint32_t qx, uint32_t qy, uint32_t qz);
void ss_hilbert48_decode(uint64_t key48, uint32_t *qx, uint32_t *qy, uint32_t *qz);

/* Sorts ascending 48-bit Hilbert keys from normalized [0..1]^3 float triples (x,y,z)
 * and writes ascending delta-LEB128 varints. Returns encoded byte length or 0 on error.
 * The _ws overload accepts a caller-owned scratch slab of at least 2*count uint64_t words
 * for zero-malloc radix sorting. */
size_t ss_cloud_encode_hilbert_ws(const float *xyz_unit, size_t count,
                                  uint8_t *out, size_t out_cap,
                                  uint64_t *scratch_u64, size_t scratch_cap_u64);
size_t ss_cloud_encode_hilbert(const float *xyz_unit, size_t count,
                               uint8_t *out, size_t out_cap);
int ss_cloud_decode_hilbert(const uint8_t *in, size_t in_len, size_t expected_count,
                            float *xyz_unit_out);

/* ── 7. Cubic Kernel + Largest-Remainder Mass Apportionment + 99p Quantize ── */

typedef struct {
    uint64_t active_mass;
    uint64_t apportioned_mass;
    uint32_t max_count;
    uint32_t p99_count;
    double scale;
    double iso_threshold;
    int used_p99;
    int mass_rule_ok;
} SsQuantizeReport;

double ss_cubic_kernel_weight(double u);

/* Exact largest-remainder apportionment of real cell densities into integer counts
 * summing identically to target_mass (tolerance 0), followed by 99th-percentile scale
 * quantization with automatic max-scale fallback if saturated excess would breach the
 * mass bound |sum(v*scale) - target_mass| <= cells * scale / 2.
 * Uses L1d-resident 8-bit radix counting (<= 8 KiB stack); the _ws overload accepts a
 * caller-owned uint16_t[cells] workspace for strictly zero-malloc execution. */
int ss_field_apportion_quantize_ws(const double *density, size_t cells, uint64_t target_mass,
                                   uint32_t *counts_out, uint8_t *field_u8_out,
                                   uint16_t *cell_bin_ws, size_t cell_bin_cap,
                                   SsQuantizeReport *report);
int ss_field_apportion_quantize(const double *density, size_t cells, uint64_t target_mass,
                                uint32_t *counts_out, uint8_t *field_u8_out,
                                SsQuantizeReport *report);

/* ── 8. Kilobyte-Scale Bidirectional Pass-H Softspace IR Container (AQSS) ── */

/* Packs arbitrary legacy source / IR bytes into a self-verifying Pass-H AQSS
 * container (16 B header + 48 B SipHash macrostate header + ceil(n/7)*16 B carriers).
 * Runs inside < 32 KB on legacy hardware. Returns packed length or 0 on error. */
size_t ss_ir_pack(const uint8_t *src, size_t src_len, uint32_t domain,
                  uint32_t epoch, uint32_t key, uint8_t *out, size_t out_cap);

/* Fail-closed unpack & SipHash-2-4 anti-splice verification back to exact original bytes.
 * Returns unpacked byte count (exact == src_len) or 0 on tamper/rejection. */
size_t ss_ir_unpack(const uint8_t *packed, size_t packed_len,
                    uint8_t *out, size_t out_cap);

/* ── 9. Pure Native 4K/8K Tiled Photorealistic Optical Boundary Kernel ───── */

typedef struct {
    uint32_t full_width;   /* e.g. 3840 (4K) or 7680 (8K) */
    uint32_t full_height;  /* e.g. 2160 (4K) or 4320 (8K) */
    uint32_t tile_x;
    uint32_t tile_y;
    uint32_t tile_w;       /* tile fits cleanly in < 16 KB RAM on oldest hardware */
    uint32_t tile_h;
    float ior;             /* refractive index (e.g. 1.333 water, 1.49 honey, 1.50 glass) */
    float absorption[3];   /* Beer-Lambert RGB extinction */
    float yaw;
    float pitch;
} SsOpticalTileSpec;

/* Evaluates exact analytical Snell refraction, Schlick Fresnel, Beer-Lambert absorption,
 * dual studio softboxes, caustic lensing, and ACES filmic tone mapping over a tile of a
 * 4K/8K viewport using only the reversible integer lattice + Hermite-secant policy.
 * Zero GPU required; tile RAM stays under 16 KB even when rendering 8K plates. */
int ss_render_optical_tile_rgba(const SsLattice *lat, const SsPolicy64 *policy,
                                const SsOpticalTileSpec *spec, uint8_t *rgba_out);

/* ── 10. Crystalline Time Geometrical Constant & Sovereign Habit Projection ─ */

/* Exact bijective Z_M crystalline phase ring (M = 2^18 * 3^2 * 5^4 = 1,474,560,000).
 * Golden phyllotaxis generator STEP = floor(M * (3 - sqrt(5)) / 2) = 563,231,801.
 * gcd(STEP, M) == 1 and (STEP * INV) mod M == 1 (INV = 1,185,608,201), making
 * crystalline monolayer time an exact O(1)-jumpable, zero-drift abelian group. */
#define SS_CRYSTAL_MODULUS     UINT32_C(1474560000)
#define SS_CRYSTAL_GOLDEN_STEP UINT32_C(563231801)
#define SS_CRYSTAL_GOLDEN_INV  UINT32_C(1185608201)
#define SS_AQUARIUS_STAGNATION_K 0.7071067811865475f /* r* / R = 1 / sqrt(2) */

typedef struct {
    uint32_t phase_coord;      /* Z_M coordinate */
    uint32_t symmetry_order;   /* 3 .. 16 crystallographic symmetry */
    uint32_t ring_count;       /* 4 .. 9 concentric stillness facets */
    int32_t  chirality;        /* +1 or -1 rotational handedness */
    float    facet_sharpness;  /* 0.0 (organic harmonic) .. 1.0 (polygonal crystal) */
    float    phase_angle_rad;  /* (-pi, pi] */
    float    dispersion_ior;   /* 1.31 .. 2.42 refractive dispersion */
    float    primary_rgb[3];   /* sovereign mineral chromatic habit [0..1] */
} SsCrystalHabit;

uint32_t ss_crystal_phase_jump(uint32_t phase0, int64_t delta_monolayers);
uint32_t ss_crystal_monolayer_index(uint32_t phase0, uint32_t phase_n);
void ss_crystal_project_habit(uint64_t personal_salt, uint64_t monolayers,
                              const float spectrum32[32], SsCrystalHabit *out);

/* ── 11. Incremental Seal: O(changed) Commits, Sparse Involutory Patches ───── */

/* A sealed slab of Pass-H carriers whose macrostate digest is a keyed, position-bound
 * additive sum  D = sum_i PRF_k(i, carrier_i)  (two independent 64-bit lanes, 128 bits).
 * Changing carrier i updates D with one subtraction and one addition, so a commit costs
 * what it changes; the update is an exact add/sub pair, so undo restores the seal bit
 * for bit. Carriers are tagged with a vault key that stays fixed across epochs; the
 * four-carrier header seals (D, nbytes, domain, epoch) under a 128-bit key. */

typedef struct {
    uint64_t lo;
    uint64_t hi;
} SsDigest128;

typedef struct {
    SsCarrier16 header[4];
    SsCarrier16 *particles;
    size_t nbytes;
    size_t count;
    uint32_t domain;
    uint32_t epoch;
    uint32_t carrier_key;
    uint64_t k[4];
    SsDigest128 sum;
    SsTraffic traffic;
} SsSealVault;

typedef struct {
    uint32_t index;
    SsCarrier16 x;
} SsSealPatchEntry;

typedef struct {
    SsCarrier16 before[4];
    SsCarrier16 after[4];
    SsSealPatchEntry *entries;
    size_t entry_count;
    size_t nbytes;
    SsDigest128 delta;
    uint32_t domain;
    uint32_t from_epoch;
    uint32_t to_epoch;
} SsSealPatch;

int ss_seal_init(SsSealVault *v, const void *data, size_t n, uint32_t domain,
                 uint32_t epoch, const uint8_t key[16]);
void ss_seal_free(SsSealVault *v);

/* Full audit: every carrier MAC, the re-derived sum, and the header. O(n), parallel. */
int ss_seal_verify(SsSealVault *v, uint32_t expected_epoch);
/* Full audit followed by payload decode. */
int ss_seal_read(SsSealVault *v, uint32_t expected_epoch, void *out, size_t n);
/* Header check plus MAC check of the touched carriers only. O(len). */
int ss_seal_read_range(SsSealVault *v, uint32_t expected_epoch, size_t offset,
                       void *out, size_t len);

/* Writes len bytes at offset and advances from_epoch -> to_epoch. O(len). When patch is
 * non-NULL (zero-initialized), it receives the sparse involutory patch for this commit. */
int ss_seal_commit_range(SsSealVault *v, uint32_t from_epoch, uint32_t to_epoch,
                         size_t offset, const void *data, size_t len, SsSealPatch *patch);
/* Whole-buffer commit (same shape as ss_vault_commit): re-seals only carriers that differ. */
int ss_seal_commit(SsSealVault *v, uint32_t from_epoch, uint32_t to_epoch,
                   const void *data, size_t n, SsSealPatch *patch);

/* Applies the patch at from_epoch or exactly undoes it at to_epoch. Fails closed. */
int ss_seal_patch_toggle(SsSealVault *v, const SsSealPatch *p);
void ss_seal_patch_free(SsSealPatch *p);

/* Restores a vault from a resting sealed image (header + particles). Audits every carrier MAC,
 * the additive digest sum, and the header under the key before returning 1; fails closed (0). */
int ss_seal_restore(SsSealVault *v, const SsCarrier16 header[4], const SsCarrier16 *particles,
                    size_t nbytes, uint32_t domain, uint32_t epoch, const uint8_t key[16]);

/* ── 12. Sovereign Overlay Vault (C11 Twin of sovereignOverlayVault.ts) ──── */

#define SS_OVERLAY_DOMAIN           UINT32_C(0x534f564c) /* 'SOVL' */
#define SS_OVERLAY_MAGIC            UINT32_C(0x4c564f53) /* 'SOVL' LE */
#define SS_OVERLAY_VERSION          UINT32_C(1)
#define SS_OVERLAY_HEADER_BYTES     32u
#define SS_OVERLAY_MIN_CAPACITY     (SS_OVERLAY_HEADER_BYTES + 64u)
#define SS_OVERLAY_DEFAULT_CAPACITY (1u << 18)

enum {
    SS_OVERLAY_LIVE    = 1u,
    SS_OVERLAY_RETIRED = 2u
};

enum {
    SS_OVERLAY_KIND_PERSONAL    = 0u,
    SS_OVERLAY_KIND_PATHWAY     = 1u,
    SS_OVERLAY_KIND_MODULE      = 2u,
    SS_OVERLAY_KIND_OPERATOR    = 3u,
    SS_OVERLAY_KIND_MORPHISM    = 4u,
    SS_OVERLAY_KIND_TWINNING    = 5u,
    SS_OVERLAY_KIND_CRITIC      = 6u,
    SS_OVERLAY_KIND_CRITIC_WORD = 7u,
    SS_OVERLAY_KIND_COUNT       = 8u
};

typedef struct {
    uint32_t offset;
    uint32_t length;
    uint32_t val_len;
    uint16_t id_len;
    uint8_t  kind;
    uint8_t  reserved;
} SsOverlaySlot;

typedef struct {
    SsSealPatch patches[3]; /* at most: retire (1 B), append record, update 32 B header */
    uint32_t patch_count;
    uint32_t from_epoch;
    uint32_t to_epoch;
    uint32_t bytes_written;
    uint32_t has_retired;
    uint32_t has_added;
    SsOverlaySlot retired_slot;
    SsOverlaySlot added_slot;
    uint8_t header_before[SS_OVERLAY_HEADER_BYTES];
    uint8_t header_after[SS_OVERLAY_HEADER_BYTES];
} SsOverlayTx;

typedef struct {
    SsSealVault vault;
    uint8_t *plain;
    size_t capacity;
    uint32_t used;
    uint32_t live;
    uint32_t total;
    SsOverlaySlot *slots;
    size_t slot_count;
    size_t slot_cap;
} SsOverlayVault;

/* Creates a new empty 'SOVL' overlay slab of `capacity` plain bytes sealed at epoch 1. */
int ss_overlay_vault_create(SsOverlayVault *ov, const uint8_t key[16], size_t capacity);

/* Fail-closed restore from a resting sealed image: audits the seal, validates the 'SOVL' header,
 * record framing, UTF-8 text, uniqueness of live keys, counts, and zeroed free tail. */
int ss_overlay_vault_restore(SsOverlayVault *ov, const SsCarrier16 header[4],
                             const SsCarrier16 *particles, size_t capacity,
                             uint32_t epoch, const uint8_t key[16]);

void ss_overlay_vault_free(SsOverlayVault *ov);

/* Looks up a live record by (kind, id). Returns 1 if found, 0 otherwise. */
int ss_overlay_vault_get(const SsOverlayVault *ov, uint8_t kind,
                         const char *id, size_t id_len,
                         const uint8_t **val_out, size_t *val_len_out);

/* Writes or replaces a record in O(record) via ss_seal_commit_range.
 * Returns 1 on commit (populating tx_out if non-NULL), 2 on unchanged no-op, 0 on error/full. */
int ss_overlay_vault_put(SsOverlayVault *ov, uint8_t kind,
                         const char *id, size_t id_len,
                         const void *val, size_t val_len, SsOverlayTx *tx_out);

/* Retires a live record by flipping 1 byte.
 * Returns 1 on commit (populating tx_out if non-NULL), 2 if absent (no-op), 0 on error. */
int ss_overlay_vault_remove(SsOverlayVault *ov, uint8_t kind,
                            const char *id, size_t id_len, SsOverlayTx *tx_out);

/* Exact sparse involutory undo / redo of the most recent overlay transaction. */
int ss_overlay_vault_undo(SsOverlayVault *ov, const SsOverlayTx *tx);
int ss_overlay_vault_redo(SsOverlayVault *ov, const SsOverlayTx *tx);
void ss_overlay_tx_free(SsOverlayTx *tx);

/* Compacts live records into a fresh vault at epoch + 1 (doubling capacity until 75% headroom). */
int ss_overlay_vault_compact(const SsOverlayVault *ov, const uint8_t key[16],
                             size_t need_bytes, SsOverlayVault *out);

/* ── 13. IMP-5 Coalescing Interval Free-List & Fixed-Slab N5 XOR Frame ────── */

typedef struct {
    uint32_t start;
    uint32_t len;
} SsFreeInterval;

typedef struct {
    SsFreeInterval *intervals;
    size_t          count;
    size_t          cap;
    uint32_t        total_slots;
    uint32_t        allocated_slots;
    int             fixed_backing;
} SsFreeList;

typedef struct {
    uint32_t    *indices;
    SsCarrier16 *xor_deltas;
    size_t       count;
    size_t       cap;
    uint64_t     parent_epoch;
    int          fixed_backing;
} SsXorFrame;

int    ss_freelist_init(SsFreeList *fl, uint32_t total_slots);
int    ss_freelist_init_fixed(SsFreeList *fl, SsFreeInterval *buf, size_t cap, uint32_t total_slots);
void   ss_freelist_destroy(SsFreeList *fl);
int    ss_freelist_alloc(SsFreeList *fl, uint32_t count, uint32_t *start_out);
int    ss_freelist_free(SsFreeList *fl, uint32_t start, uint32_t count);
size_t ss_freelist_fragments(const SsFreeList *fl);

int  ss_xor_frame_init(SsXorFrame *f, uint64_t parent_epoch);
int  ss_xor_frame_init_fixed(SsXorFrame *f, uint32_t *idx_buf, SsCarrier16 *delta_buf,
                             size_t cap, uint64_t parent_epoch);
void ss_xor_frame_destroy(SsXorFrame *f);
int  ss_xor_frame_apply(SsXorFrame *f, SsCarrier16 *slab, uint32_t idx, SsCarrier16 val);
void ss_xor_frame_unfold(SsXorFrame *f, SsCarrier16 *slab);

/* ── 14. N4 Full-H32 Dual-Slab (1.00x Scout / 2.00x Master) & N3a 0 B Trits ─ */

enum {
    SS_N3A_TRIT_BASE     = 0u, /* Immutable / base knowledge carrier */
    SS_N3A_TRIT_PROPOSED = 1u, /* Peer-proposed speculative carrier */
    SS_N3A_TRIT_VERIFIED = 2u  /* Quorum-verified & committed carrier */
};

/* Orthonormal 32-point Walsh-Hadamard transform (in place). */
void ss_fwht32(float v[32]);

/* Seals a 32-float weight/state block into dual Pass-H slabs:
 *   outer4[4]: 1.00x frozen scout slab carrying N3a trust_trit (0 B extra metadata)
 *   inner4[4]: 2.00x spectral residual master slab carrying (trust_trit + 1) % 3 */
void ss_n4_seal_block32(const float x[32], SsCarrier16 outer4[4], SsCarrier16 inner4[4],
                        uint32_t blk_id, uint32_t trust_trit, uint32_t key,
                        float qmax_o, float qmax_i, float exp_step);

/* Fail-closed authenticated decode of a 32-float N4 Full-H32 block.
 * use_inner == 0 decodes 1.00x outer scout slab only; use_inner != 0 adds 2.00x inner residual
 * and enforces N3a trit coupling. Returns 1 on authentic decode, 0 on rejection. */
int ss_n4_decode_block32(const SsCarrier16 outer4[4], const SsCarrier16 inner4[4],
                         uint32_t blk_id, uint32_t key, int use_inner, float exp_step,
                         float out32[32], uint32_t *trust_trit_out);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_UNIVERSAL_SUBSTRATE_H */
