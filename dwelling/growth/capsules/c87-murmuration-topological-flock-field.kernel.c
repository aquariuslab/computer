/* c87-murmuration-topological-flock-field: a flock that orders itself through seven neighbours.
 *
 * Each bird steers by its seven nearest birds, however far they are (topological, not metric):
 * toward their centroid, toward their mean velocity, and away from any closer than a separation
 * radius, in a periodic box. State is Q16.16 and every quantity is an integer. The seven are the
 * first seven in the order (squared distance, displacement, velocity); that order names no bird,
 * so relabelling the flock permutes the outcome and shifting it shifts the outcome, bit for bit.
 * The grid only shortens the search: the answer is the one a scan of every bird gives.
 * mtf_selfcheck and mtf_port keep a static flock and are not reentrant. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define MTF_MAX_BIRDS 512
#define MTF_K 7
#define MTF_BOX 4194304   /* box side 64.0 */
#define MTF_HALF 2097152
#define MTF_MASK 4194303u
#define MTF_CELLS 8       /* cells per axis; a cell is 8.0 wide */
#define MTF_CELL_SHIFT 19
#define MTF_VMIN 8192     /* 0.125 per step */
#define MTF_VMAX 32768    /* 0.5 per step */
#define MTF_SEP 98304     /* separation radius 1.5 */
#define MTF_PORT_K 12

typedef struct {
    int n, binned;
    int32_t w_cohesion, w_align, w_separation;
    int32_t pos[3][MTF_MAX_BIRDS]; /* Q16.16 in [0, box) */
    int32_t vel[3][MTF_MAX_BIRDS]; /* Q16.16 per step */
    int32_t nxt[3][MTF_MAX_BIRDS];
    int32_t head[MTF_CELLS * MTF_CELLS * MTF_CELLS], next[MTF_MAX_BIRDS];
} mtf_flock;

typedef struct { int64_t d2; int32_t d[3]; int j; } mtf_cand;

static uint64_t mtf_isqrt(uint64_t v)
{
    uint64_t r = 0, bit = (uint64_t)1 << 62;
    while (bit > v) bit >>= 2;
    while (bit) {
        if (v >= r + bit) { v -= r + bit; r = (r >> 1) + bit; } else r >>= 1;
        bit >>= 2;
    }
    return r;
}

/* Shortest periodic displacement, in [-32.0, 32.0). */
static int32_t mtf_wrap(int32_t d) { return (int32_t)(((uint32_t)d + MTF_HALF) & MTF_MASK) - MTF_HALF; }

static int mtf_cell(const mtf_flock *f, int k, int i) { return (int)((uint32_t)f->pos[k][i] >> MTF_CELL_SHIFT); }

static int64_t mtf_speed2(const mtf_flock *f, int i)
{
    int64_t s2 = 0;
    for (int k = 0; k < 3; k++) s2 += (int64_t)f->vel[k][i] * f->vel[k][i];
    return s2;
}

static int mtf_before(const mtf_flock *f, const mtf_cand *a, const mtf_cand *b)
{
    if (a->d2 != b->d2) return a->d2 < b->d2;
    for (int k = 0; k < 3; k++) if (a->d[k] != b->d[k]) return a->d[k] < b->d[k];
    for (int k = 0; k < 3; k++) if (f->vel[k][a->j] != f->vel[k][b->j]) return f->vel[k][a->j] < f->vel[k][b->j];
    return a->j < b->j;
}

static void mtf_offer(const mtf_flock *f, int i, int j, mtf_cand *best, int *count)
{
    mtf_cand c;
    int at = *count;
    if (j == i) return;
    c.d2 = 0; c.j = j;
    for (int k = 0; k < 3; k++) {
        c.d[k] = mtf_wrap(f->pos[k][j] - f->pos[k][i]);
        c.d2 += (int64_t)c.d[k] * c.d[k];
    }
    if (at == MTF_K) {
        if (!mtf_before(f, &c, &best[MTF_K - 1])) return;
        at = MTF_K - 1;
    } else (*count)++;
    while (at > 0 && mtf_before(f, &c, &best[at - 1])) { best[at] = best[at - 1]; at--; }
    best[at] = c;
}

static void mtf_scan_all(const mtf_flock *f, int i, mtf_cand *best)
{
    int count = 0;
    for (int j = 0; j < f->n; j++) mtf_offer(f, i, j, best, &count);
}

static void mtf_bin(mtf_flock *f)
{
    for (int c = 0; c < MTF_CELLS * MTF_CELLS * MTF_CELLS; c++) f->head[c] = -1;
    for (int i = f->n - 1; i >= 0; i--) {
        int c = mtf_cell(f, 0, i) + MTF_CELLS * (mtf_cell(f, 1, i) + MTF_CELLS * mtf_cell(f, 2, i));
        f->next[i] = f->head[c];
        f->head[c] = i;
    }
    f->binned = 1;
}

/* A block of half-width r cells holds every bird nearer than r cells: once the seventh best is
 * nearer than that, no bird outside the block can displace it. */
