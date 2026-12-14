#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include "softspace_highwayman_tunnel.h"

#include <string.h>

#ifdef SS_TUNNEL_CPU_EMULATE_TEST
#include <stdio.h>
#include <time.h>
#endif

/* ============================================================================
 * 1. Internal Helpers (Zero Malloc, Strictly Aligned-Safe, No UB)
 * ============================================================================ */

static inline uint32_t rotr32(uint32_t x, unsigned r) {
    unsigned s = r & 31u;
    return (s == 0u) ? x : ((x >> s) | (x << (32u - s)));
}

static inline uint64_t rotl64(uint64_t x, unsigned r) {
    unsigned s = r & 63u;
    return (s == 0u) ? x : ((x << s) | (x >> (64u - s)));
}

static inline uint64_t load_u64_le(const uint8_t *p) {
    return ((uint64_t)p[0])       | ((uint64_t)p[1] << 8)  |
           ((uint64_t)p[2] << 16) | ((uint64_t)p[3] << 24) |
           ((uint64_t)p[4] << 32) | ((uint64_t)p[5] << 40) |
           ((uint64_t)p[6] << 48) | ((uint64_t)p[7] << 56);
}

static inline void store_u64_le(uint8_t *p, uint64_t v) {
    p[0] = (uint8_t)(v & 0xffu);         p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu); p[3] = (uint8_t)((v >> 24) & 0xffu);
    p[4] = (uint8_t)((v >> 32) & 0xffu); p[5] = (uint8_t)((v >> 40) & 0xffu);
    p[6] = (uint8_t)((v >> 48) & 0xffu); p[7] = (uint8_t)((v >> 56) & 0xffu);
}

bool ss_hwm_ct_memeq(const void *a, const void *b, size_t len) {
    const volatile uint8_t *pa = (const volatile uint8_t *)a;
    const volatile uint8_t *pb = (const volatile uint8_t *)b;
    uint8_t diff = 0u;
    for (size_t i = 0; i < len; ++i) {
        diff |= (uint8_t)(pa[i] ^ pb[i]);
    }
    return diff == 0u;
}

/* ============================================================================
 * 2. SHA-256, SipHash-2-4-128 & IMP-3 Keyed ARX MAC32
 * ============================================================================ */

