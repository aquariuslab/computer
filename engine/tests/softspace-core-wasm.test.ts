import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DAAT20_BYTES,
  HWM1_ORACLE160_BYTES,
  HWM1_SL2_BYTES,
  SSZ2_728_BYTES,
  applyTunnelN2,
  dkChainAdvance32,
  finalizeSsz2_728,
  initHwm1Sl2,
  merkle16Sha256,
  packTunnelN2,
  readHwm1Sl2,
  sealDaat20,
  sealHwm1Oracle160,
  siphash24_128,
  siphash24_128Reference,
  stepHwm1Sl2,
} from '../src/highwayman.js';
import { SoftspaceSealVault } from '../src/softspaceIncrementalSeal.js';
import {
  SS_CORE_N3A_BASE,
  SS_CORE_N3A_PROPOSED,
  SS_CORE_N3A_VERIFIED,
  loadSoftspaceCoreWasm,
} from '../src/softspaceCoreWasm.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// Works from both engine/tests and engine/dist-tests/tests
const REPO_ROOT = existsSync(resolve(HERE, '../../app/web/space/softspace_core.wasm'))
  ? resolve(HERE, '../..')
  : resolve(HERE, '../../..');
const WASM_PATH = join(REPO_ROOT, 'app', 'web', 'space', 'softspace_core.wasm');

const SIP_KEY = Uint8Array.from({ length: 16 }, (_, i) => i);
const K0 = 0x0706050403020100n;
const K1 = 0x0f0e0d0c0b0a0908n;

interface VectorState {
  epoch: number;
  sumLo: string;
  sumHi: string;
  header: number[];
  particles: number[];
}

interface VectorCase {
  key: string;
  domain: number;
  epoch: number;
  data: string;
  init: VectorState;
  commits: {
    offset: number;
    data: string;
    deltaLo: string;
    deltaHi: string;
    entries: number[][];
    state: VectorState;
  }[];
}

const fromHex = (s: string): Uint8Array =>
  Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
const hex64 = (x: bigint): string => x.toString(16).padStart(16, '0');

const VECTORS_PATH = join(REPO_ROOT, 'engine', 'tests', 'fixtures', 'incremental-seal-vectors.json');
const sealFixture = JSON.parse(readFileSync(VECTORS_PATH, 'utf8')) as {
  schema: string;
  cases: VectorCase[];
};

