#!/bin/sh
# Authored by: @greebledmind
# Rebuild the native IR fixtures with Homebrew LLVM (and rustc for programs.rs):
#   programs.ll         C as LLVM IR (riscv32, -O1): the front end's input
#   programs.rv32.bin   the same C as RV32IM machine code, for computer's reference
#   programs.rv32.json  function offsets in programs.rv32.bin
#   programs_cpp.ll     C++ as LLVM IR (riscv32, -O1)
#   programs_rs.ll      Rust as LLVM IR (-O1, host target: this rustc has no riscv32 core library)
#   tape.ll             tape.c (the softspace.h runtime: tapes, heap, argv, traps) as LLVM IR
#   tape.rv32.bin/.json tape.c's .text-only functions for the reference (same UART code)
#   memory_probe.ll     ../native-law/memory_probe.c (UART and syscon) as LLVM IR
#   stageb.rv32.o, stageb_lib.rv32.o  stage B objects (jump tables on), linked by the tests
#   stageb_egress.rv32.o  stageb.c with the egress header, for runs (its output leaves as Highwayman frames)
# There is no system linker: src/rv32Link.ts (stage-0 loader) links the objects.
set -e
cd "$(dirname "$0")"
LLVM=${LLVM:-/opt/homebrew/opt/llvm/bin}
FLAGS="--target=riscv32-unknown-elf -march=rv32im -mabi=ilp32 -O1 -ffreestanding -fno-builtin -nostdlib \
  -fno-unroll-loops -fno-vectorize -fno-slp-vectorize -fno-jump-tables -mno-relax"
"$LLVM/clang" $FLAGS -S -emit-llvm -fno-discard-value-names programs.c -o programs.ll
# rv32 NAME [EXTRA_FLAGS...]: NAME.c → NAME.rv32.o, then the engine's stage-0 loader
# (src/rv32Link.ts) links it at 0x80000000 → NAME.rv32.bin and NAME.rv32.json (offsets)
LINK="node ../../../src/rv32LinkCli.ts"
rv32() {
  name=$1; shift
  "$LLVM/clang" $FLAGS "$@" -c $name.c -o $name.rv32.o
  $LINK $name.rv32.bin $name.rv32.json $name.rv32.o
}
rv32 programs
"$LLVM/clang++" $FLAGS -fno-exceptions -fno-rtti -S -emit-llvm programs.cpp -o programs_cpp.ll
rustc --crate-type=lib -C opt-level=1 -C panic=abort -C overflow-checks=off -C debuginfo=0 \
  --emit=llvm-ir -o programs_rs.ll programs.rs
RT=../../../runtime/softspace
"$LLVM/clang" $FLAGS -I $RT -S -emit-llvm -fno-discard-value-names tape.c -o tape.ll
rv32 tape -I $RT -DTAPE_TEXT_ONLY
# computer's own device test program, unchanged, for aq softspace run
"$LLVM/clang" $FLAGS -S -emit-llvm -fno-discard-value-names ../native-law/memory_probe.c -o memory_probe.ll
# stage B: two objects, jump tables allowed
BFLAGS=$(echo "$FLAGS" | sed 's/-fno-jump-tables//')
"$LLVM/clang" $BFLAGS -I $RT -c stageb.c -o stageb.rv32.o
# the same object for runs: its output leaves through the Highwayman egress (softspace_egress.h), as a
# program aq compiles does; the plain object stays for the linker's own tests, which link no library
"$LLVM/clang" $BFLAGS -I $RT -include $RT/softspace_egress.h -c stageb.c -o stageb_egress.rv32.o
"$LLVM/clang" $BFLAGS -c stageb_lib.c -o stageb_lib.rv32.o
cat programs.rv32.json tape.rv32.json
