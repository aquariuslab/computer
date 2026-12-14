// sovereignOverlayVault.ts — the personal overlay of a sovereign crystal, sealed in an incremental-seal vault
//
// The overlay of a local computer (crystalMorphology.ts §9: the personal state and every record the
// canonical base does not hold) lives in one preallocated slab sealed by Kyle Schwenn's incremental
// seal (softspaceIncrementalSeal.ts, byte-exact with ss_seal_* in the C substrate). The slab is a
// log of records:
//
//   0   'SOVL'   4   version   8   used bytes   12   live records   16   total records   20..31  zero
//   32  records: state u8 (1 live, 2 retired) | kind u8 | id length u16 | value length u32 | id | value
//
// A record that changes is retired by one byte and written again at the end; a new record is written
// at the end; the header follows. Each of those is one commitRange of the seal, which costs the
// carriers it touches and returns a sparse involutory patch: applying the patches of a transaction in
// reverse restores every carrier, the digest sum and the header bit for bit, and applying them forward
// again reproduces the commit. So grafting one record into a crystal of any size costs the size of the
// record, and it can be undone and redone exactly.
//
// The plain bytes kept beside the vault are a reading aid only: restore() takes them from a full audit
// of the sealed image, and every read used to decide a commit goes through the seal's own checks.

import { SoftspaceSealVault, type SealPatch, type SealedVaultImage } from './softspaceIncrementalSeal.js';
import {
  OVERLAY_RECORD_KINDS,
  SOVEREIGN_OVERLAY_SCHEMA,
  isSovereignOverlay,
  stableStringify,
  type OverlayRecord,
  type OverlayRecordKind,
  type SovereignOverlay,
  type SovereignPersonalState,
} from './crystalMorphology.js';

export const OVERLAY_VAULT_DOMAIN = 0x534f564c; // 'SOVL'
export const OVERLAY_VAULT_VERSION = 1;
export const OVERLAY_HEADER_BYTES = 32;
/** 256 KiB of plain slab: opened (fully audited) in well under a second; a full slab compacts into a larger one. */
export const OVERLAY_DEFAULT_CAPACITY = 1 << 18;

const MAGIC = 0x4c564f53; // 'SOVL' little-endian
const LIVE = 1;
const RETIRED = 2;
/** Record kinds on the slab: 0 is the personal state, then the overlay record kinds in their order. */
const SLAB_KINDS: readonly ('personal' | OverlayRecordKind)[] = ['personal', ...OVERLAY_RECORD_KINDS];
export type SlabKind = (typeof SLAB_KINDS)[number];

const ENC = new TextEncoder();
const DEC = new TextDecoder('utf-8', { fatal: true });

export class OverlayVaultFull extends Error {
  constructor(readonly needBytes: number, readonly freeBytes: number) {
    super(`the overlay slab has ${freeBytes} B free and the record needs ${needBytes} B`);
  }
}

interface Slot {
  offset: number;
  length: number;
  kind: SlabKind;
  id: string;
  text: string;
}

/** One change of the overlay: the seal patches it made, in order, and what they cost. */
export interface OverlayTransaction {
  readonly patches: readonly SealPatch[];
  readonly fromEpoch: number;
  readonly toEpoch: number;
  /** Carriers the patches rewrote (header carriers not counted). */
  readonly touchedCarriers: number;
  /** Indices of those carriers, ascending, without repeats. */
  readonly carrierIndices: readonly number[];
  /** Plain bytes the transaction wrote into the slab. */
  readonly bytes: number;
  /** Index changes, for undo and redo. */
  readonly added: readonly Slot[];
  readonly retired: readonly Slot[];
  readonly headerBefore: Uint8Array;
  readonly headerAfter: Uint8Array;
}

const keyOf = (kind: SlabKind, id: string): string => `${SLAB_KINDS.indexOf(kind)}\u0000${id}`;

function readHeader(plain: Uint8Array): { used: number; live: number; total: number } | null {
  if (plain.length < OVERLAY_HEADER_BYTES) return null;
  const dv = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
  if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) !== OVERLAY_VAULT_VERSION) return null;
  const used = dv.getUint32(8, true);
  if (used < OVERLAY_HEADER_BYTES || used > plain.length) return null;
  return { used, live: dv.getUint32(12, true), total: dv.getUint32(16, true) };
}

