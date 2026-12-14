// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileToRv32Objects, findToolchain, runRv32Objects } from '../src/softspaceRun.js';

// IEEE 754 binary32/binary64 in integer code (runtime/softspace/libc/softspace_float.c),
// compared bit for bit with JavaScript's own IEEE arithmetic. One generated C harness runs a
// wide sweep on the host (the same C file, compiled natively) and a sample under the RV32
// word law, which must give the same bits and rewind exactly.

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FLOAT_C = join(ENGINE, 'runtime/softspace/libc/softspace_float.c');
const clang = findToolchain().clang;
const HOST_CC = ['/usr/bin/cc', clang].find((c) => !!c && existsSync(c));
const work = mkdtempSync(join(tmpdir(), 'aq-float-'));
after(() => rmSync(work, { recursive: true, force: true }));

// ── bit helpers ─────────────────────────────────────────────────────────────
const buf = new DataView(new ArrayBuffer(8));
const d2b = (x: number) => (buf.setFloat64(0, x), buf.getBigUint64(0));
const b2d = (u: bigint) => (buf.setBigUint64(0, BigInt.asUintN(64, u)), buf.getFloat64(0));
const f2b = (x: number) => (buf.setFloat32(0, x), BigInt(buf.getUint32(0)));
const b2f = (u: bigint) => (buf.setUint32(0, Number(BigInt.asUintN(32, u))), buf.getFloat32(0));
const dNext = (x: number, dir: 1 | -1) => b2d(d2b(x) + BigInt(dir));
const fNext = (x: number, dir: 1 | -1) => b2f(f2b(x) + BigInt(dir));

const D_EDGE = [
  0, -0, 5e-324, -5e-324, b2d(0x000fffffffffffffn), 2.2250738585072014e-308, -2.2250738585072014e-308, 1.7976931348623157e308, -1.7976931348623157e308,
  Infinity, -Infinity, NaN, 1, -1, 2, 0.5, 1.5, 3, 1 / 3, -7.25, 2 ** 52, 2 ** 53, 2 ** -53, 3 * 2 ** -54, 1 + 2 ** -52, dNext(1, -1), dNext(2 ** 53, 1),
  2 ** 1023, 3 * 2 ** -1074, 1.5 * 2 ** -1022, 1e308, 1e-308, 123456.789, -0.1,
];
const F_EDGE = [
  0, -0, b2f(1n), -b2f(1n), b2f(0x7fffffn), b2f(0x00800000n), -b2f(0x00800000n), b2f(0x7f7fffffn), -b2f(0x7f7fffffn), Infinity, -Infinity, NaN,
  1, -1, 2, 0.5, 1.5, 3, Math.fround(1 / 3), -7.25, 2 ** 23, 2 ** 24, 2 ** -24, Math.fround(3 * 2 ** -25), Math.fround(1 + 2 ** -23), fNext(1, -1),
  fNext(2 ** 24, 1), 2 ** 127, b2f(3n), Math.fround(1.5 * 2 ** -126), Math.fround(1e38), Math.fround(-0.1), Math.fround(16777217),
];
const I32_EDGE = [0, 1, -1, 2147483647, -2147483648, 16777216, 16777217, 33554435, -33554435, 123456789, 2 ** 31 - 64, 0x7fffffbf];
const I64_EDGE = [0n, 1n, -1n, (1n << 63n) - 1n, -(1n << 63n), 1n << 53n, (1n << 53n) + 1n, (1n << 54n) + 3n, -((1n << 54n) + 2n), (1n << 64n) - 1n, 0x8000000000000400n, 0x8000000000000c00n];

