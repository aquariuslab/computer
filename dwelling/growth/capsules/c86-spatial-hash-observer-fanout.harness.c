#include <stdio.h>

#define SHF_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t shf_t_state = 0x6A09E667F3BCC909u;
static uint32_t shf_t_rand(void)
{
    shf_t_state ^= shf_t_state << 13; shf_t_state ^= shf_t_state >> 7; shf_t_state ^= shf_t_state << 17;
    return (uint32_t)(shf_t_state >> 32);
}
static int32_t shf_t_range(int32_t lo, int32_t hi) { return lo + (int32_t)(shf_t_rand() % (uint32_t)(hi - lo + 1)); }

/* Oracle floor quotient, by the defining inequality q * b <= a < (q + 1) * b. */
static int32_t shf_t_floor(int32_t a, int32_t b)
{
    int64_t q = (int64_t)(floor((double)a / (double)b));
    while (q * b > a) q--;
    while ((q + 1) * b <= a) q++;
    return (int32_t)q;
}

/* Oracle: does observer o cover entity e? Every pair is asked; no grid is consulted. */
static int shf_t_covers(const shf_world *w, int o, int e, int truncating)
{
    int32_t cs = w->cell;
    int32_t lo_x = w->ox[o] - w->orad[o], hi_x = w->ox[o] + w->orad[o], lo_y = w->oy[o] - w->orad[o], hi_y = w->oy[o] + w->orad[o];
    if (truncating) {
        int32_t cx = w->ex[e] / cs, cy = w->ey[e] / cs;
        return cx >= lo_x / cs && cx <= hi_x / cs && cy >= lo_y / cs && cy <= hi_y / cs;
    }
    int32_t cx = shf_t_floor(w->ex[e], cs), cy = shf_t_floor(w->ey[e], cs);
    return cx >= shf_t_floor(lo_x, cs) && cx <= shf_t_floor(hi_x, cs) && cy >= shf_t_floor(lo_y, cs) && cy <= shf_t_floor(hi_y, cs);
}

static shf_world shf_t_w, shf_t_fresh;
static shf_plan shf_t_plan;
static int32_t shf_t_list[SHF_MAX_ENTITIES];
static unsigned char shf_t_mark[SHF_MAX_ENTITIES];

/* 0 when the grid's visible set of observer o is exactly the all-pairs set; the set size goes to *count. */
static int shf_t_same_set(const shf_world *w, int o, int *count)
{
    int n = shf_visible(w, o, shf_t_list, SHF_MAX_ENTITIES), want = 0;
    if (n < 0 || n > w->n_ent) return 1;
    memset(shf_t_mark, 0, sizeof(shf_t_mark));
    for (int i = 0; i < n; i++) {
        if (shf_t_mark[shf_t_list[i]]) return 2;
        shf_t_mark[shf_t_list[i]] = 1;
    }
    for (int e = 0; e < w->n_ent; e++) {
        int c = shf_t_covers(w, o, e, 0);
        if (c != shf_t_mark[e]) return 3;
        want += c;
    }
    *count = want;
    return n == want ? 0 : 4;
}

static int shf_t_distinct_cells(const shf_world *w)
{
    int distinct = 0;
    for (int e = 0; e < w->n_ent; e++) {
        int first = 1;
        for (int f = 0; f < e && first; f++)
            first = !(shf_t_floor(w->ex[f], w->cell) == shf_t_floor(w->ex[e], w->cell) && shf_t_floor(w->ey[f], w->cell) == shf_t_floor(w->ey[e], w->cell));
        distinct += first;
    }
    return distinct;
}

