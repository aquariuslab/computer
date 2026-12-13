// Authored by: @greebledmind
/* Programs for `aq softspace run`: the UART tapes, the heap, argv, syscon and traps.
 * report() and echo_upper() avoid globals and string literals, so the same C also runs on
 * computer's RV32 reference (build.sh extracts .text only and defines TAPE_TEXT_ONLY). */
#include "softspace.h"

void abort(void);

/* numbers and characters on the output tape */
int report(int k) {
  unsigned sq[8];
  unsigned s = 0;
  for (int i = 0; i < 8; i++) sq[i] = (unsigned)(i * k) * (unsigned)(i * k);
  for (int i = 0; i < 8; i++) {
    softspace_put_u32(sq[i]);
    softspace_out(i == 7 ? '\n' : ' ');
    s += sq[i];
  }
  softspace_put_i32(-k * 1000 - 7);
  softspace_out('\n');
  return (int)s;
}

/* the input tape, upper-cased onto the output tape; returns the byte count */
int echo_upper(void) {
  int c, n = 0;
  while ((c = softspace_in()) >= 0) {
    if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
    softspace_out(c);
    n++;
  }
  return n;
}

#ifndef TAPE_TEXT_ONLY
/* ends through syscon: 0x5555 for 0, (code << 16) | 0x3333 otherwise */
int finish(int code) {
  softspace_puts("bye\n");
  softspace_exit(code);
}

int trap_above(int x, int limit) {
  if (x > limit) abort();
  return x;
}

int main(int argc, char **argv) {
  softspace_puts("args:");
  for (int i = 1; i < argc; i++) {
    softspace_out(' ');
    softspace_puts(argv[i]);
  }
  softspace_out('\n');
  unsigned *sq = softspace_alloc(16 * sizeof(unsigned));
  if (!sq) abort();
  unsigned s = 0;
  for (unsigned i = 0; i < 16; i++) sq[i] = i * i;
  for (unsigned i = 0; i < 16; i++) s += sq[i];
  softspace_puts("sum of squares 0..15 = ");
  softspace_put_u32(s);
  softspace_out('\n');
  return argc;
}
#endif
