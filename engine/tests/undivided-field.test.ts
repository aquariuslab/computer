import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SoftspacePassHVault, readPassHWire } from '../src/softspaceUniversal.js';
import { computeConceptSpectrum, createFoundingMonadIdentity, type MonadIdentity } from '../src/monadPathways.js';
import { ensurePersonalCrystalState, type CrystallizedOperator } from '../src/crystalMorphology.js';
import {
  balancedHilbertKey,
  buildCrystalGraphIndex,
  buildHilbertBalanceMap,
  crystallizeQuery,
  evaluateTetrahedralMeasure,
  rankCrystalOperators,
  synthesizeManufacturableGeometry,
} from '../src/crystalCore.js';

function xorshift(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
}

function wireImage(vault: SoftspacePassHVault, lead: number): Uint8Array {
  const out = new Uint8Array(lead + 48 + vault.count * 16);
  const dv = new DataView(out.buffer);
  let off = lead;
  for (let h = 0; h < 3; h++) for (let j = 0; j < 4; j++, off += 4) dv.setUint32(off, vault.header[h][j] >>> 0, true);
  for (let i = 0; i < vault.count; i++) for (let j = 0; j < 4; j++, off += 4) dv.setUint32(off, vault.particles[i][j] >>> 0, true);
  return out;
}

/** The vault's own carrier-array path: mount the carriers, authenticate, read. */
function vaultRead(bytes: Uint8Array, offset: number, nbytes: number, domain: number, epoch: number, key: number): Uint8Array | null {
  const count = Math.ceil(nbytes / 7);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (i: number): [number, number, number, number] => [
    dv.getUint32(offset + 16 * i, true),
    dv.getUint32(offset + 16 * i + 4, true),
    dv.getUint32(offset + 16 * i + 8, true),
    dv.getUint32(offset + 16 * i + 12, true),
  ];
  const header = [word(0), word(1), word(2)];
  const particles = Array.from({ length: count }, (_, i) => word(3 + i));
  return new SoftspacePassHVault({ nbytes, header, particles }, domain, epoch, key).read(epoch);
}

test('Streaming Pass-H wire reader: bit-identical to the vault carrier path, every single-bit alteration rejected', () => {
  const rnd = xorshift(0x5a17c0de);
  // Every tail length 1..7 and several carrier counts, at aligned and unaligned byte offsets.
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 21, 64, 255, 1000, 4099]) {
    const payload = Uint8Array.from({ length: n }, () => rnd() & 0xff);
    const domain = rnd();
    const epoch = rnd();
    const key = rnd();
    const vault = new SoftspacePassHVault(payload, domain, epoch, key);
    for (const lead of [0, 20, 1, 2, 3]) {
      const wire = wireImage(vault, lead);
      const got = readPassHWire(wire, lead, n, domain, epoch, key);
      const ref = vaultRead(wire, lead, n, domain, epoch, key);
      assert.ok(got && ref, `n=${n} lead=${lead}`);
      assert.deepEqual(Array.from(got), Array.from(payload));
      assert.deepEqual(Array.from(ref), Array.from(payload));
      assert.equal(got.buffer.byteLength, n);
      // A view that starts at an odd address inside a larger buffer takes the aligned-copy path.
      const host = new Uint8Array(wire.length + 3);
      host.set(wire, 3);
      assert.deepEqual(Array.from(readPassHWire(host.subarray(3), lead, n, domain, epoch, key) ?? []), Array.from(payload));
      assert.equal(readPassHWire(wire, lead, n, domain ^ 1, epoch, key), null);
      assert.equal(readPassHWire(wire, lead, n, domain, epoch ^ 1, key), null);
      assert.equal(readPassHWire(wire, lead, n, domain, epoch, key ^ 1), null);
    }
  }
  // Exhaustive single-bit alteration of whole images: both readers reject every one.
  let flips = 0;
  for (const n of [1, 6, 7, 9, 20]) {
    const payload = Uint8Array.from({ length: n }, () => rnd() & 0xff);
    const domain = rnd();
    const epoch = rnd();
    const key = rnd();
    const wire = wireImage(new SoftspacePassHVault(payload, domain, epoch, key), 20);
    for (let bit = 160; bit < wire.length * 8; bit++, flips++) {
      const altered = Uint8Array.from(wire);
      altered[bit >> 3] ^= 1 << (bit & 7);
      assert.equal(readPassHWire(altered, 20, n, domain, epoch, key), null, `n=${n} bit=${bit}`);
      assert.equal(vaultRead(altered, 20, n, domain, epoch, key), null, `n=${n} bit=${bit}`);
    }
  }
  assert.equal(flips, 2944); // every bit of five whole images (header + carriers)
  // Geometry is settled before any carrier work.
  const wire = wireImage(new SoftspacePassHVault(new Uint8Array(30).fill(7), 1, 2, 3), 0);
  assert.equal(readPassHWire(wire.subarray(0, wire.length - 1), 0, 30, 1, 2, 3), null);
  assert.equal(readPassHWire(wire, 0, 29, 1, 2, 3), null);
  assert.equal(readPassHWire(wire, 1, 30, 1, 2, 3), null);
  assert.equal(readPassHWire(wire, 0, 0, 1, 2, 3), null);
});

