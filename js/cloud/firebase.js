// Firebase compartido con FinanceApp: misma cuenta de Google y mismo proyecto.
//
// No hace falta registrar nada: ChordBook se sirve desde el mismo dominio que FinanceApp
// (diegoclindsey.github.io), que ya está autorizado en ese proyecto, y la configuración
// pública de Firebase se lee del despliegue de FinanceApp. Las reglas de Firestore de
// FinanceApp ya permiten a cada usuario de su lista blanca escribir en
// users/{uid}/data/…, así que la biblioteca va a users/{uid}/data/chordbook.
//
// La sesión de Firebase se renueva sola: no caduca ni pide reconectar.

import { CLOUD_CONFIG } from '../cloud-config.js';
import { AuthError, ConflictError } from '../sync.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.0';
const FINANCEAPP_CONFIG = '/financeapp/firebase/firebase-config.js';
const FINANCEAPP_STORED = 'financeapp_fbx_config'; // clave de localStorage de FinanceApp (mismo dominio)
const APP_NAME = 'chordbook'; // sesión propia: salir aquí no cierra FinanceApp
const DOC = 'chordbook';
const PART_CHARS = 300_000; // < 1 MiB por documento aunque haya muchos acentos

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.head.append(s);
  });
}

const usable = (cfg) => (cfg?.apiKey && cfg.projectId && !/VALUE|\.\.\./.test(cfg.apiKey) ? cfg : null);

/** Configuración que FinanceApp guarda en este navegador cuando se introduce a mano en su pantalla. */
function storedByFinanceApp() {
  try { return usable(JSON.parse(localStorage.getItem(FINANCEAPP_STORED))); } catch { return null; }
}

// Por orden: la fijada en cloud-config.js, la que publica el despliegue de FinanceApp
// (si se construyó con los secrets de Firebase) y la que FinanceApp guardó en este navegador.
async function findConfig() {
  if (usable(CLOUD_CONFIG.firebase)) return CLOUD_CONFIG.firebase;
  if (!window.FIREBASE_CONFIG) {
    try { await loadScript(FINANCEAPP_CONFIG); } catch { /* sin secrets no se publica */ }
  }
  return usable(window.FIREBASE_CONFIG) || storedByFinanceApp();
}

function denied(e) {
  if (e?.code === 'permission-denied') {
    return new AuthError('Tu cuenta no tiene acceso. Usa la misma cuenta de Google que en FinanceApp.');
  }
  if (e?.code === 'unauthenticated') return new AuthError('Hay que volver a iniciar sesión con Google.');
  return e;
}

export function firebaseProvider() {
  let ready = null;
  let app = null;
  let user = null;
  let configured = false;

  /** Carga la configuración y el SDK, y espera a saber si hay sesión. */
  function prepare() {
    ready ||= (async () => {
      const cfg = await findConfig();
      if (!cfg) { ready = null; return false; } // se reintenta: puede que FinanceApp se configure luego
      if (!window.firebase?.firestore) {
        await loadScript(`${SDK}/firebase-app-compat.js`);
        await Promise.all([loadScript(`${SDK}/firebase-auth-compat.js`), loadScript(`${SDK}/firebase-firestore-compat.js`)]);
      }
      try { app = firebase.app(APP_NAME); } catch { app = firebase.initializeApp(cfg, APP_NAME); }
      await new Promise((resolve) => {
        const off = app.auth().onAuthStateChanged((u) => { user = u; off(); resolve(); });
      });
      app.auth().onAuthStateChanged((u) => (user = u));
      configured = true;
      return true;
    })().catch((e) => { ready = null; throw e; });
    return ready;
  }

  const refs = () => {
    if (!user) throw new AuthError('Hay que iniciar sesión con Google.');
    const data = app.firestore().collection('users').doc(user.uid).collection('data');
    return { main: data.doc(DOC), part: (i) => data.doc(`${DOC}_part_${i}`) };
  };

  return {
    id: 'firebase',
    name: 'Google (cuenta de FinanceApp)',
    get where() { return `Firebase de FinanceApp${user?.email ? ` · ${user.email}` : ''}`; },
    get configured() { return configured; },
    prepare,
    isConnected: () => !!user,

    async connect() {
      if (!(await prepare())) throw new Error('No se encontró la configuración de Firebase de FinanceApp.');
      const cred = await app.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider());
      user = cred.user;
      // Comprueba ya el acceso, para avisar en el momento si la cuenta no está autorizada.
      try { await refs().main.get(); } catch (e) { await app.auth().signOut(); user = null; throw denied(e); }
    },

    async disconnect() {
      if (app) await app.auth().signOut();
      user = null;
    },

    async download() {
      const r = refs();
      try {
        return await app.firestore().runTransaction(async (tx) => {
          const main = await tx.get(r.main);
          if (!main.exists) return null;
          const { rev, parts } = main.data();
          let text = '';
          for (let i = 0; i < parts; i++) text += (await tx.get(r.part(i))).data()?.text ?? '';
          return { text, rev };
        });
      } catch (e) { throw denied(e); }
    },

    /** Escritura atómica: solo si la copia sigue en `baseRev`. */
    async upload(text, baseRev) {
      const r = refs();
      const chunks = [];
      for (let i = 0; i < text.length; i += PART_CHARS) chunks.push(text.slice(i, i + PART_CHARS));
      const rev = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
      try {
        await app.firestore().runTransaction(async (tx) => {
          const main = await tx.get(r.main);
          const current = main.exists ? main.data().rev : null;
          if ((current ?? null) !== (baseRev ?? null)) throw new ConflictError();
          const oldParts = main.exists ? main.data().parts || 0 : 0;
          chunks.forEach((text, i) => tx.set(r.part(i), { text, rev }));
          for (let i = chunks.length; i < oldParts; i++) tx.delete(r.part(i));
          tx.set(r.main, { rev, parts: chunks.length, app: 'chordbook', updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
        });
      } catch (e) {
        if (e.conflict) throw e;
        throw denied(e);
      }
      return rev;
    },
  };
}
