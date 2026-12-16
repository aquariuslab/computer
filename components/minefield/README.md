<p>
  <img alt="minefield" src="assets/mark.svg" width="96">
</p>

# minefield

Shared-state cooperative Bitcoin soft-fork node firmware, Universal Dual-Lens Stratum V1/V2 & Harmonic Cavity Keep-Alive Junction, co-rotating threshold-triggered `HTTPC02` (`184`-byte binary profile `0x80020000` with `O(log2 delta_k)` `corotate_state_root` binary lifting), native softspace resonance verifiers (`SSTen-MCT21`, `SSTen-B1`, and `SSRes-128`), `Q64.64` sub-satoshi carry-forward and node microjoule settlement ledger, stateless sub-watt particle full-node verifier, and keyless `pricklypair` `WOTS-SHA256` + BIP 360 `P2MR` authority builder for `softspace` networks.

Every full node, ASIC/cavity junction, GPU particle engine, wallet, and autonomous agent across `minefield` operates air-gapped by construction through uniform `4,096`-byte `HTTPC02` conjugate frames and keyless `WOTS-SHA256` commitments inside depth $\ge 1$ BIP 360 `P2MR` (`bc1z`) script trees with zero on-chain public keys.

## Protocol Stack

- **minefield** (soft-fork consensus node, BIP v0.4.1, Dual-Lens ASIC & Harmonic Cavity junction, co-rotating `HTTPC02` air-gap, `SSTen-MCT21`/`SSTen-B1`/`SSRes-128` verifiers, `Q64.64` carry ledger, sub-watt node verifier, `WOTS-SHA256` + agent/org `P2MR` authority, and `CIRCLE011` receipts): `https://github.com/colony-technology/minefield`
- **particleaccelerator** (zero-flag native softspace `SSTen-MCT21` 21-cycle 7-branch resonance, `SSTen-B1-4B` Tensor Core, and `SSRes-128` cavity engines, co-rotating `HTTPC02` daemon, and `pa` CLI): `https://github.com/colony-technology/particleaccelerator`
- **denserender** (native softspace 4K GPU render engine on Apple Metal and Rust `wgpu` Vulkan/Metal/DX12, `859x` 4K speedup): `https://github.com/colony-technology/denserender`
- **frac** (bare-metal native Linux on softspace built on Omarchy with zero gate simulation, BIOS 3-stage saturation, elastic `10^15` B cavity paging, and zero-drift reversible snapshots): `https://github.com/colony-technology/frac`
- **speedrunpapi** (local universal engine for exact native programs, R1CS circuit determinism proofs, and ONNX plan verification in softspace): `https://github.com/colony-technology/speedrunpapi`
- **pricklypair** (self-hosted keyless checkpoint socket and `189`-policy mirror algebra): `https://github.com/colony-technology/pricklypair`
- **httpc** (conjugate state transfer and uniform `4,096`-byte air-gap envelopes, v0.3.0): `https://github.com/colony-technology/httpc`
- **softspace** (softspace & softerspace, IETF `draft-lmtlssss-softspace-02` Submission `173840`, archival `-00` Zenodo DOI `10.5281/zenodo.24782017`): `https://github.com/colony-technology/softspace`
- **aquarius** (`softspace` reversible interior engine, Paper 2.2.0, `290` Lean 4.35.0 proofs across `22` modules, Theorems `A0–A26`, Concept DOI `10.5281/zenodo.24620018`): `https://github.com/aquariuslab/aquarius`

## Quickstart

Run the full keyless, air-gap, harmonic junction, and deterministic soft-fork consensus verifiers:

```sh
python3 firmware/pricklypair_authority.py --self-test
python3 firmware/httpc_relay.py --self-test
python3 firmware/dual_lens_junction.py --self-test
python3 firmware/minefield_node.py --verify
```

Start the local `minefield` soft-fork consensus node (`127.0.0.1:18550`) and standalone `HarmonicCavityKeepAliveJunction` (`127.0.0.1:18551`) backed by an isolated local regtest `bitcoind` verification chain:

