/* softspace_frozen_solver.c: the frozen base solver under the settling controller
 *
 * Runs the staged NeonMath-Softspace2 checkpoint (N4 Full-H32 carriers, 266,944 parameters:
 * a four-layer causal model whose two middle layers are repeated once per latent tick) exactly
 * as its authors' kernel does, with three differences that make it one solver on every machine:
 *
 *   1. No libc and no libm. exp, log, sin and cos are evaluated here in double precision from
 *      IEEE add and multiply alone, and sqrt is the processor's own correctly rounded instruction.
 *      Compiled with one rounding per operation (-ffp-contract=off; wasm32 has no fused multiply-add),
 *      the same checkpoint and the same seed give the same symbols on arm64, x86-64 and wasm32.
 *   2. Incremental decoding. Attention is causal, so the keys and values of earlier positions are
 *      kept and each position passes through each executed layer once. Work is counted in exactly
 *      those units: positions times executed layers.
 *   3. The number of latent ticks is an argument. The checkpoint was fitted with two; a deeper call
 *      repeats the middle layers again under the last fitted tick embedding.
 *
 * The weights are never written after fs_load: every caller reads one shared copy (the N2 state).
 * What a call produces stays in this module's scratch until the caller takes it.
 *
 * Checkpoint format, model law and scratchpad checker: NeonMath-PureSS (Apache-2.0),
 * substrate/src/neonmath_softspace2.c at e50e352. This file is written for this repository. */

#include <stdint.h>
#include <stddef.h>

#define FS_VOCAB 64
#define FS_MAX_SEQ 64
#define FS_MAX_D 64
#define FS_MAX_FF 256
#define FS_MAX_LAYERS 8
#define FS_MAX_HEADS 8
#define FS_MAX_STEPS 12
#define FS_MAX_TICKS 5
#define FS_MAX_PARAMS 300000u
#define FS_CKPT_CAP 1200000u
#define FS_TOK_PAD 0
#define FS_TOK_BOS 1
#define FS_TOK_EOS 2
#define FS_THOUGHT_CAP 80

typedef struct { uint32_t c0, c1, c2, c3; } fs_particle;

typedef struct {
    int n_layers, k_think, d_model, n_heads, d_head, d_ff, vocab, max_seq;
    uint32_t n_params;
} fs_config;

typedef struct {
    const float *w_tok;
    const float *e_think[4];
    const float *rms1[FS_MAX_LAYERS], *wq[FS_MAX_LAYERS], *wk[FS_MAX_LAYERS], *wv[FS_MAX_LAYERS], *wo[FS_MAX_LAYERS];
    const float *rms2[FS_MAX_LAYERS], *w_gate[FS_MAX_LAYERS], *w_up[FS_MAX_LAYERS], *w_down[FS_MAX_LAYERS];
    const float *rms_f;
} fs_view;

static uint8_t fs_ckpt[FS_CKPT_CAP];
static float fs_weights[2][FS_MAX_PARAMS]; /* 0 master (outer + inner carriers), 1 scout (outer carriers) */
static fs_view fs_views[2];
static fs_config fs_cfg;
static int fs_ready;
static uint32_t fs_inv_err;

static float fs_rope_cos[FS_MAX_SEQ][FS_MAX_D / 2];
static float fs_rope_sin[FS_MAX_SEQ][FS_MAX_D / 2];
static float fs_cache_k[FS_MAX_STEPS][FS_MAX_SEQ][FS_MAX_D];
static float fs_cache_v[FS_MAX_STEPS][FS_MAX_SEQ][FS_MAX_D];

static char fs_prompt[FS_MAX_SEQ];
static char fs_thought[FS_THOUGHT_CAP];
static char fs_second[FS_THOUGHT_CAP];
static double fs_last_logp_v;
static uint32_t fs_last_work_v;
static uint32_t fs_last_calls_v;
static uint64_t fs_rng_v;

static const char fs_vocab_chars[] =
    "   "
    "0123456789+-*/=^(),%>| "
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    "xyzabcdefghijk";

/* ── exact-order elementary functions (double precision, IEEE add and multiply only) ───────── */

static double fs_scale2(double x, int k)
{
    union { double d; uint64_t u; } v;
    while (k > 1000) { v.u = (uint64_t)(1023 + 1000) << 52; x *= v.d; k -= 1000; }
    while (k < -1000) { v.u = (uint64_t)(1023 - 1000) << 52; x *= v.d; k += 1000; }
    v.u = (uint64_t)(1023 + k) << 52;
    return x * v.d;
}

static double fs_exp_d(double x)
{
    if (x != x) return x;
    if (x > 709.0) return 1e308 * 1e308;
    if (x < -745.0) return 0.0;
    double kf = x * 1.4426950408889634074;
    int k = (int)(kf < 0.0 ? kf - 0.5 : kf + 0.5);
    double r = (x - (double)k * 6.93147180369123816490e-01) - (double)k * 1.90821492927058770002e-10;
    double p = 1.0 / 6227020800.0;
    p = p * r + 1.0 / 479001600.0;
    p = p * r + 1.0 / 39916800.0;
    p = p * r + 1.0 / 3628800.0;
    p = p * r + 1.0 / 362880.0;
    p = p * r + 1.0 / 40320.0;
    p = p * r + 1.0 / 5040.0;
    p = p * r + 1.0 / 720.0;
    p = p * r + 1.0 / 120.0;
    p = p * r + 1.0 / 24.0;
    p = p * r + 1.0 / 6.0;
    p = p * r + 0.5;
    p = p * r + 1.0;
    p = p * r + 1.0;
    return fs_scale2(p, k);
}

