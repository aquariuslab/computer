/* c84-hall-demand-group-certificate: a formula refuted by counting, with the set that proves it.
 *
 * Demands are clauses that pairwise share no literal: each needs a true literal of its own. Two
 * literals conflict when a binary clause forbids both; a clique of conflicting literals is a
 * group that admits at most one true literal. A model would match every demand to a group of its
 * own, so when a largest matching leaves a demand out, the alternating search from it collects
 * demands S that touch fewer than |S| groups, and no model exists (Hall).
 * Demands are chosen three ways (input order, longest first, the larger side of each two-colourable
 * family of clauses linked by shared literals) and grouped two ways (one literal per demand in a
 * group, or freely). Conflicts are read from binary clauses only; the verdict is 20 or unknown.
 * Scratch is file scope: the entry points are not reentrant. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define HDC_MAX_VARS 256
#define HDC_MAX_CLAUSES 1024
#define HDC_CODES (2 * HDC_MAX_VARS + 2)
#define HDC_PORT_K 8

typedef struct {
    int demands, groups, matched;           /* of the attempt that fired, else of the last one */
    int violator_demands, violator_groups;  /* |S| and |N(S)| */
    int attempt;                            /* 1..6: 2 * selection + grouping + 1; 0 when unknown */
    int violator[HDC_MAX_CLAUSES];          /* clause indices of the demands in S */
} hdc_report;

static const int *hdc_off, *hdc_lits;
static unsigned char hdc_adj[HDC_CODES][HDC_CODES];
static signed char hdc_val[HDC_MAX_VARS + 1];
static int hdc_group[HDC_CODES], hdc_owner[HDC_CODES], hdc_gmate[HDC_CODES], hdc_seen[HDC_CODES], hdc_member[HDC_CODES];
static int hdc_sel[HDC_MAX_CLAUSES], hdc_nsel, hdc_mark[HDC_MAX_CLAUSES], hdc_queue[HDC_MAX_CLAUSES], hdc_mate[HDC_MAX_CLAUSES], hdc_stamp;

static int hdc_code(int lit) { return lit > 0 ? 2 * lit : 1 - 2 * lit; }
static int hdc_value(int code) { int v = hdc_val[code >> 1]; return (code & 1) ? -v : v; }

/* Open literals of clause i (distinct neighbours counted once), -1 when it holds a true literal. */
static int hdc_open(int i, int *first, int *last)
{
    int open = 0;
    for (int k = hdc_off[i]; k < hdc_off[i + 1]; k++) {
        int c = hdc_code(hdc_lits[k]), s = hdc_value(c);
        if (s > 0) return -1;
        if (s == 0 && (open == 0 || c != *last)) { if (open++ == 0) *first = c; *last = c; }
    }
    return open;
}

/* Greedy step: clause i becomes a demand when none of its open literals belongs to another. */
static void hdc_take(int i)
{
    int a = 0, b = 0;
    if (hdc_open(i, &a, &b) < 1) return;
    for (int k = hdc_off[i]; k < hdc_off[i + 1]; k++)
        if (hdc_owner[hdc_code(hdc_lits[k])]) return;
    for (int k = hdc_off[i]; k < hdc_off[i + 1]; k++)
        if (hdc_value(hdc_code(hdc_lits[k])) == 0) hdc_owner[hdc_code(hdc_lits[k])] = hdc_nsel + 1;
    hdc_sel[hdc_nsel++] = i;
}

/* 1 when clauses i and j share an open literal (the open literals of i are stamped in hdc_seen). */
static int hdc_shares(int j)
{
    for (int k = hdc_off[j]; k < hdc_off[j + 1]; k++)
        if (hdc_seen[hdc_code(hdc_lits[k])] == hdc_stamp && hdc_value(hdc_code(hdc_lits[k])) == 0) return 1;
    return 0;
}

