// Selectivo: puntos de control. Cada punto ajusta (brillo, contraste, saturación…) sólo la zona que lo rodea,
// con tamaño regulable, varios puntos, se pueden mover y el efecto se ve en tiempo real.
import { h, toast, busy, canvas } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { renderFull, defaultAdj, addAdj, isAdjIdentity } from '../core/gl.js';

const PARAMS = [
  ['brightness', 'Brillo'], ['contrast', 'Contraste'], ['saturation', 'Saturación'], ['clarity', 'Estructura'],
  ['exposure', 'Exposición'], ['shadows', 'Sombras'], ['highlights', 'Luces'], ['temp', 'Temperatura'], ['tint', 'Tinte'], ['dehaze', 'Neblina'],
];
const LETTER = { brightness: 'B', contrast: 'C', saturation: 'S', clarity: 'E', exposure: 'X', shadows: 'Sm', highlights: 'L', temp: 'T', tint: 'Ti', dehaze: 'N' };

/** máscara radial suave (casi gaussiana) */
function radial(ctx, cx, cy, r) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.3, 'rgba(0,0,0,0.92)'); g.addColorStop(0.55, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.8, 'rgba(0,0,0,0.22)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  return g;
}
const adjOf = (pt) => addAdj(defaultAdj(), Object.fromEntries(Object.entries(pt.adj).map(([k, v]) => [k, v / 100])), 1);
const needMips = (pt) => !!(pt.adj.clarity || pt.adj.dehaze);

