// Authored by: @greebledmind
/**
 * `aq intention`: the mod-m statements (evolution, family, investigate) are decided by the pass
 * (src/affinePass.ts), and by the RV32 kernel only with --no-pass.
 *
 * Every test runs engine/bin/aquarius.js. All the mod-m cases of a command are elements of one
 * pass; the answers leave as one payload under one HWM1 frame. The other statements of the same
 * command still go to the RV32 kernel, in its one run.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { metalAffinePassAvailable } from '../src/affinePass.js';
import { findToolchain } from '../src/softspaceRun.js';

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '../../bin/aquarius.js');
const haveClang = !!findToolchain().clang;
const BACKEND = metalAffinePassAvailable().available ? 'metal-resident-gpu' : 'cpu-reference';

function aqRaw(args: string[], env: Record<string, string> = {}, input?: string) {
  return spawnSync(process.execPath, [CLI, 'intention', ...args], { encoding: 'utf8', timeout: 600_000, env: { ...process.env, ...env }, ...(input === undefined ? {} : { input }) });
}
function aq(spec: string, ...flags: string[]): any {
  const r = aqRaw(['-e', spec, '--json', ...flags]);
  assert.equal(r.status, 0, `aq intention exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}
/** The decision came from the pass: no kernel request was made for the statement. */
function inPass(r: any) {
  assert.equal(r.evidence, 'softspace', `${r.name}: ${JSON.stringify(r.softspace)}`);
  assert.equal(r.softspace.verdict, 'accepted', r.name);
  assert.equal(r.softspace.requests, 0, r.name);
  assert.ok(r.softspace.pass.elements > 0, r.name);
}
function onePass(pass: any) {
  assert.equal(pass.passes, 1, 'one pass for the whole command');
  assert.equal(pass.backend, BACKEND);
  assert.deepEqual([pass.egress.verified, pass.egress.frames, pass.egress.frameBytes, pass.egress.intermediateEgressBytes], [true, 1, 88, 0]);
}

const HIGHER = `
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
`;

/** The stepping oracle: U applied τ times, one step at a time. It shares no code with the pass. */
function stepped(step: readonly number[], m: number, tau: number, x: number): number {
  for (let t = 0; t < tau; t++) x = step.reduceRight((v, c) => (v * x + c) % m, 0);
  return x;
}
const polynomial = (step: readonly number[]): string => step.map((c, i) => (i === 0 ? `${c}` : `${c}*x^${i}`)).join(' + ');

const DOUBLING = (horizon: number, terminal: number) => `
evolution doubling
  modulus 16
  step 2*x + 1
  horizon ${horizon}
  terminal ${terminal}
`;