// ── operations: code, operands as bits, and the expected result ─────────────
type Op = { code: number; a: bigint; b: bigint; expect: { kind: 'bits'; v: bigint } | { kind: 'nan' } | { kind: 'int'; v: bigint } };
const dRes = (x: number): Op['expect'] => (Number.isNaN(x) ? { kind: 'nan' } : { kind: 'bits', v: d2b(x) });
const fRes = (x: number): Op['expect'] => (Number.isNaN(x) ? { kind: 'nan' } : { kind: 'bits', v: f2b(x) });
const fmaxJs = (a: number, b: number, round = (x: number) => x) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : a === 0 && b === 0 ? (Object.is(a, -0) && Object.is(b, -0) ? -0 : 0) : round(Math.max(a, b)));
const rintfJs = (f: number) => {
  if (!Number.isFinite(f)) return f;
  const t = Math.floor(f);
  const d = f - t;
  let r = d > 0.5 ? t + 1 : d < 0.5 ? t : t % 2 === 0 ? t : t + 1;
  if (r === 0) r = Object.is(f, -0) || f < 0 ? -0 : 0;
  return r;
};
const llroundJs = (x: number) => {
  const t = Math.trunc(x);
  const frac = x - t;
  return BigInt(Math.abs(frac) >= 0.5 ? t + Math.sign(x) : t);
};
/** a 64-bit integer rounded once to binary32 (Number() then fround would round twice) */
const bigToF32 = (v: bigint): number => {
  const neg = v < 0n; let m = neg ? -v : v;
  if (m === 0n) return neg ? -0 : 0;
  const len = m.toString(2).length;
  if (len > 24) {
    const drop = BigInt(len - 24), rem = m & ((1n << drop) - 1n), half = 1n << (drop - 1n);
    m >>= drop;
    if (rem > half || (rem === half && (m & 1n))) m += 1n;
    m <<= drop;
  }
  return (neg ? -1 : 1) * Number(m);
};
const sat = (x: number, lo: bigint, hi: bigint, nan: bigint) => (Number.isNaN(x) ? nan : x >= Number(hi) + 1 ? hi : x <= Number(lo) - 1 ? lo : BigInt(Math.trunc(x)) < lo ? lo : BigInt(Math.trunc(x)) > hi ? hi : BigInt(Math.trunc(x)));
const fixsfsiJs = (f: number) => (Number.isNaN(f) ? 2147483647n : f >= 2147483648 ? 2147483647n : f < -2147483648 ? -2147483648n : BigInt(Math.trunc(f)));

