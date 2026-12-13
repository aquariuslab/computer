// Authored by: @greebledmind
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  K,
  Q,
  coordinate,
  decodeByte,
  encodeByte,
  isSpectralDiagonal,
  matrixUnit,
  packStream,
  project,
  qIdentity,
  qMatEq,
  qMatMul,
  realizeMatrix,
  shear,
  spectralConjugate,
  unpackStream,
} from '../src/kField.js';
import {
  FAN_U,
  FAN_U_INV,
  FAN_X0,
  bellFromEgf,
  bellFromStirling,
  cavityBoundary,
  cavityDirect,
  certifyAnnihilator,
  certifyEquivalent,
  checkIntertwining,
  checkMultirate,
  fanGolden,
  fanGoldenIntertwining,
  fanHubDegreeCount,
  fanLiteral,
  fanMachine,
  fanQuotient,
  fanSpanningTreesKirchhoff,
  fanTreesByHubDegree,
  fanUint64,
  hankelMatrix,
  harmonicConvolutionClosed,
  harmonicConvolutionLiteral,
  minimalPolynomial,
  minimalRealizationFromSequence,
  qMat,
  qMatPow,
  qMatVec,
  qRank,
  qVecEq,
  quotientPower,
  realizationSequence,
  selectSubfield,
} from '../src/operatorAlgebra.js';
import {
  RULE_MAJORITY,
  RULE_PARITY,
  evaluateRule,
  fullAdderPolynomials,
  packedRule,
  packedToffoli,
  prefixCarries,
  rule90Jump,
  rule90Step,
  ruleObject,
} from '../src/wolframRules.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomK(rnd: () => number): K {
  return new K(Array.from({ length: 8 }, () => Q.of(Math.floor(rnd() * 19) - 9, 1 + Math.floor(rnd() * 4))));
}

const q = (n: number, d = 1) => Q.of(n, d);

describe('the common field 𝕂 = ℚ(√2, √3, √5) (Closure §§3–4, GenFun §3)', () => {
  it('multiplies by the weighted XOR law and inverts exactly', () => {
    const r2 = K.basis(1);
    const r3 = K.basis(2);
    assert.ok(r2.mul(r2).eq(K.rational(2)));
    assert.ok(r2.mul(r3).eq(K.basis(3))); // √2 √3 = √6
    assert.ok(K.basis(7).mul(K.basis(7)).eq(K.rational(30)));
    const rnd = mulberry32(3);
    for (let i = 0; i < 20; i++) {
      const x = randomK(rnd);
      if (x.isZero()) continue;
      assert.ok(x.mul(x.inv()).eq(K.rational(1)));
    }
  });

  it('reads every byte coordinate through the Galois projection and rejects non-bits', () => {
    for (let b = 0; b < 256; b++) assert.equal(decodeByte(encodeByte(b)), b);
    assert.throws(() => decodeByte(encodeByte(3).add(K.basis(0))), /not a bit/); // C_0 = 2
    const x = K.fromInts([3, -1, 4, 1, -5, 9, 2, -6]);
    let sum = K.zero();
    for (let j = 0; j < 8; j++) {
      assert.ok(project(x, j).eq(K.basis(j, x.c[j]))); // Π_j(x) = q_j e_j
      assert.ok(coordinate(x, j).eq(x.c[j]));
      sum = sum.add(project(x, j));
    }
    assert.ok(sum.eq(x)); // Σ Π_j = I
  });

  it('Theorem 3.1: T M_a T^{-1} = diag(σ_v(a)) for random a', () => {
    const rnd = mulberry32(31);
    for (let i = 0; i < 4; i++) {
      const a = randomK(rnd);
      assert.ok(isSpectralDiagonal(a, spectralConjugate(a)));
    }
  });

  it('Theorem 4.1: M_{e_i/e_j} Π_j are the 64 matrix units, so 𝕂 operators generate M_8(ℚ)', () => {
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j++) {
        const L = matrixUnit(i, j);
        L.forEach((row, r) => row.forEach((x, s) => assert.ok(x.eq(r === i && s === j ? Q.ONE : Q.ZERO))));
      }
    const rnd = mulberry32(41);
    const A = Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => Q.of(Math.floor(rnd() * 11) - 5, 1 + Math.floor(rnd() * 3))));
    assert.ok(qMatEq(realizeMatrix(A), A));
  });

  it('shears S_ij(a) are invertible on the field', () => {
    const s = shear(3, 6, q(7, 2));
    const x = K.fromInts([1, 2, 3, 4, 5, 6, 7, 8]);
    const y = s.forward(x);
    assert.ok(y.c[3].eq(q(57, 2))); // 4 + (7/2)·7
    assert.ok(s.inverse(y).eq(x));
  });

  it('GenFun Theorem 3.1: stream packing is a bijection with explicit length', () => {
    const rnd = mulberry32(5);
    const bits = Array.from({ length: 77 }, () => (rnd() < 0.5 ? 1 : 0));
    const p = packStream(bits);
    assert.equal(p.coeffs.length, 10);
    assert.deepEqual(unpackStream(p).map((x) => Number(x.n)), bits);
    const g = Array.from({ length: 19 }, (_, i) => q(i - 9, 1 + (i % 4)));
    assert.ok(unpackStream(packStream(g)).every((x, i) => x.eq(g[i])));
    // byte 150 → √2 + √3 + √5 + √30
    assert.equal(encodeByte(150).toString(), '1√2 + 1√3 + 1√5 + 1√30');
  });
});

