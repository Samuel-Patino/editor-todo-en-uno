import { icon } from './icons.js';

export const $ = (s, r = document) => r.querySelector(s);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const uid = () => Math.random().toString(36).slice(2, 10);

/** Crea elementos: h('div', {class:'x', onclick:fn}, hijos...) */
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

let toastTimer;
export function toast(msg, ms = 2400) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export function pickFiles({ accept = '*/*', multiple = false, capture } = {}) {
  return new Promise((res) => {
    const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
    if (multiple) inp.multiple = true;
    if (capture) inp.setAttribute('capture', capture);
    inp.addEventListener('change', () => { res([...inp.files]); inp.remove(); });
    inp.addEventListener('cancel', () => { res([]); inp.remove(); });
    document.body.append(inp);
    inp.click();
  });
}

/** Pantalla de "trabajando..." con progreso opcional */
export function busy(msg = 'Procesando…') {
  const txt = h('div', {}, msg);
  const bar = h('i');
  const barWrap = h('div', { class: 'bar hidden' }, bar);
  const el = h('div', { class: 'busy' }, h('div', { class: 'box' }, h('div', { class: 'spin' }), txt, barWrap));
  document.body.append(el);
  return {
    set(p, m) {
      if (m) txt.textContent = m;
      if (p != null) { barWrap.classList.remove('hidden'); bar.style.width = `${Math.round(clamp(p, 0, 1) * 100)}%`; }
    },
    close() { el.remove(); },
  };
}
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Slider con etiqueta. Doble toque en la etiqueta = reiniciar */
export function slider({ label, min = -100, max = 100, step = 1, value = 0, def = 0, onInput, onChange, fmt }) {
  const out = h('output');
  const inp = h('input', { type: 'range', min, max, step });
  inp.value = value;
  const lab = h('label', {}, label);
  const wrap = h('div', { class: 'sl' }, lab, inp, out);
  const show = () => {
    const v = +inp.value;
    out.textContent = fmt ? fmt(v) : Math.round(v);
    wrap.classList.toggle('changed', v !== def);
  };
  inp.addEventListener('input', () => { show(); onInput && onInput(+inp.value); });
  inp.addEventListener('change', () => onChange && onChange(+inp.value));
  lab.addEventListener('dblclick', () => { inp.value = def; show(); onInput && onInput(def); onChange && onChange(def); });
  show();
  wrap.set = (v) => { inp.value = v; show(); };
  wrap.input = inp;
  return wrap;
}

export function chips(items, active, onSelect) {
  const box = h('div', { class: 'hscroll' });
  const render = (act) => {
    box.innerHTML = '';
    for (const it of items) {
      const id = typeof it === 'string' ? it : it.id;
      const lb = typeof it === 'string' ? it : it.label;
      box.append(h('button', { class: 'chip' + (id === act ? ' on' : ''), onclick: () => { render(id); onSelect(id); } }, lb));
    }
  };
  render(active);
  box.setActive = render;
  return box;
}

