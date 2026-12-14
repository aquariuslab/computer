#include <stdio.h>

#define HDC_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t hdc_t_state = 0xBB67AE8584CAA73Bu;
static uint32_t hdc_t_rand(void)
{
    hdc_t_state ^= hdc_t_state << 13; hdc_t_state ^= hdc_t_state >> 7; hdc_t_state ^= hdc_t_state << 17;
    return (uint32_t)(hdc_t_state >> 32);
}

/* Domino placement formula of a size x size board, with or without its two opposite corners:
 * per square "some domino covers it", then "no two dominoes cover it". Returns the clause count. */
static int hdc_t_board(int size, int mutilated, int *off, int *lits, int *nvars)
{
    static int cell[64][4], count[64];
    int n = 0, e = 0, dominoes = 0, cells = size * size;
    for (int s = 0; s < cells; s++) count[s] = 0;
    for (int s = 0; s < cells; s++) {
        int gone = mutilated && (s == 0 || s == cells - 1);
        if (gone) continue;
        if (s + size < cells && !(mutilated && s + size == cells - 1)) { dominoes++; cell[s][count[s]++] = dominoes; cell[s + size][count[s + size]++] = dominoes; }
        if (s % size != size - 1 && !(mutilated && s + 1 == cells - 1)) { dominoes++; cell[s][count[s]++] = dominoes; cell[s + 1][count[s + 1]++] = dominoes; }
    }
    for (int s = 0; s < cells; s++) {
        if (mutilated && (s == 0 || s == cells - 1)) continue;
        off[n++] = e;
        for (int k = 0; k < count[s]; k++) lits[e++] = cell[s][k];
        for (int a = 0; a < count[s]; a++)
            for (int b = a + 1; b < count[s]; b++) { off[n++] = e; lits[e++] = -cell[s][a]; lits[e++] = -cell[s][b]; }
    }
    off[n] = e;
    *nvars = dominoes;
    return n;
}

