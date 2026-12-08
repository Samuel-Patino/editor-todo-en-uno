// Texto, Stickers, Dibujar, Remover (normal / mágico), Recorte de fondo, Expandir y módulos IA en la nube.
import { h, slider, chips, swatches, toast, busy, canvas, clamp, soonBox, promptText, pickFiles, loadImageFile, scaledCanvas, SWATCHES } from '../core/ui.js';
import { newText, newSticker, newImage, newDrawing, STICKERS, FONTS } from '../core/overlay.js';

// ======================= Texto
export const TEXT_STYLES = [
  { name: 'Básico', s: { font: 'sans', color: '#ffffff', stroke: 0, bg: null, shadow: 0.4, bold: true, italic: false } },
  { name: 'Subtítulo', s: { font: 'sans', color: '#ffffff', stroke: 0, bg: 'rgba(0,0,0,0.6)', shadow: 0, bold: true } },
  { name: 'Etiqueta', s: { font: 'rounded', color: '#111111', stroke: 0, bg: '#ffffff', shadow: 0, bold: true } },
  { name: 'Póster', s: { font: 'impact', color: '#ffffff', stroke: 0.5, strokeColor: '#000000', bg: null, shadow: 0, bold: false } },
  { name: 'Neón', s: { font: 'rounded', color: '#ffe6f2', stroke: 0, bg: null, shadow: 1, bold: true, glow: true } },
  { name: 'Elegante', s: { font: 'serif', color: '#ffffff', stroke: 0, bg: null, shadow: 0.5, bold: false, italic: true } },
  { name: 'Manuscrita', s: { font: 'script', color: '#ffffff', stroke: 0, bg: null, shadow: 0.6, bold: false } },
  { name: 'Retro', s: { font: 'marker', color: '#ffb020', stroke: 0.35, strokeColor: '#3a1c00', bg: null, shadow: 0.3, bold: true } },
  { name: 'Máquina', s: { font: 'mono', color: '#f5f5f5', stroke: 0, bg: 'rgba(0,0,0,0.75)', shadow: 0, bold: false } },
  { name: 'Amarillo', s: { font: 'sans', color: '#ffd60a', stroke: 0.4, strokeColor: '#000000', bg: null, shadow: 0, bold: true } },
];

