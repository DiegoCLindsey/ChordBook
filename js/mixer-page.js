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
  setGain, setGate, setTune, mergeZones, chosen, GMIN, GMAX, gridF, LINES_F, GRID_P, STEP_P, nearF, cellF, cellsRect, wrapRect, snapP,
  presetRects, presetName, DIRS,
  mergeHeat, heatValues, heatLayer, setLayer, inMap, TICK_HOPS, HEAT_F, HEAT_P, FMIN, FMAX, MIX_V, mixerSupport,
} from './mixer.js';
import { proposeGroups, isGroupName, MIN_TICKS } from './groups.js';
import { Chromagram, Pulse, clock, chordsText, parseChords, synthChords, pcText } from './harmony.js';
import { noteName, spellingFor, hue } from './music.js';
import { STEMS, ORT_GPU, gpuList, PARTS, visibleParts, KARAOKE_FILES, OUT_SR, MODEL_BYTES, CHORD_FILES, LYRICS_FILES, FILES, Tape, modelReady, downloadModel, deleteModel, loadStems, saveStems, deleteStems, deleteAllStems, stemsUsage, stemKeys, addSeg, sepRuns, missing, stemsSpan, mb } from './stems.js';
import { StemPlayer, decodeBlock } from './stem-player.js';
import { chordOf } from './chords-ai.js';
import { bassLine, octaveOf, snapChords } from './bass.js';
import { HARM, harmOf, stemHas } from './ai-extract.js';
import { splitLines, lyricsText, parseLyrics, buildSong } from './lyrics-ai.js';
import { scoreOf, beatsOf, keyOfChords, fromSheet } from './score.js';
import { plan as etaPlan, learn, measured, rateOf, span, endsAt, DUR0 } from './eta.js';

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

// El tema de la app: se sigue si se cambia en ChordBook (u otra pestaña) o en el sistema
{
  const dq = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let t = 'auto';
    try { t = localStorage.getItem('chordbook.theme') || 'auto'; } catch { /* sin almacenamiento */ }
    const dark = t === 'dark' || (t !== 'light' && dq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0e0e11' : '#f7f6f2');
  };
  addEventListener('storage', (e) => { if (e.key === 'chordbook.theme' || e.key === null) apply(); });
  dq.addEventListener?.('change', apply);
}
// El color de la canción que suena (el de su portada, como en ChordBook): el acento de todo
function songTint(c) {
  const root = document.documentElement, ok = c && ['light', 'dark'].every((th) => /^\d{1,3} \d{1,3} \d{1,3}$/.test(c[th]?.acc || '') && /^\d{1,3} \d{1,3} \d{1,3}$/.test(c[th]?.ink || ''));
  root.classList.toggle('song-tinted', !!ok);
  if (!ok) return;
  for (const th of ['light', 'dark']) {
    root.style.setProperty(`--song-acc-${th}`, c[th].acc);
    root.style.setProperty(`--song-ink-${th}`, c[th].ink);
  }
}
// Consejo: ponerlo al lado de ChordBook con la vista dividida de Chrome (hasta que se cierre)
{
  const tip = $('#mx-tip'), K = 'chordbook.mixer.tip';
  let seen = false;
  try { seen = localStorage.getItem(K) === '1'; } catch { /* da igual */ }
  if (tip && !seen && !matchMedia('(hover: none) and (pointer: coarse)').matches) tip.hidden = false;
  $('#mx-tip-x')?.addEventListener('click', () => { tip.hidden = true; try { localStorage.setItem(K, '1'); } catch { /* da igual */ } });
}
const say = (m) => chan?.postMessage(m);

// ---------- Audio ----------
let ac = null, node = null, stream = null, source = null, inL, inR, outL, outR;
let spk = null; // lo que va a los altavoces
let inBus = null, liveGain = null, recNode = null, player = null; // lo que entra al motor: lo capturado y las pistas

