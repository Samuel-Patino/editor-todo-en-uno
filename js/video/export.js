// Exportación de video con WebCodecs (Mediabunny): decodificación exacta fotograma a fotograma,
// composición en GPU y codificación a la máxima calidad. Recorte simple = copia sin recomprimir.
import * as MB from '../../vendor/mediabunny.min.mjs';
import { GLRenderer, isAdjIdentity } from '../core/gl.js';
import { drawObj } from '../core/overlay.js';
import { canvas } from '../core/ui.js';
import { layout, activeLayers, drawFrame, clipDur, outputSize } from './compose.js';
import { renderMix } from './audio.js';

export function canExport() { return typeof VideoEncoder !== 'undefined'; }

/** ¿El proyecto es sólo un clip de video recortado, sin ningún otro cambio? */
export function isPlainTrim(proj) {
  if (proj.clips.length !== 1 || proj.overlays.length || proj.pips.length || proj.audio.length) return false;
  if (proj.aspect && proj.aspect !== 'orig') return false;
  const c = proj.clips[0];
  return c.kind === 'video' && c.speed === 1 && c.curve === 'none' && !c.reverse && !c.mute && c.volume === 1 && !c.rot && !c.flipH && !c.flipV && !c.crop &&
    c.opacity === 1 && isAdjIdentity(c.adj) && c.filter.id === 'none' && !c.effect.id && !c.chroma && !c.shape && c.animIn.type === 'none' && c.animOut.type === 'none' &&
    c.voice === 'none' && !c.denoise && c.zoom === 1 && !c.offX && !c.offY && !c.removeBg && !c.tilt;
}

async function target(name, useFile) {
  if (useFile && window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Video MP4', accept: { 'video/mp4': ['.mp4'] } }] });
      const ws = await h.createWritable();
      return { t: new MB.StreamTarget(ws, { chunked: true }), file: h, ws };
    } catch (e) { if (e.name === 'AbortError') throw e; }
  }
  return { t: new MB.BufferTarget() };
}

export async function exportVideo(ed, opts, onProgress, signal) {
  const proj = ed.project, sources = ed.sources;
  const name = opts.name || 'video-editado.mp4';
  // --- 1) Recorte sin pérdida
  if (opts.allowCopy && isPlainTrim(proj)) {
    const c = proj.clips[0], src = sources.get(c.src);
    const input = new MB.Input({ source: new MB.BlobSource(src.file), formats: MB.ALL_FORMATS });
    const { t, ws } = await target(name, opts.toFile);
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: ws ? false : 'in-memory' }), target: t });
    const conv = await MB.Conversion.init({ input, output, trim: { start: c.in, end: c.out } });
    conv.onProgress = (p) => onProgress(p, 'Copiando sin recomprimir…');
    if (signal) signal.onabort = () => conv.cancel();
    await conv.execute();
    if (ws) { try { await ws.close(); } catch { /* ya cerrado */ } }
    return ws ? null : new Blob([t.buffer], { type: 'video/mp4' });
  }

  // --- 2) Render completo
  const lay = layout(proj);
  const total = lay.total;
  const fps = opts.fps;
  const [W, H] = outputSize(proj, sources, opts.longSide);
  const r = new GLRenderer();
  r.resize(W, H);
  const comp = canvas(W, H), cx = comp.getContext('2d');

  const vcodec = await MB.getFirstEncodableVideoCodec(opts.codecs || ['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H });
  if (!vcodec) throw new Error(`Este navegador no puede codificar video de ${W}×${H}. Prueba una resolución menor.`);
  const bitrate = Math.round(Math.min(160e6, Math.max(6e6, W * H * fps * (opts.quality === 'max' ? 0.4 : opts.quality === 'high' ? 0.2 : 0.1))));
  const { t, ws } = await target(name, opts.toFile);
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: ws ? false : 'in-memory' }), target: t });
  const vsrc = new MB.CanvasSource(comp, { codec: vcodec, bitrate, keyFrameInterval: 2, latencyMode: 'quality', bitrateMode: 'variable' });
  output.addVideoTrack(vsrc, { frameRate: fps });

  // audio
  onProgress(0, 'Mezclando audio…');
  const items = audioItems(proj, sources, lay);
  let asrc = null, mix = null;
  if (items.length) {
    mix = await renderMix(items, total, 48000);
    // AAC/Opus a la mayor tasa de bits que admita el dispositivo
    let chosen = null;
    // AAC primero (máxima compatibilidad: iPhone, WhatsApp, redes); Opus como alternativa
    outer: for (const codec of ['aac', 'opus']) {
      for (const br of [320e3, 256e3, 192e3, 160e3, 128e3]) {
        if (await MB.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: 48000, bitrate: br })) { chosen = { codec, bitrate: br }; break outer; }
      }
    }
    if (chosen) { asrc = new MB.AudioBufferSource(chosen); output.addAudioTrack(asrc); }
  }
  await output.start();
  if (asrc && mix) await asrc.add(mix);

  // decodificadores por capa (fotogramas exactos)
  const nFrames = Math.max(1, Math.round(total * fps));
  const plans = new Map(); // layer.id → {times:[], it}
  const frameItems = [];
  for (let i = 0; i < nFrames; i++) {
    const tt = i / fps;
    const items2 = activeLayers(proj, tt, lay);
    frameItems.push(items2);
    for (const it of items2) {
      if (it.layer.kind !== 'video') continue;
      let p = plans.get(it.layer.id);
      if (!p) { p = { times: [], layer: it.layer }; plans.set(it.layer.id, p); }
      p.times.push(Math.max(0, it.srcT));
    }
  }
  const inputs = new Map();
  for (const p of plans.values()) {
    const src = sources.get(p.layer.src);
    let inp = inputs.get(src.id);
    if (!inp) { inp = new MB.Input({ source: new MB.BlobSource(src.file), formats: MB.ALL_FORMATS }); inputs.set(src.id, inp); }
    const track = await inp.getPrimaryVideoTrack();
    const sink = new MB.CanvasSink(track, { poolSize: 3 });
    p.iter = sink.canvasesAtTimestamps(p.times)[Symbol.asyncIterator]();
    p.last = null;
  }
  // segmentación para "quitar fondo"
  let segFn = null;
  if ([...proj.clips, ...proj.pips].some((c) => c.removeBg)) { const { videoSegmenter } = await import('../core/ai.js'); segFn = await videoSegmenter(); }
  // imágenes de fondo / clips de imagen
  if (proj.bg?.type === 'image' && proj.bg.img) { const tx = r.upload('bgimg', proj.bg.img); proj.bg.tex = tx; proj.bg.w = tx.w; proj.bg.h = tx.h; }

  const t0 = performance.now();
  for (let i = 0; i < nFrames; i++) {
    if (signal?.aborted) { await output.cancel(); throw new DOMException('Cancelado', 'AbortError'); }
    const tt = i / fps;
    const items2 = frameItems[i];
    const tex = new Map();
    for (const it of items2) {
      const L = it.layer;
      let srcEl = null;
      if (L.kind === 'video') {
        const p = plans.get(L.id);
        const n = await p.iter.next();
        if (!n.done && n.value) p.last = n.value.canvas;
        srcEl = p.last;
      } else srcEl = sources.get(L.src).el;
      if (!srcEl) continue;
      const key = 'L' + L.id;
      tex.set(it, r.upload(key, srcEl, { mips: true }));
      if (L.removeBg && segFn) {
        const m = await segFn(srcEl, tt * 1000 + (it.kind === 'pip' ? 0.5 : 0));
        r.uploadMask('M' + L.id, m.w, m.h, m.data);
        it.maskKey = 'M' + L.id;
      }
    }
    r.resize(W, H);
    drawFrame(r, proj, items2, (it) => tex.get(it) || null, W, H);
    cx.clearRect(0, 0, W, H);
    cx.drawImage(r.canvas, 0, 0);
    for (const o of proj.overlays) drawObj(cx, o, W, H, tt);
    await vsrc.add(tt, 1 / fps);
    if (i % 5 === 0) {
      const el = (performance.now() - t0) / 1000, eta = (el / (i + 1)) * (nFrames - i - 1);
      onProgress((i + 1) / nFrames, `Renderizando ${i + 1}/${nFrames} · quedan ~${Math.ceil(eta)} s`);
    }
  }
  onProgress(1, 'Finalizando archivo…');
  await output.finalize();
  for (const p of plans.values()) { try { await p.iter.return?.(); } catch { /* */ } }
  r.gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (ws) { try { await ws.close(); } catch { /* ya cerrado */ } }
  return ws ? null : new Blob([t.buffer], { type: 'video/mp4' });
}