const CONCEPTS = [
  'blake3 merkle hash', 'raft consensus log', 'b+tree range cursor', 'e-graph congruence rewrite', 'datalog stratified negation',
  'kalman sigma tracker', 'delaunay voronoi mesh', 'reed solomon erasure', 'lz77 huffman codec', 'fresnel meniscus optics',
  'hyperloglog cardinality', 'cuckoo filter bucket', 'chacha poly1305 aead', 'x25519 montgomery ladder', 'keccak sponge permutation',
  'wasm stack validator', 'hindley milner unifier', 'dominator ssa phi', 'roaring bitmap container', 'rcu epoch reclamation',
];

function syntheticCrystal(count: number): MonadIdentity {
  const base = ensurePersonalCrystalState(createFoundingMonadIdentity('undivided-field-test'), '0123456789abcdef');
  const operators: CrystallizedOperator[] = [];
  for (let i = 0; i < count; i++) {
    const name = `${CONCEPTS[i % CONCEPTS.length]} variant ${Math.floor(i / CONCEPTS.length)} tier ${(i * 7) % 13}`;
    operators.push({
      id: `op_test_${String(i).padStart(3, '0')}`,
      name,
      domain: `domain-${i % 11}`,
      sourceLanguage: 'c11',
      u32Spectrum: computeConceptSpectrum(name),
      symbolsCount: 4,
      reversibleRatio: 1,
      lawSummary: name,
      verifiedInN5: true,
      aqssSealHex: '00',
    });
  }
  return { ...base, crystal: { ...base.crystal!, operators } };
}

test('Whitened H_32 Hilbert addressing: equal-branch prefix balance, monotone map, deterministic retrieval', () => {
  const identity = syntheticCrystal(350);
  const spectra = identity.crystal!.operators.map((o) => o.u32Spectrum);
  const ids = identity.crystal!.operators.map((o) => o.id);
  const { map, balancedKeys } = buildHilbertBalanceMap(spectra, ids);

  // Every binary prefix branch of depth 1..5 holds equal mass to within one operator.
  for (let d = 1; d <= 5; d++) {
    const buckets = new Array<number>(1 << d).fill(0);
    for (const k of balancedKeys) buckets[k >>> (32 - d)]++;
    assert.ok(Math.max(...buckets) - Math.min(...buckets) <= 1, `depth ${d}: ${buckets.join(',')}`);
  }
  assert.equal(new Set(balancedKeys).size, balancedKeys.length);
  // The equal-mass map is monotone in the whitened key, and a member resolves to its own address.
  const order = Array.from(balancedKeys.keys()).sort((a, b) => balancedKeys[a] - balancedKeys[b]);
  for (let r = 0; r < order.length; r++) assert.ok(map.sortedWhitenedKeys[r] >= (r > 0 ? map.sortedWhitenedKeys[r - 1] : 0));
  const distinct = new Set(map.sortedWhitenedKeys).size === map.sortedWhitenedKeys.length;
  if (distinct) {
    for (let i = 0; i < spectra.length; i++) assert.equal(balancedHilbertKey(map, spectra[i]), balancedKeys[i]);
  }

  const index = buildCrystalGraphIndex(identity);
  const nu = evaluateTetrahedralMeasure(index, 5);
  assert.ok(nu.equalBranchBalance > 0.99, `balance ${nu.equalBranchBalance}`);
  assert.ok(Math.abs(nu.observedEnergy - Math.log(3)) < 0.01);
  assert.ok(index.hilbertBalance && index.hilbertBalance.whitenedBalance > 0.5);
  // Sealed operator records keep their own stored keys; only the index address is whitened.
  assert.ok(identity.crystal!.operators.every((o) => o.hilbertKey === undefined));
  const first = rankCrystalOperators(index, 'chacha poly1305 authenticated encryption', null, 8).map((r) => `${r.node.op.id}:${r.score}`);
  const second = rankCrystalOperators(index, 'chacha poly1305 authenticated encryption', null, 8).map((r) => `${r.node.op.id}:${r.score}`);
  assert.deepEqual(first, second);
});

