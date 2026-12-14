// public/space/softspace-optics-worker.js
// Pure native softspace WASM-SIMD128 optical lane. Zero GPU offload, zero external libraries,
// zero network after precache.
//
// Zero-copy & low-churn bus protocol:
//   1. When crossOriginIsolated === true, main thread attaches a SharedArrayBuffer (`sharedRgba`)
//      and workers write rendered row strips directly into the shared plate (0 per-band allocations,
//      0 transferable detach/reattach).
//   2. Otherwise, main thread recycles consumed ArrayBuffers back on each `band` dispatch
//      (`recycleBuffer`), feeding a per-lane reusable transferable ring (0 steady-state GC churn).
//   3. Frame dispatches carry a `dirtyMask` (bit 0 uniforms, 1 entities, 2 lattice, 3 harmonics)
//      and `sceneGen` so settled refinement skips redundant N* structured-clones and redundant
//      `ss_opt_prepare_scene()` calls when inputs and dimensions are unchanged.

const DIRTY_UNIFORMS = 1;
const DIRTY_ENTITIES = 2;
const DIRTY_LATTICE = 4;
const DIRTY_HARMONICS = 8;
const DIRTY_ALL = 15;
const MAX_RECYCLED_BUFFERS = 4;

let wasmExports = null;
let laneId = 0;
let frame = null;
let lastPreparedGen = -1;
let lastPreparedW = 0;
let lastPreparedH = 0;
const recycledBuffers = [];

function stashRecycledBuffer(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength <= 0) return;
  if (recycledBuffers.length >= MAX_RECYCLED_BUFFERS) {
    // Keep the largest buffers in the ring so wider refinement bands reuse without realloc
    let minIdx = 0;
    for (let i = 1; i < recycledBuffers.length; i++) {
      if (recycledBuffers[i].byteLength < recycledBuffers[minIdx].byteLength) minIdx = i;
    }
    if (recycledBuffers[minIdx].byteLength >= buf.byteLength) return;
    recycledBuffers[minIdx] = buf;
    return;
  }
  recycledBuffers.push(buf);
}

function acquireStripBuffer(stripBytes) {
  let bestIdx = -1;
  let bestLen = Infinity;
  for (let i = 0; i < recycledBuffers.length; i++) {
    const len = recycledBuffers[i].byteLength;
    if (len >= stripBytes && len < bestLen) {
      bestIdx = i;
      bestLen = len;
    }
  }
  if (bestIdx >= 0) {
    const buf = recycledBuffers[bestIdx];
    recycledBuffers.splice(bestIdx, 1);
    return buf;
  }
  return new ArrayBuffer(stripBytes);
}

function loadFrameInputs(ex, msg, reserveBytes) {
  const rgbaPtr = ex.ss_opt_rgba_ptr(Math.max(64, reserveBytes));
  if (!rgbaPtr) return false;
  const buf = ex.memory.buffer;
  const dirtyMask = typeof msg.dirtyMask === 'number' ? msg.dirtyMask : DIRTY_ALL;
  if ((dirtyMask & DIRTY_UNIFORMS) !== 0 && msg.uniforms) {
    new Float32Array(buf, ex.ss_opt_uniforms_ptr(), 64).set(msg.uniforms);
  }
  if ((dirtyMask & DIRTY_ENTITIES) !== 0 && msg.entities && msg.entities.length > 0) {
    new Float32Array(buf, ex.ss_opt_entities_ptr(), msg.entities.length).set(msg.entities);
  }
  if ((dirtyMask & DIRTY_LATTICE) !== 0 && msg.lattice && msg.lattice.length > 0) {
    new Int32Array(buf, ex.ss_opt_lattice_ptr(), msg.lattice.length).set(msg.lattice);
  }
  if ((dirtyMask & DIRTY_HARMONICS) !== 0 && msg.harmonics && msg.harmonics.length > 0) {
    new Float32Array(buf, ex.ss_opt_harmonics_ptr(), msg.harmonics.length).set(msg.harmonics);
  }
  if (
    msg.splatBytes &&
    msg.splatBytes.byteLength > 0 &&
    typeof ex.ss_opt_splat_ptr === 'function' &&
    typeof ex.ss_opt_load_splat === 'function'
  ) {
    const splatLen = msg.splatBytes.byteLength >>> 0;
    const splatPtr = ex.ss_opt_splat_ptr(splatLen);
    if (!splatPtr) return false;
    // Re-read ex.memory.buffer because ss_opt_splat_ptr may grow WASM linear memory lazily on first Mode 3 load
    new Uint8Array(ex.memory.buffer, splatPtr, splatLen).set(msg.splatBytes);
    if (!ex.ss_opt_load_splat(splatLen)) return false;
  }
  return true;
}

