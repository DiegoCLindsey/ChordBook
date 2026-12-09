// Dropbox con OAuth 2 + PKCE: sin servidor ni secreto, y con «refresh token»,
// así que la conexión no caduca (a diferencia de los tokens generados a mano).
// La app se registra con acceso «App folder»: solo ve Apps/<nombre de la app>/.

import * as kv from '../kv.js';
import { AuthError, ConflictError } from '../sync.js';

const LS_AUTH = 'chordbook.dropbox';
const SS_PKCE = 'chordbook.dropbox.pkce';
const FILE = '/chordbook.json';

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const redirectUri = () => location.origin + location.pathname;

async function errorSummary(resp) {
  try { return (await resp.json()).error_summary || resp.status; } catch { return resp.status; }
}

export function dropboxProvider(appKey) {
  let auth = null;
  try { auth = JSON.parse(kv.get(LS_AUTH)); } catch { /* sin sesión */ }
  const persist = () => (auth ? kv.set(LS_AUTH, JSON.stringify(auth)) : kv.remove(LS_AUTH)).catch(() => {});

  async function tokenRequest(params) {
    const resp = await fetch('https://api.dropboxapi.com/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: appKey, ...params }),
    });
    if (resp.status === 400 || resp.status === 401) throw new AuthError('Dropbox ha rechazado la conexión. Vuelve a conectar.');
    if (!resp.ok) throw new Error(`No se pudo conectar con Dropbox (${resp.status}).`);
    return resp.json();
  }

  async function accessToken(force = false) {
    if (!auth?.refresh) throw new AuthError('No hay ninguna cuenta de Dropbox conectada.');
    if (!force && auth.access && Date.now() < auth.expires) return auth.access;
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refresh });
    auth = { ...auth, access: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
    persist();
    return auth.access;
  }

  /** fetch con token; si Dropbox responde 401, renueva el token una vez y repite. */
  async function call(url, init = {}) {
    for (const force of [false, true]) {
      const resp = await fetch(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${await accessToken(force)}` },
      });
      if (resp.status !== 401) return resp;
    }
    throw new AuthError('Dropbox ha caducado la sesión. Vuelve a conectar.');
  }

  return {
    id: 'dropbox',
    name: 'Dropbox',
    where: 'Dropbox › Aplicaciones › ChordBook › chordbook.json',
    configured: !!appKey,
    isConnected: () => !!auth?.refresh,

    /** Lleva al usuario a Dropbox; vuelve a esta misma página con ?code=… */
    async connect() {
      const verifier = randomString(48);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const stateParam = randomString(16);
      sessionStorage.setItem(SS_PKCE, JSON.stringify({ verifier, state: stateParam, hash: location.hash }));
      location.assign('https://www.dropbox.com/oauth2/authorize?' + new URLSearchParams({
        client_id: appKey,
        response_type: 'code',
        code_challenge: b64url(digest),
        code_challenge_method: 'S256',
        token_access_type: 'offline',
        redirect_uri: redirectUri(),
        state: stateParam,
      }));
    },

    /**
     * Si la URL trae la respuesta de Dropbox, completa la conexión.
     * Devuelve { hash } con la pantalla a la que volver, o null si no era una vuelta de Dropbox.
     */
    async completeConnect(params) {
      let saved = null;
      try { saved = JSON.parse(sessionStorage.getItem(SS_PKCE)); } catch { /* nada */ }
      if (!saved || params.get('state') !== saved.state) return null;
      sessionStorage.removeItem(SS_PKCE);
      if (params.get('error')) throw new Error('Has cancelado la conexión con Dropbox.');
      const t = await tokenRequest({
        grant_type: 'authorization_code',
        code: params.get('code'),
        code_verifier: saved.verifier,
        redirect_uri: redirectUri(),
      });
      auth = { refresh: t.refresh_token, access: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
      persist();
      return { hash: saved.hash };
    },

    async disconnect() {
      try { await call('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST' }); } catch { /* da igual */ }
      auth = null;
      persist();
    },

    async download() {
      const resp = await call('https://content.dropboxapi.com/2/files/download', {
        method: 'POST',
        headers: { 'Dropbox-API-Arg': JSON.stringify({ path: FILE }) },
      });
      if (resp.status === 409) return null; // aún no hay copia
      if (!resp.ok) throw new Error(`No se pudo descargar de Dropbox: ${await errorSummary(resp)}`);
      const meta = JSON.parse(resp.headers.get('Dropbox-API-Result') || '{}');
      return { text: await resp.text(), rev: meta.rev || null };
    },

    /** Sube solo si la copia sigue en `baseRev` (o no existe, si es null). */
    async upload(text, baseRev) {
      const resp = await call('https://content.dropboxapi.com/2/files/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': JSON.stringify({
            path: FILE,
            mode: baseRev ? { '.tag': 'update', update: baseRev } : { '.tag': 'add' },
            autorename: false,
            mute: true,
          }),
        },
        body: text,
      });
      if (resp.status === 409) throw new ConflictError();
      if (!resp.ok) throw new Error(`No se pudo subir a Dropbox: ${await errorSummary(resp)}`);
      return (await resp.json()).rev;
    },
  };
}
