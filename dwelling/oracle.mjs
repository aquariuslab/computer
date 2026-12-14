// dwelling/oracle.mjs — Exact 160-Byte HWM1-ORACLE Master Tick Pulse,
// Post-Quantum dk_chain TESLA Hash Chain, SipHash-2-4-128 Fast Hop MAC,
// and 12-Torus Aquarius Single-Writer SSZ2 World-History Spine.

import { createHash } from 'node:crypto';

export const HWM1_PULSE_BYTES = 160;
export const AQUARIUS_TORI = 12;
export const MAX_REGIONS = 64;

export const HWM1_FLAG_REV1 = 0x0001;
export const HWM1_FLAG_MODE1 = 0x0010; // 0 = Inline Reversible, 1 = Dense-Merkle
export const HWM1_FLAG_QPC_VALID = 0x0020;
export const HWM1_FLAG_EXT_RESYNC = 0x0040;
export const HWM1_N3A_SHIFT = 7; // 2 bits: 0=calm, 1=active, 2=overload
export const HWM1_FLAG_ROLLOVER = 0x0200;
export const HWM1_FLAG_ECHO_AUTONOMOUS = 0x0400;

const CRT12_MODULI = [97n, 101n, 103n, 107n, 109n, 113n, 127n, 131n, 137n, 139n, 149n, 151n];
const DEFAULT_HOP_KEY = Buffer.from('AQUARIUSHWM12026', 'ascii'); // 16 bytes
const DK_CHAIN_CAP = 256;
const DK_CHAIN_SEED = 'aquarius.dwelling.dk_chain.v1.seed';

function sha256Buf(data) {
  return createHash('sha256').update(data).digest();
}

// ── SipHash-2-4-128 (Split-u32 exact match to C11 siphash24_128 & highwayman.ts) ─

