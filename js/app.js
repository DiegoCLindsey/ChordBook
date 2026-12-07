import { makeCtx, chordParts, hue, transposeLines, keyLabel } from './music.js';
import { parse, serialize, convertLineType, groupSections } from './chordpro.js';
import { load, persist, uid } from './store.js';
import { ICON } from './icons.js';
import { createCloud, providers, loadGoogle } from './cloud.js';
import { libraryOf } from './sync.js';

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

/** Guarda solo en este dispositivo (ajustes como tema, notación o tamaño de letra). */
function persistLocal() {
  if (!persist(state)) toast('No se pudo guardar: el almacenamiento del navegador está lleno');
}

/** Guarda un cambio en los datos: marca como modificados los objetos dados y lo sube a la nube. */
function save(...touched) {
  const now = Date.now();
  for (const o of touched) if (o) o.updatedAt = now;
  persistLocal();
  cloud.changed();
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
  state.songs = reuse(state.songs, lib.songs);
  state.books = reuse(state.books, lib.books);
  state.deleted = lib.deleted;
  persistLocal();
  refreshView?.();
}

const cloud = createCloud({
  read: () => libraryOf(state),
  apply: applyLibrary,
  // La primera vez, si la nube ya tiene canciones, no se sube la de ejemplo sin tocar.
  firstSyncFilter: (local, remote) =>
    remote.songs.length ? { ...local, songs: local.songs.filter((s) => !(s.demo && s.updatedAt === s.createdAt)) } : local,
});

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
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#111113' : '#f7f6f2');
  document.querySelectorAll('[data-act=theme]').forEach((b) => {
    b.innerHTML = dark ? ICON.sun : ICON.moon;
    b.setAttribute('aria-label', dark ? 'Cambiar a modo día' : 'Cambiar a modo noche');
  });
}
darkQuery.addEventListener?.('change', applyTheme);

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
}

// Sostenidos y bemoles: según la tonalidad, siempre ♯ o siempre ♭ (ajuste del dispositivo).
const ACCIDENTALS = {
  auto: { label: '♯♭', title: 'Sostenidos y bemoles según la tonalidad' },
  sharp: { label: '♯', title: 'Siempre sostenidos' },
  flat: { label: '♭', title: 'Siempre bemoles' },
};
const accMode = () => (ACCIDENTALS[state.settings.accidentals] ? state.settings.accidentals : 'auto');
const ctxFor = (lines, offset, pretty) => makeCtx(lines, offset, state.settings.notation, pretty, accMode());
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

function chordHtml(item, ctx) {
  if (!item.chord) return `<span class="chip raw"><span class="ch">${esc(item.text)}</span></span>`;
  const p = chordParts(item.chord, ctx);
  let html = `<span class="chip"><span class="ch" style="--h:${hue(p.root.pc)}">${esc(p.root.name + p.suffix)}</span>`;
  if (p.bass) html += `<span class="ch bass" style="--h:${hue(p.bass.pc)}"><span class="sl">/</span>${esc(p.bass.name)}</span>`;
  return html + '</span>';
}

const lyricLine = (text) => `<div class="ln lyr">${esc(text)}</div>`;

/** Acordes sobre la letra. Cada acorde va pegado a su sílaba y las líneas se parten por palabras. */
function pairLine(items, lyric, ctx) {
  const chordsOnly = lyric == null || !lyric.trim();
  const sorted = [...items].sort((a, b) => a.at - b.at);
  if (!sorted.length) return chordsOnly ? '' : lyricLine(lyric);
  let text = chordsOnly ? '' : lyric;
  const lastAt = sorted[sorted.length - 1].at;
  if (text.length < lastAt) text = text.padEnd(lastAt);

  const pieces = [];
  const pushText = (t, item) => {
    const words = t.match(/\S*\s*/g).filter(Boolean);
    if (!words.length) pieces.push({ item, text: '' });
    words.forEach((w, k) => pieces.push({ item: k === 0 ? item : null, text: w }));
  };
  if (sorted[0].at > 0) pushText(text.slice(0, sorted[0].at), null);
  sorted.forEach((it, j) => pushText(text.slice(it.at, j + 1 < sorted.length ? sorted[j + 1].at : text.length), it));

  let html = `<div class="ln pair${chordsOnly ? ' chords-only' : ''}">`;
  let prev = null;
  for (const p of pieces) {
    if (!prev || prev.text === '' || /\s$/.test(prev.text)) html += (prev ? '</span>' : '') + '<span class="w">';
    html += `<span class="p"><span class="c${p.item ? ' has' : ''}">${p.item ? chordHtml(p.item, ctx) : ''}</span><span class="l">${esc(p.text)}</span></span>`;
    prev = p;
  }
  return html + '</span></div>';
}