/** Panel de estilo para un texto (compartido con el editor de video) */
export function textStylePanel(o, onChange, extra) {
  const box = h('div');
  let tab = 'style';
  const body = h('div');
  const render = () => {
    body.innerHTML = '';
    if (tab === 'style') {
      const tiles = h('div', { class: 'hscroll' });
      for (const st of TEXT_STYLES) tiles.append(h('button', { class: 'chip', onclick: () => { Object.assign(o, st.s); onChange(); } }, st.name));
      body.append(tiles);
    }
    if (tab === 'font') {
      const f = h('div', { class: 'hscroll' });
      for (const [k, v] of Object.entries(FONTS)) f.append(h('button', { class: 'chip' + (o.font === k ? ' on' : ''), style: { fontFamily: v.css }, onclick: () => { o.font = k; onChange(); render(); } }, v.label));
      body.append(f, h('div', { class: 'row' },
        h('button', { class: 'chip' + (o.bold ? ' on' : ''), onclick: () => { o.bold = !o.bold; onChange(); render(); } }, 'Negrita'),
        h('button', { class: 'chip' + (o.italic ? ' on' : ''), onclick: () => { o.italic = !o.italic; onChange(); render(); } }, 'Cursiva'),
        ...['left', 'center', 'right'].map((a) => h('button', { class: 'chip' + ((o.align || 'center') === a ? ' on' : ''), onclick: () => { o.align = a; onChange(); render(); } }, { left: '⟸', center: '≡', right: '⟹' }[a]))),
      slider({ label: 'Espaciado', min: -10, max: 50, value: Math.round((o.spacing || 0) * 100), def: 0, onInput: (v) => { o.spacing = v / 100; onChange(); } }));
    }
    if (tab === 'color') body.append(swatches(SWATCHES, o.color, (c) => { o.color = c || '#fff'; onChange(); }), slider({ label: 'Opacidad', min: 5, max: 100, value: Math.round((o.opacity ?? 1) * 100), def: 100, onInput: (v) => { o.opacity = v / 100; onChange(); } }));
    if (tab === 'stroke') body.append(swatches(SWATCHES, o.strokeColor, (c) => { o.strokeColor = c || '#000'; if (!o.stroke) o.stroke = 0.3; onChange(); }), slider({ label: 'Grosor', min: 0, max: 100, value: Math.round((o.stroke || 0) * 100), def: 0, onInput: (v) => { o.stroke = v / 100; onChange(); } }));
    if (tab === 'bg') body.append(swatches(SWATCHES.map((c) => c), o.bg, (c) => { o.bg = c; onChange(); }, { allowNone: true }));
    if (tab === 'shadow') body.append(slider({ label: 'Sombra', min: 0, max: 100, value: Math.round((o.shadow || 0) * 100), def: 40, onInput: (v) => { o.shadow = v / 100; onChange(); } }));
    if (tab === 'anim' && extra) body.append(extra());
  };
  const tabs = [{ id: 'style', label: 'Plantillas' }, { id: 'font', label: 'Fuente' }, { id: 'color', label: 'Color' }, { id: 'stroke', label: 'Borde' }, { id: 'bg', label: 'Fondo' }, { id: 'shadow', label: 'Sombra' }];
  if (extra) tabs.push({ id: 'anim', label: 'Animación' });
  box.append(chips(tabs, tab, (t) => { tab = t; render(); }), body);
  render();
  return box;
}

const textTool = {
  id: 'text', label: 'Texto', icon: 'text',
  async open(ed, panel) {
    const body = h('div');
    const render = (o) => {
      body.innerHTML = '';
      if (!o || o.type !== 'text') { body.append(h('div', { class: 'hint' }, 'Toca un texto para editar su estilo. Doble toque o ✎ para cambiar el texto.')); return; }
      body.append(textStylePanel(o, () => ed.requestRender()));
    };
    ed.onOverlaySelect = render;
    ed.editOverlay = async (o) => { const t = await promptText('Editar texto', o.text); if (t != null && t.trim()) { o.text = t; ed.requestRender(); } };
    panel.append(h('button', { class: 'btn pri', style: { width: '100%', marginBottom: '8px' }, onclick: async () => {
      const t = await promptText('Escribe tu texto', '', { placeholder: 'Tu texto aquí' });
      if (!t || !t.trim()) return;
      const o = newText({ text: t });
      ed.state.overlays.push(o); ed.ov.select(o); ed.requestRender();
    } }, '＋ Añadir texto'), body);
    render(ed.ov.sel);
    if (!ed.state.overlays.some((o) => o.type === 'text')) panel.querySelector('.btn.pri').click();
  },
  close(ed) { ed.onOverlaySelect = null; },
};

