// Authored by: @greebledmind
/**
 * Stage-0 loader: links RV32 ELF relocatable objects (from clang) into one memory image
 * for computer's RV32 platform. It replaces the llvm-objcopy and Python call patching the
 * fixture build used, and it is the host-side start of softspace's own linker (the C
 * linker that runs under the law will be checked against it).
 *
 * The softspace rule it follows: a relocation XORs address bits into a field that must be
 * blank; a field that is not blank is an error, so linking is a bijection on the fields it
 * touches. The layout is deterministic: allocated sections in object order, code first.
 *
 * Supported: R_RISCV_32, BRANCH, JAL, CALL, CALL_PLT, PCREL_HI20, PCREL_LO12_I/S, HI20,
 * LO12_I/S (RELAX is ignored: link with -mno-relax). Not supported: relaxation, compressed
 * code, archives, thread-local storage, dynamic linking, common symbols.
 */

export class LinkError extends Error {}

interface Section {
  readonly obj: number;
  readonly index: number;
  readonly name: string;
  readonly type: number;
  readonly flags: number;
  readonly offset: number;
  readonly size: number;
  readonly link: number;
  readonly info: number;
  readonly align: number;
  addr: number;
}

interface Sym {
  readonly name: string;
  readonly value: number;
  readonly shndx: number;
  readonly bind: number;
  readonly type: number;
}

interface ObjFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly sections: Section[];
  readonly syms: Sym[];
}

/** One relocated field: the image bytes [offset, offset + 4) under `mask`, blank before the link. */
export interface RelocatedField {
  readonly offset: number;
  readonly mask: number;
  readonly what: string;
}

export interface LinkedImage {
  readonly base: number;
  readonly image: Uint8Array;
  /** The image as placed: section bytes at their addresses, every relocated field still blank. */
  readonly placed: Uint8Array;
  /** Every field the link filled, in the order it was filled. */
  readonly fields: readonly RelocatedField[];
  /** With undefinedSymbols: 'collect', the symbols no object defines (resolved as 0); otherwise empty. */
  readonly undefinedSymbols: readonly { readonly symbol: string; readonly object: string; readonly where: string }[];
  /** Global and local function/object symbols → address (globals win on name clashes). */
  readonly symbols: ReadonlyMap<string, number>;
  readonly sections: readonly {
    readonly object: string;
    readonly name: string;
    readonly addr: number;
    readonly size: number;
    /** An executable section. */
    readonly code: boolean;
    /** The section's bytes in its object (empty for .bss and other NOBITS sections). */
    readonly bytes: Uint8Array;
  }[];
  readonly relocations: number;
}

const SHT_PROGBITS = 1;
const SHT_SYMTAB = 2;
const SHT_RELA = 4;
const SHT_NOBITS = 8;
const SHF_ALLOC = 2;
const SHF_EXEC = 4;
const SHN_UNDEF = 0;
const SHN_ABS = 0xfff1;
const SHN_COMMON = 0xfff2;

const R = {
  R32: 1, BRANCH: 16, JAL: 17, CALL: 18, CALL_PLT: 19, PCREL_HI20: 23, PCREL_LO12_I: 24, PCREL_LO12_S: 25,
  HI20: 26, LO12_I: 27, LO12_S: 28, ALIGN: 43, RELAX: 51,
} as const;

const cstr = (b: Uint8Array, at: number) => {
  let e = at;
  while (b[e]) e++;
  return new TextDecoder().decode(b.subarray(at, e));
};

