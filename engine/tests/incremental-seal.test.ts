import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SoftspaceSealVault, type SealPatch } from '../src/softspaceIncrementalSeal.js';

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
  commits: { offset: number; data: string; deltaLo: string; deltaHi: string; entries: number[][]; state: VectorState }[];
}

const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
const hex64 = (x: bigint): string => x.toString(16).padStart(16, '0');

function assertState(v: SoftspaceSealVault, s: VectorState, label: string): void {
  assert.equal(v.epoch, s.epoch, `${label}: epoch`);
  assert.equal(hex64(v.sum.lo), s.sumLo, `${label}: sum lo`);
  assert.equal(hex64(v.sum.hi), s.sumHi, `${label}: sum hi`);
  assert.deepEqual(Array.from(v.header), s.header, `${label}: header carriers`);
  assert.deepEqual(Array.from(v.particles), s.particles, `${label}: carriers`);
}

// The fixture is emitted by the C11 implementation: `native/seal_test --vectors`.
const fixture = JSON.parse(
  readFileSync(new URL('../../tests/fixtures/incremental-seal-vectors.json', import.meta.url), 'utf8')
) as { schema: string; cases: VectorCase[] };

test('Incremental seal: byte-exact with the C11 substrate on shared vectors', () => {
  assert.equal(fixture.schema, 'aquarius.softspace.incremental-seal.vectors.v1');
  assert.ok(fixture.cases.length >= 5);
  for (const [n, c] of fixture.cases.entries()) {
    const v = new SoftspaceSealVault(hex(c.data), c.domain, c.epoch, hex(c.key));
    assertState(v, c.init, `case ${n} init`);
    let epoch = c.epoch;
    for (const [s, step] of c.commits.entries()) {
      const patch = v.commitRange(epoch, epoch + 1, step.offset, hex(step.data));
      assert.ok(patch, `case ${n} commit ${s} accepted`);
      epoch++;
      assert.equal(hex64(patch.delta.lo), step.deltaLo);
      assert.equal(hex64(patch.delta.hi), step.deltaHi);
      assert.deepEqual(patch.entries.map((e) => [e.index, ...e.x]), step.entries);
      assertState(v, step.state, `case ${n} commit ${s}`);
    }
    assert.equal(v.verify(epoch), true);
  }
});

test('Incremental seal: exact undo/redo, from-scratch equivalence and fail-closed audits', () => {
  let state = 0x9e3779b97f4a7c15n;
  const rng = (): number => {
    state = (state * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return Number(state >> 33n);
  };
  const key = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  for (const n of [1, 6, 7, 8, 13, 14, 15, 700]) {
    const ref = Uint8Array.from({ length: n }, () => rng() & 0xff);
    const orig = ref.slice();
    const v = new SoftspaceSealVault(ref, 7, 0, key);
    assert.equal(v.verify(0), true);
    assert.equal(v.verify(1), false, 'expected epoch is enforced');
    assert.deepEqual(v.read(0), ref);
    const sum0 = { ...v.sum };
    const header0 = v.header.slice();

    const STEPS = 24;
    const patches: SealPatch[] = [];
    for (let e = 0; e < STEPS; e++) {
      const off = rng() % n;
      const len = 1 + (rng() % Math.min(n - off, 40));
      const buf = Uint8Array.from({ length: len }, () => rng() & 0xff);
      ref.set(buf, off);
      const p = v.commitRange(e, e + 1, off, buf);
      assert.ok(p);
      patches.push(p);
    }
    assert.equal(v.verify(STEPS), true);
    assert.deepEqual(v.read(STEPS), ref);
    const off = Math.floor(n / 2);
    const len = Math.min(n - off, 9);
    assert.deepEqual(v.readRange(STEPS, off, len), ref.subarray(off, off + len));

    const fresh = new SoftspaceSealVault(ref, 7, STEPS, key);
    assert.deepEqual(fresh.sum, v.sum, 'incremental sum equals from-scratch sum');
    assert.deepEqual(fresh.header, v.header);
    assert.deepEqual(fresh.particles, v.particles);

    assert.equal(v.togglePatch(patches[0]), false, 'a patch that is not the newest is refused');
    for (let e = STEPS - 1; e >= 0; e--) assert.equal(v.togglePatch(patches[e]), true);
    assert.equal(v.epoch, 0);
    assert.deepEqual(v.sum, sum0, 'undo restores the sum bit for bit');
    assert.deepEqual(v.header, header0);
    assert.deepEqual(v.read(0), orig);
    for (let e = 0; e < STEPS; e++) assert.equal(v.togglePatch(patches[e]), true);
    assert.deepEqual(v.read(STEPS), ref);

    const c = rng() % v.count;
    v.particles[4 * c + 1] ^= 4;
    assert.equal(v.verify(STEPS), false, 'payload bit flip');
    assert.equal(v.readRange(STEPS, 7 * c, 1), null);
    assert.equal(v.commitRange(STEPS, STEPS + 1, 7 * c, Uint8Array.of(0x55)), null);
    v.particles[4 * c + 1] ^= 4;
    v.particles[4 * c + 3] ^= 1;
    assert.equal(v.verify(STEPS), false, 'tag bit flip');
    v.particles[4 * c + 3] ^= 1;
    if (v.count > 1) {
      const a = v.particles.slice(0, 4);
      v.particles.copyWithin(0, 4, 8);
      v.particles.set(a, 4);
      assert.equal(v.verify(STEPS), false, 'carrier reorder');
      const b = v.particles.slice(0, 4);
      v.particles.copyWithin(0, 4, 8);
      v.particles.set(b, 4);
    }
    v.header[8] ^= 2;
    assert.equal(v.verify(STEPS), false, 'header bit flip');
    v.header[8] ^= 2;
    assert.equal(v.verify(STEPS), true);

    const stale = v.particles.slice(0, 4);
    const last = v.commitRange(STEPS, STEPS + 1, 0, Uint8Array.of(ref[0] ^ 0xff));
    assert.ok(last);
    const current = v.particles.slice(0, 4);
    v.particles.set(stale, 0);
    assert.equal(v.verify(STEPS + 1), false, 'stale-carrier splice');
    v.particles.set(current, 0);
    assert.equal(v.togglePatch(last), true);
    assert.equal(v.verify(STEPS + 1), false, 'rollback is caught by the expected epoch');
    last.entries[0].x[0] ^= 8;
    assert.equal(v.togglePatch(last), false, 'tampered patch refused');
    assert.equal(v.verify(STEPS), true, 'vault intact after a refused patch');

    ref[n - 1] ^= 0x21;
    const whole = v.commit(STEPS, STEPS + 1, ref);
    assert.ok(whole);
    assert.equal(whole.entries.length, 1, 'whole-buffer commit re-seals one carrier');
    assert.deepEqual(v.read(STEPS + 1), ref);
  }
});