static double fs_log_d(double x)
{
    union { double d; uint64_t u; } v;
    if (!(x > 0.0)) return -1e308 * 1e308;
    v.d = x;
    int e = (int)((v.u >> 52) & 0x7FFu) - 1023;
    if (e == -1023) { v.d = x * 18014398509481984.0; e = (int)((v.u >> 52) & 0x7FFu) - 1023 - 54; }
    v.u = (v.u & 0x000FFFFFFFFFFFFFu) | ((uint64_t)1023 << 52);
    double m = v.d;
    if (m > 1.4142135623730951) { m *= 0.5; e++; }
    double z = (m - 1.0) / (m + 1.0);
    double z2 = z * z;
    double s = 1.0 / 23.0;
    s = s * z2 + 1.0 / 21.0;
    s = s * z2 + 1.0 / 19.0;
    s = s * z2 + 1.0 / 17.0;
    s = s * z2 + 1.0 / 15.0;
    s = s * z2 + 1.0 / 13.0;
    s = s * z2 + 1.0 / 11.0;
    s = s * z2 + 1.0 / 9.0;
    s = s * z2 + 1.0 / 7.0;
    s = s * z2 + 1.0 / 5.0;
    s = s * z2 + 1.0 / 3.0;
    s = s * z2 + 1.0;
    return (double)e * 6.93147180559945309417e-01 + 2.0 * z * s;
}

/* sin and cos of a >= 0 by reduction to |r| <= pi/4 with a three-part pi/2 */
static void fs_sincos_d(double a, double *sn, double *cs)
{
    double kf = a * 6.36619772367581382433e-01;
    int k = (int)(kf + 0.5);
    double r = ((a - (double)k * 1.57079632673412561417e+00) - (double)k * 6.07710050650619224932e-11) - (double)k * 2.02226624879595063154e-21;
    double r2 = r * r;
    double s = -1.0 / 121645100408832000.0;
    s = s * r2 + 1.0 / 355687428096000.0;
    s = s * r2 - 1.0 / 1307674368000.0;
    s = s * r2 + 1.0 / 6227020800.0;
    s = s * r2 - 1.0 / 39916800.0;
    s = s * r2 + 1.0 / 362880.0;
    s = s * r2 - 1.0 / 5040.0;
    s = s * r2 + 1.0 / 120.0;
    s = s * r2 - 1.0 / 6.0;
    s = s * r2 + 1.0;
    s = s * r;
    double c = 1.0 / 6402373705728000.0;
    c = c * r2 - 1.0 / 20922789888000.0;
    c = c * r2 + 1.0 / 87178291200.0;
    c = c * r2 - 1.0 / 479001600.0;
    c = c * r2 + 1.0 / 3628800.0;
    c = c * r2 - 1.0 / 40320.0;
    c = c * r2 + 1.0 / 720.0;
    c = c * r2 - 1.0 / 24.0;
    c = c * r2 + 0.5;
    c = 1.0 - c * r2;
    switch (k & 3) {
        case 0: *sn = s; *cs = c; break;
        case 1: *sn = c; *cs = -s; break;
        case 2: *sn = -s; *cs = -c; break;
        default: *sn = -c; *cs = s; break;
    }
}

static float fs_expf(float x) { return (float)fs_exp_d((double)x); }
static float fs_logf(float x) { return (float)fs_log_d((double)x); }
static float fs_sqrtf(float x) { return __builtin_sqrtf(x); }

/* ── N4 Full-H32 carriers ───────────────────────────────────────────────────────────────── */

