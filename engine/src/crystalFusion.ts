// crystalFusion.ts — namespace isolation and fusion of sealed C11 kernels into one translation unit
//
// A settled chain of operators becomes one program only if their kernels can stand in one
// translation unit. Two things are done here, both on the source text alone (no compiler, no node
// import, so the same code runs in the worker, the browser and the local computer):
//
//   scan      A C tokenizer and a file-scope declaration reader name everything a kernel defines:
//             functions, typedef names, struct/union/enum tags, enumerators, objects and macros.
//   isolate   Every token of a kernel that equals one of its own file-scope names is rewritten with
//             a namespace prefix. All occurrences move together, so the kernel means what it meant,
//             and two kernels that both define `rotl32` no longer meet.
//   fuse      Includes are hoisted and united, feature-test macros are hoisted above them, each
//             kernel body follows under its namespace, and a `main` is written that calls what the
//             chain calls for: every capsule `selfcheck`, the excitation carried from port to port,
//             and a reference to every function of an isolated kernel so that none stands unused
//             under `-Wall -Wextra -Werror`.
//
// A growth capsule (dwelling/growth/README.md) already keeps one prefix on every file-scope name and
// is fused as written; its entry points keep the names its contract states.

export type CTokenKind = 'id' | 'num' | 'str' | 'chr' | 'punct' | 'ws' | 'comment' | 'include' | 'hash';

export interface CToken {
  k: CTokenKind;
  t: string;
  /** Inside a preprocessor directive (from its `#` to the end of its logical line). */
  pp: boolean;
}

const ID_START = /[A-Za-z_]/;
const ID_PART = /[A-Za-z0-9_]/;

/** Tokenizes C source. Concatenating the token texts gives the source back, byte for byte. */
export function tokenizeC(src: string): CToken[] {
  const out: CToken[] = [];
  const n = src.length;
  let i = 0;
  let pp = false;
  let lineStart = true;
  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      out.push({ k: 'ws', t: c, pp });
      pp = false;
      lineStart = true;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') {
      let j = i + 1;
      while (j < n && (src[j] === ' ' || src[j] === '\t' || src[j] === '\r' || src[j] === '\f' || src[j] === '\v')) j++;
      out.push({ k: 'ws', t: src.slice(i, j), pp });
      i = j;
      continue;
    }
    if (c === '\\' && src[i + 1] === '\n') {
      out.push({ k: 'ws', t: '\\\n', pp });
      i += 2;
      continue;
    }
    if (c === '\\' && src[i + 1] === '\r' && src[i + 2] === '\n') {
      out.push({ k: 'ws', t: '\\\r\n', pp });
      i += 3;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const j = end < 0 ? n : end + 2;
      out.push({ k: 'comment', t: src.slice(i, j), pp });
      i = j;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      let j = i + 2;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\' && src[j + 1] === '\n') j++;
        j++;
      }
      out.push({ k: 'comment', t: src.slice(i, j), pp });
      i = j;
      continue;
    }
    if (c === '#' && lineStart) {
      // directive: `#`, optional blanks, name
      let j = i + 1;
      while (j < n && (src[j] === ' ' || src[j] === '\t')) j++;
      let e = j;
      while (e < n && ID_PART.test(src[e])) e++;
      const name = src.slice(j, e);
      if (name === 'include' || name === 'include_next') {
        let end = e;
        while (end < n && src[end] !== '\n') end++;
        out.push({ k: 'include', t: src.slice(i, end), pp: true });
        i = end;
        lineStart = false;
        pp = true;
        continue;
      }
      out.push({ k: 'hash', t: src.slice(i, e), pp: true });
      i = e;
      pp = true;
      lineStart = false;
      continue;
    }
    lineStart = false;
    if (c === '"' || (c === 'L' || c === 'u' || c === 'U') && (src[i + 1] === '"' || (src[i + 1] === '8' && src[i + 2] === '"'))) {
      let j = src.indexOf('"', i) + 1;
      while (j < n && src[j] !== '"') {
        if (src[j] === '\\') j++;
        if (src[j] === '\n') break;
        j++;
      }
      j = Math.min(n, j + 1);
      out.push({ k: 'str', t: src.slice(i, j), pp });
      i = j;
      continue;
    }
    if (c === "'" || ((c === 'L' || c === 'u' || c === 'U') && src[i + 1] === "'")) {
      let j = src.indexOf("'", i) + 1;
      while (j < n && src[j] !== "'") {
        if (src[j] === '\\') j++;
        if (src[j] === '\n') break;
        j++;
      }
      j = Math.min(n, j + 1);
      out.push({ k: 'chr', t: src.slice(i, j), pp });
      i = j;
      continue;
    }
    if (ID_START.test(c)) {
      let j = i + 1;
      while (j < n && ID_PART.test(src[j])) j++;
      out.push({ k: 'id', t: src.slice(i, j), pp });
      i = j;
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i + 1;
      while (j < n) {
        const d = src[j];
        if (ID_PART.test(d) || d === '.') j++;
        else if ((d === '+' || d === '-') && /[eEpP]/.test(src[j - 1])) j++;
        else break;
      }
      out.push({ k: 'num', t: src.slice(i, j), pp });
      i = j;
      continue;
    }
    out.push({ k: 'punct', t: c, pp });
    i++;
  }
  return out;
}

