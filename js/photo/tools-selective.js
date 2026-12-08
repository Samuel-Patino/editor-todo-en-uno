// Selectivo: puntos de control. Cada punto ajusta (brillo, contraste, saturación…) sólo la zona que lo rodea,
// con tamaño regulable, varios puntos, se pueden mover y el efecto se ve en tiempo real.
import { h, busy, canvas } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { renderFull, defaultAdj, addAdj, isAdjIdentity } from '../core/gl.js';

import { ADJ_ITEMS } from './tools-basic.js';

const PARAMS = ADJ_ITEMS.filter(([k]) => k !== 'vignette'); // [key, label, icon, min]
const LABEL = Object.fromEntries(PARAMS.map(([k, l]) => [k, l]));

/** máscara radial suave (casi gaussiana) */
function radial(ctx, cx, cy, r) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(0.3, 'rgba(0,0,0,0.92)'); g.addColorStop(0.55, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.8, 'rgba(0,0,0,0.22)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  return g;
}
const adjOf = (pt) => addAdj(defaultAdj(), Object.fromEntries(Object.entries(pt.adj).map(([k, v]) => [k, v / 100])), 1);
const needMips = (pt) => !!(pt.adj.clarity || pt.adj.dehaze || pt.adj.glow || pt.adj.denoise);

export const selectiveTool = {
  id: 'selective', label: 'Selectivo', icon: 'target',
  open(ed, panel) {
    this.ed = ed; this.pts = []; this.sel = null; this.param = this.param || 'brightness'; this.cache = new Map(); this.undoS = []; this.redoS = []; this.last = '[]';
    // fila de ajustes con icono (se desliza), igual que en Ajustar
    this.row = ed.iconRow([{ id: 'size', label: 'Tamaño', icon: 'target' }, ...PARAMS.map(([k, label, ic]) => ({ id: k, label, icon: ic }))], this.param, (k) => { this.param = k; this.update(); }, null, { repeat: true });
    panel.append(this.row);
    const self = this;
    let drag = null, press = null;
    ed.pointerTool = {
      down(p) {
        const hit = self.hit(p);
        self.closeMenu();
        if (hit) {
          self.select(hit); drag = { pt: hit, ox: hit.x - p.nx, oy: hit.y - p.ny, sx: p.sx, sy: p.sy, moved: false };
          // mantener presionado → menú Duplicar / Borrar
          clearTimeout(press); press = setTimeout(() => { if (drag && !drag.moved) { const pt = drag.pt; drag = null; self.menu(pt); } }, 480);
          return;
        }
        if (p.nx < 0 || p.ny < 0 || p.nx > 1 || p.ny > 1) return;
        const pt = { x: p.nx, y: p.ny, r: self.sel ? self.sel.r : 0.18, adj: {} };
        if (self.param === 'size') self.param = 'brightness';
        self.pts.push(pt); self.select(pt); drag = { pt, ox: 0, oy: 0, moved: true };
        self.row.setActive && self.row.setActive(self.param);
      },
      move(p) {
        if (!drag) return;
        if (!drag.moved) { if (Math.hypot(p.sx - drag.sx, p.sy - drag.sy) < 8 * p.uiScale) return; drag.moved = true; clearTimeout(press); }
        drag.pt.x = Math.min(1, Math.max(0, p.nx + drag.ox)); drag.pt.y = Math.min(1, Math.max(0, p.ny + drag.oy)); self.preview(); },
      up() { clearTimeout(press); drag = null; self.snap(); },
    };
    this.update();
  },
  close(ed) { ed.pointerTool = null; this.cache = new Map(); clearTimeout(this._st); this.closeMenu(); },
  /** menú flotante junto al punto (al mantenerlo presionado) */
  menu(pt) {
    const ed = this.ed, ir = ed.geo.img, r = ed.ovC.getBoundingClientRect();
    const X = r.left + ((ir.x + pt.x * ir.w) / ed.geo.SW) * r.width, Y = r.top + ((ir.y + pt.y * ir.h) / ed.geo.SH) * r.height;
    navigator.vibrate && navigator.vibrate(12);
    const act = (fn) => (e) => { e.stopPropagation(); this.closeMenu(); fn(); };
    const m = h('div', { class: 'pt-menu', style: { left: Math.max(8, Math.min(innerWidth - 188, X - 90)) + 'px', top: Math.max(8, Y - 64) + 'px' } },
      h('button', { onpointerdown: act(() => { const c = { ...pt, adj: { ...pt.adj }, x: Math.min(1, pt.x + 0.06), y: Math.min(1, pt.y + 0.06) }; this.pts.push(c); this.select(c); this.preview(); this.snap(); }) }, icon('copy'), 'Duplicar'),
      h('button', { onpointerdown: act(() => { this.pts = this.pts.filter((x) => x !== pt); this.sel = this.pts.at(-1) || null; this.update(); this.preview(); this.snap(); }) }, icon('trash'), 'Borrar'));
    document.body.append(m); this._menu = m;
    setTimeout(() => { this._menuOff = (e) => { if (!m.contains(e.target)) this.closeMenu(); }; document.addEventListener('pointerdown', this._menuOff, true); }, 0);
  },
  closeMenu() { if (this._menu) { this._menu.remove(); this._menu = null; } if (this._menuOff) { document.removeEventListener('pointerdown', this._menuOff, true); this._menuOff = null; } },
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
    const ed = this.ed, pt = this.sel, k = this.param;
    if (!pt) { ed.setActionSlider(null); ed.requestRender(); return; }
    if (k === 'size') ed.setActionSlider({ label: 'Tamaño', min: 3, max: 100, def: 18, get: () => Math.round(pt.r * 100), set: (v) => { pt.r = v / 100; this._showMask = performance.now() + 700; this.preview(); this.snapLater(); } });
    else {
      const it = PARAMS.find((x) => x[0] === k), min = it?.[3] ?? -100;
      ed.setActionSlider({ label: LABEL[k], min, max: 100, def: 0, get: () => pt.adj[k] || 0, set: (v) => { pt.adj[k] = v; this.preview(); this.snapLater(); } });
    }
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
      const LETTER = { [k]: (LABEL[k] || '•')[0] };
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
