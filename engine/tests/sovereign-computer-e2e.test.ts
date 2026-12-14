// End to end through the local computer itself (app/aquarius-computer.mjs on 127.0.0.1) and a stand-in
// upstream: the canonical base is upgraded when upstream publishes a newer release, never moved back by
// a stale copy, never replaced by an image that is not the one its release describes, and through all
// of it the personal overlay vault on disk does not change by one byte.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CANONICAL_CRYSTAL_SCHEMA,
  composeSovereignIdentity,
  createSovereignOverlay,
  describeCrystalImage,
  ensurePersonalCrystalState,
  extractSovereignOverlay,
  overlayRecordDigest,
  stableStringify,
  type CanonicalCrystalRelease,
  type CrystallizedOperator,
  type SovereignOverlay,
} from '../src/crystalMorphology.js';
import { computeIdentityVaultSeal, createFoundingMonadIdentity, packIdentityCrystal, unpackIdentityCrystal, type MonadIdentity } from '../src/monadPathways.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const APP = join(REPO, 'app', 'aquarius-computer.mjs');
const sha256 = (b: Uint8Array | Buffer): string => createHash('sha256').update(b).digest('hex');

const operator = (id: string, law: string): CrystallizedOperator => ({
  id, name: id.replace(/-/g, ' '), domain: 'numerics', sourceLanguage: 'c11',
  u32Spectrum: Array.from({ length: 32 }, (_, k) => Number((((id.length * 7 + k * 13) % 97) / 97).toFixed(4))),
  symbolsCount: 3, reversibleRatio: 1, lawSummary: law, verifiedInN5: true, execVerified: true, aqssSealHex: overlayRecordDigest(`${id}|${law}`),
});

