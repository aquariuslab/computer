/* softspace_laws_wasm.h — Freestanding C11 / wasm32 Zero-Import Physical Law Ports
 *
 * Compiles both freestanding (-nostdlib -fno-builtin --target=wasm32, 0 imports, <= 48 KB)
 * and natively under host GCC/Clang (-O3 -std=c11 -Wall -Wextra -Werror -ffp-contract=off).
 *
 * Exports 7 real compiled C11 physical law kernels from Plato's canonical crystal:
 *   1. ss_law_hsp_port    — c94-144-sphere-heaviside-pmax-pmin (Mordell CRT 12x12, Zeckendorf-144,
 *                           finite-baseline stereo parallax, cyclic Jacobi Z/2Z Mobius Laplacian)
 *   2. ss_law_cpr_port    — c93-continuum-pyro-planck-rte (Planck blackbody spectral radiance RGB,
 *                           Stefan-Boltzmann T^4 quadrature, Wien peak, Beer-Lambert-Planck RTE,
 *                           reactive staggered MAC 2D solenoidal projection)
 *   3. ss_law_abeles_port — c92-03-abeles-thin-film-transfer-matrix (scaled Abeles 2x2 transfer
 *                           matrix, R+T+A=1 Joule volume absorption, unpolarized RGB iridescence)
 *   4. ss_law_bragg_port  — c92-04-bragg-bloch-chebyshev-lamellae (Bloch-Chebyshev N-period stack,
 *                           first-order Bragg wavelength, stop-band gap width, CIE 1931 hue/Y)
 *   5. ss_law_km_port     — c92-05-kubelka-munk-adding-doubling (exact hyperbolic two-flux R/T/A,
 *                           Kubelka invariant a, R_inf diffuse albedo, F(R_inf)=K/S, exact invert)
 *   6. ss_law_murray_port — c92-01-murray-poiseuille-venation-tree (generalized Murray law r^n=sum,
 *                           Poiseuille virial split, Tellegen power balance, Fermat-Torricelli Y)
 *   7. ss_law_wulff_port  — c92-09-wulff-equilibrium-crystal-polyhedron (exact 3D half-space Wulff
 *                           polyhedron, Minkowski closure, Euler V-E+F=2, principal RMS anisotropy)
 */
#ifndef SOFTSPACE_LAWS_WASM_H
#define SOFTSPACE_LAWS_WASM_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define SS_LAW_BUF_CAP 64

/* ============================================================================
 * 1. Zero-Alloc Linear-Memory Scratchpad Exports (8-byte aligned double[64])
 * ============================================================================ */

double *ss_law_in_ptr(void);
double *ss_law_out_ptr(void);
int     ss_law_buf_cap(void);

/* ============================================================================
 * 2. Physical Law Port Exports
 *    Uniform ABI: int ss_law_<prefix>_port(const double *x, int n, double *y, int m)
 *    Returns number of doubles written (> 0), -1 on invalid/non-finite args,
 *    or -2 on internal physics conservation/invariant violation.
 * ============================================================================ */

