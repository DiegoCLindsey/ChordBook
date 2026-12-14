// Grupos, roles y voces: qué ve cada integrante en una canción.
//
// Canción: { …, voices?: { count?, main, marks } }    las voces de la canción (Voz 1…N), una sola vez
//   main: número de la voz principal (la melodía) o null; marks: { [claveLínea]: [{ a, b, v }] }:
//   trozos de letra [a, b) que canta la voz v (número). count: cuántas voces tiene (si se añadieron
//   sin marcar todavía). claveLínea = «n|texto»: el texto de la línea de letra y cuántas veces
//   apareció antes (n), para que las marcas sobrevivan a añadir o quitar otras líneas.
// Grupo: { id, name,
//   roles: [{ id, name, kind }],                     instrumentos y voces del grupo (configurables)
//   members: [{ id, name, roles: [idRol, …], voice? }],  voice: su voz habitual (número)
//   voiceMap?: { [songId]: { [n]: [idIntegrante, …] } } }  quién canta cada Voz n en esa canción
// Cancionero: { …, groupId?, mainSinger?, voiceMap? }  mainSinger: quien canta la principal por defecto
// Bolo: { …, groupId?, voiceMap? }
// Quién canta la Voz n de una canción: lo que diga el bolo; si no, el cancionero (su mapeo o, para la
// principal, mainSinger); si no, el grupo; si no, los integrantes cuya voz habitual es n.

/** Qué hace cada tipo de rol con la canción. */
export const KINDS = {
  chords: 'Acordes',
  bass: 'Notas del bajo',
  plain: 'Solo letra',
  voice: 'Voz',
};
/** Colores de subrayador (índices de --c0…--c7 en el CSS; los de realce, --r0…--r7). */
export const PALETTE = ['Amarillo', 'Verde', 'Rosa', 'Azul', 'Naranja', 'Lila', 'Rojo', 'Turquesa'];

/** Roles de un grupo nuevo. */
export const defaultRoles = () => [
  { id: 'guitar', name: 'Guitarra', kind: 'chords' },
  { id: 'bass', name: 'Bajo', kind: 'bass' },
  { id: 'drums', name: 'Batería', kind: 'plain' },
  { id: 'voice', name: 'Voz', kind: 'voice' },
];
// Grupos de la versión anterior, sin roles propios: los que había para todos.
const LEGACY = [
  { id: 'guitar', name: 'Guitarra', kind: 'chords' },
  { id: 'keys', name: 'Teclado', kind: 'chords' },
  { id: 'bass', name: 'Bajo', kind: 'bass' },
  { id: 'drums', name: 'Batería', kind: 'plain' },
  { id: 'v1', name: 'Voz 1', kind: 'voice', color: 0 },
  { id: 'v2', name: 'Voz 2', kind: 'voice', color: 1 },
  { id: 'v3', name: 'Voz 3', kind: 'voice', color: 2 },
  { id: 'v4', name: 'Voz 4', kind: 'voice', color: 3 },
];

export const groupRoles = (g) => (Array.isArray(g?.roles) ? g.roles : LEGACY);
export const groupVoices = (g) => groupRoles(g).filter((r) => r.kind === 'voice');
export const roleOf = (g, id) => groupRoles(g).find((r) => r.id === id) || null;
export const roleNames = (g, ids = []) => ids.map((id) => roleOf(g, id)?.name).filter(Boolean).join(', ');

/** Primer color de subrayador que no use ya otra voz del grupo. */
export function nextColor(roles) {
  const used = new Set(roles.filter((r) => r.kind === 'voice').map((r) => r.color));
  for (let i = 0; i < PALETTE.length; i++) if (!used.has(i)) return i;
  return roles.filter((r) => r.kind === 'voice').length % PALETTE.length;
}

