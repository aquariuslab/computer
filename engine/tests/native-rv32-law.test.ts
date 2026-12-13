// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type Lift, NativeLaw, R_AND, R_COPY, liftRule } from '../src/nativeLaw.js';
import type * as NativeRv32 from '../runtime/src/nativeRv32Law.ts';
import type * as Reference from '../runtime/src/reference.ts';

// The runtime modules run as TypeScript under node (as the rest of runtime/ does).
const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const runtime = (f: string) => pathToFileURL(join(ENGINE, 'runtime/src', f)).href;

const RAM = 0x80000000;
const PROBE_OUTPUT = 'ok f9ae830a 003feb23 00000252 ffffebe8 000000f3 f7f61234 0000000d \n';

function image(words: number[]): Uint8Array {
  return new Uint8Array(new Uint32Array(words).buffer);
}

describe('computer\'s RV32IMA core as one fixed native law (Wolfram §§5–6, Closure §6 eq. 21)', () => {
  let mod: typeof NativeRv32;
  let ref: typeof Reference;
  let core: NativeRv32.NativeRv32Core;
  let template: Lift[];

  before(async () => {
    mod = await import(runtime('nativeRv32Law.ts'));
    ref = await import(runtime('reference.ts'));
    const ir = ref.loadCanonicalIrFromDir(join(ENGINE, 'runtime/fixtures/rv32-ir'), true);
    core = new mod.NativeRv32Core(ir, { ramWordsLog2: 9, maxCycles: 2048 });
    template = core.law.template.slice();
  });

  /** A copy of the core whose law has some lifts replaced (rule 0 writes nothing). */
  function mutated(edit: (ops: Lift[]) => void): NativeRv32.NativeRv32Core {
    const ops = template.slice();
    edit(ops);
    const law = new NativeLaw(ops, core.law.fixedBits, core.law.slotBits, core.law.slots);
    return Object.assign(Object.create(Object.getPrototypeOf(core)), core, { law }) as NativeRv32.NativeRv32Core;
  }

  it('the lift template is fixed and independent of the program', () => {
    const st = core.stats();
    assert.equal(st.nandGatesCompiled, 28699);
    assert.equal(st.liftsPerCycle, template.length);
    assert.ok(template.every((op) => op.rule >= 0 && op.rule < 256));
  });

  it('combine(7, 12): every latch equals the reference at every cycle, then reverses exactly', () => {
    const halt = RAM + 16;
    const r = mod.runNativeRefinement(core, {
      image: image([0x00a58633, 0x00a5f533, 0x00a64533, 0x00008067, 0x0000006f]),
      regs: { 1: halt, 10: 7, 11: 12 },
      maxCycles: 4,
    });
    assert.ok(r.loadRoundTrip, 'D(E(m)) = m');
    assert.deepEqual(r.mismatches, []);
    assert.equal(r.cycles, 4);
    assert.ok(r.reverseRestored);
    assert.ok(r.ok);
  });

  it('memory_probe.c: stack, byte/half/word loads and stores, mul/div, UART and syscon', () => {
    const probe = readFileSync(join(ENGINE, 'tests/fixtures/native-law/memory_probe.bin'));
    const r = mod.runNativeRefinement(core, {
      image: probe,
      regs: { 2: RAM + 4 * core.ramWords - 16 },
      maxCycles: 2048,
      stopOnSyscon: true,
    });
    assert.deepEqual(r.mismatches, []);
    assert.equal(r.outOfScope, null);
    assert.deepEqual(r.invariantViolations, []);
    assert.equal(r.nativeUart, PROBE_OUTPUT); // C semantics, computed independently
    assert.equal(r.referenceUart, PROBE_OUTPUT);
    assert.equal(r.nativeSyscon, 0x5555);
    assert.ok(r.eventCounts.mem_write_ram > 20 && r.eventCounts.mem_read_ram > 20, JSON.stringify(r.eventCounts));
    assert.ok(r.eventCounts.held_instr > 30, 'multi-cycle M instructions hold the instruction register');
    assert.ok(r.reverseRestored, 'the whole run reverses to the initial native state');
    assert.ok(r.ok);
  });

  it('negative_control: dropping one next-state copy is caught at that latch', () => {
    const target = core.slot.latch[1024 + 2]; // pc bit 2
    const bad = mutated((ops) => {
      const i = ops.findIndex((op, k) => k >= core.computeLifts && op.rule === R_COPY && op.t === target);
      ops[i] = { ...ops[i], rule: 0 };
    });
    const r = mod.runNativeRefinement(bad, {
      image: image([0x00a58633, 0x00a5f533, 0x00a64533, 0x00008067, 0x0000006f]),
      regs: { 1: RAM + 16, 10: 7, 11: 12 },
      maxCycles: 4,
    });
    assert.equal(r.ok, false);
    assert.deepEqual(r.mismatches[0], { cycle: 0, what: 'latches', detail: [1026] });
  });

  it('negative_control: a broken store commit is caught as a RAM difference', () => {
    // sw a0, 0(a1) ; lw a2, 0(a1) ; jal x0, 0
    const prog = image([0x00a5a023, 0x0005a603, 0x0000006f]);
    const regs = { 10: 0xdeadbeef, 11: RAM + 0x100 };
    const good = mod.runNativeRefinement(core, { image: prog, regs, maxCycles: 6 });
    assert.ok(good.ok, JSON.stringify(good.mismatches));
    const bad = mutated((ops) => {
      // commit lifts run word by word; word 0x40 (= 0x100 / 4) bit 0 is the one this store changes
      const commits = ops.flatMap((op, k) => (op.rule === R_AND && op.b === core.slot.delta[0] && op.t >= 0 ? [k] : []));
      assert.equal(commits.length, core.ramWords);
      const i = commits[0x40];
      ops[i] = { ...ops[i], rule: 0 };
    });
    const r = mod.runNativeRefinement(bad, { image: prog, regs, maxCycles: 6 });
    assert.equal(r.ok, false);
    assert.equal(r.mismatches[0].what, 'ram');
  });

  it('accesses outside the native RAM window are flagged as out of scope, not aliased', () => {
    // lw a0, 0(a1) ; jal x0, 0   with a1 beyond the 2 KiB window
    const r = mod.runNativeRefinement(core, {
      image: image([0x0005a503, 0x0000006f]),
      regs: { 11: RAM + 0x10000 },
      maxCycles: 4,
    });
    assert.equal(r.ok, false);
    assert.deepEqual(r.outOfScope?.faults, ['data_outside_window']);
  });

  it('uses rule numbers derived from truth tables', () => {
    assert.equal(liftRule((a, b) => 1 - (a & b)), 63);
    assert.equal(R_AND, 192);
  });
});
