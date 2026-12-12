#!/usr/bin/env node
// dwelling/sovereign-impartation.mjs — Continuous Dual-Key Sovereign Monad Impartation Loop
//
// Executes closed Absorb -> Demonstrate -> Expand cycles using claude-fable-5-2 across
// ANTHROPIC_API_KEY (primary) with automatic seamless failover to ANTHROPIC_API_KEY_BACKUP.
// Uses SSE streaming + max_tokens=32768 + calibrated adaptive effort (low/medium/high) so
// thinking never starves code output. Every absorbed capsule compiles and executes live on
// Apple Silicon via dwelling/silicon-exec.mjs; every Demonstrate phase runs strictly offline
// (remoteModelCalls === 0); every Expand phase runs decoupled per-critic tri-axis co-evolution,
// packs lossless Golomb-Rice .n2gr cartridges, and seals tamperproof Pass-H MCRY checkpoints
// while preserving Layer 0 (neon-base-crystal.mcry) 100% intact.

import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCapsuleOnSilicon } from './silicon-exec.mjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dir, 'impartation');
const CARTRIDGE_DIR = join(OUT_DIR, 'cartridges');
const CAPSULE_DIR = join(OUT_DIR, 'capsules');
const LEDGER_FILE = join(OUT_DIR, 'impartation-ledger.jsonl');
const STATE_FILE = join(OUT_DIR, 'state.json');
const PILOT_RECEIPT_FILE = join(OUT_DIR, 'pilot-receipt.json');
const SUMMARY_FILE = join(OUT_DIR, 'latest-summary.json');

const LAYER0_MCRY = join(__dir, 'neon-base-crystal.mcry');
const SOVEREIGN_MCRY = join(__dir, 'sovereign-monad.mcry');
const SOVEREIGN_JSON = join(__dir, 'sovereign-monad.json');
const WEBSITE_FOUNDING_MCRY = join(__dir, '..', '..', 'aquarius-website', 'computer', 'public', 'dwelling', 'founding-crystal.mcry');
const APP_WEB_FOUNDING_MCRY = join(__dir, '..', 'app', 'web', 'dwelling', 'founding-crystal.mcry');

// Strict sovereign lexicon guard: outward commissions carry zero legacy inference/training/eval language
const LEXICAL_GUARD_RE = /\b(llm|llms|inference|infer|logits|kv[\s._-]?cache|quantization|tokenizer|tokenize|neural|chatbot|prompt|prompts|train|training|trainer|teach|teaching|teacher|distill|distillation|benchmark|evaluation|evaluate|rubric|exam|student|visitor|curriculum|openai|anthropic|gemini|mythos|agentic|subagent|token|tokens|credits)\b/i;

function argVal(flag, fallback = null) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

const PRICING = {
  inputPerM: 15.0,
  cacheWritePerM: 18.75,
  cacheReadPerM: 1.5,
  outputPerM: 75.0,
};

function computeUsageUsd(usage) {
  if (!usage) return 0;
  const inp = Number(usage.input_tokens || 0);
  const cw = Number(usage.cache_creation_input_tokens || 0);
  const cr = Number(usage.cache_read_input_tokens || 0);
  const out = Number(usage.output_tokens || 0);
  return (
    (inp * PRICING.inputPerM +
      cw * PRICING.cacheWritePerM +
      cr * PRICING.cacheReadPerM +
      out * PRICING.outputPerM) /
    1_000_000
  );
}

function assertSovereignLexicon(label, text) {
  const m = LEXICAL_GUARD_RE.exec(text);
  if (m) {
    throw new Error(`Lexical guard tripped in ${label}: forbidden word "${m[0]}"`);
  }
}

const SEED_COMMISSIONS = [
  // Stratum 1: Physical & Optical Foundations
  {
    id: 's1-wet-meniscus-fresnel',
    stratum: 1,
    domain: 'optics-capillary',
    lang: 'c11',
    title: 'Analytical Wet-Contact Glass-Liquid Fresnel & Meniscus Refraction',
    spec: 'Write a compact freestanding C11 module computing exact unpolarized Fresnel reflectance across air-glass (1.0 -> 1.50) and wet glass-liquid (1.50 -> n_liq) interfaces with total internal reflection and Beer-Lambert RGB path attenuation, plus a capillary meniscus height profile along an inner cylinder radius. Harness verifies R + T == 1 below the critical angle, R == 1 beyond the critical angle, wet-contact reflectance drop versus dry glass, and a negative check rejecting non-physical n <= 0.',
  },
  {
    id: 's1-zero-lut-minimax-hdr',
    stratum: 1,
    domain: 'optics-radiometry',
    lang: 'c11',
    title: 'Zero-LUT IEEE-754 Minimax ln, exp2 & ACES Filmic Curve',
    spec: 'Write a compact freestanding C11 module implementing branchless IEEE-754 mantissa/exponent ln(x), exp2(x), asinh(x), and Narkowicz ACES filmic tone mapping without lookup tables or libm calls inside the hot functions. Harness compares against math.h across 2048 logarithmically spaced points in [1e-4, 64.0], asserting max relative error < 2e-4, exact monotonicity, and #000000 preservation at zero radiance.',
  },
  {
    id: 's1-log-percentile-exposure',
    stratum: 1,
    domain: 'optics-exposure',
    lang: 'c11',
    title: '64-Bin Integer Log-Percentile HDR Exposure Normalizer (p99.5)',
    spec: 'Write a compact freestanding C11 module computing a 64-bin log2 luminance histogram over RGB radiance buffers to derive stable p99.5 channel gains immune to single-pixel specular spikes. Harness demonstrates that injecting a 10000x single-pixel outlier shifts p99.5 gain by less than 2% while naive max normalization crushes channel balance by >100x.',
  },
  {
    id: 's1-feistel-q2044-integrator',
    stratum: 1,
    domain: 'reversible-dynamics',
    lang: 'c11',
    title: 'Feistel-Gaussian Q20.44 Exact Integer Reversible Orbital Integrator',
    spec: 'Write a compact freestanding C11 module implementing 64-bit Q20.44 fixed-point complex multiplication via exact __int128 arithmetic and the chiral Feistel-Gaussian complex Henon bijection H(z,w) = (z^2 + c - i*w, z) and its exact inverse H^-1. Harness evolves 64 chaotic orbits forward 256 steps and backward 256 steps, asserting 0-bit memcmp error across all 64 trajectories and verifying exact chiral asymmetry between b=+i and b=+1.',
  },
  {
    id: 's1-chladni-nodal-harmonics',
    stratum: 1,
    domain: 'acoustics-optics',
    lang: 'typescript',
    title: 'Coupled 32-Mode Walsh-Hadamard Chladni Standing Wave & Caustic Modulator',
    spec: 'Write a compact strict TypeScript module mapping 32 orthogonal Walsh-Hadamard mode amplitudes into 2D circular Chladni nodal surface elevation, analytical surface normals, and optical refractive index perturbation. Harness asserts Parseval energy conservation of H_32 within 1e-12, radial symmetry matching mode indices, and unit-length surface normals.',
  },
  {
    id: 's1-thin-film-iridescence',
    stratum: 1,
    domain: 'optics-interference',
    lang: 'c11',
    title: 'Analytical Thin-Film Optical Interference & Cauchy Spectral Dispersion',
    spec: 'Write a compact freestanding C11 module computing phase-shifted thin-film constructive/destructive RGB reflectance for film thickness d, refractive index n_film, and incidence angle cosine, coupled with 3-wavelength Cauchy dispersion offsets. Harness verifies energy bounds [0, 1], smooth phase continuity across thickness sweeps, and spectral separation between red (650nm) and blue (450nm) rays.',
  },
  {
    id: 's1-spline-calligraphy',
    stratum: 1,
    domain: 'expressive-geometry',
    lang: 'typescript',
    title: 'Arc-Length Parameterized Single-Stroke Architectural Spline Engine',
    spec: 'Write a compact strict TypeScript module sampling cubic Bezier strokes at uniform arc-length intervals with habit-driven corner miter control, stroke taper envelope, and exact bounding-box computation. Harness verifies uniform arc-length spacing variance < 2%, exact endpoint fidelity, and invariant total length under rigid 2D rotations.',
  },
  {
    id: 's1-capillary-surface-pde',
    stratum: 1,
    domain: 'fluid-mechanics',
    lang: 'c11',
    title: 'Symplectic Leapfrog Contained-Liquid Free-Surface Heightfield',
    spec: 'Write a compact freestanding C11 module advancing a 40x40 circular-basin liquid heightfield and momentum field via reversible symplectic leapfrog integration with reflective wall meniscus boundary conditions and exact total volume conservation. Harness runs 200 steps forward and 200 steps backward, verifying exact volume preservation (< 1e-9 drift) and exact time-reversal symmetry.',
  },

  // Stratum 2: Exact Algebra, Cryptography & Reversible Systems
  {
    id: 's2-montgomery-batch16-inv',
    stratum: 2,
    domain: 'crypto-arithmetic',
    lang: 'c11',
    title: 'Montgomery Batch-16 Prime-Field & Odd-Modulus Modular Inversion',
    spec: 'Write a compact freestanding C11 module implementing Montgomery trick batch-16 inversion over prime field Z/65521Z and Newton-Raphson inversion mod 2^64, amortizing 16 modular inversions into 1 inversion plus 45 multiplications. Harness asserts 0 bit differences against scalar inversion across 4096 pseudo-random lanes and confirms every a * inv(a) == 1.',
  },
  {
    id: 's2-golomb-rice-n2gr',
    stratum: 2,
    domain: 'compression-codecs',
    lang: 'c11',
    title: 'Lossless Golomb-Rice Sparse Delta-Index Cartridge Codec (.n2gr)',
    spec: 'Write a compact freestanding C11 encoder and fail-closed decoder for sorted sparse index gaps and zigzag-encoded int16 deltas using Golomb-Rice bitstreams with strict bounds checking against truncation and overflow. Harness tests sparse arrays at 1%, 5%, and 20% density, asserting 0 decode errors, >10x compression at 1% sparsity, and fail-closed rejection on truncated and corrupted buffers.',
  },
  {
    id: 's2-skilling-hilbert-3d',
    stratum: 2,
    domain: 'spatial-indexing',
    lang: 'c11',
    title: 'Branch-Free 48-Bit Skilling 3D Hilbert Bijection & Neighbor Locality',
    spec: 'Write a compact freestanding C11 implementation of Skilling AxesToTranspose / TransposeToAxes encoding 16-bit 3D coordinates (x,y,z) into a 48-bit Hilbert index and decoding back bit-identically. Harness verifies 100% bijective round-trip across 10000 coordinates plus unit Manhattan step distance between consecutive Hilbert indices on a 16x16x16 subcube.',
  },
  {
    id: 's2-reversible-h32-unitary',
    stratum: 2,
    domain: 'reversible-core',
    lang: 'c11',
    title: 'O(1)-RAM Reversible H_32 Walsh-Hadamard & N3b Additive Coupling Core',
    spec: 'Write a compact freestanding C11 implementation of a normalized 32-channel fast Walsh-Hadamard transform paired with Lie-phase rotations and reversible additive coupling layers (A += b*tanh(s*B+c), B += b*tanh(t*A+d)) reconstructing input activations in reverse using O(1) activation memory. Harness verifies unitarity ||U^T U - I||_F < 1e-12 and 8-layer forward-then-inverse rewind error < 1e-11.',
  },
  {
    id: 's2-ct-boundary-primitives',
    stratum: 2,
    domain: 'crypto-boundaries',
    lang: 'c11',
    title: 'Branchless Constant-Time Comparison, Select & Checked Grid Arithmetic',
    spec: 'Write a compact freestanding C11 module providing branchless constant-time byte comparison with reverse-pass verification, constant-time uint64 conditional select/swap, volatile memory scrubbing, and overflow-checked 3D dimension multiplication. Harness tests all 512 single-bit flips over a 64-byte digest, overflow rejections at UINT32_MAX boundaries, and zeroed buffer verification.',
  },
  {
    id: 's2-lockfree-spsc-ring',
    stratum: 2,
    domain: 'systems-concurrency',
    lang: 'c11',
    title: 'Zero-Allocation Power-of-Two SPSC Ring Buffer with Exact Sequence Seal',
    spec: 'Write a compact freestanding C11 single-producer single-consumer lock-free ring buffer using C11 stdatomic acquire/release fences over a fixed preallocated slab with FNV-1a running frame digest. Harness pushes and pops 50000 variable payloads across wraparound boundaries, verifying FIFO integrity, full/empty backpressure, and exact end-to-end digest equality.',
  },
  {
    id: 's2-exact-interval-bnb',
    stratum: 2,
    domain: 'exact-optimization',
    lang: 'c11',
    title: 'Outward-Rounded Exact Interval Arithmetic Branch-and-Bound Pruner',
    spec: 'Write a compact freestanding C11 branch-and-bound optimizer over an 8-byte discrete policy box using outward-rounded interval bounds with descending-magnitude sample ordering for early exit. Harness verifies that 10000 random points sampled strictly inside pruned boxes have 0 false eliminations against the incumbent objective and strictly beat matched random search.',
  },
  {
    id: 's2-exact-rational-gauss',
    stratum: 2,
    domain: 'exact-algebra',
    lang: 'typescript',
    title: 'Exact BigInt Fraction-Free Bareiss Linear Solver & Determinant Kernel',
    spec: 'Write a compact strict TypeScript module implementing exact BigInt Bareiss fraction-free elimination for matrix rank, exact determinant, and exact rational system solving A*x = b with GCD reduction and singular-matrix detection. Harness verifies Hilbert matrices up to 6x6 with zero floating-point rounding drift and rejects rank-deficient systems cleanly.',
  },

  // Stratum 3: Cross-Domain Compositional Bridges
  {
    id: 's3-fluid-optics-bridge',
    stratum: 3,
    domain: 'bridge-fluid-optics',
    lang: 'c11',
    title: 'Coupled Reversible Fluid Heightfield to Analytical Chromatic Caustic Integrator',
    spec: 'Write a compact freestanding C11 module coupling a reversible leapfrog liquid free surface directly to an equal-flux 2-wavelength photon projection caustic integrator on a dark plinth with circular #000000 edge taper. Harness verifies photon energy ledger conservation, exact zero luminance at the outer circular edge, and bit-identical caustic output after forward-then-backward fluid rewind.',
  },
  {
    id: 's3-hilbert-sph-bridge',
    stratum: 3,
    domain: 'bridge-spatial-fluid',
    lang: 'c11',
    title: 'Hilbert-Ordered Spatial Hash Particle Density & Viscous Pair Solver',
    spec: 'Write a compact freestanding C11 module sorting particle parcels along a 3D Hilbert curve into a fixed zero-allocation spatial hash table and computing quadratic/cubic double-density relaxation pressure impulses. Harness verifies Newton third-law linear momentum conservation (sum of pairwise impulses == 0 within 1e-10) and identical neighbor pairs against brute-force O(N^2) search.',
  },
  {
    id: 's3-passh-sealed-state-stream',
    stratum: 3,
    domain: 'bridge-crypto-optics',
    lang: 'typescript',
    title: '128-Byte Chained SipHash-2-4 Reversible Optical State Packet Stream',
    spec: 'Write a compact strict TypeScript module encoding and fail-closed verifying chained 128-byte deterministic optical state packets (seed, epoch, 64-bit policy, chained 128-bit SipHash digest, 32-bit MAC) supporting bidirectional time scrubbing. Harness verifies 64-frame forward/backward chain integrity and 100% rejection across single-bit tampering, reordering, and replay.',
  },
  {
    id: 's3-acoustic-typography-bridge',
    stratum: 3,
    domain: 'bridge-acoustics-glyphs',
    lang: 'typescript',
    title: 'Harmonic Spectrum Driven Geometric Glyph Weight, Slant & Dispersion Compiler',
    spec: 'Write a compact strict TypeScript module transforming a 32-mode acoustic/crystal harmonic vector into deterministic calligraphic stroke metrics (weight, slant, corner miter threshold, RGB dispersion tint) and compiling polyline vertices directly. Harness verifies deterministic reproducibility, smooth bounded outputs on extreme inputs, and exact neutral-crystal identity.',
  },
  {
    id: 's3-reversible-ir-vm',
    stratum: 3,
    domain: 'bridge-compilers-reversible',
    lang: 'c11',
    title: 'Self-Verifying Reversible Register Machine & Bit-Exact Uncompute Engine',
    spec: 'Write a compact freestanding C11 reversible register instruction set (ADD, SUB, XOR, ROTL, CSWAP) with an assembler, forward executor, and automatic inverse uncomputer using zero history stack. Harness executes a 256-instruction program mixing arithmetic and conditional swaps, then runs the inverse pass and asserts 0-bit register difference against the initial state.',
  },
  {
    id: 's3-junction-daat-bridge',
    stratum: 3,
    domain: 'bridge-constraints-optics',
    lang: 'typescript',
    title: 'Exact Tree-Decomposition Constraint Propagator for Optical Material Laws',
    spec: 'Write a compact strict TypeScript module solving finite discrete physical material constraints (refractive index, dispersion, roughness, absorption compatibility) via two-pass junction-tree semi-join propagation and exact solution counting. Harness verifies exact agreement with brute-force enumeration across 40 random constraint graphs and empty-set detection on contradictory cycles.',
  },

  // Stratum 4: Adversarial Hardening & Roofline Synthesis
  {
    id: 's4-dynamic-band-scheduler',
    stratum: 4,
    domain: 'roofline-scheduling',
    lang: 'typescript',
    title: 'Void-Skipping Dynamic Scanline Band Work-Stealing Scheduler',
    spec: 'Write a compact strict TypeScript work-stealing scanline band scheduler partitioning viewport rows into dynamic bands, skipping provably empty #000000 bands in O(1), and assembling out-of-order lane completions into a deterministic frame digest. Harness asserts identical assembled bytes across 1, 2, 4, and 6 out-of-order lanes and zero wasted bands on empty margins.',
  },
  {
    id: 's4-boundary-decoder-siege',
    stratum: 4,
    domain: 'adversarial-hardening',
    lang: 'c11',
    title: 'Deterministic Truncation, Bit-Flip & Splice Boundary Siege Harness',
    spec: 'Write a compact freestanding C11 authenticated binary container codec (magic, length, epoch, keyed SipHash-2-4 tag, payload) paired with an exhaustive siege harness testing every prefix truncation, every single-bit flip across header and payload, oversized lengths, and cross-epoch splice attacks. Harness asserts 100% rejection of every altered input and 100% acceptance of valid controls.',
  },
  {
    id: 's4-welch-timing-auditor',
    stratum: 4,
    domain: 'crypto-timing',
    lang: 'c11',
    title: 'Online Welford-Welch T-Statistic Timing Uniformity Auditor',
    spec: 'Write a compact freestanding C11 module computing numerically stable single-pass Welford mean/variance and Welch two-sample t-statistics comparing constant-time byte equality against an explicit early-exit comparator sensitivity control over randomized interleaved classes. Harness asserts finite t-statistics, verifies the leaky control triggers |t| > 5 on synthetic timing separation, and confirms constant-time equivalence.',
  },
  {
    id: 's4-static-closure-analyzer',
    stratum: 4,
    domain: 'meta-compilers',
    lang: 'python',
    title: 'AST-Verified Closed-Unit Dependency Graph & Free-Symbol Analyzer',
    spec: 'Write a compact self-contained Python 3 stdlib module using ast and symtable to parse Python source units, compute exact top-level dependency graphs, identify every unbound free symbol, and emit minimal closed executable slices in topological order. Harness verifies exact closure on multi-function chains and fail-closed rejection when an external free variable is planted.',
  },
];


