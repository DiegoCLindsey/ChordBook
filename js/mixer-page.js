/**
 * Ventana del mezclador. Captura el audio de la pestaña de ChordBook (con lo que suene en su
 * reproductor de Spotify o YouTube), la deja en silencio y suena aquí, pasado por las zonas elegidas.
 * Tiene que ser otra ventana: si ChordBook se capturase a sí misma, también capturaría lo que
 * suena filtrado (y se acoplaría) o lo dejaría en silencio con el resto.
 *
 * Habla con la app por el canal 'chordbook-mixer': recibe la canción que suena con sus zonas
 * (song.mix) y le manda los cambios (zonas, rejilla de ayuda, mapa de calor) para que los guarde
 * con la canción. Lo elegido (lo que suena) es de esta ventana y no se guarda.
 */
import {
  newMix, mixFrom, savedOf, engineParams, hz, canAddF, canAddP, addF, addP, removeF, removeP, moveF, moveP, setCuts,
  snapLines, addZone, addRect, setRect, removeRect, removeZone, renameZone, toggleZone, invert, clearSel,
  setGain, mergeZones, chosen, GMIN, GMAX,
  proposeCuts, mergeHeat, heatValues, HEAT_F, HEAT_P, FMIN, FMAX, MIX_V, mixerSupport,
} from './mixer.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
try { localStorage.removeItem('chordbook.mixer'); } catch { /* la rejilla suelta de antes */ }

let mix = newMix();
let songId = null; // canción de la rejilla (null: ninguna, no se guarda)
let lastSaved = 'null'; // la rejilla tal como la tiene la app (para no pisar lo que llega con lo que mandamos)
const bySong = new Map(); // id → mezcla, para volver a una canción con lo marcado
// «Aislar» quita lo no seleccionado; «Realzar» lo deja más bajo. Se recuerda en este navegador.
let soft = false;
try { soft = localStorage.getItem('chordbook.mixer.soft') === '1'; } catch { /* aislar */ }

const chan = 'BroadcastChannel' in window ? new BroadcastChannel('chordbook-mixer') : null;
const say = (m) => chan?.postMessage(m);

// ---------- Audio ----------
let ac = null, node = null, stream = null, source = null, inL, inR, outL, outR;

/** Lo elegido cambió: al motor y a los botones. */
function push() {
  const params = engineParams(mix, soft);
  node?.port.postMessage(params);
  renderZones();
  const n = chosen(mix).length, mg = $('#mx-merge');
  mg.disabled = n < 2;
  mg.title = n < 2 ? 'Elige dos zonas o más para juntarlas en una' : `Juntar las ${n} zonas elegidas en una`;
  $('#mx-inv').setAttribute('aria-pressed', String(!!mix.inv));
  document.querySelectorAll('[data-f]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.f === 'realzar') === soft)));
}

/** Lo guardado cambió (zonas, rejilla o mapa): además, a la app para que la guarde con la canción. */
let saveTimer = 0;
function changed(now = false, keepUndo = false) {
  if (!keepUndo && undo) { undo = null; $('#mx-undo').hidden = true; }
  push();
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!songId) return;
  if (now) sendMix(); else saveTimer = setTimeout(sendMix, 400);
}
function sendMix() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (appOld) return;
  const saved = savedOf(mix);
  lastSaved = JSON.stringify(saved);
  say({ type: 'mix', v: MIX_V, id: songId, mix: saved });
}

/**
 * ¿La app es de esta versión? Si es más nueva, esta ventana se recarga (una vez) para ponerse al
 * día; si es más vieja, avisa y no le manda nada hasta que se recargue.
 */
let appOld = false;
function sameVersion(v) {
  const n = Number(v) || 0;
  if (n === MIX_V) {
    if (appOld) { appOld = false; $('#mx-err').hidden = true; }
    return true;
  }
  if (n > MIX_V) {
    let tried = null;
    try { tried = sessionStorage.getItem('chordbook.mixer.reload'); sessionStorage.setItem('chordbook.mixer.reload', String(n)); } catch { /* sin recargar */ }
    if (tried !== String(n)) { location.reload(); return false; }
    error('ChordBook se ha actualizado: cierra esta ventana y vuelve a abrir el mezclador.');
  } else error('Esta ventana es de una versión más nueva que ChordBook: recarga la pestaña de ChordBook para que se guarden las zonas.');
  appOld = n < MIX_V;
  return false;
}