describe('aq intention: the mod-m statements as one pass', () => {
  it('the higher-order step: two families and the general compiler on 203 affine evolutions are 1,321 elements of one pass, and no RV32 run', () => {
    const out = aq(HIGHER);
    const [a, b, inv] = out.statements;
    for (const r of out.statements) inPass(r);
    assert.deepEqual([a.outcome, a.evolution, a.construction, a.checked, a.target, a.start], ['verified_construction', { A: 9, B: 4 }, { A: 9, B: 12 }, 16, 7, 11]);
    assert.equal(a.method, 'every_start_in_one_pass');
    assert.deepEqual([b.evolution, b.construction, b.checked], [{ A: 3, B: 7 }, { A: 7, B: 1 }, 10]);
    assert.deepEqual([inv.domain.rings, inv.domain.instances, inv.domain.constructions, inv.domain.impossibilities], [7, 203, 122, 81]);
    assert.deepEqual(inv.reusedChecks, ['two-step-mod-16', 'one-step-mod-10']);
    onePass(out.pass);
    assert.deepEqual([out.pass.requests, out.pass.cases, out.pass.elements], [3, 205, 16 + 10 + 1295]);
    assert.deepEqual([out.softspace.runs, out.softspace.requests, out.softspace.instructions], [0, 0, 0]);
  });

  it('the reference pass gives the same statements as the resident GPU pass', () => {
    const ref = aq(HIGHER, '--pass-backend', 'reference');
    assert.equal(ref.pass.backend, 'cpu-reference');
    assert.deepEqual(ref.statements, aq(HIGHER).statements);
  });

  it('a family whose A is not a unit: every one of the 4,096 ends is 7 modulo 8, so no start reaches 0', () => {
    const out = aq(`
family even-step
  modulus 4096
  step 2*x + 1
  horizon 3
  target 5
`);
    const [r] = out.statements;
    assert.equal(r.outcome, 'certified_impossibility');
    inPass(r);
    assert.deepEqual([r.evolution, r.noStartFor], [{ A: 8, B: 7 }, 0]);
    assert.equal(out.pass.elements, 4096);
  });

  it('a modulus of 65,536 and a horizon of four thousand million steps: one composition, 65,536 elements', () => {
    const out = aq(`
family wide
  modulus 65536
  step 5*x + 3
  horizon 4000000000
  target 12345
`);
    const [r] = out.statements;
    assert.equal(r.outcome, 'verified_construction');
    inPass(r);
    assert.equal(r.checked, 65536);
    // the start that the pass gives reaches the target under the composed evolution
    assert.equal((r.evolution.A * r.start + r.evolution.B) % 65536, 12345);
    assert.equal((r.construction.A * r.evolution.A) % 65536, 1);
  });

  it('with --no-pass, a modulus above 4,096 is outside the domain of the RV32 kernel: an unresolved search that names the pass', () => {
    const out = aq(`
family wide
  modulus 65536
  step 5*x + 3
  horizon 4000000000
  target 12345

evolution wide-evolution
  modulus 65536
  step x^2 + 1
  horizon 4000000000
  terminal 5
`, '--no-pass');
    for (const s of out.statements) {
      assert.equal(s.outcome, 'unresolved_search', s.name);
      assert.equal(s.softspace.verdict, 'outside_domain', s.name);
      assert.match(s.reason, /the pass decides/, s.name);
    }
    assert.equal(out.pass, undefined);
  });

  it('--pass is still accepted and changes nothing; --pass with --no-pass cannot be acted on', () => {
    assert.deepEqual(aq(HIGHER, '--pass').statements, aq(HIGHER).statements);
    const r = aqRaw(['-e', HIGHER, '--pass', '--no-pass']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--no-pass/);
  });

  it('the largest domain of an investigation, 64, is more elements than one pass holds: two passes, 89,439 cases', () => {
    const out = aq(HIGHER.replace('domain 8', 'domain 64'));
    const inv = out.statements[2];
    inPass(inv);
    assert.deepEqual([inv.domain.rings, inv.domain.instances], [63, 89_439]);
    assert.equal(inv.domain.constructions + inv.domain.impossibilities, 89_439);
    assert.equal(out.pass.passes, 2);
    assert.equal(out.pass.elements, 16 + 10 + 4_326_399);
    assert.deepEqual([out.pass.egress.verified, out.pass.egress.frames, out.pass.egress.intermediateEgressBytes], [true, 2, 0]);
  });

  it('the other statements of the command still go to the RV32 kernel: one softspace run and one pass', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
    const out = aq(`
ratio seven
  coefficients 1, 0, -7
${HIGHER}`);
    assert.equal(out.statements[0].softspace.requests, 1);
    assert.deepEqual([out.softspace.runs, out.softspace.requests], [1, 1]);
    assert.equal(out.softspace.rewindExact, true);
    onePass(out.pass);
    assert.equal(out.pass.requests, 3);
  });

  it('negative_control: the start moved by 1 is refused by the pass, and one altered bit of what the pass wrote out is refused', () => {
    const out = aq(HIGHER, '--negative-control');
    const [a] = out.statements;
    assert.match(a.negativeControl.altered, /start moved by 1/);
    assert.equal(a.negativeControl.verdict, 'refused');
    assert.equal(out.pass.passes, 1, 'the altered start is a case of the same pass');
    assert.equal(out.pass.cases, 206);
    assert.match(out.passEgressControl.altered, /one bit/);
    assert.equal(out.passEgressControl.verdict, 'refused');
    assert.match(out.passEgressControl.reason, /payload is altered/);
  });

  it('negative_control for the higher-order step: the count of constructions that the host claims, moved by 1, is refused by the pass; a claim is no element', () => {
    const out = aq(HIGHER, '--negative-control');
    const inv = out.statements[2];
    inPass(inv);
    assert.match(inv.negativeControl.altered, /count of constructions .* moved by 1/);
    assert.equal(inv.negativeControl.verdict, 'refused');
    assert.match(inv.negativeControl.reason, /122/);
    assert.equal(out.pass.elements, 16 + 16 + 10 + 1295, 'only the altered start of the family is one more case');
  });

  it('with --no-pass the same command is decided by the RV32 kernel, with the same statements', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
    const kernel = aq(HIGHER, '--no-pass');
    const pass = aq(HIGHER);
    assert.equal(kernel.pass, undefined);
    assert.ok(kernel.softspace.requests >= 3);
    const facts = (out: any) => out.statements.map((s: any) => [s.name, s.outcome, s.evolution, s.construction, s.checked, s.start, s.domain && [s.domain.rings, s.domain.instances, s.domain.constructions, s.domain.impossibilities]]);
    assert.deepEqual(facts(pass), facts(kernel));
  });

  it('the text output names the pass, its backend and its egress', () => {
    const r = aqRaw(['-e', HIGHER]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /softspace\s+accepted/);
    assert.match(r.stdout, /softspace pass\s+1 pass on (metal-resident-gpu|cpu-reference)/);
    assert.match(r.stdout, /3 requests, 205 cases, 1321 elements/);
    assert.match(r.stdout, /pass egress\s+verified: 1 HWM1 frame \(88 B\)/);
  });
});

