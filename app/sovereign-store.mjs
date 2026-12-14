// aquarius computer: the sovereign crystal store of the local vessel.
//
// The local computer stands on two things kept apart on disk:
//
//   canonical/   the immutable upstream canonical crystal (the base). Its release descriptor carries a
//                monotonic release number; the base is replaced only by a strictly newer release whose
//                image matches its descriptor (size, preamble, SHA-256) and opens under its Pass-H seal.
//                The image bundled with the app is the floor; a newer one is fetched from upstream when
//                the machine is online. An older or equal copy, whatever its source, never replaces it.
//   overlay/     everything personal (salt, monolayers, the person's own pathways and modules, operators
//                synthesized on this machine, revisions of canonical records), as records in a vault
//                sealed by the incremental seal (engine/src/sovereignOverlayVault.ts) and written to disk
//                in O(changed) under a redo journal (engine/src/sovereignVaultFile.ts).
//
// The identity the computer runs is always composed: every record of the base, then the overlay. A base
// upgrade reads the overlay and writes nothing to it.
//
// Node 20+ standard library and the built engine (engine/dist). No npm dependencies.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_UPSTREAM = 'https://computer.aquariuslab.org';
const UPSTREAM_TIMEOUT_MS = 12_000;
const MAX_IMAGE_BYTES = 64 << 20;

export function defaultDataDir() {
  if (process.env.AQUARIUS_COMPUTER_DATA) return process.env.AQUARIUS_COMPUTER_DATA;
  const home = homedir();
  const p = platform();
  const base =
    p === 'darwin'
      ? join(home, 'Library', 'Application Support', 'aquarius-computer')
      : p === 'win32'
        ? join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'aquarius-computer')
        : join(process.env.XDG_DATA_HOME || join(home, '.local', 'share'), 'aquarius-computer');
  return join(base, 'sovereign');
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function probeNativeAquariusLib(nativeLibDir) {
  if (!nativeLibDir) return { available: false, libraryName: null };
  const libName = platform() === 'darwin' ? 'libaquarius.dylib' : 'libaquarius.so';
  const candidate = join(nativeLibDir, libName);
  return existsSync(candidate)
    ? { available: true, libraryName: libName }
    : { available: false, libraryName: null };
}

function writeAtomic(path, data, mode = 0o600) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode });
  renameSync(tmp, path);
}

/**
 * Opens the sovereign store. `engine` is the set of built engine modules
 * ({ morphology, pathways, vaultFile }); `upstream` is a base URL or 'off'.
 * Optional `legacyIdentityPath` imports an existing legacy `monad-identity.json`
 * once on cold startup when the overlay vault is empty (never rewriting it on hot turns).
 */
