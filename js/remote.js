// Mando a distancia entre los dispositivos de una misma cuenta (con la nube de ChordBook en Google):
// cada pestaña con algo en el reproductor publica su estado (qué suena, si suena y por dónde va) y
// las demás de la cuenta lo ven y pueden pararla, seguirla, pasar de canción o «Escuchar aquí»
// (que se calle allí y siga aquí por el mismo sitio). Aquí, la parte sin pantalla ni red.

/**
 * Por dónde va no se manda cada segundo: solo al dar al play o a la pausa, al cambiar de canción o
 * al saltar a otro sitio, con la hora; los demás lo calculan (estPos). Aparte, cada BEAT, que la
 * pestaña sigue ahí; sin saber de ella en GONE, se da por ida.
 */
export const BEAT = 2 * 60000;
export const GONE = 5 * 60000;
/** Una orden vale poco rato: si llega tarde (la pestaña estaba dormida), ya no se hace. */
export const CMD_TTL = 30000;
export const OPS = ['pause', 'play', 'next', 'prev', 'take'];
/** Si a los MS de mandar algo a otro dispositivo aún no suena allí, se avisa (y aquí sigue). */
export const TAKE_WAIT = 12000;

/** Qué es este dispositivo: { kind: 'phone'|'tablet'|'desktop', name } («Móvil · Chrome», …). */
export function deviceInfo({ ua = '', mobile = false, touch = 0, platform = '', coarse = false, fine = true, screenMin = 0 } = {}) {
  const ipad = /iPad/.test(ua) || (/Mac/.test(platform) && touch > 1);
  const tablet = ipad || (/Android/.test(ua) && !/Mobile/.test(ua));
  // Lo que se toca con el dedo y no tiene ratón es un móvil o una tableta aunque diga lo contrario
  // (Chrome con «Sitio de ordenador» se hace pasar por uno): por el tamaño de la pantalla.
  const touchOnly = coarse && !fine && touch > 0;
  const kind = mobile || /iPhone|iPod|Android.*Mobile/.test(ua) ? 'phone'
    : tablet ? 'tablet'
    : touchOnly ? (screenMin && screenMin < 600 ? 'phone' : 'tablet')
    : /Mobile/.test(ua) ? 'phone' : 'desktop';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const os = ipad ? 'iPad' : /iPhone|iPod/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  const base = kind === 'phone' ? 'Móvil' : kind === 'tablet' ? 'Tableta' : 'Ordenador';
  const extra = [browser, os].filter(Boolean).join(' en ');
  return { kind, name: extra ? `${base} · ${extra}` : base };
}
/** Para las frases: «Sonando en el móvil», «Sigue sonando en el ordenador». */
export const deviceWhere = (kind) => (kind === 'phone' ? 'el móvil' : kind === 'tablet' ? 'la tableta' : 'el ordenador');
/** El nombre que se ha puesto al dispositivo (limpio, corto); '' si no vale. */
export const cleanLabel = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
/** Cómo se le llama en las frases: su nombre (el puesto o el modelo) o, sin él, «el móvil»… */
export const deviceLabel = (dev) => cleanLabel(dev?.label) || deviceWhere(dev?.kind);

/** Por dónde irá ahora (s) lo que publicó un dispositivo (si suena, cuenta el tiempo desde entonces). */
export function estPos(dev, now = Date.now()) {
  const pos = Number(dev?.pos) || 0;
  if (dev?.st !== 'playing') return pos;
  const t = pos + Math.max(0, now - (Number(dev.at) || now)) / 1000;
  const dur = Number(dev.dur) || 0;
  return dur ? Math.min(t, dur) : t;
}

/** ¿Sigue ahí? Lo que no da señales en GONE (o se ha ido) no cuenta. */
export const isAlive = (dev, now = Date.now()) => !!dev && dev.st !== 'gone' && now - (Number(dev.at) || 0) < GONE;

/**
 * Los otros dispositivos de la cuenta con algo en el reproductor, lo que suena primero y después
 * lo más reciente.
 */
export function otherDevices(list, myId, now = Date.now()) {
  return (list || [])
    .filter((d) => d && d.id !== myId && isAlive(d, now) && typeof d.song === 'string' && (d.st === 'playing' || d.st === 'paused'))
    .sort((a, b) => (b.st === 'playing') - (a.st === 'playing') || (Number(b.at) || 0) - (Number(a.at) || 0));
}

/** A qué otros dispositivos se puede mandar lo que suena aquí («Seguir en…»): los que están ahí, por nombre. */
export function sendTargets(list, myId, now = Date.now()) {
  return (list || []).filter((d) => d && d.id !== myId && isAlive(d, now))
    .sort((a, b) => deviceLabel(a).localeCompare(deviceLabel(b)) || String(a.id).localeCompare(String(b.id)));
}

/** ¿Hay que hacer esta orden? Para mí, conocida, no hecha ya y reciente. */
export function cmdDue(cmd, myId, seen, now = Date.now()) {
  if (!cmd || cmd.to !== myId || !cmd.id || cmd.id === seen || !OPS.includes(cmd.op)) return false;
  const at = Number(cmd.at) || 0;
  return now - at < CMD_TTL && at - now < CMD_TTL;
}

/** Lo que cambia de verdad en el estado publicado (la posición, solo si se sale de lo previsto). */
export function liveChanged(prev, next, now = Date.now()) {
  if (!prev) return true;
  for (const k of ['st', 'song', 'audio', 'src', 'title', 'name', 'label', 'kind']) if ((prev[k] ?? null) !== (next[k] ?? null)) return true;
  return Math.abs(estPos(prev, now) - (Number(next.pos) || 0)) > 3;
}

/**
 * ¿Qué otro dispositivo maneja el reproductor de aquí? (Como Spotify Connect: los mismos botones
 * mandan sobre el que «está activo».) Si aquí suena (o va a sonar), ninguno. Si no, el que suena
 * en otro sitio o, si ninguno suena, el que se tocó después que este (since: cuándo cambió de
 * estado por última vez; sin nada aquí, cualquiera).
 */
export function pickTarget(list, myId, here = {}, now = Date.now()) {
  if (here.playing) return null;
  const mine = Number(here.since) || 0;
  return otherDevices(list, myId, now).find((d) => d.st === 'playing' || (Number(d.since ?? d.at) || 0) > mine) || null;
}

/**
 * Un solo reproductor por cuenta: users/{uid}/data/live guarda su estado (qué lista, qué canción,
 * por dónde va, si suena y en qué dispositivo, dev). Manda el que lo tocó por última vez. Mientras
 * suena en otro dispositivo (y da señales), aquí se ve lo mismo y los botones lo manejan allí; si
 * no suena en ningún sitio, el primero que lo toque se lo queda (y suena en él).
 */
export const holds = (doc, now = Date.now()) => !!doc && doc.st === 'playing' && typeof doc.dev === 'string'
  && now - (Number(doc.at) || 0) < GONE;
/** Lo de la cuenta si está sonando en otro dispositivo (y manda él); si no, null. */
export const elsewhere = (doc, myId, now = Date.now()) => (holds(doc, now) && doc.dev !== myId ? doc : null);
