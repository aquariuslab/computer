// Authored by: @greebledmind
/**
 * `aq intention`: read a specification (src/intentionSpec.ts), let the host propose an answer
 * for each statement (src/intention.ts), and have the softspace kernel decide it
 * (src/intentionKernel.ts). The verdict printed for a statement is the kernel's.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import {
  admissibleInitialStates,
  certifyAffineDomain,
  compileIntention,
  composeAffine,
  endPieces,
  executeExact,
  fromArsCoordinates,
  arsCoordinates,
  integersMod,
  ratioForResonance,
  realizeControl,
  realizeIntegerRelation,
  realizeIntention,
  ALL_GENERATORS,
  type Generator,
  type Intention,
} from './intention.ts';
import {
  affineDomainInSoftspace,
  checkControlInSoftspace,
  checkControlObstructionInSoftspace,
  checkImpossibilityInSoftspace,
  checkNoRootInSoftspace,
  checkRealizationInSoftspace,
  checkRelationInSoftspace,
  checkRelationObstructionInSoftspace,
  checkRootsInSoftspace,
  familyInSoftspace,
  constructInSoftspace,
  joinEvidence,
  KernelBatch,
  runFigures,
  omegaInSoftspace,
  type FamilyFinding,
  type Memory,
  type SoftspaceEvidence,
} from './intentionKernel.ts';
import { AFFINE_PASS_MAX_MODULUS, metalAffinePassAvailable, warmPassHost } from './affinePass.ts';
import { PassBatch, affineDomainInPass, familyInPass, omegaInPass, passEvidence, realizeIntentionInPass, type FamilyInPass, type PassBackend, type PassControl } from './intentionPass.ts';
import { SpecError, formatFieldElement, parseSpecification, type Statement } from './intentionSpec.ts';
import { K, Q } from './kField.ts';
import { formatWord } from './softspaceIntention.ts';

export const INTENTION_HELP = `aq intention: state what must hold; the compiler constructs how, and softspace checks it
(Ars Hermetica Computandi §§60–72)

  aq intention <file> [--json] [--negative-control] [--construct] [--law native|word]
                      [--memory particle|map] [--kernel-shapes N] [--no-pass]
                      [--pass-backend auto|metal|reference]
  aq intention -e '<specification>' [...]
  aq intention --check <file>          parse only
  aq intention --serve [...]           stay resident: one specification a line on the input

For each statement the host proposes an answer and a kernel program (RV32IM) decides it in
softspace. The law of the run is the run path's: the native substrate law when the machine can
build it, and otherwise the RV32 word law on particle memory; --law names one, and the line
"softspace run" says which storage the run was on. The whole command is one softspace run: every check
asks its request, the kernel answers them all, and the answers leave at the end as one payload
under one 88-byte HWM1 frame (Highwayman; SipHash-2-4-128). The host reads the verdicts only
when that frame verifies. The answer for a statement is one of three, never mixed:
  verified construction      the kernel ran it and the stated conditions hold
  certified impossibility    the kernel checked a certificate that no construction exists
  unresolved search          neither was found; no verdict is claimed

Statements (a name follows each keyword; a # starts a comment):
  intention    initial <predicate>, terminal <predicate>, budget <n>,
               instructions <generators> (optional), search <n> (optional)
  control      A [..; ..], B [..], initial [..], terminal [..], horizon <T>
  relation     frequencies <element>, …; target <element>
  ratio        coefficients <int>, <int>, <int>
  evolution    modulus <m>, step <polynomial in x>, horizon <τ>, initial any | <ints>, terminal any | <ints>
  family       modulus <m>, step <polynomial in x>, horizon <τ>, target <int> (optional)
  investigate  compilers <family>, <family>, …; domain <m> (optional)

A predicate is an element, "one of <element>, …", "any", or "where <coordinate> = <rational>, …"
with the coordinates 1, a, b, ab, c, ac, bc, abc (a = sqrt2, b = sqrt3, c = phi).
An element uses + - * / ^, parentheses, integers, sqrt2 sqrt3 sqrt5 sqrt6 sqrt10 sqrt15 sqrt30 phi.
Numbers: softspace words are 32 bits, so every coordinate is a rational with a 32-bit numerator
and denominator, and so is every value a check computes. That is the domain of the language. A
statement or a check outside it is an unresolved search with that reason; nothing wraps.
The instruction generators are 4/3, 3/2, phi, sqrt2, sqrt3.

--construct also has softspace build the word of an intention itself, by the paper's construction
(Ars 65), run it and run its inverse; it is one more request in the same run.

The search of an intention for its shortest word is decided in the pass: every word shape (a word
with its translations left open), shortest first and up to the search limit, is one element. An
element finds its shape from its place, walks it once, and decides whether it has a rational
solution: in each of the four planes of the field that is at most one equation, asked in residues
modulo 19 primes below 2^16, which is exact for 32-bit rationals and words of up to 32 letters.
The host solves only the shape that the pass names, and the RV32 kernel runs that word. So
"minimal" and a certificate by exhaustion are softspace evidence at any number of shapes. With
--no-pass the host searches, and the RV32 kernel examines the shapes of a certificate again only
up to --kernel-shapes (2,000) and a budget of 8.

The statements on ℤ/m (evolution, family, the domain of investigate) are decided in one pass and
not in the RV32 kernel: every start of every case is one element, and no element steps τ times.
  a step written a·x + b (family, investigate): an element composes U^τ = A·x + B once, derives the
      inverse (or the common divisor of A and m), and checks it on its own state;
  any polynomial step (evolution): U^τ is composed as a table of m entries in at most 32
      squarings; an element is in Ω when it is in P and its end is in Q, and it checks
      U^τ(U(x)) = U(U^τ(x)) on its own state.
The pass runs resident on the GPU when the machine has one (Metal), or as the reference pass on
the host; both give the same answers. Its answers leave as one payload under one HWM1 frame. The
modulus is at most 65,536, so every product fits a 32-bit word, and the horizon is any 32-bit
number. The other statements go to the RV32 kernel. --no-pass sends the statements on ℤ/m to the
RV32 kernel too (a modulus up to 4,096, a horizon up to 1,024). --pass-backend names the backend;
metal on a machine without it cannot be acted on. --pass is accepted and changes nothing.

--serve keeps the command resident, as the native hosts are: each line of the input is one JSON
object {"id": …, "specification": "…", "negativeControl": true|false, "construct": true|false},
and each is answered by one line, the --json output with "id", "status" (the exit status that the
specification would have) and "ms". The host program of the pass is made once, so every pass
after the first is warm. The other options of the command line hold for every line.

--negative-control alters each proposed answer in one place and has softspace decide it again;
softspace must refuse it (the altered answers are requests of the same run, and cases or claims
of the same pass). It also runs the last request once more, alone, and flips one bit of the
verdict word that left softspace, and one bit of what the pass wrote; the frame must then not open.

Exit status: 0 when no check was refused, 1 when softspace refused a proposed answer or accepted
an altered one, 2 for a specification or command line that cannot be read.`;

/** A command line that cannot be acted on: exit status 2. */
class UsageError extends Error {}

