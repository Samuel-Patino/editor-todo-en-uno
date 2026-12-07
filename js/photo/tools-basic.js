// Herramientas: Retoque IA, Plantillas, Filtros, Ajustes, HSL, Curvas, Recortar, Efectos, Marcos, Lienzo.
import { h, slider, chips, swatches, toast, busy, canvas, scaledCanvas, clamp, soonBox, promptText, uid, choose } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { sharedRenderer, addAdj, defaultAdj, EFFECTS, EFFECTS_NEED_MIPS, defaultCurves, curveTable } from '../core/gl.js';
import { FILTERS, FILTER_CATS, getFilter, TEMPLATES, TEMPLATE_CATS, myTemplates, saveMyTemplate, deleteMyTemplate, favTemplates, toggleFav, markUsed, usage, ASPECTS } from '../core/presets.js';
import { newText, newSticker } from '../core/overlay.js';
import { autoBeautyBase } from './tools-beauty.js';

// ---------- utilidades
function thumbSource(ed) {
  if (ed._thumbV === ed.srcVersion) return ed._thumb;
  const s = scaledCanvas(ed.basePrev, 160);
  // recorte cuadrado centrado
  const m = Math.min(s.width, s.height), c = canvas(m, m);
  c.getContext('2d').drawImage(s, (s.width - m) / 2, (s.height - m) / 2, m, m, 0, 0, m, m);
  ed._thumb = c; ed._thumbV = ed.srcVersion;
  return c;
}
function renderThumb(src, { adj, effect }) {
  const r = sharedRenderer();
  const mips = effect && EFFECTS_NEED_MIPS.has(effect.id);
  const t = r.upload('__thumb', src, { mips });
  r.resize(src.width, src.height); r.clear();
  r.draw({ tex: t, adj, effect, fullSize: [src.width, src.height], time: 0.3 });
  const c = canvas(src.width, src.height);
  c.getContext('2d').drawImage(r.canvas, 0, 0);
  c.className = 'thc';
  Object.assign(c.style, { width: '100%', height: '100%', objectFit: 'cover' });
  return c;
}
function tile(label, thumbNode, on, onClick, extra) {
  const th = h('div', { class: 'th' }, thumbNode);
  return h('button', { class: 'tile' + (on ? ' on' : ''), onclick: onClick }, th, h('span', {}, label), extra || null);
}

/** Estadísticas para el arreglo automático */
export function analyze(c) {
  const s = scaledCanvas(c, 256);
  const d = s.getContext('2d').getImageData(0, 0, s.width, s.height).data;
  const hist = new Uint32Array(256);
  let r = 0, g = 0, b = 0, n = 0, sum = 0, sum2 = 0;
  for (let i = 0; i < d.length; i += 4) {
    const L = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    hist[L | 0]++; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; sum += L; sum2 += L * L;
  }
  const pct = (p) => { let acc = 0; const t = n * p; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= t) return i / 255; } return 1; };
  const mean = sum / n / 255, std = Math.sqrt(sum2 / n / 65025 - mean * mean);
  return { mean, std, p1: pct(0.01), p99: pct(0.99), p5: pct(0.05), r: r / n / 255, g: g / n / 255, b: b / n / 255, dark: pct(0.25) };
}
export function autoAdjust(st) {
  const a = defaultAdj();
  a.exposure = clamp(Math.log2(0.47 / Math.max(0.05, st.mean)) / 2, -0.45, 0.45);
  if (Math.abs(a.exposure) < 0.03) a.exposure = 0;
  a.temp = clamp((st.b - st.r) * 1.6, -0.3, 0.3);
  a.tint = clamp((st.g - (st.r + st.b) / 2) * 2.5, -0.25, 0.25);
  if (st.p99 < 0.92) a.whites = clamp((0.95 - st.p99) * 2.5, 0, 0.5);
  if (st.p1 > 0.04) a.blacks = -clamp(st.p1 * 3, 0, 0.4);
  if (st.std < 0.2) a.contrast = clamp((0.22 - st.std) * 2, 0, 0.3);
  if (st.dark < 0.18) a.shadows = 0.2;
  if (st.p99 > 0.985) a.highlights = -0.2;
  a.vibrance = 0.15;
  return a;
}

