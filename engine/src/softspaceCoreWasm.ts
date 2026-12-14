// softspaceCoreWasm.ts — Zero-GC TypeScript/ESM bindings for freestanding softspace_core.wasm
//
// Operates directly on persistent Uint8Array / Uint32Array views over WASM linear memory
// (0 imports, static slabs, zero per-call GC churn), with transparent pure-JS fallback
// when WebAssembly is unavailable or disabled. Works in both Node and Browser ESM.

export const SS_CORE_IO_CAP = 1048576;
export const SS_CORE_AUX_CAP = 1048576;
export const SS_CORE_SLAB_MAX_CARRIERS = 150000;
export const SS_CORE_PATCH_MAX_ENTRIES = 16384;
export const SS_CORE_FRAME_CAP = 1024;
export const SS_CORE_KEY_CAP = 64;

export const SS_CORE_DAAT20_BYTES = 20;
export const SS_CORE_HWM1_SL2_BYTES = 88;
export const SS_CORE_ORACLE160_BYTES = 160;
export const SS_CORE_SSZ2_728_BYTES = 728;
export const SS_CORE_SL2_PRIME = 65521;

export const SS_CORE_N3A_BASE = 0;
export const SS_CORE_N3A_PROPOSED = 1;
export const SS_CORE_N3A_VERIFIED = 2;

export const SS_CSLAB_MAGIC = 0x424c5343; // "CSLB" LE
export const SS_CSLAB_VERSION = 1;
export const SS_CSLAB_H32_MODES = 32;
export const SS_CSLAB_M15_CELLS = 15;
export const SS_CSLAB_MAX_OPS = 1024;
export const SS_CSLAB_MAX_VOCAB = 16384;
export const SS_CSLAB_MAX_POSTINGS = 131072;
export const SS_CSLAB_MAX_TWINS = 16384;
export const SS_CSLAB_N_ROOF = 64;
export const SS_CSLAB_MAX_QUERY_GROUPS = 63;
export const SS_CSLAB_QUERY_HDR_BYTES = 288;
export const SS_CSLAB_RESULT_HDR_BYTES = 32;
export const SS_CSLAB_BATCH_HDR_BYTES = 32;

export const SS_CSLAB_TRIT_INELIGIBLE = 0;
export const SS_CSLAB_TRIT_SILICON = 1;
export const SS_CSLAB_TRIT_EXEC = 2;

export const SS_CSLAB_LANG_C11 = 0;
export const SS_CSLAB_LANG_TS = 1;
export const SS_CSLAB_LANG_PY = 2;
export const SS_CSLAB_LANG_ANY = -1;

export const SS_CSLAB_OP_ELIGIBLE = 1 << 0;
export const SS_CSLAB_OP_EXEC_VERIFIED = 1 << 1;
export const SS_CSLAB_OP_SILICON_VERIFIED = 1 << 2;
export const SS_CSLAB_OP_HAS_SYMBOLS = 1 << 3;
export const SS_CSLAB_OP_N6_NEGATED = 1 << 4;
export const SS_CSLAB_OP_M15_DATA_CUBE = 1 << 5;

export const SS_CSLAB_SFLAG_HAS_HILBERT = 1 << 0;

export const SS_CSLAB_QFLAG_COMPUTE_HILBERT = 1 << 0;
export const SS_CSLAB_QFLAG_M15_WEIGHTED = 1 << 1;
export const SS_CSLAB_QFLAG_N6_VERIFY = 1 << 2;

export const SS_CSLAB_HIT_VIA_TWIN = 1 << 0;

export interface CrystalSlabQueryHeaderOut {
  readonly resultCount: number;
  readonly eligibleCount: number;
  readonly triagedIn: number;
  readonly n6OrbitEvals: number;
  readonly n6OrbitReused: number;
  readonly computedQHilbert: number;
  readonly symmetryL1: number;
}

export interface CoreDaat20Fields {
  readonly tag: number;
  readonly arity: number;
  readonly refId: number;
  readonly epoch: number;
  readonly relCode: number;
}

export interface CoreHwm1Sl2Fields {
  readonly signedEpoch: number;
  readonly sl2Q: number;
  readonly sl2P: number;
  readonly sl2A: number;
  readonly sl2B: number;
  readonly sl2C: number;
  readonly sl2D: number;
  readonly policyU64: bigint;
  readonly waveId: bigint;
  readonly stateRoot?: Uint8Array;
}

export interface CoreOracle160Fields {
  readonly flags: number;
  readonly epoch: bigint;
  readonly dkChain: Uint8Array;
  readonly prevHash: Uint8Array;
  readonly worldRoot: Uint8Array;
}

export interface CoreSsz2Fields {
  readonly addressableAgents: bigint;
  readonly prunedAgents: bigint;
  readonly collapsedAgents: bigint;
  readonly evaluatedAgents: bigint;
  readonly shardRoots: readonly Uint8Array[];
  readonly trackDigest?: Uint8Array;
  readonly modelRoot?: Uint8Array;
  readonly safetyTag?: Uint8Array;
  readonly merkleMeta?: Uint8Array;
}

export interface LoadSoftspaceCoreOptions {
  readonly wasmBytes?: ArrayBuffer | Uint8Array;
  readonly wasmModule?: WebAssembly.Module;
  readonly wasmUrl?: string | URL;
  readonly forceFallback?: boolean;
}

export interface SoftspaceCore {
  readonly backend: 'wasm' | 'js-fallback';
  readonly importCount: number;
  readonly memory: WebAssembly.Memory | null;
  readonly ioCap: number;
  readonly auxCap: number;
  readonly slabCapCarriers: number;
  readonly patchCap: number;
  readonly ioView: Uint8Array;
  readonly auxView: Uint8Array;
  readonly slabView: Uint32Array;
  readonly slabBytesView: Uint8Array;
  readonly headerView: Uint32Array;
  readonly keyView: Uint8Array;
  readonly frameView: Uint8Array;
  readonly patchView: Uint32Array;

  setSipKey(key16: Uint8Array): void;
  setArxKeys(k0: bigint, k1: bigint): void;

  // Incremental Seal
  sealInitInPlace(nbytes: number, domain: number, epoch: number): boolean;
  sealInit(data: Uint8Array, domain: number, epoch: number, key16: Uint8Array): boolean;
  sealRestore(
    header: Uint32Array,
    particles: Uint32Array,
    nbytes: number,
    domain: number,
    epoch: number,
    key16: Uint8Array,
  ): boolean;
  sealCommitRangeInPlace(fromEpoch: number, toEpoch: number, offset: number, len: number): boolean;
  sealCommitRange(fromEpoch: number, toEpoch: number, offset: number, data: Uint8Array): boolean;
  sealVerify(expectedEpoch: number): boolean;
  sealReadInPlace(expectedEpoch: number): number;
  sealRead(expectedEpoch: number): Uint8Array | null;
  sealReadRangeInPlace(expectedEpoch: number, offset: number, len: number): boolean;
  sealReadRange(expectedEpoch: number, offset: number, len: number): Uint8Array | null;
  sealPatchToggle(): boolean;
  sealPatchCount(): number;
  sealPatchEntries(): [number, number, number, number, number][];
  sealEpoch(): number;
  sealNbytes(): number;
  sealCount(): number;
  sealSum(): { lo: bigint; hi: bigint };
  sealDelta(): { lo: bigint; hi: bigint };

  // Sovereign Overlay Vault
  overlayCreate(capacity: number, key16: Uint8Array): boolean;
  overlayPut(kind: number, id: Uint8Array, val: Uint8Array): number;
  overlayGet(kind: number, id: Uint8Array): Uint8Array | null;
  overlayRemove(kind: number, id: Uint8Array): number;
  overlayVerify(): boolean;

  // Highwayman Quartet & Primitives
  siphash24_128InPlace(msgOff: number, msgLen: number, outOff: number): boolean;
  siphash24_128BatchInPlace(count: number, msgLen: number): number;
  siphash24_128(msg: Uint8Array, key16: Uint8Array): Uint8Array;
  sha256(msg: Uint8Array): Uint8Array;
  merkle16Sha256(payload: Uint8Array): Uint8Array;
  dkChainAdvance(key32: Uint8Array): Uint8Array;

  daat20Seal(fields: CoreDaat20Fields, k0: bigint, k1: bigint): Uint8Array;
  daat20Verify(frame20: Uint8Array, k0: bigint, k1: bigint): boolean;
  hwm1Sl2Init(fields: CoreHwm1Sl2Fields, sipKey: Uint8Array, k0: bigint, k1: bigint): Uint8Array | null;
  hwm1Sl2Step(
    frame88: Uint8Array,
    forward: boolean,
    sipKey: Uint8Array,
    k0: bigint,
    k1: bigint,
    nextStateRoot?: Uint8Array,
  ): Uint8Array | null;
  hwm1Sl2Verify(frame88: Uint8Array, sipKey: Uint8Array, k0: bigint, k1: bigint): boolean;
  oracle160Seal(opts: CoreOracle160Fields, payload: Uint8Array, sipKey: Uint8Array): Uint8Array;
  oracle160Verify(frame160: Uint8Array, payload: Uint8Array, sipKey: Uint8Array): boolean;
  ssz2Finalize(opts: CoreSsz2Fields, sipKey: Uint8Array): Uint8Array;
  ssz2Verify(frame728: Uint8Array, sipKey: Uint8Array): boolean;

  // softerspace cavities
  freelistInit(totalSlots: number): boolean;
  freelistAlloc(count: number): number;
  freelistFree(start: number, count: number): boolean;
  freelistFragments(): number;
  freelistAllocated(): number;

  n5Init(parentEpoch: bigint): boolean;
  n5Apply(idx: number, w0: number, w1: number, w2: number, w3: number): boolean;
  n5Unfold(): number;
  n5Count(): number;

  tunnelN2PackInPlace(totalParticles: number, baseEpoch: bigint, shardId: number): number;
  tunnelN2ApplyInPlace(pktLen: number, totalParticles: number): boolean;
  tunnelN2Pack(
    baseSlab: Uint8Array,
    curSlab: Uint8Array,
    baseEpoch: bigint,
    shardId: number,
    waveEnv88: Uint8Array,
    sipKey: Uint8Array,
    k0: bigint,
    k1: bigint,
  ): { packet: Uint8Array; nextWaveEnv: Uint8Array } | null;
  tunnelN2Apply(
    packet: Uint8Array,
    slab: Uint8Array,
    sipKey: Uint8Array,
    k0: bigint,
    k1: bigint,
  ): { ok: boolean; env?: Uint8Array; daat?: Uint8Array };

  n3aPackCarrier(idx: number, bitsLo: number, bitsHi24: number, trit: number, key: number): boolean;
  n3aGetTrit(idx: number): number;
  n3aVerifyCarrier(idx: number, expectedTrit: number, key: number): boolean;

  // L1d/L2 Linear-Memory Crystal Operator Slab (N3a / N6 / N2 Roofline)
  crystalSlabInitInPlace(wireLen: number, flags?: number): boolean;
  crystalSlabInit(wire: Uint8Array, flags?: number): boolean;
  crystalSlabVerifyResident(): boolean;
  crystalSlabVerifyWire(wire: Uint8Array): boolean;
  crystalSlabQueryInPlace(queryLen: number, topK: number, flags?: number): number;
  crystalSlabQueryBatchInPlace(batchLen: number, hypothesisCount: number, topK: number, flags?: number): number;
  readCrystalSlabResultHeader(byteOff?: number): CrystalSlabQueryHeaderOut;
}

interface RawCoreWasmExports {
  readonly memory: WebAssembly.Memory;
  ss_core_io_ptr(): number;
  ss_core_io_cap(): number;
  ss_core_aux_ptr(): number;
  ss_core_aux_cap(): number;
  ss_core_slab_ptr(): number;
  ss_core_slab_cap(): number;
  ss_core_header_ptr(): number;
  ss_core_key_ptr(): number;
  ss_core_patch_ptr(): number;
  ss_core_patch_cap(): number;
  ss_core_frame_ptr(): number;

  ss_core_seal_init(nbytes: number, domain: number, epoch: number): number;
  ss_core_seal_restore(nbytes: number, domain: number, epoch: number): number;
  ss_core_seal_commit_range(fromEpoch: number, toEpoch: number, offset: number, len: number): number;
  ss_core_seal_verify(expectedEpoch: number): number;
  ss_core_seal_read(expectedEpoch: number): number;
  ss_core_seal_read_range(expectedEpoch: number, offset: number, len: number): number;
  ss_core_seal_patch_count(): number;
  ss_core_seal_patch_toggle(): number;
  ss_core_seal_epoch(): number;
  ss_core_seal_nbytes(): number;
  ss_core_seal_count(): number;

  ss_core_overlay_create(capacity: number): number;
  ss_core_overlay_put(kind: number, idLen: number, valLen: number): number;
  ss_core_overlay_get(kind: number, idLen: number): number;
  ss_core_overlay_remove(kind: number, idLen: number): number;
  ss_core_overlay_verify(): number;

  ss_core_siphash24_128(msgOff: number, msgLen: number, outOff: number): number;
  ss_core_siphash24_128_batch(count: number, msgLen: number): number;
  ss_core_sha256(msgOff: number, msgLen: number, outOff: number): number;
  ss_core_merkle16_sha256(msgOff: number, msgLen: number, outOff: number): number;
  ss_core_dk_chain_advance(inOff: number, outOff: number): number;

  ss_core_daat20_seal(): number;
  ss_core_daat20_verify(): number;
  ss_core_hwm1_sl2_seal(): number;
  ss_core_hwm1_sl2_step(forward: number): number;
  ss_core_hwm1_sl2_verify(): number;
  ss_core_oracle160_seal(payloadOff: number, payloadLen: number): number;
  ss_core_oracle160_verify(payloadOff: number, payloadLen: number): number;
  ss_core_ssz2_finalize(): number;
  ss_core_ssz2_verify(): number;

  ss_core_freelist_init(totalSlots: number): number;
  ss_core_freelist_alloc(count: number): number;
  ss_core_freelist_free(start: number, count: number): number;
  ss_core_freelist_fragments(): number;
  ss_core_freelist_allocated(): number;

  ss_core_n5_init(parentEpochLo: number, parentEpochHi: number): number;
  ss_core_n5_apply(idx: number, w0: number, w1: number, w2: number, w3: number): number;
  ss_core_n5_unfold(): number;
  ss_core_n5_count(): number;

  ss_core_tunnel_n2_pack(totalParticles: number, baseEpochLo: number, baseEpochHi: number, shardId: number): number;
  ss_core_tunnel_n2_apply(pktLen: number, totalParticles: number): number;

  ss_core_n3a_pack_carrier(idx: number, bitsLo: number, bitsHi24: number, trit: number, key: number): number;
  ss_core_n3a_get_trit(idx: number): number;
  ss_core_n3a_verify_carrier(idx: number, expectedTrit: number, key: number): number;

  ss_core_crystal_slab_init(wireLen: number, flags: number): number;
  ss_core_crystal_slab_verify(wireLen: number): number;
  ss_core_crystal_slab_query(queryLen: number, topK: number, flags: number): number;
  ss_core_crystal_slab_query_batch(batchLen: number, hypothesisCount: number, topK: number, flags: number): number;
}

const MASK64 = 0xffffffffffffffffn;

