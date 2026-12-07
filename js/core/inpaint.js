import { canvas } from './ui.js';

// Un solo worker reutilizado (más rápido para toques repetidos como "Curar")
let worker = null, queue = Promise.resolve();
/** Rellena los píxeles con mask=1 en un bloque RGBA (w x h). Devuelve un Uint8ClampedArray nuevo. */
export function inpaintData(w, h, rgba, mask, onProgress) {
  const job = () => new Promise((res, rej) => {
    worker ||= new Worker(new URL('./inpaint-worker.js', import.meta.url));
    worker.onmessage = (e) => {
      if (e.data.progress != null) onProgress && onProgress(e.data.progress);
      if (e.data.done) res(e.data.rgba);
      if (e.data.error) rej(new Error(e.data.error));
    };
    worker.onerror = (e) => { worker.terminate(); worker = null; rej(e); };
    worker.postMessage({ w, h, rgba, mask });
  });
  const p = queue.then(job, job);
  queue = p.catch(() => {});
  return p;
}

/**
 * Rellena la zona marcada en maskCanvas (alfa>0) usando la propia imagen.
 * Sólo se modifican los píxeles marcados; el resto queda intacto (sin pérdida).
 */
export async function inpaintCanvas(base, maskCanvas, onProgress) {
  const W = base.width, H = base.height;
  const mctx = maskCanvas.getContext('2d');
  const md = mctx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (md[(y * W + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const pad = Math.max(48, Math.round(Math.max(bw, bh) * 0.9));
  const rx = Math.max(0, x0 - pad), ry = Math.max(0, y0 - pad);
  const rw = Math.min(W, x1 + pad + 1) - rx, rh = Math.min(H, y1 + pad + 1) - ry;
  const region = base.getContext('2d').getImageData(rx, ry, rw, rh);
  const maskReg = mctx.getImageData(rx, ry, rw, rh).data;
  const m = new Uint8Array(rw * rh);
  const alpha = new Float32Array(rw * rh);
  for (let i = 0; i < rw * rh; i++) { const a = maskReg[i * 4 + 3]; alpha[i] = a / 255; m[i] = a > 20 ? 1 : 0; }
  const result = await inpaintData(rw, rh, region.data, m, onProgress);
  // mezclar sólo en la zona (bordes suaves según alfa de la máscara)
  const src = region.data;
  for (let i = 0; i < rw * rh; i++) {
    const a = Math.min(1, alpha[i] * 1.6);
    if (a <= 0) { result[i * 4] = src[i * 4]; result[i * 4 + 1] = src[i * 4 + 1]; result[i * 4 + 2] = src[i * 4 + 2]; continue; }
    for (let c = 0; c < 3; c++) result[i * 4 + c] = src[i * 4 + c] * (1 - a) + result[i * 4 + c] * a;
  }
  const out = canvas(W, H);
  const ox = out.getContext('2d');
  ox.drawImage(base, 0, 0);
  ox.putImageData(new ImageData(result, rw, rh), rx, ry);
  return out;
}
