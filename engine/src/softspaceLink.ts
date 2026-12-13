// Authored by: @greebledmind
/**
 * The native softspace linker: RV32 objects linked inside Pass-H vaults.
 *
 * Built from the native primitives of src/softspaceUniversal.ts, which it uses unchanged:
 * - each input section is sealed in a `SoftspacePassHVault` (domain 'SECT');
 * - placing lays the section bytes out into one image vault (domain 'LIMG') at epoch 0, every
 *   relocated field still blank; the layout and the relocation records are kept in a vault too
 *   (domain 'LREL');
 * - the link is one involutory N2 patch on the image vault, epoch 0 → 1. Toggling it links;
 *   toggling it again unlinks, back to the epoch-0 vault exactly. src/rv32Link.ts is the
 *   relocation core that says what the linked bytes are;
 * - the patch is checked in the carriers' own terms: a carrier's three coordinate words depend
 *   only on its payload (the epoch rekeys only the MAC word), so the patch's delta must be zero
 *   in words 0–2 of every carrier that no relocated field covers, and every relocated field
 *   must be blank at epoch 0;
 * - the link is tried in an N5 branch whose root word is the image's identity (its seal tag):
 *   the candidate is formed, evaluated, and either committed (the root then reads the linked
 *   image's tag) or closed with the root unchanged (an undefined symbol, a failed check);
 * - loading reads the linked vault out through the boundary ring (`observeBoundaryRing`), and only
 *   when the image's seal tag is the identity the N5 root committed;
 * - linking is interior (a patch, kept both ways); `finalize` is the boundary: a vault commit
 *   that keeps no way back, labelled 'discard-labeled' in the ledger;
 * - what runs where: the relocation arithmetic is ordinary host code on plain bytes
 *   (src/rv32Link.ts); the vaults carry the state, the seal, the patch, the checks and the
 *   identity. The primitives store, seal and speculate; they do not compute;
 * - on disk, objects, images and patches are AQSS containers (the C substrate's
 *   ss_ir_pack/ss_ir_unpack form: 'AQSS', length, domain, epoch, key, three header carriers,
 *   the payload carriers; little-endian).
 */
import {
  SoftspacePassHVault,
  extractParticle56,
  n5Close,
  n5Commit,
  n5Open,
  n5RootInit,
  n5RootRead,
  n5Value,
  observeBoundaryRing,
  type N5Root,
  type Particle16Words,
  type PassHN2Patch,
} from './softspaceUniversal.ts';
import { LinkError, linkRv32, type LinkedImage, type LinkObject, type RelocatedField } from './rv32Link.ts';

/** Vault domains, four-character codes in the substrate's style ('SOFT', 'RING', 'SSIR', …). */
export const LINK_DOMAIN = {
  OBJECT: 0x524f424a, // 'ROBJ': an RV32 ELF object on disk
  SECTION: 0x53454354, // 'SECT': one input section
  IMAGE: 0x4c494d47, // 'LIMG': the placed and linked image
  RECORDS: 0x4c52454c, // 'LREL': layout and relocation records
  PATCH: 0x4c504154, // 'LPAT': a link patch on disk
} as const;

export const DEFAULT_LINK_KEY = 0x4c4e4b30; // 'LNK0'

// ── AQSS containers ────────────────────────────────────────────────────────

const AQSS_PREAMBLE = 20;
const putU32 = (b: Uint8Array, at: number, v: number) => {
  b[at] = v & 0xff;
  b[at + 1] = (v >>> 8) & 0xff;
  b[at + 2] = (v >>> 16) & 0xff;
  b[at + 3] = (v >>> 24) & 0xff;
};
const getU32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

/** A vault as an AQSS container: 20-byte preamble, 48-byte sealed header, 16 bytes per carrier. */
export function aqssPack(v: SoftspacePassHVault): Uint8Array {
  const out = new Uint8Array(AQSS_PREAMBLE + 48 + v.count * 16);
  out.set([0x41, 0x51, 0x53, 0x53]); // 'AQSS'
  putU32(out, 4, v.nbytes);
  putU32(out, 8, v.domain);
  putU32(out, 12, v.epoch);
  putU32(out, 16, v.key);
  let pos = AQSS_PREAMBLE;
  for (const p of [...v.header, ...v.particles]) for (let j = 0; j < 4; j++, pos += 4) putU32(out, pos, p[j]);
  return out;
}

