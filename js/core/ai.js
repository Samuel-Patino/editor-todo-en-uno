// IA en el dispositivo (MediaPipe). Nada se sube a ningún servidor.
// Los modelos se descargan la primera vez y quedan en caché para uso sin conexión.
import { scaledCanvas, canvas } from './ui.js';

const WASM = new URL('../../vendor/mediapipe/wasm', import.meta.url).href;
const MODELS = {
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  multiclass: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
  selfie: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
  magic: 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite',
};
let visionP, fileset;
async function vision() {
  if (!visionP) visionP = import('../../vendor/mediapipe/vision_bundle.mjs');
  const v = await visionP;
  if (!fileset) fileset = await v.FilesetResolver.forVisionTasks(WASM);
  return v;
}
async function create(Cls, opts, { preferCPU = false } = {}) {
  if (preferCPU) return Cls.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'CPU' } });
  try { return await Cls.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'GPU' } }); }
  catch { return await Cls.createFromOptions(fileset, { ...opts, baseOptions: { ...opts.baseOptions, delegate: 'CPU' } }); }
}
const cache = {};
const IS_IOS_AI = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));

/**
 * Detecta caras → [{pts:[[x,y]...] en px de la imagen dada, box}].
 * El detector de MediaPipe está pensado para selfies (caras grandes); para encontrar caras pequeñas o
 * lejanas se analiza también la foto por zonas solapadas y se combinan los resultados.
 */
export async function detectFaces(img) {
  const v = await vision();
  cache.face ||= await create(v.FaceLandmarker, { baseOptions: { modelAssetPath: MODELS.face }, runningMode: 'IMAGE', numFaces: 8, minFaceDetectionConfidence: 0.3, minFacePresenceConfidence: 0.3, minTrackingConfidence: 0.3, outputFaceBlendshapes: false });
  const W = img.width, H = img.height;
  const found = [];
  const run = (sx, sy, sw, sh) => {
    const c = document.createElement('canvas');
    const k = Math.min(1, 1024 / Math.max(sw, sh));
    c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const res = cache.face.detect(c);
    c.width = c.height = 0;
    for (const lm of res.faceLandmarks || []) {
      const pts = lm.map((p) => [sx + p.x * sw, sy + p.y * sh]);
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const [px, py] of pts) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
      const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      // descartar duplicados (misma cara vista desde dos zonas)
      const dup = found.find((f) => Math.hypot(f.box.x + f.box.w / 2 - (box.x + box.w / 2), f.box.y + f.box.h / 2 - (box.y + box.h / 2)) < Math.max(f.box.w, box.w) * 0.5);
      if (dup) { if (box.w > dup.box.w * 1.05 && box.w < dup.box.w * 1.6) Object.assign(dup, { pts, box }); continue; }
      found.push({ pts, box });
    }
  };
  run(0, 0, W, H);
  // zonas: 2×2 y 3×3 con solape
  for (const n of [2, 3]) {
    if (found.length && n === 3) break;
    const tw = (W / n) * 1.5, th = (H / n) * 1.5;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const cx = (W * (i + 0.5)) / n, cy = (H * (j + 0.5)) / n;
      const sx = Math.max(0, Math.min(W - tw, cx - tw / 2)), sy = Math.max(0, Math.min(H - th, cy - th / 2));
      run(sx, sy, Math.min(tw, W), Math.min(th, H));
    }
  }
  return found;
}

/**
 * Segmentación de persona por clases: devuelve {w,h, person, hair, bodySkin, faceSkin, clothes} (Float32Array 0..1)
 * en la resolución reducida usada (máx 1024).
 */
export async function segmentPerson(img) {
  const v = await vision();
  cache.multi ||= await create(v.ImageSegmenter, { baseOptions: { modelAssetPath: MODELS.multiclass }, runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false });
  const small = scaledCanvas(img, 1024);
  return new Promise((resolve) => {
    cache.multi.segment(small, (r) => {
      const m = r.confidenceMasks;
      const get = (i) => m[i].getAsFloat32Array().slice();
      const w = m[0].width, h = m[0].height;
      const bg = get(0);
      const person = new Float32Array(bg.length);
      for (let i = 0; i < bg.length; i++) person[i] = 1 - bg[i];
      resolve({ w, h, person, hair: get(1), bodySkin: get(2), faceSkin: get(3), clothes: get(4) });
    });
  });
}