// La escala para afinar: la de la tonalidad original de la canción (la guardada en ChordBook o, si
// no, la sacada del audio), en el tono del audio.
const scaleKey = () => (tone && tone.id === songId && tone.key) || chordsShown?.key || null;
function scaleOf(key) {
  if (!key) return null;
  const iv = key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11], sc = new Array(12).fill(false);
  for (const i of iv) sc[(key.pc + i) % 12] = true;
  return sc;
}
let scaleSent = '';
const params = () => { const p = engineParams(mix, soft), sc = scaleOf(scaleKey()); scaleSent = JSON.stringify(sc); return sc ? { ...p, scale: sc } : p; };
/** Si cambió la tonalidad y hay algo afinado a la escala, al motor. */
function scaleCheck() { if (node && JSON.stringify(scaleOf(scaleKey())) !== scaleSent && mix.zones.some((z) => z.tune === 2)) node.port.postMessage(params()); }
/** Lo elegido cambió: al motor y a los botones. */
function push() {
  chordsDirty = true; // puede ser otra selección: otros acordes
  const sent = params();
  node?.port.postMessage(sent);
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
const grams = new Map(); // canción y selección → Chromagram
const pulses = new Map(); // canción → Pulse (el pulso es de toda la canción, se elija lo que se elija)
const selSig = () => { const e = engineParams(mix, soft); return e.zones.length ? JSON.stringify([e.zones.map((z) => [z.rects, z.layer, !!z.neg]), e.inv, e.floor]) : 'todo'; };
const pulseKey = () => `${songId}|${local() ? 'aquí' : ''}`;
const gramKey = () => `${pulseKey()}|${selSig()}`;
function gram(make = false) {
  const key = gramKey();
  if (!grams.has(key) && make) grams.set(key, new Chromagram());
  return grams.get(key) || null;
}
function pulse(make = false) {
  const key = pulseKey();
  if (!pulses.has(key) && make) pulses.set(key, new Pulse());
  return pulses.get(key) || null;
}
// ---------- Vista: «De la canción a la hoja» (pasos) o «Frecuencias» (avanzado) ----------
let tab = 'song';
try { const t = localStorage.getItem('chordbook.mixer.tab'); if (t === 'adv' || t === 'list') tab = t; } catch { /* la canción */ }
let earOn = false; // los acordes al oído, en Frecuencias
try { earOn = localStorage.getItem('chordbook.mixer.chords') === '1'; } catch { /* cerrados */ }
const stepOpen = new Set(); // los pasos desplegados (por número), de la canción stepsFor
let stepsFor = null;
try { const v = JSON.parse(localStorage.getItem('chordbook.mixer.steps')); if (v && Array.isArray(v.open)) { v.open.forEach((n) => stepOpen.add(n)); stepsFor = v.key; } } catch { /* ninguno */ }
const loaded = new Map(); // enlace → qué se ha leído ya de lo guardado (pistas, acordes, letra, montada)
const isOpen = (n) => tab === 'song' && stepOpen.has(n);
const chordsOn = () => (tab === 'song' ? isOpen(2) : earOn);
let chordsDirty = true, chordsAt = 0, chordsShown = null;
// Lo mínimo que dura un acorde, en tiempos del pulso de la canción (0: libre, cambia cuando sea)
const MINS = [[0, 'libre'], [1, '1 tiempo'], [2, '2 tiempos'], [4, '1 compás'], [8, '2 compases']];
let minIdx = 2;
try { const v = Number(localStorage.getItem('chordbook.mixer.chmin')); if (Number.isInteger(v) && v >= 0 && v < MINS.length && localStorage.getItem('chordbook.mixer.chmin') !== null) minIdx = v; } catch { /* 2 tiempos */ }
function chordTick(t) {
  let at;
  if (local()) { localT += (t.hops * 512) / (ac?.sampleRate || 48000); at = localT - lagSecs(); }
  else { if (!posState.playing) return; at = songPos() - lagSecs(); }
  gram(true).add(at, t.chroma);
  // Los golpes, salto a salto (el tramo, centrado en at)
  if (t.flux) { const p = pulse(true), hs = 512 / (ac?.sampleRate || 48000); t.flux.forEach((v, j) => p.add(at + (j - (t.hops - 1) / 2) * hs, v)); }
  chordsDirty = true;
}
function chordSong() { stopSynth(); localT = 0; chordsDirty = true; chordsShown = null; aiMsg = ''; drawChords(true); }
// El tono de la app: cuánto se transpone la canción (todo se ve y se oye así) y su tonalidad guardada.
let tone = null;
let songMeta = { title: '', artist: '' };
const songOff = () => (tone && tone.id === songId ? tone.off || 0 : 0);
const mod12 = (n) => ((n % 12) + 12) % 12;
const keyText = (pc, minor) => `${noteName(pc, { notation: latin ? 'latin' : 'american', pretty: true, spelling: spellingFor(pc, minor) })} ${minor ? 'menor' : 'mayor'}`;
const evName = (e) => `${pcText(e[2] + songOff(), latin)}${e[3]}${Number.isInteger(e[4]) ? `/${pcText(e[4] + songOff(), latin)}` : ''}${Number.isFinite(e[5]) ? octaveOf(e[5] + songOff()) : ''}`;
/** Qué pasa, si aún no hay nada. */
function chordsWait(res) {
  if (!stream) return 'Pulsa «Empezar» y dale al play: sale mientras suena.';
  if (!songId) return 'Abre una canción en ChordBook y dale al play.';
  if (!local() && !posState.playing) return 'La canción está parada: dale al play en ChordBook.';
  if (res?.secs) return `Escuchando${chosen(mix).length || subtracted(mix).length ? ' lo elegido' : ''}… sale en unos segundos (cada selección tiene lo suyo).`;
  return 'Dale al play: sale mientras suena (de lo que tengas elegido; cada selección tiene lo suyo).';
}
// Lo corregido a mano (por canción, selección y mínimo): { ev, text, off }; ya no sigue a lo que se oye.
const edited = new Map();
const editKey = () => (aiOn() ? `${bassOn() ? 'bajo' : 'ia'}|${chKey()}` : `${gramKey()}|${minIdx}`);
/** Lo sacado: al oído (de lo que suena), con IA o la línea de bajo (de toda la canción). */
const shownEv = () => (aiOn() ? aiGot()?.ev || [] : chordsShown?.ev || []);
/** Lo que vale ahora: lo corregido o lo sacado. */
const currentEv = () => edited.get(editKey())?.ev || shownEv();

// Oír lo que hay (sintetizado, en el tono en que se ve la canción).
let synth = null; // { ctx, play }
function stopSynth() {
  if (!synth) return;
  for (const x of synth.all || [synth.play]) x.stop();
  synth.ctx.close().catch(() => {});
  synth = null;
  $('#mx-ch-play').textContent = '▶ Tocar';
  $('#mx-ch-playall').textContent = '▶ Todas a la vez';
}
/** Todo lo sacado de la canción (los acordes de cada pista y la línea de bajo), con su timbre. */
function allTracks(key = stemKey) {
  const out = [];
  for (const id of Object.keys(CH_STEMS)) {
    const k = id === 'all' ? key : `${key}#${id}`, ev = edited.get(`ia|${k}`)?.ev || aiChords.get(k)?.ev;
    if (ev?.length) out.push({ id, ev, voice: id === 'guitar' || id === 'piano' ? id : null, gain: id === 'all' || id === 'other' ? 0.12 : 0.16 });
  }
  const b = edited.get(`bajo|${key}`)?.ev || bassLines.get(key)?.ev;
  if (b?.length) out.push({ id: 'bass', ev: b, bass: true, gain: 0.2 });
  return out;
}
function playAll() {
  if (synth) { const was = !!synth.all; stopSynth(); if (was) return; }
  const tr = allTracks();
  if (tr.length < 2) return;
  const ctx = new AudioContext(), end = Math.max(...tr.map((x) => x.ev.at(-1)[0] + x.ev.at(-1)[1]));
  const t = local() ? localT : songPos(), from = Number.isFinite(t) && t > 0.5 && t < end - 0.2 ? t : 0;
  const all = tr.map((x) => synthChords(ctx, x.ev, { off: songOff(), from, bass: !!x.bass, voice: x.voice, gain: x.gain }));
  const dur = Math.max(...all.map((x) => x.dur)), timer = setTimeout(() => stopSynth(), (dur + 0.3) * 1000);
  synth = { ctx, all: [...all, { stop: () => clearTimeout(timer) }] };
  $('#mx-ch-playall').textContent = '■ Parar';
}
function playChords() {
  if (synth) { const was = !synth.all; stopSynth(); if (was) return; }
  const ev = currentEv();
  if (!ev.length) return;
  const ctx = new AudioContext();
  // Desde donde va el reproductor (si suena, a la vez que la canción); si no se sabe o ya acabó, desde el principio
  const t = local() ? localT : songPos();
  const from = Number.isFinite(t) && t > 0.5 && t < ev.at(-1)[0] + ev.at(-1)[1] - 0.2 ? t : null;
  synth = { ctx, play: synthChords(ctx, ev, { off: songOff(), from, bass: bassOn(), voice: chVoice(), onAt: (i) => {
    if (i < 0) { stopSynth(); return; }
    $('#mx-ch-cur').textContent = evName(ev[i]);
    $('#mx-ch-next').textContent = ev[i + 1] ? `→ ${evName(ev[i + 1])}` : '';
  } }) };
  $('#mx-ch-play').textContent = '■ Parar';
}
/** Rehace lo sacado (como mucho una vez por segundo), el texto (si no se está corrigiendo) y lo que suena. */
function drawChords(force = false) {
  const box = $('#mx-ch');
  box.hidden = !chordsOn();
  $('#mx-ch-btn').setAttribute('aria-pressed', String(earOn));
  if (!chordsOn()) return;
  const now = Date.now(), off = songOff();
  if (force || (chordsDirty && now - chordsAt > 1000)) {
    chordsAt = now; chordsDirty = false;
    const g = gram(), every = MINS[minIdx][0];
    // El pulso de la canción (de los golpes de todo lo oído)
    const tempo = pulse()?.beats() || null;
    $('#mx-ch-bpm').textContent = tempo ? `♩ ${Math.round(tempo.bpm)}` : pulse() ? 'pulso: escuchando…' : '';
    $('#mx-ch-bpm').title = tempo ? `Pulso de la canción: ${tempo.bpm} tiempos por minuto` : 'Hacen falta unos segundos de canción para saber su pulso';
    if (!g) chordsShown = null;
    else {
      const r = g.detect(every && tempo ? { beats: tempo.beats, every } : null);
      chordsShown = { ev: r.segs.map((c) => [c.t0, Math.round((c.t1 - c.t0) * 100) / 100, c.root, c.suffix]), key: r.key, secs: g.secs() };
    }
    const any = chosen(mix).length + subtracted(mix).length > 0, ai = aiOn(), got = ai ? aiGot() : null;
    $('#mx-ch-of').textContent = bassOn() ? 'Línea de bajo (de su pista)' : ai ? `Acordes con IA${got ? ` (${got.from})` : chStem !== 'all' ? ` (de la pista de ${CH_STEMS[chStem].name.toLowerCase()})` : ''}` : `Acordes de ${any ? 'lo elegido' : 'toda la canción'}`;
    drawChStems();
    document.querySelectorAll('#mx-ch-src [data-src]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.src === chSrc)));
    $('#mx-ch-minrow').hidden = ai;
    $('#mx-ch-ai').hidden = !ai || !!aiJob;
    $('#mx-ch-ai').textContent = got ? 'Volver a sacar' : bassOn() ? 'Sacar las notas' : 'Sacar con IA';
    $('#mx-ch-ai').disabled = !aiSource().ok;
    $('#mx-ch-ai').title = aiSource().why;
    $('#mx-ch-aimsg').textContent = ai ? aiMsg : '';
    const key = ai ? null : chordsShown?.key;
    scaleCheck();
    $('#mx-ch-key').textContent = key ? `Tonalidad: ${keyText(key.pc, key.minor)}${off ? ` (se toca en ${keyText(mod12(key.pc + off), key.minor)})` : ''}` : off ? `Tono de la canción: ${off > 0 ? '+' : ''}${off}` : '';
    // La tonalidad del audio es la original de la canción: se puede guardar como tal
    const saved = tone && tone.id === songId ? tone.key : undefined;
    $('#mx-ch-setkey').hidden = !key || !songId || saved === undefined || (saved && saved.pc === key.pc && !!saved.minor === key.minor);
    $('#mx-ch-secs').textContent = !ai && chordsShown?.secs ? `escuchado ${clock(chordsShown.secs)}` : '';
    const ed = edited.get(editKey()), ta = $('#mx-ch-text');
    if (document.activeElement !== ta) {
      const txt = chordsText(ed ? ed.ev : shownEv(), { latin, off });
      const want = ed && ed.off === off ? ed.text : txt;
      if (ta.value !== want) ta.value = want;
    }
    ta.placeholder = ai ? (aiJob ? '' : !aiSource().ok ? aiSource().why : bassOn() ? 'Pulsa «Sacar las notas»: escucha la pista de bajo entera y saca lo que toca, nota a nota (minuto, nota y duración).' : chStem !== 'all' ? `Pulsa «Sacar con IA»: escucha la pista de ${CH_STEMS[chStem].name.toLowerCase()} entera y saca sus acordes (y con «Tocar» se oyen como ${chStem === 'other' ? 'un órgano' : `un ${CH_STEMS[chStem].name.toLowerCase()}`}).` : 'Pulsa «Sacar con IA»: escucha la canción entera (lo separado o lo grabado) y saca los acordes.') : chordsWait(chordsShown);
    $('#mx-ch-edited').hidden = !ed;
    const ev = currentEv();
    $('#mx-ch-play').disabled = $('#mx-ch-copy').disabled = !ev.length;
    const nAll = ai && stemKey ? allTracks().length : 0;
    $('#mx-ch-playall').hidden = nAll < 2;
    $('#mx-ch-playall').title = `Todo lo sacado de la canción a la vez, cada pista con su timbre (${allTracks().map((x) => (x.id === 'bass' ? 'bajo' : CH_STEMS[x.id].name.toLowerCase())).join(', ')})`;
    $('#mx-ch-now').hidden = !ev.length;
  }
  $('#mx-ch-note').hidden = !(local() && songId && stream);
  if (synth && !synth.all) return; // lo marca lo que se toca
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

// ---------- Versión nueva ----------
// Esta ventana se abre desde ChordBook y puede pasar horas abierta: si sale una versión nueva (el
// service worker la tiene esperando, o la app ya se ha actualizado), lo dice y se actualiza aquí
// (recargando: si estaba filtrando, hay que volver a pulsar «Empezar»).
let swReg = null, swReload = false;
function newVersion(why) {
  const el = $('#mx-new');
  el.hidden = false;
  el.querySelector('span').textContent = why;
  const busy = sepJob || sideJob || aiJob || lyJob || kaJob || batch.on || mass.on;
  $('#mx-new-go').title = `${busy ? 'Ahora hay algo en marcha: se cortará. ' : ''}Recarga esta ventana con la versión nueva${stream ? ' (luego, vuelve a pulsar «Empezar»)' : ''}`;
}
$('#mx-new-go').addEventListener('click', () => {
  if (swReg?.waiting) { swReload = true; swReg.waiting.postMessage('skipWaiting'); setTimeout(() => location.reload(), 3000); } else location.reload();
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReload) location.reload();
    else newVersion('ChordBook se ha actualizado. Esta ventana sigue con la versión de antes: actualízala para tener lo nuevo.');
  });
  navigator.serviceWorker.getRegistration().then((reg) => {
    if (!reg) return;
    swReg = reg;
    const check = () => { if (reg.waiting && navigator.serviceWorker.controller) newVersion('Hay una versión nueva de ChordBook. Esta ventana sigue con la de antes.'); };
    check();
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') check(); }); });
    reg.update().catch(() => {});
    setInterval(() => reg.update().catch(() => {}), 20 * 60e3);
  }).catch(() => {});
}

// ---------- Acordes con IA (de toda la canción) ----------
// Con el modelo de acordes (chords-ai.js, 9 MB, se descarga al usarlo por primera vez), de las
// pistas separadas sin batería ni voz (el bajo, guitarra, piano y otros: se oye mejor la armonía)
// o, si no hay, de lo grabado de la canción. Lo sacado se guarda en este navegador, por enlace.
let songSrc = 'ai'; // en «De la canción a la hoja»: los acordes o la línea de bajo
try { if (localStorage.getItem('chordbook.mixer.chsrc') === 'bass') songSrc = 'bass'; } catch { /* acordes */ }
let chSrc = tab === 'adv' ? 'ear' : songSrc;
/** De toda la canción (con IA o la línea de bajo), no de lo que suena. */
const aiOn = () => chSrc !== 'ear';
const bassOn = () => chSrc === 'bass';
const aiChords = new Map(); // enlace → { ev, from, tuning, at } o null
// La línea de bajo (bass.js): de la pista de bajo, nota a nota ([t, d, nota, '', null, midi])
const bassLines = new Map(); // enlace → { ev, tuning, at } o null
// Los acordes de toda la armonía (sin batería ni voz) o de una pista sola (enlace#pista)
const CH_STEMS = { all: { name: 'Todo', emoji: '' }, ...Object.fromEntries(['guitar', 'piano', 'other'].map((id) => { const x = STEMS.find((y) => y.id === id); return [id, { ...x, i: STEMS.indexOf(x) }]; })) };
let chStem = 'all';
try { const v = localStorage.getItem('chordbook.mixer.chstem'); if (CH_STEMS[v]) chStem = v; } catch { /* todo */ }
const chKey = (key = stemKey, stem = chStem) => (stem === 'all' || bassOn() ? key : `${key}#${stem}`);
/** Con qué timbre se tocan: la guitarra rasgueada, el piano como un piano; lo demás, como siempre. */
const chVoice = () => (!aiOn() || bassOn() ? null : chStem === 'guitar' || chStem === 'piano' ? chStem : null);
const aiGot = (key = stemKey) => (bassOn() ? bassLines.get(key) : aiChords.get(chKey(key)));
let aiJob = null, aiMsg = '', aiReady = false;
modelReady(CHORD_FILES).then((ok) => { aiReady = ok; recState(); }).catch(() => {});
const AI_CACHE = 'chordbook.ai';
const aiReq = (key) => new Request(new URL(`ai/chords/${encodeURIComponent(key)}`, location.href).href);
const bassReq = (key) => new Request(new URL(`ai/bass/${encodeURIComponent(key)}`, location.href).href);
async function aiLoad(key) {
  if (!key || aiChords.has(key)) return;
  aiChords.set(key, null); bassLines.set(key, null);
  try {
    const c = await caches.open(AI_CACHE);
    const subs = Object.keys(CH_STEMS).filter((x) => x !== 'all').map((x) => `${key}#${x}`);
    const [r, rb, ...rs] = await Promise.all([c.match(aiReq(key)), c.match(bassReq(key)), ...subs.map((k) => c.match(aiReq(k)))]);
    if (r) aiChords.set(key, await r.json());
    if (rb) bassLines.set(key, await rb.json());
    for (let j = 0; j < subs.length; j++) aiChords.set(subs[j], rs[j] ? await rs[j].json() : null);
    // Lo corregido a mano, con lo sacado
    for (const k of [key, ...subs]) if (aiChords.get(k)?.edit) edited.set(`ia|${k}`, aiChords.get(k).edit);
    if (bassLines.get(key)?.edit) edited.set(`bajo|${key}`, bassLines.get(key).edit);
  } catch { /* nada */ }
  loadedOne(key, 'ai');
  if (key === stemKey) drawChords(true);
}
async function aiSave(key, v, bass = false) {
  (bass ? bassLines : aiChords).set(key, v);
  try { await (await caches.open(AI_CACHE)).put((bass ? bassReq : aiReq)(key), new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })); } catch { /* sin sitio */ }
  say({ type: 'aiChanged', key: key.replace(/#(guitar|piano|other)$/, '') }); // el reproductor de la app los sintetiza
}
/** De dónde se sacarían: las pistas separadas o lo grabado. */
function aiSource(kind = bassOn() ? 'bass' : 'chords', stem = chStem) {
  const st = stemsOf(), tape = stemKey && tapes.get(stemKey), heard = tape ? tape.secs() : 0;
  if (!stemKey) return { ok: false, why: 'Abre una canción en ChordBook.' };
  if (kind === 'bass') return st ? { ok: true, why: 'Escuchar la pista de bajo y sacar sus notas, una a una' } : { ok: false, why: 'Hace falta la canción separada (Pistas IA): las notas salen de la pista de bajo.' };
  if (stem !== 'all') {
    const nm = CH_STEMS[stem].name.toLowerCase();
    if (!st) return { ok: false, why: `Hace falta la canción separada (Pistas IA): los acordes salen de la pista de ${nm}.` };
    if (!stemHas(st, CH_STEMS[stem].i)) return { ok: false, why: `No está la pista de ${nm} (se guardaron solo la voz y el resto): vuelve a separar la canción.` };
    return { ok: true, why: `Escuchar la pista de ${nm} y sacar sus acordes` };
  }
  if (st) return { ok: true, why: 'Escuchar las pistas separadas (sin batería ni voz) y sacar los acordes de toda la canción' };
  if (heard >= 10) return { ok: true, why: `Escuchar lo grabado (${clock(heard)}) y sacar sus acordes` };
  return { ok: false, why: 'Hace falta la canción: sepárala (Pistas IA) o ponla entera con «Empezar» pulsado (se graba al sonar).' };
}
/** El audio (mono) de unas pistas (o, sin pistas, lo grabado) y de qué es; note(texto) va avisando. */
async function aiAudio(which = HARM, note = (t) => { aiMsg = t; drawChords(true); }, st = stemsOf()) {
  if (st) {
    const end = stemsSpan(st).end, blocks = Math.ceil(end / 4), x = new Float32Array(Math.ceil(end * OUT_SR));
    for (let k = 0; k < blocks; k++) {
      const bufs = await decodeBlock(st, k, new Set(which)), at = k * 4 * OUT_SR;
      for (const i of which) {
        const L = bufs[i].getChannelData(0), R = bufs[i].getChannelData(1);
        for (let j = 0; j < L.length && at + j < x.length; j++) x[at + j] += 0.5 * (L[j] + R[j]);
      }
      note(`Juntando las pistas… ${Math.round(((k + 1) / blocks) * 100)} %`);
    }
    return { x, sr: OUT_SR, from: which.length > 1 ? 'de las pistas, sin batería ni voz' : which[0] >= STEMS.length ? 'de la pista del resto (sin voz)' : `de la pista de ${STEMS[which[0]].name.toLowerCase()}` };
  }
  const tape = tapes.get(stemKey), runs = tape.runs(0.2), end = runs.at(-1)[1];
  const [L, R] = tape.read(0, Math.ceil(end * tape.sr)), x = new Float32Array(L.length);
  for (let j = 0; j < L.length; j++) x[j] = 0.5 * (L[j] + R[j]);
  return { x, sr: tape.sr, from: 'de lo grabado' };
}
// --- Lo que tarda cada paso en este ordenador (por segundo de canción) y lo que dura cada canción ---
const SPEED_K = 'chordbook.mixer.speed', DURS_K = 'chordbook.mixer.durs';
let speed = {}, songDurs = {};
try { speed = JSON.parse(localStorage.getItem(SPEED_K) || '{}') || {}; } catch { /* nada medido */ }
try { songDurs = JSON.parse(localStorage.getItem(DURS_K) || '{}') || {}; } catch { /* nada */ }
/** Lo que ha tardado un paso (s) con una canción de songSecs segundos. */
function tookSecs(kind, secs, songSecs, how) {
  speed = learn(speed, kind, secs, songSecs, how);
  try { localStorage.setItem(SPEED_K, JSON.stringify(speed)); } catch { /* da igual */ }
}
function noteDur(key, secs) {
  if (!key || !(secs >= 5) || Math.abs((songDurs[key] || 0) - secs) < 1) return;
  songDurs[key] = Math.round(secs);
  try { localStorage.setItem(DURS_K, JSON.stringify(songDurs)); } catch { /* da igual */ }
}
const stDur = (st) => stemsSpan(st).end;
/** La línea de bajo: de la pista de bajo, nota a nota (sin modelo: YIN, en esta ventana). */
/** La línea de bajo de una canción: la de ahora o (en la lista) otra con sus capas (st). */
async function bassRun(key = stemKey, st = null) {
  if (aiJob || !key || (!st && !aiSource('bass').ok)) return;
  aiJob = { key, worker: null };
  stopSynth();
  try {
    const t0 = performance.now();
    const { x, sr } = await aiAudio([STEMS.findIndex((x1) => x1.id === 'bass')], undefined, st || stemsOf());
    const secs = x.length / sr;
    noteDur(key, secs);
    aiMsg = 'Escuchando el bajo…'; drawChords(true);
    const r = await bassLine(x, sr, { onProgress: (i, n) => { aiMsg = `Escuchando el bajo… ${Math.round((i / Math.max(1, n)) * 100)} %`; drawChords(true); } });
    const ev = r.notes.map((nt) => [nt.t, nt.d, mod12(nt.midi), '', null, nt.midi]);
    tookSecs('bass', (performance.now() - t0) / 1000, secs);
    await aiSave(key, { ev, tuning: r.tuning, at: Date.now() }, true);
    edited.delete(`bajo|${key}`);
    aiMsg = `${ev.length} notas${Math.abs(r.tuning) >= 0.05 ? ` (afinación corregida ${r.tuning > 0 ? '+' : ''}${Math.round(r.tuning * 100)} cents)` : ''}.`;
  } catch (e) {
    aiMsg = `No se han podido sacar: ${e?.message || e}`;
  } finally {
    aiJob = null;
    chordsDirty = true;
    drawChords(true);
  }
}
async function aiRun(kind = bassOn() ? 'bass' : 'chords', key = stemKey, st = null, stem = 'all') {
  if (kind === 'bass') return bassRun(key, st);
  if (aiJob || !key || (!st && !aiSource('chords', stem).ok)) return;
  aiJob = { key, worker: null };
  stopSynth();
  try {
    if (!(await modelReady(CHORD_FILES))) {
      const total = CHORD_FILES.reduce((a, f) => a + f.bytes, 0);
      await downloadModel((got) => { aiMsg = `Descargando el modelo de acordes… ${mb(got)} de ${mb(total)}`; drawChords(true); }, undefined, CHORD_FILES);
      aiReady = true;
    }
    const t0 = performance.now();
    const { x, sr, from } = await aiAudio(stem === 'all' ? (st || stemsOf() ? harmOf(st || stemsOf()) : HARM) : [CH_STEMS[stem].i], undefined, st || stemsOf());
    const secs = x.length / sr;
    noteDur(key, secs);
    const r = await new Promise((res, rej) => {
      const w = aiJob.worker = new Worker(new URL('./chords-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'status') { aiMsg = m.text; drawChords(true); } else if (m.type === 'done') res(m); else if (m.type === 'error') rej(new Error(m.text));
      };
      w.onerror = (e) => rej(new Error(e.message || 'error en el worker'));
      w.postMessage({ cmd: 'chords', x, sr }, [x.buffer]);
    });
    const r2 = (v) => Math.round(v * 100) / 100;
    const ev = r.chords.map((c) => [c, chordOf(c.label)]).filter(([, ch]) => ch)
      .map(([c, ch]) => (ch.bass === null ? [r2(c.t), r2(c.d), ch.root, ch.suffix] : [r2(c.t), r2(c.d), ch.root, ch.suffix, ch.bass]));
    tookSecs('chords', (performance.now() - t0) / 1000, secs);
    const k2 = stem === 'all' ? key : `${key}#${stem}`;
    await aiSave(k2, { ev, from, tuning: r.tuning, at: Date.now() });
    edited.delete(`ia|${k2}`);
    aiMsg = `${ev.length} acordes${stem !== 'all' && !ev.length ? ` (la pista de ${CH_STEMS[stem].name.toLowerCase()} casi no suena)` : ''}${Math.abs(r.tuning) >= 0.05 ? ` (afinación corregida ${r.tuning > 0 ? '+' : ''}${Math.round((r.tuning * 100) / 3)} cents)` : ''}.`;
  } catch (e) {
    aiMsg = `No se han podido sacar: ${e?.message || e}`;
  } finally {
    aiJob?.worker?.terminate();
    aiJob = null;
    chordsDirty = true;
    drawChords(true);
  }
}
$('#mx-ch-ai').addEventListener('click', () => aiRun(undefined, undefined, null, chStem));
/** De qué pista se sacan los acordes (con IA): las que hay. */
function drawChStems() {
  const box = $('#mx-ch-stems'), st = stemsOf();
  box.hidden = !aiOn() || bassOn() || !st;
  if (box.hidden) return;
  if (!box.childElementCount) {
    box.innerHTML = Object.entries(CH_STEMS).map(([id, x]) => `<button type="button" data-stem="${id}" aria-pressed="false">${x.emoji ? `${x.emoji} ` : ''}${x.name}</button>`).join('');
  }
  for (const b of box.querySelectorAll('[data-stem]')) {
    const id = b.dataset.stem, x = CH_STEMS[id], got = aiChords.get(chKey(stemKey, id));
    b.setAttribute('aria-pressed', String(id === chStem));
    b.disabled = id !== 'all' && !stemHas(st, x.i);
    b.classList.toggle('got', !!got?.ev?.length);
    b.title = id === 'all' ? 'De toda la armonía: las pistas sin batería ni voz' : b.disabled ? `No está la pista de ${x.name.toLowerCase()}` : `Solo de la pista de ${x.name.toLowerCase()}${got ? ' (ya sacados)' : ''}`;
  }
}
$('#mx-ch-stems').addEventListener('click', (e) => {
  const b = e.target.closest('[data-stem]');
  if (!b || b.disabled) return;
  chStem = b.dataset.stem;
  try { localStorage.setItem('chordbook.mixer.chstem', chStem); } catch { /* da igual */ }
  stopSynth(); $('#mx-ch-err').textContent = ''; aiMsg = '';
  drawChords(true);
});
$('#mx-ch-src').addEventListener('click', (e) => {
  const b = e.target.closest('[data-src]');
  if (!b) return;
  chSrc = b.dataset.src;
  if (chSrc !== 'ear') songSrc = chSrc;
  try { localStorage.setItem('chordbook.mixer.chsrc', songSrc); } catch { /* da igual */ }
  recState();
  stopSynth(); $('#mx-ch-err').textContent = '';
  drawChords(true);
});
$('#mx-ch-btn').addEventListener('click', () => {
  earOn = !earOn;
  try { localStorage.setItem('chordbook.mixer.chords', earOn ? '1' : '0'); } catch { /* da igual */ }
  drawChords(true);
});
function showMin() {
  $('#mx-ch-min').value = String(minIdx);
  $('#mx-ch-min-v').textContent = MINS[minIdx][1];
}
$('#mx-ch-min').addEventListener('input', (e) => {
  minIdx = Number(e.target.value);
  try { localStorage.setItem('chordbook.mixer.chmin', String(minIdx)); } catch { /* da igual */ }
  showMin(); stopSynth(); $('#mx-ch-err').textContent = '';
  drawChords(true);
});
showMin();
// Corregir a mano: lo escrito vale (si se entiende) y deja de seguir a lo que se oye
let aiEditTimer = 0;
function aiEditKeep() {
  if (!aiOn() || !stemKey) return;
  const got = aiGot(), key = chKey(), bass = bassOn();
  if (!got) return;
  const ed = edited.get(editKey());
  if (ed) got.edit = ed; else delete got.edit;
  clearTimeout(aiEditTimer);
  aiEditTimer = setTimeout(() => aiSave(key, got, bass), 600);
}
$('#mx-ch-text').addEventListener('input', (e) => {
  const off = songOff(), r = parseChords(e.target.value, { off });
  edited.set(editKey(), { ev: r.ev, text: e.target.value, off });
  aiEditKeep();
  $('#mx-ch-err').textContent = r.errors.length ? `No se entiende${r.errors.length > 1 ? 'n las líneas' : ' la línea'} ${r.errors.join(', ')} (minuto, acorde y duración: «0:01.5 ${latin ? 'Lam' : 'Am'} 2»)` : '';
  chordsDirty = true; drawChords(true);
});
$('#mx-ch-edited').addEventListener('click', () => { edited.delete(editKey()); aiEditKeep(); $('#mx-ch-err').textContent = ''; drawChords(true); });
$('#mx-ch-play').addEventListener('click', playChords);
$('#mx-ch-playall').addEventListener('click', playAll);
$('#mx-ch-setkey').addEventListener('click', () => {
  const key = chordsShown?.key;
  if (!key || !songId) return;
  say({ type: 'key', id: songId, key: { pc: key.pc, minor: key.minor } });
  tone = { ...tone, key: { pc: key.pc, minor: key.minor } };
  drawChords(true);
});
$('#mx-ch-copy').addEventListener('click', async () => {
  const text = $('#mx-ch-text').value;
  try { await navigator.clipboard.writeText(text); $('#mx-ch-copy').textContent = 'Copiado'; setTimeout(() => { $('#mx-ch-copy').textContent = 'Copiar'; }, 1500); } catch { /* sin permiso */ }
});

// ---------- Letra con IA ----------
// Con Whisper (lyrics-ai.js, unos 760 MB, se descarga al usarlo por primera vez), de la pista de voz
// si la canción está separada (si no, de lo grabado). Sale por frases con su minuto y el tiempo de
// cada palabra; se corrige como texto y se monta con los acordes en una canción de ChordBook.
let lyJob = null, lyMsg = '', lyReady = false, lyProg = null;
let lyLang = '';
try { lyLang = localStorage.getItem('chordbook.mixer.lylang') || ''; } catch { /* que lo detecte */ }
const lyrics = new Map(); // enlace → { lines, lang, from, at, edit? } o null
modelReady(LYRICS_FILES).then((ok) => { lyReady = ok; recState(); drawLyrics(); }).catch(() => {});
const VOX = [STEMS.findIndex((x) => x.id === 'vocals')];
const lyReq = (key) => new Request(new URL(`ai/lyrics/${encodeURIComponent(key)}`, location.href).href);
async function lyLoad(key) {
  if (!key || lyrics.has(key)) return;
  lyrics.set(key, null);
  try {
    const r = await (await caches.open(AI_CACHE)).match(lyReq(key));
    if (r) lyrics.set(key, await r.json());
  } catch { /* nada */ }
  loadedOne(key, 'ly');
  if (key === stemKey) drawLyrics(true);
}
async function lySave(key, v) {
  lyrics.set(key, v);
  try { await (await caches.open(AI_CACHE)).put(lyReq(key), new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })); } catch { /* sin sitio */ }
}
function lySource() {
  const tape = stemKey && tapes.get(stemKey), heard = tape ? tape.secs() : 0;
  if (!stemKey) return { ok: false, why: 'Abre una canción en ChordBook.' };
  if (stemsOf()) return { ok: true, why: 'Escuchar la pista de voz y sacar la letra de toda la canción' };
  if (heard >= 10) return { ok: true, why: `Escuchar lo grabado (${clock(heard)}; mejor con la canción separada: de la voz sola) y sacar la letra` };
  return { ok: false, why: 'Hace falta la canción: sepárala (Pistas IA, mejor: así escucha la voz sola) o ponla entera con «Empezar» pulsado (se graba al sonar).' };
}
/** Las líneas que valen: lo corregido (si se entiende) o lo sacado. */
function lyLines(got = lyrics.get(stemKey)) {
  if (!got) return [];
  return got.edit != null ? parseLyrics(got.edit, got.lines).lines : got.lines;
}
function lyNote(t) { lyMsg = t; drawLyrics(true); }
/** Cuánto de un audio tiene algo de voz: la parte (de 0 a 1) de tramos de 50 ms por encima de -36 dB. */
function voiced(x, sr) {
  const n = Math.max(1, Math.round(sr * 0.05)), frames = Math.floor(x.length / n);
  let on = 0;
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let j = f * n; j < (f + 1) * n; j++) e += x[j] * x[j];
    if (Math.sqrt(e / n) > 0.016) on++;
  }
  return frames ? on / frames : 0;
}
/** Sin letra: lo sacado no tiene frases (o se ha marcado así): la hoja se monta solo con los acordes. */
const noLyrics = (l) => !!l && !lyLines(l).length;
/** Marcarla como instrumental (sin sacar la letra). */
async function lyNone(key = stemKey) {
  if (!key || lyJob) return;
  await lySave(key, { lines: [], instrumental: true, lang: null, from: 'a mano', at: Date.now() });
  lyMsg = 'Sin letra: la hoja se monta solo con los acordes.';
  drawLyrics(true); drawSteps(true);
}
/** Por dónde va la letra, con el tiempo que lleva (cada segundo, aunque el modelo no diga nada). */
function lyTick() {
  const l = lyJob?.last;
  if (!l) return;
  lyNote(`Escuchando la voz… por ${clock(l.done)} de ${clock(l.total)} (lleva ${clock((performance.now() - lyJob.t0) / 1000)})${l.heard}`);
}
setInterval(lyTick, 1000);
async function lyRun(key = stemKey, st = null) {
  if (lyJob || !key || (!st && !lySource().ok)) return;
  lyJob = { key, worker: null, ctrl: new AbortController(), t0: performance.now() };
  lyProg = null;
  stopSynth();
  try {
    const src = st || stemsOf();
    const t0 = performance.now();
    const { x, sr, from } = await aiAudio(src ? VOX : HARM, lyNote, src);
    const secs = x.length / sr;
    noteDur(key, secs);
    // Con la voz separada y casi muda: instrumental, sin pasar por el modelo (ni descargarlo)
    if (src && voiced(x, sr) < 0.02) {
      await lySave(key, { lines: [], instrumental: true, lang: null, from, at: Date.now() });
      lyMsg = 'La voz casi no suena: se toma como instrumental (la hoja, solo con los acordes).';
      return;
    }
    if (!(await modelReady(LYRICS_FILES))) {
      const total = LYRICS_FILES.reduce((a, f) => a + f.bytes, 0);
      await downloadModel((got) => { lyProg = got / total; lyNote(`Descargando el modelo de voz a texto… ${mb(got)} de ${mb(total)}`); }, lyJob.ctrl.signal, LYRICS_FILES);
      lyReady = true;
      recState();
    }
    lyProg = null;
    if (lyJob) lyJob.secs = secs;
    const lang = lyLang;
    const r = await new Promise((res, rej) => {
      const w = lyJob.worker = new Worker(new URL('./lyrics-worker.js', import.meta.url), { type: 'module' });
      lyJob.rej = rej;
      w.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'status') lyNote(m.text);
        else if (m.type === 'progress') {
          lyProg = m.total ? m.done / m.total : null;
          // Cada trozo de 30 s tarda (más en un ordenador lento): que se vea que va, y qué va entendiendo
          const heard = m.text ? ` · «${m.text.length > 70 ? `…${m.text.slice(-70)}` : m.text}»` : m.phase === 'enc' ? ' · escuchando el trozo (cada 30 s de canción tardan un rato)…' : '';
          if (lyJob) lyJob.last = { done: m.done, total: m.total, heard };
          lyTick();
        }
        else if (m.type === 'done') res(m);
        else if (m.type === 'error') rej(new Error(m.text));
      };
      w.onerror = (e) => rej(new Error(e.message || 'error en el worker'));
      w.postMessage({ cmd: 'lyrics', x, sr, lang }, [x.buffer]);
    });
    tookSecs('lyrics', (performance.now() - t0) / 1000, secs);
    const lines = splitLines(r.segs);
    await lySave(key, { lines, lang: r.lang, from, at: Date.now() });
    lyMsg = lines.length ? `${lines.length} frases${r.lang ? ` (${r.lang})` : ''}.` : 'No se ha oído letra: se toma como instrumental (la hoja, solo con los acordes).';
  } catch (e) {
    lyMsg = e?.name === 'AbortError' ? 'Parado.' : `No se ha podido sacar: ${e?.message || e}`;
  } finally {
    lyJob?.worker?.terminate();
    lyJob = null; lyProg = null;
    drawLyrics(true);
  }
}
let lyAt = 0;
function drawLyrics(force = false) {
  if (!isOpen(3)) return;
  const now = Date.now();
  if (force || now - lyAt > 1000) {
    lyAt = now;
    const got = lyrics.get(stemKey) || null, src = lySource();
    $('#mx-ly-lang').value = lyLang;
    $('#mx-ly-run').hidden = !!lyJob;
    $('#mx-ly-run').textContent = got && !noLyrics(got) ? 'Volver a sacar' : 'Sacar la letra';
    $('#mx-ly-none').hidden = !!lyJob || noLyrics(got) || !stemKey;
    $('#mx-ly-run').disabled = !src.ok;
    $('#mx-ly-run').title = src.why;
    $('#mx-ly-stop').hidden = !lyJob;
    $('#mx-ly-msg').textContent = lyMsg;
    $('#mx-ly-prog').hidden = lyProg == null;
    if (lyProg != null) $('#mx-ly-prog').value = lyProg;
    $('#mx-ly-dl').hidden = lyReady || !!lyJob;
    $('#mx-ly-del').hidden = !lyReady || !!lyJob;
    const ta = $('#mx-ly-text');
    if (document.activeElement !== ta) {
      const want = got ? (got.edit ?? lyricsText(got.lines)) : '';
      if (ta.value !== want) ta.value = want;
    }
    ta.placeholder = lyJob ? '' : noLyrics(got) ? 'Sin letra (instrumental): la hoja se monta solo con los acordes. Si sí tiene, pulsa «Sacar la letra» o escríbela aquí (minuto y frase, una por línea).' : src.ok ? 'Pulsa «Sacar la letra»: escucha la canción entera (la voz, si está separada) y saca la letra con el minuto de cada frase. Si no tiene letra, «Es instrumental».' : `${src.why} Si no tiene letra, «Es instrumental».`;
    $('#mx-ly-edited').hidden = got?.edit == null;
    const n = lyLines(got).length;
    $('#mx-ly-copy').disabled = !n;
  }
  // La frase que suena
  const t = local() ? localT : songPos(), lines = lyLines();
  $('#mx-ly-now').hidden = !lines.length || t === null;
  if (!lines.length || t === null) return;
  let i = -1;
  for (let k = 0; k < lines.length; k++) if (lines[k].t <= t + 0.1) i = k;
  const cur = i >= 0 && t < Math.max(lines[i].e + 1.5, lines[i + 1]?.t ?? 0) ? lines[i].text : '…';
  if ($('#mx-ly-cur').textContent !== cur) $('#mx-ly-cur').textContent = cur;
}
setInterval(() => drawLyrics(), 250);
$('#mx-ly-lang').addEventListener('change', (e) => {
  lyLang = e.target.value;
  try { localStorage.setItem('chordbook.mixer.lylang', lyLang); } catch { /* da igual */ }
});
$('#mx-ly-run').addEventListener('click', () => lyRun());
$('#mx-ly-none').addEventListener('click', () => lyNone());
$('#mx-ly-stop').addEventListener('click', () => {
  if (!lyJob) return;
  lyJob.ctrl.abort();
  lyJob.worker?.terminate();
  lyJob.rej?.(new DOMException('Parado', 'AbortError'));
});
let lyTimer = 0;
$('#mx-ly-text').addEventListener('input', (e) => {
  const key = stemKey, got = lyrics.get(key);
  if (!got) return;
  const r = parseLyrics(e.target.value, got.lines);
  got.edit = e.target.value;
  $('#mx-ly-err').textContent = r.errors.length ? `No se entiende${r.errors.length > 1 ? 'n las líneas' : ' la línea'} ${r.errors.join(', ')} (minuto y frase: «0:12.5 la frase»)` : '';
  clearTimeout(lyTimer);
  lyTimer = setTimeout(() => lySave(key, got), 600);
  drawLyrics(true);
});
$('#mx-ly-edited').addEventListener('click', () => {
  const got = lyrics.get(stemKey);
  if (!got) return;
  delete got.edit;
  $('#mx-ly-err').textContent = '';
  lySave(stemKey, got);
  drawLyrics(true);
});
$('#mx-ly-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#mx-ly-text').value); $('#mx-ly-copy').textContent = 'Copiado'; setTimeout(() => { $('#mx-ly-copy').textContent = 'Copiar'; }, 1500); } catch { /* sin permiso */ }
});
$('#mx-ly-cpcopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#mx-ly-cp').value); $('#mx-ly-cpcopy').textContent = 'Copiado'; setTimeout(() => { $('#mx-ly-cpcopy').textContent = 'Copiar'; }, 1500); } catch { /* sin permiso */ }
});
/** Los acordes para montar la canción: los de IA (o lo corregido de ellos) o, si no, los de al oído. */
function songChords() {
  const ia = edited.get(`ia|${stemKey}`)?.ev || aiChords.get(stemKey)?.ev;
  if (ia?.length) return { ev: ia, from: 'los acordes con IA' };
  const ear = edited.get(`${gramKey()}|${minIdx}`)?.ev || chordsShown?.ev;
  if (ear?.length) return { ev: ear, from: 'los acordes al oído (sácalos con IA en «Acordes» para que salgan mejor)' };
  return { ev: [], from: null };
}
const chordName = (e) => `${pcText(e[2])}${e[3]}${Number.isInteger(e[4]) ? `/${pcText(e[4])}` : ''}`;
$('#mx-ly-del').addEventListener('click', async () => {
  if (!confirm('¿Borrar el modelo de voz a texto de este navegador? Lo sacado se queda; para sacar más letras, habrá que descargarlo otra vez (unos 760 MB).')) return;
  await deleteModel(LYRICS_FILES.slice(2));
  lyReady = false;
  lyMsg = 'Modelo borrado.';
  recState();
  drawLyrics(true);
});

