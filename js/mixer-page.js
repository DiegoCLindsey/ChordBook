/**
 * Ventana del mezclador. Captura el audio de la pestaña de ChordBook (con lo que suene en su
 * reproductor de Spotify o YouTube), la deja en silencio y suena aquí, pasado por la rejilla.
 * Tiene que ser otra ventana: si ChordBook se capturase a sí misma, también capturaría lo que
 * suena filtrado (y se acoplaría) o lo dejaría en silencio con el resto.
 *
 * Habla con la app por el canal 'chordbook-mixer': recibe la canción que suena con su rejilla
 * (song.mix) y le manda la rejilla cuando cambian los cortes o las etiquetas, para que la guarde
 * con la canción. Lo marcado (lo que suena) es de esta ventana y no se guarda.
 */
import {
  newMix, mixFrom, savedOf, engineParams, rowsOf, colsOf, rowSpan, colSpan, hz, canAddF, canAddP, addF, addP,
  removeF, removeP, moveF, moveP, toggleCell, invert, clearSel, tagOn, toggleTag, addTag, renameTag, removeTag,
  regrid, proposeCuts, mergeHeat, heatValues, HEAT_F, HEAT_P, FMIN, FMAX, mixerSupport,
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

/** Lo marcado cambió: al motor y a los botones. */
function push() {
  node?.port.postMessage(engineParams(mix, soft));
  renderTags();
  document.querySelectorAll('[data-f]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.f === 'realzar') === soft)));
}

/** La rejilla cambió (cortes o etiquetas): además, a la app para que la guarde con la canción. */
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
  const saved = savedOf(mix);
  lastSaved = JSON.stringify(saved);
  say({ type: 'mix', id: songId, mix: saved });
}

// ---------- Mapa de calor ----------
// El motor suma lo que oye y lo manda dos veces por segundo (live); se junta con lo guardado de la
// canción y se guarda con ella al cambiar de canción, al parar, al cerrar y, escuchando, cada minuto.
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
  mix = regrid(mix, cuts.fc, cuts.pc);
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
$('#mx-all').addEventListener('click', () => { mix = clearSel(mix); push(); });
document.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
  soft = b.dataset.f === 'realzar';
  try { localStorage.setItem('chordbook.mixer.soft', soft ? '1' : '0'); } catch { /* da igual */ }
  push();
}));

// ---------- Etiquetas ----------
// Pulsar: marca sus casillas (o las desmarca si ya estaban). «+ Etiqueta» guarda lo marcado con un
// nombre; doble clic para cambiarlo; × para quitarla.
let edit = null; // { k } cambiando el nombre de una; { k: -1 } poniéndolo a una nueva
let hoverTag = -1;
let tagsShape = '';
function renderTags() {
  const box = $('#mx-tags');
  // Si solo cambia lo marcado, se actualiza en su sitio: rehacerlas a cada clic rompería el doble clic.
  const shape = JSON.stringify([mix.tags.map((t) => t.name), edit]);
  if (shape === tagsShape) {
    box.querySelectorAll('.mx-tag').forEach((x) => x.querySelector('.mx-tag-b').setAttribute('aria-pressed', String(tagOn(mix, mix.tags[x.dataset.k]))));
    const add = $('#mx-add'), any = mix.sel.some(Boolean);
    if (add) { add.disabled = !any; add.title = any ? 'Guardar lo marcado con un nombre' : 'Marca casillas para guardarlas con un nombre'; }
    return;
  }
  tagsShape = shape;
  const input = (k, v) => `<input id="mx-name" class="mx-name" maxlength="40" value="${esc(v)}" placeholder="Nombre" aria-label="${k < 0 ? 'Nombre de la etiqueta' : 'Nuevo nombre'}">`;
  const any = mix.sel.some(Boolean);
  box.innerHTML = mix.tags.map((t, k) => (edit?.k === k ? input(k, t.name)
    : `<span class="mx-tag" data-k="${k}"><button type="button" class="mx-tag-b" aria-pressed="${tagOn(mix, t)}" title="Doble clic para cambiar el nombre">${esc(t.name)}</button><button type="button" class="mx-tag-x" aria-label="Quitar la etiqueta «${esc(t.name)}»" title="Quitar">×</button></span>`)).join('')
    + (edit?.k === -1 ? input(-1, '') : `<button type="button" class="mx-add" id="mx-add"${any ? '' : ' disabled'} title="${any ? 'Guardar lo marcado con un nombre' : 'Marca casillas para guardarlas con un nombre'}">+ Etiqueta</button>`);
  const inp = $('#mx-name');
  if (inp) { inp.focus(); inp.select(); }
}
function commitEdit(ok) {
  const inp = $('#mx-name');
  if (!edit || !inp) return;
  const k = edit.k, v = inp.value;
  edit = null;
  if (ok && v.trim()) { mix = k < 0 ? addTag(mix, v) : renameTag(mix, k, v); changed(true); } else renderTags();
}
$('#mx-tags').addEventListener('click', (e) => {
  const x = e.target.closest('.mx-tag-x'), b = e.target.closest('.mx-tag-b');
  if (e.target.closest('#mx-add')) { edit = { k: -1 }; renderTags(); return; }
  const k = Number(e.target.closest('[data-k]')?.dataset.k);
  if (x) { mix = removeTag(mix, k); hoverTag = -1; changed(true); }
  else if (b) { mix = toggleTag(mix, k); push(); }
});
$('#mx-tags').addEventListener('dblclick', (e) => {
  const b = e.target.closest('.mx-tag-b');
  if (!b) return;
  edit = { k: Number(b.closest('[data-k]').dataset.k) };
  renderTags();
});
$('#mx-tags').addEventListener('keydown', (e) => {
  if (e.target.id !== 'mx-name') return;
  if (e.key === 'Enter') { e.preventDefault(); commitEdit(true); } else if (e.key === 'Escape') { e.preventDefault(); commitEdit(false); }
});
$('#mx-tags').addEventListener('focusout', (e) => { if (e.target.id === 'mx-name') commitEdit(true); });
$('#mx-tags').addEventListener('pointerover', (e) => { hoverTag = Number(e.target.closest('.mx-tag')?.dataset.k ?? -1); });
$('#mx-tags').addEventListener('pointerleave', () => { hoverTag = -1; });

