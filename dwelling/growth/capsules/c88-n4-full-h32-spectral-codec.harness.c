#include <stdio.h>

#define N4C_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t n4c_t_state = 0x243F6A8885A308D3u;
static uint32_t n4c_t_rand(void)
{
    n4c_t_state ^= n4c_t_state << 13; n4c_t_state ^= n4c_t_state >> 7; n4c_t_state ^= n4c_t_state << 17;
    return (uint32_t)(n4c_t_state >> 32);
}
/* A bell-shaped weight (sum of twelve uniforms), exact in binary. */
static float n4c_t_weight(void)
{
    int s = 0;
    for (int i = 0; i < 12; i++) s += (int)(n4c_t_rand() % 4096u);
    return (float)(s - 6 * 4095) / 4096.0f * 0.02f;
}
/* The inputs the reference vectors were made from. */
static float n4c_t_input(uint32_t block, int i, int kind)
{
    uint32_t h = (block * 2654435761u) ^ ((uint32_t)i * 0x85EBCA6Bu) ^ 0x1234567u;
    h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12; h *= 0x297A2D39u; h ^= h >> 15;
    if (kind == 1) return (float)((int)(h % 2001u) - 1000) / 4096.0f;
    return i == 5 ? 0.75f : 0.0f;
}

/* Reference vectors: the NeonMath organ (e50e352) seal_weights_n4 and decode_weights_n4, built
 * as its Makefile builds them (ISO C11, no contraction), epoch 37, on the inputs n4c_t_input makes. */
