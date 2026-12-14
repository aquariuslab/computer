/* Incremental seal: correctness checks and a side-by-side timing against the ordered-chain vault.
 * Build: cc -O3 -std=c11 [-fopenmp] -I../include softspace_incremental_seal_test.c \
 *            softspace_universal_substrate.c -lm -o seal_test
 * Run:   ./seal_test [megabytes, default 64]
 *        ./seal_test --vectors   (JSON vectors shared with the TypeScript mirror) */
/* clock_gettime / CLOCK_MONOTONIC under -std=c11 (glibc, musl, Darwin); set before the first header */
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#include "softspace_universal_substrate.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int checks = 0, failures = 0;
#define CHECK(cond, name) do { ++checks; if (!(cond)) { ++failures; printf("FAIL  %s\n", name); } } while (0)

static double now_sec(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec + (double)t.tv_nsec * 1e-9;
}

static uint64_t rng_state = UINT64_C(0x9e3779b97f4a7c15);
static uint64_t rng(void) {
    uint64_t z = (rng_state += UINT64_C(0x9e3779b97f4a7c15));
    z = (z ^ (z >> 30)) * UINT64_C(0xbf58476d1ce4e5b9);
    z = (z ^ (z >> 27)) * UINT64_C(0x94d049bb133111eb);
    return z ^ (z >> 31);
}

static const uint8_t KEY[16] = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16};

