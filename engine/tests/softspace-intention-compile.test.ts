// Authored by: @greebledmind
/**
 * An intention as a kind of `aq compile` (src/intentionCompileStage.ts).
 *
 * The stage is a gate: the whole specification is one `aq intention` command, and the pipeline goes
 * on only when every frame verifies and every statement is decided in softspace.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { IntentionGateError, planIntentionStage, runIntentionStage } from '../src/intentionCompileStage.js';
import { findToolchain } from '../src/softspaceRun.js';

const haveClang = !!findToolchain().clang;
const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/aquarius.js');
function compile(ops: unknown[], ...flags: string[]) {
  return spawnSync(process.execPath, [CLI, 'compile', '--ops', JSON.stringify(ops), '--count', '8', ...flags], { encoding: 'utf8', timeout: 600_000 });
}
const EVOLUTION = 'evolution doubling\n  modulus 16\n  step 2*x + 1\n  horizon 3\n  terminal 7\n';
const TOO_SHORT = 'intention too-short\n  initial 0\n  terminal sqrt2\n  budget 1\n';
const OUTSIDE = 'family big\n  modulus 60000\n  step x^3 + 1\n  horizon 5\n';

describe('intention stage: plan', () => {
  it('parses the specification and names its statements', () => {
    const p = planIntentionStage({ spec: EVOLUTION + '\n' + TOO_SHORT });
    assert.deepEqual(p.statements, [
      { name: 'doubling', kind: 'evolution' },
      { name: 'too-short', kind: 'intention' },
    ]);
    assert.equal(p.negativeControl, false);
    assert.equal(p.allowUnresolved, false);
  });
  it('stops on a text it cannot read, with the line', () => {
    assert.throws(() => planIntentionStage({ spec: 'intention x\n  initial 0\n' }), /intention: line 1: .*terminal/);
    assert.throws(() => planIntentionStage({ spec: '' }), /spec is the text/);
    assert.throws(() => planIntentionStage({ spec: 42 }), /spec is the text/);
    assert.throws(() => planIntentionStage({ spec: EVOLUTION, negativeControl: 'yes' }), /negativeControl is true or false/);
  });
});

describe('intention stage: run', { skip: !haveClang && 'no riscv32 clang' }, () => {
  it('a verified construction passes, decided in softspace under a verified frame', async () => {
    const r = await runIntentionStage({ kind: 'intention', spec: EVOLUTION }, 3);
    assert.equal(r.passed, true);
    assert.equal(r.stageIndex, 3);
    assert.equal(r.framesVerified, true);
    assert.ok(r.frames >= 1);
    assert.deepEqual(r.statements, [{ name: 'doubling', kind: 'evolution', outcome: 'verified_construction', evidence: 'softspace' }]);
  });
  it('a certified impossibility passes; with negativeControl softspace refuses the altered answer', async () => {
    const r = await runIntentionStage({ kind: 'intention', spec: TOO_SHORT, negativeControl: true }, 0);
    assert.equal(r.passed, true);
    assert.equal(r.statements[0].outcome, 'certified_impossibility');
    assert.equal(r.statements[0].evidence, 'softspace');
    assert.equal(r.statements[0].negativeControl, 'refused');
  });
  it('an unresolved search shuts the gate; allowUnresolved lets it through', async () => {
    await assert.rejects(runIntentionStage({ kind: 'intention', spec: OUTSIDE }, 1), (e: unknown) => {
      assert.ok(e instanceof IntentionGateError);
      assert.match(e.message, /stage 1: the intention gate is shut: family big: unresolved search: outside the domain/);
      assert.equal(e.execution.passed, false);
      return true;
    });
    const r = await runIntentionStage({ kind: 'intention', spec: OUTSIDE, allowUnresolved: true }, 1);
    assert.equal(r.passed, true);
    assert.equal(r.statements[0].outcome, 'unresolved_search');
  });
});

describe('aq compile: the intention kind', { skip: !haveClang && 'no riscv32 clang' }, () => {
  const GRAY = { kind: 'gray-stride-conjugacy', oddStride: 1_000_001 };
  it('plans an intention stage from the parsed specification', () => {
    const r = compile([{ kind: 'intention', spec: EVOLUTION }]);
    assert.equal(r.status, 0, r.stderr);
    const stage = JSON.parse(r.stdout).plan.stages[0];
    assert.equal(stage.target, 'softspace-intention');
    assert.deepEqual(stage.fusedOps, ['intention:evolution:doubling']);
    assert.deepEqual(stage.intention.statements, [{ name: 'doubling', kind: 'evolution' }]);
  });
  it('an open gate leaves the element words as they were', () => {
    const gated = compile([{ kind: 'intention', spec: EVOLUTION }, GRAY], '--execute', '--json');
    const plain = compile([GRAY], '--execute', '--json');
    assert.equal(gated.status, 0, gated.stderr);
    assert.equal(plain.status, 0, plain.stderr);
    const g = JSON.parse(gated.stdout).execution;
    const p = JSON.parse(plain.stdout).execution;
    assert.deepEqual(g.gray20Out, p.gray20Out);
    assert.equal(g.outputDigest64, p.outputDigest64);
    assert.equal(g.intentionExecutions.length, 1);
    assert.equal(g.intentionExecutions[0].passed, true);
    assert.equal(g.intentionExecutions[0].framesVerified, true);
    assert.equal(g.intentionExecutions[0].statements[0].evidence, 'softspace');
  });
  it('a shut gate stops the pipeline; a text it cannot read stops the plan', () => {
    const shut = compile([{ kind: 'intention', spec: OUTSIDE }, GRAY], '--execute');
    assert.notEqual(shut.status, 0);
    assert.match(shut.stderr, /stage 0: the intention gate is shut: family big: unresolved search/);
    const bad = compile([{ kind: 'intention', spec: 'intention x\n  initial 0\n' }]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /intention: line 1: .*terminal/);
  });
});
