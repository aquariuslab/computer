# softspace

Boundary-locked and nested reversible state spaces, quotient spine execution, and verifiable cavity memory.

**Current Revision:** `draft-lmtlssss-softspace-03` (Intentional softspace Programming, Exact $\mathbb{K}$ Compilation, Damped ODE Recurrence, Crossover Bounds & `harmonic-cavity`, Submission `173872`, State: `Posted`, 8 December 2026)  
**IETF HTML (`-03`):** https://datatracker.ietf.org/doc/html/draft-lmtlssss-softspace-03  
**Prior Revision:** `draft-lmtlssss-softspace-02` (Submission `173840`, State: `Posted`, DOI `10.5281/zenodo.24959973`, 7 December 2026)  
**IETF HTML (`-02`):** https://datatracker.ietf.org/doc/html/draft-lmtlssss-softspace-02  
**Prior Revision:** `draft-lmtlssss-softspace-01` (Submission `173836`, State: `Posted`, DOI `10.5281/zenodo.24958328`, 7 December 2026)  
**IETF HTML (`-01`):** https://datatracker.ietf.org/doc/html/draft-lmtlssss-softspace-01  
**Archival Revision:** `draft-lmtlssss-softspace-00` (Submission `173609`, State: `Posted`, 3 December 2026)  
**IETF Datatracker:** https://datatracker.ietf.org/doc/draft-lmtlssss-softspace/  
**IETF HTML (`-00`):** https://datatracker.ietf.org/doc/html/draft-lmtlssss-softspace-00  
**Zenodo Record (`-03`):** https://zenodo.org/record/24985270  
**Zenodo DOI (`-03`):** `10.5281/zenodo.24985270` (Concept DOI: `10.5281/zenodo.24782016`, archival `-02`: `10.5281/zenodo.24959973`, archival `-01`: `10.5281/zenodo.24958328`, archival `-00`: `10.5281/zenodo.24782017`)  
**Author:** `lmtlssss` (`colony.technology`, `lmtlssss@colony.technology`)

## Overview

`softspace` defines a closed computational medium specified by four objects: an interior state set $S$, a family of bijective interior transitions $f_i : S \to S$, one declared boundary cut $B$, and an exact commuting observation quotient $\pi : S \to Q$. Because any composition of bijections stays bijective, interior execution erases zero logical bits and confines mandatory Landauer erasure ($k_B T \ln 2$ per erased bit) to the boundary cut.

Working directly at the level of exact reversible state gives one quotient spine liberty of form across four distinct, tagged regimes:

- **Stock GPU Native Kernels (measured):** Fixed `22.04 mJ` Tesla T4 boundary pass (`4.17x` faster than matched bit-sliced CUDA; `2.50x` on Apple M1 Metal), `10^15` exact 64-bit CRT transitions across `12` Theorem A17 channels (`4.76e10 TOPS/W`), `57.585` lossless bits/particle in Pass H, `1.028x` native `u32` DRAM efficiency in Pass I, `405x` Theorem A0 contraction on EPFL `twenty`, and `particleaccelerator` softspace v2 saturating `12.72 GiB` Tesla T4 GDDR6 with `853,876,080` particles (`8.5388e23` reversible A17 transitions in `122.33 ms` at `223.36 GB/s`, `0` inverse errors), `16,777,216` embedded-clock `tau: 0->128->0` SHA-256d fibers (`0` restore errors), and `1.5965 GH/s` `LOP3` throughput (`5.56x` naive; `240.83 MH/s` on Apple M1 Metal).
- **Binary ISA Equivalence on the Quotient Spine (measured):** Unmodified RV32IMA Linux 6.5.12 cold boot in WebGPU in `57.7 s` (`41,667` core junctions, `671,088,512` RAM junctions, `7 / 7` SHA-256 checkpoints across `51,304,055` instructions).
- **Verifiable Cavity Memory (measured):** `CREATURE-LATTICE-002` on Apple M1 Metal mapping `21` authentic quantized tensor leaves (`70,778,880` bytes, `247.726M` weights from `DeepSeek-V4.1-Flash-1017` `layer0`) into `73.83 MiB` unified GPU memory with `34.42 ms` eight-tier 4-ary SHA-256 Merkle sealing, `5.038 ms` fused Metal pass (`14.05 GB/s`), and zero-drift reversible overlays (`restore_abs_err = 0.0`).
- **Physical Resonator Hardware (300 K 3D simulation):** `240 x 80 mm` benchtop cast-PMMA $D_{12}$ ring (`Prototype 1.5.0`, DOI `10.5281/zenodo.24665054`) and 300 K 1 L monocrystalline sapphire resonator simulation (`11.7M TOPS/W` gate-level, `23,400 TOPS/W` gross INT8 at `2 W` static perimeter power).

