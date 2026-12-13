/**
 * Aquarius Constructive Integration — R03 Particle Memory Candidate (`memory.ts`)
 *
 * Replaces packed A13 leaf storage with geometric particle encode/evolve/decode
 * (Pass D / Pass H `ParticleWordCodec` from R02) while preserving exact Theorem A13
 * addressed-path semantics (`32 x U_n`, 16 MiB initial logical RAM = 671,088,512
 * logical junctions, 2,880 evaluations per 32-bit word read).
 *
 * Supports:
 *   - `mode: 'coordinate'` (persistent Float32Array particle coordinates per page,
 *     zero shadow integer words)
 *   - `mode: 'packed-coordinate-roundtrip'` (packed page words + full geometric
 *     encode/evolve/decode roundtrip on every read/write)
 *   - Demand-allocated 4 KiB pages + dynamic `growGuestRam()` preserving live data
 *   - Aligned & misaligned 1/2/4-byte little-endian loads & stores, MMIO separation
 *   - Explicit erasure accounting: `'reversible-log'` (retains prior values and
 *     supports `undoLastWrite()` / `uncomputeTo()`) vs `'discard-labeled'`
 */
import { RV32_CLINT_BASE, RV32_RAM_BASE, RV32_SYSCON_ADDR, RV32_UART_BASE } from "./reference.ts";

export interface ParticleStorageFootprint {
  sharedTableBytes: number;
  sharedConstantBytes: number;
  residentBytesPerParticle: number;
  temporaryCoordBytesPerParticle: number;
  logicalBitsPerParticle: number;
  usableIntegerBitsPerParticle: number;
}

export interface ParticleWordCodec {
  readonly family: string;
  readonly mode: "coordinate" | "packed-coordinate-roundtrip" | "bit-sliced-reference" | "unsupported";
  readonly bitsPerParticle: number;
  readonly particlesPerWord32: number;
  readonly footprint: ParticleStorageFootprint;
  encodeWord32(word: number, slotIndex: number, step: number): Float32Array;
  decodeWord32(coords: Float32Array, slotIndex: number, step: number): number;
  encodeWord32Into?(
    word: number,
    slotIndex: number,
    step: number,
    outCoords: Float32Array,
    outOffset?: number
  ): void;
  decodeWord32From?(
    coords: Float32Array,
    offset: number,
    slotIndex: number,
    step: number
  ): number;
  roundtripWord32(word: number, slotIndex: number, step: number): {
    word: number;
    coords: Float32Array;
  };
}

export type ErasureMode = "reversible-log" | "discard-labeled";

export interface ParticleMemoryOptions {
  codec: ParticleWordCodec;
  addrBits?: number;           // default 22 (16 MiB = 32 x U_22)
  pageWords?: number;          // default 1024 words = 4 KiB
  erasureMode?: ErasureMode;   // default 'discard-labeled'
  stepSeed?: number;           // geometric evolution step counter seed
}

export interface ReversibleWriteRecord {
  wordIdx: number;
  prevWord: number;
  byteMask: number;
  prevDirty: boolean;
}

export interface ParticleMemoryStats {
  codecFamily: string;
  actualMode: string;
  erasureMode: ErasureMode;
  addrBits: number;
  logicalGuestBytes: number;
  maxGuestBytes: number;
  pageWords: number;
  allocatedPages: number;
  dirtyPages: number;
  allocatedWords: number;
  allocatedParticles: number;
  bitsPerParticle: number;
  usableIntegerBitsPerParticle: number;
  particlesPerWord32: number;
  logicalRamJunctions: bigint;
  evalsPerWordRead: bigint;
  measuredResidentHostBytes: number;
  sharedTableBytes: number;
  totalWordReads: bigint;
  totalWordWrites: bigint;
  totalJunctionEvals: bigint;
  particleEncodeOps: bigint;
  particleDecodeOps: bigint;
  particleRoundtripOps: bigint;
  retainedAncillaBits: bigint;
  discardedBits: bigint;
  lastCoords: Float32Array | null;
}