static void correctness(void) {
    /* Sizes around the 7-byte group boundary, including a ragged final carrier. */
    static const size_t sizes[] = {1, 6, 7, 8, 13, 14, 15, 700, 4099};
    for (size_t s = 0; s < sizeof(sizes) / sizeof(sizes[0]); ++s) {
        size_t n = sizes[s];
        uint8_t *ref = malloc(n), *out = malloc(n), *orig = malloc(n);
        for (size_t i = 0; i < n; ++i) ref[i] = (uint8_t)rng();
        memcpy(orig, ref, n);
        SsSealVault v;
        memset(&v, 0, sizeof(v));
        CHECK(ss_seal_init(&v, ref, n, 7, 0, KEY), "init");
        CHECK(ss_seal_verify(&v, 0), "verify after init");
        CHECK(!ss_seal_verify(&v, 1), "wrong expected epoch rejected");
        CHECK(ss_seal_read(&v, 0, out, n) && !memcmp(out, ref, n), "full read round trip");

        /* Random range commits tracked against a plain reference buffer; patches kept for undo. */
        enum { STEPS = 40 };
        SsSealPatch patches[STEPS];
        memset(patches, 0, sizeof(patches));
        SsDigest128 sum0 = v.sum;
        SsCarrier16 header0[4];
        memcpy(header0, v.header, sizeof(header0));
        int ok = 1;
        for (uint32_t e = 0; e < STEPS; ++e) {
            size_t off = (size_t)(rng() % n);
            size_t len = 1u + (size_t)(rng() % (n - off));
            if (len > 40) len = 1u + len % 40u;
            uint8_t buf[40];
            for (size_t i = 0; i < len; ++i) buf[i] = (uint8_t)rng();
            memcpy(ref + off, buf, len);
            ok &= ss_seal_commit_range(&v, e, e + 1, off, buf, len, &patches[e]);
        }
        CHECK(ok, "range commits accepted");
        CHECK(ss_seal_verify(&v, STEPS), "full verify after incremental commits");
        CHECK(ss_seal_read(&v, STEPS, out, n) && !memcmp(out, ref, n), "content matches reference");
        size_t off = n / 2, len = n - off < 9 ? n - off : 9;
        CHECK(ss_seal_read_range(&v, STEPS, off, out, len) && !memcmp(out, ref + off, len), "range read");

        /* The incrementally maintained seal equals a seal built from scratch on the same bytes. */
        SsSealVault fresh;
        memset(&fresh, 0, sizeof(fresh));
        ss_seal_init(&fresh, ref, n, 7, STEPS, KEY);
        CHECK(fresh.sum.lo == v.sum.lo && fresh.sum.hi == v.sum.hi
              && !memcmp(fresh.header, v.header, sizeof(v.header))
              && !memcmp(fresh.particles, v.particles, v.count * 16u), "incremental seal == from-scratch seal");
        ss_seal_free(&fresh);

        /* A patch that is not the newest one is refused. */
        if (STEPS > 1) CHECK(!ss_seal_patch_toggle(&v, &patches[0]), "out-of-order patch refused");

        /* Undo every patch newest-first: exact return to the original seal and bytes. */
        ok = 1;
        for (int e = STEPS - 1; e >= 0; --e) ok &= ss_seal_patch_toggle(&v, &patches[e]);
        CHECK(ok, "undo chain accepted");
        CHECK(v.epoch == 0 && v.sum.lo == sum0.lo && v.sum.hi == sum0.hi
              && !memcmp(v.header, header0, sizeof(header0)), "undo restores seal bit for bit");
        CHECK(ss_seal_read(&v, 0, out, n) && !memcmp(out, orig, n), "undo restores bytes");

        /* Redo forward again, then check tamper detection on the final state. */
        ok = 1;
        for (int e = 0; e < STEPS; ++e) ok &= ss_seal_patch_toggle(&v, &patches[e]);
        CHECK(ok && ss_seal_read(&v, STEPS, out, n) && !memcmp(out, ref, n), "redo reproduces final state");

        size_t c = (size_t)(rng() % v.count);
        v.particles[c].w[1] ^= 4u;
        CHECK(!ss_seal_verify(&v, STEPS), "payload bit flip caught");
        CHECK(!ss_seal_read_range(&v, STEPS, 7u * c, out, 1), "range read rejects altered carrier");
        uint8_t one = 0x55;
        CHECK(!ss_seal_commit_range(&v, STEPS, STEPS + 1, 7u * c, &one, 1, NULL), "commit onto altered carrier refused");
        v.particles[c].w[1] ^= 4u;
        v.particles[c].w[3] ^= 1u;
        CHECK(!ss_seal_verify(&v, STEPS), "tag bit flip caught");
        v.particles[c].w[3] ^= 1u;
        if (v.count > 1) {
            SsCarrier16 t = v.particles[0];
            v.particles[0] = v.particles[1];
            v.particles[1] = t;
            CHECK(!ss_seal_verify(&v, STEPS), "carrier reorder caught");
            t = v.particles[0]; v.particles[0] = v.particles[1]; v.particles[1] = t;
        }
        v.header[2].w[0] ^= 2u;
        CHECK(!ss_seal_verify(&v, STEPS) && !ss_seal_read_range(&v, STEPS, 0, out, 1), "header bit flip caught");
        v.header[2].w[0] ^= 2u;
        v.sum.lo += 1u;
        CHECK(!ss_seal_verify(&v, STEPS), "sum drift caught");
        v.sum.lo -= 1u;
        CHECK(ss_seal_verify(&v, STEPS), "restored state verifies");

        /* Splice: a carrier that was valid at this index in an older epoch is put back. */
        SsSealPatch last;
        memset(&last, 0, sizeof(last));
        uint8_t flip = (uint8_t)(ref[0] ^ 0xffu);
        SsCarrier16 stale = v.particles[0];
        CHECK(ss_seal_commit_range(&v, STEPS, STEPS + 1, 0, &flip, 1, &last), "commit for splice test");
        SsCarrier16 current = v.particles[0];
        v.particles[0] = stale;
        CHECK(!ss_seal_verify(&v, STEPS + 1), "stale-carrier splice caught by sum");
        v.particles[0] = current;
        /* Rollback: whole older state presented under the newer epoch number. */
        CHECK(ss_seal_patch_toggle(&v, &last) && !ss_seal_verify(&v, STEPS + 1), "rollback caught by expected epoch");
        /* A tampered patch is refused and leaves the vault unchanged. */
        if (last.entry_count) {
            last.entries[0].x.w[0] ^= 8u;
            SsDigest128 keep = v.sum;
            CHECK(!ss_seal_patch_toggle(&v, &last) && keep.lo == v.sum.lo && ss_seal_verify(&v, STEPS), "tampered patch refused, vault intact");
            last.entries[0].x.w[0] ^= 8u;
        }
        ss_seal_patch_free(&last);

        /* Whole-buffer commit re-seals only what differs and agrees with the reference. */
        ref[n - 1] ^= 0x21u;
        SsSealPatch whole;
        memset(&whole, 0, sizeof(whole));
        CHECK(ss_seal_commit(&v, STEPS, STEPS + 1, ref, n, &whole) && whole.entry_count == 1, "whole-buffer commit: one carrier re-sealed");
        CHECK(ss_seal_read(&v, STEPS + 1, out, n) && !memcmp(out, ref, n), "whole-buffer commit content");
        ss_seal_patch_free(&whole);

        /* A different key yields a different seal for the same bytes. */
        uint8_t key2[16];
        memcpy(key2, KEY, 16);
        key2[15] ^= 1u;
        SsSealVault other;
        memset(&other, 0, sizeof(other));
        ss_seal_init(&other, ref, n, 7, STEPS + 1, key2);
        CHECK(memcmp(other.header, v.header, sizeof(v.header)) != 0, "key separates seals");
        ss_seal_free(&other);

        for (int e = 0; e < STEPS; ++e) ss_seal_patch_free(&patches[e]);
        ss_seal_free(&v);
        free(ref); free(out); free(orig);
    }
}

