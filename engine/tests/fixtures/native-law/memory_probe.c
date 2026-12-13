// Authored by: @greebledmind
/*
 * memory_probe.c: a freestanding RV32IM guest for the native-law refinement test.
 *
 * Exercises stack frames and recursion, byte/halfword/word loads and stores
 * (signed and unsigned), multi-cycle mul/divu/remu, UART output and a final
 * syscon write. Everything lives in .text so the object needs no linker.
 * Build with build.sh; the test reads memory_probe.bin.
 */
#define UART ((volatile unsigned char *)0x10000000u)
#define SYSCON ((volatile unsigned *)0x11100000u)

static void put(char c) { *UART = (unsigned char)c; }

static void hex32(unsigned v) {
    for (int i = 28; i >= 0; i -= 4) {
        unsigned d = (v >> i) & 15u;
        put((char)(d < 10 ? '0' + d : 'a' + d - 10));
    }
    put(' ');
}

static unsigned fib(unsigned n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }

void __attribute__((noreturn)) _start(void) {
    unsigned a[8];
    unsigned seed = 0x1234567u;
    for (int i = 0; i < 8; i++) {
        seed = seed * 1103515245u + 12345u;   /* mul */
        a[i] = seed >> 9;
    }
    for (int i = 1; i < 8; i++) {           /* insertion sort through the stack */
        unsigned x = a[i];
        int j = i - 1;
        while (j >= 0 && a[j] > x) { a[j + 1] = a[j]; j--; }
        a[j + 1] = x;
    }
    unsigned sorted = 1, chk = 2166136261u;
    for (int i = 0; i < 8; i++) {
        if (i) sorted &= a[i - 1] <= a[i];
        chk = (chk ^ a[i]) * 16777619u;
    }
    volatile unsigned char bytes[8];
    for (int i = 0; i < 8; i++) bytes[i] = (unsigned char)(0xf0u + (unsigned)i);   /* sb */
    volatile short *hw = (volatile short *)bytes;
    volatile unsigned *w = (volatile unsigned *)bytes;
    int halves = hw[1] + hw[3];                 /* lh, sign-extended */
    unsigned b3 = bytes[3];                     /* lbu */
    hw[2] = 0x1234;                             /* sh */
    unsigned word1 = w[1];                      /* lw */
    put(sorted ? 'o' : 'x'); put(sorted ? 'k' : 'x'); put(' ');
    hex32(chk);
    hex32(chk / 1000u);                         /* divu */
    hex32(chk % 1000u);                         /* remu */
    hex32((unsigned)halves);
    hex32(b3);
    hex32(word1);
    hex32(fib(7));
    put('\n');
    *SYSCON = 0x5555u;
    for (;;) {}
}
