// Authored by: @greebledmind
/**
 * `node src/rv32LinkCli.ts OUT.bin OUT.json IN.o...`: the native linker (src/softspaceLink.ts)
 * as a build step (used by tests/fixtures/native-ir/build.sh). Writes the linked image, read
 * out through the boundary ring, and the symbol offsets.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { linkInVaults, symbolOffsets } from './softspaceLink.ts';

const [out, json, ...inputs] = process.argv.slice(2);
if (!out || !json || !inputs.length) {
  process.stderr.write('usage: rv32LinkCli.ts OUT.bin OUT.json IN.o...\n');
  process.exit(2);
}
const link = linkInVaults(inputs.map((f) => ({ name: basename(f), bytes: new Uint8Array(readFileSync(f)) })));
writeFileSync(out, link.load().bytes);
writeFileSync(json, `${JSON.stringify(symbolOffsets(link), null, 2)}\n`);