// ---------- Retoque IA (un toque)
const autoTool = {
  id: 'auto', label: 'Retoque IA', icon: 'sparkle',
  open(ed, panel) {
    const opts = { color: true, quality: true, face: false, compose: false };
    this.opts = opts;
    this.amount = 1;
    const st = analyze(ed.basePrev);
    this.autoA = autoAdjust(st);
    const items = [
      ['color', 'Arreglar color', 'Exposición, balance de blancos y contraste automáticos'],
      ['quality', 'Mejorar calidad', 'Nitidez, claridad y reducción de ruido'],
      ['face', 'Mejorar cara', 'Suaviza la piel (detecta la piel con IA en el dispositivo)'],
      ['compose', 'Mejorar composición', 'Reencuadre automático según la cara/sujeto'],
    ];
    const row = h('div', { class: 'hscroll' });
    const hint = h('div', { class: 'hint' }, 'Toca una opción para activarla o desactivarla.');
    for (const [k, t, d] of items) {
      const b = h('button', { class: 'chip' + (opts[k] ? ' on' : ''), onclick: () => { opts[k] = !opts[k]; b.classList.toggle('on', opts[k]); hint.textContent = d; this.preview(ed); } }, t);
      row.append(b);
    }
    row.append(h('button', { class: 'chip', style: { opacity: 0.55 }, onclick: () => { hint.textContent = 'Remover extraños: próximamente. Hoy puedes hacerlo con Remover › Mágico.'; } }, 'Remover extraños · pronto'));
    panel.append(row, hint);
    ed.setActionSlider({ label: 'Intensidad', min: 0, max: 100, def: 100, get: () => Math.round(this.amount * 100), set: (v) => { this.amount = v / 100; this.preview(ed); } });
    this.preview(ed);
  },
  preview(ed) {
    let a = defaultAdj();
    if (this.opts.color) a = addAdj(a, this.autoA, this.amount);
    if (this.opts.quality) a = addAdj(a, { sharpen: 0.22, clarity: 0.18, denoise: 0.25, vibrance: 0.05 }, this.amount);
    ed.state.adj = addAdj(ed.toolSnap.adj, a, 1);
    ed.requestRender();
  },
  async apply(ed) {
    if (this.opts.face) {
      const nb = await autoBeautyBase(ed, 0.6 * this.amount);
      if (nb) ed.setBase(nb, { noHistory: true });
    }
    if (this.opts.compose) await autoCompose(ed);
  },
};

async function autoCompose(ed) {
  const W = ed.base.width, H = ed.base.height;
  let fx = W / 2, fy = H / 2, found = false;
  try {
    const faces = await ed.getFaces();
    if (faces.length) {
      const f = faces.reduce((a, b) => (a.box.w * a.box.h > b.box.w * b.box.h ? a : b));
      fx = f.box.x + f.box.w / 2; fy = f.pts[168][1]; found = true;
    }
  } catch { /* sin IA */ }
  const s = 0.86, cw = Math.round(W * s), ch = Math.round(H * s);
  let x = Math.round(fx - cw / 2), y = Math.round(found ? fy - ch / 3 : (H - ch) / 2);
  x = clamp(x, 0, W - cw); y = clamp(y, 0, H - ch);
  const c = canvas(cw, ch);
  c.getContext('2d').drawImage(ed.base, x, y, cw, ch, 0, 0, cw, ch);
  ed.setBase(c, { noHistory: true });
}

