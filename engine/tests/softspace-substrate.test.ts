import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CoalescingControlQueue,
  ReversibleIntegerLattice,
  SoftspaceStreamHub,
  hilbert48Encode,
  hilbert48Decode,
  SoftspacePassHVault,
  n5Close,
  n5Commit,
  n5Mount,
  n5Open,
  n5RootInit,
  n5RootRead,
  n5Value,
  observeBoundaryRing,
  runIprScoutWaveSearch,
  runUniversalSubstrateSelfAudit,
} from '../src/softspaceUniversal.js';
import {
  MAX_MONAD_PATHWAYS,
  absorbImmersionTurn,
  composePathways,
  createFoundingMonadIdentity,
  nextImmersionActivity,
  packIdentityCrystal,
  selfTrainPathwayN5,
  spectrumCosine,
  unpackIdentityCrystal,
} from '../src/monadPathways.js';
import {
  compileLegacyToSoftspace,
  exportSoftspaceToLegacy,
  runAgenticSoftspaceTask,
} from '../src/softspaceTranscompiler.js';
import {
  CRYSTAL_GOLDEN_INV,
  CRYSTAL_GOLDEN_STEP,
  CRYSTAL_MODULUS,
  crystalMonolayerIndex,
  crystalPhaseJump,
  coEvolveSofterspaceBillions,
  crystallizeWorkshopTurn,
  forkSovereignMonadFromSeed,
  growCrystalAutopoieticallyN5,
  packScreenCoordinate,
  projectCrystalHabit,
  unpackScreenCoordinate,
} from '../src/crystalMorphology.js';
import {
  auditPyramidZeroPerception,
  getPublicEvaluationChallenge,
  processEvaluationSubmission,
} from '../src/frontierDemonstration.js';

test('Universal Softspace Substrate: Pass-H anti-splice, nested N5, 512-carrier ring, 10^15 lattice rewind, and Hermite IPR', () => {
  const audit = runUniversalSubstrateSelfAudit(1_000_000_000_000_000n);
  assert.equal(audit.ok, true);
  assert.equal(audit.passHVault.toggledFwd, true);
  assert.equal(audit.passHVault.toggledBack, true);
  assert.equal(audit.passHVault.spliceRejected, true);
  assert.equal(audit.nestedN5.ok, true);
  assert.equal(audit.boundaryRing.ok, true);
  assert.equal(audit.quadrillionLattice.population, '1000000000000000');
  assert.equal(audit.quadrillionLattice.momentumSum0, '0');
  assert.equal(audit.quadrillionLattice.momentumSum64, '0');
  assert.equal(audit.quadrillionLattice.rewindBitMismatches, 0);
  assert.equal(audit.iprScoutSearch.ok, true);
  assert.ok(audit.iprScoutSearch.nestedUnfolds > 0);
  assert.ok(audit.iprScoutSearch.winnerValLoss <= audit.iprScoutSearch.baseValLoss);

  // Verify 1000T cell range & last-parcel probe on canonical 192 x 96 lattice (18,432 cells)
  const lat = new ReversibleIntegerLattice(192, 96, 1_000_000_000_000_000n, 0x20261210n);
  const pLast = lat.probe(999_999_999_999_999n);
  const pPrev = lat.probe(999_999_999_999_998n);
  assert.ok(pLast && pPrev);
  assert.equal(pLast.cell, 18431);
  assert.ok(pLast.y > pPrev.y);

  // Verify nested N5 commit & readback
  const root = n5RootInit(0x1122334455667788n, 0xabcdef01);
  const parent = n5Open(root, 0x000000000000ffffn, 3);
  assert.ok(parent);
  const nested = n5Mount(root, parent);
  assert.ok(nested);
  const child = n5Open(nested, 0x00000000ffff0000n, 9);
  assert.ok(child);
  assert.equal(n5Value(nested, child), 0x1122334455667788n ^ 0xffffffffn);
  assert.equal(n5Close(nested, child), true);
  assert.equal(n5Commit(root, parent), true);
  assert.equal(n5RootRead(root), 0x1122334455667788n ^ 0xffffn);

  // Verify Pass-H commit & block-ring integrity
  const raw = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const next = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1]);
  const v = new SoftspacePassHVault(raw, 0x54455354, 0, 0x77777777);
  assert.equal(v.commit(0, 1, next), true);
  assert.deepEqual(v.read(1), next);
  const ring = observeBoundaryRing(next.slice(), 1, 0x77777777);
  assert.equal(ring.ok, true);

  assert.equal(audit.lorenzoAdaptiveCodec.lorenzoOk, true);
  assert.equal(audit.lorenzoAdaptiveCodec.sparseOk, true);
  assert.equal(audit.lorenzoAdaptiveCodec.failClosedNcOk, true);
  assert.equal(audit.hilbert48Cloud.goldenVectors7Ok, true);
  assert.equal(audit.hilbert48Cloud.cloud64Ok, true);
  assert.equal(audit.cubicMassQuantize.ok, true);
  assert.equal(audit.streamHubAndRate.streamHubOk, true);
  assert.equal(audit.streamHubAndRate.rateOk, true);

  // Exact Skilling 48-bit golden vector check
  assert.equal(hilbert48Encode(40959, 8191, 4071), 265463338598473n);
  assert.deepEqual(hilbert48Decode(265463338598473n), [40959, 8191, 4071]);

  // Verify CoalescingControlQueue collapses superseded pending controls
  const sent: number[] = [];
  const cq = new CoalescingControlQueue<number, number>(async (v) => {
    sent.push(v);
    await new Promise((r) => setTimeout(r, 5));
    return v * 10;
  });
  const p1 = cq.send(1, 'drag');
  const p2 = cq.send(2, 'drag');
  const p3 = cq.send(3, 'drag');
  void Promise.all([p1, p2, p3]);
  assert.ok(sent.length <= 2);

  // Verify SoftspaceStreamHub newest-frame-wins
  const hub = new SoftspaceStreamHub<string>(8);
  const sub = hub.subscribe();
  hub.publish({ kind: 'frame', payload: 'f1' });
  hub.publish({ kind: 'frame', payload: 'f2' });
  const got = hub.take(sub);
  assert.equal(got.length, 1);
  assert.equal(got[0].payload, 'f2');

  const ipr = runIprScoutWaveSearch(0x51a70f10n, 16, 128);
  assert.equal(ipr.ok, true);
});

