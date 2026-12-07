// Superposición: añadir imágenes encima de la foto y editarlas (opacidad, borrador, recorte IA, ajustes,
// mezcla, contorno, efectos, proyección, reshape, máscara, recortar, copiar, voltear, eliminar).
import { h, toast, busy, canvas, chips, swatches, pickFiles, loadImageFile, modal, clamp, uid, SWATCHES } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { newImage, identityMesh, objSize } from '../core/overlay.js';
import { renderFull, defaultAdj, addAdj, isAdjIdentity, EFFECTS } from '../core/gl.js';

const MAXS = 3000;
const BLENDS = [['normal', 'Normal'], ['multiply', 'Multiplicar'], ['screen', 'Trama'], ['overlay', 'Superponer'], ['soft-light', 'Luz suave'], ['hard-light', 'Luz fuerte'],
  ['darken', 'Oscurecer'], ['lighten', 'Aclarar'], ['color-dodge', 'Sobreexponer'], ['color-burn', 'Subexponer'], ['difference', 'Diferencia'], ['exclusion', 'Exclusión'],
  ['hue', 'Tono'], ['saturation', 'Saturación'], ['color', 'Color'], ['luminosity', 'Luminosidad']];
const ADJ = [['brightness', 'Brillo'], ['contrast', 'Contraste'], ['saturation', 'Saturación'], ['exposure', 'Exposición'], ['temp', 'Temperatura'], ['tint', 'Tinte'], ['hue', 'Tono'], ['sharpen', 'Nitidez', 0], ['fade', 'Desvanecer']];

function cap(img) {
  const k = Math.min(1, MAXS / Math.max(img.width, img.height));
  const c = canvas(img.width * k, img.height * k), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
function cropTo(src, r) {
  const x = Math.round(r.x * src.width), y = Math.round(r.y * src.height), w = Math.max(1, Math.round(r.w * src.width)), hh = Math.max(1, Math.round(r.h * src.height));
  const c = canvas(w, hh); c.getContext('2d').drawImage(src, x, y, w, hh, 0, 0, w, hh);
  return c;
}

/** Diálogo para elegir qué parte de la imagen usar. Devuelve {x,y,w,h} normalizado o null */
export function cropDialog(img, init) {
  return new Promise((resolve) => {
    const S = Math.min(innerWidth - 40, 380), k = S / Math.max(img.width, img.height);
    const cw = Math.round(img.width * k), ch = Math.round(img.height * k);
    const cv = h('canvas', { width: cw * 2, height: ch * 2, style: { width: cw + 'px', height: ch + 'px', display: 'block', margin: '0 auto', touchAction: 'none', borderRadius: '8px' } });
    const ctx = cv.getContext('2d');
    let r = init ? { ...init } : { x: 0, y: 0, w: 1, h: 1 }, ratio = null;
    const draw = () => {
      ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height);
      const X = r.x * cv.width, Y = r.y * cv.height, Wd = r.w * cv.width, Hd = r.h * cv.height;
      ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.rect(0, 0, cv.width, cv.height); ctx.rect(X, Y, Wd, Hd); ctx.fill('evenodd');
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.strokeRect(X, Y, Wd, Hd);
      ctx.fillStyle = '#fff'; for (const [a, b] of [[X, Y], [X + Wd, Y], [X, Y + Hd], [X + Wd, Y + Hd]]) ctx.fillRect(a - 10, b - 10, 20, 20);
    };
    let drag = null;
    const pos = (e) => { const b = cv.getBoundingClientRect(); return [clamp((e.clientX - b.left) / b.width, 0, 1), clamp((e.clientY - b.top) / b.height, 0, 1)]; };
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId); const [x, y] = pos(e), t = 0.07;
      const cs = { tl: [r.x, r.y], tr: [r.x + r.w, r.y], bl: [r.x, r.y + r.h], br: [r.x + r.w, r.y + r.h] };
      drag = null;
      for (const [kk, c] of Object.entries(cs)) if (Math.abs(c[0] - x) < t && Math.abs(c[1] - y) < t) drag = { k: kk, r0: { ...r }, x, y };
      if (!drag && x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h) drag = { k: 'm', r0: { ...r }, x, y };
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return; const [x, y] = pos(e), dx = x - drag.x, dy = y - drag.y, r0 = drag.r0;
      let { x: nx, y: ny, w, h: hh } = r0;
      if (drag.k === 'm') { nx = clamp(r0.x + dx, 0, 1 - r0.w); ny = clamp(r0.y + dy, 0, 1 - r0.h); }
      else {
        if (drag.k.includes('l')) { nx = clamp(r0.x + dx, 0, r0.x + r0.w - 0.05); w = r0.x + r0.w - nx; }
        if (drag.k.includes('r')) w = clamp(r0.w + dx, 0.05, 1 - r0.x);
        if (drag.k.includes('t')) { ny = clamp(r0.y + dy, 0, r0.y + r0.h - 0.05); hh = r0.y + r0.h - ny; }
        if (drag.k.includes('b')) hh = clamp(r0.h + dy, 0.05, 1 - r0.y);
        if (ratio) { const rr = (ratio * img.height) / img.width; hh = w / rr; if (ny + hh > 1) { hh = 1 - ny; w = hh * rr; } if (drag.k.includes('t')) ny = r0.y + r0.h - hh; if (drag.k.includes('l')) nx = r0.x + r0.w - w; }
      }
      r = { x: nx, y: ny, w, h: hh }; draw();
    });
    cv.addEventListener('pointerup', () => { drag = null; });
    let done = false;
    const ok = h('button', { class: 'btn pri', style: { flex: 1 } }, 'Usar esta parte');
    const all = h('button', { class: 'btn', onclick: () => { r = { x: 0, y: 0, w: 1, h: 1 }; draw(); } }, 'Toda');
    const m = modal('Elige qué parte de la imagen añadir', h('div', {},
      chips([{ id: 'free', label: 'Libre' }, { id: '1', label: '1:1' }, { id: '0.8', label: '4:5' }, { id: '0.5625', label: '9:16' }, { id: '1.7778', label: '16:9' }], 'free', (id) => {
        ratio = id === 'free' ? null : +id;
        if (ratio) { const sa = img.width / img.height; if (sa > ratio) { r.w = ratio / sa; r.h = 1; } else { r.w = 1; r.h = sa / ratio; } r.x = (1 - r.w) / 2; r.y = (1 - r.h) / 2; draw(); }
      }), cv, h('div', { class: 'row', style: { marginTop: '12px' } }, all, ok)), { onClose: () => { if (!done) resolve(null); } });
    ok.onclick = () => { done = true; m.close(); resolve(r); };
    draw();
  });
}