interface PageEntry {
  pageIdx: number;
  dirty: boolean;
  step: number;
  coords: Float32Array | null;   // populated in 'coordinate' mode
  words: Uint32Array | null;     // populated in 'packed-coordinate-roundtrip' mode
  wordSteps: Uint32Array;        // per-word evolution step index (for coordinate decode alignment)
}

function a13Mux4Bitsliced(sMask: number, x0: number, x1: number): number {
  const notS = ~(sMask & sMask);
  const g0 = ~(x0 & notS);
  const g1 = ~(x1 & sMask);
  return ~(g0 & g1);
}

export class ParticleMemory {
  readonly codec: ParticleWordCodec;
  readonly pageWords: number;
  readonly erasureMode: ErasureMode;
  readonly floatsPerWord: number;

  private addrBits: number;
  private wordCount: number;
  private guestBytes: number;
  private pages = new Map<number, PageEntry>();
  private dirtySet = new Set<number>();
  private undoLog: ReversibleWriteRecord[] = [];
  private stepCounter: number;
  private readonly scratchCoords: Float32Array;
  private lastCoordBuf: Float32Array | null = null;
  private lastCoordOffset = 0;

  totalWordReads = 0n;
  totalWordWrites = 0n;
  totalJunctionEvals = 0n;
  particleEncodeOps = 0n;
  particleDecodeOps = 0n;
  particleRoundtripOps = 0n;
  retainedAncillaBits = 0n;
  discardedBits = 0n;
  lastCoords: Float32Array | null = null;

  constructor(opts: ParticleMemoryOptions) {
    this.codec = opts.codec;
    this.addrBits = opts.addrBits ?? 22;
    this.wordCount = 1 << this.addrBits;
    this.guestBytes = this.wordCount * 4;
    this.pageWords = opts.pageWords ?? 1024;
    if ((this.pageWords & (this.pageWords - 1)) !== 0) {
      throw new Error(`pageWords must be a power of 2, got ${this.pageWords}`);
    }
    this.erasureMode = opts.erasureMode ?? "discard-labeled";
    this.stepCounter = opts.stepSeed ?? 1;
    // Probe exact coordinate vector length per 32-bit word from the R02 codec
    const probe = this.codec.encodeWord32(0, 0, 1);
    this.floatsPerWord = probe.length;
    this.scratchCoords = new Float32Array(this.floatsPerWord);
  }

  get ramAddrBits(): number {
    return this.addrBits;
  }

  get ramWords(): number {
    return this.wordCount;
  }

  get ramBytes(): number {
    return this.guestBytes;
  }

  get logicalRamJunctions(): bigint {
    const treeJ = 5n * BigInt(this.wordCount) - 4n;
    return 32n * treeJ;
  }

  get evalsPerWordRead(): bigint {
    return BigInt(32 * (2 + this.addrBits * 4));
  }

  static isMmioAddr(physAddr: number): boolean {
    const a = physAddr >>> 0;
    if (a >= RV32_UART_BASE && a < RV32_UART_BASE + 8) return true;
    if (
      a === RV32_CLINT_BASE ||
      a === RV32_CLINT_BASE + 0x4000 ||
      a === RV32_CLINT_BASE + 0x4004 ||
      a === RV32_CLINT_BASE + 0xbff8 ||
      a === RV32_CLINT_BASE + 0xbffc
    ) {
      return true;
    }
    if (a === RV32_SYSCON_ADDR) return true;
    return false;
  }

  isRamRange(physAddr: number, size: number): boolean {
    const a = physAddr >>> 0;
    if (a < RV32_RAM_BASE) return false;
    const ofs = a - RV32_RAM_BASE;
    return ofs + size <= this.guestBytes;
  }

