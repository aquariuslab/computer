// sovereignOverlayVault.ts — the personal overlay of a sovereign crystal, sealed in an incremental-seal vault
//
// The overlay of a local computer (crystalMorphology.ts §9: the personal state and every record the
// canonical base does not hold) lives in one preallocated slab sealed by Kyle Schwenn's incremental
// seal (softspaceIncrementalSeal.ts, byte-exact with ss_seal_* in the C substrate). The slab is a
// log of records:
//
//   0   'SOVL'   4   version   8   used bytes   12   live records   16   total records   20..31  zero
//   32  records: state u8 (1 live, 2 retired) | kind u8 | id length u16 | value length u32 | id | value
//
// A record that changes is retired by one byte and written again at the end; a new record is written
// at the end; the header follows. Each of those is one commitRange of the seal, which costs the
// carriers it touches and returns a sparse involutory patch: applying the patches of a transaction in
// reverse restores every carrier, the digest sum and the header bit for bit, and applying them forward
// again reproduces the commit. So grafting one record into a crystal of any size costs the size of the
// record, and it can be undone and redone exactly.
//
// Acceleration: when freestanding 0-import `softspace_core.wasm` is loaded (via `initOverlayCoreWasm`
// or automatic background warmup via `loadSoftspaceCoreWasm`) and the slab fits within its linear-memory
// caps (`ioCap` / `slabCapCarriers`), seal creation, full-slab restore/audit, verify, and O(changed)
// commits execute directly in WASM linear memory with bit-for-bit parity against `SoftspaceSealVault`,
// falling back transparently to split-u32 JS whenever WASM is unavailable or a slab exceeds WASM caps.

import {
  SoftspaceSealVault,
  type SealDigest128,
  type SealPatch,
  type SealPatchEntry,
  type SealedVaultImage,
} from './softspaceIncrementalSeal.js';
import { ctEqualWords } from './softspaceUniversal.js';
import {
  loadSoftspaceCoreWasm,
  type LoadSoftspaceCoreOptions,
  type SoftspaceCore,
} from './softspaceCoreWasm.js';
import {
  OVERLAY_RECORD_KINDS,
  SOVEREIGN_OVERLAY_SCHEMA,
  isSovereignOverlay,
  stableStringify,
  type OverlayRecord,
  type OverlayRecordKind,
  type SovereignOverlay,
  type SovereignPersonalState,
} from './crystalMorphology.js';

export const OVERLAY_VAULT_DOMAIN = 0x534f564c; // 'SOVL'
export const OVERLAY_VAULT_VERSION = 1;
export const OVERLAY_HEADER_BYTES = 32;
/** 256 KiB of plain slab: opened (fully audited) in well under a second; a full slab compacts into a larger one. */
export const OVERLAY_DEFAULT_CAPACITY = 1 << 18;

const MAGIC = 0x4c564f53; // 'SOVL' little-endian
const LIVE = 1;
const RETIRED = 2;
const PREFIX = 0x3f000000 >>> 0;
const MANTISSA = 0x007fffff >>> 0;
const MASK64 = 0xffffffffffffffffn;

/** Record kinds on the slab: 0 is the personal state, then the overlay record kinds in their order. */
const SLAB_KINDS: readonly ('personal' | OverlayRecordKind)[] = ['personal', ...OVERLAY_RECORD_KINDS];
export type SlabKind = (typeof SLAB_KINDS)[number];

const ENC = new TextEncoder();
const DEC = new TextDecoder('utf-8', { fatal: true });

export interface OverlayVaultAccelOptions {
  /** Explicit `SoftspaceCore` instance to bind; omit to use the shared auto-loaded WASM core. */
  readonly core?: SoftspaceCore | null;
  /** Force pure split-u32 TypeScript `SoftspaceSealVault` fallback even when WASM is loaded. */
  readonly forceJsFallback?: boolean;
}

// ── Shared Freestanding `softspace_core.wasm` Loader & Lifecycle ─────────────

let sharedWasmCore: SoftspaceCore | null = null;
let sharedWasmCorePromise: Promise<SoftspaceCore> | null = null;
let autoWasmDisabled = false;

/**
 * Loads freestanding `softspace_core.wasm` (0 imports, linear-memory slabs) for `SovereignOverlayVault`.
 * Safe to call repeatedly; default-option calls share one deduplicated promise.
 */
export async function initOverlayCoreWasm(options?: LoadSoftspaceCoreOptions): Promise<SoftspaceCore> {
  if (options && (options.forceFallback || options.wasmBytes || options.wasmModule || options.wasmUrl)) {
    const core = await loadSoftspaceCoreWasm(options);
    if (!options.forceFallback && core.backend === 'wasm') {
      sharedWasmCore = core;
      autoWasmDisabled = false;
    }
    return core;
  }
  if (!sharedWasmCorePromise) {
    sharedWasmCorePromise = loadSoftspaceCoreWasm()
      .then((core) => {
        if (core.backend === 'wasm' && !autoWasmDisabled) {
          sharedWasmCore = core;
        }
        return core;
      })
      .catch(() => loadSoftspaceCoreWasm({ forceFallback: true }));
  }
  const core = await sharedWasmCorePromise;
  if (core.backend === 'wasm' && !autoWasmDisabled) {
    sharedWasmCore = core;
  }
  return core;
}

/** Returns the active WASM `SoftspaceCore` if loaded and enabled, otherwise `null`. */
export function getOverlayCoreWasm(): SoftspaceCore | null {
  return !autoWasmDisabled && sharedWasmCore && sharedWasmCore.backend === 'wasm' ? sharedWasmCore : null;
}

/** Overrides the shared WASM core (pass `null` to force transparent JS fallback). */
export function setOverlayCoreWasm(core: SoftspaceCore | null): void {
  if (core && core.backend === 'wasm') {
    sharedWasmCore = core;
    autoWasmDisabled = false;
  } else {
    sharedWasmCore = null;
    autoWasmDisabled = true;
  }
}

// Kick off non-blocking background warmup so async callers automatically get WASM acceleration.
void initOverlayCoreWasm().catch(() => null);

function resolveCoreForCapacity(nbytes: number, opts?: OverlayVaultAccelOptions): SoftspaceCore | null {
  if (opts?.forceJsFallback) return null;
  const candidate = opts && opts.core !== undefined ? opts.core : getOverlayCoreWasm();
  if (!candidate || candidate.backend !== 'wasm') return null;
  const count = Math.ceil(nbytes / 7);
  if (nbytes <= 0 || nbytes > candidate.ioCap || count > candidate.slabCapCarriers) return null;
  return candidate;
}

// ── Split-u32 Carrier & Digest Helpers (O(entries) fallback for multi-patch toggle / range) ──