// ---------- Plantillas
const templatesTool = {
  id: 'templates', label: 'Plantillas', icon: 'template', inline: true,
  reset(ed) { const s = ed.toolSnap; Object.assign(ed.state, { filter: { ...s.filter }, effect: { ...s.effect }, adj: structuredClone(s.adj), curves: structuredClone(s.curves), frame: { ...s.frame }, canvas: { ...s.canvas }, overlays: s.overlays.slice() }); this.sel = null; ed.layout(); this.rerender && this.rerender(); },
  open(ed, panel) {
    this.cat = 'Para ti';
    this.sel = null;
    const tilesBox = h('div', { class: 'tiles' });

    const render = () => {
      tilesBox.innerHTML = '';
      const favs = favTemplates();
      const mine = myTemplates();
      let list;
      if (this.cat === 'Favoritos') list = [...TEMPLATES, ...mine].filter((t) => favs.has(t.id));
      else if (this.cat === 'Mías') list = mine;
      else if (this.cat === 'Para ti') { const u = usage(); list = [...TEMPLATES].sort((a, b) => (u[b.id] || 0) - (u[a.id] || 0)).filter((t) => t.cats.includes('Para ti') || u[t.id]); }
      else list = TEMPLATES.filter((t) => t.cats.includes(this.cat));
      if (!list.length) tilesBox.append(h('div', { class: 'hint' }, this.cat === 'Mías' ? 'Aún no tienes plantillas. Edita una foto y pulsa "Guardar como plantilla".' : 'Marca plantillas con ★ para verlas aquí.'));
      const src = thumbSource(ed);
      for (const t of list) {
        const f = getFilter(t.filter);
        const th = renderThumb(src, { adj: addAdj(defaultAdj(), f.adj, t.amount ?? 1), effect: t.effect });
        const fav = h('span', { class: 'fav' }, favs.has(t.id) ? '★' : '');
        tilesBox.append(tile(t.name, th, this.sel === t.id, () => { this.sel = t.id; applyTemplate(ed, t); render(); }, fav));
      }
    };
    const edit = async () => {
      const r = await choose('Editar plantillas', [
        { id: 'fav', label: '★ Favorito', desc: this.sel ? 'Marcar o quitar la plantilla elegida de Favoritos' : 'Elige primero una plantilla', icon: 'star' },
        { id: 'save', label: 'Guardar como plantilla', desc: 'Guarda tus ajustes, filtro, marco, textos y stickers actuales', icon: 'plus' },
        { id: 'del', label: 'Borrar mía', desc: 'Borra la plantilla propia elegida', icon: 'trash' },
      ]);
      if (r === 'fav') { if (!this.sel) return toast('Elige una plantilla'); const on = toggleFav(this.sel); toast(on ? 'Añadida a favoritos ★' : 'Quitada de favoritos'); render(); }
      if (r === 'save') { const name = await promptText('Nombre de tu plantilla', 'Mi estilo', { multiline: false }); if (!name) return; saveMyTemplate(serializeTemplate(ed, name)); toast('Plantilla guardada'); this.cat = 'Mías'; catChips.setActive('Mías'); render(); }
      if (r === 'del') { if (this.sel && this.sel.startsWith('my-')) { deleteMyTemplate(this.sel); this.sel = null; render(); } else toast('Sólo puedes borrar tus plantillas'); }
    };
    const catChips = chips(TEMPLATE_CATS, this.cat, (c) => { this.cat = c; render(); });
    panel.append(h('div', { class: 'catbar' }, catChips, h('button', { class: 'btn sm', onclick: edit }, 'Editar')), tilesBox);
    this.rerender = render;
    render();
  },
};
function serializeTemplate(ed, name) {
  const s = ed.state;
  return {
    id: 'my-' + uid(), name, cats: ['Mías'], filter: s.filter.id, amount: s.filter.amount, adj: s.adj, effect: s.effect.id ? s.effect : null, curves: s.curves,
    frame: s.frame, canvas: { ...s.canvas, image: null },
    texts: s.overlays.filter((o) => o.type === 'text').map(({ id, ...o }) => o),
    stickers: s.overlays.filter((o) => o.type === 'sticker').map(({ id, ...o }) => o),
  };
}
function applyTemplate(ed, t) {
  const s = ed.state, snap = ed.toolSnap;
  s.filter = { id: t.filter || 'none', amount: t.amount ?? 1 };
  s.effect = t.effect ? { ...t.effect } : { id: 0, amount: 0.5 };
  s.adj = t.adj ? structuredClone(t.adj) : structuredClone(snap.adj);
  s.curves = t.curves ? structuredClone(t.curves) : structuredClone(snap.curves);
  s.frame = t.frame ? { ...snap.frame, ...t.frame } : { id: 'none', color: '#ffffff', size: 0.04 };
  s.canvas = t.canvas ? { ...snap.canvas, margin: 0, ...t.canvas } : { ...snap.canvas, aspect: null, margin: 0 };
  s.overlays = snap.overlays.filter((o) => !o.tpl).map((o) => o);
  for (const x of t.texts || []) s.overlays.push(newText({ ...x, tpl: true }));
  for (const x of t.stickers || []) s.overlays.push(newSticker(x.emoji, { ...x, tpl: true }));
  markUsed(t.id);
  ed.layout();
}

// ---------- Filtros
const FAVF = 'eto.favFilters';
const favFilters = () => new Set(JSON.parse(localStorage.getItem(FAVF) || '[]'));
const filtersTool = {
  id: 'filters', label: 'Filtros', icon: 'filter', inline: true,
  reset(ed) { ed.state.filter = { id: 'none', amount: 1 }; this.rerender && this.rerender(); },
  open(ed, panel) {
    let cat = 'Todos';
    const tilesBox = h('div', { class: 'tiles' });
    const amtSlider = () => ed.setActionSlider({ label: 'Intensidad', min: 0, max: 100, def: 100, get: () => Math.round(ed.state.filter.amount * 100), set: (v) => { ed.state.filter.amount = v / 100; ed.requestRender(); } });
    const amt = { set: () => amtSlider() };
    amtSlider();
    const render = () => {
      tilesBox.innerHTML = '';
      const src = thumbSource(ed);
      const favs = favFilters();
      const list = cat === 'Favoritos' ? FILTERS.filter((x) => favs.has(x.id)) : FILTERS.filter((x) => (cat === 'Todos' || x.cat === cat) && x.id !== 'none');
      if (!list.length) tilesBox.append(h('div', { class: 'hint' }, 'Toca Editar › ★ para guardar filtros en Favoritos.'));
      for (const f of list) {
        tilesBox.append(tile(f.name, renderThumb(src, { adj: addAdj(defaultAdj(), f.adj, 1) }), ed.state.filter.id === f.id, () => {
          ed.state.filter = { id: f.id, amount: ed.state.filter.id === f.id ? ed.state.filter.amount : 1 };
          amt.set(ed.state.filter.amount * 100); ed.requestRender(); render();
        }, favs.has(f.id) ? h('span', { class: 'fav' }, '★') : null));
      }
    };
    const edit = async () => {
      const cur = ed.state.filter.id;
      const r = await choose('Editar filtros', [
        { id: 'fav', label: favFilters().has(cur) ? '☆ Quitar de Favoritos' : '★ Añadir a Favoritos', desc: cur === 'none' ? 'Elige primero un filtro' : 'Filtro actual: ' + getFilter(cur).name, icon: 'star' },
        { id: 'tpl', label: 'Guardar como plantilla', desc: 'Guarda el filtro y tus ajustes actuales en Plantillas › Mías', icon: 'plus' },
      ]);
      if (r === 'fav') { if (cur === 'none') return toast('Elige un filtro'); const f = favFilters(); f.has(cur) ? f.delete(cur) : f.add(cur); localStorage.setItem(FAVF, JSON.stringify([...f])); render(); }
      if (r === 'tpl') { const name = await promptText('Nombre de tu plantilla', 'Mi estilo', { multiline: false }); if (!name) return; saveMyTemplate(serializeTemplate(ed, name)); toast('Guardada en Plantillas › Mías'); }
    };
    panel.append(h('div', { class: 'catbar' }, chips(['Favoritos', ...FILTER_CATS], cat, (c) => { cat = c; render(); }), h('button', { class: 'btn sm', onclick: edit }, 'Editar')), tilesBox);
    this.rerender = render;
    render();
  },
};

