// sovereignVaultFile.ts — the sovereign overlay vault on disk, written in O(changed)
//
// One file holds the sealed image of the overlay slab (softspaceIncrementalSeal.ts):
//
//   0    'AQSV'   4  version   8  payload bytes   12  domain   16  epoch   20  carriers   24..63  zero
//   64   the four header carriers of the seal (16 words)
//   128  the carrier slab (16 bytes per carrier)
//
// A commit rewrites the carriers its patches touched, the header carriers and the epoch: a few
// positional writes whose size is the size of the change, whatever the size of the vault. Before the
// first of them, the after-image of everything they will write goes to a journal file under its own
// SHA-256, synced; after the last, the vault file is synced and the journal removed. A run that stops
// between the two leaves a journal whose replay is idempotent, so the vault on disk is always the
// image before a commit or the image after it, and the full audit of SoftspaceSealVault.restore says
// which (an image that is neither is refused). The key is sixteen random bytes in its own file, 0600.
//
// Node only (node:fs). The vault itself (sovereignOverlayVault.ts) has no I/O.

import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { SealedVaultImage } from './softspaceIncrementalSeal.js';
import { OVERLAY_DEFAULT_CAPACITY, SovereignOverlayVault, type OverlayTransaction } from './sovereignOverlayVault.js';

export const VAULT_FILE = 'overlay.aqsv';
export const VAULT_KEY_FILE = 'overlay.key';
export const VAULT_JOURNAL_FILE = 'overlay.journal';
const FILE_MAGIC = 0x56535141; // 'AQSV' little-endian
const FILE_VERSION = 1;
const FILE_HEADER_BYTES = 64;
const SEAL_HEADER_OFFSET = 64;
const CARRIERS_OFFSET = 128;

interface Journal {
  toEpoch: number;
  header: number[];
  carriers: [number, number, number, number, number][];
}

const wordsToBytes = (words: ArrayLike<number>): Uint8Array => {
  const out = new Uint8Array(words.length * 4);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < words.length; i++) dv.setUint32(4 * i, words[i] >>> 0, true);
  return out;
};

function encodeImage(image: SealedVaultImage): Uint8Array {
  const count = image.particles.length / 4;
  const out = new Uint8Array(CARRIERS_OFFSET + count * 16);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, FILE_MAGIC, true);
  dv.setUint32(4, FILE_VERSION, true);
  dv.setUint32(8, image.nbytes, true);
  dv.setUint32(12, image.domain, true);
  dv.setUint32(16, image.epoch, true);
  dv.setUint32(20, count, true);
  out.set(wordsToBytes(image.header), SEAL_HEADER_OFFSET);
  out.set(wordsToBytes(image.particles), CARRIERS_OFFSET);
  return out;
}

function decodeImage(bytes: Uint8Array): SealedVaultImage | null {
  if (bytes.length < CARRIERS_OFFSET + 16) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== FILE_MAGIC || dv.getUint32(4, true) !== FILE_VERSION) return null;
  const nbytes = dv.getUint32(8, true);
  const count = dv.getUint32(20, true);
  if (nbytes === 0 || count !== Math.ceil(nbytes / 7) || bytes.length !== CARRIERS_OFFSET + count * 16) return null;
  const header = new Uint32Array(16);
  for (let i = 0; i < 16; i++) header[i] = dv.getUint32(SEAL_HEADER_OFFSET + 4 * i, true);
  const particles = new Uint32Array(count * 4);
  for (let i = 0; i < count * 4; i++) particles[i] = dv.getUint32(CARRIERS_OFFSET + 4 * i, true);
  return { nbytes, domain: dv.getUint32(12, true), epoch: dv.getUint32(16, true), header, particles };
}

const journalDigest = (j: Journal): string => createHash('sha256').update(JSON.stringify([j.toEpoch, j.header, j.carriers])).digest('hex');

export interface VaultFileOpen {
  vault: SovereignOverlayVault;
  store: SovereignVaultFile;
  /** True when no vault file existed and an empty one was made. */
  fresh: boolean;
  /** True when a journal of an interrupted commit was replayed. */
  recovered: boolean;
}

export class SovereignVaultFile {
  /** Bytes written to the vault file by sync() since it was opened (the journal is not counted). */
  bytesWritten = 0;
  /** Positional writes made by sync() since it was opened. */
  writes = 0;

  private constructor(readonly dir: string, readonly key: Uint8Array) {}

