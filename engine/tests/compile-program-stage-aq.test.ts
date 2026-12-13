// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { compileApplicationPipeline as planInSrc } from '../src/compiler.js';
import { dispatchLocalApiRequest, dispatchLocalMcpMessage, createLocalEngineSession, type LocalEngineSession } from '../src/localServer.js';
import { findToolchain } from '../src/softspaceRun.js';
import { nativeLawAvailable } from '../src/softspaceRunNative.js';
import { aq, recorded } from './aq.js';

// A C program as a stage of the aq compile pipeline. The program results come from the
// aquarius binary (`aq compile --execute --json`) and are compared with recorded aq results;
// REST (POST /v1/compile) and MCP (aquarius_compile) must give the binary's result. The
// comparison with JavaScript arithmetic is a cross-check outside this suite:
// scripts/crosscheck/compile-program-stage.crosscheck.ts.

const haveClang = !!findToolchain().clang;
const SUMSQ = `#include "softspace.h"
static unsigned sq(unsigned x) { return x * x; }
unsigned stage(unsigned w, unsigned i) {
  if (i < 2) { softspace_puts("w="); softspace_put_u32(w); }
  unsigned s = 0;
  for (unsigned k = 0; k <= w; k++) s += sq(k);
  return s ^ i;
}
`;
const programOp = { kind: 'softspace-c-program', entry: 'stage', source: SUMSQ };

const work = mkdtempSync(join(tmpdir(), 'aq-compile-'));
let opsFiles = 0;
/** `aq compile --ops <file> --count <n> --execute --json`: status, parsed response or error text */
function aqCompile(ops: readonly object[], count: number, env?: Record<string, string>) {
  const file = join(work, `ops${opsFiles++}.json`);
  writeFileSync(file, JSON.stringify(ops));
  const r = aq(['compile', '--ops', file, '--count', String(count), '--execute', '--json'], { env });
  const text = r.stdout.toString('utf8');
  return { status: r.status, body: r.status === 0 ? JSON.parse(text) : undefined, err: r.stderr + text };
}

