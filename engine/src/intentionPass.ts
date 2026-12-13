// Authored by: @greebledmind
/**
 * The mod-m statements of `aq intention` (evolution, family, investigate) as cases of the pass
 * (src/affinePass.ts): a step written a·x + b by the affine-composition form, an evolution by the
 * table-composition form. And the search of an `intention` statement for its shortest word, by
 * the word-shape form (src/fieldPass.ts): every word shape is one element.
 *
 * Every case that the checks of a command ask goes into one pass: each start of each case is one
 * element. The host proposes (a start for a target, by its own algebra); the pass decides, each
 * element on its own state; the answers leave as one payload under one HWM1 frame.
 */
import {
  AFFINE_PASS_MAX_ELEMENTS,
  affineDomainCases,
  affinePassOutsideDomain,
  passRequestElements,
  runAffinePass,
  type AffineCase,
  type AffineDetail,
  type AffinePassResult,
  type AffineSummary,
  type PassRequest,
  type TableAnswer,
} from './affinePass.ts';
import { fieldCaseOutsideDomain, fieldShapeAt, fieldShapeCounts, fieldShapeTotal, FIELD_PASS_MAX_LENGTH, type FieldAnswer, type FieldCase } from './fieldPass.ts';
import {
  DEFAULT_SEARCH_LIMIT,
  arsCoordinates,
  confirmRealization,
  planIntention,
  realizeIntention,
  solveWordShape,
  type AffineDomainCertificate,
  type EndPiece,
  type Generator,
  type Intention,
  type Realization,
  type ShapeLetter,
  type StartPiece,
} from './intention.ts';
import type { Evolution, FamilyFinding, SoftspaceEvidence } from './intentionKernel.ts';
import { Q } from './kField.ts';
import { GENERATOR_ORDER } from './softspaceIntention.ts';

export type PassBackend = 'auto' | 'metal' | 'reference';

interface PassAnswer {
  /** Null when the request was outside the domain of the pass and was not sent. */
  readonly pass: AffinePassResult | null;
  readonly outsideDomain: string | null;
  /** Null unless the egress of the pass verified. */
  readonly answer: readonly AffineDetail[] | AffineSummary | readonly TableAnswer[] | readonly FieldAnswer[] | null;
}

/** An altered claim, which the pass must refuse. */
export interface PassControl {
  readonly altered: string;
  readonly verdict: 'refused' | 'accepted' | 'not_applicable';
  readonly reason: string;
}

export interface PassFigures {
  readonly passes: number;
  readonly backend: AffinePassResult['backend'];
  readonly device: string | null;
  readonly fallbackReason: string | null;
  readonly requests: number;
  readonly cases: number;
  readonly elements: number;
  readonly passMs: number;
  readonly dispatchMs: number;
  readonly setupMs: number;
  readonly wallMs: number;
  /** The first pass of the command ran on a host program that was already resident. */
  readonly warm: boolean;
  readonly egress: { readonly verified: boolean; readonly frames: number; readonly frameBytes: number; readonly payloadBytes: number; readonly intermediateEgressBytes: number };
}

const elementsOf = passRequestElements;

/** The requests of one command to the pass. A flush is one pass for everything asked by then. */
export class PassBatch {
  readonly backend: PassBackend;
  readonly results: AffinePassResult[] = [];
  private queue: { request: PassRequest; resolve: (a: PassAnswer) => void }[] = [];
  private lastSent: PassRequest[] | null = null;

  constructor(backend: PassBackend = 'auto') {
    this.backend = backend;
  }

  ask(request: PassRequest): Promise<PassAnswer> {
    const outside = affinePassOutsideDomain([request]);
    if (outside) return Promise.resolve({ pass: null, outsideDomain: outside, answer: null });
    return new Promise((resolve) => this.queue.push({ request, resolve }));
  }

  get pending(): number {
    return this.queue.length;
  }