// Curated net-new broad-horizon expansion queue (zero overlap with Cycles 1-29):
// spans meta-verification, storage engines, distributed consensus, compilers, cryptography,
// computational geometry, acoustics/DSP, robotics/control, symbolic/numerical algebra, and systems.
const EXPANSION_COMMISSIONS = [
  // Wave A: Meta-Verification, Compilers & Symbolic Logic
  {
    id: 'e1-egraph-congruence-saturation',
    stratum: 5,
    domain: 'meta-verification',
    lang: 'python',
    title: 'E-Graph Equality Saturation & Congruence Closure Rewriter',
    spec: 'Write a compact Python 3 stdlib e-graph engine with union-find e-classes, hash-consed e-nodes, congruence-closure rebuilding, bottom-up pattern matching, and cost-based extraction for algebraic expression simplification (e.g. (a*2)/2 -> a, x+0 -> x, commutativity/associativity). Harness asserts optimal extraction, equivalence invariance across rewrite orders, and a negative check verifying non-equivalent expressions remain in disjoint e-classes.',
  },
  {
    id: 'e1-stratified-datalog-seminaive',
    stratum: 5,
    domain: 'meta-verification',
    lang: 'python',
    title: 'Stratified Semi-Naive Datalog Deductive Engine with Negation',
    spec: 'Write a compact Python 3 stdlib stratified Datalog engine supporting conjunctive rules, stratified negation, semi-naive delta fixpoint iteration, and dependency-graph cycle rejection for unstratifiable negation. Harness verifies exact transitive closure, unreachable-node stratified negation, reachability parity against brute force, and fail-closed rejection of negative recursion cycles.',
  },
  {
    id: 'e1-hindley-milner-unification',
    stratum: 5,
    domain: 'compilers-wasm',
    lang: 'typescript',
    title: 'Hindley-Milner Algorithm W Polymorphic Type Unifier with Occurs Check',
    spec: 'Write a compact strict TypeScript implementation of Hindley-Milner polymorphic type unification (let-polymorphism, generalization, instantiation, substitution composition, and Robinson unification with occurs check) over a lambda-calculus AST. Harness verifies identity/compose/map polymorphic principal types and fail-closed rejection of infinite recursive types (lambda x. x x) and type mismatches.',
  },
  {
    id: 'e1-ssa-dominance-phi-placement',
    stratum: 5,
    domain: 'compilers-wasm',
    lang: 'typescript',
    title: 'Cooper-Harvey-Kennedy Dominator Tree & Minimal SSA Phi Placement',
    spec: 'Write a compact strict TypeScript CFG analyzer computing immediate dominators via Cooper-Harvey-Kennedy iterative algorithm, dominance frontiers, iterated dominance frontiers (IDF), and minimal SSA phi-node insertion with variable renaming. Harness verifies diamond, nested-loop, and irreducible-edge CFGs against reference dominance matrices and rejects unreachable malformed blocks.',
  },
  {
    id: 'e1-abstract-interval-analyzer',
    stratum: 5,
    domain: 'meta-verification',
    lang: 'python',
    title: 'Abstract Interpretation Interval Domain Analyzer with Widening & Narrowing',
    spec: 'Write a compact Python 3 stdlib abstract interpreter over a small imperative CFG language using the integer interval lattice [lo, hi] with sound arithmetic transfer functions, branch condition refinement, Kleene widening for loop termination, and narrowing passes. Harness proves sound enclosure of concrete execution traces across 100 inputs, loop convergence, and division-by-zero alarm detection.',
  },
  {
    id: 'e1-earley-cfg-parser-sppf',
    stratum: 5,
    domain: 'protocols-parsers',
    lang: 'typescript',
    title: 'General Context-Free Earley Recognizer & Ambiguous Parse Forest Builder',
    spec: 'Write a compact strict TypeScript Earley parser handling arbitrary context-free grammars including left recursion, epsilon rules, and ambiguous arithmetic grammars, emitting structured parse derivations. Harness verifies left-recursive expressions, balanced nested structures, nullable chains, and fail-closed rejection of malformed inputs with exact error position.',
  },

  // Wave B: Storage Engines, Distributed Consensus & Systems
  {
    id: 'e2-btree-split-merge-cursor',
    stratum: 5,
    domain: 'storage-engines',
    lang: 'c11',
    title: 'Fixed-Page B+Tree Index with Node Split, Leaf Borrow/Merge & Range Cursor',
    spec: 'Write a compact freestanding C11 B+Tree over uint64_t keys/values using a fixed preallocated page pool supporting insert with split, delete with sibling borrow/merge, point lookup, and ordered range scan via linked leaves. Harness inserts/deletes 2000 pseudo-random keys, asserts B+Tree balance/ordering invariants after every mutation, verifies exact match against a sorted reference array, and confirms zero leaked pages.',
  },
  {
    id: 'e2-lsm-leveled-compaction-bloom',
    stratum: 5,
    domain: 'storage-engines',
    lang: 'c11',
    title: 'LSM-Tree MemTable, SSTable Run Merger & Kirsch-Mitzenmacher Bloom Filter',
    spec: 'Write a compact freestanding C11 in-memory LSM-tree with sorted MemTable, tombstone-preserving multi-way k-merge compaction into leveled immutable runs, and double-hashed Bloom filters per run. Harness verifies point lookups across overwrites and deletes, exact compaction parity, zero false negatives on Bloom filters, and bounded false-positive rate.',
  },
  {
    id: 'e2-raft-consensus-state-machine',
    stratum: 5,
    domain: 'distributed-crdt',
    lang: 'typescript',
    title: 'Deterministic Raft Consensus Leader Election, Log Matching & Partition Safety',
    spec: 'Write a compact strict TypeScript deterministic Raft state machine (Follower/Candidate/Leader transitions, RequestVote with log up-to-date check, AppendEntries consistency check, commitIndex advancement) plus a simulated 5-node network with message drops and network partitions. Harness asserts Election Safety (at most one leader per term), Log Matching, and State Machine Safety across leader crashes and partition healing.',
  },
  {
    id: 'e2-merkle-prolly-set-sync',
    stratum: 5,
    domain: 'distributed-crdt',
    lang: 'typescript',
    title: 'Content-Defined Merkle Search Tree for Sublinear Set Reconciliation',
    spec: 'Write a compact strict TypeScript history-independent Merkle search tree (key-hash level assignment + deterministic node digests) enabling two diverging replicas to identify differing keys in O(d log N) round-trip exchanges. Harness verifies history-independence across shuffled insertion orders, exact delta recovery between two 500-key sets differing by 7 entries, and 1-bit tamper detection.',
  },
  {
    id: 'e2-roaring-compressed-bitmap',
    stratum: 5,
    domain: 'storage-engines',
    lang: 'c11',
    title: 'Roaring Compressed Bitmap Hybrid Array/Bitset Container & Set Algebra',
    spec: 'Write a compact freestanding C11 Roaring bitmap storing 32-bit integers in 16-bit high-key chunks switching automatically between sorted uint16_t arrays (<=4096) and 8 KiB bitsets, supporting union, intersection, difference, and exact cardinality. Harness verifies bit-exact set algebra across sparse, dense, and mixed distributions against a reference bitset plus compression advantage on sparse data.',
  },
  {
    id: 'e2-epoch-rcu-reclaimer',
    stratum: 5,
    domain: 'systems-memory',
    lang: 'c11',
    title: 'Three-Epoch Lock-Free RCU Reclamation & Safe Defer-Free Arena',
    spec: 'Write a compact freestanding C11 three-epoch RCU reclamation engine over fixed thread slots and per-epoch retire bags using C11 stdatomic fences, guaranteeing no retired slot is reclaimed while any active reader observes an older epoch. Harness simulates interleaved readers, stalled readers, and 10000 retire/advance cycles asserting zero premature reclamation and complete cleanup once readers advance.',
  },

  // Wave C: Verifiable Cryptography & Wire Codecs
  {
    id: 'e3-blake3-merkle-hasher',
    stratum: 5,
    domain: 'crypto-verifiable',
    lang: 'c11',
    title: 'Freestanding BLAKE3 Chunked Merkle Tree Cryptographic Hash & XOF',
    spec: 'Write a compact freestanding C11 implementation of the official BLAKE3 compression function, 1024-byte chunk chaining, parent Merkle tree node folding, and arbitrary-length XOF output. Harness verifies official BLAKE3 test vectors for empty input, 1-byte, 64-byte, 1025-byte (multi-chunk), and 3072-byte inputs bit-for-bit, plus 1-bit avalanche sensitivity.',
  },
  {
    id: 'e3-keccak-f1600-sponge-sha3',
    stratum: 5,
    domain: 'crypto-verifiable',
    lang: 'c11',
    title: 'Freestanding Keccak-f[1600] Permutation, SHA3-256 & SHAKE256 Sponge',
    spec: 'Write a compact freestanding C11 Keccak-f[1600] 24-round permutation (theta, rho, pi, chi, iota) implementing FIPS 202 SHA3-256 and SHAKE256 extendable-output sponge. Harness verifies exact official NIST FIPS 202 test vectors for "", "abc", and 200-byte multi-rate inputs, plus domain separation between SHA3-256 and SHAKE256.',
  },
  {
    id: 'e3-x25519-montgomery-ladder',
    stratum: 5,
    domain: 'crypto-verifiable',
    lang: 'c11',
    title: 'Constant-Time Curve25519 X25519 Scalar Multiplication via Montgomery Ladder',
    spec: 'Write a compact freestanding C11 constant-time GF(2^255 - 19) field arithmetic and RFC 7748 X25519 Montgomery ladder with conditional swap (cswap) and clamping. Harness verifies both RFC 7748 Section 5.2 official scalar-multiplication test vectors, Diffie-Hellman shared-secret commutativity across random keypairs, and rejection of all-zero low-order points.',
  },
  {
    id: 'e3-lz77-huffman-codec',
    stratum: 5,
    domain: 'compression-codecs',
    lang: 'c11',
    title: 'Lossless LZ77 Hash-Chain Sliding Window + Canonical Huffman Codec',
    spec: 'Write a compact freestanding C11 lossless encoder and fail-closed decoder combining a 4 KiB hash-chained LZ77 matcher with canonical Huffman coding over literals/lengths and distances. Harness verifies 0-bit round-trip fidelity on repetitive text, structured binary telemetry, and incompressible random bytes, >2.5x compression on structured data, and fail-closed rejection on truncated/corrupted bitstreams.',
  },
  {
    id: 'e3-wasm-stack-vm-validator',
    stratum: 5,
    domain: 'compilers-wasm',
    lang: 'typescript',
    title: 'Minimal WebAssembly Binary Decoder, Stack Type Validator & Interpreter',
    spec: 'Write a compact strict TypeScript WebAssembly binary decoder (LEB128, type/function/code sections), fail-closed stack-height/type validator, and deterministic i32/i64 stack interpreter supporting arithmetic, locals, blocks, loops, branches, and calls. Harness executes recursive factorial and iterative Fibonacci encoded as real WASM binary bytes and rejects stack underflow and invalid opcodes.',
  },
  {
    id: 'e3-patience-diff-3way-merge',
    stratum: 5,
    domain: 'protocols-parsers',
    lang: 'typescript',
    title: 'Patience LCS Diff Engine & Conflict-Aware Three-Way Line Merger',
    spec: 'Write a compact strict TypeScript Patience diff engine (anchoring on unique common lines via longest increasing subsequence) coupled with a deterministic three-way merger (base, ours, theirs) that merges disjoint edits cleanly and flags overlapping conflicts with exact line ranges. Harness verifies patch apply/invert round-trips, clean non-overlapping merges, and conflict detection on colliding hunks.',
  },

  // Wave D: Computational Geometry, CAD & Studio Optics
  {
    id: 'e4-halfedge-euler-manifold',
    stratum: 5,
    domain: 'cad-optics',
    lang: 'c11',
    title: 'Half-Edge Manifold Mesh with Euler Characteristic & Loop Subdivision',
    spec: 'Write a compact freestanding C11 half-edge triangle mesh container supporting edge-flip, Loop subdivision step, watertight twin verification, signed volume calculation, and Euler characteristic V - E + F == 2. Harness builds an icosahedron/tetrahedron, runs 2 subdivision passes, asserts watertight twin involution on every half-edge, Euler == 2, positive volume convergence, and rejects non-manifold topology.',
  },
  {
    id: 'e4-bowyer-watson-delaunay',
    stratum: 5,
    domain: 'cad-optics',
    lang: 'c11',
    title: 'Exact-Predicate Bowyer-Watson 2D Delaunay Triangulation & Voronoi Dual',
    spec: 'Write a compact freestanding C11 Bowyer-Watson incremental 2D Delaunay triangulator with robust orientation/incircle predicates and Voronoi circumcenter dual extraction. Harness triangulates 120 non-degenerate points, asserts the empty-circumcircle Delaunay invariant across every triangle against every point, checks total triangulated area equals convex hull area, and rejects collinear degenerate queries.',
  },
  {
    id: 'e4-spectral-dispersion-path',
    stratum: 5,
    domain: 'optics-radiometry',
    lang: 'c11',
    title: 'Hero-Wavelength Spectral CIE XYZ to Linear sRGB Glass Dispersion Integrator',
    spec: 'Write a compact freestanding C11 hero-wavelength spectral radiometry integrator mapping 4 stratified wavelengths in [380nm, 780nm] through Sellmeier crown/flint glass refraction and Beer-Lambert absorption into CIE 1931 XYZ and clamped linear sRGB. Harness verifies flat-spectrum white-balance preservation, chromatic angular separation across Sellmeier coefficients, energy conservation, and non-negativity.',
  },
  {
    id: 'e4-rtree-spatial-index',
    stratum: 5,
    domain: 'spatial-indexing',
    lang: 'c11',
    title: 'Fixed-Arena 3D R-Tree with Quadratic Split, AABB Overlap & k-NN Priority Search',
    spec: 'Write a compact freestanding C11 3D R-Tree supporting insert with Guttman quadratic split, exact AABB window queries, and best-first mindist k-nearest-neighbor search over a preallocated node pool. Harness indexes 500 3D bounding boxes, asserts 100% recall/precision parity against brute-force scan across 50 random window and k-NN queries, and verifies bounding-box containment invariants.',
  },
  {
    id: 'e4-marching-tetrahedra-iso',
    stratum: 5,
    domain: 'cad-optics',
    lang: 'c11',
    title: 'Watertight Marching Tetrahedra 3D Isosurface Extractor with Exact Normals',
    spec: 'Write a compact freestanding C11 Marching Tetrahedra extractor decomposing each voxel cube into 6 consistent tetrahedra so extracted triangle meshes are guaranteed crack-free without ambiguous face cases, computing area-weighted vertex normals. Harness extracts a sphere and torus SDF isosurface, asserts closed edge-pairing counts (every edge shared by 2 faces), surface area accuracy within 2%, and zero NaN normals.',
  },
  {
    id: 'e4-digital-waveguide-resonator',
    stratum: 5,
    domain: 'acoustics-dsp',
    lang: 'c11',
    title: 'Lossless Kelly-Lochbaum Digital Waveguide String & Dispersion Allpass Filter',
    spec: 'Write a compact freestanding C11 physical-modeling digital waveguide synthesizer with fractional Thiran allpass delay interpolation, passive two-port scattering junctions, and stiff-string dispersion allpass filter. Harness asserts exact passive energy non-growth (sum of squared wave variables never exceeds initial pluck energy), fundamental pitch accuracy within 0.5 cents via zero-crossing/autocorrelation, and stability under extreme stiffness.',
  },

  // Wave E: Robotics, Numerical Linear Algebra & Control
  {
    id: 'e5-unscented-kalman-filter',
    stratum: 5,
    domain: 'robotics-control',
    lang: 'c11',
    title: 'Square-Root Unscented Kalman Filter (UKF) for Nonlinear Range-Bearing Tracking',
    spec: 'Write a compact freestanding C11 Unscented Kalman Filter with Cholesky sigma-point generation, nonlinear constant-turn motion prediction, and range-bearing measurement updates with angle wrapping. Harness tracks a curved 2D trajectory over 120 noisy steps, asserts covariance symmetry and positive-definiteness at every step, verifies RMSE reduction >2x over raw noisy measurements, and rejects non-SPD initial covariance.',
  },
  {
    id: 'e5-featherstone-rnea-dynamics',
    stratum: 5,
    domain: 'robotics-control',
    lang: 'c11',
    title: 'Spatial-Vector Recursive Newton-Euler (RNEA) Articulated Rigid-Body Dynamics',
    spec: 'Write a compact freestanding C11 6D spatial-vector Recursive Newton-Euler Algorithm computing exact inverse dynamics joint torques for an N-link revolute articulated manipulator under gravity. Harness verifies exact static gravity torque balance against analytical planar 2-link and 3-link formulas to <1e-12, kinetic energy power identity tau^T qdot == dE/dt, and zero torque in free-fall.',
  },
  {
    id: 'e5-preconditioned-cg-cholesky',
    stratum: 5,
    domain: 'symbolic-algebra',
    lang: 'c11',
    title: 'CSR Sparse Preconditioned Conjugate Gradient & Incomplete Cholesky Solver',
    spec: 'Write a compact freestanding C11 Compressed Sparse Row (CSR) matrix solver implementing Jacobi/IC(0) Preconditioned Conjugate Gradient for symmetric positive-definite (SPD) linear systems (such as 2D Poisson grids). Harness solves a 25x25 2D discrete Laplacian (625 unknowns) to residual <1e-10, verifies faster convergence than unpreconditioned CG, and detects non-SPD indefiniteness fail-closed.',
  },
  {
    id: 'e5-householder-qr-svd',
    stratum: 5,
    domain: 'symbolic-algebra',
    lang: 'python',
    title: 'Householder Bidiagonalization & Golub-Kahan Implicit QR SVD Solver',
    spec: 'Write a compact Python 3 stdlib dense linear algebra solver implementing Householder QR decomposition and Golub-Kahan implicit-shift singular value decomposition (A = U * diag(S) * V^T) with rank-revealing pseudoinverse. Harness verifies reconstruction ||A - U S V^T||_F < 1e-11, orthogonality ||U^T U - I||_F < 1e-11 and ||V^T V - I||_F < 1e-11 across tall, wide, and rank-deficient matrices.',
  },
  {
    id: 'e5-mpc-active-set-qp',
    stratum: 5,
    domain: 'robotics-control',
    lang: 'c11',
    title: 'Primal Active-Set Box-Constrained Quadratic Program & Receding-Horizon MPC',
    spec: 'Write a compact freestanding C11 active-set / projected-gradient QP solver for strictly convex box-constrained problems min 0.5*x^T H x + g^T x s.t. lb <= x <= ub driving a receding-horizon MPC double-integrator controller. Harness asserts KKT optimality conditions within 1e-7, strict actuator constraint satisfaction across 80 control steps, state convergence to origin, and rejection of lb > ub infeasible bounds.',
  },
  {
    id: 'e5-lanczos-tridiagonal-eigen',
    stratum: 5,
    domain: 'symbolic-algebra',
    lang: 'python',
    title: 'Reorthogonalized Lanczos Tridiagonalization & Implicit QR Symmetric Eigensolver',
    spec: 'Write a compact Python 3 stdlib Lanczos iteration with full Gram-Schmidt reorthogonalization and implicit Wilkinson-shift QR tridiagonal eigensolver extracting extremal eigenvalues and eigenvectors of large sparse symmetric matrices. Harness verifies Rayleigh-Ritz residual ||A v - lambda v|| < 1e-10, eigenvector orthogonality, and exact agreement with analytical spectrum of a 1D discrete Laplacian.',
  },

  // Wave F: High-Trust Systems, Algorithms & Exact Math
  {
    id: 'e6-hamt-persistent-map',
    stratum: 5,
    domain: 'systems-memory',
    lang: 'typescript',
    title: '32-Way Bitmap-Indexed Persistent HAMT Immutable Map with Structural Sharing',
    spec: 'Write a compact strict TypeScript Hash Array Mapped Trie (HAMT) using 5-bit level branching and popcount bitmap compression supporting persistent set, get, delete, and hash-collision leaf nodes without mutating prior snapshots. Harness verifies 1000 interleaved inserts/deletes across 20 historical versions, proving prior snapshots stay 100% immutable and match reference Maps identically.',
  },
  {
    id: 'e6-slab-magazine-allocator',
    stratum: 5,
    domain: 'systems-memory',
    lang: 'c11',
    title: 'Zero-Fragmentation Multi-Class Slab Allocator with Quarantine & Poison Check',
    spec: 'Write a compact freestanding C11 fixed-arena slab allocator managing multiple size classes (16B..512B) with intrusive freelist, alignment enforcement, double-free bitmap guard, and poison-byte use-after-free detection. Harness executes 20000 randomized alloc/write/verify/free cycles asserting zero overlapping addresses, 100% double-free rejection, and zero leaked slots at teardown.',
  },
  {
    id: 'e6-gf2-poly-gcd-factor',
    stratum: 5,
    domain: 'exact-algebra',
    lang: 'python',
    title: 'Exact Polynomial Ring Arithmetic, Extended GCD & Cantor-Zassenhaus Over F_p',
    spec: 'Write a compact Python 3 stdlib finite-field polynomial algebra engine over F_p[x] implementing exact division, extended Euclidean GCD, square-free factorization, and distinct-degree + Cantor-Zassenhaus equal-degree factorization. Harness factors random products of irreducible polynomials over F_101 and F_65521, asserting product reconstruction == original monic polynomial and coprime Bezout identity.',
  },
  {
    id: 'e6-stft-phase-vocoder-ola',
    stratum: 5,
    domain: 'acoustics-dsp',
    lang: 'c11',
    title: 'Exact Constant-Overlap-Add (COLA) Radix-2 FFT STFT Spectral Filter & Resynthesizer',
    spec: 'Write a compact freestanding C11 radix-2 Cooley-Tukey FFT paired with Hann-windowed 75%-overlap Short-Time Fourier Transform (STFT) analysis and overlap-add (OLA) resynthesis. Harness asserts Parseval energy conservation, unity-filter perfect reconstruction error <1e-6 across multi-tone signals after startup transient, and clean notch attenuation of a targeted harmonic bin.',
  },
  {
    id: 'e6-deterministic-des-kernel',
    stratum: 5,
    domain: 'systems-concurrency',
    lang: 'typescript',
    title: 'Deterministic Binary-Heap Discrete-Event Simulation Kernel with Lamport Tie-Break',
    spec: 'Write a compact strict TypeScript deterministic discrete-event simulation scheduler using an indexed binary min-heap keyed by (timestamp, sequenceId), supporting event cancellation, causal trace hashing, and exact snapshot replay. Harness runs a multi-server M/M/1 queueing network with 2000 events, verifying monotonic event timestamps, bit-identical replay hashes across independent runs, and cancellation integrity.',
  },
  {
    id: 'e6-shrinking-property-fuzzer',
    stratum: 5,
    domain: 'meta-verification',
    lang: 'python',
    title: 'Deterministic SplitMix64 Property-Based Test Generator & Delta-Debugging Shrinker',
    spec: 'Write a compact Python 3 stdlib property-based fuzzing and automated minimal-counterexample shrinking engine (generating structured integers, lists, trees, and byte buffers with deterministic seeds and binary-search/ddmin shrinking). Harness proves reproducibility from a single uint64 seed, shrinks a planted buggy sorting/parser counterexample down to minimal size <= 3 elements, and passes valid invariants cleanly.',
  },
  {
    id: 'e6-dinic-maxflow-mincut',
    stratum: 5,
    domain: 'exact-solvers',
    lang: 'c11',
    title: 'Dinic Level-Graph Max-Flow Min-Cut Solver with Conservation & Cut Certificate',
    spec: 'Write a compact freestanding C11 Dinic max-flow algorithm with BFS level graphs, current-arc DFS pointers, and automatic S-T minimum-cut certificate extraction. Harness verifies exact Max-Flow == Min-Cut capacity theorem, flow conservation at every interior node, capacity bounds on every edge, and bipartite matching optimality across 30 random directed flow networks.',
  },
  {
    id: 'e6-exact-decimal-ledger',
    stratum: 5,
    domain: 'exact-algebra',
    lang: 'typescript',
    title: 'Exact BigInt Double-Entry Financial Ledger with Banker Rounding & Conservation Proof',
    spec: 'Write a compact strict TypeScript fixed-point BigInt double-entry accounting and proportional split engine using half-to-even banker rounding plus deterministic remainder allocation. Harness processes 500 multi-leg journal entries, asserts exact zero-sum trial balance across all accounts at every tick, exact penny-conservation on arbitrary N-way fee splits, and fail-closed rejection of unbalanced entries.',
  },

// Wave G: Compilers, Graph Algorithms & Numerical Solvers
  {
    id: 'e7-tarjan-scc-toposort',
    stratum: 6,
    domain: 'compilers-wasm',
    lang: 'c11',
    title: 'Iterative Tarjan Strongly Connected Components & Condensation DAG Order',
    spec: 'Write a compact freestanding C11 iterative (non-recursive stack) Tarjan strongly connected components algorithm over CSR directed graphs emitting component IDs in exact reverse topological condensation order. Harness tests cycles, nested SCCs, disconnected components, and 500-node random graphs, verifying every cross-SCC edge flows strictly forward and rejecting out-of-range vertex edges.',
  },
  {
    id: 'e7-edmonds-blossom-matching',
    stratum: 6,
    domain: 'exact-solvers',
    lang: 'python',
    title: 'Edmonds Blossom Maximum Cardinality Matching on General Undirected Graphs',
    spec: 'Write a compact Python 3 stdlib Edmonds Blossom algorithm finding maximum-cardinality matchings on arbitrary non-bipartite undirected graphs with odd-cycle blossom contraction and augmenting path lifting. Harness verifies optimality against exhaustive brute force on 40 random 10-vertex non-bipartite graphs, odd-cycle Petersen/pentagon graphs, and valid disjoint edge invariants.',
  },
  {
    id: 'e7-suffix-automaton-lcp',
    stratum: 6,
    domain: 'protocols-parsers',
    lang: 'c11',
    title: 'Linear-Time Suffix Automaton (SAM) with Distinct Substring & Longest Common Substring Queries',
    spec: 'Write a compact freestanding C11 suffix automaton over ASCII byte strings using fixed preallocated state arenas supporting O(N) construction, exact distinct substring count, occurrence multiplicity propagation, and O(M) longest common substring lookup. Harness asserts exact parity with O(N^2) brute-force substring sets on periodic, Fibonacci, and random strings plus arena-overflow fail-closed rejection.',
  },
  {
    id: 'e7-aho-corasick-dfa-stream',
    stratum: 6,
    domain: 'protocols-parsers',
    lang: 'typescript',
    title: 'Aho-Corasick Multi-Pattern Failure-Link Automaton & Streaming Match Scanner',
    spec: 'Write a compact strict TypeScript Aho-Corasick automaton compiling arbitrary keyword dictionaries into a full transition/failure/output-link DFA that streams chunked byte/string inputs without missing cross-chunk boundary matches. Harness asserts 100% match parity against naive scanning across overlapping patterns, prefix/suffix nesting, and arbitrary 1-byte vs multi-byte chunk splits.',
  },
  {
    id: 'e7-gjk-epa-convex-distance',
    stratum: 6,
    domain: 'cad-optics',
    lang: 'c11',
    title: '3D GJK Closest-Point Distance & Expanding Polytope (EPA) Penetration Solver',
    spec: 'Write a compact freestanding C11 Gilbert-Johnson-Keerthi (GJK) simplex distance algorithm paired with Expanding Polytope Algorithm (EPA) minimum translation vector extraction for 3D convex polytopes. Harness verifies exact separating distance between shifted cubes/tetrahedra, penetration depth and normal direction on overlapping bodies, and symmetry under object swap.',
  },
  {
    id: 'e7-hungarian-kuhn-munkres',
    stratum: 6,
    domain: 'exact-solvers',
    lang: 'c11',
    title: 'Exact Integer Kuhn-Munkres (Hungarian) Minimum-Cost Assignment & Dual Certificate',
    spec: 'Write a compact freestanding C11 O(N^3) exact int64 Kuhn-Munkres assignment solver computing minimum-weight perfect matchings and dual potentials (u, v) satisfying u[i] + v[j] <= cost[i][j] with equality on every matched edge. Harness asserts primal-dual zero duality gap across 60 random matrices up to 32x32 and verifies optimality against brute-force permutations on 7x7 instances.',
  },

  // Wave H: Cryptography, Coding Theory & Storage
  {
    id: 'e8-ed25519-rfc8032-verify',
    stratum: 6,
    domain: 'crypto-verifiable',
    lang: 'c11',
    title: 'Freestanding Twisted Edwards Curve25519 Point Arithmetic & Subgroup Order Check',
    spec: 'Write a compact freestanding C11 extended homogeneous twisted Edwards coordinate (X:Y:Z:T) point addition, doubling, constant-time scalar multiplication over GF(2^255-19), and compressed 32-byte point encode/decode with canonical field range check. Harness verifies basepoint order L*B == identity, associativity (a+b)*B == a*B + b*B across random scalars, encode/decode round-trip, and rejection of non-canonical encodings.',
  },
  {
    id: 'e8-gf256-cauchy-erasure-mds',
    stratum: 6,
    domain: 'compression-codecs',
    lang: 'c11',
    title: 'Systematic GF(2^8) Cauchy Reed-Solomon MDS Erasure Codec (k Data + m Parity)',
    spec: 'Write a compact freestanding C11 GF(2^8) (0x11d) systematic Cauchy matrix erasure encoder and Gaussian-inversion decoder recovering any k surviving shards out of k+m total shards with bit-exact integrity. Harness tests all C(8,4)=70 four-shard erasure patterns on 1 KiB stripes, asserts 0-bit recovery error, and fails closed when fewer than k shards survive.',
  },
  {
    id: 'e8-cuckoo-filter-fingerprint',
    stratum: 6,
    domain: 'storage-engines',
    lang: 'c11',
    title: 'Fixed-Arena Cuckoo Filter with Alternate-Bucket XOR Eviction & Deletion Safety',
    spec: 'Write a compact freestanding C11 Cuckoo filter using 4-slot buckets and 16-bit non-zero fingerprints with partial-key XOR relocation (i2 = i1 ^ hash(fp)) supporting insert, lookup, and delete with zero false negatives. Harness inserts 4000 keys, deletes half, verifies 100% recall on remaining keys, bounded false-positive rate <0.1%, and clean full-table rejection without infinite kick loops.',
  },
  {
    id: 'e8-skip-list-mvcc-snapshot',
    stratum: 6,
    domain: 'storage-engines',
    lang: 'typescript',
    title: 'Deterministic Arena Skip-List with MVCC Snapshot Isolation & Range Cursors',
    spec: 'Write a compact strict TypeScript deterministic skip-list (seeded PRNG tower heights) supporting multi-version concurrency control (MVCC) read timestamps, point-in-time snapshot isolation, write-write conflict detection, and ordered range scans. Harness simulates interleaved transactions across 500 keys verifying serializable snapshot reads, historical version immutability, and write-conflict abort detection.',
  },
  {
    id: 'e8-hyperloglog-cardinality',
    stratum: 6,
    domain: 'storage-engines',
    lang: 'c11',
    title: 'HyperLogLog++ Register Sketch with Linear-Counting Small-Range & Exact Merge',
    spec: 'Write a compact freestanding C11 14-bit precision (16384 registers) HyperLogLog sketch using SplitMix64 hashing, harmonic-mean bias correction, small-range linear counting, and lossless max-register union merge. Harness estimates cardinalities from 50 to 100000 distinct items within 2.5% relative error, verifies exact merge commutativity/idempotence, and rejects mismatched precision merges.',
  },
  {
    id: 'e8-merkle-mountain-range',
    stratum: 6,
    domain: 'crypto-verifiable',
    lang: 'typescript',
    title: 'Append-Only Merkle Mountain Range (MMR) with O(log N) Inclusion & Peak Bagging',
    spec: 'Write a compact strict TypeScript Merkle Mountain Range append-only authenticated log using SHA-256 (node:crypto) with deterministic post-order node indexing, peak bagging root commitment, and O(log N) inclusion proof generation and verification. Harness appends 257 leaves, verifies inclusion proofs at every leaf index (powers of two and odd sizes), and asserts 100% rejection on 1-bit proof/leaf mutations.',
  },

  // Wave I: Signal Processing, Physics & Geometry
  {
    id: 'e9-biquad-sos-butterworth-iir',
    stratum: 6,
    domain: 'acoustics-dsp',
    lang: 'c11',
    title: 'Bilinear-Transform Cascaded Second-Order Sections (SOS) Butterworth IIR Filterbank',
    spec: 'Write a compact freestanding C11 Direct-Form II Transposed cascaded biquad IIR filterbank synthesizing arbitrary even-order (2..8) lowpass/highpass Butterworth sections via pre-warped bilinear transform. Harness measures frequency response via steady-state sinusoids confirming -3.01 dB exact cutoff within 0.05 dB, >40 dB stopband attenuation at 2x cutoff for order 8, and bounded-input stability.',
  },
  {
    id: 'e9-cubic-hermite-catmull-rom-arc',
    stratum: 6,
    domain: 'cad-optics',
    lang: 'c11',
    title: 'Centripetal Catmull-Rom 3D Spline with Gauss-Legendre Arc-Length & Parallel Transport Frames',
    spec: 'Write a compact freestanding C11 centripetal (alpha=0.5) Catmull-Rom 3D spline evaluator with 5-point Gauss-Legendre arc-length quadrature, Newton arc-length inversion, and Bishop rotation-minimizing parallel transport frames (zero Frenet inflection flips). Harness verifies cusp-free interpolation through control points, orthonormal right-handed frames (det==+1, err<1e-12), and uniform speed arc-length reparameterization.',
  },
  {
    id: 'e9-rk4-symplectic-yoshida4',
    stratum: 6,
    domain: 'reversible-dynamics',
    lang: 'c11',
    title: 'Fourth-Order Time-Reversible Yoshida Symplectic Integrator for Kepler & Coupled Oscillators',
    spec: 'Write a compact freestanding C11 4th-order Yoshida symplectic composition integrator for separable Hamiltonian systems compared directly against standard RK4 on eccentric Kepler orbits. Harness runs 10000 steps confirming bounded oscillatory energy error (<1e-7) and exact angular momentum conservation (<1e-12) for Yoshida-4, exact forward/backward time-reversal symmetry, and demonstrates secular energy drift in non-symplectic control.',
  },
  {
    id: 'e9-earclip-polygon-triangulate',
    stratum: 6,
    domain: 'cad-optics',
    lang: 'typescript',
    title: 'Exact-Orientation Ear-Clipping Triangulator for Non-Convex Polygons with Holes',
    spec: 'Write a compact strict TypeScript simple-polygon triangulator supporting concave outlines and interior holes via bridge-edge elimination and robust CCW ear clipping. Harness verifies exact signed area conservation (sum of triangle areas == polygon minus holes within 1e-12), triangle count == N - 2 + 2*H, strictly positive CCW winding on every triangle, and rejection of self-intersecting polygons.',
  },
  {
    id: 'e9-spectral-blackbody-planck',
    stratum: 6,
    domain: 'optics-radiometry',
    lang: 'c11',
    title: 'Physical Planck Blackbody Radiance, Wien Peak & CIE Chromaticity Whitepoint Integrator',
    spec: 'Write a compact freestanding C11 Planck spectral radiance law B(lambda, T) integrator over [380nm, 780nm] mapping color temperature T in [1500K, 25000K] to CIE 1931 (x, y) chromaticity and normalized linear sRGB studio lamp tints. Harness verifies Stefan-Boltzmann T^4 scaling, Wien displacement law lambda_peak * T == 2.89777e-3 m*K within 0.2%, D65 whitepoint accuracy near 6504K, and rejection of T <= 0.',
  },
  {
    id: 'e9-lpc-levinson-durbin-lattice',
    stratum: 6,
    domain: 'acoustics-dsp',
    lang: 'c11',
    title: 'Levinson-Durbin Autocorrelation LPC & Reflection-Coefficient Lattice Stability Certifier',
    spec: 'Write a compact freestanding C11 Levinson-Durbin Toeplitz recursion computing Linear Predictive Coding (LPC) coefficients and PARCOR reflection coefficients k_m for order p<=32, converting to an exact all-pole / all-zero lattice filter pair. Harness verifies exact Toeplitz normal equations R*a == -r to <1e-12, Schur-Cohn stability |k_m| < 1 on positive-definite signals, and exact inverse-filter residual whitening.',
  },

  // Wave J: Distributed, Verification & Algebraic Geometry
  {
    id: 'e10-paxos-synod-quorum-safety',
    stratum: 6,
    domain: 'distributed-crdt',
    lang: 'typescript',
    title: 'Deterministic Single-Decree & Multi-Paxos Acceptor/Proposer Quorum Safety Simulator',
    spec: 'Write a compact strict TypeScript deterministic Multi-Paxos state machine (Prepare/Promise/Accept/Accepted phases with monotonic ballot tuples) driven across an adversarial 5-node network with dueling proposers, reordered packets, and minority failures. Harness asserts Agreement (no two learners ever decide distinct values for a slot), Validity, and Liveness once one proposer stabilizes.',
  },
  {
    id: 'e10-bdd-robdd-canonical-dag',
    stratum: 6,
    domain: 'meta-verification',
    lang: 'python',
    title: 'Reduced Ordered Binary Decision Diagram (ROBDD) with Unique Table, Apply & SatCount',
    spec: 'Write a compact Python 3 stdlib ROBDD engine with canonical unique table, memoized Shannon Apply (AND/OR/XOR/NOT), existential quantification, and exact model counting (#SAT). Harness proves tautology/equivalence checking via O(1) node-ID identity on De Morgan/distributive/adder circuits, exact #SAT count parity against truth tables up to 10 variables, and unsatisfiability detection.',
  },
  {
    id: 'e10-grobner-buchberger-rational',
    stratum: 6,
    domain: 'symbolic-algebra',
    lang: 'python',
    title: 'Exact Rational Multivariate Buchberger Grobner Basis & Ideal Membership Certifier',
    spec: 'Write a compact Python 3 stdlib exact Fraction multivariate polynomial engine under graded reverse lexicographic (grevlex) order implementing S-polynomials, multivariate division, Buchberger criteria, and reduced Grobner basis computation. Harness verifies exact ideal membership, zero remainders on all S-polynomial pairs, twisted-cubic implicitization, and distinct non-member rejection.',
  },
  {
    id: 'e10-quaternion-slerp-squad-so3',
    stratum: 6,
    domain: 'robotics-control',
    lang: 'c11',
    title: 'Unit Quaternion SO(3) Lie Exponential/Logarithm, Shortest-Arc SLERP & C1 SQUAD',
    spec: 'Write a compact freestanding C11 SO(3) Lie algebra engine implementing unit quaternion exp/log maps, shortest-hemisphere SLERP, Shoemake C1-continuous SQUAD cubic spline interpolation, and exact rotation matrix conversion. Harness verifies ||q|| == 1 within 1e-12, exp(log(q)) == q, constant angular velocity along SLERP, orthogonal R^T R == I with det(R) == +1, and antipodal q / -q invariance.',
  },
  {
    id: 'e10-cholesky-ldlt-rank1-update',
    stratum: 6,
    domain: 'symbolic-algebra',
    lang: 'c11',
    title: 'Exact LDL^T Cholesky Factorization with O(N^2) Rank-1 Update & Downdate Guard',
    spec: 'Write a compact freestanding C11 dense symmetric positive-definite LDL^T factorization with triangular solve and O(N^2) Gill-Golub-Murray-Saunders rank-1 update/downdate (A +- v*v^T). Harness asserts update/downdate parity with full O(N^3) refactorization to <1e-11 across 40 updates, exact round-trip after add-then-subtract, and fail-closed rejection of indefiniteness-inducing downdates.',
  },
  {
    id: 'e10-stm-tl2-optimistic-tx',
    stratum: 6,
    domain: 'systems-concurrency',
    lang: 'typescript',
    title: 'TL2-Style Optimistic Software Transactional Memory with Opacity & Read-Set Validation',
    spec: 'Write a compact strict TypeScript single-process deterministic TL2 transactional memory kernel (global version clock, per-location version locks, buffered write-sets, read-set opacity validation before commit) tested under interleaved adversarial transaction schedules. Harness proves atomic multi-account balance transfers (exact sum conservation across 500 interleaved txns), zero dirty reads, and automatic conflict abort + retry.',
  },
];

