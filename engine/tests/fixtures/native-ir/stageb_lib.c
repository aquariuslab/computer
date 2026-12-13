// Authored by: @greebledmind
/* The second object of the stage B program: data that the first object uses. */
const char lib_name[] = "stageb_lib";
static int scale_table[3] = {3, 5, 7};

int lib_scale(int x) {
  int s = 0;
  for (int i = 0; i < 3; i++) s += scale_table[i] * x;
  scale_table[0]++;
  return s;
}