/**
 * Cómo se ve la canción con estos roles (objetos de groupRoles): { chords, voices }.
 * chords: 'full' | 'bass' | 'none'. Sin roles se ve todo. Un instrumento de acordes manda sobre
 * el bajo y este sobre «solo letra»: quien toca y canta ve sus acordes y su letra subrayada.
 */
export function viewFor(roles = []) {
  const voices = roles.filter((r) => r.kind === 'voice').map((r) => r.id);
  if (!roles.length) return { chords: 'full', voices };
  const has = (k) => roles.some((r) => r.kind === k);
  return { chords: has('chords') ? 'full' : has('bass') ? 'bass' : 'none', voices };
}

/** Vistas sueltas, fuera de un bolo con grupo. */
export const GENERIC = [
  { id: 'chords', name: 'Acordes', kind: 'chords' },
  { id: 'bass', name: 'Notas del bajo', kind: 'bass' },
  { id: 'plain', name: 'Solo letra', kind: 'plain' },
];

// ---------- Voces de una canción ----------

/** Clave de cada línea de letra de la canción: Map(línea → «n|texto»). */
export function lineKeys(lines) {
  const seen = new Map();
  const keys = new Map();
  for (const l of lines) {
    if (l.type !== 'lyrics') continue;
    const n = seen.get(l.text) || 0;
    seen.set(l.text, n + 1);
    keys.set(l, `${n}|${l.text}`);
  }
  return keys;
}

const MAX_VOICES = 8;

/** Las voces de una canción, siempre completas: { count, main, marks }. */
export function songVoices(song) {
  const v = song?.voices || {};
  const marks = v.marks || {};
  let count = Number.isInteger(v.count) ? v.count : 0;
  if (Number.isInteger(v.main)) count = Math.max(count, v.main);
  for (const rs of Object.values(marks)) for (const r of rs) count = Math.max(count, r.v);
  return { count: Math.min(count, MAX_VOICES), main: Number.isInteger(v.main) ? v.main : null, marks };
}
export const voiceName = (n) => `Voz ${n}`;
// Colores elegidos para cada voz en este dispositivo ({ [n]: índice de PALETTE }).
let chosen = {};
export const setVoiceColors = (map) => { chosen = map && typeof map === 'object' ? map : {}; };
/** Color por defecto de la Voz n (Voz 1 amarillo, Voz 2 verde…). */
export const defaultVoiceColor = (n) => (Math.max(1, n) - 1) % PALETTE.length;
/** Color de subrayador de la Voz n (índice de --c0…--c7): el elegido o el de por defecto. */
export const voiceColor = (n) => {
  const c = chosen[n];
  return Number.isInteger(c) && c >= 0 && c < PALETTE.length ? c : defaultVoiceColor(n);
};

const LAYERS = ['gig', 'book', 'main', 'group', 'member'];
export const LAYER_NAMES = { gig: 'el bolo', book: 'el cancionero', main: 'la principal del cancionero', group: 'el grupo', member: 'su voz habitual' };

/**
 * Quién canta cada voz de la canción en un sitio { group, book, gig }:
 * Map(n → { ids: [idIntegrante], from: 'gig' | 'book' | 'main' | 'group' | 'member' | null }).
 */
export function singersFor(song, place = {}) {
  const { group, book, gig } = place;
  const { count, main } = songVoices(song);
  const members = group?.members || [];
  const ok = new Set(members.map((m) => m.id));
  const bookOk = !!(book && group && book.groupId === group.id);
  const at = (x, n) => {
    const ids = x?.voiceMap?.[song.id]?.[n];
    return Array.isArray(ids) ? ids : null;
  };
  const out = new Map();
  for (let n = 1; n <= count; n++) {
    let ids = null;
    let from = null;
    if ((ids = at(gig, n))) from = 'gig';
    else if (bookOk && (ids = at(book, n))) from = 'book';
    else if (bookOk && n === main && ok.has(book.mainSinger)) { ids = [book.mainSinger]; from = 'main'; }
    else if ((ids = at(group, n))) from = 'group';
    else {
      ids = members.filter((m) => m.voice === n).map((m) => m.id);
      from = ids.length ? 'member' : null;
    }
    out.set(n, { ids: ids.filter((id) => ok.has(id)), from });
  }
  return out;
}