describe('Wolfram rules as field objects (Wolfram §§3–4, Closure §5)', () => {
  it('eq. 16 reproduces all 2,048 truth-table entries from ρ = E_8(r)', () => {
    let cases = 0;
    for (let r = 0; r < 256; r++) {
      const rule = ruleObject(r);
      for (let j = 0; j < 8; j++) {
        const out = evaluateRule(rule, q((j >> 2) & 1), q((j >> 1) & 1), q(j & 1));
        assert.ok(out.eq(q((r >> j) & 1)));
        cases++;
      }
    }
    assert.equal(cases, 2048);
  });

  it('Theorem 5.1: the packed rule operation is an involution that changes only coordinate ℓ', () => {
    const rnd = mulberry32(51);
    for (let t = 0; t < 200; t++) {
      const r = Math.floor(rnd() * 256);
      const perm = [0, 1, 2, 3, 4, 5, 6, 7].sort(() => rnd() - 0.5);
      const [i, j, k, l] = perm;
      const b = Math.floor(rnd() * 256);
      const x = encodeByte(b);
      const y = packedRule(ruleObject(r), i, j, k, l, x);
      const bit = (r >> ((((b >> i) & 1) << 2) | (((b >> j) & 1) << 1) | ((b >> k) & 1))) & 1;
      assert.equal(decodeByte(y), b ^ (bit << l));
      assert.ok(packedRule(ruleObject(r), i, j, k, l, y).eq(x));
    }
  });

  it('eq. 18: the packed Toffoli gives NAND into a target initialized to one', () => {
    for (let a = 0; a < 2; a++)
      for (let b = 0; b < 2; b++) {
        const x = encodeByte(a | (b << 1) | (1 << 5));
        assert.equal((decodeByte(packedToffoli(0, 1, 5, x)) >> 5) & 1, 1 - (a & b));
      }
    assert.throws(() => packedToffoli(0, 1, 2, K.basis(0, q(2))), /outside B_8/);
  });

  it('Rules 150 and 232 form the full adder, and the polynomials match eqs. 19–20', () => {
    for (let j = 0; j < 8; j++) {
      const [a, b, c] = [(j >> 2) & 1, (j >> 1) & 1, j & 1];
      const s = evaluateRule(ruleObject(RULE_PARITY), q(a), q(b), q(c));
      const k = evaluateRule(ruleObject(RULE_MAJORITY), q(a), q(b), q(c));
      assert.equal(Number(s.n) + 2 * Number(k.n), a + b + c);
      const poly = fullAdderPolynomials(q(a), q(b), q(c));
      assert.ok(poly.s.eq(s) && poly.carry.eq(k));
    }
  });

  it('parallel-prefix carry maps give the same carries as ripple addition', () => {
    const rnd = mulberry32(61);
    for (let t = 0; t < 100; t++) {
      const x = Math.floor(rnd() * 2 ** 16);
      const y = Math.floor(rnd() * 2 ** 16);
      const c0 = rnd() < 0.5 ? 1 : 0;
      const a = Array.from({ length: 16 }, (_, i) => (x >> i) & 1);
      const b = Array.from({ length: 16 }, (_, i) => (y >> i) & 1);
      const carries = prefixCarries(a, b, c0);
      const sum = x + y + c0;
      for (let i = 0; i < 16; i++) {
        const low = (x & ((2 << i) - 1)) + (y & ((2 << i) - 1)) + c0;
        assert.equal(carries[i], low >> (i + 1) ? 1 : 0);
      }
      assert.equal(carries[15], sum >> 16);
    }
  });

  it('Rule 90: the Frobenius jump equals step-by-step evolution, with popcount(t) products', () => {
    const x0 = new Set([0, 3, 4, -7]);
    let s: Set<number> = new Set(x0);
    for (let t = 1; t <= 100; t++) {
      s = rule90Step(s);
      const j = rule90Jump(x0, t);
      assert.deepEqual([...j.state].sort((a, b) => a - b), [...s].sort((a, b) => a - b));
    }
    const single = rule90Jump(new Set([0]), 1024);
    assert.deepEqual([...single.state].sort((a, b) => a - b), [-1024, 1024]);
    assert.equal(single.multiplications, 1);
  });
});

