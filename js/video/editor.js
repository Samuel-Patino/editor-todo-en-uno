// Editor de video: vista previa en tiempo real (GPU), línea de tiempo, herramientas por clip, audio, texto y exportación.
import { h, toast, busy, slider, chips, swatches, choose, promptText, pickFiles, saveBlob, fmtTime, clamp, uid, soonBox, canvas, SWATCHES, modal } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { GLRenderer, EFFECTS, defaultAdj } from '../core/gl.js';
import { FILTERS, FILTER_CATS } from '../core/presets.js';
import { OverlayController, drawObj, newText, newSticker, newImage, newDrawing, STICKERS } from '../core/overlay.js';
import { textStylePanel, TEXT_STYLES, cutoutFromFile } from '../photo/tools-objects.js';
import { newClip, clipDur, layout, activeLayers, drawFrame, outputSize, TRANSITIONS, ANIMS, SPEED_CURVES, curveRate } from './compose.js';
import { VOICE_FX, voiceChain, SFX, makeSfx, recordVoice } from './audio.js';

const ROW = { ruler: 0, main: 22, lanes: 72 };
const LANE_H = 25;

export class VideoEditor {
  constructor(root, { onExit }) {
    this.root = root; this.onExit = onExit;
    this.sources = new Map();
    this.project = { aspect: 'orig', bg: { type: 'black', color: '#000000', blur: 0.6 }, clips: [], overlays: [], pips: [], audio: [], fps: 30 };
    this.t = 0; this.playing = false; this.pps = 60; this.sel = null;
    this.history = []; this.hIndex = -1;
    this.mediaBox = h('div', { style: { position: 'fixed', left: '-20px', top: '-20px', width: '2px', height: '2px', overflow: 'hidden', opacity: '0.01', pointerEvents: 'none' } });
    document.body.append(this.mediaBox);
    this.buildUI();
    this.ov = new OverlayController({
      getObjects: () => [...this.project.pips.map((p) => this.pipProxy(p)), ...this.project.overlays],
      getSize: () => ({ W: this.W, H: this.H }),
      onChange: (kind, o) => {
        if (kind === 'delete') this.deleteItem(o.type === 'pip' ? o.ref : o);
        if (kind === 'commit') this.commit();
        this.requestRender();
      },
      onSelect: (o) => { if (o) this.select(o.type === 'pip' ? { type: 'pip', obj: o.ref } : { type: 'overlay', obj: o }, true); this.requestRender(); },
      onEdit: async (o) => { const t = await promptText('Editar texto', o.text); if (t != null && t.trim()) { o.text = t; this.commit(); this.requestRender(); this.renderTimeline(); } },
    });
    this._ro = new ResizeObserver(() => this.layoutPreview());
    this._ro.observe(this.prevWrap);
    this.audioCtx = null;
  }

  pipProxy(p) {
    p._proxy ||= {
      type: 'pip', ref: p, get start() { return p.start; }, get end() { return p.start + clipDur(p); },
      get x() { return p.x; }, set x(v) { p.x = v; }, get y() { return p.y; }, set y(v) { p.y = v; },
      get scale() { return p.scale; }, set scale(v) { p.scale = v; }, get rot() { return p.angle || 0; }, set rot(v) { p.angle = v; },
      get ah() { return p.ah; },
    };
    return p._proxy;
  }

