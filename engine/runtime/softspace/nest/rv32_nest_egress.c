// Authored by: @greebledmind
/*
 * rv32_nest_egress: rv32_nest.c (unchanged beside it) with its output through the Highwayman
 * egress, for nested runs under `aq softspace run --isa rv32 --nested`.
 *
 * rv32_nest: an RV32IM machine written in C, for running a program inside softspace.
 *
 * `aq softspace run --isa rv32 --nested` compiles this file, runs it under the RV32 word law,
 * and gives it the program on its input tape. It then runs the program one instruction at a
 * time with the same rules as the word law (engine/src/rv32WordLaw.ts):
 *   - user-level RV32IM; any other word is an illegal instruction;
 *   - the program's memory is the window [0x80000000, 0x80000000 + NEST_BYTES);
 *   - the UART (0x10000000, line status at 0x10000005) and syscon (0x11100000) are this
 *     machine's own devices: a program's UART bytes go to the UART, its reads take bytes from
 *     the input tape after the header, and its syscon value is written to syscon;
 *   - a fault changes nothing and ends the run with syscon 0xfa17_00NN (NN: the fault code).
 *
 * The program's UART bytes are this machine's output: they go through the Highwayman egress
 * (runtime/softspace/libc/softspace_egress.c), so the nested run writes out one frame that binds
 * them. A program built with the egress writes its own payload and frame, which the nest's frame
 * then binds in turn. The program's syscon ends the nest through the egress too; a fault releases nothing.
 *
 * Input tape: "NEST", the step limit, the halt address, the mark (the program's egress commit, or
 * 0xffffffff: the steps before it are the program's own, nest_mark_steps), then segments (address, length,
 * bytes) ended by a zero length, then pc and x1..x31; all words little-endian. The program's
 * own input follows.
 * The result: main returns the program's a0 when it reaches the halt address.
 */
#include <stdint.h>

#define UART ((volatile uint8_t *)0x10000000u)
#define SYSCON ((volatile uint32_t *)0x11100000u)
#define BASE 0x80000000u
void __softspace_emit(int byte);
void __attribute__((noreturn)) __softspace_syscon(unsigned value);
#ifndef NEST_BYTES
/* the direct run's window (image, stack, payload: 0x15000) and an allocator reserve of 0x8000 above it,
   so that the program's allocator takes the same path as in a direct run (src/softspaceRunEgress.ts, NEST_HEAP_BYTES) */
#define NEST_BYTES 0x1D000u
#endif

static uint8_t mem[NEST_BYTES] __attribute__((aligned(4)));
static uint32_t x[32];
/** instructions the program executed; read once, at the boundary, by the driver */
volatile uint32_t nest_steps;
/** instructions the program executed before its egress commit (the mark); 0xffffffff when it was not reached */
volatile uint32_t nest_mark_steps = 0xffffffffu;

enum {
  F_ILLEGAL = 1, F_FETCH = 2, F_LOAD = 3, F_STORE = 4, F_DEVICE = 5, F_SELF = 6,
  F_JUMP = 7, F_LIMIT = 8, F_SYSCON_LOAD = 9, F_LSR_STORE = 10, F_HEADER = 11,
};

static void fault(uint32_t code) {
  *SYSCON = 0xfa170000u | code;
  for (;;) {}
}

static uint32_t in8(void) { return UART[0]; }
static uint32_t in32(void) {
  uint32_t v = in8();
  v |= in8() << 8;
  v |= in8() << 16;
  return v | (in8() << 24);
}