static uint32_t fs_rotl32(uint32_t x, uint32_t r) { return (x << r) | (x >> (32u - r)); }
static float fs_u32_to_f32(uint32_t u) { union { uint32_t u; float f; } v; v.u = u; return v.f; }
static uint32_t fs_le32(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

static uint32_t fs_mac32(uint32_t c0, uint32_t c1, uint32_t c2, uint32_t gidx)
{
    uint32_t h = c0 ^ fs_rotl32(c1, 11u) ^ fs_rotl32(c2, 23u) ^ (gidx * 0x9E3779B9u);
    h ^= h >> 16u; h *= 0x85EBCA6Bu;
    h ^= h >> 13u; h *= 0xC2B2AE35u;
    h ^= h >> 16u;
    return h;
}

static uint64_t fs_dec56(fs_particle p, uint32_t gidx, uint32_t *ok)
{
    *ok = (p.c3 == fs_mac32(p.c0, p.c1, p.c2, gidx)) ? 1u : 0u;
    uint32_t m0 = p.c0 & 0x007FFFFFu, m1 = p.c1 & 0x007FFFFFu, m2 = p.c2 & 0x007FFFFFu;
    uint32_t lo32_e = m0 | ((m1 & 0x1FFu) << 23u);
    uint32_t hi24_e = ((m1 >> 9u) & 0x3FFFu) | ((m2 & 0x3FFu) << 14u);
    uint32_t lo32 = lo32_e ^ (gidx * 2654435761u + 0x9E3779B9u);
    uint32_t hi24 = (hi24_e ^ ((gidx * 2246822519u + 0x85EBCA6Bu) & 0xFFFFFFu)) & 0xFFFFFFu;
    return ((uint64_t)lo32) | (((uint64_t)hi24) << 32u);
}

static uint32_t fs_sign_mask32(uint32_t blk)
{
    uint32_t x = blk * 0x9E3779B9u ^ 0xA5A5A5A5u;
    x ^= x >> 16u; x *= 0x85EBCA6Bu; x ^= x >> 13u; x *= 0xC2B2AE35u; x ^= x >> 16u;
    return x;
}

static void fs_fwht32(float v[32])
{
    const float inv_s = 0.17677669529663688f;
    for (int len = 1; len < 32; len <<= 1)
        for (int i = 0; i < 32; i += (len << 1))
            for (int j = 0; j < len; ++j) {
                float a = v[i + j], b = v[i + j + len];
                v[i + j] = a + b;
                v[i + j + len] = a - b;
            }
    for (int i = 0; i < 32; ++i) v[i] *= inv_s;
}

static fs_particle fs_particle_at(const uint8_t *slab, uint32_t idx)
{
    fs_particle p;
    const uint8_t *b = slab + (size_t)idx * 16u;
    p.c0 = fs_le32(b); p.c1 = fs_le32(b + 4); p.c2 = fs_le32(b + 8); p.c3 = fs_le32(b + 12);
    return p;
}

static void fs_unpack_levels(const uint64_t b[4], float step, float v[32], int add)
{
    for (int i = 0; i < 32; ++i) {
        int part = i < 9 ? 0 : i < 18 ? 1 : i < 27 ? 2 : 3;
        int at = i < 9 ? i : i < 18 ? i - 9 : i < 27 ? i - 18 : i - 27;
        float q = (float)((int)((b[part] >> (6 * at)) & 63u) - 32) * step;
        v[i] = add ? v[i] + q : q;
    }
}

static uint32_t fs_decode_n4(const uint8_t *outer, const uint8_t *inner, float *w, uint32_t n_params, int use_inner)
{
    uint32_t n_blocks = n_params / 32u, inv_err = 0;
    for (uint32_t blk = 0; blk < n_blocks; ++blk) {
        uint32_t gp = blk * 4u, ok[4];
        uint64_t b[4];
        float v[32];
        for (uint32_t k = 0; k < 4; ++k) b[k] = fs_dec56(fs_particle_at(outer, gp + k), gp + k, &ok[k]);
        if (!ok[0] || !ok[1] || !ok[2] || !ok[3]) inv_err++;
        uint32_t d1_bits = (uint32_t)((b[0] >> 54u) & 3u) | ((uint32_t)((b[1] >> 54u) & 3u) << 2u)
                         | ((uint32_t)((b[2] >> 54u) & 3u) << 4u) | ((uint32_t)((b[3] >> 30u) & 0x3FFFFFFu) << 6u);
        fs_unpack_levels(b, fs_u32_to_f32(d1_bits), v, 0);
        if (use_inner) {
            for (uint32_t k = 0; k < 4; ++k) b[k] = fs_dec56(fs_particle_at(inner, gp + k), gp + k, &ok[k]);
            if (!ok[0] || !ok[1] || !ok[2] || !ok[3]) inv_err++;
            uint32_t d2_bits = (uint32_t)((b[0] >> 54u) & 3u) | ((uint32_t)((b[1] >> 54u) & 3u) << 2u)
                             | ((uint32_t)((b[2] >> 54u) & 3u) << 4u) | ((uint32_t)((b[3] >> 30u) & 0x3FFFFFFu) << 6u);
            fs_unpack_levels(b, fs_u32_to_f32(d2_bits), v, 1);
        }
        fs_fwht32(v);
        uint32_t smask = fs_sign_mask32(blk);
        for (int i = 0; i < 32; ++i) w[blk * 32u + (uint32_t)i] = ((smask >> i) & 1u) ? -v[i] : v[i];
    }
    return inv_err;
}

static void fs_map(const fs_config *c, const float *base, fs_view *v)
{
    size_t off = 0, D = (size_t)c->d_model, FF = (size_t)c->d_ff, V = (size_t)c->vocab;
    v->w_tok = base + off; off += V * D;
    for (int tk = 0; tk < c->k_think; ++tk) { v->e_think[tk] = base + off; off += D; }
    for (int l = 0; l < c->n_layers; ++l) {
        v->rms1[l] = base + off; off += D;
        v->wq[l] = base + off; off += D * D;
        v->wk[l] = base + off; off += D * D;
        v->wv[l] = base + off; off += D * D;
        v->wo[l] = base + off; off += D * D;
        v->rms2[l] = base + off; off += D;
        v->w_gate[l] = base + off; off += D * FF;
        v->w_up[l] = base + off; off += D * FF;
        v->w_down[l] = base + off; off += FF * D;
    }
    v->rms_f = base + off;
}

uint8_t *fs_ckpt_ptr(void) { return fs_ckpt; }
uint32_t fs_ckpt_cap(void) { return FS_CKPT_CAP; }
char *fs_prompt_ptr(void) { return fs_prompt; }
const char *fs_thought_ptr(void) { return fs_thought; }
const char *fs_second_ptr(void) { return fs_second; }
double fs_last_logp(void) { return fs_last_logp_v; }
uint32_t fs_last_work(void) { return fs_last_work_v; }
uint32_t fs_last_calls(void) { return fs_last_calls_v; }
uint64_t fs_rng_state(void) { return fs_rng_v; }
uint32_t fs_mac_errors(void) { return fs_inv_err; }
uint32_t fs_param_count(void) { return fs_ready ? fs_cfg.n_params : 0u; }
int fs_fitted_ticks(void) { return fs_ready ? fs_cfg.k_think : 0; }

/* Reads the checkpoint held in fs_ckpt_ptr()[0 .. len). 0 loaded; negative: what does not hold. */
int fs_load(uint32_t len)
{
    fs_ready = 0;
    if (len < 56u || len > FS_CKPT_CAP) return -1;
    if (fs_le32(fs_ckpt) != 0x4E345333u || fs_le32(fs_ckpt + 4) != 3u) return -2;
    fs_config c;
    c.n_layers = (int)fs_le32(fs_ckpt + 8);
    c.k_think = (int)fs_le32(fs_ckpt + 12);
    c.d_model = (int)fs_le32(fs_ckpt + 16);
    c.n_heads = (int)fs_le32(fs_ckpt + 20);
    c.d_ff = (int)fs_le32(fs_ckpt + 24);
    c.vocab = (int)fs_le32(fs_ckpt + 28);
    c.max_seq = (int)fs_le32(fs_ckpt + 32);
    if (fs_le32(fs_ckpt + 44) != 0u) return -3;
    c.n_params = fs_le32(fs_ckpt + 40);
    if (c.n_layers < 3 || c.n_layers > FS_MAX_LAYERS || c.k_think < 1 || c.k_think > 4) return -3;
    if (c.d_model < 8 || c.d_model > FS_MAX_D || c.n_heads < 1 || c.n_heads > FS_MAX_HEADS || c.d_model % c.n_heads != 0) return -3;
    c.d_head = c.d_model / c.n_heads;
    if ((c.d_head & 1) != 0 || c.d_ff < 1 || c.d_ff > FS_MAX_FF || c.vocab != FS_VOCAB || c.max_seq != FS_MAX_SEQ) return -3;
    uint32_t per_l = (uint32_t)(2 * c.d_model + 4 * c.d_model * c.d_model + 3 * c.d_model * c.d_ff);
    uint32_t raw = (uint32_t)(c.vocab * c.d_model + c.k_think * c.d_model) + (uint32_t)c.n_layers * per_l + (uint32_t)c.d_model;
    if (c.n_params != ((raw + 31u) & ~31u) || c.n_params > FS_MAX_PARAMS) return -3;
    uint32_t np = (c.n_params / 32u) * 4u;
    if (len != 56u + 2u * np * 16u) return -4;
    const uint8_t *outer = fs_ckpt + 56, *inner = outer + (size_t)np * 16u;
    fs_inv_err = fs_decode_n4(outer, inner, fs_weights[0], c.n_params, 1);
    fs_inv_err += fs_decode_n4(outer, inner, fs_weights[1], c.n_params, 0);
    if (fs_inv_err != 0u) return -5;
    fs_cfg = c;
    fs_map(&fs_cfg, fs_weights[0], &fs_views[0]);
    fs_map(&fs_cfg, fs_weights[1], &fs_views[1]);
    double ln_base = fs_log_d(10000.0);
    for (int pos = 0; pos < FS_MAX_SEQ; ++pos)
        for (int i = 0; i < c.d_head / 2; ++i) {
            float p = (float)fs_exp_d(((double)(2.0f * (float)i) / (double)(float)c.d_head) * ln_base);
            float freq = 1.0f / p;
            float ang = (float)pos * freq;
            double sn, cs;
            fs_sincos_d((double)ang, &sn, &cs);
            fs_rope_cos[pos][i] = (float)cs;
            fs_rope_sin[pos][i] = (float)sn;
        }
    fs_ready = 1;
    return 0;
}

/* ── the forward law, one position at a time ───────────────────────────────────────────────── */

static void fs_matvec(const float *x, const float *w, float *y, int k_dim, int n_dim)
{
    for (int n = 0; n < n_dim; ++n) y[n] = 0.0f;
    for (int k = 0; k < k_dim; ++k) {
        float xk = x[k];
        const float *wk = w + (size_t)k * (size_t)n_dim;
        for (int n = 0; n < n_dim; ++n) y[n] += xk * wk[n];
    }
}

static void fs_rmsnorm(const float *x, const float *g, float *y, int d_dim)
{
    float ss = 0.0f;
    for (int d = 0; d < d_dim; ++d) ss += x[d] * x[d];
    float ir = 1.0f / fs_sqrtf(ss / (float)d_dim + 1e-5f);
    for (int d = 0; d < d_dim; ++d) y[d] = x[d] * ir * g[d];
}

static void fs_rope(float *vec, int pos, int heads, int d_head)
{
    for (int h = 0; h < heads; ++h) {
        float *p = vec + h * d_head;
        for (int i = 0; i < d_head / 2; ++i) {
            float c = fs_rope_cos[pos][i], s = fs_rope_sin[pos][i], a = p[2 * i], b = p[2 * i + 1];
            p[2 * i] = a * c - b * s;
            p[2 * i + 1] = a * s + b * c;
        }
    }
}

static int fs_schedule(const fs_config *c, int ticks, int phys[FS_MAX_STEPS], int tick[FS_MAX_STEPS])
{
    int s = 0;
    phys[s] = 0; tick[s] = -1; s++;
    for (int tk = 0; tk < ticks; ++tk)
        for (int l = 1; l < c->n_layers - 1; ++l) {
            phys[s] = l;
            tick[s] = (l == 1) ? (tk < c->k_think ? tk : c->k_think - 1) : -1;
            s++;
        }
    phys[s] = c->n_layers - 1; tick[s] = -1; s++;
    return s;
}

/* Position `t` holding token `tok`: fills logits. Positions 0 .. t-1 of this call are in the cache. */
static void fs_step(const fs_view *w, int steps, const int *phys, const int *tick, int t, int tok, float *logits)
{
    const fs_config *c = &fs_cfg;
    int D = c->d_model, H = c->n_heads, Dh = c->d_head, FF = c->d_ff;
    float x[FS_MAX_D], xn[FS_MAX_D], q[FS_MAX_D], ao[FS_MAX_D], xmid[FS_MAX_D], row[FS_MAX_SEQ];
    float fg[FS_MAX_FF], fu[FS_MAX_FF], fh[FS_MAX_FF], proj[FS_MAX_D];
    float scale = 1.0f / fs_sqrtf((float)Dh);
    for (int d = 0; d < D; ++d) x[d] = w->w_tok[(size_t)tok * (size_t)D + (size_t)d];
    for (int st = 0; st < steps; ++st) {
        int l = phys[st];
        if (tick[st] >= 0) {
            const float *et = w->e_think[tick[st]];
            for (int d = 0; d < D; ++d) x[d] = x[d] + et[d];
        }
        fs_rmsnorm(x, w->rms1[l], xn, D);
        fs_matvec(xn, w->wq[l], q, D, D);
        fs_matvec(xn, w->wk[l], fs_cache_k[st][t], D, D);
        fs_matvec(xn, w->wv[l], fs_cache_v[st][t], D, D);
        fs_rope(q, t, H, Dh);
        fs_rope(fs_cache_k[st][t], t, H, Dh);
        for (int d = 0; d < D; ++d) ao[d] = 0.0f;
        for (int h = 0; h < H; ++h) {
            const float *qh = q + h * Dh;
            float mx = -1e30f;
            for (int s = 0; s <= t; ++s) {
                const float *ks = fs_cache_k[st][s] + h * Dh;
                float dot = 0.0f;
                for (int i = 0; i < Dh; ++i) dot += qh[i] * ks[i];
                float sc = dot * scale;
                row[s] = sc;
                if (sc > mx) mx = sc;
            }
            float sum = 0.0f;
            for (int s = 0; s <= t; ++s) { row[s] = fs_expf(row[s] - mx); sum += row[s]; }
            float invs = 1.0f / sum;
            float *aoh = ao + h * Dh;
            for (int s = 0; s <= t; ++s) {
                float p = row[s] * invs;
                const float *vs = fs_cache_v[st][s] + h * Dh;
                for (int i = 0; i < Dh; ++i) aoh[i] += p * vs[i];
            }
        }
        fs_matvec(ao, w->wo[l], proj, D, D);
        for (int d = 0; d < D; ++d) xmid[d] = proj[d] + x[d];
        fs_rmsnorm(xmid, w->rms2[l], xn, D);
        fs_matvec(xn, w->w_gate[l], fg, D, FF);
        fs_matvec(xn, w->w_up[l], fu, D, FF);
        for (int i = 0; i < FF; ++i) {
            float g = fg[i];
            float sig = 1.0f / (1.0f + fs_expf(-g));
            fh[i] = (g * sig) * fu[i];
        }
        fs_matvec(fh, w->w_down[l], proj, FF, D);
        for (int d = 0; d < D; ++d) x[d] = proj[d] + xmid[d];
    }
    fs_rmsnorm(x, w->rms_f, xn, D);
    for (int v = 0; v < c->vocab; ++v) {
        const float *wv = w->w_tok + (size_t)v * (size_t)D;
        float s = 0.0f;
        for (int d = 0; d < D; ++d) s += xn[d] * wv[d];
        logits[v] = s;
    }
}

static uint64_t fs_xorshift64(uint64_t *s)
{
    uint64_t x = *s; x ^= x << 13u; x ^= x >> 7u; x ^= x << 17u; return (*s = x);
}

static int fs_char_to_tok(char ch)
{
    for (int i = 3; i < FS_VOCAB; ++i) if (fs_vocab_chars[i] == ch) return i;
    return 25;
}

/* One thought for `prompt` into `out`. Returns its length; the mean log-probability a symbol was
 * given at temperature 1 goes to *avg_logp and positions times executed layers to *work. */
static int fs_generate(int which, int ticks, const char *prompt, char *out, int max_gen, float temp, uint64_t *rng, double *avg_logp, uint32_t *work)
{
    int phys[FS_MAX_STEPS], tick[FS_MAX_STEPS], seq[FS_MAX_SEQ];
    float logits[FS_VOCAB], probs[FS_VOCAB];
    const fs_view *w = &fs_views[which];
    int steps = fs_schedule(&fs_cfg, ticks, phys, tick);
    int len = 0, out_pos = 0, done = 0;
    double logp_sum = 0.0;
    seq[len++] = FS_TOK_BOS;
    for (int i = 0; prompt[i] && len < FS_MAX_SEQ - 2; ++i) seq[len++] = fs_char_to_tok(prompt[i]);
    for (int t = 0; t < len - 1; ++t) fs_step(w, steps, phys, tick, t, seq[t], logits);
    for (int step = 0; step < max_gen && len < FS_MAX_SEQ - 1; ++step) {
        fs_step(w, steps, phys, tick, len - 1, seq[len - 1], logits);
        done = len;
        float mx = logits[0];
        for (int v = 1; v < FS_VOCAB; ++v) if (logits[v] > mx) mx = logits[v];
        float inv_t = (temp > 1e-4f) ? (1.0f / temp) : 1.0f, sum = 0.0f;
        for (int v = 0; v < FS_VOCAB; ++v) { probs[v] = fs_expf((logits[v] - mx) * inv_t); sum += probs[v]; }
        int chosen = 0;
        if (temp <= 1e-4f) {
            for (int v = 1; v < FS_VOCAB; ++v) if (logits[v] > logits[chosen]) chosen = v;
        } else {
            float u = (float)((fs_xorshift64(rng) >> 40u) & 0xFFFFFFu) / 16777216.0f * sum, acc = 0.0f;
            for (int v = 0; v < FS_VOCAB; ++v) { acc += probs[v]; if (u <= acc) { chosen = v; break; } }
        }
        float s1 = 0.0f;
        for (int v = 0; v < FS_VOCAB; ++v) s1 += fs_expf(logits[v] - mx);
        logp_sum += (double)(logits[chosen] - mx - fs_logf(s1));
        if (chosen == FS_TOK_EOS || chosen == FS_TOK_PAD) break;
        seq[len++] = chosen;
        out[out_pos++] = (chosen >= 3 && chosen < FS_VOCAB) ? fs_vocab_chars[chosen] : '?';
    }
    out[out_pos] = '\0';
    *avg_logp = out_pos > 0 ? logp_sum / (double)out_pos : -10.0;
    *work = (uint32_t)(done > 0 ? done : len - 1) * (uint32_t)steps;
    return out_pos;
}

/* ── the scratchpad checker: internal consistency only, the answer is never consulted ──────── */

static int fs_strlen(const char *s) { int n = 0; while (s[n]) n++; return n; }
static int fs_starts(const char *s, const char *p) { while (*p) { if (*s++ != *p++) return 0; } return 1; }
static int fs_streq(const char *a, const char *b) { while (*a && *a == *b) { a++; b++; } return *a == *b; }
static const char *fs_find(const char *s, const char *p)
{
    for (; *s; ++s) if (fs_starts(s, p)) return s;
    return 0;
}
static const char *fs_final_slice(const char *s)
{
    const char *eq = 0;
    for (const char *p = s; *p; ++p) if (*p == '=') eq = p;
    return eq ? eq + 1 : s;
}
static int fs_is_space(char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; }

/* One integer with optional leading blanks and sign; returns the position after it, or 0. */
static const char *fs_int(const char *s, int *out)
{
    while (fs_is_space(*s)) s++;
    int neg = 0;
    if (*s == '+' || *s == '-') { neg = (*s == '-'); s++; }
    if (*s < '0' || *s > '9') return 0;
    long long v = 0;
    while (*s >= '0' && *s <= '9') { if (v < 100000000000LL) v = v * 10 + (*s - '0'); s++; }
    if (v > 2000000000LL) v = 2000000000LL;
    *out = (int)(neg ? -v : v);
    return s;
}

/* Reads integers out of `s` along `fmt` ('d' = one integer, any other character = itself).
 * Returns how many integers were read before the first mismatch. */
static int fs_scan(const char *s, const char *fmt, int *out)
{
    int n = 0;
    for (; *fmt; ++fmt) {
        if (*fmt == 'd') {
            s = fs_int(s, &out[n]);
            if (!s) return n;
            n++;
        } else {
            if (*s != *fmt) return n;
            s++;
        }
    }
    return n;
}
static int fs_atoi(const char *s) { int v[1] = { 0 }; return fs_scan(s, "d", v) == 1 ? v[0] : 0; }
static int fs_inv_pair(char a, char b) { return (a == 'x' && b == 'X') || (a == 'X' && b == 'x') || (a == 'y' && b == 'Y') || (a == 'Y' && b == 'y'); }

/* 2 the scratchpad verifies itself step by step; 1 nothing to verify or not fully; 0 it contradicts itself */
int fs_check(const char *prompt, const char *thought)
{
    int v[16], p[4];
    if (!thought[0]) return 0;
    const char *ans = fs_final_slice(thought);
    if (!ans[0]) return 0;
    if (fs_starts(prompt, "ADD ")) {
        if (fs_scan(thought, "d+d=d,d|d+d+d=d,d|d+d+d=d,d=d", v) == 15) {
            if (fs_scan(prompt + 4, "d+d", p) == 2) {
                int pa = p[0], pb = p[1];
                if (v[0] == pa % 10 && v[1] == pb % 10 && v[4] == (pa / 10) % 10 && v[5] == (pb / 10) % 10 && v[9] == pa / 100 && v[10] == pb / 100
                    && v[2] >= 0 && v[2] <= 9 && v[7] >= 0 && v[7] <= 9 && v[12] >= 0 && v[12] <= 9
                    && (v[3] == 0 || v[3] == 1) && (v[8] == 0 || v[8] == 1) && (v[13] == 0 || v[13] == 1)
                    && v[6] == v[3] && v[11] == v[8] && (v[2] + 10 * v[7] + 100 * v[12] + 1000 * v[13] == v[14])
                    && (v[0] + v[1] == v[2] + 10 * v[3]) && (v[4] + v[5] + v[6] == v[7] + 10 * v[8]) && (v[9] + v[10] + v[11] == v[12] + 10 * v[13]))
                    return 2;
            }
            return 1;
        }
        return 0;
    }
    if (fs_starts(prompt, "SUB ")) {
        if (fs_scan(thought, "d-d=d,d|d-d-d=d,d|d-d-d=d=d", v) == 14) {
            if (fs_scan(prompt + 4, "d-d", p) == 2) {
                int pa = p[0], pb = p[1];
                if (v[0] == pa % 10 && v[1] == pb % 10 && v[4] == (pa / 10) % 10 && v[5] == (pb / 10) % 10 && v[9] == pa / 100 && v[10] == pb / 100
                    && v[2] >= 0 && v[2] <= 9 && v[7] >= 0 && v[7] <= 9 && v[12] >= 0 && v[12] <= 9
                    && (v[3] == 0 || v[3] == 1) && (v[8] == 0 || v[8] == 1)
                    && v[6] == v[3] && v[11] == v[8] && (v[2] + 10 * v[7] + 100 * v[12] == v[13])
                    && (v[0] - v[1] + 10 * v[3] == v[2]) && (v[4] - v[5] - v[6] + 10 * v[8] == v[7]) && (v[9] - v[10] - v[11] == v[12]))
                    return 2;
            }
            return 1;
        }
        return 0;
    }
    if (fs_starts(prompt, "REDUCE ")) {
        if (fs_streq(ans, "1")) return 2;
        int n = fs_strlen(ans);
        for (int i = 0; i < n; ++i) {
            if (ans[i] != 'x' && ans[i] != 'X' && ans[i] != 'y' && ans[i] != 'Y') return 0;
            if (i + 1 < n && fs_inv_pair(ans[i], ans[i + 1])) return 0;
        }
        return 2;
    }
    if (fs_starts(prompt, "SOLVE ")) {
        /* a x (+|-) b = c: put the answer back into the equation */
        int a = 0, rest[2];
        const char *q = fs_int(prompt + 6, &a);
        if (q && q[0] == 'x' && q[1] != '\0' && fs_scan(q + 2, "d=d", rest) == 2) {
            int x = fs_atoi(ans);
            int lhs = (q[1] == '+') ? (a * x + rest[0]) : (a * x - rest[0]);
            return (lhs == rest[1]) ? 2 : 0;
        }
    }
    if (fs_starts(prompt, "GCD ")) {
        if (fs_scan(prompt + 4, "d,d", p) == 2) {
            int g = fs_atoi(ans);
            if (g > 0 && (p[0] % g == 0) && (p[1] % g == 0) && fs_find(thought, ",0=") != 0) return 2;
            return 0;
        }
    }
    if (fs_starts(prompt, "MUL ")) {
        if (fs_scan(prompt + 4, "d*d", p) == 2 && fs_scan(thought, "d*d=d|d*d=d|d+d=d", v) == 9) {
            if (v[0] == p[0] && v[3] == p[0] && v[1] == (p[1] % 10) && v[4] == (p[1] / 10)
                && v[2] == v[0] * v[1] && v[5] == v[3] * v[4] && v[6] == v[2] && v[7] == v[5] * 10 && v[6] + v[7] == v[8])
                return 2;
            return 1;
        }
        return 1;
    }
    if (fs_starts(prompt, "DIFF ")) {
        int has_x4 = fs_find(prompt, "x^4") != 0, has_x3 = fs_find(prompt, "x^3") != 0;
        if (has_x4) return (fs_find(ans, "x^3+") && fs_find(ans, "x^2+") && fs_find(ans, "x+")) ? 1 : 0;
        if (has_x3) return (fs_find(ans, "x^2+") && fs_find(ans, "x+")) ? 1 : 0;
        return fs_find(ans, "x+") != 0 ? 1 : 0;
    }
    return 1;
}

int fs_gate(void) { return fs_check(fs_prompt, fs_thought); }

/* ── entry points ───────────────────────────────────────────────────────────────────────── */

static void fs_copy(char *dst, const char *src, int cap)
{
    int i = 0;
    for (; i < cap - 1 && src[i]; ++i) dst[i] = src[i];
    dst[i] = '\0';
}

/* One thought for the prompt in fs_prompt_ptr(). which: 0 master weights, 1 scout weights.
 * ticks: latent ticks on the middle layers (the fitted number, or more to deepen). temp 0 = the
 * most probable symbol each step. Returns the thought's length, or -1. The thought is at
 * fs_thought_ptr(); fs_last_logp(), fs_last_work() and fs_rng_state() describe the call. */
int fs_think(int which, int ticks, float temp, uint64_t seed, int max_gen)
{
    if (!fs_ready || which < 0 || which > 1 || ticks < 1 || ticks > FS_MAX_TICKS || max_gen < 1 || max_gen > 60) return -1;
    if (2 + (fs_cfg.n_layers - 2) * ticks > FS_MAX_STEPS) return -1;
    uint64_t rng = seed ? seed : 0x9E3779B97F4A7C15u;
    fs_prompt[FS_MAX_SEQ - 1] = '\0';
    int n = fs_generate(which, ticks, fs_prompt, fs_thought, max_gen, temp, &rng, &fs_last_logp_v, &fs_last_work_v);
    fs_last_calls_v = 1;
    fs_rng_v = rng;
    return n;
}

/* The standing method: sixteen thoughts of the same prompt (master and scout at temperature 0,
 * fourteen sampled), each scored by its own probability and the checker, the best-supported final
 * answer wins. The winner is at fs_thought_ptr(); the vote without the checker at fs_second_ptr().
 * Returns the winner's checker verdict, or -1. */
int fs_flat16(uint64_t seed)
{
    static const float temps[16] = { 0.00f, 0.00f, 0.25f, 0.30f, 0.35f, 0.40f, 0.45f, 0.50f, 0.55f, 0.60f, 0.65f, 0.70f, 0.75f, 0.80f, 0.85f, 0.90f };
    static char thoughts[16][FS_THOUGHT_CAP];
    double raw[16], scored[16];
    int gates[16];
    uint32_t work = 0;
    if (!fs_ready) return -1;
    uint64_t rng = seed ? seed : 0x9E3779B97F4A7C15u;
    fs_prompt[FS_MAX_SEQ - 1] = '\0';
    for (int b = 0; b < 16; ++b) {
        double lp;
        uint32_t wk;
        fs_generate(b == 1 ? 1 : 0, fs_cfg.k_think, fs_prompt, thoughts[b], 50, temps[b], &rng, &lp, &wk);
        work += wk;
        gates[b] = fs_check(fs_prompt, thoughts[b]);
        raw[b] = fs_exp_d(lp);
        scored[b] = raw[b] * (gates[b] == 2 ? 25.0 : (gates[b] == 1 ? 1.0 : 0.005));
    }
    double best_raw = -1.0, best = -1.0;
    int win_raw = 0, win = 0;
    for (int b = 0; b < 16; ++b) {
        double vr = 0.0, vs = 0.0;
        for (int j = 0; j < 16; ++j)
            if (fs_streq(fs_final_slice(thoughts[b]), fs_final_slice(thoughts[j]))) { vr += raw[j]; vs += scored[j]; }
        if (vr > best_raw) { best_raw = vr; win_raw = b; }
        if (vs > best) { best = vs; win = b; }
    }
    fs_copy(fs_thought, thoughts[win], FS_THOUGHT_CAP);
    fs_copy(fs_second, thoughts[win_raw], FS_THOUGHT_CAP);
    fs_last_logp_v = fs_log_d(raw[win] > 0.0 ? raw[win] : 1e-300);
    fs_last_work_v = work;
    fs_last_calls_v = 16;
    fs_rng_v = rng;
    return gates[win];
}

#ifdef FS_FREESTANDING
/* wasm32 without a C library: the two routines a compiler may call on its own */
void *memset(void *dst, int c, size_t n) { unsigned char *d = (unsigned char *)dst; while (n--) *d++ = (unsigned char)c; return dst; }
void *memcpy(void *dst, const void *src, size_t n) { unsigned char *d = (unsigned char *)dst; const unsigned char *s = (const unsigned char *)src; while (n--) *d++ = *s++; return dst; }
#endif

#ifdef FS_NATIVE_CLI
/* Line protocol on stdin (one reply line per command), for experiments and differential checks:
 *   think <which> <ticks> <temp> <seed> <max_gen> <prompt>   ->  OK <len> <gate> <logp> <work> <rng> <thought>
 *   flat16 <seed> <prompt>                                   ->  OK <gate> <work> <thought>\t<second>
 *   check <prompt>\t<thought>                                ->  OK <gate>                         */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv)
{
    static char line[512];
    if (argc < 2) { fprintf(stderr, "usage: %s <checkpoint.n4ss>\n", argv[0]); return 2; }
    FILE *f = fopen(argv[1], "rb");
    if (!f) { fprintf(stderr, "cannot open %s\n", argv[1]); return 2; }
    size_t n = fread(fs_ckpt_ptr(), 1, FS_CKPT_CAP, f);
    fclose(f);
    int rc = fs_load((uint32_t)n);
    if (rc != 0) { fprintf(stderr, "checkpoint refused: %d\n", rc); return 3; }
    printf("READY params=%u ticks=%d mac_errors=%u\n", fs_param_count(), fs_fitted_ticks(), fs_mac_errors());
    fflush(stdout);
    while (fgets(line, sizeof(line), stdin)) {
        size_t len = strlen(line);
        while (len > 0 && (line[len - 1] == '\n' || line[len - 1] == '\r')) line[--len] = '\0';
        if (strncmp(line, "think ", 6) == 0) {
            int which = 0, ticks = 0, max_gen = 0, used = 0;
            double temp = 0.0;
            unsigned long long seed = 0;
            if (sscanf(line + 6, "%d %d %lf %llu %d %n", &which, &ticks, &temp, &seed, &max_gen, &used) < 5) { puts("ERR args"); fflush(stdout); continue; }
            strncpy(fs_prompt_ptr(), line + 6 + used, FS_MAX_SEQ - 1);
            int got = fs_think(which, ticks, (float)temp, (uint64_t)seed, max_gen);
            if (got < 0) puts("ERR think");
            else printf("OK %d %d %.17g %u %llu %s\n", got, fs_gate(), fs_last_logp(), fs_last_work(), (unsigned long long)fs_rng_state(), fs_thought_ptr());
        } else if (strncmp(line, "flat16 ", 7) == 0) {
            unsigned long long seed = 0;
            int used = 0;
            if (sscanf(line + 7, "%llu %n", &seed, &used) < 1) { puts("ERR args"); fflush(stdout); continue; }
            strncpy(fs_prompt_ptr(), line + 7 + used, FS_MAX_SEQ - 1);
            int gate = fs_flat16((uint64_t)seed);
            printf("OK %d %u %s\t%s\n", gate, fs_last_work(), fs_thought_ptr(), fs_second_ptr());
        } else if (strncmp(line, "check ", 6) == 0) {
            char *tab = strchr(line + 6, '\t');
            if (!tab) { puts("ERR args"); fflush(stdout); continue; }
            *tab = '\0';
            printf("OK %d\n", fs_check(line + 6, tab + 1));
        } else if (strcmp(line, "quit") == 0) {
            break;
        } else {
            puts("ERR command");
        }
        fflush(stdout);
    }
    return 0;
}
#endif
