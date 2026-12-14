// Color de la portada de una canción, para teñir el reproductor como tiñe Spotify su widget.
// El widget es de otra web y no deja leer su color: se saca de la misma portada (la da el oEmbed
// de Spotify) como lo hace Spotify (ver pickColor y tintOf).

/** RGB (0-255) → HSL (0-1). */
export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

/** HSL (0-1) → RGB (0-255). */
export function hslToRgb(h, s, l) {
  if (!s) return [l, l, l].map((x) => Math.round(x * 255));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((x) => Math.round(x * 255));
}

/**
 * El color que elige Spotify (sacado comparando con su widget): si en la portada hay algo vivo
 * (saturación ≥ 0,5), el más saturado aunque sea poco (unos titulares rojos, una franja dorada);
 * si no, el que más hay (sin casi blancos ni casi negros). Píxeles RGBA → [r, g, b].
 */
export function pickColor(px) {
  const n = px.length >> 2;
  const viv = Array.from({ length: 24 }, () => ({ c: 0, r: 0, g: 0, b: 0, s: 0 }));
  const all = new Map();
  let total = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    total++;
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (s >= 0.5 && l >= 0.2 && l <= 0.85) {
      const v = viv[Math.floor(h * 24) % 24];
      v.c++; v.r += r; v.g += g; v.b += b; v.s += s;
    }
    if (l > 0.1 && l < 0.9) {
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const e = all.get(k) || all.set(k, { c: 0, r: 0, g: 0, b: 0 }).get(k);
      e.c++; e.r += r; e.g += g; e.b += b;
    }
  }
  if (!total) return null;
  const min = Math.max(2, total * 0.002);
  const best = viv.filter((v) => v.c >= min).reduce((a, v) => (!a || v.s / v.c + Math.min(1, v.c / (n * 0.1)) * 0.1 > a.s / a.c + Math.min(1, a.c / (n * 0.1)) * 0.1 ? v : a), null);
  const pick = best || [...all.values()].reduce((a, e) => (!a || e.c > a.c ? e : a), null);
  if (!pick) { // todo casi blanco o casi negro: la media
    let r = 0, g = 0, b = 0;
    for (let i = 0; i + 3 < px.length; i += 4) if (px[i + 3] >= 128) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
    return [r, g, b].map((x) => Math.round(x / total));
  }
  return [pick.r, pick.g, pick.b].map((x) => Math.round(x / pick.c));
}

const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** Luminancia relativa (WCAG) de un color RGB. */
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/**
 * Un color de portada → el fondo del widget: Spotify lo lleva siempre a la misma oscuridad
 * (luminancia ≈ 0,087, buen contraste con letra blanca) sumando o restando lo mismo a los tres
 * canales (por eso un dorado acaba con el azul a 0). → «r g b».
 */
export function tintOf(rgb, target = 0.087) {
  if (!rgb) return null;
  const at = (k) => rgb.map((x) => Math.min(255, Math.max(0, Math.round(x - k))));
  let lo = -255, hi = 255;
  for (let i = 0; i < 24; i++) {
    const k = (lo + hi) / 2;
    if (luminance(at(k)) > target) lo = k; else hi = k;
  }
  return at(hi).join(' ');
}

const KEY = 'chordbook.sp-tints2'; // 2: con el método de Spotify (los de antes no valen)
let memo = null;

/**
 * Tinte de una canción de Spotify (id de la pista), o null si no se puede (sin conexión, o la
 * portada no deja leerse). Se recuerda en el dispositivo.
 */
export async function spotifyTint(id, { kv, fetch = globalThis.fetch } = {}) {
  if (!memo) { try { memo = JSON.parse(kv?.get(KEY) || '{}') || {}; } catch { memo = {}; } }
  if (memo[id]) return memo[id];
  try {
    const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`);
    const src = r.ok ? (await r.json()).thumbnail_url : null;
    if (!src) return null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 96, 96);
    const t = tintOf(pickColor(g.getImageData(0, 0, 96, 96).data));
    if (!t) return null;
    memo[id] = t;
    const keys = Object.keys(memo);
    if (keys.length > 400) delete memo[keys[0]];
    kv?.set(KEY, JSON.stringify(memo))?.catch?.(() => {});
    return t;
  } catch {
    return null;
  }
}
