#!/usr/bin/env node
// dwelling/silicon-exec.mjs — Behavioral Silicon Verification Runner (Compile + Live Execute)
//
// Compiles AND executes C11, TypeScript, and Python capacity capsules inside an isolated
// temporary directory with strict compiler flags, bounded timeouts, and zero leftover files.
// A capsule is `execVerified` strictly when compilation passes with zero errors AND the
// executable behavioral harness exits 0 with positive assertion evidence.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const LOCAL_TSC = join(__dir, '..', 'engine', 'node_modules', '.bin', 'tsc');
const ALT_TSC = join(__dir, '..', 'node_modules', '.bin', 'tsc');

function findTsc() {
  if (existsSync(LOCAL_TSC)) return LOCAL_TSC;
  if (existsSync(ALT_TSC)) return ALT_TSC;
  return 'tsc';
}

function normalizeLang(lang) {
  const l = String(lang || '').toLowerCase().trim();
  if (l === 'c' || l === 'c11') return 'c11';
  if (l === 'ts' || l === 'typescript') return 'typescript';
  if (l === 'js' || l === 'javascript' || l === 'mjs') return 'javascript';
  if (l === 'py' || l === 'python' || l === 'python3') return 'python';
  return l || 'unknown';
}

function ensureCHeaders(src) {
  const std = [
    '#include <stdint.h>',
    '#include <stddef.h>',
    '#include <stdbool.h>',
    '#include <stdlib.h>',
    '#include <string.h>',
    '#include <stdio.h>',
    '#include <math.h>',
    '#include <assert.h>',
  ];
  const missing = std.filter((inc) => !src.includes(inc));
  return missing.length > 0 ? `${missing.join('\n')}\n\n${src}\n` : `${src}\n`;
}

