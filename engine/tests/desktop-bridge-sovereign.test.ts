// End-to-end verification of the local desktop bridge (app/aquarius-computer.mjs + app/sovereign-store.mjs):
//
//   (a) Eliminates full-file JSON rewrites on hot local turns: cold-start one-time import of a legacy
//       monad-identity.json without rewriting it, hot turns across /api/dwelling/* performing 0 full-JSON
//       disk rewrites via in-RAM cached MonadIdentity + O(changed) sparse SovereignVaultFile commits,
//       exact state & vaultSealHex preservation across restart, and opt-in explicit JSON export.
//   (b) Zero-JSON binary HWM1-SL2 + T-N2 loopback endpoint (POST /api/local-softspace/hwm1):
//       verified 88 B SsHwm1Sl2_88 + 20 B Da'at-20 responses, bit-exact involutory T-N2 XOR + SL(2)
//       reversibility across t < 0, and 100% fail-closed HTTP 400 rejection across every single-bit
//       altered probe (negative_control) with zero cavity mutation.
//   (c) Paired interleaved benchmark comparing legacy full-JSON disk rewrite path vs in-RAM sparse
//       overlay commits and binary HWM1-SL2 loopback.

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CANONICAL_CRYSTAL_SCHEMA,
  crystallizeWorkshopTurn,
  describeCrystalImage,
  ensurePersonalCrystalState,
  overlayRecordDigest,
  type CanonicalCrystalRelease,
  type CrystallizedOperator,
} from '../src/crystalMorphology.js';
import {
  DAAT20_BYTES,
  HWM1_SL2_BYTES,
  MAGIC_HWM1,
  packTunnelN2,
  readDaat20,
  readHwm1Sl2,
  stepHwm1Sl2,
  verifyDaat20,
  verifyHwm1Sl2,
} from '../src/highwayman.js';
import {
  computeIdentityVaultSeal,
  createFoundingMonadIdentity,
  packIdentityCrystal,
  unpackIdentityCrystal,
  type MonadIdentity,
} from '../src/monadPathways.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const APP = join(REPO, 'app', 'aquarius-computer.mjs');

const sha256Hex = (b: Uint8Array | Buffer): string => createHash('sha256').update(b).digest('hex');
const sha256Bytes = (b: Uint8Array | Buffer): Uint8Array => {
  const d = createHash('sha256').update(b).digest();
  return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
};

function makeOperator(index: number): CrystallizedOperator {
  const id = `op-softspace-bench-${String(index).padStart(3, '0')}`;
  const law = `reversible lattice operator ${index} preserving symplectic invariant across local tiles`;
  return {
    id,
    name: `operator ${index}`,
    domain: 'numerics',
    sourceLanguage: 'c11',
    u32Spectrum: Array.from({ length: 32 }, (_, k) => Number((((index * 17 + k * 13) % 97) / 97).toFixed(4))),
    symbolsCount: 4,
    reversibleRatio: 1,
    lawSummary: law,
    verifiedInN5: true,
    execVerified: true,
    aqssSealHex: overlayRecordDigest(`${id}|${law}`),
  };
}