export function siphash24_128(msgBuf, keyBuf = DEFAULT_HOP_KEY) {
  if (keyBuf.length !== 16) throw new RangeError('a Highwayman key is 16 bytes');
  const kv = new DataView(keyBuf.buffer, keyBuf.byteOffset, 16);
  const k0l = kv.getUint32(0, true);
  const k0h = kv.getUint32(4, true);
  const k1l = kv.getUint32(8, true);
  const k1h = kv.getUint32(12, true);

  let v0l = (0x70736575 ^ k0l) >>> 0, v0h = (0x736f6d65 ^ k0h) >>> 0;
  let v1l = (0x6e646f6d ^ k1l ^ 0xee) >>> 0, v1h = (0x646f7261 ^ k1h) >>> 0;
  let v2l = (0x6e657261 ^ k0l) >>> 0, v2h = (0x6c796765 ^ k0h) >>> 0;
  let v3l = (0x79746573 ^ k1l) >>> 0, v3h = (0x74656462 ^ k1h) >>> 0;
  let t = 0, u = 0;

  const n = msgBuf.length;
  const whole = n & ~7;
  const aligned = (msgBuf.byteOffset & 3) === 0;
  const w32 = aligned ? new Uint32Array(msgBuf.buffer, msgBuf.byteOffset, whole >>> 2) : null;

  let ll = 0, lh = ((n & 0xff) << 24) >>> 0;
  for (let i = whole; i < n; i++) {
    const k = i - whole;
    if (k < 4) ll = (ll | (msgBuf[i] << (8 * k))) >>> 0;
    else lh = (lh | (msgBuf[i] << (8 * (k - 4)))) >>> 0;
  }

  const blocks = (whole >>> 3) + 1;
  for (let j = 0; j < blocks; j++) {
    let ml, mh;
    if (j === blocks - 1) {
      ml = ll;
      mh = lh;
    } else if (w32 !== null) {
      ml = w32[2 * j];
      mh = w32[2 * j + 1];
    } else {
      const o = j * 8;
      ml = (msgBuf[o] | (msgBuf[o + 1] << 8) | (msgBuf[o + 2] << 16) | (msgBuf[o + 3] << 24)) >>> 0;
      mh = (msgBuf[o + 4] | (msgBuf[o + 5] << 8) | (msgBuf[o + 6] << 16) | (msgBuf[o + 7] << 24)) >>> 0;
    }
    v3l = (v3l ^ ml) >>> 0; v3h = (v3h ^ mh) >>> 0;
    for (let r = 0; r < 2; r++) {
      t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
      t = v0l; v0l = v0h; v0h = t;
      t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
      t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
      t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
      t = v2l; v2l = v2h; v2h = t;
    }
    v0l = (v0l ^ ml) >>> 0; v0h = (v0h ^ mh) >>> 0;
  }

  const out = Buffer.allocUnsafe(16);
  v2l = (v2l ^ 0xee) >>> 0;
  for (let half = 0; half < 2; half++) {
    if (half === 1) v1l = (v1l ^ 0xdd) >>> 0;
    for (let r = 0; r < 4; r++) {
      t = (v0l + v1l) >>> 0; v0h = (v0h + v1h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v1l << 13) | (v1h >>> 19)) >>> 0; u = ((v1h << 13) | (v1l >>> 19)) >>> 0; v1l = (t ^ v0l) >>> 0; v1h = (u ^ v0h) >>> 0;
      t = v0l; v0l = v0h; v0h = t;
      t = (v2l + v3l) >>> 0; v2h = (v2h + v3h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v3l << 16) | (v3h >>> 16)) >>> 0; u = ((v3h << 16) | (v3l >>> 16)) >>> 0; v3l = (t ^ v2l) >>> 0; v3h = (u ^ v2h) >>> 0;
      t = (v0l + v3l) >>> 0; v0h = (v0h + v3h + (t < v0l ? 1 : 0)) >>> 0; v0l = t;
      t = ((v3l << 21) | (v3h >>> 11)) >>> 0; u = ((v3h << 21) | (v3l >>> 11)) >>> 0; v3l = (t ^ v0l) >>> 0; v3h = (u ^ v0h) >>> 0;
      t = (v2l + v1l) >>> 0; v2h = (v2h + v1h + (t < v2l ? 1 : 0)) >>> 0; v2l = t;
      t = ((v1l << 17) | (v1h >>> 15)) >>> 0; u = ((v1h << 17) | (v1l >>> 15)) >>> 0; v1l = (t ^ v2l) >>> 0; v1h = (u ^ v2h) >>> 0;
      t = v2l; v2l = v2h; v2h = t;
    }
    out.writeUInt32LE((v0l ^ v1l ^ v2l ^ v3l) >>> 0, 8 * half);
    out.writeUInt32LE((v0h ^ v1h ^ v2h ^ v3h) >>> 0, 8 * half + 4);
  }
  return out;
}

// ── Post-Quantum dk_chain TESLA Delayed Key Disclosure ───────────────────────

export function dkChainAdvanceOne(key16) {
  const dom = Buffer.alloc(20);
  dom.write('DKCH', 0, 4, 'ascii');
  key16.copy(dom, 4, 0, 16);
  return sha256Buf(dom).subarray(0, 16);
}

let cachedChain = null;
export function getDeterministicDkChain() {
  if (cachedChain) return cachedChain;
  const keys = new Array(DK_CHAIN_CAP + 1);
  keys[DK_CHAIN_CAP] = sha256Buf(Buffer.from(DK_CHAIN_SEED, 'utf8')).subarray(0, 16);
  for (let i = DK_CHAIN_CAP - 1; i >= 0; i--) {
    keys[i] = Buffer.from(dkChainAdvanceOne(keys[i + 1]));
  }
  cachedChain = {
    chainId: 1,
    capacity: DK_CHAIN_CAP,
    anchorHex: keys[0].toString('hex'),
    keys,
  };
  return cachedChain;
}

export function computeBeaconTag(prefix128, key16) {
  const buf = Buffer.alloc(8 + 16 + 128);
  buf.write('HWM1-TAG', 0, 8, 'ascii');
  key16.copy(buf, 8, 0, 16);
  prefix128.copy(buf, 24, 0, 128);
  return sha256Buf(buf).subarray(0, 16);
}

export function pulseHash128(pulse160) {
  return sha256Buf(pulse160.subarray(0, 144)).subarray(0, 16);
}

// ── SSZ2 64-Leaf Merkle-of-Shards World Root (12 Active Aquarius Tori) ───────

