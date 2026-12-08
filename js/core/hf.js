// IA generativa gratuita: Qwen-Image-Edit-2511 (versión rápida Lightning, 4 pasos) en Hugging Face (ZeroGPU).
// Sin cuenta funciona con la cuota anónima; con un token gratuito de Hugging Face la cuota diaria es mayor.
// La foto se envía a ese servidor sólo cuando el usuario pulsa "Generar".
import { h, canvas, modal, toast } from './ui.js';

// Servidores con el mismo modelo, en orden: si uno está caído se prueba el siguiente.
// (El Space oficial de Qwen pide más tiempo de GPU del que permite la cuota gratuita, va el último.)
const SPACES = [
  { id: 'LPX55/Qwen-Image-Edit-2511-Turbo-Lightning', steps: 4, cfg: 1, extra: { num_images_per_prompt: 1 } },
  { id: 'linoyts/Qwen-Image-Edit-2511-Fast', steps: 4, cfg: 1 },
  { id: 'Qwen/Qwen-Image-Edit-2511', steps: 20, cfg: 4 },
];
const KEY = 'eto.hfToken';

export const QUALITIES = { high: { label: 'Alta', cost: 'gratis' } };

export const getToken = () => localStorage.getItem(KEY) || '';
export const hasKey = () => true; // el token es opcional
export function setToken(t) { if (t) localStorage.setItem(KEY, t.trim()); else localStorage.removeItem(KEY); clients.clear(); }

const gr = () => import('../../vendor/gradio/browser.js');
const clients = new Map();
async function getClient(id) {
  if (!clients.has(id)) {
    const tok = getToken();
    const { Client } = await gr();
    clients.set(id, Client.connect(id, { events: ['data', 'status'], ...(tok ? { token: tok } : {}) }).catch((e) => { clients.delete(id); throw e; }));
  }
  return clients.get(id);
}
let good = 0; // último servidor que funcionó

/** proporción → tamaño de salida (~1 megapíxel, múltiplos de 16) */
function outSize(w, hh) {
  const ar = w / hh, px = 1024 * 1024;
  const W = Math.round(Math.sqrt(px * ar) / 16) * 16, H = Math.round(Math.sqrt(px / ar) / 16) * 16;
  return [Math.max(256, Math.min(2048, W)), Math.max(256, Math.min(2048, H))];
}
export function nearestRatio(w, hh) { return w / hh; }

async function toBlob(src, maxSide = 1536) {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = canvas(Math.round(src.width * k), Math.round(src.height * k)), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.94));
}

function friendly(msg) {
  const m = String(msg || '');
  if (/quota|exceeded/i.test(m)) {
    const wait = m.match(/(\d+:\d{2}:\d{2})/);
    const e = new Error(`Se acabó la cuota gratis de hoy en Hugging Face${wait ? ` (vuelve en ${wait[1]})` : ''}.${getToken() ? ' Se renueva cada día.' : ' Sin cuenta sólo hay unas pocas imágenes al día: conecta una cuenta gratuita para tener más.'}`);
    e.code = 'quota'; return e;
  }
  if (/sleep|paused|building|starting/i.test(m)) return new Error('El servidor de Qwen se está iniciando. Prueba de nuevo en un minuto.');
  return new Error(m || 'El servidor de Qwen no respondió. Prueba de nuevo.');
}

async function runOn(sp, { prompt, gallery, width, height, rewrite, onStatus }) {
  const c = await getClient(sp.id);
  const job = c.submit('/infer', { images: gallery, prompt, seed: 0, randomize_seed: true, true_guidance_scale: sp.cfg, num_inference_steps: sp.steps, height, width, rewrite_prompt: !!rewrite, ...(sp.extra || {}) });
  for await (const msg of job) {
    if (msg.type === 'status') {
      if (msg.stage === 'error') { const e = friendly(msg.message || msg.title); if (msg.title && /worker error|illegal duration/i.test(msg.title)) e.server = true; throw e; }
      if (msg.stage === 'pending' && msg.position > 0) onStatus && onStatus(`En cola: posición ${msg.position + 1}${msg.eta ? ` · ~${Math.round(msg.eta)} s` : ''}`);
      else if (msg.stage === 'pending') onStatus && onStatus('Generando con Qwen… (10–40 s)');
    }
    if (msg.type === 'data') return msg.data;
  }
  const e = new Error('El servidor de Qwen no respondió.'); e.server = true; throw e;
}

