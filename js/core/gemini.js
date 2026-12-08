// Conexión opcional con Gemini (Nano Banana) usando la clave de API del propio usuario.
// La clave se guarda sólo en este dispositivo (localStorage) y las fotos se envían a Google
// únicamente cuando el usuario pulsa "Generar".
import { h, canvas, modal, toast } from './ui.js';

const KEY = 'eto.geminiKey';
const OK_COMBO = 'eto.geminiCombo';
const HOST = 'https://generativelanguage.googleapis.com';

/** Calidades: modelo preferido + modelos de respaldo si Google cambia/retira alguno */
export const QUALITIES = {
  fast: { label: 'Rápida 1K', size: '1K', models: ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-2.5-flash-image'], cost: '≈0,03 USD' },
  high: { label: 'Alta 2K', size: '2K', models: ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3-pro-image'], cost: '≈0,05 USD' },
  pro: { label: 'Pro 4K', size: '4K', models: ['gemini-3-pro-image', 'gemini-3-pro-image-preview', 'gemini-nano-banana-2.1'], cost: '≈0,24 USD' },
};

export const getKey = () => localStorage.getItem(KEY) || '';
export const hasKey = () => !!getKey();
export function setKey(k) { if (k) localStorage.setItem(KEY, k.trim()); else localStorage.removeItem(KEY); localStorage.removeItem(OK_COMBO); }

const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
export function nearestRatio(w, hh) {
  const a = Math.log(w / hh);
  let best = '1:1', d = 1e9;
  for (const r of RATIOS) { const [x, y] = r.split(':').map(Number); const e = Math.abs(Math.log(x / y) - a); if (e < d) { d = e; best = r; } }
  return best;
}

/** Imagen → base64 JPEG (lado mayor máx. maxSide) para enviarla */
export async function toPart(src, maxSide = 2048, type = 'image/jpeg') {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = canvas(Math.round(src.width * k), Math.round(src.height * k)), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  if (type === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
  x.drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, type, 0.93));
  const b64 = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
  return { inline_data: { mime_type: type, data: b64 } };
}

function friendly(status, msg) {
  const m = msg || '';
  if (/API key not valid|API_KEY_INVALID/i.test(m)) return 'La clave de Gemini no es válida. Revísala en ⚙ Clave.';
  if (status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(m)) return 'Google rechazó la petición por cuota: activa la facturación de tu clave en AI Studio (o espera un poco).';
  if (/billing|FAILED_PRECONDITION/i.test(m)) return 'Esta función requiere facturación activa en tu proyecto de Google AI Studio.';
  if (status === 403) return 'Google denegó el acceso (403): ' + m;
  return m || 'Error ' + status;
}

async function call(version, model, body, signal) {
  const r = await fetch(`${HOST}/${version}/models/${model}:generateContent`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': getKey() },
    body: JSON.stringify(body),
  });
  let j = null; try { j = await r.json(); } catch { /* */ }
  return { ok: r.ok, status: r.status, j };
}

/**
 * Genera/edita una imagen. images: array de canvas/bitmaps (el primero es la foto principal).
 * Devuelve { img: ImageBitmap, text, model }.
 */
