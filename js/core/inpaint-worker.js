// Relleno inteligente (PatchMatch multiescala, estilo "Content-Aware Fill").
// Se ejecuta en un Worker para no congelar la interfaz.
const R = 3; // radio del parche (7x7)

self.onmessage = (e) => {
  const { w, h, rgba, mask } = e.data;
  try {
    const out = inpaint(rgba, mask, w, h, (p) => self.postMessage({ progress: p }));
    self.postMessage({ done: true, rgba: out }, [out.buffer]);
  } catch (err) { self.postMessage({ error: String(err && err.message || err) }); }
};

function inpaint(rgba, mask, w, h, prog) {
  // a float RGB
  const img = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { img[i * 3] = rgba[i * 4]; img[i * 3 + 1] = rgba[i * 4 + 1]; img[i * 3 + 2] = rgba[i * 4 + 2]; }
  const hole = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) hole[i] = mask[i] ? 1 : 0;
  // grosor máximo del agujero (distancia chamfer)
  const dt = distance(hole, w, h);
  let maxD = 0; for (let i = 0; i < dt.length; i++) if (dt[i] > maxD) maxD = dt[i];
  const nLevels = Math.max(1, Math.min(7, Math.ceil(Math.log2(Math.max(2, maxD / 2.5))) + 1));
  // pirámide
  const pyr = [{ w, h, img, hole }];
  for (let l = 1; l < nLevels; l++) {
    const p = pyr[l - 1]; if (p.w < 24 || p.h < 24) break;
    pyr.push(down(p));
  }
  let prev = null;
  const total = pyr.length;
  for (let l = pyr.length - 1; l >= 0; l--) {
    const L = pyr[l];
    if (!prev) fillDiffuse(L);
    else upsampleInto(prev, L);
    const iters = l === 0 ? 3 : l === pyr.length - 1 ? 7 : 5;
    prev = patchMatchLevel(L, prev, iters);
    prog((total - l) / total);
  }
  const res = new Uint8ClampedArray(w * h * 4);
  const fi = pyr[0].img;
  for (let i = 0; i < w * h; i++) { res[i * 4] = fi[i * 3]; res[i * 4 + 1] = fi[i * 3 + 1]; res[i * 4 + 2] = fi[i * 3 + 2]; res[i * 4 + 3] = rgba[i * 4 + 3]; }
  return res;
}

function distance(hole, w, h) {
  const d = new Float32Array(w * h);
  const INF = 1e9;
  for (let i = 0; i < w * h; i++) d[i] = hole[i] ? INF : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!d[i]) continue;
    if (x > 0) d[i] = Math.min(d[i], d[i - 1] + 1);
    if (y > 0) d[i] = Math.min(d[i], d[i - w] + 1);
    if (x > 0 && y > 0) d[i] = Math.min(d[i], d[i - w - 1] + 1.414);
    if (x < w - 1 && y > 0) d[i] = Math.min(d[i], d[i - w + 1] + 1.414);
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    if (x < w - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
    if (y < h - 1) d[i] = Math.min(d[i], d[i + w] + 1);
    if (x < w - 1 && y < h - 1) d[i] = Math.min(d[i], d[i + w + 1] + 1.414);
    if (x > 0 && y < h - 1) d[i] = Math.min(d[i], d[i + w - 1] + 1.414);
  }
  return d;
}

function down(p) {
  const w = Math.ceil(p.w / 2), h = Math.ceil(p.h / 2);
  const img = new Float32Array(w * h * 3), hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0, anyHole = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const sx = Math.min(p.w - 1, x * 2 + dx), sy = Math.min(p.h - 1, y * 2 + dy), si = sy * p.w + sx;
      if (p.hole[si]) { anyHole = 1; continue; }
      r += p.img[si * 3]; g += p.img[si * 3 + 1]; b += p.img[si * 3 + 2]; n++;
    }
    const i = y * w + x;
    hole[i] = anyHole;
    if (n) { img[i * 3] = r / n; img[i * 3 + 1] = g / n; img[i * 3 + 2] = b / n; }
  }
  return { w, h, img, hole };
}

function fillDiffuse(L) {
  const { w, h, img, hole } = L;
  const known = new Uint8Array(w * h);
  let remaining = 0;
  for (let i = 0; i < w * h; i++) { known[i] = hole[i] ? 0 : 1; if (hole[i]) remaining++; }
  let guard = 0;
  while (remaining > 0 && guard++ < 4000) {
    const next = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (known[i]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx; if (!known[j]) continue;
        r += img[j * 3]; g += img[j * 3 + 1]; b += img[j * 3 + 2]; n++;
      }
      if (n) next.push(i, r / n, g / n, b / n);
    }
    if (!next.length) break;
    for (let k = 0; k < next.length; k += 4) { const i = next[k]; img[i * 3] = next[k + 1]; img[i * 3 + 1] = next[k + 2]; img[i * 3 + 2] = next[k + 3]; known[i] = 1; remaining--; }
  }
}

function upsampleInto(prev, L) {
  const { w, h, img, hole } = L;
  const pw = prev.w, ph = prev.h, pi = prev.img;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!hole[i]) continue;
    const fx = Math.min(pw - 1.001, Math.max(0, (x + 0.5) / 2 - 0.5)), fy = Math.min(ph - 1.001, Math.max(0, (y + 0.5) / 2 - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
    for (let c = 0; c < 3; c++) {
      const a = pi[(y0 * pw + x0) * 3 + c], b = pi[(y0 * pw + x0 + 1) * 3 + c], cc = pi[((y0 + 1) * pw + x0) * 3 + c], d = pi[((y0 + 1) * pw + x0 + 1) * 3 + c];
      img[i * 3 + c] = (a * (1 - ax) + b * ax) * (1 - ay) + (cc * (1 - ax) + d * ax) * ay;
    }
  }
}

