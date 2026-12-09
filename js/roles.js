// Grupos, integrantes y roles: qué ve cada uno en una canción.
//
// Grupo: { id, name, members: [{ id, name, roles: ['guitar', 'v1', …] }], createdAt, updatedAt }
// Un bolo puede llevar `groupId`. Cada canción guarda en qué secciones canta cada voz:
//   song.voices = { [claveSección]: ['v1', 'v2'] }   (claves de groupSections; '_' = antes de la 1.ª sección)

/**
 * Roles disponibles. kind: 'chords' ve los acordes, 'bass' solo la nota del bajo,
 * 'plain' solo letra y estructura, 'voice' letra con sus secciones marcadas.
 */
export const ROLES = [
  { id: 'guitar', name: 'Guitarra', kind: 'chords' },
  { id: 'keys', name: 'Teclado', kind: 'chords' },
  { id: 'bass', name: 'Bajo', kind: 'bass' },
  { id: 'drums', name: 'Batería', kind: 'plain' },
  { id: 'v1', name: 'Voz 1', kind: 'voice' },
  { id: 'v2', name: 'Voz 2', kind: 'voice' },
  { id: 'v3', name: 'Voz 3', kind: 'voice' },
  { id: 'v4', name: 'Voz 4', kind: 'voice' },
];
export const VOICES = ROLES.filter((r) => r.kind === 'voice');
const BY_ID = new Map(ROLES.map((r) => [r.id, r]));
export const roleById = (id) => BY_ID.get(id) || null;
export const roleNames = (ids = []) => ids.map((id) => roleById(id)?.name).filter(Boolean).join(', ');

/** Clave de sección para song.voices (la parte sin título del principio no tiene clave propia). */
export const voiceKey = (g) => g.key ?? '_';

/**
 * Cómo se ve una canción con estos roles: { chords: 'full' | 'bass' | 'none', voices: [ids] }.
 * Sin roles se ve todo. Un instrumento de acordes manda sobre el bajo, y este sobre «sin acordes»:
 * quien toca y canta ve sus acordes y además su letra marcada.
 */
export function viewFor(roleIds = []) {
  const roles = roleIds.map(roleById).filter(Boolean);
  const voices = roles.filter((r) => r.kind === 'voice').map((r) => r.id);
  if (!roles.length) return { chords: 'full', voices };
  const has = (k) => roles.some((r) => r.kind === k);
  return { chords: has('chords') ? 'full' : has('bass') ? 'bass' : 'none', voices };
}

/** Voces que cantan una sección de la canción (en el orden de VOICES). */
export function sectionVoices(song, key) {
  const v = song?.voices?.[key];
  return Array.isArray(v) ? VOICES.map((r) => r.id).filter((id) => v.includes(id)) : [];
}

/** Activa o quita una voz en una sección. Devuelve el nuevo song.voices (sin entradas vacías). */
export function toggleVoice(voices = {}, key, voice) {
  const out = { ...voices };
  const cur = new Set(out[key] || []);
  if (cur.has(voice)) cur.delete(voice); else cur.add(voice);
  if (cur.size) out[key] = VOICES.map((r) => r.id).filter((id) => cur.has(id));
  else delete out[key];
  return out;
}

/** Limpia lo que venga de una copia o de la nube. */
export function sanitizeVoices(v) {
  if (!v || typeof v !== 'object') return {};
  const ok = new Set(VOICES.map((r) => r.id));
  const out = {};
  for (const [k, ids] of Object.entries(v)) {
    const clean = Array.isArray(ids) ? [...new Set(ids.filter((id) => ok.has(id)))] : [];
    if (clean.length) out[k] = clean;
  }
  return out;
}

export function sanitizeMembers(list) {
  return (Array.isArray(list) ? list : [])
    .filter((m) => m && typeof m === 'object')
    .map((m) => ({
      id: typeof m.id === 'string' && m.id ? m.id : Math.random().toString(36).slice(2),
      name: String(m.name || 'Integrante'),
      roles: [...new Set((Array.isArray(m.roles) ? m.roles : []).filter((id) => BY_ID.has(id)))],
    }));
}