// ---------- Ajustes individuales (cada uno con un solo slider en la fila de acciones)
export const ADJ_ITEMS = [
  ['brightness', 'Brillo', 'sun'], ['exposure', 'Exposición', 'exposure'], ['contrast', 'Contraste', 'contrast'], ['highlights', 'Luces', 'sun'],
  ['shadows', 'Sombras', 'moon'], ['whites', 'Blancos', 'exposure'], ['blacks', 'Negros', 'moon'], ['saturation', 'Saturación', 'drop'],
  ['vibrance', 'Intensidad', 'drop'], ['temp', 'Temperatura', 'thermo'], ['tint', 'Tinte', 'palette'], ['hue', 'Tono', 'palette'],
  ['sharpen', 'Nitidez', 'sharp', 0], ['clarity', 'Claridad', 'enhance'], ['dehaze', 'Neblina', 'haze'], ['denoise', 'Reducir ruido', 'noise', 0],
  ['grain', 'Grano', 'grain', 0], ['vignette', 'Viñeta', 'vignette'], ['fade', 'Desvanecer', 'haze'], ['glow', 'Brillo difuso', 'sparkle', 0],
];
const adjSingles = ADJ_ITEMS.map(([k, label, ic, min = -100]) => ({
  id: 'adj:' + k, label, icon: ic, inline: true,
  open(ed, panel) {
    panel.append(ed.subRow('adjust', this.id));
    ed.setActionSlider({ label, min, max: 100, def: 0, get: () => Math.round((ed.state.adj[k] || 0) * 100), set: (v) => { ed.state.adj[k] = v / 100; ed.requestRender(); } });
  },
}));

const smartTool = {
  id: 'smartfix', label: 'Auto', icon: 'magic', inline: true,
  reset(ed) { ed.state.boost.smart = 0; ed.setActionSlider(this.param(ed)); ed.requestRender(); },
  param(ed) { return { label: 'Auto', min: 0, max: 100, def: 100, get: () => ed.state.boost.smart, set: (v) => { ed.state.boost.smart = v; ed.requestRender(); } }; },
  open(ed, panel) {
    panel.append(ed.subRow('adjust', this.id));
    ed.state.boost ||= { smart: 0, enhance: 0, flash: 0 };
    // al tocarlo se aplica una sola vez (no se acumula); deshacer/⊘ lo quitan
    if (!ed.state.boost.smart && !ed._reopening) ed.state.boost.smart = 100;
    ed.setActionSlider(this.param(ed));
    ed.requestRender();
  },
};
const enhanceTool = {
  id: 'enhance', label: 'Mejorar calidad', icon: 'enhance', inline: true,
  reset(ed) { ed.state.boost.enhance = 0; ed.setActionSlider(this.param(ed)); ed.requestRender(); },
  param(ed) { return { label: 'Mejorar', min: 0, max: 100, def: 70, get: () => ed.state.boost.enhance, set: (v) => { ed.state.boost.enhance = v; ed.requestRender(); } }; },
  open(ed, panel) {
    panel.append(ed.subRow('adjust', this.id), h('div', { class: 'hint' }, 'Nitidez, claridad y menos ruido, sin cambiar la resolución.'));
    ed.state.boost ||= { smart: 0, enhance: 0, flash: 0 };
    // al tocarlo se aplica una sola vez (no se acumula); deshacer/⊘ lo quitan
    if (!ed.state.boost.enhance && !ed._reopening) ed.state.boost.enhance = 70;
    ed.setActionSlider(this.param(ed));
    ed.requestRender();
  },
};
const flashTool = {
  id: 'flash', label: 'Flash', icon: 'flash', inline: true,
  reset(ed) { ed.state.boost.flash = 0; ed.setActionSlider(this.param(ed)); ed.requestRender(); },
  param(ed) { return { label: 'Flash', min: 0, max: 100, def: 50, get: () => ed.state.boost.flash, set: (v) => { ed.state.boost.flash = v; ed.requestRender(); } }; },
  open(ed, panel) {
    panel.append(ed.subRow('adjust', this.id));
    ed.state.boost ||= { smart: 0, enhance: 0, flash: 0 };
    // al tocarlo se aplica una sola vez (no se acumula); deshacer/⊘ lo quitan
    if (!ed.state.boost.flash && !ed._reopening) ed.state.boost.flash = 50;
    ed.setActionSlider(this.param(ed));
    ed.requestRender();
  },
};