function parseObject(name: string, bytes: Uint8Array, obj: number): ObjFile {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0, false) !== 0x7f454c46) throw new LinkError(`${name}: not an ELF file`);
  if (bytes[4] !== 1 || bytes[5] !== 1) throw new LinkError(`${name}: not 32-bit little-endian ELF`);
  if (v.getUint16(16, true) !== 1) throw new LinkError(`${name}: not a relocatable object`);
  if (v.getUint16(18, true) !== 243) throw new LinkError(`${name}: not RISC-V`);
  const shoff = v.getUint32(32, true);
  const shentsize = v.getUint16(46, true);
  const shnum = v.getUint16(48, true);
  const shstrndx = v.getUint16(50, true);
  const raw = Array.from({ length: shnum }, (_, i) => {
    const o = shoff + i * shentsize;
    return {
      nameOff: v.getUint32(o, true), type: v.getUint32(o + 4, true), flags: v.getUint32(o + 8, true), offset: v.getUint32(o + 16, true),
      size: v.getUint32(o + 20, true), link: v.getUint32(o + 24, true), info: v.getUint32(o + 28, true), align: v.getUint32(o + 32, true),
    };
  });
  const shstr = raw[shstrndx].offset;
  const sections: Section[] = raw.map((s, i) => ({ obj, index: i, name: cstr(bytes, shstr + s.nameOff), type: s.type, flags: s.flags, offset: s.offset, size: s.size, link: s.link, info: s.info, align: Math.max(1, s.align), addr: -1 }));
  const symtab = sections.find((s) => s.type === SHT_SYMTAB);
  const syms: Sym[] = [];
  if (symtab) {
    const strOff = sections[symtab.link].offset;
    for (let o = symtab.offset; o < symtab.offset + symtab.size; o += 16) {
      const info = bytes[o + 12];
      syms.push({ name: cstr(bytes, strOff + v.getUint32(o, true)), value: v.getUint32(o + 4, true), shndx: v.getUint16(o + 14, true), bind: info >> 4, type: info & 15 });
    }
  }
  return { name, bytes, view: v, sections, syms };
}

export interface LinkOptions {
  /** 'error' (default) throws on a symbol no object defines; 'collect' resolves it as 0 and lists it. */
  readonly undefinedSymbols?: 'error' | 'collect';
  /** Global names whose sections are kept even when the program does not reach them (as `ld -u`). */
  readonly roots?: readonly string[];
}

/** An object to link. A `library` object gives only the sections the rest of the program reaches. */
export interface LinkObject {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly library?: boolean;
}

/**
 * The sections of library objects that the program reaches: start from every section of the
 * objects that are not library objects and follow relocations, as a linker does with an
 * archive. A library compiled with -ffunction-sections -fdata-sections then gives only the
 * functions and data the program uses.
 */
function reachedSections(objects: readonly LinkObject[], objs: readonly ObjFile[], allocated: (s: Section) => boolean, roots: readonly string[] = []): Set<Section> {
  const definedIn = (o: ObjFile, s: Sym) => (s.shndx !== SHN_UNDEF && s.shndx !== SHN_ABS && s.shndx !== SHN_COMMON && s.shndx < o.sections.length ? o.sections[s.shndx] : undefined);
  // global names resolve as the linker resolves them below: a global definition over a weak one, else the first
  const defs = new Map<string, { sec: Section; weak: boolean }>();
  for (const o of objs)
    for (const s of o.syms) {
      const sec = definedIn(o, s);
      if (!sec || !s.name || (s.bind !== 1 && s.bind !== 2)) continue;
      const prev = defs.get(s.name);
      if (!prev || (prev.weak && s.bind === 1)) defs.set(s.name, { sec, weak: s.bind === 2 });
    }
  const live = new Set<Section>();
  const queue: Section[] = [];
  const reach = (sec: Section | undefined) => {
    if (sec && allocated(sec) && !live.has(sec)) { live.add(sec); queue.push(sec); }
  };
  objs.forEach((o, i) => { if (!objects[i].library) o.sections.forEach(reach); });
  for (const name of roots) reach(defs.get(name)?.sec);
  while (queue.length) {
    const sec = queue.pop()!;
    const o = objs[sec.obj];
    for (const rs of o.sections) {
      if (rs.type !== SHT_RELA || rs.info !== sec.index) continue;
      for (let k = rs.offset; k < rs.offset + rs.size; k += 12) {
        const s = o.syms[o.view.getUint32(k + 4, true) >>> 8];
        if (!s) continue;
        reach(s.bind === 0 ? definedIn(o, s) : defs.get(s.name)?.sec);
      }
    }
  }
  return live;
}