/* 1. 144-Sphere Mordell-Zeckendorf Polar Parallax & Cyclic Jacobi Z/2Z Mobius Holonomy
 *    Inputs x[0..n-1] (n >= 1, all finite):
 *      x[0] : normalized sphere excitation (node_idx = floor(|x[0]| * 144) % 144)
 *      x[1] : depth baseline logit (default 0.0; base_z = 2.0 + 3.0*(0.5 + 0.5*tanh(x[1])) m)
 *      x[2] : lateral parallax logit (default 0.0; lat_x = 1.2*tanh(x[2]) m)
 *      x[3] : Mobius Z/2Z parity selector (< 0 -> even w1=0, >= 0 -> odd w1=1; default 1.0)
 *      x[4] : optional stereo baseline B in meters (> 0; default 1.0 m)
 *    Outputs y[0..min(m,12)-1] (first 6 match c94 hsp_port identically):
 *      y[0]  : node_idx (0..143)
 *      y[1]  : zeckendorf_mask (10-bit non-consecutive Fibonacci mask in 0..1023)
 *      y[2]  : depth_z (m, exact finite-baseline stereo depth B / (tan(thL) - tan(thR)))
 *      y[3]  : w1_parity (0.0 even orientable, 1.0 odd Mobius half-twist)
 *      y[4]  : lambda_orient (smallest eigenvalue of signed K=5 S^1 Connection-Laplacian)
 *      y[5]  : lambda_double_cover (smallest eigenvalue on 2K=10 double cover, < 1e-12)
 *      y[6]  : lateral_x (m, exact stereo lateral position)
 *      y[7]  : grad_r (1/r^2, radial parallax gradient)
 *      y[8]  : grad_theta ((tan(thL)+tan(thR))/(2r), angular parallax gradient)
 *      y[9]  : dial_a (node_idx / 12 in 0..11)
 *      y[10] : dial_b (node_idx % 12 in 0..11)
 *      y[11] : eigen_residual (max ||L v - lambda v||_inf) */
int ss_law_hsp_port(const double *x, int n, double *y, int m);

/* 2. Continuum Pyro, Exact Planck Blackbody Spectral RGB & Beer-Lambert-Planck RTE
 *    Inputs x[0..n-1] (n >= 1, all finite):
 *      Direct physical Kelvin mode (when 100.0 <= x[0] <= 25000.0):
 *        x[0] : blackbody temperature T in Kelvin [100, 25000]
 *        x[1] : absorption coefficient kappa_a in 1/m (>= 0; default 1.4)
 *        x[2] : scattering coefficient kappa_s in 1/m (>= 0; default 0.6)
 *        x[3] : slab optical path length L in m (> 0; default 0.40)
 *        x[4] : initial core fuel mass fraction in [0, 1] (default 0.65)
 *      Capsule logit mode (when |x[0]| < 100.0; matches c93 cpr_port identically):
 *        x[0] : temperature logit -> T = 1400 + 1800*(0.5 + 0.5*tanh(x[0])) K
 *        x[1] : kappa_a logit -> 0.8 + 2.4*(0.5 + 0.5*tanh(x[1])) 1/m (default 0.25)
 *        x[2] : kappa_s logit -> 0.3 + 1.5*(0.5 + 0.5*tanh(x[2])) 1/m (default -0.15)
 *        x[3] : fuel logit -> 0.35 + 0.55*(0.5 + 0.5*tanh(x[3])) (default 0.40)
 *    Outputs y[0..min(m,12)-1] (first 6 match c93 cpr_port identically):
 *      y[0]  : sb_ratio (M(T)/M(T/2), exact Stefan-Boltzmann 16.0)
 *      y[1]  : wien_product_umk (lambda_peak * T, exact ~2897.772 um*K)
 *      y[2]  : tr_650nm (Beer-Lambert transmittance exp(-(ka+ks)*L) in (0, 1])
 *      y[3]  : i_out_mw (RTE slab radiance at 0.65 um in MW/(m^2 sr um))
 *      y[4]  : post_div_inf (MAC 2D solenoidal divergence residual < 1e-9)
 *      y[5]  : mean_plume_vy (reactive buoyancy plume mean vertical speed)
 *      y[6]  : temp_k (settled blackbody temperature T in K)
 *      y[7]  : peak_wl_um (Wien spectral peak wavelength in um)
 *      y[8]  : planck_r_norm (normalized Planck radiance at 630 nm in [0, 1])
 *      y[9]  : planck_g_norm (normalized Planck radiance at 535 nm in [0, 1])
 *      y[10] : planck_b_norm (normalized Planck radiance at 460 nm in [0, 1])
 *      y[11] : rte_optical_depth (tau = (ka + ks) * L, dimensionless) */
int ss_law_cpr_port(const double *x, int n, double *y, int m);

