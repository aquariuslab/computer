import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCrystalGraphIndex,
  compileCrystalFieldProgram,
  crystallizeQuery,
} from '../src/crystalCore.js';
import { ensurePersonalCrystalState } from '../src/crystalMorphology.js';
import {
  createFoundingMonadIdentity,
  unpackIdentityCrystal,
} from '../src/monadPathways.js';
import {
  SETTLING_EXTENDED_FEATURE_COUNT,
  SETTLING_FEATURE_COUNT,
  handRule,
  newBudget,
  settle,
  settlingFeatures,
  settlingFeaturesWithPreAttempt,
  type SettlingProblem,
} from '../src/recursiveController.js';
import {
  beerLambertRgb,
  classifyOperatorDomainClass,
  computeBorromeanTriadGramDet,
  evalSoftspaceLawPort,
  getSoftspaceLawsStatus,
  initSoftspaceLawsWasmSync,
  mordellDecode12,
  mordellEncode12,
  mordellRecoverDual12,
  planckRgbFromKelvin,
  probeSphere144PreAttempt,
  project144SphereExcitation,
  recoverFiniteBaselineParallax,
  sealDaat20Triad,
  settle144SphereFieldProgram,
  SPHERE_144_NODES,
  verifyDaat20Triad,
  zeckendorf144Decode,
  zeckendorf144Encode,
  type Sphere144CandidateLaw,
} from '../src/sphere144Settling.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dir, '../../..');

function makeSyntheticLaw(id: string, domain: string, phase: number, tokens: string[]): Sphere144CandidateLaw {
  const spec = new Array<number>(32);
  for (let i = 0; i < 32; i++) {
    spec[i] = Math.cos((i + 1) * phase + 0.37 * (i % 5));
  }
  return {
    id,
    domain,
    name: `${domain} law`,
    lawLine: `${domain} conserves energy.`,
    spectrum32: spec,
    score: 1.5,
    tokens: new Set(tokens),
  };
}

