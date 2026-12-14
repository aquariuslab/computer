/* e10-paxos-synod-quorum-safety: the single-decree Paxos synod under an adversarial scheduler.
 *
 * A proposer picks a ballot no one has used, asks every acceptor to promise it (prepare), and on
 * promises from a quorum asks them to accept a value: the value of the highest-numbered accept
 * the promises report, or its own when they report none. An acceptor promises only upward and
 * accepts nothing below its promise. Two quorums always share an acceptor, and that acceptor
 * carries what was chosen into every later ballot, so no two learners decide differently, whatever
 * is dropped, repeated, reordered or crashed. rule 0 is the synod; rules 1 to 3 each remove one
 * clause (the promise, the majority, the inherited value) and are there to be caught. */

#include <stdint.h>
#include <string.h>
#include <math.h>

#define PXS_MAX_ACC 7
#define PXS_MAX_PROP 4
#define PXS_POOL 192
#define PXS_LOG 2048
#define PXS_PORT_K 8

/* log[i] = ballot * 4096 + acceptor * 512 + value: every accept, in the order it happened. */
typedef struct {
    int decided, live, value, agreement, validity, ballots, delivered, dropped, accepts;
    int log[PXS_LOG];
} pxs_outcome;

typedef struct { int kind, from, to, ballot, ab, val; } pxs_msg; /* 1 prepare 2 promise 3 accept 4 accepted */

typedef struct {
    uint64_t rng;
    int na, np, rule, quorum, count;
    pxs_msg pool[PXS_POOL];
    int promised[PXS_MAX_ACC], ab[PXS_MAX_ACC], av[PXS_MAX_ACC];
    int round[PXS_MAX_PROP], ballot[PXS_MAX_PROP], phase[PXS_MAX_PROP], got[PXS_MAX_PROP];
    int bb[PXS_MAX_PROP], bv[PXS_MAX_PROP], dead[PXS_MAX_PROP], chosen[PXS_MAX_PROP];
    int heard[PXS_MAX_PROP][PXS_MAX_ACC];
    pxs_outcome *out;
} pxs_sim;

/* Acceptors that must agree: a majority, or (rule 2) one fewer than a majority can spare. */
int pxs_quorum(int acceptors, int rule) { return rule == 2 ? acceptors / 2 : acceptors / 2 + 1; }

static uint32_t pxs_rand(pxs_sim *s, uint32_t n)
{
    s->rng ^= s->rng << 13; s->rng ^= s->rng >> 7; s->rng ^= s->rng << 17;
    return (uint32_t)((s->rng >> 33) % n);
}

static void pxs_send(pxs_sim *s, int kind, int from, int to, int ballot, int ab, int val)
{
    pxs_msg m = { kind, from, to, ballot, ab, val };
    if (s->count == PXS_POOL) { s->out->dropped++; return; }
    s->pool[s->count++] = m;
}

static void pxs_start(pxs_sim *s, int p)
{
    s->round[p]++;
    s->ballot[p] = s->round[p] * s->np + p + 1; /* unique to p, above all of p's earlier ballots */
    s->phase[p] = 1; s->got[p] = 0; s->bb[p] = 0; s->bv[p] = 101 + p;
    if (s->ballot[p] > s->out->ballots) s->out->ballots = s->ballot[p];
    for (int a = 0; a < s->na; a++) pxs_send(s, 1, p, a, s->ballot[p], 0, 0);
}

static void pxs_deliver(pxs_sim *s, pxs_msg m)
{
    pxs_outcome *o = s->out;
    o->delivered++;
    if (m.kind == 1) {
        if (m.ballot > s->promised[m.to]) {
            s->promised[m.to] = m.ballot;
            pxs_send(s, 2, m.to, m.from, m.ballot, s->ab[m.to], s->av[m.to]);
        }
    } else if (m.kind == 2) {
        int p = m.to, n = 0;
        if (s->dead[p] || s->phase[p] != 1 || m.ballot != s->ballot[p]) return;
        s->got[p] |= 1 << m.from;
        if (s->rule != 3 && m.ab > s->bb[p]) { s->bb[p] = m.ab; s->bv[p] = m.val; }
        for (int a = 0; a < s->na; a++) n += (s->got[p] >> a) & 1;
        if (n < s->quorum) return;
        s->phase[p] = 2;
        for (int a = 0; a < s->na; a++) pxs_send(s, 3, p, a, s->ballot[p], 0, s->bv[p]);
    } else if (m.kind == 3) {
        int a = m.to;
        if (m.ballot < s->promised[a] && s->rule != 1) return;
        if (m.ballot > s->promised[a]) s->promised[a] = m.ballot;
        s->ab[a] = m.ballot; s->av[a] = m.val;
        if (o->accepts < PXS_LOG) o->log[o->accepts] = m.ballot * 4096 + a * 512 + m.val;
        o->accepts++;
        for (int p = 0; p < s->np; p++) pxs_send(s, 4, a, p, m.ballot, 0, m.val);
    } else {
        int p = m.to, n = 0;
        if (s->dead[p]) return;
        s->heard[p][m.from] = m.ballot;
        for (int a = 0; a < s->na; a++) n += s->heard[p][a] == m.ballot;
        if (n < s->quorum) return;
        if (s->chosen[p] && s->chosen[p] != m.val) o->agreement = 0;
        s->chosen[p] = m.val;
    }
}

