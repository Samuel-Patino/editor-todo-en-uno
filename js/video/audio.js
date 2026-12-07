// Audio: mezcla final (OfflineAudioContext), efectos de voz, reducción de ruido, SFX generados, grabación.

export const VOICE_FX = [
  { id: 'none', label: 'Ninguno' }, { id: 'robot', label: 'Robot' }, { id: 'echo', label: 'Eco' }, { id: 'radio', label: 'Radio' },
  { id: 'phone', label: 'Teléfono' }, { id: 'megaphone', label: 'Megáfono' }, { id: 'cave', label: 'Cueva' }, { id: 'hall', label: 'Sala' },
];

function impulse(ctx, secs, decay) {
  const len = Math.round(ctx.sampleRate * secs), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
  return b;
}
function shaper(ctx, k) {
  const ws = ctx.createWaveShaper(), n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / n) * 2 - 1; curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
  ws.curve = curve; return ws;
}
/** Crea la cadena de efectos: devuelve {input, output} */
export function voiceChain(ctx, fx = 'none', denoise = false) {
  const input = ctx.createGain(), output = ctx.createGain();
  let node = input;
  const link = (n) => { node.connect(n); node = n; return n; };
  if (denoise) {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 90; link(hp);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 9000; link(lp);
    const notch = ctx.createBiquadFilter(); notch.type = 'peaking'; notch.frequency.value = 4000; notch.gain.value = -3; link(notch);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -28; comp.ratio.value = 3; link(comp);
  }
  if (fx === 'robot') {
    const ring = ctx.createGain(); ring.gain.value = 0; const osc = ctx.createOscillator(); osc.frequency.value = 55; osc.connect(ring.gain); osc.start();
    link(ring); const g = ctx.createGain(); g.gain.value = 1.6; link(g);
  } else if (fx === 'echo') {
    const dry = ctx.createGain(), d = ctx.createDelay(2), fb = ctx.createGain(), mix = ctx.createGain();
    d.delayTime.value = 0.28; fb.gain.value = 0.42;
    node.connect(dry); node.connect(d); d.connect(fb); fb.connect(d); d.connect(mix); dry.connect(mix); node = mix;
  } else if (fx === 'radio' || fx === 'phone' || fx === 'megaphone') {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = fx === 'phone' ? 400 : 550; link(hp);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = fx === 'phone' ? 3200 : 3800; link(lp);
    link(shaper(ctx, fx === 'megaphone' ? 25 : 6));
    const g = ctx.createGain(); g.gain.value = 0.8; link(g);
  } else if (fx === 'cave' || fx === 'hall') {
    const dry = ctx.createGain(), conv = ctx.createConvolver(), wet = ctx.createGain(), mix = ctx.createGain();
    conv.buffer = impulse(ctx, fx === 'cave' ? 3.5 : 1.8, fx === 'cave' ? 2 : 3);
    wet.gain.value = fx === 'cave' ? 0.7 : 0.45; dry.gain.value = 0.8;
    node.connect(dry); node.connect(conv); conv.connect(wet); wet.connect(mix); dry.connect(mix); node = mix;
  }
  node.connect(output);
  return { input, output };
}

const decoded = new WeakMap();
/** Decodifica el audio completo de un archivo (o null si no tiene audio) */
export async function decodeFileAudio(file) {
  if (decoded.has(file)) return decoded.get(file);
  const p = (async () => {
    try {
      const ab = await file.arrayBuffer();
      const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, 1, 48000);
      return await ctx.decodeAudioData(ab);
    } catch { return null; }
  })();
  decoded.set(file, p);
  return p;
}
function reversed(ctx, buf) {
  const r = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) { const s = buf.getChannelData(c), d = r.getChannelData(c); for (let i = 0, n = s.length; i < n; i++) d[i] = s[n - 1 - i]; }
  return r;
}

/**
 * Mezcla todo el audio del proyecto.
 * items: [{file, at (seg. en la línea de tiempo), offset (seg. en la fuente), dur (seg. en la fuente), rate, gain, fadeIn, fadeOut, fx, denoise, reverse, gainEnv:[[t,g]...]}]
 */
export async function renderMix(items, total, sampleRate = 48000, onProgress) {
  const len = Math.max(1, Math.ceil(total * sampleRate));
  const ctx = new OfflineAudioContext(2, len, sampleRate);
  let k = 0;
  for (const it of items) {
    onProgress && onProgress(k++ / items.length);
    let buf = await decodeFileAudio(it.file);
    if (!buf || it.gain <= 0) continue;
    if (it.reverse) buf = reversed(ctx, buf);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = it.rate || 1;
    const chain = voiceChain(ctx, it.fx, it.denoise);
    const g = ctx.createGain();
    const out = (it.dur) / (it.rate || 1);
    const t0 = it.at, t1 = it.at + out;
    g.gain.setValueAtTime(it.fadeIn ? 0 : it.gain, t0);
    if (it.fadeIn) g.gain.linearRampToValueAtTime(it.gain, t0 + Math.min(it.fadeIn, out / 2));
    if (it.fadeOut) { g.gain.setValueAtTime(it.gain, Math.max(t0, t1 - it.fadeOut)); g.gain.linearRampToValueAtTime(0, t1); }
    if (it.gainEnv) for (const [t, v] of it.gainEnv) g.gain.linearRampToValueAtTime(v * it.gain, t);
    src.connect(chain.input); chain.output.connect(g); g.connect(ctx.destination);
    const off = it.reverse ? Math.max(0, buf.duration - it.offset - it.dur) : it.offset;
    src.start(Math.max(0, t0), off, it.dur);
  }
  return ctx.startRendering();
}

