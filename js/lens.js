// Interfaz de cristal: fondo con color, elementos translúcidos y, en la barra de pestañas y la
// cabecera, una lente (refracción). Se elige en cada navegador (Ajustes → «Interfaz de cristal»;
// por defecto sí, salvo con «reducir transparencia»). La lente solo la hacen los navegadores
// basados en Chromium (Chrome, Edge, Samsung Internet…), que aplican un filtro SVG como
// backdrop-filter; en Safari (y todo el iPhone) y Firefox queda el cristal esmerilado.
// Tampoco con «reducir movimiento».
// Lo que más cuesta es la lente y el desenfoque de cada fila de las listas y cada día del
// calendario: los dos se pueden apagar aparte y, en los móviles, de entrada van apagados.

const EDGE = 17; // ancho del borde que curva, en px
const SCALE = 50; // cuánto desplaza el borde (px)

/** ¿Este navegador puede (y conviene) hacer la lente? */
export function lensSupported(win = globalThis) {
  const nav = win.navigator;
  const chromium = nav?.userAgentData?.brands?.some((b) => /Chromium/i.test(b.brand)) ?? false;
  if (!chromium || !win.CSS?.supports?.('backdrop-filter', 'url(#a)')) return false;
  const mq = (q) => win.matchMedia?.(q).matches;
  return !mq('(prefers-reduced-motion: reduce)') && !mq('(prefers-reduced-transparency: reduce)');
}

// Las claves van fuera de «chordbook.»: son de este navegador y se leen antes de pintar (index.html).
const KEY = 'chordbook-glass';
const LENS_KEY = 'chordbook-lens';
const ITEMS_KEY = 'chordbook-glass-items';
const mq = (q) => !!globalThis.matchMedia?.(q).matches;
/** Pantalla táctil sin ratón (un móvil o una tableta): ahí el cristal caro va apagado de entrada. */
export const touchOnly = () => mq('(hover: none) and (pointer: coarse)');
function pref(key, def) {
  try {
    const v = localStorage.getItem(key);
    if (v) return v === '1';
  } catch { /* sin almacenamiento */ }
  return def;
}
const store = (key, on) => { try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* sin sitio */ } };

/** ¿Interfaz de cristal en este navegador? */
export const glassOn = () => pref(KEY, !mq('(prefers-reduced-transparency: reduce)'));
/** ¿Lente (refracción) en la barra de pestañas y la cabecera? */
export const lensOn = () => pref(LENS_KEY, !touchOnly());
/** ¿Cristal de verdad (desenfoque) en las filas de las listas y los días del calendario? */
export const itemsGlassOn = () => pref(ITEMS_KEY, !touchOnly());

/** Enciende o apaga la interfaz de cristal (solo en este navegador). */
export function setGlass(on) {
  store(KEY, on);
  applyGlass();
}
export function setLens(on) {
  store(LENS_KEY, on);
  applyGlass();
}
export function setItemsGlass(on) {
  store(ITEMS_KEY, on);
  applyGlass();
}
function applyGlass() {
  const html = document.documentElement;
  html.classList.toggle('glass', glassOn());
  html.classList.toggle('glass-items', glassOn() && itemsGlassOn());
  if (!initLens()) html.classList.remove('lens');
}

/**
 * Mapa de desplazamiento de un rectángulo redondeado (w×h, radio r): en el borde, cada píxel
 * toma el fondo un poco hacia dentro, como el canto de un cristal grueso. R = x, G = y (128 = nada).
 * Devuelve los píxeles RGBA (Uint8ClampedArray).
 */
export function lensMap(w, h, r, edge = EDGE) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Distancia con signo al borde del rectángulo redondeado (negativa dentro) y su normal.
      const cx = x + 0.5 - w / 2, cy = y + 0.5 - h / 2;
      const qx = Math.abs(cx) - (w / 2 - r), qy = Math.abs(cy) - (h / 2 - r);
      let nx, ny, d;
      if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; d = l - r; nx = qx / l; ny = qy / l; }
      else if (qx > qy) { d = qx - r; nx = 1; ny = 0; }
      else { d = qy - r; nx = 0; ny = 1; }
      nx *= Math.sign(cx) || 1; ny *= Math.sign(cy) || 1;
      const inside = -d;
      const t = inside >= edge ? 0 : (1 - Math.max(0, inside) / edge) ** 2;
      // Hacia dentro: el desplazamiento va contra la normal (que apunta hacia fuera).
      const i = (y * w + x) * 4;
      px[i] = 128 - nx * t * 127;
      px[i + 1] = 128 - ny * t * 127;
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  }
  return px;
}

let svg = null;
const sizes = {};

