// Cuánto va a tardar «Toda la lista»: por paso, por canción y la lista entera.
//
// Cada paso tarda, en cada ordenador, más o menos lo mismo por segundo de canción: se mide al hacerlo
// (lo que tarda ÷ lo que dura la canción) y se guarda la media; hasta medirlo, se usan unos valores
// de partida. Separar va en cadena: ChordBook pone la canción entera (tarda lo que dura) mientras se
// separa la anterior (como mucho una grabada esperando turno; con dos tarjetas gráficas, dos a la vez);
// lo demás (acordes, bajo, letra) va después, canción a canción (o, si separa la tarjeta, a la vez:
// en cuanto cada una está separada).

/** Segundos de trabajo por segundo de canción, hasta medirlo en este ordenador. */
export const RATE0 = { sep: 5, chords: 0.15, bass: 0.1, lyrics: 1.5, karaoke: 0.5 };
/** Lo que tarda ChordBook en pasar a la siguiente canción y empezar a sonar. */
export const GAP = 4;
/** Lo que se supone que dura una canción de la que no se sabe nada. */
export const DUR0 = 210;
// sep2: separar en la segunda tarjeta gráfica (si hay dos, van dos canciones a la vez)
export const KINDS = ['sep', 'sep2', 'chords', 'bass', 'lyrics', 'karaoke'];
/** Lo que va después de separar, canción a canción, en este orden. */
export const AFTER = ['chords', 'bass', 'lyrics', 'karaoke'];

/** La media de lo medido, con lo nuevo (pesa la mitad: si el ordenador cambia, se nota pronto). */
export function learn(speed, kind, secs, songSecs, how = undefined) {
  if (!(songSecs >= 5) || !(secs > 0) || !KINDS.includes(kind)) return speed;
  // how: con qué se ha hecho (la tarjeta gráfica o el procesador); si cambia, lo de antes no vale
  const r = secs / songSecs, old = speed[kind]?.how === how ? speed[kind] : null;
  return { ...speed, [kind]: { r: old ? (old.r + r) / 2 : r, n: (old?.n || 0) + 1, ...(how ? { how } : {}) } };
}
export const rateOf = (speed, kind) => speed?.[kind]?.r ?? RATE0[kind] ?? (kind === 'sep2' ? rateOf(speed, 'sep') : 0);
export const measured = (speed, kind) => !!speed?.[kind];

/**
 * El plan de lo que queda.
 * items: [{ id, dur, steps: { sep, chords, bass, lyrics, karaoke } }] en el orden de la lista; steps dice qué
 *   pasos le quedan (sep: hay que ponerla y separarla).
 * now: lo que está pasando:
 *   cap: { id, left } la que suena para grabarla (left: lo que le queda de sonar);
 *   run: { id, left } la que se está separando; wait: [id] las grabadas esperando a separarse;
 *   step: { id, kind, left } el paso que se está haciendo (acordes, bajo, letra o voz principal y coros).
 * opts: lanes: cuántas se separan a la vez (con dos tarjetas gráficas, 2: la segunda a su ritmo, sep2;
 *   now.run2 es la que va en ella); overlap: lo demás de cada canción empieza en cuanto está separada (y
 *   no al acabar de separar todas); kLater: con overlap, voz principal y coros, al final (una sola tarjeta).
 * Devuelve { total, items: Map(id → { steps: { kind: s }, total, end }) }: segundos desde ahora
 * (end: cuándo acaba con todo).
 */
