#ifndef SOFTSPACE_T4_JIT_H
#define SOFTSPACE_T4_JIT_H

/*
 * Pure C11 T4 W^X JIT Screening Engine for softspace word-law operators
 *
 * Compiles 256-bit K-basis slab stage programs (`void op(uint32_t k[8])`) directly into
 * a bounded L1d W^X page (`mmap(PROT_READ|PROT_WRITE)` -> emit native x86_64/arm64 code ->
 * icache flush -> `mprotect(PROT_READ|PROT_EXEC)`), with a zero-allocation pure-C11
 * bytecode interpreter fallback on unsupported architectures.
 *
 * Strict invariants:
 *   - Never maps PROT_WRITE | PROT_EXEC simultaneously (strict W^X).
 *   - Zero hot-loop malloc (single mmap at init, single munmap at destroy).
 *   - L1d compile-time bounds enforced via _Static_assert.
 *   - Independent strict `cc -O3 -std=c11 -Wall -Wextra -Werror` DSO remains the final
 *     INV-003 promotion oracle.
 */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
#define SS_T4_STATIC_ASSERT(cond, msg) static_assert((cond), msg)
extern "C" {
#else
#define SS_T4_STATIC_ASSERT(cond, msg) _Static_assert((cond), msg)
#endif

#define SS_T4_SLAB_WORDS      8u
#define SS_T4_MAX_STAGES      16u
#define SS_T4_STAGE_PARAMS    10u
#define SS_T4_CODE_CAP        8192u   /* 8 KiB <= 16 KiB L1d hot tile */
#define SS_T4_PRIME_65521     65521u
#define SS_T4_PRIME_M31       0x7fffffffu

typedef enum {
    /* Original 12 basal word-law stage families */
    SS_T4_FAM_XOR_CONST         = 0,
    SS_T4_FAM_ADD_CONST         = 1,
    SS_T4_FAM_ROTL32            = 2,
    SS_T4_FAM_XORSHIFT_RIGHT    = 3,
    SS_T4_FAM_XORSHIFT_LEFT     = 4,
    SS_T4_FAM_MUL_ODD           = 5,
    SS_T4_FAM_PERMUTE           = 6,
    SS_T4_FAM_XOR_WORD          = 7,
    SS_T4_FAM_ADD_WORD          = 8,
    SS_T4_FAM_ADD64_PAIRS       = 9,
    SS_T4_FAM_ROTL64_PAIRS      = 10,
    SS_T4_FAM_SHL1_REDUCE       = 11,
    /* 4 extended lossless-settling stage families (total 16 -> 16 x 4 = 64-bit N5 root) */
    SS_T4_FAM_GF32_CLMUL_REDUCE = 12, /* params[0]=poly, params[1..8]=m[0..7] */
    SS_T4_FAM_ARX64_SPECK_MIX   = 13, /* params[0..3]=(a0,b0,k0_lo,k0_hi), params[4..7]=(a1,b1,k1_lo,k1_hi) */
    SS_T4_FAM_HILBERT3D_MORTON  = 14, /* params[0..7] in {0:id, 1:morton_enc, 2:morton_dec, 3:hilbert_enc, 4:hilbert_dec} */
    SS_T4_FAM_NTT_BUTTERFLY_MOD = 15, /* params[0]=mode(0:65521,1:M31), params[1]=stride(1|2|4), params[2..5]=w[0..3] */
    SS_T4_FAM_COUNT             = 16
} SsT4StageFamily;

typedef enum {
    SS_T4_BACKEND_INTERP = 0,
    SS_T4_BACKEND_X86_64 = 1,
    SS_T4_BACKEND_ARM64  = 2
} SsT4BackendKind;

typedef struct {
    uint32_t family;
    uint32_t flags;
    int32_t  params[SS_T4_STAGE_PARAMS];
} SsT4Stage;
SS_T4_STATIC_ASSERT(sizeof(SsT4Stage) == 48u, "SsT4Stage must be 48 B");

typedef struct {
    uint32_t  stage_count;
    uint32_t  reserved;
    SsT4Stage stages[SS_T4_MAX_STAGES];
} SsT4Program;
SS_T4_STATIC_ASSERT(sizeof(SsT4Program) <= 1024u, "SsT4Program must fit in 1 KiB");
SS_T4_STATIC_ASSERT(SS_T4_CODE_CAP <= 16384u, "T4 W^X arena code buffer must fit within 16 KiB L1d");

typedef void (*ss_t4_slab_fn)(uint32_t k[SS_T4_SLAB_WORDS]);

typedef struct {
    uint8_t        *code_page;
    size_t          code_cap;
    size_t          code_len;
    SsT4BackendKind backend;
    bool            is_exec;
    bool            wx_strict_enforced;
    SsT4Program     fallback_prog;
    uint64_t        compiles;
    uint64_t        evals;
} SsT4JitArena;

typedef struct {
    uint32_t vectors;
    uint32_t mismatches;
    uint64_t digest;
    double   compile_us;
    double   eval_us;
    SsT4BackendKind backend;
} SsT4ScreenVerdict;

typedef struct {
    int  vbad_caught;
    int  unfold_memcmp;
    int  restored_exact;
} SsT4VbadResult;

/* Arena lifecycle (zero hot-loop malloc: mmap once on init, munmap once on destroy) */
int  ss_t4_jit_init(SsT4JitArena *arena);
void ss_t4_jit_destroy(SsT4JitArena *arena);

/* Compile stage program under strict W^X (RW -> emit -> flush -> RX) */
int  ss_t4_jit_compile(SsT4JitArena *arena, const SsT4Program *prog);

/* Execute compiled operator on one 8-word slab (native W^X JIT or C11 fallback) */
void ss_t4_jit_eval(SsT4JitArena *arena, uint32_t k[SS_T4_SLAB_WORDS]);

/* Zero-alloc pure-C11 reference interpreter (exact parity oracle for JIT) */
void ss_t4_eval_interp(const SsT4Program *prog, uint32_t k[SS_T4_SLAB_WORDS]);

/* Compile once and screen a batch of (input, expected) 8-word slabs; computes FNV-1a 64 digest */
int  ss_t4_jit_screen_batch(SsT4JitArena *arena,
                            const SsT4Program *prog,
                            const uint32_t *inputs,
                            const uint32_t *expected,
                            uint32_t count,
                            SsT4ScreenVerdict *verdict);

/* Negative control: alter W^X code byte, confirm mismatch caught, involutory XOR unfold == 0 */
int  ss_t4_jit_vbad_unfold_test(SsT4JitArena *arena,
                                const SsT4Program *prog,
                                const uint32_t input[SS_T4_SLAB_WORDS],
                                SsT4VbadResult *out);

/* FNV-1a 64 digest over `count` 8-word slabs (little-endian), matching operatorGenesis.ts */
uint64_t ss_t4_vector_digest(const uint32_t *slabs, uint32_t count);

/* Backend name ("x86_64", "arm64", "interp") */
const char *ss_t4_backend_name(SsT4BackendKind backend);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_T4_JIT_H */
