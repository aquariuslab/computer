#!/usr/bin/env node
// dwelling/crystalline-growth.mjs — crystalline growth past Cycle 80, with no remote call
//
// The capsules under dwelling/growth/capsules are laws written to the contract in
// dwelling/growth/README.md. This driver takes them through the same three phases every earlier
// cycle went through, each phase on this machine alone:
//
//   Absorb       contract checks, then `cc -O3 -std=c11 -Wall -Wextra -Werror` and execution of the
//                kernel with its harness (silicon-exec.mjs); a capsule that passes is grafted by
//                crystallizeWorkshopTurn (operator, zipper morphism, resonant twinning plane, critic),
//                and each bridge its contract names becomes an explicit twinning plane.
//   Demonstrate  Layer 0 is counted, the last sealed capsules are run again, and held-out
//                transfers are composed from the crystal and compiled.
//   Expand       tri-axis co-evolution, the Golomb-Rice cartridge, the fusion ledger, then the
//                Pass-H seal of the sovereign crystal with its fail-closed check.
//
//   node dwelling/crystalline-growth.mjs --verify [--only id,id] [--cc gcc] [--jobs N] [--compact-json]
//   node dwelling/crystalline-growth.mjs --grow [--to-cycle N] [--out-dir DIR] [--publish-founding] [--jobs N] [--compact-json]
//   node dwelling/crystalline-growth.mjs --status
//
// `--verify` needs no crystal (a clean clone can run it). `--grow` needs the sovereign crystal of
// the cycle before; with `--out-dir` every file it would write goes under DIR and nothing in
// place is touched.

import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { verifyCapsuleOnSilicon } from './silicon-exec.mjs';

function verifyCapsuleSource(kernelCode, harness, cc) {
  const alone = verifyCapsuleOnSilicon({ language: 'c11', kernelCode, compileOnly: true, timeoutMs: 15000, cc });
  if (!alone.compiled) return { ok: false, stage: 'kernel alone', silicon: alone };
  const silicon = verifyCapsuleOnSilicon({ language: 'c11', kernelCode, harnessCode: harness, timeoutMs: 15000, cc });
  const lastLine = silicon.stdout.split('\n').filter(Boolean).pop() || '';
  const measured = silicon.execVerified && /PASS$/.test(lastLine.trim()) && /\d/.test(lastLine);
  return {
    ok: Boolean(measured),
    stage: silicon.execVerified ? (measured ? 'pass' : 'stdout does not end in a measured PASS line') : silicon.summary,
    silicon,
    stdoutLine: lastLine,
  };
}

if (!isMainThread && workerData?.__growthVerifyWorker) {
  parentPort.on('message', (msg) => {
    try {
      const { id, task } = msg;
      const res = task.kind === 'capsule'
        ? verifyCapsuleSource(task.kernelCode, task.harness, task.cc)
        : verifyCapsuleOnSilicon(task.opts);
      parentPort.postMessage({ id, ok: true, res });
    } catch (err) {
      parentPort.postMessage({ id, ok: false, error: String(err?.message || err) });
    }
  });
}

const __dir = dirname(fileURLToPath(import.meta.url));
const GROWTH_DIR = join(__dir, 'growth');
const CAPSULE_SRC_DIR = join(GROWTH_DIR, 'capsules');
const ENGINE_DIST = join(__dir, '..', 'engine', 'dist');
const LAYER0_MCRY = join(__dir, 'neon-base-crystal.mcry');
const WEBSITE_FOUNDING_MCRY = join(__dir, '..', '..', 'aquarius-website', 'computer', 'public', 'dwelling', 'founding-crystal.mcry');
const APP_WEB_FOUNDING_MCRY = join(__dir, '..', 'app', 'web', 'dwelling', 'founding-crystal.mcry');
const FIRST_GROWTH_CYCLE = 81;
const DEFAULT_AUTHOR = 'claude-mythos-5-2';
const authorOf = (cap) => (typeof cap?.contract?.author === 'string' && cap.contract.author.trim() ? cap.contract.author.trim() : DEFAULT_AUTHOR);

