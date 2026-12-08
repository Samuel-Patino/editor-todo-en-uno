// Herramientas de IA generativa en la nube (Gemini · Nano Banana) con la clave del propio usuario:
// Look IA, Editor IA con referencia, Arte IA y Avatares. Nada sale del dispositivo hasta pulsar "Generar".
import { h, chips, toast, busy, canvas, pickFiles, loadImageFile, promptText, soonBox } from '../core/ui.js';

/** Desactivado: Gemini exige facturación de pago para generar imágenes. Se reactivará con otro modelo. */
export const CLOUD_ENABLED = false;
import { icon } from '../core/icons.js';
import { newImage } from '../core/overlay.js';

const gem = () => import('../core/gemini.js');
const KEEP = 'Change only what is requested. Keep the same person: identical face, identity, skin tone, age and expression, the same pose, framing, background and lighting. Photorealistic, natural, high detail, same camera quality. No text, no watermark.';

/** dibuja img cubriendo W×H (recorte centrado, sin deformar) */
export function drawCover(ctx, img, W, H) {
  const s = Math.max(W / img.width, H / img.height), w = img.width * s, hh = img.height * s;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (W - w) / 2, (H - hh) / 2, w, hh);
}

function thumb(src, on, onclick, label) {
  const c = canvas(108, 108), x = c.getContext('2d');
  if (src) drawCover(x, src, 108, 108); else { x.fillStyle = '#222'; x.fillRect(0, 0, 108, 108); }
  c.className = 'ai-thumb' + (on ? ' on' : '');
  return h('button', { class: 'ai-tb', onclick }, c, label ? h('span', {}, label) : null);
}