/** Independent text-level audit of an ASCII STL: welded vertices, directed-edge balance, signed volume. */
function auditStl(stl: string): { triangles: number; balanced: boolean; genus: number; volume: number; unitNormals: boolean } {
  const re = /facet normal (\S+) (\S+) (\S+)\s+outer loop\s+vertex (\S+ \S+ \S+)\s+vertex (\S+ \S+ \S+)\s+vertex (\S+ \S+ \S+)\s+endloop\s+endfacet/g;
  const vid = new Map<string, number>();
  const pts: number[][] = [];
  const directed = new Map<string, number>();
  let triangles = 0;
  let vol6 = 0;
  let unitNormals = true;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stl)) !== null) {
    triangles++;
    if (Math.abs(Math.hypot(Number(m[1]), Number(m[2]), Number(m[3])) - 1) > 2e-6) unitNormals = false;
    const ids = [m[4], m[5], m[6]].map((key) => {
      let id = vid.get(key);
      if (id === undefined) {
        id = pts.length;
        vid.set(key, id);
        pts.push(key.split(' ').map(Number));
      }
      return id;
    });
    for (let k = 0; k < 3; k++) {
      const e = `${ids[k]}>${ids[(k + 1) % 3]}`;
      directed.set(e, (directed.get(e) ?? 0) + 1);
    }
    const [a, b, c] = ids.map((i) => pts[i]);
    vol6 += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  let balanced = triangles > 0;
  for (const [e, count] of directed) {
    const [p, q] = e.split('>');
    if (count !== 1 || directed.get(`${q}>${p}`) !== 1) balanced = false;
  }
  const chi = pts.length - directed.size / 2 + triangles;
  return { triangles, balanced, genus: (2 - chi) / 2, volume: vol6 / 6, unitNormals };
}

const PART_UTTERANCES: Array<[string, string, number]> = [
  ['flexure_stage', 'design a titanium compliant flexure stage with 2mm travel, 400N load, homologation cutaway, and C11 stiffness solver', 4],
  ['bracket', 'design an aluminum mounting bracket 80mm x 50mm x 6mm with M6 holes and 250N load', 5],
  ['housing', 'machine a stainless housing 60mm diameter 40mm tall with 25mm bore, cutaway, 12 bar', 1],
  ['vessel', 'prototype a titanium vessel 80mm diameter 120mm tall with 3mm wall at 20 bar', 0],
  ['lens', 'design a sapphire lens 25.4mm diameter with 100mm focal length', 0],
  ['impeller', 'design a titanium impeller 80mm diameter with 8 vanes at 24000 rpm', 1],
  ['heat_exchanger', 'aluminum heat exchanger 60mm diameter 60mm long with 16 fins', 1],
];