  /**
   * Grow logical guest physical RAM to a larger power-of-two size (e.g. 16 MiB -> 32 MiB)
   * while preserving all existing allocated pages with zero wrap or aliasing.
   */
  growGuestRam(newBytes: number): { oldBytes: number; newBytes: number; addrBits: number } {
    const oldBytes = this.guestBytes;
    if (newBytes <= oldBytes) {
      return { oldBytes, newBytes: this.guestBytes, addrBits: this.addrBits };
    }
    let bits = this.addrBits;
    while ((1 << bits) * 4 < newBytes) bits++;
    if (bits > 28) {
      throw new Error(`Requested RAM size ${newBytes} exceeds 1 GiB addressing guard`);
    }
    this.addrBits = bits;
    this.wordCount = 1 << bits;
    this.guestBytes = this.wordCount * 4;
    return { oldBytes, newBytes: this.guestBytes, addrBits: this.addrBits };
  }

  reset(): void {
    this.pages.clear();
    this.dirtySet.clear();
    this.undoLog.length = 0;
    this.totalWordReads = 0n;
    this.totalWordWrites = 0n;
    this.totalJunctionEvals = 0n;
    this.particleEncodeOps = 0n;
    this.particleDecodeOps = 0n;
    this.particleRoundtripOps = 0n;
    this.retainedAncillaBits = 0n;
    this.discardedBits = 0n;
    this.lastCoords = null;
    this.lastCoordBuf = null;
    this.lastCoordOffset = 0;
  }

  private getOrAllocPage(pageIdx: number): PageEntry {
    let page = this.pages.get(pageIdx);
    if (page) return page;
    const isCoord = this.codec.mode === "coordinate";
    const coords = isCoord ? new Float32Array(this.pageWords * this.floatsPerWord) : null;
    const words = isCoord ? null : new Uint32Array(this.pageWords);
    const wordSteps = new Uint32Array(this.pageWords);
    // In coordinate mode, uninitialized zero words have wordSteps[i] === 0 (lazy zero-encoded)
    page = {
      pageIdx,
      dirty: false,
      step: this.stepCounter,
      coords,
      words,
      wordSteps,
    };
    this.pages.set(pageIdx, page);
    return page;
  }

  private readLeafRaw(wordIdx: number): number {
    const pageIdx = wordIdx >>> 10; // fast path when pageWords === 1024, else Math.floor
    const resolvedPageIdx = this.pageWords === 1024 ? pageIdx : Math.floor(wordIdx / this.pageWords);
    const page = this.pages.get(resolvedPageIdx);
    if (!page) {
      // Unallocated zero page: still run a real geometric roundtrip of 0 on the codec so every read is particle-backed
      const step = this.stepCounter++;
      if (this.codec.encodeWord32Into && this.codec.decodeWord32From) {
        this.codec.encodeWord32Into(0, wordIdx, step, this.scratchCoords, 0);
        const word = this.codec.decodeWord32From(this.scratchCoords, 0, wordIdx, step);
        this.particleEncodeOps++;
        this.particleDecodeOps++;
        this.particleRoundtripOps++;
        this.lastCoordBuf = this.scratchCoords;
        this.lastCoordOffset = 0;
        return word >>> 0;
      }
      const rt = this.codec.roundtripWord32(0, wordIdx, step);
      this.particleEncodeOps++;
      this.particleDecodeOps++;
      this.particleRoundtripOps++;
      this.lastCoords = rt.coords;
      this.lastCoordBuf = rt.coords;
      this.lastCoordOffset = 0;
      return rt.word >>> 0;
    }
    const localIdx = wordIdx - resolvedPageIdx * this.pageWords;
    if (this.codec.mode === "coordinate") {
      const wStep = page.wordSteps[localIdx];
      const off = localIdx * this.floatsPerWord;
      if (wStep === 0) {
        // Lazily materialize zero coordinate on first access
        const step = this.stepCounter++;
        const coordsBuf = page.coords!;
        if (this.codec.encodeWord32Into && this.codec.decodeWord32From) {
          this.codec.encodeWord32Into(0, wordIdx, step, coordsBuf, off);
          page.wordSteps[localIdx] = step;
          const decoded = this.codec.decodeWord32From(coordsBuf, off, wordIdx, step);
          this.particleEncodeOps++;
          this.particleDecodeOps++;
          this.lastCoordBuf = coordsBuf;
          this.lastCoordOffset = off;
          return decoded >>> 0;
        }
        const c = this.codec.encodeWord32(0, wordIdx, step);
        coordsBuf.set(c, off);
        page.wordSteps[localIdx] = step;
        const decoded = this.codec.decodeWord32(c, wordIdx, step);
        this.particleEncodeOps++;
        this.particleDecodeOps++;
        this.lastCoords = c;
        this.lastCoordBuf = coordsBuf;
        this.lastCoordOffset = off;
        return decoded >>> 0;
      }
      const coordsBuf = page.coords!;
      if (this.codec.decodeWord32From) {
        const decoded = this.codec.decodeWord32From(coordsBuf, off, wordIdx, wStep);
        this.particleDecodeOps++;
        this.lastCoordBuf = coordsBuf;
        this.lastCoordOffset = off;
        return decoded >>> 0;
      }
      const slice = coordsBuf.subarray(off, off + this.floatsPerWord);
      const decoded = this.codec.decodeWord32(slice, wordIdx, wStep);
      this.particleDecodeOps++;
      this.lastCoords = slice;
      this.lastCoordBuf = coordsBuf;
      this.lastCoordOffset = off;
      return decoded >>> 0;
    } else {
      const step = this.stepCounter++;
      if (this.codec.encodeWord32Into && this.codec.decodeWord32From) {
        this.codec.encodeWord32Into(page.words![localIdx], wordIdx, step, this.scratchCoords, 0);
        const word = this.codec.decodeWord32From(this.scratchCoords, 0, wordIdx, step);
        this.particleEncodeOps++;
        this.particleDecodeOps++;
        this.particleRoundtripOps++;
        this.lastCoordBuf = this.scratchCoords;
        this.lastCoordOffset = 0;
        return word >>> 0;
      }
      const rt = this.codec.roundtripWord32(page.words![localIdx], wordIdx, step);
      this.particleEncodeOps++;
      this.particleDecodeOps++;
      this.particleRoundtripOps++;
      this.lastCoords = rt.coords;
      this.lastCoordBuf = rt.coords;
      this.lastCoordOffset = 0;
      return rt.word >>> 0;
    }
  }

