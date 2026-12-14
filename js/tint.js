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

// ---------- Colores que salen del tinte: acento (complementario) y luz del fondo ----------

const gam = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
/** RGB (0-255) → OKLCH [L, C, H°]. */
export function toOklch(rgb) {
  const [r, g, b] = rgb.map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}
const fromOklch = ([L, C, H]) => {
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(gam);
};
/** OKLCH → RGB, bajando el croma hasta que quepa en sRGB (mismo tono y luz). */
export function oklchFit([L, C, H]) {
  let c = C;
  const ok = (x) => x.every((v) => v >= -0.5 && v <= 255.5);
  while (c > 0 && !ok(fromOklch([L, c, H]))) c -= 0.005;
  return fromOklch([L, Math.max(0, c), H]).map((v) => Math.round(Math.min(255, Math.max(0, v))));
}
/** Contraste WCAG entre dos colores. */
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a, b, t) => a.map((x, i) => x * t + b[i] * (1 - t));
// La tarjeta del reproductor: el tinte de cristal sobre el fondo (como en app.css).
const CARD = { dark: [[18, 18, 22], 0.58], light: [[246, 244, 239], 0.6] };
// En el tema claro, el tinte de Spotify (oscuro) se aclara igual que él lo oscurece: sumando lo
// mismo a los tres canales hasta una luminancia alta (un pastel del mismo color).
export const LIGHT_TINT = 0.55;

/**
 * Colores de una canción a partir de su tinte («r g b»):
 * - tint: el del reproductor y la barra; el de Spotify en el tema oscuro y, en el claro, el mismo
 *   aclarado (pastel).
 * - acc: el acento de la app, el complementario (tono +180°). En el oscuro, claro y con contraste
 *   4,5 sobre la tarjeta; en el claro, lo más clarito que se lee (contraste 3, el de iconos y
 *   controles) para que vaya con los pasteles. ink: la letra sobre él (blanca u oscura, la que más
 *   se lee).
 * - glow y comp: los dos colores del fondo (el de la canción y el complementario); en el claro,
 *   pasteles.
 * → { dark: {...}, light: {...} } con todo en «r g b».
 */
export function songColors(tint) {
  const rgb = String(tint).split(' ').map(Number);
  const [, C, H] = toOklch(rgb);
  const HC = (H + 180) % 360;
  const out = {};
  for (const theme of ['dark', 'light']) {
    const light = theme === 'light';
    const t = light ? tintOf(rgb, LIGHT_TINT) : rgb.join(' ');
    const card = mix(t.split(' ').map(Number), CARD[theme][0], CARD[theme][1]);
    const min = light ? 3 : 4.5;
    let L = light ? 0.74 : 0.82;
    let acc = oklchFit([L, 0.13, HC]);
    for (let i = 0; i < 60 && contrast(acc, card) < min; i++) {
      L += light ? -0.01 : 0.01;
      acc = oklchFit([L, 0.13, HC]);
    }
    const ink = contrast(acc, [255, 255, 255]) >= contrast(acc, [13, 13, 16]) ? [255, 255, 255] : [13, 13, 16];
    const chroma = Math.max(0.06, Math.min(0.16, C * 1.4));
    const glow = oklchFit([light ? 0.86 : 0.62, light ? Math.min(chroma, 0.11) : chroma, H]);
    const comp = light ? oklchFit([0.86, 0.09, HC]) : acc;
    out[theme] = { tint: t, acc: acc.join(' '), ink: ink.join(' '), glow: glow.join(' '), comp: comp.join(' ') };
  }
  return out;
}
