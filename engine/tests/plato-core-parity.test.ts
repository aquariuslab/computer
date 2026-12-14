// plato-core-parity.test.ts — Track A verification suite:
//   1. Bit-exact parity between C11 `ss_overlay_vault_*` and TypeScript `SovereignOverlayVault`
//   2. Paired interleaved timing of split-u32 `SoftspaceSealVault` vs BigInt SipHash-2-4-128 reference
//   3. `BranchingControllerAdapter` (void op(uint32_t k[8]), Deepen/Retry/Split/Stop, N3a trits, leakedBits==0)
//      and cached `verifyOperatorDso` stdin vector streaming.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SoftspaceSealVault } from '../src/softspaceIncrementalSeal.js';
import { SovereignOverlayVault } from '../src/sovereignOverlayVault.js';
import {
  BranchingController,
  N3A_TRIT_BASE,
  N3A_TRIT_PROPOSED,
  N3A_TRIT_VERIFIED,
  createBranchingControllerAdapter,
  drawVectors,
  emitOperatorC,
  verifyOperatorDso,
  type OperatorSpecification,
  type Slab,
} from '../src/operatorGenesis.js';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const SEAL_BIN = join(ROOT, 'bin', 'seal_test');

const dirs: string[] = [];
const mkTmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'aq-plato-core-'));
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

interface OverlayVectorState {
  epoch: number;
  sumLo: string;
  sumHi: string;
  header: number[];
  particles: number[];
}

interface OverlayVectors {
  schema: string;
  capacity: number;
  key: string;
  afterPut3: OverlayVectorState;
  afterUndo3: OverlayVectorState;
  afterCompact: OverlayVectorState;
}

const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
const hex64 = (x: bigint): string => x.toString(16).padStart(16, '0');

function assertSealState(v: SoftspaceSealVault, exp: OverlayVectorState, label: string): void {
  assert.equal(v.epoch, exp.epoch, `${label}: epoch`);
  assert.equal(hex64(v.sum.lo), exp.sumLo, `${label}: sumLo`);
  assert.equal(hex64(v.sum.hi), exp.sumHi, `${label}: sumHi`);
  assert.deepEqual(Array.from(v.header), exp.header, `${label}: header`);
  assert.deepEqual(Array.from(v.particles), exp.particles, `${label}: particles`);
}

/** Reference BigInt SipHash-2-4-128 carrier term for paired interleaved speedup check. */
function refBigIntDigestSum(particles: Uint32Array, count: number, k0: bigint, k1: bigint): { lo: bigint; hi: bigint } {
  const M64 = 0xffffffffffffffffn;
  const rol = (x: bigint, n: bigint): bigint => ((x << n) | (x >> (64n - n))) & M64;
  const round = (h: [bigint, bigint, bigint, bigint]): void => {
    let [a, b, c, d] = h;
    a = (a + b) & M64; b = rol(b, 13n) ^ a; a = rol(a, 32n);
    c = (c + d) & M64; d = rol(d, 16n) ^ c;
    a = (a + d) & M64; d = rol(d, 21n) ^ a;
    c = (c + b) & M64; b = rol(b, 17n) ^ c; c = rol(c, 32n);
    h[0] = a; h[1] = b; h[2] = c; h[3] = d;
  };
  const word = (h: [bigint, bigint, bigint, bigint], w: bigint): void => {
    h[3] ^= w; round(h); round(h); h[0] ^= w;
  };
  let slo = 0n;
  let shi = 0n;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const h: [bigint, bigint, bigint, bigint] = [
      k0 ^ 0x736f6d6570736575n,
      k1 ^ 0x646f72616e646f6dn ^ 0xeen,
      k0 ^ 0x6c7967656e657261n,
      k1 ^ 0x7465646279746573n,
    ];
    word(h, BigInt(i));
    word(h, BigInt(particles[o]) | (BigInt(particles[o + 1]) << 32n));
    word(h, BigInt(particles[o + 2]) | (BigInt(particles[o + 3]) << 32n));
    word(h, 24n << 56n);
    h[2] ^= 0xeen;
    for (let r = 0; r < 4; r++) round(h);
    slo += h[0] ^ h[1] ^ h[2] ^ h[3];
    h[1] ^= 0xddn;
    for (let r = 0; r < 4; r++) round(h);
    shi += h[0] ^ h[1] ^ h[2] ^ h[3];
  }
  return { lo: slo & M64, hi: shi & M64 };
}