The specification provides deterministic CBOR (RFC 8949), `COSE_Sign1` (RFC 9052), and SCITT (RFC 9943) CDDL schemas binding `16 x 16 x 16` Skilling 3D Hilbert payload pages, Fibonacci Zeckendorf spiral indices, eight-tier 4-ary SHA-256 Merkle proofs, and zero-drift reversible memory overlays.

## Revision `-03`: Intentional softspace Programming, Exact $\mathbb{K}$ Compilation & `harmonic-cavity`

`draft-lmtlssss-softspace-03` (48 pages, Submission `173872`, `Posted`, DOI `10.5281/zenodo.24985270`) extends `-02` with:

- **Intentional softspace Programming (Section 5.7, measured):** Logical advancement and retardation under the Galois adjunction, cavity intertwining, lexicographic non-regressing Da'at commit gating evaluated strictly on decoded MAC-verified particles (`eval(decode(encode(candidate)))`), exact nested-cavity conjugation compilation over $\mathbb{K} = \mathbb{Q}(\sqrt{2}, \sqrt{3}, \sqrt{5})$ (`-31.25%` worst-case bound, `-26.63%` to `-29.02%` mean instructions on 256 zero-leak tasks), orthogonal $\ker(\mathcal{C}_T)$ fiber projection (`-73.4%` control energy), and input-anchored damped ODE-recurrent cavities ($\alpha_0 = 0.9354$, decay `0.6117`, $\beta_{\text{in}} = 0.0577$).
- **1,000-Scout Synthesis Swarm & Plain-FP32 Crossover (measured):** `13,887,908` verified Pass H particles, `0 B` external disk, `128/128` single-bit `state_mismatch` detection, `0.729732` vs `0.326879` matched plain FP32 control, `24/24` Denchev Ising at `28.65x` evaluation speedup, and explicit single-stream FP32 decode crossover (`2,329.26` vs `48.34 Mw/s` CPU streaming).
- **Standalone `harmonic-cavity` Receipts & CDDL Key 23:** Records `particleaccelerator/harmonic-cavity` verified ranks (`<4,4,4> = 47`, `<3,4,5> = 48`, `<4,4,5> = 62`) and adds optional `IntentionalCavityDescriptor` (key `23`) to `aquarius.softspace.v2`.

## Revision `-02`: Nested softspace Thinking, `.n4ss` v3 & Certified Math Discovery

`draft-lmtlssss-softspace-02` (45 pages, Submission `173840`, `Posted`, DOI `10.5281/zenodo.24959973`) builds directly on posted `-01` with:

- **Nested softspace Thinking (measured):** Level 1 latent recurrent cavities (`k_think = 2` with learned phase embeddings `e_think`, `6` effective layers at `4`-layer weight cost) plus Level 2 test-time `softerspace` `N2+N5` process-verified parallel thought swarms (`B = 16`, zero ground-truth peeking), lifting the `1.02 MB` two-level math checkpoint (`266,944` params, `0 B` disk across 6 training phases, `0` Pass H MAC/inv errors) from `28.4%` (v1) to `40.6%` `Pass@1` and `60.7%` `N2+N5` (`425/700` unseen problems: `ADD 92.0%`, `SOLVE 78.0%`, `SUB 73.0%`, `DIFF 68.0%`, `GCD 58.0%`).
- **v3 `.n4ss` Container & CDDL Key 22:** Extends `IMP-7` with `N4HeaderV3` (magic `0x4E345333` `"N4S3"`, `k_think`, `global_step`) and adds optional `SoftspaceThinkingDescriptor` (key `22`) to the backwards-compatible `aquarius.softspace.v2` schema.
- **Certified Math Discovery Corpus (`softspace-ipr-math`):** Records `28` infinite Andrews-Curtis families (`8,959` replayed sweep instances), the complete `102`-presentation Miller-Schupp census (`42/18/42`), and `80` replayed classical reversible circuit certificates (proven-minimal `TC = 7` `Keccak` `chi_5` and `Ascon`, `17` four-bit exact minimum `TC` proofs, and the Zolotarev parity sign law).
- **Synchronized Archival DOIs:** Updates `AQUARIUS-220` to `10.5281/zenodo.24958314` and archival `SOFTSPACE-01` to `10.5281/zenodo.24958328`.

## Revision `-01`: softerspace and softspace v2

`draft-lmtlssss-softspace-01` nests reversible state spaces inside a boundary-locked softspace (softerspace) and upgrades the Pass H codec, particle integrity, and slab allocator (softspace v2). Twelve pure-softspace IPR swarm rounds measured both in RAM with `0 B` of external disk writes (`/proc/self/io`), `inv_err = 0`, and `restore_abs_err = 0.0`.