// ======================= Stickers
const stickersTool = {
  id: 'stickers', label: 'Stickers', icon: 'sticker',
  open(ed, panel) {
    let cat = Object.keys(STICKERS)[0];
    const grid = h('div', { class: 'grid-tiles' });
    const render = () => { grid.innerHTML = ''; for (const e of STICKERS[cat]) grid.append(h('button', { onclick: () => { const o = newSticker(e); ed.state.overlays.push(o); ed.ov.select(o); ed.requestRender(); } }, e)); };
    const sel = h('div');
    const renderSel = (o) => {
      sel.innerHTML = '';
      if (o && (o.type === 'sticker' || o.type === 'image')) sel.append(slider({ label: 'Opacidad', min: 5, max: 100, value: Math.round((o.opacity ?? 1) * 100), def: 100, onInput: (v) => { o.opacity = v / 100; ed.requestRender(); } }),
        o.type === 'image' ? h('button', { class: 'btn sm', onclick: () => { o.flip = !o.flip; ed.requestRender(); } }, '⇋ Voltear') : '');
    };
    ed.onOverlaySelect = renderSel;
    panel.append(h('div', { class: 'row', style: { marginBottom: '6px' } },
      h('button', { class: 'btn sm', onclick: () => addCutoutSticker(ed) }, '✂️ Recorte propio (IA)'),
      h('button', { class: 'btn sm', onclick: async () => { const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return; const img = await loadImageFile(f); const o = newImage(img); ed.state.overlays.push(o); ed.ov.select(o); ed.requestRender(); } }, '🖼 Imagen / GIF')),
    chips(Object.keys(STICKERS), cat, (c) => { cat = c; render(); }), grid, sel);
    render();
  },
  close(ed) { ed.onOverlaySelect = null; },
};
export async function cutoutFromFile(file) {
  const img = await loadImageFile(file);
  const c = canvas(img.width, img.height); c.getContext('2d').drawImage(img, 0, 0);
  const { segmentPerson, maskToCanvas } = await import('../core/ai.js');
  const seg = await segmentPerson(c);
  const m = maskToCanvas({ w: seg.w, h: seg.h, data: seg.person }, c.width, c.height, { threshold: 0.5, soft: 0.12 });
  const x = c.getContext('2d'); x.globalCompositeOperation = 'destination-in'; x.drawImage(m, 0, 0);
  return trimAlpha(c);
}
async function addCutoutSticker(ed) {
  const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return;
  const b = busy('Recortando con IA…');
  try { const c = await cutoutFromFile(f); const o = newImage(c, { scale: 0.5 }); ed.state.overlays.push(o); ed.ov.select(o); ed.requestRender(); }
  catch (e) { toast('No se pudo recortar: ' + e.message); } finally { b.close(); }
}
function trimAlpha(c) {
  const s = scaledCanvas(c, 512), d = s.getContext('2d').getImageData(0, 0, s.width, s.height).data;
  let x0 = s.width, y0 = s.height, x1 = 0, y1 = 0;
  for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++) if (d[(y * s.width + x) * 4 + 3] > 10) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 <= x0) return c;
  const k = c.width / s.width, X = Math.max(0, Math.floor(x0 * k) - 2), Y = Math.max(0, Math.floor(y0 * k) - 2);
  const W = Math.min(c.width - X, Math.ceil((x1 - x0 + 1) * k) + 4), H = Math.min(c.height - Y, Math.ceil((y1 - y0 + 1) * k) + 4);
  const o = canvas(W, H); o.getContext('2d').drawImage(c, X, Y, W, H, 0, 0, W, H); return o;
}