/* 3. Abeles 2x2 Thin-Film Transfer Matrix, Joule Volume Absorption & Iridescence
 *    Inputs x[0..n-1] (dimensionless logits, n >= 0; non-finite entries fall back to defaults):
 *      x[0] : index/wavelength logit (default 0.4; n_H = 1.54 + 0.06*tanh(0.25*x0), lam = 530 + 70*tanh(0.25*x0) nm)
 *      x[1] : high-index film thickness logit (default -0.3; d_H = 92 + 25*tanh(0.25*x1) nm)
 *      x[2] : low-index spacer thickness logit (default 0.7; d_L = 128 + 30*tanh(0.25*x2) nm)
 *      x[3] : incidence angle logit (default 0.2; theta = 0.42 + 0.32*tanh(0.25*x3) rad)
 *    Outputs y[0..min(m,15)-1] (first 12 match c92-03 abl_port identically):
 *      y[0]  : R_s (s-polarized reflectance at lam, theta)
 *      y[1]  : T_s (s-polarized transmittance)
 *      y[2]  : R_p (p-polarized reflectance)
 *      y[3]  : T_p (p-polarized transmittance)
 *      y[4]  : R_unpol (0.5*(R_s + R_p))
 *      y[5]  : A_joule (unpolarized volume Joule absorption, R+T+A == 1)
 *      y[6]  : red_frac_10deg (R/(R+G+B) spectral redness at 0.10 rad)
 *      y[7]  : red_frac_54deg (R/(R+G+B) spectral redness at 0.95 rad)
 *      y[8]  : chroma_sat_10deg ((max-min)/max chromatic saturation at 0.10 rad)
 *      y[9]  : chroma_sat_54deg ((max-min)/max chromatic saturation at 0.95 rad)
 *      y[10] : phase_s (rad, reflected s-wave phase)
 *      y[11] : phase_p (rad, reflected p-wave phase)
 *      y[12] : R_rgb_630nm (unpolarized reflectance at 630 nm, theta)
 *      y[13] : R_rgb_535nm (unpolarized reflectance at 535 nm, theta)
 *      y[14] : R_rgb_460nm (unpolarized reflectance at 460 nm, theta) */
int ss_law_abeles_port(const double *x, int n, double *y, int m);

/* 4. Bragg-Bloch Chebyshev Periodic Photonic / Cleavage Lamellae
 *    Inputs x[0..n-1] (dimensionless logits, n >= 0; matches c92-04 bml_port identically):
 *      x[0] : n_H logit -> n_H in (1.3, 2.3) via logistic sigmoid
 *      x[1] : design wavelength logit -> lam0 in (380, 780) nm (quarter-wave bilayer)
 *      x[2] : probe wavelength logit -> lam_p in (380, 780) nm
 *      x[3] : incidence angle logit -> theta in (0, 70 deg)
 *      x[4] : period count logit -> N in 1..30
 *    Outputs y[0..min(m,12)-1]:
 *      y[0..3]  : R_s, T_s, R_p, T_p (exact lossless R+T == 1)
 *      y[4..5]  : a_s, a_p (Bloch half-trace cos(K*Lambda); |a| >= 1 inside stop-band)
 *      y[6]     : det_s (unit cell determinant, == 1)
 *      y[7]     : Re(K*Lambda)_s (rad, Bloch phase)
 *      y[8]     : bragg_wl_nm (nm, first-order Bragg peak wavelength 2*(nH*dH*cH + nL*dL*cL))
 *      y[9]     : qwave_gap_width ((4/pi)*asin((nH-1)/(nH+1)), relative stop-band width)
 *      y[10]    : cie_hue_rad (rad, linear sRGB hue angle of reflected spectrum)
 *      y[11]    : cie_Y (CIE 1931 luminance Y of reflected spectrum) */
int ss_law_bragg_port(const double *x, int n, double *y, int m);

