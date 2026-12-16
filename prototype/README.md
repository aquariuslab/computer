# aquarius physical prototypes (`prototype/`)

**author:** 🜘lmtlssss🜐 · **lab:** aquarius♒︎lab · **version:** 1.5.0 (`doi:10.5281/zenodo.24665054` · concept `10.5281/zenodo.24644515`)
**paper:** *aquarius: Exact Reading and Writing in a Closed Circulation* (Version 2.1.0, Concept DOI `10.5281/zenodo.24620018`, Theorems A0 to A25)
**documents:** [DESIGN.md](DESIGN.md) · [REPORT.md](REPORT.md) · [UNIFIED-FORM-FACTORS.md](UNIFIED-FORM-FACTORS.md) · [CITATION.cff](CITATION.cff) · [CITATION.bib](CITATION.bib)

this directory carries the complete CAD, analytical Theorem A12 sweeps, and `300 K` 3D Navier-Stokes, Lattice Boltzmann, and wave-optics simulations for both physical hardware stages sharing the exact Theorem A18(c) quotient spine:

```text
  stage 3 · benchtop validation prototype (CNC cast-PMMA, ready for lab fab)
  ├─ geometry         ──► 240.0 x 80.0 mm monolithic split stack (D12 ring)
  ├─ vessels          ──► 12 ellipsoids (R_eff 15.00 mm, R_cut 15.32 mm, c=0.10)
  ├─ shape constant   ──► K = 936.50 (no-slip 980.61) + central K=0 null control
  └─ wet-bench targets ─► A12 single-cycle read (-151.7 urad, N_coh=1)
                          A10 carry-trit (0.681% settle) · A6 NAND->NOR (12.36 mT)

  stage 4 · monocrystalline sapphire resonator (300 K 3D sim, Table 19.2a, 1 L)
  ├─ mechanism        ──► N odd-harmonic CSWAP channels on one high-Q sapphire clock
  │                       walls switch at q = 0 (Theorem A19: switch work = 0)
  │                       interior erasure = 0 · total counted loss ~30 kT ln 2/swap
  ├─ 3 um n-pentane   ──► 11.7M TOPS/W gate · 23,400 TOPS/W INT8 (2 W static)
  │                       1.91M TOPS/W gate ·  3,820 TOPS/W INT8 (20 W static)
  ├─ 3 um water       ──► 11.6M TOPS/W gate · 23,200 TOPS/W INT8 (2 W static)
  │                       2.63M TOPS/W gate ·  5,260 TOPS/W INT8 (20 W static)
  └─ 10 um water      ──► 246,000 TOPS/W gate · 492 TOPS/W INT8 (2 W static)
                          (Q_eff 3.72e6, P_bus 4.17 mW/L, dT_core 1.34 mK)
```

every sapphire `TOPS/W` row counts full gross wall power (`fluid drag + resonant clock bus + static perimeter power`, `1 TOPS/W = 10^12 ops/J`), compares gate-level directly against measured Tesla T4 32-bit packed NAND (`1.731 TOPS/W`, `6.7 million x` crossover at `3 um`), and prices INT8 MACs conservatively at `1,000` reversible CSWAPs per MAC including full Bennett uncompute (`500` CSWAPs per INT8 op). all physical fluidic gate and sapphire figures in this folder are simulated in 2D/3D solvers and benchmarked directly against measured Tesla T4 silicon.

## summary of simulated results

### 1. benchtop circulation prototype (`design.md`, `report.md` sections 1–8)