static int in_mem(uint32_t a, uint32_t n) { return a >= BASE && a - BASE <= NEST_BYTES - n; }
static int overlaps_device(uint32_t a, uint32_t n) {
  return (a < 0x10000008u && a + n > 0x10000000u) || (a < 0x11100004u && a + n > 0x11100000u);
}
static uint32_t ld(uint32_t a, uint32_t n) {
  if (n == 4 && !(a & 3)) return *(const uint32_t *)&mem[a - BASE];
  uint32_t v = 0;
  for (uint32_t i = 0; i < n; i++) v |= (uint32_t)mem[a - BASE + i] << (8 * i);
  return v;
}
static void st(uint32_t a, uint32_t n, uint32_t v) {
  if (n == 4 && !(a & 3)) { *(uint32_t *)&mem[a - BASE] = v; return; }
  for (uint32_t i = 0; i < n; i++) mem[a - BASE + i] = (uint8_t)(v >> (8 * i));
}
static uint32_t sext(uint32_t v, uint32_t bits) { return (uint32_t)((int32_t)(v << (32 - bits)) >> (32 - bits)); }

static uint32_t mulhu32(uint32_t a, uint32_t b) { return (uint32_t)(((uint64_t)a * b) >> 32); }
static uint32_t mulh32(uint32_t a, uint32_t b) { return (uint32_t)((uint64_t)((int64_t)(int32_t)a * (int64_t)(int32_t)b) >> 32); }
static uint32_t mulhsu32(uint32_t a, uint32_t b) { return (uint32_t)((uint64_t)((int64_t)(int32_t)a * (int64_t)(uint64_t)b) >> 32); }

