// Firebase de ChordBook: cuenta de Google y proyecto propio (chordbook-4b905).
//
// Solo entran las cuentas de la lista blanca: access/{correo} (en minúsculas), con
// { admin: true/false }. Los administradores la gestionan desde la app (pantalla
// «Administración») y atienden las solicitudes de acceso (requests/{correo}). Las reglas de
// Firestore (firebase/firestore.rules) lo hacen cumplir en el servidor.
//
// La biblioteca de cada cuenta va a users/{uid}/data/chordbook (troceada si es grande).
// Los grupos online van a chordbook_groups/{id}: solo los ven sus integrantes (por correo).
// La sesión de Firebase se renueva sola: no caduca ni pide reconectar.

import { CLOUD_CONFIG } from '../cloud-config.js';
import { AuthError, ConflictError } from '../sync.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.0';
const APP_NAME = 'chordbook';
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

const usable = (cfg) => (cfg?.apiKey && cfg.projectId ? cfg : null);
export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail(e));

export const NO_ACCESS = 'Tu cuenta no tiene acceso a ChordBook. Pide a quien te invitó (o a un administrador) que te dé acceso.';
export const PENDING = 'Tu solicitud de acceso está pendiente: un administrador tiene que aceptarla.';

function denied(e) {
  if (e?.code === 'permission-denied') return new AuthError(NO_ACCESS);
  if (e?.code === 'unauthenticated') return new AuthError('Hay que volver a iniciar sesión con Google.');
  return e;
}

