#include <stdio.h>

#define MPO_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t mpo_t_rng = 0x510E527FADE682D1u;
static uint32_t mpo_t_u32(void)
{
    uint64_t z = (mpo_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (uint32_t)((z ^ (z >> 31)) >> 32);
}

int main(void)
{
    static mtf_flock f1, f2;
    mpo_optical_field of1, of2;
    double ext[3] = { 0.42, 0.16, 0.09 };
    double worst_parseval = 0.0, worst_perm = 0.0, worst_inv = 0.0;
    int flocks_tested = 0;

    MPO_CHECK(mpo_selfcheck() == 0);

    /* 1. 25 seeded flocks (32..96 birds): step dynamics, check exact Parseval L2 conservation,
     *    H_32 involution (applying H_32 twice recovers bins), strict energy-bounded Fresnel/Beer-Lambert,
     *    and exact invariance under arbitrary bird index permutation! */
    for (int trial = 0; trial < 25; trial++) {
        int nb = 32 + (trial % 5) * 16;
        uint64_t seed = ((uint64_t)mpo_t_u32() << 32) | (uint64_t)mpo_t_u32() | 1u;
        MPO_CHECK(mtf_init(&f1, nb, seed) == 0);
        for (int s = 0; s < 30; s++) MPO_CHECK(mtf_step(&f1) == 0);

        /* Permute all birds in f2 by a Fisher-Yates shuffle of f1 */
        f2 = f1;
        int perm[MTF_MAX_BIRDS];
        for (int i = 0; i < nb; i++) perm[i] = i;
        for (int i = nb - 1; i > 0; i--) {
            int j = (int)(mpo_t_u32() % (uint32_t)(i + 1));
            int tmp = perm[i]; perm[i] = perm[j]; perm[j] = tmp;
        }
        for (int i = 0; i < nb; i++) {
            for (int k = 0; k < 3; k++) {
                f2.pos[k][i] = f1.pos[k][perm[i]];
                f2.vel[k][i] = f1.vel[k][perm[i]];
            }
        }
        f2.binned = 0;

        double ior = 1.0 + 0.1 * (double)(trial % 15);
        double depth = 0.25 * (double)(trial % 8);
        MPO_CHECK(mpo_project_flock(&f1, ior, depth, ext, &of1) == 0);
        MPO_CHECK(mpo_project_flock(&f2, ior, depth, ext, &of2) == 0);

        /* Parseval conservation */
        double perr = fabs(of1.spec_energy - of1.bin_energy) / (of1.bin_energy + 1e-15);
        if (perr > worst_parseval) worst_parseval = perr;
        MPO_CHECK(perr < 1e-12);

        /* Exact permutation invariance across all 32 H_32 spectral modes */
        for (int k = 0; k < MPO_MODES; k++) {
            double de = fabs(of1.spectrum[k] - of2.spectrum[k]);
            if (de > worst_perm) worst_perm = de;
            MPO_CHECK(de < 1e-13);
        }

        /* H_32 involution check via direct matrix oracle (-1)^popcount(i & j) / sqrt(32) */
        for (int i = 0; i < MPO_MODES; i++) {
            double back = 0.0;
            for (int j = 0; j < MPO_MODES; j++) {
                int bits = i & j, par = 0;
                for (; bits; bits >>= 1) par ^= bits & 1;
                back += (par ? -1.0 : 1.0) * of1.spectrum[j];
            }
            back /= sqrt(32.0);
            double ie = fabs(back - of1.bins[i]);
            if (ie > worst_inv) worst_inv = ie;
            MPO_CHECK(ie < 1e-12);
        }

        /* Fresnel + Beer-Lambert passive energy conservation: 0 <= R + T_c <= 1 */
        MPO_CHECK(of1.fresnel_r >= 0.0 && of1.fresnel_r <= 1.0);
        for (int c = 0; c < 3; c++) {
            MPO_CHECK(of1.transmit_rgb[c] >= 0.0 && of1.fresnel_r + of1.transmit_rgb[c] <= 1.0 + 1e-12);
        }
        /* At vacuum ior = 1.0, Fresnel reflectance must be identically 0 */
        if (ior == 1.0) MPO_CHECK(fabs(of1.fresnel_r) < 1e-15);
        flocks_tested++;
    }

    /* 2. negative_control: sub-unity IOR (< 1.0), negative path length, and negative extinction refused. */
    double bad_ext[3] = { 0.1, -0.05, 0.1 };
    MPO_CHECK(mpo_project_flock(&f1, 0.99, 1.0, ext, &of1) == -1);
    MPO_CHECK(mpo_project_flock(&f1, 1.5, -0.1, ext, &of1) == -1);
    MPO_CHECK(mpo_project_flock(&f1, 1.5, 1.0, bad_ext, &of1) == -1);

    /* 3. Composition port checks. */
    double px[32], y1[MPO_PORT_K], y2[MPO_PORT_K];
    for (int t = 0; t < 16; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(mpo_t_u32() % 2001u) - 1000) / 1000.0;
        MPO_CHECK(mpo_port(px, 32, y1, MPO_PORT_K) == MPO_PORT_K && mpo_port(px, 32, y2, MPO_PORT_K) == MPO_PORT_K);
        for (int i = 0; i < MPO_PORT_K; i++) MPO_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        MPO_CHECK(y1[0] == 32.0 && y1[7] == 1.0);
    }
    MPO_CHECK(mpo_port(px, 2, y1, 3) == 3 && mpo_port(NULL, 2, y1, 3) == -1 && mpo_port(px, 0, y1, 3) == -1);

    printf("murmuration-optics: %d flocks projected to H32 caustics (Parseval err %.1e, permutation invariance %.1e, H32 matrix inverse %.1e), passive Fresnel/Beer-Lambert bounded, unphysical optics refused PASS\n",
           flocks_tested, worst_parseval, worst_perm, worst_inv);
    return 0;
}