// ---------- Pistas con IA ----------
// Con el modelo descargado (stems.js), lo que se oye se graba en su sitio de la canción (la cinta);
// «Separar lo escuchado» lo pasa por el modelo en un worker (stems-worker.js) y guarda las 6
// pistas en Opus en este navegador, por enlace de audio. «Sonar con las pistas» las pone en vez de
// lo capturado donde estén separadas (stem-player.js), con lo que se quiera de cada una.
let model = 'unknown', dl = null, sepJob = null, stMsg = '';
let sending = null; // enlace de las pistas que se están mandando a mis dispositivos
let stUse = false;
try { stUse = localStorage.getItem('chordbook.mixer.stems.use') === '1'; } catch { /* no */ }
// Un volumen por parte: las 6 capas y la voz en principal y coros (si está separada así)
let vols = PARTS.map(() => ({ on: true, v: 1 }));
try { const v = JSON.parse(localStorage.getItem('chordbook.mixer.stems.vols')); if (Array.isArray(v) && v.length >= STEMS.length) vols = PARTS.map((_, i) => v[i]).map((x) => ({ on: x?.on !== false, v: Number.isFinite(x?.v) ? Math.min(1.5, Math.max(0, x.v)) : 1 })); } catch { /* todas */ }
/** Las partes que se ven y suenan: con la voz separada en principal y coros, esas dos en vez de la voz. */
const partsOf = visibleParts;
/** Los volúmenes para el reproductor: lo que no se ve, callado. */
function partGains(st) {
  const shown = new Set(partsOf(st).map((x) => x.i));
  return vols.map((x, i) => (shown.has(i) && x.on ? x.v : 0));
}
let stemKey = null; // de qué audio son las pistas (el enlace de la canción)
const tapes = new Map(); // enlace → Tape (lo escuchado en esta ventana)
const stems = new Map(); // enlace → pistas guardadas ({ sr, desc, segs, bytes }) o null
const stemsOf = () => (stemKey && stems.get(stemKey)) || null;

function stemSong(m) {
  stemKey = m.audio || m.mix?.track || (m.id ? `song:${m.id}` : null);
  aiLoad(stemKey);
  lyLoad(stemKey);
  rec.head = null; rec.pend = null;
  if (!kaJob) kaMsg = '';
  player?.load(null);
  if (stemKey && !stems.has(stemKey)) {
    const k = stemKey;
    loadStems(k).then((st) => { stems.set(k, st); noteDur(k, stDur(st)); kaMark(k, !!st?.subs?.vocals); if (k === stemKey) { player?.load(st); stemVols(); drawStems(); } }).catch(() => stems.set(k, null)).finally(() => loadedOne(k, 'stems'));
  } else { player?.load(stemsOf()); stemVols(); loadedOne(stemKey, 'stems'); }
  drawStems();
}

// Grabar: cada trozo de lo capturado, a su sitio de la canción (por dónde va, menos lo que tarda la
// captura). Al empezar a sonar en otro sitio, lo primero se encaja con lo ya grabado (Tape.align).
const CAPTURE_LAG = 0.05;
const rec = { head: null, pend: null };
// Se graba si se puede usar lo grabado: con el modelo de separar o el de acordes (o el de acordes, para descargar)
// Se graba lo que suena si sirve: para separar (en los pasos, siempre) o con algún modelo
function recState() { recNode?.port.postMessage({ on: tab === 'song' || model === 'ready' || model === 'downloading' || aiReady || lyReady }); }
function tapeOf(key) {
  if (!tapes.has(key)) {
    tapes.set(key, new Tape(ac.sampleRate));
    while (tapes.size > 3) tapes.delete(tapes.keys().next().value); // la memoria: las tres últimas canciones
  }
  return tapes.get(key);
}
function onRec({ t, L, R }) {
  if (!stream || !stemKey || local() || !posState.playing) { rec.head = rec.pend = null; return; }
  const sr = ac.sampleRate, tape = tapeOf(stemKey);
  const want = Math.round((songPos() - (ac.currentTime - t) - CAPTURE_LAG) * sr);
  if (rec.head !== null && Math.abs(want - rec.head) <= 0.3 * sr) { tape.write(rec.head, L, R); rec.head += L.length; return; }
  rec.head = null;
  if (!rec.pend || Math.abs(want - (rec.pend.pos + rec.pend.n)) > 0.3 * sr) rec.pend = { pos: want, L: [], R: [], n: 0 };
  rec.pend.L.push(L); rec.pend.R.push(R); rec.pend.n += L.length;
  if (rec.pend.n < 0.6 * sr) return;
  const cat = (xs) => { const o = new Float32Array(rec.pend.n); let i = 0; for (const x of xs) { o.set(x, i); i += x.length; } return o; };
  const cL = cat(rec.pend.L), cR = cat(rec.pend.R);
  rec.head = rec.pend.pos + tape.align(rec.pend.pos, cL, cR, Math.round(0.4 * sr));
  rec.pend = null;
  tape.write(rec.head, cL, cR);
  rec.head += cL.length;
}

// Sonar con las pistas: al compás de la canción
setInterval(() => { player?.sync(stUse && stream && !local() && posState.playing ? songPos() : null); }, 100);
function stemVols() { player?.setGains(partGains(stemsOf())); }

async function checkModel() {
  try { model = (await modelReady()) ? 'ready' : 'none'; } catch { model = 'none'; }
  recState(); drawStems();
}

