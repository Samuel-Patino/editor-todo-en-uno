// Capas encima de la imagen/video: texto, stickers, imágenes, dibujos.
// Coordenadas normalizadas al lienzo (0..1) → se dibujan nítidas a cualquier resolución.
import { uid } from './ui.js';

export const FONTS = {
  sans: { label: 'Moderna', css: '-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif' },
  serif: { label: 'Clásica', css: 'Georgia,"Times New Roman",serif' },
  rounded: { label: 'Redonda', css: '"Arial Rounded MT Bold","SF Pro Rounded","Nunito","Varela Round",sans-serif' },
  impact: { label: 'Impacto', css: 'Impact,"Arial Black","Haettenschweiler",sans-serif' },
  script: { label: 'Manuscrita', css: '"Snell Roundhand","Segoe Script","Brush Script MT","Lucida Handwriting",cursive' },
  mono: { label: 'Máquina', css: '"Courier New",Menlo,Consolas,monospace' },
  condensed: { label: 'Condensada', css: '"Avenir Next Condensed","Arial Narrow","Roboto Condensed",sans-serif' },
  marker: { label: 'Marcador', css: '"Marker Felt","Comic Sans MS","Chalkboard SE",cursive' },
};

export function newText(props = {}) {
  return { id: uid(), type: 'text', x: 0.5, y: 0.5, rot: 0, opacity: 1, text: 'Texto', font: 'sans', size: 0.06, color: '#ffffff', bold: true, italic: false,
    stroke: 0, strokeColor: '#000000', shadow: 0.4, bg: null, align: 'center', spacing: 0, curve: 0, ...props };
}
export function newSticker(emoji, props = {}) { return { id: uid(), type: 'sticker', x: 0.5, y: 0.5, rot: 0, opacity: 1, emoji, scale: 0.22, ...props }; }
export function newImage(img, props = {}) { return { id: uid(), type: 'image', x: 0.5, y: 0.5, rot: 0, opacity: 1, img, scale: 0.4, ...props }; }
export function newDrawing() { return { id: uid(), type: 'drawing', x: 0.5, y: 0.5, rot: 0, opacity: 1, paths: [] }; }

function textFont(o, fs) { return `${o.italic ? 'italic ' : ''}${o.bold ? '800' : '500'} ${fs}px ${FONTS[o.font]?.css || FONTS.sans.css}`; }