static void timing(size_t mb) {
    size_t n = mb << 20;
    uint8_t *data = malloc(n), *out = malloc(n);
    for (size_t i = 0; i < n; ++i) data[i] = (uint8_t)((i * 2654435761u) >> 24);

    /* Bulk rows report the best of three runs, so first-touch page faults are excluded. */
    enum { RUNS = 3 };
    double chain_seal = 1e9, chain_read = 1e9, chain_commit = 1e9, seal = 1e9, read = 1e9, t;
    size_t dense_bytes = 0;
    for (int run = 0; run < RUNS; ++run) {
        SsVault chain;
        memset(&chain, 0, sizeof(chain));
        t = now_sec();
        ss_vault_init(&chain, data, n, 7, 0, 0x1234);
        t = now_sec() - t;
        if (t < chain_seal) chain_seal = t;
        t = now_sec();
        ss_vault_read(&chain, 0, out, n);
        t = now_sec() - t;
        if (t < chain_read) chain_read = t;
        data[12345] ^= 1u;
        t = now_sec();
        ss_vault_commit(&chain, 0, 1, data, n);
        t = now_sec() - t;
        if (t < chain_commit) chain_commit = t;
        data[999] ^= 1u;
        SsPatch dense;
        memset(&dense, 0, sizeof(dense));
        ss_patch_make(&chain, &dense, 1, 2, data, n);
        dense_bytes = dense.count * sizeof(SsCarrier16);
        ss_patch_free(&dense);
        ss_vault_free(&chain);
        data[12345] ^= 1u;
        data[999] ^= 1u;
    }

    SsSealVault v;
    int ok = 1;
    for (int run = 0; run < RUNS; ++run) {
        memset(&v, 0, sizeof(v));
        t = now_sec();
        ss_seal_init(&v, data, n, 7, 0, KEY);
        t = now_sec() - t;
        if (t < seal) seal = t;
        t = now_sec();
        ok &= ss_seal_read(&v, 0, out, n);
        t = now_sec() - t;
        if (t < read) read = t;
        ok &= !memcmp(out, data, n);
        if (run + 1 < RUNS) ss_seal_free(&v);
    }

    enum { REPS = 200000 };
    uint8_t byte = (uint8_t)(data[12345] ^ 1u);
    SsSealPatch p;
    memset(&p, 0, sizeof(p));
    ss_seal_commit_range(&v, 0, 1, 12345, &byte, 1, &p);
    size_t sparse_bytes = p.entry_count * sizeof(SsSealPatchEntry) + sizeof(p);
    t = now_sec();
    for (int r = 0; r < REPS; ++r) {
        ok &= ss_seal_patch_toggle(&v, &p);   /* undo */
        ok &= ss_seal_patch_toggle(&v, &p);   /* redo */
    }
    double toggle = (now_sec() - t) / (2.0 * REPS);
    ss_seal_patch_toggle(&v, &p);
    ss_seal_patch_free(&p);
    t = now_sec();
    for (uint32_t r = 0; r < REPS; ++r) {
        byte ^= 1u;
        ok &= ss_seal_commit_range(&v, r, r + 1, 12345, &byte, 1, NULL);
    }
    double commit = (now_sec() - t) / REPS;
    data[12345] = byte;
    t = now_sec();
    ok &= ss_seal_commit(&v, REPS, REPS + 1, data, n, NULL);
    double whole = now_sec() - t;
    ok &= ss_seal_verify(&v, REPS + 1);
    CHECK(ok, "timing run stayed valid");
    ss_seal_free(&v);

    double m = (double)n / 1e6;
    printf("\npayload %zu MB\n", mb);
    printf("%-34s %14s %14s\n", "", "ordered chain", "incremental");
    printf("%-34s %9.3f s    %9.3f s    (%.0f vs %.0f MB/s)\n", "seal", chain_seal, seal, m / chain_seal, m / seal);
    printf("%-34s %9.3f s    %9.3f s    (%.0f vs %.0f MB/s)\n", "verify + read", chain_read, read, m / chain_read, m / read);
    printf("%-34s %9.3f s    %9.0f ns\n", "commit 1 byte (range API)", chain_commit, commit * 1e9);
    printf("%-34s %9.3f s    %9.3f s\n", "commit 1 byte (whole-buffer API)", chain_commit, whole);
    printf("%-34s %14s %9.0f ns\n", "undo or redo a 1-byte patch", "", toggle * 1e9);
    printf("%-34s %11zu B  %11zu B\n", "patch size for 1 byte", dense_bytes, sparse_bytes);
    free(data); free(out);
}