type Outcome = 'verified_construction' | 'certified_impossibility' | 'unresolved_search';
interface Result {
  name: string;
  kind: Statement['kind'];
  line: number;
  outcome: Outcome;
  /** Where the decision came from: the softspace kernel, the host only, or nowhere (an unresolved search). */
  evidence: 'softspace' | 'host' | 'none';
  softspace: (SoftspaceEvidence & { returnedToStart?: boolean }) | null;
  /** Shown when the kernel was not run. */
  note?: string;
  /** With --negative-control: one altered answer, which the kernel must refuse. */
  negativeControl?: { altered: string; verdict: 'refused' | 'accepted' | 'not_applicable' | 'outside_domain'; reason: string };
  /** An intention: where the search for a shorter word was decided. `softspace`: every word shape was one element of the pass. */
  search?: { evidence: 'softspace' | 'host'; verdict?: SoftspaceEvidence['verdict']; reason: string; cases?: number; elements?: number };
  /** With --negative-control: the host's claim about one word shape, reversed, which the pass must refuse. */
  searchControl?: PassControl;
  [detail: string]: unknown;
}

const OUTCOME_TEXT: Record<Outcome, string> = {
  verified_construction: 'verified construction',
  certified_impossibility: 'certified impossibility',
  unresolved_search: 'unresolved search',
};

interface Context {
  /** Every check of the command asks its requests here; one softspace run answers them all. */
  readonly batch: KernelBatch;
  readonly kernelShapes: number;
  readonly negativeControl: boolean;
  /** --construct: also have softspace build the §65 word itself. */
  readonly construct: boolean;
  readonly statements: readonly Statement[];
  readonly families: Map<string, Promise<FamilyCheck>>;
  /** The mod-m statements are cases of one pass; null with --no-pass. */
  readonly pass: PassBatch | null;
}
type FamilyCheck = { finding: FamilyFinding; softspace: SoftspaceEvidence; negativeControl?: FamilyInPass['negativeControl'] };

const unit = (i: number): K => fromArsCoordinates(Array.from({ length: 8 }, (_, j) => (i === j ? Q.ONE : Q.ZERO)));
const arsRow = (x: K, row: number): Q => arsCoordinates(x)[row];
const decided = (softspace: SoftspaceEvidence): 'softspace' | 'host' | 'none' => (softspace.verdict === 'accepted' ? 'softspace' : softspace.verdict === 'outside_domain' ? 'none' : 'host');

/** The check of one family statement. It is asked once; an investigation that names the family reuses it. */
function family(st: Extract<Statement, { kind: 'family' }>, ctx: Context): Promise<FamilyCheck> {
  let hit = ctx.families.get(st.name);
  if (!hit && ctx.pass && st.step.length <= 2 && st.modulus <= AFFINE_PASS_MAX_MODULUS) {
    // a step written a·x + b: one case of the pass (the host's own construction is compared inside)
    hit = familyInPass(st, st.target, ctx.pass, ctx.negativeControl);
    ctx.families.set(st.name, hit);
  }
  if (!hit && (st.modulus > 4096 || st.horizon > 1024)) {
    // the RV32 kernel holds its state sets for a modulus up to 4096 and steps a horizon up to 1024
    const reason = `outside the domain of the RV32 kernel (a modulus up to 4096, a horizon up to 1024)${st.step.length <= 2 ? '; without --no-pass, the pass decides a step a·x + b with a modulus up to 65536 and any 32-bit horizon' : ''}`;
    hit = Promise.resolve({ finding: { outcome: 'unresolved_search' as const, reason }, softspace: passEvidence('outside_domain', reason, 0, 0) });
    ctx.families.set(st.name, hit);
  }
  if (!hit) {
    hit = familyInSoftspace(st, st.target, ctx.batch).then((found) => {
      // cross-check on the host where the step is written as affine: the same construction
      if (found.finding.outcome === 'verified_construction' && st.step.length <= 2) {
        const ring = integersMod(st.modulus);
        const F = composeAffine(ring, { A: st.step[1] ?? 0, B: st.step[0] ?? 0 }, st.horizon);
        const alpha = ring.inverse(F.A);
        const same = alpha !== null && alpha === found.finding.construction.A && ring.sub(0, ring.mul(alpha, F.B)) === found.finding.construction.B;
        if (!same) return { finding: found.finding, softspace: { ...found.softspace, verdict: 'refused' as const, reason: 'state_mismatch: the host construction differs from the one derived in softspace' } };
      }
      return found;
    });
    ctx.families.set(st.name, hit);
  }
  return hit;
}