describe('Freestanding softspace_core.wasm (wasm32-simd128, 0 imports, zero-GC bindings)', () => {
  it('loads softspace_core.wasm with 0 imports and persistent linear-memory views', async () => {
    assert.ok(existsSync(WASM_PATH), `missing compiled wasm at ${WASM_PATH}`);
    const raw = readFileSync(WASM_PATH);
    const mod = new WebAssembly.Module(raw);
    assert.equal(WebAssembly.Module.imports(mod).length, 0, 'WASM must have strictly 0 imports');

    const core = await loadSoftspaceCoreWasm();
    assert.equal(core.backend, 'wasm');
    assert.equal(core.importCount, 0);
    assert.ok(core.memory instanceof WebAssembly.Memory);
    assert.equal(core.ioView.buffer, core.memory.buffer);
    assert.equal(core.auxView.buffer, core.memory.buffer);
    assert.equal(core.slabView.buffer, core.memory.buffer);
    assert.equal(core.headerView.buffer, core.memory.buffer);
    assert.equal(core.keyView.buffer, core.memory.buffer);
    assert.equal(core.frameView.buffer, core.memory.buffer);
    assert.equal(core.patchView.buffer, core.memory.buffer);

    const fb = await loadSoftspaceCoreWasm({ forceFallback: true });
    assert.equal(fb.backend, 'js-fallback');
  });

  it('Incremental Seal: byte-exact parity with C11 substrate & TS across incremental-seal-vectors.json', async () => {
    for (const forceFallback of [false, true]) {
      const core = await loadSoftspaceCoreWasm({ forceFallback });
      for (const [n, c] of sealFixture.cases.entries()) {
        const key = fromHex(c.key);
        const data = fromHex(c.data);
        assert.equal(core.sealInit(data, c.domain, c.epoch, key), true, `case ${n} init (${core.backend})`);
        assert.equal(core.sealEpoch(), c.init.epoch);
        assert.equal(hex64(core.sealSum().lo), c.init.sumLo, `case ${n} init sumLo`);
        assert.equal(hex64(core.sealSum().hi), c.init.sumHi, `case ${n} init sumHi`);
        assert.deepEqual(Array.from(core.headerView), c.init.header, `case ${n} init header`);
        const pCount = core.sealCount();
        assert.deepEqual(Array.from(core.slabView.subarray(0, pCount * 4)), c.init.particles, `case ${n} init particles`);
        assert.deepEqual(core.sealRead(c.epoch), data, `case ${n} init read`);

        let epoch = c.epoch;
        for (const [s, step] of c.commits.entries()) {
          const ok = core.sealCommitRange(epoch, epoch + 1, step.offset, fromHex(step.data));
          assert.equal(ok, true, `case ${n} commit ${s} (${core.backend})`);
          epoch++;
          assert.equal(hex64(core.sealDelta().lo), step.deltaLo, `case ${n} commit ${s} deltaLo`);
          assert.equal(hex64(core.sealDelta().hi), step.deltaHi, `case ${n} commit ${s} deltaHi`);
          assert.deepEqual(core.sealPatchEntries(), step.entries, `case ${n} commit ${s} entries`);
          assert.equal(core.sealEpoch(), step.state.epoch);
          assert.equal(hex64(core.sealSum().lo), step.state.sumLo);
          assert.equal(hex64(core.sealSum().hi), step.state.sumHi);
          assert.deepEqual(Array.from(core.headerView), step.state.header);
          assert.deepEqual(Array.from(core.slabView.subarray(0, pCount * 4)), step.state.particles);

          // Exact undo/redo via sparse involutory patch toggle
          assert.equal(core.sealPatchToggle(), true, `case ${n} commit ${s} undo`);
          assert.equal(core.sealEpoch(), epoch - 1);
          assert.equal(core.sealVerify(epoch - 1), true);
          assert.equal(core.sealPatchToggle(), true, `case ${n} commit ${s} redo`);
          assert.equal(core.sealEpoch(), epoch);
          assert.equal(core.sealVerify(epoch), true);
        }

        // Restore audit + negative_control single-bit altered rejection
        const savedHdr = core.headerView.slice();
        const savedSlab = core.slabView.slice(0, pCount * 4);
        assert.equal(core.sealRestore(savedHdr, savedSlab, data.length, c.domain, epoch, key), true);
        assert.equal(core.sealVerify(epoch), true);
        assert.equal(core.sealVerify(epoch + 1), false, 'state_mismatch: wrong epoch rejected');

        // Single-bit flip in carrier slab rejected fail-closed
        core.slabView[0] ^= 1;
        assert.equal(core.sealVerify(epoch), false, 'negative_control: altered carrier rejected');
        assert.equal(core.sealRead(epoch), null, 'negative_control: altered read returns null');
        core.slabView[0] ^= 1;
        assert.equal(core.sealVerify(epoch), true);
      }
    }
  });

  it('Sovereign Overlay Vault: create, put, replace, get, remove, verify & altered rejection', async () => {
    const core = await loadSoftspaceCoreWasm();
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    assert.equal(core.overlayCreate(4096, SIP_KEY), true);
    assert.equal(core.overlayVerify(), true);

    assert.equal(core.overlayPut(1, enc.encode('alpha'), enc.encode('first-value')), 1);
    assert.equal(core.overlayPut(1, enc.encode('alpha'), enc.encode('first-value')), 2, 'unchanged no-op');
    assert.equal(core.overlayPut(2, enc.encode('beta'), enc.encode('second-value')), 1);
    assert.equal(dec.decode(core.overlayGet(1, enc.encode('alpha'))!), 'first-value');
    assert.equal(dec.decode(core.overlayGet(2, enc.encode('beta'))!), 'second-value');

    // Replace existing key
    assert.equal(core.overlayPut(1, enc.encode('alpha'), enc.encode('updated-value')), 1);
    assert.equal(dec.decode(core.overlayGet(1, enc.encode('alpha'))!), 'updated-value');
    assert.equal(core.overlayVerify(), true);

    // Remove key
    assert.equal(core.overlayRemove(2, enc.encode('beta')), 1);
    assert.equal(core.overlayRemove(2, enc.encode('beta')), 2, 'absent no-op');
    assert.equal(core.overlayGet(2, enc.encode('beta')), null);
    assert.equal(core.overlayVerify(), true);

    // Negative control: altered carrier fails overlayVerify
    core.slabView[3] ^= 0x10;
    assert.equal(core.overlayVerify(), false, 'negative_control: altered overlay carrier rejected');
  });

  it('Canonical Highwayman Quartet: byte-exact vs highwayman.ts, t < 0 rewind, 100% single-bit altered rejection', async () => {
    for (const forceFallback of [false, true]) {
      const core = await loadSoftspaceCoreWasm({ forceFallback });

      // SipHash-2-4-128 across empty, short, aligned, unaligned, multi-block
      for (const len of [0, 1, 7, 8, 9, 15, 16, 72, 144, 513]) {
        const msg = Uint8Array.from({ length: len }, (_, i) => (i * 31 + 7) & 0xff);
        const ref = siphash24_128Reference(msg, SIP_KEY);
        const got = core.siphash24_128(msg, SIP_KEY);
        assert.deepEqual(got, ref, `SipHash mismatch at len=${len} (${core.backend})`);
      }

      // Frame 1: 20 B Da'at-20 + 160/160 single-bit altered rejection
      const daatTs = sealDaat20({ tag: 2, arity: 1, refId: 0x12345678, epoch: 7, relCode: 0x09 }, K0, K1);
      const daatWasm = core.daat20Seal({ tag: 2, arity: 1, refId: 0x12345678, epoch: 7, relCode: 0x09 }, K0, K1);
      assert.equal(daatWasm.length, DAAT20_BYTES);
      assert.deepEqual(daatWasm, daatTs, `Daat20 parity (${core.backend})`);
      assert.equal(core.daat20Verify(daatWasm, K0, K1), true);
      let daatCaught = 0;
      for (let bit = 0; bit < DAAT20_BYTES * 8; bit++) {
        const altered = daatWasm.slice();
        altered[bit >> 3] ^= 1 << (bit & 7);
        if (!core.daat20Verify(altered, K0, K1)) daatCaught++;
      }
      assert.equal(daatCaught, 160, 'Daat20 100% single-bit altered rejection');

      // Frame 2: 88 B HWM1-SL2 + t < 0 rewind + 704/704 single-bit altered rejection
      const root0 = new Uint8Array(32).fill(0x5a);
      const opts = {
        signedEpoch: 0,
        sl2Q: 1234,
        sl2P: 5678,
        sl2A: 2,
        sl2B: 1,
        sl2C: 3,
        sl2D: 2,
        policyU64: 0x00abcdef12345678n,
        waveId: 1n,
        stateRoot: root0,
      };
      let envTs = initHwm1Sl2(opts, SIP_KEY, K0, K1);
      let envWasm = core.hwm1Sl2Init(opts, SIP_KEY, K0, K1);
      assert.ok(envWasm);
      assert.equal(envWasm.length, HWM1_SL2_BYTES);
      assert.deepEqual(envWasm, envTs, `Hwm1Sl2 init parity (${core.backend})`);

      // Step forward to +64
      for (let i = 0; i < 64; i++) {
        envTs = stepHwm1Sl2(envTs, true, SIP_KEY, K0, K1);
        envWasm = core.hwm1Sl2Step(envWasm!, true, SIP_KEY, K0, K1);
        assert.ok(envWasm);
      }
      assert.deepEqual(envWasm, envTs, `Hwm1Sl2 +64 parity (${core.backend})`);
      assert.equal(readHwm1Sl2(envWasm!)?.signedEpoch, 64);

      // Rewind across t = 0 into t = -32
      for (let i = 0; i < 96; i++) {
        envTs = stepHwm1Sl2(envTs, false, SIP_KEY, K0, K1);
        envWasm = core.hwm1Sl2Step(envWasm!, false, SIP_KEY, K0, K1);
        assert.ok(envWasm);
        assert.equal(core.hwm1Sl2Verify(envWasm, SIP_KEY, K0, K1), true);
      }
      assert.deepEqual(envWasm, envTs, `Hwm1Sl2 -32 rewind parity (${core.backend})`);
      assert.equal(readHwm1Sl2(envWasm!)?.signedEpoch, -32);

      // Return to t = 0 and verify exact (q, p) restoration
      for (let i = 0; i < 32; i++) {
        envWasm = core.hwm1Sl2Step(envWasm!, true, SIP_KEY, K0, K1);
        assert.ok(envWasm);
      }
      const back0 = readHwm1Sl2(envWasm!);
      assert.ok(back0);
      assert.equal(back0.signedEpoch, 0);
      assert.equal(back0.sl2Q, 1234);
      assert.equal(back0.sl2P, 5678);

      // Large-generator SL(2, Z/65521Z) parity & exact rewind (a*q + b*p > UINT32_MAX)
      const largeOpts = {
        signedEpoch: 0,
        sl2Q: 65000,
        sl2P: 64000,
        sl2A: 65000,
        sl2B: 64999,
        sl2C: 65001,
        sl2D: 65000,
        policyU64: 0x00abcdef12345678n,
        waveId: 9n,
        stateRoot: root0,
      };
      let lgTs = initHwm1Sl2(largeOpts, SIP_KEY, K0, K1);
      let lgWasm = core.hwm1Sl2Init(largeOpts, SIP_KEY, K0, K1);
      assert.ok(lgWasm);
      assert.deepEqual(lgWasm, lgTs, `Hwm1Sl2 large init parity (${core.backend})`);
      for (let i = 0; i < 16; i++) {
        lgTs = stepHwm1Sl2(lgTs, true, SIP_KEY, K0, K1);
        lgWasm = core.hwm1Sl2Step(lgWasm!, true, SIP_KEY, K0, K1);
        assert.ok(lgWasm);
      }
      assert.deepEqual(lgWasm, lgTs, `Hwm1Sl2 large +16 parity (${core.backend})`);
      for (let i = 0; i < 16; i++) {
        lgTs = stepHwm1Sl2(lgTs, false, SIP_KEY, K0, K1);
        lgWasm = core.hwm1Sl2Step(lgWasm!, false, SIP_KEY, K0, K1);
        assert.ok(lgWasm);
      }
      assert.deepEqual(lgWasm, lgTs, `Hwm1Sl2 large rewind parity (${core.backend})`);
      const lgBack = readHwm1Sl2(lgWasm!);
      assert.equal(lgBack?.signedEpoch, 0);
      assert.equal(lgBack?.sl2Q, 65000);
      assert.equal(lgBack?.sl2P, 64000);

      // Negative control: det != 1 refused
      assert.equal(
        core.hwm1Sl2Init({ ...opts, sl2A: 2, sl2B: 2, sl2C: 2, sl2D: 2 }, SIP_KEY, K0, K1),
        null,
      );

      let sl2Caught = 0;
      for (let bit = 0; bit < HWM1_SL2_BYTES * 8; bit++) {
        const altered = envWasm!.slice();
        altered[bit >> 3] ^= 1 << (bit & 7);
        if (!core.hwm1Sl2Verify(altered, SIP_KEY, K0, K1)) sl2Caught++;
      }
      assert.equal(sl2Caught, 704, 'Hwm1Sl2 100% single-bit altered rejection');

      // Frame 3: 160 B Oracle160 + Merkle16 + dkChain + 1280/1280 single-bit altered rejection
      const dk = new Uint8Array(32).fill(0x11);
      const prevTs = dkChainAdvance32(dk);
      const prevWasm = core.dkChainAdvance(dk);
      assert.deepEqual(prevWasm, prevTs, `dkChainAdvance parity (${core.backend})`);
      const world = new Uint8Array(32).fill(0x22);
      const plate = Uint8Array.from({ length: 256 }, (_, i) => (i * 37 + 11) & 0xff);
      assert.deepEqual(core.merkle16Sha256(plate), merkle16Sha256(plate));
      const oTs = sealHwm1Oracle160({ flags: 3, epoch: 42n, dkChain: dk, prevHash: prevTs, worldRoot: world }, plate, SIP_KEY);
      const oWasm = core.oracle160Seal({ flags: 3, epoch: 42n, dkChain: dk, prevHash: prevWasm, worldRoot: world }, plate, SIP_KEY);
      assert.equal(oWasm.length, HWM1_ORACLE160_BYTES);
      assert.deepEqual(oWasm, oTs, `Oracle160 parity (${core.backend})`);
      assert.equal(core.oracle160Verify(oWasm, plate, SIP_KEY), true);
      const alteredPlate = plate.slice();
      alteredPlate[129] ^= 0x80;
      assert.equal(core.oracle160Verify(oWasm, alteredPlate, SIP_KEY), false);

      let oracleCaught = 0;
      for (let bit = 0; bit < HWM1_ORACLE160_BYTES * 8; bit++) {
        const altered = oWasm.slice();
        altered[bit >> 3] ^= 1 << (bit & 7);
        if (!core.oracle160Verify(altered, plate, SIP_KEY)) oracleCaught++;
      }
      assert.equal(oracleCaught, 1280, 'Oracle160 100% single-bit altered rejection');

      // Frame 4: 728 B SSZ2 + 5824/5824 single-bit altered rejection
      const shardRoots = Array.from({ length: 16 }, (_, s) =>
        Uint8Array.from({ length: 32 }, (_, b) => (s * 17 + b) & 0xff),
      );
      const sszTs = finalizeSsz2_728(
        { addressableAgents: 800_000_000_000_000n, prunedAgents: 10n, collapsedAgents: 20n, evaluatedAgents: 256n, shardRoots },
        SIP_KEY,
      );
      const sszWasm = core.ssz2Finalize(
        { addressableAgents: 800_000_000_000_000n, prunedAgents: 10n, collapsedAgents: 20n, evaluatedAgents: 256n, shardRoots },
        SIP_KEY,
      );
      assert.equal(sszWasm.length, SSZ2_728_BYTES);
      assert.deepEqual(sszWasm, sszTs, `Ssz2 parity (${core.backend})`);
      assert.equal(core.ssz2Verify(sszWasm, SIP_KEY), true);

      let sszCaught = 0;
      for (let bit = 0; bit < SSZ2_728_BYTES * 8; bit++) {
        const altered = sszWasm.slice();
        altered[bit >> 3] ^= 1 << (bit & 7);
        if (!core.ssz2Verify(altered, SIP_KEY)) sszCaught++;
      }
      assert.equal(sszCaught, 5824, 'Ssz2 100% single-bit altered rejection');
    }
  });

  it('softerspace cavities: IMP-5 FreeList, N5 XorFrame unfold, T-N2 Tunnel parity, N3a 0 B trits', async () => {
    for (const forceFallback of [false, true]) {
      const core = await loadSoftspaceCoreWasm({ forceFallback });

      // 1. IMP-5 Coalescing FreeList: fragments == 1, leaked == 0
      assert.equal(core.freelistInit(4096), true);
      assert.equal(core.freelistFragments(), 1);
      assert.equal(core.freelistAllocated(), 0);
      const allocs: [number, number][] = [];
      for (let i = 0; i < 64; i++) {
        const sz = 1 + ((i * 7) % 31);
        const start = core.freelistAlloc(sz);
        assert.ok(start >= 0, 'alloc succeeded');
        allocs.push([start, sz]);
      }
      // Free evens then odds to force multi-fragment splitting and full coalescing
      for (let i = 0; i < allocs.length; i += 2) {
        assert.equal(core.freelistFree(allocs[i][0], allocs[i][1]), true);
      }
      assert.ok(core.freelistFragments() > 1, 'fragmented mid-wave');
      // Negative control: double-free rejected fail-closed
      assert.equal(core.freelistFree(allocs[0][0], allocs[0][1]), false, 'negative_control: double-free rejected');
      for (let i = 1; i < allocs.length; i += 2) {
        assert.equal(core.freelistFree(allocs[i][0], allocs[i][1]), true);
      }
      assert.equal(core.freelistFragments(), 1, `IMP-5 fragments === 1 (${core.backend})`);
      assert.equal(core.freelistAllocated(), 0, `IMP-5 leaked === 0 (${core.backend})`);

      // 2. Fixed-Slab N5 SsXorFrame: memcmp == 0 unfold
      const N5_CARRIERS = 256;
      for (let i = 0; i < N5_CARRIERS * 4; i++) {
        core.slabView[i] = ((i * 0x9e3779b9) ^ 0xa5a55a5a) >>> 0;
      }
      const snapBefore = core.slabBytesView.slice(0, N5_CARRIERS * 16);
      assert.equal(core.n5Init(42n), true);
      for (let k = 0; k < 128; k++) {
        const idx = (k * 13) % N5_CARRIERS;
        assert.equal(
          core.n5Apply(idx, (k * 3 + 1) >>> 0, (k * 5 + 2) >>> 0, (k * 7 + 3) >>> 0, (k * 11 + 4) >>> 0),
          true,
        );
      }
      assert.equal(core.n5Count(), 128);
      assert.notEqual(Buffer.compare(core.slabBytesView.subarray(0, N5_CARRIERS * 16), snapBefore), 0);
      assert.equal(core.n5Unfold(), 128);
      assert.equal(core.n5Count(), 0);
      assert.equal(
        Buffer.compare(core.slabBytesView.subarray(0, N5_CARRIERS * 16), snapBefore),
        0,
        `N5 unfold memcmp === 0 (${core.backend})`,
      );

      // 3. T-N2 Sparse XOR Delta Pack / Apply / Involutory Unfold + highwayman.ts byte-exact parity
      const baseSlab = new Uint8Array(1024 * 16);
      for (let i = 0; i < baseSlab.length; i++) baseSlab[i] = (i * 13 + 7) & 0xff;
      const curSlab = baseSlab.slice();
      for (let k = 0; k < 16; k++) {
        const off = k * 53 * 16;
        curSlab[off] ^= 0xde;
        curSlab[off + 9] ^= 0xad;
      }
      const wave0 = initHwm1Sl2(
        { signedEpoch: 0, sl2Q: 11, sl2P: 23, sl2A: 2, sl2B: 1, sl2C: 3, sl2D: 2, policyU64: 1n, waveId: 0n },
        SIP_KEY, K0, K1,
      );
      const tsPacked = packTunnelN2(baseSlab, curSlab, 10n, 3, wave0, SIP_KEY, K0, K1);
      const wasmPacked = core.tunnelN2Pack(baseSlab, curSlab, 10n, 3, wave0, SIP_KEY, K0, K1);
      assert.ok(wasmPacked);
      assert.deepEqual(wasmPacked.packet, tsPacked.packet, `T-N2 packet byte-exact vs TS (${core.backend})`);
      assert.deepEqual(wasmPacked.nextWaveEnv, tsPacked.nextWaveEnv, `T-N2 wave env byte-exact vs TS (${core.backend})`);

      // Apply forward -> equals curSlab; apply again -> involutory unfold back to baseSlab (memcmp == 0)
      const workSlab = baseSlab.slice();
      assert.equal(core.tunnelN2Apply(wasmPacked.packet, workSlab, SIP_KEY, K0, K1).ok, true);
      assert.equal(Buffer.compare(workSlab, curSlab), 0);
      assert.equal(core.tunnelN2Apply(wasmPacked.packet, workSlab, SIP_KEY, K0, K1).ok, true);
      assert.equal(Buffer.compare(workSlab, baseSlab), 0, 'T-N2 involutory unfold memcmp === 0');

      // Cross-verify WASM-packed packet applies via TS applyTunnelN2 too
      const tsWork = baseSlab.slice();
      assert.equal(applyTunnelN2(wasmPacked.packet, tsWork, SIP_KEY, K0, K1).ok, true);
      assert.equal(Buffer.compare(tsWork, curSlab), 0);

      // Negative control: altered packet fails closed without mutating workSlab
      const badPkt = wasmPacked.packet.slice();
      badPkt[36] ^= 0x04;
      assert.equal(core.tunnelN2Apply(badPkt, workSlab, SIP_KEY, K0, K1).ok, false);
      assert.equal(Buffer.compare(workSlab, baseSlab), 0, 'negative_control: altered T-N2 leaves slab untouched');

      // 4. N3a 0 B Trits
      const n3aKey = 0x51a7c309;
      const trits = [SS_CORE_N3A_BASE, SS_CORE_N3A_PROPOSED, SS_CORE_N3A_VERIFIED];
      for (let i = 0; i < trits.length; i++) {
        assert.equal(core.n3aPackCarrier(i, 0xdeadbeef ^ i, 0x123456 ^ i, trits[i], n3aKey), true);
        assert.equal(core.n3aGetTrit(i), trits[i]);
        assert.equal(core.n3aVerifyCarrier(i, trits[i], n3aKey), true);
        assert.equal(core.n3aVerifyCarrier(i, (trits[i] + 1) % 3, n3aKey), false, 'state_mismatch: wrong N3a trit');
        // Single-bit flip in carrier rejected
        core.slabView[i * 4 + 2] ^= 0x2000;
        assert.equal(core.n3aVerifyCarrier(i, trits[i], n3aKey), false, 'negative_control: altered N3a carrier');
        core.slabView[i * 4 + 2] ^= 0x2000;
        assert.equal(core.n3aVerifyCarrier(i, trits[i], n3aKey), true);
      }
      assert.equal(core.n3aPackCarrier(0, 1, 2, 3, n3aKey), false, 'negative_control: trit > 2 rejected');
    }
  });

  it('GCC 12.2 -pedantic native C11 build matches softspace_core.wasm bit-for-bit', async () => {
    const core = await loadSoftspaceCoreWasm();
    const src = join(REPO_ROOT, 'native', 'softspace_core_wasm.c');
    const inc = join(REPO_ROOT, 'include');
    const driverC = join(tmpdir(), `ss_core_native_parity_${process.pid}.c`);
    const binPath = join(tmpdir(), `ss_core_native_parity_${process.pid}`);
    try {
      writeFileSync(
        driverC,
        `#include <stdio.h>
#include <stdint.h>
#include "softspace_core_wasm.h"
int main(void) {
    uint8_t *key = ss_core_key_ptr();
    uint8_t *io  = ss_core_io_ptr();
    uint8_t *aux = ss_core_aux_ptr();
    for (uint32_t i = 0; i < 16u; ++i) key[i] = (uint8_t)i;
    for (uint32_t i = 0; i < 64u; ++i) io[i] = (uint8_t)((i * 29u + 5u) & 0xffu);
    if (!ss_core_seal_init(64u, 777u, 3u)) return 1;
    if (!ss_core_seal_verify(3u)) return 2;
    if (!ss_core_siphash24_128(0u, 64u, 0u)) return 3;
    uint32_t *hdr = ss_core_header_ptr();
    for (int i = 0; i < 16; ++i) printf("%08x", hdr[i]);
    printf(":");
    for (int i = 0; i < 16; ++i) printf("%02x", aux[i]);
    printf("\\n");
    return 0;
}
`,
      );
      execFileSync('gcc', [
        '-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', '-pedantic',
        `-I${inc}`, src, driverC, '-o', binPath,
      ]);
      const nativeLine = execFileSync(binPath, { encoding: 'utf8' }).trim();

      const msg = Uint8Array.from({ length: 64 }, (_, i) => (i * 29 + 5) & 0xff);
      assert.equal(core.sealInit(msg, 777, 3, SIP_KEY), true);
      assert.equal(core.sealVerify(3), true);
      const sip = core.siphash24_128(msg, SIP_KEY);
      const wasmHdrHex = Array.from(core.headerView, (w) => w.toString(16).padStart(8, '0')).join('');
      const wasmSipHex = Array.from(sip, (b) => b.toString(16).padStart(2, '0')).join('');
      assert.equal(`${wasmHdrHex}:${wasmSipHex}`, nativeLine, 'GCC 12.2 native C11 == WASM bit-for-bit');
    } finally {
      rmSync(driverC, { force: true });
      rmSync(binPath, { force: true });
    }
  });

  it('Paired interleaved speedup benchmark: 512 KiB Incremental Seal & 4096 x 144 B SipHash (WASM vs TS split-u32)', async () => {
    const core = await loadSoftspaceCoreWasm();
    assert.equal(core.backend, 'wasm');

    // 1. 512 KiB Incremental Seal (init + verify)
    const SEAL_BYTES = 512 * 1024;
    const payload = new Uint8Array(SEAL_BYTES);
    for (let i = 0; i < SEAL_BYTES; i++) payload[i] = (i * 131 + 17) & 0xff;
    core.setSipKey(SIP_KEY);
    core.ioView.set(payload, 0);

    // Warmup both paths + assert byte-exact parity on the 512 KiB slab!
    assert.equal(core.sealInitInPlace(SEAL_BYTES, 99, 1), true);
    assert.equal(core.sealVerify(1), true);
    const tsVaultWarm = new SoftspaceSealVault(payload, 99, 1, SIP_KEY);
    assert.equal(tsVaultWarm.verify(1), true);
    assert.deepEqual(core.sealSum(), tsVaultWarm.sum, '512 KiB seal sum exact parity');
    assert.deepEqual(Array.from(core.headerView), Array.from(tsVaultWarm.header), '512 KiB seal header exact parity');

    const SEAL_TRIALS = 8;
    let wasmSealMs = 0;
    let tsSealMs = 0;
    for (let t = 0; t < SEAL_TRIALS; t++) {
      const wasmFirst = (t & 1) === 0;
      const runWasm = (): number => {
        const t0 = performance.now();
        core.sealInitInPlace(SEAL_BYTES, 99, t + 2);
        const ok = core.sealVerify(t + 2);
        const dt = performance.now() - t0;
        assert.equal(ok, true);
        return dt;
      };
      const runTs = (): number => {
        const t0 = performance.now();
        const v = new SoftspaceSealVault(payload, 99, t + 2, SIP_KEY);
        const ok = v.verify(t + 2);
        const dt = performance.now() - t0;
        assert.equal(ok, true);
        return dt;
      };
      if (wasmFirst) {
        wasmSealMs += runWasm();
        tsSealMs += runTs();
      } else {
        tsSealMs += runTs();
        wasmSealMs += runWasm();
      }
    }
    const sealSpeedup = tsSealMs / wasmSealMs;

    // 2. 4096 x 144 B SipHash-2-4-128 (WASM linear-memory batch vs TS split-u32)
    const SIP_COUNT = 4096;
    const SIP_LEN = 144;
    const msgs: Uint8Array[] = new Array(SIP_COUNT);
    core.setSipKey(SIP_KEY);
    for (let i = 0; i < SIP_COUNT; i++) {
      const m = new Uint8Array(SIP_LEN);
      for (let b = 0; b < SIP_LEN; b++) m[b] = ((i * 7 + b * 19 + 3) & 0xff);
      msgs[i] = m;
      core.ioView.set(m, i * SIP_LEN);
    }

    // Warmup + verify batch parity on first & last messages
    assert.equal(core.siphash24_128BatchInPlace(SIP_COUNT, SIP_LEN), SIP_COUNT);
    assert.deepEqual(core.auxView.slice(0, 16), siphash24_128(msgs[0], SIP_KEY));
    assert.deepEqual(core.auxView.slice((SIP_COUNT - 1) * 16, SIP_COUNT * 16), siphash24_128(msgs[SIP_COUNT - 1], SIP_KEY));

    const SIP_TRIALS = 12;
    let wasmSipBatchMs = 0;
    let wasmSipCallMs = 0;
    let tsSipMs = 0;
    for (let t = 0; t < SIP_TRIALS; t++) {
      const runWasmBatch = (): number => {
        const t0 = performance.now();
        const done = core.siphash24_128BatchInPlace(SIP_COUNT, SIP_LEN);
        const dt = performance.now() - t0;
        assert.equal(done, SIP_COUNT);
        return dt;
      };
      const runWasmPerCall = (): number => {
        const t0 = performance.now();
        for (let i = 0; i < SIP_COUNT; i++) {
          core.siphash24_128InPlace(i * SIP_LEN, SIP_LEN, i * 16);
        }
        return performance.now() - t0;
      };
      const runTs = (): number => {
        const t0 = performance.now();
        let acc = 0;
        for (let i = 0; i < SIP_COUNT; i++) {
          const d = siphash24_128(msgs[i], SIP_KEY);
          acc ^= d[0];
        }
        const dt = performance.now() - t0;
        assert.ok(acc >= 0);
        return dt;
      };
      if ((t & 1) === 0) {
        wasmSipBatchMs += runWasmBatch();
        wasmSipCallMs += runWasmPerCall();
        tsSipMs += runTs();
      } else {
        tsSipMs += runTs();
        wasmSipCallMs += runWasmPerCall();
        wasmSipBatchMs += runWasmBatch();
      }
    }
    const sipBatchSpeedup = tsSipMs / wasmSipBatchMs;
    const sipCallSpeedup = tsSipMs / wasmSipCallMs;

    console.log(
      JSON.stringify({
        benchmark: 'softspace_core_wasm_paired_interleaved',
        seal_512kib: {
          trials: SEAL_TRIALS,
          wasm_avg_ms: Number((wasmSealMs / SEAL_TRIALS).toFixed(3)),
          ts_avg_ms: Number((tsSealMs / SEAL_TRIALS).toFixed(3)),
          speedup_x: Number(sealSpeedup.toFixed(2)),
        },
        siphash_4096x144b: {
          trials: SIP_TRIALS,
          wasm_batch_avg_ms: Number((wasmSipBatchMs / SIP_TRIALS).toFixed(3)),
          wasm_per_call_avg_ms: Number((wasmSipCallMs / SIP_TRIALS).toFixed(3)),
          ts_avg_ms: Number((tsSipMs / SIP_TRIALS).toFixed(3)),
          batch_speedup_x: Number(sipBatchSpeedup.toFixed(2)),
          per_call_speedup_x: Number(sipCallSpeedup.toFixed(2)),
        },
      }),
    );

    assert.ok(sealSpeedup > 1.5, `expected >1.5x speedup on 512 KiB seal, got ${sealSpeedup.toFixed(2)}x`);
    assert.ok(sipBatchSpeedup > 1.5, `expected >1.5x speedup on 4096x144B SipHash batch, got ${sipBatchSpeedup.toFixed(2)}x`);
  });
});