static void hdc_select(int policy, int nclauses)
{
    int a = 0, b = 0;
    memset(hdc_owner, 0, sizeof(hdc_owner));
    hdc_nsel = 0;
    if (policy == 0) for (int i = 0; i < nclauses; i++) hdc_take(i);
    if (policy == 1)
        for (int size = HDC_CODES; size >= 1; size--)
            for (int i = 0; i < nclauses; i++) if (hdc_open(i, &a, &b) == size) hdc_take(i);
    if (policy != 2) return;
    memset(hdc_mark, 0, sizeof(hdc_mark));
    for (int root = 0; root < nclauses; root++) {
        int head = 0, tail = 0, side[3] = { 0, 0, 0 }, proper = 1;
        if (hdc_mark[root] || hdc_open(root, &a, &b) < 1) continue;
        hdc_mark[root] = 1;
        hdc_queue[tail++] = root;
        while (head < tail) {
            int c = hdc_queue[head++];
            side[hdc_mark[c]]++;
            hdc_stamp++;
            for (int k = hdc_off[c]; k < hdc_off[c + 1]; k++) hdc_seen[hdc_code(hdc_lits[k])] = hdc_stamp;
            for (int j = 0; j < nclauses; j++) {
                if (j == c || hdc_open(j, &a, &b) < 1 || !hdc_shares(j)) continue;
                if (!hdc_mark[j]) { hdc_mark[j] = 3 - hdc_mark[c]; hdc_queue[tail++] = j; }
                else if (hdc_mark[j] == hdc_mark[c]) proper = 0;
            }
        }
        for (int q = 0; q < tail; q++) {
            int c = hdc_queue[q];
            if (proper && hdc_mark[c] == (side[2] > side[1] ? 2 : 1)) hdc_take(c);
            hdc_mark[c] = proper ? 4 : 3;
        }
    }
    for (int i = 0; i < nclauses; i++) if (hdc_mark[i] == 3) hdc_take(i);
}

/* Drops every demand with a literal that conflicts with no literal of another demand: its own
 * group would always seat it, so it belongs to no violator. Repeats until nothing changes. */
static void hdc_prune(void)
{
    int kept = 0;
    for (int changed = 1; changed; ) {
        changed = 0;
        for (int d = 0; d < hdc_nsel; d++) {
            int lonely = 0;
            if (hdc_sel[d] < 0) continue;
            for (int k = hdc_off[hdc_sel[d]]; k < hdc_off[hdc_sel[d] + 1] && !lonely; k++) {
                int c = hdc_code(hdc_lits[k]), met = hdc_value(c) != 0;
                for (int x = 2; x < HDC_CODES && !met; x++) met = hdc_adj[c][x] && hdc_owner[x] && hdc_owner[x] != d + 1;
                lonely = !met;
            }
            if (!lonely) continue;
            for (int k = hdc_off[hdc_sel[d]]; k < hdc_off[hdc_sel[d] + 1]; k++) hdc_owner[hdc_code(hdc_lits[k])] = 0;
            hdc_sel[d] = -1;
            changed = 1;
        }
    }
    for (int d = 0; d < hdc_nsel; d++) if (hdc_sel[d] >= 0) hdc_sel[kept++] = hdc_sel[d];
    hdc_nsel = kept;
}

/* Greedy clique partition of the demand literals, in demand order. Returns the number of groups. */
static int hdc_partition(int transversal)
{
    int groups = 0;
    memset(hdc_group, 0, sizeof(hdc_group));
    memset(hdc_mark, 0, sizeof(hdc_mark));
    for (int d = 0; d < hdc_nsel; d++)
        for (int k = hdc_off[hdc_sel[d]]; k < hdc_off[hdc_sel[d] + 1]; k++) {
            int seed = hdc_code(hdc_lits[k]), size = 1;
            if (hdc_value(seed) != 0 || hdc_group[seed]) continue;
            hdc_group[seed] = ++groups;
            hdc_member[0] = seed;
            hdc_mark[d] = groups;
            for (int e = d; e < hdc_nsel; e++)
                for (int j = hdc_off[hdc_sel[e]]; j < hdc_off[hdc_sel[e] + 1]; j++) {
                    int x = hdc_code(hdc_lits[j]), fits = 1;
                    if (hdc_value(x) != 0 || hdc_group[x] || (transversal && hdc_mark[e] == groups)) continue;
                    for (int m = 0; m < size && fits; m++) fits = hdc_adj[hdc_member[m]][x];
                    if (!fits) continue;
                    hdc_group[x] = groups;
                    hdc_member[size++] = x;
                    hdc_mark[e] = groups;
                }
        }
    return groups;
}

