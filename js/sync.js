// Sincronización con la nube: fusión de bibliotecas y motor de sincronización.
//
// La copia remota es un único fichero JSON con canciones, cancioneros, bolos, grupos y borrados.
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
export const COLLECTIONS = ['songs', 'books', 'gigs', 'groups'];

export function libraryOf(state) {
  const lib = { deleted: state.deleted || {} };
  for (const c of COLLECTIONS) lib[c] = state[c] || [];
  const player = playerOf(state.player);
  if (player) lib.player = player;
  return lib;
}

/**
 * El estado del reproductor, que va con la biblioteca para seguir en otro dispositivo:
 * { song, audio, pos (s), src (la lista: 'gig:id' | 'book:id' | null), open, at (cuándo) }.
 * Devuelve el objeto limpio, o null si no vale.
 */
export function playerOf(x) {
  if (!x || typeof x !== 'object' || typeof x.song !== 'string' || typeof x.audio !== 'string' || !(Number(x.at) > 0)) return null;
  return { song: x.song, audio: x.audio, pos: Math.max(0, Number(x.pos) || 0), src: typeof x.src === 'string' ? x.src : null, open: x.open !== false, at: Number(x.at) };
}
/** El más reciente de dos estados del reproductor (en empate, el primero). */
export const newerPlayer = (a, b) => {
  const pa = playerOf(a), pb = playerOf(b);
  return pb && (!pa || pb.at > pa.at) ? pb : pa;
};

export function serializeLibrary(lib) {
  return JSON.stringify({ app: 'chordbook', version: SYNC_FORMAT, savedAt: Date.now(), ...libraryOf(lib) });
}

export function parseLibrary(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || typeof data !== 'object') throw new Error('La copia de la nube no es válida.');
  const lib = { deleted: data.deleted && typeof data.deleted === 'object' ? data.deleted : {} };
  for (const c of COLLECTIONS) lib[c] = Array.isArray(data[c]) ? data[c] : [];
  const player = playerOf(data.player);
  if (player) lib.player = player;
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
  // El reproductor: el estado más reciente (en empate, el de aquí).
  const player = newerPlayer(local.player, remote.player);
  if (player) out.player = player;
  return out;
}

const canonical = (lib) =>
  JSON.stringify({
    ...Object.fromEntries(COLLECTIONS.map((c) => [c, [...(lib[c] || [])].sort((a, b) => (a.id < b.id ? -1 : 1))])),
    deleted: Object.fromEntries(Object.entries(lib.deleted).sort()),
    player: playerOf(lib.player),
  });
export const sameLibrary = (a, b) => canonical(a) === canonical(b);

// ---------- Diferencias y conflictos ----------

/** JSON con las claves ordenadas: dos objetos iguales dan el mismo texto. */
function stable(x) {
  if (Array.isArray(x)) return `[${x.map(stable).join(',')}]`;
  if (x && typeof x === 'object') return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${stable(x[k])}`).join(',')}}`;
  return JSON.stringify(x ?? null);
}
const content = ({ updatedAt, createdAt, ...rest }) => stable(rest);
/** ¿Mismo contenido? (las fechas no cuentan) */
export const sameItem = (a, b) => content(a) === content(b);

/** Versión de cada elemento en una biblioteca: { id: updatedAt }. Es la «base» de la próxima comparación. */
export function baseOf(lib) {
  const base = {};
  for (const c of COLLECTIONS) for (const it of lib[c] || []) base[it.id] = stamp(it);
  return base;
}

function index(lib) {
  const m = new Map();
  for (const c of COLLECTIONS) for (const it of lib[c] || []) m.set(it.id, { c, it });
  return m;
}

/**
 * Elementos que difieren entre dos bibliotecas:
 * [{ id, collection, local, remote, localDeleted, remoteDeleted }] (local/remote: el elemento o null;
 * *Deleted: cuándo se borró en ese lado, si se borró).
 */
export function diffLibraries(local, remote) {
  const L = index(local);
  const R = index(remote);
  const out = [];
  for (const id of new Set([...L.keys(), ...R.keys()])) {
    const l = L.get(id);
    const r = R.get(id);
    if (l && r && sameItem(l.it, r.it)) continue;
    out.push({
      id,
      collection: (l || r).c,
      local: l?.it || null,
      remote: r?.it || null,
      localDeleted: l ? undefined : Number(local.deleted?.[id]) || undefined,
      remoteDeleted: r ? undefined : Number(remote.deleted?.[id]) || undefined,
    });
  }
  return out;
}

/**
 * Conflictos de verdad: lo que cambió en los dos sitios desde la última sincronización
 * (base) y no quedó igual. Editar en un lado y borrar en el otro también cuenta.
 */
export function findConflicts(local, remote, base) {
  return diffLibraries(local, remote).filter((d) => {
    const b = Number(base?.[d.id]) || 0;
    const changedHere = d.local ? stamp(d.local) > b : (d.localDeleted || 0) > b && b > 0;
    const changedThere = d.remote ? stamp(d.remote) > b : (d.remoteDeleted || 0) > b && b > 0;
    return changedHere && changedThere;
  });
}

/**
 * Biblioteca final según lo elegido: choices = { id: 'local' | 'remote' }. Lo no elegido se
 * fusiona como siempre. Lo elegido queda con fecha nueva para que gane en todos los dispositivos.
 */
