// Authored by: @greebledmind
/*
 * Every user-level RV32IM operation at edge values, each by its own instruction (inline
 * assembly), with a digest of the results per operation printed as one line. Run directly
 * under the word law and nested inside rv32_nest.c (whose C carries out each operation in
 * other instructions), the two runs must print the same lines.
 */
#include <stdint.h>
#include <stdio.h>

static const uint32_t EDGE[] = {0, 1, 2, 0x7fffffffu, 0x80000000u, 0xffffffffu, 0xfffffffeu, 31, 32, 0x12345678u, 0x80000001u};
#define NE (sizeof EDGE / sizeof EDGE[0])

static uint32_t h;
static void mix(uint32_t v) { h = (h ^ v) * 16777619u; }
static void line(const char *op) { printf("%s %08x\n", op, (unsigned)h); h = 2166136261u; }

#define R(op)                                                                         \
  for (unsigned i = 0; i < NE; i++)                                                  \
    for (unsigned j = 0; j < NE; j++) {                                              \
      uint32_t r, a = EDGE[i], b = EDGE[j];                                          \
      __asm__ volatile(op " %0, %1, %2" : "=r"(r) : "r"(a), "r"(b));                 \
      mix(r);                                                                        \
      uint32_t s = a;                                                                \
      __asm__ volatile(op " %0, %0, %1" : "+r"(s) : "r"(b));                         \
      mix(s);                                                                        \
    }                                                                                \
  line(op)

#define I(op, imm)                                                                    \
  for (unsigned i = 0; i < NE; i++) {                                                \
    uint32_t r, a = EDGE[i];                                                         \
    __asm__ volatile(op " %0, %1, " #imm : "=r"(r) : "r"(a));                        \
    mix(r);                                                                          \
  }

#define B(op)                                                                         \
  for (unsigned i = 0; i < NE; i++)                                                  \
    for (unsigned j = 0; j < NE; j++) {                                              \
      uint32_t r, a = EDGE[i], b = EDGE[j];                                          \
      __asm__ volatile("li %0, 1\n\t" op " %1, %2, 1f\n\tli %0, 2\n1:" : "=&r"(r) : "r"(a), "r"(b)); \
      mix(r);                                                                        \
    }                                                                                \
  line(op)

static uint32_t data[4] = {0x89abcdefu, 0x01234567u, 0xfedcba98u, 0x7f80ff00u};

int main(void) {
  h = 2166136261u;
  R("add"); R("sub"); R("sll"); R("slt"); R("sltu"); R("xor"); R("srl"); R("sra"); R("or"); R("and");
  R("mul"); R("mulh"); R("mulhsu"); R("mulhu"); R("div"); R("divu"); R("rem"); R("remu");
  I("addi", 0) I("addi", 1) I("addi", -1) I("addi", 2047) I("addi", -2048) line("addi");
  I("slti", 0) I("slti", 1) I("slti", -1) I("slti", 2047) I("slti", -2048) line("slti");
  I("sltiu", 0) I("sltiu", 1) I("sltiu", -1) I("sltiu", 100) I("sltiu", -2048) line("sltiu");
  I("xori", 0) I("xori", -1) I("xori", 2047) I("xori", -2048) line("xori");
  I("ori", 0) I("ori", -1) I("ori", 2047) I("ori", -2048) line("ori");
  I("andi", 0) I("andi", -1) I("andi", 2047) I("andi", -2048) line("andi");
  I("slli", 0) I("slli", 1) I("slli", 31) line("slli");
  I("srli", 0) I("srli", 1) I("srli", 31) line("srli");
  I("srai", 0) I("srai", 1) I("srai", 31) line("srai");
  { uint32_t r; __asm__ volatile("lui %0, 0x80000" : "=r"(r)); mix(r); __asm__ volatile("lui %0, 0xfffff" : "=r"(r)); mix(r); line("lui"); }
  { uint32_t r, s; __asm__ volatile("auipc %0, 0\n\tauipc %1, 0x80000" : "=r"(r), "=r"(s)); mix(s - r); line("auipc"); }
  B("beq"); B("bne"); B("blt"); B("bge"); B("bltu"); B("bgeu");
  { uint32_t r; __asm__ volatile("li %0, 1\n\tjal x0, 1f\n\tli %0, 2\n1:" : "=&r"(r)); mix(r); line("jal"); }
  { uint32_t r, t; __asm__ volatile("li %0, 1\n\tauipc %1, 0\n\tjalr x0, 13(%1)\n\tli %0, 2\n\tnop\n" : "=&r"(r), "=&r"(t)); mix(r); line("jalr"); }
  { volatile uint8_t *p = (volatile uint8_t *)data;
    for (int k = 0; k < 16; k++) mix((uint32_t)(int32_t)(int8_t)p[k]);
    line("lb");
    for (int k = 0; k < 16; k++) mix(p[k]);
    line("lbu");
    volatile uint16_t *q = (volatile uint16_t *)data;
    for (int k = 0; k < 8; k++) mix((uint32_t)(int32_t)(int16_t)q[k]);
    line("lh");
    for (int k = 0; k < 8; k++) mix(q[k]);
    line("lhu");
    for (int k = 0; k < 4; k++) mix(((volatile uint32_t *)data)[k]);
    line("lw");
    for (int k = 0; k < 16; k++) p[k] = (uint8_t)(EDGE[k % NE] + k);
    for (int k = 0; k < 4; k++) mix(data[k]);
    line("sb");
    for (int k = 0; k < 8; k++) q[k] = (uint16_t)(EDGE[k % NE] ^ 0xa5a5u);
    for (int k = 0; k < 4; k++) mix(data[k]);
    line("sh");
    for (int k = 0; k < 4; k++) ((volatile uint32_t *)data)[k] = EDGE[(k * 3) % NE];
    for (int k = 0; k < 4; k++) mix(data[k]);
    line("sw");
  }
  __asm__ volatile("fence");
  line("fence");
  return 0;
}