// ======================= Dibujar
const drawTool = {
  id: 'draw', label: 'Dibujar', icon: 'brush',
  open(ed, panel) {
    this.color = '#ff3d77'; this.size = 8; this.mode = 'pen'; this.op = 1;
    let d = ed.state.overlays.find((o) => o.type === 'drawing');
    if (!d) { d = newDrawing(); ed.state.overlays.push(d); }
    this.d = d;
    panel.append(ed.iconRow([{ id: 'pen', label: 'Lápiz', icon: 'pen' }, { id: 'marker', label: 'Marcador', icon: 'marker' }, { id: 'neon', label: 'Neón', icon: 'sparkle' }, { id: 'erase', label: 'Borrador', icon: 'eraser' }], 'pen', (m) => { this.mode = m; }),
      swatches(SWATCHES, this.color, (c) => { this.color = c || '#fff'; }),
      ed.paramChips([
        { label: 'Grosor', min: 1, max: 80, def: 8, get: () => this.size, set: (v) => { this.size = v; ed.previewBrush(); } },
        { label: 'Opacidad', min: 5, max: 100, def: 100, get: () => Math.round(this.op * 100), set: (v) => { this.op = v / 100; } },
      ]));
    this.redoP = [];
    const self = this; let cur = null;
    ed.pointerTool = {
      down(p) { self.redoP = []; setTimeout(() => ed.updateHistBtns(), 0); const M = Math.min(ed.geo.SW, ed.geo.SH); cur = { color: self.color, size: (self.size * p.uiScale) / M, opacity: self.op, mode: self.mode, pts: [[p.sx / ed.geo.SW, p.sy / ed.geo.SH]] }; d.paths.push(cur); },
      move(p) { if (cur) cur.pts.push([p.sx / ed.geo.SW, p.sy / ed.geo.SH]); },
      up() { cur = null; },
      cancel() { if (cur) { d.paths.pop(); cur = null; } },
    };
  },
  drawUI(ed, ctx, ui) { ed.drawBrush(ctx, ui, this.size / 2); },
  canUndoLocal() { return this.d?.paths.length > 0; },
  canRedoLocal() { return this.redoP?.length > 0; },
  undoLocal(ed) { if (!this.d.paths.length) return false; this.redoP.push(this.d.paths.pop()); ed.requestRender(); return true; },
  redoLocal(ed) { if (!this.redoP.length) return false; this.d.paths.push(this.redoP.pop()); ed.requestRender(); return true; },
  close(ed) { if (this.d && !this.d.paths.length) ed.state.overlays = ed.state.overlays.filter((o) => o !== this.d); },
};

