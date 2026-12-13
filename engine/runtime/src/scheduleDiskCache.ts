// Authored by: @greebledmind
/**
 * Keeps compiled RV32 schedules on disk between aq commands (Node only).
 *
 * The key is the netlist's own SHA-256 values (from its manifest) together with the text of the
 * schedule compiler, so a different netlist or a changed compiler compiles again. A file that cannot
 * be read, or that was written for another key, is compiled again and replaced. AQ_SCHEDULE_CACHE=0
 * turns the store off; AQ_SCHEDULE_CACHE=<dir> chooses the directory.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deserialize, serialize } from "node:v8";
import {
  setContractedScheduleStore,
  type CompiledContractedRv32Schedule,
  type IrScheduleInput,
} from "./composedSchedule.ts";

const FORMAT = "aquarius.rv32-contracted-schedule-store.v1";

let compilerHash: string | null = null;
function compilerText(): string {
  if (compilerHash === null) {
    let text = "";
    for (const ext of [".ts", ".js"]) {
      try {
        text = readFileSync(fileURLToPath(new URL(`./composedSchedule${ext}`, import.meta.url)), "utf8");
        break;
      } catch {
        // the other extension
      }
    }
    compilerHash = createHash("sha256").update(text).digest("hex");
  }
  return compilerHash;
}

function keyOf(ir: IrScheduleInput): string | null {
  const m = (ir as { manifest?: { blobs?: Record<string, { sha256?: string }>; levels_sha256?: string } }).manifest;
  if (!m?.blobs || !m.levels_sha256) return null; // an IR without hashes is not stored
  const h = createHash("sha256").update(FORMAT).update(compilerText()).update(m.levels_sha256);
  for (const name of Object.keys(m.blobs).sort()) h.update(name).update(String(m.blobs[name]?.sha256));
  return h.digest("hex");
}

export function installScheduleDiskCache(): void {
  const setting = process.env.AQ_SCHEDULE_CACHE;
  if (setting === "0") return;
  const dir = setting && setting !== "1" ? setting : join(os.tmpdir(), "aquarius-schedule-cache");
  const fileOf = (key: string) => join(dir, `${key}.bin`);
  setContractedScheduleStore({
    get(ir) {
      const key = keyOf(ir);
      if (!key) return null;
      try {
        const t0 = performance.now();
        const v = deserialize(readFileSync(fileOf(key))) as { format: string; key: string; compiled: CompiledContractedRv32Schedule };
        if (v?.format !== FORMAT || v.key !== key || v.compiled?.schema !== "aquarius.rv32-contracted-schedule.v1") return null;
        // the time this command spent on the schedule is the load, not the original compile
        return { ...v.compiled, setupCompileMs: Number((performance.now() - t0).toFixed(3)) };
      } catch {
        return null;
      }
    },
    set(ir, compiled) {
      const key = keyOf(ir);
      if (!key) return;
      try {
        mkdirSync(dir, { recursive: true });
        const tmp = `${fileOf(key)}.${process.pid}.tmp`;
        writeFileSync(tmp, serialize({ format: FORMAT, key, compiled }));
        renameSync(tmp, fileOf(key));
      } catch {
        // a store that cannot be written changes nothing: the next command compiles again
      }
    },
  });
}

installScheduleDiskCache();