function patchMatchLevel(L, prev, iters) {
  const { w, h, img, hole } = L;
  // dilatar agujero por R → objetivos; fuentes válidas = fuera del dilatado y dentro de bordes
  const dil = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!hole[y * w + x]) continue;
    for (let dy = -R; dy <= R; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -R; dx <= R; dx++) { const xx = x + dx; if (xx >= 0 && xx < w) dil[yy * w + xx] = 1; } }
  }
  const valid = (x, y) => x >= R && y >= R && x < w - R && y < h - R && !dil[y * w + x];
  const targets = [];
  for (let i = 0; i < w * h; i++) if (dil[i]) targets.push(i);
  const validList = [];
  for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) if (!dil[y * w + x]) validList.push(y * w + x);
  if (!validList.length) return { w, h, img, nx: null, ny: null };
  const nx = new Int32Array(w * h), ny = new Int32Array(w * h), nd = new Float32Array(w * h).fill(Infinity);
  const dist = (px, py, qx, qy, best) => {
    let s = 0;
    for (let dy = -R; dy <= R; dy++) {
      const ay = py + dy; if (ay < 0 || ay >= h) continue;
      const by = qy + dy;
      for (let dx = -R; dx <= R; dx++) {
        const ax = px + dx; if (ax < 0 || ax >= w) continue;
        const a = (ay * w + ax) * 3, b = (by * w + qx + dx) * 3;
        const d0 = img[a] - img[b], d1 = img[a + 1] - img[b + 1], d2 = img[a + 2] - img[b + 2];
        s += d0 * d0 + d1 * d1 + d2 * d2;
      }
      if (s >= best) return s;
    }
    return s;
  };
  // inicialización
  for (const i of targets) {
    const x = i % w, y = (i / w) | 0;
    let qx, qy;
    if (prev && prev.nx) {
      const pxi = Math.min(prev.w - 1, x >> 1), pyi = Math.min(prev.h - 1, y >> 1), pj = pyi * prev.w + pxi;
      qx = prev.nx[pj] * 2 + (x & 1); qy = prev.ny[pj] * 2 + (y & 1);
      if (!valid(qx, qy)) { const r = validList[(Math.random() * validList.length) | 0]; qx = r % w; qy = (r / w) | 0; }
    } else { const r = validList[(Math.random() * validList.length) | 0]; qx = r % w; qy = (r / w) | 0; }
    nx[i] = qx; ny[i] = qy; nd[i] = dist(x, y, qx, qy, Infinity);
  }
  const maxR = Math.max(w, h);
  for (let it = 0; it < iters; it++) {
    // recalcular distancias con la imagen actual
    for (const i of targets) { const x = i % w, y = (i / w) | 0; nd[i] = dist(x, y, nx[i], ny[i], Infinity); }
    const fwd = it % 2 === 0;
    const n = targets.length;
    for (let k = 0; k < n; k++) {
      const i = targets[fwd ? k : n - 1 - k];
      const x = i % w, y = (i / w) | 0, s = fwd ? -1 : 1;
      // propagación
      for (const [ox, oy] of [[s, 0], [0, s]]) {
        const xx = x + ox, yy = y + oy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx; if (!dil[j]) continue;
        const qx = nx[j] - ox, qy = ny[j] - oy;
        if (!valid(qx, qy)) continue;
        const d = dist(x, y, qx, qy, nd[i]);
        if (d < nd[i]) { nd[i] = d; nx[i] = qx; ny[i] = qy; }
      }
      // búsqueda aleatoria
      for (let rad = maxR; rad >= 1; rad >>= 1) {
        const qx = Math.round(nx[i] + (Math.random() * 2 - 1) * rad), qy = Math.round(ny[i] + (Math.random() * 2 - 1) * rad);
        if (!valid(qx, qy)) continue;
        const d = dist(x, y, qx, qy, nd[i]);
        if (d < nd[i]) { nd[i] = d; nx[i] = qx; ny[i] = qy; }
      }
    }
    // votación ponderada
    const ds = []; for (let k = 0; k < targets.length; k += 7) ds.push(nd[targets[k]]);
    ds.sort((a, b) => a - b);
    const sig = Math.max(1, ds[Math.floor(ds.length * 0.75)] || 1);
    const acc = new Float32Array(w * h * 4);
    for (const i of targets) {
      const x = i % w, y = (i / w) | 0, wt = Math.exp(-nd[i] / (2 * sig)) + 1e-6;
      for (let dy = -R; dy <= R; dy++) {
        const ty = y + dy; if (ty < 0 || ty >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const tx = x + dx; if (tx < 0 || tx >= w) continue;
          const t = ty * w + tx; if (!hole[t]) continue;
          const sIdx = ((ny[i] + dy) * w + nx[i] + dx) * 3;
          acc[t * 4] += img[sIdx] * wt; acc[t * 4 + 1] += img[sIdx + 1] * wt; acc[t * 4 + 2] += img[sIdx + 2] * wt; acc[t * 4 + 3] += wt;
        }
      }
    }
    for (let t = 0; t < w * h; t++) {
      if (!hole[t] || !acc[t * 4 + 3]) continue;
      img[t * 3] = acc[t * 4] / acc[t * 4 + 3]; img[t * 3 + 1] = acc[t * 4 + 1] / acc[t * 4 + 3]; img[t * 3 + 2] = acc[t * 4 + 2] / acc[t * 4 + 3];
    }
  }
  return { w, h, img, nx, ny };
}