/** An AQSS container back to its vault; null if it is malformed or does not authenticate. */
export function aqssUnpack(bytes: Uint8Array): SoftspacePassHVault | null {
  if (bytes.length < AQSS_PREAMBLE + 48 || bytes[0] !== 0x41 || bytes[1] !== 0x51 || bytes[2] !== 0x53 || bytes[3] !== 0x53) return null;
  const nbytes = getU32(bytes, 4);
  const domain = getU32(bytes, 8);
  const epoch = getU32(bytes, 12);
  const key = getU32(bytes, 16);
  if (nbytes < 1) return null;
  const count = Math.ceil(nbytes / 7);
  if (bytes.length !== AQSS_PREAMBLE + 48 + count * 16) return null;
  const v = new SoftspacePassHVault(new Uint8Array(nbytes), domain, epoch, key);
  const carrier = (k: number): Particle16Words => {
    const at = AQSS_PREAMBLE + 16 * k;
    return [getU32(bytes, at), getU32(bytes, at + 4), getU32(bytes, at + 8), getU32(bytes, at + 12)];
  };
  v.header = [carrier(0), carrier(1), carrier(2)];
  v.particles = Array.from({ length: count }, (_, i) => carrier(3 + i));
  v.traffic = { logicalRead: 0, logicalWritten: 0, carrierRead: 0, carrierWritten: 0 };
  return v.read(epoch) === null ? null : v;
}

/** A patch as bytes (headers, delta), sealed in a 'LPAT' vault and packed as AQSS. */
export function packPatch(patch: PassHN2Patch, key = DEFAULT_LINK_KEY): Uint8Array {
  const n = patch.delta.length;
  const body = new Uint8Array(16 + 16 * (6 + n));
  putU32(body, 0, patch.nbytes);
  putU32(body, 4, patch.domain);
  putU32(body, 8, patch.from);
  putU32(body, 12, patch.to);
  let pos = 16;
  for (const p of [...patch.before, ...patch.after, ...patch.delta]) for (let j = 0; j < 4; j++, pos += 4) putU32(body, pos, p[j]);
  return aqssPack(new SoftspacePassHVault(body, LINK_DOMAIN.PATCH, 0, key));
}

export function unpackPatch(bytes: Uint8Array): PassHN2Patch | null {
  const v = aqssUnpack(bytes);
  if (!v || v.domain !== LINK_DOMAIN.PATCH) return null;
  const body = v.read(v.epoch)!;
  if (body.length < 16 + 16 * 6 || (body.length - 16) % 16) return null;
  const words = (k: number): Particle16Words => {
    const at = 16 + 16 * k;
    return [getU32(body, at), getU32(body, at + 4), getU32(body, at + 8), getU32(body, at + 12)];
  };
  const n = (body.length - 16) / 16 - 6;
  return {
    nbytes: getU32(body, 0), domain: getU32(body, 4), from: getU32(body, 8), to: getU32(body, 12),
    before: [words(0), words(1), words(2)], after: [words(3), words(4), words(5)],
    delta: Array.from({ length: n }, (_, i) => words(6 + i)),
  };
}

/** The 64-bit seal tag a vault header carries (header carrier 1 holds its low 16 bits, carrier 2 the rest). */
export function headerTag(header: readonly Particle16Words[]): bigint {
  const lo = (extractParticle56(header[1], 1) >> 40n) & 0xffffn;
  const hi = extractParticle56(header[2], 2) & ((1n << 48n) - 1n);
  return (hi << 16n) | lo;
}

// ── the link ───────────────────────────────────────────────────────────────

export interface VaultLinkLedger {
  /** Bytes of payload read and written, summed over every vault the link used. */
  readonly logicalBytes: { readonly read: number; readonly written: number };
  /** Carrier bytes (16 per 7 payload bytes, plus headers) read and written. */
  readonly carrierBytes: { readonly read: number; readonly written: number };
  readonly sections: number;
  readonly imageBytes: number;
  readonly imageCarriers: number;
  readonly relocatedFields: number;
  /** Carriers whose coordinate words the patch changes (all others: zero delta in words 0–2). */
  readonly patchedCarriers: number;
  readonly patchCarrierBytes: number;
  readonly n5: { readonly opened: number; readonly committed: number; readonly closed: number };
  readonly ms: { readonly seal: number; readonly place: number; readonly patch: number; readonly toggle: number };
  /** Steps that drop information: none inside a link; a finalize or a ring readout is labelled here. */
  readonly boundary: { readonly step: string; readonly erasureMode: 'reversible-log' | 'discard-labeled'; readonly bytes: number }[];
}

