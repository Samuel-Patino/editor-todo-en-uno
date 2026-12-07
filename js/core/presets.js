// Filtros (combinaciones de ajustes) y plantillas estéticas.
const S = (sh, hi, amt) => ({ sh, hi, amt });

export const FILTERS = [
  { id: 'none', name: 'Original', cat: 'Todos', adj: {} },
  // Natural / Selfie
  { id: 'natural', name: 'Natural', cat: 'Selfie', adj: { vibrance: 0.2, contrast: 0.08, shadows: 0.1 } },
  { id: 'clear', name: 'Claro', cat: 'Selfie', adj: { exposure: 0.06, highlights: -0.15, shadows: 0.2, vibrance: 0.15, clarity: 0.15 } },
  { id: 'peach', name: 'Melocotón', cat: 'Selfie', adj: { temp: 0.18, tint: 0.12, brightness: 0.1, fade: 0.1, saturation: -0.05 } },
  { id: 'milk', name: 'Leche', cat: 'Selfie', adj: { brightness: 0.18, contrast: -0.15, saturation: -0.2, fade: 0.2, temp: -0.05 } },
  { id: 'rosy', name: 'Rosado', cat: 'Selfie', adj: { tint: 0.2, temp: 0.05, brightness: 0.08, hsl: [[0, 0.1, 0.1], [0, 0, 0.15], 0, 0, 0, 0, 0, [0, 0.1, 0]].map((x) => x || [0, 0, 0]) } },
  { id: 'glow', name: 'Glow', cat: 'Selfie', adj: { glow: 0.45, brightness: 0.08, contrast: -0.05, vibrance: 0.1 } },
  // Film / Retro
  { id: 'kodak', name: 'Kodak', cat: 'Film', adj: { temp: 0.15, contrast: 0.15, saturation: 0.08, fade: 0.12, grain: 0.15, split: S([0.45, 0.5, 0.6], [0.6, 0.52, 0.4], 0.6) } },
  { id: 'fuji', name: 'Fuji', cat: 'Film', adj: { tint: -0.08, contrast: 0.1, saturation: -0.05, shadows: 0.1, grain: 0.12, split: S([0.4, 0.55, 0.55], [0.55, 0.55, 0.45], 0.6), hsl: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0.2, -0.1, 0], [0, 0, 0], [0, 0.1, -0.1], [0, 0, 0], [0, 0, 0]] } },
  { id: 'portra', name: 'Portra', cat: 'Film', adj: { temp: 0.1, contrast: -0.05, saturation: -0.1, fade: 0.15, highlights: -0.15, grain: 0.1, split: S([0.5, 0.48, 0.55], [0.6, 0.53, 0.45], 0.5) } },
  { id: 'cine', name: 'Cine', cat: 'Film', adj: { contrast: 0.2, saturation: -0.1, split: S([0.3, 0.55, 0.62], [0.68, 0.55, 0.38], 1), fade: 0.08, vignette: 0.25 } },
  { id: 'retro70', name: '70s', cat: 'Retro', adj: { temp: 0.3, fade: 0.3, saturation: -0.15, contrast: -0.05, grain: 0.25, vignette: 0.3, split: S([0.55, 0.45, 0.35], [0.65, 0.55, 0.35], 0.7) } },
  { id: 'polaroid', name: 'Polaroid', cat: 'Retro', adj: { temp: 0.1, tint: 0.06, fade: 0.25, contrast: -0.1, saturation: -0.1, vignette: 0.2, split: S([0.4, 0.5, 0.6], [0.62, 0.58, 0.45], 0.5) } },
  { id: 'vhs', name: 'VHS', cat: 'Retro', adj: { saturation: 0.15, contrast: 0.12, fade: 0.15, grain: 0.3, tint: 0.08 } },
  { id: 'sepia', name: 'Sepia', cat: 'Retro', adj: { saturation: -0.9, split: S([0.6, 0.45, 0.3], [0.7, 0.6, 0.42], 1.2), fade: 0.1 } },
  // B&N
  { id: 'bw', name: 'B&N', cat: 'B&N', adj: { saturation: -1 } },
  { id: 'noir', name: 'Noir', cat: 'B&N', adj: { saturation: -1, contrast: 0.45, vignette: 0.35, grain: 0.15 } },
  { id: 'silver', name: 'Plata', cat: 'B&N', adj: { saturation: -1, fade: 0.2, brightness: 0.1, contrast: -0.05 } },
  // Viaje / Vacation
  { id: 'tropical', name: 'Tropical', cat: 'Vacaciones', adj: { vibrance: 0.4, saturation: 0.1, temp: 0.08, hsl: [[0, 0, 0], [0, 0.1, 0], [0, 0.2, 0], [0.15, 0.2, 0], [0, 0.35, 0], [0, 0.3, -0.1], [0, 0, 0], [0, 0, 0]] } },
  { id: 'sunset', name: 'Atardecer', cat: 'Vacaciones', adj: { temp: 0.35, tint: 0.08, contrast: 0.1, vibrance: 0.2, glow: 0.2 } },
  { id: 'ocean', name: 'Océano', cat: 'Vacaciones', adj: { temp: -0.12, vibrance: 0.25, hsl: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0.4, 0], [0, 0.35, 0], [0, 0, 0], [0, 0, 0]] } },
  // Invierno / Navidad
  { id: 'frost', name: 'Escarcha', cat: 'Invierno', adj: { temp: -0.3, brightness: 0.1, saturation: -0.15, fade: 0.1, clarity: 0.1 } },
  { id: 'snow', name: 'Nieve', cat: 'Invierno', adj: { temp: -0.15, exposure: 0.08, highlights: 0.1, contrast: -0.08, saturation: -0.1 } },
  { id: 'xmas', name: 'Navidad', cat: 'Navidad', adj: { temp: 0.2, contrast: 0.12, glow: 0.3, hsl: [[0, 0.3, 0], [0, 0, 0], [0, 0, 0], [0, 0.25, -0.1], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], vignette: 0.2 } },
  { id: 'cozy', name: 'Acogedor', cat: 'Navidad', adj: { temp: 0.28, shadows: 0.1, fade: 0.08, glow: 0.2, vignette: 0.25 } },
  // Instagram / Flash
  { id: 'insta1', name: 'Vivo', cat: 'Instagram', adj: { contrast: 0.15, vibrance: 0.3, clarity: 0.1 } },
  { id: 'insta2', name: 'Suave', cat: 'Instagram', adj: { contrast: -0.1, fade: 0.15, brightness: 0.08, saturation: -0.1, temp: 0.05 } },
  { id: 'moody', name: 'Moody', cat: 'Instagram', adj: { exposure: -0.1, contrast: 0.15, saturation: -0.25, fade: 0.12, split: S([0.35, 0.45, 0.55], [0.6, 0.55, 0.45], 0.7) } },
  { id: 'teal', name: 'Teal&Orange', cat: 'Instagram', adj: { contrast: 0.12, split: S([0.25, 0.55, 0.65], [0.72, 0.55, 0.35], 1.2), vibrance: 0.15 } },
  { id: 'flash', name: 'Flash', cat: 'Flash', adj: { exposure: 0.2, highlights: 0.15, contrast: 0.25, shadows: -0.1, temp: -0.05, vignette: 0.35, saturation: 0.05 } },
  { id: 'paparazzi', name: 'Paparazzi', cat: 'Flash', adj: { exposure: 0.25, contrast: 0.35, vignette: 0.55, grain: 0.15, saturation: -0.1, temp: -0.08 } },
];
export const FILTER_CATS = ['Todos', 'Selfie', 'Film', 'Retro', 'B&N', 'Instagram', 'Flash', 'Vacaciones', 'Invierno', 'Navidad'];
export const getFilter = (id) => FILTERS.find((f) => f.id === id) || FILTERS[0];