const HELD_OUT_TRANSFERS = [
  {
    id: 'xfer-glass-meniscus-caustic',
    language: 'c11',
    prompt: 'wet contact glass liquid fresnel refraction meniscus chromatic caustic photon energy conservation',
  },
  {
    id: 'xfer-reversible-q2044-hilbert',
    language: 'c11',
    prompt: 'reversible integer q20.44 feistel bijection hilbert 3d spatial hash momentum conservation',
  },
  {
    id: 'xfer-crypto-montgomery-n2gr',
    language: 'c11',
    prompt: 'montgomery batch16 modular inversion constant time boundary comparison golomb rice sparse delta codec',
  },
  {
    id: 'xfer-chladni-spline-typography',
    language: 'typescript',
    prompt: 'walsh hadamard chladni harmonic spectrum arc length spline calligraphy geometry',
  },
  {
    id: 'xfer-band-scheduler-state-stream',
    language: 'typescript',
    prompt: 'dynamic scanline band scheduler siphash reversible optical state packet stream',
  },
  {
    id: 'xfer-interval-bnb-unitary',
    language: 'c11',
    prompt: 'exact interval arithmetic branch and bound pruner reversible walsh hadamard h32 unitary core',
  },
  {
    id: 'xfer-compiler-wasm-ssa',
    language: 'typescript',
    prompt: 'ssa compiler bytecode wasm binary encoder register allocation type checker',
  },
  {
    id: 'xfer-storage-btree-wal-ans',
    language: 'c11',
    prompt: 'btree lsm write ahead log roaring bitset ans lossless compression storage engine',
  },
  {
    id: 'xfer-consensus-crdt-merkle',
    language: 'typescript',
    prompt: 'raft distributed consensus causal crdt vector clock merkle tree set reconciliation',
  },
  {
    id: 'xfer-sat-cdcl-egraph',
    language: 'python',
    prompt: 'cdcl sat solver watched literals egraph equality saturation datalog constraint solver',
  },
  {
    id: 'xfer-robotics-ik-mpc-kalman',
    language: 'c11',
    prompt: 'inverse kinematics lqr mpc rigid body dynamics kalman state estimation control',
  },
  {
    id: 'xfer-audio-dsp-cad-bvh',
    language: 'c11',
    prompt: 'modal acoustic waveguide polyphase filter bvh signed distance field microfacet brdf',
  },
];

