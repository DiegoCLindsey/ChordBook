// Color de la portada de una canción, para teñir el reproductor como tiñe Spotify su widget.
// El widget es de otra web y no deja leer su color: se saca de la misma portada (la da el oEmbed
// de Spotify) eligiendo el tono que más pesa y dejándolo en una luz media.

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
 * El color que manda en unos píxeles RGBA: se agrupan por tono (los grises, aparte) y gana el
 * grupo que más pesa, contando más los colores vivos; se devuelve la media de ese grupo.
 */
export function pickColor(px) {
  const bins = Array.from({ length: 13 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const [h, s, l] = rgbToHsl(r, g, b);
    const grey = s < 0.18 || l < 0.08 || l > 0.94;
    const k = grey ? 12 : Math.floor(h * 12) % 12;
    const w = grey ? 0.6 : 1 + s * 2 * (1 - Math.abs(l - 0.5));
    const bin = bins[k];
    bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
  }
  const best = bins.reduce((a, x) => (x.w > a.w ? x : a));
  if (!best.w) return null;
  return [best.r, best.g, best.b].map((x) => Math.round(x / best.w));
}

/** Un color de portada → el tinte (luz media y sin pasarse de saturado), «r g b». */
export function tintOf(rgb) {
  if (!rgb) return null;
  const [h, s, l] = rgbToHsl(...rgb);
  return hslToRgb(h, Math.min(s, 0.7), Math.min(0.46, Math.max(0.3, l))).join(' ');
}

const KEY = 'chordbook.sp-tints';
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
    c.width = c.height = 24;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, 24, 24);
    const t = tintOf(pickColor(g.getImageData(0, 0, 24, 24).data));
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
