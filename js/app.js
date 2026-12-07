import { makeCtx, chordParts, hue, transposeLines, keyLabel } from './music.js';
import { parse, serialize, convertLineType, groupSections } from './chordpro.js';
import { load, persist, uid } from './store.js';
import { ICON } from './icons.js';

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
  state.songs = [{ id: uid(), title: p.meta.title, artist: p.meta.artist, lines: p.lines, viewTranspose: 0, createdAt: now, updatedAt: now }];
  save();
}

function save() {
  if (!persist(state)) toast('No se pudo guardar: el almacenamiento del navegador está lleno');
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
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#111113' : '#f7f6f2');
  document.querySelectorAll('[data-act=theme]').forEach((b) => {
    b.innerHTML = dark ? ICON.sun : ICON.moon;
    b.setAttribute('aria-label', dark ? 'Cambiar a modo día' : 'Cambiar a modo noche');
  });
}
darkQuery.addEventListener?.('change', applyTheme);

function toggleTheme() {
  state.settings.theme = isDark() ? 'light' : 'dark';
  save();
  applyTheme();
}

const notationLabel = () => (state.settings.notation === 'latin' ? 'Do Re Mi' : 'C D E');
function toggleNotation() {
  state.settings.notation = state.settings.notation === 'latin' ? 'american' : 'latin';
  save();
  document.querySelectorAll('[data-act=notation]').forEach((b) => (b.textContent = notationLabel()));
}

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
  if (!item.chord) return `<span class="ch raw">${esc(item.text)}</span>`;
  const p = chordParts(item.chord, ctx);
  let html = `<span class="ch" style="--h:${hue(p.root.pc)}">${esc(p.root.name + p.suffix)}</span>`;
  if (p.bass) html += `<span class="sl">/</span><span class="ch" style="--h:${hue(p.bass.pc)}">${esc(p.bass.name)}</span>`;
  return html;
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

function renderSheet(lines, ctx, collapsed) {
  const html = groupSections(lines)
    .map((g, gi) => {
      if (g.hidden) return '';
      const body = renderLines(g.lines, ctx);
      if (g.label == null) return `<div class="sec-body">${body}</div>`;
      const c = collapsed.has(gi);
      return `<section class="sec${c ? ' collapsed' : ''}" data-sec="${gi}">
        <button class="sec-h" data-act="sec" aria-expanded="${!c}"><span class="chev">${ICON.chevron}</span><span>${esc(g.label)}</span></button>
        <div class="sec-body">${body}</div></section>`;
    })
    .join('');
  return html.trim() ? html : '<p class="empty">Esta canción todavía no tiene contenido.<br>Pulsa el lápiz para editarla.</p>';
}

// ---------- Biblioteca ----------

function showLibrary() {
  document.title = 'ChordBook';
  app.innerHTML = `
    <header class="bar">
      <div class="brand">${ICON.note}<span>ChordBook</span></div>
      <span class="spacer"></span>
      ${notationBtn()}
      ${themeBtn()}
      <details class="menu">
        <summary class="icon-btn" aria-label="Más opciones">${ICON.more}</summary>
        <div class="menu-pop">
          <button data-act="import">Importar canciones…</button>
          <button data-act="export">Exportar biblioteca</button>
        </div>
      </details>
    </header>
    <main class="library">
      <label class="search">${ICON.search}<input type="search" id="q" placeholder="Buscar por título o artista" autocomplete="off"></label>
      <ul class="songs" id="songs"></ul>
    </main>
    <a class="fab" href="#/new">${ICON.plus}<span>Nueva canción</span></a>
    <input type="file" id="file" accept=".json,.txt,.cho,.crd,.chopro,.chordpro,.pro,text/plain,application/json" multiple hidden>`;

  const q = $('#q');
  const list = $('#songs');
  const file = $('#file');
  const menu = $('details.menu');

  const draw = () => {
    const needle = norm(q.value.trim());
    const songs = state.songs
      .filter((s) => !needle || norm(`${s.title} ${s.artist || ''}`).includes(needle))
      .sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }));
    list.innerHTML = songs.length
      ? songs.map(songItem).join('')
      : `<li class="empty">${state.songs.length ? 'No hay resultados.' : 'Tu libro está vacío.<br>Pulsa «Nueva canción» para empezar.'}</li>`;
  };
  q.oninput = draw;
  draw();

  app.onclick = (e) => {
    if (menu.open && !e.target.closest('.menu')) menu.open = false;
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'theme') toggleTheme();
    else if (act === 'notation') { toggleNotation(); draw(); }
    else if (act === 'export') { menu.open = false; exportLibrary(); }
    else if (act === 'import') { menu.open = false; file.click(); }
  };
  file.onchange = async () => {
    await importFiles([...file.files]);
    file.value = '';
    draw();
  };
}

function songItem(s) {
  const ctx = makeCtx(s.lines, s.viewTranspose || 0, state.settings.notation, true);
  const key = ctx.hasKey ? `<span class="key-chip" style="--h:${hue(ctx.key.pc)}">${esc(keyLabel(ctx))}</span>` : '';
  return `<li><a href="#/song/${encodeURIComponent(s.id)}">
    <div class="song-meta"><div class="song-title">${esc(s.title)}</div>${s.artist ? `<div class="song-artist">${esc(s.artist)}</div>` : ''}</div>
    ${key}</a></li>`;
}

