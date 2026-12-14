import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DAAT20_BYTES,
  HWM1_SL2_BYTES,
  applyTunnelN2,
  readHwm1Sl2,
  verifyDaat20,
  verifyHwm1Sl2,
  verifyScalarReductionDaat20,
} from '../src/highwayman.js';
import {
  STACKED_DESC_BYTES,
  STACKED_FLAG_USE_VESSEL,
  STACKED_INPUT_BYTES_PER_ELEMENT,
  STACKED_MASK_20,
  STACKED_OUTPUT_BYTES_PER_ELEMENT,
  STACKED_OUTPUT_WORDS_PER_ELEMENT,
  STACKED_SWIRL_PHYS_STRIDE,
  buildStackedFullPayload,
  computeStackedOutputDigest64,
  grayRank20,
  grayWord20,
  rotl32,
  stackedPhaseReference,
  verifyStackedOutputsAgainstIndependentOracle,
  type ResidentStackedCapacityConfig,
} from '../runtime/src/browser/stackedCapacityAbi.ts';
import {
  StagingRing2,
  WG_MAP_READ,
  WG_USAGE,
  WebGpuStackedCapacityExecutor,
  buildPbAndVesselBufferU32,
  encodeWgslStackedDescUniformU32,
  type StackedWgBuffer,
  type StackedWgCommandEncoder,
  type StackedWgComputePassEncoder,
  type StackedWgDevice,
} from '../runtime/src/browser/webgpuStackedExecutor.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE_ROOT = resolve(HERE, '../..');
const REPO_ROOT = resolve(ENGINE_ROOT, '..');
const SYNC_SCRIPT = join(REPO_ROOT, 'scripts', 'sync-shared-softspace.mjs');

const TEST_SIP_KEY = Uint8Array.from({ length: 16 }, (_, i) => (i * 11 + 3) & 0xff);
const TEST_K0 = 0x1122334455667788n;
const TEST_K1 = 0x8877665544332211n;

// ============================================================================
// Instrumented Mock StackedWgDevice Executing Exact ABI v2 Kernel Math
// ============================================================================

interface MockWgBuffer extends StackedWgBuffer {
  readonly data: ArrayBuffer;
  readonly usage: number;
  readonly label?: string;
  destroyed: boolean;
  mapped: boolean;
}

interface MockPipeline {
  readonly entryPoint: string;
  getBindGroupLayout(index: number): { readonly entryPoint: string; readonly index: number };
}

interface MockBindGroup {
  readonly entries: ReadonlyMap<number, MockWgBuffer>;
}

type MockCmd =
  | { readonly kind: 'dispatch'; readonly entryPoint: string; readonly bg: MockBindGroup }
  | {
      readonly kind: 'copy';
      readonly src: MockWgBuffer;
      readonly srcOff: number;
      readonly dst: MockWgBuffer;
      readonly dstOff: number;
      readonly size: number;
    };

interface MockDeviceCounters {
  createBufferCalls: number;
  destroyBufferCalls: number;
  activeBuffers: number;
  createBindGroupCalls: number;
  submitCalls: number;
  onSubmittedWorkDoneCalls: number;
  writeBufferCalls: number;
  writeBufferBytes: number;
  copyBufferToBufferCalls: number;
  copyBufferToBufferBytes: number;
  mapAsyncCalls: number;
  dispatchCalls: number;
}