// ---------- HSL
const HSL_NAMES = ['Rojo', 'Naranja', 'Amarillo', 'Verde', 'Aguamarina', 'Azul', 'Morado', 'Magenta'];
const HSL_COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#8e44ff', '#ff2d95'];
const hslTool = {
  id: 'hsl', label: 'HSL', icon: 'palette', inline: true,
  open(ed, panel) {
    let ci = 0, pj = 0;
    const sw = h('div', { class: 'swatches' });
    const params = ['Tono', 'Saturación', 'Luminosidad'].map((n, j) => ({ label: n, min: -100, max: 100, def: 0, get: () => Math.round(ed.state.adj.hsl[ci][j] * 100), set: (v) => { ed.state.adj.hsl[ci][j] = v / 100; ed.requestRender(); } }));
    const pc = ed.paramChips(params, 0);
    pc.addEventListener('click', () => { pj = [...pc.children].findIndex((b) => b.classList.contains('on')); });
    const renderSw = () => { sw.innerHTML = ''; HSL_COLORS.forEach((c, i) => sw.append(h('button', { class: 'sw' + (i === ci ? ' on' : ''), style: { background: c }, title: HSL_NAMES[i], onclick: () => { ci = i; renderSw(); pc.select(Math.max(0, pj)); } }))); };
    panel.append(sw, pc); renderSw();
  },
};

// ---------- Curvas
const curvesTool = {
  id: 'curves', label: 'Curvas', icon: 'reshape', inline: true,
  open(ed, panel) {
    let ch = 'rgb';
    const S = 130;
    const cv = h('canvas', { width: S * 2, height: S * 2, style: { width: S + 'px', height: S + 'px', background: '#111', borderRadius: '10px', touchAction: 'none', display: 'block', margin: '4px auto' } });
    const ctx = cv.getContext('2d');
    const col = { rgb: '#fff', r: '#ff453a', g: '#32d74b', b: '#0a84ff' };
    const draw = () => {
      ctx.clearRect(0, 0, S * 2, S * 2);
      ctx.strokeStyle = '#333'; ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo((i * S * 2) / 4, 0); ctx.lineTo((i * S * 2) / 4, S * 2); ctx.moveTo(0, (i * S * 2) / 4); ctx.lineTo(S * 2, (i * S * 2) / 4); ctx.stroke(); }
      for (const k of ['rgb', 'r', 'g', 'b']) {
        const t = curveTable(ed.state.curves[k]);
        ctx.strokeStyle = col[k]; ctx.globalAlpha = k === ch ? 1 : 0.25; ctx.lineWidth = k === ch ? 3 : 2;
        ctx.beginPath(); for (let i = 0; i < 256; i++) { const x = (i / 255) * S * 2, y = (1 - t[i]) * S * 2; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (const p of ed.state.curves[ch]) { ctx.fillStyle = col[ch]; ctx.beginPath(); ctx.arc(p[0] * S * 2, (1 - p[1]) * S * 2, 9, 0, Math.PI * 2); ctx.fill(); }
    };
    let drag = -1;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp(1 - (e.clientY - r.top) / r.height, 0, 1)]; };
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      const [x, y] = pos(e), pts = ed.state.curves[ch];
      drag = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.06);
      if (drag < 0) { pts.push([x, y]); pts.sort((a, b) => a[0] - b[0]); drag = pts.findIndex((p) => p[0] === x); }
      draw(); ed.requestRender();
    });
    cv.addEventListener('pointermove', (e) => {
      if (drag < 0) return;
      const [x, y] = pos(e), pts = ed.state.curves[ch];
      const isEnd = drag === 0 || drag === pts.length - 1;
      const lo = drag > 0 ? pts[drag - 1][0] + 0.01 : 0, hi = drag < pts.length - 1 ? pts[drag + 1][0] - 0.01 : 1;
      // arrastrar fuera (vertical) elimina punto intermedio
      if (!isEnd && (y < -0.1 || y > 1.1)) { pts.splice(drag, 1); drag = -1; }
      else pts[drag] = [isEnd ? pts[drag][0] : clamp(x, lo, hi), y];
      draw(); ed.requestRender();
    });
    cv.addEventListener('pointerup', () => { drag = -1; });
    cv.addEventListener('dblclick', (e) => { const [x, y] = pos(e); const pts = ed.state.curves[ch]; const i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.06); if (i > 0 && i < pts.length - 1) { pts.splice(i, 1); draw(); ed.requestRender(); } });
    const presets = h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: () => { ed.state.curves[ch] = [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]]; draw(); ed.requestRender(); } }, 'Contraste S'),
      h('button', { class: 'btn sm', onclick: () => { ed.state.curves[ch] = [[0, 0.08], [0.5, 0.52], [1, 0.94]]; draw(); ed.requestRender(); } }, 'Mate'),
      h('button', { class: 'btn sm', onclick: () => { ed.state.curves[ch] = [[0, 0], [1, 1]]; draw(); ed.requestRender(); } }, 'Reiniciar canal'),
      h('button', { class: 'btn sm', onclick: () => { ed.state.curves = defaultCurves(); draw(); ed.requestRender(); } }, 'Reiniciar todo'));
    panel.append(chips([{ id: 'rgb', label: 'RGB' }, { id: 'r', label: 'Rojo' }, { id: 'g', label: 'Verde' }, { id: 'b', label: 'Azul' }], ch, (c) => { ch = c; draw(); }), cv, presets);
    draw();
  },
};