/** Voces que canta un integrante en la canción (Set de números). */
export function voicesOf(song, place, memberId) {
  const mine = new Set();
  if (!memberId) return mine;
  for (const [n, { ids }] of singersFor(song, place)) if (ids.includes(memberId)) mine.add(n);
  return mine;
}

/** Pone (ids) o quita (null: vuelve a heredar) quién canta la Voz n de la canción en x (grupo, cancionero o bolo). */
export function setSingers(x, songId, n, ids) {
  const map = { ...x.voiceMap };
  const song = { ...map[songId] };
  if (ids) song[n] = [...ids];
  else delete song[n];
  if (Object.keys(song).length) map[songId] = song;
  else delete map[songId];
  if (Object.keys(map).length) x.voiceMap = map;
  else delete x.voiceMap;
}

export const rangesFor = (cfg, key) => cfg?.marks?.[key] || [];

/**
 * Pinta (on) o borra el trozo [a, b) de la línea para la voz v, como un subrayador:
 * los trozos de la misma voz separados solo por espacios se unen, y no se subrayan
 * espacios en los extremos. Devuelve un reparto nuevo (no cambia el dado).
 */
export function paint(cfg, key, text, a, b, v, on) {
  const mask = new Array(text.length).fill(false);
  const others = [];
  for (const r of rangesFor(cfg, key)) {
    if (r.v !== v) { others.push(r); continue; }
    for (let i = Math.max(0, r.a); i < Math.min(text.length, r.b); i++) mask[i] = true;
  }
  for (let i = Math.max(0, a); i < Math.min(text.length, b); i++) mask[i] = on;
  // Une los trozos separados solo por espacios.
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    if (!mask[i]) continue;
    if (last >= 0 && i > last + 1 && /^\s+$/.test(text.slice(last + 1, i))) for (let j = last + 1; j < i; j++) mask[j] = true;
    last = i;
  }
  const mine = [];
  for (let i = 0; i < text.length; ) {
    if (!mask[i]) { i++; continue; }
    let j = i;
    while (j < text.length && mask[j]) j++;
    let s = i;
    let e = j;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (e > s) mine.push({ a: s, b: e, v });
    i = j;
  }
  const list = [...others, ...mine].sort((x, y) => x.a - y.a || (x.v < y.v ? -1 : 1));
  const marks = { ...cfg.marks };
  if (list.length) marks[key] = list;
  else delete marks[key];
  return { ...cfg, marks };
}

/** ¿Tiene la voz v algo marcado (o es la principal)? */
export const voiceHasPart = (cfg, v) => cfg.main === v || Object.values(cfg.marks || {}).some((rs) => rs.some((r) => r.v === v));

// ---------- Aspecto de cada instrumento: emoji y color ----------

