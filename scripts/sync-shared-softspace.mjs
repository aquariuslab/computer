#!/usr/bin/env node
/**
 * Shared pure-softspace runtime deduplication & SHA-256 sync verifier.
 *
 * Checks (`--check`) or syncs (`--apply`) canonical pure-softspace browser/WASM
 * artifacts between `aquarius-computer` (source of truth) and `aquarius-website`
 * using zero external dependencies and relative CLI paths.
 *
 * Usage:
 *   node scripts/sync-shared-softspace.mjs --check [--computer <dir>] [--website <dir>] [--only <ids>] [--json]
 *   node scripts/sync-shared-softspace.mjs --apply [--computer <dir>] [--website <dir>] [--only <ids>] [--json]
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_COMPUTER_ROOT = resolve(SCRIPT_DIR, '..');
const DEFAULT_WEBSITE_ROOT = resolve(DEFAULT_COMPUTER_ROOT, '..', 'aquarius-website');

/**
 * Canonical shared pure-softspace manifest between `aquarius-computer` and `aquarius-website`.
 * Entries with `optional: true` are checked/synced whenever present in the source repository
 * and cleanly reported as `optional_absent` if not yet built/emitted.
 */
export const SHARED_SOFTSPACE_MANIFEST = Object.freeze([
  Object.freeze({
    id: 'webgpuStackedExecutor.ts',
    sourceCandidates: ['engine/runtime/src/browser/webgpuStackedExecutor.ts'],
    targetPath: 'computer/src/client/runtime/engine/webgpuStackedExecutor.ts',
    optional: false,
  }),
  Object.freeze({
    id: 'webgpuRv32Driver.ts',
    sourceCandidates: ['engine/runtime/src/browser/webgpuRv32Driver.ts'],
    targetPath: 'computer/src/client/runtime/engine/webgpuRv32Driver.ts',
    optional: false,
  }),
  Object.freeze({
    id: 'softspaceCoreWasm.ts',
    sourceCandidates: [
      'engine/runtime/src/browser/softspaceCoreWasm.ts',
      'engine/src/softspaceCoreWasm.ts',
    ],
    targetPath: 'computer/src/client/runtime/engine/softspaceCoreWasm.ts',
    optional: true,
  }),
  Object.freeze({
    id: 'softspace_core.wasm',
    sourceCandidates: ['app/web/space/softspace_core.wasm'],
    targetPath: 'computer/public/space/softspace_core.wasm',
    optional: true,
  }),
  Object.freeze({
    id: 'softspace_optics.wasm',
    sourceCandidates: ['app/web/space/softspace_optics.wasm'],
    targetPath: 'computer/public/space/softspace_optics.wasm',
    optional: false,
  }),
]);