export function plan(items, speed = {}, now = {}, opts = {}) {
  const out = new Map(), r = (k) => rateOf(speed, k);
  for (const it of items) out.set(it.id, { steps: {}, total: 0, end: 0 });
  const byId = new Map(items.map((it) => [it.id, it]));
  const durOf = (id) => byId.get(id)?.dur || DUR0;
  const put = (id, kind, s, end) => {
    const o = out.get(id);
    if (!o) return;
    o.steps[kind] = (o.steps[kind] || 0) + s;
    o.total += s;
    o.end = Math.max(o.end, end);
  };
  // 1. Separar, en cadena (en cada tarjeta, una detrás de otra; cada canción, en la que antes acabe)
  const lanes = Math.max(1, opts.lanes || 1, now.run2 ? 2 : 1), free = Array(lanes).fill(0), sepDone = new Map();
  const rate = (l) => r(l ? 'sep2' : 'sep');
  const pick = (ready, d) => {
    let best = 0, end = Infinity;
    for (let l = 0; l < lanes; l++) { const e = Math.max(ready, free[l]) + rate(l) * d; if (e < end) { best = l; end = e; } }
    const s = Math.max(ready, free[best]);
    free[best] = end;
    return [s, end];
  };
  let capStart = 0;
  const seen = new Set();
  for (const [l, x] of [[0, now.run], [1, now.run2]]) {
    if (!x || seen.has(x.id)) continue;
    free[l] = Math.max(0, x.left);
    put(x.id, 'sep', free[l], free[l]);
    sepDone.set(x.id, free[l]);
    seen.add(x.id);
  }
  for (const id of now.wait || []) {
    if (seen.has(id)) continue;
    seen.add(id);
    const [s, e] = pick(0, durOf(id));
    capStart = s; // la siguiente empieza a sonar cuando esta empieza a separarse
    put(id, 'sep', e - s, e);
    sepDone.set(id, e);
  }
  if (now.cap && !seen.has(now.cap.id)) {
    seen.add(now.cap.id);
    const capEnd = Math.max(0, now.cap.left), [s, e] = pick(capEnd, durOf(now.cap.id));
    capStart = s;
    put(now.cap.id, 'sep', capEnd + e - s, e);
    sepDone.set(now.cap.id, e);
  }
  for (const it of items) {
    if (!it.steps.sep || seen.has(it.id)) continue;
    const d = durOf(it.id), capEnd = capStart + GAP + d, [s, e] = pick(capEnd, d);
    capStart = s;
    put(it.id, 'sep', d + GAP + e - s, e);
    sepDone.set(it.id, e);
  }
  const sepEnd = Math.max(0, ...free);
  const ov = !!opts.overlap, later = ov && opts.kLater;
  const kas = [];
  // 2. Lo demás, canción a canción (con overlap, cada una en cuanto está separada)
  let t = ov ? 0 : sepEnd;
  const cur = now.step;
  const rest = (it, skip) => {
    for (const k of AFTER) {
      if (k === skip || !it.steps[k]) continue;
      const s = r(k) * durOf(it.id);
      if (later && k === 'karaoke') { kas.push([it.id, s]); continue; }
      t += s; put(it.id, k, s, t);
    }
  };
  if (cur && byId.has(cur.id)) {
    // El paso de ahora, y lo que le queda a esa canción, van primero
    t = Math.max(0, cur.left);
    put(cur.id, cur.kind, t, t);
    rest(byId.get(cur.id), cur.kind);
    if (!ov) t = Math.max(t, sepEnd);
  }
  for (const it of items) {
    if (cur && it.id === cur.id) continue;
    if (ov && AFTER.some((k) => it.steps[k])) t = Math.max(t, sepDone.get(it.id) || 0);
    rest(it);
  }
  // Voz principal y coros, si espera a que la tarjeta quede libre
  if (kas.length) t = Math.max(t, sepEnd);
  for (const [id, s] of kas) { t += s; put(id, 'karaoke', s, t); }
  let total = 0;
  for (const o of out.values()) total = Math.max(total, o.end);
  return { total, items: out };
}

/** «unos 3 min», «1 h 20 min»… */
export function span(s) {
  if (!(s > 0)) return 'nada';
  if (s < 60) return 'menos de un minuto';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), mm = m % 60;
  return mm ? `${h} h ${mm} min` : `${h} h`;
}
/** La hora a la que acaba, desde ahora (y si es mañana, lo dice). */
export function endsAt(s, from = new Date()) {
  const d = new Date(from.getTime() + s * 1000);
  const hm = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(from).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? `las ${hm}` : days === 1 ? `mañana a las ${hm}` : `dentro de ${days} días, a las ${hm}`;
}
