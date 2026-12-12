#ifndef SOFTSPACE_CT_H
#define SOFTSPACE_CT_H

/*
 * softspace constant-time boundary primitives (freestanding C11, header-only).
 *
 * Shared by softspace_universal_substrate.c and softspace_kfield.c:
 *   ss_ct_diff_acc    branchless byte-difference accumulator (no data-dependent branch or index)
 *   ss_ct_memeq_impl  constant-time equality with a redundant complemented second pass
 *                     (glitch check: both passes must agree before 1 is returned)
 *   ss_secure_zero_impl  volatile scrubbing the optimizer keeps
 *
 * Running time depends on the length only, never on the position or value of a difference.
 */

#include <stddef.h>
#include <stdint.h>

/* OR-accumulates a[i] ^ b[i] over the full length. Returns 0 iff the ranges are equal. */
static inline uint32_t ss_ct_diff_acc(const uint8_t *a, const uint8_t *b, size_t n) {
    volatile uint32_t acc = 0;
    for (size_t i = 0; i < n; ++i) {
        acc |= (uint32_t)(a[i] ^ b[i]);
    }
    return acc;
}

/* Maps 0 -> 1 and any nonzero 8-bit accumulator -> 0 without a branch. */
static inline uint32_t ss_ct_is_zero8(uint32_t acc) {
    return ((acc & 0xffu) - 1u) >> 31;
}

/* Returns 1 iff a[0..n) == b[0..n). Two independent passes (plain and complemented, opposite
 * direction) must agree; a single skipped or corrupted pass yields 0 (fail-closed). */
static inline int ss_ct_memeq_impl(const void *pa, const void *pb, size_t n) {
    const uint8_t *a = (const uint8_t *)pa;
    const uint8_t *b = (const uint8_t *)pb;
    volatile uint32_t pass1 = ss_ct_is_zero8(ss_ct_diff_acc(a, b, n));
    volatile uint32_t inv = 0;
    for (size_t i = n; i > 0; --i) {
        inv |= (uint32_t)((uint8_t)~a[i - 1] ^ (uint8_t)~b[i - 1]);
    }
    volatile uint32_t pass2 = ss_ct_is_zero8(inv);
    uint32_t p1 = pass1, p2 = pass2;
    return (int)(p1 & p2 & (uint32_t)(p1 == p2));
}

/* Overwrites n bytes with zero through a volatile pointer so the store survives optimization. */
static inline void ss_secure_zero_impl(void *p, size_t n) {
    volatile uint8_t *v = (volatile uint8_t *)p;
    for (size_t i = 0; i < n; ++i) v[i] = 0u;
}

#endif /* SOFTSPACE_CT_H */
