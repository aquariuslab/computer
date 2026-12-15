/* softspace_world_pyro.h — Pure-C11 / Freestanding WASM-SIMD128 Continuum Pyro &
 * Planck Radiative Transfer (Mode 4) World Engine.
 *
 * Zero libc/libm runtime dependencies when compiled for wasm32-simd128.
 * Compiles cleanly under -O3 -std=c11 -Wall -Wextra -Werror on macOS Clang and Linux GCC.
 */
#ifndef SOFTSPACE_WORLD_PYRO_H
#define SOFTSPACE_WORLD_PYRO_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Grid dimensions (32 x 48 x 32 = 49,152 cells; 4x4x4 bricks -> 8 x 12 x 8 = 768 bricks) */
#define SS_PYRO_NX        32u
#define SS_PYRO_NY        48u
#define SS_PYRO_NZ        32u
#define SS_PYRO_CELLS     (SS_PYRO_NX * SS_PYRO_NY * SS_PYRO_NZ)

#define SS_PYRO_BX        (SS_PYRO_NX / 4u)
#define SS_PYRO_BY        (SS_PYRO_NY / 4u)
#define SS_PYRO_BZ        (SS_PYRO_NZ / 4u)
#define SS_PYRO_BRICKS    (SS_PYRO_BX * SS_PYRO_BY * SS_PYRO_BZ)

/* Half-res volumetric irradiance light-propagation grid (20 x 28 x 20) */
#define SS_PYRO_LX        (SS_PYRO_NX / 2u)
#define SS_PYRO_LY        (SS_PYRO_NY / 2u)
#define SS_PYRO_LZ        (SS_PYRO_NZ / 2u)
#define SS_PYRO_LCELLS    (SS_PYRO_LX * SS_PYRO_LY * SS_PYRO_LZ)

#define SS_PYRO_MAX_EMBERS 256u
#define SS_PYRO_UNIFORM_COUNT 32u

/* Uniform slot indices (Float32Array[32] shared across JS/WASM/C11) */
enum {
    SS_PU_WIDTH       = 0,   /* render pixel width */
    SS_PU_HEIGHT      = 1,   /* render pixel height */
    SS_PU_YAW         = 2,   /* orbit yaw (rad) */
    SS_PU_PITCH       = 3,   /* orbit pitch (rad) */
    SS_PU_ZOOM        = 4,   /* zoom scale */
    SS_PU_TIME        = 5,   /* accumulated sim time (s) */
    SS_PU_SPECIES     = 6,   /* 0=woodfire/hydrocarbon, 1=detonation, 2=copper, 3=plasma, 4=lithium */
    SS_PU_BUOYANCY    = 7,   /* thermal buoyancy multiplier (default 1.0) */
    SS_PU_VORTICITY   = 8,   /* vorticity confinement epsilon (default 1.0) */
    SS_PU_SOOT_SCALE  = 9,   /* soot optical density multiplier (default 1.0) */
    SS_PU_EMIT_GAIN   = 10,  /* blackbody HDR radiance gain (default 1.0) */
    SS_PU_WIND_X      = 11,  /* ambient crosswind X */
    SS_PU_WIND_Z      = 12,  /* ambient crosswind Z */
    SS_PU_TOUCH_ON    = 13,  /* > 0.5 when pointer/touch injects impulse or ignition */
    SS_PU_TOUCH_X     = 14,  /* world X in [-1, 1] */
    SS_PU_TOUCH_Y     = 15,  /* world Y in [0, 2.8] */
    SS_PU_TOUCH_Z     = 16,  /* world Z in [-1, 1] */
    SS_PU_TOUCH_VX    = 17,  /* pointer swipe velocity X */
    SS_PU_TOUCH_VY    = 18,  /* pointer swipe velocity Y */
    SS_PU_TOUCH_VZ    = 19,  /* pointer swipe velocity Z */
    SS_PU_ACOUSTIC    = 20,  /* microphone energy [0, 1] */
    SS_PU_SHIMMER     = 21,  /* Gladstone-Dale heat-shimmer strength (default 1.0) */
    SS_PU_EXPOSURE    = 22,  /* ACES filmic exposure (default 1.0) */
    SS_PU_PRESS_ITERS = 23   /* Red-Black SOR pressure iterations (default 14) */
};

/* Freestanding exported ABI */
float    *ss_pyro_uniforms_ptr(void);
uint8_t  *ss_pyro_rgba_ptr(uint32_t byte_capacity);

/* Initialize / reset continuum simulation for a physical pyro regime (species 0..4) */
void      ss_pyro_init(uint32_t species, uint32_t seed);

/* Inject a localized thermal / fuel / radial-expansion burst (detonation, torch, touch) */
void      ss_pyro_inject_burst(float wx, float wy, float wz, float radius,
                               float fuel_amt, float temp_k, float radial_vel, float soot_amt);

/* Advance continuum MAC solver + Arrhenius combustion + buoyancy + vorticity + SOR projection + embers */
void      ss_pyro_step(float dt);

/* N5 involutory XOR checkpoint & exact memcmp==0 state rewind */
uint32_t  ss_pyro_checkpoint_push(void);
uint32_t  ss_pyro_checkpoint_rewind(void);

/* Prepare optical camera, active N3a bricks, and volumetric flame irradiance grid */
void      ss_pyro_prepare_render(void);

/* Render scanline band [y_start, y_end) via Mode 4 Planck RTE + Henyey-Greenstein scattering */
uint32_t  ss_pyro_render_rows(uint32_t y_start, uint32_t y_end, uint8_t *dst_rgba);

/* Analytical oracle helpers & diagnostics (used by silicon verification harnesses) */
float     ss_pyro_max_divergence_residual(void);
float     ss_pyro_total_thermal_energy(void);
uint32_t  ss_pyro_active_brick_count(void);
void      ss_pyro_planck_rgb(float temp_k, float species, float *out_r, float *out_g, float *out_b);
float     ss_pyro_planck_spectral(float lambda_m, float temp_k);
float     ss_pyro_rte_slab_exact(float emit_rad, float sigma_t, float depth, float bg_rad);
uint32_t  ss_pyro_state_checksum(void);
uint32_t  ss_pyro_state_bytes(void);
const uint8_t *ss_pyro_state_ptr(void);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_WORLD_PYRO_H */
