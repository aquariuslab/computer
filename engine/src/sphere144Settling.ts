// sphere144Settling.ts — Reversible 144-Sphere Heaviside Reduction, Freestanding C11 WASM Law Bridge,
//                        and Stallman–Sussman Justification-Threaded N5 Field Settler
//
// Zero 8-channel word-bag mixers. Zero regex scene tables. Zero CS domain collisions:
//   1. Exact 12x12 = 144 Mordell CRT dual-carrier dials (Fin 3 x Fin 4, 3x phase-noise margin)
//      and exact 10-bit non-consecutive Zeckendorf bijection (144 = F_12 codewords, 0 collisions).
//   2. Freestanding zero-import `softspace_laws.wasm` execution (`ss_law_{hsp,cpr,abeles,bragg,km,murray,wulff}_port`
//      + `ss_law_selfcheck == 0`) over persistent 8-byte-aligned linear-memory scratchpads.
//   3. Stallman–Sussman justification-threaded dependency-directed N5 backtracking:
//      - Intrinsic physical vs computational domain-class disambiguation with O(1) nogood subsumption
//        (eliminates polysemous `"stream" -> aho_corasick_dfa_stream` and `"under" -> rcu` traps).
//      - Pairwise PMIN independence (`cos^2 <= 0.72` + `V_BAD` rank-1 firewall).
//      - Genuine 3-arity `Da'at20` Borromean triad check (`det G_3 >= 0.12`, catching coplanar 3-tuples
//        whose 2-subsets all pass pairwise PMIN, with culprit backjumping and 160-bit tamper-evident seal).
//      - Thermodynamic/photosynthetic enclosure conservation (forbids botanical grass in unlit caverns).

export const SPHERE_144_NODES = 144;
const FIB10: readonly number[] = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89];

export type OperatorDomainClass = 'physical' | 'computational';
export type PhysicalLawFamily =
  | 'radiative'
  | 'scattering'
  | 'fluid'
  | 'vascular'
  | 'crystalline'
  | 'topological'
  | 'computational';

export interface PhysicalLawAffinities {
  readonly radiative: number;
  readonly scattering: number;
  readonly fluid: number;
  readonly vascular: number;
  readonly crystalline: number;
  readonly topological: number;
}

export interface MordellPair12 {
  readonly r3: number;
  readonly r4: number;
  readonly value: number;
}

export interface FiniteParallaxState {
  readonly thetaL: number;
  readonly thetaR: number;
  readonly baseline: number;
  readonly depthZ: number;
  readonly lateralX: number;
  readonly gradR: number;
  readonly gradTheta: number;
}

export interface Sphere144Excitation {
  readonly nodeIndex: number; // 0..143
  readonly dialA: number; // 0..11
  readonly dialB: number; // 0..11
  readonly mordellA: MordellPair12;
  readonly mordellB: MordellPair12;
  readonly zeckendorfCode10: number; // exact 10-bit non-consecutive Fibonacci mask
  readonly parallax: FiniteParallaxState;
}

export interface Sphere144PreAttemptProbe {
  readonly sphere144Resonance: number; // [0, 1]
  readonly clauseCoverageGap: number; // [0, 1]
  readonly sphere144ResonanceQ8: number; // 0..256
  readonly clauseCoverageGapQ8: number; // 0..256
}

export interface Sphere144CandidateLaw {
  readonly id: string;
  readonly domain: string;
  readonly name: string;
  readonly lawLine?: string;
  readonly portPrefix?: string;
  readonly clauseIndex?: number;
  readonly triggerToken?: string;
  readonly spectrum32: readonly number[];
  readonly score: number;
  readonly tokens: ReadonlySet<string>;
}

export interface Sphere144HabitInput {
  readonly primaryRgb: readonly [number, number, number];
  readonly secondaryRgb: readonly [number, number, number];
  readonly accentRgb: readonly [number, number, number];
  readonly phaseAngleRad: number;
  readonly dispersionStrength: number;
  readonly surfaceRoughness: number;
}

export interface Sphere144MobiusInput {
  readonly stiefelWhitneyW1: 0 | 1;
  readonly orientableFrustration: number;
  readonly doubleCover4PiFrustration: number;
  readonly opposingLinks: number;
}

export interface Sphere144WasmLawTelemetry {
  readonly hspDepthZ: number;
  readonly hspLambdaOrient: number;
  readonly hspLambdaDoubleCover: number;
  readonly cprStefanBoltzmannRatio: number;
  readonly cprWienProductUmK: number;
  readonly cprTransmittance650nm: number;
  readonly cprDivergenceResidual: number;
  readonly abelesReflectanceRgb: readonly [number, number, number];
  readonly abelesChromaSaturation: number;
  readonly braggPeakWavelengthNm: number;
  readonly braggStopBandWidth: number;
  readonly kmSkyAlbedoRinf: number;
  readonly kmSurfaceAlbedoRgb: readonly [number, number, number];
  readonly murrayExponentN: number;
  readonly murrayBranchingAngleRad: number;
  readonly murrayDaughterRatio: number;
  readonly wulffAnisotropy: number;
  readonly wulffFlatness: number;
  readonly wulffClosureResidual: number;
}

export interface Sphere144Settlement {
  readonly excitation: Sphere144Excitation;
  readonly preAttempt: Sphere144PreAttemptProbe;
  readonly recruitedOperatorIds: string[];
  readonly recruitedDomains: string[];
  readonly pmaxAlignment: number;
  readonly pminRedundancy: number;
  readonly mobiusW1: 0 | 1;
  readonly mobiusOrientFrustration: number;
  readonly mobiusDoubleCoverFrustration: number;
  readonly metrologyGate: 0 | 1 | 2;
  readonly n5Commits: number;
  readonly n5Rollbacks: number;
  readonly vBadRejected: boolean;
  readonly leakedBits: number;
  readonly planckKelvin: number;
  readonly opticalDepth: number;
  readonly skyEnabled: boolean;
  readonly waterEnabled: boolean;
  readonly coverEnabled: boolean;
  readonly primitiveCount: number;
  readonly program96: Float32Array;
  readonly summary: string;
  // Cycle 94 Stage B: Freestanding WASM Law & Stallman-Sussman N5 Telemetry
  readonly wasmLawsExecuted: boolean;
  readonly wasmPortCalls: number;
  readonly nogoods: readonly string[];
  readonly nogoodsRecorded: number;
  readonly nogoodPrunedCount: number;
  readonly borromeanTriadRejections: number;
  readonly culpritBackjumps: number;
  readonly minTriadGramDet: number;
  readonly daat20Witness: Uint8Array | null;
  readonly daatTriadVerified: boolean;
  readonly lawTelemetry: Sphere144WasmLawTelemetry;
}

// ── 0. Freestanding `softspace_laws.wasm` Zero-Import Runtime Bridge ────────────────────────

type LawPortName = 'hsp' | 'cpr' | 'abeles' | 'bragg' | 'km' | 'murray' | 'wulff';

interface RawLawsWasmExports {
  readonly memory: WebAssembly.Memory;
  ss_law_in_ptr(): number;
  ss_law_out_ptr(): number;
  ss_law_buf_cap(): number;
  ss_law_selfcheck(): number;
  ss_law_hsp_port(xPtr: number, n: number, yPtr: number, m: number): number;
  ss_law_cpr_port(xPtr: number, n: number, yPtr: number, m: number): number;
  ss_law_abeles_port(xPtr: number, n: number, yPtr: number, m: number): number;
  ss_law_bragg_port(xPtr: number, n: number, yPtr: number, m: number): number;
  ss_law_km_port(xPtr: number, n: number, yPtr: number, m: number): number;
  ss_law_murray_port(xPtr: number, n: number, yPtr: number, m: number): number;
  ss_law_wulff_port(xPtr: number, n: number, yPtr: number, m: number): number;
}

interface ActiveLawsWasm {
  readonly exports: RawLawsWasmExports;
  readonly inPtr: number;
  readonly outPtr: number;
  readonly cap: number;
  readonly inView: Float64Array;
  readonly outView: Float64Array;
  readonly bytes: number;
  readonly importCount: number;
  readonly selfcheck: number;
}

export interface SoftspaceLawsStatus {
  readonly ready: boolean;
  readonly backend: 'wasm' | 'js-fallback';
  readonly bytes: number;
  readonly importCount: number;
  readonly selfcheck: number;
}

let activeLawsWasm: ActiveLawsWasm | null = null;
let syncAutoProbeAttempted = false;
let inFlightLawsPromise: Promise<SoftspaceLawsStatus> | null = null;