function u64FromHalves(lo: number, hi: number): bigint {
  return (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
}

function ror32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function arxMac32(m0: number, m1: number, m2: number, idx: number, key: number): number {
  let a = (m0 ^ ((key + 0x9e3779b9) >>> 0)) >>> 0;
  let b = (m1 ^ ((Math.imul(idx, 2654435761) + 0x85ebca6b) >>> 0)) >>> 0;
  let c = (m2 ^ ((Math.imul((key ^ idx) >>> 0, 2246822519) + 0xc2b2ae35) >>> 0)) >>> 0;
  a = (a + b) >>> 0; c = ror32((c ^ a) >>> 0, 13);
  b = (b + c) >>> 0; a = ror32((a ^ b) >>> 0, 7);
  c = (c + a) >>> 0; b = ror32((b ^ c) >>> 0, 17);
  a = (a + b) >>> 0; c = ror32((c ^ a) >>> 0, 11);
  return Math.imul((a ^ b ^ c) >>> 0, 0x27d4eb2f) >>> 0;
}

function packCarrierInto(
  dst: Uint32Array,
  o: number,
  bitsLo: number,
  bitsHi: number,
  trit: number,
  idx: number,
  key: number,
): void {
  const lo = (bitsLo ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
  const hi = (bitsHi ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
  const parity = (lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff;
  const a = lo & MANTISSA;
  const b = ((lo >>> 23) | ((hi & 0x3fff) << 9)) >>> 0;
  const c = ((hi >>> 14) | ((trit & 3) << 10) | (parity << 12)) >>> 0;
  dst[o] = (PREFIX | a) >>> 0;
  dst[o + 1] = (PREFIX | b) >>> 0;
  dst[o + 2] = (PREFIX | c) >>> 0;
  dst[o + 3] = arxMac32(a, b, c, idx, key);
}

function carrierDefectWords(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  trit: number,
  idx: number,
  key: number,
): number {
  const a = p0 & MANTISSA;
  const b = p1 & MANTISSA;
  const c = p2 & MANTISSA;
  const lo = (a | (b << 23)) >>> 0;
  const hi = ((b >>> 9) | ((c & 1023) << 14)) >>> 0;
  return (
    ((p0 & ~MANTISSA) ^ PREFIX) |
    ((p1 & ~MANTISSA) ^ PREFIX) |
    ((p2 & ~MANTISSA) ^ PREFIX) |
    (((c >>> 10) & 3) ^ (trit & 3)) |
    ((c >>> 12) ^ ((lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff)) |
    (p3 ^ arxMac32(a, b, c, idx, key))
  ) | 0;
}

function isZero32(acc: number): number {
  return (((acc | -acc) >>> 31) ^ 1) >>> 0;
}

function extractCarrierLo(p0: number, p1: number, idx: number): number {
  const a = p0 & MANTISSA;
  const b = p1 & MANTISSA;
  return ((a | (b << 23)) ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
}

function extractCarrierHi(p1: number, p2: number, idx: number): number {
  const b = p1 & MANTISSA;
  const c = p2 & MANTISSA;
  return (((b >>> 9) | ((c & 1023) << 14)) ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
}

function unpackVerifiedCarriers(particles: Uint32Array, nbytes: number, count: number): Uint8Array {
  const out = new Uint8Array(nbytes);
  const full = Math.floor(nbytes / 7);
  for (let i = 0; i < count; i++) {
    const o = i << 2;
    const p0 = particles[o];
    const p1 = particles[o + 1];
    const p2 = particles[o + 2];
    const lo = extractCarrierLo(p0, p1, i);
    const hi = extractCarrierHi(p1, p2, i);
    const off = 7 * i;
    if (i < full) {
      out[off] = lo & 0xff;
      out[off + 1] = (lo >>> 8) & 0xff;
      out[off + 2] = (lo >>> 16) & 0xff;
      out[off + 3] = (lo >>> 24) & 0xff;
      out[off + 4] = hi & 0xff;
      out[off + 5] = (hi >>> 8) & 0xff;
      out[off + 6] = (hi >>> 16) & 0xff;
    } else {
      const gLen = nbytes - off;
      for (let k = 0; k < gLen; k++) {
        out[off + k] = k < 4 ? ((lo >>> (k * 8)) & 0xff) : ((hi >>> ((k - 4) * 8)) & 0xff);
      }
    }
  }
  return out;
}

function sipPrf3(
  k0l: number, k0h: number, k1l: number, k1h: number,
  w0l: number, w0h: number,
  w1l: number, w1h: number,
  w2l: number, w2h: number,
): [number, number] {
  let v0l = (k0l ^ 0x70736575) >>> 0, v0h = (k0h ^ 0x736f6d65) >>> 0;
  let v1l = (k1l ^ 0x6e646f6d) >>> 0, v1h = (k1h ^ 0x646f7261) >>> 0;
  let v2l = (k0l ^ 0x6e657261) >>> 0, v2h = (k0h ^ 0x6c796765) >>> 0;
  let v3l = (k1l ^ 0x79746573) >>> 0, v3h = (k1h ^ 0x74656462) >>> 0;
  let t = 0, u = 0;
  for (let w = 0; w < 4; w++) {
    let ml = 0, mh = 0;
    if (w === 0) { ml = w0l; mh = w0h; }
    else if (w === 1) { ml = w1l; mh = w1h; }
    else if (w === 2) { ml = w2l; mh = w2h; }
    else { ml = 0; mh = 0x18000000; }
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    for (let r = 0; r < 2; r++) {
      t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
      t = v0l; v0l = v0h; v0h = t;
      t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
      t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
      t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
      t = v2l; v2l = v2h; v2h = t;
    }
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  }
  v2l = (v2l ^ 0xff) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  return [(v0l ^ v1l ^ v2l ^ v3l) >>> 0, (v0h ^ v1h ^ v2h ^ v3h) >>> 0];
}

function sipPrf4(
  k0l: number, k0h: number, k1l: number, k1h: number,
  w0l: number, w0h: number,
  w1l: number, w1h: number,
  w2l: number, w2h: number,
  w3l: number, w3h: number,
): [number, number] {
  let v0l = (k0l ^ 0x70736575) >>> 0, v0h = (k0h ^ 0x736f6d65) >>> 0;
  let v1l = (k1l ^ 0x6e646f6d) >>> 0, v1h = (k1h ^ 0x646f7261) >>> 0;
  let v2l = (k0l ^ 0x6e657261) >>> 0, v2h = (k0h ^ 0x6c796765) >>> 0;
  let v3l = (k1l ^ 0x79746573) >>> 0, v3h = (k1h ^ 0x74656462) >>> 0;
  let t = 0, u = 0;
  for (let w = 0; w < 5; w++) {
    let ml = 0, mh = 0;
    if (w === 0) { ml = w0l; mh = w0h; }
    else if (w === 1) { ml = w1l; mh = w1h; }
    else if (w === 2) { ml = w2l; mh = w2h; }
    else if (w === 3) { ml = w3l; mh = w3h; }
    else { ml = 0; mh = 0x20000000; }
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    for (let r = 0; r < 2; r++) {
      t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
      t = v0l; v0l = v0h; v0h = t;
      t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
      t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
      t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
      t = v2l; v2l = v2h; v2h = t;
    }
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  }
  v2l = (v2l ^ 0xff) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  return [(v0l ^ v1l ^ v2l ^ v3l) >>> 0, (v0h ^ v1h ^ v2h ^ v3h) >>> 0];
}

function sipTermInto(
  t0l: number, t0h: number,
  t1l: number, t1h: number,
  t2l: number, t2h: number,
  t3l: number, t3h: number,
  idx: number,
  p0: number, p1: number, p2: number, p3: number,
  out4: Uint32Array,
): void {
  let v0l = t0l, v0h = t0h;
  let v1l = t1l, v1h = t1h;
  let v2l = t2l, v2h = t2h;
  let v3l = t3l, v3h = t3h;
  let t = 0, u = 0;

  for (let w = 0; w < 4; w++) {
    let ml = 0, mh = 0;
    if (w === 0) { ml = idx >>> 0; mh = 0; }
    else if (w === 1) { ml = p0; mh = p1; }
    else if (w === 2) { ml = p2; mh = p3; }
    else { ml = 0; mh = 0x18000000; }
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    for (let r = 0; r < 2; r++) {
      t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
      t = v0l; v0l = v0h; v0h = t;
      t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
      t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
      t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
      t = v2l; v2l = v2h; v2h = t;
    }
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  }

  v2l = (v2l ^ 0xee) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  out4[0] = (v0l ^ v1l ^ v2l ^ v3l) >>> 0;
  out4[1] = (v0h ^ v1h ^ v2h ^ v3h) >>> 0;

  v1l = (v1l ^ 0xdd) >>> 0;
  for (let r = 0; r < 4; r++) {
    t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
    t = v0l; v0l = v0h; v0h = t;
    t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
    t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
    t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
    t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
    t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
    t = v2l; v2l = v2h; v2h = t;
  }
  out4[2] = (v0l ^ v1l ^ v2l ^ v3l) >>> 0;
  out4[3] = (v0h ^ v1h ^ v2h ^ v3h) >>> 0;
}

const SCRATCH_A = new Uint32Array(4);
const SCRATCH_B = new Uint32Array(4);

interface DerivedSealKeys {
  k0l: number; k0h: number;
  k1l: number; k1h: number;
  k2l: number; k2h: number;
  k3l: number; k3h: number;
  t0l: number; t0h: number;
  t1l: number; t1h: number;
  t2l: number; t2h: number;
  t3l: number; t3h: number;
  carrierKey: number;
}

function deriveLocalSealKeys(key: Uint8Array, domain: number): DerivedSealKeys {
  const kv = new DataView(key.buffer, key.byteOffset, 16);
  const rk0l = kv.getUint32(0, true);
  const rk0h = kv.getUint32(4, true);
  const rk1l = kv.getUint32(8, true);
  const rk1h = kv.getUint32(12, true);
  const dom = domain >>> 0;
  const sk0 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4530, 0x4c, dom, 0, 0, 0);
  const sk1 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4531, 0x4c, dom, 0, 0, 0);
  const sk2 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4532, 0x4c, dom, 0, 0, 0);
  const sk3 = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x414e4533, 0x4c, dom, 0, 0, 0);
  const ck = sipPrf3(rk0l, rk0h, rk1l, rk1h, 0x43415252, 0, dom, 0, 0, 0);
  const k0l = sk0[0], k0h = sk0[1];
  const k1l = sk1[0], k1h = sk1[1];
  return {
    k0l, k0h, k1l, k1h,
    k2l: sk2[0], k2h: sk2[1],
    k3l: sk3[0], k3h: sk3[1],
    t0l: (k0l ^ 0x70736575) >>> 0, t0h: (k0h ^ 0x736f6d65) >>> 0,
    t1l: (k1l ^ 0x6e646f6d ^ 0xee) >>> 0, t1h: (k1h ^ 0x646f7261) >>> 0,
    t2l: (k0l ^ 0x6e657261) >>> 0, t2h: (k0h ^ 0x6c796765) >>> 0,
    t3l: (k1l ^ 0x79746573) >>> 0, t3h: (k1h ^ 0x74656462) >>> 0,
    carrierKey: ck[0],
  };
}

function makeSealHeader(dk: DerivedSealKeys, nbytes: number, domain: number, epoch: number, sum: SealDigest128): Uint32Array {
  const sumLoL = Number(sum.lo & 0xffffffffn) >>> 0;
  const sumLoH = Number((sum.lo >> 32n) & 0xffffffffn) >>> 0;
  const sumHiL = Number(sum.hi & 0xffffffffn) >>> 0;
  const sumHiH = Number((sum.hi >> 32n) & 0xffffffffn) >>> 0;
  const ep = epoch >>> 0;
  const t0 = sipPrf4(
    (dk.k0l ^ 0x45523031) >>> 0, (dk.k0h ^ 0x48454144) >>> 0,
    dk.k3l, dk.k3h,
    sumLoL, sumLoH, sumHiL, sumHiH,
    nbytes >>> 0, 0, domain >>> 0, ep,
  );
  const t1 = sipPrf4(
    (dk.k2l ^ 0x45523032) >>> 0, (dk.k2h ^ 0x48454144) >>> 0,
    dk.k1l, dk.k1h,
    sumLoL, sumLoH, sumHiL, sumHiH,
    nbytes >>> 0, 0, domain >>> 0, ep,
  );
  const t0l = t0[0], t0h = t0[1];
  const t1l = t1[0], t1h = t1[1];
  const hkey = (dk.carrierKey ^ 0x5345414c) >>> 0;
  const out = new Uint32Array(16);
  packCarrierInto(out, 0, nbytes >>> 0, domain & 0xffffff, 2, 0, hkey);
  packCarrierInto(
    out, 4,
    ((domain >>> 24) | ((ep & 0xffffff) << 8)) >>> 0,
    ((ep >>> 24) | ((t0l & 0xffff) << 8)) & 0xffffff,
    2, 1, hkey,
  );
  packCarrierInto(
    out, 8,
    ((t0l >>> 16) | (t0h << 16)) >>> 0,
    ((t0h >>> 16) | ((t1l & 0xff) << 16)) & 0xffffff,
    2, 2, hkey,
  );
  packCarrierInto(
    out, 12,
    ((t1l >>> 8) | (t1h << 24)) >>> 0,
    (t1h >>> 8) & 0xffffff,
    2, 3, hkey,
  );
  return out;
}

// ── WASM-Accelerated SoftspaceSealVault Backend (Bit-Exact Parity) ───────────

const ACTIVE_OWNER_BY_CORE = new WeakMap<SoftspaceCore, WasmAcceleratedSealVault>();

class WasmAcceleratedSealVault {
  readonly nbytes: number;
  readonly count: number;
  readonly domain: number;
  epoch: number;
  header: Uint32Array;
  particles: Uint32Array;
  sum: SealDigest128;
  traffic = { logicalRead: 0, logicalWritten: 0, carrierRead: 0, carrierWritten: 0 };
  private readonly key: Uint8Array;
  private readonly core: SoftspaceCore;
  private lastWasmPatch: SealPatch | null = null;
  private lastWasmPatchSnap: {
    from: number;
    to: number;
    before: Uint32Array;
    after: Uint32Array;
    deltaLo: bigint;
    deltaHi: bigint;
    entries: Uint32Array;
  } | null = null;
  private localKeys: DerivedSealKeys | null = null;

  private constructor(
    core: SoftspaceCore,
    key: Uint8Array,
    nbytes: number,
    count: number,
    domain: number,
    epoch: number,
    header: Uint32Array,
    particles: Uint32Array,
    sum: SealDigest128,
  ) {
    this.core = core;
    this.key = key.slice();
    this.nbytes = nbytes >>> 0;
    this.count = count >>> 0;
    this.domain = domain >>> 0;
    this.epoch = epoch >>> 0;
    this.header = header;
    this.particles = particles;
    this.sum = sum;
  }

  static create(plain: Uint8Array, domain: number, epoch: number, key: Uint8Array, core: SoftspaceCore): WasmAcceleratedSealVault {
    if (key.length !== 16) throw new RangeError('incremental seal key is 16 bytes');
    if (plain.length <= 0 || plain.length > core.ioCap) throw new RangeError('incremental seal payload size');
    const ok = core.sealInit(plain, domain >>> 0, epoch >>> 0, key);
    if (!ok) throw new Error('softspace_core.wasm refused sealInit');
    const count = core.sealCount();
    const header = core.headerView.slice();
    const particles = core.slabView.slice(0, count * 4);
    const sum = core.sealSum();
    const inst = new WasmAcceleratedSealVault(core, key, plain.length, count, domain, epoch, header, particles, sum);
    inst.traffic.logicalWritten = plain.length;
    inst.traffic.carrierWritten = (count + 4) * 16;
    ACTIVE_OWNER_BY_CORE.set(core, inst);
    return inst;
  }

  static restoreAndRead(
    image: SealedVaultImage,
    key: Uint8Array,
    core: SoftspaceCore,
  ): { vault: WasmAcceleratedSealVault; plain: Uint8Array } | null {
    if (key.length !== 16) return null;
    const nbytes = image.nbytes >>> 0;
    const count = Math.ceil(nbytes / 7);
    if (nbytes === 0 || nbytes > core.ioCap || count > core.slabCapCarriers) return null;
    if (image.header.length !== 16 || image.particles.length !== count * 4) return null;
    const ok = core.sealRestore(image.header, image.particles, nbytes, image.domain >>> 0, image.epoch >>> 0, key);
    if (!ok) {
      ACTIVE_OWNER_BY_CORE.delete(core);
      return null;
    }
    const header = image.header.slice();
    const particles = image.particles.slice();
    const sum = core.sealSum();
    const plain = unpackVerifiedCarriers(particles, nbytes, count);
    const inst = new WasmAcceleratedSealVault(core, key, nbytes, count, image.domain, image.epoch, header, particles, sum);
    inst.traffic.carrierRead = (count + 4) * 16 + count * 16;
    inst.traffic.logicalRead = nbytes;
    ACTIVE_OWNER_BY_CORE.set(core, inst);
    return { vault: inst, plain };
  }

  private keys(): DerivedSealKeys {
    if (!this.localKeys) this.localKeys = deriveLocalSealKeys(this.key, this.domain);
    return this.localKeys;
  }

  private ensureWasmResident(): boolean {
    if (ACTIVE_OWNER_BY_CORE.get(this.core) === this) return true;
    const ok = this.core.sealRestore(this.header, this.particles, this.nbytes, this.domain, this.epoch, this.key);
    if (!ok) {
      ACTIVE_OWNER_BY_CORE.delete(this.core);
      return false;
    }
    this.lastWasmPatch = null;
    ACTIVE_OWNER_BY_CORE.set(this.core, this);
    return true;
  }

  private rangeOk(offset: number, len: number): boolean {
    return Number.isInteger(offset) && Number.isInteger(len) && len > 0 && offset >= 0
      && offset < this.nbytes && len <= this.nbytes - offset;
  }

  sealedImage(): SealedVaultImage {
    return {
      nbytes: this.nbytes,
      domain: this.domain,
      epoch: this.epoch,
      header: this.header.slice(),
      particles: this.particles.slice(),
    };
  }

  carrierWords(i: number): [number, number, number, number] {
    const o = i << 2;
    return [this.particles[o], this.particles[o + 1], this.particles[o + 2], this.particles[o + 3]];
  }

  verify(expectedEpoch: number): boolean {
    const ep = expectedEpoch >>> 0;
    if (this.epoch !== ep) return false;
    this.traffic.carrierRead += (this.count + 4) * 16;
    if (ACTIVE_OWNER_BY_CORE.get(this.core) === this) {
      // Mirror current JS-side header & particles into WASM linear memory so any external in-place
      // alteration to `vault.particles` or `vault.header` is caught fail-closed.
      this.core.headerView.set(this.header, 0);
      this.core.slabView.set(this.particles, 0);
      return this.core.sealVerify(ep);
    }
    const ok = this.core.sealRestore(this.header, this.particles, this.nbytes, this.domain, ep, this.key);
    if (!ok) {
      ACTIVE_OWNER_BY_CORE.delete(this.core);
      return false;
    }
    const restoredSum = this.core.sealSum();
    if (restoredSum.lo !== this.sum.lo || restoredSum.hi !== this.sum.hi) {
      ACTIVE_OWNER_BY_CORE.delete(this.core);
      return false;
    }
    this.lastWasmPatch = null;
    ACTIVE_OWNER_BY_CORE.set(this.core, this);
    return true;
  }

  read(expectedEpoch: number): Uint8Array | null {
    if (!this.verify(expectedEpoch)) return null;
    const out = unpackVerifiedCarriers(this.particles, this.nbytes, this.count);
    this.traffic.logicalRead += this.nbytes;
    this.traffic.carrierRead += this.count * 16;
    return out;
  }

  readRange(expectedEpoch: number, offset: number, len: number): Uint8Array | null {
    const ep = expectedEpoch >>> 0;
    if (this.epoch !== ep || !this.rangeOk(offset, len)) return null;
    if (len <= this.core.auxCap && ACTIVE_OWNER_BY_CORE.get(this.core) === this) {
      const out = this.core.sealReadRange(ep, offset, len);
      const first = Math.floor(offset / 7);
      const last = Math.floor((offset + len - 1) / 7);
      this.traffic.carrierRead += (last - first + 1 + 4) * 16;
      if (out) this.traffic.logicalRead += len;
      return out;
    }
    const dk = this.keys();
    if (!ctEqualWords(this.header, makeSealHeader(dk, this.nbytes, this.domain, ep, this.sum))) return null;
    const first = Math.floor(offset / 7);
    const last = Math.floor((offset + len - 1) / 7);
    const out = new Uint8Array(len);
    const group = new Uint8Array(7);
    let defects = 0;
    for (let i = first; i <= last; i++) {
      const o = i << 2;
      const p0 = this.particles[o], p1 = this.particles[o + 1], p2 = this.particles[o + 2], p3 = this.particles[o + 3];
      defects |= carrierDefectWords(p0, p1, p2, p3, 0, i, dk.carrierKey);
      const lo = extractCarrierLo(p0, p1, i);
      const hi = extractCarrierHi(p1, p2, i);
      group[0] = lo & 0xff; group[1] = (lo >>> 8) & 0xff; group[2] = (lo >>> 16) & 0xff; group[3] = (lo >>> 24) & 0xff;
      group[4] = hi & 0xff; group[5] = (hi >>> 8) & 0xff; group[6] = (hi >>> 16) & 0xff;
      const base = 7 * i;
      const from = offset > base ? offset - base : 0;
      const to = offset + len < base + 7 ? offset + len - base : 7;
      out.set(group.subarray(from, to), base + from - offset);
    }
    this.traffic.carrierRead += (last - first + 1 + 4) * 16;
    if (isZero32(defects) !== 1) {
      out.fill(0);
      return null;
    }
    this.traffic.logicalRead += len;
    return out;
  }

  commitRange(from: number, to: number, offset: number, data: Uint8Array): SealPatch | null {
    const len = data.length;
    const fromEp = from >>> 0;
    const toEp = to >>> 0;
    if (this.epoch !== fromEp || !this.rangeOk(offset, len)) return null;
    const first = Math.floor(offset / 7);
    const last = Math.floor((offset + len - 1) / 7);
    const maxTouched = last - first + 1;

    if (len <= this.core.ioCap && maxTouched <= this.core.patchCap && this.ensureWasmResident()) {
      const before = this.header.slice();
      if (!this.core.sealCommitRange(fromEp, toEp, offset, data)) return null;
      const patchCount = this.core.sealPatchCount();
      const pv = this.core.patchView;
      const sv = this.core.slabView;
      const entries: SealPatchEntry[] = new Array(patchCount);
      for (let i = 0; i < patchCount; i++) {
        const po = i * 5;
        const idx = pv[po] >>> 0;
        entries[i] = {
          index: idx,
          x: [pv[po + 1] >>> 0, pv[po + 2] >>> 0, pv[po + 3] >>> 0, pv[po + 4] >>> 0],
        };
        const so = idx << 2;
        this.particles[so] = sv[so];
        this.particles[so + 1] = sv[so + 1];
        this.particles[so + 2] = sv[so + 2];
        this.particles[so + 3] = sv[so + 3];
      }
      const delta = this.core.sealDelta();
      this.sum = this.core.sealSum();
      this.epoch = this.core.sealEpoch();
      this.header = this.core.headerView.slice();
      this.traffic.carrierRead += (maxTouched + 4) * 16;
      this.traffic.logicalWritten += len;
      this.traffic.carrierWritten += (patchCount + 4) * 16;
      const patch: SealPatch = {
        before,
        after: this.header.slice(),
        entries,
        nbytes: this.nbytes,
        delta,
        domain: this.domain,
        from: fromEp,
        to: this.epoch,
      };
      this.lastWasmPatch = patch;
      const snapEntries = new Uint32Array(entries.length * 5);
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const o = i * 5;
        snapEntries[o] = e.index >>> 0;
        snapEntries[o + 1] = e.x[0] >>> 0;
        snapEntries[o + 2] = e.x[1] >>> 0;
        snapEntries[o + 3] = e.x[2] >>> 0;
        snapEntries[o + 4] = e.x[3] >>> 0;
      }
      this.lastWasmPatchSnap = {
        from: patch.from,
        to: patch.to,
        before: patch.before.slice(),
        after: patch.after.slice(),
        deltaLo: patch.delta.lo,
        deltaHi: patch.delta.hi,
        entries: snapEntries,
      };
      return patch;
    }

    // Transparent split-u32 JS fallback for single commits exceeding WASM patchCap.
    const dk = this.keys();
    if (!ctEqualWords(this.header, makeSealHeader(dk, this.nbytes, this.domain, fromEp, this.sum))) return null;
    let defects = 0;
    for (let i = first; i <= last; i++) {
      const o = i << 2;
      defects |= carrierDefectWords(this.particles[o], this.particles[o + 1], this.particles[o + 2], this.particles[o + 3], 0, i, dk.carrierKey);
    }
    if (isZero32(defects) !== 1) return null;
    const before = this.header.slice();
    const delta: SealDigest128 = { lo: 0n, hi: 0n };
    const entries: SealPatchEntry[] = [];
    const group = new Uint8Array(7);
    for (let i = first; i <= last; i++) {
      const o = i << 2;
      const o0 = this.particles[o], o1 = this.particles[o + 1], o2 = this.particles[o + 2], o3 = this.particles[o + 3];
      const beforeLo = extractCarrierLo(o0, o1, i);
      const beforeHi = extractCarrierHi(o1, o2, i);
      group[0] = beforeLo & 0xff; group[1] = (beforeLo >>> 8) & 0xff; group[2] = (beforeLo >>> 16) & 0xff; group[3] = (beforeLo >>> 24) & 0xff;
      group[4] = beforeHi & 0xff; group[5] = (beforeHi >>> 8) & 0xff; group[6] = (beforeHi >>> 16) & 0xff;
      const base = 7 * i;
      const lo = offset > base ? offset - base : 0;
      const hi = offset + len < base + 7 ? offset + len - base : 7;
      group.set(data.subarray(base + lo - offset, base + hi - offset), lo);
      const bitsLo = (group[0] | (group[1] << 8) | (group[2] << 16) | (group[3] << 24)) >>> 0;
      const bitsHi = (group[4] | (group[5] << 8) | (group[6] << 16)) >>> 0;
      if (bitsLo !== beforeLo || bitsHi !== beforeHi) {
        sipTermInto(dk.t0l, dk.t0h, dk.t1l, dk.t1h, dk.t2l, dk.t2h, dk.t3l, dk.t3h, i, o0, o1, o2, o3, SCRATCH_A);
        packCarrierInto(this.particles, o, bitsLo, bitsHi, 0, i, dk.carrierKey);
        const n0 = this.particles[o], n1 = this.particles[o + 1], n2 = this.particles[o + 2], n3 = this.particles[o + 3];
        sipTermInto(dk.t0l, dk.t0h, dk.t1l, dk.t1h, dk.t2l, dk.t2h, dk.t3l, dk.t3h, i, n0, n1, n2, n3, SCRATCH_B);
        delta.lo = (delta.lo + u64FromHalves(SCRATCH_B[0], SCRATCH_B[1]) - u64FromHalves(SCRATCH_A[0], SCRATCH_A[1])) & MASK64;
        delta.hi = (delta.hi + u64FromHalves(SCRATCH_B[2], SCRATCH_B[3]) - u64FromHalves(SCRATCH_A[2], SCRATCH_A[3])) & MASK64;
        entries.push({ index: i, x: [(o0 ^ n0) >>> 0, (o1 ^ n1) >>> 0, (o2 ^ n2) >>> 0, (o3 ^ n3) >>> 0] });
      }
    }
    this.sum = { lo: (this.sum.lo + delta.lo) & MASK64, hi: (this.sum.hi + delta.hi) & MASK64 };
    this.epoch = toEp;
    this.header = makeSealHeader(dk, this.nbytes, this.domain, this.epoch, this.sum);
    this.traffic.carrierRead += (maxTouched + 4) * 16;
    this.traffic.logicalWritten += len;
    this.traffic.carrierWritten += (entries.length + 4) * 16;
    ACTIVE_OWNER_BY_CORE.delete(this.core);
    this.lastWasmPatch = null;
    return { before, after: this.header.slice(), entries, nbytes: this.nbytes, delta, domain: this.domain, from: fromEp, to: this.epoch };
  }

  commit(from: number, to: number, data: Uint8Array): SealPatch | null {
    if (data.length !== this.nbytes) return null;
    return this.commitRange(from, to, 0, data);
  }

  togglePatch(p: SealPatch): boolean {
    if (p.nbytes !== this.nbytes || p.domain !== this.domain) return false;
    // Fast path: only when toggling the exact, unmutated most recent WASM patch in-place.
    if (ACTIVE_OWNER_BY_CORE.get(this.core) === this && this.lastWasmPatch === p && this.lastWasmPatchSnap !== null) {
      const snap = this.lastWasmPatchSnap;
      let intact =
        p.from === snap.from &&
        p.to === snap.to &&
        p.delta.lo === snap.deltaLo &&
        p.delta.hi === snap.deltaHi &&
        ctEqualWords(p.before, snap.before) &&
        ctEqualWords(p.after, snap.after) &&
        p.entries.length * 5 === snap.entries.length;
      if (intact) {
        for (let j = 0; j < p.entries.length; j++) {
          const e = p.entries[j];
          const o = j * 5;
          if (
            (e.index >>> 0) !== snap.entries[o] ||
            (e.x[0] >>> 0) !== snap.entries[o + 1] ||
            (e.x[1] >>> 0) !== snap.entries[o + 2] ||
            (e.x[2] >>> 0) !== snap.entries[o + 3] ||
            (e.x[3] >>> 0) !== snap.entries[o + 4]
          ) {
            intact = false;
            break;
          }
        }
      }
      if (intact) {
        if (!this.core.sealPatchToggle()) return false;
        const sv = this.core.slabView;
        for (let j = 0; j < p.entries.length; j++) {
          const o = p.entries[j].index << 2;
          this.particles[o] = sv[o];
          this.particles[o + 1] = sv[o + 1];
          this.particles[o + 2] = sv[o + 2];
          this.particles[o + 3] = sv[o + 3];
        }
        this.sum = this.core.sealSum();
        this.epoch = this.core.sealEpoch();
        this.header = this.core.headerView.slice();
        this.traffic.carrierRead += (p.entries.length * 2 + 4) * 16;
        this.traffic.carrierWritten += (p.entries.length + 4) * 16;
        return true;
      }
      // Patch object was mutated in-place: invalidate fast path and fail closed via full validator.
      this.lastWasmPatch = null;
      this.lastWasmPatchSnap = null;
    }

    // O(entries) split-u32 involutory patch toggle (supports arbitrary multi-patch undo/redo).
    let target: Uint32Array;
    let epoch: number;
    let forward: boolean;
    if (this.epoch === p.from && ctEqualWords(this.header, p.before)) {
      target = p.after; epoch = p.to; forward = true;
    } else if (this.epoch === p.to && ctEqualWords(this.header, p.after)) {
      target = p.before; epoch = p.from; forward = false;
    } else {
      return false;
    }
    const dk = this.keys();
    if (!ctEqualWords(this.header, makeSealHeader(dk, this.nbytes, this.domain, this.epoch, this.sum))) return false;
    const sign = forward ? 1n : -1n;
    const nextSum: SealDigest128 = {
      lo: (this.sum.lo + sign * p.delta.lo) & MASK64,
      hi: (this.sum.hi + sign * p.delta.hi) & MASK64,
    };
    const headerOk = ctEqualWords(makeSealHeader(dk, this.nbytes, this.domain, epoch, nextSum), target);
    const particles = this.particles;
    let lo = 0n;
    let hi = 0n;
    let valid = true;
    const fresh = new Uint32Array(p.entries.length * 4);
    for (let j = 0; j < p.entries.length; j++) {
      const i = p.entries[j].index;
      if (!Number.isInteger(i) || i < 0 || i >= this.count || (j > 0 && i <= p.entries[j - 1].index)) {
        valid = false;
        continue;
      }
      const o = i << 2;
      const old0 = particles[o], old1 = particles[o + 1], old2 = particles[o + 2], old3 = particles[o + 3];
      const x = p.entries[j].x;
      const n0 = (old0 ^ x[0]) >>> 0;
      const n1 = (old1 ^ x[1]) >>> 0;
      const n2 = (old2 ^ x[2]) >>> 0;
      const n3 = (old3 ^ x[3]) >>> 0;
      const def = carrierDefectWords(old0, old1, old2, old3, 0, i, dk.carrierKey)
        | carrierDefectWords(n0, n1, n2, n3, 0, i, dk.carrierKey);
      if (isZero32(def) !== 1) valid = false;
      sipTermInto(dk.t0l, dk.t0h, dk.t1l, dk.t1h, dk.t2l, dk.t2h, dk.t3l, dk.t3h, i, old0, old1, old2, old3, SCRATCH_A);
      sipTermInto(dk.t0l, dk.t0h, dk.t1l, dk.t1h, dk.t2l, dk.t2h, dk.t3l, dk.t3h, i, n0, n1, n2, n3, SCRATCH_B);
      lo += u64FromHalves(SCRATCH_B[0], SCRATCH_B[1]) - u64FromHalves(SCRATCH_A[0], SCRATCH_A[1]);
      hi += u64FromHalves(SCRATCH_B[2], SCRATCH_B[3]) - u64FromHalves(SCRATCH_A[2], SCRATCH_A[3]);
      const fo = j << 2;
      fresh[fo] = n0; fresh[fo + 1] = n1; fresh[fo + 2] = n2; fresh[fo + 3] = n3;
    }
    const deltaOk = (lo & MASK64) === ((sign * p.delta.lo) & MASK64) && (hi & MASK64) === ((sign * p.delta.hi) & MASK64);
    if (!valid || !deltaOk || !headerOk) return false;
    for (let j = 0; j < p.entries.length; j++) {
      const o = p.entries[j].index << 2;
      const fo = j << 2;
      particles[o] = fresh[fo];
      particles[o + 1] = fresh[fo + 1];
      particles[o + 2] = fresh[fo + 2];
      particles[o + 3] = fresh[fo + 3];
    }
    this.sum = nextSum;
    this.epoch = epoch;
    this.header = target.slice();
    this.traffic.carrierRead += (p.entries.length * 2 + 4) * 16;
    this.traffic.carrierWritten += (p.entries.length + 4) * 16;
    if (ACTIVE_OWNER_BY_CORE.get(this.core) === this) {
      ACTIVE_OWNER_BY_CORE.delete(this.core);
    }
    this.lastWasmPatch = null;
    return true;
  }
}

Object.setPrototypeOf(WasmAcceleratedSealVault.prototype, SoftspaceSealVault.prototype);

export class OverlayVaultFull extends Error {
  constructor(readonly needBytes: number, readonly freeBytes: number) {
    super(`the overlay slab has ${freeBytes} B free and the record needs ${needBytes} B`);
  }
}

interface Slot {
  offset: number;
  length: number;
  kind: SlabKind;
  id: string;
  text: string;
}

/** One change of the overlay: the seal patches it made, in order, and what they cost. */
export interface OverlayTransaction {
  readonly patches: readonly SealPatch[];
  readonly fromEpoch: number;
  readonly toEpoch: number;
  /** Carriers the patches rewrote (header carriers not counted). */
  readonly touchedCarriers: number;
  /** Indices of those carriers, ascending, without repeats. */
  readonly carrierIndices: readonly number[];
  /** Plain bytes the transaction wrote into the slab. */
  readonly bytes: number;
  /** Index changes, for undo and redo. */
  readonly added: readonly Slot[];
  readonly retired: readonly Slot[];
  readonly headerBefore: Uint8Array;
  readonly headerAfter: Uint8Array;
}

const keyOf = (kind: SlabKind, id: string): string => `${SLAB_KINDS.indexOf(kind)}\u0000${id}`;

function readHeader(plain: Uint8Array): { used: number; live: number; total: number } | null {
  if (plain.length < OVERLAY_HEADER_BYTES) return null;
  const dv = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) !== OVERLAY_VAULT_VERSION) return null;
  const used = dv.getUint32(8, true);
  if (used < OVERLAY_HEADER_BYTES || used > plain.length) return null;
  return { used, live: dv.getUint32(12, true), total: dv.getUint32(16, true) };
}