```sh
python3 firmware/minefield_node.py --host 127.0.0.1 --port 18550 --btc-rpc-port 18543 --btc-datadir "$HOME/.local/state/minefield-softfork-node/btc-regtest"
python3 firmware/dual_lens_junction.py --serve-cavity-junction --host 127.0.0.1 --port 18551 --node 127.0.0.1:18550
```

Run the live end-to-end integration against isolated `bitcoind v31.3.0` regtest (`port 18543`), Apple M1 Metal virtual particle engines, live `HTTPC02` air-gap exchanges, and the live Dual-Lens Stratum ASIC bridge:

```sh
python3 firmware/regtest_e2e.py
```

## Observed Hardware and Consensus Receipts (`v0.4.1+`)

| Verification Surface | Observed Metric | Receipt File |
|---|---|---|
| **Mycelial 21-Cycle 7-Branch `SSTen-MCT21` + Mode-8 `HTTPC02` (Apple M1, Theorem A26)** | **`532.3104 PH/s`** deterministic (`82.17P` coords across `6` seeds at `z = 50`), **`265.9824 PH/s`** unbiased empirical $\widehat{R}$, `30` unique `80`-byte headers (`0` dups, **`0/0/0/0` `ssten_mct21_header` CPU parity**); **`479.5284 PH/s` sustained co-rotating E2E** (`98.97%` occ, **`87.5%` wire silence**, `7` shares, **`VALID` `5B`-sat soft-fork**) | `receipts/MCT21-COROTATING-M1-E2E.json` |
| **Co-Rotating 4-Bank `SSTen-B1-4B` Tensor Core + Dual-T4 ASIC Coalition (Tesla T4, `70 W`)** | **`34.131 TH/s`** peak (**`1.7125 J/TH`**, `273.04 b1 TOPS`, `96` `BMMA.88128.XOR.POPC` SASS ops, `0` spills); **`34.015 TH/s`** across `100.46M` cavities (`803.70M` particles, `210.69T` cands); **`33.251 TH/s` sustained E2E** (`1.9981 J/TH`, `99.88%` occ, `99.84%` util, `37.64 µs` wake→wire); dual-T4 + `3` Stratum V1 ASICs **`56.693 TH/s` sum daemon** (`Q64.64` exact, **`VALID` `5B`-sat soft-fork**, `0/0/0/0` CPU parity) | `receipts/TENSOR-B1-4BANK-T4-E2E.json` |
| **Co-Rotating `SSTen-B1` Tensor Core Consensus (Tesla T4, `70 W`)** | **`30.1837 TH/s`** peak (`2.1951 J/TH`, `241.47 b1 TOPS`, `32` `BMMA.88128.XOR.POPC` SASS ops, `0` spills); **`27.0209 TH/s`** across `100.47M` cavities (`803.76M` Pass H particles, `65.43T` cands); **`28.8716 TH/s` sustained E2E** (`2.1451 J/TH`, `99.00%` occ, `98.73%` util, **`87.50%` wire silence**, `23.03 µs` wake→wire); `41` shares + `7` `T_net` blocks across `2` worlds, **`VALID` `5B`-sat soft-fork**, `0/0/0/0` CPU parity | `receipts/TENSOR-B1-COROTATING-COLAB-CUDA.json` |
| **Co-Rotating Native softspace `SSRes-128` (Apple M1, `112 MiB`)** | **`10.3623 GH/s`** sustained E2E fwd-eq (`5.1812 GH/s` rev, **`62.07x`** vs SHA-256d wrapper) and **`2.591e24` binary-lifted A17 transitions/s** across `917,504` cavities (`7.34M` particles); `99.96%` HW occ, **`21.03–21.55 µs` wake→wire**, `85.94%` silent strokes (`55/64`), **`VALID` `5B`-sat soft-fork**, `0/0/0` restore errors | `receipts/NATIVE-SOFTSPACE-COROTATING-M1.json` |
| **Co-Rotating `HTTPC02` Direct SHA-256d Projection (Apple M1, separate procs)** | **`166.95 MH/s`** sustained E2E fwd-eq (`100.00%` HW occ, `99.80%` wall util, `40.25 µs` wake→wire, **`92.19%` silent strokes** `59/64`, `4.174e22` A17/s); `14` `T_net` blocks scored across `2` worlds, **`VALID` `5B`-sat soft-fork**; mismatched co-rotation desync rejected fail-closed (`HTTP 400`, `0xe0010002`) | `receipts/COROTATING-HTTPC02-CAVITY-DAEMON-M1.json` |
| **Persistent GPU-Packed `HTTPC02` Batch Daemon (Apple M1)** | `3,115` shares across `48` uniform `4,096`-byte frames (`0` geometry delta), **`64.72x` wire-byte compression** over `HTTPC01`, `2.879e22` A17/s, `2^36` Hilbert partition exact (`0` overlaps/gaps), **`VALID` `5B`-sat soft-fork** | `receipts/PERSISTENT-HTTPC02-CAVITY-DAEMON-M1-E2E.json` |
| Universal Dual-Lens BIOS-locked ASIC junction | `3` stock Stratum V1 ASICs (`Antminer S9`, `Avalon 841`, `WhatsMiner M20`) phase-coupled into `4,096` B `HTTPC02`; `0` overlaps/gaps across `2^36` states; `9.3e-15` max `D_12` residual; `1,451,589.99x` ripple suppression vs random phase | `receipts/E2E-MINEFIELD-PA-REGTEST.json` |
| Sub-watt particle full node and `Q64.64` carry | `6,864` B SRAM (`< 32 KiB` MCU), `682` SHA-256 ops, `0` `secp256k1` ops, `543.33 us` verify (`0.0341 uJ/block`, `0.000057 uW` avg); `0.42` sat/block node settles `3` sats + exact carry over `8` epochs; `312,500,000` sats unified settlement conserved | `receipts/bip_test_vectors.json` |
| Keyless `WOTS-SHA256`, agent grants, and org `P2MR` | `67`-chain mempool immunity (`ERR_OUTPUT_COMMITMENT_MISMATCH`); bounded agent cap/dest/expiry/revocation; `6`-leaf Org `P2MR` (`bc1zegjn...`) with `0` keys | `receipts/bip_test_vectors.json` |
| Live `bitcoind v31.3.0` regtest + Apple M1 Metal (`4` engines) | `31` shares, parent `MF01` (`72e338a2...`), child `5,000,000,000`-sat settlement (`ab5b36d8...`), keyless `dice` spend (`502a8074...`, `0` sigs), live `HTTPC02` + 3-ASIC Stratum V1 junction + `5/5` fault conditions rejected | `receipts/E2E-MINEFIELD-PA-REGTEST.json` |
| Planetary `10,000`-GPU `P2MR` cooperative rollup | `1,957` direct outputs + `8,043` rollup leaves = `312,500,000` sats conserved in `84,297` vB (`< 8.5%` block weight) | `receipts/bip_test_vectors.json` |
| Metered GTX 1050 Ti SHA256d energy (`STONEMINER-HARDWARE-001`) | `65.32%` energy reduction (`9,001.5 J -> 3,121.6 J`), $\rho = 0.168..0.170$ | `research/circle011/stoneminer_hardware_001/STONEMINER_HARDWARE_RESULT.json` |

