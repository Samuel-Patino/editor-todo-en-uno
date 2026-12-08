// Worker de LaMa (borrado de objetos) con ONNX Runtime Web: WebGPU si existe, si no WASM.
// Todo se ejecuta en el dispositivo; la foto nunca sale del teléfono.
import * as ort from '../../vendor/ort/ort.webgpu.min.mjs';

const BASE = new URL('../../vendor/', import.meta.url).href;
const MODEL = BASE + 'lama/lama_int4_int8_r4.onnx';
ort.env.wasm.wasmPaths = BASE + 'ort/';
ort.env.wasm.numThreads = 1; // GitHub Pages no permite aislamiento entre orígenes (sin hilos)

let session = null, ep = null, loading = null;

/** descarga con progreso; usa la caché para que sólo se baje una vez */
async function fetchCached(url, onp) {
  let cache = null;
  try { cache = await caches.open('eto-models'); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch { /* sin Cache API */ }
  const r = await fetch(url);
  if (!r.ok) throw new Error('No se pudo descargar la IA de borrado (' + r.status + ')');
  const total = +r.headers.get('content-length') || 0;
  const reader = r.body.getReader(), chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; if (total) onp(got / total); }
  const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
  try { cache && await cache.put(url, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } })); } catch { /* */ }
  return buf;
}

async function load() {
  if (session) return;
  if (!loading) loading = (async () => {
    const model = await fetchCached(MODEL, (p) => postMessage({ progress: p, stage: 'download' }));
    postMessage({ stage: 'init' });
    const opts = (eps) => ({ executionProviders: eps, graphOptimizationLevel: 'all', extra: { session: { disable_quant_qdq: '1' } } });
    if (self.navigator && navigator.gpu) {
      try { session = await ort.InferenceSession.create(model, opts(['webgpu'])); ep = 'webgpu'; return; } catch (e) { console.warn('LaMa WebGPU no disponible, uso WASM', e); }
    }
    session = await ort.InferenceSession.create(model, opts(['wasm'])); ep = 'wasm';
  })().catch((e) => { loading = null; throw e; });
  await loading;
}

onmessage = async (e) => {
  const { id, image, mask } = e.data;
  if (e.data.type === 'preload') { load().catch(() => {}); return; }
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
    postMessage({ id, done: true, output: data, ep }, [data.buffer]);
  } catch (err) {
    postMessage({ id, error: String(err && err.message || err) });
  }
};
