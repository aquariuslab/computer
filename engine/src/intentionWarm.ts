// Authored by: @greebledmind
/**
 * `aq intention`: start the host program of the pass before the modules of the command load.
 *
 * The host program makes its device and compiles its kernel in about 50 ms. The command's own
 * modules take about as long to load. So the command line is read here first, with only the pass
 * module loaded: when a pass will be asked, the host program starts now and is ready when the
 * first pass is asked. This is a start in advance and no decision: the command decides again when
 * it has parsed its specification, and a host program that is not asked ends with the command.
 */
import { readFileSync } from 'node:fs';
import { warmPassHost } from './affinePass.ts';

/** The options of `aq intention` that take a value. */
const WITH_VALUE = new Set(['--pass-backend', '--memory', '--law', '--kernel-shapes', '-e']);
/** A statement that the pass decides, or searches for: the first word of a line. */
const FOR_THE_PASS = /^[ \t]*(intention|evolution|family|investigate)\b/m;

/** Whether the command line asks for a specification that the pass will get a request from. */
export function intentionUsesPass(args: readonly string[]): boolean {
  if (args.length === 0) return false;
  let text: string | undefined;
  let file: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--no-pass' || a === '--check' || a === '--help' || a === 'help') return false;
    if (a === '--pass-backend' && args[i + 1] === 'reference') return false;
    if (a === '--serve') return true;
    if (a === '-e') text = args[i + 1];
    if (WITH_VALUE.has(a)) i++;
    else if (!a.startsWith('-')) file ??= a;
  }
  if (text === undefined && file !== undefined) {
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return false;
    }
  }
  return text !== undefined && FOR_THE_PASS.test(text);
}

/** Start the host program of the pass now, when the command will ask a pass and the machine has the program. */
export function warmForIntention(args: readonly string[]): boolean {
  return intentionUsesPass(args) && warmPassHost();
}