function executeStackedKernelOnMockBuffers(entryPoint: string, bg: MockBindGroup): void {
  const bufDesc = bg.entries.get(0);
  const bufPayload = bg.entries.get(1);
  if (!bufDesc || !bufPayload) return;

  const descU32 = new Uint32Array(bufDesc.data);
  const payloadU32 = new Uint32Array(bufPayload.data);
  const N = descU32[0] >>> 0;
  const strideMod = (descU32[2] >>> 0) & STACKED_MASK_20;
  const L = descU32[8] >>> 0;
  const Kr = descU32[9] >>> 0;
  const Kphi = descU32[10] >>> 0;
  const ez = descU32[12] >>> 0;
  const er = descU32[13] >>> 0;
  const ep = descU32[14] >>> 0;
  const es = descU32[15] >>> 0;
  const seed = descU32[16] >>> 0;
  const flags = descU32[18] >>> 0;
  const useVessel = (flags & STACKED_FLAG_USE_VESSEL) !== 0;
  const m00 = descU32[24] >>> 0;
  const m01 = descU32[25] >>> 0;
  const m10 = descU32[26] >>> 0;
  const m11 = descU32[27] >>> 0;

  if (entryPoint === 'stacked_stage1_fib200_lut3_main') {
    const bufFib = bg.entries.get(2);
    if (!bufFib) return;
    const fibOut = new Uint32Array(bufFib.data);
    for (let i = 0; i < N; i++) {
      const initW = (payloadU32[i] ^ seed) >>> 0;
      const aa = initW & 255;
      const bb = (initW >>> 8) & 255;
      const fa = (m00 * aa + m01 * bb) & 255;
      const fb = (m10 * aa + m11 * bb) & 255;
      fibOut[i] = (fa | (fb << 8)) >>> 0;
    }
    return;
  }

  const bufOut = bg.entries.get(6);
  if (!bufOut) return;
  const outU32 = new Uint32Array(bufOut.data);
  const bufFib = bg.entries.get(2);
  const fibIn = bufFib ? new Uint32Array(bufFib.data) : null;

  for (let i = 0; i < N; i++) {
    const stateBase = N + i * 7;
    const v0 = payloadU32[stateBase] >>> 0;
    const v1 = payloadU32[stateBase + 1] >>> 0;

    let fab: number;
    if (entryPoint === 'stacked_stage234_aquarius_main' && fibIn) {
      fab = fibIn[i] & 0xffff;
    } else {
      const initW = (payloadU32[i] ^ seed) >>> 0;
      const aa = initW & 255;
      const bb = (initW >>> 8) & 255;
      const fa = (m00 * aa + m01 * bb) & 255;
      const fb = (m10 * aa + m11 * bb) & 255;
      fab = (fa | (fb << 8)) >>> 0;
    }

    const z0 = ((v0 & 0xfffff) + fab) % L;
    const rho0 = ((((v0 >>> 20) | ((v1 & 0x3f) << 12)) & 0x3ffff) + fab) % Kr;
    const phi0 = (((v1 >>> 6) & 0xfffff) + fab) % Kphi;
    const sec0 = useVessel ? ((v1 >>> 26) & 0xf) % 12 : 0;

    const z1 = (z0 + ez) % L;
    const rho1 = (rho0 + er) % Kr;
    const phi1 = (phi0 + ep) % Kphi;
    const sec1 = useVessel ? (sec0 + es) % 12 : 0;

    const gIn = (phi1 ^ (rho1 << 5) ^ (z1 << 10) ^ fab) & STACKED_MASK_20;
    const gOut = grayWord20((grayRank20(gIn) + strideMod) & STACKED_MASK_20);
    const sInit = ((z0 ^ (rho0 << 8) ^ (phi0 << 16) ^ (fab << 4)) ^ Math.imul(i, 0x9e3779b9)) >>> 0;
    const sComp = (rotl32((sInit ^ gOut) >>> 0, 7) ^ 0xa5a55a5a) >>> 0;
    const phase12 = stackedPhaseReference(payloadU32, stateBase + 2, gOut, z1, rho1);

    const b = i * STACKED_OUTPUT_WORDS_PER_ELEMENT;
    outU32[b + 0] = ((gOut & STACKED_MASK_20) | ((fab & 0xfff) << 20)) >>> 0;
    outU32[b + 1] = sComp >>> 0;
    outU32[b + 2] = ((z1 & STACKED_MASK_20) | ((sec1 & 0xf) << 20) | (((fab >>> 12) & 0xf) << 24)) >>> 0;
    outU32[b + 3] = ((rho1 & 0x3ffff) | ((phi1 & 0x3fff) << 18)) >>> 0;
    outU32[b + 4] = (((phi1 >>> 14) & 0x3f) | ((phase12 & 0xfff) << 6)) >>> 0;
  }
}

