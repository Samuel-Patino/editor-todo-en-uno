// Instantáneas de píxeles para el historial. Las que no se están usando se comprimen SIN pérdida (PNG)
// y se libera su memoria; así el iPhone no se queda sin memoria con fotos grandes.
import { canvas } from '../core/ui.js';
import { IS_IOS, releaseCanvas } from '../core/gl.js';

let seq = 0;
export class Snap {
  constructor(c) { this.id = ++seq; this.c = c; this.w = c.width; this.h = c.height; this.blob = null; this.ver = 0; this._enc = null; this.used = performance.now(); }
  /** Comprime a PNG (sin pérdida). Se rehace si los píxeles cambiaron. */
  encode() {
    if (this.blob && this.blobVer === this.ver) return Promise.resolve(this.blob);
    if (this._enc && this._encVer === this.ver) return this._enc;
    if (!this.c) return Promise.resolve(this.blob);
    const v = this.ver, c = this.c;
    this._encVer = v;
    this._enc = new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo comprimir la imagen'))), 'image/png'))
      .then((b) => { if (this.ver === v) { this.blob = b; this.blobVer = v; } return b; })
      .finally(() => { if (this._encVer === v) this._enc = null; });
    return this._enc;
  }
  touch() { this.ver++; this.used = performance.now(); }
  get alive() { return !!this.c; }
  /** Asegura que hay canvas (descomprime si hace falta) */
  async canvas() {
    this.used = performance.now();
    if (this.c) return this.c;
    const bmp = await createImageBitmap(this.blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = canvas(this.w, this.h);
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close && bmp.close();
    this.c = c;
    return c;
  }
  /** Comprime y libera la memoria si stillUnused() sigue siendo cierto al terminar */
  async release(stillUnused) {
    if (!this.c) return;
    try { await this.encode(); } catch { return; }
    if (stillUnused() && this.c && this.blobVer === this.ver) { releaseCanvas(this.c); this.c = null; }
  }
}

/** Presupuesto de memoria para canvas a resolución completa */
export const PIXEL_BUDGET = IS_IOS ? 150e6 : 1200e6;
