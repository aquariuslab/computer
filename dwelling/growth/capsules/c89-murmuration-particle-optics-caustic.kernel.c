/* c89-murmuration-particle-optics-caustic: flock field to 32-mode H_32 particle optics bridge.
 *
 * Bridges c87-murmuration-topological-flock-field (`mtf_*`) into the 32-mode WASM-SIMD128 optical
 * cavity field. Given a live topological flock, each bird's spatial bin (32 equal-volume toroidal
 * octant-slices) accumulates unit heading flux in a permutation-invariant density vector rho[32].
 * An orthonormal 32-point Walsh-Hadamard transform maps rho into harmonic caustic modes H_32(rho)
 * preserving Parseval L2 energy identically, while Schlick Fresnel reflectance + Beer-Lambert
 * transmittance compute bounded RGB particle radiance (0 <= R + T <= 1, energy conserving). */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define MPO_MODES 32
#define MPO_PORT_K 8

typedef struct {
    double bins[MPO_MODES];      /* permutation-invariant spatial density / flux bins */
    double spectrum[MPO_MODES];  /* orthonormal H_32 Walsh-Hadamard modes */
    double bin_energy;           /* sum bins[k]^2 */
    double spec_energy;          /* sum spectrum[k]^2 == bin_energy (Parseval) */
    double polarization;         /* [0, 1] from mtf_polarization_q16 */
    double fresnel_r;            /* Schlick reflectance in [0, 1] */
    double transmit_rgb[3];      /* Beer-Lambert attenuated transmittance in [0, 1 - fresnel_r] */
} mpo_optical_field;

static void mpo_wht32(const double in[MPO_MODES], double out[MPO_MODES])
{
    for (int i = 0; i < MPO_MODES; i++) out[i] = in[i];
    for (int len = 1; len < MPO_MODES; len <<= 1)
        for (int i = 0; i < MPO_MODES; i += len << 1)
            for (int j = i; j < i + len; j++) {
                double a = out[j], b = out[j + len];
                out[j] = a + b;
                out[j + len] = a - b;
            }
    double inv = 1.0 / sqrt(32.0);
    for (int i = 0; i < MPO_MODES; i++) out[i] *= inv;
}

/* Projects a live mtf_flock into a permutation-invariant 32-mode H_32 optical field & radiance.
 * ior >= 1.0 is the medium refractive index; path_len >= 0 is optical depth. Returns 0 or -1. */
int mpo_project_flock(const mtf_flock *f, double ior, double path_len, const double ext_rgb[3], mpo_optical_field *out)
{
    if (!f || !out || !ext_rgb || f->n < 1 || f->n > MTF_MAX_BIRDS) return -1;
    if (!isfinite(ior) || ior < 1.0 || ior > 4.0 || !isfinite(path_len) || path_len < 0.0) return -1;
    for (int c = 0; c < 3; c++) if (!isfinite(ext_rgb[c]) || ext_rgb[c] < 0.0) return -1;
    memset(out, 0, sizeof(*out));
    int32_t pol_q = mtf_polarization_q16(f);
    if (pol_q < 0) return -1;
    out->polarization = (double)pol_q / 65536.0;

    /* Map each bird's toroidal position (0..MTF_BOX-1) into one of 32 spatial bins (4x4x2 grid)
     * strictly using integer bit shifts -> invariant under bird array relabelling! */
    int64_t acc[MPO_MODES];
    memset(acc, 0, sizeof(acc));
    for (int i = 0; i < f->n; i++) {
        uint32_t bx = ((uint32_t)f->pos[0][i] >> 20) & 3u;
        uint32_t by = ((uint32_t)f->pos[1][i] >> 20) & 3u;
        uint32_t bz = ((uint32_t)f->pos[2][i] >> 21) & 1u;
        uint32_t bin = (bz << 4) | (by << 2) | bx;
        /* Weight by integer speed squared / 65536 (exact, permutation-commutative integer sum) */
        int64_t vx = f->vel[0][i], vy = f->vel[1][i], vz = f->vel[2][i];
        int64_t s2 = (vx * vx + vy * vy + vz * vz) >> 16;
        acc[bin] += s2;
    }
    double inv_n = 1.0 / ((double)f->n * 65536.0);
    double e_bin = 0.0, e_spec = 0.0;
    for (int k = 0; k < MPO_MODES; k++) {
        out->bins[k] = (double)acc[k] * inv_n;
        e_bin += out->bins[k] * out->bins[k];
    }
    mpo_wht32(out->bins, out->spectrum);
    for (int k = 0; k < MPO_MODES; k++) e_spec += out->spectrum[k] * out->spectrum[k];
    out->bin_energy = e_bin;
    out->spec_energy = e_spec;

    /* Schlick Fresnel coupled to flock polarization (cos_theta = 0.25 + 0.75 * polarization) */
    double f0 = (ior - 1.0) / (ior + 1.0);
    f0 = f0 * f0;
    double cos_th = 0.25 + 0.75 * (out->polarization > 1.0 ? 1.0 : out->polarization);
    double one_m = 1.0 - cos_th;
    double one_m5 = one_m * one_m * one_m * one_m * one_m;
    out->fresnel_r = (ior <= 1.0 + 1e-12) ? 0.0 : (f0 + (1.0 - f0) * one_m5);
    double trans_avail = 1.0 - out->fresnel_r;
    for (int c = 0; c < 3; c++) out->transmit_rgb[c] = trans_avail * exp(-ext_rgb[c] * path_len);
    return 0;
}

