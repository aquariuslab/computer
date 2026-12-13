// Authored by: @greebledmind
/**
 * Certified optimization of linear regions: the paper's compile_region, made concrete.
 *
 * Sources: Computational Closure, Recursion, and Softspace §11.2 (four compiler
 * roles plus an independent proof kernel) and Generating Functions and Softspace
 * §10.3 (library growth L_{n+1} = L_n ∪ Certified(R_n)).
 *
 * A region is declared as a linear model (U, x0, c): the analysis block of the
 * paper's GFIR sketch, i.e. the LOGOS input. The proposer derives candidate
 * realizations; each carries a certificate that holds for every n, and the
 * kernel checks the certificate rather than sampled outputs:
 *
 *   baseline   step U n times                       certificate: none needed
 *   quotient   U^n = r_n(U), r_n = t^n mod μ_U        certificate: μ monic and μ(U) = 0
 *   spectral   U^n = E G^n E^{-1} over 𝕂, G diagonal  certificate: UE = EG and det E ≠ 0
 *   minimal    (A, b, c) of dimension rank H         certificate: agreement on d1 + d2 terms
 *
 * The baseline is always kept. A candidate is installed only after its
 * certificate passes; the choice among installed candidates uses an operation
 * count estimate (eq. 46), which is a decision rule, not a measured runtime.
 */
import { K, Q, type QMat } from './kField.ts';
import {
  type LinearRealization,
  type QPoly,
  type QVec,
  certifyAnnihilator,
  certifyEquivalent,
  minimalPolynomial,
  minimalRealizationFromSequence,
  powerRemainder,
  qDot,
  qMatVec,
  realizationSequence,
  selectSubfield,
} from './operatorAlgebra.ts';

export interface LinearRegion {
  readonly name: string;
  readonly U: QMat;
  readonly x0: QVec;
  /** Observable: the region's contract exposes c · x_n only. */
  readonly c: QVec;
}

export type Certificate =
  | { readonly kind: 'baseline' }
  | { readonly kind: 'quotient'; readonly mu: QPoly }
  | { readonly kind: 'spectral'; readonly E: K[][]; readonly G: K[] }
  | { readonly kind: 'minimal'; readonly realization: LinearRealization };

export interface Candidate {
  readonly kind: Certificate['kind'];
  readonly certificate: Certificate;
  /** Observable c · x_n. */
  evaluate(n: bigint): Q;
  /** Estimated rational multiplications to produce c · x_n (an estimate, not a timing). */
  estimatedCost(n: bigint): number;
}

const bitLength = (n: bigint) => (n === 0n ? 0 : n.toString(2).length);

// ── the proposer (algebraic metacompiler) ───────────────────────────────────

function baseline(region: LinearRegion): Candidate {
  const d = region.U.length;
  return {
    kind: 'baseline',
    certificate: { kind: 'baseline' },
    evaluate(n) {
      let x = region.x0;
      for (let i = 0n; i < n; i++) x = qMatVec(region.U, x);
      return qDot(region.c, x);
    },
    estimatedCost: (n) => Number(n) * d * d + d,
  };
}

function quotient(region: LinearRegion, mu: QPoly): Candidate {
  const d = region.U.length;
  const deg = mu.length - 1;
  return {
    kind: 'quotient',
    certificate: { kind: 'quotient', mu },
    evaluate(n) {
      const { r } = powerRemainder(mu, n);
      let v = region.x0.map(() => Q.ZERO);
      for (let k = r.length - 1; k >= 0; k--) v = qMatVec(region.U, v).map((q, i) => q.add(r[k].mul(region.x0[i])));
      return qDot(region.c, v);
    },
    estimatedCost: (n) => 2 * bitLength(n) * deg * deg + deg * d * d + d,
  };
}

function spectral(region: LinearRegion): Candidate | null {
  if (region.U.length !== 2) return null; // the exact eigenvector construction below is 2×2
  let sel;
  try {
    sel = selectSubfield(region.U);
  } catch {
    return null; // repeated eigenvalue
  }
  if (!sel.eigenvalues) return null;
  const [l1, l2] = sel.eigenvalues;
  const [[a, b], [c, dd]] = region.U;
  // eigenvector for λ: (b, λ − a) if b ≠ 0, else (λ − d, c)
  const vec = (l: K): K[] =>
    !b.isZero() ? [K.rational(b), l.sub(K.rational(a))] : [l.sub(K.rational(dd)), K.rational(c)];
  const v1 = vec(l1);
  const v2 = vec(l2);
  const E = [
    [v1[0], v2[0]],
    [v1[1], v2[1]],
  ];
  const G = [l1, l2];
  return {
    kind: 'spectral',
    certificate: { kind: 'spectral', E, G },
    evaluate(n) {
      const det = E[0][0].mul(E[1][1]).sub(E[0][1].mul(E[1][0]));
      const inv = [
        [E[1][1].div(det), E[0][1].neg().div(det)],
        [E[1][0].neg().div(det), E[0][0].div(det)],
      ];
      const x = region.x0.map((q) => K.rational(q));
      const y = inv.map((row) => row[0].mul(x[0]).add(row[1].mul(x[1])));
      const pw = (g: K) => {
        let p = K.rational(1);
        let base = g;
        let e = n;
        while (e > 0n) {
          if (e & 1n) p = p.mul(base);
          base = base.mul(base);
          e >>= 1n;
        }
        return p;
      };
      const gy = [pw(G[0]).mul(y[0]), pw(G[1]).mul(y[1])];
      const xn = E.map((row) => row[0].mul(gy[0]).add(row[1].mul(gy[1])));
      const obs = xn[0].scale(region.c[0]).add(xn[1].scale(region.c[1]));
      if (!obs.isRational()) throw new Error('spectral observable left ℚ');
      return obs.c[0];
    },
    estimatedCost: (n) => 2 * 2 * bitLength(n) * 64 + 40 * 64, // each 𝕂 product ≈ 64 rational products
  };
}