/** AudioBuffer → WAV (PCM 16 bits) */
export function toWav(buf) {
  const ch = buf.numberOfChannels, n = buf.length, sr = buf.sampleRate;
  const dv = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, ch, true); dv.setUint32(24, sr, true); dv.setUint32(28, sr * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, n * ch * 2, true);
  const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, data[c][i])); dv.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return new Blob([dv.buffer], { type: 'audio/wav' });
}

// ---------- Efectos de sonido sintetizados (sin archivos externos)
export const SFX = [
  { id: 'whoosh', label: '💨 Whoosh', dur: 0.8 }, { id: 'pop', label: '🫧 Pop', dur: 0.25 }, { id: 'ding', label: '🔔 Ding', dur: 1.4 },
  { id: 'click', label: '🖱 Clic', dur: 0.08 }, { id: 'boom', label: '💥 Boom', dur: 1.6 }, { id: 'laser', label: '⚡ Láser', dur: 0.5 },
  { id: 'applause', label: '👏 Aplausos', dur: 2.5 }, { id: 'rise', label: '📈 Subida', dur: 2 }, { id: 'glitch', label: '📺 Glitch', dur: 0.6 }, { id: 'cash', label: '💰 Caja', dur: 0.9 },
];
export async function makeSfx(id) {
  const meta = SFX.find((s) => s.id === id), sr = 48000;
  const ctx = new OfflineAudioContext(2, Math.ceil(meta.dur * sr), sr);
  const out = ctx.createGain(); out.connect(ctx.destination);
  const noise = (d) => { const b = ctx.createBuffer(1, Math.ceil(d * sr), sr), x = b.getChannelData(0); for (let i = 0; i < x.length; i++) x[i] = Math.random() * 2 - 1; const s = ctx.createBufferSource(); s.buffer = b; return s; };
  const env = (g, a, d, peak = 1, t = 0) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.001, t + a + d); };
  const osc = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; };
  if (id === 'whoosh') { const n = noise(0.8), f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(300, 0); f.frequency.exponentialRampToValueAtTime(4000, 0.4); f.frequency.exponentialRampToValueAtTime(600, 0.8); const g = ctx.createGain(); env(g, 0.3, 0.5, 0.9); n.connect(f).connect(g).connect(out); n.start(); }
  if (id === 'pop') { const o = osc('sine', 600), g = ctx.createGain(); o.frequency.exponentialRampToValueAtTime(120, 0.15); env(g, 0.005, 0.2); o.connect(g).connect(out); o.start(); }
  if (id === 'ding') for (const [f, a] of [[1318, 0.6], [2637, 0.25], [3951, 0.1]]) { const o = osc('sine', f), g = ctx.createGain(); env(g, 0.005, 1.35, a); o.connect(g).connect(out); o.start(); }
  if (id === 'click') { const n = noise(0.05), g = ctx.createGain(); env(g, 0.001, 0.04, 0.8); const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2000; n.connect(f).connect(g).connect(out); n.start(); }
  if (id === 'boom') { const o = osc('sine', 90), g = ctx.createGain(); o.frequency.exponentialRampToValueAtTime(30, 1.2); env(g, 0.01, 1.5, 1); o.connect(g).connect(out); o.start(); const n = noise(0.6), g2 = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400; env(g2, 0.005, 0.5, 0.7); n.connect(f).connect(g2).connect(out); n.start(); }
  if (id === 'laser') { const o = osc('sawtooth', 1800), g = ctx.createGain(); o.frequency.exponentialRampToValueAtTime(100, 0.45); env(g, 0.005, 0.45, 0.35); o.connect(g).connect(out); o.start(); }
  if (id === 'applause') for (let i = 0; i < 70; i++) { const t = Math.random() * 2.2, n = noise(0.06), g = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200 + Math.random() * 1500; env(g, 0.002, 0.05, 0.3 + Math.random() * 0.3, t); n.connect(f).connect(g).connect(out); n.start(t); }
  if (id === 'rise') { const n = noise(2), f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 6; f.frequency.setValueAtTime(200, 0); f.frequency.exponentialRampToValueAtTime(6000, 2); const g = ctx.createGain(); g.gain.setValueAtTime(0.05, 0); g.gain.linearRampToValueAtTime(0.9, 1.95); g.gain.linearRampToValueAtTime(0, 2); n.connect(f).connect(g).connect(out); n.start(); }
  if (id === 'glitch') for (let i = 0; i < 8; i++) { const t = i * 0.07, o = osc('square', 100 + Math.random() * 1200), g = ctx.createGain(); env(g, 0.002, 0.05, 0.25, t); o.connect(g).connect(out); o.start(t); o.stop(t + 0.07); }
  if (id === 'cash') { for (const [f, t] of [[2093, 0], [2637, 0.08]]) { const o = osc('triangle', f), g = ctx.createGain(); env(g, 0.003, 0.7, 0.5, t); o.connect(g).connect(out); o.start(t); } const n = noise(0.1), g = ctx.createGain(); env(g, 0.001, 0.08, 0.5); n.connect(g).connect(out); n.start(); }
  const buf = await ctx.startRendering();
  return new File([toWav(buf)], `${meta.label.replace(/[^\p{L}\d ]/gu, '').trim()}.wav`, { type: 'audio/wav' });
}

/** Graba la voz con el micrófono. Devuelve {stop(): Promise<File>} */
export async function recordVoice() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 256000 } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(250);
  const t0 = performance.now();
  return {
    elapsed: () => (performance.now() - t0) / 1000,
    stop: () => new Promise((res) => {
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); const b = new Blob(chunks, { type: rec.mimeType }); res(new File([b], `voz.${/mp4/.test(rec.mimeType) ? 'm4a' : 'webm'}`, { type: rec.mimeType })); };
      rec.stop();
    }),
  };
}