int mpo_selfcheck(void)
{
    static mtf_flock f;
    mpo_optical_field of;
    double ext[3] = { 0.42, 0.16, 0.09 };
    if (mtf_init(&f, 48, 0x123456789ABCDEFu) != 0) return 1;
    for (int t = 0; t < 20; t++) if (mtf_step(&f) != 0) return 2;
    if (mpo_project_flock(&f, 1.333, 0.8, ext, &of) != 0) return 3;
    if (!(of.bin_energy > 0.0) || fabs(of.spec_energy - of.bin_energy) > 1e-12 * (of.bin_energy + 1.0)) return 4;
    if (of.fresnel_r < 0.0 || of.fresnel_r > 1.0) return 5;
    for (int c = 0; c < 3; c++) if (of.transmit_rgb[c] < 0.0 || of.fresnel_r + of.transmit_rgb[c] > 1.0 + 1e-12) return 6;
    /* Negative extinction or ior < 1 refused */
    double bad_ext[3] = { -0.1, 0.1, 0.1 };
    if (mpo_project_flock(&f, 0.8, 1.0, ext, &of) != -1 || mpo_project_flock(&f, 1.5, 1.0, bad_ext, &of) != -1) return 7;
    return 0;
}

/* Port: the excitation seeds a 32-bird flock, steps 24 times, projects to H_32 caustic optics,
 * and asserts Parseval conservation and bounded Fresnel/Beer-Lambert radiance.
 * y = { birds, steps, q_polar, q_bin_energy, q_spec_energy, q_fresnel, q_trans_g, parseval_ok }. */
int mpo_port(const double *x, int n, double *y, int m)
{
    static mtf_flock f;
    mpo_optical_field of;
    double ext[3] = { 0.42, 0.16, 0.09 };
    uint64_t s = 0x6D706F5F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    if (mtf_init(&f, 32, s | 1u) != 0) return -2;
    for (int t = 0; t < 24; t++) if (mtf_step(&f) != 0) return -2;
    double ior = 1.2 + (double)(s % 10u) * 0.05;
    if (mpo_project_flock(&f, ior, 0.5, ext, &of) != 0) return -2;
    if (fabs(of.spec_energy - of.bin_energy) > 1e-10 * (of.bin_energy + 1.0)) return -2;
    double out[MPO_PORT_K] = {
        32.0, 24.0, floor(of.polarization * 1024.0 + 0.5),
        floor(of.bin_energy * 4096.0 + 0.5), floor(of.spec_energy * 4096.0 + 0.5),
        floor(of.fresnel_r * 10000.0 + 0.5), floor(of.transmit_rgb[1] * 10000.0 + 0.5), 1.0
    };
    int k = m < MPO_PORT_K ? m : MPO_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
