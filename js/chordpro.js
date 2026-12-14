// Conversión entre texto (plano o ChordPro) y el modelo de líneas de la canción.
//
// Modelo: una lista de líneas, cada una con `hidden` y un `type`:
//   { type: 'chords',  items: [{ at, chord } | { at, text }] }  // `at` = columna sobre la letra
//   { type: 'lyrics',  text }
//   { type: 'section', label, pause? }   pause: segundos de instrumental (el teleprompter espera)
//   { type: 'blank' }
// Una línea de acordes seguida de una de letra forman pareja (los acordes van sobre esa letra).
//
// Formato estándar (ChordPro): los acordes van entre corchetes dentro de la letra,
// `[G]Hola mun[D]do`. Extensiones propias, compatibles con lectores ChordPro:
//   {start_of_section: Nombre}           inicio de sección
//   {start_of_section: Solo (0:20)}      sección instrumental: el teleprompter se para 20 s
//   {start_of_hidden} … {end_of_hidden}  líneas ocultas
//   {lyric: texto}                       fuerza que una línea sea letra

import { parseChord, itemText } from './music.js';

const TAB = '    ';

const SECTION_WORD =
  '(?:intro(?:ducci[oó]n)?|verso|estrofa|estribillo|coro|pre-?coro|pre-?estribillo|precoro|puente|' +
  'interludio|instrumental|solo|outro|final|coda|riff|refr[aá]n|chorus|pre-?chorus|verse|bridge|interlude|ending|tag)';
const SECTION_RE = new RegExp(
  `^${SECTION_WORD}(?:\\s*(?:\\d+|[ivx]+|x\\s?\\d+|\\(\\s*x?\\s?\\d+\\s*\\)|#\\d+))*$`,
  'i',
);
const NEUTRAL_RE = /^(?:\|+|\|:|:\||\/+|-+|–|—|\.+|%|x\s?\d+|\d+\s?x|\(x?\d+\)|n\.?c\.?|\*+)$/i;
const DIRECTIVE_RE = /^\{\s*([A-Za-z_]+)\s*(?::\s*(.*?)|\s+(.*?))?\s*\}$/;
const BRACKET_RE = /\[[^\]]*\]/;

const DEFAULT_LABELS = {
  chorus: 'Estribillo', verse: 'Verso', bridge: 'Puente', tab: 'Tablatura', grid: 'Rejilla',
};
const SHORT_SECTIONS = { soc: 'chorus', sov: 'verse', sob: 'bridge', sot: 'tab', sog: 'grid' };
const COMMENT_DIRECTIVES = new Set(['c', 'comment', 'ci', 'comment_italic', 'cb', 'comment_box', 'highlight']);