describe('operator algebra and generating functions (Closure §§7–10, GenFun §§5, 7–9)', () => {
  it('Theorem 7.1: U^n = r_n(U), certified by μ(U) = 0, including non-diagonalizable U', () => {
    const jordan = qMat([[1, 1, 0], [0, 1, 0], [0, 0, 2]]); // μ = (t − 1)²(t − 2)
    const mu = minimalPolynomial(jordan);
    assert.equal(mu.length - 1, 3);
    assert.ok(certifyAnnihilator(jordan, mu));
    const x = [q(3), q(-2), q(5)];
    const r = quotientPower(jordan, x, 1000n);
    assert.ok(r.certified);
    assert.ok(qVecEq(r.value, qMatVec(qMatPow(jordan, 1000n), x)));
    const cyc = qMat([[0, 0, 1], [1, 0, 0], [0, 1, 0]]); // nonreal eigenvalues, μ = t³ − 1
    assert.deepEqual(minimalPolynomial(cyc).map(String), ['-1', '0', '0', '1']);
    const deficient = qMat([[2, 0], [0, 2]]);
    assert.equal(minimalPolynomial(deficient).length - 1, 1);
  });

  it('resolvent intertwining holds iff UE = EG; a perturbed E is caught at z^1', () => {
    const G = qMat([[2, 0], [0, 3]]);
    const E = qMat([[1, 0], [1, 1], [0, 2]]);
    // U = P diag(2, 3, 1) P^{-1} with P = [E | e_3], so U E = E G
    const U = qMat([[2, 0, 0], [-1, 3, 0], [-4, 4, 1]]);
    const good = checkIntertwining(U, G, E);
    assert.deepEqual(good, { stepIntertwines: true, resolventAgrees: true, exponentialAgrees: true, converseFromFirstCoefficient: true });
    const bad = checkIntertwining(U, G, qMat([[1, 0], [1, 1], [0, 3]]));
    assert.equal(bad.stepIntertwines, false);
    assert.equal(bad.resolventAgrees, false);
    assert.equal(bad.converseFromFirstCoefficient, true);
  });

  it('Schur boundary elimination is exact and needs the hidden initial state', () => {
    const cv = {
      A: qMat([[q(13, 20), q(1, 5)], [q(0), q(1, 2)]]),
      B: qMat([[q(1, 4), q(0), q(1)], [q(-1, 3), q(2), q(0)]]),
      C: qMat([[q(-1, 5), q(1)], [q(0), q(1, 7)], [q(1), q(1)]]),
      D: qMat([[q(18, 25), q(1), q(0)], [q(0), q(-1, 2), q(1, 3)], [q(1, 9), q(0), q(1, 4)]]),
      x0: [q(3, 2), q(-1)],
      y0: [q(-4, 5), q(2), q(1, 3)],
    };
    const direct = cavityDirect(cv, 24);
    const boundary = cavityBoundary(cv, 24);
    direct.forEach((x, t) => assert.ok(qVecEq(x, boundary[t]), `t=${t}`));
    const dropped = cavityBoundary(cv, 24, false);
    assert.equal(qVecEq(dropped[1], direct[1]), false); // negative_control
  });

  it('Hankel rank gives the minimal realization, certified against the model for all n', () => {
    const model = { a: FAN_U, b: FAN_X0, c: [Q.ONE, Q.ZERO] };
    const seq = realizationSequence(model, 12);
    assert.deepEqual(seq.slice(0, 6).map(String), ['0', '1', '3', '8', '21', '55']);
    assert.equal(qRank(hankelMatrix(seq, 5)), 2);
    const minimal = minimalRealizationFromSequence(seq, 5);
    assert.equal(minimal.a.length, 2);
    assert.ok(certifyEquivalent(minimal, model));
    // A redundant 4-dimensional realization of the same sequence is equivalent, and reduces to 2
    const padded = {
      a: qMat([[1, 1, 0, 0], [1, 2, 0, 0], [0, 0, 5, 1], [0, 0, 0, 5]]),
      b: [q(0), q(1), q(1), q(1)],
      c: [q(1), q(0), q(0), q(0)],
    };
    assert.ok(certifyEquivalent(padded, model));
    assert.equal(minimalRealizationFromSequence(realizationSequence(padded, 12), 5).a.length, 2);
    assert.equal(certifyEquivalent({ ...model, b: [q(1), q(1)] }, model), false);
  });

  it('4:3:2 multirate synchronization: macro-steps and resolvent sections intertwine', () => {
    const A = qMat([[1, 1], [1, 2]]);
    const I = qIdentity(2);
    const ok = checkMultirate(qMatPow(A, 3n), qMatPow(A, 4n), qMatPow(A, 6n), I, I);
    assert.deepEqual(ok, { macroStepsIntertwine: true, sectionsAgree: true });
    const off = checkMultirate(qMatPow(A, 3n), qMatPow(A, 5n), qMatPow(A, 6n), I, I);
    assert.equal(off.macroStepsIntertwine, false);
  });

  it('subfield selection: the discriminant square class decides diagonalization over 𝕂', () => {
    const fan = selectSubfield(FAN_U); // Δ = 5 → ℚ(√5)
    assert.equal(fan.squareClass, 5n);
    assert.equal(fan.radicalIndex, 4);
    const [l1, l2] = fan.eigenvalues!;
    for (const l of [l1, l2]) {
      // λ² − 3λ + 1 = 0
      assert.ok(l.mul(l).sub(l.scale(q(3))).add(K.rational(1)).isZero());
    }
    assert.equal(selectSubfield(qMat([[0, 1], [1, 0]])).squareClass, 1n); // rational eigenvalues ±1
    assert.equal(selectSubfield(qMat([[1, 1], [6, 0]])).radicalIndex, 0); // Δ = 25
    assert.equal(selectSubfield(qMat([[0, 7], [1, 0]])).radicalIndex, null); // √7 ∉ 𝕂
    assert.equal(selectSubfield(qMat([[0, -1], [1, 0]])).radicalIndex, null); // Δ < 0
  });

  it('the fan graph in five forms agrees, and matches Kirchhoff and Fibonacci', () => {
    for (let n = 0; n <= 25; n++) {
      const lit = fanLiteral(n);
      const m = fanMachine(n);
      assert.equal(m.f, lit);
      assert.ok(m.restored);
      assert.equal(fanQuotient(BigInt(n)).f, lit);
      assert.equal(fanGolden(n), lit);
      assert.equal(fanUint64(BigInt(n)), BigInt.asUintN(64, lit));
      if (n <= 12) assert.equal(fanSpanningTreesKirchhoff(n), lit);
    }
    assert.ok(fanGoldenIntertwining());
    assert.ok(qMatEq(qMatMul(FAN_U, FAN_U_INV), qIdentity(2)));
    // modular semantics at a large index: quotient over ℤ reduced at the boundary
    const big = fanQuotient(200n);
    assert.equal(fanUint64(200n), BigInt.asUintN(64, big.f));
    assert.ok(big.multiplications <= 16);
  });

  it('the bivariate topology generator counts spanning trees by hub degree (eq. 41)', () => {
    for (let n = 1; n <= 7; n++) {
      const brute = fanTreesByHubDegree(n);
      for (let m = 1; m <= n; m++) assert.equal(brute[m], fanHubDegreeCount(n, m), `n=${n} m=${m}`);
    }
    const four = [1, 2, 3, 4].map((m) => fanHubDegreeCount(4, m));
    assert.deepEqual(four, [4n, 10n, 6n, 1n]);
    assert.equal(four[0] + four[1], 14n);
  });

  it('special-number enumerators: harmonic convolution and Bell numbers', () => {
    for (let n = 0; n <= 12; n++) for (let m = 0; m <= n; m++) assert.ok(harmonicConvolutionLiteral(m, n).eq(harmonicConvolutionClosed(m, n)));
    const bell = bellFromEgf(12);
    assert.deepEqual(bell, bellFromStirling(12));
    assert.equal(bell[10], 115975n);
  });
});

