// Sincronización con la nube: fusión de bibliotecas y motor de sincronización.
//
// La copia remota es un único fichero JSON con canciones, cancioneros, bolos y borrados.
// En vez de preguntar «¿te quedas con la local o con la de la nube?», se fusiona:
// cada canción y cada cancionero se queda con su versión más reciente (`updatedAt`),
// y los borrados se recuerdan (`deleted: { id: cuándo }`) para que no resuciten.
// Así el móvil y la tablet pueden editar cosas distintas sin pisarse.
//
// Los conflictos se detectan por la revisión remota (no por relojes): si al subir
// la nube ya no está en la revisión que se descargó, se vuelve a descargar y fusionar.

export const SYNC_FORMAT = 3;
const TOMBSTONE_DAYS = 180;

const stamp = (x) => Number(x?.updatedAt) || 0;

/** Colecciones de la biblioteca. Cada elemento tiene `id` y `updatedAt`. */
export const COLLECTIONS = ['songs', 'books', 'gigs'];

export function libraryOf(state) {
  const lib = { deleted: state.deleted || {} };
  for (const c of COLLECTIONS) lib[c] = state[c] || [];
  return lib;
}

export function serializeLibrary(lib) {
  return JSON.stringify({ app: 'chordbook', version: SYNC_FORMAT, savedAt: Date.now(), ...libraryOf(lib) });
}

export function parseLibrary(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || typeof data !== 'object') throw new Error('La copia de la nube no es válida.');
  const lib = { deleted: data.deleted && typeof data.deleted === 'object' ? data.deleted : {} };
  for (const c of COLLECTIONS) lib[c] = Array.isArray(data[c]) ? data[c] : [];
  return lib;
}

/** Fusiona dos bibliotecas. En empate gana `local`. */
export function mergeLibraries(local, remote, now = Date.now()) {
  const deleted = { ...remote.deleted };
  for (const [id, t] of Object.entries(local.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, Number(t) || 0);
  const cutoff = now - TOMBSTONE_DAYS * 864e5;
  for (const id of Object.keys(deleted)) if (deleted[id] < cutoff) delete deleted[id];

  const merge = (mine = [], theirs = []) => {
    const byId = new Map();
    for (const it of theirs) byId.set(it.id, it);
    for (const it of mine) {
      const other = byId.get(it.id);
      byId.set(it.id, other && stamp(other) > stamp(it) ? other : it);
    }
    return [...byId.values()].filter((it) => !(deleted[it.id] >= stamp(it)));
  };
  const out = { deleted };
  for (const c of COLLECTIONS) out[c] = merge(local[c], remote[c]);
  return out;
}

const canonical = (lib) =>
  JSON.stringify({
    ...Object.fromEntries(COLLECTIONS.map((c) => [c, [...(lib[c] || [])].sort((a, b) => (a.id < b.id ? -1 : 1))])),
    deleted: Object.fromEntries(Object.entries(lib.deleted).sort()),
  });
export const sameLibrary = (a, b) => canonical(a) === canonical(b);

export class ConflictError extends Error {
  constructor() { super('La copia de la nube ha cambiado mientras se subía.'); this.conflict = true; }
}
export class AuthError extends Error {
  constructor(msg = 'Hay que volver a conectar la cuenta.') { super(msg); this.auth = true; }
}

/**
 * Motor de sincronización.
 *   provider: { download() → { text, rev } | null, upload(text, baseRev) → rev }
 *   read(): biblioteca local · apply(lib): sustituye la local por la fusionada
 *   meta: { rev, dirty, lastSync } persistido con saveMeta(meta)
 *   onStatus({ state: 'idle'|'syncing'|'error'|'auth', message, lastSync })
 */
export class SyncEngine {
  constructor({ provider, read, apply, meta, saveMeta, onStatus, firstSyncFilter }) {
    Object.assign(this, { provider, read, apply, saveMeta, onStatus, firstSyncFilter });
    this.meta = { rev: null, dirty: true, lastSync: 0, ...meta };
    this.changes = 0;
    this.timer = 0;
    this.running = null;
    this.again = false;
    this.status = { state: 'idle', message: '', lastSync: this.meta.lastSync };
  }

  setStatus(state, message = '') {
    this.status = { state, message, lastSync: this.meta.lastSync };
    this.onStatus?.(this.status);
  }

  /** Hay cambios locales: se suben poco después (se agrupan las ráfagas). */
  changed(delay = 2500) {
    this.changes++;
    this.meta.dirty = true;
    this.saveMeta(this.meta);
    this.schedule(delay);
  }

  schedule(delay = 0) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync().catch(() => {}), delay);
  }

  stop() { clearTimeout(this.timer); }

  sync() {
    if (this.running) { this.again = true; return this.running; }
    this.running = this._run().finally(() => {
      this.running = null;
      if (this.again) { this.again = false; this.schedule(); }
    });
    return this.running;
  }

  async _run() {
    this.setStatus('syncing');
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const changesAtStart = this.changes;
        const remote = await this.provider.download();
        if (remote && remote.rev === this.meta.rev && !this.meta.dirty) break; // ya al día

        let local = this.read();
        let merged = local;
        let remoteLib = null;
        if (remote) {
          remoteLib = parseLibrary(remote.text);
          if (this.meta.rev == null && this.firstSyncFilter) local = this.firstSyncFilter(local, remoteLib);
          merged = mergeLibraries(local, remoteLib);
          if (!sameLibrary(merged, this.read())) this.apply(merged);
        }

        let rev = remote?.rev ?? null;
        if (!remoteLib || !sameLibrary(merged, remoteLib)) {
          try {
            rev = await this.provider.upload(serializeLibrary(merged), rev);
          } catch (e) {
            if (e.conflict) continue; // otro dispositivo subió entre medias: repetir
            throw e;
          }
        }
        this.meta.rev = rev;
        if (this.changes === changesAtStart) this.meta.dirty = false;
        break;
      }
      this.meta.lastSync = Date.now();
      this.saveMeta(this.meta);
      this.setStatus('idle');
    } catch (e) {
      this.setStatus(e.auth ? 'auth' : 'error', e.message || String(e));
      throw e;
    }
  }
}