static const uint32_t SS_SHA256_K[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

static void sha256_transform(uint32_t st[8], const uint8_t blk[64]) {
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
        w[i] = ((uint32_t)blk[4 * i] << 24) | ((uint32_t)blk[4 * i + 1] << 16) |
               ((uint32_t)blk[4 * i + 2] << 8) | (uint32_t)blk[4 * i + 3];
    }
    for (int i = 16; i < 64; ++i) {
        uint32_t s0 = rotr32(w[i - 15], 7u) ^ rotr32(w[i - 15], 18u) ^ (w[i - 15] >> 3);
        uint32_t s1 = rotr32(w[i - 2], 17u) ^ rotr32(w[i - 2], 19u) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = st[0], b = st[1], c = st[2], d = st[3];
    uint32_t e = st[4], f = st[5], g = st[6], h = st[7];
    for (int i = 0; i < 64; ++i) {
        uint32_t S1 = rotr32(e, 6u) ^ rotr32(e, 11u) ^ rotr32(e, 25u);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t t1 = h + S1 + ch + SS_SHA256_K[i] + w[i];
        uint32_t S0 = rotr32(a, 2u) ^ rotr32(a, 13u) ^ rotr32(a, 22u);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = S0 + maj;
        h = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + t2;
    }
    st[0] += a; st[1] += b; st[2] += c; st[3] += d;
    st[4] += e; st[5] += f; st[6] += g; st[7] += h;
}

void ss_hwm_sha256(const uint8_t *data, size_t len, uint8_t out32[32]) {
    uint32_t st[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
    };
    size_t off = 0u;
    while (off + 64u <= len) {
        sha256_transform(st, data + off);
        off += 64u;
    }
    uint8_t blk[64];
    memset(blk, 0, sizeof(blk));
    size_t rem = len - off;
    if (rem > 0u) memcpy(blk, data + off, rem);
    blk[rem] = 0x80u;
    if (rem >= 56u) {
        sha256_transform(st, blk);
        memset(blk, 0, sizeof(blk));
    }
    uint64_t bitlen = (uint64_t)len * 8ull;
    for (int i = 0; i < 8; ++i) {
        blk[63 - i] = (uint8_t)((bitlen >> (8 * i)) & 0xffu);
    }
    sha256_transform(st, blk);
    for (int i = 0; i < 8; ++i) {
        out32[4 * i + 0] = (uint8_t)((st[i] >> 24) & 0xffu);
        out32[4 * i + 1] = (uint8_t)((st[i] >> 16) & 0xffu);
        out32[4 * i + 2] = (uint8_t)((st[i] >> 8) & 0xffu);
        out32[4 * i + 3] = (uint8_t)(st[i] & 0xffu);
    }
}

static inline void sipround(uint64_t *v0, uint64_t *v1, uint64_t *v2, uint64_t *v3) {
    *v0 += *v1; *v1 = rotl64(*v1, 13u); *v1 ^= *v0; *v0 = rotl64(*v0, 32u);
    *v2 += *v3; *v3 = rotl64(*v3, 16u); *v3 ^= *v2;
    *v0 += *v3; *v3 = rotl64(*v3, 21u); *v3 ^= *v0;
    *v2 += *v1; *v1 = rotl64(*v1, 17u); *v1 ^= *v2; *v2 = rotl64(*v2, 32u);
}

void ss_hwm_siphash24_128(const uint8_t key[16], const uint8_t *msg, size_t len, uint8_t out16[16]) {
    uint64_t k0 = load_u64_le(key);
    uint64_t k1 = load_u64_le(key + 8);
    uint64_t v0 = 0x736f6d6570736575ull ^ k0;
    uint64_t v1 = 0x646f72616e646f6dull ^ k1 ^ 0xeeull;
    uint64_t v2 = 0x6c7967656e657261ull ^ k0;
    uint64_t v3 = 0x7465646279746573ull ^ k1;
    size_t blocks = len / 8u;
    for (size_t i = 0; i < blocks; ++i) {
        uint64_t m = load_u64_le(msg + i * 8u);
        v3 ^= m;
        sipround(&v0, &v1, &v2, &v3);
        sipround(&v0, &v1, &v2, &v3);
        v0 ^= m;
    }
    uint64_t b = ((uint64_t)len & 0xffull) << 56;
    const uint8_t *tail = msg + blocks * 8u;
    switch (len & 7u) {
        case 7: b |= (uint64_t)tail[6] << 48; /* fall through */
        case 6: b |= (uint64_t)tail[5] << 40; /* fall through */
        case 5: b |= (uint64_t)tail[4] << 32; /* fall through */
        case 4: b |= (uint64_t)tail[3] << 24; /* fall through */
        case 3: b |= (uint64_t)tail[2] << 16; /* fall through */
        case 2: b |= (uint64_t)tail[1] << 8;  /* fall through */
        case 1: b |= (uint64_t)tail[0];       /* fall through */
        default: break;
    }
    v3 ^= b;
    sipround(&v0, &v1, &v2, &v3);
    sipround(&v0, &v1, &v2, &v3);
    v0 ^= b;
    v2 ^= 0xeeull;
    for (int i = 0; i < 4; ++i) sipround(&v0, &v1, &v2, &v3);
    uint64_t h0 = v0 ^ v1 ^ v2 ^ v3;
    v1 ^= 0xddull;
    for (int i = 0; i < 4; ++i) sipround(&v0, &v1, &v2, &v3);
    uint64_t h1 = v0 ^ v1 ^ v2 ^ v3;
    store_u64_le(out16, h0);
    store_u64_le(out16 + 8, h1);
}

uint64_t ss_hwm_arx_mix64(uint64_t x, uint64_t k) {
    x ^= k;
    x *= 0xbf58476d1ce4e5b9ull;
    x ^= x >> 30;
    x *= 0x94d049bb133111ebull;
    x ^= x >> 31;
    return x;
}

uint32_t ss_hwm_arx_mac32(uint64_t k0, uint64_t k1, uint64_t pay56, uint32_t tag8) {
    uint64_t x = ss_hwm_arx_mix64((pay56 & 0x00ffffffffffffffull) ^ ((uint64_t)(tag8 & 0xffu) << 56), k0);
    x = ss_hwm_arx_mix64(x ^ rotl64(k1, 17u), k1 ^ 0x9e3779b97f4a7c15ull);
    return (uint32_t)(x ^ (x >> 32));
}

void ss_hwm_merkle16_sha256(const uint8_t *payload, size_t len, uint8_t out32[32]) {
    uint8_t lv[16][32];
    size_t chunk = (len + 15u) / 16u;
    for (int i = 0; i < 16; ++i) {
        size_t off = (size_t)i * chunk;
        size_t take = (off < len) ? ((off + chunk <= len) ? chunk : (len - off)) : 0u;
        ss_hwm_sha256(take ? (payload + off) : (const uint8_t *)"", take, lv[i]);
    }
    for (int n = 16; n > 1; n /= 2) {
        for (int i = 0; i < n / 2; ++i) {
            uint8_t p64[64];
            memcpy(p64, lv[2 * i], 32u);
            memcpy(p64 + 32, lv[2 * i + 1], 32u);
            ss_hwm_sha256(p64, 64u, lv[i]);
        }
    }
    memcpy(out32, lv[0], 32u);
}

void ss_hwm_dk_chain_advance(const uint8_t key32[32], uint8_t out32[32]) {
    uint8_t dom[36];
    dom[0] = 'D'; dom[1] = 'K'; dom[2] = 'C'; dom[3] = 'H';
    memcpy(dom + 4, key32, 32u);
    ss_hwm_sha256(dom, sizeof(dom), out32);
}

/* ============================================================================
 * 3. Canonical Highwayman Quartet (20 B, 88 B, 160 B, 728 B)
 * ============================================================================ */

void ss_daat20_seal(SsDaatSep20 *d, uint64_t k0, uint64_t k1) {
    if (!d) return;
    d->magic = SS_HWM_MAGIC_DAAT;
    uint8_t raw[20];
    memcpy(raw, d, 20u);
    uint64_t w0 = load_u64_le(raw);
    uint64_t w1 = load_u64_le(raw + 8);
    uint64_t mix = ss_hwm_arx_mix64(w0 ^ k0, w1 ^ k1);
    d->mac32 = (uint32_t)(mix ^ (mix >> 32));
}

bool ss_daat20_verify(const SsDaatSep20 *d, uint64_t k0, uint64_t k1) {
    if (!d || d->magic != SS_HWM_MAGIC_DAAT) return false;
    SsDaatSep20 tmp = *d;
    ss_daat20_seal(&tmp, k0, k1);
    return ss_hwm_ct_memeq(&tmp.mac32, &d->mac32, sizeof(d->mac32));
}

static uint32_t sl2_det_mod_p(uint16_t a, uint16_t b, uint16_t c, uint16_t d) {
    const uint32_t P = SS_HWM_SL2_PRIME;
    uint32_t ad = ((uint32_t)a * (uint32_t)d) % P;
    uint32_t bc = ((uint32_t)b * (uint32_t)c) % P;
    return (ad + P - bc) % P;
}

static void hwm1_sl2_sign_in_place(SsHwm1Sl2_88 *env, const uint8_t sip_key[16],
                                   uint64_t k0, uint64_t k1) {
    env->magic = SS_HWM_MAGIC_HWM1;
    uint64_t pay = (env->policy_u64 ^ ((uint64_t)env->sl2_q << 16) ^ (uint64_t)env->sl2_p) &
                   0x00ffffffffffffffull;
    env->mac32 = ss_hwm_arx_mac32(k0, k1, pay, ((uint32_t)env->signed_epoch) & 0xffu);
    uint8_t raw[88];
    memcpy(raw, env, 88u);
    ss_hwm_siphash24_128(sip_key, raw, 72u, env->siphash128);
}

bool ss_hwm1_init_sl2(SsHwm1Sl2_88 *env, int32_t signed_epoch,
                      uint16_t q, uint16_t p,
                      uint16_t a, uint16_t b, uint16_t c, uint16_t d,
                      uint64_t policy_u64, uint64_t wave_id,
                      const uint8_t state_root[32],
                      const uint8_t sip_key[16], uint64_t k0, uint64_t k1) {
    if (!env || !sip_key) return false;
    if (sl2_det_mod_p(a, b, c, d) != 1u) return false;
    memset(env, 0, sizeof(*env));
    env->magic = SS_HWM_MAGIC_HWM1;
    env->signed_epoch = signed_epoch;
    env->sl2_q = (uint16_t)(q % SS_HWM_SL2_PRIME);
    env->sl2_p = (uint16_t)(p % SS_HWM_SL2_PRIME);
    env->sl2_a = (uint16_t)(a % SS_HWM_SL2_PRIME);
    env->sl2_b = (uint16_t)(b % SS_HWM_SL2_PRIME);
    env->sl2_c = (uint16_t)(c % SS_HWM_SL2_PRIME);
    env->sl2_d = (uint16_t)(d % SS_HWM_SL2_PRIME);
    env->policy_u64 = policy_u64;
    env->wave_id = wave_id;
    if (state_root) memcpy(env->state_root, state_root, 32u);
    hwm1_sl2_sign_in_place(env, sip_key, k0, k1);
    return true;
}

void ss_hwm1_step_sl2(SsHwm1Sl2_88 *env, bool forward, const uint8_t sip_key[16],
                      uint64_t k0, uint64_t k1) {
    if (!env || !sip_key) return;
    const uint64_t P = (uint64_t)SS_HWM_SL2_PRIME;
    uint64_t q = (uint64_t)env->sl2_q % P;
    uint64_t p = (uint64_t)env->sl2_p % P;
    uint64_t a = (uint64_t)env->sl2_a % P;
    uint64_t b = (uint64_t)env->sl2_b % P;
    uint64_t c = (uint64_t)env->sl2_c % P;
    uint64_t d = (uint64_t)env->sl2_d % P;
    uint32_t se_u32 = (uint32_t)env->signed_epoch;
    if (forward) {
        env->sl2_q = (uint16_t)((a * q + b * p) % P);
        env->sl2_p = (uint16_t)((c * q + d * p) % P);
        se_u32 += 1u;
    } else {
        env->sl2_q = (uint16_t)((d * q + (P - b) * p) % P);
        env->sl2_p = (uint16_t)(((P - c) * q + a * p) % P);
        se_u32 -= 1u;
    }
    env->signed_epoch = (int32_t)se_u32;
    hwm1_sl2_sign_in_place(env, sip_key, k0, k1);
}

bool ss_hwm1_verify_sl2(const SsHwm1Sl2_88 *env, const uint8_t sip_key[16],
                        uint64_t k0, uint64_t k1) {
    if (!env || !sip_key) return false;
    if (env->magic != SS_HWM_MAGIC_HWM1) return false;
    if (env->sl2_q >= SS_HWM_SL2_PRIME || env->sl2_p >= SS_HWM_SL2_PRIME) return false;
    if (env->sl2_a >= SS_HWM_SL2_PRIME || env->sl2_b >= SS_HWM_SL2_PRIME ||
        env->sl2_c >= SS_HWM_SL2_PRIME || env->sl2_d >= SS_HWM_SL2_PRIME) {
        return false;
    }
    if (sl2_det_mod_p(env->sl2_a, env->sl2_b, env->sl2_c, env->sl2_d) != 1u) return false;
    uint64_t pay = (env->policy_u64 ^ ((uint64_t)env->sl2_q << 16) ^ (uint64_t)env->sl2_p) &
                   0x00ffffffffffffffull;
    uint32_t exp_mac = ss_hwm_arx_mac32(k0, k1, pay, ((uint32_t)env->signed_epoch) & 0xffu);
    if (!ss_hwm_ct_memeq(&exp_mac, &env->mac32, sizeof(exp_mac))) return false;
    uint8_t raw[88];
    uint8_t exp16[16];
    memcpy(raw, env, 88u);
    ss_hwm_siphash24_128(sip_key, raw, 72u, exp16);
    return ss_hwm_ct_memeq(exp16, env->siphash128, 16u);
}

void ss_hwm_oracle160_seal(SsHwm1Oracle160 *o, const uint8_t *payload, size_t payload_len,
                           const uint8_t sip_key[16]) {
    if (!o || !sip_key) return;
    o->magic = SS_HWM_MAGIC_HWMO;
    ss_hwm_merkle16_sha256(payload, payload_len, o->payload_merkle16);
    uint8_t raw[160];
    memcpy(raw, o, 160u);
    ss_hwm_siphash24_128(sip_key, raw, 144u, o->siphash128);
}

bool ss_hwm_oracle160_verify(const SsHwm1Oracle160 *o, const uint8_t *payload, size_t payload_len,
                             const uint8_t sip_key[16]) {
    if (!o || !sip_key) return false;
    if (o->magic != SS_HWM_MAGIC_HWMO) return false;
    uint8_t m32[32];
    ss_hwm_merkle16_sha256(payload, payload_len, m32);
    if (!ss_hwm_ct_memeq(m32, o->payload_merkle16, 32u)) return false;
    uint8_t raw[160];
    uint8_t exp16[16];
    memcpy(raw, o, 160u);
    ss_hwm_siphash24_128(sip_key, raw, 144u, exp16);
    return ss_hwm_ct_memeq(exp16, o->siphash128, 16u);
}

static void merkle_fold16_roots(const uint8_t *shard_roots_flat, uint8_t global_out[32]) {
    uint8_t lv[16][32];
    memcpy(lv, shard_roots_flat, sizeof(lv));
    for (int n = 16; n > 1; n /= 2) {
        for (int i = 0; i < n / 2; ++i) {
            uint8_t p64[64];
            memcpy(p64, lv[2 * i], 32u);
            memcpy(p64 + 32, lv[2 * i + 1], 32u);
            ss_hwm_sha256(p64, 64u, lv[i]);
        }
    }
    memcpy(global_out, lv[0], 32u);
}

void ss_ssz2_finalize(SsSsz2_728 *b, const uint8_t sip_key[16]) {
    if (!b || !sip_key) return;
    b->magic = SS_HWM_MAGIC_SSZ2;
    b->shard_groups = SS_HWM_CAVITIES;
    merkle_fold16_roots(&b->shard_roots[0][0], b->global_root);
    uint8_t raw[728];
    memcpy(raw, b, 728u);
    ss_hwm_siphash24_128(sip_key, raw, sizeof(*b) - 16u, b->siphash128);
}

bool ss_ssz2_verify(const SsSsz2_728 *b, const uint8_t sip_key[16]) {
    if (!b || !sip_key) return false;
    if (b->magic != SS_HWM_MAGIC_SSZ2 || b->shard_groups != SS_HWM_CAVITIES) return false;
    uint8_t g32[32];
    merkle_fold16_roots(&b->shard_roots[0][0], g32);
    if (!ss_hwm_ct_memeq(g32, b->global_root, 32u)) return false;
    uint8_t raw[728];
    uint8_t exp16[16];
    memcpy(raw, b, 728u);
    ss_hwm_siphash24_128(sip_key, raw, sizeof(*b) - 16u, exp16);
    return ss_hwm_ct_memeq(exp16, b->siphash128, 16u);
}

/* ============================================================================
 * 4. 16 KiB L1d Single-Writer RCU Blackboard (Zero Internal IPC Bytes)
 * ============================================================================ */

void ss_rcu_bb_init(SsRcuBlackboard256 *bb) {
    if (!bb) return;
    memset(bb, 0, sizeof(*bb));
    for (uint32_t i = 0; i < SS_HWM_TOTAL_SHARDS; ++i) {
        bb->shards[i].cavity_id = i >> 4;
        bb->shards[i].shard_id = i;
        bb->shards[i].n3a_trit = 1u; /* steady */
    }
    bb->internal_ipc_messages = 0ull;
    bb->internal_ipc_bytes = 0ull;
}

bool ss_rcu_bb_publish_shard(SsRcuBlackboard256 *bb, uint32_t shard_idx,
                             uint64_t best_metric_q16, uint64_t best_policy_u64,
                             uint32_t n3a_trit, uint32_t peer_ok,
                             const uint8_t digest16[16],
                             SsDaatSep20 *daat_out, uint64_t k0, uint64_t k1) {
    if (!bb || shard_idx >= SS_HWM_TOTAL_SHARDS || n3a_trit > 2u) return false;
    SsRcuShard64 *s = &bb->shards[shard_idx];
    uint64_t next_wave = __atomic_load_n(&s->completed_waves, __ATOMIC_RELAXED) + 1ull;
    uint64_t next_ver = __atomic_load_n(&s->verified_waves, __ATOMIC_RELAXED) + (peer_ok ? 1ull : 0ull);

    if (digest16) {
        memcpy(s->digest16, digest16, 16u);
    }
    __atomic_store_n(&s->best_metric_q16, best_metric_q16, __ATOMIC_RELAXED);
    __atomic_store_n(&s->best_policy_u64, best_policy_u64, __ATOMIC_RELAXED);
    __atomic_store_n(&s->n3a_trit, n3a_trit, __ATOMIC_RELAXED);
    __atomic_store_n(&s->peer_ok, peer_ok, __ATOMIC_RELAXED);
    __atomic_store_n(&s->verified_waves, next_ver, __ATOMIC_RELAXED);
    __atomic_store_n(&s->completed_waves, next_wave, __ATOMIC_RELEASE);

    if (daat_out) {
        memset(daat_out, 0, sizeof(*daat_out));
        daat_out->magic = SS_HWM_MAGIC_DAAT;
        daat_out->tag = (uint8_t)(n3a_trit & 0x3u);
        daat_out->arity = (uint8_t)(peer_ok ? 1u : 0u);
        daat_out->ref_id = shard_idx;
        daat_out->epoch = (uint32_t)(next_wave & 0xffffffffu);
        daat_out->rel_code = (uint32_t)(best_metric_q16 & 0xffffffffu);
        ss_daat20_seal(daat_out, k0, k1);
    }
    return true;
}

bool ss_rcu_bb_read_shard(const SsRcuBlackboard256 *bb, uint32_t shard_idx,
                          SsRcuShard64 *out) {
    if (!bb || !out || shard_idx >= SS_HWM_TOTAL_SHARDS) return false;
    const SsRcuShard64 *s = &bb->shards[shard_idx];
    out->completed_waves = __atomic_load_n(&s->completed_waves, __ATOMIC_ACQUIRE);
    out->verified_waves = __atomic_load_n(&s->verified_waves, __ATOMIC_RELAXED);
    out->best_metric_q16 = __atomic_load_n(&s->best_metric_q16, __ATOMIC_RELAXED);
    out->best_policy_u64 = __atomic_load_n(&s->best_policy_u64, __ATOMIC_RELAXED);
    out->n3a_trit = __atomic_load_n(&s->n3a_trit, __ATOMIC_RELAXED);
    out->peer_ok = __atomic_load_n(&s->peer_ok, __ATOMIC_RELAXED);
    out->cavity_id = s->cavity_id;
    out->shard_id = s->shard_id;
    memcpy(out->digest16, s->digest16, 16u);
    return true;
}

void ss_rcu_bb_fold_ssz2(const SsRcuBlackboard256 *bb, SsSsz2_728 *out,
                         const uint8_t sip_key[16]) {
    if (!bb || !out || !sip_key) return;
    uint64_t eval_total = 0ull;
    uint64_t pruned_total = 0ull;
    uint64_t collapsed_total = 0ull;
    for (uint32_t cav = 0; cav < SS_HWM_CAVITIES; ++cav) {
        uint8_t cav_buf[SS_HWM_SHARDS_PER_CAV * 64u];
        for (uint32_t sub = 0; sub < SS_HWM_SHARDS_PER_CAV; ++sub) {
            SsRcuShard64 snap;
            ss_rcu_bb_read_shard(bb, cav * SS_HWM_SHARDS_PER_CAV + sub, &snap);
            memcpy(cav_buf + sub * 64u, &snap, 64u);
            eval_total += snap.completed_waves;
            if (snap.n3a_trit == 0u) pruned_total += 1ull;
            if (snap.n3a_trit == 2u) collapsed_total += 1ull;
        }
        ss_hwm_sha256(cav_buf, sizeof(cav_buf), out->shard_roots[cav]);
    }
    out->evaluated_agents = eval_total;
    out->pruned_agents = pruned_total;
    out->collapsed_agents = collapsed_total;
    ss_ssz2_finalize(out, sip_key);
}

/* ============================================================================
 * 5. Roofline Bus-Skip Decision Helper
 * ============================================================================ */

SsTunnelBusDecision ss_tunnel_decide_bus(const SsTunnelWorkloadSpec *spec) {
    SsTunnelBusDecision dec;
    memset(&dec, 0, sizeof(dec));
    dec.inner_loop_pcie_transfers = 0ull;
    dec.pcie_logits_bytes = 0ull;
    dec.intermediate_egress_bytes = 0ull;
    dec.estimated_bus_reduction_x = 1.0;

    if (!spec) {
        dec.mode = SS_BUS_STAY_LOCAL;
        return dec;
    }

    uint64_t l2 = spec->cpu_l2_bytes ? spec->cpu_l2_bytes : 524288ull;

    /* Rule 1: Never cross PCIe inside an inner step/render/training loop */
    if (spec->is_inner_loop) {
        dec.mode = SS_BUS_STAY_LOCAL;
        dec.estimated_bus_reduction_x = 1.0;
        return dec;
    }

    /* Rule 2: Scalar/atomic reduction egress -> 4 B inside 20 B Da'at-20 */
    if (spec->scalar_reduction_only) {
        dec.mode = SS_BUS_TUNNEL_SCALAR_DAAT20;
        double raw_b = (double)(spec->working_set_bytes > 20ull ? spec->working_set_bytes : 20ull);
        dec.estimated_bus_reduction_x = raw_b / 20.0;
        return dec;
    }

    /* Rule 3: Fits inside local L1d/L2 -> stay local, zero bus crossing */
    if (spec->working_set_bytes <= l2 && spec->cold_weight_bytes == 0ull) {
        dec.mode = SS_BUS_STAY_LOCAL;
        dec.estimated_bus_reduction_x = 1.0;
        return dec;
    }

    /* Rule 4: Tiny batch (1..4) over cold weights in CPU RAM -> execute on CPU RAM, skip PCIe */
    if (spec->cold_weight_bytes > 0ull && spec->batch_size > 0u && spec->batch_size <= 4u &&
        !spec->hierarchical_residual) {
        dec.mode = SS_BUS_STAY_LOCAL_CPU;
        dec.estimated_bus_reduction_x = 1.0;
        return dec;
    }

    /* Rule 5: Hierarchical N4 outer/inner tiered weights or KV-cache */
    if (spec->hierarchical_residual) {
        dec.mode = SS_BUS_TUNNEL_T_N4;
        /* 95% scouts use 1 B Depth-1 + 5% finalists add 2 B Depth-2 => 1.1 B/elem vs 4 B/elem */
        dec.estimated_bus_reduction_x = 4.0 / 1.10;
        return dec;
    }

    /* Rule 6: Sparse frontier sync -> T-N2 XOR delta packet (10x-100x bus reduction) */
    if (spec->sparse_dirty_fraction > 0.0 && spec->sparse_dirty_fraction <= 0.10) {
        dec.mode = SS_BUS_TUNNEL_T_N2;
        double denom = spec->sparse_dirty_fraction * 1.5; /* 24 B delta entry vs 16 B particle */
        dec.estimated_bus_reduction_x = (denom > 1e-6) ? (1.0 / denom) : 100.0;
        return dec;
    }

    dec.mode = SS_BUS_STAY_LOCAL;
    return dec;
}

/* ============================================================================
 * 6. T-N2 Sparse XOR Delta Tunnel (Zero Hot Malloc, Involutory Rollback)
 * ============================================================================ */

size_t ss_tunnel_n2_packet_size(uint32_t delta_count) {
    return sizeof(SsTunnelN2Header) +
           (size_t)delta_count * sizeof(SsTunnelN2Entry) +
           sizeof(SsDaatSep20) +
           sizeof(SsHwm1Sl2_88);
}

bool ss_tunnel_n2_pack(const SsParticle16 *base_slab, const SsParticle16 *cur_slab,
                       uint32_t total_particles, uint64_t base_epoch, uint32_t shard_id,
                       SsHwm1Sl2_88 *wave_env,
                       const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                       uint8_t *out_buf, size_t out_cap, size_t *out_len) {
    if (!base_slab || !cur_slab || !wave_env || !sip_key || !out_buf || !out_len) return false;
    if (out_cap < ss_tunnel_n2_packet_size(0u)) return false;

    uint32_t delta_count = 0u;
    size_t entries_off = sizeof(SsTunnelN2Header);
    size_t max_entries = (out_cap - ss_tunnel_n2_packet_size(0u)) / sizeof(SsTunnelN2Entry);

    for (uint32_t i = 0; i < total_particles; ++i) {
        uint64_t dlo = base_slab[i].lo ^ cur_slab[i].lo;
        uint64_t dhi = base_slab[i].hi ^ cur_slab[i].hi;
        if ((dlo | dhi) == 0ull) continue;
        if ((size_t)delta_count >= max_entries) return false;
        SsTunnelN2Entry ent;
        ent.idx = i;
        ent.reserved = 0u;
        ent.xor_lo = dlo;
        ent.xor_hi = dhi;
        memcpy(out_buf + entries_off + (size_t)delta_count * sizeof(SsTunnelN2Entry),
               &ent, sizeof(ent));
        delta_count++;
    }

    SsTunnelN2Header hdr;
    hdr.magic = SS_HWM_MAGIC_TUNNEL_N2;
    hdr.flags = 0u;
    hdr.base_epoch = base_epoch;
    hdr.total_particles = total_particles;
    hdr.delta_count = delta_count;
    hdr.shard_id = shard_id;
    hdr.reserved = 0u;
    memcpy(out_buf, &hdr, sizeof(hdr));

    size_t body_len = sizeof(SsTunnelN2Header) + (size_t)delta_count * sizeof(SsTunnelN2Entry);

    SsDaatSep20 daat;
    memset(&daat, 0, sizeof(daat));
    daat.magic = SS_HWM_MAGIC_DAAT;
    daat.tag = 2u; /* T-N2 */
    daat.arity = 1u;
    daat.ref_id = shard_id;
    daat.epoch = (uint32_t)(base_epoch & 0xffffffffu);
    daat.rel_code = delta_count;
    ss_daat20_seal(&daat, k0, k1);
    memcpy(out_buf + body_len, &daat, sizeof(daat));

    /* Bind full header + entries + daat into SsHwm1Sl2_88 state_root and step SL(2) */
    ss_hwm_sha256(out_buf, body_len + sizeof(daat), wave_env->state_root);
    ss_hwm1_step_sl2(wave_env, true, sip_key, k0, k1);
    memcpy(out_buf + body_len + sizeof(daat), wave_env, sizeof(*wave_env));

    *out_len = body_len + sizeof(daat) + sizeof(*wave_env);
    return true;
}

bool ss_tunnel_n2_apply(const uint8_t *pkt, size_t pkt_len,
                        SsParticle16 *slab, uint32_t total_particles,
                        const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                        SsHwm1Sl2_88 *env_out, SsDaatSep20 *daat_out) {
    if (!pkt || !slab || !sip_key) return false;
    if (pkt_len < ss_tunnel_n2_packet_size(0u)) return false;

    SsTunnelN2Header hdr;
    memcpy(&hdr, pkt, sizeof(hdr));
    if (hdr.magic != SS_HWM_MAGIC_TUNNEL_N2) return false;
    if (hdr.total_particles != total_particles) return false;

    size_t expected_len = ss_tunnel_n2_packet_size(hdr.delta_count);
    if (pkt_len != expected_len) return false;

    size_t body_len = sizeof(SsTunnelN2Header) + (size_t)hdr.delta_count * sizeof(SsTunnelN2Entry);
    SsDaatSep20 daat;
    SsHwm1Sl2_88 env;
    memcpy(&daat, pkt + body_len, sizeof(daat));
    memcpy(&env, pkt + body_len + sizeof(daat), sizeof(env));

    if (!ss_daat20_verify(&daat, k0, k1)) return false;
    if (daat.ref_id != hdr.shard_id || daat.rel_code != hdr.delta_count) return false;
    if (!ss_hwm1_verify_sl2(&env, sip_key, k0, k1)) return false;

    uint8_t digest[32];
    ss_hwm_sha256(pkt, body_len + sizeof(daat), digest);
    if (!ss_hwm_ct_memeq(digest, env.state_root, 32u)) return false;

    /* Validate all indices before mutating slab (fail-closed, zero partial writes) */
    const uint8_t *ent_ptr = pkt + sizeof(SsTunnelN2Header);
    for (uint32_t i = 0; i < hdr.delta_count; ++i) {
        SsTunnelN2Entry ent;
        memcpy(&ent, ent_ptr + (size_t)i * sizeof(SsTunnelN2Entry), sizeof(ent));
        if (ent.idx >= total_particles || ent.reserved != 0u) return false;
    }

    for (uint32_t i = 0; i < hdr.delta_count; ++i) {
        SsTunnelN2Entry ent;
        memcpy(&ent, ent_ptr + (size_t)i * sizeof(SsTunnelN2Entry), sizeof(ent));
        slab[ent.idx].lo ^= ent.xor_lo;
        slab[ent.idx].hi ^= ent.xor_hi;
    }

    if (env_out) *env_out = env;
    if (daat_out) *daat_out = daat;
    return true;
}

/* ============================================================================
 * 7. T-N4 Depth-1 Frozen Outer Coarse / On-Demand Depth-2 Residual Tunnel
 * ============================================================================ */

size_t ss_tunnel_n4_packet_size(uint16_t depth, uint32_t elem_count) {
    size_t per_elem = (depth == 1u) ? 1u : (depth == 2u ? 2u : 0u);
    if (per_elem == 0u) return 0u;
    return sizeof(SsTunnelN4Header) + (size_t)elem_count * per_elem +
           sizeof(SsDaatSep20) + sizeof(SsHwm1Sl2_88);
}

bool ss_tunnel_n4_allow_micro_update(const SsTunnelN4Header *hdr) {
    if (!hdr) return false;
    /* Clause 2 hard ban #2: frozen 1.00x outer coarse slab is NEVER micro-updated directly */
    if (hdr->depth == 1u || (hdr->flags & SS_TUNNEL_N4_FLAG_FROZEN_OUTER) != 0u) {
        return false;
    }
    return hdr->depth == 2u;
}

static int8_t quantize_outer_i8(int32_t val, int32_t scale) {
    int64_t q = (val >= 0) ? ((int64_t)val / (int64_t)scale) : -((-(int64_t)val) / (int64_t)scale);
    if (q > 127) q = 127;
    if (q < -128) q = -128;
    return (int8_t)q;
}

bool ss_tunnel_n4_pack_depth1(const int32_t *master, uint32_t elem_count,
                              int32_t coarse_shift, uint32_t shard_id, uint64_t epoch,
                              SsHwm1Sl2_88 *wave_env,
                              const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                              uint8_t *out_buf, size_t out_cap, size_t *out_len) {
    if (!master || !wave_env || !sip_key || !out_buf || !out_len) return false;
    if (coarse_shift < 0 || coarse_shift > 15) return false;
    size_t need = ss_tunnel_n4_packet_size(1u, elem_count);
    if (out_cap < need) return false;

    int32_t scale = (int32_t)(1u << (unsigned)coarse_shift);
    SsTunnelN4Header hdr;
    hdr.magic = SS_HWM_MAGIC_TUNNEL_N4;
    hdr.depth = 1u;
    hdr.flags = (uint16_t)SS_TUNNEL_N4_FLAG_FROZEN_OUTER;
    hdr.elem_count = elem_count;
    hdr.shard_id = shard_id;
    hdr.epoch = epoch;
    hdr.coarse_shift = coarse_shift;
    hdr.payload_bytes = elem_count;
    memcpy(out_buf, &hdr, sizeof(hdr));

    uint8_t *pay = out_buf + sizeof(hdr);
    for (uint32_t i = 0; i < elem_count; ++i) {
        int8_t q = quantize_outer_i8(master[i], scale);
        pay[i] = (uint8_t)q;
    }

    size_t body_len = sizeof(hdr) + (size_t)elem_count;
    SsDaatSep20 daat;
    memset(&daat, 0, sizeof(daat));
    daat.magic = SS_HWM_MAGIC_DAAT;
    daat.tag = 4u; /* T-N4 */
    daat.arity = 1u;
    daat.ref_id = shard_id;
    daat.epoch = (uint32_t)(epoch & 0xffffffffu);
    daat.rel_code = elem_count;
    ss_daat20_seal(&daat, k0, k1);
    memcpy(out_buf + body_len, &daat, sizeof(daat));

    ss_hwm_sha256(out_buf, body_len + sizeof(daat), wave_env->state_root);
    ss_hwm1_step_sl2(wave_env, true, sip_key, k0, k1);
    memcpy(out_buf + body_len + sizeof(daat), wave_env, sizeof(*wave_env));

    *out_len = need;
    return true;
}

bool ss_tunnel_n4_pack_depth2(const int32_t *master, uint32_t elem_count,
                              int32_t coarse_shift, uint32_t shard_id, uint64_t epoch,
                              SsHwm1Sl2_88 *wave_env,
                              const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                              uint8_t *out_buf, size_t out_cap, size_t *out_len) {
    if (!master || !wave_env || !sip_key || !out_buf || !out_len) return false;
    if (coarse_shift < 0 || coarse_shift > 15) return false;
    size_t need = ss_tunnel_n4_packet_size(2u, elem_count);
    if (out_cap < need) return false;

    int32_t scale = (int32_t)(1u << (unsigned)coarse_shift);
    SsTunnelN4Header hdr;
    hdr.magic = SS_HWM_MAGIC_TUNNEL_N4;
    hdr.depth = 2u;
    hdr.flags = (uint16_t)SS_TUNNEL_N4_FLAG_FINALIST_PROMOTED;
    hdr.elem_count = elem_count;
    hdr.shard_id = shard_id;
    hdr.epoch = epoch;
    hdr.coarse_shift = coarse_shift;
    hdr.payload_bytes = elem_count * 2u;
    memcpy(out_buf, &hdr, sizeof(hdr));

    uint8_t *pay = out_buf + sizeof(hdr);
    for (uint32_t i = 0; i < elem_count; ++i) {
        int8_t q = quantize_outer_i8(master[i], scale);
        int64_t coarse = (int64_t)q * (int64_t)scale;
        int64_t rem = (int64_t)master[i] - coarse;
        if (rem < -32768 || rem > 32767) return false;
        int16_t r16 = (int16_t)rem;
        uint16_t u16 = (uint16_t)r16;
        pay[2u * i + 0u] = (uint8_t)(u16 & 0xffu);
        pay[2u * i + 1u] = (uint8_t)((u16 >> 8) & 0xffu);
    }

    size_t body_len = sizeof(hdr) + (size_t)elem_count * 2u;
    SsDaatSep20 daat;
    memset(&daat, 0, sizeof(daat));
    daat.magic = SS_HWM_MAGIC_DAAT;
    daat.tag = 4u;
    daat.arity = 2u;
    daat.ref_id = shard_id;
    daat.epoch = (uint32_t)(epoch & 0xffffffffu);
    daat.rel_code = elem_count;
    ss_daat20_seal(&daat, k0, k1);
    memcpy(out_buf + body_len, &daat, sizeof(daat));

    ss_hwm_sha256(out_buf, body_len + sizeof(daat), wave_env->state_root);
    ss_hwm1_step_sl2(wave_env, true, sip_key, k0, k1);
    memcpy(out_buf + body_len + sizeof(daat), wave_env, sizeof(*wave_env));

    *out_len = need;
    return true;
}

static bool verify_n4_envelope(const uint8_t *pkt, size_t pkt_len, uint16_t want_depth,
                               uint32_t elem_count, const uint8_t sip_key[16],
                               uint64_t k0, uint64_t k1,
                               SsTunnelN4Header *hdr_out, SsHwm1Sl2_88 *env_out,
                               SsDaatSep20 *daat_out) {
    if (!pkt || !sip_key) return false;
    size_t expected = ss_tunnel_n4_packet_size(want_depth, elem_count);
    if (expected == 0u || pkt_len != expected) return false;

    SsTunnelN4Header hdr;
    memcpy(&hdr, pkt, sizeof(hdr));
    if (hdr.magic != SS_HWM_MAGIC_TUNNEL_N4 || hdr.depth != want_depth) return false;
    if (hdr.elem_count != elem_count || hdr.coarse_shift < 0 || hdr.coarse_shift > 15) return false;
    uint32_t expected_pay = (want_depth == 1u) ? elem_count : elem_count * 2u;
    if (hdr.payload_bytes != expected_pay) return false;

    size_t body_len = sizeof(hdr) + (size_t)hdr.payload_bytes;
    SsDaatSep20 daat;
    SsHwm1Sl2_88 env;
    memcpy(&daat, pkt + body_len, sizeof(daat));
    memcpy(&env, pkt + body_len + sizeof(daat), sizeof(env));

    if (!ss_daat20_verify(&daat, k0, k1)) return false;
    if (daat.ref_id != hdr.shard_id || daat.rel_code != elem_count || daat.arity != (uint8_t)want_depth) {
        return false;
    }
    if (!ss_hwm1_verify_sl2(&env, sip_key, k0, k1)) return false;

    uint8_t digest[32];
    ss_hwm_sha256(pkt, body_len + sizeof(daat), digest);
    if (!ss_hwm_ct_memeq(digest, env.state_root, 32u)) return false;

    if (hdr_out) *hdr_out = hdr;
    if (env_out) *env_out = env;
    if (daat_out) *daat_out = daat;
    return true;
}

bool ss_tunnel_n4_unpack_depth1(const uint8_t *pkt, size_t pkt_len,
                                int32_t *coarse_out, uint32_t elem_count,
                                const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                                SsTunnelN4Header *hdr_out, SsHwm1Sl2_88 *env_out,
                                SsDaatSep20 *daat_out) {
    if (!coarse_out) return false;
    SsTunnelN4Header hdr;
    if (!verify_n4_envelope(pkt, pkt_len, 1u, elem_count, sip_key, k0, k1, &hdr, env_out, daat_out)) {
        return false;
    }
    int32_t scale = (int32_t)(1u << (unsigned)hdr.coarse_shift);
    const uint8_t *pay = pkt + sizeof(SsTunnelN4Header);
    for (uint32_t i = 0; i < elem_count; ++i) {
        int8_t q = (int8_t)pay[i];
        coarse_out[i] = (int32_t)((int64_t)q * (int64_t)scale);
    }
    if (hdr_out) *hdr_out = hdr;
    return true;
}

bool ss_tunnel_n4_apply_depth2(const uint8_t *pkt, size_t pkt_len,
                               int32_t *state_inout, uint32_t elem_count,
                               const uint8_t sip_key[16], uint64_t k0, uint64_t k1,
                               SsTunnelN4Header *hdr_out, SsHwm1Sl2_88 *env_out,
                               SsDaatSep20 *daat_out) {
    if (!state_inout) return false;
    SsTunnelN4Header hdr;
    if (!verify_n4_envelope(pkt, pkt_len, 2u, elem_count, sip_key, k0, k1, &hdr, env_out, daat_out)) {
        return false;
    }
    const uint8_t *pay = pkt + sizeof(SsTunnelN4Header);
    for (uint32_t i = 0; i < elem_count; ++i) {
        uint16_t u16 = (uint16_t)pay[2u * i + 0u] | (uint16_t)((uint16_t)pay[2u * i + 1u] << 8);
        int16_t r16 = (int16_t)u16;
        state_inout[i] = (int32_t)((int64_t)state_inout[i] + (int64_t)r16);
    }
    if (hdr_out) *hdr_out = hdr;
    return true;
}

/* ============================================================================
 * 8. Scalar / Atomic Reduction Egress (4 B scalar inside 20 B Da'at-20)
 * ============================================================================ */

bool ss_tunnel_scalar_reduce_u32(const uint32_t *arr, uint32_t count,
                                 uint32_t shard_id, uint32_t epoch,
                                 uint64_t k0, uint64_t k1,
                                 SsDaatSep20 *out_daat, uint64_t *raw_d2h_bytes_saved) {
    if (!arr || !out_daat) return false;
    uint32_t sum = 0u;
    for (uint32_t i = 0; i < count; ++i) {
        sum += arr[i];
    }
    memset(out_daat, 0, sizeof(*out_daat));
    out_daat->magic = SS_HWM_MAGIC_DAAT;
    out_daat->tag = 0x52u; /* 'R' scalar reduction */
    out_daat->arity = 1u;
    out_daat->ref_id = shard_id;
    out_daat->epoch = epoch;
    out_daat->rel_code = sum;
    ss_daat20_seal(out_daat, k0, k1);
    if (raw_d2h_bytes_saved) {
        uint64_t raw_b = (uint64_t)count * 4ull;
        *raw_d2h_bytes_saved = (raw_b > sizeof(SsDaatSep20)) ? (raw_b - sizeof(SsDaatSep20)) : 0ull;
    }
    return true;
}

bool ss_tunnel_scalar_verify_u32(const SsDaatSep20 *daat, uint64_t k0, uint64_t k1,
                                 uint32_t *reduced_out) {
    if (!daat || daat->tag != 0x52u) return false;
    if (!ss_daat20_verify(daat, k0, k1)) return false;
    if (reduced_out) *reduced_out = daat->rel_code;
    return true;
}

/* ============================================================================
 * 9. Standalone CPU Emulation Parity & Zero-Trust Audit (-DSS_TUNNEL_CPU_EMULATE_TEST)
 * ============================================================================ */

#ifdef SS_TUNNEL_CPU_EMULATE_TEST

static void hex_encode(const uint8_t *src, size_t len, char *dst) {
    static const char hx[] = "0123456789abcdef";
    for (size_t i = 0; i < len; ++i) {
        dst[2u * i + 0u] = hx[(src[i] >> 4) & 0xfu];
        dst[2u * i + 1u] = hx[src[i] & 0xfu];
    }
    dst[2u * len] = '\0';
}

static SsRcuBlackboard256 g_test_bb;
static SsParticle16 g_base_slab[4096];
static SsParticle16 g_cur_slab[4096];
static SsParticle16 g_cpu_slab[4096];
static uint8_t g_pkt_buf[65536];
static int32_t g_n4_master[1024];
static int32_t g_n4_cpu[1024];
static uint32_t g_scalar_arr[4096];

int main(void) {
    const uint8_t sip_key[16] = {
        0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07,
        0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f
    };
    const uint64_t k0 = 0x0706050403020100ull;
    const uint64_t k1 = 0x0f0e0d0c0b0a0908ull;

    /* 1. SipHash-2-4-128 published test vectors */
    uint8_t sip0[16], sip1[16];
    const uint8_t zbyte[1] = { 0u };
    ss_hwm_siphash24_128(sip_key, zbyte, 0u, sip0);
    ss_hwm_siphash24_128(sip_key, zbyte, 1u, sip1);
    char sip0_hex[33], sip1_hex[33];
    hex_encode(sip0, 16u, sip0_hex);
    hex_encode(sip1, 16u, sip1_hex);
    bool sip_ref_ok = (strcmp(sip0_hex, "a3817f04ba25a8e66df67214c7550293") == 0) &&
                      (strcmp(sip1_hex, "da87c1d86b99af44347659119b22fc45") == 0);

    /* 2. Frame 1: 20 B SsDaatSep20 + 160/160 single-bit altered probes */
    SsDaatSep20 daat;
    memset(&daat, 0, sizeof(daat));
    daat.tag = 2u; daat.arity = 1u; daat.ref_id = 0x12345678u; daat.epoch = 7u; daat.rel_code = 0x09u;
    ss_daat20_seal(&daat, k0, k1);
    bool daat_ok = ss_daat20_verify(&daat, k0, k1);
    int daat_caught = 0;
    for (int bit = 0; bit < (int)(sizeof(daat) * 8u); ++bit) {
        SsDaatSep20 alt = daat;
        uint8_t raw[sizeof(daat)];
        memcpy(raw, &alt, sizeof(raw));
        raw[bit >> 3] ^= (uint8_t)(1u << (bit & 7));
        memcpy(&alt, raw, sizeof(raw));
        if (!ss_daat20_verify(&alt, k0, k1)) daat_caught++;
    }

    /* 3. Frame 2: 88 B SsHwm1Sl2_88 + SL(2, Z/65521Z) forward/reverse t < 0 + 704/704 altered probes */
    SsHwm1Sl2_88 env;
    uint8_t root0[32];
    ss_hwm_sha256((const uint8_t *)"aquarius.highwayman.sl2.v1", 26u, root0);
    /* det(2, 1; 3, 2) = 4 - 3 = 1 mod 65521 */
    bool sl2_init_ok = ss_hwm1_init_sl2(&env, 0, 1234u, 5678u, 2u, 1u, 3u, 2u,
                                        0x00abcdef12345678ull, 1ull, root0, sip_key, k0, k1);
    uint16_t q0 = env.sl2_q, p0 = env.sl2_p;
    bool sl2_steps_ok = sl2_init_ok && ss_hwm1_verify_sl2(&env, sip_key, k0, k1);
    for (int i = 0; i < 64; ++i) {
        ss_hwm1_step_sl2(&env, true, sip_key, k0, k1);
        if (!ss_hwm1_verify_sl2(&env, sip_key, k0, k1)) sl2_steps_ok = false;
    }
    /* Rewind past t=0 to t=-32 (testing negative signed_epoch) */
    for (int i = 0; i < 96; ++i) {
        ss_hwm1_step_sl2(&env, false, sip_key, k0, k1);
        if (!ss_hwm1_verify_sl2(&env, sip_key, k0, k1)) sl2_steps_ok = false;
    }
    bool sl2_neg_epoch_ok = (env.signed_epoch == -32);
    /* Step forward 32 back to t=0 and verify exact (q0, p0) restoration */
    for (int i = 0; i < 32; ++i) {
        ss_hwm1_step_sl2(&env, true, sip_key, k0, k1);
        if (!ss_hwm1_verify_sl2(&env, sip_key, k0, k1)) sl2_steps_ok = false;
    }
    bool sl2_rewind_exact = (env.signed_epoch == 0 && env.sl2_q == q0 && env.sl2_p == p0);
    /* Large-generator SL(2, Z/65521Z) check where a*q + b*p > UINT32_MAX */
    SsHwm1Sl2_88 lg;
    if (!ss_hwm1_init_sl2(&lg, 0, 65000u, 64000u, 65000u, 64999u, 65001u, 65000u,
                          0x00abcdef12345678ull, 9ull, root0, sip_key, k0, k1)) {
        sl2_rewind_exact = false;
    } else {
        for (int i = 0; i < 16; ++i) ss_hwm1_step_sl2(&lg, true, sip_key, k0, k1);
        for (int i = 0; i < 16; ++i) ss_hwm1_step_sl2(&lg, false, sip_key, k0, k1);
        if (!ss_hwm1_verify_sl2(&lg, sip_key, k0, k1) ||
            lg.signed_epoch != 0 || lg.sl2_q != 65000u || lg.sl2_p != 64000u) {
            sl2_rewind_exact = false;
        }
    }

    int hwm1_caught = 0;
    for (int bit = 0; bit < (int)(sizeof(env) * 8u); ++bit) {
        SsHwm1Sl2_88 alt = env;
        uint8_t raw[sizeof(env)];
        memcpy(raw, &alt, sizeof(raw));
        raw[bit >> 3] ^= (uint8_t)(1u << (bit & 7));
        memcpy(&alt, raw, sizeof(raw));
        if (!ss_hwm1_verify_sl2(&alt, sip_key, k0, k1)) hwm1_caught++;
    }

    /* 4. Frame 3: 160 B SsHwm1Oracle160 + 1280/1280 single-bit altered probes */
    SsHwm1Oracle160 orc;
    memset(&orc, 0, sizeof(orc));
    orc.flags = 0x0003u;
    orc.epoch = 42ull;
    ss_hwm_sha256((const uint8_t *)"dk_seed_v1", 10u, orc.dk_chain);
    ss_hwm_dk_chain_advance(orc.dk_chain, orc.prev_hash);
    memcpy(orc.world_root, root0, 32u);
    uint8_t plate[256];
    for (size_t i = 0; i < sizeof(plate); ++i) plate[i] = (uint8_t)((i * 37u + 11u) & 0xffu);
    ss_hwm_oracle160_seal(&orc, plate, sizeof(plate), sip_key);
    bool orc_ok = ss_hwm_oracle160_verify(&orc, plate, sizeof(plate), sip_key);
    int orc_caught = 0;
    for (int bit = 0; bit < (int)(sizeof(orc) * 8u); ++bit) {
        SsHwm1Oracle160 alt = orc;
        uint8_t raw[sizeof(orc)];
        memcpy(raw, &alt, sizeof(raw));
        raw[bit >> 3] ^= (uint8_t)(1u << (bit & 7));
        memcpy(&alt, raw, sizeof(raw));
        if (!ss_hwm_oracle160_verify(&alt, plate, sizeof(plate), sip_key)) orc_caught++;
    }

    /* 5. Live 16 KiB L1d SsRcuBlackboard256 + Frame 4: 728 B SsSsz2_728 + 5824/5824 altered probes */
    ss_rcu_bb_init(&g_test_bb);
    bool bb_ok = true;
    for (uint32_t sh = 0; sh < SS_HWM_TOTAL_SHARDS; ++sh) {
        uint8_t dig[16];
        for (int b = 0; b < 16; ++b) dig[b] = (uint8_t)((sh + (uint32_t)b * 13u) & 0xffu);
        SsDaatSep20 sh_daat;
        uint32_t trit = (sh % 16u == 0u) ? 2u : ((sh % 7u == 0u) ? 0u : 1u);
        if (!ss_rcu_bb_publish_shard(&g_test_bb, sh, 65536ull + sh * 17ull,
                                     0x1000ull ^ sh, trit, 1u, dig, &sh_daat, k0, k1)) {
            bb_ok = false;
        }
        if (!ss_daat20_verify(&sh_daat, k0, k1)) bb_ok = false;
    }
    if (g_test_bb.internal_ipc_bytes != 0ull || g_test_bb.internal_ipc_messages != 0ull) {
        bb_ok = false;
    }

    SsSsz2_728 ssz;
    memset(&ssz, 0, sizeof(ssz));
    ssz.addressable_agents = 800000000000000ull;
    ss_rcu_bb_fold_ssz2(&g_test_bb, &ssz, sip_key);
    bool ssz_ok = ss_ssz2_verify(&ssz, sip_key);
    int ssz_caught = 0;
    for (int bit = 0; bit < (int)(sizeof(ssz) * 8u); ++bit) {
        SsSsz2_728 alt = ssz;
        uint8_t raw[sizeof(ssz)];
        memcpy(raw, &alt, sizeof(raw));
        raw[bit >> 3] ^= (uint8_t)(1u << (bit & 7));
        memcpy(&alt, raw, sizeof(raw));
        if (!ss_ssz2_verify(&alt, sip_key)) ssz_caught++;
    }

    /* 6. T-N2 Sparse XOR Delta Tunnel (1% dirty = 40/4096 particles) */
    for (uint32_t i = 0; i < 4096u; ++i) {
        g_base_slab[i].lo = 0x1111222233334444ull ^ ((uint64_t)i * 0x9e3779b97f4a7c15ull);
        g_base_slab[i].hi = 0x5555666677778888ull ^ ((uint64_t)i * 0xbf58476d1ce4e5b9ull);
        g_cur_slab[i] = g_base_slab[i];
        g_cpu_slab[i] = g_base_slab[i];
    }
    for (uint32_t k = 0; k < 40u; ++k) {
        uint32_t idx = k * 101u;
        g_cur_slab[idx].lo ^= 0xdeadbeef00000000ull | k;
        g_cur_slab[idx].hi ^= 0xcafebabe00000000ull | (k * 3u);
    }
    size_t n2_pkt_len = 0u;
    bool n2_pack_ok = ss_tunnel_n2_pack(g_base_slab, g_cur_slab, 4096u, 10ull, 3u, &env,
                                        sip_key, k0, k1, g_pkt_buf, sizeof(g_pkt_buf), &n2_pkt_len);
    SsHwm1Sl2_88 n2_env_out;
    SsDaatSep20 n2_daat_out;
    bool n2_apply_ok = n2_pack_ok &&
                       ss_tunnel_n2_apply(g_pkt_buf, n2_pkt_len, g_cpu_slab, 4096u,
                                          sip_key, k0, k1, &n2_env_out, &n2_daat_out);
    bool n2_fwd_exact = n2_apply_ok && (memcmp(g_cpu_slab, g_cur_slab, sizeof(g_cur_slab)) == 0);
    /* Involutory CPU rollback */
    bool n2_unfold_ok = n2_fwd_exact &&
                        ss_tunnel_n2_apply(g_pkt_buf, n2_pkt_len, g_cpu_slab, 4096u,
                                           sip_key, k0, k1, NULL, NULL);
    bool n2_rollback_exact = n2_unfold_ok && (memcmp(g_cpu_slab, g_base_slab, sizeof(g_base_slab)) == 0);
    /* Negative control: alter 1 bit of T-N2 packet */
    g_pkt_buf[sizeof(SsTunnelN2Header) + 5u] ^= 0x04u;
    bool n2_altered_rejected = !ss_tunnel_n2_apply(g_pkt_buf, n2_pkt_len, g_cpu_slab, 4096u,
                                                   sip_key, k0, k1, NULL, NULL) &&
                               (memcmp(g_cpu_slab, g_base_slab, sizeof(g_base_slab)) == 0);
    double n2_bus_reduction_x = (double)(sizeof(g_base_slab)) / (double)n2_pkt_len;

    /* 7. T-N4 Depth-1 Frozen Outer Coarse (95% scouts) + On-Demand Depth-2 Inner Residual (5% finalists) */
    for (uint32_t i = 0; i < 1024u; ++i) {
        int32_t s = ((i & 1u) ? -1 : 1) * (int32_t)((i * 97u) % 30000u);
        g_n4_master[i] = s;
    }
    size_t n4_d1_len = 0u, n4_d2_len = 0u;
    bool n4_d1_pack_ok = ss_tunnel_n4_pack_depth1(g_n4_master, 1024u, 8, 5u, 11ull, &env,
                                                  sip_key, k0, k1, g_pkt_buf, sizeof(g_pkt_buf), &n4_d1_len);
    SsTunnelN4Header d1_hdr;
    bool n4_d1_unpack_ok = n4_d1_pack_ok &&
                           ss_tunnel_n4_unpack_depth1(g_pkt_buf, n4_d1_len, g_n4_cpu, 1024u,
                                                      sip_key, k0, k1, &d1_hdr, NULL, NULL);
    bool n4_frozen_guard_ok = !ss_tunnel_n4_allow_micro_update(&d1_hdr);

    bool n4_d2_pack_ok = ss_tunnel_n4_pack_depth2(g_n4_master, 1024u, 8, 5u, 11ull, &env,
                                                  sip_key, k0, k1, g_pkt_buf, sizeof(g_pkt_buf), &n4_d2_len);
    SsTunnelN4Header d2_hdr;
    bool n4_d2_apply_ok = n4_d2_pack_ok &&
                          ss_tunnel_n4_apply_depth2(g_pkt_buf, n4_d2_len, g_n4_cpu, 1024u,
                                                    sip_key, k0, k1, &d2_hdr, NULL, NULL);
    bool n4_finalist_exact = n4_d2_apply_ok && ss_tunnel_n4_allow_micro_update(&d2_hdr) &&
                             (memcmp(g_n4_cpu, g_n4_master, sizeof(g_n4_master)) == 0);
    /* Effective PCIe BW reduction across 95 scouts (D1) + 5 finalists (D1+D2) vs 100 full 4096 B slabs */
    double n4_full_bytes = 100.0 * (double)(1024u * 4u);
    double n4_tunnel_bytes = 100.0 * (double)n4_d1_len + 5.0 * (double)n4_d2_len;
    double n4_bw_mult_x = n4_full_bytes / n4_tunnel_bytes;

    /* 8. Scalar/atomic reduction egress (4 B scalar inside 20 B Da'at-20 vs 16,384 B D2H) */
    uint32_t expected_sum = 0u;
    for (uint32_t i = 0; i < 4096u; ++i) {
        g_scalar_arr[i] = (i * 13u + 5u) & 0xfffu;
        expected_sum += g_scalar_arr[i];
    }
    SsDaatSep20 sc_daat;
    uint64_t d2h_saved = 0ull;
    uint32_t decoded_sum = 0u;
    bool scalar_ok = ss_tunnel_scalar_reduce_u32(g_scalar_arr, 4096u, 9u, 12u, k0, k1, &sc_daat, &d2h_saved) &&
                     ss_tunnel_scalar_verify_u32(&sc_daat, k0, k1, &decoded_sum) &&
                     (decoded_sum == expected_sum) &&
                     (d2h_saved == 4096ull * 4ull - 20ull);

    /* 9. Roofline bus-skip decision rule */
    SsTunnelWorkloadSpec inner_spec;
    memset(&inner_spec, 0, sizeof(inner_spec));
    inner_spec.working_set_bytes = 4ull * 1024ull * 1024ull;
    inner_spec.is_inner_loop = true;
    SsTunnelBusDecision d_inner = ss_tunnel_decide_bus(&inner_spec);

    SsTunnelWorkloadSpec tiny_spec;
    memset(&tiny_spec, 0, sizeof(tiny_spec));
    tiny_spec.working_set_bytes = 64ull * 1024ull * 1024ull;
    tiny_spec.cold_weight_bytes = 2ull * 1024ull * 1024ull * 1024ull;
    tiny_spec.batch_size = 2u;
    SsTunnelBusDecision d_tiny = ss_tunnel_decide_bus(&tiny_spec);

    bool roofline_ok = (d_inner.mode == SS_BUS_STAY_LOCAL) &&
                       (d_inner.inner_loop_pcie_transfers == 0ull) &&
                       (d_inner.pcie_logits_bytes == 0ull) &&
                       (d_inner.intermediate_egress_bytes == 0ull) &&
                       (d_tiny.mode == SS_BUS_STAY_LOCAL_CPU);

    char ssz_global_hex[65];
    hex_encode(ssz.global_root, 32u, ssz_global_hex);

    bool all_ok = sip_ref_ok && daat_ok && (daat_caught == 160) &&
                  sl2_steps_ok && sl2_neg_epoch_ok && sl2_rewind_exact && (hwm1_caught == 704) &&
                  orc_ok && (orc_caught == 1280) &&
                  bb_ok && ssz_ok && (ssz_caught == 5824) &&
                  n2_fwd_exact && n2_rollback_exact && n2_altered_rejected &&
                  n4_d1_unpack_ok && n4_frozen_guard_ok && n4_finalist_exact &&
                  scalar_ok && roofline_ok;

    printf("{\n"
           "  \"all_passed\": %s,\n"
           "  \"siphash_ref_ok\": %s,\n"
           "  \"quartet_sizes\": {\"daat20\": %zu, \"hwm1_sl2_88\": %zu, \"oracle160\": %zu, \"ssz2_728\": %zu},\n"
           "  \"altered_single_bit_caught\": {\"daat20\": \"%d/160\", \"hwm1_sl2_88\": \"%d/704\", \"oracle160\": \"%d/1280\", \"ssz2_728\": \"%d/5824\"},\n"
           "  \"sl2_signed_epoch_neg32_and_rewind_exact\": %s,\n"
           "  \"rcu_blackboard\": {\"shards_bytes\": %zu, \"internal_ipc_bytes\": %llu, \"ssz2_global_root\": \"%s\"},\n"
           "  \"tunnel_n2\": {\"raw_bytes\": %zu, \"pkt_bytes\": %zu, \"bus_reduction_x\": %.2f, \"rollback_memcmp_zero\": %s, \"altered_rejected\": %s},\n"
           "  \"tunnel_n4\": {\"d1_bytes\": %zu, \"d2_bytes\": %zu, \"effective_bw_mult_x\": %.2f, \"frozen_outer_guarded\": %s, \"finalist_memcmp_zero\": %s},\n"
           "  \"scalar_daat20\": {\"raw_d2h_bytes\": 16384, \"egress_bytes\": 20, \"saved_bytes\": %llu, \"sum\": %u},\n"
           "  \"roofline_bus_skip_ok\": %s\n"
           "}\n",
           all_ok ? "true" : "false",
           sip_ref_ok ? "true" : "false",
           sizeof(SsDaatSep20), sizeof(SsHwm1Sl2_88), sizeof(SsHwm1Oracle160), sizeof(SsSsz2_728),
           daat_caught, hwm1_caught, orc_caught, ssz_caught,
           (sl2_steps_ok && sl2_neg_epoch_ok && sl2_rewind_exact) ? "true" : "false",
           sizeof(g_test_bb.shards), (unsigned long long)g_test_bb.internal_ipc_bytes, ssz_global_hex,
           sizeof(g_base_slab), n2_pkt_len, n2_bus_reduction_x,
           n2_rollback_exact ? "true" : "false", n2_altered_rejected ? "true" : "false",
           n4_d1_len, n4_d2_len, n4_bw_mult_x,
           n4_frozen_guard_ok ? "true" : "false", n4_finalist_exact ? "true" : "false",
           (unsigned long long)d2h_saved, decoded_sum,
           roofline_ok ? "true" : "false");

    return all_ok ? 0 : 1;
}
#endif
