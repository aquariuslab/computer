// Authored by: @greebledmind
/*
 * programs.c: freestanding C for the native IR tests (C -> LLVM IR -> native IR -> C).
 * No libc, no globals: every function can also run on computer's RV32 reference.
 */
typedef unsigned u32;
#define NOINLINE __attribute__((noinline))

NOINLINE u32 gcd(u32 a, u32 b) {
    while (b != 0) { u32 t = a % b; a = b; b = t; }
    return a;
}

u32 fib(u32 n) {
    u32 a = 0, b = 1;
    while (n--) { u32 t = a + b; a = b; b = t; }
    return a;
}

u32 fact(u32 n) { return n <= 1 ? 1 : n * fact(n - 1); }

/* Non-tail recursion: real calls, and pure, so the native IR may uncompute it. */
NOINLINE u32 fibr(u32 n) { return n < 2 ? n : fibr(n - 1) + fibr(n - 2); }

u32 calls(u32 x) { return gcd(fibr(x), 3 * x + 1) + fibr(x / 2); }

u32 collatz(u32 n) {
    u32 steps = 0;
    while (n != 1) { n = (n & 1) ? 3 * n + 1 : n >> 1; steps++; }
    return steps;
}

int mixed(int a, int b) {
    int q = a / b, r = a % b;
    int m = a < b ? a : b;
    u32 x = (u32)a ^ ((u32)b << 3);
    int pc = 0;
    while (x) { pc += (int)(x & 1); x >>= 1; }
    return q * 1000 + r * 100 + m * 10 + pc - (a >> 2);
}

NOINLINE void isort(u32 *v, int n) {
    for (int i = 1; i < n; i++) {
        u32 x = v[i];
        int j = i - 1;
        while (j >= 0 && v[j] > x) { v[j + 1] = v[j]; j--; }
        v[j + 1] = x;
    }
}

NOINLINE u32 checksum(const unsigned char *p, int n) {
    u32 h = 2166136261u;
    for (int i = 0; i < n; i++) h = (h ^ p[i]) * 16777619u;
    return h;
}

u32 local_array(u32 seed) {
    u32 a[8];
    for (int i = 0; i < 8; i++) { seed = seed * 1103515245u + 12345u; a[i] = seed >> 9; }
    isort(a, 8);
    return checksum((const unsigned char *)a, 32);
}
