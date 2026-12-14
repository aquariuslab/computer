/* c86-spatial-hash-observer-fanout: who sees whom, without asking every pair.
 *
 * Entities live in the cells of a uniform grid; the cell of a coordinate is its floor quotient by
 * the cell size, so the cells on both sides of zero have the same width. Only occupied cells hold
 * storage: an open-addressed table that closes its gaps when a cell empties, with the entities of a
 * cell on an intrusive list, so a move across a cell boundary is one unlink and one link.
 * An observer anchored at a point with a radius covers a box of cells and sees every entity in it.
 * Observers with the same box are one fanout group: the entities of the box are written once and
 * the subscribers once, and the group stands for (entities) x (subscribers) logical deliveries.
 *
 * shf_selfcheck and shf_port share static scratch and are not reentrant; every other entry point
 * works on the caller's shf_world and shf_plan. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define SHF_MAX_ENTITIES 4096
#define SHF_MAX_OBSERVERS 1024
#define SHF_TABLE 8192
#define SHF_PLAN_CAP 16384
#define SHF_COORD_MAX 268435456
#define SHF_PORT_K 12

typedef struct {
    int32_t cell, n_ent, n_obs, occupied;
    int32_t ex[SHF_MAX_ENTITIES], ey[SHF_MAX_ENTITIES];
    int32_t next[SHF_MAX_ENTITIES], prev[SHF_MAX_ENTITIES];
    int32_t tx[SHF_TABLE], ty[SHF_TABLE], head[SHF_TABLE]; /* head < 0: the slot is free */
    int32_t ox[SHF_MAX_OBSERVERS], oy[SHF_MAX_OBSERVERS], orad[SHF_MAX_OBSERVERS];
} shf_world;

typedef struct {
    int32_t groups, n_ent_refs, n_sub_refs;
    int64_t deliveries;
    int32_t box[SHF_MAX_OBSERVERS][4]; /* per group: cell x0, y0, x1, y1 */
    int32_t ent_off[SHF_MAX_OBSERVERS + 1], sub_off[SHF_MAX_OBSERVERS + 1];
    int32_t group_of[SHF_MAX_OBSERVERS];
    int32_t ent[SHF_PLAN_CAP], sub[SHF_MAX_OBSERVERS];
} shf_plan;

/* Floor quotient: the cell of a coordinate, the same rule on both sides of zero. */
int32_t shf_cell_of(int32_t coord, int32_t cell_size)
{
    int32_t q = coord / cell_size;
    return (coord % cell_size != 0 && coord < 0) ? q - 1 : q;
}

static uint32_t shf_slot_hash(int32_t cx, int32_t cy)
{
    uint32_t h = (uint32_t)cx * 0x9E3779B1u ^ (uint32_t)cy * 0x85EBCA77u;
    h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12;
    return h & (SHF_TABLE - 1);
}

/* The slot of a cell, or the free slot where it would go. */
static int shf_probe(const shf_world *w, int32_t cx, int32_t cy)
{
    uint32_t s = shf_slot_hash(cx, cy);
    while (w->head[s] >= 0 && (w->tx[s] != cx || w->ty[s] != cy)) s = (s + 1) & (SHF_TABLE - 1);
    return (int)s;
}

/* Frees slot s and moves the rest of its probe cluster up, so no tombstone is left. */
static void shf_release(shf_world *w, int s)
{
    uint32_t i = (uint32_t)s, j = i;
    for (;;) {
        j = (j + 1) & (SHF_TABLE - 1);
        if (w->head[j] < 0) break;
        uint32_t k = shf_slot_hash(w->tx[j], w->ty[j]);
        if ((i <= j) ? (i < k && k <= j) : (i < k || k <= j)) continue;
        w->tx[i] = w->tx[j]; w->ty[i] = w->ty[j]; w->head[i] = w->head[j];
        i = j;
    }
    w->head[i] = -1;
    w->occupied--;
}

static void shf_link(shf_world *w, int e)
{
    int32_t cx = shf_cell_of(w->ex[e], w->cell), cy = shf_cell_of(w->ey[e], w->cell);
    int s = shf_probe(w, cx, cy);
    if (w->head[s] < 0) { w->tx[s] = cx; w->ty[s] = cy; w->occupied++; }
    w->next[e] = w->head[s];
    w->prev[e] = -1;
    if (w->head[s] >= 0) w->prev[w->head[s]] = e;
    w->head[s] = e;
}

static void shf_unlink(shf_world *w, int e)
{
    int s = shf_probe(w, shf_cell_of(w->ex[e], w->cell), shf_cell_of(w->ey[e], w->cell));
    if (w->prev[e] >= 0) w->next[w->prev[e]] = w->next[e]; else w->head[s] = w->next[e];
    if (w->next[e] >= 0) w->prev[w->next[e]] = w->prev[e];
    if (w->head[s] < 0) shf_release(w, s);
}

static int shf_coord_ok(int32_t v) { return v >= -SHF_COORD_MAX && v <= SHF_COORD_MAX; }