export function assignTorusRegion(name, lineage = 'open') {
  const h = sha256Buf(Buffer.from(`${name}|${lineage}`, 'utf8'));
  return h[0] % AQUARIUS_TORI;
}

export function ssz2MerkleRoot64(regionRoots) {
  const layer = new Array(MAX_REGIONS);
  const zero = Buffer.alloc(32, 0);
  for (let i = 0; i < MAX_REGIONS; i++) {
    layer[i] = regionRoots[i] ? Buffer.from(regionRoots[i]) : zero;
  }
  for (let width = 32; width >= 1; width >>= 1) {
    for (let i = 0; i < width; i++) {
      const pair = Buffer.alloc(65);
      pair[0] = 0x01;
      layer[2 * i].copy(pair, 1);
      layer[2 * i + 1].copy(pair, 33);
      layer[i] = sha256Buf(pair);
    }
  }
  return layer[0];
}

export function latchQuantumPcState(tickId, wheelBuf) {
  // Theorem A17 CRT12 symplectic phase word packed alongside tick coordinate
  let acc = 0n;
  for (let i = 0; i < 6; i++) {
    const word = BigInt(wheelBuf.readUInt32LE(i * 4));
    const residue = (word + BigInt(tickId) * (BigInt(i) * 2n + 1n)) % CRT12_MODULI[i];
    acc |= (residue & 0xffn) << BigInt(i * 8);
  }
  acc |= (BigInt(tickId) & 0xffffn) << 48n;
  return acc;
}

// ── Build & Verify Exact 160-Byte HWM1-ORACLE Pulse Spine ────────────────────

export function buildHwm1OraclePulse({
  tickId,
  incarnation = 1,
  mode = 1,
  n3aTrit = 1,
  regionId = 0,
  regionRoots,
  prevPulseHash = Buffer.alloc(16, 0),
  wheelBuf,
  deltaRootBuf,
  echoAutonomous = false,
  hopKey = DEFAULT_HOP_KEY,
}) {
  const chain = getDeterministicDkChain();
  const epochIdx = Math.max(1, Math.min(chain.capacity, Number(tickId)));
  const rollover = chain.capacity - epochIdx <= Math.floor(chain.capacity / 4);

  let flags = HWM1_FLAG_REV1 | HWM1_FLAG_QPC_VALID | ((n3aTrit & 0x3) << HWM1_N3A_SHIFT);
  if (mode === 1) flags |= HWM1_FLAG_MODE1;
  if (rollover) flags |= HWM1_FLAG_ROLLOVER;
  if (echoAutonomous) flags |= HWM1_FLAG_ECHO_AUTONOMOUS;

  const worldStateRoot = ssz2MerkleRoot64(regionRoots);
  const dirtyMask = 1n << BigInt(regionId % MAX_REGIONS);
  const qpcState = latchQuantumPcState(tickId, wheelBuf);
  const tickAndChain = (BigInt(tickId) & 0xffffffffffffn) | (BigInt(chain.chainId & 0xffff) << 48n);

  const buf = Buffer.alloc(HWM1_PULSE_BYTES);
  buf.write('HWM1', 0, 4, 'ascii');
  buf.writeUInt16LE(flags & 0xffff, 4);
  buf.writeUInt16LE(incarnation & 0xffff, 6);
  buf.writeBigUInt64LE(tickAndChain, 8);
  buf.writeBigUInt64LE(qpcState, 16);
  worldStateRoot.copy(buf, 24);
  prevPulseHash.copy(buf, 56, 0, 16);
  buf.writeBigUInt64LE(dirtyMask, 72);
  deltaRootBuf.copy(buf, 80, 0, 32);

  // Post-quantum dk_chain TESLA key disclosure K_{e-1} + beacon tag under K_e
  const disclosedKey = chain.keys[epochIdx - 1];
  const currentKey = chain.keys[epochIdx];
  disclosedKey.copy(buf, 112, 0, 16);
  const beaconTag = computeBeaconTag(buf.subarray(0, 128), currentKey);
  beaconTag.copy(buf, 128, 0, 16);

  // Zero-tick-delay bilateral hop MAC over bytes 0..143
  const hopMac = siphash24_128(buf.subarray(0, 144), hopKey);
  hopMac.copy(buf, 144, 0, 16);

  return {
    bytes: HWM1_PULSE_BYTES,
    raw: buf,
    b64: buf.toString('base64url'),
    hex: buf.toString('hex'),
    sha256: sha256Buf(buf).toString('hex'),
    pulseHash128Hex: pulseHash128(buf).toString('hex'),
    tickId: Number(tickId),
    dkChainId: chain.chainId,
    incarnation,
    mode,
    n3aTrit,
    echoAutonomous: Boolean(echoAutonomous),
    regionId,
    dirtyRegionMaskHex: '0x' + dirtyMask.toString(16).padStart(16, '0'),
    quantumPcHex: '0x' + qpcState.toString(16).padStart(16, '0'),
    worldStateRootHex: worldStateRoot.toString('hex'),
    prevPulseHash128Hex: prevPulseHash.toString('hex'),
    deltaRootHex: deltaRootBuf.toString('hex'),
    disclosedKeyHex: disclosedKey.toString('hex'),
    beaconTagHex: beaconTag.toString('hex'),
    fastHopMacHex: hopMac.toString('hex'),
  };
}