export const TEMPLATE_CATS = ['Para ti', 'Favoritos', 'Mías', 'Instagram', 'Flash', 'Selfie', 'Navidad', 'Invierno', 'Vacaciones', 'Film', 'Retro'];
// Una plantilla = filtro + efecto + marco + textos/stickers (todo editable después)
export const TEMPLATES = [
  { id: 't-feed', name: 'Feed limpio', cats: ['Instagram', 'Para ti'], filter: 'insta1', amount: 0.8, canvas: { aspect: '4:5', bg: 'blur' } },
  { id: 't-story', name: 'Story', cats: ['Instagram'], filter: 'insta2', amount: 1, canvas: { aspect: '9:16', bg: 'blur' }, texts: [{ text: 'mood ☁️', font: 'script', size: 0.07, y: 0.82, bold: false, shadow: 0.6 }] },
  { id: 't-moody', name: 'Moody', cats: ['Instagram', 'Para ti'], filter: 'moody', amount: 1, frame: { id: 'none' } },
  { id: 't-flash', name: 'Flash noche', cats: ['Flash', 'Para ti'], filter: 'flash', amount: 1, effect: { id: 23, amount: 0.3 } },
  { id: 't-papa', name: 'Paparazzi', cats: ['Flash'], filter: 'paparazzi', amount: 1, texts: [{ text: '📸 CAUGHT', font: 'impact', size: 0.05, y: 0.08, x: 0.5, color: '#ffffff', stroke: 0.4 }] },
  { id: 't-selfie', name: 'Selfie glow', cats: ['Selfie', 'Para ti'], filter: 'glow', amount: 1, effect: { id: 16, amount: 0.25 } },
  { id: 't-peach', name: 'Peach', cats: ['Selfie'], filter: 'peach', amount: 1, stickers: [{ emoji: '🍑', x: 0.86, y: 0.12, scale: 0.12 }] },
  { id: 't-milk', name: 'Soft milk', cats: ['Selfie'], filter: 'milk', amount: 1, frame: { id: 'border', color: '#ffffff', size: 0.035 } },
  { id: 't-xmas', name: 'Feliz Navidad', cats: ['Navidad', 'Para ti'], filter: 'xmas', amount: 1, frame: { id: 'border', color: '#b3001b', size: 0.03 }, texts: [{ text: 'Feliz Navidad', font: 'script', size: 0.085, y: 0.86, color: '#ffffff', bold: false, shadow: 0.8 }], stickers: [{ emoji: '🎄', x: 0.12, y: 0.12, scale: 0.14 }, { emoji: '⭐', x: 0.88, y: 0.1, scale: 0.1 }] },
  { id: 't-cozy', name: 'Hogar', cats: ['Navidad'], filter: 'cozy', amount: 1, effect: { id: 16, amount: 0.3 }, stickers: [{ emoji: '🕯️', x: 0.9, y: 0.88, scale: 0.12 }] },
  { id: 't-frost', name: 'Escarcha', cats: ['Invierno', 'Para ti'], filter: 'frost', amount: 1, stickers: [{ emoji: '❄️', x: 0.12, y: 0.1, scale: 0.1 }, { emoji: '❄️', x: 0.86, y: 0.2, scale: 0.07 }] },
  { id: 't-snow', name: 'Día de nieve', cats: ['Invierno'], filter: 'snow', amount: 1, frame: { id: 'polaroid', color: '#ffffff' }, texts: [{ text: 'winter days', font: 'marker', size: 0.05, y: 0.955, color: '#333333', shadow: 0, bold: false }] },
  { id: 't-trop', name: 'Tropical', cats: ['Vacaciones', 'Para ti'], filter: 'tropical', amount: 1, stickers: [{ emoji: '🌴', x: 0.1, y: 0.86, scale: 0.16 }] },
  { id: 't-sunset', name: 'Sunset', cats: ['Vacaciones'], filter: 'sunset', amount: 1, effect: { id: 15, amount: 0.5 }, texts: [{ text: 'golden hour', font: 'script', size: 0.07, y: 0.85, bold: false }] },
  { id: 't-postal', name: 'Postal', cats: ['Vacaciones'], filter: 'ocean', amount: 1, frame: { id: 'polaroid', color: '#fffaf0' }, texts: [{ text: 'Saludos desde…', font: 'script', size: 0.05, y: 0.95, color: '#3a3a3a', shadow: 0, bold: false }] },
  { id: 't-kodak', name: 'Kodak', cats: ['Film', 'Para ti'], filter: 'kodak', amount: 1, frame: { id: 'film' } },
  { id: 't-portra', name: 'Portra 400', cats: ['Film'], filter: 'portra', amount: 1, effect: { id: 23, amount: 0.35 } },
  { id: 't-cine', name: 'Cinemático', cats: ['Film'], filter: 'cine', amount: 1, canvas: { aspect: '2.39:1', bg: 'color', color: '#000000' } },
  { id: 't-70', name: '70s', cats: ['Retro', 'Para ti'], filter: 'retro70', amount: 1, frame: { id: 'rounded', color: '#f3e6c8', size: 0.04 } },
  { id: 't-vhs', name: 'VHS', cats: ['Retro'], filter: 'vhs', amount: 1, effect: { id: 5, amount: 0.6 }, texts: [{ text: 'PLAY ▶  00:12:47', font: 'mono', size: 0.035, x: 0.27, y: 0.07, align: 'left' }] },
  { id: 't-polaroid', name: 'Polaroid', cats: ['Retro'], filter: 'polaroid', amount: 1, frame: { id: 'polaroid', color: '#ffffff' } },
  { id: 't-sepia', name: 'Antiguo', cats: ['Retro'], filter: 'sepia', amount: 1, effect: { id: 23, amount: 0.5 }, frame: { id: 'border', color: '#efe4cf', size: 0.04 } },
];