describe('aq intention: an evolution is a case of the pass, composed as a table', () => {
  it('U(x) = 2x + 1 mod 16: the even starts are at 7 after three steps, none after four, and all are at 15 after four; 48 elements and no RV32 run', () => {
    const out = aq(DOUBLING(3, 7) + DOUBLING(4, 7).replace('doubling', 'four-to-7') + DOUBLING(4, 15).replace('doubling', 'four-to-15'));
    assert.deepEqual(out.statements.map((s: any) => [s.outcome, s.omega]), [
      ['verified_construction', [0, 2, 4, 6, 8, 10, 12, 14]],
      ['certified_impossibility', []],
      ['verified_construction', Array.from({ length: 16 }, (_, x) => x)],
    ]);
    for (const s of out.statements) inPass(s);
    assert.match(out.statements[0].softspace.reason, /composed as a table in 2 squarings.*8 of them end in the terminal set/);
    onePass(out.pass);
    assert.deepEqual([out.pass.requests, out.pass.cases, out.pass.elements], [3, 3, 48]);
    assert.deepEqual([out.softspace.runs, out.softspace.requests, out.softspace.instructions], [0, 0, 0]);
  });

  it('stepping oracle: Ω of 24 evolutions of degree up to 4, and the start of 24 families, agree with stepping one step at a time', () => {
    let seed = 24;
    const rnd = (below: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % below; };
    const evolutions = Array.from({ length: 24 }, (_, i) => {
      const m = 2 + rnd(120);
      return { name: `e${i}`, m, step: Array.from({ length: 1 + rnd(5) }, () => rnd(m)), tau: rnd(50), initial: [...new Set(Array.from({ length: 1 + rnd(m) }, () => rnd(m)))], terminal: [...new Set(Array.from({ length: 1 + rnd(m) }, () => rnd(m)))] };
    });
    const families = Array.from({ length: 24 }, (_, i) => {
      const m = 2 + rnd(120);
      return { name: `f${i}`, m, step: [rnd(m), rnd(m)], tau: rnd(50), target: rnd(m) };
    });
    const spec = [
      ...evolutions.map((e) => `evolution ${e.name}\n  modulus ${e.m}\n  step ${polynomial(e.step)}\n  horizon ${e.tau}\n  initial ${e.initial.join(', ')}\n  terminal ${e.terminal.join(', ')}\n`),
      ...families.map((f) => `family ${f.name}\n  modulus ${f.m}\n  step ${polynomial(f.step)}\n  horizon ${f.tau}\n  target ${f.target}\n`),
    ].join('\n');
    const out = aq(spec);
    onePass(out.pass);
    assert.equal(out.softspace.runs, 0);
    for (const [i, e] of evolutions.entries()) {
      const omega = e.initial.filter((x) => e.terminal.includes(stepped(e.step, e.m, e.tau, x))).sort((a, b) => a - b);
      assert.deepEqual(out.statements[i].omega, omega, `${e.name}: ${JSON.stringify(e)}`);
      assert.equal(out.statements[i].softspace.verdict, 'accepted', e.name);
    }
    let constructions = 0;
    for (const [i, f] of families.entries()) {
      const s = out.statements[24 + i];
      const ends = Array.from({ length: f.m }, (_, x) => stepped(f.step, f.m, f.tau, x));
      if (s.outcome === 'verified_construction') {
        constructions++;
        assert.equal(ends[s.start], f.target, `${f.name}: the start reaches the target`);
      } else {
        assert.equal(s.outcome, 'certified_impossibility', f.name);
        assert.equal(ends.includes(s.noStartFor), false, `${f.name}: no start reaches ${s.noStartFor}`);
      }
    }
    assert.ok(constructions > 3 && constructions < 21, `${constructions} constructions of 24`);
  });

  it('a modulus of 65,536 and three thousand million steps: the evolution gives the start that the family gives, in one pass', () => {
    const out = aq(`
evolution three-billion-steps
  modulus 65536
  step 3*x + 1
  horizon 3000000001
  terminal 7

family same-as-a-family
  modulus 65536
  step 3*x + 1
  horizon 3000000001
  target 7

evolution squares
  modulus 65536
  step x^2 + 1
  horizon 3000000000
  terminal 5, 26, 677
`);
    const [evolution, family, squares] = out.statements;
    assert.deepEqual(evolution.omega, [family.start]);
    assert.equal(family.start, 1026);
    for (const s of out.statements) inPass(s);
    assert.match(squares.softspace.reason, /32 squarings/);
    assert.equal(squares.outcome, 'certified_impossibility');   // the ends of x² + 1 after that many steps are on its cycles; 5, 26 and 677 are on a tail
    onePass(out.pass);
    assert.equal(out.pass.elements, 3 * 65_536);
    // 250 ms is the budget of the resident GPU pass. On a host without one the pass is the reference in
    // JavaScript on that host's CPU (254.5 ms on a GitHub ubuntu runner, ci run 49251333460), so there the
    // bound is the one the claim needs: one pass of 32 squarings, far from three thousand million steps
    // taken state by state.
    const budgetMs = BACKEND === 'metal-resident-gpu' ? 250 : 5_000;
    assert.ok(out.pass.passMs < budgetMs, `${out.pass.passMs} ms in the pass on ${BACKEND} (budget ${budgetMs} ms)`);
  });

  it('negative_control: the claim of the host about one start, reversed, is refused by the pass; it is no element', () => {
    const out = aq(DOUBLING(3, 7), '--negative-control');
    const [s] = out.statements;
    inPass(s);
    assert.match(s.negativeControl.altered, /claim .* start 0 .* reversed/);
    assert.equal(s.negativeControl.verdict, 'refused');
    assert.deepEqual([out.pass.cases, out.pass.elements], [1, 16]);
    assert.equal(out.passEgressControl.verdict, 'refused');
  });

  it('with --no-pass an evolution is run state by state in the RV32 kernel, with the same Ω', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
    const spec = DOUBLING(3, 7) + DOUBLING(4, 7).replace('doubling', 'four-to-7');
    const kernel = aq(spec, '--no-pass');
    assert.equal(kernel.pass, undefined);
    assert.equal(kernel.softspace.requests, 2);
    assert.deepEqual(kernel.statements.map((s: any) => [s.name, s.outcome, s.omega]), aq(spec).statements.map((s: any) => [s.name, s.outcome, s.omega]));
  });

  it('the text output shows a long Ω by its first states and its size', () => {
    const r = aqRaw(['-e', `
evolution all-of-them
  modulus 4096
  step x + 1
  horizon 5
  terminal any
`]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /omega\s+\[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15, … 4096 in all\]/);
    assert.ok(r.stdout.length < 4000, `${r.stdout.length} characters`);
  });
});

