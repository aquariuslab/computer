<!-- Authored by: @greebledmind -->
# cross-checks (not part of `npm test`)

The test suite takes its evidence from softspace runs through the aquarius binary
(`bin/aquarius.js`, `aq`): exit status, exact rewind, direct and nested runs that agree,
programs that check laws on themselves, negative_control cases, and results recorded from earlier
`aq` runs (`tests/fixtures/aq-recorded`, written with `AQ_RECORD=1`). See `tests/aq.ts`.

The files here compare softspace with things outside it: computer's RV32 reference
simulator, JavaScript's IEEE arithmetic, an exact BigInt reference for the math functions,
the host's printf, llvm-objcopy's image and the C substrate's containers. They cannot fail
the suite. When one disagrees with a softspace result, the cause is found by a run; the
softspace side is not changed to match.

Run one with:

    node --test --experimental-strip-types scripts/crosscheck/<name>.crosscheck.ts

| file | compares |
|---|---|
| `softspace-float.crosscheck.ts` | recorded float results and a host build against JavaScript IEEE arithmetic |
| `softspace-math.crosscheck.ts` | recorded math results and a host build against a 1300-bit BigInt reference |
| `softspace-libc.crosscheck.ts` | recorded printf output against the host's printf |
| `softspace-run.crosscheck.ts` | stage A runs against the RV32 reference simulator and BigInt arithmetic |
| `softspace-link.crosscheck.ts` | the linker's vaults in process; llvm-objcopy's image; the C substrate's AQSS |
| `rv32-word-law.crosscheck.ts` | stage B in lockstep with the RV32 reference; the reference decoder; MapMemory |
| `compile-program-stage.crosscheck.ts` | program stage results against JavaScript arithmetic |

`floatFixtures.ts` and `mathOps.ts` (run directly) regenerate `tests/fixtures/float` and
`tests/fixtures/math` from their seeds.