  private get path(): string {
    return join(this.dir, VAULT_FILE);
  }
  private get journalPath(): string {
    return join(this.dir, VAULT_JOURNAL_FILE);
  }

  /**
   * Opens the overlay vault of a directory, making the directory, the key and an empty vault when they
   * are not there. A journal left by an interrupted commit is replayed first. Throws when a vault file
   * exists and does not pass its audit under the key: an altered vault is never replaced by an empty one.
   */
  static open(dir: string, opts: { capacity?: number } = {}): VaultFileOpen {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const keyPath = join(dir, VAULT_KEY_FILE);
    const path = join(dir, VAULT_FILE);
    if (!existsSync(keyPath)) {
      if (existsSync(path)) throw new Error('the overlay vault has no key file: it cannot be opened');
      writeFileSync(keyPath, randomBytes(16), { mode: 0o600 });
    }
    const key = new Uint8Array(readFileSync(keyPath));
    if (key.length !== 16) throw new Error('the overlay vault key is not 16 bytes');
    const store = new SovereignVaultFile(dir, key);
    if (!existsSync(path)) {
      rmSync(store.journalPath, { force: true });
      const vault = SovereignOverlayVault.create(key, opts.capacity ?? OVERLAY_DEFAULT_CAPACITY);
      store.rewrite(vault);
      return { vault, store, fresh: true, recovered: false };
    }
    const recovered = store.replayJournal();
    const image = decodeImage(new Uint8Array(readFileSync(path)));
    const vault = image ? SovereignOverlayVault.restore(image, key) : null;
    if (!vault) throw new Error('the overlay vault did not pass its audit: state_mismatch (the file is kept as it is)');
    return { vault, store, fresh: false, recovered };
  }

  /** Writes the whole sealed image (a new vault, or a vault after compaction): temp file, sync, rename. */
  rewrite(vault: SovereignOverlayVault): void {
    const tmp = `${this.path}.${process.pid}.tmp`;
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeSync(fd, encodeImage(vault.vault.sealedImage()));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.path);
    rmSync(this.journalPath, { force: true });
  }

  private writeImage(j: Journal): void {
    const fd = openSync(this.path, 'r+');
    try {
      for (const [index, a, b, c, d] of j.carriers) {
        writeSync(fd, wordsToBytes([a, b, c, d]), 0, 16, CARRIERS_OFFSET + 16 * index);
        this.bytesWritten += 16;
        this.writes++;
      }
      writeSync(fd, wordsToBytes(j.header), 0, 64, SEAL_HEADER_OFFSET);
      const epoch = new Uint8Array(4);
      new DataView(epoch.buffer).setUint32(0, j.toEpoch >>> 0, true);
      writeSync(fd, epoch, 0, 4, 16);
      this.bytesWritten += 68;
      this.writes += 2;
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  private replayJournal(): boolean {
    if (!existsSync(this.journalPath)) return false;
    let j: (Journal & { sha256?: string }) | null = null;
    try {
      j = JSON.parse(readFileSync(this.journalPath, 'utf8')) as Journal & { sha256?: string };
    } catch {
      j = null;
    }
    // A journal that is not whole was never followed by a write to the vault file: it is dropped
    const whole = j !== null && Array.isArray(j.header) && j.header.length === 16 && Array.isArray(j.carriers) && j.sha256 === journalDigest(j);
    if (whole && j) this.writeImage(j);
    rmSync(this.journalPath, { force: true });
    return whole;
  }

  /**
   * Brings the vault file to the vault's present state for the carriers the given transactions touched
   * (after a commit, an undo or a redo). O(changed): 16 bytes per touched carrier plus 68.
   * `interruptAfterJournal` is a test seam: the journal is written and the vault file is left as it was.
   */
  sync(vault: SovereignOverlayVault, transactions: readonly OverlayTransaction[], interruptAfterJournal = false): void {
    const indices = new Set<number>();
    for (const tx of transactions) for (const i of tx.carrierIndices) indices.add(i);
    const journal: Journal = {
      toEpoch: vault.vault.epoch,
      header: Array.from(vault.vault.header),
      carriers: [...indices].sort((a, b) => a - b).map((i) => [i, ...vault.vault.carrierWords(i)] as [number, number, number, number, number]),
    };
    const tmp = `${this.journalPath}.${process.pid}.tmp`;
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeSync(fd, JSON.stringify({ ...journal, sha256: journalDigest(journal) }));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.journalPath);
    if (interruptAfterJournal) return;
    this.writeImage(journal);
    rmSync(this.journalPath, { force: true });
  }
}