function headerBytes(used: number, live: number, total: number): Uint8Array {
  const h = new Uint8Array(OVERLAY_HEADER_BYTES);
  const dv = new DataView(h.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, OVERLAY_VAULT_VERSION, true);
  dv.setUint32(8, used, true);
  dv.setUint32(12, live, true);
  dv.setUint32(16, total, true);
  return h;
}

function encodeRecord(kind: SlabKind, id: string, text: string): Uint8Array {
  const idBytes = ENC.encode(id);
  const valBytes = ENC.encode(text);
  if (idBytes.length > 0xffff) throw new RangeError('overlay record id is too long');
  const out = new Uint8Array(8 + idBytes.length + valBytes.length);
  const dv = new DataView(out.buffer);
  out[0] = LIVE;
  out[1] = SLAB_KINDS.indexOf(kind);
  dv.setUint16(2, idBytes.length, true);
  dv.setUint32(4, valBytes.length, true);
  out.set(idBytes, 8);
  out.set(valBytes, 8 + idBytes.length);
  return out;
}

export class SovereignOverlayVault {
  private plain: Uint8Array;
  private readonly index = new Map<string, Slot>();
  private used: number;
  private live: number;
  private total: number;
  readonly accelBackend: 'wasm' | 'js-fallback';

  private constructor(
    readonly vault: SoftspaceSealVault,
    plain: Uint8Array,
    slots: Slot[],
    h: { used: number; live: number; total: number },
    accelBackend: 'wasm' | 'js-fallback',
  ) {
    this.plain = plain;
    this.used = h.used;
    this.live = h.live;
    this.total = h.total;
    this.accelBackend = accelBackend;
    for (const s of slots) this.index.set(keyOf(s.kind, s.id), s);
  }