/** Por el nombre: [patrón, emoji, tono (0-360)]. El bajo va antes que la guitarra («guitarra baja»…). */
const LOOKS = [
  [/bajo|bass|contrabajo/, '🎸', 255],
  [/guitar|requinto|eléctrica|electrica|acústica|acustica/, '🎸', 70],
  [/bater|drum|percu|caj[oó]n|timbal|conga|bong/, '🥁', 25],
  [/tecl|key|piano|sinte|synth|[oó]rgano/, '🎹', 175],
  [/sax/, '🎷', 95],
  [/trompet|trombón|trombon|tuba|metal|vient/, '🎺', 50],
  [/viol[ií]n|viola|chelo|cello/, '🎻', 15],
  [/ukel|banjo|mandol|bandurr|laúd|laud/, '🪕', 120],
  [/acorde[oó]n/, '🪗', 330],
  [/flaut/, '🪈', 200],
  [/voz|voice|coro|cant|vocal/, '🎤', 300],
];
const KIND_LOOK = { voice: ['🎤', 300], bass: ['🎸', 255], chords: ['🎸', 70], plain: ['🥁', 25] };
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Emoji y tono de color de un instrumento o voz: el emoji elegido o, si no, uno según su nombre o tipo. */
export function roleLook(r) {
  const n = fold(r?.name);
  const hit = LOOKS.find(([re]) => re.test(n) || re.test(fold(r?.id)));
  const [emoji, hue] = hit ? [hit[1], hit[2]] : KIND_LOOK[r?.kind] || KIND_LOOK.chords;
  return { emoji: r?.emoji || emoji, hue };
}
/** Emojis para elegir en un instrumento. */
export const EMOJIS = ['🎸', '🥁', '🎹', '🎤', '🎷', '🎺', '🎻', '🪕', '🪗', '🪈', '🪇', '🎵', '🎶', '🎧', '🔊', '⭐'];
/**
 * Instrumento principal de un integrante: el primero que no es voz; si solo canta o no tiene
 * nada, «Voz». → { role | null, name, emoji, hue }
 */
export function mainLook(group, member) {
  const rs = (member?.roles || []).map((id) => roleOf(group, id)).filter(Boolean);
  const r = rs.find((x) => x.kind !== 'voice') || rs[0] || null;
  // Una voz se llama como sea en el grupo (a veces, como quien canta), pero en la tarjeta dice «Voz».
  if (r) return { role: r, name: r.kind === 'voice' ? 'Voz' : r.name, ...roleLook(r) };
  return { role: null, name: 'Voz', ...roleLook({ kind: 'voice' }) };
}

// ---------- Limpieza de lo importado o de la nube ----------

const str = (x, d) => (typeof x === 'string' && x ? x : d);

export function sanitizeRoles(list) {
  if (!Array.isArray(list)) return undefined; // grupo antiguo: usa los de siempre
  const seen = new Set();
  return list
    .filter((r) => r && typeof r === 'object' && typeof r.id === 'string' && r.id && !seen.has(r.id) && seen.add(r.id))
    .map((r) => {
      const kind = KINDS[r.kind] ? r.kind : 'chords';
      const emoji = typeof r.emoji === 'string' ? r.emoji.trim().slice(0, 16) : '';
      return { id: r.id, name: str(r.name, 'Rol'), kind, ...(kind === 'voice' ? { color: Number.isInteger(r.color) && r.color >= 0 && r.color < PALETTE.length ? r.color : 0 } : {}), ...(emoji ? { emoji } : {}) };
    });
}

export function sanitizeMembers(list, roles) {
  const ok = new Set(roles.map((r) => r.id));
  return (Array.isArray(list) ? list : [])
    .filter((m) => m && typeof m === 'object')
    .map((m) => ({
      id: str(m.id, Math.random().toString(36).slice(2)),
      name: String(m.name || 'Integrante'),
      roles: [...new Set((Array.isArray(m.roles) ? m.roles : []).filter((id) => ok.has(id)))],
      ...(isVoice(m.voice) ? { voice: m.voice } : {}),
      // Grupos online: el correo de su cuenta y sus permisos en el grupo.
      ...(typeof m.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email.trim()) ? { email: m.email.trim().toLowerCase() } : {}),
      ...(m.admin === true ? { admin: true } : {}),
      ...(m.edit === true ? { edit: true } : {}),
    }));
}

const isVoice = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_VOICES;

/** Voces de una canción, limpias (o undefined si no tiene). */
export function sanitizeSongVoices(v) {
  if (!v || typeof v !== 'object') return undefined;
  const marks = {};
  for (const [k, rs] of Object.entries(v.marks && typeof v.marks === 'object' ? v.marks : {})) {
    const clean = (Array.isArray(rs) ? rs : [])
      .filter((r) => r && Number.isInteger(r.a) && Number.isInteger(r.b) && r.b > r.a && r.a >= 0 && isVoice(r.v))
      .map((r) => ({ a: r.a, b: r.b, v: r.v }));
    if (clean.length) marks[k] = clean;
  }
  const out = { main: isVoice(v.main) ? v.main : null, marks };
  if (isVoice(v.count)) out.count = v.count;
  return out.main || out.count || Object.keys(marks).length ? out : undefined;
}

