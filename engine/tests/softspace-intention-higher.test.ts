// Authored by: @greebledmind
/**
 * Ars §71, the higher-order step: "A higher-order cavity can investigate multiple such compilers,
 * discover their shared structure and derive more general certified domains of applicability."
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { K, Q } from '../src/kField.js';
import {
  ConstructionRegistry,
  FIELD_K,
  PHI,
  affineForm,
  certifyAffineDomain,
  checkAffineInstance,
  composeAffine,
  integersMod,
  inverseConstruction,
  investigateCompilers,
  type Instruction,
  type ObservedCompiler,
} from '../src/intention.js';
import { findToolchain } from '../src/softspaceRun.js';
import { familyInSoftspace } from '../src/intentionKernel.js';

const mod = (x: number, m: number) => ((x % m) + m) % m;
const Z16 = integersMod(16);
const Z10 = integersMod(10);
/** §61: U(x) = 3x + 1 mod 16 twice, and its certified construction x₀(y) = 9(y − 4). */
const twoStep16: ObservedCompiler<number> = { name: 'two-step-mod-16', ring: Z16, evolution: (x) => mod(3 * mod(3 * x + 1, 16) + 1, 16), construction: (y) => mod(9 * (y - 4), 16) };
const oneStep10: ObservedCompiler<number> = { name: 'one-step-mod-10', ring: Z10, evolution: (x) => mod(3 * x + 7, 10), construction: (y) => mod(7 * (y - 7), 10) };

describe('Ars §71: a higher-order cavity investigates several compilers', () => {
  it('it finds the structure the compilers share: each evolution is F(x) = Ax + B and each construction is A⁻¹(y − B)', () => {
    const r = investigateCompilers([twoStep16, oneStep10]);
    assert.ok(r.outcome === 'verified_construction');
    assert.equal(r.shared, 'affine_inverse');
    assert.deepEqual(r.observed.map((o) => [o.name, o.evolution, o.construction, o.checked]), [
      ['two-step-mod-16', { A: 9, B: 4 }, { A: 9, B: 12 }, 16],
      ['one-step-mod-10', { A: 3, B: 7 }, { A: 7, B: 1 }, 10],
    ]);
  });

  it('the general compiler it derives works on a ring that no observed compiler used', () => {
    const r = investigateCompilers([twoStep16, oneStep10]);
    assert.ok(r.outcome === 'verified_construction');
    const Z35 = integersMod(35);
    const F = { A: 4, B: 9 };
    const inst = r.general.instantiate(Z35, F);
    assert.ok(inst.outcome === 'verified_construction');
    for (let y = 0; y < 35; y++) assert.equal(mod(4 * inst.construct(y) + 9, 35), y);
    assert.equal(checkAffineInstance(Z35, F, inst).accepted, true);
  });

  it('where A is not a unit the answer is a certified impossibility: a target with no start, as in §60', () => {
    const r = investigateCompilers([twoStep16, oneStep10]);
    assert.ok(r.outcome === 'verified_construction');
    const F = { A: 2, B: 0 };
    const inst = r.general.instantiate(Z16, F);
    assert.ok(inst.outcome === 'certified_impossibility' && inst.certificate.kind === 'no_preimage');
    const target = inst.certificate.target;
    assert.ok(Z16.elements!.every((x) => mod(2 * x, 16) !== target));
    assert.equal(checkAffineInstance(Z16, F, inst).accepted, true);
    // negative_control: the same certificate does not fit an evolution that reaches the target
    assert.equal(checkAffineInstance(Z16, { A: 3, B: 0 }, inst).accepted, false);
  });

  it('the wider domain is certified: every ring ℤ/m up to the bound and every affine evolution on it', () => {
    const d = certifyAffineDomain(12);
    assert.equal(d.accepted, true);
    assert.equal(d.rings, 11); // m = 2 … 12
    assert.equal(d.instances, 649); // Σ m² for m = 2 … 12
    assert.ok(d.constructions > 0 && d.impossibilities > 0 && d.constructions + d.impossibilities === d.instances);
    const r = investigateCompilers([twoStep16, oneStep10], { maxModulus: 12 });
    assert.ok(r.outcome === 'verified_construction');
    assert.deepEqual(r.certifiedDomain.exhaustive, d);
  });

  it('the same general compiler over 𝕂 is the §66 inverse construction for instruction words', () => {
    const r = investigateCompilers([twoStep16, oneStep10]);
    assert.ok(r.outcome === 'verified_construction');
    const word: Instruction[] = [{ op: 'scale', r: 'phi' }, { op: 'translate', q: Q.of(1, 2) }, { op: 'scale', r: 'sqrt2' }, { op: 'inverse_scale', r: '3/2' }, { op: 'translate', q: Q.of(-4, 5) }];
    const inst = r.general.instantiate(FIELD_K, affineForm(word));
    assert.ok(inst.outcome === 'verified_construction');
    for (const y of [K.zero(), PHI, K.basis(3).add(K.rational(Q.of(2, 7)))]) assert.ok(inst.construct(y).eq(inverseConstruction(word, y)));
    const constant = r.general.instantiate(FIELD_K, { A: K.zero(), B: PHI });
    assert.equal(constant.outcome, 'certified_impossibility');
  });

  it('negative_control: an evolution that is not affine has no place in this structure — an unresolved search, naming the compiler', () => {
    const square: ObservedCompiler<number> = { name: 'square-mod-16', ring: Z16, evolution: (x) => mod(x * x + 1, 16), construction: (y) => y };
    const r = investigateCompilers([twoStep16, square]);
    assert.ok(r.outcome === 'unresolved_search');
    assert.match(r.reason, /square-mod-16/);
  });

  it('negative_control: a construction that does not solve its family is not a compiler, and one compiler alone shows nothing shared', () => {
    const wrong: ObservedCompiler<number> = { ...twoStep16, name: 'wrong', construction: (y) => mod(9 * (y - 3), 16) };
    const r = investigateCompilers([wrong, oneStep10]);
    assert.ok(r.outcome === 'unresolved_search');
    assert.match(r.reason, /wrong/);
    assert.equal(investigateCompilers([twoStep16]).outcome, 'unresolved_search');
  });

  it('composeAffine gives U^τ: U(x) = 3x + 1 mod 16 twice is 9x + 4', () => {
    assert.deepEqual(composeAffine(Z16, { A: 3, B: 1 }, 2), { A: 9, B: 4 });
    assert.deepEqual(composeAffine(Z16, { A: 3, B: 1 }, 0), { A: 1, B: 0 });
  });

  it('the generalization enters the registry and is reused; outside its domain it is refused', () => {
    const reg = new ConstructionRegistry();
    const r = investigateCompilers([twoStep16, oneStep10]);
    assert.equal(reg.admitGeneralization(r).accepted, true);
    assert.equal(reg.construct('affine-inverse', { ring: Z16, evolution: { A: 9, B: 4 }, target: 7 }), 11);
    assert.throws(() => reg.construct('affine-inverse', { ring: Z16, evolution: { A: 2, B: 0 }, target: 7 }), /certified domain/);
    assert.equal(new ConstructionRegistry().admitGeneralization(investigateCompilers([twoStep16])).accepted, false);
  });
});

