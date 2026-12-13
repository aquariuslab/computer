// Authored by: @greebledmind
/**
 * `aq intention`: the Ars §§60–72 intention compiler through the aquarius binary.
 * Standing rule (owner, 2026-12-12): test evidence comes from softspace runs through the
 * aquarius binary. Every test here runs engine/bin/aquarius.js; the verdict that decides a
 * statement is written by a kernel program in softspace: under the RV32 word law on ParticleMemory,
 * or under the native substrate law, as the run path chooses and its ledger reports.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findToolchain } from '../src/softspaceRun.js';

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/aquarius.js');
const haveClang = !!findToolchain().clang;

function aqRaw(args: string[]) {
  return spawnSync(process.execPath, [CLI, 'intention', ...args], { encoding: 'utf8', timeout: 600_000 });
}
/**
 * The statements of a command. The whole command is one softspace run with one HWM1 frame; its
 * figures are on the array as `.run`, and the egress control (with --negative-control) as `.egressControl`.
 */
function aq(spec: string, ...flags: string[]): any[] & { run: any; egressControl: any } {
  // --no-pass: this file is about the RV32 kernel; the pass has tests/softspace-intention-pass.test.ts
  const r = aqRaw(['-e', spec, '--json', '--no-pass', ...flags]);
  assert.equal(r.status, 0, `aq intention exited ${r.status}: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  if (out.softspace.requests > 0) oneCleanRun(out.softspace);
  return Object.assign(out.statements, { run: out.softspace, egressControl: out.egressControl });
}
/** One softspace run for the command, on particle memory, rewound exactly, written out as one frame and nothing else. */
function oneCleanRun(run: any) {
  assert.equal(run.runs, 1, 'one softspace run for the whole command');
  assert.equal(run.rewindExact, true);
  // softspace storage: ParticleMemory under the word law, or the Pass-H vault of the native substrate law
  assert.match(run.memory, /ParticleMemory|SsVault: \d+ Particle16 carriers at rest/);
  assert.ok(run.instructions > 0);
  assert.deepEqual([run.egress.verified, run.egress.frames, run.egress.frameBytes, run.egress.intermediateEgressBytes], [true, 1, 88, 0]);
}
/** The decision came from the softspace kernel. */
function inSoftspace(r: any) {
  assert.equal(r.evidence, 'softspace', `${r.name}: ${JSON.stringify(r.softspace)}`);
  assert.equal(r.softspace.verdict, 'accepted', r.name);
  assert.ok(r.softspace.requests >= 1, r.name);
}

describe('aq intention: intentions (P, Q, 𝒜, B) over 𝕂', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('§64: the shortest word has 7 instructions; softspace runs it, confirms P and Q, and returns through the inverse word', () => {
    const [r] = aq(`
intention golden-offset
  initial 0
  terminal sqrt6 + phi/2 - 1/3
  budget 32
  search 500000
`, '--construct');
    assert.equal(r.outcome, 'verified_construction');
    assert.equal(r.cost, 7);
    assert.equal(r.minimal, true);
    assert.equal(r.start, '0');
    inSoftspace(r);
    assert.equal(r.softspace.returnedToStart, true);
    // §65: softspace also constructs a word itself; the paper's construction gives 9 instructions here
    assert.equal(r.constructed.cost, 9);
    assert.equal(r.constructed.reachesTarget, true);
    assert.equal(r.constructed.returnsToStart, true);
    assert.equal(r.constructed.verdict, 'accepted');
  });

  it('sets as predicates, a free start, and a one-dilation word', () => {
    const rs = aq(`
intention sqrt6-coordinate
  initial 0
  terminal where ab = 1
  budget 32

intention free-rational-start
  initial where a = 0, b = 0, ab = 0, c = 0, ac = 0, bc = 0, abc = 0
  terminal 5/7
  budget 4

intention one-dilation
  initial 1
  terminal sqrt2
  budget 32
`);
    assert.deepEqual(rs.map((r) => [r.name, r.outcome, r.cost]), [
      ['sqrt6-coordinate', 'verified_construction', 3],
      ['free-rational-start', 'verified_construction', 0],
      ['one-dilation', 'verified_construction', 1],
    ]);
    assert.equal(rs[1].start, '5/7');
    assert.equal(rs[2].word, 's sqrt2');
    rs.forEach(inSoftspace);
  });

  it('certified impossibility: the softspace kernel checks both kinds of certificate', () => {
    const rs = aq(`
intention too-short
  initial 0
  terminal sqrt2
  budget 1

intention no-sqrt3
  initial 0
  terminal sqrt3
  instructions sqrt2, 3/2
  budget 1000
`);
    assert.deepEqual(rs.map((r) => [r.outcome, r.certificate.kind]), [
      ['certified_impossibility', 'exhaustive_search'],
      ['certified_impossibility', 'invariant_subspace'],
    ]);
    rs.forEach(inSoftspace);
  });

  it('unresolved search: no verdict is claimed, in softspace or on the host', () => {
    const [r] = aq(`
intention all-coordinates
  initial 0
  terminal 1/7 - 2*sqrt2 + 3/5*sqrt3 + 4*sqrt6 - 5/3*phi + 6*sqrt2*phi + 7/2*sqrt3*phi - 8/9*sqrt6*phi
  budget 31
  search 50
`);
    assert.equal(r.outcome, 'unresolved_search');
    assert.equal(r.evidence, 'none');
  });
});

describe('aq intention: linear control, integer relations and ratios', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('§67: controls are simulated in softspace; an impossible target is refused by a left vector checked in softspace', () => {
    const rs = aq(`
control two-controls
  A [1]
  B [1]
  initial [0]
  terminal [sqrt6 + phi/2 - 1/3]
  horizon 2

control field-coefficients
  A [0, 1; sqrt2, phi]
  B [0; 1]
  initial [sqrt3, -2/3]
  terminal [sqrt6, phi]
  horizon 2

control uncontrolled-coordinate
  A [1, 0; 0, 1]
  B [1; 0]
  initial [0, 0]
  terminal [sqrt2, phi]
  horizon 3
`);
    assert.deepEqual(rs.map((r) => [r.outcome, r.rank ?? null, r.fiberDimension ?? null]), [
      ['verified_construction', 1, 1],
      ['verified_construction', 2, 0],
      ['certified_impossibility', null, null],
    ]);
    assert.equal(rs[2].certificate.kind, 'left_annihilator');
    rs.forEach(inSoftspace);
  });

  it('§68: integer phase coefficients, the golden resonance, and an integrality refusal', () => {
    const rs = aq(`
relation three-plus-two-root-two
  frequencies 1, sqrt2
  target 3 + 2*sqrt2

relation golden
  frequencies 1, 1/phi, 1/phi^2
  target 0

relation half
  frequencies 1, sqrt2
  target 1/2
`);
    assert.deepEqual(rs[0].m, ['3', '2']);
    assert.equal(rs[1].lattice.length, 1);
    assert.deepEqual(rs[1].lattice[0].map((x: string) => Math.abs(Number(x))), [1, 1, 1]);
    assert.equal(rs[2].outcome, 'certified_impossibility');
    assert.equal(rs[2].certificate.kind, 'integrality');
    rs.forEach(inSoftspace);
  });

  it('§69 and §71: the golden ratio from the invariant, and x² = 7 as a certified impossibility', () => {
    const rs = aq(`
ratio golden
  coefficients 1, -1, -1

ratio seven
  coefficients 1, 0, -7

ratio four-frequencies
  coefficients 1, -1, -1, -1
`);
    assert.deepEqual(rs[0].positive, ['phi']);
    inSoftspace(rs[0]);
    assert.equal(rs[1].outcome, 'certified_impossibility');
    assert.equal(rs[1].certificate.squarefree, '7');
    inSoftspace(rs[1]);
    assert.equal(rs[2].outcome, 'unresolved_search');
    assert.equal(rs[2].evidence, 'none');
  });
});

describe('aq intention: finite evolutions, families and the higher-order step', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('§60: Ω is computed in softspace; an empty Ω is a certified impossibility', () => {
    const rs = aq(`
evolution two-step
  modulus 16
  step 3*x + 1
  horizon 2
  terminal 7

evolution never-odd
  modulus 16
  step 2*x
  horizon 3
  terminal 5

evolution restricted-start
  modulus 16
  step 3*x + 1
  horizon 2
  initial 0, 1, 2, 3, 4, 5, 6, 7
  terminal 0, 2, 4, 6, 8, 10, 12, 14
`);
    assert.deepEqual(rs.map((r) => [r.outcome, r.omega]), [
      ['verified_construction', [11]],
      ['certified_impossibility', []],
      ['verified_construction', [0, 2, 4, 6]],
    ]);
    rs.forEach(inSoftspace);
  });

  it('§61 and §71: families get construction functions, and the investigation derives and certifies the general compiler, all in softspace', () => {
    const rs = aq(`
family two-step-mod-16
  modulus 16
  step 3*x + 1
  horizon 2
  target 7

family one-step-mod-10
  modulus 10
  step 3*x + 7
  horizon 1

family never-odd
  modulus 16
  step 2*x
  horizon 3

family square
  modulus 16
  step x*x + 1
  horizon 1

investigate affine
  compilers two-step-mod-16, one-step-mod-10
  domain 8

investigate with-a-stranger
  compilers two-step-mod-16, square
`);
    const [f16, f10, odd, square, inv, stranger] = rs;
    assert.deepEqual([f16.outcome, f16.construction, f16.checked, f16.start], ['verified_construction', { A: 9, B: 12 }, 16, 11]);
    assert.deepEqual([f10.outcome, f10.construction, f10.checked], ['verified_construction', { A: 7, B: 1 }, 10]);
    assert.equal(odd.outcome, 'certified_impossibility');
    assert.equal(odd.noStartFor % 8 !== 0, true);
    assert.equal(square.outcome, 'unresolved_search');
    [f16, f10, odd].forEach(inSoftspace);
    assert.equal(inv.outcome, 'verified_construction');
    assert.equal(inv.shared, 'affine_inverse');
    assert.deepEqual([inv.domain.maxModulus, inv.domain.rings, inv.domain.instances], [8, 7, 203]);
    inSoftspace(inv);
    // the two family checks ran once, for their own statements; the investigation reuses them and adds one run
    assert.equal(inv.softspace.requests, 1);
    assert.deepEqual(inv.reusedChecks, ['two-step-mod-16', 'one-step-mod-10']);
    assert.equal(stranger.outcome, 'unresolved_search');
    assert.match(stranger.reason, /square/);
  });
});

describe('aq intention --negative-control: the kernel refuses an altered answer', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('for every kind of proposed answer, one alteration is run through the kernel and refused in softspace', () => {
    const rs = aq(`
intention golden-offset
  initial 0
  terminal sqrt6 + phi/2 - 1/3
  budget 32
  search 200

intention sqrt6-coordinate
  initial 0
  terminal where ab = 1
  budget 32

intention too-short
  initial 0
  terminal sqrt2
  budget 1

intention no-sqrt3
  initial 0
  terminal sqrt3
  instructions sqrt2, 3/2
  budget 1000

control two-controls
  A [1]
  B [1]
  initial [0]
  terminal [phi]
  horizon 2

control uncontrolled-coordinate
  A [1, 0; 0, 1]
  B [1; 0]
  initial [0, 0]
  terminal [sqrt2, phi]
  horizon 3

relation three-plus-two-root-two
  frequencies 1, sqrt2
  target 3 + 2*sqrt2

relation half
  frequencies 1, sqrt2
  target 1/2

ratio golden
  coefficients 1, -1, -1

ratio seven
  coefficients 1, 0, -7
`, '--negative-control');
    assert.equal(rs.length, 10);
    for (const r of rs) {
      inSoftspace(r);
      assert.equal(r.negativeControl.verdict, 'refused', `${r.name}: ${r.negativeControl.altered}`);
    }
    // the altered answers are requests of the same run
    assert.ok(rs.run.requests >= 20, `${rs.run.requests} requests`);
    // the egress itself: one more small run, whose written verdict word has one bit flipped before the host opens it
    const e = rs.egressControl;
    assert.match(e.altered, /one bit of the verdict word/);
    assert.equal(e.verdict, 'refused');
    assert.match(e.reason, /egress did not verify/);
    assert.ok(e.instructions > 0);
  });
});

describe('aq intention: 32-bit words are the domain', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('a statement outside the 32-bit domain is an unresolved search with that reason; the command goes on and ends with status 0', () => {
    const spec = `
intention beyond-a-word
  initial 0
  terminal 5000000000
  budget 4

intention one-dilation
  initial 1
  terminal sqrt2
  budget 4
`;
    const raw = aqRaw(['-e', spec, '--json']);
    assert.equal(raw.status, 0, raw.stderr);
    const [beyond, inside] = JSON.parse(raw.stdout).statements;
    assert.equal(beyond.outcome, 'unresolved_search');
    assert.equal(beyond.evidence, 'none');
    assert.match(beyond.reason, /32-bit domain/);
    assert.equal(beyond.softspace.verdict, 'outside_domain');
    inSoftspace(inside);
  });

  it('the proposer prefers coefficients inside the domain: 2000000000·m₁ + 3·m₂ = 2000000001 gets (0, 666666667), and softspace checks it', () => {
    const [r] = aq(`
relation wide
  frequencies 2000000000, 3
  target 2000000001
`);
    assert.deepEqual(r.m, ['0', '666666667']);
    assert.equal(r.outcome, 'verified_construction');
    assert.equal(r.evidence, 'softspace');
    assert.equal(r.softspace.verdict, 'accepted');
    // the kernel vector (3, -2000000000) has products outside 32 bits: softspace claims nothing about the freedom
    assert.deepEqual(r.lattice, [['3', '-2000000000']]);
    assert.equal(r.latticeEvidence, 'outside_domain');
  });

  it('the answer "outside the 32-bit domain" in the middle of a command does not end the run: the statements after it are decided in the same run', () => {
    const rs = aq(`
ratio first
  coefficients 1, -1, -1

relation wide
  frequencies 2000000000, 3
  target 2000000001

ratio last
  coefficients 1, 0, -7
`);
    const [first, wide, last] = rs;
    inSoftspace(first);
    inSoftspace(wide);
    assert.equal(wide.latticeEvidence, 'outside_domain');
    inSoftspace(last);
    assert.equal(last.outcome, 'certified_impossibility');
    assert.equal(rs.run.requests, 4); // first, the claim of wide, its kernel vector, last
  });
});

// Owner, 2026-12-12: "We should always prioritize efficiency and speed". These bounds hold the
// measured figures; a change that raises one is a regression to be worked back down.
describe('aq intention: instruction budgets', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('a check with nothing to do, the §64 word check, and a quadratic with two roots stay inside their budgets', () => {
    const rs = aq(`
intention nothing-to-do
  initial 0
  terminal 0
  budget 0

intention golden-offset
  initial 0
  terminal sqrt6 + phi/2 - 1/3
  budget 32
  search 200000

ratio golden-ratio
  coefficients 1, -1, -1
`);
    const [nothing, golden, ratio] = rs;
    for (const r of [nothing, golden, ratio]) inSoftspace(r);
    assert.equal(rs.run.requests, 3);
    // 33,664 instructions in 4 runs at the start; 15,461 in 3 runs with one frame for each statement
    assert.ok(rs.run.instructions < 11_000, `the three checks in one run: ${rs.run.instructions}`);
    assert.equal(golden.constructed, undefined, 'the §65 construction in softspace runs only with --construct');
  });

  it('a command with one check that has nothing to do stays inside its budget', () => {
    const rs = aq('intention nothing-to-do\n  initial 0\n  terminal 0\n  budget 0\n');
    assert.ok(rs.run.instructions < 3_600, `nothing-to-do: ${rs.run.instructions}`); // 7,135 before the compact request
  });

  it('the higher-order step: two families and the general compiler on 203 affine evolutions, in one run, stay inside the budget', () => {
    const rs = aq(`
family two-step-mod-16
  modulus 16
  step 3*x + 1
  horizon 2
  target 7

family one-step-mod-10
  modulus 10
  step 3*x + 7
  horizon 1

investigate affine
  compilers two-step-mod-16, one-step-mod-10
  domain 8
`);
    rs.forEach(inSoftspace);
    assert.deepEqual([rs[2].domain.rings, rs[2].domain.instances, rs[2].domain.constructions, rs[2].domain.impossibilities], [7, 203, 122, 81]);
    assert.equal(rs.run.requests, 3);
    // 29,677 instructions in 3 runs before one run for a command; 27,378 in one run with every target run
    assert.ok(rs.run.instructions < 14_000, `families and the domain: ${rs.run.instructions}`);
    assert.ok(rs.run.egress.payloadBytes < 40, `payload: ${rs.run.egress.payloadBytes} bytes`);
  });

  it('a family whose A is not a unit is refuted by the common divisor of A and m, so its cost does not grow with the modulus', () => {
    const rs = aq(`
family even-step
  modulus 4096
  step 2*x + 1
  horizon 3
  target 5
`);
    const [r] = rs;
    assert.equal(r.outcome, 'certified_impossibility');
    inSoftspace(r);
    assert.deepEqual(r.evolution, { A: 8, B: 7 });
    assert.equal(r.noStartFor, 0);   // every end is 7 modulo 8, and 0 is not
    assert.ok(rs.run.instructions < 4_500, `${rs.run.instructions}`);
  });

  it('Closure eq. 46: an affine family is certified by its composition law, so its cost does not grow with the modulus', () => {
    const smallRun = aq(`
family mod-16
  modulus 16
  step 3*x + 1
  horizon 2
  target 7
`);
    const largeRun = aq(`
family mod-4001
  modulus 4001
  step 7*x + 123
  horizon 5
  target 42
`);
    const [small] = smallRun;
    const [large] = largeRun;
    for (const r of [small, large]) inSoftspace(r);
    assert.deepEqual(small.construction, { A: 9, B: 12 });
    assert.equal(small.start, 11);
    assert.equal(large.method, 'composition_law');
    assert.ok(largeRun.run.instructions < smallRun.run.instructions + 1_500, `${smallRun.run.instructions} and ${largeRun.run.instructions}`);
    // F(S(42)) = 42 for the larger family, checked on the host from the kernel's figures
    const { A, B } = large.evolution;
    assert.equal((A * large.start + B) % 4001, 42);
  });
});

describe('aq intention: the command itself', () => {
  it('a specification error names the line and exits with status 2; nothing runs', () => {
    const r = aqRaw(['-e', 'intention broken\n  initial 0\n  terminal sqrt7\n  budget 3\n', '--json']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /line 3/);
    assert.match(r.stderr, /sqrt7/);
    assert.equal(aqRaw(['-e', 'intention no-budget\n  initial 0\n  terminal 1\n']).status, 2);
    assert.equal(aqRaw(['-e', 'wish upon-a-star\n  initial 0\n']).status, 2);
    assert.equal(aqRaw(['-e', 'ratio golden\n  coefficients 1, -1, -1\n', '--frobnicate']).status, 2);
  });

  it('--help describes the language; --check parses without running', () => {
    const help = aqRaw(['--help']);
    assert.equal(help.status, 0);
    for (const word of ['intention', 'control', 'relation', 'ratio', 'evolution', 'family', 'investigate', 'softspace']) assert.match(help.stdout, new RegExp(word));
    const check = aqRaw(['-e', 'intention ok\n  initial 0\n  terminal phi\n  budget 5\n', '--check']);
    assert.equal(check.status, 0);
    assert.match(check.stdout, /1 statement/);
  });

  it('--law names the law of the run: the word law runs on ParticleMemory and gives the same answer and the same instruction count as the default', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
    const spec = 'ratio seven\n  coefficients 1, 0, -7\n';
    const word = aq(spec, '--law', 'word');
    const usual = aq(spec);
    assert.match(word.run.memory, /ParticleMemory/);
    assert.equal(word.run.instructions, usual.run.instructions);
    assert.deepEqual([...word], [...usual]);
    const bad = aqRaw(['-e', spec, '--law', 'fast']);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /--law is native or word/);
  });

  it('the text output says where each decision came from', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
    const r = aqRaw(['-e', 'intention one-dilation\n  initial 1\n  terminal sqrt2\n  budget 4\n']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /one-dilation: verified construction/);
    assert.match(r.stdout, /word\s+s sqrt2/);
    assert.match(r.stdout, /softspace\s+accepted/);
    assert.match(r.stdout, /softspace run\s+1 run, 1 kernel request/);
    assert.match(r.stdout, /rewind exact/);
  });
});
