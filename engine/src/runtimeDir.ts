// Authored by: @greebledmind
/**
 * resolveRuntimeDir, the same as in src/localServer.ts, in a module of its own: the compiler needs only this,
 * and importing src/localServer.ts loads node:http (and with it undici, about 17 ms) on every `aq` command.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export function resolveRuntimeDir(override?: string): string {
  const envOverride = override ?? process.env.AQUARIUS_RUNTIME_DIR;
  if (envOverride) return resolve(envOverride);
  const candidates = [
    resolve(__dirname, "..", "runtime"), // integrated or installed package: engine/src -> engine/runtime
    resolve(__dirname, "..", "..", "runtime"), // release tarball nested layout fallback
    resolve(
      __dirname,
      "..",
      "..",
      "..",
      "..",
      "worktrees",
      "aquarius-engine",
      "aquarius",
      "engine",
      "runtime"
    ), // lanes/distribute-bench/engine-overlay/src
    resolve(
      __dirname,
      "..",
      "..",
      "..",
      "worktrees",
      "aquarius-engine",
      "aquarius",
      "engine",
      "runtime"
    ), // fallback 3-level overlay
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "fixtures", "rv32-ir", "manifest.json"))) {
      return dir;
    }
  }
  return candidates[0];
}
