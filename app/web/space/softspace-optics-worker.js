// public/space/softspace-optics-worker.js
// Pure native softspace WASM-SIMD128 optical lane. Zero GPU offload, zero external libraries,
// zero network after precache.

let wasmExports = null;
let laneId = 0;
let frame = null;

function loadFrameInputs(ex, msg, reserveBytes) {
  const rgbaPtr = ex.ss_opt_rgba_ptr(Math.max(64, reserveBytes));
  if (!rgbaPtr) return false;
  const buf = ex.memory.buffer;
  new Float32Array(buf, ex.ss_opt_uniforms_ptr(), 64).set(msg.uniforms);
  if (msg.entities && msg.entities.length > 0) {
    new Float32Array(buf, ex.ss_opt_entities_ptr(), msg.entities.length).set(msg.entities);
  }
  if (msg.lattice && msg.lattice.length > 0) {
    new Int32Array(buf, ex.ss_opt_lattice_ptr(), msg.lattice.length).set(msg.lattice);
  }
  if (msg.harmonics && msg.harmonics.length > 0) {
    new Float32Array(buf, ex.ss_opt_harmonics_ptr(), msg.harmonics.length).set(msg.harmonics);
  }
  return true;
}

function renderBand(ex, width, y0, y1) {
  const rows = Math.max(0, y1 - y0);
  const stripBytes = width * rows * 4;
  if (stripBytes <= 0) return null;
  const rgbaPtr = ex.ss_opt_rgba_ptr(stripBytes);
  if (!rgbaPtr) return null;
  const t0 = performance.now();
  const lit = ex.ss_opt_render_rows(y0, y1, rgbaPtr) >>> 0;
  const renderMs = performance.now() - t0;
  const copy = new Uint8Array(stripBytes);
  copy.set(new Uint8Array(ex.memory.buffer, rgbaPtr, stripBytes));
  return { lit, renderMs, buffer: copy.buffer };
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'init') {
    laneId = msg.workerId | 0;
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
    const t0 = performance.now();
    ex.ss_opt_prepare_scene();
    const prepareMs = performance.now() - t0;
    frame = { frameId: msg.frameId, width, height };
    self.postMessage({ type: 'prepared', frameId: msg.frameId, workerId: laneId, prepareMs });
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
      self.postMessage({ type: 'strip', frameId: msg.frameId, workerId: laneId, y0, y1, void: true });
      return;
    }
    const strip = renderBand(ex, frame.width, y0, y1);
    if (!strip) {
      self.postMessage({ type: 'strip', frameId: msg.frameId, workerId: laneId, y0, y1, void: true });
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
    frame = { frameId: msg.frameId, width, height: msg.height | 0 };
    const strip = renderBand(ex, width, yStart, yEnd);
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
        buffer: strip.buffer,
      },
      [strip.buffer]
    );
  }
};
