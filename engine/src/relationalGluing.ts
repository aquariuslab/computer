// Authored by: @greebledmind
/**
 * Relational gluing across a network of vessels (Principia Computandi Monadica §5).
 *
 *   treeGlue          eq. 11 vertex messages; exact projections on a forest (Theorem 5.1)
 *   arcConsistency    the same narrowing operator saturated on any graph (§5.3);
 *                     exact on trees, only locally consistent on cycles
 *   junctionGlue      eq. 12 separator messages over a min-degree tree decomposition;
 *                     exact on any graph, cost exponential in the width only
 *   enumerate*        brute force, the ground truth the tests compare against
 *
 * A message is a Da'at relation on its separator: the set of separator tuples the
 * sender can support, each with one witness (an assignment of the sender's bag).
 * An empty message is a refutation. The receiving vessel decides from its own
 * constraints and the messages it has received; no vessel reads another's state.
 */

export interface Factor {
  readonly scope: readonly number[];
  /** Allowed tuples over `scope`, keyed by `tupleKey`. */
  readonly allowed: ReadonlySet<string>;
}

export interface Csp {
  /** Domain size of each variable 0..n−1. */
  readonly domains: readonly number[];
  readonly factors: readonly Factor[];
}

export const tupleKey = (t: readonly number[]) => t.join(',');

export function factor(scope: number[], tuples: number[][]): Factor {
  return { scope, allowed: new Set(tuples.map(tupleKey)) };
}

function* assignments(domains: readonly number[], vars: readonly number[]): Generator<number[]> {
  const x = vars.map(() => 0);
  if (vars.some((v) => domains[v] === 0)) return;
  for (;;) {
    yield [...x];
    let i = vars.length - 1;
    while (i >= 0 && ++x[i] === domains[vars[i]]) x[i--] = 0;
    if (i < 0) return;
  }
}

function satisfies(f: Factor, value: (v: number) => number): boolean {
  return f.allowed.has(tupleKey(f.scope.map(value)));
}

/** Brute-force projections D_v = { x_v : x extends to a global solution }. */
export function enumerateProjections(csp: Csp): Set<number>[] {
  const n = csp.domains.length;
  const all = Array.from({ length: n }, (_, i) => i);
  const D = all.map(() => new Set<number>());
  for (const a of assignments(csp.domains, all)) if (csp.factors.every((f) => satisfies(f, (v) => a[v]))) a.forEach((x, v) => D[v].add(x));
  return D;
}

export function enumerateCount(csp: Csp): number {
  const all = csp.domains.map((_, i) => i);
  let n = 0;
  for (const _ of assignments(csp.domains, all)) n++;
  return n;
}

// ── interaction graphs: unary Q_v and binary R_uv ────────────────────────────

export interface InteractionGraph {
  readonly domains: readonly number[];
  readonly Q: readonly ReadonlySet<number>[];
  /** Edge relations keyed "u-v" with u < v; pairs are [x_u, x_v]. */
  readonly R: ReadonlyMap<string, readonly [number, number][]>;
}

export function graphEdges(g: InteractionGraph): [number, number][] {
  return [...g.R.keys()].map((k) => k.split('-').map(Number) as [number, number]);
}

export function neighbors(g: InteractionGraph, u: number): number[] {
  const out = new Set<number>();
  for (const [a, b] of graphEdges(g)) {
    if (a === u) out.add(b);
    if (b === u) out.add(a);
  }
  return [...out].sort((x, y) => x - y);
}

function allows(g: InteractionGraph, u: number, xu: number, v: number, xv: number): boolean {
  const pairs = u < v ? g.R.get(`${u}-${v}`) : g.R.get(`${v}-${u}`);
  if (!pairs) return false;
  return pairs.some(([a, b]) => (u < v ? a === xu && b === xv : a === xv && b === xu));
}

export function graphToCsp(g: InteractionGraph): Csp {
  const factors: Factor[] = g.domains.map((_, v) => factor([v], [...g.Q[v]].map((x) => [x])));
  for (const [key, pairs] of g.R) factors.push(factor(key.split('-').map(Number), pairs.map((p) => [...p])));
  return { domains: g.domains, factors };
}

