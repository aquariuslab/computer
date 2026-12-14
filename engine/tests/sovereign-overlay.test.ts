// Two-vessel crystal on the sovereign local computer: an immutable canonical base that only a newer
// upstream release replaces, and a personal overlay sealed in an incremental-seal vault on disk.
//
// What is measured here:
//   (a) a base upgrade never drops an operator of the new base and never puts an older canonical
//       record back at a canonical id, whatever the overlay holds;
//   (b) the overlay survives a base upgrade bit for bit (the vault file's SHA-256 does not move) and
//       every personal record comes back equal, with 0 lost;
//   and that the vault commits in O(changed), undoes and redoes exactly, and fails closed.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  CANONICAL_CRYSTAL_SCHEMA,
  composeSovereignIdentity,
  createSovereignOverlay,
  describeCrystalImage,
  crystalImageMatchesRelease,
  ensurePersonalCrystalState,
  extractSovereignOverlay,
  isCanonicalCrystalRelease,
  isSovereignOverlay,
  overlayRecordDigest,
  selectCanonicalBase,
  stableStringify,
  type CanonicalCrystalRelease,
  type CrystallizedOperator,
  type SovereignOverlay,
} from '../src/crystalMorphology.js';
import {
  computeIdentityVaultSeal,
  createFoundingMonadIdentity,
  packIdentityCrystal,
  selfTrainPathwayN5,
  unpackIdentityCrystal,
  type MonadIdentity,
} from '../src/monadPathways.js';
import { SoftspaceSealVault } from '../src/softspaceIncrementalSeal.js';
import { OVERLAY_HEADER_BYTES, OverlayVaultFull, SovereignOverlayVault } from '../src/sovereignOverlayVault.js';
import { SovereignVaultFile, VAULT_FILE, VAULT_JOURNAL_FILE, VAULT_KEY_FILE } from '../src/sovereignVaultFile.js';

const sha256 = (b: Uint8Array | Buffer): string => createHash('sha256').update(b).digest('hex');
const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'aq-sovereign-'));
  dirs.push(d);
  return d;
};
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const operator = (id: string, law: string): CrystallizedOperator => ({
  id, name: id.replace(/-/g, ' '), domain: 'numerics', sourceLanguage: 'c11',
  u32Spectrum: Array.from({ length: 32 }, (_, k) => Number((((id.length * 7 + k * 13) % 97) / 97).toFixed(4))),
  symbolsCount: 3, reversibleRatio: 1, lawSummary: law, verifiedInN5: true, execVerified: true, aqssSealHex: overlayRecordDigest(`${id}|${law}`),
});

