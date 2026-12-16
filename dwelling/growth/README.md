# crystalline growth: the capsule contract

A capsule is one law, written so that it can enter the crystal lattice and be composed there.
`dwelling/crystalline-growth.mjs` verifies every capsule on silicon, grafts it through
`crystallizeWorkshopTurn` and seals the cycle. A capsule that misses any point below is refused.

## files

| file | holds |
|---|---|
| `capsules/<id>.kernel.c` | the law: types, library entry points, `selfcheck`, `port`. No `main`. This is what the crystal seals. |
| `capsules/<id>.harness.c` | `int main(void)`: the behavioural proof, compiled after the kernel in one translation unit. |
| `capsules/<id>.contract.json` | identity, law text, signatures, provenance, bridges. |

## kernel

1. **One prefix.** Every file-scope identifier (function, type, struct tag, enum constant, macro,
   table) begins with the capsule's prefix: `hkm_` and `HKM_` for prefix `hkm`. Two kernels with
   different prefixes fuse into one translation unit with no collision.
2. **Standard C11 only.** It compiles alone and fused under `-O3 -std=c11 -Wall -Wextra -Werror`
   with Apple clang, gcc and Linux clang. Allowed headers are any of `stdint.h stddef.h stdbool.h stdlib.h
   string.h stdio.h math.h assert.h float.h limits.h inttypes.h`. No `M_PI` (define `<PX>_PI`),
   no pragma, no attribute, no inline assembly, no I/O, no allocation that outlives a call.
3. **Library entry points take instance data.** The caller hands the instance in plain arrays and
   scalars and receives the result in caller-owned memory. A composed program and an examiner call
   these with instances the capsule has never seen.
4. **`int <px>_selfcheck(void)`** runs the law on built-in instances and returns `0` when every
   invariant holds, or a positive code naming the first one that does not. Under 50 ms, no I/O.
5. **`int <px>_port(const double *x, int n, double *y, int m)`** is the composition port. It reads an
   excitation of `n >= 1` finite doubles, derives one instance of the capsule's own problem from it,
   runs the law, checks the law's invariant on that instance, writes `k = min(m, K)` finite values
   with `|y[i]| <= 1e9` and returns `k >= 1`. It returns `-1` on a bad argument and `-2` when the
   invariant does not hold. Same input, same output, on every platform: the values written come
   from integer or exactly reproducible arithmetic, or are rounded to a grid coarser than the
   floating-point differences between compilers.
6. **Internal helpers are `static` and used.** Public entry points are external.
7. **Size.** Aim for 9 kB; 12.5 kB is refused. The crystal carries every byte, and every byte is
   unpacked on every cold start.

## harness

1. Quantitative assertions against an oracle written in the harness itself (exhaustive search,
   a closed form, an exact integer identity), over seeded instances the kernel does not contain.
2. At least one `negative_control`: an `altered` instance, certificate or state that must be refused.
3. `<px>_selfcheck() == 0`, and the port on at least two excitations: `k >= 1`, finite output,
   and equal output for equal input.
4. One line of measured figures ending in `PASS`, exit `0`, under one second on an M1.
5. Tolerances leave room for fused-multiply-add differences between compilers; equality is asserted
   only on integer results.

## contract.json

```json
{
  "id": "c83-hall-konig-bipartite-matching",
  "prefix": "hkm",
  "cycle": 83,
  "stratum": 7,
  "domain": "combinatorial-constraint",
  "title": "Hall Bipartite Matching, Konig Cover and Violator Witness",
  "lawLine": "A matching is as large as its cover.",
  "opticalLaw": "One or two complete sentences on how the law couples to geometry or radiometry.",
  "ioSignature": "int hkm_solve(int nl, int nr, const int *adj_off, const int *adj, hkm_result *out)",
  "invariants": ["complete clauses, at most six"],
  "selfcheck": "hkm_selfcheck",
  "port": "hkm_port",
  "portMeaning": "what the port derives from x and what y holds",
  "organ": { "name": "dense-solver", "commit": "4946f39", "read": ["src/reason_hall.c"], "licence": "MIT" },
  "dependsOn": [],
  "bridges": [{ "facet": "op_existing_operator_id", "sharedInvariant": "...", "transferLaw": "..." }]
}
```

- `lawLine` is the law as it can be said on the glass: one complete sentence of at most 42 characters.
- `title` is unique among all pathways in its first 48 characters.
- `organ` names the staged organ the law was distilled from, the commit that was read and the files
  read. The kernel is written for this contract; it is not a copy of organ source. `null` for a law
  that comes from no organ.
- `dependsOn` lists capsule ids whose kernels are placed before this one in the translation unit
  (a bridge capsule calls their entry points).
- `bridges` name operators already in the crystal. Each becomes an explicit twinning plane whose
  shared invariant this capsule's harness asserts in compiled code.
