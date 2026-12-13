// Authored by: @greebledmind
/* Part 2: a program that needs more than its first window (84 KiB): 48 live blocks of 4 KiB
   (192 KiB) from the reserve, filled and summed, then released. Status 0 when the sum is right and the pool partitions with every free cell blank. */
#include <stdlib.h>
#include "softspace.h"
int main(void) {
  extern unsigned __softspace_pool_fragments, __softspace_pool_active;
  unsigned *b[48];
  unsigned sum = 0;
  for (int i = 0; i < 48; i++) {
    b[i] = malloc(4096);
    if (!b[i]) return 1;
    for (int k = 0; k < 1024; k += 64) b[i][k] = (unsigned)(i * 1024 + k);
  }
  for (int i = 0; i < 48; i++) for (int k = 0; k < 1024; k += 64) sum += b[i][k];
  for (int i = 47; i >= 0; i--) free(b[i]);
  if (softspace_pool_check_blank()) return 2;
  if (__softspace_pool_fragments != 1 || __softspace_pool_active) return 4;
  return sum == 18849792u ? 0 : 3;
}
