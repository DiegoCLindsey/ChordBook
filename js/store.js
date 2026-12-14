// Persistencia en el dispositivo (IndexedDB, ver kv.js).

import * as kv from './kv.js';

const KEY = kv.LIBRARY_KEY;
const DEFAULT_SETTINGS = { notation: 'american', accidentals: 'auto', theme: 'auto', fontSize: 20 };

export function load() {
  let data = null;
  try { data = JSON.parse(kv.get(KEY)); } catch { /* datos corruptos: empezamos de cero */ }
  if (!data || typeof data !== 'object') data = {};
  return {
    songs: Array.isArray(data.songs) ? data.songs : null,
    // Cancioneros: { id, name, createdAt, entries: [{ songId, sections: { [claveSección]: oculta }, transpose? }] }
    books: Array.isArray(data.books) ? data.books : [],
    // Bolos: { id, name, date: 'AAAA-MM-DD' | '', place, items: [{ type: 'book', bookId, tones?: { songId: semitonos } } |
    //          { type: 'song', songId, sections, transpose? }], groupId? }
    gigs: Array.isArray(data.gigs) ? data.gigs : [],
    // Grupos: { id, name, members: [{ id, name, roles }] } (ver roles.js). Los bolos llevan groupId.
    groups: Array.isArray(data.groups) ? data.groups : [],
    // Ensayos de los grupos online (ver calendar.js): solo viven en la nube, aquí la copia.
    rehearsals: Array.isArray(data.rehearsals) ? data.rehearsals : [],
    // Borrados recientes { id: cuándo }, para que la sincronización no los resucite.
    deleted: data.deleted && typeof data.deleted === 'object' ? data.deleted : {},
    // El reproductor (lista, canción, por dónde va): va con la copia de la nube para seguir en
    // otro dispositivo (ver playerOf en sync.js).
    player: data.player && typeof data.player === 'object' ? data.player : null,
    settings: { ...DEFAULT_SETTINGS, ...data.settings },
  };
}

/** Guarda la biblioteca. Los fallos de escritura llegan por kv.onError. */
export function persist(state) {
  kv.set(KEY, JSON.stringify(state)).catch(() => {});
  // Copia mínima del tema para pintarlo antes de cargar (index.html); si no cabe, da igual.
  try { localStorage.setItem(kv.THEME_KEY, state.settings?.theme || 'auto'); } catch { /* sin sitio */ }
}

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
