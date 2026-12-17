// Firebase de ChordBook: cuenta de Google y proyecto propio (chordbook-4b905).
//
// Solo entran las cuentas de la lista blanca: access/{correo} (en minúsculas), con
// { admin: true/false }. Los administradores la gestionan desde la app (pantalla
// «Administración») y atienden las solicitudes de acceso (requests/{correo}). Las reglas de
// Firestore (firebase/firestore.rules) lo hacen cumplir en el servidor.
//
// La biblioteca de cada cuenta va a users/{uid}/data/chordbook: el principal lleva la revisión y
// el hash de cada trozo (chordbook_part_N, ver parts.js). Los trozos se guardan también en el
// dispositivo: solo se bajan los que cambiaron y solo se suben los que cambian. Si la revisión
// es la que ya se tiene, no se baja nada más que el principal.
// Los grupos online van a chordbook_groups/{id}: solo los ven sus integrantes (por correo).
// La sesión de Firebase se renueva sola: no caduca ni pide reconectar.

import { CLOUD_CONFIG } from '../cloud-config.js';
import { AuthError, ConflictError } from '../sync.js';
import { splitLibrary, joinLibrary, hashText } from './parts.js';
import * as kv from '../kv.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.0';
const APP_NAME = 'chordbook';
const DOC = 'chordbook';
const PARTS_KEY = 'chordbook.fbparts'; // { uid, hashes, parts }: los trozos que hay en la nube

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
  const readCache = () => {
    try {
      const c = JSON.parse(kv.get(PARTS_KEY));
      return c && c.uid === user?.uid && Array.isArray(c.hashes) ? c : null;
    } catch { return null; }
  };
  const writeCache = (hashes, parts) => kv.set(PARTS_KEY, JSON.stringify({ uid: user?.uid, hashes, parts })).catch(() => {});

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
      // Los comentarios de un grupo online van aparte (notes).
      const { shared, comments, ...data } = g;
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
  // Hora (ms) de un campo de Firestore (Timestamp) o de lo que haya.
  const millis = (v) => (v?.toMillis ? v.toMillis() : typeof v?.ts === 'number' ? v.ts : Number(v) || 0);
  const items = {
    /**
     * cb(lista de { id, kind, json, deleted, ms, pending }) cada vez que cambia; cb(null, error) si
     * falla. Con since (ms del servidor), solo lo cambiado desde entonces (con diez segundos de margen):
     * así abrir la app no vuelve a leer todo el grupo. Devuelve cómo parar.
     */
    watch(gid, since, cb) {
      let stop = null;
      let stopped = false;
      prepare().then((ok) => {
        if (!ok || stopped) return;
        const q = since ? itemsOf(gid).where('updatedAt', '>', firebase.firestore.Timestamp.fromMillis(since - 10000)) : itemsOf(gid);
        stop = q.onSnapshot((snap) => cb(snap.docs.map((d) => {
          const data = d.data({ serverTimestamps: 'estimate' });
          return { ...data, id: d.id, ms: millis(data.updatedAt), pending: !!d.metadata?.hasPendingWrites };
        })), (e) => cb(null, e));
      }).catch((e) => cb(null, e));
      return () => { stopped = true; stop?.(); };
    },
    async save(gid, kind, data) {
      await itemsOf(gid).doc(data.id).set({ kind, json: JSON.stringify(data), by: me(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    },
    /** Se deja una marca (no se borra) para que los demás se enteren aunque solo lean lo nuevo. */
    async remove(gid, id, kind = 'songs') {
      await itemsOf(gid).doc(id).set({ kind, json: '', deleted: true, by: me(), updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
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

  /** Comentarios del grupo en sus canciones: chordbook_groups/{id}/notes/{id}. */
  const notesOf = (gid) => db().collection('chordbook_groups').doc(gid).collection('notes');
  const notes = {
    watch(gid, cb) {
      let stop = null;
      let stopped = false;
      prepare().then((ok) => {
        if (!ok || stopped) return;
        stop = notesOf(gid).onSnapshot((snap) => cb(snap.docs.map((d) => ({ ...d.data({ serverTimestamps: 'estimate' }), id: d.id }))), (e) => cb(null, e));
      }).catch((e) => cb(null, e));
      return () => { stopped = true; stop?.(); };
    },
    /** Crea o cambia un comentario propio. */
    async set(gid, { id, songId, key, text, name }) {
      await notesOf(gid).doc(id).set({ songId, key, text, name: name || '', by: me(), at: firebase.firestore.FieldValue.serverTimestamp() });
    },
    async remove(gid, id) {
      await notesOf(gid).doc(id).delete();
    },
    async removeAll(gid) {
      const snap = await notesOf(gid).get();
      for (let i = 0; i < snap.docs.length; i += 400) {
        const batch = db().batch();
        snap.docs.slice(i, i + 400).forEach((d) => batch.delete(notesOf(gid).doc(d.id)));
        await batch.commit();
      }
    },
  };

  /**
   * Sesiones (teleprompter compartido): chordbook_sessions/{código} = { owner, ownerName, title,
   * groupId, setlist (JSON), state: { playing, c, pct, at, by }, createdAt } y people/{correo}.
   */
  const sessionDoc = (code) => db().collection('chordbook_sessions').doc(code);
  const sessions = {
    /** Crea la sesión; si el código ya existe, las reglas lo impiden (se prueba otro). */
    async create(code, data) {
      await sessionDoc(code).set({ ...data, owner: me(), createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        state: { ...data.state, at: firebase.firestore.FieldValue.serverTimestamp(), by: me() } });
    },
    /** cb({ exists, data, pending }) con cada cambio (la hora de lo propio, estimada). */
    watch(code, cb) {
      let stop = null;
      let stopped = false;
      prepare().then((ok) => {
        if (!ok || stopped) return;
        stop = sessionDoc(code).onSnapshot((d) => cb({
          exists: d.exists,
          data: d.exists ? d.data({ serverTimestamps: 'estimate' }) : null,
          pending: !!d.metadata?.hasPendingWrites,
        }), (e) => cb(null, e));
      }).catch((e) => cb(null, e));
      return () => { stopped = true; stop?.(); };
    },
    /** Repertorio actualizado (canciones cambiadas después de abrirla). */
    async setSetlist(code, setlist) {
      await sessionDoc(code).update({ setlist });
    },
    async setState(code, st) {
      await sessionDoc(code).update({ state: { ...st, at: firebase.firestore.FieldValue.serverTimestamp(), by: me() } });
    },
    /**
     * Entra en la sesión (queda en people) y devuelve cuánto va el reloj del servidor por delante
     * del de este dispositivo (ms), para que todos calculen la misma posición.
     */
    async join(code, name) {
      const ref = sessionDoc(code).collection('people').doc(me());
      const t0 = Date.now();
      await ref.set({ name, at: firebase.firestore.FieldValue.serverTimestamp() });
      const t1 = Date.now();
      const at = millis((await ref.get()).data()?.at);
      return at ? at - (t0 + t1) / 2 : 0;
    },
    async leave(code) {
      await sessionDoc(code).collection('people').doc(me()).delete();
    },
    /** cb(lista de { email, name }) de quienes están. */
    people(code, cb) {
      let stop = null;
      let stopped = false;
      prepare().then((ok) => {
        if (!ok || stopped) return;
        stop = sessionDoc(code).collection('people').onSnapshot((snap) => cb(snap.docs.map((d) => ({ email: d.id, ...d.data() }))), () => {});
      });
      return () => { stopped = true; stop?.(); };
    },
    /** { exists, data } de la sesión (una lectura). */
    async get(code) {
      if (!(await prepare())) throw new Error('Sin conexión con Google (ChordBook)');
      const d = await sessionDoc(code).get();
      return { exists: d.exists, data: d.exists ? d.data() : null };
    },
    /**
     * Termina la sesión: la borra y después quita a quienes quedaran dentro (las reglas dejan
     * borrarla a quien la abrió o, si lleva horas sin tocarse, a cualquiera con acceso).
     */
    async end(code) {
      await sessionDoc(code).delete();
      try {
        const people = sessionDoc(code).collection('people');
        const snap = await people.get();
        await Promise.all(snap.docs.map((d) => people.doc(d.id).delete()));
      } catch { /* se quedan unos documentos sueltos: no molestan */ }
    },
  };

  /**
   * Mando a distancia entre mis dispositivos (ver js/remote.js), en users/{uid}/data/live: el
   * propio documento es el reproductor de la cuenta (uno solo); en devices/{id}, que cada pestaña
   * está (para «Seguir en…») y en cmds/{id} la última orden para ella.
   */
  const liveRef = () => {
    if (!user) throw new AuthError('Hay que iniciar sesión con Google.');
    return db().collection('users').doc(user.uid).collection('data').doc('live');
  };
  /** Escucha (con la sesión que haya en cada momento) lo que da query(liveRef()). */
  const liveWatch = (query, cb) => {
    let stopped = false;
    let unsubAuth = null;
    let unsubSnap = null;
    prepare().then((ok) => {
      if (!ok || stopped) return;
      unsubAuth = app.auth().onAuthStateChanged((u) => {
        unsubSnap?.();
        unsubSnap = null;
        if (u && !stopped) unsubSnap = query(liveRef()).onSnapshot((snap) => cb(snap), () => {});
      });
    }).catch(() => {});
    return () => { stopped = true; unsubSnap?.(); unsubAuth?.(); };
  };
  const live = {
    /** cb(lista de dispositivos, cada uno con su id) cada vez que cambian. */
    watch: (cb) => liveWatch((r) => r.collection('devices'), (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id })))),
    /** cb(orden o null) cuando cambia la de este dispositivo. */
    watchCmd: (id, cb) => liveWatch((r) => r.collection('cmds').doc(id), (snap) => cb(snap.exists ? snap.data() : null)),
    set: (id, data) => liveRef().collection('devices').doc(id).set(data),
    remove: (id) => liveRef().collection('devices').doc(id).delete(),
    send: (cmd) => liveRef().collection('cmds').doc(cmd.to).set(cmd),
    /** El reproductor de la cuenta (uno solo): cb(estado o null). */
    watchPlayer: (cb) => liveWatch((r) => r, (snap) => cb(snap.exists ? snap.data() : null)),
    setPlayer: (data) => liveRef().set(data),
  };

  /**
   * Pistas separadas con IA, de paso a otros dispositivos de la misma cuenta (7 días):
   * users/{uid}/data/stems/items/{enlace} = { audio, title, artist, bytes, parts, at, expires, by, avail, kara }
   *   (kara: con la voz separada en principal y coros)
   * (avail: disponibles, se las baja quien las quiera; si no, todos los dispositivos solos)
   * y sus trozos de bytes en …/{enlace}/parts/{i} = { b } (Firestore admite 1 MiB por documento).
   * Va bajo data/: las mismas reglas que la copia de la biblioteca (solo la cuenta).
   */
  const STEM_CHUNK = 900000;
  const STEM_DAYS = 7;
  const stemsDoc = () => {
    if (!user) throw new AuthError('Hay que iniciar sesión con Google.');
    return db().collection('users').doc(user.uid).collection('data').doc('stems');
  };
  const stemsCol = () => stemsDoc().collection('items');
  /** Escucha (con la sesión que haya en cada momento) una colección de data/stems: cb(lista con ids). */
  const stemsWatch = (name, cb) => {
    let stopped = false, unsubAuth = null, unsubSnap = null;
    prepare().then((ok) => {
      if (!ok || stopped) return;
      unsubAuth = app.auth().onAuthStateChanged((u) => {
        unsubSnap?.();
        unsubSnap = null;
        if (u && !stopped) unsubSnap = stemsDoc().collection(name).onSnapshot((snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))), () => cb(null));
      });
    }).catch(() => {});
    return () => { stopped = true; unsubSnap?.(); unsubAuth?.(); };
  };
  const stemId = (audio) => encodeURIComponent(audio).slice(0, 400);
  const toBytes = (b) => (b?.toUint8Array ? b.toUint8Array() : b instanceof Uint8Array ? b : new Uint8Array(0));
  const stems = {
    /** Sube las pistas de un enlace (onProgress(hecho, total)); devuelve { id, at }. */
    async send({ audio, title = '', artist = '', avail = false, kara = false }, bytes, onProgress) {
      const ref = stemsCol().doc(stemId(audio));
      try {
        const old = await ref.get();
        const oldParts = old.exists ? Number(old.data().parts) || 0 : 0;
        const n = Math.max(1, Math.ceil(bytes.length / STEM_CHUNK));
        // Mientras se suben los trozos, el principal dice que no está (por si se manda otra vez)
        if (old.exists) await ref.set({ ...old.data(), parts: 0 });
        for (let i = 0; i < n; i++) {
          await ref.collection('parts').doc(String(i)).set({ b: firebase.firestore.Blob.fromUint8Array(bytes.subarray(i * STEM_CHUNK, (i + 1) * STEM_CHUNK)) });
          onProgress?.(i + 1, n);
        }
        for (let i = n; i < oldParts; i++) await ref.collection('parts').doc(String(i)).delete();
        const at = Date.now();
        await ref.set({ audio, title, artist, bytes: bytes.length, parts: n, at, expires: firebase.firestore.Timestamp.fromMillis(at + STEM_DAYS * 864e5), by: me(), avail: !!avail, kara: !!kara });
        return { id: ref.id, at };
      } catch (e) { throw denied(e); }
    },
    /** Lo que hay subido: [{ id, audio, title, artist, bytes, parts, at, expired }]. */
    async list() {
      try {
        const snap = await stemsCol().get();
        return snap.docs.map((d) => ({ ...d.data(), id: d.id })).map((x) => ({ ...x, expired: Date.now() > (Number(x.at) || 0) + STEM_DAYS * 864e5 }));
      } catch (e) { throw denied(e); }
    },
    /** Los bytes de unas pistas subidas (onProgress(hecho, total)). */
    async get(item, onProgress) {
      const ref = stemsCol().doc(item.id), out = new Uint8Array(item.bytes);
      let o = 0;
      try {
        for (let i = 0; i < item.parts; i++) {
          const b = toBytes((await ref.collection('parts').doc(String(i)).get()).data()?.b);
          if (o + b.length > out.length) throw new Error('Las pistas de la nube están a medias.');
          out.set(b, o); o += b.length;
          onProgress?.(i + 1, item.parts);
        }
      } catch (e) { throw denied(e); }
      if (o !== out.length) throw new Error('Las pistas de la nube están a medias.');
      return out;
    },
    async remove(item) {
      const ref = stemsCol().doc(item.id);
      for (let i = 0; i < (Number(item.parts) || 0); i++) await ref.collection('parts').doc(String(i)).delete();
      await ref.delete();
    },
    id: stemId,
    expired: (x) => Date.now() > (Number(x?.at) || 0) + STEM_DAYS * 864e5,
    /** Lo subido (sin los bytes): cb(lista o null si no se puede leer). */
    watchItems: (cb) => stemsWatch('items', cb),
    /**
     * Qué pistas tiene cada navegador de la cuenta: devs/{dispositivo} = { label, kind, audios, at }.
     * cb(lista o null).
     */
    watchDevs: (cb) => stemsWatch('devs', cb),
    setDev: (dev, data) => stemsDoc().collection('devs').doc(dev).set(data),
    /**
     * Pistas pedidas: asks/{enlace} = { audio, title, artist, by (dispositivo), label, at } y, al
     * subirlas quien las tiene, done: true, from (su nombre), doneAt. cb(lista o null).
     */
    watchAsks: (cb) => stemsWatch('asks', cb),
    ask: (audio, data) => stemsDoc().collection('asks').doc(stemId(audio)).set({ ...data, audio, done: false }),
    answer: (audio, data) => stemsDoc().collection('asks').doc(stemId(audio)).update({ ...data, done: true }),
    claim: (audio, data) => stemsDoc().collection('asks').doc(stemId(audio)).update(data),
    unask: (audio) => stemsDoc().collection('asks').doc(stemId(audio)).delete(),
  };

  /**
   * Pistas entre los de un grupo, de un dispositivo a otro (WebRTC; Firestore solo para encontrarse):
   *   chordbook_groups/{id}/stems/{dispositivo} = { by, dev, label, audios, at }: qué pistas tiene cada
   *     uno para el grupo; at se renueva cada pocos minutos mientras tiene la app abierta.
   *   chordbook_groups/{id}/p2p/{petición} = { from, fromDev, to, toDev, audio, offer, answer, relay,
   *     sent, n, parts, bytes, error, at }: quien pide deja su oferta y quien las tiene, su respuesta.
   *     Si no hay manera de conectarse, los bytes van por …/p2p/{petición}/parts/{i} = { b }. Quien
   *     pide lo borra todo al acabar.
   */
  const gstemsOf = (gid) => db().collection('chordbook_groups').doc(gid).collection('stems');
  const p2pOf = (gid) => db().collection('chordbook_groups').doc(gid).collection('p2p');
  const now = () => firebase.firestore.FieldValue.serverTimestamp();
  const listen = (make, cb) => {
    let stop = null;
    let stopped = false;
    prepare().then((ok) => {
      if (!ok || stopped || !user) return;
      stop = make().onSnapshot((snap) => cb(snap), (e) => cb(null, e));
    }).catch((e) => cb(null, e));
    return () => { stopped = true; stop?.(); };
  };
  const rows = (snap) => snap.docs.map((d) => {
    const x = d.data({ serverTimestamps: 'estimate' });
    return { ...x, id: d.id, ms: millis(x.at) };
  });
  const peers = {
    /** cb([{ id, by, dev, label, audios, ms }]) de quienes comparten pistas en el grupo. */
    watch(gid, cb) { return listen(() => gstemsOf(gid), (s, e) => cb(s && rows(s), e)); },
    async publish(gid, dev, { label = '', audios }) {
      await gstemsOf(gid).doc(dev).set({ by: me(), dev, label, audios, at: now() });
    },
    async unpublish(gid, dev) { await gstemsOf(gid).doc(dev).delete(); },
    /** cb(peticiones para mí en el grupo). */
    watchAsks(gid, cb) { return listen(() => p2pOf(gid).where('to', '==', me()), (s, e) => cb(s && rows(s), e)); },
    async ask(gid, rid, data) { await p2pOf(gid).doc(rid).set({ ...data, from: me(), at: now() }); },
    /** cb(la petición, o null si ya no está). */
    watchAsk(gid, rid, cb) {
      return listen(() => p2pOf(gid).doc(rid), (s, e) => cb(s?.exists ? s.data() : null, e));
    },
    async update(gid, rid, data) { await p2pOf(gid).doc(rid).update(data); },
    /** Los bytes por la nube, en trozos (onPart(hecho, total)); al final dice cuántos. */
    async sendParts(gid, rid, bytes, onPart) {
      const ref = p2pOf(gid).doc(rid), n = Math.max(1, Math.ceil(bytes.length / STEM_CHUNK));
      for (let i = 0; i < n; i++) {
        await ref.collection('parts').doc(String(i)).set({ b: firebase.firestore.Blob.fromUint8Array(bytes.subarray(i * STEM_CHUNK, (i + 1) * STEM_CHUNK)) });
        await onPart?.(i + 1, n);
      }
      await ref.update({ parts: n, bytes: bytes.length });
    },
    async getParts(gid, rid, n, size, onPart) {
      const ref = p2pOf(gid).doc(rid), out = new Uint8Array(size);
      let o = 0;
      for (let i = 0; i < n; i++) {
        const b = toBytes((await ref.collection('parts').doc(String(i)).get()).data()?.b);
        if (o + b.length > out.length) throw new Error('Las pistas llegaron a medias.');
        out.set(b, o); o += b.length;
        onPart?.(i + 1, n);
      }
      if (o !== out.length) throw new Error('Las pistas llegaron a medias.');
      return out;
    },
    /** Quita la petición (y sus trozos, si los hubo). */
    async drop(gid, rid, parts = 0) {
      const ref = p2pOf(gid).doc(rid);
      for (let i = 0; i < parts; i++) await ref.collection('parts').doc(String(i)).delete().catch(() => {});
      await ref.delete();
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
    notes,
    sessions,
    live,
    stems,
    peers,
    millis,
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

    /**
     * Baja la copia. Con knownRev (la revisión que ya se tiene), si sigue igual solo lee el
     * principal y devuelve { rev, unchanged: true }.
     */
    async download(knownRev = null) {
      const r = refs();
      const cache = readCache();
      try {
        const out = await db().runTransaction(async (tx) => {
          const main = await tx.get(r.main);
          if (!main.exists) return null;
          const { rev, parts, hashes } = main.data();
          if (knownRev != null && rev === knownRev) return { rev, unchanged: true };
          if (!Array.isArray(hashes)) { // formato antiguo: texto troceado sin más
            let text = '';
            for (let i = 0; i < parts; i++) text += (await tx.get(r.part(i))).data()?.text ?? '';
            return { text, rev };
          }
          const texts = [];
          for (let i = 0; i < hashes.length; i++) {
            if (cache?.hashes[i] === hashes[i]) { texts.push(cache.parts[i]); continue; }
            const t = (await tx.get(r.part(i))).data()?.text ?? '';
            if (hashText(t) !== hashes[i]) throw new Error('La copia de la nube está a medias; se reintentará.');
            texts.push(t);
          }
          return { text: joinLibrary(texts), rev, hashes, texts };
        });
        if (out?.texts) { writeCache(out.hashes, out.texts); delete out.texts; delete out.hashes; }
        return out;
      } catch (e) { throw denied(e); }
    },

    /** Escritura atómica: solo si la copia sigue en `baseRev`. Solo escribe los trozos que cambian. */
    async upload(text, baseRev) {
      const r = refs();
      const { parts, hashes } = splitLibrary(text);
      const rev = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
      try {
        await db().runTransaction(async (tx) => {
          const main = await tx.get(r.main);
          const current = main.exists ? main.data().rev : null;
          if ((current ?? null) !== (baseRev ?? null)) throw new ConflictError();
          const old = main.exists ? main.data() : {};
          const oldHashes = Array.isArray(old.hashes) ? old.hashes : [];
          parts.forEach((t, i) => { if (oldHashes[i] !== hashes[i]) tx.set(r.part(i), { text: t }); });
          for (let i = parts.length; i < (old.parts || 0); i++) tx.delete(r.part(i));
          tx.set(r.main, { rev, parts: parts.length, hashes, app: 'chordbook', updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
        });
      } catch (e) {
        if (e.conflict) throw e;
        throw denied(e);
      }
      writeCache(hashes, parts);
      return rev;
    },
  };
}