// ======================= Remover (normal / mágico)
function paintMask(x, s, W, H) {
  x.fillStyle = '#fff'; x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineJoin = 'round';
  x.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  x.lineWidth = s.size * W;
  x.beginPath(); s.pts.forEach((p, i) => (i ? x.lineTo(p[0] * W, p[1] * H) : x.moveTo(p[0] * W, p[1] * H)));
  if (s.pts.length === 1) { x.arc(s.pts[0][0] * W, s.pts[0][1] * H, x.lineWidth / 2, 0, Math.PI * 2); x.fill(); } else x.stroke();
  x.globalCompositeOperation = 'source-over';
}
function removeTool(id, label, magic) {
  return {
    id, label, icon: magic ? 'magic' : 'eraser',
    open(ed, panel) {
      this.size = 36; this.strokes = []; this.masks = []; this.auto = true;
      this.prevMask = canvas(ed.basePrev.width, ed.basePrev.height);
      // motor de relleno: rápido (en el teléfono) o Nano Banana (Gemini, con tu clave)
      const ek = 'eto.removeEngine.' + id;
      this.engine = localStorage.getItem(ek) || (magic && localStorage.getItem('eto.geminiKey') ? 'ai' : 'fast');
      panel.append(chips([{ id: 'fast', label: 'Rápido (en el teléfono)' }, { id: 'ai', label: '✨ Nano Banana (mejor)' }], this.engine, (e) => { this.engine = e; localStorage.setItem(ek, e); if (this.strokes.length || this.masks.length) this.run(ed); }));
      if (magic) {
        const row = ed.iconRow([{ id: 'tap', label: 'Tocar', icon: 'tap' }, { id: 'brush', label: 'Pincel', icon: 'brush' }, { id: 'erase', label: 'Quitar', icon: 'eraser' }], 'tap', (m) => { this.mode = m; });
        panel.append(row, h('div', { class: 'hint' }, 'Toca el objeto o persona y se borra solo. Con el pincel, pinta y suelta.'));
      } else panel.append(h('div', { class: 'hint' }, 'Pinta sobre lo que quieras borrar: se rellena al soltar el dedo.'));
      this.mode = magic ? 'tap' : 'brush';
      ed.setActionSlider({ label: 'Pincel', min: 6, max: 160, def: 36, get: () => this.size, set: (v) => { this.size = v; ed.previewBrush(); } });
      const self = this; let cur = null;
      ed.pointerTool = {
        async down(p) {
          if (self.mode === 'tap') return self.tap(ed, p);
          cur = { erase: self.mode === 'erase', size: (self.size * p.uiScale) / ed.base.width, pts: [[p.nx, p.ny]] }; self.strokes.push(cur); self.redraw(ed);
        },
        move(p) { if (cur) { cur.pts.push([p.nx, p.ny]); self.redraw(ed); } },
        async up() { if (!cur) return; cur = null; if (self.auto) await self.run(ed); },
        cancel() { if (cur) { self.strokes.pop(); cur = null; self.redraw(ed); } },
      };
    },
    async tap(ed, p) {
      const b = busy('Seleccionando objeto con IA…');
      try {
        const { magicSelect, maskToCanvas } = await import('../core/ai.js');
        const m = await magicSelect(ed.basePrev, clamp(p.nx, 0, 1), clamp(p.ny, 0, 1));
        let on = 0; for (let i = 0; i < m.data.length; i++) if (m.data[i] > 0.5) on++;
        const frac = on / m.data.length;
        if (frac < 0.0005) { b.close(); return toast('No se encontró un objeto ahí. Prueba a tocar en el centro del objeto o usa el pincel.', 3000); }
        if (frac > 0.6) { b.close(); return toast('La IA seleccionó casi toda la foto. Toca más cerca del objeto o usa el pincel.', 3500); }
        this.masks.push(maskToCanvas(m, m.w, m.h, { threshold: 0.5, soft: 0.1 }));
        this.redraw(ed);
        b.close();
        await this.run(ed); // borrar directamente
      } catch (e) { console.error(e); toast('No se pudo usar la IA: ' + e.message, 4000); } finally { b.close(); }
    },
    /** Máscara de una zona: canvas w×h del rectángulo (rx,ry) de una imagen W×H a escala k */
    buildMask(W, H, w = W, h2 = H, rx = 0, ry = 0, k = 1) {
      const m = canvas(w, h2), x = m.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.setTransform(k, 0, 0, k, -rx * k, -ry * k);
      const dil = Math.max(2, Math.round(Math.max(W, H) * 0.004));
      for (const mk of this.masks) for (let a = 0; a < 12; a++) { const an = (a / 12) * Math.PI * 2; x.drawImage(mk, Math.cos(an) * dil, Math.sin(an) * dil, W, H); }
      for (const s of this.strokes) paintMask(x, s, W, H);
      return m;
    },
    redraw(ed) {
      const W = ed.basePrev.width, H = ed.basePrev.height;
      const m = this.buildMask(W, H);
      const c = canvas(W, H), x = c.getContext('2d');
      x.drawImage(ed.basePrev, 0, 0);
      const tint = canvas(W, H), t = tint.getContext('2d'); t.drawImage(m, 0, 0); t.globalCompositeOperation = 'source-in'; t.fillStyle = 'rgba(255,40,90,0.55)'; t.fillRect(0, 0, W, H);
      x.drawImage(tint, 0, 0);
      ed.toolSrc = c; ed.toolSrcDirty = true; ed.requestRender();
    },
    clear(ed) { this.strokes = []; this.masks = []; ed.toolSrc = ed.basePrev; ed.toolSrcDirty = true; ed.requestRender(); },
    async run(ed) {
      if (!this.strokes.length && !this.masks.length) return toast('Marca primero lo que quieres borrar');
      const W = ed.base.width, H = ed.base.height;
      const { inpaintMasked } = await import('../core/inpaint.js');
      const b = busy(this.engine === 'ai' ? 'Preparando…' : 'Borrando y rellenando…');
      if (this.engine === 'ai') {
        try {
          const { aiRemove } = await import('./tools-cloud.js');
          const ok = await aiRemove(ed, (w, h2, rx, ry, k) => this.buildMask(W, H, w, h2, rx, ry, k), (m) => b.set(null, m));
          if (ok) { this.done = true; b.close(); this.clear(ed); return; }
        } catch (e) {
          // no se usa el modo rápido a escondidas: la selección queda marcada para reintentar o cambiar de modo
          console.error(e); b.close(); (await import('../core/gemini.js')).showAiError(e); return;
        }
        b.set(null, 'Borrando y rellenando…');
      }
      try {
        const res = await inpaintMasked(ed.base, (w, h2, rx, ry, k) => this.buildMask(W, H, w, h2, rx, ry, k), (p) => b.set(p));
        if (res) ed.toolPatch(res.rect, (ctx) => ctx.putImageData(res.data, res.rect.x, res.rect.y));
        this.done = true;
      } catch (e) { console.error(e); toast('Error: ' + e.message); } finally { b.close(); }
      this.clear(ed);
    },
    onBaseChange(ed) { this.clear(ed); },
    drawUI(ed, ctx, ui) { if (this.mode === 'tap' && !(ed._brushPrevUntil > performance.now())) return; ed.drawBrush(ctx, ui, this.size / 2); },
  };
}

