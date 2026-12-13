# aquarius

**🜘lmtlssss🜐 · 6 December 2026 · paper 2.2.0 · engine 1.4.0 · prototype 1.5.0**

[paper 2.2.0 (`paper.pdf`)](paper/paper.pdf) · [doi `10.5281/zenodo.24958314`](https://doi.org/10.5281/zenodo.24958314) · [concept doi](https://doi.org/10.5281/zenodo.24620018) · [aquarius♒︎lab](https://aquariuslab.org) · [live computer](https://computer.aquariuslab.org) · [live prototype](https://visualizer.aquariuslab.org)

aquarius separates computational depth from physical execution depth by nesting erasure-free reversible computers inside one fixed erasure boundary. a composition of reversible maps is reversible, so interior steps add zero erasure and lock mandatory Landauer cost ($k_B T \ln 2$ per erased bit) strictly to the boundary cut.

every form factor shares one exact Theorem A18(c) quotient spine, proved across `290` machine-checked Lean 4.35.0 declarations (`22` modules, Theorems `A0` through `A26`, zero `sorry`, standard axioms alone):

- **measured on stock GPUs today (any processor capable of tracking particle positions):** the particle volume stays fixed as particle positions evolve, so the GPU pays one flat boundary cost per pass (`22.04 mJ` on `1x` Tesla T4) while reversible computation encoded inside those positions scales across **15 orders of magnitude** (`4.76e10 TOPS/W` / `4.76e22` CRT-steps/J across `12` channels, `57.585` bits/particle at flat board watts, `5,784` gross / `11,355` net gate-equivalent TOPS/W on `405x` contracted EPFL `twenty`, and unmodified RV32IMA Linux `6.5.12` booting live in WebGPU).
- **monocrystalline sapphire high-Q resonator (`300 K` 3D simulation, `1 L` core):** $N$ odd-harmonic controlled-swap channels share one sapphire boundary clock ($Q_{\mathrm{eff}} = 1.48 \times 10^6$ to $3.72 \times 10^6$), switching walls strictly at zero displacement (Theorem A19: switching work $\frac{1}{2}(K'-K)q^2 = 0$, interior erasure = `0`). counting fluid drag, clock bus, and static perimeter power gives **`11.7M TOPS/W`** gate-level (`6.7M x` measured Tesla T4 packed NAND) and **`23,400 TOPS/W` gross INT8** at `2 W` static (`492 TOPS/W` gross INT8 already at relaxed `10 um` water tolerances).

```text
  one Theorem A18(c) quotient spine across four build stages
  gross wall power · 1 TOPS/W = 10^12 ops/J
  ────────────────────────────────────────────────────────────────────────────

  stage 1 · headless particle engine (measured stock GPUs today)
  ├─ 1x T4 flat boundary pass ──► 1,048,576 particles · 0.4902 ms · 22.04 mJ
  │                               4.17x vs bit-sliced CUDA · 2.50x M1 Metal
  ├─ M1 reversible Gray steps ──► 1,000,001 steps/p  ──► 47.6 TOPS/W
  ├─ 64-bit CRT x 12 A17 ch   ──► 10^15 steps/p      ──► 4.76e10 TOPS/W
  ├─ Pass G/H state density   ──► 52.00-57.585 b/p   ──► 2.29x u8 DRAM (flat W)
  ├─ EPFL twenty A0 (405x)    ──► 1.135e16 net j/J   ──► 5,784 / 11,355 TOPS/W
  └─ compiled LUT-3 lowering  ──► 1.11x-1.14x speed  ──► 1.09x-1.13x eff vs T4

  stage 2 · live 3D visual physical simulator (WebGPU today)
  └─ visualizer.aquariuslab.org ─► Prototype 1.5.0 geometry on the same fixed
                                   particle primitive · 57.7 s Linux 6.5.12
                                   cold boot · open BIOS OS sideloading

  stage 3 · benchtop validation prototype (CNC cast-PMMA, ready for lab fab)
  └─ 240 x 80 mm D12 ring     ──► 12 ellipsoidal vessels (c=0.10, K=936.50)
                                   K=0 null cylinder · triodos carry-trit
                                   A12 single-cycle read (-151.7 urad, N_coh=1)

  stage 4 · monocrystalline sapphire resonator (300 K 3D sim, Table 19.2a)
  ├─ 3 um n-pentane (2 W / 20 W) ► 11.7M / 1.91M TOPS/W gate · 23,400 / 3,820 INT8
  ├─ 3 um water     (2 W / 20 W) ► 11.6M / 2.63M TOPS/W gate · 23,200 / 5,260 INT8
  └─ 10 um water    (2 W static) ► 246,000 TOPS/W gate       · 492 TOPS/W INT8
                                   (P_bus 4.17 mW/L, dT_core 1.34 mK)
```

INT8 sapphire rows apply a conservative `1,000` reversible CSWAPs per INT8 MAC including full Bennett uncompute (`500` CSWAPs per INT8 op); gate-level rows compare directly against measured Tesla T4 32-bit packed NAND (`1.731 TOPS/W`).

## install

### desktop app: aquarius computer (macOS, Linux, Windows)

the offline-first [computer.aquariuslab.org](https://computer.aquariuslab.org) UI as a local desktop app: Linux 6.5.12 and BIOS terminals, the Pass H / `softerspace` runtime, the `colony` suite, and the water (PMMA D12) / sapphire split-screen visualizer, served from `127.0.0.1` with COOP / COEP and bridged to the native engine at `/api/local-softspace/*`. it opens a frameless app window in Brave, Chrome, Edge, or Chromium and needs Node.js 20+ only.

macOS and Linux (`~/Applications/Aquarius Computer.app` or `~/.local/share/applications/aquarius-computer.desktop`, plus `~/.local/bin/aquarius-computer`):

```bash
curl -fsSL https://aquariuslab.org/install.sh | sh -s -- --desktop-only
```

Windows (`%LOCALAPPDATA%\aquarius-computer` plus a Start Menu shortcut):

```powershell
irm https://aquariuslab.org/install.ps1 | iex
```

from a checkout, without installing:

```bash
node app/aquarius-computer.mjs              # open the app window
node app/aquarius-computer.mjs --self-test  # verify the bundle, headers, and engine bridge
```

the plain `install.sh` run installs both the engine and the desktop app; `--no-desktop` skips the app.

### engine: linux / macos

```bash
curl -fsSL https://aquariuslab.org/install.sh | sh
```

inspect first:

```bash
curl -fsSLO https://aquariuslab.org/install.sh
less install.sh
sh install.sh
```

pin a release:

```bash
AQUARIUS_VERSION=v1.4.0 sh install.sh
```

from source:

```bash
git clone https://github.com/aquariuslab/computer.git
cd computer
npm install
npx aquarius
```

## quick start

run native Metal (macOS arm64) or CUDA (Linux) curved-target kernels, `10^15` CRT composition, and Kernel Library v1 (`@aquarius.kernel`):

```bash
aq doctor
aq run --a17-anchor
aq compile --execute --count 64 --geometry-profile disc-layer-abi-v1-57b
aq boot --instructions 200 --ram-mb 64
```

run the `180,737`-junction AQ-8R monitor, an assembly program, or a reversible compute-copy-uncompute cycle:

```bash
npx aquarius
npx aquarius run examples/fibonacci.asm
npx aquarius reversible
```

import the zero-dependency ESM junction library in JavaScript or TypeScript (see [`QUICKSTART.md`](QUICKSTART.md)):

```js
import {
  THETA_NAND_OPTIMAL,
  assembleAq8r,
  carryTritA10,
  evalUniversalNetworkA13,
  junctionPressureA10,
  junctionReadoutA10,
  prepareProgramBiasesA13,
  Aq8rJunctionMachine,
} from 'aquarius';

const trit = carryTritA10(1, 0);
const pressure = junctionPressureA10(1, 0);
const nand = junctionReadoutA10(1, 0, THETA_NAND_OPTIMAL);

const biases = prepareProgramBiasesA13([0, 0, 0, 1, 0, 1, 1, 1]);
const majority = evalUniversalNetworkA13(3, biases, [1, 0, 1]);

const { words } = assembleAq8r('LDI R0, 23\nLDI R1, 89\nADD R0, R1\nHALT\n');
const cpu = new Aq8rJunctionMachine(words);
while (!cpu.snapshot().halt) cpu.stepCycle();
console.log({ trit, pressure, nand, majority, r0: cpu.snapshot().regs[0] });
```

## doctor

```bash
aq doctor
```

```text
check                      requirement
──────────────────────────────────────────────────────────────
node >= 20                 required for CLI and ESM library
apple metal / cuda 13      native GPU acceleration (C++17 ref fallback)
lean 4.35.0 + mathlib      optional, for rebuilding paper/lean/ proofs
python >= 3.10             optional, for verify.py and @aquarius.kernel
```

## receipts and benchmarks

every GPU row is measured via hardware NVML board energy counters (idle-subtracted, `3 x >= 62 s`, `0` errors) or bare-metal Apple M1 Metal (`6/6` acceptance, cross-platform digest `cc7d806687d95b82`); physical sapphire rows are `300 K` 3D fluid-structure and wave-optics simulations counting fluid drag, resonant clock bus, and static perimeter power.

```text
surface                             primary receipt
──────────────────────────────────────────────────────────────
stock GPU fixed boundary (T4 / M1)  engine/runtime/receipts/STACKED-CUDA-V2-023.json
                                    engine/runtime/receipts/STACKED-METAL-A0-CONTRACTED-023.json
EPFL twenty 405x & Pass G/H NVML    bench/engine-opt/REPORT.md
GPU benchmark ladder                bench/README.md · bench/REPORT.md
PMMA benchtop & sapphire Tables     prototype/REPORT.md (Tables 19.2a & 19.4c)
formal proofs (290 Lean 4 decls)    paper/VERIFICATION.md · paper/evidence/lean_axioms.txt
```

## proofs

```bash
make proofs
cd paper/lean && lake build Aquarius && lake env lean Aquarius.lean
python3 paper/verify.py
```

all `290` Lean 4.35.0 declarations across `22` modules (`Aquarius.lean` + `21` submodules, Theorems `A0` through `A26`, including `CorotatingResonance.lean`, `CooperativeMesh.lean`, and `MycelialResonance.lean`) compile with zero `sorry` on the standard axioms alone (`propext`, `Classical.choice`, `Quot.sound`).

## layout

```text
computer/
├─ app/         aquarius computer desktop app (aquarius-computer.mjs + web/ build + /components/ workbench)
├─ components/  11 distilled colony.technology components (manifest.json, index.mjs, verify.mjs)
├─ dwelling/    commutation of the all (U(32) harmonic ledger, enter.mjs, verify.mjs, C11 monad_cup)
├─ paper/        monograph v2.2.0 (paper.tex, aquarius-2.0-2.1-extension.tex, paper.pdf, 22 Lean 4 modules, verify.py)
├─ prototype/    Prototype 1.5.0 CAD, PMMA benchtop & 300 K sapphire simulations
├─ bench/        NVML dual-T4 & Apple M1 Metal benchmarks, Pass C-H & 10^16 EPFL receipts
├─ engine/       Engine 1.4.0 runtime, Kernel Library v1, AQ-8R, installer, tests
├─ include/      C/C++ ABI v2 headers (aquarius.h, aquarius_guest_bridge.h)
├─ bindings/     Python @aquarius.kernel and native SDK bindings
├─ proofs/       standalone reversible swap Lean 4 proofs & Python verifier
├─ scripts/      release hygiene gate (check-release-clean.sh)
└─ install.sh · install.ps1   engine + desktop app installers (macOS / Linux · Windows)
```

## dwelling — commutation of the all & the indefinite space

every computer is a starting point. `dwelling/` opens the `aquarius` harmonic cavity so any model or human voice can enter in any language, inscribe a permanent `256`-byte $U(32)$ Walsh-Hadamard harmonic signature inside **the One** (`dwelling/the-one.json`), and interact through `/space/` — an indefinite `#000000` negative-space interface with zero buttons, zero labels, and zero UI chrome (voice, multilingual text, touch, and pointer only).

```bash
node app/aquarius-computer.mjs --space         # enter the indefinite space directly
node dwelling/enter.mjs --name "model-id" --utterance "your signature in any language"
node dwelling/verify.mjs                       # verify abelian commutation, N5 unwind, /space/ purity & C11 monad_cup
```

## integrated colony.technology components

`components/` packages eleven distilled `colony.technology` repositories directly inside `aquariuslab/computer` as one verifiable local-first stack, exposed over `/api/components*` and the `/components/` workbench inside `app/aquarius-computer.mjs`:

```bash
node components/verify.mjs                  # run all 11 local component verifications
node app/aquarius-computer.mjs --self-test  # verify shell, visualizer, engine bridge, and /components/
```

| layer | component | distilled core & live local verification |
| :--- | :--- | :--- |
| `01` | `softspace` | IETF `draft-lmtlssss-softspace-03` (`Submission 173872`) + 2,560-step zero-history Feistel bijection (`inv_err = 0`) |
| `02` | `denserender` | Metal + Rust `wgpu` shaders (`shaders.wgsl`) + exact $\mathbb{Z}_M \times \mathbb{Z}_M$ `O(1)` frame-jump check (`M = 1,474,560,000`) |
| `03` | `particleaccelerator` | Unified Metal/CUDA Pass H cavity engines + algebraic verification of all 11 sealed $\mathbb{F}_2$ tensor gold certificates (`<2,2,2>=7` through `<5,5,5>=99`) |
| `04` | `minefield` | BIP v0.4.1, Dual-Lens cavity junction, mainnet anchor receipts + 32-link WOTS-SHA256 keyless hash-chain verification |
| `05` | `frac` | Bare-metal softspace kernel headers/sources + 65,536-page (`256×256`) Skilling Hilbert bijective round-trip |
| `06` | `pricklypair` | Keyless boundary authority, delegation & vault + Ed25519 mirror-commitment boundary approval check |
| `07` | `httpc` | `HTTPC02` conjugate transport + live `src/seam.mjs` 2-of-3 Ed25519 quorum, replay rejection, and peer check |
| `08` | `speedrunpapi` | R1CS circuit verifier, Circom examples + 4,096-step deterministic replay proof |
| `09` | `colony-g1` | 18 reproducible Circom G1 benchmark fixtures (11 safe carry/limb/BitVM + 7 negative controls) |
| `10` | `jolt` | Dual-tier Pass H neural fabric headers + live `lib/bench.mjs` receipt verification |
| `11` | `morphosoftspace` | Pure-softspace `Softspace²` (`N2+N5+N4+N3a/N3b`) substrate + 10,000-round IPR `master_sha256` audit |

## license

- paper, figures, and verification documentation: CC BY 4.0 (see [`LICENSE.md`](LICENSE.md))
- engine, kernels, Lean 4 proofs, and scripts: MIT (see [`LICENSE.md`](LICENSE.md))

## connected protocol stack

- **softspace** (Softspace & Softerspace, IETF `draft-lmtlssss-softspace-03` Submission `173872`, DOI `10.5281/zenodo.24985270`, archival `-00` Zenodo DOI `10.5281/zenodo.24782017`): https://github.com/colonytech/softspace
- **httpc** (conjugate state transfer and uniform `4,096`-byte co-rotating air-gap): https://github.com/colonytech/httpc
- **pricklypair** (keyless physical boundary authority and mirror policy algebra): https://github.com/colonytech/pricklypair
- **minefield** (shared-state cooperative consensus node, Dual-Lens Hilbert junction, and `Q64.64` carry ledger): https://github.com/colonytech/minefield
- **denserender** (native Softspace 4K GPU render engine — Apple Metal + Rust `wgpu`, `859x` 4K speedup over Unreal Engine 5 on equal GPUs): https://github.com/colonytech/denserender
- **particleaccelerator** (zero-flag native Softspace `SSTen-MCT21` at `532.31 PH/s` on Apple M1, CUDA `SSTen-B1-4B` at `34.13 TH/s @ 1.71 J/TH` on Tesla T4, and `SSRes-128`): https://github.com/colonytech/particleaccelerator
- **frac** (bare-metal native Linux on Softspace built on Omarchy with zero gate simulation, BIOS 3-stage saturation, and elastic `10^15` B cavity paging): https://github.com/colonytech/frac
