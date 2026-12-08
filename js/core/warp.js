// Deformación suave (licuar / remodelar cara) mediante un campo de desplazamiento.
// El campo se evalúa en la GPU a resolución completa, así que no hay pérdida por re-muestreo repetido.

export class DispField {
  constructor(imgW, imgH, maxSide = 512) {
    const s = maxSide / Math.max(imgW, imgH);
    this.w = Math.max(8, Math.round(imgW * s)); this.h = Math.max(8, Math.round(imgH * s));
    this.W = imgW; this.H = imgH;
    this.data = new Float32Array(this.w * this.h * 2);
  }
  clear() { this.data.fill(0); }
  isZero() { for (let i = 0; i < this.data.length; i++) if (Math.abs(this.data[i]) > 1e-6) return false; return true; }
  add(other) { for (let i = 0; i < this.data.length; i++) this.data[i] += other.data[i]; }
  copyFrom(o) { this.data.set(o.data); }
  clone() { const f = new DispField(1, 1, 8); Object.assign(f, { w: this.w, h: this.h, W: this.W, H: this.H, data: this.data.slice() }); return f; }
  /**
   * Aplica una operación local. Coordenadas en px de la imagen.
   * op: {type:'T'|'S'|'A'|'R', c:[x,y], r, v:[dx,dy], s, sa, sp, ang, axis}
   * Semántica: el contenido en c se mueve/escala/rota; el campo guarda el desplazamiento de lectura.
   */
  apply(op) {
    const { w, h, W, H, data } = this;
    const gx = W / w, gy = H / h;
    const [cx, cy] = op.c, r = op.r, ry = op.ry || r;
    const x0 = Math.max(0, Math.floor((cx - r) / gx)), x1 = Math.min(w - 1, Math.ceil((cx + r) / gx));
    const y0 = Math.max(0, Math.floor((cy - ry) / gy)), y1 = Math.min(h - 1, Math.ceil((cy + ry) / gy));
    const ax = op.axis ? Math.cos(op.axis) : 1, ay = op.axis ? Math.sin(op.axis) : 0;
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const px = (i + 0.5) * gx, py = (j + 0.5) * gy;
        const dx = px - cx, dy = py - cy;
        const q = (dx * dx) / (r * r) + (dy * dy) / (ry * ry);
        if (q >= 1) continue;
        const f = (1 - q) * (1 - q);
        let ox = 0, oy = 0;
        if (op.type === 'T') { ox = -op.v[0] * f; oy = -op.v[1] * f; }
        else if (op.type === 'S') { ox = -dx * op.s * f; oy = -dy * op.s * f; }
        else if (op.type === 'A') {
          const a = dx * ax + dy * ay, b = -dx * ay + dy * ax;
          const na = -a * (op.sa || 0) * f, nb = -b * (op.sp || 0) * f;
          ox = na * ax - nb * ay; oy = na * ay + nb * ax;
        } else if (op.type === 'R') {
          const an = -op.ang * f, co = Math.cos(an), si = Math.sin(an);
          ox = dx * co - dy * si - dx; oy = dx * si + dy * co - dy;
        }
        const k = (j * w + i) * 2;
        data[k] += ox / W; data[k + 1] += oy / H;
      }
    }
  }
}

