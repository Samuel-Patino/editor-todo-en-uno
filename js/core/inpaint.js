import { canvas } from './ui.js';
import { IS_IOS, releaseCanvas } from './gl.js';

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

// Máximo de píxeles que se rellenan de una vez (el relleno de objetos grandes se calcula a menor
// resolución y se reescala; los píxeles que NO se borran nunca se tocan).
const LIMIT = IS_IOS ? 1.2e6 : 3.5e6;

/**
 * Rellena la zona marcada. maskAt(w, h, rx, ry, k) debe devolver un canvas w×h con la máscara (alfa) del
 * rectángulo de la imagen que empieza en (rx, ry) a escala k. Devuelve {rect, data: ImageData} sólo de esa zona.
 */
export async function inpaintMasked(base, maskAt, onProgress) {
  const W = base.width, H = base.height;
  // 1) caja de la máscara a baja resolución (barato)
  const ks = Math.min(1, 640 / Math.max(W, H));
  const sw = Math.max(1, Math.round(W * ks)), sh = Math.max(1, Math.round(H * ks));
  const small = maskAt(sw, sh, 0, 0, ks);
  const sd = small.getContext('2d').getImageData(0, 0, sw, sh).data;
  let x0 = sw, y0 = sh, x1 = -1, y1 = -1;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (sd[(y * sw + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  releaseCanvas(small);
  if (x1 < 0) return null;
  const bx0 = (x0 - 1) / ks, by0 = (y0 - 1) / ks, bx1 = (x1 + 2) / ks, by1 = (y1 + 2) / ks;
  const pad = Math.max(48, Math.round(Math.max(bx1 - bx0, by1 - by0) * 0.8));
  const rx = Math.max(0, Math.floor(bx0 - pad)), ry = Math.max(0, Math.floor(by0 - pad));
  const rw = Math.min(W, Math.ceil(bx1 + pad)) - rx, rh = Math.min(H, Math.ceil(by1 + pad)) - ry;
  // 2) zona de trabajo (reducida si es muy grande)
  const k = Math.min(1, Math.sqrt(LIMIT / (rw * rh)));
  const ww = Math.max(8, Math.round(rw * k)), wh = Math.max(8, Math.round(rh * k));
  const work = canvas(ww, wh), wx = work.getContext('2d');
  wx.imageSmoothingQuality = 'high';
  wx.drawImage(base, rx, ry, rw, rh, 0, 0, ww, wh);
  const wm = maskAt(ww, wh, rx, ry, k);
  const md = wm.getContext('2d').getImageData(0, 0, ww, wh).data;
  const m = new Uint8Array(ww * wh);
  for (let i = 0; i < ww * wh; i++) m[i] = md[i * 4 + 3] > 20 ? 1 : 0;
  releaseCanvas(wm);
  const filled = await inpaintData(ww, wh, wx.getImageData(0, 0, ww, wh).data, m, onProgress);
  wx.putImageData(new ImageData(filled, ww, wh), 0, 0);
  // 3) componer a resolución completa sólo dentro de la máscara
  const out = canvas(rw, rh), ox = out.getContext('2d');
  ox.drawImage(base, rx, ry, rw, rh, 0, 0, rw, rh);
  const fill = canvas(rw, rh), fx = fill.getContext('2d');
  fx.imageSmoothingQuality = 'high';
  fx.drawImage(work, 0, 0, rw, rh);
  releaseCanvas(work);
  if (k < 1) {
    // grano sutil para que el relleno ampliado no se vea liso
    const id = fx.getImageData(0, 0, rw, rh), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * 6; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    fx.putImageData(id, 0, 0);
  }
  const fm = maskAt(rw, rh, rx, ry, 1);
  fx.globalCompositeOperation = 'destination-in'; fx.drawImage(fm, 0, 0);
  releaseCanvas(fm);
  ox.drawImage(fill, 0, 0);
  releaseCanvas(fill);
  const data = ox.getImageData(0, 0, rw, rh);
  releaseCanvas(out);
  return { rect: { x: rx, y: ry, w: rw, h: rh }, data };
}

/** Versión simple: máscara en un canvas del mismo tamaño que base. Devuelve un canvas nuevo. */
export async function inpaintCanvas(base, maskCanvas, onProgress) {
  const res = await inpaintMasked(base, (w, h, rx, ry, k) => {
    const c = canvas(w, h), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(maskCanvas, rx, ry, w / k, h / k, 0, 0, w, h);
    return c;
  }, onProgress);
  if (!res) return null;
  const out = canvas(base.width, base.height), ox = out.getContext('2d');
  ox.drawImage(base, 0, 0);
  ox.putImageData(res.data, res.rect.x, res.rect.y);
  return out;
}
