// Authored by: @greebledmind
/* negative_control: a cell written after its release is not blank, and the next allocation of
   its class ends the run with status 125. */
#include <stdlib.h>
int main(void) {
  unsigned char *p = malloc(32);
  free(p);
  p[5] = 7;
  (void)malloc(32);
  return 0;
}
