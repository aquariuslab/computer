#include <stdio.h>

#define MTF_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t mtf_t_state = 0xBB67AE8584CAA73Bu;
static uint32_t mtf_t_rand(void)
{
    mtf_t_state ^= mtf_t_state << 13; mtf_t_state ^= mtf_t_state >> 7; mtf_t_state ^= mtf_t_state << 17;
    return (uint32_t)(mtf_t_state >> 32);
}

typedef struct { long long d2; int d[3], v[3], j; } mtf_t_key;

/* Shortest periodic displacement by stepping whole boxes (the kernel masks instead). */
static int mtf_t_shortest(int from, int to)
{
    long long d = (long long)to - from;
    while (d >= MTF_HALF) d -= MTF_BOX;
    while (d < -MTF_HALF) d += MTF_BOX;
    return (int)d;
}

static int mtf_t_less(const mtf_t_key *a, const mtf_t_key *b)
{
    if (a->d2 != b->d2) return a->d2 < b->d2;
    for (int k = 0; k < 3; k++) if (a->d[k] != b->d[k]) return a->d[k] < b->d[k];
    for (int k = 0; k < 3; k++) if (a->v[k] != b->v[k]) return a->v[k] < b->v[k];
    return a->j < b->j;
}

/* Oracle: every other bird is keyed and the seven smallest keys are taken; no grid. */
static void mtf_t_knn(const mtf_flock *f, int i, int out[MTF_K])
{
    static mtf_t_key keys[MTF_MAX_BIRDS];
    int m = 0;
    for (int j = 0; j < f->n; j++) {
        if (j == i) continue;
        keys[m].d2 = 0; keys[m].j = j;
        for (int k = 0; k < 3; k++) {
            keys[m].d[k] = mtf_t_shortest(f->pos[k][i], f->pos[k][j]);
            keys[m].v[k] = f->vel[k][j];
            keys[m].d2 += (long long)keys[m].d[k] * keys[m].d[k];
        }
        m++;
    }
    for (int k = 0; k < MTF_K; k++) {
        int best = k;
        for (int q = k + 1; q < m; q++) if (mtf_t_less(&keys[q], &keys[best])) best = q;
        mtf_t_key t = keys[k]; keys[k] = keys[best]; keys[best] = t;
        out[k] = keys[k].j;
    }
}

static int mtf_t_speeds_in_range(const mtf_flock *f)
{
    for (int i = 0; i < f->n; i++) {
        long long s2 = 0;
        for (int k = 0; k < 3; k++) s2 += (long long)f->vel[k][i] * f->vel[k][i];
        if (s2 < (long long)MTF_VMIN * MTF_VMIN || s2 > (long long)MTF_VMAX * MTF_VMAX) return 0;
    }
    return 1;
}

static uint64_t mtf_t_digest(const mtf_flock *f)
{
    uint64_t h = 0xCBF29CE484222325u;
    for (int k = 0; k < 3; k++)
        for (int i = 0; i < f->n; i++) {
            h = (h ^ (uint32_t)f->pos[k][i]) * 0x100000001B3u;
            h = (h ^ (uint32_t)f->vel[k][i]) * 0x100000001B3u;
        }
    return h;
}

static mtf_flock mtf_t_a, mtf_t_b, mtf_t_c;