describe('aq intention: a statement is decided the same alone and with others', () => {
  const STATEMENTS = [
    'intention zero-to-sqrt6\n  initial 0\n  terminal sqrt6\n  budget 3\n  search 50000\n',
    'intention no-sqrt3\n  initial 0\n  terminal sqrt3\n  instructions sqrt2, 3/2\n  budget 1000\n',
    'control two-controls\n  A [1]\n  B [1]\n  initial [0]\n  terminal [sqrt6 + phi/2 - 1/3]\n  horizon 2\n',
    'relation golden\n  frequencies 1, 1/phi, 1/phi^2\n  target 0\n',
    'ratio golden-ratio\n  coefficients 1, -1, -1\n',
    'ratio seven\n  coefficients 1, 0, -7\n',
    'intention beyond-a-word\n  initial 0\n  terminal 5000000000\n  budget 4\n',
    'evolution doubling\n  modulus 16\n  step 2*x + 1\n  horizon 3\n  terminal 7\n',
    'family two-step-mod-16\n  modulus 16\n  step 3*x + 1\n  horizon 2\n  target 7\n',
    'family never-odd\n  modulus 4096\n  step 2*x + 1\n  horizon 3\n  target 5\n',
  ];
  const facts = (s: any) => { const { line: _line, ...rest } = s; return rest; };

  for (const flags of [[], ['--no-pass']]) {
    it(`ten statements in one command${flags.length ? ' (--no-pass)' : ''}: each answer is the answer of the statement alone, so no request leaves a trace for the next`, { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
      const together = aq(STATEMENTS.join('\n'), '--negative-control', ...flags);
      assert.equal(together.softspace.runs, 1);
      assert.equal(together.softspace.rewindExact, true);
      for (const [i, text] of STATEMENTS.entries()) {
        const alone = aq(text, '--negative-control', ...flags);
        assert.deepEqual(facts(alone.statements[0]), facts(together.statements[i]), together.statements[i].name);
      }
      // and in the opposite order
      const reversed = aq([...STATEMENTS].reverse().join('\n'), '--negative-control', ...flags);
      assert.deepEqual(reversed.statements.map(facts).reverse(), together.statements.map(facts));
    });
  }
});

