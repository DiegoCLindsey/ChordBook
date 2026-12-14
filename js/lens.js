// Efecto lente (refracción) en la barra de pestañas: solo en navegadores de ordenador
// basados en Chromium (Chrome, Edge…), que son los que aplican un filtro SVG como
// backdrop-filter. Safari y Firefox se quedan con el cristal esmerilado de siempre.
// Tampoco en pantallas táctiles (aunque el móvil pida «Sitio de ordenador»), ni con
// «reducir movimiento» o «reducir transparencia».

const EDGE = 22; // ancho del borde que curva, en px
const SCALE = 46; // cuánto desplaza el borde (px)

/** ¿Este navegador puede (y conviene) hacer la lente? */
export function lensSupported(win = globalThis) {
  const nav = win.navigator;
  const chromium = nav?.userAgentData?.brands?.some((b) => /Chromium/i.test(b.brand)) ?? false;
  if (!chromium || !win.CSS?.supports?.('backdrop-filter', 'url(#a)')) return false;
  const mq = (q) => win.matchMedia?.(q).matches;
  return !!mq('(hover: hover) and (pointer: fine)') && !mq('(prefers-reduced-motion: reduce)') && !mq('(prefers-reduced-transparency: reduce)');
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
let size = '';

function mapUrl(w, h, r) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(lensMap(w, h, r), w, h), 0, 0);
  return c.toDataURL();
}

/** Ajusta el filtro al tamaño de la barra (si está en pantalla). */
function fit() {
  const bar = document.querySelector('.tabbar');
  if (!bar) return;
  const b = bar.getBoundingClientRect();
  const w = Math.round(b.width), h = Math.round(b.height);
  if (!w || !h) return;
  const r = Math.min(parseFloat(getComputedStyle(bar).borderTopLeftRadius) || 24, h / 2);
  const key = `${w}x${h}x${r}`;
  if (key === size) return;
  size = key;
  const img = svg.querySelector('feImage');
  img.setAttribute('width', w);
  img.setAttribute('height', h);
  img.setAttribute('href', mapUrl(w, h, r));
}

/** Activa la lente si se puede: añade el filtro y la clase `lens` en <html>. */
export function initLens(root = document.getElementById('app')) {
  if (!lensSupported()) return false;
  svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.innerHTML = `<filter id="cb-lens" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feImage x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map"/>
    <feDisplacementMap in="SourceGraphic" in2="map" scale="${SCALE}" xChannelSelector="R" yChannelSelector="G"/>
  </filter>`;
  document.body.append(svg);
  document.documentElement.classList.add('lens');
  // La barra se vuelve a pintar al cambiar de pantalla; su tamaño cambia con la ventana.
  new MutationObserver(fit).observe(root, { childList: true });
  addEventListener('resize', fit);
  fit();
  return true;
}