/* The same formula with its variables renamed and its clauses in another order. */
static void hdc_t_scramble(int nvars, int nclauses, const int *off, const int *lits, int *off2, int *lits2)
{
    static int rename[HDC_MAX_VARS + 1], order[HDC_MAX_CLAUSES];
    int e = 0;
    for (int v = 1; v <= nvars; v++) rename[v] = v;
    for (int v = nvars; v > 1; v--) { int w = 1 + (int)(hdc_t_rand() % (uint32_t)v), t = rename[v]; rename[v] = rename[w]; rename[w] = t; }
    for (int i = 0; i < nclauses; i++) order[i] = i;
    for (int i = nclauses - 1; i > 0; i--) { int j = (int)(hdc_t_rand() % (uint32_t)(i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
    for (int i = 0; i < nclauses; i++) {
        off2[i] = e;
        for (int k = off[order[i]]; k < off[order[i] + 1]; k++) lits2[e++] = lits[k] > 0 ? rename[lits[k]] : -rename[-lits[k]];
    }
    off2[nclauses] = e;
}

/* Oracle for the verdict: the certificate checked from the formula alone. The demands of S share
 * no literal, every literal of S has a group, two literals of one group are forbidden together by
 * a binary clause of the input, and S touches fewer groups than it has demands. */
static int hdc_t_certified(int nclauses, const int *off, const int *lits, const hdc_report *r)
{
    static int slit[2 * HDC_MAX_VARS + 2], sgroup[2 * HDC_MAX_VARS + 2];
    static unsigned char used[2 * HDC_MAX_VARS + 2];
    int n = 0, groups = 0;
    for (int d = 0; d < r->violator_demands; d++) {
        int c = r->violator[d];
        if (c < 0 || c >= nclauses) return 0;
        for (int k = off[c]; k < off[c + 1]; k++) {
            for (int j = 0; j < n; j++) if (slit[j] == lits[k]) return 0;
            slit[n] = lits[k];
            sgroup[n] = hdc_group_of(lits[k]);
            if (sgroup[n++] <= 0) return 0;
        }
    }
    for (int i = 0; i < 2 * HDC_MAX_VARS + 2; i++) used[i] = 0;
    for (int i = 0; i < n; i++) { if (!used[sgroup[i]]) groups++; used[sgroup[i]] = 1; }
    if (groups != r->violator_groups || groups >= r->violator_demands) return 0;
    for (int i = 0; i < n; i++)
        for (int j = i + 1; j < n; j++) {
            int forbidden = 0;
            if (sgroup[i] != sgroup[j]) continue;
            for (int c = 0; c < nclauses && !forbidden; c++)
                forbidden = off[c + 1] - off[c] == 2 &&
                    ((lits[off[c]] == -slit[i] && lits[off[c] + 1] == -slit[j]) || (lits[off[c]] == -slit[j] && lits[off[c] + 1] == -slit[i]));
            if (!forbidden) return 0;
        }
    return 1;
}

/* Oracle for restricted pigeonhole: can every pigeon take a hole of its own? Plain backtracking. */
static int hdc_t_seat(int i, int p, int h, const int *allow, int taken)
{
    if (i == p) return 1;
    for (int j = 0; j < h; j++)
        if (((allow[i] >> j) & 1) && !((taken >> j) & 1) && hdc_t_seat(i + 1, p, h, allow, taken | (1 << j))) return 1;
    return 0;
}

static int hdc_t_pigeons(int p, int h, const int *allow, int *off, int *lits)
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

int main(void)
{
    static int off[HDC_MAX_CLAUSES + 1], lits[4096], off2[HDC_MAX_CLAUSES + 1], lits2[4096], allow[16];
    static hdc_report r;
    int n, nvars, fired_family = 0, seated_family = 0, fired_random = 0, sat_random = 0, attempts[7] = { 0 };

    HDC_CHECK(hdc_selfcheck() == 0);

    /* n + 1 pigeons in n holes, n = 3 .. 9: all n + 1 demands against n groups. */
    for (int h = 3; h <= 9; h++) {
        for (int i = 0; i <= h; i++) allow[i] = (1 << h) - 1;
        n = hdc_t_pigeons(h + 1, h, allow, off, lits);
        HDC_CHECK(hdc_refute(h * (h + 1), n, off, lits, &r) == 20);
        HDC_CHECK(r.demands == h + 1 && r.groups == h && r.matched == h && r.violator_demands == h + 1 && r.violator_groups == h);
        HDC_CHECK(hdc_t_certified(n, off, lits, &r));
        /* negative_control: as many pigeons as holes can be seated; nothing is claimed */
        n = hdc_t_pigeons(h, h, allow, off, lits);
        HDC_CHECK(hdc_refute(h * h, n, off, lits, &r) == 0 && r.attempt == 0 && r.violator_demands == 0);
    }

    /* The mutilated board, as written and with variables renamed and clauses reordered. */
    int board_demands = 0, board_groups = 0;
    for (int size = 6; size <= 8; size += 2) {
        int majority = size * size / 2;
        n = hdc_t_board(size, 1, off, lits, &nvars);
        HDC_CHECK(hdc_refute(nvars, n, off, lits, &r) == 20 && hdc_t_certified(n, off, lits, &r));
        HDC_CHECK(r.demands == majority && r.groups == majority - 2 && r.violator_demands - r.violator_groups == 2);
        board_demands = r.violator_demands; board_groups = r.violator_groups;
        attempts[r.attempt]++;
        for (int t = 0; t < 6; t++) {
            hdc_t_scramble(nvars, n, off, lits, off2, lits2);
            HDC_CHECK(hdc_refute(nvars, n, off2, lits2, &r) == 20 && hdc_t_certified(n, off2, lits2, &r));
            HDC_CHECK(r.violator_demands > r.violator_groups);
            attempts[r.attempt]++;
        }
        /* negative_control: the whole board has a tiling; nothing is claimed */
        n = hdc_t_board(size, 0, off, lits, &nvars);
        HDC_CHECK(hdc_refute(nvars, n, off, lits, &r) == 0);
    }
    HDC_CHECK(board_demands == 32 && board_groups == 30);

    /* 400 seeded seating problems with restricted holes: refuted exactly when no seating exists. */
    for (int t = 0; t < 400; t++) {
        int p = 2 + (int)(hdc_t_rand() % 6u), h = 2 + (int)(hdc_t_rand() % 6u);
        for (int i = 0; i < p; i++)
            allow[i] = (int)(hdc_t_rand() & hdc_t_rand() & ((1u << h) - 1u)) | (1 << (int)(hdc_t_rand() % (uint32_t)h)) | (1 << (i % h));
        for (int i = 0; i < p; i++) if ((allow[i] & (allow[i] - 1)) == 0) allow[i] |= 1 << ((i + 1) % h);
        n = hdc_t_pigeons(p, h, allow, off, lits);
        int seated = hdc_t_seat(0, p, h, allow, 0);
        int verdict = hdc_refute(p * h, n, off, lits, &r);
        HDC_CHECK(verdict == (seated ? 0 : 20));
        if (verdict == 20) { HDC_CHECK(hdc_t_certified(n, off, lits, &r)); fired_family++; attempts[r.attempt]++; }
        else seated_family++;
    }
    HDC_CHECK(fired_family >= 50 && seated_family >= 50);

    /* Soundness on 300 seeded formulas of 6 to 12 variables: a few positive clauses of 2 or 3
     * literals, exclusions inside two to four random slots and some across them. Whenever a
     * violator is reported, no assignment satisfies the formula. */
    for (int t = 0; t < 300; t++) {
        int e = 0, satisfiable = 0, slots = 2 + (int)(hdc_t_rand() % 2u), slot[13];
        nvars = 6 + (int)(hdc_t_rand() % 7u);
        n = 0;
        for (int v = 1; v <= nvars; v++) slot[v] = (int)(hdc_t_rand() % (uint32_t)slots);
        for (int c = 3 + (int)(hdc_t_rand() % 4u); c > 0; c--) {
            off[n++] = e;
            for (int k = 2 + (int)(hdc_t_rand() % 2u); k > 0; k--) {
                int v = 1 + (int)(hdc_t_rand() % (uint32_t)nvars), fresh = 1;
                for (int j = off[n - 1]; j < e; j++) fresh &= lits[j] != v;
                if (fresh) lits[e++] = v; else k++;
            }
        }
        for (int a = 1; a <= nvars; a++)
            for (int b = a + 1; b <= nvars; b++)
                if (hdc_t_rand() % 8u < (slot[a] == slot[b] ? 7u : 1u)) { off[n++] = e; lits[e++] = -a; lits[e++] = -b; }
        off[n] = e;
        for (uint32_t bits = 0; bits < (1u << nvars) && !satisfiable; bits++) {
            int ok = 1;
            for (int i = 0; i < n && ok; i++) {
                int hit = 0;
                for (int k = off[i]; k < off[i + 1]; k++) hit |= (((bits >> ((lits[k] > 0 ? lits[k] : -lits[k]) - 1)) & 1u) != 0) == (lits[k] > 0);
                ok = hit;
            }
            satisfiable = ok;
        }
        int verdict = hdc_refute(nvars, n, off, lits, &r);
        HDC_CHECK(verdict == 0 || verdict == 20);
        /* negative_control: a formula with a model is never refuted */
        if (satisfiable) { HDC_CHECK(verdict == 0); sat_random++; }
        if (verdict == 20) { HDC_CHECK(!satisfiable && hdc_t_certified(n, off, lits, &r)); fired_random++; }
    }
    if (fired_random < 20 || sat_random < 20) { printf("FAIL split fired=%d sat=%d\n", fired_random, sat_random); return 1; }

    /* Two demands whose four literals exclude one another pairwise: one literal per demand in a
     * group leaves two groups and no violator; grouping freely gives one group for two demands. */
    static const int k4_off[9] = { 0, 2, 4, 6, 8, 10, 12, 14, 16 };
    static const int k4_lits[16] = { 1, 2, 3, 4, -1, -2, -3, -4, -1, -3, -1, -4, -2, -3, -2, -4 };
    HDC_CHECK(hdc_refute(4, 8, k4_off, k4_lits, &r) == 20 && r.attempt == 2 && r.demands == 2 && r.groups == 1);
    HDC_CHECK(hdc_t_certified(8, k4_off, k4_lits, &r));
    attempts[r.attempt]++;
    /* negative_control: without the exclusion of 2 and 3 the pair 2, 3 is a model */
    HDC_CHECK(hdc_refute(4, 6, k4_off, k4_lits, &r) == 0);

    lits[0] = 0;
    HDC_CHECK(hdc_refute(12, n, off, lits, &r) == -1 && hdc_refute(HDC_MAX_VARS + 1, 0, off, lits, &r) == -1 && hdc_refute(4, 0, off, lits, NULL) == -1);
    HDC_CHECK(hdc_group_of(0) == 0 && hdc_group_of(HDC_MAX_VARS + 1) == 0);

    double x[32], y1[HDC_PORT_K], y2[HDC_PORT_K];
    int port_fired = 0, port_seated = 0;
    for (int t = 0; t < 60; t++) {
        for (int i = 0; i < 32; i++) x[i] = (double)((int)(hdc_t_rand() % 2001u) - 1000) / 1000.0;
        HDC_CHECK(hdc_port(x, 32, y1, HDC_PORT_K) == HDC_PORT_K && hdc_port(x, 32, y2, HDC_PORT_K) == HDC_PORT_K);
        for (int i = 0; i < HDC_PORT_K; i++) HDC_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
        HDC_CHECK((y1[0] == 20.0 && y1[7] < y1[6]) || (y1[0] == 0.0 && y1[6] == 0.0));
        if (y1[0] == 20.0) port_fired++; else port_seated++;
    }
    HDC_CHECK(port_fired > 0 && port_seated > 0);
    HDC_CHECK(hdc_port(x, 3, y1, 2) == 2 && hdc_port(x, 0, y1, 2) == -1 && hdc_port(x, 3, NULL, 2) == -1);

    printf("hall-count: pigeonhole 4/3 to 10/9 refuted; mutilated 8x8 board refuted with %d demands on %d groups, also renamed and reordered (attempts 1..6 fired %d %d %d %d %d %d times); %d of 400 seatings refuted exactly when none exists; %d of 300 formulas refuted, none of the %d with a model PASS\n",
           board_demands, board_groups, attempts[1], attempts[2], attempts[3], attempts[4], attempts[5], attempts[6], fired_family, fired_random, sat_random);
    return 0;
}