const PAUSE_RE = /\s*\(\s*(\d{1,2}:\d{2}|\d{1,3}\s*(?:s|seg|"))\s*\)$/i;

/**
 * Separa la pausa de instrumental del nombre de una sección: «Solo (0:20)» → { label: 'Solo', pause: 20 }.
 * Vale «(m:ss)», «(20s)» o «(20 seg)»; sin pausa, pause = 0.
 */
export function splitPause(label) {
  const m = PAUSE_RE.exec(label);
  if (!m) return { label: label.trim(), pause: 0 };
  const sec = parseDuration(m[1].replace(/\s+/g, '').replace(/"$/, 's'));
  return sec > 0 ? { label: label.slice(0, m.index).trim() || 'Instrumental', pause: Math.min(sec, 900) } : { label: label.trim(), pause: 0 };
}

/** Nombre de una sección tal como se escribe (con su pausa, si la tiene). */
export const sectionText = (l) => `${l.label}${l.pause > 0 ? ` (${formatDuration(l.pause)})` : ''}`;

/** Si la línea es un encabezado de sección en texto plano, devuelve su nombre. */
export function sectionHeading(line) {
  const t = line.trim();
  if (!t) return null;
  const br = /^\[([^\]]+)\]:?$/.exec(t);
  if (br) {
    const inner = br[1].trim();
    return parseChord(inner) ? null : inner;
  }
  const s = t.replace(/:$/, '').replace(/^\((.*)\)$/, '$1').trim();
  const { label, pause } = splitPause(s);
  return SECTION_RE.test(label) ? (pause ? s : label) : null;
}

/** Separa una línea en elementos con su columna; cuenta acordes y palabras que no lo son. */
export function tokenizeChordLine(line) {
  const items = [];
  let chords = 0;
  let other = 0;
  const re = /\|+|[^\s|]+/g;
  let m;
  while ((m = re.exec(line))) {
    const tok = m[0];
    const paren = /^\((.+)\)$/.exec(tok);
    const chord = parseChord(tok) || (paren && parseChord(paren[1]));
    if (chord) { items.push({ at: m.index, chord, src: tok }); chords++; }
    else {
      items.push({ at: m.index, text: tok });
      if (!NEUTRAL_RE.test(tok)) other++;
    }
  }
  return { items, chords, other };
}

export function isChordLine(line) {
  const r = tokenizeChordLine(line);
  return r.chords > 0 && r.other === 0;
}

function parseInline(raw) {
  let text = '';
  let last = 0;
  const items = [];
  const re = /\[([^\]]*)\]/g;
  let m;
  while ((m = re.exec(raw))) {
    text += raw.slice(last, m.index);
    last = re.lastIndex;
    const name = m[1].trim();
    if (!name) continue;
    const chord = parseChord(name);
    items.push(chord ? { at: text.length, chord, src: name } : { at: text.length, text: name });
  }
  text += raw.slice(last);
  return { items, text };
}

const leading = (s) => s.length - s.trimStart().length;

function tidy(lines) {
  const out = [];
  for (const l of lines) {
    if (l.type === 'blank' && (!out.length || out[out.length - 1].type === 'blank')) continue;
    out.push(l);
  }
  while (out.length && out[out.length - 1].type === 'blank') out.pop();

  // Quita la sangría común de cada pareja acordes/letra sin romper la alineación.
  for (let i = 0; i < out.length; i++) {
    const l = out[i];
    if (l.type === 'chords') {
      const n = out[i + 1] && out[i + 1].type === 'lyrics' ? out[i + 1] : null;
      let indent = Math.min(...l.items.map((it) => it.at));
      if (n) indent = Math.min(indent, leading(n.text));
      if (indent > 0 && Number.isFinite(indent)) {
        l.items = l.items.map((it) => ({ ...it, at: it.at - indent }));
        if (n) n.text = n.text.slice(indent);
      }
      if (n) { n.text = n.text.trimEnd(); i++; }
    } else if (l.type === 'lyrics') {
      l.text = l.text.trim();
    }
  }
  return out;
}

/** Texto plano o ChordPro → { lines, meta: { title?, artist? } }. Detecta el tipo de cada línea. */
/**
 * Limpia el texto pegado: quita caracteres invisibles (espacio de ancho cero, BOM, guion
 * blando, marcas de dirección…) que traen las webs, WhatsApp o Word y que impiden reconocer
 * los acordes, y convierte los espacios especiales (no separable, estrecho…) en espacios
 * normales para no descuadrar las columnas.
 */
export function cleanText(input) {
  return String(input)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
}

export function parse(input) {
  const meta = {};
  const lines = [];
  let hidden = false;
  const push = (l) => lines.push({ ...l, hidden });
  const section = (text) => {
    const { label, pause } = splitPause(text);
    push({ type: 'section', label: label || 'Sección', ...(pause ? { pause } : {}) });
  };

  for (let raw of cleanText(input).split('\n')) {
    raw = raw.replace(/\t/g, TAB).trimEnd();
    const t = raw.trim();
    if (!t) { push({ type: 'blank' }); continue; }

    const dir = DIRECTIVE_RE.exec(t);
    if (dir) {
      const name = dir[1].toLowerCase();
      let value = (dir[2] ?? dir[3] ?? '').trim();
      const attr = /label\s*=\s*"([^"]*)"/.exec(value);
      if (attr) value = attr[1];
      const env = SHORT_SECTIONS[name] || (name.startsWith('start_of_') ? name.slice(9) : null);
      if (name === 'title' || name === 't') meta.title = value;
      else if (['artist', 'subtitle', 'st', 'su'].includes(name)) meta.artist ??= value;
      else if (name === 'duration') { const d = parseDuration(value); if (d > 0) meta.duration = d; }
      else if (name === 'start_of_hidden') hidden = true;
      else if (name === 'end_of_hidden') hidden = false;
      else if (name === 'lyric') push({ type: 'lyrics', text: value });
      else if (COMMENT_DIRECTIVES.has(name)) { if (value) section(value); }
      else if (env && env !== 'hidden') {
        const label = value || DEFAULT_LABELS[env] || env.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
        section(label);
      }
      continue; // Otras directivas (key, tempo, end_of_*…) se ignoran.
    }
    if (t.startsWith('#')) continue; // Comentario ChordPro.

    const heading = sectionHeading(t);
    if (heading) { section(heading); continue; }

    // "[Intro] G D Em C" (Cifra Club, Ultimate Guitar…) → sección + línea de acordes
    const blab = /^\s*\[([^\]]{1,30})\]:?\s+(\S.*)$/.exec(raw);
    if (blab && !parseChord(blab[1].trim()) && isChordLine(blab[2])) {
      section(blab[1].trim());
      push({ type: 'chords', items: tokenizeChordLine(blab[2]).items });
      continue;
    }

    if (BRACKET_RE.test(raw)) {
      const { items, text } = parseInline(raw);
      if (items.length) push({ type: 'chords', items });
      if (text.trim()) push({ type: 'lyrics', text: text.trimEnd() });
      continue;
    }

    // "Intro: G D Em C" → sección + línea de acordes
    const lab = /^(\s*)([^:]{1,30}):(\s+)(.+)$/.exec(raw);
    if (lab && SECTION_RE.test(lab[2].trim()) && isChordLine(lab[4])) {
      section(lab[2].trim());
      push({ type: 'chords', items: tokenizeChordLine(lab[4]).items });
      continue;
    }

    const tk = tokenizeChordLine(raw);
    if (tk.chords > 0 && tk.other === 0) push({ type: 'chords', items: tk.items });
    else push({ type: 'lyrics', text: raw });
  }
  return { lines: tidy(lines), meta };
}

