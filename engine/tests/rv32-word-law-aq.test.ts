// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { ParticleCore, ParticleLawMemory, Rv32Fault, Rv32WordLaw } from '../src/rv32WordLaw.js';
import { linkInVaults } from '../src/softspaceLink.js';
import { Circuit, binCircuit } from '../src/nativeWordLaw.js';
import { ReusableCircuit } from '../src/liftCircuitReuse.js';
import type { BinFn } from '../src/nativeIr.js';
import { createParticleLawMemory, findToolchain } from '../src/softspaceRun.js';
import { ENGINE, SLOW, aq, assertExactOnParticle, assertNestedAgrees, outcome, recorded, softspaceRun } from './aq.js';

// Stage B: the word law executes RV32IM machine code from memory, one instruction per step,
// reversibly. Programs run through the aquarius binary on ParticleMemory; the evidence is
// their exact rewind, the agreement of direct and nested runs (rv32_nest.c carries out each
// operation in other instructions), the recorded aq results, and negative_control cases. Three
// tests inspect the law's own particle state in process, because no command shows it; they
// compare with nothing outside the run. Lockstep with the RV32 reference simulator and the
// reference decoder is a cross-check outside this suite: scripts/crosscheck/rv32-word-law.crosscheck.ts.

const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const RV32_FIX = join(ENGINE, 'tests/fixtures/rv32');
const RAM = 0x80000000;
const STACK = 0x80008000;
const JMP_SELF = new Uint8Array([0x6f, 0, 0, 0]);
const obj = (n: string) => ({ name: n, bytes: new Uint8Array(readFileSync(join(FIX, n))) });
const clang = findToolchain().clang;
const PROGRAMS = join(FIX, 'programs.rv32.o');

/** `aq run --rv32-hex <words> --law word`: the JSON result */
function hex(words: readonly number[], maxInstructions: number) {
  const r = aq(['run', '--rv32-hex', words.map((w) => (w >>> 0).toString(16).padStart(8, '0')).join(','), '--law', 'word', '--max-instructions', String(maxInstructions)]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.toString('utf8')) as { instructions: number; uartOutput: string; fault: string | null; snapshot: { pc: number; x: number[] }; rewind: { exact: boolean }; memory: string };
}

