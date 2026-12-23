// Remix Studio: marcas de tiempo en una canción (numeradas por orden) y «versiones» hechas de tramos
// (de una marca, sección, el inicio o el fin, a otra), en el orden que se quiera y repitiendo lo que
// se quiera. Aquí, lo que no depende del navegador: guardar, resolver los tramos a segundos y el plan
// para tocarlos seguidos, con un fundido entre uno y otro (si no van seguidos en la canción).
//
// En la canción: remix = { marks: [{ id, t }], versions: [{ id, name, parts: [{ a, b }] }], fade }
// Un punto (a, b) es 'start', 'end', 'm:<id de marca>' o 's:<clave de sección>'.

export const FADE = 1.5; // segundos de fundido, por defecto
export const FADE_MAX = 6;
const MIN_PART = 0.2;

const rid = () => Math.random().toString(36).slice(2, 9);
const okRef = (r) => typeof r === 'string' && /^(start|end|m:.+|s:.*)$/.test(r);

export function sanitizeRemix(x) {
  if (!x || typeof x !== 'object') return null;
  const marks = (Array.isArray(x.marks) ? x.marks : [])
    .filter((m) => m && typeof m.id === 'string' && m.id && Number.isFinite(m.t) && m.t >= 0)
    .map((m) => ({ id: m.id, t: Math.round(m.t * 100) / 100 }));
  const versions = (Array.isArray(x.versions) ? x.versions : [])
    .filter((v) => v && typeof v.id === 'string' && v.id)
    .map((v) => ({
      id: v.id,
      name: String(v.name || 'Versión').slice(0, 80),
      parts: (Array.isArray(v.parts) ? v.parts : []).filter((p) => p && okRef(p.a) && okRef(p.b)).map((p) => ({ a: p.a, b: p.b })).slice(0, 200),
    }));
  const fade = Number.isFinite(x.fade) ? Math.max(0, Math.min(FADE_MAX, x.fade)) : FADE;
  if (!marks.length && !versions.length && fade === FADE) return null;
  return { marks, versions, ...(fade !== FADE ? { fade } : {}) };
}
export const emptyRemix = () => ({ marks: [], versions: [] });
export const newId = rid;

/** Las marcas por orden de tiempo, con su número (1, 2, 3…). */
export function markList(remix) {
  return [...(remix?.marks || [])].sort((a, b) => a.t - b.t).map((m, i) => ({ ...m, n: i + 1 }));
}

/**
 * Todos los puntos de la canción, por orden: el inicio, las marcas (por su número), las secciones
 * marcadas (secs: [{ key, label, t }]) y el fin (si se sabe lo que dura).
 */
export function pointsOf(remix, secs = [], dur = null) {
  const out = [{ ref: 'start', t: 0, label: 'Inicio', kind: 'start' }];
  for (const m of markList(remix)) out.push({ ref: `m:${m.id}`, t: m.t, label: String(m.n), kind: 'mark', n: m.n });
  for (const s of secs) if (Number.isFinite(s.t)) out.push({ ref: `s:${s.key}`, t: s.t, label: s.label, kind: 'sec' });
  out.sort((a, b) => a.t - b.t || (a.kind === 'start' ? -1 : b.kind === 'start' ? 1 : 0));
  out.push({ ref: 'end', t: Number.isFinite(dur) && dur > 0 ? dur : null, label: 'Fin', kind: 'end' });
  return out;
}

/** Dónde está un punto (segundos), o null si ya no existe (una marca borrada, por ejemplo). */
export function refTime(ref, remix, secs = [], dur = null) {
  if (ref === 'start') return 0;
  if (ref === 'end') return Number.isFinite(dur) && dur > 0 ? dur : null;
  if (ref.startsWith('m:')) { const m = remix?.marks?.find((x) => x.id === ref.slice(2)); return m ? m.t : null; }
  if (ref.startsWith('s:')) { const s = secs.find((x) => x.key === ref.slice(2)); return s && Number.isFinite(s.t) ? s.t : null; }
  return null;
}
export function refLabel(ref, remix, secs = []) {
  if (ref === 'start') return 'Inicio';
  if (ref === 'end') return 'Fin';
  if (ref.startsWith('m:')) { const m = markList(remix).find((x) => x.id === ref.slice(2)); return m ? String(m.n) : '¿?'; }
  if (ref.startsWith('s:')) return secs.find((x) => x.key === ref.slice(2))?.label || '¿?';
  return '¿?';
}

/**
 * Los tramos de una versión, en segundos de la canción: [{ a, b, i }] (i: su sitio en la versión).
 * Los que no se pueden tocar (un punto que ya no está, o que acaba antes de empezar) se saltan.
 */
export function partsOf(version, remix, secs = [], dur = null) {
  const out = [];
  (version?.parts || []).forEach((p, i) => {
    const a = refTime(p.a, remix, secs, dur), b = refTime(p.b, remix, secs, dur);
    if (a == null || b == null || b - a < MIN_PART) return;
    out.push({ a, b, i });
  });
  return out;
}

/**
 * El plan para tocar unos tramos seguidos: cada uno con su sitio en la versión (v0..v1) y lo que se
 * funde con el anterior (fin) y con el siguiente (fout). Si dos tramos van seguidos en la canción,
 * no hace falta fundido (suena igual que la canción). El fundido no pasa de la mitad de ninguno.
 * Al fundir, cada tramo suena un poco antes y un poco después (f/2 por cada lado), centrado en el corte.
 */
export function planOf(parts, fade = FADE) {
  const ps = parts.map((p) => ({ ...p, len: p.b - p.a, fin: 0, fout: 0 }));
  let v = 0;
  for (let k = 0; k < ps.length; k++) {
    ps[k].v0 = v; v += ps[k].len; ps[k].v1 = v;
    if (k > 0) {
      const prev = ps[k - 1], cur = ps[k];
      const f = Math.abs(prev.b - cur.a) < 0.05 ? 0 : Math.max(0, Math.min(fade, prev.len / 2, cur.len / 2));
      prev.fout = f; cur.fin = f;
    }
  }
  return { parts: ps, total: v };
}

/** El tramo que manda en un momento de la versión (v, en segundos) y por dónde va la canción. */
export function locate(plan, v) {
  const ps = plan.parts;
  if (!ps.length) return null;
  let k = ps.findIndex((p) => v < p.v1);
  if (k < 0) k = ps.length - 1;
  const p = ps[k];
  return { k, t: p.a + (Math.max(p.v0, Math.min(v, p.v1)) - p.v0) };
}

/** Cuándo suena un tramo (en tiempo de la versión), con lo que se adelanta y alarga para fundirse. */
export const windowOf = (p) => [p.v0 - p.fin / 2, p.v1 + p.fout / 2];

/** El volumen de un tramo en un momento de la versión (0..1), con fundidos de igual potencia. */
export function gainAt(p, v) {
  const [w0, w1] = windowOf(p);
  if (v < w0 || v > w1) return 0;
  if (p.fin > 0 && v < w0 + p.fin) return Math.sin(((v - w0) / p.fin) * Math.PI / 2);
  if (p.fout > 0 && v > w1 - p.fout) return Math.cos(((v - (w1 - p.fout)) / p.fout) * Math.PI / 2);
  return 1;
}

/** Tramos rápidos: de cada punto al siguiente (para añadirlos con un toque). */
export function blocksOf(points) {
  const out = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    if (a.t == null || b.t == null || b.t - a.t < MIN_PART) continue;
    out.push({ a: a.ref, b: b.ref, label: `${a.label} → ${b.label}`, len: b.t - a.t });
  }
  return out;
}