const haveClang = !!findToolchain().clang;

describe('Ars §71 in softspace: the general compiler as a program under the RV32 word law', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  it('for U(x) = 3x + 1 mod 16, twice: it derives x₀(y) = 9y + 12, checks all sixteen, and gives 11 for the target 7', async () => {
    const { finding: r, softspace } = await familyInSoftspace({ modulus: 16, step: [1, 3], horizon: 2 }, 7);
    assert.ok(r.outcome === 'verified_construction');
    assert.deepEqual([r.construction, r.checked, r.start], [{ A: 9, B: 12 }, 16, 11]);
    assert.equal(softspace.verdict, 'accepted');
    assert.equal(softspace.rewindExact, true);
    // softspace storage: ParticleMemory under the word law, or the Pass-H vault of the native substrate law
    assert.match(softspace.memory, /ParticleMemory|SsVault: \d+ Particle16 carriers at rest/);
    assert.deepEqual(softspace.egress, { verified: true, frames: 1, frameBytes: 88, payloadBytes: 10, intermediateEgressBytes: 0 });
  });

  it('it agrees with the host general compiler on a larger ring, and reports a target with no start when A is not a unit', async () => {
    const host = certifyAffineDomain(2).accepted;
    assert.equal(host, true);
    const { finding: r } = await familyInSoftspace({ modulus: 1000, step: [123, 7], horizon: 5 }, 42);
    assert.ok(r.outcome === 'verified_construction');
    assert.equal(r.checked, 1000);
    const F = composeAffine(integersMod(1000), { A: 7, B: 123 }, 5);
    assert.equal(mod(F.A * r.start! + F.B, 1000), 42);
    const { finding: none, softspace } = await familyInSoftspace({ modulus: 16, step: [0, 2], horizon: 3 }, 5);
    assert.ok(none.outcome === 'certified_impossibility');
    assert.ok(Z16.elements!.every((x) => mod(8 * x, 16) !== none.noStartFor));
    assert.equal(softspace.rewindExact, true);
  });
});