/* Shared vectors for the TypeScript mirror: `seal_test --vectors > engine/tests/fixtures/incremental-seal-vectors.json` */
static void print_words(const char *name, const SsCarrier16 *p, size_t count, const char *tail) {
    printf("\"%s\":[", name);
    for (size_t i = 0; i < count; ++i) {
        for (int j = 0; j < 4; ++j) printf("%s%u", (i || j) ? "," : "", (unsigned)p[i].w[j]);
    }
    printf("]%s", tail);
}

static void print_state(const SsSealVault *v, const char *tail) {
    printf("{\"epoch\":%u,\"sumLo\":\"%016llx\",\"sumHi\":\"%016llx\",", (unsigned)v->epoch,
           (unsigned long long)v->sum.lo, (unsigned long long)v->sum.hi);
    print_words("header", v->header, 4, ",");
    print_words("particles", v->particles, v->count, "}");
    printf("%s", tail);
}

static void vectors(void) {
    static const size_t sizes[] = {1, 7, 8, 20, 64};
    rng_state = UINT64_C(0x51ced5eedc0ffee5);
    printf("{\"schema\":\"aquarius.softspace.incremental-seal.vectors.v1\",\"cases\":[\n");
    for (size_t s = 0; s < sizeof(sizes) / sizeof(sizes[0]); ++s) {
        size_t n = sizes[s];
        uint8_t key[16], data[64];
        for (int i = 0; i < 16; ++i) key[i] = (uint8_t)rng();
        for (size_t i = 0; i < n; ++i) data[i] = (uint8_t)rng();
        uint32_t domain = (uint32_t)rng();
        uint32_t epoch = (uint32_t)(rng() % 1000u);
        SsSealVault v;
        memset(&v, 0, sizeof(v));
        ss_seal_init(&v, data, n, domain, epoch, key);
        printf("{\"key\":\"");
        for (int i = 0; i < 16; ++i) printf("%02x", key[i]);
        printf("\",\"domain\":%u,\"epoch\":%u,\"data\":\"", (unsigned)domain, (unsigned)epoch);
        for (size_t i = 0; i < n; ++i) printf("%02x", data[i]);
        printf("\",\n \"init\":");
        print_state(&v, ",\n \"commits\":[");
        for (int step = 0; step < 4; ++step) {
            size_t off = (size_t)(rng() % n);
            size_t len = 1u + (size_t)(rng() % (n - off));
            uint8_t buf[64];
            for (size_t i = 0; i < len; ++i) buf[i] = (uint8_t)rng();
            SsSealPatch p;
            memset(&p, 0, sizeof(p));
            ss_seal_commit_range(&v, epoch, epoch + 1u, off, buf, len, &p);
            ++epoch;
            printf("%s\n  {\"offset\":%zu,\"data\":\"", step ? "," : "", off);
            for (size_t i = 0; i < len; ++i) printf("%02x", buf[i]);
            printf("\",\"deltaLo\":\"%016llx\",\"deltaHi\":\"%016llx\",\"entries\":[",
                   (unsigned long long)p.delta.lo, (unsigned long long)p.delta.hi);
            for (size_t j = 0; j < p.entry_count; ++j) {
                printf("%s[%u,%u,%u,%u,%u]", j ? "," : "", (unsigned)p.entries[j].index,
                       (unsigned)p.entries[j].x.w[0], (unsigned)p.entries[j].x.w[1],
                       (unsigned)p.entries[j].x.w[2], (unsigned)p.entries[j].x.w[3]);
            }
            printf("],\"state\":");
            print_state(&v, "}");
            ss_seal_patch_free(&p);
        }
        printf("]}%s\n", s + 1 < sizeof(sizes) / sizeof(sizes[0]) ? "," : "");
        ss_seal_free(&v);
    }
    printf("]}\n");
}