// ---------- Recortar / rotar / voltear / enderezar
const cropTool = {
  id: 'crop', label: 'Recortar', icon: 'crop',
  open(ed, panel) {
    this.rot = 0; this.flipH = false; this.flipV = false; this.straight = 0; this.ratio = null;
    this.rect = { x: 0, y: 0, w: 1, h: 1 };
    ed.plainStage = true; ed.hideOverlays = true;
    this.update(ed);
    const ratios = [{ id: 'free', label: 'Libre' }, { id: 'orig', label: 'Original' }, { id: '1', label: '1:1' }, { id: '0.8', label: '4:5' }, { id: '0.5625', label: '9:16' }, { id: '1.7778', label: '16:9' }, { id: '0.75', label: '3:4' }, { id: '1.3333', label: '4:3' }, { id: '0.6667', label: '2:3' }, { id: '1.5', label: '3:2' }];
    panel.append(
      chips(ratios, 'free', (id) => { this.setRatio(ed, id); }),
      h('div', { class: 'row', style: { margin: '4px 0 8px' } },
        h('button', { class: 'btn sm', onclick: () => { this.rot = (this.rot + 270) % 360; this.update(ed, true); } }, '⟲ 90°'),
        h('button', { class: 'btn sm', onclick: () => { this.rot = (this.rot + 90) % 360; this.update(ed, true); } }, '⟳ 90°'),
        h('button', { class: 'btn sm', onclick: () => { this.flipH = !this.flipH; this.update(ed); } }, '⇋ Voltear H'),
        h('button', { class: 'btn sm', onclick: () => { this.flipV = !this.flipV; this.update(ed); } }, '⇵ Voltear V')),
      h('div', { class: 'hint' }, 'Recortar, rotar 90° y voltear no pierden calidad. Enderezar (slider de arriba) re-muestrea en alta calidad.'));
    ed.setActionSlider({ label: 'Enderezar', min: -45, max: 45, step: 0.5, def: 0, fmt: (v) => v + '°', get: () => this.straight, set: (v) => { this.straight = v; this.update(ed, true); } });
    ed.pointerTool = this.pointer(ed);
  },
  setRatio(ed, id) {
    const W = this.tw, H = this.th;
    if (id === 'free') { this.ratio = null; return ed.requestRender(); }
    const r = id === 'orig' ? ed.base.width / ed.base.height : +id;
    this.ratio = r;
    // rect máximo con ese ratio (en px del canvas transformado)
    const ir = this.inner;
    let w = ir.w * W, hh = w / r; if (hh > ir.h * H) { hh = ir.h * H; w = hh * r; }
    this.rect = { x: 0.5 - w / W / 2, y: 0.5 - hh / H / 2, w: w / W, h: hh / H };
    ed.requestRender();
  },
  transformed(src) {
    const a = (this.straight * Math.PI) / 180, swap = this.rot % 180 !== 0;
    const w0 = swap ? src.height : src.width, h0 = swap ? src.width : src.height;
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const W = Math.round(w0 * c + h0 * s), H = Math.round(w0 * s + h0 * c);
    const out = canvas(W, H), x = out.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.translate(W / 2, H / 2); x.rotate(a + (this.rot * Math.PI) / 180); x.scale(this.flipH ? -1 : 1, this.flipV ? -1 : 1);
    x.drawImage(src, -src.width / 2, -src.height / 2);
    const k = Math.min(w0 / (w0 * c + h0 * s), h0 / (w0 * s + h0 * c));
    return { out, W, H, inner: { w: (k * w0) / W, h: (k * h0) / H } };
  },
  update(ed, resetRect) {
    const t = this.transformed(ed.basePrev);
    ed.toolSrc = t.out; ed.toolSrcDirty = true; ed.toolDims = [t.W, t.H];
    this.tw = t.W; this.th = t.H; this.inner = t.inner;
    if (resetRect || this.straight) {
      if (this.ratio) this.setRatio(ed, String(this.ratio));
      else this.rect = { x: 0.5 - t.inner.w / 2, y: 0.5 - t.inner.h / 2, w: t.inner.w, h: t.inner.h };
    }
    ed.layout();
  },
  pointer(ed) {
    const self = this;
    let drag = null;
    return {
      down(p) {
        const r = self.rect, x = p.nx, y = p.ny, tol = 0.06;
        const corners = { tl: [r.x, r.y], tr: [r.x + r.w, r.y], bl: [r.x, r.y + r.h], br: [r.x + r.w, r.y + r.h] };
        for (const [k, c] of Object.entries(corners)) if (Math.abs(c[0] - x) < tol && Math.abs(c[1] - y) < tol) { drag = { k, r0: { ...r }, x, y }; return; }
        if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) drag = { k: 'move', r0: { ...r }, x, y };
      },
      move(p) {
        if (!drag) return;
        const dx = p.nx - drag.x, dy = p.ny - drag.y, r0 = drag.r0;
        let { x, y, w, h: hh } = r0;
        if (drag.k === 'move') { x = clamp(r0.x + dx, 0, 1 - r0.w); y = clamp(r0.y + dy, 0, 1 - r0.h); }
        else {
          if (drag.k.includes('l')) { x = clamp(r0.x + dx, 0, r0.x + r0.w - 0.05); w = r0.x + r0.w - x; }
          if (drag.k.includes('r')) w = clamp(r0.w + dx, 0.05, 1 - r0.x);
          if (drag.k.includes('t')) { y = clamp(r0.y + dy, 0, r0.y + r0.h - 0.05); hh = r0.y + r0.h - y; }
          if (drag.k.includes('b')) hh = clamp(r0.h + dy, 0.05, 1 - r0.y);
          if (self.ratio) {
            const rr = (self.ratio * self.th) / self.tw; // ratio en coords normalizadas
            hh = w / rr; if (y + hh > 1) { hh = 1 - y; w = hh * rr; }
            if (drag.k.includes('t')) y = r0.y + r0.h - hh;
            if (drag.k.includes('l')) x = r0.x + r0.w - w;
          }
        }
        self.rect = { x, y, w, h: hh };
      },
      up() { drag = null; },
    };
  },
  drawUI(ed, ctx, ui) {
    const g = ed.geo, r = this.rect, ir = g.img;
    const X = ir.x + r.x * ir.w, Y = ir.y + r.y * ir.h, W = r.w * ir.w, H = r.h * ir.h;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.beginPath(); ctx.rect(0, 0, g.SW, g.SH); ctx.rect(X, Y, W, H); ctx.fill('evenodd');
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * ui; ctx.strokeRect(X, Y, W, H);
    ctx.lineWidth = 1 * ui; ctx.strokeStyle = 'rgba(255,255,255,.5)';
    for (let i = 1; i < 3; i++) { ctx.beginPath(); ctx.moveTo(X + (W * i) / 3, Y); ctx.lineTo(X + (W * i) / 3, Y + H); ctx.moveTo(X, Y + (H * i) / 3); ctx.lineTo(X + W, Y + (H * i) / 3); ctx.stroke(); }
    ctx.fillStyle = '#fff'; const s = 14 * ui;
    for (const [cx, cy] of [[X, Y], [X + W, Y], [X, Y + H], [X + W, Y + H]]) ctx.fillRect(cx - s / 2, cy - s / 2, s, s);
    ctx.restore();
  },
  async apply(ed) {
    const b = busy('Aplicando recorte a resolución completa…');
    try {
      await new Promise((r) => setTimeout(r, 20));
      const src = ed.base;
      const noTransform = !this.straight && !this.rot && !this.flipH && !this.flipV;
      const t = noTransform ? { out: src, W: src.width, H: src.height } : this.transformed(src);
      const r = this.rect;
      const x = Math.round(r.x * t.W), y = Math.round(r.y * t.H), w = Math.round(r.w * t.W), hh = Math.round(r.h * t.H);
      if (noTransform && x === 0 && y === 0 && w === src.width && hh === src.height) return;
      const c = canvas(w, hh);
      c.getContext('2d').drawImage(t.out, x, y, w, hh, 0, 0, w, hh);
      ed.setBase(c, { noHistory: true });
    } finally { b.close(); }
  },
};