function renderLines(lines, ctx) {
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
      if (n && n.type === 'lyrics') {
        i++;
        if (!n.hidden) lyric = n.text;
      }
      if (l.hidden) { if (lyric != null) out += lyricLine(lyric); }
      else out += pairLine(l.items, lyric, ctx);
    } else if (l.hidden) continue;
    else if (l.type === 'lyrics') out += lyricLine(l.text);
    else if (l.type === 'blank') out += '<div class="ln blank"></div>';
  }
  return out;
}

/** ¿Está oculta la sección? Lo que diga el cancionero manda sobre lo que diga la canción. */
const sectionHidden = (g, overrides) => (overrides && g.key in overrides ? !!overrides[g.key] : g.hidden);

/**
 * view.overrides: secciones ocultas/visibles en el cancionero actual.
 * view.editing: muestra todas las secciones con un botón para ocultarlas en el cancionero.
 */
function renderSheet(lines, ctx, collapsed, view = {}) {
  const html = groupSections(lines)
    .map((g, gi) => {
      const hidden = sectionHidden(g, view.overrides);
      if (hidden && !view.editing) return '';
      const body = renderLines(g.lines, ctx);
      if (g.label == null) return `<div class="sec-body">${body}</div>`;
      const c = collapsed.has(gi);
      const vis = view.editing
        ? `<button class="icon-btn sm sec-vis" data-act="secvis" data-key="${esc(g.key)}" aria-pressed="${hidden}"
             aria-label="${hidden ? 'Mostrar' : 'Ocultar'} «${esc(g.label)}» en este cancionero">${hidden ? ICON.eyeOff : ICON.eye}</button>`
        : '';
      return `<section class="sec${c ? ' collapsed' : ''}${hidden ? ' sec-off' : ''}" data-sec="${gi}">
        <div class="sec-head"><button class="sec-h" data-act="sec" aria-expanded="${!c}"><span class="chev">${ICON.chevron}</span><span>${esc(g.label)}</span>${hidden ? '<span class="sec-badge">oculta</span>' : ''}</button>${vis}</div>
        <div class="sec-body">${body}</div></section>`;
    })
    .join('');
  return html.trim() ? html : '<p class="empty">Esta canción todavía no tiene contenido.<br>Pulsa el lápiz para editarla.</p>';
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
 * Diálogo de confirmación para acciones peligrosas. Devuelve una promesa con true/false.
 * El botón de cancelar es el que tiene el foco: un toque o Intro por error no borra nada.
 */
function confirmDialog({ title, message, confirmLabel = 'Eliminar', danger = true }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm';
    dlg.innerHTML = `
      <h2>${esc(title)}</h2>
      <div class="confirm-msg">${message}</div>
      <div class="confirm-actions">
        <button class="btn" data-r="0" autofocus>Cancelar</button>
        <button class="btn ${danger ? 'danger-fill' : 'primary'}" data-r="1">${esc(confirmLabel)}</button>
      </div>`;
    document.body.append(dlg);
    let result = false;
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) { result = b.dataset.r === '1'; dlg.close(); }
      else if (e.target === dlg) dlg.close(); // tocar fuera = cancelar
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
async function deleteSong(song) {
  const inBooks = state.books.filter((b) => b.entries.some((e) => e.songId === song.id));
  const ok = await confirmDialog({
    title: `¿Eliminar «${song.title}»?`,
    message: `<p>Se borrará la canción con su letra y sus acordes.</p>
      ${inBooks.length ? `<p>Está en ${plural(inBooks.length, 'cancionero', 'cancioneros')} (${inBooks.map((b) => `«${esc(b.name)}»`).join(', ')}) y se quitará de ${inBooks.length === 1 ? 'él' : 'ellos'}.</p>` : ''}
      ${syncNote()}<p><strong>No se puede deshacer.</strong></p>`,
    confirmLabel: 'Eliminar canción',
  });
  if (!ok) return false;
  state.songs = state.songs.filter((s) => s.id !== song.id);
  markDeleted(song.id);
  inBooks.forEach((b) => (b.entries = b.entries.filter((e) => e.songId !== song.id)));
  save(...inBooks);
  toast(`«${song.title}» eliminada`);
  return true;
}

/** Pide confirmación y elimina el cancionero (las canciones se quedan). Devuelve si se borró. */
async function deleteBook(book) {
  const n = bookSongs(book).length;
  const ok = await confirmDialog({
    title: `¿Eliminar el cancionero «${book.name}»?`,
    message: `<p>Se perderán su orden${n ? ` de ${plural(n, 'canción', 'canciones')}` : ''}, las secciones ocultas y los tonos propios de este cancionero.</p>
      <p>Las canciones <strong>no</strong> se borran: siguen en tu biblioteca.</p>
      ${syncNote()}<p><strong>No se puede deshacer.</strong></p>`,
    confirmLabel: 'Eliminar cancionero',
  });
  if (!ok) return false;
  state.books = state.books.filter((x) => x !== book);
  markDeleted(book.id);
  save();
  toast(`Cancionero «${book.name}» eliminado`);
  return true;
}

// ---------- Portada: canciones y cancioneros ----------

function showHome(tab) {
  document.title = 'ChordBook';
  const books = tab === 'books';
  app.innerHTML = `
    <header class="bar">
      <div class="brand">${ICON.note}<span>ChordBook</span></div>
      <span class="spacer"></span>
      ${notationBtn()}
      ${cloudBtn()}
      ${themeBtn()}
      <details class="menu">
        <summary class="icon-btn" aria-label="Más opciones">${ICON.more}</summary>
        <div class="menu-pop">
          <a href="#/sync">Copia en la nube</a>
          <button data-act="import">Importar canciones…</button>
          <button data-act="export">Exportar biblioteca</button>
        </div>
      </details>
    </header>
    <main class="library">
      <nav class="tabs home-tabs">
        <a href="#/" role="tab" aria-selected="${!books}">${ICON.note}<span>Canciones</span></a>
        <a href="#/books" role="tab" aria-selected="${books}">${ICON.book}<span>Cancioneros</span></a>
      </nav>
      <div class="list-tools">
        <label class="search">${ICON.search}<input type="search" id="q" placeholder="${books ? 'Buscar cancionero' : 'Buscar por título o artista'}" autocomplete="off"></label>
        <button class="btn manage-btn" data-act="manage" aria-pressed="false">Gestionar</button>
      </div>
      <ul class="songs" id="list"></ul>
    </main>
    ${books
      ? `<button class="fab" data-act="newbook">${ICON.plus}<span>Nuevo cancionero</span></button>`
      : `<a class="fab" href="#/new">${ICON.plus}<span>Nueva canción</span></a>`}
    <input type="file" id="file" accept=".json,.txt,.cho,.crd,.chopro,.chordpro,.pro,text/plain,application/json" multiple hidden>`;

  const q = $('#q');
  const list = $('#list');
  const file = $('#file');
  const menu = $('details.menu');
  let managing = false;
  // En modo «gestionar» cada elemento lleva su papelera y deja de abrirse al tocarlo.
  const withDelete = (html, id, label) =>
    managing
      ? html.replace('<li>', `<li class="manage-row" data-id="${esc(id)}">`).replace(/<\/li>$/, `<button class="icon-btn del-btn" data-act="del" aria-label="Eliminar ${esc(label)}">${ICON.trash}</button></li>`)
      : html;

  const draw = () => {
    const needle = norm(q.value.trim());
    list.classList.toggle('managing', managing);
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

  app.onclick = (e) => {
    if (menu.open && !e.target.closest('.menu')) menu.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'theme') toggleTheme();
    else if (act === 'notation') { toggleNotation(); draw(); }
    else if (act === 'export') { menu.open = false; exportLibrary(); }
    else if (act === 'import') { menu.open = false; file.click(); }
    else if (act === 'newbook') createBook((book) => go(`#/book/${encodeURIComponent(book.id)}`));
    else if (act === 'manage') {
      managing = !managing;
      b.setAttribute('aria-pressed', String(managing));
      b.textContent = managing ? 'Hecho' : 'Gestionar';
      draw();
    } else if (act === 'del') {
      const id = b.closest('.manage-row').dataset.id;
      const item = books ? findBook(id) : findSong(id);
      if (item) (books ? deleteBook(item) : deleteSong(item)).then((ok) => ok && draw());
    }
  };
  file.onchange = async () => {
    await importFiles([...file.files]);
    file.value = '';
    draw();
  };
}

function songItem(s, href, extra = '', offset = s.viewTranspose || 0) {
  const ctx = ctxFor(s.lines, offset, true);
  const key = ctx.hasKey ? `<span class="key-chip" style="--h:${hue(ctx.key.pc)}">${esc(keyLabel(ctx))}</span>` : '';
  return `<li><a class="item" href="${href}">
    <div class="song-meta"><div class="song-title">${esc(s.title)}</div>${s.artist || extra ? `<div class="song-artist">${esc(s.artist || '')}${extra}</div>` : ''}</div>
    ${key}</a></li>`;
}

function bookItem(b) {
  const n = bookSongs(b).length;
  return `<li><a class="item" href="#/book/${encodeURIComponent(b.id)}">
    <span class="book-icon">${ICON.book}</span>
    <div class="song-meta"><div class="song-title">${esc(b.name)}</div><div class="song-artist">${plural(n, 'canción', 'canciones')}</div></div>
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
      <button class="icon-btn" data-act="sort" aria-pressed="false" aria-label="Ordenar y quitar canciones">${ICON.sort}</button>
      <details class="menu">
        <summary class="icon-btn" aria-label="Más opciones">${ICON.more}</summary>
        <div class="menu-pop">
          <button data-act="rename">Renombrar cancionero</button>
          <button data-act="delbook" class="danger-text">Eliminar cancionero</button>
        </div>
      </details>
    </header>
    <main class="library">
      <p class="hint book-hint">Dentro de este cancionero, el tono que elijas y las secciones que ocultes (abre una canción y pulsa ${ICON.layers}) son solo suyos: no afectan a la canción ni a otros cancioneros.</p>
      <ol class="songs entries" id="list"></ol>
    </main>
    <button class="fab" data-act="add">${ICON.plus}<span>Añadir canciones</span></button>`;

  const list = $('#list');
  const menu = $('details.menu');
  const draw = () => {
    book.entries = book.entries.filter((e) => findSong(e.songId));
    $('#bname').textContent = book.name;
    $('#bcount').textContent = plural(book.entries.length, 'canción', 'canciones');
    list.classList.toggle('sorting', sorting);
    list.innerHTML = book.entries.length
      ? book.entries.map((e, i) => {
          const s = findSong(e.songId);
          const hidden = bookHiddenCount(e);
          let extra = hidden ? `<span class="badge">${plural(hidden, 'sección oculta', 'secciones ocultas')}</span>` : '';
          if (hasOwnTone(e)) extra += '<span class="badge">tono propio</span>';
          return songItem(s, `#/book/${encodeURIComponent(book.id)}/song/${encodeURIComponent(s.id)}`, extra, effectiveOffset(s, e))
            .replace('<li>', `<li class="entry" data-i="${i}"><span class="num">${i + 1}</span>`)
            .replace('</li>', `<span class="entry-actions">
                <button class="icon-btn sm" data-act="up" aria-label="Subir"${i === 0 ? ' disabled' : ''}>${ICON.up}</button>
                <button class="icon-btn sm" data-act="down" aria-label="Bajar"${i === book.entries.length - 1 ? ' disabled' : ''}>${ICON.down}</button>
                <button class="icon-btn sm" data-act="remove" aria-label="Quitar del cancionero">${ICON.close}</button>
              </span></li>`);
        }).join('')
      : '<li class="empty">Este cancionero está vacío.<br>Pulsa «Añadir canciones».</li>';
  };
  draw();
  refreshView = draw;

  app.onclick = (e) => {
    if (menu.open && !e.target.closest('.menu')) menu.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const i = Number(b.closest('.entry')?.dataset.i);
    switch (b.dataset.act) {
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
      case 'rename': {
        menu.open = false;
        const name = prompt('Nombre del cancionero', book.name)?.trim();
        if (name) { book.name = name; save(book); draw(); }
        break;
      }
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
          onClose: () => list.isConnected && draw(), // la vista puede haber cambiado ya
        });
        break;
    }
  };
}