function createMockStackedWgDevice(): { device: StackedWgDevice; counters: MockDeviceCounters } {
  const counters: MockDeviceCounters = {
    createBufferCalls: 0,
    destroyBufferCalls: 0,
    activeBuffers: 0,
    createBindGroupCalls: 0,
    submitCalls: 0,
    onSubmittedWorkDoneCalls: 0,
    writeBufferCalls: 0,
    writeBufferBytes: 0,
    copyBufferToBufferCalls: 0,
    copyBufferToBufferBytes: 0,
    mapAsyncCalls: 0,
    dispatchCalls: 0,
  };

  const device: StackedWgDevice = {
    limits: {
      maxBufferSize: 268_435_456,
      maxStorageBufferBindingSize: 134_217_728,
      maxStorageBuffersPerShaderStage: 8,
    },
    createShaderModule(_desc) {
      return { mockShader: true };
    },
    createComputePipeline(desc): MockPipeline {
      const ep = desc.compute.entryPoint;
      return {
        entryPoint: ep,
        getBindGroupLayout(index: number) {
          return { entryPoint: ep, index };
        },
      };
    },
    createBindGroup(desc): MockBindGroup {
      counters.createBindGroupCalls += 1;
      const entries = new Map<number, MockWgBuffer>();
      for (const e of desc.entries) {
        entries.set(e.binding, e.resource.buffer as MockWgBuffer);
      }
      return { entries };
    },
    createBuffer(desc): MockWgBuffer {
      counters.createBufferCalls += 1;
      counters.activeBuffers += 1;
      const buf: MockWgBuffer = {
        size: desc.size,
        usage: desc.usage,
        label: desc.label,
        data: new ArrayBuffer(desc.size),
        destroyed: false,
        mapped: false,
        async mapAsync(_mode: number, offset = 0, size = desc.size) {
          if (buf.destroyed) throw new Error(`mapAsync on destroyed buffer ${buf.label}`);
          if (offset + size > buf.size) throw new RangeError('mapAsync range exceeds buffer size');
          counters.mapAsyncCalls += 1;
          buf.mapped = true;
        },
        getMappedRange(offset = 0, size = desc.size) {
          if (!buf.mapped || buf.destroyed) throw new Error(`getMappedRange on unmapped/destroyed ${buf.label}`);
          return buf.data.slice(offset, offset + size);
        },
        unmap() {
          buf.mapped = false;
        },
        destroy() {
          if (!buf.destroyed) {
            buf.destroyed = true;
            counters.destroyBufferCalls += 1;
            counters.activeBuffers -= 1;
          }
        },
      };
      return buf;
    },
    createCommandEncoder(): StackedWgCommandEncoder {
      const cmds: MockCmd[] = [];
      return {
        beginComputePass(): StackedWgComputePassEncoder {
          let curPipe: MockPipeline | null = null;
          let curBg: MockBindGroup | null = null;
          return {
            setPipeline(pipeline) {
              curPipe = pipeline as MockPipeline;
            },
            setBindGroup(_idx, bg) {
              curBg = bg as MockBindGroup;
            },
            dispatchWorkgroups() {
              if (!curPipe || !curBg) throw new Error('dispatch without pipeline/bindGroup');
              cmds.push({ kind: 'dispatch', entryPoint: curPipe.entryPoint, bg: curBg });
            },
            end() {},
          };
        },
        copyBufferToBuffer(src, srcOff, dst, dstOff, size) {
          cmds.push({
            kind: 'copy',
            src: src as MockWgBuffer,
            srcOff,
            dst: dst as MockWgBuffer,
            dstOff,
            size,
          });
        },
        finish() {
          return cmds;
        },
      };
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        const mb = buffer as MockWgBuffer;
        if (mb.destroyed) throw new Error(`writeBuffer on destroyed buffer ${mb.label}`);
        const src = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        new Uint8Array(mb.data, offset, src.byteLength).set(src);
        counters.writeBufferCalls += 1;
        counters.writeBufferBytes += src.byteLength;
      },
      submit(commandBuffers) {
        counters.submitCalls += 1;
        for (const cb of commandBuffers) {
          for (const cmd of cb as MockCmd[]) {
            if (cmd.kind === 'dispatch') {
              counters.dispatchCalls += 1;
              executeStackedKernelOnMockBuffers(cmd.entryPoint, cmd.bg);
            } else {
              counters.copyBufferToBufferCalls += 1;
              counters.copyBufferToBufferBytes += cmd.size;
              const srcBytes = new Uint8Array(cmd.src.data, cmd.srcOff, cmd.size);
              new Uint8Array(cmd.dst.data, cmd.dstOff, cmd.size).set(srcBytes);
            }
          }
        }
      },
      async onSubmittedWorkDone() {
        counters.onSubmittedWorkDoneCalls += 1;
      },
    },
  };

  return { device, counters };
}

/**
 * Legacy pre-upgrade per-invocation runner (allocates/destroys 8-10 GPU buffers +
 * transient MAP_READ stage buffers + inner onSubmittedWorkDone on every invocation).
 */