export interface CFileScope {
  /** Functions with a body. */
  functions: string[];
  typedefs: string[];
  tags: string[];
  enumerators: string[];
  /** File-scope objects that are defined here (not `extern` declarations). */
  objects: string[];
  macros: string[];
  /** Feature-test and reserved macros (`_POSIX_C_SOURCE`, `NDEBUG`): never renamed, hoisted. */
  reservedMacros: string[];
  /** Functions declared but not defined here. */
  prototypes: string[];
  includes: string[];
  hasMain: boolean;
}

const C_KEYWORDS = new Set([
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extern', 'float', 'for', 'goto',
  'if', 'inline', 'int', 'long', 'register', 'restrict', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch',
  'typedef', 'union', 'unsigned', 'void', 'volatile', 'while', '_Alignas', '_Alignof', '_Atomic', '_Bool', '_Complex', '_Generic',
  '_Imaginary', '_Noreturn', '_Static_assert', '_Thread_local',
]);

const isReservedMacro = (name: string): boolean => /^_[A-Z_]/.test(name) || name === 'NDEBUG';

/** Index of the token that closes the group opened at `open` (same nesting), or the last index. */
function closeOf(code: readonly CToken[], open: number): number {
  const o = code[open].t;
  const c = o === '(' ? ')' : o === '[' ? ']' : '}';
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const t = code[i];
    if (t.k !== 'punct') continue;
    if (t.t === o) depth++;
    else if (t.t === c && --depth === 0) return i;
  }
  return code.length - 1;
}