if (chan) {
  chan.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'song') useSong(m);
    else if (m.type === 'ask') say({ type: 'on', on: !!stream });
  };
  say({ type: 'hello' });
}
window.addEventListener('pagehide', () => { flushHeat(); if (saveTimer) sendMix(); say({ type: 'on', on: false }); });

if (!mixerSupport().ok) error('Este navegador no puede capturar el audio de una pestaña: abre ChordBook en Chrome o Edge en el ordenador.');

// ---------- Rejilla ----------
const cv = $('#mx-map'), g2 = cv.getContext('2d');
let W = 0, H = 0;
const GL = 58, GB = 32, TOP = 6, RIGHT = 6;
new ResizeObserver(() => {
  const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
  W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); g2.setTransform(d, 0, 0, d, 0, 0);
}).observe(cv);
const x0 = () => GL, x1 = () => W - RIGHT, y0 = () => TOP, y1 = () => H - GB;
const xOf = (p) => x0() + ((p + 1) / 2) * (x1() - x0());
const pOf = (x) => ((x - x0()) / (x1() - x0())) * 2 - 1;
const yOf = (f) => y1() - (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * (y1() - y0());
const fOf = (y) => FMIN * (FMAX / FMIN) ** ((y1() - y) / (y1() - y0()));

function hit(x, y) {
  for (let i = 0; i < mix.fc.length; i++) if (Math.abs(y - yOf(mix.fc[i])) < 8 && x >= 0 && x <= x1()) return { kind: 'fcut', i };
  for (let i = 0; i < mix.pc.length; i++) if (Math.abs(x - xOf(mix.pc[i])) < 8 && y >= y0() && y <= H) return { kind: 'pcut', i };
  if (x >= x0() && x <= x1() && y >= y0() && y <= y1()) {
    let r = 0; while (r < mix.fc.length && fOf(y) > mix.fc[r]) r++;
    let c = 0; while (c < mix.pc.length && pOf(x) > mix.pc[c]) c++;
    return { kind: 'cell', r, c };
  }
  if (x < x0() && y >= y0() && y <= y1()) return { kind: 'addf', f: fOf(y) };
  if (y > y1() && x >= x0() && x <= x1()) return { kind: 'addp', p: pOf(x) };
  return null;
}
const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

let hover = null, drag = null;
cv.addEventListener('pointermove', (e) => {
  const [x, y] = at(e);
  if (drag) {
    if (drag.kind === 'fcut') {
      drag.out = y > y1() + 26 || y < y0() - 4 || x > x1() + 30;
      mix = moveF(mix, drag.i, fOf(y));
    } else {
      drag.out = x < x0() - 26 || x > x1() + 4 || y < y0() - 20;
      mix = moveP(mix, drag.i, pOf(x));
    }
    push();
    return;
  }
  hover = hit(x, y);
  cv.style.cursor = !hover ? 'default' : hover.kind === 'fcut' ? 'ns-resize' : hover.kind === 'pcut' ? 'ew-resize'
    : hover.kind === 'addf' ? (canAddF(mix, hover.f) ? 'copy' : 'not-allowed')
      : hover.kind === 'addp' ? (canAddP(mix, hover.p) ? 'copy' : 'not-allowed') : 'pointer';
});
cv.addEventListener('pointerleave', () => { if (!drag) hover = null; });
cv.addEventListener('pointerdown', (e) => {
  const h = hit(...at(e));
  hover = h;
  if (!h) return;
  if (h.kind === 'fcut' || h.kind === 'pcut') { drag = { ...h, out: false }; cv.setPointerCapture(e.pointerId); return; }
  if (h.kind === 'cell') { mix = toggleCell(mix, h.r * colsOf(mix) + h.c); push(); return; }
  if (h.kind === 'addf') mix = addF(mix, h.f);
  else if (h.kind === 'addp') mix = addP(mix, h.p);
  else return;
  changed(true);
});
const removeCut = (kind, i) => { mix = kind === 'fcut' ? removeF(mix, i) : removeP(mix, i); hover = null; changed(true); };
cv.addEventListener('pointerup', () => {
  if (drag?.out) removeCut(drag.kind, drag.i);
  else if (drag) changed(true);
  drag = null;
});
cv.addEventListener('dblclick', (e) => {
  const h = hit(...at(e));
  if (h?.kind === 'fcut' || h?.kind === 'pcut') removeCut(h.kind, h.i);
});

function cells() {
  const any = mix.sel.some(Boolean), R = rowsOf(mix), C = colsOf(mix), tag = mix.tags[hoverTag];
  for (let r = 0; r < R; r++) {
    for (let c = 0; c < C; c++) {
      const [f0, f1] = rowSpan(mix, r), [p0, p1] = colSpan(mix, c);
      const a = xOf(p0), b = xOf(p1), top = yOf(f1), bot = yOf(f0), i = r * C + c;
      const on = mix.sel[i];
      g2.fillStyle = on ? 'rgba(255,90,54,.30)' : !any ? 'rgba(255,90,54,.10)' : soft ? 'rgba(255,90,54,.05)' : 'rgba(255,255,255,.015)';
      g2.fillRect(a + 1, top + 1, b - a - 2, bot - top - 2);
      if (on) { g2.strokeStyle = '#ff5a36'; g2.lineWidth = 2; g2.strokeRect(a + 2, top + 2, b - a - 4, bot - top - 4); g2.lineWidth = 1; }
      if (tag?.cells.includes(i)) { g2.strokeStyle = '#eceef3'; g2.setLineDash([4, 4]); g2.strokeRect(a + 5, top + 5, b - a - 10, bot - top - 10); g2.setLineDash([]); }
      if (hover?.kind === 'cell' && hover.r === r && hover.c === c) { g2.fillStyle = 'rgba(255,255,255,.06)'; g2.fillRect(a + 1, top + 1, b - a - 2, bot - top - 2); }
    }
  }
}
function axes() {
  g2.font = '12px system-ui, sans-serif'; g2.fillStyle = '#7d8396';
  for (const f of [50, 100, 250, 500, 1000, 2500, 5000, 10000]) if (mix.fc.every((g) => Math.abs(yOf(g) - yOf(f)) > 14)) g2.fillText(hz(f), 4, yOf(f) + 4);
  g2.fillStyle = '#a7adbd'; g2.font = '13px system-ui, sans-serif';
  g2.fillText('Izquierda', x0() + 4, H - 10);
  g2.textAlign = 'center'; g2.fillText('Centro', xOf(0), H - 10);
  g2.textAlign = 'right'; g2.fillText('Derecha', x1() - 4, H - 10); g2.textAlign = 'left';
  const line = (kind, i) => {
    const act = (drag?.kind === kind && drag.i === i) || (hover?.kind === kind && hover.i === i), out = drag?.kind === kind && drag.i === i && drag.out;
    g2.strokeStyle = out ? '#ff5a36' : act ? '#ffd2c6' : 'rgba(255,177,158,.65)'; g2.lineWidth = act ? 2 : 1.25;
    g2.setLineDash(out ? [6, 5] : []);
    g2.fillStyle = out ? '#ff5a36' : '#ffb19e';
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
    g2.beginPath(); g2.arc(x, y1() + 6, 4, 0, Math.PI * 2); g2.fill();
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
  cells();
  if (heatShown) { g2.imageSmoothingEnabled = true; g2.drawImage(heatShown, x0(), y0(), x1() - x0(), y1() - y0()); }
  if (inL) { dots(inL, inR, 'rgba(180,186,204,.45)'); dots(outL, outR, '#ff6b4a'); }
  axes();
}
requestAnimationFrame(draw);
push();
heatChanged();
status();

// Para las pruebas: escuchar un flujo cualquiera en vez de una pestaña.
window.__mixer = { listen, get mix() { return mix; }, get live() { return live; }, get out() { return [outL, outR]; } };
