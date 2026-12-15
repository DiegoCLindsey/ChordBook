// Copia en la nube: elige el proveedor conectado y le engancha el motor de sincronización.

import { CLOUD_CONFIG } from './cloud-config.js';
import { dropboxProvider } from './cloud/dropbox.js';
import { gdriveProvider, loadGoogle } from './cloud/gdrive.js';
import { firebaseProvider } from './cloud/firebase.js';
import { SyncEngine } from './sync.js';
import * as kv from './kv.js';

const LS_META = 'chordbook.sync'; // { provider, rev, dirty, lastSync }

export const providers = {
  firebase: firebaseProvider(),
  dropbox: dropboxProvider(CLOUD_CONFIG.dropboxAppKey),
  gdrive: gdriveProvider(CLOUD_CONFIG.googleClientId),
};
export { loadGoogle };

/**
 * read(): biblioteca local · apply(lib): sustituirla por la fusionada
 * firstSyncFilter(local, remote): qué subir la primera vez (p. ej. sin la canción de ejemplo)
 */
export function createCloud({ read, apply, firstSyncFilter, onConflict }) {
  let meta = {};
  try { meta = JSON.parse(kv.get(LS_META)) || {}; } catch { /* nada */ }
  const saveMeta = () => { kv.set(LS_META, JSON.stringify(meta)).catch(() => {}); };
  let engine = null;
  let status = { state: 'off' };
  const listeners = new Set();
  const emit = (s) => { status = s; listeners.forEach((f) => f(s)); };
  const current = () => providers[meta.provider] || null;

  function start() {
    engine?.stop();
    engine = null;
    const p = current();
    if (!p || !p.configured || !p.isConnected()) return emit({ state: 'off' });
    engine = new SyncEngine({
      provider: p, read, apply, firstSyncFilter, onConflict,
      meta,
      saveMeta: (m) => { meta = { ...m, provider: p.id }; saveMeta(); },
      onStatus: emit,
    });
    if (p.needsReconnect?.()) {
      emit({ state: 'auth', message: 'El acceso a Google Drive ha caducado. Pulsa «Reconectar».', lastSync: meta.lastSync });
    } else {
      engine.sync().catch(() => {});
    }
  }

  const syncIfStale = () => {
    if (engine && !['syncing', 'auth', 'conflict'].includes(status.state) && Date.now() - (meta.lastSync || 0) > 20000) {
      engine.sync().catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncIfStale());
  window.addEventListener('online', syncIfStale);
  // Con la app abierta (por ejemplo, el visor durante un ensayo) también llegan los
  // cambios de otros dispositivos: una comprobación ligera cada minuto si está visible.
  setInterval(() => document.visibilityState === 'visible' && syncIfStale(), 60000);

  return {
    get status() { return status; },
    get provider() { return current(); },
    onStatus(f) { listeners.add(f); return () => listeners.delete(f); },

    /** Al arrancar: completa la vuelta de Dropbox si la hay y empieza a sincronizar. */
    async init() {
      const params = new URLSearchParams(location.search);
      if (params.has('state')) {
        const clean = (hash = location.hash) => history.replaceState(null, '', location.pathname + hash);
        try {
          const r = await providers.dropbox.completeConnect(params);
          if (r) {
            clean(r.hash || '#/sync');
            meta = { provider: 'dropbox' };
            saveMeta();
          }
        } catch (e) {
          clean();
          start();
          throw e;
        }
      }
      if (meta.provider === 'gdrive' && current()?.isConnected()) loadGoogle().catch(() => {});
      // Firebase necesita cargar su SDK y recuperar la sesión antes de saber si está conectado.
      if (meta.provider === 'firebase') await providers.firebase.prepare().catch(() => false);
      start();
    },

    /** Conecta un proveedor. Dropbox sale de la página y vuelve; Google abre una ventana. */
    async connect(id) {
      const p = providers[id];
      if (meta.provider && meta.provider !== id) await this.disconnect();
      await p.connect();
      meta = { provider: id };
      saveMeta();
      start();
    },

    async reconnect() {
      await current().reconnect();
      start();
    },

    async disconnect() {
      engine?.stop();
      engine = null;
      await current()?.disconnect();
      meta = {};
      saveMeta();
      emit({ state: 'off' });
    },

    changed(delay) { engine?.changed(delay); },
    syncNow() { return engine ? engine.sync() : Promise.resolve(); },
    /** Conflicto pendiente de elegir ({ remote, rev, conflicts }) o null. */
    get conflict() { return engine?.conflict || null; },
    /** Compara con la nube para «Cargar» o «Guardar»: { remote, rev, diffs }. */
    compare() { if (!engine) throw new Error('No hay ninguna nube conectada.'); return engine.compare(); },
    /** Aplica lo elegido ({ id: 'local' | 'remote' }) y lo sube. */
    commit(snapshot, choices) { return engine.commit(snapshot, choices); },
  };
}