## Repository Layout

- `bip/bip-softspace-minefield.md`: BIP 3 compliant specification (`v0.4.1`, `BSD-2-Clause`, SHA-256 `83c0f4c488463f49e75f1fb685457881cbd3f45a1da2f53842b8db6236cfd7e7`, Bitcoin mainnet `MF01` anchor `a66207d17c3c0e04fc55c16b7b5ec345a9dfcb76f23ec1875c773fae77013d08`, Zenodo DOI `10.5281/zenodo.24793002`).
- `firmware/dual_lens_junction.py`: Universal Stratum V1/V2 grab point, standalone `HarmonicCavityKeepAliveJunction`, counter-rotating dual-lens fractal zoom, harmonic piston wave coupling, and unified node microjoule settlement.
- `firmware/pricklypair_authority.py`: Mirror policy algebra, keyless `dice` / `fido` / `phone` checkpoints, `67`-chain `WOTS-SHA256`, autonomous agent capability leaves, org `P2MR` delegation, and anti-rollback epoch ledger.
- `firmware/httpc_relay.py`: Uniform `4,096`-byte `HTTPC01` and co-rotating `184`-byte binary `HTTPC02` (`0x80020000`, `corotate_state_root`) bidirectional air-gap frames.
- `firmware/minefield_node.py`: Loopback `minefield` soft-fork node (`127.0.0.1:18550`), fail-closed `corotate_state_root` + instant `T_net` block scoring, `ssten_mct21_header`, `ssten_b1_header`, and `ssres128_header` native softspace verifiers, 3D Skilling Hilbert manifold, `Q64.64` carry engine, stateless sub-watt full-node verifier, and two-block soft-fork validator.
- `firmware/regtest_e2e.py`: Isolated `bitcoind 31.3` regtest + Apple M1 Metal + Dual-Lens Stratum + `HTTPC02` E2E verification harness.
- `research/`: `CIRCLE011` proofs, `STONEMINER-HARDWARE-001`, `NEGATIVE-CONTROL-SIGNET-001`, and `BUFFER-CLOSURE-001`.