/** Lista de pistas de audio para la mezcla */
export function audioItems(proj, sources, lay = layout(proj)) {
  const items = [];
  proj.clips.forEach((c, i) => {
    const src = sources.get(c.src);
    if (c.kind !== 'video' || c.mute || !c.volume || src.hasAudio === false) return;
    const at = lay.starts[i];
    const it = { file: src.file, at, offset: c.reverse ? c.in : c.in, dur: c.out - c.in, rate: c.speed, gain: c.volume, fx: c.voice, denoise: c.denoise, reverse: c.reverse };
    // fundidos cruzados en transiciones
    const prev = proj.clips[i - 1];
    if (prev && prev.trans.type !== 'none') it.fadeIn = Math.min(prev.trans.dur, clipDur(c) / 2);
    if (c.trans.type !== 'none' && i < proj.clips.length - 1) it.fadeOut = Math.min(c.trans.dur, clipDur(c) / 2);
    if (c.animIn.type === 'fade') it.fadeIn = Math.max(it.fadeIn || 0, c.animIn.dur);
    if (c.animOut.type === 'fade') it.fadeOut = Math.max(it.fadeOut || 0, c.animOut.dur);
    items.push(it);
  });
  for (const p of proj.pips) {
    const src = sources.get(p.src);
    if (p.kind !== 'video' || p.mute || !p.volume || src.hasAudio === false) continue;
    items.push({ file: src.file, at: p.start, offset: p.in, dur: p.out - p.in, rate: p.speed, gain: p.volume, fx: p.voice, denoise: p.denoise });
  }
  for (const a of proj.audio) {
    const src = sources.get(a.src);
    items.push({ file: src.file, at: a.start, offset: a.in, dur: a.out - a.in, rate: 1, gain: a.volume, fadeIn: a.fadeIn, fadeOut: a.fadeOut, fx: a.voice, denoise: a.denoise });
  }
  return items;
}

/** Información de un archivo de video (fps, audio, tamaño) */
export async function probe(file) {
  try {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    const at = await input.getPrimaryAudioTrack();
    let fps = 30;
    if (vt) { const st = await vt.computePacketStats(60); fps = st.averagePacketRate || 30; }
    return { fps, hasAudio: !!at, codec: vt?.codec, w: vt?.displayWidth, h: vt?.displayHeight, duration: await input.computeDuration() };
  } catch (e) { console.warn('probe', e); return null; }
}
