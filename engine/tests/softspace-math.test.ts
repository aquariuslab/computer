// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileToRv32Objects, findToolchain, runRv32Objects } from '../src/softspaceRun.js';

// sqrt, sin, cos, log2 and log10 (runtime/softspace/libc/softspace_math.c).
// sqrt is correctly rounded, so it is compared bit for bit with Math.sqrt. sin, cos, log2 and
// log10 are compared with an exact reference computed here in BigInt fixed point (1300 bits),
// as an error in units in the last place (ulp). The evidence is runs under the word law on
// ParticleMemory; a host build of the same C runs a larger set as a cross-check.

const LIBC = resolve(dirname(fileURLToPath(import.meta.url)), '../../runtime/softspace/libc');
const clang = findToolchain().clang;
const HOST_CC = ['/usr/bin/cc', clang].find((c) => !!c && existsSync(c));
const work = mkdtempSync(join(tmpdir(), 'aq-math-'));
after(() => rmSync(work, { recursive: true, force: true }));
const slow = !!process.env.AQ_SLOW_TESTS;

/** design bound for sin, cos, log2, log10: 0.5 + 2^-8 ulp */
const BOUND = 0.5 + 2 ** -8;

const dv = new DataView(new ArrayBuffer(8));
const d2b = (x: number) => (dv.setFloat64(0, x), dv.getBigUint64(0));
const b2d = (u: bigint) => (dv.setBigUint64(0, BigInt.asUintN(64, u)), dv.getFloat64(0));

// ── exact reference (BigInt fixed point, value = n / 2^P) ──────────────────
const P = 1300n;
const ONE = 1n << P;
const atanInv = (k: bigint) => { let s = 0n, t = ONE / k, n = 1n, sg = 1n; const k2 = k * k; while (t) { s += (sg * t) / n; t /= k2; n += 2n; sg = -sg; } return s; };
const atanhFix = (num: bigint, den: bigint) => { // atanh(num/den), |num/den| < 1
  const s = (num << P) / den, s2 = (s * s) >> P;
  let sum = 0n, t = s, n = 1n;
  while (t) { sum += t / n; t = (t * s2) >> P; n += 2n; }
  return sum;
};
const PI = 16n * atanInv(5n) - 4n * atanInv(239n);
const HALF_PI = PI / 2n;
const LN2 = 2n * atanhFix(1n, 3n);
const LN10 = 3n * LN2 + 2n * atanhFix(1n, 9n);
/** x (finite) exactly, scaled by 2^P */
const fix = (x: number): bigint => {
  const u = d2b(x), e = Number((u >> 52n) & 0x7ffn);
  let m = u & 0xfffffffffffffn;
  if (e) m |= 1n << 52n;
  const E = BigInt((e || 1) - 1075) + P;
  const v = E >= 0n ? m << E : m >> -E;
  return u >> 63n ? -v : v;
};
const lnRef = (x: number): bigint => { // x > 0
  const u = d2b(x), e = Number((u >> 52n) & 0x7ffn);
  let m = u & 0xfffffffffffffn, E = (e || 1) - 1075;
  if (e) m |= 1n << 52n;
  // x = m * 2^E; ln x = E ln2 + ln m, ln m = (bitlen-1) ln2 + ln(m / 2^(bitlen-1))
  const L = m.toString(2).length - 1;
  const one = 1n << BigInt(L);
  return BigInt(E + L) * LN2 + 2n * atanhFix(m - one, m + one);
};
const sinCosRef = (x: number, which: 0 | 1): bigint => {
  const X = fix(x);
  const kk = X >= 0n ? (X + HALF_PI / 2n) / HALF_PI : -((-X + HALF_PI / 2n) / HALF_PI); // nearest multiple of pi/2
  const r = X - kk * HALF_PI;
  const r2 = (r * r) >> P;
  const series = (start: bigint, first: bigint) => {
    let sum = 0n, t = first, n = start;
    while (t) { sum += t; t = -((t * r2) >> P) / ((n + 1n) * (n + 2n)); n += 2n; }
    return sum;
  };
  const s = series(1n, r), c = series(0n, ONE);
  const q = Number(((kk % 4n) + 4n) % 4n);
  const idx = (q + which) % 4;
  return [s, c, -s, -c][idx];
};
/** error of result r against the reference ref / 2^P, in ulps of the reference */
const ulpError = (r: number, ref: bigint): number => {
  const diff = fix(r) - ref, ad = diff < 0n ? -diff : diff, aref = ref < 0n ? -ref : ref;
  if (aref === 0n) return ad === 0n ? 0 : Infinity;
  const e = BigInt(aref.toString(2).length - 1) - P; // floor(log2 |ref|)
  const ulpExp = (e - 52n < -1074n ? -1074n : e - 52n) + P;
  return Number((ad << 24n) >> ulpExp) / 2 ** 24;
};

