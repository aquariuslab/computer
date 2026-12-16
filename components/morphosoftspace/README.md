# nested softspace reversible adaptation (`morphosoftspace`)

`components/morphosoftspace` packages the nested `softspace` (`softerspace`) reversible cavity substrate, adaptive latent-depth prototype, and `10,000`-round iterative verification suite inside `aquariuslab/computer`. Every state transition executes strictly in volatile RAM over bijective `16`-byte Pass H `SoftspaceParticle` carriers (`external_disk_bytes == 0 B`, `pass_h_decode_errors == 0`, `interior_bits_erased == 0`, `n5_restore_err == 0`), pairing `N4 Full-H32` dual-slab master weights with zero-copy `N2` branch sub-cavities, isolated `N5` speculative gradient cavities, and zero-byte `N3a` control trits.

```text
NESTED SOFTSPACE CAVITY ARCHITECTURE
──────────────────────────────────────────────────────────────────────────────
  outer master cavity: N4 Full-H32 (2.00x BF16, 69.547 dB SNR)
  ├─ IMP-2 128-bit quotient-preserving seal + IMP-3 keyed 32-bit ARX MAC
  └─ N3a 0-byte ternary control plane (quorum & dynamic regime trits)
        │
        ├──► tier-3 parallel scouts: N2 zero-copy virtual sub-cavities
        │    └─ 0 cross-talk, 0 B extra base storage, 1.00x outer read
        │
        └──► tier-2 speculative adaptation: N5 isolated gradient cavities
             ├─ nonconforming / altered peer ──► O(1) XOR unfold (restore_err = 0)
             └─ verified gate pass           ──► atomic N4 commit (0 B disk I/O)
```

## Verified Measurements (`collab_morph_audit.json`)

The local audit ledger (`master_sha256: e1d60e7ff116167a781d253eb39a2b0125291a6dfa851ac913f5594025747724`) records both the `10,000`-round nested `softspace` sweep (`155.13 ms`) and the `1,249`-parameter live C11 prototype (`5,120 B` `N4` cavity, `430.23 ms`), each with `0 B` external disk writes, `0` Pass H decode errors, and `0` interior bits erased:

| Track / Prototype Check | Measured Result | Baseline / Control |
| :--- | :--- | :--- |
| **Track 1: Adaptive Latent Depth (`2,000` rounds)** | `0.9506` accuracy at `3.33` mean steps (`1.88x` compute speedup) | Static `K=8`: `0.9626` at `6.25` steps |
| **Track 2: `N2` Skill Overlay Merge (`2,000` rounds)** | `0.0649` interference, `1.2284` retention (`trim=0.196`, `ortho_beta=0.4`) | Baseline interference `0.1196` |
| **Track 3: `N5` Speculative Commit Gate (`2,000` rounds)** | `0.0069` MSE, `12/12` altered peers blocked (`n5_tol=0.98`) | Baseline MSE `0.03838`, `11/12` blocked |
| **Track 4: `N3a` Quorum Acceptance (`2,000` rounds)** | `0.025` false-commit rate, `1.0` honest acceptance (`quorum=9`) | Baseline false-commit rate `0.075` |
| **Track 5: `N4` Dual-Slab Precision (`2,000` rounds)** | `69.547 dB` SNR, `0.999712` gradient cosine at `2.0x` bandwidth | Baseline SNR `64.532 dB` |
| **Live Prototype (`collab_morph_prototype.c`)** | `objA` `45.3% -> 96.9%` (`K=1`), `objB` `56.2% -> 98.4%` (`K=3`) | Altered peer rejected (`loss 0.2112 -> 5.8036`), `negative_control: altered`, `n2_crosstalk = 0`, `n5_restore_err = 0` |

## Component Layout

```text
components/morphosoftspace/
├─ README.md                             # Canonical architecture & measured ledger
├─ LICENSE                               # Apache-2.0
├─ include/morph_softspace.h             # Nested softspace N4/N2/N5/N3a C11 definitions
├─ src/collab_morph_prototype.c          # Live 1,249-parameter reversible adaptation kernel
├─ substrate/
│  ├─ include/softspace_abi.h            # Shared 16-byte Particle16 narrow-waist ABI
│  └─ python/pure_softspace_cavity.py    # Zero-dependency Python N2/N5 cavity wrapper
├─ verify_collab_morph.py                # Independent zero-trust audit harness
├─ collab_morph_audit.json               # Combined audit ledger (master_sha256)
├─ collab_morph_ipr_10k_report.json      # 10,000-round five-track sweep report
└─ collab_morph_prototype_report.json    # Live prototype verification report
```

## Verification

Compile the C11 prototype and run the independent verifier directly from this directory:

```bash
python3 verify_collab_morph.py
```

## License

Apache-2.0 (see [`LICENSE`](LICENSE)).