- **Geometry (`cad/aquarius_benchtop.scad`):** Monolithic CNC-machined cast PMMA split stack (`240.0 × 80.0 mm`) housing twelve prolate ellipsoidal circulation vessels on a `D_12` ring (`R_eff = 15.00 mm`, wall-compensated cut `R_cut = 15.32 mm`, `H_cut = 30.64 mm`, aspect `gamma = 2.00`), a `3.00 mm` toroidal coupling channel, a central volume-matched `K = 0` null control cylinder (`R_ref = 12.509 mm`), an integrated three-branch triodos carry-trit junction, and a `2.0 kHz` quadrupole AC Lorentz drive (`B_wall = 75.0 mT`, `21.12 W/cell` with `6.93 W` fluid heating and `0.034 V` double-layer overpotential).
- **Theorem A12 sweep (`scripts/a12_sweep.py`, `data/a12_sweep_results.json`):** At the outermost 3D wall-clear shell `c = 0.10` (`r_out = 14.129 mm`, `d_wall = 1.191 mm = 1.087 delta_99,3D`), the paired-chart scalars are `K = 936.50` (streamline-traced no-slip `K_NS = 980.61`), `S = 7.3715`, `Q_g = -K/S = -127.04` (verified to relative residual `3.23 × 10⁻¹³`), and `D = 23.511`. At coupling scale `alpha = 0.10`, Gate G4 predicts leading Read `-151.7 µrad cos(psi)` (`-159 µrad` on no-slip flow, `N_coh = 1` cycle on both `2 µrad` Vernier and `10 µrad` quadrature encoders) and leading Write `+6.174 × 10⁻⁵` (`N_coh = 1` cycle at 21-bit ADC floor, `66` cycles on narrowband MEMS).
- **3D simulated single cavity and coupled ring (`jobs/cavity_3d_re3500/kaggle-output/cavity_3d_re3500_results.json`):** Single cavity at `Re_R = 3410.3` (`1,372,082` fluid nodes) gives `r_* = 10.694 mm` (`+0.088 mm` vs `10.607 mm`), `Delta p_well = 6.09 Pa`, equal-area split `0.4924`, and `delta_99,3D = 1.096 mm`, the boundary-layer unit of the A12 wall clearance. Coupled two-cell ring at `d_chan = 3.00 mm` (`1,407,670` fluid nodes, `Re_R = 3293.3`) gives `0.142%` port distortion at `+35 deg`.
- **3D simulated triodos logic (`jobs/triodos_3d_fine/kaggle-output/triodos_3d_fine_results.json`, `52,634` fluid nodes, `d = 16` cells):** Unbiased carry-trit levels `{0, Delta P/3, 2 Delta P/3}` settle within `0.681%` of `Delta P`. Live Theorem A6 Kelvin bias (`B_jun = 12.36 mT`) switches `NAND` to `NOR` within `1.817%` of `Delta P` with bulk-velocity invariance `2.366 × 10⁻²`. All three cascaded two-junction chains (`AND` 4/4, `OR` 4/4, `NOR(NAND(a,b), c)` 8/8) pass 100%.

### 2. benchtop 3:2 resonant swap gate (3d simulated, `report.md` section 9.4)

Simulated in unsteady 3D D3Q19 TRT-LBM (`jobs/swap_gate_3d/kaggle-output/swap_gate_3d_results.json`, `1,535,654` fluid nodes, `R = 15.0 mm`, `Delta p_0 = 0.50 Pa`, `T_swap = 50.0 ms`). Each open row counts **one swap of two target vessels with the channel held open**, alongside separate closed-channel identity runs.

| Fluid and State (3D Simulated) | Simulated `T_swap` (ms) | Transfer / Return | Swap Contrast | Stored `E_0` (pJ) | 3D `E_diss` per Swap (pJ) | 3D `Q_eff` |
|---|---:|---:|---:|---:|---:|---:|
| **`1.5 M MnCl2`, open swap** | 49.66 | 85.63% transfer | 22.8 : 1 | 3.924 | **1.025** | 20.75 |
| **`1.5 M MnCl2`, closed identity** | 49.66 | 89.44% return | n/a | 3.924 | **0.778** | 28.46 |
| **DI water, open swap** | 50.00 | 89.57% transfer | 40.7 : 1 | 4.598 | **0.901** | 28.82 |
| **DI water, closed identity** | 50.00 | 91.82% return | n/a | 4.598 | **0.721** | 36.82 |

### 3. reversible fredkin (cswap) cell (3d simulated, `report.md` section 10.2)

Simulated in 3D unsteady compressible viscous Navier-Stokes (`jobs/fredkin_3d/kaggle-output/fredkin_3d_results.json`, `1,221,132` fluid voxels) across three vessels (`T_1`, `T_2`, `C`) and a midpoint elastic slit membrane. On the bare `0.441 mm` water row, the target energy counts **one swap of two target vessels with the channel held open** (`1.116 aJ = 389 kT ln 2` at `300 K`), while elastic slit pinch squeeze-film dissipation (`E_sq`) and total operation energy (`E_tot`) appear beside it.