async function executeLegacyPerInvocationBaseline(
  device: StackedWgDevice,
  cfg: ResidentStackedCapacityConfig
): Promise<{ readonly outputWords: Uint32Array; readonly outputDigest64: string }> {
  const N = cfg.nElements;
  const W = N >>> 5;
  const isLiteral = cfg.executionMode === 'literal-reversible-network';
  const retainGeom = Boolean(cfg.retainGeometry);
  const matSwirl = Boolean(cfg.materializeSwirl1M) && isLiteral;
  const runNative = Boolean(cfg.runNativeCounterparts);

  const mod = device.createShaderModule({ code: '// legacy mock' });
  const psoFused = device.createComputePipeline({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'stacked_aquarius_fused_highline_main' },
  });
  const psoSt1 = device.createComputePipeline({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'stacked_stage1_fib200_lut3_main' },
  });
  const psoSt234 = device.createComputePipeline({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'stacked_stage234_aquarius_main' },
  });

  const outBytes = N * STACKED_OUTPUT_BYTES_PER_ELEMENT;
  const bufDesc = device.createBuffer({ size: STACKED_DESC_BYTES, usage: WG_USAGE.UNIFORM | WG_USAGE.COPY_DST });
  const bufPayload = device.createBuffer({ size: N * STACKED_INPUT_BYTES_PER_ELEMENT, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_DST });
  const bufFib = device.createBuffer({ size: isLiteral ? N * 4 : 4, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_SRC });
  const bufPbVring = device.createBuffer({ size: (24 + N) * 4, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_DST });
  const bufM1 = device.createBuffer({ size: matSwirl ? (1 << 20) * 4 : 4, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_DST });
  const bufCoords = device.createBuffer({ size: retainGeom ? N * 24 : 24, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_SRC });
  const bufOutAq = device.createBuffer({ size: outBytes, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_SRC });
  const bufAudit = device.createBuffer({ size: 32, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_DST | WG_USAGE.COPY_SRC });
  const bufOutNatAlg = runNative ? device.createBuffer({ size: outBytes, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_SRC }) : null;
  const bufOutNatBs = runNative ? device.createBuffer({ size: outBytes, usage: WG_USAGE.STORAGE | WG_USAGE.COPY_SRC }) : null;

  const readTransient = async (src: StackedWgBuffer, byteLen: number): Promise<Uint32Array> => {
    const stage = device.createBuffer({ size: byteLen, usage: WG_USAGE.COPY_DST | WG_USAGE.MAP_READ });
    try {
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(src, 0, stage, 0, byteLen);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      await stage.mapAsync(WG_MAP_READ, 0, byteLen);
      const copy = new Uint32Array(stage.getMappedRange(0, byteLen).slice(0));
      stage.unmap();
      return copy;
    } finally {
      stage.destroy();
    }
  };

  try {
    const descU32 = encodeWgslStackedDescUniformU32(cfg);
    const payloadU32 = cfg.payloadWords ?? buildStackedFullPayload(N, cfg.payloadSeed, cfg.crtModuli, Boolean(cfg.useVessel));
    device.queue.writeBuffer(bufDesc, 0, descU32);
    device.queue.writeBuffer(bufPayload, 0, payloadU32);
    device.queue.writeBuffer(bufPbVring, 0, buildPbAndVesselBufferU32(N));
    device.queue.writeBuffer(bufAudit, 0, new Uint32Array(8));
    if (matSwirl) {
      const m1 = new Uint32Array(1 << 20);
      for (let q = 0; q < 1 << 20; q++) m1[q] = (q + STACKED_SWIRL_PHYS_STRIDE) & STACKED_MASK_20;
      device.queue.writeBuffer(bufM1, 0, m1);
    } else {
      device.queue.writeBuffer(bufM1, 0, new Uint32Array([0]));
    }

    const enc = device.createCommandEncoder();
    if (isLiteral) {
      const bg1 = device.createBindGroup({
        layout: psoSt1.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufDesc } },
          { binding: 1, resource: { buffer: bufPayload } },
          { binding: 2, resource: { buffer: bufFib } },
        ],
      });
      const bg2 = device.createBindGroup({
        layout: psoSt234.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufDesc } },
          { binding: 1, resource: { buffer: bufPayload } },
          { binding: 2, resource: { buffer: bufFib } },
          { binding: 3, resource: { buffer: bufPbVring } },
          { binding: 4, resource: { buffer: bufM1 } },
          { binding: 5, resource: { buffer: bufCoords } },
          { binding: 6, resource: { buffer: bufOutAq } },
          { binding: 7, resource: { buffer: bufAudit } },
        ],
      });
      const p1 = enc.beginComputePass();
      p1.setPipeline(psoSt1);
      p1.setBindGroup(0, bg1);
      p1.dispatchWorkgroups(Math.ceil(W / 256), 1, 1);
      p1.end();
      const p2 = enc.beginComputePass();
      p2.setPipeline(psoSt234);
      p2.setBindGroup(0, bg2);
      p2.dispatchWorkgroups(Math.ceil(N / 256), 1, 1);
      p2.end();
    } else {
      const bgF = device.createBindGroup({
        layout: psoFused.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: bufDesc } },
          { binding: 1, resource: { buffer: bufPayload } },
          { binding: 3, resource: { buffer: bufPbVring } },
          { binding: 5, resource: { buffer: bufCoords } },
          { binding: 6, resource: { buffer: bufOutAq } },
          { binding: 7, resource: { buffer: bufAudit } },
        ],
      });
      const pf = enc.beginComputePass();
      pf.setPipeline(psoFused);
      pf.setBindGroup(0, bgF);
      pf.dispatchWorkgroups(Math.ceil(N / 256), 1, 1);
      pf.end();
    }
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();

    const aqOutU32 = await readTransient(bufOutAq, outBytes);
    await readTransient(bufAudit, 32);
    return { outputWords: aqOutU32, outputDigest64: computeStackedOutputDigest64(aqOutU32, N) };
  } finally {
    bufDesc.destroy();
    bufPayload.destroy();
    bufFib.destroy();
    bufPbVring.destroy();
    bufM1.destroy();
    bufCoords.destroy();
    bufOutAq.destroy();
    bufAudit.destroy();
    bufOutNatAlg?.destroy();
    bufOutNatBs?.destroy();
  }
}

function makeBaseConfig(overrides: Partial<ResidentStackedCapacityConfig> = {}): ResidentStackedCapacityConfig {
  return {
    nElements: 128,
    oddStride: 131071,
    fibTicks: 256,
    crtModuli: [1048571, 262139, 1048573],
    crtSteps: 1_000_000_000_000_000n,
    payloadSeed: 0x20261130,
    executionMode: 'fused-common-spine',
    retainGeometry: false,
    materializeSwirl1M: false,
    useVessel: true,
    productionSinglePass: true,
    runNativeCounterparts: false,
    confirmGpuCoordinated: true,
    ...overrides,
  };
}

