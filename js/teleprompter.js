// Teleprompter: lee tu guion mientras te grabas con la cámara.
import { h, toast, slider, saveBlob, choose } from './core/ui.js';
import { icon } from './core/icons.js';

const KEY = 'eto.prompter';
export class Teleprompter {
  constructor(root, { onExit }) {
    this.root = root; this.onExit = onExit;
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    this.cfg = { text: saved.text || 'Escribe aquí tu guion.\n\nEl texto se desplazará mientras grabas, a la velocidad que elijas.', speed: saved.speed || 40, size: saved.size || 34, mirror: false, facing: 'user' };
    this.ta = h('textarea', { style: { width: '100%', minHeight: '40vh', background: 'var(--bg3)', border: '1px solid var(--line)', borderRadius: '12px', padding: '12px', fontSize: '16px' } });
    this.ta.value = this.cfg.text;
    root.append(h('div', { class: 'topbar' }, h('button', { class: 'tb-btn', onclick: () => this.exit() }, icon('back')), h('b', {}, 'Teleprompter'), h('div', { class: 'grow' })),
      h('div', { style: { flex: 1, overflowY: 'auto', padding: '12px' } }, this.ta,
        slider({ label: 'Velocidad', min: 5, max: 150, value: this.cfg.speed, def: 40, onInput: (v) => { this.cfg.speed = v; } }),
        slider({ label: 'Tamaño letra', min: 18, max: 72, value: this.cfg.size, def: 34, onInput: (v) => { this.cfg.size = v; } }),
        h('label', { class: 'row', style: { margin: '8px 0' } }, h('input', { type: 'checkbox', onchange: (e) => { this.cfg.mirror = e.target.checked; } }), 'Texto en espejo (para cristal de teleprompter)'),
        h('div', { class: 'row', style: { marginTop: '10px' } },
          h('button', { class: 'btn pri', onclick: () => this.start('user') }, '🤳 Grabar (cámara frontal)'),
          h('button', { class: 'btn', onclick: () => this.start('environment') }, '📷 Cámara trasera'),
          h('button', { class: 'btn', onclick: () => this.start(null) }, '📖 Sólo leer'))));
  }
  async start(facing) {
    this.cfg.text = this.ta.value;
    localStorage.setItem(KEY, JSON.stringify({ text: this.cfg.text, speed: this.cfg.speed, size: this.cfg.size }));
    let stream = null;
    if (facing) {
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: { echoCancellation: true } }); }
      catch (e) { return toast('No se pudo abrir la cámara: ' + e.message, 4000); }
    }
    const video = h('video', { autoplay: true, muted: true, playsinline: true, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: facing === 'user' ? 'scaleX(-1)' : '' } });
    if (stream) video.srcObject = stream;
    const txt = h('div', { style: { position: 'absolute', left: '6%', right: '6%', top: '100%', fontSize: this.cfg.size + 'px', lineHeight: 1.35, fontWeight: 700, whiteSpace: 'pre-wrap', textAlign: 'center', textShadow: '0 2px 6px #000', transform: this.cfg.mirror ? 'scaleX(-1)' : '' } }, this.cfg.text);
    const box = h('div', { style: { position: 'absolute', left: 0, right: 0, top: 0, height: '42%', overflow: 'hidden', background: stream ? 'linear-gradient(rgba(0,0,0,.65),rgba(0,0,0,.25))' : '#000' } }, txt);
    const recBtn = h('button', { style: { width: '72px', height: '72px', borderRadius: '50%', border: '5px solid #fff', background: '#ff3b30' } });
    const timer = h('div', { style: { color: '#fff', fontVariantNumeric: 'tabular-nums' } }, '');
    const close = h('button', { class: 'tb-btn', style: { position: 'absolute', top: 'calc(env(safe-area-inset-top) + 8px)', right: '8px', background: 'rgba(0,0,0,.5)' } }, icon('close'));
    const ctr = h('div', { style: { position: 'absolute', left: 0, right: 0, bottom: 'calc(env(safe-area-inset-bottom) + 24px)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' } }, timer, stream ? recBtn : h('button', { class: 'btn pri' }, '▶ Iniciar / pausar'));
    const ov = h('div', { style: { position: 'fixed', inset: 0, background: '#000', zIndex: 700 } }, video, box, close, ctr);
    document.body.append(ov);
    let y = 0, last = performance.now(), running = !stream, raf, rec = null, chunks = [], t0 = 0;
    const loop = (now) => {
      const dt = (now - last) / 1000; last = now;
      if (running) { y += dt * this.cfg.speed; txt.style.top = `calc(100% - ${y}px)`; }
      if (rec) timer.textContent = `● ${Math.floor((now - t0) / 1000)} s`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    box.addEventListener('click', () => { running = !running; });
    if (!stream) ctr.lastChild.onclick = () => { running = !running; };
    const stopAll = () => { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); ov.remove(); };
    close.onclick = () => { if (rec) rec.stop(); else stopAll(); };
    recBtn.onclick = () => {
      if (!rec) {
        const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
        rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16e6, audioBitsPerSecond: 256e3 });
        chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.onstop = async () => {
          const blob = new Blob(chunks, { type: rec.mimeType }); rec = null; stopAll();
          const ext = /mp4/.test(blob.type) ? 'mp4' : 'webm';
          const file = new File([blob], `teleprompter.${ext}`, { type: blob.type });
          const r = await choose('Grabación lista', [{ id: 'edit', label: 'Abrir en el editor de video' }, { id: 'save', label: 'Guardar' }]);
          if (r === 'save') saveBlob(blob, file.name);
          if (r === 'edit') { const { VideoEditor } = await import('./video/editor.js'); this.root.innerHTML = ''; const ed = new VideoEditor(this.root, { onExit: this.onExit }); ed.addFiles([file]); }
        };
        rec.start(500); t0 = performance.now(); running = true; y = 0; recBtn.style.borderRadius = '18px'; recBtn.style.transform = 'scale(.8)';
      } else rec.stop();
    };
  }
  exit() { this.onExit(); }
}