static void overlay_correctness(void) {
    SsOverlayVault ov;
    memset(&ov, 0, sizeof(ov));
    CHECK(ss_overlay_vault_create(&ov, KEY, 512u), "overlay create");
    CHECK(ov.vault.epoch == 1u && ov.used == SS_OVERLAY_HEADER_BYTES && ov.live == 0u && ov.total == 0u,
          "overlay initial state");

    SsOverlayTx tx1, tx2, tx3, tx4;
    memset(&tx1, 0, sizeof(tx1));
    memset(&tx2, 0, sizeof(tx2));
    memset(&tx3, 0, sizeof(tx3));
    memset(&tx4, 0, sizeof(tx4));

    const char *p_val = "{\"monolayers\":7,\"salt\":\"1122334455667788\"}";
    const char *op1_v1 = "{\"revises\":null,\"value\":{\"law\":\"radix-2\"}}";
    const char *op1_v2 = "{\"revises\":null,\"value\":{\"law\":\"radix-2-blocked\"}}";

    CHECK(ss_overlay_vault_put(&ov, SS_OVERLAY_KIND_PERSONAL, "", 0u, p_val, strlen(p_val), &tx1) == 1,
          "overlay put personal");
    /* Unchanged put is a no-op returning 2 and advancing no epoch. */
    uint32_t ep_after_1 = ov.vault.epoch;
    CHECK(ss_overlay_vault_put(&ov, SS_OVERLAY_KIND_PERSONAL, "", 0u, p_val, strlen(p_val), NULL) == 2
          && ov.vault.epoch == ep_after_1, "overlay unchanged put is no-op");

    CHECK(ss_overlay_vault_put(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, op1_v1, strlen(op1_v1), &tx2) == 1,
          "overlay put operator");
    CHECK(ss_overlay_vault_put(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, op1_v2, strlen(op1_v2), &tx3) == 1,
          "overlay update operator retires prior slot");
    CHECK(ov.live == 2u && ov.total == 3u, "overlay live/total counts after replace");

    const uint8_t *got = NULL;
    size_t got_len = 0;
    CHECK(ss_overlay_vault_get(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, &got, &got_len)
          && got_len == strlen(op1_v2) && memcmp(got, op1_v2, got_len) == 0,
          "overlay get returns updated value");

    /* Exact undo & redo of update transaction */
    SsDigest128 sum_after_3 = ov.vault.sum;
    SsCarrier16 hdr_after_3[4];
    memcpy(hdr_after_3, ov.vault.header, sizeof(hdr_after_3));
    CHECK(ss_overlay_vault_undo(&ov, &tx3), "overlay undo update");
    CHECK(ss_overlay_vault_get(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, &got, &got_len)
          && got_len == strlen(op1_v1) && memcmp(got, op1_v1, got_len) == 0,
          "overlay undo restores prior record");
    CHECK(ss_overlay_vault_redo(&ov, &tx3), "overlay redo update");
    CHECK(ov.vault.sum.lo == sum_after_3.lo && ov.vault.sum.hi == sum_after_3.hi
          && memcmp(ov.vault.header, hdr_after_3, sizeof(hdr_after_3)) == 0,
          "overlay redo restores seal bit for bit");

    /* Remove & undo/redo */
    CHECK(ss_overlay_vault_remove(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, &tx4) == 1, "overlay remove");
    CHECK(ov.live == 1u && !ss_overlay_vault_get(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, &got, &got_len),
          "overlay removed record absent");
    CHECK(ss_overlay_vault_undo(&ov, &tx4), "overlay undo remove");
    CHECK(ov.live == 2u && ss_overlay_vault_get(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, &got, &got_len)
          && got_len == strlen(op1_v2), "overlay undo remove restores record");

    /* Full fail-closed restore from resting sealed image */
    SsOverlayVault restored;
    memset(&restored, 0, sizeof(restored));
    CHECK(ss_overlay_vault_restore(&restored, ov.vault.header, ov.vault.particles,
                                   ov.capacity, ov.vault.epoch, KEY),
          "overlay restore from sealed image");
    CHECK(restored.used == ov.used && restored.live == ov.live && restored.total == ov.total
          && memcmp(restored.plain, ov.plain, ov.capacity) == 0,
          "overlay restored plain matches bit for bit");

    /* Negative control: altered carrier rejected on restore */
    ov.vault.particles[0].w[1] ^= 8u;
    SsOverlayVault bad;
    memset(&bad, 0, sizeof(bad));
    CHECK(!ss_overlay_vault_restore(&bad, ov.vault.header, ov.vault.particles,
                                    ov.capacity, ov.vault.epoch, KEY),
          "negative_control: altered overlay image refused");
    ov.vault.particles[0].w[1] ^= 8u;

    /* Compaction drops retired records and preserves live ones */
    SsOverlayVault compacted;
    memset(&compacted, 0, sizeof(compacted));
    CHECK(ss_overlay_vault_compact(&ov, KEY, 0u, &compacted), "overlay compact");
    CHECK(compacted.live == 2u && compacted.total == 2u && compacted.used < ov.used
          && compacted.vault.epoch == ov.vault.epoch + 1u,
          "overlay compact shrinks retired slots");
    CHECK(ss_overlay_vault_get(&compacted, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, &got, &got_len)
          && got_len == strlen(op1_v2) && memcmp(got, op1_v2, got_len) == 0,
          "overlay compact preserves live operator");

    /* 512 KiB overlay create + verify latency sanity */
    SsOverlayVault big;
    memset(&big, 0, sizeof(big));
    double t0 = now_sec();
    int big_ok = ss_overlay_vault_create(&big, KEY, 512u * 1024u);
    double t_create_ms = (now_sec() - t0) * 1e3;
    double t1 = now_sec();
    big_ok &= ss_seal_verify(&big.vault, big.vault.epoch);
    double t_verify_ms = (now_sec() - t1) * 1e3;
    CHECK(big_ok, "overlay 512 KiB create+verify");
    printf("overlay 512 KiB C11: create=%.2f ms, verify=%.2f ms\n", t_create_ms, t_verify_ms);

    ss_overlay_vault_free(&big);
    ss_overlay_vault_free(&compacted);
    ss_overlay_vault_free(&restored);
    ss_overlay_tx_free(&tx4);
    ss_overlay_tx_free(&tx3);
    ss_overlay_tx_free(&tx2);
    ss_overlay_tx_free(&tx1);
    ss_overlay_vault_free(&ov);
}