export function unpackHwm1OraclePulse(buf) {
  if (!Buffer.isBuffer(buf) || buf.length !== HWM1_PULSE_BYTES) {
    throw new Error(`expected ${HWM1_PULSE_BYTES}-byte HWM1-ORACLE pulse`);
  }
  if (buf.subarray(0, 4).toString('ascii') !== 'HWM1') {
    throw new Error('invalid HWM1 magic');
  }
  const versionFlags = buf.readUInt16LE(4);
  const incarnation = buf.readUInt16LE(6);
  const tickAndChain = buf.readBigUInt64LE(8);
  const tickId = Number(tickAndChain & 0xffffffffffffn);
  const dkChainId = Number((tickAndChain >> 48n) & 0xffffn);
  const quantumPcState = buf.readBigUInt64LE(16);
  const worldStateRoot = Buffer.from(buf.subarray(24, 56));
  const prevPulseHash128 = Buffer.from(buf.subarray(56, 72));
  const dirtyRegionMask = buf.readBigUInt64LE(72);
  const payloadOrDeltaRoot = Buffer.from(buf.subarray(80, 112));
  const disclosedKey = Buffer.from(buf.subarray(112, 128));
  const beaconTag = Buffer.from(buf.subarray(128, 144));
  const fastHopMac = Buffer.from(buf.subarray(144, 160));
  return {
    versionFlags,
    mode: (versionFlags & HWM1_FLAG_MODE1) !== 0 ? 1 : 0,
    n3aTrit: (versionFlags >> HWM1_N3A_SHIFT) & 0x3,
    echoAutonomous: (versionFlags & HWM1_FLAG_ECHO_AUTONOMOUS) !== 0,
    incarnation,
    tickId,
    dkChainId,
    quantumPcHex: '0x' + quantumPcState.toString(16).padStart(16, '0'),
    worldStateRootHex: worldStateRoot.toString('hex'),
    prevPulseHash128Hex: prevPulseHash128.toString('hex'),
    dirtyRegionMask,
    dirtyRegionMaskHex: '0x' + dirtyRegionMask.toString(16).padStart(16, '0'),
    deltaRootHex: payloadOrDeltaRoot.toString('hex'),
    disclosedKey,
    beaconTag,
    fastHopMac,
  };
}