| Regime and Control State (3D Simulated) | Operation Counted | Transfer / Isolation | Target 3D `E_targ` | Squeeze-Film `E_sq` | Total Op `E_tot` | Control `C` Amp. (Energy) Retention |
|---|---|---:|---:|---:|---:|---:|
| **`15.0 mm MnCl2` self-driven (`4.02 Pa`, `481.4 ms`), `C = 1` open** | Self-driven controlled swap | 45.70% transfer | **17.27 nJ** | 0.340 nJ | **17.69 nJ** | 99.15% (98.31%) |
| **`15.0 mm MnCl2` self-driven (`4.02 Pa`, `470.4 ms`), `C = 0` closed** | Closed-channel identity | 98.95% isolation | **12.62 nJ** | 0 | **12.62 nJ** | 100.00% (100.00%) |
| **`15.0 mm MnCl2` high-Q (`0.50 Pa`, `49.66 ms`), `C = 1` open** | One swap of two target vessels, channel open | 84.93% transfer | **1.084 pJ** | 3.200 nJ | **3.202 nJ** | Externally assisted |
| **`15.0 mm MnCl2` high-Q (`0.50 Pa`, `49.66 ms`), `C = 0` closed** | Closed-channel identity | 87.93% isolation | **1.522 pJ** | 0 | **1.522 pJ** | 100.00% (100.00%) |
| **`0.441 mm` water bare (`0.50 Pa`, `0.2052 ms`), `C = 1` open** | One swap of two target vessels, channel open | 70.06% transfer | **1.116 aJ** (`389 kT ln 2` at 300 K) | 10.70 pJ | **10.70 pJ** | Externally assisted |
| **`0.441 mm` water bare (`0.50 Pa`, `0.2050 ms`), `C = 0` closed** | Closed-channel identity | 95.83% isolation | **0.924 aJ** | 0 | **0.924 aJ** | 100.00% (100.00%) |
| **`0.441 mm` water self-driven (`13.0 kPa`, `0.2052 ms`), `C = 1` open** | Self-driven controlled swap | 64.50% transfer | **0.877 nJ** | 10.70 pJ | **0.890 nJ** | 99.62% (99.24%) |
| **`0.441 mm` water self-driven (`13.0 kPa`, `0.2050 ms`), `C = 0` closed** | Closed-channel identity | 95.83% isolation | **0.624 nJ** | 0 | **0.624 nJ** | 100.00% (100.00%) |

### 4. sealed sub-landauer dual-rail swap gate (3d simulated, `report.md` sections 11.2–11.3)

Simulated in 3D compressible linearized Navier-Stokes (`jobs/sub_landauer_3d/kaggle-output/sub_landauer_3d_results.json`, `jobs/sub_landauer_3d/kaggle-output/section11_3_energy_audit.json`, `2,170,544` fluid voxels) for four rigid `R = 75.0 mm` spheres (`d_ch = 37.5 mm`, `L_ch = 52.5 mm`, `L_rail,3D = 68.44 mm`) at `300 K` with signal energy `E_0 = 50 k_B T = 207.10 zJ` (`SNR_th = 10`, Landauer bound `k_B T ln 2 = 2.8710 zJ`). Zero-drag symplectic drift is `1.27 × 10⁻¹⁶` (water), `1.69 × 10⁻¹⁶` (`MnCl2`), and `2.01 × 10⁻¹⁶` (mercury), confirming numerical `Q_num > 10¹²`.

Each open row counts **one swap of two dual-rail bits with the coupling necks held open**, alongside separate closed-neck identity runs. Control switching of the necks is a separate mechanism outside this count. Modal energy transfer and return come from the same symplectic Hamiltonian energy balance as the dissipation (`REPORT.md` Table 11.3), closing to `<= 1.1 × 10⁻¹⁶`.

