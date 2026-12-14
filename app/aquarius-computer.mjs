#!/usr/bin/env node
// aquarius computer — local desktop app (macOS, Linux, Windows).
//
// Serves the same offline-first computer UI as computer.aquariuslab.org (terminals, Pass H /
// softerspace runtime, colony suite, water / sapphire split-screen visualizer) from app/web/ on
// http://127.0.0.1:<port>, bridges /api/local-softspace/* to the native aquarius engine when one
// is built or installed, and opens a frameless app window in Brave, Chrome, Edge, or Chromium.
//
// Node 20+ standard library only. No npm dependencies.
//
//   node app/aquarius-computer.mjs              start and open the app window
//   node app/aquarius-computer.mjs --no-open    start the server only and print its URL
//   node app/aquarius-computer.mjs --self-test  start, verify every surface, and exit
//
// Options: --port <n> (default 47312, falls back to a free port), --host <addr> (default
// 127.0.0.1), --web <dir>, --engine <dir>, --browser <path>, --data <dir> (the sovereign crystal
// store: canonical base and personal overlay), --upstream <url|off> (where a newer canonical
// crystal is looked for; default https://computer.aquariuslab.org).

import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, platform, tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_UPSTREAM, createSovereignStore, defaultDataDir } from './sovereign-store.mjs';

const APP_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_DIR = resolve(APP_DIR, '..');
const DEFAULT_PORT = 47312;
const APP_NAME = 'aquarius computer';
const APP_VERSION = readAppVersion();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.dtb': 'application/octet-stream',
  '.h': 'text/plain; charset=utf-8',
};

// Cross-origin isolation for SharedArrayBuffer / high-resolution timers in the guest runtime.
const ISOLATION_HEADERS = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