// Dónde va la lente y cuánto esmerila (ajustes del banco de pruebas: curva 50, borde 17 px,
// arcoíris 5 %, desenfoque 1; la cabecera, más esmerilada). El desenfoque va dentro del filtro: Chrome no
// aplica un blur() de CSS que vaya detrás de un url() en backdrop-filter, y con más de
// unos 10 px descarta el filtro entero.
// El reproductor (suelto o abajo, encima de la barra), con la lente de la barra (lo de dentro
// va sobre otra capa más esmerilada: ver app.css).
const TARGETS = [['cb-lens', '.tabbar', 1], ['cb-lens-head', '.home-bar', 10], ['cb-lens-player', '#aid', 2]];
const CHROMA = 0.05;

const maps = new Map();
function mapUrl(w, h, r, edge = EDGE) {
  const key = `${w}x${h}r${r}e${edge}`;
  if (maps.has(key)) return maps.get(key);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(lensMap(w, h, r, edge), w, h), 0, 0);
  const url = c.toDataURL();
  maps.set(key, url);
  return url;
}

/** El filtro: el borde curva lo de detrás, y cada color un poco distinto (un leve arcoíris). */
const filterSvg = (id, blur, { scale = SCALE, sat = 1.6, map = '', w = 1, h = 1 } = {}) => {
  const dm = (k, res) => `<feDisplacementMap in="SourceGraphic" in2="map" scale="${scale * k}" xChannelSelector="R" yChannelSelector="G" result="${res}"/>`;
  const only = (res, row, out) => `<feColorMatrix in="${res}" type="matrix" values="${row}" result="${out}"/>`;
  return `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feImage x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none"${map ? ` href="${map}"` : ''} result="map"/>
    ${dm(1, 'dr')}${dm(1 + CHROMA / 2, 'dg')}${dm(1 + CHROMA, 'db')}
    ${only('dr', '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0', 'r')}
    ${only('dg', '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0', 'g')}
    ${only('db', '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0', 'b')}
    <feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen" result="lens"/>
    <feGaussianBlur in="lens" stdDeviation="${blur}" edgeMode="duplicate" result="soft"/>
    <feColorMatrix in="soft" type="saturate" values="${sat}"/>
  </filter>`;
};

/** Ajusta cada filtro al tamaño de su elemento (si está en pantalla). */
export function fitLens() { if (svg) fit(); }
function fit() {
  for (const [id, sel] of TARGETS) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const b = el.getBoundingClientRect();
    const w = Math.round(b.width), h = Math.round(b.height);
    if (!w || !h) continue;
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2);
    const key = `${w}x${h}x${r}`;
    if (sizes[id] === key) continue;
    sizes[id] = key;
    const img = svg.querySelector(`#${id} feImage`);
    img.setAttribute('width', w);
    img.setAttribute('height', h);
    img.setAttribute('href', mapUrl(w, h, r));
  }
}

/** Activa la lente si se puede: añade los filtros y la clase `lens` en <html>. */
export function initLens(root = document.getElementById('app')) {
  document.documentElement.classList.toggle('glass', glassOn());
  document.documentElement.classList.toggle('glass-items', glassOn() && itemsGlassOn());
  if (!glassOn() || !lensOn() || !lensSupported()) return false;
  if (svg) { document.documentElement.classList.add('lens'); fit(); return true; }
  svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.innerHTML = TARGETS.map(([id, , blur]) => filterSvg(id, blur)).join('');
  document.body.append(svg);
  document.documentElement.classList.add('lens');
  // Las barras se vuelven a pintar al cambiar de pantalla; su tamaño cambia con la ventana.
  if (root) new MutationObserver(fit).observe(root, { childList: true });
  addEventListener('resize', fit);
  fit();
  return true;
}

/**
 * Filtro de cristal para algo de tamaño fijo (w×h, esquinas r): canto de `edge` px que curva lo de
 * detrás `scale` px, difuminado `blur`. Para usarlo con `backdrop-filter: url(#id)`.
 */
export function glassFilter(id, w, h, r, { edge = EDGE, scale = SCALE, blur = 1, sat = 1.4 } = {}) {
  return filterSvg(id, blur, { scale, sat, w, h, map: mapUrl(w, h, r, edge) });
}

/** OKLCH (l 0-1, c, h en grados) → [r, g, b] en 0-255 (sRGB, recortado). */
export function oklchToRgb(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return lin.map((x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255);
  });
}

/**
 * Posterizado por luminancia con el color de un tono: lo pasa a gris y lo deja en 4 niveles, de
 * oscuro a claro, todos de ese color (así cualquier emoji queda del mismo estilo).
 */
export function posterFilter(id, hue) {
  const ink = oklchToRgb(0.82, 0.12, hue);
  const levels = [ink.map((x) => x * 0.28), ink.map((x) => x * 0.62), ink, ink.map((x) => x + (255 - x) * 0.6)];
  const t = (i) => levels.map((l) => (l[i] / 255).toFixed(3)).join(' ');
  return `<filter id="${id}" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/>`
    + `<feComponentTransfer><feFuncR type="discrete" tableValues="${t(0)}"/><feFuncG type="discrete" tableValues="${t(1)}"/><feFuncB type="discrete" tableValues="${t(2)}"/></feComponentTransfer></filter>`;
}
