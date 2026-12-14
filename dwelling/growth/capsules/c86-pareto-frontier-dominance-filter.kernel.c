/* c86-pareto-frontier-dominance-filter: which candidates no other candidate beats on every count.
 *
 * Each point holds k objectives, all to be made small. a dominates b when a is no worse anywhere
 * and better somewhere; the frontier is every point nothing dominates. Dominators come first in
 * lexicographic order, so one ordered pass that tests each point against the frontier found so
 * far is exact (for k = 2 a single running minimum is enough). The best point under a positive
 * weighted sum and the best worst-case point (ties to the smaller sum) both lie on the frontier:
 * they are the archive's niches. In two objectives the area the frontier dominates inside a
 * reference box is its hypervolume, which no dominated point changes. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define PFD_MAX_N 1024
#define PFD_MAX_K 4
#define PFD_PORT_N 24
#define PFD_PORT_K 10

static int pfd_valid(const double *pts, int n, int k)
{
    if (!pts || n < 0 || n > PFD_MAX_N || k < 1 || k > PFD_MAX_K) return 0;
    for (int i = 0; i < n * k; i++) if (!isfinite(pts[i])) return 0;
    return 1;
}

/* 1 when a is no larger than b in every objective and smaller in at least one. */
int pfd_dominates(const double *a, const double *b, int k)
{
    int strict = 0;
    for (int j = 0; j < k; j++) {
        if (a[j] > b[j]) return 0;
        strict |= a[j] < b[j];
    }
    return strict;
}

static int pfd_before(const double *pts, int k, int a, int b)
{
    for (int j = 0; j < k; j++) {
        double x = pts[(size_t)a * (size_t)k + (size_t)j], y = pts[(size_t)b * (size_t)k + (size_t)j];
        if (x != y) return x < y;
    }
    return a < b;
}

/* idx receives the rows in lexicographic order (equal rows by index). */
static void pfd_order(const double *pts, int n, int k, int *idx)
{
    for (int i = 0; i < n; i++) idx[i] = i;
    for (int gap = n / 2; gap > 0; gap = gap == 2 ? 1 : (gap * 5) / 11) {
        for (int i = gap; i < n; i++) {
            int t = idx[i], j = i;
            for (; j >= gap && pfd_before(pts, k, t, idx[j - gap]); j -= gap) idx[j] = idx[j - gap];
            idx[j] = t;
        }
    }
}

/* on_front[i] = 1 when nothing dominates row i (every copy of a frontier point is on it).
 * Returns the size of the frontier, or -1 for a bad argument or a non-finite coordinate. */
int pfd_front(const double *pts, int n, int k, unsigned char *on_front)
{
    int idx[PFD_MAX_N], front[PFD_MAX_N], nf = 0;
    if (!on_front || !pfd_valid(pts, n, k)) return -1;
    pfd_order(pts, n, k, idx);
    if (k == 2) {
        double least = INFINITY; /* least second objective among rows with a smaller first one */
        for (int i = 0; i < n;) {
            double first = pts[2 * idx[i]], best = pts[2 * idx[i] + 1];
            int j = i;
            for (; j < n && pts[2 * idx[j]] == first; j++) {
                int on = pts[2 * idx[j] + 1] == best && best < least;
                on_front[idx[j]] = (unsigned char)on;
                nf += on;
            }
            if (best < least) least = best;
            i = j;
        }
        return nf;
    }
    for (int i = 0; i < n; i++) {
        const double *p = pts + (size_t)idx[i] * (size_t)k;
        int dominated = 0;
        for (int f = 0; f < nf && !dominated; f++) dominated = pfd_dominates(pts + (size_t)front[f] * (size_t)k, p, k);
        on_front[idx[i]] = (unsigned char)!dominated;
        if (!dominated) front[nf++] = idx[i];
    }
    return nf;
}

/* Area dominated by the rows inside the box whose worst corner is ref (two objectives). The
 * rows are taken in order of the first objective; each adds the strip below the lowest so far. */
int pfd_hypervolume2(const double *pts, int n, const double *ref, double *area)
{
    int idx[PFD_MAX_N];
    if (!area || !ref || !pfd_valid(pts, n, 2) || !isfinite(ref[0]) || !isfinite(ref[1])) return -1;
    pfd_order(pts, n, 2, idx);
    double low = ref[1], sum = 0.0;
    for (int i = 0; i < n; i++) {
        const double *p = pts + 2 * idx[i];
        if (p[0] >= ref[0] || p[1] >= low) continue;
        double piece = (ref[0] - p[0]) * (low - p[1]);
        sum += piece;
        low = p[1];
    }
    *area = sum;
    return 0;
}