const P = (pts, i) => pts[i];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const avg = (pts, idx) => { let x = 0, y = 0; for (const i of idx) { x += pts[i][0]; y += pts[i][1]; } return [x / idx.length, y / idx.length]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Marco local de la cara: centro, ejes (x hacia la derecha de la imagen, y hacia el mentón), escalas */
export function faceFrame(pts) {
  const eL = avg(pts, [33, 133]), eR = avg(pts, [362, 263]);
  let ex = [eR[0] - eL[0], eR[1] - eL[1]]; const el = Math.hypot(...ex); ex = [ex[0] / el, ex[1] / el];
  const ey = [-ex[1], ex[0]];
  const W = dist(P(pts, 234), P(pts, 454)), Hh = dist(P(pts, 10), P(pts, 152));
  const c = mid(P(pts, 234), P(pts, 454));
  return { ex, ey, W, H: Hh, c, eL, eR, eyeDist: el, axis: Math.atan2(ex[1], ex[0]) };
}

/** Sliders de remodelado → operaciones. v en -1..1 */
export const FACE_SLIDERS = {
  cara: [
    ['slim', 'Delgada'], ['width', 'Ancho'], ['jaw', 'Mandíbula'], ['jawline', 'Marcar mandíbula'], ['chin', 'Mentón largo'], ['chinW', 'Mentón ancho'],
    ['oval', 'Ovalada (V)'], ['upper', 'Rostro superior'], ['crown', 'Frente/coronilla'], ['middle', 'Rostro medio'], ['lower', 'Rostro inferior'],
    ['short', 'Cara corta'], ['cheek', 'Pómulos'], ['yaw', 'Ángulo izq./der.'], ['pitch', 'Ángulo arriba/abajo'], ['size', 'Tamaño cara'],
  ],
  ojos: [['eyeSize', 'Tamaño'], ['eyeW', 'Ancho'], ['eyeH', 'Altura'], ['eyeAngle', 'Ángulo'], ['eyeSpace', 'Separación'], ['eyePos', 'Posición'], ['iris', 'Iris'], ['tail', 'Cola (rabillo)'], ['inner', 'Lagrimal']],
  nariz: [['noseSize', 'Tamaño'], ['noseW', 'Ancho alas'], ['bridge', 'Puente'], ['tip', 'Punta'], ['noseLen', 'Largo'], ['nosePos', 'Posición'], ['root', 'Raíz'], ['noseLift', 'Respingada']],
  cejas: [['browH', 'Altura'], ['browAngle', 'Ángulo'], ['browThick', 'Grosor'], ['browSpace', 'Separación'], ['arch', 'Arco'], ['browLen', 'Largo']],
  boca: [['mouthSize', 'Tamaño'], ['mouthW', 'Ancho'], ['lipThick', 'Grosor labios'], ['upperLip', 'Labio superior'], ['lowerLip', 'Labio inferior'], ['smile', 'Sonrisa'], ['mouthPos', 'Posición'], ['mPeak', 'Arco de cupido']],
  expresion: [['smile', 'Sonrisa'], ['smileEyes', 'Ojos sonrientes'], ['browRaise', 'Cejas arriba'], ['pout', 'Puchero'], ['cheekLift', 'Mejillas arriba']],
  lift: [['lift', 'Lifting'], ['slim', 'Afinar'], ['oval', 'Forma V'], ['cheek', 'Pómulos'], ['jawline', 'Mandíbula'], ['neck', 'Papada']],
};

export function faceOps(pts, vals) {
  const F = faceFrame(pts);
  const ops = [];
  const { ex, ey, W, H } = F;
  const toward = (p, k, rad) => { const d = [F.c[0] - p[0], F.c[1] - p[1]]; const l = Math.hypot(...d) || 1; const along = (d[0] * ex[0] + d[1] * ex[1]); ops.push({ type: 'T', c: p, r: rad, v: [ex[0] * along * k, ex[1] * along * k] }); void l; };
  const shift = (p, vx, vy, rad) => ops.push({ type: 'T', c: p, r: rad, v: [ex[0] * vx + ey[0] * vy, ex[1] * vx + ey[1] * vy] });
  const pair = (iL, iR, fn) => { fn(P(pts, iL), -1); fn(P(pts, iR), 1); };
  // respuesta más suave: la mitad de fuerza y más precisión en valores bajos
  const V = (k) => { const v = vals[k] || 0; return Math.sign(v) * Math.pow(Math.abs(v), 1.25) * 0.5; };
  const eyeC = (side) => side < 0 ? avg(pts, [33, 133, 159, 145]) : avg(pts, [362, 263, 386, 374]);
  const eyeW = dist(P(pts, 33), P(pts, 133));

  // ---- Cara
  for (const i of [234, 93, 132, 58, 172, 454, 323, 361, 288, 397]) if (V('slim')) toward(P(pts, i), 0.16 * V('slim'), W * 0.28);
  for (const i of [234, 93, 132, 454, 323, 361]) if (V('width')) toward(P(pts, i), -0.12 * V('width'), W * 0.3);
  for (const i of [172, 136, 150, 397, 365, 379]) if (V('jaw')) toward(P(pts, i), 0.18 * V('jaw'), W * 0.24);
  if (V('jawline')) pair(172, 397, (p, s) => shift(p, s * W * 0.03 * V('jawline'), H * 0.02 * V('jawline'), W * 0.16));
  if (V('chin')) shift(P(pts, 152), 0, H * 0.07 * V('chin'), W * 0.3);
  if (V('chinW')) { pair(148, 377, (p, s) => shift(p, s * W * 0.04 * V('chinW'), 0, W * 0.14)); }
  if (V('oval')) { for (const i of [58, 172, 136, 288, 397, 365]) toward(P(pts, i), 0.2 * V('oval'), W * 0.22); shift(P(pts, 152), 0, H * 0.02 * V('oval'), W * 0.2); }
  if (V('upper')) pair(54, 284, (p, s) => shift(p, -s * W * 0.06 * V('upper'), 0, W * 0.3));
  if (V('crown')) shift(P(pts, 10), 0, -H * 0.07 * V('crown'), W * 0.45);
  if (V('middle')) pair(116, 345, (p, s) => shift(p, -s * W * 0.05 * V('middle'), 0, W * 0.25));
  if (V('lower')) { pair(58, 288, (p, s) => shift(p, -s * W * 0.05 * V('lower'), 0, W * 0.25)); shift(P(pts, 152), 0, -H * 0.03 * V('lower'), W * 0.25); }
  if (V('short')) { shift(P(pts, 152), 0, -H * 0.06 * V('short'), W * 0.35); shift(P(pts, 10), 0, H * 0.04 * V('short'), W * 0.4); }
  if (V('cheek')) pair(123, 352, (p, s) => shift(p, -s * W * 0.045 * V('cheek'), -H * 0.01 * V('cheek'), W * 0.2));
  if (V('yaw')) { const c = avg(pts, [1, 168, 13]); shift(c, W * 0.08 * V('yaw'), 0, W * 0.55); }
  if (V('pitch')) { const c = avg(pts, [1, 168]); shift(c, 0, -H * 0.06 * V('pitch'), W * 0.55); }
  if (V('size')) ops.push({ type: 'S', c: avg(pts, [1, 168]), r: H * 0.9, s: 0.12 * V('size') });
  if (V('lift')) { pair(172, 397, (p, s) => shift(p, s * W * 0.0, -H * 0.04 * V('lift'), W * 0.2)); pair(50, 280, (p) => shift(p, 0, -H * 0.03 * V('lift'), W * 0.18)); }
  if (V('neck')) shift(P(pts, 152), 0, -H * 0.04 * V('neck'), W * 0.22);

  // ---- Ojos
  for (const s of [-1, 1]) {
    const c = eyeC(s), out = s < 0 ? P(pts, 33) : P(pts, 263), inn = s < 0 ? P(pts, 133) : P(pts, 362);
    const ir = s < 0 ? P(pts, 468) : P(pts, 473);
    if (V('eyeSize')) ops.push({ type: 'S', c, r: eyeW * 1.15, s: 0.22 * V('eyeSize') });
    if (V('eyeW')) ops.push({ type: 'A', c, r: eyeW * 1.2, sa: 0.25 * V('eyeW'), sp: 0, axis: F.axis });
    if (V('eyeH')) ops.push({ type: 'A', c, r: eyeW * 1.1, sa: 0, sp: 0.3 * V('eyeH'), axis: F.axis });
    if (V('eyeAngle')) ops.push({ type: 'R', c, r: eyeW * 1.2, ang: -s * 0.18 * V('eyeAngle') });
    if (V('eyeSpace')) shift(c, s * eyeW * 0.18 * V('eyeSpace'), 0, eyeW * 1.3);
    if (V('eyePos')) shift(c, 0, -eyeW * 0.15 * V('eyePos'), eyeW * 1.3);
    if (V('iris') && ir) ops.push({ type: 'S', c: ir, r: eyeW * 0.4, s: 0.3 * V('iris') });
    if (V('tail')) shift(out, s * eyeW * 0.08 * V('tail'), -eyeW * 0.12 * V('tail'), eyeW * 0.55);
    if (V('inner')) shift(inn, -s * eyeW * 0.1 * V('inner'), eyeW * 0.03 * V('inner'), eyeW * 0.45);
    if (V('smileEyes')) shift(s < 0 ? P(pts, 145) : P(pts, 374), 0, -eyeW * 0.12 * V('smileEyes'), eyeW * 0.6);
  }

  // ---- Nariz
  const nose = avg(pts, [1, 2, 98, 327]), noseW = dist(P(pts, 98), P(pts, 327));
  if (V('noseSize')) ops.push({ type: 'S', c: nose, r: noseW * 1.5, s: 0.2 * V('noseSize') });
  if (V('noseW')) pair(98, 327, (p, s) => shift(p, s * noseW * 0.18 * V('noseW'), 0, noseW * 0.6));
  if (V('bridge')) ops.push({ type: 'A', c: avg(pts, [6, 197]), r: noseW * 1.1, ry: noseW * 1.6, sa: 0.3 * V('bridge'), sp: 0, axis: F.axis });
  if (V('tip')) ops.push({ type: 'S', c: P(pts, 1), r: noseW * 0.6, s: 0.3 * V('tip') });
  if (V('noseLen')) shift(P(pts, 2), 0, noseW * 0.25 * V('noseLen'), noseW * 0.9);
  if (V('nosePos')) shift(nose, 0, -noseW * 0.2 * V('nosePos'), noseW * 1.3);
  if (V('root')) ops.push({ type: 'A', c: P(pts, 168), r: noseW * 0.9, sa: 0.3 * V('root'), sp: 0, axis: F.axis });
  if (V('noseLift')) shift(P(pts, 1), 0, -noseW * 0.12 * V('noseLift'), noseW * 0.5);

  // ---- Cejas
  for (const s of [-1, 1]) {
    const idx = s < 0 ? FACE_BROW_L : FACE_BROW_R; const c = avg(pts, idx);
    const bw = dist(P(pts, idx[0]), P(pts, idx[4]));
    const peak = s < 0 ? P(pts, 105) : P(pts, 334), tail = s < 0 ? P(pts, 46) : P(pts, 276);
    if (V('browH')) shift(c, 0, -bw * 0.18 * V('browH'), bw * 0.9);
    if (V('browRaise')) shift(c, 0, -bw * 0.15 * V('browRaise'), bw * 0.9);
    if (V('browAngle')) ops.push({ type: 'R', c, r: bw * 0.95, ang: -s * 0.2 * V('browAngle') });
    if (V('browThick')) ops.push({ type: 'A', c, r: bw * 0.9, sa: 0, sp: 0.35 * V('browThick'), axis: F.axis });
    if (V('browSpace')) shift(c, s * bw * 0.15 * V('browSpace'), 0, bw * 0.95);
    if (V('arch')) shift(peak, 0, -bw * 0.12 * V('arch'), bw * 0.5);
    if (V('browLen')) shift(tail, s * bw * 0.15 * V('browLen'), 0, bw * 0.45);
  }

  // ---- Boca
  const mc = avg(pts, [13, 14, 61, 291]), mw = dist(P(pts, 61), P(pts, 291));
  if (V('mouthSize')) ops.push({ type: 'S', c: mc, r: mw * 0.95, s: 0.2 * V('mouthSize') });
  if (V('mouthW')) ops.push({ type: 'A', c: mc, r: mw * 0.9, sa: 0.22 * V('mouthW'), sp: 0, axis: F.axis });
  if (V('lipThick')) ops.push({ type: 'A', c: mc, r: mw * 0.75, sa: 0, sp: 0.3 * V('lipThick'), axis: F.axis });
  if (V('upperLip')) shift(P(pts, 0), 0, -mw * 0.06 * V('upperLip'), mw * 0.4);
  if (V('lowerLip')) shift(P(pts, 17), 0, mw * 0.06 * V('lowerLip'), mw * 0.4);
  if (V('smile')) pair(61, 291, (p, s) => shift(p, s * mw * 0.04 * V('smile'), -mw * 0.1 * V('smile'), mw * 0.35));
  if (V('cheekLift')) pair(50, 280, (p) => shift(p, 0, -mw * 0.08 * V('cheekLift'), mw * 0.45));
  if (V('pout')) { ops.push({ type: 'A', c: mc, r: mw * 0.8, sa: -0.1 * V('pout'), sp: 0.15 * V('pout'), axis: F.axis }); }
  if (V('mouthPos')) shift(mc, 0, -mw * 0.12 * V('mouthPos'), mw * 0.9);
  if (V('mPeak')) pair(37, 267, (p) => shift(p, 0, -mw * 0.04 * V('mPeak'), mw * 0.2));
  return ops;
}
const FACE_BROW_L = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const FACE_BROW_R = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
