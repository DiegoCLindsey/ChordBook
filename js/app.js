import { makeCtx, chordParts, hue, transposeLines, keyLabel, detectKey, spellingFor, noteName, mod12, suggestTransitions, firstChord, lastChord, transposeChord } from './music.js';
import { parse, serialize, convertLineType, groupSections, cleanText, parseDuration, formatDuration, formatLong, estimateDuration, splitPause } from './chordpro.js';
import { load, persist, uid } from './store.js';
import * as kv from './kv.js';
import { ICON } from './icons.js';
import { createCloud, providers, loadGoogle } from './cloud.js';
import { libraryOf, parseLibrary, COLLECTIONS, newerPlayer, playerOf } from './sync.js';
import { describe as describeDiff } from './diff.js';
import { readZip, isZip } from './zip.js';
import { openTuner as tunerDialog } from './tuner.js';
import { initLens, fitLens, glassOn, setGlass, lensOn, setLens, lensSupported, itemsGlassOn, setItemsGlass, touchOnly, glassFilter, posterFilter } from './lens.js';
import { bookmarklet, decodeImport } from './grab.js';
import { initPwa, installOption, install, onInstallChange } from './pwa.js';
import { applyBig, setBig, bigOn, uiZoom } from './bigui.js';
import { buildTimeline, positionAt, pointOf, clockAt, makeCode, normCode, CODE_RE } from './session.js';
import { rehearsalStatus, monthGrid, sanitizeRehearsal, voterKey, endTime, sortOptions, DATE_RE, TIME_RE, AWAY_RID, awayRanges, awayOn } from './calendar.js';
import { spotifyUri, spotifyUrl, loadSpotifyApi, SPOTIFY_LOGIN } from './spotify.js';
import { spotifyTint, songColors } from './tint.js';
import { mixerSupport, parseSaved as parseMix, parseHeat, savedOf, mixFrom, newMix, MIX_V } from './mixer.js';
import { deviceInfo, deviceWhere, deviceLabel, cleanLabel, estPos, sendTargets, cmdDue, liveChanged, elsewhere, BEAT, TAKE_WAIT } from './remote.js';
import { parseAudio, audioOf, audioSrc, audioId, audioUrl, loadYouTubeApi, SOURCES } from './audio.js';
import { STEMS, PARTS, REST, visibleParts, loadStems, stemsBytes, putStemsBytes, stemsSpan, canPlayStems, stemsList, modelsList, deleteStems, deleteAllStems, deleteModel, mb, FILES, ORT_GPU, CHORD_FILES, LYRICS_FILES, KARAOKE_FILES } from './stems.js';
import { StemPlayer, stemLevels, levelsNorm } from './stem-player.js';
import { ChordSynth } from './harmony.js';
import { extractPlan, extractAll } from './ai-extract.js';
import { sanitizeRemix, emptyRemix, newId, markList, pointsOf, refLabel, partsOf, planOf, locate, blocksOf, FADE, FADE_MAX } from './remix.js';
import { RemixPlayer } from './remix-player.js';
import { mediaKeys, carMode, carTriggers } from './car.js';
import { getKeep, setKeep, storeIncoming, partialKeys, forgetPartial, forgetAllPartial, canMix, trimStored } from './stems-keep.js';
import { guitarVoicings, chordSvg, neckSvg, bassNotes, BASS_VARIANTS, scaleNotes, songScale, SCALES, GUITAR, BASS } from './fretboard.js';
import { KINDS, GENERIC, defaultRoles, groupRoles, roleOf, roleNames, viewFor, lineKeys, rangesFor, paint, voiceHasPart, songVoices, voiceName, voiceColor, setVoiceColors, PALETTE, singersFor, voicesOf, setSingers, LAYER_NAMES, migrateVoices, sanitizeRoles, sanitizeMembers, sanitizeSongVoices, sanitizeVoiceMap, roleLook, mainLook, EMOJIS } from './roles.js';

const app = document.getElementById('app');
const state = load();
const $ = (sel, root = app) => root.querySelector(sel);

const DEMO = `{title: Canción de ejemplo}
{artist: ChordBook}
{start_of_section: Intro}
[G]     [D]     [Em]     [C]

{start_of_section: Verso}
[G]Pega aquí tu can[D]ción favorita
[Em]con los acordes [C]sobre la letra
[G]sube o baja el [D]tono a tu gusto
[Em]y toca sin [C]miedo a per[D]derte

{start_of_section: Estribillo}
[C]Toca el tí[G]tulo de cada sección
para [D]plegarla o [Em]abrirla
[C]cambia a Do [G]Re Mi
con un [D]solo bo[D7]tón`;

if (!state.songs) {
  const p = parse(DEMO);
  const now = Date.now();
  state.songs = [{ id: uid(), title: p.meta.title, artist: p.meta.artist, lines: p.lines, viewTranspose: 0, createdAt: now, updatedAt: now, demo: true }];
  persistLocal();
}

/**
 * Grupos que lleguen incompletos (de la nube o de otra versión): siempre con su lista de integrantes.
 * Y las voces de la versión anterior pasan a las canciones (ver migrateVoices). Lo cambiado se
 * marca como nuevo para que llegue a los demás dispositivos (push: avisar ya a la nube).
 */
function fixGroups(push = true) {
  for (const g of state.groups) {
    if (!Array.isArray(g.members) || g.members.some((m) => !Array.isArray(m?.roles))) g.members = sanitizeMembers(g.members, groupRoles(g));
    if (g.roles != null && !Array.isArray(g.roles)) delete g.roles;
  }
  const changed = migrateVoices(state);
  if (!changed.size) return;
  const now = Date.now();
  for (const x of changed) x.updatedAt = now;
  persistLocal();
  if (push) cloud.changed();
}
fixGroups(false);

/** Guarda solo en este dispositivo (ajustes como tema, notación o tamaño de letra). */
function persistLocal() {
  persist(state);
}

// Si una escritura falla se avisa (una vez por sesión y motivo): lo pendiente se reintenta solo.
{
  const warned = new Set();
  kv.onError(({ full, error }) => {
    const msg = full
      ? 'No se pudo guardar en este dispositivo: el navegador no deja más espacio a esta web.'
      : `No se pudo guardar en este dispositivo (${error?.message || error}).`;
    if (warned.has(msg)) return;
    warned.add(msg);
    toast(msg);
  });
}

/** Guarda un cambio en los datos: marca como modificados los objetos dados y lo sube a la nube. */
function save(...touched) {
  // Lo de un grupo online sin permiso de edición no se guarda: vuelve a como está en la nube.
  const blocked = touched.filter((o) => o?.sharedIn && !canEditIn(o.sharedIn));
  blocked.forEach(revertShared);
  const ok = touched.filter((o) => o && !blocked.includes(o));
  const now = Date.now();
  for (const o of ok) o.updatedAt = now;
  const moved = moveIntoGroups(ok);
  persistLocal();
  cloud.changed();
  for (const o of ok) if (o.shared) pushShared(o); else if (o.sharedIn && !moved.has(o)) pushItem(o);
  for (const o of moved) pushItem(o);
  if (ok.some((o) => state.songs.includes(o))) relayLastSessionSoon();
  if (blocked.length) {
    toast(`No tienes permiso de edición en «${findGroup(blocked[0].sharedIn)?.name || 'el grupo'}»: no se ha guardado.`);
    refreshView?.();
  }
}

/** Recuerda el borrado para que la sincronización no lo resucite desde otro dispositivo. */
const markDeleted = (id) => (state.deleted[id] = Date.now());

// La vista abierta registra cómo repintarse cuando llegan cambios de la nube,
// y qué limpiar al salir de ella.
let refreshView = null;
let viewCleanup = null;

/** Aplica la biblioteca fusionada reutilizando los objetos que ya hay (la vista abierta los usa). */
function applyLibrary(lib) {
  const reuse = (current, incoming) => {
    const byId = new Map(current.map((x) => [x.id, x]));
    return incoming.map((it) => {
      const cur = byId.get(it.id);
      if (!cur || cur === it) return it;
      for (const k of Object.keys(cur)) delete cur[k];
      return Object.assign(cur, it);
    });
  };
  // Lo online (grupos y lo que hay en ellos) no viene de la copia personal: se conserva.
  for (const c of COLLECTIONS) {
    const keep = (state[c] || []).filter(isOnline);
    const ids = new Set(keep.map((x) => x.id));
    state[c] = reuse(state[c] || [], [...(lib[c] || []).filter((x) => !ids.has(x.id)), ...keep]);
  }
  state.deleted = lib.deleted;
  // El reproductor de otro dispositivo, si es más reciente: aquí sigue por donde iba allí.
  const before = playerOf(state.player);
  state.player = newerPlayer(state.player, lib.player);
  fixGroups();
  persistLocal();
  refreshView?.();
  // (Con el reproductor de la cuenta en vivo, manda ese: ver acctIn.)
  if (state.player && state.player.at > (before?.at || 0) && !acctLive()) setTimeout(() => adoptPlayer(state.player));
}

// Otra pestaña o ventana de ChordBook (la app instalada y el navegador, por ejemplo) ha
// guardado: se recargan sus datos para no pisarlos con una copia vieja al guardar aquí.
kv.onExternalChange((keys) => {
  if (!keys.includes(kv.LIBRARY_KEY)) return;
  const fresh = load();
  if (!fresh.songs) return;
  const reuse = (current, incoming) => {
    const byId = new Map(current.map((x) => [x.id, x]));
    return incoming.map((it) => {
      const cur = byId.get(it.id);
      if (!cur) return it;
      for (const k of Object.keys(cur)) delete cur[k];
      return Object.assign(cur, it);
    });
  };
  for (const c of COLLECTIONS) state[c] = reuse(state[c] || [], fresh[c] || []);
  state.rehearsals = fresh.rehearsals;
  state.deleted = fresh.deleted;
  fixGroups();
  Object.assign(state.settings, fresh.settings);
  refreshView?.();
});

const cloud = createCloud({
  // Los grupos online no van en la copia personal: viven en Firestore (ver watchShared).
  read: () => { const lib = libraryOf(state); return { ...lib, ...Object.fromEntries(COLLECTIONS.map((c) => [c, lib[c].filter((x) => !isOnline(x))])) }; },
  apply: applyLibrary,
  // La primera vez, si la nube ya tiene canciones, no se sube la de ejemplo sin tocar.
  firstSyncFilter: (local, remote) =>
    remote.songs.length ? { ...local, songs: local.songs.filter((s) => !(s.demo && s.updatedAt === s.createdAt)) } : local,
  onConflict: (c) => offerConflict(c),
});

// Canciones guardadas antes de limpiar los caracteres invisibles al pegar: con ellos los
// acordes no se reconocían. Se vuelven a analizar una vez; la próxima sincronización las sube.
{
  const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD\u00A0]/;
  const fixed = [];
  for (const song of state.songs) {
    if (!INVISIBLE.test(JSON.stringify(song.lines))) continue;
    const ctx = makeCtx(song.lines, 0, 'american', false);
    song.lines = parse(cleanText(serialize(song.lines, ctx))).lines;
    song.updatedAt = Date.now();
    fixed.push(song.title);
  }
  if (fixed.length) {
    persistLocal();
    setTimeout(() => toast(fixed.length === 1 ? `Acordes recuperados en «${fixed[0]}»` : `Acordes recuperados en ${fixed.length} canciones`), 500);
  }
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const norm = (s) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const go = (hash) => (location.hash === hash ? route() : (location.hash = hash));
const findSong = (id) => state.songs.find((s) => s.id === id);

function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2400);
}

// ---------- Tema y notación ----------

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => document.documentElement.dataset.theme === 'dark';

function applyTheme() {
  const t = state.settings.theme;
  const dark = t === 'dark' || (t !== 'light' && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0e0e11' : '#f7f6f2');
  document.querySelectorAll('[data-act=theme]').forEach((b) => {
    b.innerHTML = dark ? ICON.sun : ICON.moon;
    b.setAttribute('aria-label', dark ? 'Cambiar a modo día' : 'Cambiar a modo noche');
  });
}
darkQuery.addEventListener?.('change', applyTheme);

/** Colores de cada voz y de realce (de este dispositivo): variables en la raíz, sin redibujar. */
const realceIdx = () => (Number.isInteger(state.settings.realce) ? state.settings.realce : 0);
function applyColors() {
  setVoiceColors(state.settings.voiceColors);
  const root = document.documentElement.style;
  for (let n = 1; n <= 8; n++) root.setProperty(`--v${n}`, `var(--c${voiceColor(n)})`);
  root.setProperty('--rl', `var(--r${realceIdx()})`);
}

/**
 * Elegir colores en la paleta. rows: [{ label, get(), set(i) }]; kind 'c' (voces) o 'r' (realce).
 * Cambia al tocar (se ve al momento detrás del diálogo).
 */
function colorDialog({ title, message = '', rows, kind }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'confirm color-dlg';
  const draw = () => `
    <h2>${esc(title)}</h2>
    ${message ? `<div class="confirm-msg">${message}</div>` : ''}
    ${rows.map((r, ri) => `<div class="sw-row">${r.label ? `<span class="sw-label">${esc(r.label)}</span>` : ''}<div class="sw-list" role="radiogroup" aria-label="${esc(r.label || title)}">
      ${PALETTE.map((name, i) => `<button class="sw${kind === 'r' ? ' sw-r' : ''}" role="radio" data-row="${ri}" data-i="${i}" style="--sw:var(--${kind}${i})" aria-checked="${r.get() === i}" aria-label="${esc(name)}" title="${esc(name)}">${kind === 'r' ? 'Aa' : ''}</button>`).join('')}
    </div></div>`).join('')}
    <div class="confirm-actions"><button class="btn primary" data-done autofocus>Hecho</button></div>`;
  dlg.innerHTML = draw();
  document.body.append(dlg);
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('.sw');
    if (b) {
      rows[Number(b.dataset.row)].set(Number(b.dataset.i));
      persistLocal();
      applyColors();
      dlg.innerHTML = draw();
      dlg.querySelector(`.sw[data-row="${b.dataset.row}"][data-i="${b.dataset.i}"]`)?.focus();
    } else if (e.target.closest('[data-done]') || e.target === dlg) dlg.close();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}
function realceDialog() {
  colorDialog({
    title: 'Color de realce',
    message: '<p>Así se marca lo que cantas tú (se recuerda en este dispositivo).</p>',
    kind: 'r',
    rows: [{ label: '', get: realceIdx, set: (i) => { state.settings.realce = i; } }],
  });
}
function voiceColorsDialog(count) {
  colorDialog({
    title: 'Colores de las voces',
    message: '<p>Con estos colores se reparten las voces y se ven con «Todo» (en este dispositivo).</p>',
    kind: 'c',
    rows: Array.from({ length: Math.max(count, 2) }, (_, k) => k + 1).map((n) => ({
      label: voiceName(n),
      get: () => voiceColor(n),
      set: (i) => { state.settings.voiceColors = { ...state.settings.voiceColors, [n]: i }; },
    })),
  });
}
// Los botones de colores están en varias vistas: se atienden aquí.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act=realce], [data-act=vcolors]');
  if (!b) return;
  if (b.dataset.act === 'realce') realceDialog();
  else voiceColorsDialog(Number(b.dataset.count) || 2);
});

function toggleTheme() {
  state.settings.theme = isDark() ? 'light' : 'dark';
  persistLocal();
  applyTheme();
}

const notationLabel = () => (state.settings.notation === 'latin' ? 'Do Re Mi' : 'C D E');
function toggleNotation() {
  state.settings.notation = state.settings.notation === 'latin' ? 'american' : 'latin';
  persistLocal();
  document.querySelectorAll('[data-act=notation]').forEach((b) => (b.textContent = notationLabel()));
  if (studySong()) mixerSong(studySong()); // las notas del mezclador
}

// Sostenidos y bemoles: según la tonalidad, siempre ♯ o siempre ♭ (ajuste del dispositivo).
const ACCIDENTALS = {
  auto: { label: '♯♭', title: 'Sostenidos y bemoles según la tonalidad' },
  sharp: { label: '♯', title: 'Siempre sostenidos' },
  flat: { label: '♭', title: 'Siempre bemoles' },
};
const accMode = () => (ACCIDENTALS[state.settings.accidentals] ? state.settings.accidentals : 'auto');
const ctxFor = (lines, offset, pretty, key = null) => makeCtx(lines, offset, state.settings.notation, pretty, accMode(), key);
function cycleAccidentals() {
  const order = ['auto', 'sharp', 'flat'];
  state.settings.accidentals = order[(order.indexOf(accMode()) + 1) % order.length];
  persistLocal();
  const a = ACCIDENTALS[accMode()];
  document.querySelectorAll('[data-act=accidentals]').forEach((b) => {
    b.textContent = a.label;
    b.title = `${a.title}. Toca para cambiar`;
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', String(accMode() !== 'auto'));
  });
  toast(a.title);
}
const accidentalsBtn = () => {
  const a = ACCIDENTALS[accMode()];
  return `<button class="pill acc-btn" data-act="accidentals" aria-pressed="${accMode() !== 'auto'}" title="${a.title}. Toca para cambiar" aria-label="${a.title}. Toca para cambiar">${a.label}</button>`;
};

const themeBtn = () =>
  `<button class="icon-btn" data-act="theme" aria-label="${isDark() ? 'Cambiar a modo día' : 'Cambiar a modo noche'}">${isDark() ? ICON.sun : ICON.moon}</button>`;
/**
 * «Aa»: cómo se ve la hoja (notación, sostenidos y bemoles, tamaño de letra, día o noche), todo
 * junto en un panel en vez de cuatro botones sueltos en la barra de abajo.
 */
const aaMenu = () => `<details class="menu aa-menu">
    <summary class="icon-btn aa-btn" aria-label="Cómo se ve: notación, alteraciones, tamaño y tema" title="Cómo se ve">${ICON.type}</summary>
    <div class="menu-pop aa-pop">
      <div class="aa-row"><span>Notación</span>${notationBtn()}</div>
      <div class="aa-row"><span>Alteraciones</span>${accidentalsBtn()}</div>
      <div class="aa-row"><span>Letra</span><div class="stepper" role="group" aria-label="Tamaño de letra">
        <button class="icon-btn txt" data-act="fdown" aria-label="Letra más pequeña">A−</button>
        <button class="icon-btn txt" data-act="fup" aria-label="Letra más grande">A+</button></div></div>
      <div class="aa-row"><span>Día / noche</span>${themeBtn()}</div>
    </div></details>`;
// Las notas de los formularios crecen con lo que se escribe (donde el navegador no lo hace solo).
const fitsItself = CSS.supports?.('field-sizing', 'content');
document.addEventListener('input', (e) => {
  const t = e.target;
  if (fitsItself || !(t instanceof HTMLTextAreaElement) || !t.closest('.form-dlg, .form-field')) return;
  t.style.height = 'auto';
  t.style.height = `${t.scrollHeight + 2}px`;
});
// Los paneles «Aa» (y otros menús desplegables) se cierran al tocar fuera.
document.addEventListener('click', (e) => {
  // composedPath: el botón tocado puede cambiar de contenido (día/noche) y dejar de estar en el panel.
  const path = e.composedPath();
  document.querySelectorAll('details.aa-menu[open], details.sp-send[open]').forEach((d) => { if (!path.includes(d)) d.open = false; });
});
const notationBtn = () =>
  `<button class="pill" data-act="notation" title="Cambiar notación (C D E / Do Re Mi)">${notationLabel()}</button>`;

// ---------- Pantalla siempre encendida mientras se toca ----------

let wakeLock = null;
let wantWake = false;
async function requestWake() {
  wantWake = true;
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch { /* no disponible */ }
}
function releaseWake() {
  wantWake = false;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (wantWake && document.visibilityState === 'visible') requestWake();
});

// ---------- Render de líneas ----------

/** mode 'bass': solo la nota que toca el bajo (la del acorde, o la de después de la barra). */
function chordHtml(item, ctx, mode = 'full') {
  if (!item.chord) return `<span class="chip raw"><span class="ch">${esc(item.text)}</span></span>`;
  const p = chordParts(item.chord, ctx);
  // Para la ayuda de mástil: el acorde tal como suena (ya transpuesto).
  const data = ` data-cr="${p.root.pc}" data-cs="${esc(item.chord.suffix)}" data-cb="${p.bass ? p.bass.pc : ''}"`;
  if (mode === 'bass') {
    const n = p.bass || p.root;
    return `<span class="chip"${data}><span class="ch" style="--h:${hue(n.pc)}">${esc(n.name)}</span></span>`;
  }
  let html = `<span class="chip"${data}><span class="ch" style="--h:${hue(p.root.pc)}">${esc(p.root.name + p.suffix)}</span>`;
  if (p.bass) html += `<span class="ch bass" style="--h:${hue(p.bass.pc)}"><span class="sl">/</span>${esc(p.bass.name)}</span>`;
  return html + '</span>';
}

// ---------- Modo estudio (pantallas anchas): audio de Spotify y ayuda de mástil ----------

const AID_MIN = 900; // ancho mínimo de pantalla para el panel
const AID_NAMES = { guitar: 'Guitarra', bass: 'Bajo', audio: 'Solo audio' };
const aidWide = () => window.matchMedia(`(min-width: ${AID_MIN * uiZoom()}px)`).matches;
const aidOn = () => !!AID_NAMES[state.settings.aid];
const aidVariant = new Map(); // acorde → variante elegida (en esta sesión)

/** Encender o apagar el modo estudio: con el mástil del bajo para quien ve las notas del bajo, sin mástil para quien solo ve la letra. */
function toggleAid(chordsMode) {
  state.settings.aid = aidOn() ? '' : chordsMode === 'bass' ? 'bass' : chordsMode === 'none' ? 'audio' : 'guitar';
  persistLocal();
  syncPanelBtns();
}

// ---------- Mezclador: la canción filtrada por posición y frecuencia (mixer.html) ----------
// Va en otra ventana que captura esta pestaña: solo en Chrome o Edge de ordenador.

const mixer = { win: null, chan: null, song: '', list: '', pos: null, tone: null };

function mixerButton() {
  const { ok, mobile } = mixerSupport();
  // En móviles y tabletas no hay captura de pestañas: ni se ofrece (tampoco con «Sitio de ordenador»)
  if (mobile || device.kind !== 'desktop') return '';
  const why = 'El mezclador (y separar pistas) funciona en Chrome o Edge en el ordenador. Las pistas ya separadas se oyen aquí, con «Pistas»';
  return `<button class="chip-btn${ok ? '' : ' off'}" data-sp="mixer" id="sp-mixer" aria-pressed="false"${ok ? '' : ' aria-disabled="true"'}
    aria-label="Mezclador" title="${ok ? 'Mezclador: oír solo la voz, el bajo, un lado… (en otra ventana)' : why}">${ICON.sliders}</button>`;
}

function mixerChannel() {
  if (mixer.chan || !('BroadcastChannel' in window)) return mixer.chan;
  mixer.chan = new BroadcastChannel('chordbook-mixer');
  mixer.chan.onmessage = (e) => {
    const m = e.data || {};
    // Contesta la pestaña con el reproductor abierto (las demás también escuchan, pero callan).
    if (m.type === 'hello') { batchOff(); if (studySong()) { mixer.song = ''; mixer.list = ''; mixerSong(studySong()); mixerTint(); } mixer.pos = null; mixer.tone = null; mixerPos(); }
    // «Separar toda la lista» (solo la pestaña que le cuenta qué suena)
    else if (m.type === 'batch' && mixer.song) { if (m.on) batchOn(); else batchOff(); }
    else if (m.type === 'batchPlay' && mixer.song && mixBatch.on) { batchWait(''); batchPlay(m.id); }
    else if (m.type === 'batchHalt' && mixBatch.on && study.songId === m.id && !study.ended) { plog('lista: la para el mezclador'); studyEnded(); }
    else if (m.type === 'batchWait' && mixer.song) batchWait(mixBatch.on ? m.text || '' : '');
    // «Repasar» una de la lista: la canción, puesta en el reproductor (sin sonar)
    else if (m.type === 'open' && mixer.song && typeof m.id === 'string' && !mixBatch.on) batchPlay(m.id, false);
    // La tonalidad sacada del audio, como tono original de la canción
    else if (m.type === 'key' && m.key && Number.isInteger(m.key.pc) && findSong(m.id)) {
      const song = findSong(m.id);
      song.key = { pc: mod12(m.key.pc), minor: !!m.key.minor };
      save(song);
      toast(`Tono original de «${song.title}»: ${keyLabel(ctxFor(song.lines, 0, true, song.key))}`);
      mixerPos();
    }
    // Pulsar un acorde en la ventana: la canción va a ese punto.
    else if (m.type === 'seek' && Number.isFinite(m.pos) && study.ctrl && studySong()?.id === m.id) {
      study.ctrl.seek(m.pos);
      study.pos = m.pos * 1000;
      study.at = performance.now();
    }
    else if (m.type === 'on') { document.getElementById('sp-mixer')?.setAttribute('aria-pressed', String(!!m.on)); if (!m.on) batchOff(); }
    // Solo de una ventana de esta versión: una de otra no entiende lo guardado y lo estropearía.
    // Y solo guarda la que le ha contado qué suena.
    else if (m.type === 'mix' && m.v === MIX_V && mixer.song) saveMix(findSong(m.id), m.mix);
    // Mandar las pistas separadas a mis otros dispositivos (las sube la pestaña de la ventana)
    else if (m.type === 'stemsSend' && typeof m.audio === 'string' && mixer.song) sendStems(m);
    else if (m.type === 'stemsChanged') refreshStems(); // separadas o borradas en la ventana
    else if (m.type === 'aiChanged') { synKeys.add(m.key); if (m.key === syn.key) synLoad(m.key, true); studyStemsBtn(); } // acordes o bajo sacados (o corregidos)
    // La canción montada en la ventana (letra con IA y acordes): al editor, para repasarla y guardarla
    else if (m.type === 'draft' && typeof m.text === 'string' && mixer.song) {
      const song = findSong(m.id);
      if (!song) toast('Esa canción ya no está en ChordBook');
      else if (noEdit(song)) toast('Esta canción no se puede editar aquí');
      else { aiDraft = { id: song.id, text: m.text }; go(`#/edit/${encodeURIComponent(song.id)}`); window.focus(); }
    }
    // «Guardar en ChordBook» (en la ventana, tras confirmarlo): la letra y los acordes nuevos, en la canción
    else if (m.type === 'saveSong' && typeof m.text === 'string' && mixer.song) {
      const song = findSong(m.id);
      const lines = song ? parse(m.text).lines : [];
      if (!song) toast('Esa canción ya no está en ChordBook');
      else if (noEdit(song)) toast('Esta canción no se puede editar aquí');
      else if (!lines.length) toast('No hay nada que guardar');
      else {
        song.lines = lines;
        save(song);
        mixer.chan.postMessage({ type: 'saved', id: song.id, key: m.key || null });
        toast(`Guardada «${song.title}» con la letra y los acordes sacados`);
        if (location.hash.startsWith(songHref(song.id))) route(); // si se está viendo, que se vea lo nuevo
      }
    }
  };
  // Si la ventana ya estaba abierta (la app se ha recargado o actualizado), que vuelva a saludar.
  mixer.chan.postMessage({ type: 'hi' });
  return mixer.chan;
}

/** Zonas del mezclador de la canción ({ fc, pc, zones }); null si no tiene o es de otro enlace. */
function mixOf(song) {
  const a = audioOf(song);
  if (!a || song?.mix?.track !== a) return null;
  const g = parseMix(song.mix);
  if (!g) return null;
  const { heat, ...rest } = g; // el mapa va aparte (localHeat)
  return rest;
}
/**
 * El mapa de calor del mezclador va solo en este navegador (por enlace de audio), no con la
 * canción: solo se hace en el ordenador y en la nube no sirve de nada (y pesa).
 */
const heatKey = (a) => `chordbook.heat.${a}`;
function localHeat(a) {
  try { return a ? parseHeat(JSON.parse(kv.get(heatKey(a)))) : null; } catch { return null; }
}
function setLocalHeat(a, h) {
  if (!a) return;
  if (h) kv.set(heatKey(a), JSON.stringify(h)).catch(() => {});
  else if (kv.get(heatKey(a)) != null) kv.remove(heatKey(a))?.catch?.(() => {});
}
let heatMoved = false; // había mapas en las canciones (de antes): hay que subirlas sin ellos
function sanitizeMix(x) {
  const track = parseAudio(x?.track), g = parseMix(x);
  if (!track || !g) return null;
  const { heat, ...rest } = g;
  if (heat) {
    // El de antes iba con la canción: pasa a este navegador (si tiene más escuchado que el de aquí).
    if ((localHeat(track)?.secs || 0) < heat.secs) setLocalHeat(track, heat);
    heatMoved = true;
  }
  const kept = savedOf(mixFrom(rest));
  return kept ? { track, ...kept } : null;
}
/** Guarda lo que manda la ventana del mezclador: las zonas con la canción y su enlace; el mapa, aquí. */
function saveMix(song, mix) {
  const a = audioOf(song);
  if (!song || !a) return;
  const g = parseMix(mix);
  const { heat = null, ...rest } = g || {};
  if (JSON.stringify(heat) !== JSON.stringify(localHeat(a))) setLocalHeat(a, heat);
  const kept = g ? savedOf(mixFrom(rest)) : null;
  if (JSON.stringify(kept) !== JSON.stringify(mixOf(song))) {
    if (kept) song.mix = { track: a, ...kept };
    else delete song.mix;
    save(song);
  }
  mixerSong(studySong()); // la que suena (la guardada puede ser la de antes, al cambiar de canción)
}

/** Cuenta a la ventana del mezclador qué canción suena y su rejilla (solo si está abierta y ha cambiado). */
/** El color de la canción que suena (de su portada), para que el mezclador lo use de acento. */
function mixerTint() {
  if (mixer.chan) mixer.chan.postMessage({ type: 'tint', c: mixer.tint || null });
}
function mixerSong(song) {
  if (!mixer.chan) return;
  // Lo de la canción y el mapa de este navegador, juntos (la ventana los trata como una cosa).
  const heat = localHeat(audioOf(song));
  const base = mixOf(song);
  const mix = heat ? { ...(base || { fc: newMix().fc, pc: newMix().pc, zones: [] }), heat } : base;
  const latin = state.settings.notation === 'latin'; // para los nombres de las notas de la cuadrícula
  const audio = audioOf(song); // las pistas separadas con IA van por enlace de audio
  const key = JSON.stringify([song?.id, song?.title, song?.artist, mix, latin, audio]);
  if (key === mixer.song) return;
  mixer.song = key;
  mixer.chan.postMessage({ type: 'song', v: MIX_V, id: song?.id || null, title: song?.title || '', artist: song?.artist || '', mix, latin, audio });
  mixerList();
}

// ---------- Separar toda la lista (lo lleva la ventana del mezclador) ----------
// La ventana pide una canción (batchPlay) y aquí suena entera, desde el principio; al acabar se
// le avisa (batchEnd) y no se pasa sola a la siguiente: la pide la ventana cuando le viene bien.
// Mientras, este dispositivo va por libre (ni sigue al reproductor de la cuenta ni lo cambia), y
// tocar el reproductor a mano para la lista.
const mixBatch = { on: false };
/** La lista que suena (un bolo o un cancionero) o, con una canción suelta, toda la biblioteca. */
function batchList() {
  const v = study.view, seq = v?.src ? seqOfKey(v.src) : null;
  const all = seq ? seq.steps.map((st) => st.song) : [...state.songs].sort((a, b) => (a.title || '').localeCompare(b.title || '', 'es'));
  const seen = new Set(), songs = all.filter((x) => x && !seen.has(x.id) && seen.add(x.id));
  return { seq, src: seq ? v.src : null, name: seq ? seq.container?.name || '' : 'tu biblioteca', songs };
}
/** A la ventana del mezclador, la lista (si ha cambiado). */
function mixerList() {
  if (!mixer.chan || !mixer.song) return;
  const l = batchList();
  // Lo que dura cada una (lo oído en el reproductor, lo guardado o lo calculado por la letra): para estimar tiempos
  const items = l.songs.map((x) => {
    const audio = audioOf(x) || '', heard = durs.get(audio), d = heard ? { sec: heard / 1000, est: false } : songDuration(x);
    return { id: x.id, title: x.title || '', audio, dur: Math.round(d.sec) || 0, ...(d.est ? { durEst: true } : {}) };
  });
  const key = JSON.stringify([l.name, items]);
  if (key === mixer.list) return;
  mixer.list = key;
  mixer.chan.postMessage({ type: 'list', name: l.name, items });
}
function batchOn() {
  if (mixBatch.on) return;
  mixBatch.on = true;
  plog('lista: separar todo');
  acctReset();
}
/** Lo que espera la lista (p. ej., a que se separe la anterior), en el reproductor. */
function batchWait(text) {
  const el = document.getElementById('sp-wait');
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
}
function batchOff(stop = false) {
  batchWait('');
  if (!mixBatch.on) return;
  mixBatch.on = false;
  plog('lista: fin');
  if (stop) mixer.chan?.postMessage({ type: 'batchStop' });
  acctReset();
}
/** Pone la canción id desde el principio y la hace sonar (o, sin play, la deja puesta para repasarla). */
function batchPlay(id, play = true) {
  const song = findSong(id), a = audioOf(song);
  if (!song || !a) { if (play) mixer.chan?.postMessage({ type: 'batchEnd', id, error: true }); return; }
  plog(play ? 'lista: suena' : 'lista: repasar', id);
  if (play && !listenOn()) { state.settings.listen = true; persistLocal(); syncPanelBtns(); }
  const panel = studyPanel();
  if (panel.hidden && study.mounted) studyRefresh?.();
  if (panel.hidden) studyShow(panel, true, true);
  study.restore = null;
  study.resumeAt = 0;
  study.resumeSong = null;
  if (study.view && study.ctrl && study.songId === id && study.loaded === a) {
    study.fresh = 0;
    study.ended = false;
    if (!play) return;
    study.ctrl.seek(0);
    study.pos = 0;
    study.top = 0;
    study.at = performance.now();
    if (!study.playing) study.ctrl.toggle();
    studyHead();
    return;
  }
  study.force = id;
  study.wantPlay = play;
  const v = study.view, l = batchList();
  const j = v && (v.src || null) === l.src ? v.queue.findIndex((x) => x.id === id) : -1;
  if (j >= 0) { v.goTo(j); studySync(v, true); return; }
  const k = Math.max(0, l.songs.findIndex((x) => x.id === id));
  study.view = l.seq ? looseView(l.songs, k, l.src, (n) => l.seq.steps.find((st) => st.song.id === l.songs[n]?.id)?.entry?.sections) : looseView(l.songs, k, null);
  studyRefresh = null;
  studySync(study.view, true);
}

/**
 * Por dónde va la canción, a la ventana del mezclador (para poner en su sitio lo que oye: los
 * acordes). Solo cuando cambia de verdad (sonar o parar, otra canción, un salto): entre medias, la
 * ventana lo calcula con el reloj.
 */
/** El tono en que se ve la canción del reproductor (el del bolo o cancionero, si va en uno). */
function studyOff(song) {
  const st = study.view?.src ? seqOfKey(study.view.src)?.steps?.find((x) => x.song.id === song.id) : null;
  return st ? stepOffset(st) : song.viewTranspose || 0;
}
function mixerPos() {
  if (!mixer.chan) return;
  // El tono (para los acordes de la ventana): cuánto se transpone y la tonalidad guardada
  const ts = study.view ? studySong() : null;
  const tone = JSON.stringify(ts ? { id: ts.id, off: studyOff(ts), key: ts.key || null } : null);
  if (tone !== mixer.tone) { mixer.tone = tone; mixer.chan.postMessage({ type: 'tone', ...JSON.parse(tone || '{}') }); }
  const song = study.view && study.loaded ? studySong() : null;
  const s = { id: song?.id || null, pos: song ? Math.round(studyNow() * 100) / 100 : 0, playing: !!(song && study.playing), dur: song && study.dur ? Math.round(study.dur / 100) / 10 : 0 };
  const now = Date.now(), l = mixer.pos;
  const exp = l ? l.pos + (l.playing ? (now - l.at) / 1000 : 0) : 0;
  if (l && l.id === s.id && l.playing === s.playing && Math.abs(exp - s.pos) < 0.4) return;
  mixer.pos = { ...s, at: now };
  mixer.chan.postMessage({ type: 'pos', ...mixer.pos });
}

function openMixer() {
  if (!mixerSupport().ok) {
    toast('El mezclador (y separar pistas) funciona en Chrome o Edge en el ordenador. Las pistas ya separadas se oyen aquí, con «Pistas» en el reproductor: llegan con «Enviar a mis dispositivos» o de tu grupo.');
    return;
  }
  mixerChannel();
  if (mixer.win && !mixer.win.closed) { mixer.win.focus(); return; }
  // En una pestaña (no una ventana suelta): en Chrome se puede poner al lado con la vista dividida
  mixer.win = window.open('mixer.html', 'chordbook-mixer');
  if (!mixer.win) toast('El navegador no ha dejado abrir el mezclador: permite las ventanas emergentes de ChordBook.');
}

/**
 * Panel del modo estudio: uno solo para toda la app, fuera de las vistas, para que la canción
 * siga sonando al pasar a la siguiente. Arriba, el reproductor; debajo, el mástil (mountAid).
 */
function studyPanel() {
  let aside = document.getElementById('aid');
  if (!aside) {
    aside = document.createElement('aside');
    aside.className = 'aid';
    aside.id = 'aid';
    aside.hidden = true;
    aside.setAttribute('aria-label', 'Modo estudio');
    aside.innerHTML = `
      <section class="study" id="study" aria-label="Reproductor">
        <div class="rc rc-in" id="rc-in" aria-label="Mis otros dispositivos" hidden></div>
        <div class="sp-head">
          <button class="icon-btn sm" data-sp="prev" aria-label="Canción anterior">${ICON.back}</button>
          <button class="icon-btn sp-play" data-sp="toggle" id="sp-play" aria-label="Reproducir">${ICON.play}</button>
          <div class="sp-title"><b id="sp-t"></b><small id="sp-s"></small></div>
          <button class="icon-btn sm" data-sp="next" aria-label="Canción siguiente">${ICON.next}</button>
          <button class="icon-btn sm sp-aid" data-sp="aid" id="sp-aid" aria-pressed="false" aria-label="Mástil: dónde están los acordes de la sección del centro" title="Mástil" hidden>${ICON.neck}</button>
          <button class="icon-btn sm" data-sp="min" id="sp-min" aria-pressed="false" aria-label="Plegar el reproductor" title="Plegar el reproductor (sigue sonando)">${ICON.chevron}</button>
          <button class="icon-btn sm sp-close" data-sp="close" aria-label="Cerrar el reproductor">${ICON.close}</button>
        </div>
        <div class="sp-prog" id="sp-prog" aria-hidden="true"><i></i></div>
        <div class="sp-frame" id="sp-frame">${Object.keys(SOURCES).map((src) => `<div class="sp-src" data-src="${src}" hidden><div id="sp-host-${src}"></div></div>`).join('')}<div class="sp-src" data-src="stems" hidden><div id="sp-host-stems" class="sp-stems"></div></div><div class="sp-src" data-src="synth" hidden><div id="sp-host-synth" class="sp-stems sp-synth"></div></div></div>
        <div class="sp-syn" id="sp-syn" role="group" aria-label="Sintetizado: lo sacado en el mezclador" hidden></div>
        <p class="sp-wait small" id="sp-wait" role="status" hidden></p>
        <div class="sp-none" id="sp-none" hidden><p class="muted small">Esta canción no tiene enlace de audio.</p><button class="chip-btn" data-sp="link">Añadir enlace</button></div>
        <div class="sp-foot">
          <div class="sp-tools">
          <button class="chip-btn" data-sp="auto" aria-pressed="true" title="Al acabar una canción, pasar a la siguiente de la lista"><span>Seguir con la siguiente</span></button>
          <button class="chip-btn" data-sp="marks" id="sp-marks" aria-pressed="false" title="Marcar dónde empieza cada sección en el audio"><span>Secciones</span></button>
          <button class="chip-btn" data-sp="stems" id="sp-stems" aria-pressed="false" title="Oír las pistas separadas con IA (las del mezclador) en vez del enlace: cada instrumento se puede quitar" hidden><span>Pistas</span></button>
          <button class="chip-btn" data-sp="synth" id="sp-synth" aria-pressed="false" title="Oír solo lo sintetizado (acordes y bajo sacados), sin el audio del enlace: con su propio play y su barra de tiempo" hidden><span>Solo sintetizado</span></button>
          <button class="chip-btn" data-sp="link" id="sp-edit" title="Cambiar el enlace de audio de esta canción">${ICON.edit}</button>
          <button class="chip-btn" data-sp="car" id="sp-car" aria-label="Modo coche" title="Modo coche: lo que suena, con botones grandes">${ICON.car}</button>
          ${mixerButton()}
          <button class="chip-btn" data-sp="solo" id="sp-link" aria-pressed="true" aria-label="Conectado" hidden>${ICON.link}</button>
          <details class="menu sp-send" id="sp-send" hidden>
            <summary class="chip-btn" aria-label="Seguir en otro dispositivo" title="Seguir en otro de tus dispositivos">${ICON.radio}</summary>
            <div class="menu-pop sp-send-pop" role="menu"></div>
          </details>
          </div>
          <label class="sp-vol" id="sp-vol" title="Volumen de la canción" hidden>${ICON.volume}<input type="range" min="0" max="100" step="1" value="${studyVolume()}" aria-label="Volumen de la canción"></label>
          <a class="sp-login sp-open small" id="sp-open" data-sp="open" target="_blank" rel="noopener" hidden>Abrir en Spotify</a>
          <a class="sp-login small" id="sp-login" href="${SPOTIFY_LOGIN}" target="_blank" rel="noopener" title="Sin sesión de Spotify en este navegador solo suenan unos 30 s">¿Solo 30 s? Inicia sesión</a>
        </div>
        <div class="sp-box" id="sp-box" hidden></div>
      </section>
      <div class="aid-main"></div>`;
    document.body.append(aside);
    aside.querySelector('#study').addEventListener('click', studyClick);
    aside.querySelector('#rc-in').addEventListener('click', remoteClick);
    aside.querySelector('#sp-vol input').addEventListener('input', (e) => setStudyVolume(Number(e.target.value)));
    // Abajo (pantalla estrecha), el contenido deja sitio al reproductor.
    // Y la lente del reproductor se ajusta a su tamaño.
    new ResizeObserver(() => { document.body.style.setProperty('--dock-h', `${aside.offsetHeight}px`); fitLens(); }).observe(aside);
    steadyTick(studyTick, 250);
    aside.querySelector('#sp-syn').addEventListener('click', synClick);
    steadyTick(synTick, 200);
    // Si se mueve la hoja a mano, durante un rato no se la lleva a la sección que suena.
    const touched = () => { study.touched = performance.now(); };
    for (const ev of ['wheel', 'touchmove']) window.addEventListener(ev, touched, { passive: true });
    window.addEventListener('keydown', (e) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) touched(); });
  }
  return aside;
}

/**
 * Llama a fn cada ms, también con la pestaña en segundo plano: ahí el navegador frena los
 * temporizadores de la página (a uno por segundo o, al rato, a uno por minuto), pero no los de
 * un worker. Sin workers, un temporizador normal.
 */
function steadyTick(fn, ms) {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms});`], { type: 'text/javascript' }));
    new Worker(url).onmessage = () => fn();
    return;
  } catch { /* sin workers */ }
  setInterval(fn, ms);
}

// Registro del reproductor (lo último que ha pasado), para entender un fallo: en la consola del
// navegador, chordbookPlayerLog().
const playerLog = [];
function plog(...a) {
  playerLog.push(`${new Date().toISOString().slice(11, 23)} ${document.hidden ? 'oculta ' : 'visible'} ${a.join(' ')}`);
  if (playerLog.length > 400) playerLog.shift();
}
window.chordbookPlayerLog = () => { console.log(playerLog.join('\n')); return playerLog.length; };
document.addEventListener('visibilitychange', () => plog('pestaña', document.visibilityState));

// Navegador de móvil (con «Sitio de ordenador» en Chrome dice que no, y Spotify da la canción entera).
const IS_MOBILE = navigator.userAgentData?.mobile ?? (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1));

/** Reproductor del modo estudio: Spotify (con la sesión del navegador) o YouTube. */
const study = {
  ctrl: null, // reproductor en uso (ver playerFor)
  loaded: null, // audio cargado ('spotify:…' | 'youtube:…')
  songId: null, // canción de ChordBook que está en el reproductor
  playing: false,
  pos: 0,
  dur: 0,
  wantPlay: false, // que suene en cuanto se cargue (al pasar a la siguiente)
  force: null, // canción a cargar aunque esté sonando otra (anterior / siguiente)
  view: null, // { queue: [song], index, goTo(i), over(i), secEl(i, gi), follow(el) } de la vista actual
  mounted: 0,
  at: 0, // cuándo llegó la última posición (para calcular la de ahora)
  active: null, // sección que suena: { i, gi, key, instr }
  marking: false, // marcando secciones
  sel: null, // sección que se marcará
  touched: -Infinity, // cuándo se movió la hoja a mano por última vez
  onSection: null, // el mástil se redibuja al cambiar de sección
  restore: undefined, // lo guardado la última vez (se usa en la primera vista con reproductor)
  resumeAt: 0, // segundo por el que seguir al dar al play (lo guardado)
  resumeSong: null,
  kick: null, // audio al que se ha pedido que suene (se insiste hasta que suene)
  heard: 0, // cuándo llegó el último aviso del reproductor con este audio (0: ninguno aún)
  aid: null, // enciende o apaga el mástil (lo pone mountAid; en las listas no hay)
};
/** Volumen de la canción (0–100), en este dispositivo. */
const studyVolume = () => (Number.isFinite(state.settings.studyVol) ? state.settings.studyVol : 100);
function setStudyVolume(v) {
  state.settings.studyVol = Math.max(0, Math.min(100, Math.round(v)));
  persistLocal();
  study.ctrl?.volume?.(state.settings.studyVol);
  if (syn.out) syn.out.gain.value = state.settings.studyVol / 100;
}
// ¿Spotify da canciones enteras en este navegador (hay sesión)? Se sabe por lo que dura lo que suena.
const SP_FULL_KEY = 'chordbook.spotify-full';
const spotifyFull = () => kv.get(SP_FULL_KEY) === '1';
/** El aviso «¿Solo 30 s?» sale con Spotify en el ordenador mientras no se sepa que suenan enteras. */
function studyLogin() {
  const el = document.getElementById('sp-login');
  if (el) el.hidden = audioSrc(study.loaded) !== 'spotify' || IS_MOBILE || spotifyFull();
}
const studySong = () => study.view?.queue[studyIndex()] || null;
/** Tiempos (s) de las secciones en el audio de la canción; null si no hay o son de otro enlace. */
const syncOf = (song) => {
  const a = audioOf(song);
  const t = song?.sync?.track;
  return a && (t === a || `spotify:${t}` === a) ? song.sync.at : null;
};
const secKey = (g) => g.key ?? '_';
const secLabel = (g) => g.label ?? 'Inicio';
/** Secciones marcadas, por orden de tiempo: [{ g, gi, key, t }]. */
function timeline(song) {
  const at = syncOf(song);
  if (!at) return [];
  return groupSections(song.lines).map((g, gi) => ({ g, gi, key: secKey(g), t: at[secKey(g)] }))
    .filter((x) => Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
}
/** Por dónde va el audio, en segundos (entre avisos del reproductor, se cuenta el tiempo). */
const studyNow = () => (study.pos + (study.playing ? performance.now() - study.at : 0)) / 1000;
const fmtMark = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

/**
 * Mientras suena: qué sección es (se resalta, la hoja va a ella y el mástil enseña sus acordes).
 * Las secciones ocultas (en la canción o en el bolo o cancionero) se saltan; si lo que queda
 * está oculto, la canción acaba ahí.
 */
function studyTick() {
  if (!study.view || !study.playing || !study.ctrl) { if (study.view && remote.acct) studyProg(); return; }
  // Separando toda la lista: se sabe lo que dura, y ahí se para (sin esperar a que Spotify avise;
  // a veces no lo hace, o vuelve a empezar). Solo si el último aviso ya era de los segundos finales.
  if (mixBatch.on && study.dur > 5000 && !study.ended && study.pos >= study.dur - 8000 && studyNow() * 1000 >= study.dur - 700) {
    plog('lista: fin por duración');
    return studyEnded();
  }
  studyProg();
  savePlayer();
  const i = studyIndex();
  const song = study.view.queue[i];
  const tl = timeline(song);
  if (!tl.length) return setActive(null);
  const now = studyNow();
  let k = -1;
  tl.forEach((x, j) => { if (x.t <= now + 0.05) k = j; });
  if (k < 0) return setActive(null);
  const over = study.view.over?.(i);
  const off = (x) => sectionHidden(x.g, over);
  // Marcando se oye todo: no se salta nada.
  if (off(tl[k]) && !study.marking && !study.remix) {
    const nx = tl.slice(k + 1).find((x) => !off(x));
    if (!nx) return studyEnded();
    study.ctrl.seek(nx.t);
    study.pos = nx.t * 1000;
    study.at = performance.now();
    k = tl.indexOf(nx);
  }
  setActive({ i, gi: tl[k].gi, key: tl[k].key, instr: tl[k].g.pause > 0, song: song.id });
}
function setActive(a) {
  const cur = study.active;
  if (a ? cur && cur.i === a.i && cur.gi === a.gi && cur.song === a.song : !cur) return;
  study.active = a;
  studyPaint(true);
  study.onSection?.();
  if (study.marking) studyMarks();
}
/** Resalta en la hoja la sección que suena y, si se pide, lleva la hoja hasta ella. */
function studyPaint(scroll = false) {
  document.querySelectorAll('#sheet .sec.now').forEach((e) => e.classList.remove('now'));
  const a = study.active;
  const el = a && study.view?.secEl?.(a.i, a.gi);
  if (!el) return;
  el.classList.add('now');
  if (scroll && performance.now() - study.touched > 4000) study.view.follow?.(el);
}
const studyAuto = () => state.settings.studyAuto !== false;

// Lo que tiene el reproductor (lista, canción, audio y por dónde va) se guarda en el dispositivo:
// al volver a abrir la app, la lista vuelve a esa canción y el play sigue desde ahí.
// Y va también con la copia de la nube (state.player, ver playerOf en sync.js) para seguir en
// otro dispositivo: solo cuando cambia de verdad (otra canción, pausa, cierre, al salir de la
// app), no cada segundo. Manda lo último que se hizo en cualquiera de ellos.
const PLAYER_KEY = 'chordbook.player';
let savedAt = 0;
const playerPos = () => Math.round((study.resumeAt && study.resumeSong === study.songId ? study.resumeAt : studyNow()) * 10) / 10;
function savePlayer(force = false) {
  if (!study.songId || !study.loaded) return;
  if (!force && performance.now() - savedAt < 2000) return;
  savedAt = performance.now();
  kv.set(PLAYER_KEY, JSON.stringify({ song: study.songId, audio: study.loaded, pos: playerPos(), src: study.view?.src || null, at: Date.now() })).catch(() => {});
  if (force) sharePlayer();
}
/** Lo guardado aquí o lo que llegó de otro dispositivo: lo más reciente. */
function loadSavedPlayer() {
  let here = null;
  try {
    const r = JSON.parse(kv.get(PLAYER_KEY));
    here = r && typeof r.song === 'string' && typeof r.audio === 'string' ? { song: r.song, audio: r.audio, pos: Number(r.pos) || 0, src: typeof r.src === 'string' ? r.src : null, at: Number(r.at) || 0 } : null;
  } catch { /* nada */ }
  const there = playerOf(state.player);
  return there && there.at > (here?.at || 0) ? there : here;
}
/** Sube el estado del reproductor con la copia de la nube (si ha cambiado). */
function sharePlayer({ open = listenOn(), soon = false } = {}) {
  if (!study.songId || !study.loaded) return;
  const p = { song: study.songId, audio: study.loaded, pos: Math.round(playerPos()), src: study.view?.src || null, open };
  const cur = playerOf(state.player);
  if (cur && cur.song === p.song && cur.audio === p.audio && cur.src === p.src && cur.open === p.open && Math.abs(cur.pos - p.pos) < 2) return;
  state.player = { ...p, at: Date.now() };
  persistLocal();
  cloud.changed(soon ? 300 : 2500);
}
window.addEventListener('pagehide', () => savePlayer(true));
// Al dejar la app (otra pestaña, otra app en el móvil), sube ya por dónde iba.
document.addEventListener('visibilitychange', () => { if (document.hidden) { savePlayer(); sharePlayer({ soon: true }); } });
/**
 * Llega el estado del reproductor de otro dispositivo (más reciente que el de aquí). Si aquí no
 * suena nada, el reproductor se pone igual: abierto o cerrado, con esa lista, en esa canción y
 * por donde iba (sin darle al play). Si aquí suena algo, manda lo de aquí.
 */
function adoptPlayer(p) {
  if (study.playing || study.wantPlay) return;
  plog('del otro dispositivo', p.src || '(canción)', p.song, p.pos);
  kv.set(PLAYER_KEY, JSON.stringify({ song: p.song, audio: p.audio, pos: p.pos, src: p.src, at: p.at })).catch(() => {});
  if (listenOn() !== p.open) {
    state.settings.listen = p.open;
    if (!p.open) state.settings.aid = '';
    persistLocal();
    syncPanelBtns();
  }
  if (!p.open) {
    if (study.mounted && studyRefresh) studyRefresh();
    else if (study.view) studyShow(studyPanel(), false);
    return;
  }
  // En una pantalla con su reproductor: si es la misma lista, va a esa canción.
  if (study.mounted) {
    if (study.view && (study.view.src || null) === p.src) { study.restore = undefined; studySync(study.view); }
    return;
  }
  studyOpenLoose(p);
}
const studyIndex = () => {
  const v = study.view;
  if (!v) return -1;
  return v.queue[v.index]?.id === study.songId ? v.index : v.queue.findIndex((s) => s.id === study.songId);
};

/**
 * Reproductores, uno por fuente y creados al usarse por primera vez, todos con la misma forma:
 * load(id), play(), pause(), seek(s). Avisan con studyUpdate (como el iframe de Spotify:
 * isPaused, isBuffering, position y duration en ms) y, al estar listos, con studyReady.
 */
const players = {};
const playerFor = (src) => (players[src] ||= ({ youtube: makeYouTube, stems: makeStems, synth: makeSynthSrc }[src] || makeSpotify)(document.getElementById(`sp-host-${src}`)));
const studyFail = (name) => { const t = document.getElementById('sp-s'); if (t) t.textContent = `No se ha podido cargar ${name} (¿sin conexión?)`; };

function makeSpotify(host) {
  let ctrl = null;
  let making = null;
  let first = null;
  const p = {
    load(id) {
      const uri = spotifyUri(id);
      if (ctrl) {
        ctrl.loadUri(uri);
        // Al pasar sola a la siguiente, que suene en cuanto esté (si «ready» no llega, por si acaso).
        if (study.wantPlay) setTimeout(() => studyReady(`spotify:${id}`), 900);
        return;
      }
      first = uri;
      making ||= loadSpotifyApi().then((API) => {
        const made = first;
        API.createController(host, { uri: made, width: '100%', height: 80 }, (c) => {
          c.addListener('playback_update', (e) => { if (study.ctrl === p) studyUpdate(e.data || {}); });
          c.addListener('ready', () => { if (study.ctrl === p) studyReady(); });
          ctrl = c;
          // Si mientras se creaba se ha pasado a otra canción, se carga esa.
          if (first !== made) p.load(first.split(':').pop());
        });
      }).catch(() => { making = null; study.loaded = null; studyFail('Spotify'); });
    },
    play() { ctrl?.play(); },
    pause() { ctrl?.pause(); },
    toggle() { ctrl?.togglePlay(); },
    seek(t) { ctrl?.seek(t); },
    // El reproductor de Spotify incrustado no deja cambiar el volumen (si algún día lo deja, se usa).
    hasVolume: () => typeof ctrl?.setVolume === 'function',
    volume(v) { if (typeof ctrl?.setVolume === 'function') ctrl.setVolume(v / 100); },
  };
  return p;
}

function makeYouTube(host) {
  let yp = null;
  let ready = false;
  let making = null;
  let pending = null;
  let poll = 0;
  const report = (paused, buffering = false) => {
    if (study.ctrl !== p || !yp?.getCurrentTime) return;
    studyUpdate({ isPaused: paused, isBuffering: buffering, position: yp.getCurrentTime() * 1000, duration: yp.getDuration() * 1000 });
  };
  const start = () => {
    const id = pending;
    pending = null;
    // Si mientras se preparaba se ha pasado a otra canción (de Spotify), no es de esta.
    if (id == null || study.ctrl !== p || study.loaded !== `youtube:${id}`) return;
    if (study.wantPlay) { study.wantPlay = false; yp.loadVideoById(id); } // carga y suena
    else yp.cueVideoById(id);
  };
  const p = {
    load(id) {
      pending = id;
      if (ready) return start();
      making ||= loadYouTubeApi().then((YT) => {
        yp = new YT.Player(host, {
          width: '100%', height: 200, playerVars: { playsinline: 1, rel: 0 },
          events: {
            onReady: () => { ready = true; yp.setVolume?.(studyVolume()); start(); if (study.ctrl === p) studyHead(); },
            onStateChange: (e) => {
              clearInterval(poll);
              if (study.ctrl !== p) return;
              if (e.data === 1) { report(false); poll = setInterval(() => report(false), 500); } // suena
              else if (e.data === 2) report(true); // en pausa
              else if (e.data === 3) report(false, true); // cargando
              else if (e.data === 0) studyEnded(); // acabado
            },
          },
        });
      }).catch(() => { making = null; study.loaded = null; studyFail('YouTube'); });
    },
    play() { yp?.playVideo?.(); },
    pause() { yp?.pauseVideo?.(); },
    toggle() { if (yp?.getPlayerState?.() === 1) yp.pauseVideo(); else yp?.playVideo?.(); },
    seek(t) { yp?.seekTo?.(t, true); },
    hasVolume: () => ready,
    volume(v) { yp?.setVolume?.(v); },
  };
  return p;
}

/**
 * Pistas separadas con IA (las del mezclador, de este dispositivo o mandadas desde otro, ver
 * stems.js): suenan aquí, con cada instrumento encendido o no. Hace de reproductor como los otros,
 * con su propio reloj (el del audio).
 */
const STEMS_ON_KEY = 'chordbook.stems.on';
// Dónde suena cada pista (para la línea de tiempo), medido una vez: por canción y versión de sus pistas
// (su tamaño), en 0..9 por trozo. Las últimas 60.
const STEMS_LV_KEY = 'chordbook.stems.levels';
const lvAll = () => { try { return JSON.parse(kv.get(STEMS_LV_KEY)) || {}; } catch { return {}; } };
function lvGet(key, st) {
  const e = lvAll()[key];
  if (!e || e.b !== st.bytes) return null;
  return new Map(Object.entries(e.v).map(([i, s]) => [Number(i), Float32Array.from(s, (c) => Number(c) / 9)]));
}
function lvPut(key, st, lv) {
  const all = lvAll();
  all[key] = { b: st.bytes, at: Date.now(), v: Object.fromEntries([...lv].map(([i, d]) => [i, [...levelsNorm(d)].map((x) => Math.round(x * 9)).join('')])) };
  const keep = Object.entries(all).sort((x, y) => (y[1].at || 0) - (x[1].at || 0)).slice(0, 60);
  kv.set(STEMS_LV_KEY, JSON.stringify(Object.fromEntries(keep))).catch(() => {});
}
/** Se ha movido la línea de tiempo de las pistas: la sección que toca se vuelve a calcular. */
function studyStemsSeek() { study.active = null; studyHead(); }
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
function makeStems(host) {
  let ac = null, master = null, sp = null, st = null, dur = 0, playing = false, base = 0, ctx0 = 0, n = 0, act = null, drag = false, held = 0;
  // Una por parte: las 6 capas y la voz en principal y coros (si está separada así: entonces, esas dos en vez de la voz)
  let on = PARTS.map(() => true);
  try { const v = JSON.parse(kv.get(STEMS_ON_KEY)); if (Array.isArray(v) && v.length >= STEMS.length) on = PARTS.map((_, i) => v[i] !== false); } catch { /* todas */ }
  const parts = () => visibleParts(st);
  const now = () => (playing ? base + (ac.currentTime - ctx0) : base);
  const report = () => { if (study.ctrl === p) studyUpdate({ isPaused: !playing, isBuffering: false, position: now() * 1000, duration: dur * 1000 }); };
  const gains = () => { const shown = new Set(parts().map((x) => x.i)); sp?.setGains(on.map((x, i) => (x && shown.has(i) ? 1 : 0))); };
  const audio = () => {
    if (!ac) {
      ac = new AudioContext({ latencyHint: 'playback' });
      master = ac.createGain();
      master.gain.value = studyVolume() / 100;
      master.connect(ac.destination);
      sp = new StemPlayer(ac, master, ac.createGain()); // sin nada capturado: el «directo» no va a ninguna parte
      sp.load(st);
      gains();
    }
    return ac;
  };
  const draw = () => {
    const span = st && stemsSpan(st);
    host.innerHTML = !st ? '<p class="small muted">Cargando las pistas…</p>'
      : `<p class="small muted">Pistas con IA${span.secs < span.end - 1 ? ` (separado ${clock(span.secs)} de ${clock(span.end)}: lo demás, en silencio)` : ''} · toca para quitar o poner; mantén pulsada (o doble toque): solo esa</p>
      <svg class="fx-defs" width="0" height="0" aria-hidden="true"><filter id="sp-poster" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/><feComponentTransfer result="g"><feFuncR type="discrete" tableValues="0.16 0.42 0.7 0.95"/><feFuncG type="discrete" tableValues="0.16 0.42 0.7 0.95"/><feFuncB type="discrete" tableValues="0.16 0.42 0.7 0.95"/></feComponentTransfer><feFlood class="sp-tint" result="c"/><feBlend class="sp-tint-b" in="g" in2="c" mode="multiply" result="m"/><feComposite in="m" in2="SourceAlpha" operator="in"/></filter></svg>
      <div class="sp-stems-row" role="group" aria-label="Pistas">${parts().map((x) => `<button type="button" class="chip-btn sp-stem${x.parent != null ? ' sub' : ''}" data-stem="${x.i}" aria-pressed="${on[x.i]}" aria-label="${esc(x.name)}" title="${esc(x.name)}"><span class="emo">${x.emoji}</span>${x.parent != null ? `<small>${x.id === 'vocals.lead' ? 'principal' : 'coros'}</small>` : ''}</button>`).join('')}</div>
      <div class="sp-tl"><canvas class="sp-tl-c" aria-hidden="true"></canvas><input type="range" class="sp-tl-r" min="0" max="${Math.max(0.1, dur).toFixed(1)}" step="0.1" value="${now().toFixed(1)}" aria-label="Por dónde va la canción"></div>
      <div class="sp-tl-t small muted"><span class="sp-tl-now">${clock(now())}</span><span>${clock(dur)}</span></div>`;
    paint();
  };
  // La línea de tiempo: en el color de acento, dónde suenan las pistas puestas (los coros, por ejemplo,
  // de vez en cuando). Se mide una vez por canción (decodificándolas, poco a poco) y se guarda.
  const measure = () => {
    const key = study.loaded, cur = st, ps = parts().map((x) => x.i);
    const saved = lvGet(key, st);
    if (saved) { act = saved; return paint(); }
    act = new Map();
    stemLevels(st, ps, 400, (lv) => { if (st === cur) { act = new Map([...lv].map(([i, d]) => [i, levelsNorm(d)])); paint(); } }, () => st !== cur)
      .then((lv) => { if (st === cur) lvPut(key, st, lv); }).catch(() => {});
  };
  // Los emojis, bañados del color de la canción (el de Spotify, más vivo para que se vea sobre el
  // reproductor, que va de ese color; sin él, el de acento). Como atributo: en un SVG, el CSS no
  // siempre llega al filtro. En tema oscuro, aclarando (si no, se pierden sobre el fondo).
  const songCol = () => {
    const t = getComputedStyle(document.documentElement).getPropertyValue('--song-tint').trim().split(/[\s,]+/).map(Number);
    if (!document.documentElement.classList.contains('song-tinted') || t.length < 3 || t.some((x) => !Number.isFinite(x))) return '';
    let [r, g, b] = t.map((x) => x / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const sat = d ? d / (1 - Math.abs(mx + mn - 1)) : 0;
    return `hsl(${Math.round(((h * 60) + 360) % 360)} ${Math.round(Math.max(sat, 0.55) * 100)}% ${isDark() ? 62 : 45}%)`;
  };
  const tint = (col = songCol() || getComputedStyle(host).getPropertyValue('--accent').trim()) => {
    const f = host.querySelector('.sp-tint'), bl = host.querySelector('.sp-tint-b');
    if (f && col && f.getAttribute('flood-color') !== col) f.setAttribute('flood-color', col);
    bl?.setAttribute('mode', isDark() ? 'screen' : 'multiply');
  };
  const paint = () => {
    tint();
    const c = host.querySelector('.sp-tl-c');
    if (!c || !st || !act) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1;
    if (!w || !h) return;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    const shown = parts().filter((x) => on[x.i]).map((x) => act.get(x.i)).filter(Boolean);
    const col = getComputedStyle(host).getPropertyValue('--accent').trim() || '#888';
    g.fillStyle = col;
    const N = 400, bw = w / N;
    for (let b = 0; b < N; b++) {
      let v = 0;
      for (const a of shown) v = Math.max(v, a[b]);
      if (v < 0.08) continue;
      const bh = Math.max(2, v * h);
      g.globalAlpha = 0.35 + 0.65 * v;
      g.fillRect(b * bw, (h - bh) / 2, Math.max(1, bw - 0.3), bh);
    }
  };
  const showPos = () => {
    const r = host.querySelector('.sp-tl-r'), t = host.querySelector('.sp-tl-now'), x = now();
    if (r && !drag) r.value = x.toFixed(1);
    if (t) t.textContent = clock(drag && r ? Number(r.value) : x);
  };
  const solo = (i) => {
    // Otra vez en la que ya va sola: todas
    const only = parts().every((x) => on[x.i] === (x.i === i));
    on = on.map((_, j) => only || j === i);
    save();
  };
  const save = () => { kv.set(STEMS_ON_KEY, JSON.stringify(on)).catch(() => {}); gains(); host.querySelectorAll('[data-stem]').forEach((b) => b.setAttribute('aria-pressed', String(on[b.dataset.stem]))); paint(); };
  host.addEventListener('click', (e) => {
    const b = e.target.closest('[data-stem]');
    if (!b) return;
    if (Date.now() - held < 700) return; // acaba de dejarla sola (pulsación larga)
    on[b.dataset.stem] = !on[b.dataset.stem];
    save();
  });
  host.addEventListener('dblclick', (e) => { const b = e.target.closest('[data-stem]'); if (b) solo(Number(b.dataset.stem)); });
  // Pulsación larga (en el móvil, donde el doble toque no siempre llega): solo esa
  let press = null;
  host.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-stem]');
    if (!b) return;
    clearTimeout(press);
    press = setTimeout(() => { held = Date.now(); solo(Number(b.dataset.stem)); navigator.vibrate?.(15); }, 550);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) host.addEventListener(ev, () => clearTimeout(press));
  host.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-stem]')) e.preventDefault(); });
  host.addEventListener('input', (e) => { if (e.target.matches('.sp-tl-r')) { drag = true; showPos(); } });
  host.addEventListener('change', (e) => {
    if (!e.target.matches('.sp-tl-r')) return;
    drag = false;
    p.seek(Number(e.target.value));
    studyStemsSeek();
  });
  new ResizeObserver(() => paint()).observe(host);
  new MutationObserver(() => paint()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] }); // tema u otro color (el de la canción)
  const tick = () => {
    if (!playing || study.ctrl !== p) return;
    const t = now();
    if (t >= dur) { base = dur; playing = false; sp.sync(null); report(); return; }
    sp.sync(t);
    showPos();
    if (++n % 3 === 0) report();
    if (n % 40 === 0) paint(); // por si ha cambiado el color de acento (el de la canción)
  };
  steadyTick(tick, 150);
  const p = {
    load() {
      const key = study.loaded;
      if (playing) p.pause();
      st = null; dur = 0; base = 0; act = null;
      sp?.load(null);
      draw();
      loadStems(key).then((x) => {
        if (study.loaded !== key || study.ctrl !== p) return;
        st = x; dur = x ? stemsSpan(x).end : 0;
        sp?.load(st);
        gains(); draw(); report(); studyReady();
        if (st) measure();
      }).catch(() => { host.innerHTML = '<p class="small muted">No se han podido cargar las pistas.</p>'; });
    },
    play() {
      audio().resume();
      if (!st) return;
      if (base >= dur - 0.05) base = 0;
      ctx0 = ac.currentTime; playing = true;
      tick(); report();
    },
    pause() { if (ac) base = now(); playing = false; sp?.sync(null); showPos(); report(); },
    /** Las pistas han cambiado en el mezclador (p. ej., la voz en principal y coros): sin parar. */
    refresh() {
      const key = study.loaded;
      if (!st || !key) return;
      loadStems(key).then((x) => {
        if (study.loaded !== key || study.ctrl !== p || !x || x.bytes === st?.bytes) return;
        const t = now();
        st = x; dur = stemsSpan(x).end; act = null;
        sp?.load(st);
        if (playing) { base = t; ctx0 = ac.currentTime; }
        gains(); draw(); measure();
      }).catch(() => {});
    },
    toggle() { if (playing) p.pause(); else p.play(); },
    seek(t) {
      base = Math.max(0, Math.min(Number(t) || 0, dur));
      if (playing) { ctx0 = ac.currentTime; sp.sync(base); }
      showPos();
      report();
    },
    hasVolume: () => true,
    volume(v) { if (master) master.gain.value = v / 100; },
  };
  return p;
}

// ---------- Lo sacado en el mezclador, sintetizado, a la vez que la canción ----------
// Los acordes (de toda la armonía o de cada pista) y la línea de bajo que guarda el mezclador en
// este navegador: cada uno se pone o se quita, o todos a la vez, y suenan con lo que esté sonando
// (el enlace o las pistas), en el tono en que se ve la canción.
const SYN = [
  { id: 'all', emoji: '🎶', name: 'Acordes (todo)', gain: 0.12 },
  { id: 'guitar', emoji: '🎸', name: 'Guitarra', voice: 'guitar', gain: 0.16 },
  { id: 'piano', emoji: '🎹', name: 'Piano', voice: 'piano', gain: 0.16 },
  { id: 'other', emoji: '🎼', name: 'Otros', gain: 0.12 },
  { id: 'bass', emoji: '🎵', name: 'Bajo', bass: true, gain: 0.2 },
];
const SYN_ON_KEY = 'chordbook.synthOn';
const syn = { key: null, got: {}, on: new Set(), ctx: null, out: null, synth: null, sig: '', plan: 0, job: null };
try { const v = JSON.parse(kv.get(SYN_ON_KEY) || '[]'); if (Array.isArray(v)) syn.on = new Set(v.filter((x) => SYN.some((y) => y.id === x))); } catch { /* ninguna */ }
const synReq = (kind, key) => new Request(new URL(`ai/${kind}/${encodeURIComponent(key)}`, location.href).href);
/** Lo guardado de una canción (enlace de audio): lo corregido a mano, si lo hay, o lo sacado. */
function synLoad(key, force = false) {
  if (!force && key === syn.key && syn.ready) return syn.ready;
  return (syn.ready = synRead(key));
}
async function synRead(key) {
  syn.key = key; syn.got = {}; syn.sig = ''; syn.plan = 0;
  synDraw();
  if (!key || !('caches' in self)) return;
  // Con las pistas aquí: lo que aún se puede sacar de ellas (en este dispositivo, sin el mezclador)
  if (stemsOk && stemsHere.has(key)) {
    loadStems(key).then((st) => (st ? extractPlan(key, st) : [])).then((pl) => { if (syn.key === key) { syn.plan = pl.length; syn.planIds = pl.map((x) => x.id); synDraw(); } }).catch(() => {});
  }
  try {
    const c = await caches.open('chordbook.ai');
    const rs = await Promise.all(SYN.map((x) => c.match(x.id === 'bass' ? synReq('bass', key) : synReq('chords', x.id === 'all' ? key : `${key}#${x.id}`))));
    const got = {};
    for (let i = 0; i < SYN.length; i++) {
      const v = rs[i] ? await rs[i].json().catch(() => null) : null, ev = v?.edit?.ev || v?.ev;
      if (Array.isArray(ev) && ev.length) got[SYN[i].id] = ev;
    }
    if (syn.key !== key) return;
    syn.got = got; syn.sig = '';
    if (Object.keys(got).length) synKeys.add(key); else synKeys.delete(key);
    synDraw();
    studyStemsBtn();
    players.synth?.refresh();
  } catch { /* sin caché */ }
}
/** Si se quiere oír solo lo sintetizado (en vez del enlace o las pistas), y las canciones que lo tienen. */
const USE_SYNTH_KEY = 'chordbook.useSynth';
const useSynth = () => kv.get(USE_SYNTH_KEY) === '1';
const synKeys = new Set();
async function synKeysLoad() {
  try {
    const c = await caches.open('chordbook.ai');
    for (const r of await c.keys()) {
      const m = /\/ai\/(chords|bass)\/([^/]+)$/.exec(new URL(r.url).pathname);
      if (m) synKeys.add(decodeURIComponent(m[2]).replace(/#(guitar|piano|other)$/, ''));
    }
  } catch { /* sin caché */ }
  studyResrc();
}
const synthFor = (a) => useSynth() && synKeys.has(a);
/** De dónde suena una canción: lo sintetizado, las pistas separadas o el enlace. */
const srcFor = (a) => (synthFor(a) ? 'synth' : stemsFor(a) ? 'stems' : audioSrc(a));
/** El audio de lo sintetizado (con un toque: el navegador solo deja sonar así). */
function synAudio() {
  if (!syn.ctx) {
    syn.ctx = new AudioContext({ latencyHint: 'playback' });
    syn.out = syn.ctx.createGain(); syn.out.gain.value = studyVolume() / 100; syn.out.connect(syn.ctx.destination);
    syn.synth = new ChordSynth(syn.ctx, syn.out);
  }
  syn.ctx.resume().catch(() => {});
  return syn.ctx;
}
/**
 * Solo lo sintetizado, como fuente del reproductor: un reloj propio (el del audio) con play, pausa
 * y barra de tiempo; lo que suena lo pone synTick con lo elegido en la fila «Sintetizado» (si no hay
 * nada elegido, todo).
 */
function makeSynthSrc(host) {
  let playing = false, base = 0, ctx0 = 0, dur = 0, drag = false, n = 0;
  const now = () => (playing && syn.ctx ? base + (syn.ctx.currentTime - ctx0) : base);
  const report = () => { if (study.ctrl === p) studyUpdate({ isPaused: !playing, isBuffering: false, position: now() * 1000, duration: dur * 1000 }); };
  const span = () => Math.max(0, ...Object.values(syn.got).map((ev) => ev.at(-1)[0] + ev.at(-1)[1])) + 1;
  const draw = () => {
    host.innerHTML = !dur ? '<p class="small muted">Cargando lo sintetizado…</p>'
      : `<p class="small muted">Solo lo sintetizado, sin el audio del enlace · elige abajo qué suena</p>
      <div class="sp-tl"><canvas class="sp-tl-c" aria-hidden="true"></canvas><input type="range" class="sp-tl-r" min="0" max="${dur.toFixed(1)}" step="0.1" value="${now().toFixed(1)}" aria-label="Por dónde va"></div>
      <div class="sp-tl-t small muted"><span class="sp-tl-now">${clock(now())}</span><span>${clock(dur)}</span></div>`;
    paint();
  };
  // En la línea, dónde hay algo de lo que suena
  const paint = () => {
    const c = host.querySelector('.sp-tl-c');
    if (!c || !dur) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1;
    if (!w || !h) return;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.fillStyle = getComputedStyle(host).getPropertyValue('--accent').trim() || '#888';
    g.globalAlpha = 0.55;
    const on = SYN.filter((x) => syn.got[x.id] && (syn.on.has(x.id) || !SYN.some((y) => syn.on.has(y.id) && syn.got[y.id])));
    for (const x of on) for (const e of syn.got[x.id]) g.fillRect((e[0] / dur) * w, h * 0.2, Math.max(1, (e[1] / dur) * w - 1), h * 0.6);
  };
  const showPos = () => {
    const r = host.querySelector('.sp-tl-r'), t = host.querySelector('.sp-tl-now'), x = now();
    if (r && !drag) r.value = x.toFixed(1);
    if (t) t.textContent = clock(drag && r ? Number(r.value) : x);
  };
  host.addEventListener('input', (e) => { if (e.target.matches('.sp-tl-r')) { drag = true; showPos(); } });
  host.addEventListener('change', (e) => { if (!e.target.matches('.sp-tl-r')) return; drag = false; p.seek(Number(e.target.value)); studyStemsSeek(); });
  new ResizeObserver(() => paint()).observe(host);
  const tick = () => {
    if (!playing || study.ctrl !== p) return;
    if (now() >= dur) { base = dur; playing = false; report(); return; }
    showPos();
    if (++n % 2 === 0) report();
    if (n % 20 === 0) paint();
  };
  steadyTick(tick, 150);
  const p = {
    load() {
      const key = study.loaded;
      if (playing) p.pause();
      base = 0; dur = 0;
      draw();
      synLoad(key).then(() => {
        if (study.loaded !== key || study.ctrl !== p) return;
        // Sin nada elegido de lo que hay: todo
        if (!SYN.some((x) => syn.on.has(x.id) && syn.got[x.id])) { for (const x of SYN) if (syn.got[x.id]) syn.on.add(x.id); syn.sig = ''; synDraw(); }
        dur = span() > 1 ? span() : 0;
        draw(); report(); studyReady();
      });
    },
    play() {
      synAudio();
      if (!dur) return;
      if (base >= dur - 0.05) base = 0;
      ctx0 = syn.ctx.currentTime; playing = true;
      report();
    },
    pause() { base = now(); playing = false; showPos(); report(); },
    refresh() { if (study.ctrl !== p) return; const d = span(); if (d > 1 && Math.abs(d - dur) > 0.5) { dur = d; draw(); report(); } else paint(); },
    toggle() { if (playing) p.pause(); else p.play(); },
    seek(t) {
      base = Math.max(0, Math.min(Number(t) || 0, dur));
      if (playing && syn.ctx) ctx0 = syn.ctx.currentTime;
      showPos();
      report();
    },
    hasVolume: () => true,
    volume(v) { if (syn.out) syn.out.gain.value = v / 100; },
  };
  return p;
}
const synHas = () => SYN.filter((x) => syn.got[x.id]);
function synDraw() {
  const box = document.getElementById('sp-syn');
  if (!box) return;
  const has = synHas(), job = syn.job?.key === syn.key ? syn.job : null;
  box.hidden = (!has.length && !syn.plan && !job) || !study.loaded || study.loaded !== syn.key;
  if (box.hidden) return;
  const all = has.length && has.every((x) => syn.on.has(x.id));
  const NM = { all: 'acordes', guitar: 'guitarra', piano: 'piano', other: 'otros', bass: 'bajo' };
  const get = job ? `<button type="button" class="chip-btn sp-syn-get" data-syn="get" aria-pressed="true" title="Parar">■</button><small class="sp-syn-msg muted" role="status">${esc(job.msg)}</small>`
    : syn.plan ? `<button type="button" class="chip-btn sp-syn-get" data-syn="get" title="Sacar de las pistas de este dispositivo (con el procesador; la primera vez descarga el modelo de acordes, unos 24 MB): ${esc((syn.planIds || []).map((x) => NM[x]).join(', '))}">✨ ${has.length ? 'Sacar lo que falta' : 'Sacar acordes'}</button>${syn.err ? `<small class="sp-syn-msg muted" role="status">${esc(syn.err)}</small>` : ''}` : '';
  box.innerHTML = `<small class="muted">Sintetizado</small>${has.map((x) => `<button type="button" class="chip-btn sp-syn-b" data-syn="${x.id}" aria-pressed="${syn.on.has(x.id)}" title="${esc(x.name)}: lo sacado en el mezclador, sintetizado, a la vez que la canción" aria-label="${esc(x.name)} sintetizado"><span class="emo">${x.emoji}</span></button>`).join('')}${has.length > 1 ? `<button type="button" class="chip-btn sp-syn-all" data-syn="*" aria-pressed="${all}" title="${all ? 'Quitar todas' : 'Todas las pistas sintetizadas a la vez'}">Todas</button>` : ''}${get}`;
}
function synClick(e) {
  const b = e.target.closest('[data-syn]');
  if (!b) return;
  const id = b.dataset.syn, has = synHas().map((x) => x.id);
  if (id === 'get') return synGet();
  if (id === '*') { const all = has.every((x) => syn.on.has(x)); for (const x of has) { if (all) syn.on.delete(x); else syn.on.add(x); } } else if (syn.on.has(id)) syn.on.delete(id); else syn.on.add(id);
  kv.set(SYN_ON_KEY, JSON.stringify([...syn.on])).catch(() => {});
  // Con el toque (el navegador solo deja sonar así)
  if (syn.on.size) synAudio();
  syn.sig = '';
  synDraw();
  players.synth?.refresh();
  synTick();
}
/**
 * Sacar acordes (de todo y de cada pista) y la línea de bajo de las pistas de este dispositivo,
 * aquí mismo (también en el móvil). Con la pantalla encendida mientras tanto, si se deja.
 */
async function synGet() {
  if (syn.job) { syn.job.stop = true; syn.job.worker?.terminate(); return; }
  const key = syn.key;
  if (!key) return;
  const job = syn.job = { key, msg: 'Empezando…', stop: false, worker: null };
  syn.err = '';
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* sin bloqueo */ }
  synDraw();
  let n = 0;
  try {
    const st = await loadStems(key);
    if (!st) throw new Error('no están las pistas');
    n = await extractAll(key, st, {
      note: (t) => { job.msg = t; const m = document.querySelector('#sp-syn .sp-syn-msg'); if (m) m.textContent = t; },
      stop: () => job.stop,
      onWorker: (w) => { job.worker = w; },
    });
    if (job.stop) syn.err = n ? `Parado (${n} sacado${n > 1 ? 's' : ''}).` : 'Parado.';
  } catch (e) {
    syn.err = job.stop ? 'Parado.' : `No se ha podido: ${e?.message || e}`;
  } finally {
    lock?.release().catch(() => {});
    syn.job = null;
    if (syn.key === key) synLoad(key, true); else synDraw();
  }
}
/** Cada poco: lo que tiene que sonar (si cambia, de nuevo) y por dónde va la canción. */
function synTick() {
  if (!syn.synth) return;
  const song = study.view && study.loaded === syn.key ? studySong() : null, off = song ? studyOff(song) : 0;
  const tracks = song ? SYN.filter((x) => syn.on.has(x.id) && syn.got[x.id]) : [];
  const sig = `${syn.key}|${off}|${tracks.map((x) => x.id).join(',')}`;
  if (sig !== syn.sig) { syn.sig = sig; syn.synth.set(tracks.map((x) => ({ ev: syn.got[x.id], voice: x.voice || null, bass: !!x.bass, gain: x.gain })), off); }
  const go = tracks.length && study.playing && study.ctrl;
  if (go && syn.ctx.state !== 'running') syn.ctx.resume().catch(() => {});
  syn.synth.sync(go ? studyNow() : null);
}

// Las pistas de este dispositivo y si se quieren oír (en vez del enlace)
const USE_STEMS_KEY = 'chordbook.useStems';
const useStems = () => kv.get(USE_STEMS_KEY) !== '0';
// stemsKara: las que tienen la voz separada en principal y coros (si otro dispositivo las tiene así y aquí no, se bajan otra vez)
let stemsHere = new Set(), stemsKara = new Set(), stemsOk = false;
/** Ajustes → Archivos: en este dispositivo no se guardan pistas (ni llegan solas). */
const noStemsHere = () => getKeep().mode === 'none';
const stemsFor = (a) => stemsOk && stemsHere.has(a) && useStems();
function studyStemsBtn() {
  const b = document.getElementById('sp-stems');
  if (!b) return;
  const a = study.loaded;
  const get = a && (gs.gets.get(a) || acs.gets.get(a)); // llegando de otro del grupo o de la nube
  const ask = a && !get && !stemsHere.has(a) ? myAsk(a) : null; // pedidas a otro de mis dispositivos
  b.hidden = !stemsOk || !a || (!stemsHere.has(a) && !get && !ask);
  b.disabled = !!(get || ask);
  b.classList.toggle('getting', !!(get || ask));
  b.querySelector('span').textContent = get ? `Pistas ${get.pct}%` : ask ? 'Pistas…' : 'Pistas';
  const h = ask && acctHolders(a)[0];
  b.title = get ? `Llegando de ${get.who}…` : ask ? `Pedidas${h ? ` a ${acctDevName(h)}` : ''}: llegan en cuanto las suba (con ChordBook abierto allí)`
    : 'Oír las pistas separadas con IA (las del mezclador) en vez del enlace: cada instrumento se puede quitar';
  b.setAttribute('aria-pressed', String(study.src === 'stems'));
  const y = document.getElementById('sp-synth');
  if (y) { y.hidden = !a || !synKeys.has(a); y.setAttribute('aria-pressed', String(study.src === 'synth')); }
}
/** Si cambia lo que toca oír de la canción del reproductor (pistas o enlace), se cambia ahí mismo. */
function studyResrc() {
  const song = studySong(), a = audioOf(song);
  if (!song || !a || study.loaded !== a) return studyStemsBtn();
  if (srcFor(a) === study.src) return studyStemsBtn();
  const pos = studyNow(), was = study.playing;
  study.ctrl?.pause();
  study.loaded = null;
  study.wantPlay = was;
  if (pos > 1) { study.resumeAt = pos; study.resumeSong = song.id; }
  studyLoad(song);
  studyHead();
}
async function refreshStems() {
  try {
    stemsOk = await canPlayStems();
    const l = stemsOk ? await stemsList() : [];
    stemsHere = new Set(l.map((x) => x.key));
    stemsKara = new Set(l.filter((x) => x.head?.subs?.vocals).map((x) => x.key));
  } catch { stemsHere = new Set(); stemsKara = new Set(); }
  study.ctrl?.refresh?.();
  studyResrc();
  if (syn.key && stemsHere.has(syn.key) && !syn.plan) synLoad(syn.key, true); // han llegado: ya se puede sacar de ellas
  syncShare();
  syncAcctStems();
}

// Pistas de paso por la nube (Firebase, 7 días): las manda la ventana del mezclador y los demás
// dispositivos de la cuenta se las bajan solos (al abrir la app, al volver a ella y al poner una canción).
const STEMS_SEEN = 'chordbook.stems.seen'; // { id: at } lo ya bajado (o subido) aquí
const seenStems = () => { try { return JSON.parse(kv.get(STEMS_SEEN)) || {}; } catch { return {}; } };
const fbOn = async () => cloud.provider?.id === 'firebase' && (await providers.firebase.prepare().catch(() => false)) && providers.firebase.isConnected();
async function sendStems(m) {
  const reply = (x) => mixer.chan?.postMessage({ type: 'stemsSent', audio: m.audio, ...x });
  try {
    if (!(await fbOn())) return reply({ error: 'Para mandarlas a tus otros dispositivos, conecta ChordBook con «Google (ChordBook)» en Ajustes → Copia en la nube (aquí y en el móvil).' });
    const bytes = await stemsBytes(m.audio);
    if (!bytes) return reply({ error: 'No están guardadas en este navegador.' });
    const song = findSong(m.id);
    const r = await providers.firebase.stems.send({ audio: m.audio, title: song?.title || '', artist: song?.artist || '', avail: !!m.avail, kara: stemsKara.has(m.audio) }, bytes, (done, total) => reply({ done, total }));
    kv.set(STEMS_SEEN, JSON.stringify({ ...seenStems(), [r.id]: r.at })).catch(() => {});
    reply({ ok: true });
  } catch (e) { reply({ error: e?.message || String(e) }); }
}
let stemsPulled = 0, stemsPulling = false;
async function pullStems(force = false) {
  if (stemsPulling || cloud.provider?.id !== 'firebase' || (!force && Date.now() - stemsPulled < 5 * 60e3)) return;
  stemsPulling = true;
  stemsPulled = Date.now();
  let got = false;
  try {
    if (!(await fbOn())) return;
    const fb = providers.firebase, seen = seenStems();
    for (const it of await fb.stems.list()) {
      if (it.expired) { await fb.stems.remove(it).catch(() => {}); delete seen[it.id]; continue; }
      if (!it.parts || typeof it.audio !== 'string' || seen[it.id] === it.at || it.avail) continue; // las disponibles, al pedirlas
      if (noStemsHere()) continue; // Ajustes → Archivos: aquí, ninguna
      await storeIncoming(it.audio, await fb.stems.get(it));
      seen[it.id] = it.at;
      got = true;
      toast(`Pistas separadas de «${it.title || 'una canción'}» en este dispositivo: en el reproductor, «Pistas».`);
    }
    kv.set(STEMS_SEEN, JSON.stringify(seen)).catch(() => {});
  } catch (e) {
    plog('pistas', e?.message || e);
  } finally {
    stemsPulling = false;
    refreshStems(); // también las nuevas del mezclador de este navegador
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pullStems(); });

// ---------- Pistas entre mis dispositivos (los de la cuenta) ----------
// Cada navegador apunta en la cuenta qué pistas tiene (stems/devs). Al poner una canción sin pistas
// que otro de mis dispositivos tiene, o que están subidas (con «Subir a la nube» del mezclador, o
// porque otro las pidió), si están en la nube se bajan; si no, se piden (stems/asks) y el que las
// tiene, en cuanto esté con ChordBook abierto, las sube y lo marca: entonces se bajan aquí (aunque
// sea al volver a abrir la app). Si nadie contesta en un rato, se avisa de que siguen pedidas.
const ASK_WAIT = 60e3; // sin respuesta en este rato: aviso
const ASK_DAYS = 7;
const acs = { on: false, stop: null, devs: [], items: new Map(), asks: [], pub: '', beat: 0, gets: new Map(), told: new Set(), giving: Promise.resolve(), gave: new Set(), sync: Promise.resolve() };
/** Escucha lo de la cuenta (con la nube de ChordBook en Google) o lo deja. */
function syncAcctStems() {
  acs.sync = acs.sync.then(syncAcctStemsNow).catch((e) => plog('pistas cuenta', e?.message || e));
}
async function syncAcctStemsNow() {
  const on = stemsOk && (await fbOn().catch(() => false));
  if (on === acs.on) return publishAcctStems();
  acs.on = on;
  acs.stop?.();
  acs.stop = null;
  if (!on) { acs.devs = []; acs.items.clear(); acs.asks = []; acs.pub = ''; return studyStemsBtn(); }
  const fb = providers.firebase.stems;
  const stops = [
    fb.watchDevs((l) => { if (l) { acs.devs = l; acctStemsWant(); } }),
    fb.watchItems((l) => { if (l) { acs.items = new Map(l.map((x) => [x.audio, x])); acctStemsWant(); } }),
    fb.watchAsks((l) => { if (l) { acs.asks = l; acctAsksIn(); } }),
  ];
  acs.stop = () => stops.forEach((f) => f());
  publishAcctStems(true);
}
/** Lo que tiene este navegador, en la cuenta (si ha cambiado, o para decir que sigue ahí). */
function publishAcctStems(force = false) {
  if (!acs.on || !gs.lead) return;
  const part = partialKeys(), audios = [...stemsHere].filter((x) => !part.has(x)).sort().slice(0, 500), kara = audios.filter((x) => stemsKara.has(x));
  const key = JSON.stringify([audios, kara, myLabel()]);
  if (!force && key === acs.pub) return;
  acs.pub = key;
  acs.beat = Date.now();
  providers.firebase.stems.setDev(gs.dev, { label: myLabel() || '', kind: device.kind, audios, kara, at: acs.beat })
    .catch((e) => { acs.pub = ''; plog('pistas cuenta', e?.message || e); });
}
setInterval(() => { if (!document.hidden && acs.on && Date.now() - acs.beat > 230e3) publishAcctStems(true); }, 30e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && acs.on && Date.now() - acs.beat > 230e3) publishAcctStems(true); });
/** Mis otros dispositivos que tienen las pistas de a (los que han dado señales hace poco, primero). */
/** «tu Pixel 7» o «tu ordenador». */
const acctDevName = (d) => `tu ${cleanLabel(d?.label) || { phone: 'móvil', tablet: 'tableta' }[d?.kind] || 'ordenador'}`;
const acctHolders = (a) => acs.devs.filter((d) => d.id !== gs.dev && Array.isArray(d.audios) && d.audios.includes(a)).sort((x, y) => (y.at || 0) - (x.at || 0));
const acctItem = (a) => { const it = acs.items.get(a); return it && it.parts > 0 && !providers.firebase.stems.expired(it) ? it : null; };
const myAsk = (a) => acs.asks.find((x) => x.audio === a && x.by === gs.dev) || null;
/** Aquí las de a no tienen la voz en principal y coros, y en la cuenta las hay así (en la nube o en otro mío). */
const stemsBetter = (a) => stemsHere.has(a) && !stemsKara.has(a) && (!!acctItem(a)?.kara || acctHolders(a).some((d) => Array.isArray(d.kara) && d.kara.includes(a)));
/** Ya están aquí las pistas de a (y no hay otras mejores). */
const stemsDone = (a) => stemsHere.has(a) && !stemsBetter(a);
/** La canción del reproductor no tiene pistas aquí: si están en la nube, se bajan; si las tiene otro mío, se piden. */
function acctStemsWant() {
  studyStemsBtn();
  const a = study.loaded;
  if (!acs.on || !a || !useStems() || noStemsHere() || stemsDone(a) || acs.gets.has(a) || gs.gets.has(a)) return;
  const it = acctItem(a), better = stemsHere.has(a); // si ya las hay, solo las que traen principal y coros
  if (it && (!better || it.kara)) return acctDownload(it);
  const holders = acctHolders(a).filter((d) => !better || (Array.isArray(d.kara) && d.kara.includes(a)));
  if (myAsk(a) || !holders.length) return;
  const song = findSong(study.songId);
  plog('pistas: pedidas', a);
  providers.firebase.stems.ask(a, { title: song?.title || '', artist: song?.artist || '', kara: better, by: gs.dev, label: myLabel() || '', kind: device.kind, at: Date.now() })
    .catch((e) => plog('pistas: pedir', e?.message || e));
  acs.asks = [...acs.asks, { audio: a, by: gs.dev, at: Date.now(), done: false }]; // hasta que llegue de vuelta
  setTimeout(() => acctAskLate(a), ASK_WAIT);
}
/** Ha pasado un rato y nadie ha subido lo pedido: se dice por qué. */
function acctAskLate(a) {
  const ask = myAsk(a);
  if (!ask || ask.done || stemsDone(a) || acs.gets.has(a) || acs.told.has(a)) return;
  acs.told.add(a);
  const h = acctHolders(a)[0], song = state.songs.find((s) => audioOf(s) === a);
  const what = `las pistas de «${song?.title || 'la canción'}»`;
  toast(h ? `Pedidas ${what} a ${acctDevName(h)}: llegarán cuando ChordBook esté abierto allí.`
    : `Ninguno de tus dispositivos tiene ya ${what}: sepáralas con el mezclador en el ordenador.`);
  studyStemsBtn();
}
/** Bajar unas pistas de la nube (subidas para quien las quiera). */
async function acctDownload(it) {
  const a = it.audio;
  if (acs.gets.has(a) || stemsDone(a)) return;
  const st = { pct: 0, who: 'la nube' };
  acs.gets.set(a, st);
  studyStemsBtn();
  try {
    await storeIncoming(a, await providers.firebase.stems.get(it, (done, total) => { st.pct = Math.round((done / total) * 100); studyStemsBtn(); }));
    const ask = myAsk(a);
    if (ask) providers.firebase.stems.unask(a).catch(() => {});
    toast(`Pistas de «${it.title || 'la canción'}» en este dispositivo${ask?.done ? ` (de ${acctDevName({ label: ask.from, kind: ask.fromKind })})` : ''}.`);
  } catch (e) {
    plog('pistas: bajar', e?.message || e);
  } finally {
    acs.gets.delete(a);
    await refreshStems();
    studyStemsBtn();
  }
}
/** Llegan las peticiones: las mías contestadas se bajan; las de otros que puedo dar, las subo. */
function acctAsksIn() {
  const fb = providers.firebase.stems, now = Date.now();
  for (const x of acs.asks) {
    if (now - (x.at || 0) > ASK_DAYS * 864e5) { if (x.by === gs.dev || gs.lead) fb.unask(x.audio).catch(() => {}); continue; }
    if (x.by === gs.dev) {
      if (stemsDone(x.audio)) fb.unask(x.audio).catch(() => {}); // ya están (de otro sitio)
      else if (x.done && acctItem(x.audio)) acctDownload(acctItem(x.audio));
    } else if (!x.done && gs.lead && stemsHere.has(x.audio) && (!x.kara || stemsKara.has(x.audio)) && !partialKeys().has(x.audio) && !acs.gave.has(x.audio)) acctGive(x);
  }
  studyStemsBtn();
}
/** Sube unas pistas que ha pedido otro de mis dispositivos (una detrás de otra) y lo marca. */
function acctGive(x) {
  acs.gave.add(x.audio);
  acs.giving = acs.giving.then(async () => {
    const fb = providers.firebase.stems, a = x.audio;
    // Si otro ya se ha puesto a subirlas hace poco, se le deja.
    const cur = acs.asks.find((y) => y.audio === a);
    if (!cur || cur.done || (cur.taking && cur.taking !== gs.dev && Date.now() - (cur.takingAt || 0) < 5 * 60e3)) return;
    try {
      if (!acctItem(a)) {
        await fb.claim(a, { taking: gs.dev, takingAt: Date.now() });
        const bytes = await stemsBytes(a);
        if (!bytes) return;
        const song = state.songs.find((s) => audioOf(s) === a);
        plog('pistas: subo lo pedido', a);
        await fb.send({ audio: a, title: song?.title || x.title || '', artist: song?.artist || x.artist || '', avail: true }, bytes);
      }
      await fb.answer(a, { from: myLabel() || '', fromKind: device.kind, doneAt: Date.now() });
    } catch (e) { acs.gave.delete(a); plog('pistas: dar', e?.message || e); }
  });
}

// ---------- Pistas entre los del grupo (como un torrent, pero de uno a otro) ----------
// Con «Compartir pistas con mis grupos» (Ajustes, por dispositivo), este dice en cada grupo online qué
// canciones del grupo tiene separadas, y si alguien las pide se las pasa solo, sin preguntar. Al
// poner una canción que no las tiene, se piden solas a quien las tenga y esté con la app abierta.
// Van de un dispositivo a otro (WebRTC: Firestore solo para encontrarse) y, si no hay manera de
// conectarse, por la nube (y se borran al llegar).
const SHARE_STEMS_KEY = 'chordbook.stems.share';
const shareStemsOn = () => kv.get(SHARE_STEMS_KEY) === '1';
const STEMS_DEV_KEY = 'chordbook.stems.dev'; // este navegador (todas sus pestañas tienen las mismas pistas)
const RTC = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
const PEER_FRESH = 6 * 60e3; // quien lleva más sin dar señales, se da por ido
const gs = {
  dev: kv.get(STEMS_DEV_KEY) || '', lead: false, groups: new Map(), published: new Map(), beat: 0,
  gets: new Map(), failed: new Map(), gives: new Map(), sync: Promise.resolve(),
};
if (!gs.dev) { gs.dev = uid(); kv.set(STEMS_DEV_KEY, gs.dev).catch(() => {}); }
// Una sola pestaña por navegador dice lo que hay y da (las demás también piden).
if (navigator.locks?.request) {
  navigator.locks.request('chordbook-stems-share', () => { gs.lead = true; resetShare(); publishAcctStems(true); acctAsksIn(); return new Promise(() => {}); }).catch(() => {});
} else gs.lead = true;
function resetShare() {
  for (const w of gs.groups.values()) w.stop();
  gs.groups.clear();
  gs.published.clear();
  syncShare();
}
/** Escucha (y, si toca, publica en) los grupos online en los que estoy, o lo deja todo. */
function syncShare() {
  gs.sync = gs.sync.then(async () => {
    const on = shareStemsOn() && stemsOk && (await fbOn().catch(() => false)) && !!myEmail();
    const want = on ? state.groups.filter((g) => g.shared && myMember(g)) : [];
    const fb = providers.firebase.peers;
    for (const [gid, w] of gs.groups) {
      if (want.some((g) => g.id === gid)) continue;
      w.stop();
      gs.groups.delete(gid);
      if (gs.published.get(gid) && gs.published.get(gid) !== '[]') fb.unpublish(gid, gs.dev).catch(() => {});
      gs.published.delete(gid);
    }
    for (const g of want) {
      if (gs.groups.has(g.id)) continue;
      const w = { peers: [] };
      const stops = [fb.watch(g.id, (list) => { if (list) { w.peers = list; askStems(); } })];
      if (gs.lead) stops.push(fb.watchAsks(g.id, (list) => { if (list) gaveTo(g.id, list); }));
      w.stop = () => stops.forEach((f) => f());
      gs.groups.set(g.id, w);
    }
    publishStems();
  }).catch((e) => plog('pistas grupo', e?.message || e));
  return gs.sync;
}
/** Lo que tengo de cada grupo (sus canciones con pistas aquí); force: aunque no haya cambiado (sigo aquí). */
function publishStems(force = false) {
  if (!gs.lead) return;
  const fb = providers.firebase.peers;
  for (const gid of gs.groups.keys()) {
    const part = partialKeys(), audios = [...new Set(state.songs.filter((s) => s.sharedIn === gid).map(audioOf).filter((a) => a && stemsHere.has(a) && !part.has(a)))].slice(0, 400);
    const key = JSON.stringify(audios), was = gs.published.get(gid);
    if (!audios.length) {
      if (was && was !== '[]') fb.unpublish(gid, gs.dev).catch(() => {});
      gs.published.set(gid, '[]');
      continue;
    }
    if (!force && was === key) continue;
    gs.published.set(gid, key);
    gs.beat = Date.now();
    fb.publish(gid, gs.dev, { label: myLabel() || deviceWhere(device.kind), audios }).catch((e) => { gs.published.delete(gid); plog('pistas grupo', e?.message || e); });
  }
}
// Sigo aquí: cada 4 minutos con la app a la vista.
setInterval(() => { if (!document.hidden && gs.lead && gs.groups.size && Date.now() - gs.beat > 230e3) publishStems(true); }, 30e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && gs.groups.size && Date.now() - gs.beat > 230e3) publishStems(true); });

/** Quién tiene unas pistas, para decirlo: «Ana (iPhone)» o «tu Pixel 7». */
function holderName(h) {
  if (h.by === myEmail()) return `tu ${h.label || 'otro dispositivo'}`;
  const m = findGroup(h.gid)?.members?.find((x) => x.email === h.by);
  return `${m?.name || h.by.split('@')[0]}${h.label ? ` (${h.label})` : ''}`;
}
/** A la canción del reproductor le faltan las pistas y alguien del grupo (con la app abierta) las tiene: se piden. */
function askStems() {
  const a = study.loaded;
  if (!a || !gs.groups.size || !stemsOk || noStemsHere() || stemsHere.has(a) || gs.gets.has(a) || Date.now() - (gs.failed.get(a) || 0) < 3 * 60e3) return;
  const holders = [];
  for (const [gid, w] of gs.groups) {
    for (const p of w.peers) {
      if (p.dev !== gs.dev && Array.isArray(p.audios) && p.audios.includes(a) && Date.now() - p.ms < PEER_FRESH && !holders.some((h) => h.dev === p.dev)) holders.push({ ...p, gid });
    }
  }
  if (holders.length) getStems(a, holders.sort((x, y) => y.ms - x.ms));
}
async function getStems(a, holders) {
  const song = studySong(), title = song && audioOf(song) === a ? song.title : '';
  const st = { pct: 0, who: '' };
  gs.gets.set(a, st);
  try {
    for (const h of holders.slice(0, 3)) {
      st.who = holderName(h);
      st.pct = 0;
      studyStemsBtn();
      try {
        await storeIncoming(a, await stemsFrom(h, a, (pct) => { st.pct = pct; studyStemsBtn(); }));
        toast(`Pistas de «${title || 'la canción'}» de ${st.who}: ya están en este dispositivo.`);
        return;
      } catch (e) { plog('pistas de', st.who, e?.message || e); }
    }
    gs.failed.set(a, Date.now());
  } finally {
    gs.gets.delete(a);
    await refreshStems(); // y el reproductor se pasa a ellas
    studyStemsBtn();
  }
}
/** Hasta que acabe de juntar candidatos (o un rato): así la oferta va entera, sin más mensajes. */
const iceDone = (pc, ms = 2500) => new Promise((res) => {
  if (pc.iceGatheringState === 'complete') return res();
  const t = setTimeout(res, ms);
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
});
/** Los bytes de unas pistas, de quien las tiene (onPct(0–100)). */
async function stemsFrom(h, a, onPct) {
  const fb = providers.firebase.peers, rid = uid();
  let pc = null, stop = null, parts = 0, watchdog = null;
  let settle;
  const result = new Promise((res, rej) => { settle = (e, v) => (e ? rej(e) : res(v)); });
  let last = Date.now();
  const got = { bytes: null, o: 0 };
  try {
    let offer = null;
    if (window.RTCPeerConnection) {
      pc = new RTCPeerConnection(RTC);
      const ch = pc.createDataChannel('stems');
      ch.binaryType = 'arraybuffer';
      ch.onmessage = (e) => {
        last = Date.now();
        if (typeof e.data === 'string') {
          const m = JSON.parse(e.data);
          if (m.bytes) got.bytes = new Uint8Array(m.bytes), got.o = 0;
          else if (m.end) settle(got.bytes && got.o === got.bytes.length ? null : new Error('Llegaron a medias.'), got.bytes);
          return;
        }
        const b = new Uint8Array(e.data);
        if (!got.bytes || got.o + b.length > got.bytes.length) return settle(new Error('Llegan de más.'));
        got.bytes.set(b, got.o);
        got.o += b.length;
        onPct(Math.round((100 * got.o) / got.bytes.length));
      };
      await pc.setLocalDescription(await pc.createOffer());
      await iceDone(pc);
      offer = pc.localDescription.sdp;
    }
    let relay = !offer, reading = false;
    await fb.ask(h.gid, rid, { fromDev: gs.dev, to: h.by, toDev: h.dev, audio: a, offer, relay });
    stop = fb.watchAsk(h.gid, rid, async (d, err) => {
      if (err) return settle(err);
      if (!d) return;
      last = Date.now();
      if (d.error) return settle(new Error(d.error));
      if (d.answer && pc && pc.signalingState === 'have-local-offer') pc.setRemoteDescription({ type: 'answer', sdp: d.answer }).catch(() => {});
      if (d.sent && d.n && !d.parts) onPct(Math.round((50 * d.sent) / d.n));
      if (d.parts && !reading) {
        reading = true;
        parts = d.parts;
        try { settle(null, await fb.getParts(h.gid, rid, d.parts, d.bytes, (i, n) => { last = Date.now(); onPct(50 + Math.round((50 * i) / n)); })); } catch (e) { settle(e); }
      }
    });
    // Si de uno a otro no avanza, por la nube; y si tampoco, se deja.
    watchdog = setInterval(() => {
      const idle = Date.now() - last;
      if (!relay && idle > 12e3) {
        relay = true;
        last = Date.now();
        try { pc?.close(); } catch { /* ya cerrada */ }
        fb.update(h.gid, rid, { relay: true }).catch((e) => settle(e));
      } else if (relay && idle > 30e3 && !reading) settle(new Error('No contesta.'));
    }, 1000);
    return await result;
  } finally {
    clearInterval(watchdog);
    stop?.();
    try { pc?.close(); } catch { /* ya cerrada */ }
    fb.drop(h.gid, rid, parts).catch(() => {});
  }
}
/** Peticiones para este navegador: se dan solas (de uno a otro o, si lo piden, por la nube). */
function gaveTo(gid, list) {
  const ids = new Set(list.map((x) => x.id));
  for (const [rid, g] of gs.gives) if (g.gid === gid && !ids.has(rid)) { g.done = true; setTimeout(() => { try { g.pc?.close(); } catch { /* ya cerrada */ } }, 2000); gs.gives.delete(rid); }
  for (const x of list) if (x.toDev === gs.dev) giveStems(gid, x).catch((e) => plog('pistas para', x.from, e?.message || e));
}
async function giveStems(gid, x) {
  const fb = providers.firebase.peers;
  let g = gs.gives.get(x.id);
  if (!g) {
    // Abandonada (quien la pidió se fue sin borrarla): fuera.
    if (Date.now() - x.ms > 3 * 60e3) return fb.drop(gid, x.id, x.parts || 0).catch(() => {});
    g = { gid, pc: null, relay: false, done: false };
    gs.gives.set(x.id, g);
    g.ready = (async () => {
      g.bytes = await stemsBytes(x.audio).catch(() => null);
      if (!g.bytes) return fb.update(gid, x.id, { error: 'Ya no las tiene.' });
      const song = state.songs.find((s) => s.sharedIn === gid && audioOf(s) === x.audio);
      const m = findGroup(gid)?.members?.find((y) => y.email === x.from);
      toast(`Pasando las pistas de «${song?.title || 'una canción'}» a ${x.from === myEmail() ? 'tu otro dispositivo' : m?.name || x.from.split('@')[0]}…`);
      if (!x.offer || x.relay || !window.RTCPeerConnection) return;
      const pc = g.pc = new RTCPeerConnection(RTC);
      pc.ondatachannel = (e) => {
        const ch = e.channel;
        ch.binaryType = 'arraybuffer';
        ch.onopen = () => pushStems(ch, g).catch(() => {});
      };
      await pc.setRemoteDescription({ type: 'offer', sdp: x.offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await iceDone(pc);
      if (!g.relay && !g.done) await fb.update(gid, x.id, { answer: pc.localDescription.sdp });
    })();
  }
  await g.ready;
  if (x.relay && !g.relay && g.bytes && !g.done) {
    g.relay = true;
    try { g.pc?.close(); } catch { /* ya cerrada */ }
    await fb.sendParts(gid, x.id, g.bytes, (i, n) => (i < n ? fb.update(gid, x.id, { sent: i, n }) : null));
  }
}
/** Los bytes por el canal, en trozos de 16 KB y sin llenarlo de más. */
async function pushStems(ch, g) {
  const b = g.bytes, N = 16384;
  ch.bufferedAmountLowThreshold = 1 << 20;
  ch.send(JSON.stringify({ bytes: b.length }));
  for (let o = 0; o < b.length; o += N) {
    if (g.relay || g.done || ch.readyState !== 'open') return;
    if (ch.bufferedAmount > 4 << 20) {
      await new Promise((r) => { ch.onbufferedamountlow = r; ch.onclose = r; });
      ch.onbufferedamountlow = null;
      if (ch.readyState !== 'open') return;
    }
    ch.send(b.subarray(o, o + N));
  }
  ch.send(JSON.stringify({ end: true }));
}

/** El reproductor tiene lista la canción: si se pidió que sonara, suena. */
function studyReady(a = null) {
  if (!study.wantPlay || !study.ctrl || (a && study.loaded !== a)) return;
  study.wantPlay = false;
  // Con la app en una pestaña de fondo, el reproductor tarda más en tener la canción y el primer
  // «play» se pierde: se insiste un rato, hasta que suene (o se pare a mano). Se apunta antes del
  // play: si el aviso de que suena llega enseguida, lo borra (y no se insiste sobre una pausa).
  const want = study.kick = study.loaded;
  study.ctrl.play();
  plog('play', want);
  for (const ms of [1500, 3500, 7000, 12000]) {
    setTimeout(() => {
      if (study.kick !== want || study.loaded !== want || study.playing) return;
      plog('play otra vez', ms);
      study.ctrl?.play();
    }, ms);
  }
}

/** Pone en el reproductor la canción song (sin enlace: aviso y botón para añadirlo). */
function studyLoad(song) {
  if (study.songId !== song.id) { setActive(null); study.sel = null; }
  if (study.resumeSong && study.resumeSong !== song.id) { study.resumeAt = 0; study.resumeSong = null; }
  study.songId = song.id;
  const a = audioOf(song);
  const src = audioSrc(a);
  document.getElementById('sp-none').hidden = !!a;
  document.getElementById('sp-frame').hidden = !a;
  document.getElementById('sp-edit').hidden = !a;
  document.getElementById('sp-marks').hidden = !a;
  // En el móvil Spotify solo deja oír 30 s aquí (aunque haya sesión): se ofrece abrirla en su app.
  const open = document.getElementById('sp-open');
  open.hidden = src !== 'spotify' || !IS_MOBILE;
  if (src === 'spotify') open.href = spotifyUrl(audioId(a));
  studyTint(src === 'spotify' ? a : null);
  const use = a ? srcFor(a) : src; // lo sintetizado o las pistas separadas, si las hay y se quieren
  document.querySelectorAll('#sp-frame .sp-src').forEach((w) => { w.hidden = w.dataset.src !== use; });
  if (!a) study.marking = false;
  studyMarks();
  if (!a) {
    if (study.playing) study.ctrl?.pause();
    study.wantPlay = false; // sin enlace: la hoja se queda en ella y el reproductor espera
    return;
  }
  if (study.loaded === a && study.src === use) return studyReady();
  const pl = playerFor(use);
  study.src = use;
  if (study.ctrl && study.ctrl !== pl && study.playing) study.ctrl.pause(); // la otra fuente se calla
  study.ctrl = pl;
  study.loaded = a;
  synLoad(a);
  study.playing = false;
  study.pos = 0;
  study.top = 0;
  study.ended = false;
  // Un rato después de cambiar de canción aún pueden llegar avisos de la anterior (parada al
  // final): no son de esta, y tomarlos por su final haría saltar varias canciones seguidas.
  study.fresh = performance.now() + 3000;
  study.kick = null;
  study.heard = 0;
  study.dur = durs.get(a) || 0; // si ya ha sonado antes, se sabe cuánto dura
  plog('carga', a);
  pl.load(audioId(a));
  studyLogin();
  studyStemsBtn();
  pullStems();
  askStems();
  acctStemsWant();
  savePlayer(true);
}

/** Tiñe el reproductor del color de la portada (como el widget de Spotify); sin Spotify, sin tinte. */
function studyTint(a) {
  const aid = document.getElementById('aid');
  if (!aid) return;
  study.tintFor = a;
  const root = document.documentElement;
  const set = (t) => {
    if (study.tintFor !== a) return;
    aid.classList.toggle('tinted', !!t);
    // Con color: la barra de abajo se tiñe como él, el acento es su complementario y el fondo de las
    // listas usa los dos.
    root.classList.toggle('song-tinted', !!t);
    // El mezclador también se tiñe (su acento, el de la canción)
    const tc = t ? songColors(t) : null;
    mixer.tint = tc ? { light: { acc: tc.light.acc, ink: tc.light.ink }, dark: { acc: tc.dark.acc, ink: tc.dark.ink } } : null;
    mixerTint();
    if (!t) return;
    const c = tc;
    for (const th of ['dark', 'light']) {
      // El tinte (en el claro, aclarado) para el reproductor y la barra de pestañas.
      root.style.setProperty(`--song-tint-${th}`, c[th].tint);
      root.style.setProperty(`--song-acc-${th}`, c[th].acc);
      root.style.setProperty(`--song-glow-${th}`, c[th].glow);
      root.style.setProperty(`--song-comp-${th}`, c[th].comp);
      root.style.setProperty(`--song-ink-${th}`, c[th].ink);
    }
  };
  if (!a) return set(null);
  spotifyTint(audioId(a), { kv }).then(set);
}

/** Lo que dura cada audio que ya ha sonado (para la barra de progreso antes del primer aviso). */
const durs = new Map();

/** Estado que manda el iframe: al acabar la canción, pasa a la siguiente si se ha pedido. */
function studyUpdate(d) {
  if (study.fresh) {
    if (Number.isFinite(d.position) && d.position >= 3000 && performance.now() < study.fresh) return;
    study.fresh = 0;
  }
  if (document.hidden || !study.heard || !d.isPaused !== study.playing) plog('aviso', d.isPaused ? 'parado' : d.isBuffering ? 'cargando' : 'suena', Math.round((d.position || 0) / 1000), '/', Math.round((d.duration || 0) / 1000));
  study.heard = performance.now();
  if (Number.isFinite(d.duration) && d.duration > 0 && study.loaded) durs.set(study.loaded, d.duration);
  const wasPlaying = study.playing;
  const before = studyNow() * 1000; // por dónde iba justo antes de este aviso
  study.playing = !d.isPaused && !d.isBuffering ? true : d.isBuffering ? study.playing : false;
  if (Number.isFinite(d.duration) && d.duration > 0) {
    study.dur = d.duration;
    // Sin sesión, Spotify da una muestra de 30 s; con más, hay sesión y el aviso sobra.
    if (audioSrc(study.loaded) === 'spotify' && (d.duration > 31000) !== spotifyFull()) {
      kv.set(SP_FULL_KEY, d.duration > 31000 ? '1' : '0').catch(() => {});
      studyLogin();
    }
  }
  if (study.playing) study.kick = null;
  if (Number.isFinite(d.position)) { study.pos = d.position; study.at = performance.now(); }
  study.top = Math.max(study.top || 0, before, study.pos); // hasta dónde ha llegado
  // Lo guardado: al empezar a sonar, sigue desde ahí.
  if (study.playing && study.resumeAt && study.resumeSong === study.songId) {
    const t = study.resumeAt;
    study.resumeAt = 0;
    study.resumeSong = null;
    if (Math.abs(study.pos / 1000 - t) > 2) {
      study.fresh = 0;
      study.ctrl.seek(t);
      study.pos = t * 1000;
      study.at = performance.now();
    }
  }
  if (wasPlaying && !study.playing) savePlayer(true);
  const dur = study.dur;
  if (study.playing && dur && study.pos < dur - 3000) study.ended = false;
  // La orden de fin: Spotify se para al final, o se para y vuelve al principio justo cuando
  // acababa. (YouTube avisa aparte.) Nada más: ni por tiempo ni por suposiciones.
  if (dur && d.isPaused && (study.pos >= dur - 1500 || (wasPlaying && study.pos === 0 && before >= dur - 4000))) return studyEnded();
  // Separando toda la lista: si ya llegó al final y vuelve al principio (parada o sonando otra
  // vez, según le dé a Spotify), también ha acabado.
  if (mixBatch.on && dur && !study.ended && study.top >= dur - 4000 && study.pos < 3000 && !d.isBuffering) return studyEnded();
  studyHead();
}

/** La canción ha acabado: en un bolo o cancionero, pasa a la siguiente (si «Seguir» está puesto). */
function studyEnded() {
  if (study.ended) return;
  study.ended = true;
  plog('acabada', study.loaded, studyAuto() ? '→ siguiente' : '');
  if (study.playing) study.ctrl?.pause(); // que no siga con otra cosa
  study.playing = false;
  setActive(null);
  // Separando toda la lista: la siguiente la pide la ventana del mezclador
  if (mixBatch.on) { studyHead(); mixer.chan?.postMessage({ type: 'batchEnd', id: study.songId }); return; }
  if (studyAuto()) studyStep(1, true);
  else studyHead();
}

/** Anterior / siguiente del reproductor: la hoja va a esa canción y, si sonaba, suena la nueva. */
function studyStep(d, play = study.playing) {
  const v = study.view;
  if (!v) return;
  let i = studyIndex();
  if (i < 0) i = v.index;
  const j = i + d; // la siguiente de la lista, tenga o no enlace
  const song = v.queue[j];
  if (!song) return studyHead();
  study.force = song.id;
  study.wantPlay = play && !!audioOf(song);
  v.goTo(j);
  studySync(v, true);
}

/** La línea de progreso bajo la cabecera (sobre todo para el reproductor plegado). */
function studyProg() {
  const el = document.querySelector('#sp-prog i');
  if (!el) return;
  const rt = remoteTarget(); // suena en otro: por dónde va allí
  const r = rt ? (rt.dur ? estPos(rt) / rt.dur : 0) : study.dur ? (studyNow() * 1000) / study.dur : 0;
  el.style.transform = `scaleX(${Math.min(1, r)})`;
}

/** Lo que muestra la cabecera del reproductor. */
function studyHead() {
  const v = study.view;
  const t = document.getElementById('sp-t');
  if (!v || !t) return;
  const i = studyIndex();
  const song = v.queue[i];
  t.textContent = song?.title || '';
  mixerSong(song);
  const shown = v.queue[v.index];
  const resume = study.resumeAt && study.resumeSong === study.songId ? ` · sigue en ${formatDuration(Math.round(study.resumeAt))}` : '';
  document.getElementById('sp-s').textContent = (v.queue.length > 1
    ? `${i + 1}/${v.queue.length}${!v.list && shown && shown.id !== study.songId ? ` · en pantalla: ${shown.title}` : ''}`
    : (song?.artist || '')) + resume;
  const head = document.querySelector('#study .sp-head');
  head.querySelector('[data-sp=prev]').disabled = i <= 0;
  head.querySelector('[data-sp=next]').disabled = i < 0 || i >= v.queue.length - 1;
  document.querySelector('#study [data-sp=auto]').setAttribute('aria-pressed', String(studyAuto()));
  // Plegado: solo la cabecera (el reproductor sigue ahí, sin verse, y la música no se corta).
  // YouTube tiene que verse para sonar: con un vídeo se despliega solo y, al volver a una canción
  // de Spotify, se vuelve a plegar si estaba plegado.
  const yt = audioSrc(audioOf(song)) === 'youtube';
  const min = !!state.settings.studyMin && !yt;
  document.getElementById('study').classList.toggle('min', min);
  const mn = document.getElementById('sp-min');
  mn.hidden = yt;
  mn.setAttribute('aria-pressed', String(min));
  mn.setAttribute('aria-label', min ? 'Desplegar el reproductor' : 'Plegar el reproductor');
  mn.title = min ? 'Desplegar el reproductor' : 'Plegar el reproductor (sigue sonando)';
  const ab = document.getElementById('sp-aid');
  ab.hidden = !study.aid || !aidWide();
  ab.setAttribute('aria-pressed', String(aidOn()));
  const vol = document.getElementById('sp-vol');
  vol.hidden = !study.ctrl?.hasVolume?.() || !audioOf(song);
  if (!vol.hidden) vol.querySelector('input').value = studyVolume();
  studyProg();
  const pb = document.getElementById('sp-play');
  pb.disabled = !audioOf(song);
  if (pb.dataset.on !== String(study.playing)) {
    pb.dataset.on = String(study.playing);
    pb.innerHTML = study.playing ? ICON.pause : ICON.play;
    pb.setAttribute('aria-label', study.playing ? 'Pausa' : 'Reproducir');
  }
  remotePublish();
  remoteDraw();
  const n = song ? groupSections(song.lines).length : 0;
  const m = song ? Object.keys(syncOf(song) || {}).length : 0;
  const mb = document.getElementById('sp-marks');
  mb.firstElementChild.textContent = m ? `Secciones ${Math.min(m, n)}/${n}` : 'Secciones';
  mb.setAttribute('aria-pressed', String(study.marking));
  // Manejando otro dispositivo: la cabecera es la suya (su canción, su estado y sus botones).
  const rt = remoteTarget();
  document.getElementById('study').classList.toggle('remote', !!rt);
  if (!rt) return;
  const on = rt.st === 'playing';
  const known = Number.isInteger(rt.i) && rt.i >= 0 && Number(rt.n) > 0;
  t.textContent = rt.title || 'Canción';
  document.getElementById('sp-s').textContent = `${known && rt.n > 1 ? `${rt.i + 1}/${rt.n} · ` : ''}${on ? 'Sonando' : 'En pausa'} en ${deviceLabel(rt)}`;
  head.querySelector('[data-sp=prev]').disabled = known && rt.i <= 0;
  head.querySelector('[data-sp=next]').disabled = known && rt.i >= rt.n - 1;
  pb.disabled = false;
  if (pb.dataset.on !== `r${on}`) {
    pb.dataset.on = `r${on}`;
    pb.innerHTML = on ? ICON.pause : ICON.play;
  }
  pb.setAttribute('aria-label', `${on ? 'Pausa' : 'Seguir'} en ${deviceLabel(rt)}`);
}

/**
 * La vista dice qué canción está en pantalla. Mientras suena una, no se cambia (se puede ir
 * leyendo otra); parado, el reproductor sigue a la hoja.
 */
function studySync(view, now = false) {
  study.view = view;
  if (study.restore === undefined) {
    // La primera vez tras abrir la app: el reproductor vuelve a la canción que tenía y sigue por
    // donde iba. En una lista (bolo, cancionero) la elige; con una hoja delante, solo si es la que
    // se está leyendo: nunca mueve la hoja a otra (en el modo continuo saltaba decenas de canciones).
    const r = loadSavedPlayer();
    study.restore = null;
    const i = r ? (view.list ? view.queue.findIndex((s) => s.id === r.song) : view.queue[view.index]?.id === r.song ? view.index : -1) : -1;
    const song = view.queue[i];
    if (song && audioOf(song) === r.audio) {
      study.resumeAt = r.pos > 3 ? r.pos : 0;
      study.resumeSong = song.id;
      if (i !== view.index) {
        study.force = song.id;
        view.goTo(i);
        now = true;
      }
    }
  }
  const want = study.force ? view.queue.find((s) => s.id === study.force) : null;
  if (want && (now || view.queue[view.index]?.id === want.id)) { study.force = null; studyLoad(want); }
  else if (!want && !study.playing && !study.wantPlay && view.queue[view.index]) studyLoad(view.queue[view.index]);
  studyHead();
}

/** Redibuja el panel de la vista actual (lo pone mountAid o mountListPlayer). */
let studyRefresh = null;
/** «Escuchar»: el reproductor sin el modo estudio (también en el móvil y en las listas). */
const listenOn = () => !!state.settings.listen;
/** El panel está abierto: con «Escuchar» o, en las canciones (neck) y en pantalla ancha, con el modo estudio. */
const panelOpen = (neck = false) => listenOn() || (neck && aidOn() && aidWide());
const listenBtn = (neck = false) => `<button class="icon-btn" data-act="listen"${neck ? ' data-neck="1"' : ''} aria-pressed="${panelOpen(neck)}" aria-label="Escuchar (Spotify o YouTube)" title="Escuchar">${ICON.headphones}</button>`;
const syncPanelBtns = () => {
  document.querySelectorAll('[data-act=listen]').forEach((x) => x.setAttribute('aria-pressed', String(panelOpen(!!x.dataset.neck))));
  document.querySelectorAll('[data-sp=aid]').forEach((x) => x.setAttribute('aria-pressed', String(aidOn())));
};
/** Los auriculares abren el reproductor o, si el panel está abierto, lo cierran (también el mástil). */
function toggleListen(neck = false) {
  acctTouch();
  const open = panelOpen(neck);
  state.settings.listen = !open;
  if (open) state.settings.aid = '';
  persistLocal();
  syncPanelBtns();
}
/**
 * Muestra u oculta el panel: a la derecha en pantalla ancha, abajo en la estrecha (solo el
 * reproductor). Devuelve si se ve.
 */
function studyShow(panel, on, float = false) {
  const wide = aidWide();
  document.body.classList.toggle('aid-on', on && wide && !float);
  document.body.classList.toggle('study-float', on && wide && float);
  document.body.classList.toggle('study-dock', on && !wide);
  panel.hidden = !on;
  if (float) panel.querySelector('.aid-main').hidden = true;
  if (!on) { studyStop(); studyTint(null); }
  remotePublish();
  remoteDraw();
  return on;
}

/*
 * El reproductor es aparte de las pantallas: al salir de la lista (o de sus canciones) sigue
 * sonando, suelto (abajo a la derecha en el ordenador, abajo en el móvil), con su lista, y se
 * recuerda al volver a abrir la app. Solo lo cierra su ✕ o abrir otra lista (un bolo o un
 * cancionero distinto). Una canción suelta abierta mientras suena no lo cambia.
 */
const seqKey = (seq) => (seq && seq.kind !== 'song' && seq.container?.id ? `${seq.kind}:${seq.container.id}` : null);
function seqOfKey(key) {
  const [kind, id] = String(key || '').split(/:(.*)/);
  if (kind === 'gig') { const g = findGig(id); return g ? gigSeq(g) : null; }
  if (kind === 'book') { const b = findBook(id); return b ? bookSeq(b) : null; }
  return null;
}
/** El reproductor sin pantalla: pasa de canción él solo, dentro de su lista. */
function looseView(queue, index, src, over) {
  const v = { queue, index, list: true, loose: true, src, over, goTo: (i) => { v.index = i; } };
  return v;
}
/** Suelta el reproductor de la pantalla que se va (si está abierto y tiene algo). */
function studyLoose() {
  const v = study.view;
  if (!v || v.loose) return v;
  const seq = seqOfKey(v.src);
  const steps = seq?.steps;
  const i = studyIndex();
  study.view = steps
    ? looseView(steps.map((st) => st.song), Math.max(0, steps.findIndex((st) => st.song.id === study.songId)), v.src, (k) => steps[k]?.entry?.sections)
    : looseView(v.queue, Math.max(0, i), v.src, v.over);
  studyRefresh = null;
  plog('suelto', v.src || '(canción)');
  return study.view;
}
/**
 * Una pantalla con reproductor quiere usarlo con su lista (view.src): si es la misma o el
 * reproductor no suena, lo toma; otra lista lo cambia (lo de antes para); una canción suelta
 * no le quita su lista. Devuelve si lo ha tomado.
 */
function studyAttach(view) {
  const cur = study.view;
  const busy = study.playing || study.wantPlay;
  // Una canción suelta no le quita la lista (suene o no); sin lista, el reproductor sigue a la hoja si no suena.
  if (cur && !view.src && (cur.src || busy) && study.songId) { studyLoose(); studyHead(); return false; }
  if (cur && busy && view.src !== cur.src) {
    plog('otra lista', view.src);
    study.ctrl?.pause();
    study.playing = false;
    study.wantPlay = false;
    study.kick = null;
    study.force = null;
  }
  studySync(view);
  return true;
}
/** Al quedarse sin pantallas con reproductor: suelto si está abierto; si no, se esconde. */
function studyAfterViews(panel) {
  if (study.mounted) return;
  if (listenOn() && studyLoose()) { studyShow(panel, true, true); studyHead(); acctAdopt(); return; }
  studyShow(panel, false);
  acctAdopt();
}
/** Al abrir la app: si el reproductor estaba abierto con una lista, vuelve, suelto. */
function studyBoot() {
  if (study.mounted || !listenOn()) return;
  studyOpenLoose(loadSavedPlayer());
}
/** Abre el reproductor suelto con la lista de r (lo guardado), en su canción y por donde iba. */
function studyOpenLoose(r) {
  const seq = seqOfKey(r?.src);
  if (!seq?.steps.length) return;
  study.restore = undefined;
  const panel = studyPanel();
  studyShow(panel, true, true);
  const v = looseView(seq.steps.map((st) => st.song), 0, r.src, (k) => seq.steps[k]?.entry?.sections);
  studySync(v);
}

/** Fuera del modo estudio: se para y se esconde. */
function studyStop() {
  if (study.playing) study.ctrl?.pause();
  study.active = null;
  study.marking = false;
  study.wantPlay = false;
  study.kick = null;
  study.force = null;
  study.view = null;
}

/** Marcar secciones: con la canción sonando, «Marcar» guarda dónde empieza la sección elegida y pasa a la siguiente. */
function studyMarks() {
  const box = document.getElementById('sp-box');
  if (!box) return;
  const song = studySong();
  box.hidden = !study.marking || !audioOf(song);
  if (box.hidden) return;
  const at = syncOf(song) || {};
  const groups = groupSections(song.lines);
  if (!groups.some((g) => secKey(g) === study.sel)) study.sel = secKey(groups.find((g) => !Number.isFinite(at[secKey(g)])) || groups[0] || {});
  const selG = groups.find((g) => secKey(g) === study.sel);
  box.innerHTML = `
    <p class="muted small">Pon la canción y toca «Marcar» justo cuando empiece cada sección. Luego se afina con − y +.</p>
    <div class="spm-list">${groups.map((g) => {
      const k = secKey(g);
      const t = at[k];
      const has = Number.isFinite(t);
      return `<div class="spm-row${k === study.sel ? ' sel' : ''}${study.active?.key === k && study.active.song === song.id ? ' now' : ''}" data-k="${esc(k)}">
        <button class="spm-name" data-sp="msel">${esc(secLabel(g))}</button>
        <span class="spm-t">${has ? fmtMark(t) : '—'}</span>
        <button class="icon-btn sm" data-sp="mseek" aria-label="Escuchar desde aquí"${has ? '' : ' disabled'}>${ICON.play}</button>
        <button class="icon-btn sm txt" data-sp="mnudge" data-d="-0.5" aria-label="Medio segundo antes"${has ? '' : ' disabled'}>−</button>
        <button class="icon-btn sm txt" data-sp="mnudge" data-d="0.5" aria-label="Medio segundo después"${has ? '' : ' disabled'}>+</button>
        <button class="icon-btn sm" data-sp="mdel" aria-label="Quitar la marca"${has ? '' : ' disabled'}>${ICON.close}</button>
      </div>`;
    }).join('')}</div>
    ${selG ? `<button class="btn primary sp-mark" data-sp="mark">Marcar «${esc(secLabel(selG))}»</button>` : '<p class="muted small">La canción no tiene secciones.</p>'}`;
}
function setMark(song, key, t) {
  const at = { ...(syncOf(song) || {}) };
  if (t == null) delete at[key];
  else at[key] = Math.max(0, Math.round(t * 10) / 10);
  if (Object.keys(at).length) song.sync = { track: audioOf(song), at };
  else delete song.sync;
  save(song);
}

const AUDIO_BAD = 'Ese enlace no es de una canción de Spotify ni de un vídeo de YouTube';
/** Pone (o quita, con '') el audio de la canción. */
function setAudio(song, a) {
  delete song.spotify; // el campo de antes
  if (a) song.audio = a;
  else delete song.audio;
}
async function studyLinkDialog(song) {
  const r = await formDialog({
    title: `Audio de «${song.title}»`,
    fields: [{ name: 'link', label: 'Enlace de Spotify (Compartir → Copiar enlace) o, si no está, de YouTube', value: audioUrl(audioOf(song)), placeholder: 'https://open.spotify.com/track/…' }],
  });
  if (!r) return false;
  const a = r.link ? parseAudio(r.link) : null;
  if (r.link && !a) { toast(AUDIO_BAD); return false; }
  setAudio(song, a);
  save(song);
  return true;
}

async function studyClick(e) {
  const b = e.target.closest('[data-sp]');
  if (!b) return;
  // Con ratón o dedo (detail > 0), el botón no se queda con el foco: si no, Chrome a veces deja
  // el anillo de foco puesto (al cambiar el reproductor por dentro) hasta el siguiente clic.
  if (e.detail > 0 && b.matches('button')) b.blur();
  // Manejando otro dispositivo: play, anterior y siguiente son para él.
  const rt = ['toggle', 'prev', 'next'].includes(b.dataset.sp) ? remoteTarget() : null;
  if (rt) {
    remoteSend(rt, b.dataset.sp === 'toggle' ? (rt.st === 'playing' ? 'pause' : 'play') : b.dataset.sp);
    studyHead();
    return;
  }
  // Tocado a mano aquí: lo que cambie es de este dispositivo (toma el reproductor de la cuenta).
  if (['toggle', 'prev', 'next', 'close', 'mseek'].includes(b.dataset.sp)) acctTouch();
  if (['toggle', 'prev', 'next', 'close'].includes(b.dataset.sp)) batchOff(true); // la lista del mezclador se para
  switch (b.dataset.sp) {
    case 'solo': setSolo(!soloOn()); break;
    case 'toggle':
      study.kick = null;
      if (study.playing) studyPause('a mano');
      else study.ctrl?.toggle();
      break;
    case 'aid': study.aid?.(); break;
    case 'mixer': openMixer(); break;
    case 'car': car.open('manual'); break;
    case 'stems': kv.set(USE_STEMS_KEY, useStems() ? '0' : '1').catch(() => {}); if (useSynth()) kv.set(USE_SYNTH_KEY, '0').catch(() => {}); studyResrc(); acctStemsWant(); break;
    case 'synth': kv.set(USE_SYNTH_KEY, useSynth() ? '0' : '1').catch(() => {}); synAudio(); studyResrc(); break;
    case 'send': b.closest('details').open = false; remoteSendHere(b.dataset.dev); break;
    case 'open': if (study.playing) study.ctrl?.pause(); break; // suena en la app de Spotify
    case 'prev': studyStep(-1); break;
    case 'next': studyStep(1); break;
    case 'auto': state.settings.studyAuto = !studyAuto(); persistLocal(); studyHead(); break;
    case 'min': state.settings.studyMin = !state.settings.studyMin; persistLocal(); studyHead(); break;
    case 'marks': study.marking = !study.marking; studyMarks(); studyHead(); break;
    case 'msel': study.sel = b.closest('.spm-row').dataset.k; studyMarks(); break;
    case 'mark': case 'mseek': case 'mnudge': case 'mdel': {
      const song = studySong();
      if (!audioOf(song)) break;
      const k = b.dataset.sp === 'mark' ? study.sel : b.closest('.spm-row').dataset.k;
      const t = syncOf(song)?.[k];
      if (b.dataset.sp === 'mark') {
        setMark(song, k, studyNow());
        // La siguiente por orden pasa a ser la elegida.
        const keys = groupSections(song.lines).map(secKey);
        study.sel = keys[keys.indexOf(k) + 1] ?? k;
      } else if (b.dataset.sp === 'mseek') {
        if (!study.ctrl) break;
        study.ctrl.seek(t);
        study.pos = t * 1000;
        study.at = performance.now();
        if (!study.playing) study.ctrl.play();
      } else if (b.dataset.sp === 'mnudge') setMark(song, k, t + Number(b.dataset.d));
      else setMark(song, k, null);
      study.active = null; // que se vuelva a calcular con las marcas nuevas
      studyMarks();
      studyHead();
      study.onSection?.();
      break;
    }
    case 'link': {
      const song = study.view?.queue.find((s) => s.id === study.songId);
      if (song && await studyLinkDialog(song) && study.view) { studyLoad(song); studyHead(); }
      break;
    }
    case 'close':
      // Cierra el reproductor y el mástil (también en los otros dispositivos).
      sharePlayer({ open: false });
      if (acctLive() && remote.acct !== undefined && !remoteTarget() && study.songId) acctPut({ ...remoteState(), st: 'paused', open: false });
      state.settings.listen = false;
      state.settings.aid = '';
      persistLocal();
      syncPanelBtns();
      if (study.mounted && studyRefresh) studyRefresh();
      else studyShow(studyPanel(), false);
      break;
  }
}

/** Para (a mano o por orden de otro dispositivo): la posición se congela ya, sin esperar al aviso del reproductor. */
function studyPause(why) {
  study.kick = null;
  study.wantPlay = false;
  if (!study.playing) return;
  study.pos = studyNow() * 1000;
  study.at = performance.now();
  study.playing = false;
  plog('parada', why);
  study.ctrl?.pause();
  savePlayer(true);
  studyHead();
}

// ---------- Mando a distancia: el reproductor de mis otros dispositivos (ver remote.js) ----------
// Con la nube de ChordBook en Google, cada pestaña con algo en el reproductor dice qué tiene y si
// suena; desde las demás de la cuenta se puede parar, seguir, pasar de canción o «Escuchar aquí».
const device = (() => {
  let id = null;
  try {
    id = sessionStorage.getItem('chordbook.device');
    if (!id) sessionStorage.setItem('chordbook.device', (id = uid()));
  } catch { id = uid(); }
  const mq = (q) => !!window.matchMedia?.(q).matches;
  return {
    id,
    model: '', // el modelo, si el navegador lo dice (Chrome en Android: «Pixel 7»)
    ...deviceInfo({
      ua: navigator.userAgent, mobile: IS_MOBILE, touch: navigator.maxTouchPoints || 0, platform: navigator.platform || '',
      coarse: mq('(any-pointer: coarse)'), fine: mq('(any-pointer: fine)'), screenMin: Math.min(screen.width, screen.height),
    }),
  };
})();
/** El nombre de este dispositivo (se pone en Ajustes y vale para todas sus pestañas); sin él, el modelo. */
const DEVICE_NAME_KEY = 'chordbook.deviceName';
const myLabel = () => cleanLabel(kv.get(DEVICE_NAME_KEY)) || device.model;
navigator.userAgentData?.getHighEntropyValues?.(['model']).then((v) => {
  device.model = cleanLabel(v?.model);
  if (device.model) remotePublish();
}).catch(() => {});
// Un solo reproductor por cuenta (ver remote.js): todos ven lo mismo y manda el último que lo
// tocó. Con «Por libre» (en el reproductor, solo en este dispositivo y sin subir nada), este va a
// su aire hasta que se vuelva a conectar.
const remote = {
  devices: [], stop: null, seen: null, sending: null, beatAt: 0,
  acct: undefined, // el reproductor de la cuenta (undefined: aún no se sabe; null: no hay)
  last: undefined, sentAt: 0, w: 0, // lo último que subió este
  mine: 0, // cuándo se tocó el reproductor aquí a mano (lo siguiente que cambie, se sube)
};
const SOLO_KEY = 'chordbook.player.solo';
const soloOn = () => kv.get(SOLO_KEY) === '1';
const remoteLive = () => cloud.provider?.id === 'firebase' && providers.firebase.configured && providers.firebase.isConnected();
const acctLive = () => remoteLive() && !soloOn() && !mixBatch.on;
/** Se ha tocado el reproductor aquí: lo que cambie ahora es de este dispositivo (toma el control). */
const acctTouch = () => { remote.mine = Date.now(); };
/** Lo que tiene el reproductor de aquí (sin nada: solo que está). */
function remoteState() {
  const song = study.view && study.songId && study.loaded ? findSong(study.songId) || studySong() : null;
  if (!song) return { st: 'idle', name: device.name, kind: device.kind, label: myLabel() };
  return {
    st: study.playing || study.wantPlay ? 'playing' : 'paused', song: song.id, title: song.title || '', artist: song.artist || '',
    audio: study.loaded, src: study.view.src || null, pos: Math.round(studyNow() * 10) / 10, dur: Math.round(study.dur / 1000),
    i: studyIndex(), n: study.view.queue.length,
    name: device.name, kind: device.kind, label: myLabel(),
  };
}
/** Sube el reproductor de la cuenta si aquí ha cambiado algo y este manda. No cuesta nada llamarla a menudo. */
function remotePublish(force = false) {
  mixerPos(); // de paso (se llama al cambiar algo y cada 2 s)
  if (!remoteLive()) return;
  const fb = providers.firebase;
  const now = Date.now();
  // Que este está (para poder mandarle lo de otro: «Seguir en…»)
  if (force || now - remote.beatAt > BEAT) {
    remote.beatAt = now;
    fb.live.set(device.id, { st: 'here', name: device.name, kind: device.kind, label: myLabel(), at: now }).catch(() => { remote.beatAt = 0; });
  }
  // Primero se sabe qué había; luego, si toca, se sube lo de aquí.
  if (!acctLive() || remote.acct === undefined) return;
  const s = remoteState();
  if (s.st === 'idle') return;
  const mine = now - remote.mine < 10000;
  const other = !!remote.acct && remote.acct.dev !== device.id;
  // De otro dispositivo: solo se le quita si aquí suena o (si allí no suena) se ha tocado a mano.
  if (other && s.st !== 'playing' && (!mine || elsewhere(remote.acct, device.id))) return;
  // Parado y sin tocarlo: leer otra canción (el reproductor sigue a la hoja) no cambia la de todos.
  if (!mine && s.st !== 'playing' && remote.last && (s.song !== remote.last.song || (s.src || null) !== (remote.last.src || null))) return;
  const moved = other || liveChanged(remote.last, s, now) || remote.last?.open !== listenOn();
  if (!force && !moved && now - remote.sentAt < BEAT) return;
  remote.mine = 0;
  acctPut({ ...s, open: listenOn() });
}
function acctPut(s) {
  const now = Date.now();
  remote.last = { ...s, dev: device.id, at: now, w: `${device.id}:${++remote.w}` };
  remote.sentAt = now;
  remote.acct = { ...remote.last, id: device.id };
  providers.firebase.live.setPlayer(remote.last).catch(() => { remote.last = undefined; });
}
/** Llega el reproductor de la cuenta (lo ha cambiado otro dispositivo, o es lo primero al abrir). */
function acctIn(doc) {
  const first = remote.acct === undefined;
  // Lo mío, de vuelta (también lo de antes de lo último que subí, si llega tarde): manda lo de aquí.
  if (typeof doc?.w === 'string' && doc.w.startsWith(`${device.id}:`)) {
    remote.acct = remote.last ? { ...remote.last, id: device.id } : { ...doc, id: doc.dev };
    return remoteRefresh();
  }
  remote.acct = doc ? { ...doc, id: doc.dev } : null;
  const busy = study.playing || study.wantPlay;
  if (!doc || (first && busy)) {
    // No había nada (lo primero que se haga aquí lo sube) o aquí ya suena (al volver a conectarse): manda este.
    if (first && busy) { acctTouch(); setTimeout(() => remotePublish(true)); }
    return remoteRefresh();
  }
  plog('cuenta', doc.st, doc.song, Math.round(estPos(doc)), 'en', deviceLabel(doc));
  if (busy && doc.dev !== device.id) {
    // Otro ha tomado el control: aquí se calla (allí sigue).
    studyPause(`sigue en ${deviceLabel(doc)}`);
    toast(doc.st === 'playing' ? `Sigue sonando en ${deviceLabel(doc)}` : `Parado desde ${deviceLabel(doc)}`);
  }
  // Lo mismo aquí, sin sonar: la lista, la canción y por dónde va (y abierto o cerrado).
  acctAdopt();
  // Al abrir (o volver a conectarse): si no suena en otro sitio, el control pasa a este, con lo
  // mismo que había (lo de aquí ya es eso).
  if (first && !elsewhere(doc, device.id)) {
    const { id, w, dev, at, ...rest } = remote.acct;
    acctPut({ ...rest, pos: estPos(doc), st: 'paused', name: device.name, kind: device.kind, label: myLabel() });
  }
  remoteRefresh();
}
/**
 * Aquí, sin sonar, lo de la cuenta: la lista, la canción y por dónde va (y abierto o cerrado). En
 * una pantalla con su hoja (una canción, el modo continuo), el reproductor parado sigue a lo que se
 * lee y no la mueve: al salir de ella, vuelve a lo de la cuenta.
 */
function acctAdopt() {
  const d = remote.acct;
  if (!acctLive() || !d?.song || study.playing || study.wantPlay) return;
  const same = study.songId === d.song && (study.view?.src || null) === (d.src || null) && listenOn() === (d.open !== false);
  if (same && !study.mounted) {
    // Ya está: solo por dónde va (para el play)
    const pos = estPos(d);
    if (Math.abs(pos - studyNow()) > 2) { study.resumeAt = pos > 3 ? pos : 0; study.resumeSong = d.song; studyHead(); }
    return;
  }
  adoptPlayer({ song: d.song, audio: d.audio, pos: estPos(d), src: d.src || null, open: d.open !== false, at: Date.now() });
}
/** Escucha el reproductor de la cuenta, mis dispositivos y las órdenes para este (o deja de hacerlo). */
function watchRemote() {
  const on = cloud.provider?.id === 'firebase' && providers.firebase.configured;
  if (on && !remote.stop) {
    const fb = providers.firebase;
    const a = fb.live.watch((list) => { remote.devices = list; remoteRefresh(); });
    const b = fb.live.watchCmd(device.id, remoteCmd);
    const c = soloOn() || mixBatch.on ? null : fb.live.watchPlayer(acctIn);
    remote.stop = () => { a(); b(); c?.(); };
  } else if (!on && remote.stop) {
    remote.stop();
    remote.stop = null;
    remote.devices = [];
    remote.acct = undefined;
    remoteDraw();
  }
}
/** Vuelve a empezar con el reproductor de la cuenta (o deja de seguirlo): primero, qué hay. */
function acctReset() {
  remote.stop?.();
  remote.stop = null;
  remote.acct = undefined;
  remote.last = undefined;
  watchRemote();
}
/** «Por libre» / «Conectado»: este dispositivo deja de seguir al reproductor de la cuenta (o vuelve). */
function setSolo(on) {
  kv.set(SOLO_KEY, on ? '1' : '0').catch(() => {});
  acctReset();
  toast(on ? 'Por libre: este dispositivo va a su aire (los demás siguen igual)' : 'Conectado: el mismo reproductor que en tus otros dispositivos');
  studyHead();
}
/** Ajustes: el nombre con el que los demás dispositivos de la cuenta ven a este (vacío: el de antes). */
async function renameDevice() {
  const r = await formDialog({
    title: 'Nombre de este dispositivo',
    fields: [{ name: 'label', label: 'Con este nombre lo ves desde tus otros dispositivos (mando a distancia)', value: cleanLabel(kv.get(DEVICE_NAME_KEY)) || device.model, placeholder: { phone: 'Mi móvil', tablet: 'Mi tableta' }[device.kind] || 'Ordenador de casa' }],
  });
  if (!r) return;
  await kv.set(DEVICE_NAME_KEY, cleanLabel(r.label)).catch(() => {});
  remotePublish(true);
}
/** Si suena en otro dispositivo, ese (los botones de aquí lo manejan allí); si no, null. */
function remoteTarget() {
  return acctLive() ? elsewhere(remote.acct, device.id) : null;
}
/** Ha cambiado algo de los otros: la cabecera del reproductor (si está) y la franja. */
function remoteRefresh() {
  if (study.view) studyHead();
  else remoteDraw();
}
/** Llega una orden de otro de mis dispositivos. */
function remoteCmd(cmd) {
  const due = cmdDue(cmd, device.id, remote.seen);
  if (cmd?.id) remote.seen = cmd.id;
  if (!due) return;
  acctTouch(); // lo que cambie por la orden es de este (donde suena)
  plog('orden', cmd.op, 'desde', cmd.name || '?');
  if (cmd.op === 'pause') {
    studyPause(`desde ${cmd.name}`);
    if (cmd.handoff) toast(`Sigue sonando en ${deviceLabel(cmd)}`);
  } else if (cmd.op === 'take') {
    // Otro dispositivo me manda lo suyo: sigue aquí por donde iba.
    toast(`Sigue aquí, desde ${deviceLabel(cmd)}`);
    remoteHere({ id: cmd.from, song: cmd.song, src: cmd.src || null, pos: cmd.pos, at: cmd.at, st: 'playing', dur: cmd.dur }, false);
  } else if (cmd.op === 'play') {
    // Sigue por donde estaba (como su botón: play() de Spotify podría empezarla de nuevo).
    if (study.view && study.ctrl && study.loaded && !study.playing) study.ctrl.toggle();
  } else if (study.view) {
    // Anterior / siguiente llevan a qué canción ir (i): varios toques seguidos no se pierden.
    const d = Number.isInteger(cmd.i) && studyIndex() >= 0 ? cmd.i - studyIndex() : cmd.op === 'next' ? 1 : -1;
    if (d) studyStep(d);
  }
  remotePublish(true);
}
/** Manda una orden a otro dispositivo (y lo pinta ya como quedará). */
function remoteSend(dev, op, extra = {}) {
  const now = Date.now();
  if ((op === 'next' || op === 'prev') && Number.isInteger(dev.i) && dev.i >= 0) {
    // A qué canción (contando con lo ya pedido) y, con la misma biblioteca, cuál es: se ve ya.
    const i = dev.i + (op === 'next' ? 1 : -1);
    if (i < 0 || (dev.n && i >= dev.n)) return;
    const song = seqOfKey(dev.src)?.steps[i]?.song;
    Object.assign(dev, { i, pos: 0, at: now }, song ? { song: song.id, title: song.title } : {});
    extra = { ...extra, i };
  }
  providers.firebase.live.send({ id: uid(), to: dev.id, op, from: device.id, name: device.name, kind: device.kind, label: myLabel(), at: now, ...extra })
    .catch(() => toast('No se ha podido mandar la orden al otro dispositivo'));
  if (op === 'pause' && dev.st === 'playing') Object.assign(dev, { st: 'paused', pos: estPos(dev, now), at: now });
  else if (op === 'play' && dev.st === 'paused') Object.assign(dev, { st: 'playing', at: now });
  remoteRefresh();
}
/** «Escuchar aquí»: allí se para y aquí sigue la misma canción (con su lista) por donde iba. */
function remoteHere(dev, ask = true) {
  const song = findSong(dev.song);
  if (!song || !audioOf(song)) return toast('Esa canción no está (aún) en este dispositivo.');
  const pos = estPos(dev);
  if (ask) remoteSend(dev, 'pause', { handoff: true });
  acctTouch();
  plog('escuchar aquí', dev.name, song.id, Math.round(pos));
  if (!listenOn()) { state.settings.listen = true; persistLocal(); syncPanelBtns(); }
  const panel = studyPanel();
  if (panel.hidden && study.mounted) studyRefresh?.();
  if (panel.hidden) studyShow(panel, true, true);
  // Ya está aquí esa canción: suena y va a ese punto (si está parada, al empezar a sonar).
  if (study.view && study.ctrl && study.songId === song.id && study.loaded === audioOf(song)) {
    study.fresh = 0;
    if (study.playing) {
      study.ctrl.seek(pos);
      study.pos = pos * 1000;
      study.at = performance.now();
    } else {
      study.resumeAt = pos;
      study.resumeSong = song.id;
      study.ctrl.toggle();
    }
    studyHead();
    return;
  }
  study.restore = null; // que no vuelva a lo guardado
  study.resumeAt = pos > 3 ? pos : 0;
  study.resumeSong = song.id;
  study.force = song.id;
  study.wantPlay = true;
  const v = study.view;
  const j = v && (v.src || null) === (dev.src || null) ? v.queue.findIndex((x) => x.id === song.id) : -1;
  if (j >= 0) { v.goTo(j); studySync(v, true); return; }
  const seq = seqOfKey(dev.src);
  const k = seq ? seq.steps.findIndex((st) => st.song.id === song.id) : -1;
  study.view = k >= 0
    ? looseView(seq.steps.map((st) => st.song), k, dev.src, (n) => seq.steps[n]?.entry?.sections)
    : looseView([song], 0, null);
  studyRefresh = null;
  studySync(study.view, true);
}
/**
 * «Seguir en…»: lo que suena aquí pasa a otro dispositivo (misma lista, canción y punto). Aquí
 * sigue sonando hasta que allí suene; si en un rato no lo hace (el navegador puede pedir un
 * toque), se avisa y aquí no se corta.
 */
function remoteSendHere(id) {
  const dev = remote.devices.find((d) => d.id === id);
  const st = remoteState();
  if (!dev || !st?.song) return;
  const label = deviceLabel(dev);
  plog('seguir en', label, st.song, st.pos);
  providers.firebase.live.send({
    id: uid(), to: dev.id, op: 'take', from: device.id, name: device.name, kind: device.kind, label: myLabel(), at: Date.now(),
    song: st.song, src: st.src, pos: st.pos, dur: st.dur,
  }).then(() => {
    toast(`Pasando a ${label}…`);
    const at = Date.now();
    remote.sending = { to: dev.id, song: st.song, at, label };
    setTimeout(() => {
      if (remote.sending?.at !== at) return;
      remote.sending = null;
      toast(`No ha empezado a sonar en ${label}: dale al play allí (aquí sigue)`);
    }, TAKE_WAIT);
  }).catch(() => toast('No se ha podido mandar al otro dispositivo'));
}
/** Lo mandado ya suena allí (el reproductor de la cuenta es suyo): aquí se para. */
function remoteSent() {
  const s = remote.sending;
  const a = remote.acct;
  if (!s || !a || a.dev !== s.to || a.st !== 'playing' || a.song !== s.song || (Number(a.at) || 0) < s.at - 5000) return;
  remote.sending = null;
  if (study.playing) studyPause(`sigue en ${s.label}`);
  toast(`Sigue sonando en ${s.label}`);
}
/** El desplegable «Seguir en…» del reproductor: los otros dispositivos que están ahí. */
function remoteSendMenu() {
  const box = document.getElementById('sp-send');
  if (!box) return;
  const list = remoteLive() && study.loaded && study.songId && !remoteTarget() ? sendTargets(remote.devices, device.id) : [];
  box.hidden = !list.length;
  if (!list.length) { box.open = false; return; }
  const html = `<p class="sp-send-h">Seguir en…</p>${list.map((d) => `<button role="menuitem" data-sp="send" data-dev="${esc(d.id)}" title="${esc(d.name || '')}">${ICON.headphones}<span>${esc(deviceLabel(d))}</span></button>`).join('')}`;
  const pop = box.querySelector('.sp-send-pop');
  if (pop.dataset.html !== html) { pop.innerHTML = html; pop.dataset.html = html; }
}
/**
 * Si suena en otro dispositivo: una franja con «Escuchar aquí», en el reproductor de aquí (cuya
 * cabecera ya es la suya) o, si no está abierto, suelta (abajo) con sus botones.
 */
function remoteDraw() {
  remoteSent();
  remoteSendMenu();
  const link = document.getElementById('sp-link');
  if (link) {
    link.hidden = !remoteLive();
    link.setAttribute('aria-pressed', String(!soloOn()));
    link.setAttribute('aria-label', soloOn() ? 'Por libre' : 'Conectado');
    if (link.dataset.solo !== String(soloOn())) { link.dataset.solo = String(soloOn()); link.innerHTML = soloOn() ? ICON.unlink : ICON.link; }
    link.title = soloOn() ? 'Por libre: este dispositivo va a su aire. Toca para volver al reproductor de la cuenta' : 'El mismo reproductor en todos tus dispositivos. Toca para ir por libre en este';
  }
  const d = remoteTarget();
  const panel = document.getElementById('aid');
  const inPanel = !!panel && !panel.hidden;
  const html = d ? (() => {
    const on = d.st === 'playing';
    const where = esc(deviceLabel(d));
    return `<div class="rc-row${inPanel ? ' slim' : ''}" data-dev="${esc(d.id)}" title="${esc(d.name || '')}">
      <span class="rc-ic${on ? ' on' : ''}" aria-hidden="true">${ICON.radio}</span>
      <div class="rc-t">${inPanel ? '' : `<b>${esc(d.title || 'Canción')}</b>`}<small>${inPanel ? `Suena en ${where}` : `${on ? 'Sonando' : 'En pausa'} en ${where}`}</small></div>
      ${inPanel ? '' : `<button class="icon-btn sm" data-rc="prev" aria-label="Anterior en ${where}">${ICON.back}</button>
      <button class="icon-btn sm rc-play" data-rc="toggle" aria-label="${on ? 'Pausa' : 'Seguir'} en ${where}">${on ? ICON.pause : ICON.play}</button>
      <button class="icon-btn sm" data-rc="next" aria-label="Siguiente en ${where}">${ICON.next}</button>`}
      <button class="chip-btn rc-here" data-rc="here" aria-label="Escuchar aquí" title="Que deje de sonar en ${where} y siga aquí, por donde va">${ICON.headphones}<span class="rc-long">Escuchar aquí</span><span class="rc-short">Aquí</span></button>
    </div>`;
  })() : '';
  const inner = document.getElementById('rc-in');
  let float = document.getElementById('rc');
  if (!float && html && !inPanel) {
    float = document.createElement('div');
    float.id = 'rc';
    float.className = 'rc rc-float';
    float.setAttribute('aria-label', 'Lo que suena en otro dispositivo');
    float.addEventListener('click', remoteClick);
    document.body.append(float);
  }
  const put = (el, show) => {
    if (!el) return;
    el.hidden = !show;
    if (show && el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
  };
  put(inner, inPanel && !!html);
  put(float, !inPanel && !!html);
}
function remoteClick(e) {
  const b = e.target.closest('[data-rc]');
  const dev = b && remoteTarget();
  if (!dev) return;
  if (e.detail > 0) b.blur();
  const op = b.dataset.rc;
  if (op === 'here') remoteHere(dev);
  else if (op === 'toggle') remoteSend(dev, dev.st === 'playing' ? 'pause' : 'play');
  else remoteSend(dev, op);
}
// Cada poco: si ha cambiado algo, se publica (si no, nada) y se repinta.
steadyTick(() => { remotePublish(); remoteRefresh(); }, 2000);
// Al cerrar la pestaña: deja de estar y, si sonaba aquí, el reproductor de la cuenta queda en pausa ahí.
window.addEventListener('pagehide', () => {
  if (!remoteLive()) return;
  providers.firebase.live.remove(device.id).catch(() => {});
  if (acctLive() && study.playing && remote.acct?.dev === device.id) acctPut({ ...remoteState(), st: 'paused', open: listenOn() });
});

/**
 * El reproductor en la lista de un bolo o cancionero, sin pasar al modo continuo. seq() da
 * las canciones (al reordenar cambia); rowFor(i) la fila de cada una, que se resalta al sonar.
 */
function mountListPlayer(seq, rowFor) {
  const src = seqKey(seq());
  const panel = studyPanel();
  study.mounted++;
  let index = -1;
  // Cada fila lleva su ▶ y la que está en el reproductor, resaltada.
  const paint = () => {
    document.querySelectorAll('#list .playing').forEach((e) => e.classList.remove('playing'));
    if (panel.hidden) return document.querySelectorAll('#list .row-play').forEach((e) => e.remove());
    seq().steps.forEach((st, k) => {
      const row = rowFor(k);
      if (!row || row.querySelector('.row-play')) return;
      const a = row.querySelector('a.item');
      a?.insertAdjacentHTML('beforebegin', `<button class="icon-btn sm row-play" data-act="lplay" data-q="${k}" aria-label="Escuchar «${esc(st.song.title)}»"${audioOf(st.song) ? '' : ' disabled title="Sin enlace de audio"'}>${ICON.play}</button>`);
    });
    rowFor(studyIndex())?.classList.add('playing');
  };
  const update = () => {
    panel.querySelector('.aid-main').hidden = true;
    if (!studyShow(panel, listenOn())) return paint();
    const steps = seq().steps;
    if (!steps.length) return studyShow(panel, false);
    // Empieza por la que ya sonaba (si está en la lista) o por la primera.
    if (index < 0 || index >= steps.length) index = Math.max(0, steps.findIndex((st) => st.song.id === study.songId));
    studyAttach({
      queue: steps.map((st) => st.song), index, list: true, src,
      goTo: (i) => { index = i; },
      over: (i) => steps[i]?.entry?.sections,
    });
    paint();
  };
  study.onSection = null;
  study.aid = null;
  studyRefresh = update;
  // Tras cambiar de canción el reproductor, la fila resaltada cambia.
  const timer = setInterval(paint, 500);
  update();
  return {
    update,
    play: (i) => { acctTouch(); index = i; study.force = seq().steps[i]?.song.id; study.wantPlay = true; update(); },
    destroy: () => {
      clearInterval(timer);
      study.mounted--;
      if (studyRefresh === update) studyRefresh = null;
      setTimeout(() => studyAfterViews(panel), 0);
    },
  };
}

/** Diálogo para elegir la escala de la canción (se guarda en su tono original). */
function scaleDialog(song, ctx) {
  const cur = songScale(song.scale, ctx.key, ctx.offset);
  const dlg = document.createElement('dialog');
  dlg.className = 'confirm form-dlg';
  dlg.innerHTML = `
    <form method="dialog">
      <h2>Escala de «${esc(song.title)}»</h2>
      <p class="muted small">Se ve en el mástil durante los instrumentales. Por defecto, la pentatónica del tono de la canción.</p>
      <label class="form-field"><span>Nota</span><select name="root">${Array.from({ length: 12 }, (_, pc) => `<option value="${pc}"${pc === cur.root ? ' selected' : ''}>${esc(noteName(pc, ctx))}</option>`).join('')}</select></label>
      <label class="form-field"><span>Escala</span><select name="type">${Object.entries(SCALES).map(([k, v]) => `<option value="${k}"${k === cur.type ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>
      <div class="confirm-actions with-del">
        ${song.scale ? '<button class="btn" type="button" data-r="default">Por defecto</button>' : ''}
        <button class="btn" type="button" data-r="cancel">Cancelar</button>
        <button class="btn primary" type="submit">Guardar</button>
      </div>
    </form>`;
  document.body.append(dlg);
  const form = dlg.querySelector('form');
  return new Promise((resolve) => {
    let changed = false;
    form.addEventListener('submit', () => {
      song.scale = { type: form.elements.type.value, root: mod12(Number(form.elements.root.value) - ctx.offset) };
      changed = true;
    });
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-r=default]')) { delete song.scale; changed = true; dlg.close(); }
      else if (e.target.closest('[data-r=cancel]') || e.target === dlg) dlg.close();
    });
    dlg.addEventListener('close', () => {
      dlg.remove();
      if (changed) save(song);
      resolve(changed);
    });
    dlg.showModal();
  });
}

/**
 * Panel lateral con los acordes (guitarra) o las notas (bajo) que se ven en pantalla; tocar un
 * acorde pasa a la siguiente variante. Durante un instrumental (o con «Escala»), la escala de
 * la canción en el mástil. current() → { song, ctx, solo } (solo: se está en un instrumental).
 */
function mountAid(sheet, current, onAid) {
  const panel = studyPanel();
  const aside = panel.querySelector('.aid-main');
  study.mounted++;
  let preview = false; // ver la escala a mano
  let last = '';
  let raf = 0;
  let timer = 0; // al desplazarse, como mucho unas pocas veces por segundo
  const chipKey = (c) => `${c.dataset.cr}|${c.dataset.cs}|${c.dataset.cb}`;
  /**
   * La sección que se está leyendo: la del centro de la pantalla (entre la barra de arriba y la de
   * abajo), o la más cercana. Al principio de la hoja la línea de lectura está arriba y baja hasta
   * el centro al desplazarse (y al final, al revés): así la primera y la última también se ven.
   */
  const centerSection = () => {
    const top = document.querySelector('.bar')?.getBoundingClientRect().bottom || 0;
    const bottom = document.querySelector('.controls')?.getBoundingClientRect().top || innerHeight;
    const half = (bottom - top) / 2;
    const max = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const sy = Math.min(Math.max(0, scrollY), max);
    const y = max <= 2 * half ? top + (max ? (bottom - top) * (sy / max) : 0)
      : sy < half ? top + sy
        : max - sy < half ? bottom - (max - sy)
          : top + half;
    let best = null;
    let bd = Infinity;
    for (const el of sheet.querySelectorAll('[data-gi]')) {
      const r = el.getBoundingClientRect();
      if (!r.height) continue;
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < bd) { bd = d; best = el; }
      if (!d) break;
    }
    return best;
  };
  // Los acordes de una sección: la que suena o, si no, la del centro de la pantalla.
  const sectionChords = (within) => {
    const seen = new Map();
    if (!within) return [];
    for (const c of within.querySelectorAll('.chip[data-cr]')) {
      // Un acorde que se repite (o que se escribe distinto pero se ve igual) sale una vez.
      const name = c.textContent.trim();
      if (!seen.has(name)) seen.set(name, { key: chipKey(c), name, chord: { root: Number(c.dataset.cr), suffix: c.dataset.cs, bass: c.dataset.cb === '' ? null : Number(c.dataset.cb) } });
      if (seen.size >= 12) break;
    }
    return [...seen.values()];
  };
  /** Guitarra: un diagrama por acorde; tocarlo pasa a otra posición. */
  const card = (it) => {
    const vk = `guitar:${it.key}`;
    const vs = guitarVoicings(it.chord);
    if (!vs.length) return `<div class="aid-card none"><b>${esc(it.name)}</b><small>sin posición</small></div>`;
    const i = (aidVariant.get(vk) || 0) % vs.length;
    return `<button class="aid-card" data-aid="next" data-k="${esc(vk)}" data-n="${vs.length}" title="Otra posición">
      <b style="--h:${hue(it.chord.root)}">${esc(it.name)}</b>${chordSvg(vs[i])}<small>${i + 1}/${vs.length}</small></button>`;
  };
  /** Bajo: un solo mástil con las notas de todos los acordes a la vista, del color de la partitura. */
  const bassNeck = (items, ctx) => {
    const v = (aidVariant.get('bass') || 0) % BASS_VARIANTS.length;
    const notes = new Map();
    for (const it of items) for (const [pc, k] of bassNotes(it.chord, v)) if (notes.get(pc) !== 'root') notes.set(pc, k);
    const pretty = { ...ctx, pretty: true };
    return `<div class="aid-bass">
      <p class="aid-legend">${items.map((it) => `<b style="--h:${hue(it.chord.bass ?? it.chord.root)}">${esc(it.name)}</b>`).join('')}</p>
      ${neckSvg(BASS, notes, { frets: 12, vertical: true, hue, names: (pc) => noteName(pc, pretty) })}
      <button class="chip-btn" data-aid="next" data-k="bass" data-n="${BASS_VARIANTS.length}" title="Cambiar: nota, nota y quinta o arpegio">${BASS_VARIANTS[v]}</button>
    </div>`;
  };
  const render = () => {
    raf = 0;
    timer = 0;
    // El mástil, en pantalla ancha con el modo estudio; el reproductor, también con «Escuchar».
    const neck = aidOn() && aidWide();
    aside.hidden = !neck;
    if (!studyShow(panel, neck || listenOn())) { last = ''; return; }
    const kind = state.settings.aid;
    const cur = current();
    if (!cur?.song) return;
    const mine = studyAttach({ queue: cur.queue || [cur.song], index: cur.index || 0, goTo: cur.goTo || (() => {}), over: cur.over, secEl: cur.secEl, follow: cur.follow, src: cur.src || null });
    if (!neck) { last = ''; return; }
    // Con el audio marcado por secciones, el mástil enseña la sección que suena (si está en pantalla).
    const a = mine ? study.active : null;
    const live = a && cur.secEl?.(a.i, a.gi);
    const liveG = live && groupSections(cur.queue[a.i].lines)[a.gi];
    const scale = songScale(cur.song.scale, cur.ctx.key, cur.ctx.offset);
    const scaleName = `${noteName(scale.root, cur.ctx)} ${SCALES[scale.type].name.toLowerCase()}`;
    const solo = (cur.solo || !!(live && a.instr)) && kind === 'guitar';
    const audioOnly = kind === 'audio';
    const showScale = solo || preview;
    const center = live ? null : centerSection();
    const items = showScale ? [] : sectionChords(live || center);
    const centerName = center?.querySelector('.sec-h > span:nth-of-type(2)')?.textContent || '';
    const sig = [kind, showScale, solo, cur.song.id, live ? a.key : '', centerName, scale.root, scale.type, state.settings.notation, items.map((x) => x.key + x.name).join(','), [...aidVariant].join()].join('#');
    if (sig === last) return;
    last = sig;
    const body = audioOnly ? '' : showScale
      ? `<div class="aid-scale"><p class="aid-title">${solo ? (live ? `Suena · ${esc(secLabel(liveG))} · ` : 'Instrumental · ') : ''}<b>${esc(scaleName)}</b></p>
          ${neckSvg(kind === 'bass' ? BASS : GUITAR, scaleNotes(scale.root, scale.type), { frets: 15, vertical: true, names: (pc) => noteName(pc, { ...cur.ctx, pretty: true }) })}</div>`
      : items.length
        ? (live ? `<p class="aid-title">Suena · <b>${esc(secLabel(liveG))}</b></p>` : centerName ? `<p class="aid-title"><b>${esc(centerName)}</b></p>` : '') + (kind === 'bass' ? bassNeck(items, cur.ctx) : `<div class="aid-cards">${items.map(card).join('')}</div>`)
        : `<p class="aid-empty muted">${centerName ? `«${esc(centerName)}» no tiene acordes.` : 'No hay acordes en esta parte.'}</p>`;
    aside.innerHTML = `
      <div class="aid-head">
        <span class="seg" role="group" aria-label="Instrumento">${Object.entries(AID_NAMES).map(([k, n]) => `<button class="pen scope" data-aid="kind" data-k="${k}" aria-pressed="${k === kind}">${n}</button>`).join('')}</span>
        <button class="icon-btn sm" data-aid="off" aria-label="Cerrar la ayuda de mástil">${ICON.close}</button>
      </div>
      ${body}
      <div class="aid-foot"${audioOnly ? ' hidden' : ''}>
        <button class="chip-btn" data-aid="preview" aria-pressed="${showScale}"${solo ? ' disabled' : ''}>${showScale && !solo ? 'Ver acordes' : 'Escala'}</button>
        <button class="chip-btn" data-aid="edit" title="Cambiar la escala de la canción"><span>${esc(scaleName)}</span>${ICON.edit}</button>
      </div>`;
  };
  // En una pestaña que no se ve no hay fotogramas: ahí se dibuja con un temporizador (si no, al
  // pasar sola a la siguiente canción con la música en otra pestaña, nada cambiaba hasta volver).
  const update = () => {
    if (raf) return;
    raf = document.hidden ? -setTimeout(render, 0) : requestAnimationFrame(render);
  };
  const onScroll = () => { if (!timer && !raf && (aidOn() || listenOn())) timer = setTimeout(update, 150); };
  const onClick = async (e) => {
    const b = e.target.closest('[data-aid]');
    if (!b) return;
    const act = b.dataset.aid;
    if (act === 'next') aidVariant.set(b.dataset.k, ((aidVariant.get(b.dataset.k) || 0) + 1) % Number(b.dataset.n));
    else if (act === 'kind') { state.settings.aid = b.dataset.k; persistLocal(); }
    else if (act === 'off') { state.settings.aid = ''; persistLocal(); syncPanelBtns(); }
    else if (act === 'preview') preview = !preview;
    else if (act === 'edit') { const cur = current(); if (cur?.song) await scaleDialog(cur.song, cur.ctx); }
    last = '';
    update();
  };
  aside.addEventListener('click', onClick);
  const onSection = () => { last = ''; update(); };
  const refresh = () => { last = ''; update(); };
  study.onSection = onSection;
  studyRefresh = refresh;
  // El botón del mástil va en el reproductor (en pantalla ancha); al encenderlo, el reproductor sigue abierto.
  study.aid = onAid && (() => {
    onAid();
    if (aidOn()) state.settings.listen = true;
    persistLocal();
    syncPanelBtns();
    last = '';
    update();
  });
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', update);
  update();
  return {
    update: (force = false) => { if (force) last = ''; update(); },
    destroy: () => {
      if (raf > 0) cancelAnimationFrame(raf);
      else clearTimeout(-raf);
      clearTimeout(timer);
      if (study.aid && onAid) study.aid = null;
      if (study.onSection === onSection) study.onSection = null;
      if (studyRefresh === refresh) studyRefresh = null;
      aside.removeEventListener('click', onClick);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', update);
      study.mounted--;
      // Si la vista siguiente no es de canciones, el reproductor sigue, suelto.
      setTimeout(() => studyAfterViews(panel), 0);
    },
  };
}

/**
 * Subrayador de voces sobre la letra. hl (ver highlighter()): { keys, cfg, mine, main, all, editing }.
 * Devuelve el HTML del trozo text, que empieza en la posición start de la línea key.
 */
function markedText(text, start, key, hl) {
  if (!hl || key == null || !text) return esc(text);
  const end = start + text.length;
  const color = (v) => voiceVar(v);
  // Fuera del editor, la voz principal no se marca (la canta entera: basta con «Cantas» arriba).
  const ranges = rangesFor(hl.cfg, key).filter((r) => r.b > start && r.a < end && (hl.editing || r.v !== hl.cfg.main) && (hl.editing || hl.all || hl.mine.has(r.v)));
  const cls = hl.editing || !hl.all ? 'hl' : 'ul';
  // Quien mira (un integrante) ve lo suyo en su color de realce, no en el de la voz.
  const own = !hl.editing && !hl.all;
  // Trozos con la misma marca: [desde, hasta, rango | null].
  const segs = (a, b) => {
    const cuts = new Set([a, b]);
    for (const r of ranges) { if (r.a > a && r.a < b) cuts.add(r.a); if (r.b > a && r.b < b) cuts.add(r.b); }
    const pts = [...cuts].sort((x, y) => x - y);
    let out = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const t = esc(text.slice(pts[i] - start, pts[i + 1] - start));
      const vs = [...new Set(ranges.filter((x) => x.a <= pts[i] && x.b >= pts[i + 1]).map((x) => x.v))];
      if (!vs.length) out += t;
      else if (own) out += `<span class="hl rl${hl.big ? ' big' : ''}${hl.chords ? ' line' : ''}">${t}</span>`;
      else if (vs.length === 1 || cls !== 'hl') out += `<span class="${cls}" style="${color(vs[0])}">${t}</span>`;
      else {
        // Varias voces a la vez (todo el coro): una franja de cada color.
        const step = 80 / vs.length;
        const bands = vs.map((v, k) => `color-mix(in srgb, var(--v${v}) var(--mk-alpha), transparent) ${12 + k * step}% ${12 + (k + 1) * step}%`);
        out += `<span class="hl multi" style="background:linear-gradient(transparent 12%, ${bands.join(', ')}, transparent 92%)">${t}</span>`;
      }
    }
    return out;
  };
  let html = '';
  if (hl.editing) {
    // Cada palabra se puede pintar o borrar con el dedo.
    for (const m of text.matchAll(/(\S+)(\s*)/g)) {
      const a = start + m.index;
      const b = a + m[1].length;
      html += `<span class="wd" data-a="${a}" data-b="${b}">${segs(a, b)}</span>${esc(m[2])}`;
    }
    const lead = text.match(/^\s*/)[0];
    html = esc(lead) + html;
  } else html = segs(start, end);
  return html;
}

/** Atributos de una línea con letra: su clave al repartir voces. */
const keyAttr = (key, hl) => (hl?.editing && key != null ? ` data-k="${esc(key)}"` : '');
const lyricLine = (text, key = null, hl = null) => `<div class="ln lyr"${keyAttr(key, hl)}>${markedText(text, 0, key, hl)}</div>`;

/** Acordes sobre la letra. Cada acorde va pegado a su sílaba y las líneas se parten por palabras. */
function pairLine(items, lyric, ctx, mode = 'full', key = null, hl = null) {
  const chordsOnly = lyric == null || !lyric.trim();
  const sorted = [...items].sort((a, b) => a.at - b.at);
  if (!sorted.length) return chordsOnly ? '' : lyricLine(lyric, key, hl);
  let text = chordsOnly ? '' : lyric;
  const lastAt = sorted[sorted.length - 1].at;
  if (text.length < lastAt) text = text.padEnd(lastAt);

  const pieces = [];
  const pushText = (t, item, at) => {
    const words = t.match(/\S*\s*/g).filter(Boolean);
    if (!words.length) pieces.push({ item, text: '', at });
    words.forEach((w, k) => { pieces.push({ item: k === 0 ? item : null, text: w, at }); at += w.length; });
  };
  if (sorted[0].at > 0) pushText(text.slice(0, sorted[0].at), null, 0);
  sorted.forEach((it, j) => pushText(text.slice(it.at, j + 1 < sorted.length ? sorted[j + 1].at : text.length), it, it.at));
  const mk = chordsOnly ? null : hl;

  let html = `<div class="ln pair${chordsOnly ? ' chords-only' : ''}"${keyAttr(key, mk)}>`;
  let prev = null;
  for (const p of pieces) {
    if (!prev || prev.text === '' || /\s$/.test(prev.text)) html += (prev ? '</span>' : '') + '<span class="w">';
    html += `<span class="p"><span class="c${p.item ? ' has' : ''}">${p.item ? chordHtml(p.item, ctx, mode) : ''}</span><span class="l">${markedText(p.text, p.at, key, mk)}</span></span>`;
    prev = p;
  }
  return html + '</span></div>';
}

/** mode: 'full' (acordes), 'bass' (solo notas del bajo) o 'none' (solo letra). hl: subrayador de voces. */
function renderLines(lines, ctx, mode = 'full', hl = null, notes = null) {
  const keyOf = (l) => hl?.keys.get(l) ?? null;
  // Comentarios: debajo de su línea; al comentar, cada línea con letra se puede tocar.
  const after = (l) => (l && notes ? (notes.byKey.get(notes.keys.get(l)) || []).map(commentHtml).join('') : '');
  const tag = (html, l) => {
    const k = l && notes?.mode ? notes.keys.get(l) : null;
    return k == null ? html : html.replace('<div class="ln', `<div data-ck="${esc(k)}" class="ln`);
  };
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].type === 'blank') start++;
  while (end > start && lines[end - 1].type === 'blank') end--;
  let out = '';
  for (let i = start; i < end; i++) {
    const l = lines[i];
    if (l.type === 'chords') {
      const n = lines[i + 1];
      let lyric = null;
      let key = null;
      let anchor = null;
      if (n && n.type === 'lyrics') {
        i++;
        anchor = n;
        if (!n.hidden) { lyric = n.text; key = keyOf(n); }
      }
      const shown = !n?.hidden ? anchor : null;
      if (l.hidden || mode === 'none') { if (lyric != null) out += tag(lyricLine(lyric, key, hl), shown); }
      else out += tag(pairLine(l.items, lyric, ctx, mode, key, hl), shown);
      out += after(anchor);
    } else if (l.hidden) continue;
    else if (l.type === 'lyrics') out += tag(lyricLine(l.text, keyOf(l), hl), l) + after(l);
    else if (l.type === 'blank') out += '<div class="ln blank"></div>';
  }
  return out;
}

/** ¿Está oculta la sección? Lo que diga el cancionero manda sobre lo que diga la canción. */
const sectionHidden = (g, overrides) => (overrides && g.key in overrides ? !!overrides[g.key] : g.hidden);

/** Líneas que se ven con estas secciones (las de un cancionero o bolo, o las de la canción). */
const visibleLines = (lines, overrides) =>
  groupSections(lines).filter((g) => !sectionHidden(g, overrides)).flatMap((g) => g.lines.filter((l) => !l.hidden));

/**
 * Duración de una canción tal como se ve: { sec, est }. Si tiene duración puesta se usa esa
 * (ajustada en proporción si el cancionero o bolo oculta secciones); si no, se estima por la letra.
 */
/** Segundos de instrumental (secciones con pausa) que se ven con estas secciones. */
const pausesOf = (lines, overrides) => groupSections(lines).filter((g) => g.pause && !sectionHidden(g, overrides)).reduce((n, g) => n + g.pause, 0);
const estimateWithPauses = (lines, overrides) => {
  const t = estimateDuration(visibleLines(lines, overrides));
  const p = pausesOf(lines, overrides);
  return p ? Math.round((t + p) / 5) * 5 : t;
};

function songDuration(song, overrides) {
  const shown = estimateWithPauses(song.lines, overrides);
  if (!(song.duration > 0)) return { sec: shown, est: true };
  if (!overrides || !Object.keys(overrides).length) return { sec: song.duration, est: false };
  const full = estimateWithPauses(song.lines);
  if (!full || shown === full) return { sec: song.duration, est: false };
  return { sec: Math.round((song.duration * shown) / full / 5) * 5, est: true };
}
const durText = (d) => (d.sec ? `${d.est ? '≈ ' : ''}${formatDuration(d.sec)}` : '');
/** Suma de duraciones: "≈ 48 min" (con ≈ si alguna es estimada). */
function totalText(durs) {
  const sec = durs.reduce((n, d) => n + d.sec, 0);
  return sec ? `${durs.some((d) => d.est) ? '≈ ' : ''}${formatLong(sec)}` : '';
}

/** Color de subrayador de la Voz n (--v1…--v8 en la raíz, ver applyColors). */
const voiceVar = (n) => `--mk:var(--v${n})`;
const voiceChip = (n, extra = '') => `<span class="vchip" style="${voiceVar(n)}">${esc(voiceName(n))}${extra}</span>`;

/**
 * view.overrides: secciones ocultas/visibles en el cancionero actual.
 * view.editing: muestra todas las secciones con un botón para ocultarlas en el cancionero.
 * view.role: { chords, voices } de viewFor (roles.js). view.hl: subrayador de voces (highlighter()).
 */
function renderSheet(lines, ctx, collapsed, view = {}) {
  const role = view.role || { chords: 'full', voices: [] };
  const html = groupSections(lines)
    .map((g, gi) => {
      const hidden = sectionHidden(g, view.overrides);
      if (hidden && !view.editing) return '';
      const body = renderLines(g.lines, ctx, role.chords, view.hl, view.notes);
      if (g.label == null) return `<div class="sec-body" data-gi="${gi}">${body}</div>`;
      const c = collapsed.has(gi);
      const vis = view.editing
        ? `<button class="icon-btn sm sec-vis" data-act="secvis" data-key="${esc(g.key)}" aria-pressed="${hidden}"
             aria-label="${hidden ? 'Mostrar' : 'Ocultar'} «${esc(g.label)}» en este cancionero">${hidden ? ICON.eyeOff : ICON.eye}</button>`
        : '';
      const pause = g.pause ? `<span class="sec-badge pause" title="Instrumental: el teleprompter se para ${formatDuration(g.pause)}">${ICON.pause}${formatDuration(g.pause)}</span>` : '';
      return `<section class="sec${c ? ' collapsed' : ''}${hidden ? ' sec-off' : ''}${g.pause ? ' instr' : ''}" data-sec="${gi}" data-gi="${gi}"${g.pause ? ` data-pause="${g.pause}"` : ''}>
        <div class="sec-head"><button class="sec-h" data-act="sec" aria-expanded="${!c}"><span class="chev">${ICON.chevron}</span><span>${esc(g.label)}</span>${pause}${hidden ? '<span class="sec-badge">oculta</span>' : ''}</button>${vis}</div>
        <div class="sec-body">${body}</div></section>`;
    })
    .join('');
  const top = view.notes?.top.length ? `<div class="cmts-top">${view.notes.top.map(commentHtml).join('')}</div>` : '';
  return html.trim() ? top + html : top + '<p class="empty">Esta canción todavía no tiene contenido.<br>Pulsa el lápiz para editarla.</p>';
}

// ---------- Diálogo de selección múltiple ----------

/**
 * Lista con casillas en un diálogo modal. Cada cambio se aplica al momento con onToggle.
 * extra: { label, action } añade un botón al pie (por ejemplo, «Nuevo cancionero»).
 */
function checklistDialog({ title, items, onToggle, onClose, extra, empty }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'picker';
  const listHtml = (filter = '') => {
    const n = norm(filter.trim());
    const shown = items.filter((it) => !n || norm(`${it.label} ${it.sub || ''}`).includes(n));
    if (!shown.length) return `<p class="empty">${items.length ? 'No hay resultados.' : esc(empty || 'No hay nada que elegir.')}</p>`;
    return shown.map((it) => `<label class="pick">
        <input type="checkbox" value="${esc(it.id)}"${it.checked ? ' checked' : ''}>
        <span class="song-meta"><span class="song-title">${esc(it.label)}</span>${it.sub ? `<span class="song-artist">${esc(it.sub)}</span>` : ''}</span>
      </label>`).join('');
  };
  dlg.innerHTML = `
    <div class="picker-head">
      <h2>${esc(title)}</h2>
      <button class="btn primary" data-act="done">Hecho</button>
    </div>
    ${items.length > 6 ? `<label class="search">${ICON.search}<input type="search" placeholder="Buscar" autocomplete="off"></label>` : ''}
    <div class="picker-list">${listHtml()}</div>
    ${extra ? `<div class="picker-foot"><button class="btn" data-act="extra">${ICON.plus}<span>${esc(extra.label)}</span></button></div>` : ''}`;
  document.body.append(dlg);
  const list = dlg.querySelector('.picker-list');
  dlg.querySelector('input[type=search]')?.addEventListener('input', (e) => (list.innerHTML = listHtml(e.target.value)));
  list.addEventListener('change', (e) => {
    const it = items.find((x) => x.id === e.target.value);
    it.checked = e.target.checked;
    onToggle(it.id, it.checked);
  });
  dlg.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'done' || e.target === dlg) dlg.close();
    else if (act === 'extra') { dlg.close(); extra.action(); }
  });
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  dlg.showModal();
}

// ---------- Cancioneros: utilidades ----------

const findBook = (id) => state.books.find((b) => b.id === id);
const bookSongs = (book) => book.entries.filter((e) => findSong(e.songId));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Consejo que se explica una vez: con «Entendido» no vuelve a salir en este dispositivo. */
const tip = (id, html) => (state.settings.tips?.[id] ? '' : `<div class="tip" data-tip="${id}">${ICON.info}<p>${html}</p><button class="btn sm" data-act="tipok">Entendido</button></div>`);
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act=tipok]');
  if (!b) return;
  const t = b.closest('.tip');
  state.settings.tips = { ...state.settings.tips, [t.dataset.tip]: true };
  persistLocal();
  t.remove();
});
const playRow = (id, href) => `<div class="play-row" id="${id}"><a class="btn primary play-btn" id="play" href="${href}">${ICON.play}<span>Empezar</span></a>
  <button class="btn" data-act="session" title="Teleprompter compartido: todos a la par">${ICON.radio}<span>Sesión</span></button></div>`;

function createBook(then) {
  const name = prompt('Nombre del cancionero', '')?.trim();
  if (!name) return;
  const book = { id: uid(), name, entries: [], createdAt: Date.now() };
  state.books.push(book);
  save(book);
  then?.(book);
  return book;
}

/**
 * Transposición con la que se muestra una canción. Dentro de un cancionero, si se ha
 * elegido un tono propio (`entry.transpose`), manda ese; si no, el de la canción.
 */
const hasOwnTone = (entry) => Number.isFinite(entry?.transpose);
const effectiveOffset = (song, entry) => (hasOwnTone(entry) ? entry.transpose : song.viewTranspose || 0);

/**
 * Capas de tono de un paso (canción, cancionero o canción suelta del bolo, y bolo sobre el
 * cancionero), de la más general a la más concreta. Manda la última que tenga tono propio.
 * step: { song, entry, owner, gig?, gigItem? } (gigItem: el cancionero dentro del bolo).
 */
function toneLayers(step) {
  const { song, entry, owner, gig, gigItem } = step;
  const layers = [{ kind: 'song', label: 'La canción', value: song.viewTranspose || 0, own: true }];
  if (entry) layers.push({ kind: 'entry', label: owner === gig ? `En el bolo «${owner.name}»` : `En «${owner.name}»`, value: entry.transpose, own: hasOwnTone(entry) });
  if (gigItem) {
    const v = gigItem.tones?.[song.id];
    layers.push({ kind: 'gig', label: `En el bolo «${gig.name}»`, value: v, own: Number.isFinite(v) });
  }
  return layers;
}
const stepOffset = (step) => toneLayers(step).reduce((v, l) => (l.own ? l.value : v), 0);
/** Dónde se guarda el tono que se elija para este paso: su capa más concreta. */
function setStepOffset(step, v) {
  const { song, entry, owner, gig, gigItem } = step;
  if (gigItem) { gigItem.tones = { ...gigItem.tones, [song.id]: v }; save(gig); }
  else if (entry) { entry.transpose = v; save(owner); }
  else { song.viewTranspose = v; save(song); }
}
/** Quita el tono propio de la capa más concreta: vuelve a heredar el de la anterior. */
function resetStepOffset(step) {
  const { song, entry, owner, gig, gigItem } = step;
  if (gigItem) {
    const t = { ...gigItem.tones };
    delete t[song.id];
    if (Object.keys(t).length) gigItem.tones = t; else delete gigItem.tones;
    save(gig);
  } else if (entry) { delete entry.transpose; save(owner); }
  else { song.viewTranspose = 0; save(song); }
}
const offText = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : 'original');
const stepKeyLabel = (step) => {
  const ctx = ctxFor(step.song.lines, stepOffset(step), true, step.song.key);
  return ctx.hasKey ? keyLabel(ctx) : offText(stepOffset(step));
};
const stepKeyHue = (step) => {
  const ctx = ctxFor(step.song.lines, stepOffset(step), true, step.song.key);
  return ctx.hasKey ? hue(ctx.key.pc) : null;
};

/**
 * Tono de una canción en un cancionero o bolo, desde la lista o el modo continuo: enseña
 * las capas (canción, cancionero, bolo) y cambia la más concreta. onChange tras cada cambio.
 */
function toneDialog(step, onChange) {
  const dlg = document.createElement('dialog');
  dlg.className = 'confirm tone-dlg';
  const paint = () => {
    const layers = toneLayers(step);
    const last = layers[layers.length - 1];
    const v = stepOffset(step);
    dlg.innerHTML = `
      <h2>${esc(step.song.title)}</h2>
      <ul class="tone-layers">${layers.map((l, i) => `<li class="${i === layers.length - 1 ? 'here' : ''}"><span>${esc(l.label)}</span><b>${l.own ? esc(offText(l.value)) : '<span class="muted">como arriba</span>'}</b></li>`).join('')}</ul>
      <div class="tone-step">
        <button class="icon-btn" data-t="-1" aria-label="Bajar un semitono">${ICON.minus}</button>
        <span class="tone-val"><b class="key-chip"${stepKeyHue(step) != null ? ` style="--h:${stepKeyHue(step)}"` : ''}>${esc(stepKeyLabel(step))}</b><small>${esc(offText(v))}</small></span>
        <button class="icon-btn" data-t="1" aria-label="Subir un semitono">${ICON.plus}</button>
      </div>
      <p class="muted small">Se guarda ${last.kind === 'song' ? 'en la canción' : esc(last.label.replace(/^En /, 'en '))}.</p>
      <div class="confirm-actions">
        ${last.kind !== 'song' && last.own ? '<button class="btn" data-t="reset">Quitar este ajuste</button>' : last.kind === 'song' && v ? '<button class="btn" data-t="reset">Tono original</button>' : ''}
        <button class="btn primary" data-t="close" autofocus>Hecho</button>
      </div>`;
  };
  paint();
  document.body.append(dlg);
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) { if (e.target === dlg) dlg.close(); return; }
    const t = b.dataset.t;
    if (t === 'close') return dlg.close();
    if (t === 'reset') resetStepOffset(step);
    else {
      let v = stepOffset(step) + Number(t);
      if (Math.abs(v) >= 12) v = 0;
      setStepOffset(step, v);
    }
    paint();
    onChange?.();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

/** Cuántas secciones quedan ocultas en este cancionero por decisión propia (no de la canción). */
function bookHiddenCount(entry) {
  const song = findSong(entry.songId);
  if (!song || !entry.sections) return 0;
  return groupSections(song.lines).filter((g) => g.key && sectionHidden(g, entry.sections) && !g.hidden).length;
}

/** Diálogo para meter o sacar una canción de los cancioneros. */
function songBooksDialog(song, onClose) {
  checklistDialog({
    title: 'Añadir a cancioneros',
    empty: 'Aún no tienes cancioneros.',
    items: state.books.map((b) => ({
      id: b.id, label: b.name, sub: plural(bookSongs(b).length, 'canción', 'canciones'),
      checked: b.entries.some((e) => e.songId === song.id),
    })),
    onToggle: (id, checked) => {
      const b = findBook(id);
      if (checked) b.entries.push({ songId: song.id, sections: {} });
      else b.entries = b.entries.filter((e) => e.songId !== song.id);
      save(b);
    },
    extra: {
      label: 'Nuevo cancionero',
      action: () => createBook((b) => {
        b.entries.push({ songId: song.id, sections: {} });
        save(b);
        toast(`Añadida a «${b.name}»`);
      }),
    },
    onClose,
  });
}

// ---------- Confirmaciones y borrados ----------

/**
 * Diálogo con varias opciones. choices: [{ label, value, kind: 'danger' | 'primary' }].
 * El foco empieza en la primera opción (normalmente «Cancelar»): un toque o Intro por
 * error no hace nada peligroso. Tocar fuera o Escape devuelve null.
 */
function choiceDialog({ title, message = '', choices }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm';
    dlg.innerHTML = `
      <h2>${esc(title)}</h2>
      ${message ? `<div class="confirm-msg">${message}</div>` : ''}
      <div class="confirm-actions${choices.length > 2 ? ' stacked' : ''}">
        ${choices.map((c, i) => `<button class="btn${c.kind === 'danger' ? ' danger-fill' : c.kind === 'primary' ? ' primary' : ''}" data-r="${i}"${i === 0 ? ' autofocus' : ''}>${esc(c.label)}</button>`).join('')}
      </div>`;
    document.body.append(dlg);
    let result = null;
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) { result = choices[Number(b.dataset.r)].value; dlg.close(); }
      else if (e.target === dlg) dlg.close(); // tocar fuera = cancelar
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    dlg.showModal();
  });
}

/** Confirmación de una acción peligrosa. Devuelve una promesa con true/false. */
const confirmDialog = ({ title, message, confirmLabel = 'Eliminar', danger = true }) =>
  choiceDialog({
    title, message,
    choices: [{ label: 'Cancelar', value: false }, { label: confirmLabel, value: true, kind: danger ? 'danger' : 'primary' }],
  }).then((v) => v === true);

/**
 * Formulario pequeño en un diálogo. fields: [{ name, label, type, value, required, placeholder }]
 * (type 'select' lleva options: [{ value, label }]).
 * Devuelve los valores ({ name: texto }) o null si se cancela.
 */
function formDialog({ title, fields, submitLabel = 'Guardar' }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm form-dlg';
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${esc(title)}</h2>
        ${fields.map((f, i) => `<label class="form-field"><span>${esc(f.label)}</span>
          ${f.type === 'textarea'
            ? `<textarea name="${f.name}" rows="${f.rows || 3}" maxlength="${f.max || 500}"${f.required ? ' required' : ''}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}${i === 0 ? ' autofocus' : ''}>${esc(f.value || '')}</textarea>`
            : f.type === 'select'
            ? `<select name="${f.name}">${f.options.map((o) => `<option value="${esc(o.value)}"${o.value === (f.value || '') ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
            : `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value || '')}"${f.required ? ' required' : ''}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}${i === 0 ? ' autofocus' : ''} autocomplete="off">`}</label>`).join('')}
        <div class="confirm-actions">
          <button class="btn" type="button" data-r="cancel">Cancelar</button>
          <button class="btn primary" type="submit">${esc(submitLabel)}</button>
        </div>
      </form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    let result = null;
    form.addEventListener('submit', () => {
      result = Object.fromEntries(fields.map((f) => [f.name, form.elements[f.name].value.trim()]));
    });
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-r=cancel]') || e.target === dlg) dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    dlg.showModal();
  });
}

/** Afinador encima de lo que se esté viendo (el repertorio no se pierde). */
function openTuner() {
  const ctx = { notation: state.settings.notation, pretty: true, spelling: spellingFor(0, false, accMode()) };
  return tunerDialog({
    name: (pc) => noteName(pc, ctx),
    prefs: state.settings.tuner || {},
    savePrefs: (p) => { state.settings.tuner = p; persistLocal(); },
    esc,
  });
}

/** Nombre de una tonalidad con su propia ortografía (La♭, Fa♯m…). */
const keyName = (k) => noteName(k.pc, { notation: state.settings.notation, pretty: true, spelling: spellingFor(k.pc, k.minor, accMode()) }) + (k.minor ? 'm' : '');

/**
 * Elegir la tonalidad de una canción. detected: la calculada; current: la elegida (o null).
 * Devuelve { pc, minor }, 'auto' (volver a la calculada) o null (cancelar).
 */
function keyDialog({ detected, current }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm key-dlg';
    const sel = current || detected;
    const btn = (pc, minor) => {
      const on = sel && sel.pc === pc && sel.minor === minor;
      return `<button type="button" class="key-opt${on ? ' on' : ''}" data-pc="${pc}" data-minor="${minor ? 1 : 0}" style="--h:${hue(pc)}" aria-pressed="${on}">${esc(keyName({ pc, minor }))}</button>`;
    };
    const order = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5]; // círculo de quintas
    dlg.innerHTML = `
      <h2>Tonalidad</h2>
      <p>${detected ? `Calculada por los acordes: <b>${esc(keyName(detected))}</b>.` : 'No hay acordes para calcularla.'} Elige otra si no acierta; se usa para escribir sostenidos o bemoles y para los pasillos.</p>
      <div class="key-grid"><small>Mayores</small>${order.map((pc) => btn(pc, false)).join('')}</div>
      <div class="key-grid"><small>Menores</small>${order.map((pc) => btn(mod12(pc + 9), true)).join('')}</div>
      <div class="confirm-actions">
        <button class="btn" type="button" data-r="cancel">Cancelar</button>
        <button class="btn" type="button" data-r="auto"${current ? '' : ' disabled'}>Automática</button>
      </div>`;
    document.body.append(dlg);
    let result = null;
    dlg.addEventListener('click', (e) => {
      const k = e.target.closest('.key-opt');
      if (k) { result = { pc: Number(k.dataset.pc), minor: k.dataset.minor === '1' }; dlg.close(); return; }
      const r = e.target.closest('[data-r]');
      if (r?.dataset.r === 'auto') { result = 'auto'; dlg.close(); }
      else if (r || e.target === dlg) dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    dlg.showModal();
  });
}

const syncNote = () =>
  cloud.provider && cloud.status.state !== 'off'
    ? `<p>También se borrará de ${esc(cloud.provider.name)} y de tus otros dispositivos al sincronizar.</p>`
    : '';

/** Pide confirmación y elimina la canción (y la quita de los cancioneros). Devuelve si se borró. */
const names = (list) => list.map((x) => `«${esc(x.name)}»`).join(', ');

async function deleteSong(song) {
  if (noEdit(song)) return false;
  const inBooks = state.books.filter((b) => b.entries.some((e) => e.songId === song.id));
  const inGigs = state.gigs.filter((g) => g.items.some((it) => it.type === 'song' && it.songId === song.id));
  const where = [
    inBooks.length && `${plural(inBooks.length, 'cancionero', 'cancioneros')} (${names(inBooks)})`,
    inGigs.length && `${plural(inGigs.length, 'bolo', 'bolos')} (${names(inGigs)})`,
  ].filter(Boolean);
  const ok = await confirmDialog({
    title: `¿Eliminar «${song.title}»?`,
    message: `<p>Se borrará la canción con su letra y sus acordes.</p>
      ${where.length ? `<p>Está en ${where.join(' y en ')} y se quitará de ahí.</p>` : ''}
      ${syncNote()}<p><strong>No se puede deshacer.</strong></p>`,
    confirmLabel: 'Eliminar canción',
  });
  if (!ok) return false;
  state.songs = state.songs.filter((s) => s.id !== song.id);
  markDeleted(song.id);
  if (song.sharedIn) removeItem(song, 'songs');
  inBooks.forEach((b) => (b.entries = b.entries.filter((e) => e.songId !== song.id)));
  inGigs.forEach((g) => (g.items = g.items.filter((it) => !(it.type === 'song' && it.songId === song.id))));
  save(...inBooks, ...inGigs);
  toast(`«${song.title}» eliminada`);
  return true;
}

/** Pide confirmación y elimina el cancionero (las canciones se quedan). Devuelve si se borró. */
async function deleteBook(book) {
  if (noEdit(book)) return false;
  const n = bookSongs(book).length;
  const inGigs = state.gigs.filter((g) => g.items.some((it) => it.type === 'book' && it.bookId === book.id));
  const ok = await confirmDialog({
    title: `¿Eliminar el cancionero «${book.name}»?`,
    message: `<p>Se perderán su orden${n ? ` de ${plural(n, 'canción', 'canciones')}` : ''}, las secciones ocultas y los tonos propios de este cancionero.</p>
      ${inGigs.length ? `<p>Está en ${plural(inGigs.length, 'bolo', 'bolos')} (${names(inGigs)}) y se quitará de ${inGigs.length === 1 ? 'él' : 'ellos'}.</p>` : ''}
      <p>Las canciones <strong>no</strong> se borran: siguen en tu biblioteca.</p>
      ${syncNote()}<p><strong>No se puede deshacer.</strong></p>`,
    confirmLabel: 'Eliminar cancionero',
  });
  if (!ok) return false;
  state.books = state.books.filter((x) => x !== book);
  markDeleted(book.id);
  if (book.sharedIn) removeItem(book, 'books');
  inGigs.forEach((g) => (g.items = g.items.filter((it) => !(it.type === 'book' && it.bookId === book.id))));
  save(...inGigs);
  toast(`Cancionero «${book.name}» eliminado`);
  return true;
}

/** Pide confirmación y elimina el bolo (sus canciones y cancioneros se quedan). */
async function deleteGig(gig) {
  if (noEdit(gig)) return false;
  const ok = await confirmDialog({
    title: `¿Eliminar el bolo «${gig.name}»?`,
    message: `<p>Se perderán su repertorio y los tonos y secciones propios de sus canciones sueltas.</p>
      <p>Las canciones y los cancioneros <strong>no</strong> se borran.</p>
      ${syncNote()}<p><strong>No se puede deshacer.</strong></p>`,
    confirmLabel: 'Eliminar bolo',
  });
  if (!ok) return false;
  state.gigs = state.gigs.filter((x) => x !== gig);
  markDeleted(gig.id);
  if (gig.sharedIn) removeItem(gig, 'gigs');
  save();
  toast(`Bolo «${gig.name}» eliminado`);
  return true;
}

// ---------- Portada: canciones, cancioneros y bolos ----------

// Pestañas de la portada: abajo (al alcance del pulgar), como una app.
const TABS = [
  { id: 'songs', href: '#/', icon: 'note', label: 'Canciones' },
  { id: 'books', href: '#/books', icon: 'book', label: 'Cancioneros' },
  { id: 'agenda', href: '#/agenda', icon: 'calendar', label: 'Agenda' },
  { id: 'groups', href: '#/groups', icon: 'users', label: 'Grupos' },
];
/** Añadir algo: una tarjeta al principio de la lista (en lugar de un botón flotante). */
const addCard = (act, label, extra = '') => `<button class="add-card" data-act="${act}"${extra}><span class="add-ic">${ICON.plus}</span><span>${label}</span></button>`;
const tabBar = (cur) => `<nav class="tabbar" aria-label="Secciones"><span class="tab-pill" aria-hidden="true"></span>${TABS.map((t) =>
  `<a href="${t.href}" data-tab="${t.id}"${t.id === cur ? ' aria-current="page"' : ''}>${ICON[t.icon]}<span>${t.label}</span></a>`).join('')}</nav>`;
/** Ajustes, con un punto si hay algo pendiente (solicitudes de acceso). */
const settingsBtn = () => `<a class="icon-btn settings-btn" href="#/settings" aria-label="Ajustes" title="Ajustes">${ICON.gear}<span class="dot"${adminInfo?.pending ? '' : ' hidden'}></span></a>`;
const sessionBtn = () => `<button class="icon-btn" data-act="sessionmenu" aria-label="Modo sesión: unirse o volver" title="Modo sesión">${ICON.radio}</button>`;

function showHome(tab) {
  const books = tab === 'books';
  const gigs = tab === 'agenda';
  const groups = tab === 'groups';
  const cur = TABS.find((t) => t.id === tab) || TABS[0];
  document.title = tab === 'songs' ? 'ChordBook' : `${cur.label} · ChordBook`;
  app.innerHTML = `
    <header class="bar home-bar">
      <h1 class="big-title">${books || gigs || groups ? esc(cur.label) : `${ICON.note}<span>ChordBook</span>`}</h1>
      <span class="spacer"></span>
      ${sessionBtn()}
      ${cloudBtn()}
      ${settingsBtn()}
    </header>
    <main class="library home">
      <a class="live-banner" id="live" hidden></a>
      <div class="list-tools">
        <label class="search">${ICON.search}<input type="search" id="q" placeholder="${books ? 'Buscar cancionero' : gigs ? 'Buscar bolo, ensayo o lugar' : groups ? 'Buscar grupo o integrante' : 'Buscar por título o artista'}" autocomplete="off"></label>
        ${gigs ? `<a class="btn month-btn" href="#/agenda" aria-label="Ver el mes">${ICON.calendar}<span>Mes</span></a>` : ''}
        <button class="icon-btn manage-btn" data-act="manage" aria-pressed="false" aria-label="Gestionar (borrar)" title="Gestionar">${ICON.trash}</button>
      </div>
      ${books ? addCard('newbook', 'Nuevo cancionero')
        : gigs ? addCard('newgig', 'Nuevo bolo o ensayo')
          : groups ? addCard('newgroup', 'Nuevo grupo')
            : `<a class="add-card" href="#/new"><span class="add-ic">${ICON.plus}</span><span>Nueva canción</span></a>`}
      <ul class="songs" id="list"></ul>
    </main>
    ${tabBar(cur.id)}`;

  const q = $('#q');
  const list = $('#list');
  let managing = false;
  let showPast = false;
  showLiveBanner();
  // En modo «gestionar» cada elemento lleva su papelera y deja de abrirse al tocarlo.
  const withDelete = (html, id, label) =>
    managing
      ? html.replace('<li>', `<li class="manage-row" data-id="${esc(id)}">`).replace(/<\/li>$/, `<button class="icon-btn del-btn" data-act="del" aria-label="Eliminar ${esc(label)}">${ICON.trash}</button></li>`)
      : html;

  const draw = () => {
    const needle = norm(q.value.trim());
    list.classList.toggle('managing', managing);
    if (groups) {
      const items = [...state.groups]
        .filter((g) => !needle || norm(`${g.name} ${g.members.map((m) => m.name).join(' ')}`).includes(needle))
        .sort(byName);
      list.innerHTML = (items.length
        ? items.map((g) => withDelete(groupItem(g), g.id, g.name)).join('')
        : `<li class="empty">${state.groups.length ? 'No hay resultados.' : 'Aún no tienes grupos.<br>Crea tu grupo con sus integrantes y el rol de cada uno: cada cual verá la canción a su manera (acordes, bajo o su voz marcada).'}</li>`);
      return;
    }
    if (gigs) {
      // Agenda: bolos (de todos) y ensayos (de los grupos online), por fecha.
      const today = todayStr();
      const gl = state.gigs.filter((g) => !needle || norm(`${g.name} ${g.place || ''}`).includes(needle));
      const rl = rehearsalEvents().filter((e) => !needle || norm(`${e.title} ${e.sub || ''}`).includes(needle));
      const dated = [
        ...gl.filter((g) => g.date).map((g) => ({ date: g.date, time: g.time || '', html: withDelete(gigItem(g), g.id, g.name) })),
        ...rl.map((e) => ({ date: e.date, time: e.time, html: eventItem(e, true) })),
      ].sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
      const next = dated.filter((e) => e.date >= today);
      const past = dated.filter((e) => e.date < today).reverse();
      const undated = sortGigs(gl.filter((g) => !g.date));
      const head = (t) => `<li class="list-head">${esc(t)}</li>`;
      let html = '';
      if (next.length) html += head('Próximamente') + next.map((e, i) => `${i === 0 || next[i - 1].date !== e.date ? `<li class="ev-date">${esc(longDate(e.date))}</li>` : ''}${e.html}`).join('');
      if (undated.length) html += head('Sin fecha') + undated.map((g) => withDelete(gigItem(g), g.id, g.name)).join('');
      if (past.length && (needle || managing)) html += head('Anteriores') + past.map((e) => e.html).join(''); // al buscar o borrar, todo a la vista
      else if (past.length) {
        html += `<li><button class="list-more" data-act="past" aria-expanded="${showPast}">${showPast ? 'Ocultar anteriores' : `Ver anteriores (${past.length})`}</button></li>`;
        if (showPast) html += past.map((e) => e.html).join('');
      }
      list.innerHTML = html || `<li class="empty">${state.gigs.length || rl.length ? 'No hay resultados.' : 'Tu agenda está vacía.<br>Crea un bolo con su repertorio (cancioneros y canciones sueltas) o, en un grupo online, propón un ensayo.'}</li>`;
      return;
    }
    if (books) {
      const items = state.books
        .filter((b) => !needle || norm(b.name).includes(needle))
        .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
      list.innerHTML = items.length
        ? items.map((b) => withDelete(bookItem(b), b.id, b.name)).join('')
        : `<li class="empty">${state.books.length ? 'No hay resultados.' : 'Aún no tienes cancioneros.<br>Agrupa tus canciones para cada concierto o repertorio.'}</li>`;
      return;
    }
    const songs = state.songs
      .filter((s) => !needle || norm(`${s.title} ${s.artist || ''}`).includes(needle))
      .sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }));
    list.innerHTML = songs.length
      ? songs.map((s) => withDelete(songItem(s, `#/song/${encodeURIComponent(s.id)}`), s.id, s.title)).join('')
      : `<li class="empty">${state.songs.length ? 'No hay resultados.' : 'Tu libro está vacío.<br>Pulsa «Nueva canción» para empezar.'}</li>`;
  };
  q.oninput = draw;
  draw();
  refreshView = draw;
  checkAdmin();

  app.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'sessionmenu') sessionMenu();
    else if (act === 'newbook') createBook((book) => go(`#/book/${encodeURIComponent(book.id)}`));
    else if (act === 'newgig') {
      // En la agenda: un bolo o, si se puede en algún grupo online, proponer un ensayo.
      const can = state.groups.filter((g) => g.shared && canEditIn(g.id));
      const what = can.length ? await choiceDialog({ title: 'Nuevo', choices: [{ label: 'Proponer ensayo', value: 'reh' }, { label: 'Bolo', value: 'gig', kind: 'primary' }] }) : 'gig';
      if (what === 'gig') createGig();
      else if (what === 'reh') { const r = await rehearsalDialog(null, { groups: can }); if (r) go(rehearsalHref(r)); }
    } else if (act === 'newgroup') createGroup();
    else if (act === 'past') { showPast = !showPast; draw(); }
    else if (act === 'manage') {
      managing = !managing;
      b.setAttribute('aria-pressed', String(managing));
      b.innerHTML = managing ? '<span>Hecho</span>' : ICON.trash;
      b.classList.toggle('on', managing);
      draw();
    } else if (act === 'del') {
      const id = b.closest('.manage-row').dataset.id;
      const [find, del] = groups ? [findGroup, deleteGroup] : gigs ? [findGig, deleteGig] : books ? [findBook, deleteBook] : [findSong, deleteSong];
      const item = find(id);
      if (item) del(item).then((ok) => ok && draw());
    }
  };

}

/** toneAttrs: en un cancionero o bolo, el tono es un botón (data-act="tone" más estos atributos) para cambiarlo. */
/** Marca de lo que está en un grupo online. */
const groupBadge = (x) => (x.sharedIn ? ` <span class="badge">${esc(findGroup(x.sharedIn)?.name || 'grupo')}</span>` : '');

function songItem(s, href, extra = '', offset = s.viewTranspose || 0, overrides = undefined, toneAttrs = null) {
  const ctx = ctxFor(s.lines, offset, true, s.key);
  const label = ctx.hasKey ? keyLabel(ctx) : offText(offset);
  const style = ctx.hasKey ? ` style="--h:${hue(ctx.key.pc)}"` : '';
  const key = ctx.hasKey && !toneAttrs ? `<span class="key-chip"${style}>${esc(label)}</span>` : '';
  const d = durText(songDuration(s, overrides));
  const dur = d ? `<span class="dur">${d}</span>${s.artist ? ' · ' : ''}` : '';
  const btn = toneAttrs
    ? `<button class="key-chip key-btn${ctx.hasKey ? '' : ' plain'}"${style} data-act="tone" ${toneAttrs} aria-label="Tono de «${esc(s.title)}»: ${esc(label)}${offset ? ` (${esc(offText(offset))})` : ''}. Cambiar">${esc(label)}${ctx.hasKey && offset ? `<small>${esc(offText(offset))}</small>` : ''}</button>`
    : '';
  return `<li><a class="item${toneAttrs ? ' has-tone' : ''}" href="${href}">
    <div class="song-meta"><div class="song-title">${esc(s.title)}${groupBadge(s)}</div>${s.artist || extra || dur ? `<div class="song-artist">${dur}${esc(s.artist || '')}${extra}</div>` : ''}</div>
    ${key}</a>${btn}</li>`;
}

function bookItem(b) {
  const n = bookSongs(b).length;
  return `<li><a class="item" href="#/book/${encodeURIComponent(b.id)}">
    <span class="book-icon">${ICON.book}</span>
    <div class="song-meta"><div class="song-title">${esc(b.name)}${groupBadge(b)}</div><div class="song-artist">${plural(n, 'canción', 'canciones')}</div></div>
    <span class="chev-r">${ICON.next}</span></a></li>`;
}

// ---------- Un cancionero ----------

function showBook(id) {
  const book = findBook(id);
  if (!book) return go('#/books');
  let sorting = false;
  document.title = `${book.name} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="#/books" aria-label="Volver a cancioneros">${ICON.back}</a>
      <div class="bar-title"><div class="t" id="bname"></div><div class="s" id="bcount"></div></div>
      ${listenBtn()}
      <button class="icon-btn" data-act="sort" aria-pressed="false" aria-label="Ordenar y quitar canciones">${ICON.sort}</button>
      <details class="menu">
        <summary class="icon-btn" aria-label="Más opciones">${ICON.more}</summary>
        <div class="menu-pop">
          <button data-act="pasillos" role="menuitemcheckbox" aria-checked="${!!book.transitions}">Sugerir pasillos</button>
          <button data-act="bookgroup">Grupo…</button>
          <button data-act="rename">Renombrar cancionero</button>
          <button data-act="delbook" class="danger-text">Eliminar cancionero</button>
        </div>
      </details>
    </header>
    <main class="library">
      ${tip('book', `Dentro de este cancionero, el tono que elijas y las secciones que ocultes (abre una canción y pulsa ${ICON.layers}) son solo suyos: no afectan a la canción ni a otros cancioneros.`)}
      ${playRow('playrow', '#')}
      <div id="bookrole"></div>
      ${addCard('add', 'Añadir canciones')}
      <ol class="songs entries" id="list"></ol>
    </main>`;

  const list = $('#list');
  const menu = $('details.menu');
  const draw = () => {
    book.entries = book.entries.filter((e) => findSong(e.songId));
    $('#bname').textContent = book.name;
    const total = totalText(book.entries.map((e) => songDuration(findSong(e.songId), e.sections)));
    $('#bcount').textContent = [findGroup(book.groupId)?.name, plural(book.entries.length, 'canción', 'canciones'), total].filter(Boolean).join(' · ');
    $('#bookrole').innerHTML = findGroup(book.groupId) ? roleBar(placeOf(null, book), { book }) : '';
    $('#playrow').hidden = !book.entries.length;
    if (book.entries.length) $('#play').href = songHref(book.entries[0].songId, book.id);
    list.classList.toggle('sorting', sorting);
    list.innerHTML = book.entries.length
      ? book.entries.map((e, i) => {
          const s = findSong(e.songId);
          const hidden = bookHiddenCount(e);
          let extra = hidden ? `<span class="badge">${plural(hidden, 'sección oculta', 'secciones ocultas')}</span>` : '';
          if (hasOwnTone(e)) extra += '<span class="badge">tono propio</span>';
          return songItem(s, `#/book/${encodeURIComponent(book.id)}/song/${encodeURIComponent(s.id)}`, extra, effectiveOffset(s, e), e.sections, `data-i="${i}"`)
            .replace('<li>', `<li class="entry" data-i="${i}"><span class="num">${i + 1}</span>`)
            .replace('</li>', `<span class="entry-actions">
                <button class="icon-btn sm" data-act="up" aria-label="Subir"${i === 0 ? ' disabled' : ''}>${ICON.up}</button>
                <button class="icon-btn sm" data-act="down" aria-label="Bajar"${i === book.entries.length - 1 ? ' disabled' : ''}>${ICON.down}</button>
                <button class="icon-btn sm" data-act="remove" aria-label="Quitar del cancionero">${ICON.close}</button>
              </span></li>`);
        }).join('')
      : '<li class="empty">Este cancionero está vacío.<br>Pulsa «Añadir canciones» para elegirlas o crear una nueva.</li>';
  };
  draw();
  refreshView = draw;
  const lp = mountListPlayer(() => bookSeq(book), (k) => list.querySelector(`li.entry[data-i="${k}"]`));
  viewCleanup = () => lp.destroy();

  app.onclick = (e) => {
    if (menu.open && !e.target.closest('.menu')) menu.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const i = Number(b.closest('.entry')?.dataset.i);
    switch (b.dataset.act) {
      case 'listen': toggleListen(); lp.update(); break;
      case 'lplay': lp.play(Number(b.dataset.q)); break;
      case 'sort':
        sorting = !sorting;
        b.setAttribute('aria-pressed', String(sorting));
        draw();
        break;
      case 'up':
      case 'down': {
        const j = b.dataset.act === 'up' ? i - 1 : i + 1;
        [book.entries[i], book.entries[j]] = [book.entries[j], book.entries[i]];
        save(book);
        draw();
        break;
      }
      case 'remove':
        book.entries.splice(i, 1);
        save(book);
        draw();
        break;
      case 'pasillos':
        togglePasillos(book, b);
        break;
      case 'bookgroup': {
        menu.open = false;
        if (book.sharedIn) { toast(`Está en el grupo online «${findGroup(book.sharedIn)?.name || ''}»`); break; }
        const cur = book.groupId || '';
        choiceDialog({
          title: 'Grupo del cancionero',
          message: '<p>Con grupo, el cancionero se ve como cada integrante (acordes, bajo, letra, su voz subrayada) y puede decir quién canta la principal y cada voz en sus canciones.</p>',
          choices: [...[...state.groups].sort(byName).map((g) => ({ label: g.id === cur ? `✓ ${g.name}` : g.name, value: g.id })),
            { label: cur ? 'Sin grupo' : '✓ Sin grupo', value: '', kind: 'primary' }],
        }).then((v) => {
          if (v == null || v === cur) return;
          if (v) book.groupId = v; else delete book.groupId;
          // Quién canta qué era del grupo anterior.
          delete book.mainSinger;
          delete book.voiceMap;
          save(book);
          if (list.isConnected) draw();
        });
        break;
      }
      case 'as':
        chooseViewer(placeOf(null, book)).then((changed) => changed && list.isConnected && draw());
        break;
      case 'bookmain': {
        const group = findGroup(book.groupId);
        if (!group) break;
        const cur = book.mainSinger || '';
        choiceDialog({
          title: 'Quién canta la principal',
          message: `<p>En las canciones de «${esc(book.name)}», quien canta la voz principal (la que cada canción marca como principal), salvo donde se elija otra cosa (en el visor, botón Voces → Quién canta). Lo ve toda subrayada.</p>`,
          choices: [...group.members.map((m) => ({ label: m.id === cur ? `✓ ${m.name}` : m.name, value: m.id })),
            { label: cur ? 'Según cada canción' : '✓ Según cada canción', value: '', kind: 'primary' }],
        }).then((v) => {
          if (v == null || v === cur) return;
          if (v) book.mainSinger = v; else delete book.mainSinger;
          save(book);
          if (list.isConnected) draw();
        });
        break;
      }
      case 'tone': {
        const entry = book.entries[Number(b.dataset.i)];
        const song = entry && findSong(entry.songId);
        if (song) toneDialog({ song, entry, owner: book }, () => list.isConnected && draw());
        break;
      }
      case 'rename': {
        menu.open = false;
        const name = prompt('Nombre del cancionero', book.name)?.trim();
        if (name) { book.name = name; save(book); draw(); }
        break;
      }
      case 'session':
        menu.open = false;
        startSession(bookSeq(book));
        break;
      case 'delbook':
        menu.open = false;
        deleteBook(book).then((ok) => ok && go('#/books'));
        break;
      case 'add':
        checklistDialog({
          title: `Canciones de «${book.name}»`,
          empty: 'Aún no tienes canciones.',
          items: [...state.songs]
            .sort((a, c) => a.title.localeCompare(c.title, 'es', { sensitivity: 'base' }))
            .map((s) => ({ id: s.id, label: s.title, sub: s.artist, checked: book.entries.some((x) => x.songId === s.id) })),
          onToggle: (sid, checked) => {
            if (checked) book.entries.push({ songId: sid, sections: {} });
            else book.entries = book.entries.filter((x) => x.songId !== sid);
            save(book);
          },
          extra: { label: 'Nueva canción', action: () => go(`#/new/book/${encodeURIComponent(book.id)}`) },
          onClose: () => list.isConnected && draw(), // la vista puede haber cambiado ya
        });
        break;
    }
  };
}

// ---------- Bolos ----------

const findGig = (id) => state.gigs.find((g) => g.id === id);
const gigHref = (gig) => `#/gig/${encodeURIComponent(gig.id)}`;
const todayStr = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const isPast = (gig) => !!gig.date && gig.date < todayStr();

function gigDate(gig, opts = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!gig.date) return '';
  const d = new Date(`${gig.date}T12:00:00`);
  return Number.isNaN(+d) ? gig.date : d.toLocaleDateString('es-ES', opts);
}

/** Próximos primero (el más cercano arriba), luego los que no tienen fecha y al final los pasados. */
function sortGigs(list) {
  const today = todayStr();
  const rank = (g) => (!g.date ? 1 : g.date >= today ? 0 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b)
    || (rank(a) === 0 ? a.date.localeCompare(b.date) : rank(a) === 2 ? b.date.localeCompare(a.date) : 0)
    || a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
}

/**
 * Repertorio de un bolo: sus canciones en orden, con los cancioneros desplegados.
 * Cada paso dice de dónde salen el tono y las secciones (`owner`): el cancionero o el propio bolo.
 */
function gigSetlist(gig) {
  const out = [];
  gig.items.forEach((it, item) => {
    if (it.type === 'book') {
      const book = findBook(it.bookId);
      if (!book) return;
      for (const entry of book.entries) {
        const song = findSong(entry.songId);
        if (song) out.push({ song, entry, owner: book, item, gig, gigItem: it });
      }
    } else {
      const song = findSong(it.songId);
      if (song) out.push({ song, entry: it, owner: gig, item, gig });
    }
  });
  return out;
}

function gigItem(g) {
  const setlist = gigSetlist(g);
  const n = setlist.length;
  const day = g.date ? `<span class="gig-day"><b>${esc(gigDate(g, { day: 'numeric' }))}</b><small>${esc(gigDate(g, { month: 'short' }).replace('.', ''))}</small></span>` : `<span class="book-icon">${ICON.mic}</span>`;
  const when = g.date ? `${gigDate(g, { weekday: 'short' }).replace('.', '')} ${g.date.slice(0, 4)}${g.time ? ` · ${g.time}` : ''}` : '';
  const sub = [when, findGroup(g.groupId)?.name, g.place, plural(n, 'canción', 'canciones'), totalText(setlist.map((st) => songDuration(st.song, st.entry?.sections)))].filter(Boolean);
  return `<li><a class="item${isPast(g) ? ' past' : ''}" href="${gigHref(g)}">
    ${day}
    <div class="song-meta"><div class="song-title">${esc(g.name)}</div><div class="song-artist">${sub.map(esc).join(' · ')}</div></div>
    <span class="chev-r">${ICON.next}</span></a></li>`;
}

const byName = (a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
const gigFields = (g = {}) => [
  { name: 'name', label: 'Nombre', value: g.name, required: true, placeholder: 'Fiestas de San Juan' },
  { name: 'date', label: 'Fecha', type: 'date', value: g.date },
  { name: 'time', label: 'Hora', type: 'time', value: g.time },
  { name: 'place', label: 'Lugar', value: g.place, placeholder: 'Opcional' },
  ...(!g.sharedIn && (state.groups.length || findGroup(g.groupId))
    ? [{ name: 'groupId', label: 'Grupo', type: 'select', value: findGroup(g.groupId) ? g.groupId : '',
        options: [{ value: '', label: 'Sin grupo' }, ...[...state.groups].sort(byName).map((x) => ({ value: x.id, label: x.name }))] }]
    : []),
];
/** Grupo y del bolo, sin dejar la clave si no tiene. */
const setGigGroup = (gig, groupId) => { if (gig.sharedIn) return; if (groupId) gig.groupId = groupId; else delete gig.groupId; };

/** Para un bolo nuevo, el grupo del último bolo creado (o el único que haya). */
function defaultGroupId() {
  if (state.groups.length === 1) return state.groups[0].id;
  const last = [...state.gigs].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).find((g) => findGroup(g.groupId));
  return last?.groupId || '';
}

async function createGig(groupId = defaultGroupId()) {
  const v = await formDialog({ title: 'Nuevo bolo', fields: gigFields({ groupId }), submitLabel: 'Crear' });
  if (!v?.name) return;
  const gig = { id: uid(), name: v.name, date: v.date, ...(TIME_RE.test(v.time) ? { time: v.time } : {}), place: v.place, items: [], createdAt: Date.now() };
  setGigGroup(gig, v.groupId);
  state.gigs.push(gig);
  save(gig);
  go(gigHref(gig));
}

function showGig(id) {
  const gig = findGig(id);
  if (!gig) return go('#/gigs');
  let sorting = false;
  document.title = `${gig.name} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="#/agenda" aria-label="Volver a la agenda">${ICON.back}</a>
      <div class="bar-title"><div class="t" id="gname"></div><div class="s" id="ginfo"></div></div>
      ${listenBtn()}
      <button class="icon-btn" data-act="sort" aria-pressed="false" aria-label="Ordenar y quitar del bolo">${ICON.sort}</button>
      <details class="menu">
        <summary class="icon-btn" aria-label="Más opciones">${ICON.more}</summary>
        <div class="menu-pop">
          <button data-act="pasillos" role="menuitemcheckbox" aria-checked="${!!gig.transitions}">Sugerir pasillos</button>
          <button data-act="tuner">Afinador</button>
          <button data-act="editgig">Nombre, fecha, lugar y grupo</button>
          <button data-act="delgig" class="danger-text">Eliminar bolo</button>
        </div>
      </details>
    </header>
    <main class="library">
      ${tip('gig', `Los cancioneros suenan con sus tonos y secciones. Las canciones sueltas pueden tener tono y secciones propios en este bolo (abre una y pulsa ${ICON.layers}).`)}
      ${playRow('playrow', '#')}
      <div id="gigrole"></div>
      ${addCard('add', 'Añadir canciones o cancioneros')}
      <ol class="songs entries gig-items" id="list"></ol>
    </main>`;

  const list = $('#list');
  const menu = $('details.menu');
  const actions = (i) => `<span class="entry-actions">
      <button class="icon-btn sm" data-act="up" aria-label="Subir"${i === 0 ? ' disabled' : ''}>${ICON.up}</button>
      <button class="icon-btn sm" data-act="down" aria-label="Bajar"${i === gig.items.length - 1 ? ' disabled' : ''}>${ICON.down}</button>
      <button class="icon-btn sm" data-act="remove" aria-label="Quitar del bolo">${ICON.close}</button>
    </span>`;

  const draw = () => {
    const setlist = gigSetlist(gig);
    $('#gname').textContent = gig.name;
    const total = totalText(setlist.map((st) => songDuration(st.song, st.entry?.sections)));
    $('#ginfo').textContent = [findGroup(gig.groupId)?.name, gigDate(gig), gig.place, plural(setlist.length, 'canción', 'canciones'), total].filter(Boolean).join(' · ');
    $('#gigrole').innerHTML = roleBar(placeOf(gig));
    $('#playrow').hidden = !setlist.length;
    $('#play').href = `${gigHref(gig)}/play/1`;
    list.classList.toggle('sorting', sorting);
    let n = 0;
    const songRow = (step, extra = '') => {
      n++;
      if (step.gigItem && Number.isFinite(step.gigItem.tones?.[step.song.id])) extra += '<span class="badge">tono del bolo</span>';
      return songItem(step.song, `${gigHref(gig)}/play/${n}`, extra, stepOffset(step), step.entry?.sections, `data-n="${n - 1}"`)
        .replace('<li>', `<li class="entry"><span class="num">${n}</span>`);
    };
    list.innerHTML = gig.items.length
      ? gig.items.map((it, i) => {
          if (it.type === 'book') {
            const book = findBook(it.bookId);
            const steps = book ? setlist.filter((st) => st.item === i) : [];
            const head = book
              ? `<a class="item" href="#/book/${encodeURIComponent(book.id)}"><span class="book-icon">${ICON.book}</span>
                  <div class="song-meta"><div class="song-title">${esc(book.name)}</div><div class="song-artist">Cancionero · ${plural(steps.length, 'canción', 'canciones')}</div></div></a>`
              : '<div class="item missing"><div class="song-meta"><div class="song-title">Cancionero no disponible</div><div class="song-artist">Se borró o aún no ha llegado de la nube</div></div></div>';
            return `<li class="gig-block" data-i="${i}"><div class="entry">${head}${actions(i)}</div>
              ${steps.length ? `<ol class="songs entries">${steps.map((st) => songRow(st)).join('')}</ol>` : ''}</li>`;
          }
          const step = setlist.find((st) => st.item === i);
          if (!step) return `<li class="gig-block" data-i="${i}"><div class="entry"><div class="item missing"><div class="song-meta"><div class="song-title">Canción no disponible</div></div></div>${actions(i)}</div></li>`;
          const hidden = bookHiddenCount(it);
          let extra = hidden ? `<span class="badge">${plural(hidden, 'sección oculta', 'secciones ocultas')}</span>` : '';
          if (hasOwnTone(it)) extra += '<span class="badge">tono propio</span>';
          return songRow(step, extra).replace('<li class="entry">', `<li class="gig-block" data-i="${i}"><div class="entry">`).replace(/<\/li>$/, `${actions(i)}</div></li>`);
        }).join('')
      : '<li class="empty">Este bolo está vacío.<br>Pulsa «Añadir» para meter cancioneros o canciones sueltas.</li>';
  };
  draw();
  refreshView = draw;
  const lp = mountListPlayer(() => gigSeq(gig), (k) => list.querySelector(`[data-act=tone][data-n="${k}"]`)?.closest('li'));
  viewCleanup = () => lp.destroy();

  const addBooks = () => checklistDialog({
    title: `Cancioneros de «${gig.name}»`,
    empty: 'Aún no tienes cancioneros.',
    items: [...state.books]
      .sort((a, c) => a.name.localeCompare(c.name, 'es', { sensitivity: 'base' }))
      .map((b) => ({ id: b.id, label: b.name, sub: plural(bookSongs(b).length, 'canción', 'canciones'), checked: gig.items.some((x) => x.type === 'book' && x.bookId === b.id) })),
    onToggle: (bid, checked) => {
      if (checked) gig.items.push({ type: 'book', bookId: bid });
      else gig.items = gig.items.filter((x) => !(x.type === 'book' && x.bookId === bid));
      save(gig);
    },
    onClose: () => list.isConnected && draw(),
  });
  const addSongs = () => checklistDialog({
    title: `Canciones sueltas de «${gig.name}»`,
    empty: 'Aún no tienes canciones.',
    items: [...state.songs]
      .sort((a, c) => a.title.localeCompare(c.title, 'es', { sensitivity: 'base' }))
      .map((s) => ({ id: s.id, label: s.title, sub: s.artist, checked: gig.items.some((x) => x.type === 'song' && x.songId === s.id) })),
    onToggle: (sid, checked) => {
      if (checked) gig.items.push({ type: 'song', songId: sid, sections: {} });
      else gig.items = gig.items.filter((x) => !(x.type === 'song' && x.songId === sid));
      save(gig);
    },
    extra: { label: 'Nueva canción', action: () => go(`#/new/gig/${encodeURIComponent(gig.id)}`) },
    onClose: () => list.isConnected && draw(),
  });

  app.onclick = async (e) => {
    if (menu.open && !e.target.closest('.menu')) menu.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const i = Number(b.closest('.gig-block')?.dataset.i);
    switch (b.dataset.act) {
      case 'listen': toggleListen(); lp.update(); break;
      case 'lplay': lp.play(Number(b.dataset.q)); break;
      case 'sort':
        sorting = !sorting;
        b.setAttribute('aria-pressed', String(sorting));
        draw();
        break;
      case 'up':
      case 'down': {
        const j = b.dataset.act === 'up' ? i - 1 : i + 1;
        [gig.items[i], gig.items[j]] = [gig.items[j], gig.items[i]];
        save(gig);
        draw();
        break;
      }
      case 'remove':
        gig.items.splice(i, 1);
        save(gig);
        draw();
        break;
      case 'pasillos':
        togglePasillos(gig, b);
        break;
      case 'as':
        chooseViewer(placeOf(gig)).then((changed) => changed && list.isConnected && draw());
        break;
      case 'tone': {
        const step = gigSetlist(gig)[Number(b.dataset.n)];
        if (step) toneDialog(step, () => list.isConnected && draw());
        break;
      }
      case 'tuner':
        menu.open = false;
        openTuner();
        break;
      case 'editgig': {
        menu.open = false;
        const v = await formDialog({ title: 'Datos del bolo', fields: gigFields(gig) });
        if (v?.name && list.isConnected) {
          Object.assign(gig, { name: v.name, date: v.date, place: v.place });
          if (TIME_RE.test(v.time)) gig.time = v.time; else delete gig.time;
          setGigGroup(gig, v.groupId);
          save(gig);
          document.title = `${gig.name} · ChordBook`;
          draw();
        }
        break;
      }
      case 'session':
        menu.open = false;
        startSession(gigSeq(gig));
        break;
      case 'delgig':
        menu.open = false;
        deleteGig(gig).then((ok) => ok && go('#/gigs'));
        break;
      case 'add': {
        const what = await choiceDialog({
          title: `Añadir a «${gig.name}»`,
          choices: [
            { label: 'Cancelar', value: null },
            { label: 'Crear una canción nueva', value: 'new' },
            { label: 'Canciones sueltas', value: 'songs' },
            { label: 'Cancioneros', value: 'books', kind: 'primary' },
          ],
        });
        if (!list.isConnected) break;
        if (what === 'books') addBooks();
        else if (what === 'songs') addSongs();
        else if (what === 'new') go(`#/new/gig/${encodeURIComponent(gig.id)}`);
        break;
      }
    }
  };
}

// ---------- Grupos ----------

const groupHref = (g) => `#/group/${encodeURIComponent(g.id)}`;
const roleChip = (r) => `<span class="role-chip">${esc(r.name)}</span>`;
const roleChips = (group, ids) => ids.map((id) => roleOf(group, id)).filter(Boolean).map(roleChip).join('');

/** Instrumento o voz del grupo: nombre y qué ve. */
function roleDialog(group, role = null) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm form-dlg member-dlg';
    const kind = role?.kind || 'chords';
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${role ? esc(role.name) : `Nuevo en «${esc(group.name)}»`}</h2>
        <label class="form-field"><span>Nombre</span><input name="name" value="${esc(role?.name || '')}" required autocomplete="off" placeholder="Guitarra, Teclado, Coros…"${role ? '' : ' autofocus'}></label>
        <label class="form-field"><span>Emoji</span><input name="emoji" class="emoji-in" value="${esc(role?.emoji || '')}" autocomplete="off" maxlength="16" placeholder="${esc(roleLook(role || { kind }).emoji)}"></label>
        <div class="emoji-pick" role="group" aria-label="Elegir emoji">${EMOJIS.map((e) => `<button type="button" class="emoji-opt" data-emo="${e}">${e}</button>`).join('')}</div>
        <fieldset class="role-opts"><legend>Qué ve en las canciones</legend>
          <div class="role-row">${Object.entries(KINDS).map(([k, label]) => `<label class="role-opt"><input type="radio" name="kind" value="${k}"${k === kind ? ' checked' : ''}><span>${esc(label)}</span></label>`).join('')}</div>
        </fieldset>
        <p class="muted small">«Voz»: canta. Qué voz de cada canción (Voz 1, Voz 2…) se dice en cada integrante (su voz habitual) o en la propia canción.</p>
        <div class="confirm-actions${role ? ' with-del' : ''}">
          ${role ? '<button class="btn danger-text" type="button" data-r="del">Quitar</button>' : ''}
          <button class="btn" type="button" data-r="cancel">Cancelar</button>
          <button class="btn primary" type="submit">${role ? 'Guardar' : 'Añadir'}</button>
        </div>
      </form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    let result = null;
    form.addEventListener('submit', () => {
      result = { name: form.elements.name.value.trim(), kind: form.elements.kind.value, emoji: form.elements.emoji.value.trim() };
    });
    dlg.addEventListener('click', (e) => {
      const emo = e.target.closest('[data-emo]');
      if (emo) { form.elements.emoji.value = emo.dataset.emo; return; }
      if (e.target.closest('[data-r=del]')) { result = { remove: true }; dlg.close(); }
      else if (e.target.closest('[data-r=cancel]') || e.target === dlg) dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    dlg.showModal();
  });
}

function groupItem(g) {
  const n = g.members.length;
  return `<li><a class="item" href="${groupHref(g)}">
    <span class="book-icon">${ICON.users}</span>
    <div class="song-meta"><div class="song-title">${esc(g.name)}${g.shared ? ' <span class="badge">online</span>' : ''}</div><div class="song-artist">${n ? `${plural(n, 'integrante', 'integrantes')} · ${esc(g.members.map((m) => m.name).join(', '))}` : 'Sin integrantes'}</div></div>
    <span class="chev-r">${ICON.next}</span></a></li>`;
}

// ---------- Grupos online (Firebase de ChordBook) ----------
// Un grupo online (shared: true) vive en chordbook_groups/{id}: lo ven solo sus integrantes,
// cada uno con el correo de su cuenta de Google. Los admins del grupo lo cambian; los demás
// lo ven. Aquí se guarda una copia para verlo sin conexión.

const myEmail = () => (cloud.provider?.id === 'firebase' && providers.firebase.isConnected() ? providers.firebase.email : '');
/** Mi integrante en un grupo online (por el correo de la cuenta conectada). */
const myMember = (g) => (g?.shared ? g.members.find((m) => m.email && m.email === myEmail()) || null : null);
/** ¿Puedo cambiar el grupo (integrantes, instrumentos, nombre)? Los de este dispositivo, siempre. */
const canManage = (g) => !g?.shared || !!myMember(g)?.admin;
/** Un administrador de ChordBook conectado puede crear grupos online. */
const canCreateOnline = () => !!myEmail() && !!adminInfo?.admin;
/** Integrante que «soy yo» en un grupo: el elegido en este dispositivo o, en uno online, el de mi correo. */
function meId(g) {
  const chosen = state.settings.me?.[g.id];
  return chosen ?? myMember(g)?.id ?? null;
}

let stopShared = null;
/** Escucha los grupos online de la cuenta conectada (o deja de hacerlo y los quita si se desconecta). */
function watchShared() {
  watchRemote();
  syncAcctStems();
  const on = cloud.provider?.id === 'firebase' && providers.firebase.configured;
  if (on && !stopShared) {
    stopShared = providers.firebase.groups.watch((list) => { if (list) applyShared(list); });
    pullStems(true);
  } else if (!on && stopShared) {
    stopShared();
    stopShared = null;
    if (state.groups.some((g) => g.shared)) {
      state.groups = state.groups.filter((g) => !g.shared);
      persistLocal();
      refreshView?.();
    }
    watchItems();
  }
}

function applyShared(list) {
  const was = JSON.stringify(state.groups.filter((g) => g.shared));
  const incoming = list.map((d) => ({ ...sanitizeGroup(d), shared: true }));
  const ids = new Set(incoming.map((g) => g.id));
  const byId = new Map(state.groups.map((g) => [g.id, g]));
  const next = state.groups.filter((g) => !g.shared && !ids.has(g.id));
  for (const it of incoming) {
    const cur = byId.get(it.id);
    if (cur) { for (const k of Object.keys(cur)) delete cur[k]; next.push(Object.assign(cur, it)); } else next.push(it);
  }
  state.groups = next;
  watchItems();
  syncShare();
  if (JSON.stringify(state.groups.filter((g) => g.shared)) === was) return;
  persistLocal();
  refreshView?.();
}

/** Grupo online o algo que está en uno: vive en Firestore, no en la copia personal. */
function isOnline(x) { return !!(x?.shared || x?.sharedIn); }
/** ¿Puedo crear, cambiar y borrar lo de ese grupo online? */
function canEditIn(gid) {
  const m = myMember(findGroup(gid));
  return !!(m && (m.edit || m.admin));
}
/** Lo que puede haber en un grupo online (los ensayos, solo allí). */
const ITEM_KINDS = ['songs', 'books', 'gigs', 'rehearsals'];
const kindOf = (x) => ITEM_KINDS.find((c) => state[c].includes(x)) || null;

// Lo último que dijo la nube de cada cosa de un grupo (para deshacer lo que no se puede guardar).
const sharedCache = new Map();
// Lo que hay guardado de los grupos es lo último que llegó de la nube.
for (const c of ['songs', 'books', 'gigs', 'rehearsals']) for (const x of state[c] || []) if (x.sharedIn) sharedCache.set(x.id, JSON.stringify(x));
function revertShared(x) {
  const json = sharedCache.get(x.id);
  if (!json) return;
  for (const k of Object.keys(x)) delete x[k];
  Object.assign(x, JSON.parse(json), { sharedIn: x.sharedIn ?? JSON.parse(json).sharedIn });
}

/** Lo que va con algo al moverlo a un grupo: las canciones de un cancionero; los cancioneros y canciones de un bolo. */
function withContents(x, c, out = new Map()) {
  if (!x || out.has(x.id)) return out;
  out.set(x.id, { x, c });
  if (c === 'books') for (const e of x.entries) withContents(findSong(e.songId), 'songs', out);
  if (c === 'gigs') for (const it of x.items) it.type === 'book' ? withContents(findBook(it.bookId), 'books', out) : withContents(findSong(it.songId), 'songs', out);
  return out;
}

/**
 * Un cancionero o bolo de un grupo online es del grupo, con todo lo que lleva: lo que aún sea
 * personal se mueve allí (si puedo editar en él). Devuelve lo movido.
 */
function moveIntoGroups(touched) {
  const moved = new Set();
  let other = 0;
  for (const o of touched) {
    const c = kindOf(o);
    if (c !== 'books' && c !== 'gigs') continue;
    const gid = o.sharedIn || (findGroup(o.groupId)?.shared ? o.groupId : null);
    if (!gid || !canEditIn(gid)) continue;
    for (const { x } of withContents(o, c).values()) {
      if (x.sharedIn === gid) continue;
      if (x.sharedIn) { other++; continue; } // ya está en otro grupo online
      x.sharedIn = gid;
      delete x.demo;
      state.deleted[x.id] = Date.now(); // fuera de la copia personal
      moved.add(x);
    }
  }
  if (moved.size) {
    const g = findGroup([...moved][0].sharedIn);
    const n = [...moved].filter((x) => kindOf(x) === 'songs').length;
    toast(`Movido a «${g?.name}»${n ? ` (con ${plural(n, 'canción', 'canciones')})` : ''}: lo ven sus integrantes.${other ? ` ${other} ya estaba${other === 1 ? '' : 'n'} en otro grupo.` : ''}`);
  }
  return moved;
}

async function pushItem(x) {
  const c = kindOf(x);
  if (!c || !x.sharedIn) return;
  const { sharedIn, ...data } = x;
  try {
    await providers.firebase.items.save(sharedIn, c, data);
    sharedCache.set(x.id, JSON.stringify(x));
  } catch (e) {
    if (e?.code === 'permission-denied') { revertShared(x); persistLocal(); refreshView?.(); }
    toast(e?.code === 'permission-denied' ? 'No tienes permiso de edición en ese grupo.' : `No se pudo guardar en el grupo: ${e?.message || e}`);
  }
}

/** Borrar algo de un grupo online (si se puede). */
async function removeItem(x, kind) {
  try { await providers.firebase.items.remove(x.sharedIn, x.id, kind); } catch (e) { toast(`No se pudo borrar del grupo: ${e?.message || e}`); }
}
const noEdit = (x) => {
  if (!x?.sharedIn || canEditIn(x.sharedIn)) return false;
  toast(`Solo puedes ver lo de «${findGroup(x.sharedIn)?.name || 'el grupo'}»: no tienes permiso de edición.`);
  return true;
};

// Respuestas a los ensayos de cada grupo: { gid: [{ rid, voter, answers }] }. Con copia en el
// dispositivo para verlas sin conexión.
const VOTES_KEY = 'chordbook.votes';
let votesBy = (() => { try { return JSON.parse(kv.get(VOTES_KEY)) || {}; } catch { return {}; } })();
const voteWatchers = new Map();
const votesOf = (r) => { watchVotes(r.groupId); return (votesBy[r.groupId] || []).filter((v) => v.rid === r.id); };
function applyVotes(gid, list) {
  const next = list.filter((v) => v && typeof v.rid === 'string' && typeof v.voter === 'string').map(({ rid, voter, answers }) => ({ rid, voter, answers: answers || {} }));
  if (JSON.stringify(next) === JSON.stringify(votesBy[gid] || [])) return;
  votesBy = { ...votesBy, [gid]: next };
  kv.set(VOTES_KEY, JSON.stringify(votesBy)).catch(() => {});
  refreshView?.();
}

// ---------- Comentarios ----------
// Públicos: van en la canción (los ve quien la tenga; los pone quien puede editarla).
// Del grupo: solo se ven dentro del grupo (en sus cancioneros, bolos y sesiones); en un grupo
// online van en chordbook_groups/{id}/notes y los pone cualquier integrante; si no, en el grupo.
const NOTES_KEY = 'chordbook.notes';
let notesBy = (() => { try { return JSON.parse(kv.get(NOTES_KEY)) || {}; } catch { return {}; } })();
const noteWatchers = new Map();
const COMMENT_MAX = 500;
function sanitizeComment(c) {
  if (!c || typeof c.text !== 'string' || !c.text.trim()) return null;
  return {
    id: typeof c.id === 'string' && c.id ? c.id : uid(),
    key: typeof c.key === 'string' ? c.key : '',
    text: c.text.trim().slice(0, COMMENT_MAX),
    ...(typeof c.by === 'string' && c.by ? { by: c.by } : {}),
    ...(typeof c.name === 'string' && c.name ? { name: c.name } : {}),
    at: Number(c.at) || 0,
  };
}
const sanitizeComments = (list) => (Array.isArray(list) ? list.map(sanitizeComment).filter(Boolean) : []);
function applyNotes(gid, list) {
  const next = list.filter((n) => n && typeof n.songId === 'string')
    .map((n) => ({ ...sanitizeComment({ ...n, at: providers.firebase.millis(n.at) }), songId: n.songId }))
    .filter((n) => n.text);
  if (JSON.stringify(next) === JSON.stringify(notesBy[gid] || [])) return;
  notesBy = { ...notesBy, [gid]: next };
  kv.set(NOTES_KEY, JSON.stringify(notesBy)).catch(() => {});
  refreshView?.();
}
/** Comentarios del grupo para una canción. */
const groupComments = (group, songId) => (group?.shared
  ? (watchNotes(group.id), (notesBy[group.id] || []).filter((n) => n.songId === songId))
  : group?.comments?.[songId] || []);
/** Todos los comentarios de una canción en un sitio, cada uno con su tipo: 'pub' o 'grp'. */
function commentsFor(song, place) {
  const pub = (song.comments || []).map((c) => ({ ...c, kind: 'pub' }));
  const grp = place?.group ? groupComments(place.group, song.id).map((c) => ({ ...c, kind: 'grp', group: place.group.name })) : [];
  return [...pub, ...grp].sort((a, b) => (a.at || 0) - (b.at || 0));
}
/** Lo que necesita renderSheet: comentarios por línea y los generales (o de líneas que ya no están). */
function notesView(song, list, mode = false) {
  if (!list.length && !mode) return null;
  const keys = lineKeys(song.lines);
  const known = new Set(keys.values());
  const byKey = new Map();
  const top = [];
  for (const c of list) {
    if (c.key && known.has(c.key)) byKey.set(c.key, [...(byKey.get(c.key) || []), c]);
    else top.push(c);
  }
  return { keys, byKey, top, mode };
}
const commentWho = (c) => c.name || (c.by ? c.by.split('@')[0] : '');
function commentHtml(c) {
  const where = c.kind === 'grp' ? c.group || 'Grupo' : 'Público';
  const who = commentWho(c);
  return `<div class="cmt ${c.kind}" data-act="cmt" data-cid="${esc(c.id)}" data-kind="${c.kind}">${ICON.comment}<span class="cmt-t">${esc(c.text)}</span><small class="cmt-by">${esc(where)}${who ? ` · ${esc(who)}` : ''}</small></div>`;
}
/** ¿Puedo poner comentarios públicos (en la canción) o del grupo? */
const canCommentPub = (song) => !song.sharedIn || canEditIn(song.sharedIn);
const canCommentGrp = (group) => !!group && (!group.shared || !!myMember(group));
/** ¿Puedo cambiar (o borrar) este comentario? */
function commentRights(c, song, group) {
  if (c.kind === 'pub') { const ok = canCommentPub(song); return { edit: ok, remove: ok }; }
  if (!group?.shared) return { edit: true, remove: true };
  const mine = !!myEmail() && c.by === myEmail();
  return { edit: mine, remove: mine || canEditIn(group.id) };
}
/** Nombre con el que firmo un comentario aquí. */
const commentName = (place) => myMember(place?.group)?.name || viewerOf(place).member?.name || '';

/** Guarda (o borra, con text null) un comentario. Devuelve true si cambia algo. */
async function storeComment(song, place, kind, c, text) {
  const group = place?.group || null;
  if (kind === 'pub') {
    if (noEdit(song)) return false;
    const list = (song.comments || []).filter((x) => x.id !== c.id);
    if (text != null) list.push(sanitizeComment({ ...c, text, at: c.at || Date.now() }));
    if (list.length) song.comments = list; else delete song.comments;
    save(song);
    return true;
  }
  if (!group) return false;
  if (group.shared) {
    const others = (notesBy[group.id] || []).filter((x) => x.id !== c.id);
    const mine = text != null ? { ...sanitizeComment({ ...c, text, by: myEmail(), at: c.at || Date.now() }), songId: song.id } : null;
    notesBy = { ...notesBy, [group.id]: mine ? [...others, mine] : others };
    try {
      if (mine) await providers.firebase.notes.set(group.id, { id: mine.id, songId: song.id, key: mine.key, text: mine.text, name: mine.name || '' });
      else await providers.firebase.notes.remove(group.id, c.id);
    } catch (e) { toast(`No se pudo guardar el comentario: ${e?.message || e}`); }
    return true;
  }
  const all = { ...group.comments };
  const list = (all[song.id] || []).filter((x) => x.id !== c.id);
  if (text != null) list.push(sanitizeComment({ ...c, text, at: c.at || Date.now() }));
  if (list.length) all[song.id] = list; else delete all[song.id];
  if (Object.keys(all).length) group.comments = all; else delete group.comments;
  save(group);
  return true;
}

/** Nuevo comentario en la línea key ('' = de toda la canción). Devuelve true si se guarda. */
async function newCommentDialog(song, place, key) {
  const group = place?.group || null;
  const pub = canCommentPub(song);
  const grp = canCommentGrp(group);
  if (!pub && !grp) { toast('Aquí solo puedes ver: no tienes permiso para comentar.'); return false; }
  const options = [
    ...(grp ? [{ value: 'grp', label: `Del grupo «${group.name}» (solo lo ve el grupo)` }] : []),
    ...(pub ? [{ value: 'pub', label: 'Público (va con la canción)' }] : []),
  ];
  const line = key ? key.slice(key.indexOf('|') + 1) : '';
  const v = await formDialog({
    title: line ? `Comentario: «${line.length > 40 ? `${line.slice(0, 40)}…` : line}»` : 'Comentario de la canción',
    fields: [
      { name: 'text', label: 'Comentario', type: 'textarea', required: true, max: COMMENT_MAX },
      ...(options.length > 1 ? [{ name: 'kind', label: 'Quién lo ve', type: 'select', options, value: state.settings.commentKind === 'pub' && pub ? 'pub' : options[0].value }] : []),
    ],
  });
  if (!v?.text) return false;
  const kind = v.kind || options[0].value;
  if (options.length > 1) { state.settings.commentKind = kind; persistLocal(); }
  const name = commentName(place);
  return storeComment(song, place, kind, { id: uid(), key, ...(name ? { name } : {}) }, v.text);
}

/** Tocar un comentario: cambiarlo o borrarlo (si se puede). */
async function commentDialog(song, place, id, kind) {
  const c = commentsFor(song, place).find((x) => x.id === id && x.kind === kind);
  if (!c) return false;
  const rights = commentRights(c, song, place?.group);
  const who = commentWho(c);
  const r = await choiceDialog({
    title: c.kind === 'pub' ? 'Comentario público' : `Comentario del grupo «${place.group.name}»`,
    message: `<p class="cmt-quote">${esc(c.text)}</p>${who ? `<p class="muted small">${esc(who)}</p>` : ''}`,
    choices: [
      ...(rights.remove ? [{ label: 'Borrar', value: 'del', kind: 'danger' }] : []),
      ...(rights.edit ? [{ label: 'Cambiar', value: 'edit' }] : []),
      { label: 'Cerrar', value: null, kind: 'primary' },
    ],
  });
  if (r === 'del') return storeComment(song, place, c.kind, c, null);
  if (r !== 'edit') return false;
  const v = await formDialog({ title: 'Cambiar comentario', fields: [{ name: 'text', label: 'Comentario', type: 'textarea', required: true, max: COMMENT_MAX, value: c.text }] });
  if (!v?.text || v.text === c.text) return false;
  const { kind: _k, group: _g, ...plain } = c;
  return storeComment(song, place, c.kind, plain, v.text);
}

/** Empieza a escuchar las respuestas a los ensayos de un grupo online (una vez; luego, solo cambios). */
function watchVotes(gid) {
  if (!gid || voteWatchers.has(gid) || !stopShared || !findGroup(gid)?.shared) return;
  voteWatchers.set(gid, providers.firebase.votes.watch(gid, (list) => { if (list) applyVotes(gid, list); }));
}
/** Igual con los comentarios del grupo. */
function watchNotes(gid) {
  if (!gid || noteWatchers.has(gid) || !stopShared || !findGroup(gid)?.shared) return;
  noteWatchers.set(gid, providers.firebase.notes.watch(gid, (list) => { if (list) applyNotes(gid, list); }));
}

// Escucha lo que hay en cada grupo online (canciones, cancioneros, bolos, ensayos).
const itemWatchers = new Map(); // gid → parar
function watchItems() {
  const gids = new Set(state.groups.filter((g) => g.shared).map((g) => g.id));
  for (const [gid, stop] of itemWatchers) {
    if (gids.has(gid)) continue;
    stop();
    itemWatchers.delete(gid);
  }
  for (const gid of gids) {
    if (itemWatchers.has(gid) || !stopShared) continue;
    // Desde la última vez: solo lo cambiado (si aquí no hay nada del grupo, todo).
    const have = ITEM_KINDS.some((c) => state[c].some((x) => x.sharedIn === gid));
    const since = have ? itemsSince[gid] || 0 : 0;
    itemWatchers.set(gid, providers.firebase.items.watch(gid, since, (list) => { if (list) applyItems(gid, list, !since); }));
  }
  // Respuestas a ensayos y comentarios del grupo: se escuchan solo cuando hacen falta
  // (watchVotes / watchNotes, al abrir la agenda, un ensayo o una canción del grupo).
  for (const [gid, stop] of voteWatchers) if (!gids.has(gid)) { stop(); voteWatchers.delete(gid); delete votesBy[gid]; }
  for (const [gid, stop] of noteWatchers) if (!gids.has(gid)) { stop(); noteWatchers.delete(gid); delete notesBy[gid]; }
  // Lo de grupos de los que ya no soy (o al desconectar) se quita del dispositivo.
  let gone = false;
  for (const c of ITEM_KINDS) {
    const keep = state[c].filter((x) => !x.sharedIn || gids.has(x.sharedIn));
    if (keep.length !== state[c].length) { state[c] = keep; gone = true; }
  }
  for (const gid of Object.keys(itemsSince)) if (!gids.has(gid) && stopShared) { delete itemsSince[gid]; gone = true; }
  if (gone) { persistLocal(); saveSince(); refreshView?.(); }
}

// Hasta cuándo tengo lo de cada grupo (hora del servidor, ms): al abrir, solo se lee lo posterior.
const SINCE_KEY = 'chordbook.itemsSince';
const itemsSince = (() => { try { return JSON.parse(kv.get(SINCE_KEY)) || {}; } catch { return {}; } })();
const saveSince = () => kv.set(SINCE_KEY, JSON.stringify(itemsSince)).catch(() => {});

/**
 * Lo que llega de un grupo. full: es todo lo que hay (lo que no venga, ya no está); si no, solo
 * lo cambiado desde la última vez (los borrados llegan como { deleted: true }).
 */
function applyItems(gid, docs, full) {
  const mine = (c) => state[c].filter((x) => x.sharedIn === gid);
  const before = JSON.stringify(ITEM_KINDS.map(mine));
  const incoming = Object.fromEntries(ITEM_KINDS.map((c) => [c, []]));
  const gone = new Set();
  let newest = itemsSince[gid] || 0;
  for (const d of docs) {
    if (!d.pending && d.ms > newest) newest = d.ms;
    if (d.deleted) { gone.add(d.id); continue; }
    if (!incoming[d.kind]) continue;
    try {
      const x = { ...SANITIZE[d.kind](JSON.parse(d.json)), sharedIn: gid };
      sharedCache.set(x.id, JSON.stringify(x));
      incoming[d.kind].push(x);
    } catch { /* documento roto: se ignora */ }
  }
  if (newest !== itemsSince[gid]) { itemsSince[gid] = newest; saveSince(); }
  for (const c of ITEM_KINDS) {
    const ids = new Set(incoming[c].map((x) => x.id));
    const byId = new Map(state[c].map((x) => [x.id, x]));
    const next = state[c].filter((x) => !ids.has(x.id) && !(x.sharedIn === gid && (full || gone.has(x.id))));
    for (const it of incoming[c]) {
      const cur = byId.get(it.id);
      if (cur) { for (const k of Object.keys(cur)) delete cur[k]; next.push(Object.assign(cur, it)); } else next.push(it);
    }
    state[c] = next;
  }
  if (JSON.stringify(ITEM_KINDS.map(mine)) === before) return;
  persistLocal();
  refreshView?.();
}

async function pushShared(g) {
  try {
    await providers.firebase.groups.save(g);
  } catch (e) {
    toast(e?.code === 'permission-denied' ? `No puedes cambiar «${g.name}»: solo sus admins.` : `No se pudo guardar «${g.name}» en la nube: ${e?.message || e}`);
  }
}

/** Tras poner correos en un grupo online: a quien no tiene acceso a ChordBook se le da (si soy administrador) o se pide. */
async function ensureAccess(g, emails) {
  const fb = providers.firebase;
  const pending = [];
  for (const e of emails) {
    if (!e || e === myEmail()) continue;
    try {
      if (await fb.groups.hasAccess(e)) continue;
      if (adminInfo?.admin) await fb.admin.add(e, false);
      else { await fb.groups.requestAccess(e, g); pending.push(e); }
    } catch (err) { toast(`No se pudo comprobar el acceso de ${e}: ${err?.message || err}`); }
  }
  if (pending.length) toast(`${pending.join(', ')} aún no ${pending.length === 1 ? 'tiene' : 'tienen'} acceso a ChordBook: se ha pedido a un administrador.`);
}

async function createGroup() {
  const online = canCreateOnline();
  const v = await formDialog({
    title: 'Nuevo grupo',
    fields: [
      { name: 'name', label: 'Nombre', required: true, placeholder: 'Los del local' },
      ...(online ? [
        { name: 'where', label: 'Dónde', type: 'select', value: 'online', options: [{ value: 'online', label: 'Online: lo ven sus integrantes' }, { value: 'local', label: 'Solo en este dispositivo' }] },
        { name: 'me', label: 'Tu nombre en el grupo', placeholder: 'Opcional' },
      ] : []),
    ],
    submitLabel: 'Crear',
  });
  if (!v?.name) return;
  const group = { id: uid(), name: v.name, roles: defaultRoles(), members: [], voiceModel: 2, createdAt: Date.now() };
  if (online && v.where === 'online') {
    group.shared = true;
    group.members.push({ id: uid(), name: v.me || myEmail().split('@')[0], roles: [], email: myEmail(), admin: true, edit: true });
  }
  state.groups.push(group);
  save(group);
  go(groupHref(group));
}

/** Pasa un grupo de este dispositivo a online: hace falta el correo de cada integrante. */
async function shareGroup(group) {
  const mine = state.settings.me?.[group.id];
  const v = await formDialog({
    title: `Pasar «${group.name}» a online`,
    fields: group.members.map((m) => ({ name: `e_${m.id}`, label: `Correo de ${m.name}`, type: 'email', value: m.id === mine ? myEmail() : m.email || '', placeholder: 'En blanco: se pone luego' })),
    submitLabel: 'Pasar a online',
  });
  if (!v) return;
  const emails = group.members.map((m) => String(v[`e_${m.id}`] || '').trim().toLowerCase());
  if (emails.some((e) => e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) return toast('Algún correo no es válido.');
  const given = emails.filter(Boolean);
  if (new Set(given).size !== given.length) return toast('Hay correos repetidos.');
  group.members.forEach((m, i) => { if (emails[i]) m.email = emails[i]; else delete m.email; delete m.admin; delete m.edit; });
  let me = group.members.find((m) => m.email === myEmail());
  if (!me) group.members.push((me = { id: uid(), name: myEmail().split('@')[0], roles: [], email: myEmail() }));
  Object.assign(me, { admin: true, edit: true });
  group.shared = true;
  if (state.settings.me) delete state.settings.me[group.id]; // en online, yo soy el de mi correo
  markDeleted(group.id); // fuera de la copia personal
  // Sus comentarios pasan a los del grupo online (firmados por mí).
  const notes = Object.entries(group.comments || {}).flatMap(([songId, list]) => list.map((c) => ({ ...c, songId, name: c.name || '' })));
  delete group.comments;
  save(group);
  if (notes.length) {
    notesBy = { ...notesBy, [group.id]: notes.map((c) => ({ ...c, by: myEmail() })) };
    Promise.all(notes.map((c) => providers.firebase.notes.set(group.id, c))).catch(() => toast('Algún comentario del grupo no se pudo subir.'));
  }
  toast(`«${group.name}» ya es online`);
  ensureAccess(group, given);
  // Sus bolos y cancioneros (con sus canciones) pasan al grupo.
  const mineToo = [...state.gigs, ...state.books].filter((x) => x.groupId === group.id && !x.sharedIn);
  if (mineToo.length) save(...mineToo);
}

async function deleteGroup(group) {
  const n = state.gigs.filter((g) => g.groupId === group.id).length;
  const nb = state.books.filter((b) => b.groupId === group.id).length;
  const theirs = [n && plural(n, 'bolo', 'bolos'), nb && plural(nb, 'cancionero', 'cancioneros')].filter(Boolean).join(' y ');
  const ok = await confirmDialog({
    title: `¿Eliminar el grupo «${group.name}»?`,
    message: `${group.shared ? '<p>Es un grupo online: <strong>desaparece para todos sus integrantes</strong>.</p>' : ''}<p>Se perderán sus integrantes, instrumentos y el reparto de voces de sus canciones.${theirs ? ` Sus ${theirs} <strong>no</strong> se borran: se quedan sin grupo.` : ''}</p>
      <p>${group.shared ? 'También se borran sus canciones, cancioneros y bolos online.' : 'Las canciones no se tocan.'}</p>${syncNote()}<p><strong>No se puede deshacer.</strong></p>`,
    confirmLabel: 'Eliminar grupo',
  });
  if (!ok) return false;
  if (group.shared) {
    try {
      await providers.firebase.items.removeAll(group.id);
      await providers.firebase.votes.removeFor(group.id);
      await providers.firebase.notes.removeAll(group.id);
      await providers.firebase.groups.remove(group.id);
    } catch (e) { toast(`No se pudo eliminar: ${e?.message || e}`); return false; }
  }
  state.groups = state.groups.filter((x) => x !== group);
  markDeleted(group.id);
  if (state.settings.me?.[group.id]) { delete state.settings.me[group.id]; }
  save();
  toast(`Grupo «${group.name}» eliminado`);
  return true;
}

/** Alta o edición de un integrante: nombre, roles y si es quien usa este dispositivo. */
function memberDialog(group, member = null) {
  return new Promise((resolve) => {
    const isMe = !!member && meId(group) === member.id;
    const online = !!group.shared;
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm form-dlg member-dlg';
    const roleBox = (r) => `<label class="role-opt">
        <input type="checkbox" name="role" value="${r.id}"${member?.roles.includes(r.id) ? ' checked' : ''}><span>${esc(r.name)}</span></label>`;
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${member ? 'Integrante' : `Nuevo integrante de «${esc(group.name)}»`}</h2>
        <label class="form-field"><span>Nombre</span><input name="name" value="${esc(member?.name || '')}" required autocomplete="off"${member ? '' : ' autofocus'}></label>
        <fieldset class="role-opts"><legend>Roles (puede tocar y cantar)</legend>
          ${groupRoles(group).length
            ? `<div class="role-row">${groupRoles(group).filter((r) => r.kind !== 'voice').map(roleBox).join('')}</div>
               <div class="role-row">${groupRoles(group).filter((r) => r.kind === 'voice').map(roleBox).join('')}</div>`
            : '<p class="muted small">El grupo aún no tiene instrumentos ni voces: añádelos en la página del grupo.</p>'}
        </fieldset>
        <label class="form-field"><span>Su voz habitual</span><select name="voice">${[0, 1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}"${(member?.voice || 0) === n ? ' selected' : ''}>${n ? esc(voiceName(n)) : 'Ninguna'}</option>`).join('')}</select></label>
        <p class="muted small">La que canta en las canciones si no se dice otra cosa (Voz 1, Voz 2… de cada canción).</p>
        ${online ? `
        <label class="form-field"><span>Correo de su cuenta de Google</span><input type="email" name="email" value="${esc(member?.email || '')}" autocomplete="off" placeholder="En blanco: no ve el grupo"></label>
        <label class="check-row"><input type="checkbox" name="edit"${member?.edit || member?.admin ? ' checked' : ''}><span>Puede editar (crear, cambiar y borrar lo del grupo)</span></label>
        <label class="check-row"><input type="checkbox" name="admin"${member?.admin ? ' checked' : ''}><span>Admin del grupo (gestiona integrantes y permisos)</span></label>
        <p class="muted small">Verá el grupo al entrar en ChordBook con esa cuenta (sin correo, no lo ve). Si aún no tiene acceso, se pide a un administrador.</p>`
        : `<label class="check-row"><input type="checkbox" name="me"${isMe ? ' checked' : ''}><span>Soy yo (en este dispositivo veo las canciones como este integrante)</span></label>`}
        <div class="confirm-actions${member ? ' with-del' : ''}">
          ${member ? '<button class="btn danger-text" type="button" data-r="del">Quitar</button>' : ''}
          <button class="btn" type="button" data-r="cancel">Cancelar</button>
          <button class="btn primary" type="submit">${member ? 'Guardar' : 'Añadir'}</button>
        </div>
      </form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    let result = null;
    form.addEventListener('submit', () => {
      result = {
        name: form.elements.name.value.trim(),
        roles: [...form.querySelectorAll('[name=role]:checked')].map((x) => x.value),
        voice: Number(form.elements.voice.value) || 0,
        me: !online && form.elements.me.checked,
        ...(online ? { email: form.elements.email.value.trim().toLowerCase(), edit: form.elements.edit.checked, admin: form.elements.admin.checked } : {}),
      };
    });
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-r=del]')) { result = { remove: true }; dlg.close(); }
      else if (e.target.closest('[data-r=cancel]') || e.target === dlg) dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    dlg.showModal();
  });
}

/** Un día como bloque (número y mes), para las listas por fecha. */
const dayBlock = (d) => {
  if (!d) return `<span class="book-icon">${ICON.calendar}</span>`;
  const t = new Date(`${d}T12:00:00`);
  return `<span class="gig-day"><b>${t.getDate()}</b><small>${esc(t.toLocaleDateString('es-ES', { month: 'short' }).replace('.', ''))}</small></span>`;
};

/** Filtros de las tarjetas de integrante: cristal (si se puede) y el posterizado de cada color. */
function memberFx(hues, refract) {
  return `<svg class="fx-defs" width="0" height="0" aria-hidden="true"><defs>
    ${refract ? glassFilter('cb-mem-card', 168, 112, 14, { edge: 24, scale: 40, blur: 2, sat: 1.4 }) + glassFilter('cb-mem-bead', 56, 56, 28, { edge: 6, scale: 22, blur: 0.5, sat: 1.3 }) : ''}
    ${[...hues].map((h) => posterFilter(`pz-${h}`, h)).join('')}</defs></svg>`;
}

/** Tarjeta de integrante: su instrumento principal da el color y el emoji (detrás de un cristal). */
function memberCard(group, m, { can, me, perm }) {
  const look = mainLook(group, m);
  const tag = can ? 'button' : 'div';
  return `<li><${tag} class="item mem-card"${can ? ` data-act="member" data-id="${esc(m.id)}"` : ''} style="--h:${look.hue};--mem-poster:url(#pz-${look.hue})">
    <span class="mem-bead" aria-hidden="true"><span class="mem-emo">${esc(look.emoji)}</span><span class="mem-lens"></span></span>
    <span class="mem-body">
      <span class="mem-main">${esc(look.name)}</span>
      <span class="song-title">${esc(m.name)}${m.id === me ? ' <span class="badge">yo</span>' : ''}${perm(m)}</span>
      ${group.shared ? `<span class="song-artist mem-mail">${m.email ? esc(m.email) : 'Sin correo: no ve el grupo'}</span>` : ''}
      <span class="role-chips">${roleChips(group, m.roles) || '<span class="muted">Sin rol</span>'}${m.voice ? voiceChip(m.voice) : ''}</span>
    </span></${tag}></li>`;
}

/** Ensayos (abiertos o cerrados) y bolos que vienen de un grupo, por fecha; los bolos sin fecha, al final. */
function groupAgenda(group) {
  const today = todayStr();
  const out = [];
  for (const g of state.gigs) {
    if (g.groupId !== group.id || (g.date && g.date < today)) continue;
    const n = gigSetlist(g).length;
    out.push({ date: g.date || '', html: `<li><a class="item ev-item" href="${gigHref(g)}">${dayBlock(g.date)}
      <div class="song-meta"><div class="song-title"><span class="ev-tag gig">Bolo</span>${esc(g.name)}</div>
      <div class="song-artist">${esc([g.date ? `${gigDate(g, { weekday: 'long' })}${g.time ? ` · ${g.time}` : ''}` : 'Sin fecha', g.place, plural(n, 'canción', 'canciones')].filter(Boolean).join(' · '))}</div></div>
      <span class="chev-r">${ICON.next}</span></a></li>` });
  }
  for (const r of state.rehearsals) {
    if (r.groupId !== group.id) continue;
    const st = statusOf(r, group);
    const date = st.confirmed ? st.confirmed.date : st.options.map((o) => o.date).find((d) => d >= today);
    if (!date || date < today) continue;
    const title = r.title || 'Ensayo';
    const answered = st.people.filter((m) => st.options.some((o) => o.yes.includes(m) || (o.no.includes(m) && !o.away[m.id]))).length;
    const sub = st.confirmed
      ? [longDate(st.confirmed.date, { weekday: 'long' }), `${st.confirmed.time}–${endTime(st.confirmed.time, r.duration)}`, r.place].filter(Boolean)
      : [plural(st.options.length, 'fecha propuesta', 'fechas propuestas'), `${answered} de ${st.people.length} han respondido`, r.place].filter(Boolean);
    out.push({ date, html: `<li><a class="item ev-item" href="${rehearsalHref(r)}">${dayBlock(date)}
      <div class="song-meta"><div class="song-title"><span class="ev-tag reh">Ensayo</span>${esc(title)}</div><div class="song-artist">${esc(sub.join(' · '))}</div></div>
      <span class="ev-state ${st.confirmed ? 'ok' : 'vote'}">${st.confirmed ? 'Confirmado' : 'Votar'}</span></a></li>` });
  }
  return out.sort((x, y) => (!x.date) - (!y.date) || x.date.localeCompare(y.date)).map((x) => x.html);
}

/** Ausencias de un grupo que vienen; puedo quitar las mías (y, si edito, las de todos). */
function awayDialog(group) {
  const dlg = document.createElement('dialog');
  dlg.className = 'picker away-dlg';
  const mine = myMember(group);
  const list = () => {
    const away = awayOf(group.id);
    const today = todayStr();
    const rows = group.members.flatMap((m) => (away.get(voterKey(m)) || []).filter((a) => a.to >= today).map((a) => ({ m, a })))
      .sort((x, y) => (x.a.from < y.a.from ? -1 : 1));
    return rows.length
      ? rows.map(({ m, a }) => `<div class="item away-item"><span class="book-icon">${ICON.calendar}</span>
          <div class="song-meta"><div class="song-title">${esc(m.name)}${m === mine ? ' <span class="badge">yo</span>' : ''}</div>
          <div class="song-artist">${esc(rangeText(a))}${a.note ? ` · ${esc(a.note)}` : ''}</div></div>
          ${m === mine || canEditIn(group.id) ? `<button class="icon-btn" data-del="${esc(m.id)}" data-a="${esc(a.id)}" aria-label="Quitar esta ausencia">${ICON.trash}</button>` : ''}</div>`).join('')
      : '<p class="empty">Nadie ha marcado que no está. Si sabes que un día no puedes (una boda, un viaje…), márcalo y se tendrá en cuenta al proponer ensayos.</p>';
  };
  dlg.innerHTML = `<div class="picker-head"><h2>Ausencias</h2><button class="btn" data-act="done">Cerrar</button></div>
    <div class="picker-list">${list()}</div>
    <div class="picker-foot"><button class="btn primary" data-act="mark">${ICON.calendar}<span>Marcar ausencia en el calendario</span></button></div>`;
  document.body.append(dlg);
  dlg.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const m = group.members.find((x) => x.id === del.dataset.del);
      if (!m) return;
      const cur = awayOf(group.id).get(voterKey(m)) || [];
      await saveAway(group.id, m, cur.filter((a) => a.id !== del.dataset.a && a.to >= todayStr()));
      dlg.querySelector('.picker-list').innerHTML = list();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'mark') { dlg.close(); calState.startAway = true; go(`#/calendar/${encodeURIComponent(group.id)}`); }
    else if (act === 'done' || e.target === dlg) dlg.close();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

function showGroup(id, sub = '') {
  let group = findGroup(id);
  if (!group) return go('#/groups');
  const settings = sub === 'settings';
  document.title = `${settings ? 'Ajustes de ' : ''}${group.name} · ChordBook`;
  const manage = () => canManage(group);
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="${settings ? groupHref(group) : '#/groups'}" aria-label="${settings ? 'Volver al grupo' : 'Volver a grupos'}">${ICON.back}</a>
      <div class="bar-title"><div class="t" id="gname"></div><div class="s" id="ginfo"></div></div>
      ${settings ? '' : `<a class="icon-btn" href="${groupHref(group)}/settings" aria-label="Ajustes del grupo" title="Ajustes del grupo: instrumentos y voces">${ICON.gear}</a>`}
      <details class="menu">
        <summary class="icon-btn" aria-label="Más opciones">${ICON.more}</summary>
        <div class="menu-pop">
          <button data-act="rename" data-manage>Cambiar nombre</button>
          <button data-act="newgig">Nuevo bolo de este grupo</button>
          <button data-act="share" data-share hidden>Pasar a online</button>
          <button data-act="delgroup" class="danger-text" data-manage>Eliminar grupo</button>
        </div>
      </details>
    </header>
    <main class="library group-page">
      <p class="hint online-hint" id="online-hint" hidden></p>
      ${settings ? `
      ${tip('group', `Cada integrante ve las canciones según sus roles: acordes, solo las notas del bajo o solo la letra. Quien canta ve subrayada su voz de cada canción (Voz 1, Voz 2…; la principal, toda la letra): la de su voz habitual, salvo que en la canción, el cancionero o el bolo se diga otra cosa (visor → «Voces» → «Quién canta»). Quien toca y canta ve sus acordes y su letra subrayada.`)}
      <h3 class="list-head">Instrumentos y voces</h3>
      <p class="hint small">Cada uno con su emoji: el del instrumento principal de cada integrante le da el color a su tarjeta.</p>
      <div class="role-chips role-list" id="roles"></div>` : `
      <section class="grp-sec">
        <div class="grp-head"><h2>Próximos ensayos y bolos</h2>
          <a class="chip-btn" href="#/calendar/${encodeURIComponent(group.id)}">${ICON.calendar}<span>Calendario</span></a>
          <button class="chip-btn primary-chip" data-act="propose" id="g-propose" hidden>${ICON.plus}<span>Proponer ensayo</span></button></div>
        <ul class="songs" id="gevents"></ul>
        <div class="away-line" id="away-line" hidden></div>
      </section>
      <section class="grp-sec">
        <div class="grp-head"><h2>Integrantes</h2><button class="chip-btn" data-act="add" data-manage>${ICON.plus}<span>Añadir integrante</span></button></div>
        <ul class="mem-list" id="list"></ul>
        <div id="mem-fx"></div>
      </section>`}
    </main>`;

  const list = $('#list');
  const menu = $('details.menu');
  let fxKey = '';
  const draw = () => {
    // Si llega de la nube otra versión (o desaparece porque ya no soy del grupo):
    const fresh = findGroup(id);
    if (!fresh) { toast(`Ya no estás en «${group.name}»`); return go('#/groups'); }
    group = fresh;
    const can = manage();
    $('#gname').textContent = settings ? 'Ajustes del grupo' : group.name;
    $('#ginfo').textContent = settings ? group.name : `${group.shared ? 'Online · ' : ''}${plural(group.members.length, 'integrante', 'integrantes')}`;
    for (const el of app.querySelectorAll('[data-manage]')) el.hidden = !can;
    app.querySelector('[data-share]').hidden = group.shared || !canCreateOnline();
    const hint = $('#online-hint');
    hint.hidden = !group.shared;
    hint.textContent = !group.shared ? '' : !myEmail() ? 'Grupo online: conéctate con «Google (ChordBook)» en «Copia en la nube» para ver sus cambios.'
      : can ? 'Grupo online: lo ven sus integrantes al entrar con su cuenta de Google. Tú lo administras.'
      : 'Grupo online: solo sus admins pueden cambiar integrantes e instrumentos.';
    if (settings) {
      $('#roles').innerHTML = groupRoles(group).map((r) => {
        const chip = `<span class="role-chip"><span class="role-emo" style="--h:${roleLook(r).hue}">${esc(roleLook(r).emoji)}</span>${esc(r.name)}</span>`;
        return can
          ? `<button class="role-edit" data-act="role" data-id="${esc(r.id)}" title="${esc(KINDS[r.kind])}">${chip}</button>`
          : `<span class="role-edit" title="${esc(KINDS[r.kind])}">${chip}</span>`;
      }).join('') + (can ? `<button class="chip-btn" data-act="addrole">${ICON.plus}<span>Añadir</span></button>` : '');
      return;
    }
    const evs = groupAgenda(group);
    $('#gevents').innerHTML = evs.length ? evs.join('')
      : `<li class="empty">No hay ensayos ni bolos a la vista.${group.shared && canEditIn(group.id) ? '<br>Propón un ensayo y cada uno dirá qué día puede.' : ''}</li>`;
    $('#g-propose').hidden = !group.shared || !canEditIn(group.id);
    // Ausencias (grupos online): una línea; se editan en un diálogo o desde el calendario.
    const line = $('#away-line');
    const mine = myMember(group);
    line.hidden = !group.shared || !myEmail() || (!mine && !canEditIn(group.id));
    if (!line.hidden) {
      const today = todayStr();
      const my = mine ? (awayOf(group.id).get(voterKey(mine)) || []).filter((a) => a.to >= today).sort((x, y) => (x.from < y.from ? -1 : 1)) : [];
      line.innerHTML = `<span>${mine ? `Tus ausencias: ${my.length ? `<b>${esc(plural(my.length, 'próxima', 'próximas'))}</b> (${esc(my.slice(0, 3).map(rangeText).join(', '))}${my.length > 3 ? '…' : ''})` : 'ninguna marcada'}. Se tienen en cuenta al proponer ensayos.` : 'Ausencias del grupo.'}</span>
        <button class="btn sm" data-act="myaway">${mine ? 'Editar mis ausencias' : 'Ver ausencias'}</button>`;
    }
    const perm = (m) => (!group.shared ? '' : m.admin ? ' <span class="badge">admin</span>' : m.edit ? ' <span class="badge">edita</span>' : '');
    const me = meId(group);
    const refract = glassOn() && lensSupported();
    list.classList.toggle('refract', refract);
    list.innerHTML = group.members.length
      ? group.members.map((m) => memberCard(group, m, { can, me, perm })).join('')
      : '<li class="empty">Aún no hay integrantes.<br>Pulsa «Añadir integrante».</li>';
    const hues = new Set(group.members.map((m) => mainLook(group, m).hue));
    const key = `${refract}|${[...hues].join(',')}`;
    if (key !== fxKey) { fxKey = key; $('#mem-fx').innerHTML = memberFx(hues, refract); }
  };
  draw();
  refreshView = draw;

  const apply = (m, v) => {
    if (group.shared) return; // en online, «yo» es el integrante de mi correo
    if (v.me) state.settings.me = { ...state.settings.me, [group.id]: m.id };
    else if (state.settings.me?.[group.id] === m.id) { state.settings.me = { ...state.settings.me }; delete state.settings.me[group.id]; }
  };
  // Correo y permisos de un integrante de un grupo online (admin implica editar).
  const online = (v) => (group.shared ? { ...(v.email ? { email: v.email } : {}), ...(v.admin ? { admin: true, edit: true } : v.edit ? { edit: true } : {}) } : {});
  const okMember = (m, v) => {
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) { toast('Ese correo no parece válido.'); return false; }
    if (v.email && group.members.some((x) => x !== m && x.email === v.email)) { toast('Ese correo ya está en el grupo.'); return false; }
    if (!v.email && (v.admin || v.edit)) { toast('Para editar o ser admin hace falta su correo.'); return false; }
    if (m && m.email === myEmail() && v.email !== myEmail()) { toast('No puedes cambiar tu propio correo: te quedarías fuera.'); return false; }
    if (m?.admin && !v.admin && !group.members.some((x) => x !== m && x.admin)) { toast('El grupo necesita al menos un admin.'); return false; }
    return true;
  };
  app.onclick = async (e) => {
    if (menu.open && !e.target.closest('.menu')) menu.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    // Los grupos de antes tenían los roles de todos: al tocarlos pasan a ser del grupo.
    const ownRoles = () => (group.roles = groupRoles(group).map((r) => ({ ...r })));
    switch (b.dataset.act) {
      case 'addrole': {
        if (!manage()) break;
        const v = await roleDialog(group);
        if (!v?.name) break;
        const roles = ownRoles();
        let id = norm(v.name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rol';
        while (roles.some((r) => r.id === id)) id += '-';
        roles.push({ id, name: v.name, kind: v.kind, ...(v.emoji ? { emoji: v.emoji } : {}) });
        save(group);
        draw();
        break;
      }
      case 'role': {
        if (!manage()) break;
        const role = roleOf(group, b.dataset.id);
        if (!role) break;
        const v = await roleDialog(group, role);
        if (!v) break;
        const roles = ownRoles();
        const r = roles.find((x) => x.id === role.id);
        const users = group.members.filter((m) => m.roles.includes(r.id));
        if (v.remove && users.length) {
          const ok = await confirmDialog({ title: `¿Quitar «${r.name}»?`, message: `<p>${esc(users.map((m) => m.name).join(', '))} ${users.length === 1 ? 'deja' : 'dejan'} de tener este rol.</p>`, confirmLabel: 'Quitar' });
          if (!ok) break;
        }
        if (v.remove) {
          group.roles = roles.filter((x) => x !== r);
          for (const m of group.members) m.roles = m.roles.filter((id) => id !== r.id);
        } else if (v.name) {
          r.name = v.name;
          r.kind = v.kind;
          delete r.color;
          if (v.emoji) r.emoji = v.emoji;
          else delete r.emoji;
        }
        save(group);
        draw();
        break;
      }
      case 'add': {
        if (!manage()) break;
        const v = await memberDialog(group);
        if (!v?.name) break;
        if (group.shared && !okMember(null, v)) break;
        const m = { id: uid(), name: v.name, roles: v.roles, ...(v.voice ? { voice: v.voice } : {}), ...online(v) };
        group.members.push(m);
        apply(m, v);
        save(group);
        draw();
        if (group.shared && m.email) ensureAccess(group, [m.email]);
        break;
      }
      case 'member': {
        if (!manage()) break;
        const m = group.members.find((x) => x.id === b.dataset.id);
        if (!m) break;
        const v = await memberDialog(group, m);
        if (!v) break;
        const before = m.email;
        if (v.remove) {
          if (group.shared && m.admin && !group.members.some((x) => x !== m && x.admin)) { toast('El grupo necesita al menos un admin.'); break; }
          const ok = await confirmDialog({ title: `¿Quitar a ${m.name} de «${group.name}»?`, message: group.shared ? '<p>Dejará de ver el grupo.</p>' : '', confirmLabel: 'Quitar' });
          if (!ok) break;
          group.members = group.members.filter((x) => x !== m);
          apply(m, { me: false });
        } else if (v.name) {
          if (group.shared && !okMember(m, v)) break;
          Object.assign(m, { name: v.name, roles: v.roles });
          if (v.voice) m.voice = v.voice; else delete m.voice;
          if (group.shared) { delete m.admin; delete m.edit; Object.assign(m, online(v)); }
          apply(m, v);
        } else break;
        save(group);
        draw();
        if (group.shared && m.email && m.email !== before && !v.remove) ensureAccess(group, [m.email]);
        break;
      }
      case 'share':
        menu.open = false;
        await shareGroup(group);
        draw();
        break;
      case 'rename': {
        menu.open = false;
        const v = await formDialog({ title: 'Nombre del grupo', fields: [{ name: 'name', label: 'Nombre', value: group.name, required: true }] });
        if (v?.name) { group.name = v.name; save(group); document.title = `${group.name} · ChordBook`; draw(); }
        break;
      }
      case 'newgig':
        menu.open = false;
        createGig(group.id);
        break;
      case 'myaway':
        awayDialog(group);
        break;
      case 'propose': {
        const r = await rehearsalDialog(null, { groups: [group] });
        if (r) go(rehearsalHref(r));
        break;
      }
      case 'delgroup':
        menu.open = false;
        deleteGroup(group).then((ok) => ok && go('#/groups'));
        break;
    }
  };
}

// ---------- Modo sesión: teleprompter compartido (ver session.js) ----------

const sessionUrl = (code) => `${location.origin}${location.pathname}#/session/${code}`;
const fbReady = () => cloud.provider?.id === 'firebase' && providers.firebase.isConnected();
let sessionQrOnOpen = null; // al crearla, se enseña el QR nada más entrar
// Una sesión que lleva este tiempo sin que nadie la toque está abandonada (igual en las reglas).
const SESSION_IDLE_MS = 6 * 3600 * 1000;
const LAST_SESSION_KEY = 'chordbook.lastSession'; // { code, title }: la última en la que se estuvo
const MY_SESSIONS_KEY = 'chordbook.mySessions'; // códigos de las que abrí, para limpiarlas
const readKv = (k, d) => { try { return JSON.parse(kv.get(k)) ?? d; } catch { return d; } };
const writeKv = (k, v) => (v == null ? kv.remove(k) : kv.set(k, JSON.stringify(v))).catch(() => {});
/** ¿Abandonada? (con unos minutos de margen sobre las reglas, por si el reloj va adelantado) */
const sessionStale = (data, margin = 0) => {
  const at = providers.firebase.millis(data?.state?.at);
  return !!at && Date.now() - at > SESSION_IDLE_MS + margin;
};
/** Olvida una sesión que ya no existe. */
function forgetSession(code) {
  if (liveCache.code === code) liveCache = { code: null, at: -Infinity, v: null };
  if (readKv(LAST_SESSION_KEY, null)?.code === code) writeKv(LAST_SESSION_KEY, null);
  const mine = readKv(MY_SESSIONS_KEY, []);
  if (mine.includes(code)) writeKv(MY_SESSIONS_KEY, mine.filter((c) => c !== code));
}
/**
 * Repertorio de una sesión puesto al día con lo de este dispositivo: canciones más nuevas y
 * comentarios del grupo. null si no hay nada que subir o no me toca (solo quien la abrió o un
 * integrante de su grupo).
 */
const noteSig = (list) => JSON.stringify((list || []).map((c) => [c.id, c.key, c.text, c.name || '']));
function sessionUpdate(setRaw, owner, groupId) {
  const group = findGroup(groupId);
  const member = !!group && (!group.shared || !!myMember(group));
  if (owner !== providers.firebase.email && !member) return null;
  let raw;
  try { raw = JSON.parse(setRaw); } catch { return null; }
  let changed = false;
  raw.steps = (raw.steps || []).map((st) => {
    let out = st;
    const local = st.song?.id ? findSong(st.song.id) : null;
    if (local && (Number(local.updatedAt) || 0) > (Number(st.song.updatedAt) || 0)) {
      const { sharedIn, ...song } = local;
      out = { ...out, song: JSON.parse(JSON.stringify(song)) };
      changed = true;
    }
    if (member && st.song?.id) {
      const notes = groupComments(group, st.song.id).map(({ songId, ...c }) => c);
      if (noteSig(notes) !== noteSig(st.notes)) { out = { ...out, notes }; changed = true; }
    }
    return out;
  });
  if (!changed) return null;
  const next = JSON.stringify(raw);
  return next.length > 880000 ? null : next;
}
/** Al cambiar una canción fuera de la sesión (en el editor), se sube a la última sesión si sigue. */
let relayTimer = null;
function relayLastSessionSoon() {
  const last = readKv(LAST_SESSION_KEY, null);
  if (!last?.code || !fbReady()) return;
  clearTimeout(relayTimer);
  relayTimer = setTimeout(async () => {
    if (location.hash === `#/session/${last.code}`) return; // la propia vista ya lo hace
    try {
      const fb = providers.firebase;
      const s = await fb.sessions.get(last.code);
      if (!s.exists || sessionStale(s.data)) return forgetSession(last.code);
      const next = sessionUpdate(s.data.setlist, s.data.owner, s.data.groupId || '');
      if (next) await fb.sessions.setSetlist(last.code, next);
    } catch { /* la próxima vez */ }
  }, 2500);
}
let sessionsTidied = false;
/**
 * Borra las sesiones que abrí en este dispositivo y se quedaron abandonadas (sin terminar),
 * una vez por arranque de la app. Las de otros las borra cualquiera que intente entrar.
 */
async function tidySessions() {
  if (sessionsTidied || !fbReady()) return;
  sessionsTidied = true;
  const fb = providers.firebase;
  for (const code of readKv(MY_SESSIONS_KEY, [])) {
    try {
      const s = await fb.sessions.get(code);
      if (!s.exists) forgetSession(code);
      else if (sessionStale(s.data, 5 * 60 * 1000)) { await fb.sessions.end(code); forgetSession(code); }
    } catch { /* otra vez será */ }
  }
}

/** Crea una sesión con el repertorio (las canciones van dentro: no hace falta tenerlas para unirse). */
async function startSession(seq) {
  if (!fbReady()) return toast('El modo sesión necesita «Google (ChordBook)» conectado (en «Copia en la nube»).');
  if (!seq.steps.length) return toast('No hay canciones que tocar.');
  const container = seq.container;
  const group = findGroup(container.groupId);
  const steps = seq.steps.map((st) => {
    const { sharedIn, ...song } = st.song;
    // Quién canta cada voz aquí (bolo, cancionero, grupo), ya resuelto: en la sesión no hay bolo ni cancionero.
    const place = seq.kind === 'gig' ? placeOf(container, st.owner) : placeOf(null, container);
    const singers = {};
    for (const [n, { ids }] of singersFor(st.song, place)) singers[n] = ids;
    const notes = groupComments(place.group, st.song.id).map(({ songId, ...c }) => c);
    return { song, sections: st.entry?.sections || null, off: stepOffset(st), from: seq.kind === 'gig' && st.owner !== container ? st.owner?.name || '' : '', singers, notes };
  });
  const setlist = JSON.stringify({ v: 1, title: container.name, kind: seq.kind, steps, group: group ? { ...group } : null });
  if (setlist.length > 880000) return toast('El repertorio es demasiado grande para una sesión.');
  const fb = providers.firebase;
  for (let tries = 0; tries < 5; tries++) {
    const code = makeCode();
    try {
      await fb.sessions.create(code, { title: container.name, ownerName: myMember(group)?.name || fb.email.split('@')[0], groupId: group?.id || '', setlist, state: { playing: false, c: 0, pct: promptPct() } });
      sessionQrOnOpen = code;
      return go(`#/session/${code}`);
    } catch (e) {
      if (e?.code !== 'permission-denied' || tries === 4) return toast(`No se pudo crear la sesión: ${e?.message || e}`);
    }
  }
}

/**
 * ¿Sigue en marcha mi última sesión? { code, title } o null. Se pregunta a la nube como mucho
 * cada dos minutos (la portada lo enseña sin gastar lecturas cada vez que se vuelve a ella).
 */
let liveCache = { code: null, at: -Infinity, v: null };
async function liveSession() {
  const last = readKv(LAST_SESSION_KEY, null);
  if (!last?.code || !fbReady()) return null;
  if (liveCache.code === last.code && performance.now() - liveCache.at < 120000) return liveCache.v;
  let v = null;
  try {
    const s = await providers.firebase.sessions.get(last.code);
    if (s.exists && !sessionStale(s.data)) v = { code: last.code, title: s.data.title || last.title || 'Sesión' };
    else {
      // Abandonada: si la abrí yo, se borra ya (si no, la limpieza de arranque no la vería).
      if (s.exists && readKv(MY_SESSIONS_KEY, []).includes(last.code)) await providers.firebase.sessions.end(last.code).catch(() => {});
      forgetSession(last.code);
    }
  } catch { return null; }
  liveCache = { code: last.code, at: performance.now(), v };
  return v;
}
/** Aviso arriba en la portada: «Sesión en marcha · Volver». */
async function showLiveBanner() {
  const v = await liveSession();
  const el = document.getElementById('live');
  if (!el || !v) return;
  el.href = `#/session/${v.code}`;
  el.innerHTML = `<span class="pulse" aria-hidden="true"></span><span class="live-t">Sesión en marcha · <b>${esc(v.title)}</b></span><span class="live-go">Volver ${ICON.next}</span>`;
  el.hidden = false;
}
/** Botón de sesión de la portada: volver a la que sigue en marcha, unirse con código o crear una. */
async function sessionMenu() {
  if (!fbReady()) {
    const r = await choiceDialog({
      title: 'Modo sesión',
      message: '<p>Un teleprompter compartido: todos a la par, con el mismo avance y la misma pausa. Se crea desde un cancionero o un bolo y los demás se unen con su QR o su código.</p><p>Hace falta conectar «Google (ChordBook)» en «Copia en la nube».</p>',
      choices: [{ label: 'Cerrar', value: null }, { label: 'Ir a «Copia en la nube»', value: 'sync', kind: 'primary' }],
    });
    if (r === 'sync') go('#/sync');
    return;
  }
  joinSessionDialog();
}

async function joinSessionDialog() {
  // Si la última sesión en la que estuve sigue en marcha, ofrecer volver a ella.
  liveCache.at = -Infinity; // aquí se pregunta siempre
  const live = await liveSession();
  if (live) {
    const r = await choiceDialog({
      title: 'Unirse a una sesión',
      message: `<p>«${esc(live.title)}» (${esc(live.code)}) sigue en marcha. ¿Quieres volver a la anterior?</p>`,
      choices: [{ label: 'Otra sesión', value: 'other' }, { label: 'Volver a la anterior', value: 'back', kind: 'primary' }],
    });
    if (!r) return;
    if (r === 'back') return go(`#/session/${live.code}`);
  }
  const v = await formDialog({ title: 'Unirse a una sesión', fields: [{ name: 'code', label: 'Código (o escanea su QR con la cámara)', required: true, placeholder: 'ABC234' }], submitLabel: 'Entrar' });
  if (!v) return;
  const code = normCode(v.code);
  if (!CODE_RE.test(code)) return toast('Ese código no es válido: son 6 letras y números.');
  go(`#/session/${code}`);
}

async function sessionQrDialog(code, people = []) {
  const { default: qrcode } = await import('./vendor/qrcode.js');
  const url = sessionUrl(code);
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const dlg = document.createElement('dialog');
  dlg.className = 'confirm session-qr';
  dlg.innerHTML = `
    <h2>Únete a la sesión</h2>
    <div class="qr-box">${qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true })}</div>
    <p class="qr-code" aria-label="Código">${code.split('').join(' ')}</p>
    <p class="muted small">Escanea el QR con la cámara, o en ChordBook: menú ⋮ → «Unirse a una sesión» y este código.</p>
    ${people.length ? `<p class="small"><strong>${plural(people.length, 'persona', 'personas')}:</strong> ${esc(people.map((p) => p.name || p.email).join(', '))}</p>` : ''}
    <div class="confirm-actions">
      <button class="btn" data-r="copy">${navigator.share ? 'Compartir' : 'Copiar enlace'}</button>
      <button class="btn primary" data-r="close">Listo</button>
    </div>`;
  document.body.append(dlg);
  dlg.addEventListener('click', async (e) => {
    if (e.target.closest('[data-r=close]') || e.target === dlg) dlg.close();
    else if (e.target.closest('[data-r=copy]')) {
      try {
        if (navigator.share) await navigator.share({ title: 'Sesión de ChordBook', text: `Código ${code}`, url });
        else { await navigator.clipboard.writeText(url); toast('Enlace copiado'); }
      } catch { /* cancelado */ }
    }
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

function showSession(code) {
  document.title = 'Sesión · ChordBook';
  if (!CODE_RE.test(code)) { toast('Ese código de sesión no es válido.'); return go('#/'); }
  if (!fbReady()) {
    app.innerHTML = `
      <header class="bar"><a class="icon-btn" href="#/" aria-label="Volver">${ICON.back}</a>
        <div class="bar-title"><div class="t">Sesión ${esc(code)}</div></div></header>
      <main class="library"><p class="hint">Para entrar en la sesión, conéctate con «Google (ChordBook)» en «Copia en la nube» (hace falta que un administrador te haya dado acceso).</p>
        <p><a class="btn primary" href="#/sync">Ir a «Copia en la nube»</a> <a class="btn" href="#/session/${esc(code)}">Ya estoy conectado</a></p></main>`;
    return;
  }
  const fb = providers.firebase;
  app.innerHTML = `
    <header class="bar">
      <button class="icon-btn" data-act="exit" aria-label="Salir de la sesión">${ICON.back}</button>
      <div class="bar-title"><div class="t" id="stitle">Sesión</div><div class="s" id="cur">Conectando…</div></div>
      <button class="chip-btn session-code" data-act="qr" aria-label="Código de la sesión y QR"><span id="scode">${esc(code)}</span><small id="speople"></small></button>
    </header>
    <main class="sheet continuous session" id="sheet"></main>
    <footer class="controls prompt-controls">
      ${aaMenu()}
      <div class="stepper prompt" role="group" aria-label="Teleprompter compartido">
        <button class="icon-btn" data-act="sdown" aria-label="Más despacio (−10 %), para todos">${ICON.minus}</button>
        <button class="icon-btn play" data-act="play" aria-pressed="false" aria-label="Empezar (para todos)">${ICON.play}</button>
        <span class="stepper-val"><span id="spd">100%</span><small>ritmo</small></span>
        <button class="icon-btn" data-act="sup" aria-label="Más deprisa (+10 %), para todos">${ICON.plus}</button>
      </div>
    </footer>`;

  const sheet = $('#sheet');
  const playBtn = $('[data-act=play]');
  let set = null; // { title, steps, group }
  let steps = [];
  let here = null;
  let tl = { segs: [], total: 0 };
  let shared = null; // { playing, c, at, pct }
  let offset = 0; // reloj del servidor − el de aquí (ms)
  let owner = '';
  let groupId = '';
  let setRaw = null; // el repertorio tal como está en la sesión (JSON)
  let people = [];
  let collapsed = [];
  const now = () => Date.now() + offset;
  const current = () => clockAt(shared, now(), tl.total);

  const draw = () => {
    if (!set) return;
    sheet.style.setProperty('--fs', `${state.settings.fontSize}px`);
    const who = viewerOf(here);
    const role = viewFor(who.roles);
    sheet.innerHTML = roleBar(here) + steps.map((st, i) => {
      const ctx = ctxFor(st.song.lines, st.off, true, st.song.key);
      const label = ctx.hasKey ? keyLabel(ctx) : offText(st.off);
      return `<article class="cont-song" data-n="${i}" id="song-${i + 1}">
        <div class="cont-top">
          <div class="cont-head"><span class="num">${i + 1}</span>
            <span class="song-meta"><span class="song-title">${esc(st.song.title)}</span><span class="song-artist">${[durText(songDuration(st.song, st.entry.sections)), esc(st.song.artist || '')].filter(Boolean).join(' · ')}${st.from ? `<span class="badge">${esc(st.from)}</span>` : ''}</span></span></div>
          <span class="key-chip${ctx.hasKey ? '' : ' plain'}"${ctx.hasKey ? ` style="--h:${hue(ctx.key.pc)}"` : ''}>${esc(label)}</span>
        </div>
        ${renderSheet(st.song.lines, ctx, collapsed[i], { overrides: st.entry.sections, role, hl: highlighter(st.song, here, who), notes: notesView(st.song, [...(st.song.comments || []).map((c) => ({ ...c, kind: 'pub' })), ...st.notes]) })}
      </article>`;
    }).join('') + '<p class="cont-end">Fin de la sesión</p>';
    lastY = -1;
    follow(true);
  };

  // Dónde está cada sección en la hoja de este dispositivo.
  const anchors = () => [...sheet.querySelectorAll('.cont-song [data-gi]')];
  const docTop = (el) => el.getBoundingClientRect().top + window.scrollY;
  const yOf = (c) => {
    const p = positionAt(tl, c);
    const list = anchors();
    const k = list.findIndex((el) => Number(el.closest('.cont-song').dataset.n) === p.i && Number(el.dataset.gi) === p.gi);
    if (k < 0) return null;
    const top = docTop(list[k]);
    const next = list[k + 1] || sheet.querySelector('.cont-end');
    const end = next ? docTop(next) : top + list[k].getBoundingClientRect().height;
    return { y: top + p.f * (end - top), p, el: list[k] };
  };
  const cOfReading = () => {
    const y = window.scrollY + innerHeight * 0.35;
    const list = anchors();
    let k = -1;
    list.forEach((el, j) => { if (docTop(el) <= y) k = j; });
    if (k < 0) return 0;
    const top = docTop(list[k]);
    const next = list[k + 1] || sheet.querySelector('.cont-end');
    const end = next ? docTop(next) : top + 1;
    return pointOf(tl, Number(list[k].closest('.cont-song').dataset.n), Number(list[k].dataset.gi), (y - top) / Math.max(1, end - top));
  };

  let lastY = -1; // lo último que puso la sesión (para distinguir lo que se mueve a mano)
  let dragging = false;
  let settleTimer = 0;
  let holdEl = null;
  const showHold = (el, left) => {
    if (holdEl && holdEl !== el) { holdEl.classList.remove('holding'); holdEl = null; }
    if (!el || !left) return;
    holdEl = el;
    el.classList.add('holding');
    const badge = el.querySelector('.sec-badge.pause');
    if (badge) badge.lastChild.textContent = formatDuration(Math.ceil(left));
  };
  /** Pone la hoja donde va la sesión (force: aunque no avance). */
  const follow = (force = false) => {
    if (!set || !shared || dragging) return;
    if (!shared.playing && !force) return;
    const at = yOf(current());
    if (!at) return;
    const target = Math.max(0, Math.round(at.y - innerHeight * 0.35));
    showHold(at.el, at.p.left);
    if (Math.abs(window.scrollY - target) >= 1) window.scrollTo(0, target);
    lastY = window.scrollY;
    const st = steps[at.p.i];
    $('#cur').textContent = st ? `${at.p.i + 1}/${steps.length} · ${st.song.title}` : '';
  };
  let raf = 0;
  let endSent = false;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (!shared?.playing) return;
    follow();
    if (current() >= tl.total && !endSent) { endSent = true; publish({ playing: false, c: tl.total }); }
  };

  const paintControls = () => {
    const on = !!shared?.playing;
    playBtn.innerHTML = on ? ICON.pause : ICON.play;
    playBtn.setAttribute('aria-pressed', String(on));
    playBtn.setAttribute('aria-label', on ? 'Pausar (para todos)' : 'Seguir (para todos)');
    document.body.classList.toggle('prompting', on);
    $('#spd').textContent = `${shared?.pct || 100}%`;
  };
  /** Cambia el estado para todos (aquí, al momento). */
  const publish = (patch) => {
    const next = { playing: !!shared?.playing, c: current(), pct: shared?.pct || 100, ...patch };
    if (next.playing) endSent = false;
    shared = { ...next, at: now() };
    paintControls();
    follow(true);
    fb.sessions.setState(code, next).catch((e) => toast(`No se pudo avisar a la sesión: ${e?.message || e}`));
  };

  const onSnap = (snap, err) => {
    if (err || !snap) { if (err) toast(`Sesión: ${err.message || err}`); return; }
    if (!snap.exists) {
      forgetSession(code);
      toast(set ? 'La sesión ha terminado.' : 'Esa sesión no existe o ya terminó.');
      return go('#/');
    }
    const d = snap.data;
    if (!set && !snap.pending && sessionStale(d)) {
      // Abandonada: se borra al intentar entrar (las reglas lo permiten a cualquiera con acceso).
      forgetSession(code);
      fb.sessions.end(code).catch(() => {});
      toast('Esa sesión llevaba horas sin usarse y se ha cerrado.');
      return go('#/');
    }
    if (!set) {
      try {
        load(d.setlist);
      } catch { toast('La sesión está dañada.'); return go('#/'); }
      owner = d.owner;
      groupId = d.groupId || '';
      document.title = `${set.title} · Sesión · ChordBook`;
      writeKv(LAST_SESSION_KEY, { code, title: set.title });
      if (owner === fb.email) {
        const mine = readKv(MY_SESSIONS_KEY, []).filter((c) => c !== code);
        writeKv(MY_SESSIONS_KEY, [code, ...mine].slice(0, 20));
      }
      $('#stitle').textContent = set.title;
      app.querySelector('[data-act=exit]').dataset.owner = String(owner === fb.email);
      draw();
      if (sessionQrOnOpen === code) { sessionQrOnOpen = null; sessionQrDialog(code, people); }
    } else if (d.setlist !== setRaw) {
      // Alguien ha subido canciones cambiadas: se redibuja sin perder el sitio.
      try { load(d.setlist); refreshView(); } catch { /* se queda la anterior */ }
    }
    relay();
    // Lo propio (aún sin hora del servidor) ya está aplicado.
    if (snap.pending && d.state?.by === fb.email) return;
    const st = d.state || {};
    shared = { playing: !!st.playing, c: Number(st.c) || 0, pct: Number(st.pct) || 100, at: fb.millis(st.at) || now() };
    if (shared.playing) endSent = false;
    paintControls();
    follow(true);
  };

  /** Carga el repertorio de la sesión (JSON). */
  function load(raw) {
    const next = JSON.parse(raw);
    set = next;
    setRaw = raw;
    {
      const g = set.group ? findGroup(set.group.id) || { ...sanitizeGroup(set.group), shared: !!set.group.shared } : null;
      const before = collapsed;
      steps = set.steps.map((st) => ({
        song: sanitizeSong(st.song), entry: { sections: st.sections || undefined }, off: Number(st.off) || 0, from: st.from || '', singers: st.singers,
        // Comentarios del grupo, tal como estaban al crearla.
        notes: sanitizeComments(st.notes).map((c) => ({ ...c, kind: 'grp', group: set.group?.name || 'Grupo' })),
      }));
      // Las voces van resueltas en la sesión: un «bolo» con quién canta cada voz de cada canción.
      const voiceMap = {};
      for (const st of steps) {
        if (!st.singers || typeof st.singers !== 'object') continue;
        const m = {};
        for (const [n, ids] of Object.entries(st.singers)) if (Array.isArray(ids)) m[n] = ids.filter((x) => typeof x === 'string');
        voiceMap[st.song.id] = m;
      }
      here = { gig: { voiceMap }, book: null, group: g };
      collapsed = before.length === steps.length ? before : steps.map(() => new Set());
      tl = buildTimeline(steps.map((st) => ({
        lines: st.song.lines,
        dur: Math.max(10, (songDuration(st.song, st.entry.sections).sec || 60) - pausesOf(st.song.lines, st.entry.sections)),
        hidden: (g2) => sectionHidden(g2, st.entry.sections),
      })));
    }
  }

  /**
   * Si aquí hay una versión más nueva de alguna canción (o de los comentarios del grupo), se sube
   * a la sesión para que todos la vean. Lo hace quien la abrió o un integrante de su grupo.
   */
  let relaying = false;
  function relay() {
    if (!set || relaying || !setRaw) return;
    const next = sessionUpdate(setRaw, owner, groupId);
    if (!next) return;
    relaying = true;
    fb.sessions.setSetlist(code, next).catch(() => {}).finally(() => { relaying = false; });
  }
  const stopWatch = fb.sessions.watch(code, onSnap);
  const stopPeople = fb.sessions.people(code, (list) => {
    people = list;
    $('#speople').textContent = list.length ? ` · ${list.length}` : '';
  });
  fb.sessions.join(code, myMember(here?.group)?.name || fb.email.split('@')[0]).then((o) => { offset = o; follow(true); }).catch(() => {});
  raf = requestAnimationFrame(frame);
  requestWake();

  // Mover la hoja a mano: al soltarla, todos van ahí.
  const onScroll = () => {
    if (lastY < 0 || Math.abs(window.scrollY - lastY) <= 4) return;
    dragging = true;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      dragging = false;
      publish({ c: cOfReading() });
    }, 700);
  };
  const onKey = (e) => {
    if (e.target.closest?.('input, textarea')) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); publish({ playing: !shared?.playing }); }
    else if (e.key === '+' || e.key === 'ArrowRight') speed(1);
    else if (e.key === '-' || e.key === 'ArrowLeft') speed(-1);
  };
  const keepPlace = (change) => { change(); lastY = -1; follow(true); lastY = window.scrollY; };
  const speed = (d) => publish({ pct: Math.min(PROMPT_MAX, Math.max(PROMPT_MIN, (shared?.pct || 100) + d * 10)) });
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('keydown', onKey);
  addEventListener('resize', onResize);
  function onResize() { keepPlace(() => {}); }
  // Al cambiar algo aquí (una canción, un comentario), se redibuja y, si hace falta, se sube.
  refreshView = () => { keepPlace(draw); relay(); };
  viewCleanup = () => {
    cancelAnimationFrame(raf);
    clearTimeout(settleTimer);
    stopWatch();
    stopPeople();
    fb.sessions.leave(code).catch(() => {});
    document.body.classList.remove('prompting');
    window.removeEventListener('scroll', onScroll);
    document.removeEventListener('keydown', onKey);
    removeEventListener('resize', onResize);
  };

  app.onclick = async (e) => {
    const inSheet = !!e.target.closest('#sheet');
    if (shared?.playing && inSheet && !e.target.closest('.role-bar')) {
      e.preventDefault();
      publish({ playing: false });
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) {
      if (inSheet && set) publish({ playing: true, c: cOfReading() });
      return;
    }
    switch (b.dataset.act) {
      case 'play': publish({ playing: !shared?.playing }); break;
      case 'sup': speed(1); break;
      case 'sdown': speed(-1); break;
      case 'fup': case 'fdown':
        state.settings.fontSize = Math.min(40, Math.max(12, state.settings.fontSize + (b.dataset.act === 'fup' ? 2 : -2)));
        persistLocal();
        keepPlace(() => sheet.style.setProperty('--fs', `${state.settings.fontSize}px`));
        break;
      case 'notation': toggleNotation(); refreshView(); break;
      case 'accidentals': cycleAccidentals(); refreshView(); break;
      case 'theme': toggleTheme(); break;
      case 'qr': sessionQrDialog(code, people); break;
      case 'as': chooseViewer(here).then((changed) => changed && sheet.isConnected && refreshView()); break;
      case 'sec': {
        const sec = b.closest('.sec');
        const n = Number(b.closest('.cont-song').dataset.n);
        const gi = Number(sec.dataset.sec);
        keepPlace(() => {
          if (sec.classList.toggle('collapsed')) collapsed[n].add(gi); else collapsed[n].delete(gi);
          b.setAttribute('aria-expanded', String(!sec.classList.contains('collapsed')));
        });
        break;
      }
      case 'exit': {
        if (owner === fb.email) {
          const v = await choiceDialog({
            title: 'Salir de la sesión',
            message: `<p>La abriste tú. ¿La terminas para todos o solo sales?</p><p class="muted small">${people.some((p) => p.email !== fb.email) ? 'Si solo sales, puedes volver con «Unirse a una sesión».' : 'No queda nadie más. Si solo sales, puedes volver con «Unirse a una sesión»; si nadie la toca en 6 horas, se cierra sola.'}</p>`,
            choices: [{ label: 'Cancelar', value: null }, { label: 'Terminar para todos', value: 'end', kind: 'danger' }, { label: 'Solo salir', value: 'leave', kind: 'primary' }],
          });
          if (!v) break;
          if (v === 'end') {
            try { await fb.sessions.end(code); forgetSession(code); } catch (err) { toast(`No se pudo terminar: ${err?.message || err}`); }
          }
        }
        go('#/');
        break;
      }
    }
  };
}

// ---------- Calendario y ensayos (grupos online) ----------

const calState = { y: null, m: null, day: null, away: null, startAway: false };
const longDate = (d, opts = { weekday: 'long', day: 'numeric', month: 'long' }) => {
  const t = new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', opts);
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const findRehearsal = (id) => state.rehearsals.find((r) => r.id === id) || null;
const rehearsalHref = (r) => `#/rehearsal/${encodeURIComponent(r.id)}`;

/** Bolos y ensayos de unos grupos: [{ date, time, kind: 'gig'|'ok'|'tent', title, sub, href, group }]. */
function calendarEvents(groups, hidden = null) {
  const ids = new Set(groups.map((g) => g.id));
  const out = [];
  for (const g of state.gigs) {
    // Sin «hidden», solo los de esos grupos; con él, todos menos los de grupos ocultos.
    if (!g.date || (hidden ? hidden.has(g.groupId || '') : !ids.has(g.groupId))) continue;
    out.push({ date: g.date, time: g.time || '', kind: 'gig', title: g.name, sub: [g.place].filter(Boolean).join(' · '), href: gigHref(g), group: findGroup(g.groupId) });
  }
  for (const r of state.rehearsals) {
    const group = findGroup(r.groupId);
    if (!group || !ids.has(r.groupId)) continue;
    const st = statusOf(r, group);
    const title = r.title || 'Ensayo';
    if (st.confirmed) {
      out.push({ date: st.confirmed.date, time: st.confirmed.time, kind: 'ok', title, sub: [`hasta ${endTime(st.confirmed.time, r.duration)}`, r.place].filter(Boolean).join(' · '), href: rehearsalHref(r), group });
    } else {
      for (const o of st.options) out.push({ date: o.date, time: o.time, kind: 'tent', title: `${title} (propuesta)`, sub: `${o.yes.length} de ${st.people.length} pueden${o.no.length ? ` · ${o.no.length} no` : ''}`, href: rehearsalHref(r), group });
    }
  }
  // Ausencias marcadas: una entrada por ausencia (la que dura varios días sale ya en curso desde hoy).
  const today = todayStr();
  for (const group of groups) {
    if (!group.shared) continue;
    const away = awayOf(group.id);
    for (const m of group.members) {
      for (const a of away.get(voterKey(m)) || []) {
        out.push({ date: a.from < today && a.to >= today ? today : a.from, from: a.from, to: a.to, time: '', kind: 'away', title: `${m.name} no está`,
          sub: [a.from !== a.to ? rangeText(a) : '', a.note].filter(Boolean).join(' · '), href: groupHref(group), group });
      }
    }
  }
  return out.sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
}

/** Ensayos (confirmados y propuestas) de todos mis grupos online. */
const rehearsalEvents = () => {
  const online = state.groups.filter((g) => g.shared);
  online.forEach((g) => watchVotes(g.id));
  return calendarEvents(online).filter((e) => e.kind !== 'gig');
};
const KIND_LABEL = { gig: 'Bolo', ok: 'Ensayo', tent: 'Propuesta', away: 'Ausencia' };
const eventItem = (e, showGroup) => `<li><a class="item ev ev-${e.kind}" href="${e.href}">
    <span class="ev-time">${e.time ? esc(e.time) : '—'}</span>
    <div class="song-meta"><div class="song-title"><span class="ev-kind">${KIND_LABEL[e.kind]}</span> ${esc(e.title)}</div>
      <div class="song-artist">${[showGroup ? esc(e.group?.name || '') : '', esc(e.sub || '')].filter(Boolean).join(' · ')}</div></div>
    <span class="chev-r">${ICON.next}</span></a></li>`;

function showCalendar(only) {
  // Sin grupo es la pestaña «Agenda» (el mes, por defecto); con grupo, la agenda de ese grupo.
  const tab = !only;
  document.title = tab ? 'Agenda · ChordBook' : 'Calendario · ChordBook';
  const now = todayStr();
  if (calState.y == null) { calState.y = +now.slice(0, 4); calState.m = +now.slice(5, 7) - 1; }
  calState.day = null; // al entrar, «Próximamente»
  // Marcar ausencia: { from, to, gids: Set, who, note } mientras se eligen los días.
  calState.away = calState.startAway ? { from: null, to: null, gids: null, who: null, note: '' } : null;
  calState.startAway = false;
  app.innerHTML = `
    ${tab ? `<header class="bar home-bar">
      <h1 class="big-title">Agenda</h1>
      <span class="spacer"></span>
      <a class="btn month-btn" href="#/gigs" aria-label="Ver la lista">${ICON.layers}<span>Lista</span></a>
      ${settingsBtn()}
    </header>` : `<header class="bar">
      <a class="icon-btn" href="${findGroup(only) ? groupHref(findGroup(only)) : '#/agenda'}" aria-label="Volver">${ICON.back}</a>
      <div class="bar-title"><div class="t">Calendario</div><div class="s">Bolos y ensayos</div></div>
    </header>`}
    <main class="library calendar${tab ? ' home' : ''}">
      <div class="cal-filter" id="calfilter" role="group" aria-label="Grupos"></div>
      <div class="cal-nav">
        <button class="icon-btn" data-act="prev" aria-label="Mes anterior">${ICON.back}</button>
        <div class="cal-month" id="calmonth"></div>
        <button class="icon-btn" data-act="next" aria-label="Mes siguiente">${ICON.next}</button>
      </div>
      <div class="cal-grid" id="calgrid"></div>
      <div class="cal-legend">${['gig', 'ok', 'tent', 'away'].map((k) => `<span><i class="cal-sw ${k}"></i>${KIND_LABEL[k]}</span>`).join('')}</div>
      <div class="cal-actions" id="calacts" hidden></div>
      ${addCard('propose', 'Proponer ensayo', ' hidden')}
      <h3 class="list-head" id="calhead"></h3>
      <ul class="songs" id="list"></ul>
    </main>
    <div class="away-bar" id="awaybar" hidden></div>
    ${tab ? tabBar('agenda') : ''}`;

  // Grupos donde puedo marcar ausencias: online, con mi correo, y estoy en él (o lo edito).
  const awayGroups = () => (myEmail() ? state.groups.filter((g) => g.shared && (myMember(g) || canEditIn(g.id))).sort(byName) : []);
  const proposeGroups = () => {
    const all = state.groups.filter((g) => g.shared && canEditIn(g.id));
    const hidden = new Set(only ? all.filter((g) => g.id !== only).map((g) => g.id) : state.settings.calHidden || []);
    const pick = all.filter((g) => !hidden.has(g.id));
    return pick.length ? pick : all;
  };
  /** A quién se le marca la ausencia en un grupo (yo, o a quien elija si solo hay un grupo y lo edito). */
  const awayMember = (g, aw = calState.away) => {
    if (aw.gids.size === 1 && aw.who && canEditIn(g.id)) return g.members.find((m) => m.id === aw.who) || myMember(g);
    return myMember(g);
  };

  const drawBar = () => {
    const bar = $('#awaybar');
    const aw = calState.away;
    bar.hidden = !aw;
    if (!aw) { bar.innerHTML = ''; return; }
    const groups = awayGroups();
    if (!aw.gids) aw.gids = new Set(groups.filter((g) => myMember(g)).map((g) => g.id)); // por defecto, todos
    const sel = groups.filter((g) => aw.gids.has(g.id));
    const one = sel.length === 1 ? sel[0] : null;
    const whoOpts = one && canEditIn(one.id) && one.members.length > 1 ? one.members : null;
    if (whoOpts && !whoOpts.some((m) => m.id === aw.who)) aw.who = myMember(one)?.id || whoOpts[0].id;
    const missing = sel.filter((g) => !awayMember(g));
    const range = aw.from ? rangeText({ from: aw.from, to: aw.to }) : '';
    bar.innerHTML = `
      <div class="ab-head"><strong>${aw.from ? `No estoy ${aw.from === aw.to ? `el ${esc(range)}` : esc(range)}` : 'Toca el primer día'}</strong>
        <span class="muted small">${aw.from ? (aw.from === aw.to ? 'Toca otro día para que sean varios (vacaciones…)' : 'Toca otro día para cambiar el último') : 'Luego, si son varios días, toca el último'}</span></div>
      ${groups.length > 1 ? `<div class="ab-groups" role="group" aria-label="Grupos a los que afecta"><span class="muted small">Afecta a</span>${groups.map((g) => `<button class="chip-btn" data-act="awayg" data-id="${esc(g.id)}" aria-pressed="${aw.gids.has(g.id)}">${esc(g.name)}</button>`).join('')}</div>` : ''}
      <div class="ab-row">
        ${whoOpts ? `<select name="awaywho" aria-label="Quién">${whoOpts.map((m) => `<option value="${esc(m.id)}"${m.id === aw.who ? ' selected' : ''}>${esc(m.name)}${m === myMember(one) ? ' (yo)' : ''}</option>`).join('')}</select>` : ''}
        <input name="awaynote" maxlength="120" placeholder="Motivo (opcional)" autocomplete="off" value="${esc(aw.note)}">
      </div>
      ${missing.length ? `<p class="muted small">No estás en ${missing.map((g) => esc(g.name)).join(', ')}: elige solo ese grupo para marcarla a alguien.</p>` : ''}
      <div class="ab-row ab-btns">
        <button class="btn" data-act="awaycancel">Cancelar</button>
        <button class="btn primary" data-act="awaysave"${!aw.from || !sel.length || missing.length ? ' disabled' : ''}>Guardar</button>
      </div>`;
  };

  const draw = () => {
    // Todos los grupos con algo en la agenda (los online, por los ensayos) se pueden filtrar.
    const all = state.groups.filter((g) => g.shared || state.gigs.some((x) => x.groupId === g.id && x.date)).sort(byName);
    all.filter((g) => g.shared).forEach((g) => watchVotes(g.id));
    const hidden = new Set(only ? state.groups.filter((g) => g.id !== only).map((g) => g.id) : state.settings.calHidden || []);
    const shown = all.filter((g) => !hidden.has(g.id));
    $('#calfilter').innerHTML = all.length > 1 ? all.map((g) => `<button class="chip-btn" data-act="filter" data-id="${esc(g.id)}" aria-pressed="${!hidden.has(g.id)}">${esc(g.name)}</button>`).join('') : '';
    const events = calendarEvents(shown.filter((g) => g.shared), only ? new Set([...hidden, '']) : hidden);
    const byDay = new Map();
    const add = (d, e) => byDay.set(d, [...(byDay.get(d) || []), e]);
    for (const e of events) {
      if (e.kind !== 'away') { add(e.date, e); continue; }
      // Una ausencia sale en cada día que dura (hasta dos meses).
      const d = new Date(`${e.from}T12:00:00Z`);
      for (let i = 0; i < 62; i++, d.setUTCDate(d.getUTCDate() + 1)) {
        const k = d.toISOString().slice(0, 10);
        if (k > e.to) break;
        add(k, e);
      }
    }
    const aw = calState.away;
    const first = `${calState.y}-${String(calState.m + 1).padStart(2, '0')}-01`;
    $('#calmonth').textContent = longDate(first, { month: 'long', year: 'numeric' });
    $('#calgrid').innerHTML = ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => `<div class="cal-dow">${d}</div>`).join('')
      + monthGrid(calState.y, calState.m).flat().map((d) => {
        if (!d) return '<div class="cal-day empty"></div>';
        const kinds = [...new Set((byDay.get(d) || []).map((e) => e.kind))];
        const inRange = aw?.from && d >= aw.from && d <= aw.to;
        // Realces: el bolo llena el día, el ensayo (o la propuesta) lo bordea y la ausencia raya el fondo.
        const cls = `${kinds.map((k) => ` has-${k}`).join('')}${d === now ? ' today' : ''}${!aw && d === calState.day ? ' sel' : ''}${d < now ? ' past' : ''}${inRange ? ' in-range' : ''}${inRange && d === aw.from ? ' r-start' : ''}${inRange && d === aw.to ? ' r-end' : ''}`;
        return `<button class="cal-day${cls}" data-act="day" data-d="${d}"${aw && d < now ? ' disabled' : ''} aria-pressed="${!!inRange}" aria-label="${esc(longDate(d))}${kinds.length ? `: ${kinds.map((k) => KIND_LABEL[k]).join(', ')}` : ''}">
          <span class="cal-n">${+d.slice(8)}</span></button>`;
      }).join('');
    const day = calState.day;
    // Al tocar un día (de hoy en adelante): marcar ausencia o proponer ensayo.
    const acts = $('#calacts');
    const canAway = awayGroups().length > 0;
    const canPropose = shown.some((g) => canEditIn(g.id));
    acts.hidden = !!aw || !day || day < now || (!canAway && !canPropose);
    acts.innerHTML = acts.hidden ? '' : `${canAway ? `<button class="btn" data-act="markaway">${ICON.calendar}<span>Marcar ausencia</span></button>` : ''}
      ${canPropose ? `<button class="btn primary" data-act="propose">${ICON.plus}<span>Proponer ensayo</span></button>` : ''}`;
    // En la lista, solo bolos y ensayos; las ausencias se ven rayadas en el mes y, al tocar un
    // día, en una línea aparte («No están: …»).
    const dayAll = day ? byDay.get(day) || [] : [];
    const list = day ? dayAll.filter((e) => e.kind !== 'away') : events.filter((e) => e.kind !== 'away' && e.date >= now).slice(0, 30);
    const away = dayAll.filter((e) => e.kind === 'away');
    $('#calhead').textContent = day ? longDate(day) : 'Próximamente';
    const multi = shown.length > 1;
    $('#list').innerHTML = (list.length
      ? (day ? list.map((e) => eventItem(e, multi)) : list.map((e, i) => `${i === 0 || list[i - 1].date !== e.date ? `<li class="ev-date">${esc(longDate(e.date))}</li>` : ''}${eventItem(e, multi)}`)).join('')
      : `<li class="empty">${day ? 'Ni bolos ni ensayos este día.' : 'No hay nada programado.'}${!day && (canAway || canPropose) ? '<br>Toca un día para marcar una ausencia o proponer un ensayo.' : ''}</li>`)
      + (away.length ? `<li class="cal-away-line"><i class="cal-sw away"></i><span><b>No están:</b> ${away.map((e) => `${esc(e.title.replace(/ no está$/, ''))}${e.sub ? ` <span class="muted">(${esc(e.sub)})</span>` : ''}`).join(', ')}</span></li>` : '');
    app.querySelector('.add-card[data-act=propose]').hidden = !!aw || !!day || !canPropose;
    // La barra de la ausencia no se rehace mientras se escribe en ella.
    if (!$('#awaybar').contains(document.activeElement)) drawBar();
  };
  draw();
  refreshView = draw;

  app.oninput = (e) => {
    if (e.target.name === 'awaynote' && calState.away) calState.away.note = e.target.value;
  };
  app.onchange = (e) => {
    if (e.target.name === 'awaywho' && calState.away) { calState.away.who = e.target.value; drawBar(); }
  };
  app.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const aw = calState.away;
    switch (b.dataset.act) {
      case 'prev': case 'next': {
        const t = calState.y * 12 + calState.m + (b.dataset.act === 'next' ? 1 : -1);
        calState.y = Math.floor(t / 12); calState.m = t % 12; calState.day = null;
        draw();
        break;
      }
      case 'day': {
        const d = b.dataset.d;
        if (aw) {
          // Primer toque: el primer día; luego, el último (o un día antes pasa a ser el primero).
          if (d < now) break;
          if (!aw.from || d < aw.from) { aw.to = aw.from && d < aw.from ? aw.to : d; aw.from = d; } else aw.to = d;
          draw(); drawBar();
          break;
        }
        calState.day = calState.day === d ? null : d;
        draw();
        break;
      }
      case 'markaway':
        calState.away = { from: calState.day, to: calState.day, gids: null, who: null, note: '' };
        draw(); drawBar();
        break;
      case 'awayg':
        if (aw.gids.has(b.dataset.id)) aw.gids.delete(b.dataset.id); else aw.gids.add(b.dataset.id);
        drawBar();
        break;
      case 'awaycancel':
        calState.away = null;
        draw(); drawBar();
        break;
      case 'awaysave': {
        if (!aw?.from) break;
        const sel = awayGroups().filter((g) => aw.gids.has(g.id));
        const a = { id: uid(), from: aw.from, to: aw.to, note: aw.note.trim() };
        const who = [];
        calState.away = null;
        calState.day = null;
        for (const g of sel) {
          const m = awayMember(g, aw);
          if (!m) continue;
          const cur = awayOf(g.id).get(voterKey(m)) || [];
          // Las ya pasadas se quitan al guardar: no hace falta guardarlas.
          await saveAway(g.id, m, [...cur.filter((x) => x.to >= todayStr()), a]);
          who.push(m);
        }
        draw(); drawBar();
        if (who.length) toast(`Marcado: ${who[0] === myMember(sel[0]) ? 'no estás' : `${who[0].name} no está`} ${a.from === a.to ? `el ${longDate(a.from)}` : rangeText(a)}${sel.length > 1 ? ` (en ${sel.length} grupos)` : ''}`);
        break;
      }
      case 'filter': {
        if (only) { only = null; }
        const all = state.groups.filter((g) => g.shared || state.gigs.some((x) => x.groupId === g.id && x.date)).map((g) => g.id);
        const hidden = new Set(state.settings.calHidden || []);
        if (hidden.has(b.dataset.id)) hidden.delete(b.dataset.id); else hidden.add(b.dataset.id);
        if (all.every((id) => hidden.has(id))) hidden.delete(b.dataset.id); // al menos uno
        state.settings.calHidden = [...hidden];
        persistLocal();
        draw();
        break;
      }
      case 'propose': {
        const r = await rehearsalDialog(null, { groups: proposeGroups(), date: calState.day && calState.day >= todayStr() ? calState.day : '' });
        if (r) go(rehearsalHref(r));
        break;
      }
    }
  };
}

/** Proponer o cambiar un ensayo: grupo, opciones (día y hora), lugar, duración, repertorio y nota. */
function rehearsalDialog(r, { groups = [], date = '' } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm form-dlg reh-dlg';
    const opts = r ? sortOptions(r.options) : [{ id: uid(), date, time: '20:00' }];
    const optRow = (o) => `<div class="reh-opt-row" data-id="${esc(o.id)}">
        <input type="date" name="d" value="${esc(o.date)}" required aria-label="Día">
        <input type="time" name="t" value="${esc(o.time)}" required aria-label="Hora">
        <button type="button" class="icon-btn sm" data-r="delopt" aria-label="Quitar esta opción">${ICON.close}</button></div>`;
    const repOptions = (gid) => [{ value: '', label: 'Ninguno' },
      ...state.books.filter((b) => b.sharedIn === gid).sort(byName).map((b) => ({ value: `book:${b.id}`, label: `Cancionero: ${b.name}` })),
      ...state.gigs.filter((g) => g.sharedIn === gid).sort(byName).map((g) => ({ value: `gig:${g.id}`, label: `Bolo: ${g.name}` }))];
    const cur = r?.repertoire ? `${r.repertoire.type}:${r.repertoire.id}` : '';
    const selectHtml = (gid) => repOptions(gid).map((o) => `<option value="${esc(o.value)}"${o.value === cur ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
    const firstGid = r ? r.groupId : groups[0]?.id;
    // Por defecto, todo el grupo; al cambiarlo, los que ya estaban convocados siguen marcados.
    const invited = new Set(r ? r.members : []);
    const whoHtml = (gid) => (findGroup(gid)?.members || []).map((m) => `<label class="pick-chip"><input type="checkbox" name="who" value="${esc(m.id)}"${!r || invited.has(m.id) ? ' checked' : ''}><span>${esc(m.name)}</span></label>`).join('');
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${r ? 'Ensayo' : 'Proponer ensayo'}</h2>
        ${!r && groups.length > 1 ? `<label class="form-field"><span>Grupo</span><select name="group">${groups.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}</select></label>` : ''}
        <fieldset class="reh-opts"><legend>Opciones de día y hora</legend>
          <div id="optrows">${opts.map(optRow).join('')}</div>
          <div id="awaywarn" class="reh-warn" hidden></div>
          <button type="button" class="chip-btn" data-r="addopt">${ICON.plus}<span>Añadir otra opción</span></button>
          <p class="muted small">Cada integrante marca las que puede. Se confirma la primera en la que puedan todos.</p>
        </fieldset>
        <fieldset class="reh-who"><legend>Convocados</legend>
          <div id="whorows" class="who-picks">${whoHtml(firstGid)}</div>
          <p class="muted small">Solo cuentan sus respuestas para confirmarlo.</p>
        </fieldset>
        <label class="form-field"><span>Título</span><input name="title" value="${esc(r?.title || '')}" placeholder="Ensayo" autocomplete="off"></label>
        <label class="form-field"><span>Lugar</span><input name="place" value="${esc(r?.place || '')}" placeholder="Opcional" autocomplete="off"></label>
        <label class="form-field"><span>Duración</span><select name="duration">${[60, 90, 120, 150, 180, 240].map((m) => `<option value="${m}"${(r?.duration || 120) === m ? ' selected' : ''}>${m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`}</option>`).join('')}</select></label>
        <label class="form-field"><span>Repertorio</span><select name="rep">${selectHtml(firstGid)}</select></label>
        <label class="form-field"><span>Nota</span><textarea name="note" rows="2" placeholder="Opcional">${esc(r?.note || '')}</textarea></label>
        <div class="confirm-actions">
          <button class="btn" type="button" data-r="cancel">Cancelar</button>
          <button class="btn primary" type="submit">${r ? 'Guardar' : 'Proponer'}</button>
        </div>
      </form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    // Quién ha marcado que no está en alguna de las fechas (de los convocados).
    const warn = () => {
      const g = findGroup(form.elements.group?.value || firstGid);
      const box = dlg.querySelector('#awaywarn');
      if (!g?.shared) { box.hidden = true; return; }
      const ids = [...dlg.querySelectorAll('[name=who]:checked')].map((x) => x.value);
      const dates = [...new Set([...dlg.querySelectorAll('.reh-opt-row [name=d]')].map((x) => x.value).filter((d) => DATE_RE.test(d)))].sort();
      const lines = dates.map((d) => ({ d, who: awayPeople(g, d, ids) })).filter((x) => x.who.length);
      box.hidden = !lines.length;
      box.innerHTML = lines.map(({ d, who }) => `<p>${ICON.info}<span><b>${esc(shortDate(d))}</b>: no está${who.length > 1 ? 'n' : ''} ${who.map(({ m, a }) => `${esc(m.name)}${a.note ? ` (${esc(a.note)})` : ''}`).join(', ')}</span></p>`).join('');
    };
    form.elements.group?.addEventListener('change', () => {
      form.elements.rep.innerHTML = selectHtml(form.elements.group.value);
      dlg.querySelector('#whorows').innerHTML = whoHtml(form.elements.group.value);
      warn();
    });
    form.addEventListener('input', warn);
    form.addEventListener('change', warn);
    warn();
    let result = null;
    form.addEventListener('submit', (e) => {
      const rows = [...dlg.querySelectorAll('.reh-opt-row')].map((row) => ({ id: row.dataset.id, date: row.querySelector('[name=d]').value, time: row.querySelector('[name=t]').value }));
      const options = rows.filter((o) => DATE_RE.test(o.date) && TIME_RE.test(o.time));
      if (!options.length) { e.preventDefault(); toast('Pon al menos un día y una hora.'); return; }
      const members = [...dlg.querySelectorAll('[name=who]:checked')].map((x) => x.value);
      if (!members.length) { e.preventDefault(); toast('Convoca al menos a una persona.'); return; }
      const [type, id] = form.elements.rep.value.split(':');
      result = {
        groupId: r ? r.groupId : form.elements.group?.value || groups[0]?.id,
        options,
        title: form.elements.title.value.trim(),
        place: form.elements.place.value.trim(),
        duration: Number(form.elements.duration.value) || 120,
        note: form.elements.note.value.trim(),
        repertoire: type ? { type, id } : null,
        members,
      };
    });
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-r=addopt]')) {
        const rows = dlg.querySelectorAll('.reh-opt-row');
        const last = rows[rows.length - 1];
        const wrap = document.createElement('div');
        wrap.innerHTML = optRow({ id: uid(), date: last?.querySelector('[name=d]').value || date, time: last?.querySelector('[name=t]').value || '20:00' });
        dlg.querySelector('#optrows').append(wrap.firstElementChild);
      } else if (e.target.closest('[data-r=delopt]')) {
        if (dlg.querySelectorAll('.reh-opt-row').length > 1) e.target.closest('.reh-opt-row').remove();
        warn();
      } else if (e.target.closest('[data-r=cancel]') || e.target === dlg) dlg.close();
    });
    dlg.addEventListener('close', () => {
      dlg.remove();
      if (!result) return resolve(null);
      const group = findGroup(result.groupId);
      if (!group || !canEditIn(group.id)) { toast('No tienes permiso de edición en ese grupo.'); return resolve(null); }
      const { repertoire, ...rest } = result;
      let target = r;
      if (target) {
        Object.assign(target, rest);
        if (repertoire) target.repertoire = repertoire; else delete target.repertoire;
        if (target.closed && !target.options.some((o) => o.id === target.closed)) delete target.closed;
      } else {
        target = { id: uid(), ...rest, ...(repertoire ? { repertoire } : {}), sharedIn: group.id, createdAt: Date.now() };
        state.rehearsals.push(target);
      }
      save(target);
      resolve(target);
    });
    dlg.showModal();
  });
}

/** Ausencias marcadas en un grupo online: Map(voter → [{ id, from, to, note }]). */
const awayOf = (gid) => { watchVotes(gid); return awayRanges(votesBy[gid] || []); };
/** Estado de un ensayo con sus respuestas y las ausencias del grupo. */
const statusOf = (r, group) => rehearsalStatus(r, group, votesOf(r), awayOf(r.groupId));
/** Quiénes no están un día (con su ausencia): [{ m, a }]. */
const awayPeople = (group, date, ids = null) => {
  const away = awayOf(group.id);
  return group.members.filter((m) => !ids || ids.includes(m.id)).map((m) => ({ m, a: awayOn(away, voterKey(m), date) })).filter((x) => x.a);
};
const rangeText = (a) => (a.from === a.to ? longDate(a.from) : `del ${shortDate(a.from)} al ${shortDate(a.to)}`);
const shortDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });

/** Guarda las ausencias de un integrante (las mías o, si edito, las de quien no tiene correo). */
async function saveAway(gid, member, list) {
  const voter = voterKey(member);
  const answers = Object.fromEntries(list.map((a) => [a.id, { from: a.from, to: a.to, note: a.note || '' }]));
  const all = votesBy[gid] || [];
  votesBy = { ...votesBy, [gid]: [...all.filter((v) => !(v.rid === AWAY_RID && v.voter === voter)), { rid: AWAY_RID, voter, answers }] };
  refreshView?.();
  try {
    await providers.firebase.votes.set(gid, AWAY_RID, voter, answers);
  } catch (e) {
    toast(e?.code === 'permission-denied' ? 'No puedes marcar ausencias por esa persona.' : `No se pudo guardar: ${e?.message || e}`);
  }
}

/** Mi respuesta (o la de alguien sin correo, si edito) a una opción de un ensayo. */
async function setVote(r, member, optId, value) {
  const voter = voterKey(member);
  const list = votesBy[r.groupId] || [];
  const old = list.find((v) => v.rid === r.id && v.voter === voter);
  const answers = { ...old?.answers };
  if (answers[optId] === value) delete answers[optId]; else answers[optId] = value; // tocar otra vez: sin responder
  votesBy = { ...votesBy, [r.groupId]: [...list.filter((v) => v !== old), { rid: r.id, voter, answers }] };
  refreshView?.();
  try {
    await providers.firebase.votes.set(r.groupId, r.id, voter, answers);
  } catch (e) {
    toast(e?.code === 'permission-denied' ? 'No puedes responder por esa persona.' : `No se pudo guardar la respuesta: ${e?.message || e}`);
  }
}

function showRehearsal(id) {
  if (!findRehearsal(id)) return go('#/calendar');
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" id="back" href="#/calendar" aria-label="Volver al calendario">${ICON.back}</a>
      <div class="bar-title"><div class="t" id="rtitle"></div><div class="s" id="rinfo"></div></div>
      <details class="menu" id="rmenu" hidden>
        <summary class="icon-btn" aria-label="Más opciones">${ICON.more}</summary>
        <div class="menu-pop">
          <button data-act="edit">Cambiar ensayo</button>
          <button data-act="del" class="danger-text">Eliminar ensayo</button>
        </div>
      </details>
    </header>
    <main class="library rehearsal" id="rmain"></main>`;
  const menu = $('#rmenu');
  const draw = () => {
    const r = findRehearsal(id);
    if (!r) { toast('Ese ensayo ya no existe'); return go('#/calendar'); }
    const group = findGroup(r.groupId);
    const st = statusOf(r, group);
    const me = myMember(group);
    const edit = canEditIn(r.groupId);
    document.title = `${r.title || 'Ensayo'} · ChordBook`;
    $('#back').href = `#/calendar/${encodeURIComponent(r.groupId)}`;
    $('#rtitle').textContent = r.title || 'Ensayo';
    $('#rinfo').textContent = group?.name || '';
    menu.hidden = !edit;
    const rep = r.repertoire && (r.repertoire.type === 'book' ? findBook(r.repertoire.id) : findGig(r.repertoire.id));
    const repHref = rep && (r.repertoire.type === 'book' ? `#/book/${encodeURIComponent(rep.id)}` : gigHref(rep));
    const mark = (m, o) => {
      const a = o.yes.includes(m) ? 'yes' : o.no.includes(m) ? 'no' : 'pend';
      const can = !m.email && edit; // quien edita responde por quien no tiene correo
      const off = o.away[m.id];
      const label = `${esc(m.name)}${m === me ? ' (tú)' : ''}${off ? ` · no está${off.note ? `: ${esc(off.note)}` : ''}` : ''}`;
      const sym = a === 'yes' ? '✓' : a === 'no' ? '✗' : '·';
      return can
        ? `<button class="who who-${a}" data-act="proxy" data-m="${esc(m.id)}" data-o="${esc(o.id)}" title="Responder por ${esc(m.name)}">${sym} ${label}</button>`
        : `<span class="who who-${a}">${sym} ${label}</span>`;
    };
    const names = (list) => list.map((m) => esc(m.name)).join(', ');
    const c = st.confirmed;
    const allIn = st.people.length === (group?.members.length || 0);
    const short = (o) => `${esc(o.date.slice(8))}/${esc(o.date.slice(5, 7))}<br>${esc(o.time)}`;
    const cell = (m, o) => (o.yes.includes(m) ? '<td class="av-yes" title="Puede">✓</td>'
      : o.away[m.id] ? `<td class="av-away" title="No está${o.away[m.id].note ? `: ${esc(o.away[m.id].note)}` : ''}">✗</td>`
      : o.no.includes(m) ? '<td class="av-no" title="No puede">✗</td>' : '<td class="av-pend" title="Sin responder">·</td>');
    $('#rmain').innerHTML = `
      ${c
        ? `<p class="reh-banner ok">✓ ${st.manual ? 'Cerrado' : 'Confirmado'}: <strong>${esc(longDate(c.date).toLowerCase())}</strong>, de ${esc(c.time)} a ${esc(endTime(c.time, r.duration))}${st.manual && (c.no.length || c.pending.length)
          ? `<span class="reh-miss">${c.no.length ? `No pueden: ${names(c.no)}. ` : ''}${c.pending.length ? `Sin responder: ${names(c.pending)}.` : ''}</span>` : ''}</p>`
        : `<p class="reh-banner tent">Propuesta: se confirma cuando puedan todos los convocados (${st.people.length}) en alguna opción${edit ? ', o cuando la cierres a mano' : ''}.</p>`}
      <dl class="reh-info">
        <dt>Convocados</dt><dd>${allIn ? `Todo el grupo (${st.people.length})` : `${st.people.length}: ${names(st.people)}`}</dd>
        ${r.place ? `<dt>Lugar</dt><dd>${esc(r.place)}</dd>` : ''}
        <dt>Duración</dt><dd>${r.duration % 60 ? `${Math.floor(r.duration / 60)} h ${r.duration % 60} min` : `${r.duration / 60} h`}</dd>
        ${rep ? `<dt>Repertorio</dt><dd><a href="${repHref}">${esc(rep.name)}</a></dd>` : ''}
        ${r.note ? `<dt>Nota</dt><dd class="reh-note">${esc(r.note)}</dd>` : ''}
      </dl>
      <h3 class="list-head">${st.confirmed ? 'Respuestas' : 'Opciones'}</h3>
      <ul class="reh-opts-list">${st.options.map((o) => {
        const mine = me && st.people.includes(me) ? (o.yes.includes(me) ? 'yes' : o.no.includes(me) ? 'no' : '') : null;
        return `<li class="reh-opt${st.confirmed?.id === o.id ? ' chosen' : ''}${o.date < todayStr() ? ' past' : ''}" data-o="${esc(o.id)}">
          <div class="reh-opt-head">
            <div><div class="song-title">${esc(longDate(o.date))} · ${esc(o.time)}</div>
              <div class="song-artist">${o.yes.length} de ${st.people.length} pueden${o.no.length ? ` · ${o.no.length} no` : ''}${o.pending.length ? ` · faltan ${o.pending.length}` : ''}</div></div>
            ${mine !== null ? `<div class="vote-btns" role="group" aria-label="¿Puedes?">
              <button class="btn sm${mine === 'yes' ? ' primary' : ''}" data-act="vote" data-v="1" aria-pressed="${mine === 'yes'}">Puedo</button>
              <button class="btn sm${mine === 'no' ? ' danger-fill' : ''}" data-act="vote" data-v="0" aria-pressed="${mine === 'no'}">No puedo</button></div>` : ''}
          </div>
          <div class="who-list">${st.people.map((m) => mark(m, o)).join('')}</div>
          ${edit ? (st.manual && c?.id === o.id
            ? '<button class="chip-btn reh-close" data-act="reopen">Reabrir: volver a esperar respuestas</button>'
            : c?.id === o.id ? '' : `<button class="chip-btn reh-close" data-act="close">Cerrar aquí${o.yes.length < st.people.length ? ` (pueden ${o.yes.length} de ${st.people.length})` : ''}</button>`) : ''}
        </li>`;
      }).join('')}</ul>
      ${st.people.length && st.options.length > 1 ? `<h3 class="list-head">Disponibilidad por integrante</h3>
      <div class="avail-wrap"><table class="avail">
        <thead><tr><th></th>${st.options.map((o) => `<th class="${c?.id === o.id ? 'chosen' : ''}">${short(o)}</th>`).join('')}<th>Puede</th></tr></thead>
        <tbody>${st.people.map((m) => `<tr><th>${esc(m.name)}${m === me ? ' (tú)' : ''}</th>${st.options.map((o) => cell(m, o)).join('')}<td class="av-sum">${st.options.filter((o) => o.yes.includes(m)).length}/${st.options.length}</td></tr>`).join('')}</tbody>
      </table></div>` : ''}
      ${st.options.some((o) => Object.keys(o.away).length) ? '<p class="hint">El ✗ en gris es de quien marcó con antelación que no está ese día (en el grupo, «Ausencias»). Si responde, manda su respuesta.</p>' : ''}
      ${me && !st.people.includes(me) ? '<p class="hint">Entraste en el grupo después de proponerlo: tu respuesta no cuenta para este ensayo.</p>' : ''}`;
  };
  draw();
  refreshView = draw;
  app.onclick = async (e) => {
    if (menu.open && !e.target.closest('.menu')) menu.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const r = findRehearsal(id);
    if (!r) return;
    const group = findGroup(r.groupId);
    switch (b.dataset.act) {
      case 'vote': {
        const me = myMember(group);
        if (me) setVote(r, me, b.closest('[data-o]').dataset.o, b.dataset.v === '1');
        break;
      }
      case 'proxy': {
        const m = group?.members.find((x) => x.id === b.dataset.m);
        if (!m) break;
        const a = votesOf(r).find((v) => v.voter === voterKey(m))?.answers?.[b.dataset.o];
        // · → ✓ → ✗ → ·
        if (a === true) setVote(r, m, b.dataset.o, false);
        else if (a === false) setVote(r, m, b.dataset.o, false); // quita el ✗
        else setVote(r, m, b.dataset.o, true);
        break;
      }
      case 'close':
      case 'reopen': {
        if (noEdit(r)) break;
        if (b.dataset.act === 'close') r.closed = b.closest('[data-o]').dataset.o;
        else delete r.closed;
        save(r);
        draw();
        toast(b.dataset.act === 'close' ? 'Ensayo cerrado: ya sale confirmado en la agenda' : 'Reabierto: vuelve a esperar respuestas');
        break;
      }
      case 'edit':
        menu.open = false;
        if (noEdit(r)) break;
        await rehearsalDialog(r);
        draw();
        break;
      case 'del': {
        menu.open = false;
        if (noEdit(r)) break;
        const ok = await confirmDialog({ title: `¿Eliminar «${r.title || 'Ensayo'}»?`, message: '<p>Desaparece para todo el grupo, con sus respuestas.</p>', confirmLabel: 'Eliminar ensayo' });
        if (!ok) break;
        state.rehearsals = state.rehearsals.filter((x) => x !== r);
        persistLocal();
        removeItem(r, 'rehearsals');
        providers.firebase.votes.removeFor(r.groupId, r.id).catch(() => {});
        go(`#/calendar/${encodeURIComponent(r.groupId)}`);
        break;
      }
    }
  };
}

// ---------- Copia de seguridad (.json) e importación ----------

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Copia completa en un .json: canciones, cancioneros, bolos, grupos y sus ajustes (lo que «Importar…» recupera). */
function exportBackup() {
  const lib = { app: 'chordbook', version: 3, exportedAt: Date.now(), songs: state.songs, books: state.books, gigs: state.gigs, groups: state.groups };
  download(new Blob([JSON.stringify(lib, null, 1)], { type: 'application/json' }), `chordbook-${todayStr()}.json`);
  toast(`Copia exportada: ${plural(state.songs.length, 'canción', 'canciones')}`);
}

const LINE_TYPES = new Set(['chords', 'lyrics', 'section', 'blank']);
const validId = (id) => (typeof id === 'string' && id ? id : uid());
const stampOf = (x, now) => Number(x.updatedAt) || now;
const sectionsOf = (x) => (x.sections && typeof x.sections === 'object' ? { ...x.sections } : {});
const toneOf = (x) => (Number.isFinite(x.transpose) ? { transpose: x.transpose } : {});

/** Marcas de secciones en el audio: { track, at: { clave de sección: segundos } }. */
function sanitizeSync(x) {
  const track = parseAudio(x?.track);
  if (!track || !x.at || typeof x.at !== 'object') return null;
  const at = Object.fromEntries(Object.entries(x.at).filter(([, t]) => Number.isFinite(t) && t >= 0));
  return Object.keys(at).length ? { track, at } : null;
}

function sanitizeSong(s) {
  const now = Date.now();
  return {
    id: validId(s.id),
    title: String(s.title || 'Sin título'),
    artist: String(s.artist || ''),
    lines: s.lines.filter((l) => l && LINE_TYPES.has(l.type) && (l.type !== 'chords' || Array.isArray(l.items))),
    viewTranspose: Number(s.viewTranspose) || 0,
    ...(Number(s.duration) > 0 ? { duration: Math.round(Number(s.duration)) } : {}),
    ...(s.key && Number.isInteger(s.key.pc) && s.key.pc >= 0 && s.key.pc < 12 ? { key: { pc: s.key.pc, minor: !!s.key.minor } } : {}),
    ...(sanitizeSongVoices(s.voices) ? { voices: sanitizeSongVoices(s.voices) } : {}),
    ...(audioOf(s) ? { audio: audioOf(s) } : {}),
    ...(sanitizeSync(s.sync) ? { sync: sanitizeSync(s.sync) } : {}),
    ...(sanitizeMix(s.mix) ? { mix: sanitizeMix(s.mix) } : {}),
    ...(sanitizeRemix(s.remix) ? { remix: sanitizeRemix(s.remix) } : {}),
    ...(sanitizeComments(s.comments).length ? { comments: sanitizeComments(s.comments) } : {}),
    ...(s.scale && SCALES[s.scale.type] ? { scale: { type: s.scale.type, ...(Number.isInteger(s.scale.root) && s.scale.root >= 0 && s.scale.root < 12 ? { root: s.scale.root } : {}) } } : {}),
    createdAt: Number(s.createdAt) || now,
    updatedAt: stampOf(s, now),
  };
}

/** Voces de la versión anterior (las pasa a las canciones migrateVoices, al llegar). */
const legacy = (x) => ({
  ...(x.voices && typeof x.voices === 'object' ? { voices: JSON.parse(JSON.stringify(x.voices)) } : {}),
  ...(typeof x.mainVoice === 'string' && x.mainVoice ? { mainVoice: x.mainVoice } : {}),
});

function sanitizeBook(b) {
  const now = Date.now();
  return {
    id: validId(b.id),
    name: String(b.name || 'Cancionero'),
    entries: (Array.isArray(b.entries) ? b.entries : [])
      .filter((e) => e && typeof e.songId === 'string')
      .map((e) => ({ songId: e.songId, sections: sectionsOf(e), ...toneOf(e) })),
    ...(b.transitions ? { transitions: true } : {}),
    ...(typeof b.groupId === 'string' && b.groupId ? { groupId: b.groupId } : {}),
    ...(typeof b.mainSinger === 'string' && b.mainSinger ? { mainSinger: b.mainSinger } : {}),
    ...(sanitizeVoiceMap(b.voiceMap) ? { voiceMap: sanitizeVoiceMap(b.voiceMap) } : {}),
    ...legacy(b),
    createdAt: Number(b.createdAt) || now,
    updatedAt: stampOf(b, now),
  };
}

function sanitizeGig(g) {
  const now = Date.now();
  return {
    id: validId(g.id),
    name: String(g.name || 'Bolo'),
    date: /^\d{4}-\d{2}-\d{2}$/.test(g.date) ? g.date : '',
    ...(TIME_RE.test(g.time || '') ? { time: g.time } : {}),
    place: String(g.place || ''),
    items: (Array.isArray(g.items) ? g.items : []).flatMap((it) => {
      if (it?.type === 'book' && typeof it.bookId === 'string') {
        // Tonos propios del bolo para canciones de ese cancionero: { songId: semitonos }.
        const tones = Object.fromEntries(Object.entries(it.tones && typeof it.tones === 'object' ? it.tones : {}).filter(([, v]) => Number.isInteger(v) && Math.abs(v) < 12));
        return [{ type: 'book', bookId: it.bookId, ...(Object.keys(tones).length ? { tones } : {}) }];
      }
      if (it?.type === 'song' && typeof it.songId === 'string') return [{ type: 'song', songId: it.songId, sections: sectionsOf(it), ...toneOf(it) }];
      return [];
    }),
    ...(g.transitions ? { transitions: true } : {}),
    ...(typeof g.groupId === 'string' && g.groupId ? { groupId: g.groupId } : {}),
    ...(sanitizeVoiceMap(g.voiceMap) ? { voiceMap: sanitizeVoiceMap(g.voiceMap) } : {}),
    ...legacy(g),
    createdAt: Number(g.createdAt) || now,
    updatedAt: stampOf(g, now),
  };
}

/** Comentarios del grupo (de este dispositivo): { songId: [comentario] }, o null. */
function groupCommentsOf(g) {
  if (!g?.comments || typeof g.comments !== 'object') return null;
  const out = {};
  for (const [id, list] of Object.entries(g.comments)) { const l = sanitizeComments(list); if (l.length) out[id] = l; }
  return Object.keys(out).length ? out : null;
}

function sanitizeGroup(g) {
  const now = Date.now();
  return {
    id: validId(g.id),
    name: String(g.name || 'Grupo'),
    ...(Array.isArray(g.roles) ? { roles: sanitizeRoles(g.roles) } : {}),
    members: sanitizeMembers(g.members, groupRoles({ roles: sanitizeRoles(g.roles) })),
    ...(sanitizeVoiceMap(g.voiceMap) ? { voiceMap: sanitizeVoiceMap(g.voiceMap) } : {}),
    ...(g.voiceModel === 2 ? { voiceModel: 2 } : legacy(g)),
    ...(groupCommentsOf(g) ? { comments: groupCommentsOf(g) } : {}),
    createdAt: Number(g.createdAt) || now,
    updatedAt: stampOf(g, now),
  };
}

const SANITIZE = { songs: sanitizeSong, books: sanitizeBook, gigs: sanitizeGig, groups: sanitizeGroup, rehearsals: (r) => sanitizeRehearsal(r) };
const COUNT_WORDS = { songs: ['canción', 'canciones'], books: ['cancionero', 'cancioneros'], gigs: ['bolo', 'bolos'], groups: ['grupo', 'grupos'] };
const countText = (counts) =>
  COLLECTIONS.filter((c) => counts[c]).map((c) => plural(counts[c], ...COUNT_WORDS[c])).join(', ') || 'nada';

/**
 * Restaura una copia completa (chordbook.json). Se elige entre:
 *  - Combinar: añade lo que falta y actualiza lo que sea más reciente en la copia. No borra.
 *  - Reemplazar: la biblioteca pasa a ser la de la copia (con una segunda confirmación).
 */
async function restoreBackup(data, fileName) {
  const raw = parseLibrary(data);
  const lib = {};
  for (const c of COLLECTIONS) lib[c] = raw[c].filter((x) => x && typeof x === 'object' && (c !== 'songs' || Array.isArray(x.lines))).map(SANITIZE[c]);
  // Los grupos online no se importan ni se borran desde una copia: viven en la nube.
  const shared = state.groups.filter((g) => g.shared);
  lib.groups = lib.groups.filter((g) => !shared.some((x) => x.id === g.id));
  const counts = Object.fromEntries(COLLECTIONS.map((c) => [c, lib[c].length]));
  const when = Number(data.exportedAt || data.savedAt);
  const choice = await choiceDialog({
    title: 'Importar copia',
    message: `<p><strong>${esc(fileName)}</strong>${when ? ` (del ${esc(new Date(when).toLocaleDateString('es-ES'))})` : ''}: ${countText(counts)}.</p>
      <p><strong>Combinar</strong>: añade lo que no tengas y actualiza lo que esté más reciente en la copia. No se borra nada.</p>
      <p><strong>Reemplazar todo</strong>: tu biblioteca queda exactamente como en la copia y se borra lo demás.</p>`,
    choices: [
      { label: 'Cancelar', value: null },
      { label: 'Reemplazar todo', value: 'replace', kind: 'danger' },
      { label: 'Combinar', value: 'merge', kind: 'primary' },
    ],
  });
  if (!choice) return null;
  const now = Date.now();
  const result = { added: 0, updated: 0, removed: 0 };
  if (choice === 'replace') {
    const keep = new Set([...COLLECTIONS.flatMap((c) => lib[c].map((x) => x.id)), ...shared.map((g) => g.id)]);
    const gone = Object.fromEntries(COLLECTIONS.map((c) => [c, state[c].filter((x) => !keep.has(x.id)).length]));
    if (Object.values(gone).some(Boolean)) {
      const ok = await confirmDialog({
        title: '¿Reemplazar tu biblioteca?',
        message: `<p>Se borrará lo que no está en la copia: <strong>${countText(gone)}</strong>.</p>${syncNote()}<p><strong>No se puede deshacer.</strong> Si dudas, exporta antes una copia de lo que tienes ahora.</p>`,
        confirmLabel: 'Reemplazar',
      });
      if (!ok) return null;
    }
    for (const c of COLLECTIONS) {
      for (const x of state[c]) if (!keep.has(x.id)) { markDeleted(x.id); result.removed++; }
      // Con la fecha de ahora: lo restaurado prevalece al sincronizar con la nube.
      state[c] = [...lib[c].map((x) => ({ ...x, updatedAt: now })), ...(c === 'groups' ? shared : [])];
      result.added += lib[c].length;
    }
    for (const id of keep) delete state.deleted[id];
  } else {
    for (const c of COLLECTIONS) {
      for (const x of lib[c]) {
        const i = state[c].findIndex((y) => y.id === x.id);
        if (i < 0) {
          state[c].push({ ...x, updatedAt: now }); // nuevo, o borrado antes: vuelve
          delete state.deleted[x.id];
          result.added++;
        } else if (x.updatedAt > (Number(state[c][i].updatedAt) || 0)) {
          state[c][i] = x;
          result.updated++;
        }
      }
    }
  }
  fixGroups(false);
  save();
  return result;
}

/** Importa la copia .json, canciones en texto o ChordPro y .zip (copias antiguas o canciones sueltas). */
async function importFiles(files) {
  const entries = [];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (isZip(bytes)) {
      try {
        const inner = await readZip(bytes);
        const main = inner.find((x) => /(^|\/)chordbook\.json$/i.test(x.name));
        if (main) {
          const r = await restoreBackup(JSON.parse(main.text()), f.name);
          if (r) toast(choiceSummary(r));
          continue;
        }
        for (const x of inner) if (/\.(cho|crd|chopro|chordpro|pro|txt|json)$/i.test(x.name) && !/(^|\/)LEEME\.txt$/i.test(x.name)) entries.push({ name: x.name.split('/').pop(), text: x.text() });
      } catch (e) {
        toast(`${f.name}: ${e.message || e}`);
      }
    } else entries.push({ name: f.name, text: new TextDecoder().decode(bytes) });
  }
  if (!entries.length) return 0;

  let count = 0;
  for (const { name, text } of entries) {
    let data = null;
    if (/\.json$/i.test(name) || /^\s*[[{]\s*"/.test(text)) {
      try { data = JSON.parse(text); } catch { /* no es JSON: se trata como texto */ }
    }
    if (data && !Array.isArray(data) && Array.isArray(data.songs)) {
      // Una biblioteca completa exportada (versiones anteriores exportaban .json).
      const r = await restoreBackup(data, name);
      if (r) toast(choiceSummary(r));
    } else if (data) {
      for (const s of Array.isArray(data) ? data : [data]) {
        if (!s || !Array.isArray(s.lines)) continue;
        const song = sanitizeSong(s);
        song.updatedAt = Date.now(); // lo importado a propósito prevalece sobre borrados anteriores
        const i = state.songs.findIndex((x) => x.id === song.id);
        if (i >= 0) state.songs[i] = song;
        else state.songs.push(song);
        delete state.deleted[song.id];
        count++;
      }
    } else {
      const p = parse(text);
      const now = Date.now();
      state.songs.push({
        id: uid(), title: p.meta.title || name.replace(/\.[^.]+$/, ''), artist: p.meta.artist || '', ...(p.meta.duration ? { duration: p.meta.duration } : {}),
        lines: p.lines, viewTranspose: 0, createdAt: now, updatedAt: now,
      });
      count++;
    }
  }
  if (count) {
    save();
    toast(plural(count, 'canción importada', 'canciones importadas'));
  } else if (!entries.some((e) => /^\s*\{/.test(e.text))) toast('No se encontró ninguna canción');
  return count;
}

function choiceSummary(r) {
  const parts = [];
  if (r.added) parts.push(`${r.added} ${r.added === 1 ? 'elemento añadido' : 'elementos añadidos'}`);
  if (r.updated) parts.push(`${r.updated} ${r.updated === 1 ? 'actualizado' : 'actualizados'}`);
  if (r.removed) parts.push(`${r.removed} ${r.removed === 1 ? 'borrado' : 'borrados'}`);
  return parts.length ? `Copia importada: ${parts.join(', ')}` : 'Ya tenías todo lo de la copia';
}

// ---------- Visor ----------

const songHref = (sid, bid) =>
  bid ? `#/book/${encodeURIComponent(bid)}/song/${encodeURIComponent(sid)}` : `#/song/${encodeURIComponent(sid)}`;

/**
 * Recorrido que se sigue en el visor: un cancionero o el repertorio de un bolo.
 * steps: [{ song, entry, owner }]; owner es donde se guardan el tono y las secciones.
 */
function bookSeq(book) {
  return {
    kind: 'book', container: book, back: `#/book/${encodeURIComponent(book.id)}`,
    steps: book.entries.map((entry) => ({ song: findSong(entry.songId), entry, owner: book })).filter((st) => st.song),
    href: (i, st) => songHref(st.song.id, book.id),
    cont: (n) => `#/book/${encodeURIComponent(book.id)}/all/${n}`,
    edit: (st) => `/${encodeURIComponent(book.id)}`,
  };
}
/** Una canción sola como recorrido de un paso (para verla en modo continuo). */
function songSeq(song) {
  const href = `#/song/${encodeURIComponent(song.id)}`;
  return {
    kind: 'song', container: { name: song.title }, back: href,
    steps: [{ song, entry: null, owner: null }],
    href: () => href,
    cont: () => `${href}/all`,
    edit: () => '',
  };
}

/**
 * Al pasar entre el visor y el modo continuo se conserva por dónde se iba leyendo:
 * { songId, f } con f = fracción del alto de la canción a la altura de lectura.
 */
let handoff = null;
const READ_AT = 0.35;
const readFraction = (el) => {
  const r = el.getBoundingClientRect();
  if (window.scrollY < 4 || !r.height) return 0;
  return Math.min(1, Math.max(0, (innerHeight * READ_AT - r.top) / r.height));
};
const scrollToFraction = (el, f) => {
  const top = el.getBoundingClientRect().top + window.scrollY;
  window.scrollTo(0, f > 0 ? top + f * el.getBoundingClientRect().height - innerHeight * READ_AT : Math.max(0, top - 70));
};
function gigSeq(gig) {
  return {
    kind: 'gig', container: gig, back: gigHref(gig),
    steps: gigSetlist(gig),
    href: (i) => `${gigHref(gig)}/play/${i + 1}`,
    cont: (n) => `${gigHref(gig)}/all/${n}`,
    edit: (st, i) => `/gig/${encodeURIComponent(gig.id)}/${i + 1}`,
  };
}
// ---------- Pasillos ----------

function togglePasillos(container, btn) {
  if (container.transitions) delete container.transitions;
  else container.transitions = true;
  save(container);
  btn.setAttribute('aria-checked', String(!!container.transitions));
  toast(container.transitions
    ? 'Pasillos activados: verás cómo enlazar cada canción con la siguiente'
    : 'Pasillos desactivados');
}

/** Cómo suena el final de una canción y el principio de la siguiente, y sugerencias para enlazarlas. */
function transitionBetween(a, b) {
  const offA = stepOffset(a);
  const offB = stepOffset(b);
  const ca = ctxFor(a.song.lines, offA, true, a.song.key);
  const cb = ctxFor(b.song.lines, offB, true, b.song.key);
  if (!ca.hasKey || !cb.hasKey) return null;
  const last = lastChord(visibleLines(a.song.lines, a.entry?.sections));
  const first = firstChord(visibleLines(b.song.lines, b.entry?.sections));
  const lastS = last && transposeChord(last, offA);
  const firstS = first && transposeChord(first, offB);
  // Los acordes de enlace ya están en el tono en que suenan: se escriben como en la siguiente.
  const names = { offset: 0, notation: state.settings.notation, pretty: true, spelling: cb.spelling };
  return {
    from: ca, to: cb, last: lastS, first: firstS, names,
    list: suggestTransitions({ key: ca.key, last: lastS }, { key: cb.key, first: firstS }),
  };
}

function pasilloHtml(t) {
  if (!t) return '';
  const chip = (c, ctx) => (c ? chordHtml({ chord: c }, ctx) : '—');
  const keyChip = (ctx) => `<span class="key-chip" style="--h:${hue(ctx.key.pc)}">${esc(keyLabel(ctx))}</span>`;
  const plain = { ...t.names, offset: 0 };
  const lastCtx = { ...plain, spelling: t.from.spelling };
  return `<section class="pasillo" aria-label="Pasillo a la siguiente canción">
    <div class="pas-head"><b>Pasillo</b>
      <span class="pas-keys">${keyChip(t.from)}<span class="arrow">→</span>${keyChip(t.to)}</span>
      <small>acaba en ${chip(t.last, lastCtx)} · empieza en ${chip(t.first, plain)}</small></div>
    <ul>${t.list.map((x) => `<li><span class="pas-t">${esc(x.title)}</span>
      <span class="pas-chords">${x.chords.length ? x.chords.map((c) => chip(c, plain)).join('<span class="arrow">→</span>') + `<span class="arrow">→</span>${chip(t.first, plain)}` : ''}</span>
      <small>${esc(x.note)}</small></li>`).join('')}</ul>
  </section>`;
}

// ---------- Grupos: quién mira ----------

const findGroup = (id) => (id ? state.groups.find((g) => g.id === id) : null);
const memberText = (group, m) => `${m.name}${m.roles.length ? ` · ${roleNames(group, m.roles)}` : ''}`;

const isBook = (o) => !!o && state.books.includes(o);

/**
 * Sitio de las voces de una canción: el bolo (si se mira dentro de uno), el cancionero del que
 * viene (si viene de uno) y el grupo (el del bolo o, fuera de un bolo, el del cancionero).
 */
function placeOf(gig, owner = null) {
  const book = isBook(owner) ? owner : null;
  return { gig: gig || null, book, group: findGroup(gig ? gig.groupId : book?.groupId) || null };
}

/**
 * Quién está mirando (ajuste de este dispositivo). En un bolo o cancionero con grupo, el integrante
 * elegido (state.settings.me[grupo]); si no, una vista suelta (state.settings.viewMode: acordes, bajo, letra).
 * → { group, member, roles: [objetos de rol], label }
 */
function viewerOf(place) {
  const group = place?.group || null;
  const member = group ? group.members.find((m) => m.id === meId(group)) || null : null;
  if (member) return { group, member, roles: member.roles.map((id) => roleOf(group, id)).filter(Boolean), label: memberText(group, member) };
  const g = GENERIC.find((x) => x.id === state.settings.viewMode);
  return { group, member: null, roles: g ? [g] : [], label: g ? g.name : 'Todo' };
}

/** Elegir quién mira: un integrante del grupo del bolo o, sin grupo, una vista suelta. Devuelve true si cambia. */
async function chooseViewer(place) {
  const { group, member } = viewerOf(place);
  const members = group?.members || [];
  const cur = member ? `m:${member.id}` : state.settings.viewMode ? `g:${state.settings.viewMode}` : '';
  const mark = (v, label) => (v === cur ? `✓ ${label}` : label);
  const choices = [
    ...members.map((m) => ({ label: mark(`m:${m.id}`, memberText(group, m)), value: `m:${m.id}` })),
    ...GENERIC.map((r) => ({ label: mark(`g:${r.id}`, r.name), value: `g:${r.id}` })),
  ];
  const v = await choiceDialog({
    title: 'Ver como',
    message: members.length
      ? `<p>¿Quién eres en «${esc(group.name)}»? Se recuerda en este dispositivo. Cada integrante ve lo suyo: acordes, notas del bajo o solo letra, y las voces su parte subrayada.</p>`
      : `<p>Acordes, solo las notas del bajo o solo la letra.${group ? ` Añade integrantes a «${esc(group.name)}» para elegir por persona y ver las voces.` : ' Las voces se ven en los bolos y cancioneros con grupo.'}</p>`,
    choices: [...choices, { label: mark('', 'Todo (acordes y letra)'), value: '', kind: 'primary' }],
  });
  if (v == null) return false;
  state.settings.me = { ...state.settings.me };
  if (group) delete state.settings.me[group.id];
  // En un grupo online, sin elegir a nadie soy el de mi correo: «Todo» o una vista suelta se recuerdan con ''.
  if (group?.shared && !v.startsWith('m:')) state.settings.me[group.id] = '';
  state.settings.viewMode = '';
  if (v.startsWith('m:')) state.settings.me[group.id] = v.slice(2);
  else if (v.startsWith('g:')) state.settings.viewMode = v.slice(2);
  persistLocal();
  return true;
}

/**
 * Subrayador de voces de una canción (null si no tiene voces). Las marcas son de la canción;
 * qué voces son «mías» lo dice quién canta cada una en este sitio (grupo, cancionero, bolo).
 * El integrante ve subrayado lo suyo (todo, si lleva la principal); con «Todo» se ven las
 * partes de todas las voces, más discretas; editing: todas, para pintar.
 */
function highlighter(song, place, who, editing = false) {
  const cfg = songVoices(song);
  if (!cfg.count && !editing) return null;
  const mine = who.member && place?.group ? voicesOf(song, place, who.member.id) : new Set();
  return {
    keys: lineKeys(song.lines), cfg, editing, mine,
    all: !who.roles.length,
    // Quien canta sin tocar acordes ve su parte al doble de grande.
    big: !editing && !!who.member && viewFor(who.roles).chords === 'none',
    // Quien además toca acordes ve lo suyo solo subrayado, para que los acordes manden.
    chords: !editing && !!who.member && viewFor(who.roles).chords !== 'none',
  };
}

const memberName = (group, id) => group?.members.find((m) => m.id === id)?.name;
const singerNames = (group, ids) => ids.map((id) => memberName(group, id)).filter(Boolean).join(', ');

/** Tira bajo la cabecera: quién mira, voz principal y el botón de voces. */
function roleBar(place, { voicing = null, song = null, book = null, comments = null } = {}) {
  const who = viewerOf(place);
  let note = '';
  if (book && who.group) {
    // En la lista del cancionero: quién canta la principal por defecto.
    const name = memberName(who.group, book.mainSinger);
    note += `<button class="chip-btn" data-act="bookmain"><span>Principal: <b>${esc(name || 'según la canción')}</b></span></button>`;
  }
  if (song) {
    const cfg = songVoices(song);
    const singers = who.group ? singersFor(song, place) : new Map();
    if (cfg.main) {
      const names = singerNames(who.group, singers.get(cfg.main)?.ids || []);
      note += `<span class="role-hint">${voiceChip(cfg.main)} principal${names ? ` · ${esc(names)}` : ''}</span>`;
    }
    if (who.member && cfg.count) {
      const mine = [...voicesOf(song, place, who.member.id)];
      const sings = who.roles.some((r) => r.kind === 'voice');
      if (!mine.length && sings) note += '<span class="role-hint">No tienes voz asignada en esta canción</span>';
      else if (mine.length) {
        const empty = mine.filter((n) => !voiceHasPart(cfg, n));
        note += `<span class="role-hint">Cantas ${mine.map((n) => voiceChip(n)).join(' ')}${empty.length ? ` (sin parte subrayada en ${empty.map(voiceName).join(', ')})` : ''}</span>`;
      }
      if (sings || mine.length) note += `<button class="chip-btn realce-btn" data-act="realce" title="Color con el que se marca lo que cantas"><span class="rl-dot"></span><span>Realce</span></button>`;
    }
  }
  const canVoice = voicing != null;
  return `<div class="role-bar">
    <button class="chip-btn${who.roles.length ? ' on' : ''}" data-act="as">${ICON.person}<span>Ver como: <b>${esc(who.label)}</b></span></button>
    ${canVoice ? `<button class="chip-btn" data-act="voices" aria-pressed="${voicing}">${ICON.marker}<span>Voces</span></button>` : ''}
    ${comments ? `<button class="chip-btn cmt-btn" data-act="comments" aria-pressed="${comments.on}">${ICON.comment}<span>Comentarios${comments.n ? ` · ${comments.n}` : ''}</span></button>` : ''}
    ${song && comments ? `<a class="chip-btn rx-btn" href="#/remix/${encodeURIComponent(song.id)}" title="Marcas y versiones (remixes) de la canción">${ICON.sliders}<span>Remix Studio</span></a>` : ''}
    ${note}
  </div>`;
}

/** Dónde se puede guardar quién canta cada voz en este sitio, del más general al más concreto. */
const singerScopes = (place) => [
  ...(place.group ? ['group'] : []),
  ...(place.book && place.group && place.book.groupId === place.group.id ? ['book'] : []),
  ...(place.gig && place.group ? ['gig'] : []),
];
const scopeTarget = (place, scope) => (scope === 'gig' ? place.gig : scope === 'book' ? place.book : place.group);
const SCOPE_LABEL = { group: 'Grupo', book: 'Cancionero', gig: 'Este bolo' };

/**
 * Barra para repartir las voces de la canción: con qué voz se pinta (o goma), cuál es la
 * principal (las dos cosas son de la canción) y, con grupo, quién canta cada voz y dónde se guarda.
 */
function voiceTools(song, place, pens, scope, byLine = false) {
  const cfg = songVoices(song);
  const count = Math.max(cfg.count, 2);
  const nums = Array.from({ length: count }, (_, i) => i + 1);
  const scopes = singerScopes(place);
  let who = '';
  if (scopes.length) {
    const singers = singersFor({ ...song, voices: { ...cfg, count } }, place);
    who = `<div class="vt-row">
      <span class="vt-label">Quién canta</span>
      ${nums.map((n) => {
        const { ids, from } = singers.get(n);
        const names = singerNames(place.group, ids);
        return `<button class="pen who" data-act="singers" data-n="${n}" style="${voiceVar(n)}" title="${from ? `Según ${esc(LAYER_NAMES[from])}` : 'Sin asignar'}">${esc(voiceName(n))}: <b>${esc(names || '—')}</b>${from && from === scope ? ' •' : ''}</button>`;
      }).join('')}
      <span class="seg" role="group" aria-label="Guardar quién canta en">
        ${scopes.map((sc) => `<button class="pen scope" data-act="vscope" data-s="${sc}" aria-pressed="${sc === scope}" title="Guardar quién canta en ${esc(LAYER_NAMES[sc])}">${SCOPE_LABEL[sc]}</button>`).join('')}</span></div>`;
  }
  return `<div class="vt-row">
      <label class="vt-label">Principal <select id="vmain">${[{ n: '', name: 'Ninguna' }, ...nums.map((n) => ({ n, name: voiceName(n) }))].map((v) => `<option value="${v.n}"${(cfg.main || '') === v.n ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>
      <button class="pen eraser" data-act="vcolors" data-count="${count}">Colores</button></div>
    ${who}
    <p class="vt-help">El subrayado es de la canción y vale en cualquier grupo. Elige abajo una o varias voces (todo el coro) y toca o arrastra en horizontal sobre las palabras${byLine ? '; con «Línea», tocar una palabra subraya (o quita) la línea entera' : ''}.</p>`;
}

/**
 * Lo que se usa a cada momento al subrayar (con qué voz, goma, palabra o línea, «Hecho»): abajo,
 * fijo y al alcance del pulgar, en lugar de los controles del visor; no se va al desplazar la hoja.
 */
function voicePens(song, pens, byLine = false) {
  const count = Math.max(songVoices(song).count, 2);
  const nums = Array.from({ length: count }, (_, i) => i + 1);
  return `<div class="vd-pens" role="group" aria-label="Subrayar con">
      ${nums.map((n) => `<button class="pen" data-act="pen" data-v="${n}" style="${voiceVar(n)}" aria-pressed="${pens.has(n)}">${esc(voiceName(n))}</button>`).join('')}
      ${count < 8 ? `<button class="pen add" data-act="addvoice" aria-label="Añadir una voz">${ICON.plus}</button>` : ''}
      <button class="pen eraser" data-act="pen" data-v="" aria-pressed="${!pens.size}">Goma</button>
    </div>
    <div class="vd-row">
      <span class="seg" role="group" aria-label="Subrayar por">
        <button class="pen scope" data-act="vline" data-l="0" aria-pressed="${!byLine}">Palabra</button>
        <button class="pen scope" data-act="vline" data-l="1" aria-pressed="${byLine}">Línea</button></span>
      <button class="btn sm primary vt-done" data-act="voices">Hecho</button>
    </div>`;
}

/** Quién canta la Voz n de la canción, guardado en el grupo, el cancionero o el bolo (scope). */
function singersDialog(song, place, n, scope) {
  const group = place.group;
  const target = scopeTarget(place, scope);
  const { ids, from } = singersFor({ ...song, voices: { ...songVoices(song), count: Math.max(n, songVoices(song).count) } }, place).get(n);
  const own = Array.isArray(target.voiceMap?.[song.id]?.[n]);
  const members = [...group.members].sort((a, b) => (a.voice === n ? -1 : 0) - (b.voice === n ? -1 : 0));
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm form-dlg member-dlg';
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${voiceChip(n)} en «${esc(song.title)}»</h2>
        <p class="muted small">Se guarda en ${esc(scope === 'group' ? `el grupo «${group.name}»` : scope === 'book' ? `el cancionero «${target.name}»` : `el bolo «${target.name}»`)}.${from && !own ? ` Ahora sale de ${esc(LAYER_NAMES[from])}.` : ''}</p>
        <fieldset class="role-opts"><legend>Quién la canta</legend>
          <div class="role-row">${members.map((m) => `<label class="role-opt"><input type="checkbox" name="m" value="${esc(m.id)}"${ids.includes(m.id) ? ' checked' : ''}><span>${esc(m.name)}${m.voice ? ` <small class="muted">(${esc(voiceName(m.voice))})</small>` : ''}</span></label>`).join('') || '<p class="muted small">El grupo no tiene integrantes.</p>'}</div>
        </fieldset>
        <div class="confirm-actions${own ? ' with-del' : ''}">
          ${own ? '<button class="btn" type="button" data-r="inherit">Como arriba</button>' : ''}
          <button class="btn" type="button" data-r="cancel">Cancelar</button>
          <button class="btn primary" type="submit">Guardar</button>
        </div>
      </form>`;
    document.body.append(dlg);
    const form = dlg.querySelector('form');
    let result;
    form.addEventListener('submit', () => { result = [...form.querySelectorAll('[name=m]:checked')].map((x) => x.value); });
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-r=inherit]')) { result = null; dlg.close(); }
      else if (e.target.closest('[data-r=cancel]') || e.target === dlg) { result = undefined; dlg.close(); }
    });
    dlg.addEventListener('close', () => {
      dlg.remove();
      if (result !== undefined) { setSingers(target, song.id, n, result); save(target); }
      resolve(result !== undefined);
    });
    dlg.showModal();
  });
}

const ownerLabel = (owner) => (state.gigs.includes(owner) ? `el bolo «${owner.name}»` : `el cancionero «${owner.name}»`);

/**
 * Muestra una canción. Con seq (cancionero o bolo) y su posición, usa el tono y las
 * secciones de ese recorrido y permite pasar a la anterior o la siguiente.
 */
/** Índice de un cancionero o bolo: sus canciones, con la que se ve marcada. */
function seqListHtml(seq, pos) {
  return `<ol class="seq-list">${seq.steps.map((st, i) => {
    const from = seq.kind === 'gig' && st.owner && st.owner !== seq.container ? st.owner.name : '';
    const sub = [st.song.artist, from].filter(Boolean).join(' · ');
    return `<li><a class="seq-item${i === pos ? ' cur' : ''}" href="${seq.href(i, st)}"${i === pos ? ' aria-current="page"' : ''}>
      <span class="seq-n">${i + 1}</span><span class="song-meta"><span class="song-title">${esc(st.song.title)}</span>${sub ? `<span class="song-artist">${esc(sub)}</span>` : ''}</span></a></li>`;
  }).join('')}</ol>`;
}
/** En el móvil (o sin sitio para la lista al lado): el índice en un diálogo. */
function seqIndexDialog(seq, pos) {
  const dlg = document.createElement('dialog');
  dlg.className = 'picker seq-dlg';
  dlg.innerHTML = `<div class="picker-head"><h2>${esc(seq.container.name)}</h2><button class="btn" data-act="done">Cerrar</button></div>
    <div class="picker-list">${seqListHtml(seq, pos)}</div>`;
  document.body.append(dlg);
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-act=done]') || e.target === dlg) dlg.close();
    else if (e.target.closest('a.seq-item')) dlg.close();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  dlg.querySelector('.seq-item.cur')?.scrollIntoView({ block: 'center' });
}
/** Lo que se había desplazado la lista de al lado (para que no salte al cambiar de canción). */
const seqSide = { key: null, top: 0, pos: -1 };

function showViewer(id, seq = null, pos = -1) {
  const step = seq?.steps[pos];
  const song = seq ? step?.song : findSong(id);
  if (!song) return go(seq ? seq.back : '#/');
  const { entry = null, owner = null } = step || {};
  if (entry) entry.sections ||= {};
  const collapsed = new Set();
  let editingSections = false;
  let voicing = false;
  let pens = null; // voces (números) con las que se subraya a la vez (vacío = goma)
  let singerScope = null; // dónde se guarda quién canta: 'group' | 'book' | 'gig'
  let commenting = false; // tocar una línea la comenta
  const from = handoff?.songId === song.id ? handoff : null;
  handoff = null;
  const contSeq = seq || songSeq(song);
  const gig = seq?.kind === 'gig' ? seq.container : null;
  const place = placeOf(gig, owner);

  const backHref = seq ? seq.back : '#/';
  const editHref = `#/edit/${encodeURIComponent(song.id)}${seq ? seq.edit(step, pos) : ''}`;
  const where = seq?.kind === 'gig' && owner !== seq.container ? ` · ${owner.name}` : '';
  const sub = seq ? `${esc(seq.container.name)} · ${pos + 1}/${seq.steps.length}${esc(where)}` : esc(song.artist || '');
  const neighbour = (d) => {
    const st = seq?.steps[pos + d];
    return st ? { s: st.song, owner: st.owner, href: seq.href(pos + d, st) } : null;
  };
  const prev = neighbour(-1);
  const next = neighbour(1);
  const nextFrom = next && seq.kind === 'gig' && next.owner !== owner && next.owner !== seq.container ? ` · ${next.owner.name}` : '';
  // Con lista (cancionero o bolo): al lado en pantallas grandes; en el título, su índice.
  const listed = seq && (seq.kind === 'book' || seq.kind === 'gig');
  const sideKey = listed ? seqKey(seq) : null;
  // Hacia dónde se va (para que la letra entre por ese lado).
  document.documentElement.dataset.navDir = sideKey && sideKey === seqSide.key && pos < seqSide.pos ? 'back' : 'fwd';

  document.title = `${song.title} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="${backHref}" aria-label="${seq ? `Volver a ${esc(ownerLabel(seq.container))}` : 'Volver a la biblioteca'}">${ICON.back}</a>
      ${listed
        ? `<button class="bar-title seq-open" data-act="index" aria-label="Índice de ${esc(seq.container.name)}" title="Índice: saltar a otra canción"><div class="t">${esc(song.title)}</div><div class="s">${sub}<span class="seq-chev">${ICON.chevron}</span></div></button>`
        : `<div class="bar-title"><div class="t">${esc(song.title)}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`}
      ${seq
        ? `<button class="icon-btn" data-act="sections" aria-pressed="false" aria-label="Secciones visibles en ${esc(ownerLabel(owner))}" title="Secciones de ${esc(ownerLabel(owner))}">${ICON.layers}</button>`
        : `<button class="icon-btn" data-act="books" aria-label="Añadir a cancioneros" title="Añadir a cancioneros">${ICON.bookAdd}</button>`}
      ${seq?.kind === 'gig' ? `<button class="icon-btn" data-act="tuner" aria-label="Afinador" title="Afinador">${ICON.fork}</button>` : ''}
      <span class="hdr-listen">${listenBtn(true)}</span>
      <a class="icon-btn" href="${editHref}" aria-label="Editar canción">${ICON.edit}</a>
      <button class="icon-btn cont-btn" data-act="cont" aria-label="Modo continuo (teleprompter) desde aquí" title="Modo continuo desde aquí">${ICON.scroll}</button>
    </header>
    <div class="sections-bar" id="secbar" hidden>
      <span>Toca ${ICON.eye} para ocultar o mostrar secciones solo en ${esc(owner ? ownerLabel(owner) : '')}${seq?.kind === 'gig' && owner !== seq.container ? ' (también fuera de este bolo)' : ''}.</span>
      <button class="btn sm" data-act="sections">Hecho</button>
    </div>
    <div class="voice-tools" id="voicebar" hidden></div>
    <div class="sections-bar cmt-bar" id="cmtbar" hidden>
      <span>Toca una línea para comentarla.</span>
      <button class="btn sm" data-act="cmtgen">${ICON.comment}<span>De toda la canción</span></button>
      <button class="btn sm primary" data-act="comments">Hecho</button>
    </div>
    <div id="rolebar"></div>
    ${listed ? `<nav class="seq-side" aria-label="Canciones de ${esc(seq.container.name)}">
      <a class="seq-side-h" href="${backHref}"><span class="song-title">${esc(seq.container.name)}</span><span class="song-artist">${plural(seq.steps.length, 'canción', 'canciones')}</span></a>
      ${seqListHtml(seq, pos)}</nav>` : ''}
    <main class="sheet" id="sheet"></main>
    <div class="voice-dock" id="voicedock" hidden></div>
    <footer class="controls${prev || next ? ' has-nav' : ''}">
      ${prev ? `<a class="icon-btn nav-btn" href="${prev.href}" aria-label="Anterior: ${esc(prev.s.title)}">${ICON.back}</a>` : ''}
      <div class="stepper" role="group" aria-label="Transposición">
        <button class="icon-btn" data-act="tdown" aria-label="Bajar un semitono">${ICON.minus}</button>
        <button class="stepper-val" data-act="treset" title="Volver al tono original${owner ? ` (en ${esc(ownerLabel(owner))})` : ''}"><span id="tkey"></span><small id="toff"></small></button>
        <button class="icon-btn" data-act="tup" aria-label="Subir un semitono">${ICON.plus}</button>
      </div>
      ${aaMenu()}
      ${next ? `<a class="icon-btn nav-btn" href="${next.href}" aria-label="Siguiente: ${esc(next.s.title)}">${ICON.next}</a>` : ''}
    </footer>`;

  const sheet = $('#sheet');
  const tstep = step || { song, entry: null, owner: null };
  const side = $('.seq-side');
  if (side) {
    // Misma lista: donde estaba; si la actual no se ve, hasta ella.
    if (seqSide.key === sideKey) side.scrollTop = seqSide.top;
    const cur = side.querySelector('.seq-item.cur');
    if (cur) {
      const r = cur.getBoundingClientRect();
      const box = side.getBoundingClientRect();
      if (r.top < box.top + 60 || r.bottom > box.bottom) side.scrollTop += r.top - box.top - box.height / 3;
    }
    side.addEventListener('scroll', () => { seqSide.top = side.scrollTop; }, { passive: true });
  }
  seqSide.key = sideKey;
  seqSide.top = side ? side.scrollTop : 0;
  seqSide.pos = pos;
  let aid = null;
  const draw = () => {
    const off = stepOffset(tstep);
    const ctx = ctxFor(song.lines, off, true, song.key);
    sheet.style.setProperty('--fs', `${state.settings.fontSize}px`);
    const notes = commentsFor(song, place);
    $('#rolebar').innerHTML = roleBar(place, { voicing, song, comments: { on: commenting, n: notes.length } });
    $('#cmtbar').hidden = !commenting;
    sheet.classList.toggle('commenting', commenting);
    const who = viewerOf(place);
    $('#voicebar').hidden = !voicing;
    if (voicing) $('#voicebar').innerHTML = voiceTools(song, place, pens, singerScope, !!state.settings.voiceByLine);
    $('#voicedock').hidden = !voicing;
    if (voicing) $('#voicedock').innerHTML = voicePens(song, pens, !!state.settings.voiceByLine);
    sheet.classList.toggle('voicing', voicing);
    const role = voicing ? { chords: 'full', voices: [] } : viewFor(who.roles);
    sheet.innerHTML = renderSheet(song.lines, ctx, collapsed, { overrides: entry?.sections, editing: editingSections, role, hl: highlighter(song, place, who, voicing), notes: voicing ? null : notesView(song, notes, commenting) })
      + (next && !editingSections && seq.container.transitions ? pasilloHtml(transitionBetween(step, seq.steps[pos + 1])) : '')
      + (next && !editingSections
        ? `<a class="next-card" href="${next.href}"><small>Siguiente${esc(nextFrom)}</small><span>${esc(next.s.title)}</span>${ICON.next}</a>`
        : '');
    $('#tkey').textContent = ctx.hasKey ? keyLabel(ctx) : 'Tono';
    $('#toff').textContent = offText(off);
    $('#tkey').closest('button').title = toneLayers(tstep).map((l) => `${l.label}: ${l.own ? offText(l.value) : 'como arriba'}`).join('\n') + '\nToca para quitar el ajuste de aquí';
    aid?.update(true);
    studyPaint();
  };
  aid = mountAid(sheet, () => ({
    song, ctx: ctxFor(song.lines, stepOffset(tstep), true, song.key), solo: false, src: seqKey(seq),
    queue: seq ? seq.steps.map((st) => st.song) : [song], index: seq ? pos : 0,
    goTo: (i) => { if (seq?.steps[i] && i !== pos) go(seq.href(i, seq.steps[i])); },
    over: (i) => (seq ? seq.steps[i]?.entry?.sections : null),
    secEl: (i, gi) => (i === (seq ? pos : 0) ? sheet.querySelector(`.sec[data-sec="${gi}"]`) : null),
    follow: (el) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 70, behavior: 'smooth' }),
  }), () => toggleAid(viewFor(viewerOf(place).roles).chords));
  draw();
  refreshView = draw;
  requestWake();
  if (from?.f) requestAnimationFrame(() => scrollToFraction(sheet, from.f));

  // El tono se guarda en la capa más concreta: el bolo, el cancionero o la canción.
  const transpose = (d) => {
    let v = stepOffset(tstep) + d;
    if (Math.abs(v) >= 12) v = 0;
    setStepOffset(tstep, v);
    draw();
  };
  const font = (d) => {
    state.settings.fontSize = Math.min(40, Math.max(12, state.settings.fontSize + d));
    persistLocal();
    sheet.style.setProperty('--fs', `${state.settings.fontSize}px`);
  };

  app.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) {
      const ln = commenting && e.target.closest('#sheet [data-ck]');
      if (ln && await newCommentDialog(song, place, ln.dataset.ck) && sheet.isConnected) draw();
      return;
    }
    switch (b.dataset.act) {
      case 'comments':
        commenting = !commenting;
        if (commenting) { voicing = false; editingSections = false; $('#secbar').hidden = true; }
        draw();
        break;
      case 'cmtgen':
        if (await newCommentDialog(song, place, '') && sheet.isConnected) draw();
        break;
      case 'cmt':
        if (await commentDialog(song, place, b.dataset.cid, b.dataset.kind) && sheet.isConnected) draw();
        break;
      case 'sec': {
        const sec = b.closest('.sec');
        const gi = Number(sec.dataset.sec);
        const isCollapsed = sec.classList.toggle('collapsed');
        if (isCollapsed) collapsed.add(gi); else collapsed.delete(gi);
        b.setAttribute('aria-expanded', String(!isCollapsed));
        break;
      }
      case 'as':
        chooseViewer(place).then((changed) => changed && sheet.isConnected && draw());
        break;
      case 'index':
        if (side && getComputedStyle(side).display !== 'none') side.querySelector('.seq-item.cur')?.focus();
        else seqIndexDialog(seq, pos);
        break;
      case 'cont':
        // Modo continuo desde esta canción y por donde se va leyendo.
        handoff = { songId: song.id, f: readFraction(sheet) };
        go(contSeq.cont(seq ? pos + 1 : 1));
        break;
      case 'voices':
        voicing = !voicing;
        commenting = false;
        if (voicing && pens == null) {
          const who = viewerOf(place);
          const first = (who.member && voicesOf(song, place, who.member.id).values().next().value) || 1;
          pens = new Set([first]);
          singerScope = singerScopes(place).at(-1) || null;
        }
        draw();
        break;
      case 'pen': {
        // Las voces se suman o quitan de la selección; la goma la vacía.
        const v = Number(b.dataset.v);
        if (!v) pens = new Set();
        else if (pens.has(v)) pens.delete(v);
        else pens.add(v);
        draw();
        break;
      }
      case 'addvoice': {
        const cfg = songVoices(song);
        const n = Math.max(cfg.count, 2) + 1;
        song.voices = { ...cfg, count: n };
        save(song);
        pens = new Set([n]);
        draw();
        break;
      }
      case 'vscope':
        singerScope = b.dataset.s;
        draw();
        break;
      case 'vline':
        state.settings.voiceByLine = b.dataset.l === '1';
        persistLocal();
        draw();
        break;
      case 'singers':
        if (place.group && singerScope && await singersDialog(song, place, Number(b.dataset.n), singerScope) && sheet.isConnected) draw();
        break;
      case 'sections': {
        if (voicing) { voicing = false; draw(); }
        editingSections = !editingSections;
        $('#secbar').hidden = !editingSections;
        app.querySelector('.bar [data-act=sections]').setAttribute('aria-pressed', String(editingSections));
        draw();
        break;
      }
      case 'secvis': {
        const g = groupSections(song.lines).find((x) => x.key === b.dataset.key);
        if (!g) break;
        const hide = !sectionHidden(g, entry.sections);
        // Solo se guarda la diferencia con la canción: si coincide, se quita la excepción.
        if (hide === g.hidden) delete entry.sections[g.key];
        else entry.sections[g.key] = hide;
        save(owner);
        draw();
        break;
      }
      case 'books': songBooksDialog(song); break;
      case 'tup': transpose(1); break;
      case 'tdown': transpose(-1); break;
      case 'treset': setStepOffset(tstep, 0); draw(); break;
      case 'tuner': openTuner(); break;
      case 'listen': toggleListen(true); aid.update(true); break;
      case 'notation': toggleNotation(); draw(); break;
      case 'accidentals': cycleAccidentals(); draw(); break;
      case 'fup': font(2); break;
      case 'fdown': font(-2); break;
      case 'theme': toggleTheme(); break;
    }
  };

  // Voz principal.
  app.onchange = (e) => {
    if (e.target.id !== 'vmain') return;
    const cfg = songVoices(song);
    const main = Number(e.target.value) || null;
    song.voices = { ...cfg, count: Math.max(cfg.count, main || 0, 2), main };
    save(song);
    draw();
  };

  // Subrayador: tocar o arrastrar sobre las palabras pinta con la voz elegida (o borra con la goma).
  // Lo que hace la primera palabra (pintar o borrar) se repite en las demás del mismo gesto.
  let stroke = null;
  const wordAt = (x, y) => document.elementFromPoint(x, y)?.closest?.('#sheet.voicing .wd');
  const apply = (wd) => {
    const line = wd.closest('[data-k]');
    if (!line) return;
    // Por línea: de la primera a la última palabra de la línea, de una vez.
    const byLine = !!state.settings.voiceByLine;
    const id = byLine ? line.dataset.k : `${line.dataset.k}#${wd.dataset.a}`;
    if (stroke.done.has(id)) return;
    stroke.done.add(id);
    const key = line.dataset.k;
    const text = key.slice(key.indexOf('|') + 1);
    const words = byLine ? [...line.querySelectorAll('.wd')] : [wd];
    const a = Math.min(...words.map((w) => Number(w.dataset.a)));
    const b = Math.max(...words.map((w) => Number(w.dataset.b)));
    let cfg = stroke.cfg;
    if (stroke.erase) {
      for (const v of new Set(rangesFor(cfg, key).map((r) => r.v))) cfg = paint(cfg, key, text, a, b, v, false);
    } else {
      // Si todas las voces elegidas ya tienen la palabra, se borra; si no, se subraya para todas.
      const has = (v) => rangesFor(cfg, key).some((r) => r.v === v && r.a <= a && r.b >= b);
      if (stroke.on == null) stroke.on = ![...pens].every(has);
      for (const v of pens) cfg = paint(cfg, key, text, a, b, v, stroke.on);
    }
    stroke.cfg = cfg;
    // Se ve al momento; se guarda al soltar.
    song.voices = cfg;
    const y = window.scrollY;
    draw();
    window.scrollTo(0, y);
  };
  const onDown = (e) => {
    if (!voicing || e.button > 0) return;
    const wd = e.target.closest?.('.wd');
    if (!wd) return;
    e.preventDefault();
    const cur = songVoices(song);
    stroke = { cfg: { ...cur, count: Math.max(cur.count, 2) }, erase: !pens?.size, on: null, done: new Set() };
    apply(wd);
  };
  const onMove = (e) => {
    if (!stroke) return;
    const wd = wordAt(e.clientX, e.clientY);
    if (wd) apply(wd);
  };
  const onUp = () => {
    if (!stroke) return;
    song.voices = stroke.cfg;
    save(song);
    stroke = null;
  };
  sheet.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  viewCleanup = () => {
    aid.destroy();
    onUp();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
}

// ---------- Bolo en modo continuo y teleprompter ----------

// Ritmo del teleprompter en %: 100 = cada canción pasa en lo que dura (puesta o estimada).
const PROMPT_MIN = 50;
const PROMPT_MAX = 200;
const promptPct = () => Math.min(PROMPT_MAX, Math.max(PROMPT_MIN, Number(state.settings.promptPct) || 100));

/** Todo el repertorio del bolo como una sola hoja, con desplazamiento automático opcional. */
function showContinuous(seq, startAt = 1) {
  const steps = seq.steps;
  if (!steps.length) return go(seq.back);
  const gig = seq.kind === 'gig' ? seq.container : null;
  const container = seq.container;
  const here = placeOf(gig, seq.kind === 'book' ? container : null);
  const from = handoff;
  handoff = null;
  // Tiempo de desplazamiento de cada canción: lo que dura menos sus instrumentales (ahí se para).
  const durs = steps.map((st) => Math.max(10, (songDuration(st.song, st.entry?.sections).sec || 60) - pausesOf(st.song.lines, st.entry?.sections)));
  const collapsed = steps.map(() => new Set());
  document.title = `${container.name} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <button class="icon-btn" data-act="exit" aria-label="Salir del modo continuo (a la canción que estás leyendo)" title="Salir del modo continuo">${ICON.back}</button>
      <div class="bar-title"><div class="t">${esc(container.name)}</div><div class="s" id="cur"></div></div>
      <span class="hdr-listen">${listenBtn(true)}</span>
      <button class="icon-btn" data-act="tuner" aria-label="Afinador" title="Afinador">${ICON.fork}</button>
    </header>
    <main class="sheet continuous" id="sheet"></main>
    <footer class="controls has-nav prompt-controls">
      ${aaMenu()}
      <div class="stepper prompt" role="group" aria-label="Teleprompter">
        <button class="icon-btn" data-act="sdown" aria-label="Más despacio (−10 %)">${ICON.minus}</button>
        <button class="icon-btn play" data-act="play" aria-pressed="false" aria-label="Desplazar automáticamente">${ICON.play}</button>
        <span class="stepper-val"><span id="spd"></span><small>ritmo</small></span>
        <button class="icon-btn" data-act="sup" aria-label="Más deprisa (+10 %)">${ICON.plus}</button>
      </div>
    </footer>`;

  const sheet = $('#sheet');
  const playBtn = $('[data-act=play]');
  let aid = null;
  let placed = false;
  const draw = () => {
    sheet.style.setProperty('--fs', `${state.settings.fontSize}px`);
    const who = viewerOf(here);
    const role = viewFor(who.roles);
    sheet.innerHTML = roleBar(here) + steps.map((st, i) => {
      const off = stepOffset(st);
      const ctx = ctxFor(st.song.lines, off, true, st.song.key);
      const label = ctx.hasKey ? keyLabel(ctx) : offText(off);
      const key = `<button class="key-chip key-btn${ctx.hasKey ? '' : ' plain'}"${ctx.hasKey ? ` style="--h:${hue(ctx.key.pc)}"` : ''} data-act="tone" data-n="${i}" aria-label="Tono de «${esc(st.song.title)}»: ${esc(label)}. Cambiar">${esc(label)}${ctx.hasKey && off ? `<small>${esc(offText(off))}</small>` : ''}</button>`;
      const from = gig && st.owner !== gig ? `<span class="badge">${esc(st.owner.name)}</span>` : '';
      return `<article class="cont-song" data-n="${i}" id="song-${i + 1}">
        <div class="cont-top">
          <a class="cont-head" href="${seq.href(i, st)}" title="Abrir sola (tono y secciones)">
            <span class="num">${i + 1}</span>
            <span class="song-meta"><span class="song-title">${esc(st.song.title)}</span><span class="song-artist">${[durText(songDuration(st.song, st.entry?.sections)), esc(st.song.artist || '')].filter(Boolean).join(' · ')}${from}</span></span>
          </a>
          ${key}
        </div>
        ${renderSheet(st.song.lines, ctx, collapsed[i], { overrides: st.entry?.sections, role, hl: highlighter(st.song, placeOf(gig, st.owner), who), notes: notesView(st.song, commentsFor(st.song, placeOf(gig, st.owner))) })}
        ${container.transitions && steps[i + 1] ? pasilloHtml(transitionBetween(st, steps[i + 1])) : ''}
      </article>`;
    }).join('') + `<p class="cont-end">${seq.kind === 'gig' ? 'Fin del bolo' : seq.kind === 'book' ? 'Fin del cancionero' : 'Fin'}</p>`;
    $('#spd').textContent = `${promptPct()}%`;
    current();
    aid?.update(true);
    studyPaint();
  };

  // Canción que se está viendo, en la cabecera.
  const current = () => {
    const top = 80;
    let n = 0;
    sheet.querySelectorAll('.cont-song').forEach((el, i) => { if (el.getBoundingClientRect().top <= top) n = i; });
    $('#cur').textContent = `${n + 1}/${steps.length} · ${steps[n].song.title}`;
  };

  // Teleprompter: cada canción recorre su alto en lo que dura (ajustado por el ritmo);
  // la que manda es la que está a la altura de lectura. El dedo puede mover la hoja mientras.
  const readY = () => window.scrollY + innerHeight * 0.35;
  // Punto de lectura: qué canción y por dónde va (fracción de su alto).
  const reading = () => {
    const y = readY();
    const arts = sheet.querySelectorAll('.cont-song');
    let i = 0;
    arts.forEach((el, k) => { if (el.getBoundingClientRect().top + window.scrollY <= y) i = k; });
    const el = arts[i];
    if (!el) return null;
    const top = el.getBoundingClientRect().top + window.scrollY;
    return { i, el, f: (y - top) / (el.getBoundingClientRect().height || 1) };
  };
  // Tras cambiar el tamaño de la letra (o redibujar), vuelve al mismo punto de la misma canción.
  const keepReading = (change) => {
    const r = reading();
    change();
    if (r) {
      const el = sheet.querySelectorAll('.cont-song')[r.i];
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY;
        window.scrollTo(0, top + r.f * el.getBoundingClientRect().height - innerHeight * 0.35);
      }
    }
    pos = window.scrollY;
  };
  const pxPerSec = () => {
    const r = reading();
    const el = r?.el;
    const i = r?.i;
    if (!el) return 30;
    // Tras la última canción se sigue al mismo paso hasta el final.
    return (el.getBoundingClientRect().height / durs[i]) * (promptPct() / 100);
  };
  let playing = false;
  let raf = 0;
  let last = 0;
  let pos = 0;
  const atEnd = () => window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  // Instrumental: cuando su cabecera llega a la altura de lectura, la hoja espera lo que dura
  // (ajustado por el ritmo), con la cuenta atrás en la sección. Moverla a mano deja de esperar.
  let hold = null; // { n, gi, end, left }
  const holdSec = () => hold && sheet.querySelector(`.cont-song[data-n="${hold.n}"] .sec[data-sec="${hold.gi}"]`);
  const showHold = (left) => {
    const sec = holdSec();
    if (!sec) return;
    sec.classList.toggle('holding', left != null);
    const badge = sec.querySelector('.sec-badge.pause');
    if (badge) badge.lastChild.textContent = left != null ? formatDuration(Math.ceil(left / 1000)) : formatDuration(Number(sec.dataset.pause));
  };
  const endHold = () => { showHold(null); hold = null; aid.update(); };
  const crossed = (y0, y1) => {
    for (const sec of sheet.querySelectorAll('.sec[data-pause]')) {
      const top = sec.getBoundingClientRect().top + window.scrollY;
      if (top > y0 && top <= y1) return sec;
    }
    return null;
  };
  const frame = (t) => {
    if (!playing) return;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    if (hold) {
      if (Math.abs(window.scrollY - pos) > 3) endHold(); // se ha movido a mano
      else if (t < hold.end) { showHold(hold.end - t); raf = requestAnimationFrame(frame); return; }
      else endHold();
    }
    if (Math.abs(window.scrollY - pos) > 3) pos = window.scrollY; // se ha movido a mano
    const y0 = pos + innerHeight * 0.35;
    pos += pxPerSec() * dt;
    const sec = crossed(y0, pos + innerHeight * 0.35);
    if (sec) {
      // Se para justo con la cabecera en la línea de lectura.
      pos = sec.getBoundingClientRect().top + window.scrollY - innerHeight * 0.35;
      hold = { n: Number(sec.closest('.cont-song').dataset.n), gi: Number(sec.dataset.sec), end: t + (Number(sec.dataset.pause) * 1000 * 100) / promptPct() };
      aid.update();
    }
    window.scrollTo(0, pos);
    if (atEnd()) return setPlaying(false);
    raf = requestAnimationFrame(frame);
  };
  const setPlaying = (on) => {
    if (on && atEnd()) { toast('Has llegado al final'); on = false; }
    playing = on;
    cancelAnimationFrame(raf);
    playBtn.innerHTML = on ? ICON.pause : ICON.play;
    playBtn.setAttribute('aria-pressed', String(on));
    playBtn.setAttribute('aria-label', on ? 'Pausar' : 'Desplazar automáticamente');
    document.body.classList.toggle('prompting', on);
    if (hold && !on) hold.left = Math.max(0, hold.end - performance.now()); // en pausa, la cuenta atrás espera
    if (on) {
      pos = window.scrollY;
      last = performance.now();
      if (hold) hold.end = last + (hold.left ?? 0);
      raf = requestAnimationFrame(frame);
    }
  };
  const speed = (d) => {
    state.settings.promptPct = Math.min(PROMPT_MAX, Math.max(PROMPT_MIN, promptPct() + d * 10));
    persistLocal();
    $('#spd').textContent = `${promptPct()}%`;
  };
  const font = (d) => {
    state.settings.fontSize = Math.min(40, Math.max(12, state.settings.fontSize + d));
    persistLocal();
    keepReading(() => sheet.style.setProperty('--fs', `${state.settings.fontSize}px`));
  };

  aid = mountAid(sheet, () => {
    if (!placed) return null; // aún no está en la canción con la que se abre
    // La canción que se lee (o la del instrumental en curso).
    const n = hold ? hold.n : reading()?.i ?? 0;
    const st = steps[n];
    return st && {
      song: st.song, ctx: ctxFor(st.song.lines, stepOffset(st), true, st.song.key), solo: !!hold, src: seqKey(seq),
      queue: steps.map((x) => x.song), index: n,
      // El reproductor pasa de canción: la hoja va a su principio (a la altura de lectura).
      goTo: (i) => {
        const el = document.getElementById(`song-${i + 1}`);
        if (!el || i === n) return;
        if (hold) endHold();
        window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - innerHeight * 0.35 + 2);
        pos = window.scrollY;
      },
      over: (i) => steps[i]?.entry?.sections,
      secEl: (i, gi) => sheet.querySelector(`.cont-song[data-n="${i}"] .sec[data-sec="${gi}"]`),
      // Con el teleprompter en marcha manda él; si no, la sección que suena va a la altura de lectura.
      follow: (el) => {
        if (playing) return;
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - innerHeight * 0.35 + 2, behavior: 'smooth' });
      },
    };
  }, () => toggleAid(viewFor(viewerOf(here).roles).chords));
  draw();
  refreshView = () => keepReading(draw);
  requestWake();
  const onScroll = () => current();
  const onKey = (e) => {
    if (e.target.closest?.('input, textarea')) return;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); setPlaying(!playing); }
    else if (e.key === '+' || e.key === 'ArrowRight') speed(1);
    else if (e.key === '-' || e.key === 'ArrowLeft') speed(-1);
  };
  const onHide = () => document.visibilityState === 'hidden' && setPlaying(false);
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onHide);
  viewCleanup = () => {
    aid.destroy();
    setPlaying(false);
    window.removeEventListener('scroll', onScroll);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('visibilitychange', onHide);
  };
  // Empieza en la canción pedida, por donde se iba leyendo en el visor.
  const startIdx = from ? Math.max(0, steps.findIndex((st, i) => i >= startAt - 1 && st.song.id === from.songId)) : startAt - 1;
  const place = () => {
    placed = true;
    aid.update(true);
  };
  if (startIdx > 0 || from?.f) {
    requestAnimationFrame(() => {
      const el = document.getElementById(`song-${startIdx + 1}`);
      if (el) scrollToFraction(el, from?.f || 0);
      pos = window.scrollY;
      place();
    });
  } else place();

  app.onclick = (e) => {
    const inSheet = !!e.target.closest('#sheet');
    // Mientras avanza, tocar la hoja (donde sea) solo pausa: ni abre ni cierra secciones,
    // ni abre canciones, ni cambia el tono. Así un toque nunca hace saltar la lectura.
    if (playing && inSheet) {
      e.preventDefault();
      setPlaying(false);
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) {
      // Parado: tocar la letra sigue (no los enlaces de cada canción).
      if (inSheet && !e.target.closest('a')) setPlaying(true);
      return;
    }
    switch (b.dataset.act) {
      case 'sec': {
        const sec = b.closest('.sec');
        const set = collapsed[Number(b.closest('.cont-song').dataset.n)];
        const gi = Number(sec.dataset.sec);
        const isCollapsed = sec.classList.toggle('collapsed');
        if (isCollapsed) set.add(gi); else set.delete(gi);
        b.setAttribute('aria-expanded', String(!isCollapsed));
        break;
      }
      case 'play': setPlaying(!playing); break;
      case 'sup': speed(1); break;
      case 'sdown': speed(-1); break;
      case 'notation': toggleNotation(); refreshView(); break;
      case 'accidentals': cycleAccidentals(); refreshView(); break;
      case 'fup': font(2); break;
      case 'fdown': font(-2); break;
      case 'theme': toggleTheme(); break;
      case 'tuner': setPlaying(false); openTuner(); break;
      case 'listen': toggleListen(true); aid.update(true); break;
      case 'tone': {
        const st = steps[Number(b.dataset.n)];
        if (st) toneDialog(st, () => sheet.isConnected && keepReading(draw));
        break;
      }
      case 'exit': {
        // Vuelve al visor de la canción que se está leyendo, en el mismo punto.
        const r = reading();
        const i = r?.i ?? 0;
        handoff = { songId: steps[i].song.id, f: r ? Math.min(1, Math.max(0, r.f)) : 0 };
        go(seq.href(i, steps[i]));
        break;
      }
      case 'as':
        setPlaying(false);
        chooseViewer(here).then((changed) => changed && sheet.isConnected && refreshView());
        break;
    }
  };
}

// ---------- Editor ----------

const TYPE_LABELS = { chords: 'Acordes', lyrics: 'Letra', section: 'Sección' };

function guessTitle(lines) {
  const l = lines.find((x) => x.type === 'lyrics' && x.text.trim());
  return l ? l.text.trim().slice(0, 40) : 'Sin título';
}

/**
 * from (cuando se llega desde un cancionero o bolo):
 *   back: adónde volver · exit: adónde ir si se borra
 *   into + created(song): canción nueva que se añade ahí; created devuelve adónde ir al guardar.
 */
/** La web de donde viene una canción importada: «ultimate-guitar.com». */
const importHost = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') || 'otra web'; } catch { return 'otra web'; } };

/** La canción montada en la ventana del mezclador, para el editor de esa canción (una vez). */
let aiDraft = null;
function showEditor(id, from = null) {
  const existing = id ? findSong(id) : null;
  const ai = existing && aiDraft?.id === existing.id ? aiDraft : null;
  aiDraft = null;
  if (id && !existing) return go('#/');
  if (noEdit(existing)) return go(from?.back || songHref(existing.id));
  const draft = existing
    ? structuredClone(existing)
    : { id: null, title: '', artist: '', lines: [], viewTranspose: 0 };
  // Traída con el marcador desde otra web: el editor ya la tiene, para revisarla y guardarla.
  const pre = !existing && from?.prefill;
  if (pre) {
    const p = parse(pre.text);
    draft.title = pre.title || p.meta.title || '';
    draft.artist = pre.artist || p.meta.artist || '';
    draft.lines = p.lines;
  }
  // Montada con IA: la letra y los acordes nuevos (sin guardar: se repasa y se guarda, o se cancela)
  if (ai) draft.lines = parse(ai.text).lines;
  const durStr = (sec) => (sec > 0 ? formatDuration(sec) : '');
  const snapshot = pre || ai ? '' : JSON.stringify([draft.title, draft.artist, durStr(draft.duration), draft.lines, draft.key || null, audioUrl(audioOf(draft))]);
  const backTo = from?.back || (existing ? songHref(existing.id) : '#/');
  let textDirty = false;
  let lastRows = '';
  let liveTimer = 0;

  document.title = `${existing ? 'Editar' : 'Nueva canción'} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <button class="icon-btn" data-act="cancel" aria-label="Cancelar">${ICON.close}</button>
      <div class="bar-title"><div class="t">${existing ? 'Editar canción' : pre ? 'Canción importada' : 'Nueva canción'}</div>${!existing && from?.into ? `<div class="s">en ${esc(from.into)}</div>` : ''}</div>
      <button class="btn primary" data-act="save">Guardar</button>
    </header>
    <main class="editor">
      ${ai ? '<p class="import-note">Letra y acordes <b>sacados con IA</b> en el mezclador (en lugar de lo que había). Repásalos en «Vista previa» y guarda; si no te convencen, cancela y la canción se queda como estaba.</p>' : ''}
      ${pre ? `<p class="import-note">Traída de <b>${esc(importHost(pre.url))}</b>. Revisa que los acordes y las secciones estén bien (en «Vista previa») y guarda.${pre.dup ? ` Ya tienes una canción «${esc(pre.dup)}».` : ''}</p>` : ''}
      <div class="fields">
        <input id="f-title" class="field" placeholder="Título" value="${esc(draft.title)}" autocomplete="off" aria-label="Título">
        <input id="f-artist" class="field" placeholder="Artista" value="${esc(draft.artist)}" autocomplete="off" aria-label="Artista">
        <input id="f-dur" class="field dur-field" placeholder="Duración" value="${esc(durStr(draft.duration))}" autocomplete="off" inputmode="text" aria-label="Duración (minutos:segundos). Si se deja vacía se estima por la letra" title="Duración (m:ss). Vacía: se estima por la letra">
        <input id="f-spotify" class="field sp-field" placeholder="Audio: enlace de Spotify o YouTube (opcional)" value="${esc(audioUrl(audioOf(draft)))}" autocomplete="off" inputmode="url" aria-label="Enlace de la canción en Spotify o, si no está, en YouTube" title="En Spotify: Compartir → Copiar enlace (o el de un vídeo de YouTube). Se oye en el modo estudio">
      </div>
      <div class="ed-tools">
        <div class="stepper" role="group" aria-label="Transponer la canción">
          <button class="icon-btn" data-act="tdown" aria-label="Bajar un semitono">${ICON.minus}</button>
          <button class="stepper-val" data-act="key" title="Elegir la tonalidad"><span id="ekey">—</span><small id="ekeyk">tono</small></button>
          <button class="icon-btn" data-act="tup" aria-label="Subir un semitono">${ICON.plus}</button>
        </div>
        ${notationBtn()}
        ${accidentalsBtn()}
        <span class="spacer"></span>
        ${themeBtn()}
      </div>
      <div class="tabs" role="tablist">
        <button role="tab" data-act="tab" data-tab="text" aria-selected="true">Texto</button>
        <button role="tab" data-act="tab" data-tab="lines" aria-selected="false">Vista previa</button>
      </div>
      <div class="panes" data-tab="text">
        <section class="pane pane-text">
          <h3 class="pane-title">Texto</h3>
          <p class="hint">Pega la canción tal cual (acordes encima de la letra) o en formato ChordPro. Se detecta qué es letra y qué son acordes, y se reescribe al formato estándar al pegar o al salir del cuadro. Para una sección escribe su nombre en una línea: <code>[Estribillo]</code> o <code>Verso 1:</code>. Para un instrumental en el que el teleprompter se pare, añade cuánto dura: <code>[Solo (0:20)]</code>.</p>
          <textarea id="f-text" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"
            placeholder="[Estribillo]&#10;G         D&#10;Canta conmigo esta canción&#10;Em        C&#10;que nunca se acaba&#10;&#10;También vale: [G]Canta con[D]migo"></textarea>
          <div class="pane-actions"><button class="btn" data-act="convert">Convertir al formato estándar</button></div>
        </section>
        <section class="pane pane-lines">
          <h3 class="pane-title">Vista previa</h3>
          <p class="hint">Así se verá. Toca una línea para cambiar su tipo (si se detectó mal), ocultarla sin borrarla, borrarla o insertar una sección encima. El nombre de cada sección se cambia tocándolo.</p>
          <div class="rows" id="rows"></div>
        </section>
      </div>
      ${existing ? `<div class="danger-zone"><button class="btn danger" data-act="delete">${ICON.trash}<span>Eliminar canción</span></button></div>` : ''}
    </main>`;

  const ta = $('#f-text');
  const rows = $('#rows');
  const titleIn = $('#f-title');
  const artistIn = $('#f-artist');
  const durIn = $('#f-dur');
  const spIn = $('#f-spotify');
  // Sin duración puesta, el hueco muestra la estimada.
  const updateDur = () => {
    const est = estimateDuration(visibleLines(draft.lines));
    durIn.placeholder = est ? `≈ ${formatDuration(est)}` : 'Duración';
  };
  const panes = $('.panes');

  const ctx = (pretty) => ctxFor(draft.lines, 0, pretty, draft.key);
  const writeText = () => { ta.value = serialize(draft.lines, ctx(false)); textDirty = false; };
  const updateKey = () => {
    const c = ctx(true);
    $('#ekey').textContent = c.hasKey ? keyLabel(c) : '—';
    $('#ekeyk').textContent = c.keyChosen ? 'elegida' : 'tono';
    updateDur();
  };
  const refresh = () => { writeText(); renderRows(); updateKey(); };
  const applyMeta = (meta) => {
    if (meta.title && !titleIn.value.trim()) titleIn.value = meta.title;
    if (meta.artist && !artistIn.value.trim()) artistIn.value = meta.artist;
    if (meta.duration && !durIn.value.trim()) durIn.value = formatDuration(meta.duration);
  };
  const syncFromText = () => {
    clearTimeout(liveTimer);
    if (!textDirty) return;
    const p = parse(ta.value);
    applyMeta(p.meta);
    draft.lines = p.lines;
    refresh();
  };

  // Vista previa: la canción como se verá (acordes sobre la letra, secciones), con las herramientas
  // dentro. Tocar una línea (o una pareja acordes + letra) la elige y enseña sus herramientas.
  let sel = null; // índice de la primera línea del bloque elegido
  function renderRows() {
    const c = ctx(true);
    const L = draft.lines;
    if (sel != null && !L[sel]) sel = null;
    let html;
    if (!L.length) {
      html = '<p class="empty">Todavía no hay líneas.<br>Escribe o pega la canción en «Texto».</p>';
    } else {
      const kind = { chords: 'Acordes', lyrics: 'Letra', section: 'Sección', blank: 'En blanco' };
      const tools = (idx) => `<div class="edp-tools">${idx.map((j) => {
        const l = L[j];
        const hideLabel = l.hidden ? 'Mostrar' : 'Ocultar';
        return `<div class="ed-t" data-i="${j}">
          ${l.type === 'blank' ? `<span class="ed-tl">${kind.blank}</span>` : `<select data-act="type" aria-label="Tipo de línea">${Object.entries(TYPE_LABELS).map(([v, t]) => `<option value="${v}"${v === l.type ? ' selected' : ''}>${t}</option>`).join('')}</select>`}
          <span class="spacer"></span>
          ${l.type === 'blank' ? '' : `<button class="chip-btn" data-act="hide" aria-pressed="${!!l.hidden}">${l.hidden ? ICON.eyeOff : ICON.eye}<span>${hideLabel}</span></button>`}
          <button class="icon-btn sm" data-act="del" aria-label="Borrar línea" title="Borrar línea">${ICON.trash}</button></div>`;
      }).join('')}
        <button class="chip-btn" data-act="addsec" data-i="${idx[0]}">${ICON.section}<span>Insertar sección encima</span></button></div>`;
      // Tocar lo oculto lo vuelve a mostrar sin tener que elegirlo antes.
      const quick = (idx) => idx.filter((j) => L[j].hidden).map((j) => `<button class="ed-quick" data-act="hide" data-i="${j}" aria-pressed="true" title="Mostrar">${ICON.eyeOff}<span>${kind[L[j].type]} oculta</span></button>`).join('');
      let inHidden = false;
      let out = '';
      for (let i = 0; i < L.length; i++) {
        const l = L[i];
        if (l.type === 'section') {
          inHidden = !!l.hidden;
          out += `<div class="ed-sec${l.hidden ? ' is-hidden' : ''}${sel === i ? ' sel' : ''}" data-b="${i}">
            <div class="sec-head"><div class="sec-h ed-sec-h">
              <input class="sec-input" data-act="label" data-i="${i}" value="${esc(l.label)}" aria-label="Nombre de la sección">
              <label class="sec-pause" title="Instrumental: cuánto se para el teleprompter en esta sección (vacío: no se para)">${ICON.pause}<input data-act="pause" data-i="${i}" value="${l.pause ? formatDuration(l.pause) : ''}" placeholder="m:ss" inputmode="numeric" aria-label="Pausa de instrumental (m:ss)"></label></div>
              <button class="icon-btn sm" data-act="hide" data-i="${i}" aria-pressed="${!!l.hidden}" aria-label="${l.hidden ? 'Mostrar sección' : 'Ocultar sección'}" title="${l.hidden ? 'Mostrar sección' : 'Ocultar sección'}">${l.hidden ? ICON.eyeOff : ICON.eye}</button>
              <button class="icon-btn sm" data-act="del" data-i="${i}" aria-label="Quitar la sección (las líneas se quedan)" title="Quitar la sección">${ICON.trash}</button></div>
            ${sel === i ? tools([i]) : ''}</div>`;
          continue;
        }
        const n = L[i + 1];
        const pair = l.type === 'chords' && n?.type === 'lyrics' && !l.hidden && !n.hidden;
        const idx = pair ? [i, i + 1] : [i];
        const body = pair ? pairLine(l.items, n.text, c)
          : l.type === 'chords' ? pairLine(l.items, null, c) || '<div class="ln muted small">(sin acordes)</div>'
          : l.type === 'lyrics' ? lyricLine(l.text)
          : '<div class="ln ed-blank"></div>';
        out += `<div class="ed-blk${l.hidden ? ' is-hidden' : ''}${inHidden ? ' in-hidden' : ''}${sel === i ? ' sel' : ''}" data-b="${i}">${body}${quick(idx)}${sel === i ? tools(idx) : ''}</div>`;
        if (pair) i++;
      }
      html = `<div class="sheet ed-sheet" style="--fs:${Math.min(state.settings.fontSize, 22)}px">${out}</div>`;
    }
    if (html !== lastRows) rows.innerHTML = lastRows = html;
  }

  const setTab = (tab) => {
    if (tab === 'lines') syncFromText();
    panes.dataset.tab = tab;
    app.querySelectorAll('[data-act=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  };

  const hasChanges = () => {
    syncFromText();
    const d = parseDuration(durIn.value);
    const sp = spIn.value.trim();
    return JSON.stringify([titleIn.value, artistIn.value, d > 0 ? formatDuration(d) : durIn.value.trim(), draft.lines, draft.key || null, parseAudio(sp) ? audioUrl(parseAudio(sp)) : sp]) !== snapshot;
  };

  ta.addEventListener('input', () => {
    textDirty = true;
    // Mantiene la revisión de líneas al día sin reescribir lo que se está tecleando.
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { draft.lines = parse(ta.value).lines; renderRows(); updateKey(); }, 400);
  });
  ta.addEventListener('blur', syncFromText);
  ta.addEventListener('paste', (e) => {
    const txt = e.clipboardData?.getData('text/plain');
    if (!txt) return;
    e.preventDefault();
    const p = parse(txt);
    applyMeta(p.meta);
    ta.setRangeText(serialize(p.lines, ctxFor(p.lines, 0, false)), ta.selectionStart, ta.selectionEnd, 'end');
    textDirty = true;
    draft.lines = parse(ta.value).lines;
    renderRows();
    updateKey();
    toast('Convertido al formato estándar');
  });

  app.onchange = (e) => {
    const t = e.target;
    const row = t.closest('#rows [data-i]');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (t.dataset.act === 'type') {
      draft.lines[i] = convertLineType(draft.lines[i], t.value, ctx(false));
      refresh();
    } else if (t.dataset.act === 'label') {
      const { label, pause } = splitPause(t.value);
      draft.lines[i].label = label || 'Sección';
      if (pause) draft.lines[i].pause = pause;
      t.value = draft.lines[i].label;
      writeText();
      if (pause) renderRows();
    } else if (t.dataset.act === 'pause') {
      const v = t.value.trim();
      const sec = v ? parseDuration(/^\d+$/.test(v) ? `${v}s` : v) : 0;
      if (v && !(sec > 0)) { toast('Escribe la pausa como m:ss o en segundos'); t.value = draft.lines[i].pause ? formatDuration(draft.lines[i].pause) : ''; return; }
      if (sec) draft.lines[i].pause = Math.min(sec, 900); else delete draft.lines[i].pause;
      t.value = sec ? formatDuration(draft.lines[i].pause) : '';
      writeText();
    }
  };

  app.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (b && (b.tagName === 'SELECT' || b.tagName === 'INPUT')) return;
    if (!b) {
      // Vista previa: tocar una línea la elige (y otra vez, la suelta).
      const blk = e.target.closest('#rows [data-b]');
      if (blk && !e.target.closest('.edp-tools, label')) { const k = Number(blk.dataset.b); sel = sel === k ? null : k; renderRows(); }
      return;
    }
    const row = b.closest('#rows [data-i]');
    const i = row ? Number(row.dataset.i) : -1;
    switch (b.dataset.act) {
      case 'cancel':
        if (!hasChanges()) go(backTo);
        else {
          confirmDialog({
            title: '¿Descartar los cambios?',
            message: '<p>Lo que has cambiado desde que abriste el editor se perderá.</p>',
            confirmLabel: 'Descartar',
          }).then((ok) => ok && go(backTo));
        }
        break;
      case 'save': {
        syncFromText();
        const dur = parseDuration(durIn.value);
        if (Number.isNaN(dur)) {
          toast('No entiendo la duración: escríbela como 3:45');
          durIn.focus();
          break;
        }
        if (dur > 0) draft.duration = dur;
        else delete draft.duration;
        const sp = spIn.value.trim();
        if (sp && !parseAudio(sp)) {
          toast(AUDIO_BAD);
          spIn.focus();
          break;
        }
        setAudio(draft, sp ? parseAudio(sp) : null);
        draft.title = titleIn.value.trim() || guessTitle(draft.lines);
        draft.artist = artistIn.value.trim();
        delete draft.demo;
        if (!draft.id) {
          draft.id = uid();
          draft.createdAt = Date.now();
        }
        const k = state.songs.findIndex((s) => s.id === draft.id);
        if (k >= 0) state.songs[k] = draft;
        else state.songs.push(draft); // nueva, o borrada en otro dispositivo mientras se editaba
        save(draft);
        go(!existing && from?.created ? from.created(draft) : from?.back || songHref(draft.id));
        break;
      }
      case 'delete':
        deleteSong(existing).then((ok) => ok && go(from?.exit || '#/'));
        break;
      case 'tup':
      case 'tdown':
        syncFromText();
        draft.lines = transposeLines(draft.lines, b.dataset.act === 'tup' ? 1 : -1);
        if (draft.key) draft.key = { pc: mod12(draft.key.pc + (b.dataset.act === 'tup' ? 1 : -1)), minor: draft.key.minor };
        refresh();
        break;
      case 'key':
        syncFromText();
        keyDialog({ detected: detectKey(draft.lines), current: draft.key || null }).then((k) => {
          if (!k) return;
          if (k === 'auto') delete draft.key;
          else draft.key = k;
          refresh();
        });
        break;
      case 'notation': syncFromText(); toggleNotation(); refresh(); break;
      case 'accidentals': syncFromText(); cycleAccidentals(); refresh(); break;
      case 'theme': toggleTheme(); break;
      case 'convert': textDirty = true; syncFromText(); toast('Convertido al formato estándar'); break;
      case 'tab': setTab(b.dataset.tab); break;
      case 'hide': draft.lines[i].hidden = !draft.lines[i].hidden; refresh(); break;
      case 'addsec':
        draft.lines.splice(i, 0, { type: 'section', label: 'Sección', hidden: false });
        sel = null;
        refresh();
        rows.querySelector(`.sec-input[data-i="${i}"]`)?.select();
        break;
      case 'del': draft.lines.splice(i, 1); sel = null; refresh(); break;
    }
  };

  refresh();
}

// ---------- Copia en la nube ----------

function timeAgo(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'hace un momento';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  const d = new Date(ts);
  const hm = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  return new Date().toDateString() === d.toDateString() ? `hoy a las ${hm}` : `${d.toLocaleDateString('es')} ${hm}`;
}

function cloudStatusText(s) {
  if (s.state === 'syncing') return 'Sincronizando…';
  if (s.state === 'error') return 'No se pudo sincronizar';
  if (s.state === 'auth') return 'Hay que reconectar';
  if (s.state === 'conflict') return 'Hay cambios por decidir';
  if (s.state === 'off') return 'Sin conectar';
  return s.lastSync ? `Sincronizado ${timeAgo(s.lastSync)}` : 'Al día';
}

const cloudBtn = () =>
  `<a class="icon-btn cloud-btn" href="#/sync" data-cloud="${cloud.status.state}" aria-label="Copia en la nube: ${cloudStatusText(cloud.status)}" title="Copia en la nube">${ICON.cloud}<span class="dot"></span></a>`;

// Mantiene al día el indicador de la nube de cualquier pantalla.
cloud.onStatus((s) => {
  document.querySelectorAll('.cloud-btn').forEach((b) => {
    b.dataset.cloud = s.state;
    b.setAttribute('aria-label', `Copia en la nube: ${cloudStatusText(s)}`);
  });
});

// ---------- Cargar, guardar y conflictos ----------

/** Cómo está un elemento en un lado: «editada hoy a las 12:03», «borrada…», «no la tiene». */
function sideNote(item, deletedAt, collection) {
  const fem = collection !== 'gigs' ? 'a' : 'o'; // canción/cancionero → «la»… bolo → «lo»
  if (item) return `cambiad${fem} ${timeAgo(item.updatedAt)}`;
  if (deletedAt) return `borrad${fem} ${timeAgo(deletedAt)}`;
  return 'no existe';
}

/**
 * Enseña lo que difiere entre este dispositivo y la nube y deja elegir, elemento a elemento,
 * con qué versión quedarse. defaults(d) → 'local' | 'remote'. Devuelve { id: lado } o null.
 */
function compareDialog({ title, intro, snapshot, diffs, defaults, confirmLabel }) {
  const remoteLib = snapshot.remote;
  const find = (col, id) => state[col].find((x) => x.id === id) || remoteLib[col].find((x) => x.id === id);
  const names = {
    song: (id) => find('songs', id)?.title || '(canción borrada)',
    book: (id) => find('books', id)?.name || '(cancionero borrado)',
    group: (id) => (id ? find('groups', id)?.name || '(grupo borrado)' : ''),
    member: (gid, mid) => find('groups', gid)?.members?.find((m) => m.id === mid)?.name || null,
  };
  const order = { songs: 0, books: 1, gigs: 2, groups: 3 };
  const rows = [...diffs].sort((a, b) => order[a.collection] - order[b.collection]).map((d) => ({ d, info: describeDiff(d, names) }));
  const choices = Object.fromEntries(rows.map(({ d }) => [d.id, defaults(d)]));
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm cmp-dlg';
    const lineHtml = (o) => o.op === '…'
      ? '<div class="dl skip">⋯</div>'
      : `<div class="dl ${o.op === '-' ? 'here' : o.op === '+' ? 'there' : 'same'}"><span class="dl-tag">${o.op === '-' ? 'Aquí' : o.op === '+' ? 'Nube' : ''}</span>${esc(o.text) || '&nbsp;'}</div>`;
    dlg.innerHTML = `
      <h2>${esc(title)}</h2>
      <p>${intro}</p>
      <div class="cmp-bulk">
        <button class="btn sm" type="button" data-all="local">Todo de este dispositivo</button>
        <button class="btn sm" type="button" data-all="remote">Todo de la nube</button>
      </div>
      <ul class="cmp-list">${rows.map(({ d, info }) => `
        <li class="cmp-item" data-id="${esc(d.id)}">
          <div class="cmp-head"><span class="badge">${info.kind}</span><b>${esc(info.name)}</b></div>
          <div class="cmp-sides" role="radiogroup" aria-label="Con qué versión quedarse">
            <label class="cmp-side"><input type="radio" name="c-${esc(d.id)}" value="local"${choices[d.id] === 'local' ? ' checked' : ''}>
              <span><b>Este dispositivo</b><small>${esc(sideNote(d.local, d.localDeleted, d.collection))}</small></span></label>
            <label class="cmp-side"><input type="radio" name="c-${esc(d.id)}" value="remote"${choices[d.id] === 'remote' ? ' checked' : ''}>
              <span><b>Nube</b><small>${esc(sideNote(d.remote, d.remoteDeleted, d.collection))}</small></span></label>
          </div>
          ${info.fields.length ? `<table class="cmp-fields"><thead><tr><th></th><th>Aquí</th><th>Nube</th></tr></thead><tbody>${info.fields.map((f) => `<tr><th>${esc(f.label)}</th><td>${esc(f.local)}</td><td>${esc(f.remote)}</td></tr>`).join('')}</tbody></table>` : ''}
          ${info.lines ? `<details class="cmp-lines"><summary>Ver cambios en la letra (${info.lines.filter((o) => o.op === '-' || o.op === '+').length} líneas)</summary><div class="cmp-diff">${info.lines.map(lineHtml).join('')}</div></details>` : ''}
        </li>`).join('')}</ul>
      <div class="confirm-actions">
        <button class="btn" type="button" data-r="cancel">Cancelar</button>
        <button class="btn primary" type="button" data-r="ok">${esc(confirmLabel)}</button>
      </div>`;
    document.body.append(dlg);
    let result = null;
    dlg.addEventListener('change', (e) => {
      const inp = e.target.closest('input[type=radio]');
      if (inp) choices[inp.closest('.cmp-item').dataset.id] = inp.value;
    });
    dlg.addEventListener('click', (e) => {
      const all = e.target.closest('[data-all]');
      if (all) {
        for (const id of Object.keys(choices)) choices[id] = all.dataset.all;
        dlg.querySelectorAll(`input[value=${all.dataset.all}]`).forEach((i) => (i.checked = true));
        return;
      }
      const r = e.target.closest('[data-r]');
      if (r?.dataset.r === 'ok') { result = { ...choices }; dlg.close(); }
      else if (r) dlg.close();
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    dlg.showModal();
  });
}

const newer = (d) => ((d.local?.updatedAt || d.localDeleted || 0) >= (d.remote?.updatedAt || d.remoteDeleted || 0) ? 'local' : 'remote');

/** Elegir en un conflicto (lo cambiado a la vez aquí y en la nube). */
async function resolveConflict() {
  const c = cloud.conflict;
  if (!c || document.querySelector('dialog.cmp-dlg')) return;
  const choices = await compareDialog({
    title: 'Cambios en los dos sitios',
    intro: `${c.conflicts.length === 1 ? 'Esto se ha cambiado' : 'Estas cosas se han cambiado'} aquí y en la nube desde la última sincronización. Elige con qué versión te quedas; está marcada la más reciente. Lo demás se combina solo.`,
    snapshot: c,
    diffs: c.conflicts,
    defaults: newer,
    confirmLabel: 'Quedarme con lo elegido',
  });
  if (!choices) return;
  try {
    await cloud.commit(c, choices);
    toast('Listo: sincronizado con lo elegido');
  } catch (e) {
    toast(e.message || String(e));
  }
}

// Un conflicto nuevo se pregunta solo una vez (luego queda en «Copia en la nube»), y nunca
// en mitad de la edición de una canción.
let lastConflictKey = '';
function offerConflict(c) {
  const key = c.conflicts.map((d) => d.id).sort().join(',');
  if (key === lastConflictKey) return;
  if (document.querySelector('dialog[open]') || location.hash.startsWith('#/edit') || location.hash.startsWith('#/new')) return;
  lastConflictKey = key;
  resolveConflict();
}

/** «Cargar» (la nube manda) o «Guardar» (este dispositivo manda), revisando antes las diferencias. */
async function loadOrSave(side) {
  const snapshot = await cloud.compare();
  if (!snapshot.diffs.length) {
    toast('Este dispositivo y la nube ya tienen lo mismo');
    return;
  }
  const load = side === 'remote';
  const choices = await compareDialog({
    title: load ? 'Cargar de la nube' : 'Guardar en la nube',
    intro: load
      ? 'Esto es lo que es distinto. Al cargar, este dispositivo se queda con lo de la nube; puedes conservar lo de aquí en lo que quieras.'
      : 'Esto es lo que es distinto. Al guardar, la nube (y tus otros dispositivos) se quedan con lo de aquí; puedes conservar lo de la nube en lo que quieras.',
    snapshot,
    diffs: snapshot.diffs,
    defaults: () => side,
    confirmLabel: load ? 'Cargar' : 'Guardar',
  });
  if (!choices) return;
  await cloud.commit(snapshot, choices);
  toast(load ? 'Cargado de la nube' : 'Guardado en la nube');
}

const PROVIDER_INFO = {
  firebase: 'Inicia sesión con tu cuenta de Google (hace falta que un administrador te haya dado acceso). No caduca.',
  dropbox: 'Se guarda en una carpeta propia de la app. La conexión no caduca.',
  gdrive: 'Se guarda como ChordBook.json en tu Drive. Google pide reconectar cada cierto tiempo.',
};

// ---------- Ajustes ----------

/** Control segmentado: una opción elegida de varias. */
const segmented = (act, cur, opts, label) => `<div class="segmented" role="radiogroup" aria-label="${esc(label)}">${opts.map(([v, t]) =>
  `<button role="radio" data-act="${act}" data-v="${esc(v)}" aria-checked="${v === cur}">${t}</button>`).join('')}</div>`;
const setRow = (icon, title, sub, right = '', href = '', act = '') => {
  const inner = `<span class="set-ico">${icon}</span><span class="set-text"><span class="set-t">${title}</span>${sub ? `<span class="set-s">${sub}</span>` : ''}</span>${right}`;
  return href ? `<a class="set-row" href="${href}">${inner}<span class="chev-r">${ICON.next}</span></a>`
    : act ? `<button class="set-row" data-act="${act}">${inner}</button>` : `<div class="set-row">${inner}</div>`;
};

/**
 * Ajustes del dispositivo y de la cuenta: apariencia, nube, herramientas, datos. Reúne lo que antes
 * estaba repartido entre el menú ⋮ de la portada y los botones de cada pantalla.
 */
function showSettings() {
  document.title = 'Ajustes · ChordBook';
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="#/" aria-label="Volver">${ICON.back}</a>
      <div class="bar-title"><div class="t">Ajustes</div></div>
      <span class="icon-btn" aria-hidden="true"></span>
    </header>
    <main class="library settings" id="set"></main>
    <input type="file" id="file" accept=".zip,.json,.txt,.cho,.crd,.chopro,.chordpro,.pro,text/plain,application/json,application/zip" multiple hidden>`;
  const theme = () => state.settings.theme === 'light' || state.settings.theme === 'dark' ? state.settings.theme : 'auto';
  const draw = () => {
    $('#set').innerHTML = `
      <section class="set-group"><h2>Cuenta y nube</h2>
        <div class="set-card">
          ${setRow(ICON.cloud, 'Copia en la nube', esc(cloud.provider ? `${cloud.provider.name} · ${cloudStatusText(cloud.status)}` : 'Sin conectar: todo se queda en este dispositivo'), `<span class="cloud-dot" data-cloud="${cloud.status.state}"></span>`, '#/sync')}
          <div id="admin-slot">${adminRow()}</div>
          ${providers.firebase.configured ? setRow(ICON.headphones, 'Nombre de este dispositivo', esc(myLabel() ? `«${myLabel()}»` : `Sin nombre: en los demás sale como «${deviceWhere(device.kind)}»`), '', '', 'devname') : ''}
          ${providers.firebase.configured ? `<label class="set-row"><span class="set-text"><span class="set-t">Compartir pistas con mis grupos</span><span class="set-s">Las pistas con IA de este dispositivo, para los de tus grupos online que tengan la app abierta. Y al revés: si a una canción le faltan y alguien las tiene, llegan solas. Van de un dispositivo a otro, sin preguntar</span></span>
            <input type="checkbox" class="switch" data-act="sharestems" ${shareStemsOn() ? 'checked' : ''}></label>` : ''}
        </div></section>
      <section class="set-group"><h2>Apariencia</h2>
        <div class="set-card">
          <div class="set-row col"><span class="set-t">Tema</span>${segmented('settheme', theme(), [['auto', 'Automático'], ['light', 'Día'], ['dark', 'Noche']], 'Tema')}</div>
          <div class="set-row col"><span class="set-t">Notación</span>${segmented('setnotation', state.settings.notation === 'latin' ? 'latin' : 'american', [['american', 'C D E'], ['latin', 'Do Re Mi']], 'Notación')}</div>
          <div class="set-row col"><span class="set-t">Sostenidos y bemoles</span>${segmented('setacc', accMode(), [['auto', 'Según el tono'], ['sharp', 'Siempre ♯'], ['flat', 'Siempre ♭']], 'Alteraciones')}</div>
          <div class="set-row"><span class="set-text"><span class="set-t">Tamaño de la letra</span><span class="set-s">En las canciones</span></span>
            <div class="stepper"><button class="icon-btn txt" data-act="fdown" aria-label="Letra más pequeña">A−</button><span class="stepper-val">${state.settings.fontSize}<small>px</small></span><button class="icon-btn txt" data-act="fup" aria-label="Letra más grande">A+</button></div></div>
          <label class="set-row"><span class="set-text"><span class="set-t">Interfaz grande</span><span class="set-s">Botones y textos más grandes, para el atril o la tablet</span></span>
            <input type="checkbox" class="switch" data-act="bigui" ${bigOn() ? 'checked' : ''}></label>
          <label class="set-row"><span class="set-text"><span class="set-t">Interfaz de cristal</span><span class="set-s">Barras, tarjetas y reproductor de cristal sobre el fondo de color. Si el móvil va lento, apágalo: se guarda solo en este navegador</span></span>
            <input type="checkbox" class="switch" data-act="glass" ${glassOn() ? 'checked' : ''}></label>
          <label class="set-row sub"><span class="set-text"><span class="set-t">Cristal en listas y calendario</span><span class="set-s">Cada fila y cada día, desenfocando lo de detrás. Es lo que más cuesta: en el móvil, de entrada apagado</span></span>
            <input type="checkbox" class="switch" data-act="glassitems" ${glassOn() && itemsGlassOn() ? 'checked' : ''}${glassOn() ? '' : ' disabled'}></label>
          ${lensSupported() ? `<label class="set-row sub"><span class="set-text"><span class="set-t">Lente en la barra y el reproductor</span><span class="set-s">El borde de la barra de abajo y del reproductor curva lo que pasa por detrás. En el móvil, de entrada apagada</span></span>
            <input type="checkbox" class="switch" data-act="lens" ${glassOn() && lensOn() ? 'checked' : ''}${glassOn() ? '' : ' disabled'}></label>` : ''}
        </div></section>
      <section class="set-group"><h2>Herramientas</h2>
        <div class="set-card">
          ${setRow(ICON.radio, 'Unirse a una sesión', 'Teleprompter compartido: con su código o su QR', '', '', 'joinsession')}
          ${setRow(ICON.fork, 'Afinador', 'Con el micrófono', '', '', 'tuner')}
        </div></section>
      <section class="set-group"><h2>Modo coche</h2>
        <div class="set-card">
          ${setRow(ICON.car, 'Abrir el modo coche', 'Lo que suena, con botones grandes (también en el reproductor)', '', '', 'car')}
          <label class="set-row"><span class="set-text"><span class="set-t">Abrirlo al enchufar el cargador</span><span class="set-s">Con ChordBook abierto, en cuanto el móvil empieza a cargar</span></span>
            <input type="checkbox" class="switch" data-act="carcharge" ${state.settings.carCharge ? 'checked' : ''}></label>
          <label class="set-row"><span class="set-text"><span class="set-t">Abrirlo al ir en coche</span><span class="set-s">A más de 20 km/h, con ChordBook delante. Usa la ubicación del móvil solo para eso: ni se guarda ni se manda</span></span>
            <input type="checkbox" class="switch" data-act="carspeed" ${state.settings.carSpeed ? 'checked' : ''}></label>
        </div></section>
      <section class="set-group"><h2>Datos</h2>
        <div class="set-card">
          ${setRow(ICON.upload, 'Importar…', 'Copias (.json), ChordPro, texto o .zip', '', '', 'import')}
          ${touchOnly() ? '' : `<div class="set-row col bm-row"><span class="set-text"><span class="set-t">Importar de webs de acordes</span><span class="set-s">Arrastra este botón a la barra de marcadores del navegador. Luego, en la página de una canción (Ultimate Guitar, La Cuerda, Cifra Club…), púlsalo: se abre aquí para revisarla y guardarla. En otras webs, selecciona antes el texto.</span></span>
            <a class="btn primary bm-link" href="${esc(bookmarklet(location.href.split('#')[0]))}" data-act="bm" title="Arrástralo a la barra de marcadores">${ICON.download}<span>A ChordBook</span></a></div>`}
          ${setRow(ICON.download, 'Exportar copia', 'Todo en un archivo .json', '', '', 'export')}
          ${setRow(ICON.disk, 'Archivos de este dispositivo', 'Pistas y modelos de IA guardados: cuánto ocupan, cuáles guardar y borrarlos', '', '#/files')}
        </div></section>
      <section class="set-group" id="install-sec" ${installOption() ? '' : 'hidden'}><h2>App</h2><div class="set-card">${setRow(ICON.download, 'Instalar ChordBook', 'Como una app, a pantalla completa y sin conexión', '', '', 'install')}</div></section>`;
  };
  draw();
  refreshView = draw;
  const off = cloud.onStatus?.(() => { if ($('#set')) draw(); });
  viewCleanup = () => { if (typeof off === 'function') off(); };
  const file = $('#file');
  app.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const v = b.dataset.v;
    if (act === 'settheme') { state.settings.theme = v === 'auto' ? 'auto' : v; persistLocal(); applyTheme(); draw(); }
    else if (act === 'setnotation') { if ((state.settings.notation === 'latin') !== (v === 'latin')) toggleNotation(); draw(); }
    else if (act === 'setacc') { state.settings.accidentals = v; persistLocal(); draw(); }
    else if (act === 'fup' || act === 'fdown') { state.settings.fontSize = Math.min(40, Math.max(12, state.settings.fontSize + (act === 'fup' ? 2 : -2))); persistLocal(); draw(); }
    else if (act === 'joinsession') sessionMenu();
    else if (act === 'tuner') openTuner();
    else if (act === 'car') car.open('manual');
    else if (act === 'import') file.click();
    else if (act === 'bm') { e.preventDefault(); toast('Arrástralo a la barra de marcadores (si no se ve: Ctrl+Mayús+B)'); }
    else if (act === 'export') exportBackup();
    else if (act === 'install') offerInstall();
    else if (act === 'devname') renameDevice().then(draw);
  };
  app.onchange = (e) => {
    if (e.target.dataset.act === 'bigui') setBig(e.target.checked);
    if (e.target.dataset.act === 'glass') { setGlass(e.target.checked); draw(); }
    if (e.target.dataset.act === 'glassitems') setItemsGlass(e.target.checked);
    if (e.target.dataset.act === 'lens') setLens(e.target.checked);
    if (e.target.dataset.act === 'carcharge' || e.target.dataset.act === 'carspeed') {
      state.settings[e.target.dataset.act === 'carcharge' ? 'carCharge' : 'carSpeed'] = e.target.checked;
      persistLocal();
      carAuto.refresh();
      if (e.target.dataset.act === 'carcharge' && e.target.checked && !navigator.getBattery) toast('Este navegador no dice cuándo se enchufa el cargador: usa el botón o la velocidad');
      if (e.target.dataset.act === 'carspeed' && e.target.checked && !navigator.geolocation) toast('Este navegador no da la ubicación');
    }
    if (e.target.dataset.act === 'sharestems') {
      kv.set(SHARE_STEMS_KEY, e.target.checked ? '1' : '0').catch(() => {});
      syncShare();
      if (e.target.checked && !(cloud.provider?.id === 'firebase' && providers.firebase.isConnected())) toast('Para compartirlas, conecta ChordBook con «Google (ChordBook)» en Copia en la nube.');
      else if (e.target.checked) toast('Hecho: tus pistas, para tus grupos; y las suyas, para ti.');
    }
  };
  file.onchange = async () => {
    const picked = [...file.files];
    file.value = '';
    // Canciones nuevas: a la lista, para verlas (una copia completa ya avisa con su resumen).
    if (await importFiles(picked)) go('#/');
  };
}

/** Los modelos de IA, por lo que hacen (los archivos que comparten van en «motor»). */
const MODEL_GROUPS = [
  { name: 'Separar en capas', sub: 'HTDemucs, en el mezclador', urls: [FILES[2].url] },
  { name: 'Acordes con IA', sub: 'En el mezclador', urls: CHORD_FILES.slice(2).map((f) => f.url) },
  { name: 'Letra con IA', sub: 'Whisper, en el mezclador', urls: LYRICS_FILES.slice(2).map((f) => f.url) },
  { name: 'Voz principal y coros', sub: 'Mel-RoFormer, en el mezclador', urls: [KARAOKE_FILES.f16[2].url, KARAOKE_FILES.f32[2].url] },
  { name: 'Motor de IA con el procesador', sub: 'onnxruntime-web: lo usan casi todos', urls: FILES.slice(0, 2).map((f) => f.url) },
  { name: 'Motor de IA con la tarjeta gráfica', sub: 'onnxruntime-web con WebGPU', urls: ORT_GPU.map((f) => f.url) },
];
const KEEP_TXT = {
  all: 'Todas las capas (y la voz en principal y coros, si las hay): unos 3 MB por minuto de canción.',
  mix: 'Dos pistas: la voz y, en otra, todo lo demás junto. Para cantar con la voz o con el resto sin cambiar a Spotify, ocupando un tercio.',
  some: 'Solo las que marques (las demás no se guardan: no se pueden oír en este dispositivo).',
  none: 'Ninguna: no se bajan pistas aquí (ni llegan solas de tus otros dispositivos o del grupo). Las canciones suenan con su enlace.',
};
/**
 * Ajustes → Archivos: lo que ChordBook guarda en este navegador (pistas y modelos de IA), cuánto
 * ocupa y borrarlo; y qué pistas se guardan aquí (todas, voz y resto, algunas o ninguna).
 */
function showFiles() {
  document.title = 'Archivos · ChordBook';
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="#/settings" aria-label="Volver">${ICON.back}</a>
      <div class="bar-title"><div class="t">Archivos</div><div class="s">de este dispositivo</div></div>
      <span class="icon-btn" aria-hidden="true"></span>
    </header>
    <main class="library settings files" id="files"><p class="files-wait">Mirando lo guardado…</p></main>`;
  let stems = [], models = [], est = null, mixOk = null, busy = null, persisted = null, gone = false;
  const keep = getKeep();
  const songOf = (key) => state.songs.find((s) => audioOf(s) === key);
  const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} GB` : mb(b));
  const load = async () => {
    [stems, models, est, mixOk, persisted] = await Promise.all([
      stemsList().catch(() => []), modelsList().catch(() => []),
      navigator.storage?.estimate?.().catch(() => null) ?? null, canMix(),
      navigator.storage?.persisted?.().catch(() => null) ?? null,
    ]);
    stems.sort((x, y) => y.bytes - x.bytes);
    if (!gone) draw();
  };
  const partsTxt = (head) => visibleParts(head).map((p) => `<span class="emo" title="${esc(p.name)}">${p.emoji}</span>`).join('');
  const draw = () => {
    const sBytes = stems.reduce((a, x) => a + x.bytes, 0);
    const known = new Set(MODEL_GROUPS.flatMap((g) => g.urls));
    const groups = [...MODEL_GROUPS.map((g) => ({ ...g, files: models.filter((m) => g.urls.includes(m.url)) })),
      { name: 'Otros archivos de IA', sub: 'De versiones anteriores', files: models.filter((m) => !known.has(m.url)) }].filter((g) => g.files.length);
    const mBytes = models.reduce((a, x) => a + x.bytes, 0);
    const pend = keep.mode === 'none' ? stems.length : keep.mode === 'all' ? 0 : stems.length;
    $('#files').innerHTML = `
      <section class="set-group"><h2>Espacio</h2><div class="set-card">
        <div class="set-row"><span class="set-ico">${ICON.disk}</span><span class="set-text"><span class="set-t">${est?.usage != null ? `ChordBook ocupa ${size(est.usage)}` : `Pistas y modelos: ${size(sBytes + mBytes)}`}</span>
          <span class="set-s">${est?.quota ? `El navegador le deja hasta ${size(est.quota)}. ` : ''}Pistas: ${size(sBytes)} · modelos de IA: ${size(mBytes)}</span></span></div>
        ${persisted === false && navigator.storage?.persist ? `<div class="set-row col"><span class="set-s">Si el dispositivo se queda sin sitio, el navegador podría borrar lo guardado (pistas y modelos; las canciones van aparte).</span><button class="btn" data-act="persist">Que el navegador no lo borre</button></div>` : ''}
      </div></section>
      <section class="set-group"><h2>Qué pistas se guardan aquí</h2><div class="set-card">
        <div class="set-row col">${segmented('keepmode', keep.mode, [['all', 'Todas'], ['mix', 'Voz y resto'], ['some', 'Elegir'], ['none', 'Ninguna']], 'Qué pistas se guardan')}
          <span class="set-s">${KEEP_TXT[keep.mode]}${keep.mode === 'mix' && mixOk === false ? ' <b>Este navegador no puede juntar el resto: se guardan la voz y las demás capas por separado.</b>' : ''}</span>
          ${keep.mode === 'some' ? `<div class="keep-parts" role="group" aria-label="Pistas que se guardan">${PARTS.map((p) => `<button type="button" class="chip-btn" data-act="keeppart" data-v="${p.id}" aria-pressed="${keep.parts.includes(p.id)}"><span class="emo">${p.emoji}</span>${esc(p.name)}</button>`).join('')}</div>` : ''}
          <span class="set-s">Vale para las que lleguen a partir de ahora (de tus otros dispositivos o del grupo). Las que lleguen recortadas no se ofrecen a los demás.</span>
          ${pend && !busy ? `<button class="btn${keep.mode === 'none' ? ' danger' : ' primary'}" data-act="keepapply">${keep.mode === 'none' ? `Borrar las ${pend === 1 ? 'guardadas (1 canción)' : `${pend} canciones guardadas`}` : `Aplicarlo también a las ya guardadas (${pend === 1 ? '1 canción' : `${pend} canciones`})`}</button>` : ''}
          ${busy ? `<span class="set-s files-busy" role="status">${esc(busy)}</span>` : ''}
        </div>
      </div></section>
      <section class="set-group"><h2>Pistas guardadas${stems.length ? ` · ${stems.length === 1 ? '1 canción' : `${stems.length} canciones`}, ${size(sBytes)}` : ''}</h2><div class="set-card">
        ${stems.length ? stems.map((x) => { const s = songOf(x.key); return `<div class="set-row files-row"><span class="set-text"><span class="set-t">${esc(s?.title || x.head?.title || 'Canción que ya no está')}</span><span class="set-s">${s?.artist ? `${esc(s.artist)} · ` : ''}${mb(x.bytes)} <span class="files-parts">${partsTxt(x.head)}</span>${partialKeys().has(x.key) ? ' · recortadas' : ''}</span></span>
          <button class="icon-btn" data-act="delstem" data-k="${esc(x.key)}" aria-label="Borrar las pistas de ${esc(s?.title || 'esta canción')}" title="Borrar">${ICON.trash}</button></div>`; }).join('')
          + `<div class="set-row"><button class="btn danger" data-act="delstems">Borrar todas las pistas</button></div>`
          : '<div class="set-row"><span class="set-s">No hay pistas guardadas en este dispositivo.</span></div>'}
      </div></section>
      <section class="set-group"><h2>Modelos de IA${models.length ? ` · ${size(mBytes)}` : ''}</h2><div class="set-card">
        ${groups.length ? groups.map((g, gi) => `<div class="set-row files-row"><span class="set-text"><span class="set-t">${esc(g.name)}</span><span class="set-s">${esc(g.sub)} · ${size(g.files.reduce((a, f) => a + f.bytes, 0))}</span></span>
          <button class="icon-btn" data-act="delmodel" data-g="${gi}" aria-label="Borrar ${esc(g.name.toLowerCase())}" title="Borrar">${ICON.trash}</button></div>`).join('')
          + '<div class="set-row"><span class="set-s">Los usa el mezclador (en el ordenador). Si los borras, se vuelven a bajar al usarlos.</span></div>'
          : '<div class="set-row"><span class="set-s">No hay modelos de IA guardados en este dispositivo.</span></div>'}
      </div></section>`;
    $('#files').dataset.groups = JSON.stringify(groups.map((g) => g.files.map((f) => f.url)));
  };
  const sure = (title, message, label = 'Borrar') => choiceDialog({ title, message, choices: [{ label: 'Cancelar', value: false }, { label, value: true, kind: 'danger' }] });
  const applyAll = async () => {
    if (keep.mode === 'none') {
      if (!(await sure('¿Borrar todas las pistas de este dispositivo?', '<p>Las canciones seguirán sonando con su enlace.</p>'))) return;
      await deleteAllStems(); forgetAllPartial();
    } else {
      let saved = 0, i = 0;
      for (const x of stems) {
        i++;
        busy = `Aplicando… ${i} de ${stems.length}`; draw();
        try {
          const r = await trimStored(x.key, keep, (f) => { busy = `Aplicando… ${i} de ${stems.length} (juntando el resto: ${Math.round(f * 100)} %)`; if (!gone) draw(); });
          if (r === -1) { await deleteStems(x.key); forgetPartial(x.key); } else saved += r;
        } catch (e) { plog('archivos', e?.message || e); }
        if (gone) break;
      }
      toast(saved > 0 ? `Hecho: ${mb(saved)} menos.` : 'Hecho: ya estaban así.');
    }
    busy = null;
    refreshStems();
    await load();
  };
  app.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || (busy && b.dataset.act !== 'persist')) return;
    const act = b.dataset.act, v = b.dataset.v;
    if (act === 'keepmode') {
      keep.mode = v;
      if (v === 'some' && !keep.parts.length) keep.parts = ['vocals'];
      setKeep(keep); draw();
    } else if (act === 'keeppart') {
      keep.parts = keep.parts.includes(v) ? keep.parts.filter((x) => x !== v) : [...keep.parts, v];
      setKeep(keep); draw();
    } else if (act === 'keepapply') applyAll();
    else if (act === 'persist') { persisted = await navigator.storage.persist().catch(() => false); if (!persisted) toast('El navegador no lo ha permitido (suele hacerlo si instalas ChordBook como app).'); draw(); }
    else if (act === 'delstem') {
      const s = songOf(b.dataset.k);
      if (!(await sure(`¿Borrar las pistas de «${s?.title || 'esta canción'}»?`, '<p>Solo en este dispositivo.</p>'))) return;
      await deleteStems(b.dataset.k); forgetPartial(b.dataset.k);
      refreshStems(); load();
    } else if (act === 'delstems') {
      if (!(await sure('¿Borrar todas las pistas de este dispositivo?', '<p>Las canciones seguirán sonando con su enlace.</p>'))) return;
      await deleteAllStems(); forgetAllPartial();
      refreshStems(); load();
    } else if (act === 'delmodel') {
      const urls = JSON.parse($('#files').dataset.groups || '[]')[Number(b.dataset.g)] || [];
      if (!(await sure('¿Borrar este modelo de IA?', '<p>Se vuelve a bajar si lo usas en el mezclador.</p>'))) return;
      await deleteModel(urls.map((url) => ({ url })));
      load();
    }
  };
  app.onchange = null;
  refreshView = () => { if (!busy) load(); };
  viewCleanup = () => { gone = true; };
  load();
}

function showSync() {
  document.title = 'Copia en la nube · ChordBook';
  if (providers.gdrive.configured) loadGoogle().catch(() => {}); // preparada para el toque
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="#/" aria-label="Volver">${ICON.back}</a>
      <div class="bar-title"><div class="t">Copia en la nube</div></div>
      <span class="icon-btn" aria-hidden="true"></span>
    </header>
    <main class="library sync-page" id="syncmain"></main>`;
  const main = $('#syncmain');
  let busy = false;
  let firebaseChecked = providers.firebase.configured;

  const draw = () => {
    const s = cloud.status;
    const p = cloud.provider;
    let html;
    if (p && s.state !== 'off') {
      html = `<section class="sync-card" data-cloud="${s.state}">
          <div class="sync-head"><span class="book-icon">${ICON.cloud}</span>
            <div class="song-meta"><div class="song-title">Conectado a ${esc(p.name)}</div>
            <div class="song-artist"><span class="dot"></span>${esc(cloudStatusText(s))}</div></div></div>
          ${s.message && s.state !== 'idle' && s.state !== 'syncing' ? `<p class="sync-msg">${esc(s.message)}</p>` : ''}
          <div class="sync-actions">
            ${s.state === 'auth'
              ? '<button class="btn primary" data-act="reconnect">Reconectar</button>'
              : s.state === 'conflict'
                ? '<button class="btn primary" data-act="resolve">Elegir qué versión queda</button>'
                : `<button class="btn primary" data-act="syncnow"${s.state === 'syncing' || busy ? ' disabled' : ''}>${ICON.sync}<span>Sincronizar ahora</span></button>`}
            <button class="btn" data-act="disconnect">Desconectar</button>
          </div>
          ${s.state === 'auth' ? '' : `<div class="sync-actions sync-manual">
            <button class="btn" data-act="cload"${s.state === 'syncing' || busy ? ' disabled' : ''}>${ICON.download}<span>Cargar de la nube</span></button>
            <button class="btn" data-act="csave"${s.state === 'syncing' || busy ? ' disabled' : ''}>${ICON.upload}<span>Guardar en la nube</span></button>
          </div>
          <p class="hint small">Normalmente no hace falta: todo se sincroniza solo. «Cargar» y «Guardar» te enseñan antes qué es distinto y eliges con qué te quedas.</p>`}
          <p class="hint">Copia en <b>${esc(p.where)}</b></p>
        </section>`;
    } else {
      html = `<p class="hint">Guarda tus canciones y cancioneros en tu propia nube y tenlos iguales en el móvil y la tablet.
          Los cambios se suben solos y, si editas en dos dispositivos, se combinan sin perder nada.</p>
        ${['firebase', 'dropbox', 'gdrive'].map((id) => {
          const pr = providers[id];
          const checking = id === 'firebase' && !firebaseChecked;
          const note = checking ? 'Comprobando…'
            : pr.configured ? PROVIDER_INFO[id]
            : 'No disponible todavía: falta registrar la app (ver README).';
          return `<button class="provider" data-act="connect" data-id="${id}"${pr.configured && !busy ? '' : ' disabled'}>
              <span class="book-icon">${ICON.cloud}</span>
              <span class="song-meta"><span class="song-title">Conectar ${esc(pr.name)}</span>
              <span class="song-artist">${note}</span></span>
            </button>`;
        }).join('')}`;
    }
    main.innerHTML = html + `<p class="hint small sync-foot">Se sincronizan las canciones y los cancioneros. El tema, la notación y el tamaño de letra son de cada dispositivo.</p>`;
  };
  draw();
  const off = cloud.onStatus(draw);
  // Firebase se prepara antes del toque (SDK) para que el popup no se bloquee.
  if (!firebaseChecked) {
    providers.firebase.prepare().catch(() => false).finally(() => { firebaseChecked = true; if (main.isConnected) draw(); });
  }
  viewCleanup = off;

  const run = async (fn, ok) => {
    busy = true;
    draw();
    try {
      await fn();
      if (ok) toast(ok);
    } catch (e) {
      toast(e.message || String(e));
    } finally {
      busy = false;
      draw();
    }
  };

  app.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    switch (b.dataset.act) {
      case 'connect': {
        const id = b.dataset.id;
        run(() => cloud.connect(id).then(() => checkAdmin(true)), id === 'dropbox' ? null : `Conectado a ${providers[id].name}`);
        break;
      }
      case 'reconnect': run(() => cloud.reconnect(), 'Reconectado'); break;
      case 'syncnow':
        run(async () => {
          await cloud.syncNow();
          if (cloud.status.state === 'conflict') setTimeout(resolveConflict); else toast('Sincronizado');
        });
        break;
      case 'resolve': resolveConflict(); break;
      case 'cload': run(() => loadOrSave('remote')); break;
      case 'csave': run(() => loadOrSave('local')); break;
      case 'disconnect':
        confirmDialog({
          title: `¿Desconectar ${cloud.provider.name}?`,
          message: '<p>Dejará de sincronizarse. Tus canciones se quedan en este dispositivo y en la nube.</p>',
          confirmLabel: 'Desconectar',
          danger: false,
        }).then((ok) => ok && run(() => cloud.disconnect().then(() => checkAdmin(true)), 'Desconectado'));
        break;
    }
  };
}

// ---------- Administración (Firebase de ChordBook) ----------

// Qué sabemos de la cuenta de Firebase conectada: { admin, pending } (pending: solicitudes).
let adminInfo = null;
/** «Administración» en el menú de la portada, solo para administradores (con las pendientes). */
/** Punto en el botón de Ajustes y fila «Administración» en Ajustes, al día con la última comprobación. */
function syncAdminItem() {
  document.querySelectorAll('.settings-btn .dot').forEach((d) => { d.hidden = !adminInfo?.pending; });
  const slot = document.getElementById('admin-slot');
  if (slot) slot.innerHTML = adminRow();
}
const adminRow = () => (adminInfo?.admin
  ? setRow(ICON.users, 'Administración', adminInfo.pending ? `<b class="warn">${plural(adminInfo.pending, 'solicitud pendiente', 'solicitudes pendientes')}</b>` : 'Quién tiene acceso a ChordBook', '', '#/admin')
  : '');
/** Al abrir la app (o conectar), comprueba si la cuenta es de administrador y cuántas solicitudes hay. */
let adminCheckedAt = -Infinity;
async function checkAdmin(force = false) {
  watchShared();
  if (!force && performance.now() - adminCheckedAt < 600000) return syncAdminItem();
  adminCheckedAt = performance.now();
  const fb = providers.firebase;
  if (!fb.configured || cloud.provider?.id !== 'firebase') { adminInfo = null; return syncAdminItem(); }
  try {
    await fb.prepare();
    if (!fb.isConnected()) { adminInfo = null; return syncAdminItem(); }
    const acc = await fb.checkAccess();
    adminInfo = { admin: !!acc?.admin, pending: acc?.admin ? (await fb.admin.requests()).length : 0 };
    tidySessions();
  } catch { adminInfo = null; }
  syncAdminItem();
}

const fmtWhen = (ts) => (ts?.seconds ? new Date(ts.seconds * 1000).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function showAdmin() {
  document.title = 'Administración · ChordBook';
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="#/" aria-label="Volver">${ICON.back}</a>
      <div class="bar-title"><div class="t">Administración</div><div class="s">Quién puede entrar en ChordBook</div></div>
      <span class="icon-btn" aria-hidden="true"></span>
    </header>
    <main class="library admin-page" id="adminmain"><p class="hint">Cargando…</p></main>`;
  const main = $('#adminmain');
  const fb = providers.firebase;
  let list = [];
  let reqs = [];
  let busy = false;

  const draw = () => {
    const me = fb.email;
    main.innerHTML = `
      <section class="admin-sec">
        <h2>Solicitudes${reqs.length ? ` <span class="count">${reqs.length}</span>` : ''}</h2>
        ${reqs.length ? `<ul class="admin-list">${reqs.map((r) => `
          <li class="admin-row" data-email="${esc(r.email)}">
            <div class="song-meta"><div class="song-title">${esc(r.email)}</div>
              <div class="song-artist">${[r.by ? `lo pide ${esc(r.by)}` : '', r.groupName ? `para «${esc(r.groupName)}»` : '', fmtWhen(r.at)].filter(Boolean).join(' · ')}</div></div>
            <div class="admin-acts">
            <button class="btn sm primary" data-act="approve"${busy ? ' disabled' : ''}>Aceptar</button>
            <button class="btn sm" data-act="reject"${busy ? ' disabled' : ''}>Rechazar</button></div>
          </li>`).join('')}</ul>` : '<p class="hint">No hay solicitudes pendientes.</p>'}
      </section>
      <section class="admin-sec">
        <h2>Con acceso <span class="count">${list.length}</span></h2>
        <form class="admin-add" id="addform">
          <input type="email" name="email" placeholder="correo@gmail.com" autocomplete="off" required aria-label="Correo de Google">
          <label class="check"><input type="checkbox" name="admin"> Administrador</label>
          <button class="btn primary" type="submit"${busy ? ' disabled' : ''}>Dar acceso</button>
        </form>
        <ul class="admin-list">${list.map((u) => `
          <li class="admin-row" data-email="${esc(u.email)}">
            <div class="song-meta"><div class="song-title">${esc(u.email)}${u.email === me ? ' <span class="muted">(tú)</span>' : ''}</div>
              <div class="song-artist">${[u.admin ? '<b>Administrador</b>' : '', u.addedBy && u.addedBy !== u.email ? `por ${esc(u.addedBy)}` : '', fmtWhen(u.addedAt)].filter(Boolean).join(' · ')}</div></div>
            ${u.email === me ? '' : `
              <div class="admin-acts">
              <button class="btn sm" data-act="toggleadmin"${busy ? ' disabled' : ''}>${u.admin ? 'Quitar admin' : 'Hacer admin'}</button>
              <button class="icon-btn sm danger" data-act="revoke" aria-label="Quitar el acceso a ${esc(u.email)}"${busy ? ' disabled' : ''}>${ICON.trash}</button></div>`}
          </li>`).join('')}</ul>
        <p class="hint small">Hace falta el correo de su cuenta de Google. Quien pierde el acceso deja de sincronizar, pero conserva lo que tenga en su dispositivo.</p>
      </section>`;
  };
  const load = async () => {
    [list, reqs] = await Promise.all([fb.admin.list(), fb.admin.requests()]);
    adminInfo = { admin: true, pending: reqs.length };
  };
  const fail = (msg) => { main.innerHTML = `<p class="hint">${msg}</p><p><a class="btn" href="#/sync">${ICON.cloud}<span>Copia en la nube</span></a></p>`; };
  (async () => {
    try {
      if (!fb.configured || !(await fb.prepare()) || !fb.isConnected()) return fail('Para administrar, conecta antes <b>Google (ChordBook)</b> en «Copia en la nube» con una cuenta de administrador.');
      const acc = await fb.checkAccess();
      if (!acc?.admin) return fail('Tu cuenta no es de administrador.');
      await load();
      if (main.isConnected) draw();
    } catch (e) { fail(esc(e.message || String(e))); }
  })();

  const run = async (fn, ok) => {
    busy = true; draw();
    try { await fn(); await load(); if (ok) toast(ok); } catch (e) { toast(e.message || String(e)); } finally { busy = false; if (main.isConnected) draw(); }
  };
  app.onsubmit = (e) => {
    if (e.target.id !== 'addform') return;
    e.preventDefault();
    const f = new FormData(e.target);
    const email = String(f.get('email') || '').trim().toLowerCase();
    run(() => fb.admin.add(email, f.get('admin') === 'on'), `${email} ya puede entrar`);
  };
  app.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const email = b.closest('[data-email]')?.dataset.email;
    switch (b.dataset.act) {
      case 'approve': run(() => fb.admin.add(email, false), `${email} ya puede entrar`); break;
      case 'reject':
        if (await confirmDialog({ title: '¿Rechazar la solicitud?', message: `<p>${esc(email)} no podrá entrar en ChordBook.</p>`, confirmLabel: 'Rechazar' })) run(() => fb.admin.reject(email), 'Solicitud rechazada');
        break;
      case 'toggleadmin': {
        const u = list.find((x) => x.email === email);
        run(() => fb.admin.setAdmin(email, !u.admin), u.admin ? `${email} ya no es administrador` : `${email} es administrador`);
        break;
      }
      case 'revoke':
        if (await confirmDialog({ title: '¿Quitar el acceso?', message: `<p>${esc(email)} dejará de poder sincronizar con ChordBook.</p>`, confirmLabel: 'Quitar acceso' })) run(() => fb.admin.remove(email), 'Acceso quitado');
        break;
    }
  };
  viewCleanup = () => { app.onsubmit = null; };
}

// ---------- App instalable ----------

/** Muestra «Instalar ChordBook» en Ajustes solo cuando se puede (el aviso del navegador puede llegar con la pantalla abierta). */
function syncInstallItem() {
  const sec = document.getElementById('install-sec');
  if (sec) sec.hidden = !installOption();
}
onInstallChange(syncInstallItem);

async function offerInstall() {
  const opt = installOption();
  if (opt === 'prompt') {
    await install();
  } else if (opt === 'ios') {
    await choiceDialog({
      title: 'Instalar en el iPhone o iPad',
      message: `<p>En Safari, pulsa <strong>Compartir</strong> (el cuadrado con la flecha hacia arriba) y elige <strong>«Añadir a pantalla de inicio»</strong>.</p>
        <p>ChordBook se abrirá como una app, a pantalla completa y sin conexión.</p>`,
      choices: [{ label: 'Entendido', value: true, kind: 'primary' }],
    });
  }
}

function showUpdateBar(apply) {
  if (document.querySelector('.update-bar')) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>Hay una versión nueva de ChordBook</span>
    <button class="btn sm primary" data-u="apply">Actualizar</button>
    <button class="icon-btn sm" data-u="later" aria-label="Más tarde">${ICON.close}</button>`;
  bar.addEventListener('click', (e) => {
    const u = e.target.closest('[data-u]')?.dataset.u;
    if (u === 'apply') { bar.querySelector('[data-u=apply]').disabled = true; apply(); }
    if (u) bar.remove(); // «más tarde»: se aplicará al volver a abrir la app
  });
  document.body.append(bar);
}

// ---------- Rutas ----------

// Al cambiar de pantalla, un fundido corto (si el navegador sabe hacerlo y no se pide menos movimiento).
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
let routedOnce = false;
// Al tocar una pestaña de la barra, la pantalla cambia al instante (sin fundido) y lo que marca la
// pestaña activa se desliza desde donde estaba.
let tabNav = false;
let pillWas = null; // dónde estaba lo que marca la pestaña activa ({ x, w }), si había barra
document.addEventListener('click', (e) => { if (e.target.closest('.tabbar a')) tabNav = true; }, true);
function placePill() {
  const bar = app.querySelector('.tabbar');
  const pill = bar?.querySelector('.tab-pill');
  const on = bar?.querySelector('a[aria-current="page"]');
  if (!pill || !on) { pillWas = null; return; }
  const to = { x: on.offsetLeft, w: on.offsetWidth };
  const slide = !!pillWas && !calmMotion.matches && (pillWas.x !== to.x || pillWas.w !== to.w);
  if (slide) {
    pill.style.transition = 'none';
    pill.style.transform = `translateX(${pillWas.x}px)`;
    pill.style.width = `${pillWas.w}px`;
    void pill.offsetWidth; // que el navegador pinte primero la posición de antes
    pill.style.transition = '';
  }
  if (!slide) pill.style.transition = 'none'; // al llegar a la barra, ya en su sitio
  pill.style.transform = `translateX(${to.x}px)`;
  pill.style.width = `${to.w}px`;
  if (!slide) { void pill.offsetWidth; pill.style.transition = ''; }
  pillWas = to;
}
/*
 * Remix Studio: marcas numeradas en la canción y versiones hechas de tramos (de un punto a otro:
 * el inicio, una marca, una sección marcada o el fin), en el orden que se quiera y repitiendo lo que
 * se quiera. Suena con las pistas separadas, si las hay (fundido de verdad: dos reproductores que se
 * cruzan), o con el enlace de Spotify o YouTube (saltando; con YouTube, bajando y subiendo el volumen).
 */
const RX_LEAD = 0.12; // con el enlace, el salto se pide un poco antes (lo que tarda en hacerlo)
const RX_SRC_KEY = 'chordbook.remix.src';

function rxStemEngine(st) {
  const ac = new AudioContext({ latencyHint: 'playback' });
  const master = ac.createGain();
  master.gain.value = studyVolume() / 100;
  master.connect(ac.destination);
  const rp = new RemixPlayer(ac, master);
  rp.load(st);
  const shown = new Set(visibleParts(st).map((x) => x.i));
  rp.setGains(PARTS.map((_, i) => (shown.has(i) ? 1 : 0)));
  return {
    kind: 'stems',
    set(plan) { rp.setPlan(plan); if (rp.playing) rp.tick(); },
    play(v) { ac.resume().catch(() => {}); rp.play(v); },
    pause() { rp.pause(); },
    get playing() { return rp.playing; },
    vnow: () => rp.now(),
    tick: () => rp.tick(),
    seek: (v) => rp.seek(v),
    destroy() { rp.pause(); ac.close().catch(() => {}); },
  };
}

function rxLinkEngine() {
  let plan = null, k = 0, on = false, vol = 1, hold = 0;
  const can = () => !!study.ctrl && !!study.loaded;
  const setVol = (f) => {
    if (!study.ctrl?.hasVolume?.() || Math.abs(f - vol) < 0.02) return;
    vol = f;
    study.ctrl.volume(Math.round(studyVolume() * f));
  };
  const jump = (t) => {
    study.ctrl.seek(t);
    study.pos = t * 1000;
    study.at = performance.now();
    hold = performance.now() + 700; // lo que llegue del reproductor justo después puede ser de antes del salto
  };
  const e = {
    kind: 'link',
    set(p) {
      const v = e.vnow();
      plan = p;
      if (on) e.play(v);
      else { const l = locate(p, Math.min(v, p.total)); k = l?.k ?? 0; }
    },
    play(v = 0) {
      if (!plan?.parts.length || !can()) return;
      const l = locate(plan, v >= plan.total - 0.05 ? 0 : v);
      k = l.k;
      if (Math.abs(studyNow() - l.t) > 0.3) jump(l.t);
      on = true;
      setVol(1);
      study.ctrl.play();
    },
    pause() { on = false; study.ctrl?.pause(); setVol(1); },
    get playing() { return on; },
    vnow() {
      const p = plan?.parts[k];
      return p ? p.v0 + Math.max(0, Math.min(p.len, studyNow() - p.a)) : 0;
    },
    tick() {
      if (!on || !plan || !study.playing) return null;
      const t = studyNow(), p = plan.parts[k];
      if (!p) return null;
      if (t >= p.b - RX_LEAD && performance.now() > hold) {
        const nx = plan.parts[k + 1];
        if (!nx) { e.pause(); return 'end'; }
        k++;
        if (Math.abs(nx.a - p.b) > 0.05) jump(nx.a);
        return null;
      }
      // Fundido a través del silencio (si el reproductor deja cambiar el volumen): baja antes del salto y sube después
      let f = 1;
      if (p.fout > 0 && t > p.b - p.fout / 2) f = Math.max(0, (p.b - t) / (p.fout / 2));
      if (p.fin > 0 && t < p.a + p.fin / 2) f = Math.min(f, Math.max(0, (t - p.a) / (p.fin / 2)));
      setVol(Math.max(0.05, f));
      return null;
    },
    seek(v) {
      if (on) return e.play(v);
      const l = plan && locate(plan, v);
      if (l && can()) { k = l.k; jump(l.t); }
    },
    destroy() { if (on) e.pause(); setVol(1); },
  };
  return e;
}

/** El reproductor de la app (Spotify o YouTube) con esta canción, para el Remix Studio. */
function rxMountStudy(song) {
  const panel = studyPanel();
  study.mounted++;
  if (study.songId !== song.id && study.playing) study.ctrl?.pause();
  study.onSection = null;
  study.aid = null;
  study.force = song.id;
  study.view = null;
  studyShow(panel, true, true);
  studySync({ queue: [song], index: 0, goTo: () => {}, over: () => null }, true);
  return () => {
    study.mounted--;
    setTimeout(() => studyAfterViews(panel), 0);
  };
}

function showRemix(id) {
  const song = findSong(id);
  if (!song) return go('#/');
  document.title = `Remix Studio · ${song.title} · ChordBook`;
  const a = audioOf(song);
  const rx = () => song.remix || (song.remix = emptyRemix());
  let verId = song.remix?.versions?.[0]?.id || null;
  let mode = 'song'; // lo que suena: la canción tal cual o la versión elegida
  let waitDur = false; // «Escuchar la versión» espera a saber lo que dura la canción
  let st = null, eng = null, unmount = null, want = kv.get(RX_SRC_KEY) || 'stems', looking = !!a && stemsOk && stemsHere.has(a);
  app.innerHTML = `
    <header class="bar">
      <button class="icon-btn" data-act="back" aria-label="Volver a la canción">${ICON.back}</button>
      <div class="bar-title"><div class="t">Remix Studio</div><div class="s">${esc(song.title)}${song.artist ? ` · ${esc(song.artist)}` : ''}</div></div>
    </header>
    <main class="library remix" id="rx">
      <div class="rx-src" id="rx-src"></div>
      <section class="rx-box">
        <h2>Marcas</h2>
        <p class="muted small">Toca «Marcar aquí» mientras suena (o en pausa) para poner una marca. Se numeran por orden; las secciones marcadas en el reproductor también valen.</p>
        <div class="rx-tl" id="rx-tl"></div>
        <div class="rx-tr">
          <button class="btn" data-act="songplay" id="rx-songplay"></button>
          <span class="rx-time" id="rx-time">0:00</span>
          <button class="btn primary" data-act="mark" id="rx-mark">${ICON.marker}<span>Marcar aquí</span></button>
        </div>
        <div class="rx-marks" id="rx-marks"></div>
      </section>
      <section class="rx-box">
        <h2>Versiones</h2>
        <div id="rx-vers"></div>
      </section>
    </main>`;
  const main = $('#rx');
  // Las secciones marcadas en el reproductor (las repetidas, con su número: «Estribillo 2»)
  const secs = () => timeline(song).map((x) => ({ key: x.key, label: secLabel(x.g) + (/#([2-9]|\d\d)$/.test(x.key) ? ` ${x.key.split('#').pop()}` : ''), t: x.t }));
  const dur = () => {
    if (st) return stemsSpan(st).end;
    const ms = durs.get(a) || (study.loaded === a ? study.dur : 0);
    return ms > 0 ? ms / 1000 : song.duration > 0 ? song.duration : null;
  };
  const ver = () => song.remix?.versions?.find((v) => v.id === verId) || null;
  const fade = () => (Number.isFinite(song.remix?.fade) ? song.remix.fade : FADE);
  const verPlan = () => planOf(partsOf(ver(), song.remix, secs(), dur()), fade());
  const songPlan = () => planOf([{ a: 0, b: dur() || 3600, i: 0 }], 0);
  const plan = () => (mode === 'ver' ? verPlan() : songPlan());
  /** Por dónde va la canción (segundos). */
  const songT = () => {
    if (!eng) return 0;
    const v = eng.vnow();
    if (mode === 'song') return v;
    return locate(verPlan(), v)?.t ?? 0;
  };
  const commit = () => {
    const r = sanitizeRemix(song.remix);
    if (r) song.remix = r; else delete song.remix;
    save(song);
  };
  const ptName = (p) => (p.kind === 'mark' ? `Marca ${p.label}` : p.label);
  const ptOpts = (pts, sel) => pts.map((p) => `<option value="${esc(p.ref)}"${p.ref === sel ? ' selected' : ''}>${esc(ptName(p))}${p.t != null ? ` · ${clock(p.t)}` : ''}</option>`).join('')
    + (pts.some((p) => p.ref === sel) ? '' : `<option value="${esc(sel)}" selected>(ya no está)</option>`);

  const setEngine = () => {
    eng?.destroy();
    eng = null;
    unmount?.();
    unmount = null;
    const useStems = st && (want === 'stems' || !a);
    if (useStems) eng = rxStemEngine(st);
    else if (a) { unmount = rxMountStudy(song); study.remix = true; eng = rxLinkEngine(); }
    eng?.set(plan());
  };

  const drawSrc = () => {
    const box = $('#rx-src');
    if (looking) { box.innerHTML = '<p class="muted small">Buscando las pistas separadas…</p>'; return; }
    if (!eng) { box.innerHTML = `<p class="rx-warn">La canción no tiene enlace de Spotify ni de YouTube (ni pistas separadas): ponle uno para poder oírla aquí.</p>`; return; }
    const link = a ? (audioSrc(a) === 'youtube' ? 'YouTube' : 'Spotify') : '';
    const both = st && a;
    const what = eng.kind === 'stems'
      ? 'Con las <b>pistas separadas</b>: los cambios se funden de verdad (las dos partes se superponen).'
      : `Con <b>${link}</b>: salta de un tramo a otro${study.ctrl?.hasVolume?.() ? ', bajando y subiendo el volumen' : ' (Spotify no deja cambiar el volumen aquí: el salto es seco; con las pistas separadas se funde)'}.`;
    box.innerHTML = `<p class="small">${what}</p>${both ? `<div class="seg rx-seg" role="group" aria-label="Con qué suena">
      <button class="chip-btn" data-act="src" data-v="stems" aria-pressed="${eng.kind === 'stems'}">Pistas separadas</button>
      <button class="chip-btn" data-act="src" data-v="link" aria-pressed="${eng.kind === 'link'}">${link}</button></div>` : ''}`;
  };

  const drawTl = () => {
    const d = dur(), box = $('#rx-tl');
    if (!d) { box.innerHTML = '<p class="muted small">Dale a ▶ para que se sepa lo que dura la canción.</p>'; return; }
    const pct = (t) => Math.max(0, Math.min(100, (t / d) * 100)).toFixed(2);
    box.innerHTML = `<div class="rx-bar" data-act="tlseek" role="slider" aria-label="Posición en la canción" aria-valuemin="0" aria-valuemax="${Math.round(d)}" tabindex="0">
      ${secs().map((s) => `<span class="rx-sec" style="left:${pct(s.t)}%" title="${esc(s.label)} · ${clock(s.t)}">${esc(s.label)}</span>`).join('')}
      ${markList(song.remix).map((m) => `<span class="rx-pin" style="left:${pct(m.t)}%" title="Marca ${m.n} · ${fmtMark(m.t)}">${m.n}</span>`).join('')}
      <span class="rx-head" id="rx-head"></span>
    </div>`;
  };

  const drawMarks = () => {
    const ms = markList(song.remix);
    $('#rx-marks').innerHTML = ms.length
      ? ms.map((m) => `<div class="rx-mk" data-m="${esc(m.id)}">
          <b class="rx-n">${m.n}</b><span class="rx-mt">${fmtMark(m.t)}</span>
          <button class="icon-btn sm" data-act="mplay" aria-label="Escuchar desde la marca ${m.n}">${ICON.play}</button>
          <button class="icon-btn sm txt" data-act="mnudge" data-d="-0.5" aria-label="Medio segundo antes">−</button>
          <button class="icon-btn sm txt" data-act="mnudge" data-d="0.5" aria-label="Medio segundo después">+</button>
          <button class="icon-btn sm" data-act="mdel" aria-label="Quitar la marca ${m.n}">${ICON.close}</button>
        </div>`).join('')
      : '<p class="muted small">Aún no hay marcas.</p>';
  };

  const drawVers = () => {
    const vs = song.remix?.versions || [];
    if (!ver() && vs.length) verId = vs[0].id;
    const v = ver(), pts = pointsOf(song.remix, secs(), dur());
    const tabs = `<div class="rx-vtabs">${vs.map((x) => `<button class="chip-btn" data-act="vsel" data-v="${esc(x.id)}" aria-pressed="${x.id === verId}">${esc(x.name)}</button>`).join('')}
      <button class="chip-btn" data-act="vnew">${ICON.plus}<span>Nueva versión</span></button></div>`;
    if (!v) { $('#rx-vers').innerHTML = `${tabs}<p class="muted small">Una versión es la canción con otra forma: los tramos que quieras, en el orden que quieras, repitiendo lo que quieras.</p>`; return; }
    const pl = verPlan(), ok = new Map(pl.parts.map((p) => [p.i, p]));
    const playingVer = mode === 'ver' && eng?.playing;
    const rows = v.parts.map((p, i) => {
      const q = ok.get(i);
      return `<div class="rx-part${q ? '' : ' bad'}" data-i="${i}">
        <span class="rx-pn">${i + 1}</span>
        <select data-f="a" aria-label="Desde">${ptOpts(pts, p.a)}</select>
        <span class="rx-to">→</span>
        <select data-f="b" aria-label="Hasta">${ptOpts(pts, p.b)}</select>
        <span class="rx-len">${q ? clock(q.len) : 'no vale'}</span>
        <span class="rx-pbtns">
          <button class="icon-btn sm" data-act="pplay" aria-label="Escuchar la versión desde este tramo"${q ? '' : ' disabled'}>${ICON.play}</button>
          <button class="icon-btn sm" data-act="pup" aria-label="Subir"${i ? '' : ' disabled'}>${ICON.up}</button>
          <button class="icon-btn sm" data-act="pdown" aria-label="Bajar"${i < v.parts.length - 1 ? '' : ' disabled'}>${ICON.down}</button>
          <button class="icon-btn sm txt" data-act="pdup" aria-label="Repetir (duplicar el tramo)" title="Repetir">⧉</button>
          <button class="icon-btn sm" data-act="pdel" aria-label="Quitar el tramo">${ICON.close}</button>
        </span>
      </div>`;
    }).join('');
    const strip = pl.total > 0 ? `<div class="rx-strip" data-act="vseek" role="slider" aria-label="Posición en la versión" tabindex="0">${pl.parts.map((p) => `<span class="rx-blk" style="left:${((p.v0 / pl.total) * 100).toFixed(2)}%;width:${((p.len / pl.total) * 100).toFixed(2)}%" title="${esc(refLabel(v.parts[p.i].a, song.remix, secs()))} → ${esc(refLabel(v.parts[p.i].b, song.remix, secs()))}">${p.i + 1}</span>`).join('')}<span class="rx-head" id="rx-vhead"></span></div>` : '';
    const quick = blocksOf(pts);
    $('#rx-vers').innerHTML = `${tabs}
      <div class="rx-ver">
        <div class="rx-vname"><input class="input" data-f="name" value="${esc(v.name)}" aria-label="Nombre de la versión" maxlength="80">
          <button class="btn sm" data-act="vdup">Duplicar</button>
          <button class="btn sm danger-text" data-act="vdel">Borrar</button></div>
        <div class="rx-play">
          <button class="btn primary" data-act="vplay" id="rx-vplay"${pl.parts.length && eng ? '' : ' disabled'}>${playingVer ? `${ICON.pause}<span>Pausa</span>` : `${ICON.play}<span>Escuchar la versión</span>`}</button>
          <span class="rx-time" id="rx-vtime">${clock(mode === 'ver' && eng ? eng.vnow() : 0)} / ${clock(pl.total)}</span>
          <label class="rx-fade">Fundido <input type="range" data-f="fade" min="0" max="${FADE_MAX}" step="0.5" value="${fade()}"><output id="rx-fadev">${String(fade()).replace('.', ',')} s</output></label>
        </div>
        ${strip}
        <div class="rx-parts">${rows || '<p class="muted small">Sin tramos: añade alguno.</p>'}</div>
        <div class="rx-add"><span class="small muted">Añadir:</span>
          ${quick.map((x) => `<button class="chip-btn sm" data-act="padd" data-a="${esc(x.a)}" data-b="${esc(x.b)}">${esc(x.label.replace(/\b(\d+)\b/g, 'Marca $1'))}</button>`).join('')}
          <button class="chip-btn sm" data-act="padd" data-a="start" data-b="end">${ICON.plus}<span>Tramo libre</span></button>
        </div>
      </div>`;
  };

  const drawTr = () => {
    const sb = $('#rx-songplay');
    const on = mode === 'song' && eng?.playing;
    sb.innerHTML = on ? `${ICON.pause}<span>Pausa</span>` : `${ICON.play}<span>Canción</span>`;
    sb.disabled = !eng;
    $('#rx-mark').disabled = !eng;
  };
  const draw = () => { drawSrc(); drawTl(); drawMarks(); drawVers(); drawTr(); };
  /** Cambia lo que suena (la canción o la versión), sin perder el sitio en la canción. */
  const setMode = (m) => {
    if (mode === m) return;
    const t = songT();
    if (eng?.playing) eng.pause();
    mode = m;
    eng?.set(plan());
    if (m === 'song') eng?.seek(t);
  };
  const replan = () => { if (eng) eng.set(plan()); };

  const tick = () => {
    if (!eng) return;
    const r = eng.tick();
    const d = dur(), t = songT();
    const h = $('#rx-head');
    if (h && d) h.style.left = `${Math.max(0, Math.min(100, (t / d) * 100)).toFixed(2)}%`;
    $('#rx-time').textContent = fmtMark(t).replace(/\.\d$/, '');
    if (mode === 'ver') {
      const pl = verPlan(), v = eng.vnow(), vh = $('#rx-vhead');
      if (vh && pl.total) vh.style.left = `${Math.max(0, Math.min(100, (v / pl.total) * 100)).toFixed(2)}%`;
      const vt = $('#rx-vtime');
      if (vt) vt.textContent = `${clock(v)} / ${clock(pl.total)}`;
    }
    // Con el enlace: si deja cambiar el volumen se sabe cuando el reproductor está listo (el aviso, al día)
    const hv = eng.kind === 'link' && !!study.ctrl?.hasVolume?.();
    if (hv !== tick.hv) { tick.hv = hv; drawSrc(); }
    if (r === 'end' || tick.was !== eng.playing) { tick.was = eng.playing; drawTr(); const vb = $('#rx-vplay'); if (vb) vb.innerHTML = mode === 'ver' && eng.playing ? `${ICON.pause}<span>Pausa</span>` : `${ICON.play}<span>Escuchar la versión</span>`; }
    // Lo que dura se sabe al sonar (con el enlace): entonces, la línea de tiempo
    if (d && !tick.d) {
      tick.d = d;
      drawTl();
      replan();
      if (waitDur) { waitDur = false; eng.play(0); }
      drawVers();
    }
  };
  const timer = setInterval(tick, 100);

  const fromBar = (e, el) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  main.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const v = ver();
    const pi = Number(b.closest('[data-i]')?.dataset.i);
    const mid = b.closest('[data-m]')?.dataset.m;
    switch (act) {
      case 'src':
        want = b.dataset.v;
        kv.set(RX_SRC_KEY, want).catch(() => {});
        setEngine();
        draw();
        break;
      case 'songplay':
        setMode('song');
        if (eng.playing) eng.pause(); else eng.play(eng.vnow());
        drawTr(); drawVers();
        break;
      case 'tlseek': {
        const d = dur();
        if (!d || !eng) break;
        setMode('song');
        eng.seek(fromBar(e, b) * d);
        drawVers();
        break;
      }
      case 'mark': {
        const t = Math.round(songT() * 10) / 10;
        rx().marks.push({ id: newId(), t });
        commit();
        drawTl(); drawMarks(); drawVers();
        toast(`Marca ${markList(song.remix).find((m) => m.t === t)?.n ?? ''} en ${fmtMark(t)}`);
        break;
      }
      case 'mplay': {
        const m = song.remix?.marks.find((x) => x.id === mid);
        if (!m || !eng) break;
        setMode('song');
        eng.play(m.t);
        drawTr(); drawVers();
        break;
      }
      case 'mnudge': {
        const m = song.remix?.marks.find((x) => x.id === mid);
        if (!m) break;
        m.t = Math.max(0, Math.round((m.t + Number(b.dataset.d)) * 10) / 10);
        commit(); replan(); draw();
        break;
      }
      case 'mdel':
        if (!song.remix) break;
        song.remix.marks = song.remix.marks.filter((x) => x.id !== mid);
        commit(); replan(); draw();
        break;
      case 'vsel':
        if (mode === 'ver' && eng?.playing) eng.pause();
        verId = b.dataset.v;
        if (mode === 'ver') replan();
        drawVers(); drawTr();
        break;
      case 'vnew': {
        const r = rx(), n = r.versions.length + 1;
        const nv = { id: newId(), name: `Versión ${n}`, parts: [] };
        r.versions.push(nv);
        verId = nv.id;
        commit(); drawVers();
        break;
      }
      case 'vdup': {
        if (!v) break;
        const nv = { id: newId(), name: `${v.name} (copia)`.slice(0, 80), parts: v.parts.map((p) => ({ ...p })) };
        rx().versions.push(nv);
        verId = nv.id;
        commit(); drawVers();
        break;
      }
      case 'vdel':
        if (!v) break;
        choiceDialog({ title: `¿Borrar la versión «${v.name}»?`, choices: [{ label: 'Cancelar', value: false }, { label: 'Borrar', value: true, kind: 'danger' }] }).then((ok) => {
          if (!ok) return;
          if (mode === 'ver' && eng?.playing) eng.pause();
          song.remix.versions = song.remix.versions.filter((x) => x !== v);
          verId = song.remix.versions[0]?.id || null;
          commit(); drawVers(); drawTr();
        });
        break;
      case 'vplay':
        if (!eng) break;
        if (mode === 'ver' && (eng.playing || waitDur)) { waitDur = false; eng.pause(); }
        else if (!dur() && eng.kind === 'link' && ver()?.parts.some((x) => x.a === 'end' || x.b === 'end')) {
          // Aún no se sabe lo que dura (hasta que suena): se pone a sonar y, en cuanto se sabe, la versión
          setMode('ver');
          waitDur = true;
          study.ctrl?.play();
        } else { setMode('ver'); eng.set(verPlan()); eng.play(eng.vnow()); }
        drawTr(); drawVers();
        break;
      case 'vseek': {
        const pl = verPlan();
        if (!pl.total || !eng) break;
        setMode('ver');
        eng.seek(fromBar(e, b) * pl.total);
        drawTr();
        break;
      }
      case 'pplay': {
        const q = verPlan().parts.find((x) => x.i === pi);
        if (!q || !eng) break;
        setMode('ver');
        eng.play(q.v0);
        drawTr(); drawVers();
        break;
      }
      case 'pup': case 'pdown': {
        if (!v) break;
        const j = act === 'pup' ? pi - 1 : pi + 1;
        if (j < 0 || j >= v.parts.length) break;
        [v.parts[pi], v.parts[j]] = [v.parts[j], v.parts[pi]];
        commit(); replan(); drawVers();
        break;
      }
      case 'pdup':
        if (!v) break;
        v.parts.splice(pi + 1, 0, { ...v.parts[pi] });
        commit(); replan(); drawVers();
        break;
      case 'pdel':
        if (!v) break;
        v.parts.splice(pi, 1);
        commit(); replan(); drawVers();
        break;
      case 'padd': {
        let tv = v;
        if (!tv) { tv = { id: newId(), name: `Versión ${rx().versions.length + 1}`, parts: [] }; rx().versions.push(tv); verId = tv.id; }
        tv.parts.push({ a: b.dataset.a, b: b.dataset.b });
        commit(); replan(); drawVers();
        break;
      }
      default: break;
    }
  });
  main.addEventListener('change', (e) => {
    const el = e.target, f = el.dataset?.f, v = ver();
    if (!f || !v) return;
    if (f === 'name') { v.name = el.value.trim() || 'Versión'; commit(); drawVers(); return; }
    if (f === 'a' || f === 'b') {
      const i = Number(el.closest('[data-i]').dataset.i);
      v.parts[i][f] = el.value;
      commit(); replan(); drawVers();
    }
    if (f === 'fade') { rx().fade = Number(el.value); commit(); replan(); drawVers(); }
  });
  main.addEventListener('input', (e) => {
    if (e.target.dataset?.f === 'fade') $('#rx-fadev').textContent = `${String(e.target.value).replace('.', ',')} s`;
  });
  $('header [data-act="back"]').onclick = () => { if (history.length > 1) history.back(); else go(`#/song/${encodeURIComponent(song.id)}`); };

  viewCleanup = () => {
    clearInterval(timer);
    eng?.destroy();
    eng = null;
    study.remix = false;
    unmount?.();
  };
  setEngine();
  draw();
  if (looking) {
    loadStems(a).then((x) => {
      looking = false;
      if (!x) return draw();
      if (!document.body.contains(main)) return;
      st = x;
      setEngine();
      draw();
    }).catch(() => { looking = false; draw(); });
  }
}

/* ---------- En el coche: botones multimedia y modo coche (ver car.js) ---------- */
const clickSp = (sp) => document.querySelector(`#study [data-sp="${sp}"]`)?.click();
const vocalBtns = () => [...document.querySelectorAll('#sp-host-stems [data-stem]')].filter((b) => PARTS[Number(b.dataset.stem)]?.id.startsWith('vocals'));
const carApi = {
  info() {
    const v = study.view, i = studyIndex(), song = studySong() || (study.songId ? findSong(study.songId) : null);
    if (!song || !audioOf(song)) return { song: null, playing: false, t: 0, dur: 0 };
    const seq = v?.src ? seqOfKey(v.src) : null, n = v?.queue.length || 0;
    const where = seq?.container?.name ? `${seq.container.name}${n > 1 && i >= 0 ? ` · ${i + 1} de ${n}` : ''}` : '';
    const g = study.active?.song === song.id ? groupSections(song.lines)[study.active.gi] : null;
    const vb = study.src === 'stems' ? vocalBtns() : [];
    return {
      song: song.id, title: song.title, artist: song.artist, where,
      sec: g ? secLabel(g) : '', nextTitle: i >= 0 ? v.queue[i + 1]?.title || '' : '',
      canNext: i >= 0 && !!v.queue[i + 1],
      t: studyNow(), dur: (study.dur || 0) / 1000, playing: !!study.playing,
      voice: { can: vb.length > 0, on: vb.some((b) => b.getAttribute('aria-pressed') === 'true') },
      auto: studyAuto(),
    };
  },
  act(a, x) {
    switch (a) {
      case 'ready': if (!panelOpen(true)) toggleListen(true); break;
      case 'toggle': case 'next': case 'auto': clickSp(a); break;
      case 'play': if (!study.playing) clickSp('toggle'); break;
      case 'pause': if (study.playing) { acctTouch(); studyPause('coche'); } break;
      case 'prev': if (studyNow() > 4) carApi.act('seekTo', 0); else clickSp('prev'); break;
      case 'seek': carApi.act('seekTo', studyNow() + x); break;
      case 'seekTo': {
        if (!study.ctrl || !study.loaded) break;
        const d = study.dur ? study.dur / 1000 - 1 : Infinity, t = Math.max(0, Math.min(x, d));
        study.ctrl.seek(t);
        study.pos = t * 1000;
        study.at = performance.now();
        break;
      }
      case 'voice': {
        const vb = vocalBtns(), on = vb.some((b) => b.getAttribute('aria-pressed') === 'true');
        vb.filter((b) => (b.getAttribute('aria-pressed') === 'true') === on).forEach((b) => b.click());
        break;
      }
      default: break;
    }
  },
  setting: (k) => !!state.settings[k],
  toast: (m) => toast(m),
  closed: () => carAuto.quiet(),
};
const keys = mediaKeys(carApi);
const car = carMode(carApi);
const carAuto = carTriggers(carApi, car);

function route() {
  const instant = tabNav;
  tabNav = false;
  const render = () => { renderRoute(); placePill(); };
  if (routedOnce && !instant && document.startViewTransition && !calmMotion.matches && !document.hidden) {
    try {
      const t = document.startViewTransition(render);
      // Se cancela sola si cambia el tamaño o llega otra pantalla: eso no es un error.
      t.ready.catch(() => {});
      t.finished.catch(() => {});
      t.updateCallbackDone.catch((e) => console.error(e));
      return;
    } catch { /* sin transición */ }
  }
  routedOnce = true;
  render();
}
function renderRoute() {
  releaseWake();
  document.querySelectorAll('dialog.picker, dialog.confirm').forEach((d) => d.close()); // cerrar = cancelar
  app.onclick = app.onchange = null;
  refreshView = null;
  viewCleanup?.();
  viewCleanup = null;
  const [view, id, sub, sid, extra] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const book = view === 'book' || view === 'edit' ? findBook(view === 'book' ? id : sub) : null;
  if (view === 'song' && id && sub === 'all') {
    const song = findSong(id);
    if (!song) return go('#/');
    showContinuous(songSeq(song));
  } else if (view === 'song' && id) showViewer(id);
  else if (view === 'remix' && id) showRemix(id);
  else if (view === 'book' && id && sub === 'all') {
    if (!book) return go('#/books');
    showContinuous(bookSeq(book), Number(sid) || 1);
  } else if (view === 'book' && id && sub === 'song' && sid) {
    if (!book) return go('#/books');
    const seq = bookSeq(book);
    showViewer(sid, seq, seq.steps.findIndex((st) => st.song.id === sid));
  } else if (view === 'book' && id) showBook(id);
  else if (view === 'gig' && id && sub === 'play') {
    const gig = findGig(id);
    if (!gig) return go('#/gigs');
    showViewer(null, gigSeq(gig), Number(sid) - 1);
  } else if (view === 'gig' && id && sub === 'all') {
    const gig = findGig(id);
    if (!gig) return go('#/gigs');
    showContinuous(gigSeq(gig), Number(sid) || 1);
  } else if (view === 'gig' && id) showGig(id);
  else if (view === 'calendar' || view === 'agenda') showCalendar(id || null);
  else if (view === 'session' && id) showSession(normCode(id));
  else if (view === 'rehearsal' && id) showRehearsal(id);
  else if (view === 'edit' && id && sub === 'gig') {
    const gig = findGig(sid);
    showEditor(id, gig ? { back: `${gigHref(gig)}/play/${extra}`, exit: gigHref(gig) } : null);
  } else if (view === 'edit' && id) {
    showEditor(id, book ? { back: songHref(id, book.id), exit: `#/book/${encodeURIComponent(book.id)}` } : null);
  }
  else if (view === 'new' && id === 'book' && findBook(sub)) {
    const bk = findBook(sub);
    showEditor(null, {
      back: `#/book/${encodeURIComponent(bk.id)}`, into: `«${bk.name}»`,
      created: (song) => {
        bk.entries.push({ songId: song.id, sections: {} });
        save(bk);
        toast(`Añadida a «${bk.name}»`);
        return songHref(song.id, bk.id);
      },
    });
  } else if (view === 'new' && id === 'gig' && findGig(sub)) {
    const gig = findGig(sub);
    showEditor(null, {
      back: gigHref(gig), into: `el bolo «${gig.name}»`,
      created: (song) => {
        const item = { type: 'song', songId: song.id, sections: {} };
        gig.items.push(item);
        save(gig);
        toast(`Añadida a «${gig.name}»`);
        return `${gigHref(gig)}/play/${gigSetlist(gig).findIndex((st) => st.entry === item) + 1}`;
      },
    });
  } else if (view === 'new') showEditor(null);
  else if (view === 'import') {
    const song = decodeImport(id || '');
    if (!song) { toast('No se ha podido leer la canción importada'); return go('#/'); }
    const norm = (x) => String(x || '').trim().toLowerCase();
    const dup = state.songs.find((x) => norm(x.title) === norm(song.title) && norm(x.artist) === norm(song.artist));
    showEditor(null, { back: '#/', created: (sg) => { toast('Canción importada'); return songHref(sg.id); }, prefill: { ...song, dup: dup ? dup.title : '' } });
  }
  else if (view === 'sync') showSync();
  else if (view === 'admin') showAdmin();
  else if (view === 'group' && id) showGroup(id, sub);
  else if (view === 'settings') showSettings();
  else if (view === 'files') showFiles();
  else showHome(view === 'gigs' ? 'agenda' : ['books', 'groups'].includes(view) ? view : 'songs');
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
applyTheme();
applyColors();
applyBig();
// Al encender o apagar la interfaz grande cambia el ancho «útil»: lo que depende de él se recoloca.
addEventListener('bigui', () => dispatchEvent(new Event('resize')));
// Si volvemos de autorizar Dropbox, hay que completar la conexión antes de pintar.
try {
  await cloud.init();
} catch (e) {
  setTimeout(() => toast(e.message || String(e)), 0);
}
watchShared();
refreshStems();
synKeysLoad();
steadyTick(() => keys.update(), 500);
route();
setTimeout(studyBoot, 0);
// Canciones con el mapa de calor dentro (de antes): pasa a este navegador y se suben ya sin él.
for (const song of state.songs) {
  if (!song.mix?.heat) continue;
  const m = sanitizeMix(song.mix);
  if (m) song.mix = m;
  else delete song.mix;
  heatMoved = true;
}
if (heatMoved) { persistLocal(); cloud.changed(); }
initLens(app);
initPwa({ toast, updateReady: showUpdateBar });
if (mixerSupport().ok) mixerChannel(); // desde el principio: una ventana del mezclador abierta de antes sigue guardando