/**
 * Ars §65 inside softspace: when P and Q each name one state and the basis dilations are permitted,
 * the kernel constructs a word itself, runs it and runs its inverse. This is the paper's
 * construction; the search above may give a shorter word.
 */
async function construct(intention: Intention, ctx: Context): Promise<Record<string, unknown> | null> {
  const { P, Q: terminal } = intention;
  const gens = intention.generators ?? ALL_GENERATORS;
  if (!ctx.construct || P.kind !== 'equals' || terminal.kind !== 'equals' || !['sqrt2', 'sqrt3', 'phi'].every((g) => gens.includes(g as Generator))) return null;
  const r = await constructInSoftspace(P.value, terminal.value, ctx.batch);
  if (r.softspace.verdict === 'outside_domain') return { outsideDomain: true, reason: r.softspace.reason };
  if (!r.program || !r.final || !r.returned) return { verdict: r.softspace.verdict, reason: r.softspace.reason };
  return {
    verdict: r.softspace.verdict,
    word: formatWord(r.program).replace(/\n/g, ' ; '),
    cost: r.program.length,
    withinBudget: r.program.length <= intention.budget,
    reachesTarget: r.final.eq(terminal.value),
    returnsToStart: r.returned.eq(P.value),
  };
}

/** Run one altered answer through the kernel. The control passes when the kernel refuses it. */
async function control(ctx: Context, altered: string, check: () => Promise<SoftspaceEvidence>): Promise<{ negativeControl?: Result['negativeControl'] }> {
  if (!ctx.negativeControl) return {};
  const e = await check();
  return { negativeControl: { altered, verdict: e.verdict, reason: e.reason } };
}

/** With --no-pass an evolution and the domain of an investigation go to the RV32 kernel, which computes them and takes no claim to alter. */
const noClaim = (ctx: Context): { negativeControl?: PassControl } =>
  ctx.negativeControl ? { negativeControl: { altered: 'none: the RV32 kernel computes this answer and takes no claim for it', verdict: 'not_applicable', reason: '' } } : {};