/** Plantillas propias guardadas en el dispositivo */
const KEY_MY = 'eto.myTemplates', KEY_FAV = 'eto.favTemplates', KEY_USE = 'eto.tplUse';
export const myTemplates = () => JSON.parse(localStorage.getItem(KEY_MY) || '[]');
export function saveMyTemplate(t) { const l = myTemplates(); l.unshift(t); localStorage.setItem(KEY_MY, JSON.stringify(l.slice(0, 60))); }
export function deleteMyTemplate(id) { localStorage.setItem(KEY_MY, JSON.stringify(myTemplates().filter((t) => t.id !== id))); }
export const favTemplates = () => new Set(JSON.parse(localStorage.getItem(KEY_FAV) || '[]'));
export function toggleFav(id) { const s = favTemplates(); s.has(id) ? s.delete(id) : s.add(id); localStorage.setItem(KEY_FAV, JSON.stringify([...s])); return s.has(id); }
export function markUsed(id) { const u = JSON.parse(localStorage.getItem(KEY_USE) || '{}'); u[id] = (u[id] || 0) + 1; localStorage.setItem(KEY_USE, JSON.stringify(u)); }
export function usage() { return JSON.parse(localStorage.getItem(KEY_USE) || '{}'); }

export const ASPECTS = [
  { id: null, label: 'Original' }, { id: '1:1', label: '1:1' }, { id: '4:5', label: '4:5' }, { id: '9:16', label: '9:16' },
  { id: '16:9', label: '16:9' }, { id: '3:4', label: '3:4' }, { id: '4:3', label: '4:3' }, { id: '2:3', label: '2:3' }, { id: '3:2', label: '3:2' }, { id: '2.39:1', label: 'Cine' },
];
export const aspectValue = (id) => { if (!id) return null; const [a, b] = id.split(':').map(Number); return a / b; };
