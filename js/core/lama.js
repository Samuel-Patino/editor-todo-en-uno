// Borrado de objetos con LaMa (en el dispositivo). Sólo se reemplazan los píxeles marcados (con borde suave);
// el resto de la foto queda intacto a su resolución original.
//
// Memoria: en iPhone se usa la versión ligera (sólo CPU) y no se precarga. Si la página se cierra mientras
// LaMa trabaja (iOS la cierra cuando falta memoria), al volver se detecta y se baja un nivel:
// WebGPU → CPU → borrado rápido, para que no vuelva a pasar.
import { canvas } from './ui.js';

const N = 512;
const BUSY = 'eto.lamaBusy', BAD = 'eto.lamaBad';
export const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let lamaCrashed = false;
/** true si la página se cerró la última vez mientras LaMa trabajaba (sólo se informa una vez) */
export function takeCrash() { const c = lamaCrashed; lamaCrashed = false; return c; }
(() => {
  try {
    const busy = localStorage.getItem(BUSY);
    if (!busy) return;
    localStorage.removeItem(BUSY);
    markBad(busy);
    lamaCrashed = true;
    try { localStorage.setItem('eto.lamaLogCrash', localStorage.getItem('eto.lamaLog') || '[]'); } catch { /* */ }
  } catch { /* */ }
})();

function badModes() {
  try {
    const b = JSON.parse(localStorage.getItem(BAD) || 'null');
    if (!b || Date.now() - b.t > 3 * 864e5) return []; // se vuelve a intentar a los 3 días
    return b.modes || [];
  } catch { return []; }
}
function markBad(mode) {
  const modes = [...new Set([...badModes(), mode])];
  try { localStorage.setItem(BAD, JSON.stringify({ modes, t: Date.now() })); } catch { /* */ }
}

/** 'webgpu' | 'wasm' | 'off' (off = este dispositivo no puede con LaMa: usar el relleno rápido) */
export function lamaMode() {
  const bad = badModes();
  if (bad.includes('wasm')) return 'off';
  if (IOS || !('gpu' in navigator) || bad.includes('webgpu')) return 'wasm';
  return 'webgpu';
}

// registro para diagnóstico (se ve en diag.html); el de la sesión anterior se guarda aparte
const LOG = 'eto.lamaLog';
let logBuf = [];
try { const prev = localStorage.getItem(LOG); if (prev) localStorage.setItem(LOG + 'Prev', prev); localStorage.removeItem(LOG); } catch { /* */ }
export function lamaLog(msg) {
  logBuf.push(new Date().toTimeString().slice(0, 8) + ' ' + msg);
  if (logBuf.length > 80) logBuf.shift();
  try { localStorage.setItem(LOG, JSON.stringify(logBuf)); } catch { /* */ }
}

let worker = null, wmode = null, seq = 0;
const pending = new Map();
// vigilancia: si el worker no arranca o se queda parado, se cancela y se usa el borrado rápido
const wd = { alive: false, born: 0, phase: 'start', since: 0, last: 0, timer: 0 };
const LIMITS = { download: 40000, init: 150000, run: 240000 };

function setBusy() { try { if (pending.size) localStorage.setItem(BUSY, wmode); else localStorage.removeItem(BUSY); } catch { /* */ } }

function fail(msg, bad) {
  lamaLog('FALLO: ' + msg + (bad ? ' → se desactiva ' + wmode : ''));
  if (bad) markBad(wmode);
  const err = new Error(msg);
  for (const j of pending.values()) j.rej(err);
  pending.clear();
  freeLama();
}
function watch() {
  if (wd.timer) return;
  wd.timer = setInterval(() => {
    if (!pending.size) { clearInterval(wd.timer); wd.timer = 0; return; }
    const now = Date.now();
    if (!wd.alive && now - wd.born > 20000) return fail('la IA de borrado no arrancó en este navegador', true);
    if (wd.phase === 'download' && now - wd.last > LIMITS.download) return fail('la descarga se detuvo', false);
    if ((wd.phase === 'init' || wd.phase === 'start') && wd.alive && now - wd.since > LIMITS.init) return fail('tardó demasiado en prepararse', true);
    if (wd.phase === 'run' && now - wd.since > LIMITS.run) return fail('tardó demasiado en borrar', true);
  }, 2000);
}
function phase(p) { if (wd.phase !== p) { wd.phase = p; wd.since = Date.now(); lamaLog('fase: ' + p); } wd.last = Date.now(); }