export const selectiveTool = {
  id: 'selective', label: 'Selectivo', icon: 'target',
  open(ed, panel) {
    this.ed = ed; this.pts = []; this.sel = null; this.paramIdx = 1; this.cache = new Map(); this.undoS = []; this.redoS = []; this.last = '[]';
    this.info = h('div', { class: 'hint' });
    this.row = h('div', { class: 'tabs subtools mini' });
    panel.append(this.row, this.info);
    const self = this;
    let drag = null;
    ed.pointerTool = {
      down(p) {
        const hit = self.hit(p);
        if (hit) { self.select(hit); drag = { pt: hit, ox: hit.x - p.nx, oy: hit.y - p.ny }; return; }
        if (p.nx < 0 || p.ny < 0 || p.nx > 1 || p.ny > 1) return;
        const pt = { x: p.nx, y: p.ny, r: self.sel ? self.sel.r : 0.18, adj: {} };
        self.pts.push(pt); self.paramIdx = Math.max(1, self.paramIdx); self.select(pt); drag = { pt, ox: 0, oy: 0 };
        self.update();
      },
      move(p) { if (!drag) return; drag.pt.x = Math.min(1, Math.max(0, p.nx + drag.ox)); drag.pt.y = Math.min(1, Math.max(0, p.ny + drag.oy)); self.preview(); },
      up() { drag = null; self.snap(); },
    };
    this.update();
  },
  close(ed) { ed.pointerTool = null; this.cache = new Map(); clearTimeout(this._st); },
  // deshacer/rehacer dentro de la herramienta (añadir, mover, borrar puntos y cambios de ajuste)
  snapLater() { clearTimeout(this._st); this._st = setTimeout(() => this.snap(), 450); },
  snap() {
    clearTimeout(this._st);
    const j = JSON.stringify(this.pts);
    if (j === this.last) return;
    this.undoS.push(this.last); this.redoS = []; this.last = j;
    this.ed.updateHistBtns();
  },
  load(j) {
    const sel = this.pts.indexOf(this.sel);
    this.pts = JSON.parse(j); this.last = j; this.cache = new Map();
    this.sel = this.pts[Math.min(sel, this.pts.length - 1)] || this.pts.at(-1) || null;
    this.update(); this.preview();
  },
  canUndoLocal() { return this.undoS?.length > 0; },
  canRedoLocal() { return this.redoS?.length > 0; },
  undoLocal() { this.snap(); if (!this.undoS.length) return false; this.redoS.push(this.last); this.load(this.undoS.pop()); return true; },
  redoLocal() { if (!this.redoS.length) return false; this.undoS.push(this.last); this.load(this.redoS.pop()); return true; },
  hit(p) {
    const ed = this.ed, ir = ed.geo.img;
    let best = null, bd = 26 * p.uiScale;
    for (const pt of this.pts) { const d = Math.hypot(ir.x + pt.x * ir.w - p.sx, ir.y + pt.y * ir.h - p.sy); if (d < bd) { bd = d; best = pt; } }
    return best;
  },
  select(pt) { this.sel = pt; this.update(); },
  update() {
    const ed = this.ed, pt = this.sel;
    this.row.innerHTML = '';
    const btn = (ic, label, fn, dis) => h('button', { class: 'tab', onclick: fn, disabled: !!dis, style: dis ? { opacity: 0.4 } : null }, icon(ic), h('span', {}, label));
    this.row.append(
      btn('plus', 'Añadir', () => { toast('Toca la imagen donde quieras el punto'); }),
      btn('copy', 'Duplicar', () => { const c = { ...pt, adj: { ...pt.adj }, x: Math.min(1, pt.x + 0.06), y: Math.min(1, pt.y + 0.06) }; this.pts.push(c); this.select(c); this.preview(); this.snap(); }, !pt),
      btn('trash', 'Borrar punto', () => { this.pts = this.pts.filter((x) => x !== pt); this.sel = this.pts.at(-1) || null; this.update(); this.preview(); this.snap(); }, !pt));
    this.info.textContent = !this.pts.length ? 'Toca la foto para poner un punto. Luego elige el ajuste (toca el nombre a la izquierda del slider) y cambia el tamaño de la zona con "Tamaño".'
      : `${this.pts.length} punto${this.pts.length > 1 ? 's' : ''} · arrastra un punto para moverlo, toca otro para editarlo o toca fuera para añadir uno nuevo.`;
    if (!pt) { ed.setActionSlider(null); ed.requestRender(); return; }
    const params = [
      { label: 'Tamaño', min: 3, max: 100, def: 18, get: () => { this.paramIdx = 0; return Math.round(pt.r * 100); }, set: (v) => { pt.r = v / 100; this._showMask = performance.now() + 700; this.preview(); this.snapLater(); } },
      ...PARAMS.map(([k, label], i) => ({ label, min: -100, max: 100, def: 0, get: () => { this.paramIdx = i + 1; return pt.adj[k] || 0; }, set: (v) => { pt.adj[k] = v; this.preview(); this.snapLater(); } })),
    ];
    ed.setActionSlider(params[Math.min(this.paramIdx, params.length - 1)], params);
    ed.requestRender();
  },
  /** imagen ajustada (vista previa) para un punto, en caché por valores de ajuste */
  adjusted(src, pt) {
    const key = JSON.stringify(pt.adj);
    let c = this.cache.get(pt);
    if (!c || c.key !== key || c.src !== src) { c = { key, src, img: renderFull(src, { adj: adjOf(pt), mips: needMips(pt) }) }; this.cache.set(pt, c); }
    return c.img;
  },
  preview() {
    cancelAnimationFrame(this._raf);
    this._raf = requestAnimationFrame(() => {
      const ed = this.ed, src = ed.basePrev, W = src.width, H = src.height, m = Math.min(W, H);
      const active = this.pts.filter((p) => !isAdjIdentity(adjOf(p)));
      if (!active.length) { ed.toolSrc = null; ed.toolSrcDirty = true; ed.requestRender(); return; }
      const out = this._out && this._out.width === W && this._out.height === H ? this._out : (this._out = canvas(W, H));
      const tmp = this._tmp && this._tmp.width === W && this._tmp.height === H ? this._tmp : (this._tmp = canvas(W, H));
      const o = out.getContext('2d'), t = tmp.getContext('2d');
      o.globalCompositeOperation = 'copy'; o.drawImage(src, 0, 0); o.globalCompositeOperation = 'source-over';
      for (const pt of active) {
        const cx = pt.x * W, cy = pt.y * H, r = pt.r * m;
        t.globalCompositeOperation = 'copy'; t.drawImage(this.adjusted(src, pt), 0, 0);
        t.globalCompositeOperation = 'destination-in'; t.fillStyle = radial(t, cx, cy, r); t.fillRect(0, 0, W, H);
        o.drawImage(tmp, 0, 0);
      }
      ed.toolSrc = out; ed.toolSrcDirty = true; ed.requestRender();
    });
  },
  drawUI(ed, ctx, ui) {
    const ir = ed.geo.img, m = Math.min(ir.w, ir.h);
    for (const pt of this.pts) {
      const x = ir.x + pt.x * ir.w, y = ir.y + pt.y * ir.h, on = pt === this.sel;
      if (on) {
        if (this._showMask > performance.now()) { ctx.fillStyle = 'rgba(255,61,119,.22)'; ctx.beginPath(); ctx.arc(x, y, pt.r * m, 0, 7); ctx.fill(); setTimeout(() => ed.requestRender(), 120); }
        ctx.save(); ctx.setLineDash([6 * ui, 5 * ui]); ctx.lineWidth = 1.5 * ui; ctx.strokeStyle = 'rgba(255,255,255,.85)';
        ctx.beginPath(); ctx.arc(x, y, pt.r * m, 0, 7); ctx.stroke(); ctx.restore();
      }
      ctx.beginPath(); ctx.arc(x, y, 13 * ui, 0, 7);
      ctx.fillStyle = on ? '#ff3d77' : 'rgba(20,20,26,.75)'; ctx.fill();
      ctx.lineWidth = 2 * ui; ctx.strokeStyle = '#fff'; ctx.stroke();
      const k = Object.keys(pt.adj).find((a) => pt.adj[a]);
      ctx.fillStyle = '#fff'; ctx.font = `700 ${11 * ui}px system-ui,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(k ? LETTER[k] || '•' : '+', x, y + 0.5 * ui);
    }
  },
  async apply(ed) {
    const active = this.pts.filter((p) => !isAdjIdentity(adjOf(p)));
    if (!active.length) return;
    const b = busy('Aplicando a resolución completa…');
    try {
      await new Promise((r) => setTimeout(r, 20));
      const W = ed.base.width, H = ed.base.height, m = Math.min(W, H);
      for (const pt of active) {
        const cx = pt.x * W, cy = pt.y * H, r = pt.r * m, pad = Math.ceil(r * 0.15);
        const x0 = Math.max(0, Math.floor(cx - r - pad)), y0 = Math.max(0, Math.floor(cy - r - pad));
        const x1 = Math.min(W, Math.ceil(cx + r + pad)), y1 = Math.min(H, Math.ceil(cy + r + pad));
        const w = x1 - x0, hh = y1 - y0; if (w < 2 || hh < 2) continue;
        const crop = canvas(w, hh); crop.getContext('2d').drawImage(ed.base, x0, y0, w, hh, 0, 0, w, hh);
        const adjd = renderFull(crop, { adj: adjOf(pt), mips: needMips(pt) });
        const t = canvas(w, hh), tx = t.getContext('2d');
        tx.drawImage(adjd, 0, 0); tx.globalCompositeOperation = 'destination-in'; tx.fillStyle = radial(tx, cx - x0, cy - y0, r); tx.fillRect(0, 0, w, hh);
        ed.toolPatch({ x: x0, y: y0, w, h: hh }, (ctx) => ctx.drawImage(t, x0, y0));
      }
    } finally { b.close(); }
  },
};