/** Recalcula la imagen procesada (ajustes/efecto) y las máscaras (borrador/recorte IA) */
export function processBase(o) {
  const adj = addAdj(defaultAdj(), o.adj || {}, 1);
  o._base = isAdjIdentity(adj) && !o.effect ? o.src : renderFull(o.src, { adj, effect: o.effect, mips: true });
  composeMasks(o);
}
export function composeMasks(o) {
  const b = o._base || o.src;
  if (!o.cut && !o.erase) { o.img = b; o._ver = (o._ver || 0) + 1; return; }
  const c = canvas(b.width, b.height), x = c.getContext('2d');
  x.drawImage(b, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  if (o.cut) x.drawImage(o.cut, 0, 0, c.width, c.height);
  if (o.erase) x.drawImage(o.erase, 0, 0, c.width, c.height);
  o.img = c; o._ver = (o._ver || 0) + 1;
}

const ACTIONS = [
  { id: 'add', label: 'Añadir', icon: 'plus' }, { id: 'opacity', label: 'Opacidad', icon: 'opacity' }, { id: 'erase', label: 'Borrar', icon: 'eraser' },
  { id: 'cutout', label: 'Recorte IA', icon: 'cutout' }, { id: 'adjust', label: 'Ajustes', icon: 'adjust' }, { id: 'blend', label: 'Mezcla', icon: 'layers' },
  { id: 'stroke', label: 'Contorno', icon: 'frame' }, { id: 'effects', label: 'Efectos', icon: 'effects' }, { id: 'projection', label: 'Proyección', icon: 'aspect' },
  { id: 'reshape', label: 'Reshape', icon: 'reshape' }, { id: 'mask', label: 'Máscara', icon: 'mask' }, { id: 'crop', label: 'Recortar', icon: 'crop' },
  { id: 'copy', label: 'Copiar', icon: 'copy' }, { id: 'flip', label: 'Voltear', icon: 'flip' }, { id: 'delete', label: 'Eliminar', icon: 'trash' },
];

export const overlayTool = {
  id: 'overlay', label: 'Superposición', icon: 'pip', inline: true,
  open(ed, panel) {
    this.ed = ed; this.size = 40; this.action = null;
    const sel = ed.ov.sel;
    this.cur = sel && sel.type === 'image' ? sel : [...ed.state.overlays].reverse().find((o) => o.type === 'image') || null;
    this.sub = h('div');
    this.row = ed.iconRow(ACTIONS, null, (a) => this.act(a), null, { repeat: true });
    panel.append(this.row, this.sub);
    ed.onOverlaySelect = (o) => { if (o && o.type === 'image') { this.cur = o; if (this.action) this.showSub(this.action); } };
    if (!this.cur) this.act('add');
  },
  close(ed) { ed.onOverlaySelect = null; ed.pointerTool = null; },
  need() { if (!this.cur || !this.ed.state.overlays.includes(this.cur)) { toast('Añade o toca una imagen superpuesta primero'); return false; } return true; },
  changed() { const ed = this.ed; ed._forceCommit = true; ed.requestRender(); },
  commit(label) { const ed = this.ed; ed.commit(label || 'Superposición'); ed._forceCommit = false; },
  async act(a) {
    const ed = this.ed;
    this.action = a; ed.pointerTool = null; ed.setActionSlider(null); this.sub.innerHTML = '';
    if (a === 'add') return this.add();
    if (!this.need()) return;
    const o = this.cur;
    if (a === 'copy') {
      const c = { ...o, id: uid(), x: o.x + 0.04, y: o.y + 0.04, adj: { ...(o.adj || {}) }, mask: o.mask ? { ...o.mask } : null, stroke: o.stroke ? { ...o.stroke } : null, mesh: o.mesh ? { n: o.mesh.n, pts: o.mesh.pts.map((p) => p.slice()) } : null, _dec: null };
      ed.state.overlays.push(c); this.cur = c; ed.ov.select(c); this.commit('Copiar superposición'); return;
    }
    if (a === 'delete') { ed.state.overlays = ed.state.overlays.filter((x) => x !== o); this.cur = null; ed.ov.select(null); this.commit('Eliminar superposición'); return; }
    if (a === 'cutout') {
      const b = busy('Recortando con IA…');
      try {
        const { segmentPerson, maskToCanvas } = await import('../core/ai.js');
        const seg = await segmentPerson(o.src);
        o.cut = maskToCanvas({ w: seg.w, h: seg.h, data: seg.person }, o.src.width, o.src.height, { threshold: 0.5, soft: 0.12 });
        composeMasks(o); this.commit('Recorte IA');
      } catch (e) { toast('No se pudo recortar: ' + e.message); } finally { b.close(); }
      return;
    }
    if (a === 'crop') {
      const r = await cropDialog(o.orig || o.src, o.crop);
      if (!r) return;
      o.crop = r; o.src = cropTo(o.orig || o.src, r); o.cut = null; o.erase = null; o.mesh = null;
      processBase(o); this.commit('Recortar superposición'); return;
    }
    this.showSub(a);
  },
  async add() {
    const ed = this.ed;
    const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return;
    const bmp = await loadImageFile(f);
    const orig = cap(bmp); bmp.close && bmp.close();
    const r = await cropDialog(orig);
    if (!r) return;
    const src = cropTo(orig, r);
    const o = newImage(src, { orig, crop: r, src, adj: {}, effect: null, scale: 0.5, blend: 'normal' });
    processBase(o);
    ed.state.overlays.push(o); this.cur = o; ed.ov.select(o);
    this.commit('Añadir superposición');
    toast('Muévela con un dedo; pellizca para escalar y girar', 2200);
  },
  showSub(a) {
    const ed = this.ed, o = this.cur, S = this.sub;
    S.innerHTML = ''; ed.pointerTool = null;
    const rebuild = () => { cancelAnimationFrame(this._rb); this._rb = requestAnimationFrame(() => { processBase(o); this.changed(); }); };
    if (a === 'opacity') ed.setActionSlider({ label: 'Opacidad', min: 5, max: 100, def: 100, get: () => Math.round((o.opacity ?? 1) * 100), set: (v) => { o.opacity = v / 100; this.changed(); } });
    if (a === 'adjust') ed.paramChips(ADJ.map(([k, label, min = -100]) => ({ label, min, max: 100, def: 0, get: () => Math.round(((o.adj || {})[k] || 0) * 100), set: (v) => { (o.adj ||= {})[k] = v / 100; rebuild(); } })));
    if (a === 'blend') S.append(chips(BLENDS.map(([id, label]) => ({ id, label })), o.blend || 'normal', (b) => { o.blend = b; this.changed(); }));
    if (a === 'stroke') {
      o.stroke ||= { width: 0, color: '#ffffff' };
      S.append(swatches(SWATCHES, o.stroke.color, (c) => { o.stroke = { ...o.stroke, color: c || '#fff', width: o.stroke.width || 0.02 }; this.changed(); ed.setActionSlider(sl); }));
      const sl = { label: 'Grosor', min: 0, max: 100, def: 0, get: () => Math.round(o.stroke.width * 1000), set: (v) => { o.stroke = { ...o.stroke, width: v / 1000 }; this.changed(); } };
      ed.setActionSlider(sl);
    }
    if (a === 'effects') {
      S.append(chips([{ id: '0', label: 'Ninguno' }, ...EFFECTS.filter((e) => e.id).map((e) => ({ id: String(e.id), label: e.name }))], String(o.effect?.id || 0), (id) => { o.effect = +id ? { id: +id, amount: o.effect?.amount ?? 0.6 } : null; rebuild(); }));
      ed.setActionSlider({ label: 'Intensidad', min: 0, max: 100, def: 60, get: () => Math.round((o.effect?.amount ?? 0.6) * 100), set: (v) => { if (o.effect) { o.effect = { ...o.effect, amount: v / 100 }; rebuild(); } } });
    }
    if (a === 'mask') {
      o.mask ||= { type: 'none', cx: 0.5, cy: 0.5, w: 0.8, h: 0.8, feather: 0.05, invert: false };
      S.append(chips([{ id: 'none', label: 'Ninguna' }, { id: 'circle', label: 'Círculo' }, { id: 'rect', label: 'Rectángulo' }, { id: 'heart', label: 'Corazón' }, { id: 'linear', label: 'Lineal' }, { id: 'radial', label: 'Radial' }], o.mask.type, (t) => { o.mask = { ...o.mask, type: t }; this.changed(); }),
        h('button', { class: 'btn sm', onclick: () => { o.mask = { ...o.mask, invert: !o.mask.invert }; this.changed(); } }, 'Invertir'));
      const P = (label, key, min, max, def) => ({ label, min, max, def, get: () => Math.round(o.mask[key] * 100), set: (v) => { o.mask = { ...o.mask, [key]: v / 100 }; this.changed(); } });
      ed.paramChips([P('Ancho', 'w', 5, 150, 80), P('Alto', 'h', 5, 150, 80), P('Posición X', 'cx', 0, 100, 50), P('Posición Y', 'cy', 0, 100, 50), P('Difuminado', 'feather', 0, 50, 5)]);
    }
    if (a === 'flip') S.append(h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { o.flip = !o.flip; this.commit('Voltear'); } }, '⇋ Horizontal'), h('button', { class: 'btn sm', onclick: () => { o.flipV = !o.flipV; this.commit('Voltear'); } }, '⇵ Vertical')));
    if (a === 'erase') this.eraseMode(S);
    if (a === 'projection' || a === 'reshape') this.meshMode(a === 'projection' ? 2 : 4, S);
  },
  /** coords de escenario → coords locales normalizadas del objeto (-0.5..0.5) */
  toLocal(o, sx, sy) {
    const ed = this.ed, { SW, SH } = ed.geo, sz = objSize(ed.ovC.getContext('2d'), o, SW, SH);
    const dx = sx - o.x * SW, dy = sy - o.y * SH, c = Math.cos(-o.rot), s = Math.sin(-o.rot);
    let lx = (dx * c - dy * s) / sz.w, ly = (dx * s + dy * c) / sz.h;
    if (o.flip) lx = -lx; if (o.flipV) ly = -ly;
    return [lx, ly, sz];
  },
  toStage(o, lx, ly) {
    const ed = this.ed, { SW, SH } = ed.geo, sz = objSize(ed.ovC.getContext('2d'), o, SW, SH);
    if (o.flip) lx = -lx; if (o.flipV) ly = -ly;
    const x = lx * sz.w, y = ly * sz.h, c = Math.cos(o.rot), s = Math.sin(o.rot);
    return [o.x * SW + x * c - y * s, o.y * SH + x * s + y * c];
  },
  eraseMode(S) {
    const ed = this.ed, o = this.cur, self = this;
    this.restore = false;
    S.append(ed.iconRow([{ id: 'erase', label: 'Borrar', icon: 'eraser' }, { id: 'restore', label: 'Restaurar', icon: 'brush' }], 'erase', (m) => { self.restore = m === 'restore'; }));
    ed.setActionSlider({ label: 'Tamaño', min: 4, max: 200, def: 40, get: () => this.size, set: (v) => { this.size = v; ed.previewBrush(); } });
    let last = null;
    const paint = (p, e) => {
      const [lx, ly, sz] = self.toLocal(o, p.sx, p.sy);
      const W = o.src.width, H = o.src.height, x = o.erase.getContext('2d');
      const px = (lx + 0.5) * W, py = (ly + 0.5) * H, r = ((this.size * p.uiScale) / 2) * (W / sz.w);
      x.globalCompositeOperation = self.restore ? 'source-over' : 'destination-out';
      x.fillStyle = '#fff'; x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineWidth = r * 2;
      if (last) { x.beginPath(); x.moveTo(last[0], last[1]); x.lineTo(px, py); x.stroke(); }
      x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
      last = [px, py]; void e;
      composeMasks(o); ed.requestRender();
    };
    ed.pointerTool = {
      down(p, e) {
        // copia nueva de la máscara (para que deshacer funcione)
        const n = canvas(o.src.width, o.src.height), nx = n.getContext('2d');
        if (o.erase) nx.drawImage(o.erase, 0, 0); else { nx.fillStyle = '#fff'; nx.fillRect(0, 0, n.width, n.height); }
        o.erase = n; last = null; paint(p, e);
      },
      move(p, e) { paint(p, e); },
      up() { last = null; self.commit('Borrar en superposición'); },
      cancel() { last = null; },
    };
  },
  meshMode(n, S) {
    const ed = this.ed, o = this.cur, self = this;
    if (!o.mesh || o.mesh.n !== n) o.mesh = identityMesh(n);
    S.append(h('div', { class: 'row' }, h('span', { class: 'hint', style: { margin: 0 } }, n === 2 ? 'Arrastra las 4 esquinas para dar perspectiva.' : 'Arrastra los puntos para deformar la imagen.'),
      h('button', { class: 'btn sm', onclick: () => { o.mesh = n === 2 ? null : null; o.mesh = identityMesh(n); self.commit('Restablecer'); } }, 'Restablecer')));
    let drag = -1;
    ed.pointerTool = {
      down(p) {
        let best = -1, bd = 30 * p.uiScale;
        o.mesh.pts.forEach((q, i) => { const [x, y] = self.toStage(o, q[0], q[1]); const d = Math.hypot(x - p.sx, y - p.sy); if (d < bd) { bd = d; best = i; } });
        drag = best;
        if (drag >= 0) o.mesh = { n: o.mesh.n, pts: o.mesh.pts.map((q) => q.slice()) };
      },
      move(p) { if (drag < 0) return; const [lx, ly] = self.toLocal(o, p.sx, p.sy); o.mesh.pts[drag] = [lx, ly]; ed.requestRender(); },
      up() { if (drag >= 0) self.commit(n === 2 ? 'Proyección' : 'Reshape superposición'); drag = -1; },
      cancel() { drag = -1; },
    };
  },
  drawUI(ed, ctx, ui) {
    const o = this.cur; if (!o || !ed.state.overlays.includes(o)) return;
    if (this.action === 'erase') { ed.drawBrush(ctx, ui, this.size / 2); return; }
    if ((this.action === 'projection' || this.action === 'reshape') && o.mesh) {
      const n = o.mesh.n, P = o.mesh.pts.map((q) => this.toStage(o, q[0], q[1]));
      ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.5 * ui;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const a = P[j * n + i];
        if (i < n - 1) { const b = P[j * n + i + 1]; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
        if (j < n - 1) { const b = P[(j + 1) * n + i]; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
      }
      for (const [x, y] of P) { ctx.fillStyle = '#ff3d77'; ctx.beginPath(); ctx.arc(x, y, 9 * ui, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.stroke(); }
      ctx.restore();
    }
  },
};
