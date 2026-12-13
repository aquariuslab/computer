// Authored by: @greebledmind
/* Part 2: 1,000 allocate-and-release pairs of 64 bytes. Every pair gets the same block back
   (eq. 17), the pool partitions after every step, and at the end the free list is one interval
   with no block leaked (canon invariant 5). The status is 0 only if all of it held. */
#include <stdlib.h>
#include "softspace.h"
int main(void) {
  extern unsigned __softspace_pool_fragments, __softspace_pool_active;
  unsigned char *first = 0;
  for (int i = 0; i < 1000; i++) {
    unsigned char *p = malloc(64);
    if (!p) return 1;
    if (!first) first = p;
    if (p != first) return 2;                 /* the head of the free list again */
    for (int k = 0; k < 64; k++) p[k] = (unsigned char)(i + k + 1);
    if (softspace_pool_check()) return 3;
    free(p);
    if (softspace_pool_check()) return 4;
  }
  if (softspace_pool_check_blank()) return 5;
  return __softspace_pool_fragments == 1 && __softspace_pool_active == 0 ? 0 : 6; /* one interval, no leak */
}