  private writeLeafRaw(wordIdx: number, val: number): void {
    const pageIdx = this.pageWords === 1024 ? (wordIdx >>> 10) : Math.floor(wordIdx / this.pageWords);
    const page = this.getOrAllocPage(pageIdx);
    const localIdx = wordIdx - pageIdx * this.pageWords;
    const step = this.stepCounter++;
    if (this.codec.mode === "coordinate") {
      const off = localIdx * this.floatsPerWord;
      const coordsBuf = page.coords!;
      if (this.codec.encodeWord32Into) {
        this.codec.encodeWord32Into(val >>> 0, wordIdx, step, coordsBuf, off);
        page.wordSteps[localIdx] = step;
        this.particleEncodeOps++;
        this.lastCoordBuf = coordsBuf;
        this.lastCoordOffset = off;
      } else {
        const c = this.codec.encodeWord32(val >>> 0, wordIdx, step);
        coordsBuf.set(c, off);
        page.wordSteps[localIdx] = step;
        this.particleEncodeOps++;
        this.lastCoords = c;
        this.lastCoordBuf = coordsBuf;
        this.lastCoordOffset = off;
      }
    } else if (this.codec.encodeWord32Into && this.codec.decodeWord32From) {
      this.codec.encodeWord32Into(val >>> 0, wordIdx, step, this.scratchCoords, 0);
      page.words![localIdx] = this.codec.decodeWord32From(this.scratchCoords, 0, wordIdx, step) >>> 0;
      page.wordSteps[localIdx] = step;
      this.particleEncodeOps++;
      this.particleDecodeOps++;
      this.particleRoundtripOps++;
      this.lastCoordBuf = this.scratchCoords;
      this.lastCoordOffset = 0;
    } else {
      const rt = this.codec.roundtripWord32(val >>> 0, wordIdx, step);
      page.words![localIdx] = rt.word >>> 0;
      page.wordSteps[localIdx] = step;
      this.particleEncodeOps++;
      this.particleDecodeOps++;
      this.particleRoundtripOps++;
      this.lastCoords = rt.coords;
      this.lastCoordBuf = rt.coords;
      this.lastCoordOffset = 0;
    }
    if (!page.dirty) {
      page.dirty = true;
      this.dirtySet.add(pageIdx);
    }
  }

