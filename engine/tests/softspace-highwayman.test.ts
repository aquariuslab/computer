// Authored by: @greebledmind
/**
 * Highwayman egress (aquarius-ramblings playbook §4): what leaves softspace is a payload and one
 * 88-byte HWM1 frame that binds it, and no other byte.
 *
 * The frame layout is CanonHwm1Min88 of aquarius-ramblings/tools/canon_softspace_audit.c. In the
 * softspace tests the frame is sealed by C code under the RV32 word law (HIGHWAYMAN_C, in the run's
 * egress) and opened by the host with an independent implementation of SipHash-2-4-128.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  HWM1_MIN_BYTES,
  HWM1_MIN_VERSION,
  openEgress,
  sealEgress,
  siphash24_128,
  type EgressContext,
} from '../src/highwayman.js';
import { compileRv32Sources, findToolchain, runRv32Objects } from '../src/softspaceRun.js';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const KEY = Uint8Array.from({ length: 16 }, (_, i) => i);
const ctx: EgressContext = { key: KEY, epoch: 3, chainPrev: 0x1122334455667788n };
const words = (...v: number[]) => new Uint8Array(new Int32Array(v).buffer);

describe('SipHash-2-4-128, the MAC of a Highwayman frame', () => {
  it('gives the published reference outputs for the key 00 … 0f', () => {
    assert.equal(hex(siphash24_128(new Uint8Array(0), KEY)), 'a3817f04ba25a8e66df67214c7550293');
    assert.equal(hex(siphash24_128(Uint8Array.of(0), KEY)), 'da87c1d86b99af44347659119b22fc45');
  });
});

describe('the 88-byte HWM1 frame', () => {
  const payload = words(5, -7, 1 << 30);
  const request = words(1, 2, 3, 4, 5);
  const sealed = sealEgress(payload, { ...ctx, shard: 9, q: -2n, p: 108403n, request });

  it('has the layout of CanonHwm1Min88', () => {
    assert.equal(HWM1_MIN_BYTES, 88);
    assert.equal(sealed.length, payload.length + 88);
    const frame = sealed.subarray(payload.length);
    assert.equal(Buffer.from(frame.subarray(0, 4)).toString('ascii'), 'HWM1');
    const view = new DataView(frame.buffer, frame.byteOffset, 88);
    assert.equal(view.getUint32(4, true), HWM1_MIN_VERSION);
    assert.equal(HWM1_MIN_VERSION, 0x00020088);
    assert.equal(view.getUint32(8, true), 9);
    assert.equal(view.getUint32(12, true), 3);
    assert.equal(view.getBigInt64(16, true), -2n);
    assert.equal(view.getBigInt64(24, true), 108403n);
    assert.equal(view.getBigUint64(56, true), BigInt(payload.length));
    assert.equal(view.getBigUint64(80, true), ctx.chainPrev);
  });

  it('opens to the payload and the fields, with no byte outside the frame and its payload', () => {
    const e = openEgress(sealed, { ...ctx, request });
    assert.equal(e.verified, true, e.reason);
    assert.deepEqual([...e.payload], [...payload]);
    assert.equal(e.frame?.shard, 9);
    assert.equal(e.frame?.q, -2n);
    assert.equal(e.frame?.p, 108403n);
    assert.equal(e.frameBytes, 88);
    assert.equal(e.payloadBytes, 12);
    assert.equal(e.intermediateEgressBytes, 0);
  });

  it('negative_control: each of the 704 single-bit alterations of the frame is refused', () => {
    let refused = 0;
    for (let bit = 0; bit < 88 * 8; bit++) {
      const altered = sealed.slice();
      altered[payload.length + (bit >> 3)] ^= 1 << (bit & 7);
      if (!openEgress(altered, { ...ctx, request }).verified) refused++;
    }
    assert.equal(refused, 704);
  });

  it('negative_control: each single-bit alteration of the payload is refused', () => {
    let refused = 0;
    for (let bit = 0; bit < payload.length * 8; bit++) {
      const altered = sealed.slice();
      altered[bit >> 3] ^= 1 << (bit & 7);
      if (!openEgress(altered, { ...ctx, request }).verified) refused++;
    }
    assert.equal(refused, payload.length * 8);
  });

  it('negative_control: another key, request, epoch or chain value is refused', () => {
    assert.equal(openEgress(sealed, { ...ctx, key: KEY.map((b) => b ^ 1), request }).verified, false);
    const accepted = sealEgress(payload, { ...ctx, shard: 9, q: 1n, p: 0n, request });
    assert.equal(openEgress(accepted, { ...ctx, request }).verified, true);
    assert.equal(openEgress(accepted, { ...ctx, request: words(1, 2, 3, 4, 6) }).verified, false);
    assert.equal(openEgress(sealed, { ...ctx, epoch: 4, request }).verified, false);
    assert.equal(openEgress(sealed, { ...ctx, chainPrev: 0n, request }).verified, false);
  });

  it('negative_control: a byte written before the payload is intermediate egress and is refused', () => {
    const leaked = new Uint8Array(sealed.length + 2);
    leaked.set(sealed, 2);
    const e = openEgress(leaked, { ...ctx, request });
    assert.equal(e.verified, false);
    assert.equal(e.intermediateEgressBytes, 2);
    assert.match(e.reason, /intermediate/);
  });

  it('output with no frame is refused', () => {
    assert.equal(openEgress(new TextEncoder().encode('V 1\n'), ctx).verified, false);
  });
});

const haveClang = !!findToolchain().clang;

// The run side (runtime/softspace/libc/softspace_egress.c) is the one way a program writes out:
// softspace_out keeps bytes in the program's memory, and the run commits them under one frame.
const PROGRAM = String.raw`#include "softspace.h"
static int read_i32(void) {
  unsigned v = 0;
  for (int k = 0; k < 4; k++) v |= (unsigned)softspace_in() << (8 * k);
  return (int)v;
}
static void put(int v) { for (int k = 0; k < 4; k++) softspace_out((v >> (8 * k)) & 0xff); }
int main(void) {
  int a = read_i32(), b = read_i32();
  if (a == -1) *(volatile unsigned char *)0x10000000u = 'x';   /* a raw store to the UART, past the egress */
  put(a + b);
  put(a * b);
  return a < b;
}
`;

describe('Highwayman in softspace: a program under the word law writes out through the run\'s egress', { skip: haveClang ? false : 'no clang that targets riscv32' }, () => {
  const objects = haveClang ? compileRv32Sources([{ name: 'hwm.c', source: PROGRAM }], { opt: 'O1' }) : [];
  const run = async (a: number, b: number) => {
    const r = await runRv32Objects(objects, { input: words(a, b), memory: 'particle', maxSteps: 5_000_000 });
    assert.ok(r.egress, 'a default run goes through the Highwayman egress');
    return { ...r, egress: r.egress };
  };

  it('the payload leaves under one 88-byte frame that verifies, with no other byte', async () => {
    const r = await run(6, 7);
    assert.equal(r.egress.sealed, true);
    assert.equal(r.egress.verified, true, r.egress.reason);
    assert.equal(r.egress.frameBytes, 88);
    assert.equal(r.egress.payloadBytes, 8);
    assert.equal(r.egress.intermediateEgressBytes, 0);
    assert.deepEqual([...new Int32Array(r.output.slice().buffer)], [13, 42]);
    assert.equal(r.egress.q, 1n);
    // softspace storage: ParticleMemory under the word law, or the Pass-H vault of the native substrate law
    assert.match(r.ledger.memory, /ParticleMemory|SsVault: \d+ Particle16 carriers at rest/);
    assert.equal(r.ledger.rewind.exact, true);
  });

  it('negative_control: one raw byte stored to the UART before the commit is intermediate egress, and the run does not verify', async () => {
    const r = await run(-1, 7);
    assert.equal(r.egress.verified, false);
    assert.equal(r.egress.intermediateEgressBytes, 1);
  });
});