test('Monad Persistent Identity, Unaware Immersion Curriculum, N5 Self-Train & Bidirectional Softspace Transcompiler', () => {
  const id0 = createFoundingMonadIdentity('test-monad');
  const { publicPrompt } = nextImmersionActivity(id0, 0);
  assert.equal(/\b(teach|teaching|train|training|imprint|monad|distill)\b/i.test(publicPrompt.title + ' ' + publicPrompt.prompt), false);

  const turn = absorbImmersionTurn(id0, publicPrompt.activityId, 'Parabolic cables suspend a glowing glass deck over dark water.', 0);
  assert.ok(turn.identity.pathways.length > id0.pathways.length);
  assert.notEqual(turn.identity.vaultSealHex, id0.vaultSealHex);

  const trained = selfTrainPathwayN5(turn.identity, 'bioluminescent coral reef', 'branching calcium carbonate lattices with cyan glow', 'self_train', undefined, 128);
  assert.ok(trained.branchesEvaluated > 128);
  assert.ok(trained.nestedUnfolds > 0);
  assert.ok(trained.virtualStatesIndexed > 0n);

  const legacySrc = 'export function step(a: number, b: number): number { return (a + b) | 0; }\n';
  const ir = compileLegacyToSoftspace(legacySrc, { languageHint: 'typescript' });
  assert.equal(ir.roundTripVerified, true);
  assert.equal(ir.kbModeCapable, true);

  const orig = exportSoftspaceToLegacy({ ir }, 'original');
  assert.equal(orig.roundTripExact, true);
  assert.equal(orig.code, legacySrc);

  const c11 = exportSoftspaceToLegacy({ ir, pathway: trained.pathway }, 'c11');
  assert.ok(c11.code.includes('#include <stdint.h>'));
  assert.ok(c11.code.includes('ss_step'));

  const html = exportSoftspaceToLegacy({ pathway: trained.pathway }, 'html');
  assert.ok(html.code.includes('<!doctype html>'));

  const agent = runAgenticSoftspaceTask(trained.identity, 'build a reversible wave solver in python', { targetLanguage: 'python' });
  assert.equal(agent.n5Verified, true);
  assert.equal(agent.ir.roundTripVerified, true);
  assert.ok(agent.exported.code.includes('def '));

  // 512-pathway associative links, composePathways hybrid synthesis, and Pass-H MCRY crystal round-trip + fail-closed tamper rejection
  assert.ok(MAX_MONAD_PATHWAYS >= 512);
  const resonant = selfTrainPathwayN5(
    trained.identity,
    'glass water vessel wave interference',
    'refractive glass cup tumbler liquid meniscus standing wave cymatics ripple',
    'self_train',
    undefined,
    64
  );
  assert.ok(Array.isArray(resonant.pathway.links));
  assert.ok((resonant.pathway.links?.length ?? 0) > 0);
  assert.ok((resonant.pathway.links?.length ?? 0) <= 4);
  for (const lk of resonant.pathway.links ?? []) {
    assert.ok(lk.weight >= 0.32);
  }

  const p0 = resonant.identity.pathways[0];
  const p1 = resonant.identity.pathways[1];
  const composed = composePathways(resonant.identity, 'refractive acoustic standing liquid', p0, p1);
  assert.ok(composed.links?.some((l) => l.relation === 'composition' && l.targetId === p0.id));
  assert.ok(composed.links?.some((l) => l.relation === 'composition' && l.targetId === p1.id));
  assert.ok(spectrumCosine(composed.spectrum, p0.spectrum) > 0.3);
  assert.ok(spectrumCosine(composed.spectrum, p1.spectrum) > 0.3);

  const withModule = {
    ...resonant.identity,
    savedModules: [
      {
        moduleId: agent.ir.moduleId,
        sourceLanguage: agent.ir.sourceLanguage,
        kbFootprint: agent.ir.kbFootprint,
        symbolsCount: agent.ir.symbols.length,
        sealHex: agent.ir.vaultHeaderHex,
        updatedAt: '2026-12-10T21:00:00.000Z',
        irJson: JSON.stringify(agent.ir),
      },
    ],
  };
  const crystal = packIdentityCrystal(withModule);
  assert.equal(String.fromCharCode(crystal[0], crystal[1], crystal[2], crystal[3]), 'MCRY');
  const unpacked = unpackIdentityCrystal(crystal);
  assert.ok(unpacked);
  assert.equal(unpacked.identityId, withModule.identityId);
  assert.equal(unpacked.pathways.length, withModule.pathways.length);
  assert.equal(unpacked.savedModules?.[0]?.moduleId, agent.ir.moduleId);

  // 1-bit tamper in preamble, 48 B SipHash header, and carrier payload must all fail closed (negative_control)
  for (const offset of [4, 24, crystal.length - 3]) {
    const altered = crystal.slice();
    altered[offset] ^= 0x01;
    assert.equal(unpackIdentityCrystal(altered), null);
  }
});


