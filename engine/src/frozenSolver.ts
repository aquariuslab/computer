// frozenSolver.ts — the frozen base solver, as the settling controller sees it
//
// One WebAssembly module (native/softspace_frozen_solver.c, no imports) holding one checkpoint:
// the staged NeonMath-Softspace2 model, 266,944 parameters in N4 Full-H32 carriers. The weights are
// decoded once, every MAC is checked, and nothing writes them afterwards: every branch of every
// settling reads the same copy (the shared N2 state). The module evaluates its own elementary
// functions and has no fused multiply-add, so a prompt, a seed and a tick count give the same
// symbols in node, in a browser and in the native build of the same source.
//
// A call returns one candidate scratchpad. It is a candidate and nothing more: what reaches the
// glass is decided by the controller and the checker (recursiveController.ts).
//
// No node import: the caller hands over the bytes (frozenSolverNode.ts reads them from the tree).

/** SHA-256 of engine/assets/neonmath_softspace2.n4ss (NeonMath-PureSS at e50e352, models/neonmath_softspace2.n4ss). */
export const FROZEN_CHECKPOINT_SHA256 = 'a570c50f09e1f7b677996ea0cc063ffb9ff5900364d23d4b9e63a16e4ae1aa92';
export const FROZEN_CHECKPOINT_BYTES = 1067832;
export const FROZEN_PARAMETERS = 266944;
/** Latent ticks the checkpoint was fitted with; a deeper call runs more. */
export const FROZEN_FITTED_TICKS = 2;
export const FROZEN_MAX_TICKS = 5;

export type CheckerVerdict = 0 | 1 | 2;

export interface Thought {
  /** The scratchpad as emitted (without the prompt). */
  text: string;
  /** What follows the last `=` (the whole text when there is none). */
  answer: string;
  /** 2: the scratchpad verifies itself step by step; 1: nothing to verify, or not all of it; 0: it contradicts itself. */
  gate: CheckerVerdict;
  /** Mean log-probability the solver gave its own symbols at temperature 1. */
  logp: number;
  /** Positions times executed layers. */
  work: number;
  ticks: number;
  temp: number;
  /** 0 master weights (outer and inner carriers), 1 scout weights (outer carriers alone). */
  which: 0 | 1;
  /** Generator state after the call. */
  rng: bigint;
}

export interface FlatSixteen {
  text: string;
  answer: string;
  gate: CheckerVerdict;
  /** The vote that does not consult the checker. */
  unchecked: string;
  work: number;
  calls: 16;
}

interface SolverExports {
  memory: WebAssembly.Memory;
  fs_ckpt_ptr(): number;
  fs_ckpt_cap(): number;
  fs_prompt_ptr(): number;
  fs_thought_ptr(): number;
  fs_second_ptr(): number;
  fs_last_logp(): number;
  fs_last_work(): number;
  fs_rng_state(): bigint;
  fs_mac_errors(): number;
  fs_param_count(): number;
  fs_fitted_ticks(): number;
  fs_load(len: number): number;
  fs_think(which: number, ticks: number, temp: number, seed: bigint, maxGen: number): number;
  fs_flat16(seed: bigint): number;
  fs_gate(): number;
}

const PROMPT_CAP = 64;
const THOUGHT_CAP = 80;

export const finalAnswer = (thought: string): string => {
  const eq = thought.lastIndexOf('=');
  return eq >= 0 ? thought.slice(eq + 1) : thought;
};

export class FrozenSolver {
  readonly parameters: number;
  readonly fittedTicks: number;
  /** Calls and work since construction (every candidate counts, whoever asked for it). */
  readonly meter = { calls: 0, work: 0 };
  private readonly ex: SolverExports;

  private constructor(ex: SolverExports) {
    this.ex = ex;
    this.parameters = ex.fs_param_count();
    this.fittedTicks = ex.fs_fitted_ticks();
  }

  /** Instantiates the module and loads the checkpoint. Throws when the checkpoint is refused. */
  static create(wasm: BufferSource, checkpoint: Uint8Array): FrozenSolver {
    const instance = new WebAssembly.Instance(new WebAssembly.Module(wasm), {});
    return FrozenSolver.adopt(instance, checkpoint);
  }

  /** The same, for a vessel that must not compile on its main thread. */
  static async load(wasm: BufferSource, checkpoint: Uint8Array): Promise<FrozenSolver> {
    const { instance } = await WebAssembly.instantiate(wasm, {});
    return FrozenSolver.adopt(instance, checkpoint);
  }

  private static adopt(instance: WebAssembly.Instance, checkpoint: Uint8Array): FrozenSolver {
    const ex = instance.exports as unknown as SolverExports;
    if (checkpoint.length > ex.fs_ckpt_cap()) throw new Error('the checkpoint is larger than the solver holds');
    new Uint8Array(ex.memory.buffer, ex.fs_ckpt_ptr(), checkpoint.length).set(checkpoint);
    const rc = ex.fs_load(checkpoint.length);
    if (rc !== 0) throw new Error(`the frozen checkpoint was refused (code ${rc}, ${ex.fs_mac_errors()} carrier MAC errors)`);
    return new FrozenSolver(ex);
  }