describe('Cycle 94: Reversible 144-Sphere Heaviside Reduction, Freestanding WASM Laws & Stallman-Sussman N5 Settling', () => {
  it('loads freestanding zero-import softspace_laws.wasm (<= 48 KB, selfcheck == 0) and executes all 7 C11 physical law ports', () => {
    const status = initSoftspaceLawsWasmSync();
    assert.equal(status.ready, true, 'softspace_laws.wasm must auto-load in Node');
    assert.equal(status.backend, 'wasm');
    assert.equal(status.importCount, 0, 'softspace_laws.wasm must have 0 imports');
    assert.equal(status.selfcheck, 0, 'ss_law_selfcheck() must pass all 7 laws');
    assert.ok(status.bytes > 0 && status.bytes <= 49152, `expected <= 48 KB, got ${status.bytes} B`);

    for (const port of ['hsp', 'cpr', 'abeles', 'bragg', 'km', 'murray', 'wulff'] as const) {
      const res = evalSoftspaceLawPort(port, [0.35, -0.2, 0.4, 0.25, 0.6], 12);
      assert.equal(res.fromWasm, true, `${port}_port must execute in WASM`);
      assert.ok(res.written >= 6);
      for (let i = 0; i < res.values.length; i++) {
        assert.ok(Number.isFinite(res.values[i]), `${port}[${i}] must be finite`);
      }
    }

    // Verify exact Stefan-Boltzmann T^4 ratio == 16 and Kubelka-Munk R + T + A == 1
    const cpr = evalSoftspaceLawPort('cpr', [2400, 1.2, 0.5, 0.4, 0.6], 12);
    assert.ok(Math.abs(cpr.values[0] - 16.0) < 1e-6);
    const km = evalSoftspaceLawPort('km', [0.2, 0.5, 0.3], 12);
    assert.ok(Math.abs(km.values[0] + km.values[1] + km.values[2] - 1.0) < 1e-12);
  });

  it('verifies exact 144-node Mordell Fin 3 x Fin 4 dual-carrier 3x margin and 10-bit Zeckendorf bijection', () => {
    let dualRecovered = 0;
    let undividedRecovered = 0;
    const seenZeck = new Set<number>();

    for (let idx = 0; idx < SPHERE_144_NODES; idx++) {
      const a = Math.floor(idx / 12);
      const b = idx % 12;
      const ma = mordellEncode12(a);
      const mb = mordellEncode12(b);
      assert.equal(mordellDecode12(ma.r3, ma.r4), a);
      assert.equal(mordellDecode12(mb.r3, mb.r4), b);

      const ra = mordellRecoverDual12(ma.r3 / 3 + 0.120, ma.r4 / 4 + 0.120);
      const rb = mordellRecoverDual12(mb.r3 / 3 + 0.120, mb.r4 / 4 + 0.120);
      if (ra.value === a && rb.value === b) dualRecovered++;

      const ua = ((Math.floor(12 * (a / 12 + 0.050) + 0.5) % 12) + 12) % 12;
      if (ua === a) undividedRecovered++;

      const zmask = zeckendorf144Encode(idx);
      assert.equal(zmask & (zmask << 1), 0, 'no adjacent Fibonacci bits allowed');
      assert.equal(zeckendorf144Decode(zmask), idx);
      seenZeck.add(zmask);
    }

    assert.equal(dualRecovered, 144);
    assert.equal(undividedRecovered, 0, 'negative_control: undivided dial collapses at eps=0.050');
    assert.equal(seenZeck.size, 144);
    assert.equal(zeckendorf144Decode(0x0003), -1, 'negative_control: adjacent bits refused');
    assert.equal(zeckendorf144Decode(0x0400), -1, 'negative_control: >10-bit mask refused');
  });

  it('recovers exact finite-baseline stereo polar parallax across X = 0 bore-sight without singularity', () => {
    const B = 0.85;
    for (const [xTrue, zTrue] of [[0.0, 4.0], [-0.9, 2.75], [1.15, 6.2]] as const) {
      const tl = Math.atan2(xTrue + 0.5 * B, zTrue);
      const tr = Math.atan2(xTrue - 0.5 * B, zTrue);
      const p = recoverFiniteBaselineParallax(tl, tr, B);
      assert.ok(Math.abs(p.depthZ - zTrue) < 1e-12);
      assert.ok(Math.abs(p.lateralX - xTrue) < 1e-12);
      assert.ok(p.gradR > 0);
    }
    assert.throws(() => recoverFiniteBaselineParallax(0.1, 0.2, 1.0), /non-positive disparity/);
  });

  it('retires both legacy 11-boolean regex table and 8-channel word mixer, eliminating meadow->Aho-Corasick and cavern-grass collisions on the full crystal', () => {
    const coreFromDist = fileURLToPath(new URL('../../src/crystalCore.ts', import.meta.url));
    const coreFromTests = fileURLToPath(new URL('../src/crystalCore.ts', import.meta.url));
    const coreSrc = readFileSync(existsSync(coreFromDist) ? coreFromDist : coreFromTests, 'utf8');
    assert.ok(!coreSrc.includes('const isMeadow ='), 'legacy isMeadow regex boolean must be retired');
    assert.ok(!coreSrc.includes('const wantsField ='), 'legacy wantsField whitelist must be retired');

    const s144FromDist = fileURLToPath(new URL('../../src/sphere144Settling.ts', import.meta.url));
    const s144FromTests = fileURLToPath(new URL('../src/sphere144Settling.ts', import.meta.url));
    const s144Src = readFileSync(existsSync(s144FromDist) ? s144FromDist : s144FromTests, 'utf8');
    assert.ok(!s144Src.includes('CHANNEL_BASIS_TERMS'), '8-channel word mixer table must be retired');
    assert.ok(!s144Src.includes('computeContinuousPhysicalChannels'), '8-channel word mixer function must be retired');

    const sovMcryPath = join(REPO, 'dwelling/sovereign-monad.mcry');
    const fndMcryPath = join(REPO, 'app/web/dwelling/founding-crystal.mcry');
    const crystalBytes = existsSync(sovMcryPath) ? readFileSync(sovMcryPath) : readFileSync(fndMcryPath);
    const unpacked = unpackIdentityCrystal(new Uint8Array(crystalBytes)) ?? createFoundingMonadIdentity();
    const identity = ensurePersonalCrystalState(unpacked, '0123456789abcdef');
    const index = buildCrystalGraphIndex(identity);

    // 1. Meadow + stream must recruit botanical/fluid physical laws and refuse Aho-Corasick / COBS stream framers
    const meadow = crystallizeQuery(identity, 'sunlit meadow with wildflowers and a stream', index);
    assert.equal(meadow.projection, 'field');
    assert.ok(meadow.sphere144 && meadow.field);
    assert.equal(meadow.sphere144.wasmLawsExecuted, true);
    assert.ok(meadow.sphere144.wasmPortCalls >= 7);
    assert.equal(meadow.sphere144.leakedBits, 0);
    assert.equal(meadow.sphere144.skyEnabled, true);
    assert.equal(meadow.sphere144.waterEnabled, true);
    assert.equal(meadow.sphere144.coverEnabled, true);
    for (const opId of [...meadow.matchedOperators, ...meadow.sphere144.recruitedOperatorIds]) {
      assert.ok(!opId.includes('aho_corasick'), `refused Aho-Corasick collision: ${opId}`);
      assert.ok(!opId.includes('cobs_crc32c'), `refused COBS stream deframer collision: ${opId}`);
      const fullOp = index.byId.get(opId)?.op;
      assert.equal(
        classifyOperatorDomainClass({
          id: opId,
          domain: fullOp?.domain ?? '',
          name: fullOp?.name ?? opId,
          lawLine: fullOp?.lawLine,
          portPrefix: fullOp?.port?.prefix,
        }).domainClass,
        'physical'
      );
    }
    if (existsSync(sovMcryPath)) {
      assert.ok(meadow.sphere144.nogoodsRecorded >= 1, 'Stallman-Sussman nogood must record stream domain contradiction');
      assert.ok(meadow.sphere144.nogoodPrunedCount >= 1, 'Stallman-Sussman nogood must prune sibling stream framers');
    }

    // 2. Obsidian night cavern must have sky=false, cover=false (zero cavern grass!), water=true, T < 2600 K, recruiting c93 pyro
    const cavern = crystallizeQuery(
      identity,
      'obsidian night cavern with incandescent ember plume and meltwater',
      index
    );
    assert.ok(cavern.sphere144 && cavern.field);
    assert.equal(cavern.sphere144.skyEnabled, false);
    assert.equal(cavern.sphere144.coverEnabled, false, 'zero cavern grass allowed');
    assert.equal(cavern.sphere144.waterEnabled, true);
    assert.ok(cavern.sphere144.planckKelvin < 2600, `expected < 2600 K, got ${cavern.sphere144.planckKelvin}`);
    assert.ok(cavern.sphere144.recruitedOperatorIds.includes('op_c93_continuum_pyro_planck_rte'));

    // 3. Rayleigh fjord & Bismuth cleavage OOD prompts
    const q1 = 'bioluminescent Rayleigh fjord under blackbody basalt fissure';
    const q2 = 'eutectic bismuth cleavage terrace in cold ultraviolet mist';
    const r1 = crystallizeQuery(identity, q1, index);
    const r2 = crystallizeQuery(identity, q2, index);
    assert.ok(r1.field && r1.sphere144 && r2.field && r2.sphere144);
    assert.ok(!r1.sphere144.recruitedOperatorIds.some((id) => id.includes('rcu')));
    assert.equal(r1.sphere144.metrologyGate, 2);
    assert.equal(r2.sphere144.metrologyGate, 2);
    assert.equal(r1.sphere144.daatTriadVerified, true);
    assert.equal(r2.sphere144.daatTriadVerified, true);

    let l1Diff = 0;
    for (let i = 0; i < 96; i++) l1Diff += Math.abs(r1.field.program96[i] - r2.field.program96[i]);
    assert.ok(l1Diff > 4.0, `expected distinct OOD optical programs, got L1 diff ${l1Diff}`);

    const fA = compileCrystalFieldProgram(identity, q1, index);
    const fB = compileCrystalFieldProgram(identity, q1, index);
    assert.deepEqual(Array.from(fA.program96), Array.from(fB.program96));
    assert.equal(fA.program96[15], 1.0, 'engine keeps #000000 circular optical aperture');
  });

  it('negative_control: catches V_BAD rank-1 collapse, 3-arity Borromean coplanar triad (passing all 2-arity checks), negative extinction, and 160/160 Daat20 bit tampers with 0 leaked N5 bits', () => {
    const habit = {
      primaryRgb: [0.3, 0.6, 0.8] as const,
      secondaryRgb: [0.2, 0.4, 0.6] as const,
      accentRgb: [0.9, 0.7, 0.3] as const,
      phaseAngleRad: 0.4,
      dispersionStrength: 0.018,
      surfaceRoughness: 0.035,
    };
    // Build 3 mutually orthogonal unit spectra e0, e1, e2 in R^32
    const e0 = Array.from({ length: 32 }, (_, i) => (i === 0 ? 1 : 0));
    const e1 = Array.from({ length: 32 }, (_, i) => (i === 1 ? 1 : 0));
    const e2 = Array.from({ length: 32 }, (_, i) => (i === 2 ? 1 : 0));
    const coplanar = Array.from({ length: 32 }, (_, i) => (i === 0 || i === 1 ? Math.SQRT1_2 : 0));
    // Verify mathematical property: coplanar passes ALL 2-arity checks (cos^2 = 0.50 <= 0.72), yet det(G_3) == 0!
    assert.ok(computeBorromeanTriadGramDet(e0, e1, coplanar) < 1e-12);
    assert.ok(Math.abs(computeBorromeanTriadGramDet(e0, e1, e2) - 1.0) < 1e-12);

    const laws: Sphere144CandidateLaw[] = [
      { id: 'op_rad_planck', domain: 'optics-radiometry', name: 'Planck radiative law', spectrum32: e0, score: 2.0, tokens: new Set(['planck', 'blackbody']) },
      { id: 'op_fluid_fresnel', domain: 'fluid-capillary', name: 'Fresnel fluid meniscus', spectrum32: e1, score: 1.8, tokens: new Set(['fjord', 'fresnel', 'water']) },
      { id: 'op_cryst_wulff', domain: 'crystal-equilibrium-shape', name: 'Wulff cleavage habit', spectrum32: e2, score: 1.6, tokens: new Set(['basalt', 'wulff', 'cleavage']) },
    ];
    const mobius = {
      stiefelWhitneyW1: 1 as const,
      orientableFrustration: 0.4865,
      doubleCover4PiFrustration: 0,
      opposingLinks: 1,
    };
    const spec = Array.from({ length: 32 }, (_, i) => Math.sin(0.41 * (i + 1)));

    const withTraps = settle144SphereFieldProgram(
      'bioluminescent fjord under blackbody basalt fissure',
      habit,
      spec,
      laws,
      mobius,
      {
        promptTokens: ['bioluminescent', 'fjord', 'blackbody', 'basalt', 'fissure'],
        injectVBad: true,
        injectCoplanarTriad: true,
      }
    );
    assert.equal(withTraps.vBadRejected, true);
    assert.ok(withTraps.borromeanTriadRejections >= 1, '3-arity Daat check must reject coplanar triad');
    assert.equal(withTraps.leakedBits, 0);
    assert.ok(withTraps.n5Rollbacks >= 2);
    assert.deepEqual(withTraps.recruitedOperatorIds, ['op_rad_planck', 'op_fluid_fresnel', 'op_cryst_wulff']);
    assert.equal(withTraps.daatTriadVerified, true);
    assert.ok(withTraps.daat20Witness && withTraps.daat20Witness.byteLength === 20);

    // Exhaustive 160/160 single-bit tamper rejection on Da'at20 Borromean witness
    let tamperedRejected = 0;
    for (let bit = 0; bit < 160; bit++) {
      const altered = new Uint8Array(withTraps.daat20Witness!);
      altered[bit >>> 3] ^= 1 << (bit & 7);
      if (!verifyDaat20Triad(altered)) tamperedRejected++;
    }
    assert.equal(tamperedRejected, 160, '160/160 bit flips on Daat20 triad seal must be refused');

    const negExt = settle144SphereFieldProgram(
      'corrupted negative extinction probe',
      habit,
      spec,
      [makeSyntheticLaw('op_a', 'optics-radiometry', 0.25, ['planck']), makeSyntheticLaw('op_b', 'fluid-capillary', 1.17, ['water'])],
      mobius,
      { promptTokens: ['corrupted', 'extinction'], injectNegativeExtinction: true }
    );
    assert.equal(negExt.metrologyGate, 0, 'negative_control: negative Beer-Lambert extinction must fail gate');
    assert.equal(negExt.leakedBits, 0);

    // Backward-compatible 20-feature recursiveController ABI + 22-feature pre-attempt extension
    assert.equal(SETTLING_FEATURE_COUNT, 20);
    assert.equal(SETTLING_EXTENDED_FEATURE_COUNT, 22);
    const dummyProblem: SettlingProblem = {
      kind: 3,
      label: 'multi-clause-probe',
      size: 0.5,
      maxRetries: 2,
      maxDeepens: 1,
      callWorkBound: 10,
      sphere144ResonanceQ8: 180,
      clauseCoverageGapQ8: 164,
      first: () => ({ key: 'a', gate: 1, logp: -1, work: 5, calls: 1, via: 'first' }),
      retry: () => ({ key: 'a', gate: 1, logp: -1, work: 5, calls: 1, via: 'retry' }),
      deepen: () => ({ key: 'a', gate: 1, logp: -1, work: 5, calls: 1, via: 'deepen' }),
      split: () => ({
        next: (r) =>
          r.length === 0
            ? {
                kind: 4,
                label: 'part-0',
                size: 0.25,
                maxRetries: 0,
                maxDeepens: 0,
                callWorkBound: 5,
                first: () => ({ key: 'ok', gate: 2, logp: 0, work: 3, calls: 1, via: 'first' }),
                retry: () => ({ key: 'ok', gate: 2, logp: 0, work: 3, calls: 1, via: 'retry' }),
                deepen: () => ({ key: 'ok', gate: 2, logp: 0, work: 3, calls: 1, via: 'deepen' }),
                split: () => null,
              }
            : null,
        combine: (r) => (r.length === 1 && r[0].settled ? { key: 'ok', gate: 2, logp: 0, work: 0, calls: 0, via: 'split' } : null),
      }),
    };
    const st = settle(dummyProblem, {
      decide: (s, allowed) => {
        assert.equal(settlingFeatures(s).length, 20);
        const ext = settlingFeaturesWithPreAttempt(s);
        assert.equal(ext.length, 22);
        if (s.depth === 0) {
          assert.equal(ext[20], 180);
          assert.equal(ext[21], 164);
        }
        return handRule(s, allowed);
      },
      budget: newBudget(100),
      decideFirst: true,
    });
    assert.equal(st.settled, true);
    assert.equal(st.actions[0], 'split', 'pre-attempt high clauseCoverageGapQ8 must split immediately before wasting first()');

    // Physical monotonicity checks via WASM law ports
    const cool = planckRgbFromKelvin(2200);
    const hot = planckRgbFromKelvin(9000);
    assert.ok(hot[2] / hot[0] > cool[2] / cool[0]);
    const tNear = beerLambertRgb([0.4, 0.2, 0.1], 0.5);
    const tFar = beerLambertRgb([0.4, 0.2, 0.1], 2.5);
    assert.ok(tFar[0] < tNear[0] && tFar[1] < tNear[1] && tFar[2] < tNear[2]);
    assert.equal(getSoftspaceLawsStatus().backend, 'wasm');
    assert.ok(sealDaat20Triad(['a', 'b', 'c'], 0.5, 42).byteLength === 20);
    assert.ok(probeSphere144PreAttempt(spec, laws, ['fjord', 'unseen']).clauseCoverageGap > 0);
    const exc = project144SphereExcitation(spec);
    assert.equal(zeckendorf144Decode(exc.zeckendorfCode10), exc.nodeIndex);
  });
});
