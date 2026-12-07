// Modelo de proyecto de video y composición de un fotograma (compartido por la vista previa y la exportación).
import { addAdj, defaultAdj } from '../core/gl.js';
import { getFilter } from '../core/presets.js';
import { uid, hexToRgb } from '../core/ui.js';

export const TRANSITIONS = [
  { id: 'none', label: 'Ninguna' }, { id: 'fade', label: 'Fundido' }, { id: 'black', label: 'A negro' }, { id: 'white', label: 'Destello' },
  { id: 'slideL', label: 'Deslizar ←' }, { id: 'slideR', label: 'Deslizar →' }, { id: 'slideU', label: 'Deslizar ↑' }, { id: 'zoom', label: 'Zoom' },
  { id: 'wipe', label: 'Barrido' }, { id: 'circle', label: 'Círculo' }, { id: 'blur', label: 'Desenfoque' }, { id: 'spin', label: 'Giro' },
];
export const ANIMS = [
  { id: 'none', label: 'Ninguna' }, { id: 'fade', label: 'Fundido' }, { id: 'zoomin', label: 'Acercar' }, { id: 'zoomout', label: 'Alejar' },
  { id: 'slideL', label: 'Desde derecha' }, { id: 'slideR', label: 'Desde izquierda' }, { id: 'slideU', label: 'Desde abajo' }, { id: 'slideD', label: 'Desde arriba' },
  { id: 'spin', label: 'Girar' }, { id: 'shake', label: 'Sacudir' },
];
export const SPEED_CURVES = [
  { id: 'none', label: 'Normal', a: 0 }, { id: 'montage', label: 'Montaje', a: -0.8 }, { id: 'hero', label: 'Héroe', a: 0.8 },
  { id: 'bullet', label: 'Bala', a: 0.95 }, { id: 'jump', label: 'Salto', a: -0.95 },
];

export function newClip(src, props = {}) {
  const isImg = src.kind === 'image';
  return {
    id: uid(), src: src.id, kind: src.kind, in: 0, out: isImg ? 3 : src.duration, speed: 1, curve: 'none', volume: 1, mute: false,
    rot: 0, flipH: false, flipV: false, crop: null, opacity: 1, adj: defaultAdj(), filter: { id: 'none', amount: 1 }, effect: { id: 0, amount: 0.5 },
    chroma: null, shape: null, animIn: { type: 'none', dur: 0.5 }, animOut: { type: 'none', dur: 0.5 }, trans: { type: 'none', dur: 0.5 },
    reverse: false, voice: 'none', denoise: false, fit: 'contain', zoom: 1, offX: 0, offY: 0, removeBg: false, ...props,
  };
}
export const clipDur = (c) => (c.out - c.in) / c.speed;

/** Tiempos de inicio de cada clip (las transiciones solapan clips) */
export function layout(proj) {
  const starts = [];
  let t = 0;
  proj.clips.forEach((c, i) => {
    starts.push(t);
    const d = clipDur(c);
    const tr = i < proj.clips.length - 1 && c.trans.type !== 'none' ? Math.min(c.trans.dur, d / 2, clipDur(proj.clips[i + 1]) / 2) : 0;
    t += d - tr;
  });
  const last = proj.clips.length ? starts[starts.length - 1] + clipDur(proj.clips[proj.clips.length - 1]) : 0;
  const extra = Math.max(0, ...proj.overlays.map((o) => o.end || 0), ...proj.pips.map((p) => p.start + clipDur(p)), ...proj.audio.map((a) => a.start + (a.out - a.in)));
  return { starts, total: Math.max(last, proj.clips.length ? last : extra) };
}

/** Tiempo de la fuente para un clip en un instante local */
export function srcTime(c, local) {
  const d = clipDur(c), u = Math.min(1, Math.max(0, local / d));
  const a = (SPEED_CURVES.find((s) => s.id === c.curve) || SPEED_CURVES[0]).a;
  const g = a ? u + (a * Math.sin(2 * Math.PI * u)) / (2 * Math.PI) : u;
  const span = c.out - c.in;
  return c.reverse ? c.out - g * span - 1e-4 : c.in + g * span;
}
export function curveRate(c, local) {
  const a = (SPEED_CURVES.find((s) => s.id === c.curve) || SPEED_CURVES[0]).a;
  const u = local / clipDur(c);
  return c.speed * (1 + a * Math.cos(2 * Math.PI * u));
}

