// Herramientas de IA generativa en la nube (Gemini · Nano Banana) con la clave del propio usuario:
// Look IA, Editor IA con referencia, Arte IA y Avatares. Nada sale del dispositivo hasta pulsar "Generar".
import { h, chips, toast, busy, canvas, pickFiles, loadImageFile, promptText } from '../core/ui.js';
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
      } catch (e) { console.error(e); toast(e.message, 6000); } finally { b.close(); }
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