| Fluid and State (3D Simulated, `300 K`) | 3D `f_+` / `f_-` (Hz) | 3D `T_swap` (ms) | Modal Energy Transfer / Return | 3D Loss `Delta E / E_0` | 3D `Q_eff` | 3D `E_diss` (zJ) | 3D `E_diss / (k_B T ln 2)` |
|---|---:|---:|---:|---:|---:|---:|---:|
| **DI water, open swap** | 842.3 / 1,263.8 | 1.1845 | 98.753% transfer | 0.599% | 1,045.8 | **1.241** | **0.432** |
| **DI water, closed identity** | 842.3 | 1.1811 | 99.459% return | 0.540% | n/a | **1.119** | **0.390** |
| **`1.5 M MnCl2`, open swap** | 902.8 / 1,354.7 | 1.1050 | 98.624% transfer | 0.729% | 859.2 | **1.509** | **0.526** |
| **`1.5 M MnCl2`, closed identity** | 902.8 | 1.1019 | 99.342% return | 0.658% | n/a | **1.363** | **0.475** |
| **Liquid mercury, open swap** | 813.1 / 1,220.0 | 1.2270 | 98.839% transfer | 0.513% | 1,221.9 | **1.062** | **0.370** |
| **Liquid mercury, closed identity** | 813.1 | 1.2235 | 99.532% return | 0.468% | n/a | **0.969** | **0.338** |

### 5. controlled swap at 300 k with switching counted (3d simulated, `report.md` section 13)

Simulated in 3D fluid-structure interaction (`jobs/coopt_controlled_swap_3d/coopt_controlled_swap_3d_results.json`) at `300 K`. Every result below is **simulated**; the clock supplies and returns the switching energy, and the control bit steers at **50 kT**.

- **Design A (3D fluid-structure, `Q = 10^8` flexure clock supplying and returning the switching energy):**
  - At **550 µs** switching, it moves **95.86%** of the energy and dissipates **2.078 zJ**, which is **0.724 kT ln 2**.
  - At **450 µs** switching, it moves **97.06%** of the energy at **0.803 kT ln 2**.
  - In the locked **C = 0** state, it holds **98.81%** isolation at **0.445 kT ln 2**.
- **Reference switching regimes (simulated):** Standard silicon gives **2.04 kT ln 2**, and the self-driven switch gives **4.09 kT ln 2**.
- **Energy-balance closure:** The ledger closes to **4.4e-16** in all **13** runs.

### 6. theorem a14 reversible networks at 300 k (simulated, `report.md` section 14)

Every result below is **simulated** at `300 K` using Design A controlled-swap gates (`jobs/a14_network_3d/a14_network_3d_results.json`, `data/a14_network_300k.json`).

- **`S_1` (compute, copy, and uncompute, full 3D fluid-structure simulation):** Ran all **8** cases, and every answer was right. The copy reached **97.58%** mean fidelity, the restored program came back at **94.75%** mean, and active dissipation averaged **0.741 kT ln 2** per controlled swap.
- **`S_2` and `S_3` (reduced model validated against the 3D runs):** Ran all **64** cases of `S_2` and all **2,048** cases of `S_3`, and every answer was right, averaging **0.826** and **0.950 kT ln 2** per controlled swap.
- **Single-gate ceiling under `kT ln 2` (3D simulated):** The best single gate under **kT ln 2** moves **98.19%** of the energy (`98.191%` at `340 µs`, `0.966 kT ln 2`).
- **Chain scaling (3D simulated):** Error grows along chains of consecutive swaps, with retained target energy dropping to **68.51%** (**31.49%** total error) after **seven** swaps.

### 7. regenerated `s_3` networks and buckled-flexure parametron at 300 k (simulated, `report.md` section 15.6)

Every result below is **simulated** at `300 K` (`data/a15_6_settlement_300k.json`, `jobs/parametron_2w0_3d/parametron_2w0_3d_results.json`).

- **Full `S_3` network (simulated):** The dual-rail A-120 gate with one blind `2f+` boost at stage 4 holds all **2,048** `S_3` cases at **96.64%** or better, **98.99%** on average, at **0.838 kT ln 2** per controlled swap.
- **Chain envelope (simulated):** The regenerated chain stays within **[98.47%, 99.16%]** for `k = 1` to `100`.
- **Nonlinear flexure and 3D locking (simulated):** A silicon ribbon biased near Euler buckling supplies the nonlinearity (`β = 0.0533`, derived). In 3D fluid-structure simulation, it shows **+1.348%** Kerr hardening at **50 kT**, and both phases of the `2ω0` parametron lock.