async function realize(st: Statement, ctx: Context): Promise<Result> {
  const base = { name: st.name, kind: st.kind, line: st.line };
  const unresolved = (reason: string, more: Record<string, unknown> = {}): Result => ({ ...base, outcome: 'unresolved_search', evidence: 'none', softspace: null, reason, ...more });

  if (st.kind === 'intention') {
    // the host settles what needs no search; every word shape of the search is one element of the pass (the host searches with --no-pass)
    const inPass = ctx.pass ? await realizeIntentionInPass(st.intention, st.searchLimit, ctx.pass, ctx.negativeControl) : null;
    const r = inPass ? inPass.realization : realizeIntention(st.intention, st.searchLimit === undefined ? {} : { searchLimit: st.searchLimit });
    const sought = inPass?.softspace ?? null;
    const search: { search?: Result['search']; searchControl?: PassControl } = sought
      ? { search: { evidence: 'softspace', verdict: sought.verdict, reason: sought.reason, cases: sought.pass?.cases ?? 0, elements: sought.pass?.elements ?? 0 }, ...(inPass?.negativeControl ? { searchControl: inPass.negativeControl } : {}) }
      : inPass?.onHost ? { search: { evidence: 'host', reason: `the host searched: ${inPass.onHost}` } } : {};
    if (r.outcome === 'unresolved_search') return unresolved(r.reason, { shapesExamined: r.shapesExamined, ...search });
    if (r.outcome === 'verified_construction') {
      // every request of this statement is asked before the first answer is awaited, so that one run carries them all
      const main = checkRealizationInSoftspace(st.intention, r.x0, r.program, ctx.batch);
      // negative_control: move one coordinate that Q fixes by 1, with the budget and 𝒜 opened so that only Q can refuse
      const end = executeExact(r.program, r.x0);
      const fixedRow = endPieces(st.intention.Q).find((e) => e.rows.every((row, k) => arsRow(end, row).eq(e.values[k])))?.rows[0];
      const altered = fixedRow === undefined
        ? Promise.resolve(ctx.negativeControl ? { negativeControl: { altered: 'none: Q accepts every state', verdict: 'not_applicable' as const, reason: '' } } : {})
        : control(ctx, `the word followed by a translation of coordinate ${fixedRow} by 1`, () =>
            checkRealizationInSoftspace({ ...st.intention, generators: undefined, budget: 1_000_000 }, r.x0, [...r.program, ...compileIntention(K.zero(), unit(fixedRow))], ctx.batch));
      const [checked, nc, constructed] = await Promise.all([main, altered, construct(st.intention, ctx)]);
      // a search that the pass and the host solver do not agree on refuses the statement
      const softspace = sought?.verdict === 'refused' && checked.verdict === 'accepted' ? { ...checked, verdict: 'refused' as const, reason: sought.reason } : checked;
      return { ...base, ...nc, ...search, ...(constructed ? { constructed } : {}), outcome: r.outcome, evidence: decided(softspace), softspace, start: formatFieldElement(r.x0), word: formatWord(r.program).replace(/\n/g, ' ; '), cost: r.cost, minimal: r.minimal, method: r.method, shapesExamined: r.shapesExamined };
    }
    const cert = r.certificate;
    const certificate = cert.kind === 'exhaustive_search' ? { kind: cert.kind, budget: cert.budget, shapesExamined: cert.shapesExamined } : { kind: cert.kind, dimensions: cert.subspaces.map((V) => V.length), subspaces: cert.subspaces.map((V) => V.map(formatFieldElement)) };
    if (cert.kind === 'exhaustive_search' && sought) {
      // the certificate is the search itself: every shape within the budget was an element of the pass
      return { ...base, ...(inPass?.negativeControl ? { negativeControl: inPass.negativeControl } : {}), outcome: r.outcome, evidence: decided(sought), softspace: sought, certificate };
    }
    if (cert.kind === 'exhaustive_search' && cert.shapesExamined > ctx.kernelShapes) {
      return { ...base, ...search, outcome: r.outcome, evidence: 'host', softspace: null, certificate, note: `the kernel was not run: ${cert.shapesExamined} word shapes is more than --kernel-shapes ${ctx.kernelShapes}` };
    }
    const [softspace, nc] = await Promise.all([
      checkImpossibilityInSoftspace(st.intention, cert, ctx.batch),
      cert.kind === 'invariant_subspace'
        ? control(ctx, 'the subspace without its last basis vector', () => checkImpossibilityInSoftspace(st.intention, { kind: cert.kind, subspaces: cert.subspaces.map((V, i) => (i === 0 ? V.slice(0, -1) : V)) }, ctx.batch))
        : control(ctx, 'the same certificate claimed for a budget one larger', () => checkImpossibilityInSoftspace({ ...st.intention, budget: cert.budget + 1 }, { ...cert, budget: cert.budget + 1 }, ctx.batch)),
    ]);
    return { ...base, ...nc, ...search, outcome: r.outcome, evidence: decided(softspace), softspace, certificate };
  }

  if (st.kind === 'control') {
    const r = realizeControl(st.A, st.B, st.initial, st.terminal, st.horizon);
    if (r.outcome === 'verified_construction') {
      const moved = st.terminal.map((y, i) => (i === 0 ? y.add(K.rational(1)) : y));
      const [softspace, nc] = await Promise.all([
        checkControlInSoftspace(st.A, st.B, st.initial, st.terminal, r.controls, ctx.batch),
        control(ctx, 'the same controls against a target moved by 1', () => checkControlInSoftspace(st.A, st.B, st.initial, moved, r.controls, ctx.batch)),
      ]);
      return { ...base, ...nc, outcome: r.outcome, evidence: decided(softspace), softspace, controls: r.controls.map((u) => u.map(formatFieldElement)), rank: r.rank, fiberDimension: r.fiberDimension, kernel: r.kernel.map((k) => k.map((u) => u.map(formatFieldElement))) };
    }
    const [softspace, nc] = await Promise.all([
      checkControlObstructionInSoftspace(st.A, st.B, st.initial, st.terminal, st.horizon, r.certificate.lambda, ctx.batch),
      control(ctx, 'λ replaced by the zero vector', () => checkControlObstructionInSoftspace(st.A, st.B, st.initial, st.terminal, st.horizon, r.certificate.lambda.map(() => K.zero()), ctx.batch)),
    ]);
    return { ...base, ...nc, outcome: r.outcome, evidence: decided(softspace), softspace, certificate: { kind: r.certificate.kind, lambda: r.certificate.lambda.map(formatFieldElement) } };
  }

  if (st.kind === 'relation') {
    const r = realizeIntegerRelation(st.frequencies, st.target);
    if (r.outcome === 'verified_construction') {
      // the statement's claim: Σ m_i f_i = f*
      // the freedom: each kernel vector is itself a relation with frequency zero; its evidence is reported apart
      const zero = st.target.sub(st.target);
      const [softspace, freedom, nc] = await Promise.all([
        checkRelationInSoftspace(st.frequencies, st.target, r.m, ctx.batch),
        Promise.all(r.lattice.map((v) => checkRelationInSoftspace(st.frequencies, zero, v, ctx.batch))),
        control(ctx, 'the same coefficients against a target moved by 1', () => checkRelationInSoftspace(st.frequencies, st.target.add(K.rational(1)), r.m, ctx.batch)),
      ]);
      const latticeEvidence = freedom.length === 0 ? 'none' : freedom.some((f) => f.verdict === 'refused') ? 'refused' : freedom.some((f) => f.verdict === 'outside_domain') ? 'outside_domain' : 'softspace';
      const all = latticeEvidence === 'refused' ? joinEvidence([softspace, ...freedom], '') : joinEvidence([softspace, ...freedom.filter((f) => f.verdict === 'accepted')], softspace.reason);
      return { ...base, ...nc, outcome: r.outcome, evidence: decided(all), softspace: all, m: r.m.map(String), lattice: r.lattice.map((v) => v.map(String)), latticeEvidence };
    }
    const [softspace, nc] = await Promise.all([
      checkRelationObstructionInSoftspace(st.frequencies, st.target, r.certificate.lambda, ctx.batch),
      control(ctx, 'λ replaced by the zero vector', () => checkRelationObstructionInSoftspace(st.frequencies, st.target, r.certificate.lambda.map(() => Q.ZERO), ctx.batch)),
    ]);
    return { ...base, ...nc, outcome: r.outcome, evidence: decided(softspace), softspace, certificate: { kind: r.certificate.kind, lambda: r.certificate.lambda.map(String) } };
  }

  if (st.kind === 'ratio') {
    const r = ratioForResonance(st.coefficients);
    if (r.outcome === 'unresolved_search') return unresolved(r.reason);
    const [a, b, c] = st.coefficients.map((x) => Q.of(x));
    if (r.outcome === 'verified_construction') {
      const [softspace, nc] = await Promise.all([
        checkRootsInSoftspace(a, b, c, r.roots, ctx.batch),
        control(ctx, 'the same roots in the equation with its constant moved by 1', () => checkRootsInSoftspace(a, b, c.add(Q.ONE), r.roots, ctx.batch)),
      ]);
      return { ...base, ...nc, outcome: r.outcome, evidence: decided(softspace), softspace, roots: r.roots.map(formatFieldElement), positive: r.positive.map(formatFieldElement), note: 'which roots are positive is decided on the host' };
    }
    const cert = r.certificate;
    const [softspace, nc] = await Promise.all([
      checkNoRootInSoftspace(a, b, c, cert, ctx.batch),
      cert.kind === 'square_class'
        ? control(ctx, 'the factor of the discriminant moved by 1', () => checkNoRootInSoftspace(a, b, c, { ...cert, factor: cert.factor.add(Q.ONE) }, ctx.batch))
        : control(ctx, 'the constant with its sign changed', () => checkNoRootInSoftspace(a, b, c.neg(), cert, ctx.batch)),
    ]);
    const certificate = cert.kind === 'square_class' ? { kind: cert.kind, discriminant: String(cert.discriminant), factor: String(cert.factor), squarefree: String(cert.squarefree) } : { kind: cert.kind, discriminant: String(cert.discriminant) };
    return { ...base, ...nc, outcome: r.outcome, evidence: decided(softspace), softspace, certificate };
  }

  if (st.kind === 'evolution' && ctx.pass && st.modulus <= AFFINE_PASS_MAX_MODULUS) {
    // one case of the table-composition form; the host's own walk is compared inside
    const { omega, softspace, negativeControl, note } = await omegaInPass(st, st.initial, st.terminal, ctx.pass, ctx.negativeControl);
    return { ...base, ...(negativeControl ? { negativeControl } : {}), ...(note ? { note } : {}), outcome: omega.length > 0 ? 'verified_construction' : 'certified_impossibility', evidence: decided(softspace), softspace, omega };
  }
  if (st.kind === 'evolution') {
    if (st.modulus > 4096 || st.horizon > 1024) {
      // the RV32 kernel holds its state sets for a modulus up to 4096 and steps a horizon up to 1024
      const reason = 'outside the domain of the RV32 kernel (a modulus up to 4096, a horizon up to 1024); without --no-pass, the pass decides an evolution with a modulus up to 65536 and any 32-bit horizon';
      return { ...base, ...noClaim(ctx), outcome: 'unresolved_search', evidence: 'none', softspace: passEvidence('outside_domain', reason, 0, 0), reason };
    }
    let { omega, softspace } = await omegaInSoftspace(st, st.initial, st.terminal, ctx.batch);
    // cross-check on the host
    const m = st.modulus;
    const step = (x: number) => st.step.reduceRight((v, c) => (v * x + c) % m, 0);
    const inSet = (s: number[] | 'any') => (x: number) => s === 'any' || s.includes(x);
    const host = admissibleInitialStates({ states: Array.from({ length: m }, (_, i) => i), step, horizon: st.horizon, P: inSet(st.initial), Q: inSet(st.terminal) });
    if (host.length !== omega.length || host.some((x, i) => x !== omega[i])) softspace = { ...softspace, verdict: 'refused', reason: 'state_mismatch: the host and softspace give different admissible states' };
    return { ...base, ...noClaim(ctx), outcome: omega.length > 0 ? 'verified_construction' : 'certified_impossibility', evidence: decided(softspace), softspace, omega };
  }

  if (st.kind === 'family') {
    const { finding, softspace, negativeControl: control } = await family(st, ctx);
    const withControl = { ...base, ...(control ? { negativeControl: control } : {}) };
    if (finding.outcome === 'unresolved_search') return { ...withControl, outcome: finding.outcome, evidence: decided(softspace), softspace, reason: finding.reason };
    if (finding.outcome === 'certified_impossibility') return { ...withControl, outcome: finding.outcome, evidence: decided(softspace), softspace, evolution: finding.evolution, noStartFor: finding.noStartFor };
    return { ...withControl, outcome: finding.outcome, evidence: decided(softspace), softspace, evolution: finding.evolution, construction: finding.construction, checked: finding.checked, method: finding.method, ...(finding.start === undefined ? {} : { target: st.target, start: finding.start }) };
  }

  // investigate: the higher-order step over the named families
  if (st.compilers.length < 2) return unresolved('at least two compilers are needed to show a shared structure');
  // the named families are statements of their own: their checks are asked once and reused here
  const named = st.compilers.map((name) => ctx.statements.find((s) => s.kind === 'family' && s.name === name) as Extract<Statement, { kind: 'family' }>);
  const inPass = ctx.pass !== null && st.domain <= AFFINE_PASS_MAX_MODULUS;
  const [families, found] = await Promise.all([
    Promise.all(named.map((f) => family(f, ctx))),
    inPass ? affineDomainInPass(st.domain, ctx.pass!, ctx.negativeControl) : affineDomainInSoftspace(st.domain, ctx.batch),
  ]);
  const { domain, softspace: domainEvidence } = found;
  const claimControl = (found as { negativeControl?: PassControl }).negativeControl;
  const domainControl: { negativeControl?: PassControl } = !inPass ? noClaim(ctx) : claimControl ? { negativeControl: claimControl } : {};
  const observed = [];
  for (const [i, { finding }] of families.entries()) {
    const name = st.compilers[i];
    if (finding.outcome === 'unresolved_search') return unresolved(`${name}: ${finding.reason}`);
    if (finding.outcome === 'certified_impossibility') return unresolved(`${name} is not a compiler: no start reaches ${finding.noStartFor}`);
    observed.push({ name, ring: `ℤ/${named[i].modulus}`, evolution: finding.evolution, construction: finding.construction, checked: finding.checked });
  }
  const reusedChecks = [...st.compilers];
  const reason = `each compiler is F(x) = A·x + B with S(y) = A⁻¹(y − B), and the general compiler holds on all ${domain.instances} affine evolutions over ℤ/2 … ℤ/${st.domain}`;
  // the verdict rests on every part; the request this statement adds is the one for the domain
  const all = joinEvidence([...families.map((f) => f.softspace), domainEvidence], reason);
  let softspace: SoftspaceEvidence = { ...all, requests: domainEvidence.requests, ...(domainEvidence.pass ? { pass: domainEvidence.pass } : {}) };
  const host = certifyAffineDomain(st.domain);
  // the host counts by running every case; softspace decides each case by its identities, so the two agree on the cases and not on the number of checks
  const counts = (d: typeof domain) => JSON.stringify([d.accepted, d.maxModulus, d.rings, d.instances, d.constructions, d.impossibilities]);
  if (counts(host) !== counts(domain)) softspace = { ...softspace, verdict: 'refused', reason: 'state_mismatch: the host and softspace counts for the domain differ' };
  return {
    ...base, ...domainControl, outcome: 'verified_construction', evidence: decided(softspace), softspace, shared: 'affine_inverse', observed, domain, reusedChecks,
    rule: `every affine evolution F(x) = A·x + B over a commutative ring where A is a unit: checked in softspace on every case in ℤ/2 … ℤ/${st.domain}, and beyond that by A·A⁻¹ = 1`,
  };
}