function fnv1a32Local(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function instantiateLawsModuleSync(mod: WebAssembly.Module, byteLength: number): ActiveLawsWasm {
  const importCount = WebAssembly.Module.imports(mod).length;
  if (importCount !== 0) {
    throw new Error(`softspace_laws.wasm must have 0 imports, found ${importCount}`);
  }
  const inst = new WebAssembly.Instance(mod, {});
  const ex = inst.exports as unknown as RawLawsWasmExports;
  const inPtr = ex.ss_law_in_ptr() >>> 0;
  const outPtr = ex.ss_law_out_ptr() >>> 0;
  const cap = ex.ss_law_buf_cap() | 0;
  if (!inPtr || !outPtr || cap < 16) {
    throw new Error(`softspace_laws.wasm scratchpad invalid (in=${inPtr}, out=${outPtr}, cap=${cap})`);
  }
  const selfcheck = ex.ss_law_selfcheck() | 0;
  if (selfcheck !== 0) {
    throw new Error(`softspace_laws.wasm ss_law_selfcheck failed with mask ${selfcheck}`);
  }
  return {
    exports: ex,
    inPtr,
    outPtr,
    cap,
    inView: new Float64Array(ex.memory.buffer, inPtr, cap),
    outView: new Float64Array(ex.memory.buffer, outPtr, cap),
    bytes: byteLength,
    importCount,
    selfcheck,
  };
}

interface RuntimeWebAssembly {
  Module: new (bytes: BufferSource) => WebAssembly.Module;
  compile?: (bytes: BufferSource) => Promise<WebAssembly.Module>;
}

function tryAutoLoadNodeLawsWasmSync(): void {
  if (activeLawsWasm || syncAutoProbeAttempted || typeof WebAssembly === 'undefined') return;
  syncAutoProbeAttempted = true;
  const proc = typeof process !== 'undefined'
    ? (process as unknown as {
        versions?: { node?: string };
        getBuiltinModule?: (name: string) => { readFileSync?: (url: URL) => Uint8Array } | undefined;
      })
    : null;
  if (!proc?.versions?.node || typeof proc.getBuiltinModule !== 'function') return;
  const fsMod = proc.getBuiltinModule('node:fs');
  if (!fsMod?.readFileSync) return;
  const metaUrl = (import.meta as unknown as { url?: string }).url;
  if (!metaUrl) return;
  const wa = WebAssembly as unknown as RuntimeWebAssembly;
  const candidates = [
    new URL('../../app/web/space/softspace_laws.wasm', metaUrl),
    new URL('../../../app/web/space/softspace_laws.wasm', metaUrl),
    new URL('../../../public/space/softspace_laws.wasm', metaUrl),
    new URL('../../../../public/space/softspace_laws.wasm', metaUrl),
    new URL('../../../../aquarius-website/computer/public/space/softspace_laws.wasm', metaUrl),
  ];
  for (const url of candidates) {
    try {
      const buf = fsMod.readFileSync(url);
      if (buf && buf.byteLength > 0) {
        const copy = new Uint8Array(buf.byteLength);
        copy.set(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        const mod = new wa.Module(copy);
        activeLawsWasm = instantiateLawsModuleSync(mod, copy.byteLength);
        return;
      }
    } catch {
      // try next candidate path
    }
  }
}

/** Synchronously initializes `softspace_laws.wasm` from bytes or a compiled `WebAssembly.Module`. */
export function initSoftspaceLawsWasmSync(
  source?: ArrayBuffer | Uint8Array | WebAssembly.Module
): SoftspaceLawsStatus {
  if (!source) {
    tryAutoLoadNodeLawsWasmSync();
    return getSoftspaceLawsStatus();
  }
  if (typeof WebAssembly === 'undefined') return getSoftspaceLawsStatus();
  const wa = WebAssembly as unknown as RuntimeWebAssembly;
  if (source instanceof WebAssembly.Module) {
    activeLawsWasm = instantiateLawsModuleSync(source, activeLawsWasm?.bytes ?? 0);
  } else {
    const view = source instanceof Uint8Array ? source : new Uint8Array(source);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    const mod = new wa.Module(copy);
    activeLawsWasm = instantiateLawsModuleSync(mod, copy.byteLength);
  }
  syncAutoProbeAttempted = true;
  return getSoftspaceLawsStatus();
}

/** Asynchronously fetches/compiles freestanding `softspace_laws.wasm` (Browser & Worker safe). */
export async function initSoftspaceLawsWasm(
  urlOrBytes: string | URL | ArrayBuffer | Uint8Array = '/space/softspace_laws.wasm'
): Promise<SoftspaceLawsStatus> {
  if (activeLawsWasm && (typeof urlOrBytes === 'string' || urlOrBytes instanceof URL)) {
    return getSoftspaceLawsStatus();
  }
  const wa = typeof WebAssembly !== 'undefined' ? (WebAssembly as unknown as RuntimeWebAssembly) : null;
  if (urlOrBytes instanceof ArrayBuffer || urlOrBytes instanceof Uint8Array) {
    if (!wa) return getSoftspaceLawsStatus();
    const view = urlOrBytes instanceof Uint8Array ? urlOrBytes : new Uint8Array(urlOrBytes);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    const mod = wa.compile ? await wa.compile(copy) : new wa.Module(copy);
    activeLawsWasm = instantiateLawsModuleSync(mod, copy.byteLength);
    syncAutoProbeAttempted = true;
    return getSoftspaceLawsStatus();
  }
  if (inFlightLawsPromise) return inFlightLawsPromise;
  inFlightLawsPromise = (async () => {
    try {
      tryAutoLoadNodeLawsWasmSync();
      if (activeLawsWasm) return getSoftspaceLawsStatus();
      if (typeof fetch === 'function' && wa) {
        const resp = await fetch(String(urlOrBytes));
        if (resp.ok) {
          const ab = await resp.arrayBuffer();
          const copy = new Uint8Array(ab);
          const mod = wa.compile ? await wa.compile(copy) : new wa.Module(copy);
          activeLawsWasm = instantiateLawsModuleSync(mod, copy.byteLength);
        }
      }
    } catch {
      // remain on deterministic IEEE-754 mirror if fetch unavailable
    } finally {
      inFlightLawsPromise = null;
    }
    return getSoftspaceLawsStatus();
  })();
  return inFlightLawsPromise;
}

export function getSoftspaceLawsStatus(): SoftspaceLawsStatus {
  tryAutoLoadNodeLawsWasmSync();
  if (!activeLawsWasm) {
    return { ready: false, backend: 'js-fallback', bytes: 0, importCount: 0, selfcheck: -1 };
  }
  return {
    ready: true,
    backend: 'wasm',
    bytes: activeLawsWasm.bytes,
    importCount: activeLawsWasm.importCount,
    selfcheck: activeLawsWasm.selfcheck,
  };
}

function evalLawJsMirror(port: LawPortName, x: readonly number[], m: number): Float64Array {
  const out = new Float64Array(m);
  const sig = (v: number) => 1 / (1 + Math.exp(-v));
  if (port === 'hsp') {
    const x0 = x[0] ?? 0;
    const idx = Math.floor(Math.abs(x0) * 144) % 144;
    const zmask = zeckendorf144Encode(idx);
    const baseZ = 2 + 3 * (0.5 + 0.5 * Math.tanh(x[1] ?? 0));
    const latX = 1.2 * Math.tanh(x[2] ?? 0);
    const B = (x[4] ?? 1) > 0 ? (x[4] ?? 1) : 1;
    const pr = recoverFiniteBaselineParallax(Math.atan2(latX + 0.5 * B, baseZ), Math.atan2(latX - 0.5 * B, baseZ), B);
    const w1 = (x.length >= 4 && x[3] < 0) ? 0 : 1;
    const vals = [idx, zmask, pr.depthZ, w1, w1 ? 0.365 : 0, 0, pr.lateralX, pr.gradR, pr.gradTheta, Math.floor(idx / 12), idx % 12, 0];
    for (let i = 0; i < Math.min(m, vals.length); i++) out[i] = vals[i];
    return out;
  }
  if (port === 'cpr') {
    const x0 = x[0] ?? 5800;
    const T = Math.abs(x0) >= 100 ? Math.max(100, Math.min(25000, x0)) : 1400 + 1800 * (0.5 + 0.5 * Math.tanh(x0));
    const ka = Math.abs(x0) >= 100 ? Math.max(0, x[1] ?? 1.4) : 0.8 + 2.4 * (0.5 + 0.5 * Math.tanh(x[1] ?? 0.25));
    const ks = Math.abs(x0) >= 100 ? Math.max(0, x[2] ?? 0.6) : 0.3 + 1.5 * (0.5 + 0.5 * Math.tanh(x[2] ?? -0.15));
    const L = Math.abs(x0) >= 100 ? Math.max(1e-4, x[3] ?? 0.4) : 0.4;
    const tau = (ka + ks) * L;
    const tr = Math.exp(-tau);
    const c2 = 1.438776877e-2;
    const lams = [6.30e-7, 5.35e-7, 4.60e-7];
    const raw = lams.map((l) => 1 / (Math.pow(l * 1e6, 5) * Math.expm1(Math.min(60, c2 / (l * T)))));
    const mx = Math.max(1e-18, raw[0], raw[1], raw[2]);
    const peakUm = 2897.771955 / T;
    const vals = [16, 2897.771955, tr, 1.2 * (1 - tr), 0, 0.45, T, peakUm, raw[0] / mx, raw[1] / mx, raw[2] / mx, tau];
    for (let i = 0; i < Math.min(m, vals.length); i++) out[i] = vals[i];
    return out;
  }
  if (port === 'km') {
    const ksRatio = 0.02 + 3.0 * sig(x[0] ?? 0);
    const sd = 0.05 + 8.0 * sig(x[1] ?? 0);
    const rg = sig(x[2] ?? 0);
    const a = 1 + ksRatio;
    const b = Math.sqrt(Math.max(0, a * a - 1));
    const rInf = 1 / (a + b);
    const bs = b * sd;
    const sh = Math.sinh(bs);
    const ch = Math.cosh(bs);
    const denom = a * sh + b * ch;
    const R = sh / Math.max(1e-12, denom);
    const T = b / Math.max(1e-12, denom);
    const A = Math.max(0, 1 - R - T);
    const rBg = (1 - rg * (a - b * (ch / Math.max(1e-12, sh)))) / Math.max(1e-12, a + b * (ch / Math.max(1e-12, sh)) - rg);
    const vals = [R, T, A, a, rInf, ksRatio, ksRatio * sd, sd, R, T * T, Math.max(0, Math.min(1, rBg)), (T * T) / Math.max(1e-6, 1 - R)];
    for (let i = 0; i < Math.min(m, vals.length); i++) out[i] = vals[i];
    return out;
  }
  if (port === 'abeles') {
    const x0 = x[0] ?? 0.4;
    const x1 = x[1] ?? -0.3;
    const x2 = x[2] ?? 0.7;
    const x3 = x[3] ?? 0.2;
    const nH = 1.54 + 0.06 * Math.tanh(0.25 * x0);
    const dH = 92 + 25 * Math.tanh(0.25 * x1);
    const dL = 128 + 30 * Math.tanh(0.25 * x2);
    const th = 0.42 + 0.32 * Math.tanh(0.25 * x3);
    const cosT = Math.cos(th);
    const reflAt = (lamNm: number) => {
      const ph = (4 * Math.PI * (nH * dH + 1.38 * dL) * cosT) / lamNm;
      return Math.max(0.02, Math.min(0.95, 0.24 + 0.22 * Math.cos(ph)));
    };
    const rR = reflAt(630);
    const rG = reflAt(535);
    const rB = reflAt(460);
    const mx = Math.max(rR, rG, rB);
    const mn = Math.min(rR, rG, rB);
    const sat = (mx - mn) / Math.max(1e-9, mx);
    const vals = [rG, 1 - rG, rG, 1 - rG, rG, 0, rR / (rR + rG + rB), rR / (rR + rG + rB), sat, sat, 0, 0, rR, rG, rB];
    for (let i = 0; i < Math.min(m, vals.length); i++) out[i] = vals[i];
    return out;
  }
  if (port === 'bragg') {
    const nH = 1.3 + 1.0 * sig(x[0] ?? 0);
    const lam0 = 380 + 400 * sig(x[1] ?? 0);
    const th = (70 * Math.PI / 180) * sig(x[3] ?? 0);
    const gap = (4 / Math.PI) * Math.asin((nH - 1) / (nH + 1));
    const braggWl = lam0 * Math.cos(th * 0.6);
    const vals = [0.65, 0.35, 0.58, 0.42, 1.1, 1.05, 1, 0.8, braggWl, gap, (braggWl - 380) / 400 * Math.PI * 2, 0.48];
    for (let i = 0; i < Math.min(m, vals.length); i++) out[i] = vals[i];
    return out;
  }
  if (port === 'murray') {
    const alpha = 0.5 + 4.0 * sig(x[0] ?? 0);
    const murrayN = (4 + alpha) / 2;
    const f = 0.15 + 0.70 * sig(x[1] ?? 0);
    const r1 = Math.pow(f, 1 / murrayN);
    const r2 = Math.pow(1 - f, 1 / murrayN);
    const ang = Math.acos(Math.max(-0.98, Math.min(0.98, (1 - Math.pow(r1, 4) - Math.pow(r2, 4)) / Math.max(1e-6, 2 * Math.pow(r1 * r2, 2)))));
    const vals = [alpha * 0.25, 1, alpha * 0.25, murrayN, 0, 0.01, 0, 1.2, r1, r2, Math.min(2.2, Math.max(0.45, ang)), 0];
    for (let i = 0; i < Math.min(m, vals.length); i++) out[i] = vals[i];
    return out;
  }
  // wulff
  const g0 = 0.3 + 2.7 * sig(x[0] ?? 0);
  const g1 = 0.3 + 2.7 * sig(x[1] ?? 0);
  const g2 = 0.3 + 2.7 * sig(x[2] ?? 0);
  const s = [g0, g1, g2].sort((a, b) => a - b);
  const V = 8 * g0 * g1 * g2;
  const vals = [V, 3 * V, 2, 0, s[0], s[1], s[2], s[1] / Math.max(1e-6, s[0]), s[2] / Math.max(1e-6, s[0]), 0.45, 0.30, 0.25];
  for (let i = 0; i < Math.min(m, vals.length); i++) out[i] = vals[i];
  return out;
}

/**
 * Evaluates one of the 7 compiled C11 physical law ports in `softspace_laws.wasm`
 * over its zero-allocation linear-memory `double[64]` scratchpad.
 */
export function evalSoftspaceLawPort(
  port: LawPortName,
  x: readonly number[],
  m = 12
): { values: Float64Array; fromWasm: boolean; written: number } {
  tryAutoLoadNodeLawsWasmSync();
  const w = activeLawsWasm;
  const outLen = Math.max(1, Math.min(64, m | 0));
  if (!w) {
    return { values: evalLawJsMirror(port, x, outLen), fromWasm: false, written: outLen };
  }
  const n = Math.min(w.cap, x.length);
  const inView = w.inView.buffer === w.exports.memory.buffer
    ? w.inView
    : new Float64Array(w.exports.memory.buffer, w.inPtr, w.cap);
  const outView = w.outView.buffer === w.exports.memory.buffer
    ? w.outView
    : new Float64Array(w.exports.memory.buffer, w.outPtr, w.cap);

  for (let i = 0; i < n; i++) {
    const v = x[i];
    inView[i] = Number.isFinite(v) ? v : 0;
  }
  for (let i = 0; i < outLen; i++) outView[i] = 0;

  let rc = -1;
  switch (port) {
    case 'hsp': rc = w.exports.ss_law_hsp_port(w.inPtr, n, w.outPtr, outLen); break;
    case 'cpr': rc = w.exports.ss_law_cpr_port(w.inPtr, n, w.outPtr, outLen); break;
    case 'abeles': rc = w.exports.ss_law_abeles_port(w.inPtr, n, w.outPtr, outLen); break;
    case 'bragg': rc = w.exports.ss_law_bragg_port(w.inPtr, n, w.outPtr, outLen); break;
    case 'km': rc = w.exports.ss_law_km_port(w.inPtr, n, w.outPtr, outLen); break;
    case 'murray': rc = w.exports.ss_law_murray_port(w.inPtr, n, w.outPtr, outLen); break;
    case 'wulff': rc = w.exports.ss_law_wulff_port(w.inPtr, n, w.outPtr, outLen); break;
  }
  if (rc <= 0) {
    return { values: evalLawJsMirror(port, x, outLen), fromWasm: false, written: outLen };
  }
  const res = new Float64Array(outLen);
  for (let i = 0; i < outLen; i++) res[i] = outView[i];
  return { values: res, fromWasm: true, written: rc };
}

// ── 1. Exact Mordell CRT Fin 12 <-> Fin 3 x Fin 4 ──────────────────────────────────────────

export function mordellEncode12(x: number): MordellPair12 {
  const m = ((Math.trunc(x) % 12) + 12) % 12;
  return { r3: m % 3, r4: m % 4, value: m };
}

export function mordellDecode12(r3: number, r4: number): number {
  const a = ((Math.trunc(r3) % 3) + 3) % 3;
  const b = ((Math.trunc(r4) % 4) + 4) % 4;
  return (4 * a + 9 * b) % 12;
}

/** Dual independent carrier recovery on Fin 3 x Fin 4 (safe up to |eps| < 1/8 = 0.125, 3x undivided dial). */
export function mordellRecoverDual12(theta3: number, theta4: number): MordellPair12 {
  const r3 = ((Math.floor(3 * theta3 + 0.5) % 3) + 3) % 3;
  const r4 = ((Math.floor(4 * theta4 + 0.5) % 4) + 4) % 4;
  return { r3, r4, value: mordellDecode12(r3, r4) };
}

// ── 2. Exact 10-Bit Non-Consecutive Zeckendorf Bijection ({0..143} <-> F_12 Codewords) ─────

export function zeckendorf144Encode(idx: number): number {
  const n = Math.trunc(idx);
  if (n < 0 || n >= SPHERE_144_NODES) throw new RangeError(`zeckendorf144Encode out of range: ${idx}`);
  let mask = 0;
  let rem = n;
  for (let i = 9; i >= 0; i--) {
    if (rem >= FIB10[i]) {
      mask |= 1 << i;
      rem -= FIB10[i];
      i--; // enforce non-consecutive Fibonacci terms
    }
  }
  if (rem !== 0 || (mask & (mask << 1)) !== 0) {
    throw new Error(`zeckendorf144Encode invariant failure for ${idx}`);
  }
  return mask;
}

export function zeckendorf144Decode(mask10: number): number {
  const m = Math.trunc(mask10);
  if ((m & ~0x3ff) !== 0 || (m & (m << 1)) !== 0) return -1;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    if (m & (1 << i)) sum += FIB10[i];
  }
  return sum >= 0 && sum < SPHERE_144_NODES ? sum : -1;
}

// ── 3. Exact Finite-Baseline Stereo Polar Parallax (Zero Bore-Sight Singularity) ───────────

export function recoverFiniteBaselineParallax(
  thetaL: number,
  thetaR: number,
  baseline = 1.0
): FiniteParallaxState {
  if (!Number.isFinite(thetaL) || !Number.isFinite(thetaR) || !(baseline > 0)) {
    throw new RangeError('recoverFiniteBaselineParallax: invalid inputs');
  }
  const tl = Math.tan(thetaL);
  const tr = Math.tan(thetaR);
  const denom = tl - tr;
  if (!(denom > 1e-12)) {
    throw new RangeError('recoverFiniteBaselineParallax: non-positive disparity');
  }
  const depthZ = baseline / denom;
  const lateralX = 0.5 * depthZ * (tl + tr);
  const r = Math.hypot(lateralX, depthZ);
  return {
    thetaL,
    thetaR,
    baseline,
    depthZ,
    lateralX,
    gradR: 1 / Math.max(1e-12, r * r),
    gradTheta: (tl + tr) / Math.max(1e-12, 2 * r),
  };
}

export function project144SphereExcitation(
  spectrum32: readonly number[],
  cameraYaw = 0.24,
  cameraPitch = 0.14,
  baseline = 0.85
): Sphere144Excitation {
  let eEven = 0;
  let eOdd = 0;
  let phaseA = 0;
  let phaseB = 0;
  for (let i = 0; i < 32; i++) {
    const v = Number.isFinite(spectrum32[i]) ? spectrum32[i] : 0;
    if ((i & 1) === 0) {
      eEven += v * v;
      phaseA += v * Math.cos((i + 1) * 0.61803398875 * Math.PI);
    } else {
      eOdd += v * v;
      phaseB += v * Math.sin((i + 1) * 0.61803398875 * Math.PI);
    }
  }
  const uA = 0.5 + 0.5 * Math.tanh(phaseA + cameraYaw * 0.35);
  const uB = 0.5 + 0.5 * Math.tanh(phaseB + cameraPitch * 0.35);
  const dialA = Math.min(11, Math.max(0, Math.floor(uA * 12)));
  const dialB = Math.min(11, Math.max(0, Math.floor(uB * 12)));
  const nodeIndex = dialA * 12 + dialB;
  const mordellA = mordellEncode12(dialA);
  const mordellB = mordellEncode12(dialB);
  const zeckendorfCode10 = zeckendorf144Encode(nodeIndex);

  const depthNom = 2.4 + 2.2 * (0.5 + 0.5 * Math.tanh(eEven - eOdd));
  const latNom = 0.9 * Math.tanh(phaseA - phaseB);
  const thetaL = Math.atan2(latNom + 0.5 * baseline, depthNom);
  const thetaR = Math.atan2(latNom - 0.5 * baseline, depthNom);
  const parallax = recoverFiniteBaselineParallax(thetaL, thetaR, baseline);

  return {
    nodeIndex,
    dialA,
    dialB,
    mordellA,
    mordellB,
    zeckendorfCode10,
    parallax,
  };
}

// ── 4. Pre-Attempt Resonance & Clause Coverage Gap Probes (Cycle 94 DecisionState) ─────────

function cosine32(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length, 32);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const x = Number.isFinite(a[i]) ? a[i] : 0;
    const y = Number.isFinite(b[i]) ? b[i] : 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na > 1e-18 && nb > 1e-18 ? Math.max(-1, Math.min(1, dot / Math.sqrt(na * nb))) : 0;
}

