#include <stdio.h>

#define RGO_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t rgo_t_rng = 0x3C6EF372FE94F82Bu;
static uint32_t rgo_t_u32(void)
{
    rgo_t_rng ^= rgo_t_rng << 13; rgo_t_rng ^= rgo_t_rng >> 7; rgo_t_rng ^= rgo_t_rng << 17;
    return (uint32_t)(rgo_t_rng >> 32);
}

/* Independent recursive tree-DFS oracle for RGA order: children of each anchor are sorted by
 * descending (clock, replica), then emitted in pre-order (node, then children), filtering tombstones. */
typedef struct {
    rgo_id id;
    int parent;
    int32_t payload;
    uint8_t tomb;
} rgo_t_tnode;

static int rgo_t_dfs(const rgo_t_tnode *nodes, int nn, int cur, int32_t *out, int pos)
{
    int kids[RGO_MAX_NODES], nk = 0;
    if (cur > 0 && !nodes[cur].tomb) out[pos++] = nodes[cur].payload;
    for (int i = 1; i < nn; i++) if (nodes[i].parent == cur) kids[nk++] = i;
    for (int i = 0; i < nk; i++)
        for (int j = i + 1; j < nk; j++) {
            rgo_id a = nodes[kids[i]].id, b = nodes[kids[j]].id;
            if (b.clock > a.clock || (b.clock == a.clock && b.replica > a.replica)) {
                int tmp = kids[i]; kids[i] = kids[j]; kids[j] = tmp;
            }
        }
    for (int i = 0; i < nk; i++) pos = rgo_t_dfs(nodes, nn, kids[i], out, pos);
    return pos;
}