/** Capas activas en t: [{layer, kind:'main'|'pip', local, srcT, mods}] */
export function activeLayers(proj, t, lay = layout(proj)) {
  const out = [];
  const { starts } = lay;
  for (let i = 0; i < proj.clips.length; i++) {
    const c = proj.clips[i], s = starts[i], d = clipDur(c);
    if (t < s || t >= s + d) { if (!(i === proj.clips.length - 1 && t >= s + d && t - (s + d) < 1e-6)) continue; }
    out.push({ layer: c, kind: 'main', index: i, local: t - s, srcT: srcTime(c, t - s), start: s });
  }
  // transición: si hay dos clips activos consecutivos
  if (out.length >= 2) {
    const A = out[0], B = out[1];
    const d = A.start + clipDur(A.layer) - B.start;
    A.trans = { role: 'A', type: A.layer.trans.type, p: Math.min(1, Math.max(0, (t - B.start) / d)) };
    B.trans = { role: 'B', type: A.layer.trans.type, p: A.trans.p };
  }
  for (const p of proj.pips) {
    const d = clipDur(p);
    if (t >= p.start && t < p.start + d) out.push({ layer: p, kind: 'pip', local: t - p.start, srcT: srcTime(p, t - p.start), start: p.start });
  }
  return out;
}

export function displaySize(srcW, srcH, c) {
  let w = srcW, h = srcH;
  if (c.crop) { w *= c.crop.w; h *= c.crop.h; }
  if (c.rot % 180) [w, h] = [h, w];
  return [w, h];
}

const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
function anim(type, p, W, H, m, dir) {
  const e = ease(p);
  switch (type) {
    case 'fade': m.op *= e; break;
    case 'zoomin': m.sc *= 0.6 + 0.4 * e; m.op *= Math.min(1, p * 2); break;
    case 'zoomout': m.sc *= 1.5 - 0.5 * e; m.op *= Math.min(1, p * 2); break;
    case 'slideL': m.dx += (1 - e) * W * dir; break;
    case 'slideR': m.dx -= (1 - e) * W * dir; break;
    case 'slideU': m.dy += (1 - e) * H * dir; break;
    case 'slideD': m.dy -= (1 - e) * H * dir; break;
    case 'spin': m.rot += (1 - e) * Math.PI * dir; m.sc *= 0.3 + 0.7 * e; break;
    case 'shake': m.dx += Math.sin(p * 60) * (1 - p) * W * 0.03; m.dy += Math.cos(p * 47) * (1 - p) * H * 0.03; break;
    default:
  }
}

/** Parámetros de dibujo de una capa (para GLRenderer.draw) */
export function layerDraw(proj, item, srcW, srcH, W, H) {
  const c = item.layer;
  const [dw, dh] = displaySize(srcW, srcH, c);
  const m = { op: c.opacity ?? 1, sc: 1, dx: 0, dy: 0, rot: 0, blur: 0, exp: 0, shape: c.shape ? shapeParams(c.shape) : null };
  const d = clipDur(c);
  if (c.animIn?.type !== 'none' && item.local < c.animIn.dur) anim(c.animIn.type, item.local / c.animIn.dur, W, H, m, 1);
  if (c.animOut?.type !== 'none' && d - item.local < c.animOut.dur) anim(c.animOut.type, (d - item.local) / c.animOut.dur, W, H, m, -1);
  const tr = item.trans;
  if (tr && tr.type !== 'none') {
    const p = tr.p, A = tr.role === 'A';
    switch (tr.type) {
      case 'fade': if (!A) m.op *= p; break;
      case 'black': if (A) m.op *= p < 0.5 ? 1 - 2 * p : 0; else m.op *= p < 0.5 ? 0 : 2 * p - 1; break;
      case 'white': if (A) { m.exp += p * 2; m.op *= p < 0.5 ? 1 : 0; } else { m.exp += (1 - p) * 2; m.op *= p < 0.5 ? 0 : 1; } break;
      case 'slideL': m.dx += A ? -p * W : (1 - p) * W; break;
      case 'slideR': m.dx += A ? p * W : -(1 - p) * W; break;
      case 'slideU': m.dy += A ? -p * H : (1 - p) * H; break;
      case 'zoom': if (A) { m.sc *= 1 + p; m.op *= 1 - p; } else { m.sc *= 0.7 + 0.3 * p; m.op *= p; } break;
      case 'wipe': if (!A) m.shape = { type: 4, cx: p / 2, cy: 0.5, w: p, h: 2, feather: 0.01 }; break;
      case 'circle': if (!A) m.shape = { type: 3, cx: 0.5, cy: 0.5, w: p * 3, h: p * 3 * (W / H), feather: 0.004 }; break;
      case 'blur': if (A) m.blur = p; else { m.blur = 1 - p; m.op *= p; } break;
      case 'spin': if (!A) { m.rot += (1 - p) * Math.PI; m.sc *= p; } break;
      default:
    }
  }
  let dst;
  if (item.kind === 'main') {
    const s0 = c.fit === 'cover' ? Math.max(W / dw, H / dh) : Math.min(W / dw, H / dh);
    const s = s0 * (c.zoom || 1) * m.sc;
    dst = { cx: W / 2 + (c.offX || 0) * W + m.dx, cy: H / 2 + (c.offY || 0) * H + m.dy, w: dw * s, h: dh * s, rot: (c.tilt || 0) + m.rot };
  } else {
    const w = c.scale * Math.min(W, H) * m.sc;
    dst = { cx: c.x * W + m.dx, cy: c.y * H + m.dy, w, h: (w * dh) / dw, rot: (c.angle || 0) + m.rot };
  }
  let adj = addAdj(c.adj || defaultAdj(), getFilter(c.filter?.id).adj, c.filter?.amount ?? 1);
  if (m.exp) adj = addAdj(adj, { exposure: m.exp }, 1);
  let effect = c.effect?.id ? { ...c.effect } : null;
  if (m.blur > 0.01) effect = { id: 1, amount: m.blur * 0.8 };
  const chroma = c.chroma ? { color: hexToRgb(c.chroma.color), sim: c.chroma.sim, smooth: c.chroma.smooth, spill: c.chroma.spill } : null;
  return { dst, uv: { crop: c.crop, flipH: c.flipH, flipV: c.flipV, rot: c.rot }, adj, effect, chroma, shape: m.shape, opacity: m.op, time: item.local };
}
export function shapeParams(s) {
  const types = { linear: 1, mirror: 2, circle: 3, rect: 4 };
  return { type: types[s.type] || 0, cx: s.cx ?? 0.5, cy: s.cy ?? 0.5, w: s.w ?? 0.6, h: s.h ?? 0.6, feather: s.feather ?? 0.02, rot: s.rot || 0, invert: s.invert };
}