export function applyChoices(local, remote, choices, now = Date.now()) {
  const merged = mergeLibraries(local, remote, now);
  const L = index(local);
  const R = index(remote);
  for (const [id, side] of Object.entries(choices)) {
    const l = L.get(id);
    const r = R.get(id);
    const c = (l || r)?.c;
    if (!c) continue;
    const when = Math.max(now, stamp(l?.it) + 1, stamp(r?.it) + 1, Number(merged.deleted[id]) + 1 || 0);
    for (const col of COLLECTIONS) merged[col] = merged[col].filter((x) => x.id !== id);
    delete merged.deleted[id];
    const chosen = side === 'local' ? l : r;
    if (chosen) merged[c].push({ ...chosen.it, updatedAt: when });
    else merged.deleted[id] = when;
  }
  return merged;
}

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
 *   onStatus({ state: 'idle'|'syncing'|'error'|'auth'|'conflict', message, lastSync })
 *   onConflict({ remote, rev, conflicts }): cambios a la vez en los dos sitios; se resuelve con commit()
 */
export class SyncEngine {
  constructor({ provider, read, apply, meta, saveMeta, onStatus, onConflict, firstSyncFilter }) {
    Object.assign(this, { provider, read, apply, saveMeta, onStatus, onConflict, firstSyncFilter });
    this.conflict = null;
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

  /**
   * Para «Cargar» y «Guardar»: descarga la nube y la compara con lo de aquí.
   * Devuelve { remote, rev, diffs } (diffs: ver diffLibraries).
   */
  async compare() {
    if (this.running) await this.running.catch(() => {});
    const remote = await this.provider.download();
    const remoteLib = remote ? parseLibrary(remote.text) : { deleted: {}, ...Object.fromEntries(COLLECTIONS.map((c) => [c, []])) };
    return { remote: remoteLib, rev: remote?.rev ?? null, diffs: diffLibraries(this.read(), remoteLib) };
  }

  /**
   * Aplica lo elegido (choices = { id: 'local' | 'remote' }) sobre una comparación o un
   * conflicto, lo guarda aquí y lo sube. Si la nube cambió entretanto, avisa sin perder nada.
   */
  async commit(snapshot, choices) {
    if (this.running) await this.running.catch(() => {});
    this.setStatus('syncing');
    try {
      const result = applyChoices(this.read(), snapshot.remote, choices);
      this.apply(result);
      let rev = snapshot.rev;
      if (!sameLibrary(result, snapshot.remote)) {
        try {
          rev = await this.provider.upload(serializeLibrary(result), snapshot.rev);
        } catch (e) {
          if (!e.conflict) throw e;
          // Lo elegido ya está aquí con fecha nueva: la próxima sincronización lo sube.
          this.meta.dirty = true;
          this.saveMeta(this.meta);
          this.schedule(500);
          throw new Error('La nube cambió mientras elegías. Lo elegido se ha guardado aquí y se subirá enseguida.');
        }
      }
      this.meta.rev = rev;
      this.meta.base = baseOf(result);
      this.meta.dirty = false;
      this.meta.lastSync = Date.now();
      this.conflict = null;
      this.saveMeta(this.meta);
      this.setStatus('idle');
      return result;
    } catch (e) {
      this.setStatus(e.auth ? 'auth' : 'error', e.message || String(e));
      throw e;
    }
  }

  async _run() {
    this.setStatus('syncing');
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const changesAtStart = this.changes;
        // Con la revisión conocida, un proveedor puede contestar «sin cambios» sin bajar nada.
        const remote = await this.provider.download(this.meta.rev ?? null);
        if (remote && remote.rev === this.meta.rev && !this.meta.dirty) break; // ya al día
        if (remote?.unchanged) {
          // La nube sigue como al sincronizar la última vez: lo de aquí ya lo incluye todo.
          const local = this.read();
          let rev;
          try {
            rev = await this.provider.upload(serializeLibrary(local), remote.rev);
          } catch (e) {
            if (e.conflict) continue;
            throw e;
          }
          this.meta.rev = rev;
          this.meta.base = baseOf(local);
          this.conflict = null;
          if (this.changes === changesAtStart) this.meta.dirty = false;
          break;
        }

        let local = this.read();
        let merged = local;
        let remoteLib = null;
        if (remote) {
          remoteLib = parseLibrary(remote.text);
          if (this.meta.rev == null && this.firstSyncFilter) local = this.firstSyncFilter(local, remoteLib);
          // Cambios en los dos sitios sobre lo mismo: no se decide solo, se pregunta.
          const conflicts = this.meta.base && this.meta.rev != null ? findConflicts(local, remoteLib, this.meta.base) : [];
          if (conflicts.length) {
            this.conflict = { remote: remoteLib, rev: remote.rev, conflicts };
            this.setStatus('conflict', conflicts.length === 1
              ? 'Hay un cambio hecho a la vez aquí y en la nube: elige con cuál te quedas.'
              : `Hay ${conflicts.length} cambios hechos a la vez aquí y en la nube: elige con cuáles te quedas.`);
            this.onConflict?.(this.conflict);
            return;
          }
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
        this.meta.base = baseOf(merged);
        this.conflict = null;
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
