// Authored by: @greebledmind
/**
 * Tests run softspace through the aquarius binary (bin/aquarius.js, `aq`) and take their
 * evidence from those runs: the exit status, the exact rewind, the agreement of a direct run
 * with a nested one, negative_control cases, and results recorded from earlier `aq` runs
 * (tests/fixtures/aq-recorded). Host computations are not pass criteria here; where one is
 * kept it is a labelled cross-check script under scripts/crosscheck.
 *
 * AQ_RECORD=1 writes the recorded results from the runs instead of comparing with them.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const AQ_BIN = join(ENGINE, 'bin/aquarius.js');
const RECORDED = join(ENGINE, 'tests/fixtures/aq-recorded');

export interface AqResult {
  readonly status: number;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** Run `aq <args>` (the built binary) and return its exit status and output. */
export function aq(args: readonly string[], opts: { timeoutMs?: number; cwd?: string; env?: Record<string, string> } = {}): AqResult {
  const r = spawnSync(process.execPath, ['--max-old-space-size=8000', AQ_BIN, ...args], {
    cwd: opts.cwd ?? ENGINE, env: { ...process.env, ...(opts.env ?? {}) }, maxBuffer: 512 * 1024 * 1024, timeout: opts.timeoutMs ?? 1_800_000,
  });
  if (r.error) throw r.error;
  return { status: r.status ?? -1, stdout: r.stdout, stderr: r.stderr.toString('utf8') };
}

export interface SoftspaceRv32Run {
  readonly status: number;
  readonly entry: string;
  readonly end: { kind: 'return'; value: number; signed: number } | { kind: 'syscon'; value: string } | { kind: 'trap'; reason: string };
  readonly output: Uint8Array;
  readonly text: string;
  /** what left the run: a Highwayman frame and the payload it binds (src/softspaceRun.ts RunEgress) */
  readonly egress: { sealed: boolean; verified: boolean; reason: string; frameBytes: number; payloadBytes: number; intermediateEgressBytes: number; outer?: { verified: boolean } };
  readonly ledger: {
    readonly law: string;
    readonly memory: string;
    readonly instructions: number;
    readonly peakHistoryBits: number;
    readonly outputBytes: number;
    readonly inputBytesRead: number;
    readonly rewind: { done: boolean; exact: boolean; steps: number };
    readonly state: { where: string; reads?: number; writes?: number };
    readonly nested?: { machine: string; programInstructions: number; headerBytes: number };
    readonly [k: string]: unknown;
  };
}

export interface RunOpts {
  readonly entry?: string;
  readonly args?: readonly string[];
  readonly input?: string;
  readonly inputFile?: string;
  readonly memory?: 'particle' | 'map';
  readonly nested?: boolean;
  /** native (the C11 substrate, the default) or word (the JavaScript law) */
  readonly law?: 'native' | 'word';
  /** final (certified loop regions may replace iterations) or history (the default) */
  readonly contract?: 'final' | 'history';
  readonly maxSteps?: number;
  readonly noRewind?: boolean;
  readonly history?: 'necessary' | 'full';
}

/** `aq softspace run --isa rv32 --json …`: the run's result, output and ledger. */
export function softspaceRun(files: readonly string[], o: RunOpts = {}): SoftspaceRv32Run {
  const args = ['softspace', 'run', '--isa', 'rv32', '--json', ...files];
  if (o.entry) args.push('--entry', o.entry);
  if (o.memory) args.push('--memory', o.memory);
  if (o.nested) args.push('--nested');
  if (o.law) args.push('--law', o.law);
  if (o.contract) args.push('--contract', o.contract);
  if (o.maxSteps) args.push('--max-steps', String(o.maxSteps));
  if (o.input !== undefined) args.push('--input', o.input);
  if (o.inputFile) args.push('--input-file', o.inputFile);
  if (o.noRewind) args.push('--no-rewind');
  if (o.history) args.push('--history', o.history);
  if (o.args?.length) args.push('--', ...o.args);
  const r = aq(args);
  let parsed: { entry: string; end: SoftspaceRv32Run['end']; output: number[]; egress: SoftspaceRv32Run['egress']; ledger: SoftspaceRv32Run['ledger'] };
  try {
    parsed = JSON.parse(r.stdout.toString('utf8'));
  } catch {
    throw new Error(`aq ${args.join(' ')} gave no JSON (status ${r.status}): ${r.stderr.slice(0, 2000)}`);
  }
  const output = Uint8Array.from(parsed.output);
  return { status: r.status, entry: parsed.entry, end: parsed.end, output, text: new TextDecoder().decode(output), egress: parsed.egress, ledger: parsed.ledger };
}

/** What a recording keeps of a run: how it ended and what it wrote. */
export function outcome(run: SoftspaceRv32Run): { end: SoftspaceRv32Run['end']; status: number; output: string } {
  const end = run.end.kind === 'trap' ? { kind: 'trap' as const, reason: '' } : run.end;
  return { end, status: run.status, output: run.text };
}

/**
 * The value must equal the one recorded from an earlier `aq` run under `name`. With
 * AQ_RECORD=1 the value is written as the new recording.
 */
export function recorded(name: string, value: unknown): void {
  const file = join(RECORDED, `${name}.json`);
  const text = `${JSON.stringify(value, null, 1)}\n`;
  if (process.env.AQ_RECORD) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return;
  }
  assert.ok(existsSync(file), `no recorded aq result ${name}; record one with AQ_RECORD=1 (from an aq run under the law)`);
  assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(file, 'utf8')), `${name}: the aq run differs from its recorded result`);
}

/** The run ended where it should and rewound exactly, on ParticleMemory with the state in particle words. */
export function assertExactOnParticle(run: SoftspaceRv32Run, what: string): void {
  assert.ok(run.ledger.rewind.done && run.ledger.rewind.exact, `${what}: exact rewind`);
  if (/C11 softspace substrate/.test(run.ledger.law)) {
    // the default law: the window sealed in Pass-H at rest (SsVault) and the host's own frame verified
    assert.match(run.ledger.memory, /^SsVault: \d+ Particle16 carriers at rest, the end state committed/, `${what}: Pass-H vault`);
    assert.ok((run.ledger as { native?: { frameVerified?: boolean } }).native?.frameVerified, `${what}: the substrate's HWM1 frame verified`);
    return;
  }
  assert.equal(run.ledger.memory, 'ParticleMemory (runtime/src/memory.ts)', `${what}: ParticleMemory`);
  assert.match(run.ledger.state.where, /^ParticleMemory/, `${what}: the law's state in ParticleMemory`);
}

/** A direct run and a nested run of the same program agree: result, output and instruction count. */
export function assertNestedAgrees(direct: SoftspaceRv32Run, nested: SoftspaceRv32Run, what: string): void {
  assert.deepEqual(outcome(nested), outcome(direct), `${what}: nested run's result and output`);
  assert.equal(nested.ledger.nested?.programInstructions, direct.ledger.instructions, `${what}: the nest ran as many instructions as the direct run`);
  assert.ok(nested.ledger.rewind.exact, `${what}: the nested run rewinds exactly`);
}

export const SLOW = !!process.env.AQ_SLOW_TESTS;