/** Reads the file scope of a C translation unit: what it defines, declares and includes. */
export function scanCFileScope(src: string, tokens: readonly CToken[] = tokenizeC(src)): CFileScope {
  const fs: CFileScope = { functions: [], typedefs: [], tags: [], enumerators: [], objects: [], macros: [], reservedMacros: [], prototypes: [], includes: [], hasMain: false };
  const add = (list: string[], name: string | undefined): void => {
    if (name && !C_KEYWORDS.has(name) && !list.includes(name)) list.push(name);
  };

  // preprocessor: includes and macro names
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.k === 'include') {
      const m = /#\s*include(?:_next)?\s*(<[^>]+>|"[^"]+")/.exec(t.t);
      if (m && !fs.includes.includes(m[1])) fs.includes.push(m[1]);
    } else if (t.k === 'hash' && /^#\s*define$/.test(t.t)) {
      let j = i + 1;
      while (j < tokens.length && tokens[j].k === 'ws' && tokens[j].t !== '\n') j++;
      if (j < tokens.length && tokens[j].k === 'id') {
        if (isReservedMacro(tokens[j].t)) add(fs.reservedMacros, tokens[j].t);
        else add(fs.macros, tokens[j].t);
      }
    }
  }

  const code = tokens.filter((t) => !t.pp && t.k !== 'ws' && t.k !== 'comment');

  // tags and enumerators at any depth: C has one tag namespace per scope and block scopes are rare
  // in kernels; names are rewritten by token equality, so one set serves the whole unit
  for (let i = 0; i < code.length; i++) {
    const t = code[i];
    if (t.k !== 'id' || (t.t !== 'struct' && t.t !== 'union' && t.t !== 'enum')) continue;
    let j = i + 1;
    if (j < code.length && code[j].k === 'id' && !C_KEYWORDS.has(code[j].t)) {
      add(fs.tags, code[j].t);
      j++;
    }
    if (t.t === 'enum' && j < code.length && code[j].t === '{') {
      const end = closeOf(code, j);
      let expectName = true;
      let depth = 0;
      for (let k = j + 1; k < end; k++) {
        const u = code[k];
        if (u.k === 'punct' && (u.t === '(' || u.t === '[' || u.t === '{')) depth++;
        else if (u.k === 'punct' && (u.t === ')' || u.t === ']' || u.t === '}')) depth--;
        else if (u.k === 'punct' && u.t === ',' && depth === 0) expectName = true;
        else if (expectName && u.k === 'id' && depth === 0) {
          add(fs.enumerators, u.t);
          expectName = false;
        }
      }
    }
  }

  /** Name of one declarator: `(*name)`, the id before a parameter list, or the last id before `[`/`=`. */
  const declaratorName = (d: readonly CToken[]): string | undefined => {
    let stop = d.length;
    let depth = 0;
    for (let i = 0; i < d.length; i++) {
      const u = d[i];
      if (u.k !== 'punct') continue;
      if (u.t === '(') {
        if (depth === 0) {
          // function-pointer or grouped declarator: `( * name ...`
          let k = i + 1;
          let star = false;
          while (k < d.length && d[k].k === 'punct' && d[k].t === '*') { star = true; k++; }
          while (k < d.length && d[k].k === 'id' && (d[k].t === 'const' || d[k].t === 'volatile' || d[k].t === 'restrict')) k++;
          if (star && k < d.length && d[k].k === 'id') return d[k].t;
          // function type or prototype: the id before `(`
          if (i > 0 && d[i - 1].k === 'id' && !C_KEYWORDS.has(d[i - 1].t)) return d[i - 1].t;
        }
        depth++;
      } else if (u.t === ')') depth--;
      else if (depth === 0 && (u.t === '[' || u.t === '=' || u.t === ':')) { stop = i; break; }
    }
    for (let i = stop - 1; i >= 0; i--) {
      const u = d[i];
      if (u.k === 'punct' && u.t === '}') return undefined;
      if (u.k !== 'id') continue;
      if (C_KEYWORDS.has(u.t)) return undefined;
      if (i > 0 && d[i - 1].k === 'id' && (d[i - 1].t === 'struct' || d[i - 1].t === 'union' || d[i - 1].t === 'enum')) return undefined;
      return u.t;
    }
    return undefined;
  };

  /** Splits a declaration at its top-level commas, with brace groups already removed. */
  const splitDeclarators = (d: readonly CToken[]): CToken[][] => {
    const parts: CToken[][] = [[]];
    let depth = 0;
    for (const u of d) {
      if (u.k === 'punct' && (u.t === '(' || u.t === '[')) depth++;
      else if (u.k === 'punct' && (u.t === ')' || u.t === ']')) depth--;
      if (u.k === 'punct' && u.t === ',' && depth === 0) parts.push([]);
      else parts[parts.length - 1].push(u);
    }
    return parts;
  };

  let i = 0;
  while (i < code.length) {
    // one external declaration: tokens up to `;` at depth 0, or through a function body
    const decl: CToken[] = [];
    let sawAssign = false;
    let isFunctionDef = false;
    let parenDepth = 0;
    while (i < code.length) {
      const t = code[i];
      if (t.k === 'punct' && (t.t === '(' || t.t === '[')) parenDepth++;
      else if (t.k === 'punct' && (t.t === ')' || t.t === ']')) parenDepth--;
      if (t.k === 'punct' && t.t === '{' && parenDepth === 0) {
        const end = closeOf(code, i);
        const prev = decl[decl.length - 1];
        const before = decl[decl.length - 2];
        const typeBody =
          prev !== undefined && prev.k === 'id' &&
          (prev.t === 'struct' || prev.t === 'union' || prev.t === 'enum' ||
            (before !== undefined && before.k === 'id' && (before.t === 'struct' || before.t === 'union' || before.t === 'enum')));
        if (!sawAssign && !typeBody && prev !== undefined && prev.k === 'punct' && prev.t === ')') {
          isFunctionDef = true;
          i = end + 1;
          break;
        }
        // a type body or an initializer: one closed group, kept as a single `}` marker
        decl.push({ k: 'punct', t: '}', pp: false });
        i = end + 1;
        continue;
      }
      if (t.k === 'punct' && t.t === '=' && parenDepth === 0) sawAssign = true;
      if (t.k === 'punct' && t.t === ';' && parenDepth === 0) { i++; break; }
      decl.push(t);
      i++;
    }
    if (decl.length === 0) continue;

    if (isFunctionDef) {
      // the last top-level parameter list, skipping compiler attribute groups
      let closeIdx = decl.length - 1;
      let name: string | undefined;
      while (closeIdx >= 0) {
        let depth = 0;
        let openIdx = -1;
        for (let k = closeIdx; k >= 0; k--) {
          const u = decl[k];
          if (u.k !== 'punct') continue;
          if (u.t === ')') depth++;
          else if (u.t === '(' && --depth === 0) { openIdx = k; break; }
        }
        if (openIdx <= 0) break;
        const cand = decl[openIdx - 1];
        if (cand.k === 'id' && (cand.t === '__attribute__' || cand.t === '__declspec' || cand.t === '_Alignas')) { closeIdx = openIdx - 2; continue; }
        if (cand.k === 'id' && !C_KEYWORDS.has(cand.t)) name = cand.t;
        break;
      }
      if (name === 'main') fs.hasMain = true;
      add(fs.functions, name);
      continue;
    }

    const first = decl[0];
    if (first.k === 'id' && first.t === '_Static_assert') continue;
    if (first.k === 'id' && first.t === 'typedef') {
      for (const part of splitDeclarators(decl.slice(1))) add(fs.typedefs, declaratorName(part));
      continue;
    }
    const isExtern = decl.some((u) => u.k === 'id' && u.t === 'extern');
    for (const part of splitDeclarators(decl)) {
      const name = declaratorName(part);
      if (!name) continue;
      // `name (` at depth 0 with no `(*`: a prototype
      let proto = false;
      for (let k = 0; k + 1 < part.length; k++) {
        if (part[k].k === 'id' && part[k].t === name && part[k + 1].k === 'punct' && part[k + 1].t === '(') { proto = true; break; }
      }
      if (proto) add(fs.prototypes, name);
      else if (!isExtern || part.some((u) => u.k === 'punct' && u.t === '=')) add(fs.objects, name);
    }
  }
  fs.prototypes = fs.prototypes.filter((p) => !fs.functions.includes(p));
  return fs;
}