static int hdc_augment(int d)
{
    for (int k = hdc_off[hdc_sel[d]]; k < hdc_off[hdc_sel[d] + 1]; k++) {
        int g = hdc_group[hdc_code(hdc_lits[k])];
        if (g == 0 || hdc_seen[g] == hdc_stamp) continue;
        hdc_seen[g] = hdc_stamp;
        if (hdc_gmate[g] < 0 || hdc_augment(hdc_gmate[g])) { hdc_gmate[g] = d; hdc_mate[d] = g; return 1; }
    }
    return 0;
}

/* The group (1 ..) of a literal in the attempt that fired, 0 when it is in none. */
int hdc_group_of(int lit)
{
    return (lit != 0 && lit <= HDC_MAX_VARS && lit >= -HDC_MAX_VARS) ? hdc_group[hdc_code(lit)] : 0;
}

/* clause i = lits[off[i] .. off[i+1]-1], literals +v / -v, 1 <= v <= nvars. Returns 20 when a Hall
 * violator refutes the formula (out says which demands), 0 when this argument finds nothing (it
 * never claims a model), -1 on a bad argument. */
int hdc_refute(int nvars, int nclauses, const int *off, const int *lits, hdc_report *out)
{
    int a = 0, b = 0;
    if (!out || nvars < 0 || nvars > HDC_MAX_VARS || nclauses < 0 || nclauses > HDC_MAX_CLAUSES) return -1;
    if (nclauses > 0 && (!off || !lits || off[0] != 0)) return -1;
    for (int i = 0; i < nclauses; i++) {
        if (off[i + 1] < off[i]) return -1;
        for (int k = off[i]; k < off[i + 1]; k++) if (lits[k] == 0 || lits[k] > nvars || lits[k] < -nvars) return -1;
    }
    memset(out, 0, sizeof(*out));
    memset(hdc_val, 0, sizeof(hdc_val));
    memset(hdc_adj, 0, sizeof(hdc_adj));
    hdc_off = off; hdc_lits = lits;
    for (int changed = 1; changed; ) {
        changed = 0;
        for (int i = 0; i < nclauses; i++) {
            int open = hdc_open(i, &a, &b);
            if (open == 0) return 0;
            if (open == 1) { hdc_val[a >> 1] = (signed char)((a & 1) ? -1 : 1); changed = 1; }
        }
    }
    for (int i = 0; i < nclauses; i++)
        if (hdc_open(i, &a, &b) == 2) hdc_adj[a ^ 1][b ^ 1] = hdc_adj[b ^ 1][a ^ 1] = 1;
    for (int attempt = 0; attempt < 6; attempt++) {
        int matched = 0, head = 0, tail = 0;
        if (attempt % 2 == 0) { hdc_select(attempt / 2, nclauses); hdc_prune(); }
        out->demands = hdc_nsel;
        out->groups = hdc_partition(attempt % 2 == 0);
        for (int g = 0; g <= out->groups; g++) hdc_gmate[g] = -1;
        for (int d = 0; d < hdc_nsel; d++) { hdc_stamp++; hdc_mate[d] = 0; matched += hdc_augment(d); }
        out->matched = matched;
        if (matched == hdc_nsel) continue;
        /* alternating search from the demands left out */
        hdc_stamp++;
        memset(hdc_mark, 0, sizeof(hdc_mark));
        for (int d = 0; d < hdc_nsel; d++) if (!hdc_mate[d]) { hdc_mark[d] = 1; hdc_queue[tail++] = d; }
        while (head < tail) {
            int d = hdc_queue[head++];
            out->violator[out->violator_demands++] = hdc_sel[d];
            for (int k = off[hdc_sel[d]]; k < off[hdc_sel[d] + 1]; k++) {
                int g = hdc_group[hdc_code(lits[k])];
                if (g == 0 || hdc_seen[g] == hdc_stamp) continue;
                hdc_seen[g] = hdc_stamp;
                out->violator_groups++;
                if (!hdc_mark[hdc_gmate[g]]) { hdc_mark[hdc_gmate[g]] = 1; hdc_queue[tail++] = hdc_gmate[g]; }
            }
        }
        out->attempt = attempt + 1;
        return 20;
    }
    return 0;
}

