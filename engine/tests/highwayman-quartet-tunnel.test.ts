import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DAAT20_BYTES,
  HWM1_ORACLE160_BYTES,
  HWM1_SL2_BYTES,
  SSZ2_728_BYTES,
  allowTunnelN4MicroUpdate,
  applyTunnelN2,
  applyTunnelN4Depth2,
  decideTunnelBus,
  dkChainAdvance32,
  finalizeSsz2_728,
  initHwm1Sl2,
  packScalarReductionDaat20,
  packTunnelN2,
  packTunnelN4Depth1,
  packTunnelN4Depth2,
  readHwm1Sl2,
  sealDaat20,
  sealHwm1Oracle160,
  siphash24_128,
  siphash24_128Reference,
  stepHwm1Sl2,
  unpackTunnelN4Depth1,
  verifyDaat20,
  verifyHwm1Oracle160,
  verifyHwm1Sl2,
  verifyScalarReductionDaat20,
  verifySsz2_728,
} from '../src/highwayman.js';
import {
  nativeLawAvailable,
  openNativeSession,
  runNative,
  runNativeBatch,
} from '../src/softspaceRunNative.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE_ROOT = resolve(HERE, '../..');
const REPO_ROOT = resolve(ENGINE_ROOT, '..');

const SIP_KEY = Uint8Array.from({ length: 16 }, (_, i) => i);
const K0 = 0x0706050403020100n;
const K1 = 0x0f0e0d0c0b0a0908n;

describe('Canonical Highwayman Quartet (20 B, 88 B SL2, 160 B Oracle, 728 B SSZ2)', () => {
  it('20 B SsDaatSep20 seals, verifies, and catches 160/160 single-bit alterations', () => {
    const frame = sealDaat20({ tag: 2, arity: 1, refId: 0x12345678, epoch: 7, relCode: 0x09 }, K0, K1);
    assert.equal(frame.length, DAAT20_BYTES);
    assert.equal(verifyDaat20(frame, K0, K1), true);
    let caught = 0;
    for (let bit = 0; bit < DAAT20_BYTES * 8; bit++) {
      const altered = frame.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (!verifyDaat20(altered, K0, K1)) caught++;
    }
    assert.equal(caught, 160);
  });

  it('88 B SsHwm1Sl2_88 steps SL(2, Z/65521Z) across t < 0, rewinds exactly, and catches 704/704 single-bit alterations', () => {
    const root0 = new Uint8Array(32).fill(0x5a);
    let env = initHwm1Sl2(
      { signedEpoch: 0, sl2Q: 1234, sl2P: 5678, sl2A: 2, sl2B: 1, sl2C: 3, sl2D: 2, policyU64: 0x00abcdef12345678n, waveId: 1n, stateRoot: root0 },
      SIP_KEY, K0, K1,
    );
    assert.equal(env.length, HWM1_SL2_BYTES);
    assert.equal(verifyHwm1Sl2(env, SIP_KEY, K0, K1), true);

    for (let i = 0; i < 64; i++) {
      env = stepHwm1Sl2(env, true, SIP_KEY, K0, K1);
      assert.equal(verifyHwm1Sl2(env, SIP_KEY, K0, K1), true);
    }
    assert.equal(readHwm1Sl2(env)?.signedEpoch, 64);

    // Reverse past t = 0 into t = -32
    for (let i = 0; i < 96; i++) {
      env = stepHwm1Sl2(env, false, SIP_KEY, K0, K1);
      assert.equal(verifyHwm1Sl2(env, SIP_KEY, K0, K1), true);
    }
    assert.equal(readHwm1Sl2(env)?.signedEpoch, -32);

    // Return to t = 0 and verify exact (q, p) restoration
    for (let i = 0; i < 32; i++) {
      env = stepHwm1Sl2(env, true, SIP_KEY, K0, K1);
      assert.equal(verifyHwm1Sl2(env, SIP_KEY, K0, K1), true);
    }
    const f = readHwm1Sl2(env);
    assert.ok(f);
    assert.equal(f.signedEpoch, 0);
    assert.equal(f.sl2Q, 1234);
    assert.equal(f.sl2P, 5678);

    // Negative control: det != 1 refused
    assert.throws(() => initHwm1Sl2(
      { signedEpoch: 0, sl2Q: 1, sl2P: 2, sl2A: 2, sl2B: 2, sl2C: 2, sl2D: 2, policyU64: 0n, waveId: 0n },
      SIP_KEY, K0, K1,
    ));

    // negative_control: 704/704 single-bit altered probes caught
    let caught = 0;
    for (let bit = 0; bit < HWM1_SL2_BYTES * 8; bit++) {
      const altered = env.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (!verifyHwm1Sl2(altered, SIP_KEY, K0, K1)) caught++;
    }
    assert.equal(caught, 704);
  });

  it('160 B SsHwm1Oracle160 seals 16-shard Merkle-SHA256 payload and catches 1280/1280 single-bit alterations', () => {
    const dk = new Uint8Array(32).fill(0x11);
    const prev = dkChainAdvance32(dk);
    const world = new Uint8Array(32).fill(0x22);
    const plate = Uint8Array.from({ length: 256 }, (_, i) => (i * 37 + 11) & 0xff);
    const frame = sealHwm1Oracle160({ flags: 3, epoch: 42n, dkChain: dk, prevHash: prev, worldRoot: world }, plate, SIP_KEY);
    assert.equal(frame.length, HWM1_ORACLE160_BYTES);
    assert.equal(verifyHwm1Oracle160(frame, plate, SIP_KEY), true);

    const alteredPlate = plate.slice();
    alteredPlate[129] ^= 0x80;
    assert.equal(verifyHwm1Oracle160(frame, alteredPlate, SIP_KEY), false);

    let caught = 0;
    for (let bit = 0; bit < HWM1_ORACLE160_BYTES * 8; bit++) {
      const altered = frame.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (!verifyHwm1Oracle160(altered, plate, SIP_KEY)) caught++;
    }
    assert.equal(caught, 1280);
  });

  it('728 B SsSsz2_728 folds 16 shard roots and catches 5824/5824 single-bit alterations', () => {
    const shardRoots = Array.from({ length: 16 }, (_, s) => Uint8Array.from({ length: 32 }, (_, b) => (s * 17 + b) & 0xff));
    const frame = finalizeSsz2_728(
      { addressableAgents: 800_000_000_000_000n, prunedAgents: 10n, collapsedAgents: 20n, evaluatedAgents: 256n, shardRoots },
      SIP_KEY,
    );
    assert.equal(frame.length, SSZ2_728_BYTES);
    assert.equal(verifySsz2_728(frame, SIP_KEY), true);

    let caught = 0;
    for (let bit = 0; bit < SSZ2_728_BYTES * 8; bit++) {
      const altered = frame.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (!verifySsz2_728(altered, SIP_KEY)) caught++;
    }
    assert.equal(caught, 5824);
  });
});

