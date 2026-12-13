// Authored by: @greebledmind
/**
 * The Metal stacked host writes out only under Highwayman frames, and stays resident between aq
 * commands (runtime/src/stacked_capacity_metal_host.mm, runtime/src/stackedNativeService.ts).
 *
 * The host is built from this tree with HIGHWAYMAN_C; its 20 B/element outputs are the payload of
 * an HWM1 frame whose root is the digest of the caller's input words. The engine reads the outputs
 * only from a frame that verifies.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { newEgressKey, openEgress, siphash24_128, siphash24_128Reference } from '../src/highwayman.js';

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CLI = join(ENGINE, 'bin/aquarius.js');
const RUNTIME = join(ENGINE, 'runtime');

function sealedHost(): string | null {
  if (process.platform !== 'darwin') return null;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import(${JSON.stringify(join(RUNTIME, 'src/stackedNativeService.ts'))}).then((m) => process.stdout.write(String(m.sealedStackedHostPath(${JSON.stringify(RUNTIME)}))))`],
  { encoding: 'utf8', timeout: 600_000 });
  const p = r.stdout.trim();
  return p && p !== 'null' && existsSync(p) ? p : null;
}
const HOST = sealedHost();
const skip = HOST ? false : 'the sealing Metal host is not available here';

function aq(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 600_000, env: { ...process.env, ...env } });
}

describe('Highwayman: the 32-bit SipHash', () => {
  it('equals the BigInt reference on every length 0-200 and on unaligned views', () => {
    const key = newEgressKey();
    const buf = new Uint8Array(203);
    for (let i = 0; i < buf.length; i++) buf[i] = (i * 151 + 7) & 0xff;
    for (let off = 0; off < 3; off++) {
      for (let n = 0; n <= 200; n++) {
        const m = buf.subarray(off, off + n);
        assert.deepEqual(siphash24_128(m, key), siphash24_128Reference(m, key), `length ${n} offset ${off}`);
      }
    }
  });
});

describe('the Metal stacked host writes out under HWM1 frames', { skip }, () => {
  it('aq run --stacked-v2: the outputs come from a verified frame; the digest is the per-command host\'s', () => {
    const resident = aq(['run', '--stacked-v2', '--json']);
    assert.equal(resident.status, 0, resident.stderr);
    const a = JSON.parse(resident.stdout);
    assert.equal(a.egress.verified, true);
    assert.equal(a.egress.frames, 1);
    assert.equal(a.egress.payloadBytes, a.nElements * 20);
    const perCommand = aq(['run', '--stacked-v2', '--json'], { AQ_RESIDENT_HOST: '0' });
    assert.equal(perCommand.status, 0, perCommand.stderr);
    const b = JSON.parse(perCommand.stdout);
    assert.equal(b.egress.verified, true);
    assert.equal(a.outputDigest64, b.outputDigest64);
  });

  it('an altered payload, an altered frame and another request are each refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aq-stacked-egress-'));
    try {
      const n = 64;
      const input = new Uint8Array(n * 32);
      for (let i = 0; i < input.length; i++) input[i] = (i * 37 + 11) & 0xff;
      writeFileSync(join(dir, 'in.bin'), input);
      const ctx = { key: newEgressKey(), epoch: 3, chainPrev: 0n };
      const r = spawnSync(HOST!, ['--exec-once', '--runtime-dir', RUNTIME, '--n', String(n), '--input-bin', join(dir, 'in.bin'),
        '--output-bin', join(dir, 'out.bin'), '--egress-key', Buffer.from(ctx.key).toString('hex'), '--egress-epoch', '3', '--egress-chain', '0'],
      { encoding: 'utf8', timeout: 120_000 });
      assert.equal(r.status, 0, r.stderr || r.stdout);
      assert.match(r.stdout, /"egressSealed":true/);
      const out = new Uint8Array(readFileSync(join(dir, 'out.bin')));
      assert.equal(out.length, n * 20 + 88);
      const ok = openEgress(out, { ...ctx, request: input });
      assert.equal(ok.verified, true, ok.reason);
      assert.equal(ok.payloadBytes, n * 20);

      const payloadAltered = out.slice(); payloadAltered[5] ^= 1;
      assert.match(openEgress(payloadAltered, { ...ctx, request: input }).reason, /payload is altered/);
      const frameAltered = out.slice(); frameAltered[n * 20 + 20] ^= 1;
      assert.match(openEgress(frameAltered, { ...ctx, request: input }).reason, /frame is altered/);
      const other = input.slice(); other[0] ^= 1;
      assert.match(openEgress(out, { ...ctx, request: other }).reason, /another request/);
      assert.equal(openEgress(out, { ...ctx, key: newEgressKey(), request: input }).verified, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a host without a seal has its outputs refused', () => {
    const installed = join(process.env.HOME ?? '', '.local/share/aquarius/current/runtime/build/stacked_capacity_metal_host');
    if (!existsSync(installed)) return;
    const r = aq(['run', '--stacked-v2', '--json'], { AQUARIUS_STACKED_METAL_HOST: installed, AQ_RESIDENT_HOST: '0' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /without a Highwayman frame; they are refused/);
  });
});

describe('the host of the intention pass stays resident between commands', { skip: process.platform === 'darwin' ? false : 'no Metal here' }, () => {
  const SPEC = 'evolution doubling\n  modulus 16\n  step 2*x + 1\n  horizon 3\n  terminal 7\n';
  it('a second aq intention command finds the pass warm, under a verified frame, with the same answers as a host per command', () => {
    const first = aq(['intention', '-e', SPEC, '--json']);
    assert.equal(first.status, 0, first.stderr);
    const a = JSON.parse(first.stdout);
    if (a.pass.backend !== 'metal-resident-gpu') return; // the GPU pass is not available here
    const second = JSON.parse(aq(['intention', '-e', SPEC, '--json']).stdout);
    assert.equal(second.pass.warm, true);
    assert.equal(second.pass.egress.verified, true);
    const perCommand = JSON.parse(aq(['intention', '-e', SPEC, '--json'], { AQ_RESIDENT_HOST: '0' }).stdout);
    assert.equal(perCommand.pass.warm, false);
    assert.deepEqual(second.statements, perCommand.statements);
  });
});