// --- Voz principal y coros: la capa de voz, en otras dos (con la tarjeta gráfica; ver karaoke.js) ---
let kaJob = null, kaMsg = '', kaKind, kaReady = false, kaGpu = null, kaTest = null; // kaTest: otros archivos (para las pruebas)
// Las canciones con la voz ya en principal y coros (para la lista, sin tener que leer sus capas)
const KA_K = 'chordbook.mixer.subs';
let kaSet = new Set();
try { kaSet = new Set(JSON.parse(localStorage.getItem(KA_K) || '[]')); } catch { /* ninguna */ }
function kaMark(key, on) {
  if (on === kaSet.has(key)) return;
  if (on) kaSet.add(key); else kaSet.delete(key);
  try { localStorage.setItem(KA_K, JSON.stringify([...kaSet])); } catch { /* da igual */ }
}
// Si con esta tarjeta la versión ligera (f16) ha dado números inválidos, se usa la completa
const KA_F32_K = 'chordbook.mixer.kara.f32';
// Las tarjetas gráficas de este equipo (la potente primero) y qué hace cada una ahora: con dos, se
// reparte el trabajo (dos canciones separándose a la vez, o voz y coros en la otra).
let gpus = []; // [{ pref, name, f16 }]
const gpuBusy = new Map(); // pref → 'sep' | 'sep2' | 'kara'
const gpuNameOf = (pref) => gpus.find((g) => g.pref === pref)?.name || '';
/** Una tarjeta libre (la potente si lo está), de las que valen (ok), o null. */
const freeGpu = (ok = () => true) => gpus.find((g) => ok(g) && !gpuBusy.has(g.pref))?.pref || null;
/** «tarjeta gráfica NVIDIA» o «procesador»: con qué se hace algo (pref: la tarjeta; null: el procesador). */
const engTxt = (pref) => (pref ? `tarjeta gráfica${gpuNameOf(pref) ? ` ${gpuNameOf(pref)}` : ''}` : 'procesador');
const withGpu = (pref) => ` con la tarjeta gráfica${gpuNameOf(pref) ? ` (${gpuNameOf(pref)})` : ''}`;
// Sin aislamiento (cross-origin isolated), los modelos van con un solo hilo
const cores = () => (self.crossOriginIsolated ? Math.max(1, (navigator.hardwareConcurrency || 2) - 1) : 1);
const hilos = () => (cores() === 1 ? 'un hilo' : `${cores()} hilos`);
const cap1 = (t) => t[0].toUpperCase() + t.slice(1);
/** Con qué cuenta este equipo (tarjetas y procesador), arriba del todo y en «Toda la lista». */
function drawHw() {
  const names = gpus.map((g) => g.name || 'sin nombre'), cpu = `procesador: ${navigator.hardwareConcurrency || '?'} hilos`;
  let t = !gpus.length ? `Este navegador no deja usar la tarjeta gráfica (WebGPU): todo va con el ${cpu}.`
    : gpus.length > 1 ? `Tarjetas gráficas: ${names.join(' y ')} (con las dos, en «Toda la lista» se separan dos canciones a la vez, o voz y coros en la que esté libre) · ${cpu}.`
      : `Tarjeta gráfica: ${names[0]} · ${cpu}.`;
  if (gpus.length && sepNoGpu()) t += gpuFailNow ? ' Separar en capas va con el procesador en esta ventana: con la tarjeta ha fallado (al volver a abrirla se prueba otra vez).' : ' Separar en capas va con el procesador: con la tarjeta ha fallado tres veces seguidas en este navegador.';
  if (gpus.length === 1 && /intel|amd|qualcomm/i.test(names[0])) t += ' ¿Tienes otra más potente (NVIDIA, por ejemplo)? En Windows: Configuración → Sistema → Pantalla → Gráficos → tu navegador → «Alto rendimiento», y reinícialo.';
  for (const id of ['#mx-hw1', '#mx-hw2']) { const el = document.querySelector(id); if (el && el.textContent !== t) el.textContent = t; }
  const sep = document.querySelector('#mx-th-sep'), ka = document.querySelector('#mx-th-ka');
  if (sep) sep.textContent = gpus.length && !sepNoGpu() ? names.join(' + ') : 'procesador';
  if (ka) ka.textContent = gpus.length ? names.join(' / ') : '—';
}
/** El aviso de con qué va un paso (el chip bajo su título): la tarjeta y cuál, o el procesador. */
function engChip(n, pref, run) {
  const el = document.querySelector(`#mx-s${n}-eng`);
  if (!el) return;
  const t = pref === undefined ? '' : cap1(pref ? engTxt(pref) : `procesador (${hilos()})`);
  if (el.textContent !== t) el.textContent = t;
  el.toggleAttribute('data-gpu', !!pref);
  el.toggleAttribute('data-run', !!run);
  el.title = run ? 'Con esto se está haciendo ahora' : 'Con esto se hará en este equipo';
}
/** La tarjeta gráfica (WebGPU): 'f16' (con media precisión), 'f32' o '' (no hay). */
function gpuKind() {
  return (kaGpu ||= (async () => {
    let f32 = false;
    try { f32 = localStorage.getItem(KA_F32_K) === '1'; } catch { /* no */ }
    gpus = await gpuList().catch(() => []);
    drawHw();
    const a = gpus[0];
    return a ? (a.f16 && !f32 ? 'f16' : 'f32') : '';
  })());
}
/** La versión ligera falla con esta tarjeta: desde ahora, la completa (y la ligera se borra). */
async function kaUseF32() {
  try { localStorage.setItem(KA_F32_K, '1'); } catch { /* no */ }
  kaGpu = Promise.resolve('f32');
  kaKind = 'f32';
  await deleteModel([KARAOKE_FILES.f16[2]]).catch(() => {});
  kaReady = await modelReady(KARAOKE_FILES.f32).catch(() => false);
}
gpuKind().then(async (k) => { kaKind = k; if (k) kaReady = await modelReady(KARAOKE_FILES[k]).catch(() => false); drawKara(); });
const kaNote = (t) => { kaMsg = t; drawKara(); };
/** La capa de voz entera, en estéreo (a OUT_SR). */
async function vocalsOf(st) {
  const n = Math.ceil(stDur(st) * OUT_SR), L = new Float32Array(n), R = new Float32Array(n), vi = VOX[0], B = 4 * OUT_SR, blocks = Math.ceil(n / B);
  for (let k = 0; k < blocks; k++) {
    const b = (await decodeBlock(st, k, new Set([vi])))[vi], m = Math.min(B, n - k * B);
    L.set(b.getChannelData(0).subarray(0, m), k * B); R.set(b.getChannelData(1).subarray(0, m), k * B);
    if (k % 5 === 0) kaNote(`Leyendo la capa de voz… ${Math.round(((k + 1) / blocks) * 100)} %`);
  }
  return [L, R];
}
/** Separa la voz de una canción (la de ahora o, en la lista, otra con sus capas st) en principal y coros. */
async function karaokeRun(key = stemKey, st0 = null) {
  if (kaJob || !key) return;
  const kind = await gpuKind();
  if (!kind) { kaNote('Para esto hace falta la tarjeta gráfica (WebGPU), en Chrome o Edge recientes: este navegador no la deja usar.'); return; }
  const files = kaTest || KARAOKE_FILES[kind];
  // En una tarjeta libre (con dos, la que no esté separando); la ligera (f16), solo donde vale
  const fits = (g) => kind !== 'f16' || g.f16, pref = freeGpu(fits) || gpus.find(fits)?.pref || gpus[0]?.pref;
  kaJob = { key, worker: null, ctrl: new AbortController(), t0: 0, done: 0, total: 0, times: [], frac: null, pref };
  if (!gpuBusy.has(pref)) gpuBusy.set(pref, 'kara');
  try {
    if (!(await modelReady(files))) {
      const total = files.reduce((a, f) => a + f.bytes, 0);
      await downloadModel((got) => { if (kaJob) kaJob.frac = got / total; kaNote(`Descargando el modelo de voz principal y coros… ${mb(got)} de ${mb(total)}`); }, kaJob.ctrl.signal, files);
      kaReady = true;
    }
    kaJob.frac = null;
    const st = st0 || (key === stemKey && stemsOf()) || await loadStems(key);
    if (!st) throw new Error('esta canción aún no está separada en capas');
    const [L, R] = await vocalsOf(st);
    const secs = L.length / OUT_SR;
    noteDur(key, secs);
    kaJob.t0 = performance.now();
    const r = await new Promise((res, rej) => {
      const w = kaJob.worker = new Worker(new URL('./karaoke-worker.js', import.meta.url), { type: 'module' });
      kaJob.rej = rej;
      w.onmessage = (e) => {
        const m = e.data || {}, j = kaJob;
        if (!j) return;
        if (m.type === 'status') kaNote(m.text);
        else if (m.type === 'progress') {
          j.done = m.done; j.total = m.total;
          if (m.secs) j.times.push(m.secs);
          const left = ((performance.now() - j.t0) / 1000 / m.done) * (m.total - m.done);
          kaNote(`Separando la voz principal de los coros${withGpu(j.pref)}… ${m.done} de ${m.total} trozos${m.done > 1 && left > 0 ? ` · ${left < 60 ? 'menos de un minuto' : `quedan unos ${Math.round(left / 60)} min`}` : ''}`);
        } else if (m.type === 'done') res(m);
        else if (m.type === 'error') rej(Object.assign(new Error(m.text), { nan: m.nan }));
      };
      w.onerror = (e) => rej(new Error(e.message || 'error en el worker'));
      kaNote(`Preparando el modelo en la ${engTxt(pref)}…`);
      w.postMessage({ cmd: 'split', L, R, sr: OUT_SR, files, pref }, [L.buffer, R.buffer]);
    });
    tookSecs('karaoke', (performance.now() - kaJob.t0) / 1000, secs, `gpu:${gpuNameOf(pref)}`);
    // Con las capas: así va también a ChordBook («Pistas»), a la nube y a los del grupo
    const cur = (key === stemKey && stemsOf()) || st;
    const nst = { sr: cur.sr, desc: cur.desc, segs: cur.segs, subs: { vocals: { segs: [{ t0: 0, n: r.n, stems: r.stems }] } } };
    nst.bytes = await saveStems(key, nst);
    stems.set(key, nst);
    kaMark(key, true);
    // Si se suben a la nube, otra vez (así tus otros dispositivos se bajan las que traen principal y coros)
    const li = upOn && list.items.find((x) => x.audio === key);
    if (li) batchUp(li);
    if (key === stemKey) { player?.load(nst); stemVols(); }
    say({ type: 'stemsChanged' });
    kaMsg = 'Hecho: la voz va ahora en dos, «Voz principal» y «Coros»: elige arriba cuáles suenan (y en ChordBook, en «Pistas»).';
  } catch (e) {
    kaMsg = e?.name === 'AbortError' ? 'Parado.' : `No se ha podido: ${e?.message || e}`;
    if (e?.nan && kind === 'f16' && !kaTest) {
      await kaUseF32();
      kaMsg = `Con esta tarjeta gráfica, la versión ligera del modelo da números inválidos. Vuelve a pulsar para usar la completa (${mb(KARAOKE_FILES.f32.reduce((a, f) => a + f.bytes, 0))}, algo más lenta); la ligera se ha borrado.`;
    }
  } finally {
    kaJob?.worker?.terminate();
    if (gpuBusy.get(kaJob?.pref) === 'kara') gpuBusy.delete(kaJob.pref);
    kaJob = null;
    drawKara(); drawStems();
  }
}
function karaokeStop() {
  if (!kaJob) return;
  kaJob.ctrl.abort();
  kaJob.worker?.terminate();
  const e = new Error('Parado'); e.name = 'AbortError';
  kaJob.rej?.(e);
}
function drawKara() {
  const box = $('#mx-kara');
  if (!box || !isOpen(1)) return;
  const st = stemsOf(), has = !!st?.subs?.vocals, mine = kaJob && kaJob.key === stemKey;
  const files = kaKind ? KARAOKE_FILES[kaKind] : null, size = files ? mb(files.reduce((a, f) => a + f.bytes, 0)) : '';
  const est = st ? rateOf(speed, 'karaoke') * stDur(st) : 0;
  let txt = mine || (kaJob && !mine) ? kaMsg : kaMsg || (has
    ? 'La voz está separada en principal y coros: elige arriba cuáles suenan.'
    : 'La voz, en dos: la principal y los coros (segundas voces), con IA (Mel-RoFormer «karaoke») y la tarjeta gráfica.');
  if (kaJob && !mine) txt = 'Separando la voz de otra canción…';
  if (kaKind === '') txt = 'Separar la voz principal de los coros necesita la tarjeta gráfica (WebGPU), en Chrome o Edge recientes: este navegador no la deja usar.';
  $('#mx-kara-txt').textContent = txt;
  const run = $('#mx-kara-run');
  run.hidden = !!kaJob;
  run.disabled = !st || !kaKind;
  run.textContent = `${has ? 'Volver a separar' : 'Separar voz principal y coros'}${!kaReady && size ? ` (descarga ${size})` : est >= 60 && kaKind ? ` (~${Math.round(est / 60)} min)` : ''}`;
  $('#mx-kara-stop').hidden = !mine;
  $('#mx-kara-del').hidden = !kaReady || !!kaJob;
  const prog = $('#mx-kara-prog');
  prog.hidden = !mine;
  if (mine) prog.value = kaJob.frac != null ? kaJob.frac : kaJob.total ? kaJob.done / kaJob.total : 0;
}
$('#mx-kara-run').addEventListener('click', () => { kaMsg = ''; karaokeRun(); });
$('#mx-kara-stop').addEventListener('click', karaokeStop);
$('#mx-kara-del').addEventListener('click', async () => {
  if (!confirm('¿Borrar el modelo de voz principal y coros de este navegador? Lo ya separado se queda.')) return;
  await deleteModel([KARAOKE_FILES.f16[2], KARAOKE_FILES.f32[2]]);
  kaReady = false; kaMsg = 'Modelo borrado.'; drawKara();
});

function drawStems() {
  if (!isOpen(1)) return;
  const ready = model === 'ready';
  $('#mx-st-model').textContent = model === 'ready' ? `modelo guardado en este navegador (${mb(MODEL_BYTES)})` : model === 'downloading' ? 'descargando el modelo…' : model === 'none' ? '' : '…';
  const get = $('#mx-st-get');
  get.hidden = ready;
  get.textContent = dl ? 'Cancelar la descarga' : `Descargar el modelo (${mb(MODEL_BYTES)})`;
  get.disabled = model === 'unknown';
  $('#mx-st-del').hidden = !ready || !!sepJob;
  const prog = $('#mx-st-prog');
  prog.hidden = !dl && !sepJob;
  if (dl) prog.value = dl.frac;
  else if (sepJob) prog.value = sepJob.total ? sepJob.done / sepJob.total : 0;
  let msg = stMsg;
  if (!msg && model === 'none') msg = `Separa la canción en ${STEMS.map((x) => x.name.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' y $1')} con un modelo de IA (HTDemucs). Se descarga una vez y se queda en este navegador hasta que lo borres; todo se hace aquí, sin mandar el audio a ningún sitio.`;
  if (dl) msg = `Descargando… ${mb(dl.got)} de ${mb(MODEL_BYTES)}`;
  $('#mx-st-msg').textContent = msg;
  // Lo escuchado y lo separado de esta canción
  $('#mx-st-run').hidden = !ready || !stemKey;
  if (ready && stemKey) {
    const tape = tapes.get(stemKey), st = stemsOf(), heard = tape?.runs(0.2) || [], done = sepRuns(st);
    const sep = done.reduce((a, [x, y]) => a + y - x, 0), todo = missing(heard, done);
    const h = heard.reduce((a, [x, y]) => a + y - x, 0);
    $('#mx-st-heard').textContent = local() ? 'ChordBook no dice por dónde va la canción: no se puede grabar (recarga la pestaña de ChordBook).'
      : !stream ? 'Pulsa «Empezar» y pon la canción: lo que se oiga se graba para separarlo.'
        : `Grabado: ${clock(h)}${sep ? ` · separado: ${clock(sep)}` : ''}`;
    const b = $('#mx-st-sep');
    b.hidden = !!sepJob || batch.on;
    const left = todo.reduce((a, [x, y]) => a + y - x, 0);
    b.disabled = !todo.length;
    b.textContent = left ? `Separar lo escuchado (${clock(left)})` : 'Separar lo escuchado';
    b.title = todo.length ? 'Pasar lo grabado que falta por el modelo (puedes seguir escuchando mientras)' : 'Pon la canción: lo que suene se graba y luego se separa';
    $('#mx-st-cancel').hidden = !sepJob;
  }
  drawBatch(ready);
  const st = stemsOf();
  $('#mx-st-play').hidden = !st;
  if (st) {
    $('#mx-st-use').checked = stUse;
    const grid = $('#mx-st-grid');
    const parts = partsOf(st), pk = parts.map((x) => x.i).join(',');
    if (grid.dataset.parts !== pk) {
      grid.dataset.parts = pk;
      grid.innerHTML = parts.map((x) => `<div class="mx-st-s"><button type="button" data-stem="${x.i}" aria-pressed="true"><span class="emo" aria-hidden="true">${x.emoji}</span>${esc(x.name)}</button><input type="range" data-vol="${x.i}" min="0" max="150" step="5" value="100" aria-label="Volumen de ${esc(x.name.toLowerCase())}"></div>`).join('');
      stemVols();
    }
    grid.querySelectorAll('[data-stem]').forEach((el) => el.setAttribute('aria-pressed', String(vols[el.dataset.stem].on)));
    grid.querySelectorAll('[data-vol]').forEach((el) => { el.value = String(Math.round(vols[el.dataset.vol].v * 100)); el.title = `${el.value} %`; });
    $('#mx-st-size').textContent = `Lo separado de esta canción ocupa ${mb(st.bytes || 0)}`;
    drawKara();
    const send = $('#mx-st-send');
    send.hidden = !stemKey || stemKey.startsWith('song:');
    send.disabled = !!sending;
    send.textContent = sending ? 'Enviando…' : 'Enviar a mis dispositivos';
  }
}
let batchTxt = '', batchWaitSaid = '';
/** «Separar toda la lista»: cuántas faltan y, en marcha, por dónde va. */
function drawBatch(ready) {
  const box = $('#mx-st-batch'), busy = batch.on || batch.wait.length > 0 || !!batch.sep || !!batch.side;
  box.hidden = true; // ahora va en la pestaña «Toda la lista» (aquí queda su motor y su estado)
  if (!list.items.length && !busy) { batchTxt = ''; return; }
  const todo = todoItems(), name = list.name ? `«${list.name}»` : 'que suena';
  const songs = (n) => (n === 1 ? 'una canción' : `${n} canciones`);
  let txt;
  let wait = '';
  if (busy) {
    const parts = [], t = (x) => `«${x.title || 'sin título'}»`;
    const how = (j) => (j ? (j.gpu ? withGpu(j.pref) : ' con el procesador') : '');
    if (batch.cur) parts.push(`sonando ${t(batch.cur)}`);
    if (!batch.cur && batch.wait.length && batch.sep) {
      // Ya hay una grabada esperando: no se pone otra hasta que acabe de separarse la de ahora
      const j = sepJob, left = j?.done > 0 ? ((performance.now() - j.t0) / 1000 / j.done) * (j.total - j.done) : null;
      wait = `${batch.wait.map(t).join(', ')} ya está grabada y espera a que termine de separarse ${t(batch.sep)}${left ? ` (${left < 60 ? 'menos de un minuto' : `quedan unos ${Math.round(left / 60)} min`})` : ''}; luego ChordBook pondrá la siguiente.`;
      parts.push(wait);
    } else {
      if (batch.sep) parts.push(`separando ${t(batch.sep)}${how(sepJob)}`);
      if (!batch.cur && batch.wait.length) parts.push(`esperando turno: ${batch.wait.map(t).join(', ')}`);
    }
    // Con dos tarjetas, otra a la vez
    if (batch.side) parts.push(`a la vez, separando ${t(batch.side)}${how(sideJob)}`);
    parts.push(`separadas: ${batch.done} de ${batch.total}`);
    if (upOn && batch.done) parts.push(`subidas: ${batch.up}`);
    const up = [...batch.ups.values()].find((x) => x.prog);
    if (up) parts.push(`subiendo… ${up.prog}`);
    txt = `Lista ${name}: ${parts.join(' · ')}`;
  } else txt = todo.length ? `Lista ${name}: ${songs(todo.length)} sin pistas en este navegador` : `Lista ${name}: todas sus canciones tienen ya pistas`;
  $('#mx-st-btxt').textContent = txt;
  batchTxt = busy ? txt : '';
  // En ChordBook, en el reproductor, que se vea por qué no suena nada
  const w = wait ? `Lista: ${wait.replace(/ \(quedan unos (\d+) min\)/, ' (unos $1 min)')}` : '';
  if (w !== batchWaitSaid) { batchWaitSaid = w; say({ type: 'batchWait', text: w }); }
  const all = $('#mx-st-ball');
  all.hidden = busy;
  all.disabled = !todo.length || !!sepJob;
  all.title = sepJob ? 'Espera a que termine lo que se está separando' : 'ChordBook pone una a una, enteras, las canciones de la lista sin pistas; cada una se separa al acabar (puedes dejarlo trabajando)';
  $('#mx-st-bstop').hidden = !batch.on;
  $('#mx-st-up').checked = upOn;
}
setInterval(() => { if (isOpen(1)) drawStems(); else drawBatch(model === 'ready'); }, 1000);

