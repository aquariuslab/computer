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

#include <math.h>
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
    static const size_t sizes[] = {1, 6, 7, 8, 13, 14, 15, 700, 4099, 55, 56, 57, 21, 22, 27, 28, 29};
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

        /* Guard both ends of the output across the four-carrier boundary. */
        if (n >= 21 && n <= 29) {
            uint8_t guarded[1 + 5 * 7], expected[sizeof(guarded)];
            memset(guarded, 0xa5, sizeof(guarded));
            memcpy(expected, guarded, sizeof(expected));
            memcpy(expected + 1, ref, n);
            CHECK(ss_seal_read(&v, 0, guarded + 1, n) && !memcmp(guarded, expected, sizeof(guarded)),
                  "full read writes exactly the requested bytes");

            v.particles[v.count - 1].w[1] ^= 4u;
            memset(guarded, 0xa5, sizeof(guarded));
            memset(expected + 1, 0, n);
            CHECK(!ss_seal_read(&v, 0, guarded + 1, n) && !memcmp(guarded, expected, sizeof(guarded)),
                  "failed full read clears exactly the requested bytes");
            v.particles[v.count - 1].w[1] ^= 4u;
        }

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
        memset(out, 0xa5, n);
        CHECK(!ss_seal_read(&v, STEPS, out, n), "full read rejects altered carrier");
        uint8_t residue = 0;
        for (size_t i = 0; i < n; ++i) residue |= out[i];
        CHECK(residue == 0, "failed full read clears the entire output");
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

#ifndef _OPENMP
        /* A serial decode into the carrier array can overwrite an unread
         * carrier. It must still detect the damage and wipe the output. */
        if (n == 56) {
            uint8_t *overlap = (uint8_t *)v.particles + sizeof(*v.particles);
            const uint8_t zeros[56] = {0};
            CHECK(!ss_seal_read(&v, STEPS + 1, overlap, n) && !memcmp(overlap, zeros, n),
                  "serial decode checks carriers in order and clears overlapping output");
        }
#endif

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
        ok &= ss_seal_init(&v, data, n, 7, 0, KEY);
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
    CHECK(ss_seal_commit_range(&v, 0, 1, 12345, &byte, 1, &p) && p.entry_count == 1
          && ss_seal_read_range(&v, 1, 12345, out, 1) && out[0] == byte, "timing patch changes one byte");
    size_t sparse_bytes = p.entry_count * sizeof(SsSealPatchEntry) + sizeof(p);
    t = now_sec();
    for (int r = 0; r < REPS; ++r) {
        ok &= ss_seal_patch_toggle(&v, &p);   /* undo */
        ok &= ss_seal_patch_toggle(&v, &p);   /* redo */
    }
    double toggle = (now_sec() - t) / (2.0 * REPS);
    CHECK(ss_seal_patch_toggle(&v, &p) && ss_seal_read_range(&v, 0, 12345, out, 1)
          && out[0] == data[12345], "timing undo restores original byte");
    ss_seal_patch_free(&p);

    /* Each commit writes the header and exactly one changed carrier, without a patch allocation. */
    const uint64_t one_change = sizeof(v.header) + sizeof(*v.particles);
    uint64_t written = v.traffic.carrier_written;
    byte = data[12345];
    t = now_sec();
    for (uint32_t r = 0; r < REPS; ++r) {
        byte ^= 1u;
        ok &= ss_seal_commit_range(&v, r, r + 1, 12345, &byte, 1, NULL);
    }
    double commit = (now_sec() - t) / REPS;
    CHECK(v.traffic.carrier_written - written == REPS * one_change
          && ss_seal_read_range(&v, REPS, 12345, out, 1) && out[0] == byte, "each timed range commit changes one byte");

    data[12345] = byte ^ 1u;
    written = v.traffic.carrier_written;
    t = now_sec();
    ok &= ss_seal_commit(&v, REPS, REPS + 1, data, n, NULL);
    double whole = now_sec() - t;
    CHECK(v.traffic.carrier_written - written == one_change
          && ss_seal_read(&v, REPS + 1, out, n) && !memcmp(out, data, n), "timed whole-buffer commit changes one byte");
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