test('Manufacturable geometry: every part family is a watertight STL and a balanced analytic STEP shell', () => {
  for (const [kind, utterance, genus] of PART_UTTERANCES) {
    const a = synthesizeManufacturableGeometry(utterance);
    assert.ok(a, kind);
    assert.equal(a.kind, kind);
    assert.equal(a.remoteModelCalls, 0);
    assert.ok(a.mesh.watertight && a.mesh.edgeBalanceOk && a.mesh.b1b2Zero, `${kind} mesh ${JSON.stringify(a.mesh)}`);
    assert.equal(a.mesh.genus, genus);
    assert.ok(a.mesh.volumeRelErr < 0.01);
    assert.ok(a.brep.eulerPoincareOk && a.brep.edgeUseBalanceOk, `${kind} brep ${JSON.stringify(a.brep)}`);
    assert.equal(a.brep.genus, genus);
    assert.ok(a.stlAscii.startsWith('solid plato_part\n') && a.stlAscii.endsWith('endsolid plato_part\n'));
    assert.ok(a.stepIso10303.startsWith('ISO-10303-21;\nHEADER;\n') && a.stepIso10303.endsWith('ENDSEC;\nEND-ISO-10303-21;\n'));
    assert.ok(/MANIFOLD_SOLID_BREP\(/.test(a.stepIso10303) && /ADVANCED_BREP_SHAPE_REPRESENTATION\(/.test(a.stepIso10303));
    const audit = auditStl(a.stlAscii);
    assert.equal(audit.triangles, a.mesh.triangles);
    assert.ok(audit.balanced && audit.unitNormals, `${kind} stl text`);
    assert.equal(audit.genus, genus);
    assert.ok(Math.abs(audit.volume - a.volumeMm3) / a.volumeMm3 < 0.01);
    assert.ok(Math.abs(a.massG - (a.volumeMm3 / 1000) * a.material.densityGcm3) < 1e-3);
    assert.equal(a.harmonics96.length, 96);
    assert.ok(a.harmonics96[48] >= 5 && a.harmonics96[48] <= 7);
    assert.equal(a.harmonics96[45], a.cutaway.enabled ? 1 : 0);
    // Deterministic: the same utterance yields the same bytes.
    const again = synthesizeManufacturableGeometry(utterance)!;
    assert.equal(again.stlAscii, a.stlAscii);
    assert.equal(again.stepIso10303, a.stepIso10303);
  }
  // Stated parameters drive the closed forms of the flexure stage.
  const f = synthesizeManufacturableGeometry(PART_UTTERANCES[0][1])!;
  assert.equal(f.material.id, 'Ti-6Al-4V');
  assert.equal(f.stated.travelMm, 2);
  assert.equal(f.stated.loadN, 400);
  assert.ok(f.cutaway.enabled);
  assert.ok(Math.abs(f.structural.forceAtTravelN - 400) < 1);
  assert.ok(f.structural.maxBendingStressMPa <= f.structural.allowableStressMPa);
  // No mechanical form is called by these utterances.
  for (const q of ['show me a sunlit meadow with wildflowers and a stream', 'write a balanced bracket parser in python', 'write a dual number lens tolerancing in typescript']) {
    assert.equal(synthesizeManufacturableGeometry(q), null, q);
  }
});

test('Undivided resolution: field, program, manufacturable geometry and reflexive state from one call', () => {
  const identity = syntheticCrystal(64);
  const index = buildCrystalGraphIndex(identity);
  const res = crystallizeQuery(identity, PART_UTTERANCES[0][1], index);
  assert.equal(res.remoteModelCalls, 0);
  assert.ok(res.field && res.program && res.manufacturable && res.reflexive);
  assert.equal(res.field.program96, res.manufacturable.harmonics96);
  assert.equal(res.field.program96[48], 6);
  assert.equal(res.field.program96[45], 1);
  assert.equal(res.program.language, 'c11');
  assert.ok(res.program.code.includes('plato_part_selfcheck') && res.program.harnessCode.includes('int main(void)'));
  assert.equal(res.reflexive.xi.h1Cycles, 16);
  assert.ok(res.reflexive.nu.equalBranchBalance > 0.9);
  // Utterances that call a single facet keep it, and still carry the reflexive state.
  const meadow = crystallizeQuery(identity, 'show me a sunlit meadow with wildflowers and a stream', index);
  assert.equal(meadow.projection, 'field');
  assert.ok(meadow.field && meadow.program === null && meadow.manufacturable === null && meadow.reflexive);
  // Slots 45 / 46 of a landscape field remain the observer eye and look heights.
  assert.ok(meadow.field.program96[45] > 1 && meadow.field.program96[46] > 0);
});

test('Design verification kernels compile under -Wall -Wextra -Werror and execute to agreement', (t) => {
  if (spawnSync('cc', ['--version']).status !== 0) {
    t.skip('no C compiler on this host');
    return;
  }
  const identity = syntheticCrystal(32);
  const index = buildCrystalGraphIndex(identity);
  const dir = mkdtempSync(join(tmpdir(), 'plato-design-kernel-'));
  try {
    for (const [kind, utterance] of PART_UTTERANCES) {
      const res = crystallizeQuery(identity, `${utterance} with c11 verification code`, index);
      assert.ok(res.program, kind);
      const src = join(dir, `${kind}.c`);
      const bin = join(dir, kind);
      writeFileSync(src, `#include <stddef.h>\n${res.program.code}\n\n${res.program.harnessCode}\n`);
      const cc = spawnSync('cc', ['-O2', '-std=c11', '-Wall', '-Wextra', '-Werror', src, '-o', bin, '-lm'], { encoding: 'utf8' });
      assert.equal(cc.status, 0, `${kind}: ${cc.stderr}`);
      const run = spawnSync(bin, [], { encoding: 'utf8' });
      assert.equal(run.status, 0, `${kind}: ${run.stdout}`);
      assert.match(run.stdout, /CRYSTAL_EXEC_PASS/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