  /** A new, empty overlay slab of `capacity` plain bytes, sealed under `key` at epoch 1. */
  static create(
    key: Uint8Array,
    capacity: number = OVERLAY_DEFAULT_CAPACITY,
    opts?: OverlayVaultAccelOptions,
  ): SovereignOverlayVault {
    if (!Number.isInteger(capacity) || capacity < OVERLAY_HEADER_BYTES + 64) throw new RangeError('overlay slab capacity');
    const plain = new Uint8Array(capacity);
    plain.set(headerBytes(OVERLAY_HEADER_BYTES, 0, 0), 0);
    const core = resolveCoreForCapacity(capacity, opts);
    if (core) {
      const wasmVault = WasmAcceleratedSealVault.create(plain, OVERLAY_VAULT_DOMAIN, 1, key, core);
      return new SovereignOverlayVault(
        wasmVault as unknown as SoftspaceSealVault,
        plain,
        [],
        { used: OVERLAY_HEADER_BYTES, live: 0, total: 0 },
        'wasm',
      );
    }
    return new SovereignOverlayVault(
      new SoftspaceSealVault(plain, OVERLAY_VAULT_DOMAIN, 1, key),
      plain,
      [],
      { used: OVERLAY_HEADER_BYTES, live: 0, total: 0 },
      'js-fallback',
    );
  }