describe('aq intention: a machine without the resident GPU pass', () => {
  const OFF = { AQ_AFFINE_PASS_METAL: '0' };

  it('the reference pass decides, and the command says why the pass is not on the GPU', () => {
    const r = aqRaw(['-e', HIGHER, '--json'], OFF);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.pass.backend, 'cpu-reference');
    assert.match(out.pass.fallbackReason, /turned off \(AQ_AFFINE_PASS_METAL=0\)/);
    assert.deepEqual(out.statements, aq(HIGHER, '--pass-backend', 'reference').statements);
    const text = aqRaw(['-e', HIGHER], OFF);
    assert.match(text.stdout, /softspace pass\s+1 pass on cpu-reference: .*; not on the GPU: the resident GPU pass is turned off/);
  });

  it('--pass-backend metal cannot be acted on: status 2 with the reason, and no statement is answered', () => {
    const r = aqRaw(['-e', HIGHER, '--json', '--pass-backend', 'metal'], OFF);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /--pass-backend metal: the resident GPU pass is turned off \(AQ_AFFINE_PASS_METAL=0\)/);
  });
});

describe('aq intention --serve: the command stays resident and answers one specification a line', () => {
  const lines = (...requests: unknown[]) => requests.map((q) => JSON.stringify(q)).join('\n') + '\n';

  it('three specifications in one process: each line is answered in order, and every pass after the first is warm', () => {
    const r = aqRaw(['--serve'], {}, lines(
      { id: 'a', specification: DOUBLING(3, 7) },
      { id: 'b', specification: HIGHER, negativeControl: true },
      { id: 'c', specification: DOUBLING(4, 15) },
    ));
    assert.equal(r.status, 0, r.stderr);
    const answers = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(answers.map((a) => [a.id, a.status]), [['a', 0], ['b', 0], ['c', 0]]);
    assert.deepEqual(answers[0].statements[0].omega, [0, 2, 4, 6, 8, 10, 12, 14]);
    assert.equal(answers[1].statements[0].negativeControl.verdict, 'refused');
    assert.equal(answers[1].passEgressControl.verdict, 'refused');
    assert.equal(answers[2].statements[0].omega.length, 16);
    for (const a of answers) {
      assert.equal(a.pass.backend, BACKEND);
      assert.equal(a.pass.egress.verified, true);
      assert.ok(a.ms >= 0);
    }
    // the first pass is warm too when a host was already resident from an earlier command (AQ_RESIDENT_HOST)
    if (BACKEND === 'metal-resident-gpu') assert.deepEqual(answers.slice(1).map((a) => a.pass.warm), [true, true]);
  });

  it('a line that cannot be read is answered with status 2 and its reason, and the next line is still answered', () => {
    const r = aqRaw(['--serve'], {}, lines({ id: 1, specification: 'evolution broken\n  modulus 1\n  step x\n  horizon 1\n  terminal 0\n' }) + 'not json\n' + lines({ id: 3, specification: DOUBLING(3, 7) }));
    assert.equal(r.status, 0, r.stderr);
    const answers = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(answers.map((a) => [a.id ?? null, a.status]), [[1, 2], [null, 2], [3, 0]]);
    assert.match(answers[0].error, /modulus/);
    assert.match(answers[1].error, /JSON/);
  });
});