function dBinOps(a: number, b: number): Op[] {
  const A = d2b(a), B = d2b(b);
  return [
    { code: 0, a: A, b: B, expect: dRes(a + b) }, { code: 1, a: A, b: B, expect: dRes(a - b) },
    { code: 2, a: A, b: B, expect: dRes(a * b) }, { code: 3, a: A, b: B, expect: dRes(a / b) },
    { code: 4, a: A, b: B, expect: { kind: 'int', v: BigInt(a < b) } }, { code: 5, a: A, b: B, expect: { kind: 'int', v: BigInt(a > b) } },
    { code: 6, a: A, b: B, expect: { kind: 'int', v: BigInt(a >= b) } }, { code: 7, a: A, b: B, expect: { kind: 'int', v: BigInt(a <= b) } },
    { code: 8, a: A, b: B, expect: { kind: 'int', v: BigInt(a === b) } }, { code: 9, a: A, b: B, expect: { kind: 'int', v: BigInt(Number.isNaN(a) || Number.isNaN(b)) } },
    { code: 30, a: A, b: B, expect: dRes(fmaxJs(a, b)) },
  ];
}
function fBinOps(a: number, b: number): Op[] {
  const A = f2b(a), B = f2b(b), r = Math.fround;
  return [
    { code: 10, a: A, b: B, expect: fRes(r(a + b)) }, { code: 11, a: A, b: B, expect: fRes(r(a - b)) },
    { code: 12, a: A, b: B, expect: fRes(r(a * b)) }, { code: 13, a: A, b: B, expect: fRes(r(a / b)) },
    { code: 14, a: A, b: B, expect: { kind: 'int', v: BigInt(a < b) } }, { code: 15, a: A, b: B, expect: { kind: 'int', v: BigInt(a > b) } },
    { code: 16, a: A, b: B, expect: { kind: 'int', v: BigInt(a >= b) } }, { code: 17, a: A, b: B, expect: { kind: 'int', v: BigInt(a <= b) } },
    { code: 18, a: A, b: B, expect: { kind: 'int', v: BigInt(a === b) } }, { code: 31, a: A, b: B, expect: fRes(fmaxJs(a, b, r)) },
  ];
}
function dUnOps(x: number): Op[] {
  const X = d2b(x);
  const ops: Op[] = [
    { code: 32, a: X, b: 0n, expect: dRes(Math.abs(x)) },
    { code: 33, a: X, b: 0n, expect: { kind: 'int', v: BigInt.asUintN(32, sat(x, -(2n ** 31n), 2n ** 31n - 1n, 2n ** 31n - 1n)) } },
    { code: 34, a: X, b: 0n, expect: { kind: 'int', v: sat(x, 0n, 2n ** 32n - 1n, 2n ** 32n - 1n) } },
    { code: 35, a: X, b: 0n, expect: { kind: 'int', v: BigInt.asUintN(64, sat(x, -(2n ** 63n), 2n ** 63n - 1n, 2n ** 63n - 1n)) } },
    { code: 36, a: X, b: 0n, expect: { kind: 'int', v: sat(x, 0n, 2n ** 64n - 1n, 2n ** 64n - 1n) } },
    { code: 37, a: X, b: 0n, expect: fRes(Math.fround(x)) },
    { code: 38, a: X, b: 0n, expect: dRes(-x) },
  ];
  if (Number.isFinite(x) && Math.abs(x) < 2 ** 62) ops.push({ code: 28, a: X, b: 0n, expect: { kind: 'int', v: BigInt.asUintN(64, llroundJs(x)) } });
  return ops;
}
function fUnOps(f: number): Op[] {
  const F = f2b(f);
  return [
    { code: 26, a: F, b: 0n, expect: { kind: 'int', v: BigInt.asUintN(32, fixsfsiJs(f)) } },
    { code: 27, a: F, b: 0n, expect: dRes(f) },
    { code: 29, a: F, b: 0n, expect: fRes(rintfJs(f)) },
    { code: 39, a: F, b: 0n, expect: { kind: 'int', v: sat(f, 0n, 2n ** 32n - 1n, 2n ** 32n - 1n) } },
    { code: 40, a: F, b: 0n, expect: { kind: 'int', v: BigInt.asUintN(64, sat(f, -(2n ** 63n), 2n ** 63n - 1n, 2n ** 63n - 1n)) } },
  ];
}
function intOps(i: number): Op[] {
  const u = BigInt.asUintN(32, BigInt(i)), un = Number(u);
  return [
    { code: 20, a: u, b: 0n, expect: dRes(i) }, { code: 21, a: u, b: 0n, expect: dRes(un) },
    { code: 24, a: u, b: 0n, expect: fRes(Math.fround(i)) }, { code: 25, a: u, b: 0n, expect: fRes(Math.fround(un)) },
  ];
}
function longOps(v: bigint): Op[] {
  const u = BigInt.asUintN(64, v), s = BigInt.asIntN(64, v);
  return [
    { code: 22, a: u, b: 0n, expect: dRes(Number(s)) }, { code: 23, a: u, b: 0n, expect: dRes(Number(u)) },
    { code: 41, a: u, b: 0n, expect: fRes(bigToF32(s)) }, { code: 42, a: u, b: 0n, expect: fRes(bigToF32(u)) },
  ];
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s);
}
/** Edge classes crossed with each other, plus random operands of every class. */
function makeOps(randomCount: number, seed: number): Op[] {
  const r = rng(seed);
  const rd = (): number => {
    const k = r() % 4;
    if (k === 0) return b2d((BigInt(r()) << 32n) | BigInt(r())); // any bit pattern
    if (k === 1) return (r() / 2 ** 32 - 0.5) * 2 ** ((r() % 80) - 40); // ordinary magnitudes
    if (k === 2) return b2d(BigInt(r() % 0x100000) << 32n | BigInt(r())) * (r() & 1 ? -1 : 1); // subnormals
    return D_EDGE[r() % D_EDGE.length];
  };
  const rf = (): number => Math.fround(r() % 3 === 0 ? b2f(BigInt(r())) : rd());
  const ops: Op[] = [];
  for (const a of D_EDGE) for (const b of D_EDGE) ops.push(...dBinOps(a, b));
  for (const a of F_EDGE) for (const b of F_EDGE) ops.push(...fBinOps(a, b));
  for (const x of D_EDGE) ops.push(...dUnOps(x));
  for (const f of F_EDGE) ops.push(...fUnOps(f));
  for (const i of I32_EDGE) ops.push(...intOps(i));
  for (const v of I64_EDGE) ops.push(...longOps(v));
  for (let k = 0; k < randomCount; k++) {
    const a = rd();
    const b = r() % 4 === 0 ? a * (1 + (r() / 2 ** 32 - 0.5) * 2 ** -(r() % 60)) : rd(); // near-cancellation sometimes
    ops.push(...dBinOps(a, b), ...dUnOps(a));
    const fa = rf(), fb = r() % 4 === 0 ? Math.fround(fa * (1 + (r() / 2 ** 32 - 0.5) * 2 ** -(r() % 30))) : rf();
    ops.push(...fBinOps(fa, fb), ...fUnOps(fa));
    ops.push(...intOps(r() | 0), ...longOps((BigInt(r()) << 32n) | BigInt(r())));
  }
  return ops;
}

