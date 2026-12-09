// Almacenamiento del dispositivo en IndexedDB, con lectura síncrona desde memoria.
//
// Antes se usaba localStorage, pero su cupo (~5 MB) es por dominio y ChordBook comparte
// diegoclindsey.github.io con FinanceApp: si FinanceApp lo llena, ChordBook no puede
// guardar aunque tenga cuatro canciones. IndexedDB tiene un cupo propio y mucho mayor.
//
// Al abrir se cargan todas las claves en memoria (get es síncrono) y las escrituras se
// agrupan y se guardan en segundo plano. Lo que hubiera en localStorage se migra una vez
// (la biblioteca se fusiona por si otra pestaña con la versión anterior siguió guardando)
// y se borra de allí para liberar ese espacio. Si IndexedDB no está disponible se sigue
// usando localStorage como antes.

import { mergeLibraries, COLLECTIONS } from './sync.js';

const DB_NAME = 'chordbook';
const STORE = 'kv';
const PREFIX = 'chordbook.';
export const LIBRARY_KEY = 'chordbook.v1';
// El tema se copia aquí (unos bytes) para pintarlo antes de cargar nada; no se migra.
export const THEME_KEY = 'chordbook.theme';

const cache = new Map();
const pending = new Map(); // clave → valor (string) o null para borrar
const errorListeners = new Set();
const changeListeners = new Set();
let db = null;
let flushing = null;
let flushQueued = null;
let inflight = null; // lo que se está escribiendo ahora mismo
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('chordbook') : null;

const wrap = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

function openDb() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  return new Promise((resolve) => {
    // Algún navegador (modo privado antiguo) deja la apertura colgada: se usa localStorage.
    const timer = setTimeout(() => resolve(null), 4000);
    try {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => { clearTimeout(timer); resolve(r.result); };
      r.onerror = () => { clearTimeout(timer); resolve(null); };
      r.onblocked = () => { clearTimeout(timer); resolve(null); };
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

async function readAll() {
  const tx = db.transaction(STORE, 'readonly');
  const st = tx.objectStore(STORE);
  const [keys, values] = await Promise.all([wrap(st.getAllKeys()), wrap(st.getAll())]);
  keys.forEach((k, i) => cache.set(String(k), values[i]));
}

function legacyEntries() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX) && k !== THEME_KEY) out.push([k, localStorage.getItem(k)]);
    }
  } catch { /* sin acceso a localStorage */ }
  return out;
}

/** Biblioteca guardada por dos sitios: se fusiona elemento a elemento; los ajustes, los de IndexedDB. */
function mergeStored(current, legacy) {
  try {
    const a = JSON.parse(current);
    const b = JSON.parse(legacy);
    if (!a || !b) return a ? current : legacy;
    const lib = (x) => ({ deleted: x.deleted || {}, ...Object.fromEntries(COLLECTIONS.map((c) => [c, x[c] || []])) });
    const merged = mergeLibraries(lib(a), lib(b));
    return JSON.stringify({ ...b, ...a, ...merged, settings: { ...b.settings, ...a.settings } });
  } catch {
    return current;
  }
}

// Si se cierra la página con escrituras a medias, lo pendiente se deja en localStorage
// (si cabe) y se recupera al volver a abrir. Es un instante: al abrir se borra de allí.
const RESCUE = 'chordbook.rescue';
function rescue() {
  if (!db || (!pending.size && !inflight)) return;
  const all = new Map([...(inflight || []), ...pending]);
  try { localStorage.setItem(RESCUE, JSON.stringify([...all])); } catch { /* sin sitio: queda IndexedDB */ }
}
addEventListener('pagehide', rescue);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && rescue());

async function init() {
  db = await openDb();
  if (!db) {
    for (const [k, v] of legacyEntries()) cache.set(k, v);
    return 'localStorage';
  }
  try {
    await readAll();
  } catch {
    db = null;
    for (const [k, v] of legacyEntries()) cache.set(k, v);
    return 'localStorage';
  }
  let rescued = null;
  try { rescued = JSON.parse(localStorage.getItem(RESCUE)); } catch { /* nada */ }
  if (Array.isArray(rescued)) {
    for (const [k, v] of rescued) if (typeof k === 'string') (v == null ? remove(k) : set(k, v));
  }
  const legacy = legacyEntries().filter(([k]) => k !== RESCUE);
  if (rescued) legacy.push([RESCUE, null]);
  if (legacy.length) {
    for (const [k, v] of legacy) {
      if (v == null) continue;
      if (!cache.has(k)) set(k, v);
      else if (k === LIBRARY_KEY) set(k, mergeStored(cache.get(k), v));
    }
    try {
      await flush();
      for (const [k] of legacy) localStorage.removeItem(k);
    } catch { /* se reintenta la próxima vez */ }
  }
  return 'indexedDB';
}

export const backend = await init();

export function get(key) {
  return cache.has(key) ? cache.get(key) : null;
}

/** Guarda (string). Devuelve una promesa que se cumple cuando está escrito de verdad. */
export function set(key, value) {
  cache.set(key, value);
  return queue(key, value);
}

export function remove(key) {
  cache.delete(key);
  return queue(key, null);
}

function queue(key, value) {
  if (!db) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      return Promise.resolve();
    } catch (e) {
      report(e);
      return Promise.reject(e);
    }
  }
  pending.set(key, value);
  // Se escribe en cuanto termina el código en curso (las llamadas seguidas van juntas).
  if (!flushQueued) {
    flushQueued = Promise.resolve().then(() => { flushQueued = null; return flush(); });
  }
  return flushQueued;
}

async function flush() {
  if (flushing) await flushing.catch(() => {});
  if (!pending.size) return;
  const batch = new Map(pending);
  pending.clear();
  inflight = batch;
  flushing = new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const st = tx.objectStore(STORE);
    for (const [k, v] of batch) (v == null ? st.delete(k) : st.put(v, k));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new DOMException('Escritura cancelada', 'AbortError'));
  });
  try {
    await flushing;
    channel?.postMessage({ keys: [...batch.keys()] });
  } catch (e) {
    // Que no se pierda: vuelve a la cola (salvo que haya un valor más nuevo) para el próximo intento.
    for (const [k, v] of batch) if (!pending.has(k)) pending.set(k, v);
    report(e);
    throw e;
  } finally {
    flushing = null;
    inflight = null;
  }
}

function report(e) {
  const full = e?.name === 'QuotaExceededError' || /quota/i.test(e?.message || '');
  errorListeners.forEach((f) => f({ full, error: e }));
}

/** Avisos de escritura fallida: f({ full, error }). */
export const onError = (f) => errorListeners.add(f);

/** Otra pestaña ha guardado estas claves: f(keys) tras recargarlas en memoria. */
export const onExternalChange = (f) => changeListeners.add(f);

channel?.addEventListener('message', async (e) => {
  const keys = (e.data?.keys || []).filter((k) => typeof k === 'string');
  if (!keys.length || !db) return;
  try {
    const tx = db.transaction(STORE, 'readonly');
    const st = tx.objectStore(STORE);
    const values = await Promise.all(keys.map((k) => wrap(st.get(k))));
    keys.forEach((k, i) => {
      if (pending.has(k)) return; // aquí hay algo más nuevo sin guardar todavía
      if (values[i] == null) cache.delete(k); else cache.set(k, values[i]);
    });
    changeListeners.forEach((f) => f(keys));
  } catch { /* se verá al recargar */ }
});

// Para pruebas y depuración desde la consola.
globalThis.chordbookStore = { get, set, remove, backend };