function headerBytes(used: number, live: number, total: number): Uint8Array {
  const h = new Uint8Array(OVERLAY_HEADER_BYTES);
  const dv = new DataView(h.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, OVERLAY_VAULT_VERSION, true);
  dv.setUint32(8, used, true);
  dv.setUint32(12, live, true);
  dv.setUint32(16, total, true);
  return h;
}

function encodeRecord(kind: SlabKind, id: string, text: string): Uint8Array {
  const idBytes = ENC.encode(id);
  const valBytes = ENC.encode(text);
  if (idBytes.length > 0xffff) throw new RangeError('overlay record id is too long');
  const out = new Uint8Array(8 + idBytes.length + valBytes.length);
  const dv = new DataView(out.buffer);
  out[0] = LIVE;
  out[1] = SLAB_KINDS.indexOf(kind);
  dv.setUint16(2, idBytes.length, true);
  dv.setUint32(4, valBytes.length, true);
  out.set(idBytes, 8);
  out.set(valBytes, 8 + idBytes.length);
  return out;
}

export class SovereignOverlayVault {
  private plain: Uint8Array;
  private readonly index = new Map<string, Slot>();
  private used: number;
  private live: number;
  private total: number;

  private constructor(readonly vault: SoftspaceSealVault, plain: Uint8Array, slots: Slot[], h: { used: number; live: number; total: number }) {
    this.plain = plain;
    this.used = h.used;
    this.live = h.live;
    this.total = h.total;
    for (const s of slots) this.index.set(keyOf(s.kind, s.id), s);
  }

  /** A new, empty overlay slab of `capacity` plain bytes, sealed under `key` at epoch 1. */
  static create(key: Uint8Array, capacity: number = OVERLAY_DEFAULT_CAPACITY): SovereignOverlayVault {
    if (!Number.isInteger(capacity) || capacity < OVERLAY_HEADER_BYTES + 64) throw new RangeError('overlay slab capacity');
    const plain = new Uint8Array(capacity);
    plain.set(headerBytes(OVERLAY_HEADER_BYTES, 0, 0), 0);
    return new SovereignOverlayVault(new SoftspaceSealVault(plain, OVERLAY_VAULT_DOMAIN, 1, key), plain, [], { used: OVERLAY_HEADER_BYTES, live: 0, total: 0 });
  }

  /**
   * The overlay vault of a sealed image, or null: the image passes the seal's full audit under the key
   * and its slab parses as a well-formed log (every record inside the used region, every text valid
   * UTF-8, the header's counts the ones the log has). Anything else is refused whole.
   */
  static restore(image: SealedVaultImage, key: Uint8Array): SovereignOverlayVault | null {
    if (image.domain !== OVERLAY_VAULT_DOMAIN) return null;
    const vault = SoftspaceSealVault.restore(image, key);
    if (!vault) return null;
    const plain = vault.read(vault.epoch);
    if (!plain) return null;
    const h = readHeader(plain);
    if (!h) return null;
    const slots: Slot[] = [];
    let live = 0;
    let total = 0;
    let at = OVERLAY_HEADER_BYTES;
    const dv = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
    try {
      while (at < h.used) {
        if (at + 8 > h.used) return null;
        const state = plain[at];
        const kind = SLAB_KINDS[plain[at + 1]];
        const idLen = dv.getUint16(at + 2, true);
        const valLen = dv.getUint32(at + 4, true);
        const length = 8 + idLen + valLen;
        if ((state !== LIVE && state !== RETIRED) || kind === undefined || at + length > h.used) return null;
        total++;
        if (state === LIVE) {
          const id = DEC.decode(plain.subarray(at + 8, at + 8 + idLen));
          const text = DEC.decode(plain.subarray(at + 8 + idLen, at + length));
          if (slots.some((s) => s.kind === kind && s.id === id)) return null; // one live record per key
          slots.push({ offset: at, length, kind, id, text });
          live++;
        }
        at += length;
      }
    } catch {
      return null;
    }
    if (at !== h.used || live !== h.live || total !== h.total) return null;
    for (let i = h.used; i < plain.length; i++) if (plain[i] !== 0) return null; // the free region is blank
    return new SovereignOverlayVault(vault, plain, slots, h);
  }

  get epoch(): number {
    return this.vault.epoch;
  }