/** Eq. 11: m_{u→v} = { x_v : ∃ x_u ∈ Q_u, agreed by u's other inbound messages, (x_u, x_v) ∈ R_uv }. */
function vertexMessage(g: InteractionGraph, u: number, v: number, inbox: Map<number, Set<number>>): Map<number, number> {
  const out = new Map<number, number>(); // x_v → witness x_u
  for (const xu of [...g.Q[u]].sort((a, b) => a - b)) {
    let ok = true;
    for (const [w, msg] of inbox) if (w !== v && !msg.has(xu)) ok = false;
    if (!ok) continue;
    for (let xv = 0; xv < g.domains[v]; xv++) if (!out.has(xv) && allows(g, u, xu, v, xv)) out.set(xv, xu);
  }
  return out;
}

export interface GlueResult {
  readonly D: Set<number>[];
  readonly messages: number;
  /** Messages whose relation was empty (Da'at refutations). */
  readonly refutations: number;
}

/** Theorem 5.1: one inward and one outward sweep give exact projections on a forest. */
export function treeGlue(g: InteractionGraph): GlueResult {
  const n = g.domains.length;
  const parent: (number | null)[] = Array(n).fill(null);
  const order: number[] = [];
  const seen = new Set<number>();
  for (let root = 0; root < n; root++) {
    if (seen.has(root)) continue;
    const stack: [number, number | null][] = [[root, null]];
    while (stack.length) {
      const [u, p] = stack.pop()!;
      if (seen.has(u)) throw new RangeError('treeGlue requires an acyclic interaction graph');
      seen.add(u);
      parent[u] = p;
      order.push(u);
      for (const w of neighbors(g, u)) if (w !== p) stack.push([w, u]);
    }
  }
  const inbox = Array.from({ length: n }, () => new Map<number, Set<number>>());
  let messages = 0;
  let refutations = 0;
  const send = (u: number, v: number) => {
    const m = vertexMessage(g, u, v, inbox[u]);
    inbox[v].set(u, new Set(m.keys()));
    messages++;
    if (m.size === 0) refutations++;
  };
  for (const u of [...order].reverse()) if (parent[u] !== null) send(u, parent[u]!);
  for (const u of order) for (const w of neighbors(g, u)) if (w !== parent[u]) send(u, w);
  const D = g.domains.map((_, v) => new Set([...g.Q[v]].filter((x) => [...inbox[v].values()].every((m) => m.has(x)))));
  return { D, messages, refutations };
}