function describe(r: Result): string {
  const lines = [`${r.kind} ${r.name}: ${OUTCOME_TEXT[r.outcome]}`];
  // a long list of states is shown by its first states and its size; --json has all of it
  const shown = (v: unknown): string => (Array.isArray(v) && v.length > 64 && v.every((x) => typeof x === 'number') ? `[${v.slice(0, 16).join(',')}, … ${v.length} in all]` : JSON.stringify(v));
  const row = (key: string, text: unknown) => lines.push(`  ${key.padEnd(15)} ${typeof text === 'string' ? text : shown(text)}`);
  const skip = new Set(['name', 'kind', 'line', 'outcome', 'evidence', 'softspace', 'note', 'negativeControl', 'search', 'searchControl']);
  for (const [key, v] of Object.entries(r)) if (!skip.has(key) && v !== undefined) row(key, v);
  if (r.softspace) {
    const s = r.softspace;
    row('softspace', s.verdict === 'outside_domain' ? `no verdict: ${s.reason}` : `${s.verdict}: ${s.reason}`);
    if (s.requests > 0) row('', `${s.requests} kernel request${s.requests === 1 ? '' : 's'} in the softspace run of the command`);
    if (s.pass && s.pass.elements > 0) row('', `${s.pass.cases} case${s.pass.cases === 1 ? '' : 's'}, ${s.pass.elements} elements in the pass of the command`);
  } else if (r.evidence === 'none') row('softspace', 'no verdict: an unresolved search claims nothing');
  else row('softspace', 'not run');
  if (r.negativeControl) {
    const n = r.negativeControl;
    row('negative_control', n.verdict === 'not_applicable' ? n.altered : `${n.altered}: ${n.verdict}${n.reason ? ` (${n.reason})` : ''}`);
  }
  if (r.search) {
    const q = r.search;
    row('word search', q.evidence === 'softspace' ? `softspace ${q.verdict}: ${q.reason}` : q.reason);
    if (q.elements) row('', `${q.cases} case${q.cases === 1 ? '' : 's'}, ${q.elements} elements in the pass${q.cases === 1 ? '' : 'es'} of the command`);
  }
  if (r.searchControl) row('search_control', `${r.searchControl.altered}: ${r.searchControl.verdict}${r.searchControl.reason ? ` (${r.searchControl.reason})` : ''}`);
  if (r.note) row('note', r.note);
  return lines.join('\n');
}