/* One action of the adversary: a proposer times out and starts over, a proposer crashes, or a
 * pending message is dropped, delivered, or delivered and left in the pool to arrive again. */
static void pxs_step(pxs_sim *s)
{
    uint32_t r = pxs_rand(s, 16);
    int p = (int)pxs_rand(s, (uint32_t)s->np), alive = 0;
    if (r < 3 || s->count == 0) {
        if (!s->dead[p]) pxs_start(s, p);
    } else if (r == 3) {
        for (int i = 0; i < s->np; i++) alive += !s->dead[i];
        if (alive > 1 && pxs_rand(s, 4) == 0) s->dead[p] = 1;
    } else {
        int i = (int)pxs_rand(s, (uint32_t)s->count);
        pxs_msg m = s->pool[i];
        if (r < 14) s->pool[i] = s->pool[--s->count];
        if (r < 6) s->out->dropped++; else pxs_deliver(s, m);
    }
}

/* One proposer runs alone and every message is delivered in order, until every live learner has
 * decided; then the outcome is drawn up. */
static void pxs_settle(pxs_sim *s)
{
    pxs_outcome *o = s->out;
    int leader = 0, done = 0;
    while (s->dead[leader]) leader++;
    for (int attempt = 0; attempt < 4096 && !done; attempt++) {
        pxs_start(s, leader);
        for (int guard = 0; guard < 8192 && s->count > 0; guard++) {
            pxs_msg m = s->pool[0];
            s->count--;
            memmove(s->pool, s->pool + 1, (size_t)s->count * sizeof(pxs_msg));
            pxs_deliver(s, m);
        }
        done = 1;
        for (int p = 0; p < s->np; p++) if (!s->dead[p] && !s->chosen[p]) done = 0;
    }
    for (int p = 0; p < s->np; p++) {
        if (s->dead[p]) continue;
        o->live++;
        if (!s->chosen[p]) continue;
        o->decided++;
        if (o->value && o->value != s->chosen[p]) o->agreement = 0;
        o->value = s->chosen[p];
        if (s->chosen[p] < 101 || s->chosen[p] > 100 + s->np) o->validity = 0;
    }
}

/* `steps` actions of the adversary, then the settlement. 0, or -1 on a bad argument. */
int pxs_run(uint64_t seed, int acceptors, int proposers, int steps, int rule, pxs_outcome *out)
{
    pxs_sim s;
    if (!out || acceptors < 1 || acceptors > PXS_MAX_ACC || proposers < 1 || proposers > PXS_MAX_PROP || steps < 0 || rule < 0 || rule > 3) return -1;
    memset(&s, 0, sizeof(s));
    memset(out, 0, sizeof(*out));
    out->agreement = 1; out->validity = 1;
    s.rng = seed * 0x9E3779B97F4A7C15u + 0x632BE59BD9B4E019u;
    if (s.rng == 0) s.rng = 1;
    s.na = acceptors; s.np = proposers; s.rule = rule; s.out = out;
    s.quorum = pxs_quorum(acceptors, rule);
    if (s.quorum < 1) s.quorum = 1;
    for (int i = 0; i < steps; i++) pxs_step(&s);
    pxs_settle(&s);
    return 0;
}

int pxs_selfcheck(void)
{
    pxs_outcome o;
    if (pxs_quorum(5, 0) != 3 || pxs_quorum(7, 0) != 4 || pxs_quorum(5, 2) != 2) return 1;
    for (int n = 3; n <= 7; n++) if (2 * pxs_quorum(n, 0) <= n || 2 * pxs_quorum(n, 2) > n) return 2;
    for (uint64_t seed = 1; seed <= 12; seed++) {
        if (pxs_run(seed, 3 + 2 * (int)(seed % 3), 2 + (int)(seed % 3), 40 * (int)seed, 0, &o) != 0) return 3;
        if (!o.agreement || !o.validity || o.decided != o.live || o.live < 1 || o.accepts > PXS_LOG) return 4;
    }
    if (pxs_run(7, 5, 3, 0, 0, &o) != 0 || o.value != 101 || o.decided != 3) return 5;
    if (pxs_run(1, 8, 2, 10, 0, &o) != -1 || pxs_run(1, 3, 2, 10, 4, &o) != -1 || pxs_run(1, 3, 2, 10, 0, NULL) != -1) return 6;
    return 0;
}

/* Port: the excitation, read on a 2^-16 grid, seeds one adversarial schedule of the synod.
 * y = { acceptors, proposers, steps, learners decided, value, highest ballot, deliveries, accepts }. */
int pxs_port(const double *x, int n, double *y, int m)
{
    pxs_outcome o;
    uint64_t s = 0x94D049BB133111EBu;
    double out[PXS_PORT_K];
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xD6E8FEB86659FD93u;
        s ^= s >> 32;
    }
    int acc = 3 + 2 * (int)(s % 3u), prop = 2 + (int)((s >> 8) % 3u), steps = 50 + (int)((s >> 16) % 200u);
    if (pxs_run(s, acc, prop, steps, 0, &o) != 0) return -2;
    if (!o.agreement || !o.validity || o.decided != o.live || o.value < 101 || o.value > 100 + prop) return -2;
    out[0] = acc; out[1] = prop; out[2] = steps; out[3] = o.decided;
    out[4] = o.value; out[5] = o.ballots; out[6] = o.delivered; out[7] = o.accepts;
    int k = m < PXS_PORT_K ? m : PXS_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