static void overlay_vectors(void) {
    /* Deterministic overlay scenario for bit-exact parity check with TypeScript SovereignOverlayVault */
    SsOverlayVault ov;
    memset(&ov, 0, sizeof(ov));
    if (!ss_overlay_vault_create(&ov, KEY, 256u)) exit(1);
    SsOverlayTx tx1 = {0}, tx2 = {0}, tx3 = {0};
    const char *p0 = "{\"monolayers\":3}";
    const char *o1 = "{\"law\":\"fft\"}";
    const char *o2 = "{\"law\":\"fft-v2\"}";
    if (ss_overlay_vault_put(&ov, SS_OVERLAY_KIND_PERSONAL, "", 0u, p0, strlen(p0), &tx1) != 1) exit(1);
    if (ss_overlay_vault_put(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, o1, strlen(o1), &tx2) != 1) exit(1);
    if (ss_overlay_vault_put(&ov, SS_OVERLAY_KIND_OPERATOR, "op-fft", 6u, o2, strlen(o2), &tx3) != 1) exit(1);
    printf("{\"schema\":\"aquarius.softspace.overlay-vault.vectors.v1\",\"capacity\":256,\"key\":\"");
    for (int i = 0; i < 16; ++i) printf("%02x", KEY[i]);
    printf("\",\"afterPut3\":");
    print_state(&ov.vault, ",\"afterUndo3\":");
    if (!ss_overlay_vault_undo(&ov, &tx3)) exit(1);
    print_state(&ov.vault, ",\"afterCompact\":");
    if (!ss_overlay_vault_redo(&ov, &tx3)) exit(1);
    SsOverlayVault comp = {0};
    if (!ss_overlay_vault_compact(&ov, KEY, 0u, &comp)) exit(1);
    print_state(&comp.vault, "}\n");
    ss_overlay_vault_free(&comp);
    ss_overlay_tx_free(&tx3);
    ss_overlay_tx_free(&tx2);
    ss_overlay_tx_free(&tx1);
    ss_overlay_vault_free(&ov);
}

int main(int argc, char **argv) {
    if (argc > 1 && !strcmp(argv[1], "--vectors")) {
        vectors();
        return 0;
    }
    if (argc > 1 && !strcmp(argv[1], "--overlay-vectors")) {
        overlay_vectors();
        return 0;
    }
    correctness();
    overlay_correctness();
    printf("correctness: %d checks, %d failures\n", checks, failures);
    timing(argc > 1 ? (size_t)strtoul(argv[1], NULL, 10) : 64u);
    return failures ? 1 : 0;
}
