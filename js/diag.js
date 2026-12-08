// Página de diagnóstico de la IA de borrado (LaMa): datos del dispositivo, registros del editor y prueba en vivo.
const $ = (id) => document.getElementById(id);
const MODEL = new URL('../vendor/lama/lama_int4_int8_r4.onnx', import.meta.url).href;
const ls = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const list = (k) => { try { return JSON.parse(ls(k) || '[]'); } catch { return []; } };

async function info() {
  const L = [];
  const add = (k, v) => L.push(`${k}: ${v}`);
  const keys = await caches.keys().catch(() => []);
  add('Versión de la app', keys.filter((k) => k.startsWith('eto-v')).join(', ') || '(sin caché)');
  add('Service worker activo', navigator.serviceWorker && navigator.serviceWorker.controller ? 'sí' : 'no');
  add('Navegador', navigator.userAgent);
  add('Instalada (pantalla de inicio)', matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'sí' : 'no');
  add('Núcleos', navigator.hardwareConcurrency || '?');
  add('Memoria (deviceMemory)', navigator.deviceMemory ? navigator.deviceMemory + ' GB' : 'no lo informa');
  add('crossOriginIsolated (hilos)', self.crossOriginIsolated ? 'sí' : 'no');
  add('Pantalla', `${screen.width}×${screen.height} @${devicePixelRatio}x`);
  if ('gpu' in navigator) {
    try {
      const a = await navigator.gpu.requestAdapter();
      if (!a) add('WebGPU', 'existe pero no da adaptador');
      else {
        const i = a.info || {};
        add('WebGPU', `sí · ${[i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(' / ') || 'sin detalles'}`);
        add('  maxBufferSize', Math.round(a.limits.maxBufferSize / 1048576) + ' MB');
        add('  maxStorageBufferBindingSize', Math.round(a.limits.maxStorageBufferBindingSize / 1048576) + ' MB');
        add('  shader-f16', a.features.has('shader-f16') ? 'sí' : 'no');
      }
    } catch (e) { add('WebGPU', 'error: ' + e.message); }
  } else add('WebGPU', 'no disponible');
  try {
    const c = await caches.open('eto-models'), hit = await c.match(MODEL);
    add('Modelo LaMa descargado', hit ? 'sí (' + ((await hit.clone().blob()).size / 1048576).toFixed(1) + ' MB)' : 'no');
  } catch (e) { add('Modelo LaMa descargado', 'error: ' + e.message); }
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate().catch(() => null);
    if (e) add('Almacenamiento usado', `${Math.round(e.usage / 1048576)} MB de ${Math.round(e.quota / 1048576)} MB`);
  }
  let bad = null; try { bad = JSON.parse(ls('eto.lamaBad') || 'null'); } catch { /* */ }
  add('Modos desactivados', bad && bad.modes && bad.modes.length ? bad.modes.join(', ') + ' (desde ' + new Date(bad.t).toLocaleString() + ')' : 'ninguno');
  add('Intento en curso al cerrar', ls('eto.lamaBusy') || 'no');
  $('info').textContent = L.join('\n');
}

function logs() {
  const parts = [];
  const cur = list('eto.lamaLog'), prev = list('eto.lamaLogPrev'), crash = list('eto.lamaLogCrash');
  if (crash.length) parts.push('— Antes de que la app se cerrara —', ...crash, '');
  if (prev.length) parts.push('— Sesión anterior —', ...prev, '');
  if (cur.length) parts.push('— Esta sesión —', ...cur);
  $('logs').textContent = parts.join('\n') || '(sin registros: usa el Remover mágico y vuelve aquí)';
}

let running = null;
function test(mode) {
  if (running) { running.terminate(); running = null; }
  const out = [], t0 = performance.now();
  const say = (m) => { out.push(((performance.now() - t0) / 1000).toFixed(1).padStart(6) + ' s  ' + m); $('live').textContent = out.join('\n'); };
  const tick = setInterval(() => { $('timer').textContent = 'Transcurrido: ' + Math.round((performance.now() - t0) / 1000) + ' s'; }, 500);
  const end = (m) => { clearInterval(tick); say(m); if (running) { running.terminate(); running = null; } };
  say('Prueba ' + mode.toUpperCase() + ': creando worker…');
  let w;
  try { w = new Worker(new URL('./core/lama-worker.js?ep=' + mode + '&diag=1', import.meta.url), { type: 'module' }); }
  catch (e) { return end('No se pudo crear el worker: ' + e.message); }
  running = w;
  let alive = false;
  setTimeout(() => { if (!alive && running === w) say('⚠ El worker no ha respondido en 15 s (no arranca en este navegador)'); }, 15000);
  let lastP = -1;
  w.onmessage = (e) => {
    const m = e.data;
    if (m.hello) { alive = true; return say('worker arrancó (WebGPU dentro del worker: ' + (m.gpu ? 'sí' : 'no') + ')'); }
    if (m.log) return say(m.log);
    if (m.fatal) return say('ERROR INTERNO: ' + m.fatal);
    if (m.progress != null) { const p = Math.floor(m.progress * 10); if (p !== lastP) { lastP = p; say('descarga ' + p * 10 + '%'); } return; }
    if (m.stage) return say('etapa: ' + m.stage + (m.ep ? ' (' + m.ep + ')' : ''));
    if (m.error) return end('ERROR: ' + m.error);
    if (m.done) {
      const d = m.output, N = 512, i = 256 * N + 256;
      end(`✔ Terminó (${m.ep}). Centro del hueco: ${Math.round(d[i])}, ${Math.round(d[i + N * N])}, ${Math.round(d[i + 2 * N * N])} (esperado ≈ verde)`);
    }
  };
  w.onerror = (e) => end('ERROR del worker: ' + (e.message || 'sin detalle (no se pudo cargar el script)'));
  w.onmessageerror = () => say('messageerror');
  // imagen de prueba: rayas verdes con un hueco cuadrado en el centro
  const N = 512, image = new Float32Array(3 * N * N), mask = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, g = (y >> 4) & 1;
    image[i] = g ? 0.35 : 0.45; image[i + N * N] = g ? 0.6 : 0.7; image[i + 2 * N * N] = g ? 0.4 : 0.5;
    if (x > 200 && x < 312 && y > 200 && y < 312) { mask[i] = 1; image[i] = 1; image[i + N * N] = 0; image[i + 2 * N * N] = 0; }
  }
  w.postMessage({ id: 1, image, mask }, [image.buffer, mask.buffer]);
}

$('cpu').onclick = () => test('wasm');
$('gpu').onclick = () => test('webgpu');
$('reset').onclick = () => { localStorage.removeItem('eto.lamaBad'); localStorage.removeItem('eto.lamaBusy'); info(); alert('Listo: la IA de borrado se volverá a intentar.'); };
$('copy').onclick = async () => {
  const txt = ['INFO', $('info').textContent, '', 'PRUEBA', $('live').textContent, '', 'EDITOR', $('logs').textContent].join('\n');
  try { await navigator.clipboard.writeText(txt); alert('Informe copiado'); } catch { alert('No se pudo copiar; haz captura de pantalla.'); }
};
info(); logs();