describe('certified optimization of linear regions (Closure §11.2, GenFun §10.3)', () => {
  it('installs only certified candidates, keeps the baseline, and rejects forged certificates', async () => {
    const { CertifiedLibrary, checkCertificate, proposeCandidates } = await import('../src/certifiedRegion.js');
    const fan = { name: 'fan', U: FAN_U, x0: FAN_X0, c: [Q.ONE, Q.ZERO] };
    const lib = new CertifiedLibrary();
    const entry = lib.admit(fan);
    assert.deepEqual(entry.installed.map((c) => c.kind).sort(), ['baseline', 'minimal', 'quotient', 'spectral']);
    for (const c of entry.installed) for (let n = 0n; n <= 30n; n++) assert.equal(c.evaluate(n).n, fanLiteral(Number(n)), `${c.kind} n=${n}`);
    assert.equal(lib.choose('fan', 3n).kind, 'baseline');
    assert.equal(lib.choose('fan', 10_000n).kind, 'quotient');
    assert.equal(lib.choose('fan', 10_000n).evaluate(300n).n, fanQuotient(300n).f);

    // forged certificates: a wrong annihilator, a wrong eigenbasis, a wrong realization
    const forged = proposeCandidates(fan).map((c) => c.certificate);
    const badMu = { kind: 'quotient' as const, mu: [q(1), q(-4), q(1)] };
    assert.equal(checkCertificate(fan, badMu).accepted, false);
    const spec = forged.find((c) => c.kind === 'spectral')!;
    if (spec.kind === 'spectral') {
      const swapped = { ...spec, G: [spec.G[1], spec.G[0]] };
      assert.equal(checkCertificate(fan, swapped).accepted, false);
    }
    const badMin = { kind: 'minimal' as const, realization: { a: FAN_U, b: [q(1), q(1)], c: [Q.ONE, Q.ZERO] } };
    assert.equal(checkCertificate(fan, badMin).accepted, false);

    // a region whose eigenvalues lie outside 𝕂 gets no spectral candidate but keeps the others
    const seven = { name: 'sqrt7', U: qMat([[0, 7], [1, 0]]), x0: [q(1), q(0)], c: [q(1), q(0)] };
    const e7 = lib.admit(seven);
    assert.deepEqual(e7.installed.map((c) => c.kind).sort(), ['baseline', 'minimal', 'quotient']);
    assert.equal(lib.size, 2);
  });
});

