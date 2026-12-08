// Borrado de objetos con LaMa (en el dispositivo). Sólo se reemplazan los píxeles marcados (con borde suave);
// el resto de la foto queda intacto a su resolución original.
import { canvas } from './ui.js';

const N = 512;
let worker = null, seq = 0;
const pending = new Map();

function getWorker(onStage) {
  if (!worker) {
    worker = new Worker(new URL('./lama-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data, job = pending.get(m.id) || [...pending.values()][0];
      if (!job) return;
      if (m.stage || m.progress != null) job.onStage && job.onStage(m);
      if (m.done) { pending.delete(m.id); job.res(m); }
      if (m.error) { pending.delete(m.id); job.rej(new Error(m.error)); }
    };
    worker.onerror = (e) => { for (const j of pending.values()) j.rej(new Error(e.message || 'Error en la IA de borrado')); pending.clear(); worker.terminate(); worker = null; };
  }
  return worker;
}

function runLama(image, mask, onStage) {
  return new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej, onStage });
    getWorker().postMessage({ id, image, mask }, [image.buffer, mask.buffer]);
  });
}

/**
 * maskAt(w, h, rx, ry, k): canvas w×h con la máscara (alfa) del rectángulo (rx, ry) de la foto a escala k.
 * onStage(msg): progreso ({stage:'download', progress} | {stage:'init'} | {stage:'run'}).
 * Devuelve { rect, data: ImageData } de la zona modificada (o null si no hay máscara).
 */
export async function lamaInpaint(base, maskAt, onStage) {
  const W = base.width, H = base.height;
  // 1) caja del objeto a baja resolución
  const k0 = Math.min(1, 640 / Math.max(W, H)), sw = Math.max(1, Math.round(W * k0)), sh = Math.max(1, Math.round(H * k0));
  const sd = maskAt(sw, sh, 0, 0, k0).getContext('2d').getImageData(0, 0, sw, sh).data;
  let x0 = sw, y0 = sh, x1 = -1, y1 = -1;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (sd[(y * sw + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const bx = x0 / k0, by = y0 / k0, bw = (x1 - x0 + 1) / k0, bh = (y1 - y0 + 1) / k0;
  // 2) recorte cuadrado con contexto alrededor (LaMa trabaja a 512×512). Objetos pequeños: a resolución nativa.
  let side = Math.max(bw, bh) * 1.9 + 48;
  side = Math.max(side, Math.min(N, W, H));
  side = Math.min(side, Math.max(W, H));
  const cw = Math.round(Math.min(side, W)), ch = Math.round(Math.min(side, H));
  const cx = Math.round(Math.max(0, Math.min(W - cw, bx + bw / 2 - cw / 2))), cy = Math.round(Math.max(0, Math.min(H - ch, by + bh / 2 - ch / 2)));
  // 3) entrada 512×512
  const ic = canvas(N, N), ix = ic.getContext('2d', { willReadFrequently: true });
  ix.imageSmoothingQuality = 'high'; ix.drawImage(base, cx, cy, cw, ch, 0, 0, N, N);
  const px = ix.getImageData(0, 0, N, N).data;
  const hole = maskAt(cw, ch, cx, cy, 1);
  const mc = canvas(N, N), mx = mc.getContext('2d', { willReadFrequently: true });
  mx.drawImage(hole, 0, 0, N, N);
  const md = mx.getImageData(0, 0, N, N).data;
  const image = new Float32Array(3 * N * N), mask = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    image[i] = px[i * 4] / 255; image[i + N * N] = px[i * 4 + 1] / 255; image[i + 2 * N * N] = px[i * 4 + 2] / 255;
    mask[i] = md[i * 4 + 3] > 8 ? 1 : 0;
  }
  // 4) inferencia
  const r = await runLama(image, mask, onStage);
  const out = r.output, oc = canvas(N, N), ox = oc.getContext('2d'), od = ox.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    od.data[i * 4] = out[i]; od.data[i * 4 + 1] = out[i + N * N]; od.data[i * 4 + 2] = out[i + 2 * N * N]; od.data[i * 4 + 3] = 255;
  }
  ox.putImageData(od, 0, 0);
  // 5) pegar sólo dentro de la máscara (con borde suave), a la resolución del recorte
  const q = Math.max(1, Math.round(Math.max(cw, ch) / 160));
  const soft = canvas(cw, ch), so = soft.getContext('2d');
  so.drawImage(hole, 0, 0);
  const tiny = canvas(Math.max(1, Math.round(cw / q)), Math.max(1, Math.round(ch / q))), tx = tiny.getContext('2d');
  tx.imageSmoothingQuality = 'high'; tx.drawImage(hole, 0, 0, tiny.width, tiny.height);
  so.imageSmoothingQuality = 'high'; so.drawImage(tiny, 0, 0, cw, ch);
  const res = canvas(cw, ch), rx = res.getContext('2d', { willReadFrequently: true });
  rx.drawImage(base, cx, cy, cw, ch, 0, 0, cw, ch);
  const fill = canvas(cw, ch), fx = fill.getContext('2d');
  fx.imageSmoothingQuality = 'high'; fx.drawImage(oc, 0, 0, cw, ch);
  fx.globalCompositeOperation = 'destination-in'; fx.drawImage(soft, 0, 0);
  rx.drawImage(fill, 0, 0);
  return { rect: { x: cx, y: cy, w: cw, h: ch }, data: rx.getImageData(0, 0, cw, ch), ep: r.ep };
}

/** Descarga y prepara el modelo por adelantado (opcional) */
export function preloadLama() { try { getWorker().postMessage({ type: 'preload' }); } catch { /* */ } }
