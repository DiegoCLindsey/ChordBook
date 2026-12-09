// Grupos, roles y voces: qué ve cada integrante en una canción.
//
// Grupo: { id, name,
//   roles: [{ id, name, kind, color? }],            instrumentos y voces del grupo (configurables)
//   members: [{ id, name, roles: [idRol, …] }],
//   voices: { [songId]: Voces } }                    reparto de voces del grupo para cada canción
// Bolo: { …, groupId, voices: { [songId]: Voces } }  ajuste solo para ese bolo (sustituye al del grupo)
//
// Voces = { main: idVoz | null, marks: { [claveLínea]: [{ a, b, v }] } }
//   main: la voz principal (la ve toda subrayada); marks: trozos de letra [a, b) que canta la voz v.
//   claveLínea = «n|texto»: el texto de la línea de letra y cuántas veces apareció antes (n),
//   para que las marcas sobrevivan a añadir o quitar otras líneas.

/** Qué hace cada tipo de rol con la canción. */
export const KINDS = {
  chords: 'Acordes',
  bass: 'Notas del bajo',
  plain: 'Solo letra',
  voice: 'Voz',
};
/** Colores de subrayador (índices de --c0…--c5 en el CSS). */
export const PALETTE = ['Amarillo', 'Verde', 'Rosa', 'Azul', 'Naranja', 'Lila'];

/** Roles de un grupo nuevo. */
export const defaultRoles = () => [
  { id: 'guitar', name: 'Guitarra', kind: 'chords' },
  { id: 'bass', name: 'Bajo', kind: 'bass' },
  { id: 'drums', name: 'Batería', kind: 'plain' },
  { id: 'v1', name: 'Voz 1', kind: 'voice', color: 0 },
  { id: 'v2', name: 'Voz 2', kind: 'voice', color: 1 },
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

export const emptyVoices = () => ({ main: null, marks: {} });

/** Voz principal «ninguna» puesta a propósito (no hereda la del cancionero). */
export const NO_MAIN = '-';

/**
 * Reparto de voces que vale para la canción en un sitio { group, book, gig }:
 * el del bolo si lo tiene; si no, el del cancionero (si es del mismo grupo); si no, el del grupo.
 * La voz principal sale del reparto; si no dice nada, la del cancionero por defecto.
 * → { cfg (el guardado, para editar), eff (con la principal efectiva), scope: 'gig' | 'book' | 'group' | null,
 *     def (principal por defecto del cancionero, o null) }
 */
export function voicesFor(song, place = {}) {
  const { group, book, gig } = place;
  const bookOk = !!(book && group && book.groupId === group.id);
  let cfg = null;
  let scope = null;
  if (gig?.voices?.[song.id]) { cfg = gig.voices[song.id]; scope = 'gig'; }
  else if (bookOk && book.voices?.[song.id]) { cfg = book.voices[song.id]; scope = 'book'; }
  else if (group?.voices?.[song.id]) { cfg = group.voices[song.id]; scope = 'group'; }
  cfg ||= emptyVoices();
  const def = bookOk && book.mainVoice && groupRoles(group).some((r) => r.id === book.mainVoice) ? book.mainVoice : null;
  const main = cfg.main === NO_MAIN ? null : cfg.main || def;
  return { cfg, eff: { ...cfg, main }, scope, def };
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

export const isEmptyVoices = (cfg) => !cfg.main && !Object.keys(cfg.marks || {}).length;

/** Quita de un reparto las voces que ya no existen. */
export function dropVoice(cfg, v) {
  const marks = {};
  for (const [k, rs] of Object.entries(cfg.marks || {})) {
    const keep = rs.filter((r) => r.v !== v);
    if (keep.length) marks[k] = keep;
  }
  return { main: cfg.main === v ? null : cfg.main, marks };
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
      return { id: r.id, name: str(r.name, 'Rol'), kind, ...(kind === 'voice' ? { color: Number.isInteger(r.color) && r.color >= 0 && r.color < PALETTE.length ? r.color : 0 } : {}) };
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
    }));
}

export function sanitizeVoices(cfg) {
  const out = emptyVoices();
  if (!cfg || typeof cfg !== 'object') return out;
  if (typeof cfg.main === 'string' && cfg.main) out.main = cfg.main;
  for (const [k, rs] of Object.entries(cfg.marks && typeof cfg.marks === 'object' ? cfg.marks : {})) {
    const clean = (Array.isArray(rs) ? rs : [])
      .filter((r) => r && Number.isInteger(r.a) && Number.isInteger(r.b) && r.b > r.a && r.a >= 0 && typeof r.v === 'string')
      .map((r) => ({ a: r.a, b: r.b, v: r.v }));
    if (clean.length) out.marks[k] = clean;
  }
  return out;
}

/** { songId: Voces } limpio. En un bolo se guardan también los vacíos (quitan las voces del grupo). */
export function sanitizeVoiceMap(map, keepEmpty = false) {
  const out = {};
  if (!map || typeof map !== 'object') return out;
  for (const [id, cfg] of Object.entries(map)) {
    const c = sanitizeVoices(cfg);
    if (keepEmpty || !isEmptyVoices(c)) out[id] = c;
  }
  return out;
}