const GOLDEN = 'intention golden-offset\n  initial 0\n  terminal sqrt6 + phi/2 - 1/3\n  budget 32\n  search 500000\n';
/** The fields of an intention that the search gives; they do not depend on where the search ran. */
const found = (s: any) => ({ outcome: s.outcome, start: s.start, word: s.word, cost: s.cost, minimal: s.minimal, method: s.method, shapesExamined: s.shapesExamined, certificate: s.certificate, reason: s.outcome === 'unresolved_search' ? s.reason : undefined });

describe('aq intention: the search for the shortest word is a case of the pass, one element for each word shape', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('Ars §64, 0 to √6 + φ/2 − 1/3: the 108,402 shapes before the word of cost 7 are elements of the pass, and the RV32 kernel runs the word in its one run', () => {
    const out = aq(GOLDEN);
    const [s] = out.statements;
    assert.deepEqual([s.outcome, s.cost, s.minimal, s.method, s.shapesExamined], ['verified_construction', 7, true, 'search', 108403]);
    assert.equal(s.evidence, 'softspace');
    assert.deepEqual([s.softspace.verdict, s.softspace.requests], ['accepted', 1]);
    assert.deepEqual([s.search.evidence, s.search.verdict], ['softspace', 'accepted']);
    assert.match(s.search.reason, /none of the 108402 before this word has one/);
    assert.equal(s.search.elements >= 108403, true);
    assert.equal(out.softspace.runs, 1);
    assert.equal(out.pass.backend, BACKEND);
    assert.equal(out.pass.elements, s.search.elements);
    assert.equal(out.pass.egress.verified, true);
    assert.equal(out.pass.egress.frames, out.pass.passes);
    // the host search gives the same word
    const host = aq(GOLDEN, '--no-pass').statements[0];
    assert.deepEqual(found(s), found(host));
    assert.equal(host.search, undefined);
  });

  it('no word within a budget of 5: every one of the shapes is an element, and the certificate needs no host search and no --kernel-shapes', () => {
    const spec = 'intention too-short\n  initial 0\n  terminal sqrt6 + phi/2 - 1/3\n  budget 5\n';
    const out = aq(spec);
    const [s] = out.statements;
    assert.equal(s.outcome, 'certified_impossibility');
    assert.equal(s.certificate.kind, 'exhaustive_search');
    assert.equal(s.certificate.shapesExamined > 2000, true);
    inPass(s);
    assert.equal(s.softspace.pass.elements, s.certificate.shapesExamined);
    assert.equal(out.softspace.runs, 0);
    onePass(out.pass);
    // the host search gives the same certificate, and with more than 2,000 shapes the RV32 kernel is not asked
    const host = aq(spec, '--no-pass').statements[0];
    assert.deepEqual(found(s), found(host));
    assert.equal(host.evidence, 'host');
  });

  it('the RV32 kernel (mode 9) and the pass give the same certificates and the same words, for budgets the kernel holds', () => {
    const specs = [
      'intention a\n  initial 0\n  terminal sqrt6 + phi/2 - 1/3\n  budget 3\n',
      'intention b\n  initial 1\n  terminal 3/2 + sqrt2\n  budget 2\n',
      'intention c\n  initial sqrt2\n  terminal 3*sqrt2 + 1\n  instructions sqrt2, 3/2, phi\n  budget 4\n',
      'intention d\n  initial where a = 1, ab = 0\n  terminal where 1 = 5/2, c = 3\n  instructions phi, sqrt2\n  budget 4\n',
      'intention e\n  initial one of 1, sqrt2\n  terminal one of sqrt3 + 1/7, 2*phi + sqrt3\n  budget 3\n',
      'intention f\n  initial phi\n  terminal where c = 2\n  instructions phi\n  budget 5\n',
      'intention g\n  initial 1\n  terminal phi^5 + 1/3\n  instructions phi\n  budget 6\n',
    ];
    const pass = aq(specs.join('\n'));
    const kernel = aq(specs.join('\n'), '--no-pass');
    assert.deepEqual(pass.statements.map(found), kernel.statements.map(found));
    for (const [i, s] of pass.statements.entries()) {
      assert.equal(s.evidence, 'softspace', s.name);
      assert.equal(kernel.statements[i].evidence, 'softspace', s.name);
    }
    assert.equal(pass.statements.some((s: any) => s.outcome === 'certified_impossibility' && s.certificate.kind === 'exhaustive_search'), true);
    assert.equal(pass.statements.some((s: any) => s.outcome === 'verified_construction' && s.method === 'search'), true);
    assert.equal(pass.softspace.runs, 1);
    onePass(pass.pass);
  });

  it('the search limit: with a construction the answer is that construction and it is not called minimal; without one it is an unresolved search; both as the host search says', () => {
    for (const spec of [GOLDEN.replace('500000', '100'), 'intention far\n  initial 0\n  terminal sqrt6 + phi/2 - 1/3\n  budget 6\n  search 100\n', GOLDEN.replace('500000', '0')]) {
      const s = aq(spec).statements[0];
      const host = aq(spec, '--no-pass').statements[0];
      assert.deepEqual(found(s), found(host));
      if (s.outcome === 'verified_construction') assert.deepEqual([s.minimal, s.method], [false, 'construction']);
      else assert.match(s.reason, /the search limit of 100 word shapes was reached at length 3 of 6/);
    }
  });

  it('the construction of §65 is the shortest word: the search finds nothing shorter, and says that every shorter shape was an element', () => {
    const s = aq('intention one-step\n  initial 0\n  terminal 5/7\n  budget 32\n').statements[0];
    assert.deepEqual([s.outcome, s.cost, s.minimal, s.method, s.shapesExamined], ['verified_construction', 1, true, 'construction', 1]);
    assert.deepEqual([s.search.evidence, s.search.verdict, s.search.elements], ['softspace', 'accepted', 1]);
  });

  it('negative_control: the claim of the host about one word shape, reversed, is refused by the pass; a claim is no element', () => {
    const plain = aq(GOLDEN.replace('500000', '70000'));
    const out = aq(GOLDEN.replace('500000', '70000'), '--negative-control');
    const [s] = out.statements;
    assert.equal(s.searchControl.verdict, 'refused');
    assert.match(s.searchControl.altered, /the host's claim about the shape at place 0 of length 0, reversed/);
    assert.equal(s.negativeControl.verdict, 'refused');
    assert.equal(out.pass.elements, plain.pass.elements);
    assert.equal(out.passEgressControl.verdict, 'refused');
    // and for a certificate by exhaustion
    const none = aq('intention too-short\n  initial 0\n  terminal sqrt6 + phi/2 - 1/3\n  budget 4\n', '--negative-control').statements[0];
    assert.equal(none.outcome, 'certified_impossibility');
    assert.equal(none.negativeControl.verdict, 'refused');
    assert.match(none.negativeControl.altered, /reversed/);
  });

  it('outside the domain of the pass (more than 16 pairs of pieces): the host searches, and the answer says so', () => {
    const spec = 'intention many\n  initial one of 1, 2, 3, 4, 5\n  terminal one of sqrt2, 2*sqrt2, 3*sqrt2, 4*sqrt2\n  budget 3\n';
    const s = aq(spec).statements[0];
    assert.equal(s.search.evidence, 'host');
    assert.match(s.search.reason, /20 pairs of pieces/);
    assert.deepEqual(found(s), found(aq(spec, '--no-pass').statements[0]));
  });

  it('the reference pass gives the same search as the resident GPU pass', () => {
    const spec = GOLDEN.replace('500000', '70000') + '\nintention too-short\n  initial 0\n  terminal sqrt6 + phi/2 - 1/3\n  budget 4\n';
    const a = aq(spec, '--pass-backend', 'reference');
    const b = aq(spec);
    assert.equal(a.pass.backend, 'cpu-reference');
    assert.deepEqual(a.statements, b.statements);
  });

  it('the text output has a line for the word search and its elements', () => {
    const r = aqRaw(['-e', 'intention short\n  initial 1\n  terminal 3/2 + sqrt2\n  budget 8\n', '--negative-control']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /word search\s+softspace accepted: each word shape is one element of the pass/);
    assert.match(r.stdout, /search_control\s+the host's claim about the shape at place 0 of length 0, reversed: refused/);
  });
});

describe('aq intention: the host program of the pass starts before the modules of the command load', () => {
  it('the command line says whether a pass will be asked: a statement for the pass, no --no-pass, no --check, not the reference backend', async () => {
    const { intentionUsesPass } = await import('../src/intentionWarm.js');
    assert.equal(intentionUsesPass(['-e', 'intention a\n  initial 0\n  terminal 1\n  budget 2\n']), true);
    assert.equal(intentionUsesPass(['--json', '-e', DOUBLING(3, 7), '--negative-control']), true);
    assert.equal(intentionUsesPass(['--serve']), true);
    assert.equal(intentionUsesPass(['-e', 'ratio seven\n  coefficients 1, 0, -7\n']), false);
    assert.equal(intentionUsesPass(['-e', DOUBLING(3, 7), '--no-pass']), false);
    assert.equal(intentionUsesPass(['--check', '-e', DOUBLING(3, 7)]), false);
    assert.equal(intentionUsesPass(['-e', DOUBLING(3, 7), '--pass-backend', 'reference']), false);
    assert.equal(intentionUsesPass(['--help']), false);
    assert.equal(intentionUsesPass(['/no/such/file.intention']), false);
    assert.equal(intentionUsesPass([]), false);
  });

  it('a specification file is read for the same question, and the option values are not taken for the file', async () => {
    const { intentionUsesPass } = await import('../src/intentionWarm.js');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(resolve(tmpdir(), 'aq-intention-warm-'));
    writeFileSync(resolve(dir, 'pass.intention'), `# a comment\n${DOUBLING(3, 7)}`);
    writeFileSync(resolve(dir, 'kernel.intention'), 'ratio seven\n  coefficients 1, 0, -7\n');
    assert.equal(intentionUsesPass([resolve(dir, 'pass.intention')]), true);
    assert.equal(intentionUsesPass(['--law', 'word', resolve(dir, 'pass.intention'), '--json']), true);
    assert.equal(intentionUsesPass([resolve(dir, 'kernel.intention')]), false);
  });

  it('started early or not, the command gives the same answer; the early start is the one host program of the command', { skip: BACKEND === 'metal-resident-gpu' ? false : 'no resident GPU pass on this machine' }, async () => {
    const { warmForIntention } = await import('../src/intentionWarm.js');
    const { passHostStarts, runAffinePass } = await import('../src/affinePass.js');
    const before = passHostStarts();
    assert.equal(warmForIntention(['-e', DOUBLING(3, 7)]), true);
    assert.equal(warmForIntention(['-e', 'ratio seven\n  coefficients 1, 0, -7\n']), false);
    const r = await runAffinePass([{ detail: true, cases: [{ modulus: 16, a: 3, b: 1, horizon: 2, target: 7 }] }], { backend: 'metal' });
    assert.equal(r.egress.verified, true);
    assert.equal(passHostStarts() - before <= 1, true);
    const out = aq(DOUBLING(3, 7));
    assert.deepEqual(out.statements[0].omega, [0, 2, 4, 6, 8, 10, 12, 14]);
  });
});