function needsLyricEscape(text) {
  return !!sectionHeading(text) || isChordLine(text) || /^\s*[{#]/.test(text) || BRACKET_RE.test(text);
}

function inline(items, text, ctx) {
  text = text.replace(/\[/g, '(').replace(/\]/g, ')');
  const sorted = [...items].sort((a, b) => a.at - b.at);
  const lastAt = sorted.length ? sorted[sorted.length - 1].at : 0;
  if (text.length < lastAt) text = text.padEnd(lastAt);
  let out = '';
  let last = 0;
  for (const it of sorted) {
    out += text.slice(last, it.at) + '[' + itemText(it, ctx) + ']';
    last = it.at;
  }
  return (out + text.slice(last)).trimEnd();
}

/** Modelo → texto en formato estándar (ChordPro). */
export function serialize(lines, ctx) {
  const out = [];
  let hidden = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!!l.hidden !== hidden) {
      hidden = !!l.hidden;
      out.push(hidden ? '{start_of_hidden}' : '{end_of_hidden}');
    }
    if (l.type === 'blank') out.push('');
    else if (l.type === 'section') out.push(`{start_of_section: ${sectionText(l)}}`);
    else if (l.type === 'lyrics') out.push(needsLyricEscape(l.text) ? `{lyric: ${l.text}}` : l.text);
    else if (l.type === 'chords') {
      const n = lines[i + 1];
      if (n && n.type === 'lyrics' && !!n.hidden === hidden && n.text.trim()) {
        out.push(inline(l.items, n.text, ctx));
        i++;
      } else {
        out.push(inline(l.items, '', ctx));
      }
    }
  }
  if (hidden) out.push('{end_of_hidden}');
  return out.join('\n');
}