const SYSTEM_CONTRACT = [
  'You are a sovereign systems and mathematical optics engineer working inside the Aquarius Softspace architecture.',
  'Author crisp, compact, freestanding, deterministic, zero-clutter code (~80-180 lines for the kernel, ~40-90 lines for the harness) directly executable on native Apple Silicon.',
  'C11: compile cleanly with `cc -O3 -std=c11 -Wall -Wextra -Werror` linking only `-lm`. Zero unused parameters, zero unused variables, zero sign-compare warnings, zero implicit narrowing.',
  'TypeScript: compile cleanly with `tsc --strict` and run in Node.js ESM with zero third-party imports.',
  'Python: standard library only, runs cleanly under `python3 -I`.',
  'Output STRICTLY these three sections and nothing else:',
  '### CONTRACT',
  'Plain key-value lines ONLY (NO code fences inside CONTRACT):',
  'IO_SIGNATURE: <one-line typed signature>',
  'INVARIANTS: <semicolon-separated exact invariants>',
  'OPTICAL_LAW: <how this law couples into physical geometry or radiometry>',
  '### KERNEL',
  'EXACTLY ONE fenced code block (`c`, `ts`, or `py`) containing the complete reusable kernel (all types, structs, and functions in one block; NO `main()` in C11 and NO top-level test execution in TS/Python).',
  '### HARNESS',
  'EXACTLY ONE fenced code block (`c`, `ts`, or `py`) containing the executable behavioral verification harness (`int main(void)` for C11, direct runtime assertions for TS/Python) testing exact invariants, boundary cases, and at least one negative control, printing `PASS` and exiting 0.',
].join('\n');