/** The greatest fixed point of the eq. 11 operator on an arbitrary graph. */
export function arcConsistency(g: InteractionGraph, maxRounds = 10_000): GlueResult & { rounds: number } {
  const n = g.domains.length;
  const inbox = Array.from({ length: n }, (_, v) => new Map(neighbors(g, v).map((u) => [u, new Set(Array.from({ length: g.domains[v] }, (_, x) => x))])));
  const directed = Array.from({ length: n }, (_, u) => neighbors(g, u).map((v) => [u, v] as const)).flat();
  let rounds = 0;
  let messages = 0;
  for (;;) {
    if (++rounds > maxRounds) throw new Error('no fixed point within maxRounds');
    let changed = false;
    for (const [u, v] of directed) {
      const m = vertexMessage(g, u, v, inbox[u]);
      const old = inbox[v].get(u)!;
      const next = new Set([...m.keys()].filter((x) => old.has(x)));
      if (next.size !== old.size) {
        inbox[v].set(u, next);
        messages++;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const D = g.domains.map((_, v) => new Set([...g.Q[v]].filter((x) => [...inbox[v].values()].every((m) => m.has(x)))));
  return { D, messages, refutations: D.filter((d) => d.size === 0).length, rounds };
}

// ── eq. 12: separator messages over a tree decomposition ─────────────────────

export interface Decomposition {
  readonly bags: number[][];
  readonly parent: (number | null)[];
  readonly assigned: number[][];
  readonly elimBag: number[];
}

export function decompositionWidth(d: Decomposition): number {
  return Math.max(...d.bags.map((b) => b.length)) - 1;
}

const separator = (d: Decomposition, i: number, j: number) => d.bags[i].filter((v) => d.bags[j].includes(v));

/** Min-degree elimination; separate components are joined at the last bag. */
export function treeDecomposition(csp: Csp): Decomposition {
  const n = csp.domains.length;
  const adj = Array.from({ length: n }, () => new Set<number>());
  for (const f of csp.factors)
    for (const a of f.scope) for (const b of f.scope) if (a !== b) adj[a].add(b);
  const remaining = new Set(Array.from({ length: n }, (_, i) => i));
  const bags: number[][] = [];
  const nbrs: Set<number>[] = [];
  const elimBag: number[] = Array(n).fill(-1);
  while (remaining.size) {
    let v = -1;
    let best = Infinity;
    for (const x of remaining) {
      const deg = [...adj[x]].filter((y) => remaining.has(y)).length;
      if (deg < best) {
        best = deg;
        v = x;
      }
    }
    const nb = new Set([...adj[v]].filter((y) => remaining.has(y)));
    elimBag[v] = bags.length;
    bags.push([v, ...nb].sort((a, b) => a - b));
    nbrs.push(nb);
    for (const a of nb) for (const b of nb) if (a !== b) adj[a].add(b);
    remaining.delete(v);
  }
  const root = bags.length - 1;
  const parent = nbrs.map((nb, i) => {
    if (nb.size) return Math.min(...[...nb].map((x) => elimBag[x]));
    return i === root ? null : root;
  });
  const assigned: number[][] = bags.map(() => []);
  csp.factors.forEach((f, k) => {
    if (!f.scope.length) return;
    const first = f.scope.reduce((a, b) => (elimBag[a] <= elimBag[b] ? a : b));
    assigned[elimBag[first]].push(k);
  });
  return { bags, parent, assigned, elimBag };
}

export function junctionGlue(csp: Csp, dec: Decomposition = treeDecomposition(csp)): GlueResult & { decomposition: Decomposition; bagRows: number } {
  const n = dec.bags.length;
  const children: number[][] = Array.from({ length: n }, () => []);
  let root = -1;
  dec.parent.forEach((p, i) => (p === null ? (root = i) : children[p].push(i)));

  const local = dec.bags.map((bag, i) => {
    const rows: Map<number, number>[] = [];
    for (const x of assignments(csp.domains, bag)) {
      const a = new Map(bag.map((v, k) => [v, x[k]]));
      if (dec.assigned[i].every((k) => satisfies(csp.factors[k], (v) => a.get(v)!))) rows.push(a);
    }
    return rows;
  });
  const bagRows = local.reduce((s, r) => s + r.length, 0);
  const inbox = Array.from({ length: n }, () => new Map<number, Set<string>>());
  const consistent = (i: number, a: Map<number, number>, exclude: number | null) => {
    for (const [k, rel] of inbox[i]) {
      if (k === exclude) continue;
      if (!rel.has(tupleKey(separator(dec, i, k).map((v) => a.get(v)!)))) return false;
    }
    return true;
  };
  let messages = 0;
  let refutations = 0;
  const send = (i: number, j: number) => {
    const sep = separator(dec, i, j);
    const rel = new Set<string>();
    for (const a of local[i]) if (consistent(i, a, j)) rel.add(tupleKey(sep.map((v) => a.get(v)!)));
    inbox[j].set(i, rel);
    messages++;
    if (rel.size === 0) refutations++;
  };
  const order: number[] = [];
  const stack = [root];
  while (stack.length) {
    const i = stack.pop()!;
    order.push(i);
    stack.push(...children[i]);
  }
  for (const i of [...order].reverse()) if (dec.parent[i] !== null) send(i, dec.parent[i]!);
  for (const i of order) for (const c of children[i]) send(i, c);
  const D = csp.domains.map((_, v) => {
    const i = dec.elimBag[v];
    return new Set(local[i].filter((a) => consistent(i, a, null)).map((a) => a.get(v)!));
  });
  return { D, messages, refutations, decomposition: dec, bagRows };
}