  // ======================= UI
  buildUI() {
    this.btnUndo = h('button', { class: 'tb-btn', onclick: () => this.undo(), disabled: true }, icon('undo'));
    this.btnRedo = h('button', { class: 'tb-btn', onclick: () => this.redo(), disabled: true }, icon('redo'));
    this.resLabel = h('span', { class: 'hint', style: { margin: 0 } });
    this.root.append(h('div', { class: 'topbar' },
      h('button', { class: 'tb-btn', onclick: () => this.exit() }, icon('back')), this.resLabel, h('div', { class: 'grow' }),
      this.btnUndo, this.btnRedo, h('button', { class: 'btn-export', onclick: () => this.exportDialog() }, 'Exportar')));
    this.glC = h('canvas'); this.ovC = h('canvas', { class: 'ov' });
    this.stage = h('div', { class: 'stage' }, this.glC, this.ovC);
    this.prevWrap = h('div', { class: 'v-preview' }, this.stage);
    this.gl = new GLRenderer(this.glC);
    this.gl.onRestore = () => { if (this.project.bg) this.project.bg.tex = null; this.requestRender(); };
    this.timeLabel = h('span');
    this.playBtn = h('button', { class: 'tb-btn', onclick: () => this.togglePlay() }, icon('play'));
    this.root.append(this.prevWrap, h('div', { class: 'v-controls' }, this.timeLabel, h('div', { class: 'grow' }), this.playBtn, h('div', { class: 'grow' }),
      h('button', { class: 'tb-btn', onclick: () => this.zoomTl(1 / 1.5) }, icon('zoomout')), h('button', { class: 'tb-btn', onclick: () => this.zoomTl(1.5) }, icon('zoomin'))));
    this.tlInner = h('div', { class: 'tl-inner' });
    this.tl = h('div', { class: 'timeline' }, this.tlInner);
    this.tlWrap = h('div', { style: { position: 'relative', flex: 'none' } }, this.tl, h('div', { class: 'tl-playhead' }));
    this.root.append(this.tlWrap);
    this.panel = h('div', { class: 'panel' });
    this.panelTitle = h('div', { class: 'title' });
    this.panelHead = h('div', { class: 'toolbar hidden' }, h('div', { style: { width: '40px' } }), this.panelTitle, h('button', { class: 'tb-btn', onclick: () => this.closePanel() }, icon('check')));
    this.tabsBox = h('div');
    this.root.append(h('div', { class: 'bottom' }, this.panel, this.panelHead, this.tabsBox));
    this.tl.addEventListener('scroll', () => {
      if (this._autoScroll) { this._autoScroll = false; return; }
      if (this.playing) this.pause();
      this.seek(this.tl.scrollLeft / this.pps, false);
    });
    // pellizco para zoom de la línea de tiempo
    const tp = new Map();
    this.tl.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') tp.set(e.pointerId, e.clientX); });
    this.tl.addEventListener('pointermove', (e) => {
      if (!tp.has(e.pointerId)) return; const prev = [...tp.values()]; tp.set(e.pointerId, e.clientX);
      if (tp.size === 2) { const now = [...tp.values()]; const d0 = Math.abs(prev[0] - prev[1]), d1 = Math.abs(now[0] - now[1]); if (d0 > 10) this.zoomTl(d1 / d0, true); }
    });
    const tpEnd = (e) => tp.delete(e.pointerId);
    this.tl.addEventListener('pointerup', tpEnd); this.tl.addEventListener('pointercancel', tpEnd);
    this.tl.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); this.zoomTl(Math.exp(-e.deltaY * 0.01)); } }, { passive: false });
    // vista previa: seleccionar/mover textos, stickers y superposiciones
    const pv = (kind, e) => {
      const r = this.ovC.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * this.W, y = ((e.clientY - r.top) / r.height) * this.H, ui = this.W / r.width;
      if (this.pickColor && kind === 'down') { this.pickColor(x / this.W, y / this.H); return; }
      if (this.drawMode) { this.drawMode[kind]?.(x / this.W, y / this.H, ui); this.requestRender(); return; }
      if (kind === 'down') { this.ovC.setPointerCapture(e.pointerId); if (!this.ov.down(x, y, e, this.t, ui)) { if (this.sel && (this.sel.type === 'overlay' || this.sel.type === 'pip')) this.select(null); } }
      else if (kind === 'move') this.ov.move(x, y, e); else this.ov.up(x, y, e);
      this.requestRender();
    };
    this.ovC.addEventListener('pointerdown', (e) => pv('down', e));
    this.ovC.addEventListener('pointermove', (e) => pv('move', e));
    this.ovC.addEventListener('pointerup', (e) => pv('up', e));
    this.showTabs();
  }

  // ======================= fuentes
  async makeSource(file) {
    const kind = file.type.startsWith('image') ? 'image' : file.type.startsWith('audio') ? 'audio' : 'video';
    const id = uid(), url = URL.createObjectURL(file);
    const s = { id, file, kind, url, duration: Infinity, width: 0, height: 0, hasAudio: kind !== 'image' };
    if (kind === 'image') {
      const img = new Image(); img.src = url; await img.decode();
      Object.assign(s, { el: img, width: img.naturalWidth, height: img.naturalHeight });
    } else {
      const el = document.createElement(kind === 'audio' ? 'audio' : 'video');
      el.src = url; el.preload = 'auto'; el.playsInline = true; el.setAttribute('playsinline', ''); el.crossOrigin = 'anonymous';
      this.mediaBox.append(el);
      await new Promise((res, rej) => { el.onloadedmetadata = res; el.onerror = () => rej(new Error('Formato no soportado por este navegador: ' + file.name)); });
      if (kind === 'video') await new Promise((res) => { if (el.readyState >= 2) res(); else { el.onloadeddata = res; setTimeout(res, 1500); } });
      Object.assign(s, { el, duration: el.duration, width: el.videoWidth, height: el.videoHeight });
      el.addEventListener('seeked', () => this.requestRender());
      if (kind === 'video') {
        import('./export.js').then((m) => m.probe(file)).then((p) => { if (p) { s.fps = p.fps; s.hasAudio = p.hasAudio; if (this.project.clips[0]?.src === s.id && !this._fpsSet) { this.project.fps = Math.min(60, Math.round(p.fps)); this._fpsSet = true; } } });
        this.makeThumbs(s);
      }
    }
    this.sources.set(id, s);
    return s;
  }
  async makeThumbs(s) {
    const v = document.createElement('video'); v.src = s.url; v.muted = true; v.playsInline = true; v.preload = 'auto';
    this.mediaBox.append(v);
    await new Promise((r) => { v.onloadeddata = r; setTimeout(r, 3000); });
    const n = Math.min(40, Math.max(4, Math.ceil(s.duration / 1.5)));
    s.thumbs = [];
    const th = 56, tw = Math.round((th * s.width) / s.height) || 80;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * (s.duration / n);
      await new Promise((r) => { v.onseeked = r; v.currentTime = t; setTimeout(r, 1200); });
      const c = canvas(tw, th); c.getContext('2d').drawImage(v, 0, 0, tw, th);
      s.thumbs.push({ t, c });
      if (i % 4 === 3) this.renderTimeline();
    }
    v.remove();
    this.renderTimeline();
  }
  async addFiles(files, { asPip = false } = {}) {
    const b = busy('Importando…');
    try {
      let at = this.project.clips.findIndex((c, i) => layout(this.project).starts[i] + clipDur(c) > this.t + 0.01);
      if (at < 0 || !this.project.clips.length) at = this.project.clips.length; else at += 1;
      for (const f of files) {
        const s = await this.makeSource(f);
        if (s.kind === 'audio') { this.project.audio.push(this.newAudio(s, 'music')); continue; }
        if (asPip) {
          const p = newClip(s, { start: this.t, x: 0.5, y: 0.5, scale: 0.45, angle: 0, ah: s.height / s.width });
          if (s.kind === 'image') p.out = Math.min(5, layout(this.project).total - this.t || 5);
          this.project.pips.push(p);
          this.select({ type: 'pip', obj: p });
        } else {
          this.project.clips.splice(this.project.clips.length ? at : 0, 0, newClip(s));
          at++;
        }
      }
      this.commit();
      this.layoutPreview();
      const [W, H] = outputSize(this.project, this.sources);
      toast(`Proyecto ${W}×${H} · ${this.project.fps} fps`);
    } catch (e) { console.error(e); toast(e.message, 4000); } finally { b.close(); }
  }
  newAudio(s, kind, props = {}) { return { id: uid(), src: s.id, kind, start: this.t, in: 0, out: s.duration, volume: 1, fadeIn: 0, fadeOut: 0, voice: 'none', denoise: false, name: s.file.name, ...props }; }

  // ======================= vista previa
  layoutPreview() {
    const [W, H] = outputSize(this.project, this.sources);
    const ww = this.prevWrap.clientWidth, wh = this.prevWrap.clientHeight;
    if (!ww || !wh) return;
    const k = Math.min((ww - 8) / W, (wh - 8) / H);
    const cw = W * k, ch = H * k;
    Object.assign(this.stage.style, { width: cw + 'px', height: ch + 'px', left: (ww - cw) / 2 + 'px', top: (wh - ch) / 2 + 'px' });
    Object.assign(this.glC.style, { left: 0, top: 0, width: '100%', height: '100%' });
    const dpr = Math.min(2, window.devicePixelRatio || 1), s = Math.min(1, 1280 / Math.max(cw * dpr, ch * dpr));
    this.W = Math.round(cw * dpr * s); this.H = Math.round(ch * dpr * s);
    this.gl.resize(this.W, this.H);
    this.ovC.width = this.W; this.ovC.height = this.H;
    this.resLabel.textContent = `${W}×${H} · ${this.project.fps}fps`;
    this.requestRender();
    this.renderTimeline();
  }
  requestRender() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); }); }
  render() {
    if (!this.W) return;
    if (this.gl.isLost()) {
      // iOS descartó el contexto gráfico: crear uno nuevo
      const c = h('canvas'); c.style.cssText = this.glC.style.cssText;
      this.glC.replaceWith(c); this.glC = c; this.gl = new GLRenderer(c); this.gl.resize(this.W, this.H);
      if (this.project.bg) this.project.bg.tex = null;
    }
    const lay = layout(this.project);
    this.lay = lay;
    const items = activeLayers(this.project, this.t, lay);
    if (this.project.bg.type === 'image' && this.project.bg.img && !this.project.bg.tex) { const tx = this.gl.upload('bgimg', this.project.bg.img); Object.assign(this.project.bg, { tex: tx, w: tx.w, h: tx.h }); }
    const texs = new Map();
    for (const it of items) {
      const s = this.sources.get(it.layer.src);
      if (!s || !s.el) continue;
      if (s.kind === 'video' && s.el.readyState < 2) continue;
      try { texs.set(it, this.gl.upload('L' + it.layer.id, s.el, { mips: true })); } catch { /* fotograma no listo */ }
      if (it.layer.removeBg && this.segCache?.[it.layer.id]) { const m = this.segCache[it.layer.id]; this.gl.uploadMask('M' + it.layer.id, m.w, m.h, m.data); it.maskKey = 'M' + it.layer.id; }
    }
    drawFrame(this.gl, this.project, items, (it) => texs.get(it) || null, this.W, this.H);
    const o = this.ovC.getContext('2d');
    o.clearRect(0, 0, this.W, this.H);
    for (const ob of this.project.overlays) drawObj(o, ob, this.W, this.H, this.t);
    const ui = this.W / (this.ovC.getBoundingClientRect().width || 1);
    if (this.ov.sel && (this.ov.sel.start == null || (this.t >= this.ov.sel.start && this.t <= this.ov.sel.end))) this.ov.drawUI(o, ui);
    this.timeLabel.textContent = `${fmtTime(this.t, true)} / ${fmtTime(lay.total, true)}`;
    this.updateBgSeg(items);
  }
  async updateBgSeg(items) {
    const need = items.filter((it) => it.layer.removeBg);
    if (!need.length || this._segBusy) return;
    this._segBusy = true;
    try {
      this._segFn ||= await (await import('../core/ai.js')).videoSegmenter();
      this.segCache ||= {};
      for (const it of need) { const s = this.sources.get(it.layer.src); this.segCache[it.layer.id] = await this._segFn(s.el, performance.now()); }
      if (!this.playing) this.requestRender();
    } catch (e) { console.warn(e); } finally { this._segBusy = false; }
  }

  // ======================= reproducción
  togglePlay() { this.playing ? this.pause() : this.play(); }
  play() {
    if (!this.project.clips.length && !this.project.audio.length) return;
    if (this.t >= layout(this.project).total - 0.05) this.t = 0;
    this.playing = true; this.playBtn.innerHTML = ''; this.playBtn.append(icon('pause'));
    this.clock = { wall: performance.now(), t: this.t };
    const loop = () => {
      if (!this.playing) return;
      const lay = layout(this.project);
      this.t = this.clock.t + (performance.now() - this.clock.wall) / 1000;
      if (this.t >= lay.total) { this.t = lay.total; this.pause(); this.render(); return; }
      this.syncMedia(true);
      this.render();
      this._autoScroll = true; this.tl.scrollLeft = this.t * this.pps;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  pause() {
    this.playing = false; this.playBtn.innerHTML = ''; this.playBtn.append(icon('play'));
    for (const s of this.sources.values()) if (s.el && s.el.pause) s.el.pause();
  }
  seek(t, scroll = true) {
    this.t = clamp(t, 0, layout(this.project).total);
    if (scroll) { this._autoScroll = true; this.tl.scrollLeft = this.t * this.pps; }
    this.syncMedia(false);
    this.requestRender();
  }
  ensureAudioGraph(s, fx, denoise) {
    if (!s.el || s.kind === 'image') return;
    const key = fx + '|' + denoise;
    if (s.route === key) return;
    if (fx === 'none' && !denoise && !s.node) { s.route = key; return; }
    try {
      this.audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
      s.node ||= this.audioCtx.createMediaElementSource(s.el);
      s.node.disconnect(); if (s.chain) s.chain.output.disconnect();
      s.chain = voiceChain(this.audioCtx, fx, denoise);
      s.node.connect(s.chain.input); s.chain.output.connect(this.audioCtx.destination);
      s.route = key;
    } catch (e) { console.warn(e); }
  }
  /** Sincroniza los elementos <video>/<audio> con la línea de tiempo */
  syncMedia(playing) {
    const items = activeLayers(this.project, this.t, layout(this.project));
    const used = new Set();
    for (const it of items) {
      const L = it.layer, s = this.sources.get(L.src);
      if (!s || s.kind !== 'video') continue;
      used.add(s);
      const el = s.el;
      this.ensureAudioGraph(s, L.voice, L.denoise);
      el.muted = L.mute || L.volume === 0; el.volume = clamp(L.volume, 0, 1);
      if (L.reverse || !playing) {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - it.srcT) > (playing ? 0.04 : 0.001)) el.currentTime = it.srcT;
      } else {
        const rate = clamp(curveRate(L, it.local), 0.0625, 16);
        if (Math.abs(el.playbackRate - rate) > 0.01) el.playbackRate = rate;
        if (Math.abs(el.currentTime - it.srcT) > 0.25 || el.paused) el.currentTime = it.srcT;
        if (el.paused) el.play().catch(() => { });
      }
    }
    for (const a of this.project.audio) {
      const s = this.sources.get(a.src);
      const active = this.t >= a.start && this.t < a.start + (a.out - a.in);
      if (!active) continue;
      used.add(s);
      const st = a.in + (this.t - a.start);
      this.ensureAudioGraph(s, a.voice, a.denoise);
      let vol = a.volume;
      if (a.fadeIn && this.t - a.start < a.fadeIn) vol *= (this.t - a.start) / a.fadeIn;
      const rem = a.start + (a.out - a.in) - this.t; if (a.fadeOut && rem < a.fadeOut) vol *= rem / a.fadeOut;
      s.el.volume = clamp(vol, 0, 1);
      if (!playing) { s.el.pause(); s.el.currentTime = st; continue; }
      if (Math.abs(s.el.currentTime - st) > 0.25) s.el.currentTime = st;
      if (s.el.paused) s.el.play().catch(() => { });
    }
    for (const s of this.sources.values()) if (!used.has(s) && s.el && s.el.pause && !s.el.paused) s.el.pause();
  }

  // ======================= línea de tiempo
  zoomTl(f, keep) { this.pps = clamp(this.pps * f, 8, 600); this.renderTimeline(); this._autoScroll = true; this.tl.scrollLeft = this.t * this.pps; void keep; }
  renderTimeline() {
    const lay = layout(this.project), pps = this.pps;
    const vw = this.tl.clientWidth || 360, pad = vw / 2;
    const inner = this.tlInner;
    inner.innerHTML = '';
    inner.style.width = lay.total * pps + vw + 'px';
    // regla
    const ruler = h('div', { class: 'tl-ruler', style: { left: pad + 'px', width: lay.total * pps + 'px' } });
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 56) || 120;
    for (let s = 0; s <= lay.total + 0.001; s += step) ruler.append(h('span', { style: { left: s * pps + 'px' } }, fmtTime(s)));
    inner.append(ruler);
    // pista principal
    const main = h('div', { class: 'tl-track', style: { left: pad + 'px', top: ROW.main + 'px' } });
    this.project.clips.forEach((c, i) => {
      const x = lay.starts[i] * pps, w = clipDur(c) * pps;
      const el = h('div', { class: 'tl-clip' + (this.sel?.obj === c ? ' sel' : ''), style: { left: x + 'px', width: Math.max(4, w - 2) + 'px' } });
      this.paintClipThumbs(el, c, w);
      const tags = [c.speed !== 1 ? `${c.speed}×` : '', c.reverse ? '⟲' : '', c.mute ? '🔇' : '', c.kind === 'image' ? '🖼' : ''].filter(Boolean).join(' ');
      el.append(h('div', { class: 'lbl' }, `${clipDur(c).toFixed(1)}s ${tags}`));
      const hl = h('div', { class: 'hdl l' }), hr = h('div', { class: 'hdl r' });
      el.append(hl, hr);
      el.addEventListener('click', (e) => { if (e.target.classList.contains('hdl')) return; this.select({ type: 'clip', obj: c }); });
      this.trimDrag(hl, c, 'in'); this.trimDrag(hr, c, 'out');
      main.append(el);
      if (i < this.project.clips.length - 1) {
        const tx = (lay.starts[i + 1] + (c.trans.type !== 'none' ? Math.min(c.trans.dur, clipDur(c) / 2, clipDur(this.project.clips[i + 1]) / 2) / 2 : 0)) * pps;
        main.append(h('button', { class: 'tl-trans' + (c.trans.type !== 'none' ? ' has' : ''), style: { left: tx + 'px' }, onclick: () => this.openPanel('transition', c) }, c.trans.type !== 'none' ? '⧓' : '+'));
      }
    });
    main.append(h('button', { class: 'tl-add', style: { left: lay.total * pps + 10 + 'px', top: '2px' }, onclick: async () => { const f = await pickFiles({ accept: 'video/*,image/*', multiple: true }); if (f.length) { this.t = lay.total; this.addFiles(f); } } }, '+'));
    inner.append(main);
    // carriles: textos/stickers, superposiciones, audio
    const groups = [
      ['text', this.project.overlays, (o) => [o.start, o.end], (o) => (o.type === 'text' ? 'T ' + o.text.slice(0, 18) : o.type === 'sticker' ? o.emoji : o.type === 'drawing' ? '✏️ Dibujo' : '🖼 Imagen'), (o) => o.type === 'text' ? 'text' : o.type === 'drawing' ? 'draw' : 'sticker'],
      ['pip', this.project.pips, (p) => [p.start, p.start + clipDur(p)], () => '▣ Superposición', () => 'pip'],
      ['audio', this.project.audio, (a) => [a.start, a.start + (a.out - a.in)], (a) => '♪ ' + (a.name || a.kind), (a) => a.kind],
    ];
    let laneY = ROW.lanes;
    for (const [type, list, span, label, cls] of groups) {
      if (!list.length) continue;
      const lanes = [];
      for (const it of list) {
        const [s, e] = span(it);
        let li = lanes.findIndex((end) => end <= s + 0.01);
        if (li < 0) { li = lanes.length; lanes.push(0); }
        lanes[li] = e;
        const el = h('div', { class: `tl-item ${cls(it)}` + (this.sel?.obj === it ? ' sel' : ''), style: { left: pad + s * pps + 'px', top: laneY + li * LANE_H + 'px', width: Math.max(14, (e - s) * pps) + 'px' } }, label(it));
        this.itemDrag(el, it, type);
        inner.append(el);
      }
      laneY += lanes.length * LANE_H;
    }
    if (!this.project.overlays.length && !this.project.audio.length && !this.project.pips.length) inner.append(h('div', { class: 'tl-empty-label', style: { left: pad + 'px', top: ROW.lanes + 6 + 'px' } }, '♪ Toca Audio o Texto para añadir pistas'));
    // altura justa para el contenido (sin espacio vacío), con desplazamiento si hay muchas pistas
    this.tl.style.height = Math.min(Math.max(ROW.lanes + 24, laneY + 8), Math.round(innerHeight * 0.34)) + 'px';
    if (this._lastTlH !== this.tl.style.height) { this._lastTlH = this.tl.style.height; requestAnimationFrame(() => this.layoutPreview()); }
    this._autoScroll = true; this.tl.scrollLeft = this.t * pps;
  }
  paintClipThumbs(el, c, w) {
    const s = this.sources.get(c.src); if (!s) return;
    if (s.kind === 'image') { el.style.backgroundImage = `url(${s.url})`; return; }
    if (!s.thumbs?.length) return;
    const th = 44, tw = Math.round((s.thumbs[0].c.width * th) / s.thumbs[0].c.height);
    const n = Math.max(1, Math.ceil(w / tw));
    const key = `${c.in}|${c.out}|${n}|${s.thumbs.length}|${c.reverse}`;
    if (c._thumbKey !== key) {
      const cv = canvas(n * tw, th), x = cv.getContext('2d');
      for (let i = 0; i < n; i++) {
        const t = c.reverse ? c.out - ((i + 0.5) / n) * (c.out - c.in) : c.in + ((i + 0.5) / n) * (c.out - c.in);
        const best = s.thumbs.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
        x.drawImage(best.c, i * tw, 0, tw, th);
      }
      c._thumbUrl = cv.toDataURL('image/jpeg', 0.6); c._thumbKey = key;
    }
    el.style.backgroundImage = `url(${c._thumbUrl})`;
  }
  trimDrag(handle, c, which) {
    handle.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); e.preventDefault(); handle.setPointerCapture(e.pointerId);
      const x0 = e.clientX, v0 = c[which], s = this.sources.get(c.src), max = s.kind === 'image' ? 3600 : s.duration;
      const move = (ev) => {
        const d = ((ev.clientX - x0) / this.pps) * c.speed;
        if (which === 'in') c.in = clamp(v0 + d, 0, c.out - 0.1); else c.out = clamp(v0 + d, c.in + 0.1, max);
        this.renderTimeline(); this.seek(which === 'in' ? layout(this.project).starts[this.project.clips.indexOf(c)] : layout(this.project).starts[this.project.clips.indexOf(c)] + clipDur(c) - 0.01);
      };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); this.commit(); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
  }
  itemDrag(el, it, type) {
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const sel = { type: type === 'text' ? 'overlay' : type, obj: it };
      if (this.sel?.obj !== it) { this.select(sel); }
      el.setPointerCapture(e.pointerId);
      const r = el.getBoundingClientRect(), x0 = e.clientX;
      const edge = e.clientX - r.left < 14 ? 'l' : r.right - e.clientX < 14 ? 'r' : 'm';
      const st0 = it.start, en0 = type === 'text' ? it.end : null, in0 = it.in, out0 = it.out;
      let moved = false;
      const move = (ev) => {
        const d = (ev.clientX - x0) / this.pps; if (Math.abs(ev.clientX - x0) > 3) moved = true;
        if (type === 'text') {
          if (edge === 'l') it.start = clamp(st0 + d, 0, en0 - 0.2);
          else if (edge === 'r') it.end = Math.max(st0 + 0.2, en0 + d);
          else { it.start = Math.max(0, st0 + d); it.end = it.start + (en0 - st0); }
        } else {
          if (edge === 'l') { const nd = clamp(d, -in0, out0 - in0 - 0.2); it.start = Math.max(0, st0 + nd); it.in = in0 + nd; }
          else if (edge === 'r') { const s = this.sources.get(it.src); it.out = clamp(out0 + d, in0 + 0.2, s.kind === 'image' ? 3600 : s.duration); }
          else it.start = Math.max(0, st0 + d);
        }
        el.style.left = (this.tl.clientWidth / 2) + it.start * this.pps + 'px';
        this.requestRender();
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); if (moved) { this.commit(); this.renderTimeline(); } };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    });
  }

  // ======================= selección y barras de herramientas
  select(s, fromPreview) {
    this.sel = s;
    if (!fromPreview) {
      if (s && (s.type === 'overlay')) this.ov.select(s.obj); else if (s && s.type === 'pip') this.ov.select(this.pipProxy(s.obj)); else this.ov.sel = null;
    }
    this.closePanel(true);
    this.showTabs();
    this.renderTimeline();
    this.requestRender();
  }
  showTabs() {
    this.tabsBox.innerHTML = '';
    const s = this.sel;
    let items;
    if (!s) items = [
      ['edit', 'Editar', 'scissors'], ['audio', 'Audio', 'music'], ['text', 'Texto', 'text'], ['stickers', 'Stickers', 'sticker'], ['pip', 'Superposición', 'pip'],
      ['effects', 'Efectos', 'effects'], ['filters', 'Filtros', 'filter'], ['adjust', 'Ajustes', 'adjust'], ['format', 'Formato', 'aspect'], ['bg', 'Fondo', 'bg'],
      ['captions', 'Subtítulos auto', 'subtitle', 1], ['lyrics', 'Letras auto', 'music', 1], ['draw', 'Dibujar', 'brush'], ['aieffects', 'Efectos IA', 'ai', 1], ['body', 'Efectos cuerpo', 'body', 1],
    ];
    else if (s.type === 'clip' || s.type === 'pip') items = [
      ['split', 'Dividir', 'scissors'], ['speed', 'Velocidad', 'speed'], ['volume', 'Volumen', 'volume'], ['anim', 'Animación', 'anim'], ['delete', 'Borrar', 'trash'],
      ['duplicate', 'Duplicar', 'copy'], ['replace', 'Reemplazar', 'replace'], ['crop', 'Recortar', 'crop'], ['rotate', 'Rotar', 'rotate'], ['flip', 'Voltear', 'flip'],
      ['reverse', 'Reversa', 'reverse'], ['freeze', 'Congelar', 'freeze'], ['opacity', 'Opacidad', 'opacity'], ['mask', 'Máscara', 'mask'], ['chroma', 'Croma', 'chroma'],
      ['removebg', 'Quitar fondo', 'cutout'], ['filters', 'Filtros', 'filter'], ['adjust', 'Ajustes', 'adjust'], ['effects', 'Efectos', 'effects'], ['frame', 'Encuadre', 'fullscreen'],
      ['retouch', 'Retoque', 'face'], ['enhance', 'Mejorar calidad', 'enhance'], ['denoise', 'Reducir ruido', 'noise'], ['voice', 'Cambiar voz', 'voice'], ['extract', 'Extraer audio', 'extract'],
      ['keyframes', 'Keyframes', 'keyframe', 1], ['stabilize', 'Estabilizar', 'stabilize', 1], ['track', 'Seguimiento', 'track', 1],
    ].filter((x) => !(s.type === 'pip' && ['freeze', 'replace', 'frame'].includes(x[0])));
    else if (s.type === 'overlay') items = s.obj.type === 'text'
      ? [['textedit', 'Editar', 'text'], ['textstyle', 'Estilo', 'palette'], ['oanim', 'Animación', 'anim'], ['split', 'Dividir', 'scissors'], ['duplicate', 'Duplicar', 'copy'], ['delete', 'Borrar', 'trash']]
      : [['oanim', 'Animación', 'anim'], ['opacity', 'Opacidad', 'opacity'], ['duplicate', 'Duplicar', 'copy'], ['delete', 'Borrar', 'trash']];
    else if (s.type === 'audio') items = [['volume', 'Volumen', 'volume'], ['fade', 'Fundidos', 'anim'], ['voice', 'Cambiar voz', 'voice'], ['denoise', 'Reducir ruido', 'noise'], ['split', 'Dividir', 'scissors'], ['duplicate', 'Duplicar', 'copy'], ['delete', 'Borrar', 'trash']];
    const list = [];
    if (s) list.push({ id: '__back', label: 'Atrás', icon: 'back' });
    for (const [id, label, ic, soon] of items) list.push({ id, label, icon: ic, soon });
    const bar = h('div', { class: 'tabs' });
    for (const it of list) bar.append(h('button', { class: 'tab', onclick: () => (it.id === '__back' ? this.select(null) : this.action(it.id)) }, icon(it.icon), h('span', {}, it.label), it.soon ? h('span', { class: 'soon' }, 'pronto') : null));
    this.tabsBox.append(bar);
  }
  clipAtPlayhead() {
    const lay = layout(this.project);
    return this.project.clips.find((c, i) => this.t >= lay.starts[i] && this.t < lay.starts[i] + clipDur(c)) || this.project.clips[this.project.clips.length - 1];
  }

  async action(id) {
    const s = this.sel, o = s?.obj;
    const SOON = { captions: 'Subtítulos automáticos (voz a texto en el dispositivo)', lyrics: 'Letras automáticas', aieffects: 'Efectos IA', body: 'Efectos de cuerpo', keyframes: 'Keyframes', stabilize: 'Estabilizar', track: 'Seguimiento de cámara' };
    if (SOON[id]) return this.openPanel('soon', SOON[id]);
    switch (id) {
      case 'edit': { const c = this.clipAtPlayhead(); if (c) this.select({ type: 'clip', obj: c }); else toast('Añade un clip primero'); return; }
      case 'split': return this.split();
      case 'delete': return this.deleteItem(o);
      case 'duplicate': return this.duplicate();
      case 'replace': { const [f] = await pickFiles({ accept: 'video/*,image/*' }); if (!f) return; const src = await this.makeSource(f); const d = o.out - o.in; o.src = src.id; o.kind = src.kind; o.in = 0; o.out = src.kind === 'image' ? d : Math.min(src.duration, d); o._thumbKey = null; this.commit(); this.renderTimeline(); this.requestRender(); return; }
      case 'rotate': o.rot = (o.rot + 90) % 360; if (s.type === 'pip') { o.ah = 1 / o.ah; } this.commit(); this.layoutPreview(); return;
      case 'reverse': o.reverse = !o.reverse; o._thumbKey = null; toast(o.reverse ? 'Reproducción en reversa (la vista previa puede ir a saltos; la exportación es fluida)' : 'Reversa desactivada', 3500); this.commit(); this.renderTimeline(); this.seek(this.t); return;
      case 'freeze': return this.freeze();
      case 'extract': {
        const src = this.sources.get(o.src); if (o.kind !== 'video' || src.hasAudio === false) return toast('Este clip no tiene audio');
        const lay = layout(this.project);
        const start = s.type === 'pip' ? o.start : lay.starts[this.project.clips.indexOf(o)];
        this.project.audio.push(this.newAudio(src, 'audio', { start, in: o.in, out: o.out, name: 'Audio extraído' }));
        o.mute = true; this.commit(); this.renderTimeline(); toast('Audio extraído a una pista aparte'); return;
      }
      case 'textedit': { const t = await promptText('Editar texto', o.text); if (t != null && t.trim()) { o.text = t; this.commit(); this.renderTimeline(); this.requestRender(); } return; }
      case 'enhance': o.adj = { ...o.adj, sharpen: 0.25, clarity: 0.15, denoise: 0.25 }; this.commit(); this.requestRender(); return this.openPanel('adjust', o);
      case 'retouch': o.adj = { ...o.adj, denoise: 0.7, glow: 0.15, brightness: 0.05 }; this.commit(); this.requestRender(); toast('Retoque suave aplicado (piel más suave). Ajusta en Ajustes.'); return this.openPanel('adjust', o);
      case 'denoise': o.denoise = !o.denoise; this.commit(); this.syncMedia(this.playing); return toast(o.denoise ? 'Reducción de ruido de audio activada' : 'Reducción de ruido desactivada');
      case 'removebg': o.removeBg = !o.removeBg; this.commit(); this.requestRender(); return toast(o.removeBg ? 'Quitar fondo (personas) activado. Usa Fondo o Superposición para poner otro detrás.' : 'Quitar fondo desactivado', 3500);
      case 'text': return this.addText();
      case 'pip': { const f = await pickFiles({ accept: 'video/*,image/*', multiple: true }); if (f.length) this.addFiles(f, { asPip: true }); return; }
      default: return this.openPanel(id, o);
    }
  }

  // ======================= operaciones
  split() {
    const s = this.sel, o = s?.obj; if (!o) return;
    const lay = layout(this.project);
    if (s.type === 'clip') {
      const i = this.project.clips.indexOf(o), local = this.t - lay.starts[i];
      if (local <= 0.05 || local >= clipDur(o) - 0.05) return toast('Coloca el cursor dentro del clip');
      const cut = o.reverse ? o.out - local * o.speed : o.in + local * o.speed;
      const b = structuredCloneClip(o);
      if (o.reverse) { b.out = cut; o.in = cut; } else { b.in = cut; o.out = cut; }
      b.trans = { ...o.trans }; o.trans = { type: 'none', dur: 0.5 };
      b.animIn = { type: 'none', dur: 0.5 }; o.animOut = { type: 'none', dur: 0.5 };
      this.project.clips.splice(i + 1, 0, b);
    } else if (s.type === 'overlay') {
      if (this.t <= o.start + 0.05 || this.t >= o.end - 0.05) return toast('Coloca el cursor dentro del elemento');
      const b = { ...o, id: uid(), start: this.t }; o.end = this.t; this.project.overlays.push(b);
    } else {
      const start = o.start, local = this.t - start;
      const len = s.type === 'audio' ? o.out - o.in : clipDur(o);
      if (local <= 0.05 || local >= len - 0.05) return toast('Coloca el cursor dentro del elemento');
      const b = s.type === 'audio' ? { ...o, id: uid() } : structuredCloneClip(o);
      const cut = o.in + local * (o.speed || 1);
      b.in = cut; b.start = this.t; o.out = cut;
      (s.type === 'audio' ? this.project.audio : this.project.pips).push(b);
    }
    this.commit(); this.renderTimeline(); this.requestRender();
  }
  deleteItem(o) {
    const P = this.project;
    P.clips = P.clips.filter((x) => x !== o); P.overlays = P.overlays.filter((x) => x !== o); P.pips = P.pips.filter((x) => x !== o); P.audio = P.audio.filter((x) => x !== o);
    this.sel = null; this.ov.sel = null; this.commit(); this.showTabs(); this.closePanel(true); this.layoutPreview(); this.seek(this.t);
  }
  duplicate() {
    const s = this.sel, o = s.obj;
    if (s.type === 'clip') { const i = this.project.clips.indexOf(o); this.project.clips.splice(i + 1, 0, structuredCloneClip(o)); }
    if (s.type === 'pip') this.project.pips.push({ ...structuredCloneClip(o), start: o.start + 0.5 });
    if (s.type === 'overlay') { const d = o.end - o.start; this.project.overlays.push({ ...o, id: uid(), paths: o.paths?.map((p) => ({ ...p, pts: p.pts.slice() })), start: o.end, end: o.end + d }); }
    if (s.type === 'audio') this.project.audio.push({ ...o, id: uid(), start: o.start + (o.out - o.in) });
    this.commit(); this.renderTimeline(); this.requestRender();
  }
  async freeze() {
    const o = this.sel.obj, s = this.sources.get(o.src);
    if (o.kind !== 'video') return toast('Sólo para clips de video');
    const c = canvas(s.width, s.height); c.getContext('2d').drawImage(s.el, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const src = await this.makeSource(new File([blob], 'congelado.png', { type: 'image/png' }));
    const t = this.t; this.split();
    const lay = layout(this.project);
    const i = this.project.clips.findIndex((x, k) => Math.abs(lay.starts[k] - t) < 0.02);
    const fr = newClip(src, { out: 3, adj: structuredClone(o.adj), filter: { ...o.filter }, effect: { ...o.effect }, rot: 0, fit: o.fit, zoom: o.zoom, offX: o.offX, offY: o.offY });
    this.project.clips.splice(i < 0 ? this.project.clips.length : i, 0, fr);
    this.commit(); this.renderTimeline(); toast('Fotograma congelado 3 s insertado');
  }
  async addText(props = {}) {
    const t = await promptText('Escribe tu texto', '', { placeholder: 'Tu texto aquí' });
    if (!t || !t.trim()) return;
    const o = newText({ text: t, start: this.t, end: Math.min(this.t + 3, Math.max(this.t + 3, layout(this.project).total)), y: 0.75, size: 0.05, ...props });
    this.project.overlays.push(o); this.commit(); this.select({ type: 'overlay', obj: o }); this.renderTimeline();
  }

  // ======================= paneles
  closePanel(silent) {
    this.panel.innerHTML = ''; this.panelHead.classList.add('hidden'); this.tabsBox.classList.remove('hidden');
    this.pickColor = null;
    if (this.drawMode) { this.drawMode = null; }
    if (!silent && this._panelDirty) { this.commit(); }
    this._panelDirty = false;
    this.renderTimeline();
  }
  panelOpen(title) { this.panel.innerHTML = ''; this.panelTitle.textContent = title; this.panelHead.classList.remove('hidden'); this.tabsBox.classList.add('hidden'); this._panelDirty = true; }
  targetsForGlobal() { return this.sel?.obj && (this.sel.type === 'clip' || this.sel.type === 'pip') ? [this.sel.obj] : this.project.clips; }

  openPanel(id, o) {
    const P = this.panel, R = () => { this.requestRender(); };
    const sl = (label, min, max, value, def, fn, fmt) => slider({ label, min, max, value, def, fmt, onInput: (v) => { fn(v); R(); } });
    switch (id) {
      case 'soon': this.panelOpen('Próximamente'); P.append(soonBox(`${o}: en desarrollo. El editor ya está preparado para añadirlo.`)); return;
      case 'speed': {
        this.panelOpen('Velocidad');
        const lbl = h('div', { class: 'hint' });
        const upd = () => { lbl.textContent = `Duración: ${clipDur(o).toFixed(2)} s`; this.renderTimeline(); };
        const toS = (v) => Math.round(Math.pow(10, v / 50) * 100) / 100; const fromS = (s) => Math.round(Math.log10(s) * 50);
        P.append(chips([{ id: 'normal', label: 'Normal' }, ...SPEED_CURVES.slice(1).map((c) => ({ id: c.id, label: 'Curva: ' + c.label }))], o.curve === 'none' ? 'normal' : o.curve, (c) => { o.curve = c === 'normal' ? 'none' : c; R(); }),
          sl('Velocidad', -50, 50, fromS(o.speed), 0, (v) => { o.speed = toS(v); upd(); this.seek(this.t); }, (v) => toS(v) + '×'), lbl,
          h('div', { class: 'hint' }, 'De 0,1× a 10×. Las curvas aceleran/frenan dentro del clip.'));
        upd(); return;
      }
      case 'volume': {
        this.panelOpen('Volumen');
        P.append(sl('Volumen', 0, 200, Math.round(o.volume * 100), 100, (v) => { o.volume = v / 100; o.mute = v === 0; this.syncMedia(this.playing); }, (v) => v + '%'),
          h('button', { class: 'btn sm', onclick: () => { o.mute = !o.mute; this.syncMedia(this.playing); this.renderTimeline(); toast(o.mute ? 'Silenciado' : 'Sonido activado'); } }, o.mute ? '🔊 Activar sonido' : '🔇 Silenciar'),
          h('div', { class: 'hint' }, 'Más de 100% amplifica el audio en el archivo exportado.'));
        return;
      }
      case 'fade': this.panelOpen('Fundidos'); P.append(sl('Entrada', 0, 50, o.fadeIn * 10, 0, (v) => { o.fadeIn = v / 10; }, (v) => (v / 10).toFixed(1) + 's'), sl('Salida', 0, 50, o.fadeOut * 10, 0, (v) => { o.fadeOut = v / 10; }, (v) => (v / 10).toFixed(1) + 's')); return;
      case 'voice': this.panelOpen('Cambiar voz'); P.append(chips(VOICE_FX, o.voice, (v) => { o.voice = v; this.syncMedia(this.playing); }), h('div', { class: 'hint' }, 'Se escucha en la vista previa y se aplica al exportar.')); return;
      case 'anim': {
        this.panelOpen('Animación');
        P.append(h('div', { class: 'hint' }, 'Entrada'), chips(ANIMS, o.animIn.type, (a) => { o.animIn.type = a; this.previewAnim(o, 'in'); }), sl('Duración', 1, 30, o.animIn.dur * 10, 5, (v) => { o.animIn.dur = v / 10; }, (v) => (v / 10).toFixed(1) + 's'),
          h('div', { class: 'hint' }, 'Salida'), chips(ANIMS, o.animOut.type, (a) => { o.animOut.type = a; this.previewAnim(o, 'out'); }), sl('Duración', 1, 30, o.animOut.dur * 10, 5, (v) => { o.animOut.dur = v / 10; }, (v) => (v / 10).toFixed(1) + 's'));
        return;
      }
      case 'oanim': {
        this.panelOpen('Animación');
        const A = [{ id: 'none', label: 'Ninguna' }, { id: 'fade', label: 'Fundido' }, { id: 'zoom', label: 'Zoom' }, { id: 'pop', label: 'Pop' }, { id: 'up', label: 'Subir' }, { id: 'down', label: 'Bajar' }, { id: 'left', label: 'Deslizar' }, { id: 'type', label: 'Máquina de escribir' }];
        P.append(h('div', { class: 'hint' }, 'Entrada'), chips(A, o.animIn || 'none', (a) => { o.animIn = a; this.seek(o.start); this.play(); }), h('div', { class: 'hint' }, 'Salida'), chips(A.filter((x) => x.id !== 'type'), o.animOut || 'none', (a) => { o.animOut = a; R(); }));
        return;
      }
      case 'textstyle': this.panelOpen('Estilo de texto'); P.append(textStylePanel(o, R)); return;
      case 'opacity': this.panelOpen('Opacidad'); P.append(sl('Opacidad', 0, 100, Math.round((o.opacity ?? 1) * 100), 100, (v) => { o.opacity = v / 100; }, (v) => v + '%')); return;
      case 'crop': {
        this.panelOpen('Recortar');
        const c = o.crop || { x: 0, y: 0, w: 1, h: 1 };
        const set = () => { o.crop = c.w >= 0.999 && c.h >= 0.999 ? null : { ...c }; R(); };
        P.append(chips([{ id: 'free', label: 'Libre' }, { id: '1', label: '1:1' }, { id: '0.5625', label: '9:16' }, { id: '1.7778', label: '16:9' }, { id: '0.8', label: '4:5' }], 'free', (r) => {
          if (r === 'free') return; const s = this.sources.get(o.src), A = +r, sa = s.width / s.height;
          if (sa > A) { c.w = A / sa; c.h = 1; } else { c.w = 1; c.h = sa / A; } c.x = (1 - c.w) / 2; c.y = (1 - c.h) / 2; set(); this.openPanel('crop', o);
        }),
        sl('Ancho', 10, 100, c.w * 100, 100, (v) => { c.w = v / 100; c.x = Math.min(c.x, 1 - c.w); set(); }), sl('Alto', 10, 100, c.h * 100, 100, (v) => { c.h = v / 100; c.y = Math.min(c.y, 1 - c.h); set(); }),
        sl('Posición X', 0, 100, (c.x / Math.max(0.001, 1 - c.w)) * 100 || 50, 50, (v) => { c.x = ((1 - c.w) * v) / 100; set(); }), sl('Posición Y', 0, 100, (c.y / Math.max(0.001, 1 - c.h)) * 100 || 50, 50, (v) => { c.y = ((1 - c.h) * v) / 100; set(); }),
        h('button', { class: 'btn sm', onclick: () => { o.crop = null; this.openPanel('crop', o); R(); } }, 'Reiniciar'));
        return;
      }
      case 'flip': this.panelOpen('Voltear'); P.append(h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { o.flipH = !o.flipH; R(); } }, '⇋ Horizontal'), h('button', { class: 'btn', onclick: () => { o.flipV = !o.flipV; R(); } }, '⇵ Vertical'))); return;
      case 'frame': {
        this.panelOpen('Encuadre');
        P.append(chips([{ id: 'contain', label: 'Ajustar' }, { id: 'cover', label: 'Rellenar' }], o.fit, (f) => { o.fit = f; R(); }),
          sl('Zoom', 50, 400, Math.round(o.zoom * 100), 100, (v) => { o.zoom = v / 100; }, (v) => v + '%'),
          sl('Posición X', -100, 100, Math.round(o.offX * 200), 0, (v) => { o.offX = v / 200; }), sl('Posición Y', -100, 100, Math.round(o.offY * 200), 0, (v) => { o.offY = v / 200; }),
          sl('Inclinación', -180, 180, Math.round(((o.tilt || 0) * 180) / Math.PI), 0, (v) => { o.tilt = (v * Math.PI) / 180; }, (v) => v + '°'));
        return;
      }
      case 'mask': {
        this.panelOpen('Máscara');
        const m = o.shape || { type: 'none', cx: 0.5, cy: 0.5, w: 0.6, h: 0.6, feather: 0.02, rot: 0, invert: false };
        const set = () => { o.shape = m.type === 'none' ? null : { ...m }; R(); };
        P.append(chips([{ id: 'none', label: 'Ninguna' }, { id: 'linear', label: 'Lineal' }, { id: 'mirror', label: 'Espejo' }, { id: 'circle', label: 'Círculo' }, { id: 'rect', label: 'Rectángulo' }], m.type, (t) => { m.type = t; set(); }),
          sl('Posición X', 0, 100, m.cx * 100, 50, (v) => { m.cx = v / 100; set(); }), sl('Posición Y', 0, 100, m.cy * 100, 50, (v) => { m.cy = v / 100; set(); }),
          sl('Ancho', 2, 150, m.w * 100, 60, (v) => { m.w = v / 100; set(); }), sl('Alto', 2, 150, m.h * 100, 60, (v) => { m.h = v / 100; set(); }),
          sl('Difuminado', 0, 30, m.feather * 100, 2, (v) => { m.feather = v / 100; set(); }), sl('Rotación', -180, 180, (m.rot * 180) / Math.PI, 0, (v) => { m.rot = (v * Math.PI) / 180; set(); }, (v) => v + '°'),
          h('button', { class: 'btn sm', onclick: () => { m.invert = !m.invert; set(); } }, 'Invertir'));
        return;
      }
      case 'chroma': {
        this.panelOpen('Croma (pantalla verde)');
        const k = o.chroma || { color: '#00ff00', sim: 0.12, smooth: 0.08, spill: 0.3 };
        const set = () => { o.chroma = { ...k }; R(); };
        P.append(h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { toast('Toca el color de fondo en la vista previa'); this.pickColor = (x, y) => { const c = this.sampleColor(x, y); if (c) { k.color = c; set(); } this.pickColor = null; this.openPanel('chroma', o); }; } }, '💧 Elegir color'),
          h('button', { class: 'btn sm', onclick: () => { k.color = '#00ff00'; set(); } }, 'Verde'), h('button', { class: 'btn sm', onclick: () => { k.color = '#0047ff'; set(); } }, 'Azul'),
          h('button', { class: 'btn sm', onclick: () => { o.chroma = null; R(); } }, 'Quitar'), h('span', { style: { width: '22px', height: '22px', borderRadius: '50%', background: k.color, border: '2px solid #fff' } })),
          sl('Intensidad', 0, 60, k.sim * 100, 12, (v) => { k.sim = v / 100; set(); }), sl('Suavizado', 0, 40, k.smooth * 100, 8, (v) => { k.smooth = v / 100; set(); }), sl('Quitar reflejo', 0, 100, k.spill * 100, 30, (v) => { k.spill = v / 100; set(); }));
        set(); return;
      }
      case 'filters': {
        const tg = this.targetsForGlobal();
        this.panelOpen(this.sel ? 'Filtros del clip' : 'Filtros (todos los clips)');
        let cat = 'Todos'; const box = h('div');
        const render = () => { box.innerHTML = ''; const row = h('div', { class: 'hscroll' }); for (const f of FILTERS.filter((x) => cat === 'Todos' || x.cat === cat || x.id === 'none')) row.append(h('button', { class: 'chip' + (tg[0]?.filter.id === f.id ? ' on' : ''), onclick: () => { for (const c of tg) c.filter = { id: f.id, amount: c.filter.amount || 1 }; render(); R(); } }, f.name)); box.append(row); };
        P.append(chips(FILTER_CATS, cat, (c) => { cat = c; render(); }), box, sl('Intensidad', 0, 100, (tg[0]?.filter.amount ?? 1) * 100, 100, (v) => { for (const c of tg) c.filter.amount = v / 100; }));
        render(); return;
      }
      case 'adjust': {
        const tg = o && this.sel ? [o] : this.targetsForGlobal();
        this.panelOpen(this.sel ? 'Ajustes del clip' : 'Ajustes (todos los clips)');
        const keys = [['brightness', 'Brillo'], ['contrast', 'Contraste'], ['saturation', 'Saturación'], ['exposure', 'Exposición'], ['sharpen', 'Nitidez', 0], ['highlights', 'Luces'], ['shadows', 'Sombras'], ['temp', 'Temperatura'], ['tint', 'Tinte'], ['vibrance', 'Intensidad'], ['fade', 'Desvanecer'], ['vignette', 'Viñeta'], ['grain', 'Grano', 0], ['clarity', 'Claridad'], ['denoise', 'Suavizar', 0], ['glow', 'Brillo difuso', 0], ['hue', 'Tono']];
        for (const [k, n, min = -100] of keys) P.append(sl(n, min, 100, Math.round((tg[0]?.adj[k] || 0) * 100), 0, (v) => { for (const c of tg) c.adj[k] = v / 100; }));
        const HSLN = ['Rojo', 'Naranja', 'Amarillo', 'Verde', 'Aguamarina', 'Azul', 'Morado', 'Magenta'];
        let ci = 0; const hb = h('div');
        const rh = () => { hb.innerHTML = ''; ['Tono', 'Saturación', 'Luminosidad'].forEach((n, j) => hb.append(sl(`${HSLN[ci]} · ${n}`, -100, 100, Math.round((tg[0]?.adj.hsl[ci][j] || 0) * 100), 0, (v) => { for (const c of tg) c.adj.hsl[ci][j] = v / 100; }))); };
        P.append(h('div', { class: 'hint' }, 'HSL'), chips(HSLN.map((n, i) => ({ id: String(i), label: n })), '0', (i) => { ci = +i; rh(); }), hb,
          h('button', { class: 'btn sm', onclick: () => { for (const c of tg) c.adj = defaultAdj(); this.openPanel('adjust', o); R(); } }, 'Reiniciar ajustes'));
        rh(); return;
      }
      case 'effects': {
        const tg = this.targetsForGlobal();
        this.panelOpen(this.sel ? 'Efectos del clip' : 'Efectos (todos los clips)');
        const box = h('div', { class: 'hscroll' });
        const render = () => { box.innerHTML = ''; for (const e of EFFECTS) box.append(h('button', { class: 'chip' + ((tg[0]?.effect.id || 0) === e.id ? ' on' : ''), onclick: () => { for (const c of tg) c.effect = { ...c.effect, id: e.id }; render(); if (!this.playing) this.play(); } }, e.name)); };
        P.append(box, sl('Intensidad', 0, 100, (tg[0]?.effect.amount ?? 0.5) * 100, 50, (v) => { for (const c of tg) c.effect.amount = v / 100; }), h('div', { class: 'hint' }, 'Los efectos animados se ven al reproducir.'));
        render(); return;
      }
      case 'transition': {
        this.panelOpen('Transición');
        P.append(chips(TRANSITIONS, o.trans.type, (t) => { o.trans.type = t; this.renderTimeline(); this.previewTransition(o); }),
          sl('Duración', 2, 20, o.trans.dur * 10, 5, (v) => { o.trans.dur = v / 10; this.renderTimeline(); }, (v) => (v / 10).toFixed(1) + 's'),
          h('button', { class: 'btn sm', onclick: () => { for (const c of this.project.clips.slice(0, -1)) c.trans = { ...o.trans }; this.renderTimeline(); toast('Aplicada a todos los cortes'); } }, 'Aplicar a todos'));
        return;
      }
      case 'format': {
        this.panelOpen('Formato');
        P.append(chips([{ id: 'orig', label: 'Original' }, { id: '9:16', label: '9:16' }, { id: '16:9', label: '16:9' }, { id: '1:1', label: '1:1' }, { id: '4:5', label: '4:5' }, { id: '3:4', label: '3:4' }, { id: '4:3', label: '4:3' }, { id: '21:9', label: '21:9' }], this.project.aspect, (a) => { this.project.aspect = a; this.layoutPreview(); }),
          h('div', { class: 'hint' }, 'Si el clip no llena el formato, se usa el Fondo (negro, color, desenfocado o imagen).'));
        return;
      }
      case 'bg': {
        this.panelOpen('Fondo');
        const bg = this.project.bg;
        P.append(chips([{ id: 'black', label: 'Negro' }, { id: 'color', label: 'Color' }, { id: 'blur', label: 'Desenfocado' }, { id: 'image', label: 'Imagen' }], bg.type, async (t) => {
          if (t === 'image') { const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return; const img = new Image(); img.src = URL.createObjectURL(f); await img.decode(); bg.img = img; bg.tex = null; }
          bg.type = t; R();
        }),
        swatches(SWATCHES, bg.color, (c) => { bg.color = c || '#000'; bg.type = 'color'; R(); }),
        sl('Desenfoque', 10, 100, (bg.blur ?? 0.6) * 100, 60, (v) => { bg.blur = v / 100; }));
        return;
      }
      case 'audio': {
        this.panelOpen('Audio');
        const recBtn = h('button', { class: 'btn' }, '🎙 Grabar voz');
        recBtn.onclick = async () => {
          if (this._rec) { const f = await this._rec.stop(); this._rec = null; clearInterval(this._recT); recBtn.textContent = '🎙 Grabar voz'; const s = await this.makeSource(f); this.project.audio.push(this.newAudio(s, 'voice', { start: this._recStart, name: 'Voz' })); this.pause(); this.commit(); this.renderTimeline(); return; }
          try { this._rec = await recordVoice(); this._recStart = this.t; this.play(); this._recT = setInterval(() => { recBtn.textContent = `⏹ Detener (${this._rec?.elapsed().toFixed(0)} s)`; }, 300); }
          catch (e) { toast('No se pudo usar el micrófono: ' + e.message); }
        };
        const sfx = h('div', { class: 'hscroll' });
        for (const s of SFX) sfx.append(h('button', { class: 'chip', onclick: async () => { const f = await makeSfx(s.id); const src = await this.makeSource(f); this.project.audio.push(this.newAudio(src, 'sfx', { name: s.label })); this.commit(); this.renderTimeline(); toast('Efecto añadido en el cursor'); } }, s.label));
        P.append(h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: async () => { const fs = await pickFiles({ accept: 'audio/*,video/*', multiple: true }); for (const f of fs) { const s = await this.makeSource(f); if (s.kind === 'video') { s.kind = 'audio'; } this.project.audio.push(this.newAudio(s, 'music')); } if (fs.length) { this.commit(); this.renderTimeline(); } } }, '🎵 Música / archivo'),
          recBtn,
          h('button', { class: 'btn', onclick: () => { const c = this.clipAtPlayhead(); if (!c) return toast('No hay clip'); this.select({ type: 'clip', obj: c }); this.action('extract'); } }, '⤓ Extraer de un clip')),
          h('div', { class: 'hint' }, 'Efectos de sonido'), sfx,
          h('div', { class: 'hint' }, 'Texto a voz: próximamente (los navegadores no permiten grabar la voz del sistema; se hará con un modelo de voz en el dispositivo).'));
        return;
      }
      case 'text': return this.addText();
      case 'stickers': {
        this.panelOpen('Stickers');
        let cat = Object.keys(STICKERS)[0]; const grid = h('div', { class: 'grid-tiles' });
        const add = (o2) => { o2.start = this.t; o2.end = Math.max(this.t + 3, this.t + 3); this.project.overlays.push(o2); this.commit(); this.ov.select(o2); this.sel = { type: 'overlay', obj: o2 }; this.renderTimeline(); R(); };
        const render = () => { grid.innerHTML = ''; for (const e of STICKERS[cat]) grid.append(h('button', { onclick: () => add(newSticker(e, { scale: 0.18 })) }, e)); };
        P.append(h('div', { class: 'row', style: { marginBottom: '6px' } },
          h('button', { class: 'btn sm', onclick: async () => { const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return; const b = busy('Recortando con IA…'); try { add(newImage(await cutoutFromFile(f), { scale: 0.35 })); } catch (e) { toast(e.message); } finally { b.close(); } } }, '✂️ Recorte propio (IA)'),
          h('button', { class: 'btn sm', onclick: async () => { const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return; const img = new Image(); img.src = URL.createObjectURL(f); await img.decode(); add(newImage(img, { scale: 0.35 })); } }, '🖼 Imagen')),
          chips(Object.keys(STICKERS), cat, (c) => { cat = c; render(); }), grid);
        render(); return;
      }
      case 'draw': {
        this.panelOpen('Dibujar');
        const d = newDrawing(); d.start = this.t; d.end = this.t + 3;
        this.project.overlays.push(d);
        let color = '#ff3d77', size = 8, mode = 'pen', cur = null;
        this.drawMode = {
          down: (x, y, ui) => { cur = { color, size: (size * ui) / Math.min(this.W, this.H), mode, opacity: 1, pts: [[x, y]] }; d.paths.push(cur); },
          move: (x, y) => { if (cur) cur.pts.push([x, y]); },
          up: () => { cur = null; this.renderTimeline(); },
        };
        P.append(chips([{ id: 'pen', label: 'Lápiz' }, { id: 'marker', label: 'Marcador' }, { id: 'neon', label: 'Neón' }, { id: 'erase', label: 'Borrador' }], mode, (m) => { mode = m; }),
          swatches(SWATCHES, color, (c) => { color = c || '#fff'; }), sl('Grosor', 1, 60, size, 8, (v) => { size = v; }),
          h('div', { class: 'hint' }, 'Dibuja sobre la vista previa. El dibujo dura 3 s; ajústalo en la línea de tiempo.'));
        return;
      }
      default: toast('Próximamente');
    }
  }
  previewAnim(o, which) {
    const lay = layout(this.project), i = this.project.clips.indexOf(o);
    const start = i >= 0 ? lay.starts[i] : o.start;
    this.seek(which === 'in' ? start : start + clipDur(o) - (o.animOut.dur + 0.3)); this.play();
    setTimeout(() => this.pause(), (which === 'in' ? o.animIn.dur + 0.4 : o.animOut.dur + 0.3) * 1000);
  }
  previewTransition(c) {
    const lay = layout(this.project), i = this.project.clips.indexOf(c);
    if (i < 0 || i >= this.project.clips.length - 1) return;
    this.seek(Math.max(0, lay.starts[i + 1] - 0.4)); this.play();
    setTimeout(() => this.pause(), (c.trans.dur + 1) * 1000);
  }
  sampleColor(x, y) {
    const it = activeLayers(this.project, this.t).find((i) => i.layer === this.sel?.obj) || activeLayers(this.project, this.t)[0];
    if (!it) return null;
    const s = this.sources.get(it.layer.src);
    const c = canvas(64, 64), ctx = c.getContext('2d');
    ctx.drawImage(s.el, 0, 0, 64, 64);
    const d = ctx.getImageData(clamp(Math.round(x * 63), 0, 63), clamp(Math.round(y * 63), 0, 63), 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  // ======================= historial
  snapshot() {
    const p = this.project;
    return {
      ...p, bg: { ...p.bg }, clips: p.clips.map(structuredCloneClip).map((c, i) => ({ ...c, id: p.clips[i].id })),
      pips: p.pips.map((c) => ({ ...structuredCloneClip(c), id: c.id })), audio: p.audio.map((a) => ({ ...a })),
      overlays: p.overlays.map((o) => ({ ...o, paths: o.paths?.map((q) => ({ ...q, pts: q.pts.slice() })) })),
    };
  }
  commit() {
    this.history = this.history.slice(0, this.hIndex + 1);
    this.history.push(this.snapshot());
    if (this.history.length > 80) this.history.shift();
    this.hIndex = this.history.length - 1;
    this.btnUndo.disabled = this.hIndex <= 0; this.btnRedo.disabled = true;
  }
  restoreH(i) {
    this.hIndex = i; const s = this.history[i];
    this.project = { ...s, bg: { ...s.bg }, clips: s.clips.map((c) => ({ ...structuredCloneClip(c), id: c.id })), pips: s.pips.map((c) => ({ ...structuredCloneClip(c), id: c.id })), audio: s.audio.map((a) => ({ ...a })), overlays: s.overlays.map((o) => ({ ...o, paths: o.paths?.map((q) => ({ ...q, pts: q.pts.slice() })) })) };
    this.sel = null; this.ov.sel = null;
    this.btnUndo.disabled = i <= 0; this.btnRedo.disabled = i >= this.history.length - 1;
    this.closePanel(true); this.showTabs(); this.layoutPreview(); this.seek(this.t);
  }
  undo() { if (this.hIndex > 0) this.restoreH(this.hIndex - 1); }
  redo() { if (this.hIndex < this.history.length - 1) this.restoreH(this.hIndex + 1); }

  // ======================= exportar
  async exportDialog() {
    if (!this.project.clips.length) return toast('Añade al menos un clip');
    this.pause();
    const ex = await import('./export.js');
    if (!ex.canExport()) return toast('Este navegador no soporta exportar video (WebCodecs). Usa Chrome, Edge o Safari 16.4+.', 5000);
    const [W, H] = outputSize(this.project, this.sources);
    const plain = ex.isPlainTrim(this.project);
    const opts = { longSide: null, fps: this.project.fps, quality: 'max', allowCopy: true, toFile: false };
    const body = h('div');
    const long = Math.max(W, H);
    const resOpts = [{ id: 'orig', label: `Original (${W}×${H})` }, ...[3840, 2560, 1920, 1280].filter((x) => x < long).map((x) => ({ id: String(x), label: x === 3840 ? '4K' : x === 2560 ? '1440p' : x === 1920 ? '1080p' : '720p' }))];
    body.append(
      plain ? h('div', { class: 'soon-box', style: { borderColor: 'rgba(47,210,139,.4)', background: 'rgba(47,210,139,.08)', color: '#9ff0c9', marginBottom: '10px' } }, '✓ Sólo has recortado: se exportará copiando el video original sin recomprimir (calidad idéntica). El corte se ajusta al fotograma clave más cercano, así que puede empezar una fracción de segundo antes.') : '',
      h('div', { class: 'hint' }, 'Resolución'), chips(resOpts, 'orig', (id) => { opts.longSide = id === 'orig' ? null : +id; opts.allowCopy = id === 'orig'; }),
      h('div', { class: 'hint' }, 'Fotogramas por segundo'), chips(['24', '25', '30', '50', '60'].map((x) => ({ id: x, label: x + (Math.round(this.project.fps) === +x ? ' (original)' : '') })), String(Math.round(this.project.fps)), (f) => { opts.fps = +f; opts.allowCopy = false; }),
      h('div', { class: 'hint' }, 'Calidad'), chips([{ id: 'max', label: 'Máxima (casi sin pérdida)' }, { id: 'high', label: 'Alta' }, { id: 'normal', label: 'Normal (archivo pequeño)' }], 'max', (q) => { opts.quality = q; }),
      window.showSaveFilePicker ? h('label', { class: 'row', style: { margin: '10px 0' } }, h('input', { type: 'checkbox', onchange: (e) => { opts.toFile = e.target.checked; } }), 'Guardar directamente en disco (recomendado para videos largos)') : '',
    );
    const go = h('button', { class: 'btn pri', style: { width: '100%', marginTop: '12px' } }, 'Exportar MP4');
    body.append(go);
    const m = modal('Exportar video', body);
    go.onclick = async () => {
      m.close();
      const ctrl = new AbortController();
      const b = busy('Preparando…');
      const cancel = h('button', { class: 'btn sm', style: { marginTop: '12px' }, onclick: () => ctrl.abort() }, 'Cancelar');
      document.querySelector('.busy .box')?.append(cancel);
      try {
        const name = (this.sources.get(this.project.clips[0].src).file.name || 'video').replace(/\.[^.]+$/, '') + '-editado.mp4';
        const blob = await ex.exportVideo(this, { ...opts, name }, (p, msg) => b.set(p, msg), ctrl.signal);
        b.close();
        if (blob) { await saveBlob(blob, name); toast(`Video exportado · ${(blob.size / 1e6).toFixed(1)} MB`, 4000); }
        else toast('Video guardado en disco', 3000);
      } catch (e) {
        console.error(e);
        if (e.name !== 'AbortError') toast('Error al exportar: ' + e.message, 6000); else toast('Exportación cancelada');
      } finally { b.close(); }
    };
  }

  async exit() {
    const r = await choose('¿Salir del editor de video?', [{ id: 'exit', label: 'Salir', desc: 'Se perderá el proyecto' }, { id: 'stay', label: 'Seguir editando' }]);
    if (r !== 'exit') return;
    this.pause();
    this._ro.disconnect();
    this.mediaBox.remove();
    for (const s of this.sources.values()) URL.revokeObjectURL(s.url);
    this.gl.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.onExit && this.onExit();
  }
}

function structuredCloneClip(c) {
  const { _proxy, _thumbUrl, _thumbKey, ...rest } = c; void _proxy; void _thumbUrl; void _thumbKey;
  const r = structuredClone(rest);
  r.id = uid();
  return r;
}
export { TEXT_STYLES };