function cloudTool({ id, label, icon: ic, presets = [], build, refs = false, hint }) {
  return {
    id, label, icon: ic, history: false,
    async open(ed, panel) {
      if (!CLOUD_ENABLED) { panel.append(soonBox(`${label}: próximamente, con un modelo de IA gratuito.`)); return; }
      this.ed = ed; this.panel = panel;
      this.results = []; this.sel = -1; this.mix = 100; this.as = 'photo';
      this.preset = presets[0]?.id || 'idea'; this.idea = ''; this.refs = [];
      this.quality = localStorage.getItem('eto.aiQuality') || 'high';
      this.G = await gem();
      this.render();
    },
    close() { for (const r of this.results || []) r.img.close && r.img.close(); this.results = []; for (const r of this.refs || []) r.close && r.close(); this.refs = []; },
    render() {
      const ed = this.ed, P = this.panel, G = this.G;
      P.innerHTML = ''; ed.setActionSlider(null);
      if (!G.hasKey()) {
        P.append(
          h('div', { class: 'hint' }, `${label} usa Nano Banana (Gemini de Google) con tu propia clave de API. La foto sólo se envía a Google cuando pulses "Generar" y cada imagen se descuenta de tus créditos de Google Cloud.`),
          h('button', { class: 'btn pri', style: { width: '100%', margin: '6px 0' }, onclick: async () => { await G.keyDialog(); this.render(); } }, icon('ai'), ' Conectar Gemini'));
        return;
      }
      const items = [{ id: 'idea', label: this.idea ? '✏️ ' + (this.idea.length > 22 ? this.idea.slice(0, 22) + '…' : this.idea) : '✏️ Tu idea' }, ...presets];
      P.append(chips(items, this.preset, async (p) => {
        if (p === 'idea') { const t = await promptText('Describe el cambio', this.idea, { placeholder: 'Ej.: ponle gafas de sol y cambia el fondo por una playa al atardecer' }); if (t == null) { this.render(); return; } this.idea = t.trim(); }
        this.preset = p; this.render();
      }));
      if (refs) {
        const row = h('div', { class: 'ai-thumbs' });
        this.refs.forEach((r, i) => row.append(thumb(r, false, () => { this.refs.splice(i, 1); r.close && r.close(); this.render(); }, '✕ quitar')));
        if (this.refs.length < 3) row.append(h('button', { class: 'ai-tb', onclick: async () => {
          const [f] = await pickFiles({ accept: 'image/*' }); if (!f) return;
          this.refs.push(await loadImageFile(f)); this.render();
        } }, h('div', { class: 'ai-thumb add' }, '+'), h('span', {}, 'Referencia')));
        P.append(row);
      }
      const q = G.QUALITIES;
      P.append(h('div', { class: 'ai-row' },
        chips(Object.entries(q).map(([k, v]) => ({ id: k, label: v.label })), this.quality, (k) => { this.quality = k; localStorage.setItem('eto.aiQuality', k); this.render(); }),
        h('button', { class: 'chip', onclick: async () => { await G.keyDialog(); this.render(); } }, '⚙ Clave')));
      P.append(h('button', { class: 'btn pri', style: { width: '100%', margin: '6px 0 4px' }, onclick: () => this.gen() },
        icon('ai'), ` ${this.results.length ? 'Generar otra' : 'Generar'} · ${q[this.quality].cost}`));
      if (this.results.length) {
        const row = h('div', { class: 'ai-thumbs' });
        row.append(thumb(ed.basePrev, this.sel < 0, () => this.pick(-1), 'Original'));
        this.results.forEach((r, i) => row.append(thumb(r.img, this.sel === i, () => this.pick(i), 'Opción ' + (i + 1))));
        P.append(row);
        if (this.sel >= 0) {
          P.append(chips([{ id: 'photo', label: 'Aplicar a la foto' }, { id: 'layer', label: 'Como capa borrable' }], this.as, (a) => { this.as = a; }));
          ed.setActionSlider({ label: 'Intensidad', min: 0, max: 100, def: 100, get: () => this.mix, set: (v) => { this.mix = v; this.preview(); } });
        }
      } else if (hint) P.append(h('div', { class: 'hint' }, hint));
    },
    prompt() {
      const p = presets.find((x) => x.id === this.preset);
      const what = this.preset === 'idea' ? this.idea : p?.prompt;
      if (!what) return null;
      return build(what, this.refs.length);
    },
    async gen() {
      const ed = this.ed, G = this.G;
      const prompt = this.prompt();
      if (!prompt) { toast('Escribe primero qué quieres cambiar (✏️ Tu idea)'); return; }
      const b = busy('Generando con Nano Banana… (puede tardar 10–40 s)');
      try {
        const r = await G.generateImage({ prompt, images: [ed.base, ...this.refs], quality: this.quality, aspect: G.nearestRatio(ed.base.width, ed.base.height) });
        this.results.push(r); this.sel = this.results.length - 1; this.mix = 100;
        this.render(); this.preview();
      } catch (e) { console.error(e); this.G.showAiError(e); } finally { b.close(); }
    },
    pick(i) { this.sel = i; this.render(); this.preview(); },
    compose(W, H, base) {
      const out = canvas(W, H), x = out.getContext('2d');
      x.drawImage(base, 0, 0, W, H);
      x.globalAlpha = this.mix / 100; drawCover(x, this.results[this.sel].img, W, H); x.globalAlpha = 1;
      return out;
    },
    preview() {
      const ed = this.ed;
      ed.toolSrc = this.sel < 0 ? null : this.compose(ed.basePrev.width, ed.basePrev.height, ed.basePrev);
      ed.toolSrcDirty = true; ed.requestRender();
    },
    async apply(ed) {
      if (this.sel < 0 || this.mix <= 0) return;
      const W = ed.base.width, H = ed.base.height;
      if (this.as === 'layer') {
        const { processBase } = await import('./tools-overlay.js');
        const s = Math.min(1, 4096 / Math.max(W, H));
        const src = canvas(Math.round(W * s), Math.round(H * s));
        drawCover(src.getContext('2d'), this.results[this.sel].img, src.width, src.height);
        const o = newImage(src, { orig: src, crop: { x: 0, y: 0, w: 1, h: 1 }, src, adj: {}, effect: null, blend: 'normal', scale: W / Math.min(W, H), opacity: this.mix / 100 });
        processBase(o);
        ed.state.overlays.push(o);
        ed.commit(label);
        toast('Capa añadida: en Superposición › Borrar puedes recuperar zonas del original', 3500);
      } else {
        const b = busy('Aplicando a resolución completa…');
        try { ed.setBase(this.compose(W, H, ed.base), { label }); } finally { b.close(); }
      }
    },
  };
}