$('#mx-st-get').addEventListener('click', () => { if (dl) dl.ctrl.abort(); else getStemModel(); });
/** Descarga el modelo de separar (con su progreso); true si queda listo. */
async function getStemModel() {
  if (dl) return false;
  dl = { ctrl: new AbortController(), got: 0, frac: 0 };
  model = 'downloading'; stMsg = ''; recState(); drawStems();
  try {
    await downloadModel((got, total) => { dl.got = got; dl.frac = got / total; $('#mx-st-prog').value = dl.frac; $('#mx-st-msg').textContent = `Descargando… ${mb(got)} de ${mb(total)}`; }, dl.ctrl.signal);
    stMsg = '';
  } catch (e) {
    stMsg = e?.name === 'AbortError' ? 'Descarga cancelada (lo ya bajado se guarda: al volver a pulsar, sigue).' : `No se ha podido descargar el modelo (${e?.message || e}). Mira la conexión y vuelve a intentarlo.`;
  }
  dl = null;
  await checkModel();
  return model === 'ready';
}
$('#mx-st-del').addEventListener('click', async () => {
  if (!confirm('¿Borrar el modelo de este navegador? Las pistas ya separadas se quedan; para separar más, habrá que descargarlo otra vez.')) return;
  await deleteModel([FILES[2]]);
  stMsg = 'Modelo borrado.';
  await checkModel();
});
$('#mx-st-sep').addEventListener('click', () => separate());
$('#mx-st-cancel').addEventListener('click', () => {
  for (const j of [sepJob, sideJob]) {
    if (!j) continue;
    j.worker.terminate();
    if (j.pref && /^sep/.test(gpuBusy.get(j.pref) || '')) gpuBusy.delete(j.pref);
  }
  sepJob = sideJob = null;
  batch.sep = batch.side = null;
  if (batch.on || batch.wait.length) batchStop('Lista parada: lo ya separado se queda.', true);
  else stMsg = 'Separación cancelada: lo ya separado se queda.';
  drawStems();
});
$('#mx-st-use').addEventListener('change', (e) => {
  stUse = e.target.checked;
  try { localStorage.setItem('chordbook.mixer.stems.use', stUse ? '1' : '0'); } catch { /* da igual */ }
});
$('#mx-st-grid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-stem]');
  if (!b) return;
  const i = Number(b.dataset.stem);
  // Pulsar con Alt (o doble clic): solo esa
  if (e.altKey) vols.forEach((x, j) => { x.on = j === i; });
  else vols[i].on = !vols[i].on;
  if (!vols.some((x, j) => x.on && partsOf(stemsOf()).some((p) => p.i === j))) vols[i].on = true; // alguna, siempre
  saveVols(); drawStems();
});
$('#mx-st-grid').addEventListener('dblclick', (e) => {
  const b = e.target.closest('[data-stem]');
  if (!b) return;
  const i = Number(b.dataset.stem);
  vols.forEach((x, j) => { x.on = j === i; });
  saveVols(); drawStems();
});
$('#mx-st-grid').addEventListener('input', (e) => {
  const r = e.target.closest('[data-vol]');
  if (!r) return;
  vols[r.dataset.vol].v = Number(r.value) / 100;
  r.title = `${r.value} %`;
  saveVols();
});
function saveVols() {
  stemVols();
  try { localStorage.setItem('chordbook.mixer.stems.vols', JSON.stringify(vols)); } catch { /* da igual */ }
}
// Enviar a mis dispositivos: se las bajan todos solos (al abrir ChordBook)
$('#mx-st-send').addEventListener('click', async () => {
  if (sending || !stemKey) return;
  sending = stemKey;
  stMsg = 'Enviando…';
  drawStems();
  const r = await sendStems(stemKey, songId);
  sending = null;
  stMsg = r.ok ? 'Enviadas. Tus otros dispositivos con ChordBook (y la misma cuenta de Google) se las bajan solos al abrir la app; en la nube duran 7 días.' : `No se han podido enviar: ${r.error}`;
  drawStems();
});

$('#mx-st-drop').addEventListener('click', async () => {
  if (!stemKey || !confirm('¿Borrar lo separado de esta canción?')) return;
  await deleteStems(stemKey);
  have.delete(stemKey);
  stems.set(stemKey, null); player?.load(null); stMsg = '';
  say({ type: 'stemsChanged' });
  drawStems();
});
$('#mx-st-dropall').addEventListener('click', async () => {
  const u = await stemsUsage();
  if (!confirm(`¿Borrar lo separado de todas las canciones (${u.songs}, ${mb(u.bytes)})?`)) return;
  await deleteAllStems();
  have.clear();
  stems.clear(); player?.load(null); stMsg = '';
  say({ type: 'stemsChanged' });
  drawStems();
});

// Si la separación con la tarjeta gráfica falla: en esta ventana, desde entonces, el procesador; y
// para siempre (en este navegador) solo si falla tres veces seguidas. Al ir bien, se olvida.
const SEP_CPU_K = 'chordbook.mixer.sep.cpu';
let gpuFailNow = false;
function sepNoGpu(why, ok = false) {
  try {
    let v;
    try { v = JSON.parse(localStorage.getItem(SEP_CPU_K) || '{}') || {}; } catch { v = { n: 1 }; } // lo de antes: un fallo
    if (ok) { gpuFailNow = false; if (v.n) localStorage.removeItem(SEP_CPU_K); return false; }
    if (why) { gpuFailNow = true; v = { n: (v.n || 0) + 1, why: String(why).slice(0, 200), at: Date.now() }; localStorage.setItem(SEP_CPU_K, JSON.stringify(v)); }
    return gpuFailNow || v.n >= 3;
  } catch { return gpuFailNow; }
}
let sideJob = null, sideNo = false; // la segunda separación, en la otra tarjeta (solo en «Toda la lista»)
let gpuEngine = false; // el motor para la tarjeta ya está guardado
/**
 * Pasa por el modelo lo escuchado que falta de una canción (la de ahora); then(ok) al acabar.
 * side: en la segunda tarjeta, a la vez que la otra (then(null) si al final no se puede: vuelve a la cola).
 */
async function separate(key = stemKey, then = null, side = false) {
  const busy = () => (side ? sideJob : sepJob);
  const tape = tapes.get(key);
  if (busy() || !tape) return then?.(false);
  if (!stems.has(key)) stems.set(key, await loadStems(key).catch(() => null));
  if (busy()) return then?.(false);
  const todo = missing(tape.runs(0.2), sepRuns(stems.get(key)));
  if (!todo.length) return then?.(false);
  const segs = todo.map(([a, b]) => {
    const p0 = Math.round(a * tape.sr), [L, R] = tape.read(p0, Math.round(b * tape.sr));
    return { t0: p0 / tape.sr, sr: tape.sr, L, R };
  });
  // Con la tarjeta gráfica si la hay (su motor, ~29 MB, se baja una vez), salvo si ya falló aquí
  let gpu = !!(await gpuKind()) && !sepNoGpu();
  if (gpu && !side && !(gpuEngine ||= await modelReady(ORT_GPU).catch(() => false))) {
    stMsg = 'Descargando el motor para la tarjeta gráfica…'; drawStems();
    try { await downloadModel((got, total) => { stMsg = `Descargando el motor para la tarjeta gráfica… ${mb(got)} de ${mb(total)}`; drawStems(); }, undefined, ORT_GPU); gpuEngine = true; } catch { gpu = false; }
  }
  if (busy()) return then?.(false);
  const pref = gpu ? (side ? freeGpu() : freeGpu() || gpus[0]?.pref) : null;
  if (side && (!gpu || !gpuEngine || !pref)) return then?.(null);
  const worker = new Worker(new URL('./stems-worker.js', import.meta.url), { type: 'module' });
  const job = { worker, key, done: 0, total: 0, times: [], t0: performance.now(), secs: segs.reduce((a, x) => a + x.L.length / x.sr, 0), gpu, pref, side, msg: '' };
  if (side) sideJob = job; else sepJob = job;
  if (pref && !gpuBusy.has(pref)) gpuBusy.set(pref, side ? 'sep2' : 'sep');
  const free = () => { if (job.pref && gpuBusy.get(job.pref) === (side ? 'sep2' : 'sep')) gpuBusy.delete(job.pref); };
  const note = (t) => { job.msg = t; if (!side) stMsg = t; };
  const sepSecs = job.secs, sepT0 = job.t0;
  note('Cargando el modelo…');
  drawStems();
  if (!side) setTimeout(batchSep, 0); // con dos tarjetas, la otra puede ir con la siguiente
  const finish = (ok, text) => {
    worker.terminate();
    free();
    if (side) sideJob = null; else sepJob = null;
    note(text);
    then?.(ok);
    drawStems();
  };
  // En orden: lo de guardar un tramo tarda, y «terminado» no puede adelantarse
  let queue = Promise.resolve();
  worker.onmessage = (e) => { queue = queue.then(() => onSep(e.data || {})).catch(() => {}); };
  const onSep = async (m) => {
    if (busy() !== job) return;
    if (m.type === 'status') note(m.text);
    else if (m.type === 'gpuFail') {
      // En la segunda tarjeta no se sigue con el procesador: esa canción vuelve a la cola
      if (side) { sideNo = true; return finish(null, ''); }
      free(); job.gpu = false; job.pref = null; job.times = []; sepNoGpu(m.text);
    } else if (m.type === 'progress') {
      job.done = m.done; job.total = m.total;
      if (m.secs) job.times.push(m.secs);
      const per = job.times.length ? job.times.slice(-4).reduce((x, y) => x + y, 0) / Math.min(4, job.times.length) : 0;
      const left = per * (job.total - job.done);
      let t = `Separando${job.gpu ? withGpu(job.pref) : ` con el procesador (${hilos()})`}… ${job.done} de ${job.total} trozos${per ? ` · queda${left >= 90 ? 'n' : ''} ${left >= 90 ? `unos ${Math.round(left / 60)} min` : `menos de ${left < 50 ? 'un minuto' : '2 min'}`}` : ''}. Puedes seguir escuchando.`;
      if (!self.crossOriginIsolated && !job.gpu) t += ' (Va con un solo núcleo: cierra esta ventana y vuelve a abrirla desde ChordBook para que vaya más rápido.)';
      note(t);
    } else if (m.type === 'seg') {
      const st = addSeg(stems.get(job.key), m.seg, OUT_SR, m.desc);
      try { st.bytes = await saveStems(job.key, st); } catch (err) { note(`No se han podido guardar las pistas (${err?.message || err}): ¿falta sitio?`); }
      stems.set(job.key, st);
      if (job.key === stemKey) player?.load(st);
      say({ type: 'stemsChanged' }); // el reproductor de la app ya puede tocarlas
    } else if (m.type === 'done' || m.type === 'error') {
      if (m.type === 'done') {
        have.add(key);
        tookSecs(side ? 'sep2' : 'sep', (performance.now() - sepT0) / 1000, sepSecs, m.gpu ? `gpu:${gpuNameOf(job.pref)}` : 'cpu');
        if (m.gpu) sepNoGpu(null, true);
        noteDur(key, stDur(stems.get(key)));
      }
      return finish(m.type === 'done', m.type === 'done' ? 'Separado. Marca «Sonar con las capas» para oírlas y elegir cuáles.' : `No se ha podido separar: ${m.text}`);
    }
    drawStems();
  };
  worker.onerror = (e) => { if (busy() === job) finish(false, `No se ha podido separar: ${e.message || 'error en el worker'}`); };
  worker.postMessage({ cmd: 'sep', segs, gpu, pref }, segs.flatMap((s) => [s.L.buffer, s.R.buffer]));
}

// ---------- Separar toda la lista ----------
// Para dejarlo trabajando: ChordBook va poniendo, enteras y desde el principio, las canciones de
// la lista que suena que aún no tienen pistas en este navegador; lo que se oye se graba y se
// separa por orden (separar tarda bastante más que oír, así que como mucho una canción grabada
// espera turno: la siguiente no empieza hasta que haya sitio). Con «Subir a la nube», cada una
// se sube al acabar y queda disponible para los demás dispositivos de la cuenta.
let list = { name: '', items: [] }; // la lista del reproductor de ChordBook: [{ id, title, audio }]
const have = new Set(); // enlaces con pistas en este navegador
let upOn = false;
try { upOn = localStorage.getItem('chordbook.mixer.stems.up') === '1'; } catch { /* no */ }
const batch = { on: false, cur: null, curAt: 0, asks: 0, askAt: 0, wait: [], sep: null, done: 0, up: 0, fail: 0, lock: null, upQ: Promise.resolve(), ups: new Map() };
const BATCH_NOTHING = 45000; // si en este rato no se ha grabado nada de una canción, se salta
const todoItems = () => list.items.filter((x) => x.audio && !x.audio.startsWith('song:') && !have.has(x.audio));
async function refreshHave() {
  try { for (const k of await stemKeys()) have.add(k); } catch { /* sin caché */ }
  drawStems();
}

async function batchStart() {
  if (batch.on || model !== 'ready') return;
  if (!stream) await start(); // hace falta capturar la pestaña de ChordBook
  if (!stream) return;
  await refreshHave();
  if (!todoItems().length) { stMsg = 'Todas las canciones de la lista tienen ya pistas en este navegador.'; drawStems(); return; }
  Object.assign(batch, { on: true, cur: null, done: 0, up: 0, fail: 0, total: todoItems().length });
  speakers();
  try { batch.lock = await navigator.wakeLock?.request('screen'); } catch { batch.lock = null; } // que el ordenador no se duerma
  say({ type: 'batch', on: true });
  stMsg = '';
  batchNext();
}
/** Para de poner canciones (lo grabado que espera turno, y lo que se separa, se termina). */
function batchStop(msg, drop = false) {
  if (batch.on) say({ type: 'batch', on: false });
  batch.on = false;
  batch.cur = null;
  speakers();
  if (drop) batch.wait = [];
  if (msg) stMsg = msg;
  if (!sepBusy() && !batch.wait.length) batchRelease();
  drawStems();
}
function batchRelease() { batch.lock?.release().catch(() => {}); batch.lock = null; speakers(); }
/** La siguiente canción, si hay sitio (como mucho una grabada esperando a separarse). */
function batchNext() {
  if (!batch.on || batch.cur) return;
  if (batch.wait.length && sepBusy()) return drawStems();
  const busy = new Set([...batch.wait, batch.sep, batch.side].filter(Boolean).map((x) => x.audio));
  const it = todoItems().find((x) => !busy.has(x.audio) && !(batch.skip || new Set()).has(x.audio));
  if (!it) {
    batch.on = false;
    say({ type: 'batch', on: false });
    if (!sepBusy() && !batch.wait.length) batchDone();
    return drawStems();
  }
  batch.cur = it;
  batch.curAt = Date.now();
  batch.top = 0;
  batch.endAt = 0;
  batch.asks = 0;
  batch.askAt = Date.now();
  tapes.delete(it.audio); // desde cero (de otra vez puede haber trozos sueltos)
  say({ type: 'batchPlay', id: it.id });
  drawStems();
}
/** Ha acabado de sonar la canción de la lista (o no ha podido sonar). */
function batchEnded(m) {
  const it = batch.cur;
  if (!it || m.id !== it.id) return;
  batch.cur = null;
  if (m.error || !tapes.get(it.audio)?.runs(0.2).length) {
    batch.fail++;
    (batch.skip ||= new Set()).add(it.audio);
  } else batch.wait.push(it);
  batchSep();
  batchNext();
}
/** ¿Se puede separar otra a la vez, en la segunda tarjeta? (la primera ya separa con la suya) */
// (y con memoria de sobra: cada una tiene el modelo entero cargado; el navegador dice hasta 8 GB)
const sideOk = () => gpus.length > 1 && (navigator.deviceMemory || 8) >= 8 && !sideNo && !sideJob && !batch.side && !!sepJob?.gpu && gpuEngine && !!freeGpu();
const sepBusy = () => !!(sepJob || sideJob || batch.sep || batch.side);
function batchSep() {
  if (!batch.wait.length) return;
  const after = (it, ok) => {
    tapes.delete(it.audio); // la memoria: lo grabado ya no hace falta
    if (ok) { batch.done++; if (upOn) batchUp(it); } else batch.fail++;
    batchSep();
    batchNext();
    if (!batch.on && !sepBusy() && !batch.wait.length && !batch.cur) batchDone();
  };
  if (!sepJob && !batch.sep) {
    const it = batch.sep = batch.wait.shift();
    separate(it.audio, (ok) => { batch.sep = null; after(it, ok); });
  } else if (sideOk()) {
    const it = batch.side = batch.wait.shift();
    separate(it.audio, (ok) => {
      batch.side = null;
      if (ok === null) { batch.wait.unshift(it); batchSep(); drawStems(); } else after(it, ok);
    }, true);
  }
}
function batchDone() {
  batchRelease();
  batch.skip = null;
  const n = batch.done, f = batch.fail;
  stMsg = `Lista terminada: ${n === 1 ? 'una canción separada' : `${n} canciones separadas`}${f ? ` (${f} no ${f === 1 ? 'ha' : 'han'} podido sonar o separarse)` : ''}${upOn && n ? ' y subidas a la nube' : ''}.`;
  drawStems();
}
// Si una canción no llega a sonar (sin conexión, sin sesión de Spotify…), se salta.
setInterval(() => {
  const it = batch.cur;
  if (!it || Date.now() - batch.curAt < BATCH_NOTHING || tapes.get(it.audio)?.runs(0.2).length) return;
  batchEnded({ id: it.id, error: true });
}, 5000);
// Por si ChordBook no se entera del final (Spotify a veces vuelve al principio sin avisar bien):
// si ya ha sonado hasta el final y luego se para, vuelve atrás o se pasa de lo que dura, ha acabado.
const BATCH_END_GRACE = 8000;
setInterval(() => {
  const it = batch.cur, p = posState;
  if (!it || !p || p.id !== it.id || !(p.dur > 5)) { batch.endAt = 0; return; }
  const now = p.pos + (p.playing ? (Date.now() - p.at) / 1000 : 0);
  batch.top = Math.max(batch.top || 0, Math.min(now, p.dur));
  const over = batch.top >= p.dur - 5 && (!p.playing || now < batch.top - 5 || now > p.dur + 5);
  if (!over) { batch.endAt = 0; return; }
  batch.endAt ||= Date.now();
  if (Date.now() - batch.endAt >= BATCH_END_GRACE) batchEnded({ id: it.id });
}, 1000);
// Y por lo que dura: si ya está grabada entera, ha acabado (aunque ChordBook no lo haya visto); si
// pasa de sobra de lo que dura, también (con lo que haya). La app la para. Y si la app no ha puesto
// la canción pedida, se le vuelve a pedir.
const BATCH_RETRY = 15000;
setInterval(() => {
  const it = batch.cur;
  if (!it) return;
  const p = posState, here = !!p && p.id === it.id;
  if (here) batch.askAt = Date.now();
  else if (Date.now() - batch.askAt > BATCH_RETRY && batch.asks < 3) {
    batch.asks++;
    batch.askAt = Date.now();
    say({ type: 'batchPlay', id: it.id });
  }
  const dur = here && p.dur > 5 ? p.dur : !it.durEst && it.dur > 5 ? it.dur : 0;
  const runs = tapes.get(it.audio)?.runs(0.2) || [];
  const whole = dur && runs.length && runs.at(-1)[1] >= dur - 1.5 && runs.reduce((t, [a, b]) => t + Math.min(b, dur) - Math.min(a, dur), 0) >= dur - 3;
  const cap = dur ? dur + 90 : it.dur > 5 ? it.dur * 1.5 + 120 : 1200;
  if (!whole && Date.now() - batch.curAt < cap * 1000) return;
  say({ type: 'batchHalt', id: it.id });
  batchEnded({ id: it.id });
}, 2000);

/** Subir unas pistas a la nube (lo hace la pestaña de ChordBook): una detrás de otra. */
function batchUp(it) {
  batch.upQ = batch.upQ.then(() => sendStems(it.audio, it.id, true)).then((r) => { if (r.ok) batch.up++; }, () => {});
}
/**
 * Manda unas pistas (las sube la pestaña de ChordBook, con la cuenta de Google conectada):
 * avail, solo disponibles (se las baja quien las quiera); si no, a todos los dispositivos.
 * Devuelve { ok } o { error }.
 */