/** Tamaño en px del objeto (sin rotación) para un lienzo W x H */
export function objSize(ctx, o, W, H) {
  if (o.type === 'text') {
    const fs = o.size * Math.min(W, H) * 1.6;
    ctx.save(); ctx.font = textFont(o, fs);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(o.spacing || 0) * fs}px`;
    const lines = String(o.text).split('\n');
    const w = Math.max(...lines.map((l) => ctx.measureText(l || ' ').width));
    ctx.restore();
    const pad = fs * (o.bg ? 0.45 : 0.15);
    return { w: w + pad * 2, h: lines.length * fs * 1.2 + pad * 2, fs, pad, lines };
  }
  if (o.type === 'sticker') { const s = o.scale * Math.min(W, H); return { w: s, h: s }; }
  if (o.type === 'image') { const iw = o.img.width || o.img.videoWidth || 1, ih = o.img.height || o.img.videoHeight || 1; const w = o.scale * Math.min(W, H); return { w, h: (w * ih) / iw }; }
  if (o.type === 'drawing') return { w: W, h: H };
  if (o.type === 'pip') { const w = o.scale * Math.min(W, H); return { w, h: w * (o.ah || 1) }; }
  return { w: 10, h: 10 };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** Estado de animación de entrada/salida para video */
export function animState(o, t) {
  const st = { alpha: 1, scale: 1, dx: 0, dy: 0, chars: Infinity };
  if (t == null || o.start == null) return st;
  const ain = o.animIn || 'none', aout = o.animOut || 'none', d = 0.45;
  const pin = Math.min(1, (t - o.start) / d), pout = Math.min(1, (o.end - t) / d);
  const ease = (x) => 1 - Math.pow(1 - Math.max(0, x), 3);
  const apply = (kind, p) => {
    const e = ease(p);
    if (kind === 'fade') st.alpha *= e;
    if (kind === 'zoom') { st.scale *= 0.4 + 0.6 * e; st.alpha *= e; }
    if (kind === 'pop') { st.scale *= p < 1 ? 0.6 + 0.6 * Math.sin(e * Math.PI * 0.75) : 1; st.alpha *= Math.min(1, p * 3); }
    if (kind === 'up') { st.dy += (1 - e) * 0.12; st.alpha *= e; }
    if (kind === 'down') { st.dy -= (1 - e) * 0.12; st.alpha *= e; }
    if (kind === 'left') { st.dx += (1 - e) * 0.25; st.alpha *= e; }
    if (kind === 'type' && o.type === 'text') st.chars = Math.floor(p * String(o.text).length * 1.0001);
  };
  if (ain !== 'none' && pin < 1) apply(ain, pin);
  if (aout !== 'none' && pout < 1) apply(aout === 'type' ? 'fade' : aout, pout);
  return st;
}

/** Dibuja un objeto. t = tiempo (video) o null */
export function drawObj(ctx, o, W, H, t = null) {
  if (t != null && o.start != null && (t < o.start || t > o.end)) return;
  const an = animState(o, t);
  if (an.alpha <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = (o.opacity ?? 1) * an.alpha;
  if (o.type === 'drawing') {
    for (const p of o.paths) drawPath(ctx, p, W, H);
    ctx.restore();
    return;
  }
  ctx.translate((o.x + an.dx) * W, (o.y + an.dy) * H);
  ctx.rotate(o.rot || 0);
  if (an.scale !== 1) ctx.scale(an.scale, an.scale);
  const sz = objSize(ctx, o, W, H);
  if (o.type === 'text') {
    const { fs, pad, lines } = sz;
    if (o.bg) { ctx.fillStyle = o.bg; roundRect(ctx, -sz.w / 2, -sz.h / 2, sz.w, sz.h, fs * 0.3); ctx.fill(); }
    ctx.font = textFont(o, fs);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(o.spacing || 0) * fs}px`;
    ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle';
    const ax = o.align === 'left' ? -sz.w / 2 + pad : o.align === 'right' ? sz.w / 2 - pad : 0;
    let remaining = an.chars;
    lines.forEach((ln, i) => {
      let s = ln;
      if (remaining !== Infinity) { s = ln.slice(0, Math.max(0, remaining)); remaining -= ln.length + 1; }
      const y = -sz.h / 2 + pad + fs * 1.2 * (i + 0.5);
      if (o.shadow) { ctx.shadowColor = `rgba(0,0,0,${0.6 * o.shadow})`; ctx.shadowBlur = fs * 0.25 * o.shadow; ctx.shadowOffsetY = fs * 0.05; }
      if (o.stroke) {
        ctx.lineJoin = 'round'; ctx.lineWidth = o.stroke * fs * 0.25; ctx.strokeStyle = o.strokeColor;
        ctx.strokeText(s, ax, y);
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = o.color;
      ctx.fillText(s, ax, y);
      ctx.shadowColor = 'transparent';
    });
  } else if (o.type === 'sticker') {
    ctx.font = `${sz.w * 0.86}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(o.emoji, 0, sz.h * 0.04);
  } else if (o.type === 'image') {
    if (o.flip) ctx.scale(-1, 1);
    ctx.drawImage(o.img, -sz.w / 2, -sz.h / 2, sz.w, sz.h);
  }
  ctx.restore();
}

export function drawPath(ctx, p, W, H) {
  if (!p.pts.length) return;
  ctx.save();
  ctx.globalAlpha *= p.opacity ?? 1;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = p.color; ctx.fillStyle = p.color;
  ctx.lineWidth = p.size * Math.min(W, H);
  if (p.mode === 'erase') ctx.globalCompositeOperation = 'destination-out';
  if (p.mode === 'neon') { ctx.shadowColor = p.color; ctx.shadowBlur = ctx.lineWidth * 1.5; ctx.strokeStyle = '#fff'; ctx.lineWidth *= 0.5; }
  if (p.mode === 'marker') ctx.globalAlpha *= 0.5;
  ctx.beginPath();
  const pts = p.pts;
  ctx.moveTo(pts[0][0] * W, pts[0][1] * H);
  if (pts.length === 1) { ctx.arc(pts[0][0] * W, pts[0][1] * H, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    ctx.quadraticCurveTo(pts[i][0] * W, pts[i][1] * H, mx * W, my * H);
  }
  const l = pts[pts.length - 1];
  ctx.lineTo(l[0] * W, l[1] * H);
  ctx.stroke();
  ctx.restore();
}

/** Controlador de selección / mover / escalar / rotar objetos. Coordenadas en px del lienzo. */
export class OverlayController {
  constructor({ getObjects, getSize, onChange, onSelect, onEdit, filter }) {
    Object.assign(this, { getObjects, getSize, onChange, onSelect, onEdit, filter });
    this.sel = null; this.drag = null; this.pointers = new Map();
    this.mctx = document.createElement('canvas').getContext('2d');
  }
  _local(o, px, py, W, H) {
    const dx = px - o.x * W, dy = py - o.y * H, c = Math.cos(-o.rot), s = Math.sin(-o.rot);
    return [dx * c - dy * s, dx * s + dy * c];
  }
  hit(px, py, t) {
    const { W, H } = this.getSize();
    const objs = this.getObjects().filter((o) => o.type !== 'drawing' && (!this.filter || this.filter(o)) && (t == null || o.start == null || (t >= o.start && t <= o.end)));
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i], sz = objSize(this.mctx, o, W, H);
      const [lx, ly] = this._local(o, px, py, W, H);
      const m = 12;
      if (Math.abs(lx) <= sz.w / 2 + m && Math.abs(ly) <= sz.h / 2 + m) return o;
    }
    return null;
  }
  handles(o) {
    const { W, H } = this.getSize();
    const sz = objSize(this.mctx, o, W, H);
    const c = Math.cos(o.rot), s = Math.sin(o.rot);
    const pt = (lx, ly) => [o.x * W + lx * c - ly * s, o.y * H + lx * s + ly * c];
    return { del: pt(-sz.w / 2, -sz.h / 2), rs: pt(sz.w / 2, sz.h / 2), edit: pt(sz.w / 2, -sz.h / 2), sz };
  }
  down(px, py, e, t, uiScale = 1) {
    this.pointers.set(e.pointerId, [px, py]);
    if (this.pointers.size === 2 && this.sel) {
      const [a, b] = [...this.pointers.values()];
      this.drag = { mode: 'pinch', d0: Math.hypot(b[0] - a[0], b[1] - a[1]), a0: Math.atan2(b[1] - a[1], b[0] - a[0]), s0: this._getScale(this.sel), r0: this.sel.rot };
      return true;
    }
    const R = 22 * uiScale;
    if (this.sel) {
      const hd = this.handles(this.sel);
      if (Math.hypot(px - hd.del[0], py - hd.del[1]) < R) { const o = this.sel; this.select(null); this.onChange('delete', o); return true; }
      if (this.sel.type === 'text' && Math.hypot(px - hd.edit[0], py - hd.edit[1]) < R) { this.onEdit && this.onEdit(this.sel); return true; }
      if (Math.hypot(px - hd.rs[0], py - hd.rs[1]) < R) {
        const { W, H } = this.getSize(), cx = this.sel.x * W, cy = this.sel.y * H;
        this.drag = { mode: 'rs', cx, cy, d0: Math.hypot(px - cx, py - cy), a0: Math.atan2(py - cy, px - cx), s0: this._getScale(this.sel), r0: this.sel.rot };
        return true;
      }
    }
    const o = this.hit(px, py, t);
    if (o) {
      const tapTime = performance.now();
      if (o === this.sel && o.type === 'text' && this.lastTap && tapTime - this.lastTap < 320) this.onEdit && this.onEdit(o);
      this.lastTap = tapTime;
      this.select(o);
      this.drag = { mode: 'move', px, py, x0: o.x, y0: o.y, moved: false };
      return true;
    }
    this.select(null);
    return false;
  }
  _getScale(o) { return o.type === 'text' ? o.size : o.scale; }
  _setScale(o, v) { if (o.type === 'text') o.size = Math.max(0.01, Math.min(0.6, v)); else o.scale = Math.max(0.02, Math.min(3, v)); }
  move(px, py, e) {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [px, py]);
    const d = this.drag; if (!d || !this.sel) return false;
    const { W, H } = this.getSize();
    if (d.mode === 'move') {
      this.sel.x = d.x0 + (px - d.px) / W; this.sel.y = d.y0 + (py - d.py) / H;
      // imán al centro
      if (Math.abs(this.sel.x - 0.5) < 0.012) this.sel.x = 0.5;
      if (Math.abs(this.sel.y - 0.5) < 0.012) this.sel.y = 0.5;
      d.moved = true;
    } else if (d.mode === 'rs') {
      const dd = Math.hypot(px - d.cx, py - d.cy), a = Math.atan2(py - d.cy, px - d.cx);
      this._setScale(this.sel, d.s0 * (dd / d.d0));
      this.sel.rot = snapAngle(d.r0 + a - d.a0);
    } else if (d.mode === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dd = Math.hypot(b[0] - a[0], b[1] - a[1]), an = Math.atan2(b[1] - a[1], b[0] - a[0]);
      this._setScale(this.sel, d.s0 * (dd / d.d0));
      this.sel.rot = snapAngle(d.r0 + an - d.a0);
    }
    this.onChange('move', this.sel);
    return true;
  }
  up(px, py, e) {
    this.pointers.delete(e.pointerId);
    const had = !!this.drag;
    if (this.drag && this.sel) this.onChange('commit', this.sel);
    if (this.pointers.size === 0) this.drag = null;
    return had;
  }
  select(o) { this.sel = o; this.onSelect && this.onSelect(o); }
  /** Dibuja marco de selección; uiScale = px de lienzo por px de pantalla */
  drawUI(ctx, uiScale = 1) {
    const o = this.sel; if (!o) return;
    const { W, H } = this.getSize();
    const hd = this.handles(o);
    ctx.save();
    ctx.translate(o.x * W, o.y * H); ctx.rotate(o.rot);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * uiScale; ctx.setLineDash([6 * uiScale, 4 * uiScale]);
    ctx.strokeRect(-hd.sz.w / 2, -hd.sz.h / 2, hd.sz.w, hd.sz.h);
    ctx.restore();
    const btn = (p, color, glyph) => {
      ctx.save(); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p[0], p[1], 13 * uiScale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `bold ${14 * uiScale}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(glyph, p[0], p[1] + uiScale); ctx.restore();
    };
    btn(hd.del, '#ff3b30', '✕'); btn(hd.rs, '#7a5cff', '⤡');
    if (o.type === 'text') btn(hd.edit, '#333', '✎');
  }
}
function snapAngle(a) {
  const step = Math.PI / 2;
  const n = Math.round(a / step);
  return Math.abs(a - n * step) < 0.05 ? n * step : a;
}