function getWorker() {
  const mode = lamaMode();
  if (worker && wmode !== mode) freeLama();
  if (!worker) {
    wmode = mode;
    Object.assign(wd, { alive: false, born: Date.now(), phase: 'start', since: Date.now(), last: Date.now() });
    lamaLog('creando worker (' + mode + ') · ' + navigator.userAgent.replace('Mozilla/5.0 ', ''));
    worker = new Worker(new URL('./lama-worker.js?ep=' + mode, import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data;
      wd.last = Date.now();
      if (m.hello) { wd.alive = true; lamaLog('worker arrancó (' + m.hello + ', WebGPU en worker: ' + (m.gpu ? 'sí' : 'no') + ')'); return; }
      if (m.log) { lamaLog(m.log); return; }
      if (m.fatal) { fail('error interno: ' + m.fatal, true); return; }
      if (m.ready != null) { if (m.ready) phase('idle'); lamaLog(m.ready ? 'precargada (' + m.ep + ')' : 'precarga falló: ' + m.error); if (!m.ready && /memory|alloc|abort/i.test(m.error || '')) markBad(wmode); return; }
      if (m.stage) phase(m.stage);
      if (m.id == null) { for (const j of pending.values()) j.onStage && j.onStage(m); return; } // descarga / preparación
      const job = pending.get(m.id);
      if (!job) return;
      if (m.stage || m.progress != null) job.onStage && job.onStage({ ...m, ep: m.ep || wmode });
      if (m.done) { lamaLog('borrado OK en ' + Math.round((Date.now() - job.t0) / 100) / 10 + ' s (' + m.ep + ')'); phase('idle'); pending.delete(m.id); setBusy(); job.res(m); }
      if (m.error) { lamaLog('error: ' + m.error); pending.delete(m.id); if (/memory|alloc|abort/i.test(m.error)) markBad(wmode); setBusy(); job.rej(new Error(m.error)); }
    };
    worker.onerror = (e) => {
      e.preventDefault && e.preventDefault();
      fail('el worker falló: ' + (e.message || 'sin detalle'), true);
    };
    worker.onmessageerror = () => lamaLog('messageerror');
  }
  return worker;
}

function runLama(image, mask, onStage) {
  return new Promise((res, rej) => {
    const id = ++seq;
    const w = getWorker();
    pending.set(id, { res, rej, onStage, t0: Date.now() }); setBusy();
    if (wd.phase === 'idle') phase('run');
    lamaLog('trabajo ' + id + ' enviado');
    w.postMessage({ id, image, mask }, [image.buffer, mask.buffer]);
    watch();
  });
}

/** Cierra el worker y libera la memoria del modelo (iPhone: al salir de la herramienta) */
export function freeLama() {
  if (worker) { worker.terminate(); worker = null; }
  for (const j of pending.values()) j.rej(new Error('cancelado'));
  pending.clear(); setBusy();
}

/**
 * maskAt(w, h, rx, ry, k): canvas w×h con la máscara (alfa) del rectángulo (rx, ry) de la foto a escala k.
 * onStage(msg): progreso ({stage:'download', progress} | {stage:'init'} | {stage:'run'}).
 * Devuelve { rect, data: ImageData } de la zona modificada (o null si no hay máscara).
 */
export async function lamaInpaint(base, maskAt, onStage) {
  if (lamaMode() === 'off') { lamaLog('desactivada en este dispositivo: borrado rápido'); throw new Error('LaMa desactivada en este dispositivo'); }
  const W = base.width, H = base.height;
  // 1) caja del objeto a baja resolución
  const k0 = Math.min(1, 640 / Math.max(W, H)), sw = Math.max(1, Math.round(W * k0)), sh = Math.max(1, Math.round(H * k0));
  const sd = maskAt(sw, sh, 0, 0, k0).getContext('2d').getImageData(0, 0, sw, sh).data;
  let x0 = sw, y0 = sh, x1 = -1, y1 = -1;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (sd[(y * sw + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const bx = (x0 - 1) / k0, by = (y0 - 1) / k0, bw = (x1 - x0 + 3) / k0, bh = (y1 - y0 + 3) / k0;
  // 2) recorte cuadrado con contexto alrededor (LaMa trabaja a 512×512). Objetos pequeños: a resolución nativa.
  let side = Math.max(bw, bh) * 1.9 + 48;
  side = Math.max(side, Math.min(N, W, H));
  side = Math.min(side, Math.max(W, H));
  const cw = Math.round(Math.min(side, W)), ch = Math.round(Math.min(side, H));
  const cx = Math.round(Math.max(0, Math.min(W - cw, bx + bw / 2 - cw / 2))), cy = Math.round(Math.max(0, Math.min(H - ch, by + bh / 2 - ch / 2)));
  // 3) entrada 512×512 (máscara dibujada ya a escala pequeña: poca memoria)
  const ic = canvas(N, N), ix = ic.getContext('2d', { willReadFrequently: true });
  ix.imageSmoothingQuality = 'high'; ix.drawImage(base, cx, cy, cw, ch, 0, 0, N, N);
  const px = ix.getImageData(0, 0, N, N).data;
  const ks = N / Math.max(cw, ch);
  const holeS = maskAt(Math.max(1, Math.round(cw * ks)), Math.max(1, Math.round(ch * ks)), cx, cy, ks);
  const mc = canvas(N, N), mx = mc.getContext('2d', { willReadFrequently: true });
  mx.drawImage(holeS, 0, 0, N, N);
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
  // 5) pegar sólo dentro de la máscara (con borde suave), a resolución completa pero sólo en la caja del objeto
  const q = Math.max(1, Math.round(Math.max(cw, ch) / 160));
  const mg = q * 3 + 4;
  const X0 = Math.max(cx, Math.floor(bx - mg)), Y0 = Math.max(cy, Math.floor(by - mg));
  const X1 = Math.min(cx + cw, Math.ceil(bx + bw + mg)), Y1 = Math.min(cy + ch, Math.ceil(by + bh + mg));
  const pw = X1 - X0, ph = Y1 - Y0;
  if (pw <= 0 || ph <= 0) return null;
  const hole = maskAt(pw, ph, X0, Y0, 1);
  const soft = canvas(pw, ph), so = soft.getContext('2d');
  so.drawImage(hole, 0, 0);
  const tiny = canvas(Math.max(1, Math.round(pw / q)), Math.max(1, Math.round(ph / q))), tx = tiny.getContext('2d');
  tx.imageSmoothingQuality = 'high'; tx.drawImage(hole, 0, 0, tiny.width, tiny.height);
  so.imageSmoothingQuality = 'high'; so.drawImage(tiny, 0, 0, pw, ph);
  hole.width = hole.height = 0; tiny.width = tiny.height = 0;
  const res = canvas(pw, ph), rx = res.getContext('2d', { willReadFrequently: true });
  rx.drawImage(base, X0, Y0, pw, ph, 0, 0, pw, ph);
  const fill = canvas(pw, ph), fx = fill.getContext('2d');
  fx.imageSmoothingQuality = 'high'; fx.drawImage(oc, cx - X0, cy - Y0, cw, ch);
  fx.globalCompositeOperation = 'destination-in'; fx.drawImage(soft, 0, 0);
  rx.drawImage(fill, 0, 0);
  soft.width = soft.height = 0; fill.width = fill.height = 0;
  const data = rx.getImageData(0, 0, pw, ph);
  res.width = res.height = 0;
  return { rect: { x: X0, y: Y0, w: pw, h: ph }, data, ep: r.ep };
}

/** Descarga y prepara el modelo por adelantado (no en iPhone, para no gastar memoria antes de tiempo) */
export function preloadLama() {
  if (IOS || lamaMode() === 'off') return;
  try { getWorker().postMessage({ type: 'preload' }); } catch { /* */ }
}
