// Authored by: @greebledmind
/**
 * The specification language of the intention compiler (Ars Hermetica §70: "a specification
 * language, exact field arithmetic, … a constraint solver, a program synthesizer, an independent
 * proof checker and a registry of reusable relationships").
 *
 * A specification is a list of statements. Each statement says what must hold; none says how.
 *
 *   intention <name>      ℑ = (P, Q, 𝒜, B) over 𝕂 (§60)
 *     initial <predicate>
 *     terminal <predicate>
 *     instructions <generator>, …      optional; all five when omitted
 *     budget <n>
 *     search <n>                       optional: the most word shapes the host may examine
 *   control <name>        x(t+1) = A x(t) + B u(t) over 𝕂 (§67)
 *     A [a, b; c, d]   B [..]   initial [..]   terminal [..]   horizon <T>
 *   relation <name>       integer phase coefficients, Σ m_i f_i = f* (§68)
 *     frequencies <expr>, …   target <expr>
 *   ratio <name>          the ratio r with Σ m_i r⁻ⁱ = 0 (§69)
 *     coefficients <int>, <int>, <int>
 *   evolution <name>      Ω for a fixed evolution on ℤ/m (§60)
 *     modulus <m>   step <polynomial in x>   horizon <τ>   initial any | <int>, …   terminal any | <int>, …
 *   family <name>         the construction function for every target (§61)
 *     modulus <m>   step <polynomial in x>   horizon <τ>   target <int> (optional)
 *   investigate <name>    the higher-order step over named families (§71)
 *     compilers <family>, <family>, …   domain <m> (optional)
 *
 * A predicate is one element (`sqrt6 + phi/2 - 1/3`), `one of <expr>, …`, `any`, or
 * `where <coordinate> = <rational>, …` with the coordinates 1, a, b, ab, c, ac, bc, abc of the
 * paper's basis (a = √2, b = √3, c = φ); coordinates not named are free.
 * An element is written with + - * / ^, parentheses, integers, and the names
 * sqrt2 sqrt3 sqrt5 sqrt6 sqrt10 sqrt15 sqrt30 phi. A `#` starts a comment.
 */
import { K, Q } from './kField.ts';
import { PHI, arsCoordinates, type Generator, type Intention, type StatePredicate } from './intention.ts';

export class SpecError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

// ── expressions ─────────────────────────────────────────────────────────────

interface Algebra<T> {
  fromInt(n: bigint): T;
  add(a: T, b: T): T;
  sub(a: T, b: T): T;
  mul(a: T, b: T): T;
  /** Throws a plain Error with the reason when the division is not available. */
  div(a: T, b: T): T;
  name(id: string): T | undefined;
  readonly names: string;
}