// ---------- Mapa de calor ----------
// El motor suma lo que oye y lo manda dos veces por segundo (live); se junta con lo guardado de la
// canción y se guarda (en este navegador, ver localHeat en app.js) al cambiar de canción, al parar, al cerrar y, escuchando, cada minuto.
let live = { heat: null, secs: 0 };
let heatShown = null; // valores que se pintan (lo guardado más lo de ahora)
let undo = null; // la mezcla de antes de «Proponer cortes»
function currentHeat() { return mergeHeat(mix.heat || null, live.heat, live.secs); }
function heatChanged() {
  heatShown = heatImage(heatValues(currentHeat()));
  const has = !!heatShown;
  $('#mx-propose').disabled = !has;
  $('#mx-reheat').disabled = !has && !live.secs;
  $('#mx-undo').hidden = !undo;
}
function resetLive() {
  live = { heat: null, secs: 0 };
  node?.port.postMessage({ cmd: 'heatReset' });
}
/** Pasa lo escuchado al mapa de la canción y lo guarda. */
function flushHeat() {
  if (live.secs >= 3 && songId) {
    mix = { ...mix, heat: currentHeat() };
    resetLive();
    changed(true, true);
  }
  heatChanged();
}
setInterval(() => { if (stream && live.secs >= 10) flushHeat(); }, 60000);
$('#mx-propose').addEventListener('click', () => {
  const cuts = proposeCuts(currentHeat());
  if (!cuts) return;
  const before = mix;
  mix = setCuts(mix, cuts.fc, cuts.pc);
  changed(true);
  undo = before;
  heatChanged();
});
$('#mx-undo').addEventListener('click', () => {
  if (!undo) return;
  mix = { ...undo, heat: mix.heat };
  undo = null;
  changed(true);
  heatChanged();
});
$('#mx-reheat').addEventListener('click', () => {
  const { heat, ...rest } = mix;
  mix = rest;
  resetLive();
  changed(true);
  heatChanged();
});

/** Imagen del mapa (HEAT_P × HEAT_F, agudos arriba): en cada franja, lo relativo a su máximo, algo atenuado si la franja suena poco. */
const heatCanvas = document.createElement('canvas');
heatCanvas.width = HEAT_P; heatCanvas.height = HEAT_F;
function heatImage(h) {
  if (!h) return null;
  const rows = Array.from({ length: HEAT_F }, (_, f) => h.subarray(f * HEAT_P, (f + 1) * HEAT_P));
  const sums = rows.map((r) => r.reduce((t, v) => t + v, 0)), top = Math.max(...sums);
  const img = new ImageData(HEAT_P, HEAT_F);
  rows.forEach((r, f) => {
    const max = Math.max(...r), w = top > 0 ? (sums[f] / top) ** 0.3 : 0;
    for (let p = 0; p < HEAT_P; p++) {
      const v = max > 0 ? (r[p] / max) ** 0.8 * w : 0, o = ((HEAT_F - 1 - f) * HEAT_P + p) * 4;
      img.data[o] = 255; img.data[o + 1] = Math.round(90 + 140 * v); img.data[o + 2] = Math.round(54 + 100 * v); img.data[o + 3] = Math.round(220 * v);
    }
  });
  heatCanvas.getContext('2d').putImageData(img, 0, 0);
  return heatCanvas;
}

/** Llega la canción que suena (o la misma con la rejilla cambiada en otro sitio). */
function useSong(m) {
  $('#mx-song').textContent = m.title ? `${m.title}${m.artist ? ` · ${m.artist}` : ''}` : '';
  const incoming = JSON.stringify(m.mix ?? null);
  if ((m.id || null) !== songId) {
    if (songId) {
      flushHeat();
      if (saveTimer) sendMix();
      bySong.set(songId, mix);
    }
    resetLive();
    undo = null;
    songId = m.id || null;
    const kept = songId && bySong.get(songId);
    mix = kept && JSON.stringify(savedOf(kept)) === incoming ? kept : mixFrom(m.mix);
    lastSaved = incoming;
    hover = drag = edit = null;
    addTo = hoverZone = gainK = -1;
    push();
    heatChanged();
  } else if (incoming !== lastSaved) {
    // Cambiada fuera (otro dispositivo, o la app no la pudo guardar): se coge; lo marcado sigue si encaja.
    const next = mixFrom(m.mix);
    if (next.sel.length === mix.sel.length) next.sel = mix.sel;
    mix = next;
    lastSaved = incoming;
    push();
    heatChanged();
  }
}

async function engine() {
  if (node) return;
  ac ||= new AudioContext({ latencyHint: 'playback' });
  await ac.audioWorklet.addModule('js/sep-worklet.js');
  node = new AudioWorkletNode(ac, 'sep', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  const an = () => { const x = ac.createAnalyser(); x.fftSize = 4096; x.smoothingTimeConstant = 0.6; return x; };
  const sOut = ac.createChannelSplitter(2);
  outL = an(); outR = an();
  sOut.connect(outL, 0); sOut.connect(outR, 1);
  node.connect(sOut);
  node.connect(ac.destination);
  node.port.postMessage(engineParams(mix, soft));
  node.port.onmessage = (e) => { if (e.data?.heat) { live = e.data; heatChanged(); } };
}

/** Conecta un flujo de audio estéreo al motor (la captura, o uno de prueba). */
async function listen(s) {
  await engine();
  await ac.resume();
  source?.disconnect();
  stream = s;
  source = ac.createMediaStreamSource(s);
  const an = () => { const x = ac.createAnalyser(); x.fftSize = 4096; x.smoothingTimeConstant = 0.6; return x; };
  const sIn = ac.createChannelSplitter(2);
  inL = an(); inR = an();
  source.connect(sIn); sIn.connect(inL, 0); sIn.connect(inR, 1);
  source.connect(node);
  for (const t of s.getAudioTracks()) t.addEventListener('ended', stop);
  status();
}

function stop() {
  for (const t of stream?.getTracks() || []) t.stop();
  source?.disconnect();
  stream = null; source = null; inL = inR = null;
  flushHeat();
  status();
}

// Audio tal cual: sin los retoques de micrófono (cancelación de eco, ruido, volumen automático).
// Con ellos, Chrome lo pasa a mono (adiós a la posición) y la cancelación de eco se come la música
// que sale por los altavoces (chisporrotea). Tienen que ir en la petición: después ya no se quitan.
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 };
let plain = false; // si este Chrome no arranca así, la siguiente vez se pide sin más