/**
 * Edita una imagen con Qwen-Image-Edit-2511. images: canvas/bitmaps (el primero es la foto principal).
 * Devuelve { img: ImageBitmap, model }.
 */
export async function generateImage({ prompt, images = [], rewrite = false, onStatus }) {
  const { handle_file } = await gr();
  const [width, height] = outSize(images[0].width, images[0].height);
  const gallery = [];
  for (const im of images) gallery.push({ image: handle_file(await toBlob(im)), caption: null });
  let data = null, used = null, last = null;
  const order = [...SPACES.slice(good), ...SPACES.slice(0, good)];
  for (const sp of order) {
    onStatus && onStatus('Conectando con Qwen…');
    try { data = await runOn(sp, { prompt, gallery, width, height, rewrite, onStatus }); used = sp; good = SPACES.indexOf(sp); break; }
    catch (e) {
      console.warn('[hf]', sp.id, e);
      last = e.code ? e : friendly(e?.message);
      if (last.code === 'quota') throw last; // la cuota es de la cuenta: otro servidor no ayuda
      clients.delete(sp.id);
    }
  }
  if (!data) throw last || new Error('El servidor de Qwen no respondió. Prueba de nuevo.');
  const out = data && data[0] && data[0][0];
  const url = out && (out.image?.url || out.url);
  if (!url) throw new Error('Qwen no devolvió ninguna imagen. Prueba de nuevo.');
  const r = await fetch(url);
  if (!r.ok) throw new Error('No se pudo descargar el resultado (' + r.status + ')');
  const img = await createImageBitmap(await r.blob());
  return { img, model: used.id };
}

/** Cuenta de Hugging Face (opcional): pegar / borrar el token. Devuelve true. */
export function keyDialog(reason) {
  return new Promise((res) => {
    const inp = h('input', { type: 'password', placeholder: 'Token de Hugging Face (empieza por hf_…)', autocomplete: 'off', spellcheck: 'false' });
    inp.value = getToken();
    let done = false;
    const save = h('button', { class: 'btn pri', style: { width: '100%', marginTop: '10px' } }, 'Guardar token');
    const del = getToken() ? h('button', { class: 'btn', style: { width: '100%', marginTop: '8px' } }, 'Quitar token de este dispositivo') : '';
    const body = h('div', {},
      reason ? h('div', { class: 'hint', style: { marginBottom: '8px', color: 'var(--acc)' } }, reason) : '',
      h('div', { class: 'hint', style: { marginBottom: '8px', lineHeight: '1.45' } },
        'Las funciones de IA usan Qwen-Image-Edit en Hugging Face, gratis. Sin cuenta sólo permite unas pocas imágenes al día; con una cuenta gratuita tienes bastantes más (unos minutos de GPU al día). No hace falta tarjeta.', h('br'), h('br'),
        '1. Crea una cuenta gratis en huggingface.co.', h('br'),
        '2. Abre ', h('a', { href: 'https://huggingface.co/settings/tokens', target: '_blank', rel: 'noopener', style: { color: 'var(--acc)' } }, 'huggingface.co/settings/tokens'),
        ', crea un token de tipo "Read" y pégalo aquí.', h('br'), h('br'),
        'El token se guarda sólo en este dispositivo. La foto se envía al servidor de Qwen sólo cuando pulsas "Generar".'),
      h('div', { class: 'field' }, inp), save, del);
    const mm = modal('Cuenta de Hugging Face (opcional)', body, { onClose: () => { if (!done) res(true); } });
    save.onclick = () => {
      const v = inp.value.trim();
      if (!/^hf_[A-Za-z0-9]{20,}$/.test(v)) { toast('Ese token no parece válido (empieza por hf_)'); return; }
      setToken(v); done = true; mm.close(); toast('Token guardado en este dispositivo'); res(true);
    };
    if (del) del.onclick = () => { setToken(''); done = true; mm.close(); toast('Token quitado'); res(true); };
  });
}

export function showAiError(e) {
  if (e?.code === 'quota' && !getToken()) return keyDialog(e.message);
  toast(e?.message || String(e), 6500);
}