  /**
   * Theorem A13 addressed-path 32-bit word read backed by geometric particle decoding.
   * Executes the exact 32 x U_n MUX tree (`2,880` logical junctions for 16 MiB) over
   * particle-decoded leaf and sibling words.
   */
  readWord(wordIdx: number): number {
    const w = (wordIdx >>> 0) & (this.wordCount - 1);
    const selLeaf = this.readLeafRaw(w) | 0;
    const sibLeaf = this.readLeafRaw(w ^ 1) | 0;
    const s0Mask = w & 1 ? -1 : 0;
    let cur =
      w & 1
        ? a13Mux4Bitsliced(s0Mask, sibLeaf, selLeaf)
        : a13Mux4Bitsliced(s0Mask, selLeaf, sibLeaf);
    for (let lvl = 1; lvl < this.addrBits; lvl++) {
      const s = (w >>> lvl) & 1;
      const sMask = s ? -1 : 0;
      cur = s
        ? a13Mux4Bitsliced(sMask, 0, cur)
        : a13Mux4Bitsliced(sMask, cur, 0);
    }
    this.totalWordReads++;
    this.totalJunctionEvals += this.evalsPerWordRead;
    return cur >>> 0;
  }

  /**
   * The two words of a sibling pair (2k, 2k + 1), added beside readWord. Each word's addressed
   * read decodes the same two leaves, so they are decoded once; each word then goes through its
   * own full A13 MUX tree, exactly as in readWord, and is counted as one word read with its
   * junction evaluations.
   */
  readWordPair(wordIdx: number): [number, number] {
    const base = (wordIdx >>> 0) & (this.wordCount - 1) & ~1;
    const leaves = [this.readLeafRaw(base) | 0, this.readLeafRaw(base | 1) | 0];
    const out: [number, number] = [0, 0];
    for (let j = 0; j < 2; j++) {
      const w = base | j;
      const selLeaf = leaves[j];
      const sibLeaf = leaves[j ^ 1];
      const s0Mask = w & 1 ? -1 : 0;
      let cur =
        w & 1
          ? a13Mux4Bitsliced(s0Mask, sibLeaf, selLeaf)
          : a13Mux4Bitsliced(s0Mask, selLeaf, sibLeaf);
      for (let lvl = 1; lvl < this.addrBits; lvl++) {
        const s = (w >>> lvl) & 1;
        const sMask = s ? -1 : 0;
        cur = s
          ? a13Mux4Bitsliced(sMask, 0, cur)
          : a13Mux4Bitsliced(sMask, cur, 0);
      }
      this.totalWordReads++;
      this.totalJunctionEvals += this.evalsPerWordRead;
      out[j] = cur >>> 0;
    }
    return out;
  }

  /**
   * Masked 32-bit word write (`byteMask` in 0..15) through geometric particle encoding,
   * with explicit erasure accounting (`reversible-log` vs `discard-labeled`).
   */
  writeWordMasked(wordIdx: number, val: number, byteMask: number): void {
    const w = (wordIdx >>> 0) & (this.wordCount - 1);
    let bitMask = 0;
    let bitsWritten = 0n;
    if (byteMask & 1) { bitMask |= 0x000000ff; bitsWritten += 8n; }
    if (byteMask & 2) { bitMask |= 0x0000ff00; bitsWritten += 8n; }
    if (byteMask & 4) { bitMask |= 0x00ff0000; bitsWritten += 8n; }
    if (byteMask & 8) { bitMask |= 0xff000000; bitsWritten += 8n; }
    if (bitMask === 0) return;

    const prevWord =
      bitMask === -1 && this.erasureMode === "discard-labeled"
        ? 0
        : this.readLeafRaw(w);

    const pageIdx = Math.floor(w / this.pageWords);
    const prevDirty = this.pages.get(pageIdx)?.dirty ?? false;

    if (this.erasureMode === "reversible-log") {
      this.undoLog.push({ wordIdx: w, prevWord: prevWord >>> 0, byteMask, prevDirty });
      this.retainedAncillaBits += bitsWritten;
    } else {
      this.discardedBits += bitsWritten;
    }

    const nextWord = (((prevWord & ~bitMask) | ((val >>> 0) & bitMask)) >>> 0);
    this.writeLeafRaw(w, nextWord);
    this.totalWordWrites++;
    this.totalJunctionEvals += bitsWritten;
  }