/* Row with the least weighted sum (every weight positive; ties to the lowest index), or -1. */
int pfd_weighted_best(const double *pts, int n, int k, const double *weights)
{
    int best = -1;
    double least = INFINITY;
    if (!weights || n < 1 || !pfd_valid(pts, n, k)) return -1;
    for (int j = 0; j < k; j++) if (!(weights[j] > 0.0) || !isfinite(weights[j])) return -1;
    for (int i = 0; i < n; i++) {
        double sum = 0.0;
        for (int j = 0; j < k; j++) { double term = weights[j] * pts[(size_t)i * (size_t)k + (size_t)j]; sum += term; }
        if (sum < least) { least = sum; best = i; }
    }
    return best;
}

/* Row whose worst objective is least (ties to the smaller sum, then the lowest index), or -1. */
int pfd_balanced_best(const double *pts, int n, int k)
{
    int best = -1;
    double least_worst = INFINITY, least_sum = INFINITY;
    if (n < 1 || !pfd_valid(pts, n, k)) return -1;
    for (int i = 0; i < n; i++) {
        double worst = -INFINITY, sum = 0.0;
        for (int j = 0; j < k; j++) {
            double v = pts[(size_t)i * (size_t)k + (size_t)j];
            sum += v;
            if (v > worst) worst = v;
        }
        if (worst < least_worst || (worst == least_worst && sum < least_sum)) { least_worst = worst; least_sum = sum; best = i; }
    }
    return best;
}

int pfd_selfcheck(void)
{
    static const double two[12] = { 1, 5, 2, 3, 4, 1, 3, 4, 2, 3, 5, 5 }, box[2] = { 6, 6 }, ones[2] = { 1, 1 };
    static const double three[15] = { 1, 1, 1, 1, 1, 1, 2, 0, 2, 2, 2, 2, 0, 3, 3 };
    static const unsigned char want2[6] = { 1, 1, 1, 0, 1, 0 }, want3[5] = { 1, 1, 1, 0, 1 };
    unsigned char on[6];
    double area = 0.0, bad[2] = { NAN, 0.0 };
    if (pfd_front(two, 6, 2, on) != 4 || memcmp(on, want2, 6) != 0) return 1;
    if (pfd_front(three, 5, 3, on) != 4 || memcmp(on, want3, 5) != 0) return 2;
    if (pfd_hypervolume2(two, 6, box, &area) != 0 || area != 17.0) return 3;
    if (pfd_weighted_best(two, 6, 2, ones) != 1 || pfd_balanced_best(two, 6, 2) != 1) return 4;
    if (!pfd_dominates(two + 2, two + 6, 2) || pfd_dominates(two + 2, two + 8, 2) || pfd_dominates(two, two + 4, 2)) return 5;
    if (pfd_front(bad, 1, 2, on) != -1 || pfd_front(two, 6, 5, on) != -1 || pfd_front(two, 0, 2, on) != 0) return 6;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, places 24 points with three integer objectives in
 * 0..31. y = { points, objectives, frontier size, hypervolume of objectives 0 and 1 in the box
 * (32, 32), weighted-best row, balanced-best row, least of each objective, sum of the frontier's
 * row numbers }. The frontier is checked against the definition before it is returned. */
int pfd_port(const double *x, int n, double *y, int m)
{
    static const double box[2] = { 32.0, 32.0 }, ones[3] = { 1.0, 1.0, 1.0 };
    double pts[PFD_PORT_N * 3], pair[PFD_PORT_N * 2], area = 0.0, least[3] = { 32.0, 32.0, 32.0 }, rows = 0.0;
    unsigned char on[PFD_PORT_N];
    uint64_t s = 0xBB67AE8584CAA73Bu;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 30;
    }
    for (int i = 0; i < PFD_PORT_N * 3; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        pts[i] = (double)((s >> 40) & 31u);
        if (pts[i] < least[i % 3]) least[i % 3] = pts[i];
    }
    for (int i = 0; i < PFD_PORT_N; i++) { pair[2 * i] = pts[3 * i]; pair[2 * i + 1] = pts[3 * i + 1]; }
    int nf = pfd_front(pts, PFD_PORT_N, 3, on);
    if (nf < 1 || pfd_hypervolume2(pair, PFD_PORT_N, box, &area) != 0) return -2;
    for (int i = 0; i < PFD_PORT_N; i++) {
        int beaten = 0;
        for (int j = 0; j < PFD_PORT_N; j++) beaten |= pfd_dominates(pts + 3 * j, pts + 3 * i, 3);
        if (beaten == on[i]) return -2;
        if (on[i]) rows += i;
    }
    int wb = pfd_weighted_best(pts, PFD_PORT_N, 3, ones), bb = pfd_balanced_best(pts, PFD_PORT_N, 3);
    if (wb < 0 || bb < 0 || !on[wb] || !on[bb]) return -2;
    double out[PFD_PORT_K] = { PFD_PORT_N, 3, nf, area, wb, bb, least[0], least[1], least[2], rows };
    int k = m < PFD_PORT_K ? m : PFD_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