  /**
   * The overlay vault of a sealed image, or null: the image passes the seal's full audit under the key
   * and its slab parses as a well-formed log (every record inside the used region, every text valid
   * UTF-8, the header's counts the ones the log has). Anything else is refused whole.
   */
  static restore(
    image: SealedVaultImage,
    key: Uint8Array,
    opts?: OverlayVaultAccelOptions,
  ): SovereignOverlayVault | null {
    if (image.domain !== OVERLAY_VAULT_DOMAIN) return null;
    let vault: SoftspaceSealVault | null = null;
    let plain: Uint8Array | null = null;
    let accelBackend: 'wasm' | 'js-fallback' = 'js-fallback';

    const core = resolveCoreForCapacity(image.nbytes, opts);
    if (core) {
      const restored = WasmAcceleratedSealVault.restoreAndRead(image, key, core);
      if (!restored) return null;
      vault = restored.vault as unknown as SoftspaceSealVault;
      plain = restored.plain;
      accelBackend = 'wasm';
    } else {
      vault = SoftspaceSealVault.restore(image, key);
      if (!vault) return null;
      plain = vault.read(vault.epoch);
      if (!plain) return null;
    }

    const h = readHeader(plain);
    if (!h) return null;
    const slots: Slot[] = [];
    const seenKeys = new Set<string>();
    let live = 0;
    let total = 0;
    let at = OVERLAY_HEADER_BYTES;
    const dv = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
    try {
      while (at < h.used) {
        if (at + 8 > h.used) return null;
        const state = plain[at];
        const kind = SLAB_KINDS[plain[at + 1]];
        const idLen = dv.getUint16(at + 2, true);
        const valLen = dv.getUint32(at + 4, true);
        const length = 8 + idLen + valLen;
        if ((state !== LIVE && state !== RETIRED) || kind === undefined || at + length > h.used) return null;
        total++;
        if (state === LIVE) {
          const id = DEC.decode(plain.subarray(at + 8, at + 8 + idLen));
          const text = DEC.decode(plain.subarray(at + 8 + idLen, at + length));
          const k = keyOf(kind, id);
          if (seenKeys.has(k)) return null; // one live record per key
          seenKeys.add(k);
          slots.push({ offset: at, length, kind, id, text });
          live++;
        }
        at += length;
      }
    } catch {
      return null;
    }
    if (at !== h.used || live !== h.live || total !== h.total) return null;
    for (let i = h.used; i < plain.length; i++) if (plain[i] !== 0) return null; // the free region is blank
    return new SovereignOverlayVault(vault, plain, slots, h, accelBackend);
  }

