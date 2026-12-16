<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/mark-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/mark.svg">
  <img alt="jolt" src="assets/mark.svg" width="112">
</picture>

# jolt

**Native softspace runtime for full-precision open-weight models: unified dual-tier CPU+GPU Pass H coordinate fabric (Apple Silicon Metal and NVIDIA CUDA), native 40-layer `DeepSeek-V4.1-Flash` causal encoder-decoder operators, three-tier 40-byte capsule swarms (`0 B` bus logits, `0 B` external disk), live aquarius water-particle 3D UI, voice mode, and 1-click Telegram pairing.**

Run Jolt on **macOS (Apple Silicon Metal + MPS)**, **Linux (NVIDIA CUDA + cuBLAS)**, or **Windows** with zero forced scalar quantization and zero prebuilt binary installers.

## Quickstart (All Platforms)

### macOS & Linux

```sh
git clone https://github.com/colony-technology/jolt && cd jolt
./install.sh
```

Or build and run hardware verification gates directly:

```sh
make -C softspace all
make -C softspace fabrictest   # 4-mode Pass H fabric + vacuum involution + dual-tier split-pathway
make -C softspace dsv41test    # 40-layer DeepSeek-V4.1-Flash CED, Sinkhorn mHC, CSA2, MXFP4 MoE & Engram
make -C softspace swarmtest    # 64-agent 40-byte capsule swarm + on-chip chunked Nucleus-Gumbel-Max sampling
./softspace/jolt-softspace
```

### Windows (PowerShell)

```powershell
git clone https://github.com/colony-technology/jolt; cd jolt
.\install.ps1
```

Then open **`http://127.0.0.1:17660`** in your browser.

## What Runs Inside Jolt

- **Unified Dual-Tier Pass H Coordinate Fabric (`softspace/jolt_pass_h_fabric.h`, `softspace/jolt_softspace_abi.h`):** Stores and computes weights inside 16-byte normal-shell IEEE-754 coordinates with 17-bit algebraic parity and reversible XOR vacuum involution across Apple Silicon Metal, NVIDIA CUDA, and multi-core host slabs. Paired 2-particle cells execute in-register across four native modes (`BF16`, `FP8/UE8M0`, `MXFP4/UE8M0`, and `HOLO FWHT8`) and span `1 GiB` (`2^26`-particle) slabs across GPU VRAM and System RAM over a compact activation waist (`GET /v1/cavity/fabric`).
- **Native 40-Layer `DeepSeek-V4.1-Flash` Operator Suite (`softspace/jolt_dsv41_operators.h`, `softspace/jolt_dsv41_loader.py`):** Full Causal Encoder-Decoder topology (layers `0..1` SWA, `2..19` ratio-2 CSA2 encoder sources `{2, 8, 14}`, `20..39` ratio-1 decoder sharing global KV + candidate source `20` with Level-2 rescoring at `{20, 24, 28, 32, 36}`), 20-iteration Sinkhorn-Knopp 4-stream hyper-connections, YaRN interleaved RoPE, `attn_sink` sparse attention, 384-expert `sqrtsoftplus` + `noaux_tc` top-6 `MXFP4` routing with asymmetric clamped SwiGLU, and disjoint prime-bucket Engram conditional memory (`384,006,168` and `384,016,682` rows at layers `1` and `14`, `GET /v1/cavity/dsv41`).
- **Three-Tier 40-Byte Capsule Swarm (`softspace/jolt_metal_swarm.h`, `softspace/jolt_softspace_cuda.cu`, `softspace/jolt_dense_swarm.py`):** One resident Pass H weight manifold drives parallel specialist swarms over Cold Shared KV anchors and a recycled Hot Arena KV using `MPSMatrixMultiplication` on Apple Silicon Metal and `cublasGemmEx` Tensor Cores on NVIDIA CUDA, with 100% GPU-side associative chunked Nucleus-Gumbel-Max sampling (`pcie_logits_bytes = 0 B`, `GET /v1/cavity/swarm`, `POST /v1/swarm/stream`, and the **Swarm** toggle in the UI).
- **Direct Hugging Face → Particle Engine Folding (`0 B` External Disk):** Paste any Hugging Face URL (`https://huggingface.co/org/model`) or repo ID in the model bar. Jolt streams `Range` tensor slices straight into resident GPU Pass H slabs (`jolt_softspace_metal.mm` on macOS, `jolt_softspace_cuda.cu` on Linux NVIDIA, `jolt_softspace_cpu.py` portable fallback) without writing checkpoints to external disk.
- **Live Water-Version 3D Particle Field (`softspace/ui/index.html`):** Toroidal water/glass vessel over pure `#000000` OLED ground (`viewport-fit=cover`) reacting live over SSE (`/v1/events`) to `12` $D_{12}$ harmonic vessel energies, active `6/384` MoE routing, Engram Hilbert coordinates, memory writes, swarm waves, and voice amplitude.
- **Persistent 8-Tier `Ren` Structured Memory & 1-Click Telegram Bot:** Multi-thread SQLite persistence (`/v1/threads`), eight-tier `(100, 94, 42, 33, 23, 18, 7, 1)` 4-ary SHA-256 `Ren` Merkle roots with reversible cavity uncompute (`/v1/memory/uncompute`), and native Telegram pairing (`/v1/telegram/connect`, `softspace/jolt_ceo_telegram.py`).

## Benchmark & Fidelity Verification CLI

```sh
npm install
node bin/jolt.mjs bench --baseline 'node -e "console.log(4)"' --candidate 'node -e "console.log(4)"' --runs 5 --out examples/first.json
node bin/jolt.mjs verify examples/first.json
```

## Connected softspace Stack

- **softspace** (IETF `draft-lmtlssss-softspace-02` softspace & softerspace, Submission `173840`; archival `-00` Zenodo `10.5281/zenodo.24782017`): `https://github.com/colony-technology/softspace`
- **denserender** (native softspace 4K GPU render engine on Apple Metal and Rust `wgpu` Vulkan/Metal/DX12, `859x` faster than UE5): `https://github.com/colony-technology/denserender`
- **frac** (native bare-metal Linux on softspace built on Omarchy): `https://github.com/colony-technology/frac`
- **speedrunpapi** (local universal engine for building and verifying exact native softspace programs, `v0.8.0`): `https://github.com/colony-technology/speedrunpapi`
- **httpc** (uniform `4,096`-byte conjugate state transfer): `https://github.com/colony-technology/httpc`
- **pricklypair** (keyless physical checkpoint socket, live convenience endpoint `sign.colony.technology`): `https://github.com/colony-technology/pricklypair`
- **particleaccelerator** (native softspace GPU cavity engines, `641+ PH/s` Apple M1 Metal): `https://github.com/colony-technology/particleaccelerator`
- **minefield** (shared-state oscillator ring & autonomous Cloudflare edge node at `minefield.cloud`): `https://github.com/colony-technology/minefield`
- **aquarius** (Paper `2.2.0`, `290` Lean `4.35.0` proofs across `22` modules, DOI `10.5281/zenodo.24958314`): `https://github.com/aquariuslab/aquarius` · `https://github.com/aquariuslab/visualizer`

## License

Apache-2.0 (`LICENSE`). Copyright (c) 2026 colony.technology.