function wrapExports(
  ex: RawCoreWasmExports,
  backend: 'wasm' | 'js-fallback',
  importCount: number,
  memory: WebAssembly.Memory | null,
  views: {
    ioView: Uint8Array;
    auxView: Uint8Array;
    slabView: Uint32Array;
    slabBytesView: Uint8Array;
    headerView: Uint32Array;
    keyView: Uint8Array;
    frameView: Uint8Array;
    patchView: Uint32Array;
    ioCap: number;
    auxCap: number;
    slabCapCarriers: number;
    patchCap: number;
  },
): SoftspaceCore {
  const {
    ioView,
    auxView,
    slabView,
    slabBytesView,
    headerView,
    keyView,
    frameView,
    patchView,
    ioCap,
    auxCap,
    slabCapCarriers,
    patchCap,
  } = views;
  const keyDV = new DataView(keyView.buffer, keyView.byteOffset, keyView.byteLength);
  const frameDV = new DataView(frameView.buffer, frameView.byteOffset, frameView.byteLength);
  const auxDV = new DataView(auxView.buffer, auxView.byteOffset, auxView.byteLength);

  const setSipKey = (key16: Uint8Array): void => {
    if (key16.length !== 16) throw new RangeError('sipKey must be 16 bytes');
    keyView.set(key16, 0);
  };

  const setArxKeys = (k0: bigint, k1: bigint): void => {
    keyDV.setBigUint64(16, k0 & MASK64, true);
    keyDV.setBigUint64(24, k1 & MASK64, true);
  };

  return {
    backend,
    importCount,
    memory,
    ioCap,
    auxCap,
    slabCapCarriers,
    patchCap,
    ioView,
    auxView,
    slabView,
    slabBytesView,
    headerView,
    keyView,
    frameView,
    patchView,

    setSipKey,
    setArxKeys,

    // ── Incremental Seal ────────────────────────────────────────────────────
    sealInitInPlace(nbytes, domain, epoch) {
      return ex.ss_core_seal_init(nbytes >>> 0, domain >>> 0, epoch >>> 0) === 1;
    },
    sealInit(data, domain, epoch, key16) {
      if (data.length === 0 || data.length > ioCap) return false;
      setSipKey(key16);
      ioView.set(data, 0);
      return ex.ss_core_seal_init(data.length >>> 0, domain >>> 0, epoch >>> 0) === 1;
    },
    sealRestore(header, particles, nbytes, domain, epoch, key16) {
      const count = Math.ceil(nbytes / 7);
      if (header.length !== 16 || particles.length !== count * 4 || count > slabCapCarriers) return false;
      setSipKey(key16);
      headerView.set(header, 0);
      slabView.set(particles, 0);
      return ex.ss_core_seal_restore(nbytes >>> 0, domain >>> 0, epoch >>> 0) === 1;
    },
    sealCommitRangeInPlace(fromEpoch, toEpoch, offset, len) {
      return ex.ss_core_seal_commit_range(fromEpoch >>> 0, toEpoch >>> 0, offset >>> 0, len >>> 0) === 1;
    },
    sealCommitRange(fromEpoch, toEpoch, offset, data) {
      if (data.length === 0 || data.length > ioCap) return false;
      ioView.set(data, 0);
      return ex.ss_core_seal_commit_range(fromEpoch >>> 0, toEpoch >>> 0, offset >>> 0, data.length >>> 0) === 1;
    },
    sealVerify(expectedEpoch) {
      return ex.ss_core_seal_verify(expectedEpoch >>> 0) === 1;
    },
    sealReadInPlace(expectedEpoch) {
      return ex.ss_core_seal_read(expectedEpoch >>> 0) >>> 0;
    },
    sealRead(expectedEpoch) {
      const n = ex.ss_core_seal_read(expectedEpoch >>> 0) >>> 0;
      return n > 0 ? auxView.slice(0, n) : null;
    },
    sealReadRangeInPlace(expectedEpoch, offset, len) {
      return ex.ss_core_seal_read_range(expectedEpoch >>> 0, offset >>> 0, len >>> 0) === 1;
    },
    sealReadRange(expectedEpoch, offset, len) {
      if (len <= 0 || len > auxCap) return null;
      return ex.ss_core_seal_read_range(expectedEpoch >>> 0, offset >>> 0, len >>> 0) === 1
        ? auxView.slice(0, len)
        : null;
    },
    sealPatchToggle() {
      return ex.ss_core_seal_patch_toggle() === 1;
    },
    sealPatchCount() {
      return ex.ss_core_seal_patch_count() >>> 0;
    },
    sealPatchEntries() {
      const n = Math.min(ex.ss_core_seal_patch_count() >>> 0, patchCap);
      const out: [number, number, number, number, number][] = [];
      for (let i = 0; i < n; i++) {
        const o = i * 5;
        out.push([
          patchView[o] >>> 0,
          patchView[o + 1] >>> 0,
          patchView[o + 2] >>> 0,
          patchView[o + 3] >>> 0,
          patchView[o + 4] >>> 0,
        ]);
      }
      return out;
    },
    sealEpoch() {
      return ex.ss_core_seal_epoch() >>> 0;
    },
    sealNbytes() {
      return ex.ss_core_seal_nbytes() >>> 0;
    },
    sealCount() {
      return ex.ss_core_seal_count() >>> 0;
    },
    sealSum() {
      return {
        lo: keyDV.getBigUint64(32, true),
        hi: keyDV.getBigUint64(40, true),
      };
    },
    sealDelta() {
      return {
        lo: keyDV.getBigUint64(48, true),
        hi: keyDV.getBigUint64(56, true),
      };
    },

    // ── Sovereign Overlay Vault ─────────────────────────────────────────────
    overlayCreate(capacity, key16) {
      setSipKey(key16);
      return ex.ss_core_overlay_create(capacity >>> 0) === 1;
    },
    overlayPut(kind, id, val) {
      if (id.length + val.length > auxCap) return 0;
      auxView.set(id, 0);
      auxView.set(val, id.length);
      return ex.ss_core_overlay_put(kind >>> 0, id.length >>> 0, val.length >>> 0) >>> 0;
    },
    overlayGet(kind, id) {
      if (id.length > auxCap) return null;
      auxView.set(id, 0);
      const vlen = ex.ss_core_overlay_get(kind >>> 0, id.length >>> 0) >>> 0;
      return vlen === 0xffffffff ? null : auxView.slice(0, vlen);
    },
    overlayRemove(kind, id) {
      if (id.length > auxCap) return 0;
      auxView.set(id, 0);
      return ex.ss_core_overlay_remove(kind >>> 0, id.length >>> 0) >>> 0;
    },
    overlayVerify() {
      return ex.ss_core_overlay_verify() === 1;
    },

    // ── Canonical Highwayman Quartet & Primitives ───────────────────────────
    siphash24_128InPlace(msgOff, msgLen, outOff) {
      return ex.ss_core_siphash24_128(msgOff >>> 0, msgLen >>> 0, outOff >>> 0) === 1;
    },
    siphash24_128BatchInPlace(count, msgLen) {
      return ex.ss_core_siphash24_128_batch(count >>> 0, msgLen >>> 0) >>> 0;
    },
    siphash24_128(msg, key16) {
      if (msg.length > ioCap) throw new RangeError('message exceeds ioCap');
      setSipKey(key16);
      ioView.set(msg, 0);
      ex.ss_core_siphash24_128(0, msg.length >>> 0, 0);
      return auxView.slice(0, 16);
    },
    sha256(msg) {
      if (msg.length > ioCap) throw new RangeError('message exceeds ioCap');
      ioView.set(msg, 0);
      ex.ss_core_sha256(0, msg.length >>> 0, 0);
      return auxView.slice(0, 32);
    },
    merkle16Sha256(payload) {
      if (payload.length > ioCap) throw new RangeError('payload exceeds ioCap');
      ioView.set(payload, 0);
      ex.ss_core_merkle16_sha256(0, payload.length >>> 0, 0);
      return auxView.slice(0, 32);
    },
    dkChainAdvance(key32) {
      if (key32.length !== 32) throw new RangeError('key32 must be 32 bytes');
      ioView.set(key32, 0);
      ex.ss_core_dk_chain_advance(0, 0);
      return auxView.slice(0, 32);
    },

    daat20Seal(fields, k0, k1) {
      setArxKeys(k0, k1);
      frameView.fill(0, 0, SS_CORE_DAAT20_BYTES);
      frameDV.setUint8(2, fields.tag & 0xff);
      frameDV.setUint8(3, fields.arity & 0xff);
      frameDV.setUint32(4, fields.refId >>> 0, true);
      frameDV.setUint32(8, fields.epoch >>> 0, true);
      frameDV.setUint32(12, fields.relCode >>> 0, true);
      ex.ss_core_daat20_seal();
      return frameView.slice(0, SS_CORE_DAAT20_BYTES);
    },
    daat20Verify(frame20, k0, k1) {
      if (frame20.length !== SS_CORE_DAAT20_BYTES) return false;
      setArxKeys(k0, k1);
      frameView.set(frame20, 0);
      return ex.ss_core_daat20_verify() === 1;
    },

    hwm1Sl2Init(fields, sipKey, k0, k1) {
      setSipKey(sipKey);
      setArxKeys(k0, k1);
      frameView.fill(0, 0, SS_CORE_HWM1_SL2_BYTES);
      frameDV.setInt32(4, fields.signedEpoch | 0, true);
      frameDV.setUint16(8, ((fields.sl2Q % SS_CORE_SL2_PRIME) + SS_CORE_SL2_PRIME) % SS_CORE_SL2_PRIME, true);
      frameDV.setUint16(10, ((fields.sl2P % SS_CORE_SL2_PRIME) + SS_CORE_SL2_PRIME) % SS_CORE_SL2_PRIME, true);
      frameDV.setUint16(12, ((fields.sl2A % SS_CORE_SL2_PRIME) + SS_CORE_SL2_PRIME) % SS_CORE_SL2_PRIME, true);
      frameDV.setUint16(14, ((fields.sl2B % SS_CORE_SL2_PRIME) + SS_CORE_SL2_PRIME) % SS_CORE_SL2_PRIME, true);
      frameDV.setUint16(16, ((fields.sl2C % SS_CORE_SL2_PRIME) + SS_CORE_SL2_PRIME) % SS_CORE_SL2_PRIME, true);
      frameDV.setUint16(18, ((fields.sl2D % SS_CORE_SL2_PRIME) + SS_CORE_SL2_PRIME) % SS_CORE_SL2_PRIME, true);
      frameDV.setBigUint64(24, fields.policyU64 & MASK64, true);
      frameDV.setBigUint64(32, fields.waveId & MASK64, true);
      if (fields.stateRoot) {
        if (fields.stateRoot.length !== 32) return null;
        frameView.set(fields.stateRoot, 40);
      }
      return ex.ss_core_hwm1_sl2_seal() === 1 ? frameView.slice(0, SS_CORE_HWM1_SL2_BYTES) : null;
    },
    hwm1Sl2Step(frame88, forward, sipKey, k0, k1, nextStateRoot) {
      if (frame88.length !== SS_CORE_HWM1_SL2_BYTES) return null;
      setSipKey(sipKey);
      setArxKeys(k0, k1);
      frameView.set(frame88, 0);
      if (nextStateRoot) {
        if (nextStateRoot.length !== 32) return null;
        frameView.set(nextStateRoot, 40);
      }
      return ex.ss_core_hwm1_sl2_step(forward ? 1 : 0) === 1
        ? frameView.slice(0, SS_CORE_HWM1_SL2_BYTES)
        : null;
    },
    hwm1Sl2Verify(frame88, sipKey, k0, k1) {
      if (frame88.length !== SS_CORE_HWM1_SL2_BYTES) return false;
      setSipKey(sipKey);
      setArxKeys(k0, k1);
      frameView.set(frame88, 0);
      return ex.ss_core_hwm1_sl2_verify() === 1;
    },

    oracle160Seal(opts, payload, sipKey) {
      if (opts.dkChain.length !== 32 || opts.prevHash.length !== 32 || opts.worldRoot.length !== 32) {
        throw new RangeError('dkChain, prevHash, and worldRoot must each be 32 bytes');
      }
      if (payload.length > ioCap) throw new RangeError('payload exceeds ioCap');
      setSipKey(sipKey);
      ioView.set(payload, 0);
      frameView.fill(0, 0, SS_CORE_ORACLE160_BYTES);
      frameDV.setUint32(4, opts.flags >>> 0, true);
      frameDV.setBigUint64(8, opts.epoch & MASK64, true);
      frameView.set(opts.dkChain, 16);
      frameView.set(opts.prevHash, 48);
      frameView.set(opts.worldRoot, 80);
      ex.ss_core_oracle160_seal(0, payload.length >>> 0);
      return frameView.slice(0, SS_CORE_ORACLE160_BYTES);
    },
    oracle160Verify(frame160, payload, sipKey) {
      if (frame160.length !== SS_CORE_ORACLE160_BYTES || payload.length > ioCap) return false;
      setSipKey(sipKey);
      ioView.set(payload, 0);
      frameView.set(frame160, 0);
      return ex.ss_core_oracle160_verify(0, payload.length >>> 0) === 1;
    },

    ssz2Finalize(opts, sipKey) {
      if (opts.shardRoots.length !== 16) throw new RangeError('ssz2 requires 16 shardRoots');
      setSipKey(sipKey);
      frameView.fill(0, 0, SS_CORE_SSZ2_728_BYTES);
      frameDV.setBigUint64(8, opts.addressableAgents & MASK64, true);
      frameDV.setBigUint64(16, opts.prunedAgents & MASK64, true);
      frameDV.setBigUint64(24, opts.collapsedAgents & MASK64, true);
      frameDV.setBigUint64(32, opts.evaluatedAgents & MASK64, true);
      for (let i = 0; i < 16; i++) {
        if (opts.shardRoots[i].length !== 32) throw new RangeError('each shardRoot must be 32 bytes');
        frameView.set(opts.shardRoots[i], 40 + i * 32);
      }
      if (opts.trackDigest) frameView.set(opts.trackDigest.subarray(0, 32), 584);
      if (opts.modelRoot) frameView.set(opts.modelRoot.subarray(0, 32), 616);
      if (opts.safetyTag) frameView.set(opts.safetyTag.subarray(0, 32), 648);
      if (opts.merkleMeta) frameView.set(opts.merkleMeta.subarray(0, 32), 680);
      ex.ss_core_ssz2_finalize();
      return frameView.slice(0, SS_CORE_SSZ2_728_BYTES);
    },
    ssz2Verify(frame728, sipKey) {
      if (frame728.length !== SS_CORE_SSZ2_728_BYTES) return false;
      setSipKey(sipKey);
      frameView.set(frame728, 0);
      return ex.ss_core_ssz2_verify() === 1;
    },

    // ── softerspace cavities ────────────────────────────────────────────────
    freelistInit(totalSlots) {
      return ex.ss_core_freelist_init(totalSlots >>> 0) === 1;
    },
    freelistAlloc(count) {
      const r = ex.ss_core_freelist_alloc(count >>> 0) >>> 0;
      return r === 0xffffffff ? -1 : r;
    },
    freelistFree(start, count) {
      return ex.ss_core_freelist_free(start >>> 0, count >>> 0) === 1;
    },
    freelistFragments() {
      return ex.ss_core_freelist_fragments() >>> 0;
    },
    freelistAllocated() {
      return ex.ss_core_freelist_allocated() >>> 0;
    },

    n5Init(parentEpoch) {
      const lo = Number(parentEpoch & 0xffffffffn) >>> 0;
      const hi = Number((parentEpoch >> 32n) & 0xffffffffn) >>> 0;
      return ex.ss_core_n5_init(lo, hi) === 1;
    },
    n5Apply(idx, w0, w1, w2, w3) {
      return ex.ss_core_n5_apply(idx >>> 0, w0 >>> 0, w1 >>> 0, w2 >>> 0, w3 >>> 0) === 1;
    },
    n5Unfold() {
      return ex.ss_core_n5_unfold() >>> 0;
    },
    n5Count() {
      return ex.ss_core_n5_count() >>> 0;
    },

    tunnelN2PackInPlace(totalParticles, baseEpoch, shardId) {
      const lo = Number(baseEpoch & 0xffffffffn) >>> 0;
      const hi = Number((baseEpoch >> 32n) & 0xffffffffn) >>> 0;
      return ex.ss_core_tunnel_n2_pack(totalParticles >>> 0, lo, hi, shardId >>> 0) >>> 0;
    },
    tunnelN2ApplyInPlace(pktLen, totalParticles) {
      return ex.ss_core_tunnel_n2_apply(pktLen >>> 0, totalParticles >>> 0) === 1;
    },
    tunnelN2Pack(baseSlab, curSlab, baseEpoch, shardId, waveEnv88, sipKey, k0, k1) {
      if (baseSlab.length !== curSlab.length || (baseSlab.length & 15) !== 0) return null;
      if (baseSlab.length > ioCap || waveEnv88.length !== SS_CORE_HWM1_SL2_BYTES) return null;
      const totalParticles = baseSlab.length >>> 4;
      setSipKey(sipKey);
      setArxKeys(k0, k1);
      slabBytesView.set(baseSlab, 0);
      ioView.set(curSlab, 0);
      frameView.set(waveEnv88, 0);
      const lo = Number(baseEpoch & 0xffffffffn) >>> 0;
      const hi = Number((baseEpoch >> 32n) & 0xffffffffn) >>> 0;
      const pktLen = ex.ss_core_tunnel_n2_pack(totalParticles, lo, hi, shardId >>> 0) >>> 0;
      if (pktLen === 0) return null;
      return {
        packet: auxView.slice(0, pktLen),
        nextWaveEnv: frameView.slice(0, SS_CORE_HWM1_SL2_BYTES),
      };
    },
    tunnelN2Apply(packet, slab, sipKey, k0, k1) {
      if ((slab.length & 15) !== 0 || packet.length > auxCap) return { ok: false };
      const totalParticles = slab.length >>> 4;
      if (totalParticles > slabCapCarriers) return { ok: false };
      setSipKey(sipKey);
      setArxKeys(k0, k1);
      slabBytesView.set(slab, 0);
      auxView.set(packet, 0);
      const ok = ex.ss_core_tunnel_n2_apply(packet.length >>> 0, totalParticles) === 1;
      if (!ok) return { ok: false };
      slab.set(slabBytesView.subarray(0, slab.length), 0);
      return {
        ok: true,
        env: frameView.slice(0, SS_CORE_HWM1_SL2_BYTES),
        daat: frameView.slice(SS_CORE_HWM1_SL2_BYTES, SS_CORE_HWM1_SL2_BYTES + SS_CORE_DAAT20_BYTES),
      };
    },

    n3aPackCarrier(idx, bitsLo, bitsHi24, trit, key) {
      return ex.ss_core_n3a_pack_carrier(idx >>> 0, bitsLo >>> 0, bitsHi24 >>> 0, trit >>> 0, key >>> 0) === 1;
    },
    n3aGetTrit(idx) {
      const t = ex.ss_core_n3a_get_trit(idx >>> 0) >>> 0;
      return t === 0xffffffff ? -1 : t;
    },
    n3aVerifyCarrier(idx, expectedTrit, key) {
      return ex.ss_core_n3a_verify_carrier(idx >>> 0, expectedTrit >>> 0, key >>> 0) === 1;
    },

    // ── L1d/L2 Linear-Memory Crystal Operator Slab ──────────────────────────
    crystalSlabInitInPlace(wireLen, flags = 0) {
      if (wireLen < 64 || wireLen > ioCap) return false;
      return ex.ss_core_crystal_slab_init(wireLen >>> 0, flags >>> 0) === 1;
    },
    crystalSlabInit(wire, flags = 0) {
      if (wire.length < 64 || wire.length > ioCap) return false;
      ioView.set(wire, 0);
      return ex.ss_core_crystal_slab_init(wire.length >>> 0, flags >>> 0) === 1;
    },
    crystalSlabVerifyResident() {
      return ex.ss_core_crystal_slab_verify(0) === 1;
    },
    crystalSlabVerifyWire(wire) {
      if (wire.length < 64 || wire.length > ioCap) return false;
      ioView.set(wire, 0);
      return ex.ss_core_crystal_slab_verify(wire.length >>> 0) === 1;
    },
    crystalSlabQueryInPlace(queryLen, topK, flags = 0) {
      if (queryLen < SS_CSLAB_QUERY_HDR_BYTES || queryLen > ioCap) return 0;
      return ex.ss_core_crystal_slab_query(queryLen >>> 0, topK >>> 0, flags >>> 0) >>> 0;
    },
    crystalSlabQueryBatchInPlace(batchLen, hypothesisCount, topK, flags = 0) {
      if (batchLen <= 0 || batchLen > ioCap || hypothesisCount <= 0 || hypothesisCount > SS_CSLAB_N_ROOF) return 0;
      return ex.ss_core_crystal_slab_query_batch(batchLen >>> 0, hypothesisCount >>> 0, topK >>> 0, flags >>> 0) >>> 0;
    },
    readCrystalSlabResultHeader(byteOff = 0) {
      return {
        resultCount: auxDV.getUint32(byteOff + 0, true),
        eligibleCount: auxDV.getUint32(byteOff + 4, true),
        triagedIn: auxDV.getUint32(byteOff + 8, true),
        n6OrbitEvals: auxDV.getUint32(byteOff + 12, true),
        n6OrbitReused: auxDV.getUint32(byteOff + 16, true),
        computedQHilbert: auxDV.getUint32(byteOff + 20, true),
        symmetryL1: auxDV.getFloat64(byteOff + 24, true),
      };
    },
  };
}