const argVal = (flag, fallback = null) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
};
const hasFlag = (flag) => process.argv.includes(flag);
const formatJson = (val) => (hasFlag('--compact-json') ? JSON.stringify(val) : JSON.stringify(val, null, 2));
const resolveJobs = () => {
  const raw = argVal('--jobs');
  if (raw === null) return Math.max(1, Math.min(cpus().length || 1, 8));
  if (!/^[1-9]\d*$/.test(raw)) throw new Error(`--jobs must be a positive integer (got ${raw})`);
  return Number.parseInt(raw, 10);
};
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const operatorIdOf = (capsuleId) => `op_${capsuleId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
const slugify = (text) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

// Held-out transfers of cycles 1-80 (as in sovereign-impartation.mjs) and of the growth domains.
const HELD_OUT_TRANSFERS = [
  { id: 'xfer-glass-meniscus-caustic', language: 'c11', prompt: 'wet contact glass liquid fresnel refraction meniscus chromatic caustic photon energy conservation' },
  { id: 'xfer-reversible-q2044-hilbert', language: 'c11', prompt: 'reversible integer q20.44 feistel bijection hilbert 3d spatial hash momentum conservation' },
  { id: 'xfer-crypto-montgomery-n2gr', language: 'c11', prompt: 'montgomery batch16 modular inversion constant time boundary comparison golomb rice sparse delta codec' },
  { id: 'xfer-chladni-spline-typography', language: 'typescript', prompt: 'walsh hadamard chladni harmonic spectrum arc length spline calligraphy geometry' },
  { id: 'xfer-band-scheduler-state-stream', language: 'typescript', prompt: 'dynamic scanline band scheduler siphash reversible optical state packet stream' },
  { id: 'xfer-interval-bnb-unitary', language: 'c11', prompt: 'exact interval arithmetic branch and bound pruner reversible walsh hadamard h32 unitary core' },
  { id: 'xfer-compiler-wasm-ssa', language: 'typescript', prompt: 'ssa compiler bytecode wasm binary encoder register allocation type checker' },
  { id: 'xfer-storage-btree-wal-ans', language: 'c11', prompt: 'btree lsm write ahead log roaring bitset ans lossless compression storage engine' },
  { id: 'xfer-consensus-crdt-merkle', language: 'typescript', prompt: 'raft distributed consensus causal crdt vector clock merkle tree set reconciliation' },
  { id: 'xfer-sat-cdcl-egraph', language: 'python', prompt: 'cdcl sat solver watched literals egraph equality saturation datalog constraint solver' },
  { id: 'xfer-robotics-ik-mpc-kalman', language: 'c11', prompt: 'inverse kinematics lqr mpc rigid body dynamics kalman state estimation control' },
  { id: 'xfer-audio-dsp-cad-bvh', language: 'c11', prompt: 'modal acoustic waveguide polyphase filter bvh signed distance field microfacet brdf' },
  { id: 'xfer-hall-konig-certificate', language: 'c11', prompt: 'bipartite matching konig vertex cover hall violator certificate' },
  { id: 'xfer-cdcl-replay', language: 'c11', prompt: 'unit propagation conflict driven clause learning certificate replay' },
  { id: 'xfer-twosat-implication', language: 'c11', prompt: 'implication graph strongly connected components two literal clauses' },
  { id: 'xfer-speedup-gate', language: 'c11', prompt: 'paired bootstrap speedup confidence interval mann whitney welch' },
  { id: 'xfer-ulp-differential', language: 'c11', prompt: 'floating point ulp distance integer differential oracle counterexample' },
  { id: 'xfer-pareto-dominance', language: 'c11', prompt: 'pareto frontier dominance filter objectives' },
  { id: 'xfer-observer-locality', language: 'c11', prompt: 'spatial hash grid observer locality fanout cell chunk' },
  { id: 'xfer-murmuration', language: 'c11', prompt: 'murmuration flock separation alignment cohesion topological neighbours' },
  { id: 'xfer-tesseract', language: 'c11', prompt: 'tesseract four dimensional rotation stereographic projection slicing' },
  { id: 'xfer-symplectic-nbody', language: 'c11', prompt: 'symplectic leapfrog gravitational bodies reversible integer lattice' },
  { id: 'xfer-rational-interval', language: 'c11', prompt: 'rational interval arithmetic outward rounding enclosure' },
  { id: 'xfer-quaternion-geodesic', language: 'c11', prompt: 'quaternion slerp squad rotation geodesic' },
];

// ── capsules ─────────────────────────────────────────────────────────────────────────────────

function loadCapsules() {
  if (!existsSync(CAPSULE_SRC_DIR)) return [];
  const out = [];
  for (const f of readdirSync(CAPSULE_SRC_DIR).filter((n) => n.endsWith('.contract.json')).sort()) {
    const stem = f.replace(/\.contract\.json$/, '');
    let contract;
    try {
      contract = JSON.parse(readFileSync(join(CAPSULE_SRC_DIR, f), 'utf8'));
    } catch (err) {
      if (!hasFlag('--verify') || !argVal('--only')) throw new Error(`${f} is not JSON: ${err.message}`);
      console.error(`  [skip] ${f} is not JSON yet`);
      continue;
    }
    const kernelPath = join(CAPSULE_SRC_DIR, `${stem}.kernel.c`);
    const harnessPath = join(CAPSULE_SRC_DIR, `${stem}.harness.c`);
    out.push({
      id: contract.id,
      stem,
      contract,
      kernelPath,
      harnessPath,
      kernel: existsSync(kernelPath) ? readFileSync(kernelPath, 'utf8') : '',
      harness: existsSync(harnessPath) ? readFileSync(harnessPath, 'utf8') : '',
    });
  }
  out.sort((a, b) => (a.contract.cycle ?? 0) - (b.contract.cycle ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

/** Capsules in an order where every dependency stands before its dependent. */
function dependencyOrder(capsules) {
  const byId = new Map(capsules.map((c) => [c.id, c]));
  const done = new Set();
  const out = [];
  const visit = (c, trail) => {
    if (done.has(c.id)) return;
    if (trail.includes(c.id)) throw new Error(`dependency cycle through ${c.id}`);
    for (const dep of c.contract.dependsOn ?? []) {
      const d = byId.get(dep);
      if (!d) throw new Error(`${c.id} depends on ${dep}, which is not a capsule`);
      visit(d, [...trail, c.id]);
    }
    done.add(c.id);
    out.push(c);
  };
  for (const c of capsules) visit(c, []);
  return out;
}

function dependencyClosure(cap, byId) {
  const out = [];
  const seen = new Set();
  const visit = (c) => {
    for (const dep of c.contract.dependsOn ?? []) {
      const d = byId.get(dep);
      if (!d || seen.has(d.id)) continue;
      seen.add(d.id);
      visit(d);
      out.push(d);
    }
  };
  visit(cap);
  return out;
}

const firstSentence = (text) => String(text || '').split(/(?<=[.!?])\s+/)[0] || '';

function contractErrors(cap, all, fMod) {
  const c = cap.contract;
  const errs = [];
  const need = (cond, msg) => { if (!cond) errs.push(msg); };
  need(typeof c.id === 'string' && /^[a-z0-9][a-z0-9-]{4,60}$/.test(c.id), 'id is lower-case kebab, 5 to 61 characters');
  need(cap.stem === c.id, `file stem ${cap.stem} equals the id`);
  need(typeof c.prefix === 'string' && /^[a-z][a-z0-9]{1,6}$/.test(c.prefix), 'prefix is 2 to 7 lower-case characters');
  need(Number.isInteger(c.cycle) && c.cycle >= FIRST_GROWTH_CYCLE, `cycle is an integer >= ${FIRST_GROWTH_CYCLE}`);
  need(Number.isInteger(c.stratum) && c.stratum >= 5, 'stratum is an integer >= 5');
  need(typeof c.domain === 'string' && /^[a-z0-9-]{3,64}$/.test(c.domain), 'domain is kebab-case');
  need(typeof c.title === 'string' && c.title.length >= 12 && c.title.length <= 120, 'title has 12 to 120 characters');
  need(typeof c.lawLine === 'string' && c.lawLine.length >= 8 && c.lawLine.length <= 42 && /[.]$/.test(c.lawLine), 'lawLine is one sentence of at most 42 characters ending in a period');
  need(typeof c.opticalLaw === 'string' && /[.]$/.test(c.opticalLaw.trim()), 'opticalLaw ends in a period');
  need(firstSentence(c.opticalLaw).length >= 24 && firstSentence(c.opticalLaw).length <= 170, 'the first sentence of opticalLaw has 24 to 170 characters');
  need(typeof c.ioSignature === 'string' && c.ioSignature.length >= 12, 'ioSignature states the entry points');
  need(Array.isArray(c.invariants) && c.invariants.length >= 2 && c.invariants.length <= 6 && c.invariants.every((s) => typeof s === 'string' && s.length >= 8), 'two to six invariants');
  need(c.selfcheck === `${c.prefix}_selfcheck` && c.port === `${c.prefix}_port`, 'selfcheck and port carry the prefix');
  need(typeof c.portMeaning === 'string' && c.portMeaning.length >= 12, 'portMeaning says what the port derives and returns');
  need(c.organ === null || (typeof c.organ === 'object' && typeof c.organ.name === 'string' && typeof c.organ.commit === 'string' && Array.isArray(c.organ.read)), 'organ is null or names the organ, the commit and the files read');
  need(Array.isArray(c.dependsOn ?? []), 'dependsOn is a list');
  need(Array.isArray(c.bridges ?? []) && (c.bridges ?? []).every((b) => typeof b.facet === 'string' && typeof b.sharedInvariant === 'string' && b.sharedInvariant.length >= 16 && typeof b.transferLaw === 'string'), 'each bridge names a facet, a shared invariant and a transfer law');

  for (const other of all) {
    if (other === cap) continue;
    if (other.contract.prefix === c.prefix) errs.push(`prefix ${c.prefix} is also the prefix of ${other.id}`);
    if (slugify(String(other.contract.title).slice(0, 64)) === slugify(String(c.title).slice(0, 64))) errs.push(`title collides with ${other.id} in its first 48 slug characters`);
  }

  const k = cap.kernel;
  need(k.length >= 400, 'kernel is present');
  need(Buffer.byteLength(k) <= 12500, `kernel is at most 12.5 kB (it is ${Buffer.byteLength(k)} B)`);
  need(!/\bint\s+main\s*\(/.test(k), 'kernel has no main');
  need(!/\bM_PI\b|#\s*pragma|__attribute__|\b__asm__\b|\basm\s*\(/.test(k), 'kernel uses no M_PI, pragma, attribute or assembly');
  need(!/\b(printf|fprintf|puts|fopen|fwrite|fread|malloc|calloc|realloc|free)\s*\(/.test(k), 'kernel does no I/O and no heap allocation');
  need(new RegExp(`\\bint\\s+${c.prefix}_selfcheck\\s*\\(\\s*void\\s*\\)\\s*\\{`).test(k), `kernel defines int ${c.prefix}_selfcheck(void)`);
  need(new RegExp(`\\bint\\s+${c.prefix}_port\\s*\\(\\s*const\\s+double\\s*\\*\\s*\\w+\\s*,\\s*int\\s+\\w+\\s*,\\s*double\\s*\\*\\s*\\w+\\s*,\\s*int\\s+\\w+\\s*\\)\\s*\\{`).test(k), `kernel defines int ${c.prefix}_port(const double *, int, double *, int)`);
  if (fMod) {
    const scope = fMod.scanCFileScope(k);
    const stray = fMod.definedNames(scope).filter((name) => !name.toLowerCase().startsWith(`${c.prefix}_`));
    need(stray.length === 0, `every file-scope name carries the prefix (stray: ${stray.slice(0, 6).join(', ')})`);
    need(scope.reservedMacros.length === 0, 'kernel defines no feature-test macro');
  }

  const h = cap.harness;
  need(/\bint\s+main\s*\(\s*void\s*\)/.test(h), 'harness defines int main(void)');
  need(/negative_control/.test(h), 'harness marks a negative_control');
  need(h.includes(`${c.prefix}_selfcheck()`) && h.includes(`${c.prefix}_port(`), 'harness calls selfcheck and port');
  return errs;
}

function prepareCapsuleSource(cap, byId) {
  const deps = dependencyClosure(cap, byId);
  const prelude = deps.map((d) => d.kernel).join('\n\n');
  return prelude ? `${prelude}\n\n${cap.kernel}` : cap.kernel;
}

function verifyCapsule(cap, byId, cc) {
  return verifyCapsuleSource(prepareCapsuleSource(cap, byId), cap.harness, cc);
}

/**
 * Bounded worker-thread pool for independent silicon verification tasks.
 * Preserves 100% deterministic output ordering (results[i] corresponds to items[i]);
 * when `jobs <= 1` or `items.length <= 1`, runs synchronously in-process with zero workers.
 */
async function runVerifyTasksBounded(items, jobs, makeTask, runSerial) {
  if (items.length === 0) return [];
  if (jobs <= 1 || items.length === 1) {
    return items.map((item) => runSerial(item));
  }
  const poolSize = Math.min(jobs, items.length);
  const results = new Array(items.length);
  const workerUrl = new URL(import.meta.url);
  const workers = [];
  let nextIdx = 0;
  let completed = 0;
  let settled = false;

  try {
    await new Promise((resolveAll, rejectAll) => {
      const fail = (err) => {
        if (settled) return;
        settled = true;
        rejectAll(err instanceof Error ? err : new Error(String(err)));
      };
      const dispatch = (worker) => {
        if (settled || nextIdx >= items.length) return;
        const idx = nextIdx++;
        worker.postMessage({ id: idx, task: makeTask(items[idx]) });
      };
      for (let w = 0; w < poolSize; w++) {
        const worker = new Worker(workerUrl, { workerData: { __growthVerifyWorker: true } });
        workers.push(worker);
        worker.on('message', (msg) => {
          if (settled) return;
          if (!msg.ok) {
            fail(new Error(msg.error || 'worker verification failure'));
            return;
          }
          results[msg.id] = msg.res;
          completed++;
          if (completed === items.length) {
            settled = true;
            resolveAll();
          } else {
            dispatch(worker);
          }
        });
        worker.on('error', fail);
        worker.on('exit', (code) => {
          if (!settled && code !== 0) fail(new Error(`verification worker exited with code ${code}`));
        });
        dispatch(worker);
      }
    });
  } finally {
    await Promise.all(workers.map((w) => w.terminate().catch(() => {})));
  }
  return results;
}

/** Every kernel in one translation unit: all selfchecks called and one excitation carried through all ports. */
function fuseAll(capsules, fMod, cc) {
  const order = dependencyOrder(capsules);
  const fused = fMod.fuseCKernels(
    order.map((c) => ({ id: operatorIdOf(c.id), domain: c.contract.domain, source: c.kernel, prefix: c.contract.prefix, selfcheck: c.contract.selfcheck, port: c.contract.port })),
    Array.from({ length: 32 }, (_, i) => Math.sin(0.37 * (i + 1)))
  );
  const silicon = verifyCapsuleOnSilicon({ language: 'c11', kernelCode: fused.code, harnessCode: fused.harness, timeoutMs: 15000, cc });
  const settled = /CRYSTAL_SETTLED ops=(\d+) ported=(\d+) hops=(\d+)/.exec(silicon.stdout || '');
  return {
    ok: Boolean(silicon.execVerified && settled && Number(settled[3]) === order.length),
    kernels: order.length,
    bytes: Buffer.byteLength(fused.code),
    stdout: (silicon.stdout || '').trim(),
    diagnostic: silicon.diagnostic,
    summary: silicon.summary,
  };
}

async function loadEngine() {
  if (!existsSync(join(ENGINE_DIST, 'crystalFusion.js'))) return null;
  const imp = (name) => import(new URL(`../engine/dist/${name}.js`, import.meta.url));
  return { mMod: await imp('monadPathways'), cMod: await imp('crystalMorphology'), ccMod: await imp('crystalCore'), fMod: await imp('crystalFusion') };
}

async function runVerify() {
  const cc = argVal('--cc');
  const jobs = resolveJobs();
  const only = (argVal('--only') || '').split(',').filter(Boolean);
  const engine = await loadEngine();
  const all = loadCapsules();
  const byId = new Map(all.map((c) => [c.id, c]));
  const chosen = only.length > 0 ? all.filter((c) => only.includes(c.id)) : all;
  const errsByIdx = chosen.map((cap) => contractErrors(cap, all, engine?.fMod ?? null));
  const validIndices = [];
  for (let i = 0; i < chosen.length; i++) if (errsByIdx[i].length === 0) validIndices.push(i);
  const verifiedList = await runVerifyTasksBounded(
    validIndices,
    jobs,
    (idx) => ({ kind: 'capsule', kernelCode: prepareCapsuleSource(chosen[idx], byId), harness: chosen[idx].harness, cc }),
    (idx) => verifyCapsule(chosen[idx], byId, cc),
  );
  const verdictByIdx = new Map();
  for (let k = 0; k < validIndices.length; k++) verdictByIdx.set(validIndices[k], verifiedList[k]);
  const rows = [];
  let bad = 0;
  for (let i = 0; i < chosen.length; i++) {
    const cap = chosen[i];
    const errs = errsByIdx[i];
    const v = verdictByIdx.get(i) ?? null;
    const ok = errs.length === 0 && Boolean(v?.ok);
    if (!ok) bad++;
    rows.push({
      id: cap.id,
      ok,
      contract: errs,
      stage: v?.stage ?? 'contract',
      elapsedMs: v?.silicon?.elapsedMs ?? 0,
      stdout: v?.stdoutLine ?? '',
      diagnostic: ok ? '' : String(v?.silicon?.diagnostic || '').slice(0, 900),
    });
    console.error(`  [${ok ? 'PASS' : 'FAIL'}] ${cap.id}${ok ? ` · ${v.stdoutLine.slice(0, 110)}` : ` · ${errs[0] || v?.stage}`}`);
  }
  let fusion = null;
  if (engine && bad === 0 && only.length === 0 && all.length > 0) {
    fusion = fuseAll(all, engine.fMod, cc);
    if (!fusion.ok) bad++;
    console.error(`  [${fusion.ok ? 'PASS' : 'FAIL'}] all ${fusion.kernels} kernels in one translation unit · ${fusion.stdout || fusion.summary}`);
  }
  console.log(formatJson({ mode: 'verify', cc: cc || process.env.AQUARIUS_CC || 'cc', capsules: chosen.length, passed: rows.filter((r) => r.ok).length, engineChecks: Boolean(engine), fusion, rows }));
  if (bad > 0) process.exit(1);
}

// ── growth ───────────────────────────────────────────────────────────────────────────────────

async function runGrow() {
  const engine = await loadEngine();
  if (!engine) throw new Error('engine/dist is not built: run npm --prefix engine run build');
  const jobs = resolveJobs();
  const { mMod, cMod, ccMod, fMod } = engine;
  const outDir = argVal('--out-dir') ? resolve(argVal('--out-dir')) : null;
  const publishFounding = hasFlag('--publish-founding') && !outDir;
  const base = outDir ?? __dir;
  const impDir = join(base, 'impartation');
  const cartridgeDir = join(impDir, 'cartridges');
  const capsuleDir = join(impDir, 'capsules');
  const sovereignMcry = join(base, 'sovereign-monad.mcry');
  const sovereignJson = join(base, 'sovereign-monad.json');
  const stateFile = join(impDir, 'state.json');
  const ledgerFile = join(impDir, 'impartation-ledger.jsonl');
  const summaryFile = join(impDir, 'latest-summary.json');
  for (const d of [impDir, cartridgeDir, capsuleDir]) mkdirSync(d, { recursive: true });

  // read from the place of record; write under `base`
  const srcState = join(__dir, 'impartation', 'state.json');
  const srcSovereign = join(__dir, 'sovereign-monad.mcry');
  if (!existsSync(srcState) || !existsSync(srcSovereign)) throw new Error('the sovereign crystal and impartation state of the cycle before are needed');
  const state = JSON.parse(readFileSync(outDir && existsSync(stateFile) ? stateFile : srcState, 'utf8'));
  let id = mMod.unpackIdentityCrystal(new Uint8Array(readFileSync(outDir && existsSync(sovereignMcry) ? sovereignMcry : srcSovereign)));
  if (!id) throw new Error('the sovereign crystal did not pass its Pass-H seal');

  const layer0 = mMod.unpackIdentityCrystal(new Uint8Array(readFileSync(LAYER0_MCRY)));
  if (!layer0) throw new Error('Layer 0 did not pass its Pass-H seal');
  const layer0Sha = sha256(readFileSync(LAYER0_MCRY));
  const layer0PathwayIds = new Set(layer0.pathways.map((p) => p.id));
  const layer0ModuleIds = new Set((layer0.savedModules || []).map((m) => m.moduleId));
  const layer0OpIds = new Set((layer0.crystal?.operators || []).map((o) => o.id));
  const layer0CriticIds = new Set((layer0.crystal?.critics || []).map((c) => c.id));

  const all = loadCapsules();
  const byId = new Map(all.map((c) => [c.id, c]));
  const toCycle = Number.parseInt(argVal('--to-cycle', '0'), 10) || Math.max(...all.map((c) => c.contract.cycle));
  const cycles = [...new Set(all.map((c) => c.contract.cycle))].filter((c) => c > state.cycle && c <= toCycle).sort((a, b) => a - b);
  if (cycles.length === 0) { console.error(`[growth] nothing to grow: the crystal stands at cycle ${state.cycle}`); return; }
  if (cycles[0] !== state.cycle + 1) throw new Error(`the crystal stands at cycle ${state.cycle}; the next capsules are of cycle ${cycles[0]}`);
  for (let i = 1; i < cycles.length; i++) if (cycles[i] !== cycles[i - 1] + 1) throw new Error(`cycle ${cycles[i - 1] + 1} has no capsule`);

  // what must not move: every record the crystal held before this run
  const stable = cMod.stableStringify;
  const before = {
    cycle: state.cycle,
    operators: new Map(id.crystal.operators.map((o) => [o.id, stable(o)])),
    morphisms: new Map(id.crystal.zipperMorphisms.map((z) => [z.id, stable(z)])),
    planes: new Map(id.crystal.twinningPlanes.map((t) => [t.id, stable(t)])),
    critics: new Map(id.crystal.critics.map((c) => [c.id, stable(c)])),
    modules: new Map((id.savedModules || []).map((m) => [m.moduleId, stable(m)])),
    pathways: new Map(id.pathways.map((p) => [p.id, stable(p)])),
    counts: { operators: id.crystal.operators.length, execVerified: id.crystal.operators.filter((o) => o.execVerified).length, planes: id.crystal.twinningPlanes.length, morphisms: id.crystal.zipperMorphisms.length, critics: id.crystal.critics.length, pathways: id.pathways.length, modules: (id.savedModules || []).length },
  };

  // titles must not land on a pathway that is already there
  const pathwayIds = new Set(id.pathways.map((p) => p.id));
  for (const cap of all.filter((c) => cycles.includes(c.contract.cycle))) {
    const errs = contractErrors(cap, all, fMod);
    if (errs.length > 0) throw new Error(`${cap.id}: ${errs.join('; ')}`);
    if (pathwayIds.has(slugify(cap.contract.title.slice(0, 64)))) throw new Error(`${cap.id}: its title lands on the existing pathway ${slugify(cap.contract.title.slice(0, 64))}`);
    if (before.operators.has(operatorIdOf(cap.id))) throw new Error(`${cap.id}: the crystal already holds ${operatorIdOf(cap.id)}`);
  }

  const isolatedVerdict = new Map(); // operator id -> { sha, ok }
  const receipts = [];
  const cycleRecords = [];

  for (const cycleNum of cycles) {
    const t0 = Date.now();
    const batch = dependencyOrder(all.filter((c) => c.contract.cycle === cycleNum));
    console.error(`\n================ CYCLE ${cycleNum} (CRYSTALLINE GROWTH · ${batch.length} capsules · 0 remote calls) ================`);

    // ── Phase A: absorb ──
    const batchVerdicts = await runVerifyTasksBounded(
      batch,
      jobs,
      (cap) => ({ kind: 'capsule', kernelCode: prepareCapsuleSource(cap, byId), harness: cap.harness, cc: null }),
      (cap) => verifyCapsule(cap, byId),
    );
    let absorbed = 0;
    for (let bi = 0; bi < batch.length; bi++) {
      const cap = batch[bi];
      const v = batchVerdicts[bi];
      if (!v.ok) throw new Error(`cycle ${cycleNum}: ${cap.id} does not pass on silicon (${v.stage}): ${String(v.silicon?.diagnostic || '').slice(0, 600)}`);
      const c = cap.contract;
      const clean = (s) => String(s).trim().replace(/[.\s]+$/, '');
      const responseText = `${[c.opticalLaw, c.ioSignature, ...c.invariants].map(clean).join('. ')}.`;
      const kPath = join(capsuleDir, `${cap.id}.kernel.c`);
      const hPath = join(capsuleDir, `${cap.id}.harness.c`);
      copyFileSync(cap.kernelPath, kPath);
      copyFileSync(cap.harnessPath, hPath);

      const capAuthor = authorOf(cap);
      const turned = cMod.crystallizeWorkshopTurn(id, {
        taskId: cap.id,
        visitorModel: capAuthor,
        domain: c.domain,
        title: c.title,
        responseText,
        codeSnippet: cap.kernel.trimEnd(),
        codeLanguage: 'c11',
        siliconVerified: true,
        siliconLanguage: 'c11',
        siliconProofSummary: v.silicon.summary,
        execVerified: true,
        execProofSummary: `${v.silicon.summary} (${v.silicon.elapsedMs}ms)`,
        ioSignature: c.ioSignature,
        invariants: c.invariants,
        ...((c.dependsOn ?? []).length > 0 ? { dependsOn: c.dependsOn.map(operatorIdOf) } : {}),
        stratum: c.stratum,
        lawLine: c.lawLine,
        port: { prefix: c.prefix, selfcheck: c.selfcheck, port: c.port, meaning: c.portMeaning },
      });
      id = turned.identity;
      if (turned.operator.id !== operatorIdOf(cap.id)) throw new Error(`${cap.id}: grafted as ${turned.operator.id}`);

      const bridges = [];
      for (const b of c.bridges ?? []) {
        const forged = cMod.forgeExplicitTwinningPlane(id, { facetA: b.facet, facetB: turned.operator.id, sharedInvariant: b.sharedInvariant, transferLaw: b.transferLaw, assertedBy: turned.operator.id });
        if (!forged.plane) throw new Error(`${cap.id}: bridge facet ${b.facet} is not in the crystal`);
        id = forged.identity;
        bridges.push({ plane: forged.plane.id, facet: b.facet, resonanceCosine: forged.plane.resonanceCosine });
      }

      absorbed++;
      state.totalExecPassed++;
      state.totalExecAttempted++;
      state.completedIds.push(cap.id);
      state.sealedCapsules.push({ id: cap.id, domain: c.domain, language: 'c11', kernelPath: kPath, harnessPath: hPath });
      receipts.push({
        id: cap.id,
        cycle: cycleNum,
        author: capAuthor,
        operator: turned.operator.id,
        domain: c.domain,
        organ: c.organ ? `${c.organ.name}@${c.organ.commit}` : null,
        kernelSha256: sha256(cap.kernel),
        harnessSha256: sha256(cap.harness),
        kernelBytes: Buffer.byteLength(cap.kernel),
        silicon: v.silicon.summary,
        measured: v.stdoutLine,
        zipper: turned.morphism.id,
        resonantPlane: turned.twinning ? { id: turned.twinning.id, with: turned.twinning.facetA, resonanceCosine: turned.twinning.resonanceCosine } : null,
        explicitPlanes: bridges,
        hilbertKey: turned.operator.hilbertKey,
      });
      console.error(`  [ABSORB EXEC_PASS] ${cap.id} (${c.domain}) · ${v.silicon.elapsedMs}ms · ${v.stdoutLine.slice(0, 96)}`);
    }

    // ── Phase B: demonstrate, on this machine alone ──
    const cur = { p: new Set(id.pathways.map((p) => p.id)), m: new Set((id.savedModules || []).map((m) => m.moduleId)), o: new Set(id.crystal.operators.map((o) => o.id)), c: new Set(id.crystal.critics.map((c) => c.id)) };
    let layer0Missing = 0;
    for (const x of layer0PathwayIds) if (!cur.p.has(x)) layer0Missing++;
    for (const x of layer0ModuleIds) if (!cur.m.has(x)) layer0Missing++;
    for (const x of layer0OpIds) if (!cur.o.has(x)) layer0Missing++;
    for (const x of layer0CriticIds) if (!cur.c.has(x)) layer0Missing++;

    const sample = state.sealedCapsules.slice(-6);
    const sampleItems = sample.map((s) => {
      const cap = byId.get(s.id);
      if (cap) return { kind: 'capsule', kernelCode: prepareCapsuleSource(cap, byId), harness: cap.harness, cc: null };
      if (!existsSync(s.kernelPath)) return null;
      return {
        kind: 'silicon',
        opts: {
          language: s.language,
          kernelCode: readFileSync(s.kernelPath, 'utf8'),
          harnessCode: s.harnessPath && existsSync(s.harnessPath) ? readFileSync(s.harnessPath, 'utf8') : '',
        },
      };
    });
    const activeSampleIdx = [];
    for (let i = 0; i < sampleItems.length; i++) if (sampleItems[i] !== null) activeSampleIdx.push(i);
    const sampleResults = await runVerifyTasksBounded(
      activeSampleIdx,
      jobs,
      (idx) => sampleItems[idx],
      (idx) => {
        const t = sampleItems[idx];
        return t.kind === 'capsule' ? verifyCapsuleSource(t.kernelCode, t.harness, t.cc) : verifyCapsuleOnSilicon(t.opts);
      },
    );
    let retention = 0;
    for (let k = 0; k < activeSampleIdx.length; k++) {
      const t = sampleItems[activeSampleIdx[k]];
      const r = sampleResults[k];
      if (t.kind === 'capsule' ? r.ok : r.execVerified) retention++;
    }

    const deficits = [];
    let composed = 0;
    let compiled = 0;
    const xferPrepared = HELD_OUT_TRANSFERS.map((xfer) => {
      const comp = cMod.composeOperatorsOffline(id, xfer.prompt, xfer.language, 3);
      if (!comp) return { xfer, comp: null, topSrc: null };
      const topMod = (id.savedModules || []).find((m) => m.moduleId === comp.selectedOperatorIds[0]);
      let topSrc = comp.code;
      try { const ir = topMod?.irJson ? JSON.parse(topMod.irJson) : null; if (ir?.sealedSource) topSrc = ir.sealedSource; } catch { /* keep the composed code */ }
      return { xfer, comp, topSrc };
    });
    const xferToCompile = [];
    for (let i = 0; i < xferPrepared.length; i++) if (xferPrepared[i].comp) xferToCompile.push(i);
    const xferChecks = await runVerifyTasksBounded(
      xferToCompile,
      jobs,
      (idx) => ({ kind: 'silicon', opts: { language: xferPrepared[idx].xfer.language, kernelCode: xferPrepared[idx].topSrc, compileOnly: true } }),
      (idx) => verifyCapsuleOnSilicon({ language: xferPrepared[idx].xfer.language, kernelCode: xferPrepared[idx].topSrc, compileOnly: true }),
    );
    const xferCheckByIdx = new Map();
    for (let k = 0; k < xferToCompile.length; k++) xferCheckByIdx.set(xferToCompile[k], xferChecks[k]);
    for (let i = 0; i < xferPrepared.length; i++) {
      const { xfer, comp } = xferPrepared[i];
      if (!comp) { deficits.push({ id: xfer.id, language: xfer.language, prompt: xfer.prompt, reason: 'no matching sealed operators yet' }); continue; }
      composed++;
      const check = xferCheckByIdx.get(i);
      if (check.compiled) compiled++;
      else deficits.push({ id: xfer.id, language: xfer.language, prompt: xfer.prompt, reason: `offline compile deficit: ${check.diagnostic.slice(0, 140)}` });
    }
    state.deficits = deficits;

    // ── Phase C: expand ──
    const prevTri = id.crystal?.triAxis || { capabilityFitness: 0.75, expressiveFitness: 0.75, opticalFitness: 0.84 };
    const evo = cMod.coEvolveSofterspaceBillions(id, 96, 192);
    id = evo.identity;
    const triAxisNonRegressing = evo.capabilityFitness >= prevTri.capabilityFitness - 1e-4 && evo.expressiveFitness >= prevTri.expressiveFitness - 1e-4 && evo.opticalFitness >= prevTri.opticalFitness - 1e-4;

    // fusion ledger: every sealed C11 kernel without a port, isolated, compiled alone and run
    const isolated = [];
    const modById = new Map((id.savedModules || []).map((m) => [m.moduleId, m]));
    const isolatedCandidates = [];
    const uncachedIsolated = [];
    for (const op of id.crystal.operators) {
      const lang = String(op.siliconLanguage || op.sourceLanguage || '').toLowerCase();
      if (op.port || (lang !== 'c11' && lang !== 'c')) continue;
      let src = '';
      try { src = JSON.parse(modById.get(op.id)?.irJson || '{}').sealedSource || ''; } catch { src = ''; }
      if (src.length < 32 || src.includes('[sealed-prefix]')) continue;
      const digest = sha256(src);
      isolatedCandidates.push({ op, src, digest });
      const cached = isolatedVerdict.get(op.id);
      if (!cached || cached.sha !== digest) {
        const fused = fMod.fuseCKernels([{ id: op.id, domain: op.domain, source: src }]);
        uncachedIsolated.push({ id: op.id, digest, opts: { language: 'c11', kernelCode: fused.code, harnessCode: fused.harness, timeoutMs: 15000 } });
      }
    }
    const uncachedRuns = await runVerifyTasksBounded(
      uncachedIsolated,
      jobs,
      (item) => ({ kind: 'silicon', opts: item.opts }),
      (item) => verifyCapsuleOnSilicon(item.opts),
    );
    for (let k = 0; k < uncachedIsolated.length; k++) {
      const item = uncachedIsolated[k];
      const run = uncachedRuns[k];
      isolatedVerdict.set(item.id, { sha: item.digest, ok: Boolean(run.execVerified && /CRYSTAL_SETTLED/.test(run.stdout)) });
    }
    for (const { op } of isolatedCandidates) {
      if (isolatedVerdict.get(op.id)?.ok) isolated.push(op.id);
    }
    id = cMod.recordIsolatedKernels(id, isolated);

    const specIndices = [];
    const specValues = [];
    id.crystal.operators.forEach((op, i) => {
      const sp = op.u32Spectrum || [];
      for (let j = 0; j < Math.min(8, sp.length); j++) {
        const q = Math.round(sp[j] * 256);
        if (q !== 0) { specIndices.push(i * 8 + j); specValues.push(q); }
      }
    });
    const grBytes = cMod.encodeGolombRiceDeltas(specIndices, specValues, 4);
    const grDecoded = cMod.decodeGolombRiceDeltas(grBytes);
    const grRoundTripOk = Boolean(grDecoded) && grDecoded.indices.length === specIndices.length && grDecoded.values.every((v, i) => v === specValues[i]);
    writeFileSync(join(cartridgeDir, `gen-${String(cycleNum).padStart(3, '0')}.n2gr`), grBytes);

    const fullMcry = mMod.packIdentityCrystal(id);
    const reread = mMod.unpackIdentityCrystal(fullMcry);
    const altered = new Uint8Array(fullMcry);
    altered[Math.min(altered.length - 1, 84)] ^= 0x01;
    const alteredRefused = mMod.unpackIdentityCrystal(altered) === null;
    if (!reread || !alteredRefused) throw new Error(`cycle ${cycleNum}: the sealed crystal does not read back, or an altered image was accepted`);
    if (layer0Missing > 0) throw new Error(`cycle ${cycleNum}: ${layer0Missing} Layer 0 records are absent`);
    if (!grRoundTripOk) throw new Error(`cycle ${cycleNum}: the cartridge does not decode to what was encoded`);

    const distilled = cMod.distillFoundingCrystal(id, layer0PathwayIds, layer0ModuleIds, 96);
    const distilledMcry = mMod.packIdentityCrystal(distilled);
    if (!mMod.unpackIdentityCrystal(distilledMcry)) throw new Error(`cycle ${cycleNum}: the distilled founding crystal does not read back`);

    writeFileSync(sovereignMcry, fullMcry);
    writeFileSync(sovereignJson, `${formatJson(id)}\n`, 'utf8');
    if (outDir) writeFileSync(join(base, 'founding-crystal.mcry'), distilledMcry);
    else if (publishFounding && cycleNum === cycles[cycles.length - 1]) {
      if (existsSync(dirname(WEBSITE_FOUNDING_MCRY))) writeFileSync(WEBSITE_FOUNDING_MCRY, distilledMcry);
      if (existsSync(dirname(APP_WEB_FOUNDING_MCRY))) writeFileSync(APP_WEB_FOUNDING_MCRY, distilledMcry);
    }

    state.cycle = cycleNum;
    const record = {
      ts: new Date().toISOString(),
      cycle: cycleNum,
      phase: 'crystalline-growth',
      slot: 'local',
      elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
      cycleSpendUsd: 0,
      totalSpendUsd: Number(((state.spendPrimaryUsd || 0) + (state.spendBackupUsd || 0)).toFixed(4)),
      spendPrimaryUsd: Number((state.spendPrimaryUsd || 0).toFixed(4)),
      spendBackupUsd: Number((state.spendBackupUsd || 0).toFixed(4)),
      absorb: { attempted: batch.length, execVerified: absorbed, cumulativeExecVerified: state.totalExecPassed, cumulativeAttempted: state.totalExecAttempted, cumulativeRepairs: state.totalDiagnosticRepairs },
      demonstrateOffline: { remoteModelCalls: 0, layer0Missing, retentionSamplePassed: `${retention}/${sample.length}`, transferComposed: `${composed}/${HELD_OUT_TRANSFERS.length}`, transferCompiled: `${compiled}/${HELD_OUT_TRANSFERS.length}`, deficitsCount: deficits.length },
      expand: { capabilityFitness: evo.capabilityFitness, expressiveFitness: evo.expressiveFitness, opticalFitness: evo.opticalFitness, triAxisNonRegressing, paretoCommits: evo.paretoCommits, unfoldedZeroResidual: evo.unfoldedZeroResidual, n2grBytes: grBytes.byteLength, n2grRoundTripOk: grRoundTripOk, isolatedC11: isolated.length },
      crystal: {
        vaultSealHex: id.vaultSealHex,
        epoch: id.epoch,
        pathways: id.pathways.length,
        savedModules: (id.savedModules || []).length,
        operators: id.crystal.operators.length,
        execVerifiedOperators: id.crystal.operators.filter((o) => o.execVerified).length,
        twinningPlanes: id.crystal.twinningPlanes.length,
        explicitTwinningPlanes: id.crystal.twinningPlanes.filter((t) => t.assertedBy).length,
        critics: id.crystal.critics.length,
        sovereignMcryBytes: fullMcry.byteLength,
        foundingMcryBytes: distilledMcry.byteLength,
        tamperRejected: alteredRefused,
      },
    };
    cycleRecords.push(record);
    appendFileSync(ledgerFile, `${JSON.stringify(record)}\n`, 'utf8');
    writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    writeFileSync(summaryFile, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    console.error(`[CYCLE ${cycleNum} SEALED] absorbed=${absorbed}/${batch.length} | ret=${retention}/${sample.length} | xfer=${compiled}/${HELD_OUT_TRANSFERS.length} | L0miss=${layer0Missing} | tri=(${evo.capabilityFitness}/${evo.expressiveFitness}/${evo.opticalFitness}) | ops=${record.crystal.operators} exec=${record.crystal.execVerifiedOperators} planes=${record.crystal.twinningPlanes} | isolated=${isolated.length} | seal=${id.vaultSealHex.slice(0, 16)}`);
  }

  // ── what did not move ──
  const stillEqual = (map, list, idOf) => {
    const now = new Map(list.map((x) => [idOf(x), stable(x)]));
    let equal = 0;
    const changed = [];
    for (const [k, text] of map) { if (now.get(k) === text) equal++; else changed.push(k); }
    return { before: map.size, byteEqual: equal, changed: changed.slice(0, 12), changedCount: changed.length };
  };
  const index = ccMod.buildCrystalGraphIndex(id);
  const nu = ccMod.evaluateTetrahedralMeasure(index, 5);
  const finalMcry = readFileSync(sovereignMcry);
  const foundingBytes = outDir ? readFileSync(join(base, 'founding-crystal.mcry')) : mMod.packIdentityCrystal(cMod.distillFoundingCrystal(id, layer0PathwayIds, layer0ModuleIds, 96));
  const byAuthor = {};
  for (const r of receipts) byAuthor[r.author] = (byAuthor[r.author] ?? 0) + 1;
  const authorList = Object.keys(byAuthor).sort();
  const receipt = {
    schema: 'plato.crystalline-growth.receipt.v1',
    author: authorList.join('+') || DEFAULT_AUTHOR,
    authors: byAuthor,
    remoteModelCalls: 0,
    cycles: { from: before.cycle, to: state.cycle },
    before: before.counts,
    after: {
      operators: id.crystal.operators.length,
      execVerified: id.crystal.operators.filter((o) => o.execVerified).length,
      planes: id.crystal.twinningPlanes.length,
      explicitPlanes: id.crystal.twinningPlanes.filter((t) => t.assertedBy).length,
      morphisms: id.crystal.zipperMorphisms.length,
      critics: id.crystal.critics.length,
      pathways: id.pathways.length,
      modules: (id.savedModules || []).length,
      domains: index.byDomain.size,
      isolatedC11: id.crystal.fusion?.isolatedC11.length ?? 0,
      ported: id.crystal.operators.filter((o) => o.port).length,
    },
    intact: {
      layer0Sha256: layer0Sha,
      layer0OperatorsPresent: [...layer0OpIds].filter((x) => index.byId.has(x)).length,
      layer0Operators: layer0OpIds.size,
      operators: stillEqual(before.operators, id.crystal.operators, (o) => o.id),
      morphisms: stillEqual(before.morphisms, id.crystal.zipperMorphisms, (z) => z.id),
      planes: stillEqual(before.planes, id.crystal.twinningPlanes, (t) => t.id),
      modules: stillEqual(before.modules, id.savedModules || [], (m) => m.moduleId),
      critics: stillEqual(before.critics, id.crystal.critics, (c) => c.id),
      pathways: stillEqual(before.pathways, id.pathways, (p) => p.id),
    },
    balance: { equalBranchBalance: nu.equalBranchBalance, observedEnergy: nu.observedEnergy, whitenedBalance: index.hilbertBalance?.whitenedBalance ?? null },
    sovereign: { bytes: finalMcry.length, sha256: sha256(finalMcry), epoch: id.epoch, vaultSealHex: id.vaultSealHex },
    founding: { bytes: foundingBytes.length, sha256: sha256(foundingBytes) },
    capsules: receipts,
    cycleRecords,
  };
  if (receipt.intact.operators.byteEqual !== receipt.intact.operators.before) throw new Error(`${receipt.intact.operators.changedCount} operator records of cycle ${before.cycle} changed: ${receipt.intact.operators.changed.join(', ')}`);
  writeFileSync(join(outDir ?? GROWTH_DIR, 'GROWTH-RECEIPT.json'), `${formatJson(receipt)}\n`, 'utf8');
  console.error(`\n=== CRYSTALLINE GROWTH SEALED · cycles ${before.cycle} -> ${state.cycle} · operators ${before.counts.operators} -> ${receipt.after.operators} · exec-verified ${before.counts.execVerified} -> ${receipt.after.execVerified} · planes ${before.counts.planes} -> ${receipt.after.planes} · balance ${nu.equalBranchBalance} ===`);
  console.log(formatJson({ ...receipt, capsules: receipts.length, cycleRecords: cycleRecords.length }));
}

function runStatus() {
  const all = loadCapsules();
  const stateFile = join(__dir, 'impartation', 'state.json');
  const cycle = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')).cycle : null;
  const byCycle = {};
  for (const c of all) (byCycle[c.contract.cycle] ??= []).push(c.id);
  console.log(formatJson({ crystalCycle: cycle, capsules: all.length, byCycle, growthDir: basename(GROWTH_DIR) }));
}

if (isMainThread) {
  const mode = hasFlag('--verify') ? runVerify : hasFlag('--grow') ? runGrow : hasFlag('--status') ? runStatus : null;
  if (!mode) {
    console.error('usage: crystalline-growth.mjs --verify [--only id,id] [--cc CC] [--jobs N] [--compact-json] | --grow [--to-cycle N] [--out-dir DIR] [--publish-founding] [--jobs N] [--compact-json] | --status');
    process.exit(2);
  }
  Promise.resolve(mode()).catch((err) => {
    console.error('[growth] stopped:', err.message);
    process.exit(1);
  });
}