/* p pigeons, h holes, pigeon i allowed in hole j when bit j of allow[i] is set (variable h*i + j + 1). */
static int hdc_pigeons(int p, int h, const int *allow, int *off, int *lits)
{
    int n = 0, e = 0;
    for (int i = 0; i < p; i++) { off[n++] = e; for (int j = 0; j < h; j++) if ((allow[i] >> j) & 1) lits[e++] = h * i + j + 1; }
    for (int j = 0; j < h; j++)
        for (int i = 0; i < p; i++)
            for (int k = i + 1; k < p; k++)
                if (((allow[i] >> j) & 1) && ((allow[k] >> j) & 1)) { off[n++] = e; lits[e++] = -(h * i + j + 1); lits[e++] = -(h * k + j + 1); }
    off[n] = e;
    return n;
}

int hdc_selfcheck(void)
{
    static const int all[4] = { 7, 7, 7, 7 }, unit_off[3] = { 0, 1, 2 }, unit_lits[2] = { 1, -1 };
    int off[32], lits[64], n;
    static hdc_report r;
    n = hdc_pigeons(4, 3, all, off, lits);
    if (hdc_refute(12, n, off, lits, &r) != 20 || r.demands != 4 || r.groups != 3 || r.matched != 3) return 1;
    if (r.violator_demands != 4 || r.violator_groups != 3 || r.attempt != 1) return 2;
    if (hdc_group_of(1) == 0 || hdc_group_of(1) != hdc_group_of(4) || hdc_group_of(1) == hdc_group_of(2)) return 3;
    n = hdc_pigeons(3, 3, all, off, lits);
    if (hdc_refute(9, n, off, lits, &r) != 0 || r.attempt != 0 || r.matched != r.demands) return 4;
    if (hdc_refute(1, 2, unit_off, unit_lits, &r) != 0) return 5;
    if (hdc_refute(8, n, off, lits, &r) != -1) return 6;
    return 0;
}

/* Port: the excitation on a 2^-16 grid draws 2 to 6 pigeons, 2 to 6 holes and the holes each
 * pigeon may use (at least two). The verdict is compared with a search over all seatings.
 * y = { verdict 20 | 0, pigeons, holes, demands, groups, matched, |S|, |N(S)| }. */
int hdc_port(const double *x, int n, double *y, int m)
{
    int allow[6], off[128], lits[256], p, h, nc, verdict;
    unsigned char seat[64];
    static hdc_report r;
    uint64_t s = 0xC6A4A7935BD1E995u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 29;
    }
    p = 2 + (int)((s >> 8) % 5u);
    h = 2 + (int)((s >> 16) % 5u);
    for (int i = 0; i < p; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        allow[i] = (int)((s >> 33) & (s >> 41) & ((1u << h) - 1u)) | (1 << (i % h)) | (1 << ((i + 1) % h));
    }
    nc = hdc_pigeons(p, h, allow, off, lits);
    verdict = hdc_refute(p * h, nc, off, lits, &r);
    if (verdict < 0) return -2;
    /* seat[mask] = 1 when the first pigeons can take exactly the holes of mask */
    memset(seat, 0, sizeof(seat));
    seat[0] = 1;
    for (int i = 0; i < p; i++)
        for (int mask = (1 << h) - 1; mask >= 0; mask--) {
            int ok = 0;
            for (int j = 0; j < h; j++) ok |= ((mask >> j) & 1) && ((allow[i] >> j) & 1) && seat[mask ^ (1 << j)];
            seat[mask] = (unsigned char)ok;
        }
    int seated = 0;
    for (int mask = 0; mask < (1 << h); mask++) seated |= seat[mask];
    if ((verdict == 20) == seated) return -2;
    if (verdict == 20 && r.violator_groups >= r.violator_demands) return -2;
    double out[HDC_PORT_K] = { verdict, p, h, r.demands, r.groups, r.matched, r.violator_demands, r.violator_groups };
    int k = m < HDC_PORT_K ? m : HDC_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
