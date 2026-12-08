// Editor de foto — núcleo: escenario, render no destructivo, historial, exportación sin pérdida.
import { h, $, toast, busy, canvas, cloneCanvas, scaledCanvas, canvasToBlob, saveBlob, loadImageFile, canvasFits, tabsBar, clamp, choose, modal } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { GLRenderer, defaultAdj, addAdj, isAdjIdentity, curvesLUT, curvesIdentity, defaultCurves, renderFull, EFFECTS_NEED_MIPS, sharedRenderer, IS_IOS, releaseCanvas } from '../core/gl.js';
import { Snap, PIXEL_BUDGET } from './snap.js';
import { saveSession, clearSession, serializeState, deserializeState } from '../core/session.js';
import { getFilter, aspectValue } from '../core/presets.js';
import { OverlayController, drawObj } from '../core/overlay.js';
import { basicTools, ADJ_ITEMS, analyze, autoAdjust } from './tools-basic.js';
import { beautyTools } from './tools-beauty.js';
import { objectTools } from './tools-objects.js';
import { overlayTool } from './tools-overlay.js';
import { cloudTools } from './tools-cloud.js';
import { selectiveTool } from './tools-selective.js';

const PREV_MAX = 2048;

export function defaultState() {
  return {
    adj: defaultAdj(), filter: { id: 'none', amount: 1 }, effect: { id: 0, amount: 0.5 }, curves: defaultCurves(),
    frame: { id: 'none', color: '#ffffff', size: 0.04 }, canvas: { aspect: null, bg: 'color', color: '#ffffff', margin: 0, image: null },
    overlays: [], boost: { smart: 0, enhance: 0, flash: 0 },
  };
}
export const BOOSTS = {
  enhance: { sharpen: 0.3, clarity: 0.2, denoise: 0.3, dehaze: 0.05, vibrance: 0.05 },
  flash: { exposure: 0.12, shadows: 0.55, highlights: -0.2, vibrance: 0.1, clarity: 0.05 },
};
export function cloneState(s) {
  const c = { ...s };
  c.adj = structuredClone(s.adj); c.filter = { ...s.filter }; c.effect = { ...s.effect }; c.curves = structuredClone(s.curves);
  c.frame = { ...s.frame }; c.canvas = { ...s.canvas }; c.boost = { smart: 0, enhance: 0, flash: 0, ...s.boost };
  c.overlays = s.overlays.map((o) => ({ ...o, paths: o.paths ? o.paths.map((p) => ({ ...p, pts: p.pts.slice() })) : undefined }));
  return c;
}

export class PhotoEditor {
  constructor(root, { onExit }) {
    this.root = root; this.onExit = onExit;
    this.state = defaultState();
    this.history = []; this.hIndex = -1;
    this.tool = null; this.toolSrc = null; this.disp = null; this.pointerTool = null;
    this.view = { z: 1, tx: 0, ty: 0 };
    this.pointers = new Map();
    this.tools = [...basicTools, ...beautyTools, ...objectTools, overlayTool, selectiveTool, ...cloudTools];
    this.autoFn = (c) => autoAdjust(analyze(c));
    this.buildUI();
    this.ov = new OverlayController({
      getObjects: () => this.state.overlays,
      getSize: () => ({ W: this.geo.SW, H: this.geo.SH }),
      onChange: (kind, o) => {
        if (kind === 'delete') { this.state.overlays = this.state.overlays.filter((x) => x !== o); this.commit('Borrar capa'); }
        if (kind === 'commit') this.commit('Mover capa');
        this.requestRender();
      },
      onSelect: (o) => { this.requestRender(); this.onOverlaySelect && this.onOverlaySelect(o); },
      onEdit: (o) => this.editOverlay && this.editOverlay(o),
    });
    this._ro = new ResizeObserver(() => this.layout());
    this._ro.observe(this.wrap);
  }