  get epoch(): number {
    return this.vault.epoch;
  }

  get stats(): { capacity: number; used: number; free: number; live: number; total: number; carriers: number } {
    return { capacity: this.plain.length, used: this.used, free: this.plain.length - this.used, live: this.live, total: this.total, carriers: this.vault.count };
  }

  /** Full cryptographic audit of the underlying incremental-seal vault at its current epoch. */
  verify(): boolean {
    return this.vault.verify(this.vault.epoch);
  }

  /** The live records in the order they were written. */
  records(): { kind: SlabKind; id: string; text: string }[] {
    return [...this.index.values()].sort((a, b) => a.offset - b.offset).map(({ kind, id, text }) => ({ kind, id, text }));
  }

  get(kind: SlabKind, id: string): string | null {
    return this.index.get(keyOf(kind, id))?.text ?? null;
  }

  private commitBytes(patches: SealPatch[], offset: number, data: Uint8Array): void {
    const p = this.vault.commitRange(this.vault.epoch, this.vault.epoch + 1, offset, data);
    if (!p) throw new Error('the overlay vault refused a commit: its seal does not hold');
    patches.push(p);
  }

  private transact(retire: Slot | undefined, add: { kind: SlabKind; id: string; text: string } | undefined): OverlayTransaction {
    const fromEpoch = this.vault.epoch;
    const headerBefore = this.plain.slice(0, OVERLAY_HEADER_BYTES);
    const record = add ? encodeRecord(add.kind, add.id, add.text) : null;
    if (record && this.used + record.length > this.plain.length) throw new OverlayVaultFull(record.length, this.plain.length - this.used);
    const patches: SealPatch[] = [];
    const added: Slot[] = [];
    const retired: Slot[] = [];
    let bytes = 0;
    try {
      if (retire) {
        this.commitBytes(patches, retire.offset, Uint8Array.of(RETIRED));
        bytes += 1;
        retired.push(retire);
      }
      let used = this.used;
      if (record && add) {
        this.commitBytes(patches, used, record);
        bytes += record.length;
        added.push({ offset: used, length: record.length, kind: add.kind, id: add.id, text: add.text });
        used += record.length;
      }
      const headerAfter = headerBytes(used, this.live + added.length - retired.length, this.total + added.length);
      this.commitBytes(patches, 0, headerAfter);
      bytes += OVERLAY_HEADER_BYTES;
      const tx: OverlayTransaction = {
        patches, fromEpoch, toEpoch: this.vault.epoch, bytes, added, retired, headerBefore, headerAfter,
        ...carriersOf(patches),
      };
      this.settle(tx, true, record);
      return tx;
    } catch (err) {
      // No partial transaction: what was committed is taken back, last patch first
      for (let i = patches.length - 1; i >= 0; i--) this.vault.togglePatch(patches[i]);
      throw err;
    }
  }