const P = (id, label, prompt) => ({ id, label, prompt });

export const cloudTools = [
  cloudTool({
    id: 'look', label: 'Look IA', icon: 'look',
    presets: [
      P('short', 'Pelo corto', 'Change the hairstyle to a modern, flattering short haircut'),
      P('waves', 'Ondas', 'Change the hair to soft, voluminous beach waves'),
      P('curls', 'Rizos', 'Change the hair to defined, natural curls'),
      P('straight', 'Liso largo', 'Change the hair to long, sleek straight hair'),
      P('bangs', 'Flequillo', 'Add soft curtain bangs to the current hairstyle'),
      P('blonde', 'Rubio', 'Change the hair color to a natural honey blonde, keep the same hairstyle'),
      P('brown', 'Castaño', 'Change the hair color to a rich chestnut brown, keep the same hairstyle'),
      P('black', 'Negro', 'Change the hair color to glossy jet black, keep the same hairstyle'),
      P('red', 'Cobrizo', 'Change the hair color to a copper red, keep the same hairstyle'),
      P('natural', 'Maquillaje natural', 'Apply subtle, natural makeup: even skin, light blush and a soft lip tint'),
      P('glam', 'Glam', 'Apply glamorous evening makeup: defined eyeliner, full lashes, soft contour and bold lips'),
      P('smokey', 'Smokey', 'Apply smokey eye makeup with nude lips'),
      P('beard', 'Barba', 'Add a well-groomed short beard'),
      P('shave', 'Sin barba', 'Remove all facial hair so the person is clean-shaven'),
      P('suit', 'Traje', 'Change the outfit to an elegant tailored suit'),
      P('gown', 'Vestido de gala', 'Change the outfit to an elegant evening gown'),
      P('casual', 'Casual', 'Change the outfit to stylish casual streetwear'),
      P('glasses', 'Gafas', 'Add stylish eyeglasses that suit the face'),
    ],
    build: (what) => `Edit this photo: ${what}. ${KEEP}`,
    hint: 'Elige un look o escribe el tuyo. Después podrás comparar opciones y ajustar la intensidad.',
  }),
  cloudTool({
    id: 'aiedit', label: 'Editor IA con referencia', icon: 'ai', refs: true,
    presets: [
      P('people', 'Quitar personas del fondo', 'Remove the people in the background, keep the main subject'),
      P('beach', 'Fondo de playa', 'Replace the background with a sunny tropical beach, matching the lighting on the subject'),
      P('sunset', 'Cielo de atardecer', 'Replace the sky with a dramatic golden sunset sky'),
      P('night', 'Hacer de noche', 'Turn the scene into a night scene with realistic city lights'),
      P('light', 'Mejorar luz', 'Improve the lighting like a professional photo shoot, soft flattering light'),
      P('snow', 'Nieve', 'Make it a snowy winter scene'),
    ],
    build: (what, n) => `${what}.${n ? ` The first image is the photo to edit; the other ${n} image(s) are references to use for the requested change (style, object, clothing or person to take from them).` : ''} Change only what is requested and keep everything else identical: people's identity, faces, pose, framing and lighting. Photorealistic, no text, no watermark.`,
    hint: 'Escribe el cambio (✏️) y, si quieres, añade hasta 3 imágenes de referencia: una prenda, un objeto, un estilo o un fondo.',
  }),
  cloudTool({
    id: 'art', label: 'Arte IA', icon: 'palette',
    presets: [
      P('anime', 'Anime', 'a high-quality Japanese anime illustration with clean line art and cel shading'),
      P('3d', 'Animación 3D', 'a polished 3D animated movie character render with soft global illumination'),
      P('water', 'Acuarela', 'a delicate watercolor painting on textured paper'),
      P('oil', 'Óleo', 'a classical oil painting with visible brush strokes'),
      P('comic', 'Cómic', 'a bold comic book illustration with ink outlines and halftone shading'),
      P('pencil', 'Lápiz', 'a detailed graphite pencil sketch'),
      P('pop', 'Pop art', 'a vibrant pop art print with flat bold colors'),
      P('cyber', 'Cyberpunk', 'a neon cyberpunk digital artwork'),
      P('pixel', 'Pixel art', 'detailed 16-bit pixel art'),
      P('clay', 'Plastilina', 'a claymation stop-motion scene made of modeling clay'),
      P('ukiyo', 'Ukiyo-e', 'a traditional Japanese ukiyo-e woodblock print'),
      P('glass', 'Vitral', 'a stained glass window artwork'),
    ],
    build: (what) => `Transform this photo into ${what}. Keep the same composition, and keep every person's likeness and pose clearly recognizable. No text, no watermark.`,
    hint: 'Convierte la foto en una obra de arte manteniendo el parecido.',
  }),
  cloudTool({
    id: 'avatar', label: 'Avatares', icon: 'avatar',
    presets: [
      P('pro', 'Retrato profesional', 'a professional corporate headshot with a clean studio background and business attire'),
      P('hero', 'Superhéroe', 'an original superhero with a custom suit and cape in a cinematic city scene'),
      P('astro', 'Astronauta', 'an astronaut in a detailed spacesuit floating in space with Earth behind'),
      P('viking', 'Vikingo', 'a Viking warrior in fur and leather armor in a misty fjord'),
      P('knight', 'Caballero', 'a medieval knight in shining armor'),
      P('elf', 'Fantasía', 'an elegant fantasy elf in an enchanted forest'),
      P('cyber', 'Cyberpunk', 'a cyberpunk character with neon lights and futuristic clothing'),
      P('renaiss', 'Renacentista', 'a Renaissance oil portrait in period clothing'),
      P('toy', 'Muñeco 3D', 'a cute collectible 3D toy figure'),
      P('anime', 'Anime', 'an anime character portrait'),
    ],
    build: (what) => `Create a portrait avatar of the main person in this photo as ${what}. Preserve their facial features so they are clearly recognizable. High detail, no text, no watermark.`,
    hint: 'Crea un avatar con tu cara. Funciona mejor con un retrato donde se vea bien el rostro.',
  }),
];