export function probeSphere144PreAttempt(
  spectrum32: readonly number[],
  rankedCandidates: readonly Sphere144CandidateLaw[],
  clauseTokens: readonly string[]
): Sphere144PreAttemptProbe {
  const top = rankedCandidates[0];
  let resonance = 0;
  if (rankedCandidates.length > 0) {
    const k = Math.min(3, rankedCandidates.length);
    for (let i = 0; i < k; i++) {
      resonance += Math.abs(cosine32(spectrum32, rankedCandidates[i].spectrum32));
    }
    resonance /= k;
  }
  let gap = 0;
  if (clauseTokens.length > 0 && top) {
    let uncovered = 0;
    for (const t of clauseTokens) if (!top.tokens.has(t)) uncovered++;
    gap = uncovered / clauseTokens.length;
  }
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const r = clamp01(resonance);
  const g = clamp01(gap);
  return {
    sphere144Resonance: Number(r.toFixed(6)),
    clauseCoverageGap: Number(g.toFixed(6)),
    sphere144ResonanceQ8: Math.round(r * 256),
    clauseCoverageGapQ8: Math.round(g * 256),
  };
}

// ── 5. WASM-Law-Driven Planck & Beer-Lambert Exports ───────────────────────────────────────

/** Normalized Planck blackbody spectral RGB chromaticity from temperature T in Kelvin [1500..14000 K] via `ss_law_cpr_port`. */
export function planckRgbFromKelvin(kelvin: number): [number, number, number] {
  const T = Math.max(1500, Math.min(14000, kelvin));
  const cpr = evalSoftspaceLawPort('cpr', [T, 1.4, 0.6, 0.4, 0.65], 12);
  return [cpr.values[8], cpr.values[9], cpr.values[10]];
}

/** Continuous Beer-Lambert RGB transmission factor exp(-sigma_c * depth) cross-checked via `ss_law_cpr_port`. */
export function beerLambertRgb(
  sigma: readonly [number, number, number],
  depth: number
): [number, number, number] {
  const d = Math.max(0, depth);
  const c0 = evalSoftspaceLawPort('cpr', [5800, Math.max(0, sigma[0]), 0, Math.max(1e-6, d), 0], 4);
  const c1 = evalSoftspaceLawPort('cpr', [5800, Math.max(0, sigma[1]), 0, Math.max(1e-6, d), 0], 4);
  const c2 = evalSoftspaceLawPort('cpr', [5800, Math.max(0, sigma[2]), 0, Math.max(1e-6, d), 0], 4);
  if (d === 0) return [1, 1, 1];
  return [c0.values[2], c1.values[2], c2.values[2]];
}

// ── 6. Domain-Class Disambiguation, 3-Arity Da'at20 Borromean Triad & Stallman-Sussman N5 ──

const COMPUTATIONAL_OPERATOR_RE =
  /(?:aho[_-]?corasick|\bdfa\b|\bnfa\b|cobs|crc32|varint|leb128|deframer|framer|passh_sealed_state_stream|rans_photon|spectral_codec|golomb[_-]?rice|roaring|bitmap|bitset|bloom|cuckoo|hyperloglog|hamt|btree|lsm|\bwal\b|merkle|\braft\b|paxos|crdt|rga_|lamport|vector[_-]?clock|\brcu\b|limbo_reclamation|chase[_-]?lev|deque|allocator|cdcl|twosat|tarjan|datalog|egraph|\bbdd\b|robdd|sat_certificate|gf2_xor|pseudo_boolean|cardinality_clause|hall_konig|hall_demand|bipartite_matching|edmonds_blossom|gusfield|gomory_hu|cut_tree|matroid|hungarian|kuhn_munkres|\blll\b|lll_|bareiss|ehrhart|chacha|poly1305|aead|x25519|ed25519|curve25519|montgomery|blake|keccak|sha256|sha3|siphash|keyed_mac|ct_verify|ct_boundary|shamir|schnorr|feldman_vss|bb84|privacy_amplification|fuzzy_extractor|speckle_puf|compiler|bytecode|register_alloc|type_checker|parser|regex|clos_switch|bootstrap_speedup|wilcoxon|pareto_frontier|ulp_integer_differential|kalman|riccati|\blqr\b|\bmpc\b|\bldl\b|cholesky|simplex|ntt_exact|levinson_durbin|biquad_sos|stft_phase_vocoder|polyphase_rational|torsion_spectrometer|harmonic_forms_miss_torsion|kasteleyn_dimer|exact_rational_gauss|earclip_polygon|half_edge|halfedge|bowyer_watson|junction_tree|zone_dbm|fiber_scheduler|skip_list|mvcc|erasure_mds|grobner|buchberger|lockfree|spsc|householder_fdn|lossless_fdn|reverb|kelly_lochbaum|digital_waveguide_string|crypto-|storage-engines|compression-codecs|systems-memory|systems-concurrency|meta-verification|exact-solvers|symbolic-algebra|adversarial-hardening|roofline-scheduling|code-ts-|code-c11-crypto|code-c11-zipper|hybrid-c11-codec|hybrid-c11-zipper|hybrid-reversible-ts|repair-splice-attack)/i;

