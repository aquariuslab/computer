#include <stdio.h>

#define PFD_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t pfd_t_state = 0xE7037ED1A0B428DBu;
static uint32_t pfd_t_rand(void)
{
    pfd_t_state ^= pfd_t_state << 13; pfd_t_state ^= pfd_t_state >> 7; pfd_t_state ^= pfd_t_state << 17;
    return (uint32_t)(pfd_t_state >> 32);
}

/* Oracle, from the definition: a is no worse anywhere and better somewhere. */
static int pfd_t_beats(const double *a, const double *b, int k)
{
    int no_worse = 1, better = 0;
    for (int j = 0; j < k; j++) { if (a[j] > b[j]) no_worse = 0; if (a[j] < b[j]) better = 1; }
    return no_worse && better;
}
static int pfd_t_on_front(const double *pts, int n, int k, int i)
{
    for (int j = 0; j < n; j++) if (pfd_t_beats(pts + j * k, pts + i * k, k)) return 0;
    return 1;
}
/* Oracle: unit cells [x, x+1] x [y, y+1] of the box dominated by some row. */
static double pfd_t_cells(const double *pts, int n, int box)
{
    int count = 0;
    for (int x = 0; x < box; x++)
        for (int y = 0; y < box; y++) {
            int hit = 0;
            for (int i = 0; i < n && !hit; i++) hit = pts[2 * i] <= x && pts[2 * i + 1] <= y;
            count += hit;
        }
    return count;
}

