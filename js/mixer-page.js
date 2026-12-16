/**
 * Ventana del mezclador. Captura el audio de la pestaña de ChordBook (con lo que suene en su
 * reproductor de Spotify o YouTube), la deja en silencio y suena aquí, pasado por las zonas elegidas.
 * Tiene que ser otra ventana: si ChordBook se capturase a sí misma, también capturaría lo que
 * suena filtrado (y se acoplaría) o lo dejaría en silencio con el resto.
 *
 * Habla con la app por el canal 'chordbook-mixer': recibe la canción que suena con sus zonas
 * (song.mix) y le manda los cambios (zonas y mapa de calor) para que los guarde
 * con la canción. Lo elegido (lo que suena) es de esta ventana y no se guarda.
 */
import {
  newMix, mixFrom, savedOf, engineParams, hz, addZone, addRect, setRect, removeRect, removeZone, renameZone, toggleZone, subtractZone, stateOf, subtracted, invert, clearSel,
  setGain, setGate, mergeZones, chosen, GMIN, GMAX, gridF, LINES_F, GRID_P, STEP_P, nearF, cellF, cellsRect, wrapRect, snapP,
  presetRects, presetName, DIRS,
  mergeHeat, heatValues, heatLayer, setLayer, inMap, TICK_HOPS, HEAT_F, HEAT_P, FMIN, FMAX, MIX_V, mixerSupport,
} from './mixer.js';
import { proposeGroups, isGroupName, MIN_TICKS } from './groups.js';
import { Chromagram, clock } from './harmony.js';
import { noteName, spellingFor } from './music.js';
import { trackText, parseTrack, bassTab, LowGram, playTrack, noteText, pcText } from './tracks.js';
import { guessTempo, scoreSvg } from './score.js';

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
  chordsDirty = true; // puede ser otra selección: otros acordes
  const params = engineParams(mix, soft);
  node?.port.postMessage(params);
  renderZones();
  const n = chosen(mix).length, mg = $('#mx-merge');
  mg.disabled = n < 2;
  mg.title = n < 2 ? 'Elige dos zonas o más para juntarlas en una' : `Juntar las ${n} zonas elegidas en una`;
  $('#mx-inv').setAttribute('aria-pressed', String(!!mix.inv));
  document.querySelectorAll('[data-f]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.f === 'realzar') === soft)));
}