export const STICKERS = {
  'Caras': '😀 😂 🥹 😍 🥰 😎 🤩 😜 🤪 😇 🥳 😭 😤 🤯 😱 🙄 😴 🤤 😈 👻 💀 🤡 👽 🤖 😺 🙈'.split(' '),
  'Amor': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💖 💘 💝 💕 💞 💓 💗 💋 😘 🌹 💐 💍'.split(' '),
  'Fiesta': '🎉 🎊 🎈 🎂 🍾 🥂 🎁 🎆 🎇 ✨ 🌟 ⭐ 💫 🔥 💥 🎵 🎶 🪩 👑 💎'.split(' '),
  'Navidad': '🎄 🎅 🤶 ⛄ ☃️ ❄️ 🦌 🔔 🕯️ 🍪 🥛 🧦 🌨️ 🎁 ⭐'.split(' '),
  'Invierno': '❄️ ☃️ 🧣 🧤 🧥 ⛷️ 🏂 🌨️ ☕ 🫖 🔥 🏔️'.split(' '),
  'Vacaciones': '🏖️ 🌴 ☀️ 🌊 🏝️ 🍹 🕶️ 👙 🩴 ✈️ 🗺️ 🧳 🐚 🦩 🌅 📸'.split(' '),
  'Comida': '🍕 🍔 🍟 🌮 🍣 🍩 🍰 🧁 🍦 🍓 🍉 🥑 🍿 ☕ 🧋 🍷'.split(' '),
  'Animales': '🐶 🐱 🐰 🦊 🐻 🐼 🐨 🦁 🐯 🐸 🐵 🦄 🐝 🦋 🐢 🐬'.split(' '),
  'Gestos': '👍 👎 👏 🙌 🤝 ✌️ 🤞 🤟 🤘 👌 👋 💪 🙏 👀 💯 ✅ ❌ ⚠️ ❓ ❗'.split(' '),
  'Clima': '☀️ 🌤️ ⛅ 🌧️ ⛈️ 🌈 🌙 ⭐ ☁️ 🌪️ 💧 🌸 🍂 🍁 🌻 🌿'.split(' '),
};