describe('GPU<->CPU softspace Tunnel (T-N2, T-N4, Scalar Da\'at-20 & Roofline Bus-Skip)', () => {
  it('T-N2 sparse XOR delta achieves >50x bus reduction, bit-exact involutory rollback, and fail-closed altered rejection', () => {
    const baseSlab = new Uint8Array(4096 * 16);
    for (let i = 0; i < baseSlab.length; i++) baseSlab[i] = (i * 13 + 7) & 0xff;
    const curSlab = baseSlab.slice();
    for (let k = 0; k < 40; k++) {
      const off = k * 101 * 16;
      curSlab[off] ^= 0xde;
      curSlab[off + 9] ^= 0xad;
    }
    const wave0 = initHwm1Sl2(
      { signedEpoch: 0, sl2Q: 11, sl2P: 23, sl2A: 2, sl2B: 1, sl2C: 3, sl2D: 2, policyU64: 1n, waveId: 0n },
      SIP_KEY, K0, K1,
    );
    const { packet, deltaCount } = packTunnelN2(baseSlab, curSlab, 10n, 3, wave0, SIP_KEY, K0, K1);
    assert.equal(deltaCount, 40);
    assert.ok(baseSlab.length / packet.length > 50, `expected >50x reduction, got ${(baseSlab.length / packet.length).toFixed(2)}x`);

    const cpuSlab = baseSlab.slice();
    assert.equal(applyTunnelN2(packet, cpuSlab, SIP_KEY, K0, K1).ok, true);
    assert.equal(Buffer.compare(cpuSlab, curSlab), 0);

    // Involutory CPU rollback
    assert.equal(applyTunnelN2(packet, cpuSlab, SIP_KEY, K0, K1).ok, true);
    assert.equal(Buffer.compare(cpuSlab, baseSlab), 0);

    // Negative control: altered packet must fail closed without mutating cpuSlab
    const altered = packet.slice();
    altered[36] ^= 0x04;
    assert.equal(applyTunnelN2(altered, cpuSlab, SIP_KEY, K0, K1).ok, false);
    assert.equal(Buffer.compare(cpuSlab, baseSlab), 0);
  });

  it('T-N4 Depth-1 frozen outer / on-demand Depth-2 inner residual achieves >3x BW multiplier and bit-exact finalist reconstruction', () => {
    const master = new Int32Array(1024);
    for (let i = 0; i < master.length; i++) master[i] = ((i & 1) ? -1 : 1) * ((i * 97) % 30000);
    const wave0 = initHwm1Sl2(
      { signedEpoch: 0, sl2Q: 5, sl2P: 9, sl2A: 2, sl2B: 1, sl2C: 3, sl2D: 2, policyU64: 2n, waveId: 0n },
      SIP_KEY, K0, K1,
    );
    const d1 = packTunnelN4Depth1(master, 8, 5, 11n, wave0, SIP_KEY, K0, K1);
    const d2 = packTunnelN4Depth2(master, 8, 5, 11n, d1.nextWaveEnv, SIP_KEY, K0, K1);

    const cpuState = new Int32Array(1024);
    const hdr1 = unpackTunnelN4Depth1(d1.packet, cpuState, SIP_KEY, K0, K1);
    assert.ok(hdr1);
    assert.equal(allowTunnelN4MicroUpdate(hdr1), false, 'frozen 1.00x Depth-1 outer must never be micro-updated');

    const hdr2 = applyTunnelN4Depth2(d2.packet, cpuState, SIP_KEY, K0, K1);
    assert.ok(hdr2);
    assert.equal(allowTunnelN4MicroUpdate(hdr2), true);
    assert.deepEqual([...cpuState], [...master]);

    const bwMult = (100 * 1024 * 4) / (100 * d1.packet.length + 5 * d2.packet.length);
    assert.ok(bwMult > 3.0, `expected >3x effective PCIe BW multiplier, got ${bwMult.toFixed(2)}x`);

    // negative_control: altered Depth-2 rejected
    const badD2 = d2.packet.slice();
    badD2[40] ^= 0x01;
    assert.equal(applyTunnelN4Depth2(badD2, cpuState, SIP_KEY, K0, K1), null);
  });

  it('scalar reduction egress packs 4 B inside 20 B Da\'at-20 and roofline bus-skip enforces 0 inner-loop PCIe transfers', () => {
    const arr = Uint32Array.from({ length: 4096 }, (_, i) => (i * 13 + 5) & 0xfff);
    const r = packScalarReductionDaat20(arr, 9, 12, K0, K1);
    assert.equal(r.frame.length, 20);
    assert.equal(r.rawD2hBytesSaved, 4096 * 4 - 20);
    const v = verifyScalarReductionDaat20(r.frame, K0, K1);
    assert.equal(v.ok, true);
    assert.equal(v.sum, r.sum);

    const dInner = decideTunnelBus({ workingSetBytes: 4 << 20, isInnerLoop: true });
    assert.equal(dInner.mode, 'stay_local');
    assert.equal(dInner.innerLoopPcieTransfers, 0);
    assert.equal(dInner.pcieLogitsBytes, 0);
    assert.equal(dInner.intermediateEgressBytes, 0);

    const dTiny = decideTunnelBus({ workingSetBytes: 64 * 1024 * 1024, coldWeightBytes: 2 * 1024 * 1024 * 1024, batchSize: 2 });
    assert.equal(dTiny.mode, 'stay_local_cpu');
  });
});