// ── Pure-JS Browser+Node Transparent Fallback (Zero node:* Dependencies) ─────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function ror32(x: number, r: number): number {
  return ((x >>> r) | (x << (32 - r))) >>> 0;
}

function jsSha256Into(data: Uint8Array, off: number, len: number, out: Uint8Array, outOff: number): void {
  const st = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const transform = (blk: Uint8Array, boff: number): void => {
    for (let i = 0; i < 16; i++) {
      const j = boff + i * 4;
      w[i] = ((blk[j] << 24) | (blk[j + 1] << 16) | (blk[j + 2] << 8) | blk[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (ror32(w[i - 15], 7) ^ ror32(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (ror32(w[i - 2], 17) ^ ror32(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = st[0], b = st[1], c = st[2], d = st[3];
    let e = st[4], f = st[5], g = st[6], h = st[7];
    for (let i = 0; i < 64; i++) {
      const S1 = (ror32(e, 6) ^ ror32(e, 11) ^ ror32(e, 25)) >>> 0;
      const ch = ((e & f) ^ ((~e) & g)) >>> 0;
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (ror32(a, 2) ^ ror32(a, 13) ^ ror32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    st[0] = (st[0] + a) >>> 0; st[1] = (st[1] + b) >>> 0;
    st[2] = (st[2] + c) >>> 0; st[3] = (st[3] + d) >>> 0;
    st[4] = (st[4] + e) >>> 0; st[5] = (st[5] + f) >>> 0;
    st[6] = (st[6] + g) >>> 0; st[7] = (st[7] + h) >>> 0;
  };
  let pos = 0;
  while (pos + 64 <= len) {
    transform(data, off + pos);
    pos += 64;
  }
  const blk = new Uint8Array(64);
  const rem = len - pos;
  if (rem > 0) blk.set(data.subarray(off + pos, off + len), 0);
  blk[rem] = 0x80;
  if (rem >= 56) {
    transform(blk, 0);
    blk.fill(0);
  }
  const bitLen = BigInt(len) * 8n;
  for (let i = 0; i < 8; i++) blk[63 - i] = Number((bitLen >> BigInt(i * 8)) & 0xffn);
  transform(blk, 0);
  for (let i = 0; i < 8; i++) {
    out[outOff + i * 4] = (st[i] >>> 24) & 0xff;
    out[outOff + i * 4 + 1] = (st[i] >>> 16) & 0xff;
    out[outOff + i * 4 + 2] = (st[i] >>> 8) & 0xff;
    out[outOff + i * 4 + 3] = st[i] & 0xff;
  }
}

function jsSiphash24_128Into(
  key: Uint8Array,
  msg: Uint8Array,
  msgOff: number,
  len: number,
  out: Uint8Array,
  outOff: number,
): void {
  const kdv = new DataView(key.buffer, key.byteOffset, 16);
  const k0l = kdv.getUint32(0, true), k0h = kdv.getUint32(4, true);
  const k1l = kdv.getUint32(8, true), k1h = kdv.getUint32(12, true);
  let v0l = (0x70736575 ^ k0l) >>> 0, v0h = (0x736f6d65 ^ k0h) >>> 0;
  let v1l = (0x6e646f6d ^ k1l ^ 0xee) >>> 0, v1h = (0x646f7261 ^ k1h) >>> 0;
  let v2l = (0x6e657261 ^ k0l) >>> 0, v2h = (0x6c796765 ^ k0h) >>> 0;
  let v3l = (0x79746573 ^ k1l) >>> 0, v3h = (0x74656462 ^ k1h) >>> 0;
  let t = 0, u = 0;
  const rounds = (n: number): void => {
    for (let r = 0; r < n; r++) {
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
  };
  const whole = len & ~7;
  for (let i = 0; i < whole; i += 8) {
    const p = msgOff + i;
    const ml = (msg[p] | (msg[p + 1] << 8) | (msg[p + 2] << 16) | (msg[p + 3] << 24)) >>> 0;
    const mh = (msg[p + 4] | (msg[p + 5] << 8) | (msg[p + 6] << 16) | (msg[p + 7] << 24)) >>> 0;
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    rounds(2);
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  }
  let ll = 0, lh = ((len & 0xff) << 24) >>> 0;
  for (let i = whole; i < len; i++) {
    const k = i - whole;
    if (k < 4) ll = (ll | (msg[msgOff + i] << (8 * k))) >>> 0;
    else lh = (lh | (msg[msgOff + i] << (8 * (k - 4)))) >>> 0;
  }
  v3l = (v3l ^ ll) >>> 0; v3h = (v3h ^ lh) >>> 0;
  rounds(2);
  v0l = (v0l ^ ll) >>> 0; v0h = (v0h ^ lh) >>> 0;
  const odv = new DataView(out.buffer, out.byteOffset + outOff, 16);
  v2l = (v2l ^ 0xee) >>> 0;
  rounds(4);
  odv.setUint32(0, (v0l ^ v1l ^ v2l ^ v3l) >>> 0, true);
  odv.setUint32(4, (v0h ^ v1h ^ v2h ^ v3h) >>> 0, true);
  v1l = (v1l ^ 0xdd) >>> 0;
  rounds(4);
  odv.setUint32(8, (v0l ^ v1l ^ v2l ^ v3l) >>> 0, true);
  odv.setUint32(12, (v0h ^ v1h ^ v2h ^ v3h) >>> 0, true);
}

/**
 * Packs one 16 B Pass-H Particle16 carrier with 0 B embedded N3a trit (byte-exact with C11
 * `ss_cslab_pack_carrier` / `ss_pack_carrier`) directly into `dst[wordOff..wordOff+3]`.
 */
export function packCrystalSlabCarrier(
  dst: Uint32Array,
  wordOff: number,
  bitsLo: number,
  bitsHi24: number,
  trit: number,
  idx: number,
  key: number,
): void {
  const PREFIX = 0x3f000000 >>> 0;
  const MANTISSA = 0x007fffff >>> 0;
  const lo = ((bitsLo >>> 0) ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
  const hi = ((bitsHi24 & 0xffffff) ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
  const t = trit & 3;
  const parity = (lo ^ hi ^ Math.imul(t, 0x5a5)) & 0x7ff;
  const a = lo & MANTISSA;
  const b = ((lo >>> 23) | ((hi & 0x3fff) << 9)) >>> 0;
  const c = ((hi >>> 14) | (t << 10) | (parity << 12)) >>> 0;
  let ma = (a ^ ((key + 0x9e3779b9) >>> 0)) >>> 0;
  let mb = (b ^ ((Math.imul(idx, 2654435761) + 0x85ebca6b) >>> 0)) >>> 0;
  let mc = (c ^ ((Math.imul((key ^ idx) >>> 0, 2246822519) + 0xc2b2ae35) >>> 0)) >>> 0;
  ma = (ma + mb) >>> 0; mc = ror32((mc ^ ma) >>> 0, 13);
  mb = (mb + mc) >>> 0; ma = ror32((ma ^ mb) >>> 0, 7);
  mc = (mc + ma) >>> 0; mb = ror32((mb ^ mc) >>> 0, 17);
  ma = (ma + mb) >>> 0; mc = ror32((mc ^ ma) >>> 0, 11);
  dst[wordOff] = (PREFIX | a) >>> 0;
  dst[wordOff + 1] = (PREFIX | b) >>> 0;
  dst[wordOff + 2] = (PREFIX | c) >>> 0;
  dst[wordOff + 3] = Math.imul((ma ^ mb ^ mc) >>> 0, 0x27d4eb2f) >>> 0;
}

/**
 * Computes the 128-bit SipHash-2-4-128 slab integrity tag over `wire[0..48) || wire[64..totalBytes)`
 * (byte-exact with C11 `ss_cslab_wire_checksum`, zero intermediate buffer allocation).
 */
export function computeCrystalSlabWireChecksum(
  wire: Uint8Array,
  totalBytes: number,
  carrierKey: number,
  out16: Uint8Array,
  outOff = 0,
): void {
  const ck = carrierKey >>> 0;
  // k0 = 0x535343534c414231 ^ ck, k1 = 0x4d31355733324e36 ^ (ck << 32)
  const k0l = (0x4c414231 ^ ck) >>> 0;
  const k0h = 0x53534353 >>> 0;
  const k1l = 0x33324e36 >>> 0;
  const k1h = (0x4d313557 ^ ck) >>> 0;
  let v0l = (0x70736575 ^ k0l) >>> 0, v0h = (0x736f6d65 ^ k0h) >>> 0;
  let v1l = (0x6e646f6d ^ k1l ^ 0xee) >>> 0, v1h = (0x646f7261 ^ k1h) >>> 0;
  let v2l = (0x6e657261 ^ k0l) >>> 0, v2h = (0x6c796765 ^ k0h) >>> 0;
  let v3l = (0x79746573 ^ k1l) >>> 0, v3h = (0x74656462 ^ k1h) >>> 0;
  let t = 0, u = 0;
  const rounds = (n: number): void => {
    for (let r = 0; r < n; r++) {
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
  };
  const absorbBlock = (p: number): void => {
    const ml = (wire[p] | (wire[p + 1] << 8) | (wire[p + 2] << 16) | (wire[p + 3] << 24)) >>> 0;
    const mh = (wire[p + 4] | (wire[p + 5] << 8) | (wire[p + 6] << 16) | (wire[p + 7] << 24)) >>> 0;
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    rounds(2);
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  };
  const msgLen = totalBytes >= 64 ? totalBytes - 16 : 0;
  if (totalBytes >= 64) {
    for (let p = 0; p < 48; p += 8) absorbBlock(p);
    const tailStart = 64 + (((totalBytes - 64) & ~7) >>> 0);
    for (let p = 64; p < tailStart; p += 8) absorbBlock(p);
    let ll = 0, lh = ((msgLen & 0xff) << 24) >>> 0;
    for (let p = tailStart; p < totalBytes; p++) {
      const k = p - tailStart;
      if (k < 4) ll = (ll | (wire[p] << (8 * k))) >>> 0;
      else lh = (lh | (wire[p] << (8 * (k - 4)))) >>> 0;
    }
    v3l = (v3l ^ ll) >>> 0; v3h = (v3h ^ lh) >>> 0;
    rounds(2);
    v0l = (v0l ^ ll) >>> 0; v0h = (v0h ^ lh) >>> 0;
  } else {
    rounds(2);
  }
  const odv = new DataView(out16.buffer, out16.byteOffset + outOff, 16);
  v2l = (v2l ^ 0xee) >>> 0;
  rounds(4);
  odv.setUint32(0, (v0l ^ v1l ^ v2l ^ v3l) >>> 0, true);
  odv.setUint32(4, (v0h ^ v1h ^ v2h ^ v3h) >>> 0, true);
  v1l = (v1l ^ 0xdd) >>> 0;
  rounds(4);
  odv.setUint32(8, (v0l ^ v1l ^ v2l ^ v3l) >>> 0, true);
  odv.setUint32(12, (v0h ^ v1h ^ v2h ^ v3h) >>> 0, true);
}

function createJsFallbackCore(): SoftspaceCore {
  const ioView = new Uint8Array(SS_CORE_IO_CAP);
  const auxView = new Uint8Array(SS_CORE_AUX_CAP);
  const slabBuf = new ArrayBuffer(SS_CORE_SLAB_MAX_CARRIERS * 16);
  const slabView = new Uint32Array(slabBuf);
  const slabBytesView = new Uint8Array(slabBuf);
  const headerView = new Uint32Array(16);
  const keyView = new Uint8Array(SS_CORE_KEY_CAP);
  const keyDV = new DataView(keyView.buffer);
  const frameView = new Uint8Array(SS_CORE_FRAME_CAP);
  const frameDV = new DataView(frameView.buffer);
  const patchView = new Uint32Array(SS_CORE_PATCH_MAX_ENTRIES * 5);

  const PREFIX = 0x3f000000 >>> 0;
  const MANTISSA = 0x007fffff >>> 0;
  const arxMac32Carrier = (m0: number, m1: number, m2: number, idx: number, key: number): number => {
    let a = (m0 ^ ((key + 0x9e3779b9) >>> 0)) >>> 0;
    let b = (m1 ^ ((Math.imul(idx, 2654435761) + 0x85ebca6b) >>> 0)) >>> 0;
    let c = (m2 ^ ((Math.imul((key ^ idx) >>> 0, 2246822519) + 0xc2b2ae35) >>> 0)) >>> 0;
    a = (a + b) >>> 0; c = ror32((c ^ a) >>> 0, 13);
    b = (b + c) >>> 0; a = ror32((a ^ b) >>> 0, 7);
    c = (c + a) >>> 0; b = ror32((b ^ c) >>> 0, 17);
    a = (a + b) >>> 0; c = ror32((c ^ a) >>> 0, 11);
    return Math.imul((a ^ b ^ c) >>> 0, 0x27d4eb2f) >>> 0;
  };
  const packCarrier = (dst: Uint32Array, o: number, bitsLo: number, bitsHi: number, trit: number, idx: number, key: number): void => {
    const lo = (bitsLo ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
    const hi = (bitsHi ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;
    const parity = (lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff;
    const a = lo & MANTISSA;
    const b = ((lo >>> 23) | ((hi & 0x3fff) << 9)) >>> 0;
    const c = ((hi >>> 14) | ((trit & 3) << 10) | (parity << 12)) >>> 0;
    dst[o] = (PREFIX | a) >>> 0;
    dst[o + 1] = (PREFIX | b) >>> 0;
    dst[o + 2] = (PREFIX | c) >>> 0;
    dst[o + 3] = arxMac32Carrier(a, b, c, idx, key);
  };
  const validCarrier = (src: Uint32Array, o: number, trit: number, idx: number, key: number): boolean => {
    const p0 = src[o], p1 = src[o + 1], p2 = src[o + 2], p3 = src[o + 3];
    const a = p0 & MANTISSA, b = p1 & MANTISSA, c = p2 & MANTISSA;
    const lo = (a | (b << 23)) >>> 0;
    const hi = ((b >>> 9) | ((c & 1023) << 14)) >>> 0;
    const diff = (((p0 & ~MANTISSA) ^ PREFIX) | ((p1 & ~MANTISSA) ^ PREFIX) | ((p2 & ~MANTISSA) ^ PREFIX) |
      (((c >>> 10) & 3) ^ (trit & 3)) | ((c >>> 12) ^ ((lo ^ hi ^ Math.imul(trit & 3, 0x5a5)) & 0x7ff)) |
      (p3 ^ arxMac32Carrier(a, b, c, idx, key))) | 0;
    return diff === 0;
  };
  const extractLo = (p0: number, p1: number, idx: number): number =>
    (((p0 & MANTISSA) | ((p1 & MANTISSA) << 23)) ^ ((Math.imul(idx, 2654435761) + 0x9e3779b9) >>> 0)) >>> 0;
  const extractHi = (p1: number, p2: number, idx: number): number =>
    ((((p1 & MANTISSA) >>> 9) | (((p2 & MANTISSA) & 1023) << 14)) ^ ((Math.imul(idx, 2246822519) + 0x85ebca6b) >>> 0)) & 0xffffff;

  const rotl64 = (x: bigint, b: bigint): bigint => ((x << b) | (x >> (64n - b))) & MASK64;
  const sipPrfWords = (k0: bigint, k1: bigint, words: bigint[]): bigint => {
    let v0 = 0x736f6d6570736575n ^ k0, v1 = 0x646f72616e646f6dn ^ k1;
    let v2 = 0x6c7967656e657261n ^ k0, v3 = 0x7465646279746573n ^ k1;
    const rnd = (): void => {
      v0 = (v0 + v1) & MASK64; v1 = rotl64(v1, 13n) ^ v0; v0 = rotl64(v0, 32n);
      v2 = (v2 + v3) & MASK64; v3 = rotl64(v3, 16n) ^ v2;
      v0 = (v0 + v3) & MASK64; v3 = rotl64(v3, 21n) ^ v0;
      v2 = (v2 + v1) & MASK64; v1 = rotl64(v1, 17n) ^ v2; v2 = rotl64(v2, 32n);
    };
    const blk = (m: bigint): void => { v3 ^= m; rnd(); rnd(); v0 ^= m; };
    for (const w of words) blk(w);
    blk(BigInt(words.length * 8) << 56n);
    v2 ^= 0xffn;
    for (let i = 0; i < 4; i++) rnd();
    return v0 ^ v1 ^ v2 ^ v3;
  };
  const ctMemEq = (a: Uint8Array, aOff: number, b: Uint8Array, bOff: number, len: number): boolean => {
    let diff = 0;
    for (let i = 0; i < len; i++) diff |= a[aOff + i] ^ b[bOff + i];
    return diff === 0;
  };
  const arxMix64 = (x: bigint, k: bigint): bigint => {
    let v = (x ^ k) & MASK64;
    v = (v * 0xbf58476d1ce4e5b9n) & MASK64;
    v = (v ^ (v >> 30n)) & MASK64;
    v = (v * 0x94d049bb133111ebn) & MASK64;
    return (v ^ (v >> 31n)) & MASK64;
  };
  const arxMac32Hwm = (k0: bigint, k1: bigint, pay56: bigint, tag8: number): number => {
    const in0 = (pay56 & 0x00ffffffffffffffn) ^ (BigInt(tag8 & 0xff) << 56n);
    const x = arxMix64(arxMix64(in0, k0) ^ rotl64(k1, 17n), k1 ^ 0x9e3779b97f4a7c15n);
    return Number((x ^ (x >> 32n)) & 0xffffffffn) >>> 0;
  };

  // Seal state
  let sealActive = false, sealNbytes = 0, sealCount = 0, sealDomain = 0, sealEpoch = 0, sealCarrierKey = 0;
  let sealK = [0n, 0n, 0n, 0n];
  let sealSumLo = 0n, sealSumHi = 0n;
  let sealTermKeyBuf = new Uint8Array(16);
  const sealTermMsgBuf = new Uint8Array(24);
  const sealTermMsgDV = new DataView(sealTermMsgBuf.buffer);
  const sealTermOut = new Uint8Array(16);
  const sealTermOutDV = new DataView(sealTermOut.buffer);
  const patchBefore = new Uint32Array(16);
  const patchAfter = new Uint32Array(16);
  let patchDeltaLo = 0n, patchDeltaHi = 0n, patchFrom = 0, patchTo = 0, patchNbytes = 0, patchDomain = 0, patchCount = 0, patchValid = false;

  const sealTerm = (idx: number, p0: number, p1: number, p2: number, p3: number): [bigint, bigint] => {
    sealTermMsgDV.setUint32(0, idx >>> 0, true);
    sealTermMsgDV.setUint32(4, 0, true);
    sealTermMsgDV.setUint32(8, p0 >>> 0, true);
    sealTermMsgDV.setUint32(12, p1 >>> 0, true);
    sealTermMsgDV.setUint32(16, p2 >>> 0, true);
    sealTermMsgDV.setUint32(20, p3 >>> 0, true);
    jsSiphash24_128Into(sealTermKeyBuf, sealTermMsgBuf, 0, 24, sealTermOut, 0);
    return [sealTermOutDV.getBigUint64(0, true), sealTermOutDV.getBigUint64(8, true)];
  };
  const makeHeaderInto = (dst: Uint32Array, epoch: number, slo: bigint, shi: bigint): void => {
    const meta = BigInt(sealDomain >>> 0) | (BigInt(epoch >>> 0) << 32n);
    const t0 = sipPrfWords(sealK[0] ^ 0x4845414445523031n, sealK[3], [slo, shi, BigInt(sealNbytes), meta]);
    const t1 = sipPrfWords(sealK[2] ^ 0x4845414445523032n, sealK[1], [slo, shi, BigInt(sealNbytes), meta]);
    const hkey = (sealCarrierKey ^ 0x5345414c) >>> 0;
    const t0l = Number(t0 & 0xffffffffn) >>> 0, t0h = Number((t0 >> 32n) & 0xffffffffn) >>> 0;
    const t1l = Number(t1 & 0xffffffffn) >>> 0, t1h = Number((t1 >> 32n) & 0xffffffffn) >>> 0;
    const ep = epoch >>> 0;
    packCarrier(dst, 0, sealNbytes >>> 0, sealDomain & 0xffffff, 2, 0, hkey);
    packCarrier(dst, 4, ((sealDomain >>> 24) | ((ep & 0xffffff) << 8)) >>> 0, ((ep >>> 24) | ((t0l & 0xffff) << 8)) & 0xffffff, 2, 1, hkey);
    packCarrier(dst, 8, ((t0l >>> 16) | (t0h << 16)) >>> 0, ((t0h >>> 16) | ((t1l & 0xff) << 16)) & 0xffffff, 2, 2, hkey);
    packCarrier(dst, 12, ((t1l >>> 8) | (t1h << 24)) >>> 0, (t1h >>> 8) & 0xffffff, 2, 3, hkey);
  };
  const headerMatches = (epoch: number): boolean => {
    const exp = new Uint32Array(16);
    makeHeaderInto(exp, epoch, sealSumLo, sealSumHi);
    let diff = 0;
    for (let i = 0; i < 16; i++) diff |= (headerView[i] ^ exp[i]);
    return diff === 0;
  };
  const deriveSealKeys = (domain: number): void => {
    const k0 = keyDV.getBigUint64(0, true), k1 = keyDV.getBigUint64(8, true);
    const dom = BigInt(domain >>> 0);
    sealK = [
      sipPrfWords(k0, k1, [0x4c414e4530n, dom, 0n]),
      sipPrfWords(k0, k1, [0x4c414e4531n, dom, 0n]),
      sipPrfWords(k0, k1, [0x4c414e4532n, dom, 0n]),
      sipPrfWords(k0, k1, [0x4c414e4533n, dom, 0n]),
    ];
    sealCarrierKey = Number(sipPrfWords(k0, k1, [0x43415252n, dom, 0n]) & 0xffffffffn) >>> 0;
    const tkdv = new DataView(sealTermKeyBuf.buffer);
    tkdv.setBigUint64(0, sealK[0], true);
    tkdv.setBigUint64(8, sealK[1], true);
  };
  const commitRangeBuf = (fromEpoch: number, toEpoch: number, offset: number, src: Uint8Array, srcOff: number, len: number): number => {
    if (!sealActive || sealEpoch !== (fromEpoch >>> 0) || len === 0 || offset >= sealNbytes || len > sealNbytes - offset) return 0;
    if (!headerMatches(fromEpoch)) return 0;
    const first = Math.floor(offset / 7), last = Math.floor((offset + len - 1) / 7);
    for (let i = first; i <= last; i++) if (!validCarrier(slabView, i << 2, 0, i, sealCarrierKey)) return 0;
    let dLo = 0n, dHi = 0n, used = 0, overflow = false;
    const grp = new Uint8Array(7);
    for (let i = first; i <= last; i++) {
      const o = i << 2;
      const bLo = extractLo(slabView[o], slabView[o + 1], i);
      const bHi = extractHi(slabView[o + 1], slabView[o + 2], i);
      grp[0] = bLo & 0xff; grp[1] = (bLo >>> 8) & 0xff; grp[2] = (bLo >>> 16) & 0xff; grp[3] = (bLo >>> 24) & 0xff;
      grp[4] = bHi & 0xff; grp[5] = (bHi >>> 8) & 0xff; grp[6] = (bHi >>> 16) & 0xff;
      const base = i * 7;
      const from = offset > base ? offset - base : 0;
      const to = offset + len < base + 7 ? offset + len - base : 7;
      for (let k = from; k < to; k++) grp[k] = src[srcOff + base + k - offset];
      const nLo = (grp[0] | (grp[1] << 8) | (grp[2] << 16) | (grp[3] << 24)) >>> 0;
      const nHi = (grp[4] | (grp[5] << 8) | (grp[6] << 16)) >>> 0;
      if (nLo === bLo && nHi === bHi) continue;
      const o0 = slabView[o], o1 = slabView[o + 1], o2 = slabView[o + 2], o3 = slabView[o + 3];
      const [aLo, aHi] = sealTerm(i, o0, o1, o2, o3);
      packCarrier(slabView, o, nLo, nHi, 0, i, sealCarrierKey);
      const [cLo, cHi] = sealTerm(i, slabView[o], slabView[o + 1], slabView[o + 2], slabView[o + 3]);
      dLo = (dLo + cLo - aLo) & MASK64;
      dHi = (dHi + cHi - aHi) & MASK64;
      if (used < SS_CORE_PATCH_MAX_ENTRIES) {
        const po = used * 5;
        patchView[po] = i >>> 0;
        patchView[po + 1] = (o0 ^ slabView[o]) >>> 0;
        patchView[po + 2] = (o1 ^ slabView[o + 1]) >>> 0;
        patchView[po + 3] = (o2 ^ slabView[o + 2]) >>> 0;
        patchView[po + 4] = (o3 ^ slabView[o + 3]) >>> 0;
      } else {
        overflow = true;
      }
      used++;
    }
    patchBefore.set(headerView);
    patchFrom = sealEpoch;
    sealSumLo = (sealSumLo + dLo) & MASK64;
    sealSumHi = (sealSumHi + dHi) & MASK64;
    sealEpoch = toEpoch >>> 0;
    makeHeaderInto(headerView, sealEpoch, sealSumLo, sealSumHi);
    patchAfter.set(headerView);
    patchTo = sealEpoch;
    patchNbytes = sealNbytes;
    patchDomain = sealDomain;
    patchDeltaLo = dLo;
    patchDeltaHi = dHi;
    patchCount = used;
    patchValid = !overflow;
    keyDV.setBigUint64(32, sealSumLo, true);
    keyDV.setBigUint64(40, sealSumHi, true);
    keyDV.setBigUint64(48, dLo, true);
    keyDV.setBigUint64(56, dHi, true);
    return 1;
  };

  // Overlay state
  let ovActive = false, ovCap = 0, ovUsed = 0, ovLive = 0, ovTotal = 0;
  const ovSlots: { offset: number; length: number; valLen: number; idLen: number; kind: number }[] = [];
  const ioDV = new DataView(ioView.buffer);

  // FreeList & N5 state
  let flInit = false, flTotal = 0, flAlloc = 0;
  let flIntervals: { start: number; len: number }[] = [];
  let n5Active = false;
  const n5Idx: number[] = [];
  const n5Deltas: [number, number, number, number][] = [];

  // Crystal Operator Slab fallback state (flat TypedArrays, bit-exact with softspace_crystal_slab.c)
  let cslabActive = false;
  let cslabResidentWire: Uint8Array | null = null;
  let cslabOpCount = 0;
  let cslabVocabCount = 0;
  let cslabPostingCount = 0;
  let cslabTwinEdgeCount = 0;
  let cslabFlags = 0;
  let cslabEligibleCount = 0;
  const cslabHilbertKey = new Uint32Array(SS_CSLAB_MAX_OPS);
  const cslabDomainId = new Uint16Array(SS_CSLAB_MAX_OPS);
  const cslabTwinOff = new Uint16Array(SS_CSLAB_MAX_OPS);
  const cslabTwinCnt = new Uint16Array(SS_CSLAB_MAX_OPS);
  const cslabLang = new Uint8Array(SS_CSLAB_MAX_OPS);
  const cslabOpFlags = new Uint8Array(SS_CSLAB_MAX_OPS);
  const cslabTrit = new Uint8Array(SS_CSLAB_MAX_OPS);
  const cslabM15Cell = new Uint8Array(SS_CSLAB_MAX_OPS);
  const cslabHBucket = new Uint8Array(SS_CSLAB_MAX_OPS);
  const cslabM15Weight = new Float32Array(SS_CSLAB_MAX_OPS);
  const cslabN6Rep = new Uint16Array(SS_CSLAB_MAX_OPS);
  const cslabSpectra = new Float64Array(SS_CSLAB_MAX_OPS * SS_CSLAB_H32_MODES);
  const cslabCenter = new Float64Array(SS_CSLAB_H32_MODES);
  const cslabSortedKeys = new Uint32Array(SS_CSLAB_MAX_OPS);
  const cslabVocabOff = new Uint32Array(SS_CSLAB_MAX_VOCAB + 1);
  const cslabPostings = new Uint16Array(SS_CSLAB_MAX_POSTINGS);
  const cslabTwins = new Uint16Array(SS_CSLAB_MAX_TWINS);
  // Hot L1d tile scratch (reused across queries, zero per-query allocation)
  const tileRawScores = new Float64Array(SS_CSLAB_MAX_OPS);
  const tileExactHits = new Uint8Array(SS_CSLAB_MAX_OPS);
  const tilePrefixHits = new Uint8Array(SS_CSLAB_MAX_OPS);
  const tileAliasHits = new Uint8Array(SS_CSLAB_MAX_OPS);
  const tileSeenStamp = new Uint8Array(SS_CSLAB_MAX_OPS);
  const tileTriage = new Uint8Array(SS_CSLAB_MAX_OPS);
  const tileOrbitDone = new Uint8Array(SS_CSLAB_MAX_OPS);
  const tileQSpec = new Float64Array(SS_CSLAB_H32_MODES);
  const tileH32 = new Float64Array(SS_CSLAB_H32_MODES);
  const tileTopIdx = new Uint32Array(SS_CSLAB_MAX_OPS);
  const tileTopScore = new Float64Array(SS_CSLAB_MAX_OPS);
  const tileTopTwin = new Uint8Array(SS_CSLAB_MAX_OPS);
  const cslabTmpCarrier = new Uint32Array(4);
  const cslabTmpTag = new Uint8Array(16);

  const cslabExpectedBytes = (opCount: number, vocabCount: number, postingCount: number, twinCount: number): [number, number] => {
    const unpadded = 64 + opCount * 64 + opCount * 256 + 256 + opCount * 4 + (vocabCount + 1) * 4 + postingCount * 2 + twinCount * 2;
    const padded = (unpadded + 7) & ~7;
    return [unpadded, padded];
  };
  const cslabExpectedTrit = (fl: number): number =>
    (fl & SS_CSLAB_OP_ELIGIBLE) === 0 ? SS_CSLAB_TRIT_INELIGIBLE : (fl & SS_CSLAB_OP_EXEC_VERIFIED) !== 0 ? SS_CSLAB_TRIT_EXEC : SS_CSLAB_TRIT_SILICON;

  const cslabVerifyWire = (buf: Uint8Array, len: number): boolean => {
    if (len < 64) return false;
    const dv = new DataView(buf.buffer, buf.byteOffset, len);
    const magic = dv.getUint32(0, true);
    const ver = dv.getUint32(4, true);
    const opCount = dv.getUint32(8, true);
    const vocabCount = dv.getUint32(12, true);
    const postingCount = dv.getUint32(16, true);
    const twinCount = dv.getUint32(20, true);
    const carrierKey = dv.getUint32(24, true);
    const flags = dv.getUint32(28, true);
    const eligHdr = dv.getUint32(36, true);
    const totalBytes = dv.getUint32(40, true);
    const reserved0 = dv.getUint32(44, true);
    if (magic !== SS_CSLAB_MAGIC || ver !== SS_CSLAB_VERSION || reserved0 !== 0) return false;
    if (opCount > SS_CSLAB_MAX_OPS || vocabCount > SS_CSLAB_MAX_VOCAB || postingCount > SS_CSLAB_MAX_POSTINGS || twinCount > SS_CSLAB_MAX_TWINS) return false;
    const [unpadded, expectedTotal] = cslabExpectedBytes(opCount, vocabCount, postingCount, twinCount);
    if (totalBytes !== expectedTotal || len !== expectedTotal) return false;
    for (let p = unpadded; p < expectedTotal; p++) if (buf[p] !== 0) return false;
    computeCrystalSlabWireChecksum(buf, expectedTotal, carrierKey, cslabTmpTag, 0);
    if (!ctMemEq(cslabTmpTag, 0, buf, 48, 16)) return false;

    const offEntries = 64;
    const offSpectra = offEntries + opCount * 64;
    const offCenter = offSpectra + opCount * 256;
    const offSorted = offCenter + 256;
    const offVoff = offSorted + opCount * 4;
    const offPost = offVoff + (vocabCount + 1) * 4;
    const offTwins = offPost + postingCount * 2;
    let elig = 0;
    for (let i = 0; i < opCount; i++) {
      const eo = offEntries + i * 64;
      cslabTmpCarrier[0] = dv.getUint32(eo, true);
      cslabTmpCarrier[1] = dv.getUint32(eo + 4, true);
      cslabTmpCarrier[2] = dv.getUint32(eo + 8, true);
      cslabTmpCarrier[3] = dv.getUint32(eo + 12, true);
      const tOff = dv.getUint16(eo + 34, true);
      const tCnt = dv.getUint16(eo + 36, true);
      const lang = buf[eo + 42];
      const opFl = buf[eo + 43];
      const m15 = buf[eo + 44];
      const hb = buf[eo + 45];
      if (!validCarrier(cslabTmpCarrier, 0, cslabExpectedTrit(opFl), i, carrierKey)) return false;
      if (lang > 2 || m15 >= SS_CSLAB_M15_CELLS || hb >= 32) return false;
      if (tOff + tCnt > twinCount) return false;
      if ((opFl & SS_CSLAB_OP_ELIGIBLE) !== 0) elig++;
    }
    if (elig !== eligHdr) return false;
    if ((flags & SS_CSLAB_SFLAG_HAS_HILBERT) !== 0) {
      let prev = 0;
      for (let i = 0; i < opCount; i++) {
        const cur = dv.getUint32(offSorted + i * 4, true);
        if (i > 0 && cur < prev) return false;
        prev = cur;
      }
    }
    let prevOff = 0;
    for (let v = 0; v <= vocabCount; v++) {
      const curOff = dv.getUint32(offVoff + v * 4, true);
      if (v === 0 && curOff !== 0) return false;
      if (curOff < prevOff || curOff > postingCount) return false;
      prevOff = curOff;
    }
    if (prevOff !== postingCount) return false;
    for (let p = 0; p < postingCount; p++) if (dv.getUint16(offPost + p * 2, true) >= opCount) return false;
    for (let t = 0; t < twinCount; t++) if (dv.getUint16(offTwins + t * 2, true) >= opCount) return false;
    return true;
  };

  const cslabLoadWire = (buf: Uint8Array, len: number): void => {
    const dv = new DataView(buf.buffer, buf.byteOffset, len);
    cslabOpCount = dv.getUint32(8, true);
    cslabVocabCount = dv.getUint32(12, true);
    cslabPostingCount = dv.getUint32(16, true);
    cslabTwinEdgeCount = dv.getUint32(20, true);
    cslabFlags = dv.getUint32(28, true);
    cslabEligibleCount = dv.getUint32(36, true);
    const totalBytes = dv.getUint32(40, true);
    cslabResidentWire = buf.slice(0, totalBytes);

    const offEntries = 64;
    const offSpectra = offEntries + cslabOpCount * 64;
    const offCenter = offSpectra + cslabOpCount * 256;
    const offSorted = offCenter + 256;
    const offVoff = offSorted + cslabOpCount * 4;
    const offPost = offVoff + (cslabVocabCount + 1) * 4;
    const offTwins = offPost + cslabPostingCount * 2;

    for (let i = 0; i < cslabOpCount; i++) {
      const eo = offEntries + i * 64;
      cslabTrit[i] = (dv.getUint32(eo + 8, true) >>> 10) & 3;
      cslabHilbertKey[i] = dv.getUint32(eo + 24, true);
      cslabDomainId[i] = dv.getUint16(eo + 32, true);
      cslabTwinOff[i] = dv.getUint16(eo + 34, true);
      cslabTwinCnt[i] = dv.getUint16(eo + 36, true);
      cslabLang[i] = buf[eo + 42];
      cslabOpFlags[i] = buf[eo + 43];
      cslabM15Cell[i] = buf[eo + 44];
      cslabHBucket[i] = buf[eo + 45];
      cslabM15Weight[i] = dv.getFloat32(eo + 56, true);
      const so = offSpectra + i * 256;
      const dstBase = i * 32;
      for (let k = 0; k < 32; k++) cslabSpectra[dstBase + k] = dv.getFloat64(so + k * 8, true);
    }
    for (let k = 0; k < 32; k++) cslabCenter[k] = dv.getFloat64(offCenter + k * 8, true);
    for (let i = 0; i < cslabOpCount; i++) cslabSortedKeys[i] = dv.getUint32(offSorted + i * 4, true);
    for (let v = 0; v <= cslabVocabCount; v++) cslabVocabOff[v] = dv.getUint32(offVoff + v * 4, true);
    for (let p = 0; p < cslabPostingCount; p++) cslabPostings[p] = dv.getUint16(offPost + p * 2, true);
    for (let t = 0; t < cslabTwinEdgeCount; t++) cslabTwins[t] = dv.getUint16(offTwins + t * 2, true);

    // Build N6 canonical Z_2 symmetry orbits
    const repMap = new Map<string, number>();
    for (let i = 0; i < cslabOpCount; i++) {
      cslabN6Rep[i] = i;
      if (cslabTrit[i] === 0) continue;
      const base = i * 32;
      let sign = 1;
      for (let k = 0; k < 32; k++) {
        if (cslabSpectra[base + k] > 0) { sign = 1; break; }
        if (cslabSpectra[base + k] < 0) { sign = -1; break; }
      }
      let keyStr = '';
      for (let k = 0; k < 32; k++) {
        const v = sign * cslabSpectra[base + k];
        keyStr += (v === 0 ? 0 : v) + ',';
      }
      const existing = repMap.get(keyStr);
      if (existing !== undefined) cslabN6Rep[i] = existing;
      else repMap.set(keyStr, i);
    }
    cslabActive = true;
  };

  const cslabBalancedHilbert = (qSpec: Float64Array): number => {
    const H32_NORM = 1 / Math.sqrt(32);
    for (let k = 0; k < 32; k++) {
      const v = qSpec[k];
      tileH32[k] = Number.isFinite(v) ? v : 0;
    }
    for (let len = 1; len < 32; len <<= 1) {
      for (let i = 0; i < 32; i += len << 1) {
        for (let j = 0; j < len; j++) {
          const u = tileH32[i + j], v = tileH32[i + j + len];
          tileH32[i + j] = u + v;
          tileH32[i + j + len] = u - v;
        }
      }
    }
    for (let k = 0; k < 32; k++) tileH32[k] *= H32_NORM;
    let x = 0, y = 0;
    for (let k = 0; k < 32; k++) {
      const bit = tileH32[k] - cslabCenter[k] >= 0 ? 1 : 0;
      if ((k & 1) === 0) x = (x << 1) | bit;
      else y = (y << 1) | bit;
    }
    x &= 0xffff; y &= 0xffff;
    let d = 0;
    for (let s = 1 << 15; s > 0; s >>= 1) {
      const rx = (x & s) > 0 ? 1 : 0;
      const ry = (y & s) > 0 ? 1 : 0;
      d = (d + s * s * ((3 * rx) ^ ry)) >>> 0;
      if (ry === 0) {
        if (rx === 1) { x = (s - 1 - x) & 0xffff; y = (s - 1 - y) & 0xffff; }
        const t = x; x = y; y = t;
      }
    }
    if (cslabOpCount === 0 || (cslabFlags & SS_CSLAB_SFLAG_HAS_HILBERT) === 0) return d >>> 0;
    let lo = 0, hi = cslabOpCount;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (cslabSortedKeys[mid] < d) lo = mid + 1; else hi = mid; }
    const lower = lo;
    hi = cslabOpCount;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (cslabSortedKeys[mid] <= d) lo = mid + 1; else hi = mid; }
    const upper = lo;
    return Math.min(4294967295, Math.floor(((lower + upper) * 0.5 * 4294967296) / cslabOpCount)) >>> 0;
  };

  const cslabAbsDot32 = (q: Float64Array, opIdx: number): number => {
    const base = opIdx * 32;
    let dot = 0;
    for (let k = 0; k < 32; k++) dot += q[k] * cslabSpectra[base + k];
    return Math.abs(dot);
  };

  const cslabQuery = (
    qBuf: Uint8Array, qOff: number, qLen: number, topK: number, extraFlags: number,
    oBuf: Uint8Array, oOff: number, oCap: number,
  ): number => {
    if (!cslabActive || qLen < SS_CSLAB_QUERY_HDR_BYTES || oCap < SS_CSLAB_RESULT_HDR_BYTES) return -1;
    const qdv = new DataView(qBuf.buffer, qBuf.byteOffset + qOff, qLen);
    const odv = new DataView(oBuf.buffer, oBuf.byteOffset + oOff, oCap);
    for (let k = 0; k < 32; k++) tileQSpec[k] = qdv.getFloat64(k * 8, true);
    let qHilbert = qdv.getUint32(256, true);
    const prefLang = qdv.getInt32(260, true);
    const hBucketMask = qdv.getUint32(264, true);
    const domFilter = qdv.getUint32(268, true);
    const minTrit = Math.max(1, qdv.getUint32(272, true));
    const qGroupCount = qdv.getUint32(276, true);
    const payU16Count = qdv.getUint32(280, true);
    const qFlags = (qdv.getUint32(284, true) | extraFlags) >>> 0;
    if (qGroupCount > SS_CSLAB_MAX_QUERY_GROUPS || SS_CSLAB_QUERY_HDR_BYTES + payU16Count * 2 > qLen) return -1;
    if ((qFlags & SS_CSLAB_QFLAG_COMPUTE_HILBERT) !== 0) qHilbert = cslabBalancedHilbert(tileQSpec);

    let triagedIn = 0;
    for (let i = 0; i < cslabOpCount; i++) {
      tileExactHits[i] = 0; tilePrefixHits[i] = 0; tileAliasHits[i] = 0; tileSeenStamp[i] = 0; tileOrbitDone[i] = 0;
      const ok = cslabTrit[i] >= minTrit &&
        (domFilter === 0xffffffff || cslabDomainId[i] === domFilter) &&
        ((hBucketMask >>> cslabHBucket[i]) & 1) !== 0;
      tileTriage[i] = ok ? 1 : 0;
      if (ok) triagedIn++;
    }

    let qpos = 0;
    for (let g = 0; g < qGroupCount; g++) {
      if (qpos + 3 > payU16Count) return -1;
      const exactTok = qdv.getUint16(SS_CSLAB_QUERY_HDR_BYTES + (qpos + 0) * 2, true);
      const pCnt = qdv.getUint16(SS_CSLAB_QUERY_HDR_BYTES + (qpos + 1) * 2, true);
      const aCnt = qdv.getUint16(SS_CSLAB_QUERY_HDR_BYTES + (qpos + 2) * 2, true);
      qpos += 3;
      if (qpos + pCnt + aCnt > payU16Count) return -1;
      const sg = (g + 1) & 0x3f;
      if (exactTok !== 0xffff && exactTok < cslabVocabCount) {
        const p0 = cslabVocabOff[exactTok], p1 = cslabVocabOff[exactTok + 1];
        for (let p = p0; p < p1; p++) {
          const op = cslabPostings[p];
          if (tileExactHits[op] < 255) tileExactHits[op]++;
          tileSeenStamp[op] = sg | 0x80;
        }
      }
      for (let k = 0; k < pCnt; k++) {
        const pt = qdv.getUint16(SS_CSLAB_QUERY_HDR_BYTES + (qpos + k) * 2, true);
        if (pt >= cslabVocabCount) continue;
        const p0 = cslabVocabOff[pt], p1 = cslabVocabOff[pt + 1];
        for (let p = p0; p < p1; p++) {
          const op = cslabPostings[p];
          if ((tileSeenStamp[op] & 0x3f) !== sg) {
            if (tilePrefixHits[op] < 255) tilePrefixHits[op]++;
            tileSeenStamp[op] = sg | 0x40;
          }
        }
      }
      qpos += pCnt;
      if (aCnt > 0) {
        const sa = sg | 0xc0;
        for (let k = 0; k < aCnt; k++) {
          const at = qdv.getUint16(SS_CSLAB_QUERY_HDR_BYTES + (qpos + k) * 2, true);
          if (at >= cslabVocabCount) continue;
          const p0 = cslabVocabOff[at], p1 = cslabVocabOff[at + 1];
          for (let p = p0; p < p1; p++) {
            const op = cslabPostings[p];
            if (tileSeenStamp[op] !== sa) {
              if (tileAliasHits[op] < 255) tileAliasHits[op]++;
              tileSeenStamp[op] = sa;
            }
          }
        }
        qpos += aCnt;
      }
    }

    let n6Evals = 0, n6Reused = 0;
    for (let i = 0; i < cslabOpCount; i++) {
      if (!tileTriage[i]) continue;
      const rep = cslabN6Rep[i];
      if (!tileOrbitDone[rep]) {
        tileRawScores[rep] = cslabAbsDot32(tileQSpec, rep);
        tileOrbitDone[rep] = 1;
        n6Evals++;
      } else {
        n6Reused++;
      }
      if (i !== rep) tileRawScores[i] = tileRawScores[rep];
    }

    const hasPrefLang = prefLang >= 0 && prefLang <= 2;
    const useM15 = (qFlags & SS_CSLAB_QFLAG_M15_WEIGHTED) !== 0;
    for (let i = 0; i < cslabOpCount; i++) {
      if (!tileTriage[i]) continue;
      const cosVal = tileRawScores[i];
      const hDist = Math.abs(cslabHilbertKey[i] - qHilbert) / 0xffffffff;
      const langBonus = hasPrefLang ? (cslabLang[i] === prefLang ? 0.85 : -0.35) : 0;
      const fl = cslabOpFlags[i];
      const execBonus = (fl & SS_CSLAB_OP_EXEC_VERIFIED) !== 0 ? 1.15 : (fl & SS_CSLAB_OP_SILICON_VERIFIED) !== 0 ? 0.35 : 0;
      const symBonus = (fl & SS_CSLAB_OP_HAS_SYMBOLS) !== 0 ? 0.2 : 0;
      let pAcc = 0;
      for (let pk = 0; pk < tilePrefixHits[i]; pk++) pAcc += 0.55;
      let sc = tileExactHits[i] * 1.35 + tileAliasHits[i] * 1.35 + pAcc * 0.75 + cosVal * 0.65 + (1 - hDist) * 0.20 + langBonus + execBonus + symBonus;
      if (useM15) sc += cslabM15Weight[i] * 0.05;
      tileRawScores[i] = sc;
    }

    const maxOut = Math.floor((oCap - SS_CSLAB_RESULT_HDR_BYTES) / 16);
    const effK = Math.min(topK, triagedIn, maxOut);
    let kept = 0;
    for (let i = 0; i < cslabOpCount; i++) {
      if (!tileTriage[i]) continue;
      const base = tileRawScores[i];
      let twinBoost = 0;
      const t0 = cslabTwinOff[i], t1 = t0 + cslabTwinCnt[i];
      for (let t = t0; t < t1; t++) {
        const nb = cslabTwins[t];
        if (tileTriage[nb]) {
          const nbSc = tileRawScores[nb];
          if (nbSc > 2.4) twinBoost = Math.max(twinBoost, (nbSc - 2.0) * 0.14);
        }
      }
      const fin = base + twinBoost;
      const vt = twinBoost > 0.05 ? 1 : 0;
      if (effK === 0) continue;
      if (kept === effK && (fin < tileTopScore[kept - 1] || (fin === tileTopScore[kept - 1] && i > tileTopIdx[kept - 1]))) continue;
      let pos = kept < effK ? kept++ : effK - 1;
      while (pos > 0 && (fin > tileTopScore[pos - 1] || (fin === tileTopScore[pos - 1] && i < tileTopIdx[pos - 1]))) {
        tileTopScore[pos] = tileTopScore[pos - 1];
        tileTopIdx[pos] = tileTopIdx[pos - 1];
        tileTopTwin[pos] = tileTopTwin[pos - 1];
        pos--;
      }
      tileTopScore[pos] = fin;
      tileTopIdx[pos] = i;
      tileTopTwin[pos] = vt;
    }

    for (let k = 0; k < kept; k++) {
      const op = tileTopIdx[k];
      const hOff = SS_CSLAB_RESULT_HDR_BYTES + k * 16;
      odv.setFloat64(hOff, tileTopScore[k], true);
      odv.setUint32(hOff + 8, op, true);
      odv.setUint32(hOff + 12, (tileTopTwin[k] | (cslabTrit[op] << 1) | (cslabM15Cell[op] << 8)) >>> 0, true);
    }

    let symL1 = 0;
    if ((qFlags & SS_CSLAB_QFLAG_N6_VERIFY) !== 0) {
      const negQ = new Float64Array(32);
      for (let k = 0; k < 32; k++) negQ[k] = -tileQSpec[k];
      for (let i = 0; i < cslabOpCount; i++) {
        if (cslabTrit[i] === 0) continue;
        const d0 = cslabAbsDot32(tileQSpec, i);
        const dq = cslabAbsDot32(tileQSpec, cslabN6Rep[i]);
        const dc = cslabAbsDot32(negQ, i);
        symL1 += Math.abs(d0 - dq) + Math.abs(d0 - dc);
      }
    }

    odv.setUint32(0, kept, true);
    odv.setUint32(4, cslabEligibleCount, true);
    odv.setUint32(8, triagedIn, true);
    odv.setUint32(12, n6Evals, true);
    odv.setUint32(16, n6Reused, true);
    odv.setUint32(20, qHilbert >>> 0, true);
    odv.setFloat64(24, symL1, true);
    return kept;
  };

  const sl2Det = (a: number, b: number, c: number, d: number): number =>
    (((a * d) % SS_CORE_SL2_PRIME) + SS_CORE_SL2_PRIME - ((b * c) % SS_CORE_SL2_PRIME)) % SS_CORE_SL2_PRIME;

  const merkle16Into = (src: Uint8Array, off: number, len: number, out: Uint8Array, outOff: number): void => {
    const chunk = Math.ceil(len / 16);
    const lv: Uint8Array[] = Array.from({ length: 16 }, () => new Uint8Array(32));
    for (let i = 0; i < 16; i++) {
      const s = i * chunk;
      const take = s < len ? Math.min(chunk, len - s) : 0;
      jsSha256Into(src, off + s, take, lv[i], 0);
    }
    const pair = new Uint8Array(64);
    for (let n = 16; n > 1; n >>= 1) {
      for (let i = 0; i < (n >> 1); i++) {
        pair.set(lv[2 * i], 0);
        pair.set(lv[2 * i + 1], 32);
        jsSha256Into(pair, 0, 64, lv[i], 0);
      }
    }
    out.set(lv[0], outOff);
  };

  const raw: RawCoreWasmExports = {
    memory: null as unknown as WebAssembly.Memory,
    ss_core_io_ptr: () => 0,
    ss_core_io_cap: () => SS_CORE_IO_CAP,
    ss_core_aux_ptr: () => 0,
    ss_core_aux_cap: () => SS_CORE_AUX_CAP,
    ss_core_slab_ptr: () => 0,
    ss_core_slab_cap: () => SS_CORE_SLAB_MAX_CARRIERS,
    ss_core_header_ptr: () => 0,
    ss_core_key_ptr: () => 0,
    ss_core_patch_ptr: () => 0,
    ss_core_patch_cap: () => SS_CORE_PATCH_MAX_ENTRIES,
    ss_core_frame_ptr: () => 0,

    ss_core_seal_init(nbytes, domain, epoch) {
      if (nbytes === 0 || nbytes > SS_CORE_IO_CAP) return 0;
      const count = Math.ceil(nbytes / 7);
      deriveSealKeys(domain);
      sealNbytes = nbytes; sealCount = count; sealDomain = domain >>> 0; sealEpoch = epoch >>> 0;
      let slo = 0n, shi = 0n;
      const full = Math.floor(nbytes / 7);
      for (let i = 0; i < count; i++) {
        const off = i * 7, glen = i < full ? 7 : nbytes - off;
        let lo = 0, hi = 0;
        for (let k = 0; k < glen; k++) {
          if (k < 4) lo = (lo | (ioView[off + k] << (8 * k))) >>> 0;
          else hi = (hi | (ioView[off + k] << (8 * (k - 4)))) >>> 0;
        }
        const o = i << 2;
        packCarrier(slabView, o, lo, hi, 0, i, sealCarrierKey);
        const [tLo, tHi] = sealTerm(i, slabView[o], slabView[o + 1], slabView[o + 2], slabView[o + 3]);
        slo = (slo + tLo) & MASK64; shi = (shi + tHi) & MASK64;
      }
      sealSumLo = slo; sealSumHi = shi;
      makeHeaderInto(headerView, sealEpoch, slo, shi);
      sealActive = true;
      keyDV.setBigUint64(32, slo, true); keyDV.setBigUint64(40, shi, true);
      return 1;
    },
    ss_core_seal_restore(nbytes, domain, epoch) {
      if (nbytes === 0 || nbytes > SS_CORE_IO_CAP) return 0;
      const count = Math.ceil(nbytes / 7);
      deriveSealKeys(domain);
      sealNbytes = nbytes; sealCount = count; sealDomain = domain >>> 0; sealEpoch = epoch >>> 0;
      let slo = 0n, shi = 0n, ok = true;
      for (let i = 0; i < count; i++) {
        const o = i << 2;
        if (!validCarrier(slabView, o, 0, i, sealCarrierKey)) ok = false;
        const [tLo, tHi] = sealTerm(i, slabView[o], slabView[o + 1], slabView[o + 2], slabView[o + 3]);
        slo = (slo + tLo) & MASK64; shi = (shi + tHi) & MASK64;
      }
      sealSumLo = slo; sealSumHi = shi;
      if (!ok || !headerMatches(epoch)) { sealActive = false; return 0; }
      sealActive = true;
      keyDV.setBigUint64(32, slo, true); keyDV.setBigUint64(40, shi, true);
      return 1;
    },
    ss_core_seal_commit_range(fromEpoch, toEpoch, offset, len) {
      return commitRangeBuf(fromEpoch, toEpoch, offset, ioView, 0, len);
    },
    ss_core_seal_verify(expectedEpoch) {
      if (!sealActive || sealEpoch !== (expectedEpoch >>> 0)) return 0;
      let slo = 0n, shi = 0n, ok = true;
      for (let i = 0; i < sealCount; i++) {
        const o = i << 2;
        if (!validCarrier(slabView, o, 0, i, sealCarrierKey)) ok = false;
        const [tLo, tHi] = sealTerm(i, slabView[o], slabView[o + 1], slabView[o + 2], slabView[o + 3]);
        slo = (slo + tLo) & MASK64; shi = (shi + tHi) & MASK64;
      }
      return ok && slo === sealSumLo && shi === sealSumHi && headerMatches(expectedEpoch) ? 1 : 0;
    },
    ss_core_seal_read(expectedEpoch) {
      if (this.ss_core_seal_verify(expectedEpoch) !== 1) { auxView.fill(0, 0, sealNbytes); return 0; }
      const full = Math.floor(sealNbytes / 7);
      for (let i = 0; i < sealCount; i++) {
        const o = i << 2, off = i * 7, glen = i < full ? 7 : sealNbytes - off;
        const lo = extractLo(slabView[o], slabView[o + 1], i);
        const hi = extractHi(slabView[o + 1], slabView[o + 2], i);
        for (let k = 0; k < glen; k++) auxView[off + k] = k < 4 ? ((lo >>> (k * 8)) & 0xff) : ((hi >>> ((k - 4) * 8)) & 0xff);
      }
      return sealNbytes;
    },
    ss_core_seal_read_range(expectedEpoch, offset, len) {
      if (!sealActive || sealEpoch !== (expectedEpoch >>> 0) || len === 0 || offset >= sealNbytes || len > sealNbytes - offset) return 0;
      if (!headerMatches(expectedEpoch)) return 0;
      const first = Math.floor(offset / 7), last = Math.floor((offset + len - 1) / 7);
      let ok = true;
      const grp = new Uint8Array(7);
      for (let i = first; i <= last; i++) {
        const o = i << 2;
        if (!validCarrier(slabView, o, 0, i, sealCarrierKey)) ok = false;
        const lo = extractLo(slabView[o], slabView[o + 1], i);
        const hi = extractHi(slabView[o + 1], slabView[o + 2], i);
        grp[0] = lo & 0xff; grp[1] = (lo >>> 8) & 0xff; grp[2] = (lo >>> 16) & 0xff; grp[3] = (lo >>> 24) & 0xff;
        grp[4] = hi & 0xff; grp[5] = (hi >>> 8) & 0xff; grp[6] = (hi >>> 16) & 0xff;
        const base = i * 7;
        const from = offset > base ? offset - base : 0;
        const to = offset + len < base + 7 ? offset + len - base : 7;
        auxView.set(grp.subarray(from, to), base + from - offset);
      }
      if (!ok) { auxView.fill(0, 0, len); return 0; }
      return 1;
    },
    ss_core_seal_patch_count: () => patchCount,
    ss_core_seal_patch_toggle() {
      if (!sealActive || !patchValid || sealNbytes !== patchNbytes || sealDomain !== patchDomain) return 0;
      const eqH = (a: Uint32Array, b: Uint32Array): boolean => a.every((v, i) => v === b[i]);
      let forward = false, target: Uint32Array, targetEpoch = 0;
      if (sealEpoch === patchFrom && eqH(headerView, patchBefore)) { forward = true; target = patchAfter; targetEpoch = patchTo; }
      else if (sealEpoch === patchTo && eqH(headerView, patchAfter)) { forward = false; target = patchBefore; targetEpoch = patchFrom; }
      else return 0;
      if (!headerMatches(sealEpoch)) return 0;
      const nextLo = forward ? (sealSumLo + patchDeltaLo) & MASK64 : (sealSumLo - patchDeltaLo) & MASK64;
      const nextHi = forward ? (sealSumHi + patchDeltaHi) & MASK64 : (sealSumHi - patchDeltaHi) & MASK64;
      const exp = new Uint32Array(16);
      makeHeaderInto(exp, targetEpoch, nextLo, nextHi);
      if (!eqH(exp, target)) return 0;
      let cLo = 0n, cHi = 0n;
      for (let j = 0; j < patchCount; j++) {
        const po = j * 5, idx = patchView[po], o = idx << 2;
        if (idx >= sealCount) return 0;
        const o0 = slabView[o], o1 = slabView[o + 1], o2 = slabView[o + 2], o3 = slabView[o + 3];
        const f0 = (o0 ^ patchView[po + 1]) >>> 0, f1 = (o1 ^ patchView[po + 2]) >>> 0;
        const f2 = (o2 ^ patchView[po + 3]) >>> 0, f3 = (o3 ^ patchView[po + 4]) >>> 0;
        const tmp = new Uint32Array([f0, f1, f2, f3]);
        if (!validCarrier(slabView, o, 0, idx, sealCarrierKey) || !validCarrier(tmp, 0, 0, idx, sealCarrierKey)) return 0;
        const [aLo, aHi] = sealTerm(idx, o0, o1, o2, o3);
        const [bLo, bHi] = sealTerm(idx, f0, f1, f2, f3);
        cLo = (cLo + bLo - aLo) & MASK64; cHi = (cHi + bHi - aHi) & MASK64;
      }
      const wLo = forward ? patchDeltaLo : (-patchDeltaLo & MASK64);
      const wHi = forward ? patchDeltaHi : (-patchDeltaHi & MASK64);
      if (cLo !== wLo || cHi !== wHi) return 0;
      for (let j = 0; j < patchCount; j++) {
        const po = j * 5, o = patchView[po] << 2;
        slabView[o] ^= patchView[po + 1]; slabView[o + 1] ^= patchView[po + 2];
        slabView[o + 2] ^= patchView[po + 3]; slabView[o + 3] ^= patchView[po + 4];
      }
      sealSumLo = nextLo; sealSumHi = nextHi; sealEpoch = targetEpoch;
      headerView.set(target);
      keyDV.setBigUint64(32, sealSumLo, true); keyDV.setBigUint64(40, sealSumHi, true);
      return 1;
    },
    ss_core_seal_epoch: () => sealEpoch,
    ss_core_seal_nbytes: () => sealNbytes,
    ss_core_seal_count: () => sealCount,

    ss_core_overlay_create(capacity) {
      if (capacity < 96 || capacity > SS_CORE_IO_CAP) return 0;
      ioView.fill(0, 0, capacity);
      ioDV.setUint32(0, 0x4c564f53, true); ioDV.setUint32(4, 1, true); ioDV.setUint32(8, 32, true);
      if (this.ss_core_seal_init(capacity, 0x534f564c, 1) !== 1) return 0;
      ovActive = true; ovCap = capacity; ovUsed = 32; ovLive = 0; ovTotal = 0; ovSlots.length = 0;
      return 1;
    },
    ss_core_overlay_put(kind, idLen, valLen) {
      if (!ovActive || kind >= 8 || idLen > 0xffff) return 0;
      const recLen = 8 + idLen + valLen;
      if (ovUsed + recLen > ovCap) return 0;
      const idx = ovSlots.findIndex((s) => s.kind === kind && s.idLen === idLen && ctMemEq(ioView, s.offset + 8, auxView, 0, idLen));
      if (idx >= 0) {
        const s = ovSlots[idx];
        if (s.valLen === valLen && ctMemEq(ioView, s.offset + 8 + s.idLen, auxView, idLen, valLen)) return 2;
      }
      const off = ovUsed;
      ioView[off] = 1; ioView[off + 1] = kind;
      ioDV.setUint16(off + 2, idLen, true); ioDV.setUint32(off + 4, valLen, true);
      ioView.set(auxView.subarray(0, idLen), off + 8);
      ioView.set(auxView.subarray(idLen, idLen + valLen), off + 8 + idLen);
      const nextUsed = ovUsed + recLen, nextLive = ovLive + (idx >= 0 ? 0 : 1), nextTotal = ovTotal + 1;
      if (idx >= 0) {
        const r = Uint8Array.of(2);
        if (commitRangeBuf(sealEpoch, sealEpoch + 1, ovSlots[idx].offset, r, 0, 1) !== 1) return 0;
        ioView[ovSlots[idx].offset] = 2;
        ovSlots.splice(idx, 1);
      }
      if (commitRangeBuf(sealEpoch, sealEpoch + 1, off, ioView, off, recLen) !== 1) return 0;
      const hdr = new Uint8Array(32);
      const hdv = new DataView(hdr.buffer);
      hdv.setUint32(0, 0x4c564f53, true); hdv.setUint32(4, 1, true);
      hdv.setUint32(8, nextUsed, true); hdv.setUint32(12, nextLive, true); hdv.setUint32(16, nextTotal, true);
      if (commitRangeBuf(sealEpoch, sealEpoch + 1, 0, hdr, 0, 32) !== 1) return 0;
      ioView.set(hdr, 0);
      ovSlots.push({ offset: off, length: recLen, valLen, idLen, kind });
      ovUsed = nextUsed; ovLive = nextLive; ovTotal = nextTotal;
      return 1;
    },
    ss_core_overlay_get(kind, idLen) {
      if (!ovActive || kind >= 8) return 0xffffffff;
      const s = ovSlots.find((x) => x.kind === kind && x.idLen === idLen && ctMemEq(ioView, x.offset + 8, auxView, 0, idLen));
      if (!s) return 0xffffffff;
      auxView.set(ioView.subarray(s.offset + 8 + s.idLen, s.offset + 8 + s.idLen + s.valLen), 0);
      return s.valLen;
    },
    ss_core_overlay_remove(kind, idLen) {
      if (!ovActive || kind >= 8) return 0;
      const idx = ovSlots.findIndex((x) => x.kind === kind && x.idLen === idLen && ctMemEq(ioView, x.offset + 8, auxView, 0, idLen));
      if (idx < 0) return 2;
      const r = Uint8Array.of(2);
      if (commitRangeBuf(sealEpoch, sealEpoch + 1, ovSlots[idx].offset, r, 0, 1) !== 1) return 0;
      const hdr = new Uint8Array(32);
      const hdv = new DataView(hdr.buffer);
      hdv.setUint32(0, 0x4c564f53, true); hdv.setUint32(4, 1, true);
      hdv.setUint32(8, ovUsed, true); hdv.setUint32(12, ovLive - 1, true); hdv.setUint32(16, ovTotal, true);
      if (commitRangeBuf(sealEpoch, sealEpoch + 1, 0, hdr, 0, 32) !== 1) return 0;
      ioView[ovSlots[idx].offset] = 2; ioView.set(hdr, 0);
      ovSlots.splice(idx, 1); ovLive--;
      return 1;
    },
    ss_core_overlay_verify() { return ovActive ? this.ss_core_seal_verify(sealEpoch) : 0; },

    ss_core_siphash24_128(msgOff, msgLen, outOff) {
      jsSiphash24_128Into(keyView, ioView, msgOff, msgLen, auxView, outOff);
      return 1;
    },
    ss_core_siphash24_128_batch(count, msgLen) {
      for (let i = 0; i < count; i++) jsSiphash24_128Into(keyView, ioView, i * msgLen, msgLen, auxView, i * 16);
      return count;
    },
    ss_core_sha256(msgOff, msgLen, outOff) { jsSha256Into(ioView, msgOff, msgLen, auxView, outOff); return 1; },
    ss_core_merkle16_sha256(msgOff, msgLen, outOff) { merkle16Into(ioView, msgOff, msgLen, auxView, outOff); return 1; },
    ss_core_dk_chain_advance(inOff, outOff) {
      const dom = new Uint8Array(36);
      dom[0] = 0x44; dom[1] = 0x4b; dom[2] = 0x43; dom[3] = 0x48;
      dom.set(ioView.subarray(inOff, inOff + 32), 4);
      jsSha256Into(dom, 0, 36, auxView, outOff);
      return 1;
    },

    ss_core_daat20_seal() {
      const k0 = keyDV.getBigUint64(16, true), k1 = keyDV.getBigUint64(24, true);
      frameDV.setUint16(0, 0xda02, true);
      const mix = arxMix64(frameDV.getBigUint64(0, true) ^ k0, frameDV.getBigUint64(8, true) ^ k1);
      frameDV.setUint32(16, Number((mix ^ (mix >> 32n)) & 0xffffffffn) >>> 0, true);
      return 1;
    },
    ss_core_daat20_verify() {
      if (frameDV.getUint16(0, true) !== 0xda02) return 0;
      const got = frameDV.getUint32(16, true);
      const k0 = keyDV.getBigUint64(16, true), k1 = keyDV.getBigUint64(24, true);
      const mix = arxMix64(frameDV.getBigUint64(0, true) ^ k0, frameDV.getBigUint64(8, true) ^ k1);
      return got === (Number((mix ^ (mix >> 32n)) & 0xffffffffn) >>> 0) ? 1 : 0;
    },

    ss_core_hwm1_sl2_seal() {
      const a = frameDV.getUint16(12, true) % SS_CORE_SL2_PRIME;
      const b = frameDV.getUint16(14, true) % SS_CORE_SL2_PRIME;
      const c = frameDV.getUint16(16, true) % SS_CORE_SL2_PRIME;
      const d = frameDV.getUint16(18, true) % SS_CORE_SL2_PRIME;
      if (sl2Det(a, b, c, d) !== 1) return 0;
      frameDV.setUint32(0, 0x314d5748, true);
      const q = frameDV.getUint16(8, true) % SS_CORE_SL2_PRIME;
      const p = frameDV.getUint16(10, true) % SS_CORE_SL2_PRIME;
      frameDV.setUint16(8, q, true); frameDV.setUint16(10, p, true);
      frameDV.setUint16(12, a, true); frameDV.setUint16(14, b, true);
      frameDV.setUint16(16, c, true); frameDV.setUint16(18, d, true);
      const k0 = keyDV.getBigUint64(16, true), k1 = keyDV.getBigUint64(24, true);
      const pay = (frameDV.getBigUint64(24, true) ^ (BigInt(q) << 16n) ^ BigInt(p)) & 0x00ffffffffffffffn;
      frameDV.setUint32(20, arxMac32Hwm(k0, k1, pay, frameDV.getInt32(4, true) & 0xff), true);
      jsSiphash24_128Into(keyView, frameView, 0, 72, frameView, 72);
      return 1;
    },
    ss_core_hwm1_sl2_step(forward) {
      const P = SS_CORE_SL2_PRIME;
      const q = frameDV.getUint16(8, true) % P, p = frameDV.getUint16(10, true) % P;
      const a = frameDV.getUint16(12, true) % P, b = frameDV.getUint16(14, true) % P;
      const c = frameDV.getUint16(16, true) % P, d = frameDV.getUint16(18, true) % P;
      if (sl2Det(a, b, c, d) !== 1) return 0;
      const se = frameDV.getInt32(4, true);
      if (forward) {
        frameDV.setUint16(8, (a * q + b * p) % P, true);
        frameDV.setUint16(10, (c * q + d * p) % P, true);
        frameDV.setInt32(4, (se + 1) | 0, true);
      } else {
        frameDV.setUint16(8, (d * q + (P - b) * p) % P, true);
        frameDV.setUint16(10, ((P - c) * q + a * p) % P, true);
        frameDV.setInt32(4, (se - 1) | 0, true);
      }
      return this.ss_core_hwm1_sl2_seal();
    },
    ss_core_hwm1_sl2_verify() {
      if (frameDV.getUint32(0, true) !== 0x314d5748) return 0;
      const q = frameDV.getUint16(8, true), p = frameDV.getUint16(10, true);
      const a = frameDV.getUint16(12, true), b = frameDV.getUint16(14, true);
      const c = frameDV.getUint16(16, true), d = frameDV.getUint16(18, true);
      if (q >= SS_CORE_SL2_PRIME || p >= SS_CORE_SL2_PRIME || a >= SS_CORE_SL2_PRIME ||
          b >= SS_CORE_SL2_PRIME || c >= SS_CORE_SL2_PRIME || d >= SS_CORE_SL2_PRIME) return 0;
      if (sl2Det(a, b, c, d) !== 1) return 0;
      const k0 = keyDV.getBigUint64(16, true), k1 = keyDV.getBigUint64(24, true);
      const pay = (frameDV.getBigUint64(24, true) ^ (BigInt(q) << 16n) ^ BigInt(p)) & 0x00ffffffffffffffn;
      if (arxMac32Hwm(k0, k1, pay, frameDV.getInt32(4, true) & 0xff) !== frameDV.getUint32(20, true)) return 0;
      const exp = new Uint8Array(16);
      jsSiphash24_128Into(keyView, frameView, 0, 72, exp, 0);
      return ctMemEq(exp, 0, frameView, 72, 16) ? 1 : 0;
    },

    ss_core_oracle160_seal(payloadOff, payloadLen) {
      frameDV.setUint32(0, 0x4f4d5748, true);
      merkle16Into(ioView, payloadOff, payloadLen, frameView, 112);
      jsSiphash24_128Into(keyView, frameView, 0, 144, frameView, 144);
      return 1;
    },
    ss_core_oracle160_verify(payloadOff, payloadLen) {
      if (frameDV.getUint32(0, true) !== 0x4f4d5748) return 0;
      const m32 = new Uint8Array(32);
      merkle16Into(ioView, payloadOff, payloadLen, m32, 0);
      if (!ctMemEq(m32, 0, frameView, 112, 32)) return 0;
      const exp = new Uint8Array(16);
      jsSiphash24_128Into(keyView, frameView, 0, 144, exp, 0);
      return ctMemEq(exp, 0, frameView, 144, 16) ? 1 : 0;
    },

    ss_core_ssz2_finalize() {
      frameDV.setUint32(0, 0x325a5353, true);
      frameDV.setUint32(4, 16, true);
      const lv: Uint8Array[] = Array.from({ length: 16 }, (_, i) => frameView.slice(40 + i * 32, 72 + i * 32));
      const pair = new Uint8Array(64);
      for (let n = 16; n > 1; n >>= 1) {
        for (let i = 0; i < (n >> 1); i++) {
          pair.set(lv[2 * i], 0); pair.set(lv[2 * i + 1], 32);
          jsSha256Into(pair, 0, 64, lv[i], 0);
        }
      }
      frameView.set(lv[0], 552);
      jsSiphash24_128Into(keyView, frameView, 0, 712, frameView, 712);
      return 1;
    },
    ss_core_ssz2_verify() {
      if (frameDV.getUint32(0, true) !== 0x325a5353 || frameDV.getUint32(4, true) !== 16) return 0;
      const lv: Uint8Array[] = Array.from({ length: 16 }, (_, i) => frameView.slice(40 + i * 32, 72 + i * 32));
      const pair = new Uint8Array(64);
      for (let n = 16; n > 1; n >>= 1) {
        for (let i = 0; i < (n >> 1); i++) {
          pair.set(lv[2 * i], 0); pair.set(lv[2 * i + 1], 32);
          jsSha256Into(pair, 0, 64, lv[i], 0);
        }
      }
      if (!ctMemEq(lv[0], 0, frameView, 552, 32)) return 0;
      const exp = new Uint8Array(16);
      jsSiphash24_128Into(keyView, frameView, 0, 712, exp, 0);
      return ctMemEq(exp, 0, frameView, 712, 16) ? 1 : 0;
    },

    ss_core_freelist_init(totalSlots) {
      if (totalSlots === 0 || totalSlots === 0xffffffff) return 0;
      flInit = true; flTotal = totalSlots; flAlloc = 0;
      flIntervals = [{ start: 0, len: totalSlots }];
      return 1;
    },
    ss_core_freelist_alloc(count) {
      if (!flInit || count === 0) return 0xffffffff;
      for (let i = 0; i < flIntervals.length; i++) {
        if (flIntervals[i].len >= count) {
          const s = flIntervals[i].start;
          flIntervals[i].start += count;
          flIntervals[i].len -= count;
          if (flIntervals[i].len === 0) flIntervals.splice(i, 1);
          flAlloc += count;
          return s;
        }
      }
      return 0xffffffff;
    },
    ss_core_freelist_free(start, count) {
      if (!flInit || count === 0 || start > flTotal || count > flTotal - start || count > flAlloc) return 0;
      let pos = 0;
      while (pos < flIntervals.length && flIntervals[pos].start < start) pos++;
      if (pos > 0 && flIntervals[pos - 1].start + flIntervals[pos - 1].len > start) return 0;
      if (pos < flIntervals.length && start + count > flIntervals[pos].start) return 0;
      const mL = pos > 0 && flIntervals[pos - 1].start + flIntervals[pos - 1].len === start;
      const mR = pos < flIntervals.length && start + count === flIntervals[pos].start;
      if (mL && mR) { flIntervals[pos - 1].len += count + flIntervals[pos].len; flIntervals.splice(pos, 1); }
      else if (mL) flIntervals[pos - 1].len += count;
      else if (mR) { flIntervals[pos].start = start; flIntervals[pos].len += count; }
      else flIntervals.splice(pos, 0, { start, len: count });
      flAlloc -= count;
      return 1;
    },
    ss_core_freelist_fragments: () => (flInit ? flIntervals.length : 0),
    ss_core_freelist_allocated: () => (flInit ? flAlloc : 0),

    ss_core_n5_init() { n5Active = true; n5Idx.length = 0; n5Deltas.length = 0; return 1; },
    ss_core_n5_apply(idx, w0, w1, w2, w3) {
      if (!n5Active || idx >= SS_CORE_SLAB_MAX_CARRIERS || n5Idx.length >= SS_CORE_PATCH_MAX_ENTRIES) return 0;
      const o = idx << 2;
      const d: [number, number, number, number] = [
        (slabView[o] ^ w0) >>> 0, (slabView[o + 1] ^ w1) >>> 0,
        (slabView[o + 2] ^ w2) >>> 0, (slabView[o + 3] ^ w3) >>> 0,
      ];
      n5Idx.push(idx); n5Deltas.push(d);
      slabView[o] = w0 >>> 0; slabView[o + 1] = w1 >>> 0; slabView[o + 2] = w2 >>> 0; slabView[o + 3] = w3 >>> 0;
      return 1;
    },
    ss_core_n5_unfold() {
      if (!n5Active) return 0;
      const n = n5Idx.length;
      for (let i = n - 1; i >= 0; i--) {
        const o = n5Idx[i] << 2, d = n5Deltas[i];
        slabView[o] ^= d[0]; slabView[o + 1] ^= d[1]; slabView[o + 2] ^= d[2]; slabView[o + 3] ^= d[3];
      }
      n5Idx.length = 0; n5Deltas.length = 0;
      return n;
    },
    ss_core_n5_count: () => (n5Active ? n5Idx.length : 0),

    ss_core_tunnel_n2_pack(totalParticles, baseEpochLo, baseEpochHi, shardId) {
      const auxDV = new DataView(auxView.buffer);
      let deltaCount = 0;
      for (let i = 0; i < totalParticles; i++) {
        const off = i * 16;
        let diff = 0;
        for (let b = 0; b < 16; b++) diff |= slabBytesView[off + b] ^ ioView[off + b];
        if (diff === 0) continue;
        const eOff = 32 + deltaCount * 24;
        auxDV.setUint32(eOff, i, true); auxDV.setUint32(eOff + 4, 0, true);
        for (let b = 0; b < 16; b++) auxView[eOff + 8 + b] = slabBytesView[off + b] ^ ioView[off + b];
        deltaCount++;
      }
      const baseEpoch = BigInt(baseEpochLo >>> 0) | (BigInt(baseEpochHi >>> 0) << 32n);
      auxDV.setUint32(0, 0x324e5453, true); auxDV.setUint32(4, 0, true);
      auxDV.setBigUint64(8, baseEpoch, true); auxDV.setUint32(16, totalParticles, true);
      auxDV.setUint32(20, deltaCount, true); auxDV.setUint32(24, shardId, true); auxDV.setUint32(28, 0, true);
      const bodyLen = 32 + deltaCount * 24;
      const savedFrame = frameView.slice(0, 88);
      frameView.fill(0, 0, 20);
      frameDV.setUint8(2, 2); frameDV.setUint8(3, 1);
      frameDV.setUint32(4, shardId, true); frameDV.setUint32(8, baseEpochLo, true); frameDV.setUint32(12, deltaCount, true);
      this.ss_core_daat20_seal();
      auxView.set(frameView.subarray(0, 20), bodyLen);
      frameView.set(savedFrame, 0);
      jsSha256Into(auxView, 0, bodyLen + 20, frameView, 40);
      if (this.ss_core_hwm1_sl2_step(1) !== 1) return 0;
      auxView.set(frameView.subarray(0, 88), bodyLen + 20);
      return bodyLen + 108;
    },
    ss_core_tunnel_n2_apply(pktLen, totalParticles) {
      if (pktLen < 140) return 0;
      const auxDV = new DataView(auxView.buffer);
      if (auxDV.getUint32(0, true) !== 0x324e5453 || auxDV.getUint32(16, true) !== totalParticles) return 0;
      const deltaCount = auxDV.getUint32(20, true), shardId = auxDV.getUint32(24, true);
      if (pktLen !== 140 + deltaCount * 24) return 0;
      const bodyLen = 32 + deltaCount * 24;
      frameView.set(auxView.subarray(bodyLen, bodyLen + 20), 0);
      if (this.ss_core_daat20_verify() !== 1) return 0;
      if (frameDV.getUint32(4, true) !== shardId || frameDV.getUint32(12, true) !== deltaCount) return 0;
      const daatCopy = frameView.slice(0, 20);
      frameView.set(auxView.subarray(bodyLen + 20, bodyLen + 108), 0);
      if (this.ss_core_hwm1_sl2_verify() !== 1) return 0;
      const dig = new Uint8Array(32);
      jsSha256Into(auxView, 0, bodyLen + 20, dig, 0);
      if (!ctMemEq(dig, 0, frameView, 40, 32)) return 0;
      for (let i = 0; i < deltaCount; i++) {
        const eOff = 32 + i * 24;
        if (auxDV.getUint32(eOff, true) >= totalParticles || auxDV.getUint32(eOff + 4, true) !== 0) return 0;
      }
      for (let i = 0; i < deltaCount; i++) {
        const eOff = 32 + i * 24, idx = auxDV.getUint32(eOff, true) * 16;
        for (let b = 0; b < 16; b++) slabBytesView[idx + b] ^= auxView[eOff + 8 + b];
      }
      frameView.set(daatCopy, 88);
      return 1;
    },

    ss_core_n3a_pack_carrier(idx, bitsLo, bitsHi24, trit, key) {
      if (idx >= SS_CORE_SLAB_MAX_CARRIERS || trit > 2) return 0;
      packCarrier(slabView, idx << 2, bitsLo >>> 0, bitsHi24 & 0xffffff, trit, idx, key >>> 0);
      return 1;
    },
    ss_core_n3a_get_trit(idx) {
      if (idx >= SS_CORE_SLAB_MAX_CARRIERS) return 0xffffffff;
      return (slabView[(idx << 2) + 2] >>> 10) & 3;
    },
    ss_core_n3a_verify_carrier(idx, expectedTrit, key) {
      if (idx >= SS_CORE_SLAB_MAX_CARRIERS || expectedTrit > 2) return 0;
      return validCarrier(slabView, idx << 2, expectedTrit, idx, key >>> 0) ? 1 : 0;
    },

    // ── L1d/L2 Linear-Memory Crystal Operator Slab (JS Fallback Parity) ─────
    ss_core_crystal_slab_init(wireLen, _flags) {
      if (wireLen < 64 || wireLen > SS_CORE_IO_CAP) {
        cslabActive = false;
        return 0;
      }
      if (!cslabVerifyWire(ioView, wireLen)) {
        cslabActive = false;
        return 0;
      }
      cslabLoadWire(ioView, wireLen);
      return 1;
    },
    ss_core_crystal_slab_verify(wireLen) {
      if (wireLen === 0) {
        return cslabActive && cslabResidentWire !== null && cslabVerifyWire(cslabResidentWire, cslabResidentWire.length) ? 1 : 0;
      }
      if (wireLen < 64 || wireLen > SS_CORE_IO_CAP) return 0;
      return cslabVerifyWire(ioView, wireLen) ? 1 : 0;
    },
    ss_core_crystal_slab_query(queryLen, topK, flags) {
      if (!cslabActive || queryLen < SS_CSLAB_QUERY_HDR_BYTES || queryLen > SS_CORE_IO_CAP) return 0;
      const got = cslabQuery(ioView, 0, queryLen, topK >>> 0, flags >>> 0, auxView, 0, SS_CORE_AUX_CAP);
      return got < 0 ? 0 : got;
    },
    ss_core_crystal_slab_query_batch(batchLen, hypothesisCount, topK, flags) {
      if (!cslabActive || batchLen <= 0 || batchLen > SS_CORE_IO_CAP) return 0;
      if (hypothesisCount <= 0 || hypothesisCount > SS_CSLAB_N_ROOF) return 0;
      const tblBytes = (hypothesisCount + 1) * 4;
      if (tblBytes > batchLen) return 0;
      const ioDV = new DataView(ioView.buffer, ioView.byteOffset, ioView.byteLength);
      const auxDV = new DataView(auxView.buffer, auxView.byteOffset, auxView.byteLength);
      const effK = Math.min(topK >>> 0, SS_CSLAB_MAX_OPS);
      const stride = SS_CSLAB_RESULT_HDR_BYTES + effK * 16;
      if (SS_CSLAB_BATCH_HDR_BYTES + hypothesisCount * stride > SS_CORE_AUX_CAP) return 0;
      let totalRes = 0, totalTri = 0, totalN6E = 0, totalN6R = 0;
      for (let h = 0; h < hypothesisCount; h++) {
        const qOff = ioDV.getUint32(h * 4, true);
        const qEnd = ioDV.getUint32((h + 1) * 4, true);
        if (qOff < tblBytes || qEnd < qOff || qEnd > batchLen) return 0;
        const hOutOff = SS_CSLAB_BATCH_HDR_BYTES + h * stride;
        const got = cslabQuery(ioView, qOff, qEnd - qOff, effK, flags >>> 0, auxView, hOutOff, stride);
        if (got < 0) return 0;
        totalRes += got;
        totalTri += auxDV.getUint32(hOutOff + 8, true);
        totalN6E += auxDV.getUint32(hOutOff + 12, true);
        totalN6R += auxDV.getUint32(hOutOff + 16, true);
      }
      auxDV.setUint32(0, hypothesisCount, true);
      auxDV.setUint32(4, totalRes, true);
      auxDV.setUint32(8, totalTri, true);
      auxDV.setUint32(12, totalN6E, true);
      auxDV.setUint32(16, totalN6R, true);
      auxDV.setUint32(20, 0, true);
      auxDV.setUint32(24, stride, true);
      auxDV.setUint32(28, SS_CSLAB_N_ROOF, true);
      return hypothesisCount;
    },
  };

  return wrapExports(raw, 'js-fallback', 0, null, {
    ioView,
    auxView,
    slabView,
    slabBytesView,
    headerView,
    keyView,
    frameView,
    patchView,
    ioCap: SS_CORE_IO_CAP,
    auxCap: SS_CORE_AUX_CAP,
    slabCapCarriers: SS_CORE_SLAB_MAX_CARRIERS,
    patchCap: SS_CORE_PATCH_MAX_ENTRIES,
  });
}

async function resolveDefaultWasmBytes(wasmUrl?: string | URL): Promise<Uint8Array | null> {
  if (wasmUrl && typeof fetch === 'function') {
    const res = await fetch(wasmUrl);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  }
  const isNode = typeof process !== 'undefined' && typeof process.versions?.node === 'string';
  if (isNode) {
    const { readFile } = await import('node:fs/promises');
    const candidates = [
      new URL('../../app/web/space/softspace_core.wasm', import.meta.url),
      new URL('../../../app/web/space/softspace_core.wasm', import.meta.url),
    ];
    for (const url of candidates) {
      try {
        const buf = await readFile(url);
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      } catch {
        // try next layout
      }
    }
    return null;
  }
  if (typeof fetch === 'function') {
    const res = await fetch('/space/softspace_core.wasm');
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  }
  return null;
}

/**
 * Loads freestanding `softspace_core.wasm` (0 imports, static linear-memory slabs)
 * with zero-GC persistent typed-array views, falling back transparently to pure JS
 * if WASM is unavailable or `forceFallback` is set.
 */
export async function loadSoftspaceCoreWasm(
  options: LoadSoftspaceCoreOptions = {},
): Promise<SoftspaceCore> {
  if (options.forceFallback || typeof WebAssembly === 'undefined') {
    return createJsFallbackCore();
  }
  try {
    let mod: WebAssembly.Module;
    if (options.wasmModule) {
      mod = options.wasmModule;
    } else {
      const rawBytes = options.wasmBytes
        ? (options.wasmBytes instanceof Uint8Array ? options.wasmBytes : new Uint8Array(options.wasmBytes))
        : await resolveDefaultWasmBytes(options.wasmUrl);
      if (!rawBytes || rawBytes.byteLength === 0) {
        return createJsFallbackCore();
      }
      const copy = new Uint8Array(rawBytes.byteLength);
      copy.set(rawBytes);
      mod = await WebAssembly.compile(copy);
    }
    const importCount = WebAssembly.Module.imports(mod).length;
    if (importCount !== 0) {
      throw new Error(`softspace_core.wasm must have 0 imports, found ${importCount}`);
    }
    const inst = await WebAssembly.instantiate(mod, {});
    const ex = inst.exports as unknown as RawCoreWasmExports;
    const buf = ex.memory.buffer;
    const ioCap = ex.ss_core_io_cap() >>> 0;
    const auxCap = ex.ss_core_aux_cap() >>> 0;
    const slabCapCarriers = ex.ss_core_slab_cap() >>> 0;
    const patchCap = ex.ss_core_patch_cap() >>> 0;
    const slabPtr = ex.ss_core_slab_ptr() >>> 0;

    return wrapExports(ex, 'wasm', importCount, ex.memory, {
      ioView: new Uint8Array(buf, ex.ss_core_io_ptr() >>> 0, ioCap),
      auxView: new Uint8Array(buf, ex.ss_core_aux_ptr() >>> 0, auxCap),
      slabView: new Uint32Array(buf, slabPtr, slabCapCarriers * 4),
      slabBytesView: new Uint8Array(buf, slabPtr, slabCapCarriers * 16),
      headerView: new Uint32Array(buf, ex.ss_core_header_ptr() >>> 0, 16),
      keyView: new Uint8Array(buf, ex.ss_core_key_ptr() >>> 0, SS_CORE_KEY_CAP),
      frameView: new Uint8Array(buf, ex.ss_core_frame_ptr() >>> 0, SS_CORE_FRAME_CAP),
      patchView: new Uint32Array(buf, ex.ss_core_patch_ptr() >>> 0, patchCap * 5),
      ioCap,
      auxCap,
      slabCapCarriers,
      patchCap,
    });
  } catch {
    return createJsFallbackCore();
  }
}

let cachedSyncWasmModule: WebAssembly.Module | null = null;

function resolveDefaultWasmBytesSync(): Uint8Array | null {
  const proc = typeof process !== 'undefined'
    ? (process as unknown as {
        versions?: { node?: string };
        getBuiltinModule?: (name: string) => { readFileSync?: (url: URL) => Uint8Array } | undefined;
      })
    : null;
  if (!proc?.versions?.node || typeof proc.getBuiltinModule !== 'function') return null;
  const fsMod = proc.getBuiltinModule('node:fs');
  if (!fsMod?.readFileSync) return null;
  const candidates = [
    new URL('../../app/web/space/softspace_core.wasm', import.meta.url),
    new URL('../../../app/web/space/softspace_core.wasm', import.meta.url),
  ];
  for (const url of candidates) {
    try {
      const buf = fsMod.readFileSync(url);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch {
      // try next layout
    }
  }
  return null;
}

/**
 * Synchronous loader for freestanding `softspace_core.wasm` (0 imports, cached compiled module).
 * Used by synchronous hot paths (`crystalCore.ts`, `intentionKernel.ts`) in Node; falls back
 * transparently to the flat TypedArray JS backend when synchronous WASM bytes are unavailable.
 */
export function loadSoftspaceCoreWasmSync(
  options: Omit<LoadSoftspaceCoreOptions, 'wasmUrl'> = {},
): SoftspaceCore {
  if (options.forceFallback || typeof WebAssembly === 'undefined') {
    return createJsFallbackCore();
  }
  try {
    let mod: WebAssembly.Module | null = options.wasmModule ?? null;
    if (!mod && options.wasmBytes) {
      const rawBytes = options.wasmBytes instanceof Uint8Array ? options.wasmBytes : new Uint8Array(options.wasmBytes);
      const copy = new Uint8Array(rawBytes.byteLength);
      copy.set(rawBytes);
      mod = new WebAssembly.Module(copy);
    }
    if (!mod) {
      if (!cachedSyncWasmModule) {
        const rawBytes = resolveDefaultWasmBytesSync();
        if (!rawBytes || rawBytes.byteLength === 0) return createJsFallbackCore();
        const copy = new Uint8Array(rawBytes.byteLength);
        copy.set(rawBytes);
        cachedSyncWasmModule = new WebAssembly.Module(copy);
      }
      mod = cachedSyncWasmModule;
    }
    const importCount = WebAssembly.Module.imports(mod).length;
    if (importCount !== 0) {
      throw new Error(`softspace_core.wasm must have 0 imports, found ${importCount}`);
    }
    const inst = new WebAssembly.Instance(mod, {});
    const ex = inst.exports as unknown as RawCoreWasmExports;
    const buf = ex.memory.buffer;
    const ioCap = ex.ss_core_io_cap() >>> 0;
    const auxCap = ex.ss_core_aux_cap() >>> 0;
    const slabCapCarriers = ex.ss_core_slab_cap() >>> 0;
    const patchCap = ex.ss_core_patch_cap() >>> 0;
    const slabPtr = ex.ss_core_slab_ptr() >>> 0;

    return wrapExports(ex, 'wasm', importCount, ex.memory, {
      ioView: new Uint8Array(buf, ex.ss_core_io_ptr() >>> 0, ioCap),
      auxView: new Uint8Array(buf, ex.ss_core_aux_ptr() >>> 0, auxCap),
      slabView: new Uint32Array(buf, slabPtr, slabCapCarriers * 4),
      slabBytesView: new Uint8Array(buf, slabPtr, slabCapCarriers * 16),
      headerView: new Uint32Array(buf, ex.ss_core_header_ptr() >>> 0, 16),
      keyView: new Uint8Array(buf, ex.ss_core_key_ptr() >>> 0, SS_CORE_KEY_CAP),
      frameView: new Uint8Array(buf, ex.ss_core_frame_ptr() >>> 0, SS_CORE_FRAME_CAP),
      patchView: new Uint32Array(buf, ex.ss_core_patch_ptr() >>> 0, patchCap * 5),
      ioCap,
      auxCap,
      slabCapCarriers,
      patchCap,
    });
  } catch {
    return createJsFallbackCore();
  }
}