// ============================================================================
// Test Suites
// ============================================================================

describe('Persistent VRAM Particle16 Cavity Slab & StagingRing2 (webgpuStackedExecutor.ts)', () => {
  it('steady-state createBuffer drops from 10+/run (legacy) to 0/run after warmup with bit-exact parity', async () => {
    const legacy = createMockStackedWgDevice();
    const persistent = createMockStackedWgDevice();

    const exec = new WebGpuStackedCapacityExecutor({
      device: persistent.device,
      deviceName: 'Mock WebGPU Persistent Cavity',
      wgslSource: '// mock wgsl',
      highwaymanKeys: { sipKey: TEST_SIP_KEY, k0: TEST_K0, k1: TEST_K1, shardId: 7 },
    });

    try {
      // Warmup run (#1)
      const cfg0 = makeBaseConfig({ payloadSeed: 0x1001, warmIters: 3, productionSinglePass: false, runNativeCounterparts: true });
      const leg0 = await executeLegacyPerInvocationBaseline(legacy.device, cfg0);
      const res0 = await exec.execute(cfg0);

      assert.equal(res0.allPassed, true);
      assert.equal(res0.parity.independentFullStateErrors, 0);
      assert.equal(res0.parity.outputDigest64, leg0.outputDigest64);
      assert.ok(res0.outputWords);
      assert.equal(
        Buffer.compare(
          new Uint8Array(res0.outputWords.buffer, res0.outputWords.byteOffset, res0.outputWords.byteLength),
          new Uint8Array(leg0.outputWords.buffer, leg0.outputWords.byteOffset, leg0.outputWords.byteLength)
        ),
        0,
        'warmup output must be bit-exact identical to legacy baseline'
      );
      assert.equal(persistent.counters.onSubmittedWorkDoneCalls, 0, 'zero inner onSubmittedWorkDone stalls');

      // Steady-state runs (#2..#7): legacy allocates 10+/run; persistent allocates 0/run!
      const steadyRuns = 6;
      const legBufBefore = legacy.counters.createBufferCalls;
      const perBufBefore = persistent.counters.createBufferCalls;
      const perBgBefore = persistent.counters.createBindGroupCalls;
      const perSyncBefore = persistent.counters.onSubmittedWorkDoneCalls;

      for (let r = 0; r < steadyRuns; r++) {
        const cfg = makeBaseConfig({
          payloadSeed: 0x2000 + r,
          warmIters: 3,
          productionSinglePass: false,
          runNativeCounterparts: true,
        });
        const legBeforeSingle = legacy.counters.createBufferCalls;
        const perBeforeSingle = persistent.counters.createBufferCalls;

        const legRes = await executeLegacyPerInvocationBaseline(legacy.device, cfg);
        const perRes = await exec.execute(cfg);

        const legDelta = legacy.counters.createBufferCalls - legBeforeSingle;
        const perDelta = persistent.counters.createBufferCalls - perBeforeSingle;

        assert.ok(legDelta >= 10, `expected legacy >= 10 createBuffer/run, got ${legDelta}`);
        assert.equal(perDelta, 0, `expected persistent 0 createBuffer/run on steady run ${r}, got ${perDelta}`);
        assert.equal(perRes.allPassed, true);
        assert.equal(perRes.parity.independentFullStateErrors, 0);
        assert.equal(perRes.parity.outputDigest64, legRes.outputDigest64);
        assert.equal(perRes.nativeAlgebraic?.exactOutputContractMatched, true);
        assert.equal(perRes.nativeBitsliced?.exactOutputContractMatched, true);
        assert.equal(
          Buffer.compare(
            new Uint8Array(perRes.outputWords!.buffer, perRes.outputWords!.byteOffset, perRes.outputWords!.byteLength),
            new Uint8Array(legRes.outputWords.buffer, legRes.outputWords.byteOffset, legRes.outputWords.byteLength)
          ),
          0
        );
      }

      const legacySteadyPerRun = (legacy.counters.createBufferCalls - legBufBefore) / steadyRuns;
      const persistentSteadyPerRun = (persistent.counters.createBufferCalls - perBufBefore) / steadyRuns;
      assert.ok(legacySteadyPerRun >= 10, `legacy steady-state average ${legacySteadyPerRun} must be >= 10/run`);
      assert.equal(persistentSteadyPerRun, 0, 'persistent steady-state createBuffer/run must be 0');
      assert.equal(persistent.counters.createBindGroupCalls - perBgBefore, 0, '0 steady-state createBindGroup calls');
      assert.equal(persistent.counters.onSubmittedWorkDoneCalls - perSyncBefore, 0, '0 steady-state onSubmittedWorkDone stalls');

      const stats = exec.getVramCavityStats();
      assert.ok(stats.cavityReuseHits >= steadyRuns);
      assert.ok(stats.stagingReuseHits >= steadyRuns);
      assert.equal(stats.innerLoopPcieTransfers, 0);
      assert.equal(stats.disposed, false);
    } finally {
      exec.dispose();
    }

    assert.equal(persistent.counters.activeBuffers, 0, 'dispose() must release every persistent VRAM & staging buffer');
    assert.equal(exec.getVramCavityStats().disposed, true);
    // Idempotent second dispose
    exec.dispose();
    assert.equal(persistent.counters.activeBuffers, 0);
    await assert.rejects(() => exec.execute(makeBaseConfig()), /disposed/);
  });

  it('literal-reversible-network + grow-only cavity expansion (64 -> 256 -> 128) achieves bit-exact parity and 0 allocs on shrink', async () => {
    const legacy = createMockStackedWgDevice();
    const persistent = createMockStackedWgDevice();
    const exec = new WebGpuStackedCapacityExecutor({
      device: persistent.device,
      deviceName: 'Mock WebGPU Literal Mode',
      wgslSource: '// mock wgsl',
    });

    try {
      for (const n of [64, 256, 128, 64]) {
        const cfg = makeBaseConfig({
          nElements: n,
          executionMode: 'literal-reversible-network',
          retainGeometry: true,
          materializeSwirl1M: false,
          productionSinglePass: true,
          runNativeCounterparts: false,
          payloadSeed: 0x3300 + n,
        });
        const bufBefore = persistent.counters.createBufferCalls;
        const leg = await executeLegacyPerInvocationBaseline(legacy.device, cfg);
        const res = await exec.execute(cfg);

        assert.equal(res.allPassed, true);
        assert.equal(res.parity.outputDigest64, leg.outputDigest64);
        assert.equal(
          Buffer.compare(
            new Uint8Array(res.outputWords!.buffer, res.outputWords!.byteOffset, res.outputWords!.byteLength),
            new Uint8Array(leg.outputWords.buffer, leg.outputWords.byteOffset, leg.outputWords.byteLength)
          ),
          0
        );
        if (n < 256 && bufBefore > 0) {
          assert.equal(
            persistent.counters.createBufferCalls - bufBefore,
            0,
            `grow-only cavity must perform 0 allocations when shrinking to N=${n}`
          );
        }
      }
    } finally {
      exec.dispose();
    }
    assert.equal(persistent.counters.activeBuffers, 0);
  });

  it('StagingRing2 alternates double-buffered slots (0 -> 1 -> 0 -> 1) with 0 steady-state allocations and clean dispose()', () => {
    const { device, counters } = createMockStackedWgDevice();
    const ring = new StagingRing2(device, 'test_ring2');
    const s0 = ring.acquire(4096);
    assert.equal(s0.index, 0);
    assert.equal(counters.createBufferCalls, 2, 'pre-allocates both double-buffered slots on warmup');

    const s1 = ring.acquire(4096);
    assert.equal(s1.index, 1);
    assert.notEqual(s1.buffer, s0.buffer);
    assert.equal(counters.createBufferCalls, 2, '0 allocations on second slot');

    const s2 = ring.acquire(2048);
    assert.equal(s2.index, 0);
    assert.equal(s2.buffer, s0.buffer);
    assert.equal(counters.createBufferCalls, 2, '0 allocations on wrap-around');
    assert.equal(ring.totalReuseHits, 2);

    // Grow triggers exactly 2 new slots + destroys old 2
    const s3 = ring.acquire(16384);
    assert.equal(s3.index, 1);
    assert.equal(counters.activeBuffers, 2);
    ring.dispose();
    assert.equal(counters.activeBuffers, 0);
    assert.equal(ring.isDisposed, true);
  });
});