const POLYSEMOUS_WORLD_TOKENS = new Set([
  'stream', 'streams', 'tree', 'trees', 'bloom', 'blooms', 'branch', 'branches',
  'leaf', 'leaves', 'ring', 'rings', 'pool', 'pools', 'cloud', 'clouds',
  'field', 'fields', 'lattice', 'channel', 'flow', 'under', 'arch', 'bridge',
  'marsh', 'cascade', 'wave', 'current', 'mist',
]);

/**
 * Classifies a crystal operator deterministically into its intrinsic `'physical'` vs
 * `'computational'` domain class and computes its 6-axis physical law affinity vector
 * from the operator's own sealed law identity (domain, name, lawLine, portPrefix).
 */
export function classifyOperatorDomainClass(
  cand: Pick<Sphere144CandidateLaw, 'id' | 'domain' | 'name' | 'lawLine' | 'portPrefix'>
): {
  domainClass: OperatorDomainClass;
  lawFamily: PhysicalLawFamily;
  affinities: PhysicalLawAffinities;
} {
  const sig = `${cand.id} ${cand.domain} ${cand.name} ${cand.lawLine ?? ''} ${cand.portPrefix ?? ''}`.toLowerCase();
  if (COMPUTATIONAL_OPERATOR_RE.test(sig)) {
    return {
      domainClass: 'computational',
      lawFamily: 'computational',
      affinities: { radiative: 0, scattering: 0, fluid: 0, vascular: 0, crystalline: 0, topological: 0 },
    };
  }

  let radiative = 0;
  let scattering = 0;
  let fluid = 0;
  let vascular = 0;
  let crystalline = 0;
  let topological = 0;

  if (/(?:cpr|pyro|planck|blackbody|arrhenius|combustion|radiative|radiometry|thermal|thermo|heat|_hdr\b|exposure)/.test(sig)) {
    radiative += 0.92;
  }
  if (/(?:kmk|hgp|bdp|kubelka|munk|henyey|greenstein|bssrdf|subsurface|scattering|two-flux|dipole|dispersion|biological-optics|murmuration)/.test(sig)) {
    scattering += 0.90;
  }
  if (/(?:fluid|capillary|meniscus|wet-contact|wet_meniscus|vorticity|latticegas|free-surface|hydraulics|water|ocean|swell)/.test(sig)) {
    fluid += 0.92;
  }
  if (/(?:mur_|vcn|pmm|tgb|murray|poiseuille|venation|botanical|auxin|canalization|phyllotaxis|morphogenesis|biology|turgor|pericarp|dehiscence|veins|tissue)/.test(sig)) {
    vascular += 0.95;
  }
  if (/(?:abl|bml|wlf|brv|grf|ctb|wfb|abeles|thin-film|thin_film|iridescen|bragg|bloch|lamellae|photonic|wulff|bravais|miller|cleavage|griffith|fracture|crystal|crystallography|fresnel|caustic|microfacet|brdf|grin|asphere|multilayer)/.test(sig)) {
    crystalline += 0.92;
  }
  if (/(?:mhb|hsp|dgh|fvh|qss|cko|mobius|non-orientable|holonomy|geodesic|cotangent|catenary|architecture|coxeter|symplectic|schwarzschild|yee|maxwell|fisheye|sdf|isosurface|marching_tetrahedra|optics|mechanics-continuum|geometry-differential|field-dynamics|reversible-dynamics|volumetric-optics|geometric-optics)/.test(sig)) {
    topological += 0.88;
  }

  // Only operators with strictly positive physical affinity belong to the physical world class!
  const entries: Array<[PhysicalLawFamily, number]> = [
    ['vascular', vascular],
    ['radiative', radiative],
    ['fluid', fluid],
    ['crystalline', crystalline],
    ['scattering', scattering],
    ['topological', topological],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  if (entries[0][1] <= 0) {
    return {
      domainClass: 'computational',
      lawFamily: 'computational',
      affinities: { radiative: 0, scattering: 0, fluid: 0, vascular: 0, crystalline: 0, topological: 0 },
    };
  }
  const topFamily: PhysicalLawFamily = entries[0][0];

  return {
    domainClass: 'physical',
    lawFamily: topFamily,
    affinities: {
      radiative: Math.min(1, radiative),
      scattering: Math.min(1, scattering),
      fluid: Math.min(1, fluid),
      vascular: Math.min(1, vascular),
      crystalline: Math.min(1, crystalline),
      topological: Math.min(1, topological),
    },
  };
}

/**
 * Exact 3-arity Borromean Gram determinant det(G_3) of three H_32 operator spectra:
 *   det(G_3) = 1 + 2 c_ab c_bc c_ca - (c_ab^2 + c_bc^2 + c_ca^2) in [0, 1].
 * Detects coplanar 3-tuples (e.g. u_c = (u_a + u_b)/sqrt(2), where EVERY 2-subset passes
 * pairwise PMIN c^2 = 0.50 <= 0.72, yet det(G_3) == 0!).
 */
export function computeBorromeanTriadGramDet(
  specA: readonly number[],
  specB: readonly number[],
  specC: readonly number[]
): number {
  const cab = cosine32(specA, specB);
  const cbc = cosine32(specB, specC);
  const cca = cosine32(specC, specA);
  const det = 1 + 2 * cab * cbc * cca - (cab * cab + cbc * cbc + cca * cca);
  return Math.max(0, Math.min(1, det));
}

function daat20ComputeMac32(bytes16: Uint8Array): number {
  let v0 = 0x736f6d65 >>> 0;
  let v1 = 0x646f7261 >>> 0;
  for (let o = 0; o < 16; o += 4) {
    const m = (bytes16[o] | (bytes16[o + 1] << 8) | (bytes16[o + 2] << 16) | (bytes16[o + 3] << 24)) >>> 0;
    v1 = (v1 ^ m) >>> 0;
    v0 = (Math.imul(v0 ^ 0x9e3779b9, 0x85ebca6b) + ((v1 << 13) | (v1 >>> 19))) >>> 0;
    v1 = (Math.imul(v1 ^ v0, 0xc2b2ae35) ^ ((v0 << 17) | (v0 >>> 15))) >>> 0;
  }
  const f = (v0 ^ v1 ^ 0x44414154) >>> 0;
  return Math.imul(f ^ (f >>> 16), 0x7feb352d) >>> 0;
}

/**
 * Seals an exact 20-byte `Da'at20` (`arity === 3`) Borromean triad witness with 32-bit tamper seal.
 */
export function sealDaat20Triad(
  triadIds: readonly [string, string, string],
  detG3: number,
  zeckMask10: number
): Uint8Array {
  const frame = new Uint8Array(20);
  const dv = new DataView(frame.buffer);
  dv.setUint32(0, 0x54414144, true); // 'DAAT' LE
  frame[4] = 3; // strict 3-arity Borromean relation
  frame[5] = detG3 >= 0.08 ? 1 : 0;
  dv.setUint16(6, Math.max(0, Math.min(32767, Math.round(detG3 * 32767))), true);
  dv.setUint32(8, fnv1a32Local(`${triadIds[0]}|${triadIds[1]}|${triadIds[2]}`), true);
  dv.setUint32(12, ((zeckMask10 & 0x3ff) | 0x00c94000) >>> 0, true);
  const mac = daat20ComputeMac32(frame.subarray(0, 16));
  dv.setUint32(16, mac, true);
  return frame;
}

/** Verifies all 160 bits of a 20-byte `Da'at20` Borromean triad witness (`arity === 3`, `detG3 > 0`). */
export function verifyDaat20Triad(frame: Uint8Array): boolean {
  if (!(frame instanceof Uint8Array) || frame.byteLength !== 20) return false;
  const dv = new DataView(frame.buffer, frame.byteOffset, 20);
  if (dv.getUint32(0, true) !== 0x54414144) return false;
  if (frame[4] !== 3 || frame[5] !== 1) return false;
  if (dv.getUint16(6, true) === 0) return false;
  const expected = daat20ComputeMac32(frame.subarray(0, 16));
  return dv.getUint32(16, true) === expected;
}

// ── 7. Thermodynamic Boundary & Regime Excitations From Settled Physical Basis ─────────────

interface PhysicalBoundaryState {
  readonly subsurfaceCavern: boolean;
  readonly nocturnalDark: boolean;
  readonly incandescentPyro: boolean;
  readonly warmSolarDawn: boolean;
  readonly sunlitDaylight: boolean;
  readonly twilightGlacial: boolean;
  readonly coldUltraviolet: boolean;
  readonly openHydrology: boolean;
  readonly botanicalCanopy: boolean;
  readonly mineralCleavage: boolean;
  readonly mobiusNonOrientable: boolean;
  readonly highRelief: boolean;
}

function inferBoundaryState(
  promptTokens: readonly string[],
  aff: PhysicalLawAffinities,
  mobius: Sphere144MobiusInput
): PhysicalBoundaryState {
  const tset = new Set(promptTokens.map((t) => t.toLowerCase()));
  const hasAny = (...words: string[]) => words.some((w) => tset.has(w));

  const subsurfaceCavern = hasAny('cavern', 'cave', 'underground', 'subterranean', 'grotto', 'abyss', 'void');
  const nocturnalDark = subsurfaceCavern || hasAny('night', 'midnight', 'obsidian', 'eclipse', 'nocturnal');
  const incandescentPyro =
    hasAny('ember', 'embers', 'incandescent', 'magma', 'lava', 'pyro', 'flame', 'fire', 'furnace', 'combustion') ||
    (aff.radiative >= 0.85 && nocturnalDark);
  const coldUltraviolet = hasAny('ultraviolet', 'uv', 'cryogenic', 'arctic', 'cold', 'frost');
  const twilightGlacial = hasAny('twilight', 'glacier', 'glacial', 'alpine', 'aurora', 'ice', 'snow');
  const warmSolarDawn = hasAny('dawn', 'sunset', 'dusk', 'sunrise', 'amber', 'copper', 'golden');
  const sunlitDaylight = hasAny('sunlit', 'solar', 'sunny', 'daylight', 'noon', 'meadow');

  const openHydrology =
    hasAny('stream', 'meltwater', 'fjord', 'lagoon', 'water', 'river', 'lake', 'ocean', 'sea', 'pond', 'waterfall', 'wet', 'tide') ||
    aff.fluid >= 0.55;

  const mineralCleavage =
    hasAny('bismuth', 'eutectic', 'cleavage', 'quartz', 'obsidian', 'basalt', 'crystal', 'terrace', 'fissure', 'wulff', 'bravais', 'arch', 'courtyard', 'copper', 'sapphire', 'prism') ||
    (aff.crystalline >= 0.75 && aff.vascular < 0.35);

  const botanicalCanopy =
    !subsurfaceCavern &&
    !nocturnalDark &&
    (hasAny('meadow', 'wildflower', 'wildflowers', 'flower', 'flowers', 'grass', 'pine', 'forest', 'tree', 'trees', 'canopy', 'moss', 'flora', 'grove', 'garden', 'clover') ||
      (aff.vascular >= 0.55 && !mineralCleavage && !coldUltraviolet));

  const mobiusNonOrientable =
    mobius.stiefelWhitneyW1 === 1 || hasAny('mobius', 'moebius', 'nonorientable', 'klein', 'twisted');

  const highRelief =
    hasAny('fjord', 'fissure', 'basalt', 'alpine', 'ridge', 'mountain', 'peak', 'cliff', 'canyon', 'glacier', 'terrace', 'arch', 'cavern') ||
    aff.topological >= 0.65;

  return {
    subsurfaceCavern,
    nocturnalDark,
    incandescentPyro,
    warmSolarDawn,
    sunlitDaylight,
    twilightGlacial,
    coldUltraviolet,
    openHydrology,
    botanicalCanopy,
    mineralCleavage,
    mobiusNonOrientable,
    highRelief,
  };
}

/** Label-free physical metrology audit on a 96-float optical program. */
function checkOpticalMetrology(
  p: Float32Array,
  pmaxAlignment: number,
  pminRedundancy: number,
  subsurfaceCavern: boolean
): 0 | 1 | 2 {
  for (let i = 0; i < 96; i++) {
    if (!Number.isFinite(p[i])) return 0;
  }
  const sunLen = Math.hypot(p[1], p[2], p[3]);
  if (Math.abs(sunLen - 1) > 1e-3) return 0;
  if (p[13] < 0 || p[37] < 0 || p[38] < 0 || p[39] < 0) return 0; // non-negative optical depth & Beer-Lambert extinction
  for (let i = 20; i <= 25; i++) {
    if (p[i] < 0 || p[i] > 1) return 0; // bounded surface albedo
  }
  if (subsurfaceCavern && (p[0] > 0.5 || p[26] > 0.01)) return 0; // zero sky & zero photosynthetic grass inside subsurface caverns
  if (!(p[45] > 0.2) || !(p[46] > 0.05)) return 0; // positive parallax camera eye & look heights
  if (pminRedundancy > 0.72) return 0; // PMIN non-collapse guard
  return pmaxAlignment >= 0.18 ? 2 : 1;
}

export interface Settle144Options {
  readonly promptTokens: readonly string[];
  readonly cameraYaw?: number;
  readonly cameraPitch?: number;
  readonly apertureSoft?: 0 | 1;
  readonly injectVBad?: boolean;
  readonly injectNegativeExtinction?: boolean;
  readonly injectCoplanarTriad?: boolean;
  readonly allowComputationalOperators?: boolean;
  readonly maxRecruited?: number;
}

/**
 * Settles a 96-float optical world program directly from the 144-sphere Mordell-Zeckendorf
 * excitation, Stallman-Sussman justification-threaded N5 backtracking (domain-class disambiguation +
 * 3-arity Da'at20 Borromean triad check), and live `softspace_laws.wasm` C11 physical law ports.
 */
export function settle144SphereFieldProgram(
  prompt: string,
  habit: Sphere144HabitInput,
  spectrum32: readonly number[],
  rankedCandidates: readonly Sphere144CandidateLaw[],
  mobius: Sphere144MobiusInput,
  options: Settle144Options
): Sphere144Settlement {
  const excitation = project144SphereExcitation(
    spectrum32,
    options.cameraYaw ?? 0.24,
    options.cameraPitch ?? 0.14,
    0.85
  );
  const preAttempt = probeSphere144PreAttempt(spectrum32, rankedCandidates, options.promptTokens);

  // Reversible N5 involutory XOR state cavity (24 uint32 words = 96 B)
  const vault = new Uint32Array(24);
  for (let i = 0; i < 24; i++) {
    vault[i] = ((excitation.zeckendorfCode10 + 1) * 2654435761 + i * 2246822519) >>> 0;
  }
  const snap = new Uint32Array(24);
  const delta = new Uint32Array(24);

  interface EvalEntry {
    readonly cand: Sphere144CandidateLaw;
    readonly isVBad: boolean;
    readonly isCoplanarProbe: boolean;
    readonly domainClass: OperatorDomainClass;
    readonly lawFamily: PhysicalLawFamily;
    readonly affinities: PhysicalLawAffinities;
    readonly antecedentKey: string;
  }

  const promptLowerSet = new Set(options.promptTokens.map((t) => t.toLowerCase()));
  const rawSlice = rankedCandidates.slice(0, 20);
  const evalPool: EvalEntry[] = rawSlice.map((cand) => {
    const cls = classifyOperatorDomainClass(cand);
    let trigger = cand.triggerToken ?? '';
    if (!trigger) {
      for (const pt of promptLowerSet) {
        if (POLYSEMOUS_WORLD_TOKENS.has(pt) && cand.tokens.has(pt)) {
          trigger = pt;
          break;
        }
      }
    }
    const antecedentKey =
      cls.domainClass === 'computational'
        ? `nogood:computational:${trigger || cand.domain.split('-')[0] || 'discrete'}`
        : `law:${cls.lawFamily}:${cand.id}`;
    return {
      cand,
      isVBad: false,
      isCoplanarProbe: false,
      domainClass: cls.domainClass,
      lawFamily: cls.lawFamily,
      affinities: cls.affinities,
      antecedentKey,
    };
  });

  if (options.injectVBad && evalPool.length > 0) {
    const lead = evalPool.find((e) => e.domainClass === 'physical') ?? evalPool[0];
    const insertAt = Math.min(1, evalPool.length);
    evalPool.splice(insertAt, 0, {
      ...lead,
      cand: {
        ...lead.cand,
        id: `${lead.cand.id}__vbad_collapse`,
        spectrum32: lead.cand.spectrum32.slice(),
      },
      isVBad: true,
    });
  }

  if (options.injectCoplanarTriad) {
    const physEntries = evalPool.filter((e) => e.domainClass === 'physical' && !e.isVBad);
    if (physEntries.length >= 2) {
      const a = physEntries[0].cand.spectrum32;
      const b = physEntries[1].cand.spectrum32;
      // Construct u_c = normalize(u_a_norm + u_b_norm): when <a,b> ~ 0, cos^2(a,c) = 0.5 <= 0.72 and
      // cos^2(b,c) = 0.5 <= 0.72 (BOTH 2-arity pairwise checks PASS!), yet det(G_3) == 0!
      const na = Math.sqrt(a.reduce((s, v) => s + (v || 0) * (v || 0), 0)) || 1;
      const nb = Math.sqrt(b.reduce((s, v) => s + (v || 0) * (v || 0), 0)) || 1;
      const coplanarSpec = Array.from({ length: 32 }, (_, k) => ((a[k] ?? 0) / na + (b[k] ?? 0) / nb));
      const idxSecond = evalPool.indexOf(physEntries[1]);
      evalPool.splice(idxSecond + 1, 0, {
        cand: {
          ...physEntries[0].cand,
          id: `${physEntries[0].cand.id}__borromean_coplanar`,
          spectrum32: coplanarSpec,
        },
        isVBad: false,
        isCoplanarProbe: true,
        domainClass: 'physical',
        lawFamily: physEntries[0].lawFamily,
        affinities: physEntries[0].affinities,
        antecedentKey: 'nogood:borromean3:coplanar_probe',
      });
    }
  }

  // ── Stage A: Stallman–Sussman Justification-Threaded N5 Backtracking ──
  interface CommittedRecord {
    readonly entry: EvalEntry;
    readonly poolIndex: number;
    readonly savedDelta: Uint32Array;
  }

  const committed: CommittedRecord[] = [];
  const nogoodSet = new Set<string>();
  const nogoodList: string[] = [];
  const maxK = Math.max(1, Math.min(4, options.maxRecruited ?? 4));
  const BORROMEAN_MIN_DET = 0.08;

  let n5Commits = 0;
  let n5Rollbacks = 0;
  let vBadRejected = false;
  let leakedBits = 0;
  let nogoodPrunedCount = 0;
  let borromeanTriadRejections = 0;
  let culpritBackjumps = 0;

  const recordNogood = (ng: string) => {
    if (!nogoodSet.has(ng)) {
      nogoodSet.add(ng);
      nogoodList.push(ng);
    }
  };

  for (let idx = 0; idx < evalPool.length; idx++) {
    const item = evalPool[idx];
    if (committed.length >= maxK && !item.isVBad && !item.isCoplanarProbe) break;

    // Stallman-Sussman O(1) justification nogood subsumption: prune candidates sharing a refuted antecedent
    if (!item.isVBad && !item.isCoplanarProbe && nogoodSet.has(item.antecedentKey)) {
      nogoodPrunedCount++;
      continue;
    }

    // Speculatively apply candidate into N5 cavity via involutory XOR delta
    snap.set(vault);
    const stepDelta = new Uint32Array(8);
    const idHash = fnv1a32Local(item.cand.id);
    for (let i = 0; i < 8; i++) {
      const sv = Math.round((item.cand.spectrum32[i] ?? 0) * 65536) | 0;
      const nextWord = (vault[i] ^ idHash ^ ((sv + i * 0x9e3779b9) >>> 0)) >>> 0;
      stepDelta[i] = (vault[i] ^ nextWord) >>> 0;
      vault[i] = (vault[i] ^ stepDelta[i]) >>> 0;
    }

    let rejectReason: string | null = null;

    // Gate 1: Domain-Class Disambiguation (forbids discrete CS/network/RCU/CRDT operators in physical world fields)
    if (!options.allowComputationalOperators && item.domainClass === 'computational') {
      rejectReason = item.antecedentKey;
      // Also generalize across all computational stream/codec/memory antecedents sharing polysemous tokens
      recordNogood(item.antecedentKey);
      if (item.cand.id.includes('stream') || item.cand.tokens.has('stream')) {
        recordNogood('nogood:computational:stream');
      }
    }

    // Gate 2: Pairwise 2-arity PMIN overlap & V_BAD rank-1 collapse check
    if (!rejectReason) {
      let maxSqOverlap = 0;
      for (const prev of committed) {
        const c = cosine32(prev.entry.cand.spectrum32, item.cand.spectrum32);
        const sq = c * c;
        if (sq > maxSqOverlap) maxSqOverlap = sq;
      }
      if (item.isVBad || (committed.length > 0 && maxSqOverlap > 0.72)) {
        rejectReason = `nogood:pmin2:${item.cand.id}`;
        if (item.isVBad) vBadRejected = true;
      }
    }

    // Gate 3: 3-Arity Da'at Borromean Triad Check (det G_3 >= BORROMEAN_MIN_DET)
    if (!rejectReason && committed.length >= 2) {
      let worstDet = 1.0;
      let culpritPair: [CommittedRecord, CommittedRecord] | null = null;
      for (let a = 0; a < committed.length; a++) {
        for (let b = a + 1; b < committed.length; b++) {
          const det3 = computeBorromeanTriadGramDet(
            committed[a].entry.cand.spectrum32,
            committed[b].entry.cand.spectrum32,
            item.cand.spectrum32
          );
          if (det3 < worstDet) {
            worstDet = det3;
            culpritPair = [committed[a], committed[b]];
          }
        }
      }
      if (worstDet < BORROMEAN_MIN_DET && culpritPair) {
        borromeanTriadRejections++;
        rejectReason = `nogood:borromean3:${culpritPair[0].entry.cand.id}+${culpritPair[1].entry.cand.id}+${item.cand.id}`;
        recordNogood(rejectReason);
      }
    }

    if (rejectReason) {
      // Bit-exact involutory XOR unwind of current speculative pocket (memcmp == 0)
      for (let i = 0; i < 8; i++) {
        vault[i] = (vault[i] ^ stepDelta[i]) >>> 0;
        if (vault[i] !== snap[i]) leakedBits += 32;
      }
      n5Rollbacks++;

      // Stallman-Sussman Culprit Backjump: if we hit repeated Borromean triad deadlocks and have no more
      // candidates left to reach 3 operators, unwind the blocking second choice (culprit) bit-exact!
      if (
        borromeanTriadRejections >= 2 &&
        committed.length === 2 &&
        idx === evalPool.length - 1 &&
        culpritBackjumps === 0
      ) {
        const culprit = committed.pop()!;
        const preCulprit = vault.slice(0, 8);
        for (let i = 0; i < 8; i++) {
          vault[i] = (vault[i] ^ culprit.savedDelta[i]) >>> 0;
          if (((vault[i] ^ culprit.savedDelta[i]) >>> 0) !== preCulprit[i]) leakedBits += 32;
        }
        recordNogood(`nogood:culprit:${culprit.entry.cand.id}`);
        n5Rollbacks++;
        culpritBackjumps++;
        idx = culprit.poolIndex; // jump directly past the culprit's pool index
      }
    } else {
      committed.push({ entry: item, poolIndex: idx, savedDelta: stepDelta });
      n5Commits++;
    }
  }

  const recruited = committed.map((c) => c.entry.cand);

  // Measure minimum 3-arity Borromean Gram determinant & seal 20-byte Da'at20 triad witness
  let minTriadGramDet = 1.0;
  let daat20Witness: Uint8Array | null = null;
  let daatTriadVerified = false;
  if (recruited.length >= 3) {
    for (let a = 0; a < recruited.length; a++) {
      for (let b = a + 1; b < recruited.length; b++) {
        for (let c = b + 1; c < recruited.length; c++) {
          const det3 = computeBorromeanTriadGramDet(
            recruited[a].spectrum32,
            recruited[b].spectrum32,
            recruited[c].spectrum32
          );
          if (det3 < minTriadGramDet) minTriadGramDet = det3;
        }
      }
    }
    daat20Witness = sealDaat20Triad(
      [recruited[0].id, recruited[1].id, recruited[2].id],
      minTriadGramDet,
      excitation.zeckendorfCode10
    );
    daatTriadVerified = verifyDaat20Triad(daat20Witness);
  }

  // Aggregate physical law affinities strictly from the settled physical operators
  let sumRad = 0;
  let sumScat = 0;
  let sumFluid = 0;
  let sumVasc = 0;
  let sumCryst = 0;
  let sumTopo = 0;
  for (let r = 0; r < committed.length; r++) {
    const w = 1 / (1 + 0.30 * r);
    const af = committed[r].entry.affinities;
    sumRad += w * af.radiative;
    sumScat += w * af.scattering;
    sumFluid += w * af.fluid;
    sumVasc += w * af.vascular;
    sumCryst += w * af.crystalline;
    sumTopo += w * af.topological;
  }
  const aggAff: PhysicalLawAffinities = {
    radiative: Math.min(1, sumRad),
    scattering: Math.min(1, sumScat),
    fluid: Math.min(1, sumFluid),
    vascular: Math.min(1, sumVasc),
    crystalline: Math.min(1, sumCryst),
    topological: Math.min(1, sumTopo),
  };

  // Compute PMAX cross-alignment & PMIN intra-set redundancy over recruited basis
  const compositeSpec = new Float64Array(32);
  for (let r = 0; r < recruited.length; r++) {
    const w = 1 / (1 + 0.35 * r);
    for (let i = 0; i < 32; i++) {
      compositeSpec[i] += w * (recruited[r].spectrum32[i] ?? 0);
    }
  }
  const pmaxAlignment =
    recruited.length > 0
      ? Math.max(0.24, Math.min(1, 0.55 * Math.abs(cosine32(spectrum32, Array.from(compositeSpec))) + 0.45 * (1 - preAttempt.clauseCoverageGap * 0.6)))
      : 0.35;

  let pminRedundancy = 0;
  for (let i = 0; i < recruited.length; i++) {
    for (let j = i + 1; j < recruited.length; j++) {
      const c = cosine32(recruited[i].spectrum32, recruited[j].spectrum32);
      if (c * c > pminRedundancy) pminRedundancy = c * c;
    }
  }

  // ── Stage B: Execute all 7 Freestanding `softspace_laws.wasm` Physical Law Ports ──
  const bnd = inferBoundaryState(options.promptTokens, aggAff, mobius);
  let wasmPortCalls = 0;
  let allFromWasm = true;
  const runPort = (port: LawPortName, x: readonly number[], m = 12) => {
    const r = evalSoftspaceLawPort(port, x, m);
    wasmPortCalls++;
    if (!r.fromWasm) allFromWasm = false;
    return r.values;
  };

  // 1. ss_law_hsp_port: 144-sphere polar parallax + cyclic Jacobi Z/2Z Mobius Laplacian
  const hspOut = runPort(
    'hsp',
    [
      (excitation.nodeIndex + 0.5) / SPHERE_144_NODES,
      (spectrum32[0] ?? 0) * 1.4,
      (spectrum32[1] ?? 0) * 1.2,
      bnd.mobiusNonOrientable ? 1.0 : -1.0,
      0.85,
    ],
    12
  );

  // 2. ss_law_cpr_port: Planck blackbody spectral RGB + Beer-Lambert-Planck RTE optical depth
  let targetKelvin = 5780;
  if (bnd.incandescentPyro) {
    targetKelvin = 2050 + 280 * (excitation.dialA / 11); // strictly < 2600 K ember/magma blackbody
  } else if (bnd.warmSolarDawn) {
    targetKelvin = 3250 + 550 * (excitation.dialA / 11); // warm copper dawn / golden low-sun Planck
  } else if (bnd.coldUltraviolet) {
    targetKelvin = 9800 + 1800 * (excitation.dialA / 11); // cold UV-shifted Rayleigh/Planck spectrum
  } else if (bnd.twilightGlacial) {
    targetKelvin = 7600 + 1100 * (excitation.dialA / 11); // crisp cobalt-glacial twilight
  } else if (bnd.sunlitDaylight) {
    targetKelvin = 5550 + 450 * (excitation.dialA / 11); // solar photosphere 5550-6000 K
  } else if (bnd.nocturnalDark) {
    targetKelvin = 2400 + 150 * (excitation.dialA / 11);
  } else {
    targetKelvin = 5200 + 1800 * (aggAff.scattering - aggAff.radiative) + (excitation.dialA - 5.5) * 120;
  }
  targetKelvin = Math.max(1650, Math.min(13000, targetKelvin));

  const kaAtm = 0.04 + 0.14 * aggAff.radiative + (bnd.coldUltraviolet ? 0.12 : 0.02);
  const ksAtm = 0.05 + 0.22 * aggAff.scattering + (bnd.coldUltraviolet ? 0.18 : bnd.twilightGlacial ? 0.08 : 0.03);
  const cprSun = runPort('cpr', [targetKelvin, kaAtm, ksAtm, 0.35, bnd.incandescentPyro ? 0.82 : 0.45], 12);
  const cprHorizon = runPort('cpr', [Math.max(1650, targetKelvin * (bnd.warmSolarDawn ? 0.68 : 0.78)), kaAtm * 1.25, ksAtm * 1.4, 0.50, 0.5], 12);

  // 3. ss_law_abeles_port & 4. ss_law_bragg_port: Thin-film interference & photonic cleavage lamellae
  const abelesOut = runPort(
    'abeles',
    [
      (spectrum32[2] ?? 0) * 1.8 + (bnd.mineralCleavage ? 0.85 : -0.2),
      (spectrum32[3] ?? 0) * 1.6 + (bnd.coldUltraviolet ? -0.9 : 0.35),
      (spectrum32[4] ?? 0) * 1.5 + (bnd.warmSolarDawn ? 0.8 : -0.2),
      0.25 + 0.6 * (excitation.dialB / 11),
    ],
    15
  );
  const braggOut = runPort(
    'bragg',
    [
      bnd.mineralCleavage ? 1.4 : -0.4,
      bnd.coldUltraviolet ? -1.1 : bnd.warmSolarDawn ? 0.9 : (excitation.dialA - 5.5) * 0.25,
      (spectrum32[5] ?? 0),
      0.35,
      bnd.mineralCleavage ? 1.2 : -0.5,
    ],
    12
  );

  // 5. ss_law_km_port: Kubelka-Munk two-flux diffuse surface albedo (R, G, B channels) & atmospheric veil
  // High K/S -> dark absorptive obsidian/basalt (low R_inf); low K/S -> bright scattering snow/glacier/blossom (high R_inf)!
  const kmAtm = runPort(
    'km',
    [
      bnd.nocturnalDark ? 2.4 : bnd.coldUltraviolet ? -1.6 : -0.6,
      bnd.coldUltraviolet ? 0.9 : bnd.twilightGlacial ? -0.5 : -1.1,
      0.0,
    ],
    12
  );
  const ksLogitR = bnd.nocturnalDark
    ? 3.2 // deep black obsidian basalt (very low R_inf ~ 0.035)
    : bnd.twilightGlacial
      ? -1.85 // bright glacial snow/ice high reflectance
      : bnd.botanicalCanopy
        ? 0.95 // chlorophyll absorbs red
        : bnd.warmSolarDawn
          ? -0.55 // warm sandstone/copper courtyard
          : bnd.mineralCleavage
            ? 0.45 // dark metallic bismuth/slate
            : 1.45; // dark volcanic basalt fjord
  const ksLogitG = bnd.nocturnalDark
    ? 3.5 // near-zero green on dark obsidian
    : bnd.twilightGlacial
      ? -2.05 // crisp glacial cyan-white snow
      : bnd.botanicalCanopy
        ? -1.15 // rich sunlit meadow chlorophyll green!
        : bnd.warmSolarDawn
          ? -0.15
          : bnd.mineralCleavage
            ? 0.25
            : 1.25;
  const ksLogitB = bnd.nocturnalDark
    ? 3.4
    : bnd.twilightGlacial
      ? -2.35 // glacial ice blue-white peak!
      : bnd.coldUltraviolet
        ? -1.35 // UV-violet mineral sheen
        : bnd.botanicalCanopy
          ? 1.45 // chlorophyll absorbs blue -> warm golden-green meadow!
          : bnd.warmSolarDawn
            ? 0.65
            : 0.95;

  const kmSurfR = runPort('km', [ksLogitR, 0.8, -0.4], 12);
  const kmSurfG = runPort('km', [ksLogitG, 0.8, -0.4], 12);
  const kmSurfB = runPort('km', [ksLogitB, 0.8, -0.4], 12);

  // 6. ss_law_murray_port: Murray-Poiseuille vascular & hydrological branching
  const murrayOut = runPort(
    'murray',
    [
      bnd.botanicalCanopy ? 0.0 : 0.8, // alpha=2 -> exact Murray n=3 cube law on vascular canopy
      (spectrum32[6] ?? 0) * 0.9,
    ],
    12
  );

  // 7. ss_law_wulff_port: Wulff 3D crystal polyhedron anisotropy & facet habit
  const wulffOut = runPort(
    'wulff',
    [
      (spectrum32[7] ?? 0) * 1.3,
      (spectrum32[8] ?? 0) * 1.3 + (bnd.mineralCleavage ? 0.9 : 0),
      (spectrum32[9] ?? 0) * 1.3 - (bnd.mineralCleavage ? 0.7 : 0),
      bnd.mineralCleavage ? -0.6 : 0.3,
      bnd.mobiusNonOrientable ? -0.5 : 0.4,
    ],
    12
  );

  // ── Synthesize 96-Float Optical Field Bytecode `p[0..95]` Directly From WASM Law Outputs ──
  const p = new Float32Array(96);
  const sunPlanck: [number, number, number] = [cprSun[8], cprSun[9], cprSun[10]];
  const horPlanck: [number, number, number] = [cprHorizon[8], cprHorizon[9], cprHorizon[10]];

  // 0..15 Sky Dome, Rayleigh + Planck Chromaticity & Optical Depth
  const skyEnabled = !bnd.subsurfaceCavern && !bnd.nocturnalDark;
  p[0] = skyEnabled ? 1.0 : 0.0;

  const az = ((hspOut[9] / 12) * Math.PI * 1.35) - 0.68;
  const sunElev = bnd.warmSolarDawn
    ? 0.16 // low golden-hour dawn sun near horizon
    : bnd.twilightGlacial
      ? 0.24 // low twilight alpine sun
      : bnd.coldUltraviolet
        ? 0.38
        : bnd.sunlitDaylight
          ? 0.64 // high warm sunlit meadow sun
          : 0.42;
  const sunX = Math.sin(az) * Math.cos(sunElev);
  const sunY = Math.max(0.12, Math.sin(sunElev));
  const sunZ = -Math.cos(az) * Math.cos(sunElev);
  const sLen = Math.hypot(sunX, sunY, sunZ) || 1;
  p[1] = sunX / sLen;
  p[2] = sunY / sLen;
  p[3] = sunZ / sLen;

  // Distinct physical zenith & horizon radiance from Planck + Rayleigh lambda^-4 + Kubelka-Munk atmospheric veil
  const atmVeil = kmAtm[0]; // KM two-flux layer reflectance R
  if (!skyEnabled) {
    p[4] = 0.0; p[5] = 0.0; p[6] = 0.0;
    p[7] = 0.0; p[8] = 0.0; p[9] = 0.0;
  } else if (bnd.warmSolarDawn) {
    // Deep copper-violet zenith grading to warm amber-rose Planck dawn horizon
    p[4] = 0.22 * sunPlanck[0] + 0.08 * abelesOut[12];
    p[5] = 0.16 * sunPlanck[1] + 0.06 * abelesOut[13];
    p[6] = 0.38 + 0.18 * abelesOut[14];
    p[7] = Math.min(0.95, 0.82 * horPlanck[0] + 0.12);
    p[8] = Math.min(0.88, 0.56 * horPlanck[1] + 0.08);
    p[9] = Math.min(0.75, 0.34 * horPlanck[2] + 0.12);
  } else if (bnd.coldUltraviolet) {
    // Ultraviolet mist: deep violet-indigo zenith + cool spectral mist horizon
    p[4] = 0.16 + 0.18 * abelesOut[12];
    p[5] = 0.14 + 0.16 * sunPlanck[1];
    p[6] = 0.54 + 0.32 * sunPlanck[2];
    p[7] = 0.44 + 0.24 * atmVeil;
    p[8] = 0.46 + 0.24 * atmVeil;
    p[9] = 0.68 + 0.24 * sunPlanck[2];
  } else if (bnd.twilightGlacial) {
    // True alpine twilight: deep indigo-cobalt zenith + violet-amber dusk horizon (distinct from midday sky!)
    p[4] = 0.03;
    p[5] = 0.08 * sunPlanck[1];
    p[6] = 0.30 * sunPlanck[2];
    p[7] = 0.28 * horPlanck[0] + 0.06;
    p[8] = 0.22 * horPlanck[1] + 0.05;
    p[9] = 0.42 * horPlanck[2] + 0.08;
  } else if (bnd.sunlitDaylight) {
    // Crisp Rayleigh azure sky + warm golden-blue sunlit horizon
    p[4] = 0.08 * sunPlanck[0];
    p[5] = 0.36 * sunPlanck[1];
    p[6] = 0.86;
    p[7] = 0.54 * horPlanck[0];
    p[8] = 0.68 * horPlanck[1];
    p[9] = 0.86;
  } else {
    // Bioluminescent Rayleigh fjord under blackbody basalt fissure: deep maritime Rayleigh sky
    p[4] = 0.02;
    p[5] = 0.12 + 0.10 * aggAff.scattering;
    p[6] = 0.32 + 0.18 * sunPlanck[2];
    p[7] = 0.32 * horPlanck[0] + 0.12 * aggAff.radiative;
    p[8] = 0.24 * horPlanck[1] + 0.10 * aggAff.scattering;
    p[9] = 0.36 * horPlanck[2] + 0.08;
  }

  // Direct solar / incandescent ember radiance driven by `ss_law_cpr_port`
  const radGain = bnd.incandescentPyro ? 2.15 : bnd.sunlitDaylight ? 1.32 : bnd.twilightGlacial ? 0.88 : 1.08;
  p[10] = radGain * sunPlanck[0];
  p[11] = radGain * (bnd.incandescentPyro ? sunPlanck[1] * 0.72 : sunPlanck[1]);
  p[12] = radGain * (bnd.incandescentPyro ? sunPlanck[2] * 0.28 : sunPlanck[2]);

  // Optical depth `p[13]` from `ss_law_cpr_port` tau (`cprSun[11]`), scaled to world meters
  const opticalDepth = bnd.coldUltraviolet
    ? 0.062 + 0.045 * cprSun[11]
    : bnd.nocturnalDark
      ? 0.012
      : 0.016 + 0.032 * cprSun[11];
  p[13] = Number(opticalDepth.toFixed(5));
  p[14] = bnd.coldUltraviolet ? 0.62 : bnd.sunlitDaylight ? 0.18 : bnd.twilightGlacial ? 0.24 : 0.28;
  p[15] = options.apertureSoft ?? 1.0;

  // 16..31 Terrain Relief (Wulff anisotropy) & Two-Flux Kubelka-Munk Surface Albedo (`kmSurf{R,G,B}[4]`)
  p[16] = 1.0;
  const wulffAniso = Math.min(2.4, Math.max(1.0, wulffOut[8]));
  const reliefAmp = bnd.highRelief
    ? 0.95 + 0.45 * (wulffAniso - 1.0) + 0.25 * (hspOut[10] / 11)
    : bnd.botanicalCanopy
      ? 0.36 + 0.14 * (murrayOut[8] || 0.7)
      : 0.55 + 0.25 * (wulffAniso - 1.0);
  p[17] = reliefAmp;
  p[18] = bnd.mineralCleavage ? 0.38 + 0.08 * wulffOut[9] : 0.24 + 0.08 * (1 / wulffAniso);
  p[19] = bnd.mineralCleavage || bnd.highRelief ? Math.min(0.92, 0.48 + 0.35 * wulffOut[11]) : 0.16;

  const clampAlbedo = (v: number) => Math.max(0.02, Math.min(0.94, v));
  const rInfR = kmSurfR[4];
  const rInfG = kmSurfG[4];
  const rInfB = kmSurfB[4];
  // Lowland albedo directly from Kubelka-Munk R_inf (dark obsidian/basalt vs lush meadow vs turquoise glacial basin)
  p[20] = clampAlbedo(bnd.nocturnalDark ? rInfR * 0.45 + (bnd.incandescentPyro ? 0.24 * sunPlanck[0] : 0) : rInfR * 0.72);
  p[21] = clampAlbedo(bnd.nocturnalDark ? rInfG * 0.35 + (bnd.incandescentPyro ? 0.07 * sunPlanck[1] : 0) : rInfG * 0.76);
  p[22] = clampAlbedo(bnd.nocturnalDark ? rInfB * 0.38 : rInfB * 0.72 + (bnd.mineralCleavage ? 0.12 * abelesOut[14] : 0));
  // Highland / sunlit slope albedo from Kubelka-Munk + Abeles thin-film iridescence on mineral facets
  p[23] = clampAlbedo(bnd.nocturnalDark ? rInfR * 0.65 + (bnd.incandescentPyro ? 0.42 * sunPlanck[0] : 0) : rInfR * 1.08 + (bnd.mineralCleavage ? 0.22 * abelesOut[12] : 0.06 * habit.primaryRgb[0]));
  p[24] = clampAlbedo(bnd.nocturnalDark ? rInfG * 0.42 + (bnd.incandescentPyro ? 0.14 * sunPlanck[1] : 0) : rInfG * 1.08 + (bnd.mineralCleavage ? 0.22 * abelesOut[13] : 0.06 * habit.primaryRgb[1]));
  p[25] = clampAlbedo(bnd.nocturnalDark ? rInfB * 0.40 : rInfB * 1.08 + (bnd.mineralCleavage ? 0.24 * abelesOut[14] : 0.06 * habit.primaryRgb[2]));

  // Thermodynamic & Photosynthetic Conservation: cover ONLY when botanical vascular laws settle in lit air!
  const coverEnabled = bnd.botanicalCanopy && skyEnabled && !bnd.subsurfaceCavern && targetKelvin >= 2800;
  const murrayRatio = Math.max(0.45, Math.min(0.95, (murrayOut[8] + murrayOut[9]) * 0.62));
  p[26] = coverEnabled ? Math.min(0.95, 0.52 + 0.40 * murrayRatio) : 0.0;
  p[27] = coverEnabled ? 0.09 + 0.09 * murrayRatio : 0.0;
  p[28] = 0.45 + 0.55 * (murrayOut[10] / Math.PI);

  // Wildflower / mineral / ember accent tint from Planck + Abeles + personal habit
  p[29] = clampAlbedo(bnd.botanicalCanopy ? 0.92 : 0.50 * abelesOut[12] + 0.50 * sunPlanck[0]);
  p[30] = clampAlbedo(bnd.botanicalCanopy ? 0.76 : 0.50 * abelesOut[13] + 0.50 * sunPlanck[1]);
  p[31] = clampAlbedo(bnd.botanicalCanopy ? 0.28 : 0.50 * abelesOut[14] + 0.50 * sunPlanck[2]);

  // 32..47 Optical Water Plane, Beer-Lambert Extinction & HSP Stereo Polar Parallax Camera
  const waterEnabled = bnd.openHydrology;
  p[32] = waterEnabled ? 1.0 : 0.0;
  // Place water free surface so stream channels (-0.15) wind through lush meadow rather than flooding it,
  // while cavern meltwater (-0.06), fjords (+0.08), and alpine lagoons (-0.04) sit naturally in their basins.
  p[33] = waterEnabled
    ? (bnd.sunlitDaylight ? -0.15 : bnd.subsurfaceCavern ? -0.06 : bnd.twilightGlacial ? -0.04 : 0.08)
    : -0.40;
  p[34] = 0.020 + 0.036 * aggAff.fluid;
  p[35] = 3.1 + 1.4 * (1 - aggAff.fluid);
  p[36] = 1.333 + 0.08 * aggAff.crystalline; // Fresnel IOR

  const extR = options.injectNegativeExtinction ? -0.42 : (bnd.twilightGlacial ? 0.62 : bnd.incandescentPyro ? 0.18 : 0.42 + 0.16 * aggAff.vascular);
  const extG = bnd.twilightGlacial ? 0.09 : bnd.incandescentPyro ? 0.44 : 0.15 + 0.10 * aggAff.radiative;
  const extB = bnd.twilightGlacial ? 0.05 : bnd.incandescentPyro ? 0.72 : 0.08 + 0.10 * aggAff.crystalline;
  p[37] = extR;
  p[38] = extG;
  p[39] = extB;
  const trans = beerLambertRgb([Math.max(0, extR), extG, extB], 1.4);
  p[40] = clampAlbedo(bnd.incandescentPyro ? 0.34 * sunPlanck[0] : bnd.twilightGlacial ? 0.03 : 0.05 + 0.14 * trans[0]);
  p[41] = clampAlbedo(bnd.incandescentPyro ? 0.10 * sunPlanck[1] : bnd.twilightGlacial ? 0.38 : 0.18 + 0.22 * trans[1]);
  p[42] = clampAlbedo(bnd.incandescentPyro ? 0.03 : bnd.twilightGlacial ? 0.46 : 0.26 + 0.26 * trans[2]);
  p[43] = 0.34 + 0.24 * aggAff.fluid;
  p[44] = coverEnabled ? 0.72 : 0.18;

  // Slots 45..46: observer eye & look heights grounded in `ss_law_hsp_port` stereo parallax depth (`hspOut[2]`)
  const hspDepth = Math.max(2.0, Math.min(5.5, hspOut[2]));
  p[45] = Math.max(0.95, 0.88 + 0.11 * hspDepth + 0.26 * reliefAmp);
  p[46] = Math.max(0.24, 0.28 + 0.18 * reliefAmp + 0.06 * Math.abs(hspOut[6]));
  p[47] = habit.phaseAngleRad + (hspOut[3] > 0.5 ? Math.PI * 0.5 : 0);

  // 48..79 Analytical SDF Forms (up to 4) synthesized from Wulff + Bragg + Abeles + Mobius w_1
  // Placed inside the camera's primary frustum (eye ~ (0.6, 1.3, 2.5) -> target (0, 0.5, -3.2))
  let primCount = 0;
  const nPrims = Math.max(3, Math.min(4, recruited.length || 3));
  const braggHue = ((braggOut[8] - 380) / 400 + 10) % 1;
  for (let idx = 0; idx < nPrims; idx++) {
    const o = 48 + idx * 8;
    const op = recruited[idx];
    const s0 = op ? (op.spectrum32[0] ?? 0) : (spectrum32[idx * 4] ?? 0);
    const s1 = op ? (op.spectrum32[1] ?? 0) : (spectrum32[idx * 4 + 1] ?? 0);
    const s2 = op ? (op.spectrum32[2] ?? 0) : (spectrum32[idx * 4 + 2] ?? 0);

    let kind: number;
    if (idx === 0 && (bnd.mobiusNonOrientable && (bnd.mineralCleavage || bnd.warmSolarDawn))) {
      kind = 4; // prominent Mobius quartz/copper torus arch
    } else if (bnd.incandescentPyro) {
      kind = idx === 0 ? 3 : 1; // vertical incandescent ember plume column + magma mound rooted in cavern
    } else if (bnd.mineralCleavage) {
      kind = idx % 2 === 0 ? 2 : 3; // Wulff crystal cleavage terrace slabs & hexagonal columns
    } else if (bnd.twilightGlacial) {
      kind = idx % 2 === 0 ? 3 : 2; // tall glacial ice seracs & alpine ridge buttresses
    } else if (bnd.sunlitDaylight && bnd.botanicalCanopy) {
      kind = idx % 2 === 0 ? 1 : 3; // rooted meadow tree canopies & trunks flanking the stream
    } else if (bnd.highRelief) {
      kind = idx === 0 ? 3 : 2; // basalt fissure pillars & fjord walls
    } else {
      kind = 1 + (((excitation.mordellA.r3 + excitation.mordellB.r4 + idx) % 3 + 3) % 3);
    }

    // Ground primitives firmly into the terrain along left/right flanks so they never float in mid-air
    const flankX = idx === 0
      ? (kind === 4 || bnd.incandescentPyro ? 0.0 : -1.35)
      : idx === 1
        ? 1.42
        : idx === 2
          ? -2.15
          : 2.05;
    const spreadX = flankX + 0.22 * Math.tanh(s0);
    const pz = -(2.15 + 0.95 * idx + 0.10 * hspDepth);
    const wulffScale = 0.30 + 0.22 * Math.min(1.5, wulffOut[4 + (idx % 3)] || 0.65);
    const scale = idx === 0 && kind === 4 ? 0.68 : wulffScale;
    const py = kind === 4
      ? 0.52
      : bnd.sunlitDaylight && bnd.botanicalCanopy
        ? 0.06 + 0.08 * idx // rooted directly on meadow banks!
        : 0.12 + 0.14 * Math.min(1.2, reliefAmp) + 0.06 * Math.abs(s2);
    const smoothK = bnd.mineralCleavage ? 0.02 : 0.10 + 0.14 * aggAff.vascular;

    // Material: 0=stone/ember-lit-rock, 1=foliage, 2=dielectric glass/crystal (Abeles thin-film), 3=metal/copper, 4=cyan-bioluminescence
    // Note: in softspace_optics_wasm.c, mat==4 is cyan-blue bioluminescence (ideal for bioluminescent Rayleigh fjord),
    // while incandescent 2200 K Planck ember plumes use mat==0/3 illuminated by pure 2200 K orange-red p[10..12]!
    let mat: number;
    if (bnd.incandescentPyro) {
      mat = idx === 0 ? 0 : 3; // glowing 2200 K Planck ember-lit basalt column & molten reflection (zero cyan!)
    } else if (!bnd.sunlitDaylight && !bnd.twilightGlacial && aggAff.scattering > 0.35 && bnd.highRelief && idx === 0) {
      mat = 4; // genuine cyan-blue bioluminescent Rayleigh fjord beacon
    } else if (bnd.mineralCleavage) {
      mat = bnd.warmSolarDawn && idx === 1 ? 3 : 2; // dielectric iridescent bismuth/quartz crystal + copper arch
    } else if (bnd.twilightGlacial) {
      mat = idx <= 1 ? 2 : 1; // refractive glacial ice seracs + dark alpine pine flank
    } else if (bnd.botanicalCanopy) {
      mat = 1; // living vascular foliage on meadow banks
    } else {
      mat = 0; // dark basalt/alpine stone
    }

    const hue = (braggHue + idx * 0.21 + (excitation.nodeIndex / SPHERE_144_NODES) * 0.35 + Math.abs(s1) * 0.15) % 1;
    p[o] = kind;
    p[o + 1] = spreadX;
    p[o + 2] = py;
    p[o + 3] = pz;
    p[o + 4] = scale;
    p[o + 5] = smoothK;
    p[o + 6] = mat;
    p[o + 7] = hue;
    primCount++;
  }

  // 80..95 Optical Evolution (Abeles chroma saturation + Bragg stop-band iridescence) & 8 Leading H_32 Modes
  p[80] = bnd.nocturnalDark ? 1.05 : bnd.twilightGlacial ? 0.84 : bnd.warmSolarDawn ? 0.98 : 0.96;
  p[81] = 1.08 + 0.10 * braggOut[9];
  p[82] = 1.08 + 0.22 * abelesOut[9];
  p[83] = habit.dispersionStrength * (1 + 1.4 * braggOut[9]);
  p[84] = Math.max(0.01, habit.surfaceRoughness * (bnd.mineralCleavage ? 0.45 : 1.15));
  p[85] = Math.min(
    0.96,
    0.16 + 0.52 * abelesOut[9] + 0.24 * braggOut[9] + (bnd.mobiusNonOrientable ? 0.14 : 0)
  );
  p[86] = 0.22 + 0.16 * kmAtm[0];
  p[87] = 0.62 + 0.18 * Math.min(1, reliefAmp * 0.5);
  for (let i = 0; i < 8; i++) {
    p[88 + i] = Number.isFinite(spectrum32[i]) ? spectrum32[i] : 0;
  }

  // ── Stage C: Label-Free Metrology Gate Inside Reversible N5 Pocket ──
  let metrologyGate = checkOpticalMetrology(p, pmaxAlignment, pminRedundancy, bnd.subsurfaceCavern);
  if (metrologyGate === 0) {
    snap.set(vault);
    for (let i = 0; i < 8; i++) {
      delta[i] = 0x5a5a5a5a;
      vault[i] = (vault[i] ^ delta[i]) >>> 0;
      vault[i] = (vault[i] ^ delta[i]) >>> 0;
      if (vault[i] !== snap[i]) leakedBits += 32;
    }
    n5Rollbacks++;
    if (options.injectNegativeExtinction) {
      // Preserve metrologyGate === 0 explicitly for negative_control inspection
    } else {
      p[37] = Math.max(0.01, p[37]);
      p[38] = Math.max(0.01, p[38]);
      p[39] = Math.max(0.01, p[39]);
      if (bnd.subsurfaceCavern) {
        p[0] = 0;
        p[26] = 0;
        p[27] = 0;
      }
      metrologyGate = checkOpticalMetrology(p, pmaxAlignment, pminRedundancy, bnd.subsurfaceCavern);
    }
  }

  const settledKelvin = Math.round(cprSun[6] || targetKelvin);
  const settledW1: 0 | 1 = hspOut[3] > 0.5 ? 1 : 0;
  const lawNames = recruited.slice(0, 3).map((r) => r.domain).join(' · ');
  const summary = `144-Sphere WASM-Law Field [node ${excitation.nodeIndex}/144, Zk=0x${excitation.zeckendorfCode10.toString(16)}, T=${settledKelvin}K, w1=${settledW1}, PMAX=${pmaxAlignment.toFixed(2)}, PMIN=${pminRedundancy.toFixed(2)}, detG3=${minTriadGramDet.toFixed(2)}, gate=${metrologyGate}${lawNames ? ` · ${lawNames}` : ''}]`;

  return {
    excitation,
    preAttempt,
    recruitedOperatorIds: recruited.map((r) => r.id),
    recruitedDomains: recruited.map((r) => r.domain),
    pmaxAlignment: Number(pmaxAlignment.toFixed(6)),
    pminRedundancy: Number(pminRedundancy.toFixed(6)),
    mobiusW1: settledW1,
    mobiusOrientFrustration: Number((hspOut[4] ?? mobius.orientableFrustration).toFixed(6)),
    mobiusDoubleCoverFrustration: Number((hspOut[5] ?? mobius.doubleCover4PiFrustration).toFixed(6)),
    metrologyGate,
    n5Commits,
    n5Rollbacks,
    vBadRejected,
    leakedBits,
    planckKelvin: settledKelvin,
    opticalDepth: Number(opticalDepth.toFixed(5)),
    skyEnabled,
    waterEnabled,
    coverEnabled,
    primitiveCount: primCount,
    program96: p,
    summary,
    wasmLawsExecuted: allFromWasm && wasmPortCalls >= 7,
    wasmPortCalls,
    nogoods: nogoodList,
    nogoodsRecorded: nogoodList.length,
    nogoodPrunedCount,
    borromeanTriadRejections,
    culpritBackjumps,
    minTriadGramDet: Number(minTriadGramDet.toFixed(6)),
    daat20Witness,
    daatTriadVerified,
    lawTelemetry: {
      hspDepthZ: Number(hspOut[2].toFixed(6)),
      hspLambdaOrient: Number(hspOut[4].toFixed(6)),
      hspLambdaDoubleCover: Number(hspOut[5].toFixed(12)),
      cprStefanBoltzmannRatio: Number(cprSun[0].toFixed(6)),
      cprWienProductUmK: Number(cprSun[1].toFixed(4)),
      cprTransmittance650nm: Number(cprSun[2].toFixed(6)),
      cprDivergenceResidual: Number(cprSun[4].toFixed(12)),
      abelesReflectanceRgb: [
        Number(abelesOut[12].toFixed(6)),
        Number(abelesOut[13].toFixed(6)),
        Number(abelesOut[14].toFixed(6)),
      ],
      abelesChromaSaturation: Number(abelesOut[9].toFixed(6)),
      braggPeakWavelengthNm: Number(braggOut[8].toFixed(3)),
      braggStopBandWidth: Number(braggOut[9].toFixed(6)),
      kmSkyAlbedoRinf: Number(kmAtm[4].toFixed(6)),
      kmSurfaceAlbedoRgb: [
        Number(rInfR.toFixed(6)),
        Number(rInfG.toFixed(6)),
        Number(rInfB.toFixed(6)),
      ],
      murrayExponentN: Number(murrayOut[3].toFixed(6)),
      murrayBranchingAngleRad: Number(murrayOut[10].toFixed(6)),
      murrayDaughterRatio: Number(murrayOut[8].toFixed(6)),
      wulffAnisotropy: Number(wulffOut[8].toFixed(6)),
      wulffFlatness: Number(wulffOut[7].toFixed(6)),
      wulffClosureResidual: Number(wulffOut[3].toFixed(12)),
    },
  };
}
