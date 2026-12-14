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
  buildCrystalGraphIndex,
  composeGeodesicChain,
  evaluateTetrahedralMeasure,
  synthesizeExecutableProgram,
} from '../src/crystalCore.js';
import { unpackIdentityCrystal } from '../src/monadPathways.js';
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

  it('seals 402 operators (348 silicon-verified) with >= 52 growth capsules carrying lawLine & composition ports and 99.99%+ tetrahedral balance', () => {
    const ops = identity.crystal?.operators ?? [];
    assert.ok(ops.length >= 402, `expected >= 402 operators, got ${ops.length}`);
    const execCount = ops.filter((o) => o.execVerified).length;
    assert.ok(execCount >= 348, `expected >= 348 exec-verified operators, got ${execCount}`);
    const ported = ops.filter((o) => o.port && typeof o.lawLine === 'string' && o.lawLine.length >= 8);
    assert.ok(ported.length >= 52, `expected >= 52 Cycle 81-91 ported growth capsules, got ${ported.length}`);
    const twins = identity.crystal?.twinningPlanes ?? [];
    assert.ok(twins.length >= 430, `expected >= 430 twinning planes, got ${twins.length}`);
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
});