describe('Wave-Boundary Highwayman Tunnel Integration (T-N2 + 88 B HWM1-SL2 + 20 B Da\'at-20)', () => {
  it('cuts sparse wave bandwidth >50x, cross-verifies with engine/src/highwayman.ts, rolls back memcmp==0, and catches 100% single-bit altered frames', async () => {
    const { device } = createMockStackedWgDevice();
    const exec = new WebGpuStackedCapacityExecutor({
      device,
      deviceName: 'Mock WebGPU Highwayman Wave',
      wgslSource: '// mock wgsl',
      highwaymanKeys: { sipKey: TEST_SIP_KEY, k0: TEST_K0, k1: TEST_K1, shardId: 11 },
    });

    try {
      const N = 2048; // 40,960 B output = 2,560 Particle16 slabs
      const crtModuli: readonly [number, number, number] = [1048571, 262139, 1048573];
      const payload1 = buildStackedFullPayload(N, 0x5151, crtModuli, true);

      // Wave 1 (baseline)
      const r1 = await exec.execute(makeBaseConfig({ nElements: N, payloadWords: payload1, payloadSeed: 0x5151 }));
      assert.equal(r1.allPassed, true);
      const wave1Slab = new Uint8Array(r1.outputWords!.buffer, r1.outputWords!.byteOffset, r1.outputWords!.byteLength).slice();

      // Wave 2: mutate only 2 elements out of 2048 (<0.1% dirty -> tiny T-N2 delta!)
      const payload2 = payload1.slice();
      payload2[3] ^= 0x00010001;
      payload2[1500] ^= 0x00020003;
      const r2 = await exec.execute(makeBaseConfig({ nElements: N, payloadWords: payload2, payloadSeed: 0x5151 }));
      assert.equal(r2.allPassed, true);
      const wave2Slab = new Uint8Array(r2.outputWords!.buffer, r2.outputWords!.byteOffset, r2.outputWords!.byteLength).slice();

      const tunnel = exec.getLastWaveTunnelPacket();
      assert.ok(tunnel, 'expected coarse wave tunnel report');
      assert.equal(tunnel.verified, true);
      assert.equal(tunnel.innerLoopPcieTransfers, 0);
      assert.equal(tunnel.waveEnv.length, HWM1_SL2_BYTES);
      assert.equal(tunnel.auditDaat20.length, DAAT20_BYTES);
      assert.ok(tunnel.deltaCount > 0 && tunnel.deltaCount <= 6, `expected tiny sparse deltaCount, got ${tunnel.deltaCount}`);
      assert.ok(
        tunnel.busReductionX > 50,
        `expected >50x T-N2 bus reduction on sparse wave, got ${tunnel.busReductionX}x (${tunnel.rawBytes} B -> ${tunnel.packetBytes} B)`
      );

      // Cross-verify executor frames directly with Wave-1 engine/src/highwayman.ts!
      assert.equal(verifyHwm1Sl2(tunnel.waveEnv, TEST_SIP_KEY, TEST_K0, TEST_K1), true);
      assert.equal(readHwm1Sl2(tunnel.waveEnv)?.signedEpoch, 2);
      const auditCheck = verifyScalarReductionDaat20(tunnel.auditDaat20, TEST_K0, TEST_K1);
      assert.equal(auditCheck.ok, true);
      assert.equal(auditCheck.sum, 0);

      // Forward T-N2 apply via BOTH Wave-1 highwayman.ts and executor -> bit-exact match!
      const hostSlab = wave1Slab.slice();
      const hwApply = applyTunnelN2(tunnel.packet, hostSlab, TEST_SIP_KEY, TEST_K0, TEST_K1);
      assert.equal(hwApply.ok, true);
      assert.equal(hwApply.deltaCount, tunnel.deltaCount);
      assert.equal(Buffer.compare(hostSlab, wave2Slab), 0, 'forward T-N2 must reconstruct wave 2 bit-exactly');

      // Exact involutory memcmp == 0 rollback!
      const rb = exec.verifyAndApplyWaveDelta(tunnel.packet, hostSlab);
      assert.equal(rb.ok, true);
      assert.equal(Buffer.compare(hostSlab, wave1Slab), 0, 'involutory T-N2 rollback must achieve memcmp == 0');

      // Negative control: altered T-N2 packet must fail closed without mutating hostSlab
      const alteredPacket = tunnel.packet.slice();
      alteredPacket[36] ^= 0x08;
      const neg = exec.verifyAndApplyWaveDelta(alteredPacket, hostSlab);
      assert.equal(neg.ok, false);
      assert.match(neg.reason, /altered/);
      assert.equal(Buffer.compare(hostSlab, wave1Slab), 0, 'failed T-N2 must not mutate target slab');

      // Negative control: 100% (704/704) single-bit altered catch on 88 B HWM1-SL2
      let sl2CaughtExec = 0;
      let sl2CaughtHwm = 0;
      for (let bit = 0; bit < HWM1_SL2_BYTES * 8; bit++) {
        const altered = tunnel.waveEnv.slice();
        altered[bit >> 3] ^= 1 << (bit & 7);
        if (!exec.verifyWaveEnvelope(altered)) sl2CaughtExec++;
        if (!verifyHwm1Sl2(altered, TEST_SIP_KEY, TEST_K0, TEST_K1)) sl2CaughtHwm++;
      }
      assert.equal(sl2CaughtExec, 704);
      assert.equal(sl2CaughtHwm, 704);

      // Negative control: 100% (160/160) single-bit altered catch on 20 B Da'at-20
      let daatCaughtExec = 0;
      let daatCaughtHwm = 0;
      for (let bit = 0; bit < DAAT20_BYTES * 8; bit++) {
        const altered = tunnel.auditDaat20.slice();
        altered[bit >> 3] ^= 1 << (bit & 7);
        if (!exec.verifyWaveDaat20(altered)) daatCaughtExec++;
        if (!verifyDaat20(altered, TEST_K0, TEST_K1)) daatCaughtHwm++;
      }
      assert.equal(daatCaughtExec, 160);
      assert.equal(daatCaughtHwm, 160);

      // Reversible t < 0 epoch check via stepWaveEnvelope
      let env: Uint8Array = tunnel.waveEnv.slice();
      const origFields = readHwm1Sl2(env)!;
      for (let i = 0; i < 6; i++) env = exec.stepWaveEnvelope(env, false);
      assert.equal(readHwm1Sl2(env)?.signedEpoch, origFields.signedEpoch - 6);
      assert.ok((readHwm1Sl2(env)?.signedEpoch ?? 0) < 0);
      for (let i = 0; i < 6; i++) env = exec.stepWaveEnvelope(env, true);
      const rewound = readHwm1Sl2(env)!;
      assert.equal(rewound.signedEpoch, origFields.signedEpoch);
      assert.equal(rewound.sl2Q, origFields.sl2Q);
      assert.equal(rewound.sl2P, origFields.sl2P);
      assert.equal(verifyHwm1Sl2(env, TEST_SIP_KEY, TEST_K0, TEST_K1), true);
    } finally {
      exec.dispose();
    }
  });
});