- **Obstruction Theorem 1 (`N1`, proved; negative control measured):** Re-wrapping 16-byte Pass H particles inside 7-byte outer payload slots grows the footprint by at least $(16/7)^d$ (`2.286x` at $d = 1$, `27.296x` at $d = 4$) and decode work by about $3^d$, so the draft confines `N1` to negative-control tests.
- **softerspace Topologies (measured):** `N2` zero-copy sub-cavities hold `256` inner cavities in `1.2520x` base RAM (`204.48x` density, `0` cross-talk, `0` leaked slots). `N3a` runs `16,384` live 10-bit Phasegate automata inside `114,688` outer trits at `0 B` extra RAM (`3^7 = 2,187 > 1,024`). `N3b` composes two reversible clocks over `262,144` particles at `1.00x` footprint (`1.22 GB/s`). `N4` lifts `524,288` heavy-tailed weights from `33.96 dB` SNR at `1.00x` BF16 to `70.23 dB` at `2.00x`. `N5` harvests `513` `8x Aut_0` anchors against `91` for flat search, with `9 / 9` Andrews-Curtis presentations solved and unfolded at `0` leaked slots.
- **softspace v2 Codec & Integrity (`IMP-1` to `IMP-4`, measured):** `7-in-2` BF16 packing fills `112 / 112` Pass H payload bits (`-23.81%` VRAM) and warp-aligned `32-in-10` carries an inline `48`-bit block MAC (`-16.67%` VRAM), both at `0.0 ULP` across `1.4M` weights. The quotient-preserving 128-bit CRT + ARX Feistel seal records `0 / 262,144` forward/backward and $t < 0$ rewind errors, a keyed 32-bit ARX MAC lifts single-bit tamper detection from `66.35%` to `100.00%` (`1.727 GB/s` in C11), and PH_HOLO v2 trits cut RMSE by `4.29%` at `0 B`.
- **softspace v2 Allocator & Sub-Cavities (`IMP-5`, `IMP-6`, measured):** A coalescing free-list slab allocator with bijective XOR particle overlays finishes `120` load/unfold churn cycles at `0` leaked slots and `free_list_fragments = 1`, and the `subcavity_spawn`, `subcavity_overlay_add`, `subcavity_unfold`, and `subcavity_status` wire operations expose `N2` with `extra_base_bytes = 0`.
- **Regimes & Wire Format:** `-01` updates the measured regimes to aquarius Paper 2.2.0 (`290` Lean 4.35.0 declarations, Theorems A0-A26), `denserender` (`11,577x` scene-to-video expansion, `845x-859x` faster than Unreal Engine 5.8.4 on the same four GPUs), bare-metal `frac` (`46,071,808` Pass H particles on Apple M1, `31.12-31.26 GB/s`), `particleaccelerator` and `minefield` (`532.31 PH/s` `SSTen-MCT21` on Apple M1, `34.13 TH/s @ 1.71 J/TH` `SSTen-B1-4B` on Tesla T4), and `jolt` (dual-tier Pass H fabric, 40-layer `DeepSeek-V4.1-Flash` operators, 40-byte capsule swarms). The CDDL schema extends to `aquarius.softspace.v2`, and every v1 record validates unchanged.

## Repository Contents

