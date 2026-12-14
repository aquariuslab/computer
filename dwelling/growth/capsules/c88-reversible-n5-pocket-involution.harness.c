#include <stdio.h>

#define N5P_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t n5p_t_rng = 0x9B05688C2B3E6C1Fu;
static uint32_t n5p_t_u32(void)
{
    uint64_t z = (n5p_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (uint32_t)((z ^ (z >> 31)) >> 32);
}

static int n5p_t_popcount_diff(const n5p_slab *a, const n5p_slab *b)
{
    const uint8_t *pa = (const uint8_t *)a, *pb = (const uint8_t *)b;
    int bits = 0;
    for (size_t i = 0; i < sizeof(n5p_slab); i++) {
        uint8_t d = pa[i] ^ pb[i];
        while (d) { d &= (uint8_t)(d - 1u); bits++; }
    }
    return bits;
}

int main(void)
{
    n5p_slab s, snap;
    n5p_patch stack[24];
    uint8_t plain[N5P_MAX_BYTES], ref[N5P_MAX_BYTES], rd[N5P_MAX_BYTES], wr[32];
    int total_commits = 0, total_carriers = 0, total_unwinds = 0, bit_flips_caught = 0;

    N5P_CHECK(n5p_selfcheck() == 0);

    /* 1. 40 seeded nested N5 speculative pocket sessions over a 448-byte (64-carrier) slab:
     *    head carriers 0..7 are read-only N2 weights; pockets live in bytes 56..447.
     *    Compare every read after every commit against a plaintext oracle, unwind in reverse, and
     *    assert 0 differing bits across the entire slab structure! */
    for (int sess = 0; sess < 40; sess++) {
        uint32_t key[4] = { n5p_t_u32(), n5p_t_u32(), n5p_t_u32(), n5p_t_u32() };
        for (int i = 0; i < N5P_MAX_BYTES; i++) plain[i] = (uint8_t)(n5p_t_u32() & 0xFFu);
        memcpy(ref, plain, N5P_MAX_BYTES);
        N5P_CHECK(n5p_seal_init(&s, plain, N5P_MAX_BYTES, 0x5345544Cu + (uint32_t)sess, 0u, key) == 0);
        N5P_CHECK(n5p_verify_slab(&s) == 0);
        snap = s;

        int depth = 8 + (sess % 16);
        for (int d = 0; d < depth; d++) {
            uint32_t off = 56u + (n5p_t_u32() % (N5P_MAX_BYTES - 56u - 20u));
            uint32_t len = 1u + (n5p_t_u32() % 20u);
            for (uint32_t j = 0; j < len; j++) wr[j] = (uint8_t)(n5p_t_u32() & 0xFFu);
            N5P_CHECK(n5p_commit_range(&s, (uint32_t)(d + 1), off, wr, len, &stack[d]) == 0);
            memcpy(ref + off, wr, len);
            /* O(changed) bound: at most ceil(len/7) + 1 carriers touched */
            int max_c = (int)((len + 6u) / 7u) + 1;
            N5P_CHECK(stack[d].n_entries >= 1 && stack[d].n_entries <= max_c);
            total_commits++;
            total_carriers += stack[d].n_entries;
            /* N2 head carriers 0..7 are untouched bit for bit */
            N5P_CHECK(memcmp(s.c, snap.c, 8 * sizeof(n5p_carrier)) == 0);
            N5P_CHECK(n5p_verify_slab(&s) == 0);
            N5P_CHECK(n5p_read_range(&s, 0u, N5P_MAX_BYTES, rd) == 0 && memcmp(rd, ref, N5P_MAX_BYTES) == 0);
        }

        /* Unwind all speculative patches in reverse order: 0 leaked bits! */
        for (int d = depth - 1; d >= 0; d--) {
            N5P_CHECK(n5p_toggle_patch(&s, &stack[d]) == 0);
            total_unwinds++;
        }
        N5P_CHECK(n5p_t_popcount_diff(&s, &snap) == 0);
        N5P_CHECK(n5p_verify_slab(&s) == 0);

        /* Re-apply forward again (involution works both ways!) */
        for (int d = 0; d < depth; d++) N5P_CHECK(n5p_toggle_patch(&s, &stack[d]) == 0);
        N5P_CHECK(n5p_verify_slab(&s) == 0);
        N5P_CHECK(n5p_read_range(&s, 0u, N5P_MAX_BYTES, rd) == 0 && memcmp(rd, ref, N5P_MAX_BYTES) == 0);
    }

    /* 2. Exhaustive single-bit tamper audit across all 128 bits of 8 carriers + aggregate tag. */
    uint32_t tkey[4] = { 0xCAFEBABEu, 0xDEADBEEFu, 0x13579BDFu, 0x2468ACE0u };
    N5P_CHECK(n5p_seal_init(&s, plain, 56u, 0x12345678u, 7u, tkey) == 0);
    for (int ci = 0; ci < 8; ci++) {
        for (int w = 0; w < 4; w++) {
            for (int b = 0; b < 32; b++) {
                s.c[ci].w[w] ^= (uint32_t)1 << b;
                N5P_CHECK(n5p_verify_slab(&s) != 0);
                s.c[ci].w[w] ^= (uint32_t)1 << b;
                bit_flips_caught++;
            }
        }
    }
    /* negative_control: altered aggregate tag, swapped carriers, wrong-epoch toggle refused. */
    s.agg_tag ^= 1u;
    N5P_CHECK(n5p_verify_slab(&s) == -3);
    s.agg_tag ^= 1u;
    n5p_carrier tmp = s.c[0]; s.c[0] = s.c[1]; s.c[1] = tmp;
    N5P_CHECK(n5p_verify_slab(&s) == -2);
    tmp = s.c[0]; s.c[0] = s.c[1]; s.c[1] = tmp;
    N5P_CHECK(n5p_verify_slab(&s) == 0);
    n5p_patch bad_p;
    N5P_CHECK(n5p_commit_range(&s, 8u, 10u, wr, 4u, &bad_p) == 0);
    bad_p.old_epoch = 99u; bad_p.new_epoch = 100u;
    N5P_CHECK(n5p_toggle_patch(&s, &bad_p) == -2);

    /* 3. Composition port checks. */
    double px[32], y1[N5P_PORT_K], y2[N5P_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(n5p_t_u32() % 2001u) - 1000) / 1000.0;
        N5P_CHECK(n5p_port(px, 32, y1, N5P_PORT_K) == N5P_PORT_K && n5p_port(px, 32, y2, N5P_PORT_K) == N5P_PORT_K);
        for (int i = 0; i < N5P_PORT_K; i++) N5P_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        N5P_CHECK(y1[4] == 0.0 && y1[5] == 1.0 && y1[6] == 1.0);
    }
    N5P_CHECK(n5p_port(px, 2, y1, 3) == 3 && n5p_port(NULL, 2, y1, 3) == -1 && n5p_port(px, 0, y1, 3) == -1);

    printf("n5-pocket-involution: 40 nested sessions (%d O(changed) commits touching %d carriers, %d unwound with 0 leaked bits), %d single-bit alterations, carrier swaps and wrong-epoch toggles refused PASS\n",
           total_commits, total_carriers, total_unwinds, bit_flips_caught);
    return 0;
}