function exportLibrary() {
  const blob = new Blob([JSON.stringify({ app: 'chordbook', version: 2, songs: state.songs, books: state.books }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `chordbook-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const LINE_TYPES = new Set(['chords', 'lyrics', 'section', 'blank']);
function sanitizeSong(s) {
  const now = Date.now();
  return {
    id: typeof s.id === 'string' && s.id ? s.id : uid(),
    title: String(s.title || 'Sin título'),
    artist: String(s.artist || ''),
    lines: s.lines.filter((l) => l && LINE_TYPES.has(l.type) && (l.type !== 'chords' || Array.isArray(l.items))),
    viewTranspose: Number(s.viewTranspose) || 0,
    createdAt: Number(s.createdAt) || now,
    updatedAt: Number(s.updatedAt) || now,
  };
}

function sanitizeBook(b) {
  return {
    id: typeof b.id === 'string' && b.id ? b.id : uid(),
    name: String(b.name || 'Cancionero'),
    entries: (Array.isArray(b.entries) ? b.entries : [])
      .filter((e) => e && typeof e.songId === 'string')
      .map((e) => ({
        songId: e.songId,
        sections: e.sections && typeof e.sections === 'object' ? { ...e.sections } : {},
        ...(Number.isFinite(e.transpose) ? { transpose: e.transpose } : {}),
      })),
    createdAt: Number(b.createdAt) || Date.now(),
  };
}

async function importFiles(files) {
  let count = 0;
  let bookCount = 0;
  for (const f of files) {
    const txt = await f.text();
    let data = null;
    if (/\.json$/i.test(f.name) || /^\s*[[{]\s*"/.test(txt)) {
      try { data = JSON.parse(txt); } catch { /* no es JSON: se trata como texto */ }
    }
    if (data) {
      const list = Array.isArray(data) ? data : data.songs;
      for (const s of Array.isArray(list) ? list : []) {
        if (!s || !Array.isArray(s.lines)) continue;
        const song = sanitizeSong(s);
        song.updatedAt = Date.now(); // lo importado a propósito prevalece sobre borrados anteriores
        const i = state.songs.findIndex((x) => x.id === song.id);
        if (i >= 0) state.songs[i] = song;
        else state.songs.push(song);
        count++;
      }
      for (const b of Array.isArray(data.books) ? data.books : []) {
        if (!b) continue;
        const book = sanitizeBook(b);
        book.updatedAt = Date.now();
        const i = state.books.findIndex((x) => x.id === book.id);
        if (i >= 0) state.books[i] = book;
        else state.books.push(book);
        bookCount++;
      }
    } else {
      const p = parse(txt);
      const now = Date.now();
      state.songs.push({
        id: uid(), title: p.meta.title || f.name.replace(/\.[^.]+$/, ''), artist: p.meta.artist || '',
        lines: p.lines, viewTranspose: 0, createdAt: now, updatedAt: now,
      });
      count++;
    }
  }
  save();
  const parts = [];
  if (count) parts.push(plural(count, 'canción importada', 'canciones importadas'));
  if (bookCount) parts.push(plural(bookCount, 'cancionero importado', 'cancioneros importados'));
  toast(parts.length ? parts.join(' y ') : 'No se encontró ninguna canción');
}

// ---------- Visor ----------

const songHref = (sid, bid) =>
  bid ? `#/book/${encodeURIComponent(bid)}/song/${encodeURIComponent(sid)}` : `#/song/${encodeURIComponent(sid)}`;

/** Muestra una canción. Con bookId, dentro de un cancionero: sus secciones ocultas y navegación. */
function showViewer(id, bookId) {
  const song = findSong(id);
  const book = bookId ? findBook(bookId) : null;
  const pos = book ? book.entries.findIndex((e) => e.songId === id) : -1;
  if (!song || (bookId && pos < 0)) return go(bookId && book ? `#/book/${encodeURIComponent(bookId)}` : '#/');
  const entry = book ? book.entries[pos] : null;
  if (entry) entry.sections ||= {};
  const collapsed = new Set();
  let editingSections = false;

  const backHref = book ? `#/book/${encodeURIComponent(book.id)}` : '#/';
  const editHref = `#/edit/${encodeURIComponent(song.id)}${book ? `/${encodeURIComponent(book.id)}` : ''}`;
  const sub = book ? `${esc(book.name)} · ${pos + 1}/${book.entries.length}` : esc(song.artist || '');
  const neighbour = (d) => {
    const e = book?.entries[pos + d];
    const s = e && findSong(e.songId);
    return s ? { s, href: songHref(s.id, book.id) } : null;
  };
  const prev = neighbour(-1);
  const next = neighbour(1);

  document.title = `${song.title} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="${backHref}" aria-label="${book ? 'Volver al cancionero' : 'Volver a la biblioteca'}">${ICON.back}</a>
      <div class="bar-title"><div class="t">${esc(song.title)}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>
      ${book
        ? `<button class="icon-btn" data-act="sections" aria-pressed="false" aria-label="Secciones visibles en este cancionero" title="Secciones de este cancionero">${ICON.layers}</button>`
        : `<button class="icon-btn" data-act="books" aria-label="Añadir a cancioneros" title="Añadir a cancioneros">${ICON.bookAdd}</button>`}
      <a class="icon-btn" href="${editHref}" aria-label="Editar canción">${ICON.edit}</a>
    </header>
    <div class="sections-bar" id="secbar" hidden>
      <span>Toca ${ICON.eye} para ocultar o mostrar secciones solo en «${esc(book?.name)}».</span>
      <button class="btn sm" data-act="sections">Hecho</button>
    </div>
    <main class="sheet" id="sheet"></main>
    <footer class="controls">
      ${prev ? `<a class="icon-btn nav-btn" href="${prev.href}" aria-label="Anterior: ${esc(prev.s.title)}">${ICON.back}</a>` : ''}
      <div class="stepper" role="group" aria-label="Transposición">
        <button class="icon-btn" data-act="tdown" aria-label="Bajar un semitono">${ICON.minus}</button>
        <button class="stepper-val" data-act="treset" title="Volver al tono original${book ? ' (en este cancionero)' : ''}"><span id="tkey"></span><small id="toff"></small></button>
        <button class="icon-btn" data-act="tup" aria-label="Subir un semitono">${ICON.plus}</button>
      </div>
      ${notationBtn()}
      ${accidentalsBtn()}
      <div class="stepper" role="group" aria-label="Tamaño de letra">
        <button class="icon-btn txt" data-act="fdown" aria-label="Letra más pequeña">A−</button>
        <button class="icon-btn txt" data-act="fup" aria-label="Letra más grande">A+</button>
      </div>
      ${themeBtn()}
      ${next ? `<a class="icon-btn nav-btn" href="${next.href}" aria-label="Siguiente: ${esc(next.s.title)}">${ICON.next}</a>` : ''}
    </footer>`;

  const sheet = $('#sheet');
  const draw = () => {
    const off = effectiveOffset(song, entry);
    const ctx = ctxFor(song.lines, off, true);
    sheet.style.setProperty('--fs', `${state.settings.fontSize}px`);
    sheet.innerHTML = renderSheet(song.lines, ctx, collapsed, { overrides: entry?.sections, editing: editingSections })
      + (next && !editingSections
        ? `<a class="next-card" href="${next.href}"><small>Siguiente</small><span>${esc(next.s.title)}</span>${ICON.next}</a>`
        : '');
    $('#tkey').textContent = ctx.hasKey ? keyLabel(ctx) : 'Tono';
    $('#toff').textContent = off > 0 ? `+${off}` : off < 0 ? `−${-off}` : 'original';
  };
  draw();
  refreshView = draw;
  requestWake();

  const transpose = (d) => {
    let v = effectiveOffset(song, entry) + d;
    if (Math.abs(v) >= 12) v = 0;
    setOffset(v);
  };
  // En un cancionero el tono se guarda en el cancionero; fuera, en la canción.
  const setOffset = (v) => {
    if (entry) entry.transpose = v;
    else song.viewTranspose = v;
    save(entry ? book : song);
    draw();
  };
  const font = (d) => {
    state.settings.fontSize = Math.min(40, Math.max(12, state.settings.fontSize + d));
    persistLocal();
    sheet.style.setProperty('--fs', `${state.settings.fontSize}px`);
  };

  app.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    switch (b.dataset.act) {
      case 'sec': {
        const sec = b.closest('.sec');
        const gi = Number(sec.dataset.sec);
        const isCollapsed = sec.classList.toggle('collapsed');
        if (isCollapsed) collapsed.add(gi); else collapsed.delete(gi);
        b.setAttribute('aria-expanded', String(!isCollapsed));
        break;
      }
      case 'sections': {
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
        save(book);
        draw();
        break;
      }
      case 'books': songBooksDialog(song); break;
      case 'tup': transpose(1); break;
      case 'tdown': transpose(-1); break;
      case 'treset': setOffset(0); break;
      case 'notation': toggleNotation(); draw(); break;
      case 'accidentals': cycleAccidentals(); draw(); break;
      case 'fup': font(2); break;
      case 'fdown': font(-2); break;
      case 'theme': toggleTheme(); break;
    }
  };
}

// ---------- Editor ----------

const TYPE_LABELS = { chords: 'Acordes', lyrics: 'Letra', section: 'Sección' };

function guessTitle(lines) {
  const l = lines.find((x) => x.type === 'lyrics' && x.text.trim());
  return l ? l.text.trim().slice(0, 40) : 'Sin título';
}

function showEditor(id, bookId) {
  const existing = id ? findSong(id) : null;
  if (id && !existing) return go('#/');
  const draft = existing
    ? structuredClone(existing)
    : { id: null, title: '', artist: '', lines: [], viewTranspose: 0 };
  const snapshot = JSON.stringify([draft.title, draft.artist, draft.lines]);
  const book = bookId ? findBook(bookId) : null;
  const backTo = existing ? songHref(existing.id, book?.id) : '#/';
  let textDirty = false;
  let lastRows = '';
  let liveTimer = 0;

  document.title = `${existing ? 'Editar' : 'Nueva canción'} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <button class="icon-btn" data-act="cancel" aria-label="Cancelar">${ICON.close}</button>
      <div class="bar-title"><div class="t">${existing ? 'Editar canción' : 'Nueva canción'}</div></div>
      <button class="btn primary" data-act="save">Guardar</button>
    </header>
    <main class="editor">
      <div class="fields">
        <input id="f-title" class="field" placeholder="Título" value="${esc(draft.title)}" autocomplete="off" aria-label="Título">
        <input id="f-artist" class="field" placeholder="Artista" value="${esc(draft.artist)}" autocomplete="off" aria-label="Artista">
      </div>
      <div class="ed-tools">
        <div class="stepper" role="group" aria-label="Transponer la canción">
          <button class="icon-btn" data-act="tdown" aria-label="Bajar un semitono">${ICON.minus}</button>
          <span class="stepper-val"><span id="ekey">—</span><small>tono</small></span>
          <button class="icon-btn" data-act="tup" aria-label="Subir un semitono">${ICON.plus}</button>
        </div>
        ${notationBtn()}
        ${accidentalsBtn()}
        <span class="spacer"></span>
        ${themeBtn()}
      </div>
      <div class="tabs" role="tablist">
        <button role="tab" data-act="tab" data-tab="text" aria-selected="true">Texto</button>
        <button role="tab" data-act="tab" data-tab="lines" aria-selected="false">Revisar líneas</button>
      </div>
      <div class="panes" data-tab="text">
        <section class="pane pane-text">
          <h3 class="pane-title">Texto</h3>
          <p class="hint">Pega la canción tal cual (acordes encima de la letra) o en formato ChordPro. Se detecta qué es letra y qué son acordes, y se reescribe al formato estándar al pegar o al salir del cuadro. Para una sección escribe su nombre en una línea: <code>[Estribillo]</code> o <code>Verso 1:</code>.</p>
          <textarea id="f-text" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"
            placeholder="[Estribillo]&#10;G         D&#10;Canta conmigo esta canción&#10;Em        C&#10;que nunca se acaba&#10;&#10;También vale: [G]Canta con[D]migo"></textarea>
          <div class="pane-actions"><button class="btn" data-act="convert">Convertir al formato estándar</button></div>
        </section>
        <section class="pane pane-lines">
          <h3 class="pane-title">Revisar líneas</h3>
          <p class="hint">Corrige el tipo de cualquier línea mal detectada, oculta lo que no quieras ver sin borrarlo e inserta secciones (se pueden plegar en el visor).</p>
          <div class="rows" id="rows"></div>
        </section>
      </div>
      ${existing ? `<div class="danger-zone"><button class="btn danger" data-act="delete">${ICON.trash}<span>Eliminar canción</span></button></div>` : ''}
    </main>`;

  const ta = $('#f-text');
  const rows = $('#rows');
  const titleIn = $('#f-title');
  const artistIn = $('#f-artist');
  const panes = $('.panes');

  const ctx = (pretty) => ctxFor(draft.lines, 0, pretty);
  const writeText = () => { ta.value = serialize(draft.lines, ctx(false)); textDirty = false; };
  const updateKey = () => { const c = ctx(true); $('#ekey').textContent = c.hasKey ? keyLabel(c) : '—'; };
  const refresh = () => { writeText(); renderRows(); updateKey(); };
  const applyMeta = (meta) => {
    if (meta.title && !titleIn.value.trim()) titleIn.value = meta.title;
    if (meta.artist && !artistIn.value.trim()) artistIn.value = meta.artist;
  };
  const syncFromText = () => {
    clearTimeout(liveTimer);
    if (!textDirty) return;
    const p = parse(ta.value);
    applyMeta(p.meta);
    draft.lines = p.lines;
    refresh();
  };

  function renderRows() {
    const c = ctx(true);
    let html;
    if (!draft.lines.length) {
      html = '<p class="empty">Todavía no hay líneas.<br>Escribe o pega la canción en «Texto».</p>';
    } else {
      let inHiddenSection = false;
      html = draft.lines.map((l, i) => {
        if (l.type === 'section') inHiddenSection = !!l.hidden;
        const prev = draft.lines[i - 1];
        const next = draft.lines[i + 1];
        const pairTop = l.type === 'chords' && next?.type === 'lyrics';
        const pairBot = l.type === 'lyrics' && prev?.type === 'chords';
        const cls = ['row', `t-${l.type}`, pairTop && 'pair-top', pairBot && 'pair-bot', l.hidden && 'is-hidden',
          inHiddenSection && l.type !== 'section' && 'in-hidden'].filter(Boolean).join(' ');
        let body;
        if (l.type === 'section') body = `<input class="sec-input" data-act="label" value="${esc(l.label)}" aria-label="Nombre de la sección">`;
        else if (l.type === 'chords') body = pairLine(l.items, null, c) || '<span class="muted">(sin acordes)</span>';
        else if (l.type === 'lyrics') body = lyricLine(l.text);
        else body = '<span class="muted small">Línea en blanco</span>';
        const select = l.type === 'blank' ? '' :
          `<select data-act="type" aria-label="Tipo de línea">${Object.entries(TYPE_LABELS)
            .map(([v, t]) => `<option value="${v}"${v === l.type ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
        const hideLabel = l.hidden ? 'Mostrar' : (l.type === 'section' ? 'Ocultar sección' : 'Ocultar');
        return `<div class="${cls}" data-i="${i}">
          <div class="row-head">${select}${pairTop ? '<span class="tag">sobre la letra ↓</span>' : ''}${l.hidden ? '<span class="tag">oculta</span>' : ''}
            <span class="spacer"></span>
            <button class="icon-btn sm" data-act="addsec" aria-label="Insertar sección encima" title="Insertar sección encima">${ICON.section}</button>
            <button class="icon-btn sm" data-act="hide" aria-pressed="${!!l.hidden}" aria-label="${hideLabel}" title="${hideLabel}">${l.hidden ? ICON.eyeOff : ICON.eye}</button>
            <button class="icon-btn sm" data-act="del" aria-label="Borrar línea" title="Borrar línea">${ICON.trash}</button>
          </div>
          <div class="row-body">${body}</div></div>`;
      }).join('');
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
    return JSON.stringify([titleIn.value, artistIn.value, draft.lines]) !== snapshot;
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
    const row = t.closest('.row');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (t.dataset.act === 'type') {
      draft.lines[i] = convertLineType(draft.lines[i], t.value, ctx(false));
      refresh();
    } else if (t.dataset.act === 'label') {
      draft.lines[i].label = t.value.trim() || 'Sección';
      writeText();
    }
  };

  app.onclick = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
    const row = b.closest('.row');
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
        go(songHref(draft.id, book?.id));
        break;
      }
      case 'delete':
        deleteSong(existing).then((ok) => ok && go(book ? `#/book/${encodeURIComponent(book.id)}` : '#/'));
        break;
      case 'tup':
      case 'tdown':
        syncFromText();
        draft.lines = transposeLines(draft.lines, b.dataset.act === 'tup' ? 1 : -1);
        refresh();
        break;
      case 'notation': syncFromText(); toggleNotation(); refresh(); break;
      case 'accidentals': syncFromText(); cycleAccidentals(); refresh(); break;
      case 'theme': toggleTheme(); break;
      case 'convert': textDirty = true; syncFromText(); toast('Convertido al formato estándar'); break;
      case 'tab': setTab(b.dataset.tab); break;
      case 'hide': draft.lines[i].hidden = !draft.lines[i].hidden; refresh(); break;
      case 'addsec':
        draft.lines.splice(i, 0, { type: 'section', label: 'Sección', hidden: false });
        refresh();
        rows.querySelector(`.row[data-i="${i}"] .sec-input`)?.select();
        break;
      case 'del': draft.lines.splice(i, 1); refresh(); break;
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

const PROVIDER_INFO = {
  firebase: 'Inicia sesión con la misma cuenta de Google que en FinanceApp. Sin configurar nada y sin caducar.',
  dropbox: 'Se guarda en una carpeta propia de la app. La conexión no caduca.',
  gdrive: 'Se guarda como ChordBook.json en tu Drive. Google pide reconectar cada cierto tiempo.',
};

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
              : `<button class="btn primary" data-act="syncnow"${s.state === 'syncing' ? ' disabled' : ''}>${ICON.sync}<span>Sincronizar ahora</span></button>`}
            <button class="btn" data-act="disconnect">Desconectar</button>
          </div>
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
            : id === 'firebase' ? 'No disponible: no se encontró la configuración de FinanceApp.'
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
  // Firebase se prepara antes del toque (config de FinanceApp + SDK) para que el popup no se bloquee.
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
        run(() => cloud.connect(id), id === 'dropbox' ? null : `Conectado a ${providers[id].name}`);
        break;
      }
      case 'reconnect': run(() => cloud.reconnect(), 'Reconectado'); break;
      case 'syncnow': run(() => cloud.syncNow(), 'Sincronizado'); break;
      case 'disconnect':
        confirmDialog({
          title: `¿Desconectar ${cloud.provider.name}?`,
          message: '<p>Dejará de sincronizarse. Tus canciones se quedan en este dispositivo y en la nube.</p>',
          confirmLabel: 'Desconectar',
          danger: false,
        }).then((ok) => ok && run(() => cloud.disconnect(), 'Desconectado'));
        break;
    }
  };
}

// ---------- Rutas ----------

function route() {
  releaseWake();
  document.querySelectorAll('dialog.picker, dialog.confirm').forEach((d) => d.close()); // cerrar = cancelar
  app.onclick = app.onchange = null;
  refreshView = null;
  viewCleanup?.();
  viewCleanup = null;
  const [view, id, sub, sid] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (view === 'song' && id) showViewer(id);
  else if (view === 'book' && id && sub === 'song' && sid) showViewer(sid, id);
  else if (view === 'book' && id) showBook(id);
  else if (view === 'edit' && id) showEditor(id, sub);
  else if (view === 'new') showEditor(null);
  else if (view === 'sync') showSync();
  else showHome(view === 'books' ? 'books' : 'songs');
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
applyTheme();
// Si volvemos de autorizar Dropbox, hay que completar la conexión antes de pintar.
try {
  await cloud.init();
} catch (e) {
  setTimeout(() => toast(e.message || String(e)), 0);
}
route();