describe('rv32 word law: RV32IM machine code under the softspace law, through the aquarius binary', () => {
  let stageb: { image: Uint8Array; symbols: ReadonlyMap<string, number> };
  before(() => {
    const link = linkInVaults([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')]);
    stageb = { image: link.load().bytes, symbols: link.symbols };
  });

  it('every RV32IM operation at edge values (ops.c, inline assembly): the recorded aq digests, an exact rewind', { skip: !clang && 'no riscv32 clang' }, () => {
    const run = softspaceRun([join(RV32_FIX, 'ops.c')]);
    assertExactOnParticle(run, 'ops.c');
    const ops = run.text.trim().split('\n').map((l) => l.split(' ')[0]);
    for (const op of ['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and', 'mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu', 'addi', 'slti', 'sltiu', 'xori', 'ori', 'andi', 'slli', 'srli', 'srai',
      'lui', 'auipc', 'jal', 'jalr', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'lb', 'lh', 'lw', 'lbu', 'lhu', 'sb', 'sh', 'sw', 'fence']) assert.ok(ops.includes(op), op);
    recorded('rv32-ops', outcome(run));
  });

  it('nested: ops.c inside rv32_nest.c under the law prints the same digests as the direct run', { skip: !clang && 'no riscv32 clang' }, () => {
    const file = join(RV32_FIX, 'ops.c');
    assertNestedAgrees(softspaceRun([file]), softspaceRun([file], { nested: true }), 'ops.c');
  });

  it('every function of programs.rv32.o: the recorded aq results; collatz and gcd nested agree with the direct runs', () => {
    const cases = [['gcd', ['1071', '462']], ['fact', ['10']], ['fib', ['20']], ['fibr', ['12']], ['collatz', ['97']], ['isort', []], ['checksum', []], ['local_array', ['7']], ['calls', ['14']], ['mixed', ['5', '9']]] as const;
    const got = cases.map(([entry, args]) => {
      // the contract history: the instructions as written (under final, a certified loop may replace iterations)
      const run = softspaceRun([PROGRAMS], { entry, args, contract: 'history' });
      assertExactOnParticle(run, entry);
      return { entry, args, end: run.end, instructions: run.ledger.instructions };
    });
    recorded('rv32-programs', got);
    for (const [entry, args] of [['gcd', ['1071', '462']], ['collatz', ['27']]] as const)
      assertNestedAgrees(softspaceRun([PROGRAMS], { entry, args }), softspaceRun([PROGRAMS], { entry, args, nested: true }), entry);
  });

  it('two linked objects: indirect calls through a table, a switch jump table, recursion, strings, and code the program writes and calls', () => {
    const objs = [join(FIX, 'stageb_egress.rv32.o'), join(FIX, 'stageb_lib.rv32.o')]; // the run's output leaves through the egress
    const got = ([['apply_all', ['7']], ['classify_sum', ['8']], ['ackermann', ['2', '2']], ['greet', []], ['run_generated', ['3', '4']]] as const).map(([entry, args]) => {
      const run = softspaceRun(objs, { entry, args });
      assertExactOnParticle(run, entry);
      return { entry, args, end: run.end, output: run.text };
    });
    recorded('rv32-stageb', got);
    // code written during the run, nested: the nest's memory holds the written words too
    assertNestedAgrees(softspaceRun(objs, { entry: 'run_generated', args: ['3', '4'] }), softspaceRun(objs, { entry: 'run_generated', args: ['3', '4'], nested: true }), 'run_generated');
  });

  it('negative_control: a store into the instruction being executed faults with the state unchanged', () => {
    // auipc a0,0 ; sw zero,4(a0) : the store targets the sw itself
    const h = hex([0x00000517, 0x00052223, 0x0000006f], 3);
    assert.match(h.fault ?? '', /overwrites the instruction being executed/);
    assert.equal(h.instructions, 1, 'the faulting store did not execute');
    assert.ok(h.rewind.exact);
  });

  it('negative_control: sltiu compares with the immediate, not with x0 (seqz)', () => {
    // li x6,v ; sltiu x5,x6,imm ; j .
    const sltiu = (v: number, word: number) => hex([((v & 0xfff) << 20) | (6 << 7) | 0x13, word, 0x6f], 2).snapshot.x[5];
    assert.equal(sltiu(0, 0x00133293 /* sltiu x5, x6, 1 */), 1);
    assert.equal(sltiu(7, 0x00133293), 0);
    assert.equal(sltiu(50, 0x06433293 /* sltiu x5, x6, 100 */), 1);
    assert.equal(sltiu(0xffe /* li x6, -2 */, 0xfff33293 /* sltiu x5, x6, -1: below 0xffffffff */), 1);
  });

  it(`random-word fuzz: any words in memory run to a fault or a step limit, and rewind to the exact start (${SLOW ? 200 : 40} programs through aq)`, () => {
    let seed = 99;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8);
    const pick = <T,>(a: T[]) => a[rnd() % a.length];
    const r5 = () => rnd() % 32;
    const gen = (): number => {
      const k = rnd() % 20;
      const [rd, rs1, rs2, i12] = [r5(), r5(), r5(), rnd() % 4096];
      if (k === 0) return Math.imul(rnd(), 2654435761) >>> 0;
      if (k < 6) { const f3 = rnd() % 8; const imm = f3 === 1 ? r5() : f3 === 5 ? (pick([0, 32]) << 5) | r5() : i12; return ((imm << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | 0x13) >>> 0; }
      if (k < 10) { const [f7, f3] = pick([[0, 0], [32, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [32, 5], [0, 6], [0, 7], [1, 0], [1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7]]); return ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | 0x33) >>> 0; }
      if (k < 12) return ((i12 << 20) | (rs1 << 15) | (pick([0, 1, 2, 4, 5]) << 12) | (rd << 7) | 0x03) >>> 0;
      if (k < 14) return (((i12 >> 5) << 25) | (rs2 << 20) | (rs1 << 15) | (pick([0, 1, 2]) << 12) | ((i12 & 31) << 7) | 0x23) >>> 0;
      if (k < 17) { const b = (((rnd() % 32) - 16) * 4) & 0x1fff; return ((((b >> 12) & 1) << 31) | (((b >> 5) & 63) << 25) | (rs2 << 20) | (rs1 << 15) | (pick([0, 1, 4, 5, 6, 7]) << 12) | (((b >> 1) & 15) << 8) | (((b >> 11) & 1) << 7) | 0x63) >>> 0; }
      if (k === 17) { const j = (((rnd() % 32) - 16) * 4) & 0x1fffff; return ((((j >> 20) & 1) << 31) | (((j >> 1) & 1023) << 21) | (((j >> 11) & 1) << 20) | (((j >> 12) & 255) << 12) | (rd << 7) | 0x6f) >>> 0; }
      if (k === 18) return ((((rnd() % 64) * 4) << 20) | (rs1 << 15) | (rd << 7) | 0x67) >>> 0;
      return ((rnd() << 12) | (rd << 7) | pick([0x37, 0x17])) >>> 0;
    };
    // registers set by the program itself (lui + addi), pointing into its code, its data and the devices
    const setRegs = () => {
      const w: number[] = [];
      for (let r = 1; r < 32; r++) {
        const v = [rnd() << 8, RAM + 0x100 + (rnd() % 64) * 4, 0x10000000 + (rnd() % 2) * 5, RAM + 0x1000 + (rnd() % 512)][r % 4] >>> 0;
        const lo = (v << 20) >> 20, hi = ((v - lo) >>> 12) & 0xfffff;
        w.push(((hi << 12) | (r << 7) | 0x37) >>> 0, (((lo & 0xfff) << 20) | (r << 15) | (r << 7) | 0x13) >>> 0);
      }
      return w;
    };
    let steps = 0, faults = 0;
    for (let t = 0; t < (SLOW ? 200 : 40); t++) {
      const prefix = setRegs();
      const body = Array.from({ length: 64 }, gen);
      const pad = Array.from({ length: 64 - prefix.length }, () => 0x00000013); // nops, so the body starts at RAM + 0x100
      const h = hex([...prefix, ...pad, ...body], 64 + 300);
      assert.ok(h.rewind.exact, `trial ${t}`);
      steps += h.instructions;
      if (h.fault) faults++;
    }
    assert.ok(steps > 62 * 40 && faults > 10, `${steps} steps, ${faults} faults`);
  });

  // in process: the law's own particle state, which no command shows
  it("(in process) on ParticleMemory the law's own state (registers, pc, history, tapes) is particle words the program cannot reach; the rewind blanks them", async () => {
    const HALT = ((RAM + stageb.image.length + 15) & ~15) >>> 0;
    const mem = (await createParticleLawMemory(0x10000)) as ParticleLawMemory;
    mem.writeImage(RAM, stageb.image);
    mem.writeImage(HALT, JMP_SELF);
    const law = new Rv32WordLaw(mem, { pc: stageb.symbols.get('greet')! });
    assert.ok(law.core instanceof ParticleCore);
    const L = (law.core as ParticleCore).layout;
    law.x[1] = HALT;
    law.x[2] = STACK;
    const start = law.snapshot();
    const r0 = mem.coreAccess.reads;
    law.run((pc) => pc === HALT);
    assert.ok(mem.coreAccess.reads > r0 + law.stats.instructions, 'every step reads its state from particle words');
    // the registers and the output tape are the particle words themselves
    for (let k = 1; k < 32; k++) assert.equal(law.x[k], mem.pm.loadBytes(L.core + 4 * k, 4) >>> 0, `x${k}`);
    const out = law.outputBytes();
    assert.ok(out.length > 0);
    assert.equal(mem.pm.loadBytes(L.output, 1), out[0], 'the output tape is in ParticleMemory until read at the boundary');
    assert.ok(law.historyLength > 0 && mem.pm.loadBytes(L.history, 4) !== undefined);
    // the program cannot address the law's state
    for (const at of [L.core, L.history, L.output]) assert.equal(mem.inRange(RAM + at, 4), false);
    law.rewind();
    assert.deepEqual(law.snapshot(), start);
    assert.equal(law.historyLength, 0);
    for (let i = 0; i < 64; i++) assert.equal(mem.pm.loadBytes(L.history + 4 * i, 4), 0, 'history slots blank after the rewind');
    assert.equal(mem.pm.loadBytes(L.output, 4), 0, 'output tape blank after the rewind');
    assert.equal(mem.retainedBits(), 0);
  });

  it('negative_control (in process): a load from the address of the core page faults with the state unchanged; an altered particle history entry is caught by the rewind', async () => {
    const mem = (await createParticleLawMemory(0x10000)) as ParticleLawMemory;
    const LW = (11 << 15) | (2 << 12) | (10 << 7) | 3; // lw a0, 0(a1)
    mem.writeImage(RAM, new Uint8Array(new Uint32Array([LW, 0x6f]).buffer));
    const law = new Rv32WordLaw(mem, { pc: RAM });
    law.x[11] = RAM + (law.core as ParticleCore).layout.core + 4 * 10;
    const before = law.snapshot();
    assert.throws(() => law.step(), Rv32Fault);
    assert.deepEqual(law.snapshot(), before);
    // altered history in particle memory
    const HALT = ((RAM + stageb.image.length + 15) & ~15) >>> 0;
    const m2 = (await createParticleLawMemory(0x10000)) as ParticleLawMemory;
    m2.writeImage(RAM, stageb.image);
    m2.writeImage(HALT, JMP_SELF);
    const l2 = new Rv32WordLaw(m2, { pc: stageb.symbols.get('ackermann')! });
    l2.x[1] = HALT; l2.x[2] = STACK; l2.x[10] = 2; l2.x[11] = 2;
    const s2 = l2.snapshot();
    l2.run((pc) => pc === HALT);
    const L = (l2.core as ParticleCore).layout;
    const at = L.history + 8 * Math.floor(l2.historyLength / 2);
    m2.setCoreWord(at, (m2.coreWord(at) ^ 0x10) >>> 0); // payload bit of a middle entry
    let caught = false;
    try { l2.rewind(); caught = JSON.stringify(l2.snapshot()) !== JSON.stringify(s2); } catch (e) { caught = /state_mismatch|fault|outside|history/i.test(String(e)); }
    assert.ok(caught, 'the altered entry does not rewind to the start');
  });


  it('the ledger: under 32 history bits per instruction (memory log included); the native format gives the same results', () => {
    for (const [fn, arg] of [['collatz', '97'], ['local_array', '7'], ['calls', '14']] as const) {
      const run = softspaceRun([PROGRAMS], { entry: fn, args: [arg] });
      assertExactOnParticle(run, fn);
      assert.ok(run.ledger.peakHistoryBits < 32 * run.ledger.instructions, `${fn}: under one 32-bit word of history per instruction, the memory's log included`);
      const native = aq(['softspace', 'run', join(FIX, 'programs.ll'), '--entry', fn, '--json', '--', arg]);
      assert.equal(JSON.parse(native.stdout.toString('utf8')).end.value, String(run.end.kind === 'return' ? run.end.value : -1), `${fn}: the native format and RV32 agree`);
    }
  });

  it('history records only what the state after a step does not hold: fewer bits than the full scheme, the same run, an exact rewind', () => {
    for (const [fn, arg] of [['collatz', '97'], ['local_array', '7'], ['calls', '14'], ['fibr', '12']] as const) {
      const full = softspaceRun([PROGRAMS], { entry: fn, args: [arg], history: 'full' });
      const nec = softspaceRun([PROGRAMS], { entry: fn, args: [arg], contract: 'history' });
      assertExactOnParticle(nec, fn);
      assert.deepEqual(nec.end, full.end, fn);
      const b = nec.ledger.historyBits as { value: number; tag: number; place: number; control: number; device: number };
      assert.equal(b.value + b.tag + b.place + b.control + b.device, nec.ledger.peakHistoryBits, `${fn}: the columns add up`);
      assert.ok(nec.ledger.peakHistoryBits < 0.6 * full.ledger.peakHistoryBits, `${fn}: ${nec.ledger.peakHistoryBits} vs ${full.ledger.peakHistoryBits} bits`);
      assert.ok(b.tag > 0 && b.place > 0, `${fn}: tags and places are used`);
      // the C11 substrate and the JavaScript law keep the same records: the same bits in every column
      const word = softspaceRun([PROGRAMS], { entry: fn, args: [arg], law: 'word', contract: 'history' });
      assert.deepEqual(word.ledger.historyBits, nec.ledger.historyBits, `${fn}: the same columns under both laws`);
      assert.equal(word.ledger.instructions, nec.ledger.instructions, `${fn}: the same instruction count`);
    }
  });

  // in process: the law's own particle state, which no command shows
  it('negative_control (in process, ParticleMemory): an altered tag or place makes the rewind report state_mismatch', async () => {
    const bin = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin')));
    const syms: Record<string, number> = JSON.parse(readFileSync(join(FIX, 'programs.rv32.json'), 'utf8'));
    const HALT = RAM + 0x1000;
    let altered = 0;
    for (const target of [0 /* SAME */, 1 /* ZERO */, 2 /* REG */, 3 /* STACK */]) {
      const mem = (await createParticleLawMemory(STACK + 0x1000 - RAM)) as ParticleLawMemory;
      mem.writeImage(RAM, bin);
      mem.writeImage(HALT, JMP_SELF);
      const law = new Rv32WordLaw(mem, { pc: RAM + syms.calls, code: { lo: RAM, hi: RAM + bin.length } });
      law.x[1] = HALT;
      law.x[2] = STACK;
      law.x[10] = 14;
      const start = JSON.stringify(law.snapshot());
      law.run((pc) => pc === HALT);
      const H = law.H;
      const i = H.findIndex((e) => e % 16 === target);
      assert.ok(i >= 0, `a record of kind ${target}`);
      // a tag becomes a full value that differs from what it stood for; a place names the next register or slot
      const e = H[i], pl = Math.floor(e / 16);
      const ne = target <= 1 ? 0x5a5a5a5a * 16 + 4 : target === 2 ? ((pl % 31) + 1) * 16 + 2 : ((pl + 1) % 8) * 16 + 3;
      const at = (law.core as ParticleCore).layout.history + 8 * i;
      mem.setCoreWord(at, ne % 2 ** 32);
      mem.setCoreWord(at + 4, ((mem.coreWord(at + 4) & ~0xff) | Math.floor(ne / 2 ** 32)) >>> 0);
      altered++;
      let reported = '';
      try {
        law.rewind();
        if (JSON.stringify(law.snapshot()) !== start) reported = 'state_mismatch: the rewound state differs from the start';
      } catch (err) {
        reported = (err as Error).message;
      }
      assert.match(reported, /state_mismatch/, `kind ${target}`);
    }
    assert.equal(altered, 4);
  });

  it('(in process) a lift circuit built once and run again on new inputs gives what a freshly built circuit gives, with the same lifts', () => {
    const fns: BinFn[] = ['add', 'sub', 'mul', 'udiv', 'sdiv', 'urem', 'srem', 'shl', 'lshr', 'ashr', 'and', 'or', 'xor', 'eq', 'ult', 'slt', 'sge', 'umax', 'smin'];
    const vals = [0n, 1n, 31n, 32n, 0x7fffffffn, 0x80000000n, 0xffffffffn, 0xdeadbeefn];
    for (const w of [32, 64]) for (const fn of fns) {
      const T = new ReusableCircuit();
      const ia = T.input(0n), ib = T.input(0n);
      const out = binCircuit(T, fn, ia, ib, w);
      T.uncompute();
      for (const a of vals) for (const b of vals) {
        const C = new Circuit();
        const o = binCircuit(C, fn, C.input(a), C.input(b), w);
        T.reeval([[ia, a], [ib, b]]);
        assert.equal(T.v[out], C.v[o], `${fn}/${w}(${a}, ${b})`);
        assert.equal(T.tape.length, C.tape.length);
        T.uncompute();
        C.uncompute();
      }
    }
  });

  it('reachable from aq softspace run --isa rv32 and aq run --rv32-hex --law word', () => {
    const r = softspaceRun([join(FIX, 'stageb_egress.rv32.o'), join(FIX, 'stageb_lib.rv32.o')], { entry: 'greet' });
    assert.equal(r.text, 'stageb_lib: stage b\n');
    assertExactOnParticle(r, 'greet');
    assert.match(r.ledger.law, /C11 softspace substrate/, 'the default law is the native substrate');
    // the JavaScript law, on ParticleMemory: the same result and output, its own primitive
    const w = softspaceRun([join(FIX, 'stageb_egress.rv32.o'), join(FIX, 'stageb_lib.rv32.o')], { entry: 'greet', law: 'word' });
    assert.equal(w.text, r.text);
    assert.equal(w.ledger.instructions, r.ledger.instructions);
    assertExactOnParticle(w, 'greet (word law)');
    assert.match(String((w.ledger.assumedPrimitives as string[])[0]), /junction evaluations per word read/);
    // li a0,5 ; add a0,a0,a0 ; lui a1,0x10000 ; li a2,'A' ; sb a2,0(a1) ; j .
    const h = hex([0x00500513, 0x00a50533, 0x100005b7, 0x04100613, 0x00c58023, 0x0000006f], 6);
    assert.equal(h.uartOutput, 'A');
    assert.equal(h.snapshot.x[10], 10);
    assert.ok(h.rewind.exact);
    assert.match(h.memory, /ParticleMemory/);
  });
});
