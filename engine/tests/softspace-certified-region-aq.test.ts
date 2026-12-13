// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, aq, softspaceRun } from './aq.js';

// Part 5 of the roadmap: certified optimization connected to programs. The papers' two-addition
// loop (f += s; s += f, mod 2^32) is found in the linked binary, its linear model is extracted by
// executing the body symbolically, the repaired kernel checks the machine certificate, and under the
// contract `final` the native substrate replaces the iterations by r_{n-1}(U), forwards and
// backwards. Evidence from runs through `aq`: the result, the instruction count, the retained
// history, the exact rewind and the ledger's regions. The kernel's refusals of forged certificates
// and evaluators are checked in process (the kernel is not reachable from a command with a forgery).

const clang = findToolchain().clang;
const FAN = join(ENGINE, 'tests/fixtures/region/fan.c');
type Regions = { contract: string; installed: { head: string; vars: string[]; U: number[][]; jumps: number; iterationsReplaced: number; products: number }[]; refused: { head: string; reason: string }[] };

describe('certified loop regions, run through aq', { skip: !clang && 'no riscv32 clang' }, () => {
  it('the two-addition loop at n = 100,000: under the contract final, the same result in steps that grow with log n, constant history, an exact rewind', () => {
    const base = softspaceRun([FAN], { entry: 'fan', args: ['100000'], contract: 'history' });
    const fin = softspaceRun([FAN], { entry: 'fan', args: ['100000'], contract: 'final' });
    assert.deepEqual(fin.end, base.end, 'the loop\'s result in machine arithmetic');
    assert.equal(base.ledger.instructions, 400005);
    assert.ok(fin.ledger.instructions < 20, `${fin.ledger.instructions} steps`);
    assert.ok(fin.ledger.rewind.exact, 'the certified form rewinds exactly by r(U^{-1})');
    const g = fin.ledger.regions as Regions;
    assert.equal(g.contract, 'final');
    const r = g.installed.find((i) => i.jumps > 0)!;
    assert.deepEqual(r.U, [[1, 1], [1, 2]], 'the linear model extracted from the binary');
    assert.equal(r.iterationsReplaced, 99999);
    // log n: the products at n = 10^5 and n = 10^9 differ by the extra bits only
    const big = softspaceRun([FAN], { entry: 'fan', args: ['1000000000'], contract: 'final' });
    const rb = (big.ledger.regions as Regions).installed.find((i) => i.jumps > 0)!;
    assert.ok(rb.products < 2 * r.products, `${rb.products} products at 10^9 against ${r.products} at 10^5`);
    assert.equal(big.ledger.instructions, fin.ledger.instructions);
    assert.equal(big.ledger.peakHistoryBits, fin.ledger.peakHistoryBits, 'the history kept does not grow with n');
    assert.ok(big.ledger.rewind.exact);
  });

  it('the contract history (every intermediate state observable) keeps the loop as written', () => {
    const h = softspaceRun([FAN], { entry: 'fan', args: ['1000'], contract: 'history' });
    assert.equal(h.ledger.instructions, 4005);
    assert.ok((h.ledger.regions as Regions | undefined) === undefined || (h.ledger.regions as Regions).installed.length === 0);
  });

  it('a loop with an observable intermediate store keeps the baseline, with the reason in the ledger', () => {
    const s = softspaceRun([FAN], { entry: 'fan_stored', args: ['1000'], contract: 'final' });
    const base = softspaceRun([FAN], { entry: 'fan_stored', args: ['1000'], contract: 'history' });
    assert.deepEqual(s.end, base.end);
    assert.equal(s.ledger.instructions, base.ledger.instructions);
    const g = s.ledger.regions as Regions;
    assert.ok(g.refused.some((f) => /store at 0x[0-9a-f]+ is an observable effect/.test(f.reason)), JSON.stringify(g.refused));
  });

  it('the CLI reports the region and its replacement', () => {
    const r = aq(['softspace', 'run', '--isa', 'rv32', '--contract', 'final', '--entry', 'fan', FAN, '--', '100000']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /region\s+0x[0-9a-f]+ \(x10, x12; U = \[\[1,1\],\[1,2\]\]\), contract final: 99999 iterations replaced by \d+ products/);
    assert.match(r.stderr, /1 other loop keeps the baseline/);
  });
});

describe('the repaired kernel (in process)', () => {
  it('negative_control: a forged evaluator is never run; a forged certificate is refused; a singular U keeps the baseline only', async () => {
    const { Q } = await import('../src/kField.js');
    const { proposeCandidates } = await import('../src/certifiedRegion.js');
    const { RepairedCertifiedLibrary, kernelInstall, proposeMachine } = await import('../src/certifiedRegionKernel.js');
    const q = (n: number) => Q.of(n);
    const fib = { name: 'fib', U: [[q(1), q(1)], [q(1), q(0)]], x0: [q(1), q(0)], c: [q(0), q(1)] };
    const lib = new RepairedCertifiedLibrary();
    const forged = proposeCandidates(fib).map((c) => ({ ...c, evaluate: () => q(42) }));
    const e = lib.admit(fib, [...forged, ...proposeMachine(fib, 32)]);
    for (const f of e.installed.filter((i) => !i.kind.startsWith('machine'))) assert.equal(String(f.observe(90n)), '2880067194370816120', `${f.kind}: the certificate's evaluator, not the proposal's`);
    assert.equal(lib.choose('fib', 100000n).kind, 'quotient', 'the exact contract admits rational forms only');
    assert.equal(lib.choose('fib', 100000n, { kind: 'machine', width: 32 }).kind, 'machine');
    const m = e.installed.find((i) => i.kind === 'machine')!;
    assert.deepEqual(m.back(m.state(1000n), 1000n)?.map(String), ['1', '0'], 'the machine form reverses');
    assert.equal(kernelInstall(fib, { kind: 'machine', width: 32, chi: [1n, 1n, 1n] }).verdict.accepted, false, 'a forged χ is refused');
    const sing = { name: 'sing', U: [[q(1), q(1)], [q(1), q(1)]], x0: [q(1), q(0)], c: [q(1), q(0)] };
    assert.deepEqual(lib.admit(sing).installed.map((i) => i.kind), ['baseline']);
    const even = { name: 'even', U: [[q(2), q(1)], [q(0), q(1)]], x0: [q(1), q(0)], c: [q(1), q(0)] };
    assert.match(kernelInstall(even, proposeMachine(even, 32)[0]).verdict.reason, /det U is even/);
  });
});