describe('relational gluing across the monadic network (Principia §5, eqs. 11–12)', () => {
  type G = import('../src/relationalGluing.js').InteractionGraph;
  function randomGraph(rnd: () => number, n: number, extraEdges: number, d = 3): G {
    const domains = Array(n).fill(d);
    const Q = domains.map(() => {
      const s = new Set<number>();
      for (let x = 0; x < d; x++) if (rnd() < 0.8) s.add(x);
      if (!s.size) s.add(Math.floor(rnd() * d));
      return s;
    });
    const R = new Map<string, [number, number][]>();
    const addEdge = (u: number, v: number) => {
      const [a, b] = u < v ? [u, v] : [v, u];
      const key = `${a}-${b}`;
      if (a === b || R.has(key)) return;
      const pairs: [number, number][] = [];
      for (let x = 0; x < d; x++) for (let y = 0; y < d; y++) if (rnd() < 0.55) pairs.push([x, y]);
      R.set(key, pairs);
    };
    for (let v = 1; v < n; v++) addEdge(Math.floor(rnd() * v), v); // spanning tree
    for (let e = 0; e < extraEdges; e++) addEdge(Math.floor(rnd() * n), Math.floor(rnd() * n));
    return { domains, Q, R };
  }
  const same = (a: Set<number>[], b: Set<number>[]) =>
    a.length === b.length && a.every((s, i) => s.size === b[i].size && [...s].every((x) => b[i].has(x)));

  it('Theorem 5.1: tree messages equal brute-force projections on 150 random trees', async () => {
    const G = await import('../src/relationalGluing.js');
    const rnd = mulberry32(71);
    for (let t = 0; t < 150; t++) {
      const g = randomGraph(rnd, 7, 0);
      const truth = G.enumerateProjections(G.graphToCsp(g));
      assert.ok(same(G.treeGlue(g).D, truth), `trial ${t}`);
      assert.ok(same(G.arcConsistency(g).D, truth), `arc consistency is exact on trees (trial ${t})`);
    }
  });

  it('eq. 12: junction trees are exact on 150 random cyclic graphs; arc consistency is only an over-approximation', async () => {
    const G = await import('../src/relationalGluing.js');
    const rnd = mulberry32(72);
    let loose = 0;
    const widths = new Map<number, number>();
    for (let t = 0; t < 150; t++) {
      const g = randomGraph(rnd, 8, 4);
      const csp = G.graphToCsp(g);
      const truth = G.enumerateProjections(csp);
      const jt = G.junctionGlue(csp);
      assert.ok(same(jt.D, truth), `trial ${t}`);
      const w = G.decompositionWidth(jt.decomposition);
      widths.set(w, (widths.get(w) ?? 0) + 1);
      const ac = G.arcConsistency(g).D;
      truth.forEach((s, v) => [...s].forEach((x) => assert.ok(ac[v].has(x), 'arc consistency never removes a supported value')));
      if (!same(ac, truth)) loose++;
    }
    assert.ok(loose > 0, 'cycles make arc consistency strictly loose in some cases');
    assert.ok([...widths.keys()].some((w) => w >= 2));
  });

  it('the odd cycle: arc consistency accepts everything, the junction tree refutes', async () => {
    const G = await import('../src/relationalGluing.js');
    const neq: [number, number][] = [[0, 1], [1, 0]];
    const tri = { domains: [2, 2, 2], Q: [new Set([0, 1]), new Set([0, 1]), new Set([0, 1])], R: new Map([['0-1', neq], ['1-2', neq], ['0-2', neq]]) };
    assert.ok(G.arcConsistency(tri).D.every((s) => s.size === 2));
    const jt = G.junctionGlue(G.graphToCsp(tri));
    assert.ok(jt.D.every((s) => s.size === 0));
    assert.ok(jt.refutations >= 1);
  });

  it('the junction tree touches bag rows, not the joint space', async () => {
    const G = await import('../src/relationalGluing.js');
    const n = 12;
    const neq: [number, number][] = [[0, 1], [0, 2], [1, 0], [1, 2], [2, 0], [2, 1]];
    const Q = Array.from({ length: n }, (_, i) => new Set(i === 0 ? [0] : i === n - 1 ? [0, 1] : [0, 1, 2]));
    const chain = { domains: Array(n).fill(3), Q, R: new Map(Array.from({ length: n - 1 }, (_, i) => [`${i}-${i + 1}`, neq] as [string, [number, number][]])) };
    const csp = G.graphToCsp(chain);
    const jt = G.junctionGlue(csp);
    assert.ok(same(jt.D, G.enumerateProjections(csp)));
    assert.equal(G.decompositionWidth(jt.decomposition), 1);
    assert.ok(jt.bagRows < 200 && G.enumerateCount(csp) === 3 ** n, `${jt.bagRows} bag rows vs ${3 ** n} joint assignments`);
    assert.deepEqual([...jt.D[1]].sort(), [1, 2]);
  });
});