function buildBenchCanonical(operatorCount: number): {
  identity: MonadIdentity;
  image: Uint8Array;
  release: CanonicalCrystalRelease;
} {
  let id = ensurePersonalCrystalState(createFoundingMonadIdentity('softspace-bench-canonical'), '0011223344556677');
  const ops = Array.from({ length: operatorCount }, (_, i) => makeOperator(i));
  id = {
    ...id,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    epoch: 40,
    crystal: { ...id.crystal!, operators: ops },
  };
  for (const p of id.pathways) p.updatedAt = '2026-12-01T00:00:00.000Z';
  const { vaultSealHex: _drop, ...rest } = id;
  const image = packIdentityCrystal({ ...rest, vaultSealHex: computeIdentityVaultSeal(rest) });
  const d = describeCrystalImage(image)!;
  return {
    identity: unpackIdentityCrystal(image)!,
    image,
    release: {
      schema: CANONICAL_CRYSTAL_SCHEMA,
      release: 1,
      sha256: sha256Hex(image),
      bytes: image.length,
      epoch: d.epoch,
      payloadBytes: d.payloadBytes,
      imageDigest: d.imageDigest,
    },
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function buildDirectHwm1OpFrame(
  prevWaveEnv: Uint8Array,
  opCode: number,
  flags: number,
  arg0: number,
  arg1: number,
  sipKey: Uint8Array,
  k0: bigint,
  k1: bigint,
  xorDelta?: { dlo: bigint; dhi: bigint },
): { frame: Uint8Array; reqWaveEnv: Uint8Array } {
  const opPayload = new Uint8Array(xorDelta ? 32 : 16);
  const ov = new DataView(opPayload.buffer);
  ov.setUint32(0, opCode >>> 0, true);
  ov.setUint32(4, flags >>> 0, true);
  ov.setUint32(8, arg0 >>> 0, true);
  ov.setUint32(12, arg1 >>> 0, true);
  if (xorDelta) {
    ov.setBigUint64(16, xorDelta.dlo, true);
    ov.setBigUint64(24, xorDelta.dhi, true);
  }
  const digest = sha256Bytes(opPayload);
  const reqWaveEnv = stepHwm1Sl2(prevWaveEnv, (flags & 1) === 0, sipKey, k0, k1, digest);
  const frame = new Uint8Array(HWM1_SL2_BYTES + opPayload.length);
  frame.set(reqWaveEnv, 0);
  frame.set(opPayload, HWM1_SL2_BYTES);
  return { frame, reqWaveEnv };
}

describe('desktop softspace bridge: sparse sovereign overlay + zero-JSON binary HWM1 loopback', { timeout: 180_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), 'softspace-desktop-bridge-'));
  const webDir = join(root, 'web');
  const dataDir = join(root, 'data');
  const legacyJsonPath = join(dataDir, 'monad-identity.json');
  const canonical = buildBenchCanonical(384);

  let app: ChildProcess | null = null;
  let base = '';
  let legacyBaselineSha = '';
  let legacyBaselineMtimeMs = 0;

  const startApp = async (extraArgs: string[] = []): Promise<void> => {
    const child = spawn(
      process.execPath,
      [APP, '--no-open', '--port', '0', '--web', webDir, '--data', dataDir, '--upstream', 'off', ...extraArgs],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    app = child;
    base = await new Promise<string>((resolveUrl, reject) => {
      let out = '';
      let err = '';
      const timer = setTimeout(() => reject(new Error(`desktop bridge did not start: ${out} ${err}`)), 30_000);
      child.stdout!.on('data', (d: Buffer) => {
        out += d.toString('utf8');
        const m = out.match(/ on (http:\/\/127\.0\.0\.1:\d+)\//);
        if (m) {
          clearTimeout(timer);
          resolveUrl(m[1]);
        }
      });
      child.stderr!.on('data', (d: Buffer) => {
        err += d.toString('utf8');
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`desktop bridge exited with ${code}: ${err}`));
      });
    });
  };

  const stopApp = async (): Promise<void> => {
    const child = app;
    app = null;
    if (!child || child.exitCode !== null) return;
    await new Promise<void>((done) => {
      child.once('exit', () => done());
      child.kill('SIGTERM');
    });
  };

  const jsonReq = async (path: string, init?: RequestInit): Promise<{ status: number; body: any }> => {
    const res = await fetch(base + path, init);
    return { status: res.status, body: await res.json() };
  };

  before(async () => {
    mkdirSync(join(webDir, 'dwelling'), { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>aquarius computer</title><div id="root"></div>');
    writeFileSync(join(webDir, 'dwelling', 'canonical.json'), JSON.stringify(canonical.release));
    writeFileSync(join(webDir, 'dwelling', 'founding-crystal.mcry'), canonical.image);

    // Seed a legacy monad-identity.json with a distinct pre-existing personal pathway to verify
    // backward-compatible one-time cold-start import without ever rewriting the legacy file on hot turns.
    const legacySeedTurn = crystallizeWorkshopTurn(canonical.identity, {
      visitorModel: 'legacy-seed',
      domain: 'geometry',
      prompt: 'legacy seed pathway preservation check',
      response: 'toroidal phase conservation imported once from legacy json into sparse overlay vault',
    });
    writeFileSync(legacyJsonPath, `${JSON.stringify(legacySeedTurn.identity, null, 2)}\n`, 'utf8');
    legacyBaselineSha = sha256Hex(readFileSync(legacyJsonPath));
    legacyBaselineMtimeMs = statSync(legacyJsonPath).mtimeMs;

    await startApp();
  });

  after(async () => {
    await stopApp();
    rmSync(root, { recursive: true, force: true });
  });

  it('(a) imports legacy JSON once, performs 0 full-JSON rewrites on hot turns, and preserves exact state across restart', async () => {
    // Verify legacy cold-start import landed in RAM + sparse overlay without rewriting legacy JSON.
    const initialId = await jsonReq('/api/dwelling/identity');
    assert.equal(initialId.status, 200);
    assert.equal(initialId.body.schema, 'plato.monad.identity.v1');
    assert.ok(initialId.body.crystal.monolayers >= 1, 'legacy monolayer state imported');

    const status0 = await jsonReq('/api/local-softspace/bridge-status');
    assert.equal(status0.status, 200);
    assert.equal(status0.body.persistence.legacyJsonImports, 1);
    assert.equal(status0.body.persistence.fullJsonRewrites, 0);

    // Execute a sequence of hot local turns across multiple endpoints.
    const cryst = await jsonReq('/api/dwelling/crystallize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        visitorModel: 'local-bench',
        domain: 'physics',
        prompt: 'softspace sparse overlay commit verification',
        response: 'incremental positional carrier sync avoids rewriting multi-megabyte json snapshots',
      }),
    });
    assert.equal(cryst.status, 200);
    assert.equal(cryst.body.ok, true);

    const immerse = await jsonReq('/api/dwelling/immerse', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        activityId: 'studio-form-01',
        response: 'reversible local lattice wavefronts with exact rewind',
        sessionIndex: 1,
      }),
    });
    assert.equal(immerse.status, 200);
    assert.equal(immerse.body.ok, true);

    const evalRes = await jsonReq('/api/dwelling/evaluate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        probeId: 'eval-s0-01',
        response: 'conservation law with zero irreversible entropy drift across reversible steps',
        model: 'local-candidate',
      }),
    });
    assert.equal(evalRes.status, 200);

    const learnRes = await jsonReq('/api/dwelling/learn', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topic: 'symplectic softspace cavity' }),
    });
    assert.equal(learnRes.status, 200);
    assert.equal(learnRes.body.ok, true);

    const coordRes = await jsonReq('/api/dwelling/coordinate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(coordRes.status, 200);
    assert.equal(coordRes.body.ok, true);

    const transRes = await jsonReq('/api/dwelling/transcompile', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'agent',
        prompt: 'compile reversible accumulator',
        sourceCode: 'int add_one(int x) { return x + 1; }',
        targetLanguage: 'c11',
      }),
    });
    assert.equal(transRes.status, 200);

    // Check hot-turn persistence invariants: 0 full-JSON rewrites, legacy JSON completely untouched on disk.
    const statusAfterTurns = await jsonReq('/api/local-softspace/bridge-status');
    assert.equal(statusAfterTurns.body.persistence.fullJsonRewrites, 0);
    assert.ok(statusAfterTurns.body.persistence.sparseCommits >= 5, `expected >= 5 sparse commits, got ${statusAfterTurns.body.persistence.sparseCommits}`);
    assert.ok(statusAfterTurns.body.persistence.inRamCacheHits >= 1);
    assert.equal(sha256Hex(readFileSync(legacyJsonPath)), legacyBaselineSha, 'legacy JSON bytes unchanged');
    assert.equal(statSync(legacyJsonPath).mtimeMs, legacyBaselineMtimeMs, 'legacy JSON mtime unchanged');

    const beforeRestart = await jsonReq('/api/dwelling/identity');
    assert.equal(beforeRestart.status, 200);

    // Restart the desktop bridge against the same sovereign dataDir and verify bit-exact state preservation.
    await stopApp();
    await startApp();

    const afterRestart = await jsonReq('/api/dwelling/identity');
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.body.vaultSealHex, beforeRestart.body.vaultSealHex, 'vaultSealHex preserved across restart');
    assert.equal(afterRestart.body.epoch, beforeRestart.body.epoch, 'epoch preserved across restart');
    assert.equal(afterRestart.body.totalImprints, beforeRestart.body.totalImprints, 'totalImprints preserved across restart');
    assert.equal(afterRestart.body.pathways.length, beforeRestart.body.pathways.length, 'pathway count preserved across restart');
    assert.equal(afterRestart.body.crystal.monolayers, beforeRestart.body.crystal.monolayers, 'monolayers preserved across restart');

    const statusAfterRestart = await jsonReq('/api/local-softspace/bridge-status');
    assert.equal(statusAfterRestart.body.persistence.legacyJsonImports, 0, 'second boot uses sparse overlay directly without re-importing legacy JSON');
    assert.equal(statusAfterRestart.body.persistence.fullJsonRewrites, 0);

    // Explicit opt-in export writes a JSON snapshot only when explicitly invoked.
    const exportRes = await jsonReq('/api/dwelling/identity/export', { method: 'POST' });
    assert.equal(exportRes.status, 200);
    assert.equal(exportRes.body.ok, true);
    assert.equal(exportRes.body.vaultSealHex, afterRestart.body.vaultSealHex);
    assert.ok(existsSync(join(dataDir, 'monad-identity.export.json')));
    const statusAfterExport = await jsonReq('/api/local-softspace/bridge-status');
    assert.equal(statusAfterExport.body.persistence.explicitJsonExports, 1);
    assert.equal(statusAfterExport.body.persistence.fullJsonRewrites, 0);
  });

  it('(b) binary /api/local-softspace/hwm1 verifies HWM1-SL2 + Da\'at-20, rewinds involutorily across t < 0, and rejects 100% of single-bit altered requests', async () => {
    const sessRes = await fetch(`${base}/api/local-softspace/hwm1`);
    assert.equal(sessRes.status, 200);
    assert.equal(sessRes.headers.get('content-type'), 'application/octet-stream');
    const sess = new Uint8Array(await sessRes.arrayBuffer());
    assert.equal(sess.length, 48 + HWM1_SL2_BYTES);

    const sdv = new DataView(sess.buffer, sess.byteOffset, sess.byteLength);
    assert.equal(sdv.getUint32(0, true), MAGIC_HWM1);
    const particles = sdv.getUint32(4, true);
    assert.equal(particles, 4096);
    const sipKey = sess.slice(8, 24);
    const k0 = sdv.getBigUint64(24, true);
    const k1 = sdv.getBigUint64(32, true);
    let waveEnv = sess.slice(48, 48 + HWM1_SL2_BYTES);
    assert.equal(verifyHwm1Sl2(waveEnv, sipKey, k0, k1), true);
    const root0 = readHwm1Sl2(waveEnv)!.stateRoot;

    // 1. Canonical T-N2 sparse XOR delta round-trip (4 modified particles out of 4096).
    const baseSlab = new Uint8Array(particles * 16);
    const curSlab = baseSlab.slice();
    for (const pIdx of [3, 97, 1024, 4095]) {
      curSlab[pIdx * 16] ^= 0x5a;
      curSlab[pIdx * 16 + 7] ^= 0xa5;
      curSlab[pIdx * 16 + 15] ^= 0x3c;
    }
    const tn2Fwd = packTunnelN2(baseSlab, curSlab, 0n, 11, waveEnv, sipKey, k0, k1);
    assert.equal(tn2Fwd.deltaCount, 4);

    const fwdRes = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(tn2Fwd.packet),
    });
    assert.equal(fwdRes.status, 200);
    assert.equal(fwdRes.headers.get('content-type'), 'application/octet-stream');
    const fwdReply = new Uint8Array(await fwdRes.arrayBuffer());
    assert.equal(fwdReply.length, HWM1_SL2_BYTES + DAAT20_BYTES);
    const fwdEnv = fwdReply.subarray(0, HWM1_SL2_BYTES);
    const fwdDaat = fwdReply.subarray(HWM1_SL2_BYTES);
    assert.equal(verifyHwm1Sl2(fwdEnv, sipKey, k0, k1), true);
    assert.equal(verifyDaat20(fwdDaat, k0, k1), true);
    const fwdFields = readHwm1Sl2(fwdEnv)!;
    const fwdDaatFields = readDaat20(fwdDaat)!;
    assert.equal(fwdDaatFields.refId, 11);
    assert.equal(fwdDaatFields.relCode, 4);
    assert.notDeepEqual(fwdFields.stateRoot, root0, 'cavity stateRoot updates after T-N2 delta');

    // Involutory T-N2 rollback: applying the same XOR deltas again restores root0 bit-for-bit.
    const tn2Rev = packTunnelN2(baseSlab, curSlab, 1n, 11, fwdEnv, sipKey, k0, k1);
    const revRes = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(tn2Rev.packet),
    });
    assert.equal(revRes.status, 200);
    const revReply = new Uint8Array(await revRes.arrayBuffer());
    const revEnv = revReply.subarray(0, HWM1_SL2_BYTES);
    assert.equal(verifyHwm1Sl2(revEnv, sipKey, k0, k1), true);
    assert.equal(verifyDaat20(revReply.subarray(HWM1_SL2_BYTES), k0, k1), true);
    assert.deepEqual(readHwm1Sl2(revEnv)!.stateRoot, root0, 'involutory T-N2 XOR restores cavity stateRoot bit-for-bit');
    waveEnv = revEnv.slice();

    // 2. Direct 88 B SsHwm1Sl2_88 + binary op frames (XOR particle + reverse across t < 0).
    const beforeOpFields = readHwm1Sl2(waveEnv)!;
    const xorFwd = buildDirectHwm1OpFrame(waveEnv, 2, 0, 42, 0, sipKey, k0, k1, {
      dlo: 0x0123456789abcdefn,
      dhi: 0xfedcba9876543210n,
    });
    const opFwdRes = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(xorFwd.frame),
    });
    assert.equal(opFwdRes.status, 200);
    const opFwdReply = new Uint8Array(await opFwdRes.arrayBuffer());
    assert.equal(opFwdReply.length, HWM1_SL2_BYTES + DAAT20_BYTES);
    assert.equal(verifyHwm1Sl2(opFwdReply.subarray(0, HWM1_SL2_BYTES), sipKey, k0, k1), true);
    assert.equal(verifyDaat20(opFwdReply.subarray(HWM1_SL2_BYTES), k0, k1), true);
    assert.notDeepEqual(readHwm1Sl2(opFwdReply.subarray(0, HWM1_SL2_BYTES))!.stateRoot, root0);

    // Reverse XOR particle + reverse SL(2) step back to exact (q, p, signedEpoch, stateRoot).
    const xorRev = buildDirectHwm1OpFrame(opFwdReply.subarray(0, HWM1_SL2_BYTES), 2, 1, 42, 0, sipKey, k0, k1, {
      dlo: 0x0123456789abcdefn,
      dhi: 0xfedcba9876543210n,
    });
    const opRevRes = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(xorRev.frame),
    });
    assert.equal(opRevRes.status, 200);
    const opRevReply = new Uint8Array(await opRevRes.arrayBuffer());
    const restoredFields = readHwm1Sl2(opRevReply.subarray(0, HWM1_SL2_BYTES))!;
    assert.deepEqual(restoredFields.stateRoot, root0);
    assert.equal(restoredFields.signedEpoch, beforeOpFields.signedEpoch);
    assert.equal(restoredFields.sl2Q, beforeOpFields.sl2Q);
    assert.equal(restoredFields.sl2P, beforeOpFields.sl2P);
    waveEnv = opRevReply.subarray(0, HWM1_SL2_BYTES).slice();

    // Reverse SL(2) past t = 0 into t < 0 using OP_STEP_SL2 (opCode = 3, flags = 1).
    let negEnv = waveEnv;
    for (let i = 0; i < 6; i++) {
      const stepNeg = buildDirectHwm1OpFrame(negEnv, 3, 1, 0, i, sipKey, k0, k1);
      const r = await fetch(`${base}/api/local-softspace/hwm1`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: Buffer.from(stepNeg.frame),
      });
      assert.equal(r.status, 200);
      const b = new Uint8Array(await r.arrayBuffer());
      assert.equal(verifyHwm1Sl2(b.subarray(0, HWM1_SL2_BYTES), sipKey, k0, k1), true);
      negEnv = b.subarray(0, HWM1_SL2_BYTES).slice();
    }
    assert.ok(readHwm1Sl2(negEnv)!.signedEpoch < 0, 'SL(2) signedEpoch traversed into t < 0');
    waveEnv = negEnv;

    // 3. negative_control: 100% single-bit altered rejection on BOTH T-N2 and direct HWM1-SL2 frames.
    const singleDeltaSlab = baseSlab.slice();
    singleDeltaSlab[16] ^= 0x77;
    const validTn2 = packTunnelN2(baseSlab, singleDeltaSlab, 2n, 5, waveEnv, sipKey, k0, k1).packet;
    const validDirect = buildDirectHwm1OpFrame(waveEnv, 2, 0, 1, 0, sipKey, k0, k1, {
      dlo: 0x1111222233334444n,
      dhi: 0x5555666677778888n,
    }).frame;

    const assertEverySingleBitRejected = async (validFrame: Uint8Array, label: string): Promise<number> => {
      const totalBits = validFrame.length * 8;
      let rejected = 0;
      const batchSize = 32;
      for (let start = 0; start < totalBits; start += batchSize) {
        const end = Math.min(totalBits, start + batchSize);
        const batch: Promise<void>[] = [];
        for (let bit = start; bit < end; bit++) {
          const altered = validFrame.slice();
          altered[bit >> 3] ^= 1 << (bit & 7);
          batch.push(
            fetch(`${base}/api/local-softspace/hwm1`, {
              method: 'POST',
              headers: { 'content-type': 'application/octet-stream' },
              body: Buffer.from(altered),
            }).then(async (res) => {
              const body = new Uint8Array(await res.arrayBuffer());
              if (res.status === 400 && res.headers.get('content-type') === 'application/octet-stream' && body.length === 4) {
                rejected++;
              }
            }),
          );
        }
        await Promise.all(batch);
      }
      assert.equal(rejected, totalBits, `${label}: expected ${totalBits}/${totalBits} single-bit altered frames rejected with 400, got ${rejected}`);
      return totalBits;
    };

    const tn2Bits = await assertEverySingleBitRejected(validTn2, 'T-N2');
    const directBits = await assertEverySingleBitRejected(validDirect, 'HWM1-SL2+Op');

    // Additional negative controls: wrong content-type, truncated body, unknown magic.
    const badCt = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: Buffer.from(validTn2),
    });
    assert.equal(badCt.status, 400);

    const shortBody = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(validDirect.subarray(0, 40)),
    });
    assert.equal(shortBody.status, 400);

    // Probe cavity after all altered requests: cavity stateRoot must remain bit-exact root0!
    const probe = buildDirectHwm1OpFrame(waveEnv, 1, 0, 99, 0, sipKey, k0, k1);
    const probeRes = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from(probe.frame),
    });
    assert.equal(probeRes.status, 200);
    const probeReply = new Uint8Array(await probeRes.arrayBuffer());
    assert.deepEqual(readHwm1Sl2(probeReply.subarray(0, HWM1_SL2_BYTES))!.stateRoot, root0, 'cavity untouched by all altered requests');

    const st = await jsonReq('/api/local-softspace/bridge-status');
    assert.equal(st.body.hwm1.jsonSerializationCalls, 0);
    assert.ok(st.body.hwm1.framesRejected >= tn2Bits + directBits + 2);
  });

  it('(c) paired interleaved benchmark: in-RAM sparse overlay + binary HWM1 bridge vs legacy full-JSON disk rewrites', async () => {
    const benchDir = mkdtempSync(join(tmpdir(), 'softspace-bridge-bench-'));
    const oldJsonPath = join(benchDir, 'legacy-monad-identity.json');
    try {
      // Load the real bundled founding crystal (matching actual desktop production identity size, ~3.3 MB JSON)
      // when present, falling back to a populated synthetic crystal of comparable multi-MB size.
      const bundledCrystalPath = join(REPO, 'app', 'web', 'dwelling', 'founding-crystal.mcry');
      const seededBig: MonadIdentity = existsSync(bundledCrystalPath)
        ? ensurePersonalCrystalState(unpackIdentityCrystal(new Uint8Array(readFileSync(bundledCrystalPath)))!)
        : {
            ...((await jsonReq('/api/dwelling/identity')).body as MonadIdentity),
            crystal: {
              ...((await jsonReq('/api/dwelling/identity')).body as MonadIdentity).crystal!,
              operators: Array.from({ length: 3000 }, (_, i) => makeOperator(i)),
            },
          };
      const initialJsonText = `${JSON.stringify(seededBig, null, 2)}\n`;
      writeFileSync(oldJsonPath, initialJsonText, 'utf8');
      const fullJsonBytes = Buffer.byteLength(initialJsonText, 'utf8');
      assert.ok(fullJsonBytes >= 2_500_000, `expected realistic multi-MB legacy JSON, got ${fullJsonBytes} B`);

      // Bootstrap HWM1 binary session for paired binary loopback measurements.
      const sess = new Uint8Array(await (await fetch(`${base}/api/local-softspace/hwm1`)).arrayBuffer());
      const sdv = new DataView(sess.buffer, sess.byteOffset, sess.byteLength);
      const particles = sdv.getUint32(4, true);
      const sipKey = sess.slice(8, 24);
      const k0 = sdv.getBigUint64(24, true);
      const k1 = sdv.getBigUint64(32, true);
      let waveEnv = sess.slice(48, 48 + HWM1_SL2_BYTES);
      const baseSlab = new Uint8Array(particles * 16);

      const statusBefore = await jsonReq('/api/local-softspace/bridge-status');
      const sparseBytesBefore = statusBefore.body.persistence.sparseBytesWritten as number;

      const N = 12;
      const oldMs: number[] = [];
      const newSparseMs: number[] = [];
      const newHwm1Ms: number[] = [];
      let oldDiskBytesTotal = 0;
      let hwm1WireBytesTotal = 0;

      const runOldFullJson = (i: number): number => {
        const t0 = performance.now();
        const loaded = JSON.parse(readFileSync(oldJsonPath, 'utf8')) as MonadIdentity;
        const turn = crystallizeWorkshopTurn(loaded, {
          visitorModel: 'bench-old',
          domain: 'numerics',
          prompt: `bench turn ${i}`,
          response: `legacy full json rewrite iteration ${i}`,
        });
        const serialized = `${JSON.stringify(turn.identity, null, 2)}\n`;
        writeFileSync(oldJsonPath, serialized, 'utf8');
        oldDiskBytesTotal += Buffer.byteLength(serialized, 'utf8');
        return performance.now() - t0;
      };

      const runNewSparseOverlay = async (i: number): Promise<number> => {
        const t0 = performance.now();
        const res = await fetch(`${base}/api/dwelling/crystallize`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            visitorModel: 'bench-new',
            domain: 'numerics',
            prompt: `bench turn ${i}`,
            response: `in-ram sparse overlay commit iteration ${i}`,
          }),
        });
        assert.equal(res.status, 200);
        await res.json();
        return performance.now() - t0;
      };

      const runNewBinaryHwm1 = async (i: number): Promise<number> => {
        const curSlab = baseSlab.slice();
        curSlab[(i * 16) % curSlab.length] ^= (i + 1) & 0xff;
        const { packet } = packTunnelN2(baseSlab, curSlab, BigInt(i), i, waveEnv, sipKey, k0, k1);
        const t0 = performance.now();
        const res = await fetch(`${base}/api/local-softspace/hwm1`, {
          method: 'POST',
          headers: { 'content-type': 'application/octet-stream' },
          body: Buffer.from(packet),
        });
        assert.equal(res.status, 200);
        const reply = new Uint8Array(await res.arrayBuffer());
        assert.equal(reply.length, HWM1_SL2_BYTES + DAAT20_BYTES);
        assert.equal(verifyHwm1Sl2(reply.subarray(0, HWM1_SL2_BYTES), sipKey, k0, k1), true);
        assert.equal(verifyDaat20(reply.subarray(HWM1_SL2_BYTES), k0, k1), true);
        const dt = performance.now() - t0;
        waveEnv = reply.subarray(0, HWM1_SL2_BYTES).slice();
        hwm1WireBytesTotal += packet.length + reply.length;
        return dt;
      };

      // Warmup (1 iteration each) before paired interleaved timing.
      runOldFullJson(999);
      await runNewSparseOverlay(999);
      await runNewBinaryHwm1(999);
      oldDiskBytesTotal = 0;
      hwm1WireBytesTotal = 0;
      const sparseAfterWarmup = (await jsonReq('/api/local-softspace/bridge-status')).body.persistence.sparseBytesWritten as number;

      // Paired interleaved execution (alternating order per iteration to neutralize drift).
      for (let i = 0; i < N; i++) {
        if (i % 2 === 0) {
          oldMs.push(runOldFullJson(i));
          newSparseMs.push(await runNewSparseOverlay(i));
          newHwm1Ms.push(await runNewBinaryHwm1(i));
        } else {
          newHwm1Ms.push(await runNewBinaryHwm1(i));
          newSparseMs.push(await runNewSparseOverlay(i));
          oldMs.push(runOldFullJson(i));
        }
      }

      const statusAfter = await jsonReq('/api/local-softspace/bridge-status');
      const sparseDiskBytesTotal = (statusAfter.body.persistence.sparseBytesWritten as number) - sparseAfterWarmup;
      assert.equal(statusAfter.body.persistence.fullJsonRewrites, 0);
      assert.ok(sparseAfterWarmup >= sparseBytesBefore);

      const p50Old = median(oldMs);
      const p50Sparse = median(newSparseMs);
      const p50Hwm1 = median(newHwm1Ms);
      const oldBytesPerTurn = Math.round(oldDiskBytesTotal / N);
      const sparseBytesPerTurn = Math.round(sparseDiskBytesTotal / N);
      const hwm1WirePerTurn = Math.round(hwm1WireBytesTotal / N);
      const diskReductionX = oldBytesPerTurn / Math.max(1, sparseBytesPerTurn);
      const sparseSpeedupX = p50Old / Math.max(0.001, p50Sparse);
      const hwm1SpeedupX = p50Old / Math.max(0.001, p50Hwm1);

      console.log(
        `[desktop-bridge-bench] N=${N} paired interleaved | ` +
          `old full-JSON: p50=${p50Old.toFixed(2)} ms (${oldBytesPerTurn} B/turn disk) | ` +
          `new sparse overlay: p50=${p50Sparse.toFixed(2)} ms (${sparseBytesPerTurn} B/turn disk, ${sparseSpeedupX.toFixed(1)}x faster, ${diskReductionX.toFixed(1)}x less disk I/O) | ` +
          `new binary HWM1: p50=${p50Hwm1.toFixed(2)} ms (${hwm1WirePerTurn} B/turn wire, 0 B JSON, ${hwm1SpeedupX.toFixed(1)}x faster)`,
      );

      assert.ok(p50Sparse < p50Old, `expected sparse overlay p50 (${p50Sparse.toFixed(2)} ms) < full JSON p50 (${p50Old.toFixed(2)} ms)`);
      assert.ok(p50Hwm1 < p50Old, `expected binary HWM1 p50 (${p50Hwm1.toFixed(2)} ms) < full JSON p50 (${p50Old.toFixed(2)} ms)`);
      assert.ok(diskReductionX >= 100, `expected >= 100x disk-write reduction, got ${diskReductionX.toFixed(1)}x`);
    } finally {
      rmSync(benchDir, { recursive: true, force: true });
    }
  });
});