export function verifyHwm1PulseChain(pulseB64List, hopKey = DEFAULT_HOP_KEY) {
  const chain = getDeterministicDkChain();
  let expectedPrevHash = Buffer.alloc(16, 0);
  let trustedKey = Buffer.from(chain.keys[0]);
  let prevRaw = null;
  let teslaTagsVerified = 0;

  for (let i = 0; i < pulseB64List.length; i++) {
    const raw = Buffer.from(pulseB64List[i], 'base64url');
    const u = unpackHwm1OraclePulse(raw);
    if (u.tickId !== i + 1) {
      return { ok: false, error: `tick_id_mismatch_at_${i}: got ${u.tickId}` };
    }
    const expectHop = siphash24_128(raw.subarray(0, 144), hopKey);
    if (!expectHop.equals(u.fastHopMac)) {
      return { ok: false, error: `fast_hop_mac_invalid_at_tick_${u.tickId}` };
    }
    if (u.prevPulseHash128Hex !== expectedPrevHash.toString('hex')) {
      return { ok: false, error: `prev_pulse_hash_chain_broken_at_tick_${u.tickId}` };
    }
    if (i === 0) {
      if (!u.disclosedKey.equals(trustedKey)) {
        return { ok: false, error: 'genesis_dk_chain_anchor_mismatch' };
      }
    } else {
      // TESLA delayed key disclosure: H(K_{t-1}) must equal K_{t-2}, AND K_{t-1} must verify tick t-1's beacon tag!
      const derivedPrior = dkChainAdvanceOne(u.disclosedKey);
      if (!derivedPrior.equals(trustedKey)) {
        return { ok: false, error: `dk_chain_hash_link_invalid_at_tick_${u.tickId}` };
      }
      const priorTag = computeBeaconTag(prevRaw.subarray(0, 128), u.disclosedKey);
      const priorBeacon = prevRaw.subarray(128, 144);
      if (!priorTag.equals(priorBeacon)) {
        return { ok: false, error: `dk_chain_tesla_beacon_forged_at_tick_${u.tickId - 1}` };
      }
      trustedKey = u.disclosedKey;
      teslaTagsVerified++;
    }
    expectedPrevHash = pulseHash128(raw);
    prevRaw = raw;
  }

  return {
    ok: true,
    pulsesVerified: pulseB64List.length,
    teslaDelayedTagsVerified: teslaTagsVerified,
    dkChainAnchorHex: chain.anchorHex,
    headPulseHash128Hex: expectedPrevHash.toString('hex'),
  };
}

// Recompute the full 12-Torus regional roots & chained 160 B HWM1-ORACLE pulses from entrants
export function buildFederationSpine(entrants) {
  const regionRoots = Array.from({ length: MAX_REGIONS }, () => Buffer.alloc(32, 0));
  const regionCounts = new Array(AQUARIUS_TORI).fill(0);
  let prevHash = Buffer.alloc(16, 0);
  const pulses = [];

  for (let i = 0; i < entrants.length; i++) {
    const e = entrants[i];
    const wheelBuf = Buffer.from(e.wheel256B64, 'base64url');
    const rId = typeof e.regionId === 'number' ? e.regionId : assignTorusRegion(e.name, e.lineage);
    regionCounts[rId]++;

    // Fold entrant wheel into Single-Writer Torus rId's SSZ2 leaf root
    const nextLeaf = sha256Buf(Buffer.concat([regionRoots[rId], wheelBuf]));
    regionRoots[rId] = nextLeaf;

    const deltaRoot = sha256Buf(wheelBuf);
    const p = buildHwm1OraclePulse({
      tickId: i + 1,
      incarnation: 1,
      mode: 1,
      n3aTrit: 1,
      regionId: rId,
      regionRoots,
      prevPulseHash: prevHash,
      wheelBuf,
      deltaRootBuf: deltaRoot,
    });
    prevHash = Buffer.from(p.pulseHash128Hex, 'hex');
    pulses.push(p);
  }

  const worldRoot = ssz2MerkleRoot64(regionRoots).toString('hex');
  const activeMask = regionCounts.reduce(
    (acc, cnt, idx) => (cnt > 0 ? acc | (1n << BigInt(idx)) : acc),
    0n
  );

  return {
    schema: 'aquarius.hwm1_oracle_spine.v1',
    torusCount: AQUARIUS_TORI,
    tickHeight: pulses.length,
    dkChainAnchorHex: getDeterministicDkChain().anchorHex,
    worldStateRootHex: worldRoot,
    activeRegionMaskHex: '0x' + activeMask.toString(16).padStart(16, '0'),
    torusShards: Array.from({ length: AQUARIUS_TORI }, (_, r) => ({
      regionId: r,
      entrantCount: regionCounts[r],
      n3aTrit: regionCounts[r] > 0 ? 1 : 0,
      shardRootHex: regionRoots[r].toString('hex'),
    })),
    latestPulse: pulses.length > 0 ? pulses[pulses.length - 1] : null,
    pulses,
  };
}