async function start() {
  $('#mx-err').hidden = true;
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser', frameRate: 1, width: 320, height: 240 },
      audio: plain ? { suppressLocalAudioPlayback: true } : { suppressLocalAudioPlayback: true, ...RAW },
      preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'exclude', surfaceSwitching: 'include', monitorTypeSurfaces: 'exclude',
    });
  } catch (e) {
    if (e?.name === 'NotAllowedError') return; // cancelado
    if (!plain && ['NotReadableError', 'OverconstrainedError', 'TypeError'].includes(e?.name)) {
      plain = true;
      error('Chrome no ha podido dar el audio sin retocar. Vuelve a pulsar «Empezar» para intentarlo de la otra forma (puede sonar en mono).');
    } else error('No se ha podido capturar la pestaña. Vuelve a intentarlo.');
    return;
  }
  const track = s.getAudioTracks()[0];
  if (!track) {
    for (const t of s.getTracks()) t.stop();
    error('Esa pestaña se ha compartido sin audio: vuelve a pulsar «Empezar» y deja marcado «Compartir también el audio de la pestaña».');
    return;
  }
  // El vídeo no hace falta para nada, pero si se para, Chrome podría dar por acabada la captura.
  await listen(s);
  const st = track.getSettings?.() || {};
  if (st.channelCount === 1) error('Chrome está dando el audio en mono: lo de izquierda, centro y derecha no se distingue (las franjas de frecuencia sí funcionan).');
  else if (st.echoCancellation || st.noiseSuppression) error('Chrome está retocando el audio (cancelación de eco o de ruido): puede chisporrotear.');
}

function error(msg) {
  const e = $('#mx-err');
  e.textContent = msg;
  e.hidden = false;
}

function status() {
  const on = !!stream;
  $('#mx-status').innerHTML = on
    ? '<span class="live">Filtrando ChordBook</span><button type="button" id="mx-stop">Parar</button>'
    : '<button type="button" id="mx-start" class="mx-start">Empezar</button>';
  say({ type: 'on', on });
}

$('#mx-status').addEventListener('click', (e) => {
  if (e.target.closest('#mx-start')) start();
  else if (e.target.closest('#mx-stop')) stop();
});
$('#mx-inv').addEventListener('click', () => { mix = invert(mix); push(); });
$('#mx-merge').addEventListener('click', () => {
  const ks = chosen(mix);
  if (ks.length < 2) return;
  mix = mergeZones(mix, ks);
  addTo = gainK = hoverZone = -1;
  changed(true);
});
$('#mx-all').addEventListener('click', () => { mix = clearSel(mix); push(); });
document.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
  soft = b.dataset.f === 'realzar';
  try { localStorage.setItem('chordbook.mixer.soft', soft ? '1' : '0'); } catch { /* da igual */ }
  push();
}));