int shf_init(shf_world *w, int32_t cell_size)
{
    if (!w || cell_size < 1 || cell_size > SHF_COORD_MAX) return -1;
    w->cell = cell_size; w->n_ent = 0; w->n_obs = 0; w->occupied = 0;
    for (int s = 0; s < SHF_TABLE; s++) w->head[s] = -1;
    return 0;
}

/* The new entity's index, or -1. */
int shf_add_entity(shf_world *w, int32_t x, int32_t y)
{
    if (!w || w->n_ent >= SHF_MAX_ENTITIES || !shf_coord_ok(x) || !shf_coord_ok(y)) return -1;
    int e = w->n_ent++;
    w->ex[e] = x; w->ey[e] = y;
    shf_link(w, e);
    return e;
}

/* 1 when the entity changed cell, 0 when it stayed in its cell, -1 on a bad argument. */
int shf_move_entity(shf_world *w, int e, int32_t x, int32_t y)
{
    if (!w || e < 0 || e >= w->n_ent || !shf_coord_ok(x) || !shf_coord_ok(y)) return -1;
    if (shf_cell_of(x, w->cell) == shf_cell_of(w->ex[e], w->cell) && shf_cell_of(y, w->cell) == shf_cell_of(w->ey[e], w->cell)) {
        w->ex[e] = x; w->ey[e] = y;
        return 0;
    }
    shf_unlink(w, e);
    w->ex[e] = x; w->ey[e] = y;
    shf_link(w, e);
    return 1;
}

int shf_add_observer(shf_world *w, int32_t x, int32_t y, int32_t radius)
{
    if (!w || w->n_obs >= SHF_MAX_OBSERVERS || !shf_coord_ok(x) || !shf_coord_ok(y) || radius < 0 || radius > SHF_COORD_MAX) return -1;
    int o = w->n_obs++;
    w->ox[o] = x; w->oy[o] = y; w->orad[o] = radius;
    return o;
}

/* Entities in the cells [c0x, c1x] x [c0y, c1y]: the count; the first `cap` of them go to out. */
static int shf_cells(const shf_world *w, int32_t c0x, int32_t c0y, int32_t c1x, int32_t c1y, int32_t *out, int cap)
{
    int n = 0;
    if (c1x < c0x || c1y < c0y) return 0;
    if (((int64_t)c1x - c0x + 1) * ((int64_t)c1y - c0y + 1) > w->occupied) {
        for (int s = 0; s < SHF_TABLE; s++) {
            if (w->head[s] < 0 || w->tx[s] < c0x || w->tx[s] > c1x || w->ty[s] < c0y || w->ty[s] > c1y) continue;
            for (int e = w->head[s]; e >= 0; e = w->next[e]) { if (n < cap) out[n] = e; n++; }
        }
        return n;
    }
    for (int32_t cy = c0y; cy <= c1y; cy++)
        for (int32_t cx = c0x; cx <= c1x; cx++)
            for (int e = w->head[shf_probe(w, cx, cy)]; e >= 0; e = w->next[e]) { if (n < cap) out[n] = e; n++; }
    return n;
}

/* Entities in every cell the box [x0, x1] x [y0, y1] touches. */
int shf_query_box(const shf_world *w, int32_t x0, int32_t y0, int32_t x1, int32_t y1, int32_t *out, int cap)
{
    if (!w || (!out && cap > 0) || cap < 0) return -1;
    return shf_cells(w, shf_cell_of(x0, w->cell), shf_cell_of(y0, w->cell), shf_cell_of(x1, w->cell), shf_cell_of(y1, w->cell), out, cap);
}

/* The cell box an observer covers. */
int shf_coverage(const shf_world *w, int o, int32_t box[4])
{
    if (!w || !box || o < 0 || o >= w->n_obs) return -1;
    box[0] = shf_cell_of(w->ox[o] - w->orad[o], w->cell); box[1] = shf_cell_of(w->oy[o] - w->orad[o], w->cell);
    box[2] = shf_cell_of(w->ox[o] + w->orad[o], w->cell); box[3] = shf_cell_of(w->oy[o] + w->orad[o], w->cell);
    return 0;
}

int shf_visible(const shf_world *w, int o, int32_t *out, int cap)
{
    int32_t b[4];
    if ((!out && cap > 0) || cap < 0 || shf_coverage(w, o, b) != 0) return -1;
    return shf_cells(w, b[0], b[1], b[2], b[3], out, cap);
}

