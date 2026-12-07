// Retoques: remodelado facial (cara, ojos, nariz, cejas, boca, expresión, facelift), reshape (licuar),
// pinceles de piel (suavizar, corrector, curar, iluminar, mate, arrugas, ojeras, detalle, textura, dientes),
// maquillaje, ocultar cara, tono de piel, cuerpo manual y pincel de ajustes.
import { h, slider, chips, swatches, toast, busy, canvas, clamp, soonBox, SWATCHES } from '../core/ui.js';
import { sharedRenderer, renderFull, defaultAdj, addAdj, TILE_MAX, releaseCanvas } from '../core/gl.js';
import { DispField, faceOps, FACE_SLIDERS, faceFrame } from '../core/warp.js';
import { FACE } from '../core/ai.js';
import { newSticker } from '../core/overlay.js';
import { icon } from '../core/icons.js';

const raf = (fn) => { let p = 0; return () => { if (p) return; p = requestAnimationFrame(() => { p = 0; fn(); }); }; };
const avg = (pts, idx) => { let x = 0, y = 0; for (const i of idx) { x += pts[i][0]; y += pts[i][1]; } return [x / idx.length, y / idx.length]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function faceSelector(ed, faces, onChange) {
  if (faces.length < 2) return null;
  const items = [{ id: 'all', label: 'Todas las caras' }, ...faces.map((_, i) => ({ id: String(i), label: `Cara ${i + 1}` }))];
  return chips(items, 'all', onChange);
}

// ======================= Remodelado facial
function faceWarpTool(id, label, ic, groups, note) {
  return {
    id, label, icon: ic,
    async open(ed, panel) {
      const faces = await ed.getFaces();
      if (ed.tool !== this) return;
      if (!faces.length) { panel.append(h('div', { class: 'hint' }, 'No se detectó ninguna cara en la foto. Prueba con Reshape para deformar manualmente.')); return; }
      this.vals = {}; this.sel = 'all';
      const rebuild = raf(() => {
        const f = new DispField(ed.base.width, ed.base.height, 640);
        faces.forEach((fc, i) => { if (this.sel === 'all' || +this.sel === i) for (const op of faceOps(fc.pts, this.vals)) f.apply(op); });
        ed.disp = f; ed.requestRender();
      });
      const fs = faceSelector(ed, faces, (v) => { this.sel = v; rebuild(); });
      if (fs) panel.append(fs);
      const sliders = h('div');
      const renderG = (g) => {
        sliders.innerHTML = '';
        sliders.append(ed.paramChips(FACE_SLIDERS[g].map(([k, name]) => ({ label: name, min: -100, max: 100, def: 0, get: () => Math.round((this.vals[k] || 0) * 100), set: (v) => { this.vals[k] = v / 100; rebuild(); } })), 0, { chips: true }));
      };
      if (groups.length > 1) panel.append(chips(groups.map((g) => ({ id: g, label: { cara: 'Cara', ojos: 'Ojos', nariz: 'Nariz', cejas: 'Cejas', boca: 'Boca', expresion: 'Expresión', lift: 'Lifting' }[g] })), groups[0], renderG));
      panel.append(sliders);
      void note;
      renderG(groups[0]);
      ed.disp = new DispField(ed.base.width, ed.base.height, 64);
    },
    async apply(ed) {
      if (!ed.disp || ed.disp.isZero()) return;
      const b = busy('Aplicando a resolución completa…');
      try { await new Promise((r) => setTimeout(r, 20)); ed.setBase(renderFull(ed.base, { disp: true, dispField: ed.disp }), { noHistory: true }); }
      finally { b.close(); }
    },
  };
}

// ======================= Reshape (licuar manual)
function brushCursor(ed, ctx, ui, r) { ed.drawBrush(ctx, ui, r / ui); }
const reshapeTool = {
  id: 'reshape', label: 'Reshape', icon: 'reshape',
  open(ed, panel) {
    this.mode = 'push'; this.size = 60; this.str = 40;
    ed.disp = new DispField(ed.base.width, ed.base.height, 640);
    this.hist = [];
    panel.append(
      ed.iconRow([{ id: 'push', label: 'Empujar', icon: 'hand' }, { id: 'bloat', label: 'Agrandar', icon: 'bloat' }, { id: 'pinch', label: 'Reducir', icon: 'pinch' }, { id: 'twirl', label: 'Girar', icon: 'rotate' }, { id: 'restore', label: 'Restaurar', icon: 'undo' }], 'push', (m) => { this.mode = m; }),
      ed.paramChips([
        { label: 'Tamaño', min: 10, max: 250, def: 60, get: () => this.size, set: (v) => { this.size = v; ed.previewBrush(); } },
        { label: 'Fuerza', min: 5, max: 100, def: 40, get: () => this.str, set: (v) => { this.str = v; ed.previewBrush(); } },
      ]));
    this.redoH = [];
    const self = this;
    let last = null, timer = null;
    const rad = (p) => self.size * p.uiScale;
    const stamp = (p) => {
      const r = rad(p), k = self.str / 100;
      if (self.mode === 'bloat' || self.mode === 'pinch') ed.disp.apply({ type: 'S', c: [p.ix, p.iy], r, s: (self.mode === 'bloat' ? 0.035 : -0.035) * k });
      if (self.mode === 'twirl') ed.disp.apply({ type: 'R', c: [p.ix, p.iy], r, ang: 0.045 * k });
      if (self.mode === 'restore') restoreField(ed.disp, p.ix, p.iy, r, 0.25 * k);
      ed.requestRender();
    };
    ed.pointerTool = {
      down(p) { self.hist.push(ed.disp.data.slice()); self.redoH = []; if (self.hist.length > 25) self.hist.shift(); ed.updateHistBtns(); last = p; stamp(p); clearInterval(timer); timer = setInterval(() => last && self.mode !== 'push' && stamp(last), 60); },
      move(p) {
        if (!last) return;
        if (self.mode === 'push') {
          // fuerza proporcionada: el contenido sigue al dedo como mucho a ~55% (con Fuerza al máximo)
          const k = 0.08 + 0.47 * (self.str / 100);
          const v = [(p.ix - last.ix) * k, (p.iy - last.iy) * k]; const r = rad(p); const m = Math.hypot(...v);
          if (m > r * 0.15) { v[0] *= (r * 0.15) / m; v[1] *= (r * 0.15) / m; }
          ed.disp.apply({ type: 'T', c: [last.ix, last.iy], r, v });
        }
        last = p; if (self.mode !== 'push') stamp(p); ed.requestRender();
      },
      up() { last = null; clearInterval(timer); },
      cancel() { if (last) { const prev = self.hist.pop(); if (prev) ed.disp.data.set(prev); ed.requestRender(); } last = null; clearInterval(timer); },
    };
  },
  drawUI(ed, ctx, ui) { brushCursor(ed, ctx, ui, this.size * ui); },
  canUndoLocal() { return this.hist?.length > 0; },
  canRedoLocal() { return this.redoH?.length > 0; },
  undoLocal(ed) { const last = this.hist.pop(); if (!last) return false; this.redoH.push(ed.disp.data.slice()); ed.disp.data.set(last); ed.requestRender(); return true; },
  redoLocal(ed) { const nx = this.redoH.pop(); if (!nx) return false; this.hist.push(ed.disp.data.slice()); ed.disp.data.set(nx); ed.requestRender(); return true; },
  apply: faceWarpTool().apply,
  close() { },
};
function restoreField(f, cx, cy, r, k) {
  const gx = f.W / f.w, gy = f.H / f.h;
  for (let j = Math.max(0, Math.floor((cy - r) / gy)); j <= Math.min(f.h - 1, Math.ceil((cy + r) / gy)); j++)
    for (let i = Math.max(0, Math.floor((cx - r) / gx)); i <= Math.min(f.w - 1, Math.ceil((cx + r) / gx)); i++) {
      const d = Math.hypot((i + 0.5) * gx - cx, (j + 0.5) * gy - cy) / r; if (d >= 1) continue;
      const m = 1 - k * (1 - d * d); const q = (j * f.w + i) * 2; f.data[q] *= m; f.data[q + 1] *= m;
    }
}

// ======================= Efectos para pinceles
// c = {ref, full, frame}: tamaño de la imagen completa cuando src es sólo un bloque
const refOf = (s, c) => (c && c.ref) || Math.max(s.width, s.height);
function glAdjCanvas(src, adj, effect, c) { return renderFull(src, { adj: addAdj(defaultAdj(), adj, 1), effect, mips: true, frame0: c?.frame, full0: c?.full }); }
function bilateral(src, rel, range, passes = 1, c) {
  let out = src; const r = Math.max(1.5, refOf(src, c) * rel);
  for (let i = 0; i < passes; i++) { const n = sharedRenderer().filterCanvas(out, 'bilateral', r, range); if (out !== src) releaseCanvas(out); out = n; }
  return out;
}
function tintCanvas(src, color, bright = 0, cc) {
  const c = canvas(src.width, src.height), x = c.getContext('2d');
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'color'; x.globalAlpha = 0.55; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  x.globalAlpha = 1; x.globalCompositeOperation = 'destination-in'; x.drawImage(src, 0, 0);
  return bright ? glAdjCanvas(c, { exposure: bright * 0.4 }, null, cc) : c;
}
export const BRUSH_FX = {
  smooth: { label: 'Suavizar', make: (s, o, c) => bilateral(s, 0.006, 0.09, 2, c), skin: true },
  conceal: { label: 'Corrector', make: (s, o, c) => bilateral(s, 0.012, 0.16, 2, c) },
  heal: { label: 'Curar', heal: true },
  glow: { label: 'Iluminar', make: (s, o, c) => glAdjCanvas(s, { exposure: 0.12, glow: 0.45, highlights: 0.1 }, null, c) },
  matte: { label: 'Mate (quitar brillo)', make: (s, o, c) => glAdjCanvas(s, { highlights: -0.55, whites: -0.3, saturation: 0.05 }, null, c), skin: true },
  fade: { label: 'Fade', make: (s, o, c) => glAdjCanvas(s, { fade: 0.6, contrast: -0.3 }, null, c) },
  wrinkles: { label: 'Arrugas', make: (s, o, c) => bilateral(s, 0.005, 0.13, 3, c) },
  circles: { label: 'Ojeras', make: (s, o, c) => { const b = bilateral(s, 0.004, 0.12, 1, c); const r = glAdjCanvas(b, { exposure: 0.18, shadows: 0.45, saturation: -0.12, temp: 0.06 }, null, c); releaseCanvas(b); return r; } },
  detail: { label: 'Detalle', make: (s, o, c) => glAdjCanvas(s, { sharpen: 0.7, clarity: 0.3 }, null, c) },
  texture: { label: 'Textura', make: (s, o, c) => glAdjCanvas(s, { clarity: 0.7, sharpen: 0.35 }, null, c) },
  structure: { label: 'Estructura', make: (s, o, c) => glAdjCanvas(s, { clarity: 0.9, contrast: 0.15 }, null, c) },
  teeth: { label: 'Blanquear dientes', make: (s, o, c) => glAdjCanvas(s, { saturation: -0.55, exposure: 0.14, temp: -0.12, hsl: [[0, 0, 0], [0, -0.5, 0.3], [0, -0.7, 0.4], 0, 0, 0, 0, 0].map((x) => x || [0, 0, 0]) }, null, c) },
  lighten: { label: 'Aclarar', make: (s, o, c) => glAdjCanvas(s, { exposure: 0.35 }, null, c) },
  darken: { label: 'Oscurecer', make: (s, o, c) => glAdjCanvas(s, { exposure: -0.35 }, null, c) },
  saturate: { label: 'Saturar', make: (s, o, c) => glAdjCanvas(s, { saturation: 0.6 }, null, c) },
  desat: { label: 'Desaturar', make: (s, o, c) => glAdjCanvas(s, { saturation: -1 }, null, c) },
  blur: { label: 'Desenfocar', make: (s, o, c) => sharedRenderer().filterCanvas(s, 'gauss', Math.max(2, refOf(s, c) * 0.006)) },
  sharpen: { label: 'Nitidez', make: (s, o, c) => glAdjCanvas(s, { sharpen: 0.8 }, null, c) },
  mosaic: { label: 'Mosaico', make: (s, o, c) => glAdjCanvas(s, {}, { id: 4, amount: 0.35 }, c) },
  tone: { label: 'Tono', make: (s, o, c) => tintCanvas(s, o.color || '#e8b796', o.bright || 0, c), skin: true },
};

// ======================= Herramienta genérica de pincel (por capas: cada función guarda sus trazos)
const HINTS_SHOWN = new Set();
const FX_ICON = { smooth: 'drop', conceal: 'opacity', heal: 'heal', glow: 'sparkle', matte: 'skin', fade: 'haze', wrinkles: 'wrinkle', circles: 'eye', detail: 'sharp', texture: 'grain', structure: 'contrast', teeth: 'teeth', lighten: 'sun', darken: 'moon', saturate: 'drop', desat: 'contrast', blur: 'haze', sharpen: 'sharp', mosaic: 'mosaic', tone: 'skin' };
const FX_SHORT = { matte: 'Mate', teeth: 'Dientes' };

function brushTool(id, label, ic, fxIds, { autoSkin = false, hint, extra, ai = false } = {}) {
  return {
    id, label, icon: ic,
    async open(ed, panel) {
      this.fx = fxIds[0]; this.size = 40; this.erase = false; this.opts = { color: '#e8b796', bright: 0 };
      this.layers = {}; this.effCache = {}; this.healing = []; this.healCur = null; this.hist = []; this.redoH = [];
      this.below = null;
      ed.toolSrc = ed.basePrev;
      const showAI = ai || autoSkin;
      const items = fxIds.map((k) => ({ id: k, label: FX_SHORT[k] || BRUSH_FX[k].label, icon: FX_ICON[k] || 'brush' }));
      const eraserBtn = () => {
        const b = h('button', { class: 'tab eraser' + (this.erase ? ' on' : ''), title: 'Borrar sólo lo hecho con esta función', onclick: () => { this.erase = !this.erase; b.classList.toggle('on', this.erase); toast(this.erase ? 'Borrador: sólo borra lo de ' + (FX_SHORT[this.fx] || BRUSH_FX[this.fx].label) : 'Pincel', 1200); } }, icon('eraser'));
        return b;
      };
      const row = ed.iconRow(items, this.fx, (k) => { this.fx = k; this.erase = false; this.below = null; this.setParams(ed); this.refresh(ed); }, eraserBtn);
      if (showAI) row.prepend(h('button', { class: 'tab', title: 'Detectar piel con IA', onclick: () => this.auto(ed) }, icon('sparkle'), h('span', {}, 'IA')));
      panel.append(row);
      this.extraParams = [];
      if (extra) extra(this, ed, panel);
      this.setParams(ed);
      if (hint && !HINTS_SHOWN.has(id)) { HINTS_SHOWN.add(id); toast(hint, 2600); }
      const self = this;
      let cur = null;
      ed.pointerTool = {
        down(p) {
          const L = self.L(self.fx);
          cur = { erase: self.erase, size: (self.size * p.uiScale) / ed.base.width, hard: L.hard, pts: [[p.nx, p.ny]] };
          if (BRUSH_FX[self.fx].heal) { self.healCur = cur; return; }
          L.strokes.push(cur); self.hist.push({ type: 'stroke', fx: self.fx }); self.redoH = [];
          self.paintDab(ed, cur, 0); self.composite(ed); ed.updateHistBtns();
        },
        move(p) {
          if (!cur) return; cur.pts.push([p.nx, p.ny]);
          if (cur === self.healCur) return;
          self.paintDab(ed, cur, cur.pts.length - 1); self.composite(ed);
        },
        up() {
          if (!cur) return; const s = cur; cur = null;
          if (s === self.healCur) { self.healCur = null; if (s.erase) self.queueHealErase(ed, s); else self.queueHeal(ed, s); }
        },
        cancel() {
          if (cur && cur !== self.healCur) { self.L(self.fx).strokes.pop(); self.hist.pop(); self.L(self.fx).dirty = true; }
          self.healCur = null; cur = null; self.composite(ed);
        },
      };
      if (autoSkin && this.autoOnOpen !== false) await this.auto(ed);
      this.refresh(ed);
    },
    L(fx) { return (this.layers[fx] ||= { strokes: [], amount: BRUSH_FX[fx].heal ? 1 : 0.85, hard: 0.4, autoMask: null, mask: null, dirty: true }); },
    setParams(ed) {
      const fx = this.fx;
      ed.paramChips([
        { label: 'Tamaño', min: 4, max: 200, def: 40, get: () => this.size, set: (v) => { this.size = v; ed.previewBrush(); } },
        ...this.extraParams,
        { label: 'Intensidad', min: 0, max: 100, def: BRUSH_FX[fx].heal ? 100 : 85, get: () => Math.round(this.L(fx).amount * 100), set: (v) => { this.L(fx).amount = v / 100; this.composite(ed); } },
        { label: 'Dureza', min: 0, max: 100, def: 40, get: () => Math.round(this.L(fx).hard * 100), set: (v) => { this.L(fx).hard = v / 100; ed.previewBrush(); } },
      ]);
    },
    effect(ed, fx, src, full) {
      const k = fx + (full ? 'F' : 'P') + ed.srcVersion + JSON.stringify(this.opts);
      if (!full && this.effCache[k]) return this.effCache[k];
      const e = BRUSH_FX[fx].make(src, this.opts);
      if (!full) { for (const key of Object.keys(this.effCache)) if (key.startsWith(fx + 'P')) { releaseCanvas(this.effCache[key]); delete this.effCache[key]; } this.effCache[k] = e; }
      return e;
    },
    active() { return fxIds.filter((fx) => !BRUSH_FX[fx].heal && this.layers[fx] && (this.layers[fx].strokes.length || this.layers[fx].autoMask)); },
    maskOf(ed, fx) {
      const L = this.L(fx), W = ed.basePrev.width, H = ed.basePrev.height;
      if (!L.mask || L.mask.width !== W || L.mask.height !== H) { if (L.mask) releaseCanvas(L.mask); L.mask = canvas(W, H); L.dirty = true; }
      if (L.dirty) {
        const x = L.mask.getContext('2d');
        x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, W, H);
        if (L.autoMask) x.drawImage(L.autoMask, 0, 0, W, H);
        for (const s of L.strokes) for (let i = 0; i < s.pts.length; i++) drawStrokeSeg(x, s, i, W, H);
        L.dirty = false;
      }
      return L.mask;
    },
    paintDab(ed, s, i) { const m = this.maskOf(ed, this.fx); drawStrokeSeg(m.getContext('2d'), s, i, m.width, m.height); },
    refresh(ed) { this.below = null; this.composite(ed); },
    /** Vista previa: capas de las demás funciones (en caché) + la función actual */
    composite(ed) {
      const act = this.active();
      if (!this.below) {
        let out = ed.basePrev;
        for (const fx of act) if (fx !== this.fx) { const n = compositeMasked(out, this.effect(ed, fx, ed.basePrev, false), this.maskOf(ed, fx), this.L(fx).amount); if (out !== ed.basePrev) releaseCanvas(out); out = n; }
        this.below = out;
      }
      let out = this.below;
      if (act.includes(this.fx)) out = compositeMasked(this.below, this.effect(ed, this.fx, ed.basePrev, false), this.maskOf(ed, this.fx), this.L(this.fx).amount);
      if (ed.toolSrc && ed.toolSrc !== ed.basePrev && ed.toolSrc !== this.below && ed.toolSrc !== out) releaseCanvas(ed.toolSrc);
      ed.toolSrc = out; ed.toolSrcDirty = true; ed.requestRender();
    },
    async auto(ed) {
      if (BRUSH_FX[this.fx].heal) return toast('Elige otra función (p. ej. Suavizar) para usar la IA');
      try {
        const seg = await ed.getSegmentation();
        const { maskToCanvas } = await import('../core/ai.js');
        const m = new Float32Array(seg.faceSkin.length);
        for (let i = 0; i < m.length; i++) m[i] = Math.min(1, seg.faceSkin[i] + (this.fx === 'tone' ? seg.bodySkin[i] : 0));
        const L = this.L(this.fx);
        this.hist.push({ type: 'auto', fx: this.fx, prev: L.autoMask, prevAmount: L.amount }); this.redoH = [];
        L.autoMask = maskToCanvas({ w: seg.w, h: seg.h, data: m }, seg.w * 2, seg.h * 2, { threshold: 0.45, soft: 0.2 });
        if (!autoSkin) L.amount = Math.min(L.amount, 0.5);
        L.dirty = true; this.setParams(ed); this.composite(ed);
        toast('Piel detectada. Ajusta la intensidad o borra zonas con el borrador.', 2200);
      } catch (e) { console.error(e); toast('No se pudo usar la IA: ' + e.message, 4000); }
    },
    _queue(ed, s, job) {
      const W = ed.base.width, H = ed.base.height, g = ed.geo, c = s.pts[s.pts.length >> 1];
      const mark = { x: g.img.x + c[0] * W, y: g.img.y + c[1] * H, r: (s.size * W) / 2, pts: s.pts, erase: s.erase };
      this.healing.push(mark);
      const tick = setInterval(() => ed.requestRender(), 60);
      this._healQ = (this._healQ || Promise.resolve()).then(async () => {
        try { if (ed.tool === this) await job(); }
        catch (e) { console.error(e); toast('Error: ' + e.message); }
        finally { clearInterval(tick); this.healing = this.healing.filter((m) => m !== mark); ed.requestRender(); }
      });
    },
    queueHeal(ed, s) {
      this._queue(ed, s, async () => {
        const { healBlemish } = await import('../core/heal.js');
        const res = await healBlemish(ed.base, s, this.L('heal').amount);
        if (ed.tool !== this) return;
        if (!res) return toast('No se detectó ninguna imperfección en esa zona', 1600);
        ed.toolPatch(res.rect, (ctx) => ctx.putImageData(res.data, res.rect.x, res.rect.y), 'heal');
        this.hist.push({ type: 'patch' }); this.redoH = []; ed.updateHistBtns();
      });
    },
    /** Borrador de "Curar": devuelve los píxeles originales sólo donde se curó */
    queueHealErase(ed, s) {
      this._queue(ed, s, async () => {
        const W = ed.base.width, H = ed.base.height, r = (s.size * W) / 2 + 2;
        let x0 = W, y0 = H, x1 = 0, y1 = 0;
        for (const [x, y] of s.pts) { x0 = Math.min(x0, x * W - r); y0 = Math.min(y0, y * H - r); x1 = Math.max(x1, x * W + r); y1 = Math.max(y1, y * H + r); }
        const R = { x: Math.max(0, Math.floor(x0)), y: Math.max(0, Math.floor(y0)) }; R.w = Math.min(W, Math.ceil(x1)) - R.x; R.h = Math.min(H, Math.ceil(y1)) - R.y;
        const hit = (p) => p.r.x < R.x + R.w && p.r.x + p.r.w > R.x && p.r.y < R.y + R.h && p.r.y + p.r.h > R.y;
        const patches = ed.toolUndo.filter((e) => e.patch && e.patch.tag === 'heal' && hit(e.patch)).map((e) => e.patch);
        if (!patches.length) return toast('Aquí no hay nada curado', 1400);
        const tmp = canvas(R.w, R.h), t = tmp.getContext('2d');
        t.drawImage(ed.base, R.x, R.y, R.w, R.h, 0, 0, R.w, R.h);
        for (const p of patches.reverse()) t.putImageData(p.before, p.r.x - R.x, p.r.y - R.y);
        const m = canvas(R.w, R.h), mx = m.getContext('2d');
        mx.translate(-R.x, -R.y);
        for (let i = 0; i < s.pts.length; i++) drawStrokeSeg(mx, { ...s, erase: false, hard: 0.8 }, i, W, H);
        t.globalCompositeOperation = 'destination-in'; t.drawImage(m, 0, 0);
        ed.toolPatch(R, (ctx) => ctx.drawImage(tmp, R.x, R.y), 'healerase');
        releaseCanvas(m); releaseCanvas(tmp);
        this.hist.push({ type: 'patch' }); this.redoH = []; ed.updateHistBtns();
      });
    },
    canUndoLocal() { return this.hist?.length > 0; },
    canRedoLocal() { return this.redoH?.length > 0; },
    undoLocal(ed) {
      const e = this.hist.pop(); if (!e) return false;
      if (e.type === 'patch') { this.redoH.push(e); ed._toolStep(ed.toolUndo, ed.toolRedo); return true; }
      if (e.type === 'auto') { const L = this.L(e.fx); const cur = { type: 'auto', fx: e.fx, prev: L.autoMask, prevAmount: L.amount }; L.autoMask = e.prev; L.amount = e.prevAmount; L.dirty = true; this.redoH.push(cur); this.below = null; this.setParams(ed); this.composite(ed); return true; }
      const L = this.L(e.fx); e.s = L.strokes.pop(); L.dirty = true; this.redoH.push(e);
      if (e.fx !== this.fx) this.below = null;
      this.composite(ed); return true;
    },
    redoLocal(ed) {
      const e = this.redoH.pop(); if (!e) return false;
      if (e.type === 'patch') { this.hist.push(e); ed._toolStep(ed.toolRedo, ed.toolUndo); return true; }
      if (e.type === 'auto') { const L = this.L(e.fx); const cur = { type: 'auto', fx: e.fx, prev: L.autoMask, prevAmount: L.amount }; L.autoMask = e.prev; L.amount = e.prevAmount; L.dirty = true; this.hist.push(cur); this.below = null; this.setParams(ed); this.composite(ed); return true; }
      const L = this.L(e.fx); L.strokes.push(e.s); L.dirty = true; this.hist.push(e);
      if (e.fx !== this.fx) this.below = null;
      this.composite(ed); return true;
    },
    onBaseChange(ed) { for (const k of Object.keys(this.effCache)) releaseCanvas(this.effCache[k]); this.effCache = {}; for (const L of Object.values(this.layers)) L.dirty = true; this.refresh(ed); },
    drawUI(ed, ctx, ui) {
      const g = ed.geo, W = g.img.w, H = g.img.h;
      const paint = (pts, r, col) => { ctx.save(); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = r * 2; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(g.img.x + x * W, g.img.y + y * H) : ctx.moveTo(g.img.x + x * W, g.img.y + y * H))); if (pts.length === 1) { ctx.arc(g.img.x + pts[0][0] * W, g.img.y + pts[0][1] * H, r, 0, Math.PI * 2); ctx.fill(); } else ctx.stroke(); ctx.restore(); };
      if (this.healCur) paint(this.healCur.pts, (this.healCur.size * ed.base.width) / 2, this.healCur.erase ? 'rgba(255,255,255,.3)' : 'rgba(255,61,119,.3)');
      const t = performance.now() / 1000;
      for (const m of this.healing) paint(m.pts, m.r, `rgba(${m.erase ? '255,255,255' : '255,61,119'},${0.12 + 0.1 * Math.sin(t * 8)})`);
      brushCursor(ed, ctx, ui, (this.size * ui) / 2);
    },
    async apply(ed) {
      if (this._healQ) await this._healQ;
      const act = this.active();
      if (!act.length) return;
      const b = busy('Aplicando a resolución completa…');
      try {
        await new Promise((r) => setTimeout(r, 20));
        let out = ed.base;
        for (const fx of act) {
          const L = this.L(fx), fxDef = BRUSH_FX[fx], opts = this.opts;
          const n = tiledBrush(out, (tile, cc) => fxDef.make(tile, opts, cc), (mx, W, H) => {
            if (L.autoMask) mx.drawImage(L.autoMask, 0, 0, W, H);
            for (const s of L.strokes) for (let i = 0; i < s.pts.length; i++) drawStrokeSeg(mx, s, i, W, H);
          }, L.amount, L.strokes, !!L.autoMask);
          if (out !== ed.base) releaseCanvas(out);
          out = n;
        }
        ed.setBase(out, { noHistory: true });
      } finally { b.close(); }
    },
    close() { for (const k of Object.keys(this.effCache || {})) releaseCanvas(this.effCache[k]); this.effCache = {}; for (const L of Object.values(this.layers || {})) if (L.mask) releaseCanvas(L.mask); },
  };
}
function drawStrokeSeg(x, s, i, W, H) {
  const r = (s.size * W) / 2;
  x.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  const dab = (px, py) => {
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(Math.min(0.99, s.hard), 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
  };
  const p = s.pts[i];
  if (i === 0) return dab(p[0] * W, p[1] * H);
  const q = s.pts[i - 1];
  const dx = (p[0] - q[0]) * W, dy = (p[1] - q[1]) * H, d = Math.hypot(dx, dy), step = Math.max(1, r * 0.25);
  for (let t = step; t <= d; t += step) dab(q[0] * W + (dx * t) / d, q[1] * H + (dy * t) / d);
  x.globalCompositeOperation = 'source-over';
}
/**
 * Aplica un efecto con máscara a resolución completa por bloques (poca memoria).
 * make(tile, {ref, full, frame}) → canvas del efecto; paintMask(ctx, W, H) dibuja la máscara en coords completas.
 * Sólo se procesan los bloques que tocan los trazos (o todos si hay máscara automática).
 */
export function tiledBrush(base, make, paintMask, amount, strokes = [], all = true, paintBg = null) {
  const W = base.width, H = base.height, ref = Math.max(W, H);
  const out = canvas(W, H), ox = out.getContext('2d');
  if (paintBg) paintBg(ox, W, H); else ox.drawImage(base, 0, 0);
  const margin = Math.ceil(ref * 0.03) + 8, T = Math.max(512, Math.min(TILE_MAX, 4096) - 2 * margin);
  // zona afectada
  let bx0 = 0, by0 = 0, bx1 = W, by1 = H;
  if (!all) {
    bx0 = W; by0 = H; bx1 = 0; by1 = 0;
    for (const s of strokes) { const r = (s.size * W) / 2 + 2; for (const [x, y] of s.pts) { bx0 = Math.min(bx0, x * W - r); by0 = Math.min(by0, y * H - r); bx1 = Math.max(bx1, x * W + r); by1 = Math.max(by1, y * H + r); } }
    bx0 = Math.max(0, Math.floor(bx0)); by0 = Math.max(0, Math.floor(by0)); bx1 = Math.min(W, Math.ceil(bx1)); by1 = Math.min(H, Math.ceil(by1));
  }
  for (let y = by0; y < by1; y += T) for (let x = bx0; x < bx1; x += T) {
    const cw = Math.min(T, bx1 - x), ch = Math.min(T, by1 - y);
    const sx = Math.max(0, x - margin), sy = Math.max(0, y - margin);
    const tw = Math.min(W, x + cw + margin) - sx, th = Math.min(H, y + ch + margin) - sy;
    const tile = canvas(tw, th); tile.getContext('2d').drawImage(base, sx, sy, tw, th, 0, 0, tw, th);
    const eff = make(tile, { ref, full: [W, H], frame: [sx / W, sy / H, tw / W, th / H] });
    const m = canvas(cw, ch), mx = m.getContext('2d');
    mx.imageSmoothingQuality = 'high'; mx.translate(-x, -y); paintMask(mx, W, H);
    const ex = eff.getContext('2d');
    ex.globalCompositeOperation = 'destination-in'; ex.drawImage(m, x - sx, y - sy);
    ox.globalAlpha = amount;
    ox.drawImage(eff, x - sx, y - sy, cw, ch, x, y, cw, ch);
    ox.globalAlpha = 1;
    releaseCanvas(m); if (eff !== tile) releaseCanvas(eff); releaseCanvas(tile);
  }
  return out;
}
export function compositeMasked(base, eff, mask, amount) {
  const W = base.width, H = base.height;
  const tmp = canvas(W, H), t = tmp.getContext('2d');
  t.drawImage(eff, 0, 0, W, H);
  t.globalCompositeOperation = 'destination-in'; t.drawImage(mask, 0, 0, W, H);
  const out = canvas(W, H), o = out.getContext('2d');
  o.drawImage(base, 0, 0);
  o.globalAlpha = amount; o.drawImage(tmp, 0, 0);
  return out;
}

/** Suavizado automático de piel (para Retoque IA) */
export async function autoBeautyBase(ed, amount) {
  const seg = await ed.getSegmentation();
  const { maskToCanvas } = await import('../core/ai.js');
  const mask = maskToCanvas({ w: seg.w, h: seg.h, data: seg.faceSkin }, ed.base.width, ed.base.height, { threshold: 0.45, soft: 0.2 });
  const eff = BRUSH_FX.smooth.make(ed.base);
  return compositeMasked(ed.base, eff, mask, amount);
}

// ======================= Maquillaje
const MK = {
  lips: { label: 'Labial', colors: ['#c2185b', '#e53935', '#ad1457', '#d81b60', '#ff7043', '#8d3b48', '#b5651d', '#f48fb1', '#6a1b9a'] },
  blush: { label: 'Rubor', colors: ['#ff8a80', '#f06292', '#ffab91', '#e57373', '#ce93d8', '#ffccbc'] },
  shadow: { label: 'Sombras', colors: ['#8d6e63', '#6d4c41', '#ad1457', '#5e35b1', '#c49a6c', '#3e2723', '#00897b', '#d4a373'] },
  liner: { label: 'Delineador', colors: ['#000000', '#3e2723', '#1a237e', '#004d40'] },
  brows: { label: 'Cejas', colors: ['#3e2723', '#5d4037', '#212121', '#8d6e63', '#a1887f'] },
  contour: { label: 'Contorno', colors: ['#6d4c41', '#8d6e63', '#5d4037'] },
  highlight: { label: 'Iluminador', colors: ['#fff8e1', '#ffe0b2', '#f8bbd0', '#ffffff'] },
  iris: { label: 'Lentes de color', colors: ['#1e88e5', '#43a047', '#8d6e63', '#7e57c2', '#26c6da', '#9e9e9e'] },
};
function polyPath(x, pts, idx, s) { x.beginPath(); idx.forEach((i, k) => (k ? x.lineTo(pts[i][0] * s, pts[i][1] * s) : x.moveTo(pts[i][0] * s, pts[i][1] * s))); x.closePath(); }
function softFill(ctx, blur, color, alpha, comp, pathFn) {
  // relleno difuminado compatible con Safari (sin ctx.filter): sombra desplazada
  ctx.save();
  ctx.globalAlpha = alpha; ctx.globalCompositeOperation = comp;
  const off = ctx.canvas.width + ctx.canvas.height + 500;
  ctx.shadowColor = color; ctx.shadowBlur = blur; ctx.shadowOffsetX = off;
  ctx.translate(-off, 0); pathFn(); ctx.fillStyle = color; ctx.fill('evenodd');
  ctx.restore();
}
function drawMakeup(ctx, faces, s, mk) {
  for (const f of faces) {
    const P = f.pts, F = faceFrame(P);
    const fw = F.W * s;
    if (mk.lips?.amt) {
      const path = () => { polyPath(ctx, P, FACE.lipsOuter, s); const p2 = new Path2D(); void p2; FACE.lipsInner.forEach((i, k) => (k ? ctx.lineTo(P[i][0] * s, P[i][1] * s) : ctx.moveTo(P[i][0] * s, P[i][1] * s))); ctx.closePath(); };
      softFill(ctx, fw * 0.012, mk.lips.color, mk.lips.amt * 0.55, 'multiply', path);
      softFill(ctx, fw * 0.012, mk.lips.color, mk.lips.amt * 0.5, 'color', path);
    }
    if (mk.blush?.amt) for (const i of [50, 280]) {
      const c = [P[i][0] * s, P[i][1] * s], r = fw * 0.13;
      ctx.save(); const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r);
      g.addColorStop(0, mk.blush.color); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = mk.blush.amt * 0.45; ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c[0], c[1], r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    if (mk.shadow?.amt) for (const [lid, brow] of [[[33, 246, 161, 160, 159, 158, 157, 173, 133], [70, 63, 105, 66, 107]], [[263, 466, 388, 387, 386, 385, 384, 398, 362], [300, 293, 334, 296, 336]]]) {
      const path = () => {
        ctx.beginPath(); lid.forEach((i, k) => (k ? ctx.lineTo(P[i][0] * s, P[i][1] * s) : ctx.moveTo(P[i][0] * s, P[i][1] * s)));
        // borde superior: 55% del camino hacia la ceja
        for (let k = lid.length - 1; k >= 0; k--) { const a = P[lid[k]], b = P[brow[Math.round((k / (lid.length - 1)) * (brow.length - 1))]]; ctx.lineTo((a[0] + (b[0] - a[0]) * 0.55) * s, (a[1] + (b[1] - a[1]) * 0.55) * s); }
        ctx.closePath();
      };
      softFill(ctx, fw * 0.03, mk.shadow.color, mk.shadow.amt * 0.6, 'multiply', path);
    }
    if (mk.liner?.amt) for (const [lid, outer, dir] of [[[133, 173, 157, 158, 159, 160, 161, 246, 33], 33, -1], [[362, 398, 384, 385, 386, 387, 388, 466, 263], 263, 1]]) {
      ctx.save(); ctx.globalAlpha = mk.liner.amt * 0.85; ctx.strokeStyle = mk.liner.color; ctx.lineWidth = fw * 0.008; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.shadowColor = mk.liner.color; ctx.shadowBlur = fw * 0.004;
      ctx.beginPath(); lid.forEach((i, k) => (k ? ctx.lineTo(P[i][0] * s, P[i][1] * s) : ctx.moveTo(P[i][0] * s, P[i][1] * s)));
      const o = P[outer], ew = F.eyeDist * 0.25;
      ctx.lineTo((o[0] + dir * ew * F.ex[0] * 1 - F.ey[0] * ew * 0.35) * s, (o[1] + dir * ew * F.ex[1] - F.ey[1] * ew * 0.35) * s);
      ctx.stroke(); ctx.restore();
    }
    if (mk.brows?.amt) for (const idx of [FACE.browL, FACE.browR]) softFill(ctx, fw * 0.008, mk.brows.color, mk.brows.amt * 0.55, 'multiply', () => polyPath(ctx, P, idx, s));
    if (mk.contour?.amt) for (const [a, b] of [[123, 172], [352, 397]]) {
      const c = [((P[a][0] + P[b][0]) / 2) * s, ((P[a][1] + P[b][1]) / 2) * s], r = fw * 0.12;
      ctx.save(); const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r); g.addColorStop(0, mk.contour.color); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = mk.contour.amt * 0.4; ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = g; ctx.fillRect(c[0] - r, c[1] - r, r * 2, r * 2); ctx.restore();
    }
    if (mk.highlight?.amt) for (const [i, rr] of [[116, 0.07], [345, 0.07], [6, 0.05], [4, 0.035], [152, 0.05]]) {
      const c = [P[i][0] * s, P[i][1] * s], r = fw * rr;
      ctx.save(); const g = ctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], r); g.addColorStop(0, mk.highlight.color); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = mk.highlight.amt * 0.45; ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = g; ctx.fillRect(c[0] - r, c[1] - r, r * 2, r * 2); ctx.restore();
    }
    if (mk.iris?.amt && P[468]) for (const [ci, ring, eye] of [[468, 469, FACE.eyeL], [473, 474, FACE.eyeR]]) {
      const c = P[ci], r = dist(P[ci], P[ring]) * s * 1.05;
      ctx.save(); polyPath(ctx, P, eye, s); ctx.clip();
      ctx.globalAlpha = mk.iris.amt * 0.6; ctx.globalCompositeOperation = 'color'; ctx.fillStyle = mk.iris.color;
      ctx.beginPath(); ctx.arc(c[0] * s, c[1] * s, r, 0, Math.PI * 2); ctx.arc(c[0] * s, c[1] * s, r * 0.35, 0, Math.PI * 2, true); ctx.fill();
      ctx.restore();
    }
  }
}
const makeupTool = {
  id: 'makeup', label: 'Maquillaje', icon: 'makeup',
  async open(ed, panel) {
    const faces = await ed.getFaces(); if (ed.tool !== this) return;
    if (!faces.length) return panel.append(h('div', { class: 'hint' }, 'No se detectó ninguna cara.'));
    this.faces = faces; this.mk = {};
    let cat = 'lips';
    const box = h('div');
    const upd = raf(() => { const c = canvas(ed.basePrev.width, ed.basePrev.height); const x = c.getContext('2d'); x.drawImage(ed.basePrev, 0, 0); drawMakeup(x, this.faces, ed.prevScale, this.mk); ed.toolSrc = c; ed.toolSrcDirty = true; ed.requestRender(); });
    const render = () => {
      box.innerHTML = '';
      const cur = this.mk[cat] || { color: MK[cat].colors[0], amt: 0 };
      box.append(swatches(MK[cat].colors, cur.amt ? cur.color : null, (c) => { this.mk[cat] = { color: c || cur.color, amt: c ? (this.mk[cat]?.amt || 0.6) : 0 }; render(); upd(); }, { allowNone: true }));
      ed.setActionSlider({ label: MK[cat].label, min: 0, max: 100, def: 0, get: () => Math.round((this.mk[cat]?.amt || 0) * 100), set: (v) => { this.mk[cat] = { color: this.mk[cat]?.color || MK[cat].colors[0], amt: v / 100 }; upd(); } });
    };
    panel.append(chips(Object.entries(MK).map(([id, v]) => ({ id, label: v.label })), cat, (c) => { cat = c; render(); }), box);
    render();
  },
  async apply(ed) {
    if (!this.mk || !Object.values(this.mk).some((v) => v.amt)) return;
    const c = canvas(ed.base.width, ed.base.height), x = c.getContext('2d');
    x.drawImage(ed.base, 0, 0); drawMakeup(x, this.faces, 1, this.mk);
    ed.setBase(c, { noHistory: true });
  },
};

