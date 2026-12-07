// Recientes: fotos y videos abiertos últimamente (guardados sólo en este dispositivo).
const DB = 'eto-recents', STORE = 'items', MAX = 14, MAX_VIDEO_BYTES = 400e6;
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), req = fn(t.objectStore(STORE));
    t.oncomplete = () => { d.close(); res(req && req.result); };
    t.onerror = () => { d.close(); rej(t.error); };
  });
}
export const listRecents = async () => ((await tx('readonly', (s) => s.getAll()).catch(() => [])) || []).sort((a, b) => b.time - a.time);
export const getRecent = (id) => tx('readonly', (s) => s.get(id)).catch(() => null);
export const removeRecent = (id) => tx('readwrite', (s) => s.delete(id)).catch(() => null);
export const touchRecent = async (id) => { const r = await getRecent(id); if (r) { r.time = Date.now(); await tx('readwrite', (s) => s.put(r)); } };

async function thumbOf(file, kind) {
  const c = document.createElement('canvas'), S = 220;
  let src, w, h;
  if (kind === 'video') {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.src = URL.createObjectURL(file);
    await new Promise((r) => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 4000); });
    try { v.currentTime = Math.min(0.5, (v.duration || 1) / 3); await new Promise((r) => { v.onseeked = r; setTimeout(r, 2000); }); } catch { /* */ }
    src = v; w = v.videoWidth; h = v.videoHeight;
  } else { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); w = src.width; h = src.height; }
  if (!w || !h) return null;
  const k = S / Math.min(w, h); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close(); if (src.src) URL.revokeObjectURL(src.src);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
}

/** Añade (o actualiza) un archivo en recientes. Devuelve su id. */
export async function addRecent(file, kind) {
  try {
    const id = `${kind}:${file.name}:${file.size}:${file.lastModified || 0}`;
    const old = await getRecent(id);
    const keepFile = kind === 'photo' || file.size <= MAX_VIDEO_BYTES;
    const item = { id, kind, name: file.name, type: file.type, size: file.size, time: Date.now(), thumb: old?.thumb || (await thumbOf(file, kind)), file: keepFile ? file : null };
    await tx('readwrite', (s) => s.put(item));
    const all = await listRecents();
    for (const r of all.slice(MAX)) await removeRecent(r.id);
    return id;
  } catch (e) { console.warn('recientes', e); return null; }
}
export function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`;
}
