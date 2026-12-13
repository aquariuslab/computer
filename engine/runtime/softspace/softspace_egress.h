// Authored by: @greebledmind
/*
 * softspace_egress.h: softspace.h (unchanged beside it) for programs whose output leaves only as
 * Highwayman frames. aq puts it in front of a program (clang -include), so it defines the
 * SOFTSPACE_H guard and the program's own #include "softspace.h" adds nothing. The interface is
 * the same; softspace_out keeps bytes in the payload and softspace_exit ends through the egress
 * (runtime/softspace/libc/softspace_egress.c).
 *
 * softspace.h: the runtime interface for programs run by `aq softspace run`.
 *
 * It uses the devices of computer's RV32 platform (runtime/src/reference.ts), so one
 * compiled program runs on the RV32 reference, on the gate-level law and under the
 * softspace word law with no change:
 *   UART at 0x10000000   a store writes the output tape; a load reads the input tape,
 *                        and the line status register at +5 has bit 0 set while a byte waits
 *   syscon at 0x11100000 a store ends the run (0x5555: success; (code << 16) | 0x3333: failure)
 * Wrappers:
 *   softspace_out(b)  writes the low byte of b
 *   softspace_in()    the next input byte, or -1 when none is waiting
 *   softspace_exit(c) ends the run through syscon with status c
 *   softspace_alloc   a bump allocator over a static arena (ordinary C: the law needs no
 *                     support for it, and the rewind returns it blank)
 * Without softspace_exit, the result is the entry function's return value (main's is the
 * exit status). A trap (abort, a Rust panic) ends the run with its reason.
 */
#ifndef SOFTSPACE_H
#define SOFTSPACE_H

#define SOFTSPACE_UART ((volatile unsigned char *)0x10000000u)
#define SOFTSPACE_SYSCON ((volatile unsigned *)0x11100000u)

/* output is kept as a payload and leaves only at the end, sealed (softspace_egress.c) */
void __softspace_emit(int byte);
void __attribute__((noreturn)) __softspace_syscon(unsigned value);
extern unsigned char *__softspace_payload;
extern unsigned __softspace_len, __softspace_room;
/* Prop. 8.2 for the allocator (softspace_alloc.c): 0 when allocated and free cells partition the pool */
int softspace_pool_check(void);
int softspace_pool_check_blank(void);
/* inline: one compare and one store per byte; when the payload is full, the egress seals it as a frame of the chain and starts again */
static inline void softspace_out(int byte) {
  unsigned n = __softspace_len;
  if (n < __softspace_room) { __softspace_payload[n] = (unsigned char)byte; __softspace_len = n + 1; }
  else __softspace_emit(byte);
}

static inline int softspace_in(void) {
  if (!(SOFTSPACE_UART[5] & 1)) return -1;
  return SOFTSPACE_UART[0];
}

static inline void __attribute__((noreturn)) softspace_exit(int code) {
  __softspace_syscon(code ? ((unsigned)code << 16) | 0x3333u : 0x5555u);
}

static inline void softspace_puts(const char *s) {
  while (*s) softspace_out(*s++);
}

static inline void softspace_put_u32(unsigned v) {
  char buf[10];
  int n = 0;
  do {
    buf[n++] = (char)('0' + v % 10u);
    v /= 10u;
  } while (v);
  while (n) softspace_out(buf[--n]);
}

static inline void softspace_put_i32(int v) {
  if (v < 0) {
    softspace_out('-');
    softspace_put_u32(0u - (unsigned)v);
  } else {
    softspace_put_u32((unsigned)v);
  }
}

#ifndef SOFTSPACE_HEAP_BYTES
#define SOFTSPACE_HEAP_BYTES 16384
#endif
static unsigned char softspace_heap[SOFTSPACE_HEAP_BYTES] __attribute__((aligned(16)));
static unsigned long softspace_heap_top;

/* n bytes, 8-byte aligned; 0 when the arena is full. There is no free. */
static inline void *softspace_alloc(unsigned long n) {
  unsigned long at = (softspace_heap_top + 7u) & ~7ul;
  if (n > SOFTSPACE_HEAP_BYTES - at) return 0;
  softspace_heap_top = at + n;
  return softspace_heap + at;
}

#endif