int main(void)
{
    static double pts[(PFD_MAX_N + 1) * PFD_MAX_K];
    static unsigned char on[PFD_MAX_N + 1];
    static const int ranges[4] = { 3, 8, 50, 1000 };
    int sets = 0, points = 0, frontier = 0, copies = 0;

    PFD_CHECK(pfd_selfcheck() == 0);

    /* 300 seeded sets, k = 2, 3, 4, with ties and duplicates: the frontier is the definition's. */
    for (int t = 0; t < 300; t++) {
        int n = 1 + (int)(pfd_t_rand() % 400u), k = 2 + t % 3, range = ranges[(t / 3) % 4];
        for (int i = 0; i < n * k; i++) pts[i] = (double)(pfd_t_rand() % (uint32_t)range);
        if (n > 4) memcpy(pts + (n - 1) * k, pts, (size_t)k * sizeof(double));
        int nf = pfd_front(pts, n, k, on), want = 0;
        for (int i = 0; i < n; i++) {
            int w = pfd_t_on_front(pts, n, k, i);
            PFD_CHECK(on[i] == w);
            want += w;
        }
        PFD_CHECK(nf == want && nf >= 1);
        if (n > 4) { PFD_CHECK(on[0] == on[n - 1]); copies += on[0]; }
        sets++; points += n; frontier += nf;
    }
    PFD_CHECK(pfd_front(pts, PFD_MAX_N, 4, on) >= 1);

    /* Dominance is a strict partial order: checked on every pair and triple of two small grids. */
    for (int k = 2; k <= 3; k++) {
        double grid[27 * 3];
        int n = k == 2 ? 9 : 27;
        for (int i = 0; i < n; i++) { int v = i; for (int j = 0; j < k; j++) { grid[i * k + j] = v % 3; v /= 3; } }
        for (int a = 0; a < n; a++) {
            PFD_CHECK(!pfd_dominates(grid + a * k, grid + a * k, k));
            for (int b = 0; b < n; b++) {
                int ab = pfd_dominates(grid + a * k, grid + b * k, k);
                PFD_CHECK(ab == pfd_t_beats(grid + a * k, grid + b * k, k));
                PFD_CHECK(!(ab && pfd_dominates(grid + b * k, grid + a * k, k)));
                for (int c = 0; c < n && ab; c++)
                    if (pfd_dominates(grid + b * k, grid + c * k, k)) PFD_CHECK(pfd_dominates(grid + a * k, grid + c * k, k));
            }
        }
    }

    /* Hypervolume in two objectives against the count of dominated unit cells, then one more row:
     * a nondominated one grows the area by exactly its new cells, a dominated one changes nothing. */
    static const double box[2] = { 40.0, 40.0 };
    int volumes = 0, grew = 0, unchanged = 0;
    for (int t = 0; t < 120; t++) {
        int n = 1 + (int)(pfd_t_rand() % 60u);
        double before = 0.0, after = 0.0;
        for (int i = 0; i < 2 * n; i++) pts[i] = (double)(pfd_t_rand() % 45u);
        PFD_CHECK(pfd_hypervolume2(pts, n, box, &before) == 0 && before == pfd_t_cells(pts, n, 40));
        pts[2 * n] = (double)(pfd_t_rand() % 40u);
        pts[2 * n + 1] = (double)(pfd_t_rand() % 40u);
        int fresh = pfd_t_on_front(pts, n + 1, 2, n);
        for (int i = 0; i < n && fresh; i++) fresh = !(pts[2 * i] == pts[2 * n] && pts[2 * i + 1] == pts[2 * n + 1]);
        PFD_CHECK(pfd_hypervolume2(pts, n + 1, box, &after) == 0 && after == pfd_t_cells(pts, n + 1, 40));
        PFD_CHECK(pfd_front(pts, n + 1, 2, on) >= 1);
        if (fresh) { PFD_CHECK(after > before && on[n] == 1); grew++; }
        else { PFD_CHECK(after == before); unchanged++; }
        volumes += 2;
    }
    PFD_CHECK(grew >= 10 && unchanged >= 10);
    /* negative_control: a row made worse than a frontier row in every objective is not on the
     * frontier and leaves the hypervolume as it was. */
    {
        static const double base[8] = { 3, 30, 10, 20, 20, 10, 30, 3 };
        double with[10], a0 = 0.0, a1 = 0.0;
        memcpy(with, base, sizeof(base));
        with[8] = 11.0; with[9] = 21.0;
        PFD_CHECK(pfd_front(with, 5, 2, on) == 4 && on[4] == 0 && on[1] == 1);
        PFD_CHECK(pfd_hypervolume2(base, 4, box, &a0) == 0 && pfd_hypervolume2(with, 5, box, &a1) == 0 && a0 == a1 && a0 == 37 * 10 + 30 * 10 + 20 * 10 + 10 * 7);
    }

    /* The archive's niches lie on the frontier: the best positive weighted sum and the best worst case. */
    int niches = 0;
    for (int t = 0; t < 200; t++) {
        int n = 2 + (int)(pfd_t_rand() % 200u), k = 2 + t % 3;
        double w[PFD_MAX_K];
        for (int i = 0; i < n * k; i++) pts[i] = (double)(pfd_t_rand() % 20u);
        for (int j = 0; j < k; j++) w[j] = (double)(1u + pfd_t_rand() % 5u);
        int a = pfd_weighted_best(pts, n, k, w), b = pfd_balanced_best(pts, n, k);
        PFD_CHECK(a >= 0 && b >= 0 && pfd_front(pts, n, k, on) >= 1 && on[a] == 1 && on[b] == 1);
        PFD_CHECK(pfd_t_on_front(pts, n, k, a) && pfd_t_on_front(pts, n, k, b));
        niches++;
    }

    /* negative_control: arguments that are not a point set are refused. */
    double area = 0.0, w0[2] = { 1.0, 0.0 };
    pts[1] = INFINITY;
    PFD_CHECK(pfd_front(pts, 4, 2, on) == -1 && pfd_hypervolume2(pts, 4, box, &area) == -1 && pfd_balanced_best(pts, 4, 2) == -1);
    pts[1] = 1.0;
    PFD_CHECK(pfd_front(pts, PFD_MAX_N + 1, 2, on) == -1 && pfd_front(pts, 4, 0, on) == -1 && pfd_weighted_best(pts, 4, 2, w0) == -1);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[PFD_PORT_K], y2[PFD_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)((int)(pfd_t_rand() % 2001u) - 1000) / 1000.0;
    PFD_CHECK(pfd_port(x, 32, y1, PFD_PORT_K) == PFD_PORT_K && pfd_port(x, 32, y2, PFD_PORT_K) == PFD_PORT_K);
    for (int i = 0; i < PFD_PORT_K; i++) PFD_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
    PFD_CHECK(y1[0] == 24.0 && y1[2] >= 1.0 && y1[2] <= 24.0 && y1[3] >= 0.0 && y1[3] <= 1024.0);
    x[2] = 99.5;
    PFD_CHECK(pfd_port(x, 32, y2, 4) == 4 && pfd_port(x, 0, y2, 4) == -1 && pfd_port(x, 32, NULL, 4) == -1);

    printf("pareto: %d frontiers equal to the definition over %d points (%d on a frontier, %d duplicated frontier rows kept), strict order on 9 and 27 point grids, %d hypervolumes equal to the cell count, %d nondominated rows grew it and %d dominated rows did not, niches on the frontier in %d sets PASS\n",
           sets, points, frontier, copies, volumes, grew, unchanged, niches);
    return 0;
}