// ---------- Zonas (chips) ----------
// Pulsar: se oye (o deja de oírse). Doble clic: cambiar el nombre. +: añadir otro recuadro a la
// zona (el siguiente que se dibuje). ×: quitarla.
const COLORS = ['#ff6b4a', '#4ab3ff', '#ffd24a', '#7be07b', '#c78bff', '#ff8fc8', '#4ae0d2', '#ffa64a'];
const colorOf = (k) => COLORS[k % COLORS.length];
const dbText = (g) => (g ? `${g > 0 ? '+' : '−'}${Math.abs(g)} dB` : '0 dB');
let edit = null; // { k }: cambiando el nombre de una zona
let addTo = -1; // zona a la que va el siguiente recuadro (-1: zona nueva)
let hoverZone = -1;
let zonesShape = '';
function renderZones() {
  const el = $('#mx-tags');
  // Si solo cambia lo elegido, se actualiza en su sitio: rehacerlas a cada clic rompería el doble clic.
  const shape = JSON.stringify([mix.zones.map((z) => z.name), edit, addTo]);
  if (shape === zonesShape) {
    el.querySelectorAll('.mx-tag').forEach((x) => {
      const k = Number(x.dataset.k), z = mix.zones[k], g = x.querySelector('.mx-tag-g');
      x.querySelector('.mx-tag-b').setAttribute('aria-pressed', String(!!mix.sel[k]));
      g.textContent = dbText(z.gain); g.classList.toggle('on', !!z.gain);
      g.setAttribute('aria-label', `Volumen de «${z.name}»: ${dbText(z.gain)}`);
    });
    gainPop();
    return;
  }
  zonesShape = shape;
  el.innerHTML = mix.zones.map((z, k) => (edit?.k === k
    ? `<input id="mx-name" class="mx-name" maxlength="40" value="${esc(z.name)}" placeholder="Nombre" aria-label="Nombre de la zona" style="--c:${colorOf(k)}">`
    : `<span class="mx-tag" data-k="${k}" style="--c:${colorOf(k)}"><button type="button" class="mx-tag-b" aria-pressed="${!!mix.sel[k]}" title="Doble clic para cambiar el nombre">${esc(z.name)}</button>`
      + `<button type="button" class="mx-tag-g${z.gain ? ' on' : ''}" aria-label="Volumen de «${esc(z.name)}»: ${dbText(z.gain)}" title="Volumen (o la rueda del ratón encima)">${dbText(z.gain)}</button>`
      + `<button type="button" class="mx-tag-r" aria-pressed="${addTo === k}" aria-label="Añadir otro recuadro a «${esc(z.name)}»" title="Añadir otro recuadro">+</button>`
      + `<button type="button" class="mx-tag-x" aria-label="Quitar la zona «${esc(z.name)}»" title="Quitar">×</button></span>`)).join('');
  const inp = $('#mx-name');
  if (inp) { inp.focus(); inp.select(); }
  gainPop();
}

