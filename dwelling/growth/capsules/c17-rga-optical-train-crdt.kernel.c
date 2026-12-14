/* c17-rga-optical-train-crdt: Replicated Growable Array (RGA) causal sequence CRDT.
 *
 * Every inserted pulse carries a globally unique Lamport identifier (clock, replica) and points to
 * the identifier of its causal left predecessor (0, 0 for head). Concurrent insertions after the
 * same predecessor are totally ordered by descending (clock, replica), skipping over the causal
 * subtree of any higher-priority sibling. Deletions set a monotone tombstone flag. Therefore any
 * permutation of causally valid delivery orders, including duplicate deliveries, converges bit for
 * bit to the identical visible sequence (Strong Eventual Consistency). */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define RGO_MAX_NODES 256
#define RGO_PORT_K 8

typedef struct {
    uint32_t clock;
    uint32_t replica;
} rgo_id;

enum {
    RGO_OP_INSERT = 1,
    RGO_OP_TOMBSTONE = 2
};

typedef struct {
    int kind;
    rgo_id id;
    rgo_id after;
    int32_t payload;
} rgo_op;

typedef struct {
    rgo_id id;
    int32_t payload;
    int next;        /* index in nodes[], or -1 for end */
    uint8_t tomb;
} rgo_node;

typedef struct {
    int count; /* index 0 is sentinel HEAD (clock=0, replica=0) */
    uint32_t max_clock;
    rgo_node nodes[RGO_MAX_NODES];
} rgo_doc;

static int rgo_id_eq(rgo_id a, rgo_id b) { return a.clock == b.clock && a.replica == b.replica; }

/* Strict total order on non-head ids: > 0 when a > b (higher clock, then higher replica). */
static int rgo_id_cmp(rgo_id a, rgo_id b)
{
    if (a.clock != b.clock) return (a.clock > b.clock) ? 1 : -1;
    if (a.replica != b.replica) return (a.replica > b.replica) ? 1 : -1;
    return 0;
}

static int rgo_find(const rgo_doc *d, rgo_id id)
{
    for (int i = 0; i < d->count; i++)
        if (rgo_id_eq(d->nodes[i].id, id)) return i;
    return -1;
}

int rgo_init(rgo_doc *d)
{
    if (!d) return -1;
    memset(d, 0, sizeof(*d));
    d->count = 1;
    d->nodes[0].id.clock = 0u;
    d->nodes[0].id.replica = 0u;
    d->nodes[0].next = -1;
    d->nodes[0].tomb = 1u;
    return 0;
}

/* Applies one RGA insert or tombstone op.
 * Returns 0 on success (including idempotent duplicate), -1 bad args/full, -2 missing causal target,
 * -3 conflicting duplicate id with different payload. */
int rgo_apply(rgo_doc *d, const rgo_op *op)
{
    if (!d || !op || d->count < 1 || d->count > RGO_MAX_NODES) return -1;
    if (op->kind == RGO_OP_INSERT) {
        if (op->id.clock == 0u) return -1;
        int ex = rgo_find(d, op->id);
        if (ex >= 0) return (d->nodes[ex].payload == op->payload) ? 0 : -3;
        int prev = rgo_find(d, op->after);
        if (prev < 0) return -2;
        if (d->count >= RGO_MAX_NODES) return -1;
        /* Walk past every following node whose id > op->id (RGA causal-tree invariant: any child
         * of a higher-id sibling also has strictly higher Lamport clock > op->id when clocks respect causality). */
        int cur = prev;
        while (d->nodes[cur].next >= 0) {
            int nxt = d->nodes[cur].next;
            if (rgo_id_cmp(d->nodes[nxt].id, op->id) > 0) cur = nxt;
            else break;
        }
        int idx = d->count++;
        d->nodes[idx].id = op->id;
        d->nodes[idx].payload = op->payload;
        d->nodes[idx].tomb = 0u;
        d->nodes[idx].next = d->nodes[cur].next;
        d->nodes[cur].next = idx;
        if (op->id.clock > d->max_clock) d->max_clock = op->id.clock;
        return 0;
    } else if (op->kind == RGO_OP_TOMBSTONE) {
        if (op->id.clock == 0u) return -1;
        int idx = rgo_find(d, op->id);
        if (idx <= 0) return -2;
        d->nodes[idx].tomb = 1u;
        return 0;
    }
    return -1;
}

/* Reads visible (non-tombstoned) payloads in sequence order. Returns count written or -1. */
int rgo_read_visible(const rgo_doc *d, int32_t *out, int cap)
{
    if (!d || d->count < 1 || (!out && cap > 0) || cap < 0) return -1;
    int n = 0, cur = d->nodes[0].next, guard = 0;
    while (cur >= 0 && guard++ < RGO_MAX_NODES) {
        if (!d->nodes[cur].tomb) {
            if (out && n < cap) out[n] = d->nodes[cur].payload;
            n++;
        }
        cur = d->nodes[cur].next;
    }
    return n;
}

/* FNV-1a 64-bit digest of the visible sequence. */
uint64_t rgo_digest(const rgo_doc *d)
{
    uint64_t h = 0xCBF29CE484222325u;
    if (!d || d->count < 1) return 0u;
    int cur = d->nodes[0].next, guard = 0;
    while (cur >= 0 && guard++ < RGO_MAX_NODES) {
        if (!d->nodes[cur].tomb) {
            uint64_t v = (uint64_t)(uint32_t)d->nodes[cur].payload;
            h = (h ^ v) * 0x100000001B3u;
            h = (h ^ ((uint64_t)d->nodes[cur].id.clock << 32 | d->nodes[cur].id.replica)) * 0x100000001B3u;
        }
        cur = d->nodes[cur].next;
    }
    return h;
}