/** Every name a kernel defines at file scope (the names isolation rewrites). */
export function definedNames(fs: CFileScope): string[] {
  return Array.from(new Set([...fs.functions, ...fs.typedefs, ...fs.tags, ...fs.enumerators, ...fs.objects, ...fs.macros]));
}

export interface IsolatedKernel {
  /** The kernel body under its namespace: no include lines, no reserved macro definitions. */
  body: string;
  includes: string[];
  /** `#define` lines of feature-test macros, to stand above every include of the fused unit. */
  reservedDefines: string[];
  /** original name -> name in the fused unit */
  names: Map<string, string>;
  functions: string[];
  hasMain: boolean;
}

/**
 * Rewrites a kernel so that every file-scope name it defines carries `ns` + `_`. With `ns === ''`
 * the kernel is kept as written (a growth capsule, already under its own prefix).
 */
export function isolateCKernel(src: string, ns: string): IsolatedKernel {
  const tokens = tokenizeC(src);
  const fs = scanCFileScope(src, tokens);
  const names = new Map<string, string>();
  for (const name of definedNames(fs)) names.set(name, ns ? `${ns}_${name}` : name);

  const reservedDefines: string[] = [];
  let body = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.k === 'include') continue;
    if (t.k === 'hash' && /^#\s*define$/.test(t.t)) {
      // a reserved macro definition leaves the body and is hoisted
      let j = i + 1;
      while (j < tokens.length && tokens[j].k === 'ws' && tokens[j].t !== '\n') j++;
      if (j < tokens.length && tokens[j].k === 'id' && isReservedMacro(tokens[j].t)) {
        let line = '';
        let k = i;
        while (k < tokens.length && !(tokens[k].k === 'ws' && tokens[k].t === '\n')) line += tokens[k++].t;
        reservedDefines.push(line.trim());
        i = k - 1;
        continue;
      }
    }
    if (t.k === 'id' && ns) {
      const to = names.get(t.t);
      body += to ?? t.t;
    } else {
      body += t.t;
    }
  }
  return {
    body: body.replace(/\n{3,}/g, '\n\n').trim(),
    includes: fs.includes.filter((inc) => inc.startsWith('<')),
    reservedDefines,
    names,
    functions: fs.functions.map((f) => names.get(f) ?? f),
    hasMain: fs.hasMain,
  };
}

export interface FusionPart {
  /** Operator id, for the banner comment. */
  id: string;
  domain?: string;
  source: string;
  /** Growth-capsule prefix: the kernel is fused as written and its `selfcheck`/`port` are called. */
  prefix?: string;
  selfcheck?: string;
  port?: string;
}

