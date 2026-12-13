// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { findToolchain } from '../src/softspaceRun.js';
import { ENGINE, assertExactOnParticle, softspaceRun } from './aq.js';

// Part 2 of the roadmap: reversible allocation and release (Principia §8.2, eq. 17) with a
// coalescing interval free list (aquarius-ramblings canon v2, invariant 5), from reserved
// capacity above the program's first window (runtime/softspace/libc/softspace_alloc.c). Every
// run goes through `aq`. Evidence: the status each program computes from its own checks
// (softspace_pool_check walks the pool on itself), the pool's counters read at the boundary, and
// the exact rewind.

const clang = findToolchain().clang;
const FIX = join(ENGINE, 'tests/fixtures/alloc');
const FIRST_WINDOW = 0x15000; // image, stack, its top page and the egress payload
type Pool = { activeCells: number; peakActiveCells: number; allocations: number; releases: number; activatedBytes: number; reservedBytes: number; fragments: number };

describe('reversible allocation and release, run through aq', { skip: !clang && 'no riscv32 clang' }, () => {
  it('1,000 allocate-and-release pairs of 64 bytes: the same block every time, one active at the peak, the pool partitioned after every step, one free interval and no leak at the end', () => {
    const r = softspaceRun([join(FIX, 'pairs.c')]);
    assert.equal(r.status, 0, r.text);
    assertExactOnParticle(r, 'pairs');
    const p = r.ledger.pool as Pool;
    assert.deepEqual([p.allocations, p.releases, p.peakActiveCells, p.activeCells, p.fragments], [1000, 1000, 1, 0, 1]);
  });

  it('a program that needs more than its first window runs to completion by allocation from the reserve', () => {
    const r = softspaceRun([join(FIX, 'grow.c')]);
    assert.equal(r.status, 0, 'the sum is right and every free byte is blank again');
    assertExactOnParticle(r, 'grow');
    const p = r.ledger.pool as Pool;
    assert.ok(p.activatedBytes > FIRST_WINDOW, `${p.activatedBytes} bytes of the reserve reached, more than the first window of ${FIRST_WINDOW}`);
    assert.ok(p.activatedBytes <= p.reservedBytes);
    assert.deepEqual([p.peakActiveCells, p.activeCells, p.fragments], [48, 0, 1]);
  });

  it('negative_control: a block written after its release is not blank, and the next allocation ends the run (status 125); a release of a block that is not allocated ends it (status 124)', () => {
    const uaf = softspaceRun([join(FIX, 'use_after_free.c')]);
    assert.equal(uaf.status, 125);
    assertExactOnParticle(uaf, 'use_after_free');
    const df = softspaceRun([join(FIX, 'double_free.c')]);
    assert.equal(df.status, 124);
    assertExactOnParticle(df, 'double_free');
  });

  it('the JavaScript law gives the same run: status, instruction count and pool', () => {
    const n = softspaceRun([join(FIX, 'use_after_free.c')]);
    const w = softspaceRun([join(FIX, 'use_after_free.c')], { law: 'word' });
    assert.equal(w.status, n.status);
    assert.equal(w.ledger.instructions, n.ledger.instructions);
    assert.deepEqual(w.ledger.pool, n.ledger.pool);
    assertExactOnParticle(w, 'use_after_free (word law)');
  });

  it('nested: without a reserve the pool uses its static arena, and the nest runs the program as the direct run does', () => {
    // the direct run (with a reserve) and the nested one (static arena) give the same status
    const nested = softspaceRun([join(FIX, 'double_free.c')], { nested: true });
    assert.equal(nested.status, 124);
    assert.ok(nested.ledger.rewind.exact);
  });
});