function evaluate<T>(text: string, alg: Algebra<T>, line: number): T {
  const tokens = text.match(/\d+|[A-Za-z_][A-Za-z0-9_]*|[-+*/^()]|\S/g) ?? [];
  let at = 0;
  const fail = (message: string): never => {
    throw new SpecError(`${message} in "${text.trim()}"`, line);
  };
  const power = (base: T, e: bigint): T => {
    let out = alg.fromInt(1n);
    for (let i = 0n; i < (e < 0n ? -e : e); i++) out = alg.mul(out, base);
    return e < 0n ? divide(alg.fromInt(1n), out) : out;
  };
  const divide = (a: T, b: T): T => {
    try {
      return alg.div(a, b);
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  };
  const atom = (): T => {
    const t = tokens[at++];
    if (t === undefined) return fail('the expression ends early');
    if (/^\d+$/.test(t)) return alg.fromInt(BigInt(t));
    if (t === '(') {
      const v = sum();
      if (tokens[at++] !== ')') fail('a closing parenthesis is missing');
      return v;
    }
    if (/^[A-Za-z_]/.test(t)) {
      const v = alg.name(t);
      return v === undefined ? fail(`unknown name ${t} (the names are ${alg.names})`) : v;
    }
    return fail(`unexpected ${t}`);
  };
  const pow = (): T => {
    const base = atom();
    if (tokens[at] !== '^') return base;
    at++;
    const negative = tokens[at] === '-';
    if (negative) at++;
    const e = tokens[at++];
    if (e === undefined || !/^\d+$/.test(e)) return fail('an exponent is an integer');
    return power(base, negative ? -BigInt(e) : BigInt(e));
  };
  const unary = (): T => {
    if (tokens[at] === '-') {
      at++;
      return alg.sub(alg.fromInt(0n), unary());
    }
    return pow();
  };
  const term = (): T => {
    let v = unary();
    while (tokens[at] === '*' || tokens[at] === '/') {
      const op = tokens[at++];
      const r = unary();
      v = op === '*' ? alg.mul(v, r) : divide(v, r);
    }
    return v;
  };
  function sum(): T {
    let v = term();
    while (tokens[at] === '+' || tokens[at] === '-') {
      const op = tokens[at++];
      const r = term();
      v = op === '+' ? alg.add(v, r) : alg.sub(v, r);
    }
    return v;
  }
  if (tokens.length === 0) fail('an expression is expected');
  const v = sum();
  if (at < tokens.length) fail(`unexpected ${tokens[at]}`);
  return v;
}

const FIELD_NAMES: Readonly<Record<string, K>> = {
  sqrt2: K.basis(1), sqrt3: K.basis(2), sqrt6: K.basis(3), sqrt5: K.basis(4), sqrt10: K.basis(5), sqrt15: K.basis(6), sqrt30: K.basis(7), phi: PHI,
};
const FIELD: Algebra<K> = {
  fromInt: (n) => K.rational(Q.of(n)),
  add: (a, b) => a.add(b),
  sub: (a, b) => a.sub(b),
  mul: (a, b) => a.mul(b),
  div: (a, b) => {
    if (b.isZero()) throw new Error('division by zero');
    return a.div(b);
  },
  name: (id) => FIELD_NAMES[id],
  names: Object.keys(FIELD_NAMES).join(', '),
};

/** An element of 𝕂 from its text. */
export function parseFieldElement(text: string, line = 1): K {
  return evaluate(text, FIELD, line);
}

/** A polynomial in x with integer coefficients, lowest degree first. */
const POLYNOMIAL: Algebra<bigint[]> = {
  fromInt: (n) => [n],
  add: (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] ?? 0n) + (b[i] ?? 0n)),
  sub: (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] ?? 0n) - (b[i] ?? 0n)),
  mul: (a, b) => {
    const out = Array<bigint>(a.length + b.length - 1).fill(0n);
    a.forEach((x, i) => b.forEach((y, j) => (out[i + j] += x * y)));
    return out;
  },
  div: () => {
    throw new Error('a step is a polynomial in x; division is not available');
  },
  name: (id) => (id === 'x' ? [0n, 1n] : undefined),
  names: 'x',
};

const BASIS_TEXT = ['', 'sqrt2', 'sqrt3', 'sqrt6', 'phi', 'sqrt2*phi', 'sqrt3*phi', 'sqrt6*phi'] as const;
const rationalText = (q: Q) => (q.d === 1n ? `${q.n}` : `${q.n}/${q.d}`);

/** The text of an element in the paper's basis; `parseFieldElement` reads it back to the same element. */
export function formatFieldElement(x: K): string {
  let out = '';
  arsCoordinates(x).forEach((q, i) => {
    if (q.isZero()) return;
    const negative = q.n < 0n;
    const size = negative ? q.neg() : q;
    const body = i === 0 ? rationalText(size) : size.eq(Q.ONE) ? BASIS_TEXT[i] : `${rationalText(size)}*${BASIS_TEXT[i]}`;
    out += out === '' ? (negative ? `-${body}` : body) : negative ? ` - ${body}` : ` + ${body}`;
  });
  return out === '' ? '0' : out;
}

// ── statements ──────────────────────────────────────────────────────────────

interface Base {
  readonly name: string;
  readonly line: number;
}
export type Statement =
  | (Base & { readonly kind: 'intention'; readonly intention: Intention; readonly searchLimit?: number })
  | (Base & { readonly kind: 'control'; readonly A: K[][]; readonly B: K[][]; readonly initial: K[]; readonly terminal: K[]; readonly horizon: number })
  | (Base & { readonly kind: 'relation'; readonly frequencies: K[]; readonly target: K })
  | (Base & { readonly kind: 'ratio'; readonly coefficients: bigint[] })
  | (Base & { readonly kind: 'evolution'; readonly modulus: number; readonly step: number[]; readonly horizon: number; readonly initial: number[] | 'any'; readonly terminal: number[] | 'any' })
  | (Base & { readonly kind: 'family'; readonly modulus: number; readonly step: number[]; readonly horizon: number; readonly target?: number })
  | (Base & { readonly kind: 'investigate'; readonly compilers: string[]; readonly domain: number });