/** Tamaño de salida según formato y el primer clip */
export function outputSize(proj, sources, longSide) {
  const first = proj.clips[0] && sources.get(proj.clips[0].src);
  let w = 1080, h = 1920;
  if (first) [w, h] = displaySize(first.width, first.height, proj.clips[0]);
  let W = w, H = h;
  if (proj.aspect && proj.aspect !== 'orig') {
    // lienzo lo bastante grande para mostrar el clip a su resolución nativa (sin reducirlo)
    const [a, b] = proj.aspect.split(':').map(Number), A = a / b;
    W = Math.max(w, h * A); H = W / A;
    if (Math.max(W, H) > 3840) { const k = 3840 / Math.max(W, H); W *= k; H *= k; }
  }
  if (longSide) { const k = longSide / Math.max(W, H); W *= k; H *= k; }
  return [Math.round(W / 2) * 2, Math.round(H / 2) * 2];
}

/**
 * Dibuja el fotograma t. getTex(item) → textura subida (o null). r: GLRenderer ya dimensionado a W x H.
 */
export function drawFrame(r, proj, items, getTex, W, H) {
  const bg = proj.bg || { type: 'black' };
  const col = bg.type === 'color' ? hexToRgb(bg.color) : [0, 0, 0];
  r.clear([...col, 1]);
  const mains = items.filter((i) => i.kind === 'main');
  if (bg.type === 'image' && bg.tex) {
    const s = Math.max(W / bg.w, H / bg.h);
    r.draw({ tex: bg.tex, dst: { cx: W / 2, cy: H / 2, w: bg.w * s, h: bg.h * s }, blend: true, fullSize: [W, H] });
  }
  if (bg.type === 'blur' && mains.length) {
    const it = mains[mains.length - 1], tex = getTex(it, true);
    if (tex) {
      const [dw, dh] = displaySize(tex.w, tex.h, it.layer), s = Math.max(W / dw, H / dh) * 1.05;
      r.draw({ tex, dst: { cx: W / 2, cy: H / 2, w: dw * s, h: dh * s }, uv: { crop: it.layer.crop, flipH: it.layer.flipH, flipV: it.layer.flipV, rot: it.layer.rot }, effect: { id: 1, amount: bg.blur ?? 0.6 }, adj: addAdj(defaultAdj(), { exposure: -0.15 }), blend: true, fullSize: [W, H] });
    }
  }
  // en transiciones dibujar primero el clip saliente
  const ordered = [...mains, ...items.filter((i) => i.kind === 'pip')];
  for (const it of ordered) {
    const tex = getTex(it, false);
    if (!tex) continue;
    const p = layerDraw(proj, it, tex.w, tex.h, W, H);
    if (p.opacity <= 0.001) continue;
    r.draw({ tex, ...p, mask: it.maskKey, blend: true, fullSize: [p.dst.w, p.dst.h] });
  }
}