/** Expandir con IA: rellena los bordes nuevos con Nano Banana y pega encima los píxeles originales intactos */
export async function aiExpand(ed, d) {
  const G = await gem();
  if (!G.hasKey()) { const ok = await G.keyDialog(); if (!ok) return null; }
  const W = ed.base.width, H = ed.base.height;
  const k = Math.min(1, 2048 / Math.max(d.W, d.H));
  const pad = canvas(Math.round(d.W * k), Math.round(d.H * k)), px = pad.getContext('2d');
  px.fillStyle = '#808080'; px.fillRect(0, 0, pad.width, pad.height);
  px.imageSmoothingQuality = 'high'; px.drawImage(ed.base, d.l * k, d.t * k, W * k, H * k);
  const quality = localStorage.getItem('eto.aiQuality') || 'high';
  const r = await G.generateImage({
    prompt: 'Outpaint this image: the flat gray areas around the edges are empty canvas. Fill them seamlessly by naturally extending the existing scene (same perspective, lighting, colors and grain). Do not change, move or crop the original photo in the center. No text, no borders, no watermark.',
    images: [pad], quality, aspect: G.nearestRatio(d.W, d.H),
  });
  const out = canvas(d.W, d.H), o = out.getContext('2d');
  drawCover(o, r.img, d.W, d.H); r.img.close && r.img.close();
  // original intacto encima, con un borde difuminado sólo en los lados que se ampliaron
  const f = Math.max(4, Math.round(Math.min(W, H) * 0.02));
  const orig = canvas(W, H), ox = orig.getContext('2d');
  ox.drawImage(ed.base, 0, 0);
  ox.globalCompositeOperation = 'destination-out';
  const edge = (x0, y0, x1, y1, rx, ry, rw, rh) => { const g = ox.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ox.fillStyle = g; ox.fillRect(rx, ry, rw, rh); };
  if (d.l) edge(0, 0, f, 0, 0, 0, f, H);
  if (d.r) edge(W, 0, W - f, 0, W - f, 0, f, H);
  if (d.t) edge(0, 0, 0, f, 0, 0, W, f);
  if (d.b) edge(0, H, 0, H - f, 0, H - f, W, f);
  o.drawImage(orig, d.l, d.t);
  return out;
}