  /** Brings the plain mirror and the index to the state after (forward) or before a transaction. */
  private settle(tx: OverlayTransaction, forward: boolean, preEncodedRecord?: Uint8Array | null): void {
    for (const s of tx.retired) {
      this.plain[s.offset] = forward ? RETIRED : LIVE;
      if (forward) this.index.delete(keyOf(s.kind, s.id));
    }
    for (let idx = 0; idx < tx.added.length; idx++) {
      const s = tx.added[idx];
      if (forward) {
        const rec = idx === 0 && preEncodedRecord ? preEncodedRecord : encodeRecord(s.kind, s.id, s.text);
        this.plain.set(rec, s.offset);
        this.index.set(keyOf(s.kind, s.id), s);
      } else {
        this.plain.fill(0, s.offset, s.offset + s.length);
        this.index.delete(keyOf(s.kind, s.id));
      }
    }
    if (!forward) for (const s of tx.retired) this.index.set(keyOf(s.kind, s.id), s);
    const h = forward ? tx.headerAfter : tx.headerBefore;
    this.plain.set(h, 0);
    const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    this.used = dv.getUint32(8, true);
    this.live = dv.getUint32(12, true);
    this.total = dv.getUint32(16, true);
  }

  /** Writes a record, or does nothing when the live record under that key already has this text. */
  put(kind: SlabKind, id: string, text: string): OverlayTransaction | null {
    const held = this.index.get(keyOf(kind, id));
    if (held && held.text === text) return null;
    return this.transact(held, { kind, id, text });
  }