/** Link `objects` (name, bytes, library?) at `base`. */
export function linkRv32(objects: readonly LinkObject[], base = 0x80000000, opts: LinkOptions = {}): LinkedImage {
  const objs = objects.map((o, i) => parseObject(o.name, o.bytes, i));
  // layout: code, then everything else that is allocated, each in object order
  const allocated = (s: Section) => (s.flags & SHF_ALLOC) !== 0 && (s.type === SHT_PROGBITS || s.type === SHT_NOBITS) && s.size > 0;
  const live = objects.some((o) => o.library) ? reachedSections(objects, objs, allocated, opts.roots) : undefined;
  const alloc = (s: Section) => allocated(s) && (!live || !objects[s.obj].library || live.has(s));
  const order = [
    ...objs.flatMap((o) => o.sections.filter((s) => alloc(s) && s.flags & SHF_EXEC)),
    ...objs.flatMap((o) => o.sections.filter((s) => alloc(s) && !(s.flags & SHF_EXEC) && s.type === SHT_PROGBITS)),
    ...objs.flatMap((o) => o.sections.filter((s) => alloc(s) && s.type === SHT_NOBITS)),
  ];
  let at = base;
  for (const s of order) {
    at = Math.ceil(at / s.align) * s.align;
    s.addr = at;
    at += s.size;
  }
  const image = new Uint8Array(at - base);
  for (const s of order) if (s.type === SHT_PROGBITS) image.set(objs[s.obj].bytes.subarray(s.offset, s.offset + s.size), s.addr - base);
  const placed = image.slice();
  const fields: RelocatedField[] = [];
  const undefinedSymbols: { symbol: string; object: string; where: string }[] = [];

  // symbols
  const globals = new Map<string, { addr: number; obj: string; weak: boolean }>();
  const symbols = new Map<string, number>();
  const symAddr = (o: ObjFile, s: Sym): number | undefined => {
    if (s.shndx === SHN_ABS) return s.value;
    if (s.shndx === SHN_COMMON) throw new LinkError(`${o.name}: common symbol ${s.name} (compile with -fno-common)`);
    if (s.shndx === SHN_UNDEF || s.shndx >= o.sections.length) return undefined;
    const sec = o.sections[s.shndx];
    return sec.addr < 0 ? undefined : (sec.addr + s.value) >>> 0;
  };
  for (const o of objs)
    for (const s of o.syms) {
      const a = symAddr(o, s);
      if (a === undefined || !s.name || s.type === 3 /* section */ || s.type === 4 /* file */) continue;
      if (s.name.startsWith('$')) continue; // RISC-V mapping symbols ($x code, $d data)
      if (s.bind === 1 || s.bind === 2) {
        // a global definition wins over a weak one; two globals clash; the first weak one stands
        const prev = globals.get(s.name);
        if (prev && !prev.weak && s.bind === 1) throw new LinkError(`symbol ${s.name} is defined in ${prev.obj} and in ${o.name}`);
        if (prev && (s.bind === 2 || !prev.weak)) continue;
        globals.set(s.name, { addr: a, obj: o.name, weak: s.bind === 2 });
        symbols.set(s.name, a);
      } else if (!symbols.has(s.name)) symbols.set(s.name, a);
    }

  // relocations
  let count = 0;
  const word = (addr: number) => {
    const i = addr - base;
    return (image[i] | (image[i + 1] << 8) | (image[i + 2] << 16) | (image[i + 3] << 24)) >>> 0;
  };
  for (const o of objs) {
    const hi20 = new Map<number, number>(); // auipc address → its pc-relative value
    const relas = o.sections.filter((s) => s.type === SHT_RELA && o.sections[s.info]?.addr >= 0);
    const resolve = (symIdx: number, where: string): number => {
      const s = o.syms[symIdx];
      const local = symAddr(o, s);
      if (local !== undefined) return local;
      const g = globals.get(s.name);
      if (!g) {
        if (opts.undefinedSymbols === 'collect') {
          undefinedSymbols.push({ symbol: s.name, object: o.name, where });
          return 0;
        }
        throw new LinkError(`undefined symbol ${s.name}, wanted by ${o.name} (${where})`);
      }
      return g.addr;
    };
    // PCREL_LO12 refers to its PCREL_HI20 partner, so do the HI20s first
    const all = relas.flatMap((rs) => {
      const target = o.sections[rs.info];
      const out: { P: number; type: number; sym: number; A: number; sec: string }[] = [];
      for (let k = rs.offset; k < rs.offset + rs.size; k += 12) {
        const info = o.view.getUint32(k + 4, true);
        out.push({ P: target.addr + o.view.getUint32(k, true), type: info & 0xff, sym: info >>> 8, A: o.view.getInt32(k + 8, true), sec: target.name });
      }
      return out;
    });
    const xorField = (P: number, fieldMask: number, bits: number, what: string) => {
      const w = word(P);
      if (w & fieldMask) throw new LinkError(`${o.name}: ${what} field at 0x${P.toString(16)} is not blank (0x${w.toString(16).padStart(8, '0')})`);
      const n = (w ^ (bits & fieldMask)) >>> 0;
      const i = P - base;
      image[i] = n & 0xff;
      image[i + 1] = (n >>> 8) & 0xff;
      image[i + 2] = (n >>> 16) & 0xff;
      image[i + 3] = n >>> 24;
      fields.push({ offset: i, mask: fieldMask >>> 0, what });
      count++;
    };
    const U = (v: number) => ((v + 0x800) >>> 12) << 12;
    const I = (v: number) => (v & 0xfff) << 20;
    const S = (v: number) => (((v >> 5) & 0x7f) << 25) | ((v & 0x1f) << 7);
    const B = (v: number) => (((v >> 12) & 1) << 31) | (((v >> 5) & 0x3f) << 25) | (((v >> 1) & 0xf) << 8) | (((v >> 11) & 1) << 7);
    const J = (v: number) => (((v >> 20) & 1) << 31) | (((v >> 1) & 0x3ff) << 21) | (((v >> 11) & 1) << 20) | (((v >> 12) & 0xff) << 12);
    const sorted = [...all.filter((r) => r.type === R.PCREL_HI20), ...all.filter((r) => r.type !== R.PCREL_HI20)];
    for (const r of sorted) {
      const where = `${r.sec}+0x${(r.P).toString(16)}`;
      switch (r.type) {
        case R.RELAX:
          continue;
        case R.R32: {
          const v = (resolve(r.sym, where) + r.A) >>> 0;
          xorField(r.P, 0xffffffff, v, 'R_RISCV_32');
          break;
        }
        case R.BRANCH:
          xorField(r.P, 0xfe000f80, B(resolve(r.sym, where) + r.A - r.P), 'branch');
          break;
        case R.JAL:
          xorField(r.P, 0xfffff000, J(resolve(r.sym, where) + r.A - r.P), 'jal');
          break;
        case R.CALL: case R.CALL_PLT: {
          const d = resolve(r.sym, where) + r.A - r.P;
          xorField(r.P, 0xfffff000, U(d), 'call auipc');
          xorField(r.P + 4, 0xfff00000, I(d - U(d)), 'call jalr');
          break;
        }
        case R.PCREL_HI20: {
          const d = resolve(r.sym, where) + r.A - r.P;
          hi20.set(r.P, d);
          xorField(r.P, 0xfffff000, U(d), 'pcrel_hi20');
          break;
        }
        case R.PCREL_LO12_I: case R.PCREL_LO12_S: {
          const auipc = resolve(r.sym, where);
          const d = hi20.get(auipc);
          if (d === undefined) throw new LinkError(`${o.name}: PCREL_LO12 at ${where} has no PCREL_HI20 partner`);
          const lo = d - U(d);
          if (r.type === R.PCREL_LO12_I) xorField(r.P, 0xfff00000, I(lo), 'pcrel_lo12_i');
          else xorField(r.P, 0xfe000f80, S(lo), 'pcrel_lo12_s');
          break;
        }
        case R.HI20:
          xorField(r.P, 0xfffff000, U(resolve(r.sym, where) + r.A), 'hi20');
          break;
        case R.LO12_I: {
          const v = resolve(r.sym, where) + r.A;
          xorField(r.P, 0xfff00000, I(v - U(v)), 'lo12_i');
          break;
        }
        case R.LO12_S: {
          const v = resolve(r.sym, where) + r.A;
          xorField(r.P, 0xfe000f80, S(v - U(v)), 'lo12_s');
          break;
        }
        default:
          throw new LinkError(`${o.name}: relocation type ${r.type} at ${where} is not supported${r.type === R.ALIGN ? ' (link with -mno-relax)' : ''}`);
      }
    }
  }
  return {
    base, image, placed, fields, undefinedSymbols, symbols, relocations: count,
    sections: order.map((s) => ({
      object: objs[s.obj].name, name: s.name, addr: s.addr, size: s.size, code: (s.flags & SHF_EXEC) !== 0,
      bytes: s.type === SHT_PROGBITS ? objs[s.obj].bytes.slice(s.offset, s.offset + s.size) : new Uint8Array(0),
    })),
  };
}