describe('C11 GCC / Clang / Clang++ Bit-Exact Parity for softspace_highwayman_tunnel.c', () => {
  it('compiles with -O3 -Wall -Wextra -Werror under gcc, clang, and clang++ with bit-exact stdout parity', () => {
    const src = join(REPO_ROOT, 'native', 'softspace_highwayman_tunnel.c');
    const inc = join(REPO_ROOT, 'include');
    assert.ok(existsSync(src), 'softspace_highwayman_tunnel.c missing');

    const bins: string[] = [];
    try {
      const gccBin = join(tmpdir(), `ss_tunnel_test_gcc_${process.pid}`);
      bins.push(gccBin);
      execFileSync('gcc', ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', `-I${inc}`, '-DSS_TUNNEL_CPU_EMULATE_TEST', src, '-o', gccBin]);
      const gccOut = execFileSync(gccBin, { encoding: 'utf8' });
      const rep = JSON.parse(gccOut);
      assert.equal(rep.all_passed, true);
      assert.equal(rep.altered_single_bit_caught.daat20, '160/160');
      assert.equal(rep.altered_single_bit_caught.hwm1_sl2_88, '704/704');
      assert.equal(rep.altered_single_bit_caught.oracle160, '1280/1280');
      assert.equal(rep.altered_single_bit_caught.ssz2_728, '5824/5824');
      assert.equal(rep.rcu_blackboard.shards_bytes, 16384);
      assert.equal(rep.rcu_blackboard.internal_ipc_bytes, 0);
      assert.equal(rep.tunnel_n2.rollback_memcmp_zero, true);
      assert.equal(rep.tunnel_n4.frozen_outer_guarded, true);
      assert.equal(rep.tunnel_n4.finalist_memcmp_zero, true);

      if (existsSync('/usr/bin/clang')) {
        const clangBin = join(tmpdir(), `ss_tunnel_test_clang_${process.pid}`);
        bins.push(clangBin);
        execFileSync('clang', ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', `-I${inc}`, '-DSS_TUNNEL_CPU_EMULATE_TEST', src, '-o', clangBin]);
        const clangOut = execFileSync(clangBin, { encoding: 'utf8' });
        assert.equal(clangOut, gccOut, 'clang output must be bit-exact identical to gcc');
      }
      if (existsSync('/usr/bin/clang++')) {
        const clangxxBin = join(tmpdir(), `ss_tunnel_test_clangxx_${process.pid}`);
        bins.push(clangxxBin);
        execFileSync('clang++', ['-O3', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-x', 'c++', `-I${inc}`, '-DSS_TUNNEL_CPU_EMULATE_TEST', src, '-o', clangxxBin]);
        const clangxxOut = execFileSync(clangxxBin, { encoding: 'utf8' });
        assert.equal(clangxxOut, gccOut, 'clang++ output must be bit-exact identical to gcc');
      }
    } finally {
      for (const b of bins) rmSync(b, { force: true });
    }
  });
});

describe('dwelling/oracle.mjs split-u32 SipHash-2-4-128 parity', () => {
  it('matches siphash24_128Reference across empty, aligned, unaligned, and multi-block messages', async () => {
    const oracleUrl = pathToFileURL(join(REPO_ROOT, 'dwelling', 'oracle.mjs')).href;
    const oracle = await import(oracleUrl);
    const keyBuf = Buffer.from(SIP_KEY);
    for (const len of [0, 1, 7, 8, 9, 15, 16, 144, 513]) {
      const backing = Buffer.alloc(len + 3);
      for (let i = 0; i < backing.length; i++) backing[i] = (i * 29 + 3) & 0xff;
      const aligned = backing.subarray(0, len);
      const unaligned = backing.subarray(1, 1 + len);
      const refA = siphash24_128Reference(aligned, SIP_KEY);
      const gotA = oracle.siphash24_128(aligned, keyBuf);
      assert.equal(Buffer.compare(gotA, refA), 0, `aligned mismatch at len=${len}`);
      const refU = siphash24_128Reference(unaligned, SIP_KEY);
      const gotU = oracle.siphash24_128(unaligned, keyBuf);
      assert.equal(Buffer.compare(gotU, refU), 0, `unaligned mismatch at len=${len}`);
      // Bare Uint8Array parity (not Node Buffer)
      const bareMsg = new Uint8Array(unaligned.buffer, unaligned.byteOffset, unaligned.byteLength);
      const bareKey = new Uint8Array(SIP_KEY);
      const gotBare = oracle.siphash24_128(bareMsg, bareKey);
      assert.equal(Buffer.compare(gotBare, refU), 0, `bare Uint8Array mismatch at len=${len}`);
    }
  });
});

describe('RV32 native host: zero hot-alloc, --daemon-framed session & live INV-003 wave seams', { skip: !nativeLawAvailable() }, () => {
  const RAM = 0x80000000;
  // Loop: addi a0, a0, -1; bne a0, x0, -4; jalr x0, 0(ra)
  // For a0 = 5000 -> 10,001 instructions -> crosses 2x 4096-step wave seams + final commit seam (3 total)
  const LOOP_PROG = new Uint8Array(new Uint32Array([
    0xfff50513, // addi a0, a0, -1
    0xfe051ee3, // bne  a0, x0, -4
    0x00008067, // jalr x0, 0(ra)
  ]).buffer);

  it('single-shot runNative steps live INV-003 SsHwm1Sl2_88 (with t < 0 check) + SsDaatSep20 and rewinds exact', () => {
    const x = new Uint32Array(32);
    x[1] = RAM + 12;
    x[10] = 5000;
    const r = runNative({
      window: 65536,
      segments: [{ addr: RAM, bytes: LOOP_PROG }],
      pc: RAM,
      halt: RAM + 12,
      x,
      maxSteps: 100_000,
      rewind: true,
      code: { lo: RAM, hi: RAM + 12 },
    });
    assert.deepEqual(r.end, { kind: 'return', value: 0 });
    assert.equal(r.instructions, 10001);
    assert.equal(r.rewind.exact, true);
    assert.ok(r.inv003, 'expected INV-003 wave telemetry');
    assert.equal(r.inv003.hwm1WaveSteps, 3);
    assert.equal(r.inv003.daatShardSeals, 3);
    assert.equal(r.inv003.verified, true);
    assert.equal(r.inv003.negEpochOk, true);
    assert.equal(r.inv003.intermediateEgressBytes, 0);
    assert.equal(r.inv003.waveEnv.length, 88);
    assert.equal(r.inv003.lastDaat.length, 20);
    assert.equal(r.inv003.bbShardsActive, 3);
    assert.equal(r.inv003.bbInternalIpcBytes, 0);
    assert.equal(r.inv003.ssz2Verified, true);
    assert.equal(readHwm1Sl2(r.inv003.waveEnv)?.signedEpoch, 3);
  });

  it('persistent --daemon-framed NativeDaemonSession reuses one host across single + batch runs with bit-exact parity', async () => {
    const sess = openNativeSession();
    try {
      // addi a0, a0, 7; add a0, a0, a1; jalr x0, 0(ra)
      const addProg = new Uint8Array(new Uint32Array([0x00750513, 0x00b50533, 0x00008067]).buffer);
      for (let i = 0; i < 16; i++) {
        const x = new Uint32Array(32);
        x[1] = RAM + 12;
        x[10] = i * 3;
        x[11] = i * 5;
        const req = {
          window: 65536,
          segments: [{ addr: RAM, bytes: addProg }],
          pc: RAM,
          halt: RAM + 12,
          x,
          maxSteps: 1000,
          rewind: true,
          code: { lo: RAM, hi: RAM + 12 },
        };
        const dr = await sess.run(req);
        assert.deepEqual(dr.end, { kind: 'return', value: i * 8 + 7 });
        assert.equal(dr.rewind.exact, true);
        assert.equal(dr.inv003?.verified, true);
        assert.equal(dr.inv003?.negEpochOk, true);
        assert.equal(dr.inv003?.intermediateEgressBytes, 0);
        assert.equal(dr.inv003?.bbShardsActive, 1);
        assert.equal(dr.inv003?.bbInternalIpcBytes, 0);
        assert.equal(dr.inv003?.ssz2Verified, true);
      }

      // Batch run over the same persistent session matches single-shot runNativeBatch
      const bx = new Uint32Array(32);
      bx[1] = RAM + 12;
      const batchReq = {
        window: 65536,
        segments: [{ addr: RAM, bytes: addProg }],
        pc: RAM,
        halt: RAM + 12,
        x: bx,
        maxSteps: 1000,
        rewind: true,
        code: { lo: RAM, hi: RAM + 12 },
        batch: [[1, 2], [10, 20], [100, 200]] as const,
      };
      const db = await sess.runBatch(batchReq);
      const sb = runNativeBatch(batchReq);
      assert.equal(db.rewindExact, true);
      assert.deepEqual(
        db.elements.map((e) => e.end),
        sb.elements.map((e) => e.end),
      );
      assert.equal(sess.requestCount, 17);
    } finally {
      await sess.close();
      assert.equal(sess.isOpen, false);
    }
  });
});