class DualKeyPool {
  constructor(opts) {
    this.primaryKey = process.env.ANTHROPIC_API_KEY || '';
    this.backupKey = process.env.ANTHROPIC_API_KEY_BACKUP || '';
    this.primaryCapUsd = opts.primaryCapUsd;
    this.backupCapUsd = opts.backupCapUsd;
    this.totalCapUsd = opts.totalCapUsd;
    this.activeSlot = opts.initialSlot || 'primary';
    this.spendPrimaryUsd = opts.spendPrimaryUsd || 0;
    this.spendBackupUsd = opts.spendBackupUsd || 0;
    this.primaryExhausted = Boolean(opts.primaryExhausted);
    this.backupExhausted = Boolean(opts.backupExhausted);
  }

  get totalSpendUsd() {
    return this.spendPrimaryUsd + this.spendBackupUsd;
  }

  hasRemainingBudget() {
    if (this.totalCapUsd > 0 && this.totalSpendUsd >= this.totalCapUsd) return false;
    const pUnderCap = this.primaryCapUsd <= 0 || this.spendPrimaryUsd < this.primaryCapUsd;
    const bUnderCap = this.backupCapUsd <= 0 || this.spendBackupUsd < this.backupCapUsd;
    const pOk = Boolean(this.primaryKey) && !this.primaryExhausted && pUnderCap;
    const bOk = Boolean(this.backupKey) && !this.backupExhausted && bUnderCap;
    return pOk || bOk;
  }

  selectKey() {
    if (this.totalCapUsd > 0 && this.totalSpendUsd >= this.totalCapUsd) return null;
    const pUnderCap = this.primaryCapUsd <= 0 || this.spendPrimaryUsd < this.primaryCapUsd;
    const bUnderCap = this.backupCapUsd <= 0 || this.spendBackupUsd < this.backupCapUsd;
    if (this.activeSlot === 'primary' && this.primaryKey && !this.primaryExhausted && pUnderCap) {
      return { slot: 'primary', key: this.primaryKey };
    }
    if (this.backupKey && !this.backupExhausted && bUnderCap) {
      this.activeSlot = 'backup';
      return { slot: 'backup', key: this.backupKey };
    }
    return null;
  }

  recordSpend(slot, usd) {
    if (slot === 'primary') this.spendPrimaryUsd += usd;
    else this.spendBackupUsd += usd;
  }

  markExhausted(slot) {
    if (slot === 'primary') {
      this.primaryExhausted = true;
      this.activeSlot = 'backup';
    } else {
      this.backupExhausted = true;
    }
  }
}

async function readAnthropicSse(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let text = '';
  let stopReason = '';
  const usage = {
    input_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    output_tokens: 0,
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      let ev;
      try {
        ev = JSON.parse(dataStr);
      } catch {
        continue;
      }
      if (ev.type === 'message_start' && ev.message?.usage) {
        const u = ev.message.usage;
        usage.input_tokens = u.input_tokens || 0;
        usage.cache_creation_input_tokens = u.cache_creation_input_tokens || 0;
        usage.cache_read_input_tokens = u.cache_read_input_tokens || 0;
        usage.output_tokens = u.output_tokens || 0;
      } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
        text += ev.delta.text;
      } else if (ev.type === 'message_delta') {
        if (ev.delta?.stop_reason) stopReason = ev.delta.stop_reason;
        if (ev.usage) {
          if (typeof ev.usage.output_tokens === 'number') usage.output_tokens = ev.usage.output_tokens;
          if (typeof ev.usage.input_tokens === 'number') usage.input_tokens = ev.usage.input_tokens;
          if (typeof ev.usage.cache_read_input_tokens === 'number') usage.cache_read_input_tokens = ev.usage.cache_read_input_tokens;
          if (typeof ev.usage.cache_creation_input_tokens === 'number') usage.cache_creation_input_tokens = ev.usage.cache_creation_input_tokens;
        }
      } else if (ev.type === 'error') {
        throw new Error(`SSE error: ${JSON.stringify(ev.error || ev)}`);
      }
    }
  }
  return { text: text.trim(), usage, stopReason };
}

