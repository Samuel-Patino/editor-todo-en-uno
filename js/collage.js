// Collage: distribuciones, bordes, proporción, fondo y modo libre. Exporta a alta resolución.
import { h, toast, busy, slider, chips, swatches, canvas, canvasToBlob, saveBlob, loadImageFile, pickFiles, clamp, choose, tabsBar } from './core/ui.js';
import { icon } from './core/icons.js';
import { OverlayController, drawObj, newImage } from './core/overlay.js';

const g = (cols, rows) => { const r = []; for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) r.push([x / cols, y / rows, 1 / cols, 1 / rows]); return r; };
const LAYOUTS = {
  1: [[[0, 0, 1, 1]]],
  2: [g(2, 1), g(1, 2), [[0, 0, 0.62, 1], [0.62, 0, 0.38, 1]], [[0, 0, 1, 0.62], [0, 0.62, 1, 0.38]]],
  3: [g(3, 1), g(1, 3), [[0, 0, 0.6, 1], [0.6, 0, 0.4, 0.5], [0.6, 0.5, 0.4, 0.5]], [[0, 0, 1, 0.6], [0, 0.6, 0.5, 0.4], [0.5, 0.6, 0.5, 0.4]], [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 1, 0.5]]],
  4: [g(2, 2), [[0, 0, 1, 0.6], [0, 0.6, 1 / 3, 0.4], [1 / 3, 0.6, 1 / 3, 0.4], [2 / 3, 0.6, 1 / 3, 0.4]], [[0, 0, 0.6, 1], [0.6, 0, 0.4, 1 / 3], [0.6, 1 / 3, 0.4, 1 / 3], [0.6, 2 / 3, 0.4, 1 / 3]], g(4, 1), g(1, 4)],
  5: [[[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 1 / 3, 0.5], [1 / 3, 0.5, 1 / 3, 0.5], [2 / 3, 0.5, 1 / 3, 0.5]], [[0, 0, 0.6, 0.6], [0.6, 0, 0.4, 0.3], [0.6, 0.3, 0.4, 0.3], [0, 0.6, 0.5, 0.4], [0.5, 0.6, 0.5, 0.4]]],
  6: [g(2, 3), g(3, 2), [[0, 0, 2 / 3, 2 / 3], [2 / 3, 0, 1 / 3, 1 / 3], [2 / 3, 1 / 3, 1 / 3, 1 / 3], [0, 2 / 3, 1 / 3, 1 / 3], [1 / 3, 2 / 3, 1 / 3, 1 / 3], [2 / 3, 2 / 3, 1 / 3, 1 / 3]]],
  7: [[...g(3, 2).slice(0, 3).map(([x, y, w, hh]) => [x, y * 0.5, w, hh * 0.5]), [0, 1 / 3, 1, 1 / 3], ...g(3, 1).map(([x, , w]) => [x, 2 / 3, w, 1 / 3])]],
  8: [g(2, 4), g(4, 2)],
  9: [g(3, 3)],
};
const ASPECTS = [{ id: '1:1', label: '1:1' }, { id: '4:5', label: '4:5' }, { id: '9:16', label: '9:16' }, { id: '16:9', label: '16:9' }, { id: '3:4', label: '3:4' }, { id: '4:3', label: '4:3' }];

