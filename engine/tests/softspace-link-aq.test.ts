// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { aqssUnpack, unpackPatch } from '../src/softspaceLink.js';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, aq, assertExactOnParticle, recorded, softspaceRun } from './aq.js';

// The native linker: sections in Pass-H vaults, the link as one N2 patch, tried in an N5
// branch, read out through the boundary ring; AQSS containers on disk. Every link and run
// here goes through the aquarius binary (`aq softspace link`, `aq softspace run`); the tests
// read what aq wrote. In-process checks of the vaults, and comparisons with llvm-objcopy's
// image and the C substrate's containers, are a cross-check outside this suite:
// scripts/crosscheck/softspace-link.crosscheck.ts.

const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const work = mkdtempSync(join(tmpdir(), 'aq-link-'));
after(() => rmSync(work, { recursive: true, force: true }));
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const state = (v: { epoch: number; header: unknown; particles: unknown }) => JSON.stringify({ epoch: v.epoch, header: v.header, particles: v.particles });

/** `aq softspace link -o <out> <objects> --bin --json` */
function link(out: string, objects: string[]) {
  const r = aq(['softspace', 'link', '-o', join(work, out), ...objects, '--bin', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const summary = JSON.parse(r.stdout.toString('utf8'));
  const file = (ext: string) => new Uint8Array(readFileSync(join(work, `${out}${ext}`)));
  return { summary, file };
}

describe('native softspace linker, through the aquarius binary', () => {
  it('programs.rv32.o links to the recorded image and symbols', () => {
    const { summary, file } = link('p', [join(FIX, 'programs.rv32.o')]);
    recorded('link-programs', { sha256: sha(file('.bin')), bytes: file('.bin').length, symbols: summary.symbols });
  });

  it('the files aq writes: two toggles of its patch take the placed image to the linked one and back exactly', () => {
    const { file } = link('sb', [join(FIX, 'stageb.rv32.o'), join(FIX, 'stageb_lib.rv32.o')]);
    const placed = aqssUnpack(file('.aqss'))!;
    const linked = aqssUnpack(file('.linked.aqss'))!;
    const patch = unpackPatch(file('.patch.aqss'))!;
    assert.equal(placed.epoch, 0);
    const placedState = state(placed);
    assert.ok(placed.togglePatch(patch));
    assert.equal(state(placed), state(linked));
    assert.deepEqual(placed.read(1), file('.bin'));
    assert.ok(placed.togglePatch(patch));
    assert.equal(state(placed), placedState);
  });

  it('the patch aq writes changes only carriers that relocated fields cover', () => {
    const { file } = link('sb2', [join(FIX, 'stageb.rv32.o'), join(FIX, 'stageb_lib.rv32.o')]);
    const patch = unpackPatch(file('.patch.aqss'))!;
    const records = JSON.parse(new TextDecoder().decode(aqssUnpack(file('.records.aqss'))!.read(0)!));
    assert.equal(records.fields.length, 31);
    const covered = new Set<number>(records.fields.flatMap((f: { offset: number }) => [0, 1, 2, 3].map((k) => Math.floor((f.offset + k) / 7))));
    patch.delta.forEach((d, i) => {
      if (!covered.has(i)) assert.equal(d[0] | d[1] | d[2], 0, `carrier ${i}`);
    });
  });

  it('negative_control: an altered byte in an AQSS file aq wrote is refused; an altered patch does not apply and changes nothing', () => {
    const { file } = link('nc', [join(FIX, 'programs.rv32.o')]);
    const bad = file('.aqss').slice();
    bad[100] ^= 1;
    assert.equal(aqssUnpack(bad), null);
    const placed = aqssUnpack(file('.aqss'))!;
    const before = state(placed);
    const patch = unpackPatch(file('.patch.aqss'))!;
    patch.delta[7][0] ^= 1;
    assert.equal(placed.togglePatch(patch), false);
    assert.equal(state(placed), before);
    // aq itself refuses an altered object container
    writeFileSync(join(work, 'bad.aqss'), bad);
    const r = aq(['softspace', 'link', '-o', join(work, 'x'), join(work, 'bad.aqss')]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /not an authentic/);
  });

  it('negative_control: a relocated field that is not blank at epoch 0 is refused by aq', () => {
    const o = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.o')));
    const { file } = link('blank', [join(FIX, 'programs.rv32.o')]);
    const linked = file('.bin');
    const text = Buffer.from(o).indexOf(Buffer.from(linked.subarray(0, 16)));
    let diff = -1;
    for (let i = 0; i < linked.length && diff < 0; i++) if (o[text + i] !== linked[i]) diff = i & ~3;
    assert.ok(text >= 0 && diff >= 0);
    const altered = o.slice();
    altered[text + diff + 3] ^= 0x10;
    writeFileSync(join(work, 'altered.o'), altered);
    const r = aq(['softspace', 'link', '-o', join(work, 'y'), join(work, 'altered.o')]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /not blank/);
  });

  it('an undefined symbol is refused and named, with the object that wants it', () => {
    const r = aq(['softspace', 'link', '-o', join(work, 'z'), join(FIX, 'stageb.rv32.o')]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /undefined symbol (lib_scale|lib_name), wanted by stageb\.rv32\.o/);
  });

  it('the two-object program runs under the word law on ParticleMemory from the vault-linked image: the recorded aq results', () => {
    const objs = [join(FIX, 'stageb_egress.rv32.o'), join(FIX, 'stageb_lib.rv32.o')]; // the run's output leaves through the egress
    const got = ([['ackermann', ['2', '3']], ['classify_sum', ['8']], ['greet', []]] as const).map(([entry, args]) => {
      const run = softspaceRun(objs, { entry, args });
      assertExactOnParticle(run, entry);
      return { entry, end: run.end, output: run.text };
    });
    recorded('link-stageb-runs', got);
  });

  it('the ledger aq reports keeps logical and carrier bytes apart', () => {
    const { summary } = link('led', [join(FIX, 'stageb.rv32.o'), join(FIX, 'stageb_lib.rv32.o')]);
    const L = summary.ledger;
    assert.ok(L.carrierBytes.written > L.logicalBytes.written && L.logicalBytes.written > 0);
    assert.equal(L.sections, 6);
    assert.equal(L.relocatedFields, 31);
  });

  it('objects packed by aq as AQSS link to the same bytes', () => {
    const { file } = link('ref', [join(FIX, 'stageb.rv32.o'), join(FIX, 'stageb_lib.rv32.o')]);
    for (const n of ['stageb.rv32.o', 'stageb_lib.rv32.o']) assert.equal(aq(['softspace', 'pack-object', join(FIX, n), '-o', join(work, n.replace(/\.o$/, '.aqss'))]).status, 0);
    const again = link('ref2', [join(work, 'stageb.rv32.aqss'), join(work, 'stageb_lib.rv32.aqss')]);
    assert.deepEqual(again.file('.bin'), file('.bin'));
  });

  const clang = findToolchain().clang;
  it('a program that uses printf and a double multiply gets only the library sections it reaches', { skip: !clang && 'no riscv32 clang' }, () => {
    const src = join(work, 'uses.c');
    writeFileSync(src, '#include <stdio.h>\nvolatile double a = 3, b = 4;\nint main(void) { printf("%d\\n", (int)(a * b)); return 0; }\n');
    const run = softspaceRun([src]);
    assertExactOnParticle(run, 'uses.c');
    assert.equal(run.text, '12\n');
    // the whole library is over 28 KiB; printf and the multiply are a small part of it
    // printf, the double multiply, and the Highwayman egress (SipHash and the frame, about 1.6 KB) that every writing program carries
    assert.ok((run.ledger.imageBytes as number) < 15_000, `image ${run.ledger.imageBytes} bytes`);
  });
});