/** One C harness: the operations as tables, each result printed as 16 hex digits. */
function harness(ops: readonly Op[], host: boolean): string {
  const hex = (v: bigint) => `0x${v.toString(16)}ull`;
  return `#include <stdint.h>
#include <stdio.h>
${host ? '' : ''}double __adddf3(double, double); double __subdf3(double, double); double __muldf3(double, double); double __divdf3(double, double);
int __ltdf2(double, double); int __gtdf2(double, double); int __gedf2(double, double); int __ledf2(double, double); int __eqdf2(double, double); int __unorddf2(double, double);
float __addsf3(float, float); float __subsf3(float, float); float __mulsf3(float, float); float __divsf3(float, float);
int __ltsf2(float, float); int __gtsf2(float, float); int __gesf2(float, float); int __lesf2(float, float); int __eqsf2(float, float);
double __floatsidf(int32_t); double __floatunsidf(uint32_t); double __floatdidf(int64_t); double __floatundidf(uint64_t);
float __floatsisf(int32_t); float __floatunsisf(uint32_t); int32_t __fixsfsi(float); double __extendsfdf2(float);
int32_t __fixdfsi(double); uint32_t __fixunsdfsi(double); int64_t __fixdfdi(double); uint64_t __fixunsdfdi(double);
float __truncdfsf2(double); double __negdf2(double); uint32_t __fixunssfsi(float); int64_t __fixsfdi(float); float __floatdisf(int64_t); float __floatundisf(uint64_t);
long long llround(double); float rintf(float); double fmax(double, double); float fmaxf(float, float); double fabs(double);
static const uint64_t A[] = {${ops.map((o) => hex(o.a)).join(',')}};
static const uint64_t B[] = {${ops.map((o) => hex(o.b)).join(',')}};
static const unsigned char OP[] = {${ops.map((o) => o.code).join(',')}};
static double D(uint64_t u) { union { uint64_t u; double d; } v = {.u = u}; return v.d; }
static float F(uint64_t u) { union { uint32_t u; float f; } v = {.u = (uint32_t)u}; return v.f; }
static uint64_t DB(double d) { union { uint64_t u; double d; } v = {.d = d}; return v.u; }
static uint64_t FB(float f) { union { uint32_t u; float f; } v = {.f = f}; return v.u; }
int main(void) {
  for (unsigned i = 0; i < sizeof OP; i++) {
    uint64_t a = A[i], b = B[i], r = 0;
    switch (OP[i]) {
      case 0: r = DB(__adddf3(D(a), D(b))); break; case 1: r = DB(__subdf3(D(a), D(b))); break;
      case 2: r = DB(__muldf3(D(a), D(b))); break; case 3: r = DB(__divdf3(D(a), D(b))); break;
      case 4: r = __ltdf2(D(a), D(b)) < 0; break; case 5: r = __gtdf2(D(a), D(b)) > 0; break;
      case 6: r = __gedf2(D(a), D(b)) >= 0; break; case 7: r = __ledf2(D(a), D(b)) <= 0; break;
      case 8: r = __eqdf2(D(a), D(b)) == 0; break; case 9: r = __unorddf2(D(a), D(b)) != 0; break;
      case 10: r = FB(__addsf3(F(a), F(b))); break; case 11: r = FB(__subsf3(F(a), F(b))); break;
      case 12: r = FB(__mulsf3(F(a), F(b))); break; case 13: r = FB(__divsf3(F(a), F(b))); break;
      case 14: r = __ltsf2(F(a), F(b)) < 0; break; case 15: r = __gtsf2(F(a), F(b)) > 0; break;
      case 16: r = __gesf2(F(a), F(b)) >= 0; break; case 17: r = __lesf2(F(a), F(b)) <= 0; break;
      case 18: r = __eqsf2(F(a), F(b)) == 0; break;
      case 20: r = DB(__floatsidf((int32_t)a)); break; case 21: r = DB(__floatunsidf((uint32_t)a)); break;
      case 22: r = DB(__floatdidf((int64_t)a)); break; case 23: r = DB(__floatundidf(a)); break;
      case 24: r = FB(__floatsisf((int32_t)a)); break; case 25: r = FB(__floatunsisf((uint32_t)a)); break;
      case 26: r = (uint32_t)__fixsfsi(F(a)); break; case 27: r = DB(__extendsfdf2(F(a))); break;
      case 28: r = (uint64_t)llround(D(a)); break; case 29: r = FB(rintf(F(a))); break;
      case 30: r = DB(fmax(D(a), D(b))); break; case 31: r = FB(fmaxf(F(a), F(b))); break;
      case 32: r = DB(fabs(D(a))); break;
      case 33: r = (uint32_t)__fixdfsi(D(a)); break; case 34: r = __fixunsdfsi(D(a)); break;
      case 35: r = (uint64_t)__fixdfdi(D(a)); break; case 36: r = __fixunsdfdi(D(a)); break;
      case 37: r = FB(__truncdfsf2(D(a))); break; case 38: r = DB(__negdf2(D(a))); break;
      case 39: r = __fixunssfsi(F(a)); break; case 40: r = (uint64_t)__fixsfdi(F(a)); break;
      case 41: r = FB(__floatdisf((int64_t)a)); break; case 42: r = FB(__floatundisf(a)); break;
    }
    printf("%08x%08x\\n", (unsigned)(r >> 32), (unsigned)r);
  }
  return 0;
}
`;
}

