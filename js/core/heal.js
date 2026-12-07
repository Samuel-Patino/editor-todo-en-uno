// "Curar" sutil: dentro de la zona del pincel detecta SÓLO la imperfección (granito, mancha, punto)
// comparándola con la piel de alrededor, y rellena únicamente esos píxeles con textura de piel real.
import { canvas } from './ui.js';
import { inpaintData } from './inpaint.js';

function boxBlur(src, w, h, r) {
  // desenfoque de caja con imagen integral
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += src[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/**
 * base: canvas a resolución completa. stroke: {pts:[[nx,ny]...], size (diámetro relativo al ancho)}.
 * strength 0..1. Devuelve {canvas, pixels} o null si no encontró nada que curar.
 */
export async function healBlemish(base, stroke, strength = 1, pass = 0) {
  const W = base.width, H = base.height;
  const r = Math.max(2, (stroke.size * W) / 2);
  const pts = stroke.pts.map(([x, y]) => [x * W, y * H]);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const pad = Math.ceil(r * 2.4) + 8;
  const rx = Math.max(0, Math.floor(x0 - pad)), ry = Math.max(0, Math.floor(y0 - pad));
  const rw = Math.min(W, Math.ceil(x1 + pad)) - rx, rh = Math.min(H, Math.ceil(y1 + pad)) - ry;
  if (rw < 4 || rh < 4) return null;
  const img = base.getContext('2d').getImageData(rx, ry, rw, rh);
  const d = img.data, n = rw * rh;

  // 1) zona cubierta por el pincel
  const inB = new Uint8Array(n);
  const stamp = (cx, cy) => {
    cx -= rx; cy -= ry;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(rh - 1, Math.ceil(cy + r)); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(rw - 1, Math.ceil(cx + r)); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) inB[y * rw + x] = 1;
  };
  stamp(...pts[0]);
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], L = Math.hypot(bx - ax, by - ay), st = Math.max(1, r * 0.3);
    for (let t = st; t <= L; t += st) stamp(ax + ((bx - ax) * t) / L, ay + ((by - ay) * t) / L);
    stamp(bx, by);
  }

  // 2) luminancia y rojez vs. su entorno
  const Lum = new Float32Array(n), Red = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const R = d[i * 4] / 255, G = d[i * 4 + 1] / 255, B = d[i * 4 + 2] / 255;
    Lum[i] = 0.299 * R + 0.587 * G + 0.114 * B; Red[i] = R - (G + B) / 2;
  }
  const br = Math.max(3, Math.round(r * 1.1));
  const Lb = boxBlur(Lum, rw, rh, br), Rb = boxBlur(Red, rw, rh, br);
  const dv = new Float32Array(n);
  for (let i = 0; i < n; i++) dv[i] = Math.max(Lb[i] - Lum[i], 0) + 0.55 * Math.max(Lum[i] - Lb[i], 0) + 0.9 * Math.max(Red[i] - Rb[i], 0);

  // 3) umbral robusto (mediana + MAD) dentro del pincel
  const vals = [];
  for (let i = 0; i < n; i++) if (inB[i]) vals.push(dv[i]);
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  const med = vals[vals.length >> 1];
  const dev = vals.map((v) => Math.abs(v - med)).sort((a, b) => a - b)[vals.length >> 1] * 1.4826 + 1e-4;
  const detect = (k) => {
    const thr = Math.max(med + k * dev, 0.022);
    const m = new Uint8Array(n); let c = 0;
    for (let i = 0; i < n; i++) if (inB[i] && dv[i] > thr) { m[i] = 1; c++; }
    // crecer por histéresis hacia los bordes de la imperfección
    for (let it = 0; it < 10 && c; it++) {
      const add = [];
      for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
        const i = y * rw + x; if (m[i] || !inB[i] || dv[i] < thr * 0.32) continue;
        if (m[i - 1] || m[i + 1] || m[i - rw] || m[i + rw]) add.push(i);
      }
      for (const i of add) m[i] = 1; c += add.length;
    }
    return { m, c };
  };
  let { m, c } = detect(3.2);
  if (!c && pass === 0) ({ m, c } = detect(2.0));
  if (!c) return null;

  // 4) quitar puntos sueltos (ruido de 1-2 px) y dilatar un poco para cubrir el borde
  const lab = new Int32Array(n), sizes = [0];
  for (let i = 0; i < n; i++) {
    if (!m[i] || lab[i]) continue;
    const id = sizes.length, stack = [i]; lab[i] = id; let s = 0;
    while (stack.length) { const j = stack.pop(); s++; const x = j % rw; for (const k of [j - 1, j + 1, j - rw, j + rw]) { if (k < 0 || k >= n || lab[k] || !m[k]) continue; if ((k === j - 1 && x === 0) || (k === j + 1 && x === rw - 1)) continue; lab[k] = id; stack.push(k); } }
    sizes.push(s);
  }
  const minArea = Math.max(3, Math.round(r * r * 0.004));
  for (let i = 0; i < n; i++) if (m[i] && sizes[lab[i]] < minArea) m[i] = 0;
  // dilatación según el tamaño de la imperfección (no del pincel): un punto pequeño sigue siendo pequeño
  let area = 0; for (let i = 0; i < n; i++) if (m[i]) area++;
  if (!area) return null;
  const dil = Math.max(2, Math.min(Math.round(r * 0.15), Math.round(Math.sqrt(area) * 0.3)));
  const hole = new Uint8Array(n); let count = 0;
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    if (!m[y * rw + x]) continue;
    for (let dy = -dil; dy <= dil; dy++) for (let dx = -dil; dx <= dil; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= rw || yy >= rh || dx * dx + dy * dy > dil * dil) continue;
      const k = yy * rw + xx; if (!hole[k]) { hole[k] = 1; count++; }
    }
  }
  if (!count) return null;

  // 5) rellenar sólo esos píxeles con textura de piel cercana
  const fill = await inpaintData(rw, rh, new Uint8ClampedArray(d), hole);
  // borde suave: alfa = máscara difuminada (núcleo opaco)
  const soft = boxBlur(Float32Array.from(hole), rw, rh, 1);
  const out = new Uint8ClampedArray(d);
  for (let i = 0; i < n; i++) {
    const a = Math.min(1, hole[i] ? Math.max(soft[i] * 1.5, 0.6) : soft[i]) * strength;
    if (a <= 0) continue;
    for (let ch = 0; ch < 3; ch++) out[i * 4 + ch] = d[i * 4 + ch] * (1 - a) + fill[i * 4 + ch] * a;
  }
  const res = canvas(W, H), x = res.getContext('2d');
  x.drawImage(base, 0, 0);
  x.putImageData(new ImageData(out, rw, rh), rx, ry);
  // segunda pasada para eliminar restos (halo) de la imperfección
  if (pass === 0) { const again = await healBlemish(res, stroke, strength, 1); if (again) return { canvas: again.canvas, pixels: count + again.pixels }; }
  return { canvas: res, pixels: count, box: { x: rx, y: ry, w: rw, h: rh } };
}
