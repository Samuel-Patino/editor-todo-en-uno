// Editor Todo en Uno — arranque, pantalla de inicio y navegación.
import { h, toast, pickFiles, modal, choose } from './core/ui.js';
import { loadSession, clearSession } from './core/session.js';
import { icon } from './core/icons.js';

const app = document.getElementById('app');
let current = null; // {view, instance}
let deferredInstall = null;

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; renderInstall(); });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));

// iOS (app instalada): a veces la ventana es más corta que la pantalla y queda una franja vacía abajo.
// Forzamos que la app ocupe toda la pantalla.
function safeTop() { const p = document.createElement('div'); p.style.cssText = 'position:fixed;top:0;padding-top:env(safe-area-inset-top);visibility:hidden'; document.body.append(p); const v = parseFloat(getComputedStyle(p).paddingTop) || 0; p.remove(); return v; }
function fitScreen() {
  // sólo hace falta con la barra de estado translúcida (instalaciones antiguas); con la opaca la ventana ya es exacta
  if (!isIOS || !isStandalone() || safeTop() < 1) { app.style.bottom = ''; app.style.height = ''; return; }
  const portrait = innerHeight >= innerWidth;
  const full = portrait ? Math.max(screen.height, screen.width) : Math.min(screen.height, screen.width);
  if (full > innerHeight + 2) { app.style.bottom = 'auto'; app.style.height = full + 'px'; }
  else { app.style.bottom = ''; app.style.height = ''; }
}
fitScreen();
addEventListener('resize', fitScreen);
addEventListener('orientationchange', () => setTimeout(fitScreen, 300));

// En localhost (desarrollo) no se registra el SW salvo con ?sw, para no servir versiones antiguas en caché.
const devHost = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !/[?&]sw/.test(location.search);
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !devHost) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}

function home() {
  const v = h('div', { class: 'view home' });
  const card = (cls, ic, title, sub, fn) => h('button', { class: 'big-card ' + cls, onclick: fn }, icon(ic), h('div', {}, h('b', {}, title), h('small', {}, sub)));
  const quick = (ic, label, fn, soon) => h('button', { onclick: fn }, h('div', { class: 'qi' }, icon(ic)), h('span', {}, label), soon ? h('span', { style: { color: 'var(--warn)', fontSize: '9.5px', marginTop: '-4px' } }, 'pronto') : null);
  const soonMsg = (what) => () => toast(`${what}: próximamente`);
  v.append(
    h('h1', {}, 'Editor ', h('span', {}, 'Todo en Uno')),
    h('p', { class: 'sub' }, 'Fotos y videos sin perder calidad. Todo se procesa en tu dispositivo.'),
    h('div', { class: 'big-cards' },
      card('main', 'video', 'Video', 'Edita, recorta, textos, música, filtros', () => openVideo()),
      card('', 'photo', 'Foto', 'Retoque, belleza, IA', () => openPhoto()),
      card('', 'collage', 'Collage', 'Distribuciones y modo libre', () => openCollage()),
    ),
    h('div', { class: 'sec-title' }, 'Herramientas rápidas'),
    h('div', { class: 'quick' },
      quick('cutout', 'Quitar fondo', () => openPhoto(null, 'cutout')),
      quick('magic', 'Borrar objetos', () => openPhoto(null, 'magicremove')),
      quick('sparkle', 'Retoque IA', () => openPhoto(null, 'auto')),
      quick('enhance', 'Mejorar calidad', () => openPhoto(null, 'enhance')),
      quick('face', 'Cara', () => openPhoto(null, 'face')),
      quick('template', 'Plantillas', () => openPhoto(null, 'templates')),
      quick('batch', 'Edición por lotes', () => openBatch()),
      quick('subtitle', 'Subtítulos auto', soonMsg('Subtítulos automáticos'), true),
    ),
    h('div', { class: 'sec-title' }, 'Más'),
    h('div', { class: 'quick' },
      quick('prompter', 'Teleprompter', () => openTeleprompter()),
      quick('cut', 'Corte automático', soonMsg('Corte automático'), true),
      quick('script', 'Guion a video', soonMsg('Guion a video'), true),
      quick('cloud', 'Nube', soonMsg('Espacio en la nube'), true),
    ),
    h('div', { id: 'install-box' }),
    h('div', { class: 'note' }, h('b', {}, 'Sin pérdida de calidad. '),
      'Las fotos se editan y exportan a su resolución original (PNG sin pérdida o JPEG al 100%). Si no cambias nada, se guarda el archivo original bit a bit. ',
      'Los videos se exportan a la resolución y fps originales con la máxima tasa de bits; si sólo recortas un clip, se copia sin volver a comprimir.'),
  );
  return v;
}