const FLOAT_CODES = new Set([10, 11, 12, 13, 24, 25, 29, 31, 37, 41, 42]);
function check(ops: readonly Op[], out: string, where: string): void {
  const lines = out.trim().split('\n');
  assert.equal(lines.length, ops.length, `${where}: one result per operation`);
  const bad: string[] = [];
  ops.forEach((o, i) => {
    const got = BigInt(`0x${lines[i]}`);
    const isFloat = FLOAT_CODES.has(o.code);
    const ok =
      o.expect.kind === 'nan' ? (isFloat ? Number.isNaN(b2f(got)) : Number.isNaN(b2d(got)))
        : o.expect.kind === 'bits' ? got === o.expect.v
          : got === o.expect.v;
    if (!ok && bad.length < 12) bad.push(`op ${o.code} a=0x${o.a.toString(16)} b=0x${o.b.toString(16)}: got 0x${got.toString(16)}, want ${o.expect.kind === 'nan' ? 'NaN' : `0x${o.expect.v.toString(16)}`}`);
  });
  assert.deepEqual(bad, [], `${where}: results differ from JavaScript's IEEE arithmetic`);
}

describe('softspace float: IEEE 754 in integer code', () => {
  it('a wide sweep (the same C, compiled for the host) equals JavaScript bit for bit', { skip: !HOST_CC && 'no C compiler' }, () => {
    const ops = makeOps(40_000, 12345);
    const src = join(work, 'sweep.c');
    writeFileSync(src, harness(ops, true));
    const exe = join(work, 'sweep');
    execFileSync(HOST_CC!, ['-O1', '-w', '-fno-builtin', src, FLOAT_C, '-o', exe]);
    check(ops, execFileSync(exe, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }), 'host sweep');
    assert.ok(ops.length > 500_000);
  });

  // Under the law each image must fit the RAM window, so the operations run in batches of
  // BATCH. By default: every operation once, then random edge-class operations, three batches.
  // AQ_SLOW_TESTS=1: every pair of edge classes and random operands, all batches.
  const BATCH = 240;
  const slow = !!process.env.AQ_SLOW_TESTS;
  it(`under the RV32 word law on ParticleMemory, ${slow ? 'every edge pair and random operands' : 'a sample'} equals JavaScript bit for bit and each run rewinds exactly`, { skip: !clang && 'no riscv32 clang' }, async () => {
    const all = makeOps(slow ? 600 : 0, 1);
    const r = rng(777);
    const ops = [...new Map(all.map((o) => [`${o.code}`, o])).values()]; // one of each operation first
    if (slow) ops.push(...all);
    else while (ops.length < 3 * BATCH) ops.push(all[r() % all.length]);
    let total = 0;
    for (let at = 0; at < ops.length; at += BATCH) {
      const batch = ops.slice(at, at + BATCH);
      const src = join(work, `law${at}.c`);
      writeFileSync(src, harness(batch, false));
      const run = await runRv32Objects(compileToRv32Objects([src]), { entry: 'main', memory: 'particle', law: 'word' });
      assert.equal(run.end.kind, 'return', JSON.stringify(run.end, (_, v) => (typeof v === 'bigint' ? String(v) : v)));
      check(batch, new TextDecoder().decode(run.output), `word law, batch at ${at}`);
      assert.ok(run.ledger.rewind.exact, `rewind, batch at ${at}`);
      assert.equal(run.ledger.memory, 'ParticleMemory (runtime/src/memory.ts)');
      total += batch.length;
    }
    assert.equal(total, ops.length);
  });
});