  get stats(): { capacity: number; used: number; free: number; live: number; total: number; carriers: number } {
    return { capacity: this.plain.length, used: this.used, free: this.plain.length - this.used, live: this.live, total: this.total, carriers: this.vault.count };
  }

  /** The live records in the order they were written. */
  records(): { kind: SlabKind; id: string; text: string }[] {
    return [...this.index.values()].sort((a, b) => a.offset - b.offset).map(({ kind, id, text }) => ({ kind, id, text }));
  }

  get(kind: SlabKind, id: string): string | null {
    return this.index.get(keyOf(kind, id))?.text ?? null;
  }

  private commitBytes(patches: SealPatch[], offset: number, data: Uint8Array): void {
    const p = this.vault.commitRange(this.vault.epoch, this.vault.epoch + 1, offset, data);
    if (!p) throw new Error('the overlay vault refused a commit: its seal does not hold');
    patches.push(p);
  }

  private transact(retire: Slot | undefined, add: { kind: SlabKind; id: string; text: string } | undefined): OverlayTransaction {
    const fromEpoch = this.vault.epoch;
    const headerBefore = this.plain.slice(0, OVERLAY_HEADER_BYTES);
    const record = add ? encodeRecord(add.kind, add.id, add.text) : null;
    if (record && this.used + record.length > this.plain.length) throw new OverlayVaultFull(record.length, this.plain.length - this.used);
    const patches: SealPatch[] = [];
    const added: Slot[] = [];
    const retired: Slot[] = [];
    let bytes = 0;
    try {
      if (retire) {
        this.commitBytes(patches, retire.offset, Uint8Array.of(RETIRED));
        bytes += 1;
        retired.push(retire);
      }
      let used = this.used;
      if (record && add) {
        this.commitBytes(patches, used, record);
        bytes += record.length;
        added.push({ offset: used, length: record.length, kind: add.kind, id: add.id, text: add.text });
        used += record.length;
      }
      const headerAfter = headerBytes(used, this.live + added.length - retired.length, this.total + added.length);
      this.commitBytes(patches, 0, headerAfter);
      bytes += OVERLAY_HEADER_BYTES;
      const tx: OverlayTransaction = {
        patches, fromEpoch, toEpoch: this.vault.epoch, bytes, added, retired, headerBefore, headerAfter,
        ...carriersOf(patches),
      };
      this.settle(tx, true);
      return tx;
    } catch (err) {
      // No partial transaction: what was committed is taken back, last patch first
      for (let i = patches.length - 1; i >= 0; i--) this.vault.togglePatch(patches[i]);
      throw err;
    }
  }

  /** Brings the plain mirror and the index to the state after (forward) or before a transaction. */
  private settle(tx: OverlayTransaction, forward: boolean): void {
    for (const s of tx.retired) {
      this.plain[s.offset] = forward ? RETIRED : LIVE;
      if (forward) this.index.delete(keyOf(s.kind, s.id));
    }
    for (const s of tx.added) {
      if (forward) {
        this.plain.set(encodeRecord(s.kind, s.id, s.text), s.offset);
        this.index.set(keyOf(s.kind, s.id), s);
      } else {
        this.plain.fill(0, s.offset, s.offset + s.length);
        this.index.delete(keyOf(s.kind, s.id));
      }
    }
    if (!forward) for (const s of tx.retired) this.index.set(keyOf(s.kind, s.id), s);
    const h = forward ? tx.headerAfter : tx.headerBefore;
    this.plain.set(h, 0);
    const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    this.used = dv.getUint32(8, true);
    this.live = dv.getUint32(12, true);
    this.total = dv.getUint32(16, true);
  }

  /** Writes a record, or does nothing when the live record under that key already has this text. */
  put(kind: SlabKind, id: string, text: string): OverlayTransaction | null {
    const held = this.index.get(keyOf(kind, id));
    if (held && held.text === text) return null;
    return this.transact(held, { kind, id, text });
  }

  /** Retires the live record under a key, or does nothing when there is none. */
  remove(kind: SlabKind, id: string): OverlayTransaction | null {
    const held = this.index.get(keyOf(kind, id));
    return held ? this.transact(held, undefined) : null;
  }