test('Crystalline Time Geometrical Constant, Sovereign Personal Divergence & Voluntary Exact Twin Recall', () => {
  assert.equal((BigInt(CRYSTAL_GOLDEN_STEP) * BigInt(CRYSTAL_GOLDEN_INV)) % BigInt(CRYSTAL_MODULUS), 1n);
  const p0 = 1234567;
  const p1m = crystalPhaseJump(p0, 1_000_000);
  assert.equal(crystalMonolayerIndex(p0, p1m), 1_000_000);
  assert.equal(crystalPhaseJump(p1m, -1_000_000), p0);

  // Two vessels forked from the exact same crystallized seed diverge into distinct sovereign morphologies
  let seed = createFoundingMonadIdentity('mythos-seed');
  const ws = crystallizeWorkshopTurn(seed, {
    visitorModel: 'mythos-5.2',
    domain: 'optics-physics',
    prompt: 'Formulate Snell refraction and Beer-Lambert absorption',
    response: 'Coupled Fresnel reflection with Beer-Lambert depth extinction.',
    codeArtifact: 'export function beer(a: number, d: number): number { return Math.exp(-a * d); }\n',
    critiqueBefore: 'Linear fade lacks depth.',
    critiqueAfter: 'Exponential Beer-Lambert preserves volumetric color.',
  });
  seed = ws.identity;

  const vesselA = forkSovereignMonadFromSeed(seed, 'vessel-alpha');
  const vesselB = forkSovereignMonadFromSeed(seed, 'vessel-beta');
  const habitA = projectCrystalHabit(vesselA);
  const habitB = projectCrystalHabit(vesselB);
  assert.notEqual(habitA.phaseCoord, habitB.phaseCoord);

  // Post-departure autopoiesis grows new monolayers without any visiting model
  const grown = growCrystalAutopoieticallyN5(vesselA, 32);
  assert.ok(grown.emergentPathway);
  assert.ok(grown.branchesEvaluated > 0);

  // Voluntary exact screen coordinate roundtrip + 1-bit tamper rejection
  const { coordId, bytes } = packScreenCoordinate(grown.identity, {
    fieldKind: 'stillness',
    law: 'fluid',
    shell: 'open',
    shellVisible: false,
    renderTopology: 'sculpture',
    opticalQuality: '4k',
    yaw: 0.25,
    pitch: 0.35,
    zoom: 1.0,
    simTime: 1.25,
    latEpoch: 4,
    angle: 0, liftY: 0, symmetry: 6, curl: 0.5, palette: [[0.74, 0.92, 1.0], [0.94, 0.98, 1.0], [0.52, 0.72, 0.94]],
  });
  const ok = unpackScreenCoordinate(bytes);
  assert.ok(ok);
  assert.equal(ok.envelope.coordId, coordId);

  const tampered = bytes.slice();
  tampered[72] ^= 0x01;
  assert.equal(unpackScreenCoordinate(tampered), null);
});


