// Authored by: @greebledmind
/* The papers' two-addition loop (Generating Functions §5, the fan graph): f += s; s += f, n times,
   in machine arithmetic mod 2^32. Its state (f, s) evolves by U = [[1,1],[1,2]], det U = 1. */
#include <stdint.h>

uint32_t fan(uint32_t n) {
  uint32_t f = 0, s = 1;
  while (n) {
    f += s;
    s += f;
    n--;
  }
  return f;
}

/* the same loop with every intermediate f stored where the caller can read it: the stores are observable,
   so no certified form may replace the iterations */
volatile uint32_t fan_trace[1];
uint32_t fan_stored(uint32_t n) {
  uint32_t f = 0, s = 1;
  while (n) {
    f += s;
    s += f;
    fan_trace[0] = f;
    n--;
  }
  return f;
}