int main(void)
{
    shf_world *w = &shf_t_w, *fresh = &shf_t_fresh;
    shf_plan *p = &shf_t_plan;
    int worlds = 0, moves = 0, crossings = 0, truncation_differs = 0;
    long long pairs_checked = 0, deliveries_total = 0;

    SHF_CHECK(shf_selfcheck() == 0);

    /* Seeded worlds on both sides of zero: every observer's set and the delivery count against all pairs. */
    for (int t = 0; t < 24; t++) {
        int32_t cs = 1 + (int32_t)(shf_t_rand() % 40u);
        int ne = 100 + (int)(shf_t_rand() % 300u), no = 20 + (int)(shf_t_rand() % 60u);
        long long all_pairs = 0;
        SHF_CHECK(shf_init(w, cs) == 0);
        for (int e = 0; e < ne; e++) SHF_CHECK(shf_add_entity(w, shf_t_range(-600, 600), shf_t_range(-600, 600)) == e);
        for (int o = 0; o < no; o++) {
            int32_t ox = shf_t_range(-600, 600), oy = shf_t_range(-600, 600);
            /* every fourth observer shares the anchor and radius of the one before it */
            if (o % 4 == 3) SHF_CHECK(shf_add_observer(w, w->ox[o - 1], w->oy[o - 1], w->orad[o - 1]) == o);
            else SHF_CHECK(shf_add_observer(w, ox, oy, shf_t_range(0, 150)) == o);
        }
        SHF_CHECK(w->occupied == shf_t_distinct_cells(w));
        for (int o = 0; o < no; o++) {
            int count = 0;
            SHF_CHECK(shf_t_same_set(w, o, &count) == 0);
            all_pairs += count;
            for (int e = 0; e < ne; e++) truncation_differs += shf_t_covers(w, o, e, 0) != shf_t_covers(w, o, e, 1);
        }
        SHF_CHECK(shf_build_plan(w, p) == 0);
        SHF_CHECK(p->deliveries == all_pairs && p->n_sub_refs == no && p->groups <= no - no / 4);
        /* every subscriber of a group sees exactly the group's entity list */
        for (int g = 0; g < p->groups; g++) {
            int ents = p->ent_off[g + 1] - p->ent_off[g];
            for (int k = p->sub_off[g]; k < p->sub_off[g + 1]; k++) {
                int count = 0;
                SHF_CHECK(p->group_of[p->sub[k]] == g && shf_t_same_set(w, p->sub[k], &count) == 0 && count == ents);
                for (int i = p->ent_off[g]; i < p->ent_off[g + 1]; i++) SHF_CHECK(shf_t_mark[p->ent[i]] == 1);
            }
        }
        pairs_checked += (long long)ne * no;
        deliveries_total += all_pairs;
        worlds++;

        /* Moves, many of them across cell boundaries and across zero, against a world built afresh. */
        for (int k = 0; k < 400; k++) {
            int e = (int)(shf_t_rand() % (uint32_t)ne);
            int32_t nx = w->ex[e] + shf_t_range(-2 * cs, 2 * cs), ny = w->ey[e] + shf_t_range(-2 * cs, 2 * cs);
            int crossed = shf_t_floor(nx, cs) != shf_t_floor(w->ex[e], cs) || shf_t_floor(ny, cs) != shf_t_floor(w->ey[e], cs);
            SHF_CHECK(shf_move_entity(w, e, nx, ny) == crossed);
            moves++;
            crossings += crossed;
        }
        SHF_CHECK(shf_init(fresh, cs) == 0);
        for (int e = 0; e < ne; e++) SHF_CHECK(shf_add_entity(fresh, w->ex[e], w->ey[e]) == e);
        for (int o = 0; o < no; o++) SHF_CHECK(shf_add_observer(fresh, w->ox[o], w->oy[o], w->orad[o]) == o);
        SHF_CHECK(w->occupied == fresh->occupied && w->occupied == shf_t_distinct_cells(w));
        for (int o = 0; o < no; o++) {
            int a = 0, b = 0;
            SHF_CHECK(shf_t_same_set(w, o, &a) == 0 && shf_t_same_set(fresh, o, &b) == 0 && a == b);
        }
    }

    /* 1000 entities and 1000 observers on one anchor cell: one group, a million deliveries, 2000 references. */
    SHF_CHECK(shf_init(w, 64) == 0);
    for (int e = 0; e < 1000; e++) SHF_CHECK(shf_add_entity(w, shf_t_range(-64, 63), shf_t_range(-64, 63)) == e);
    for (int o = 0; o < 1000; o++) SHF_CHECK(shf_add_observer(w, 5, -7, 40) == o);
    SHF_CHECK(shf_build_plan(w, p) == 0 && p->groups == 1 && p->deliveries == 1000000);
    SHF_CHECK(p->n_ent_refs + p->n_sub_refs <= 2000 && p->n_ent_refs == 1000 && p->n_sub_refs == 1000);
    /* one observer steps to another coverage: a second group forms and the count follows */
    w->orad[999] = 200;
    SHF_CHECK(shf_build_plan(w, p) == 0 && p->groups == 2 && p->deliveries == 1000000);
    w->orad[999] = 0; w->ox[999] = 4000;
    SHF_CHECK(shf_build_plan(w, p) == 0 && p->groups == 2 && p->deliveries == 999000);

    /* Shared invariant with the Cycle 80 spatial-hash pair solver: the pairs within a radius found
     * through the grid are the pairs found by asking every pair. */
    long long grid_pairs = 0, brute_pairs = 0, grid_sum = 0, brute_sum = 0;
    SHF_CHECK(shf_init(w, 16) == 0);
    for (int e = 0; e < 500; e++) SHF_CHECK(shf_add_entity(w, shf_t_range(-200, 200), shf_t_range(-200, 200)) == e);
    for (int i = 0; i < 500; i++) {
        int n = shf_query_box(w, w->ex[i] - 12, w->ey[i] - 12, w->ex[i] + 12, w->ey[i] + 12, shf_t_list, SHF_MAX_ENTITIES);
        SHF_CHECK(n >= 1 && n <= 500);
        for (int k = 0; k < n; k++) {
            int j = shf_t_list[k];
            long long dx = w->ex[i] - w->ex[j], dy = w->ey[i] - w->ey[j];
            if (j > i && dx * dx + dy * dy <= 144) { grid_pairs++; grid_sum += (long long)i * 500 + j; }
        }
        for (int j = i + 1; j < 500; j++) {
            long long dx = w->ex[i] - w->ex[j], dy = w->ey[i] - w->ey[j];
            if (dx * dx + dy * dy <= 144) { brute_pairs++; brute_sum += (long long)i * 500 + j; }
        }
    }
    SHF_CHECK(grid_pairs == brute_pairs && grid_sum == brute_sum && brute_pairs > 100);

    /* negative_control: truncating division files a negative coordinate in the wrong cell. */
    SHF_CHECK(shf_cell_of(-1, 16) == -1 && -1 / 16 == 0 && shf_cell_of(-1, 16) != -1 / 16);
    SHF_CHECK(shf_cell_of(-33, 16) == shf_t_floor(-33, 16) && shf_cell_of(-33, 16) != -33 / 16);
    SHF_CHECK(truncation_differs > 0);
    /* negative_control: an altered world (one entity moved behind the grid's back) is caught by the all-pairs oracle. */
    SHF_CHECK(shf_init(w, 16) == 0 && shf_add_entity(w, 5, 5) == 0 && shf_add_observer(w, 0, 0, 10) == 0);
    int count = 0;
    SHF_CHECK(shf_t_same_set(w, 0, &count) == 0 && count == 1);
    w->ex[0] = 500;
    SHF_CHECK(shf_t_same_set(w, 0, &count) != 0);
    SHF_CHECK(shf_add_entity(w, SHF_COORD_MAX + 1, 0) == -1 && shf_build_plan(NULL, p) == -1);

    /* Composition port: total, finite and a function of its input. */
    double x[32], y1[SHF_PORT_K], y2[SHF_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)shf_t_range(-1000, 1000) / 1000.0;
    SHF_CHECK(shf_port(x, 32, y1, SHF_PORT_K) == SHF_PORT_K && shf_port(x, 32, y2, SHF_PORT_K) == SHF_PORT_K);
    for (int i = 0; i < SHF_PORT_K; i++) SHF_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
    SHF_CHECK(y1[0] == 64.0 && y1[1] == 8.0 && y1[3] >= 1.0 && y1[3] <= 8.0 && y1[4] <= 512.0);
    x[7] = -2.5;
    SHF_CHECK(shf_port(x, 8, y2, 5) == 5 && shf_port(x, 0, y2, 5) == -1 && shf_port(x, 8, NULL, 5) == -1);

    printf("observer-fanout: %d worlds, %lld observer-entity pairs agree with all-pairs (%lld deliveries), %d moves (%d across cells) equal a rebuild, 1000 x 1000 in one group = 1000000 deliveries on 2000 references, %lld radius pairs equal brute force, truncation differs on %d pairs PASS\n",
           worlds, pairs_checked, deliveries_total, moves, crossings, brute_pairs, truncation_differs);
    return 0;
}