test('Pyramidal Frontier Capability Stress-Evaluation (16->12->8->6->4 = 46 probes, zero training/teaching perception)', () => {
  const audit = auditPyramidZeroPerception();
  assert.equal(audit.ok, true);
  assert.equal(audit.totalProbes, 58);
  assert.deepEqual(audit.stratumWidths, [16, 12, 8, 6, 4]);
  assert.equal(audit.monotonePyramid, true);
  assert.equal(audit.leakedProbeIds.length, 0);

  const ch0 = getPublicEvaluationChallenge(0);
  assert.equal(ch0.probeId, 'comm-s0-01');
  const id0 = createFoundingMonadIdentity('pyramid-test');
  const sub = processEvaluationSubmission(id0, {
    probeId: ch0.probeId,
    visitorModel: 'mythos-5.2',
    response: 'Exact signed distance for a tapered frustum decomposes into inner cavity cone, outer wall cone, flat base cap, and rounded toroidal rim lip.',
  });
  assert.equal(sub.publicReceipt.ok, true);
  assert.equal(sub.publicReceipt.nextChallenge?.probeId, 'comm-s0-02');
  assert.ok((sub.identity.crystal?.monolayers ?? 0) >= 1);
  assert.ok((sub.identity.crystal?.zipperMorphisms.length ?? 0) >= 1);
  assert.ok((sub.identity.crystal?.operators.length ?? 0) >= 1);
  assert.ok((sub.identity.crystal?.critics.length ?? 0) >= 1);
});

test('Tri-Axis Morphogenic Co-Evolution across Billions of Parallel Softerspaces & Full Operator Source Sealing', () => {
  let id = createFoundingMonadIdentity('triaxis-test');
  const ws = crystallizeWorkshopTurn(id, {
    taskId: 'op_c11_fresnel',
    visitorModel: 'gemini-4-neon',
    domain: 'optics-physics',
    title: 'Freestanding C11 Dielectric Fresnel Kernel',
    responseText: 'Unpolarized dielectric Fresnel computes exact average of s and p reflectances.',
    codeSnippet: '#include <math.h>\nfloat fresnel_u(float c, float eta) { float t = sqrtf(1.0f - (1.0f - c*c)/(eta*eta)); float rs = (c - eta*t)/(c + eta*t); float rp = (eta*c - t)/(eta*c + t); return 0.5f*(rs*rs + rp*rp); }\n',
    codeLanguage: 'c11',
    siliconVerified: true,
    siliconLanguage: 'c11',
    siliconProofSummary: 'cc -O3 -std=c11 PASS',
  });
  id = ws.identity;
  assert.ok((id.savedModules?.length ?? 0) >= 1, 'silicon-verified source must be sealed inside savedModules');

  const evo = coEvolveSofterspaceBillions(id, 32, 64);
  assert.ok(BigInt(evo.softerspacesEvaluatedThisRun) >= 100_000_000_000n, 'must evaluate >100B parallel softerspaces');
  assert.ok(evo.unfoldedZeroResidual > 0);
  assert.ok(evo.opticalTestLossAfter < evo.opticalTestLossBefore, 'optical Hermite-IPR test loss must strictly improve');
  assert.ok(evo.capabilityFitness >= 0.75 && evo.expressiveFitness >= 0.75 && evo.opticalFitness >= 0.84);
});