  async flush(): Promise<void> {
    const queue = this.queue;
    this.queue = [];
    // one pass, unless the elements are more than one pass holds
    const groups: (typeof queue)[] = [];
    const sizes: number[] = [];
    for (const q of queue) {
      const n = elementsOf(q.request);
      let g = sizes.findIndex((size) => size + n <= AFFINE_PASS_MAX_ELEMENTS);
      if (g < 0) { g = groups.length; groups.push([]); sizes.push(0); }
      groups[g].push(q);
      sizes[g] += n;
    }
    for (const group of groups) {
      const requests = group.map((g) => g.request);
      const pass = await runAffinePass(requests, { backend: this.backend });
      this.results.push(pass);
      this.lastSent = requests;
      group.forEach((g, i) => g.resolve({ pass, outsideDomain: null, answer: pass.egress.verified ? pass.answers[i] : null }));
    }
  }

  figures(): PassFigures | null {
    const r = this.results;
    if (r.length === 0) return null;
    const sum = (f: (p: AffinePassResult) => number) => r.reduce((s, p) => s + f(p), 0);
    return {
      passes: r.length, backend: r[0].backend, device: r[0].device, fallbackReason: r[0].fallbackReason,
      requests: sum((p) => p.requests), cases: sum((p) => p.cases), elements: sum((p) => p.elements),
      passMs: sum((p) => p.passMs), dispatchMs: sum((p) => p.dispatchMs), setupMs: sum((p) => p.setupMs), wallMs: sum((p) => p.wallMs), warm: r[0].warm,
      egress: {
        verified: r.every((p) => p.egress.verified), frames: sum((p) => p.egress.frames), frameBytes: sum((p) => p.egress.frameBytes),
        payloadBytes: sum((p) => p.egress.payloadBytes), intermediateEgressBytes: sum((p) => p.egress.intermediateEgressBytes),
      },
    };
  }

  /**
   * negative_control for the egress of the pass: the last pass runs once more, and one bit of the
   * last payload byte it wrote is flipped before the host opens the bytes. The host must read no answer.
   */
  async egressControl(): Promise<{ altered: string; verdict: 'refused' | 'accepted'; reason: string } | undefined> {
    if (!this.lastSent) return undefined;
    const r = await runAffinePass(this.lastSent, { backend: this.backend, alterEgress: (raw) => { if (raw.length >= 89) raw[raw.length - 89] ^= 1; return raw; } });
    return {
      altered: 'one bit of the last payload byte flipped after the pass, before the host opened the bytes',
      verdict: r.egress.verified ? 'accepted' : 'refused',
      reason: r.egress.verified ? 'the altered bytes opened' : `the egress did not verify: ${r.egress.reason}`,
    };
  }
}

/** The evidence of a check that the pass decided: no RV32 run carried it. */
export function passEvidence(verdict: SoftspaceEvidence['verdict'], reason: string, cases: number, elements: number): SoftspaceEvidence {
  return {
    verdict, reason, requests: 0, carriedBy: [], ...(cases > 0 ? { pass: { cases, elements } } : {}),
    runs: 0, instructions: 0, peakHistoryBits: 0, rewindExact: true, memory: '', forwardMs: 0,
    egress: { verified: true, frames: 0, frameBytes: 0, payloadBytes: 0, intermediateEgressBytes: 0 },
  };
}

function noAnswer(a: PassAnswer): SoftspaceEvidence {
  if (a.outsideDomain) return passEvidence('outside_domain', `outside the domain of the pass: ${a.outsideDomain}`, 0, 0);
  return passEvidence('refused', `the egress of the pass did not verify: ${a.pass?.egress.reason ?? 'no pass ran'}`, 0, 0);
}

/** U^τ on the host, by the same composition law, for the host's own proposal. */
function hostCompose(m: number, a: number, b: number, tau: number): { A: number; B: number } {
  let A = 1 % m, B = 0, sa = a, sb = b;
  for (let t = tau; t !== 0; t = Math.floor(t / 2)) {
    if (t % 2 === 1) { B = (sa * B + sb) % m; A = (sa * A) % m; }
    sb = (sa * sb + sb) % m;
    sa = (sa * sa) % m;
  }
  return { A, B };
}
function hostInverse(A: number, m: number): number | null {
  let r0 = m, r1 = A, s0 = 0, s1 = 1;
  while (r1 !== 0) {
    const q = Math.floor(r0 / r1);
    [r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1];
  }
  return r0 === 1 ? ((s0 % m) + m) % m : null;
}