export function createSovereignStore({
  dataDir,
  webDir,
  upstream = DEFAULT_UPSTREAM,
  engine,
  fetchImpl = globalThis.fetch,
  legacyIdentityPath = null,
  overlayCore = null,
  nativeLibDir = null,
}) {
  const { morphology: M, pathways: P, vaultFile: V } = engine;
  const nativeLib = probeNativeAquariusLib(nativeLibDir);
  const canonicalDir = join(dataDir, 'canonical');
  const overlayDir = join(dataDir, 'overlay');
  const activePath = join(canonicalDir, 'ACTIVE.json');
  mkdirSync(canonicalDir, { recursive: true, mode: 0o700 });

  let active = null; // { release, file }
  let baseIdentity = null;
  let fallbackBaseIdentity = null;
  let baseDiffIndex = null; // cached canonical record maps for O(1) unchanged-record skipping
  let composed = null; // { release, epoch, identity, tally }
  let ramOnlyIdentity = null; // fallback when overlay vault failed audit
  let lastCheck = { at: null, verdict: 'not_checked', reason: 'no upstream check has run', upstream };
  const history = [];
  const persistence = {
    fullJsonRewrites: 0,
    sparseCommits: 0,
    sparseBytesWritten: 0,
    legacyJsonImports: 0,
    explicitJsonExports: 0,
    inRamCacheHits: 0,
    accelBackend: overlayCore && overlayCore.backend === 'wasm' ? 'wasm' : 'js-fallback',
    wasmImportCount: overlayCore ? overlayCore.importCount : 0,
    nativeLibAvailable: nativeLib.available,
    nativeLibName: nativeLib.libraryName,
  };

  const readActive = () => {
    try {
      const a = JSON.parse(readFileSync(activePath, 'utf8'));
      if (!M.isCanonicalCrystalRelease(a) || typeof a.storedAs !== 'string' || !/^[0-9]+-[0-9a-f]{12}\.mcry$/.test(a.storedAs)) return null;
      const file = join(canonicalDir, a.storedAs);
      if (!existsSync(file)) return null;
      const bytes = new Uint8Array(readFileSync(file));
      if (sha256(bytes) !== a.sha256 || !M.crystalImageMatchesRelease(bytes, a)) return null;
      return { release: a, file };
    } catch {
      return null;
    }
  };

  /** Adopts an image as the base. The caller has already decided, by release order, that it is newer. */
  const adopt = (release, bytes, source) => {
    if (bytes.length !== release.bytes || sha256(bytes) !== release.sha256 || !M.crystalImageMatchesRelease(bytes, release)) {
      return { ok: false, reason: 'the image is not the image its release describes' };
    }
    const identity = P.unpackIdentityCrystal(bytes);
    if (!identity) return { ok: false, reason: 'the image did not open under its Pass-H seal' };
    const storedAs = `${release.release}-${release.sha256.slice(0, 12)}.mcry`;
    const file = join(canonicalDir, storedAs);
    writeAtomic(file, bytes, 0o600);
    const descriptor = {
      schema: release.schema, release: release.release, sha256: release.sha256, bytes: release.bytes,
      epoch: release.epoch, payloadBytes: release.payloadBytes, imageDigest: release.imageDigest,
    };
    writeAtomic(activePath, `${JSON.stringify({ ...descriptor, storedAs, adoptedAtUtc: new Date().toISOString(), source }, null, 2)}\n`);
    history.push({ release: release.release, sha256Prefix: release.sha256.slice(0, 12), source, previous: active ? active.release.release : null });
    active = { release: descriptor, file };
    baseIdentity = identity;
    baseDiffIndex = null;
    composed = null;
    return { ok: true };
  };

  /** Offers a candidate release; `readImage` supplies its bytes only if the release order says adopt. */
  const offer = async (candidate, readImage, source) => {
    const decision = M.selectCanonicalBase(active ? active.release : null, candidate);
    if (decision.verdict !== 'adopt_candidate') return decision;
    const bytes = await readImage();
    if (!bytes) return { verdict: 'keep_current', reason: 'the image of the newer release could not be read' };
    const done = adopt(candidate, bytes, source);
    return done.ok ? decision : { verdict: 'state_mismatch', reason: done.reason };
  };

  // 1. What is held from earlier runs, then the image bundled with this app as the floor
  active = readActive();
  let bundled = { verdict: 'keep_current', reason: 'no bundled release descriptor' };
  try {
    const manifest = JSON.parse(readFileSync(join(webDir, 'dwelling', 'canonical.json'), 'utf8'));
    if (M.isCanonicalCrystalRelease(manifest)) {
      const decision = M.selectCanonicalBase(active ? active.release : null, manifest);
      bundled = decision;
      if (decision.verdict === 'adopt_candidate') {
        const done = adopt(manifest, new Uint8Array(readFileSync(join(webDir, 'dwelling', 'founding-crystal.mcry'))), 'bundled');
        if (!done.ok) bundled = { verdict: 'state_mismatch', reason: done.reason };
      }
    }
  } catch {
    // a bundle without a descriptor offers nothing
  }

  // 2. The overlay vault. A vault that fails its audit is reported and left as it is.
  let overlay = null;
  let overlayError = null;
  try {
    overlay = V.SovereignVaultFile.open(overlayDir);
    if (overlay && overlay.vault && typeof overlay.vault.accelBackend === 'string') {
      persistence.accelBackend = overlay.vault.accelBackend;
    }
  } catch (err) {
    overlayError = err instanceof Error ? err.message : String(err);
  }

  const base = () => {
    if (!active) return null;
    if (!baseIdentity) baseIdentity = P.unpackIdentityCrystal(new Uint8Array(readFileSync(active.file)));
    return baseIdentity;
  };

  const effectiveBase = () => {
    const b = base();
    if (b) return b;
    if (!fallbackBaseIdentity) {
      fallbackBaseIdentity = M.ensurePersonalCrystalState(P.createFoundingMonadIdentity('plato-local-monad'));
    }
    return fallbackBaseIdentity;
  };

  const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 256;
  const bigOf = (s) => {
    try {
      return typeof s === 'string' && /^\d+$/.test(s) ? BigInt(s) : 0n;
    } catch {
      return 0n;
    }
  };
  const nonNegative = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

  const buildRecordIndex = (list, idOf) => {
    const map = new Map();
    for (const c of list ?? []) {
      const id = idOf(c);
      if (!validId(id) || map.has(id)) continue;
      const text = M.stableStringify(c);
      map.set(id, { ref: c, text, digest: M.overlayRecordDigest(text) });
    }
    return map;
  };

  const getBaseDiffIndex = (baseId) => {
    if (baseDiffIndex && baseDiffIndex.baseRef === baseId) return baseDiffIndex;
    const bcr = baseId.crystal;
    const criticWords = new Map();
    for (const [k, v] of Object.entries(bcr?.criticWords ?? {})) {
      criticWords.set(k, { value: v, digest: M.overlayRecordDigest(M.stableStringify(v)) });
    }
    baseDiffIndex = {
      baseRef: baseId,
      pathway: buildRecordIndex(baseId.pathways, (x) => x?.id),
      module: buildRecordIndex(baseId.savedModules, (x) => x?.moduleId),
      operator: buildRecordIndex(bcr?.operators, (x) => x?.id),
      morphism: buildRecordIndex(bcr?.zipperMorphisms, (x) => x?.id),
      twinning: buildRecordIndex(bcr?.twinningPlanes, (x) => x?.id),
      critic: buildRecordIndex(bcr?.critics, (x) => x?.id),
      criticWord: criticWords,
      opticalText: M.stableStringify(bcr?.opticalEvolution ?? null),
      expressiveText: M.stableStringify(bcr?.expressiveEvolution ?? null),
      triAxisText: M.stableStringify(bcr?.triAxis ?? null),
    };
    return baseDiffIndex;
  };

  const diffRecordsFast = (out, kind, mine, canonMap, idOf) => {
    const seen = new Set();
    for (const x of mine ?? []) {
      const id = idOf(x);
      if (!validId(id) || seen.has(id)) continue;
      seen.add(id);
      const held = canonMap.get(id);
      if (!held) {
        out.push({ kind, id, revises: null, value: x });
      } else if (x !== held.ref) {
        if (M.stableStringify(x) !== held.text) {
          out.push({ kind, id, revises: held.digest, value: x });
        }
      }
    }
  };

  /**
   * Produces the exact same SovereignOverlay as M.extractSovereignOverlay(identity, baseId),
   * while skipping stableStringify in O(1) for every untouched canonical record reference.
   */
  const extractOverlayFast = (identity, baseId) => {
    const id = M.ensurePersonalCrystalState(identity);
    const cr = id.crystal;
    const bcr = baseId.crystal;
    const idx = getBaseDiffIndex(baseId);
    const records = [];
    diffRecordsFast(records, 'pathway', id.pathways, idx.pathway, (x) => x?.id);
    diffRecordsFast(records, 'module', id.savedModules, idx.module, (x) => x?.moduleId);
    diffRecordsFast(records, 'operator', cr.operators, idx.operator, (x) => x?.id);
    diffRecordsFast(records, 'morphism', cr.zipperMorphisms, idx.morphism, (x) => x?.id);
    diffRecordsFast(records, 'twinning', cr.twinningPlanes, idx.twinning, (x) => x?.id);
    diffRecordsFast(records, 'critic', cr.critics, idx.critic, (x) => x?.id);
    for (const key of Object.keys(cr.criticWords ?? {})) {
      if (!validId(key)) continue;
      const word = cr.criticWords[key];
      const held = idx.criticWord.get(key);
      if (!held) records.push({ kind: 'criticWord', id: key, revises: null, value: word });
      else if (held.value !== word) records.push({ kind: 'criticWord', id: key, revises: held.digest, value: word });
    }
    const differs = (mine, canonRef, canonText) =>
      mine !== undefined && mine !== canonRef && M.stableStringify(mine) !== canonText;
    const horizon = bigOf(id.virtualHorizonExplored) - bigOf(baseId.virtualHorizonExplored);
    const personal = {
      identityId: id.identityId,
      createdAt: id.createdAt,
      updatedAt: id.updatedAt,
      personalSaltHex: cr.personalSaltHex,
      phase0: cr.phase0,
      phaseCurrent: cr.phaseCurrent,
      monolayers: cr.monolayers,
      habitSpectrum32: cr.habitSpectrum32.slice(),
      autopoieticGrowths: cr.autopoieticGrowths,
      lockedCoordinateId: cr.lockedCoordinateId,
      epochs: nonNegative(id.epoch - baseId.epoch),
      imprints: nonNegative(id.totalImprints - baseId.totalImprints),
      selfTrainBranches: nonNegative(id.totalSelfTrainBranches - baseId.totalSelfTrainBranches),
      virtualHorizon: (horizon > 0n ? horizon : 0n).toString(),
      internetAbsorptions: nonNegative(id.internetAbsorptions - baseId.internetAbsorptions),
      ...(differs(cr.opticalEvolution, bcr?.opticalEvolution, idx.opticalText) ? { opticalEvolution: cr.opticalEvolution } : {}),
      ...(differs(cr.expressiveEvolution, bcr?.expressiveEvolution, idx.expressiveText) ? { expressiveEvolution: cr.expressiveEvolution } : {}),
      ...(differs(cr.triAxis, bcr?.triAxis, idx.triAxisText) ? { triAxis: cr.triAxis } : {}),
    };
    return { schema: M.SOVEREIGN_OVERLAY_SCHEMA, personal, records };
  };

  const store = {
    dataDir,
    get ready() {
      return active !== null;
    },
    get release() {
      return active ? active.release : null;
    },
    get overlayReady() {
      return overlay !== null;
    },
    bundled,

    /** The canonical files this vessel serves (they may be newer than the ones bundled with the app). */
    canonicalFile(pathname) {
      if (!active) return null;
      if (pathname === '/dwelling/founding-crystal.mcry') return { file: active.file, size: statSync(active.file).size, type: 'application/octet-stream' };
      if (pathname === '/dwelling/canonical.json') {
        const body = Buffer.from(`${JSON.stringify(active.release, null, 2)}\n`);
        return { body, size: body.length, type: 'application/json; charset=utf-8' };
      }
      return null;
    },

    vessel() {
      return {
        schema: 'plato.vessel.v1',
        kind: 'sovereign-local',
        absorb: null,
        overlay: overlay ? '/api/dwelling/overlay' : null,
        canonical: active ? { release: active.release.release, sha256: active.release.sha256 } : null,
      };
    },

    status() {
      return {
        ok: active !== null,
        schema: 'plato.sovereign.store.v1',
        canonical: active ? { ...active.release } : null,
        bundled,
        upstream: { url: upstream, ...lastCheck },
        adoptions: history.slice(),
        overlay: overlay
          ? {
              epoch: overlay.vault.epoch,
              ...overlay.vault.stats,
              accelBackend: overlay.vault.accelBackend ?? persistence.accelBackend,
              nativeLibAvailable: nativeLib.available,
              bytesWritten: overlay.store.bytesWritten,
              recoveredJournal: overlay.recovered,
              fresh: overlay.fresh,
            }
          : { error: overlayError },
        persistence: { ...persistence },
      };
    },

    /** Asks upstream for its release and adopts it when, and only when, it is strictly newer. */
    async checkUpstream() {
      const at = new Date().toISOString();
      if (!upstream || upstream === 'off') {
        lastCheck = { at, verdict: 'keep_current', reason: 'upstream checks are off', upstream };
        return lastCheck;
      }
      const read = async (path) => {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), UPSTREAM_TIMEOUT_MS);
        try {
          return await fetchImpl(`${upstream.replace(/\/+$/, '')}${path}`, { cache: 'no-store', signal: ctl.signal, redirect: 'error' });
        } finally {
          clearTimeout(timer);
        }
      };
      try {
        const res = await read('/dwelling/canonical.json');
        if (!res.ok) throw new Error(`release descriptor: HTTP ${res.status}`);
        const candidate = await res.json();
        if (!M.isCanonicalCrystalRelease(candidate)) throw new Error('upstream did not give a canonical release descriptor');
        if (candidate.bytes > MAX_IMAGE_BYTES) throw new Error('the upstream image is larger than this vessel accepts');
        const decision = await offer(
          candidate,
          async () => {
            const img = await read(`/dwelling/founding-crystal.mcry?d=${candidate.sha256}`);
            return img.ok ? new Uint8Array(await img.arrayBuffer()) : null;
          },
          'upstream'
        );
        lastCheck = { at, ...decision, upstream, offered: candidate.release };
      } catch (err) {
        lastCheck = { at, verdict: 'keep_current', reason: `upstream was not read: ${err instanceof Error ? err.message : String(err)}`, upstream };
      }
      return lastCheck;
    },

    getOverlay() {
      if (!overlay) return { status: 409, body: { ok: false, error: 'overlay_state_mismatch', detail: overlayError } };
      const held = overlay.vault.readOverlay();
      return {
        status: 200,
        body: { ok: true, schema: 'plato.sovereign.overlay.get.v1', overlay: held, fresh: held === null, vault: { epoch: overlay.vault.epoch, ...overlay.vault.stats } },
      };
    },

    /** Seals an overlay: only the records whose text changed are committed and written. */
    putOverlay(next) {
      if (!overlay) return { status: 409, body: { ok: false, error: 'overlay_state_mismatch', detail: overlayError } };
      if (!M.isSovereignOverlay(next)) return { status: 400, body: { ok: false, error: 'not_a_sovereign_overlay' } };
      const before = overlay.store.bytesWritten;
      let transactions;
      try {
        transactions = overlay.vault.applyOverlay(next);
      } catch (err) {
        if (!(err && err.constructor && err.constructor.name === 'OverlayVaultFull')) throw err;
        // The slab is full: one O(n) compaction into a larger slab, then the same overlay again
        overlay.vault = overlay.vault.compact(overlay.store.key, err.needBytes);
        if (typeof overlay.vault.accelBackend === 'string') {
          persistence.accelBackend = overlay.vault.accelBackend;
        }
        overlay.store.rewrite(overlay.vault);
        transactions = overlay.vault.applyOverlay(next);
      }
      if (transactions.length > 0) overlay.store.sync(overlay.vault, transactions);
      composed = null;
      return {
        status: 200,
        body: {
          ok: true,
          schema: 'plato.sovereign.overlay.put.receipt.v1',
          epoch: overlay.vault.epoch,
          transactions: transactions.length,
          touchedCarriers: transactions.reduce((n, t) => n + t.touchedCarriers, 0),
          bytesWritten: overlay.store.bytesWritten - before,
          vault: overlay.vault.stats,
        },
      };
    },

    /**
     * Grafts one record into the live overlay (an operator synthesized and verified on this machine) and
     * writes it. Returns the transaction and the functions that take it back and apply it again, on disk.
     */
    graft(kind, id, value, revises = null) {
      if (!overlay) throw new Error(`the overlay vault is not open: ${overlayError}`);
      if (overlay.vault.readOverlay() === null) overlay.store.sync(overlay.vault, overlay.vault.applyOverlay(M.createSovereignOverlay()));
      const tx = overlay.vault.put(kind, id, M.stableStringify({ revises, value }));
      if (!tx) return null;
      overlay.store.sync(overlay.vault, [tx]);
      composed = null;
      const again = (forward) => {
        const ok = forward ? overlay.vault.redo(tx) : overlay.vault.undo(tx);
        if (ok) {
          overlay.store.sync(overlay.vault, [tx]);
          composed = null;
        }
        return ok;
      };
      return { transaction: tx, undo: () => again(false), redo: () => again(true) };
    },

    /** The identity this computer runs: the canonical base composed with the overlay. */
    identity() {
      const b = base();
      if (!b) return null;
      const epoch = overlay ? overlay.vault.epoch : -1;
      if (composed && composed.release === active.release.release && composed.epoch === epoch) {
        persistence.inRamCacheHits += 1;
        return composed.identity;
      }
      const tally = M.composeSovereignIdentity(b, overlay ? overlay.vault.readOverlay() : null);
      composed = { release: active.release.release, epoch, identity: tally.identity, tally };
      return composed.identity;
    },

    /**
     * In-RAM cached MonadIdentity for hot local turns (canonical base + overlay, or founding fallback
     * + overlay when no canonical release is bundled). Performs 0 disk reads/writes on cache hits.
     */
    monadIdentity() {
      const rel = active ? active.release.release : 0;
      const epoch = overlay ? overlay.vault.epoch : -1;
      if (!overlay && ramOnlyIdentity) {
        persistence.inRamCacheHits += 1;
        return ramOnlyIdentity;
      }
      if (composed && composed.release === rel && composed.epoch === epoch) {
        persistence.inRamCacheHits += 1;
        return composed.identity;
      }
      const b = effectiveBase();
      const tally = M.composeSovereignIdentity(b, overlay ? overlay.vault.readOverlay() : null);
      composed = { release: rel, epoch, identity: tally.identity, tally };
      return composed.identity;
    },

    /**
     * Commits a mutated MonadIdentity via sparse O(changed) positional overlay vault writes,
     * keeping hot local turns at 0 full-JSON disk rewrites and keeping the RAM cache warm.
     */
    commitIdentity(nextIdentity) {
      const b = effectiveBase();
      const rel = active ? active.release.release : 0;
      const nextOverlay = extractOverlayFast(nextIdentity, b);
      if (!overlay) {
        const tally = M.composeSovereignIdentity(b, nextOverlay);
        ramOnlyIdentity = tally.identity;
        composed = { release: rel, epoch: -1, identity: tally.identity, tally };
        return {
          ok: true,
          identity: tally.identity,
          sparseCommit: { transactions: 0, touchedCarriers: 0, bytesWritten: 0, epoch: -1 },
          fullJsonRewrites: persistence.fullJsonRewrites,
        };
      }
      const putRes = store.putOverlay(nextOverlay);
      if (putRes.status !== 200) {
        throw new Error(`sparse overlay commit failed: ${putRes.body?.error || putRes.status}`);
      }
      if (putRes.body.transactions > 0) {
        persistence.sparseCommits += 1;
        persistence.sparseBytesWritten += putRes.body.bytesWritten;
      }
      const tally = M.composeSovereignIdentity(b, nextOverlay);
      composed = { release: rel, epoch: overlay.vault.epoch, identity: tally.identity, tally };
      return {
        ok: true,
        identity: composed.identity,
        sparseCommit: putRes.body,
        fullJsonRewrites: persistence.fullJsonRewrites,
      };
    },

    /**
     * One-time cold-start import of a legacy monad-identity.json into RAM + sparse overlay vault.
     * Never rewrites the legacy JSON file.
     */
    importLegacyIdentityJson(filePath) {
      if (!filePath || !existsSync(filePath)) return { imported: false, reason: 'missing' };
      if (overlay && overlay.vault.readOverlay() !== null) return { imported: false, reason: 'overlay_not_empty' };
      try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        if (!parsed || parsed.schema !== 'plato.monad.identity.v1') {
          return { imported: false, reason: 'invalid_schema' };
        }
        const committed = store.commitIdentity(parsed);
        persistence.legacyJsonImports += 1;
        return { imported: true, identity: committed.identity, sparseCommit: committed.sparseCommit };
      } catch (err) {
        return { imported: false, reason: err instanceof Error ? err.message : String(err) };
      }
    },

    /** Explicit JSON snapshot export (never called during hot local turns). */
    exportIdentityJson(targetPath) {
      const id = store.monadIdentity();
      writeAtomic(targetPath, `${JSON.stringify(id, null, 2)}\n`, 0o600);
      persistence.explicitJsonExports += 1;
      return { ok: true, path: targetPath, epoch: id.epoch, vaultSealHex: id.vaultSealHex };
    },

    /** Machine-local 16-byte 0600 vault key for deriving binary HWM1 bridge session keys. */
    vaultKey() {
      return overlay ? new Uint8Array(overlay.store.key) : null;
    },

    persistenceStats() {
      return { ...persistence };
    },

    composition() {
      store.identity();
      if (!composed) return null;
      const { identity: _identity, ...tally } = composed.tally;
      return tally;
    },
  };

  // 3. Backward-compatible cold-start import: if a legacy JSON identity exists and the overlay vault
  //    is empty, import it once into RAM/overlay without ever rewriting the legacy JSON on hot turns.
  if (legacyIdentityPath && existsSync(legacyIdentityPath) && overlay && overlay.vault.readOverlay() === null) {
    store.importLegacyIdentityJson(legacyIdentityPath);
  }

  return store;
}
