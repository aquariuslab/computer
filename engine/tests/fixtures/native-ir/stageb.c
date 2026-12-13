// Authored by: @greebledmind
/* Stage B: RV32IM machine code run by the word law. Linked from two objects
 * (stageb.c, stageb_lib.c) by the engine's stage-0 loader (src/rv32Link.ts), with
 * globals, strings, function pointers in data and a switch jump table. */
#include "softspace.h"

int lib_scale(int x);         /* stageb_lib.c */
extern const char lib_name[]; /* stageb_lib.c */

typedef int (*op_fn)(int, int);
static int op_add(int a, int b) { return a + b; }
static int op_sub(int a, int b) { return a - b; }
static int op_mul(int a, int b) { return a * b; }
static int op_xor(int a, int b) { return a ^ b; }
static op_fn const ops[4] = {op_add, op_sub, op_mul, op_xor};

/* indirect calls through a table in data */
int apply_all(int a, int b) {
  int acc = 0;
  for (int i = 0; i < 4; i++) acc = acc * 31 + ops[i](a, b);
  return acc;
}

/* a switch compiled to a jump table */
int classify(int k) {
  switch (k) {
    case 0: return 11;
    case 1: return 23;
    case 2: return 37;
    case 3: return 41;
    case 4: return 59;
    case 5: return 67;
    case 6: return 73;
    default: return -1;
  }
}
int classify_sum(int n) {
  int s = 0;
  for (int i = -1; i <= n; i++) s += classify(i);
  return s;
}

/* recursion */
int ackermann(int m, int n) {
  if (!m) return n + 1;
  if (!n) return ackermann(m - 1, 1);
  return ackermann(m - 1, ackermann(m, n - 1));
}

/* code written at run time, then called: (a + b) << 1 */
static unsigned codebuf[4];
int run_generated(int a, int b) {
  codebuf[0] = 0x00b50533u; /* add  a0, a0, a1 */
  codebuf[1] = 0x00151513u; /* slli a0, a0, 1  */
  codebuf[2] = 0x00008067u; /* ret             */
  int (*f)(int, int) = (int (*)(int, int))(void *)codebuf;
  return f(a, b);
}

/* strings and data from both objects on the UART */
int greet(void) {
  softspace_puts(lib_name);
  softspace_puts(": stage b\n");
  return lib_scale(7) + lib_scale(1);
}

/* a store into the instruction being executed (the law faults; the reference would write) */
void overwrite_self(void) { __asm__ volatile("auipc t0, 0\n\tsw zero, 4(t0)" ::: "t0", "memory"); }