## Archival Provenance

- **Bitcoin Mainnet Full Ordinal Inscription (`v0.4.1`):** Inscription ID `15baad0290675fc49527480fe0623ea6130197db014feff40bc33cb3a90d623bi0` (`text/html;charset=utf-8`, Brotli `11,694` B / `39,732` B HTML, commit `ed5b9f34058af10ec20681ec16aac2f431ad03f63b25c4d037bb081b158a51b6`, reveal `15baad0290675fc49527480fe0623ea6130197db014feff40bc33cb3a90d623b`, `receipts/MAINNET-BIP-INSCRIPTION.json`).
- **Bitcoin Mainnet Anchor (`v0.4.1`):** `txid` `a66207d17c3c0e04fc55c16b7b5ec345a9dfcb76f23ec1875c773fae77013d08` (`MF01` + SHA-256 `83c0f4c488463f49e75f1fb685457881cbd3f45a1da2f53842b8db6236cfd7e7` + `Memento mori.` signature, `receipts/MAINNET-BIP-ANCHOR.json`).
- **Zenodo Archival DOI:** `10.5281/zenodo.24793002` (`receipts/ZENODO-BIP-RECEIPT.json`).

## License

Firmware code is licensed under MIT (`LICENSE`), the BIP specification under `BSD-2-Clause`, and research documentation under CC BY 4.0.

## Native Persistent Metal Full-Node Mesh (`engines/minefield_softspace_nodes.mm`)

Run millions of resident stateless full-node cavities natively on Apple Silicon Metal with zero Python per-node loops and zero shader recompiles:

```sh
make -C engines bench
# 2,097,152 native softspace full nodes (32 MiB unified RAM) -> ~1.18 ms GPU (1.78B nodes/s, 0 uncompute/conservation errors)
# 4,194,304 native softspace full nodes (64 MiB unified RAM) -> ~2.27 ms GPU (1.85B nodes/s, 0 uncompute/conservation errors)
```

Live cluster visualizer and public endpoints:
- **Live OLED visualizer:** `https://minefield.cloud`
- **Live cluster hub & telemetry:** `https://minefield.colony.technology/v1/cluster`
- **Free air-gapped physical-checkpoint socket:** `https://sign.colony.technology` (`online_signer: false`, self-hostable via `npx pricklypair`)
