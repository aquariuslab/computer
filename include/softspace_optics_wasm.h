#ifndef SOFTSPACE_OPTICS_WASM_H
#define SOFTSPACE_OPTICS_WASM_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Pure native softspace C11 / WASM-SIMD128 photographic boundary-observation engine.
 * Freestanding-compatible (compiles with -nostdlib to wasm32-simd128 AND natively
 * into libaquarius.dylib / libaquarius.so). Zero GPU offload, zero external textures,
 * zero imports, zero libm calls.
 *
 * Frame protocol (one instance per lane):
 *   1. write uniforms / entities / lattice / harmonics through the *_ptr slabs
 *   2. ss_opt_prepare_scene()            once per frame per instance
 *   3. ss_opt_render_rows(y0, y1, dst)   any number of row bands, in any order
 * A pixel is a pure function of the prepared frame and its (x, y), so any band partition and
 * any lane count assemble to identical bytes. */

#define SS_OPT_MAX_ENTITIES 2048
#define SS_OPT_MAX_WIDTH    8192
#define SS_OPT_TILE_W       512
#define SS_OPT_TILE_CAP     (SS_OPT_TILE_W + 8) /* 520 px: 512 tile + stride-8 right anchor (<= 16 KiB L1d) */
#define SS_OPT_VOL_N        36
#define SS_OPT_VOL_CELLS    (SS_OPT_VOL_N * SS_OPT_VOL_N * SS_OPT_VOL_N) /* 46,656 */
#define SS_OPT_BRICK_N      9
#define SS_OPT_BRICK_CELLS  (SS_OPT_BRICK_N * SS_OPT_BRICK_N * SS_OPT_BRICK_N) /* 729 */
#define SS_OPT_CAUSTIC_N    128
#define SS_OPT_CAUSTIC_CELLS (SS_OPT_CAUSTIC_N * SS_OPT_CAUSTIC_N) /* 16,384 cells x (R, G, B, shadow) */
#define SS_OPT_LAT_N        32
#define SS_OPT_LAT_CELLS    (SS_OPT_LAT_N * SS_OPT_LAT_N) /* 1,024 */
#define SS_OPT_SURFACE_N    40  /* contained-liquid free-surface heightfield, world (x, z) lattice */

/* Flat 64-float uniform block passed identically from JS/TS or C11 host */
enum {
    SS_U_MODE = 0,          /* 0 = stillness lens, 1 = 3D vessel/matter, 2 = universal crystal field, 3 = Hilbert-Softspace SSPL macro splat */
    SS_U_WIDTH = 1,         /* full viewport pixel width */
    SS_U_HEIGHT = 2,        /* full viewport pixel height */
    SS_U_TIME = 3,          /* continuous simulation time (s) */
    SS_U_YAW = 4,
    SS_U_PITCH = 5,
    SS_U_ZOOM = 6,
    SS_U_COUNT = 7,         /* active parcel count (0 .. SS_OPT_MAX_ENTITIES) */
    SS_U_LAW = 8,           /* 0=harmonic, 1=fluid, 2=wave, 3=membrane, 4=orbital, 5=helix, 6=lattice, 7=dipole, 8=vortex, 9=flock, 10=ballistic, 11=sculpture */
    SS_U_IOR = 9,           /* interior medium refractive index (1.0 .. 2.6) */
    SS_U_METALLIC = 10,
    SS_U_EMISSIVE = 11,
    SS_U_ABS_R = 12,
    SS_U_ABS_G = 13,
    SS_U_ABS_B = 14,
    SS_U_COHERENCE = 15,    /* 0..1 surface coherence / smoothness */
    SS_U_SPLAT_RAD = 16,    /* world-space kernel radius */
    SS_U_HORIZON_RAD = 17,  /* >0 gravitational event horizon + Einstein lensing */
    SS_U_SHELL_VISIBLE = 18,
    SS_U_SHELL_KIND = 19,   /* 0=open, 1=tumbler, 2=goblet, 3=bowl, 4=flask, 5=sphere, 6=torus, 7=horizon */
    SS_U_SHELL_RBASE = 20,  /* outer radius at the base plane */
    SS_U_SHELL_RRIM = 21,   /* outer radius at the rim centre height */
    SS_U_SHELL_HEIGHT = 22, /* rim torus centre height above the base plane */
    SS_U_SHELL_BASE = 23,   /* solid base thickness (inner floor height) */
    SS_U_SHELL_WALL = 24,   /* radial wall thickness */
    SS_U_SHELL_ANGLE = 25,
    SS_U_SHELL_LIFTY = 26,
    SS_U_PAL0_R = 27,
    SS_U_PAL0_G = 28,
    SS_U_PAL0_B = 29,
    SS_U_PAL1_R = 30,
    SS_U_PAL1_G = 31,
    SS_U_PAL1_B = 32,
    SS_U_PAL2_R = 33,
    SS_U_PAL2_G = 34,
    SS_U_PAL2_B = 35,
    SS_U_HABIT_SYM = 36,
    SS_U_HABIT_RINGS = 37,
    SS_U_HABIT_CHIRAL = 38,
    SS_U_HABIT_SHARP = 39,
    SS_U_HABIT_PHASE = 40,
    SS_U_HABIT_IOR = 41,
    SS_U_VOICE_ACTIVE = 42,
    SS_U_POINTER_ENERGY = 43,
    SS_U_DISPERSION = 44,   /* Cauchy chromatic dispersion strength (R/B index half-spread) */
    SS_U_ROUGHNESS = 45,    /* base micro-surface roughness */
    SS_U_IRIDESCENCE = 46,  /* 0..1 thin-film viewing-angle iridescence (organic / crystalline media) */
    SS_U_CAUSTIC_GAIN = 47, /* caustic focus contrast, 0 reads as 1.0 (0.80 .. 1.35 from the crystal) */
    SS_U_UNIFORM_COUNT = 64
};