// ======================= Recorte de fondo
const cutoutTool = {
  id: 'cutout', label: 'Recorte de fondo', icon: 'cutout',
  async open(ed, panel) {
    this.bg = 'none'; this.color = '#ffffff'; this.strokes = []; this.size = 40;
    let seg;
    try { seg = await ed.getSegmentation(); } catch (e) { panel.append(h('div', { class: 'hint' }, 'No se pudo cargar la IA: ' + e.message)); return; }
    if (ed.tool !== this) return;
    const { maskToCanvas } = await import('../core/ai.js');
    this.aiMask = maskToCanvas({ w: seg.w, h: seg.h, data: seg.person }, seg.w * 2, seg.h * 2, { threshold: 0.5, soft: 0.12 });
    panel.append(
      chips([{ id: 'none', label: 'Transparente' }, { id: 'color', label: 'Color' }, { id: 'blur', label: 'Desenfocado' }, { id: 'bw', label: 'Fondo B/N' }, { id: 'image', label: 'Imagen' }], 'none', async (b) => {
        if (b === 'image') { const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return; this.bgImg = await loadImageFile(f); }
        this.bg = b; this.preview(ed);
      }),
      swatches(['#ffffff', '#000000', '#f2f2f2', '#ffd6e0', '#cfe8ff', '#fff4c2', '#d8f5d0', '#ff3d77', '#7a5cff'], this.color, (c) => { this.color = c || '#fff'; this.bg = 'color'; this.preview(ed); }),
      ed.iconRow([{ id: 'erase', label: 'Borrar', icon: 'eraser' }, { id: 'restore', label: 'Restaurar', icon: 'brush' }], 'erase', (m) => { this.mode = m; }),

      h('div', { class: 'hint' }, 'Refina los bordes con los pinceles. Exporta en PNG para conservar la transparencia.'));
    this.mode = 'erase';
    ed.setActionSlider({ label: 'Pincel', min: 6, max: 160, def: 40, get: () => this.size, set: (v) => { this.size = v; ed.previewBrush(); } });
    const self = this; let cur = null;
    ed.pointerTool = {
      down(p) { cur = { erase: self.mode === 'erase', size: (self.size * p.uiScale) / ed.base.width, pts: [[p.nx, p.ny]] }; self.strokes.push(cur); self.preview(ed); },
      move(p) { if (cur) { cur.pts.push([p.nx, p.ny]); self.preview(ed); } },
      up() { cur = null; },
    };
    this.preview(ed);
  },
  drawUI(ed, ctx, ui) { ed.drawBrush(ctx, ui, this.size / 2); },
  build(src) {
    const W = src.width, H = src.height;
    const m = canvas(W, H), mx = m.getContext('2d');
    mx.imageSmoothingQuality = 'high'; mx.drawImage(this.aiMask, 0, 0, W, H);
    for (const s of this.strokes) { const r = { ...s, erase: s.erase }; paintMask(mx, r, W, H); }
    const fg = canvas(W, H), f = fg.getContext('2d');
    f.drawImage(src, 0, 0); f.globalCompositeOperation = 'destination-in'; f.drawImage(m, 0, 0);
    if (this.bg === 'none') return fg;
    const out = canvas(W, H), o = out.getContext('2d');
    if (this.bg === 'color') { o.fillStyle = this.color; o.fillRect(0, 0, W, H); }
    if (this.bg === 'blur') { const { sharedRenderer } = this.glmod; o.drawImage(sharedRenderer().filterCanvas(scaledCanvas(src, 1024), 'gauss', 12), 0, 0, W, H); }
    if (this.bg === 'bw') { o.drawImage(src, 0, 0); o.globalCompositeOperation = 'saturation'; o.fillStyle = '#000'; o.fillRect(0, 0, W, H); o.globalCompositeOperation = 'source-over'; }
    if (this.bg === 'image' && this.bgImg) { const s = Math.max(W / this.bgImg.width, H / this.bgImg.height); o.drawImage(this.bgImg, (W - this.bgImg.width * s) / 2, (H - this.bgImg.height * s) / 2, this.bgImg.width * s, this.bgImg.height * s); }
    o.drawImage(fg, 0, 0);
    return out;
  },
  async preview(ed) {
    this.glmod ||= await import('../core/gl.js');
    ed.toolSrc = this.build(ed.basePrev); ed.toolSrcDirty = true; ed.requestRender();
  },
  async apply(ed) {
    if (!this.aiMask) return;
    this.glmod ||= await import('../core/gl.js');
    const b = busy('Recortando a resolución completa…');
    try {
      await new Promise((r) => setTimeout(r, 20));
      const src = ed.base, { tiledBrush } = await import('./tools-beauty.js');
      const bgSmall = this.bg === 'blur' ? this.glmod.sharedRenderer().filterCanvas(scaledCanvas(src, 1024), 'gauss', 12) : null;
      const out = tiledBrush(src, (t) => t, (mx, W, H) => {
        mx.drawImage(this.aiMask, 0, 0, W, H);
        for (const s of this.strokes) paintMask(mx, s, W, H);
      }, 1, [], true, (o2, W, H) => {
        if (this.bg === 'color') { o2.fillStyle = this.color; o2.fillRect(0, 0, W, H); }
        if (this.bg === 'blur') o2.drawImage(bgSmall, 0, 0, W, H);
        if (this.bg === 'bw') { o2.drawImage(src, 0, 0); o2.globalCompositeOperation = 'saturation'; o2.fillStyle = '#000'; o2.fillRect(0, 0, W, H); o2.globalCompositeOperation = 'source-over'; }
        if (this.bg === 'image' && this.bgImg) { const s = Math.max(W / this.bgImg.width, H / this.bgImg.height); o2.drawImage(this.bgImg, (W - this.bgImg.width * s) / 2, (H - this.bgImg.height * s) / 2, this.bgImg.width * s, this.bgImg.height * s); }
      });
      ed.setBase(out, { noHistory: true });
    } finally { b.close(); }
  },
};

