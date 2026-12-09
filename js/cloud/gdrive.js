// Google Drive con Google Identity Services. Permiso `drive.file`: la app solo ve los
// ficheros que ha creado ella (ChordBook.json en «Mi unidad»), nada más de tu Drive.
//
// Limitación de Google para apps sin servidor: el acceso dura 1 hora y renovarlo
// necesita un toque del usuario (abre una ventanita que se cierra sola). Mientras
// tanto los cambios se guardan en el dispositivo y se suben al reconectar.

import * as kv from '../kv.js';
import { AuthError, ConflictError } from '../sync.js';

const LS_STATE = 'chordbook.gdrive'; // { connected, fileId, token, expires }
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const NAME = 'ChordBook.json';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

let gisPromise = null;
/** Carga la librería de Google. Conviene llamarla antes del toque para no perder el gesto. */
export function loadGoogle() {
  gisPromise ||= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gisPromise = null; reject(new Error('No se pudo cargar Google.')); };
    document.head.append(s);
  });
  return gisPromise;
}

export function gdriveProvider(clientId) {
  let st = {};
  try { st = JSON.parse(kv.get(LS_STATE)) || {}; } catch { /* nada */ }
  const persist = () => { kv.set(LS_STATE, JSON.stringify(st)).catch(() => {}); };

  /** Pide un token a Google. Debe llamarse dentro de un toque del usuario. */
  function requestToken(prompt) {
    if (!window.google?.accounts?.oauth2) {
      loadGoogle();
      return Promise.reject(new Error('Cargando Google… vuelve a pulsar en un momento.'));
    }
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPE,
        callback: (r) => {
          if (r.error) return reject(new Error('Google no ha dado permiso.'));
          st = { ...st, connected: true, token: r.access_token, expires: Date.now() + (Number(r.expires_in) - 60) * 1000 };
          persist();
          resolve();
        },
        error_callback: () => reject(new Error('Se ha cerrado la ventana de Google.')),
      });
      client.requestAccessToken({ prompt });
    });
  }

  function token() {
    if (st.token && Date.now() < st.expires) return st.token;
    throw new AuthError('El acceso a Google Drive ha caducado. Pulsa «Reconectar».');
  }

  async function call(url, init = {}) {
    const resp = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token()}` } });
    if (resp.status === 401) {
      st = { ...st, token: null };
      persist();
      throw new AuthError('El acceso a Google Drive ha caducado. Pulsa «Reconectar».');
    }
    return resp;
  }

  async function findFile() {
    const q = encodeURIComponent(`name='${NAME}' and trashed=false`);
    const resp = await call(`${API}?q=${q}&spaces=drive&orderBy=modifiedTime desc&fields=files(id,version)`);
    if (!resp.ok) throw new Error(`No se pudo leer Google Drive (${resp.status}).`);
    const file = (await resp.json()).files?.[0] || null;
    st = { ...st, fileId: file?.id || null };
    persist();
    return file;
  }

  return {
    id: 'gdrive',
    name: 'Google Drive',
    where: 'Google Drive › Mi unidad › ChordBook.json',
    configured: !!clientId,
    isConnected: () => !!st.connected,
    needsReconnect: () => !!st.connected && !(st.token && Date.now() < st.expires),
    connect: () => requestToken('consent'),
    reconnect: () => requestToken(''),

    async disconnect() {
      if (st.token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(st.token, () => {});
      st = {};
      kv.remove(LS_STATE).catch(() => {});
    },

    async download() {
      const file = await findFile();
      if (!file) return null;
      const resp = await call(`${API}/${file.id}?alt=media`);
      if (!resp.ok) throw new Error(`No se pudo descargar de Google Drive (${resp.status}).`);
      return { text: await resp.text(), rev: String(file.version) };
    },

    async upload(text, baseRev) {
      if (!st.fileId) {
        if (baseRev) throw new ConflictError();
        const boundary = 'chordbook' + Math.random().toString(36).slice(2);
        const body =
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
          JSON.stringify({ name: NAME, mimeType: 'application/json' }) +
          `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
        const resp = await call(`${UPLOAD}?uploadType=multipart&fields=id,version`, {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body,
        });
        if (!resp.ok) throw new Error(`No se pudo subir a Google Drive (${resp.status}).`);
        const f = await resp.json();
        st = { ...st, fileId: f.id };
        persist();
        return String(f.version);
      }
      // Drive no ofrece «subir solo si no ha cambiado»: se comprueba la versión justo antes.
      const meta = await call(`${API}/${st.fileId}?fields=version,trashed`);
      if (meta.status === 404) { st = { ...st, fileId: null }; persist(); throw new ConflictError(); }
      const current = await meta.json();
      if (current.trashed || String(current.version) !== String(baseRev)) throw new ConflictError();
      const resp = await call(`${UPLOAD}/${st.fileId}?uploadType=media&fields=version`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: text,
      });
      if (!resp.ok) throw new Error(`No se pudo subir a Google Drive (${resp.status}).`);
      return String((await resp.json()).version);
    },
  };
}