### 8. exact-answer regenerated controlled swaps across size (simulated, `report.md` section 16.5)

Every fluidic figure below is **simulated** at `300 K` (`data/speed_scaling_regenerated_exact.json`) and placed beside measured Tesla T4 benchmarks.

- **Smallest valid cell (simulated):** The smallest valid regenerated controlled swap for exact answers is at `R = 100 µm`.
- **Litre array beside Tesla T4 (simulated):** A litre gives **2.28×10^12 ops/s** and **1.14×10^12 ops/J** at **2 W** static: **0.66×** the T4's packed NAND (`1.731×10^12`), **51×** the T4's A10 law, and **24×** its scalar NAND.

### 9. multi-channel acoustic exchange, micrometre exact cells, sapphire clock, fabrication, and shadow hologram (simulated, `report.md` sections 17–19.5)

One litre of neckless micrometre cells (simulated at `300 K`) delivers **13.9×–82,000×** at `100–10 µm` and **895,000×–2.79M×** at `3–1 µm` against native Tesla T4 32-bit packed NAND (**1.731 × 10¹²** ops/J, measured), counting the **2 W** static budget, fluid, and clock bus (Tables 18.3b and 18.5b): `2.40×10^13` exact controlled swaps/J at `100 µm` in mercury (`13.9×`), `2.83×10^15` at `30 µm` in mercury (`1,635×`), `1.42×10^17` at `10 µm` in n-pentane (`82,000×`), `1.55×10^18` at `3 µm` in n-pentane (`895,000×`), and `4.83×10^18` at `1 µm` in n-pentane (`2.79M×`). With a monocrystalline sapphire clock body (Table 19.2a), a litre of `3 µm` cells in n-pentane or water reaches **1.16×10^19 to 1.17×10^19** exact controlled swaps/J (**6.7×10^6×** native T4 packed NAND).

Every result below is **simulated** at `300 K` (`data/frequency_channels_wdm_300k.json`, `jobs/freq_channels_3d/freq_channels_3d_results.json`, `data/s18_0_ring12_commensurate.json`, `jobs/s18_0_ring12_3d/s18_0_ring12_3d_results.json`, `data/s18_1_exact_hold_3to1.json`, `jobs/s18_1_hold_3to1_3d/s18_1_hold_3to1_3d_results.json`, `jobs/s18_2_n7_n9_fix_3d/s18_2_n7_n9_fix_3d_results.json`, `jobs/s18_3_micro_cells_3d/s18_3_micro_cells_3d_results.json`, `data/s18_3_micrometre_exact.json`, `data/s18_4_micro_wdm.json`, `data/s18_5_static_2w.json`, `data/s18_6_optical_io.json`, `data/s19_1_commensurate_ring_99.json`, `jobs/s19_1_ring12_99_3d/s19_1_ring12_99_3d_results.json`, `data/s19_2_onchip_resonant_clock.json`, `data/s19_2_sapphire_monolithic_clock.json`, `data/s19_3_micro_s3_network.json`, `jobs/s19_3_micro_s3_calib_3d/s19_3_micro_s3_calib_3d_results.json`, `data/s19_4_fab_and_heat.json`, `data/s19_5_shadow_hologram_readout.json`, `jobs/s19_5_shadow_waveoptics_3d/s19_5_shadow_waveoptics_3d_results.json`, `data/sapphire_shadow_unifier.json`).