export const SWATCHES = ['#ffffff', '#000000', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#5856d6', '#af52de', '#ff2d55', '#a2845e', '#f5d0c5', '#8e8e93'];
export function swatches(colors, active, onPick, { allowNone = false } = {}) {
  const box = h('div', { class: 'swatches' });
  const render = (act) => {
    box.innerHTML = '';
    if (allowNone) box.append(h('button', { class: 'sw' + (act == null ? ' on' : ''), style: { background: 'linear-gradient(135deg,transparent 45%,#ff3b30 45%,#ff3b30 55%,transparent 55%),#222' }, onclick: () => { render(null); onPick(null); } }));
    for (const c of colors) box.append(h('button', { class: 'sw' + (c === act ? ' on' : ''), style: { background: c }, onclick: () => { render(c); onPick(c); } }));
    const inp = h('input', { type: 'color', value: act && act.startsWith('#') && act.length === 7 ? act : '#ff3d77' });
    inp.addEventListener('input', () => onPick(inp.value));
    inp.addEventListener('change', () => render(inp.value));
    box.append(h('label', { class: 'sw pick' }, inp));
  };
  render(active);
  box.setActive = render;
  return box;
}

/** Hoja modal inferior. content: Node. Devuelve {close, card} */
export function modal(title, content, { onClose } = {}) {
  const card = h('div', { class: 'card' }, title ? h('h3', {}, title) : null, content);
  const m = h('div', { class: 'modal' }, card);
  const close = () => { m.remove(); onClose && onClose(); };
  m.addEventListener('pointerdown', (e) => { if (e.target === m) close(); });
  document.body.append(m);
  return { close, card };
}

export function choose(title, options) {
  return new Promise((res) => {
    const list = h('div', { class: 'opt-list' });
    let done = false;
    const mm = modal(title, list, { onClose: () => { if (!done) res(null); } });
    for (const o of options) {
      list.append(h('button', { class: 'opt', onclick: () => { done = true; mm.close(); res(o.id); } },
        o.icon ? icon(o.icon) : null, h('div', {}, h('b', {}, o.label), o.desc ? h('small', {}, o.desc) : null)));
    }
  });
}

export function promptText(title, value = '', { multiline = true, placeholder = '' } = {}) {
  return new Promise((res) => {
    const ta = multiline ? h('textarea', { placeholder }) : h('input', { type: 'text', placeholder });
    ta.value = value;
    let done = false;
    const ok = h('button', { class: 'btn pri', style: { width: '100%', marginTop: '10px' } }, 'Listo');
    const mm = modal(title, h('div', {}, h('div', { class: 'field' }, ta), ok), { onClose: () => { if (!done) res(null); } });
    ok.onclick = () => { done = true; mm.close(); res(ta.value); };
    setTimeout(() => ta.focus(), 50);
  });
}

/** Guarda/comparte un archivo. En iPhone usa "Compartir" (permite Guardar en Fotos). */
export async function saveBlob(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
  if (isMobile && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

export function fmtTime(s, ms = false) {
  if (!isFinite(s)) s = 0;
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${ms ? r.toFixed(1).padStart(4, '0') : String(Math.floor(r)).padStart(2, '0')}`;
}

export function canvas(w, h2) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h2));
  return c;
}
export function ctx2d(c, opts) { return c.getContext('2d', { willReadFrequently: false, ...opts }); }

export function cloneCanvas(src) {
  const c = canvas(src.width, src.height);
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

export function scaledCanvas(src, maxSide) {
  const w = src.width || src.videoWidth, hh = src.height || src.videoHeight;
  const s = Math.min(1, maxSide / Math.max(w, hh));
  const c = canvas(w * s, hh * s);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function canvasToBlob(c, type = 'image/png', q) {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo crear la imagen (¿demasiado grande para este dispositivo?)'))), type, q));
}

/** Carga una imagen respetando la orientación EXIF y a resolución completa */
export async function loadImageFile(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }
}

/** Comprueba si el dispositivo puede manejar un lienzo de w x h */
export function canvasFits(w, hh) {
  try {
    const c = canvas(w, hh);
    const x = c.getContext('2d');
    x.fillStyle = '#f00'; x.fillRect(w - 1, hh - 1, 1, 1);
    const ok = x.getImageData(w - 1, hh - 1, 1, 1).data[0] === 255;
    c.width = c.height = 1;
    return ok;
  } catch { return false; }
}

export function tabsBar(items, onPick) {
  const bar = h('div', { class: 'tabs' });
  const btns = {};
  for (const it of items) {
    const b = h('button', { class: 'tab', onclick: () => onPick(it.id) }, icon(it.icon), h('span', {}, it.label), it.soon ? h('span', { class: 'soon' }, 'pronto') : null);
    btns[it.id] = b;
    bar.append(b);
  }
  bar.setActive = (id) => { for (const [k, b] of Object.entries(btns)) b.classList.toggle('on', k === id); };
  return bar;
}

export function soonBox(text) {
  return h('div', { class: 'soon-box' }, text);
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