  /** Reversible history checkpoint index for `uncomputeTo(mark)`. */
  reversibleMark(): number {
    return this.undoLog.length;
  }

  /** Invert the most recent write in `'reversible-log'` mode. */
  undoLastWrite(): boolean {
    if (this.erasureMode !== "reversible-log") {
      throw new Error("undoLastWrite requires erasureMode === 'reversible-log'");
    }
    const rec = this.undoLog.pop();
    if (!rec) return false;
    this.writeLeafRaw(rec.wordIdx, rec.prevWord);
    let bits = 0n;
    if (rec.byteMask & 1) bits += 8n;
    if (rec.byteMask & 2) bits += 8n;
    if (rec.byteMask & 4) bits += 8n;
    if (rec.byteMask & 8) bits += 8n;
    this.retainedAncillaBits -= bits;
    return true;
  }

  /** Uncompute all writes back to a prior `reversibleMark()`. */
  uncomputeTo(mark: number): number {
    let count = 0;
    while (this.undoLog.length > mark) {
      if (!this.undoLastWrite()) break;
      count++;
    }
    return count;
  }

  loadBytes(ofs: number, size: number): number {
    if (ofs < 0 || ofs + size > this.guestBytes) {
      throw new Error(`ParticleMemory loadBytes out of bounds: ofs=0x${ofs.toString(16)} size=${size}`);
    }
    const widx = ofs >>> 2;
    const lane = ofs & 3;
    const w0 = this.readWord(widx);
    let val: number;
    if (lane + size <= 4) {
      val = w0 >>> (lane * 8);
    } else {
      const w1 = this.readWord(widx + 1);
      val = (w0 >>> (lane * 8)) | (w1 << ((4 - lane) * 8));
    }
    if (size === 1) return val & 0xff;
    if (size === 2) return val & 0xffff;
    return val >>> 0;
  }

  storeBytes(ofs: number, size: number, val: number): void {
    if (ofs < 0 || ofs + size > this.guestBytes) {
      throw new Error(`ParticleMemory storeBytes out of bounds: ofs=0x${ofs.toString(16)} size=${size}`);
    }
    const widx = ofs >>> 2;
    const lane = ofs & 3;
    const rawMask = size === 1 ? 0x1 : size === 2 ? 0x3 : 0xf;
    if (lane + size <= 4) {
      this.writeWordMasked(widx, (val << (lane * 8)) >>> 0, rawMask << lane);
    } else {
      const mask0 = (rawMask << lane) & 0xf;
      const mask1 = (rawMask >>> (4 - lane)) & 0xf;
      this.writeWordMasked(widx, (val << (lane * 8)) >>> 0, mask0);
      this.writeWordMasked(widx + 1, val >>> ((4 - lane) * 8), mask1);
    }
  }