describe('aq compile: a C program as a pipeline stage', () => {
  let session: LocalEngineSession;
  before(async () => {
    session = await createLocalEngineSession({ prewarmWorkers: 0 });
  });
  after(async () => {
    await session.dispose();
    rmSync(work, { recursive: true, force: true });
  });

  it('plans a program stage beside the existing kinds; the existing kinds plan as before', async () => {
    const existing = [
      { kind: 'fibonacci-recurrence-mod256', ticks: 128 },
      { kind: 'crt-modular-transition', steps: '500000000000000' },
      { kind: 'gray-stride-conjugacy', oddStride: 1_000_001 },
      { kind: 'a17-phase-exchange-12ch' },
      { kind: 'observe-5d-geometry' },
      { kind: 'host-scalar-map', name: 'post' },
      { kind: 'unsupported-noncommuting-op', name: 'x' },
    ] as const;
    const plan = planInSrc(existing as never, 10);
    assert.ok(plan.stages.every((s) => !('program' in s)));
    assert.deepEqual(plan.stages.map((s) => s.target), ['aquarius-stacked-v2', 'host-native-fallback', 'host-native-fallback']);
    const res: any = await session.compilePipeline({ count: 10, ops: existing });
    assert.deepEqual(JSON.parse(JSON.stringify(res.plan)), JSON.parse(JSON.stringify(plan)), 'the runtime and src planners agree');
    const mixed = planInSrc([existing[0], programOp, existing[5]] as never, 10);
    assert.deepEqual(mixed.stages.map((s) => s.target), ['aquarius-stacked-v2', 'softspace-rv32-word-law', 'host-native-fallback']);
    assert.deepEqual(mixed.stages[1].program, { entry: 'stage', files: ['program.c'], maxSteps: 1_000_000 });
  });

  it('refuses a malformed program op when planning', () => {
    const bad = (op: object, count = 4) => assert.throws(() => planInSrc([op] as never, count), /softspace-c-program/);
    bad({ ...programOp, entry: 'main' });
    bad({ ...programOp, entry: 'x y' });
    bad({ kind: 'softspace-c-program', entry: 'f' });
    bad({ ...programOp, files: [] });
    bad({ ...programOp, maxSteps: 0 });
    bad(programOp, 4097);
  });

  it('aq compile gives the recorded result, output and ledger; REST and MCP give the binary\'s result', { skip: !haveClang && 'no riscv32 clang' }, async () => {
    const bin = aqCompile([programOp], 5);
    assert.equal(bin.status, 0, bin.err);
    const ex = bin.body.execution;
    assert.equal(ex.resolvedBackend, 'softspace-rv32-word-law');
    const sx = ex.softspaceExecutions[0];
    assert.equal(sx.ledger.rewindExact, true);
    assert.equal(sx.ledger.elements, 5);
    if (nativeLawAvailable()) {
      // the native law: one substrate process; each element's result under its own verified frame, the seal in its own column
      assert.equal(sx.ledger.egress.verified, true);
      assert.equal(sx.ledger.egress.frames, 5);
      assert.ok(sx.ledger.egress.instructions > 0);
    }
    recorded('compile-sumsq', { programOut: ex.programOut, outputs: sx.outputs });
    // the word law gives the same result, output and program instructions, with its own columns
    const word = aqCompile([programOp], 5, { AQ_LAW: 'word' });
    assert.equal(word.status, 0, word.err);
    const wx = word.body.execution.softspaceExecutions[0];
    assert.match(wx.ledger.memory, /ParticleMemory/);
    assert.ok(wx.ledger.lifts > 0 && wx.ledger.nominalLifts > 0 && wx.ledger.peakHistoryBits > 0, 'the ledger keeps its columns');
    assert.deepEqual(word.body.execution.programOut, ex.programOut);
    assert.deepEqual(wx.outputs, sx.outputs);
    assert.equal(wx.ledger.instructions, sx.ledger.instructions);
    const req = { count: 5, ops: [programOp], execute: true, backend: 'cpu-reference' };
    const viaRest: any = await dispatchLocalApiRequest(session, { method: 'POST', path: '/v1/compile', body: req });
    assert.equal(viaRest.status, 200);
    const mcp: any = await dispatchLocalMcpMessage(session, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'aquarius_compile', arguments: req } });
    for (const r of [viaRest.body, JSON.parse(mcp.result.content[0].text)]) {
      assert.deepEqual(r.execution.programOut, ex.programOut);
      assert.deepEqual(r.execution.softspaceExecutions[0].outputs, sx.outputs);
    }
  });

  it('a program stage between an aquarius stage and a host stage takes the recurrence output and feeds the host stage', { skip: !haveClang && 'no riscv32 clang' }, () => {
    const ops = [{ kind: 'fibonacci-recurrence-mod256', ticks: 40 }, { kind: 'softspace-c-program', entry: 'twice', source: 'unsigned twice(unsigned w, unsigned i) { return 2 * w + i; }\n' }, { kind: 'host-scalar-map', name: 'post' }];
    const r = aqCompile(ops, 6);
    assert.equal(r.status, 0, r.err);
    const ex = r.body.execution;
    assert.equal(ex.softspaceExecutions[0].stageIndex, 1);
    assert.ok(ex.hostAuxOut);
    recorded('compile-fib-twice', { fibOut: ex.fibOut, programOut: ex.programOut });
  });

  it('two files and a header', { skip: !haveClang && 'no riscv32 clang' }, () => {
    const files = [
      { name: 'lib.h', source: 'unsigned mix(unsigned a, unsigned b);\n' },
      { name: 'lib.c', source: '#include "lib.h"\nstatic const unsigned K[4] = {3, 5, 7, 11};\nunsigned mix(unsigned a, unsigned b) { return a * K[b & 3]; }\n' },
      { name: 'main_stage.c', source: '#include "lib.h"\nunsigned run(unsigned w, unsigned i) { switch (i) { case 0: return mix(w, 0); case 1: return mix(w, 1); case 2: return mix(w, 2); case 3: return mix(w, 3); default: return 0; } }\n' },
    ];
    const r = aqCompile([{ kind: 'softspace-c-program', entry: 'run', files }], 5);
    assert.equal(r.status, 0, r.err);
    recorded('compile-two-files', r.body.execution.programOut);
  });

  it('negative_control: host includes, faults and step limits are refused by aq', { skip: !haveClang && 'no riscv32 clang' }, () => {
    const refuse = (op: object) => {
      const r = aqCompile([op], 2);
      assert.notEqual(r.status, 0, JSON.stringify(op).slice(0, 200));
      return r.err;
    };
    const inc = refuse({ kind: 'softspace-c-program', entry: 'f', source: '#include "/etc/hosts"\nunsigned f(unsigned w){return w;}\n' });
    assert.match(inc, /refused: \/etc\/hosts|could not be preprocessed/);
    assert.doesNotMatch(inc, /localhost|broadcasthost/, 'no line of /etc/hosts comes back');
    assert.match(refuse({ kind: 'softspace-c-program', entry: 'f', source: 'unsigned f(unsigned w){ volatile unsigned x = w; while (x) x++; return 0; }\n', maxSteps: 5000 }), /step limit/);
    assert.match(refuse({ kind: 'softspace-c-program', entry: 'f', source: 'unsigned f(unsigned w){ unsigned (*volatile g)(unsigned) = 0; return g(w); }\n' }), /no memory to fetch from at 0x0/);
    assert.match(refuse({ kind: 'softspace-c-program', entry: 'f', source: 'unsigned g(unsigned);\nunsigned f(unsigned w){ return g(w); }\n' }), /undefined symbol g/);
  });

  it('negative_control: a program stage cannot read host files, however the include or the assembly is spelled', { skip: !haveClang && 'no riscv32 clang' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'aq-host-'));
    try {
      const MARK = 'HOSTBYTES_5f3a91c7';
      const header = join(dir, 'hostcode.h');
      const secret = join(dir, 'secret.txt');
      writeFileSync(header, `unsigned hostfn(void) { return 7; } /* ${MARK} */\n`);
      writeFileSync(secret, `${MARK}\n`);
      const use = '\nunsigned f(unsigned w) { return w + hostfn(); }\n';
      const forms: [string, string][] = [
        ['#include', `#include "${header}"${use}`],
        ['digraph', `%:include "${header}"${use}`],
        ['comment', `#/**/include "${header}"${use}`],
        ['line splice', `#inc\\\nlude "${header}"${use}`],
        ['macro', `#define H "${header}"\n#include H${use}`],
        ['#embed', `static const char d[] = {\n#embed "${secret}"\n};\nunsigned f(unsigned w) { return w + d[0]; }\n`],
        ['.incbin', `__asm__(".section .rodata\\n.incbin \\"${secret}\\"");\nunsigned f(unsigned w) { return w; }\n`],
        ['.include', `unsigned f(unsigned w) { __asm__ volatile(".include \\"${header}\\""); return w; }\n`],
        ['asm in a function', `unsigned f(unsigned w) { __asm__ volatile("nop"); return w; }\n`],
      ];
      for (const [what, source] of forms) {
        const r = aqCompile([{ kind: 'softspace-c-program', entry: 'f', source }], 2);
        assert.notEqual(r.status, 0, `${what}: ${r.err.slice(0, 300)}`);
        assert.match(r.err, /refused: |assembly is not accepted|inline assembly is disabled|could not be preprocessed/, what);
        assert.ok(!r.err.includes(MARK), `${what}: the response holds bytes of the host file`);
        assert.ok(!r.err.includes('return 7'), `${what}: the response quotes the host file`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a program may still include softspace.h and freestanding compiler headers', { skip: !haveClang && 'no riscv32 clang' }, () => {
    const source = '#include <stdint.h>\n#include <stddef.h>\n#include "softspace.h"\nuint32_t f(uint32_t w, uint32_t i) { size_t n = sizeof(uint64_t); return w * (uint32_t)n + i; }\n';
    const r = aqCompile([{ kind: 'softspace-c-program', entry: 'f', source }], 3);
    assert.equal(r.status, 0, r.err);
    recorded('compile-freestanding', r.body.execution.programOut);
  });

  it('fails closed with a clear reason when no riscv32 clang is available (AQ_CLANG=none)', () => {
    const r = aqCompile([programOp], 2, { AQ_CLANG: 'none' });
    assert.notEqual(r.status, 0);
    assert.match(r.err, /no clang that targets riscv32/);
    assert.doesNotMatch(r.err, /programOut/);
  });
});