describe('Shared softspace Runtime Sync Script (scripts/sync-shared-softspace.mjs)', () => {
  it('passes --check on synced trees, catches state_mismatch on drift, and reconciles cleanly with --apply', () => {
    const base = mkdtempSync(join(tmpdir(), 'softspace-sync-test-'));
    try {
      const comp = join(base, 'aquarius-computer');
      const web = join(base, 'aquarius-website');

      const pairs: ReadonlyArray<[string, string, string]> = [
        [
          'engine/runtime/src/browser/webgpuStackedExecutor.ts',
          'computer/src/client/runtime/engine/webgpuStackedExecutor.ts',
          '// canonical softspace stacked executor v2\n',
        ],
        [
          'engine/src/softspaceCoreWasm.ts',
          'computer/src/client/runtime/engine/softspaceCoreWasm.ts',
          '// canonical softspace core wasm wrapper\n',
        ],
        [
          'app/web/space/softspace_core.wasm',
          'computer/public/space/softspace_core.wasm',
          '\x00asm\x01\x00\x00\x00core',
        ],
        [
          'app/web/space/softspace_optics.wasm',
          'computer/public/space/softspace_optics.wasm',
          '\x00asm\x01\x00\x00\x00softspace',
        ],
      ];

      for (const [srcRel, dstRel, content] of pairs) {
        const s = join(comp, srcRel);
        const d = join(web, dstRel);
        mkdirSync(dirname(s), { recursive: true });
        mkdirSync(dirname(d), { recursive: true });
        writeFileSync(s, content);
        writeFileSync(d, content);
      }

      // 1. Clean --check (4/4 canonical shared artifacts match, exit 0)
      const cleanOut = execFileSync(
        process.execPath,
        [SYNC_SCRIPT, '--check', '--computer', comp, '--website', web, '--json'],
        { encoding: 'utf8' }
      );
      const cleanRep = JSON.parse(cleanOut);
      assert.equal(cleanRep.allClean, true);
      assert.equal(cleanRep.matchedCount, 4);
      assert.equal(cleanRep.optionalAbsentCount, 0);
      assert.equal(cleanRep.mismatchedCount, 0);

      // 2. Negative control: introduce drift in website copy -> --check fails closed with exit 1 & state_mismatch
      const driftedTarget = join(web, 'computer/src/client/runtime/engine/webgpuStackedExecutor.ts');
      writeFileSync(driftedTarget, '// altered stale copy\n');
      let failedStatus = 0;
      let failStdout = '';
      try {
        execFileSync(
          process.execPath,
          [SYNC_SCRIPT, '--check', '--computer', comp, '--website', web, '--json'],
          { encoding: 'utf8' }
        );
      } catch (err: unknown) {
        const e = err as { status?: number; stdout?: string };
        failedStatus = e.status ?? 0;
        failStdout = e.stdout ?? '';
      }
      assert.equal(failedStatus, 1);
      const driftRep = JSON.parse(failStdout);
      assert.equal(driftRep.allClean, false);
      assert.equal(driftRep.mismatchedCount, 1);
      const driftedEntry = driftRep.entries.find((e: { id: string }) => e.id === 'webgpuStackedExecutor.ts');
      assert.equal(driftedEntry.status, 'state_mismatch');

      // 3. --apply reconciles drift and verifies SHA-256
      const applyOut = execFileSync(
        process.execPath,
        [SYNC_SCRIPT, '--apply', '--computer', comp, '--website', web, '--json'],
        { encoding: 'utf8' }
      );
      const applyRep = JSON.parse(applyOut);
      assert.equal(applyRep.allClean, true);
      const syncedEntry = applyRep.entries.find((e: { id: string }) => e.id === 'webgpuStackedExecutor.ts');
      assert.equal(syncedEntry.status, 'synced');
      assert.equal(syncedEntry.sourceSha256, syncedEntry.targetSha256);
      assert.equal(readFileSync(driftedTarget, 'utf8'), '// canonical softspace stacked executor v2\n');

      // 4. Subsequent --check returns exit 0
      const recheckOut = execFileSync(
        process.execPath,
        [SYNC_SCRIPT, '--check', '--computer', comp, '--website', web, '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(JSON.parse(recheckOut).allClean, true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