/** Lo guardado cambió (zonas o mapa): además, a la app para que la guarde con la canción. */
let saveTimer = 0;
function changed(now = false) {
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

// ---------- Tramos: zonas automáticas ----------
// Lo que manda el motor cada tramo (celdas y croma), por canción, mientras se escucha. Con las
// celdas, «Proponer zonas» busca los grupos que suenan a la vez (groups.js); con el croma, los
// acordes de lo elegido (más abajo).
const ticks = new Map(); // id de la canción → tramos (celdas) escuchados en esta ventana
const MAX_TICKS = 9000; // unos 13 minutos
function onTick(t) {
  if (!songId || !stream || !(t.cells.some((v) => v > 1e-9))) return;
  let list = ticks.get(songId);
  if (!list) ticks.set(songId, (list = []));
  list.push(t.cells);
  if (list.length > MAX_TICKS) list.splice(0, list.length - MAX_TICKS);
  autoState();
  chordTick(t);
}
let autoBusy = false;
function autoState() {
  const b = $('#mx-auto'), n = ticks.get(songId)?.length || 0;
  b.disabled = autoBusy || n < MIN_TICKS;
  b.textContent = autoBusy ? 'Buscando…' : 'Proponer zonas';
  b.title = n < MIN_TICKS ? `Escucha la canción un poco más (al menos ${Math.round(MIN_TICKS * 512 * 8 / 48000)} s) para buscar los grupos que suenan a la vez` : 'Buscar los grupos que suenan a la vez y hacer una zona con cada uno (las de antes propuestas, sin renombrar, se cambian)';
}
$('#mx-auto').addEventListener('click', async () => {
  const id = songId, list = ticks.get(id);
  if (autoBusy || !list) return;
  autoBusy = true; autoState();
  let groups = null;
  try { groups = await proposeGroups(list, { step: (i) => (i % 8 ? null : new Promise((r) => setTimeout(r))) }); } finally { autoBusy = false; autoState(); }
  if (!groups?.length || id !== songId) return;
  // Las propuestas de antes (sin renombrar) se cambian por las nuevas; las nuevas, sin elegir: a probarlas.
  for (let k = mix.zones.length - 1; k >= 0; k--) if (isGroupName(mix.zones[k].name)) mix = removeZone(mix, k);
  addTo = gainK = hoverZone = -1;
  for (const g of groups) {
    const n = mix.zones.length;
    mix = addZone(mix, g.rects[0], g.name);
    if (mix.zones.length === n) break;
    for (const rc of g.rects.slice(1)) mix = addRect(mix, n, rc);
    mix = setLayer(mix, n, g.layer);
    mix = toggleZone(mix, n);
  }
  changed(true);
});

// ---------- Acordes de lo elegido ----------
// La app dice por dónde va la canción (pos); cada tramo, el croma de lo que sale se apunta en ese
// segundo de la canción, aparte para cada selección (lo que se oye) y sumando las escuchas. De ahí,
// los acordes y la tonalidad (harmony.js).
let posState = null; // { id, pos, playing, at } de la app
const songPos = () => (posState && posState.id === songId ? posState.pos + (posState.playing ? (Date.now() - posState.at) / 1000 : 0) : null);
// Si la app no dice por dónde va (una pestaña de antes de actualizar, o la canción no está cargada
// en el reproductor), los acordes van igual, con el tiempo que lleva sonando aquí (sin ir a ellos).
let localT = 0;
const local = () => !(posState && posState.id === songId);
// Lo que va por detrás el croma: el motor (2048 + 6 × 512 muestras), medio tramo y la captura (a ojo).
const lagSecs = () => (2048 + 6 * 512 + (TICK_HOPS * 512) / 2) / (ac?.sampleRate || 48000) + 0.05;
const grams = new Map(); // canción y selección → { chroma: Chromagram, low: LowGram }
const selSig = () => { const e = engineParams(mix, soft); return e.zones.length ? JSON.stringify([e.zones.map((z) => [z.rects, z.layer, !!z.neg]), e.inv, e.floor]) : 'todo'; };
const gramKey = () => `${songId}|${local() ? 'aquí|' : ''}${selSig()}`;
function gram(make = false) {
  const key = gramKey();
  if (!grams.has(key) && make) grams.set(key, { chroma: new Chromagram(), low: new LowGram() });
  return grams.get(key) || null;
}
let chordsDirty = true, chordsAt = 0, chordsShown = null, chordsOpen = false;
try { chordsOpen = localStorage.getItem('chordbook.mixer.chords') === '1'; } catch { /* cerrado */ }
// Qué se saca: los acordes o la tónica (la nota grave: la línea de bajo)
let chMode = 'chords', bassSrc = 'chords';
try { if (localStorage.getItem('chordbook.mixer.bsrc') === 'audio') bassSrc = 'audio'; } catch { /* de los acordes */ }
try { if (localStorage.getItem('chordbook.mixer.chmode') === 'bass') chMode = 'bass'; } catch { /* acordes */ }
function chordTick(t) {
  let at;
  if (local()) { localT += (t.hops * 512) / (ac?.sampleRate || 48000); at = localT - lagSecs(); }
  else { if (!posState.playing) return; at = songPos() - lagSecs(); }
  const g = gram(true);
  g.chroma.add(at, t.chroma);
  if (t.low) g.low.add(at, t.low);
  chordsDirty = true;
}
function chordSong() { stopSynth(); localT = 0; chordsDirty = true; chordsShown = null; drawChords(true); }
// El tono de la app: cuánto se transpone la canción (todo se ve y se oye así) y su tonalidad guardada.
let tone = null;
const songOff = () => (tone && tone.id === songId ? tone.off || 0 : 0);
const mod12 = (n) => ((n % 12) + 12) % 12;
const keyText = (pc, minor) => `${noteName(pc, { notation: latin ? 'latin' : 'american', pretty: true, spelling: spellingFor(pc, minor) })} ${minor ? 'menor' : 'mayor'}`;
const evName = (e) => (chMode === 'bass' ? noteText(e[2] + songOff(), latin) : `${pcText(e[2] + songOff(), latin)}${e[3]}`);
/** Qué pasa, si aún no hay nada. */
function chordsWait(res) {
  if (!stream) return 'Pulsa «Empezar» y dale al play: sale mientras suena.';
  if (!songId) return 'Abre una canción en ChordBook y dale al play.';
  if (!local() && !posState.playing) return 'La canción está parada: dale al play en ChordBook.';
  if (res?.secs) return `Escuchando${chosen(mix).length || subtracted(mix).length ? ' lo elegido' : ''}… sale en unos segundos (cada selección tiene lo suyo).`;
  return 'Dale al play: sale mientras suena (de lo que tengas elegido; cada selección tiene lo suyo).';
}
// Lo corregido a mano (por canción, selección y modo): { ev, text, off }; ya no sigue a lo que se oye.
const edited = new Map();
const editKey = () => `${gramKey()}|${chMode}${chMode === 'bass' ? `|${bassSrc}` : ''}`;
/** Lo que vale ahora: lo corregido o lo sacado. */
const currentEv = () => edited.get(editKey())?.ev || chordsShown?.ev || [];

// Oír lo que hay (sintetizado, en el tono en que se ve la canción).
let synth = null; // { ctx, play }
function stopSynth() {
  if (!synth) return;
  synth.play.stop();
  synth.ctx.close().catch(() => {});
  synth = null;
  $('#mx-ch-play').textContent = '▶ Tocar';
}
function playChords() {
  if (synth) { stopSynth(); return; }
  const ev = currentEv();
  if (!ev.length) return;
  const ctx = new AudioContext();
  synth = { ctx, play: playTrack(ctx, { kind: chMode, ev }, { off: songOff(), onAt: (i) => {
    if (i < 0) { stopSynth(); return; }
    $('#mx-ch-cur').textContent = evName(ev[i]);
    $('#mx-ch-next').textContent = ev[i + 1] ? `→ ${evName(ev[i + 1])}` : '';
  } }) };
  $('#mx-ch-play').textContent = '■ Parar';
}
/** Rehace lo sacado (como mucho una vez por segundo), el texto (si no se está corrigiendo) y lo que suena. */
function drawChords(force = false) {
  const box = $('#mx-ch');
  box.hidden = !chordsOpen;
  $('#mx-ch-btn').setAttribute('aria-pressed', String(chordsOpen));
  if (!chordsOpen) return;
  document.querySelectorAll('[data-chmode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.chmode === chMode)));
  $('#mx-ch-src').hidden = chMode !== 'bass';
  document.querySelectorAll('[data-bsrc]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bsrc === bassSrc)));
  const now = Date.now(), bass = chMode === 'bass', off = songOff();
  if (force || (chordsDirty && now - chordsAt > 1000)) {
    chordsAt = now; chordsDirty = false;
    const g = gram();
    if (!g) chordsShown = null;
    else if (bass && bassSrc === 'audio') chordsShown = { ev: g.low.detect(), key: null, secs: g.low.secs() };
    else if (bass) {
      // La raíz de cada acorde, en el registro del bajo (Mi1 … Re#2)
      const r = g.chroma.detect();
      chordsShown = { ev: r.segs.map((c) => [c.t0, Math.round((c.t1 - c.t0) * 100) / 100, 28 + mod12(c.root - 4)]), key: r.key, secs: g.chroma.secs() };
    }
    else { const r = g.chroma.detect(); chordsShown = { ev: r.segs.map((c) => [c.t0, Math.round((c.t1 - c.t0) * 100) / 100, c.root, c.suffix]), key: r.key, secs: g.chroma.secs() }; }
    const any = chosen(mix).length + subtracted(mix).length > 0;
    $('#mx-ch-of').textContent = `${bass ? 'Bajo' : 'Acordes'} de ${any ? 'lo elegido' : 'toda la canción'}`;
    const key = chordsShown?.key;
    $('#mx-ch-key').textContent = key ? `Tonalidad: ${keyText(key.pc, key.minor)}${off ? ` (se toca en ${keyText(mod12(key.pc + off), key.minor)})` : ''}` : off ? `Tono de la canción: ${off > 0 ? '+' : ''}${off}` : '';
    // La tonalidad del audio es la original de la canción: se puede guardar como tal
    const saved = tone && tone.id === songId ? tone.key : undefined;
    $('#mx-ch-setkey').hidden = bass || !key || !songId || saved === undefined || (saved && saved.pc === key.pc && !!saved.minor === key.minor);
    $('#mx-ch-secs').textContent = chordsShown?.secs ? `escuchado ${clock(chordsShown.secs)}` : '';
    const ed = edited.get(editKey()), ta = $('#mx-ch-text');
    if (document.activeElement !== ta) {
      const txt = ed ? (ed.off === off ? ed.text : trackText({ kind: chMode, ev: ed.ev }, { latin, off })) : trackText({ kind: chMode, ev: chordsShown?.ev || [] }, { latin, off });
      if (ta.value !== txt) ta.value = txt;
    }
    ta.placeholder = chordsWait(chordsShown);
    $('#mx-ch-edited').hidden = !ed;
    const ev = currentEv();
    $('#mx-ch-tab').hidden = !bass || !ev.length;
    if (bass) $('#mx-ch-tab').textContent = ev.length ? bassTab(ev, { off, latin }) : '';
    drawScore(ev, off);
    $('#mx-ch-play').disabled = $('#mx-ch-copy').disabled = !ev.length;
    $('#mx-ch-save').disabled = !ev.length || !songId || local();
    $('#mx-ch-save').title = local() ? 'Sin saber por dónde va la canción, los tiempos no son los suyos: recarga ChordBook' : 'Guardar con la canción (se oye en cualquier dispositivo)';
    if (!$('#mx-ch-name').value || $('#mx-ch-name').dataset.auto === '1') { $('#mx-ch-name').value = bass ? 'Bajo' : 'Acordes'; $('#mx-ch-name').dataset.auto = '1'; }
    $('#mx-ch-now').hidden = !ev.length;
  }
  $('#mx-ch-note').hidden = !(local() && songId && stream);
  if (synth) return; // lo marca lo que se toca
  // Lo que suena ahora y lo siguiente
  const t = local() ? localT : songPos(), ev = currentEv();
  if (t === null || !ev.length) return;
  let i = ev.findIndex((e) => t >= e[0] && t < e[0] + e[1]);
  // Escuchando por primera vez, lo último sacado va un poco por detrás: sigue siendo eso.
  if (i < 0 && t >= ev.at(-1)[0] && t - ev.at(-1)[0] - ev.at(-1)[1] < 2.5) i = ev.length - 1;
  const nxt = ev.find((e) => e[0] > t);
  $('#mx-ch-cur').textContent = i >= 0 ? evName(ev[i]) : '–';
  $('#mx-ch-next').textContent = nxt ? `→ ${evName(nxt)}` : '';
}
setInterval(() => drawChords(), 250);
$('#mx-ch-btn').addEventListener('click', () => {
  chordsOpen = !chordsOpen;
  try { localStorage.setItem('chordbook.mixer.chords', chordsOpen ? '1' : '0'); } catch { /* da igual */ }
  drawChords(true);
});
document.querySelectorAll('[data-chmode]').forEach((b) => b.addEventListener('click', () => {
  chMode = b.dataset.chmode;
  try { localStorage.setItem('chordbook.mixer.chmode', chMode); } catch { /* da igual */ }
  stopSynth(); $('#mx-ch-err').textContent = '';
  drawChords(true);
}));
document.querySelectorAll('[data-bsrc]').forEach((b) => b.addEventListener('click', () => {
  bassSrc = b.dataset.bsrc;
  try { localStorage.setItem('chordbook.mixer.bsrc', bassSrc); } catch { /* da igual */ }
  stopSynth(); $('#mx-ch-err').textContent = '';
  drawChords(true);
}));
// Corregir a mano: lo escrito vale (si se entiende) y deja de seguir a lo que se oye
$('#mx-ch-text').addEventListener('input', (e) => {
  const off = songOff(), r = parseTrack(e.target.value, chMode, { off });
  edited.set(editKey(), { ev: r.ev, text: e.target.value, off });
  $('#mx-ch-err').textContent = r.errors.length ? `No se entiende${r.errors.length > 1 ? 'n las líneas' : ' la línea'} ${r.errors.join(', ')} (minuto, ${chMode === 'bass' ? 'nota con su octava' : 'acorde'} y duración: «0:01.5 ${chMode === 'bass' ? (latin ? 'La1' : 'A1') : 'Am'} 0.5»)` : '';
  chordsDirty = true; drawChords(true);
});
$('#mx-ch-edited').addEventListener('click', () => { edited.delete(editKey()); $('#mx-ch-err').textContent = ''; drawChords(true); });
$('#mx-ch-name').addEventListener('input', (e) => { e.target.dataset.auto = '0'; });
$('#mx-ch-save').addEventListener('click', () => {
  const ev = currentEv(), name = $('#mx-ch-name').value.trim() || (chMode === 'bass' ? 'Bajo' : 'Acordes');
  if (!ev.length || !songId || local()) return;
  say({ type: 'track', id: songId, track: { name, kind: chMode, ev } });
  $('#mx-ch-save').textContent = 'Guardada';
  setTimeout(() => { $('#mx-ch-save').textContent = 'Guardar en la canción'; }, 1500);
});
$('#mx-ch-play').addEventListener('click', playChords);
$('#mx-ch-setkey').addEventListener('click', () => {
  const key = chordsShown?.key;
  if (!key || !songId) return;
  say({ type: 'key', id: songId, key: { pc: key.pc, minor: key.minor } });
  tone = { ...tone, key: { pc: key.pc, minor: key.minor } };
  drawChords(true);
});
$('#mx-ch-copy').addEventListener('click', async () => {
  const text = $('#mx-ch-text').value + (chMode === 'bass' && !$('#mx-ch-tab').hidden ? `\n\n${$('#mx-ch-tab').textContent}` : '');
  try { await navigator.clipboard.writeText(text); $('#mx-ch-copy').textContent = 'Copiado'; setTimeout(() => { $('#mx-ch-copy').textContent = 'Copiar'; }, 1500); } catch { /* sin permiso */ }
});

// ---------- Mapa de calor ----------
// El motor suma lo que oye y lo manda dos veces por segundo (live); se junta con lo guardado de la
// canción y se guarda (en este navegador, ver localHeat en app.js) al cambiar de canción, al parar, al cerrar y, escuchando, cada minuto.
let live = { heat: null, secs: 0 };
let heatShown = null; // valores que se pintan (lo guardado más lo de ahora)
function currentHeat() { return mergeHeat(mix.heat || null, live.heat, live.secs); }
// Qué capa del mapa se ve (y qué cogen las zonas que se marquen): se recuerda en el navegador.
let mapView = (() => { try { return ['dir', 'amb', 'perc', 'all'].includes(localStorage.getItem('chordbook.mixer.map')) ? localStorage.getItem('chordbook.mixer.map') : 'dir'; } catch { return 'dir'; } })();
function setMap(v) {
  mapView = v;
  try { localStorage.setItem('chordbook.mixer.map', v); } catch { /* sin recordar */ }
  document.querySelectorAll('[data-map]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.map === v)));
  if (addTo >= 0 && !inMap(mix.zones[addTo], v)) addTo = -1;
  hover = null;
  heatChanged();
  renderZones();
}
/** Si la zona k se ve en el mapa (las de otra capa se ocultan; su chip, más apagado). */
const shown = (k) => inMap(mix.zones[k], mapView);
function heatChanged() {
  heatShown = heatImage(heatLayer(heatValues(currentHeat()), mapView));
  $('#mx-reheat').disabled = !heatShown && !live.secs;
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
    changed(true);
  }
  heatChanged();
}
setInterval(() => { if (stream && live.secs >= 10) flushHeat(); }, 60000);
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
  heatPixels = img;
  heatStamp++;
  return heatCanvas;
}
let heatPixels = null, heatStamp = 0;

/** Llega la canción que suena (o la misma con las zonas cambiadas en otro sitio). */
function useSong(m) {
  if (!!m.latin !== latin) { latin = !!m.latin; grid = gridF(latin); }
  $('#mx-song').textContent = m.title ? `${m.title}${m.artist ? ` · ${m.artist}` : ''}` : '';
  const incoming = JSON.stringify(m.mix ?? null);
  if ((m.id || null) !== songId) {
    if (songId) {
      flushHeat();
      if (saveTimer) sendMix();
      bySong.set(songId, mix);
    }
    resetLive();
    songId = m.id || null;
    const kept = songId && bySong.get(songId);
    mix = kept && JSON.stringify(savedOf(kept)) === incoming ? kept : mixFrom(m.mix);
    lastSaved = incoming;
    hover = drag = edit = null;
    addTo = hoverZone = gainK = -1;
    push();
    heatChanged();
    autoState();
    chordSong();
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
  node.port.onmessage = (e) => {
    if (e.data?.heat) { live = e.data; heatChanged(); }
    else if (e.data?.tick) onTick(e.data.tick);
  };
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
/** Qué coge una zona, si no es lo de entrada (lo directo). */
const LAYER_TXT = { dir: 'directo', all: 'todo', amb: 'ambiente', perc: 'golpes', harm: 'sin golpes' };
let layK = -1; // zona con el menú de capa abierto
let edit = null; // { k }: cambiando el nombre de una zona
let addTo = -1; // zona a la que va el siguiente recuadro (-1: zona nueva)
let hoverZone = -1;
let zonesShape = '';
function renderZones() {
  const el = $('#mx-tags');
  // Si solo cambia lo elegido, se actualiza en su sitio: rehacerlas a cada clic rompería el doble clic.
  const shape = JSON.stringify([mix.zones.map((z) => [z.name, z.layer]), edit, addTo, layK, mapView]);
  if (shape === zonesShape) {
    el.querySelectorAll('.mx-tag').forEach((x) => {
      const k = Number(x.dataset.k), z = mix.zones[k], g = x.querySelector('.mx-tag-g');
      const st = stateOf(mix, k);
      x.querySelector('.mx-tag-b').setAttribute('aria-pressed', String(st === 1));
      x.querySelector('.mx-tag-n').setAttribute('aria-pressed', String(st === -1));
      x.classList.toggle('neg', st === -1);
      g.textContent = dbText(z.gain) + (z.gate !== undefined ? ' ⊓' : ''); g.classList.toggle('on', !!z.gain || z.gate !== undefined);
      g.setAttribute('aria-label', `Volumen de «${z.name}»: ${dbText(z.gain)}`);
    });
    gainPop();
    return;
  }
  zonesShape = shape;
  el.innerHTML = mix.zones.map((z, k) => (edit?.k === k
    ? `<input id="mx-name" class="mx-name" maxlength="40" value="${esc(z.name)}" placeholder="Nombre" aria-label="Nombre de la zona" style="--c:${colorOf(k)}">`
    : `<span class="mx-tag${shown(k) ? '' : ' hid'}${stateOf(mix, k) === -1 ? ' neg' : ''}" data-k="${k}"${shown(k) ? '' : ' title="En otra capa del mapa: no se ve en él (pasa el ratón para verla)"'} style="--c:${colorOf(k)}"><button type="button" class="mx-tag-b" aria-pressed="${stateOf(mix, k) === 1}" title="Pulsar: suena o no. Doble clic: cambiar el nombre">${esc(z.name)}</button>`
      + `<button type="button" class="mx-tag-n" aria-pressed="${stateOf(mix, k) === -1}" aria-label="Restar «${esc(z.name)}» de lo demás" title="Restar: lo de esta zona (en su capa) se quita de lo que suena">−</button>`
      + `<button type="button" class="mx-tag-l${z.layer ? ' on' : ''}" aria-haspopup="menu" aria-expanded="${layK === k}" aria-label="Qué coge «${esc(z.name)}»: ${LAYER_TXT[z.layer || 'dir']}" title="Qué parte del sonido coge">${LAYER_TXT[z.layer || 'dir']}</button>`
      + `<button type="button" class="mx-tag-g${z.gain || z.gate !== undefined ? ' on' : ''}" aria-label="Volumen de «${esc(z.name)}»: ${dbText(z.gain)}${z.gate !== undefined ? `, puerta ${z.gate} dB` : ''}" title="Volumen y puerta (o la rueda del ratón encima, el volumen)">${dbText(z.gain)}${z.gate !== undefined ? ' ⊓' : ''}</button>`
      + `<button type="button" class="mx-tag-r" aria-pressed="${addTo === k}" aria-label="Añadir otro recuadro a «${esc(z.name)}»" title="Añadir otro recuadro">+</button>`
      + `<button type="button" class="mx-tag-x" aria-label="Quitar la zona «${esc(z.name)}»" title="Quitar">×</button></span>`)).join('');
  const inp = $('#mx-name');
  if (inp) { inp.focus(); inp.select(); }
  gainPop();
  layPop();
}

// Capa de una zona (lo directo, el ambiente, los golpes…): su botón en el chip abre un menú.
function layPop(focus) {
  const pop = $('#mx-lay'), z = mix.zones[layK], chip = document.querySelector(`.mx-tag[data-k="${layK}"]`);
  if (!z || !chip) { pop.hidden = true; layK = -1; return; }
  pop.hidden = false;
  pop.style.setProperty('--c', colorOf(layK));
  const cur = z.layer || 'dir';
  pop.querySelectorAll('[data-layer]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.layer === cur)));
  const cr = chip.querySelector('.mx-tag-l').getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, cr.left + cr.width / 2 - w / 2))}px`;
  pop.style.top = `${cr.top - h - 8 >= 8 ? cr.top - h - 8 : cr.bottom + 8}px`;
  if (focus) pop.querySelector('[aria-checked=true]')?.focus();
}
function layClose(back) {
  const k = layK;
  layK = -1; zonesShape = ''; renderZones();
  if (back) document.querySelector(`.mx-tag[data-k="${k}"] .mx-tag-l`)?.focus();
}
$('#mx-lay').addEventListener('click', (e) => {
  const b = e.target.closest('[data-layer]');
  if (!b || layK < 0) return;
  const k = layK, before = mix;
  mix = setLayer(mix, k, b.dataset.layer);
  layK = -1;
  if (mix !== before) changed(true); else { zonesShape = ''; renderZones(); }
  document.querySelector(`.mx-tag[data-k="${k}"] .mx-tag-l`)?.focus();
});
$('#mx-lay').addEventListener('keydown', (e) => {
  const items = [...$('#mx-lay').querySelectorAll('[data-layer]')], i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
  } else if (e.key === 'Escape') { e.stopPropagation(); layClose(true); }
});
document.addEventListener('pointerdown', (e) => {
  if (layK >= 0 && !e.target.closest('#mx-lay, .mx-tag-l')) layClose(false);
});
addEventListener('resize', () => layPop());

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
  const gr = $('#mx-gate-r'), gate = z.gate ?? null;
  if (Number(gr.value) !== (gate ?? -81)) gr.value = gate ?? -81;
  $('#mx-gate-v').textContent = gate === null ? 'no' : `${gate} dB`.replace('-', '−');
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
$('#mx-gate-r').addEventListener('input', (e) => {
  const before = mix;
  mix = setGate(mix, gainK, Number(e.target.value));
  if (mix !== before) changed();
});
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
  else if (e.target.closest('.mx-tag-l')) {
    layK = layK === k ? -1 : k; gainK = -1;
    renderZones(); layPop(layK >= 0 && e.detail === 0);
  }
  else if (e.target.closest('.mx-tag-r')) { addTo = addTo === k ? -1 : k; renderZones(); }
  else if (e.target.closest('.mx-tag-n')) { mix = subtractZone(mix, k); push(); }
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
    else if (m.type === 'tone') { tone = m.id ? m : null; drawChords(true); }
    else if (m.type === 'pos') {
      const was = local();
      posState = m;
      if (was !== local()) { chordsShown = null; drawChords(true); } // ya sabe por dónde va (o deja de saberlo)
    }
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
// plano: quitarlo. Todo va de casilla en casilla de la cuadrícula (ver STEP_P y gridF en mixer.js).
const cv = $('#mx-map'), g2 = cv.getContext('2d');
let W = 0, H = 0;
const GL = 50, GB = 30, TOP = 6, RIGHT = 6, EDGE = 6;
new ResizeObserver(() => {
  const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1;
  W = r.width; H = r.height; cv.width = Math.round(W * d); cv.height = Math.round(H * d); g2.setTransform(d, 0, 0, d, 0, 0);
}).observe(cv);
let latin = false; // nombres de las notas como en la app (Do Re Mi o C D E)
let grid = gridF(latin);
// Dos vistas del mismo plano. «Plano»: posición a lo ancho y frecuencia hacia arriba. «Radar»: la
// posición es el ángulo (el centro arriba, al norte; izquierda y derecha, al oeste y al este; los
// extremos se juntan detrás, al sur) y la frecuencia, la distancia (graves en el centro, agudos
// fuera): cada recuadro es un sector. Todo se calcula en el plano (x0…x1, y0…y1: en el radar, uno
// virtual en el que el ancho es la vuelta entera por fuera y el alto, el radio); solo cambia cómo
// se dibuja y dónde se toca.
let polar = (() => { try { return localStorage.getItem('chordbook.mixer.view') !== 'plano'; } catch { return true; } })();
const RING = 24; // en el radar, la corona de fuera, con los rumbos
const cx = () => W / 2, cy = () => H / 2;
const R = () => Math.max(60, Math.min(W, H) / 2 - RING), r0 = () => R() * 0.1;
const x0 = () => (polar ? 0 : GL), x1 = () => (polar ? 2 * Math.PI * R() : W - RIGHT), y0 = () => (polar ? 0 : TOP), y1 = () => (polar ? R() - r0() : H - GB);
const rOfV = (v) => r0() + (y1() - v), vOfR = (r) => y1() - (r - r0());
const angOf = (p) => -Math.PI / 2 + p * Math.PI; // ángulo del lienzo (0: a la derecha; el centro, arriba)
const rOfF = (f) => rOfV(yOf(f));
/** Del plano a la pantalla (en el radar, el punto de ese ángulo y radio). */
const toS = (x, y) => (polar ? [cx() + rOfV(y) * Math.cos(angOf(pOf(x))), cy() + rOfV(y) * Math.sin(angOf(pOf(x)))] : [x, y]);
const xOf = (p) => x0() + ((p + 1) / 2) * (x1() - x0());
const pOf = (x) => ((x - x0()) / (x1() - x0())) * 2 - 1;
const yOf = (f) => y1() - (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * (y1() - y0());
const fOf = (y) => FMIN * (FMAX / FMIN) ** ((y1() - y) / (y1() - y0()));
const clampY = (y) => Math.min(y1(), Math.max(y0(), y));
const box = ([p0, p1, f0, f1]) => [xOf(p0), xOf(p1), yOf(f1), yOf(f0)]; // izq, der, arriba, abajo (px)
const NF = LINES_F.length, STEP_F = 2 ** (1 / 4); // líneas de frecuencia; entre dos, 3 semitonos

function hit(x, y) {
  const inPlot = x >= x0() - EDGE && x <= x1() + EDGE && y >= y0() - EDGE && y <= y1() + EDGE;
  if (inPlot) {
    for (let k = mix.zones.length - 1; k >= 0; k--) {
      if (!shown(k)) continue; // de otra capa: no se ve ni se toca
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
  if (polar) return scr.r <= R() ? { kind: 'empty' } : null;
  return x >= x0() && x <= x1() && y >= y0() && y <= y1() ? { kind: 'empty' } : null;
}
// Dónde se toca: en el plano (lo que usa todo) y, en el radar, en la pantalla (scr). Al arrastrar,
// el ángulo no salta al pasar por detrás (se sigue contando: lp).
let scr = { x: 0, y: 0, r: 0, p: 0 };
const at = (e) => {
  const rc = cv.getBoundingClientRect(), x = e.clientX - rc.left, y = e.clientY - rc.top;
  scr = { x, y, r: 0, p: 0 };
  if (!polar) return [x, y];
  const dx = x - cx(), dy = y - cy(), r = Math.hypot(dx, dy);
  let p = Math.atan2(dx, -dy) / Math.PI;
  if (drag && Number.isFinite(drag.lp)) { while (p - drag.lp > 1) p -= 2; while (p - drag.lp < -1) p += 2; drag.lp = p; }
  scr = { x, y, r, p };
  return [xOf(p), vOfR(r)];
};
const outside = (x, y) => (polar ? scr.r > R() + RING + 6 : x < x0() - 26 || x > x1() + 26 || y < y0() - 20 || y > y1() + 26);
/** Posición de un punto (en el plano, sin salirse; en el radar puede dar la vuelta). */
const pAt = (x) => (polar ? pOf(x) : Math.min(1 - 1e-6, Math.max(-1, pOf(x))));

let hover = null, drag = null;
const CURSOR = { rect: 'move', empty: 'crosshair' };
function cursor(h) {
  if (!h) return 'default';
  if (h.kind === 'edge') { const { l, r, t, b } = h.e; return (l || r) && (t || b) ? ((l && t) || (r && b) ? 'nwse-resize' : 'nesw-resize') : l || r ? 'ew-resize' : 'ns-resize'; }
  return CURSOR[h.kind] || 'default';
}

/** Un recuadro movido o estirado, de casilla en casilla; null si no cabe. */
function moved(rc, kind, ed, dp, di) {
  let [p0, p1, f0, f1] = rc;
  let i0 = nearF(f0), i1 = nearF(f1);
  if (i1 <= i0) i1 = Math.min(NF - 1, i0 + 1);
  if (kind === 'rect') {
    const w = Math.max(STEP_P, snapP(p1 - p0));
    p0 = Math.min(1 - w, Math.max(-1, snapP(p0 + dp)));
    p1 = p0 + w;
    const n = i1 - i0, a = Math.min(NF - 1 - n, Math.max(0, i0 + di));
    i0 = a; i1 = a + n;
  } else {
    if (ed.l) p0 = Math.max(-1, snapP(p0 + dp));
    if (ed.r) p1 = Math.min(1, snapP(p1 + dp));
    if (ed.b) i0 = Math.max(0, i0 + di);
    if (ed.t) i1 = Math.min(NF - 1, i1 + di);
    if (!ed.l && !ed.r) { p0 = snapP(p0); p1 = snapP(p1); }
  }
  if (p1 - p0 < STEP_P - 1e-9 || i1 <= i0) return null;
  return [p0, p1, LINES_F[i0], LINES_F[i1]];
}

cv.addEventListener('pointermove', (e) => {
  const [x, y] = at(e);
  if (!drag) { hover = hit(x, y); if (hover) Object.assign(hover, { x, y }); cv.style.cursor = cursor(hover); return; }
  if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 4) return; // aún es un clic
  drag.moved = true;
  if (drag.kind === 'draw') {
    drag.rect = cellsRect(pAt(drag.x), fOf(clampY(drag.y)), pAt(x), fOf(clampY(y)));
    return;
  }
  if (drag.kind === 'rect') drag.out = outside(x, y);
  const dp = pOf(x) - pOf(drag.x), di = Math.round(Math.log(fOf(y) / fOf(drag.y)) / Math.log(STEP_F));
  const rc = moved(drag.base.zones[drag.k].rects[drag.j], drag.kind, drag.e, dp, di);
  if (!rc) return; // no cabe: se queda como iba
  const next = setRect(drag.base, drag.k, drag.j, rc);
  if (next !== drag.base) { mix = next; push(); }
});
cv.addEventListener('pointerleave', () => { if (!drag) hover = null; });
cv.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const [x, y] = at(e), h = hit(x, y);
  hover = h;
  if (!h) return;
  if (h.kind === 'empty') drag = { kind: 'draw', x, y, moved: false, rect: null, lp: polar ? scr.p : NaN };
  else drag = { ...h, x, y, moved: false, out: false, base: mix, lp: polar ? scr.p : NaN };
  cv.setPointerCapture(e.pointerId);
});
/** Recuadros nuevos: a la zona del + (si hay) o a una zona nueva (con este nombre, o a ponérselo). */
function addRects(rects, name) {
  if (!rects.length) return;
  if (addTo >= 0 && mix.zones[addTo]) {
    for (const rc of rects) mix = addRect(mix, addTo, rc);
    if (!mix.sel[addTo]) mix = toggleZone(mix, addTo);
    addTo = -1;
  } else {
    const n = mix.zones.length;
    mix = addZone(mix, rects[0], name);
    if (mix.zones.length > n) {
      mix = setLayer(mix, n, mapView); // coge lo que se está viendo
      for (const rc of rects.slice(1)) mix = addRect(mix, n, rc);
      if (!name) edit = { k: n };
    }
  }
  changed(true);
}
cv.addEventListener('pointerup', () => {
  const d = drag;
  drag = null;
  if (!d) return;
  if (d.kind === 'draw') {
    if (d.rect) addRects(wrapRect(d.rect));
    return;
  }
  if (!d.moved) { mix = toggleZone(d.base, d.k); push(); return; } // un clic
  if (d.out) { mix = removeRect(d.base, d.k, d.j); hoverZone = -1; addTo = -1; hover = null; }
  changed(true);
});
cv.addEventListener('dblclick', (e) => {
  const h = hit(...at(e));
  if (h?.kind === 'rect') { edit = { k: h.k }; renderZones(); } // los dos clics ya se han anulado: a cambiarle el nombre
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

// ---------- Presets ----------
// Un rumbo (o «Todo») en las bandas encendidas: una zona con su nombre (o, con el + de una zona,
// más recuadros para ella). Si ya está, se oye o deja de oírse. Al pasar por encima, se ve dónde cae.
let bands = [true, true, true];
let ghost = null; // recuadros del preset bajo el ratón
const presetOf = (b) => (b.dataset.dir === 'todo' ? null : b.dataset.dir);
$('#mx-rose').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dir]');
  if (!b) return;
  const dir = presetOf(b), rects = presetRects(dir, bands), key = JSON.stringify(rects);
  const same = addTo < 0 ? mix.zones.findIndex((z) => JSON.stringify(z.rects) === key && (z.layer || 'dir') === mapView) : -1;
  if (same >= 0) { mix = toggleZone(mix, same); push(); return; }
  addRects(rects, presetName(dir, bands));
});
$('#mx-rose').addEventListener('pointerover', (e) => { const b = e.target.closest('[data-dir]'); ghost = b ? presetRects(presetOf(b), bands) : null; });
$('#mx-rose').addEventListener('pointerleave', () => { ghost = null; });
$('#mx-rose').addEventListener('focusin', (e) => { const b = e.target.closest('[data-dir]'); ghost = b ? presetRects(presetOf(b), bands) : null; });
$('#mx-rose').addEventListener('focusout', () => { ghost = null; });
$('#mx-bands').addEventListener('click', (e) => {
  const b = e.target.closest('[data-band]');
  if (!b) return;
  const i = Number(b.dataset.band), next = bands.map((v, k) => (k === i ? !v : v));
  if (!next.some(Boolean)) return; // alguna, siempre
  bands = next;
  document.querySelectorAll('[data-band]').forEach((x) => x.setAttribute('aria-pressed', String(bands[Number(x.dataset.band)])));
});

/** El camino de un recuadro: un rectángulo o, en el radar, un sector de anillo (con un margen hacia dentro). */
function shape(rc, inset = 0) {
  g2.beginPath();
  if (!polar) { const [l, r, t, b] = box(rc); g2.rect(l + inset, t + inset, r - l - 2 * inset, b - t - 2 * inset); return; }
  const [p0, p1, f0, f1] = rc, ri = rOfF(f0) + inset, ro = Math.max(ri, rOfF(f1) - inset);
  const da = ro > 0 ? inset / ro : 0, a0 = angOf(p0) + da, a1 = Math.max(a0, angOf(p1) - da);
  g2.arc(cx(), cy(), ro, a0, a1);
  g2.arc(cx(), cy(), Math.max(0, ri), a1, a0, true);
  g2.closePath();
}
function zones() {
  const any = chosen(mix).length > 0;
  mix.zones.forEach((z, k) => {
    const c = colorOf(k), on = stateOf(mix, k) === 1, neg = stateOf(mix, k) === -1, hl = hoverZone === k || ((hover?.kind === 'rect' || hover?.kind === 'edge') && hover.k === k);
    if (!shown(k)) {
      // De otra capa: no se pinta; con el ratón en su chip, solo su contorno, para encontrarla.
      if (hoverZone !== k) return;
      g2.save(); g2.globalAlpha = 0.8; g2.strokeStyle = c; g2.lineWidth = 1.25; g2.setLineDash([3, 4]);
      z.rects.forEach((rc) => { shape(rc, 0.5); g2.stroke(); });
      g2.restore();
      return;
    }
    g2.save();
    z.rects.forEach((rc, j) => {
      const [l, r, t, b] = box(rc);
      g2.globalAlpha = on ? (mix.inv ? 0.12 : 0.3) : neg ? 0.5 : any ? 0.07 : 0.14;
      g2.fillStyle = neg ? '#0b0c10' : c; shape(rc); g2.fill();
      if (neg) {
        // Resta: rayado (lo de debajo se quita)
        g2.save(); shape(rc); g2.clip();
        g2.globalAlpha = 0.55; g2.strokeStyle = c; g2.lineWidth = 1.5; g2.setLineDash([]);
        const W = cv.width, H = cv.height;
        g2.beginPath();
        for (let x = -H; x < W; x += 9) { g2.moveTo(x, H); g2.lineTo(x + H, 0); }
        g2.stroke(); g2.restore();
      }
      g2.globalAlpha = on || neg || hl ? 1 : 0.7;
      g2.strokeStyle = c; g2.lineWidth = on || neg ? 2 : 1.25; g2.setLineDash(on ? [] : neg ? [2, 3] : [5, 4]);
      shape(rc, 0.5); g2.stroke();
      if (hl) { g2.setLineDash([]); g2.strokeStyle = '#eceef3'; g2.lineWidth = 1; shape(rc, 3); g2.stroke(); }
      const name = `${neg ? '− ' : ''}${z.name}${z.layer ? ` (${LAYER_TXT[z.layer]})` : ''}${z.gain ? ` ${dbText(z.gain)}` : ''}`;
      g2.globalAlpha = 1; g2.fillStyle = on || neg ? '#fff' : c; g2.font = '600 12px system-ui, sans-serif';
      if (!polar && !j && r - l > 30 && b - t > 18) {
        g2.save(); shape(rc); g2.clip(); g2.fillText(name, l + 6, t + 15); g2.restore();
      } else if (polar && !j) {
        // En el radar, el nombre en medio del sector (si cabe).
        const rm = (rOfF(rc[2]) + rOfF(rc[3])) / 2, am = angOf((rc[0] + rc[1]) / 2);
        if ((rc[1] - rc[0]) * Math.PI * rm > 34 && rOfF(rc[3]) - rOfF(rc[2]) > 16) {
          g2.save(); shape(rc); g2.clip(); g2.textAlign = 'center'; g2.fillText(name, cx() + rm * Math.cos(am), cy() + rm * Math.sin(am) + 4); g2.restore();
        }
      }
    });
    g2.restore();
  });
  const preview = (rects, c, alpha) => {
    g2.save();
    for (const rc of rects) {
      g2.globalAlpha = alpha; g2.fillStyle = c; shape(rc); g2.fill();
      g2.globalAlpha = 1; g2.strokeStyle = c; g2.lineWidth = 2; g2.setLineDash([6, 4]); shape(rc, 0.5); g2.stroke();
    }
    g2.restore();
  };
  const next = addTo >= 0 ? colorOf(addTo) : colorOf(mix.zones.length);
  if (drag?.kind === 'draw' && drag.rect) preview(polar ? [drag.rect] : wrapRect(drag.rect), next, 0.25);
  else if (ghost && !drag) preview(ghost, next, 0.18);
  if (!mix.zones.length && !drag && !ghost) {
    g2.fillStyle = 'rgba(236,238,243,.55)'; g2.font = '13px system-ui, sans-serif'; g2.textAlign = 'center';
    if (polar) g2.fillText('Arrastra para marcar lo que quieras oír', cx(), cy() - R() * 0.55);
    else g2.fillText('Arrastra para recuadrar lo que quieras oír', (x0() + x1()) / 2, y0() + 22);
    g2.textAlign = 'left';
  }
}
// La cuadrícula: finas las líneas de cada casilla; más marcadas, los Do (cambio de octava) y los
// bordes de los rumbos.
const FINE = 'rgba(125,131,150,.13)', BOLD = 'rgba(160,166,186,.42)';
const COMPASS = ['S', 'SO', 'O', 'NO', 'N', 'NE', 'E', 'SE', 'S'];
const isBold = (p) => Math.abs(Math.abs(p) % 0.25 - STEP_P) < 1e-9; // ±0,125, ±0,375…: bordes de rumbo
/** Rumbo de una posición (en el radar puede venir de fuera de −1…1). */
const dirOf = (p) => COMPASS[Math.round(((((p + 1) % 2) + 2) % 2) / 0.25)];
const fName = (i) => grid[i].name || hz(grid[i].f);
function axes() {
  if (polar) return radarAxes();
  g2.lineWidth = 1; g2.setLineDash([]);
  grid.forEach((l, i) => {
    if (!i || i === NF - 1) return;
    const y = Math.round(yOf(l.f)) + 0.5;
    g2.strokeStyle = l.oct ? BOLD : FINE; g2.beginPath(); g2.moveTo(x0() - (l.oct ? 6 : 0), y); g2.lineTo(x1(), y); g2.stroke();
  });
  for (const p of GRID_P) {
    const x = Math.round(xOf(p)) + 0.5;
    g2.strokeStyle = isBold(p) ? BOLD : FINE; g2.beginPath(); g2.moveTo(x, y0()); g2.lineTo(x, y1() + (isBold(p) ? 5 : 0)); g2.stroke();
  }
  g2.strokeStyle = 'rgba(125,131,150,.35)'; g2.strokeRect(x0() + 0.5, y0() + 0.5, x1() - x0() - 1, y1() - y0() - 1);
  // Las octavas, a la izquierda; los rumbos, abajo (el sur, en los dos extremos).
  g2.font = '12px system-ui, sans-serif'; g2.fillStyle = '#8f95a8'; g2.textAlign = 'right';
  grid.forEach((l) => { if (l.oct) g2.fillText(l.name, x0() - 9, yOf(l.f) + 4); });
  g2.fillStyle = '#a7adbd'; g2.font = '600 12px system-ui, sans-serif';
  COMPASS.forEach((d, i) => {
    const p = -1 + i * 0.25;
    g2.textAlign = i === 0 ? 'left' : i === 8 ? 'right' : 'center';
    g2.fillText(d, xOf(p) + (i === 0 ? 3 : i === 8 ? -3 : 0), y1() + 20);
  });
  g2.textAlign = 'left';
  readout();
}
/** Radar: anillos de las notas, radios de las columnas, los rumbos alrededor y las octavas detrás. */
function radarAxes() {
  const X = cx(), Y = cy(), Rr = R(), ri = r0();
  g2.lineWidth = 1; g2.setLineDash([]);
  grid.forEach((l, i) => {
    if (!i) return;
    g2.strokeStyle = l.oct ? BOLD : i === NF - 1 ? 'rgba(125,131,150,.45)' : FINE;
    g2.beginPath(); g2.arc(X, Y, rOfF(l.f), 0, Math.PI * 2); g2.stroke();
  });
  g2.strokeStyle = FINE; g2.beginPath(); g2.arc(X, Y, ri, 0, Math.PI * 2); g2.stroke();
  for (const p of GRID_P.slice(0, -1)) {
    const a = angOf(p), c = Math.cos(a), s2 = Math.sin(a), bold = isBold(p);
    g2.strokeStyle = bold ? BOLD : FINE;
    g2.beginPath(); g2.moveTo(X + ri * c, Y + ri * s2); g2.lineTo(X + (Rr + (bold ? 5 : 0)) * c, Y + (Rr + (bold ? 5 : 0)) * s2); g2.stroke();
  }
  // Rumbos en la corona y octavas por detrás (abajo, donde menos se usa).
  g2.fillStyle = '#a7adbd'; g2.font = '600 13px system-ui, sans-serif'; g2.textAlign = 'center';
  COMPASS.slice(0, 8).forEach((d, i) => {
    const a = angOf(-1 + i * 0.25);
    g2.fillText(d, X + (Rr + RING / 2 + 1) * Math.cos(a), Y + (Rr + RING / 2 + 1) * Math.sin(a) + 4.5);
  });
  g2.font = '11px system-ui, sans-serif'; g2.fillStyle = '#8f95a8'; g2.textAlign = 'left';
  grid.forEach((l) => { if (l.oct && rOfF(l.f) > ri + 8) g2.fillText(l.name, X + 4, Y + rOfF(l.f) - 3); });
  readout();
}
/** Lo de debajo del ratón (o lo que se está dibujando): rumbo y notas, arriba a la izquierda. */
function readout() {
  let t = '';
  if (drag?.kind === 'draw' && drag.rect) {
    const [p0, p1, f0, f1] = drag.rect, a = dirOf(p0 + STEP_P / 2), b = dirOf(p1 - STEP_P / 2);
    t = `${a === b ? a : `${a}–${b}`} · ${fName(nearF(f0))}–${fName(nearF(f1))}`;
  } else if (drag?.kind === 'rect' || drag?.kind === 'edge') {
    const rc = mix.zones[drag.k]?.rects[drag.j];
    if (rc) t = `${fName(nearF(rc[2]))}–${fName(nearF(rc[3]))} (${hz(rc[2])}–${hz(rc[3])})`;
    if (drag.out) t = 'Soltar para quitar';
  } else if (hover && !drag) {
    const p = polar ? scr.p : pOf(hover.x), f = fOf(clampY(hover.y)), [i, j] = cellF(f);
    if (i !== j || i < NF - 1) {
      const b = i === j ? i + 1 : j;
      t = `${dirOf(p)} · ${fName(i)}–${fName(b)} (${hz(grid[i].f)}–${hz(grid[b].f)})`;
    }
  }
  if (!t) return;
  g2.font = '600 12px system-ui, sans-serif';
  const w = g2.measureText(t).width + 14, x = polar ? 6 : x0() + 6, y = polar ? 6 : y0() + 6;
  g2.fillStyle = 'rgba(15,17,21,.82)'; g2.beginPath(); g2.roundRect(x, y, w, 22, 6); g2.fill();
  g2.fillStyle = drag?.out ? '#ff5a36' : '#eceef3'; g2.fillText(t, x + 7, y + 15);
}
/** Radar: el mapa de calor en polar (se rehace al cambiar el mapa o el tamaño; en medio, se reutiliza). */
const polarHeat = { cv: document.createElement('canvas'), key: '' };
function radarHeat() {
  if (!heatPixels) return null;
  const Rr = Math.round(R()), ri = r0(), key = `${heatStamp}:${Rr}`;
  if (polarHeat.key === key) return polarHeat.cv;
  polarHeat.key = key;
  const n = 2 * Rr, c = polarHeat.cv;
  c.width = n; c.height = n;
  const out = new ImageData(n, n), src = heatPixels.data, P = HEAT_P, F = HEAT_F;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const dx = i + 0.5 - Rr, dy = j + 0.5 - Rr, r = Math.hypot(dx, dy);
      if (r < ri || r > Rr) continue;
      // Columna (dando la vuelta por detrás: los dos extremos son vecinos) y fila (los agudos, arriba en la imagen).
      const u = ((Math.atan2(dx, -dy) / Math.PI + 1) / 2) * P - 0.5, v = (1 - (r - ri) / (Rr - ri)) * F - 0.5;
      const ua = Math.floor(u), ta = u - ua, va = Math.max(0, Math.min(F - 1, Math.floor(v))), vb = Math.min(F - 1, va + 1), tb = Math.max(0, Math.min(1, v - va));
      const c0 = ((ua % P) + P) % P, c1 = (c0 + 1) % P, o = (j * n + i) * 4;
      for (let k = 0; k < 4; k++) {
        const a = src[(va * P + c0) * 4 + k] * (1 - ta) + src[(va * P + c1) * 4 + k] * ta;
        const b = src[(vb * P + c0) * 4 + k] * (1 - ta) + src[(vb * P + c1) * 4 + k] * ta;
        out.data[o + k] = a * (1 - tb) + b * tb;
      }
    }
  }
  c.getContext('2d').putImageData(out, 0, 0);
  return c;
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
    const [px, py] = toS(xOf(p * 0.97), yOf(f));
    g2.fillRect(px - s / 2, py - s / 2, s, s);
  }
  g2.globalAlpha = 1;
}
function draw() {
  requestAnimationFrame(draw);
  if (!W) return;
  g2.clearRect(0, 0, W, H);
  if (heatShown && polar) { const c = radarHeat(); if (c) g2.drawImage(c, cx() - c.width / 2, cy() - c.height / 2); }
  else if (heatShown) { g2.imageSmoothingEnabled = true; g2.drawImage(heatShown, x0(), y0(), x1() - x0(), y1() - y0()); }
  zones();
  if (inL) { dots(inL, inR, 'rgba(180,186,204,.45)'); dots(outL, outR, '#ff6b4a'); }
  axes();
}
requestAnimationFrame(draw);
push();
heatChanged();
status();

// Radar o plano (se recuerda en el navegador).
function setView(radar) {
  polar = radar;
  try { localStorage.setItem('chordbook.mixer.view', radar ? 'radar' : 'plano'); } catch { /* sin recordar */ }
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.view === 'radar') === radar)));
  hover = null;
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view === 'radar')));
setView(polar);
document.querySelectorAll('[data-map]').forEach((b) => b.addEventListener('click', () => setMap(b.dataset.map)));
setMap(mapView);

// Para las pruebas: escuchar un flujo cualquiera en vez de una pestaña.
window.__mixer = { listen, setView, setMap, get chords() { return chordsShown; }, get pos() { return songPos(); }, get ticks() { return ticks.get(songId)?.length || 0; }, get mix() { return mix; }, get live() { return live; }, get out() { return [outL, outR]; } };

// La partitura de lo que sale, solo con el desplegable abierto y si ha cambiado
let scoreSig = '';
function drawScore(ev, off) {
  const box = $('#mx-ch-score');
  box.hidden = !ev.length;
  if (!box.open || !ev.length) { if (!box.open) scoreSig = ''; return; }
  const sig = `${chMode}|${off}|${latin}|${JSON.stringify(ev)}`;
  if (sig === scoreSig) return;
  scoreSig = sig;
  const tp = guessTempo(ev);
  $('#mx-ch-score-tempo').textContent = `Pulso calculado: ${Math.round(tp.bpm)} por minuto. Al guardar la pista, en ChordBook se puede corregir y exportar (MusicXML, MIDI).`;
  $('#mx-ch-svg').innerHTML = scoreSvg({ kind: chMode, ev }, { off, latin, perLine: 2, ...tp });
}
$('#mx-ch-score').addEventListener('toggle', () => drawChords(true));