function canonical(release: number, ops: CrystallizedOperator[], epoch: number): { identity: MonadIdentity; image: Uint8Array; release: CanonicalCrystalRelease } {
  let id = ensurePersonalCrystalState(createFoundingMonadIdentity('canonical-crystal'), '00000000000000aa');
  id = { ...id, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', epoch, crystal: { ...id.crystal!, operators: ops } };
  for (const p of id.pathways) p.updatedAt = '2026-12-01T00:00:00.000Z';
  const { vaultSealHex: _drop, ...rest } = id;
  const image = packIdentityCrystal({ ...rest, vaultSealHex: computeIdentityVaultSeal(rest) });
  const d = describeCrystalImage(image)!;
  return { identity: unpackIdentityCrystal(image)!, image, release: { schema: CANONICAL_CRYSTAL_SCHEMA, release, sha256: sha256(image), bytes: image.length, epoch: d.epoch, payloadBytes: d.payloadBytes, imageDigest: d.imageDigest } };
}

const V1_OPS = [operator('op-fft-radix2', 'radix-2 transform'), operator('op-pcg-solver', 'preconditioned conjugate gradient'), operator('op-crc32', 'table crc')];
const V2_OPS = [V1_OPS[0], operator('op-pcg-solver', 'preconditioned conjugate gradient with jacobi scaling'), V1_OPS[2], operator('op-blake3-tree', 'tree hash'), operator('op-knn-ball', 'ball tree')];
const V1 = canonical(1, V1_OPS, 40);
const V2 = canonical(2, V2_OPS, 55);

describe('the local computer: auto-updating canonical base, personal overlay sealed on disk', { timeout: 180_000 }, () => {
  const root = mkdtempSync(join(tmpdir(), 'aq-sovereign-e2e-'));
  const webDir = join(root, 'web');
  const dataDir = join(root, 'data');
  const vaultPath = join(dataDir, 'overlay', 'overlay.aqsv');
  let upstream: Server;
  let upstreamUrl = '';
  let published: { release: CanonicalCrystalRelease; image: Uint8Array } = { release: V1.release, image: V1.image };
  let app: ChildProcess | null = null;
  let base = '';

  const startApp = async (): Promise<void> => {
    const child = spawn(process.execPath, [APP, '--no-open', '--port', '0', '--web', webDir, '--data', dataDir, '--upstream', upstreamUrl], { stdio: ['ignore', 'pipe', 'pipe'] });
    app = child;
    base = await new Promise<string>((resolveUrl, reject) => {
      let out = '';
      let err = '';
      const timer = setTimeout(() => reject(new Error(`the app did not start: ${out} ${err}`)), 30_000);
      child.stdout!.on('data', (d: Buffer) => {
        out += d.toString('utf8');
        const m = out.match(/ on (http:\/\/127\.0\.0\.1:\d+)\//);
        if (m) { clearTimeout(timer); resolveUrl(m[1]); }
      });
      child.stderr!.on('data', (d: Buffer) => { err += d.toString('utf8'); });
      child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`the app exited with ${code}: ${err}`)); });
    });
  };
  const stopApp = async (): Promise<void> => {
    const child = app;
    app = null;
    if (!child || child.exitCode !== null) return;
    await new Promise<void>((done) => { child.once('exit', () => done()); child.kill('SIGTERM'); });
  };
  const json = async (path: string, init?: RequestInit): Promise<any> => {
    const res = await fetch(base + path, init);
    return { status: res.status, body: await res.json() };
  };
  const putOverlay = (overlay: SovereignOverlay) => json('/api/dwelling/overlay', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schema: 'plato.sovereign.overlay.put.v1', overlay }) });

  before(async () => {
    mkdirSync(join(webDir, 'dwelling'), { recursive: true });
    writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>aquarius computer</title><div id="root"></div>');
    writeFileSync(join(webDir, 'dwelling', 'canonical.json'), JSON.stringify(V1.release));
    writeFileSync(join(webDir, 'dwelling', 'founding-crystal.mcry'), V1.image);
    upstream = createServer((req, res) => {
      const path = (req.url || '/').split('?')[0];
      if (path === '/dwelling/canonical.json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(published.release));
      }
      if (path === '/dwelling/founding-crystal.mcry') {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(published.image.length) });
        return res.end(Buffer.from(published.image));
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise<void>((done) => upstream.listen(0, '127.0.0.1', () => done()));
    const addr = upstream.address();
    upstreamUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    await startApp();
  });
  after(async () => {
    await stopApp();
    await new Promise<void>((done) => upstream.close(() => done()));
    rmSync(root, { recursive: true, force: true });
  });

  // the person's vessel over release 1: their own operator, and their revision of a canonical one
  const mine = operator('op-my-lattice-walk', 'my own lattice walk');
  const personal = (): SovereignOverlay => {
    const start = composeSovereignIdentity(V1.identity, createSovereignOverlay('1122334455667788', '2026-12-02T10:00:00.000Z')).identity;
    const revised = { ...start.crystal!.operators[0], lawSummary: 'radix-2 transform, my cache-blocked variant' };
    const id: MonadIdentity = { ...start, crystal: { ...start.crystal!, monolayers: 9, operators: [revised, ...start.crystal!.operators.slice(1), mine] } };
    return extractSovereignOverlay(id, V1.identity);
  };
  let sealedSha = '';
  let overlayText = '';

  it('starts on the bundled release, says it is the sovereign local vessel, and seals a personal overlay', async () => {
    const vessel = await json('/api/dwelling/vessel');
    assert.deepEqual(vessel.body, { schema: 'plato.vessel.v1', kind: 'sovereign-local', absorb: null, overlay: '/api/dwelling/overlay', canonical: { release: 1, sha256: V1.release.sha256 } });
    const first = await json('/api/dwelling/overlay');
    assert.equal(first.body.fresh, true);
    assert.equal(first.body.overlay, null);

    const overlay = personal();
    overlayText = stableStringify(overlay);
    const put = await putOverlay(overlay);
    assert.equal(put.status, 200);
    assert.equal(put.body.transactions, 1 + overlay.records.length);
    assert.ok(put.body.bytesWritten > 0);
    const held = await json('/api/dwelling/overlay');
    assert.equal(held.body.fresh, false);
    assert.equal(stableStringify(held.body.overlay), overlayText);
    // the same overlay again commits and writes nothing
    const again = await putOverlay(overlay);
    assert.deepEqual([again.body.transactions, again.body.bytesWritten], [0, 0]);
    sealedSha = sha256(readFileSync(vaultPath));
    // something that is not an overlay is refused
    assert.equal((await putOverlay({ schema: 'other' } as unknown as SovereignOverlay)).status, 400);
    assert.equal(sha256(readFileSync(vaultPath)), sealedSha);
  });

  it('(a) upstream publishes release 2: the base is upgraded, every operator of release 2 is present, no older canonical record comes back', async () => {
    published = { release: V2.release, image: V2.image };
    const check = await json('/api/dwelling/canonical/check', { method: 'POST' });
    assert.equal(check.body.verdict, 'adopt_candidate');
    assert.equal(check.body.canonical.release, 2);
    // the vessel now serves release 2 by digest
    const manifest = await (await fetch(`${base}/dwelling/canonical.json`)).json() as CanonicalCrystalRelease;
    assert.equal(manifest.release, 2);
    const image = new Uint8Array(await (await fetch(`${base}/dwelling/founding-crystal.mcry?d=${manifest.sha256}`)).arrayBuffer());
    assert.equal(sha256(image), V2.release.sha256);

    const status = await json('/api/dwelling/canonical?records=1');
    const ops: { id: string; lawSummary: string }[] = status.body.records.operators;
    for (const o of V2_OPS) assert.ok(ops.some((x) => x.id === o.id), `${o.id} of release 2 is present`);
    assert.equal(ops.find((x) => x.id === 'op-pcg-solver')!.lawSummary, 'preconditioned conjugate gradient with jacobi scaling', 'the canonical record is release 2\'s');
    assert.equal(ops.find((x) => x.id === 'op-fft-radix2')!.lawSummary, 'radix-2 transform, my cache-blocked variant', 'the person\'s revision of an unchanged canonical record still applies');
    assert.ok(ops.some((x) => x.id === 'op-my-lattice-walk'), 'the person\'s own operator is present');
    assert.deepEqual([status.body.composition.personalRecords, status.body.composition.appliedRevisions, status.body.composition.withheld], [1, 1, 0]);
    assert.ok(status.body.records.epoch >= V2.identity.epoch);
    assert.deepEqual(status.body.adoptions.map((a: { release: number; source: string }) => [a.release, a.source]), [[1, 'bundled'], [2, 'upstream']]);
  });

  it('(b) the overlay vault on disk is bit for bit what it was before the upgrade, and reads back equal', async () => {
    assert.equal(sha256(readFileSync(vaultPath)), sealedSha);
    const held = await json('/api/dwelling/overlay');
    assert.equal(stableStringify(held.body.overlay), overlayText);
  });

  it('negative_control: a stale upstream, and an image that is not the image of its release, never replace the base', async () => {
    published = { release: V1.release, image: V1.image }; // a mirror that lags
    const stale = await json('/api/dwelling/canonical/check', { method: 'POST' });
    assert.equal(stale.body.verdict, 'keep_current');
    assert.equal(stale.body.canonical.release, 2);

    published = { release: { ...V2.release, release: 3 }, image: V1.image }; // release 3 announced, another image served
    const wrong = await json('/api/dwelling/canonical/check', { method: 'POST' });
    assert.equal(wrong.body.verdict, 'state_mismatch');
    assert.equal(wrong.body.canonical.release, 2);

    published = { release: { ...V2.release, sha256: 'e'.repeat(64) }, image: V2.image }; // release 2 again under another digest
    assert.equal((await json('/api/dwelling/canonical/check', { method: 'POST' })).body.verdict, 'state_mismatch');

    const manifest = await (await fetch(`${base}/dwelling/canonical.json`)).json() as CanonicalCrystalRelease;
    assert.deepEqual([manifest.release, manifest.sha256], [2, V2.release.sha256]);
    assert.equal(sha256(readFileSync(vaultPath)), sealedSha);
  });

  it('after a restart the vessel is still on release 2 (the bundled release 1 does not bring it back) and the overlay is intact; one more operator costs its own size', async () => {
    await stopApp();
    published = { release: V1.release, image: V1.image };
    await startApp();
    const vessel = await json('/api/dwelling/vessel');
    assert.equal(vessel.body.canonical.release, 2);
    const held = await json('/api/dwelling/overlay');
    assert.equal(stableStringify(held.body.overlay), overlayText);
    assert.equal(sha256(readFileSync(vaultPath)), sealedSha);

    const overlay = held.body.overlay as SovereignOverlay;
    const grafted: SovereignOverlay = { ...overlay, records: [...overlay.records, { kind: 'operator', id: 'op-grafted-later', revises: null, value: operator('op-grafted-later', 'grafted after the upgrade') }] };
    const put = await putOverlay(grafted);
    assert.equal(put.body.transactions, 1);
    const fileBytes = statSync(vaultPath).size;
    assert.equal(put.body.bytesWritten, put.body.touchedCarriers * 16 + 68);
    assert.ok(put.body.bytesWritten < fileBytes / 100, `${put.body.bytesWritten} B written into a ${fileBytes} B vault`);
    const status = await json('/api/dwelling/canonical?records=1');
    assert.ok(status.body.records.operators.some((x: { id: string }) => x.id === 'op-grafted-later'));
    for (const o of V2_OPS) assert.ok(status.body.records.operators.some((x: { id: string }) => x.id === o.id));
  });
});
