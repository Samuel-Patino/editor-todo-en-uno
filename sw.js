// Service worker: funcionamiento sin conexión.
// - App: "stale-while-revalidate" (se actualiza sola en segundo plano).
// - Librerías y modelos de IA: caché permanente tras la primera descarga.
const VERSION = 'eto-v15';
const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/core/ui.js', 'js/core/icons.js', 'js/core/gl.js', 'js/core/overlay.js', 'js/core/presets.js',
  'js/core/warp.js', 'js/core/ai.js', 'js/core/inpaint.js', 'js/core/heal.js', 'js/core/session.js', 'js/photo/snap.js', 'js/core/inpaint-worker.js', 'js/core/zip.js',
  'js/photo/editor.js', 'js/photo/tools-overlay.js', 'js/core/recents.js', 'js/photo/tools-basic.js', 'js/photo/tools-beauty.js', 'js/photo/tools-objects.js', 'js/photo/tools-cloud.js', 'js/photo/tools-selective.js', 'js/core/hf.js', 'js/core/lama.js', 'js/core/lama-worker.js', 'diag.html', 'js/diag.js',
  'js/video/editor.js', 'js/video/export.js', 'js/video/audio.js', 'js/video/compose.js', 'vendor/mediabunny.min.mjs', 'js/collage.js', 'js/batch.js', 'js/teleprompter.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
const PERMANENT = /\/vendor\/|storage\.googleapis\.com\/mediapipe-models/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== 'eto-models').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (!/^https?:$/.test(url.protocol)) return;
  if (PERMANENT.test(req.url)) {
    e.respondWith(caches.open('eto-models').then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // App: primero la red (siempre la versión más nueva); si no hay conexión o tarda más de 4 s, la copia guardada
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = c.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; });
    const slow = new Promise((r) => setTimeout(r, 4000)).then(() => hit);
    try {
      const first = await Promise.race([net, slow]);
      if (first) return first;
      return await net;
    } catch { return (await hit) || Response.error(); }
  }));
});