export async function generateImage({ prompt, images = [], quality = 'high', aspect, signal }) {
  if (!hasKey()) throw new Error('Falta la clave de Gemini');
  const q = QUALITIES[quality] || QUALITIES.high;
  const parts = [{ text: prompt }];
  for (const im of images) parts.push(await toPart(im, quality === 'pro' ? 3072 : 2048));
  const imageConfig = { imageSize: q.size };
  if (aspect) imageConfig.aspectRatio = aspect;
  const body = { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig } };

  // combinaciones modelo/versión; la que funcionó la última vez va primero
  let combos = [];
  for (const m of q.models) for (const v of ['v1', 'v1beta']) combos.push([v, m]);
  const saved = localStorage.getItem(OK_COMBO + '.' + quality);
  if (saved) { const [v, m] = saved.split('|'); combos = [[v, m], ...combos.filter((c) => !(c[0] === v && c[1] === m))]; }

  let lastErr = null;
  for (const [v, m] of combos) {
    let res;
    try { res = await call(v, m, body, signal); } catch (e) { if (e.name === 'AbortError') throw e; throw new Error('Sin conexión con Google: ' + e.message); }
    const emsg = res.j?.error?.message || '';
    if (!res.ok) {
      // modelo/versión inexistente o campo no admitido → probar la siguiente combinación
      if (res.status === 404 || (res.status === 400 && /not found|not supported|Unknown name|imageSize|image_size|Invalid JSON/i.test(emsg))) { lastErr = friendly(res.status, emsg); continue; }
      const err = new Error(friendly(res.status, emsg));
      // nivel gratuito (sin facturación): los modelos de imagen tienen límite 0
      if ((res.status === 429 && /free_tier|limit: ?0|FreeTier/i.test(emsg)) || /billing/i.test(emsg)) { err.code = 'billing'; err.message = 'Tu clave de Gemini está en el nivel gratuito: Google no permite generar imágenes sin facturación activa.'; }
      throw err;
    }
    const cand = res.j?.candidates?.[0];
    const ps = cand?.content?.parts || [];
    const ip = ps.find((p) => p.inlineData || p.inline_data);
    const text = ps.filter((p) => p.text && !p.thought).map((p) => p.text).join(' ').trim();
    if (!ip) {
      const why = res.j?.promptFeedback?.blockReason || cand?.finishReason;
      throw new Error(why && why !== 'STOP' ? `Google no generó imagen (${why}). Prueba con otra descripción.` : (text || 'Google no devolvió ninguna imagen. Prueba de nuevo.'));
    }
    localStorage.setItem(OK_COMBO + '.' + quality, v + '|' + m);
    const d = ip.inlineData || ip.inline_data;
    const bin = Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bin], { type: d.mimeType || d.mime_type || 'image/png' }));
    return { img, text, model: m };
  }
  throw new Error(lastErr || 'Ningún modelo de imagen de Gemini respondió');
}

/** Pantalla para pegar / cambiar / borrar la clave. Devuelve true si queda una clave guardada. */
export function keyDialog() {
  return new Promise((res) => {
    const inp = h('input', { type: 'password', placeholder: 'Pega aquí tu clave (empieza por AIza…)', autocomplete: 'off', spellcheck: 'false' });
    inp.value = getKey();
    let done = false;
    const save = h('button', { class: 'btn pri', style: { width: '100%', marginTop: '10px' } }, 'Guardar clave');
    const del = hasKey() ? h('button', { class: 'btn', style: { width: '100%', marginTop: '8px' } }, 'Borrar clave de este dispositivo') : '';
    const body = h('div', {},
      h('div', { class: 'hint', style: { marginBottom: '8px', lineHeight: '1.45' } },
        '1. Abre ', h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener', style: { color: 'var(--acc)' } }, 'aistudio.google.com/apikey'),
        ' con tu cuenta de Google y pulsa "Crear clave de API".', h('br'),
        '2. Cópiala y pégala aquí.', h('br'), h('br'),
        'La clave se guarda sólo en este dispositivo. Tus fotos se envían a Google únicamente cuando pulses "Generar", y cada imagen se descuenta de tus créditos de Google Cloud.'),
      h('div', { class: 'field' }, inp), save, del);
    const mm = modal('Conectar Gemini (Nano Banana)', body, { onClose: () => { if (!done) res(hasKey()); } });
    save.onclick = () => {
      const v = inp.value.trim();
      if (!/^[A-Za-z0-9_\-.]{20,}$/.test(v)) { toast('Esa clave no parece válida'); return; }
      setKey(v); done = true; mm.close(); toast('Clave guardada en este dispositivo'); res(true);
    };
    if (del) del.onclick = () => { setKey(''); done = true; mm.close(); toast('Clave borrada'); res(false); };
  });
}

/** Muestra un error de la IA. Si falta la facturación, explica cómo activarla. */
export function showAiError(e) {
  if (e?.code !== 'billing') { toast(e?.message || String(e), 6000); return; }
  const body = h('div', {},
    h('div', { class: 'hint', style: { lineHeight: '1.5', marginBottom: '10px' } },
      'Google rechazó la imagen porque el proyecto de tu clave está en "Nivel gratuito", y Nano Banana no tiene uso gratis por API. ',
      'Tu suscripción AI Pro sirve en la app de Gemini, pero no en otras apps.', h('br'), h('br'),
      '1. Abre AI Studio › Claves de API.', h('br'),
      '2. En tu proyecto pulsa "Configurar la facturación" y elige tu cuenta de facturación (la que tiene tus créditos de Google Cloud).', h('br'),
      '3. Vuelve aquí y prueba de nuevo. No hace falta cambiar la clave.'),
    h('a', { class: 'btn pri', href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener', style: { display: 'block', textAlign: 'center', width: '100%' } }, 'Abrir AI Studio'));
  modal('Falta activar la facturación', body);
}