// Volumen de una zona: el botón de dB abre un deslizador; la rueda del ratón (encima del botón o
// del recuadro) sube o baja de 1 en 1; doble clic en el deslizador lo deja a 0.
let gainK = -1;
function gainPop() {
  const pop = $('#mx-gain'), z = mix.zones[gainK], chip = document.querySelector(`.mx-tag[data-k="${gainK}"]`);
  if (!z || !chip) { pop.hidden = true; gainK = -1; return; }
  pop.hidden = false;
  pop.style.setProperty('--c', colorOf(gainK));
  $('#mx-gain-name').textContent = z.name;
  $('#mx-gain-v').textContent = dbText(z.gain);
  const r = $('#mx-gain-r');
  if (Number(r.value) !== (z.gain || 0)) r.value = z.gain || 0;
  const cr = chip.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, cr.left + cr.width / 2 - w / 2))}px`;
  pop.style.top = `${Math.max(8, cr.top - h - 8)}px`;
}
function gainTo(k, db) {
  const before = mix;
  mix = setGain(mix, k, db);
  if (mix !== before) changed();
}
$('#mx-gain-r').min = GMIN; $('#mx-gain-r').max = GMAX;
$('#mx-gain-r').addEventListener('input', (e) => gainTo(gainK, Number(e.target.value)));
$('#mx-gain-r').addEventListener('dblclick', () => gainTo(gainK, 0));
$('#mx-gain-0').addEventListener('click', () => gainTo(gainK, 0));
document.addEventListener('pointerdown', (e) => {
  if (gainK >= 0 && !e.target.closest('#mx-gain, .mx-tag-g')) { gainK = -1; gainPop(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && gainK >= 0) { gainK = -1; gainPop(); } });
addEventListener('resize', gainPop);
const wheelGain = (k, e) => { e.preventDefault(); gainTo(k, (mix.zones[k].gain || 0) + (e.deltaY < 0 ? 1 : -1)); };
$('#mx-tags').addEventListener('wheel', (e) => {
  const g = e.target.closest('.mx-tag-g');
  if (g) wheelGain(Number(g.closest('[data-k]').dataset.k), e);
}, { passive: false });

function commitEdit(ok) {
  const inp = $('#mx-name');
  if (!edit || !inp) return;
  const k = edit.k, v = inp.value;
  edit = null;
  if (ok && v.trim() && v.trim() !== mix.zones[k]?.name) { mix = renameZone(mix, k, v); changed(true); } else renderZones();
}
$('#mx-tags').addEventListener('click', (e) => {
  const k = Number(e.target.closest('[data-k]')?.dataset.k);
  if (e.target.closest('.mx-tag-x')) { mix = removeZone(mix, k); hoverZone = addTo = gainK = -1; changed(true); }
  else if (e.target.closest('.mx-tag-g')) { gainK = gainK === k ? -1 : k; gainPop(); }
  else if (e.target.closest('.mx-tag-r')) { addTo = addTo === k ? -1 : k; renderZones(); }
  else if (e.target.closest('.mx-tag-b')) { mix = toggleZone(mix, k); push(); }
});
$('#mx-tags').addEventListener('dblclick', (e) => {
  const b = e.target.closest('.mx-tag-b');
  if (!b) return;
  edit = { k: Number(b.closest('[data-k]').dataset.k) }; // los dos clics ya se han anulado
  renderZones();
});
$('#mx-tags').addEventListener('keydown', (e) => {
  if (e.target.id !== 'mx-name') return;
  if (e.key === 'Enter') { e.preventDefault(); commitEdit(true); } else if (e.key === 'Escape') { e.preventDefault(); commitEdit(false); }
});
$('#mx-tags').addEventListener('focusout', (e) => { if (e.target.id === 'mx-name') commitEdit(true); });
$('#mx-tags').addEventListener('pointerover', (e) => { hoverZone = Number(e.target.closest('.mx-tag')?.dataset.k ?? -1); });
$('#mx-tags').addEventListener('pointerleave', () => { hoverZone = -1; });

if (chan) {
  chan.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'song') { if (sameVersion(m.v) || appOld) useSong(m); }
    else if (m.type === 'hi') say({ type: 'hello', v: MIX_V });
    else if (m.type === 'ask') say({ type: 'on', on: !!stream });
  };
  say({ type: 'hello', v: MIX_V });
}
window.addEventListener('pagehide', () => { flushHeat(); if (saveTimer) sendMix(); say({ type: 'on', on: false }); });

if (!mixerSupport().ok) error('Este navegador no puede capturar el audio de una pestaña: abre ChordBook en Chrome o Edge en el ordenador.');

// ---------- Plano ----------
// Arrastrar en un hueco: recuadra una zona nueva (o otro recuadro de la zona con + pulsado). Pulsar
// un recuadro: se oye o no su zona. Arrastrarlo: moverlo; por los bordes: estirarlo; fuera del
// plano: quitarlo. Los bordes se pegan a la rejilla de ayuda y a los de los otros recuadros.
// La rejilla, desde los márgenes: arrastrar sus líneas (fuera, se quitan), pulsar para añadir una,
// doble clic para quitarla.
const cv = $('#mx-map'), g2 = cv.getContext('2d');
let W = 0, H = 0;
const GL = 58, GB = 32, TOP = 6, RIGHT = 6, EDGE = 6, SNAP = 10;
new ResizeObserver(() => {
  const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
  W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); g2.setTransform(d, 0, 0, d, 0, 0);
}).observe(cv);
const x0 = () => GL, x1 = () => W - RIGHT, y0 = () => TOP, y1 = () => H - GB;
const xOf = (p) => x0() + ((p + 1) / 2) * (x1() - x0());
const pOf = (x) => ((x - x0()) / (x1() - x0())) * 2 - 1;
const yOf = (f) => y1() - (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * (y1() - y0());
const fOf = (y) => FMIN * (FMAX / FMIN) ** ((y1() - y) / (y1() - y0()));
const clampX = (x) => Math.min(x1(), Math.max(x0(), x)), clampY = (y) => Math.min(y1(), Math.max(y0(), y));
const box = ([p0, p1, f0, f1]) => [xOf(p0), xOf(p1), yOf(f1), yOf(f0)]; // izq, der, arriba, abajo (px)
const rectOf = (l, r, t, b) => [pOf(l), pOf(r), fOf(b), fOf(t)];

/** Líneas a las que se pegan los bordes (px): la rejilla, los bordes del plano y los otros recuadros. */
function guides(skip) {
  const s = snapLines(mix), xs = s.p.map(xOf), ys = s.f.map(yOf);
  mix.zones.forEach((z, k) => z.rects.forEach((rc, j) => {
    if (skip && skip.k === k && skip.j === j) return;
    const [l, r, t, b] = box(rc);
    xs.push(l, r); ys.push(t, b);
  }));
  return { xs, ys };
}
const near = (v, list) => { let best = null; for (const c of list) if (Math.abs(c - v) <= SNAP && (best === null || Math.abs(c - v) < Math.abs(best - v))) best = c; return best; };
const snap = (v, list, free) => (free ? v : near(v, list) ?? v);

function hit(x, y) {
  const inPlot = x >= x0() - EDGE && x <= x1() + EDGE && y >= y0() - EDGE && y <= y1() + EDGE;
  if (inPlot) {
    for (let k = mix.zones.length - 1; k >= 0; k--) {
      for (let j = mix.zones[k].rects.length - 1; j >= 0; j--) {
        const [l, r, t, b] = box(mix.zones[k].rects[j]);
        if (x < l - EDGE || x > r + EDGE || y < t - EDGE || y > b + EDGE) continue;
        const e = { l: Math.abs(x - l) <= EDGE, r: Math.abs(x - r) <= EDGE, t: Math.abs(y - t) <= EDGE, b: Math.abs(y - b) <= EDGE };
        if (e.l && e.r) e.l = x < (l + r) / 2, e.r = !e.l; // muy estrecho: el borde más cerca
        if (e.t && e.b) e.t = y < (t + b) / 2, e.b = !e.t;
        if (e.l || e.r || e.t || e.b) return { kind: 'edge', k, j, e };
        return { kind: 'rect', k, j };
      }
    }
  }
  // Las líneas de la rejilla se cogen por los márgenes (dentro del plano se dibujan zonas).
  for (let i = 0; i < mix.fc.length; i++) if (Math.abs(y - yOf(mix.fc[i])) < 7 && x < x0()) return { kind: 'fcut', i };
  for (let i = 0; i < mix.pc.length; i++) if (Math.abs(x - xOf(mix.pc[i])) < 7 && y > y1()) return { kind: 'pcut', i };
  if (x >= x0() && x <= x1() && y >= y0() && y <= y1()) return { kind: 'empty' };
  if (x < x0() && y >= y0() && y <= y1()) return { kind: 'addf', f: fOf(y) };
  if (y > y1() && x >= x0() && x <= x1()) return { kind: 'addp', p: pOf(x) };
  return null;
}
const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const outside = (x, y) => x < x0() - 26 || x > x1() + 26 || y < y0() - 20 || y > y1() + 26;

let hover = null, drag = null;
const CURSOR = { fcut: 'ns-resize', pcut: 'ew-resize', rect: 'move', empty: 'crosshair' };
function cursor(h) {
  if (!h) return 'default';
  if (h.kind === 'edge') { const { l, r, t, b } = h.e; return (l || r) && (t || b) ? ((l && t) || (r && b) ? 'nwse-resize' : 'nesw-resize') : l || r ? 'ew-resize' : 'ns-resize'; }
  if (h.kind === 'addf') return canAddF(mix, h.f) ? 'copy' : 'not-allowed';
  if (h.kind === 'addp') return canAddP(mix, h.p) ? 'copy' : 'not-allowed';
  return CURSOR[h.kind] || 'default';
}

cv.addEventListener('pointermove', (e) => {
  const [x, y] = at(e);
  if (!drag) { hover = hit(x, y); cv.style.cursor = cursor(hover); return; }
  const free = e.altKey; // con Alt, sin pegarse
  if (drag.kind === 'fcut') { drag.out = y > y1() + 26 || y < y0() - 4 || x > x1() + 30; mix = moveF(mix, drag.i, fOf(y)); push(); return; }
  if (drag.kind === 'pcut') { drag.out = x < x0() - 26 || x > x1() + 4 || y < y0() - 20; mix = moveP(mix, drag.i, pOf(x)); push(); return; }
  if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 4) return; // aún es un clic
  drag.moved = true;
  const { xs, ys } = guides(drag.kind === 'draw' ? null : drag);
  if (drag.kind === 'draw') {
    const ax = snap(clampX(drag.x), xs, free), ay = snap(clampY(drag.y), ys, free);
    const bx = snap(clampX(x), xs, free), by = snap(clampY(y), ys, free);
    drag.rect = rectOf(Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by));
    return;
  }
  let [l, r, t, b] = drag.box;
  const dx = x - drag.x, dy = y - drag.y;
  if (drag.kind === 'rect') {
    drag.out = outside(x, y);
    // Se mueve entero; se pega por el borde que quede más cerca de una guía.
    let nl = l + dx, nt = t + dy;
    nl = Math.min(x1() - (r - l), Math.max(x0(), nl)); nt = Math.min(y1() - (b - t), Math.max(y0(), nt));
    if (!free) {
      const sl = near(nl, xs), sr = near(nl + r - l, xs), st = near(nt, ys), sb = near(nt + b - t, ys);
      const ox = [sl !== null ? sl - nl : null, sr !== null ? sr - (nl + r - l) : null].filter((v) => v !== null).sort((u, v) => Math.abs(u) - Math.abs(v))[0] ?? 0;
      const oy = [st !== null ? st - nt : null, sb !== null ? sb - (nt + b - t) : null].filter((v) => v !== null).sort((u, v) => Math.abs(u) - Math.abs(v))[0] ?? 0;
      nl += ox; nt += oy;
    }
    [l, r, t, b] = [nl, nl + r - l, nt, nt + b - t];
  } else {
    const { e: ed } = drag;
    if (ed.l) l = snap(clampX(l + dx), xs, free);
    if (ed.r) r = snap(clampX(r + dx), xs, free);
    if (ed.t) t = snap(clampY(t + dy), ys, free);
    if (ed.b) b = snap(clampY(b + dy), ys, free);
  }
  const before = mix;
  mix = setRect(drag.base, drag.k, drag.j, rectOf(Math.min(l, r), Math.max(l, r), Math.min(t, b), Math.max(t, b)));
  if (mix === drag.base) mix = before; // demasiado pequeño: se queda como iba
  push();
});
cv.addEventListener('pointerleave', () => { if (!drag) hover = null; });
cv.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const [x, y] = at(e), h = hit(x, y);
  hover = h;
  if (!h) return;
  if (h.kind === 'fcut' || h.kind === 'pcut') drag = { ...h, out: false };
  else if (h.kind === 'empty') drag = { kind: 'draw', x, y, moved: false, rect: null };
  else if (h.kind === 'rect' || h.kind === 'edge') drag = { ...h, x, y, moved: false, out: false, base: mix, box: box(mix.zones[h.k].rects[h.j]) };
  else {
    if (h.kind === 'addf') mix = addF(mix, h.f);
    else if (h.kind === 'addp') mix = addP(mix, h.p);
    changed(true);
    return;
  }
  cv.setPointerCapture(e.pointerId);
});
const removeCut = (kind, i) => { mix = kind === 'fcut' ? removeF(mix, i) : removeP(mix, i); hover = null; changed(true); };
cv.addEventListener('pointerup', () => {
  const d = drag;
  drag = null;
  if (!d) return;
  if (d.kind === 'fcut' || d.kind === 'pcut') { if (d.out) removeCut(d.kind, d.i); else changed(true); return; }
  if (d.kind === 'draw') {
    if (!d.rect) return;
    const n = mix.zones.length;
    if (addTo >= 0 && mix.zones[addTo]) { mix = addRect(mix, addTo, d.rect); if (!mix.sel[addTo]) mix = toggleZone(mix, addTo); addTo = -1; changed(true); }
    else { mix = addZone(mix, d.rect); if (mix.zones.length > n) edit = { k: n }; changed(true); }
    return;
  }
  if (!d.moved) { mix = toggleZone(d.base, d.k); push(); return; } // un clic
  if (d.out) { mix = removeRect(d.base, d.k, d.j); hoverZone = -1; addTo = -1; hover = null; }
  changed(true);
});
cv.addEventListener('dblclick', (e) => {
  const h = hit(...at(e));
  if (h?.kind === 'fcut' || h?.kind === 'pcut') removeCut(h.kind, h.i);
  else if (h?.kind === 'rect') { edit = { k: h.k }; renderZones(); } // los dos clics ya se han anulado: a cambiarle el nombre
});
cv.addEventListener('wheel', (e) => {
  const h = hit(...at(e));
  if (h?.kind === 'rect' || h?.kind === 'edge') wheelGain(h.k, e);
}, { passive: false });
cv.addEventListener('contextmenu', (e) => {
  const h = hit(...at(e));
  if (h?.kind !== 'rect' && h?.kind !== 'edge') return;
  e.preventDefault();
  mix = removeRect(mix, h.k, h.j);
  hover = null; hoverZone = addTo = -1;
  changed(true);
});

function zones() {
  const any = mix.sel.some(Boolean);
  mix.zones.forEach((z, k) => {
    const c = colorOf(k), on = !!mix.sel[k], hl = hoverZone === k || ((hover?.kind === 'rect' || hover?.kind === 'edge') && hover.k === k);
    g2.save();
    z.rects.forEach((rc, j) => {
      const [l, r, t, b] = box(rc);
      g2.globalAlpha = on ? (mix.inv ? 0.12 : 0.3) : any ? 0.07 : 0.14;
      g2.fillStyle = c; g2.fillRect(l, t, r - l, b - t);
      g2.globalAlpha = on || hl ? 1 : 0.7;
      g2.strokeStyle = c; g2.lineWidth = on ? 2 : 1.25; g2.setLineDash(on ? [] : [5, 4]);
      g2.strokeRect(l + 0.5, t + 0.5, r - l - 1, b - t - 1);
      if (hl) { g2.setLineDash([]); g2.strokeStyle = '#eceef3'; g2.lineWidth = 1; g2.strokeRect(l + 3, t + 3, r - l - 6, b - t - 6); }
      if (!j && r - l > 30 && b - t > 18) {
        g2.globalAlpha = 1; g2.fillStyle = on ? '#fff' : c; g2.font = '600 12px system-ui, sans-serif';
        g2.save(); g2.beginPath(); g2.rect(l, t, r - l, b - t); g2.clip(); g2.fillText(z.gain ? `${z.name} ${dbText(z.gain)}` : z.name, l + 6, t + 15); g2.restore();
      }
    });
    g2.restore();
  });
  if (drag?.kind === 'draw' && drag.rect) {
    const [l, r, t, b] = box(drag.rect), c = addTo >= 0 ? colorOf(addTo) : colorOf(mix.zones.length);
    g2.save(); g2.globalAlpha = 0.25; g2.fillStyle = c; g2.fillRect(l, t, r - l, b - t);
    g2.globalAlpha = 1; g2.strokeStyle = c; g2.lineWidth = 2; g2.setLineDash([6, 4]); g2.strokeRect(l + 0.5, t + 0.5, r - l - 1, b - t - 1); g2.restore();
  }
  if (!mix.zones.length && !drag) {
    g2.fillStyle = 'rgba(236,238,243,.5)'; g2.font = '13px system-ui, sans-serif'; g2.textAlign = 'center';
    g2.fillText('Arrastra para recuadrar lo que quieras oír', (x0() + x1()) / 2, y0() + 22); g2.textAlign = 'left';
  }
}
function axes() {
  g2.font = '12px system-ui, sans-serif'; g2.fillStyle = '#7d8396';
  for (const f of [50, 100, 250, 500, 1000, 2500, 5000, 10000]) if (mix.fc.every((g) => Math.abs(yOf(g) - yOf(f)) > 14)) g2.fillText(hz(f), 4, yOf(f) + 4);
  g2.fillStyle = '#a7adbd'; g2.font = '13px system-ui, sans-serif';
  g2.fillText('Izquierda', x0() + 4, H - 10);
  g2.textAlign = 'center'; g2.fillText('Centro', xOf(0), H - 10);
  g2.textAlign = 'right'; g2.fillText('Derecha', x1() - 4, H - 10); g2.textAlign = 'left';
  // La rejilla de ayuda: líneas finas a trazos.
  const line = (kind, i) => {
    const act = (drag?.kind === kind && drag.i === i) || (hover?.kind === kind && hover.i === i), out = drag?.kind === kind && drag.i === i && drag.out;
    g2.strokeStyle = out ? '#ff5a36' : act ? '#ffd2c6' : 'rgba(255,177,158,.38)'; g2.lineWidth = act ? 1.5 : 1;
    g2.setLineDash(out ? [6, 5] : act ? [] : [4, 4]);
    g2.fillStyle = out ? '#ff5a36' : act ? '#ffd2c6' : '#c9a196';
    return out;
  };
  mix.fc.forEach((f, i) => {
    const y = yOf(f), out = line('fcut', i);
    g2.beginPath(); g2.moveTo(x0() - 4, y); g2.lineTo(x1(), y); g2.stroke(); g2.setLineDash([]);
    g2.font = '600 12px system-ui, sans-serif'; g2.fillText(out ? 'quitar' : hz(f), 4, y + 4);
  });
  mix.pc.forEach((p, i) => {
    const x = xOf(p), out = line('pcut', i);
    g2.beginPath(); g2.moveTo(x, y0()); g2.lineTo(x, y1() + 6); g2.stroke(); g2.setLineDash([]);
    g2.beginPath(); g2.arc(x, y1() + 6, 3.5, 0, Math.PI * 2); g2.fill();
    if (out) { g2.font = '600 12px system-ui, sans-serif'; g2.textAlign = 'center'; g2.fillText('quitar', x, y1() + 22); g2.textAlign = 'left'; }
  });
  g2.lineWidth = 1;
  const ghost = (ax, ay, bx, by, label, lx, ly, align) => {
    g2.strokeStyle = 'rgba(255,255,255,.35)'; g2.setLineDash([3, 4]);
    g2.beginPath(); g2.moveTo(ax, ay); g2.lineTo(bx, by); g2.stroke(); g2.setLineDash([]);
    g2.fillStyle = '#eceef3'; g2.font = '600 12px system-ui, sans-serif'; g2.textAlign = align; g2.fillText(label, lx, ly); g2.textAlign = 'left';
  };
  if (!drag && hover?.kind === 'addf' && canAddF(mix, hover.f)) { const y = yOf(hover.f); ghost(x0(), y, x1(), y, `+ ${hz(hover.f)}`, 4, y + 4, 'left'); }
  if (!drag && hover?.kind === 'addp' && canAddP(mix, hover.p)) { const x = xOf(hover.p); ghost(x, y0(), x, y1(), '+ corte', x, y1() + 16, 'center'); }
  if (drag?.out && (drag.kind === 'rect')) { g2.fillStyle = '#ff5a36'; g2.font = '600 12px system-ui, sans-serif'; g2.fillText('soltar para quitar', x0() + 6, y1() - 8); }
}
let bL, bR;
function dots(aL, aR, color) {
  if (!bL || bL.length !== aL.frequencyBinCount) { bL = new Float32Array(aL.frequencyBinCount); bR = new Float32Array(aL.frequencyBinCount); }
  aL.getFloatFrequencyData(bL); aR.getFloatFrequencyData(bR);
  const bin = ac.sampleRate / aL.fftSize, minDb = -85;
  g2.fillStyle = color;
  for (let k = 2; k < bL.length; k++) {
    const f = k * bin, db = Math.max(bL[k], bR[k]);
    if (f < FMIN || f > FMAX || db < minDb) continue;
    const l = 10 ** (bL[k] / 20), r = 10 ** (bR[k] / 20), p = (r * r - l * l) / (r * r + l * l + 1e-12);
    const s = Math.min(5, 1 + (db - minDb) / 9);
    g2.globalAlpha = Math.min(1, 0.25 + (db - minDb) / 40);
    g2.fillRect(xOf(p * 0.97) - s / 2, yOf(f) - s / 2, s, s);
  }
  g2.globalAlpha = 1;
}
function draw() {
  requestAnimationFrame(draw);
  if (!W) return;
  g2.clearRect(0, 0, W, H);
  if (heatShown) { g2.imageSmoothingEnabled = true; g2.drawImage(heatShown, x0(), y0(), x1() - x0(), y1() - y0()); }
  zones();
  if (inL) { dots(inL, inR, 'rgba(180,186,204,.45)'); dots(outL, outR, '#ff6b4a'); }
  axes();
}
requestAnimationFrame(draw);
push();
heatChanged();
status();

// Para las pruebas: escuchar un flujo cualquiera en vez de una pestaña.
window.__mixer = { listen, get mix() { return mix; }, get live() { return live; }, get out() { return [outL, outR]; } };