static void roofline_and_merlin_correctness(void) {
    /* 1. L1d radix ss_field_apportion_quantize (_ws and default) exact mass conservation */
    {
        enum { N = 4096 };
        double *dens = malloc(N * sizeof(double));
        uint32_t *c1 = malloc(N * sizeof(uint32_t));
        uint32_t *c2 = malloc(N * sizeof(uint32_t));
        uint8_t *u1 = malloc(N);
        uint8_t *u2 = malloc(N);
        uint16_t *ws = malloc(N * sizeof(uint16_t));
        uint64_t s = UINT64_C(0x123456789abcdef0);
        for (size_t i = 0; i < N; ++i) {
            s = s * UINT64_C(6364136223846793005) + UINT64_C(1442695040888963407);
            dens[i] = (double)(s >> 11) * (1.0 / 9007199254740992.0) * ((i % 7u == 0u) ? 100.0 : 1.0);
        }
        SsQuantizeReport r1 = {0}, r2 = {0};
        CHECK(ss_field_apportion_quantize(dens, N, UINT64_C(10000000), c1, u1, &r1), "apportion default succeeds");
        CHECK(ss_field_apportion_quantize_ws(dens, N, UINT64_C(10000000), c2, u2, ws, N, &r2), "apportion _ws succeeds");
        CHECK(r1.apportioned_mass == UINT64_C(10000000) && r1.mass_rule_ok == 1, "apportion mass exact");
        CHECK(memcmp(c1, c2, N * sizeof(uint32_t)) == 0 && memcmp(u1, u2, N) == 0 && r1.p99_count == r2.p99_count,
              "apportion _ws bit-exact with default");
        /* Small stack-only path (<= 2048 cells, 0 malloc) */
        SsQuantizeReport r3 = {0};
        CHECK(ss_field_apportion_quantize(dens, 512u, UINT64_C(500000), c1, u1, &r3)
              && r3.apportioned_mass == UINT64_C(500000), "apportion stack fast-path exact");
        free(dens); free(c1); free(c2); free(u1); free(u2); free(ws);
    }

    /* 2. Hilbert 48-bit radix sort _ws + decode round trip */
    {
        enum { P = 1024 };
        float *xyz = malloc(P * 3u * sizeof(float));
        float *dec = malloc(P * 3u * sizeof(float));
        uint8_t *enc1 = malloc(P * 8u);
        uint8_t *enc2 = malloc(P * 8u);
        uint64_t *hws = malloc(P * 2u * sizeof(uint64_t));
        for (size_t i = 0; i < P * 3u; ++i) xyz[i] = (float)((double)(rng() >> 40) / 16777216.0);
        size_t l1 = ss_cloud_encode_hilbert(xyz, P, enc1, P * 8u);
        size_t l2 = ss_cloud_encode_hilbert_ws(xyz, P, enc2, P * 8u, hws, P * 2u);
        CHECK(l1 > 0 && l1 == l2 && memcmp(enc1, enc2, l1) == 0, "hilbert radix _ws bit-exact");
        CHECK(ss_cloud_decode_hilbert(enc2, l2, P, dec) == 1, "hilbert radix decode valid");
        free(xyz); free(dec); free(enc1); free(enc2); free(hws);
    }

    /* 3. Reusable SsIprWorkspace (including uninitialized stack storage + live N5/IMP-5 counters) */
    {
        SsIprWorkspace ws;
        /* Fill stack struct with non-zero sentinel bytes to verify uninitialized-stack safety */
        memset(&ws, 0xa5, sizeof(ws));
        CHECK(ss_ipr_workspace_init(&ws, 1024u), "ipr workspace init on uninitialized stack storage");
        SsPolicy64 p1 = {{0}}, p2 = {{0}};
        SsIprStats s1 = {0}, s2 = {0};
        CHECK(ss_ipr_search(&p1, &s1, 64u, 1024u, 42u), "ipr search default");
        CHECK(ss_ipr_search_ws(&ws, &p2, &s2, 64u, 1024u, 42u), "ipr search ws");
        CHECK(memcmp(&p1, &p2, sizeof(p1)) == 0 && s1.proposals_digest == s2.proposals_digest
              && s2.rollback_failures == 0u, "ipr workspace bit-exact parity");
        CHECK(ws.n5_xor_rollbacks > 0u && ws.freelist_waves == 16u
              && ws.freelist_fragments == 1u && ws.freelist_leaked_slots == 0u,
              "live SsXorFrame rollbacks & IMP-5 freelist fragments==1/leaks==0 in ss_ipr_search_ws");
        SsWaveRoofReport roof = {0};
        CHECK(ss_calibrate_wave_ws(&ws, &roof, 42u) && roof.selected_wave > 0u, "calibrate wave ws");
        ss_ipr_workspace_free(&ws);
    }

    /* 4. IMP-5 Coalescing SsFreeList (fragments==1, leaked==0) */
    {
        SsFreeInterval backing[64];
        SsFreeList fl = {0};
        CHECK(ss_freelist_init_fixed(&fl, backing, 64u, 1024u), "freelist fixed init");
        uint32_t starts[16], lens[16];
        int ok = 1;
        for (int i = 0; i < 16; ++i) {
            lens[i] = (uint32_t)(16 + (i % 5) * 8);
            ok &= ss_freelist_alloc(&fl, lens[i], &starts[i]);
        }
        CHECK(ok && fl.allocated_slots > 0u, "freelist alloc 16 blocks");
        /* Free in scrambled order (evens first, then odds) to stress both left & right coalescing */
        for (int i = 0; i < 16; i += 2) ok &= ss_freelist_free(&fl, starts[i], lens[i]);
        CHECK(ok && ss_freelist_fragments(&fl) > 1u, "freelist fragmented mid-flight");
        /* Negative control: double-free rejected fail-closed */
        CHECK(!ss_freelist_free(&fl, starts[0], lens[0]), "negative_control: freelist double-free refused");
        for (int i = 1; i < 16; i += 2) ok &= ss_freelist_free(&fl, starts[i], lens[i]);
        CHECK(ok && ss_freelist_fragments(&fl) == 1u && fl.allocated_slots == 0u
              && fl.intervals[0].start == 0u && fl.intervals[0].len == 1024u,
              "IMP-5 freelist coalesces to fragments==1 and leaked==0");
        ss_freelist_destroy(&fl);
    }

    /* 5. Fixed-slab N5 SsXorFrame (0 hot malloc, memcmp==0 unfold) */
    {
        enum { SLAB_N = 128, CAP = 32 };
        SsCarrier16 slab[SLAB_N], snapshot[SLAB_N];
        for (int i = 0; i < SLAB_N; ++i) {
            for (int w = 0; w < 4; ++w) slab[i].w[w] = (uint32_t)rng();
        }
        memcpy(snapshot, slab, sizeof(slab));
        uint32_t idx_buf[CAP];
        SsCarrier16 delta_buf[CAP];
        SsXorFrame f = {0};
        CHECK(ss_xor_frame_init_fixed(&f, idx_buf, delta_buf, CAP, 7u), "xor frame fixed init");
        int ok = 1;
        for (int i = 0; i < CAP; ++i) {
            SsCarrier16 next = {{ (uint32_t)rng(), (uint32_t)rng(), (uint32_t)rng(), (uint32_t)rng() }};
            ok &= ss_xor_frame_apply(&f, slab, (uint32_t)(i * 3 % SLAB_N), next);
        }
        CHECK(ok && f.count == CAP && memcmp(slab, snapshot, sizeof(slab)) != 0, "xor frame mutated slab");
        /* Capacity limit enforced fail-closed on fixed backing */
        SsCarrier16 extra = {{1u, 2u, 3u, 4u}};
        CHECK(!ss_xor_frame_apply(&f, slab, 0u, extra), "negative_control: fixed xor frame refuses overflow");
        ss_xor_frame_unfold(&f, slab);
        CHECK(f.count == 0u && memcmp(slab, snapshot, sizeof(slab)) == 0,
              "N5 xor frame unfold restores slab bit-exact (memcmp==0)");
        ss_xor_frame_destroy(&f);
    }

    /* 6. N4 Full-H32 Dual-Slab (1.00x outer scout / 2.00x inner master) + N3a 0 B trits */
    {
        float x[32], out_scout[32], out_master[32];
        for (int i = 0; i < 32; ++i) {
            x[i] = sinf((float)i * 0.37f) * 1.25f + cosf((float)i * 0.13f) * 0.45f;
        }
        SsCarrier16 outer4[4], inner4[4];
        const uint32_t key = 0x51a70c0du;
        const float exp_step = 0.25f;
        ss_n4_seal_block32(x, outer4, inner4, 3u, SS_N3A_TRIT_VERIFIED, key, 31.0f, 31.0f, exp_step);
        uint32_t trit_o = 99u, trit_m = 99u;
        CHECK(ss_n4_decode_block32(outer4, inner4, 3u, key, 0, exp_step, out_scout, &trit_o)
              && trit_o == SS_N3A_TRIT_VERIFIED, "N4 1.00x outer scout decode + N3a trit==2");
        CHECK(ss_n4_decode_block32(outer4, inner4, 3u, key, 1, exp_step, out_master, &trit_m)
              && trit_m == SS_N3A_TRIT_VERIFIED, "N4 2.00x inner master decode + N3a trit==2");
        double err_scout = 0.0, err_master = 0.0;
        for (int i = 0; i < 32; ++i) {
            double ds = (double)out_scout[i] - (double)x[i];
            double dm = (double)out_master[i] - (double)x[i];
            err_scout += ds * ds;
            err_master += dm * dm;
        }
        CHECK(err_master < err_scout * 0.05 && err_master < 1e-4,
              "N4 2.00x inner master sharply refines 1.00x outer scout");
        /* negative_control: single-bit altered outer or inner carrier rejected */
        outer4[1].w[0] ^= 1u;
        CHECK(!ss_n4_decode_block32(outer4, inner4, 3u, key, 0, exp_step, out_scout, NULL),
              "negative_control: N4 outer bit flip caught");
        outer4[1].w[0] ^= 1u;
        inner4[2].w[3] ^= 1u;
        CHECK(!ss_n4_decode_block32(outer4, inner4, 3u, key, 1, exp_step, out_master, NULL),
              "negative_control: N4 inner bit flip caught");
        inner4[2].w[3] ^= 1u;
    }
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
    roofline_and_merlin_correctness();
    printf("correctness: %d checks, %d failures\n", checks, failures);
    timing(argc > 1 ? (size_t)strtoul(argv[1], NULL, 10) : 64u);
    return failures ? 1 : 0;
}