  /** Retires the live record under a key, or does nothing when there is none. */
  remove(kind: SlabKind, id: string): OverlayTransaction | null {
    const held = this.index.get(keyOf(kind, id));
    return held ? this.transact(held, undefined) : null;
  }

  /** Takes a transaction back exactly. It must be the last one applied. */
  undo(tx: OverlayTransaction): boolean {
    if (this.vault.epoch !== tx.toEpoch) return false;
    for (let i = tx.patches.length - 1; i >= 0; i--) {
      if (!this.vault.togglePatch(tx.patches[i])) {
        for (let j = i + 1; j < tx.patches.length; j++) this.vault.togglePatch(tx.patches[j]);
        return false;
      }
    }
    this.settle(tx, false);
    return true;
  }

  /** Applies again a transaction that was taken back. */
  redo(tx: OverlayTransaction): boolean {
    if (this.vault.epoch !== tx.fromEpoch) return false;
    for (let i = 0; i < tx.patches.length; i++) {
      if (!this.vault.togglePatch(tx.patches[i])) {
        for (let j = i - 1; j >= 0; j--) this.vault.togglePatch(tx.patches[j]);
        return false;
      }
    }
    this.settle(tx, true);
    return true;
  }

  /**
   * Brings the slab to an overlay: the personal state and each record are written only where their text
   * differs from what the slab holds, and records the overlay no longer has are retired. Returns the
   * transactions made (none when the overlay is already what the slab holds).
   */
  applyOverlay(overlay: SovereignOverlay): OverlayTransaction[] {
    const made: OverlayTransaction[] = [];
    const wanted = new Set<string>();
    const note = (kind: SlabKind, id: string, text: string) => {
      wanted.add(keyOf(kind, id));
      const tx = this.put(kind, id, text);
      if (tx) made.push(tx);
    };
    note('personal', '', stableStringify(overlay.personal));
    for (const r of overlay.records) note(r.kind, r.id, stableStringify({ revises: r.revises, value: r.value }));
    for (const s of [...this.index.values()]) {
      if (wanted.has(keyOf(s.kind, s.id))) continue;
      const tx = this.remove(s.kind, s.id);
      if (tx) made.push(tx);
    }
    return made;
  }

  /** The overlay the slab holds: records grouped by kind, in the order they were written; null when empty. */
  readOverlay(): SovereignOverlay | null {
    const personalText = this.get('personal', '');
    if (personalText === null) return null;
    const records: OverlayRecord[] = [];
    const live = this.records();
    for (const kind of OVERLAY_RECORD_KINDS) {
      for (const r of live) {
        if (r.kind !== kind) continue;
        const env = JSON.parse(r.text) as { revises: string | null; value: unknown };
        records.push({ kind, id: r.id, revises: env.revises, value: env.value });
      }
    }
    const overlay = { schema: SOVEREIGN_OVERLAY_SCHEMA, personal: JSON.parse(personalText) as SovereignPersonalState, records } as SovereignOverlay;
    return isSovereignOverlay(overlay) ? overlay : null;
  }

  /**
   * A new vault that holds the live records only, with room for `needBytes` more (the capacity doubles
   * until it does). O(n): this is what a full slab costs, once.
   */
  compact(key: Uint8Array, needBytes = 0, opts?: OverlayVaultAccelOptions): SovereignOverlayVault {
    const live = this.records();
    const encoded = live.map((r) => ({ r, bytes: encodeRecord(r.kind, r.id, r.text) }));
    const size = encoded.reduce((n, item) => n + item.bytes.length, OVERLAY_HEADER_BYTES);
    let capacity = this.plain.length;
    while (size + needBytes > capacity * 0.75) capacity *= 2;
    const plain = new Uint8Array(capacity);
    const slots: Slot[] = [];
    let at = OVERLAY_HEADER_BYTES;
    for (const { r, bytes } of encoded) {
      plain.set(bytes, at);
      slots.push({ offset: at, length: bytes.length, kind: r.kind, id: r.id, text: r.text });
      at += bytes.length;
    }
    plain.set(headerBytes(at, live.length, live.length), 0);
    const effectiveOpts: OverlayVaultAccelOptions | undefined =
      opts ?? (this.accelBackend === 'js-fallback' ? { forceJsFallback: true } : undefined);
    const core = resolveCoreForCapacity(capacity, effectiveOpts);
    if (core) {
      const wasmVault = WasmAcceleratedSealVault.create(plain, OVERLAY_VAULT_DOMAIN, this.vault.epoch + 1, key, core);
      return new SovereignOverlayVault(
        wasmVault as unknown as SoftspaceSealVault,
        plain,
        slots,
        { used: at, live: live.length, total: live.length },
        'wasm',
      );
    }
    const vault = new SoftspaceSealVault(plain, OVERLAY_VAULT_DOMAIN, this.vault.epoch + 1, key);
    return new SovereignOverlayVault(vault, plain, slots, { used: at, live: live.length, total: live.length }, 'js-fallback');
  }
}

function carriersOf(patches: readonly SealPatch[]): { touchedCarriers: number; carrierIndices: number[] } {
  const seen = new Set<number>();
  for (const p of patches) for (const e of p.entries) seen.add(e.index);
  const carrierIndices = [...seen].sort((a, b) => a - b);
  return { touchedCarriers: carrierIndices.length, carrierIndices };
}