function sendStems(audio, id, avail = false) {
  return new Promise((res) => {
    const end = (r) => { clearTimeout(t.timer); batch.ups.delete(audio); res(r); };
    const t = { heard: false, end, timer: setTimeout(() => { if (!t.heard) end({ error: 'ChordBook no contesta: ¿está abierta la pestaña con el reproductor? (Si es de antes de actualizar, recárgala.)' }); }, 8000) };
    batch.ups.get(audio)?.end({ error: 'otra vez' });
    batch.ups.set(audio, t);
    say({ type: 'stemsSend', audio, id, avail });
  });
}
function onSent(m) {
  const t = batch.ups.get(m.audio);
  if (t) {
    t.heard = true;
    clearTimeout(t.timer);
    if (m.ok || m.error) t.end(m.ok ? { ok: true } : { error: m.error });
    else t.prog = `${m.done} de ${m.total}`;
  }
  drawStems();
}
$('#mx-st-ball').addEventListener('click', batchStart);
$('#mx-st-bstop').addEventListener('click', () => batchStop(`Lista parada.${batch.wait.length || sepJob ? ' Lo ya grabado se termina de separar.' : ''}`));
$('#mx-st-up').addEventListener('change', (e) => {
  upOn = e.target.checked;
  try { localStorage.setItem('chordbook.mixer.stems.up', upOn ? '1' : '0'); } catch { /* da igual */ }
});
refreshHave();
checkModel();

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
  songMeta = { title: m.title || '', artist: m.artist || '' };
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
    stemSong(m);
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
  // A los altavoces (se calla mientras se procesa la lista, si se pide: lo grabado va aparte)
  spk = ac.createGain();
  node.connect(spk);
  spk.connect(ac.destination);
  speakers();
  // Lo que entra: lo capturado (que se calla donde suenan las pistas) más las pistas separadas
  inBus = ac.createGain();
  liveGain = ac.createGain();
  liveGain.connect(inBus);
  inBus.connect(node);
  const sIn = ac.createChannelSplitter(2);
  inL = an(); inR = an();
  inBus.connect(sIn); sIn.connect(inL, 0); sIn.connect(inR, 1);
  player = new StemPlayer(ac, inBus, liveGain);
  player.load(stemsOf());
  stemVols();
  recNode = new AudioWorkletNode(ac, 'rec', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
  recNode.port.onmessage = (e) => onRec(e.data);
  recState();
  node.port.postMessage(params());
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
  source.connect(liveGain);
  source.connect(recNode);
  for (const t of s.getAudioTracks()) t.addEventListener('ended', stop);
  status();
}

function stop() {
  for (const t of stream?.getTracks() || []) t.stop();
  source?.disconnect();
  stream = null; source = null;
  player?.sync(null);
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
      g.textContent = dbText(z.gain) + (z.gate !== undefined ? ' ⊓' : '') + (z.tune ? ' ♪' : ''); g.classList.toggle('on', !!z.gain || z.gate !== undefined || !!z.tune);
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
      + `<button type="button" class="mx-tag-g${z.gain || z.gate !== undefined || z.tune ? ' on' : ''}" aria-label="Volumen de «${esc(z.name)}»: ${dbText(z.gain)}${z.gate !== undefined ? `, puerta ${z.gate} dB` : ''}${z.tune ? ', afinada' : ''}" title="Volumen, puerta y afinar (o la rueda del ratón encima, el volumen)">${dbText(z.gain)}${z.gate !== undefined ? ' ⊓' : ''}${z.tune ? ' ♪' : ''}</button>`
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
  document.querySelectorAll('[data-tune]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.tune) === (z.tune || 0))));
  $('[data-tune="2"]').title = scaleKey() ? `Cada nota, a la más cercana de la escala de ${keyText(scaleKey().pc, scaleKey().minor)}` : 'Cada nota, a la más cercana de la escala de la canción (aún sin saber su tonalidad: a semitonos)';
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
document.querySelectorAll('[data-tune]').forEach((b) => b.addEventListener('click', () => {
  const before = mix;
  mix = setTune(mix, gainK, Number(b.dataset.tune));
  if (mix !== before) changed();
}));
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
    else if (m.type === 'tone') { tone = m.id ? m : null; drawChords(true); scaleCheck(); }
    else if (m.type === 'saved' && m.id) onSaved(m);
    else if (m.type === 'tint') songTint(m.c);
    else if (m.type === 'pos') {
      const was = local();
      posState = m;
      if (was !== local()) { chordsShown = null; drawChords(true); } // ya sabe por dónde va (o deja de saberlo)
    }
    else if (m.type === 'stemsSent') onSent(m);
    else if (m.type === 'list') { list = { name: m.name || '', items: Array.isArray(m.items) ? m.items : [] }; drawStems(); massLoadAll(); drawMass(true); }
    else if (m.type === 'batchEnd') batchEnded(m);
    else if (m.type === 'batchStop' && batch.on) batchStop(`Lista parada: has tocado el reproductor de ChordBook.${batch.wait.length || sepJob ? ' Lo ya grabado se termina de separar.' : ''}`);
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
  if (inL && stream) { dots(inL, inR, 'rgba(180,186,204,.45)'); dots(outL, outR, '#ff6b4a'); }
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
// ---------- Los pasos: de la canción a la hoja ----------
// 1 capas (Pistas IA) · 2 acordes y bajo · 3 letra · 4 montarla (automático) · 5 revisarla · 6 guardarla.
// Lo montado se guarda por canción en este navegador (con lo corregido, si está repasada y cuándo se
// guardó en ChordBook) y se vuelve a montar solo si cambia lo que entra, mientras no se corrija a mano.
const drafts = new Map(); // enlace → { text, times, base, auto, sig, from, reviewed, savedAt } o null
const draftReq = (key) => new Request(new URL(`ai/draft/${encodeURIComponent(key)}`, location.href).href);
async function draftLoad(key) {
  if (!key || drafts.has(key)) return;
  drafts.set(key, null);
  try { const r = await (await caches.open(AI_CACHE)).match(draftReq(key)); if (r) drafts.set(key, await r.json()); } catch { /* nada */ }
  loadedOne(key, 'draft');
  if (key === stemKey) { drawSteps(true); drawSheet(true); }
}
let draftTimer = 0;
function draftSave(key, v, soon = false) {
  drafts.set(key, v);
  clearTimeout(draftTimer);
  const put = async () => { try { await (await caches.open(AI_CACHE)).put(draftReq(key), new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })); } catch { /* sin sitio */ } };
  if (soon) draftTimer = setTimeout(put, 600); else put();
}
let snapOn = true;
try { snapOn = localStorage.getItem('chordbook.mixer.snap') !== '0'; } catch { /* sí */ }
const hash = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; return h.toString(36); };
/** Lo que entra al montaje (letra, acordes ajustados al bajo) y su firma. */
function buildInputs(key = stemKey) {
  const lines = lyLines(lyrics.get(key));
  const bass = edited.get(`bajo|${key}`)?.ev || bassLines.get(key)?.ev || [];
  let ev = edited.get(`ia|${key}`)?.ev || aiChords.get(key)?.ev || [], from = ev.length ? 'los acordes con IA' : null;
  if (!ev.length && key === stemKey) { const ear = songChords(); ev = ear.ev; from = ear.from; }
  const snap = snapOn && bass.length > 0 && ev.length > 0;
  return { lines, ev: snap ? snapChords(ev, bass) : ev, from, snap, sig: hash(JSON.stringify([lines.map((l) => [l.t, l.text, l.words?.length]), ev, snap ? bass.map((b) => b[0]) : 0])) };
}
/** Monta la canción (si hace falta, o a la fuerza); devuelve lo montado. */
function build(key = stemKey, force = false) {
  const inp = buildInputs(key), d = drafts.get(key);
  // Sin letra (instrumental, o aún sin sacar): solo con los acordes; al llegar la letra, se vuelve a montar
  if (!inp.lines.length && !inp.ev.length) return d || null;
  if (d && !force && (d.sig === inp.sig || !d.auto)) return d;
  const times = [], text = buildSong(inp.lines, inp.ev, chordName, { times });
  const nd = { text, times, base: times.filter((t) => t != null), auto: true, sig: inp.sig, from: inp.from, snap: inp.snap, reviewed: false, savedAt: d?.savedAt || null, at: Date.now() };
  draftSave(key, nd);
  if (key === stemKey) drawSheet(true);
  return nd;
}
const stale = (key = stemKey) => { const d = drafts.get(key); return !!d && !d.auto && d.sig !== buildInputs(key).sig; };

// --- La hoja (revisar) ---
let rvMode = 'sheet', sheetText = null, sheetAt = -1;
/** El minuto de cada línea del texto: lo montado, o (corregido) por orden de las líneas con algo. */
function lineTimes(d, text) {
  const rows = text.split('\n');
  if (d.auto && d.times?.length === rows.length) return d.times;
  let k = 0;
  return rows.map((r) => (r.trim() ? d.base?.[k++] ?? null : null));
}
// Un acorde de la hoja, con el color de su nota (como en ChordBook)
const ROOT_PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };
function chip(name) {
  const r = /^(do|re|mi|fa|sol|la|si|[a-g])([#b♯♭]?)/i.exec(name);
  if (!r) return `<b>${esc(name)}</b>`;
  const pc = ROOT_PC[r[1].toLowerCase()] + (/[#♯]/.test(r[2]) ? 1 : /[b♭]/.test(r[2]) ? -1 : 0);
  return `<b class="ch" style="--h:${hue(pc)}">${esc(name)}</b>`;
}
function drawSheet(force = false) {
  const d = drafts.get(stemKey) || null, box = $('#mx-rv'), ta = $('#mx-ly-cp');
  if (!isOpen(5) && !isOpen(6) && !force) return;
  if (document.activeElement !== ta) { const want = d?.text || ''; if (ta.value !== want) ta.value = want; }
  ta.hidden = rvMode !== 'text'; box.hidden = rvMode !== 'sheet';
  document.querySelectorAll('#mx-rv-mode [data-rv]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rv === rvMode)));
  $('#mx-rv-ok').checked = !!d?.reviewed;
  $('#mx-rv-ok').disabled = !d;
  if (!d) { box.innerHTML = `<p class="mx-guide">${esc(stemKey ? 'Cuando estén la letra (paso 3) y los acordes (paso 2), aquí sale la canción montada.' : 'Abre una canción en ChordBook.')}</p>`; sheetText = null; return; }
  if (sheetText !== d.text || force) {
    sheetText = d.text; sheetAt = -1;
    const times = lineTimes(d, d.text);
    box.innerHTML = d.text.split('\n').map((row, i) => {
      if (!row.trim()) return '<div class="mx-sl gap"></div>';
      const parts = row.split(/(\[[^\]]*\])/).filter((x) => x !== '');
      let html = '', chord = null;
      for (const p of parts) {
        const m = /^\[([^\]]*)\]$/.exec(p);
        if (m) { if (chord !== null) html += `<span class="mx-sc">${chip(chord)}&nbsp;</span>`; chord = m[1]; } else { html += `<span class="mx-sc">${chord !== null ? chip(chord) : '<b></b>'}${esc(p)}</span>`; chord = null; }
      }
      if (chord !== null) html += `<span class="mx-sc">${chip(chord)}&nbsp;</span>`;
      const t = times[i];
      return `<div class="mx-sl${/^\s*(\[[^\]]*\]\s*)+$/.test(row) ? ' only' : ''}" data-i="${i}"${t != null ? ` data-t="${t}" title="${clock(t)} · toca para ir allí" role="button" tabindex="0"` : ''}>${html}</div>`;
    }).join('');
  }
  // La línea que suena
  const t = local() ? localT : songPos();
  if (t == null) return;
  let cur = null;
  box.querySelectorAll('.mx-sl[data-t]').forEach((el) => { if (Number(el.dataset.t) <= t + 0.2) cur = el; });
  const i = cur ? Number(cur.dataset.i) : -1;
  if (i === sheetAt) return;
  sheetAt = i;
  box.querySelector('.mx-sl.now')?.classList.remove('now');
  if (cur) {
    cur.classList.add('now');
    if (posState?.playing) { const top = cur.offsetTop - box.offsetTop - box.clientHeight / 3; box.scrollTo({ top, behavior: 'smooth' }); }
  }
}
$('#mx-rv').addEventListener('click', (e) => {
  const el = e.target.closest('.mx-sl[data-t]');
  if (el && songId) say({ type: 'seek', id: songId, pos: Number(el.dataset.t) });
});
$('#mx-rv').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.closest('.mx-sl[data-t]')?.click(); } });
$('#mx-rv-mode').addEventListener('click', (e) => { const b = e.target.closest('[data-rv]'); if (!b) return; rvMode = b.dataset.rv; drawSheet(true); });
$('#mx-ly-cp').addEventListener('input', (e) => {
  const d = drafts.get(stemKey);
  if (!d) return;
  d.text = e.target.value; d.auto = false;
  draftSave(stemKey, d, true);
  drawSteps(true);
});
$('#mx-rv-ok').addEventListener('change', (e) => {
  const d = drafts.get(stemKey);
  if (!d) return;
  d.reviewed = e.target.checked;
  draftSave(stemKey, d);
  drawSteps(true);
});
$('#mx-b-snap').addEventListener('change', (e) => {
  snapOn = e.target.checked;
  try { localStorage.setItem('chordbook.mixer.snap', snapOn ? '1' : '0'); } catch { /* da igual */ }
  if (drafts.get(stemKey)?.auto) build(stemKey, true);
  drawSteps(true);
});
$('#mx-b-run').addEventListener('click', () => {
  const d = drafts.get(stemKey);
  if (d && !d.auto && !confirm('¿Volver a montarla? Se pierde lo que hayas corregido a mano en la hoja.')) return;
  build(stemKey, true);
  drawSteps(true);
});

// --- Guardar y exportar ---
$('#mx-ly-send').addEventListener('click', () => {
  const d = drafts.get(stemKey);
  if (!d || !songId) return;
  if (!confirm(`¿Cambiar la letra y los acordes de «${$('#mx-song').textContent || 'la canción'}» en ChordBook por estos?`)) return;
  say({ type: 'saveSong', id: songId, text: d.text, key: stemKey });
  $('#mx-ly-songnote').textContent = 'Guardando…';
});
function onSaved(m) {
  const key = m.key || stemKey, d = drafts.get(key);
  if (!d) return;
  d.savedAt = Date.now();
  draftSave(key, d);
  if (key === stemKey) $('#mx-ly-songnote').textContent = 'Guardada en ChordBook.';
  drawSteps(true);
}
$('#mx-out-edit').addEventListener('click', () => {
  const d = drafts.get(stemKey);
  if (!d || !songId) return;
  say({ type: 'draft', id: songId, text: d.text });
  $('#mx-ly-songnote').textContent = 'Abierta en el editor de ChordBook (sin guardar): repásala y guarda allí.';
});
$('#mx-ly-cpcopy').addEventListener('click', async () => {
  const d = drafts.get(stemKey);
  if (!d) return;
  try { await navigator.clipboard.writeText(d.text); $('#mx-ly-cpcopy').textContent = 'Copiado'; setTimeout(() => { $('#mx-ly-cpcopy').textContent = 'Copiar (ChordPro)'; }, 1500); } catch { /* sin permiso */ }
});

// --- Sacarlo todo ---
let allJob = null, allMsg = '';
async function runAll() {
  const key = stemKey;
  if (allJob || !key) return;
  allJob = { key, stop: false };
  const note = (t) => { allMsg = t; drawSteps(true); };
  const go = () => !allJob?.stop && stemKey === key;
  try {
    if (!stemsOf()) {
      const tape = tapes.get(key);
      if (!tape || tape.secs() < 10) { note('Primero hay que grabarla: pulsa «Empezar», elige la pestaña de ChordBook y pon la canción entera desde el principio. Luego, «Sacarlo todo».'); return; }
      if (model !== 'ready') { note('Descargando el modelo de separar…'); if (!(await getStemModel()) || !go()) return; }
      note('Separando en capas…');
      const ok = await new Promise((res) => separate(key, res));
      if (!ok || !go()) { note(allJob?.stop ? 'Parado.' : 'No se ha podido separar: mira el paso 1.'); return; }
    }
    if (!aiChords.get(key)) { note('Sacando los acordes…'); await aiRun('chords'); if (!go()) return; }
    if (!bassLines.get(key) && stemsOf()) { note('Sacando la línea de bajo…'); await bassRun(); if (!go()) return; }
    if (!lyrics.get(key)) { note('Sacando la letra (lo que más tarda)…'); await lyRun(); if (!go()) return; }
    const d = build(key);
    note(d ? `Hecho${noLyrics(lyrics.get(key)) ? ' (sin letra: solo los acordes)' : ''}: repásala (paso 5) y guárdala (paso 6).` : 'No se ha podido montar: mira los pasos 2 y 3.');
    if (d) { stepOpen.clear(); stepOpen.add(5); saveSteps(); }
  } finally {
    if (allJob?.stop) allMsg = 'Parado: lo ya hecho se queda.';
    allJob = null;
    drawSteps(true);
  }
}
$('#mx-all-run').addEventListener('click', runAll);
$('#mx-all-stop').addEventListener('click', () => {
  if (!allJob) return;
  allJob.stop = true;
  if (lyJob) $('#mx-ly-stop').click();
  if (sepJob) $('#mx-st-cancel').click();
  if (aiJob?.worker) { aiJob.worker.terminate(); }
  drawSteps(true);
});