typedef struct { uint32_t block; int kind; uint32_t carriers[32], full[32], scout[32]; } n4c_t_vector;
static const n4c_t_vector n4c_t_organ[3] = {
    { 0u, 1,
      {
        0x3F7A0B98u, 0x3F117252u, 0x3F001389u, 0x372EEE34u, 0x3F576426u, 0x3F07B7D4u, 0x3F000C90u, 0xBF21E6AEu,
        0x3F4976C4u, 0x3F2DD4CBu, 0x3F001338u, 0xDC1ED62Eu, 0x3F02EFDAu, 0x3F4F96F2u, 0x3F00124Cu, 0x6270E105u,
        0x3F088754u, 0x3F7090EAu, 0x3F0006B6u, 0x157D6315u, 0x3F0B4101u, 0x3F7EBEFAu, 0x3F001330u, 0x7DC8D601u,
        0x3F1897EAu, 0x3F42F28Bu, 0x3F00292Cu, 0xF8A6BF6Eu, 0x3F3780E2u, 0x3F49FCB1u, 0x3F000258u, 0x2700EE1Du,
      },
      {
        0xBDB9764Cu, 0xBE6E7E24u, 0xBDA7E385u, 0xBD0EE2C1u, 0xBE74B228u, 0x3E7032E5u, 0xBD2531F6u, 0x3E0CF977u,
        0x3E43750Au, 0x3E2AC126u, 0xBD917F5Bu, 0x3DF48F58u, 0xBDD4FAB7u, 0x3E29F77Bu, 0x3CD5B11Eu, 0xBDB0823Eu,
        0xBE30AF87u, 0x3CBBA09Du, 0xBE688DBEu, 0xBE3F5059u, 0x3DC88EABu, 0xBE5384FBu, 0xBD82F243u, 0xBE588A49u,
        0x3DE87CA5u, 0x3E27376Fu, 0xBE24403Eu, 0x3D4C52C2u, 0xBDFC0294u, 0x3C842704u, 0xBD75E783u, 0x3DAD18BDu,
      },
      {
        0xBDB94464u, 0xBE6D1441u, 0xBDA66D28u, 0xBD10720Fu, 0xBE767FDEu, 0x3E6D1441u, 0xBD1D018Cu, 0x3E0EE021u,
        0x3E411E11u, 0x3E24DB3Au, 0xBD8D4E31u, 0x3DF811CDu, 0xBDCC1B9Bu, 0x3E2B22F8u, 0x3CEEA635u, 0xBDACB4E6u,
        0xBE316AB6u, 0x3CBC6848u, 0xBE66CC84u, 0xBE411E0Fu, 0x3DC5D3DDu, 0xBE53F54Cu, 0xBD74EDEEu, 0xBE53F54Au,
        0x3DEB8252u, 0x3E27FF18u, 0xBE21B75Bu, 0x3D4F3F7Bu, 0xBDFE598Cu, 0x3C6216C4u, 0xBD74EDF1u, 0x3DACB4E7u,
      } },
    { 7u, 2,
      {
        0x3F4F396Au, 0x3F26E05Au, 0x3F001728u, 0x3F3BC4CDu, 0x3F045D07u, 0x3F0C2DEBu, 0x3F000D81u, 0xFF329615u,
        0x3F4BAC08u, 0x3F0745D2u, 0x3F0017CAu, 0x30E09C0Cu, 0x3F68C669u, 0x3F05E073u, 0x3F00110Bu, 0xFBA34321u,
        0x3F4AC135u, 0x3F5ACF99u, 0x3F001255u, 0x8617A470u, 0x3F024AE6u, 0x3F77DD54u, 0x3F002204u, 0x0478EEE2u,
        0x3F35B457u, 0x3F0CAA10u, 0x3F0002B4u, 0xA10D1CB7u, 0x3F6D3E08u, 0x3F1DA9CCu, 0x3F0011E5u, 0xE25A76BCu,
      },
      {
        0x00000000u, 0x00000000u, 0x80000000u, 0x00000000u, 0x00000000u, 0x3F3FFFFFu, 0x00000000u, 0x00000000u,
        0x00000000u, 0x00000000u, 0x00000000u, 0x80000000u, 0x00000000u, 0x00000000u, 0x00000000u, 0x80000000u,
        0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x00000000u, 0x80000000u, 0x80000000u,
        0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x00000000u, 0x80000000u,
      },
      {
        0x00000000u, 0x00000000u, 0x80000000u, 0x00000000u, 0x00000000u, 0x3F3FFFFFu, 0x00000000u, 0x00000000u,
        0x00000000u, 0x00000000u, 0x00000000u, 0x80000000u, 0x00000000u, 0x00000000u, 0x00000000u, 0x80000000u,
        0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x00000000u, 0x80000000u, 0x80000000u,
        0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x80000000u, 0x00000000u, 0x80000000u,
      } },
    { 1000u, 1,
      {
        0x3F66F10Du, 0x3F621EC0u, 0x3F001AE2u, 0x61C39F87u, 0x3F73A750u, 0x3F5CA910u, 0x3F000A09u, 0xF80CD0D8u,
        0x3F19D3EDu, 0x3F5FE52Eu, 0x3F001985u, 0x8C80D0C6u, 0x3F143DCCu, 0x3F37F9F2u, 0x3F00135Au, 0xC5B3C73Eu,
        0x3F21D7A6u, 0x3F1F2943u, 0x3F00152Fu, 0x59BF38CFu, 0x3F1DF5D7u, 0x3F0A87F0u, 0x3F00208Au, 0xD6950AF0u,
        0x3F3C442Au, 0x3F509BB2u, 0x3F00099Fu, 0x9BF14DB8u, 0x3F7FA224u, 0x3F2C2950u, 0x3F00134Eu, 0xC4A6F280u,
      },
      {
        0xBCBA4247u, 0xBE35C0E3u, 0xBE720526u, 0x3E3401C9u, 0xBE20099Au, 0x3B6ED786u, 0xB9789A70u, 0xBC4019E2u,
        0xBDDB734Du, 0x3D5768C3u, 0x3D896F40u, 0x3E35B85Eu, 0xBDC5161Fu, 0x3E029163u, 0xBDDEF088u, 0xBE661894u,
        0xBE0CBEDAu, 0x3DDC7AFCu, 0x3DA78D5Du, 0xBE4ACA3Eu, 0x3E617120u, 0x3DA8950Au, 0xBBED5697u, 0xBE136F97u,
        0x3D4EBF43u, 0x3C948642u, 0x3DD71E8Fu, 0xBE0A39C1u, 0x3E256684u, 0x3DE121F0u, 0x3CC03603u, 0xBE71C2FAu,
      },
      {
        0xBCB1BAD4u, 0xBE37C9EEu, 0xBE7460E5u, 0x3E2FB5CDu, 0xBE1F8D8Bu, 0x3B0141E7u, 0xBB01421Fu, 0xBC916A52u,
        0xBDE63DABu, 0x3D5A1F7Bu, 0x3D8D6043u, 0x3E33BFDDu, 0xBDC5ED28u, 0x3E075128u, 0xBDE63DADu, 0xBE6842B5u,
        0xBE0B5B38u, 0x3DD61567u, 0x3DADB0C5u, 0xBE4BFC41u, 0x3E602E92u, 0x3D9D8882u, 0xBC21929Cu, 0xBE177969u,
        0x3D49F737u, 0x3CB1BAD6u, 0x3DDE298Bu, 0xBE0B5B39u, 0x3E1F8D8Bu, 0x3DD61567u, 0x3CD20B5Cu, 0xBE7460E5u,
      } },
};

