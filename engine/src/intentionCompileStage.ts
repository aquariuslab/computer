// Authored by: @greebledmind
/**
 * An intention as a kind of `aq compile` (owner, 2026-12-13: an intention as a kind in `aq compile`).
 *
 * The op `{ kind: "intention", spec, negativeControl?, allowUnresolved? }` is a stage that acts as a gate.
 * Its specification is the text of `aq intention` (Ars Hermetica §70). At plan time the text is parsed,
 * and a text that cannot be read stops the plan. At execution time the whole specification is one
 * `aq intention` command: one RV32 kernel run and one resident pass, each sealed under one HWM1 frame.
 * The element words pass through unchanged. The pipeline goes on only when:
 * - every Highwayman frame of the command verifies;
 * - softspace refused no proposed answer and accepted no altered one (exit status 0);
 * - every statement ends as a verified construction or a certified impossibility decided in softspace.
 *   `allowUnresolved` lets an unresolved search through; the other conditions still hold.
 * No element is computed on the host.
 */
import { parseSpecification, SpecError, type Statement } from './intentionSpec.ts';

export interface IntentionOpSpec {
  readonly kind: 'intention';
  /** The specification text, as `aq intention -e` takes it. */
  readonly spec: string;
  /** Also have softspace refuse one altered answer for each statement (`--negative-control`). */
  readonly negativeControl?: boolean;
  /** Let an unresolved search through the gate. */
  readonly allowUnresolved?: boolean;
}

export interface IntentionStagePlan {
  readonly statements: readonly { readonly name: string; readonly kind: Statement['kind'] }[];
  readonly negativeControl: boolean;
  readonly allowUnresolved: boolean;
}

export type IntentionOutcome = 'verified_construction' | 'certified_impossibility' | 'unresolved_search';

export interface IntentionStageStatement {
  readonly name: string;
  readonly kind: Statement['kind'];
  readonly outcome: IntentionOutcome;
  readonly evidence: 'softspace' | 'host' | 'none';
  readonly negativeControl?: string;
  /** Why this statement holds the gate shut; absent when it passes. */
  readonly holds?: string;
}

export interface IntentionStageExecution {
  readonly stageIndex: number;
  /** The exit status of the command: 0, or 1 when softspace refused a proposed answer or accepted an altered one. */
  readonly status: number;
  readonly framesVerified: boolean;
  readonly frames: number;
  readonly passed: boolean;
  readonly statements: readonly IntentionStageStatement[];
  /** The command's `softspace` and `pass` ledgers, as `aq intention --json` gives them. */
  readonly softspace: Record<string, unknown>;
  readonly pass: Record<string, unknown> | null;
  readonly ms: number;
}

/** The gate stayed shut; the execution it carries says why. */
export class IntentionGateError extends Error {
  readonly execution: IntentionStageExecution;
  constructor(message: string, execution: IntentionStageExecution) {
    super(message);
    this.execution = execution;
  }
}

/** Check an intention op's shape and parse its specification. Throws on anything it cannot read. */
export function planIntentionStage(op: { spec?: unknown; negativeControl?: unknown; allowUnresolved?: unknown }): IntentionStagePlan {
  if (typeof op.spec !== 'string' || op.spec.trim() === '') throw new Error('intention: spec is the text of a specification, as aq intention -e takes it');
  for (const k of ['negativeControl', 'allowUnresolved'] as const) {
    if (op[k] !== undefined && typeof op[k] !== 'boolean') throw new Error(`intention: ${k} is true or false`);
  }
  let statements: Statement[];
  try {
    statements = parseSpecification(op.spec);
  } catch (e) {
    if (e instanceof SpecError) throw new Error(`intention: ${e.message}`);
    throw e;
  }
  if (statements.length === 0) throw new Error('intention: the specification has no statement');
  return {
    statements: statements.map((s) => ({ name: s.name, kind: s.kind })),
    negativeControl: op.negativeControl === true,
    allowUnresolved: op.allowUnresolved === true,
  };
}

const frameOf = (ledger: unknown): { verified: boolean; frames: number } => {
  const egress = (ledger as { egress?: { verified?: unknown; frames?: unknown } } | null | undefined)?.egress;
  return { verified: egress?.verified === true, frames: typeof egress?.frames === 'number' ? egress.frames : 0 };
};

/** Run the stage: the whole specification is one `aq intention` command. Throws IntentionGateError when the gate stays shut. */
export async function runIntentionStage(op: IntentionOpSpec, stageIndex: number): Promise<IntentionStageExecution> {
  const plan = planIntentionStage(op);
  let out = '';
  let err = '';
  const t0 = performance.now();
  // loaded here, so a pipeline without an intention stage does not load the command
  const { intentionCli } = await import('./intentionCli.ts');
  const status = await intentionCli(['-e', op.spec, '--json', ...(plan.negativeControl ? ['--negative-control'] : [])], {
    out: (s) => (out += s),
    err: (s) => (err += s),
  });
  const ms = performance.now() - t0;
  if (status === 2) throw new Error(`intention: ${err.trim().replace(/^aq intention: /, '')}`);
  const json = JSON.parse(out) as { softspace: Record<string, unknown>; pass?: Record<string, unknown>; statements: Record<string, unknown>[] };

  const kernel = frameOf(json.softspace);
  const pass = json.pass ? frameOf(json.pass) : { verified: true, frames: 0 };
  const framesVerified = kernel.verified && pass.verified;

  const statements: IntentionStageStatement[] = json.statements.map((s) => {
    const outcome = s.outcome as IntentionOutcome;
    const evidence = s.evidence as IntentionStageStatement['evidence'];
    const nc = (s.negativeControl as { verdict?: string } | undefined)?.verdict;
    let holds: string | undefined;
    if (outcome === 'unresolved_search') {
      if (!plan.allowUnresolved) holds = `unresolved search: ${String(s.reason ?? '')}`.trim();
    } else if (evidence !== 'softspace') {
      holds = `${outcome} decided on the ${evidence === 'host' ? 'host' : 'host only'}; the gate takes softspace evidence`;
    }
    if (holds === undefined && plan.negativeControl && nc === 'accepted') holds = 'softspace accepted the altered answer';
    return { name: String(s.name), kind: s.kind as Statement['kind'], outcome, evidence, ...(nc ? { negativeControl: nc } : {}), ...(holds ? { holds } : {}) };
  });

  const passed = status === 0 && framesVerified && statements.every((s) => s.holds === undefined);
  const execution: IntentionStageExecution = {
    stageIndex,
    status,
    framesVerified,
    frames: kernel.frames + pass.frames,
    passed,
    statements,
    softspace: json.softspace,
    pass: json.pass ?? null,
    ms,
  };
  if (!passed) {
    const why = [
      ...(framesVerified ? [] : ['a Highwayman frame did not verify']),
      ...(status === 0 ? [] : ['softspace refused a proposed answer or accepted an altered one']),
      ...statements.filter((s) => s.holds).map((s) => `${s.kind} ${s.name}: ${s.holds}`),
    ];
    throw new IntentionGateError(`stage ${stageIndex}: the intention gate is shut: ${why.join('; ')}`, execution);
  }
  return execution;
}
