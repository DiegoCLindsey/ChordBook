// Cuánto va a tardar «Toda la lista»: por paso, por canción y la lista entera.
//
// Cada paso tarda, en cada ordenador, más o menos lo mismo por segundo de canción: se mide al hacerlo
// (lo que tarda ÷ lo que dura la canción) y se guarda la media; hasta medirlo, se usan unos valores
// de partida. Separar va en cadena: ChordBook pone la canción entera (tarda lo que dura) mientras se
// separa la anterior (como mucho una grabada esperando turno); lo demás (acordes, bajo, letra) va
// después, canción a canción.

/** Segundos de trabajo por segundo de canción, hasta medirlo en este ordenador. */
export const RATE0 = { sep: 5, chords: 0.15, bass: 0.1, lyrics: 1.5, karaoke: 0.5 };
/** Lo que tarda ChordBook en pasar a la siguiente canción y empezar a sonar. */
export const GAP = 4;
/** Lo que se supone que dura una canción de la que no se sabe nada. */
export const DUR0 = 210;
export const KINDS = ['sep', 'chords', 'bass', 'lyrics', 'karaoke'];
/** Lo que va después de separar, canción a canción, en este orden. */
export const AFTER = ['chords', 'bass', 'lyrics', 'karaoke'];

/** La media de lo medido, con lo nuevo (pesa la mitad: si el ordenador cambia, se nota pronto). */
export function learn(speed, kind, secs, songSecs, how = undefined) {
  if (!(songSecs >= 5) || !(secs > 0) || !KINDS.includes(kind)) return speed;
  // how: con qué se ha hecho (la tarjeta gráfica o el procesador); si cambia, lo de antes no vale
  const r = secs / songSecs, old = speed[kind]?.how === how ? speed[kind] : null;
  return { ...speed, [kind]: { r: old ? (old.r + r) / 2 : r, n: (old?.n || 0) + 1, ...(how ? { how } : {}) } };
}
export const rateOf = (speed, kind) => speed?.[kind]?.r ?? RATE0[kind];
export const measured = (speed, kind) => !!speed?.[kind];

/**
 * El plan de lo que queda.
 * items: [{ id, dur, steps: { sep, chords, bass, lyrics, karaoke } }] en el orden de la lista; steps dice qué
 *   pasos le quedan (sep: hay que ponerla y separarla).
 * now: lo que está pasando:
 *   cap: { id, left } la que suena para grabarla (left: lo que le queda de sonar);
 *   run: { id, left } la que se está separando; wait: [id] las grabadas esperando a separarse;
 *   step: { id, kind, left } el paso que se está haciendo (acordes, bajo, letra o voz principal y coros).
 * Devuelve { total, items: Map(id → { steps: { kind: s }, total, end }) }: segundos desde ahora
 * (end: cuándo acaba con todo).
 */
export function plan(items, speed = {}, now = {}) {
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
  // 1. Separar, en cadena
  let sepEnd = 0, capStart = 0;
  const seen = new Set();
  if (now.run) { sepEnd = Math.max(0, now.run.left); put(now.run.id, 'sep', sepEnd, sepEnd); seen.add(now.run.id); }
  for (const id of now.wait || []) {
    if (seen.has(id)) continue;
    seen.add(id);
    const c = r('sep') * durOf(id);
    capStart = sepEnd; // la siguiente empieza a sonar cuando esta empieza a separarse
    sepEnd += c;
    put(id, 'sep', c, sepEnd);
  }
  if (now.cap && !seen.has(now.cap.id)) {
    seen.add(now.cap.id);
    const capEnd = Math.max(0, now.cap.left), c = r('sep') * durOf(now.cap.id);
    const s = Math.max(capEnd, sepEnd);
    sepEnd = s + c;
    capStart = s;
    put(now.cap.id, 'sep', capEnd + c, sepEnd);
  }
  for (const it of items) {
    if (!it.steps.sep || seen.has(it.id)) continue;
    const d = durOf(it.id), c = r('sep') * d;
    const capEnd = capStart + GAP + d, s = Math.max(capEnd, sepEnd);
    sepEnd = s + c;
    capStart = s;
    put(it.id, 'sep', d + GAP + c, sepEnd);
  }
  // 2. Lo demás, canción a canción
  let t = sepEnd;
  const cur = now.step;
  if (cur && byId.has(cur.id)) {
    // El paso de ahora, y lo que le queda a esa canción, van primero
    const it = byId.get(cur.id);
    t = Math.max(0, cur.left);
    put(cur.id, cur.kind, t, t);
    for (const k of AFTER) {
      if (k === cur.kind || !it.steps[k]) continue;
      const s = r(k) * durOf(it.id);
      t += s; put(it.id, k, s, t);
    }
    t = Math.max(t, sepEnd);
  }
  for (const it of items) {
    if (cur && it.id === cur.id) continue;
    for (const k of AFTER) {
      if (!it.steps[k]) continue;
      const s = r(k) * durOf(it.id);
      t += s; put(it.id, k, s, t);
    }
  }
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
