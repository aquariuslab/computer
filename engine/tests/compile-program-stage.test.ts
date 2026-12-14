// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { compileApplicationPipeline as planInSrc } from '../src/compiler.js';
import { dispatchLocalApiRequest, dispatchLocalMcpMessage, createLocalEngineSession, type LocalEngineSession } from '../src/localServer.js';
import { findToolchain } from '../src/softspaceRun.js';

// A C program as a stage of the aq compile pipeline: the same result through the session
// (aq compile), REST (POST /v1/compile) and MCP (aquarius_compile).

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
const sumsq = (w: number, i: number) => {
  let s = 0;
  for (let k = 0; k <= w; k++) s = (s + k * k) >>> 0;
  return (s ^ i) >>> 0;
};
const programOp = { kind: 'softspace-c-program', entry: 'stage', source: SUMSQ };

describe('aq compile: a C program as a pipeline stage', () => {
  let session: LocalEngineSession;
  before(async () => {
    session = await createLocalEngineSession({ prewarmWorkers: 0 });
  });
  after(async () => {
    await session.dispose();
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

  it('the same result, output and ledger through aq compile, REST and MCP', { skip: !haveClang && 'no riscv32 clang' }, async () => {
    // The pipeline request has no law option. This comparison checks the word law's lift counts.
    const saved = process.env.AQ_LAW;
    process.env.AQ_LAW = 'word';
    try {
      const req = { count: 5, ops: [programOp], execute: true, backend: 'cpu-reference' };
      const viaSession: any = await session.compilePipeline(req);
      const viaRest: any = await dispatchLocalApiRequest(session, { method: 'POST', path: '/v1/compile', body: req });
      assert.equal(viaRest.status, 200);
      const mcp: any = await dispatchLocalMcpMessage(session, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'aquarius_compile', arguments: req } });
      const viaMcp = JSON.parse(mcp.result.content[0].text);
      for (const r of [viaSession, viaRest.body, viaMcp]) {
        const ex = r.execution;
        assert.deepEqual(ex.programOut, [1, 2, 3, 4, 5].map((w, i) => sumsq(w, i)));
        assert.equal(ex.resolvedBackend, 'softspace-rv32-word-law');
        const sx = ex.softspaceExecutions[0];
        assert.deepEqual(sx.outputs, ['w=1', 'w=2', '', '', '']);
        assert.equal(sx.ledger.rewindExact, true);
        assert.match(sx.ledger.memory, /ParticleMemory/);
        assert.ok(sx.ledger.lifts > 0 && sx.ledger.nominalLifts > 0 && sx.ledger.peakHistoryBits > 0, 'the ledger keeps its columns');
        assert.equal(sx.ledger.elements, 5);
      }
    } finally {
      if (saved === undefined) delete process.env.AQ_LAW;
      else process.env.AQ_LAW = saved;
    }
  });

  it('a program stage between an aquarius stage and a host stage takes the recurrence output and feeds the host stage', { skip: !haveClang && 'no riscv32 clang' }, async () => {
    const ops = [{ kind: 'fibonacci-recurrence-mod256', ticks: 40 }, { kind: 'softspace-c-program', entry: 'twice', source: 'unsigned twice(unsigned w, unsigned i) { return 2 * w + i; }\n' }, { kind: 'host-scalar-map', name: 'post' }];
    const r: any = await session.compilePipeline({ count: 6, ops, execute: true, backend: 'cpu-reference' });
    const ex = r.execution;
    assert.deepEqual(ex.programOut, ex.fibOut.map((f: number, i: number) => 2 * f + i));
    assert.equal(ex.softspaceExecutions[0].stageIndex, 1);
    assert.ok(ex.hostAuxOut);
  });

  it('two files and a header', { skip: !haveClang && 'no riscv32 clang' }, async () => {
    const files = [
      { name: 'lib.h', source: 'unsigned mix(unsigned a, unsigned b);\n' },
      { name: 'lib.c', source: '#include "lib.h"\nstatic const unsigned K[4] = {3, 5, 7, 11};\nunsigned mix(unsigned a, unsigned b) { return a * K[b & 3]; }\n' },
      { name: 'main_stage.c', source: '#include "lib.h"\nunsigned run(unsigned w, unsigned i) { switch (i) { case 0: return mix(w, 0); case 1: return mix(w, 1); case 2: return mix(w, 2); case 3: return mix(w, 3); default: return 0; } }\n' },
    ];
    const r: any = await session.compilePipeline({ count: 5, ops: [{ kind: 'softspace-c-program', entry: 'run', files }], execute: true });
    assert.deepEqual(r.execution.programOut, [1 * 3, 2 * 5, 3 * 7, 4 * 11, 0]);
  });

  it('negative_control: host includes, faults and step limits come back as request errors', { skip: !haveClang && 'no riscv32 clang' }, async () => {
    const post = (op: object) => dispatchLocalApiRequest(session, { method: 'POST', path: '/v1/compile', body: { count: 2, ops: [op], execute: true } });
    const inc: any = await post({ kind: 'softspace-c-program', entry: 'f', source: '#include "/etc/hosts"\nunsigned f(unsigned w){return w;}\n' });
    assert.equal(inc.status, 400);
    assert.match(JSON.stringify(inc.body), /refused: \/etc\/hosts|could not be preprocessed/);
    assert.doesNotMatch(JSON.stringify(inc.body), /localhost|broadcasthost/, 'no line of /etc/hosts comes back');
    const loop: any = await post({ kind: 'softspace-c-program', entry: 'f', source: 'unsigned f(unsigned w){ volatile unsigned x = w; while (x) x++; return 0; }\n', maxSteps: 5000 });
    assert.equal(loop.status, 400);
    assert.match(JSON.stringify(loop.body), /step limit/);
    const nullCall: any = await post({ kind: 'softspace-c-program', entry: 'f', source: 'unsigned f(unsigned w){ unsigned (*volatile g)(unsigned) = 0; return g(w); }\n' });
    assert.equal(nullCall.status, 400);
    assert.match(JSON.stringify(nullCall.body), /no memory to fetch from at 0x0/);
    const undef: any = await post({ kind: 'softspace-c-program', entry: 'f', source: 'unsigned g(unsigned);\nunsigned f(unsigned w){ return g(w); }\n' });
    assert.equal(undef.status, 400);
    assert.match(JSON.stringify(undef.body), /undefined symbol g/);
  });

  it('negative_control: a program stage cannot read host files, however the include or the assembly is spelled', { skip: !haveClang && 'no riscv32 clang' }, async () => {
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
        const r: any = await dispatchLocalApiRequest(session, { method: 'POST', path: '/v1/compile', body: { count: 2, ops: [{ kind: 'softspace-c-program', entry: 'f', source }], execute: true } });
        const text = JSON.stringify(r.body);
        assert.equal(r.status, 400, `${what}: ${text.slice(0, 300)}`);
        assert.match(text, /refused: |assembly is not accepted|inline assembly is disabled|could not be preprocessed/, what);
        assert.ok(!text.includes(MARK), `${what}: the response holds bytes of the host file`);
        assert.ok(!text.includes('return 7'), `${what}: the response quotes the host file`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a program may still include softspace.h and freestanding compiler headers', { skip: !haveClang && 'no riscv32 clang' }, async () => {
    const source = '#include <stdint.h>\n#include <stddef.h>\n#include "softspace.h"\nuint32_t f(uint32_t w, uint32_t i) { size_t n = sizeof(uint64_t); return w * (uint32_t)n + i; }\n';
    const r: any = await session.compilePipeline({ count: 3, ops: [{ kind: 'softspace-c-program', entry: 'f', source }], execute: true });
    assert.deepEqual(r.execution.programOut, [8, 17, 26]);
  });

  it('fails closed with a clear reason when no riscv32 clang is available (AQ_CLANG=none)', async () => {
    const post = () => dispatchLocalApiRequest(session, { method: 'POST', path: '/v1/compile', body: { count: 2, ops: [programOp], execute: true } });
    const checkSuccess = async () => {
      const r = await post();
      assert.equal(r.status, 200);
      const { execution } = r.body as { execution: { programOut: number[] } };
      assert.deepEqual(execution.programOut, [sumsq(1, 0), sumsq(2, 1)]);
    };
    if (haveClang) await checkSuccess();
    const saved = process.env.AQ_CLANG;
    process.env.AQ_CLANG = 'none';
    try {
      const r = await post();
      assert.equal(r.status, 400);
      assert.match(JSON.stringify(r.body), /no clang that targets riscv32/);
      assert.doesNotMatch(JSON.stringify(r.body), /programOut/);
    } finally {
      if (saved === undefined) delete process.env.AQ_CLANG;
      else process.env.AQ_CLANG = saved;
    }
    if (haveClang) await checkSuccess();
  });
});