// ======================= Ocultar cara
const hideFaceTool = {
  id: 'hideface', label: 'Ocultar cara', icon: 'hide',
  async open(ed, panel) {
    const faces = await ed.getFaces(); if (ed.tool !== this) return;
    if (!faces.length) return panel.append(h('div', { class: 'hint' }, 'No se detectó ninguna cara.'));
    this.faces = faces; this.mode = 'mosaic'; this.emoji = '😎'; this.sel = new Set(faces.map((_, i) => i));
    const upd = () => this.preview(ed);
    panel.append(chips([{ id: 'mosaic', label: 'Mosaico' }, { id: 'blur', label: 'Desenfoque' }, { id: 'bar', label: 'Barra ojos' }, { id: 'emoji', label: 'Emoji' }], 'mosaic', (m) => { this.mode = m; upd(); }));
    if (faces.length > 1) {
      const row = h('div', { class: 'row' });
      faces.forEach((_, i) => { const b = h('button', { class: 'chip on', onclick: () => { this.sel.has(i) ? this.sel.delete(i) : this.sel.add(i); b.classList.toggle('on'); upd(); } }, `Cara ${i + 1}`); row.append(b); });
      panel.append(row);
    }
    const em = h('div', { class: 'hscroll' });
    for (const e of ['😎', '😀', '🙈', '🐱', '🐶', '👽', '🤖', '💀', '🌸', '⭐', '❤️', '🎃']) em.append(h('button', { class: 'chip', style: { fontSize: '20px' }, onclick: () => { this.emoji = e; this.mode = 'emoji'; upd(); } }, e));
    panel.append(em);
    upd();
  },
  maskFor(W, H, s, kind) {
    const m = canvas(W, H);
    this.paintFaces(m.getContext('2d'), s, kind, '#fff');
    return m;
  },
  paintFaces(x, s, kind, color) {
    this.faces.forEach((f, i) => {
      if (!this.sel.has(i)) return;
      x.fillStyle = color;
      if (kind === 'bar') {
        const F = faceFrame(f.pts); const c = [(F.eL[0] + F.eR[0]) / 2 * s, (F.eL[1] + F.eR[1]) / 2 * s];
        x.save(); x.translate(c[0], c[1]); x.rotate(F.axis); x.fillRect(-F.eyeDist * 1.1 * s, -F.eyeDist * 0.22 * s, F.eyeDist * 2.2 * s, F.eyeDist * 0.44 * s); x.restore();
      } else {
        const F = faceFrame(f.pts), c = avg(f.pts, [234, 454, 10, 152]);
        x.save(); x.translate(c[0] * s, c[1] * s); x.rotate(F.axis); x.beginPath(); x.ellipse(0, 0, F.W * 0.62 * s, F.H * 0.68 * s, 0, 0, Math.PI * 2); x.fill(); x.restore();
      }
    });
  },
  build(src, s) {
    const W = src.width, H = src.height;
    if (this.mode === 'bar') { const c = canvas(W, H), x = c.getContext('2d'); x.drawImage(src, 0, 0); x.drawImage(blackOn(this.maskFor(W, H, s, 'bar')), 0, 0); return c; }
    const eff = this.mode === 'blur' ? sharedRenderer().filterCanvas(src, 'gauss', Math.max(W, H) * 0.02) : glAdjCanvas(src, {}, { id: 4, amount: 0.45 });
    return compositeMasked(src, eff, this.maskFor(W, H, s), 1);
  },
  preview(ed) {
    if (this.mode === 'emoji') { ed.toolSrc = ed.basePrev; ed.toolSrcDirty = true; ed.requestRender(); return; }
    ed.toolSrc = this.build(ed.basePrev, ed.prevScale); ed.toolSrcDirty = true; ed.requestRender();
  },
  drawUI(ed, ctx) {
    if (this.mode !== 'emoji') return;
    for (const o of this.emojiObjs(ed)) { ctx.save(); ctx.font = `${o.px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji"`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(this.emoji, o.cx, o.cy); ctx.restore(); }
  },
  emojiObjs(ed) {
    const g = ed.geo;
    return this.faces.filter((_, i) => this.sel.has(i)).map((f) => { const c = avg(f.pts, [234, 454, 10, 152]); const F = faceFrame(f.pts); return { cx: g.img.x + c[0], cy: g.img.y + c[1], px: Math.max(F.W, F.H) * 1.15, rot: F.axis }; });
  },
  async apply(ed) {
    if (this.mode === 'emoji') {
      const g = ed.geo, M = Math.min(g.SW, g.SH);
      for (const o of this.emojiObjs(ed)) ed.state.overlays.push(newSticker(this.emoji, { x: o.cx / g.SW, y: o.cy / g.SH, scale: (o.px / 0.86) / M, rot: o.rot }));
      return;
    }
    const W = ed.base.width, H = ed.base.height;
    if (this.mode === 'bar') { const c = canvas(W, H), x = c.getContext('2d'); x.drawImage(ed.base, 0, 0); this.paintFaces(x, 1, 'bar', '#000'); ed.setBase(c, { noHistory: true }); return; }
    const blur = this.mode === 'blur';
    ed.setBase(tiledBrush(ed.base, (t, cc) => (blur ? sharedRenderer().filterCanvas(t, 'gauss', cc.ref * 0.02) : glAdjCanvas(t, {}, { id: 4, amount: 0.45 }, cc)),
      (mx) => this.paintFaces(mx, 1, 'face', '#fff'), 1), { noHistory: true });
  },
};
function blackOn(mask) { const c = canvas(mask.width, mask.height), x = c.getContext('2d'); x.drawImage(mask, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); return c; }