// ======================= Expandir (relleno de bordes)
const expandTool = {
  id: 'expand', label: 'Expandir', icon: 'expand',
  open(ed, panel) {
    this.pad = { l: 0.15, r: 0.15, t: 0.15, b: 0.15 };
    const upd = () => this.preview(ed);
    panel.append(
      chips([{ id: 'all', label: 'Todo +15%' }, { id: '1:1', label: '1:1' }, { id: '4:5', label: '4:5' }, { id: '9:16', label: '9:16' }, { id: '16:9', label: '16:9' }], 'all', (a) => {
        const W = ed.base.width, H = ed.base.height;
        if (a === 'all') this.pad = { l: 0.15, r: 0.15, t: 0.15, b: 0.15 };
        else { const [x, y] = a.split(':').map(Number), A = x / y; this.pad = { l: 0, r: 0, t: 0, b: 0 }; if (W / H > A) { const nh = W / A; this.pad.t = this.pad.b = (nh - H) / 2 / H; } else { const nw = H * A; this.pad.l = this.pad.r = (nw - W) / 2 / W; } }
        upd();
      }),
      chips([{ id: 'fast', label: 'Relleno rápido' }, { id: 'ai', label: '✨ Relleno con IA (Nano Banana)' }], this.fill || 'fast', (f) => { this.fill = f; }),
      h('div', { class: 'hint' }, 'Los bordes nuevos se rellenan (rápido: con la propia foto, sin conexión; IA: se inventa el resto de la escena). Tus píxeles originales no se tocan.'));
    ed.setActionSlider({ label: 'Ampliar', min: 0, max: 60, def: 15, fmt: (v) => v + '%', get: () => Math.round(this.pad.l * 100), set: (v) => { const k = v / 100; this.pad = { l: k, r: k, t: k, b: k }; upd(); } });
    upd();
  },
  dims(W, H) { const p = this.pad; const l = Math.round(W * p.l), r = Math.round(W * p.r), t = Math.round(H * p.t), b = Math.round(H * p.b); return { l, r, t, b, W: W + l + r, H: H + t + b }; },
  preview(ed) {
    const d = this.dims(ed.basePrev.width, ed.basePrev.height);
    const c = canvas(d.W, d.H), x = c.getContext('2d');
    x.fillStyle = '#444'; x.fillRect(0, 0, d.W, d.H); x.drawImage(ed.basePrev, d.l, d.t);
    ed.toolSrc = c; ed.toolSrcDirty = true; const D = this.dims(ed.base.width, ed.base.height); ed.toolDims = [D.W, D.H]; ed.layout();
  },
  async apply(ed) {
    const W = ed.base.width, H = ed.base.height, d = this.dims(W, H);
    if (d.W === W && d.H === H) return;
    if (this.fill === 'ai') {
      const bb = busy('Ampliando la escena con Nano Banana… (10–40 s)');
      try {
        const { aiExpand } = await import('./tools-cloud.js');
        const out = await aiExpand(ed, d);
        if (out) { ed.setBase(out, { noHistory: true }); return; }
      } catch (e) { console.error(e); bb.close(); (await import('../core/gemini.js')).showAiError(e); return; } finally { bb.close(); }
    }
    const b = busy('Generando bordes…');
    try {
      // trabajo a resolución reducida para el relleno; los píxeles originales se copian intactos
      const k = Math.min(1, 1400 / Math.max(d.W, d.H));
      const sw = Math.round(d.W * k), sh = Math.round(d.H * k);
      const small = canvas(sw, sh), sx = small.getContext('2d');
      sx.imageSmoothingQuality = 'high'; sx.drawImage(ed.base, d.l * k, d.t * k, W * k, H * k);
      const mask = canvas(sw, sh), mx = mask.getContext('2d');
      mx.fillStyle = '#fff'; mx.fillRect(0, 0, sw, sh); mx.clearRect(Math.ceil(d.l * k) + 1, Math.ceil(d.t * k) + 1, Math.floor(W * k) - 2, Math.floor(H * k) - 2);
      const { inpaintCanvas } = await import('../core/inpaint.js');
      const filled = await inpaintCanvas(small, mask, (p) => b.set(p));
      const out = canvas(d.W, d.H), o = out.getContext('2d');
      o.imageSmoothingQuality = 'high'; o.drawImage(filled || small, 0, 0, d.W, d.H);
      o.drawImage(ed.base, d.l, d.t);
      ed.setBase(out, { noHistory: true });
    } finally { b.close(); }
  },
};

export const objectTools = [
  textTool, stickersTool, drawTool,
  removeTool('remove', 'Remover', false), removeTool('magicremove', 'Remover mágico', true),
  cutoutTool, expandTool,
];