int rgo_selfcheck(void)
{
    rgo_doc a, b;
    rgo_id head = { 0u, 0u };
    rgo_op ops[5] = {
        { RGO_OP_INSERT, { 1u, 1u }, head, 10 },
        { RGO_OP_INSERT, { 1u, 2u }, head, 20 },
        { RGO_OP_INSERT, { 2u, 1u }, { 1u, 1u }, 11 },
        { RGO_OP_INSERT, { 2u, 2u }, { 1u, 2u }, 21 },
        { RGO_OP_TOMBSTONE, { 1u, 1u }, head, 0 },
    };
    int ord_a[5] = { 0, 1, 2, 3, 4 }, ord_b[5] = { 1, 3, 0, 4, 2 };
    int32_t va[8], vb[8];
    if (rgo_init(&a) != 0 || rgo_init(&b) != 0) return 1;
    for (int i = 0; i < 5; i++) {
        if (rgo_apply(&a, &ops[ord_a[i]]) != 0) return 2;
        if (rgo_apply(&b, &ops[ord_b[i]]) != 0) return 3;
    }
    /* Duplicate apply is idempotent */
    if (rgo_apply(&a, &ops[1]) != 0 || rgo_apply(&a, &ops[4]) != 0) return 4;
    int na = rgo_read_visible(&a, va, 8), nb = rgo_read_visible(&b, vb, 8);
    if (na != 3 || nb != 3 || rgo_digest(&a) != rgo_digest(&b)) return 5;
    if (va[0] != 20 || va[1] != 21 || va[2] != 11) return 6;
    /* Out-of-causal-order insert and conflicting duplicate payload are refused */
    rgo_op orphan = { RGO_OP_INSERT, { 5u, 1u }, { 4u, 9u }, 99 };
    rgo_op clash  = { RGO_OP_INSERT, { 1u, 2u }, head, 999 };
    if (rgo_apply(&a, &orphan) != -2 || rgo_apply(&a, &clash) != -3) return 7;
    return 0;
}

/* Port: the excitation generates a 3-replica causal edit trace of 24 ops, applies it in forward
 * and reverse-replica causal schedules, and verifies exact SEC convergence.
 * y = { ops, replicas, visible_len, tombstones, exact_match, digest_lo16, digest_hi16, max_clock }. */
int rgo_port(const double *x, int n, double *y, int m)
{
    rgo_doc a, b;
    rgo_op ops[32];
    int n_ops = 24, n_tomb = 0;
    uint64_t s = 0x72676F5F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    rgo_id created[32];
    int n_created = 1;
    created[0].clock = 0u; created[0].replica = 0u;
    uint32_t clk = 0u;
    for (int i = 0; i < n_ops; i++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        int do_del = (n_created > 4 && ((s >> 61) == 0u));
        if (do_del) {
            int pick = 1 + (int)((s >> 40) % (uint64_t)(n_created - 1));
            ops[i].kind = RGO_OP_TOMBSTONE;
            ops[i].id = created[pick];
            ops[i].after = created[0];
            ops[i].payload = 0;
            n_tomb++;
        } else {
            uint32_t rep = 1u + (uint32_t)((s >> 50) % 3u);
            int anc = (int)((s >> 36) % (uint64_t)n_created);
            if (created[anc].clock >= clk) clk = created[anc].clock + 1u;
            else clk++;
            ops[i].kind = RGO_OP_INSERT;
            ops[i].id.clock = clk;
            ops[i].id.replica = rep;
            ops[i].after = created[anc];
            ops[i].payload = (int32_t)((s >> 16) & 0xFFFFu);
            created[n_created++] = ops[i].id;
        }
    }
    rgo_init(&a); rgo_init(&b);
    for (int i = 0; i < n_ops; i++) if (rgo_apply(&a, &ops[i]) != 0) return -2;
    /* Causal schedule B: prioritize replica 3, then 2, then 1 whenever causal dependencies are ready */
    uint8_t done[32];
    memset(done, 0, sizeof(done));
    for (int step = 0; step < n_ops; step++) {
        int chosen = -1;
        for (int i = 0; i < n_ops; i++) {
            if (done[i]) continue;
            int ready = (ops[i].kind == RGO_OP_INSERT) ? (rgo_find(&b, ops[i].after) >= 0) : (rgo_find(&b, ops[i].id) > 0);
            if (!ready) continue;
            if (chosen < 0 || ops[i].id.replica > ops[chosen].id.replica) chosen = i;
        }
        if (chosen < 0 || rgo_apply(&b, &ops[chosen]) != 0) return -2;
        done[chosen] = 1u;
    }
    uint64_t da = rgo_digest(&a), db = rgo_digest(&b);
    if (da != db) return -2;
    int vis = rgo_read_visible(&a, NULL, 0);
    double out[RGO_PORT_K] = {
        (double)n_ops, 3.0, (double)vis, (double)n_tomb, 1.0,
        (double)(da & 0xFFFFu), (double)((da >> 16) & 0xFFFFu), (double)a.max_clock
    };
    int k = m < RGO_PORT_K ? m : RGO_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