// ======================= Cuerpo manual
const bodyTool = {
  id: 'body', label: 'Cuerpo manual', icon: 'body',
  open(ed, panel) {
    this.mode = 'legs'; this.y1 = 0.55; this.y2 = 0.95; this.stretch = 0; this.slimC = null; this.slim = 0; this.slimR = 0.18;
    const box = h('div');
    const render = () => {
      box.innerHTML = '';
      if (this.mode === 'legs') {
        box.append(h('div', { class: 'hint' }, 'Mueve las dos líneas para marcar la zona. Sólo se re-escala esa franja.'));
        ed.setActionSlider({ label: 'Alargar', min: 0, max: 40, def: 0, fmt: (v) => v + '%', get: () => Math.round(this.stretch * 100), set: (v) => { this.stretch = v / 100; this.preview(ed); } });
      } else box.append(ed.paramChips([
        { label: 'Adelgazar', min: -100, max: 100, def: 0, get: () => Math.round(this.slim * 100), set: (v) => { this.slim = v / 100; this.preview(ed); } },
        { label: 'Tamaño zona', min: 5, max: 50, def: 18, get: () => Math.round(this.slimR * 100), set: (v) => { this.slimR = v / 100; this.preview(ed); } },
      ]), h('div', { class: 'hint' }, 'Toca el centro de la zona (cintura, brazo, pierna).'));
    };
    panel.append(ed.iconRow([{ id: 'legs', label: 'Alargar', icon: 'lift' }, { id: 'slim', label: 'Adelgazar', icon: 'pinch' }], 'legs', (m) => { this.mode = m; render(); this.preview(ed); }), box);
    render();
    const self = this; let drag = null;
    ed.pointerTool = {
      down(p) {
        if (self.mode === 'slim') { self.slimC = [p.nx, p.ny]; self.preview(ed); return; }
        const d1 = Math.abs(p.ny - self.y1), d2 = Math.abs(p.ny - self.y2);
        drag = d1 < d2 ? 'y1' : 'y2'; self[drag] = clamp(p.ny, 0, 1);
      },
      move(p) { if (drag) { self[drag] = clamp(p.ny, 0, 1); if (self.y1 > self.y2) [self.y1, self.y2] = [self.y2, self.y1]; } },
      up() { if (drag) self.preview(ed); drag = null; },
    };
    this.preview(ed);
  },
  stretched(src) {
    const H = src.height, W = src.width, a = Math.round(this.y1 * H), b = Math.round(this.y2 * H);
    const nb = Math.round((b - a) * (1 + this.stretch));
    const out = canvas(W, H - (b - a) + nb), x = out.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, W, a, 0, 0, W, a);
    if (b > a) x.drawImage(src, 0, a, W, b - a, 0, a, W, nb);
    x.drawImage(src, 0, b, W, H - b, 0, a + nb, W, H - b);
    return out;
  },
  preview(ed) {
    ed.disp = null; ed.toolDims = null;
    if (this.mode === 'legs' && this.stretch) { const c = this.stretched(ed.basePrev); ed.toolSrc = c; ed.toolDims = [ed.base.width, Math.round(ed.base.height * (c.height / ed.basePrev.height))]; }
    else ed.toolSrc = ed.basePrev;
    if (this.mode === 'slim' && this.slimC && this.slim) ed.disp = this.field(ed);
    ed.toolSrcDirty = true; ed.layout();
  },
  field(ed) {
    const W = ed.base.width, H = ed.base.height, f = new DispField(W, H, 512);
    f.apply({ type: 'A', c: [this.slimC[0] * W, this.slimC[1] * H], r: this.slimR * Math.max(W, H), ry: this.slimR * Math.max(W, H) * 1.6, sa: 0.18 * this.slim, sp: 0, axis: 0 });
    return f;
  },
  drawUI(ed, ctx, ui) {
    const g = ed.geo;
    if (this.mode === 'legs') {
      const k = this.stretch ? 1 + this.stretch : 1, hImg = g.img.h;
      const y1 = g.img.y + this.y1 * (hImg / (1 + (this.y2 - this.y1) * (k - 1))) * 1;
      const y2 = y1 + (this.y2 - this.y1) * (hImg / (1 + (this.y2 - this.y1) * (k - 1))) * k;
      ctx.save(); ctx.strokeStyle = '#ff3d77'; ctx.lineWidth = 2 * ui; ctx.setLineDash([8 * ui, 6 * ui]);
      for (const y of [y1, y2]) { ctx.beginPath(); ctx.moveTo(g.img.x, y); ctx.lineTo(g.img.x + g.img.w, y); ctx.stroke(); }
      ctx.fillStyle = 'rgba(255,61,119,.12)'; ctx.fillRect(g.img.x, y1, g.img.w, y2 - y1); ctx.restore();
    } else if (this.slimC) {
      const r = this.slimR * Math.max(g.img.w, g.img.h);
      ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * ui; ctx.setLineDash([6 * ui, 4 * ui]); ctx.beginPath();
      ctx.ellipse(g.img.x + this.slimC[0] * g.img.w, g.img.y + this.slimC[1] * g.img.h, r, r * 1.6, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
  },
  async apply(ed) {
    const b = busy('Aplicando…');
    try {
      await new Promise((r) => setTimeout(r, 20));
      if (this.mode === 'legs' && this.stretch) ed.setBase(this.stretched(ed.base), { noHistory: true });
      if (this.mode === 'slim' && this.slimC && this.slim) ed.setBase(renderFull(ed.base, { disp: true, dispField: this.field(ed) }), { noHistory: true });
    } finally { b.close(); }
  },
};

const lookTool = { id: 'look', label: 'Look IA', icon: 'look', history: false, open(ed, panel) { panel.append(soonBox('Look IA (cambiar peinado, estilo o maquillaje con IA generativa) requiere un modelo generativo en la nube. Está preparado como módulo para conectarlo más adelante. Mientras tanto usa Maquillaje, Cara y Filtros.')); } };

export const beautyTools = [
  lookTool,
  faceWarpTool('face', 'Cara', 'face', ['cara', 'ojos', 'nariz', 'cejas', 'boca'], 'Elige Cara, Ojos, Nariz, Cejas o Boca arriba. Los cambios sólo afectan a la zona detectada y se combinan entre sí.'),
  faceWarpTool('expression', 'Expresión', 'smile', ['expresion']),
  faceWarpTool('facelift', 'Facelift', 'lift', ['lift']),
  reshapeTool,
  makeupTool,
  brushTool('retouch', 'Retoque piel', 'heal', ['smooth', 'conceal', 'heal', 'glow', 'matte', 'fade', 'wrinkles', 'circles', 'detail', 'texture', 'structure', 'teeth'], { ai: true, hint: 'Cada función guarda sus cambios. El borrador junto a la función activa sólo borra lo de esa función.' }),
  brushTool('wrinkles', 'Arrugas', 'wrinkle', ['wrinkles', 'circles'], { hint: 'Pinta sobre arrugas u ojeras.' }),
  brushTool('skintone', 'Tono de piel', 'skin', ['tone'], {
    autoSkin: true, hint: 'Se detecta la piel automáticamente; ajusta con pincel/borrador.',
    extra: (t, ed, panel) => {
      panel.append(swatches(['#f6d7c3', '#e8b796', '#d39c7a', '#b97a56', '#8d5a3b', '#5c3a26', '#f2c6b4', '#e0ac69'], t.opts.color, (c) => { t.opts.color = c || '#e8b796'; t.effCache = {}; t.refresh(ed); }));
      t.extraParams = [{ label: 'Luminosidad', min: -100, max: 100, def: 0, get: () => Math.round(t.opts.bright * 100), set: (v) => { t.opts.bright = v / 100; clearTimeout(t._tt); t._tt = setTimeout(() => { t.effCache = {}; t.refresh(ed); }, 120); } }];
    },
  }),
  brushTool('enhanceface', 'Mejorar cara', 'face', ['smooth', 'glow', 'matte', 'detail'], { autoSkin: true, hint: 'Suavizado automático de la piel detectada con IA. Puedes cambiar el efecto o retocar con el pincel.' }),
  brushTool('deshine', 'Quitar brillo', 'skin', ['matte'], { autoSkin: true, hint: 'Reduce los brillos de la piel. Pinta sobre frente, nariz o mejillas.' }),
  brushTool('brush', 'Pincel', 'brush', ['lighten', 'darken', 'saturate', 'desat', 'blur', 'sharpen', 'glow', 'smooth'], { hint: 'Ajustes locales con el dedo.' }),
  brushTool('mosaic', 'Mosaico', 'mosaic', ['mosaic', 'blur'], { hint: 'Pinta la zona que quieras pixelar o desenfocar.' }),
  hideFaceTool,
  bodyTool,
];
export { SWATCHES };