/** Segmentación rápida para video (personas) — reutiliza el modelo en modo VIDEO */
export async function videoSegmenter() {
  const v = await vision();
  cache.vseg ||= await create(v.ImageSegmenter, { baseOptions: { modelAssetPath: MODELS.selfie }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
  const seg = cache.vseg;
  let lastTs = 0;
  return (frame, tsMs) => new Promise((resolve) => {
    lastTs = Math.max(lastTs + 1, Math.round(tsMs));
    seg.segmentForVideo(frame, lastTs, (r) => {
      const m = r.confidenceMasks[0];
      const f = m.getAsFloat32Array();
      const u8 = new Uint8Array(f.length);
      for (let i = 0; i < f.length; i++) u8[i] = Math.round(Math.min(1, Math.max(0, (f[i] - 0.15) / 0.7)) * 255);
      resolve({ w: m.width, h: m.height, data: u8 });
    });
  });
}

/** Toque mágico: segmenta el objeto bajo el punto (x,y normalizados) */
export async function magicSelect(img, x, y) {
  const v = await vision();
  cache.magic ||= await create(v.InteractiveSegmenter, { baseOptions: { modelAssetPath: MODELS.magic }, outputConfidenceMasks: true, outputCategoryMask: false }, { preferCPU: IS_IOS_AI });
  const small = scaledCanvas(img, 1024);
  return new Promise((resolve) => {
    cache.magic.segment(small, { keypoint: { x, y } }, (r) => {
      // según el dispositivo/delegado la máscara llega como primer plano o como fondo:
      // se decide mirando el valor alrededor del punto tocado (ahí siempre debe ser primer plano)
      const m = r.confidenceMasks[r.confidenceMasks.length > 1 ? 1 : 0];
      const f = m.getAsFloat32Array(), W = m.width, H = m.height;
      const px = Math.min(W - 1, Math.max(0, Math.round(x * W))), py = Math.min(H - 1, Math.max(0, Math.round(y * H)));
      let acc = 0, n = 0;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = px + dx, yy = py + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H) { acc += f[yy * W + xx]; n++; } }
      const invert = acc / n < 0.5;
      const out = new Float32Array(f.length);
      for (let i = 0; i < f.length; i++) out[i] = invert ? 1 - f[i] : f[i];
      resolve({ w: W, h: H, data: out });
    });
  });
}

/** Convierte una máscara float (w,h) en un canvas alfa a tamaño W x H con suavizado */
export function maskToCanvas(mask, W, H, { threshold = 0.5, soft = 0.15, dilate = 0 } = {}) {
  const small = canvas(mask.w, mask.h);
  const sx = small.getContext('2d');
  const id = sx.createImageData(mask.w, mask.h);
  const data = mask.data || mask;
  for (let i = 0; i < data.length; i++) {
    let a = (data[i] - (threshold - soft)) / (2 * soft || 1e-6);
    a = Math.max(0, Math.min(1, a));
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = 255;
    id.data[i * 4 + 3] = Math.round(a * 255);
  }
  sx.putImageData(id, 0, 0);
  const out = canvas(W, H);
  const ox = out.getContext('2d');
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(small, 0, 0, W, H);
  if (dilate > 0) {
    // engrosar: dibujar desplazado en círculo
    const tmp = canvas(W, H); const tx = tmp.getContext('2d');
    for (let a = 0; a < 16; a++) { const an = (a / 16) * Math.PI * 2; tx.drawImage(out, Math.cos(an) * dilate, Math.sin(an) * dilate); }
    tx.drawImage(out, 0, 0);
    return tmp;
  }
  return out;
}

export function aiAvailable() { return typeof WebAssembly === 'object'; }

// Índices de la malla facial de MediaPipe (478 puntos)
export const FACE = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  lipsOuter: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146],
  lipsInner: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95],
  eyeL: [33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], // ojo a la izquierda de la imagen
  eyeR: [263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249],
  browL: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  browR: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
  irisL: 468, irisR: 473,
};