export interface FamilyInPass {
  readonly finding: FamilyFinding;
  readonly softspace: SoftspaceEvidence;
  /** With a target and negativeControl: the host's start moved by 1, which the pass must refuse. */
  readonly negativeControl?: PassControl;
}

/**
 * A family whose step is written a·x + b, as one case: m elements. With a target the host
 * proposes the start S(y) by its own algebra, and the pass says whether that start reaches y.
 */
export async function familyInPass(e: Evolution, target: number | undefined, batch: PassBatch, negativeControl = false): Promise<FamilyInPass> {
  const m = e.modulus;
  const a = e.step[1] ?? 0;
  const b = e.step[0] ?? 0;
  const inDomain = Number.isSafeInteger(m) && m >= 2 && m <= 65_536 && a < m && b < m;
  const F = inDomain ? hostCompose(m, a, b, e.horizon) : null;
  const alpha = F ? hostInverse(F.A, m) : null;
  const proposed = F && alpha !== null && target !== undefined ? (alpha * ((target - F.B + m) % m)) % m : undefined;
  const one = { modulus: m, a, b, horizon: e.horizon, target };
  const [main, control] = await Promise.all([
    batch.ask({ detail: true, cases: [{ ...one, claimedStart: proposed }] }),
    negativeControl && proposed !== undefined ? batch.ask({ detail: true, cases: [{ ...one, claimedStart: (proposed + 1) % m }] }) : Promise.resolve(null),
  ]);
  let nc: { negativeControl?: FamilyInPass['negativeControl'] } = {};
  if (negativeControl && control === null) nc = { negativeControl: { altered: 'no start is proposed for this statement', verdict: 'not_applicable', reason: '' } };
  else if (negativeControl && control) {
    const holds = (control.answer as readonly AffineDetail[] | null)?.[0]?.claimedStartHolds;
    nc = { negativeControl: holds === false
      ? { altered: 'the start moved by 1', verdict: 'refused', reason: `the pass ran the evolution from ${(proposed! + 1) % m}; it does not end in ${target}` }
      : { altered: 'the start moved by 1', verdict: 'accepted', reason: holds === true ? 'the pass says the moved start reaches the target' : 'the pass gave no answer for the altered case' } };
  }
  const d = (main.answer as readonly AffineDetail[] | null)?.[0];
  if (!d) return { finding: { outcome: 'unresolved_search', reason: 'the pass gave no verdict' }, softspace: noAnswer(main), ...nc };
  const evolution = { A: d.A, B: d.B };
  if (d.kind === 'non_unit') {
    return {
      finding: { outcome: 'certified_impossibility', evolution, noStartFor: d.noStartFor! },
      softspace: passEvidence('accepted', `A = ${d.A} is not a unit modulo ${m}: each of the ${m} elements checked that ${d.divisor} divides A and m and that its own end is ${d.B % d.divisor!} modulo ${d.divisor}; ${d.noStartFor} is not`, 1, m),
      ...nc,
    };
  }
  if (d.kind === 'unit') {
    const hostAgrees = F !== null && F.A === d.A && F.B === d.B && alpha === d.alpha && (proposed === undefined || (proposed === d.start && d.claimedStartHolds === true));
    const ok = d.passed === m && hostAgrees;
    return {
      finding: { outcome: 'verified_construction', evolution, construction: { A: d.alpha!, B: d.beta! }, checked: d.passed, start: d.start, method: 'every_start_in_one_pass' },
      softspace: passEvidence(ok ? 'accepted' : 'refused', ok
        ? `each of the ${m} starts is one element of the pass: it composed U^τ = A·x + B, derived S(y) = A⁻¹(y − B), and checked A⁻¹·A = 1, β + A⁻¹·B = 0 and S(F(x)) = x on its own state`
        : hostAgrees ? 'the construction failed its check in the pass' : 'state_mismatch: the host construction differs from the one derived in the pass', 1, m),
      ...nc,
    };
  }
  return { finding: { outcome: 'unresolved_search', reason: 'the elements of the pass do not agree on one construction' }, softspace: passEvidence('refused', `only ${d.passed} of the ${m} elements hold`, 1, m), ...nc };
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The general affine compiler on every (m, A, B) with m up to the bound: every start of every case
 * is one element. The host proposes how many of the cases have a construction (A is a unit: its
 * own count, by gcd); the pass says whether that count holds. With negativeControl the same count
 * moved by 1 is a second claim of the same request; a claim is no element.
 */
export async function affineDomainInPass(maxModulus: number, batch: PassBatch, negativeControl = false): Promise<{ domain: AffineDomainCertificate; softspace: SoftspaceEvidence; negativeControl?: PassControl }> {
  const cases = affineDomainCases(maxModulus);
  // one request, unless the elements are more than one pass holds: then one request for each part
  const parts: AffineCase[][] = [];
  let size = 0;
  for (const c of cases) {
    if (parts.length === 0 || size + c.modulus > AFFINE_PASS_MAX_ELEMENTS) { parts.push([]); size = 0; }
    parts[parts.length - 1].push(c);
    size += c.modulus;
  }
  const claimed = parts.map((p) => { const units = p.filter((c) => gcd(c.a, c.modulus) === 1).length; return { units, nonUnits: p.length - units }; });
  const answers = await Promise.all(parts.map((p, i) => batch.ask({
    detail: false, cases: p,
    claims: [claimed[i], ...(negativeControl && i === 0 ? [{ units: claimed[i].units + 1, nonUnits: claimed[i].nonUnits }] : [])],
  })));
  const a = answers.find((x) => !x.answer || Array.isArray(x.answer)) ?? answers[0];
  const summaries = answers.map((x) => x.answer as AffineSummary | null);
  const s = summaries.every((x) => x && !Array.isArray(x))
    ? (summaries as AffineSummary[]).reduce((t, x) => ({ cases: t.cases + x.cases, units: t.units + x.units, nonUnits: t.nonUnits + x.nonUnits, failed: t.failed + x.failed, elements: t.elements + x.elements }))
    : null;
  const none: AffineDomainCertificate = { accepted: false, maxModulus, rings: Math.max(0, maxModulus - 1), instances: cases.length, constructions: 0, impossibilities: 0, checks: 0 };
  if (!s) return { domain: none, softspace: noAnswer(a), ...(negativeControl ? { negativeControl: { altered: 'no count was claimed: the pass gave no answer', verdict: 'not_applicable' as const, reason: '' } } : {}) };
  const moved = (summaries[0] as AffineSummary).claimsHold?.[1];
  const nc: { negativeControl?: PassControl } = !negativeControl ? {} : { negativeControl: moved === false
    ? { altered: `the count of constructions that the host claims${parts.length > 1 ? ' for the first part of the domain' : ''}, moved by 1`, verdict: 'refused', reason: `the pass counted ${(summaries[0] as AffineSummary).units} constructions, and ${claimed[0].units + 1} were claimed` }
    : { altered: 'the count of constructions that the host claims, moved by 1', verdict: 'accepted', reason: moved === true ? 'the pass says the moved count holds' : 'the pass gave no answer for the altered claim' } };
  const hostAgrees = (summaries as AffineSummary[]).every((x) => x.claimsHold?.[0] === true);
  const accepted = s.failed === 0 && s.cases === cases.length && s.units + s.nonUnits === s.cases && hostAgrees;
  const domain: AffineDomainCertificate = { accepted, maxModulus, rings: Math.max(0, maxModulus - 1), instances: s.cases, constructions: s.units, impossibilities: s.nonUnits, checks: s.elements };
  if (!hostAgrees && s.failed === 0) return { domain, softspace: passEvidence('refused', 'state_mismatch: the count of constructions that the host claims differs from the count of the pass', s.cases, s.elements), ...nc };
  return {
    domain,
    ...nc,
    softspace: passEvidence(accepted ? 'accepted' : 'refused', accepted
      ? `the general compiler holds on all ${s.cases} affine evolutions over ℤ/2 … ℤ/${maxModulus}: ${s.elements} elements, each decided on its own state (A a unit: A⁻¹·A = 1, β + A⁻¹·B = 0 and S(F(x)) = x; A not a unit: gcd(A, m) > 1 divides A and m, and the end is B modulo it)`
      : `the general compiler failed on ${s.failed} case${s.failed === 1 ? '' : 's'}`, s.cases, s.elements),
  };
}

/** U^τ(x) on the host, by walking from x until the walk meets itself: the end is on the tail or on the cycle. It composes no table. */
function hostEnd(step: readonly number[], m: number, tau: number, x: number, walk = new Uint32Array(m + 1), at = new Int32Array(m).fill(-1)): number {
  let n = 0;
  let v = x;
  while (at[v] < 0 && n <= tau) {
    at[v] = n;
    walk[n++] = v;
    let next = 0;
    for (let i = step.length; i > 0; i--) next = (next * v + step[i - 1]) % m;
    v = next;
  }
  const end = tau < n ? walk[tau] : walk[at[v] + ((tau - at[v]) % (n - at[v]))];
  for (let i = 0; i < n; i++) at[walk[i]] = -1;   // the two arrays serve the next walk
  return end;
}

/**
 * The host walks every start only when that is certain to be short: m·min(τ, m) steps at most
 * this many (a few milliseconds; the pass itself is under a millisecond, and the host is not to
 * cost more than what it checks). Above that the host walks one start, and the pass decides the
 * others alone.
 */
const HOST_WALK_STEPS = 1 << 16;

/**
 * Ω of an evolution, as one case of the table-composition form: m elements. The host proposes
 * what it finds by walking (whether one start is in Ω, and all of Ω when the walks are short); the
 * pass decides. With negativeControl the claim about that start, reversed, is a second claim.
 */
export async function omegaInPass(
  e: Evolution, initial: readonly number[] | 'any', terminal: readonly number[] | 'any', batch: PassBatch, negativeControl = false,
): Promise<{ omega: number[]; softspace: SoftspaceEvidence; negativeControl?: PassControl; note?: string }> {
  const m = e.modulus;
  const inSet = (s: readonly number[] | 'any', x: number) => s === 'any' || s.includes(x);
  const inDomain = Number.isSafeInteger(m) && m >= 2 && m <= 65_536 && e.step.length >= 1 && e.step.every((c) => c >= 0 && c < m);
  const walk = new Uint32Array(inDomain ? m + 1 : 1);
  const at = new Int32Array(inDomain ? m : 1).fill(-1);
  const hostSays = (x: number) => inSet(initial, x) && inSet(terminal, hostEnd(e.step, m, e.horizon, x, walk, at));
  const x0 = initial === 'any' || initial.length === 0 ? 0 : initial[0];
  const claim = inDomain ? { start: x0, inOmega: hostSays(x0) } : null;
  const a = await batch.ask({ table: true, cases: [{ modulus: m, step: e.step, horizon: e.horizon, initial, terminal, ...(claim ? { claims: [claim, ...(negativeControl ? [{ start: x0, inOmega: !claim.inOmega }] : [])] } : {}) }] });
  const d = (a.answer as readonly TableAnswer[] | null)?.[0];
  if (!d) return { omega: [], softspace: noAnswer(a), ...(negativeControl ? { negativeControl: { altered: 'no claim was sent: the pass gave no answer', verdict: 'not_applicable' as const, reason: '' } } : {}) };
  const reversed = d.claimsHold?.[1];
  const nc: { negativeControl?: PassControl } = !negativeControl ? {} : { negativeControl: reversed === false
    ? { altered: `the claim of the host about the start ${x0} (${claim!.inOmega ? 'in Ω' : 'not in Ω'}), reversed`, verdict: 'refused', reason: `the pass has the start ${x0} ${claim!.inOmega ? 'in Ω' : 'outside Ω'}` }
    : { altered: `the claim of the host about the start ${x0}, reversed`, verdict: 'accepted', reason: reversed === true ? 'the pass says the reversed claim holds' : 'the pass gave no answer for the altered claim' } };
  const omega = [...d.omega];
  // the host walks every start when that is short; otherwise its one claim is its cross-check
  const walkAll = m * Math.min(e.horizon, m) <= HOST_WALK_STEPS;
  const hostOmega = walkAll ? Array.from({ length: m }, (_, x) => x).filter(hostSays) : null;
  const hostAgrees = d.claimsHold?.[0] === true && (hostOmega === null || (hostOmega.length === omega.length && hostOmega.every((x, i) => x === omega[i])));
  const ok = d.kind === 'composed' && d.passed === m && hostAgrees;
  const reason = ok
    ? `each of the ${m} starts is one element of the pass: U^τ was composed as a table in ${d.rounds} squaring${d.rounds === 1 ? '' : 's'}; an element is in Ω when it is in P and its end is in Q, and each checked U^τ(U(x)) = U(U^τ(x)) on its own state; ${omega.length} of them end in the terminal set`
    : d.kind !== 'composed' || d.passed !== m ? `only ${d.passed} of the ${m} elements hold their check of the composed table` : 'state_mismatch: the host and the pass give different admissible states';
  return {
    omega, softspace: passEvidence(ok ? 'accepted' : 'refused', reason, 1, m), ...nc,
    ...(walkAll ? {} : { note: `the host walked the start ${x0} only (to walk every start is more than ${HOST_WALK_STEPS} steps); the pass decided the others alone` }),
  };
}

// ───────────────────────────── the search for the shortest word ─────────────────────────────

/** One length of one intention as a case of the word-shape form: the shapes `first` … `first + count − 1`. */
export function fieldCase(gens: readonly Generator[], starts: readonly StartPiece[], ends: readonly EndPiece[], length: number, first: number, count: number): FieldCase {
  return {
    generators: gens.map((g) => GENERATOR_ORDER.indexOf(g)),
    // a direction of a piece of P is one basis element: that coordinate is free
    starts: starts.map((s) => ({ base: arsCoordinates(s.base), free: s.dirs.reduce((m, d) => m | (1 << arsCoordinates(d).findIndex((q) => !q.isZero())), 0) })),
    ends: ends.map((e) => {
      const at = new Map(e.rows.map((r, i) => [r, e.values[i]]));
      return { rows: e.rows.reduce((m, r) => m | (1 << r), 0), values: Array.from({ length: 8 }, (_, i) => at.get(i) ?? Q.ZERO) };
    }),
    length, first, count,
  };
}

export interface ShapeSearch {
  /** The answer, with the same fields as `realizeIntention` gives. */
  readonly realization: Realization;
  /** The evidence of the search when the pass decided the shapes; null when there was no shape to decide, or the host searched. */
  readonly softspace: SoftspaceEvidence | null;
  /** With negativeControl: the host's claim about one shape reversed, which the pass must refuse. */
  readonly negativeControl?: PassControl;
  /** Why the host searched, when it did. */
  readonly onHost?: string;
}

/** The first pass of a search holds this many shapes; a search that finds nothing there goes on in passes of the full size. */
const FIRST_STAGE = 1 << 16;
/** The host decides this many shapes of each pass with its own solver, and claims its answers. */
const CLAIMS_A_PASS = 16;

interface Segment { readonly length: number; readonly first: number; readonly count: number; readonly before: number }

/**
 * `realizeIntention` with the search in the pass. The host settles what needs no search (an
 * invariant subspace, the §65 construction); then every word shape, shortest first and up to the
 * search limit, is one element of the pass and decides whether it has a rational solution. The
 * host solves only the shape that the pass names, and exact execution confirms it. The answer
 * has the same fields and the same numbers as the host search gives.
 */
export async function realizeIntentionInPass(intention: Intention, searchLimit: number | undefined, batch: PassBatch, negativeControl = false): Promise<ShapeSearch> {
  const limit = searchLimit ?? DEFAULT_SEARCH_LIMIT;
  const plan = planIntention(intention);
  if ('certificate' in plan) return { realization: { outcome: 'certified_impossibility', certificate: plan.certificate }, softspace: null };
  const { gens, starts, ends, constructed, top } = plan;
  const G = gens.length;
  const counts = fieldShapeCounts(G);
  const onHost = (why: string, softspace: SoftspaceEvidence | null = null): ShapeSearch => ({ realization: realizeIntention(intention, { searchLimit: limit }), softspace, onHost: why });

  // the shapes that the search examines when it finds nothing: shortest first, at most `limit`
  const segments: Segment[] = [];
  let all = 0;
  let stoppedAt: number | null = null;
  for (let length = 0; length <= top; length++) {
    if (length > FIELD_PASS_MAX_LENGTH) return onHost(`a word of more than ${FIELD_PASS_MAX_LENGTH} letters is to be examined`);
    const total = fieldShapeTotal(counts, length);
    if (total === 0) break;                 // no generator: no word of two letters or more
    if (all >= limit) { stoppedAt = length; break; }
    const count = Math.min(total, limit - all);
    segments.push({ length, first: 0, count, before: all });
    all += count;
    if (count < total) { stoppedAt = length; break; }
  }
  const nothingFound = (): Realization => {
    if (stoppedAt !== null) {
      if (constructed) return { outcome: 'verified_construction', ...constructed, cost: constructed.program.length, minimal: false, method: 'construction', shapesExamined: all };
      return { outcome: 'unresolved_search', shapesExamined: all, reason: `the search limit of ${limit} word shapes was reached at length ${stoppedAt} of ${intention.budget}` };
    }
    if (constructed) return { outcome: 'verified_construction', ...constructed, cost: constructed.program.length, minimal: true, method: 'construction', shapesExamined: all };
    return { outcome: 'certified_impossibility', certificate: { kind: 'exhaustive_search', budget: intention.budget, shapesExamined: all } };
  };
  if (segments.length === 0) return { realization: nothingFound(), softspace: null };
  const outside = fieldCaseOutsideDomain(fieldCase(gens, starts, ends, segments[0].length, 0, 1));
  if (outside) return onHost(`outside the domain of the pass: ${outside}`);

  // the passes: a small one first, because most intentions have a short word
  const stages: Segment[][] = [];
  let room = FIRST_STAGE;
  let stage: Segment[] = [];
  for (const seg of segments) {
    for (let first = 0, left = seg.count; left > 0;) {
      if (room === 0) { stages.push(stage); stage = []; room = AFFINE_PASS_MAX_ELEMENTS; }
      const n = Math.min(left, room);
      stage.push({ length: seg.length, first, count: n, before: seg.before + first });
      first += n; left -= n; room -= n;
    }
  }
  stages.push(stage);

  const shapeAt = (length: number, index: number): ShapeLetter[] => fieldShapeAt(counts, G, length, index)!.map((c): ShapeLetter => (c < 0 ? 'T' : { g: c >> 1, inverse: (c & 1) === 1 }));
  const hostSolves = (length: number, index: number): boolean => {
    const shape = shapeAt(length, index);
    return starts.some((s) => ends.some((e) => solveWordShape(shape, gens, s, e) !== null));
  };
  let cases = 0;
  let elements = 0;
  let control: PassControl | undefined;
  for (const [si, segs] of stages.entries()) {
    // the host decides some shapes of the pass with its own solver, spread over the pass, and claims the answers
    const size = segs.reduce((s, g) => s + g.count, 0);
    const claims: { index: number; solvable: boolean }[][] = segs.map(() => []);
    const n = Math.min(CLAIMS_A_PASS, size);
    for (let k = 0; k < n; k++) {
      let at = Math.floor((k * size) / n);
      const gi = segs.findIndex((g) => (at < g.count ? true : ((at -= g.count), false)));
      claims[gi].push({ index: segs[gi].first + at, solvable: hostSolves(segs[gi].length, segs[gi].first + at) });
    }
    // negative_control: the first claim once more, reversed, as the last claim of its case
    const reversedIn = negativeControl && si === 0 ? claims.findIndex((c) => c.length > 0) : -1;
    if (reversedIn >= 0) claims[reversedIn].push({ index: claims[reversedIn][0].index, solvable: !claims[reversedIn][0].solvable });
    const asked = await batch.ask({ field: true, cases: segs.map((g, i) => ({ ...fieldCase(gens, starts, ends, g.length, g.first, g.count), claims: claims[i] })) });
    const answers = asked.answer as readonly FieldAnswer[] | null;
    if (!answers) return onHost(asked.outsideDomain ? `outside the domain of the pass: ${asked.outsideDomain}` : 'the pass gave no answer', asked.outsideDomain ? null : noAnswer(asked));
    if (answers.some((a) => a.kind !== 'decided')) return onHost('outside the domain of the pass: the denominators of the statement leave fewer than 19 of its moduli');
    cases += segs.length;
    elements += size;
    if (reversedIn >= 0) {
      const held = answers[reversedIn].claimsHold?.[claims[reversedIn].length - 1];
      const which = `the shape at place ${claims[reversedIn][0].index} of length ${segs[reversedIn].length}`;
      control = held === false
        ? { altered: `the host's claim about ${which}, reversed`, verdict: 'refused', reason: `the element of that shape decided that it has ${claims[reversedIn][0].solvable ? 'a' : 'no'} rational solution` }
        : { altered: `the host's claim about ${which}, reversed`, verdict: 'accepted', reason: 'the pass says that the reversed claim holds' };
      claims[reversedIn].pop();
    }
    const mismatch = segs.findIndex((_, i) => claims[i].some((_, k) => answers[i].claimsHold?.[k] !== true));
    if (mismatch >= 0) {
      const k = claims[mismatch].findIndex((_, j) => answers[mismatch].claimsHold?.[j] !== true);
      const reason = `state_mismatch: the pass and the host solver differ on the shape at place ${claims[mismatch][k].index} of length ${segs[mismatch].length}`;
      return { realization: realizeIntention(intention, { searchLimit: limit }), softspace: passEvidence('refused', reason, cases, elements), ...(control ? { negativeControl: control } : {}) };
    }
    const hit = answers.findIndex((a) => a.first !== null);
    if (hit < 0) continue;
    const seg = segs[hit];
    const index = answers[hit].first!;
    const [s, e] = answers[hit].pair!;
    const solved = solveWordShape(shapeAt(seg.length, index), gens, starts[s], ends[e]);
    if (!solved) {
      const reason = `state_mismatch: the pass names the shape at place ${index} of length ${seg.length}, and the host solver finds no rational solution for it`;
      return { realization: realizeIntention(intention, { searchLimit: limit }), softspace: passEvidence('refused', reason, cases, elements), ...(control ? { negativeControl: control } : {}) };
    }
    const examined = seg.before + (index - seg.first) + 1;
    return {
      realization: { outcome: 'verified_construction', ...confirmRealization(intention, solved), cost: seg.length, minimal: true, method: 'search', shapesExamined: examined },
      softspace: passEvidence('accepted', `each word shape is one element of the pass and decided whether it has a rational solution: none of the ${examined - 1} before this word has one, so no shorter word realizes the intention`, cases, elements),
      ...(control ? { negativeControl: control } : {}),
    };
  }
  const reason = stoppedAt !== null
    ? `each of the first ${all} word shapes is one element of the pass and decided whether it has a rational solution: none has one`
    : `each of the ${all} word shapes of length ≤ ${top} is one element of the pass and decided whether it has a rational solution: none has one`;
  return { realization: nothingFound(), softspace: passEvidence('accepted', reason, cases, elements), ...(control ? { negativeControl: control } : {}) };
}
