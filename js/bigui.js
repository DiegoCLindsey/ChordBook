// «Interfaz grande»: amplía toda la app como si la pantalla fuera más estrecha.
//
// Para qué: en el móvil, Spotify solo da la canción entera si el navegador se presenta como
// de ordenador («Sitio de ordenador» en Chrome). En ese modo la página se dibuja a ~980 px y
// todo se ve diminuto. Con esto, la app se amplía (CSS zoom) hasta el ancho real de la
// pantalla y se ve como en el móvil. En un ordenador, simplemente agranda un poco.
//
// El zoom no cambia las media queries ni las unidades vw/vh: los anchos de las media queries
// de la hoja de estilos se multiplican por el zoom (para que sigan viendo el ancho «de
// verdad») y en el CSS las vw/vh van divididas por --k.

const KEY = 'chordbook-big'; // fuera de «chordbook.»: no se migra a IndexedDB (se lee antes)
const original = new WeakMap(); // CSSMediaRule → condición original
let k = 1;

export const bigOn = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
/** Zoom aplicado ahora (1 si la interfaz grande está apagada). */
export const uiZoom = () => k;

// Lo que hace falta para que la app ocupe el ancho real de la pantalla (mínimo 1,25).
const factor = () => Math.min(3, Math.max(1.25, innerWidth / (screen.width || innerWidth)));

function rescale(rules) {
  for (const r of rules) {
    if (!(r instanceof CSSMediaRule)) continue;
    if (!original.has(r)) original.set(r, r.media.mediaText);
    const text = original.get(r);
    r.media.mediaText = k === 1 ? text : text.replace(/(\d+(?:\.\d+)?)px/g, (_, n) => `${Math.round(n * k * 100) / 100}px`);
    rescale(r.cssRules);
  }
}

export function applyBig() {
  k = bigOn() ? factor() : 1;
  const h = document.documentElement;
  h.classList.toggle('big', k !== 1);
  h.style.zoom = k === 1 ? '' : String(k);
  h.style.setProperty('--k', String(k));
  for (const sheet of document.styleSheets) {
    let rules = null;
    try { rules = sheet.cssRules; } catch { /* hoja de otro origen */ }
    if (rules) rescale(rules);
  }
  dispatchEvent(new Event('bigui'));
}

export function setBig(on) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* sin sitio */ }
  applyBig();
}

// Al girar el móvil cambia el ancho de la pantalla.
addEventListener('resize', () => {
  if (bigOn() && Math.abs(factor() - k) > 0.01) applyBig();
});