function exportLibrary() {
  const blob = new Blob([JSON.stringify({ app: 'chordbook', version: 1, songs: state.songs }, null, 2)], { type: 'application/json' });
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

async function importFiles(files) {
  let count = 0;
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
        const i = state.songs.findIndex((x) => x.id === song.id);
        if (i >= 0) state.songs[i] = song;
        else state.songs.push(song);
        count++;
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
  toast(count ? `${count} ${count === 1 ? 'canción importada' : 'canciones importadas'}` : 'No se encontró ninguna canción');
}

// ---------- Visor ----------

function showViewer(id) {
  const song = findSong(id);
  if (!song) return go('#/');
  const collapsed = new Set();
  document.title = `${song.title} · ChordBook`;
  app.innerHTML = `
    <header class="bar">
      <a class="icon-btn" href="#/" aria-label="Volver a la biblioteca">${ICON.back}</a>
      <div class="bar-title"><div class="t">${esc(song.title)}</div>${song.artist ? `<div class="s">${esc(song.artist)}</div>` : ''}</div>
      <a class="icon-btn" href="#/edit/${encodeURIComponent(song.id)}" aria-label="Editar canción">${ICON.edit}</a>
    </header>
    <main class="sheet" id="sheet"></main>
    <footer class="controls">
      <div class="stepper" role="group" aria-label="Transposición">
        <button class="icon-btn" data-act="tdown" aria-label="Bajar un semitono">${ICON.minus}</button>
        <button class="stepper-val" data-act="treset" title="Volver al tono original"><span id="tkey"></span><small id="toff"></small></button>
        <button class="icon-btn" data-act="tup" aria-label="Subir un semitono">${ICON.plus}</button>
      </div>
      ${notationBtn()}
      <div class="stepper" role="group" aria-label="Tamaño de letra">
        <button class="icon-btn txt" data-act="fdown" aria-label="Letra más pequeña">A−</button>
        <button class="icon-btn txt" data-act="fup" aria-label="Letra más grande">A+</button>
      </div>
      ${themeBtn()}
    </footer>`;

  const sheet = $('#sheet');
  const draw = () => {
    const off = song.viewTranspose || 0;
    const ctx = makeCtx(song.lines, off, state.settings.notation, true);
    sheet.style.setProperty('--fs', `${state.settings.fontSize}px`);
    sheet.innerHTML = renderSheet(song.lines, ctx, collapsed);
    $('#tkey').textContent = ctx.hasKey ? keyLabel(ctx) : 'Tono';
    $('#toff').textContent = off > 0 ? `+${off}` : off < 0 ? `−${-off}` : 'original';
  };
  draw();
  requestWake();

  const transpose = (d) => {
    let v = (song.viewTranspose || 0) + d;
    if (Math.abs(v) >= 12) v = 0;
    song.viewTranspose = v;
    save();
    draw();
  };
  const font = (d) => {
    state.settings.fontSize = Math.min(40, Math.max(12, state.settings.fontSize + d));
    save();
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
      case 'tup': transpose(1); break;
      case 'tdown': transpose(-1); break;
      case 'treset': song.viewTranspose = 0; save(); draw(); break;
      case 'notation': toggleNotation(); draw(); break;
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

function showEditor(id) {
  const existing = id ? findSong(id) : null;
  if (id && !existing) return go('#/');
  const draft = existing
    ? structuredClone(existing)
    : { id: null, title: '', artist: '', lines: [], viewTranspose: 0 };
  const snapshot = JSON.stringify([draft.title, draft.artist, draft.lines]);
  const backTo = existing ? `#/song/${encodeURIComponent(existing.id)}` : '#/';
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

  const ctx = (pretty) => makeCtx(draft.lines, 0, state.settings.notation, pretty);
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
    ta.setRangeText(serialize(p.lines, makeCtx(p.lines, 0, state.settings.notation, false)), ta.selectionStart, ta.selectionEnd, 'end');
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
        if (!hasChanges() || confirm('¿Descartar los cambios?')) go(backTo);
        break;
      case 'save': {
        syncFromText();
        draft.title = titleIn.value.trim() || guessTitle(draft.lines);
        draft.artist = artistIn.value.trim();
        draft.updatedAt = Date.now();
        if (!draft.id) {
          draft.id = uid();
          draft.createdAt = draft.updatedAt;
          state.songs.push(draft);
        } else {
          state.songs[state.songs.findIndex((s) => s.id === draft.id)] = draft;
        }
        save();
        go(`#/song/${encodeURIComponent(draft.id)}`);
        break;
      }
      case 'delete':
        if (confirm(`¿Eliminar «${existing.title}»? No se puede deshacer.`)) {
          state.songs = state.songs.filter((s) => s.id !== existing.id);
          save();
          go('#/');
        }
        break;
      case 'tup':
      case 'tdown':
        syncFromText();
        draft.lines = transposeLines(draft.lines, b.dataset.act === 'tup' ? 1 : -1);
        refresh();
        break;
      case 'notation': syncFromText(); toggleNotation(); refresh(); break;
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

// ---------- Rutas ----------

function route() {
  releaseWake();
  app.onclick = app.onchange = null;
  const [view, id] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (view === 'song' && id) showViewer(id);
  else if (view === 'edit' && id) showEditor(id);
  else if (view === 'new') showEditor(null);
  else showLibrary();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
applyTheme();
route();