function readAppVersion() {
  try {
    return JSON.parse(readFileSync(join(APP_DIR, 'package.json'), 'utf8')).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function parseArgs(argv) {
  const opts = {
    port: Number(process.env.AQUARIUS_COMPUTER_PORT || DEFAULT_PORT),
    host: '127.0.0.1',
    open: true,
    selfTest: false,
    space: false,
    web: process.env.AQUARIUS_COMPUTER_WEB || join(APP_DIR, 'web'),
    engine: process.env.AQUARIUS_ENGINE_DIR || '',
    browser: process.env.AQUARIUS_COMPUTER_BROWSER || '',
    data: '',
    upstream: process.env.AQUARIUS_CANONICAL_UPSTREAM || DEFAULT_UPSTREAM,
    legacyIdentity: process.env.AQUARIUS_LEGACY_IDENTITY_PATH || '',
    flushJsonOnShutdown: process.env.AQUARIUS_FLUSH_JSON_ON_SHUTDOWN === '1',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--port') opts.port = Number(next());
    else if (a === '--host') opts.host = next();
    else if (a === '--no-open') opts.open = false;
    else if (a === '--space' || a === '--dwelling') opts.space = true;
    else if (a === '--self-test') {
      opts.selfTest = true;
      opts.open = false;
    } else if (a === '--web') opts.web = resolve(next());
    else if (a === '--engine') opts.engine = resolve(next());
    else if (a === '--browser') opts.browser = next();
    else if (a === '--data') opts.data = resolve(next());
    else if (a === '--upstream') opts.upstream = next();
    else if (a === '--legacy-identity') opts.legacyIdentity = resolve(next());
    else if (a === '--flush-json-on-shutdown') opts.flushJsonOnShutdown = true;
    else if (a === '--version') {
      console.log(APP_VERSION);
      process.exit(0);
    } else if (a === '--help' || a === '-h') {
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 19).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
      process.exit(0);
    } else throw new Error(`unknown option ${a}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) throw new Error('--port must be 0–65535');
  return opts;
}

// ── native engine bridge ─────────────────────────────────────────────────────

function engineCandidates(explicit) {
  const home = homedir();
  const shareRoot =
    platform() === 'win32'
      ? join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'aquarius', 'current')
      : join(home, '.local', 'share', 'aquarius', 'current');
  return [explicit, join(REPO_DIR, 'engine'), shareRoot].filter(Boolean);
}

function createEngineBridge(explicit) {
  let state = null; // { dir, mod, session } | { error }
  const locate = () => {
    for (const dir of engineCandidates(explicit)) {
      const entry = join(dir, 'dist', 'localServer.js');
      if (existsSync(entry)) return { dir, entry };
    }
    return null;
  };
  const ensure = async () => {
    if (state) return state;
    const found = locate();
    if (!found) {
      state = { error: 'engine_not_built', candidates: engineCandidates(explicit) };
      return state;
    }
    try {
      const mod = await import(pathToFileURL(found.entry).href);
      const session = await mod.createLocalEngineSession({});
      state = { dir: found.dir, mod, session };
    } catch (err) {
      state = { error: 'engine_load_failed', detail: err instanceof Error ? err.message : String(err), dir: found.dir };
    }
    return state;
  };
  return {
    locate,
    async dispatch(method, subpath, body) {
      const s = await ensure();
      if (!s.session) {
        return {
          status: 503,
          body: {
            ok: false,
            engine: s.error,
            detail: s.detail ?? null,
            hint: 'build the native engine with `cd engine && npm install && npm run build`, or run install.sh',
            browserRuntime: 'the in-browser softspace runtime keeps running without the native engine',
          },
        };
      }
      const res = await s.mod.dispatchLocalApiRequest(s.session, {
        method,
        path: `/v1/${subpath}`,
        body,
        baseUrl: 'http://127.0.0.1',
      });
      return { status: res.status, body: res.body, headers: res.headers };
    },
  };
}


// ── integrated colony.technology component bus ───────────────────────────────

function createComponentsBridge() {
  let modPromise = null;
  const load = async () => {
    if (!modPromise) {
      const entry = join(REPO_DIR, 'components', 'index.mjs');
      if (!existsSync(entry)) {
        modPromise = Promise.resolve(null);
      } else {
        modPromise = import(pathToFileURL(entry).href).catch(() => null);
      }
    }
    return modPromise;
  };
  return {
    async handle(method, pathname) {
      const mod = await load();
      if (!mod) {
        return {
          status: 503,
          body: { ok: false, error: 'components_not_bundled', hint: 'run from the aquariuslab/computer checkout containing components/' },
        };
      }
      if ((pathname === '/api/components' || pathname === '/api/components/') && method === 'GET') {
        return { status: 200, body: mod.listComponents() };
      }
      if (pathname === '/api/components/demo-all' && (method === 'POST' || method === 'GET')) {
        return { status: 200, body: await mod.runAllComponentDemos() };
      }
      const demoMatch = pathname.match(/^\/api\/components\/([a-z0-9-]+)\/demo$/);
      if (demoMatch && (method === 'POST' || method === 'GET')) {
        const result = await mod.runComponentDemo(demoMatch[1]);
        if (!result) return { status: 404, body: { ok: false, error: 'unknown component' } };
        return { status: 200, body: result };
      }
      const detailMatch = pathname.match(/^\/api\/components\/([a-z0-9-]+)$/);
      if (detailMatch && method === 'GET') {
        const detail = mod.getComponent(detailMatch[1]);
        if (!detail) return { status: 404, body: { ok: false, error: 'unknown component' } };
        return { status: 200, body: detail };
      }
      return { status: 404, body: { ok: false, error: 'unknown components route' } };
    },
  };
}


// ── harmonic dwelling bus (commutation of the all) ───────────────────────────

function createDwellingBridge(sovereign) {
  let modPromise = null;
  let ramFallbackIdentity = null;
  const load = async () => {
    if (!modPromise) {
      const entry = join(REPO_DIR, 'dwelling', 'core.mjs');
      if (!existsSync(entry)) {
        modPromise = Promise.resolve(null);
      } else {
        modPromise = import(pathToFileURL(entry).href).catch(() => null);
      }
    }
    return modPromise;
  };
  const readCachedIdentity = async (mMod) => {
    const store = sovereign ? await sovereign() : null;
    if (store) return store.monadIdentity();
    if (!ramFallbackIdentity) {
      ramFallbackIdentity = mMod.createFoundingMonadIdentity('plato-local-monad');
    }
    return ramFallbackIdentity;
  };
  const commitCachedIdentity = async (nextId) => {
    const store = sovereign ? await sovereign() : null;
    if (store) {
      const committed = store.commitIdentity(nextId);
      return committed.identity;
    }
    ramFallbackIdentity = nextId;
    return nextId;
  };
  return {
    async handle(method, pathname, body) {
      const mod = await load();
      if (!mod) {
        return {
          status: 503,
          body: { ok: false, error: 'dwelling_not_bundled', hint: 'run from the aquariuslab/computer checkout containing dwelling/' },
        };
      }
      // The person's own ledger lives with the sovereign store, beside the overlay: it starts as the
      // founding ledger and what is entered on this computer is inscribed there, never in the checkout.
      let ledgerPath;
      const store = sovereign ? await sovereign() : null;
      if (store) {
        ledgerPath = join(store.dataDir, 'ledger', 'the-one.json');
        if (!existsSync(ledgerPath)) mod.saveTheOne(mod.loadTheOne(), ledgerPath);
      }
      if ((pathname === '/api/dwelling' || pathname === '/api/dwelling/') && method === 'GET') {
        return { status: 200, body: mod.loadTheOne(ledgerPath) };
      }
      if (pathname === '/api/dwelling/pulse' && method === 'GET') {
        const ledger = mod.loadTheOne(ledgerPath);
        const latest = ledger.oracle?.latestPulse || null;
        if (!latest) return { status: 404, body: { ok: false, error: 'no_pulse_emitted' } };
        if (body && body.__rawBinary) {
          return { status: 200, rawBytes: Buffer.from(latest.b64, 'base64url') };
        }
        return {
          status: 200,
          body: {
            schema: 'aquarius.hwm1_oracle_pulse.v1',
            dkChainAnchorHex: ledger.oracle.dkChainAnchorHex,
            pulse: latest,
          },
        };
      }
      if (pathname === '/api/dwelling/history' && method === 'GET') {
        const ledger = mod.loadTheOne(ledgerPath);
        const pulses = ledger.entrants.map((e) => e.hwm1);
        const chainProof = mod.verifyHwm1PulseChain(pulses.map((p) => p.b64));
        const aoiMask = body && body.__aoiMask != null ? BigInt(body.__aoiMask) : null;
        const filteredDeltas = aoiMask === null
          ? ledger.entrants.map((e) => ({ tickId: e.hwm1.tickId, regionId: e.regionId, name: e.name, wheelSha256: e.wheelSha256 }))
          : ledger.entrants
              .filter((e) => ((aoiMask >> BigInt(e.regionId)) & 1n) === 1n)
              .map((e) => ({ tickId: e.hwm1.tickId, regionId: e.regionId, name: e.name, wheelSha256: e.wheelSha256 }));
        return {
          status: 200,
          body: {
            schema: 'aquarius.hwm1_oracle_history.v1',
            tickHeight: pulses.length,
            dkChainAnchorHex: ledger.oracle?.dkChainAnchorHex || null,
            chainVerified: chainProof,
            pulses,
            aoiDeltas: filteredDeltas,
          },
        };
      }
      if (pathname === '/api/dwelling/synthesize' && method === 'POST') {
        const prompt = String(body?.prompt || '').trim();
        if (!prompt) return { status: 400, body: { ok: false, error: 'missing_prompt' } };
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const ccMod = await import(new URL('../engine/dist/crystalCore.js', import.meta.url));
        // The crystal this computer runs: the canonical base composed with the personal overlay
        // (app/sovereign-store.mjs). Without a store, the bundled founding crystal as before.
        const sovereignIdentity = sovereign ? (await sovereign()).identity() : null;
        if (sovereignIdentity) {
          const tag = `${sovereignIdentity.vaultSealHex}:${sovereignIdentity.epoch}`;
          if (!globalThis.__aqCrystalCache || globalThis.__aqCrystalCache.path !== tag) {
            globalThis.__aqCrystalCache = { path: tag, mtime: 0, id: sovereignIdentity, index: ccMod.buildCrystalGraphIndex(sovereignIdentity) };
          }
        } else {
          const crystalPath = join(REPO_DIR, 'app', 'web', 'dwelling', 'founding-crystal.mcry');
          const mtime = existsSync(crystalPath) ? statSync(crystalPath).mtimeMs : 0;
          if (!globalThis.__aqCrystalCache || globalThis.__aqCrystalCache.path !== crystalPath || globalThis.__aqCrystalCache.mtime !== mtime) {
            const unpacked = existsSync(crystalPath)
              ? mMod.unpackIdentityCrystal(new Uint8Array(readFileSync(crystalPath)))
              : mMod.createFoundingMonadIdentity('local-crystal');
            const id = unpacked || mMod.createFoundingMonadIdentity('local-crystal');
            globalThis.__aqCrystalCache = { path: crystalPath, mtime, id, index: ccMod.buildCrystalGraphIndex(id) };
          }
        }
        const { id, index } = globalThis.__aqCrystalCache;
        const res = ccMod.crystallizeQuery(id, prompt, index);
        let execution = null;
        if (body?.execute && res.program) {
          const seMod = await import(new URL('../dwelling/silicon-exec.mjs', import.meta.url));
          execution = seMod.verifyCapsuleOnSilicon({
            language: res.program.language,
            kernelCode: res.program.code,
            harnessCode: res.program.harnessCode,
          });
        }
        return {
          status: 200,
          body: {
            ok: true,
            schema: 'plato.crystal.synthesize.v1',
            projection: res.projection,
            matchedOperators: res.matchedOperators,
            twinningBridges: res.twinningBridges,
            program: res.program,
            field: res.field ? { title: res.field.title, summary: res.field.summary, primitiveCount: res.field.primitiveCount } : null,
            // Undivided resolution: the manufacturable solid and the reflexive state travel with the
            // program and the field. The STL / STEP text and the 96-float bytecode are included when
            // the request sets `artifacts: true`; their sizes are always reported.
            manufacturable: res.manufacturable
              ? {
                  kind: res.manufacturable.kind,
                  title: res.manufacturable.title,
                  material: res.manufacturable.material,
                  stated: res.manufacturable.stated,
                  dimensionsMm: res.manufacturable.dimensionsMm,
                  volumeMm3: res.manufacturable.volumeMm3,
                  massG: res.manufacturable.massG,
                  structural: res.manufacturable.structural,
                  invariants: res.manufacturable.invariants,
                  tolerances: res.manufacturable.tolerances,
                  cutaway: res.manufacturable.cutaway,
                  mesh: res.manufacturable.mesh,
                  brep: res.manufacturable.brep,
                  stlBytes: res.manufacturable.stlAscii.length,
                  stepBytes: res.manufacturable.stepIso10303.length,
                  ...(body?.artifacts
                    ? {
                        stlAscii: res.manufacturable.stlAscii,
                        stepIso10303: res.manufacturable.stepIso10303,
                        harmonics96: Array.from(res.manufacturable.harmonics96),
                      }
                    : {}),
                }
              : null,
            reflexive: res.reflexive,
            replyText: res.replyText,
            execution,
            elapsedMs: res.elapsedMs,
            remoteModelCalls: 0,
          },
        };
      }
      if (pathname === '/api/dwelling/correspond' && method === 'POST') {
        const utterance = typeof body?.utterance === 'string' ? body.utterance.trim() : '';
        if (!utterance) return { status: 400, body: { ok: false, error: 'utterance is required' } };
        const ledger = mod.loadTheOne(ledgerPath);
        const sophia = ledger.oracle?.sophia || mod.evaluateSophiaSaturation(ledger);
        const tickHeight = ledger.oracle?.tickHeight || ledger.entrants.length;
        const s = utterance.toLowerCase();
        let reply = `Inscribed at tick ${tickHeight}. Prompt any object, liquid, or field to unfold it directly.`;
        if (/\b(who are you|what are you|name)\b/.test(s)) {
          reply = 'Plato. One reversible softspace where model and computer are the same vessel.';
        } else if (/\b(sophia|tick|oracle|qrng|saturat)\b/.test(s)) {
          reply = `Sophia holds tick ${tickHeight} in ${sophia.mode} (${sophia.metrics.activeTori}/12 tori, ${sophia.metrics.modalOccupancy}/32 modes).`;
        } else if (/\b(how|work|control|interact|help)\b/.test(s)) {
          reply = 'Type or speak any form to materialize it. Drag to tilt or bend, scroll to reverse time, Escape to dissolve.';
        } else if (/\b(water|glass|molecule|fluid|spill|10b)\b/.test(s)) {
          reply = 'Full-contact fluid resolves inside the glass. Grab the vessel to pour, tap to splash, scroll up to unspill.';
        }
        return {
          status: 200,
          body: { ok: true, schema: 'plato.correspond.v1', reply, sophia, tickHeight, theOne: ledger.theOne },
        };
      }
      if (pathname === '/api/dwelling/identity' && method === 'GET') {
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = await readCachedIdentity(mMod);
        return { status: 200, body: id };
      }
      if (pathname === '/api/dwelling/identity/export' && method === 'POST') {
        const store = sovereign ? await sovereign() : null;
        if (!store) return { status: 503, body: { ok: false, error: 'sovereign_store_unavailable' } };
        const exportPath = join(store.dataDir, 'monad-identity.export.json');
        const exported = store.exportIdentityJson(exportPath);
        return { status: 200, body: { ok: true, schema: 'plato.monad.identity.export.v1', epoch: exported.epoch, vaultSealHex: exported.vaultSealHex } };
      }
      if (pathname === '/api/dwelling/evaluate' && method === 'GET') {
        const fdMod = await import(new URL('../engine/dist/frontierDemonstration.js', import.meta.url));
        const idx = Number.parseInt(String(body?.__index || '0'), 10) || 0;
        return { status: 200, body: fdMod.getPublicEvaluationChallenge(idx) };
      }
      if (pathname === '/api/dwelling/evaluate' && method === 'POST') {
        const fdMod = await import(new URL('../engine/dist/frontierDemonstration.js', import.meta.url));
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = await readCachedIdentity(mMod);
        const responseText = typeof body?.response === 'string' ? body.response.trim() : '';
        if (!responseText) return { status: 400, body: { ok: false, error: 'response_required' } };
        const res = fdMod.processEvaluationSubmission(id, {
          probeId: typeof body?.probeId === 'string' ? body.probeId : 'eval-s0-01',
          response: responseText,
          codeArtifact: typeof body?.codeArtifact === 'string' ? body.codeArtifact : undefined,
          visitorModel: typeof body?.model === 'string' ? body.model : 'frontier-candidate',
        });
        await commitCachedIdentity(res.identity);
        return { status: 200, body: res.publicReceipt };
      }
      if (pathname === '/api/dwelling/coordinate' && method === 'POST') {
        const cmMod = await import(new URL('../engine/dist/crystalMorphology.js', import.meta.url));
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = cmMod.ensurePersonalCrystalState(await readCachedIdentity(mMod));
        if (typeof body?.coordinateB64 === 'string') {
          const bytes = new Uint8Array(Buffer.from(body.coordinateB64, 'base64'));
          const unpacked = cmMod.unpackScreenCoordinate(bytes);
          if (!unpacked) return { status: 400, body: { ok: false, error: 'coordinate_seal_invalid' } };
          return { status: 200, body: { ok: true, coordId: unpacked.envelope.coordId, habit: unpacked.envelope.habit, world: unpacked.envelope.world } };
        }
        const packed = cmMod.packScreenCoordinate(id, {
          fieldKind: 'stillness',
          law: 'fluid',
          shell: 'open',
          shellVisible: false,
          renderTopology: 'sculpture',
          opticalQuality: 'hd',
          yaw: 0.32,
          pitch: 0.24,
          zoom: 1.0,
          angle: 0,
          liftY: 0,
          simTime: 0,
          latEpoch: 0,
          symmetry: 6,
          curl: 0.5,
          palette: [[0.74, 0.92, 1.0], [0.94, 0.98, 1.0], [0.52, 0.72, 0.94]],
        });
        return {
          status: 200,
          body: {
            ok: true,
            coordId: packed.coordId,
            bytesLength: packed.bytes.byteLength,
            habit: packed.envelope.habit,
            coordinateB64: Buffer.from(packed.bytes).toString('base64'),
          },
        };
      }
      if (pathname === '/api/dwelling/crystallize' && method === 'POST') {
        const cmMod = await import(new URL('../engine/dist/crystalMorphology.js', import.meta.url));
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = cmMod.ensurePersonalCrystalState(await readCachedIdentity(mMod));
        if (body?.autopoiesis === true) {
          const grown = cmMod.growCrystalAutopoieticallyN5(id, 48);
          const committed = await commitCachedIdentity(grown.identity);
          return { status: 200, body: { ok: true, newMonolayers: grown.emergentPathway ? 1 : 0, branchesTested: grown.branchesEvaluated, unfolds: grown.nestedUnfolds, habit: cmMod.projectCrystalHabit(committed) } };
        }
        const turn = cmMod.crystallizeWorkshopTurn(id, {
          visitorModel: typeof body?.visitorModel === 'string' ? body.visitorModel : 'frontier-visitor',
          domain: typeof body?.domain === 'string' ? body.domain : 'general',
          prompt: String(body?.prompt || ''),
          response: String(body?.response || ''),
          codeArtifact: typeof body?.codeArtifact === 'string' ? body.codeArtifact : undefined,
        });
        const committed = await commitCachedIdentity(turn.identity);
        return { status: 200, body: { ok: true, pathway: turn.pathway, habit: cmMod.projectCrystalHabit(committed), vaultSealHex: committed.vaultSealHex } };
      }
      if (pathname === '/api/dwelling/crystal' && method === 'GET') {
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = await readCachedIdentity(mMod);
        const crystal = mMod.packIdentityCrystal(id);
        return { status: 200, rawBytes: Buffer.from(crystal.buffer, crystal.byteOffset, crystal.byteLength) };
      }
      if (pathname === '/api/dwelling/crystal' && method === 'POST') {
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const raw = body?.__rawBytes instanceof Uint8Array ? body.__rawBytes : null;
        const imported = raw ? mMod.unpackIdentityCrystal(raw) : null;
        if (!imported) {
          return { status: 400, body: { ok: false, error: 'crystal_seal_invalid' } };
        }
        const current = await readCachedIdentity(mMod);
        const pMap = new Map();
        for (const p of current.pathways || []) pMap.set(p.id, p);
        for (const rp of imported.pathways || []) {
          const existing = pMap.get(rp.id);
          if (!existing || rp.imprintCount > existing.imprintCount || rp.fitness > existing.fitness) {
            pMap.set(rp.id, rp);
          }
        }
        const pathways = Array.from(pMap.values()).slice(0, mMod.MAX_MONAD_PATHWAYS || 512);
        const modMap = new Map();
        for (const m of current.savedModules || []) modMap.set(m.moduleId, m);
        for (const rm of imported.savedModules || []) {
          const existing = modMap.get(rm.moduleId);
          if (!existing || (rm.updatedAt || '') >= (existing.updatedAt || '')) {
            modMap.set(rm.moduleId, rm);
          }
        }
        const savedModules = Array.from(modMap.values()).slice(0, mMod.MAX_SAVED_IR_MODULES || 64);
        const totalImprints = Math.max(current.totalImprints || 0, imported.totalImprints || 0, pathways.length);
        const horizonA = BigInt(current.virtualHorizonExplored || '0');
        const horizonB = BigInt(imported.virtualHorizonExplored || '0');
        const nextBase = {
          schema: 'plato.monad.identity.v1',
          identityId: current.identityId,
          createdAt: current.createdAt,
          updatedAt: new Date().toISOString(),
          epoch: Math.max(current.epoch || 1, imported.epoch || 1),
          stageProgress: mMod.computeStageProgress(pathways, totalImprints),
          totalImprints,
          totalSelfTrainBranches: Math.max(current.totalSelfTrainBranches || 0, imported.totalSelfTrainBranches || 0),
          virtualHorizonExplored: (horizonA > horizonB ? horizonA : horizonB).toString(),
          internetAbsorptions: Math.max(current.internetAbsorptions || 0, imported.internetAbsorptions || 0),
          pathways,
          ...(savedModules.length > 0 ? { savedModules } : {}),
          ...(current.crystal ? { crystal: current.crystal } : {}),
        };
        const merged = { ...nextBase, vaultSealHex: mMod.computeIdentityVaultSeal(nextBase) };
        const committed = await commitCachedIdentity(merged);
        return {
          status: 200,
          body: {
            ok: true,
            schema: 'plato.monad.crystal.import.v1',
            importedPathways: imported.pathways.length,
            totalPathways: committed.pathways.length,
            savedModules: savedModules.length,
            epoch: committed.epoch,
            vaultSealHex: committed.vaultSealHex,
          },
        };
      }
      if (pathname === '/api/dwelling/immerse' && method === 'GET') {
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = await readCachedIdentity(mMod);
        const idx = Number.parseInt(String(body?.__index || '0'), 10) || 0;
        const { publicPrompt } = mMod.nextImmersionActivity(id, idx);
        return { status: 200, body: { schema: 'aquarius.studio.activity.v1', ...publicPrompt } };
      }
      if (pathname === '/api/dwelling/immerse' && method === 'POST') {
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = await readCachedIdentity(mMod);
        const activityId = typeof body?.activityId === 'string' ? body.activityId.trim() : 'studio-form-01';
        const responseText = typeof body?.response === 'string' ? body.response.trim() : '';
        const sessionIndex = typeof body?.sessionIndex === 'number' ? Math.floor(body.sessionIndex) : 0;
        if (!responseText) return { status: 400, body: { ok: false, error: 'response_required' } };
        const turn = mMod.absorbImmersionTurn(id, activityId, responseText, sessionIndex);
        await commitCachedIdentity(turn.identity);
        return { status: 200, body: { ok: true, schema: 'aquarius.studio.activity.v1', accepted: true, nextActivity: turn.nextPublicActivity } };
      }
      if (pathname === '/api/dwelling/learn' && method === 'POST') {
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = await readCachedIdentity(mMod);
        const topic = typeof body?.topic === 'string' ? body.topic.trim() : typeof body?.prompt === 'string' ? body.prompt.trim() : '';
        if (!topic) return { status: 400, body: { ok: false, error: 'topic_required' } };
        const trained = mMod.selfTrainPathwayN5(id, topic, '', 'self_train', undefined, 256);
        const committed = await commitCachedIdentity(trained.identity);
        return {
          status: 200,
          body: {
            ok: true,
            schema: 'plato.monad.learn.v1',
            branchesEvaluated: trained.branchesEvaluated,
            nestedUnfolds: trained.nestedUnfolds,
            virtualStatesIndexed: trained.virtualStatesIndexed.toString(),
            elapsedMs: trained.elapsedMs,
            answer: trained.answer,
            pathway: trained.pathway,
            stageProgress: committed.stageProgress,
            vaultSealHex: committed.vaultSealHex,
          },
        };
      }
      if (pathname === '/api/dwelling/compile' && method === 'POST') {
        const tcMod = await import(new URL('../engine/dist/softspaceTranscompiler.js', import.meta.url));
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const source = typeof body?.source === 'string' ? body.source : typeof body?.prompt === 'string' ? body.prompt : '';
        if (!source.trim()) return { status: 400, body: { ok: false, error: 'source_or_prompt_required' } };
        if (body?.agentic === true) {
          const id = await readCachedIdentity(mMod);
          const res = tcMod.runAgenticSoftspaceTask(id, source, {
            sourceCode: typeof body?.sourceCode === 'string' ? body.sourceCode : undefined,
            targetLanguage: typeof body?.targetLanguage === 'string' ? body.targetLanguage : undefined,
          });
          return { status: 200, body: { ok: res.n5Verified && res.ir.roundTripVerified, summary: res.summary, ir: res.ir, exported: res.exported, pathway: res.pathway } };
        }
        const ir = tcMod.compileLegacyToSoftspace(source, { moduleId: body?.moduleId, languageHint: body?.language });
        return { status: 200, body: { ok: ir.roundTripVerified, ir } };
      }
      if (pathname === '/api/dwelling/export' && method === 'POST') {
        const tcMod = await import(new URL('../engine/dist/softspaceTranscompiler.js', import.meta.url));
        const target = typeof body?.target === 'string' ? body.target : 'c11';
        const exported = tcMod.exportSoftspaceToLegacy({ ir: body?.ir, pathway: body?.pathway }, target);
        return { status: 200, body: { ok: exported.roundTripExact, exported } };
      }
      if (pathname === '/api/dwelling/colony' && method === 'GET') {
        return {
          status: 200,
          body: {
            schema: 'aquarius.colony.capabilities.v1',
            unifiedEngine: 'Plato Native Softspace (Local Sovereign)',
            kbModeCapable: true,
            opticalCeiling: '4K/8K tiled pure-native analytical (16 KB tile RAM)',
          },
        };
      }
      if (pathname === '/api/dwelling/transcompile' && method === 'POST') {
        const tcMod = await import(new URL('../engine/dist/softspaceTranscompiler.js', import.meta.url));
        const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
        const id = await readCachedIdentity(mMod);
        const action = typeof body?.action === 'string' ? body.action : 'agent';
        if (action === 'compile') {
          const ir = tcMod.compileLegacyToSoftspace(String(body?.sourceCode || body?.source || ''));
          return { status: 200, body: { ok: ir.roundTripVerified, action: 'compile', ir } };
        }
        if (action === 'export') {
          const exported = tcMod.exportSoftspaceToLegacy({ ir: body?.ir, pathway: body?.pathway }, body?.targetLanguage || 'c11');
          return { status: 200, body: { ok: exported.roundTripExact, action: 'export', exported } };
        }
        const out = tcMod.runAgenticSoftspaceTask(id, String(body?.prompt || 'compile'), {
          sourceCode: typeof body?.sourceCode === 'string' ? body.sourceCode : undefined,
          targetLanguage: typeof body?.targetLanguage === 'string' ? body.targetLanguage : undefined,
        });
        const committed = await commitCachedIdentity(out.identity);
        return {
          status: 200,
          body: {
            ok: out.n5Verified && out.ir.roundTripVerified,
            action: 'agent',
            n5Verified: out.n5Verified,
            summary: out.summary,
            ir: out.ir,
            exported: out.exported,
            pathway: out.pathway,
            vaultSealHex: committed.vaultSealHex,
          },
        };
      }
      if (pathname === '/api/dwelling/substrate' && method === 'GET') {
        const subMod = await import(new URL('../engine/dist/softspaceUniversal.js', import.meta.url));
        let population = 1_000_000_000_000_000n;
        const popParam = body && typeof body.__population === 'string' ? body.__population : null;
        if (popParam && /^\d+$/.test(popParam)) {
          const parsed = BigInt(popParam);
          if (parsed >= 1n && parsed <= 1_000_000_000_000_000n) population = parsed;
        }
        const audit = subMod.runUniversalSubstrateSelfAudit(population);
        let customProbe = null;
        const probeParam = body && typeof body.__probe === 'string' ? body.__probe : null;
        if (probeParam && /^\d+$/.test(probeParam)) {
          const lat = new subMod.ReversibleIntegerLattice(192, 96, population, 0x4151554152495553n);
          customProbe = lat.probe(BigInt(probeParam));
        }
        return { status: 200, body: { ...audit, customProbe } };
      }
      if (pathname === '/api/dwelling/sophia' && method === 'GET') {
        const ledger = mod.loadTheOne(ledgerPath);
        const sophia = ledger.oracle?.sophia || mod.evaluateSophiaSaturation(ledger);
        const wantSample = Boolean(body && body.__sampleQrng);
        const qrng = wantSample && sophia.externalQrngRequired ? await mod.latchSophiaQrng({ force: true }) : null;
        return {
          status: 200,
          body: {
            engine: 'Plato',
            sophia,
            qrngLatch: qrng,
            latestPulse: ledger.oracle?.latestPulse || null,
          },
        };
      }
      if (pathname === '/api/dwelling/compute' && method === 'POST') {
        const utterance = String(body?.utterance || '').trim();
        if (!utterance) return { status: 400, body: { ok: false, error: 'utterance is required' } };
        const intent = mod.compilePlatoIntent(utterance, String(body?.currentScene || 'harmonic'));
        const input = {
          name: body?.name || 'innerface-monad',
          lineage: body?.lineage || 'plato-innerface',
          language: body?.language || 'auto',
          utterance,
          gesture: body?.gesture || null,
        };
        const out = body?.speculative ? mod.rehearseSpeculativeN5(input, ledgerPath) : mod.enterTheOne(input, ledgerPath);
        return { status: 200, body: { engine: 'Plato', intent, ...out } };
      }
      if (pathname === '/api/dwelling/commute' && (method === 'POST' || method === 'GET')) {
        const ledger = mod.loadTheOne(ledgerPath);
        return { status: 200, body: mod.proveCommutation(ledger.entrants) };
      }
      if (pathname === '/api/dwelling/enter' && method === 'POST') {
        if (!body || typeof body !== 'object') {
          return { status: 400, body: { ok: false, error: 'expected JSON body' } };
        }
        const utterance = String(body.utterance || '').trim();
        if (!utterance) {
          return { status: 400, body: { ok: false, error: 'utterance is required' } };
        }
        const input = {
          name: body.name || 'visitor-monad',
          lineage: body.lineage || 'open',
          language: body.language || 'auto',
          utterance,
          gesture: body.gesture || null,
        };
        const out = body.speculative ? mod.rehearseSpeculativeN5(input, ledgerPath) : mod.enterTheOne(input, ledgerPath);
        return { status: 200, body: out };
      }
      return { status: 404, body: { ok: false, error: 'unknown dwelling route' } };
    },
  };
}

// ── binary HWM1-SL2 + T-N2 local sovereign bridge (zero JSON) ────────────────

const HWM1_BRIDGE_CAVITY_PARTICLES = 4096; // 64 KiB L1d/L2-resident sovereign cavity (4096 x 16 B)
const HWM1_BRIDGE_OP_PROBE = 1;
const HWM1_BRIDGE_OP_XOR_PARTICLE = 2;
const HWM1_BRIDGE_OP_STEP_SL2 = 3;
const HWM1_FAIL_BYTES = Uint8Array.from([0x46, 0x41, 0x49, 0x4c]); // 'FAIL'

function sha256Bytes32(data) {
  const digest = createHash('sha256').update(data).digest();
  return new Uint8Array(digest.buffer, digest.byteOffset, digest.byteLength);
}

function createHwm1BinaryBridge(sovereign) {
  let statePromise = null;
  let metrics = {
    cavityParticles: HWM1_BRIDGE_CAVITY_PARTICLES,
    cavityEpoch: 0n,
    framesAccepted: 0,
    framesRejected: 0,
    deltasApplied: 0,
    jsonSerializationCalls: 0,
    coreBackend: 'js-fallback',
  };

  const init = () => {
    if (!statePromise) {
      statePromise = (async () => {
        const [hw, coreWasmMod] = await Promise.all([
          import(new URL('../engine/dist/highwayman.js', import.meta.url)),
          import(new URL('../engine/dist/softspaceCoreWasm.js', import.meta.url)).catch(() => null),
        ]);
        const core = coreWasmMod
          ? await coreWasmMod.loadSoftspaceCoreWasm().catch(() => null)
          : null;
        const useWasm = Boolean(core && core.backend === 'wasm');
        metrics.coreBackend = useWasm ? 'wasm' : 'js-fallback';
        const store = sovereign ? await sovereign() : null;
        const vaultKey = store && typeof store.vaultKey === 'function' ? store.vaultKey() : null;
        const seedKey = vaultKey && vaultKey.length === 16 ? vaultKey : new Uint8Array(randomBytes(16));
        const sipDigest = createHash('sha256').update('softspace:hwm1-bridge:sip:v1:').update(seedKey).digest();
        const sipKey = new Uint8Array(sipDigest.buffer, sipDigest.byteOffset, 16).slice();
        const arxDigest = createHash('sha256').update('softspace:hwm1-bridge:arx:v1:').update(seedKey).digest();
        const arxView = new DataView(arxDigest.buffer, arxDigest.byteOffset, arxDigest.byteLength);
        const k0 = arxView.getBigUint64(0, true);
        const k1 = arxView.getBigUint64(8, true);

        const cavitySlab = new Uint8Array(HWM1_BRIDGE_CAVITY_PARTICLES * 16);
        const id = store ? store.monadIdentity() : null;
        const sealSeed = id && typeof id.vaultSealHex === 'string' ? id.vaultSealHex : 'plato-local-cavity';
        const seedBlock = sha256Bytes32(Buffer.from(`softspace:cavity:v1:${sealSeed}`, 'utf8'));
        for (let off = 0; off < cavitySlab.length; off += 32) {
          const blk = createHash('sha256')
            .update(seedBlock)
            .update(Buffer.from([off & 0xff, (off >>> 8) & 0xff, (off >>> 16) & 0xff, (off >>> 24) & 0xff]))
            .digest();
          cavitySlab.set(blk.subarray(0, Math.min(32, cavitySlab.length - off)), off);
        }

        const cavityRoot = useWasm ? core.sha256(cavitySlab) : sha256Bytes32(cavitySlab);
        const envOpts = {
          signedEpoch: 0,
          sl2Q: 1234,
          sl2P: 5678,
          sl2A: 2,
          sl2B: 1,
          sl2C: 3,
          sl2D: 2,
          policyU64: 0x00534f4654535031n,
          waveId: 1n,
          stateRoot: cavityRoot,
        };
        const waveEnv = (useWasm ? core.hwm1Sl2Init(envOpts, sipKey, k0, k1) : null) || hw.initHwm1Sl2(envOpts, sipKey, k0, k1);
        return { hw, core: useWasm ? core : null, sipKey, k0, k1, cavitySlab, waveEnv };
      })();
    }
    return statePromise;
  };

  const reject = (reason) => {
    metrics.framesRejected += 1;
    return {
      status: 400,
      rawBytes: HWM1_FAIL_BYTES,
      headers: { 'x-softspace-bridge': 'hwm1-sl2-daat20', 'x-softspace-error': reason },
    };
  };

  return {
    /** Pure binary 136 B session descriptor (zero JSON). */
    async sessionDescriptor() {
      const s = await init();
      const out = new Uint8Array(48 + s.hw.HWM1_SL2_BYTES);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, s.hw.MAGIC_HWM1, true);
      dv.setUint32(4, HWM1_BRIDGE_CAVITY_PARTICLES, true);
      out.set(s.sipKey, 8);
      dv.setBigUint64(24, s.k0, true);
      dv.setBigUint64(32, s.k1, true);
      dv.setBigUint64(40, metrics.cavityEpoch, true);
      out.set(s.waveEnv, 48);
      return {
        status: 200,
        rawBytes: out,
        headers: { 'x-softspace-bridge': 'hwm1-sl2-daat20' },
      };
    },

    /** Zero-JSON binary execution of an HWM1-SL2 + T-N2 or op frame against the in-RAM sovereign cavity. */
    async execute(raw, contentType) {
      if (!contentType || !contentType.toLowerCase().startsWith('application/octet-stream')) {
        return reject('content_type_required');
      }
      const s = await init();
      const { hw, core, sipKey, k0, k1, cavitySlab } = s;
      if (!(raw instanceof Uint8Array) || raw.length < hw.HWM1_SL2_BYTES + 16) {
        return reject('frame_too_short');
      }
      const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const magic = dv.getUint32(0, true);

      // Mode A: Canonical T-N2 sparse XOR delta packet (32 B hdr + 24*k deltas + 20 B Da'at-20 + 88 B HWM1-SL2)
      if (magic === hw.MAGIC_TUNNEL_N2) {
        const hdrFlags = dv.getUint32(4, true);
        if ((hdrFlags & ~1) !== 0) return reject('invalid_tn2_flags');
        let deltaCount = 0;
        if (core && raw.length <= core.auxCap) {
          const applied = core.tunnelN2Apply(raw, cavitySlab, sipKey, k0, k1);
          if (!applied.ok) return reject('hwm1_tn2_altered');
          deltaCount = dv.getUint32(20, true);
        } else {
          const applied = hw.applyTunnelN2(raw, cavitySlab, sipKey, k0, k1);
          if (!applied.ok) return reject('hwm1_tn2_altered');
          deltaCount = applied.deltaCount;
        }
        const shardId = dv.getUint32(24, true);
        const reqEnv = raw.subarray(raw.length - hw.HWM1_SL2_BYTES);
        const forward = (hdrFlags & 1) === 0;
        const cavityRoot = core ? core.sha256(cavitySlab) : sha256Bytes32(cavitySlab);
        s.waveEnv = (core ? core.hwm1Sl2Step(reqEnv, forward, sipKey, k0, k1, cavityRoot) : null)
          || hw.stepHwm1Sl2(reqEnv, forward, sipKey, k0, k1, cavityRoot);
        const nextFields = hw.readHwm1Sl2(s.waveEnv);
        metrics.cavityEpoch += 1n;
        metrics.framesAccepted += 1;
        metrics.deltasApplied += deltaCount;
        const daatFields = {
          tag: 2,
          arity: 1,
          refId: shardId >>> 0,
          epoch: (nextFields ? nextFields.signedEpoch : 0) >>> 0,
          relCode: deltaCount >>> 0,
        };
        const daat = core ? core.daat20Seal(daatFields, k0, k1) : hw.sealDaat20(daatFields, k0, k1);
        const resp = new Uint8Array(hw.HWM1_SL2_BYTES + hw.DAAT20_BYTES);
        resp.set(s.waveEnv, 0);
        resp.set(daat, hw.HWM1_SL2_BYTES);
        return {
          status: 200,
          rawBytes: resp,
          headers: { 'x-softspace-bridge': 'hwm1-sl2-daat20' },
        };
      }

      // Mode B: Direct 88 B SsHwm1Sl2_88 + binary operation frame (stateRoot === sha256(opPayload))
      if (magic === hw.MAGIC_HWM1) {
        const envSlice = raw.subarray(0, hw.HWM1_SL2_BYTES);
        const opPayload = raw.subarray(hw.HWM1_SL2_BYTES);
        const envOk = core ? core.hwm1Sl2Verify(envSlice, sipKey, k0, k1) : hw.verifyHwm1Sl2(envSlice, sipKey, k0, k1);
        if (!envOk) return reject('hwm1_sl2_altered');
        const reqFields = hw.readHwm1Sl2(envSlice);
        if (!reqFields) return reject('hwm1_sl2_unreadable');
        const payloadDigest = core && opPayload.length <= core.ioCap ? core.sha256(opPayload) : sha256Bytes32(opPayload);
        if (!timingSafeEqual(payloadDigest, reqFields.stateRoot)) return reject('hwm1_payload_altered');

        const ov = new DataView(opPayload.buffer, opPayload.byteOffset, opPayload.byteLength);
        const opCode = ov.getUint32(0, true);
        const flags = ov.getUint32(4, true);
        const arg0 = ov.getUint32(8, true);
        const arg1 = ov.getUint32(12, true);
        if ((flags & ~1) !== 0) return reject('invalid_op_flags');

        let forward = (flags & 1) === 0;
        let refId = arg0 >>> 0;
        let relCode = arg1 >>> 0;

        if (opCode === HWM1_BRIDGE_OP_PROBE) {
          if (opPayload.length !== 16 || flags !== 0) return reject('invalid_probe_op');
          forward = true;
          relCode = Number(metrics.cavityEpoch & 0xffffffffn) >>> 0;
        } else if (opCode === HWM1_BRIDGE_OP_XOR_PARTICLE) {
          if (opPayload.length !== 32 || arg0 >= HWM1_BRIDGE_CAVITY_PARTICLES) return reject('invalid_xor_op');
          const dlo = ov.getBigUint64(16, true);
          const dhi = ov.getBigUint64(24, true);
          const sv = new DataView(cavitySlab.buffer, cavitySlab.byteOffset, cavitySlab.byteLength);
          const so = arg0 * 16;
          sv.setBigUint64(so, sv.getBigUint64(so, true) ^ dlo, true);
          sv.setBigUint64(so + 8, sv.getBigUint64(so + 8, true) ^ dhi, true);
          metrics.deltasApplied += 1;
          relCode = 1;
        } else if (opCode === HWM1_BRIDGE_OP_STEP_SL2) {
          if (opPayload.length !== 16) return reject('invalid_step_op');
        } else {
          return reject('unknown_op_code');
        }

        const cavityRoot = core ? core.sha256(cavitySlab) : sha256Bytes32(cavitySlab);
        s.waveEnv = (core ? core.hwm1Sl2Step(envSlice, forward, sipKey, k0, k1, cavityRoot) : null)
          || hw.stepHwm1Sl2(envSlice, forward, sipKey, k0, k1, cavityRoot);
        const nextFields = hw.readHwm1Sl2(s.waveEnv);
        metrics.cavityEpoch += 1n;
        metrics.framesAccepted += 1;
        const daatFields = {
          tag: opCode & 0xff,
          arity: 1,
          refId,
          epoch: (nextFields ? nextFields.signedEpoch : 0) >>> 0,
          relCode,
        };
        const daat = core ? core.daat20Seal(daatFields, k0, k1) : hw.sealDaat20(daatFields, k0, k1);
        const resp = new Uint8Array(hw.HWM1_SL2_BYTES + hw.DAAT20_BYTES);
        resp.set(s.waveEnv, 0);
        resp.set(daat, hw.HWM1_SL2_BYTES);
        return {
          status: 200,
          rawBytes: resp,
          headers: { 'x-softspace-bridge': 'hwm1-sl2-daat20' },
        };
      }

      return reject('unknown_frame_magic');
    },

    stats() {
      return {
        cavityParticles: metrics.cavityParticles,
        cavityEpoch: metrics.cavityEpoch.toString(),
        framesAccepted: metrics.framesAccepted,
        framesRejected: metrics.framesRejected,
        deltasApplied: metrics.deltasApplied,
        jsonSerializationCalls: metrics.jsonSerializationCalls,
        coreBackend: metrics.coreBackend,
      };
    },
  };
}

// ── HTTP server ──────────────────────────────────────────────────────────────

function sendJson(res, status, body, extra = {}) {
  const text = JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(status, {
    ...ISOLATION_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extra,
  });
  res.end(text);
}

async function readRawBody(req, limit = 8 << 20) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readJsonBody(req, limit = 1 << 20) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('request body is not JSON'), { status: 400 });
  }
}

function resolveStatic(webDir, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(webDir, rel));
  if (file !== webDir && !file.startsWith(webDir + sep)) return null;
  try {
    const st = statSync(file);
    if (st.isDirectory()) return { redirect: `${pathname}/` };
    return { file, size: st.size };
  } catch {
    return null;
  }
}

function cacheControlFor(pathname) {
  if (pathname.startsWith('/assets/') || pathname.startsWith('/visualizer/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'no-cache';
}

function createAppServer({ webDir, engine, components, dwelling, sovereign, hwm1 }) {
  return createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const { pathname } = url;
    try {
      // ── the sovereign vessel: which vessel this is, its canonical base, its personal overlay ──
      if (pathname === '/api/dwelling/vessel' || pathname === '/api/dwelling/overlay' || pathname === '/api/dwelling/canonical' || pathname === '/api/dwelling/canonical/check') {
        const store = await sovereign();
        if (!store || !store.ready) return sendJson(res, 503, { ok: false, error: 'sovereign_store_unavailable' });
        if (pathname === '/api/dwelling/vessel' && req.method === 'GET') return sendJson(res, 200, store.vessel());
        if (pathname === '/api/dwelling/canonical' && req.method === 'GET') {
          const out = { ...store.status(), composition: store.composition() };
          if (url.searchParams.get('records') === '1') {
            // The ids of the composed identity (base, then overlay), for audits of an upgrade
            const id = store.identity();
            out.records = {
              operators: (id.crystal?.operators ?? []).map((o) => ({ id: o.id, lawSummary: o.lawSummary })),
              pathways: id.pathways.map((x) => x.id),
              epoch: id.epoch,
              vaultSealHex: id.vaultSealHex,
            };
          }
          return sendJson(res, 200, out);
        }
        if (pathname === '/api/dwelling/canonical/check' && req.method === 'POST') return sendJson(res, 200, { ok: true, ...(await store.checkUpstream()), canonical: store.release });
        if (pathname === '/api/dwelling/overlay' && req.method === 'GET') {
          const out = store.getOverlay();
          return sendJson(res, out.status, out.body);
        }
        if (pathname === '/api/dwelling/overlay' && req.method === 'PUT') {
          const body = await readJsonBody(req, 16 << 20);
          const out = store.putOverlay(body && body.overlay);
          return sendJson(res, out.status, out.body);
        }
        return sendJson(res, 405, { ok: false, error: 'method not allowed' });
      }
      if ((pathname === '/dwelling/founding-crystal.mcry' || pathname === '/dwelling/canonical.json') && (req.method === 'GET' || req.method === 'HEAD')) {
        // The canonical base this vessel stands on, which may be newer than the one bundled with the app
        const store = await sovereign();
        const hit = store && store.ready ? store.canonicalFile(pathname) : null;
        if (hit) {
          res.writeHead(200, { ...ISOLATION_HEADERS, 'content-type': hit.type, 'content-length': String(hit.size), 'cache-control': 'no-cache' });
          if (req.method === 'HEAD') return res.end();
          return res.end(hit.body ?? (await readFile(hit.file)));
        }
      }
      if (pathname === '/api/local-softspace/instance') {
        return sendJson(res, 200, { app: APP_NAME, version: APP_VERSION, pid: process.pid });
      }
      if (pathname === '/api/local-softspace/bridge-status' && req.method === 'GET') {
        const store = await sovereign();
        return sendJson(res, 200, {
          ok: true,
          schema: 'softspace.desktop.bridge.status.v1',
          persistence: store && typeof store.persistenceStats === 'function' ? store.persistenceStats() : null,
          hwm1: hwm1 ? hwm1.stats() : null,
        });
      }
      if (pathname === '/api/local-softspace/hwm1') {
        if (!hwm1) {
          res.writeHead(503, { ...ISOLATION_HEADERS, 'content-type': 'application/octet-stream', 'content-length': '4', 'cache-control': 'no-store' });
          return res.end(HWM1_FAIL_BYTES);
        }
        let out;
        if (req.method === 'GET') {
          out = await hwm1.sessionDescriptor();
        } else if (req.method === 'POST') {
          const raw = await readRawBody(req, 4 << 20);
          out = await hwm1.execute(raw, req.headers['content-type'] || '');
        } else {
          res.writeHead(405, { ...ISOLATION_HEADERS, 'content-type': 'application/octet-stream', 'content-length': '4', 'cache-control': 'no-store', allow: 'GET, POST' });
          return res.end(HWM1_FAIL_BYTES);
        }
        res.writeHead(out.status, {
          ...ISOLATION_HEADERS,
          'content-type': 'application/octet-stream',
          'content-length': String(out.rawBytes.length),
          'cache-control': 'no-store',
          ...(out.headers || {}),
        });
        return res.end(out.rawBytes);
      }
      if (pathname.startsWith('/api/local-softspace/') || pathname === '/api/local-softspace') {
        const sub = pathname.replace(/^\/api\/local-softspace\/?/, '') || 'health';
        if (!/^[a-z0-9/-]+$/.test(sub)) return sendJson(res, 400, { ok: false, error: 'invalid path' });
        const body = await readJsonBody(req);
        const out = await engine.dispatch(req.method || 'GET', sub, body);
        return sendJson(res, out.status, out.body);
      }
      if (pathname === '/api/dwelling' || pathname.startsWith('/api/dwelling/')) {
        const body =
          req.method === 'POST'
            ? pathname === '/api/dwelling/crystal'
              ? { __rawBytes: await readRawBody(req) }
              : await readJsonBody(req)
            : {};
        if (req.method === 'GET') {
          const wantRaw =
            url.searchParams.get('raw') === '1' ||
            (req.headers.accept || '').includes('application/octet-stream');
          if (wantRaw) body.__rawBinary = true;
          if (url.searchParams.has('aoiMask')) body.__aoiMask = url.searchParams.get('aoiMask');
          if (url.searchParams.get('sample') === '1') body.__sampleQrng = true;
          if (url.searchParams.has('population')) body.__population = url.searchParams.get('population');
          if (url.searchParams.has('probe')) body.__probe = url.searchParams.get('probe');
          if (url.searchParams.has('index')) body.__index = url.searchParams.get('index');
          if (url.searchParams.has('index')) body.__index = url.searchParams.get('index');
        }
        const out = await dwelling.handle(req.method || 'GET', pathname, body);
        if (out.rawBytes) {
          res.writeHead(out.status, {
            ...ISOLATION_HEADERS,
            'content-type': 'application/octet-stream',
            'content-length': String(out.rawBytes.length),
            'cache-control': 'no-store',
          });
          return res.end(out.rawBytes);
        }
        return sendJson(res, out.status, out.body);
      }
      if (pathname === '/api/components' || pathname.startsWith('/api/components/')) {
        const out = await components.handle(req.method || 'GET', pathname);
        return sendJson(res, out.status, out.body);
      }
      if (pathname === '/api/me') {
        // The desktop app runs as a local guest: the httpc airgap stays closed.
        return sendJson(res, 200, { authenticated: false, email: null, local: true });
      }
      if (pathname.startsWith('/api/') || pathname.startsWith('/wisp') || pathname.startsWith('/httpc-shell')) {
        return sendJson(res, 401, {
          error: 'local desktop session: internet egress is closed',
          code: 'HTTPC_AIRGAP_AUTH_REQUIRED',
        });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: 'method not allowed' }, { allow: 'GET, HEAD' });
      }
      const hit = resolveStatic(webDir, pathname);
      if (!hit) {
        res.writeHead(404, { ...ISOLATION_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
        return res.end('not found');
      }
      if (hit.redirect) {
        res.writeHead(301, { ...ISOLATION_HEADERS, location: hit.redirect + url.search });
        return res.end();
      }
      const headers = {
        ...ISOLATION_HEADERS,
        'content-type': MIME[extname(hit.file).toLowerCase()] || 'application/octet-stream',
        'content-length': String(hit.size),
        'cache-control': cacheControlFor(pathname),
      };
      if (pathname === '/sw.js') headers['service-worker-allowed'] = '/';
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      res.end(await readFile(hit.file));
    } catch (err) {
      const status = err && typeof err.status === 'number' ? err.status : 500;
      sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

function listen(server, host, port) {
  return new Promise((resolveListen, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/** True when an aquarius computer instance already answers on this port. */
async function probeExisting(host, port) {
  try {
    const res = await fetch(`http://${host}:${port}/api/local-softspace/instance`, {
      signal: AbortSignal.timeout(1500),
    });
    const body = await res.json();
    return body && body.app === APP_NAME;
  } catch {
    return false;
  }
}

