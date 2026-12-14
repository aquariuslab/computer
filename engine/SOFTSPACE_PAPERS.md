<!-- Authored by: @greebledmind -->
# softspace papers in the engine

This file maps the five softspace algebraic papers to the code in `computer`. Each construction runs exactly: bigint rationals over ℚ and 𝕂 = ℚ(√2, √3, √5), with nothing rounded. Each one is checked by `cd engine && npm test`, in `tests/softspace-papers-algebra.test.ts`, `tests/native-rv32-law.test.ts`, `tests/native-ir.test.ts`, `tests/native-word-law.test.ts`, `tests/lift-machine.test.ts`, `tests/softspace-run.test.ts` and `tests/rv32-word-law.test.ts`, `tests/compile-program-stage.test.ts`, `tests/softspace-c-export.test.ts` and `tests/softspace-link.test.ts`.

The papers:
- *Computational Closure, Recursion, and Softspace* (**Closure**)
- *Generating Functions and Softspace* (**GenFun**)
- *Native Softspace Execution through Wolfram Rule Derivation* (**Wolfram**)
- *Principia Computandi Monadica* (**Principia**)
- *Ars Hermetica Computandi* (**Ars**)

The Principia §13 ladder (𝕂 packing, Da'at frames, reconciliation and refinement, tree gluing, INV-020, and a stored-program machine) was already in `dwelling/native/monad_cup.c`. The modules below add what it does not cover.

## field and rules: `src/kField.ts`, `src/wolframRules.ts`

| Paper result | Code | Test |
|---|---|---|
| Closure Thm 3.1: T M_a T⁻¹ = diag(σ_v(a)) | `spectralConjugate`, `isSpectralDiagonal` | random a ∈ 𝕂 |
| Closure Thm 4.1: multipliers and automorphisms generate M₈(ℚ) | `matrixUnit`, `realizeMatrix` | all 64 units, random matrix |
| Closure eq. 12: shears S_ij(a) | `shear` | forward and inverse |
| GenFun Thm 3.1: stream packing 𝓔 and its inverse 𝓓 by the trace | `packStream`, `unpackStream` | bits and rationals, explicit length |
| Wolfram eq. 10 / Closure eq. 16: rule object and universal evaluator | `ruleObject`, `evaluateRule` | all 2,048 cases |
| Closure Thm 5.1, eq. 18: packed reversible rule op, Toffoli | `packedRule`, `packedToffoli` | involution, only coordinate ℓ changes |
| Rules 150 and 232: full adder, eqs. 19–20 | `fullAdderPolynomials` | s + 2c′ = a + b + c |
| GenFun eq. 16: carry maps compose associatively (parallel prefix) | `composeCarry`, `prefixCarries` | against ripple addition |
| GenFun eq. 17: Rule 90 spacetime series, Frobenius jump | `rule90Jump` | against the cellular rule for t ≤ 100; t = 1024 in one product |

## operators and generating functions: `src/operatorAlgebra.ts`

| Paper result | Code | Test |
|---|---|---|
| Closure Thm 7.1: U^n = r_n(U), r_n = t^n mod μ_U | `minimalPolynomial`, `powerRemainder`, `quotientPower` | Jordan block, 3-cycle; certified by μ(U) = 0 |
| GenFun Thm 7.1: UE = EG ⇔ resolvent (and exponential) intertwining | `checkIntertwining` | perturbed E caught at z¹ |
| Closure §9.2, eq. 37: Schur boundary elimination | `cavityBoundary` vs `cavityDirect` | exact over ℚ; negative_control drops y₀ |
| Closure §9.3: minimal realization = Hankel rank | `minimalRealizationFromSequence`, `certifyEquivalent` | redundant 4-dim realization reduces to 2 |
| Closure §10.1, eqs. 42–43: 4:3:2 multirate sections | `checkMultirate` | altered rate caught |
| Closure §8.3: subfield selection by square class of Δ | `selectSubfield` | ℚ(√5) for the fan matrix; √7 and Δ < 0 flagged |
| Closure §8 / GenFun §5: fan graph in five forms | `fanLiteral`, `fanMachine`, `fanQuotient`, `fanGolden`, `fanUint64` | agree for n ≤ 25; Kirchhoff count; UE = EG with φ² |
| GenFun eq. 37: bivariate topology generator | `fanHubDegreeCount` | against edge-subset enumeration, n ≤ 7 |
| GenFun eqs. 38–42: Bell numbers, harmonic convolution | `bellFromEgf`, `harmonicConvolutionClosed` | Stirling recurrence; 115,975 |

## certified optimization: `src/certifiedRegion.ts`

The paper's `compile_region`, implemented for declared linear regions (Closure §11.2, GenFun §10.3).

The proposer offers four candidates: the baseline, quotient powering, the spectral form over 𝕂, and the minimal realization. A separate kernel installs a candidate only if its certificate holds for every n:
- **quotient powering:** μ(U) = 0;
- **spectral form:** UE = EG with det E ≠ 0;
- **minimal realization:** agreement on the first d₁ + d₂ terms.

The library grows as L ↦ L ∪ Certified(R). Forged certificates are rejected. The choice among installed candidates uses an operation-count estimate (eq. 46), not a measured runtime.

## relational gluing: `src/relationalGluing.ts`

Principia §5:
- **tree messages (eq. 11, Theorem 5.1):** exact on 150 random trees;
- **arc consistency:** never removes a supported value, but on cycles it is strictly looser than the true projection in some cases;
- **junction trees with min-degree elimination (eq. 12):** exact on 150 random cyclic graphs;
- **odd cycle:** the junction tree refutes it, while arc consistency accepts everything.

## the native transition law: `src/nativeLaw.ts`, `runtime/src/nativeRv32Law.ts`

Wolfram §§5–6 and Closure §6 (eq. 21, the decoder-based aquarius correspondence).

`NativeLaw` is one fixed schedule of reversible rule lifts on 𝕂 coordinate ports. Each lift applies eq. 12, t ← t + R − 2tR, with R the eq. 10 evaluator; its coefficients come from the Galois projection of ρ = E₈(r). The schedule has no data-dependent branch and does not depend on the program. Every lift is an involution.

`NativeRv32Core` compiles the canonical `aquarius.rv32ima-ir.v1` core into that law: the 28,699 NAND gates and 1,621 latches, plus an instruction register, fetch and data ports, byte-lane loads and stores, a UART LSR read, and recorded UART and syscon writes. With a 2 KiB native RAM window, one core cycle is 153,352 lifts.

Each cycle runs in four phases:
1. compute;
2. copy into that cycle's history slot;
3. uncompute;
4. commit: swap the latches and instruction register with the slot, and apply RAM ⊕= Δ.

The slot keeps what is needed to run backwards: the previous state, and the store difference with its address.

`runNativeRefinement` runs `Rv32IrReferenceAdapter` beside the native law. After every cycle it compares all 1,621 latches, the instruction register, the RAM window and the bus events, and it checks that scratch bits are blank. At the end it runs the law backwards to the exact initial state.

| Program | Cycles | Result |
|---|---|---|
| `combine(7, 12)` (the Wolfram paper's Table 4 words) | 4 | all boundaries equal; reverse restores |
| `tests/fixtures/native-law/memory_probe.c` (stack, recursion, lb/lbu/lh/sh/sb/lw/sw, mul/divu/remu, UART, syscon) | 1,646 | all boundaries equal; UART output equals the C semantics; syscon 0x5555; reverse restores |

**negative_control cases:** these are caught at the exact latch or RAM word involved:
- a dropped next-state copy;
- a broken store commit.

**Flagged as out of scope:** these set a fault bit instead of being aliased:
- a fetch or data access outside the native RAM window;
- a data access that crosses a word boundary.

## the native IR: `src/nativeIr.ts`, `src/llvmFrontend.ts`, `src/nativeIrToC.ts`

The gate-level law above runs a whole processor every cycle. Every RAM word is visited on every access, and every gate runs twice for the uncompute. The native IR removes the processor. It compiles a program to word-level reversible operations, so one source operation is one step.

- **Instructions:** each is a bijection on (registers, memory, history, stack pointer).
  - Arithmetic, casts, selects, address arithmetic and loads XOR their result into a fresh register, so each one is its own inverse.
  - `store`, `memset` and `memcpy` exchange the old bytes into the history and then write. Memory is addressed directly; this is the effective addressing that Closure Thm 6.1 assumes as a substrate primitive.
  - A register redefined inside a loop is saved first.
  - A block with several predecessors records which edge it came from.
  - The interpreter is fixed; the program is data.
- **Front end:** LLVM IR text from `clang -S -emit-llvm` (C, C++) or `rustc --emit=llvm-ir`.
  - Any pointer width.
  - Integers, phi, branches, switch, calls, recursion, allocas, getelementptr, globals with constant initializers, the min/max intrinsics, and memset/memcpy/memmove.
  - A call to a declared-only function directly before `unreachable` becomes a trap. This covers Rust panics and C `abort`.
  - Anything else is rejected, with the line that holds it.
- **Back end:** `printC` writes the IR out as freestanding C99. It needs only `<stdint.h>`. Where C leaves the result undefined (division by zero, INT_MIN / −1, shift amounts), it uses the RISC-V results.
- **Arithmetic:** follows RISC-V where C leaves it undefined, so results match computer's core.

Checks (`tests/native-ir.test.ts`, fixtures in `tests/fixtures/native-ir/`):
- **The RV32 reference as oracle:** the same C, compiled to RV32IM machine code, runs on `Rv32IrReferenceAdapter`. Return values and memory equal the native IR on 11 cases: gcd, fib, fact, collatz, recursion through calls, a local array sorted by a callee, byte checksums, and signed division edge cases.
- **C++ and Rust:** a template ring buffer, a sieve that uses memset on a local array, an isqrt with a panic path, and an in-place reverse through a 64-bit pointer. Each equals its source semantics.
- **Reversal:** every run reverses to the exact start (memory, stack pointer, empty history).
  - Altered memory between run and reversal is reported.
  - Unsupported input is rejected, with the line that holds it.
  - Traps stop the run, with their reason.
- **Round trip:** printed C goes through clang again (C → IR → C → IR) and gives the same results on random inputs. Printed C from both the C and the Rust sources, compiled natively on the host, gives the native IR's results.

Cost on the same C. "Steps" counts native IR operations. The gate-law column is the cycle count × 153,352 lifts per cycle.

| Program | RV32 instructions | Gate-law lifts | Native IR steps (forward) | Peak history (words) |
|---|---|---|---|---|
| `collatz(97)` | 681 | ≈ 104M | 1,302 | 1,299 |
| `local_array(7)` | 418 | ≈ 267M | 638 | 619 |
| `calls(14)` | 13,915 | ≈ 2,159M | 10,115 | 8,214 |

The history is the memory cost of computing without erasure.
- **Bennett mode for pure calls** (`uncomputePureCalls`) cuts the peak history of `calls(14)` from 8,214 to 84 words.
- **The cost of that mode:** it uncomputes at every level of recursion, so the time grows exponentially with the depth: 5.3M steps instead of 20k.
- **The usual fix is pebbling** (Bennett 1989; Knill 1995): checkpoint only some levels. It is not implemented.

## the native word law: `src/nativeWordLaw.ts`

This is the softspace law running the native IR directly. It is one fixed, reversible step function. Each step reads one instruction of the program, which is stored as data (`compileWordProgram`), and carries it out with three primitives:

- **lift** (Wolfram eq. 12, t ← t ⊕ R(a, b, c)), applied to every lane of a word at once. `laneRule` equals the eq. 10 evaluator on every lane, for all 256 rules.
- **route**: fixed wire maps (lane shifts, fan-out of one lane). Routing holds no state.
- **exchange** with memory, the history or the register file at an address: the addressing primitive that Closure Thm 6.1 assumes.

All arithmetic is built from lifts:
- **Addition** is a Kogge–Stone carry prefix (rules 192, 60 and 120), closed by the parity rule 150.
- **Multiplication** is shift-and-add.
- **Division** is restoring division. Its division by zero gives the RISC-V results without a special case.
- **Signed division** is built on top and takes RISC-V's results for its edge cases.

**How each step stays reversible:**
- An instruction computes its result into blank ancilla words, XORs it into the destination, and runs the same lifts backwards. Every ancilla is checked blank again.
- An instruction with more than one possible predecessor records where it was entered from.
- A call gives the callee a blank frame above the caller's. A return exchanges the finished frame into the history.
- `unstep` is the exact inverse of `step`, and checks every value it consumes.

Checks (`tests/native-word-law.test.ts`):
- **Lane rules:** equal Wolfram eq. 10 for all 256 rules.
- **Circuits against the interpreter:** every lift circuit equals the native IR's `evalBin` for all 27 operations at widths 1, 8, 16, 32 and 64. This covers edge operands and random operands, with the right operand both variable and known. The adder is also checked exhaustively on 4 lanes.
- **Programs:** 16 C, C++ and Rust runs give the interpreter's results and memory (the interpreter is checked against computer's RV32 core in `tests/native-ir.test.ts`). Each then rewinds to the exact initial state.
- **Program as data:** changing one instruction in the program changes the run, and the altered program still rewinds.
- **negative_control cases:** altered memory, an altered live register and a disturbed ancilla are all reported.

Cost on the same C as above. Word lifts act on up to 64 lanes; gate-law lifts act on one cell.

| Program | Gate-law lifts | Word-law steps | Word-law lifts | Lifts per step | History (words) |
|---|---|---|---|---|---|
| `collatz(97)` | ≈ 104M | 2,248 | 16,069 | 7.1 | 1,317 |
| `local_array(7)` | ≈ 267M | 1,075 | 14,099 | 13.1 | 672 |
| `calls(14)` | ≈ 2,159M | 13,903 | 125,338 | 9.0 | 16,440 |

On the host, `calls(14)` runs in 12 ms forward and 9 ms back. The same program takes 2.8 s on the RV32 reference.

## the universal lift machine: `src/liftMachine.ts`

This builds the word law's two declared primitives from lifts and routing.

**Addressing.** Every store (register file, byte memory, history, program) is one wide word of N·w lanes.
- **Read:** a decoder gives a one-hot select: one XNOR lift (rule 195) per address bit against a constant lane pattern, then an AND tree. The select is fanned to w lanes per word, ANDed with the store, and XOR-folded down to one word.
- **Write:** XORs fan(select) ∧ tile(value) into the store.
- **Multi-byte memory access:** shifted selects, a fold to one 8-byte block, and a 3-stage rotation.

**Dispatch.** Every step applies one fixed lift schedule. The program word supplies the data a host would otherwise choose by:
- a rule number, applied by a programmable lift: ⊕ₖ fan(rₖ) ∧ minterm_k(a, b, c), where each minterm is the Wolfram rule 2ᵏ;
- operand addresses, absolute or relative to the frame pointer;
- the wiring for each operand, as a `Spec` applied by a programmable router (barrel shifts, thermometer masks, sign fill);
- the result width;
- a gated memory exchange, reg[x] ↔ M[reg[y] + off];
- a gated history exchange, reg[x] ↔ H[hp] with hp += 1;
- a frame-pointer delta.

Control uses a branch register, as in reversible processors: pc += (BR = 0 ? 1 : BR).
- A jump sets BR.
- A landing either clears BR with its static offset or exchanges it into the history.
- Calls pass a link; a return computes its offset back to that link.

**Reversibility.** A step is a sequence of XOR phases.
- Each phase computes into blank ancillas and XORs into one part of the state that it does not read. Then it re-reads the state (`Circuit.rebind`) and uncomputes, checking every ancilla is blank.
- Exchanges are three XOR phases. In-place additions (pc, fp, hp) use a scratch word.
- `unstep` is the exact inverse of `step`.

`compileLiftProgram` lays out the native IR as microcode. Each circuit lift becomes one program word; a route of a route is first copied into a scratch register.

Checks (`tests/lift-machine.test.ts`):
- **Addressing:** decoder, read and write equal direct indexing for every address.
- **Dispatch:** the programmable lift equals each of the 256 rules, and the programmable router equals `applySpec` on random specs.
- **Self-check:** a phase that writes what it read is caught by the uncompute check.
- **Programs:** seven C and Rust programs (loops, recursion, calls, stores, byte loads, multiply, remainder, 64-bit pointers) give the native IR's results and memory, then rewind exactly.
- **Fixed schedule:** the lift count is the same for every step, forward and backward.
- **Program as data:** changing one program word changes the run, and the altered run still rewinds.
- **negative_control:** memory altered mid-run does not rewind to the start.

**Cost.** Lane work is lifts weighted by the lanes each touches. For the gate-level law, a lift is one cell, so its lane work equals its lift count.

| Program | Gate-level law (RV32 core) | Word law (declared primitives) | Lift machine |
|---|---|---|---|
| `fib(5)` | 30 cycles, ≈ 4.6M | 51 steps, 411 word lifts | 517 steps × 2,270 lifts; lane work 1.85G |
| `gcd(12, 8)` | 77 cycles, ≈ 11.8M | 20 steps, 2,502 word lifts | 2,697 steps × 2,374 lifts; lane work 20.8G |
| `isort(3 words)` | 48 cycles, ≈ 7.4M | 83 steps, 669 word lifts | 800 steps × 2,282 lifts; lane work 3.2G |

Built from lifts with a fixed schedule, addressing and dispatch cost 400–1,800× more work than the gate-level processor. There are two causes:
- **Every step reads every store whole.** The program, register file, memory and history are all read in full, so the work per step is Θ(total state).
- **Each step does very little.** A microcode step does one lift of program work.

The lower bound is general. A fixed schedule must touch every word that could be addressed, so Θ(N) work per access is unavoidable; only the depth can be O(log N).

The cheap word law depends on addressing (and dispatch, which is addressing into the program) being supplied by the substrate: routing that depends on data, touching O(1) words per access. The lift machine shows that these primitives are definable from the papers' lifts. It also shows what their absence costs.

## stage A: `aq softspace run` (`src/softspaceRun.ts`)

`aq softspace run <file.c|.cpp|.rs|.ll> [--entry f] [--input text] -- args` compiles the program to the native format, runs it under the word law, then rewinds it and checks the start state is restored exactly. `aq softspace emit-c` writes the program back out as C; `aq softspace census` lists what programs need that the native format does not support yet. (This is not `aq compile`, the transcompiler.)

- **Devices are the RV32 platform's.** A store to the UART (`0x10000000`) writes the output tape; a load reads the input tape, with the line status register at +5; a store to syscon (`0x11100000`) ends the run. So one compiled program runs on the RV32 reference, on the gate-level law and under the word law with no change: `tests/fixtures/native-law/memory_probe.c` runs unchanged and gives the gate-level law's UART bytes and syscon value. Device accesses are reversible: the output tape pops on the rewind, and a UART read records in one history bit whether a byte was consumed. Only whole registers are devices: a store of any width to the UART data register writes its low byte (as the reference does); an access that only overlaps a device range, a store to the line status register and a load from syscon fault before changing anything. (The reference also accepts UART writes at other offsets; the law faults on them.)
- **Runtime:** `runtime/softspace/softspace.h` wraps the devices (`softspace_out`, `softspace_in`, `softspace_exit`, `softspace_puts`, `softspace_put_i32`) and gives a heap that is ordinary C (`softspace_alloc`, a bump allocator over a static arena).
- **Entry:** `main(argc, argv)` gets its arguments as strings in memory; any other entry gets integers and its result is printed.
- **Exit status:** the syscon status (0x5555 success; `(code << 16) | 0x3333` failure), else main's return value; 134 after a trap; 2 when the program cannot be compiled or is not supported, naming the line.
- **Ledger:** the law, its assumed primitives, steps, lifts, exchanges, peak history in words and in bits (a came-from entry is sized by the number of predecessors; a register by its type), UART bytes, and the rewind result.
- **Toolchain:** a clang that targets riscv32 (Homebrew LLVM; Apple clang cannot, and the error says so), or rustc; `.ll` is always accepted. `--target host` gives 64-bit pointers for programs that need libc headers.
- **Front end additions:** `freeze`; constant `inttoptr` addresses; calling conventions (`fastcc`); struct types used before they are defined; `fshl`/`fshr` (rotates) and `ctpop` lowered to ordinary operations; varargs and indirect calls named as such when rejected; a tolerant mode for the census.
- **The law:** faults are checked before acting (a trap or the step limit changes nothing).

**Census** (`aq softspace census`) of softspace C programs (the training examples are in `tests/fixtures/training-examples`):

| Program | Blocked by |
|---|---|
| training examples 01, 02, 03, 04, 06 | `printf` only (varargs) |
| training example 05 (`05_symplectic_wave_cavity.c`) | floating point, `printf` |
| `dwelling/native/monad_cup.c` | floating point (`main`), `printf`; its other functions are accepted |

Checks (`tests/softspace-run.test.ts`): gcd(12, 8) prints 4; the UART bytes and results of the same C equal the RV32 reference's, with and without input; `memory_probe.c` equals the gate-level law; argv, heap and exit status; a trapping run rewinds exactly; unsupported input exits 2 naming the line; the census; rotates and popcount exact for every shift; C compiled directly and written back out.

Checks (`tests/softspace-run-aq.test.ts`, beside them, every run through `aq`): gcd(12, 8) prints 4; the UART bytes and results with and without input are the recorded aq results (the RV32 reference comparison is in `scripts/crosscheck/softspace-run.crosscheck.ts`); `memory_probe.c` equals the gate-level law; argv, heap and exit status; a trapping run rewinds exactly; unsupported input exits 2 naming the line; the census; rotates and popcount exact for every shift; C compiled directly and written back out.

## stage B: RV32IM machine code under the word law (`src/rv32WordLaw.ts`, `src/rv32Link.ts`)

The code format is RV32IM, computer's existing instruction set. The word law executes it from memory, one instruction per step, reversibly; the program is ordinary bytes in the same memory as its data, fetched by the same addressed access. Nothing on the host side is needed to run backwards, which settles the finding that the native format relies on guarantees from the host compiler.

- **Every word decodes to a bijection or a fault that changes nothing.** User-level RV32IM only: ecall, ebreak, CSRs, fence.i and the A extension fault; fence is a no-op. A fault is checked before anything changes, the counters included.
- **History records only what the state after a step does not hold** (`history: 'necessary'`, the default):
  - **Values.** An update invertible in place records nothing (addi/xori rd,rd,imm; add/sub/xor rd,rd,rs with rs ≠ rd; rd = x0). Otherwise the old rd, or the old bytes under a store, is recorded as one of:
    - a tag, when it is unchanged or zero (2 bits);
    - a place, when the state after the step holds it: another register (7 bits) or one of 8 stack words sp−8…sp+24 (6 bits);
    - in full, only when neither does.
    A store whose old bytes are recoverable writes memory without the memory's log.
  - **Control.** The record says which way the code arrived among the ways into the new pc: fall-through from pc−4, the direct edges a table built from the code names, and an irregular way, which exists once some jalr or unlisted arrival has reached that address. A pc with one way in records nothing; otherwise the index costs ⌈log2 k⌉ bits. The table only names candidates, so code written during the run costs bits, never exactness.
  - **`history: 'full'`** is the earlier scheme, kept for comparison: every non-in-place write saves the old value, and every transfer pushes (sequence counter, its own pc).
  - **The ledger** splits the bits into value, tag, place, control and device columns, plus the count of steps that recorded a full value. An altered tag or place makes the rewind report state_mismatch (negative_control).
- **Where the law's own state lives.** On ParticleMemory, these are addressed particle words above the program's window (`ParticleCore`), so every access is a ParticleMemory read or write:
  - x1…x31 and the pc;
  - the counters and syscon;
  - the history, which grows on demand through `growGuestRam`;
  - the input and output tapes;
  - the irregular-arrival set;
  - the code table.

  No load or store can reach them: a load from the core page's address faults with the state unchanged. The output tape stays there until it is read at the boundary. Every slot is blank before it is written and blanked when it is consumed, so a rewind leaves the regions blank. Beside MapMemory (a cross-check) the same state is host arrays (`HostCore`). The ledger's `state` field reports where it lived and how many reads and writes it took.
- **Memory:** one interface (`LawMemory`) with two backings: computer's `ParticleMemory` (runtime/src/memory.ts, Pass D codec), whose own `'reversible-log'` is the one record of overwritten bytes, and a host map, kept as the reference backing in tests. The ledger names the memory and its read cost (the A13 addressed path, `evalsPerWordRead` junction evaluations per word read) as the one assumed primitive. Dispatch is a fixed, finite choice on the opcode.
- **A store into the instruction being executed faults.** Writing other code, including code that already ran, is fine.
- **Arithmetic** is the lift circuits of `nativeWordLaw.ts`.
- **Decoding** is `decodeRv32ByLifts`: routing of fixed bit fields, with the opcode, funct3 and funct7 classified by lift comparisons, about 54 lifts per legal word. It equals the reference decoder `decodeRv32` on every word tried.
- **The next pc** is a lift add; a branch computes both positions and picks one with the mux lift.
- **Devices** are as in stage A.
- **Still host-side, and labelled so:** the step driver (sequencing, and dispatch on the decoded operation) and the evaluation of the lift circuits, which is JavaScript simulating each lift.
- **Cost** (training example 01, 859,438 instructions, ParticleMemory):

  | state and decode | forward | rewind |
  |---|---|---|
  | host arrays, host decode | 5.7 s | 2.9 s |
  | state in ParticleMemory | 34.5 s | 12.7 s |
  | state in ParticleMemory, plus lift decode, lift next-pc and the code table in ParticleMemory | 108.8 s | 42.9 s |
  | the same, each code word decoded by its lift circuit once and the decode reused (1,425 decodes, 907,250 reuses), with the Highwayman egress (+9,282 instructions for the frame) | 55.5 s | 16.3 s |

  The third run made 33.2 M state reads and 6.9 M state writes. The result, the 213 output bytes and the exact rewind are the same in all four. The fourth was measured while the test suite ran beside it. Decoding is a fixed function of the 32-bit word, so reusing a word's decode changes no result; the ledger's `decodes` field reports how many decodes ran and how many were reused, and `lifts` counts only lifts that ran.
- **Circuits without rebuilding** (owner, 2026-12-12): `nativeWordLaw.ts` keeps 2^w − 1 and the shift amounts in tables, shares one object per route spec, and routes carry no closure; `Circuit.reeval` runs a circuit again on new inputs, so the word law builds each arithmetic, comparison and mux circuit once and reuses it. The lifts are the same lifts and `uncompute` checks them as before. A test compares a reused circuit with a freshly built one for 19 functions at widths 32 and 64 (54,200 cases in the first check, 0 differences, the same lift counts). `ops.c` (97,666 instructions, 13,604,637 lifts, the same digests): 4.40 s → 3.45 s forward, 2.70 s → 1.80 s back. About half of what remains is ParticleMemory's addressed word reads (two leaves decoded per word), most of them from `findPlace`, which reads up to 31 registers on every register write.
- **Compile cache:** compiled objects (the C library included) are kept between processes in the system temp folder, keyed by the compiler, its flags and the source; an entry is used only when every file in its dependency list still has the same bytes. `AQ_COMPILE_CACHE=0` turns it off. A repeat `aq softspace run --isa rv32` of a short printf program takes about 0.5 s for the whole process.
- **Stage-0 loader** (`src/rv32Link.ts`): links clang's RV32 ELF objects (several at once) into an image at 0x80000000. A relocation XORs address bits into a field that must be blank; a field that is not blank is refused. It reproduces `programs.rv32.bin` byte for byte and replaces the llvm-objcopy and Python patching in the fixture build (`src/rv32LinkCli.ts`). It is the relocation core of the native linker (next section).
- **Entry points:** `aq softspace run --isa rv32 a.c b.c [--memory particle|map]` and `aq run --rv32-hex <words> --law word`.

Checks (`tests/rv32-word-law.test.ts`):
- lockstep with `Rv32IrReferenceAdapter` after every instruction (x0–x31, pc), and memory and UART bytes at the end, on every function of `programs.rv32.bin` and on `memory_probe.bin`;
- a two-object program with indirect calls through a table in data, a switch jump table, recursion, strings and data from both objects;
- a program writes instruction words, calls them and gets the reference's result, and the rewind leaves the buffer blank;
- a store into the executing instruction faults with the state unchanged;
- every RV32IM op at each edge class (zero, one, all ones, the sign boundary, shift amounts 0 and 31, division by zero and INT_MIN/−1, both branch outcomes, each load and store width, rd equal to a source and rd = x0), from generated words, against the reference; a negative_control for `sltiu` (an earlier version compared with x0 and the fixture programs held no `sltiu`);
- random-word fuzz: 200 random programs (over 10,000 steps, faults, devices, jumps) rewind to the exact start;
- the loader's byte-for-byte image, its refusal of a non-blank field, and an undefined symbol named with the object that wants it;
- ParticleMemory and the map give the same results and output, and the rewind leaves ParticleMemory's log empty.

Checks (`tests/rv32-word-law-aq.test.ts`, beside them, every run through `aq` on ParticleMemory; see "how the tests take their evidence" below):
- every RV32IM operation at edge values (`tests/fixtures/rv32/ops.c`, one inline-assembly instruction per case, a digest per operation): the recorded aq digests; nested (`AQ_SLOW_TESTS=1`), the same digests from rv32_nest.c, which carries out each operation in other instructions;
- every function of `programs.rv32.o`, and a two-object program (a table of function pointers, a switch jump table, recursion, strings, code the program writes and calls): the recorded aq results; gcd, collatz and the self-written code nested agree with the direct runs, instruction count included;
- a store into the executing instruction faults with the state unchanged; `sltiu` compares with the immediate, not with x0 (`aq run --rv32-hex`);
- random-word fuzz: 40 random programs through `aq run --rv32-hex` (200 with `AQ_SLOW_TESTS=1`) run to a fault or the step limit and rewind exactly;
- under 32 history bits per instruction; the native format gives the same results; `--history necessary` records under 0.6 of `--history full`, with the columns adding up;
- in process, because no command shows the law's own particle state: the registers, history and tapes are particle words the program cannot reach and the rewind blanks them; an altered particle history entry, tag or place is caught (negative_control).
- Lockstep with the RV32 reference simulator, the reference decoder, the loader against llvm-objcopy's image and MapMemory beside ParticleMemory are cross-checks: `scripts/crosscheck/rv32-word-law.crosscheck.ts`.

**Cost, beside the native format** (map backing). Lifts are those of circuits actually run; fixed counts for fetch, pc update and register or memory moves are reported apart as nominal. History is in bits, the memory's log included; "words" below is bits ÷ 32.

| Program | Native format: steps / peak history | RV32 law: instructions | Measured lifts (per instruction) + nominal | RV32 law: peak history |
|---|---|---|---|---|
| `collatz(97)` | 2,248 / 30,894 bits | 681 | 14,636 (21.5) + 2,894 | 11,531 bits (16.9 bits, 0.53 words per instruction) |
| `local_array(7)` | 1,075 / 15,390 bits | 418 | 45,191 (108.1) + 1,888 | 7,967 bits (19.1 bits, 0.60 words) |
| `calls(14)` | 13,903 / 333,106 bits | 13,915 | 407,256 (29.3) + 58,811 | 361,968 bits (26.0 bits, 0.81 words) |

The RV32 law needs no more steps than the native format and keeps under one 32-bit word of history per instruction; multiply, divide and address arithmetic make its lifts per step higher.

## the native linker (`src/softspaceLink.ts`)

RV32 objects are linked inside Pass-H vaults, using the native primitives of `src/softspaceUniversal.ts` unchanged:
- **Section vaults:** each input section is sealed in a `SoftspacePassHVault` (domain `'SECT'`).
- **Placing:** the image vault (`'LIMG'`) is built at epoch 0 from what the section vaults read out, with every relocated field blank. The layout and the relocation records are kept in a `'LREL'` vault.
- **The link** is one N2 patch, epoch 0 → 1. Toggling it links; toggling it again gives back the epoch-0 vault exactly. `src/rv32Link.ts` is the relocation core: it says what the linked bytes are, and it refuses a field that is not blank.
- **The check, in carrier terms:** a carrier's three coordinate words depend only on its payload (the epoch rekeys only the MAC word). So the patch must leave words 0–2 unchanged in every carrier that no relocated field covers.
- **N5 branch:** the link is tried in an N5 branch whose root word is the placed image's seal tag. On success the branch commits, and the root reads back the linked image's tag. An undefined symbol or a failed check closes the branch with the root unchanged; the message names the symbol and the object that wants it.
- **Load:** the linked image is read out through the boundary ring (`observeBoundaryRing`) into memory, and only when its seal tag is the identity the N5 root committed. `finalize` moves the root to the new identity with a second branch and commit.
- **What runs where:** the relocation arithmetic is ordinary host code on plain bytes (`src/rv32Link.ts`). The vaults carry the state, the seal, the patch, the checks and the identity. Today's primitives store, seal and speculate; they do not compute.
- **Interior and boundary:** a link is a patch, kept both ways. `finalize` is a vault commit that keeps no way back, labelled `discard-labeled` in the ledger.
- **On disk:** objects, images, patches and records are AQSS containers. The TypeScript form is byte-identical to the C substrate's `ss_ir_pack`, and it unpacks the C output; a test compiles the C to check this. The TypeScript side had no AQSS code before.
- **One linker:** `aq softspace link -o NAME a.o b.o [--bin]` and `aq softspace pack-object` are the commands. `aq softspace run --isa rv32`, the `aq compile` program stage and the fixture build all link through it.
- **Ledger:** logical bytes and carrier bytes are kept apart. For the two-object Stage B program (724-byte image, 104 carriers, 6 section vaults, 31 fields, 21 carriers changed):
  - logical bytes: 2,154 read, 4,720 written;
  - carrier bytes: 17,120 read, 11,296 written;
  - time: 2.6 ms per link and load, against 0.06 ms for the relocation core alone.

  A link re-materializes every carrier of the image, so its cost grows with the image size.

Checks: `tests/softspace-link.test.ts`. The Stage B lockstep test runs from the vault-linked image.

## the small C library (`runtime/softspace/libc/`)

Programs compiled for RV32 (`aq softspace run --isa rv32`, and the `aq compile` program stage) get a small C library, linked through the native linker:
- **Headers:** `stdio.h`, `string.h`, `stdlib.h`, `math.h`, `time.h` and `omp.h`, beside `softspace.h`.
- **Output:** the `printf` family (`printf`, `vprintf`, `snprintf`, `sprintf`, `puts`, `putchar`) writes to the UART. It supports flags, width, precision, `*`, the length modifiers hh, h, l, ll, j, z and t, and the conversions `d i u x X o c s p n %`, plus `f F e E`. `fprintf`, `vfprintf`, `fputs`, `fputc` and `fflush` accept `stdout` or `stderr`, and both write to the UART: the platform has one output tape.
- **Strings and memory:** `memcpy`, `memmove`, `memset`, `memcmp`, `strlen`, `strcmp`, `strncmp`, `strcpy`, `strchr`.
- **Allocation:** `malloc`, `calloc` and `aligned_alloc` bump through an 8 KiB arena; `free` does nothing.
- **Time:** the platform has no clock. `clock_gettime`, `time` and `clock` give 0, so a run gives the same output every time.
- **Exit:** `exit` and `abort` end the run through syscon.
- **64-bit division:** the helpers the compiler calls on RV32 (`__udivdi3`, `__umoddi3`, `__divdi3`, `__moddi3`).
- **Weak symbols:** every function is weak, so a program's own definition wins; the linker now lets a global definition override a weak one.
- **Floating point** (`softspace_float.c`): IEEE 754 binary32 and binary64 in integer code, because RV32IM has no F or D extension. It covers:
  - add, subtract, multiply, divide and every compare;
  - conversions between float and double, and to and from int32, uint32, int64 and uint64;
  - the exact `math.h` functions `fabs`, `fabsf`, `fmax`, `fmaxf`, `fmin`, `fminf`, `rintf`, `llround` and `lround`.

  Rounding is to nearest, ties to even, with signed zero, subnormals, infinities and NaN. The routines raise no exception flags and support no other rounding modes. A NaN result is the canonical quiet NaN. A conversion to an integer that is out of range saturates, and NaN gives the maximum, as RISC-V `fcvt` does.
- **Math functions** (`softspace_math.c`):
  - `sqrt` is correctly rounded: an integer digit-by-digit square root, rounded once.
  - `sin`, `cos`, `log2` and `log10` compute in a 64-bit-significand intermediate and round once. The design bound is 0.5 + 2^-8 ulp.
  - `sin` and `cos` reduce any argument by 2/π to 1280 bits (Payne-Hanek), so arguments near multiples of π/2 and up to the largest double keep their accuracy.
  - The constants were computed with BigInt arithmetic at 1600 bits.
  - The other rounded functions (`exp`, `log`, `pow` and the rest) are declared but not defined. A link that needs one names it as an undefined symbol.
- **OpenMP:** `omp_get_wtime` returns 0, as the clock does. Programs are compiled without `-fopenmp`, so a `#pragma omp parallel for` loop runs once, in order, on the run's single execution token.
- **`%f` and `%e`** print the exact decimal value of the double, rounded once with ties to even. `%g` and `%a` still print `(float)`, because shortest-form printing is not written.
- **Only what is used:** the library is compiled one section per function and passed to the linker as a library object (`LinkObject.library`). The linker keeps a library section only if a relocation from the program reaches it, as a linker does with an archive. A program that calls nothing in the library links to the same bytes as without it.

Checks (`tests/softspace-libc.test.ts`):
- a formats program prints exactly what the host's printf prints;
- `%f` and `%e` on the edge classes and on random bit patterns print exactly what the host prints (`tests/fixtures/libc/float_formats.c`; 4.3 million instructions);
- floating point (`tests/softspace-float.test.ts`) is compared with JavaScript's IEEE arithmetic, bit for bit (for a NaN result, only "is NaN" is compared):
  - on the host, more than 500,000 operations: every operation at every pair of edge classes, plus random operands, including subnormals and near-cancellation;
  - under the word law on ParticleMemory, 720 operations in three images (each image must fit the RAM window), every result bit-exact and every run rewound exactly. `AQ_SLOW_TESTS=1` runs every edge pair plus 600 random rounds;
- the math functions (`tests/softspace-math.test.ts`) are compared with an exact BigInt reference at 1300 bits, as an error in ulps; `sqrt` is compared bit for bit:
  - under the word law on ParticleMemory: 690 calls (edge cases and random operands), every result correctly rounded, largest error 0.4973 ulp, every run rewound exactly;
  - the host build of the same C file, a cross-check: 16,370 calls, every result within the bound. The largest errors were `cos` 0.5007, `log2` 0.5004 and `log10` 0.5020 ulp; 5 of the 12,349 non-`sqrt` calls were not correctly rounded;
- training examples 01, 02, 03 and 06 print exactly what their host builds print, and rewind exactly. Example 04 also does (19.3 million instructions).

Checks beside them (every run through `aq` on ParticleMemory):
- `tests/softspace-libc-aq.test.ts`: the formats program returns its status 3 and prints its recorded aq output; nested, the same output; `%f` and `%e` (`tests/fixtures/libc/float_formats.c`, 4.3 million instructions) and training examples 01, 02, 03 and 06 give their recorded aq output and rewind exactly. Example 04 (19.3 million instructions) runs only with `AQ_SLOW_TESTS=1`.
- `tests/softspace-float-aq.test.ts`: `tests/fixtures/float/float_laws.c` checks the laws of IEEE arithmetic on itself under the law (commutativity, a − b = −(b − a), identities with 0 and 1, trichotomy, NaN unordered, scaling by powers of two, round trips through float and int; 922,539 instructions, 0 failures). Every operation once, and batches of 240, give their recorded aq results; nested, the one-of-each program agrees with the direct run (39,481 instructions in both; `AQ_SLOW_TESTS=1`).
- `tests/softspace-math-aq.test.ts`: `tests/fixtures/math/math_laws.c` checks on itself that `sqrt` is correctly rounded, by exact 128-bit integer comparison of the significands, and the exact values, symmetries, relations (sin² + cos² = 1, log2(2x) = log2(x) + 1, log10 = log2 · log10 2) and monotonicity of the five functions (1,592,906 instructions, 0 failures). The batches of 220 calls give their recorded aq results.
- Cross-checks outside the suite (`scripts/crosscheck/`): the recorded float results equal JavaScript's IEEE arithmetic bit for bit, and a host build does over 500,000 operations; the recorded math results are within 0.5 + 2⁻⁸ ulp of a 1300-bit BigInt reference (under the law: 690 calls, largest error 0.4973 ulp; on the host: 16,370 calls, largest errors `cos` 0.5007, `log2` 0.5004, `log10` 0.5020 ulp); the recorded printf output equals the host's.

The cost of one double operation was measured under the word law on ParticleMemory, as the mean over 64 random operand pairs, minus a baseline loop. Every run rewound exactly. The instruction and history counts are the same on map memory; only the time differs.

| operation | instructions | history bits | bits per instruction |
|---|---|---|---|
| add | 98 | 2,692 | 27.5 |
| multiply | 111 | 2,994 | 26.9 |
| divide | 1,674 | 39,408 | 23.5 |

Divide is bit-at-a-time long division: it is correct but slow.

The cost of one call of each math function, on ParticleMemory, as the mean over 32 calls minus a baseline:

| function, arguments | instructions | history bits |
|---|---|---|
| `sqrt` | 1,678 | 39,999 |
| `sin`, \|x\| < π/4 | 2,198 | 56,836 |
| `sin`, x in [1, 2) | 3,293 | 80,186 |
| `sin`, x near 1e300 | 3,254 | 79,294 |
| `cos`, x in [1, 2) | 3,149 | 76,790 |
| `log2`, x in [1, 1000) | 4,351 | 110,515 |
| `log10`, x in [1, 1000) | 4,387 | 111,288 |

Census of the floating-point programs, linked with the library:

| program | result |
|---|---|
| `dwelling/native/monad_cup.c` | Runs: 17.2 million instructions, rewound exactly. The output equals the host build's, apart from `elapsed_ms` (the clock is 0). On the host, it equals only with `-ffp-contract=off`: by default the host compiler fuses multiply-add and `schur_max_err` differs in the last digits. |
| training example 05 | Links with nothing missing (image 21,264 bytes); the run is below. |

`MapMemory.retainedBits` is now a running total. It used to re-sum the whole log on every step, which made long map-backed runs quadratic.

## C programs in the compile pipeline, and the c11 export

**A program stage in `aq compile`** (`POST /v1/compile`, MCP `aquarius_compile`):
- The op is `{ "kind": "softspace-c-program", "entry": "f", "source": "…C…" }`, or `"files": [{ "name", "source" }]` for several files with headers, plus `"maxSteps"` if needed.
- The stage compiles the C with a riscv32 clang on the host and links it with the engine's loader (`src/rv32Link.ts`). It then runs `f(word, index)` under the RV32 word law on ParticleMemory for each element.
- After each element the run is rewound exactly, so every element starts from the same memory.
- `f`'s return value replaces the element's word and feeds the next stage. The stage's values come back as `programOut`; each element's UART bytes and the law's ledger come back in `softspaceExecutions`.
- With no riscv32 clang it fails closed with that reason; it does not fall back to the host. `AQ_CLANG=none` turns compiling off on purpose.
- Limits:
  - 4,096 elements;
  - 1,000,000 instructions per element by default, 100,000,000 at most;
  - 256 KiB of source in at most 16 files;
  - a 36 KiB RAM window.
- **The endpoint compiles what it is given.** What the compiler may read is checked from what the compiler reports, not from the text (which it reads only after line splicing, comment removal and digraphs):
  1. A preprocessing pass lists every file it opened (`-M`, its messages discarded). A file outside the stage's own folder, `softspace.h`'s folder and the compiler's freestanding headers refuses the stage; only the path is named.
  2. GNU inline assembly is off (`-fno-gnu-inline-asm`), and LLVM IR holding any `asm` is refused, so `.incbin` and `.include` cannot run.
  3. The object is built from that checked IR. The IR pass lists the files it read too, and that list must equal the checked one.
  4. Each compiler process has a 30 s time limit and a 4 MiB output limit.

  Tests refuse these forms and check that no byte of the host file comes back: `#include`, `%:include`, `#/**/include`, a line splice, a macro include, `#embed`, `.incbin`, `.include` and inline assembly.

  **Still open:** `__has_include` and `__has_embed` can tell a caller whether a host path exists, because the answer changes how the program compiles. A source that names a device file or a pipe makes the compiler read until the 30 s limit kills it: a resource cost, with nothing returned. Only a sandbox around the compiler process closes these two. The law itself reaches only its memory, the UART and syscon. Keep the server on its default bind, 127.0.0.1.

**The c11 export** (`exportSoftspaceToLegacy(input, 'c11')`, `src/softspaceTranscompiler.ts`):
- When `input.program` holds a compiled program, the export is the program itself, written out by the C printer. The program is given as the native format (`module`) or its LLVM IR text (`llvm`).
- Without one, the export is the generic stub, byte for byte as before.
- `result.cExport.path` says which path wrote the C (`c-printer` or `stub`). For the stub, `reason` says why.
- The native-format front end is frozen, so a program that uses floating point or varargs gets the stub, with the functions that were refused named in `reason`.
- The module still imports nothing from Node.

Checks: `tests/compile-program-stage.test.ts` and `tests/softspace-c-export.test.ts`.

## the intention compiler: Ars Hermetica Computandi §§60–72 (`src/intention.ts`, `src/intentionSpec.ts`, `src/intentionKernel.ts`, `src/softspaceIntention.ts`, `src/intentionCli.ts`, `src/highwayman.ts`)

The host proposes and softspace decides (Principia §12). The command is `aq intention <file>`.
- `src/intention.ts` runs on the host, with exact arithmetic on `kField.ts`. It proposes answers. Its golden ratio is exported as `ARS_PHI`.
- `src/intentionSpec.ts` is the specification language of §70.
- `src/intentionKernel.ts` is the checking kernel: one C program with 14 modes (KERNEL_C) that runs under the RV32 word law on ParticleMemory; a whole command is one softspace run. A verdict is the last word of the payload that the run's frame binds.
- `src/softspaceIntention.ts` is the §65 compiler as a softspace program, and the shared runner.
- `src/highwayman.ts` is Highwayman egress (aquarius-ramblings playbook §4): a run writes nothing while it works and ends with its payload and one 88-byte HWM1 frame.
- `src/intentionCli.ts` is the command.

Tests: `tests/softspace-intention-aq.test.ts` (each test spawns `bin/aquarius.js`), `tests/softspace-highwayman.test.ts`, `tests/softspace-intention.test.ts`, `tests/softspace-intention-higher.test.ts`.

| Ars | In the code | Decided in softspace by |
|---|---|---|
| §60 Ω = P⁻¹(1) ∩ (U^τ)⁻¹(Q⁻¹(1)); the intention (P, Q, 𝒜, B) | statements `evolution` and `intention`; admissibleInitialStates; realizeIntention | integer kernel mode 1 finds Ω by running the evolution from every permitted start: Ω = {11} for U(x) = 3x + 1 mod 16, τ = 2, end 7 |
| §61 construction functions | statement `family`; checkFamily | integer kernel mode 0 reads U^τ as A·x + B from its runs, derives S(y) = 9y + 12 and checks all sixteen |
| §62 T_q, D_r, ℛ = {4/3, 3/2, φ, √2, √3}; basis (1, a, b, ab, c, ac, bc, abc), c = φ | Instruction, applyInstruction, arsCoordinates; FIELD_ARITHMETIC_C | field kernel mode 1 runs a word and then its inverse word |
| §63 reachability, at most 32 instructions; §65 compile_intention | compileIntention; INTENTION_COMPILER_C | softspace constructs the §65 word itself, reaches the target and returns (9 instructions for the §64 target; exactly 32 for all eight coordinates) |
| §66 F(x) = Ax + B, x₀ = (y* − B)/A; arg min of the cost | affineForm, inverseConstruction; the shortest-first search in realizeIntention | field kernel mode 1 accepts the 7-instruction word for §64: it is in 𝒜 and within B, P(x₀) and Q(p(x₀)) hold, and the inverse word returns x₀. That no shorter word exists is host evidence (108,403 shapes) |
| §67 𝒞_T u = y* − A^T x₀, u = u_p + ker 𝒞_T | statement `control`; realizeControl, solveLinear | mode 2 simulates the controls; mode 3 checks λ·𝒞_T = 0 and λ·(y* − A^T x₀) ≠ 0 |
| §68 M m = v* over ℤ by Smith normal form | statement `relation`; smithNormalForm, realizeIntegerRelation (the smallest representative of m) | mode 4 checks Σ m_i f_i = f* and each kernel vector; mode 5 checks an integrality vector |
| §69 the ratio from the invariant | statement `ratio`; ratioForResonance, solveQuadratic | mode 6 substitutes each root (r = φ); mode 7 computes the discriminant and checks the prime outside {2, 3, 5} |
| §70 a specification language; Q_wv = Q_w ∘ E_wv | parseSpecification; delegate | the language is the input of `aq intention`; delegate is host only |
| §71 verified construction, certified impossibility, unresolved search; the higher-order step | the three `outcome` values; statement `investigate`; investigateCompilers, GeneralAffineCompiler, certifyAffineDomain | mode 8 checks an invariant subspace by rational elimination; mode 9 examines every word shape up to the budget; integer kernel mode 2 holds the general affine compiler on every (m, A, B) up to a bound (203 evolutions over ℤ/2 … ℤ/8) |

Three outcomes, never merged:
- A construction is printed as verified only after the kernel accepts it in softspace.
- An impossibility is printed as certified only after the kernel accepts its certificate. A certificate is one of: an exhausted search, a subspace closed under the permitted instructions, a left vector, a rational vector, or a square class.
- Anything else is an unresolved search, which claims nothing.

Each result names its evidence: `softspace` (the kernel decided it), `host` (the kernel was not run, for example a search larger than `--kernel-shapes`), or `none`.

**Writing out.** Every check of a command asks its requests; the kernel answers them all in one run; the answers leave as one payload under one 88-byte HWM1 frame (next section). A request without a verdict does not end the run. An answer is result words, one count, the verdict and the number of result words, each word in a short form read from the end. The host reads a verdict only when the frame verifies, no byte came before the payload, and the program ended with its answer. Earlier designs sealed a frame in each kernel (each run sealed twice: 5,610 → 11,612 instructions for one statement) and then ran one kernel per statement.

**The number domain.** softspace words are 32 bits, and so is every numerator, denominator and intermediate value of the kernels (owner, 2026-12-12: "We should consider the 32bit architecture a design constraint rather than a failure"). Work that does not fit has the defined answer "outside the 32-bit domain": the kernel's verdict word is −2, the statement is an unresolved search with that reason, and the command goes on. Nothing wraps.

**negative_control.** `aq intention --negative-control` alters each proposed answer in one place and runs the kernel on it again; the kernel refuses each of the ten kinds. The altered answers are requests of the same run. The egress control is one more run of the last request alone, with one bit of the written verdict word flipped before the host opens the bytes (alterEgress); the result is "the payload is altered: its digest does not verify".

**Figures**, through `aq intention` on particle memory, in the order the speed work went (one egress per run, compact requests, decode reuse, the compile cache, then one run per command):
- a sample of 14 statements: 262,726 instructions in 17 runs → 103,699 in 14 runs → 63,318 in 1 run (15 requests, 73 payload bytes, exact rewind); 22.9 s → 10.8 s → 4.9 s for the command. The run holds the history of all its requests until it rewinds: peak 473,092 bits, against a largest single-run peak of 166,342 bits before;
- with `--negative-control`: 24 requests in one run, 114,437 instructions, 7.1 s (15.2 s before);
- three checks as one command: 15,461 instructions in 3 runs → 10,676 in 1. Two families and the 203-case domain: 29,677 in 3 runs → 13,432. One check with nothing to do: 3,380 → 3,347;
- the §64 word check: 23,265 → 7,235 instructions. With `--construct`, softspace builds the 9-instruction word in 15,347 instructions.

Cost facts:
- One frame costs about 2,750 instructions; the hash is defined on 64-bit words, about 60 RV32 instructions a round.
- Request words go in a short form: one byte for a value from −16 to 238, else five bytes.
- Reducing fractions with 64-bit remainders took 815,788 instructions for the §64 construction. With 32-bit words throughout it takes about 12,000 before the frame.

Other facts:
- `--construct`: the §65 construction in softspace is opt-in.
- `family` with a step written as a·x + b is certified by the composition law (Closure eq. 46): result field `method = composition_law`, a cost that does not grow with the modulus. The affine domain and a non-unit family are decided by identities (A a unit: A⁻¹·A = 1 and β + A⁻¹·B = 0; otherwise gcd(A, m) > 1 divides A and m), not by running every target.
- `investigate` reuses the family checks of their own statements (field `reusedChecks`) and counts only its own run.
- The statements on ℤ/m (`evolution`, `family`, the domain of `investigate`) are cases of one resident pass by default (`src/affinePass.ts`, `src/intentionPass.ts`); `--no-pass` sends them to the RV32 kernel. Every start of every case is one element, and no element steps τ times. A step a·x + b uses the affine-composition form beside the CRT pass: an element composes U^τ by the composition law (Closure eq. 46 with a multiplier), derives the inverse or gcd(A, m), and checks it on its own state. Any polynomial step (an evolution) uses the table-composition form: U is a table of m entries, U^τ is at most 32 squarings of it, an element is in Ω when it is in P and its end is in Q, and each element checks U^τ(U(x)) = U(U^τ(x)) on its own state. m ≤ 65,536 and τ is any 32-bit number; one HWM1 frame carries the answers; a Metal pass and a reference pass give the same payload.
- The host program of the pass is resident (`--serve`, as the other native hosts are): the device and the kernel are made once, and a pass after the first is warm. `aq intention --serve` keeps the command resident, one JSON line a specification. With `--negative-control`, the altered answers of these statements are cases or claims of the same pass (a start moved by 1, a claim about one start reversed, a count of constructions moved by 1), and one altered bit of what the pass wrote is refused when the frame is opened.
- The search of an intention for its shortest word is a case of the pass (`src/fieldPass.ts`): every word shape is one element, decided exactly in residues modulo 19 primes below 2^16, so `minimal` and a certificate by exhaustion are softspace evidence at any number of shapes. Domain: words of at most 32 letters, at most 16 pairs of pieces, 31-bit numerators and denominators; outside it the host searches and the answer says so.

Host-only evidence that remains: that the 7-instruction word is the shortest; which roots of a quadratic are positive; delegate and the construction registry.

Not built:
- clocks and ring vessels as running objects (§§7–14);
- an intention as a kind in aq compile;
- the higher-order step beyond affine evolutions.

## Highwayman egress for every RV32 run (`src/softspaceRunEgress.ts`, `runtime/softspace/softspace_egress.h`, `runtime/softspace/libc/softspace_egress.c`, `runtime/softspace/nest/rv32_nest_egress.c`)

The egress path is an addition beside the original code, which is unchanged: `src/softspaceRun.ts` gains only lines that select the egress path (and `AQ_EGRESS=0` selects its original path); `softspace.h`, `softspace_libc.c` and `rv32_nest.c` are as they were, and the files above sit beside them. `src/rv32WordLawFast.ts` (a subclass of the word law) and `src/liftCircuitReuse.ts` carry the speed work beside `src/rv32WordLaw.ts`.

A program that `aq softspace run --isa rv32`, a nested run or a program stage builds writes out only as Highwayman frames (aquarius-ramblings playbook §4):
- aq compiles programs with `softspace_egress.h` in front (`clang -include`), and links the C library with `softspace_egress.c`, whose strong `putchar` and `exit` take the place of the library's weak ones. So `softspace_out`, `putchar`, `printf` and the rest store their bytes inline into the payload: a 16 KiB region at the top of the program's window, outside the image, whose address the loader gives (the window is 84 KiB: image, stack, the stack's top page, the payload; within the 32-bit design). When the region is full, the egress seals it as one frame of a chain (q = 2³³: more frames follow) and starts it again; the next frame has the next epoch and chain_prev = the mac_lo of the frame before, as `src/highwayman.ts` defines the chain. So any amount of output leaves within the window, and only as frames: `float_formats.c` writes 23,156 bytes as a chain of 2 frames, a 4,000-line program 44,000 bytes as a chain of 3 (3,480,078 instructions, exact rewind). The receiving side opens the chain in order and refuses it when a frame is missing, out of order or altered. Nothing reaches the UART during the run.
- At the end the egress commits: the payload and one 88-byte HWM1 frame (HIGHWAYMAN_C from `src/highwayman.ts`, the same code the intention kernels use). The entry function returns into `__softspace_commit` (q = the returned value); `exit` and `softspace_exit` go through `__softspace_syscon` (q = 2³² + the syscon value). A trap releases nothing.
- The loader gives each run a fresh key, the epoch, the chain value and the halt address by writing the egress's words into the image, as it writes the image.
- The receiving side (`openEgress`) reads the payload only when the frame verifies. The JSON result carries `egress {sealed, verified, reason, frameBytes, payloadBytes, intermediateEgressBytes, q}`. A frame that does not verify exits 1 with `egress refused`, and nothing is released.
- Nested: rv32_nest_egress.c (rv32_nest.c with its output through the egress) passes the program's UART bytes through its own egress, so the nest's frame binds the program's payload and the program's frame. Both are opened.
- Cost, through aq on ParticleMemory (whole runs that write N bytes): 1 byte 2,233 instructions and 41,096 peak history bits; 1,024 bytes 37,443 and 598,774. The frame is about 2,200 instructions; each payload byte about 35, most of it the digest. The first version kept the payload in `.bss`, so the image carried 16 KiB of zeros (31,028 bytes for `uses.c`, then 4,064) and wrote each byte through a call (1,024 bytes: 46,415 instructions, 832,959 bits).
- A program that writes nothing (a function that only returns) carries no egress and writes nothing out; its result is read from a0 at the boundary.
- The precompiled fixture objects `stageb.rv32.o` and `tape.rv32.o` were built before the egress, store to the UART directly and are reported as `sealed: false`. negative_control: `tests/fixtures/libc/raw_uart.c` stores one byte around the egress and is refused (`tests/softspace-libc-aq.test.ts`).

## the native substrate law (`runtime/softspace/native/rv32_softspace.c`, `src/softspaceRunNative.ts`)

The canon (aquarius-ramblings, `PURE_SOFTSPACE_CANON_V2_PLAYBOOK.md`) puts the substrate in C11, with no seal or unseal per access in the inner loop (§3, the trust seam; mistake M1). The native law is the RV32 word law written in C11 on that design. It is now the default for `aq softspace run --isa rv32`. `--law word` (or `AQ_LAW=word`) selects the JavaScript law on ParticleMemory. `--memory map` and `--history full` always run the JavaScript law.
- The window is sealed at rest in an SsVault (Pass-H; `computer/native/softspace_universal_substrate.c`, domain 0x52563332, a key for each run). It is read back verified at load, and the end state is committed as epoch 2.
- The semantics are the JavaScript law's: the same fault messages, devices, `in_place` rule and division. The instruction counts and results are equal on every fixture.
- History is part 1's necessary scheme, bit for bit:

| Function | Native | JavaScript law |
|---|---|---|
| collatz(97) | 4,809 bits, 359 entries | 4,809 bits, 359 entries |
| local_array(7) | 4,226 | 4,226 |
| calls(14) | 88,788 | 88,788 |

  - Values that the state after a step still holds are recorded as a place (a register in 7 bits, a stack word in 6 bits).
  - Arrivals are recorded as the index of a way in the code table, or as an irregular arrival.
  - The rewind replays the log backwards and is checked by memcmp against the start image.
- The response is one HWM1 frame sealed under the run's key, with q = the end and p = the instruction count. The TS side opens it, and checks that q and p agree with the record, before it reads anything.
- Figures (M1 Pro, all rewinds exact):

| Run | Instructions | Native | JavaScript law |
|---|---|---|---|
| training example 01 | 868,729 | 13.7 ms | 55.5 s |
| training example 04 | 19,314,774 | 302.6 ms | about 170 s |
| float_formats | 5,104,574 | 71 ms | — |
| 4,000-line program | 3,480,078 | 47 ms | — |
| nested hello | — | 3.1 ms | — |

- The test suite (`npm test`) went from 132 s to 44 s, with more tests.
- The roadmap's part 3, pointed at the native law (owner, 2026-12-12: "Point them at the native executor so the work makes the default runs faster"):
  - A decoded library is built once at load: one entry per code word, each certified by a separate encoder (the fields re-encode to the word).
  - While no store reaches the code range, a fetch uses the entry without reading memory. The ways into each word, and each source's index among them, are computed once, and an arrival is found in O(1).
  - The register place search is a vector mask.
  - The undo log is address space reserved once, so it never copies.
  - A step that came from the word before carries a hint bit. It adds no information (it can be derived from the ways), and no bits are counted for it.
  - Training example 04: forward 779 ms with part 1's records before this work, 403 ms after (302 ms before part 1's records, which halved the bits); back 181 ms to 129 ms. Example 01: 25.7 ms to 18.4 ms.
  - Part 4's form for the native law (straight-line blocks run as one unit) was measured first: the per-step loop checks cost 1.5% of example 04, so the work went to the records instead.
- Fixed costs of a command: the link is cached across commands, keyed by the objects and the linker's code. The toolchain probe is remembered, and is kept only while the clang is unchanged. `src/nativeLaw.ts` builds its rule table on first use, not at import.
  - `aq softspace run --isa rv32 formats.c`: 0.21 s to 0.10 s (node starts in 0.06 s).
  - `npm test`: 44 s to 31 s.
- Census of loops (`--contract final` on training examples 01 to 06): of 147 counted loops, none has a linear model without a constant term, so certified regions replace no iterations in these programs. The reasons:
  - the counter steps by other than −1 (64);
  - the body has non-linear or constant-term instructions (53);
  - loads or stores (21);
  - transfers inside the body (4).
- The JavaScript law's columns (lifts, nominal lifts, junction evaluations) are 0 under the native law: it computes in native words in place, as the canon's substrate does. Lift evidence comes from `--law word`.

## reversible allocation and release (`runtime/softspace/libc/softspace_alloc.c`, roadmap part 2)

- `malloc` and `free` use a coalescing interval free list in address order (canon v2 invariant 5: never a monotonic next_free).
- The loader writes a reserve of 256 KiB above the first window (`__softspace_heap_base`, `__softspace_heap_room`). Nested runs use an 8 KiB static arena.
- A block is handed out only if it is blank, and a released block is zeroed (Principia §8.2, eq. 17): a use after release ends the run with status 125, and a release of a block that is not allocated ends it with status 124.
- `softspace_pool_check()` walks the pool on the machine itself. The free intervals tile the reserve, are ordered and coalesced, and the counters agree.
- Figures (native law, `tests/softspace-alloc-aq.test.ts`):
  - 1,000 pairs of 64 bytes: 1,017,989 instructions in 11.8 ms; 1 free interval and 0 leaked at the end. Before: 10.3 M instructions and 152 s.
  - 48 blocks of 4 KiB: 197,376 bytes of the reserve reached, more than the first window of 86,016.

## certified loop regions (`src/certifiedRegionKernel.ts`, `src/certifiedRegionRun.ts`, roadmap part 5)

- The kernel is repaired beside `src/certifiedRegion.ts`, which is unchanged:
  - The installed evaluator is built from the checked certificate; a proposal's own evaluator is never run.
  - A reversible realization is required: a singular U keeps only the baseline.
  - Machine forms run mod 2^32 or 2^64. Their certificate is χ integer and monic with χ(U) = 0 over ℤ, and det U odd.
  - Costs count bit lengths (about b^1.585 per rational product) and retained history.
  - The choice among forms is made under a contract: the exact contract admits only the rational forms, and a machine contract of width w admits only the forms mod 2^w.
- In a run, `aq softspace run --contract final` finds counted loops (a backward `bne rc, x0`) in the linked image. It then extracts the body's linear model by executing the body symbolically over ℤ/2^32, and installs the certified form in the native law. On arrival at the head with the count n ≥ 2, the state becomes r_{n−1}(U) x (O(log n) products), the count becomes 1, and the last iteration runs as written. The log keeps n − 1, and the rewind applies r_{n−1}(U⁻¹).
- `--contract history` (the default) observes every intermediate state and keeps every loop as written.
- A loop with a load, a store, a call or a device access keeps the baseline, and the ledger gives the reason.
- The papers' two-addition loop (`tests/fixtures/region/fan.c`, U = [[1,1],[1,2]] extracted from the binary), fan(100,000) = 2,077,978,181:

| Contract | Instructions | Products | History | Rewind |
|---|---|---|---|---|
| history | 400,005 | — | 100,015 bits (32 bits an iteration before part 1) | exact |
| final | 10 | 232 | 48 bits | exact |

  - At n = 10⁹ under `final`: the same 10 instructions and 48 bits.
  - The same loop with an observable store keeps 500,006 instructions.

## under the rate of perception: inputs retained, the binary translated (`src/softspaceRunTranslate.ts`)

The owner, 2026-12-12: "From the theory alone, we ought to be able to compute all of this under the rate of human perception".
- **The contract `final` is the default.** A run that observes only its result and effects keeps its inputs, not a history of steps. The inputs are the start window, sealed as SsVault epoch 1. The outputs go into the committed epoch 2. This is Wolfram Fig. 3, "reversible lifting retains the inputs and writes the outputs into initialized targets", and part 4's 0-history rule applied to the whole run.
  - The reversal restores epoch 1, after it checks that epoch 2 opens and equals the end state.
  - `--contract history` keeps part 1's records for every step, where intermediate states are observable.
  - Both modes are one step function in C, with a compile-time switch, so their semantics cannot differ.
- **The binary is translated to native** (Wolfram eq. 23: "Ordinary code → Machine binary → Derived rules → Native realization").
  - The code range is cut into basic blocks. Each block becomes a C function over the register file, and blocks pass control by guaranteed tail calls, or through a switch over the leaders for indirect jumps.
  - The result is compiled once into a shared library in the compile cache, keyed by the code. This is Wolfram Fig. 1: the library is established before execution and enters it as an input.
  - Before any instruction it does not cover (a device, an address outside the window, a store into the code, a bad jump), the translated code returns to the interpreter with the state as it was before that instruction. Faults, devices and messages are therefore the interpreter's.
  - **The check:** on its first use the host runs the program twice, translated and interpreted, from the same retained inputs. The end-state hash (window, registers, pc), the output and the instruction count must agree, or the library is refused.
  - All 23 C fixtures and training examples were checked: libc, alloc, float, math and examples 01 to 06, including traps and a step limit. `tests/softspace-translate-aq.test.ts` has the negative_control: a library with its additions made subtractions is refused.
  - When: a run of 2,000,000 instructions or more starts the compile in the background (about 1.3 s for example 04), and later runs load the library. `AQ_TRANSLATE=sync|off`.
- Figures (M1 Pro, forward time, all reversals exact):

| Run | Instructions | final, translated | final, interpreted | history (part 1 records) |
|---|---|---|---|---|
| example 01 | 868,729 | 0.6 ms | 5.7 ms | 18.4 ms |
| example 02 | 128,555 | 0.4 ms | — | — |
| example 04 | 19,314,774 | 6.7 ms | 117 ms | 403 ms |
| example 05 | 50,000,000 (the step limit) | 25 ms | — | — |
| example 06 | 24,440 | 0.3 ms | — | — |

  - Earlier figures for example 04: about 170 s under the JavaScript law, and 302 ms in the first native law.
  - A whole command (`aq softspace run --isa rv32` on example 04): 0.09 s, where node starts in 0.06 s.
  - Example 04 is no longer a slow test: its recorded result is in `tests/fixtures/aq-recorded/`.

## how the tests take their evidence (`tests/aq.ts`, `tests/*-aq.test.ts`, `runtime/softspace/nest/rv32_nest_egress.c`)

The `-aq` tests run softspace through the aquarius binary, `bin/aquarius.js` (`aq`), and take their evidence from those runs:
- the exit status a program computes, and an exact rewind on ParticleMemory with the law's state in particle words;
- programs that check laws on themselves under the law (`float_laws.c`, `math_laws.c`), so the expected answer comes from no other machine;
- **nested runs**: `aq softspace run --isa rv32 --nested` runs `rv32_nest_egress.c`, an RV32IM machine written in C, under the word law, and gives it the program on its input tape. The nest follows the law's rules (the same faults, devices and window). A nested run agrees with the direct run when the result, the output and the instruction count are the same. A nested run costs about 30 nest instructions per program instruction, plus about 8 per byte of image to read the program in;
- results recorded from earlier `aq` runs (`tests/fixtures/aq-recorded/*.json`, written with `AQ_RECORD=1`): a later run must reproduce them;
- negative_control cases: an altered recording, history entry, AQSS byte or patch is refused.

Comparisons with things outside softspace (the RV32 reference simulator, JavaScript's IEEE arithmetic, a BigInt reference, the host's printf, llvm-objcopy) are in the original tests, which are kept as they were and run only with `npm run test:all` (`npm test` runs every other test, through `scripts/run-tests.mjs`), and in `scripts/crosscheck/`. Neither can fail `npm test`. When one disagrees with a softspace result, the cause is found by a run, and the softspace side is not changed to match.

## open

- **The native law runs on a host.** This specifies and checks a fixed law; it does not show a physical substrate running it.
- **Eq. 21 is checked on executed traces, not proved for all states.** A symbolic or SAT equivalence of one compiled cycle against the IR's cycle function would close this.
- **Native-law scope gaps:** UART input, accesses that cross a word boundary, and RAM beyond the window are not modelled.
- **GFIR exists only for declared linear regions.** Extracting the linear model from ordinary code is not implemented.
- **Not implemented:**
  - noncommutative (word) series and their Hankel rank;
  - the spectral kernel of eq. 39;
  - the trace-log cycle identity (GenFun eq. 32);
  - the INV-020 restricted decision procedure;
  - the Ars scale-family count (Closure eq. 44).
- **Duplication:** `monad_cup.c` keeps its own C versions of the overlapping constructions.
- **Native IR gaps:**
  - **Not supported:** floating point, vectors, i128, varargs, indirect calls, constant expressions as operands, and pointers inside printed global initializers.
  - **Hidden fixtures:** the Rust fixture is built for the host target; this rustc has no riscv32 `core` library.
  - **The two primitives can be built from lifts, but only at Θ(state) work per step** (the universal lift machine). The cheap word law still needs a substrate whose routing depends on data. Lifts are counted per word, not per cell.
  - **Lift machine gaps:**
    - not supported: `switch`, memset/memcpy with a run-time length, and memmove with overlap where the destination is above the source;
    - one lift of program work per step (a wider instruction would spread the fixed cost);
    - the history and program stores are read whole every step.
  - **Calls in the word law keep every frame:** Bennett mode for pure calls is not in the word law.
  - **History policy:** loop-carried registers are saved on every iteration. Pebbling and recognizing invertible updates (x += c needs no save) would reduce the history.