// ── inputs ────────────────────────────────────────────────────────────────
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s); }
type Case = { op: 0 | 1 | 2 | 3 | 4; x: number };
const OPS = ['sqrt', 'sin', 'cos', 'log2', 'log10'] as const;
function cases(randomPerOp: number, seed: number): Case[] {
  const r = rng(seed);
  const anyBits = () => b2d((BigInt(r()) << 32n) | BigInt(r()));
  const out: Case[] = [];
  const specials = [0, -0, Infinity, -Infinity, NaN, 5e-324, -5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, -1, 1, 2, 0.5];
  // sqrt
  for (const x of [...specials, 4, 2 ** -1074, 2 ** -1073, 3 * 2 ** -1074, b2d(0x000fffffffffffffn), 2 ** 1023, 1 + 2 ** -52, 1 - 2 ** -53]) out.push({ op: 0, x });
  // logarithms: powers of 2 and 10, near 1, subnormals
  const logIn = [...specials, 1 + 2 ** -52, 1 - 2 ** -53, 1 + 2 ** -30, 0.9999999, 1.0000001, Math.SQRT2, Math.SQRT1_2, 3, 7, 1e-310, 1e300, 1e-300];
  for (const k of [-1074, -1073, -1022, -1000, -100, -1, 1, 2, 52, 53, 100, 1000, 1023]) logIn.push(2 ** k);
  for (let k = -22; k <= 22; k += 1) logIn.push(Number(`1e${k}`));
  for (const x of logIn) { out.push({ op: 3, x }); out.push({ op: 4, x }); }
  // sin and cos: near multiples of pi/2, tiny, huge, the hard case 6381956970095103 * 2^797
  const trig = [...specials, 1e-8, 2 ** -30, 2 ** -29, 1e-5, Math.PI / 4, Math.PI / 2, Math.PI, 3 * Math.PI / 2, 2 * Math.PI, 1e22, 1e300, 6381956970095103 * 2 ** 797];
  for (const k of [1, 2, 3, 4, 5, 10, 100, 1000, 12345, 1e6, 1e9, 1e15]) { const v = k * Math.PI / 2; trig.push(v, b2d(d2b(v) + 1n), b2d(d2b(v) - 1n)); }
  for (const x of trig) { out.push({ op: 1, x }); out.push({ op: 2, x }); out.push({ op: 1, x: -x }); }
  for (let i = 0; i < randomPerOp; i++) {
    const a = anyBits(), small = (r() / 2 ** 32 - 0.5) * 2 ** ((r() % 16) - 4);
    out.push({ op: 0, x: a }, { op: 0, x: Math.abs(small) });
    out.push({ op: 1, x: i & 1 ? a : small }, { op: 2, x: i & 1 ? a : small });
    out.push({ op: 3, x: Math.abs(a) }, { op: 4, x: Math.abs(a) }, { op: 3, x: Math.abs(small) + 0.5 }, { op: 4, x: Math.abs(small) + 0.5 });
  }
  return out;
}

function harness(cs: readonly Case[]): string {
  return `#include <stdint.h>
#include <stdio.h>
double sqrt(double); double sin(double); double cos(double); double log2(double); double log10(double);
static const uint64_t X[] = {${cs.map((c) => `0x${d2b(c.x).toString(16)}ull`).join(',')}};
static const unsigned char OP[] = {${cs.map((c) => c.op).join(',')}};
int main(void) {
  for (unsigned i = 0; i < sizeof OP; i++) {
    union { uint64_t u; double d; } a = {.u = X[i]}, r;
    switch (OP[i]) { case 0: r.d = sqrt(a.d); break; case 1: r.d = sin(a.d); break; case 2: r.d = cos(a.d); break; case 3: r.d = log2(a.d); break; default: r.d = log10(a.d); }
    printf("%08x%08x\\n", (unsigned)(r.u >> 32), (unsigned)r.u);
  }
  return 0;
}
`;
}

