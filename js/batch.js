// Edición por lotes: aplica el mismo filtro/ajuste/plantilla a muchas fotos a resolución completa.
import { h, toast, busy, slider, chips, canvas, canvasToBlob, saveBlob, loadImageFile, scaledCanvas, choose } from './core/ui.js';
import { icon } from './core/icons.js';
import { renderFull, addAdj, defaultAdj, curvesLUT, curvesIdentity, EFFECTS } from './core/gl.js';
import { FILTERS, FILTER_CATS, getFilter, myTemplates } from './core/presets.js';
import { makeZip } from './core/zip.js';
import { analyze, autoAdjust } from './photo/tools-basic.js';

export class Batch {
  constructor(root, { onExit }) {
    this.root = root; this.onExit = onExit;
    this.cfg = { filter: 'none', amount: 1, auto: false, effect: 0, effAmt: 0.5, tpl: null, format: 'png', out: 'zip', extra: defaultAdj() };
    root.append(h('div', { class: 'topbar' }, h('button', { class: 'tb-btn', onclick: () => this.exit() }, icon('back')), h('b', {}, 'Edición por lotes'), h('div', { class: 'grow' }),
      h('button', { class: 'btn-export', onclick: () => this.run() }, 'Procesar')));
    this.grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(96px,1fr))', gap: '6px', padding: '10px', overflowY: 'auto', flex: '1' } });
    this.panel = h('div', { class: 'panel', style: { maxHeight: '50vh' } });
    root.append(this.grid, h('div', { class: 'bottom' }, this.panel));
  }
  async load(files) {
    this.files = files;
    const b = busy('Cargando…');
    try { this.thumbs = []; for (const f of files) { const im = await loadImageFile(f); this.thumbs.push({ f, src: scaledCanvas(im, 240), w: im.width, h: im.height }); im.close?.(); } }
    finally { b.close(); }
    this.renderPanel(); this.preview();
  }
  params(img) {
    let adj = addAdj(defaultAdj(), getFilter(this.cfg.filter).adj, this.cfg.amount);
    let curves = null, effect = this.cfg.effect ? { id: this.cfg.effect, amount: this.cfg.effAmt } : null;
    if (this.cfg.tpl) {
      const t = myTemplates().find((x) => x.id === this.cfg.tpl);
      if (t) { adj = addAdj(addAdj(t.adj || defaultAdj(), getFilter(t.filter).adj, t.amount ?? 1), {}, 1); curves = t.curves; if (t.effect) effect = t.effect; }
    }
    if (this.cfg.auto) adj = addAdj(adj, autoAdjust(analyze(img)), 1);
    adj = addAdj(adj, this.cfg.extra, 1);
    const lutOn = curves && !curvesIdentity(curves);
    return { adj, lut: lutOn, lutData: lutOn ? curvesLUT(curves) : null, effect, mips: true };
  }
  preview() {
    clearTimeout(this._pt);
    this._pt = setTimeout(() => {
      this.grid.innerHTML = '';
      for (const t of this.thumbs) {
        const c = renderFull(t.src, this.params(t.src));
        Object.assign(c.style, { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: '10px', background: '#222' });
        this.grid.append(h('div', {}, c, h('div', { class: 'hint', style: { margin: '2px 0 0', fontSize: '10px' } }, `${t.w}×${t.h}`)));
      }
    }, 80);
  }
  renderPanel() {
    const P = this.panel; P.innerHTML = '';
    let cat = 'Todos'; const fbox = h('div', { class: 'hscroll' });
    const rf = () => { fbox.innerHTML = ''; for (const f of FILTERS.filter((x) => cat === 'Todos' || x.cat === cat || x.id === 'none')) fbox.append(h('button', { class: 'chip' + (this.cfg.filter === f.id ? ' on' : ''), onclick: () => { this.cfg.filter = f.id; this.cfg.tpl = null; rf(); this.preview(); } }, f.name)); };
    const mine = myTemplates();
    P.append(...[
      h('div', { class: 'hint' }, `${this.thumbs.length} fotos · se procesan a resolución completa`),
      chips(FILTER_CATS, cat, (c) => { cat = c; rf(); }), fbox,
      slider({ label: 'Intensidad', min: 0, max: 100, value: 100, def: 100, onInput: (v) => { this.cfg.amount = v / 100; this.preview(); } }),
      h('label', { class: 'row', style: { margin: '6px 0' } }, h('input', { type: 'checkbox', onchange: (e) => { this.cfg.auto = e.target.checked; this.preview(); } }), 'Arreglo automático por foto (exposición y color)'),
      mine.length ? h('div', {}, h('div', { class: 'hint' }, 'Mis plantillas'), chips([{ id: '', label: 'Ninguna' }, ...mine.map((t) => ({ id: t.id, label: t.name }))], '', (id) => { this.cfg.tpl = id || null; this.preview(); })) : null,
      h('div', { class: 'hint' }, 'Efecto'), chips(EFFECTS.map((e) => ({ id: String(e.id), label: e.name })), '0', (id) => { this.cfg.effect = +id; this.preview(); }),
      ...[['brightness', 'Brillo'], ['contrast', 'Contraste'], ['saturation', 'Saturación'], ['temp', 'Temperatura'], ['sharpen', 'Nitidez', 0]].map(([k, n, min = -100]) => slider({ label: n, min, max: 100, value: 0, def: 0, onInput: (v) => { this.cfg.extra[k] = v / 100; this.preview(); } })),
      h('div', { class: 'hint' }, 'Formato de salida'), chips([{ id: 'png', label: 'PNG sin pérdida' }, { id: 'jpg', label: 'JPEG 100%' }], 'png', (f) => { this.cfg.format = f; }),
      h('div', { class: 'hint' }, 'Guardar como'), chips([{ id: 'zip', label: 'Un ZIP' }, { id: 'each', label: 'Archivos sueltos' }], 'zip', (o) => { this.cfg.out = o; }),
    ].filter(Boolean));
    rf();
  }
  async run() {
    const b = busy('Procesando…');
    const out = [];
    try {
      for (let i = 0; i < this.files.length; i++) {
        b.set(i / this.files.length, `Foto ${i + 1} de ${this.files.length}…`);
        const im = await loadImageFile(this.files[i]);
        const base = canvas(im.width, im.height); base.getContext('2d').drawImage(im, 0, 0); im.close?.();
        let res = renderFull(base, this.params(scaledCanvas(base, 256)));
        if (this.cfg.format === 'jpg') { const c = canvas(res.width, res.height), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(res, 0, 0); res = c; }
        const blob = await canvasToBlob(res, this.cfg.format === 'png' ? 'image/png' : 'image/jpeg', 1);
        out.push({ name: this.files[i].name.replace(/\.[^.]+$/, '') + '-editada.' + this.cfg.format, blob });
        await new Promise((r) => setTimeout(r, 0));
      }
      b.close();
      if (this.cfg.out === 'zip') await saveBlob(await makeZip(out), 'fotos-editadas.zip');
      else for (const f of out) { await saveBlob(f.blob, f.name); }
      toast(`${out.length} fotos procesadas`);
    } catch (e) { console.error(e); toast('Error: ' + e.message, 5000); } finally { b.close(); }
  }
  async exit() { const r = await choose('¿Salir?', [{ id: 'exit', label: 'Salir' }, { id: 'stay', label: 'Seguir' }]); if (r === 'exit') this.onExit(); }
}
