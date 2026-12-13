// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LinkError } from '../../src/rv32Link.ts';
import { MapMemory, Rv32WordLaw } from '../../src/rv32WordLaw.ts';
import { LINK_DOMAIN, aqssPack, aqssUnpack, headerTag, linkInVaults, packPatch, unpackPatch, type VaultLinkOptions } from '../../src/softspaceLink.ts';
import { compileToRv32Objects, findToolchain, libcObjects, softspaceCli } from '../../src/softspaceRun.ts';
import { SoftspacePassHVault, n5RootRead } from '../../src/softspaceUniversal.ts';

// CROSS-CHECK, not part of npm test: the host is not the judge of softspace (tests/aq.ts).
// Run: node --test --experimental-strip-types scripts/crosscheck/softspace-link.crosscheck.ts
// In-process checks of the linker's vaults, comparisons with llvm-objcopy's programs.rv32.bin
// and with the C substrate's ss_ir_pack.
//
// The native linker: sections in Pass-H vaults, the link as one N2 patch, tried in an N5 branch,
// read out through the boundary ring; AQSS containers on disk.

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ENGINE = join(ROOT, 'engine');
const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const obj = (n: string) => ({ name: n, bytes: new Uint8Array(readFileSync(join(FIX, n))) });
const state = (v: SoftspacePassHVault) => JSON.stringify({ epoch: v.epoch, header: v.header, particles: v.particles });
const work = mkdtempSync(join(tmpdir(), 'aq-link-'));
after(() => rmSync(work, { recursive: true, force: true }));