// --- Estado de los pasos ---
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'ahora mismo' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} días`; };
const short = (t) => String(t || '').replace(/\s*\(.*$/, '').replace(/\.\s.*$/, '');
function stepInfo(n) {
  const st = stemsOf(), key = stemKey;
  if (!key) return { state: 'blocked', sum: '' };
  if (n === 1) {
    if (dl) return { state: 'run', sum: `Descargando el modelo… ${Math.round(dl.frac * 100)} %` };
    if (sepJob) return { state: 'run', sum: sepJob.total ? `Separando… ${Math.round((sepJob.done / sepJob.total) * 100)} %` : 'Separando…' };
    if (st) return { state: 'done', sum: `Separada (${clock(stemsSpan(st).end)})` };
    const h = tapes.get(key)?.secs() || 0;
    if (h >= 1) return { state: 'ready', sum: `Grabado ${clock(h)}: falta separarla` };
    return { state: 'todo', sum: stream ? 'Pon la canción entera desde el principio' : 'Pulsa «Empezar» y pon la canción' };
  }
  if (n === 2) {
    const c = aiChords.get(key), b = bassLines.get(key);
    if (aiJob) return { state: 'run', sum: short(aiMsg) || 'Sacando…' };
    if (c && (b || !st)) return { state: 'done', sum: [`${c.ev.length} acordes`, b ? `${b.ev.length} notas de bajo` : null].filter(Boolean).join(' · ') };
    if (c || b) return { state: 'ready', sum: c ? `${c.ev.length} acordes · falta el bajo` : `${b.ev.length} notas de bajo · faltan los acordes` };
    return aiSource('chords').ok ? { state: 'ready', sum: 'Listo para sacarlos' } : { state: 'blocked', sum: 'Hace falta el paso 1' };
  }
  if (n === 3) {
    const l = lyrics.get(key);
    if (lyJob) return { state: 'run', sum: short(lyMsg) || 'Sacando…' };
    if (noLyrics(l)) return { state: 'done', sum: 'Sin letra (instrumental)' };
    if (l) return { state: 'done', sum: `${lyLines(l).length} frases${l.lang ? ` (${l.lang})` : ''}${l.edit != null ? ' · corregida' : ''}` };
    return lySource().ok ? { state: 'ready', sum: 'Lista para sacarla (o «Es instrumental»)' } : { state: 'blocked', sum: 'Hace falta el paso 1 (o, si no tiene letra, «Es instrumental»)' };
  }
  const d = drafts.get(key);
  if (n === 4) {
    const l = lyrics.get(key), only = !lyLines(l).length ? (l ? ' · sin letra' : ' · solo acordes: la letra, al sacarla (paso 3)') : '';
    if (d) return { state: stale() ? 'ready' : 'done', sum: `Montada${only}${d.auto ? '' : ' · corregida a mano'}${stale() ? ' · hay cambios: vuelve a montarla' : ''}` };
    return buildInputs(key).ev.length ? { state: 'ready', sum: 'Se monta sola' } : { state: 'blocked', sum: 'Hacen falta los acordes (paso 2)' };
  }
  if (n === 5) return d ? (d.reviewed ? { state: 'done', sum: 'Repasada' } : { state: 'ready', sum: 'Sin repasar' }) : { state: 'blocked', sum: '' };
  if (n === 6) return d ? (d.savedAt ? { state: 'done', sum: `Guardada en ChordBook ${ago(d.savedAt)}` } : { state: 'ready', sum: d.reviewed ? 'Lista para guardar' : '' }) : { state: 'blocked', sum: '' };
  return { state: 'todo', sum: '' };
}
function saveSteps() { stepsFor = stemKey; try { localStorage.setItem('chordbook.mixer.steps', JSON.stringify({ key: stemKey, open: [...stepOpen] })); } catch { /* da igual */ } }
const loadedOne = (key, what) => { if (!loaded.has(key)) loaded.set(key, new Set()); loaded.get(key).add(what); };
function drawSteps(force = false) {
  if (tab !== 'song') return;
  const key = stemKey;
  if (key) draftLoad(key);
  // Otra canción: abierto el primer paso que falta (en cuanto se sepa lo que ya tiene)
  if (key && key !== stepsFor && (loaded.get(key)?.size || 0) >= 4) {
    stepOpen.clear();
    for (let n = 1; n <= 6; n++) if (stepInfo(n).state !== 'done') { stepOpen.add(n); break; }
    saveSteps();
    drawStems(); chordsDirty = true; drawChords(true); drawLyrics(true);
  }
  if (key && (lyrics.get(key) || aiChords.get(key)) && !allJob) build(key); // se monta sola (si no está corregida a mano)
  for (let n = 1; n <= 6; n++) {
    const el = $(`#mx-s${n}`), info = stepInfo(n), open = stepOpen.has(n);
    el.dataset.state = info.state;
    el.querySelector('.mx-step-n').textContent = info.state === 'done' ? '✓' : String(n);
    const sum = $(`#mx-s${n}-sum`);
    if (sum.textContent !== info.sum) sum.textContent = info.sum;
    el.querySelector('.mx-step-h').setAttribute('aria-expanded', String(open));
    $(`#mx-s${n}-b`).hidden = !open;
  }
  // Con qué va cada paso: separar, con la tarjeta (cuál) o el procesador; acordes y letra, con el procesador
  const sj = sepJob || sideJob;
  engChip(1, sj ? (sj.gpu ? sj.pref : null) : kaJob ? kaJob.pref : gpus.length && !sepNoGpu() ? gpus[0].pref : null, !!(sj || kaJob));
  engChip(2, null, !!aiJob);
  engChip(3, null, !!lyJob);
  drawHw();
  const title = $('#mx-song').textContent;
  $('#mx-pipe-intro').textContent = !key ? 'Abre una canción en ChordBook (con su enlace de Spotify o YouTube) y ponla en el reproductor.'
    : `${title ? `«${title}»: ` : ''}sigue los pasos o pulsa «Sacarlo todo». Todo se hace en este navegador; lo sacado se guarda aquí, por canción.`;
  const runAllBtn = $('#mx-all-run');
  runAllBtn.hidden = !!allJob;
  runAllBtn.disabled = !key || !!(sepJob || aiJob || lyJob);
  $('#mx-all-stop').hidden = !allJob;
  $('#mx-all-msg').textContent = allMsg;
  // Paso 1: la guía para grabar
  const g = $('#mx-s1-guide');
  g.textContent = stemsOf() ? '' : !stream ? 'Para separarla, esta ventana tiene que oír la canción: pulsa «Empezar» (arriba), elige la pestaña de ChordBook (con «Compartir audio») y pon la canción entera desde el principio. Lo que suene se graba; luego, «Separar lo grabado».'
    : local() ? '' : 'Pon la canción entera (desde el principio): lo que suene se graba aquí. Luego, «Separar lo grabado».';
  // Paso 2: el botón de los dos
  const s2 = $('#mx-s2-run'), c = aiChords.get(key), b = bassLines.get(key);
  s2.hidden = !!aiJob;
  s2.textContent = c && b ? 'Volver a sacar acordes y bajo' : c ? 'Sacar la línea de bajo' : 'Sacar acordes y bajo';
  s2.disabled = !aiSource('chords').ok;
  s2.title = aiSource('chords').why;
  $('#mx-s2-msg').textContent = aiJob ? aiMsg : '';
  // Paso 4 y 6
  const d = drafts.get(key);
  $('#mx-b-snap').checked = snapOn;
  $('#mx-b-msg').textContent = !d ? 'Se monta sola en cuanto estén la letra y los acordes.' : `Con ${d.from || 'ningún acorde (sácalos en el paso 2)'}${d.snap ? ', ajustados a los golpes del bajo' : ''}, en el tono original.${stale() ? ' Hay acordes o letra nuevos: «Volver a montar» los usa (y se pierde lo corregido en la hoja).' : ''}`;
  $('#mx-b-run').disabled = !lyrics.get(key);
  for (const id of ['#mx-ly-send', '#mx-out-edit', '#mx-ly-cpcopy']) $(id).disabled = !d || (id !== '#mx-ly-cpcopy' && !songId);
  $('#mx-out-score').disabled = !d;
  // La siguiente de la lista por repasar (lo sacado con «Toda la lista»)
  const nx = mass.on ? null : nextToReview();
  $('#mx-next').hidden = !nx;
  if (nx) { $('#mx-next-t').textContent = `Siguiente de la lista por repasar: «${nx.title || 'sin título'}»`; $('#mx-next-go').dataset.id = nx.id; }
  if (!d && scoreOpen) toggleScore(false);
  drawSheet(force);
}
// --- Toda la lista: los pasos para todas las canciones de la lista que suena ---
// Primero se separan las que falten (ChordBook las pone una a una, enteras: ver «Separar toda la
// lista»), y luego, a cada una con sus capas, acordes, bajo y letra, y se monta su hoja. Lo deja
// todo como borradores por canción, para repasarlas luego una a una («Repasar»).
const MASS_K = 'chordbook.mixer.mass';
let massOpt = { sep: true, ch: true, ly: true, kara: false, redo: false, quiet: true };
try { massOpt = { ...massOpt, ...JSON.parse(localStorage.getItem(MASS_K) || '{}') }; } catch { /* lo de entrada */ }
const mass = { on: false, stop: false, cur: null, phase: '', msg: '', done: 0, fail: 0, lock: null, step: null, past: new Set(), at: 0 };
const massKeys = () => list.items.filter((x) => x.audio && !x.audio.startsWith('song:'));
const MASS_OPTS = [['#mx-mass-sep', 'sep'], ['#mx-mass-ch', 'ch'], ['#mx-mass-ly', 'ly'], ['#mx-mass-kara', 'kara'], ['#mx-mass-redo', 'redo'], ['#mx-mass-quiet', 'quiet']];
/** Lee lo guardado de cada canción de la lista (lo que ya tiene), sin esperar. */
function massLoadAll() {
  refreshHave();
  for (const it of massKeys()) { aiLoad(it.audio); lyLoad(it.audio); draftLoad(it.audio); }
}
/** Espera a tener leído lo guardado de una canción. */
async function massLoad(key) {
  aiLoad(key); lyLoad(key); draftLoad(key);
  for (let i = 0; i < 100 && !['ai', 'ly', 'draft'].every((w) => loaded.get(key)?.has(w)); i++) await new Promise((r) => setTimeout(r, 50));
}
/** Los altavoces: callados mientras la lista trabaja (si se ha pedido); lo grabado no cambia. */
function speakers() {
  if (spk) spk.gain.value = (mass.on || batch.on) && massOpt.quiet ? 0 : 1;
}
function massSave() {
  try { localStorage.setItem(MASS_K, JSON.stringify(massOpt)); } catch { /* da igual */ }
}
const waitFor = async (ok) => { while (!ok()) await new Promise((r) => setTimeout(r, 1000)); };
/** ¿Lo demás puede ir a la vez que se separa? Sí si separa la tarjeta gráfica (el procesador está libre). */
const massPar = () => gpus.length > 0 && !sepNoGpu() && (!sepJob || sepJob.gpu);
/** Una canción ya hecha: cuenta como sacada si tiene todo lo marcado. */
function massTally(key) {
  const ok = (!massOpt.ch || !!aiChords.get(key)) && (!massOpt.ly || !!lyrics.get(key)) && (!massOpt.kara || kaSet.has(key));
  build(key);
  if (ok) mass.done++; else mass.fail++;
}
/**
 * Lo que falte de una canción con capas (acordes, bajo, letra, voz y coros). sepping: se está separando
 * a la vez; entonces voz y coros, si no hay tarjeta libre, a later. false si se ha parado.
 */
async function massOne(it, name, sepping, later) {
  const key = it.audio;
  mass.cur = it;
  await massLoad(key);
  const wantC = massOpt.ch && (massOpt.redo || !aiChords.get(key));
  const wantB = massOpt.ch && (massOpt.redo || !bassLines.get(key));
  const wantL = massOpt.ly && (massOpt.redo || !lyrics.get(key));
  const wantK = massOpt.kara && (massOpt.redo || !kaSet.has(key));
  if (!wantC && !wantB && !wantL && !wantK) { build(key); mass.past.add(it.id); return true; }
  mass.note(`${name}: leyendo sus capas…`);
  const st = key === stemKey && stemsOf() ? stemsOf() : await loadStems(key).catch(() => null);
  if (!st) { mass.fail++; mass.past.add(it.id); return true; }
  noteDur(key, stDur(st));
  // Si la canción de ahora está sacando algo, se espera a que acabe
  await waitFor(() => mass.stop || (!aiJob && !lyJob && !allJob && !kaJob));
  if (mass.stop) return false;
  // Cada paso, con lo que lleva (para estimar lo que queda)
  const step = async (kind, txt, run) => { mass.step = { id: it.id, kind, t0: performance.now() }; mass.note(`${name}: ${txt}`); await run(); (mass.did ||= new Set()).add(kind); };
  mass.did = new Set();
  const cpu = ` (procesador${sepping ? ', mientras la tarjeta separa' : ''})`;
  if (wantC) await step('chords', `acordes…${cpu}`, () => aiRun('chords', key, st));
  if (mass.stop) return false;
  if (wantB) await step('bass', `línea de bajo…${cpu}`, () => bassRun(key, st));
  if (mass.stop) return false;
  if (wantL) await step('lyrics', `letra (lo que más tarda)…${cpu}`, () => lyRun(key, st));
  if (mass.stop) return false;
  if (wantK && sepping && !kaFree()) { later.push([it, name, st]); mass.step = null; return true; }
  if (wantK) await step('karaoke', `voz principal y coros… (${engTxt(kaFree() || gpus[0]?.pref)})`, () => karaokeRun(key, st));
  mass.step = null; mass.past.add(it.id);
  if (mass.stop) return false;
  massTally(key);
  return true;
}
const kaFree = () => freeGpu((g) => kaKind !== 'f16' || g.f16);
async function massRun() {
  if (mass.on) return;
  Object.assign(mass, { on: true, stop: false, cur: null, phase: '', msg: '', done: 0, fail: 0, step: null, past: new Set(), at: Date.now() });
  try { mass.lock = await navigator.wakeLock?.request('screen'); } catch { mass.lock = null; }
  speakers();
  const note = mass.note = (t) => { mass.msg = t; drawMass(true); };
  try {
    await refreshHave();
    // 1. Separar las que falten: ChordBook las pone una a una y se separan en cola (sigue solo)
    const need = massKeys().filter((x) => !have.has(x.audio));
    if (massOpt.sep && need.length) {
      if (model !== 'ready') { note('Descargando el modelo de separar…'); if (!(await getStemModel())) { note('No se ha podido bajar el modelo de separar.'); return; } }
      mass.phase = 'sep';
      note(`Separando las que faltan (${need.length}): ChordBook las pone una a una, enteras.`);
      await batchStart();
      if (!batch.on && !stream) { note('Para separar hace falta compartir el audio de la pestaña de ChordBook: pulsa «Procesar la lista» otra vez y elígela.'); return; }
    }
    // 2. Lo demás, con las capas de cada una. Si separa la tarjeta gráfica, a la vez: cada canción en
    // cuanto está separada (acordes, bajo y letra van con el procesador; voz y coros, en una tarjeta
    // libre o, si no la hay, al final). Si separa el procesador, al acabar de separar todas.
    const sepping = () => !!(batch.on || batch.cur || batch.wait.length || sepBusy());
    const seen = new Set(), later = [], count = massKeys().length;
    for (;;) {
      if (mass.stop) return;
      const on = sepping();
      mass.phase = on ? 'sep' : 'ai';
      const busyA = new Set([batch.cur, batch.sep, batch.side, ...batch.wait].filter(Boolean).map((x) => x.audio));
      const it = !on || massPar() ? massKeys().find((x) => have.has(x.audio) && !seen.has(x.id) && !busyA.has(x.audio)) : null;
      if (!it) { if (!on) break; mass.cur = null; drawMass(); await new Promise((r) => setTimeout(r, 1500)); continue; }
      seen.add(it.id);
      if (!(await massOne(it, `«${it.title || 'sin título'}» (${seen.size} de ${count})`, on, later))) return;
    }
    // Voz principal y coros que esperaban a que quedara libre la tarjeta
    for (const [it, name, st] of later) {
      if (mass.stop) return;
      mass.cur = it;
      await waitFor(() => mass.stop || (!aiJob && !lyJob && !allJob && !kaJob));
      if (mass.stop) return;
      mass.step = { id: it.id, kind: 'karaoke', t0: performance.now() }; mass.did = new Set();
      note(`${name}: voz principal y coros…`);
      await karaokeRun(it.audio, st);
      mass.step = null; mass.past.add(it.id);
      massTally(it.audio);
    }
    const n = mass.done, f = mass.fail;
    note(`Lista terminada: ${n === 1 ? 'una canción sacada' : `${n} canciones sacadas`}${f ? ` (${f} no ${f === 1 ? 'ha' : 'han'} salido del todo)` : ''}. Repásalas una a una con «Repasar».`);
  } catch (e) {
    note(`La lista se ha parado: ${e?.message || e}`);
  } finally {
    if (mass.stop) mass.msg = 'Parada: lo ya sacado se queda.';
    mass.on = false; mass.cur = null; mass.phase = ''; mass.step = null;
    mass.lock?.release().catch(() => {}); mass.lock = null;
    speakers();
    drawMass(true);
  }
}
function massStop() {
  if (!mass.on) return;
  mass.stop = true;
  if (batch.on || batch.wait.length) batchStop('', true);
  if (sepJob || sideJob) $('#mx-st-cancel').click();
  if (aiJob?.worker) aiJob.worker.terminate();
  if (lyJob) $('#mx-ly-stop').click();
  if (kaJob) karaokeStop();
  drawMass(true);
}
$('#mx-mass-run').addEventListener('click', massRun);
$('#mx-next-go').addEventListener('click', (e) => { if (e.target.dataset.id) say({ type: 'open', id: e.target.dataset.id }); });
$('#mx-mass-stop').addEventListener('click', massStop);
for (const [id, k] of MASS_OPTS) {
  $(id).addEventListener('change', (e) => { massOpt[k] = e.target.checked; massSave(); speakers(); drawMass(true); });
}
$('#mx-mass-up').addEventListener('change', (e) => { $('#mx-st-up').checked = e.target.checked; $('#mx-st-up').dispatchEvent(new Event('change')); });
/** El estado de una canción de la lista, por pasos. */
// Lo que queda, por paso, por canción y la lista (con lo medido en este ordenador)
const STEP_NAME = { sep: 'separar', sep2: 'separar en la segunda tarjeta', chords: 'acordes', bass: 'el bajo', lyrics: 'la letra', karaoke: 'voz principal y coros' };
let massEta = null;
function massPlan() {
  const on = mass.on, items = massKeys();
  const durOf = (it) => songDurs[it.audio] || (stems.get(it.audio) ? stDur(stems.get(it.audio)) : 0) || it.dur || 0;
  let guessed = 0;
  const rows = items.map((it) => {
    const key = it.audio, past = on && mass.past.has(it.id), cur = on && mass.step?.id === it.id;
    const skip = batch.on && batch.skip?.has(key);
    const sep = !past && massOpt.sep && !have.has(key) && !skip && (!on || mass.phase === 'sep');
    const stemsWill = have.has(key) || sep || (batch.on && [batch.cur, batch.sep, batch.side, ...batch.wait].some((x) => x?.audio === key));
    const want = (k, got) => !past && stemsWill && (cur ? !mass.did?.has(k) && (massOpt.redo || !got || mass.step.kind === k) : massOpt.redo || !got);
    const dur = durOf(it);
    if (!dur || it.durEst && !songDurs[key]) guessed++;
    return { id: it.id, dur: dur || DUR0, steps: { sep, chords: massOpt.ch && want('chords', aiChords.get(key)), bass: massOpt.ch && want('bass', bassLines.get(key)), lyrics: massOpt.ly && want('lyrics', lyrics.get(key)), karaoke: massOpt.kara && want('karaoke', kaSet.has(key)) } };
  });
  const byKey = new Map(items.map((it, i) => [it.audio, rows[i]]));
  const now = {}, el = (t0) => (performance.now() - t0) / 1000;
  if (batch.cur && byKey.has(batch.cur.audio)) {
    const r = byKey.get(batch.cur.audio);
    now.cap = { id: r.id, left: Math.max(0, r.dur - (tapes.get(batch.cur.audio)?.secs() || 0)) };
  }
  for (const [j, b, k] of [[sepJob, batch.sep, 'run'], [sideJob, batch.side, 'run2']]) {
    if (!j || b?.audio !== j.key || !byKey.has(j.key)) continue;
    const e = el(j.t0);
    now[k] = { id: byKey.get(j.key).id, left: j.done > 0 ? (e * (j.total - j.done)) / j.done : Math.max(rateOf(speed, j.side ? 'sep2' : 'sep') * j.secs - e, 10) };
  }
  now.wait = batch.wait.filter((x) => byKey.has(x.audio)).map((x) => byKey.get(x.audio).id);
  if (on && mass.step) {
    const r = rows.find((x) => x.id === mass.step.id), e = el(mass.step.t0);
    const est = rateOf(speed, mass.step.kind) * (r?.dur || DUR0), l = mass.step.kind === 'lyrics' && lyJob?.last;
    const frac = l && l.total ? l.done / l.total : mass.step.kind === 'karaoke' && kaJob?.total ? kaJob.done / kaJob.total : 0;
    // Con lo que lleva de letra se afina, poco a poco (al principio, el primer trozo engaña)
    const byModel = Math.max(est - e, est * 0.05), byProg = frac > 0 ? (e * (1 - frac)) / frac : byModel;
    now.step = { id: mass.step.id, kind: mass.step.kind, left: frac * byProg + (1 - frac) * byModel };
  }
  // Con dos tarjetas, dos a la vez; y si separa la tarjeta, lo demás a la vez (voz y coros, con una sola, al final)
  const lanes = gpus.length > 1 && !sideNo && !sepNoGpu() ? 2 : 1;
  const p = etaPlan(rows, speed, now, { lanes, overlap: massPar(), kLater: gpus.length < 2 });
  const used = new Set();
  for (const o of p.items.values()) for (const [k, v] of Object.entries(o.steps)) if (v > 0) used.add(k);
  if (lanes > 1 && used.has('sep')) used.add('sep2');
  return { ...p, now, guessed, unmeasured: [...used].filter((k) => !measured(speed, k)) };
}
const dshort = (s) => (s < 60 ? '<1 min' : span(s));
const hm = (s) => new Date(Date.now() + s * 1000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
function massRow(it) {
  const key = it.audio, c = aiChords.get(key), b = bassLines.get(key), l = lyrics.get(key), d = drafts.get(key);
  const sepNow = batch.sep?.audio === key || sepJob?.key === key || batch.side?.audio === key || sideJob?.key === key;
  const sj = [sepJob, sideJob].find((j) => j?.key === key), on = sj ? ` <small>· ${sj.gpu ? gpuNameOf(sj.pref) || 'tarjeta' : 'procesador'}</small>` : '';
  const running = mass.cur?.audio === key || batch.cur?.audio === key || sepNow;
  const o = massEta?.items.get(it.id), st = o?.steps || {};
  const nowK = mass.on && mass.step?.id === it.id ? mass.step.kind : null;
  // Lo que le queda a cada paso: «~3 min» (o, el de ahora, «… quedan 2 min»)
  const y = (v, txt, k) => (k && st[k] > 0
    ? (k === nowK ? `<span class="go">${v ? '✓ · ' : ''}ahora: ${dshort(st[k])}</span>` : `<span class="est">${v ? '✓ · rehacer ' : ''}${st[k] < 60 ? '' : '~'}${dshort(st[k])}</span>`)
    : v ? `<span class="ok">✓</span>${txt ? ` <small>${esc(txt)}</small>` : ''}` : '<span class="no">—</span>');
  let sheet = '<span class="no">—</span>';
  if (d) sheet = d.savedAt ? '<span class="ok">Guardada</span>' : d.reviewed ? '<span class="ok">Repasada</span>' : '<span class="go">Por repasar</span>';
  else if (noLyrics(l)) sheet = '<span class="no">Sin letra</span>';
  const sepLeft = st.sep > 0 ? ` <small>${dshort(st.sep)}</small>` : '';
  const layers = have.has(key) ? y(true) : batch.cur?.audio === key ? `<span class="go">sonando…</span>${sepLeft}` : sepNow ? `<span class="go">separando…</span>${on}${sepLeft}` : batch.wait.some((x) => x.audio === key) ? `<span class="go">grabada · espera turno</span>${sepLeft}` : y(false, '', 'sep');
  const cells = [layers, y(c, c ? String(c.ev.length) : '', 'chords'), y(b, b ? String(b.ev.length) : '', 'bass'), y(l, l ? (noLyrics(l) ? 'instrumental' : `${lyLines(l).length} fr.`) : '', 'lyrics'), y(kaSet.has(key), '', 'karaoke'), sheet];
  const tip = o && o.total > 0 ? Object.entries(st).filter(([, v]) => v > 0).map(([k, v]) => `${STEP_NAME[k]}: ${dshort(v)}`).join(' · ') : '';
  cells.push(o && o.total > 0 ? `<span title="${esc(tip)}">${dshort(o.total)}</span> <small>· a las ${hm(o.end)}</small>` : '');
  const here = it.id === songId;
  const btn = d || c || l ? `<button type="button" data-open="${esc(it.id)}"${here ? ' disabled' : ''}>${here ? 'Abierta' : d ? 'Repasar' : 'Abrir'}</button>` : '';
  return `<tr class="${running ? 'run' : ''}${here ? ' cur' : ''}"><td>${esc(it.title || 'sin título')}</td>${cells.map((x) => `<td>${x}</td>`).join('')}<td>${btn}</td></tr>`;
}
let massHTML = '';
function drawMass(force = false) {
  if (tab !== 'list') return;
  const items = massKeys(), skipped = list.items.length - items.length;
  const name = list.name ? `«${list.name}»` : 'que suena';
  $('#mx-mass-intro').textContent = items.length
    ? `La lista ${name}: ${items.length === 1 ? 'una canción' : `${items.length} canciones`}${skipped ? ` (${skipped} sin enlace de audio, fuera)` : ''}. Elige qué sacar y déjalo trabajando; luego repásalas una a una. Abajo, lo que tardaría y a qué hora acabaría.`
    : 'Abre en ChordBook una canción de una lista (un bolo o un cancionero; suelta, vale toda la biblioteca): aquí salen todas sus canciones.';
  for (const [id, k] of MASS_OPTS) { $(id).checked = !!massOpt[k]; $(id).disabled = mass.on; }
  $('#mx-mass-up').checked = upOn; $('#mx-mass-up').disabled = mass.on;
  $('#mx-mass-run').hidden = mass.on;
  $('#mx-mass-run').disabled = !items.length || !(massOpt.sep || massOpt.ch || massOpt.ly || massOpt.kara);
  $('#mx-mass-stop').hidden = !mass.on;
  $('#mx-mass-msg').textContent = mass.on && mass.phase === 'sep' && batchTxt ? `${mass.msg} ${batchTxt}` : mass.msg;
  drawHw();
  massEta = items.length ? massPlan() : null;
  const e = massEta;
  let eta = '';
  if (e && e.total > 0) {
    eta = mass.on || batch.on ? `<b>Queda ${span(e.total)}: acabaría sobre ${endsAt(e.total)}.</b>` : `<b>Con lo marcado tardaría ${span(e.total)}: si empiezas ahora, acabaría sobre ${endsAt(e.total)}.</b>`;
    if (e.unmeasured.length) eta += ` Aproximado: aún no se ha medido en este ordenador lo que tarda ${e.unmeasured.map((k) => STEP_NAME[k]).join(', ').replace(/, ([^,]*)$/, ' y $1')}; se afina solo, al hacerlo.`;
    if (e.guessed) eta += ` ${e.guessed === 1 ? 'De una canción no se sabe lo que dura' : `De ${e.guessed} canciones no se sabe lo que duran`}: se cuenta${e.guessed === 1 ? '' : 'n'} ${Math.round(DUR0 / 60)} min (se sabe al sonar).`;
  } else if (e && !mass.on) eta = 'Con lo marcado no queda nada por hacer.';
  $('#mx-mass-eta').innerHTML = eta; // solo números y textos de aquí
  const html = items.map(massRow).join('');
  if (force || html !== massHTML) { $('#mx-mass-rows').innerHTML = html; massHTML = html; }
}
$('#mx-mass-rows').addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]');
  if (!b) return;
  say({ type: 'open', id: b.dataset.open });
  setTab('song');
});
setInterval(() => drawMass(), 1000);
/** La siguiente de la lista por repasar (con su hoja montada y sin guardar), sin contar la de ahora. */
function nextToReview() {
  const items = massKeys(), i = items.findIndex((x) => x.id === songId);
  const order = i < 0 ? items : [...items.slice(i + 1), ...items.slice(0, i)];
  return order.find((x) => { const d = drafts.get(x.audio); return d && !d.savedAt; }) || null;
}

