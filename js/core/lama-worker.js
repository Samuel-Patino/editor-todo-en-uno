// Worker de LaMa (borrado de objetos) con ONNX Runtime Web. Todo se ejecuta en el dispositivo.
// ?ep=webgpu → WebGPU (ordenadores, Android); ?ep=wasm → versión ligera sólo CPU (iPhone: menos memoria).
const BASE = new URL('../../vendor/', import.meta.url).href;
const MODEL = BASE + 'lama/lama_int4_int8_r4.onnx';
const MODE = new URL(self.location.href).searchParams.get('ep') === 'webgpu' ? 'webgpu' : 'wasm';

let ort = null, session = null, ep = null, loading = null;

// diagnóstico: avisa de que el worker arrancó y de cualquier error no capturado
self.addEventListener('error', (e) => postMessage({ fatal: String(e.message || e) }));
self.addEventListener('unhandledrejection', (e) => postMessage({ fatal: String(e.reason && e.reason.message || e.reason) }));
postMessage({ hello: MODE, gpu: !!(self.navigator && navigator.gpu) });
const log = (msg) => postMessage({ log: msg });

/** descarga con progreso; usa la caché para que sólo se baje una vez */
async function fetchCached(url, onp) {
  let cache = null;
  try { cache = await caches.open('eto-models'); const hit = await cache.match(url); if (hit) { log('modelo en caché'); return new Uint8Array(await hit.arrayBuffer()); } } catch (e) { log('sin caché: ' + e); }
  log('descargando modelo');
  const r = await fetch(url);
  if (!r.ok) throw new Error('No se pudo descargar la IA de borrado (' + r.status + ')');
  const total = +r.headers.get('content-length') || 0;
  const buf = total ? new Uint8Array(total) : null, chunks = [];
  const reader = r.body.getReader(); let got = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    if (buf && got + value.length <= total) buf.set(value, got); else chunks.push(value);
    got += value.length; if (total) onp(got / total);
  }
  let out = buf;
  if (!buf || chunks.length) { // sin tamaño conocido (o distinto): une los trozos
    out = new Uint8Array(got); let o = 0;
    if (buf) { const n = got - chunks.reduce((s, c) => s + c.length, 0); out.set(buf.subarray(0, n), 0); o = n; }
    for (const c of chunks) { out.set(c, o); o += c.length; }
  }
  try { cache && await cache.put(url, new Response(out, { headers: { 'Content-Type': 'application/octet-stream' } })); } catch { /* */ }
  return out;
}

async function load() {
  if (session) return;
  if (!loading) loading = (async () => {
    log('cargando motor ' + MODE);
    ort = await import(MODE === 'webgpu' ? BASE + 'ort/ort.webgpu.min.mjs' : BASE + 'ort/ort.wasm.min.mjs');
    log('motor cargado; leyendo modelo');
    ort.env.wasm.wasmPaths = BASE + 'ort/';
    ort.env.wasm.numThreads = 1; // GitHub Pages no permite aislamiento entre orígenes (sin hilos)
    let model = await fetchCached(MODEL, (p) => postMessage({ progress: p, stage: 'download' }));
    log('modelo listo (' + (model.length / 1048576).toFixed(1) + ' MB); creando sesión');
    postMessage({ stage: 'init' });
    const opts = (eps) => ({ executionProviders: eps, graphOptimizationLevel: 'all', extra: { session: { disable_quant_qdq: '1' } } });
    if (MODE === 'webgpu' && self.navigator && navigator.gpu) {
      try { session = await ort.InferenceSession.create(model, opts(['webgpu'])); ep = 'webgpu'; model = null; return; } catch (e) { log('WebGPU falló: ' + (e && e.message || e)); }
    }
    session = await ort.InferenceSession.create(model, opts(['wasm'])); ep = 'wasm'; model = null;
    log('sesión creada (' + ep + ')');
  })().catch((e) => { loading = null; throw e; });
  await loading;
}

onmessage = async (e) => {
  const { id, image, mask } = e.data;
  if (e.data.type === 'preload') {
    load().then(() => postMessage({ ready: true, ep }), (err) => postMessage({ ready: false, error: String(err && err.message || err) }));
    return;
  }
  try {
    await load();
    postMessage({ id, stage: 'run', ep });
    const feeds = {
      image: new ort.Tensor('float32', image, [1, 3, 512, 512]),
      mask: new ort.Tensor('float32', mask, [1, 1, 512, 512]),
    };
    const out = await session.run(feeds);
    const t = out.output || out[session.outputNames[0]];
    const data = new Float32Array(await (t.getData ? t.getData() : t.data)); // copia propia (no la memoria de WASM)
    for (const k in out) if (out[k].dispose) out[k].dispose();
    postMessage({ id, done: true, output: data, ep }, [data.buffer]);
  } catch (err) {
    postMessage({ id, error: String(err && err.message || err) });
  }
};
