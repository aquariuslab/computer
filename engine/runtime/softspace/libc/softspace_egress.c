// Authored by: @greebledmind
/*
 * softspace_egress.c: the one way an RV32 program writes out (Highwayman minimal egress,
 * aquarius-ramblings docs/PURE_SOFTSPACE_CANON_V2_PLAYBOOK.md section 4).
 *
 * putchar, printf, softspace_out and the rest keep their bytes as a payload in the program's
 * memory (__softspace_emit). The C library (softspace_libc.c, unchanged) writes the UART in its
 * weak putchar and exit; the strong putchar and exit here take their place when this object is
 * linked, and softspace_egress.h does the same for softspace_out and softspace_exit. Nothing reaches the UART during the run. At the end, the run
 * commits: the payload and one 88-byte HWM1 frame that binds it (SipHash-2-4-128 under the
 * run's key) are written out, and nothing else. The end is
 *   - the entry function returning: the loader sets ra to __softspace_commit, which seals with
 *     q = the returned a0 and then goes on to the halt address with a0 unchanged;
 *   - exit() or softspace_exit(): __softspace_syscon seals with q = 2^32 + the syscon value,
 *     then writes syscon.
 * A trap releases nothing.
 *
 * The payload holds __softspace_room bytes (16 KiB under aq); the 32-bit window is a design bound.
 * When it is full, the egress seals what it holds as one frame of a chain (q = 2^33: more frames
 * follow), writes it out and starts the payload again: the next frame has the next epoch and
 * chain_prev = the mac_lo of the frame before it (src/highwayman.ts). So any amount of output
 * leaves within the window, and only as frames. The frame's p counts bytes that could not be
 * kept (only when the loader gave no payload region).
 *
 * The loader writes the key, epoch, chain value and halt address into this object's words
 * before the run, as it writes the image. The SipHash and frame code is HIGHWAYMAN_C from
 * engine/src/highwayman.ts, written out as softspace_highwayman.h when this file is compiled.
 */
#include "softspace.h" /* compiled without SOFTSPACE_HIGHWAYMAN: softspace_out writes the UART */
#include "softspace_highwayman.h"

/* the payload is a region at the top of the program's window, outside the image: the loader
   writes its address and size here (until it does, every byte is only counted) */
unsigned char *__softspace_payload;
unsigned __softspace_room;
unsigned __softspace_len;
unsigned __softspace_beyond;
/* written by the loader */
volatile unsigned __softspace_key[4] = {1, 1, 1, 1};
volatile unsigned __softspace_epoch = 1;
volatile unsigned __softspace_chain[2] = {1, 1};
volatile unsigned __softspace_halt = 1;

/* the library is linked one section per function and keeps only what a program reaches: these
   three share a section, so a program that writes out or exits also carries the commit */
#define EGRESS __attribute__((section(".text.__softspace_egress")))

/* q of a frame that more frames of the same run follow */
#define SOFTSPACE_MORE ((hwm_u64)1 << 33)

static void softspace_seal_and_write(hwm_u64 q) {
  hwm_u32 frame[HWM_MIN_WORDS];
  const hwm_u64 k0 = ((hwm_u64)__softspace_key[1] << 32) | __softspace_key[0];
  const hwm_u64 k1 = ((hwm_u64)__softspace_key[3] << 32) | __softspace_key[2];
  const hwm_u64 chain = ((hwm_u64)__softspace_chain[1] << 32) | __softspace_chain[0];
  hwm_seal(frame, k0, k1, 0, __softspace_epoch, q, __softspace_beyond, 0, 0, __softspace_payload, __softspace_len, chain);
  hwm_write(__softspace_payload, __softspace_len, frame);
  /* the next frame continues the chain */
  __softspace_chain[0] = frame[16];
  __softspace_chain[1] = frame[17];
  __softspace_epoch = __softspace_epoch + 1;
  __softspace_len = 0;
}

EGRESS void __softspace_emit(int byte) {
  if (__softspace_len >= __softspace_room && __softspace_room) softspace_seal_and_write(SOFTSPACE_MORE);
  if (__softspace_len < __softspace_room) __softspace_payload[__softspace_len++] = (unsigned char)byte;
  else __softspace_beyond++;
}

EGRESS void __attribute__((noreturn, used)) __softspace_commit(unsigned a0) {
  softspace_seal_and_write(a0);
  unsigned halt = __softspace_halt;
  __asm__ volatile("mv a0, %0\n\tjr %1" : : "r"(a0), "r"(halt) : "a0", "memory");
  __builtin_unreachable();
}

EGRESS void __attribute__((noreturn)) __softspace_syscon(unsigned value) {
  softspace_seal_and_write(((hwm_u64)1 << 32) | value);
  *SOFTSPACE_SYSCON = value;
  for (;;) {}
}

/* the C library's output and exit, through the egress (strong: they take the place of the weak ones) */
EGRESS int putchar(int c) {
  unsigned n = __softspace_len;
  if (n < __softspace_room) { __softspace_payload[n] = (unsigned char)c; __softspace_len = n + 1; }
  else __softspace_emit(c);
  return (unsigned char)c;
}
EGRESS void __attribute__((noreturn)) exit(int code) {
  __softspace_syscon(code ? ((unsigned)code << 16) | 0x3333u : 0x5555u);
}