// --- La partitura (paso 6) ---
// El pulso de cada canción (sacado de la batería y el bajo, o de lo grabado), guardado con lo demás
const beatsReq = (key) => new Request(new URL(`ai/beats/${encodeURIComponent(key)}`, location.href).href);
const beatsMap = new Map();
let scoreOpen = false, scoreJob = null, scoreKey = null, scoreXML = null, osmd = null, osmdLoad = null;
const scoreMsg = (t) => { $('#mx-sc-msg').textContent = t; };
async function beatsFor(key) {
  if (beatsMap.has(key)) return beatsMap.get(key);
  try { const r = await (await caches.open(AI_CACHE)).match(beatsReq(key)); if (r) { beatsMap.set(key, await r.json()); return beatsMap.get(key); } } catch { /* nada */ }
  let got = null;
  if (key === stemKey && (stemsOf() || tapes.get(key)?.secs() > 8)) {
    const drums = STEMS.findIndex((x) => x.id === 'drums'), bass = STEMS.findIndex((x) => x.id === 'bass');
    const a = await aiAudio([drums, bass], (t) => scoreMsg(`Buscando el pulso… ${t}`));
    got = beatsOf(a.x, a.sr);
    if (got) got.from = stemsOf() ? 'la batería y el bajo' : 'lo grabado';
  }
  if (!got) { const pb = key === stemKey ? pulse()?.beats() : null; if (pb) got = { ...pb, from: 'lo escuchado' }; }
  if (got) {
    beatsMap.set(key, got);
    try { await (await caches.open(AI_CACHE)).put(beatsReq(key), new Response(JSON.stringify(got), { headers: { 'Content-Type': 'application/json' } })); } catch { /* sin sitio */ }
  }
  return got;
}
/** Las palabras con su tiempo (si una frase se corrigió a mano y no las trae, repartidas en ella). */
function scoreWords(key) {
  return lyLines(lyrics.get(key)).flatMap((l) => {
    if (l.words?.length) return l.words;
    const ws = String(l.text || '').split(/\s+/).filter(Boolean), dur = Math.max(0.2, (l.e ?? l.t + ws.length * 0.4) - l.t);
    return ws.map((w, i) => ({ w, t: l.t + (i * dur) / ws.length, e: l.t + ((i + 1) * dur) / ws.length }));
  });
}
async function loadOSMD() {
  if (window.opensheetmusicdisplay) return window.opensheetmusicdisplay;
  osmdLoad ||= new Promise((ok, ko) => {
    const sc = document.createElement('script');
    sc.src = 'js/vendor/opensheetmusicdisplay.min.js';
    sc.onload = () => ok(window.opensheetmusicdisplay);
    sc.onerror = () => { osmdLoad = null; ko(new Error('no se ha podido cargar el visor de partituras')); };
    document.head.append(sc);
  });
  return osmdLoad;
}
/** Hace la partitura de la canción con sus opciones, y la pinta. */
async function drawScore() {
  const key = stemKey, d = drafts.get(key);
  if (!scoreOpen || !d || scoreJob) return;
  scoreJob = key;
  try {
    const opt = d.score || { per: 0, shift: 0 };
    document.querySelectorAll('#mx-sc-per [data-per]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.per) === (opt.per || 0))));
    const bt = await beatsFor(key);
    if (key !== stemKey) return;
    if (!bt) { scoreXML = null; $('#mx-sc-dl').disabled = $('#mx-sc-pdf').disabled = true; $('#mx-sc-view').hidden = true; scoreMsg('Para la partitura hace falta el pulso: separa las capas (paso 1) o deja sonar la canción un rato con «Empezar».'); return; }
    const inp = buildInputs(key), bass = edited.get(`bajo|${key}`)?.ev || bassLines.get(key)?.ev || [];
    // Lo montado tal cual: los acordes con su tiempo justo; corregido a mano en la hoja: lo de la
    // hoja (acordes y letra), con los tiempos de las palabras en que caen
    let chords = inp.ev, words = scoreWords(key);
    if (!d.auto) ({ chords, words } = fromSheet(d.text, lineTimes(d, d.text), words, inp.ev, bt.beats.at(-1)));
    const r = scoreOf({ title: songMeta.title || 'Canción', beats: bt.beats, key: keyOfChords(chords), chords, bass, words }, { per: opt.per || null, shift: opt.shift || 0 });
    if (!r) { scoreXML = null; $('#mx-sc-dl').disabled = $('#mx-sc-pdf').disabled = true; $('#mx-sc-view').hidden = true; scoreMsg('Aún no hay acordes, bajo ni letra que poner.'); return; }
    scoreXML = r.xml; scoreKey = key;
    $('#mx-sc-dl').disabled = false;
    $('#mx-sc-pdf').disabled = false;
    const parts = [`${r.per}/4`, `${Math.round(r.bpm)} bpm (de ${bt.from})`, `${r.nBars} compases`];
    scoreMsg(`${parts.join(' · ')}. Arriba, el cifrado y el ritmo de la letra (las alturas de la voz, más adelante); abajo, el bajo.${d.auto ? '' : ' Con lo corregido a mano en la hoja.'} Si los compases no empiezan donde deben, mueve el 1.`);
    const O = await loadOSMD();
    if (!scoreOpen || key !== stemKey) return;
    $('#mx-sc-view').hidden = false; // con su ancho antes de pintar
    if (!osmd) osmd = new O.OpenSheetMusicDisplay($('#mx-sc-view'), { autoResize: true, drawTitle: true, drawPartNames: true, drawingParameters: 'compact' });
    await osmd.load(r.xml);
    osmd.render();
  } catch (e) {
    scoreMsg(`No ha salido la partitura: ${e.message || e}`);
  } finally { scoreJob = null; }
}
function toggleScore(on = !scoreOpen) {
  scoreOpen = on;
  $('#mx-sc').hidden = !on;
  $('#mx-out-score').setAttribute('aria-expanded', String(on));
  if (on) drawScore();
}
function scoreOpt(change) {
  const key = stemKey, d = drafts.get(key);
  if (!d) return;
  draftSave(key, { ...d, score: change({ per: 0, shift: 0, ...d.score }) });
  drawScore();
}
$('#mx-out-score').addEventListener('click', () => toggleScore());
document.querySelectorAll('#mx-sc-per [data-per]').forEach((b) => b.addEventListener('click', () => scoreOpt((o) => ({ ...o, per: Number(b.dataset.per), shift: 0 }))));
$('#mx-sc-prev').addEventListener('click', () => scoreOpt((o) => ({ ...o, shift: (o.shift || 0) - 1 })));
$('#mx-sc-next').addEventListener('click', () => scoreOpt((o) => ({ ...o, shift: (o.shift || 0) + 1 })));
$('#mx-sc-dl').addEventListener('click', () => {
  if (!scoreXML) return;
  const name = `${(songMeta.title || 'partitura').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'partitura'}.musicxml`;
  const url = URL.createObjectURL(new Blob([scoreXML], { type: 'application/vnd.recordare.musicxml+xml' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});
// En PDF: la misma partitura en páginas A4 (aparte, fuera de la vista) y el diálogo de imprimir,
// donde se elige «Guardar como PDF». El archivo se llama como la canción.
let printing = false;
$('#mx-sc-pdf').addEventListener('click', async () => {
  if (!scoreXML || printing) return;
  printing = true;
  const btn = $('#mx-sc-pdf'), box = $('#mx-print'), title = document.title;
  btn.disabled = true; btn.textContent = 'Preparando…';
  try {
    const O = await loadOSMD();
    box.replaceChildren();
    const o = new O.OpenSheetMusicDisplay(box, { autoResize: false, drawTitle: true, drawPartNames: true, pageFormat: 'A4_P', pageBackgroundColor: '#FFFFFF' });
    await o.load(scoreXML);
    o.render();
    document.title = (songMeta.title || 'Partitura') + (songMeta.artist ? ` - ${songMeta.artist}` : '');
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    window.print();
  } catch (e) {
    scoreMsg(`No se ha podido preparar el PDF: ${e.message || e}`);
  } finally {
    document.title = title;
    box.replaceChildren();
    btn.disabled = !scoreXML; btn.textContent = 'PDF';
    printing = false;
  }
});

// Si cambia lo montado (o la canción) con la partitura abierta, se rehace
{
  let seen = null;
  setInterval(() => {
    if (!scoreOpen) { seen = null; return; }
    const d = drafts.get(stemKey), sig = `${stemKey}|${d?.sig}|${d?.auto}|${d?.text}`;
    if (seen !== null && sig !== seen) drawScore();
    seen = sig;
  }, 1000);
}

setInterval(() => { drawSteps(); drawLayers(); }, 500);
document.querySelectorAll('.mx-step-h').forEach((h) => h.addEventListener('click', () => {
  const n = Number(h.closest('.mx-step').dataset.step);
  if (stepOpen.has(n)) stepOpen.delete(n); else stepOpen.add(n);
  saveSteps();
  drawSteps(true);
  if (n === 1) drawStems();
  if (n === 2) { chordsDirty = true; drawChords(true); }
  if (n === 3) drawLyrics(true);
}));
async function runHarm() {
  await aiRun('chords');
  if (stemsOf()) await bassRun();
  drawSteps(true);
}
$('#mx-s2-run').addEventListener('click', () => {
  const c = aiChords.get(stemKey), b = bassLines.get(stemKey);
  if (c && !b && stemsOf()) bassRun(); else runHarm();
});

// --- Pestañas ---
function setTab(t) {
  tab = t;
  try { localStorage.setItem('chordbook.mixer.tab', tab); } catch { /* da igual */ }
  document.querySelectorAll('#mx-tabs [data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
  $('#mx-pipe').hidden = tab !== 'song';
  $('#mx-adv').hidden = tab !== 'adv';
  $('#mx-mass').hidden = tab !== 'list';
  if (tab === 'list') { massLoadAll(); drawMass(true); }
  // Los acordes: en el paso 2 (con IA o el bajo) o en Frecuencias (al oído)
  (tab === 'song' ? $('#mx-s2-ch') : $('#mx-adv-ch')).append($('#mx-ch'));
  chSrc = tab === 'adv' ? 'ear' : songSrc;
  $('#mx-ch-src').hidden = tab === 'adv';
  $('#mx-ch-src [data-src=ear]').hidden = tab === 'song';
  stopSynth();
  recState();
  chordsDirty = true;
  drawChords(true);
  drawSteps(true);
  drawLayers();
  if (tab === 'adv') dispatchEvent(new Event('resize'));
}
$('#mx-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });

// --- Frecuencias: qué capa se analiza ---
function drawLayers() {
  const box = $('#mx-layers'), st = stemsOf();
  box.hidden = tab !== 'adv' || !st;
  if (box.hidden) return;
  const parts = partsOf(st), on = parts.filter((x) => vols[x.i].on);
  const solo = stUse && on.length === 1 ? on[0].i : -1;
  const html = `<span>Capa:</span><button type="button" data-layer-i="-1" aria-pressed="${!stUse || on.length === parts.length}">Todo</button>${parts.map((x) => `<button type="button" data-layer-i="${x.i}" aria-pressed="${solo === x.i}"><span aria-hidden="true">${x.emoji}</span> ${esc(x.name)}</button>`).join('')}`;
  if (box.innerHTML !== html) box.innerHTML = html;
}
$('#mx-layers').addEventListener('click', (e) => {
  const b = e.target.closest('[data-layer-i]');
  if (!b) return;
  const i = Number(b.dataset.layerI);
  stUse = true;
  try { localStorage.setItem('chordbook.mixer.stems.use', '1'); } catch { /* da igual */ }
  vols.forEach((x, j) => { x.on = i < 0 || j === i; });
  saveVols(); drawStems(); drawLayers();
});
setTab(tab);

window.__mixer = {
  get quiet() { return spk ? spk.gain.value : null; }, karaokeFiles: (f) => { kaTest = f; }, get kaMsg() { return kaMsg; }, get kaJob() { return kaJob; }, putDraft: (k, v) => draftSave(k, v), tapeOf: (k) => tapes.get(k), score: () => scoreXML, beats: (k = stemKey) => beatsMap.get(k), listen, get tape() { return tapes.get(stemKey); }, get batch() { return batch; }, get stems() { return stemsOf(); }, get player() { return player; }, setView, setMap, get chords() { return chordsShown; }, get ai() { return aiChords.get(stemKey); }, get bass() { return bassLines.get(stemKey); }, get aiMsg() { return aiMsg; }, get ly() { return lyrics.get(stemKey) || null; }, get draft() { return drafts.get(stemKey) || null; }, get allMsg() { return allMsg; }, setTab, get lyMsg() { return lyMsg; }, get ev() { return currentEv(); }, get pos() { return songPos(); }, get ticks() { return ticks.get(songId)?.length || 0; }, get mix() { return mix; }, get live() { return live; }, get out() { return [outL, outR]; } };