interface Options {
  readonly negativeControl: boolean;
  readonly construct: boolean;
  readonly memory: Memory;
  /** The law of the RV32 run, when --law names one. */
  readonly law: 'native' | 'word' | undefined;
  readonly kernelShapes: number;
  /** The backend of the pass for the statements on ℤ/m; null with --no-pass. */
  readonly passBackend: PassBackend | null;
}

/**
 * One specification: every statement proposes and asks; one softspace run then answers the
 * requests of the RV32 kernel, and one pass the cases on ℤ/m. `status` is the exit status.
 */
async function answer(text: string, o: Options): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const statements = parseSpecification(text);
  const batch = new KernelBatch(o.memory, o.law);
  const pass = o.passBackend ? new PassBatch(o.passBackend) : null;
  // the host program of the pass makes its device and its kernel while the statements propose
  if (pass && o.passBackend !== 'reference' && statements.some((st) => st.kind === 'evolution' || st.kind === 'family' || st.kind === 'investigate' || st.kind === 'intention')) warmPassHost();
  const ctx: Context = { batch, kernelShapes: o.kernelShapes, negativeControl: o.negativeControl, construct: o.construct, statements, families: new Map(), pass };
  const results = await batch.drive(Promise.all(statements.map((st) => realize(st, ctx))), pass ? [pass] : []);
  for (const r of results) {
    if (r.softspace?.verdict === 'outside_domain') {
      // 32-bit words are the domain: softspace claims nothing here, so neither does the command
      if (r.outcome !== 'unresolved_search') r.proposed = OUTCOME_TEXT[r.outcome];
      r.outcome = 'unresolved_search';
      r.evidence = 'none';
      r.reason = r.softspace.reason;
    }
  }
  const requests = batch.runs.reduce((s, r) => s + r.requests, 0);
  const run = { ...runFigures(batch.runs), requests };
  // one control for the command: the egress is the same for every request
  const egressControl = o.negativeControl ? await batch.egressControl() : undefined;
  const passFigures = pass?.figures() ?? null;
  const passEgressControl = o.negativeControl && pass ? await pass.egressControl() : undefined;

  const brief = (r: Result) => ({ ...r, softspace: r.softspace && { verdict: r.softspace.verdict, reason: r.softspace.reason, requests: r.softspace.requests, ...(r.softspace.pass ? { pass: r.softspace.pass } : {}), ...(r.softspace.returnedToStart === undefined ? {} : { returnedToStart: r.softspace.returnedToStart }) } });
  const json = { softspace: run, statements: results.map(brief), ...(egressControl ? { egressControl } : {}), ...(passFigures ? { pass: passFigures } : {}), ...(passEgressControl ? { passEgressControl } : {}) };

  const lines: string[] = results.map((r) => `${describe(r)}\n\n`);
  if (run.runs > 0) {
    const g = run.egress;
    lines.push(`softspace run   ${run.runs} run${run.runs === 1 ? '' : 's'}, ${requests} kernel request${requests === 1 ? '' : 's'}, ${run.instructions} instructions, ${run.peakHistoryBits} history bits at the peak, ${run.rewindExact ? 'rewind exact' : 'rewind NOT exact'}, ${run.memory}\n`);
    lines.push(`egress          ${g.verified ? 'verified' : 'NOT verified'}: ${g.frames} HWM1 frame${g.frames === 1 ? '' : 's'} (${g.frameBytes} B), ${g.payloadBytes} payload bytes, ${g.intermediateEgressBytes} intermediate egress bytes\n`);
  }
  if (passFigures) {
    const f = passFigures;
    const ms = (v: number) => (v < 10 ? v.toFixed(3) : v.toFixed(1));
    lines.push(`softspace pass  ${f.passes} pass${f.passes === 1 ? '' : 'es'} on ${f.backend}${f.device ? ` (${f.device})` : ''}: ${f.requests} request${f.requests === 1 ? '' : 's'}, ${f.cases} case${f.cases === 1 ? '' : 's'}, ${f.elements} elements; ${ms(f.passMs)} ms in the pass, ${ms(f.dispatchMs)} ms to dispatch it, ${ms(f.setupMs)} ms of setup${f.warm ? ' (the host program was resident)' : ''}${f.fallbackReason ? `; not on the GPU: ${f.fallbackReason}` : ''}\n`);
    lines.push(`pass egress     ${f.egress.verified ? 'verified' : 'NOT verified'}: ${f.egress.frames} HWM1 frame${f.egress.frames === 1 ? '' : 's'} (${f.egress.frameBytes} B), ${f.egress.payloadBytes} payload bytes, ${f.egress.intermediateEgressBytes} intermediate egress bytes\n`);
  }
  if (passEgressControl) lines.push(`pass_egress_control  ${passEgressControl.altered}: ${passEgressControl.verdict} (${passEgressControl.reason})\n`);
  if (egressControl) lines.push(`egress_control  ${egressControl.altered}: ${egressControl.verdict} (${egressControl.reason}); one more run, ${egressControl.instructions} instructions\n`);

  const refused = results.some((r) => r.softspace?.verdict === 'refused' || r.negativeControl?.verdict === 'accepted' || r.search?.verdict === 'refused' || r.searchControl?.verdict === 'accepted') || egressControl?.verdict === 'accepted' || passEgressControl?.verdict === 'accepted';
  return { status: refused ? 1 : 0, json, text: lines.join('') };
}