int main(void) {
  if (in8() != 'N' || in8() != 'E' || in8() != 'S' || in8() != 'T') fault(F_HEADER);
  const uint32_t limit = in32();
  const uint32_t halt = in32();
  const uint32_t mark = in32();
  for (;;) {
    uint32_t a = in32(), n = in32();
    if (!n) break;
    if (!in_mem(a, n)) fault(F_HEADER);
    for (uint32_t i = 0; i < n; i++) mem[a - BASE + i] = (uint8_t)in8();
  }
  uint32_t pc = in32();
  for (int r = 1; r < 32; r++) x[r] = in32();

  while (pc != halt) {
    if (pc == mark && nest_mark_steps == 0xffffffffu) nest_mark_steps = nest_steps;
    if (nest_steps >= limit) fault(F_LIMIT);
    if ((pc & 3) || !in_mem(pc, 4)) fault(F_FETCH); /* the window holds no device */
    const uint32_t w = *(const uint32_t *)&mem[pc - BASE];
    const uint32_t opc = w & 0x7f, rd = (w >> 7) & 31, f3 = (w >> 12) & 7, rs1 = (w >> 15) & 31, rs2 = (w >> 20) & 31, f7 = w >> 25;
    const uint32_t a = x[rs1], b = x[rs2];
    const uint32_t iImm = sext(w >> 20, 12);
    uint32_t next = pc + 4, v = 0;
    int write = 1;
    switch (opc) {
      case 0x37: v = w & 0xfffff000u; break;
      case 0x17: v = pc + (w & 0xfffff000u); break;
      case 0x6f: {
        uint32_t imm = sext(((w >> 31) << 20) | (((w >> 12) & 255) << 12) | (((w >> 20) & 1) << 11) | (((w >> 21) & 1023) << 1), 21);
        uint32_t t = pc + imm;
        if (t & 3) fault(F_JUMP);
        v = next; next = t; break;
      }
      case 0x67: {
        if (f3) fault(F_ILLEGAL);
        uint32_t t = (a + iImm) & ~1u;
        if (t & 3) fault(F_JUMP);
        v = next; next = t; break;
      }
      case 0x63: {
        uint32_t imm = sext(((w >> 31) << 12) | (((w >> 7) & 1) << 11) | (((w >> 25) & 63) << 5) | (((w >> 8) & 15) << 1), 13);
        int take;
        switch (f3) {
          case 0: take = a == b; break;
          case 1: take = a != b; break;
          case 4: take = (int32_t)a < (int32_t)b; break;
          case 5: take = (int32_t)a >= (int32_t)b; break;
          case 6: take = a < b; break;
          case 7: take = a >= b; break;
          default: fault(F_ILLEGAL); take = 0;
        }
        if (take) {
          uint32_t t = pc + imm;
          if (t & 3) fault(F_JUMP);
          next = t;
        }
        write = 0; break;
      }
      case 0x03: {
        static const uint8_t N[8] = {1, 2, 4, 0, 1, 2, 0, 0};
        const uint32_t n = N[f3];
        if (!n) fault(F_ILLEGAL);
        const uint32_t ad = a + iImm;
        uint32_t raw;
        if (ad == 0x11100000u) fault(F_SYSCON_LOAD);
        if (ad == 0x10000000u) raw = UART[0];
        else if (ad == 0x10000005u) raw = UART[5];
        else {
          if (overlaps_device(ad, n)) fault(F_DEVICE);
          if (!in_mem(ad, n)) fault(F_LOAD);
          raw = ld(ad, n);
        }
        v = f3 < 4 ? sext(raw, 8 * n) : raw;
        break;
      }
      case 0x23: {
        static const uint8_t N[8] = {1, 2, 4, 0, 0, 0, 0, 0};
        const uint32_t n = N[f3];
        if (!n) fault(F_ILLEGAL);
        const uint32_t ad = a + sext(((w >> 25) << 5) | ((w >> 7) & 31), 12);
        const uint32_t sv = n == 4 ? b : b & ((1u << (8 * n)) - 1);
        if (ad == 0x10000005u) fault(F_LSR_STORE);
        if (ad == 0x10000000u) __softspace_emit((uint8_t)sv);
        else if (ad == 0x11100000u) { nest_steps++; __softspace_syscon(sv); }
        else {
          if (overlaps_device(ad, n)) fault(F_DEVICE);
          if (ad < pc + 4 && ad + n > pc) fault(F_SELF);
          if (!in_mem(ad, n)) fault(F_STORE);
          st(ad, n, sv);
        }
        write = 0; break;
      }
      case 0x13: {
        const uint32_t sh = rs2;
        switch (f3) {
          case 0: v = a + iImm; break;
          case 1: if (f7) fault(F_ILLEGAL); v = a << sh; break;
          case 2: v = (int32_t)a < (int32_t)iImm; break;
          case 3: v = a < iImm; break;
          case 4: v = a ^ iImm; break;
          case 5:
            if (f7 == 0) v = a >> sh;
            else if (f7 == 32) v = (uint32_t)((int32_t)a >> sh);
            else fault(F_ILLEGAL);
            break;
          case 6: v = a | iImm; break;
          default: v = a & iImm; break;
        }
        break;
      }
      case 0x33: {
        const uint32_t s = b & 31;
        if (f7 == 0) {
          switch (f3) {
            case 0: v = a + b; break;
            case 1: v = a << s; break;
            case 2: v = (int32_t)a < (int32_t)b; break;
            case 3: v = a < b; break;
            case 4: v = a ^ b; break;
            case 5: v = a >> s; break;
            case 6: v = a | b; break;
            default: v = a & b; break;
          }
        } else if (f7 == 32 && (f3 == 0 || f3 == 5)) {
          v = f3 == 0 ? a - b : (uint32_t)((int32_t)a >> s);
        } else if (f7 == 1) {
          switch (f3) {
            case 0: v = a * b; break;
            case 1: v = mulh32(a, b); break;
            case 2: v = mulhsu32(a, b); break;
            case 3: v = mulhu32(a, b); break;
            case 4: v = b == 0 ? 0xffffffffu : (a == 0x80000000u && b == 0xffffffffu) ? a : (uint32_t)((int32_t)a / (int32_t)b); break;
            case 5: v = b == 0 ? 0xffffffffu : a / b; break;
            case 6: v = b == 0 ? a : (a == 0x80000000u && b == 0xffffffffu) ? 0 : (uint32_t)((int32_t)a % (int32_t)b); break;
            default: v = b == 0 ? a : a % b; break;
          }
        } else fault(F_ILLEGAL);
        break;
      }
      case 0x0f:
        if (f3) fault(F_ILLEGAL);
        write = 0; break;
      default:
        fault(F_ILLEGAL);
    }
    if (write && rd) x[rd] = v;
    pc = next;
    nest_steps++;
  }
  return (int)x[10];
}