/** luminancia de una imagen reescalada a w×h */
function lumaOf(img, w, h) {
  const c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
  for (let i = 0; i < L.length; i++) L[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  return L;
}

/**
 * Gemini a veces devuelve la imagen con otro encuadre (zoom, desplazamiento u otra proporción).
 * Busca el rectángulo (en coordenadas de la imagen enviada cw×ch) donde encaja el resultado,
 * comparando sólo fuera de la zona borrada. Devuelve { x, y, w, h, err }.
 */
function registerResult(sent, res, maskSmall, cw, ch) {
  const k = 150 / Math.max(cw, ch), aw = Math.max(8, Math.round(cw * k)), ah = Math.max(8, Math.round(ch * k));
  const A = lumaOf(sent, aw, ah);
  const md = (() => { const c = canvas(aw, ah), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(maskSmall, 0, 0, aw, ah); return x.getImageData(0, 0, aw, ah).data; })();
  const idx = []; for (let j = 0; j < ah; j++) for (let i = 0; i < aw; i++) if (md[(j * aw + i) * 4 + 3] < 8) idx.push(j * aw + i);
  if (idx.length < 50) return { x: 0, y: 0, w: cw, h: ch, err: 0 };
  const ra = res.width / res.height, rk = 300 / Math.max(res.width, res.height);
  const RW = Math.max(8, Math.round(res.width * rk)), RH = Math.max(8, Math.round(res.height * rk));
  const R = lumaOf(res, RW, RH);
  const score = (x0, y0, w, h) => {
    let e = 0, n = 0;
    for (let t = 0; t < idx.length; t += 2) {
      const p = idx[t], i = p % aw, j = (p / aw) | 0;
      const u = ((i + 0.5 - x0) / w) * RW, v = ((j + 0.5 - y0) / h) * RH;
      if (u < 0 || v < 0 || u >= RW - 1 || v >= RH - 1) continue;
      const u0 = u | 0, v0 = v | 0, fu = u - u0, fv = v - v0, q = v0 * RW + u0;
      const r = (R[q] * (1 - fu) + R[q + 1] * fu) * (1 - fv) + (R[q + RW] * (1 - fu) + R[q + RW + 1] * fu) * fv;
      e += Math.abs(A[p] - r); n++;
    }
    return n < idx.length * 0.4 ? 1e9 : e / n + (1 - n / (idx.length / 2)) * 40;
  };
  let best = { x: 0, y: 0, w: aw, h: ah, err: 1e9 };
  const bases = [[0, 0, aw, ah]];
  const cwv = Math.max(aw, ah * ra); bases.push([(aw - cwv) / 2, (ah - cwv / ra) / 2, cwv, cwv / ra]);
  const ctv = Math.min(aw, ah * ra); bases.push([(aw - ctv) / 2, (ah - ctv / ra) / 2, ctv, ctv / ra]);
  for (const [bx, by, bw, bh] of bases) {
    for (let f = 0.9; f <= 1.101; f += 0.02) for (let dx = -0.06; dx <= 0.061; dx += 0.015) for (let dy = -0.06; dy <= 0.061; dy += 0.015) {
      const w = bw * f, h = bh * f, x = bx + (bw - w) / 2 + dx * aw, y = by + (bh - h) / 2 + dy * ah;
      const e = score(x, y, w, h); if (e < best.err) best = { x, y, w, h, err: e };
    }
  }
  // refinamiento fino alrededor del mejor
  for (let it = 0; it < 2; it++) {
    const b0 = { ...best }, st = it ? 0.002 : 0.005;
    for (let f = -2; f <= 2; f++) for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
      const s2 = 1 + f * st * 2, w = b0.w * s2, h = b0.h * s2, x = b0.x + (b0.w - w) / 2 + dx * st * aw, y = b0.y + (b0.h - h) / 2 + dy * st * ah;
      const e = score(x, y, w, h); if (e < best.err) best = { x, y, w, h, err: e };
    }
  }
  return { x: best.x / k, y: best.y / k, w: best.w / k, h: best.h / k, err: best.err };
}