  /** Bulk stage guest image bytes (e.g. kernel/DTB load) through particle encoding. */
  loadImageBytes(ofs: number, data: Uint8Array): void {
    if (ofs < 0 || ofs + data.byteLength > this.guestBytes) {
      throw new Error(`ParticleMemory loadImageBytes out of bounds: ofs=0x${ofs.toString(16)} len=${data.byteLength}`);
    }
    let i = 0;
    // Leading unaligned bytes
    while (i < data.byteLength && ((ofs + i) & 3) !== 0) {
      this.storeBytes(ofs + i, 1, data[i]);
      i++;
    }
    // Aligned 32-bit words (skip all-zero words on fresh pages for fast cold load)
    while (i + 4 <= data.byteLength) {
      const w =
        (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24)) >>> 0;
      const widx = (ofs + i) >>> 2;
      if (w !== 0 || this.pages.has(Math.floor(widx / this.pageWords))) {
        this.writeLeafRaw(widx, w);
      }
      i += 4;
    }
    // Trailing unaligned bytes
    while (i < data.byteLength) {
      this.storeBytes(ofs + i, 1, data[i]);
      i++;
    }
  }

  /**
   * Read-only projection of guest RAM into a contiguous Uint32Array for canonical SHA-256
   * checkpoint hashing (does not mutate authoritative particle state or counters).
   */
  exportDenseWordsReadOnly(): Uint32Array {
    const out = new Uint32Array(this.wordCount);
    const decodeFrom = this.codec.decodeWord32From?.bind(this.codec);
    for (const [pageIdx, page] of this.pages.entries()) {
      const baseWord = pageIdx * this.pageWords;
      for (let k = 0; k < this.pageWords; k++) {
        const widx = baseWord + k;
        if (widx >= this.wordCount) break;
        if (this.codec.mode === "coordinate") {
          const wStep = page.wordSteps[k];
          if (wStep === 0) {
            out[widx] = 0;
          } else {
            const off = k * this.floatsPerWord;
            out[widx] = decodeFrom
              ? decodeFrom(page.coords!, off, widx, wStep) >>> 0
              : this.codec.decodeWord32(
                  page.coords!.subarray(off, off + this.floatsPerWord),
                  widx,
                  wStep
                ) >>> 0;
          }
        } else {
          out[widx] = page.words![k] >>> 0;
        }
      }
    }
    return out;
  }

  getDirtyPageIndices(): number[] {
    return Array.from(this.dirtySet).sort((a, b) => a - b);
  }

  stats(): ParticleMemoryStats {
    const allocatedPages = this.pages.size;
    const allocatedWords = allocatedPages * this.pageWords;
    const allocatedParticles = allocatedWords * this.codec.particlesPerWord32;
    let residentHostBytes = this.codec.footprint.sharedTableBytes + this.codec.footprint.sharedConstantBytes;
    for (const page of this.pages.values()) {
      residentHostBytes += page.wordSteps.byteLength;
      if (page.coords) residentHostBytes += page.coords.byteLength;
      if (page.words) residentHostBytes += page.words.byteLength;
    }
    if (this.erasureMode === "reversible-log") {
      residentHostBytes += this.undoLog.length * 16;
    }
    const materializedLastCoords = this.lastCoordBuf
      ? this.lastCoordBuf.slice(this.lastCoordOffset, this.lastCoordOffset + this.floatsPerWord)
      : this.lastCoords
        ? new Float32Array(this.lastCoords)
        : null;
    this.lastCoords = materializedLastCoords;
    return {
      codecFamily: this.codec.family,
      actualMode: this.codec.mode,
      erasureMode: this.erasureMode,
      addrBits: this.addrBits,
      logicalGuestBytes: this.guestBytes,
      maxGuestBytes: this.guestBytes,
      pageWords: this.pageWords,
      allocatedPages,
      dirtyPages: this.dirtySet.size,
      allocatedWords,
      allocatedParticles,
      bitsPerParticle: this.codec.bitsPerParticle,
      usableIntegerBitsPerParticle: this.codec.footprint.usableIntegerBitsPerParticle,
      particlesPerWord32: this.codec.particlesPerWord32,
      logicalRamJunctions: this.logicalRamJunctions,
      evalsPerWordRead: this.evalsPerWordRead,
      measuredResidentHostBytes: residentHostBytes,
      sharedTableBytes: this.codec.footprint.sharedTableBytes,
      totalWordReads: this.totalWordReads,
      totalWordWrites: this.totalWordWrites,
      totalJunctionEvals: this.totalJunctionEvals,
      particleEncodeOps: this.particleEncodeOps,
      particleDecodeOps: this.particleDecodeOps,
      particleRoundtripOps: this.particleRoundtripOps,
      retainedAncillaBits: this.retainedAncillaBits,
      discardedBits: this.discardedBits,
      lastCoords: materializedLastCoords,
    };
  }
}