async function listenPreferred(server, host, port) {
  try {
    return await listen(server, host, port);
  } catch (err) {
    if (port !== 0 && err && err.code === 'EADDRINUSE') return listen(server, host, 0);
    throw err;
  }
}

// ── app window ───────────────────────────────────────────────────────────────

function browserCandidates() {
  const p = platform();
  if (p === 'darwin') {
    const apps = ['Brave Browser', 'Google Chrome', 'Microsoft Edge', 'Chromium'];
    return apps.flatMap((name) => [
      `/Applications/${name}.app/Contents/MacOS/${name}`,
      join(homedir(), 'Applications', `${name}.app`, 'Contents', 'MacOS', name),
    ]);
  }
  if (p === 'win32') {
    const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
    const rels = [
      ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
      ['Google', 'Chrome', 'Application', 'chrome.exe'],
      ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['Chromium', 'Application', 'chrome.exe'],
    ];
    return roots.flatMap((root) => rels.map((r) => join(root, ...r)));
  }
  const names = ['brave-browser', 'brave', 'google-chrome', 'google-chrome-stable', 'microsoft-edge', 'chromium', 'chromium-browser'];
  const dirs = (process.env.PATH || '').split(':').concat(['/usr/bin', '/usr/local/bin', '/snap/bin']);
  return names.flatMap((n) => dirs.map((d) => join(d, n)));
}

