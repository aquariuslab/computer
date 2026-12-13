#!/bin/sh
# Authored by: @greebledmind
# Rebuild memory_probe.bin with Homebrew LLVM (Apple clang has no RISC-V target).
# One object, everything in .text, -mno-relax: the assembler resolves every
# reference, so no linker is needed. The script fails if any relocation remains.
set -e
cd "$(dirname "$0")"
LLVM=${LLVM:-/opt/homebrew/opt/llvm/bin}
"$LLVM/clang" --target=riscv32-unknown-elf -march=rv32im -mabi=ilp32 -Os -mno-relax \
  -ffreestanding -fno-builtin -nostdlib -fno-jump-tables -fno-pic -c memory_probe.c -o memory_probe.o
if "$LLVM/llvm-objdump" -r memory_probe.o | grep -q R_RISCV; then
  "$LLVM/llvm-objdump" -r memory_probe.o
  echo "unresolved relocations" >&2
  exit 1
fi
first=$("$LLVM/llvm-objdump" -t memory_probe.o | awk '$NF=="_start"{print $1}')
[ "$first" = "00000000" ] || { echo "_start is not at offset 0 ($first)" >&2; exit 1; }
"$LLVM/llvm-objcopy" -O binary -j .text memory_probe.o memory_probe.bin
rm memory_probe.o
wc -c memory_probe.bin