describe('plato-core track A: C11 overlay twin parity, split-u32 speedup, and BranchingControllerAdapter', () => {
  it('C11 ss_overlay_vault_* is bit-exact with TypeScript SovereignOverlayVault across put, undo, redo, compact', () => {
    if (!existsSync(SEAL_BIN)) {
      execFileSync('make', ['-C', join(ROOT, 'native'), 'seal-test', 'STRICT=1'], { stdio: 'ignore' });
    }
    const raw = execFileSync(SEAL_BIN, ['--overlay-vectors'], { encoding: 'utf8' });
    const vec = JSON.parse(raw) as OverlayVectors;
    assert.equal(vec.schema, 'aquarius.softspace.overlay-vault.vectors.v1');
    const key = hex(vec.key);
    const ov = SovereignOverlayVault.create(key, vec.capacity);
    assert.ok(ov.put('personal', '', '{"monolayers":3}'));
    assert.ok(ov.put('operator', 'op-fft', '{"law":"fft"}'));
    const tx3 = ov.put('operator', 'op-fft', '{"law":"fft-v2"}');
    assert.ok(tx3);
    assertSealState(ov.vault, vec.afterPut3, 'afterPut3');
    assert.equal(ov.undo(tx3), true);
    assertSealState(ov.vault, vec.afterUndo3, 'afterUndo3');
    assert.equal(ov.redo(tx3), true);
    const comp = ov.compact(key, 0);
    assertSealState(comp.vault, vec.afterCompact, 'afterCompact');
  });

  it('split-u32 incremental seal matches BigInt reference bit-for-bit and beats BigInt by >= 10x (paired interleaved timing)', () => {
    const key = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const small = new Uint8Array(64 * 1024);
    for (let i = 0; i < small.length; i++) small[i] = (i * 131 + 17) & 0xff;
    // Warm up JIT
    const warm = new SoftspaceSealVault(small.subarray(0, 4096), 7, 1, key);
    assert.equal(warm.verify(1), true);

    const v = new SoftspaceSealVault(small, 7, 1, key);
    // Derive exact subkeys k[0], k[1] via BigInt PRF to check bit-exact sum on 64 KiB
    const kv = new DataView(key.buffer);
    const rk0 = kv.getBigUint64(0, true);
    const rk1 = kv.getBigUint64(8, true);
    const prf = (a: bigint, b: bigint): bigint => {
      const M64 = 0xffffffffffffffffn;
      const rol = (x: bigint, n: bigint): bigint => ((x << n) | (x >> (64n - n))) & M64;
      const h: [bigint, bigint, bigint, bigint] = [
        rk0 ^ 0x736f6d6570736575n, rk1 ^ 0x646f72616e646f6dn,
        rk0 ^ 0x6c7967656e657261n, rk1 ^ 0x7465646279746573n,
      ];
      const round = () => {
        let [x0, x1, x2, x3] = h;
        x0 = (x0 + x1) & M64; x1 = rol(x1, 13n) ^ x0; x0 = rol(x0, 32n);
        x2 = (x2 + x3) & M64; x3 = rol(x3, 16n) ^ x2;
        x0 = (x0 + x3) & M64; x3 = rol(x3, 21n) ^ x0;
        x2 = (x2 + x1) & M64; x1 = rol(x1, 17n) ^ x2; x2 = rol(x2, 32n);
        h[0] = x0; h[1] = x1; h[2] = x2; h[3] = x3;
      };
      const w = (m: bigint) => { h[3] ^= m; round(); round(); h[0] ^= m; };
      w(a); w(b); w(0n); w(24n << 56n);
      h[2] ^= 0xffn;
      for (let r = 0; r < 4; r++) round();
      return h[0] ^ h[1] ^ h[2] ^ h[3];
    };
    const k0 = prf(0x4c414e4530n, 7n);
    const k1 = prf(0x4c414e4531n, 7n);

    // Paired interleaved timing over 3 rounds (A=split-u32 verify, B=BigInt digest-only reference)
    let splitMs = 0;
    let bigintMs = 0;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      assert.equal(v.verify(1), true);
      splitMs += performance.now() - t0;

      const t1 = performance.now();
      const refSum = refBigIntDigestSum(v.particles, v.count, k0, k1);
      bigintMs += performance.now() - t1;

      assert.equal(v.sum.lo, refSum.lo);
      assert.equal(v.sum.hi, refSum.hi);
    }
    const speedup = bigintMs / splitMs;
    assert.ok(speedup >= 10, `expected split-u32 >= 10x faster than BigInt, got ${speedup.toFixed(1)}x`);
  });

  it('BranchingControllerAdapter preserves void op(uint32_t k[8]), Deepen/Retry/Split/Stop ledger, N3a trits, leakedBits==0, and cached dso_verify', () => {
    const adapter = createBranchingControllerAdapter(new BranchingController());
    assert.equal(adapter.invariantSignature, 'void op(uint32_t k[8])');
    assert.equal(adapter.n3aTritFor(false, false), N3A_TRIT_BASE);
    assert.equal(adapter.n3aTritFor(true, false), N3A_TRIT_PROPOSED);
    assert.equal(adapter.n3aTritFor(true, true), N3A_TRIT_VERIFIED);

    const spec: OperatorSpecification = {
      id: 'plato-adapter-mix',
      title: 'Two-stage XOR + rotate mix',
      domain: 'numerics',
      statement: 'XOR each word with 0x9e3779b9 then rotate left by 11.',
      reference: (k: Slab): Slab => {
        const out = k.slice();
        for (let i = 0; i < 8; i++) {
          const x = (out[i] ^ 0x9e3779b9) >>> 0;
          out[i] = ((x << 11) | (x >>> 21)) >>> 0;
        }
        return out;
      },
    };
    const outcome = adapter.synthesize(spec);
    assert.equal(outcome.resolved, true);
    assert.equal(outcome.ledger.leakedBits, 0);
    assert.ok(outcome.ledger.counts.deepen >= 1);
    assert.ok(outcome.ledger.counts.stop >= 1);

    const { source, symbol } = emitOperatorC(spec, outcome.stages);
    const vectors = drawVectors(spec.reference, 128, 'adapter-dso');
    const dirA = mkTmp();
    const dirB = mkTmp();
    const vA = verifyOperatorDso(source, symbol, vectors, dirA);
    const vB = verifyOperatorDso(source, symbol, vectors, dirB);
    assert.equal(vA.compiled, true);
    assert.equal(vA.equivalent, true);
    assert.equal(vB.compiled, true);
    assert.equal(vB.equivalent, true);
    assert.equal(vA.digest, vB.digest);
    assert.match(vA.dsoSha256, /^[0-9a-f]{64}$/);
    assert.match(vB.dsoSha256, /^[0-9a-f]{64}$/);
    if (process.platform !== 'darwin') {
      assert.equal(vA.dsoSha256, vB.dsoSha256);
    }
    // Cached dso_verify + stdin vector pipe leaves zero .vectors or dso_verify binaries in workDir
    const filesA = readdirSync(dirA);
    assert.equal(filesA.some((f) => f.endsWith('.vectors') || f === 'dso_verify'), false);

    const receipt = adapter.receipt(true, vA.equivalent);
    assert.equal(receipt.n3aTrit, N3A_TRIT_VERIFIED);
    assert.equal(receipt.leakedBits, 0);
    assert.equal(receipt.invariantSignature, 'void op(uint32_t k[8])');
  });
});
