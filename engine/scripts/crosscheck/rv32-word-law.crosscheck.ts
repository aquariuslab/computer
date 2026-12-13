// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LinkError, linkRv32, type LinkedImage } from '../../src/rv32Link.ts';
import { linkInVaults } from '../../src/softspaceLink.ts';
import { MapMemory, ParticleCore, ParticleLawMemory, Rv32Fault, Rv32WordLaw, decodeRv32, decodeRv32ByLifts, type LawMemory } from '../../src/rv32WordLaw.ts';
import { createParticleLawMemory, runRv32HexUnderLaw, runRv32Objects, runSoftspace } from '../../src/softspaceRun.ts';
import { parseLlvmModule } from '../../src/llvmFrontend.ts';
import type * as Reference from '../../runtime/src/reference.ts';

// CROSS-CHECK, not part of npm test: the host is not the judge of softspace (tests/aq.ts).
// Run: node --test --experimental-strip-types scripts/crosscheck/rv32-word-law.crosscheck.ts
// Lockstep with computer's RV32 reference simulator, the reference decoder, llvm-objcopy's image,
// and MapMemory beside ParticleMemory.
//
// Stage B: the word law executes RV32IM machine code from memory, one instruction per
// step, reversibly, in lockstep with computer's RV32 reference.

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const RAM = 0x80000000;
const STACK = 0x80008000;
const JMP_SELF = new Uint8Array([0x6f, 0, 0, 0]);
const obj = (n: string) => ({ name: n, bytes: new Uint8Array(readFileSync(join(FIX, n))) });
const words = (a: number[]) => new Uint8Array(new Uint32Array(a).buffer);

let ref: typeof Reference;
let ir: ReturnType<typeof Reference.loadCanonicalIrFromDir>;

/** Run on the law and the reference side by side, comparing x0–x31 and pc after every instruction. */
function lockstep(image: [number, Uint8Array][], entry: number, regs: Record<number, number>, stop: number, mem: LawMemory = new MapMemory(), ramBytes = STACK - RAM) {
  const core = new ref.Rv32IrReferenceAdapter(ir);
  core.resetCold(entry);
  for (const [a, b] of image) {
    core.writeMemory(a, b);
    mem.writeImage(a, b);
  }
  const law = new Rv32WordLaw(mem, { pc: entry });
  for (const [r, v] of Object.entries(regs)) {
    core.setRegister(+r, v >>> 0);
    law.x[+r] = v >>> 0;
  }
  const start = law.snapshot();
  let n = 0;
  while (law.pc !== stop && !law.stopped) {
    const word = mem.load(law.pc, 4);
    const at = law.pc;
    law.step();
    core.stepInstruction();
    n++;
    const s = core.snapshot();
    assert.equal(s.pc >>> 0, law.pc, `pc after 0x${at.toString(16)} (0x${word.toString(16)})`);
    for (let r = 0; r < 32; r++) assert.equal(s.x[r] >>> 0, law.x[r], `x${r} after 0x${at.toString(16)} (0x${word.toString(16)}), instruction ${n}`);
    assert.ok(n < 100_000, 'did not stop');
  }
  const ramLaw = Uint8Array.from({ length: ramBytes }, (_, i) => mem.load(RAM + i, 1));
  assert.deepEqual(core.readMemory(RAM, ramBytes), ramLaw, 'memory at the end');
  const uart = core.readUart();
  assert.deepEqual(Uint8Array.from(law.output), uart, 'UART bytes');
  const result = { a0: law.x[10], n, out: new TextDecoder().decode(uart), stats: { ...law.stats } };
  law.rewind();
  assert.deepEqual(law.snapshot(), start, 'rewind');
  return result;
}

