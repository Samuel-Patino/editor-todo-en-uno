// Guardado automático de la edición en curso (IndexedDB, sólo en este dispositivo).
// Si la app se cierra o el sistema la recarga, al volver se ofrece "seguir editando".
const DB = 'eto', STORE = 'session';
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), st = t.objectStore(STORE);
    const req = fn(st);
    t.oncomplete = () => { d.close(); res(req && req.result); };
    t.onerror = () => { d.close(); rej(t.error); };
  });
}
export const saveSession = (key, data) => tx('readwrite', (s) => s.put(data, key));
export const loadSession = (key) => tx('readonly', (s) => s.get(key)).catch(() => null);
export const clearSession = (key) => tx('readwrite', (s) => s.delete(key)).catch(() => null);

function toBlob(img) {
  const c = document.createElement('canvas');
  c.width = img.width || img.naturalWidth; c.height = img.height || img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
async function fromBlob(b) {
  const bmp = await createImageBitmap(b);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0); bmp.close && bmp.close();
  return c;
}
const imgCache = new WeakMap();
/** Estado del editor → objeto clonable (las imágenes de stickers/fondo pasan a PNG) */
export async function serializeState(st) {
  const s = { ...st, overlays: [], canvas: { ...st.canvas } };
  if (st.canvas.image) { s.canvas.image = imgCache.get(st.canvas.image) || await toBlob(st.canvas.image); imgCache.set(st.canvas.image, s.canvas.image); }
  for (const o of st.overlays) {
    // las capas auxiliares (original, máscaras, caché) no se guardan; la imagen final sí
    const { src, orig, erase, cut, _base, _dec, _decKey, _decImg, ...c } = o; void src; void orig; void erase; void cut; void _base; void _dec; void _decKey; void _decImg;
    if (o.img) { c.img = imgCache.get(o.img) || await toBlob(o.img); imgCache.set(o.img, c.img); }
    s.overlays.push(c);
  }
  return structuredClone(s); // los Blob se clonan sin problema
}
export async function deserializeState(s, defaults) {
  const st = { ...defaults, ...s, canvas: { ...defaults.canvas, ...s.canvas } };
  if (s.canvas?.image instanceof Blob) st.canvas.image = await fromBlob(s.canvas.image);
  st.overlays = [];
  for (const o of s.overlays || []) { if (o.img instanceof Blob) { const img = await fromBlob(o.img); st.overlays.push({ ...o, img, src: img }); } else st.overlays.push(o); }
  return st;
}