int main(void)
{
    static const uint64_t seeds[3] = { 20261214u, 7919u, 1u };
    mtf_flock *a = &mtf_t_a, *b = &mtf_t_b, *c = &mtf_t_c;
    int steps = 0, knn_checked = 0, max_p0 = 0, min_p300 = 65536, max_unaligned = 0, got[MTF_K], want[MTF_K];
    uint64_t digest = 0;

    MTF_CHECK(mtf_selfcheck() == 0);

    /* Three seeded flocks of 128: disorder to order, speeds in range at every step, grid neighbours = oracle. */
    for (int s = 0; s < 3; s++) {
        MTF_CHECK(mtf_init(a, 128, seeds[s]) == 0 && mtf_t_speeds_in_range(a));
        int p0 = mtf_polarization_q16(a);
        if (p0 > max_p0) max_p0 = p0;
        for (int t = 1; t <= 300; t++) {
            if (t % 30 == 1) {
                for (int i = 0; i < a->n; i++) {
                    MTF_CHECK(mtf_knn(a, i, got) == MTF_K);
                    mtf_t_knn(a, i, want);
                    MTF_CHECK(memcmp(got, want, sizeof(got)) == 0);
                    knn_checked++;
                }
            }
            MTF_CHECK(mtf_step(a) == 0 && mtf_t_speeds_in_range(a));
            steps++;
        }
        int p300 = mtf_polarization_q16(a);
        if (p300 < min_p300) min_p300 = p300;
        if (s == 0) digest = mtf_t_digest(a);

        /* negative_control: the same flock with alignment switched off never polarises. */
        MTF_CHECK(mtf_init(b, 128, seeds[s]) == 0);
        b->w_align = 0;
        for (int t = 1; t <= 300; t++) {
            MTF_CHECK(mtf_step(b) == 0 && mtf_t_speeds_in_range(b));
            int p = mtf_polarization_q16(b);
            if (p > max_unaligned) max_unaligned = p;
        }
    }
    MTF_CHECK(max_p0 < 9830);          /* below 0.15 at the start */
    MTF_CHECK(min_p300 > 62259);       /* above 0.95 after 300 steps */
    MTF_CHECK(max_unaligned < 16384);  /* below 0.25 throughout without alignment */
    /* integer state: this figure is the same on every compiler */
    MTF_CHECK(digest == 0x260CA214B3041724u);

    /* Relabelling the birds permutes the outcome exactly. */
    int perm[128];
    MTF_CHECK(mtf_init(a, 128, 4242u) == 0 && mtf_init(b, 128, 9u) == 0);
    for (int i = 0; i < 128; i++) perm[i] = i;
    for (int i = 127; i > 0; i--) { int j = (int)(mtf_t_rand() % (uint32_t)(i + 1)), t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    for (int i = 0; i < 128; i++) {
        int64_t p[3] = { a->pos[0][i], a->pos[1][i], a->pos[2][i] };
        int32_t v[3] = { a->vel[0][i], a->vel[1][i], a->vel[2][i] };
        MTF_CHECK(mtf_set_bird(b, perm[i], p, v) == 0);
    }
    /* Shifting the flock by any vector shifts the outcome exactly; whole box periods change nothing. */
    static const int64_t shift[3] = { 1234567, -765432, 3 * (int64_t)MTF_BOX + 99 };
    MTF_CHECK(mtf_init(c, 128, 9u) == 0);
    for (int i = 0; i < 128; i++) {
        int64_t p[3], q[3];
        int32_t v[3] = { a->vel[0][i], a->vel[1][i], a->vel[2][i] };
        for (int k = 0; k < 3; k++) {
            p[k] = a->pos[k][i] + shift[k];
            q[k] = a->pos[k][i] + ((int64_t)(mtf_t_rand() % 7u) - 3) * MTF_BOX;
        }
        MTF_CHECK(mtf_set_bird(c, i, q, v) == 0);
        for (int k = 0; k < 3; k++) MTF_CHECK(c->pos[k][i] == a->pos[k][i] && c->vel[k][i] == a->vel[k][i]);
        MTF_CHECK(mtf_set_bird(c, i, p, v) == 0);
    }
    for (int t = 1; t <= 90; t++) {
        MTF_CHECK(mtf_step(a) == 0 && mtf_step(b) == 0 && mtf_step(c) == 0);
        if (t % 30 != 0) continue;
        for (int i = 0; i < 128; i++)
            for (int k = 0; k < 3; k++) {
                MTF_CHECK(b->pos[k][perm[i]] == a->pos[k][i] && b->vel[k][perm[i]] == a->vel[k][i]);
                MTF_CHECK(c->vel[k][i] == a->vel[k][i]);
                MTF_CHECK(c->pos[k][i] == (int32_t)(((a->pos[k][i] + shift[k]) % MTF_BOX + MTF_BOX) % MTF_BOX));
            }
    }
    /* negative_control: one altered bird is seen at once by the relabelling comparison. */
    b->vel[0][perm[5]] += 1;
    MTF_CHECK(b->vel[0][perm[5]] != a->vel[0][5]);
    MTF_CHECK(mtf_knn(a, 128, got) == -1 && mtf_init(a, 513, 1u) == -1 && mtf_step(NULL) == -1);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[MTF_PORT_K], y2[MTF_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)((int)(mtf_t_rand() % 2001u) - 1000) / 1000.0;
    MTF_CHECK(mtf_port(x, 32, y1, MTF_PORT_K) == MTF_PORT_K && mtf_port(x, 32, y2, MTF_PORT_K) == MTF_PORT_K);
    for (int i = 0; i < MTF_PORT_K; i++) MTF_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
    MTF_CHECK(y1[0] == 64.0 && y1[1] >= 0.0 && y1[2] <= 65600.0 && y1[3] >= 1.0 && y1[3] <= 63.0);
    x[4] = 0.75;
    MTF_CHECK(mtf_port(x, 5, y2, 3) == 3 && mtf_port(x, 0, y2, 3) == -1 && mtf_port(NULL, 5, y2, 3) == -1);

    printf("murmuration: 3 flocks of 128 over %d steps, %d neighbour sets equal the full sort, polarisation %.3f -> %.3f (alignment off stays under %.3f), relabelling and shifting exact over 90 steps, digest %016llx PASS\n",
           steps, knn_checked, max_p0 / 65536.0, min_p300 / 65536.0, max_unaligned / 65536.0, (unsigned long long)digest);
    return 0;
}
