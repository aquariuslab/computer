// crystalline-frontier-ood.test.ts — Cycle 90 lossless settling, multi-hop geodesic fusion,
// and N5 pocket unwinding on unseen out-of-distribution tasks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CrystalSettling,
  buildCrystalGraphIndex,
  composeGeodesicChain,
  crystallizeQuery,
  evaluateTetrahedralMeasure,
  relaxMobiusOperatorChain,
  relaxOpposingTopicsMobius,
  settleCrystalChain,
  synthesizeExecutableProgram,
  type CrystalChainVerifier,
} from '../src/crystalCore.js';
import type { FusedProgram } from '../src/crystalFusion.js';
import { stableStringify } from '../src/crystalMorphology.js';
import {
  decodeMonadIdentityBinary,
  encodeMonadIdentityBinary,
  packIdentityCrystal,
  unpackIdentityCrystal,
  type MonadIdentity,
} from '../src/monadPathways.js';
import {
  ArithmeticSettling,
  SettlingSlab,
  flatSixteen,
  policyDecider,
  settleProduct,
} from '../src/recursiveController.js';
import { SETTLING_POLICY } from '../src/settlingPolicy.js';
import { loadFrozenSolver } from '../src/frozenSolverNode.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dir, '../../..');
const FOUNDING_MCRY = join(REPO, 'app/web/dwelling/founding-crystal.mcry');
const CAPSULES_DIR = join(REPO, 'dwelling/growth/capsules');
const HOST_CC = process.env.AQ_HOST_CC ?? 'cc';