static void mtf_search(const mtf_flock *f, int i, mtf_cand *best)
{
    int c0 = mtf_cell(f, 0, i) + MTF_CELLS, c1 = mtf_cell(f, 1, i) + MTF_CELLS, c2 = mtf_cell(f, 2, i) + MTF_CELLS;
    for (int r = 1; r <= 3; r++) {
        int count = 0;
        int64_t reach = (int64_t)r << MTF_CELL_SHIFT;
        for (int dz = -r; dz <= r; dz++)
            for (int dy = -r; dy <= r; dy++)
                for (int dx = -r; dx <= r; dx++) {
                    int c = (c0 + dx) % MTF_CELLS + MTF_CELLS * ((c1 + dy) % MTF_CELLS + MTF_CELLS * ((c2 + dz) % MTF_CELLS));
                    for (int j = f->head[c]; j >= 0; j = f->next[j]) mtf_offer(f, i, j, best, &count);
                }
        if (count == MTF_K && best[MTF_K - 1].d2 < reach * reach) return;
    }
    mtf_scan_all(f, i, best);
}

/* Brings a velocity into [MTF_VMIN, MTF_VMAX] along its own direction. */
static void mtf_clamp(int64_t v[3])
{
    uint64_t s2 = (uint64_t)(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
    if (s2 > (uint64_t)MTF_VMAX * MTF_VMAX) {
        int64_t s = (int64_t)mtf_isqrt(s2) + 1;
        for (int k = 0; k < 3; k++) v[k] = v[k] * (MTF_VMAX - 4) / s;
    } else if (s2 == 0) {
        v[0] = MTF_VMIN + 4;
    } else if (s2 < (uint64_t)MTF_VMIN * MTF_VMIN) {
        int64_t s = (int64_t)mtf_isqrt(s2);
        for (int k = 0; k < 3; k++) v[k] = v[k] * (MTF_VMIN + 4) / s;
    }
}

/* Positions (Q16.16) are taken modulo the box; the velocity is brought into the speed range. */
int mtf_set_bird(mtf_flock *f, int i, const int64_t p[3], const int32_t v[3])
{
    int64_t u[3];
    if (!f || !p || !v || i < 0 || i >= f->n) return -1;
    for (int k = 0; k < 3; k++) {
        if (v[k] > 16777216 || v[k] < -16777216) return -1;
        u[k] = v[k];
    }
    mtf_clamp(u);
    for (int k = 0; k < 3; k++) {
        f->pos[k][i] = (int32_t)((p[k] % MTF_BOX + MTF_BOX) % MTF_BOX);
        f->vel[k][i] = (int32_t)u[k];
    }
    f->binned = 0;
    return 0;
}

static uint64_t mtf_mix(uint64_t *s)
{
    uint64_t z = (*s += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return z ^ (z >> 31);
}

/* n birds (8 to 512) at seeded positions with seeded headings at speed 0.25. */
int mtf_init(mtf_flock *f, int n, uint64_t seed)
{
    if (!f || n < MTF_K + 1 || n > MTF_MAX_BIRDS) return -1;
    f->n = n; f->w_cohesion = 1; f->w_align = 128; f->w_separation = 140;
    for (int i = 0; i < n; i++) {
        uint64_t a = mtf_mix(&seed), h = mtf_mix(&seed);
        int64_t p[3], u[3], s2 = 0, s;
        int32_t v[3];
        for (int k = 0; k < 3; k++) {
            p[k] = (int64_t)((a >> (22 * k)) & MTF_MASK);
            u[k] = (int64_t)((h >> (16 * k)) & 0xFFFFu) - 32768;
            s2 += u[k] * u[k];
        }
        s = (int64_t)mtf_isqrt((uint64_t)s2);
        if (s == 0) { u[0] = 1; s = 1; }
        for (int k = 0; k < 3; k++) v[k] = (int32_t)(u[k] * 16384 / s);
        mtf_set_bird(f, i, p, v);
    }
    return 0;
}

/* The seven nearest birds of bird i, nearest first. */
int mtf_knn(mtf_flock *f, int i, int out[MTF_K])
{
    mtf_cand best[MTF_K];
    if (!f || !out || f->n < MTF_K + 1 || i < 0 || i >= f->n) return -1;
    memset(best, 0, sizeof(best));
    if (!f->binned) mtf_bin(f);
    mtf_search(f, i, best);
    for (int k = 0; k < MTF_K; k++) out[k] = best[k].j;
    return MTF_K;
}

int mtf_step(mtf_flock *f)
{
    const int64_t rs2 = (int64_t)MTF_SEP * MTF_SEP;
    mtf_cand best[MTF_K];
    if (!f || f->n < MTF_K + 1) return -1;
    memset(best, 0, sizeof(best));
    mtf_bin(f);
    for (int i = 0; i < f->n; i++) {
        int64_t v[3];
        mtf_search(f, i, best);
        for (int k = 0; k < 3; k++) {
            int64_t c = 0, a = 0, s = 0;
            for (int q = 0; q < MTF_K; q++) {
                const mtf_cand *b = &best[q];
                c += b->d[k];
                a += f->vel[k][b->j] - f->vel[k][i];
                if (b->d2 < rs2) s -= b->d[k] * ((rs2 - b->d2) * 256 / rs2) / 256;
            }
            v[k] = f->vel[k][i] + c * f->w_cohesion / (MTF_K * 4096) + a * f->w_align / (MTF_K * 256) + s * f->w_separation / 4096;
        }
        mtf_clamp(v);
        for (int k = 0; k < 3; k++) f->nxt[k][i] = (int32_t)v[k];
    }
    for (int k = 0; k < 3; k++)
        for (int i = 0; i < f->n; i++) {
            f->vel[k][i] = f->nxt[k][i];
            f->pos[k][i] = (int32_t)(((uint32_t)f->pos[k][i] + (uint32_t)f->vel[k][i]) & MTF_MASK);
        }
    f->binned = 0;
    return 0;
}

/* |sum of unit headings| / n in Q16: 65536 when all fly one way, near 0 in disorder. */
int32_t mtf_polarization_q16(const mtf_flock *f)
{
    int64_t t[3] = { 0, 0, 0 };
    if (!f || f->n < 1) return -1;
    for (int i = 0; i < f->n; i++) {
        int64_t s = (int64_t)mtf_isqrt((uint64_t)mtf_speed2(f, i));
        for (int k = 0; k < 3 && s > 0; k++) t[k] += (int64_t)f->vel[k][i] * 65536 / s;
    }
    return (int32_t)(mtf_isqrt((uint64_t)(t[0] * t[0] + t[1] * t[1] + t[2] * t[2])) / (uint64_t)f->n);
}

/* 0 when every speed is in range and bird i's grid neighbours are the full-scan neighbours. */
static int mtf_holds(mtf_flock *f, int i)
{
    mtf_cand all[MTF_K];
    int got[MTF_K];
    for (int b = 0; b < f->n; b++) {
        int64_t s2 = mtf_speed2(f, b);
        if (s2 < (int64_t)MTF_VMIN * MTF_VMIN || s2 > (int64_t)MTF_VMAX * MTF_VMAX) return 1;
    }
    if (mtf_knn(f, i, got) != MTF_K) return 2;
    memset(all, 0, sizeof(all));
    mtf_scan_all(f, i, all);
    for (int k = 0; k < MTF_K; k++) if (got[k] != all[k].j) return 3;
    return 0;
}

int mtf_selfcheck(void)
{
    static mtf_flock mtf_self;
    static const int64_t mtf_p[3] = { -1, MTF_BOX + 9, 0 };
    static const int32_t mtf_v[3] = { 0, 0, 0 };
    mtf_flock *f = &mtf_self;
    if (mtf_isqrt(0) != 0 || mtf_isqrt(15) != 3 || mtf_isqrt(16) != 4 || mtf_isqrt((uint64_t)1 << 62) != (uint64_t)1 << 31) return 1;
    if (mtf_wrap(MTF_HALF) != -MTF_HALF || mtf_wrap(MTF_HALF - 1) != MTF_HALF - 1 || mtf_wrap(-MTF_BOX + 5) != 5) return 2;
    if (mtf_init(f, 7, 1) != -1 || mtf_init(f, 40, 20261214) != 0) return 3;
    for (int t = 0; t < 12; t++) {
        for (int i = 0; i < f->n; i += 7) if (mtf_holds(f, i) != 0) return 4;
        if (mtf_step(f) != 0) return 5;
    }
    if (mtf_polarization_q16(f) < 0 || mtf_polarization_q16(f) > 65600) return 6;
    if (mtf_set_bird(f, 3, mtf_p, mtf_v) != 0 || f->pos[0][3] != MTF_BOX - 1 || f->pos[1][3] != 9 || f->vel[0][3] != MTF_VMIN + 4) return 7;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, seeds a flock of 64 that flies 16 steps.
 * y = { birds, polarisation before and after (Q16), the seven neighbours of bird 0, mean vx, mean vy }. */
int mtf_port(const double *x, int n, double *y, int m)
{
    static mtf_flock mtf_port_flock;
    mtf_flock *f = &mtf_port_flock;
    uint64_t seed = 0x8CB92BA72F3D8DD7u;
    double out[MTF_PORT_K];
    int nb[MTF_K];
    int64_t sx = 0, sy = 0;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        seed = (seed ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        seed ^= seed >> 29;
    }
    mtf_init(f, 64, seed);
    out[0] = 64.0; out[1] = mtf_polarization_q16(f);
    for (int t = 0; t < 16; t++) if (mtf_step(f) != 0) return -2;
    if (mtf_holds(f, 0) != 0 || mtf_knn(f, 0, nb) != MTF_K) return -2;
    out[2] = mtf_polarization_q16(f);
    for (int k = 0; k < MTF_K; k++) out[3 + k] = nb[k];
    for (int i = 0; i < 64; i++) { sx += f->vel[0][i]; sy += f->vel[1][i]; }
    out[10] = (double)(sx / 64); out[11] = (double)(sy / 64);
    int k = m < MTF_PORT_K ? m : MTF_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