type Stats = { n: number; max: number; at: number; correctlyRounded: number };
/** checks every result; returns the error statistics per function */
function check(cs: readonly Case[], out: string, where: string): Stats[] {
  const lines = out.trim().split('\n');
  assert.equal(lines.length, cs.length, `${where}: one result per case`);
  const stats: Stats[] = OPS.map(() => ({ n: 0, max: 0, at: 0, correctlyRounded: 0 }));
  const bad: string[] = [];
  cs.forEach((c, i) => {
    const got = b2d(BigInt(`0x${lines[i]}`));
    const x = c.x, st = stats[c.op];
    st.n++;
    let want: number | undefined; // exact expectations
    if (c.op === 0) want = Math.sqrt(x);
    else if (Number.isNaN(x)) want = NaN;
    else if (c.op <= 2) {
      if (!Number.isFinite(x)) want = NaN;
      else if (x === 0) want = c.op === 1 ? x : 1;
    } else {
      if (x < 0) want = NaN;
      else if (x === 0) want = -Infinity;
      else if (x === Infinity) want = Infinity;
      else if (x === 1) want = 0;
      else if (c.op === 3 && Number.isInteger(Math.log2(x)) && 2 ** Math.log2(x) === x) want = Math.log2(x);
      else if (c.op === 4 && /^1e-?\d+$/.test(String(x).replace('e+', 'e')) && Math.abs(Math.round(Math.log10(x))) <= 22 && 10 ** Math.round(Math.log10(x)) === x && Math.log10(x) >= 0) want = Math.round(Math.log10(x));
    }
    if (want !== undefined) {
      const ok = Number.isNaN(want) ? Number.isNaN(got) : d2b(got) === d2b(want);
      if (ok) st.correctlyRounded++;
      else if (bad.length < 10) bad.push(`${OPS[c.op]}(${x}) = ${got}, want ${want}`);
      return;
    }
    const ref = c.op <= 2 ? sinCosRef(x, (c.op - 1) as 0 | 1) : (lnRef(x) << P) / (c.op === 3 ? LN2 : LN10);
    const err = ulpError(got, ref);
    if (err > st.max) { st.max = err; st.at = x; }
    if (err <= 0.5) st.correctlyRounded++;
    if (!(err <= BOUND) && bad.length < 10) bad.push(`${OPS[c.op]}(${x}) = ${got}: ${err.toFixed(4)} ulp`);
  });
  assert.deepEqual(bad, [], `${where}: results outside what the functions promise`);
  return stats;
}
const report = (label: string, st: Stats[]) =>
  console.log(`  ${label}: ` + st.map((s, i) => `${OPS[i]} n=${s.n} max=${s.max.toFixed(4)}ulp correctly-rounded=${s.correctlyRounded}/${s.n}`).join('; '));

describe('softspace math functions', () => {
  it('host build of the same C (cross-check): every result within the promise', { skip: !HOST_CC && 'no C compiler' }, () => {
    const cs = cases(slow ? 20_000 : 2_000, 4242);
    const src = join(work, 'host.c');
    writeFileSync(src, harness(cs));
    const exe = join(work, 'host');
    execFileSync(HOST_CC!, ['-O1', '-w', '-fno-builtin', src, join(LIBC, 'softspace_math.c'), '-o', exe]);
    report('host', check(cs, execFileSync(exe, { encoding: 'utf8', maxBuffer: 64 << 20 }), 'host build'));
  });

  const BATCH = 220;
  it(`under the RV32 word law on ParticleMemory: ${slow ? 'all edge cases and random operands' : 'edge cases and a random sample'}, each run rewinding exactly`, { skip: !clang && 'no riscv32 clang' }, async () => {
    const cs = cases(slow ? 400 : 40, 99);
    const totals: Stats[] = OPS.map(() => ({ n: 0, max: 0, at: 0, correctlyRounded: 0 }));
    for (let at = 0; at < cs.length; at += BATCH) {
      const batch = cs.slice(at, at + BATCH);
      const src = join(work, `law${at}.c`);
      writeFileSync(src, harness(batch));
      const run = await runRv32Objects(compileToRv32Objects([src]), { entry: 'main', memory: 'particle', maxSteps: 2e7 });
      assert.equal(run.end.kind, 'return');
      assert.ok(run.ledger.rewind.exact, `rewind, batch at ${at}`);
      check(batch, new TextDecoder().decode(run.output), `word law, batch at ${at}`).forEach((s, i) => {
        const t = totals[i];
        t.n += s.n; t.correctlyRounded += s.correctlyRounded;
        if (s.max > t.max) { t.max = s.max; t.at = s.at; }
      });
    }
    report('word law', totals);
  });
});