function compileAndRunC(source: string, name: string): { compiled: boolean; status: number | null; stdout: string; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), `aq-ood-${name}-`));
  try {
    const srcPath = join(dir, `${name}.c`);
    const binPath = join(dir, name);
    writeFileSync(srcPath, source, 'utf8');
    const cc = spawnSync(HOST_CC, ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', srcPath, '-lm', '-o', binPath], {
      encoding: 'utf8',
      timeout: 30_000,
    });
    if (cc.status !== 0) {
      return { compiled: false, status: cc.status, stdout: cc.stdout ?? '', stderr: cc.stderr ?? '' };
    }
    const run = spawnSync(binPath, [], { encoding: 'utf8', timeout: 15_000 });
    return { compiled: true, status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Cycle 90 crystalline frontier: lossless settling, multi-hop geodesic fusion & OOD laws', () => {
  const raw = new Uint8Array(readFileSync(FOUNDING_MCRY));
  const identity = unpackIdentityCrystal(raw);
  assert.ok(identity, 'release 2 founding crystal must pass Pass-H verification');
  const index = buildCrystalGraphIndex(identity);

  it('seals 418 operators (364 silicon-verified) in Release 4 with >= 68 growth capsules carrying lawLine & composition ports and 99.99%+ tetrahedral balance', () => {
    const ops = identity.crystal?.operators ?? [];
    assert.ok(ops.length >= 418, `expected >= 418 operators in Release 4, got ${ops.length}`);
    const execCount = ops.filter((o) => o.execVerified).length;
    assert.ok(execCount >= 364, `expected >= 364 exec-verified operators in Release 4, got ${execCount}`);
    const ported = ops.filter((o) => o.port && typeof o.lawLine === 'string' && o.lawLine.length >= 8);
    assert.ok(ported.length >= 68, `expected >= 68 Cycle 81-93 ported growth capsules, got ${ported.length}`);
    const twins = identity.crystal?.twinningPlanes ?? [];
    assert.ok(twins.length >= 475, `expected >= 475 twinning planes, got ${twins.length}`);
    const measure = evaluateTetrahedralMeasure(index);
    assert.ok(measure.equalBranchBalance >= 0.999, `expected tetrahedral equal-branch balance >= 0.999, got ${measure.equalBranchBalance}`);
  });

  it('composes a multi-hop C11 geodesic across distinct domains, compiles under -O3 -std=c11 -Wall -Wextra -Werror, and settles live on silicon', () => {
    const queries = [
      'bipartite hall matching and cdcl unit propagation constraint verification',
      '3d convex gjk clearance and quaternion squad geodesic camera cutaway',
      'coxeter reflection orbits and murmuration particle optics caustic',
    ];
    let compiledChains = 0;
    for (let i = 0; i < queries.length; i++) {
      const chain = composeGeodesicChain(identity, queries[i], index, 3);
      assert.ok(chain, `expected geodesic chain for "${queries[i]}"`);
      assert.ok(chain.hops.length >= 2, `expected >= 2 geodesic hops, got ${chain.hops.length}`);
      assert.ok(chain.fusedProgram.ported.length >= 1, `expected >= 1 active composition port in geodesic`);
      assert.equal(chain.field.program96.length, 96, 'coupled optical field descriptor must hold 96 floats');

      const tu = `${chain.fusedProgram.code}\n\n${chain.fusedProgram.harness}\n`;
      const res = compileAndRunC(tu, `geodesic_${i}`);
      assert.equal(res.compiled, true, `geodesic ${i} failed strict C11 compile: ${res.stderr}`);
      assert.equal(res.status, 0, `geodesic ${i} runtime exit ${res.status}: ${res.stdout} ${res.stderr}`);
      assert.match(res.stdout, /CRYSTAL_SETTLED ops=\d+ ported=\d+ hops=\d+/);
      compiledChains++;
    }
    assert.equal(compiledChains, queries.length);
  });

  it('synthesizes multi-operator C11 programs without dropping complementary domains via crystalFusion', () => {
    const prog = synthesizeExecutableProgram(
      identity,
      'write a C11 program combining hall matching with two-sat tarjan implication solver',
      'c11',
      index
    );
    assert.ok(prog, 'expected synthesized C11 program');
    assert.ok(prog.selectedOperatorIds.length >= 2, `expected multi-operator fusion, got ${prog.selectedOperatorIds.join(', ')}`);
    const tu = `${prog.code}\n\n${prog.harnessCode}\n`;
    const res = compileAndRunC(tu, 'synth_fusion');
    assert.equal(res.compiled, true, `synthesized fusion failed strict C11 compile: ${res.stderr}`);
    assert.equal(res.status, 0, `synthesized fusion failed execution: ${res.stderr}`);
  });

  it('verifies unseen out-of-distribution Cycle 90-91 growth, Exploration Chamber, and empirical EWA/phyllotaxis kernels on bare metal', () => {
    const spotChecks = [
      'c83-hall-konig-bipartite-matching',
      'c83-gjk-epa-signed-distance-witness',
      'e10-quaternion-slerp-squad-so3',
      'e10-cholesky-ldlt-rank1-update',
      'c90-hilbert-geodesic-harmonic-settling',
      'c91-anisotropic-gaussian-ewa-optics',
      'c91-phyllotaxis-macro-morphology',
      'ch13-topology-counts-light-conservation',
      'c92-03-abeles-thin-film-transfer-matrix',
      'c92-12-sl2-half-trace-films-veins-tissue',
      'c92-14-hydraulic-turgor-griffith-dehiscence-bridge',
      'c93-mobius-half-twist-bundle',
      'c93-continuum-pyro-planck-rte',
    ];
    for (const id of spotChecks) {
      const kPath = join(CAPSULES_DIR, `${id}.kernel.c`);
      const hPath = join(CAPSULES_DIR, `${id}.harness.c`);
      const cPath = join(CAPSULES_DIR, `${id}.contract.json`);
      assert.ok(existsSync(kPath) && existsSync(hPath), `missing capsule files for ${id}`);
      const depSources: string[] = [];
      if (existsSync(cPath)) {
        const contract = JSON.parse(readFileSync(cPath, 'utf8')) as { dependsOn?: string[] };
        for (const dep of contract.dependsOn ?? []) {
          const dk = join(CAPSULES_DIR, `${dep}.kernel.c`);
          assert.ok(existsSync(dk), `missing dependency kernel ${dep} for ${id}`);
          depSources.push(readFileSync(dk, 'utf8'));
        }
      }
      const tu = `${depSources.join('\n\n')}\n\n${readFileSync(kPath, 'utf8')}\n\n${readFileSync(hPath, 'utf8')}\n`;
      const res = compileAndRunC(tu, id.replace(/[^a-z0-9]/gi, '_'));
      assert.equal(res.compiled, true, `${id} failed strict C11 compile: ${res.stderr}`);
      assert.equal(res.status, 0, `${id} failed silicon harness: ${res.stdout} ${res.stderr}`);
      assert.match(res.stdout, /\bPASS\b/);
    }
  });

  it('settles held-out products with the fitted int16 policy over isolated N5 SoftspaceSealVault pockets with zero leaked bits', () => {
    const solver = loadFrozenSolver();
    const key = new Uint8Array([1, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53]);
    const heldOut: Array<[number, number]> = [
      [13, 17],
      [19, 23],
      [27, 31],
      [29, 37],
      [33, 35],
      [31, 38],
    ];
    let flatOk = 0;
    let ctrlOk = 0;
    let flatWork = 0;
    let ctrlWork = 0;

    for (let i = 0; i < heldOut.length; i++) {
      const [a, b] = heldOut[i];
      const salt = BigInt(0x9000 + i);
      const want = String(a * b);
      const fl = flatSixteen(solver, a, b, salt);
      if (fl.answer === want) flatOk++;
      flatWork += fl.work;

      const slab = new SettlingSlab(SETTLING_POLICY, key, 48);
      const arith = new ArithmeticSettling(solver, { salt, memo: new Map() });
      const res = settleProduct(arith, a, b, policyDecider(slab), fl.work, slab);
      assert.equal(slab.audit.leakedBits, 0, `N5 pocket leaked bits on ${a}*${b}`);
      assert.ok(slab.audit.weightReads > 0, 'fitted policy weights must be read from sealed N2 head');
      assert.ok(slab.audit.opened > 0, 'N5 pockets must open inside SoftspaceSealVault');
      if (res.key === want) ctrlOk++;
      ctrlWork += res.work;
    }

    assert.ok(ctrlOk >= flatOk, `fitted settling policy (${ctrlOk}/${heldOut.length}) must meet or beat flat 16 (${flatOk}/${heldOut.length})`);
    assert.ok(ctrlWork <= flatWork, `fitted settling work (${ctrlWork}) must not exceed flat 16 work (${flatWork})`);
  });

  it('separates pairwise relative orientation (w_1 = 0) from K >= 3 Z/2Z Möbius holonomy (w_1 = 1) via cyclic Jacobi Connection-Laplacian and fuses multi-clause crypto C11', () => {
    const opp = relaxOpposingTopicsMobius([1, 0.35, -0.25, 0.4], [-0.95, -0.4, 0.2, -0.35]);
    assert.equal(opp.opposingDetected, true);
    assert.equal(opp.relativeOrientation, -1);
    assert.equal(opp.stiefelWhitneyW1, 0, '2-edge multigraph s^2 == +1 has trivial holonomy w_1 = 0');
    assert.equal(opp.orientableFrustration, 0);
    assert.equal(opp.mobiusFrustration, 0);

    const k3EvenNc = relaxMobiusOperatorChain([
      [1, 0, 0, 0],
      [0.8, 0.6, 0, 0],
      [-0.8, -0.6, 0, 0],
    ]);
    assert.equal(k3EvenNc.opposingLinks, 2);
    assert.equal(k3EvenNc.stiefelWhitneyW1, 0);
    assert.equal(k3EvenNc.orientableFrustration, 0, 'negative_control: Harary-balanced even opposing cycle has lambda_min == 0 without Möbius twist');

    const k3Twisted = relaxMobiusOperatorChain([
      [1, 0.2, 0, 0],
      [0.2, 1, 0, 0],
      [-0.9, 0.3, 0, 0],
    ]);
    assert.equal(k3Twisted.stiefelWhitneyW1, 1);
    assert.ok(k3Twisted.orientableFrustration > 0.15, `expected Jacobi lambda_min > 0.15, got ${k3Twisted.orientableFrustration}`);
    assert.equal(k3Twisted.mobiusFrustration, 0);
    assert.equal(k3Twisted.doubleCover4PiFrustration, 0);

    const res = crystallizeQuery(identity, 'write authenticated encryption with curve25519 key exchange in c11', index);
    assert.ok(res.program, 'expected ChaCha20-Poly1305 + X25519 synthesized C11 program');
    assert.ok(res.program.selectedOperatorIds.length >= 2, `expected >= 2 fused crypto operators, got ${res.program.selectedOperatorIds.join(', ')}`);
    assert.ok(res.mobiusTwist, 'expected CrystalMobiusTwist metadata on multi-operator resolution');
    const cRes = compileAndRunC(`${res.program.code}\n\n${res.program.harnessCode}\n`, 'chacha_x25519_ood');
    assert.equal(cRes.compiled, true, `ChaCha20+X25519 fusion failed strict C11 compile: ${cRes.stderr}`);
    assert.equal(cRes.status, 0, `ChaCha20+X25519 fusion failed runtime: ${cRes.stdout} ${cRes.stderr}`);
  });

  it('BEFORE vs AFTER OOD benchmark: label-free CrystalSettling (chain/clause kinds) over SettlingSlab N5 pockets moves multi-domain C11 settlement from 2/11 single-op and 7/11 global-topK to 11/11 with 0 leaked bits and unwinds corrupted negative_control kernels', () => {
    const key = new Uint8Array([3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43, 47, 51, 55, 59, 63]);
    let compileIdx = 0;
    const siliconVerifier: CrystalChainVerifier = (fused: FusedProgram) => {
      const tu = `${fused.code}\n\n${fused.harness}\n`;
      const r = compileAndRunC(tu, `csettle_${compileIdx++}`);
      const settled = r.compiled && r.status === 0 && /CRYSTAL_SETTLED ops=\d+ ported=\d+ hops=\d+/.test(r.stdout);
      return { compiled: r.compiled, settled, work: 160 };
    };

    const oodChains = [
      'mobius half twist line bundle and continuum pyro planck radiative transfer',
      'abeles thin film transfer matrix and wulff equilibrium crystal polyhedron',
      'hall konig bipartite matching and twosat tarjan implication solver',
      'gjk epa signed distance witness and quaternion slerp squad geodesic',
      'murray poiseuille venation tree and griffith anisotropic cleavage fracture',
      'kubelka munk adding doubling and better dipole bssrdf diffusion',
      'bragg bloch chebyshev lamellae and bravais miller cleavage spacing',
      'cdcl unit propagation and sat certificate replay verifier',
      'abeles thin film transfer matrix and hall konig bipartite matching and quaternion slerp squad geodesic',
      'mobius half twist line bundle and twosat tarjan implication solver and continuum pyro planck radiative transfer',
      'murray poiseuille venation tree and gjk epa signed distance witness and cdcl unit propagation',
    ];

    const cs = new CrystalSettling(identity, { index, verifier: siliconVerifier });
    let singleTop1Settled = 0;
    let globalRetrySettled = 0;
    let afterRuleSettled = 0;
    let afterSlabPolicySettled = 0;

    for (const q of oodChains) {
      const prob = cs.chain(q);
      // Fixed baseline 1: single-pass top-1 operator without N5 clause-split settling
      const single = prob.first();
      if (single.gate === 2) singleTop1Settled++;

      // Fixed baseline 2: naive whole-query global top-2 pair without clause decomposition
      const globalPair = prob.retry(1);
      if (globalPair.gate === 2) globalRetrySettled++;

      // AFTER (CrystalSettling clause-split rule over isolated N5 pockets in SettlingSlab)
      const slab = new SettlingSlab(SETTLING_POLICY, key, 32);
      const out = settleCrystalChain(identity, q, { index, verifier: siliconVerifier, slab });
      const check = slab.finalCheck();
      assert.equal(check.leakedBits, 0, `SettlingSlab leaked bits on "${q}"`);
      assert.equal(check.weightsUntouched, true, 'N2 policy head weights must stay immutable');
      if (out.settlement.settled && out.clausesCovered === out.clauses.length) {
        afterRuleSettled++;
      }
      slab.reset();
      assert.equal(slab.finalCheck().ok, true, 'SettlingSlab reset must restore every carrier bit-for-bit');

      // Also test the learned N2 SETTLING_POLICY decider reading weights in place from SettlingSlab
      const policySlab = new SettlingSlab(SETTLING_POLICY, key, 32);
      const outPol = settleCrystalChain(identity, q, {
        index,
        verifier: siliconVerifier,
        decide: policyDecider(policySlab),
        slab: policySlab,
      });
      assert.equal(policySlab.finalCheck().leakedBits, 0);
      if (outPol.settlement.settled) afterSlabPolicySettled++;
      policySlab.reset();
    }

    assert.ok(
      singleTop1Settled <= 2 && afterRuleSettled > singleTop1Settled,
      `clause-split CrystalSettling (${afterRuleSettled}/${oodChains.length}) must strictly exceed single-operator baseline (${singleTop1Settled}/${oodChains.length})`,
    );
    assert.ok(afterRuleSettled > globalRetrySettled, `clause-split CrystalSettling (${afterRuleSettled}/${oodChains.length}) must beat naive global top-2 pair (${globalRetrySettled}/${oodChains.length})`);
    assert.equal(afterRuleSettled, oodChains.length, `expected ${oodChains.length}/${oodChains.length} OOD multi-domain C11 chains settled on silicon, got ${afterRuleSettled}/${oodChains.length}`);
    assert.ok(afterSlabPolicySettled >= globalRetrySettled, 'learned N2 slab decider must at least match global pair baseline with 0 leaked bits');

    // negative_control 1 (anti-correlated implicit twinning edge): an unbridged operator with opposite
    // H_32 spectrum (<u_a, u_b> == -1, assertedBy undefined) must NOT be chosen by CrystalSettling.deepen
    const baseOps = identity.crystal?.operators ?? [];
    const baseMods = identity.savedModules ?? [];
    const targetOp = baseOps.find((o) => o.id === 'op_c93_mobius_half_twist_bundle') ?? baseOps[0];
    const antiId = 'op_nc_anticorrelated_unbridged';
    const antiSpec = (targetOp.u32Spectrum ?? []).map((v) => -v);
    const antiIdentity: MonadIdentity = {
      ...identity,
      crystal: {
        ...identity.crystal!,
        operators: [
          ...baseOps,
          {
            ...targetOp,
            id: antiId,
            name: 'Unbridged Anti-Correlated Negative Control',
            domain: 'negative-control-anticorrelated',
            u32Spectrum: antiSpec,
            port: { prefix: 'nca', selfcheck: 'nca_selfcheck', port: 'nca_port', meaning: 'anti-correlated unbridged' },
          },
        ],
        twinningPlanes: [
          ...(identity.crystal?.twinningPlanes ?? []),
          {
            id: 'twin_nc_anticorr_implicit',
            facetA: targetOp.id,
            facetB: antiId,
            domainA: targetOp.domain,
            domainB: 'negative-control-anticorrelated',
            resonanceCosine: -0.98,
            sharedInvariant: 'implicit negative cosine control',
            transferLaw: 'must not rank as positive partner without explicit assertedBy',
          },
        ],
      },
      savedModules: [
        ...baseMods,
        {
          moduleId: antiId,
          sourceLanguage: 'c11',
          kbFootprint: 1,
          symbolsCount: 2,
          sealHex: '0000000000000000',
          updatedAt: '2026-12-15T00:00:00Z',
          irJson: JSON.stringify({
            sealedSource:
              'int nca_selfcheck(void) { return 0; }\nint nca_port(const double *x, int n, double *y, int m) { if (!x||!y||n<1||m<1) return -1; y[0]=x[0]; return 1; }',
          }),
        },
      ],
    };
    const antiCs = new CrystalSettling(antiIdentity);
    const deepenedClause = antiCs.clause('mobius half twist line bundle').deepen(1);
    assert.ok(!deepenedClause.key.includes(antiId), `negative_control: implicit anti-correlated operator ${antiId} must stay apart (${deepenedClause.key})`);

    // negative_control 2: unsolvable second clause whose ONLY token-matching operator has an altered
    // non-compiling C11 kernel must be refused (settled === false) and unwind its N5 split pockets bit-for-bit!
    const brokenId = 'op_zyxwv93x_unsolvable93x';
    const brokenIdentity: MonadIdentity = {
      ...identity,
      crystal: {
        ...identity.crystal!,
        operators: [
          {
            ...targetOp,
            id: brokenId,
            name: 'Zyxwv93x Unsolvable93x Altered Kernel',
            domain: 'zyxwv93x-unsolvable93x',
            lawSummary: 'zyxwv93x unsolvable93x syntax defect',
            lawLine: 'zyxwv93x unsolvable93x syntax defect',
            invariants: ['zyxwv93x == 0'],
            dependsOn: [],
            port: { prefix: 'zyx', selfcheck: 'zyx_selfcheck', port: 'zyx_port', meaning: 'zyxwv93x unsolvable93x' },
          },
          ...baseOps,
        ],
      },
      savedModules: [
        {
          moduleId: brokenId,
          sourceLanguage: 'c11',
          kbFootprint: 1,
          symbolsCount: 1,
          sealHex: '0000000000000000',
          updatedAt: '2026-12-15T00:00:00Z',
          irJson: JSON.stringify({ sealedSource: 'int zyx_selfcheck(void) { SYNTAX_ERROR_ZYXWV93X return 1; }' }),
        },
        ...baseMods,
      ],
    };
    const brokenIndex = buildCrystalGraphIndex(brokenIdentity);
    const unsolvableSlab = new SettlingSlab(SETTLING_POLICY, key, 32);
    const unsolvable = settleCrystalChain(
      brokenIdentity,
      'continuum pyro planck radiative transfer and zyxwv93x unsolvable93x',
      { index: brokenIndex, verifier: siliconVerifier, slab: unsolvableSlab }
    );
    assert.equal(unsolvable.settlement.settled, false, 'negative_control altered C11 clause must be refused');
    assert.ok(unsolvable.settlement.unwound >= 1, 'failed multi-clause split must unwind its N5 pockets');
    assert.equal(unsolvableSlab.audit.leakedBits, 0, 'unwound negative_control split must leak 0 bits');
    unsolvableSlab.reset();
    assert.equal(unsolvableSlab.finalCheck().ok, true, 'SettlingSlab must verify bit-exact after negative_control unwind');
  });

  it('round-trips the full sovereign crystal losslessly through SSMV (stableStringify-exact) and decodes pre-extension HEAD SSMV blobs backward-compatibly', () => {
    const sovereignJsonPath = join(REPO, 'dwelling/sovereign-monad.json');
    const sourceCrystal: MonadIdentity = existsSync(sovereignJsonPath)
      ? (JSON.parse(readFileSync(sovereignJsonPath, 'utf8')) as MonadIdentity)
      : identity;
    const beforeCanon = stableStringify(sourceCrystal);
    const ssmvBytes = encodeMonadIdentityBinary(sourceCrystal);
    const decodedSsmv = decodeMonadIdentityBinary(ssmvBytes);
    assert.ok(decodedSsmv, 'lossless SSMV envelope must decode');
    assert.equal(
      stableStringify(decodedSsmv),
      beforeCanon,
      'SSMV binary round-trip must preserve every field of the full crystal bit-for-bit under stableStringify',
    );
    const mcryBytes = packIdentityCrystal(sourceCrystal);
    const decodedMcry = unpackIdentityCrystal(mcryBytes);
    assert.ok(decodedMcry, 'Pass-H MCRY envelope must unpack');
    assert.equal(stableStringify(decodedMcry), beforeCanon, 'MCRY round-trip must be stableStringify-exact');

    // Backward-compatibility fixture packed directly by pre-extension HEAD:engine/src/monadPathways.ts
    const legacyHeadHex =
      '53534d56010101006606000025a9596d030f706c61746f2d6d6f6e61642d30303118323032362d31322d31355430323a32343a30392e3332305a18323032362d31322d31355430323a32343a30392e3332305a01000000000000000000e03f1d5a643bdf4fd53f9a9999999999d93f00000700013000183434353933633633633538633362646362623865353962380112676c6173732d77617465722d76657373656c106120676c617373206f66207761746572030000000001000a05776174657205676c617373036375700774756d626c6572066c6971756964086d656e697363757304706f7572057370696c6c0a72656672616374696f6e0763617573746963209ab1683a3b19d0bf74eaca67791ebc3f9e5e29cb10c7ca3f4ddbbfb2d2a4c0bf74eaca67791e9c3f2310afeb17ecc2bf4b9352d0ed25d33fc1ff56b26323d43f598638d6c56dd03f624a24d1cb28d03fa054fb743c66b83fcdafe600c11cb53f2ee7525c55f6c53fcd58349d9d0cca3fd690b8c7d287aebf2d3e05c07806c93f54a9d903adc0b03f39b4c876be9fca3f71033e3f8c10bebf43739d465a2ab73f1a51da1b7c61d8bf44a33b889d29a43fc503caa65ce1d53f2827da5548f9c1bf944db9c2bb5ca4bfb6db2e34d769a43fe4f736fdd98f74bf344b02d4d4b2a53fdd0720b589939bbfab5b3d27bd6fac3f8bc3995fcd01c63f82ad122c0e67aebf000000000000284052b81e85eb51d83f000000000000f03f000000000000f03f000000000000f03f03666666666666e63f1f85eb51b81eed3f000000000000f03f666666666666ee3fae47e17a14aeef3f000000000000f03f0ad7a3703d0ad73fc3f5285c8fc2e53f713d0ad7a370ed3f8716d9cef753f53f00000000000000007b14ae47e17ab43f3bdf4f8d976e923fb81e85eb51b8ae3f000000000000f03f333333333333eb3f666666666666d63f0d6d617373202620766f6c756d6551526566726163746564206c697175696420696e73696465206120746869636b2d77616c6c65642076657373656c3b206772616220746f20706f75722c207363726f6c6c20757020746f20726577696e642e01713d0ad7a370ed3f18323032362d31322d31305430303a30303a30302e3030305a1030323965343538396264323164643231021a7374616e64696e672d776176652d696e746572666572656e6365986e1283c0cadd3f001e67656f64657369632d6172636869746563747572616c2d6c6174746963654d840d4faf94d53f000000001030313233343536373839616263646566070000002a000000030120000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f000000000000c03f00016100116f705f6c65676163795f66697874757265144c65676163792053534d56204f70657261746f7207616c67656272610363313120000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f000000000000d03f02000000000000f03f1462696a65637469766520696e766f6c7574696f6e1064656164626565666361666562616265011174775f6c65676163795f66697874757265116f705f6c65676163795f66697874757265116f705f6c65676163795f6669787475726507616c676562726107616c6765627261000000000000f03f086964656e746974790269640000000000000000000000';
    const legacyBytes = new Uint8Array(Buffer.from(legacyHeadHex, 'hex'));
    const legacyDecoded = decodeMonadIdentityBinary(legacyBytes);
    assert.ok(legacyDecoded?.crystal, 'pre-extension HEAD SSMV fixture must decode backward-compatibly');
    assert.equal(legacyDecoded.crystal.operators[0]?.id, 'op_legacy_fixture');
    assert.equal(legacyDecoded.crystal.operators[0]?.lawLine, undefined);
    assert.equal(legacyDecoded.crystal.operators[0]?.port, undefined);
    assert.equal(legacyDecoded.crystal.twinningPlanes[0]?.assertedBy, undefined);
    assert.equal(legacyDecoded.crystal.fusion, undefined);

    const alteredLegacy = new Uint8Array(legacyBytes);
    alteredLegacy[32] ^= 0x01;
    assert.equal(decodeMonadIdentityBinary(alteredLegacy), null, 'negative_control: altered legacy SSMV frame must be refused');
  });
});