/** { songId: { n: [idIntegrante] } } limpio (o undefined si queda vacío). */
export function sanitizeVoiceMap(map) {
  if (!map || typeof map !== 'object') return undefined;
  const out = {};
  for (const [id, slots] of Object.entries(map)) {
    if (!slots || typeof slots !== 'object') continue;
    const clean = {};
    for (const [n, ids] of Object.entries(slots)) {
      if (isVoice(Number(n)) && Array.isArray(ids)) clean[n] = [...new Set(ids.filter((x) => typeof x === 'string' && x))];
    }
    if (Object.keys(clean).length) out[id] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}

// ---------- Datos de la versión anterior ----------
// Antes el subrayado iba por grupo/cancionero/bolo con las voces del grupo (rol «Voz 1», «Voz 2»…)
// en `voices`, y el cancionero tenía `mainVoice` (un rol). Ahora el subrayado es de la canción (Voz n,
// según el orden de las voces del grupo) y cada integrante tiene su voz habitual.

const legacyCfg = (cfg) => !!cfg && typeof cfg === 'object'
  && (typeof cfg.main === 'string' || Object.values(cfg.marks || {}).some((rs) => Array.isArray(rs) && rs.some((r) => typeof r?.v === 'string')));

/** Pasa lo de la versión anterior al modelo nuevo. Cambia lib; devuelve el Set de lo cambiado. */
export function migrateVoices(lib) {
  const changed = new Set();
  const songs = new Map((lib.songs || []).map((s) => [s.id, s]));
  const groups = new Map((lib.groups || []).map((g) => [g.id, g]));
  const slotIn = (g) => {
    const ids = groupVoices(g).map((r) => r.id);
    return (id) => ids.indexOf(id) + 1 || null;
  };
  const toSong = (songId, cfg, slot) => {
    const song = songs.get(songId);
    if (!song || song.voices || !legacyCfg(cfg)) return;
    const marks = {};
    for (const [k, rs] of Object.entries(cfg.marks || {})) {
      const list = (Array.isArray(rs) ? rs : []).map((r) => ({ a: r.a, b: r.b, v: slot(r.v) })).filter((r) => r.v && Number.isInteger(r.a) && r.b > r.a);
      if (list.length) marks[k] = list;
    }
    const main = typeof cfg.main === 'string' ? slot(cfg.main) : null;
    if (!main && !Object.keys(marks).length) return;
    song.voices = { main, marks };
    changed.add(song);
  };
  for (const g of groups.values()) {
    if (g.voiceModel === 2) continue;
    const slot = slotIn(g);
    for (const m of g.members || []) {
      const n = (m.roles || []).map(slot).find(Boolean);
      if (m.voice == null && n) m.voice = n;
    }
    for (const [sid, cfg] of Object.entries(g.voices && typeof g.voices === 'object' ? g.voices : {})) toSong(sid, cfg, slot);
    delete g.voices;
    g.voiceModel = 2;
    changed.add(g);
  }
  for (const x of [...(lib.books || []), ...(lib.gigs || [])]) {
    const g = groups.get(x.groupId);
    if (x.voices) {
      if (g) for (const [sid, cfg] of Object.entries(x.voices)) toSong(sid, cfg, slotIn(g));
      delete x.voices;
      changed.add(x);
    }
    if (x.mainVoice) {
      const m = g?.members?.find((mm) => mm.roles?.includes(x.mainVoice));
      if (m && !x.mainSinger) x.mainSinger = m.id;
      delete x.mainVoice;
      changed.add(x);
    }
  }
  return changed;
}
