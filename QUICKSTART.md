# quick start

Install Aquarius Engine 1.4.0 user-locally into `~/.local` on macOS (`arm64` Apple Metal) or Linux (`NVIDIA CUDA` + C++17 reference) with zero `sudo` requirement. One resident GPU pass holds a fixed boundary energy (`22.04 mJ` on `1x` Tesla T4 for `1,048,576` particles) while scaling reversible depth across `10^15` exact 64-bit CRT steps and `12` Theorem A17 phase channels (`4.76e10 TOPS/W`), packing `57.585` bits/particle, and booting unmodified RV32IMA Linux `6.5.12` on GPU particles:

```sh
curl -fsSL https://aquariuslab.org/install.sh | sh
aq --version
aq doctor
aq run --a17-anchor
```

`install.sh` verifies SHA-256 checksums before unpacking, compiles the native GPU service (`stacked_capacity_metal_host` on macOS or `stacked_capacity_cuda_host` on Linux when `nvcc` is present) and shared library (`~/.local/lib/libaquarius.{dylib,so}`, `~/.local/include/aquarius.h`), links `~/.local/bin/aq`, and supports `--preview`, `--upgrade`, `--rollback`, and `--uninstall` without editing shell profiles.

---

Run the virtual Aquarius computer in a terminal. Node 20 or later is required.

## 1. open the aq-8r monitor

```sh
git clone https://github.com/aquariuslab/computer.git
cd computer
npm install
npx aquarius
```

`npx aquarius` boots the 180,737-junction AQ-8R computer with the Monitor Shell ROM (held in sixteen Theorem A13 `U_11` program networks) and opens the interactive prompt:

```text
aquarius aq-8r
> help
echo | fib [n] | peek a | poke a v | a op b | run hex|asm
> 23 + 89
112 (0x70)
> fib 12
0 1 1 2 3 5 8 13 21 34 55 89
> poke 0x10 42
ok
> peek 0x10
0x2A (42)
> run LDI R0, 'H'; ST R0, [0xF0]; LDI R0, 'I'; ST R0, [0xF0]; LDI R0, 10; ST R0, [0xF0]; RET
HI
> exit
```

Passing `--verify` (`npx aquarius monitor --verify`) runs the instruction-level reference simulator in lockstep and audits every CPU and RAM latch junction against Theorem A10 on exit.

## 2. run an aq-8r assembly file

```sh
npx aquarius run examples/fibonacci.asm
```

To run `program.asm` and check every cycle against the reference ISA alongside the Theorem A10 junction audit:

```sh
npx aquarius run program.asm --verify
```

To inspect the exact junction count by subsystem:

```sh
npx aquarius info
```

## 3. use the engine as a library

The standalone ESM package in `engine/` has zero runtime dependencies. After `npm install`, import from `aquarius` (see `examples/library-demo.mjs`):

```js
import {
  THETA_NAND_OPTIMAL,
  THETA_NOR_OPTIMAL,
  assembleAq8r,
  carryTritA10,
  evalUniversalNetworkA13,
  junctionPressureA10,
  junctionReadoutA10,
  networkJunctionCountA13,
  prepareProgramBiasesA13,
  Aq8rJunctionMachine,
} from 'aquarius';

// 1. One Theorem A10 three-water junction
const a = 1;
const b = 0;
console.log('junction:', {
  trit: carryTritA10(a, b),
  pressure: junctionPressureA10(a, b),
  nor: junctionReadoutA10(a, b, THETA_NOR_OPTIMAL),
  nand: junctionReadoutA10(a, b, THETA_NAND_OPTIMAL),
});

// 2. One Theorem A13 universal program network U_3 computing 3-bit majority
// Index v = a0 + 2*a1 + 4*a2; majority(a0, a1, a2) = 1 iff a0 + a1 + a2 >= 2.
const majorityTable = [0, 0, 0, 1, 0, 1, 1, 1];
const biases = prepareProgramBiasesA13(majorityTable);
const out = evalUniversalNetworkA13(3, biases, [1, 0, 1]);
console.log('U_3 majority(1,0,1):', out, 'junctions:', networkJunctionCountA13(3));

// 3. One AQ-8R program executed across all 180,737 junctions
const { words } = assembleAq8r(`
  LDI R0, 23
  LDI R1, 89
  ADD R0, R1
  ST  R0, [0x10]
  HALT
`);
const cpu = new Aq8rJunctionMachine(words);
while (!cpu.snapshot().halt) {
  cpu.stepCycle();
}
const snap = cpu.snapshot();
const audit = cpu.verifyAllJunctionsA10();
console.log('AQ-8R:', {
  cycles: snap.cycles,
  r0: snap.regs[0],
  ram0x10: snap.ram[0x10],
  a10AuditPassed: audit.passed,
});
```

Run the script with:

```sh
node examples/library-demo.mjs
```


## 4. native computational expansion (c, python, js/ts, cli, rest, mcp)

### `aq` cli, compiler lowering, localhost rest, and stdio mcp

```sh
# execute stacked-capacity abi v2 (32 b/element in -> 20 b/element out, 10^15 crt depth, 12 phase channels)
aq run --stacked-v2 --n 65536 --json

# lower & fuse a mathematical/application pipeline via theorem a0 observation-cut contraction
aq compile --count 1000 --execute --json

# a c program as a pipeline stage: f(word, index) runs in softspace for each element, each result sealed in its own frame
aq compile --count 8 --execute --ops '[{"kind":"softspace-c-program","entry":"f","source":"unsigned f(unsigned w, unsigned i) { return w * w + i; }"}]'


# start stdio json-rpc 2.0 mcp server
```

### c/c++ shared library (`include/aquarius.h`)

```sh
make -C engine/runtime/kernels/metal stacked   # or make -C engine/runtime/kernels/cuda stacked on Linux
make -C native all
./bin/native_c_app 65536
```

### python `ctypes` sdk (`bindings/python/aquarius`)

```sh
python3 examples/native_python_app.py 65536
```

### javascript / typescript sdk (`examples/native_js_app.mjs`)

```sh
node --experimental-strip-types examples/native_js_app.mjs 65536
```