  // ---------------- UI
  buildUI() {
    const back = h('button', { class: 'tb-btn', onclick: () => this.exit() }, icon('back'));
    this.btnUndo = h('button', { class: 'tb-btn', onclick: () => this.undo(), disabled: true }, icon('undo'));
    this.btnRedo = h('button', { class: 'tb-btn', onclick: () => this.redo(), disabled: true }, icon('redo'));
    const cmp = h('button', { class: 'tb-btn', title: 'Mantén para ver el original' }, icon('compare'));
    // el original se muestra con su tamaño/proporción reales aunque la foto se haya recortado
    const startCmp = (e) => {
      e.preventDefault(); this.comparing = true;
      const o = this.origPrev, b = this.basePrev;
      if (o && b && Math.abs(o.width / o.height - b.width / b.height) > 0.004) { this.cmpDims = [o.width, o.height]; this.layout(); } else this.requestRender();
    };
    const endCmp = () => { if (this.comparing) { this.comparing = false; if (this.cmpDims) { this.cmpDims = null; this.layout(); } else this.requestRender(); } };
    cmp.addEventListener('pointerdown', startCmp); cmp.addEventListener('pointerup', endCmp); cmp.addEventListener('pointerleave', endCmp);
    const exp = h('button', { class: 'btn-export', onclick: () => this.exportDialog() }, 'Exportar');
    const center = h('button', { class: 'tb-btn', title: 'Centrar / recuperar imagen', onclick: () => this.recover(true) }, icon('center'));
    this.topbar = h('div', { class: 'topbar' }, back, h('div', { class: 'grow' }), center, exp);
    // fila de acciones (como en las apps nativas): deshacer · rehacer · control deslizante · comparar
    this.actionSl = h('div', { class: 'as' });
    this.btnReset = h('button', { class: 'tb-btn hidden', title: 'Quitar lo aplicado en esta herramienta', onclick: () => this.resetTool() }, icon('none'));
    this.actionRow = h('div', { class: 'actionrow' }, this.btnUndo, this.btnRedo, this.btnReset, this.actionSl, cmp);
    this.mergeBtn = h('button', { class: 'merge-btn hidden', onclick: () => this.mergeLayers() }, icon('layers'), h('span', {}, 'Fusionar capas'));

    this.bgC = h('canvas', { class: 'bg' });
    this.glC = h('canvas', { class: 'gl' });
    this.ovC = h('canvas', { class: 'ov' });
    this.stage = h('div', { class: 'stage' }, this.bgC, this.glC, this.ovC);
    this.cmpLabel = h('div', { class: 'compare-label hidden' }, 'Original');
    this.wrap = h('div', { class: 'stage-wrap checker' }, this.stage, this.cmpLabel, this.mergeBtn);
    this.gl = new GLRenderer(this.glC);
    this.gl.onRestore = () => { this._texKey = null; this.requestRender(); };
    this._vis = () => { if (document.visibilityState === 'visible') setTimeout(() => this.recover(false), 300); };
    document.addEventListener('visibilitychange', this._vis);

    this.panelTitle = h('div', { class: 'title' });
    this.panelHead = h('div', { class: 'toolbar hidden' },
      h('button', { class: 'tb-btn', onclick: () => this.closeTool(false) }, icon('close')), this.panelTitle,
      h('button', { class: 'tb-btn', onclick: () => this.closeTool(true) }, icon('check')));
    this.panel = h('div', { class: 'panel' });
    this.tabsBox = h('div');
    this.bottom = h('div', { class: 'bottom' }, this.actionRow, this.panel, this.panelHead, this.tabsBox);
    this.root.append(this.topbar, this.wrap, this.bottom);
    this.showMainTabs();

    // gestos en toda la zona de la foto (no sólo sobre la imagen)
    const W = this.wrap, skip = (e) => e.target.closest && e.target.closest('.merge-btn');
    W.addEventListener('pointerdown', (e) => { if (!skip(e)) this.onPointer('down', e); });
    W.addEventListener('pointermove', (e) => this.onPointer('move', e));
    W.addEventListener('pointerup', (e) => this.onPointer('up', e));
    W.addEventListener('pointercancel', (e) => this.onPointer('up', e));
    W.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { this.hover = null; this.requestRender(); } });
    this.wrap.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  }

  mainTabs() {
    return [
      { id: 'auto', label: 'Retoque IA' }, { id: 'templates', label: 'Plantillas' }, { id: 'g:beauty', label: 'Retoques' },
      { id: 'filters', label: 'Filtros' }, { id: 'g:adjust', label: 'Ajustar' }, { id: 'g:remove', label: 'Remover' },
      { id: 'effects', label: 'Efectos' }, { id: 'overlay', label: 'Superposición' }, { id: 'g:create', label: 'Texto y más' }, { id: 'g:ai', label: 'IA' },
      { id: 'g:layout', label: 'Marcos y lienzo' },
    ];
  }
  groups() {
    return {
      beauty: [
        { id: 'look', label: 'Look IA', icon: 'look', soon: true }, { id: 'face', label: 'Cara', icon: 'face' },
        { id: 'reshape', label: 'Reshape', icon: 'reshape' }, { id: 'makeup', label: 'Maquillaje', icon: 'makeup' }, { id: 'retouch', label: 'Retoque piel', icon: 'heal' },
        { id: 'wrinkles', label: 'Arrugas', icon: 'wrinkle' }, { id: 'facelift', label: 'Facelift', icon: 'lift' }, { id: 'hideface', label: 'Ocultar cara', icon: 'hide' },
        { id: 'skintone', label: 'Tono de piel', icon: 'skin' }, { id: 'expression', label: 'Expresión', icon: 'smile' }, { id: 'body', label: 'Cuerpo manual', icon: 'body' },
        { id: 'brush', label: 'Pincel', icon: 'brush' },
      ],
      adjust: [
        { id: 'crop', label: 'Recortar', icon: 'crop' }, { id: 'selective', label: 'Selectivo', icon: 'target' },
        { id: 'smartfix', label: 'Auto', icon: 'magic' }, ...ADJ_ITEMS.map(([k, label, ic]) => ({ id: 'adj:' + k, label, icon: ic })),
        { id: 'hsl', label: 'HSL', icon: 'palette' }, { id: 'curves', label: 'Curvas', icon: 'reshape' },
        { id: 'enhance', label: 'Mejorar calidad', icon: 'enhance' }, { id: 'enhanceface', label: 'Mejorar cara', icon: 'face' }, { id: 'flash', label: 'Flash', icon: 'flash' },
        { id: 'deshine', label: 'Quitar brillo', icon: 'skin' }, { id: 'select', label: 'Seleccionar', icon: 'select', soon: true },
      ],
      create: [{ id: 'text', label: 'Texto', icon: 'text' }, { id: 'stickers', label: 'Stickers', icon: 'sticker' }, { id: 'draw', label: 'Dibujar', icon: 'brush' }],
      layout: [{ id: 'frames', label: 'Marcos', icon: 'frame' }, { id: 'canvas', label: 'Lienzo', icon: 'canvas' }, { id: 'crop', label: 'Recortar', icon: 'crop' }],
      remove: [{ id: 'remove', label: 'Normal', icon: 'eraser' }, { id: 'magicremove', label: 'Mágico', icon: 'magic' }, { id: 'mosaic', label: 'Mosaico', icon: 'mosaic' }],
      ai: [
        { id: 'cutout', label: 'Recorte de fondo', icon: 'cutout' }, { id: 'expand', label: 'Expandir', icon: 'expand' }, { id: 'aiedit', label: 'Editor IA', icon: 'ai', soon: true },
        { id: 'art', label: 'Arte IA', icon: 'palette', soon: true }, { id: 'avatar', label: 'Avatares', icon: 'avatar', soon: true },
      ],
    };
  }
  /** Fila de herramientas (iconos) de un grupo; activeId resaltado */
  subRow(group, activeId) {
    const sub = h('div', { class: 'tabs subtools' });
    let act = null;
    for (const it of this.groups()[group]) {
      const b = h('button', { class: 'tab' + (it.id === activeId ? ' on' : ''), onclick: () => this.openTool(it.id) }, icon(it.icon), h('span', {}, it.label), it.soon ? h('span', { class: 'soon' }, 'pronto') : null);
      if (it.id === activeId) act = b;
      sub.append(b);
    }
    this.glide(sub, 'sub:' + group, act);
    return sub;
  }
  /** Pestañas de texto inferiores */
  mainRow(activeTab) {
    const main = h('div', { class: 'ttabs' });
    for (const t of this.mainTabs()) {
      const on = t.id === activeTab;
      const b = h('button', { class: 'ttab' + (on ? ' on' : ''), onclick: () => this.onMainTab(t.id) }, t.label);
      main.append(b);
      if (on) main._act = b;
    }
    this.glide(main, 'main', main._act);
    return main;
  }
  /** Conserva la posición de una fila al redibujarla y la desliza suavemente hasta el elemento activo */
  glide(row, key, act) {
    this._scrolls ||= {};
    row.addEventListener('scroll', () => { this._scrolls[key] = row.scrollLeft; }, { passive: true });
    requestAnimationFrame(() => {
      if (this._scrolls[key] != null) row.scrollLeft = this._scrolls[key];
      if (act) {
        const target = Math.max(0, act.offsetLeft - row.clientWidth / 2 + act.clientWidth / 2);
        if (Math.abs(target - row.scrollLeft) > 2) row.scrollTo({ left: target, behavior: 'smooth' });
      }
    });
  }
  async onMainTab(id) {
    if (this.tool) { if (!this.tool.inline) return; await this.closeTool(true); }
    if (id.startsWith('g:')) this.showMainTabs(id.slice(2)); else this.openTool(id);
  }
  /** Barra inferior: fila de herramientas del grupo activo + pestañas de texto */
  showMainTabs(group = this.currentGroup || 'beauty') {
    this.currentGroup = group;
    this.tabsBox.innerHTML = '';
    this.tabsBox.append(this.subRow(group), this.mainRow('g:' + group));
  }
  showGroup(g) { this.showMainTabs(g); }
  groupOf(id) {
    const gs = this.groups();
    if (this.currentGroup && gs[this.currentGroup].some((t) => t.id === id)) return this.currentGroup;
    return Object.keys(gs).find((g) => gs[g].some((t) => t.id === id)) || null;
  }

  // ---------------- control deslizante de la fila de acciones
  /** p = {label, min, max, step, def, fmt, get(), set(v)} o null. list = parámetros elegibles tocando el nombre */
  setActionSlider(p, list = null) {
    this.actionSl.innerHTML = '';
    this._paramList = list;
    if (!p) return;
    const inp = h('input', { type: 'range', min: p.min ?? -100, max: p.max ?? 100, step: p.step ?? 1 });
    inp.value = p.get();
    const out = h('span', { class: 'as-val' });
    const multi = list && list.length > 1;
    const lab = h('button', { class: 'as-label' + (multi ? ' multi' : '') }, p.label, multi ? ' ▾' : '');
    const show = () => { const v = +inp.value; out.textContent = p.fmt ? p.fmt(v) : Math.round(v); out.classList.toggle('changed', v !== (p.def ?? 0)); };
    inp.addEventListener('input', () => { show(); p.set(+inp.value); });
    lab.addEventListener('dblclick', () => { inp.value = p.def ?? 0; show(); p.set(+inp.value); });
    if (multi) lab.addEventListener('click', (e) => { e.stopPropagation(); this.paramMenu(list, p, lab); });
    show();
    this.actionSl.append(lab, inp, out);
  }
  /** Menú para elegir qué parámetro controla el slider (Tamaño, Intensidad, Dureza…) */
  paramMenu(list, cur, anchor) {
    document.querySelector('.param-menu')?.remove();
    const r = anchor.getBoundingClientRect();
    const menu = h('div', { class: 'param-menu', style: { left: r.left + 'px', bottom: innerHeight - r.top + 6 + 'px' } });
    for (const p of list) menu.append(h('button', { class: p === cur ? 'on' : '', onclick: () => { menu.remove(); this.setActionSlider(p, list); } }, p.label));
    document.body.append(menu);
    const close = (e) => { if (!menu.contains(e.target)) { menu.remove(); removeEventListener('pointerdown', close, true); } };
    setTimeout(() => addEventListener('pointerdown', close, true), 0);
  }
  /** Parámetros de la herramienta: se eligen tocando el nombre a la izquierda del slider.
   *  Con {chips:true} se muestran como fila de botones (p. ej. Cara, con muchos controles). */
  paramChips(params, initial = 0, { chips = false } = {}) {
    if (!chips) { if (params.length) this.setActionSlider(params[initial], params); const e = h('span'); e.select = (i) => this.setActionSlider(params[i], params); return e; }
    const box = h('div', { class: 'hscroll params' });
    const sel = (i) => { [...box.children].forEach((b, k) => b.classList.toggle('on', k === i)); this.setActionSlider(params[i]); };
    params.forEach((p, i) => box.append(h('button', { class: 'chip', onclick: () => sel(i) }, p.label)));
    if (params.length) sel(initial);
    box.select = sel;
    return box;
  }
  /** Fila compacta de opciones con icono (modos de una herramienta). extraFor(id) añade un botón tras el activo. */
  iconRow(items, active, onSelect, extraFor, { repeat = false } = {}) {
    const row = h('div', { class: 'tabs subtools mini' });
    const render = (act) => {
      row.innerHTML = '';
      for (const it of items) {
        row.append(h('button', { class: 'tab' + (it.id === act ? ' on' : ''), onclick: () => { if (it.id !== act || repeat) { render(it.id); onSelect(it.id); } } }, icon(it.icon), h('span', {}, it.label)));
        if (it.id === act && extraFor) { const x = extraFor(it.id); if (x) row.append(x); }
      }
    };
    render(active);
    row.setActive = render;
    return row;
  }
  /** ⊘: quita lo que aplicó la herramienta abierta */
  async resetTool() {
    const t = this.tool; if (!t) return;
    if (t.reset) { t.reset(this); this.requestRender(); return; }
    if (t.inline) {
      this.state = cloneState(this.toolSnap);
      const id = t.id; this.tool = null; this.panel.innerHTML = '';
      await this.openTool(id);
      this.requestRender();
    }
  }
  hasLayers() {
    const st = this.state;
    return !isAdjIdentity(this.effectiveAdj(st)) || !curvesIdentity(st.curves) || !!st.effect.id || st.overlays.some((o) => o.type !== 'drawing' || o.paths?.length);
  }
  updateMergeBtn() { this.mergeBtn.classList.toggle('hidden', !!(this.tool && !this.tool.inline) || !this.hasLayers()); }

  // ---------------- fusionar capas
  async mergeLayers() {
    if (this.tool) { if (!this.tool.inline) return toast('Termina primero la herramienta abierta (✓)'); await this.closeTool(true); }
    const st = this.state;
    const adj = this.effectiveAdj(st);
    if (isAdjIdentity(adj) && curvesIdentity(st.curves) && !st.effect.id && !st.overlays.length) return toast('No hay capas ni ajustes que fusionar');
    const b = busy('Fusionando capas…');
    try {
      await new Promise((r) => setTimeout(r, 20));
      const base = this.base;
      let out = this.renderAdjustedFull(st, base);
      if (out === base) { out = canvas(base.width, base.height); out.getContext('2d').drawImage(base, 0, 0); }
      if (st.overlays.length) {
        const geo = this.computeGeo(base.width, base.height), x = out.getContext('2d');
        x.save(); x.translate(-geo.img.x, -geo.img.y);
        for (const o of st.overlays) drawObj(x, o, geo.SW, geo.SH);
        x.restore();
      }
      st.adj = defaultAdj(); st.boost = { smart: 0, enhance: 0, flash: 0 }; st.filter = { id: 'none', amount: 1 }; st.effect = { id: 0, amount: 0.5 }; st.curves = defaultCurves(); st.overlays = [];
      this.ov.select(null);
      this.setBase(out, { label: 'Fusionar capas' });
      toast('Ajustes, filtros, textos y stickers fusionados en la imagen');
    } catch (e) { toast('Error: ' + e.message); } finally { b.close(); }
  }

  // ---------------- carga
  async load(file) {
    const b = busy('Abriendo foto…');
    try {
      this.file = file;
      const bmp = await loadImageFile(file);
      const W = bmp.width, H = bmp.height;
      if (!canvasFits(W, H)) {
        b.close();
        const ok = await choose(`Esta foto (${W}×${H}) supera el límite de este navegador.`, [
          { id: 'down', label: 'Abrir reducida', desc: 'Se reducirá al máximo que admite el dispositivo' }, { id: 'no', label: 'Cancelar' }]);
        if (ok !== 'down') return this.exit();
      }
      let base = canvas(W, H);
      if (!canvasFits(W, H)) { let s = 1; while (!canvasFits(Math.round(W * s), Math.round(H * s)) && s > 0.2) s *= 0.85; base = canvas(W * s, H * s); }
      base.getContext('2d').drawImage(bmp, 0, 0, base.width, base.height);
      this.origPrev = scaledCanvas(base, PREV_MAX);
      this.origType = file.type;
      this.setBase(base, { noHistory: true });
      this.origSnap = this.cur;
      this.pushHistory('Abrir');
      this.layout();
      toast(`${W} × ${H} px · se exporta a resolución completa`);
    } catch (err) {
      console.error(err); toast('No se pudo abrir la imagen: ' + err.message, 4000);
    } finally { b.close(); }
  }

  setBase(c, { noHistory = false, label = 'Editar' } = {}) {
    this.setCur(new Snap(c));
    if (!noHistory) this.pushHistory(label);
  }
  /** Activa una instantánea (su canvas debe estar disponible) */
  setCur(snap) {
    const old = this.cur;
    this.cur = snap; snap.used = performance.now();
    (this.snaps ||= new Set()).add(snap);
    this.base = snap.c;
    if (old !== snap || !this.basePrev) { if (this.basePrev && this.basePrev !== this.origPrev) releaseCanvas(this.basePrev); this.basePrev = scaledCanvas(snap.c, PREV_MAX); }
    this.prevScale = this.basePrev.width / snap.c.width;
    this.srcVersion = (this.srcVersion || 0) + 1;
    this.faces = null; this.segCache = null;
    this.layout();
    this.manageMemory();
    this.scheduleSave();
  }
  /** Comprime y libera las instantáneas que no se usan para no agotar la memoria (sobre todo en iPhone) */
  manageMemory() {
    const ref = new Set([this.cur]);
    for (const e of this.history) ref.add(e.snap);
    for (const e of [...(this.toolUndo || []), ...(this.toolRedo || [])]) if (e.snap) ref.add(e.snap);
    if (this.toolBase0) ref.add(this.toolBase0);
    if (this.origSnap) ref.add(this.origSnap);
    for (const s of this.snaps) if (!ref.has(s)) { if (s.c) releaseCanvas(s.c); s.c = null; this.snaps.delete(s); }
    let used = 0;
    const keep = new Set();
    for (const s of [...ref].sort((a, b) => (a === this.cur ? -1 : b === this.cur ? 1 : b.used - a.used))) {
      if (!s.c) continue;
      const bytes = s.w * s.h * 4;
      if (s === this.cur || used + bytes <= PIXEL_BUDGET) { keep.add(s); used += bytes; }
    }
    this._keep = keep;
    for (const s of ref) if (s.c && !keep.has(s)) s.release(() => s !== this.cur && !this._keep.has(s));
  }
  /** Parchea una zona de la imagen dentro de una herramienta (curar, remover) guardando el antes/después */
  toolPatch(rect, draw, tag) {
    if (!this.toolOwned) {
      // copia al escribir: la instantánea original queda intacta para "Cancelar"
      const c = canvas(this.base.width, this.base.height); c.getContext('2d').drawImage(this.base, 0, 0);
      this.setCur(new Snap(c)); this.toolOwned = true;
    }
    const x = this.base.getContext('2d');
    const r = { x: Math.max(0, Math.floor(rect.x)), y: Math.max(0, Math.floor(rect.y)) };
    r.w = Math.min(this.base.width - r.x, Math.ceil(rect.w)); r.h = Math.min(this.base.height - r.y, Math.ceil(rect.h));
    const before = x.getImageData(r.x, r.y, r.w, r.h);
    draw(x);
    const after = x.getImageData(r.x, r.y, r.w, r.h);
    this.toolUndo.push({ patch: { r, before, after, tag } }); if (this.toolUndo.length > 40) this.toolUndo.shift();
    this.toolRedo = [];
    this.patchDone(r);
  }
  patchDone(r) {
    this.cur.touch();
    const s = this.prevScale, px = this.basePrev.getContext('2d');
    const x0 = Math.floor(r.x * s) - 1, y0 = Math.floor(r.y * s) - 1, x1 = Math.ceil((r.x + r.w) * s) + 1, y1 = Math.ceil((r.y + r.h) * s) + 1;
    px.imageSmoothingQuality = 'high';
    px.drawImage(this.base, x0 / s, y0 / s, (x1 - x0) / s, (y1 - y0) / s, x0, y0, x1 - x0, y1 - y0);
    this.srcVersion++; this.faces = null; this.segCache = null;
    if (this.toolSrc) { this.toolSrc = this.basePrev; this.toolSrcDirty = true; }
    this.updateHistBtns(); this.requestRender(); this.scheduleSave();
  }
  /** Recupera la vista (y la imagen si iOS la descartó de la memoria de vídeo) */
  async recover(manual) {
    if (!this.cur) return;
    if (this.gl.isLost()) {
      const c = h('canvas', { class: 'gl' }); this.glC.replaceWith(c); this.glC = c;
      this.gl = new GLRenderer(c); this.gl.onRestore = () => { this._texKey = null; this.requestRender(); };
    }
    if (!this.cur.c) { await this.cur.canvas(); this.base = this.cur.c; }
    if (!this.basePrev || !this.basePrev.width) this.basePrev = scaledCanvas(this.base, PREV_MAX);
    this._texKey = null;
    if (manual) this.view = { z: 1, tx: 0, ty: 0 };
    this.layout();
    if (manual) toast('Imagen centrada');
  }
  // ---------------- guardado automático (para "seguir editando" si la app se cierra)
  scheduleSave() {
    if (this.noAutosave) return;
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => this.saveNow(), IS_IOS ? 2500 : 1500);
  }
  async saveNow() {
    if (!this.cur || this._saving) { if (this._saving) this.scheduleSave(); return; }
    this._saving = true;
    try {
      const snap = this.cur;
      const blob = await snap.encode();
      await saveSession('photo', {
        name: this.file?.name || 'foto', type: this.origType, file: this.file, recentId: this.recentId || null, w: snap.w, h: snap.h, base: blob,
        untouched: snap === this.origSnap && snap.ver === 0,
        state: await serializeState(this.tool ? this.toolSnap : this.state), time: Date.now(),
      });
    } catch (e) { console.warn('autosave', e); }
    finally { this._saving = false; }
  }
  /** Restaura una sesión guardada */
  async restoreSession(sess) {
    const b = busy('Recuperando tu edición…');
    try {
      this.file = sess.file instanceof Blob ? new File([sess.file], sess.name, { type: sess.type }) : null;
      this.origType = sess.type;
      const bmp = await createImageBitmap(sess.base, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const c = canvas(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); bmp.close && bmp.close();
      this.state = await deserializeState(sess.state, defaultState());
      if (this.file) { try { const ob = await loadImageFile(this.file); this.origPrev = scaledCanvas(ob, PREV_MAX); ob.close && ob.close(); } catch { /* */ } }
      this.setBase(c, { noHistory: true });
      this.origPrev ||= this.basePrev;
      if (sess.untouched) this.origSnap = this.cur;
      this.pushHistory('Recuperado');
      toast('Edición recuperada');
    } catch (e) { console.error(e); toast('No se pudo recuperar: ' + e.message, 4000); }
    finally { b.close(); }
  }

  // ---------------- geometría del escenario
  computeGeo(iw, ih, plain = false) {
    const st = this.state, m = Math.min(iw, ih);
    let pl = 0, pr = 0, pt = 0, pb = 0;
    const fr = plain ? { id: 'none' } : st.frame;
    if (fr.id === 'border' || fr.id === 'rounded') pl = pr = pt = pb = Math.round(m * fr.size);
    if (fr.id === 'polaroid') { pl = pr = pt = Math.round(m * 0.06); pb = Math.round(m * 0.24); }
    if (fr.id === 'film') { pl = pr = Math.round(m * 0.025); pt = pb = Math.round(m * 0.11); }
    if (fr.id === 'shadow') pl = pr = pt = pb = Math.round(m * 0.08);
    const cw = iw + pl + pr, ch = ih + pt + pb;
    let SW = cw, SH = ch;
    const A = plain ? null : aspectValue(st.canvas.aspect);
    if (A) { if (cw / ch > A) SH = Math.round(cw / A); else SW = Math.round(ch * A); }
    if (!plain && st.canvas.margin > 0) { const k = 1 / (1 - st.canvas.margin); SW = Math.round(SW * k); SH = Math.round(SH * k); }
    const cx = Math.round((SW - cw) / 2), cy = Math.round((SH - ch) / 2);
    return { SW, SH, content: { x: cx, y: cy, w: cw, h: ch }, img: { x: cx + pl, y: cy + pt, w: iw, h: ih }, iw, ih };
  }

  layout() {
    if (!this.base) return;
    const ww = this.wrap.clientWidth, wh = this.wrap.clientHeight;
    if (!ww || !wh) return;
    const dims = this.cmpDims || this.toolDims || [this.base.width, this.base.height];
    this.geo = this.computeGeo(dims[0], dims[1], !!this.plainStage || !!this.cmpDims);
    const g = this.geo;
    const k = Math.min((ww - 16) / g.SW, (wh - 16) / g.SH);
    this.k = k;
    const cw = g.SW * k, chh = g.SH * k;
    this.stageCss = { w: cw, h: chh, x: (ww - cw) / 2, y: (wh - chh) / 2 };
    Object.assign(this.stage.style, { width: cw + 'px', height: chh + 'px' });
    this.applyView();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.dpr = dpr;
    this.bgC.width = this.ovC.width = Math.round(cw * dpr); this.bgC.height = this.ovC.height = Math.round(chh * dpr);
    Object.assign(this.bgC.style, { left: 0, top: 0, width: cw + 'px', height: chh + 'px' });
    const ir = g.img;
    Object.assign(this.glC.style, { left: ir.x * k + 'px', top: ir.y * k + 'px', width: ir.w * k + 'px', height: ir.h * k + 'px' });
    const maxPx = IS_IOS ? 2560 : 4096;
    let gw = Math.round(ir.w * k * dpr * this.view.z), ghh = Math.round(ir.h * k * dpr * this.view.z);
    const s = Math.min(1, maxPx / Math.max(gw, ghh));
    this.gl.resize(Math.max(1, gw * s), Math.max(1, ghh * s));
    this.requestRender();
  }
  applyView() {
    const v = this.view, s = this.stageCss; if (!s) return;
    this.stage.style.transform = `translate(${s.x + v.tx}px,${s.y + v.ty}px) scale(${v.z})`;
  }
  zoomAt(cx, cy, f) {
    const r = this.wrap.getBoundingClientRect();
    const v = this.view, nz = clamp(v.z * f, 0.25, 30);
    const px = cx - r.left - this.stageCss.x, py = cy - r.top - this.stageCss.y;
    v.tx = px - ((px - v.tx) * nz) / v.z; v.ty = py - ((py - v.ty) * nz) / v.z; v.z = nz;
    this.applyView();
    clearTimeout(this._zt); this._zt = setTimeout(() => this.layout(), 150);
  }
  resetView() { this.view = { z: 1, tx: 0, ty: 0 }; this.layout(); }

  /** px de pantalla → coords de escenario y de imagen (px de la imagen base) */
  toStage(e) {
    const r = this.ovC.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * this.geo.SW, sy = ((e.clientY - r.top) / r.height) * this.geo.SH;
    const ir = this.geo.img;
    const ix = sx - ir.x, iy = sy - ir.y;
    return { sx, sy, ix, iy, nx: ix / ir.w, ny: iy / ir.h, uiScale: this.geo.SW / r.width };
  }

  onPointer(kind, e) {
    if (!this.base || !this.geo) return;
    if (kind !== 'down' && !this.pointers.has(e.pointerId) && e.pointerType !== 'mouse') return;
    const p = this.toStage(e);
    if (kind === 'down') { try { this.wrap.setPointerCapture(e.pointerId); } catch { /* */ } this.pointers.set(e.pointerId, [e.clientX, e.clientY]); }
    if (kind === 'move' && this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
    const objPinch = this.ov.sel && !this.pointerTool;
    // ---- dos dedos: zoom y desplazamiento (la herramienta NO se aplica)
    if (this.pointers.size >= 2 && !objPinch) {
      this.hover = null;
      if (this._pend) this._pend = null;
      if (this._toolActive) { this._toolActive = false; this.pointerTool && this.pointerTool.cancel && this.pointerTool.cancel(); }
      this._pan = null;
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]), c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (!this.gesture) this.gesture = { d, c };
      else if (kind === 'move') {
        this.zoomAt(c[0], c[1], d / this.gesture.d);
        this.view.tx += c[0] - this.gesture.c[0]; this.view.ty += c[1] - this.gesture.c[1];
        this.applyView();
        this.gesture = { d, c };
      }
      if (kind === 'up') this.pointers.delete(e.pointerId);
      this.requestRender();
      return;
    }
    if (kind === 'up') this.pointers.delete(e.pointerId);
    if (this.gesture) { if (this.pointers.size === 0) this.gesture = null; return; }
    if (e.pointerType === 'mouse' || kind !== 'up') this.hover = p;
    // ---- con herramienta de pincel: esperar un instante para distinguir 1 dedo de un pellizco
    if (this.pointerTool) {
      const T = this.pointerTool;
      if (kind === 'down') { this._pend = { p, e, x: e.clientX, y: e.clientY, t: performance.now() }; return; }
      if (kind === 'move' && this._pend) {
        const pd = this._pend;
        if (Math.hypot(e.clientX - pd.x, e.clientY - pd.y) > 7 || performance.now() - pd.t > 90) { this._pend = null; this._toolActive = true; T.down && T.down(pd.p, pd.e); T.move && T.move(p, e); }
        this.requestRender(); return;
      }
      if (kind === 'up' && this._pend) { const pd = this._pend; this._pend = null; T.down && T.down(pd.p, pd.e); T.up && T.up(p, e); this.requestRender(); return; }
      if (this._toolActive || (kind === 'move' && e.pointerType === 'mouse')) {
        if (kind !== 'move' || this._toolActive) T[kind] && T[kind](p, e);
        if (kind === 'up') this._toolActive = false;
      }
      this.requestRender(); return;
    }
    // ---- sin herramienta: mover textos/stickers o desplazar la foto con un dedo
    if (kind === 'down') {
      const hit = this.ov.down(p.sx, p.sy, e, null, p.uiScale);
      if (!hit) {
        const now = performance.now();
        if (this._lastTap && now - this._lastTap < 300) { this.resetView(); this._lastTap = 0; return; }
        this._lastTap = now;
        this._pan = { x: e.clientX, y: e.clientY, tx: this.view.tx, ty: this.view.ty };
      }
    } else if (kind === 'move') {
      if (this._pan) { this.view.tx = this._pan.tx + e.clientX - this._pan.x; this.view.ty = this._pan.ty + e.clientY - this._pan.y; this.applyView(); return; }
      this.ov.move(p.sx, p.sy, e);
    } else {
      if (this._pan) { this._pan = null; return; }
      this.ov.up(p.sx, p.sy, e);
    }
    this.requestRender();
  }

  // ---------------- render
  requestRender() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
  }
  effectiveAdj(state = this.state) {
    const f = getFilter(state.filter.id);
    let a = addAdj(state.adj, f.adj, state.filter.amount);
    const b = state.boost || {};
    if (b.smart) a = addAdj(a, this.autoAdjCached(), b.smart / 100);
    if (b.enhance) a = addAdj(a, BOOSTS.enhance, b.enhance / 100);
    if (b.flash) a = addAdj(a, BOOSTS.flash, b.flash / 100);
    return a;
  }
  /** Corrección automática (se calcula una vez por imagen) */
  autoAdjCached() {
    if (this._autoV !== this.srcVersion || !this._autoA) { this._autoA = this.autoFn ? this.autoFn(this.basePrev) : defaultAdj(); this._autoV = this.srcVersion; }
    return this._autoA;
  }
  glParams(state = this.state) {
    const adj = this.effectiveAdj(state);
    const lutOn = !curvesIdentity(state.curves);
    if (lutOn) this.gl.uploadLUT(curvesLUT(state.curves));
    const eff = state.effect.id ? state.effect : null;
    const mips = (eff && EFFECTS_NEED_MIPS.has(eff.id)) || adj.clarity || adj.glow;
    return { adj, lut: lutOn, effect: eff, mips: !!mips };
  }
  render() {
    if (!this.base || !this.geo) return;
    this.updateMergeBtn();
    const src = this.comparing ? this.origPrev : this.toolSrc || this.basePrev;
    this.cmpLabel.classList.toggle('hidden', !this.comparing);
    const p = this.glParams();
    const key = src === this.basePrev ? 'b' + this.srcVersion : src === this.origPrev ? 'orig' : 'tool';
    if (this._texKey !== key || src === this.toolSrc && this.toolSrcDirty || this._texMips !== p.mips) {
      this._tex = this.gl.upload('src', src, { mips: p.mips });
      this._texKey = key; this._texMips = p.mips; this.toolSrcDirty = false;
    }
    if (this.disp && !this.comparing) this.gl.uploadDisp(this.disp);
    this.gl.clear();
    this.gl.draw({
      tex: this._tex, adj: this.comparing ? null : p.adj, lut: !this.comparing && p.lut, effect: this.comparing ? null : p.effect,
      disp: !!this.disp && !this.comparing, time: 0, fullSize: [this.geo.iw, this.geo.ih],
    });
    this.drawBg(this.bgC.getContext('2d'), this.bgC.width / this.geo.SW, true);
    const o = this.ovC.getContext('2d');
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.clearRect(0, 0, this.ovC.width, this.ovC.height);
    const sc = this.ovC.width / this.geo.SW;
    o.setTransform(sc, 0, 0, sc, 0, 0);
    if (!this.plainStage) this.drawFrameTop(o);
    if (!this.comparing && !this.hideOverlays) for (const ob of this.state.overlays) drawObj(o, ob, this.geo.SW, this.geo.SH);
    const ui = this.geo.SW / (this.ovC.getBoundingClientRect().width || 1);
    if (!this.pointerTool && !this.comparing) this.ov.drawUI(o, ui);
    if (this.tool && this.tool.drawUI) this.tool.drawUI(this, o, ui);
  }

  // fondo (lienzo) + marco inferior
  drawBg(ctx, sc, preview) {
    const g = this.geo, st = this.state;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    if (this.plainStage) return;
    const hasCanvas = g.SW !== g.content.w || g.SH !== g.content.h;
    if (hasCanvas) {
      if (st.canvas.bg === 'color') { ctx.fillStyle = st.canvas.color; ctx.fillRect(0, 0, g.SW, g.SH); }
      else if (st.canvas.bg === 'blur' || st.canvas.bg === 'image') {
        const im = st.canvas.bg === 'image' && st.canvas.image ? st.canvas.image : this.blurBg(preview);
        const iw = im.width, ih = im.height, s = Math.max(g.SW / iw, g.SH / ih);
        ctx.drawImage(im, (g.SW - iw * s) / 2, (g.SH - ih * s) / 2, iw * s, ih * s);
      }
    }
    const f = st.frame, c = g.content;
    if (f.id === 'border' || f.id === 'polaroid') { ctx.fillStyle = f.color; ctx.fillRect(c.x, c.y, c.w, c.h); }
    if (f.id === 'film') {
      ctx.fillStyle = '#111'; ctx.fillRect(c.x, c.y, c.w, c.h);
      const hh = (g.img.y - c.y), n = Math.max(6, Math.round(c.w / (hh * 0.9)));
      ctx.fillStyle = '#f2f2f2';
      for (let i = 0; i < n; i++) {
        const x = c.x + (i + 0.5) * (c.w / n) - hh * 0.18;
        for (const y of [c.y + hh * 0.3, c.y + c.h - hh * 0.7]) roundRect(ctx, x, y, hh * 0.36, hh * 0.4, hh * 0.06);
      }
    }
    if (f.id === 'shadow') {
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = Math.min(g.img.w, g.img.h) * 0.05; ctx.shadowOffsetY = Math.min(g.img.w, g.img.h) * 0.015;
      ctx.fillStyle = '#000'; ctx.fillRect(g.img.x, g.img.y, g.img.w, g.img.h); ctx.restore();
    }
  }
  drawFrameTop(ctx) {
    const f = this.state.frame, g = this.geo;
    if (f.id === 'rounded') {
      const c = g.content, i = g.img, r = Math.min(i.w, i.h) * 0.06;
      ctx.save(); ctx.fillStyle = f.color; ctx.beginPath();
      ctx.rect(c.x, c.y, c.w, c.h);
      pathRound(ctx, i.x, i.y, i.w, i.h, r);
      ctx.fill('evenodd'); ctx.restore();
    }
  }
  blurBg(preview) {
    const key = this.srcVersion + (preview ? 'p' : 'f');
    if (this._blurKey === key) return this._blur;
    const small = scaledCanvas(this.basePrev, 512);
    this._blur = sharedRenderer().filterCanvas(small, 'gauss', 14);
    this._blurKey = key;
    return this._blur;
  }

  // ---------------- herramientas
  async openTool(id) {
    const t = this.tools.find((x) => x.id === id);
    if (!t) return toast('Próximamente');
    if (this.tool) { if (this.tool.inline) await this.closeTool(true); else await this.closeTool(false); }
    const isMain = this.mainTabs().some((m) => m.id === id);
    const g = isMain ? null : this.groupOf(id);
    if (g) this.currentGroup = g;
    this.activeTab = isMain ? id : 'g:' + (g || this.currentGroup);
    this.ov.select(null);
    this.tool = t;
    this.toolSnap = cloneState(this.state);
    this.toolBase0 = this.cur; this.toolOwned = false;
    this.toolUndo = []; this.toolRedo = [];
    this.updateHistBtns();
    this.panel.innerHTML = '';
    this.panelTitle.textContent = t.label;
    this.setActionSlider(null);
    this.btnReset.classList.toggle('hidden', !(t.inline || t.reset));
    if (t.inline) {
      // se aplica solo: las pestañas siguen visibles y deshacer lo revierte
      this.panelHead.classList.add('hidden');
      this.tabsBox.classList.remove('hidden');
      this.tabsBox.innerHTML = ''; this.tabsBox.append(this.mainRow(this.activeTab));
    } else {
      this.panelHead.classList.remove('hidden');
      this.tabsBox.classList.add('hidden');
      this.mergeBtn.classList.add('hidden');
    }
    this.bottom.classList.add('tool-on');
    try { await t.open(this, this.panel); } catch (e) { console.error(e); toast('Error: ' + e.message); }
    this.updateHistBtns();
    this.layout();
  }
  async closeTool(apply) {
    const t = this.tool; if (!t) return;
    if (this._closing) return; this._closing = true;
    try {
      if (apply && t.apply) await t.apply(this);
      if (!apply) {
        if (t.cancel) t.cancel(this);
        this.state = this.toolSnap;
        // deshacer también los cambios de píxeles hechos dentro de la herramienta (curar, remover…)
        if (this.toolBase0 && this.cur !== this.toolBase0) { await this.toolBase0.canvas(); this.setCur(this.toolBase0); }
      }
      if (t.close) t.close(this);
      const changed = !t.inline || this._forceCommit || this.cur !== this.toolBase0 || JSON.stringify({ ...this.state, overlays: this.state.overlays.length }) !== JSON.stringify({ ...this.toolSnap, overlays: this.toolSnap.overlays.length }) || this.state.overlays.length !== this.toolSnap.overlays.length;
      if (apply && t.history !== false && changed) this.commit(t.label);
      this._forceCommit = false;
    } catch (e) { console.error(e); toast('Error: ' + e.message, 4000); }
    this._closing = false;
    this.tool = null; this.toolSrc = null; this.toolDims = null; this.disp = null; this.pointerTool = null; this.plainStage = false; this.hideOverlays = false;
    this.toolUndo = []; this.toolRedo = []; this.toolBase0 = null; this.toolOwned = false;
    this.updateHistBtns();
    this.manageMemory();
    this.panel.innerHTML = '';
    this.panelHead.classList.add('hidden');
    this.tabsBox.classList.remove('hidden');
    this.bottom.classList.remove('tool-on');
    this.btnReset.classList.add('hidden');
    this.setActionSlider(null);
    this.showMainTabs(this.currentGroup);
    this.layout();
  }

  // ---------------- historial
  historyLimit() { return IS_IOS ? 25 : 40; }
  pushHistory(label) {
    this.history = this.history.slice(0, this.hIndex + 1);
    this.history.push({ label, snap: this.cur, state: cloneState(this.state) });
    const lim = this.historyLimit();
    while (this.history.length > lim) this.history.shift();
    this.hIndex = this.history.length - 1;
    this.updateHistBtns();
    this.manageMemory();
    this.scheduleSave();
  }
  commit(label) { this.pushHistory(label); this.requestRender(); }
  async restore(i) {
    const e = this.history[i];
    if (e.snap !== this.cur) { const b = e.snap.c ? null : busy('Cargando…'); try { await e.snap.canvas(); } finally { b && b.close(); } }
    this.hIndex = i;
    this.state = cloneState(e.state);
    if (e.snap !== this.cur) this.setCur(e.snap); else this.scheduleSave();
    this.ov.select(null);
    this.updateHistBtns();
    this.layout();
  }
  /** Cambia toda la imagen dentro de una herramienta guardando un paso para deshacer */
  toolSetBase(c) {
    this.toolUndo.push({ snap: this.cur });
    if (this.toolUndo.length > 25) this.toolUndo.shift();
    this.toolRedo = [];
    this.setBase(c, { noHistory: true });
    this.toolOwned = false;
    this.updateHistBtns();
  }
  async _toolStep(from, to) {
    const e = from.pop(); if (!e) return;
    if (e.patch) {
      const { r, before, after } = e.patch;
      const wasUndo = from === this.toolUndo;
      this.base.getContext('2d').putImageData(wasUndo ? before : after, r.x, r.y);
      to.push(e); this.patchDone(r);
    } else {
      to.push({ snap: this.cur });
      await e.snap.canvas(); this.setCur(e.snap); this.toolOwned = false;
    }
    this.tool && this.tool.onBaseChange && this.tool.onBaseChange(this);
    this.updateHistBtns();
  }
  async undo() {
    if (this.tool && this.tool.inline) { const id = this.tool.id; await this.closeTool(true); if (this.hIndex > 0) await this.restore(this.hIndex - 1); this._reopening = true; try { await this.openTool(id); } finally { this._reopening = false; } return; }
    if (this.tool) { if (this.tool.undoLocal && this.tool.undoLocal(this)) return this.updateHistBtns(); return this._toolStep(this.toolUndo, this.toolRedo); }
    if (this.hIndex > 0) return this.restore(this.hIndex - 1);
  }
  async redo() {
    if (this.tool && this.tool.inline) { const id = this.tool.id; await this.closeTool(true); if (this.hIndex < this.history.length - 1) await this.restore(this.hIndex + 1); this._reopening = true; try { await this.openTool(id); } finally { this._reopening = false; } return; }
    if (this.tool) { if (this.tool.redoLocal && this.tool.redoLocal(this)) return this.updateHistBtns(); return this._toolStep(this.toolRedo, this.toolUndo); }
    if (this.hIndex < this.history.length - 1) return this.restore(this.hIndex + 1);
  }
  updateHistBtns() {
    if (this.tool && this.tool.inline) { this.btnUndo.disabled = false; this.btnRedo.disabled = this.hIndex >= this.history.length - 1; return; }
    if (this.tool) { this.btnUndo.disabled = !(this.toolUndo?.length || this.tool.canUndoLocal?.()); this.btnRedo.disabled = !(this.toolRedo?.length || this.tool.canRedoLocal?.()); return; }
    this.btnUndo.disabled = this.hIndex <= 0; this.btnRedo.disabled = this.hIndex >= this.history.length - 1;
  }

  // ---------------- círculo de la brocha
  /** Muestra el tamaño de la brocha en el centro durante un momento (al mover el slider) */
  previewBrush() {
    this._brushPrevUntil = performance.now() + 1300;
    this.requestRender();
    clearTimeout(this._bpT); this._bpT = setTimeout(() => this.requestRender(), 1350);
  }
  /** Dibuja el círculo de la brocha (radio en px de pantalla) */
  drawBrush(ctx, ui, rScreen) {
    if (this.gesture || this.pointers.size >= 2) return;
    let cx, cy, strong = false;
    if (this._brushPrevUntil && performance.now() < this._brushPrevUntil) {
      // centro de la zona visible
      const wr = this.wrap.getBoundingClientRect(), r = this.ovC.getBoundingClientRect();
      cx = ((wr.left + wr.width / 2 - r.left) / r.width) * this.geo.SW; cy = ((wr.top + wr.height / 2 - r.top) / r.height) * this.geo.SH;
      strong = true;
    } else if (this.hover) { cx = this.hover.sx; cy = this.hover.sy; }
    else return;
    const rad = rScreen * ui;
    ctx.save();
    if (strong) { ctx.fillStyle = 'rgba(255,61,119,.18)'; ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill(); }
    ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 3 * ui; ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * ui; ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  // ---------------- caras / segmentación (con caché por versión)
  async getFaces() {
    if (this.faces) return this.faces;
    const b = busy('Detectando caras… (la primera vez descarga el modelo)');
    try {
      const { detectFaces } = await import('../core/ai.js');
      this.faces = await detectFaces(this.base);
    } finally { b.close(); }
    if (!this.faces.length) toast('No se detectó ninguna cara');
    return this.faces;
  }
  async getSegmentation() {
    if (this.segCache) return this.segCache;
    const b = busy('Analizando la foto con IA…');
    try {
      const { segmentPerson } = await import('../core/ai.js');
      this.segCache = await segmentPerson(this.base);
    } finally { b.close(); }
    return this.segCache;
  }

  // ---------------- render a resolución completa
  /** imagen ajustada a resolución completa (canvas) */
  renderAdjustedFull(state = this.state, base = this.base) {
    const adj = this.effectiveAdj(state);
    const lutOn = !curvesIdentity(state.curves);
    const eff = state.effect.id ? state.effect : null;
    if (isAdjIdentity(adj) && !lutOn && !eff) return base;
    const mips = !!((eff && EFFECTS_NEED_MIPS.has(eff.id)) || adj.clarity || adj.glow);
    return renderFull(base, { adj, lut: lutOn, lutData: lutOn ? curvesLUT(state.curves) : null, effect: eff, mips });
  }
  /** Composición final del escenario a escala 1:1 con la imagen */
  composeFull(state = this.state, base = this.base) {
    const geo = this.computeGeo(base.width, base.height);
    const saved = { geo: this.geo, state: this.state };
    this.geo = geo; this.state = state;
    try {
      const img = this.renderAdjustedFull(state, base);
      const plainNoExtras = geo.SW === base.width && geo.SH === base.height && state.frame.id === 'none' && !state.overlays.length;
      if (plainNoExtras) return img;
      const out = canvas(geo.SW, geo.SH);
      const ctx = out.getContext('2d');
      this.drawBg(ctx, 1, false);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(img, geo.img.x, geo.img.y);
      if (img !== base) releaseCanvas(img);
      this.drawFrameTop(ctx);
      for (const o of state.overlays) drawObj(ctx, o, geo.SW, geo.SH);
      return out;
    } finally { this.geo = saved.geo; this.state = saved.state; }
  }
  isUntouched() {
    return this.cur === this.origSnap && this.cur.ver === 0 && JSON.stringify({ ...this.state, overlays: this.state.overlays.length }) === JSON.stringify({ ...defaultState(), overlays: 0 });
  }

  async exportDialog() {
    if (!this.base) return;
    if (this.tool) await this.closeTool(true);
    const untouched = this.isUntouched();
    const opts = [];
    if (untouched) opts.push({ id: 'orig', label: 'Archivo original', desc: 'Sin cambios: se guarda el archivo tal cual, bit a bit', icon: 'download' });
    opts.push({ id: 'png', label: 'PNG · sin pérdida', desc: 'Recomendado: 0% de pérdida de calidad, resolución completa', icon: 'download' });
    opts.push({ id: 'jpg', label: 'JPEG · calidad máxima (100%)', desc: 'Archivo más pequeño; compresión mínima, casi imperceptible', icon: 'download' });
    opts.push({ id: 'webp', label: 'WebP · calidad máxima', desc: 'Moderno y ligero', icon: 'download' });
    const fmt = await choose('Exportar foto', opts);
    if (!fmt) return;
    const b = busy('Generando imagen a resolución completa…');
    try {
      const name = (this.file?.name || 'foto').replace(/\.[^.]+$/, '');
      if (fmt === 'orig') { await saveBlob(this.file, this.file.name); return; }
      await new Promise((r) => setTimeout(r, 30));
      const out = this.composeFull();
      const type = fmt === 'png' ? 'image/png' : fmt === 'jpg' ? 'image/jpeg' : 'image/webp';
      let src = out;
      if (fmt === 'jpg') {
        if (out !== this.base) { const x = out.getContext('2d'); x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, out.width, out.height); x.globalCompositeOperation = 'source-over'; }
        else { src = canvas(out.width, out.height); const x = src.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, src.width, src.height); x.drawImage(out, 0, 0); }
      }
      const blob = await canvasToBlob(src, type, 1);
      if (src !== this.base) releaseCanvas(src);
      if (out !== this.base && out !== src) releaseCanvas(out);
      b.close();
      await saveBlob(blob, `${name}-editada.${fmt === 'jpg' ? 'jpg' : fmt}`);
      toast(`Exportada: ${out.width}×${out.height} px · ${(blob.size / 1e6).toFixed(1)} MB`, 3500);
    } catch (e) { console.error(e); toast('Error al exportar: ' + e.message, 5000); }
    finally { b.close(); }
  }

  async exit() {
    if (this.history.length > 1) {
      const r = await choose('¿Salir del editor?', [{ id: 'exit', label: 'Salir sin guardar', desc: 'Se perderán los cambios' }, { id: 'stay', label: 'Seguir editando' }]);
      if (r !== 'exit') return;
    }
    this._ro.disconnect();
    clearTimeout(this._saveT); this.noAutosave = true;
    document.removeEventListener('visibilitychange', this._vis);
    clearSession('photo');
    for (const sn of this.snaps || []) if (sn.c) releaseCanvas(sn.c);
    this.onExit && this.onExit();
  }
}

export function roundRect(ctx, x, y, w, hh, r) { ctx.beginPath(); pathRound(ctx, x, y, w, hh, r); ctx.fill(); }
export function pathRound(ctx, x, y, w, hh, r) {
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r);
  ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
export { $, modal };
