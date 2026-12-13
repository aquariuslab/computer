// Authored by: @greebledmind
/**
 * The operations of tests/fixtures/float/batch-N.c, as generated: inputs only. Their results
 * are what `aq` records; this list lets the cross-check compare those records with JavaScript.
 * Regenerate the fixtures with: node --experimental-strip-types scripts/crosscheck/floatFixtures.ts
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLOAT_ENGINE, harness, makeOps, rng, type Op } from './floatOps.ts';

export const FLOAT_BATCHES = 3;
const BATCH = 240;

function allBatches(): Op[][] {
  const all = makeOps(0, 1);
  const r = rng(777);
  const ops = [...new Map(all.map((o) => [`${o.code}`, o])).values()]; // one of each operation first
  while (ops.length < FLOAT_BATCHES * BATCH) ops.push(all[r() % all.length]);
  return Array.from({ length: FLOAT_BATCHES }, (_, k) => ops.slice(k * BATCH, (k + 1) * BATCH));
}

export function floatBatchOps(k: number): Op[] {
  return allBatches()[k];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  allBatches().forEach((ops, k) => writeFileSync(join(FLOAT_ENGINE, `tests/fixtures/float/batch-${k}.c`), harness(ops, false)));
  // the one-of-each list, small enough to run nested
  const one = [...new Map(makeOps(0, 1).map((o) => [`${o.code}`, o])).values()];
  writeFileSync(join(FLOAT_ENGINE, 'tests/fixtures/float/one-of-each.c'), harness(one, false));
  console.log('wrote', FLOAT_BATCHES, 'batches and one-of-each');
}