const KINDS = ['intention', 'control', 'relation', 'ratio', 'evolution', 'family', 'investigate'] as const;
type Kind = (typeof KINDS)[number];
const FIELDS: Readonly<Record<Kind, { required: readonly string[]; optional: readonly string[] }>> = {
  intention: { required: ['initial', 'terminal', 'budget'], optional: ['instructions', 'search'] },
  control: { required: ['A', 'B', 'initial', 'terminal', 'horizon'], optional: [] },
  relation: { required: ['frequencies', 'target'], optional: [] },
  ratio: { required: ['coefficients'], optional: [] },
  evolution: { required: ['modulus', 'step', 'horizon', 'terminal'], optional: ['initial'] },
  family: { required: ['modulus', 'step', 'horizon'], optional: ['target'] },
  investigate: { required: ['compilers'], optional: ['domain'] },
};
const GENERATOR_NAMES: readonly Generator[] = ['4/3', '3/2', 'phi', 'sqrt2', 'sqrt3'];
const COORDINATES = ['1', 'a', 'b', 'ab', 'c', 'ac', 'bc', 'abc'] as const;

/** Split at the separator where it is outside parentheses and brackets. */
function split(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  parts.push(current);
  return parts.map((p) => p.trim());
}

function integer(text: string, line: number, what: string, min: number, max: number): number {
  if (!/^-?\d+$/.test(text.trim())) throw new SpecError(`${what} is an integer, not "${text.trim()}"`, line);
  const v = Number(text.trim());
  if (v < min || v > max) throw new SpecError(`${what} is from ${min} to ${max}`, line);
  return v;
}

function predicate(text: string, line: number): StatePredicate {
  const t = text.trim();
  if (t === 'any') return { kind: 'coordinates', fixed: Array<Q | null>(8).fill(null) };
  if (t.startsWith('one of ')) return { kind: 'any_of', values: split(t.slice(7), ',').map((e) => parseFieldElement(e, line)) };
  if (t.startsWith('where ')) {
    const fixed = Array<Q | null>(8).fill(null);
    for (const part of split(t.slice(6), ',')) {
      const [left, right, ...more] = part.split('=');
      const i = COORDINATES.indexOf(left.trim() as (typeof COORDINATES)[number]);
      if (right === undefined || more.length > 0 || i < 0) throw new SpecError(`"${part}" is not <coordinate> = <rational>; the coordinates are ${COORDINATES.join(', ')}`, line);
      const v = parseFieldElement(right, line);
      if (!v.isRational()) throw new SpecError(`the coordinate ${left.trim()} takes a rational value`, line);
      fixed[i] = v.c[0];
    }
    return { kind: 'coordinates', fixed };
  }
  return { kind: 'equals', value: parseFieldElement(t, line) };
}

function matrix(text: string, line: number, what: string): K[][] {
  const t = text.trim();
  if (!t.startsWith('[') || !t.endsWith(']')) throw new SpecError(`${what} is written in brackets, rows separated by ";"`, line);
  const rows = split(t.slice(1, -1), ';').map((row) => split(row, ',').map((e) => parseFieldElement(e, line)));
  if (rows.some((r) => r.length !== rows[0].length)) throw new SpecError(`the rows of ${what} have different lengths`, line);
  return rows;
}
const vector = (text: string, line: number, what: string): K[] => {
  const m = matrix(text, line, what);
  if (m.length !== 1) throw new SpecError(`${what} is one row`, line);
  return m[0];
};

function residues(text: string, line: number, what: string, m: number): number[] | 'any' {
  if (text.trim() === 'any') return 'any';
  return split(text, ',').map((p) => integer(p, line, what, 0, m - 1));
}

function stepPolynomial(text: string, line: number, m: number): number[] {
  const poly = evaluate(text, POLYNOMIAL, line);
  if (poly.length > 9) throw new SpecError('a step has degree 8 at most', line);
  return poly.map((c) => Number(((c % BigInt(m)) + BigInt(m)) % BigInt(m)));
}