- **Sapphire clock body (simulated):** monocrystalline sapphire carries the gate clock and the 2ω0 pump through one crystal at an effective Q of 1.4×10^6 to 7.6×10^6, cutting clock-bus power 137 to 764 times. Counting the static budget, the fluid and the bus, a litre of 3 µm cells in n-pentane or water gives 1.16×10^19 to 1.17×10^19 exact controlled swaps per joule, 6.7×10^6 times the T4's measured packed NAND.
- **Commensurate ring at 99% (simulated):** switching all twelve septa at the velocity peak, with continuous septa and the 3:1 hold, lifts the commensurate dual ring to 99.20% mean transfer in damped 3D, 12 of 12 bits on one opening, with switching work of at most 0.059 zJ.
- **Exact network at 10 µm (simulated):** all 2,048 cases of S_3 run in neckless 10 µm n-pentane cells calibrated in 3D, across 409,600 thermal cycles, with 0 bit errors and 99.00% mean restored fidelity.
- **Fabrication (simulated):** a silicon-on-insulator stack builds the 10 µm array with 41 to 76 nm septa and 10 nm switching ribbons. The 3:1 hold keeps leakage under 0.1% within ±4.53% of septum share, and the array holds its answers at 300 K ± 1.83 K.
- **Shadow hologram (simulated):** in a c-plane sapphire prism, a femtosecond-written π seam darkens its axis to 31.3 dB at the 15 mm exit face (39.8 dB on the tracked flank), and holds 20 dB within 6.38% combined index and depth error.
- **Neckless micrometre cells (simulated):** two short guides sharing a compliant wall, with no neck, reach Q 499.8 at 100 µm in mercury, against 24.7 for Design A, and pass every exact-answer test down to 3 µm in mercury and 1 µm in n-pentane. Counting the static budget, the fluid and the clock bus (Tables 18.3b and 18.5b), a litre gives 2.40×10^13 exact controlled swaps per joule at 100 µm in mercury (13.9 times the T4's packed NAND, measured), 2.83×10^15 at 30 µm in mercury (1,635×), 1.42×10^17 at 10 µm in n-pentane (82,000×), 1.55×10^18 at 3 µm in n-pentane (895,000×), and 4.83×10^18 at 1 µm in n-pentane (2.79M×).
- **Static budget (simulated):** the 2 W per litre splits into six subsystems with a combined physical floor of 33 mW.
- **Channels at micrometre size (simulated):** a guide carrying N odd harmonics below its transverse cutoff gives N/(2N−1)^2 of the single-channel throughput per litre, so single-channel cells lead at every size.
- **Five-channel water guide (simulated):** switching the shared wall at the velocity peak, where every odd channel sits at zero pressure and zero wall deflection, with 192 lever segments and a sandwiched guide, carries channels 1 to 9 at 99.02% to 99.72% at once in damped 3D, at 0.433 kT ln 2 per bit.
- **Optical I/O (simulated):** at 3 µm, an interferometer on the dry wall reads mercury cells at SNR 10 with 382 photons (49 aJ), and photoelastic readout reads n-pentane with 227 photons (84.6 aJ). One fibre carries 460 wavelength channels on a 25 GHz grid.
- **Shared septum and multi-channel vessels (simulated):** A shared compliant septum (`c_s/c_eff = 5/8`) splits every harmonic **3:2**. A vessel carries **3** to **7** channels at **0.656** to **0.984 kT ln 2** per bit.
- **Theorem A9 dual ring of twelve (simulated):** The nearest-neighbour dual ring splits all **7** levels **3:2**; gated one level at a time with the other levels idle, it runs at **0.603 kT ln 2** per bit in n-pentane and **0.954** in water.
- **Commensurate dual ring (simulated):** Positive couplings at distances **1**, **3**, and **5** place the seven levels at **1**, **3**, **5** … **13** times the lowest. One opening swaps all **12** modes in 3D (**12 of 12** bits) at **85.9%** mean transfer in water, with crosstalk at machine zero for a uniform ring.
- **3D five-channel swap (simulated):** In 3D, five water channels swap in one beat (`10110 ↔ 01001`) at **0.527 kT ln 2** per bit. Channels **1**, **3**, and **5** are at **99.6%** to **100.2%**, channel **7** is at **94.1%**, and channel **9** is at **80.9%**. Crosstalk stays **≤ 3.7×10^-30** uniform, and **−31 dB** at **1%** ripple.
- **Exact 3:1 hold (simulated):** Softening the shared septum to a compliance share of **4** returns every channel at the same gate time. In 3D the hold leakage on channel **9** falls from **17.28%** to **0.842%**, and the **5**-channel controlled swap falls from **1.004** to **0.798 kT ln 2** per bit.
- **Optical photoelastic readout (simulated):** In a water cell at `R = 100 µm`, readout reaches **SNR 10** with **5,220** photons (**1.95 fJ**), carrying **500** to **1,200** wavelength × acoustic channels per fibre.

## directory layout

- `DESIGN.md`: Mechanical architecture, chosen operating point, and Gates G1–G4 specification.
- `REPORT.md`: Complete sweep tables, axisymmetric and 3D GPU CFD verification, Fredkin cell (Section 10.2), sub-Landauer dual-rail gate (Sections 11.2–11.3), controlled swap with switching counted (Section 13), Theorem A14 reversible networks (Section 14), regenerated `S_3` networks and buckled-flexure parametron (Section 15), exact-answer size scaling (Section 16), multi-channel acoustic exchange and optical readout (Section 17), commensurate dual-ring timing, exact 3:1 hold, 3D five-channel guide fix, neckless micrometre exact cells, multi-channel micro-guides, itemized static budget, and optical I/O (Sections 18.0–18.6), and high-fidelity commensurate ring at 99%, monocrystalline sapphire clock body, 10 µm `S_3` exact network, SOI fabrication stack and cooling, and sapphire shadow-hologram readout (Sections 19.1–19.5).
- `UNIFIED-FORM-FACTORS.md`: Cross-form-factor Theorem A18 summary linking Boolean silicon, GPU particle circulation, liquid waveguides, and monocrystalline sapphire shadow holography.
- `CITATION.cff`, `CITATION.bib`: Version 1.5.0 citation metadata (concept DOI `10.5281/zenodo.24644515`).
- `cad/aquarius_benchtop.scad`, `cad/sapphire_shadow_core.scad`: Parametric OpenSCAD models of the split PMMA benchtop stack and the Stage 1/Stage 2 monocrystalline sapphire shadow-holographic core.
- `scripts/a12_sweep.py`: Paper-exact Theorem A12 paired-chart sweep, Arc-ODE verification, and sensor SNR calculation.
- `sim/`: Local CPU and GPU solvers (`triodos_lbm.py`, `cavity_ns.py`, `a12_read_from_ns.py`, `cavity_3d_ring_lbm.py`, `drive_comparison_axisym.py`, `gate_energy_budget.py`, `fredkin_valve_design.py`, `sub_landauer_search.py`, `controlled_swap_300k_search.py`, `cooptimize_controlled_swap_300k.py`, `a14_network_model.py`, `a15_s3_network_model.py`, `acoustic_parametron.py`, `a15_6_hybrid_s3_and_envelope.py`, `speed_scaling_vs_size.py`, `speed_scaling_regenerated_exact.py`, `frequency_channels_wdm.py`, `s18_0_ring12_commensurate.py`, `s18_1_exact_hold_3to1.py`, `s18_3_micrometre_exact.py`, `s18_4_micro_wdm.py`, `s18_5_static_2w.py`, `s18_6_optical_io.py`, `s19_1_commensurate_ring_99.py`, `s19_2_onchip_resonant_clock.py`, `s19_2_sapphire_monolithic_clock.py`, `s19_3_micro_s3_network.py`, `s19_4_fab_and_heat.py`, `s19_5_shadow_hologram_readout.py`, `sapphire_shadow_unifier.py`, and `COLAB_RUNBOOK.md`).
- `data/`: Local sweep and analytical JSON/CSV outputs referenced by `DESIGN.md`, `REPORT.md`, and `UNIFIED-FORM-FACTORS.md`, including `a14_network_300k.json`, `a15_s3_network_300k.json`, `acoustic_parametron_300k.json`, `a15_6_settlement_300k.json`, `speed_scaling_vs_size.json`, `speed_scaling_regenerated_exact.json`, `frequency_channels_wdm_300k.json`, `s18_0_ring12_commensurate.json`, `s18_1_exact_hold_3to1.json`, `s18_3_micrometre_exact.json`, `s18_4_micro_wdm.json`, `s18_5_static_2w.json`, `s18_6_optical_io.json`, `s19_1_commensurate_ring_99.json`, `s19_2_onchip_resonant_clock.json`, `s19_2_sapphire_monolithic_clock.json`, `s19_3_micro_s3_network.json`, `s19_4_fab_and_heat.json`, `s19_5_shadow_hologram_readout.json`, and `sapphire_shadow_unifier.json`.
- `jobs/`: Self-contained 3D GPU and compiled-C simulation scripts, result JSONs, and logs for `triodos_3d_fine`, `cavity_3d_re3500`, `drive_3d_compare`, `drive_3d_iter2`, `swap_gate_3d`, `fredkin_3d`, `sub_landauer_3d`, `coopt_controlled_swap_3d`, `a14_network_3d`, `a15_s3_high_alpha_3d`, `parametron_2w0_3d`, `speed_scaling_3d`, `freq_channels_3d`, `s18_0_ring12_3d`, `s18_1_hold_3to1_3d`, `s18_2_n7_n9_fix_3d`, `s18_3_micro_cells_3d`, `s19_1_ring12_99_3d`, `s19_3_micro_s3_calib_3d`, and `s19_5_shadow_waveoptics_3d`.

## how to rerun

Rerunning requires Python 3.10+, NumPy, SciPy, PyTorch with CUDA for the 3D GPU jobs, and OpenSCAD for `cad/aquarius_benchtop.scad`.

Run the Theorem A12 sweep and local analytical/axisymmetric studies on CPU:

```bash
python3 scripts/a12_sweep.py
python3 sim/cavity_ns.py
python3 sim/a12_read_from_ns.py
python3 sim/drive_comparison_axisym.py
python3 sim/gate_energy_budget.py
python3 sim/fredkin_valve_design.py
python3 sim/sub_landauer_search.py
python3 sim/controlled_swap_300k_search.py
python3 sim/cooptimize_controlled_swap_300k.py
python3 sim/a14_network_model.py
python3 sim/a15_s3_network_model.py
python3 sim/acoustic_parametron.py
python3 sim/a15_6_hybrid_s3_and_envelope.py
python3 sim/speed_scaling_vs_size.py
python3 sim/speed_scaling_regenerated_exact.py
python3 sim/frequency_channels_wdm.py
python3 sim/s18_0_ring12_commensurate.py
python3 sim/s18_1_exact_hold_3to1.py
python3 sim/s18_3_micrometre_exact.py
python3 sim/s18_4_micro_wdm.py
python3 sim/s18_5_static_2w.py
python3 sim/s18_6_optical_io.py
python3 sim/s19_1_commensurate_ring_99.py
python3 sim/s19_2_onchip_resonant_clock.py
python3 sim/s19_2_sapphire_monolithic_clock.py
python3 sim/s19_3_micro_s3_network.py
python3 sim/s19_4_fab_and_heat.py
python3 sim/s19_5_shadow_hologram_readout.py
python3 sim/sapphire_shadow_unifier.py
```

Run fast local CPU self-tests of the 3D Fredkin and sub-Landauer solvers:

```bash
python3 jobs/fredkin_3d/run.py --local-test
python3 jobs/sub_landauer_3d/run.py --selftest
```

Run any full 3D GPU simulation job on a CUDA GPU host (dual Tesla T4 or equivalent):

```bash
cd jobs/triodos_3d_fine && python3 run.py
cd jobs/cavity_3d_re3500 && python3 run.py
cd jobs/drive_3d_compare && python3 run.py
cd jobs/drive_3d_iter2 && python3 run.py
cd jobs/swap_gate_3d && python3 run.py
cd jobs/fredkin_3d && python3 run.py
cd jobs/sub_landauer_3d && python3 run.py
cd jobs/sub_landauer_3d && python3 audit_energy_balance.py
cd jobs/coopt_controlled_swap_3d && python3 run.py
cd jobs/a14_network_3d && python3 run.py
cd jobs/a15_s3_high_alpha_3d && python3 run.py
cd jobs/parametron_2w0_3d && python3 run.py
cd jobs/speed_scaling_3d && python3 run.py
cd jobs/freq_channels_3d && python3 run.py
cd jobs/s18_0_ring12_3d && python3 run.py
cd jobs/s18_1_hold_3to1_3d && python3 run.py
cd jobs/s18_2_n7_n9_fix_3d && python3 run.py
cd jobs/s18_3_micro_cells_3d && python3 run.py
cd jobs/s19_1_ring12_99_3d && python3 run.py
cd jobs/s19_3_micro_s3_calib_3d && python3 run.py
cd jobs/s19_5_shadow_waveoptics_3d && python3 run.py
```

Render the CAD geometry in OpenSCAD:

```bash
openscad cad/aquarius_benchtop.scad
openscad cad/sapphire_shadow_core.scad
```