export class Collage {
  constructor(root, { onExit }) {
    this.root = root; this.onExit = onExit;
    this.cfg = { aspect: '1:1', layout: 0, gap: 0.012, radius: 0, color: '#ffffff', free: false };
    this.cells = []; this.free = []; this.sel = -1;
    this.root.append(h('div', { class: 'topbar' }, h('button', { class: 'tb-btn', onclick: () => this.exit() }, icon('back')), h('b', {}, 'Collage'), h('div', { class: 'grow' }),
      h('button', { class: 'btn-export', onclick: () => this.export() }, 'Exportar')));
    this.cv = h('canvas', { style: { position: 'absolute', touchAction: 'none' } });
    this.wrap = h('div', { class: 'stage-wrap checker' }, this.cv);
    this.panel = h('div', { class: 'panel' });
    this.root.append(this.wrap, h('div', { class: 'bottom' }, this.panel, this.tabs()));
    new ResizeObserver(() => this.layout()).observe(this.wrap);
    this.ov = new OverlayController({ getObjects: () => this.free, getSize: () => ({ W: this.W, H: this.H }), onChange: (k, o) => { if (k === 'delete') this.free = this.free.filter((x) => x !== o); this.render(); }, onSelect: () => this.render() });
    this.bindPointer();
  }
  tabs() {
    const bar = tabsBar([{ id: 'layout', label: 'Distribución', icon: 'grid' }, { id: 'border', label: 'Bordes', icon: 'frame' }, { id: 'ratio', label: 'Proporción', icon: 'aspect' }, { id: 'bg', label: 'Fondo', icon: 'bg' }, { id: 'free', label: 'Modo libre', icon: 'layers' }, { id: 'add', label: 'Añadir foto', icon: 'plus' }], (id) => this.openTab(id));
    this.bar = bar; return bar;
  }
  async load(files) {
    const b = busy('Cargando fotos…');
    try { this.images = []; for (const f of files.slice(0, 9)) this.images.push(await loadImageFile(f)); }
    finally { b.close(); }
    if (files.length > 9) toast('Máximo 9 fotos por collage');
    this.cfg.aspect = this.images.length === 1 ? '4:5' : '1:1';
    this.applyLayout(); this.openTab('layout');
  }
  applyLayout() {
    const n = this.images.length, L = LAYOUTS[Math.min(9, n)] || LAYOUTS[9];
    const rects = L[this.cfg.layout % L.length];
    this.cells = rects.map((r, i) => ({ rect: r, img: this.images[i % n], zoom: 1, px: 0.5, py: 0.5, flip: false }));
    this.free = this.images.map((img, i) => newImage(img, { x: 0.3 + (i % 3) * 0.2, y: 0.3 + Math.floor(i / 3) * 0.2, scale: 0.4, rot: (i % 2 ? 1 : -1) * 0.06 }));
    this.layout();
  }
  dims() { const [a, b] = this.cfg.aspect.split(':').map(Number); return a / b; }
  layout() {
    const ww = this.wrap.clientWidth, wh = this.wrap.clientHeight; if (!ww) return;
    const A = this.dims(); let w = ww - 24, hh = w / A; if (hh > wh - 24) { hh = wh - 24; w = hh * A; }
    Object.assign(this.cv.style, { width: w + 'px', height: hh + 'px', left: (ww - w) / 2 + 'px', top: (wh - hh) / 2 + 'px' });
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(hh * dpr); this.W = this.cv.width; this.H = this.cv.height;
    this.render();
  }
  cellBox(c, W, H) {
    const gp = this.cfg.gap * Math.min(W, H);
    const [x, y, w, hh] = c.rect;
    const x0 = x * W + (x === 0 ? gp : gp / 2), y0 = y * H + (y === 0 ? gp : gp / 2);
    const x1 = (x + w) * W - (x + w >= 0.999 ? gp : gp / 2), y1 = (y + hh) * H - (y + hh >= 0.999 ? gp : gp / 2);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  draw(ctx, W, H, ui) {
    ctx.fillStyle = this.cfg.color; ctx.fillRect(0, 0, W, H);
    if (this.cfg.free) { for (const o of this.free) { ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = Math.min(W, H) * 0.02; drawObj(ctx, o, W, H); ctx.restore(); } if (ui) this.ov.drawUI(ctx, ui); return; }
    this.cells.forEach((c, i) => {
      const b = this.cellBox(c, W, H), r = this.cfg.radius * Math.min(b.w, b.h) * 0.5;
      ctx.save(); ctx.beginPath(); ctx.roundRect ? ctx.roundRect(b.x, b.y, b.w, b.h, r) : ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
      const iw = c.img.width, ih = c.img.height, s = Math.max(b.w / iw, b.h / ih) * c.zoom;
      const dw = iw * s, dh = ih * s;
      const ox = b.x + (b.w - dw) * c.px, oy = b.y + (b.h - dh) * c.py;
      ctx.imageSmoothingQuality = 'high';
      if (c.flip) { ctx.translate(ox + dw, oy); ctx.scale(-1, 1); ctx.drawImage(c.img, 0, 0, dw, dh); } else ctx.drawImage(c.img, ox, oy, dw, dh);
      ctx.restore();
      if (ui && i === this.sel) { ctx.save(); ctx.strokeStyle = '#ff3d77'; ctx.lineWidth = 3 * ui; ctx.strokeRect(b.x + 1.5 * ui, b.y + 1.5 * ui, b.w - 3 * ui, b.h - 3 * ui); ctx.restore(); }
    });
  }
  render() { if (!this.W) return; this.draw(this.cv.getContext('2d'), this.W, this.H, this.W / this.cv.getBoundingClientRect().width); }
  bindPointer() {
    const pts = new Map(); let drag = null;
    const pos = (e) => { const r = this.cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * this.W, ((e.clientY - r.top) / r.height) * this.H, this.W / r.width]; };
    this.cv.addEventListener('pointerdown', (e) => {
      this.cv.setPointerCapture(e.pointerId); const [x, y, ui] = pos(e); pts.set(e.pointerId, [x, y]);
      if (this.cfg.free) { this.ov.down(x, y, e, null, ui); this.render(); return; }
      const i = this.cells.findIndex((c) => { const b = this.cellBox(c, this.W, this.H); return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h; });
      if (i < 0) return;
      if (this.sel !== i) { this.sel = i; this.openTab('cell'); }
      const c = this.cells[i];
      if (pts.size === 2) { const [a, b] = [...pts.values()]; drag = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]), z0: c.zoom, c }; }
      else drag = { x, y, px: c.px, py: c.py, c };
      this.render();
    });
    this.cv.addEventListener('pointermove', (e) => {
      const [x, y] = pos(e); if (pts.has(e.pointerId)) pts.set(e.pointerId, [x, y]);
      if (this.cfg.free) { this.ov.move(x, y, e); this.render(); return; }
      if (!drag) return;
      const c = drag.c, b = this.cellBox(c, this.W, this.H);
      if (drag.pinch && pts.size >= 2) { const [p, q] = [...pts.values()]; c.zoom = clamp(drag.z0 * Math.hypot(p[0] - q[0], p[1] - q[1]) / drag.pinch, 1, 5); }
      else if (!drag.pinch) {
        const s = Math.max(b.w / c.img.width, b.h / c.img.height) * c.zoom, dw = c.img.width * s - b.w, dh = c.img.height * s - b.h;
        c.px = dw > 0 ? clamp(drag.px - (x - drag.x) / dw, 0, 1) : 0.5; c.py = dh > 0 ? clamp(drag.py - (y - drag.y) / dh, 0, 1) : 0.5;
      }
      this.render();
    });
    const up = (e) => { pts.delete(e.pointerId); if (this.cfg.free) { const [x, y] = pos(e); this.ov.up(x, y, e); } if (!pts.size) drag = null; };
    this.cv.addEventListener('pointerup', up); this.cv.addEventListener('pointercancel', up);
    this.cv.addEventListener('wheel', (e) => { if (this.sel < 0 || this.cfg.free) return; e.preventDefault(); const c = this.cells[this.sel]; c.zoom = clamp(c.zoom * Math.exp(-e.deltaY * 0.002), 1, 5); this.render(); }, { passive: false });
  }
  openTab(id) {
    const P = this.panel; P.innerHTML = '';
    if (id === 'layout') {
      const n = Math.min(9, this.images.length), L = LAYOUTS[n] || LAYOUTS[9];
      const row = h('div', { class: 'tiles' });
      L.forEach((rects, k) => {
        const c = canvas(60, 60), x = c.getContext('2d'); x.fillStyle = '#333'; x.fillRect(0, 0, 60, 60); x.fillStyle = '#bbb';
        for (const [a, b, w, hh] of rects) x.fillRect(a * 60 + 2, b * 60 + 2, w * 60 - 4, hh * 60 - 4);
        row.append(h('button', { class: 'tile' + (k === this.cfg.layout ? ' on' : ''), onclick: () => { this.cfg.layout = k; this.cfg.free = false; this.applyLayout(); this.openTab('layout'); } }, h('div', { class: 'th' }, c)));
      });
      P.append(row, h('div', { class: 'hint' }, 'Toca una celda para seleccionarla; arrastra para encuadrar y pellizca para hacer zoom.'));
    }
    if (id === 'border') P.append(slider({ label: 'Separación', min: 0, max: 8, step: 0.1, value: this.cfg.gap * 100, def: 1.2, onInput: (v) => { this.cfg.gap = v / 100; this.render(); } }), slider({ label: 'Esquinas', min: 0, max: 100, value: this.cfg.radius * 100, def: 0, onInput: (v) => { this.cfg.radius = v / 100; this.render(); } }));
    if (id === 'ratio') P.append(chips(ASPECTS, this.cfg.aspect, (a) => { this.cfg.aspect = a; this.layout(); }));
    if (id === 'bg') P.append(swatches(['#ffffff', '#000000', '#f2f2f2', '#ffd6e0', '#cfe8ff', '#fff4c2', '#d8f5d0', '#2b2b2b', '#ff3d77', '#7a5cff'], this.cfg.color, (c) => { this.cfg.color = c || '#fff'; this.render(); }));
    if (id === 'free') { this.cfg.free = !this.cfg.free; this.render(); P.append(h('div', { class: 'hint' }, this.cfg.free ? 'Modo libre: mueve, gira y escala cada foto (dos dedos o el botón ⤡).' : 'Modo distribución.')); }
    if (id === 'add') { pickFiles({ accept: 'image/*', multiple: true }).then(async (fs) => { for (const f of fs) if (this.images.length < 9) this.images.push(await loadImageFile(f)); this.cfg.layout = 0; this.applyLayout(); this.openTab('layout'); }); }
    if (id === 'cell' && this.sel >= 0) {
      const c = this.cells[this.sel];
      P.append(h('div', { class: 'row' },
        h('button', { class: 'btn sm', onclick: async () => { const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return; c.img = await loadImageFile(f); c.zoom = 1; c.px = c.py = 0.5; this.render(); } }, 'Reemplazar'),
        h('button', { class: 'btn sm', onclick: () => { c.flip = !c.flip; this.render(); } }, '⇋ Voltear'),
        h('button', { class: 'btn sm', onclick: () => { const j = (this.sel + 1) % this.cells.length; [this.cells[this.sel].img, this.cells[j].img] = [this.cells[j].img, this.cells[this.sel].img]; this.render(); } }, '⇄ Intercambiar'),
        h('button', { class: 'btn sm', onclick: () => { c.zoom = 1; c.px = c.py = 0.5; this.render(); } }, 'Centrar')),
      slider({ label: 'Zoom', min: 100, max: 500, value: c.zoom * 100, def: 100, onInput: (v) => { c.zoom = v / 100; this.render(); } }));
    }
  }
  async export() {
    // tamaño: suficiente para mostrar cada foto a su resolución nativa (máx. 8192 px)
    const A = this.dims();
    let need = 0;
    for (const c of this.cells) { const [, , w, hh] = c.rect; need = Math.max(need, Math.min(c.img.width / w, (c.img.height / hh) * A) / c.zoom); }
    if (this.cfg.free) need = Math.max(...this.free.map((o) => (o.img.width / o.scale) * Math.max(1, A)));
    let maxW = Math.max(2048 * Math.min(1, A), need);
    if (Math.max(maxW, maxW / A) > 8192) maxW = A >= 1 ? 8192 : 8192 * A;
    maxW = Math.round(maxW);
    const fmt = await choose('Exportar collage', [{ id: 'png', label: `PNG sin pérdida (${maxW}×${Math.round(maxW / A)})`, desc: 'Máxima calidad' }, { id: 'jpg', label: 'JPEG 100%', desc: 'Archivo más ligero' }]);
    if (!fmt) return;
    const b = busy('Generando collage…');
    try {
      await new Promise((r) => setTimeout(r, 30));
      const W = maxW, H = Math.round(maxW / A), c = canvas(W, H);
      this.draw(c.getContext('2d'), W, H, 0);
      const blob = await canvasToBlob(c, fmt === 'png' ? 'image/png' : 'image/jpeg', 1);
      b.close(); await saveBlob(blob, `collage.${fmt}`); toast(`Collage ${W}×${H}`);
    } catch (e) { toast('Error: ' + e.message); } finally { b.close(); }
  }
  async exit() { const r = await choose('¿Salir del collage?', [{ id: 'exit', label: 'Salir' }, { id: 'stay', label: 'Seguir' }]); if (r === 'exit') this.onExit(); }
}