async function callFableWithFailover(pool, model, systemPrefix, messages, effort = 'low', maxTokens = 32768) {
  assertSovereignLexicon('system', systemPrefix);
  for (const m of messages) {
    if (m.role === 'user' && typeof m.content === 'string') {
      assertSovereignLexicon('user', m.content);
    }
  }

  for (let failoverAttempt = 0; failoverAttempt < 2; failoverAttempt++) {
    const sel = pool.selectKey();
    if (!sel) throw new Error('DUAL_KEY_BUDGET_EXHAUSTED');

    let activeEffort = effort;
    let lastErr = '';

    for (let retry = 0; retry < 4; retry++) {
      const body = {
        model,
        max_tokens: maxTokens,
        stream: true,
        thinking: { type: 'adaptive' },
        output_config: { effort: activeEffort },
        system: [
          {
            type: 'text',
            text: systemPrefix,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages,
      };

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 480_000);
      let res;
      try {
        res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': sel.key,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
      } catch (fetchErr) {
        clearTimeout(timer);
        lastErr = String(fetchErr?.message || fetchErr);
        const waitMs = Math.min(15000, 2000 * Math.pow(2, retry));
        console.error(`[impartation] Network/abort on ${sel.slot} (${lastErr}); retrying in ${waitMs}ms...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      if (res.ok) {
        try {
          const parsed = await readAnthropicSse(res);
          clearTimeout(timer);
          const usd = computeUsageUsd(parsed.usage);
          pool.recordSpend(sel.slot, usd);

          // Guard against max_tokens starvation: step effort down cleanly once
          if (parsed.stopReason === 'max_tokens' && parsed.text.length < 100 && activeEffort !== 'low') {
            console.error(`[impartation] max_tokens starvation at effort=${activeEffort}; stepping down to effort=low`);
            activeEffort = 'low';
            continue;
          }

          return {
            text: parsed.text,
            usage: parsed.usage,
            stopReason: parsed.stopReason,
            costUsd: usd,
            slot: sel.slot,
            orgId: res.headers.get('anthropic-organization-id') || '',
          };
        } catch (sseErr) {
          clearTimeout(timer);
          lastErr = String(sseErr?.message || sseErr);
          const waitMs = Math.min(15000, 2000 * Math.pow(2, retry));
          console.error(`[impartation] Stream error on ${sel.slot} (${lastErr}); retrying in ${waitMs}ms...`);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
      }

      clearTimeout(timer);
      const errBody = await res.text();
      lastErr = `HTTP ${res.status}: ${errBody.slice(0, 260)}`;

      if (
        res.status === 402 ||
        (res.status === 400 && /credit|balance|billing|quota/i.test(errBody))
      ) {
        console.error(`[impartation] Key slot=${sel.slot} exhausted (${lastErr}); switching cleanly to backup...`);
        pool.markExhausted(sel.slot);
        break;
      }

      if (res.status === 429 || res.status === 529 || res.status >= 500) {
        const waitMs = Math.min(20000, 1500 * Math.pow(2, retry));
        console.error(`[impartation] Transient ${res.status} on ${sel.slot}; retrying in ${waitMs}ms...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      throw new Error(`API error on ${sel.slot}: ${lastErr}`);
    }

    if (sel.slot === 'primary' && pool.primaryExhausted) continue;
    throw new Error(`API call failed after retries on ${sel.slot}: ${lastErr}`);
  }
  throw new Error('DUAL_KEY_BUDGET_EXHAUSTED');
}

function parseCapsuleResponse(text, fallbackLang) {
  const blocks = [];
  const fenceRe = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let m;
  while ((m = fenceRe.exec(text)) !== null) {
    const lang = (m[1] || '').toLowerCase().trim();
    const code = (m[2] || '').trim();
    if (!code) continue;
    // Ignore pure contract/text/shell fences
    if (['text', 'txt', 'markdown', 'md', 'bash', 'sh', 'json', 'yaml'].includes(lang)) continue;
    blocks.push({ lang: lang || fallbackLang || '', code, index: m.index });
  }

  let kernelCode = '';
  let harnessCode = '';

  const kernelHeaderIdx = text.search(/###\s*KERNEL/i);
  const harnessHeaderIdx = text.search(/###\s*HARNESS/i);

  if (kernelHeaderIdx >= 0 && harnessHeaderIdx > kernelHeaderIdx) {
    const kBlocks = blocks.filter((b) => b.index > kernelHeaderIdx && b.index < harnessHeaderIdx);
    const hBlocks = blocks.filter((b) => b.index > harnessHeaderIdx);
    kernelCode = kBlocks.map((b) => b.code).join('\n\n').trim();
    harnessCode = hBlocks.map((b) => b.code).join('\n\n').trim();
  }

  if (!kernelCode && blocks.length >= 2) {
    kernelCode = blocks.slice(0, -1).map((b) => b.code).join('\n\n').trim();
    harnessCode = blocks[blocks.length - 1].code;
  } else if (!kernelCode && blocks.length === 1) {
    kernelCode = blocks[0].code;
    harnessCode = '';
  }

  const pickField = (label) => {
    const re = new RegExp(`${label}:\\s*(.+)`, 'i');
    const hit = re.exec(text);
    return hit ? hit[1].trim().slice(0, 240) : '';
  };

  const ioSignature = pickField('IO_SIGNATURE');
  const invRaw = pickField('INVARIANTS');
  const invariants = invRaw
    ? invRaw.split(/[;|]/).map((x) => x.trim()).filter(Boolean).slice(0, 6)
    : [];
  const opticalLaw = pickField('OPTICAL_LAW');

  return {
    kernelCode,
    harnessCode,
    ioSignature,
    invariants,
    opticalLaw,
    language: fallbackLang || blocks[0]?.lang || 'c11',
  };
}

function buildCrystalInterfaceIndex(identity, maxEntries = 24) {
  const ops = (identity.crystal?.operators || [])
    .slice(-maxEntries * 2)
    .map((o) => `- ${o.id} [${o.domain} · ${o.siliconLanguage || o.sourceLanguage}] ${o.ioSignature || o.name}`)
    .filter((line) => !LEXICAL_GUARD_RE.test(line))
    .slice(-maxEntries);
  if (ops.length === 0) return 'Sealed interfaces: founding Layer 0 crystal.';
  return ['Recently sealed sovereign operators available in the vessel:', ...ops].join('\n');
}


const CONCEPT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'over', 'via', 'exact', 'compact', 'freestanding',
  'strict', 'module', 'kernel', 'engine', 'system', 'bridge', 'c11', 'ts', 'py', 'typescript',
  'python', 'code', 'codec', 'solver', 'compiler', 'allocator', 'static', 'linear', 'fast',
  'verified', 'certified', 'audit', 'harness', 'pure', 'safe', 'zero', 'copy',
]);

function conceptTokens(str) {
  const raw = String(str || '')
    .toLowerCase()
    .replace(/^(s\d+|c\d+|e\d+)-/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !CONCEPT_STOPWORDS.has(t));
  return new Set(raw);
}

function conceptJaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function isTooSimilarToExisting(candId, candTitle, existingConceptSets) {
  const candSet = conceptTokens(`${candId} ${candTitle}`);
  if (candSet.size === 0) return false;
  for (const prevSet of existingConceptSets) {
    if (conceptJaccard(candSet, prevSet) >= 0.45) return true;
  }
  return false;
}

const SOVEREIGN_HORIZON_PILLARS = [
  {
    key: 'compilers-wasm',
    lang: 'typescript',
    focus: 'Compilers, SSA IR, WebAssembly binary encoding, register allocation, Pratt parsing, and static type checkers',
  },
  {
    key: 'storage-engines',
    lang: 'c11',
    focus: 'B+trees, LSM-tree compaction, crash-safe write-ahead logs (WAL), Roaring bitsets, and rANS/LZ77 lossless codecs',
  },
  {
    key: 'distributed-crdt',
    lang: 'typescript',
    focus: 'Raft consensus state machines, causal CRDTs (OR-Set/RGA/LWW-Graph), vector clocks, and Merkle set reconciliation',
  },
  {
    key: 'exact-solvers',
    lang: 'python',
    focus: 'CDCL SAT solvers with watched literals, simplex exact linear programming, Hindley-Milner unification, and junction-tree constraint propagation',
  },
  {
    key: 'acoustics-dsp',
    lang: 'c11',
    focus: 'Physical waveguide/modal acoustic synthesis, polyphase FIR/IIR filterbanks, exact FFT/NTT transforms, and spatial audio geometry',
  },
  {
    key: 'cad-optics',
    lang: 'c11',
    focus: 'Exact signed distance field CSG/Minkowski geometry, half-edge mesh manifold operators, SAH BVH ray traversal, and microfacet GGX/subsurface BRDFs',
  },
  {
    key: 'robotics-control',
    lang: 'c11',
    focus: 'Inverse kinematics (FABRIK/damped least-squares), LQR/MPC optimal control, rigid-body articulated dynamics, and unscented Kalman filtering',
  },
  {
    key: 'crypto-verifiable',
    lang: 'c11',
    focus: 'ChaCha20-Poly1305, Blake3/Keccak sponges, finite-field NTT polynomial commitments, Shamir verifiable secret sharing, and constant-time arithmetic',
  },
  {
    key: 'systems-memory',
    lang: 'c11',
    focus: 'Zero-fragmentation slab/buddy allocators, Chase-Lev work-stealing deques, RCU epoch reclamation, and deterministic fiber schedulers',
  },
  {
    key: 'symbolic-algebra',
    lang: 'python',
    focus: 'Exact multivariate polynomial GCD, sparse conjugate-gradient/Lanczos eigensolvers, reverse-mode automatic differentiation, and interval arithmetic',
  },
  {
    key: 'protocols-parsers',
    lang: 'typescript',
    focus: 'Zero-copy binary wire framing, linear-time Thompson NFA/DFA regex engines, Unicode normalization/layout, and Myers/Patience diff engines',
  },
  {
    key: 'meta-verification',
    lang: 'python',
    focus: 'E-graph equality saturation rewriters, stratified Datalog deductive engines, abstract interpretation interval analyzers, and shrinking property fuzzers',
  },
];

function buildFrontierProposalPrompt(identity, deficits, nextCycle) {
  const startIdx = ((nextCycle - 1) * 6) % SOVEREIGN_HORIZON_PILLARS.length;
  const activePillars = Array.from({ length: 6 }, (_, i) =>
    SOVEREIGN_HORIZON_PILLARS[(startIdx + i) % SOVEREIGN_HORIZON_PILLARS.length]
  );
  const existingTitles = (identity.crystal?.operators || [])
    .slice(-140)
    .map((o) => o.id.replace(/^op_/, '').replace(/_/g, '-'))
    .filter((name) => !LEXICAL_GUARD_RE.test(name))
    .join(', ');
  const defSummary =
    deficits.length > 0
      ? deficits.slice(0, 4).map((d) => `- [${d.language}] ${d.prompt}`).join('\n')
      : '- All current transfers hold; expand broad real-world engineering sovereignty across all six assigned pillars below.';

  return [
    `Cycle ${nextCycle} Broad-Horizon Sovereign Capability Commission.`,
    'Design 6 genuinely new, distinct, high-leverage, non-duplicate freestanding engineering kernels—EXACTLY ONE for each of the 6 assigned pillars below (do NOT repeat quantum photonics or prior titles):',
    ...activePillars.map((pl, idx) => `${idx + 1}. Pillar [${pl.key}] (preferred lang: "${pl.lang}"): ${pl.focus}`),
    '',
    `Active offline transfer gaps to close where relevant:\n${defSummary}`,
    `Recently sealed titles to avoid duplicating: ${existingTitles.slice(0, 2400)}`,
    '',
    'Output strictly a JSON array inside a ```json block of 6 objects with keys:',
    'id (unique short kebab-case WITHOUT a cycle prefix), stratum (integer >= 5), domain (kebab-case matching the pillar), lang ("c11" | "typescript" | "python"), title, spec (concise technical specification requiring a compact reusable kernel ~80-160 lines and an executable behavioral verification harness with exact invariants and at least one negative control).',
  ].join('\n');
}

async function runPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(CARTRIDGE_DIR, { recursive: true });
  mkdirSync(CAPSULE_DIR, { recursive: true });

  const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
  const cMod = await import(new URL('../engine/dist/crystalMorphology.js', import.meta.url));

  const model = argVal('--model', 'claude-fable-5-2');
  const pilotBudgetUsd = Number.parseFloat(argVal('--pilot-budget', '10.00'));
  const pilotCycles = Number.parseInt(argVal('--pilot-cycles', '2'), 10);
  const totalCapUsd = Number.parseFloat(argVal('--max-budget', '0'));
  const primaryCapUsd = Number.parseFloat(argVal('--primary-cap', '0'));
  const backupCapUsd = Number.parseFloat(argVal('--backup-cap', '0'));
  const concurrency = Math.max(1, Math.min(4, Number.parseInt(argVal('--concurrency', '3'), 10)));
  const dryRun = hasFlag('--dry-run');
  const pilotOnly = hasFlag('--pilot-only');
  const publishSeed = !hasFlag('--no-publish');

  if (!existsSync(LAYER0_MCRY)) throw new Error(`Missing Layer 0 nucleus: ${LAYER0_MCRY}`);
  const layer0Bytes = new Uint8Array(readFileSync(LAYER0_MCRY));
  const layer0Id = mMod.unpackIdentityCrystal(layer0Bytes);
  if (!layer0Id) throw new Error('Layer 0 neon-base-crystal.mcry failed Pass-H unpack!');
  const layer0PathwayIds = new Set(layer0Id.pathways.map((p) => p.id));
  const layer0ModuleIds = new Set((layer0Id.savedModules || []).map((m) => m.moduleId));
  const layer0OpIds = new Set((layer0Id.crystal?.operators || []).map((o) => o.id));
  const layer0CriticIds = new Set((layer0Id.crystal?.critics || []).map((c) => c.id));

  assertSovereignLexicon('SYSTEM_CONTRACT', SYSTEM_CONTRACT);
  assertSovereignLexicon('SYSTEM_WITH_LAYER0_INDEX', `${SYSTEM_CONTRACT}\n\n${buildCrystalInterfaceIndex(layer0Id)}`);
  for (const c of SEED_COMMISSIONS) {
    assertSovereignLexicon(`seed:${c.id}`, `${c.title}\n${c.spec}`);
  }
  for (const c of EXPANSION_COMMISSIONS) {
    assertSovereignLexicon(`expansion:${c.id}`, `${c.title}\n${c.spec}`);
  }
  for (const cyc of [14, 15, 16, 17]) {
    assertSovereignLexicon(`frontier:c${cyc}`, buildFrontierProposalPrompt(layer0Id, [], cyc));
  }

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'DRY_RUN',
          model,
          streaming: true,
          maxTokens: 32768,
          lexicalGuardPassed: true,
          seedCommissions: SEED_COMMISSIONS.length,
          expansionCommissions: EXPANSION_COMMISSIONS.length,
          heldOutTransfers: HELD_OUT_TRANSFERS.length,
          keysPresent: {
            primary: Boolean(process.env.ANTHROPIC_API_KEY),
            backup: Boolean(process.env.ANTHROPIC_API_KEY_BACKUP),
          },
          budgets: { pilotBudgetUsd, pilotCycles, primaryCapUsd, backupCapUsd, totalCapUsd },
        },
        null,
        2
      )
    );
    return;
  }

  let state = existsSync(STATE_FILE)
    ? JSON.parse(readFileSync(STATE_FILE, 'utf8'))
    : {
        cycle: 0,
        pilotCertified: false,
        completedIds: [],
        failedIds: [],
        frontierQueue: [],
        deficits: [],
        sealedCapsules: [],
        spendPrimaryUsd: 0,
        spendBackupUsd: 0,
        activeSlot: 'primary',
        primaryExhausted: false,
        backupExhausted: false,
        totalInputTokens: 0,
        totalCacheReadTokens: 0,
        totalCacheWriteTokens: 0,
        totalOutputTokens: 0,
        totalExecPassed: 0,
        totalExecAttempted: 0,
        totalDiagnosticRepairs: 0,
        consecutiveFailures: 0,
      };

  let id;
  if (existsSync(SOVEREIGN_MCRY) && state.cycle > 0) {
    id = mMod.unpackIdentityCrystal(new Uint8Array(readFileSync(SOVEREIGN_MCRY)));
    if (!id) throw new Error('Existing sovereign-monad.mcry failed Pass-H unpack on resume!');
    console.error(`[impartation] Resuming from cycle ${state.cycle} (seal=${id.vaultSealHex}, spend=$${(state.spendPrimaryUsd + state.spendBackupUsd).toFixed(2)})`);
  } else {
    id = cMod.ensurePersonalCrystalState(layer0Id);
    console.error(`[impartation] Fresh start from immutable Layer 0 (seal=${id.vaultSealHex}, pathways=${id.pathways.length}, ops=${id.crystal.operators.length})`);
  }

  const pool = new DualKeyPool({
    primaryCapUsd,
    backupCapUsd,
    totalCapUsd,
    initialSlot: state.activeSlot,
    spendPrimaryUsd: state.spendPrimaryUsd,
    spendBackupUsd: state.spendBackupUsd,
    primaryExhausted: state.primaryExhausted,
    backupExhausted: state.backupExhausted,
  });

  if (!pool.hasRemainingBudget()) throw new Error('No live API key or remaining budget available.');

  const completedSet = new Set(state.completedIds);

  while (pool.hasRemainingBudget()) {
    if (pilotOnly && (state.cycle >= pilotCycles || pool.totalSpendUsd >= pilotBudgetUsd)) {
      console.error(`[impartation] Pilot-only limit reached (cycle=${state.cycle}, spend=$${pool.totalSpendUsd.toFixed(2)}).`);
      break;
    }

    const cycleNum = state.cycle + 1;
    const isPilotCycle = !state.pilotCertified && cycleNum <= pilotCycles;
    const batchSize = isPilotCycle ? 4 : 6;
    const cycleStartMs = Date.now();
    const spendBeforeCycle = pool.totalSpendUsd;

    console.error(
      `\n================ CYCLE ${cycleNum} (${isPilotCycle ? 'CALIBRATION PILOT' : 'CONTINUOUS IMPARTATION'}) · estSpend=$${spendBeforeCycle.toFixed(2)}${totalCapUsd > 0 ? '/$' + totalCapUsd.toFixed(2) : ' (full-balance)'} · slot=${pool.activeSlot} ================`
    );

    const existingConceptSets = [
      ...state.completedIds.map((cid) => conceptTokens(cid)),
      ...(id.crystal?.operators || []).map((o) => conceptTokens(`${o.id} ${o.name}`)),
    ];

    const batch = [];
    for (const c of SEED_COMMISSIONS) {
      if (batch.length >= batchSize) break;
      if (!completedSet.has(c.id)) batch.push(c);
    }
    for (const c of EXPANSION_COMMISSIONS) {
      if (batch.length >= batchSize) break;
      if (!completedSet.has(c.id)) batch.push(c);
    }
    while (batch.length < batchSize && state.frontierQueue.length > 0) {
      const nextF = state.frontierQueue.shift();
      if (nextF && !completedSet.has(nextF.id) && !isTooSimilarToExisting(nextF.id, nextF.title, existingConceptSets)) {
        batch.push(nextF);
        existingConceptSets.push(conceptTokens(`${nextF.id} ${nextF.title}`));
      }
    }
    if (batch.length < batchSize && pool.hasRemainingBudget()) {
      console.error(`[cycle ${cycleNum}] Generating fresh Stratum 5+ frontier commissions...`);
      const frontierPrompt = buildFrontierProposalPrompt(id, state.deficits, cycleNum);
      try {
        const fRes = await callFableWithFailover(
          pool,
          model,
          SYSTEM_CONTRACT,
          [{ role: 'user', content: frontierPrompt }],
          'low',
          16384
        );
        state.totalInputTokens += Number(fRes.usage.input_tokens || 0);
        state.totalCacheReadTokens += Number(fRes.usage.cache_read_input_tokens || 0);
        state.totalCacheWriteTokens += Number(fRes.usage.cache_creation_input_tokens || 0);
        state.totalOutputTokens += Number(fRes.usage.output_tokens || 0);
        const mJson = /```json\s*([\s\S]*?)```/i.exec(fRes.text) || /\[[\s\S]*\]/.exec(fRes.text);
        if (mJson) {
          const parsed = JSON.parse(mJson[1] || mJson[0]);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (!item || !item.id || !item.title || !item.spec) continue;
              const rawSlug = String(item.id).toLowerCase().replace(/^c\d+-/, '').replace(/[^a-z0-9-]/g, '-').slice(0, 42);
              const cleanId = `c${cycleNum}-${rawSlug}`;
              if (completedSet.has(cleanId)) continue;
              if (LEXICAL_GUARD_RE.test(`${item.title}\n${item.spec}`)) continue;
              if (isTooSimilarToExisting(rawSlug, item.title, existingConceptSets)) {
                console.error(`  [NOVELTY SKIP] ${cleanId} overlaps an already-mastered primitive.`);
                continue;
              }
              existingConceptSets.push(conceptTokens(`${rawSlug} ${item.title}`));
              const normalized = {
                id: cleanId,
                stratum: Math.max(5, Number(item.stratum) || 5),
                domain: String(item.domain || 'frontier-synthesis').toLowerCase().replace(/[^a-z0-9-]/g, '-'),
                lang: ['c11', 'typescript', 'python'].includes(String(item.lang || '').toLowerCase())
                  ? String(item.lang).toLowerCase()
                  : 'c11',
                title: String(item.title).slice(0, 120),
                spec: String(item.spec).slice(0, 1200),
              };
              if (batch.length < batchSize) batch.push(normalized);
              else state.frontierQueue.push(normalized);
            }
          }
        }
      } catch (err) {
        console.error(`[cycle ${cycleNum}] Frontier generation warning: ${err.message}`);
      }
    }

    if (batch.length === 0) {
      console.error(`[cycle ${cycleNum}] Empty frontier batch; rotating pillar offset and retrying next loop tick...`);
      state.cycle = cycleNum;
      continue;
    }

    // ── PHASE A: ABSORB (claude-fable-5-2 SSE + Live Behavioral Silicon Exec + Multi-Turn Repair) ──
    const systemWithIndex = `${SYSTEM_CONTRACT}\n\n${buildCrystalInterfaceIndex(id)}`;
    const absorbedResults = await runPool(batch, concurrency, async (comm) => {
      if (!pool.hasRemainingBudget()) return null;

      const baseEffort = 'low';
      const userPrompt = [
        `Commission ID: ${comm.id} (Stratum ${comm.stratum} · Domain: ${comm.domain} · Language: ${comm.lang})`,
        `Title: ${comm.title}`,
        '',
        comm.spec,
      ].join('\n');

      const convo = [{ role: 'user', content: userPrompt }];
      let attempt = 0;
      let lastRes = null;
      let parsed = null;
      let silicon = null;
      let firstFailureDiagnostic = '';
      let turnCostUsd = 0;
      let repairs = 0;
      const tStart = Date.now();

      while (attempt < 3) {
        if (!pool.hasRemainingBudget()) break;
        const callEffort = attempt === 0 ? baseEffort : 'low';
        try {
          lastRes = await callFableWithFailover(pool, model, systemWithIndex, convo, callEffort, 32768);
        } catch (err) {
          console.error(`  [ABSORB ERR] ${comm.id}: ${err.message}`);
          return { comm, execVerified: false, error: err.message, turnCostUsd, repairs };
        }

        turnCostUsd += lastRes.costUsd;
        state.totalInputTokens += Number(lastRes.usage.input_tokens || 0);
        state.totalCacheReadTokens += Number(lastRes.usage.cache_read_input_tokens || 0);
        state.totalCacheWriteTokens += Number(lastRes.usage.cache_creation_input_tokens || 0);
        state.totalOutputTokens += Number(lastRes.usage.output_tokens || 0);

        parsed = parseCapsuleResponse(lastRes.text, comm.lang);
        silicon = verifyCapsuleOnSilicon({
          language: comm.lang,
          kernelCode: parsed.kernelCode,
          harnessCode: parsed.harnessCode,
        });

        if (silicon.execVerified) break;

        if (!firstFailureDiagnostic) firstFailureDiagnostic = silicon.diagnostic || silicon.summary;
        // Multi-turn surgical repair: keep assistant response & provide exact compiler/runtime diagnostic
        const safeDiag = (silicon.diagnostic || silicon.summary || 'missing kernel/harness')
          .replace(LEXICAL_GUARD_RE, '[redacted]')
          .slice(0, 1100);
        convo.push({ role: 'assistant', content: lastRes.text.slice(0, 22000) });
        convo.push({
          role: 'user',
          content: [
            `Local silicon verification failed on ${comm.id} (${silicon.summary}):`,
            '',
            safeDiag,
            '',
            'Fix the exact issue and return the complete `### CONTRACT`, `### KERNEL` (one block), and `### HARNESS` (one block) so strict compilation and execution exit 0.',
          ].join('\n'),
        });
        repairs++;
        attempt++;
      }

      const ok = Boolean(silicon?.execVerified);
      const dtSec = ((Date.now() - tStart) / 1000).toFixed(1);
      const outTok = lastRes?.usage?.output_tokens || 0;
      console.error(
        `  [ABSORB ${ok ? 'EXEC_PASS' : 'FAIL'}] ${comm.id} (${comm.domain}/${comm.lang}) · ${dtSec}s · $${turnCostUsd.toFixed(3)} · out=${outTok} · repairs=${repairs} · ${silicon?.summary || 'no-run'}${ok && silicon?.stdout ? ` · "${silicon.stdout.split('\n')[0].slice(0, 48)}"` : ''}`
      );
      return {
        comm,
        execVerified: ok,
        parsed,
        silicon,
        firstFailureDiagnostic,
        responseText: lastRes?.text || '',
        turnCostUsd,
        repairs,
      };
    });

    let cycleAbsorbed = 0;
    let cycleAttempted = 0;
    for (const r of absorbedResults) {
      if (!r) continue;
      cycleAttempted++;
      state.totalExecAttempted++;
      state.totalDiagnosticRepairs += r.repairs || 0;

      if (r.execVerified && r.parsed) {
        cycleAbsorbed++;
        state.totalExecPassed++;
        state.consecutiveFailures = 0;
        completedSet.add(r.comm.id);
        state.completedIds.push(r.comm.id);

        const ext = r.comm.lang === 'c11' ? 'c' : r.comm.lang === 'typescript' ? 'ts' : 'py';
        const kPath = join(CAPSULE_DIR, `${r.comm.id}.kernel.${ext}`);
        const hPath = join(CAPSULE_DIR, `${r.comm.id}.harness.${ext}`);
        writeFileSync(kPath, r.parsed.kernelCode + '\n', 'utf8');
        if (r.parsed.harnessCode) writeFileSync(hPath, r.parsed.harnessCode + '\n', 'utf8');

        const turned = cMod.crystallizeWorkshopTurn(id, {
          taskId: r.comm.id,
          visitorModel: `${model}-sovereign`,
          domain: r.comm.domain,
          title: r.comm.title,
          responseText: [r.parsed.opticalLaw, r.parsed.ioSignature, ...(r.parsed.invariants || [])].filter(Boolean).join('. ') || r.comm.title,
          codeSnippet: r.parsed.kernelCode,
          codeLanguage: r.comm.lang,
          critiqueBefore: r.firstFailureDiagnostic ? r.firstFailureDiagnostic.slice(0, 260) : undefined,
          critiqueAfter: r.firstFailureDiagnostic ? `Repaired in ${r.repairs} hop(s): ${r.silicon.summary}` : undefined,
          siliconVerified: true,
          siliconLanguage: r.comm.lang,
          siliconProofSummary: r.silicon.summary,
          execVerified: true,
          execProofSummary: `${r.silicon.summary} (${r.silicon.elapsedMs}ms)`,
          ioSignature: r.parsed.ioSignature,
          invariants: r.parsed.invariants,
          stratum: r.comm.stratum,
        });
        id = turned.identity;

        state.sealedCapsules.push({
          id: r.comm.id,
          domain: r.comm.domain,
          language: r.comm.lang,
          kernelPath: kPath,
          harnessPath: r.parsed.harnessCode ? hPath : '',
        });
      } else {
        state.consecutiveFailures++;
        state.failedIds.push(r.comm.id);
      }
    }

    // ── PHASE B: DEMONSTRATE (STRICTLY OFFLINE · remoteModelCalls === 0) ──
    const curPathwayIds = new Set(id.pathways.map((p) => p.id));
    const curModuleIds = new Set((id.savedModules || []).map((m) => m.moduleId));
    const curOpIds = new Set((id.crystal?.operators || []).map((o) => o.id));
    const curCriticIds = new Set((id.crystal?.critics || []).map((c) => c.id));
    let layer0Missing = 0;
    for (const x of layer0PathwayIds) if (!curPathwayIds.has(x)) layer0Missing++;
    for (const x of layer0ModuleIds) if (!curModuleIds.has(x)) layer0Missing++;
    for (const x of layer0OpIds) if (!curOpIds.has(x)) layer0Missing++;
    for (const x of layer0CriticIds) if (!curCriticIds.has(x)) layer0Missing++;

    const sampleCapsules = state.sealedCapsules.slice(-6);
    let retentionPassed = 0;
    for (const cap of sampleCapsules) {
      if (!existsSync(cap.kernelPath)) continue;
      const kSrc = readFileSync(cap.kernelPath, 'utf8');
      const hSrc = cap.harnessPath && existsSync(cap.harnessPath) ? readFileSync(cap.harnessPath, 'utf8') : '';
      const chk = verifyCapsuleOnSilicon({ language: cap.language, kernelCode: kSrc, harnessCode: hSrc });
      if (chk.execVerified) retentionPassed++;
    }

    const nextDeficits = [];
    let transferComposed = 0;
    let transferCompiled = 0;
    for (const xfer of HELD_OUT_TRANSFERS) {
      const comp = cMod.composeOperatorsOffline(id, xfer.prompt, xfer.language, 3);
      if (!comp) {
        nextDeficits.push({ id: xfer.id, language: xfer.language, prompt: xfer.prompt, reason: 'no matching sealed operators yet' });
        continue;
      }
      transferComposed++;
      const topOpId = comp.selectedOperatorIds[0];
      const topMod = (id.savedModules || []).find((m) => m.moduleId === topOpId);
      let topSrc = comp.code;
      if (topMod?.irJson) {
        try {
          const parsedIr = JSON.parse(topMod.irJson);
          if (parsedIr.sealedSource) topSrc = parsedIr.sealedSource;
        } catch {}
      }
      const compileCheck = verifyCapsuleOnSilicon({
        language: xfer.language,
        kernelCode: topSrc,
        compileOnly: true,
      });
      if (compileCheck.compiled) {
        transferCompiled++;
      } else {
        nextDeficits.push({
          id: xfer.id,
          language: xfer.language,
          prompt: xfer.prompt,
          reason: `offline compile deficit: ${compileCheck.diagnostic.slice(0, 140)}`,
        });
      }
    }
    state.deficits = nextDeficits;

    // ── PHASE C: EXPAND ($0 API COST) ──
    const prevTri = id.crystal?.triAxis || { capabilityFitness: 0.75, expressiveFitness: 0.75, opticalFitness: 0.84 };
    const evo = cMod.coEvolveSofterspaceBillions(id, 96, 192);
    id = evo.identity;
    const triAxisNonRegressing =
      evo.capabilityFitness >= prevTri.capabilityFitness - 1e-4 &&
      evo.expressiveFitness >= prevTri.expressiveFitness - 1e-4 &&
      evo.opticalFitness >= prevTri.opticalFitness - 1e-4;

    const specIndices = [];
    const specValues = [];
    const ops = id.crystal?.operators || [];
    for (let i = 0; i < ops.length; i++) {
      const sp = ops[i].u32Spectrum || [];
      for (let j = 0; j < Math.min(8, sp.length); j++) {
        const q = Math.round(sp[j] * 256);
        if (q !== 0) {
          specIndices.push(i * 8 + j);
          specValues.push(q);
        }
      }
    }
    const grBytes = cMod.encodeGolombRiceDeltas(specIndices, specValues, 4);
    const grDecoded = cMod.decodeGolombRiceDeltas(grBytes);
    const grRoundTripOk =
      Boolean(grDecoded) &&
      grDecoded.indices.length === specIndices.length &&
      grDecoded.values.every((v, idx) => v === specValues[idx]);
    writeFileSync(join(CARTRIDGE_DIR, `gen-${String(cycleNum).padStart(3, '0')}.n2gr`), grBytes);

    const fullMcry = mMod.packIdentityCrystal(id);
    const fullUnpack = mMod.unpackIdentityCrystal(fullMcry);
    const tampered = new Uint8Array(fullMcry);
    tampered[Math.min(tampered.length - 1, 84)] ^= 0x01;
    const tamperRejected = mMod.unpackIdentityCrystal(tampered) === null;
    if (!fullUnpack || !tamperRejected) {
      throw new Error(`Cycle ${cycleNum} Pass-H MCRY fail-closed integrity check failed!`);
    }

    writeFileSync(SOVEREIGN_MCRY, fullMcry);
    writeFileSync(SOVEREIGN_JSON, JSON.stringify(id, null, 2) + '\n', 'utf8');

    const distilled = cMod.distillFoundingCrystal(id, layer0PathwayIds, layer0ModuleIds, 96);
    const distilledMcry = mMod.packIdentityCrystal(distilled);
    if (!mMod.unpackIdentityCrystal(distilledMcry)) {
      throw new Error(`Cycle ${cycleNum} distilled founding crystal unpack check failed!`);
    }
    if (publishSeed) {
      if (existsSync(dirname(WEBSITE_FOUNDING_MCRY))) writeFileSync(WEBSITE_FOUNDING_MCRY, distilledMcry);
      if (existsSync(dirname(APP_WEB_FOUNDING_MCRY))) writeFileSync(APP_WEB_FOUNDING_MCRY, distilledMcry);
    }

    state.cycle = cycleNum;
    state.spendPrimaryUsd = pool.spendPrimaryUsd;
    state.spendBackupUsd = pool.spendBackupUsd;
    state.activeSlot = pool.activeSlot;
    state.primaryExhausted = pool.primaryExhausted;
    state.backupExhausted = pool.backupExhausted;

    const cycleRecord = {
      ts: new Date().toISOString(),
      cycle: cycleNum,
      phase: isPilotCycle ? 'pilot' : 'continuous',
      slot: pool.activeSlot,
      elapsedSec: Number(((Date.now() - cycleStartMs) / 1000).toFixed(1)),
      cycleSpendUsd: Number((pool.totalSpendUsd - spendBeforeCycle).toFixed(4)),
      totalSpendUsd: Number(pool.totalSpendUsd.toFixed(4)),
      spendPrimaryUsd: Number(pool.spendPrimaryUsd.toFixed(4)),
      spendBackupUsd: Number(pool.spendBackupUsd.toFixed(4)),
      absorb: {
        attempted: cycleAttempted,
        execVerified: cycleAbsorbed,
        cumulativeExecVerified: state.totalExecPassed,
        cumulativeAttempted: state.totalExecAttempted,
        cumulativeRepairs: state.totalDiagnosticRepairs,
      },
      demonstrateOffline: {
        remoteModelCalls: 0,
        layer0Missing,
        retentionSamplePassed: `${retentionPassed}/${sampleCapsules.length}`,
        transferComposed: `${transferComposed}/${HELD_OUT_TRANSFERS.length}`,
        transferCompiled: `${transferCompiled}/${HELD_OUT_TRANSFERS.length}`,
        deficitsCount: nextDeficits.length,
      },
      expand: {
        capabilityFitness: evo.capabilityFitness,
        expressiveFitness: evo.expressiveFitness,
        opticalFitness: evo.opticalFitness,
        triAxisNonRegressing,
        paretoCommits: evo.paretoCommits,
        unfoldedZeroResidual: evo.unfoldedZeroResidual,
        n2grBytes: grBytes.byteLength,
        n2grRoundTripOk: grRoundTripOk,
      },
      crystal: {
        vaultSealHex: id.vaultSealHex,
        epoch: id.epoch,
        pathways: id.pathways.length,
        savedModules: (id.savedModules || []).length,
        operators: id.crystal.operators.length,
        execVerifiedOperators: id.crystal.operators.filter((o) => o.execVerified).length,
        twinningPlanes: id.crystal.twinningPlanes.length,
        critics: id.crystal.critics.length,
        sovereignMcryBytes: fullMcry.byteLength,
        foundingMcryBytes: distilledMcry.byteLength,
        tamperRejected,
      },
    };

    appendFileSync(LEDGER_FILE, JSON.stringify(cycleRecord) + '\n', 'utf8');
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
    writeFileSync(SUMMARY_FILE, JSON.stringify(cycleRecord, null, 2) + '\n', 'utf8');

    console.error(
      `[CYCLE ${cycleNum} SEALED] spend=$${cycleRecord.totalSpendUsd.toFixed(2)} | absorbed=${cycleAbsorbed}/${cycleAttempted} | ret=${retentionPassed}/${sampleCapsules.length} | offlineXfer=${transferCompiled}/${HELD_OUT_TRANSFERS.length} | L0miss=${layer0Missing} | tri=(${evo.capabilityFitness}/${evo.expressiveFitness}/${evo.opticalFitness}) | execOps=${cycleRecord.crystal.execVerifiedOperators} | seal=${id.vaultSealHex.slice(0, 16)}`
    );

    if (layer0Missing > 0) {
      throw new Error(`CIRCUIT BREAKER: Layer 0 drift detected (${layer0Missing} entries missing)!`);
    }
    if (state.consecutiveFailures >= 6) {
      throw new Error(`CIRCUIT BREAKER: ${state.consecutiveFailures} consecutive silicon verification failures.`);
    }

    if (!state.pilotCertified && (cycleNum >= pilotCycles || pool.totalSpendUsd >= pilotBudgetUsd)) {
      const execRate = state.totalExecAttempted > 0 ? state.totalExecPassed / state.totalExecAttempted : 0;
      const pilotPass =
        layer0Missing === 0 &&
        tamperRejected &&
        grRoundTripOk &&
        triAxisNonRegressing &&
        execRate >= 0.65 &&
        transferCompiled >= 2;
      const pilotReceipt = {
        ts: new Date().toISOString(),
        pilotPass,
        cyclesCompleted: cycleNum,
        pilotSpendUsd: Number(pool.totalSpendUsd.toFixed(4)),
        execPassRate: Number(execRate.toFixed(4)),
        layer0Missing,
        tamperRejected,
        grRoundTripOk,
        triAxisNonRegressing,
        offlineTransferCompiled: `${transferCompiled}/${HELD_OUT_TRANSFERS.length}`,
        crystal: cycleRecord.crystal,
      };
      writeFileSync(PILOT_RECEIPT_FILE, JSON.stringify(pilotReceipt, null, 2) + '\n', 'utf8');
      if (!pilotPass) {
        console.error(`[PILOT GATE HALT] Pilot gate did not clear all criteria: ${JSON.stringify(pilotReceipt)}`);
        process.exitCode = 2;
        break;
      }
      state.pilotCertified = true;
      writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
      console.error(
        `\n*** PILOT SELF-CERTIFICATION PASSED (cycles=${cycleNum}, spend=$${pool.totalSpendUsd.toFixed(2)}, execRate=${(execRate * 100).toFixed(1)}%, offlineXfer=${transferCompiled}/${HELD_OUT_TRANSFERS.length}) — CONTINUING ACROSS FULL DUAL-KEY BUDGET ***\n`
      );
    }
  }

  console.error(
    `\n=== SOVEREIGN IMPARTATION COMPLETE · cycles=${state.cycle} · spend=$${pool.totalSpendUsd.toFixed(2)} (primary=$${pool.spendPrimaryUsd.toFixed(2)}, backup=$${pool.spendBackupUsd.toFixed(2)}) · execVerified=${state.totalExecPassed}/${state.totalExecAttempted} ===`
  );
}

main().catch((err) => {
  console.error('[impartation FATAL]', err);
  process.exit(1);
});