/** Acordes colocados en sus columnas, como texto plano. Con `original`, tal como se escribieron. */
export function chordsToText(items, ctx, original = false) {
  let s = '';
  for (const it of [...items].sort((a, b) => a.at - b.at)) {
    const col = s.length ? Math.max(it.at, s.length + 1) : it.at;
    s = s.padEnd(col) + (original && it.src ? it.src : itemText(it, ctx));
  }
  return s;
}

function lineText(l, ctx) {
  if (l.type === 'chords') return chordsToText(l.items, ctx, true);
  if (l.type === 'lyrics') return l.text;
  if (l.type === 'section') return sectionText(l);
  return '';
}

/** Cambia el tipo de una línea cuando la detección automática se ha equivocado. */
export function convertLineType(l, type, ctx) {
  if (l.type === type) return l;
  const text = lineText(l, ctx);
  const hidden = !!l.hidden;
  if (type === 'lyrics') return { type, hidden, text };
  if (type === 'section') {
    const { label, pause } = splitPause(text.trim().replace(/^\[(.*)\]$/, '$1').replace(/:$/, '').trim());
    return { type, hidden, label: label || 'Sección', ...(pause ? { pause } : {}) };
  }
  if (type === 'chords') return { type, hidden, items: tokenizeChordLine(text).items };
  return { type: 'blank', hidden };
}

/**
 * Agrupa las líneas por secciones: [{ label|null, key|null, hidden, lines }].
 * `key` identifica la sección aunque se edite la canción: nombre + número de aparición
 * ("estribillo#2" es el segundo estribillo). Los cancioneros la usan para ocultar secciones.
 */
export function groupSections(lines) {
  const groups = [{ label: null, key: null, hidden: false, pause: 0, lines: [] }];
  const seen = {};
  for (const l of lines) {
    if (l.type === 'section') {
      const base = l.label.trim().toLowerCase();
      seen[base] = (seen[base] || 0) + 1;
      groups.push({ label: l.label, key: `${base}#${seen[base]}`, hidden: !!l.hidden, pause: l.pause > 0 ? l.pause : 0, lines: [] });
    } else groups[groups.length - 1].lines.push(l);
  }
  return groups.filter((g, i) => i > 0 || g.lines.length);
}

// ---------- Duración ----------

/** "3:45", "3'45", "3m45s", "225" (segundos si > 20, si no minutos), "4" → segundos. null si vacío, NaN si no se entiende. */
export function parseDuration(input) {
  const s = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  let m = /^(\d{1,3})[:'.,m](\d{1,2})(?:s|")?$/.exec(s);
  if (m) return Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  m = /^(\d{1,4})(min|m|s|seg)?$/.exec(s);
  if (!m) return NaN;
  const n = Number(m[1]);
  if (m[2] === 's' || m[2] === 'seg') return n;
  if (m[2]) return n * 60;
  return n > 20 ? n : n * 60;
}

/** Segundos → "3:05". */
export function formatDuration(sec) {
  const t = Math.max(0, Math.round(sec));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** Segundos → "48 min" o "1 h 05 min" (para totales). */
export function formatLong(sec) {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;

/**
 * Duración aproximada en segundos a partir de las líneas (solo las que se le pasan):
 * cada verso cantado ≈ 1,5 s + 0,5 s por palabra, y cada línea de acordes sin letra
 * debajo (intro, puentes instrumentales…) ≈ 2,5 s por acorde, como un compás.
 */
export function estimateDuration(lines) {
  let t = 0;
  lines.forEach((l, i) => {
    if (l.type === 'lyrics') {
      const words = (l.text.match(WORD_RE) || []).length;
      if (words) t += 1.5 + 0.5 * words;
    } else if (l.type === 'chords') {
      const next = lines[i + 1];
      if (next?.type === 'lyrics' && next.text.trim()) return;
      const chords = l.items.filter((it) => it.chord).length;
      t += 2.5 * Math.max(chords, 1);
    }
  });
  return t ? Math.max(30, Math.round(t / 5) * 5) : 0;
}