int main(void)
{
    int workloads = 0, schedules = 0, ops_total = 0;
    RGO_CHECK(rgo_selfcheck() == 0);

    /* 1. 80 seeded multi-replica concurrent workloads (4 replicas, up to 64 ops each):
     *    verify exact convergence across 12 random causal topological schedules + duplicate delivery,
     *    and exact agreement with the independent causal-tree DFS oracle! */
    for (int w = 0; w < 80; w++) {
        rgo_op ops[80];
        rgo_t_tnode tree[80];
        int n_ops = 20 + (w % 45);
        int nn = 1;
        uint32_t rep_clk[5] = { 0u, 0u, 0u, 0u, 0u };
        tree[0].id.clock = 0u; tree[0].id.replica = 0u; tree[0].parent = -1; tree[0].tomb = 1u;

        for (int i = 0; i < n_ops; i++) {
            uint32_t rep = 1u + (rgo_t_u32() % 4u);
            if (nn > 3 && (rgo_t_u32() % 5u) == 0u) {
                int target = 1 + (int)(rgo_t_u32() % (uint32_t)(nn - 1));
                ops[i].kind = RGO_OP_TOMBSTONE;
                ops[i].id = tree[target].id;
                ops[i].after = tree[0].id;
                ops[i].payload = 0;
                tree[target].tomb = 1u;
            } else {
                int anc = (int)(rgo_t_u32() % (uint32_t)nn);
                /* Lamport clock advances strictly past both local replica clock and ancestor clock */
                uint32_t c = rep_clk[rep];
                if (tree[anc].id.clock > c) c = tree[anc].id.clock;
                c++;
                rep_clk[rep] = c;
                ops[i].kind = RGO_OP_INSERT;
                ops[i].id.clock = c;
                ops[i].id.replica = rep;
                ops[i].after = tree[anc].id;
                ops[i].payload = (int32_t)((rgo_t_u32() % 10000u) + 1u);
                tree[nn].id = ops[i].id;
                tree[nn].parent = anc;
                tree[nn].payload = ops[i].payload;
                tree[nn].tomb = 0u;
                nn++;
            }
            ops_total++;
        }

        int32_t oracle_vis[RGO_MAX_NODES], got_vis[RGO_MAX_NODES];
        int oracle_len = rgo_t_dfs(tree, nn, 0, oracle_vis, 0);

        uint64_t ref_digest = 0u;
        for (int sch = 0; sch < 12; sch++) {
            rgo_doc d;
            uint8_t applied[80];
            memset(applied, 0, sizeof(applied));
            RGO_CHECK(rgo_init(&d) == 0);
            for (int step = 0; step < n_ops; step++) {
                int ready[80], nr = 0;
                for (int i = 0; i < n_ops; i++) {
                    if (applied[i]) continue;
                    int ok = (ops[i].kind == RGO_OP_INSERT)
                        ? (rgo_find(&d, ops[i].after) >= 0)
                        : (rgo_find(&d, ops[i].id) > 0);
                    if (ok) ready[nr++] = i;
                }
                RGO_CHECK(nr > 0);
                int pick = (sch == 0) ? ready[0] : (sch == 1) ? ready[nr - 1] : ready[rgo_t_u32() % (uint32_t)nr];
                RGO_CHECK(rgo_apply(&d, &ops[pick]) == 0);
                /* Re-apply one random already-applied op to prove idempotence */
                if ((rgo_t_u32() & 3u) == 0u) RGO_CHECK(rgo_apply(&d, &ops[pick]) == 0);
                applied[pick] = 1u;
            }
            int len = rgo_read_visible(&d, got_vis, RGO_MAX_NODES);
            RGO_CHECK(len == oracle_len);
            for (int k = 0; k < len; k++) RGO_CHECK(got_vis[k] == oracle_vis[k]);
            uint64_t dig = rgo_digest(&d);
            if (sch == 0) ref_digest = dig;
            else RGO_CHECK(dig == ref_digest);
            schedules++;
        }
        workloads++;
    }

    /* 2. negative_control: out-of-causal-order op, unknown tombstone, and conflicting payload refused. */
    rgo_doc d;
    RGO_CHECK(rgo_init(&d) == 0);
    rgo_op bad_orphan = { RGO_OP_INSERT, { 2u, 1u }, { 1u, 1u }, 42 };
    rgo_op bad_tomb = { RGO_OP_TOMBSTONE, { 9u, 2u }, { 0u, 0u }, 0 };
    rgo_op good = { RGO_OP_INSERT, { 1u, 1u }, { 0u, 0u }, 77 };
    rgo_op bad_clash = { RGO_OP_INSERT, { 1u, 1u }, { 0u, 0u }, 88 };
    RGO_CHECK(rgo_apply(&d, &bad_orphan) == -2);
    RGO_CHECK(rgo_apply(&d, &bad_tomb) == -2);
    RGO_CHECK(rgo_apply(&d, &good) == 0);
    RGO_CHECK(rgo_apply(&d, &bad_clash) == -3);
    RGO_CHECK(rgo_apply(&d, &bad_orphan) == 0); /* now predecessor exists */

    /* 3. Composition port checks. */
    double px[32], y1[RGO_PORT_K], y2[RGO_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(rgo_t_u32() % 2001u) - 1000) / 1000.0;
        RGO_CHECK(rgo_port(px, 32, y1, RGO_PORT_K) == RGO_PORT_K && rgo_port(px, 32, y2, RGO_PORT_K) == RGO_PORT_K);
        for (int i = 0; i < RGO_PORT_K; i++) RGO_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        RGO_CHECK(y1[4] == 1.0 && y1[0] == 24.0);
    }
    RGO_CHECK(rgo_port(px, 2, y1, 3) == 3 && rgo_port(NULL, 2, y1, 3) == -1 && rgo_port(px, 0, y1, 3) == -1);

    printf("rga-crdt: %d multi-replica workloads (%d ops) converge across %d causal schedules with duplicate replays and match tree-DFS oracle bit for bit, orphan and conflicting ops refused PASS\n",
           workloads, ops_total, schedules);
    return 0;
}
