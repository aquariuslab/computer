// Authored by: @greebledmind
/* negative_control: releasing a cell that is not allocated ends the run with status 124. */
#include <stdlib.h>
int main(void) {
  void *p = malloc(16);
  free(p);
  free(p);
  return 0;
}