function renderBand(ex, width, y0, y1, sharedRgba) {
  const rows = Math.max(0, y1 - y0);
  const stripBytes = width * rows * 4;
  if (stripBytes <= 0) return null;
  const rgbaPtr = ex.ss_opt_rgba_ptr(stripBytes);
  if (!rgbaPtr) return null;
  const t0 = performance.now();
  const lit = ex.ss_opt_render_rows(y0, y1, rgbaPtr) >>> 0;
  const renderMs = performance.now() - t0;
  const src = new Uint8Array(ex.memory.buffer, rgbaPtr, stripBytes);

  if (sharedRgba && y1 * width * 4 <= sharedRgba.byteLength) {
    new Uint8Array(sharedRgba, y0 * width * 4, stripBytes).set(src);
    return { lit, renderMs, shared: true, byteLength: stripBytes, buffer: null };
  }

  const outBuf = acquireStripBuffer(stripBytes);
  new Uint8Array(outBuf, 0, stripBytes).set(src);
  return { lit, renderMs, shared: false, byteLength: stripBytes, buffer: outBuf };
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.recycleBuffer) {
    stashRecycledBuffer(msg.recycleBuffer);
  }

  if (msg.type === 'init') {
    laneId = msg.workerId | 0;
    lastPreparedGen = -1;
    lastPreparedW = 0;
    lastPreparedH = 0;
    recycledBuffers.length = 0;
    try {
      const mod = msg.module instanceof WebAssembly.Module
        ? msg.module
        : await WebAssembly.compile(msg.wasmBytes);
      const inst = await WebAssembly.instantiate(mod, {});
      wasmExports = inst.exports;
      self.postMessage({ type: 'ready', workerId: laneId });
    } catch (err) {
      self.postMessage({ type: 'error', workerId: laneId, error: String(err) });
    }
    return;
  }

  const ex = wasmExports;
  if (!ex) return;

  if (msg.type === 'frame') {
    const width = msg.width | 0;
    const height = msg.height | 0;
    const maxBandRows = Math.max(1, (msg.maxBandRows | 0) || height);
    if (width <= 0 || height <= 0 || !loadFrameInputs(ex, msg, width * maxBandRows * 4)) {
      frame = null;
      self.postMessage({ type: 'prepared', frameId: msg.frameId, workerId: laneId, prepareMs: 0, error: 'reserve' });
      return;
    }
    const sceneGen = typeof msg.sceneGen === 'number' ? msg.sceneGen : -1;
    // Never allow an unprepared lane (`lastPreparedGen === -1`) to skip `ss_opt_prepare_scene()`.
    const skipPrepare =
      sceneGen >= 0 &&
      sceneGen === lastPreparedGen &&
      width === lastPreparedW &&
      height === lastPreparedH;
    let prepareMs = 0;
    if (!skipPrepare) {
      const t0 = performance.now();
      ex.ss_opt_prepare_scene();
      prepareMs = performance.now() - t0;
      lastPreparedGen = sceneGen;
      lastPreparedW = width;
      lastPreparedH = height;
    }
    const sharedRgba =
      typeof SharedArrayBuffer !== 'undefined' && msg.sharedRgba instanceof SharedArrayBuffer
        ? msg.sharedRgba
        : null;
    frame = { frameId: msg.frameId, width, height, sharedRgba };
    self.postMessage({
      type: 'prepared',
      frameId: msg.frameId,
      workerId: laneId,
      prepareMs,
      prepareSkipped: skipPrepare,
    });
    return;
  }

  if (msg.type === 'band') {
    const y0 = msg.y0 | 0;
    const y1 = msg.y1 | 0;
    if (!frame || frame.frameId !== msg.frameId) {
      self.postMessage({ type: 'strip', frameId: msg.frameId, workerId: laneId, y0, y1, stale: true });
      return;
    }
    if (typeof ex.ss_opt_band_void === 'function' && ex.ss_opt_band_void(y0, y1)) {
      if (frame.sharedRgba && y1 * frame.width * 4 <= frame.sharedRgba.byteLength) {
        new Uint32Array(frame.sharedRgba, y0 * frame.width * 4, (y1 - y0) * frame.width).fill(0xff000000);
        self.postMessage({ type: 'strip', frameId: msg.frameId, workerId: laneId, y0, y1, width: frame.width, void: true, shared: true });
      } else {
        self.postMessage({ type: 'strip', frameId: msg.frameId, workerId: laneId, y0, y1, void: true });
      }
      return;
    }
    const strip = renderBand(ex, frame.width, y0, y1, frame.sharedRgba);
    if (!strip) {
      if (frame.sharedRgba && y1 * frame.width * 4 <= frame.sharedRgba.byteLength) {
        new Uint32Array(frame.sharedRgba, y0 * frame.width * 4, (y1 - y0) * frame.width).fill(0xff000000);
        self.postMessage({ type: 'strip', frameId: msg.frameId, workerId: laneId, y0, y1, width: frame.width, void: true, shared: true });
      } else {
        self.postMessage({ type: 'strip', frameId: msg.frameId, workerId: laneId, y0, y1, void: true });
      }
      return;
    }
    if (strip.shared) {
      self.postMessage({
        type: 'strip',
        frameId: msg.frameId,
        workerId: laneId,
        y0,
        y1,
        width: frame.width,
        lit: strip.lit,
        renderMs: strip.renderMs,
        shared: true,
        byteLength: strip.byteLength,
      });
      return;
    }
    self.postMessage(
      {
        type: 'strip',
        frameId: msg.frameId,
        workerId: laneId,
        y0,
        y1,
        width: frame.width,
        lit: strip.lit,
        renderMs: strip.renderMs,
        byteLength: strip.byteLength,
        buffer: strip.buffer,
      },
      [strip.buffer]
    );
    return;
  }

  if (msg.type === 'render') {
    const width = msg.width | 0;
    const yStart = msg.yStart | 0;
    const yEnd = msg.yEnd | 0;
    const rows = Math.max(0, yEnd - yStart);
    const empty = () =>
      self.postMessage({
        type: 'strip',
        frameId: msg.frameId,
        workerId: msg.workerId,
        yStart,
        yEnd,
        litPixels: 0,
        buffer: new ArrayBuffer(0),
      });
    if (rows <= 0 || !loadFrameInputs(ex, msg, width * rows * 4)) {
      empty();
      return;
    }
    ex.ss_opt_prepare_scene();
    lastPreparedGen = -1;
    lastPreparedW = width;
    lastPreparedH = msg.height | 0;
    frame = { frameId: msg.frameId, width, height: msg.height | 0, sharedRgba: null };
    const strip = renderBand(ex, width, yStart, yEnd, null);
    if (!strip) {
      empty();
      return;
    }
    self.postMessage(
      {
        type: 'strip',
        frameId: msg.frameId,
        workerId: msg.workerId,
        width,
        height: msg.height,
        yStart,
        yEnd,
        litPixels: strip.lit,
        byteLength: strip.byteLength,
        buffer: strip.buffer,
      },
      [strip.buffer]
    );
  }
};