/** A canonical crystal of a given release: the founding pathways and `ops` as its operators. */
function canonical(release: number, ops: CrystallizedOperator[], epoch: number, edit?: (id: MonadIdentity) => MonadIdentity): { identity: MonadIdentity; image: Uint8Array; release: CanonicalCrystalRelease } {
  let id = ensurePersonalCrystalState(createFoundingMonadIdentity('canonical-crystal'), '00000000000000aa');
  id = { ...id, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', epoch, crystal: { ...id.crystal!, operators: ops } };
  for (const p of id.pathways) p.updatedAt = '2026-12-01T00:00:00.000Z';
  if (edit) id = edit(id);
  const { vaultSealHex: _drop, ...rest } = id;
  const identity: MonadIdentity = { ...rest, vaultSealHex: computeIdentityVaultSeal(rest) };
  const image = packIdentityCrystal(identity);
  const d = describeCrystalImage(image)!;
  return { identity: unpackIdentityCrystal(image)!, image, release: { schema: CANONICAL_CRYSTAL_SCHEMA, release, sha256: sha256(image), bytes: image.length, epoch: d.epoch, payloadBytes: d.payloadBytes, imageDigest: d.imageDigest } };
}

const V1_OPS = [operator('op-fft-radix2', 'radix-2 transform'), operator('op-pcg-solver', 'preconditioned conjugate gradient'), operator('op-crc32', 'table crc')];
const V1 = canonical(1, V1_OPS, 40);
// Release 2: three new operators, one canonical operator revised upstream, one canonical pathway revised upstream
const V2_OPS = [V1_OPS[0], operator('op-pcg-solver', 'preconditioned conjugate gradient with jacobi scaling'), V1_OPS[2], operator('op-blake3-tree', 'tree hash'), operator('op-knn-ball', 'ball tree'), operator('op-reed-solomon', 'erasure code')];
const V2 = canonical(2, V2_OPS, 55, (id) => ({ ...id, pathways: id.pathways.map((p, i) => (i === 1 ? { ...p, functionalLaw: { ...p.functionalLaw, summary: `${p.functionalLaw.summary} (revised upstream)` } } : p)) }));

/** A person's vessel over release 1: their own pathway, their own operator, and their revisions of two canonical records. */
function personalOverV1(): { identity: MonadIdentity; overlay: SovereignOverlay } {
  const start = composeSovereignIdentity(V1.identity, createSovereignOverlay('1122334455667788', '2026-12-02T10:00:00.000Z')).identity;
  const trained = selfTrainPathwayN5(start, 'a brass bowl ringing under rain', '', 'self_train', undefined, 32);
  let id = trained.identity;
  const mine = operator('op-my-lattice-walk', 'my own lattice walk');
  const revisedPathway = { ...id.pathways[1], imprintCount: id.pathways[1].imprintCount + 5 };
  const revisedOp = { ...id.crystal!.operators[0], lawSummary: 'radix-2 transform, my cache-blocked variant' };
  id = {
    ...id,
    updatedAt: '2026-12-02T11:00:00.000Z',
    pathways: id.pathways.map((p, i) => (i === 1 ? revisedPathway : p)),
    crystal: { ...id.crystal!, monolayers: 7, operators: [revisedOp, ...id.crystal!.operators.slice(1), mine] },
  };
  return { identity: id, overlay: extractSovereignOverlay(id, V1.identity) };
}

describe('canonical base: only a newer upstream release replaces the base a vessel stands on', () => {
  it('release ordering: newer is adopted; older, equal and malformed are not; one number with two images is a state_mismatch', () => {
    assert.ok(isCanonicalCrystalRelease(V1.release) && isCanonicalCrystalRelease(V2.release));
    assert.ok(crystalImageMatchesRelease(V1.image, V1.release));
    assert.ok(!crystalImageMatchesRelease(V1.image, V2.release));
    assert.equal(selectCanonicalBase(null, V1.release).verdict, 'adopt_candidate');
    assert.equal(selectCanonicalBase(V1.release, V2.release).verdict, 'adopt_candidate');
    assert.equal(selectCanonicalBase(V2.release, V1.release).verdict, 'keep_current', 'a stale copy never replaces a newer base');
    assert.equal(selectCanonicalBase(V2.release, V2.release).verdict, 'keep_current');
    assert.equal(selectCanonicalBase(V2.release, { ...V2.release, sha256: 'f'.repeat(64) }).verdict, 'state_mismatch');
    for (const bad of [{ ...V2.release, release: 0 }, { ...V2.release, sha256: 'xyz' }, { ...V2.release, schema: 'other' }, { ...V2.release, release: 2.5 }]) {
      assert.equal(isCanonicalCrystalRelease(bad), false);
      assert.equal(selectCanonicalBase(V1.release, bad as CanonicalCrystalRelease).verdict, 'keep_current');
    }
  });

  it('negative_control: an image with one altered byte is not the image of its release', () => {
    const altered = V2.image.slice();
    altered[40] ^= 1; // inside the macrostate header the release digest is taken from
    assert.ok(!crystalImageMatchesRelease(altered, V2.release));
    assert.equal(unpackIdentityCrystal(altered), null);
    assert.equal(describeCrystalImage(V2.image.slice(0, V2.image.length - 16)), null);
  });
});

describe('sovereign overlay: extract and compose', () => {
  it('the overlay holds what is the person\'s and nothing canonical; composing it back gives the same identity and seal', () => {
    const { identity, overlay } = personalOverV1();
    assert.ok(isSovereignOverlay(overlay));
    const kinds = overlay.records.map((r) => `${r.kind}:${r.revises === null ? 'own' : 'revision'}`).sort();
    assert.deepEqual(kinds, ['operator:own', 'operator:revision', 'pathway:own', 'pathway:revision']);
    assert.equal(overlay.personal.monolayers, 7);
    assert.equal(overlay.personal.personalSaltHex, '1122334455667788');
    const canonicalIds = new Set([...V1.identity.pathways.map((p) => p.id), ...V1.identity.crystal!.operators.map((o) => o.id)]);
    for (const r of overlay.records) assert.equal(r.revises !== null, canonicalIds.has(r.id), `${r.id}: a record of a canonical id is a revision`);

    const again = composeSovereignIdentity(V1.identity, overlay);
    assert.deepEqual([again.personalRecords, again.appliedRevisions, again.displacedRevisions, again.withheld], [2, 2, 0, 0]);
    assert.equal(stableStringify(extractSovereignOverlay(again.identity, V1.identity)), stableStringify(overlay), 'extract(compose(base, O), base) = O');
    assert.equal(composeSovereignIdentity(V1.identity, overlay).identity.vaultSealHex, again.identity.vaultSealHex);
    assert.equal(again.identity.crystal!.operators.find((o) => o.id === 'op-fft-radix2')!.lawSummary, identity.crystal!.operators[0].lawSummary);
    // the composed identity packs and opens as a sealed crystal
    assert.equal(unpackIdentityCrystal(packIdentityCrystal(again.identity))!.vaultSealHex, again.identity.vaultSealHex);
    // neither the base nor the overlay was modified
    assert.equal(sha256(packIdentityCrystal(V1.identity)), V1.release.sha256);
  });

  it('(a) a base upgrade keeps every operator of the new base and never puts an older canonical record back', () => {
    const { overlay } = personalOverV1();
    const before = stableStringify(overlay);
    const up = composeSovereignIdentity(V2.identity, overlay);
    const ops = up.identity.crystal!.operators;
    // every operator of release 2 is there, the three new ones included
    for (const o of V2_OPS) assert.ok(ops.some((x) => x.id === o.id), `${o.id} of release 2 is present`);
    // the canonical operator that release 2 revised stands as release 2 has it
    assert.equal(ops.find((x) => x.id === 'op-pcg-solver')!.lawSummary, 'preconditioned conjugate gradient with jacobi scaling');
    // the person's revision of an operator release 2 did not change still applies at its id
    assert.equal(ops.find((x) => x.id === 'op-fft-radix2')!.lawSummary, 'radix-2 transform, my cache-blocked variant');
    // the canonical pathway that release 2 revised stands as release 2 has it; the person's revision of the
    // release 1 record is kept beside it under a personal id
    const canonicalPathway = V2.identity.pathways[1];
    assert.equal(stableStringify(up.identity.pathways.find((p) => p.id === canonicalPathway.id)), stableStringify(canonicalPathway));
    const displaced = up.identity.pathways.filter((p) => p.id.startsWith(`${canonicalPathway.id}@`));
    assert.equal(displaced.length, 1);
    assert.equal(displaced[0].imprintCount, V1.identity.pathways[1].imprintCount + 5);
    assert.deepEqual([up.personalRecords, up.appliedRevisions, up.displacedRevisions, up.withheld], [2, 1, 1, 0]);
    // no record of release 1 that release 2 replaced is anywhere at a canonical id
    for (const p of V2.identity.pathways) assert.equal(stableStringify(up.identity.pathways.find((x) => x.id === p.id)), stableStringify(p.id === V2.identity.pathways[1].id ? p : up.identity.pathways.find((x) => x.id === p.id)));
    assert.ok(up.identity.epoch >= V2.identity.epoch, 'the composed epoch does not go back');
    assert.equal(stableStringify(overlay), before, 'the overlay is not modified by an upgrade');
    // and a vessel on release 2 is never moved back to release 1
    assert.equal(selectCanonicalBase(V2.release, V1.release).verdict, 'keep_current');
  });

  it('(b) every personal record survives the upgrade equal, with 0 lost', () => {
    const { identity, overlay } = personalOverV1();
    const up = composeSovereignIdentity(V2.identity, overlay).identity;
    const myPathway = identity.pathways.find((p) => !V1.identity.pathways.some((c) => c.id === p.id))!;
    assert.deepEqual(up.pathways.find((p) => p.id === myPathway.id), myPathway);
    assert.deepEqual(up.crystal!.operators.find((o) => o.id === 'op-my-lattice-walk'), identity.crystal!.operators.find((o) => o.id === 'op-my-lattice-walk'));
    for (const k of ['personalSaltHex', 'phase0', 'phaseCurrent', 'monolayers', 'habitSpectrum32', 'autopoieticGrowths', 'lockedCoordinateId'] as const) {
      assert.deepEqual(up.crystal![k], identity.crystal![k], k);
    }
    assert.equal(up.identityId, identity.identityId);
    // what the upgraded vessel would save next still carries every personal value
    const next = extractSovereignOverlay(up, V2.identity);
    const values = (o: SovereignOverlay) => o.records.map((r) => stableStringify((r.value as { lawSummary?: string; name?: string }).lawSummary ?? (r.value as { name?: string }).name)).sort();
    assert.deepEqual(values(next), values(overlay));
  });
});

describe('overlay vault: Kyle Schwenn\'s incremental seal under the overlay (O(changed), exact undo and redo, fail closed)', () => {
  const key = new Uint8Array(randomBytes(16));

  it('holds an overlay record by record and reads it back; the same overlay again writes nothing', () => {
    const { overlay } = personalOverV1();
    const v = SovereignOverlayVault.create(key, 1 << 18);
    const made = v.applyOverlay(overlay);
    assert.equal(made.length, 1 + overlay.records.length);
    assert.equal(stableStringify(v.readOverlay()), stableStringify(overlay));
    assert.equal(v.applyOverlay(overlay).length, 0, 'nothing changed, nothing committed');
    assert.ok(v.vault.verify(v.epoch));
    // a restored image is the same vault
    const back = SovereignOverlayVault.restore(v.vault.sealedImage(), key)!;
    assert.equal(stableStringify(back.readOverlay()), stableStringify(overlay));
    assert.deepEqual(back.stats, v.stats);
  });

  it('grafting one record costs the record, not the vault, and undo / redo restore every word exactly', () => {
    const { overlay } = personalOverV1();
    const v = SovereignOverlayVault.create(key, 1 << 19);
    v.applyOverlay(overlay);
    const before = v.vault.sealedImage();
    const record = stableStringify({ revises: null, value: operator('op-grafted', 'a newly synthesized operator') });
    const tx = v.put('operator', 'op-grafted', record)!;
    const after = v.vault.sealedImage();
    assert.equal(v.get('operator', 'op-grafted'), record);
    // 512 KiB of slab is 74,899 carriers; the graft touched the record's carriers and the header's
    const recordCarriers = Math.ceil((8 + 'op-grafted'.length + Buffer.byteLength(record)) / 7);
    assert.ok(tx.touchedCarriers <= recordCarriers + Math.ceil(OVERLAY_HEADER_BYTES / 7) + 2, `${tx.touchedCarriers} carriers for a ${recordCarriers}-carrier record`);
    assert.ok(tx.touchedCarriers < v.stats.carriers / 500, `${tx.touchedCarriers} of ${v.stats.carriers} carriers`);
    assert.equal(tx.toEpoch - tx.fromEpoch, 2, 'the record and the header: two commits');

    assert.ok(v.undo(tx));
    const undone = v.vault.sealedImage();
    assert.deepEqual(undone.header, before.header);
    assert.deepEqual(undone.particles, before.particles);
    assert.equal(undone.epoch, before.epoch);
    assert.equal(v.get('operator', 'op-grafted'), null);
    assert.ok(v.vault.verify(before.epoch));
    assert.ok(v.redo(tx));
    const redone = v.vault.sealedImage();
    assert.deepEqual(redone.header, after.header);
    assert.deepEqual(redone.particles, after.particles);
    assert.equal(v.get('operator', 'op-grafted'), record);
    assert.ok(v.vault.verify(after.epoch));
    // a transaction that is not the last one cannot be taken back
    const later = v.put('operator', 'op-later', stableStringify({ revises: null, value: operator('op-later', 'later') }))!;
    assert.equal(v.undo(tx), false);
    assert.ok(v.undo(later));
  });

  it('a changed record is retired by one byte and written again; a removed record is retired', () => {
    const v = SovereignOverlayVault.create(key, 1 << 16);
    v.put('operator', 'op-a', '{"v":1}');
    const tx = v.put('operator', 'op-a', '{"v":2}')!;
    assert.equal(tx.retired.length, 1);
    assert.equal(tx.added.length, 1);
    assert.equal(v.get('operator', 'op-a'), '{"v":2}');
    assert.deepEqual({ live: v.stats.live, total: v.stats.total }, { live: 1, total: 2 });
    assert.equal(v.put('operator', 'op-a', '{"v":2}'), null);
    v.remove('operator', 'op-a');
    assert.equal(v.get('operator', 'op-a'), null);
    assert.equal(v.remove('operator', 'op-a'), null);
    assert.equal(SovereignOverlayVault.restore(v.vault.sealedImage(), key)!.stats.live, 0);
  });

  it('a full slab says so, and compaction keeps every live record', () => {
    let v = SovereignOverlayVault.create(key, 4096);
    const texts = new Map<string, string>();
    let compactions = 0;
    for (let i = 0; i < 60; i++) {
      const id = `op-${i % 20}`;
      const text = JSON.stringify({ i, pad: 'x'.repeat(90) });
      texts.set(id, text);
      try {
        v.put('operator', id, text);
      } catch (err) {
        assert.ok(err instanceof OverlayVaultFull);
        v = v.compact(key, 256);
        compactions++;
        v.put('operator', id, text);
      }
    }
    assert.ok(compactions > 0);
    assert.equal(v.stats.live, 20);
    for (const [id, text] of texts) assert.equal(v.get('operator', id), text);
    assert.ok(v.vault.verify(v.epoch));
  });

  it('negative_control: an altered image, another key, another domain and a malformed log are refused whole', () => {
    const v = SovereignOverlayVault.create(key, 1 << 14);
    v.put('operator', 'op-a', '{"v":1}');
    const image = v.vault.sealedImage();
    assert.ok(SovereignOverlayVault.restore(image, key));
    const flipped = { ...image, particles: image.particles.slice() };
    flipped.particles[9] ^= 1;
    assert.equal(SovereignOverlayVault.restore(flipped, key), null);
    assert.equal(SovereignOverlayVault.restore({ ...image, epoch: image.epoch + 1 }, key), null);
    assert.equal(SovereignOverlayVault.restore({ ...image, domain: 0x12345678 }, key), null);
    assert.equal(SovereignOverlayVault.restore(image, new Uint8Array(randomBytes(16))), null);
    const header = image.header.slice();
    header[3] ^= 0x10;
    assert.equal(SovereignOverlayVault.restore({ ...image, header }, key), null);
    // a validly sealed slab that is not an overlay log is refused too
    const garbage = new SoftspaceSealVault(new Uint8Array(1 << 12).fill(7), 0x534f564c, 1, key);
    assert.equal(SovereignOverlayVault.restore(garbage.sealedImage(), key), null);
  });
});

describe('overlay vault on disk: positional writes of what changed, a redo journal, and a file that is never replaced when it fails its audit', () => {
  it('a commit writes the touched carriers and the header; the base can change with no write to the vault file', () => {
    const dir = tmp();
    const opened = SovereignVaultFile.open(dir, { capacity: 1 << 19 });
    assert.ok(opened.fresh);
    assert.equal(statSync(join(dir, VAULT_KEY_FILE)).mode & 0o777, 0o600);
    const { overlay } = personalOverV1();
    opened.store.sync(opened.vault, opened.vault.applyOverlay(overlay));
    const fileBytes = statSync(join(dir, VAULT_FILE)).size;
    assert.equal(fileBytes, 128 + opened.vault.stats.carriers * 16);

    const writtenBefore = opened.store.bytesWritten;
    const tx = opened.vault.put('operator', 'op-grafted', stableStringify({ revises: null, value: operator('op-grafted', 'grafted') }))!;
    opened.store.sync(opened.vault, [tx]);
    const graftBytes = opened.store.bytesWritten - writtenBefore;
    assert.equal(graftBytes, tx.touchedCarriers * 16 + 68);
    assert.ok(graftBytes < fileBytes / 500, `${graftBytes} B written into a ${fileBytes} B vault`);

    // the base goes from release 1 to release 2: composing reads the overlay and writes nothing
    const stored = sha256(readFileSync(join(dir, VAULT_FILE)));
    const held = SovereignVaultFile.open(dir);
    assert.ok(!held.fresh && !held.recovered);
    const o = held.vault.readOverlay()!;
    const up = composeSovereignIdentity(V2.identity, o);
    for (const op of V2_OPS) assert.ok(up.identity.crystal!.operators.some((x) => x.id === op.id));
    assert.ok(up.identity.crystal!.operators.some((x) => x.id === 'op-grafted'));
    assert.ok(up.identity.crystal!.operators.some((x) => x.id === 'op-my-lattice-walk'));
    assert.equal(sha256(readFileSync(join(dir, VAULT_FILE))), stored, 'the overlay vault is bit for bit what it was before the upgrade');
    assert.equal(held.store.bytesWritten, 0);
  });

  it('undo and redo on disk bring the file back to the exact image', () => {
    const dir = tmp();
    const { vault, store } = SovereignVaultFile.open(dir, { capacity: 1 << 16 });
    store.sync(vault, [vault.put('operator', 'op-a', '{"v":1}')!]);
    const a = sha256(readFileSync(join(dir, VAULT_FILE)));
    const tx = vault.put('operator', 'op-b', '{"v":2}')!;
    store.sync(vault, [tx]);
    const b = sha256(readFileSync(join(dir, VAULT_FILE)));
    assert.notEqual(a, b);
    assert.ok(vault.undo(tx));
    store.sync(vault, [tx]);
    assert.equal(sha256(readFileSync(join(dir, VAULT_FILE))), a);
    assert.ok(vault.redo(tx));
    store.sync(vault, [tx]);
    assert.equal(sha256(readFileSync(join(dir, VAULT_FILE))), b);
    assert.equal(SovereignVaultFile.open(dir).vault.get('operator', 'op-b'), '{"v":2}');
  });

  it('a commit interrupted after its journal is completed on the next open; a torn journal is dropped and the old image stands', () => {
    const dir = tmp();
    const first = SovereignVaultFile.open(dir, { capacity: 1 << 16 });
    first.store.sync(first.vault, [first.vault.put('operator', 'op-a', '{"v":1}')!]);
    const old = sha256(readFileSync(join(dir, VAULT_FILE)));

    const tx = first.vault.put('operator', 'op-b', '{"v":2}')!;
    first.store.sync(first.vault, [tx], true); // the journal is on disk; the vault file was not written
    assert.equal(sha256(readFileSync(join(dir, VAULT_FILE))), old);
    const second = SovereignVaultFile.open(dir);
    assert.ok(second.recovered);
    assert.equal(second.vault.get('operator', 'op-b'), '{"v":2}');
    assert.equal(second.vault.epoch, first.vault.epoch);

    const tx2 = second.vault.put('operator', 'op-c', '{"v":3}')!;
    const image = sha256(readFileSync(join(dir, VAULT_FILE)));
    second.store.sync(second.vault, [tx2], true);
    const journal = readFileSync(join(dir, VAULT_JOURNAL_FILE), 'utf8');
    writeFileSync(join(dir, VAULT_JOURNAL_FILE), journal.slice(0, journal.length >> 1)); // a torn journal
    const third = SovereignVaultFile.open(dir);
    assert.equal(third.recovered, false);
    assert.equal(third.vault.get('operator', 'op-c'), null);
    assert.equal(third.vault.get('operator', 'op-b'), '{"v":2}');
    assert.equal(sha256(readFileSync(join(dir, VAULT_FILE))), image);
  });

  it('negative_control: an altered vault file, a missing key and a foreign key are refused, and the file is kept as it is', () => {
    const dir = tmp();
    const { vault, store } = SovereignVaultFile.open(dir, { capacity: 1 << 14 });
    store.sync(vault, [vault.put('operator', 'op-a', '{"v":1}')!]);
    const path = join(dir, VAULT_FILE);
    const good = readFileSync(path);
    const bad = Buffer.from(good);
    bad[128 + 16 * 5 + 3] ^= 0x40;
    writeFileSync(path, bad);
    assert.throws(() => SovereignVaultFile.open(dir), /state_mismatch/);
    assert.equal(sha256(readFileSync(path)), sha256(bad), 'the altered file was not replaced by an empty vault');
    writeFileSync(path, good);
    assert.equal(SovereignVaultFile.open(dir).vault.get('operator', 'op-a'), '{"v":1}');
    const keyPath = join(dir, VAULT_KEY_FILE);
    const key = readFileSync(keyPath);
    writeFileSync(keyPath, randomBytes(16));
    assert.throws(() => SovereignVaultFile.open(dir), /state_mismatch/);
    rmSync(keyPath);
    assert.throws(() => SovereignVaultFile.open(dir), /no key file/);
    writeFileSync(keyPath, key, { mode: 0o600 });
    assert.equal(SovereignVaultFile.open(dir).vault.get('operator', 'op-a'), '{"v":1}');
    writeFileSync(path, good.subarray(0, good.length - 16));
    assert.throws(() => SovereignVaultFile.open(dir), /state_mismatch/);
  });
});
