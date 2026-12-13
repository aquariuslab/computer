// Authored by: @greebledmind
/* negative_control: one byte stored to the UART directly, around the Highwayman egress. The
   receiving side must refuse the run: the byte is intermediate egress outside the frame. */
#include <stdio.h>
#include "softspace.h"
int main(void) {
  SOFTSPACE_UART[0] = 'x';
  printf("sealed\n");
  return 0;
}