export interface VaultLink {
  readonly base: number;
  readonly symbols: ReadonlyMap<string, number>;
  readonly sections: LinkedImage['sections'];
  readonly fields: readonly RelocatedField[];
  readonly sectionVaults: readonly SoftspacePassHVault[];
  readonly image: SoftspacePassHVault;
  readonly records: SoftspacePassHVault;
  readonly patch: PassHN2Patch;
  readonly root: N5Root;
  readonly ledger: VaultLinkLedger;
  /** Toggle the link patch: linked ↔ placed. */
  toggle(): boolean;
  readonly linked: boolean;
  /** The linked image read out through the boundary ring, ready to write into memory. */
  load(): { bytes: Uint8Array; logicalBytes: number; carrierBytes: number };
  /** Boundary: commit the linked image to epoch 2, keeping no way back (the patch no longer applies). */
  finalize(): boolean;
}

export interface VaultLinkOptions {
  readonly base?: number;
  readonly key?: number;
  /** Global names whose sections are kept even when the program does not reach them. */
  readonly roots?: readonly string[];
  /** Filled as the link runs: the N5 root, the placed image's identity and the branch counts, also when the link is refused. */
  readonly trace?: { root?: N5Root; identity?: bigint; candidate?: bigint; n5?: { opened: number; committed: number; closed: number } };
}