/** Parse a specification. Throws SpecError, with the line, on the first thing it cannot read. */
export function parseSpecification(text: string): Statement[] {
  const statements: Statement[] = [];
  let open: { kind: Kind; name: string; line: number; fields: Map<string, { text: string; line: number }> } | null = null;

  const close = () => {
    if (!open) return;
    const { kind, name, line, fields } = open;
    const spec = FIELDS[kind];
    for (const key of spec.required) if (!fields.has(key)) throw new SpecError(`${kind} ${name} needs a "${key}" line`, line);
    const get = (key: string) => fields.get(key) as { text: string; line: number };
    const base = { name, line };
    if (kind === 'intention') {
      const generators = fields.has('instructions')
        ? split(get('instructions').text, ',').map((g) => {
            if (!GENERATOR_NAMES.includes(g as Generator)) throw new SpecError(`unknown instruction generator ${g} (they are ${GENERATOR_NAMES.join(', ')})`, get('instructions').line);
            return g as Generator;
          })
        : undefined;
      statements.push({
        ...base, kind,
        intention: { P: predicate(get('initial').text, get('initial').line), Q: predicate(get('terminal').text, get('terminal').line), generators, budget: integer(get('budget').text, get('budget').line, 'the budget', 0, 1_000_000) },
        searchLimit: fields.has('search') ? integer(get('search').text, get('search').line, 'the search limit', 0, 100_000_000) : undefined,
      });
    } else if (kind === 'control') {
      const A = matrix(get('A').text, get('A').line, 'A');
      const B = matrix(get('B').text, get('B').line, 'B');
      const initial = vector(get('initial').text, get('initial').line, 'the initial state');
      const terminal = vector(get('terminal').text, get('terminal').line, 'the terminal state');
      const n = A.length;
      if (A[0].length !== n || B.length !== n || initial.length !== n || terminal.length !== n) throw new SpecError('A is n × n, B has n rows, and the states have n entries', line);
      statements.push({ ...base, kind, A, B, initial, terminal, horizon: integer(get('horizon').text, get('horizon').line, 'the horizon', 1, 64) });
    } else if (kind === 'relation') {
      statements.push({ ...base, kind, frequencies: split(get('frequencies').text, ',').map((e) => parseFieldElement(e, get('frequencies').line)), target: parseFieldElement(get('target').text, get('target').line) });
    } else if (kind === 'ratio') {
      const at = get('coefficients').line;
      statements.push({ ...base, kind, coefficients: split(get('coefficients').text, ',').map((p) => BigInt(integer(p, at, 'a coefficient', -1_000_000, 1_000_000))) });
    } else if (kind === 'evolution' || kind === 'family') {
      // the domain of the pass: a modulus up to 65,536 and any 32-bit horizon. The RV32 kernel (--no-pass) has a smaller one, and says so in its answer.
      const modulus = integer(get('modulus').text, get('modulus').line, 'the modulus', 2, 65_536);
      const step = stepPolynomial(get('step').text, get('step').line, modulus);
      const horizon = integer(get('horizon').text, get('horizon').line, 'the horizon', 0, 4_294_967_295);
      if (kind === 'evolution') {
        statements.push({
          ...base, kind, modulus, step, horizon,
          initial: fields.has('initial') ? residues(get('initial').text, get('initial').line, 'an initial state', modulus) : 'any',
          terminal: residues(get('terminal').text, get('terminal').line, 'a terminal state', modulus),
        });
      } else {
        statements.push({ ...base, kind, modulus, step, horizon, target: fields.has('target') ? integer(get('target').text, get('target').line, 'the target', 0, modulus - 1) : undefined });
      }
    } else {
      statements.push({ ...base, kind, compilers: split(get('compilers').text, ','), domain: fields.has('domain') ? integer(get('domain').text, get('domain').line, 'the domain bound', 2, 64) : 8 });
    }
    open = null;
  };

  text.split('\n').forEach((raw, index) => {
    const line = index + 1;
    const content = raw.replace(/#.*$/, '').trim();
    if (content === '') return;
    const [head, ...restWords] = content.split(/\s+/);
    const rest = content.slice(head.length).trim();
    if ((KINDS as readonly string[]).includes(head)) {
      close();
      if (restWords.length !== 1) throw new SpecError(`a statement starts with "${head} <name>"`, line);
      if (statements.some((s) => s.name === restWords[0])) throw new SpecError(`the name ${restWords[0]} is used twice`, line);
      open = { kind: head as Kind, name: restWords[0], line, fields: new Map() };
      return;
    }
    if (!open) throw new SpecError(`"${head}" does not start a statement (the statements are ${KINDS.join(', ')})`, line);
    const spec = FIELDS[open.kind];
    if (!spec.required.includes(head) && !spec.optional.includes(head)) throw new SpecError(`${open.kind} has no "${head}" line (it has ${[...spec.required, ...spec.optional].join(', ')})`, line);
    if (open.fields.has(head)) throw new SpecError(`"${head}" is given twice`, line);
    if (rest === '') throw new SpecError(`"${head}" needs a value`, line);
    open.fields.set(head, { text: rest, line });
  });
  close();

  for (const s of statements) {
    if (s.kind !== 'investigate') continue;
    for (const c of s.compilers) {
      if (!statements.some((f) => f.kind === 'family' && f.name === c)) throw new SpecError(`investigate ${s.name}: ${c} is not a family in this specification`, s.line);
    }
  }
  return statements;
}