describe('rv32 word law: RV32IM machine code under the softspace law', () => {
  let stageb: Pick<LinkedImage, 'image' | 'symbols' | 'sections'>;
  before(async () => {
    ref = await import(pathToFileURL(join(ENGINE, 'runtime/src/reference.ts')).href);
    ir = ref.loadCanonicalIrFromDir(join(ENGINE, 'runtime/fixtures/rv32-ir'), true);
    // the native linker (sections in vaults, one N2 patch, read out through the boundary ring)
    const link = linkInVaults([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')]);
    stageb = { image: link.load().bytes, symbols: link.symbols, sections: link.sections };
  });

  it('decodes user-level RV32IM; everything outside it faults', () => {
    assert.deepEqual(decodeRv32(0x00b50533), { op: 'add', rd: 10, rs1: 10, rs2: 11, imm: 0 });
    assert.equal(decodeRv32(0x02b54533).op, 'div');
    assert.equal(decodeRv32(0x0ff0000f).op, 'fence');
    for (const [w, why] of [[0x00000073, 'ecall'], [0x00100073, 'ebreak'], [0x30002573, 'csrr'], [0x0000100f, 'fence.i'], [0x0805252f, 'amo'], [0, 'zero'], [0x02051513, 'slli funct7']] as const)
      assert.throws(() => decodeRv32(w), Rv32Fault, why);
  });

  it('lockstep with the RV32 reference on every function of programs.rv32.bin, and on memory_probe', () => {
    const bin = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin')));
    const syms: Record<string, number> = JSON.parse(readFileSync(join(FIX, 'programs.rv32.json'), 'utf8'));
    const HALT = RAM + 0x1000;
    const DATA = 0x80004000;
    const cases: [string, number[], Uint8Array?][] = [
      ['gcd', [1071, 462]], ['fib', [25]], ['fact', [12]], ['collatz', [27]], ['mixed', [-37, 5]], ['mixed', [-2147483648, -1]],
      ['mixed', [9, 0]], ['fibr', [10]], ['calls', [6]], ['local_array', [7]], ['isort', [DATA, 5], words([5, 3, 9, 1, 7])],
      ['checksum', [DATA, 6], new TextEncoder().encode('abcdef')],
    ];
    assert.deepEqual(new Set(cases.map((c) => c[0])), new Set(Object.keys(syms)), 'every function');
    for (const [fn, args, data] of cases) {
      const regs: Record<number, number> = { 1: HALT, 2: STACK };
      args.forEach((a, i) => (regs[10 + i] = a));
      const image: [number, Uint8Array][] = [[RAM, bin], [HALT, JMP_SELF]];
      if (data) image.push([DATA, data]);
      lockstep(image, RAM + syms[fn], regs, HALT);
    }
    const probe = lockstep([[RAM, new Uint8Array(readFileSync(join(ENGINE, 'tests/fixtures/native-law/memory_probe.bin')))]], RAM, { 2: STACK }, -1);
    assert.equal(probe.out, 'ok f9ae830a 003feb23 00000252 ffffebe8 000000f3 f7f61234 0000000d \n');
  });

  it('two linked objects: indirect calls through a table, a switch jump table, recursion, strings and data equal the reference', () => {
    const HALT = ((RAM + stageb.image.length + 15) & ~15) >>> 0;
    const run = (fn: string, args: number[]) => {
      const regs: Record<number, number> = { 1: HALT, 2: STACK };
      args.forEach((a, i) => (regs[10 + i] = a));
      return lockstep([[RAM, stageb.image], [HALT, JMP_SELF]], stageb.symbols.get(fn)!, regs, HALT);
    };
    const ops = [(a: number, b: number) => a + b, (a: number, b: number) => a - b, (a: number, b: number) => a * b, (a: number, b: number) => a ^ b];
    assert.equal(run('apply_all', [7, 3]).a0 | 0, ops.reduce((acc, f) => (Math.imul(acc, 31) + f(7, 3)) | 0, 0));
    assert.equal(run('classify_sum', [8]).a0 | 0, [-1, 11, 23, 37, 41, 59, 67, 73, -1, -1].reduce((a, b) => a + b, 0));
    assert.equal(run('ackermann', [2, 3]).a0, 9);
    const g = run('greet', []);
    assert.equal(g.out, 'stageb_lib: stage b\n');
    assert.equal(g.a0, 3 * 7 + 5 * 7 + 7 * 7 + 4 * 1 + 5 + 7);
  });

  it('a program writes instruction words, calls them and gets the reference\'s result; the rewind leaves the buffer blank', () => {
    const HALT = ((RAM + stageb.image.length + 15) & ~15) >>> 0;
    const mem = new MapMemory();
    const r = lockstep([[RAM, stageb.image], [HALT, JMP_SELF]], stageb.symbols.get('run_generated')!, { 1: HALT, 2: STACK, 10: 5, 11: 9 }, HALT, mem);
    assert.equal(r.a0, 28);
    const buf = stageb.sections.find((s) => s.name === '.bss')!;
    assert.deepEqual(Array.from({ length: buf.size }, (_, i) => mem.load(buf.addr + i, 1)), new Array(buf.size).fill(0));
  });

  it('negative_control: a store into the instruction being executed faults with the state unchanged', () => {
    const mem = new MapMemory();
    mem.writeImage(RAM, stageb.image);
    const law = new Rv32WordLaw(mem, { pc: stageb.symbols.get('overwrite_self')! });
    law.x[2] = STACK;
    law.step(); // auipc t0, 0
    const before = law.snapshot();
    const stats = { ...law.stats };
    assert.throws(() => law.step(), /overwrites the instruction being executed/);
    assert.deepEqual(law.snapshot(), before);
    assert.deepEqual(law.stats, stats);
  });

  it('every RV32IM op, at each edge class, equals the reference (generated words, no compiler)', () => {
    const EDGE = [0, 1, 2, 0x7fffffff, 0x80000000, 0xffffffff, 0xfffffffe, 31, 32, 0x12345678, 0x80000001];
    const IMM = [0, 1, -1, 2047, -2048, 31, 100];
    const SH = [0, 1, 31];
    const R = (f7: number, f3: number) => (rs2: number, rs1: number, rd: number) => ((f7 << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | 0x33) >>> 0;
    const Iw = (f3: number, op = 0x13) => (imm: number, rs1: number, rd: number) => (((imm & 0xfff) << 20) | (rs1 << 15) | (f3 << 12) | (rd << 7) | op) >>> 0;
    const Bw = (f3: number) => (rs2: number, rs1: number, off: number) => ((((off >> 12) & 1) << 31) | (((off >> 5) & 63) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | (((off >> 1) & 15) << 8) | (((off >> 11) & 1) << 7) | 0x63) >>> 0;
    const Sw = (f3: number) => (rs2: number, rs1: number, imm: number) => ((((imm >> 5) & 127) << 25) | (rs2 << 20) | (rs1 << 15) | (f3 << 12) | ((imm & 31) << 7) | 0x23) >>> 0;
    const covered = new Set<string>();
    // one program: run `body` with x6 = a, x7 = b; check x5, pc and memory against the reference
    const check = (body: number[], a: number, b: number) => {
      const halt = RAM + 4 * body.length;
      const data: [number, Uint8Array] = [0x80001000, words([0x89abcdef, 0x01234567, 0xfedcba98, 0x7f80ff00])];
      const r = lockstep([[RAM, words([...body, 0x6f])], data], RAM, { 5: 0xdeadbeef, 6: a, 7: b, 8: 0x80001000 + 4, 2: STACK }, halt, new MapMemory(), 0x1010);
      return r;
    };
    const R_OPS: [string, number, number][] = [['add', 0, 0], ['sub', 32, 0], ['sll', 0, 1], ['slt', 0, 2], ['sltu', 0, 3], ['xor', 0, 4], ['srl', 0, 5], ['sra', 32, 5], ['or', 0, 6], ['and', 0, 7],
      ['mul', 1, 0], ['mulh', 1, 1], ['mulhsu', 1, 2], ['mulhu', 1, 3], ['div', 1, 4], ['divu', 1, 5], ['rem', 1, 6], ['remu', 1, 7]];
    for (const [op, f7, f3] of R_OPS) {
      for (const a of EDGE) for (const b of [...EDGE, 0xffffffff]) {
        check([R(f7, f3)(7, 6, 5)], a, b); // rd distinct
      }
      check([R(f7, f3)(7, 5, 5)], 0, 3); // rd = rs1 (in place where the law allows it)
      check([R(f7, f3)(5, 6, 5)], 9, 0); // rd = rs2
      check([R(f7, f3)(6, 6, 5)], 0x80000000, 0); // rs1 = rs2
      check([R(f7, f3)(7, 6, 0)], 5, 7); // rd = x0
      covered.add(op);
    }
    const I_OPS: [string, number, number[]][] = [['addi', 0, IMM], ['slti', 2, IMM], ['sltiu', 3, IMM], ['xori', 4, IMM], ['ori', 6, IMM], ['andi', 7, IMM], ['slli', 1, SH], ['srli', 5, SH], ['srai', 5, SH.map((s) => s | 0x400)]];
    for (const [op, f3, imms] of I_OPS) {
      for (const a of EDGE) for (const imm of imms) {
        check([Iw(f3)(imm, 6, 5)], a, 0);
        check([Iw(f3)(imm, 5, 5)], a, 0); // rd = rs1
      }
      covered.add(op);
    }
    for (const [op, imm] of [['lui', 0x80000], ['lui', 0xfffff], ['auipc', 0], ['auipc', 0x80000]] as const) {
      check([((imm << 12) | (5 << 7) | (op === 'lui' ? 0x37 : 0x17)) >>> 0], 0, 0);
      covered.add(op);
    }
    const B_OPS: [string, number][] = [['beq', 0], ['bne', 1], ['blt', 4], ['bge', 5], ['bltu', 6], ['bgeu', 7]];
    for (const [op, f3] of B_OPS) {
      for (const a of EDGE) for (const b of EDGE) check([Bw(f3)(7, 6, 8), Iw(0)(1, 0, 5), Iw(0)(2, 0, 5)], a, b); // taken skips one addi
      check([Bw(f3)(6, 6, 8), Iw(0)(1, 0, 5), Iw(0)(2, 0, 5)], 3, 3);
      covered.add(op);
    }
    // jal and jalr: forward, rd = x0 and rd = ra, and jalr clearing bit 0
    check([0x008002ef /* jal x5, +8 */, Iw(0)(1, 0, 6), Iw(0)(2, 0, 7)], 0, 0);
    check([0x0080006f /* jal x0, +8 */, Iw(0)(1, 0, 6), Iw(0)(2, 0, 7)], 0, 0);
    covered.add('jal');
    check([0x00000297 /* auipc x5,0 */, Iw(0, 0x67)(13, 5, 1) /* jalr x1, 13(x5) → +12, bit 0 cleared */, Iw(0)(1, 0, 6), Iw(0)(2, 0, 7)], 0, 0);
    check([0x00000297, Iw(0, 0x67)(12, 5, 5) /* jalr x5, 12(x5): rd = rs1 */, Iw(0)(1, 0, 6), Iw(0)(2, 0, 7)], 0, 0);
    covered.add('jalr');
    const L_OPS: [string, number][] = [['lb', 0], ['lh', 1], ['lw', 2], ['lbu', 4], ['lhu', 5]];
    for (const [op, f3] of L_OPS) {
      for (const off of [-4, 0, 3, 4, 7, 8].filter((o) => o % (f3 & 3 ? 1 << (f3 & 3) : 1) === 0)) check([Iw(f3, 0x03)(off, 8, 5)], 0, 0);
      check([Iw(f3, 0x03)(0, 8, 8)], 0, 0); // rd = base
      covered.add(op);
    }
    const S_OPS: [string, number][] = [['sb', 0], ['sh', 1], ['sw', 2]];
    for (const [op, f3] of S_OPS) {
      for (const v of EDGE) for (const off of [-4, 0, 2, 3, 4].filter((o) => o % (1 << f3) === 0)) check([Sw(f3)(6, 8, off), Iw(2, 0x03)(off & ~3, 8, 5)], v, 0);
      covered.add(op);
    }
    check([0x0ff0000f], 0, 0); // fence
    covered.add('fence');
    const all = new Set(['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and', 'mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu', 'addi', 'slti', 'sltiu', 'xori', 'ori', 'andi', 'slli', 'srli', 'srai',
      'lui', 'auipc', 'jal', 'jalr', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'lb', 'lh', 'lw', 'lbu', 'lhu', 'sb', 'sh', 'sw', 'fence']);
    assert.deepEqual([...all].filter((o) => !covered.has(o)), []);
  });

  it('negative_control: sltiu compares with the immediate, not with x0 (seqz)', () => {
    const run = (word: number, v: number) => {
      const mem = new MapMemory();
      mem.writeImage(RAM, words([word]));
      const law = new Rv32WordLaw(mem, { pc: RAM });
      law.x[6] = v;
      law.step();
      return law.x[5];
    };
    assert.equal(run(0x00133293 /* sltiu x5, x6, 1 */, 0), 1);
    assert.equal(run(0x00133293, 7), 0);
    assert.equal(run(0x06433293 /* sltiu x5, x6, 100 */, 50), 1);
    assert.equal(run(0xfff33293 /* sltiu x5, x6, -1: below 0xffffffff */, 0xfffffffe), 1);
  });

  it('random-word fuzz: any words in memory run to a fault or a step limit, and rewind to the exact start', () => {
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
    let steps = 0;
    let faults = 0;
    for (let t = 0; t < 200; t++) {
      const mem = new MapMemory();
      mem.writeImage(RAM, words(Array.from({ length: 64 }, gen)));
      const law = new Rv32WordLaw(mem, { pc: RAM + 4 * (rnd() % 64), input: new Uint8Array([7, 8]) });
      for (let r = 1; r < 32; r++) law.x[r] = [rnd() << 8, RAM + (rnd() % 64) * 4, 0x10000000 + (rnd() % 2) * 5, RAM + 0x1000 + (rnd() % 512)][r % 4] >>> 0;
      const start = law.snapshot();
      try {
        for (let n = 0; n < 300 && !law.stopped; n++) law.step();
      } catch (e) {
        assert.ok(e instanceof Rv32Fault, String(e));
        faults++;
      }
      steps += law.stats.instructions;
      law.rewind();
      assert.deepEqual(law.snapshot(), start, `trial ${t}`);
    }
    assert.ok(steps > 10_000 && faults > 50, `${steps} steps, ${faults} faults`);
  });

  it('stage-0 loader: programs.rv32.bin byte for byte; a field that is not blank and an undefined symbol are refused', () => {
    const want = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin')));
    assert.deepEqual(linkRv32([obj('programs.rv32.o')]).image, want);
    // a relocated field that is not blank
    const o = obj('programs.rv32.o');
    // the object's .text holds the image's bytes with every relocated field blank: find it and its first relocated word
    const text = Buffer.from(o.bytes).indexOf(Buffer.from(want.subarray(0, 16)));
    assert.ok(text > 0);
    let diff = -1;
    for (let i = 0; i < want.length && diff < 0; i++) if (o.bytes[text + i] !== want[i]) diff = i & ~3;
    assert.ok(diff >= 0, 'a relocated field');
    const altered = o.bytes.slice();
    altered[text + diff + 3] ^= 0x10; // set a bit inside the field the relocation fills
    assert.throws(() => linkRv32([{ name: 'altered.o', bytes: altered }]), (e: Error) => e instanceof LinkError && /not blank/.test(e.message));
    assert.throws(() => linkRv32([obj('stageb.rv32.o')]), (e: Error) => e instanceof LinkError && /undefined symbol (lib_scale|lib_name), wanted by stageb\.rv32\.o/.test(e.message));
  });

  it('ParticleMemory under the law: same results and output as the map; the rewind empties its log', async () => {
    const HALT = ((RAM + stageb.image.length + 15) & ~15) >>> 0;
    for (const fn of ['greet', 'ackermann', 'run_generated']) {
      const args = fn === 'ackermann' ? [2, 2] : fn === 'run_generated' ? [3, 4] : [];
      const results = [];
      for (const mem of [new MapMemory(), await createParticleLawMemory(0x10000)] as LawMemory[]) {
        mem.writeImage(RAM, stageb.image);
        mem.writeImage(HALT, JMP_SELF);
        const law = new Rv32WordLaw(mem, { pc: stageb.symbols.get(fn)! });
        law.x[1] = HALT;
        law.x[2] = STACK;
        args.forEach((a, i) => (law.x[10 + i] = a));
        const start = law.snapshot();
        law.run((pc) => pc === HALT);
        results.push({ a0: law.x[10], out: [...law.output], n: law.stats.instructions });
        law.rewind();
        assert.deepEqual(law.snapshot(), start, `${fn} on ${mem.name}`);
        assert.equal(mem.retainedBits(), 0);
        if ('pm' in mem) assert.equal((mem as { pm: { reversibleMark(): number } }).pm.reversibleMark(), 0, 'ParticleMemory log is empty');
      }
      assert.deepEqual(results[0], results[1], fn);
    }
  });

  it("on ParticleMemory the law's own state (registers, pc, history, tapes) is particle words the program cannot reach; the rewind blanks them", async () => {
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

  it('negative_control: a load from the address of the core page faults with the state unchanged; an altered particle history entry is caught by the rewind', async () => {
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

  it('decode by routes and lifts equals the reference decoder on every word tried, legal and faulting', () => {
    let s = 7, legal = 0;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
    const opcs = [0x37, 0x17, 0x6f, 0x67, 0x63, 0x03, 0x23, 0x13, 0x33, 0x0f, 0x73, 0x2f, 0x7f, 0x0b];
    for (let i = 0; i < 40000; i++) {
      const w = i & 1 ? rnd() : ((rnd() & ~0x7f) | opcs[i % opcs.length]) >>> 0;
      let a: unknown, b: unknown;
      try { a = decodeRv32(w); } catch (e) { a = String(e); }
      try { const r = decodeRv32ByLifts(w); b = r.ins; legal++; assert.ok(r.lifts > 0); } catch (e) { b = String(e); }
      assert.deepEqual(b, a, `0x${w.toString(16)}`);
    }
    assert.ok(legal > 5000, 'legal words were among those tried');
  });

  it('the ledger: under 32 history bits per instruction (memory log included), beside the native format', () => {
    const mod = parseLlvmModule(readFileSync(join(FIX, 'programs.ll'), 'utf8'));
    const bin = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin')));
    const syms: Record<string, number> = JSON.parse(readFileSync(join(FIX, 'programs.rv32.json'), 'utf8'));
    const HALT = RAM + 0x1000;
    for (const [fn, arg] of [['collatz', 97], ['local_array', 7], ['calls', 14]] as const) {
      const native = runSoftspace(mod, { entry: fn, args: [String(arg)], rewind: false });
      const mem = new MapMemory();
      mem.writeImage(RAM, bin);
      mem.writeImage(HALT, JMP_SELF);
      const law = new Rv32WordLaw(mem, { pc: RAM + syms[fn] });
      law.x[1] = HALT;
      law.x[2] = STACK;
      law.x[10] = arg;
      law.run((pc) => pc === HALT);
      assert.equal(BigInt(law.x[10]), native.end.kind === 'return' ? native.end.value : -1n, fn);
      assert.ok(law.stats.peakHistoryBits < 32 * law.stats.instructions, `${fn}: under one 32-bit word of history per instruction, the memory's log included`);
    }
  });

  it('history records only what the state after a step does not hold: fewer bits than the full scheme, the same run, an exact rewind', async () => {
    const bin = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin')));
    const syms: Record<string, number> = JSON.parse(readFileSync(join(FIX, 'programs.rv32.json'), 'utf8'));
    const HALT = RAM + 0x1000;
    const run = async (fn: string, arg: number, history: 'full' | 'necessary', memKind: 'map' | 'particle') => {
      const mem: LawMemory = memKind === 'map' ? new MapMemory() : await createParticleLawMemory(STACK + 0x1000 - RAM);
      mem.writeImage(RAM, bin);
      mem.writeImage(HALT, JMP_SELF);
      const law = new Rv32WordLaw(mem, { pc: RAM + syms[fn], history, code: { lo: RAM, hi: RAM + bin.length } });
      law.x[1] = HALT;
      law.x[2] = STACK;
      law.x[10] = arg;
      const start = JSON.stringify(law.snapshot());
      law.run((pc) => pc === HALT);
      return { law, start };
    };
    for (const [fn, arg] of [['collatz', 97], ['local_array', 7], ['calls', 14], ['fibr', 12]] as const) {
      const full = await run(fn, arg, 'full', 'particle');
      const nec = await run(fn, arg, 'necessary', 'particle');
      assert.equal(nec.law.x[10], full.law.x[10], fn);
      const b = nec.law.stats.peakBits;
      assert.equal(b.value + b.tag + b.place + b.control + b.device, nec.law.stats.peakHistoryBits, `${fn}: the columns add up`);
      assert.ok(nec.law.stats.peakHistoryBits < 0.6 * full.law.stats.peakHistoryBits, `${fn}: ${nec.law.stats.peakHistoryBits} vs ${full.law.stats.peakHistoryBits} bits`);
      assert.ok(b.tag > 0 && b.place > 0, `${fn}: tags and places are used`);
      nec.law.rewind();
      assert.equal(JSON.stringify(nec.law.snapshot()), nec.start, `${fn}: rewind`);
    }
  });

  it('negative_control: an altered tag or place makes the rewind report state_mismatch', async () => {
    const bin = new Uint8Array(readFileSync(join(FIX, 'programs.rv32.bin')));
    const syms: Record<string, number> = JSON.parse(readFileSync(join(FIX, 'programs.rv32.json'), 'utf8'));
    const HALT = RAM + 0x1000;
    let altered = 0;
    for (const target of [0 /* SAME */, 1 /* ZERO */, 2 /* REG */, 3 /* STACK */]) {
      const mem = new MapMemory();
      mem.writeImage(RAM, bin);
      mem.writeImage(HALT, JMP_SELF);
      const law = new Rv32WordLaw(mem, { pc: RAM + syms.calls, code: { lo: RAM, hi: RAM + bin.length } });
      law.x[1] = HALT;
      law.x[2] = STACK;
      law.x[10] = 14;
      const start = JSON.stringify(law.snapshot());
      law.run((pc) => pc === HALT);
      const i = law.H.findIndex((e) => e % 16 === target);
      assert.ok(i >= 0, `a record of kind ${target}`);
      // a tag becomes a full value that differs from what it stood for; a place names the next register or slot
      const e = law.H[i], pl = Math.floor(e / 16);
      law.H[i] = target <= 1 ? 0x5a5a5a5a * 16 + 4 : target === 2 ? ((pl % 31) + 1) * 16 + 2 : ((pl + 1) % 8) * 16 + 3;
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

  it('reachable from aq softspace run --isa rv32 and aq run --rv32-hex --law word', async () => {
    const r = await runRv32Objects([obj('stageb.rv32.o'), obj('stageb_lib.rv32.o')], { entry: 'greet' });
    assert.equal(new TextDecoder().decode(r.output), 'stageb_lib: stage b\n');
    assert.ok(r.ledger.rewind.exact && /ParticleMemory/.test(r.ledger.memory) && /junction evaluations per word read/.test(r.ledger.assumedPrimitives[0]));
    // li a0,5 ; add a0,a0,a0 ; lui a1,0x10000 ; li a2,'A' ; sb a2,0(a1) ; j .
    const h = await runRv32HexUnderLaw('00500513,00a50533,100005b7,04100613,00c58023,0000006f', { maxInstructions: 6 });
    assert.equal(h.uartOutput, 'A');
    assert.equal(h.snapshot.x[10], 10);
    assert.ok(h.rewind.exact);
  });
});