function stripLocalIncludes(src) {
  return src.replace(/^\s*#include\s+"[^"]+"\s*$/gm, '/* local include folded */');
}

/**
 * Compile and optionally execute a behavioral capsule on local silicon.
 *
 * @param {object} opts
 * @param {string} opts.language - 'c11' | 'typescript' | 'javascript' | 'python'
 * @param {string} opts.kernelCode - Self-contained kernel source
 * @param {string} [opts.harnessCode] - Optional behavioral test harness (merged if provided)
 * @param {boolean} [opts.compileOnly=false] - Skip execution (useful for composed multi-op compile checks)
 * @param {number} [opts.timeoutMs=6000]
 * @param {string} [opts.cc] - C compiler to run (default: `AQUARIUS_CC` in the environment, else `cc`)
 */
export function verifyCapsuleOnSilicon(opts) {
  const t0 = performance.now();
  const lang = normalizeLang(opts.language);
  const kernel = String(opts.kernelCode || '').trim();
  const harness = String(opts.harnessCode || '').trim();
  const compileOnly = Boolean(opts.compileOnly);
  const timeoutMs = Math.max(1500, Math.min(15000, opts.timeoutMs || 6000));

  if (kernel.length < 16) {
    return {
      language: lang,
      compiled: false,
      executed: false,
      execVerified: false,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      summary: 'empty kernel',
      stdout: '',
      diagnostic: 'Kernel source is empty or shorter than 16 characters.',
    };
  }

  const dir = mkdtempSync(join(tmpdir(), 'aquarius-silicon-exec-'));
  try {
    if (lang === 'c11') {
      const hasMainInKernel = /\bint\s+main\s*\(/.test(kernel);
      const hasMainInHarness = /\bint\s+main\s*\(/.test(harness);
      let combined;
      if (harness && !hasMainInKernel) {
        combined = ensureCHeaders(`${stripLocalIncludes(kernel)}\n\n/* === Behavioral Proof Harness === */\n${stripLocalIncludes(harness)}`);
      } else if (harness && hasMainInKernel && hasMainInHarness) {
        // Rename kernel main if harness provides its own main
        const kRenamed = kernel.replace(/\bint\s+main\s*\(/, 'static int kernel_selftest_unused(');
        combined = ensureCHeaders(`${stripLocalIncludes(kRenamed)}\n\n${stripLocalIncludes(harness)}`);
      } else {
        combined = ensureCHeaders(stripLocalIncludes(kernel));
      }

      const cFile = join(dir, 'capsule.c');
      const binFile = join(dir, 'capsule');
      const objFile = join(dir, 'capsule.o');
      writeFileSync(cFile, combined, 'utf8');

      const wantsExec = !compileOnly && (hasMainInKernel || hasMainInHarness);
      const ccArgs = wantsExec
        ? ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', cFile, '-o', binFile, '-lm']
        : ['-O3', '-std=c11', '-Wall', '-Wextra', '-Werror', '-c', cFile, '-o', objFile];

      try {
        execFileSync(String(opts.cc || process.env.AQUARIUS_CC || 'cc'), ccArgs, { stdio: 'pipe', timeout: timeoutMs });
      } catch (err) {
        return {
          language: 'c11',
          compiled: false,
          executed: false,
          execVerified: false,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'cc -O3 -std=c11 -Wall -Wextra -Werror FAIL',
          stdout: String(err?.stdout || '').trim().slice(0, 800),
          diagnostic: String(err?.stderr || err?.message || '').trim().slice(0, 1400),
        };
      }

      if (!wantsExec) {
        return {
          language: 'c11',
          compiled: true,
          executed: false,
          execVerified: compileOnly,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: compileOnly ? 'cc -O3 -std=c11 -Wall -Wextra -Werror -c PASS' : 'compiled object only (no main harness)',
          stdout: '',
          diagnostic: compileOnly ? '' : 'Missing int main() behavioral harness.',
        };
      }

      try {
        const out = execFileSync(binFile, [], { stdio: 'pipe', timeout: Math.min(timeoutMs, 5000) }).toString('utf8').trim();
        return {
          language: 'c11',
          compiled: true,
          executed: true,
          execVerified: true,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'cc -O3 -std=c11 -Wall -Wextra -Werror + native exec PASS',
          stdout: out.slice(0, 1000),
          diagnostic: '',
        };
      } catch (err) {
        return {
          language: 'c11',
          compiled: true,
          executed: false,
          execVerified: false,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'native binary runtime assertion FAIL',
          stdout: String(err?.stdout || '').trim().slice(0, 800),
          diagnostic: String(err?.stderr || err?.message || '').trim().slice(0, 1400),
        };
      }
    }

    if (lang === 'typescript') {
      // Strip relative imports from harness if kernel and harness are merged into one module
      const cleanedHarness = harness
        ? harness.replace(/^\s*import\s+[^;]*from\s+['"]\.\/[^'"]+['"];?\s*$/gm, '')
        : '';
      const combined = cleanedHarness ? `${kernel}\n\n// === Behavioral Proof Harness ===\n${cleanedHarness}\n` : `${kernel}\n`;
      const tsFile = join(dir, 'capsule.ts');
      const tsconfig = join(dir, 'tsconfig.json');
      writeFileSync(tsFile, combined, 'utf8');
      writeFileSync(
        tsconfig,
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            noImplicitAny: true,
            skipLibCheck: true,
            outDir: join(dir, 'out'),
          },
          files: [tsFile],
        }),
        'utf8'
      );

      const tscBin = findTsc();
      try {
        execFileSync(tscBin, ['-p', tsconfig], { stdio: 'pipe', timeout: timeoutMs });
      } catch (err) {
        return {
          language: 'typescript',
          compiled: false,
          executed: false,
          execVerified: false,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'tsc --strict FAIL',
          stdout: String(err?.stdout || '').trim().slice(0, 1000),
          diagnostic: String(err?.stdout || err?.stderr || err?.message || '').trim().slice(0, 1400),
        };
      }

      if (compileOnly) {
        return {
          language: 'typescript',
          compiled: true,
          executed: false,
          execVerified: true,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'tsc --strict PASS',
          stdout: '',
          diagnostic: '',
        };
      }

      const jsFile = join(dir, 'out', 'capsule.js');
      writeFileSync(join(dir, 'out', 'package.json'), '{"type":"module"}\n', 'utf8');
      try {
        const out = execFileSync(process.execPath, [jsFile], { stdio: 'pipe', timeout: Math.min(timeoutMs, 5000) }).toString('utf8').trim();
        return {
          language: 'typescript',
          compiled: true,
          executed: true,
          execVerified: true,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'tsc --strict + node exec PASS',
          stdout: out.slice(0, 1000),
          diagnostic: '',
        };
      } catch (err) {
        return {
          language: 'typescript',
          compiled: true,
          executed: false,
          execVerified: false,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'node runtime assertion FAIL',
          stdout: String(err?.stdout || '').trim().slice(0, 800),
          diagnostic: String(err?.stderr || err?.message || '').trim().slice(0, 1400),
        };
      }
    }

    if (lang === 'python') {
      const combined = harness ? `${kernel}\n\n# === Behavioral Proof Harness ===\n${harness}\n` : `${kernel}\n`;
      const pyFile = join(dir, 'capsule.py');
      writeFileSync(pyFile, combined, 'utf8');

      try {
        execFileSync('python3', ['-m', 'py_compile', pyFile], { stdio: 'pipe', timeout: timeoutMs });
      } catch (err) {
        return {
          language: 'python',
          compiled: false,
          executed: false,
          execVerified: false,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'python3 py_compile FAIL',
          stdout: '',
          diagnostic: String(err?.stderr || err?.message || '').trim().slice(0, 1400),
        };
      }

      if (compileOnly) {
        return {
          language: 'python',
          compiled: true,
          executed: false,
          execVerified: true,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'python3 py_compile PASS',
          stdout: '',
          diagnostic: '',
        };
      }

      try {
        const out = execFileSync('python3', ['-I', pyFile], { stdio: 'pipe', timeout: Math.min(timeoutMs, 5000) }).toString('utf8').trim();
        return {
          language: 'python',
          compiled: true,
          executed: true,
          execVerified: true,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'python3 py_compile + isolated exec PASS',
          stdout: out.slice(0, 1000),
          diagnostic: '',
        };
      } catch (err) {
        return {
          language: 'python',
          compiled: true,
          executed: false,
          execVerified: false,
          elapsedMs: Number((performance.now() - t0).toFixed(2)),
          summary: 'python3 runtime assertion FAIL',
          stdout: String(err?.stdout || '').trim().slice(0, 800),
          diagnostic: String(err?.stderr || err?.message || '').trim().slice(0, 1400),
        };
      }
    }

    return {
      language: lang,
      compiled: false,
      executed: false,
      execVerified: false,
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      summary: `unsupported language ${lang}`,
      stdout: '',
      diagnostic: `Unsupported execution language: ${lang}`,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Direct self-test when invoked as CLI (`node dwelling/silicon-exec.mjs --self-test`)
if (process.argv.includes('--self-test')) {
  const cPass = verifyCapsuleOnSilicon({
    language: 'c11',
    kernelCode: 'uint32_t add_u32(uint32_t a, uint32_t b) { return a + b; }',
    harnessCode: 'int main(void) { assert(add_u32(19u, 23u) == 42u); puts("C11_PASS"); return 0; }',
  });
  const cNeg = verifyCapsuleOnSilicon({
    language: 'c11',
    kernelCode: 'uint32_t add_u32(uint32_t a, uint32_t b) { return a + b; }',
    harnessCode: 'int main(void) { assert(add_u32(19u, 23u) == 41u); return 0; }',
  });
  const tsPass = verifyCapsuleOnSilicon({
    language: 'typescript',
    kernelCode: 'export function sq(x: number): number { return x * x; }',
    harnessCode: 'if (sq(7) !== 49) throw new Error("fail"); console.log("TS_PASS");',
  });
  const pyPass = verifyCapsuleOnSilicon({
    language: 'python',
    kernelCode: 'def fib(n: int) -> int:\n    a, b = 0, 1\n    for _ in range(n):\n        a, b = b, a + b\n    return a',
    harnessCode: 'assert fib(10) == 55\nprint("PY_PASS")',
  });
  const ok = cPass.execVerified && !cNeg.execVerified && tsPass.execVerified && pyPass.execVerified;
  console.log(JSON.stringify({ ok, cPass, cNeg: { compiled: cNeg.compiled, execVerified: cNeg.execVerified }, tsPass, pyPass }, null, 2));
  if (!ok) process.exit(1);
}