function renderInstall() {
  const box = document.getElementById('install-box');
  if (!box) return;
  box.innerHTML = '';
  if (isStandalone()) return;
  if (deferredInstall) box.append(h('button', { class: 'install-btn', onclick: async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; renderInstall(); } }, '⬇ Instalar como aplicación'));
  else if (isIOS) box.append(h('button', { class: 'install-btn', onclick: () => modal('Instalar en iPhone / iPad', h('div', { class: 'hint', style: { fontSize: '14px' } },
    h('p', {}, '1. Abre esta página en Safari.'), h('p', {}, '2. Toca el botón Compartir (el cuadrado con la flecha).'), h('p', {}, '3. Elige "Añadir a pantalla de inicio".'), h('p', {}, 'Se abrirá a pantalla completa como una app.'))) }, '⬇ Cómo instalar en iPhone'));
}

function show(view, instance) {
  if (current) current.view.remove();
  current = { view, instance };
  app.append(view);
}
function goHome() {
  const v = home();
  show(v, null);
  renderInstall();
}
function pushNav() { history.pushState({ editor: true }, ''); }
window.addEventListener('popstate', () => {
  if (current && current.instance && current.instance.exit) { current.instance.exit(); history.pushState({ editor: true }, ''); }
});

async function openPhoto(file, tool) {
  if (!file) { [file] = await pickFiles({ accept: 'image/*' }); if (!file) return; }
  const { PhotoEditor } = await import('./photo/editor.js');
  const v = h('div', { class: 'view' });
  const ed = new PhotoEditor(v, { onExit: () => { history.back(); goHome(); } });
  show(v, ed); pushNav();
  await ed.load(file);
  if (tool) ed.openTool(tool);
}
async function openVideo() {
  const files = await pickFiles({ accept: 'video/*,image/*', multiple: true });
  if (!files.length) return;
  const { VideoEditor } = await import('./video/editor.js');
  const v = h('div', { class: 'view' });
  const ed = new VideoEditor(v, { onExit: () => { history.back(); goHome(); } });
  show(v, ed); pushNav();
  await ed.addFiles(files);
}
async function openCollage() {
  const files = await pickFiles({ accept: 'image/*', multiple: true });
  if (!files.length) return;
  const { Collage } = await import('./collage.js');
  const v = h('div', { class: 'view' });
  const c = new Collage(v, { onExit: () => { history.back(); goHome(); } });
  show(v, c); pushNav();
  await c.load(files);
}
async function openBatch() {
  const files = await pickFiles({ accept: 'image/*', multiple: true });
  if (!files.length) return;
  const { Batch } = await import('./batch.js');
  const v = h('div', { class: 'view' });
  const b = new Batch(v, { onExit: () => { history.back(); goHome(); } });
  show(v, b); pushNav();
  await b.load(files);
}
async function openTeleprompter() {
  const { Teleprompter } = await import('./teleprompter.js');
  const v = h('div', { class: 'view' });
  const t = new Teleprompter(v, { onExit: () => { history.back(); goHome(); } });
  show(v, t); pushNav();
}

// Archivos compartidos/abiertos con la app (Chrome: launch_handler / file_handlers)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const f = await params.files[0].getFile();
    if (f.type.startsWith('video')) { const { VideoEditor } = await import('./video/editor.js'); const v = h('div', { class: 'view' }); const ed = new VideoEditor(v, { onExit: goHome }); show(v, ed); await ed.addFiles([f]); }
    else openPhoto(f);
  });
}

goHome();
checkRecovery();

/** Si la app se cerró en medio de una edición, ofrecer continuarla */
async function checkRecovery() {
  const sess = await loadSession('photo');
  if (!sess || !sess.base) return;
  if (Date.now() - (sess.time || 0) > 14 * 864e5) { clearSession('photo'); return; }
  const mins = Math.round((Date.now() - sess.time) / 60000);
  const when = mins < 1 ? 'hace un momento' : mins < 60 ? `hace ${mins} min` : mins < 1440 ? `hace ${Math.round(mins / 60)} h` : `hace ${Math.round(mins / 1440)} días`;
  const r = await choose(`Estabas editando una foto (${sess.name}, ${when}). ¿Quieres seguir editándola?`, [
    { id: 'go', label: 'Seguir editando foto no guardada', desc: `${sess.w}×${sess.h} px · se recupera tal como la dejaste`, icon: 'photo' },
    { id: 'drop', label: 'Descartar', desc: 'Se borrará la edición guardada', icon: 'trash' },
  ]);
  if (r === 'drop') { clearSession('photo'); return; }
  if (r !== 'go') return;
  const { PhotoEditor } = await import('./photo/editor.js');
  const v = h('div', { class: 'view' });
  const ed = new PhotoEditor(v, { onExit: () => { history.back(); goHome(); } });
  show(v, ed); pushNav();
  await ed.restoreSession(sess);
}
window.__eto = { openPhoto, openVideo, openCollage, openBatch, current: () => current && current.instance };