  private put(ptr: number, cap: number, text: string): void {
    const buf = new Uint8Array(this.ex.memory.buffer, ptr, cap);
    buf.fill(0);
    for (let i = 0; i < text.length && i < cap - 1; i++) buf[i] = text.charCodeAt(i) & 0x7f;
  }

  private take(ptr: number): string {
    const buf = new Uint8Array(this.ex.memory.buffer, ptr, THOUGHT_CAP);
    let s = '';
    for (let i = 0; i < THOUGHT_CAP && buf[i] !== 0; i++) s += String.fromCharCode(buf[i]);
    return s;
  }

  /** One candidate scratchpad for a prompt. */
  think(prompt: string, opts: { seed: bigint; ticks?: number; temp?: number; which?: 0 | 1; maxGen?: number }): Thought {
    const ticks = opts.ticks ?? this.fittedTicks;
    const temp = opts.temp ?? 0;
    const which = opts.which ?? 0;
    this.put(this.ex.fs_prompt_ptr(), PROMPT_CAP, prompt);
    const n = this.ex.fs_think(which, ticks, temp, BigInt.asUintN(64, opts.seed), opts.maxGen ?? 50);
    if (n < 0) throw new Error(`the solver refused the call (ticks ${ticks})`);
    const text = this.take(this.ex.fs_thought_ptr());
    const work = this.ex.fs_last_work();
    this.meter.calls += 1;
    this.meter.work += work;
    return { text, answer: finalAnswer(text), gate: this.ex.fs_gate() as CheckerVerdict, logp: this.ex.fs_last_logp(), work, ticks, temp, which, rng: this.ex.fs_rng_state() };
  }

  /** The standing method: sixteen candidates of one prompt, scored by probability and checker, best-supported answer. */
  flat16(prompt: string, seed: bigint): FlatSixteen {
    this.put(this.ex.fs_prompt_ptr(), PROMPT_CAP, prompt);
    const gate = this.ex.fs_flat16(BigInt.asUintN(64, seed));
    if (gate < 0) throw new Error('the solver is not loaded');
    const text = this.take(this.ex.fs_thought_ptr());
    const work = this.ex.fs_last_work();
    this.meter.calls += 16;
    this.meter.work += work;
    return { text, answer: finalAnswer(text), gate: gate as CheckerVerdict, unchecked: this.take(this.ex.fs_second_ptr()), work, calls: 16 };
  }

  /** The checker alone, on any prompt and scratchpad. It reads the scratchpad's own steps, never the true answer. */
  check(prompt: string, thought: string): CheckerVerdict {
    this.put(this.ex.fs_prompt_ptr(), PROMPT_CAP, prompt);
    this.put(this.ex.fs_thought_ptr(), THOUGHT_CAP, thought);
    return this.ex.fs_gate() as CheckerVerdict;
  }
}

// ── the solver's own generator and its own split of seen and unseen problems ─────────────────

const MASK64 = (1n << 64n) - 1n;

/** splitmix64 finaliser, as the checkpoint's authors used it to part fitted from held-out problems. */
export function splitmix64Hash(x: bigint): bigint {
  let z = (x + 0x9e3779b97f4a7c15n) & MASK64;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
  return z ^ (z >> 31n);
}

/** Whether `a * b` was held out when the checkpoint was fitted (one pair in ten, by hash). */
export function mulHeldOut(a: number, b: number): boolean {
  const key = ((BigInt(a) << 16n) ^ BigInt(b) ^ 0x3333n) & MASK64;
  return splitmix64Hash(key) % 10n === 0n;
}

/** Whether `a + b` was held out when the checkpoint was fitted. */
export function addHeldOut(a: number, b: number): boolean {
  const key = ((BigInt(a) << 16n) ^ BigInt(b) ^ 0x1111n) & MASK64;
  return splitmix64Hash(key) % 10n === 0n;
}

export const mulPrompt = (a: number, b: number): string => `MUL ${a}*${b}=>`;
export const addPrompt = (a: number, b: number): string => `ADD ${String(a).padStart(3, '0')}+${String(b).padStart(3, '0')}=>`;

/** Every product the checkpoint's generator can pose (3 <= a, b <= 39), parted as its authors parted them. */
export function mulProblems(): { fitted: Array<[number, number]>; heldOut: Array<[number, number]> } {
  const fitted: Array<[number, number]> = [];
  const heldOut: Array<[number, number]> = [];
  for (let a = 3; a <= 39; a++) for (let b = 3; b <= 39; b++) (mulHeldOut(a, b) ? heldOut : fitted).push([a, b]);
  return { fitted, heldOut };
}