describe('native softspace linker', () => {
  it('the linked vault reads out programs.rv32.bin byte for byte', () => {
    const link = linkInVaults([obj('programs.rv32.o')]);
    assert.equal(link.image.epoch, 1);
    assert.deepEqual(link.load().bytes, new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin'))));
    const syms: Record<string, number> = JSON.parse(readFileSync(join(FIX, 'programs.rv32.json'), 'utf8'));
    for (const [k, v] of Object.entries(syms)) assert.equal(link.symbols.get(k), 0x80000000 + v, k);
  });

  it('two toggles return the epoch-0 vault exactly, and every input section reads back byte for byte', () => {
    const link = linkInVaults([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')]);
    const linked = state(link.image);
    assert.ok(link.toggle());
    assert.equal(link.image.epoch, 0);
    const placed = state(link.image);
    const bytes0 = link.image.read(0)!;
    for (const s of link.sections) {
      const at = s.addr - link.base;
      if (s.bytes.length) assert.deepEqual(bytes0.subarray(at, at + s.size), s.bytes, `${s.object}:${s.name}`);
      else assert.ok(bytes0.subarray(at, at + s.size).every((b) => b === 0), `${s.object}:${s.name} is blank`);
    }
    for (const v of link.sectionVaults) assert.ok(v.read(0));
    assert.ok(link.toggle());
    assert.equal(state(link.image), linked);
    assert.ok(link.toggle());
    assert.equal(state(link.image), placed);
    assert.ok(link.toggle());
  });

  it('the patch changes only carriers that relocated fields cover, and its identity is the N5 root', () => {
    const trace: NonNullable<VaultLinkOptions['trace']> = {};
    const link = linkInVaults([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')], { trace });
    const covered = new Set(link.fields.flatMap((f) => [0, 1, 2, 3].map((k) => Math.floor((f.offset + k) / 7))));
    link.patch.delta.forEach((d, i) => {
      if (!covered.has(i)) assert.equal(d[0] | d[1] | d[2], 0, `carrier ${i}`);
    });
    assert.equal(n5RootRead(link.root), headerTag(link.image.header), 'the root holds the linked image identity');
    assert.notEqual(trace.identity, trace.candidate);
    assert.deepEqual(trace.n5, { opened: 1, committed: 1, closed: 0 });
  });

  it('negative_control: an altered particle or an altered patch is refused and the vault is unchanged', () => {
    const link = linkInVaults([obj('programs.rv32.o')]);
    const before = state(link.image);
    link.image.particles[5][1] ^= 1 << 4;
    const altered = state(link.image);
    assert.equal(link.toggle(), false);
    assert.equal(state(link.image), altered, 'nothing changed');
    link.image.particles[5][1] ^= 1 << 4;
    assert.equal(state(link.image), before);
    link.patch.delta[7][0] ^= 1;
    assert.equal(link.toggle(), false);
    assert.equal(state(link.image), before);
    link.patch.delta[7][0] ^= 1;
    assert.ok(link.toggle());
  });

  it('negative_control: a relocated field that is not blank at epoch 0 is refused', () => {
    const o = obj('programs.rv32.o');
    const want = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin')));
    const text = Buffer.from(o.bytes).indexOf(Buffer.from(want.subarray(0, 16)));
    let diff = -1;
    for (let i = 0; i < want.length && diff < 0; i++) if (o.bytes[text + i] !== want[i]) diff = i & ~3;
    const altered = o.bytes.slice();
    altered[text + diff + 3] ^= 0x10;
    assert.throws(() => linkInVaults([{ name: 'altered.o', bytes: altered }]), (e: Error) => e instanceof LinkError && /not blank/.test(e.message));
  });

  it('an undefined symbol closes the branch, leaves the root unchanged, and names the symbol and the object', () => {
    const trace: NonNullable<VaultLinkOptions['trace']> = {};
    assert.throws(() => linkInVaults([obj('stageb.rv32.o')], { trace }), (e: Error) => e instanceof LinkError && /undefined symbol (lib_scale|lib_name), wanted by stageb\.rv32\.o/.test(e.message));
    assert.deepEqual(trace.n5, { opened: 1, committed: 0, closed: 1 });
    assert.equal(n5RootRead(trace.root!), trace.identity, 'the root still holds the placed image identity');
  });

  it('the two-object program runs under the word law from the vault-linked image', () => {
    const link = linkInVaults([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')]);
    const image = link.load().bytes;
    const RAM = 0x80000000;
    const HALT = ((RAM + image.length + 15) & ~15) >>> 0;
    const run = (fn: string, args: number[]) => {
      const mem = new MapMemory();
      mem.writeImage(RAM, image);
      mem.writeImage(HALT, new Uint8Array([0x6f, 0, 0, 0]));
      const law = new Rv32WordLaw(mem, { pc: link.symbols.get(fn)! });
      law.x[1] = HALT;
      law.x[2] = 0x80008000;
      args.forEach((a, i) => (law.x[10 + i] = a));
      law.run((pc) => pc === HALT);
      return { a0: law.x[10], out: new TextDecoder().decode(Uint8Array.from(law.output)) };
    };
    assert.equal(run('ackermann', [2, 3]).a0, 9);
    assert.equal(run('classify_sum', [8]).a0 | 0, 308);
    assert.deepEqual(run('greet', []), { a0: 121, out: 'stageb_lib: stage b\n' });
  });

  it('the ledger keeps logical and carrier bytes apart; finalize is a labelled boundary commit', () => {
    const link = linkInVaults([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')]);
    const L = link.ledger;
    assert.ok(L.carrierBytes.written > L.logicalBytes.written && L.logicalBytes.written > 0);
    assert.equal(L.sections, 6);
    assert.equal(L.relocatedFields, 31);
    assert.deepEqual(L.boundary, []);
    const load = link.load();
    assert.equal(load.logicalBytes, 724);
    assert.ok(load.carrierBytes > load.logicalBytes);
    assert.ok(link.finalize());
    assert.equal(link.image.epoch, 2);
    assert.equal(link.toggle(), false, 'after the boundary the patch no longer applies');
    assert.equal(link.ledger.boundary[0].erasureMode, 'discard-labeled');
    assert.deepEqual(link.load().bytes, load.bytes);
    assert.equal(n5RootRead(link.root), headerTag(link.image.header), 'the root follows the finalized identity');
  });

  it('negative_control: load refuses an image whose identity is not the one the N5 root committed', () => {
    const a = linkInVaults([obj('programs.rv32.o')]);
    const b = linkInVaults([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')]);
    a.root.p = b.root.p; // a root committed to another image (same key)
    assert.throws(() => a.load(), /not the one the N5 root committed/);
  });

  it('AQSS containers: images, patches and objects round-trip; a flipped byte is refused', () => {
    const link = linkInVaults([obj('programs.rv32.o')]);
    const packed = aqssPack(link.image);
    const back = aqssUnpack(packed)!;
    assert.equal(state(back), state(link.image));
    const bad = packed.slice();
    bad[100] ^= 1;
    assert.equal(aqssUnpack(bad), null);
    const p = unpackPatch(packPatch(link.patch))!;
    assert.deepEqual([p.nbytes, p.domain, p.from, p.to, p.before, p.after, p.delta], [link.patch.nbytes, link.patch.domain, link.patch.from, link.patch.to, link.patch.before, link.patch.after, link.patch.delta]);
    // the patch from disk unlinks the vault from disk
    assert.ok(back.togglePatch(p));
    assert.equal(back.epoch, 0);
    const o = obj('programs.rv32.o');
    const ov = aqssUnpack(aqssPack(new SoftspacePassHVault(o.bytes, LINK_DOMAIN.OBJECT, 0, 7)))!;
    assert.deepEqual(ov.read(0), o.bytes);
  });

  const CC = ['/usr/bin/cc', '/opt/homebrew/opt/llvm/bin/clang'].find((c) => existsSync(c));
  it('AQSS bytes equal the C substrate\'s ss_ir_pack, and the C container unpacks here', { skip: !CC && 'no C compiler' }, () => {
    const src = join(work, 'aqss.c');
    writeFileSync(src, `#include <stdio.h>\n#include <string.h>\n#include "softspace_universal_substrate.h"\nint main(void){const char*s="native linker AQSS parity: 0123456789";uint8_t o[4096];size_t n=ss_ir_pack((const uint8_t*)s,strlen(s),0x4c494d47u,3,0x4c4e4b30u,o,sizeof o);for(size_t i=0;i<n;i++)printf("%02x",o[i]);return 0;}\n`);
    const exe = join(work, 'aqss');
    execFileSync(CC!, ['-O1', '-I', join(ROOT, 'include'), src, join(ROOT, 'native/softspace_universal_substrate.c'), '-o', exe, '-lm']);
    const c = execFileSync(exe, { encoding: 'utf8' }).trim();
    const s = new TextEncoder().encode('native linker AQSS parity: 0123456789');
    assert.equal(Buffer.from(aqssPack(new SoftspacePassHVault(s, 0x4c494d47, 3, 0x4c4e4b30))).toString('hex'), c);
    assert.deepEqual(aqssUnpack(new Uint8Array(Buffer.from(c, 'hex')))!.read(3), s);
  });

  it('aq softspace link writes the image, patch and records as AQSS; the files relink to the same bytes', async () => {
    const out = join(work, 'sb');
    const said: string[] = [];
    const code = await softspaceCli(['link', '-o', out, join(FIX, 'stageb.rv32.o'), join(FIX, 'stageb_lib.rv32.o'), '--bin'], { out: (s) => said.push(String(s)), err: (s) => said.push(s) });
    assert.equal(code, 0, said.join(''));
    const placed = aqssUnpack(new Uint8Array(readFileSync(`${out}.aqss`)))!;
    assert.equal(placed.epoch, 0);
    const patch = unpackPatch(new Uint8Array(readFileSync(`${out}.patch.aqss`)))!;
    assert.ok(placed.togglePatch(patch));
    assert.deepEqual(placed.read(1), new Uint8Array(readFileSync(`${out}.bin`)));
    assert.equal(state(placed), state(aqssUnpack(new Uint8Array(readFileSync(`${out}.linked.aqss`)))!));
    const records = JSON.parse(new TextDecoder().decode(aqssUnpack(new Uint8Array(readFileSync(`${out}.records.aqss`)))!.read(0)!));
    assert.equal(records.fields.length, 31);
    // objects as AQSS link the same
    for (const n of ['stageb.rv32.o', 'stageb_lib.rv32.o']) assert.equal(await softspaceCli(['pack-object', join(FIX, n), '-o', join(work, n.replace(/\.o$/, '.aqss'))]), 0);
    assert.equal(await softspaceCli(['link', '-o', `${out}2`, join(work, 'stageb.rv32.aqss'), join(work, 'stageb_lib.rv32.aqss'), '--bin'], { out: () => {}, err: () => {} }), 0);
    assert.deepEqual(readFileSync(`${out}2.bin`), readFileSync(`${out}.bin`));
  });

  const clang = findToolchain().clang;
  it('a library object gives only the sections the program reaches', { skip: !clang && 'no riscv32 clang' }, () => {
    // programs.rv32.o calls nothing in the C library: linked with it, the image is the same bytes
    const alone = linkInVaults([obj('programs.rv32.o')]).load().bytes;
    const libc = libcObjects(clang!);
    assert.deepEqual(linkInVaults([obj('programs.rv32.o'), ...libc]).load().bytes, alone);
    // negative_control: the same objects not marked as library are linked whole
    const whole = linkInVaults([obj('programs.rv32.o'), ...libc.map((o) => ({ name: o.name, bytes: o.bytes }))]).load().bytes;
    assert.ok(whole.length > alone.length + 10_000, `${whole.length} vs ${alone.length}`);
    // a program that uses printf and double multiply gets those (and what they call), and not divide
    const src = join(work, 'uses.c');
    writeFileSync(src, '#include <stdio.h>\nvolatile double a = 3, b = 4;\nint main(void) { printf("%d\\n", (int)(a * b)); return 0; }\n');
    const link = linkInVaults(compileToRv32Objects([src]));
    for (const s of ['main', 'printf', '__muldf3']) assert.ok(link.symbols.has(s), s);
    for (const s of ['__divdf3', '__addsf3', 'malloc']) assert.ok(!link.symbols.has(s), s);
  });
});