export function firebaseProvider() {
  const cfg = usable(CLOUD_CONFIG.firebase);
  let ready = null;
  let app = null;
  let user = null;
  let access = null; // { admin } de la cuenta conectada (null: sin comprobar o sin acceso)

  /** Carga el SDK y espera a saber si hay sesión. */
  function prepare() {
    if (!cfg) return Promise.resolve(false);
    ready ||= (async () => {
      if (!window.firebase?.firestore) {
        await loadScript(`${SDK}/firebase-app-compat.js`);
        await Promise.all([loadScript(`${SDK}/firebase-auth-compat.js`), loadScript(`${SDK}/firebase-firestore-compat.js`)]);
      }
      try { app = firebase.app(APP_NAME); } catch { app = firebase.initializeApp(cfg, APP_NAME); }
      await new Promise((resolve) => {
        const off = app.auth().onAuthStateChanged((u) => { user = u; off(); resolve(); });
      });
      app.auth().onAuthStateChanged((u) => { user = u; if (!u) access = null; });
      return true;
    })().catch((e) => { ready = null; throw e; });
    return ready;
  }

  const db = () => app.firestore();
  const me = () => normEmail(user?.email);

  /** Lo que dice la lista blanca de la cuenta conectada: { admin } o null (sin acceso). */
  async function checkAccess() {
    if (!user) return null;
    const snap = await db().collection('access').doc(me()).get();
    access = snap.exists ? { admin: snap.data().admin === true } : null;
    return access;
  }

  const refs = () => {
    if (!user) throw new AuthError('Hay que iniciar sesión con Google.');
    const data = db().collection('users').doc(user.uid).collection('data');
    return { main: data.doc(DOC), part: (i) => data.doc(`${DOC}_part_${i}`) };
  };

  /** Solo para administradores (las reglas lo impiden a los demás). */
  const admin = {
    async list() {
      const snap = await db().collection('access').get();
      return snap.docs.map((d) => ({ email: d.id, ...d.data() })).sort((a, b) => a.email.localeCompare(b.email));
    },
    async add(email, isAdmin = false) {
      const e = normEmail(email);
      if (!validEmail(e)) throw new Error('Ese correo no parece válido.');
      const batch = db().batch();
      batch.set(db().collection('access').doc(e), { admin: !!isAdmin, addedBy: me(), addedAt: firebase.firestore.FieldValue.serverTimestamp() });
      batch.delete(db().collection('requests').doc(e)); // si lo había pedido, ya está atendido
      await batch.commit();
    },
    async setAdmin(email, isAdmin) {
      await db().collection('access').doc(normEmail(email)).update({ admin: !!isAdmin });
    },
    async remove(email) {
      await db().collection('access').doc(normEmail(email)).delete();
    },
    async requests() {
      const snap = await db().collection('requests').get();
      return snap.docs.map((d) => ({ email: d.id, ...d.data() })).sort((a, b) => (a.at?.seconds || 0) - (b.at?.seconds || 0));
    },
    async reject(email) {
      await db().collection('requests').doc(normEmail(email)).delete();
    },
  };

  /** Lista de correos de un grupo para las reglas: todos, los que editan y los admins. */
  const groupLists = (g) => {
    const ms = (g.members || []).filter((m) => validEmail(m.email));
    const uniq = (xs) => [...new Set(xs.map((m) => normEmail(m.email)))];
    return { emails: uniq(ms), editors: uniq(ms.filter((m) => m.admin || m.edit)), admins: uniq(ms.filter((m) => m.admin)) };
  };

  /** Grupos online (los de los que formo parte). */
  const groups = {
    /** Llama a cb(lista de grupos) cada vez que cambian; cb(null, error) si falla. Devuelve cómo parar. */
    watch(cb) {
      let stopped = false;
      let unsubAuth = null;
      let unsubSnap = null;
      prepare().then((ok) => {
        if (!ok || stopped) return;
        unsubAuth = app.auth().onAuthStateChanged((u) => {
          unsubSnap?.();
          unsubSnap = null;
          if (!u) return;
          unsubSnap = db().collection('chordbook_groups').where('emails', 'array-contains', normEmail(u.email))
            .onSnapshot((snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))), (e) => cb(null, e));
        });
      }).catch((e) => cb(null, e));
      return () => { stopped = true; unsubSnap?.(); unsubAuth?.(); };
    },
    async save(g) {
      const { shared, ...data } = g;
      const clean = JSON.parse(JSON.stringify(data)); // sin undefined (Firestore no los admite)
      await db().collection('chordbook_groups').doc(g.id).set({ ...clean, ...groupLists(g), by: me() });
    },
    async remove(id) {
      await db().collection('chordbook_groups').doc(id).delete();
    },
    /** ¿Ese correo puede entrar en ChordBook? */
    async hasAccess(email) {
      return (await db().collection('access').doc(normEmail(email)).get()).exists;
    },
    /** Pide al administrador acceso para alguien de un grupo (lo crea un admin del grupo). */
    async requestAccess(email, g) {
      await db().collection('requests').doc(normEmail(email)).set({ by: me(), group: g.id, groupName: g.name, at: firebase.firestore.FieldValue.serverTimestamp() });
    },
  };

  /** Lo que hay en cada grupo online: chordbook_groups/{id}/items/{id} = { kind, json, by, updatedAt }. */
  const itemsOf = (gid) => db().collection('chordbook_groups').doc(gid).collection('items');
  const items = {
    /** cb(lista de { id, kind, json }) cada vez que cambia; cb(null, error) si falla. Devuelve cómo parar. */
    watch(gid, cb) {
      let stop = null;
      let stopped = false;
      prepare().then((ok) => {
        if (!ok || stopped) return;
        stop = itemsOf(gid).onSnapshot((snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))), (e) => cb(null, e));
      }).catch((e) => cb(null, e));
      return () => { stopped = true; stop?.(); };
    },
    async save(gid, kind, data) {
      await itemsOf(gid).doc(data.id).set({ kind, json: JSON.stringify(data), by: me(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    },
    async remove(gid, id) {
      await itemsOf(gid).doc(id).delete();
    },
    /** Antes de borrar un grupo, lo de dentro (Firestore no lo borra solo). */
    async removeAll(gid) {
      const snap = await itemsOf(gid).get();
      for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = db().batch();
        snap.docs.slice(i, i + 400).forEach((d) => batch.delete(itemsOf(gid).doc(d.id)));
        await batch.commit();
      }
    },
  };

  /** Respuestas a los ensayos propuestos: chordbook_groups/{id}/votes/{ensayo}__{quién} = { rid, voter, answers }. */
  const votesOf = (gid) => db().collection('chordbook_groups').doc(gid).collection('votes');
  const votes = {
    watch(gid, cb) {
      let stop = null;
      let stopped = false;
      prepare().then((ok) => {
        if (!ok || stopped) return;
        stop = votesOf(gid).onSnapshot((snap) => cb(snap.docs.map((d) => d.data())), (e) => cb(null, e));
      }).catch((e) => cb(null, e));
      return () => { stopped = true; stop?.(); };
    },
    async set(gid, rid, voter, answers) {
      await votesOf(gid).doc(`${rid}__${voter}`).set({ rid, voter, answers, at: firebase.firestore.FieldValue.serverTimestamp() });
    },
    /** Al borrar un ensayo (o el grupo), sus respuestas. */
    async removeFor(gid, rid = null) {
      const snap = await votesOf(gid).get();
      const docs = snap.docs.filter((d) => !rid || d.data().rid === rid);
      for (let i = 0; i < docs.length; i += 400) {
        const batch = db().batch();
        docs.slice(i, i + 400).forEach((d) => batch.delete(votesOf(gid).doc(d.id)));
        await batch.commit();
      }
    },
  };

  return {
    id: 'firebase',
    name: 'Google (ChordBook)',
    get where() { return `ChordBook en Google${user?.email ? ` · ${user.email}` : ''}`; },
    get configured() { return !!cfg; },
    get email() { return me(); },
    /** { admin } si la cuenta conectada tiene acceso (comprobado), si no null. */
    get access() { return access; },
    prepare,
    checkAccess,
    admin,
    groups,
    items,
    votes,
    isConnected: () => !!user,

    async connect() {
      if (!(await prepare())) throw new Error('Falta la configuración de Firebase (js/cloud-config.js).');
      const cred = await app.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider());
      user = cred.user;
      // Comprueba ya el acceso, para avisar en el momento si la cuenta no está autorizada.
      let ok = null;
      try { ok = await checkAccess(); } catch { ok = null; }
      if (!ok) {
        let pending = false;
        try { pending = (await db().collection('requests').doc(me()).get()).exists; } catch { /* sin permiso: no hay */ }
        await app.auth().signOut();
        user = null;
        throw new AuthError(pending ? PENDING : NO_ACCESS);
      }
    },

    async disconnect() {
      if (app) await app.auth().signOut();
      user = null;
      access = null;
    },

    async download() {
      const r = refs();
      try {
        return await db().runTransaction(async (tx) => {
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
        await db().runTransaction(async (tx) => {
          const main = await tx.get(r.main);
          const current = main.exists ? main.data().rev : null;
          if ((current ?? null) !== (baseRev ?? null)) throw new ConflictError();
          const oldParts = main.exists ? main.data().parts || 0 : 0;
          chunks.forEach((t, i) => tx.set(r.part(i), { text: t, rev }));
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