/**
 * Remover con Nano Banana. buildMask(w, h, rx, ry, k) devuelve la máscara (blanco = borrar) del rectángulo
 * (rx, ry) de la foto a escala k. Sólo se reemplazan los píxeles dentro de la máscara (con borde suave),
 * después de alinear el resultado con la foto: el resto queda intacto, a su resolución original.
 */
export async function aiRemove(ed, buildMask, onStep) {
  const G = await gem();
  if (!G.hasKey()) { const ok = await G.keyDialog(); if (!ok) return false; }
  const base = ed.base, W = base.width, H = base.height;
  // 1) caja de la máscara (a baja resolución)
  const k0 = Math.min(1, 512 / Math.max(W, H)), sw = Math.max(1, Math.round(W * k0)), sh = Math.max(1, Math.round(H * k0));
  const sm = buildMask(sw, sh, 0, 0, k0), d = sm.getContext('2d').getImageData(0, 0, sw, sh).data;
  let x0 = sw, y0 = sh, x1 = -1, y1 = -1;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (d[(y * sw + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) throw new Error('Marca primero lo que quieres borrar');
  const bx = x0 / k0, by = y0 / k0, bw = (x1 - x0 + 1) / k0, bh = (y1 - y0 + 1) / k0;
  // 2) zona a enviar: mucho contexto (toda la foto si el objeto no es diminuto), sin relleno gris
  let rx = 0, ry = 0, rw = W, rh = H;
  if (Math.max(bw / W, bh / H) < 0.12) {
    const side = Math.max(Math.max(bw, bh) * 3.5, Math.min(W, H) * 0.6);
    rw = Math.min(W, side); rh = Math.min(H, side);
    const [ax, ay] = G.nearestRatio(W, H).split(':').map(Number), A = ax / ay; // misma forma que la foto
    if (rw / rh > A) rw = Math.min(W, rh * A); else rh = Math.min(H, rw / A);
    rw = Math.round(rw); rh = Math.round(rh);
    rx = Math.max(0, Math.min(W - rw, Math.round(bx + bw / 2 - rw / 2))); ry = Math.max(0, Math.min(H - rh, Math.round(by + bh / 2 - rh / 2)));
  }
  const ratio = G.nearestRatio(rw, rh);
  const s = Math.min(1, 2048 / Math.max(rw, rh));
  const cw = Math.round(rw * s), ch = Math.round(rh * s);
  const img1 = canvas(cw, ch), i1 = img1.getContext('2d');
  i1.imageSmoothingQuality = 'high'; i1.drawImage(base, rx, ry, rw, rh, 0, 0, cw, ch);
  const mk = buildMask(cw, ch, rx, ry, s);
  const tint = canvas(cw, ch), tx = tint.getContext('2d');
  tx.drawImage(mk, 0, 0); tx.globalCompositeOperation = 'source-in'; tx.fillStyle = '#ff00ff'; tx.fillRect(0, 0, cw, ch);
  const img2 = canvas(cw, ch), i2 = img2.getContext('2d');
  i2.drawImage(img1, 0, 0); i2.globalAlpha = 0.7; i2.drawImage(tint, 0, 0); i2.globalAlpha = 1;
  onStep && onStep('Borrando con Nano Banana… (10–40 s)');
  const quality = localStorage.getItem('eto.aiQuality') === 'fast' ? 'fast' : 'high';
  const r = await G.generateImage({
    prompt: 'You are a photo retoucher doing object removal. Image 1 is the original photo. Image 2 is the same photo where the area to remove is painted with translucent magenta. ' +
      'Return image 1 with everything under the magenta area removed (including its shadow and reflection) and replaced by the background that would naturally be behind it, continuing the surrounding textures, water, plants, lines, lighting, colors, sharpness and grain. ' +
      'Critical: keep EXACTLY the same framing, size, zoom and composition as image 1 — do not crop, zoom, shift, rotate or re-frame. Do not change any person, face or object outside the magenta area. Do not add new objects. No magenta in the output.',
    images: [img1, img2], quality, aspect: ratio,
  });
  onStep && onStep('Ajustando el resultado a tu foto…');
  await new Promise((res) => setTimeout(res, 20));
  // 3) alinear el resultado con la foto enviada
  const reg = registerResult(img1, r.img, mk, cw, ch);
  if (reg.err > 22) { r.img.close && r.img.close(); throw new Error('Gemini cambió el encuadre de la foto y el resultado no encaja'); }
  // 4) sólo se trabaja en la caja del objeto (+ margen para el borde suave): poca memoria en iPhone
  const q = Math.max(1, Math.round(Math.max(bw, bh) / 24));
  const mg = Math.ceil(Math.max(bw, bh) * 0.25 + q * 3);
  const X0 = Math.max(0, Math.floor(bx - mg)), Y0 = Math.max(0, Math.floor(by - mg));
  const mw = Math.min(W - X0, Math.ceil(bw + mg * 2)), mh = Math.min(H - Y0, Math.ceil(bh + mg * 2));
  const patch = canvas(mw, mh), px = patch.getContext('2d', { willReadFrequently: true });
  px.imageSmoothingQuality = 'high';
  // rectángulo del resultado en coordenadas de la foto
  px.drawImage(r.img, rx + reg.x / s - X0, ry + reg.y / s - Y0, reg.w / s, reg.h / s);
  r.img.close && r.img.close();
  const full = buildMask(mw, mh, X0, Y0, 1);
  const soft = canvas(mw, mh), so = soft.getContext('2d');
  const tiny = canvas(Math.max(1, Math.round(mw / q)), Math.max(1, Math.round(mh / q)));
  const ti = tiny.getContext('2d'); ti.imageSmoothingQuality = 'high'; ti.drawImage(full, 0, 0, tiny.width, tiny.height);
  so.drawImage(full, 0, 0); so.imageSmoothingQuality = 'high';
  for (let i = 0; i < 2; i++) so.drawImage(tiny, 0, 0, mw, mh); // ensancha y difumina el borde
  // 5) igualar color: compara la zona alrededor del objeto (fuera de la máscara) entre foto y resultado
  {
    const P = px.getImageData(0, 0, mw, mh), O = base.getContext('2d').getImageData(X0, Y0, mw, mh).data;
    const F = full.getContext('2d').getImageData(0, 0, mw, mh).data;
    const so2 = [0, 0, 0], sp = [0, 0, 0]; let n = 0;
    const step = Math.max(1, Math.round(Math.sqrt((mw * mh) / 40000)));
    for (let y = 0; y < mh; y += step) for (let x = 0; x < mw; x += step) {
      const i = (y * mw + x) * 4; if (F[i + 3] > 4 || P.data[i + 3] < 250) continue;
      for (let c = 0; c < 3; c++) { so2[c] += O[i + c]; sp[c] += P.data[i + c]; } n++;
    }
    if (n > 30) {
      const off = so2.map((v, c) => Math.max(-40, Math.min(40, (v - sp[c]) / n)));
      if (off.some((v) => Math.abs(v) > 1.5)) {
        for (let i = 0; i < P.data.length; i += 4) for (let c = 0; c < 3; c++) P.data[i + c] += off[c];
        px.putImageData(P, 0, 0);
      }
    }
  }
  px.globalCompositeOperation = 'destination-in'; px.drawImage(soft, 0, 0);
  ed.toolPatch({ x: X0, y: Y0, w: mw, h: mh }, (c) => c.drawImage(patch, X0, Y0));
  return true;
}