/** Compute hex SHA-256 digest and byte length of a file on disk. */
export function sha256File(filePath) {
  const bytes = readFileSync(filePath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { sha256, bytes: bytes.byteLength };
}

function resolveSourceCandidate(computerRoot, candidates) {
  for (const rel of candidates) {
    const abs = resolve(computerRoot, rel);
    if (existsSync(abs)) return { rel, abs };
  }
  return { rel: candidates[0], abs: resolve(computerRoot, candidates[0]) };
}

/**
 * Check or apply canonical shared softspace files between `computerRoot` and `websiteRoot`.
 * Returns a structured report with affirmative metrology (`match`, `synced`, `state_mismatch`,
 * `missing_target`, `optional_absent`, `source_missing`).
 */
export function syncSharedSoftspace(options = {}) {
  const mode = options.mode === 'apply' ? 'apply' : 'check';
  const computerRoot = resolve(options.computerRoot ?? DEFAULT_COMPUTER_ROOT);
  const websiteRoot = resolve(options.websiteRoot ?? DEFAULT_WEBSITE_ROOT);
  const onlySet =
    options.only && options.only.length > 0 ? new Set(options.only) : null;

  const selected = onlySet
    ? SHARED_SOFTSPACE_MANIFEST.filter((e) => onlySet.has(e.id))
    : SHARED_SOFTSPACE_MANIFEST;

  if (onlySet && selected.length === 0) {
    throw new Error(`--only matched no known manifest entries: ${[...onlySet].join(', ')}`);
  }

  const entries = [];
  let allClean = true;

  for (const item of selected) {
    const src = resolveSourceCandidate(computerRoot, item.sourceCandidates);
    const dstAbs = resolve(websiteRoot, item.targetPath);
    const srcExists = existsSync(src.abs);
    const dstExists = existsSync(dstAbs);

    if (!srcExists) {
      if (item.optional) {
        entries.push({
          id: item.id,
          status: 'optional_absent',
          optional: true,
          sourceRel: src.rel,
          targetRel: item.targetPath,
          sourceSha256: null,
          targetSha256: dstExists ? sha256File(dstAbs).sha256 : null,
          bytes: 0,
        });
      } else {
        allClean = false;
        entries.push({
          id: item.id,
          status: 'source_missing',
          optional: false,
          sourceRel: src.rel,
          targetRel: item.targetPath,
          sourceSha256: null,
          targetSha256: dstExists ? sha256File(dstAbs).sha256 : null,
          bytes: 0,
        });
      }
      continue;
    }

    const srcHash = sha256File(src.abs);
    let dstHash = dstExists ? sha256File(dstAbs) : null;

    if (dstHash && dstHash.sha256 === srcHash.sha256) {
      entries.push({
        id: item.id,
        status: 'match',
        optional: item.optional,
        sourceRel: src.rel,
        targetRel: item.targetPath,
        sourceSha256: srcHash.sha256,
        targetSha256: dstHash.sha256,
        bytes: srcHash.bytes,
      });
      continue;
    }

    if (mode === 'apply') {
      mkdirSync(dirname(dstAbs), { recursive: true });
      copyFileSync(src.abs, dstAbs);
      dstHash = sha256File(dstAbs);
      const verified = dstHash.sha256 === srcHash.sha256;
      if (!verified) allClean = false;
      entries.push({
        id: item.id,
        status: verified ? 'synced' : 'state_mismatch',
        optional: item.optional,
        sourceRel: src.rel,
        targetRel: item.targetPath,
        sourceSha256: srcHash.sha256,
        targetSha256: dstHash.sha256,
        bytes: srcHash.bytes,
      });
    } else {
      allClean = false;
      entries.push({
        id: item.id,
        status: dstHash ? 'state_mismatch' : 'missing_target',
        optional: item.optional,
        sourceRel: src.rel,
        targetRel: item.targetPath,
        sourceSha256: srcHash.sha256,
        targetSha256: dstHash ? dstHash.sha256 : null,
        bytes: srcHash.bytes,
      });
    }
  }

  return {
    schema: 'softspace.shared-sync.v1',
    mode,
    allClean,
    computerRel: relative(process.cwd(), computerRoot) || '.',
    websiteRel: relative(process.cwd(), websiteRoot) || '.',
    checkedCount: entries.length,
    matchedCount: entries.filter((e) => e.status === 'match' || e.status === 'synced').length,
    mismatchedCount: entries.filter(
      (e) =>
        e.status === 'state_mismatch' ||
        e.status === 'missing_target' ||
        e.status === 'source_missing'
    ).length,
    optionalAbsentCount: entries.filter((e) => e.status === 'optional_absent').length,
    entries,
  };
}

function parseCliArgs(argv) {
  const opts = {
    mode: 'check',
    computerRoot: DEFAULT_COMPUTER_ROOT,
    websiteRoot: DEFAULT_WEBSITE_ROOT,
    only: [],
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check') {
      opts.mode = 'check';
    } else if (arg === '--apply') {
      opts.mode = 'apply';
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--computer' || arg === '--source') {
      const next = argv[++i];
      if (!next) throw new Error(`${arg} requires a directory path`);
      opts.computerRoot = resolve(process.cwd(), next);
    } else if (arg === '--website' || arg === '--target') {
      const next = argv[++i];
      if (!next) throw new Error(`${arg} requires a directory path`);
      opts.websiteRoot = resolve(process.cwd(), next);
    } else if (arg === '--only') {
      const next = argv[++i];
      if (!next) throw new Error('--only requires a comma-separated list of entry ids');
      opts.only.push(
        ...next
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function printHumanReport(rep) {
  console.log(
    `[softspace-sync] mode=${rep.mode} clean=${rep.allClean} matched=${rep.matchedCount}/${rep.checkedCount} optional_absent=${rep.optionalAbsentCount} mismatched=${rep.mismatchedCount}`
  );
  for (const e of rep.entries) {
    const srcShort = e.sourceSha256 ? e.sourceSha256.slice(0, 12) : 'none';
    const dstShort = e.targetSha256 ? e.targetSha256.slice(0, 12) : 'none';
    console.log(
      `  - ${e.id.padEnd(26)} ${e.status.padEnd(15)} src=${srcShort} dst=${dstShort} (${e.bytes} B)`
    );
  }
}

function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[softspace-sync] error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  if (opts.help) {
    console.log(
      [
        'Usage: node scripts/sync-shared-softspace.mjs [--check | --apply] [options]',
        '',
        'Options:',
        '  --check               Verify SHA-256 parity without modifying files (default)',
        '  --apply               Sync canonical files from aquarius-computer to aquarius-website',
        '  --computer <dir>      Path to aquarius-computer root (default: .. relative to script)',
        '  --website <dir>       Path to aquarius-website root (default: ../aquarius-website)',
        '  --only <id1,id2,...>  Restrict check/sync to named manifest entries',
        '  --json                Emit machine-readable JSON report',
        '  -h, --help            Show this help message',
      ].join('\n')
    );
    process.exit(0);
  }

  const report = syncSharedSoftspace(opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printHumanReport(report);
  }
  process.exit(report.allClean ? 0 : 1);
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isEntrypoint) {
  main();
}