  /** Takes a transaction back exactly. It must be the last one applied. */
  undo(tx: OverlayTransaction): boolean {
    if (this.vault.epoch !== tx.toEpoch) return false;
    for (let i = tx.patches.length - 1; i >= 0; i--) {
      if (!this.vault.togglePatch(tx.patches[i])) {
        for (let j = i + 1; j < tx.patches.length; j++) this.vault.togglePatch(tx.patches[j]);
        return false;
      }
    }
    this.settle(tx, false);
    return true;
  }

  /** Applies again a transaction that was taken back. */
  redo(tx: OverlayTransaction): boolean {
    if (this.vault.epoch !== tx.fromEpoch) return false;
    for (let i = 0; i < tx.patches.length; i++) {
      if (!this.vault.togglePatch(tx.patches[i])) {
        for (let j = i - 1; j >= 0; j--) this.vault.togglePatch(tx.patches[j]);
        return false;
      }
    }
    this.settle(tx, true);
    return true;
  }

  /**
   * Brings the slab to an overlay: the personal state and each record are written only where their text
   * differs from what the slab holds, and records the overlay no longer has are retired. Returns the
   * transactions made (none when the overlay is already what the slab holds).
   */
  applyOverlay(overlay: SovereignOverlay): OverlayTransaction[] {
    const made: OverlayTransaction[] = [];
    const wanted = new Set<string>();
    const note = (kind: SlabKind, id: string, text: string) => {
      wanted.add(keyOf(kind, id));
      const tx = this.put(kind, id, text);
      if (tx) made.push(tx);
    };
    note('personal', '', stableStringify(overlay.personal));
    for (const r of overlay.records) note(r.kind, r.id, stableStringify({ revises: r.revises, value: r.value }));
    for (const s of [...this.index.values()]) {
      if (wanted.has(keyOf(s.kind, s.id))) continue;
      const tx = this.remove(s.kind, s.id);
      if (tx) made.push(tx);
    }
    return made;
  }

  /** The overlay the slab holds: records grouped by kind, in the order they were written; null when empty. */
  readOverlay(): SovereignOverlay | null {
    const personalText = this.get('personal', '');
    if (personalText === null) return null;
    const records: OverlayRecord[] = [];
    const live = this.records();
    for (const kind of OVERLAY_RECORD_KINDS) {
      for (const r of live) {
        if (r.kind !== kind) continue;
        const env = JSON.parse(r.text) as { revises: string | null; value: unknown };
        records.push({ kind, id: r.id, revises: env.revises, value: env.value });
      }
    }
    const overlay = { schema: SOVEREIGN_OVERLAY_SCHEMA, personal: JSON.parse(personalText) as SovereignPersonalState, records } as SovereignOverlay;
    return isSovereignOverlay(overlay) ? overlay : null;
  }

  /**
   * A new vault that holds the live records only, with room for `needBytes` more (the capacity doubles
   * until it does). O(n): this is what a full slab costs, once.
   */
  compact(key: Uint8Array, needBytes = 0): SovereignOverlayVault {
    const live = this.records();
    const size = live.reduce((n, r) => n + encodeRecord(r.kind, r.id, r.text).length, OVERLAY_HEADER_BYTES);
    let capacity = this.plain.length;
    while (size + needBytes > capacity * 0.75) capacity *= 2;
    const plain = new Uint8Array(capacity);
    const slots: Slot[] = [];
    let at = OVERLAY_HEADER_BYTES;
    for (const r of live) {
      const rec = encodeRecord(r.kind, r.id, r.text);
      plain.set(rec, at);
      slots.push({ offset: at, length: rec.length, kind: r.kind, id: r.id, text: r.text });
      at += rec.length;
    }
    plain.set(headerBytes(at, live.length, live.length), 0);
    const vault = new SoftspaceSealVault(plain, OVERLAY_VAULT_DOMAIN, this.vault.epoch + 1, key);
    return new SovereignOverlayVault(vault, plain, slots, { used: at, live: live.length, total: live.length });
  }
}

function carriersOf(patches: readonly SealPatch[]): { touchedCarriers: number; carrierIndices: number[] } {
  const seen = new Set<number>();
  for (const p of patches) for (const e of p.entries) seen.add(e.index);
  const carrierIndices = [...seen].sort((a, b) => a - b);
  return { touchedCarriers: carrierIndices.length, carrierIndices };
}