// ---------- Efectos
const effectsTool = {
  id: 'effects', label: 'Efectos', icon: 'effects', inline: true,
  reset(ed) { ed.state.effect = { ...ed.state.effect, id: 0 }; this.rerender && this.rerender(); },
  open(ed, panel) {
    const tilesBox = h('div', { class: 'tiles' });
    ed.setActionSlider({ label: 'Intensidad', min: 0, max: 100, def: 50, get: () => Math.round(ed.state.effect.amount * 100), set: (v) => { ed.state.effect.amount = v / 100; ed.requestRender(); } });
    const render = () => {
      tilesBox.innerHTML = '';
      const src = thumbSource(ed);
      for (const e of EFFECTS.filter((x) => x.id)) {
        tilesBox.append(tile(e.name, renderThumb(src, { effect: e.id ? { id: e.id, amount: 0.6 } : null }), ed.state.effect.id === e.id, () => { ed.state.effect = { ...ed.state.effect, id: e.id }; ed.requestRender(); render(); }));
      }
    };
    const colors = h('div', { class: 'row' }, h('span', { class: 'hint' }, 'Duotono:'),
      h('input', { type: 'color', value: '#1a0d4d', oninput: (e) => { ed.state.effect.a = hex3(e.target.value); ed.requestRender(); } }),
      h('input', { type: 'color', value: '#ffbf66', oninput: (e) => { ed.state.effect.b = hex3(e.target.value); ed.requestRender(); } }));
    panel.append(tilesBox, colors);
    this.rerender = render;
    render();
  },
};
const hex3 = (hx) => { const n = parseInt(hx.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

// ---------- Marcos
const FRAMES = [{ id: 'none', name: 'Ninguno', e: '∅' }, { id: 'border', name: 'Borde', e: '▢' }, { id: 'polaroid', name: 'Polaroid', e: '🖼️' }, { id: 'film', name: 'Película', e: '🎞️' }, { id: 'rounded', name: 'Redondeado', e: '⬜' }, { id: 'shadow', name: 'Tarjeta', e: '🃏' }];
const framesTool = {
  id: 'frames', label: 'Marcos', icon: 'frame', inline: true,
  open(ed, panel) {
    const tilesBox = h('div', { class: 'tiles' });
    const render = () => {
      tilesBox.innerHTML = '';
      for (const f of FRAMES) tilesBox.append(tile(f.name, f.e, ed.state.frame.id === f.id, () => { ed.state.frame.id = f.id; if (f.id === 'shadow' && !ed.state.canvas.aspect) { ed.state.canvas.bg = 'color'; ed.state.canvas.color = '#f2f2f2'; } ed.layout(); render(); }));
    };
    panel.append(tilesBox,
      swatches(['#ffffff', '#000000', '#f3e6c8', '#ffd6e0', '#cfe8ff', '#d8f5d0', '#b3001b', '#1f3b73'], ed.state.frame.color, (c) => { ed.state.frame.color = c || '#fff'; ed.requestRender(); }));
    ed.setActionSlider({ label: 'Grosor', min: 1, max: 20, def: 4, get: () => Math.round(ed.state.frame.size * 100), set: (v) => { ed.state.frame.size = v / 100; ed.layout(); } });
    render();
  },
};

// ---------- Lienzo (formato y fondo)
const canvasTool = {
  id: 'canvas', label: 'Lienzo', icon: 'canvas', inline: true,
  open(ed, panel) {
    const c = ed.state.canvas;
    const bgChips = chips([{ id: 'color', label: 'Color' }, { id: 'blur', label: 'Desenfocado' }, { id: 'image', label: 'Imagen' }], c.bg, async (id) => {
      if (id === 'image') {
        const { pickFiles, loadImageFile } = await import('../core/ui.js');
        const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return;
        c.image = await loadImageFile(f);
      }
      c.bg = id; ed.requestRender();
    });
    panel.append(
      chips(ASPECTS, c.aspect, (id) => { c.aspect = id; ed.layout(); }),
      bgChips,
      swatches(['#ffffff', '#000000', '#f2f2f2', '#ffd6e0', '#cfe8ff', '#fff4c2', '#d8f5d0', '#2b2b2b'], c.color, (col) => { c.color = col || '#fff'; c.bg = 'color'; bgChips.setActive('color'); ed.requestRender(); }));
    ed.setActionSlider({ label: 'Margen', min: 0, max: 30, def: 0, get: () => Math.round(c.margin * 100), set: (v) => { c.margin = v / 100; ed.layout(); } });
  },
};

const selectTool = {
  id: 'select', label: 'Seleccionar', icon: 'select', history: false, inline: true,
  open(ed, panel) { panel.append(soonBox('Próximamente: selecciona sujeto, cielo o fondo con IA para aplicar ajustes sólo a esa zona. De momento puedes usar los pinceles de Retoques › Pincel.')); },
};

export const basicTools = [autoTool, templatesTool, filtersTool, ...adjSingles, smartTool, enhanceTool, flashTool, hslTool, curvesTool, cropTool, effectsTool, framesTool, canvasTool, selectTool];
export { icon };