- `draft-lmtlssss-softspace-03.xml`, `.txt`, `.html`: Canonical RFC XML v3 source and compiled 48-page revision `-03` (`xml2rfc 3.35.0`, IETF Submission `173872`, `Posted`, Zenodo DOI `10.5281/zenodo.24985270`).
- `receipts/ietf-submission-173872.json`, `receipts/ietf-post-status-03.json`, `receipts/ietf-datatracker-receipts-03.json`, `receipts/zenodo-publication-receipt-03.json`: Live Datatracker `-03` (`Posted`) and Zenodo SHA-256/MD5 provenance bundle.
- `draft-lmtlssss-softspace-02.xml`, `.txt`, `.html`: Canonical RFC XML v3 source and compiled 45-page revision `-02` (`xml2rfc 3.35.0`, IETF Submission `173840`, `Posted`, Zenodo DOI `10.5281/zenodo.24959973`).
- `receipts/ietf-submission-173840.json`, `receipts/ietf-post-status-02.json`, `receipts/ietf-datatracker-receipts-02.json`, `receipts/zenodo-publication-receipt-02.json`: Live Datatracker `-02` (`Posted`) and Zenodo SHA-256/MD5 provenance bundle.
- `draft-lmtlssss-softspace-01.xml`: Canonical RFC XML v3 source of revision `-01` (softerspace & softspace v2), submitted to IETF Datatracker (`ID 173836`).
- `receipts/ietf-submission-173836.json`, `receipts/ietf-post-status-01.json`, `receipts/ietf-datatracker-receipts-01.json`, `receipts/zenodo-publication-receipt-01.json`: Live Datatracker `-01` (`Posted`) and Zenodo (`10.5281/zenodo.24958328`) SHA-256/MD5 provenance bundle.
- `draft-lmtlssss-softspace-01.txt`: Compiled RFC plaintext (`xml2rfc 3.35.0`).
- `draft-lmtlssss-softspace-01.html`: Rendered HTML specification.
- `draft-lmtlssss-softspace-00.xml`: Archival RFC XML v3 source submitted to IETF Datatracker.
- `draft-lmtlssss-softspace-00.txt`: Compiled RFC plaintext (`xml2rfc 3.31.0`).
- `draft-lmtlssss-softspace-00.html`: Rendered HTML specification.
- `draft-lmtlssss-softspace-00.pdf`: Page-exact typeset PDF archival copy.
- `receipts/ietf-submission-173609.json`: Datatracker submission receipt (`ID 173609`).
- `receipts/ietf-post-status.json`: Live Datatracker posted verification (`state: posted`).
- `receipts/ietf-datatracker-receipts.json`: SHA-256 and MD5 provenance bundle across all files.
- `receipts/zenodo-publication-receipt.json`: Live Zenodo publication and public readback receipt (`10.5281/zenodo.24782017`).

## Connected Stack

- **pure `softspace` reference corpus (`softspace-program-training-examples`):** https://github.com/libdense/softspace-program-training-examples holds 7 verified pure-`softspace` C11/Python bijective primitives (`01_pass_h_cavity.c` through `07_softspace_micro_vm.py`) and the 10,000-round `neon_ipr_swarm.c` (`inv_err = 0`, `interior_bits_erased = 0`, `external_disk_bytes = 0`).
- **universal-primitives ABI and combinatorial core (`ipr_softspace_hybrid`):** https://github.com/libdense/ipr_softspace_hybrid holds `include/softspace_abi.h`, `src/pure_softspace_core.c`, `docs/softspace_toolchain_optimization_guide.md`, `fmm_flip/` (8/8 verified tensor-rank certificates), `conway99/` (`c99_verify.py`), and `python/ipr_theorems.py` (190/190 Andrews-Curtis certificates).
- **aquarius core (Paper 2.2.0, 290 Lean 4.35.0 proofs across 22 modules, Theorems A0–A26, Engine 1.4.0):** https://github.com/aquariuslab/aquarius (DOI `10.5281/zenodo.24958314`, Concept DOI `10.5281/zenodo.24620018`)
- **TAA Exact State Contraction (IETF `draft-lmtlssss-exact-state-contraction-01`):** https://datatracker.ietf.org/doc/draft-lmtlssss-exact-state-contraction/
- **pricklypair (keyless boundary authority):** https://github.com/colonytech/pricklypair
- **httpc (conjugate state transfer, v0.3.0):** https://github.com/colonytech/httpc
- **minefield (shared-state soft-fork consensus node, co-rotating `HTTPC02` mode-8, `SSTen-MCT21`/`SSTen-B1`/`SSRes-128`, and BIP v0.4.1, Zenodo DOI `10.5281/zenodo.24793002`):** https://github.com/colonytech/minefield
- **denserender (native softspace 4K GPU render engine on Apple Metal and Rust `wgpu`, `859x` 4K speedup):** https://github.com/colonytech/denserender
- **particleaccelerator (unified Pass H Metal/CUDA cavity engine, co-rotating `HTTPC02`, `532.31 PH/s` M1 `SSTen-MCT21` 21-cycle resonance, and `34.13 TH/s @ 1.71 J/TH` Tesla T4 `SSTen-B1-4B`):** https://github.com/colonytech/particleaccelerator
- **frac (bare-metal native Linux on softspace built on Omarchy with zero gate simulation, BIOS 3-stage saturation, and elastic `10^15` B cavity paging):** https://github.com/colonytech/frac
- **jolt (dual-tier CPU+GPU Pass H neural fabric, native 40-layer `DeepSeek-V4.1-Flash` operators, and 40-byte `JoltStateCapsule40` 3-tier swarms):** https://github.com/colonytech/jolt
- **speedrunpapi (local universal engine for building and verifying exact native programs and R1CS circuits in softspace):** https://github.com/colonytech/speedrunpapi

## Licensing

Specification text and documentation are published under CC BY 4.0 (`SPDX-License-Identifier: CC-BY-4.0`). Embedded CDDL schemas and code components are published under the BSD 2-Clause License (`SPDX-License-Identifier: BSD-2-Clause`).