export interface FusedProgram {
  /** Kernels only: includes, feature macros, namespaced bodies. */
  code: string;
  /** `main` and the reference table, to follow `code` in the same translation unit. */
  harness: string;
  /** Functions of isolated kernels, as named in the fused unit. */
  references: string[];
  /** Operator ids whose `selfcheck` the harness calls and whose `port` carries the excitation. */
  ported: string[];
  namespaces: Array<{ id: string; ns: string; names: number }>;
}

const STANDARD_INCLUDES = ['<stdint.h>', '<stddef.h>', '<stdbool.h>', '<stdlib.h>', '<string.h>', '<stdio.h>', '<math.h>'];

const cDouble = (v: number): string => {
  if (!Number.isFinite(v)) return '0.0';
  const s = String(Number(v.toFixed(6)));
  return /[.eE]/.test(s) ? s : `${s}.0`;
};

/**
 * Fuses kernels in the given order into one C11 translation unit and writes its `main`.
 * `excitation` is the vector handed to the first port (32 modes of the utterance); each ported
 * operator receives what the one before it returned.
 */
export function fuseCKernels(parts: readonly FusionPart[], excitation: readonly number[] = []): FusedProgram {
  const includes = new Set<string>(STANDARD_INCLUDES);
  const reserved = new Map<string, string>();
  const bodies: string[] = [];
  const references: string[] = [];
  const ported: string[] = [];
  const namespaces: FusedProgram['namespaces'] = [];
  const calls: string[] = [];

  parts.forEach((part, idx) => {
    const ns = part.prefix ? '' : `aq${idx + 1}`;
    const iso = isolateCKernel(part.source, ns);
    for (const inc of iso.includes) includes.add(inc);
    for (const line of iso.reservedDefines) {
      const name = /#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line)?.[1];
      if (name && !reserved.has(name)) reserved.set(name, line);
    }
    bodies.push(`/* === ${part.id}${part.domain ? ` (${part.domain})` : ''} === */\n${iso.body}`);
    namespaces.push({ id: part.id, ns: ns || part.prefix || '', names: iso.names.size });
    if (!part.prefix) {
      for (const f of iso.functions) if (f !== 'main' && !references.includes(f)) references.push(f);
    }
    if (part.prefix && part.selfcheck) {
      calls.push(`    rc = ${part.selfcheck}();`);
      calls.push(`    if (rc != 0) { printf("CRYSTAL_UNSETTLED selfcheck %s code %d\\n", "${part.id}", rc); return 1; }`);
    }
    if (part.prefix && part.port) {
      ported.push(part.id);
      calls.push(`    k = ${part.port}(x, n, y, 32);`);
      calls.push(`    if (k < 1) { printf("CRYSTAL_UNSETTLED port %s code %d\\n", "${part.id}", k); return 1; }`);
      calls.push('    for (i = 0; i < k; i++) { if (!isfinite(y[i])) { printf("CRYSTAL_UNSETTLED nonfinite\\n"); return 1; } x[i] = y[i]; digest = (digest ^ (uint64_t)llround(ldexp(y[i], 16))) * 0x100000001B3u; }');
      calls.push('    n = k; hops++;');
    }
  });

  const x0 = Array.from({ length: 32 }, (_, i) => cDouble(excitation[i] ?? 0));
  const harness = [
    '/* === settled chain: every excited operator called in one program === */',
    'typedef void (*crystal_fn)(void);',
    references.length > 0
      ? `static const crystal_fn crystal_refs[] = {\n${references.map((f) => `    (crystal_fn)${f},`).join('\n')}\n};`
      : 'static const crystal_fn crystal_refs[] = { (crystal_fn)0 };',
    'int main(void) {',
    `    double x[32] = { ${x0.join(', ')} };`,
    '    double y[32];',
    '    uint64_t digest = 0xCBF29CE484222325u;',
    '    int n = 32, k = 0, rc = 0, i = 0, hops = 0, live = 0;',
    '    for (i = 0; i < (int)(sizeof(crystal_refs) / sizeof(crystal_refs[0])); i++) live += crystal_refs[i] != (crystal_fn)0;',
    '    (void)x; (void)y; (void)k; (void)rc; (void)n;',
    ...calls,
    `    printf("CRYSTAL_SETTLED ops=${parts.length} ported=${ported.length} hops=%d refs=%d digest=%016llx\\n", hops, live, (unsigned long long)digest);`,
    '    return 0;',
    '}',
  ].join('\n');

  const code = [
    ...Array.from(reserved.values()),
    ...Array.from(includes, (inc) => `#include ${inc}`),
    '',
    bodies.join('\n\n'),
  ].join('\n');
  return { code, harness, references, ported, namespaces };
}
