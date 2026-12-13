// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseLlvmModule } from '../src/llvmFrontend.js';
import { NativeMachine } from '../src/nativeIr.js';
import { findToolchain } from '../src/softspaceRun.js';
import { compileLegacyToSoftspace, exportSoftspaceToLegacy } from '../src/softspaceTranscompiler.js';

// exportSoftspaceToLegacy(…, 'c11') writes the real program when a compiled program is
// attached, and the unchanged stub (labelled as such) when none is, or when the native
// format cannot take it.

const ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FIX = join(ENGINE, 'tests/fixtures/native-ir');
const CC = findToolchain().clang;
const work = mkdtempSync(join(tmpdir(), 'aq-c-export-'));
after(() => rmSync(work, { recursive: true, force: true }));

describe('c11 export: the program, not a stub', () => {
  const llvm = readFileSync(join(FIX, 'programs.ll'), 'utf8');
  const ir = compileLegacyToSoftspace(readFileSync(join(FIX, 'programs.c'), 'utf8'), { languageHint: 'c' });

  it('with a compiled program attached, the C is the C printer\'s and runs with the native format\'s results', { skip: !CC && 'no clang' }, () => {
    const exp = exportSoftspaceToLegacy({ ir, program: { llvm } }, 'c11');
    assert.equal(exp.cExport?.path, 'c-printer');
    assert.ok(exp.cExport!.functions.includes('collatz') && exp.cExport!.functions.includes('gcd'));
    assert.doesNotMatch(exp.code, /ss_step_reversible|softspace_c11_export/);
    const mod = parseLlvmModule(llvm);
    const cases: [string, number[]][] = [['gcd', [1071, 462]], ['fib', [25]], ['fact', [12]], ['collatz', [97]], ['mixed', [-37, 5]], ['mixed', [-2147483648, -1]], ['mixed', [9, 0]], ['fibr', [10]], ['calls', [14]], ['local_array', [7]]];
    const src = join(work, exp.filename);
    writeFileSync(src, `${exp.code}\n#include <stdio.h>\nint main(void) {\n${cases.map(([f, a]) => `  printf("%llu\\n", (unsigned long long)${f}(${a.map((x) => `${x >>> 0}u`).join(', ')}));`).join('\n')}\n  return 0;\n}\n`);
    const exe = join(work, 'export');
    execFileSync(CC!, ['-O2', '-std=c11', '-Wall', '-Wno-unused-label', '-Wno-unused-but-set-variable', '-Wno-unused-function', src, '-o', exe]);
    const lines = execFileSync(exe, { encoding: 'utf8' }).trim().split('\n').map(BigInt);
    cases.forEach(([f, a], i) => assert.equal(lines[i], new NativeMachine(mod).runBennett(f, a).value, `${f}(${a})`));
  });

  it('a native-format module can be attached directly', () => {
    const exp = exportSoftspaceToLegacy({ program: { module: parseLlvmModule(llvm) } }, 'c11');
    assert.equal(exp.cExport?.path, 'c-printer');
    assert.match(exp.code, /^\/\* Exported from Native Softspace .*the program, written out from its native format \*\//);
  });

  it('without a program, or with one the native format cannot take, the stub is unchanged and labelled as the stub', () => {
    const plain = exportSoftspaceToLegacy({ ir }, 'c11');
    assert.equal(plain.cExport?.path, 'stub');
    assert.match(plain.cExport!.reason!, /no compiled program is attached/);
    assert.match(plain.code, /softspace_c11_export/);
    const floaty = exportSoftspaceToLegacy({ ir, program: { llvm: 'define double @half(double %x) {\n  %y = fmul double %x, 5.000000e-01\n  ret double %y\n}\n' } }, 'c11');
    assert.equal(floaty.cExport?.path, 'stub');
    assert.match(floaty.cExport!.reason!, /half/);
    assert.equal(floaty.code, plain.code);
    // other targets ignore the program and carry no cExport
    const py = exportSoftspaceToLegacy({ ir, program: { llvm } }, 'python');
    assert.equal(py.cExport, undefined);
    assert.deepEqual(py, exportSoftspaceToLegacy({ ir }, 'python'));
  });

  it('the module stays free of host-only imports (it also runs in a browser)', () => {
    for (const f of ['softspaceTranscompiler.ts', 'llvmFrontend.ts', 'nativeIrToC.ts', 'nativeIr.ts']) {
      assert.doesNotMatch(readFileSync(join(ENGINE, 'src', f), 'utf8'), /from ['"]node:|require\(/, f);
    }
  });
});
