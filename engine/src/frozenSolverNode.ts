// frozenSolverNode.ts — reads the frozen solver's two files from this tree (node only)

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FROZEN_CHECKPOINT_BYTES, FROZEN_CHECKPOINT_SHA256, FrozenSolver } from './frozenSolver.js';

/** engine/assets, from engine/dist, engine/src, or engine/dist-tests/src. */
export function frozenAssetsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const oneUp = join(here, '..', 'assets');
  if (existsSync(join(oneUp, FROZEN_CHECKPOINT_FILE))) return oneUp;
  const twoUp = join(here, '..', '..', 'assets');
  if (existsSync(join(twoUp, FROZEN_CHECKPOINT_FILE))) return twoUp;
  return oneUp;
}

export const FROZEN_WASM_FILE = 'softspace_frozen_solver.wasm';
export const FROZEN_CHECKPOINT_FILE = 'neonmath_softspace2.n4ss';

/**
 * The frozen solver over the checkpoint in engine/assets. The checkpoint must be the staged one,
 * byte for byte: its SHA-256 is compared before a single carrier is decoded.
 */
export function loadFrozenSolver(dir: string = frozenAssetsDir()): FrozenSolver {
  const wasmPath = join(dir, FROZEN_WASM_FILE);
  const ckptPath = join(dir, FROZEN_CHECKPOINT_FILE);
  if (!existsSync(wasmPath) || !existsSync(ckptPath)) throw new Error(`the frozen solver's files are not in ${dir}`);
  const checkpoint = new Uint8Array(readFileSync(ckptPath));
  if (checkpoint.length !== FROZEN_CHECKPOINT_BYTES || createHash('sha256').update(checkpoint).digest('hex') !== FROZEN_CHECKPOINT_SHA256) {
    throw new Error('the checkpoint in engine/assets is altered: it is not the staged NeonMath-Softspace2 image');
  }
  return FrozenSolver.create(new Uint8Array(readFileSync(wasmPath)), checkpoint);
}