int main(void)
{
    float w[32], full[32], scout[32], again[32];
    n4c_carrier outer[4], inner[4], outer2[4], inner2[4];
    uint32_t epoch = 0;

    N4C_CHECK(n4c_selfcheck() == 0);

    /* Byte for byte what the organ writes, and bit for bit what it reads back, at both precisions. */
    for (int b = 0; b < 3; b++) {
        const n4c_t_vector *ref = &n4c_t_organ[b];
        for (int i = 0; i < 32; i++) w[i] = n4c_t_input(ref->block, i, ref->kind);
        n4c_seal(w, ref->block, 37u, outer, inner);
        N4C_CHECK(memcmp(outer, ref->carriers, 64) == 0 && memcmp(inner, ref->carriers + 16, 64) == 0);
        N4C_CHECK(n4c_open(outer, inner, ref->block, full, &epoch) == 0 && epoch == 37u && memcmp(full, ref->full, 128) == 0);
        N4C_CHECK(n4c_open(outer, NULL, ref->block, scout, NULL) == 0 && memcmp(scout, ref->scout, 128) == 0);
    }

    /* 1024 seeded blocks: master and scout signal-to-noise, and re-encoding what was decoded. */
    double signal = 0.0, noise_full = 0.0, noise_scout = 0.0, worst_full = 1e9, low_scout = 1e9, high_scout = 0.0, drift = 0.0;
    for (int t = 0; t < 1024; t++) {
        double s = 0.0, ef = 0.0, es = 0.0, top = 0.0;
        for (int i = 0; i < 32; i++) w[i] = n4c_t_weight();
        n4c_seal(w, (uint32_t)t * 977u, (uint32_t)t, outer, inner);
        N4C_CHECK(n4c_open(outer, inner, (uint32_t)t * 977u, full, &epoch) == 0 && epoch == ((uint32_t)t & 63u));
        N4C_CHECK(n4c_open(outer, NULL, (uint32_t)t * 977u, scout, NULL) == 0);
        for (int i = 0; i < 32; i++) {
            double df = (double)full[i] - (double)w[i], ds = (double)scout[i] - (double)w[i];
            s += (double)w[i] * (double)w[i]; ef += df * df; es += ds * ds;
            if (fabs((double)w[i]) > top) top = fabs((double)w[i]);
        }
        signal += s; noise_full += ef; noise_scout += es;
        double db_full = 10.0 * log10(s / ef), db_scout = 10.0 * log10(s / es);
        if (db_full < worst_full) worst_full = db_full;
        if (db_scout < low_scout) low_scout = db_scout;
        if (db_scout > high_scout) high_scout = db_scout;
        /* sealing the decoded block again moves no weight by more than 2^-18 of the block's largest */
        n4c_seal(full, (uint32_t)t * 977u, (uint32_t)t, outer2, inner2);
        N4C_CHECK(n4c_open(outer2, inner2, (uint32_t)t * 977u, again, NULL) == 0);
        for (int i = 0; i < 32; i++) {
            double d = fabs((double)again[i] - (double)full[i]) / top;
            if (d > drift) drift = d;
        }
    }
    double snr_full = 10.0 * log10(signal / noise_full), snr_scout = 10.0 * log10(signal / noise_scout);
    N4C_CHECK(snr_full >= 68.0 && worst_full >= 60.0 && snr_scout >= 30.0 && snr_scout <= 37.0 && low_scout >= 28.0 && high_scout <= 42.0);
    N4C_CHECK(drift < 1.0 / 262144.0);

    /* Every one of the 1024 single-bit alterations of a block's eight carriers is caught, by
     * exactly the carrier that was altered. */
    int flips = 0;
    for (int t = 0; t < 8; t++) {
        for (int i = 0; i < 32; i++) w[i] = n4c_t_weight();
        n4c_seal(w, 4096u + (uint32_t)t, 5u, outer, inner);
        for (int bit = 0; bit < 1024; bit++) {
            n4c_carrier *side = bit < 512 ? outer : inner;
            uint32_t *word = &side[(bit % 512) / 128].c[(bit % 128) / 32];
            *word ^= (uint32_t)1 << (bit % 32);
            N4C_CHECK(n4c_open(outer, inner, 4096u + (uint32_t)t, full, NULL) == 1);
            *word ^= (uint32_t)1 << (bit % 32);
            flips++;
        }
        N4C_CHECK(n4c_open(outer, inner, 4096u + (uint32_t)t, full, NULL) == 0);
        /* negative_control: the right carriers under another block index, or in another slot, fail. */
        N4C_CHECK(n4c_open(outer, inner, 4097u + (uint32_t)t, full, NULL) == 8);
        n4c_carrier keep = outer[0];
        outer[0] = outer[1]; outer[1] = keep;
        N4C_CHECK(n4c_open(outer, inner, 4096u + (uint32_t)t, full, NULL) == 2);
        N4C_CHECK(n4c_open(inner, outer, 4096u + (uint32_t)t, full, NULL) == 2);
    }

    /* The epoch rides in the four outer trits at no cost in bytes: all 64 values come back. */
    for (uint32_t e = 0; e < 64u; e++) {
        n4c_seal(w, 31u, e, outer, inner);
        N4C_CHECK(n4c_open(outer, inner, 31u, full, &epoch) == 0 && epoch == e);
    }
    /* A silent block (all zero) seals and opens to exactly zero. */
    memset(w, 0, sizeof(w));
    n4c_seal(w, 3u, 1u, outer, inner);
    N4C_CHECK(n4c_open(outer, inner, 3u, full, NULL) == 0);
    for (int i = 0; i < 32; i++) N4C_CHECK(full[i] == 0.0f);

    /* The invariant shared with the reversible H_32 core: the normalised transform is its own
     * inverse, keeps the energy, and equals the matrix (-1)^popcount(i & j) / sqrt(32). */
    double worst_back = 0.0, worst_matrix = 0.0, worst_energy = 0.0;
    for (int t = 0; t < 200; t++) {
        float v[32];
        double e0 = 0.0, e1 = 0.0;
        for (int i = 0; i < 32; i++) { w[i] = n4c_t_weight() * 40.0f; v[i] = w[i]; e0 += (double)w[i] * (double)w[i]; }
        n4c_wht32(v);
        for (int i = 0; i < 32; i++) {
            double want = 0.0;
            for (int j = 0; j < 32; j++) {
                int bits = i & j, parity = 0;
                for (; bits; bits >>= 1) parity ^= bits & 1;
                want += (parity ? -1.0 : 1.0) * (double)w[j];
            }
            want /= sqrt(32.0);
            if (fabs((double)v[i] - want) > worst_matrix) worst_matrix = fabs((double)v[i] - want);
            e1 += (double)v[i] * (double)v[i];
        }
        if (fabs(e1 / e0 - 1.0) > worst_energy) worst_energy = fabs(e1 / e0 - 1.0);
        n4c_wht32(v);
        for (int i = 0; i < 32; i++) if (fabs((double)v[i] - (double)w[i]) > worst_back) worst_back = fabs((double)v[i] - (double)w[i]);
    }
    N4C_CHECK(worst_back < 2e-6 && worst_matrix < 2e-6 && worst_energy < 1e-5);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[N4C_PORT_K], y2[N4C_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)((int)(n4c_t_rand() % 2001u) - 1000) / 1000.0;
    N4C_CHECK(n4c_port(x, 32, y1, N4C_PORT_K) == N4C_PORT_K && n4c_port(x, 32, y2, N4C_PORT_K) == N4C_PORT_K);
    for (int i = 0; i < N4C_PORT_K; i++) N4C_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
    N4C_CHECK(y1[0] == 0.0 && y1[8] == 1.0 && y1[9] == 8.0 && y1[1] >= 0.0 && y1[1] <= 63.0);
    x[7] = -44.25;
    N4C_CHECK(n4c_port(x, 32, y2, 5) == 5 && n4c_port(x, 0, y2, 5) == -1 && n4c_port(NULL, 32, y2, 5) == -1);

    printf("n4-codec: 3 organ blocks reproduced byte for byte and decoded bit for bit, master %.2f dB (worst block %.2f), scout %.2f dB (blocks %.2f to %.2f) over 1024 blocks, re-encoding drift %.1e of the block peak, %d single-bit alterations each caught by one carrier, 64 epochs carried in the trits, transform its own inverse to %.1e PASS\n",
           snr_full, worst_full, snr_scout, low_scout, high_scout, drift, flips, worst_back);
    return 0;
}
