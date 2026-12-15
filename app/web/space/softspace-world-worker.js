// public/space/softspace-world-worker.js
// Dedicated background Web Worker for Plato's pure-C11 / freestanding WASM-SIMD128
// Continuum Pyro & Mode 4 Planck Radiative Transfer World Engine (`softspace_world.wasm`).
// Zero main-thread stalls, zero steady-state GC churn via recycled transferable ArrayBuffers.

const MAX_RECYCLED = 4;
const recycled = [];

let ex = null;
let initialized = false;
let stepCounter = 0;

function stashBuffer(buf) {
  if (!(buf instanceof ArrayBuffer) || buf.byteLength <= 0) return;
  if (recycled.length >= MAX_RECYCLED) {
    let minIdx = 0;
    for (let i = 1; i < recycled.length; i++) {
      if (recycled[i].byteLength < recycled[minIdx].byteLength) minIdx = i;
    }
    if (recycled[minIdx].byteLength >= buf.byteLength) return;
    recycled[minIdx] = buf;
    return;
  }
  recycled.push(buf);
}

function acquireBuffer(bytes) {
  let bestIdx = -1;
  let bestLen = Infinity;
  for (let i = 0; i < recycled.length; i++) {
    const len = recycled[i].byteLength;
    if (len >= bytes && len < bestLen) {
      bestIdx = i;
      bestLen = len;
    }
  }
  if (bestIdx >= 0) {
    const buf = recycled[bestIdx];
    recycled.splice(bestIdx, 1);
    return buf;
  }
  return new ArrayBuffer(bytes);
}

async function initWasm(wasmUrl) {
  const res = await fetch(wasmUrl || '/space/softspace_world.wasm');
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${wasmUrl}`);
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  ex = instance.exports;
  initialized = true;
  self.postMessage({ type: 'ready' });
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.recycleBuffer) stashBuffer(msg.recycleBuffer);

  try {
    if (msg.type === 'init') {
      await initWasm(msg.wasmUrl);
      return;
    }
    if (!initialized || !ex) return;

    if (msg.type === 'reset') {
      const species = (msg.species >>> 0) % 5;
      const seed = (msg.seed >>> 0) || 0x5059524f;
      const u = new Float32Array(ex.memory.buffer, ex.ss_pyro_uniforms_ptr(), 32);
      u.fill(0);
      u[6] = species;
      u[7] = typeof msg.buoyancy === 'number' ? msg.buoyancy : 1.0;
      u[8] = typeof msg.vorticity === 'number' ? msg.vorticity : 1.0;
      u[9] = typeof msg.sootScale === 'number' ? msg.sootScale : 1.0;
      u[10] = typeof msg.emitGain === 'number' ? msg.emitGain : 1.0;
      u[11] = typeof msg.windX === 'number' ? msg.windX : 0.0;
      u[12] = typeof msg.windZ === 'number' ? msg.windZ : 0.0;
      u[21] = typeof msg.shimmer === 'number' ? msg.shimmer : 1.0;
      u[22] = typeof msg.exposure === 'number' ? msg.exposure : 1.15;
      u[23] = 10; // fast interactive SOR during warm-up
      ex.ss_pyro_init(species, seed);
      // Warm up plume so frame 1 arrives alive with roaring flame & glowing smoke
      const warmSteps = species === 1 ? 8 : 26;
      for (let i = 0; i < warmSteps; i++) {
        ex.ss_pyro_step(0.022);
      }
      ex.ss_pyro_checkpoint_push();
      stepCounter = 0;
      self.postMessage({ type: 'reset_done', species });
      return;
    }

    if (msg.type === 'burst') {
      ex.ss_pyro_inject_burst(
        msg.wx ?? 0,
        msg.wy ?? 0.45,
        msg.wz ?? 0,
        msg.radius ?? 0.32,
        msg.fuel ?? 1.8,
        msg.tempK ?? 2750,
        msg.radialVel ?? 2.2,
        msg.soot ?? 0.25
      );
      return;
    }

    if (msg.type === 'rewind') {
      const steps = Math.max(1, Math.min(8, msg.steps | 0));
      let rewound = 0;
      for (let i = 0; i < steps; i++) {
        if (ex.ss_pyro_checkpoint_rewind()) rewound++;
      }
      self.postMessage({ type: 'rewound', rewound });
      return;
    }

    if (msg.type === 'frame') {
      const w = Math.max(32, Math.min(640, msg.width | 0));
      const h = Math.max(32, Math.min(640, msg.height | 0));
      const dt = Math.max(0.008, Math.min(0.036, Number(msg.dt) || 0.022));

      const u = new Float32Array(ex.memory.buffer, ex.ss_pyro_uniforms_ptr(), 32);
      u[0] = w;
      u[1] = h;
      u[2] = Number(msg.yaw) || 0;
      u[3] = Number(msg.pitch) || 0.14;
      u[4] = Number(msg.zoom) || 1.05;
      u[6] = Number(msg.species) || 0;
      u[7] = typeof msg.buoyancy === 'number' ? msg.buoyancy : 1.0;
      u[8] = typeof msg.vorticity === 'number' ? msg.vorticity : 1.0;
      u[9] = typeof msg.sootScale === 'number' ? msg.sootScale : 1.0;
      u[10] = typeof msg.emitGain === 'number' ? msg.emitGain : 1.0;
      u[11] = Number(msg.windX) || 0;
      u[12] = Number(msg.windZ) || 0;
      u[13] = msg.touchOn ? 1.0 : 0.0;
      u[14] = Number(msg.touchX) || 0;
      u[15] = Number(msg.touchY) || 0.6;
      u[16] = Number(msg.touchZ) || 0;
      u[17] = Number(msg.touchVx) || 0;
      u[18] = Number(msg.touchVy) || 0;
      u[19] = Number(msg.touchVz) || 0;
      u[20] = Number(msg.acoustic) || 0;
      u[21] = typeof msg.shimmer === 'number' ? msg.shimmer : 1.0;
      u[22] = typeof msg.exposure === 'number' ? msg.exposure : 1.15;
      u[23] = Math.max(8, Math.min(24, Number(msg.pressIters) || 12));

      const t0 = performance.now();
      if (!msg.paused) {
        ex.ss_pyro_step(dt);
        stepCounter++;
        // Push N5 involutory XOR checkpoint every 6 steps for lossless time rewind
        if (stepCounter % 6 === 0) {
          ex.ss_pyro_checkpoint_push();
        }
      }
      const stepMs = performance.now() - t0;

      const tr0 = performance.now();
      ex.ss_pyro_prepare_render();
      const byteLen = w * h * 4;
      const rgbaPtr = ex.ss_pyro_rgba_ptr(byteLen);
      if (!rgbaPtr) return;
      const lit = ex.ss_pyro_render_rows(0, h, rgbaPtr) >>> 0;
      const renderMs = performance.now() - tr0;

      const outBuf = acquireBuffer(byteLen);
      new Uint8Array(outBuf, 0, byteLen).set(new Uint8Array(ex.memory.buffer, rgbaPtr, byteLen));

      self.postMessage(
        {
          type: 'plate',
          width: w,
          height: h,
          lit,
          activeBricks: ex.ss_pyro_active_brick_count() >>> 0,
          stepMs,
          renderMs,
          buffer: outBuf,
        },
        [outBuf]
      );
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