/* 5. Kubelka-Munk Two-Flux Diffuse Albedo, Adding-Doubling & Atmospheric Scattering
 *    Inputs x[0..n-1] (dimensionless logits, n >= 0; matches c92-05 kmk_port identically):
 *      x[0] : K/S logit -> K/S in (0.02, 3.02) via logistic sigmoid
 *      x[1] : scattering optical thickness logit -> Sd in (0.05, 8.05)
 *      x[2] : background reflectance logit -> Rg in (0, 1)
 *    Outputs y[0..min(m,12)-1]:
 *      y[0..2]  : R, T, A (exact energy-conserving reflectance, transmittance, absorption; R+T+A==1)
 *      y[3]     : kubelka_a (thickness-free invariant (1+R^2-T^2)/(2R) == 1 + K/S)
 *      y[4]     : R_inf (infinite-thickness diffuse albedo 1/(a + sqrt(a^2 - 1)))
 *      y[5]     : F_rinf (remission function (1-R_inf)^2/(2*R_inf) == K/S)
 *      y[6..7]  : Kd_inv, Sd_inv (exact inverted optical thicknesses)
 *      y[8..9]  : R_2d, T_2d (doubled-layer reflectance and transmittance)
 *      y[10]    : R_over_bg (layer reflectance over diffuse background Rg)
 *      y[11]    : contrast (white-minus-black contrast T^2/(1 - R)) */
int ss_law_km_port(const double *x, int n, double *y, int m);

/* 6. Murray-Poiseuille Vascular / Hydrological Branching & Fermat-Torricelli Junction
 *    Inputs x[0..n-1] (dimensionless logits, n >= 0; matches c92-01 mur_port identically):
 *      x[0] : cost exponent logit -> alpha in (0.5, 4.5) (Murray exponent n = (4+alpha)/2; n=3 at alpha=2)
 *      x[1] : daughter flow split logit -> f in (0.15, 0.85)
 *    Outputs y[0..min(m,12)-1]:
 *      y[0..2]  : P_visc, P_met, P_visc/P_met (exact virial ratio == alpha/4)
 *      y[3]     : murray_n (generalized Murray exponent (4+alpha)/2)
 *      y[4]     : murray_res (max relative residual |r_p^n - sum r_c^n|/r_p^n)
 *      y[5]     : shear_spread (wall-shear invariant spread)
 *      y[6]     : tellegen_res (Tellegen power balance residual)
 *      y[7]     : max_dp (root-to-leaf Poiseuille pressure drop)
 *      y[8..9]  : r_child1/r_trunk, r_child2/r_trunk (daughter radius ratios)
 *      y[10]    : daughter_angle_rad (rad, Fermat-Torricelli root Y daughter angle)
 *      y[11]    : angle_law_res (force-triangle cosine residual, or -1 at vertex junction) */
int ss_law_murray_port(const double *x, int n, double *y, int m);

/* 7. Wulff Equilibrium Crystal Polyhedron, Minkowski Closure & Facet Anisotropy
 *    Inputs x[0..n-1] (dimensionless logits, n >= 0; matches c92-09 wlf_port identically):
 *      x[0..2] : {100} axial surface energies in (0.3, 3.0) via logistic sigmoid
 *      x[3]    : {110} energy ratio relative to mean {100} in (0.6, 2.0)
 *      x[4]    : {111} energy ratio relative to mean {100} in (0.5, 2.2)
 *    Outputs y[0..min(m,12)-1]:
 *      y[0]     : V (exact tetrahedral-fan polyhedron volume)
 *      y[1]     : sum_gamma_A (total surface free energy, exact virial == 3*V)
 *      y[2]     : euler (V - E + F == 2)
 *      y[3]     : closure_err (|sum A_i n_i|, exact Minkowski closure ~ 0)
 *      y[4..6]  : s0, s1, s2 (ascending principal RMS extents of the crystal)
 *      y[7]     : flatness (s1 / s0)
 *      y[8]     : anisotropy (s2 / s0)
 *      y[9..11] : area fractions of {100}, {110}, {111} facet families (sum == 1) */
int ss_law_wulff_port(const double *x, int n, double *y, int m);

/* Runs all 7 law self-checks (hsp, cpr, abeles, bragg, km, murray, wulff).
 * Returns 0 on full PASS, or nonzero bitmask (bit k = law k failed). */
int ss_law_selfcheck(void);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_LAWS_WASM_H */