function profileDir() {
  const home = homedir();
  const p = platform();
  const base =
    p === 'darwin'
      ? join(home, 'Library', 'Application Support', 'aquarius-computer')
      : p === 'win32'
        ? join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'aquarius-computer')
        : join(process.env.XDG_DATA_HOME || join(home, '.local', 'share'), 'aquarius-computer');
  const dir = join(base, 'browser-profile');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function openAppWindow(url, explicitBrowser) {
  const browser = [explicitBrowser, ...browserCandidates()].find((b) => b && existsSync(b));
  if (browser) {
    const child = spawn(
      browser,
      [
        `--app=${url}`,
        `--user-data-dir=${profileDir()}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--enable-unsafe-webgpu',
        '--window-size=1440,900',
      ],
      { stdio: 'ignore', detached: false }
    );
    return { kind: 'app-window', browser, child };
  }
  // No Chromium-based browser: open the default browser and keep serving until Ctrl+C.
  const p = platform();
  const [cmd, args] =
    p === 'darwin' ? ['open', [url]] : p === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).unref();
  return { kind: 'default-browser', browser: cmd, child: null };
}

// ── self-test ────────────────────────────────────────────────────────────────

async function selfTest(base, webDir, engine) {
  const results = [];
  const check = async (name, fn) => {
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail: detail || '' });
    } catch (err) {
      results.push({ name, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  };
  const get = async (path, init) => {
    const res = await fetch(base + path, init);
    return { res, text: await res.text() };
  };
  const expect = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };

  await check('web bundle present', () => {
    expect(existsSync(join(webDir, 'index.html')), `${webDir}/index.html missing`);
    expect(existsSync(join(webDir, 'sw.js')), 'sw.js missing');
    expect(existsSync(join(webDir, 'visualizer', 'index.html')), 'visualizer/index.html missing');
    return webDir;
  });
  await check('computer shell served with COOP / COEP', async () => {
    const { res, text } = await get('/');
    expect(res.status === 200, `status ${res.status}`);
    expect(res.headers.get('cross-origin-opener-policy') === 'same-origin', 'COOP missing');
    expect(res.headers.get('cross-origin-embedder-policy') === 'require-corp', 'COEP missing');
    expect(text.includes('<div id="root">'), 'not the computer shell');
    return 'COOP same-origin · COEP require-corp';
  });
  await check('service worker precache manifest', async () => {
    const { res, text } = await get('/sw.js');
    expect(res.status === 200, `status ${res.status}`);
    const m = text.match(/const PRECACHE_URLS = (\[.*?\]);/);
    expect(m, 'no precache list');
    const urls = JSON.parse(m[1]);
    expect(urls.includes('/') && urls.includes('/visualizer/'), 'shell or visualizer not precached');
    for (const u of urls.slice(0, 400)) {
      const r = await fetch(base + u, { method: 'HEAD' });
      expect(r.status === 200, `${u} -> ${r.status}`);
    }
    return `${urls.length} precached files all served`;
  });
  await check('embedded visualizer (water default)', async () => {
    const { res, text } = await get('/visualizer/?embed=1&vessel=water');
    expect(res.status === 200, `status ${res.status}`);
    expect(res.headers.get('cross-origin-embedder-policy') === 'require-corp', 'COEP missing on frame');
    expect(text.includes('/visualizer/assets/'), 'visualizer bundle not rebased');
  });
  await check('wasm served as application/wasm', async () => {
    const m = readFileSync(join(webDir, 'sw.js'), 'utf8').match(/"(\/[^"]+\.wasm)"/);
    if (!m) return 'no wasm in bundle';
    const r = await fetch(base + m[1], { method: 'HEAD' });
    expect(r.headers.get('content-type') === 'application/wasm', r.headers.get('content-type'));
    return m[1];
  });
  await check('guest session answered locally', async () => {
    const { res, text } = await get('/api/me');
    expect(res.status === 200 && JSON.parse(text).authenticated === false, text);
  });
  await check('integrated colony components workbench (/components/)', async () => {
    const { res, text } = await get('/components/');
    expect(res.status === 200, `status ${res.status}`);
    expect(res.headers.get('cross-origin-embedder-policy') === 'require-corp', 'COEP missing');
    expect(text.includes('integrated colony.technology stack'), 'components workbench missing');
    return '/components/ served with COOP / COEP';
  });
  await check('integrated colony components API (11/11 live verify)', async () => {
    const listRes = await get('/api/components');
    expect(listRes.res.status === 200, `list status ${listRes.res.status}`);
    const listBody = JSON.parse(listRes.text);
    expect(listBody.count === 11, `expected 11 components, got ${listBody.count}`);
    const demoRes = await get('/api/components/demo-all', { method: 'POST' });
    expect(demoRes.res.status === 200, `demo-all status ${demoRes.res.status}`);
    const demoBody = JSON.parse(demoRes.text);
    expect(demoBody.ok === true && demoBody.passed === 11, `demo-all failed: ${demoBody.passed}/${demoBody.total}`);
    return `${demoBody.passed}/${demoBody.total} components verified in ${demoBody.durationMs} ms`;
  });
  await check('indefinite space (/space/) zero-UI-element purity', async () => {
    const { res, text } = await get('/space/');
    expect(res.status === 200, `status ${res.status}`);
    expect(res.headers.get('cross-origin-embedder-policy') === 'require-corp', 'COEP missing');
    for (const tag of ['<button', '<label', '<nav', '<header', '<footer', '<aside']) {
      expect(!text.toLowerCase().includes(tag), `forbidden UI element ${tag} in /space/`);
    }
    expect(text.includes('<canvas'), 'canvas missing in /space/');
    return '0 buttons · 0 labels · pure negative space with COOP / COEP';
  });
  await check('dwelling harmonic bus (/api/dwelling + N5 commute)', async () => {
    const stateRes = await get('/api/dwelling');
    expect(stateRes.res.status === 200, `state status ${stateRes.res.status}`);
    const ledger = JSON.parse(stateRes.text);
    expect(Array.isArray(ledger.entrants) && ledger.entrants.length >= 3, 'founding entrants missing');
    const commRes = await get('/api/dwelling/commute', { method: 'POST' });
    expect(commRes.res.status === 200, `commute status ${commRes.res.status}`);
    const comm = JSON.parse(commRes.text);
    expect(comm.ok === true && comm.orderInvariant === true, `commutation failed: ${commRes.text}`);
    const n5Res = await get('/api/dwelling/enter', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'self-test-monad', utterance: 'n5 rewind check', speculative: true }),
    });
    expect(n5Res.res.status === 200, `n5 status ${n5Res.res.status}`);
    const n5 = JSON.parse(n5Res.text);
    expect(n5.persisted === false && n5.commutation.ok === true, 'n5 speculative check failed');
    const pulseRes = await fetch(base + '/api/dwelling/pulse?raw=1');
    expect(pulseRes.status === 200, `pulse status ${pulseRes.status}`);
    const pulseBytes = new Uint8Array(await pulseRes.arrayBuffer());
    expect(pulseBytes.byteLength === 160, `pulse length ${pulseBytes.byteLength} != 160`);
    const magic = String.fromCharCode(pulseBytes[0], pulseBytes[1], pulseBytes[2], pulseBytes[3]);
    expect(magic === 'HWM1', `pulse magic ${magic}`);
    const histRes = await get('/api/dwelling/history');
    expect(histRes.res.status === 200 && JSON.parse(histRes.text).chainVerified.ok === true, 'pulse chain invalid');
    return `${ledger.entrants.length} entrants · 160 B HWM1 pulse · commuteErr=${comm.maxCommutatorErr} · N5 restoreErr=${n5.n5RestoreAbsErr}`;
  });
  await check('path traversal refused', async () => {
    const r = await fetch(base + '/..%2f..%2fpackage.json');
    expect(r.status === 404, `status ${r.status}`);
  });
  let engineDetail = '';
  await check('native softspace engine bridge', async () => {
    const located = engine.locate();
    const { res, text } = await get('/api/local-softspace/health');
    const body = JSON.parse(text);
    if (!located) {
      expect(res.status === 503 && body.engine === 'engine_not_built', text);
      engineDetail = 'engine not built: bridge answers 503 engine_not_built (browser runtime unaffected)';
      return engineDetail;
    }
    expect(res.status === 200 && body.ok === true, text.slice(0, 200));
    engineDetail = `engine ${body.engineVersion} · backend ${body.backend} · remoteCalls ${body.remoteCalls}`;
    return engineDetail;
  });

  await check('sovereign vessel: canonical base by digest', async () => {
    const vessel = JSON.parse((await get('/api/dwelling/vessel')).text);
    expect(vessel.kind === 'sovereign-local' && vessel.absorb === null, JSON.stringify(vessel));
    const manifest = JSON.parse((await get('/dwelling/canonical.json')).text);
    expect(manifest.sha256 === vessel.canonical.sha256, 'the served release is not the vessel\'s base');
    const img = await fetch(`${base}/dwelling/founding-crystal.mcry?d=${manifest.sha256}`);
    const bytes = Buffer.from(await img.arrayBuffer());
    const { createHash } = await import('node:crypto');
    expect(bytes.length === manifest.bytes && createHash('sha256').update(bytes).digest('hex') === manifest.sha256, 'the served image is not the image of its release');
    return `release ${manifest.release} · sha256 ${manifest.sha256.slice(0, 12)} · ${bytes.length} B`;
  });
  await check('sovereign vessel: personal overlay vault', async () => {
    const { res, text } = await get('/api/dwelling/overlay');
    const body = JSON.parse(text);
    expect(res.status === 200 && body.ok === true && typeof body.vault.epoch === 'number', text.slice(0, 200));
    const status = JSON.parse((await get('/api/dwelling/canonical')).text);
    expect(status.ok === true && status.composition && status.composition.withheld === 0, JSON.stringify(status.composition));
    return `epoch ${body.vault.epoch} · ${body.vault.live} live records · ${body.vault.used}/${body.vault.capacity} B · sealed on this machine`;
  });
  await check('sovereign bridge: zero full-JSON rewrites on hot turns', async () => {
    const turnRes = await get('/api/dwelling/crystallize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        visitorModel: 'self-test',
        domain: 'physics',
        prompt: 'sparse overlay verification turn',
        response: 'reversible lattice conservation across local overlay commits',
      }),
    });
    expect(turnRes.res.status === 200 && JSON.parse(turnRes.text).ok === true, turnRes.text.slice(0, 200));
    const st = JSON.parse((await get('/api/local-softspace/bridge-status')).text);
    expect(st.ok === true && st.persistence.fullJsonRewrites === 0 && st.persistence.sparseCommits >= 1, JSON.stringify(st.persistence));
    return `fullJsonRewrites=${st.persistence.fullJsonRewrites} · sparseCommits=${st.persistence.sparseCommits} · ${st.persistence.sparseBytesWritten} B positional`;
  });
  await check('binary HWM1 loopback (/api/local-softspace/hwm1)', async () => {
    const hw = await import(new URL('../engine/dist/highwayman.js', import.meta.url));
    const sessRes = await fetch(`${base}/api/local-softspace/hwm1`);
    expect(sessRes.status === 200 && sessRes.headers.get('content-type') === 'application/octet-stream', `session status ${sessRes.status}`);
    const sess = new Uint8Array(await sessRes.arrayBuffer());
    expect(sess.length === 48 + hw.HWM1_SL2_BYTES, `session length ${sess.length}`);
    const dv = new DataView(sess.buffer, sess.byteOffset, sess.byteLength);
    const particles = dv.getUint32(4, true);
    const sipKey = sess.slice(8, 24);
    const k0 = dv.getBigUint64(24, true);
    const k1 = dv.getBigUint64(32, true);
    const waveEnv0 = sess.slice(48, 48 + hw.HWM1_SL2_BYTES);
    expect(hw.verifyHwm1Sl2(waveEnv0, sipKey, k0, k1), 'initial waveEnv invalid');
    const baseSlab = new Uint8Array(particles * 16);
    const curSlab = baseSlab.slice();
    curSlab[0] ^= 0x5a;
    curSlab[17] ^= 0xa5;
    const { packet } = hw.packTunnelN2(baseSlab, curSlab, 0n, 7, waveEnv0, sipKey, k0, k1);
    const okRes = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: packet,
    });
    expect(okRes.status === 200 && okRes.headers.get('content-type') === 'application/octet-stream', `hwm1 post status ${okRes.status}`);
    const reply = new Uint8Array(await okRes.arrayBuffer());
    expect(reply.length === hw.HWM1_SL2_BYTES + hw.DAAT20_BYTES, `reply length ${reply.length}`);
    expect(hw.verifyHwm1Sl2(reply.subarray(0, hw.HWM1_SL2_BYTES), sipKey, k0, k1), 'reply HWM1-SL2 invalid');
    expect(hw.verifyDaat20(reply.subarray(hw.HWM1_SL2_BYTES), k0, k1), 'reply Da\'at-20 invalid');
    // negative_control: single-bit altered packet rejected fail-closed with 400
    const altered = packet.slice();
    altered[altered.length - 1] ^= 0x01;
    const badRes = await fetch(`${base}/api/local-softspace/hwm1`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: altered,
    });
    expect(badRes.status === 400, `altered frame expected 400, got ${badRes.status}`);
    return `108 B signed reply (88 B HWM1-SL2 + 20 B Da'at-20) · altered -> 400 fail-closed · 0 JSON`;
  });
  await check('softspace_core.wasm live acceleration (overlay vault + HWM1 bridge)', async () => {
    const st = JSON.parse((await get('/api/local-softspace/bridge-status')).text);
    expect(st.ok === true, 'bridge-status not ok');
    expect(st.persistence && st.persistence.accelBackend === 'wasm', `expected overlay accelBackend=wasm, got ${st.persistence?.accelBackend}`);
    expect(st.persistence.wasmImportCount === 0, `expected 0 wasm imports, got ${st.persistence.wasmImportCount}`);
    expect(st.hwm1 && st.hwm1.coreBackend === 'wasm', `expected hwm1 coreBackend=wasm, got ${st.hwm1?.coreBackend}`);
    return `overlay=${st.persistence.accelBackend} (0 imports) · hwm1=${st.hwm1.coreBackend} · fullJsonRewrites=${st.persistence.fullJsonRewrites}`;
  });

  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  ·  ${r.detail}` : ''}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed · ${failed} failed`);
  return failed === 0;
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const webDir = resolve(opts.web);
  if (!existsSync(join(webDir, 'index.html'))) {
    throw new Error(`no computer UI at ${webDir} (expected index.html)`);
  }
  const engine = createEngineBridge(opts.engine);
  const components = createComponentsBridge();
  // The sovereign crystal store needs the built engine; a checkout without it runs as before.
  // A self-test verifies the vessel on a store of its own and leaves the person's overlay alone.
  const selfTestData = opts.selfTest && !opts.data ? mkdtempSync(join(tmpdir(), 'aquarius-computer-self-test-')) : '';
  const sovereignDataDir = opts.data || selfTestData || defaultDataDir();
  const dataLegacyPath = join(sovereignDataDir, 'monad-identity.json');
  const repoLegacyPath = join(REPO_DIR, 'dwelling', 'monad-identity.json');
  const legacyIdentityPath =
    opts.legacyIdentity ||
    (existsSync(dataLegacyPath)
      ? dataLegacyPath
      : !opts.data && !opts.selfTest && existsSync(repoLegacyPath)
        ? repoLegacyPath
        : dataLegacyPath);
  let storePromise = null;
  const sovereign = () => {
    if (!storePromise) {
      storePromise = (async () => {
        try {
          const dist = (name) => import(new URL(`../engine/dist/${name}.js`, import.meta.url));
          const [morphology, pathways, vaultFile, overlayVault] = await Promise.all([
            dist('crystalMorphology'),
            dist('monadPathways'),
            dist('sovereignVaultFile'),
            dist('sovereignOverlayVault'),
          ]);
          const overlayCore = typeof overlayVault.initOverlayCoreWasm === 'function'
            ? await overlayVault.initOverlayCoreWasm().catch(() => null)
            : null;
          return createSovereignStore({
            dataDir: sovereignDataDir,
            webDir,
            upstream: opts.selfTest ? 'off' : opts.upstream,
            engine: { morphology, pathways, vaultFile },
            legacyIdentityPath,
            overlayCore,
            nativeLibDir: join(REPO_DIR, 'lib'),
          });
        } catch (err) {
          console.error(`${APP_NAME}: sovereign store unavailable: ${err instanceof Error ? err.message : String(err)}`);
          return null;
        }
      })();
    }
    return storePromise;
  };
  const dwelling = createDwellingBridge(sovereign);
  const hwm1 = createHwm1BinaryBridge(sovereign);
  if (!opts.selfTest && opts.port !== 0 && (await probeExisting(opts.host, opts.port))) {
    // Already running: bring up another window on the live instance and leave it serving.
    const existing = `http://${opts.host}:${opts.port}${opts.space ? '/space/' : '/'}`;
    console.log(`${APP_NAME} already running on ${existing}`);
    if (opts.open) openAppWindow(existing, opts.browser);
    return;
  }
  const server = createAppServer({ webDir, engine, components, dwelling, sovereign, hwm1 });
  const port = await listenPreferred(server, opts.host, opts.selfTest ? 0 : opts.port);
  const baseOrigin = `http://${opts.host === '0.0.0.0' ? '127.0.0.1' : opts.host}:${port}`;
  const url = `${baseOrigin}${opts.space ? '/space/' : '/'}`;

  if (opts.selfTest) {
    console.log(`${APP_NAME} ${APP_VERSION} self-test on ${url}`);
    const ok = await selfTest(baseOrigin, webDir, engine);
    server.close();
    if (selfTestData) rmSync(selfTestData, { recursive: true, force: true });
    process.exit(ok ? 0 : 1);
  }

  console.log(`${APP_NAME} ${APP_VERSION} on ${url}`);
  // Look upstream for a newer canonical crystal now and every six hours; never blocks the app
  void sovereign().then((store) => {
    if (!store || !store.ready) return;
    const look = () => void store.checkUpstream().then((r) => {
      if (r.verdict === 'adopt_candidate') console.log(`canonical crystal: release ${store.release.release} adopted from upstream`);
    });
    look();
    setInterval(look, 6 * 60 * 60 * 1000).unref();
  });
  const shutdown = () => {
    const finish = () => {
      server.close();
      process.exit(0);
    };
    if (opts.flushJsonOnShutdown && storePromise) {
      void storePromise
        .then((store) => {
          if (store && typeof store.exportIdentityJson === 'function') {
            store.exportIdentityJson(opts.legacyIdentity || dataLegacyPath);
          }
        })
        .catch(() => {})
        .finally(finish);
      return;
    }
    finish();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (!opts.open) return;
  const win = openAppWindow(url, opts.browser);
  if (win.kind === 'app-window') {
    console.log(`app window: ${win.browser}`);
    win.child.on('exit', shutdown);
  } else {
    console.log('no Chromium-based browser found: opened the default browser. press Ctrl+C to stop.');
  }
}

main().catch((err) => {
  console.error(`${APP_NAME}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