/**
 * --serve: the command stays resident. Each line of the input is one JSON object with a
 * "specification"; each is answered by one line. The host program of the pass is made once.
 */
async function serve(o: Options, io: { out: (s: string) => void }, input: NodeJS.ReadableStream): Promise<number> {
  if (o.passBackend && o.passBackend !== 'reference') warmPassHost();
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (line.trim() === '') continue;
    const t0 = performance.now();
    const ms = () => Math.round((performance.now() - t0) * 1000) / 1000;
    let id: unknown;
    try {
      let q: { id?: unknown; specification?: unknown; negativeControl?: unknown; construct?: unknown } | null;
      try {
        q = JSON.parse(line);
      } catch (e) {
        throw new UsageError(`the line is not JSON: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (q === null || typeof q !== 'object' || typeof q.specification !== 'string') throw new UsageError('a line is a JSON object with a "specification" text');
      id = q.id;
      const r = await answer(q.specification, { ...o, negativeControl: typeof q.negativeControl === 'boolean' ? q.negativeControl : o.negativeControl, construct: typeof q.construct === 'boolean' ? q.construct : o.construct });
      io.out(`${JSON.stringify({ ...(id === undefined ? {} : { id }), status: r.status, ms: ms(), ...r.json })}\n`);
    } catch (e) {
      if (!(e instanceof SpecError || e instanceof UsageError)) throw e;
      io.out(`${JSON.stringify({ ...(id === undefined ? {} : { id }), status: 2, ms: ms(), error: e.message })}\n`);
    }
  }
  return 0;
}

export async function intentionCli(argv: readonly string[], io: { out: (s: string) => void; err: (s: string) => void; input?: NodeJS.ReadableStream } = {
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
}): Promise<number> {
  const args = [...argv];
  const take = (name: string): string | undefined => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const [, v] = args.splice(i, 2);
    if (v === undefined) throw new UsageError(`${name} needs a value`);
    return v;
  };
  const has = (name: string): boolean => {
    const i = args.indexOf(name);
    if (i >= 0) args.splice(i, 1);
    return i >= 0;
  };
  try {
    if (args.length === 0 || has('--help') || has('help')) {
      io.out(`${INTENTION_HELP}\n`);
      return 0;
    }
    const json = has('--json');
    const check = has('--check');
    const resident = has('--serve');
    const negativeControl = has('--negative-control');
    const construct = has('--construct');
    const passBackend = take('--pass-backend') as PassBackend | undefined;
    if (passBackend !== undefined && !['auto', 'metal', 'reference'].includes(passBackend)) throw new UsageError('--pass-backend is auto, metal or reference');
    const noPass = has('--no-pass');
    if ((has('--pass') || passBackend !== undefined) && noPass) throw new UsageError('--no-pass sends the statements on ℤ/m to the RV32 kernel; it does not go with --pass or --pass-backend');
    const memory = (take('--memory') ?? 'particle') as Memory;
    if (memory !== 'particle' && memory !== 'map') throw new UsageError('--memory is particle or map');
    const law = take('--law') as 'native' | 'word' | undefined;
    if (law !== undefined && law !== 'native' && law !== 'word') throw new UsageError('--law is native or word');
    const kernelShapes = Number(take('--kernel-shapes') ?? 2000);
    const inline = take('-e');
    const unknown = args.find((a) => a.startsWith('-'));
    if (unknown) throw new UsageError(`unknown option ${unknown}`);
    if (resident ? inline !== undefined || args.length !== 0 || check : inline === undefined && args.length !== 1) {
      throw new UsageError(resident ? '--serve reads its specifications from the input: give no file, no -e and no --check' : 'give one specification file, or -e with the text');
    }
    if (passBackend === 'metal') {
      // a backend that the machine does not have: nothing is answered
      const probe = metalAffinePassAvailable();
      if (!probe.available) throw new UsageError(`--pass-backend metal: ${probe.reason}`);
    }
    const options: Options = { negativeControl, construct, memory, law, kernelShapes, passBackend: noPass ? null : passBackend ?? 'auto' };
    if (resident) return await serve(options, io, io.input ?? process.stdin);
    const text = inline ?? readFileSync(args[0], 'utf8');
    if (check) {
      const statements = parseSpecification(text);
      io.out(`${statements.length} statement${statements.length === 1 ? '' : 's'} parsed: ${statements.map((s) => `${s.kind} ${s.name}`).join(', ')}\n`);
      return 0;
    }
    const r = await answer(text, options);
    io.out(json ? `${JSON.stringify(r.json, null, 1)}\n` : r.text);
    return r.status;
  } catch (e) {
    if (e instanceof SpecError || e instanceof UsageError || (e as NodeJS.ErrnoException).code === 'ENOENT') {
      io.err(`aq intention: ${e instanceof Error ? e.message : String(e)}\n`);
      return 2;
    }
    throw e;
  }
}