/* ss_opt_probe selectors (metrology audits on the prepared frame) */
enum {
    SS_PROBE_SDF_RESIDUAL = 0,    /* max |meridional sdf| over audited analytic vessel hits */
    SS_PROBE_NORMAL_RESIDUAL = 1, /* max (1 - |n_analytic . grad sdf|) over audited hits */
    SS_PROBE_HIT_COUNT = 2,       /* audited hit count of the last residual probe */
    SS_PROBE_PHOTON_TRACED = 3,   /* equal-flux key-light photons that met the vessel this frame */
    SS_PROBE_PHOTON_LANDED = 4,   /* mean transmitted fraction of those photons landing on the plinth */
    SS_PROBE_FLOOR_EDGE = 5,      /* plinth base luminance at the disc edge (exactly 0) */
    SS_PROBE_LIQUID_COLUMNS = 6,  /* wet free-surface columns of the contained liquid */
    SS_PROBE_VOLUME_PARCELS = 7,  /* parcels splatted into the 36^3 density volume */
    SS_PROBE_APERTURE_RADIUS = 8, /* circular optical aperture radius in pixels */
    SS_PROBE_APERTURE_FLAT = 9    /* flat-interior fraction of the optical aperture */
};

float *ss_opt_uniforms_ptr(void);
float *ss_opt_entities_ptr(void);   /* 6 * SS_OPT_MAX_ENTITIES: px, py, pz, vx, vy, vz interleaved */
int32_t *ss_opt_lattice_ptr(void);  /* 2 * SS_OPT_LAT_CELLS: field[1024], mom[1024] */
float *ss_opt_harmonics_ptr(void);  /* 96 floats: amps[32], phases[32], acoustic[32] */
uint8_t *ss_opt_rgba_ptr(uint32_t byte_capacity);

/* Mode 3 (Hilbert-Softspace SSPL macro splat): lazy-allocated upload buffer and decoder.
 * Modes 0, 1, and 2 never call these and keep zero additional linear RAM overhead. */
uint8_t *ss_opt_splat_ptr(uint32_t byte_capacity);
uint32_t ss_opt_load_splat(uint32_t byte_len);

/* Prepares the frame: camera, studio panels, analytic 5-piece glass vessel, contained-liquid free
 * surface, 36^3 C^2 density volume + 9^3 N3a bricks for free matter, 128^2 equal-flux chromatic
 * photon map with key-light shadow, plinth luminance table and screen-space activity bounds. */
void ss_opt_prepare_scene(void);

/* Conservative screen-space rectangle [x0, y0, x1, y1] enclosing every lit span of the prepared frame. */
void ss_opt_active_rect(uint32_t *out_rect4);

/* Raytraces horizontal scanlines [y_start, y_end) of the prepared frame into RGBA8888 with the
 * soft-shouldered filmic response. Pixels outside the exact per-scanline spans are 0xff000000.
 * Returns the lit pixel count. */
uint32_t ss_opt_render_rows(uint32_t y_start, uint32_t y_end, uint8_t *dst_rgba);

/* 1 when every scanline of [y_start, y_end) has an empty span (the band is pure #000000). */
uint32_t ss_opt_band_void(uint32_t y_start, uint32_t y_end);

/* Deterministic metrology audits on the prepared frame (see SS_PROBE_*). */
float ss_opt_probe(uint32_t which, uint32_t samples);

#ifdef __cplusplus
}
#endif

#endif /* SOFTSPACE_OPTICS_WASM_H */
