// Persistencia en el navegador (localStorage).

const KEY = 'chordbook.v1';
const DEFAULT_SETTINGS = { notation: 'american', accidentals: 'auto', theme: 'auto', fontSize: 20 };

export function load() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch { /* datos corruptos: empezamos de cero */ }
  if (!data || typeof data !== 'object') data = {};
  return {
    songs: Array.isArray(data.songs) ? data.songs : null,
    // Cancioneros: { id, name, createdAt, entries: [{ songId, sections: { [claveSección]: oculta }, transpose? }] }
    books: Array.isArray(data.books) ? data.books : [],
    // Bolos: { id, name, date: 'AAAA-MM-DD' | '', place, items: [{ type: 'book', bookId } |
    //          { type: 'song', songId, sections, transpose? }] }
    gigs: Array.isArray(data.gigs) ? data.gigs : [],
    // Borrados recientes { id: cuándo }, para que la sincronización no los resucite.
    deleted: data.deleted && typeof data.deleted === 'object' ? data.deleted : {},
    settings: { ...DEFAULT_SETTINGS, ...data.settings },
  };
}

export function persist(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