function minimal(region: LinearRegion): Candidate {
  const d = region.U.length;
  const seq = realizationSequence({ a: region.U, b: region.x0, c: region.c }, 2 * d + 2);
  const realization = minimalRealizationFromSequence(seq, d + 1);
  const r = realization.a.length;
  return {
    kind: 'minimal',
    certificate: { kind: 'minimal', realization },
    evaluate(n) {
      let x = realization.b;
      for (let i = 0n; i < n; i++) x = qMatVec(realization.a, x);
      return qDot(realization.c, x);
    },
    estimatedCost: (n) => Number(n) * r * r + r,
  };
}

/** Propose candidates for a region. Nothing proposed here is trusted until checked. */
export function proposeCandidates(region: LinearRegion): Candidate[] {
  const out: Candidate[] = [baseline(region), quotient(region, minimalPolynomial(region.U)), minimal(region)];
  const s = spectral(region);
  if (s) out.push(s);
  return out;
}

// ── the independent kernel ──────────────────────────────────────────────────

export const KERNEL_VERSION = 'certified-region-kernel/1';

export interface Verdict {
  readonly kind: Certificate['kind'];
  readonly accepted: boolean;
  readonly reason: string;
}

/** Check one certificate against the declared region. Uses no output samples except where the theorem is a finite-term criterion. */
export function checkCertificate(region: LinearRegion, cert: Certificate): Verdict {
  switch (cert.kind) {
    case 'baseline':
      return { kind: 'baseline', accepted: true, reason: 'the declared evolution itself' };
    case 'quotient': {
      const ok = certifyAnnihilator(region.U, cert.mu);
      return { kind: 'quotient', accepted: ok, reason: ok ? 'μ is monic and μ(U) = 0' : 'μ(U) ≠ 0 or μ not monic' };
    }
    case 'spectral': {
      const { E, G } = cert;
      if (E.length !== 2 || G.length !== 2) return { kind: 'spectral', accepted: false, reason: 'shape' };
      const U = region.U.map((r) => r.map((q) => K.rational(q)));
      let ok = true;
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 2; j++) {
          const ue = U[i][0].mul(E[0][j]).add(U[i][1].mul(E[1][j]));
          ok &&= ue.eq(E[i][j].mul(G[j]));
        }
      const det = E[0][0].mul(E[1][1]).sub(E[0][1].mul(E[1][0]));
      ok &&= !det.isZero();
      return { kind: 'spectral', accepted: ok, reason: ok ? 'UE = EG over 𝕂 with det E ≠ 0' : 'UE ≠ EG or E singular' };
    }
    case 'minimal': {
      const ok = certifyEquivalent(cert.realization, { a: region.U, b: region.x0, c: region.c });
      return { kind: 'minimal', accepted: ok, reason: ok ? 'agrees on d1 + d2 terms (hence on all n)' : 'differs within d1 + d2 terms' };
    }
  }
}

// ── the library and the decision rule ───────────────────────────────────────

export interface LibraryEntry {
  readonly region: string;
  readonly installed: Candidate[];
  readonly verdicts: Verdict[];
  readonly kernel: string;
}

export class CertifiedLibrary {
  private readonly entries = new Map<string, LibraryEntry>();

  get size(): number {
    return this.entries.size;
  }

  /** L_{n+1} = L_n ∪ Certified(R_n). Returns the entry for the region. */
  admit(region: LinearRegion, proposals: Candidate[] = proposeCandidates(region)): LibraryEntry {
    const verdicts = proposals.map((p) => checkCertificate(region, p.certificate));
    const installed = proposals.filter((_, i) => verdicts[i].accepted);
    if (!installed.some((c) => c.kind === 'baseline')) installed.unshift(baseline(region));
    const entry = { region: region.name, installed, verdicts, kernel: KERNEL_VERSION };
    this.entries.set(region.name, entry);
    return entry;
  }

  get(name: string): LibraryEntry | undefined {
    return this.entries.get(name);
  }

  /** Choose the installed candidate with the lowest estimated cost for horizon n (eq. 46). */
  choose(name: string, n: bigint): Candidate {
    const e = this.entries.get(name);
    if (!e) throw new RangeError(`region ${name} is not in the library`);
    return e.installed.reduce((best, c) => (c.estimatedCost(n) < best.estimatedCost(n) ? c : best));
  }
}