/* One group per distinct coverage box. 0 built, -1 bad argument, -2 the plan does not fit. */
int shf_build_plan(const shf_world *w, shf_plan *p)
{
    int32_t b[4], fill[SHF_MAX_OBSERVERS];
    if (!w || !p) return -1;
    p->groups = 0; p->deliveries = 0;
    for (int o = 0; o < w->n_obs; o++) {
        int g = 0;
        shf_coverage(w, o, b);
        while (g < p->groups && memcmp(p->box[g], b, sizeof(b)) != 0) g++;
        if (g == p->groups) { memcpy(p->box[g], b, sizeof(b)); fill[g] = 0; p->groups++; }
        p->group_of[o] = g;
        fill[g]++;
    }
    p->sub_off[0] = 0;
    for (int g = 0; g < p->groups; g++) { p->sub_off[g + 1] = p->sub_off[g] + fill[g]; fill[g] = p->sub_off[g]; }
    for (int o = 0; o < w->n_obs; o++) p->sub[fill[p->group_of[o]]++] = o;
    p->ent_off[0] = 0;
    for (int g = 0; g < p->groups; g++) {
        int room = SHF_PLAN_CAP - p->ent_off[g];
        int n = shf_cells(w, p->box[g][0], p->box[g][1], p->box[g][2], p->box[g][3], p->ent + p->ent_off[g], room);
        if (n > room) return -2;
        p->ent_off[g + 1] = p->ent_off[g] + n;
        p->deliveries += (int64_t)n * (p->sub_off[g + 1] - p->sub_off[g]);
    }
    p->n_ent_refs = p->ent_off[p->groups];
    p->n_sub_refs = p->sub_off[p->groups];
    return 0;
}

static shf_world shf_scratch_world;
static shf_plan shf_scratch_plan;

int shf_selfcheck(void)
{
    shf_world *w = &shf_scratch_world;
    shf_plan *p = &shf_scratch_plan;
    int32_t seen[8];
    if (shf_cell_of(-1, 16) != -1 || shf_cell_of(-16, 16) != -1 || shf_cell_of(-17, 16) != -2) return 1;
    if (shf_cell_of(0, 16) != 0 || shf_cell_of(15, 16) != 0 || shf_cell_of(16, 16) != 1) return 2;
    if (shf_init(w, 16) != 0 || shf_init(w, 0) != -1 || shf_init(w, 16) != 0) return 3;
    if (shf_add_entity(w, -1, -1) != 0 || shf_add_entity(w, 0, 0) != 1 || shf_add_entity(w, 40, 5) != 2 || shf_add_entity(w, -20, 3) != 3) return 4;
    if (shf_add_observer(w, 0, 0, 8) != 0 || shf_add_observer(w, 2, 3, 8) != 1 || shf_add_observer(w, 40, 0, 1) != 2) return 5;
    if (w->occupied != 4 || shf_visible(w, 0, seen, 8) != 2 || shf_visible(w, 2, seen, 8) != 1 || seen[0] != 2) return 6;
    if (shf_build_plan(w, p) != 0 || p->groups != 2 || p->deliveries != 5 || p->n_ent_refs != 3 || p->n_sub_refs != 3) return 7;
    if (shf_move_entity(w, 1, 3, 3) != 0 || shf_move_entity(w, 1, -40, 0) != 1 || w->occupied != 4) return 8;
    if (shf_visible(w, 0, seen, 8) != 1 || seen[0] != 0) return 9;
    if (shf_move_entity(w, 0, -40, 1) != 1 || w->occupied != 3 || shf_visible(w, 0, seen, 8) != 0) return 10;
    if (shf_move_entity(w, 9, 0, 0) != -1 || shf_add_observer(w, 0, 0, -1) != -1) return 11;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, places 64 entities and 8 observers in [-128, 127]^2
 * on cells of 16. y = { entities, observers, occupied cells, groups, deliveries, plan size,
 * entities seen by observers 0..5 }. */
int shf_port(const double *x, int n, double *y, int m)
{
    shf_world *w = &shf_scratch_world;
    shf_plan *p = &shf_scratch_plan;
    uint64_t s = 0xA0761D6478BD642Fu;
    double out[SHF_PORT_K];
    int64_t total = 0;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 29;
    }
    shf_init(w, 16);
    for (int i = 0; i < 72; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        int32_t px = (int32_t)((s >> 40) & 255u) - 128, py = (int32_t)((s >> 24) & 255u) - 128;
        if (i < 64) shf_add_entity(w, px, py); else shf_add_observer(w, px, py, (int32_t)((s >> 50) & 63u));
    }
    if (shf_build_plan(w, p) != 0) return -2;
    for (int o = 0; o < 8; o++) {
        int32_t b[4];
        int direct = 0;
        shf_coverage(w, o, b);
        for (int e = 0; e < 64; e++) {
            int32_t cx = shf_cell_of(w->ex[e], 16), cy = shf_cell_of(w->ey[e], 16);
            direct += (cx >= b[0] && cx <= b[2] && cy >= b[1] && cy <= b[3]);
        }
        if (shf_visible(w, o, NULL, 0) != direct) return -2;
        total += direct;
        if (o < 6) out[6 + o] = direct;
    }
    if (total != p->deliveries) return -2;
    out[0] = 64.0; out[1] = 8.0; out[2] = w->occupied; out[3] = p->groups;
    out[4] = (double)p->deliveries; out[5] = p->n_ent_refs + p->n_sub_refs;
    int k = m < SHF_PORT_K ? m : SHF_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