/** Link RV32 objects in vaults. Throws LinkError (with the N5 branch closed and the root unchanged) when the link is refused. */
export function linkInVaults(objects: readonly LinkObject[], opts: VaultLinkOptions = {}): VaultLink {
  const base = (opts.base ?? 0x80000000) >>> 0;
  const key = (opts.key ?? DEFAULT_LINK_KEY) >>> 0;
  const t0 = performance.now();
  // the relocation core: layout, symbols, the placed bytes and the fields (blank-field rule enforced)
  const plan = linkRv32(objects, base, { undefinedSymbols: 'collect', roots: opts.roots });

  // 1. each input section in its own vault
  const sectionVaults = plan.sections.filter((s) => s.bytes.length > 0).map((s) => ({ s, v: new SoftspacePassHVault(s.bytes, LINK_DOMAIN.SECTION, 0, key) }));
  const t1 = performance.now();

  // 2. place: the image is built from what the section vaults read out
  const placed = new Uint8Array(plan.placed.length);
  for (const { s, v } of sectionVaults) {
    const b = v.read(0);
    if (!b) throw new LinkError(`section ${s.object}:${s.name} did not authenticate`);
    placed.set(b, s.addr - base);
  }
  for (let i = 0; i < placed.length; i++) if (placed[i] !== plan.placed[i]) throw new LinkError(`placement differs from the relocation core at image offset ${i}`);
  if (placed.length < 1) throw new LinkError('the objects hold no bytes to link');
  const image = new SoftspacePassHVault(placed, LINK_DOMAIN.IMAGE, 0, key);
  const records = new SoftspacePassHVault(
    new TextEncoder().encode(JSON.stringify({
      base,
      sections: plan.sections.map((s) => ({ object: s.object, name: s.name, addr: s.addr, size: s.size })),
      fields: plan.fields,
      symbols: [...plan.symbols].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    })),
    LINK_DOMAIN.RECORDS, 0, key,
  );
  const t2 = performance.now();

  // 3. the candidate: one N2 patch, epoch 0 → 1, and the N5 branch that tries it
  const tag0 = headerTag(image.header);
  const root = n5RootInit(tag0, (key ^ LINK_DOMAIN.IMAGE) >>> 0);
  const patch = image.makeN2Patch(0, 1, plan.image);
  if (!patch) throw new LinkError('the placed image vault did not authenticate');
  const candidate = headerTag(patch.after);
  const branch = n5Open(root, tag0 ^ candidate, 1);
  if (!branch) throw new LinkError('the N5 root did not authenticate');
  const n5 = { opened: 1, committed: 0, closed: 0 };
  if (opts.trace) Object.assign(opts.trace, { root, identity: tag0, candidate, n5 });
  const refuse = (why: string): never => {
    if (!n5Close(root, branch)) throw new Error('N5 rollback failed');
    n5.closed++;
    throw new LinkError(why);
  };
  const t3 = performance.now();

  // 4. evaluate the candidate
  if (plan.undefinedSymbols.length) {
    const u = plan.undefinedSymbols[0];
    refuse(`undefined symbol ${u.symbol}, wanted by ${u.object} (${u.where})${plan.undefinedSymbols.length > 1 ? ` and ${plan.undefinedSymbols.length - 1} more` : ''}`);
  }
  const covered = new Set<number>();
  for (const f of plan.fields) {
    const w = (placed[f.offset] | (placed[f.offset + 1] << 8) | (placed[f.offset + 2] << 16) | (placed[f.offset + 3] << 24)) >>> 0;
    if (w & f.mask) refuse(`relocated field at image offset ${f.offset} is not blank at epoch 0`);
    for (let b = f.offset; b < f.offset + 4; b++) covered.add(Math.floor(b / 7));
  }
  let patchedCarriers = 0;
  for (let i = 0; i < patch.delta.length; i++) {
    const d = patch.delta[i];
    const moved = (d[0] | d[1] | d[2]) !== 0;
    if (moved) patchedCarriers++;
    if (moved && !covered.has(i)) refuse(`the patch changes carrier ${i}, which no relocated field covers`);
  }
  if (!image.togglePatch(patch)) refuse('the patch did not apply (the image or the patch did not authenticate)');
  if (n5Value(root, branch) !== candidate || !n5Commit(root, branch) || n5RootRead(root) !== candidate) {
    throw new Error('N5 commit did not read back the linked image identity');
  }
  n5.committed++;
  const t4 = performance.now();

  const boundary: { step: string; erasureMode: 'reversible-log' | 'discard-labeled'; bytes: number }[] = [];
  const vaults = () => [...sectionVaults.map((x) => x.v), image, records];
  const ledger = (): VaultLinkLedger => {
    const sum = (k: keyof SoftspacePassHVault['traffic']) => vaults().reduce((a, v) => a + v.traffic[k], 0);
    return {
      logicalBytes: { read: sum('logicalRead') + ring.logical, written: sum('logicalWritten') },
      carrierBytes: { read: sum('carrierRead') + ring.carrier, written: sum('carrierWritten') },
      sections: sectionVaults.length, imageBytes: image.nbytes, imageCarriers: image.count,
      relocatedFields: plan.fields.length, patchedCarriers, patchCarrierBytes: (patch.delta.length + 6) * 16,
      n5: { ...n5 },
      ms: { seal: t1 - t0, place: t2 - t1, patch: t3 - t2, toggle: t4 - t3 },
      boundary: [...boundary],
    };
  };
  const ring = { logical: 0, carrier: 0 };
  let finalized = false;
  return {
    base, symbols: plan.symbols, sections: plan.sections, fields: plan.fields,
    sectionVaults: sectionVaults.map((x) => x.v), image, records, patch, root,
    get ledger() {
      return ledger();
    },
    get linked() {
      return image.epoch === patch.to || finalized;
    },
    toggle: () => !finalized && image.togglePatch(patch),
    load() {
      const bytes = image.read(image.epoch);
      if (!bytes || image.epoch === patch.from) throw new LinkError('the image vault is not linked, or did not authenticate');
      if (n5RootRead(root) !== headerTag(image.header)) throw new LinkError('the image is not the one the N5 root committed');
      const r = observeBoundaryRing(bytes, image.epoch, key);
      if (!r.ok) throw new LinkError('the boundary ring refused the image');
      ring.logical += r.logicalBytes;
      ring.carrier += r.carrierBytes;
      return { bytes, logicalBytes: r.logicalBytes, carrierBytes: r.carrierBytes };
    },
    finalize() {
      if (finalized || image.epoch !== patch.to) return false;
      const bytes = image.read(patch.to);
      if (!bytes || !image.commit(patch.to, patch.to + 1, bytes)) return false;
      // the root follows the image to its new identity, by a second branch and commit
      const now = n5RootRead(root);
      const next = headerTag(image.header);
      const b2 = now === null ? null : n5Open(root, now ^ next, 2);
      if (!b2 || n5Value(root, b2) !== next || !n5Commit(root, b2) || n5RootRead(root) !== next) throw new Error('N5 commit of the finalized identity failed');
      n5.opened++;
      n5.committed++;
      finalized = true;
      boundary.push({ step: 'finalize: image committed to a new epoch; the link patch no longer applies', erasureMode: 'discard-labeled', bytes: (patch.delta.length + 6) * 16 });
      return true;
    },
  };
}

/** A link's symbols as offsets from its base (the shape of the fixture .json files). */
export function symbolOffsets(link: VaultLink): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of [...link.symbols].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (!k.startsWith('.')) out[k] = v - link.base;
  return out;
}
